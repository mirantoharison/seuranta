package api

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"golang.org/x/crypto/bcrypt"

	"seuranta/internal/store"
)

// Écran d'accès : quand il est activé pour un enfant, le PC reste bloqué (écran plein écran posé par l'agent) tant que
// l'accès n'a pas été VALIDÉ. Trois façons de le valider :
//   - le parent accepte la demande de l'enfant (durée au choix) ;
//   - l'enfant saisit un code à usage unique que le parent lui donne (affiché dans l'app parent, valable 5 min) ;
//   - une plage « automatique » (ex. les jours d'école de 16 h à 20 h) laisse passer sans rien demander.
// Le serveur décide ; l'agent ne fait qu'afficher. Hors-ligne, l'agent accepte un code de SECOURS calculé localement
// (cf. backupCode) : il évite qu'une panne réseau enferme l'enfant dehors — et laisse le parent déverrouiller de visu.

// GateWindow : une plage d'accès automatique.
type GateWindow struct {
	Days  []int  `json:"days"` // 0 = dimanche … 6 = samedi
	Start string `json:"start"`
	End   string `json:"end"`
}

// GateCfg : le réglage (clé « gate »).
type GateCfg struct {
	Enabled    bool         `json:"enabled"`
	DefaultMin int          `json:"defaultMin"` // durée proposée au parent à l'acceptation
	Auto       []GateWindow `json:"auto"`
	// Méthodes de validation offertes à l'enfant sur l'écran (au moins une) :
	AllowRequest bool `json:"allowRequest"` // « Demander à mes parents » (le parent accepte)
	AllowCode    bool `json:"allowCode"`    // code à usage unique donné par le parent
	AllowTOTP    bool `json:"allowTotp"`    // code de SON application d'authentification (celle de sa fiche)
	AllowPIN     bool `json:"allowPin"`     // SON code PIN personnel
	AllowPasskey bool `json:"allowPasskey"` // SA clé d'accès (passkey), depuis la fenêtre d'accès de l'app
	// SelfMin : durée d'accès ouverte par un code personnel (authentificateur ou PIN).
	SelfMin int `json:"selfMin"`
}

func defaultGate() GateCfg {
	return GateCfg{DefaultMin: 120, Auto: []GateWindow{}, AllowRequest: true, AllowCode: true, AllowTOTP: true, AllowPasskey: true, SelfMin: 120}
}

// ErrNoMethod : écran d'accès activé sans aucune façon de le valider.
func (c GateCfg) hasMethod() bool {
	return c.AllowRequest || c.AllowCode || c.AllowTOTP || c.AllowPIN || c.AllowPasskey
}

const (
	maxGateMin    = 12 * 60
	gateCodeTTL   = 5 * time.Minute
	gateMaxTries  = 5
	gateTriesSpan = 5 * time.Minute
	backupGateMin = 120 // accès local accordé par un code de secours
)

func (c GateCfg) normalize() (GateCfg, bool) {
	if c.DefaultMin < 5 || c.DefaultMin > maxGateMin || c.SelfMin < 5 || c.SelfMin > maxGateMin || len(c.Auto) > 10 || (c.Enabled && !c.hasMethod()) {
		return c, false
	}
	for i, w := range c.Auto {
		a, ok1 := parseHM(w.Start)
		b, ok2 := parseHM(w.End)
		if !ok1 || !ok2 || a >= b || len(w.Days) == 0 || len(w.Days) > 7 {
			return c, false
		}
		for _, d := range w.Days {
			if d < 0 || d > 6 {
				return c, false
			}
		}
		c.Auto[i].Days = append([]int(nil), w.Days...)
	}
	if c.Auto == nil {
		c.Auto = []GateWindow{}
	}
	return c, true
}

// gateCode : un code à usage unique en attente.
type gateCode struct {
	code    string
	minutes int
	exp     time.Time
}

type gateTries struct {
	n     int
	since time.Time
}

