//go:build windows

// Commande agent : tourne sur le PC de l'enfant, mesure l'application active et
// applique les décisions du serveur (avertir, bloquer, verrouiller).
//
// Transparence : l'agent n'enregistre que « quel exécutable est au premier plan »
// (+ titre de fenêtre : classé, puis gardé 30 jours par application — nom du fichier lu
// dans VLC, du document, de la page — et le nom des dossiers de l'Explorateur ; tout est visible de
// l'enfant comme de ses parents). Pas de capture d'écran,
// pas de frappes clavier, pas d'URL. Il annonce aussi l'inventaire matériel du poste
// (nom, système, processeur, mémoire, modèle + signature hachée), visible de l'enfant (cf. device_windows.go).
//
// Codes de sortie : 0 succès, 1 config, 3 signal, 4 inattendu.
package main

import (
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	// Mesure locale (1 Hz) découplée de l'envoi : le temps est attribué à la bonne appli à
	// la seconde près, et un arrêt de lecture est vu en ~1 s au lieu de ~10 s.
	sampleInterval = time.Second
	// Cadence d'envoi de repli (avant la 1re réponse, serveur injoignable). En marche normale
	// c'est le serveur qui la fixe (NextSec) : 10 ou 30 s selon le parent, raccourcie à l'approche
	// d'une limite ou du coucher pour que le blocage tombe à l'heure.
	flushInterval = 10 * time.Second
	maxFlush      = 60 * time.Second
	// Changement d'appli au premier plan : décision immédiate (blocage d'une appli déjà épuisée),
	// sans attendre la cadence ; espacé pour qu'un alt-tab frénétique ne sature pas le réseau.
	focusSyncGap = 3 * time.Second
	// Attente longue (demande expresse du parent) : timeout > celui du serveur (20 s).
	waitClientTimeout = 30 * time.Second
	waitRetry         = 5 * time.Second
	// Après la dernière saisie, l'enfant est encore « présent » ce laps de temps (lecture
	// d'un texte). Au-delà, plus rien n'est décompté — et surtout pas rétroactivement.
	inputGrace = 60 * time.Second
	// Un son audible n'est « tenu » que ce laps de temps : le vu-mètre retombe à 0 entre deux
	// mots / silences, mais pas plus longtemps sinon une pause serait comptée en retard.
	audioHold = 1500 * time.Millisecond
	// Un écart supérieur entre deux mesures = veille / gel du processus : non décompté.
	maxSampleGap = 3 * sampleInterval
	runKey       = `Software\Microsoft\Windows\CurrentVersion\Run`
	runValue     = "SeurantaAgent"
	// Échantillons conservés hors-ligne (le plus ancien est abandonné au-delà).
	maxPending = 500
	// Plafond serveur par requête (cf. api.heartbeat).
	maxBatch = 500
)

var (
	user32            = windows.NewLazySystemDLL("user32.dll")
	kernel32          = windows.NewLazySystemDLL("kernel32.dll")
	procGetLastInput  = user32.NewProc("GetLastInputInfo")
	procLockWS        = user32.NewProc("LockWorkStation")
	procMessageBoxW   = user32.NewProc("MessageBoxW")
	procShowWindow    = user32.NewProc("ShowWindow")
	procGetTickCount  = kernel32.NewProc("GetTickCount")
	procGetWindowText = user32.NewProc("GetWindowTextW")
	protectedProcess  = map[string]bool{"explorer": true, "winlogon": true, "csrss": true, "system": true, "lockapp": true, "seuranta-agent": true}
	browserProcess    = map[string]bool{"chrome": true, "msedge": true, "firefox": true, "brave": true, "opera": true, "vivaldi": true}
)

type config struct {
	Server string `json:"server"`
	Token  string `json:"token"`
	// CertSHA256 : empreinte du certificat auto-signé du serveur (HTTPS). Vide : vérification normale du certificat.
	CertSHA256 string `json:"certSha256,omitempty"`
}

