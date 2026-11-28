//go:build windows

package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	webview2 "github.com/jchv/go-webview2"
)

// Fenêtre d'accès en HTML : l'écran React de l'app (app/gate.html, build `npm run build:gate` → cmd/agent/gateui) est
// EMBARQUÉ dans l'agent et affiché dans une fenêtre WebView2 plein écran, sans app Tauri à installer sur le PC de l'enfant.
//
// IMPORTANT — sécurité : l'agent sert la page sur 127.0.0.1 et RELAIE ses appels `/api/agent/gate*` vers le serveur en
// ajoutant lui-même le jeton de l'appareil (client à certificat épinglé comprise). La page ne voit donc jamais le jeton,
// et marche aussi avec un serveur en HTTPS auto-signé. Le relais refuse toute requête dont l'hôte n'est pas le nôtre
// (contre une page web quelconque qui viserait ce port) et ne couvre que les chemins de l'écran d'accès.
//
// L'hôte est `tauri.localhost` (résolu vers 127.0.0.1 par WebView2) : un passkey créé dans l'app Seuranta est lié à ce
// nom de domaine, donc utilisable ici. L'écran natif (gate_windows.go) reste dessous en secours.

//go:embed all:gateui
var gateAssets embed.FS

const gateHost = "tauri.localhost"

// appGate : la fenêtre WebView2, lancée et surveillée par l'agent. Si elle est absente, plante ou est fermée de force,
// l'écran natif reprend aussitôt le premier plan ; après 3 sorties en moins de 30 s on cesse d'insister pendant 5 min.
type appGate struct {
	mu       sync.Mutex
	w        webview2.WebView
	running  bool
	lastTry  time.Time
	failures []time.Time
	disabled string // raison pour laquelle la fenêtre ne peut pas exister sur ce PC (journalisée une fois)
	base     string // http://tauri.localhost:PORT
	started  bool
}

// startServer lance (une fois) le serveur local de la page et du relais ; retourne son adresse de base.
func (g *appGate) startServer(a *agent) (string, error) {
	if g.started {
		return g.base, nil
	}
	sub, err := fs.Sub(gateAssets, "gateui")
	if err != nil {
		return "", err
	}
	if _, err := fs.Stat(sub, "gate.html"); err != nil {
		return "", err // page non embarquée : `npm run build:gate` avant `go build`
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	base := "http://" + gateHost + ":" + strings.Split(ln.Addr().String(), ":")[1]
	files := http.FileServer(http.FS(sub))
	mux := http.NewServeMux()
	mux.HandleFunc("/api/agent/gate", func(w http.ResponseWriter, r *http.Request) { a.gateRelay(w, r, base) })
	mux.HandleFunc("/api/agent/gate/", func(w http.ResponseWriter, r *http.Request) { a.gateRelay(w, r, base) })
	mux.HandleFunc("/api/agent/info", func(w http.ResponseWriter, r *http.Request) { a.gateInfo(w, r, base) })
	mux.HandleFunc("/api/agent/server", func(w http.ResponseWriter, r *http.Request) { a.gateSetServer(w, r, base) })
	mux.Handle("/", files)
	go func() { _ = (&http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}).Serve(ln) }()
	g.base, g.started = base, true
	return base, nil
}

// agentVersion : injectée au build (`-ldflags "-X main.agentVersion=..."`, cf. scripts/build.ps1) ; "dev" sinon.
var agentVersion = "dev"

var (
	infoOnce sync.Once
	infoDev  deviceInfo
)

// gateInfo répond LOCALEMENT (jamais relayé au serveur) avec la version de l'agent et l'inventaire du poste, pour
// l'afficher sur l'écran d'accès. IMPORTANT : on retire la signature (Sig), qui sert à identifier le poste côté serveur.
func (a *agent) gateInfo(w http.ResponseWriter, r *http.Request, base string) {
	if r.Host != strings.TrimPrefix(base, "http://") {
		http.Error(w, "hôte refusé", http.StatusForbidden)
		return
	}
	infoOnce.Do(func() { infoDev = collectDevice() })
	d := infoDev
	d.Sig = ""
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(struct {
		AgentVersion string `json:"agentVersion"`
		deviceInfo
		Server string `json:"server"`
	}{agentVersion, d, a.cfg.Server})
}

