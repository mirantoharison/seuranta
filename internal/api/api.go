// Package api expose l'API HTTP : parents (Bearer), agents/enfants (X-Device-Token).
package api

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"

	"seuranta/internal/classify"
	"seuranta/internal/store"
)

const (
	// Au-delà, l'agent est considéré hors-ligne (3 envois manqués à 10 s).
	offlineMin = 35 * time.Second
	// Durée maximale d'une attente longue de l'agent (« wait ») et d'une synchronisation expresse.
	waitTimeout = 20 * time.Second
	// Plafond de ce qu'un parent peut accorder d'un coup en réponse à une demande.
	maxGrantMin = 240
	syncTimeout = 4 * time.Second
	// Plus ancien que ça, un échantillon est refusé (horloge/lot corrompu).
	maxSampleAgo = 48 * time.Hour
	// Cadence d'envoi par défaut de l'agent ; NextSec ne la dépasse jamais.
	defaultFlushSec = 10
	// Un écran en mode live réinterroge chaque seconde ; sans nouvelle requête pendant ce
	// délai, on revient à la cadence normale (écran fermé : l'agent ne spamme pas le réseau).
	watchTTL   = 5 * time.Second
	sessionTTL = 7 * 24 * time.Hour
	// Plafond d'un échantillon : empêche un agent bogué/malveillant de gonfler l'usage.
	maxSampleSeconds = 60
	warnMinutes      = 5
)

type Server struct {
	st       *store.Store
	mu       sync.Mutex
	sessions map[string]time.Time
	live     map[int64]liveState     // protégé par mu
	syncReq  map[int64]chan struct{} // demande expresse parent → agent (tampon 1) ; protégé par mu
	beat     map[int64]chan struct{} // fermé au prochain heartbeat de l'enfant ; protégé par mu
	watched  map[int64]time.Time     // enfant → fin du « mode live » demandé par un écran ; protégé par mu
	// Dernier état journalisé par enfant : on n'écrit un événement qu'aux TRANSITIONS (sinon un blocage
	// répéterait une ligne à chaque envoi). Volatile par nature ; protégé par mu.
	lastApp      map[int64]string
	lastFolder   map[int64]string // dernier dossier de l'Explorateur journalisé (évite de répéter le même)
	lastAction   map[int64]string
	limitHit     map[string]time.Time // premier instant où une catégorie a épuisé son quota (clé enfant|catégorie|jour)
	limitNoticed map[string]bool      // phase déjà annoncée à l'enfant (une seule fois par phase)
	warned       map[string]bool      // paliers d'avertissement déjà donnés
	pausedUntil  map[int64]time.Time  // verrouillage en cours (règle « lock » avec pause)
	alerts       map[int64]*alert     // dernière alerte par enfant (cf. alerts.go) ; protégé par mu
	alertSeq     int64
	// Connexion d'un appareil (cf. pairing.go) : essais ratés par adresse, cérémonies WebAuthn en cours.
	// Volatiles par nature ; protégés par mu.
	pairFails  map[string]*failCount
	ceremonies map[string]ceremony
	guard      map[int64]*guardState // surveillance de l'agent (cf. guard.go) ; protégé par mu
	actors     map[string]actor      // jeton de session → compte parent connecté (cf. parents.go) ; protégé par mu
	streaks    map[int64]*streak     // utilisation continue en cours (rappel de pause, cf. breaks.go) ; protégé par mu
	// Alertes de seuil / anomalies (cf. insights.go) : dernier contrôle par enfant, et ce qui a déjà été signalé aujourd'hui.
	insightAt   map[int64]time.Time
	insightDone map[string]bool
	// Écran d'accès (cf. gate.go) : demandes en attente, codes à usage unique, essais ratés. Volatiles ; protégés par mu.
	gatePending map[int64]time.Time
	gateCodes   map[int64]*gateCode
	gateTries   map[int64]*gateTries
	nt          *notifier // notifications push + état « santé » (cf. notify.go)
}