// gateStatus : ce que voit l'agent.
type gateStatus struct {
	Required bool   `json:"required"`
	Pending  bool   `json:"pending"`         // l'enfant a demandé, le parent n'a pas encore répondu
	Until    int64  `json:"until,omitempty"` // fin de l'accès accordé (secondes Unix)
	Auto     bool   `json:"auto,omitempty"`  // accès par une plage automatique
	Message  string `json:"message,omitempty"`
	// Ce que l'écran propose : un bouton « demander » et/ou un champ de code (avec son libellé).
	CanRequest bool      `json:"canRequest,omitempty"`
	CodeLabel  string    `json:"codeLabel,omitempty"`  // vide : pas de champ de code
	ChildName  string    `json:"childName,omitempty"`  // pour saluer l'enfant sur l'écran
	Theme      string    `json:"theme,omitempty"`      // thème choisi dans l'app de l'enfant (light | dark | system) : l'écran le suit
	Cats       []gateCat `json:"cats,omitempty"`       // temps du jour par catégorie (écran d'accès de l'app)
	Bed        string    `json:"bed,omitempty"`        // « 21:30 → 07:00 » : la nuit en cours ou à venir
	CanPasskey bool      `json:"canPasskey,omitempty"` // un passkey est utilisable (fenêtre de l'app seulement)
	// Modes de validation réellement utilisables par CET enfant (onglets de l'écran) : PIN défini, authentificateur
	// configuré, code d'un parent. LastAccess : dernière validation d'accès (secondes Unix, 0 = jamais).
	CanPIN     bool  `json:"canPin,omitempty"`
	CanTOTP    bool  `json:"canTotp,omitempty"`
	CanCode    bool  `json:"canCode,omitempty"`
	LastAccess int64 `json:"lastAccess,omitempty"`
}

// codeLabel : la phrase qui dit à l'enfant QUEL code saisir, selon les méthodes autorisées.
func (s *Server) codeLabel(c store.Child, cfg GateCfg) string {
	var parts []string
	if _, enabled, _, err := s.st.TOTP(c.ID); cfg.AllowTOTP && err == nil && enabled {
		parts = append(parts, "le code de ton application d'authentification")
	}
	if cfg.AllowPIN && s.hasGatePin(c.ID) {
		parts = append(parts, "ton code PIN")
	}
	if cfg.AllowCode {
		parts = append(parts, "le code donné par tes parents")
	}
	switch len(parts) {
	case 0:
		return "" // le code de secours reste saisissable à tout moment, mais on ne l'annonce pas
	case 1:
		return "Saisis " + parts[0] + " :"
	}
	return "Saisis " + strings.Join(parts[:len(parts)-1], ", ") + " ou " + parts[len(parts)-1] + " :"
}

func (s *Server) totpEnabled(childID int64) bool {
	_, enabled, _, err := s.st.TOTP(childID)
	return err == nil && enabled
}

// gateLast : dernière validation d'accès (0 = jamais), pour la tuile « heure de dernier accès ».
func (s *Server) gateLast(childID int64) int64 {
	var t int64
	_ = s.st.LoadCfg(childID, "gate_last", &t)
	return t
}

func (s *Server) hasGatePin(childID int64) bool {
	var h string
	return s.st.LoadCfg(childID, "gate_pin", &h) == nil && h != ""
}

func (s *Server) gateUntil(childID int64) int64 {
	var u int64
	_ = s.st.LoadCfg(childID, "gate_until", &u)
	return u
}