// gateSetServer change l'adresse du serveur dans config.json (effectif au prochain démarrage de l'agent).
// IMPORTANT — sécurité : l'écran d'accès est devant l'enfant ; changer l'adresse vers un faux serveur qui « valide »
// l'accès contournerait tout. On exige donc le code de secours du jour, que seul un parent connaît (sans le consommer :
// il n'ouvre pas l'accès ici). Une installation protégée rend config.json non inscriptible pour l'enfant : l'erreur est
// renvoyée telle quelle, et c'est voulu.
func (a *agent) gateSetServer(w http.ResponseWriter, r *http.Request, base string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	fail := func(code int, msg string) {
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
	}
	if r.Host != strings.TrimPrefix(base, "http://") || r.Method != http.MethodPost {
		fail(http.StatusForbidden, "refusé")
		return
	}
	var b struct{ Server, Code string }
	if json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&b) != nil {
		fail(http.StatusBadRequest, "requête invalide")
		return
	}
	now := time.Now()
	if len(b.Code) != 6 || (b.Code != backupCode(a.cfg.Token, now) && b.Code != backupCode(a.cfg.Token, now.Add(-24*time.Hour))) {
		fail(http.StatusForbidden, "code de secours incorrect")
		return
	}
	srv := strings.TrimRight(strings.TrimSpace(b.Server), "/")
	if u, err := url.Parse(srv); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		fail(http.StatusBadRequest, "adresse invalide (http://hôte:port ou https://hôte:port)")
		return
	}
	cfg := a.cfg
	cfg.Server = srv
	out, _ := json.MarshalIndent(cfg, "", "  ")
	exe, _ := os.Executable()
	if err := os.WriteFile(filepath.Join(filepath.Dir(exe), "config.json"), out, 0o600); err != nil {
		fail(http.StatusForbidden, "config.json n’est pas modifiable depuis cette session (installation protégée)")
		return
	}
	log.Printf("config : adresse du serveur changée vers %s (redémarrage de l'agent nécessaire)", srv)
	_ = json.NewEncoder(w).Encode(map[string]string{"server": srv})
}

// gateRelay transmet une requête de la page au serveur Seuranta, avec le jeton de l'appareil.
func (a *agent) gateRelay(w http.ResponseWriter, r *http.Request, base string) {
	if r.Host != strings.TrimPrefix(base, "http://") {
		http.Error(w, "hôte refusé", http.StatusForbidden)
		return
	}
	body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	req, err := http.NewRequest(r.Method, strings.TrimRight(a.cfg.Server, "/")+r.URL.RequestURI(), bytes.NewReader(body))
	if err != nil {
		http.Error(w, "requête invalide", http.StatusBadRequest)
		return
	}
	req.Header.Set("X-Device-Token", a.cfg.Token)
	req.Header.Set("Content-Type", "application/json")
	// L'origine de la page : le serveur en déduit l'identité WebAuthn (passkey) ; elle n'est jamais celle du serveur.
	req.Header.Set("Origin", base)
	res, err := a.http.Do(req)
	if err != nil {
		a.gateRelayOffline(w, r, body)
		return
	}
	defer res.Body.Close()
	w.Header().Set("Content-Type", res.Header.Get("Content-Type"))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(res.StatusCode)
	_, _ = io.Copy(w, res.Body)
}