// New construit le routeur complet (CORS inclus).
func New(st *store.Store) http.Handler {
	s := &Server{st: st, sessions: map[string]time.Time{}, live: map[int64]liveState{}, watched: map[int64]time.Time{},
		syncReq: map[int64]chan struct{}{}, beat: map[int64]chan struct{}{}, lastApp: map[int64]string{}, lastFolder: map[int64]string{}, lastAction: map[int64]string{}, alerts: map[int64]*alert{}, limitHit: map[string]time.Time{}, limitNoticed: map[string]bool{}, warned: map[string]bool{}, pausedUntil: map[int64]time.Time{},
		pairFails: map[string]*failCount{}, ceremonies: map[string]ceremony{}, guard: map[int64]*guardState{}, actors: map[string]actor{}, streaks: map[int64]*streak{}, insightAt: map[int64]time.Time{}, insightDone: map[string]bool{}, gatePending: map[int64]time.Time{}, gateCodes: map[int64]*gateCode{}, gateTries: map[int64]*gateTries{}}
	s.nt = newNotifier()
	st.SetOnEvent(s.onEvent)
	go s.watchAgents()
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/status", s.status)
	mux.HandleFunc("POST /api/setup", s.setup)
	mux.HandleFunc("POST /api/login", s.login)

	// Parent
	mux.HandleFunc("GET /api/children", s.parent(s.listChildren))
	mux.HandleFunc("POST /api/children", s.parent(s.createChild))
	mux.HandleFunc("DELETE /api/children/{id}", s.parent(s.deleteChild))
	mux.HandleFunc("GET /api/children/{id}/overview", s.parent(s.overview))
	mux.HandleFunc("GET /api/children/{id}/apps/{exe}/titles", s.parent(s.parentAppTitles))
	mux.HandleFunc("GET /api/me/apps/{exe}/titles", s.device(s.meAppTitles))
	mux.HandleFunc("GET /api/children/{id}/history", s.parent(s.parentHistory))
	mux.HandleFunc("GET /api/children/{id}/apps", s.parent(s.parentApps))
	mux.HandleFunc("GET /api/me/history", s.device(s.meHistory))
	mux.HandleFunc("GET /api/me/alert", s.device(s.meAlert))
	mux.HandleFunc("GET /api/me/rules", s.device(s.meRules))
	mux.HandleFunc("GET /api/me/app-categories", s.device(s.meAppCats))
	mux.HandleFunc("GET /api/me/app-limits", s.device(s.meAppLimits))
	mux.HandleFunc("GET /api/me/focus", s.device(s.meFocus))
	mux.HandleFunc("PUT /api/me/theme", s.device(s.putMyTheme))
	mux.HandleFunc("GET /api/parent/whoami", s.parent(s.whoami))
	mux.HandleFunc("GET /api/children/{id}/gate", s.parent(s.getGate))
	mux.HandleFunc("PUT /api/children/{id}/gate", s.parent(s.putGate))
	mux.HandleFunc("POST /api/children/{id}/gate/approve", s.parent(s.approveGate))
	mux.HandleFunc("POST /api/children/{id}/gate/code", s.parent(s.newGateCode))
	mux.HandleFunc("PUT /api/children/{id}/gate/pin", s.parent(s.putGatePin))
	mux.HandleFunc("GET /api/agent/gate", s.device(s.agentGate))
	mux.HandleFunc("POST /api/agent/gate/request", s.device(s.agentGateRequest))
	mux.HandleFunc("POST /api/agent/gate/code", s.device(s.agentGateCode))
	mux.HandleFunc("POST /api/agent/gate/passkey/begin", s.device(s.gatePasskeyBegin))
	mux.HandleFunc("POST /api/agent/gate/passkey/finish", s.device(s.gatePasskeyFinish))
	mux.HandleFunc("GET /api/family", s.parent(s.family))
	mux.HandleFunc("GET /api/children/{id}/insights", s.parent(s.getInsights))
	mux.HandleFunc("PUT /api/children/{id}/insights", s.parent(s.putInsights))
	mux.HandleFunc("GET /api/children/{id}/break-reminder", s.parent(s.getBreak))
	mux.HandleFunc("PUT /api/children/{id}/break-reminder", s.parent(s.putBreak))
	mux.HandleFunc("GET /api/me/break-reminder", s.device(s.meBreak))
	mux.HandleFunc("GET /api/children/{id}/shared-budget", s.parent(s.getShared))
	mux.HandleFunc("PUT /api/children/{id}/shared-budget", s.parent(s.putShared))
	mux.HandleFunc("GET /api/me/shared-budget", s.device(s.meShared))
	mux.HandleFunc("GET /api/exceptions", s.parent(s.listExceptions))
	mux.HandleFunc("POST /api/exceptions", s.parent(s.createException))
	mux.HandleFunc("DELETE /api/exceptions/{id}", s.parent(s.deleteException))
	mux.HandleFunc("GET /api/me/exceptions", s.device(s.meExceptions))
	mux.HandleFunc("GET /api/parents", s.parent(s.listParents))
	mux.HandleFunc("POST /api/parents", s.parent(s.createParent))
	mux.HandleFunc("DELETE /api/parents/{id}", s.parent(s.deleteParent))
	mux.HandleFunc("GET /api/audit", s.parent(s.listAudit))
	mux.HandleFunc("GET /api/me/report", s.device(s.meReport))
	mux.HandleFunc("GET /api/children/{id}/report", s.parent(s.parentReport))
	mux.HandleFunc("GET /api/children/{id}/focus", s.parent(s.getFocus))
	mux.HandleFunc("PUT /api/children/{id}/focus", s.parent(s.putFocus))
	mux.HandleFunc("POST /api/children/{id}/focus/start", s.parent(s.startFocus))
	mux.HandleFunc("GET /api/children/{id}/app-limits", s.parent(s.getAppLimits))
	mux.HandleFunc("PUT /api/children/{id}/app-limits", s.parent(s.putAppLimit))
	mux.HandleFunc("GET /api/children/{id}/app-categories", s.parent(s.getAppCats))
	mux.HandleFunc("PUT /api/children/{id}/app-categories", s.parent(s.putAppCat))
	mux.HandleFunc("GET /api/children/{id}/rules", s.parent(s.getRules))
	mux.HandleFunc("GET /api/children/{id}/known-apps", s.parent(s.knownApps))
	mux.HandleFunc("PUT /api/children/{id}/rules", s.parent(s.putRules))
	mux.HandleFunc("GET /api/agent/alert-status", s.device(s.agentAlertStatus))
	mux.HandleFunc("GET /api/me/apps", s.device(s.meApps))
	mux.HandleFunc("PUT /api/children/{id}/limits", s.parent(s.putLimits))
	mux.HandleFunc("PUT /api/children/{id}/bedtime", s.parent(s.putBedtime))
	mux.HandleFunc("PUT /api/children/{id}/sync-interval", s.parent(s.putSyncInterval))
	mux.HandleFunc("POST /api/children/{id}/sync", s.parent(s.requestSync))
	mux.HandleFunc("GET /api/requests", s.parent(s.listRequests))
	mux.HandleFunc("POST /api/requests/{id}/decide", s.parent(s.decide))
	mux.HandleFunc("GET /api/categories", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, classify.Categories) })

	mux.HandleFunc("PUT /api/children/{id}/profile", s.parent(s.putProfile))
	mux.HandleFunc("GET /api/children/{id}/auth", s.parent(s.childAuth))
	mux.HandleFunc("POST /api/children/{id}/totp/setup", s.parent(s.totpSetup))
	mux.HandleFunc("POST /api/children/{id}/totp/confirm", s.parent(s.totpConfirm))
	mux.HandleFunc("DELETE /api/children/{id}/totp", s.parent(s.totpReset))
	mux.HandleFunc("DELETE /api/children/{id}/passkeys", s.parent(s.passkeysRevoke))

	// Connexion d'un appareil enfant (sans authentification : c'est ce qui la fournit)
	mux.HandleFunc("POST /api/pair/totp", s.pairTOTP)
	mux.HandleFunc("POST /api/pair/passkey/begin", s.pairPasskeyBegin)
	mux.HandleFunc("POST /api/pair/passkey/finish", s.pairPasskeyFinish)

	// Notifications, contrôle fin, bien-être, santé, accès mobile
	mux.HandleFunc("GET /api/notify", s.parent(s.getNotify))
	mux.HandleFunc("PUT /api/notify", s.parent(s.putNotify))
	mux.HandleFunc("POST /api/notify/test", s.parent(s.testNotify))
	mux.HandleFunc("GET /api/children/{id}/windows", s.parent(s.getWindows))
	mux.HandleFunc("PUT /api/children/{id}/windows", s.parent(s.putWindows))
	mux.HandleFunc("GET /api/me/windows", s.device(s.meWindows))
	mux.HandleFunc("GET /api/children/{id}/guest", s.parent(s.getFlag("guest")))
	mux.HandleFunc("POST /api/children/{id}/guest", s.parent(s.startFlag("guest", "guest", maxGuestMin)))
	mux.HandleFunc("GET /api/me/guest", s.device(s.meFlag("guest")))
	mux.HandleFunc("GET /api/children/{id}/netpause", s.parent(s.getFlag("netpause")))
	mux.HandleFunc("POST /api/children/{id}/netpause", s.parent(s.startFlag("netpause", "netpause", maxNetPauseMin)))
	mux.HandleFunc("GET /api/me/netpause", s.device(s.meFlag("netpause")))
	mux.HandleFunc("GET /api/children/{id}/netguard", s.parent(s.getNetGuard))
	mux.HandleFunc("PUT /api/children/{id}/netguard", s.parent(s.putNetGuard))
	mux.HandleFunc("GET /api/me/netguard", s.device(func(w http.ResponseWriter, r *http.Request, c store.Child) { writeJSON(w, 200, s.guardView(c.ID)) }))
	// Assistant réseau de l'agent (tâche SYSTEM) : route légère, sans effet sur le décompte ni la présence.
	mux.HandleFunc("GET /api/agent/netpause", s.device(s.agentNetPause))
	mux.HandleFunc("GET /api/children/{id}/goals", s.parent(s.getGoals))
	mux.HandleFunc("PUT /api/children/{id}/goals", s.parent(s.putGoals))
	mux.HandleFunc("GET /api/me/goals", s.device(s.meGoals))
	mux.HandleFunc("GET /api/children/{id}/heatmap", s.parent(s.parentHeatmap))
	mux.HandleFunc("GET /api/me/heatmap", s.device(s.meHeatmap))
	mux.HandleFunc("GET /api/health", s.parent(s.health))
	mux.HandleFunc("GET /api/mobile-link", s.parent(s.mobileLink))
	mux.HandleFunc("PUT /api/mobile", s.parent(s.putMobile))
	s.mobileRoutes(mux)

	// Agent + vue enfant
	mux.HandleFunc("POST /api/agent/heartbeat", s.device(s.heartbeat))
	mux.HandleFunc("GET /api/agent/wait", s.device(s.agentWait))
	mux.HandleFunc("POST /api/agent/device", s.device(s.deviceReport))
	mux.HandleFunc("GET /api/children/{id}/devices", s.parent(s.listDevices))
	mux.HandleFunc("GET /api/me/devices", s.device(func(w http.ResponseWriter, r *http.Request, c store.Child) { s.writeDevices(w, c.ID) }))
	mux.HandleFunc("POST /api/agent/app-paths", s.device(s.appPathsPut))
	mux.HandleFunc("POST /api/agent/icons/check", s.device(s.iconCheck))
	mux.HandleFunc("POST /api/agent/icons", s.device(s.iconPut))
	mux.HandleFunc("GET /api/icons", s.parent(s.icons))
	mux.HandleFunc("GET /api/me/icons", s.device(func(w http.ResponseWriter, r *http.Request, _ store.Child) { s.icons(w, r) }))
	mux.HandleFunc("GET /api/me", s.device(s.me))
	mux.HandleFunc("GET /api/me/requests", s.device(s.meRequests))
	mux.HandleFunc("POST /api/me/requests", s.device(s.meCreateRequest))
	mux.HandleFunc("GET /api/me/auth", s.device(s.meAuth))
	mux.HandleFunc("GET /api/me/passkey", s.device(s.passkeyInfo))
	mux.HandleFunc("POST /api/me/passkey/begin", s.device(s.passkeyBegin))
	mux.HandleFunc("POST /api/me/passkey/finish", s.device(s.passkeyFinish))

	return cors(s.mobileGuard(mux))
}