// gateStatusAt calcule l'état d'accès d'un enfant à l'instant `now`.
func (s *Server) gateStatusAt(c store.Child, now time.Time) gateStatus {
	cfg := defaultGate()
	if s.st.LoadCfg(c.ID, "gate", &cfg) != nil || !cfg.Enabled {
		return gateStatus{}
	}
	if u := s.gateUntil(c.ID); u > now.Unix() {
		return gateStatus{Until: u}
	}
	for _, w := range cfg.Auto {
		a, _ := parseHM(w.Start)
		b, _ := parseHM(w.End)
		m := minutesOfDay(now)
		for _, d := range w.Days {
			if d == int(now.Weekday()) && m >= a && m < b {
				end := time.Date(now.Year(), now.Month(), now.Day(), 0, b, 0, 0, now.Location())
				return gateStatus{Until: end.Unix(), Auto: true}
			}
		}
	}
	s.mu.Lock()
	_, pending := s.gatePending[c.ID]
	s.mu.Unlock()
	return gateStatus{Required: true, Pending: pending, Message: "Valide ton accès pour utiliser l'ordinateur.",
		CanRequest: cfg.AllowRequest, CodeLabel: s.codeLabel(c, cfg), ChildName: c.Name, Theme: s.themeOf(c.ID), CanPasskey: cfg.AllowPasskey && s.hasPasskey(c.ID),
		CanPIN: cfg.AllowPIN && s.hasGatePin(c.ID), CanTOTP: cfg.AllowTOTP && s.totpEnabled(c.ID), CanCode: cfg.AllowCode, LastAccess: s.gateLast(c.ID)}
}

// backupCode : code de secours du jour (6 chiffres), identique côté serveur et agent : HMAC du jour UTC avec le jeton
// de l'appareil. Hors-ligne, l'agent le recalcule ; le parent le lit dans l'app. Valable toute la journée UTC.
func backupCode(token string, t time.Time) string {
	m := hmac.New(sha256.New, []byte(token))
	m.Write([]byte("gate:" + t.UTC().Format("2006-01-02")))
	return fmt.Sprintf("%06d", binary.BigEndian.Uint32(m.Sum(nil)[:4])%1_000_000)
}

// ---------- agent ----------

func (s *Server) agentGate(w http.ResponseWriter, r *http.Request, c store.Child) {
	now := time.Now()
	st := s.gateStatusAt(c, now)
	if st.Required {
		// De quoi remplir l'écran d'accès de l'app : ce qu'il reste aujourd'hui et l'heure du coucher (même chiffres que l'accueil).
		if stats, err := s.stats(c.ID, store.Today()); err == nil {
			for _, cs := range stats {
				if cs.Category != "other" && (cs.LimitMin > 0 || cs.UsedSec > 0) {
					st.Cats = append(st.Cats, gateCat{cs.Category, cs.UsedSec, cs.LimitMin, cs.RemainingSec})
				}
			}
		}
		ca := s.dayAdjusted(c, now)
		if a, b, ok := nightSchedule(ca, now.Weekday()); ok {
			st.Bed = fmt.Sprintf("%02d:%02d → %02d:%02d", a/60, a%60, b/60, b%60)
		}
	}
	writeJSON(w, 200, st)
}

// gateCat : une catégorie du jour pour l'écran d'accès.
type gateCat struct {
	Category     string `json:"category"`
	UsedSec      int    `json:"usedSec"`
	LimitMin     int    `json:"limitMin"`
	RemainingSec *int   `json:"remainingSec"`
}

// agentGateRequest : l'enfant demande l'accès (une seule demande en attente à la fois).
func (s *Server) agentGateRequest(w http.ResponseWriter, r *http.Request, c store.Child) {
	st := s.gateStatusAt(c, time.Now())
	if st.Required && !st.CanRequest {
		fail(w, 403, "la demande aux parents n'est pas activée")
		return
	}
	if st.Required {
		s.mu.Lock()
		_, already := s.gatePending[c.ID]
		s.gatePending[c.ID] = time.Now()
		s.mu.Unlock()
		if !already {
			_ = s.st.AddEvent(c.ID, "gate", "", "request")
		}
		st.Pending = true
	}
	writeJSON(w, 200, st)
}