// sample : temps cumulé sur une appli. Seconds = temps de présence (saisie récente OU son),
// AudioSeconds = sous-ensemble où du son sortait. Le serveur choisit selon la catégorie
// (vidéo/musique : seul le son compte). Ago = âge de la fin de l'échantillon à l'envoi, pour
// que le serveur date l'usage avec SON horloge (minuit, hors-ligne) sans croire celle de l'enfant.
type sample struct {
	Exe          string `json:"exe"`
	Title        string `json:"title"`
	Seconds      int    `json:"seconds"`
	AudioSeconds int    `json:"audioSeconds"`
	Ago          int    `json:"ago"`
}

// current : l'état instantané du premier plan (hors durée), pour la décision et le « en direct ».
type current struct {
	Exe    string `json:"exe"`
	Title  string `json:"title"`
	Active bool   `json:"active"` // du temps est décompté en ce moment
	Audio  bool   `json:"audio"`
	// Background : applis visibles qui jouent du son sans avoir le focus (écran partagé).
	Background []bgApp `json:"background"`
}

type bgApp struct {
	Exe   string `json:"exe"`
	Title string `json:"title"`
}

type heartbeatResp struct {
	Action  string `json:"action"`
	Message string `json:"message"`
	NextSec int    `json:"nextSec"` // prochain envoi souhaité (0 = cadence par défaut)
	// BlockExes : applis d'arrière-plan à fermer (limite atteinte).
	BlockExes []string `json:"blockExes"`
	// AlertID : numéro de l'alerte annoncée par le serveur (0 = aucune) ; sert à savoir si l'écran enfant l'a montrée.
	AlertID int64 `json:"alertId"`
	// MinimizeExes / MuteExes : applis dont il faut réduire la fenêtre / couper le son (règles « réduire » et « couper le son »).
	MinimizeExes []string `json:"minimizeExes"`
	MuteExes     []string `json:"muteExes"`
	// NetPause / NetUntil : couper internet (hors serveur Seuranta) jusqu'à NetUntil (secondes Unix).
	NetPause bool  `json:"netPause"`
	NetUntil int64 `json:"netUntil"`
}

func main() { os.Exit(run()) }

func run() int {
	// Windows : forcer l'UTF-8 de la console (messages accentués lisibles en mode debug).
	_ = windows.SetConsoleOutputCP(65001)
	if isElevated() {
		go netPauseRelease() // reste d'une pause interrompue par un arrêt brutal : jamais d'internet coupé « pour toujours »
	}

	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintln(os.Stderr, "exécutable introuvable:", err)
		return 1
	}
	dir := filepath.Dir(exe)

	serverFlag := flag.String("server", "", "URL du serveur (défaut: config.json)")
	tokenFlag := flag.String("token", "", "jeton de l'appareil (défaut: config.json)")
	install := flag.Bool("install", false, "démarrer automatiquement à l'ouverture de session")
	uninstall := flag.Bool("uninstall", false, "retirer le démarrage automatique")
	netguard := flag.Bool("netguard", false, "assistant réseau (pause d'internet), lancé en SYSTEM par la tâche SeurantaNetGuard")
	setupGuard := flag.Bool("setup-netguard", false, "installer la tâche de l'assistant réseau (administrateur ; lancé par l'écran enfant)")
	removeGuard := flag.Bool("remove-netguard", false, "retirer la tâche de l'assistant réseau (administrateur)")
	flag.Parse()

	if *setupGuard || *removeGuard {
		return setupNetGuard(exe, *removeGuard)
	}

	// Help/installation = sortie immédiate, avant toute I/O réseau.
	if *install || *uninstall {
		if err := setAutostart(exe, *install); err != nil {
			fmt.Fprintln(os.Stderr, "registre:", err)
			return 1
		}
		return 0
	}

	cfg := loadConfig(filepath.Join(dir, "config.json"))
	if *serverFlag != "" {
		cfg.Server = *serverFlag
	}
	if *tokenFlag != "" {
		cfg.Token = *tokenFlag
	}
	if cfg.Server == "" || cfg.Token == "" {
		fmt.Fprintln(os.Stderr, "config manquante : renseigner config.json ({\"server\":\"http://…\",\"token\":\"…\"}) ou --server/--token")
		return 1
	}

	if *netguard {
		return runNetGuard(cfg, dir)
	}

	// IMPORTANT : en build windowsgui il n'y a pas de console ; sans fichier journal,
	// un blocage qui échoue (ou un agent qui s'arrête) serait impossible à diagnostiquer.
	if f, err := os.OpenFile(filepath.Join(dir, "agent.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
		defer f.Close()
		log.SetOutput(f)
	}
	log.Printf("démarrage, serveur=%s", cfg.Server)

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)

	a := newAgent(cfg)
	ticker := time.NewTicker(sampleInterval)
	defer ticker.Stop()
	a.sample() // initialise le référentiel de temps (rien n'est compté au 1er passage)
	a.flushAndSync()
	go a.waitForSyncRequests()
	go a.gateLoop()     // écran d'accès (cf. gate_windows.go) : inactif tant que le serveur ne l'exige pas
	go a.reportDevice() // signature matérielle du poste (cf. device_windows.go)
	for {
		select {
		case <-sig:
			log.Println("arrêt demandé (signal)")
			return 3
		case <-a.syncNow:
			// Le parent exige les données maintenant : on clôt la mesure à l'instant, pas au prochain tick.
			a.sample()
			a.flushAndSync()
		case <-ticker.C:
			a.sample()
			// Demi-tick d'avance : un envoi demandé « dans 1 s » ne doit pas attendre le tick suivant.
			if !time.Now().Add(sampleInterval / 2).Before(a.nextFlush) {
				a.flushAndSync()
			}
		}
	}
}

