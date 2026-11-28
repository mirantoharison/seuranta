package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"seuranta/internal/store"
)

// Notifications push vers les parents (ntfy, Telegram ou webhook JSON générique).
// Le serveur écoute le journal d'activité (Store.SetOnEvent) : tout événement déjà « visible » du parent peut être poussé.
// IMPORTANT : l'envoi est asynchrone et ne bloque jamais une mesure ; un échec est mémorisé (page Santé), jamais fatal.

// NotifyCfg : le réglage global (clé « notify » de la table settings).
type NotifyCfg struct {
	Enabled bool     `json:"enabled"`
	Kind    string   `json:"kind"`   // ntfy | telegram | webhook
	URL     string   `json:"url"`    // ntfy : serveur (défaut https://ntfy.sh) ; webhook : URL complète
	Topic   string   `json:"topic"`  // ntfy : sujet ; telegram : identifiant du chat
	Token   string   `json:"token"`  // telegram : jeton du bot (jamais renvoyé en clair)
	Lang    string   `json:"lang"`   // fr | en
	Events  []string `json:"events"` // genres d'événements poussés
}

// maskedToken : ce que l'écran reçoit à la place du jeton ; le renvoyer tel quel conserve l'ancien.
const maskedToken = "••••••••"

// notifyKinds : les genres d'événements qu'on sait pousser, avec leur état par défaut.
var notifyKinds = map[string]bool{
	"request": true, "agent_off": true, "clock": true, "lock": true, "newapp": true, "newdevice": true, "vm": true,
	"agent_on": false, "block": false, "threshold": true, "anomaly": true, "guest": false, "goal": false,
}

func defaultNotify() NotifyCfg {
	c := NotifyCfg{Kind: "ntfy", URL: "https://ntfy.sh", Lang: "fr"}
	for k, on := range notifyKinds {
		if on {
			c.Events = append(c.Events, k)
		}
	}
	return c
}

func (c NotifyCfg) valid() bool {
	if c.Kind != "ntfy" && c.Kind != "telegram" && c.Kind != "webhook" {
		return false
	}
	if c.Lang != "fr" && c.Lang != "en" {
		return false
	}
	for _, e := range c.Events {
		if _, ok := notifyKinds[e]; !ok {
			return false
		}
	}
	if !c.Enabled {
		return true
	}
	switch c.Kind {
	case "ntfy":
		return c.Topic != "" && (c.URL == "" || strings.HasPrefix(c.URL, "http"))
	case "telegram":
		return c.Topic != "" && c.Token != ""
	}
	return strings.HasPrefix(c.URL, "http")
}

// notifier : état volatil des notifications (anti-répétition, dernier résultat).
type notifier struct {
	mu         sync.Mutex
	last       map[string]time.Time
	mobileSeen map[string]time.Time      // dernier usage de l'accès mobile, par adresse du serveur (cf. mobileaccess.go)
	guardSeen  map[int64]time.Time       // dernière interrogation de l'assistant réseau, par enfant (cf. agentNetPause)
	seen       map[int64]map[string]bool // applications déjà vues par enfant (cf. noteNewApps)
	lastOK     time.Time
	lastErr    string
	client     *http.Client
}

func newNotifier() *notifier {
	return &notifier{last: map[string]time.Time{}, seen: map[int64]map[string]bool{}, guardSeen: map[int64]time.Time{}, mobileSeen: map[string]time.Time{}, client: &http.Client{Timeout: 8 * time.Second}}
}

func (s *Server) loadNotify() NotifyCfg {
	cfg := defaultNotify()
	if raw, ok := s.st.Setting("notify"); ok {
		_ = json.Unmarshal([]byte(raw), &cfg)
	}
	return cfg
}

// notifyText : titre et corps d'un événement, dans la langue choisie. Renvoie "" si le genre n'a pas de texte.
func notifyText(lang, child string, ev store.Event) (title, body string) {
	en := lang == "en"
	pick := func(fr, enT string) string {
		if en {
			return enT
		}
		return fr
	}
	title = child
	d := ev.Detail
	switch ev.Kind {
	case "request":
		return title, pick("Demande de temps en plus ("+ev.Category+")", "Requests more time ("+ev.Category+")")
	case "agent_off":
		if d == "bed" {
			return title, pick("L'agent s'est arrêté pendant l'heure du coucher.", "The agent stopped during bedtime.")
		}
		return title, pick("L'agent ne répond plus (PC éteint, réseau coupé ou agent arrêté).", "The agent stopped responding (PC off, network down or agent stopped).")
	case "agent_on":
		return title, pick("L'agent est de retour ("+d+" min de silence).", "The agent is back ("+d+" min of silence).")
	case "clock":
		return title, pick("L'horloge du PC a été modifiée (écart de "+d+" min).", "The PC clock was changed (off by "+d+" min).")
	case "lock":
		return title, pick("PC verrouillé : limite atteinte.", "PC locked: limit reached.")
	case "block":
		return title, pick("Temps écoulé pour "+ev.Category+".", "Time is up for "+ev.Category+".")
	case "threshold":
		return title, pick("Seuil d'usage atteint.", "Usage threshold reached.")
	case "anomaly":
		return title, pick("Usage inhabituel détecté.", "Unusual usage detected.")
	case "newapp":
		return title, pick("Nouvelle application : "+d+" (classée « "+ev.Category+" »).", "New application: "+d+" (filed under \""+ev.Category+"\").")
	case "newdevice":
		return title, pick("Nouvel ordinateur connecté : "+d+".", "New computer connected: "+d+".")
	case "vm":
		return title, pick("L'agent tourne dans une machine virtuelle : "+d+".", "The agent is running in a virtual machine: "+d+".")
	case "guest":
		return title, pick("Mode invité : "+d+" min.", "Guest mode: "+d+" min.")
	case "goal":
		return title, pick("Objectif : "+d, "Goal: "+d)
	}
	return "", ""
}