// usable : la fenêtre HTML est-elle possible sur ce PC ? (ni désactivée, ni en pause après des plantages répétés.)
// gateRelayOffline : serveur injoignable. La page HTML reste l'écran unique : l'agent lui répond avec le dernier état
// connu et accepte le code de secours du jour (même calcul que le serveur) ; le reste est impossible hors-ligne.
func (a *agent) gateRelayOffline(w http.ResponseWriter, r *http.Request, body []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/api/agent/gate":
		_ = json.NewEncoder(w).Encode(a.gateOfflineStatus())
	case r.Method == http.MethodPost && r.URL.Path == "/api/agent/gate/code":
		var b struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(body, &b)
		if a.gateOfflineCode(b.Code) {
			_ = json.NewEncoder(w).Encode(gateReply{})
			return
		}
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":"code incorrect"}`))
	default:
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"error":"serveur injoignable"}`))
	}
}

func (g *appGate) usable() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.disabled != "" {
		return false
	}
	cutoff := time.Now().Add(-30 * time.Second)
	n := 0
	for _, t := range g.failures {
		if t.After(cutoff) || time.Since(g.lastTry) < 5*time.Minute {
			n++
		}
	}
	return !(n >= 3 && time.Since(g.lastTry) < 5*time.Minute)
}

func (g *appGate) alive() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.w != nil
}

// ensure : ouvre la fenêtre quand l'accès est exigé (et le serveur joignable), la ferme sinon.
func (g *appGate) ensure(a *agent, required, online bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !required {
		if g.w != nil {
			g.w.Destroy() // poste WM_CLOSE : la fenêtre se détruit proprement (cf. run)
		}
		return
	}
	if g.running || g.disabled != "" || !online || time.Since(g.lastTry) < 3*time.Second {
		return
	}
	cutoff := time.Now().Add(-30 * time.Second)
	recent := g.failures[:0]
	for _, t := range g.failures {
		if t.After(cutoff) {
			recent = append(recent, t)
		}
	}
	g.failures = recent
	if len(g.failures) >= 3 && time.Since(g.lastTry) < 5*time.Minute {
		return
	}
	base, err := g.startServer(a)
	if err != nil {
		g.disabled = "page d'accès non embarquée ou port local indisponible : " + err.Error()
		log.Println("accès :", g.disabled, "— écran natif seul")
		return
	}
	g.lastTry = time.Now()
	g.running = true
	go g.run(base)
}

// run crée la fenêtre WebView2 sur SON fil (boucle de messages Windows) et n'en sort qu'à sa fermeture.
func (g *appGate) run(base string) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	start := time.Now()
	// Profil WebView2 propre à l'écran d'accès, dans le profil Windows de l'enfant (le seul endroit où il peut écrire).
	profile := filepath.Join(os.Getenv("LOCALAPPDATA"), "Seuranta", "gate-webview")
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		DataPath:      profile,
		AutoFocus:     true,
		WindowOptions: webview2.WindowOptions{Title: "Seuranta - accès", Width: 1280, Height: 800, Center: true},
	})
	if w == nil {
		g.mu.Lock()
		g.running, g.disabled = false, "WebView2 indisponible sur ce PC"
		g.mu.Unlock()
		log.Println("accès : WebView2 indisponible, écran natif seul")
		return
	}
	hwnd := uintptr(w.Window())
	fullscreenTopmost(hwnd)
	w.Init("window.__GATE__ = { relay: true };")
	_ = w.Bind("gateQuit", func() { w.Destroy() })
	w.Navigate(base + "/gate.html")

	g.mu.Lock()
	g.w = w
	g.mu.Unlock()
	log.Println("accès : fenêtre HTML affichée")

	// Se replace au premier plan en continu : la touche Windows ou un autre programme ne doivent pas passer devant.
	stop := make(chan struct{})
	go func() {
		t := time.NewTicker(500 * time.Millisecond)
		defer t.Stop()
		for {
			select {
			case <-stop:
				return
			case <-t.C:
				procSetWindowPos.Call(hwnd, ^uintptr(0), 0, 0, 0, 0, 0x43) // HWND_TOPMOST, SWP_NOMOVE|NOSIZE|SHOWWINDOW
				procSetForegroundWin.Call(hwnd)
			}
		}
	}()
	// IMPORTANT : on ne ferme PAS la fenêtre après Run. Destroy() ne fait que POSTER WM_CLOSE : une fois la boucle de
	// messages terminée plus personne ne le traite, et la fenêtre resterait là, figée — la lecture du titre de la
	// fenêtre active par l'agent (qui s'adresse à toutes les fenêtres) se bloquerait dessus. Run ne se termine que
	// APRÈS la destruction de la fenêtre (WM_CLOSE → WM_DESTROY → fin de boucle) : tout appel de fermeture passe par Destroy.
	w.Run()
	close(stop)

	g.mu.Lock()
	g.w, g.running = nil, false
	if time.Since(start) < 30*time.Second {
		g.failures = append(g.failures, time.Now())
	}
	g.mu.Unlock()
	log.Println("accès : fenêtre HTML fermée")
}

var procSetWindowLongPtr = user32.NewProc("SetWindowLongPtrW")

// fullscreenTopmost : sans bordure, sans bouton dans la barre des tâches, sur tous les écrans, au-dessus de tout.
func fullscreenTopmost(hwnd uintptr) {
	vx, _, _ := procGetSystemMetrics.Call(76) // SM_XVIRTUALSCREEN
	vy, _, _ := procGetSystemMetrics.Call(77)
	vw, _, _ := procGetSystemMetrics.Call(78)
	vh, _, _ := procGetSystemMetrics.Call(79)
	procSetWindowLongPtr.Call(hwnd, ^uintptr(15), 0x90000000)      // GWL_STYLE (-16) = WS_POPUP | WS_VISIBLE
	procSetWindowLongPtr.Call(hwnd, ^uintptr(19), 0x88)            // GWL_EXSTYLE (-20) = WS_EX_TOPMOST | WS_EX_TOOLWINDOW
	procSetWindowPos.Call(hwnd, ^uintptr(0), vx, vy, vw, vh, 0x60) // HWND_TOPMOST, SWP_FRAMECHANGED | SWP_SHOWWINDOW
}