func loadConfig(path string) config {
	var c config
	if b, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	return c
}

func setAutostart(exe string, enable bool) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if enable {
		return k.SetStringValue(runValue, `"`+exe+`"`)
	}
	if err := k.DeleteValue(runValue); err != nil && err != registry.ErrNotExist {
		return err
	}
	return nil
}

// ---------- boucle ----------

// bucket : temps cumulé (précision < 1 s) d'une appli+titre depuis le dernier envoi.
type bucket struct {
	exe, title string
	active     time.Duration // présence : saisie récente ou son
	audio      time.Duration // dont son audible
	touched    bool          // alimenté depuis le dernier envoi (sinon le reliquat est abandonné)
	first      time.Time     // 1er crédit depuis le dernier envoi : garde l'ordre des visites (dossiers)
}

// queued : échantillon prêt à partir, daté de sa clôture (pour calculer Ago à l'envoi).
type queued struct {
	s  sample
	at time.Time
}

// batch : lot figé. IMPORTANT : tant qu'il n'est pas acquitté, on le renvoie à l'identique
// (même id) — le serveur ignore un id déjà traité, donc une réponse perdue (timeout) ne
// double jamais l'usage, et un lot ne change jamais de contenu entre deux tentatives.
type batch struct {
	id      string
	samples []queued
}

type agent struct {
	cfg  config
	http *http.Client

	buckets    map[string]*bucket // mesure en cours, clé exe\x00titre
	pending    []queued           // clos mais pas encore mis en lot
	inflight   *batch             // lot en cours d'envoi / à renvoyer
	runID      string
	seq        int
	lastSample time.Time
	nextFlush  time.Time
	audioSeen  map[string]time.Time // exe → dernière fois où du son a été entendu
	syncNow    chan struct{}        // demande expresse du parent (tampon 1)
	lastFlush  time.Time
	fgAtFlush  string // appli au premier plan lors du dernier envoi
	cur        current
	hwnd       windows.HWND
	bgWindows  map[string]visibleWindow // applis d'arrière-plan décomptées (pour les fermer au besoin)
	icons      iconSync                 // icônes à envoyer au serveur (cf. icons_windows.go)
	muted      map[string]bool          // applis dont NOUS avons coupé le son (à rétablir quand la règle ne s'applique plus)
	lastWarn   map[string]time.Time
}

func newAgent(cfg config) *agent {
	return &agent{
		cfg:       cfg,
		http:      newHTTPClient(cfg, 8*time.Second),
		buckets:   map[string]*bucket{},
		audioSeen: map[string]time.Time{},
		syncNow:   make(chan struct{}, 1),
		lastWarn:  map[string]time.Time{},
		runID:     fmt.Sprintf("%x", time.Now().UnixNano()),
		nextFlush: time.Now().Add(flushInterval),
	}
}