// onEvent : appelé en goroutine par le store pour chaque événement écrit.
func (s *Server) onEvent(childID int64, ev store.Event) {
	cfg := s.loadNotify()
	if !cfg.Enabled || !cfg.valid() {
		return
	}
	ok := false
	for _, k := range cfg.Events {
		if k == ev.Kind {
			ok = true
		}
	}
	if !ok {
		return
	}
	// Anti-répétition : un blocage ou un verrouillage peut se reproduire en rafale.
	if ev.Kind == "block" || ev.Kind == "lock" || ev.Kind == "threshold" {
		k := strconv.FormatInt(childID, 10) + "|" + ev.Kind + "|" + ev.Category
		s.nt.mu.Lock()
		if t, seen := s.nt.last[k]; seen && time.Since(t) < 10*time.Minute {
			s.nt.mu.Unlock()
			return
		}
		s.nt.last[k] = time.Now()
		s.nt.mu.Unlock()
	}
	name := "Seuranta"
	if c, err := s.st.Child(childID); err == nil {
		name = c.Name
	}
	title, body := notifyText(cfg.Lang, name, ev)
	if body == "" {
		return
	}
	s.pushNotification(cfg, title, body, ev.Kind, name)
}

// pushNotification envoie un message ; le résultat est mémorisé pour la page Santé.
func (s *Server) pushNotification(cfg NotifyCfg, title, body, kind, child string) error {
	var url string
	var payload any
	switch cfg.Kind {
	case "ntfy":
		base := strings.TrimRight(cfg.URL, "/")
		if base == "" {
			base = "https://ntfy.sh"
		}
		url = base
		prio := 3
		if kind == "agent_off" || kind == "clock" || kind == "vm" {
			prio = 4
		}
		payload = map[string]any{"topic": cfg.Topic, "title": title, "message": body, "priority": prio, "tags": []string{"eyes"}}
	case "telegram":
		url = "https://api.telegram.org/bot" + cfg.Token + "/sendMessage"
		payload = map[string]any{"chat_id": cfg.Topic, "text": title + "\n" + body}
	default:
		url = cfg.URL
		payload = map[string]any{"child": child, "kind": kind, "title": title, "message": body, "ts": time.Now().Unix()}
	}
	b, _ := json.Marshal(payload)
	res, err := s.nt.client.Post(url, "application/json", bytes.NewReader(b))
	if err == nil {
		defer res.Body.Close()
		if res.StatusCode >= 300 {
			err = &httpStatusError{res.StatusCode}
		}
	}
	s.nt.mu.Lock()
	if err != nil {
		// IMPORTANT : l'URL (qui peut contenir le jeton du bot) n'est jamais conservée dans le message d'erreur.
		s.nt.lastErr = errKind(err)
	} else {
		s.nt.lastOK, s.nt.lastErr = time.Now(), ""
	}
	s.nt.mu.Unlock()
	return err
}

type httpStatusError struct{ code int }

func (e *httpStatusError) Error() string { return "HTTP " + strconv.Itoa(e.code) }

// errKind : message d'erreur sans l'URL (déjà masquée par net/http pour les erreurs de transport, mais on borne tout).
func errKind(err error) string {
	if _, ok := err.(*httpStatusError); ok {
		return err.Error()
	}
	return "envoi impossible (réseau ou adresse)"
}

func (s *Server) getNotify(w http.ResponseWriter, r *http.Request) {
	cfg := s.loadNotify()
	if cfg.Token != "" {
		cfg.Token = maskedToken
	}
	s.nt.mu.Lock()
	out := map[string]any{"cfg": cfg, "lastErr": s.nt.lastErr, "kinds": notifyKindList()}
	if !s.nt.lastOK.IsZero() {
		out["lastOk"] = s.nt.lastOK.Unix()
	}
	s.nt.mu.Unlock()
	writeJSON(w, 200, out)
}

func notifyKindList() []string {
	return []string{"request", "agent_off", "agent_on", "clock", "lock", "block", "threshold", "anomaly", "newapp", "newdevice", "vm", "guest", "goal"}
}

func (s *Server) putNotify(w http.ResponseWriter, r *http.Request) {
	var cfg NotifyCfg
	if readJSON(r, &cfg) != nil {
		fail(w, 400, "réglage invalide")
		return
	}
	if cfg.Token == maskedToken {
		cfg.Token = s.loadNotify().Token
	}
	if cfg.Events == nil {
		cfg.Events = []string{}
	}
	if !cfg.valid() {
		fail(w, 400, "réglage invalide : adresse, sujet ou jeton manquant")
		return
	}
	b, _ := json.Marshal(cfg)
	if err := s.st.SetSetting("notify", string(b)); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// testNotify envoie un message d'essai avec le réglage enregistré (ou, s'il est fourni, celui du formulaire).
func (s *Server) testNotify(w http.ResponseWriter, r *http.Request) {
	cfg := s.loadNotify()
	var in NotifyCfg
	if readJSON(r, &in) == nil && in.Kind != "" {
		if in.Token == maskedToken {
			in.Token = cfg.Token
		}
		cfg = in
	}
	cfg.Enabled = true
	if !cfg.valid() {
		fail(w, 400, "réglage incomplet")
		return
	}
	title, body := "Seuranta", "Notification d'essai : tout fonctionne."
	if cfg.Lang == "en" {
		body = "Test notification: everything works."
	}
	if err := s.pushNotification(cfg, title, body, "test", "Seuranta"); err != nil {
		fail(w, 502, errKind(err))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