// ---------- helpers ----------

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func readJSON(r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(nil, r.Body, 1<<20)
	return json.NewDecoder(r.Body).Decode(v)
}

// cors : l'auth passe par en-têtes (pas de cookies) → autoriser toute origine est sûr,
// et nécessaire car l'app Tauri sert depuis tauri://localhost / http://tauri.localhost.
func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Device-Token")
		h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func pathID(r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id, err == nil && id > 0
}

// ---------- auth parent ----------

func (s *Server) status(w http.ResponseWriter, r *http.Request) {
	_, ok := s.st.Setting("pin_hash")
	// `name` : nom du PC qui héberge le serveur, pour que l'écran de connexion dise « Connecté à … ».
	name, _ := os.Hostname()
	writeJSON(w, 200, map[string]any{"setup": ok, "name": name})
}

type pinBody struct {
	Pin string `json:"pin"`
}

func (s *Server) setup(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.st.Setting("pin_hash"); ok {
		fail(w, 409, "déjà configuré")
		return
	}
	var b pinBody
	if readJSON(r, &b) != nil || len(b.Pin) < 4 {
		fail(w, 400, "PIN de 4 caractères minimum")
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(b.Pin), bcrypt.DefaultCost)
	if err != nil || s.st.SetSetting("pin_hash", string(hash)) != nil {
		fail(w, 500, "erreur interne")
		return
	}
	writeJSON(w, 200, map[string]string{"token": s.newSession(actor{primaryName, store.RoleAdmin})})
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	_, ok := s.st.Setting("pin_hash")
	var b pinBody
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	who, found := s.pinOwner(b.Pin)
	if !found {
		// Délai fixe : freine le brute-force du PIN sans verrouiller le parent légitime.
		time.Sleep(800 * time.Millisecond)
		fail(w, 401, "PIN incorrect")
		return
	}
	writeJSON(w, 200, map[string]string{"token": s.newSession(who)})
}