// presenceShare : part de `elapsed` (la fenêtre qui vient de s'écouler) où l'enfant était
// présent, d'après la dernière saisie. La présence dure inputGrace après la dernière saisie,
// donc on ne décompte jamais de temps APRÈS l'expiration — au lieu d'attendre le seuil puis
// d'avoir déjà tout compté (ancienne version : jusqu'à 3 min de trop à chaque absence).
func presenceShare(elapsed, idle time.Duration) time.Duration {
	return min(max(inputGrace-idle+elapsed, 0), elapsed)
}

// audible : du son sort de cet exécutable maintenant (ou à l'instant, cf. audioHold).
func (a *agent) audible(exe string, now time.Time) bool {
	name := normalizeExe(exe)
	if name == "" {
		return false
	}
	return now.Sub(a.audioSeen[name]) < audioHold
}

// sample mesure 1 s : premier plan, saisie, son — et cumule le temps réellement écoulé.
func (a *agent) sample() {
	now := time.Now()
	exe, title, hwnd := foreground()
	for name := range audibleExes() {
		a.audioSeen[name] = now
	}
	idle := idleTime()

	// IMPORTANT : temps réellement écoulé depuis la mesure précédente (pas une constante).
	// 0 au premier passage ; 0 aussi après une veille / un gel (écart > maxSampleGap).
	var elapsed time.Duration
	if !a.lastSample.IsZero() {
		if gap := now.Sub(a.lastSample); gap <= maxSampleGap {
			elapsed = gap
		}
	}
	a.lastSample = now

	audio := exe != "" && a.audible(exe, now)
	var active time.Duration
	switch {
	case exe == "":
	case audio:
		active = elapsed // du son = quelqu'un regarde/écoute, même sans toucher la souris
	default:
		active = presenceShare(elapsed, idle)
	}
	a.cur = current{Exe: exe, Title: title, Active: exe != "" && (audio || idle < inputGrace), Audio: audio}
	a.hwnd = hwnd
	if exe != "" {
		a.credit(exe, title, active, audio, elapsed)
		// Nouvelle appli au premier plan : on resynchronise tout de suite pour que le serveur puisse
		// la bloquer sans attendre la fin de la cadence (jusqu'à 30 s).
		if n := normalizeExe(exe); n != a.fgAtFlush && now.Sub(a.lastFlush) >= focusSyncGap {
			a.nextFlush = now
		}
	}

	// Écran partagé : une appli qui joue du son dans une fenêtre visible est regardée même sans
	// le focus (VLC à gauche, devoirs à droite). Sans fenêtre visible (réduite, cachée), non.
	fgName := normalizeExe(exe)
	heard := map[string]bool{}
	for name, at := range a.audioSeen {
		switch {
		case now.Sub(at) > time.Minute:
			delete(a.audioSeen, name) // ménage : la table ne grossit pas indéfiniment
		case now.Sub(at) < audioHold && name != fgName:
			heard[name] = true
		}
	}
	a.bgWindows = visibleWindowsOf(heard)
	a.cur.Background = nil
	for name, w := range a.bgWindows {
		a.cur.Background = append(a.cur.Background, bgApp{Exe: name, Title: w.title})
		a.credit(name, w.title, elapsed, true, elapsed)
	}
}

// credit ajoute `active` (dont `elapsed` si du son sort) à la mesure de exe+titre.
func (a *agent) credit(exe, title string, active time.Duration, audio bool, elapsed time.Duration) {
	if active <= 0 {
		return
	}
	a.icons.note(normalizeExe(exe))
	key := exe + "\x00" + title
	b := a.buckets[key]
	if b == nil {
		b = &bucket{exe: exe, title: title}
		a.buckets[key] = b
	}
	b.touched = true
	if b.first.IsZero() {
		b.first = time.Now()
	}
	b.active += active
	if audio {
		b.audio += min(elapsed, active)
	}
}