// agentGateCode : l'enfant saisit un code. Selon les méthodes autorisées : code à usage unique du parent, code de son
// application d'authentification (TOTP), son PIN personnel ; le code de SECOURS du jour est toujours accepté.
func (s *Server) agentGateCode(w http.ResponseWriter, r *http.Request, c store.Child) {
	var b struct {
		Code string `json:"code"`
	}
	if readJSON(r, &b) != nil || len(b.Code) < 4 || len(b.Code) > 8 {
		fail(w, 400, "code invalide")
		return
	}
	now := time.Now()
	cfg := defaultGate()
	_ = s.st.LoadCfg(c.ID, "gate", &cfg)
	s.mu.Lock()
	t := s.gateTries[c.ID]
	if t == nil || now.Sub(t.since) > gateTriesSpan {
		t = &gateTries{since: now}
		s.gateTries[c.ID] = t
	}
	t.n++
	blocked := t.n > gateMaxTries
	gc := s.gateCodes[c.ID]
	s.mu.Unlock()
	if blocked {
		fail(w, 429, "trop d'essais : réessaie dans quelques minutes")
		return
	}
	minutes, how := 0, ""
	switch {
	case cfg.AllowCode && gc != nil && now.Before(gc.exp) && hmac.Equal([]byte(gc.code), []byte(b.Code)):
		minutes, how = gc.minutes, "code"
		s.mu.Lock()
		delete(s.gateCodes, c.ID) // à usage unique
		s.mu.Unlock()
	case len(b.Code) == 6 && hmac.Equal([]byte(backupCode(c.Token, now)), []byte(b.Code)):
		minutes, how = backupGateMin, "code"
	case cfg.AllowTOTP && len(b.Code) == 6 && s.checkTOTP(c.ID, b.Code, now):
		minutes, how = cfg.SelfMin, "totp"
	case cfg.AllowPIN && s.checkGatePin(c.ID, b.Code):
		minutes, how = cfg.SelfMin, "pin"
	default:
		fail(w, 403, "code incorrect")
		return
	}
	s.grantGate(c.ID, minutes, now, how)
	writeJSON(w, 200, s.gateStatusAt(c, now))
}

// checkTOTP : code de l'application d'authentification de l'enfant (un même code ne sert qu'une fois : anti-rejeu).
func (s *Server) checkTOTP(childID int64, code string, now time.Time) bool {
	secret, enabled, last, err := s.st.TOTP(childID)
	if err != nil || !enabled {
		return false
	}
	step, ok := verifyTOTP(secret, code, now, last)
	return ok && s.st.TouchTOTPStep(childID, step) == nil
}

// checkGatePin : PIN personnel (haché avec bcrypt, jamais relu).
func (s *Server) checkGatePin(childID int64, pin string) bool {
	var h string
	if s.st.LoadCfg(childID, "gate_pin", &h) != nil || h == "" {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(h), []byte(pin)) == nil
}

// grantGate valide l'accès pour `minutes` minutes (0 = le retire) et réveille l'agent.
func (s *Server) grantGate(childID int64, minutes int, now time.Time, how string) {
	var until int64
	if minutes > 0 {
		until = now.Add(time.Duration(minutes) * time.Minute).Unix()
	}
	_ = s.st.SaveCfg(childID, "gate_until", until)
	if minutes > 0 {
		_ = s.st.SaveCfg(childID, "gate_last", now.Unix())
	}
	s.mu.Lock()
	delete(s.gatePending, childID)
	s.mu.Unlock()
	if minutes > 0 {
		_ = s.st.AddEvent(childID, "gate", "", how+"|"+strconv.FormatInt(until, 10))
	} else {
		_ = s.st.AddEvent(childID, "gate", "", "revoked")
	}
	s.signalSync(childID)
}

// ---------- parent ----------

// gateView : le réglage, l'état et, pour le parent seulement, le code de secours du jour.
type gateView struct {
	GateCfg
	Status     gateStatus `json:"status"`
	BackupCode string     `json:"backupCode"`
	HasPin     bool       `json:"hasPin"`  // l'enfant a un PIN personnel
	HasTOTP    bool       `json:"hasTotp"` // l'enfant a configuré son application d'authentification
}