func (s *Server) newSession(a actor) string {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	t := hex.EncodeToString(b)
	s.mu.Lock()
	s.sessions[t] = time.Now().Add(sessionTTL)
	s.actors[t] = a
	s.mu.Unlock()
	return t
}

func (s *Server) parent(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		s.mu.Lock()
		exp, ok := s.sessions[t]
		if ok && time.Now().After(exp) {
			delete(s.sessions, t)
			delete(s.actors, t)
			ok = false
		}
		a := s.actors[t]
		s.mu.Unlock()
		if !ok {
			fail(w, 401, "non authentifié")
			return
		}
		// Compte « limité » : lecture seule, sauf répondre aux demandes de temps et synchroniser.
		if a.Role == store.RoleLimited && r.Method != http.MethodGet && !limitedAllowed[r.Pattern] {
			fail(w, 403, "ce compte ne peut pas modifier les réglages")
			return
		}
		rec := &statusRecorder{ResponseWriter: w, code: http.StatusOK}
		h(rec, r)
		s.auditAfter(r, a, rec.code)
	}
}

// ---------- auth appareil ----------

type deviceHandler func(w http.ResponseWriter, r *http.Request, c store.Child)

func (s *Server) device(h deviceHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := s.st.ChildByToken(r.Header.Get("X-Device-Token"))
		if err != nil {
			fail(w, 401, "appareil inconnu")
			return
		}
		h(w, r, c)
	}
}

// ---------- parent : enfants ----------

func (s *Server) listChildren(w http.ResponseWriter, r *http.Request) {
	cs, err := s.st.ListChildren()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, cs)
}

func (s *Server) createChild(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Name string `json:"name"`
	}
	name := ""
	if readJSON(r, &b) == nil {
		name = strings.TrimSpace(b.Name)
	}
	if name == "" || len(name) > 40 {
		fail(w, 400, "nom invalide")
		return
	}
	c, err := s.st.CreateChild(name)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 201, c)
}