// closeBuckets fige la mesure en échantillons entiers (secondes).
func (a *agent) closeBuckets(now time.Time) {
	// IMPORTANT : ordre des premières visites (pas celui, aléatoire, de la map) : le journal des
	// dossiers de l'Explorateur doit se lire dans l'ordre où l'enfant a navigué.
	keys := make([]string, 0, len(a.buckets))
	for key := range a.buckets {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool { return a.buckets[keys[i]].first.Before(a.buckets[keys[j]].first) })
	for _, key := range keys {
		b := a.buckets[key]
		secs := int(b.active / time.Second)
		audio := min(int(b.audio/time.Second), secs)
		if secs > 0 {
			a.pending = append(a.pending, queued{s: sample{Exe: b.exe, Title: b.title, Seconds: secs, AudioSeconds: audio}, at: now})
			b.active -= time.Duration(secs) * time.Second
			b.audio = max(b.audio-time.Duration(audio)*time.Second, 0)
		}
		// Le reliquat < 1 s suit une appli qui continue d'être décomptée (sinon ~0,5 s perdue par
		// envoi) ; il n'est abandonné que lorsqu'elle n'a plus rien reçu depuis le dernier envoi.
		if !b.touched {
			delete(a.buckets, key)
		}
		b.touched = false
		b.first = time.Time{}
	}
	if len(a.pending) > maxPending {
		a.pending = a.pending[len(a.pending)-maxPending:]
	}
}

// flushAndSync clôt la mesure, envoie le(s) lot(s), applique la décision du serveur.
func (a *agent) flushAndSync() {
	now := time.Now()
	a.nextFlush = now.Add(flushInterval)
	a.lastFlush, a.fgAtFlush = now, normalizeExe(a.cur.Exe)
	a.closeBuckets(now)

	var resp heartbeatResp
	for {
		if a.inflight == nil && len(a.pending) > 0 {
			n := min(len(a.pending), maxBatch)
			a.seq++
			a.inflight = &batch{id: fmt.Sprintf("%s-%d", a.runID, a.seq), samples: a.pending[:n:n]}
			a.pending = a.pending[n:]
		}
		var err error
		if resp, err = a.sendHeartbeat(); err != nil {
			log.Printf("heartbeat échoué (%d en attente): %v", len(a.pending), err)
			a.nextFlush = time.Now().Add(flushInterval)
			return // lot conservé tel quel, renvoyé au prochain passage
		}
		a.inflight = nil
		if len(a.pending) == 0 {
			break // sinon : il reste du backlog, on le vide tout de suite
		}
	}
	go a.syncIcons() // hors boucle : ne retarde jamais la mesure ; sans effet s'il n'y a rien de nouveau
	if resp.NextSec > 0 {
		a.nextFlush = time.Now().Add(min(time.Duration(resp.NextSec)*time.Second, maxFlush))
	}
	if resp.Action != "ok" {
		log.Printf("action=%s app=%s", resp.Action, a.cur.Exe)
	}
	a.enforce(resp, a.cur.Exe, a.hwnd)
	a.enforceBackground(resp)
	a.applyNetPause(resp)
}

// waitForSyncRequests : attente longue du serveur. Il répond « sync » dès qu'un parent demande
// les données (ou change la cadence) ; c'est ce qui permet une cadence d'enregistrement lente
// (30 s) sans que la demande expresse attende la fin de l'intervalle.
func (a *agent) waitForSyncRequests() {
	client := newHTTPClient(a.cfg, waitClientTimeout)
	for {
		req, err := http.NewRequest("GET", strings.TrimRight(a.cfg.Server, "/")+"/api/agent/wait", nil)
		if err == nil {
			req.Header.Set("X-Device-Token", a.cfg.Token)
			var res *http.Response
			if res, err = client.Do(req); err == nil {
				var out struct {
					Sync bool `json:"sync"`
				}
				ok := res.StatusCode == 200 && json.NewDecoder(res.Body).Decode(&out) == nil
				res.Body.Close()
				if ok {
					if out.Sync {
						select {
						case a.syncNow <- struct{}{}:
						default:
						}
					}
					continue // ré-ouvre aussitôt l'attente
				}
				err = fmt.Errorf("http %d", res.StatusCode)
			}
		}
		log.Printf("attente de synchro échouée: %v", err)
		time.Sleep(waitRetry)
	}
}