func (s *Server) gateViewOf(c store.Child) gateView {
	cfg := defaultGate()
	_ = s.st.LoadCfg(c.ID, "gate", &cfg)
	_, hasTOTP, _, _ := s.st.TOTP(c.ID)
	return gateView{GateCfg: cfg, Status: s.gateStatusAt(c, time.Now()), BackupCode: backupCode(c.Token, time.Now()), HasPin: s.hasGatePin(c.ID), HasTOTP: hasTOTP}
}

func (s *Server) getGate(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	c, err := s.st.Child(id)
	if !ok || err != nil {
		fail(w, 404, "enfant introuvable")
		return
	}
	writeJSON(w, 200, s.gateViewOf(c))
}

func (s *Server) putGate(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	c, err := s.st.Child(id)
	var cfg GateCfg
	if !ok || err != nil || readJSON(r, &cfg) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	cfg, valid := cfg.normalize()
	if !valid {
		fail(w, 400, "réglage invalide")
		return
	}
	if err := s.st.SaveCfg(id, "gate", cfg); err != nil {
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id)
	writeJSON(w, 200, s.gateViewOf(c))
}

// approveGate : le parent accepte la demande (minutes > 0) ou retire l'accès (0).
func (s *Server) approveGate(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	c, err := s.st.Child(id)
	var b struct {
		Minutes int `json:"minutes"`
	}
	if !ok || err != nil || readJSON(r, &b) != nil || b.Minutes < 0 || b.Minutes > maxGateMin {
		fail(w, 400, "requête invalide")
		return
	}
	s.grantGate(id, b.Minutes, time.Now(), "approved")
	writeJSON(w, 200, s.gateViewOf(c))
}

// newGateCode : un code à usage unique pour `minutes` minutes d'accès, valable 5 minutes.
func (s *Server) newGateCode(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Minutes int `json:"minutes"`
	}
	if !ok || readJSON(r, &b) != nil || b.Minutes < 5 || b.Minutes > maxGateMin {
		fail(w, 400, "requête invalide")
		return
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		fail(w, 500, "erreur interne")
		return
	}
	gc := &gateCode{code: fmt.Sprintf("%06d", n.Int64()), minutes: b.Minutes, exp: time.Now().Add(gateCodeTTL)}
	s.mu.Lock()
	s.gateCodes[id] = gc
	delete(s.gateTries, id) // un nouveau code remet le compteur d'essais à zéro
	s.mu.Unlock()
	writeJSON(w, 200, map[string]any{"code": gc.code, "expiresAt": gc.exp.Unix(), "minutes": gc.minutes})
}

// putGatePin : le parent définit (ou, avec pin = "", retire) le PIN personnel de l'enfant : 4 à 8 chiffres.
func (s *Server) putGatePin(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	c, err := s.st.Child(id)
	var b struct {
		Pin string `json:"pin"`
	}
	if !ok || err != nil || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	hash := ""
	if b.Pin != "" {
		if len(b.Pin) < 4 || len(b.Pin) > 8 || strings.Trim(b.Pin, "0123456789") != "" {
			fail(w, 400, "le PIN fait 4 à 8 chiffres")
			return
		}
		h, err := bcrypt.GenerateFromPassword([]byte(b.Pin), bcrypt.DefaultCost)
		if err != nil {
			fail(w, 500, "erreur interne")
			return
		}
		hash = string(h)
	}
	if err := s.st.SaveCfg(id, "gate_pin", hash); err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, s.gateViewOf(c))
}

func (s *Server) hasPasskey(childID int64) bool {
	n, err := s.st.CountPasskeys(childID)
	return err == nil && n > 0
}