func (s *Server) deleteChild(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	if err := s.st.DeleteChild(id); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type categoryStat struct {
	Category  string `json:"category"`
	UsedSec   int    `json:"usedSec"`
	LimitMin  int    `json:"limitMin"` // 0 = illimité
	ExtraMin  int    `json:"extraMin"`
	Remaining *int   `json:"remainingMin"` // nil = illimité ; arrondi supérieur
	// RemainingSec : reste exact en secondes (nil = illimité), pour déclencher blocage et
	// avertissement à la seconde près plutôt qu'à la minute entamée.
	RemainingSec *int `json:"remainingSec"`
}

// stats calcule l'état par catégorie pour un jour donné (partagé par parent et enfant).
func (s *Server) stats(childID int64, day string) ([]categoryStat, error) {
	used, err := s.st.UsageByCategory(childID, day)
	if err != nil {
		return nil, err
	}
	limits, err := s.limitsForDay(childID, day)
	if err != nil {
		return nil, err
	}
	extra, err := s.st.ExtraMinutes(childID, day)
	if err != nil {
		return nil, err
	}
	out := make([]categoryStat, 0, len(classify.Categories))
	for _, cat := range classify.Categories {
		cs := categoryStat{Category: cat, UsedSec: used[cat], LimitMin: limits[cat], ExtraMin: extra[cat]}
		if cs.LimitMin > 0 {
			sec := max((cs.LimitMin+cs.ExtraMin)*60-cs.UsedSec, 0)
			rem := (sec + 59) / 60 // arrondi supérieur : 30 s restantes = 1 min
			cs.RemainingSec, cs.Remaining = &sec, &rem
		}
		out = append(out, cs)
	}
	s.applySharedBudget(childID, day, out)
	return out, nil
}

func (s *Server) overview(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	c, err := s.st.Child(id)
	if err != nil {
		fail(w, 404, "enfant introuvable")
		return
	}
	day := r.URL.Query().Get("day")
	if _, err := time.Parse("2006-01-02", day); err != nil {
		day = store.Today()
	}
	cats, err := s.stats(id, day)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	ins, err := s.insights(id, day)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	now := time.Now()
	s.watch(id, r, now)
	ins["child"], ins["day"], ins["categories"] = c, day, cats
	// Les deux jeux de quotas (semaine / week-end) pour l'écran de réglage ; `categories` ne porte que celui du jour.
	if all, err := s.allLimits(id); err == nil {
		ins["limitsAll"] = all
	}
	ins["live"], ins["serverNow"] = s.liveFor(c, now), now.Unix()
	writeJSON(w, 200, ins)
}

// insights : tout ce que les écrans affichent en plus des quotas (applis, semaine, frise horaire, journal).
// Partagé par l'écran parent et par la vue enfant, qui montrent exactement les mêmes chiffres.
func (s *Server) insights(id int64, day string) (map[string]any, error) {
	apps, err := s.st.UsageByApp(id, day)
	if err != nil {
		return nil, err
	}
	end, _ := time.Parse("2006-01-02", day)
	from := end.AddDate(0, 0, -6).Format("2006-01-02")
	totals, err := s.st.DailyTotals(id, from, day)
	if err != nil {
		return nil, err
	}
	week := make([]store.DayTotal, 0, 7)
	for i := 6; i >= 0; i-- {
		d := end.AddDate(0, 0, -i).Format("2006-01-02")
		week = append(week, store.DayTotal{Day: d, Seconds: totals[d]})
	}
	byDay, err := s.st.CategoriesByDay(id, from, day)
	if err != nil {
		return nil, err
	}
	weekCats := make([]map[string]any, 0, 7)
	for _, d := range week {
		weekCats = append(weekCats, map[string]any{"day": d.Day, "byCat": byDay[d.Day]})
	}
	hours, err := s.st.HoursByDay(id, day)
	if err != nil {
		return nil, err
	}
	events, err := s.st.Events(id, 100)
	if err != nil {
		return nil, err
	}
	return map[string]any{"apps": apps, "week": week, "weekCats": weekCats, "hours": hours, "events": events}, nil
}

func (s *Server) putLimits(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Limits map[string]int `json:"limits"`
		// Quotas du samedi et du dimanche : WeOn faux = mêmes quotas toute la semaine (les valeurs de
		// week-end déjà enregistrées sont conservées) ; WeLimits absent avec WeOn vrai = valeurs inchangées.
		WeOn     bool           `json:"weOn"`
		WeLimits map[string]int `json:"weLimits"`
	}
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	valid := map[string]bool{}
	for _, c := range classify.Categories {
		valid[c] = true
	}
	for _, set := range []map[string]int{b.Limits, b.WeLimits} {
		for cat, m := range set {
			if !valid[cat] || m < 0 || m > 24*60 {
				fail(w, 400, "limite invalide : "+cat)
				return
			}
		}
	}
	if err := s.st.ReplaceLimits(id, b.Limits); err != nil {
		fail(w, 500, err.Error())
		return
	}
	if err := s.st.SetWeekendLimits(id, b.WeOn, b.WeLimits); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func parseHM(v string) (int, bool) {
	t, err := time.Parse("15:04", v)
	return t.Hour()*60 + t.Minute(), err == nil
}

func (s *Server) putBedtime(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Start, End string
		// Horaires de week-end (nuits du vendredi et du samedi) : les deux vides = mêmes horaires toute la semaine.
		WeStart string `json:"weStart"`
		WeEnd   string `json:"weEnd"`
	}
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if _, ok1 := parseHM(b.Start); !ok1 {
		fail(w, 400, "heure de coucher invalide")
		return
	}
	if _, ok2 := parseHM(b.End); !ok2 {
		fail(w, 400, "heure de lever invalide")
		return
	}
	if (b.WeStart == "") != (b.WeEnd == "") {
		fail(w, 400, "horaires de week-end incomplets")
		return
	}
	for _, v := range []string{b.WeStart, b.WeEnd} {
		if v == "" {
			continue
		}
		if _, okv := parseHM(v); !okv {
			fail(w, 400, "horaire de week-end invalide")
			return
		}
	}
	if err := s.st.SetBedtime(id, b.Start, b.End, b.WeStart, b.WeEnd); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listRequests(w http.ResponseWriter, r *http.Request) {
	rs, err := s.st.ListRequests(0, r.URL.Query().Get("status"))
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, s.withQuota(rs)) // chaque demande en attente porte le quota réel de sa catégorie
}

func (s *Server) decide(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Approve bool `json:"approve"`
		// Minutes : durée réellement accordée si elle diffère de la demande (0 = comme demandé).
		Minutes int `json:"minutes"`
	}
	if !ok || readJSON(r, &b) != nil || b.Minutes < 0 || b.Minutes > maxGrantMin {
		fail(w, 400, "requête invalide")
		return
	}
	if err := s.st.DecideRequest(id, b.Approve, b.Minutes); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			fail(w, 404, "demande introuvable ou déjà traitée")
			return
		}
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- agent : heartbeat ----------

// sample : temps cumulé d'une appli (cf. agent). Seconds = présence (saisie récente ou son),
// AudioSeconds = dont son audible, Ago = âge de la fin de l'échantillon à l'envoi.
type sample struct {
	Exe          string `json:"exe"`
	Title        string `json:"title"`
	Seconds      int    `json:"seconds"`
	AudioSeconds int    `json:"audioSeconds"`
	Ago          int    `json:"ago"`
}

// bgApp : appli qui joue du son dans une fenêtre visible mais qui n'est pas au premier plan
// (écran partagé : VLC à gauche, autre chose au premier plan à droite).
type bgApp struct {
	Exe   string `json:"exe"`
	Title string `json:"title"`
}

type currentState struct {
	Exe        string  `json:"exe"`
	Title      string  `json:"title"`
	Active     bool    `json:"active"`
	Audio      bool    `json:"audio"`
	Background []bgApp `json:"background"`
}

type heartbeatReq struct {
	Batch   string       `json:"batch"`
	Samples []sample     `json:"samples"`
	Current currentState `json:"current"`
	Clock   int64        `json:"clock,omitempty"` // heure du PC (Unix) : sert à repérer une horloge changée (cf. guard.go)
}