func (a *agent) sendHeartbeat() (heartbeatResp, error) {
	var out heartbeatResp
	payload := struct {
		Batch   string   `json:"batch,omitempty"`
		Samples []sample `json:"samples"`
		Current current  `json:"current"`
		Clock   int64    `json:"clock"` // heure du PC : le serveur repère une horloge changée
	}{Samples: []sample{}, Current: a.cur, Clock: time.Now().Unix()}
	if a.inflight != nil {
		payload.Batch = a.inflight.id
		now := time.Now()
		for _, q := range a.inflight.samples {
			s := q.s
			s.Ago = max(int(now.Sub(q.at)/time.Second), 0)
			payload.Samples = append(payload.Samples, s)
		}
	}
	body, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", strings.TrimRight(a.cfg.Server, "/")+"/api/agent/heartbeat", bytes.NewReader(body))
	if err != nil {
		return out, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-Token", a.cfg.Token)
	res, err := a.http.Do(req)
	if err != nil {
		return out, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return out, fmt.Errorf("http %d", res.StatusCode)
	}
	return out, json.NewDecoder(res.Body).Decode(&out)
}

// enforce applique l'action. Message limité à 1/min par type pour ne pas harceler l'enfant.
func (a *agent) enforce(r heartbeatResp, exe string, hwnd windows.HWND) {
	switch r.Action {
	case "warn":
		a.notify("warn", "Bientôt fini", r.Message, r.AlertID)
	case "block":
		a.notify("block", "Temps écoulé", r.Message, r.AlertID)
		name := strings.ToLower(strings.TrimSuffix(filepath.Base(exe), ".exe"))
		switch {
		case protectedProcess[name]:
		case browserProcess[name]:
			// Fermer tout le navigateur ferait perdre les devoirs ouverts : on réduit seulement la fenêtre.
			procShowWindow.Call(uintptr(hwnd), 6) // SW_MINIMIZE
		default:
			if err := killProcessByHwnd(hwnd); err != nil {
				log.Printf("fermeture de %s impossible: %v", exe, err)
			}
		}
	case "notice":
		// Limite atteinte, dans le délai de grâce (ou règle « prévenir seulement ») : l'enfant est prévenu, rien n'est touché.
		a.notify("notice", "Temps écoulé", r.Message, r.AlertID)
	case "minimize":
		a.notify("minimize", "Dernier avertissement", r.Message, r.AlertID)
		if name := strings.ToLower(strings.TrimSuffix(filepath.Base(exe), ".exe")); !protectedProcess[name] && hwnd != 0 {
			procShowWindow.Call(uintptr(hwnd), 6) // SW_MINIMIZE
		}
	case "lock":
		a.notify("lock", "Heure de dormir", r.Message, r.AlertID)
		procLockWS.Call()
	}
}

// enforceBackground ferme les applis d'arrière-plan (visibles, avec du son) dont la limite est
// atteinte : sans cela, un écran partagé suffirait à contourner le blocage du premier plan.
func (a *agent) enforceBackground(r heartbeatResp) {
	for _, name := range r.MinimizeExes {
		if w, ok := a.bgWindows[name]; ok && !protectedProcess[name] {
			procShowWindow.Call(uintptr(w.hwnd), 6) // SW_MINIMIZE
		}
	}
	a.applyMute(r.MuteExes)
	for _, name := range r.BlockExes {
		w, ok := a.bgWindows[name]
		if !ok || protectedProcess[name] {
			continue
		}
		a.notify("block", "Temps écoulé", r.Message, r.AlertID)
		if browserProcess[name] {
			procShowWindow.Call(uintptr(w.hwnd), 6) // SW_MINIMIZE : on ne ferme pas tout le navigateur
			continue
		}
		if err := killProcessByHwnd(w.hwnd); err != nil {
			log.Printf("fermeture de %s impossible: %v", name, err)
		}
	}
}

// notify annonce une alerte à l'enfant. D'abord par l'écran enfant (l'app Seuranta : fenêtre de son style) ; la fenêtre
// système n'apparaît qu'en SECOURS, si l'app ne l'a pas prise en charge sous alertWait (fermée, pas connectée, réduite).
// alertID = 0 (serveur plus ancien, ou alerte déjà annoncée) : pas d'attente, fenêtre système directe.
func (a *agent) notify(kind, title, msg string, alertID int64) {
	if time.Since(a.lastWarn[kind]) < time.Minute {
		return
	}
	a.lastWarn[kind] = time.Now()
	// Goroutine : l'attente et MessageBox sont bloquantes, elles ne doivent pas figer la boucle de mesure.
	go func() {
		if alertID != 0 && a.alertTaken(alertID) {
			return
		}
		t, _ := windows.UTF16PtrFromString(title)
		m, _ := windows.UTF16PtrFromString(msg)
		const mbOK, mbIconInfo, mbSetForeground, mbTopmost = 0x0, 0x40, 0x10000, 0x40000
		procMessageBoxW.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), mbOK|mbIconInfo|mbSetForeground|mbTopmost)
	}()
}