// ---------- passkey sur l'écran d'accès ----------
// Seule la fenêtre d'accès de l'APP (un navigateur : WebAuthn l'exige) peut les appeler, avec le jeton de l'appareil ;
// l'écran natif de l'agent ne propose pas de passkey. Même cérémonie que la connexion, mais le passkey présenté doit
// appartenir à CET enfant : celui d'un autre ne déverrouille pas.

func (s *Server) gatePasskeyBegin(w http.ResponseWriter, r *http.Request, c store.Child) {
	cfg := defaultGate()
	_ = s.st.LoadCfg(c.ID, "gate", &cfg)
	if !cfg.Enabled || !cfg.AllowPasskey {
		fail(w, 403, "la clé d'accès n'est pas activée")
		return
	}
	wa, _, err := relyingParty(r)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	assertion, sd, err := wa.BeginDiscoverableLogin()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	sid := s.putCeremony(ceremony{sd: *sd, child: c.ID})
	writeJSON(w, 200, map[string]any{"sid": sid, "options": assertion})
}

func (s *Server) gatePasskeyFinish(w http.ResponseWriter, r *http.Request, c store.Child) {
	now := time.Now()
	s.mu.Lock()
	t := s.gateTries[c.ID]
	if t == nil || now.Sub(t.since) > gateTriesSpan {
		t = &gateTries{since: now}
		s.gateTries[c.ID] = t
	}
	t.n++
	blocked := t.n > gateMaxTries
	s.mu.Unlock()
	if blocked {
		fail(w, 429, "trop d'essais : réessaie dans quelques minutes")
		return
	}
	cfg := defaultGate()
	_ = s.st.LoadCfg(c.ID, "gate", &cfg)
	cer, ok := s.takeCeremony(r.URL.Query().Get("sid"))
	if !ok || cer.child != c.ID || !cfg.AllowPasskey {
		fail(w, 400, "cérémonie expirée : recommence")
		return
	}
	wa, rpID, err := relyingParty(r)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	handler := func(rawID, userHandle []byte) (webauthn.User, error) {
		pk, err := s.st.PasskeyByCred(rawID)
		if err != nil || pk.RPID != rpID || pk.ChildID != c.ID {
			return nil, fmt.Errorf("passkey inconnu")
		}
		u, err := s.loadKidUser(c, rpID)
		if err != nil {
			return nil, err
		}
		if string(userHandle) != string(u.WebAuthnID()) {
			return nil, fmt.Errorf("passkey inconnu")
		}
		return u, nil
	}
	_, cred, err := wa.FinishPasskeyLogin(handler, cer.sd, r)
	if err != nil {
		fail(w, 401, "clé d'accès refusée")
		return
	}
	if data, err := marshalJSON(cred); err == nil {
		_ = s.st.UpdatePasskey(cred.ID, data)
	}
	s.grantGate(c.ID, cfg.SelfMin, now, "passkey")
	writeJSON(w, 200, s.gateStatusAt(c, now))
}

// themeOf : le thème que l'enfant a choisi dans l'app Seuranta de CE poste (« system » par défaut). L'écran d'accès tourne
// dans un autre processus, sans accès au stockage de l'app : le thème passe par le serveur.
func (s *Server) themeOf(childID int64) string {
	t := "system"
	_ = s.st.LoadCfg(childID, "theme", &t)
	if t != "light" && t != "dark" {
		return "system"
	}
	return t
}

// putMyTheme : l'app de l'enfant signale son thème (appelé à chaque changement, et au démarrage).
func (s *Server) putMyTheme(w http.ResponseWriter, r *http.Request, c store.Child) {
	var b struct {
		Theme string `json:"theme"`
	}
	if readJSON(r, &b) != nil || (b.Theme != "light" && b.Theme != "dark" && b.Theme != "system") {
		fail(w, 400, "thème invalide")
		return
	}
	if s.themeOf(c.ID) != b.Theme {
		if err := s.st.SaveCfg(c.ID, "theme", b.Theme); err != nil {
			fail(w, 500, err.Error())
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}