type heartbeatResp struct {
	// AppExe / AppLimitMin : renseignés quand la réponse vient du quota propre d'une application (Reason « applimit »).
	AppExe       string `json:"-"`
	AppLimitMin  int    `json:"-"`
	Action       string `json:"action"` // ok | warn | block | lock
	Reason       string `json:"reason,omitempty"`
	Category     string `json:"category,omitempty"`
	RemainingMin *int   `json:"remainingMin,omitempty"`
	Message      string `json:"message,omitempty"`
	// NextSec : l'agent doit renvoyer une mesure dans ce délai (limite ou coucher imminents).
	NextSec int `json:"nextSec,omitempty"`
	// BlockExes : applis d'arrière-plan (visibles, avec du son) dont la limite est atteinte —
	// sans cela, un écran partagé suffirait à contourner le blocage du premier plan.
	BlockExes []string `json:"blockExes,omitempty"`
	// MinimizeExes / MuteExes : applis dont la fenêtre doit être réduite / le son coupé (règle « réduire » ou « couper le son »).
	MinimizeExes []string `json:"minimizeExes,omitempty"`
	MuteExes     []string `json:"muteExes,omitempty"`
	// AlertID : numéro de l'alerte à montrer à l'enfant (0 = rien de nouveau). L'agent n'affiche sa fenêtre système
	// que si l'écran enfant ne l'a pas prise en charge (cf. alerts.go).
	AlertID int64 `json:"alertId,omitempty"`
	// NetPause : l'agent coupe l'accès à internet de ce PC (hors serveur Seuranta) jusqu'à NetUntil (secondes Unix).
	NetPause bool  `json:"netPause,omitempty"`
	NetUntil int64 `json:"netUntil,omitempty"`
}

// liveState : dernier état connu de l'appareil, en mémoire (volatile par nature).
type liveState struct {
	Seen     time.Time
	Category string
	Exe      string
	Active   bool
	Audio    bool
	Also     []string // catégories décomptées en parallèle (arrière-plan)
}

// Live est exposé aux écrans parent/enfant : « qu'est-ce qui est décompté en ce moment ».
// State : counting (du temps s'écoule) | paused (appli ouverte, rien décompté : pause, absence)
// | offline (agent muet depuis > offlineAfter) | unknown (jamais vu depuis le démarrage du serveur).
type Live struct {
	State    string `json:"state"`
	Category string `json:"category,omitempty"`
	Exe      string `json:"exe,omitempty"`
	Audio    bool   `json:"audio"`
	SeenAt   int64  `json:"seenAt,omitempty"` // unix : dernière mesure reçue
	// Also : autres catégories décomptées en même temps (appli visible avec du son, hors premier plan).
	Also []string `json:"also,omitempty"`
}

// countedSeconds : secondes à décompter pour un échantillon.
// IMPORTANT : en vidéo/musique, seul le temps où du son sort compte — une vidéo en pause
// (ou un lecteur laissé ouvert) ne consomme rien, même si la souris bouge. Ailleurs, la
// présence (saisie récente ou son) suffit. Plafonné pour qu'un agent bogué ne gonfle rien.
func countedSeconds(sm sample, cat string) int {
	secs := sm.Seconds
	if cat == classify.Video {
		secs = min(sm.AudioSeconds, secs)
	}
	return max(min(secs, maxSampleSeconds), 0)
}