// ---------- Win32 ----------

func foreground() (exe, title string, hwnd windows.HWND) {
	hwnd = windows.GetForegroundWindow()
	if hwnd == 0 {
		return
	}
	buf := make([]uint16, 256)
	if n, _, _ := procGetWindowText.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf))); n > 0 {
		title = windows.UTF16ToString(buf[:n])
	}
	var pid uint32
	windows.GetWindowThreadProcessId(hwnd, &pid)
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return
	}
	defer windows.CloseHandle(h)
	pbuf := make([]uint16, windows.MAX_PATH)
	size := uint32(len(pbuf))
	if windows.QueryFullProcessImageName(h, 0, &pbuf[0], &size) == nil {
		exe = windows.UTF16ToString(pbuf[:size])
		rememberExePath(exe)
	}
	return
}

func killProcessByHwnd(hwnd windows.HWND) error {
	var pid uint32
	windows.GetWindowThreadProcessId(hwnd, &pid)
	if pid == 0 {
		return fmt.Errorf("pid introuvable pour la fenêtre active")
	}
	h, err := windows.OpenProcess(windows.PROCESS_TERMINATE, false, pid)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	return windows.TerminateProcess(h, 1)
}

func idleTime() time.Duration {
	type lastInputInfo struct{ cbSize, dwTime uint32 }
	li := lastInputInfo{cbSize: uint32(unsafe.Sizeof(lastInputInfo{}))}
	if r, _, _ := procGetLastInput.Call(uintptr(unsafe.Pointer(&li))); r == 0 {
		return 0
	}
	now, _, _ := procGetTickCount.Call()
	return time.Duration(uint32(now)-li.dwTime) * time.Millisecond // uint32 : gère le wrap des 49 jours
}

// newHTTPClient : client HTTP du serveur. Avec `certSha256`, le certificat du serveur est ÉPINGLÉ : on n'accepte que
// celui dont l'empreinte correspond (un certificat auto-signé ne passerait pas la vérification normale, mais n'importe
// quel autre certificat est refusé : pas de « confiance à tout »).
func newHTTPClient(cfg config, timeout time.Duration) *http.Client {
	pin := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(cfg.CertSHA256), ":", ""))
	if pin == "" {
		return &http.Client{Timeout: timeout}
	}
	tr := &http.Transport{TLSClientConfig: &tls.Config{
		MinVersion: tls.VersionTLS12,
		// IMPORTANT : InsecureSkipVerify coupe la vérification de chaîne, mais VerifyPeerCertificate refait la seule
		// vérification utile ici : l'empreinte du certificat présenté doit être exactement celle épinglée.
		InsecureSkipVerify: true,
		VerifyPeerCertificate: func(raw [][]byte, _ [][]*x509.Certificate) error {
			if len(raw) == 0 {
				return errors.New("aucun certificat présenté")
			}
			sum := sha256.Sum256(raw[0])
			if hex.EncodeToString(sum[:]) != pin {
				return errors.New("certificat du serveur différent de celui épinglé")
			}
			return nil
		},
	}}
	return &http.Client{Timeout: timeout, Transport: tr}
}