func (s *Server) heartbeat(w http.ResponseWriter, r *http.Request, c store.Child) {
	var req heartbeatReq
	if readJSON(r, &req) != nil || len(req.Samples) > 500 {
		fail(w, 400, "requête invalide")
		return
	}
	now := time.Now()
	c = s.dayAdjusted(c, now)
	s.guardBeat(c, now, req.Clock)
	// IMPORTANT : le jour vient de l'horloge du serveur, jamais de celle de l'agent (une
	// horloge enfant bidouillée ne remet pas les quotas à zéro). L'agent ne donne que l'âge
	// relatif de chaque échantillon (Ago) : un lot hors-ligne renvoyé après minuit retombe
	// donc sur la bonne journée, au lieu de gonfler celle d'aujourd'hui.
	entries := make([]store.UsageEntry, 0, len(req.Samples))
	var folders []string // dossiers ouverts dans l'Explorateur, dans l'ordre de l'agent
	for _, sm := range req.Samples {
		exe := classify.ExeName(sm.Exe)
		if exe == explorerExe && sm.Seconds > 0 {
			// Avant le filtre « system » : l'Explorateur n'est pas décompté, mais ses dossiers vont au journal.
			if f := folderName(sm.Title); f != "" && (len(folders) == 0 || folders[len(folders)-1] != f) {
				folders = append(folders, f)
			}
		}
		cat := s.classifyFor(c.ID, exe, sm.Title)
		secs := countedSeconds(sm, cat)
		if secs == 0 || cat == classify.System {
			continue
		}
		ago := min(max(time.Duration(sm.Ago)*time.Second, 0), maxSampleAgo)
		at := now.Add(-ago)
		entries = append(entries, store.UsageEntry{Day: at.Format("2006-01-02"), Hour: at.Hour(), Exe: exe, Category: cat, Seconds: secs, Title: store.CleanTitle(sm.Title)})
	}
	dup, err := s.st.AddUsageBatch(c.ID, req.Batch, entries)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	if !dup { // un lot renvoyé après réponse perdue ne doit pas répéter ses dossiers
		s.logFolders(c.ID, folders)
		s.noteNewApps(c, entries)
	}

	// Applis décomptées à cet instant : le premier plan (vidéo : seulement avec du son) + les
	// applis visibles qui jouent du son sans être au premier plan.
	fgExe := classify.ExeName(req.Current.Exe)
	fgCat := s.classifyFor(c.ID, fgExe, req.Current.Title)
	var counted []app
	if req.Current.Active && fgCat != classify.System && (fgCat != classify.Video || req.Current.Audio) {
		counted = append(counted, app{fgExe, fgCat})
	}
	var background []app
	for i, b := range req.Current.Background {
		e := classify.ExeName(b.Exe)
		ct := s.classifyFor(c.ID, e, b.Title)
		if i >= 8 || e == fgExe || ct == classify.System {
			continue
		}
		background = append(background, app{e, ct})
	}
	counted = append(counted, background...)

	ls := liveState{Seen: now, Category: fgCat, Exe: fgExe, Active: len(counted) > 0, Audio: req.Current.Audio}
	if len(counted) > 0 {
		ls.Category, ls.Exe = counted[0].cat, counted[0].exe
		for _, a := range counted[1:] {
			ls.Also = append(ls.Also, a.cat)
		}
	}
	s.mu.Lock()
	prevApp := s.lastApp[c.ID]
	if len(counted) > 0 {
		s.lastApp[c.ID] = ls.Exe
	}
	s.live[c.ID] = ls
	if ch := s.beat[c.ID]; ch != nil { // réveille les synchronisations expresses en attente
		close(ch)
		delete(s.beat, c.ID)
	}
	s.mu.Unlock()
	if len(counted) > 0 && prevApp != ls.Exe {
		_ = s.st.AddEvent(c.ID, "app", ls.Category, ls.Exe)
	}

	next := time.Duration(cadence(c)) * time.Second
	if s.isWatched(c.ID, now) {
		next = time.Second // un écran live regarde : mesure fraîche à chaque seconde
	}
	if d := untilBedtime(c, now); d > 0 && d < next {
		next = d
	}
	resp := heartbeatResp{Action: "ok", Category: fgCat}
	if u, paused := s.flagUntil(c.ID, "netpause", now); paused && s.netAllowed(c.ID) {
		resp.NetPause, resp.NetUntil = true, u.Unix()
		next = min(next, max(time.Until(u), time.Second))
	}
	if u, guest := s.flagUntil(c.ID, "guest", now); guest {
		// Mode invité : ni coucher, ni quotas, ni concentration, ni fenêtres, ni rappel de pause (le temps reste mesuré).
		next = min(next, max(time.Until(u), time.Second))
	} else if inBedtime(c, now) {
		resp.Action, resp.Reason = "lock", "bedtime"
		resp.Message = "C'est l'heure de dormir. L'ordinateur est verrouillé jusqu'à " + nightEnd(c, now) + "."
	} else if until, paused := s.pausedUntilOf(c.ID, now); paused {
		// Pause forcée (règle « verrouiller » avec une durée) : verrouillé jusqu'à la fin, même si l'enfant se reconnecte.
		resp.Action, resp.Reason = "lock", "pause"
		resp.Message = "C'est la pause : l'ordinateur est verrouillé jusqu'à " + until.Format("15:04") + "."
		next = min(next, max(time.Until(until), time.Second))
	} else if stats, err := s.stats(c.ID, store.Today()); err == nil {
		byCat := map[string]categoryStat{}
		for _, cs := range stats {
			byCat[cs.Category] = cs
		}
		s.applyLimits(c, now, byCat, fgExe, fgCat, background, counted, &resp, &next)
		s.applyFocus(c, now, fgExe, fgCat, background, &resp, &next)
		s.applyWindows(c, now, fgExe, fgCat, background, &resp, &next)
		s.applyBreak(c, now, counted, &resp, &next)
		s.checkInsights(c, now, len(counted) > 0)
	}
	resp.NextSec = max(int((next+time.Second-1)/time.Second), 1)
	s.logAction(c.ID, resp)
	resp.AlertID = s.raiseAlert(c.ID, resp)
	writeJSON(w, 200, resp)
}

// logAction journalise un avertissement, un blocage ou un verrouillage, une seule fois par épisode :
// tant que l'action reste la même, rien n'est écrit ; revenir à « ok » réarme le journal.
func (s *Server) logAction(childID int64, resp heartbeatResp) {
	s.mu.Lock()
	prev := s.lastAction[childID]
	s.lastAction[childID] = resp.Action
	s.mu.Unlock()
	if resp.Action == "ok" || resp.Action == prev {
		return
	}
	// Dans le journal, « prévenu » et « fenêtre réduite » sont des temps écoulés comme les autres (même texte, même icône).
	kind := resp.Action
	if kind == "notice" || kind == "minimize" {
		kind = "block"
	}
	if resp.Reason == "break" {
		_ = s.st.AddEvent(childID, "break", "", "")
		return
	}
	if resp.Reason == "focus" {
		// detail = l'application fermée.
		_ = s.st.AddEvent(childID, "focus", resp.Category, resp.AppExe)
		return
	}
	detail := ""
	if resp.RemainingMin != nil {
		detail = strconv.Itoa(*resp.RemainingMin)
	}
	// Avertissement / blocage : on ajoute le quota qui s'appliquait, au format « reste|quota|jeu » (« 5|60|w »,
	// « |60|s ») ; les anciens événements, sans suffixe, restent lisibles.
	if resp.Reason == "applimit" && resp.AppExe != "" {
		// Quota d'application : « reste|quota||exe » (jeu vide : les quotas d'appli n'ont pas de variante week-end).
		_ = s.st.AddEvent(childID, kind, resp.Category, detail+"|"+strconv.Itoa(resp.AppLimitMin)+"||"+resp.AppExe)
		return
	}
	if (kind == "warn" || kind == "block") && resp.Category != "" {
		limit, set := s.quotaNote(childID, resp.Category)
		detail += "|" + strconv.Itoa(limit) + "|" + set
	}
	_ = s.st.AddEvent(childID, kind, resp.Category, detail)
}

// watch note qu'un écran est en mode live pour cet enfant (cf. ?live=1).
func (s *Server) watch(childID int64, r *http.Request, now time.Time) {
	if r.URL.Query().Get("live") != "1" {
		return
	}
	s.mu.Lock()
	s.watched[childID] = now.Add(watchTTL)
	s.mu.Unlock()
}

func (s *Server) isWatched(childID int64, now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return now.Before(s.watched[childID])
}

// cadence : intervalle d'enregistrement voulu par le parent pour cet enfant (secondes).
func cadence(c store.Child) int {
	if c.SyncSec <= 0 {
		return defaultFlushSec
	}
	return c.SyncSec
}

// offlineAfter : silence toléré avant de déclarer l'agent hors-ligne (deux envois manqués + marge).
func offlineAfter(c store.Child) time.Duration {
	return max(offlineMin, time.Duration(2*cadence(c)+10)*time.Second)
}

// ---------- synchronisation : cadence et demande expresse ----------

func (s *Server) putSyncInterval(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Seconds int `json:"seconds"`
	}
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if err := s.st.SetSyncSec(id, b.Seconds); err != nil {
		fail(w, 400, err.Error())
		return
	}
	s.signalSync(id) // l'agent applique tout de suite la nouvelle cadence
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) signalSync(id int64) {
	s.mu.Lock()
	ch := s.syncReq[id]
	if ch == nil {
		ch = make(chan struct{}, 1)
		s.syncReq[id] = ch
	}
	s.mu.Unlock()
	select {
	case ch <- struct{}{}:
	default: // une demande est déjà en attente : inutile d'en empiler
	}
}

// requestSync : le parent exige les données maintenant. L'agent est réveillé (attente longue),
// envoie son cache, et on répond dès que ce lot est enregistré : l'écran peut alors relire.
func (s *Server) requestSync(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	if _, err := s.st.Child(id); err != nil {
		fail(w, 404, "enfant introuvable")
		return
	}
	s.mu.Lock()
	beat := s.beat[id]
	if beat == nil {
		beat = make(chan struct{})
		s.beat[id] = beat
	}
	s.mu.Unlock()
	s.signalSync(id)
	select {
	case <-beat:
		writeJSON(w, 200, map[string]bool{"fresh": true})
	case <-time.After(syncTimeout):
		writeJSON(w, 200, map[string]bool{"fresh": false}) // agent éteint ou injoignable
	case <-r.Context().Done():
	}
}

// agentWait : attente longue de l'agent. Répond sync=true dès qu'un parent demande les données
// (ou change la cadence), sync=false après waitTimeout pour que l'agent ré-ouvre la connexion.
func (s *Server) agentWait(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.mu.Lock()
	ch := s.syncReq[c.ID]
	if ch == nil {
		ch = make(chan struct{}, 1)
		s.syncReq[c.ID] = ch
	}
	s.mu.Unlock()
	select {
	case <-ch:
		writeJSON(w, 200, map[string]bool{"sync": true})
	case <-time.After(waitTimeout):
		writeJSON(w, 200, map[string]bool{"sync": false})
	case <-r.Context().Done():
	}
}

// liveFor : état « en direct » d'un enfant pour les écrans.
func (s *Server) liveFor(c store.Child, now time.Time) Live {
	s.mu.Lock()
	ls, ok := s.live[c.ID]
	s.mu.Unlock()
	switch {
	case !ok:
		return Live{State: "unknown"}
	case now.Sub(ls.Seen) > offlineAfter(c):
		return Live{State: "offline", SeenAt: ls.Seen.Unix()}
	case ls.Active:
		return Live{State: "counting", Category: ls.Category, Exe: ls.Exe, Audio: ls.Audio, SeenAt: ls.Seen.Unix(), Also: ls.Also}
	}
	return Live{State: "paused", Category: ls.Category, Exe: ls.Exe, Audio: ls.Audio, SeenAt: ls.Seen.Unix()}
}

// ---------- vue enfant ----------

func (s *Server) me(w http.ResponseWriter, r *http.Request, c store.Child) {
	cats, err := s.stats(c.ID, store.Today())
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	c.Token = ""
	ins, err := s.insights(c.ID, store.Today())
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	now := time.Now()
	c = s.dayAdjusted(c, now)
	s.watch(c.ID, r, now)
	ins["child"], ins["categories"], ins["inBedtime"] = c, cats, inBedtime(c, now)
	// Chemins des applis du jour (celles que l'écran enfant peut relancer). Réservé à l'enfant : l'écran parent n'en a pas besoin.
	if apps, ok := ins["apps"].([]store.AppUsage); ok {
		exes := make([]string, 0, len(apps))
		for _, a := range apps {
			exes = append(exes, a.Exe)
		}
		if paths, err := s.st.AppPaths(c.ID, exes); err == nil {
			ins["appPaths"] = paths
		}
	}
	// Même transparence que l'écran parent : l'enfant voit les quotas de semaine ET de week-end.
	if all, err := s.allLimits(c.ID); err == nil {
		ins["limitsAll"] = all
	}
	ins["live"], ins["serverNow"] = s.liveFor(c, now), now.Unix()
	writeJSON(w, 200, ins)
}

func (s *Server) meRequests(w http.ResponseWriter, r *http.Request, c store.Child) {
	rs, err := s.st.ListRequests(c.ID, "")
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, rs)
}

func (s *Server) meCreateRequest(w http.ResponseWriter, r *http.Request, c store.Child) {
	var b struct {
		Category string `json:"category"`
		Minutes  int    `json:"minutes"`
		Note     string `json:"note"`
	}
	if readJSON(r, &b) != nil || b.Minutes < 5 || b.Minutes > 120 || len(b.Note) > 200 {
		fail(w, 400, "demande invalide (5 à 120 minutes)")
		return
	}
	valid := false
	for _, cat := range classify.Categories {
		valid = valid || cat == b.Category
	}
	if !valid {
		fail(w, 400, "catégorie invalide")
		return
	}
	id, err := s.st.CreateRequest(c.ID, b.Category, b.Minutes, b.Note)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 201, map[string]int64{"id": id})
}
