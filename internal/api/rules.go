package api

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"seuranta/internal/classify"
	"seuranta/internal/store"
)

// Règles « quand la limite est atteinte » : ce que le serveur décide d'imposer, et quand.
//
// Chronologie pour une catégorie dont le quota est épuisé (T = premier instant où il l'est), selon sa règle :
//
//	T                      l'enfant est prévenu (« l'application sera fermée dans N min »)
//	T + délai de grâce     [escalade : la fenêtre est d'abord réduite]
//	T + grâce (+ 1 min)    l'action : fermer / réduire / verrouiller (pause) / couper le son / rien (prévenir seulement)
//
// Les applications exemptées ne sont jamais touchées. Un temps accordé (quota relevé) remet tout à zéro : si la limite
// est de nouveau atteinte, le délai de grâce recommence.

// app : une application décomptée ou audible, avec sa catégorie.
type app struct{ exe, cat string }

const (
	phaseNotice   = "notice"   // dans le délai de grâce : on a prévenu, rien n'est encore touché
	phaseMinimize = "minimize" // escalade : dernière minute, la fenêtre est réduite
	phaseAct      = "act"      // l'action de la règle
)

// limitPhase : où en est-on, `elapsed` après l'atteinte de la limite. Fonction pure.
func limitPhase(r store.LimitRule, elapsed time.Duration) string {
	grace := time.Duration(r.GraceMin) * time.Minute
	if elapsed < grace {
		return phaseNotice
	}
	if r.Escalate && r.Action != "warn" && r.Action != "minimize" && elapsed < grace+time.Minute {
		return phaseMinimize
	}
	return phaseAct
}

// untilNextPhase : durée avant le prochain changement de phase (0 = phase finale).
func untilNextPhase(r store.LimitRule, elapsed time.Duration) time.Duration {
	grace := time.Duration(r.GraceMin) * time.Minute
	switch limitPhase(r, elapsed) {
	case phaseNotice:
		return grace - elapsed
	case phaseMinimize:
		return grace + time.Minute - elapsed
	}
	return 0
}

var actionVerb = map[string]string{
	"close":    "L'application sera fermée",
	"minimize": "L'application sera réduite",
	"lock":     "L'ordinateur sera verrouillé",
	"mute":     "Le son sera coupé",
	"warn":     "Pense à faire une pause",
}

func (s *Server) ruleFor(childID int64, cat string) store.LimitRule {
	rules, err := s.st.Rules(childID)
	if err == nil {
		if r, ok := rules[cat]; ok {
			return r
		}
	}
	return store.DefaultRule(cat)
}

// limitState note l'atteinte de la limite et retourne la phase en cours ; announce = première fois dans cette phase
// (c'est le moment d'avertir l'enfant, une seule fois).
func (s *Server) limitState(k string, r store.LimitRule, now time.Time) (phase string, announce bool, until time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	hit, ok := s.limitHit[k]
	if !ok {
		hit = now
		s.limitHit[k] = now
	}
	elapsed := now.Sub(hit)
	phase = limitPhase(r, elapsed)
	tag := k + "|" + phase
	if !s.limitNoticed[tag] {
		s.limitNoticed[tag] = true
		announce = true
	}
	return phase, announce, untilNextPhase(r, elapsed)
}

// limitCleared : le quota n'est plus épuisé (temps accordé, nouveau jour) : on oublie, pour que le délai redémarre.
func (s *Server) limitCleared(k string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.limitHit[k]; !ok {
		return
	}
	delete(s.limitHit, k)
	for _, p := range []string{phaseNotice, phaseMinimize, phaseAct} {
		delete(s.limitNoticed, k+"|"+p)
	}
}

// limitMsg : « Temps écoulé pour <sujet>. » (+ l'invitation à demander du temps, sauf pour un quota d'application :
// un temps accordé relève le quota d'une CATÉGORIE, il ne changerait rien ici).
func limitMsg(subj, body string, canAsk bool) string {
	m := "Temps écoulé pour " + subj + body
	if canAsk {
		m += " Tu peux demander du temps en plus à tes parents."
	}
	return m
}

func noticeMessage(r store.LimitRule, subj string, canAsk bool) string {
	if r.Action == "warn" {
		if canAsk {
			return "Temps écoulé pour " + subj + ". Pense à faire une pause, ou demande du temps en plus à tes parents."
		}
		return "Temps écoulé pour " + subj + ". Pense à faire une pause."
	}
	if r.GraceMin > 0 {
		return limitMsg(subj, fmt.Sprintf(". %s dans %d min.", actionVerb[r.Action], r.GraceMin), canAsk)
	}
	return limitMsg(subj, ". "+actionVerb[r.Action]+".", canAsk)
}

// limited : qu'est-ce qui limite cette application MAINTENANT ? Le quota de sa catégorie d'abord, sinon son quota
// propre. `subj` : le sujet des messages ; `k` : clé de suivi (délai de grâce) ; `appQuota` : c'est le quota d'appli.
type limited struct {
	hit      bool
	subj, k  string
	appQuota bool
}

// applyLimits décide, pour une mesure, de ce que l'agent doit faire de l'application au premier plan et de celles
// d'arrière-plan, et des avertissements. Il complète `resp` et raccourcit `next` quand une phase va changer.
func (s *Server) applyLimits(c store.Child, now time.Time, byCat map[string]categoryStat, fgExe, fgCat string, background, counted []app, resp *heartbeatResp, next *time.Duration) {
	day := store.Today()
	key := func(cat string) string { return fmt.Sprintf("%d|%s|%s", c.ID, cat, day) }
	atLimit := func(cat string) bool {
		cs, ok := byCat[cat]
		return ok && cs.RemainingSec != nil && *cs.RemainingSec <= 0
	}
	appLims, _ := s.st.AppLimits(c.ID)
	// appRemaining : secondes restantes du quota propre de l'application (nil = pas de quota).
	appRemaining := func(exe string) *int {
		m, ok := appLims[exe]
		if !ok {
			return nil
		}
		used, _ := s.st.AppSeconds(c.ID, day, exe)
		r := m*60 - used
		return &r
	}
	whatLimits := func(a app) limited {
		if atLimit(a.cat) {
			return limited{hit: true, subj: "la catégorie « " + a.cat + " »", k: key(a.cat)}
		}
		if r := appRemaining(a.exe); r != nil && *r <= 0 {
			return limited{hit: true, subj: "l'application « " + a.exe + ".exe »", k: key("app:" + a.exe), appQuota: true}
		}
		return limited{}
	}
	// Ce qui n'est plus à la limite : oubli (le délai de grâce redémarrera si ça y revient).
	for cat := range byCat {
		if !atLimit(cat) {
			s.limitCleared(key(cat))
		}
	}
	for exe := range appLims {
		if r := appRemaining(exe); r != nil && *r > 0 {
			s.limitCleared(key("app:" + exe))
		}
	}
	shorten := func(d time.Duration) {
		if d > 0 {
			*next = min(*next, max(d, time.Second))
		}
	}
	// markApp : mémorise l'application dont le quota propre a déclenché la réponse (journal d'activité).
	markApp := func(l limited, exe string) {
		if l.appQuota {
			resp.Reason, resp.AppExe, resp.AppLimitMin = "applimit", exe, appLims[exe]
		}
	}

	// Premier plan.
	if fgCat != classify.System {
		if cs, ok := byCat[fgCat]; ok && cs.RemainingSec != nil {
			resp.RemainingMin = cs.Remaining
		}
		fg := app{fgExe, fgCat}
		if l := whatLimits(fg); l.hit && !s.st.IsExempt(c.ID, fgExe) {
			r := s.ruleFor(c.ID, fgCat)
			canAsk := !l.appQuota
			phase, announce, until := s.limitState(l.k, r, now)
			shorten(until)
			resp.Reason, resp.Category = "limit", fgCat
			markApp(l, fgExe)
			switch {
			case phase == phaseNotice:
				if announce {
					resp.Action, resp.Message = "notice", noticeMessage(r, l.subj, canAsk)
				}
			case phase == phaseMinimize:
				resp.Action = "minimize"
				if announce {
					resp.Message = "Dernier avertissement : la fenêtre est réduite. " + actionVerb[r.Action] + " dans 1 min."
					if canAsk {
						resp.Message += " Tu peux demander du temps en plus à tes parents."
					}
				}
			default:
				switch r.Action {
				case "close":
					resp.Action = "block"
					resp.Message = limitMsg(l.subj, ".", canAsk)
				case "minimize":
					resp.Action = "minimize"
					if announce {
						resp.Message = limitMsg(l.subj, " : la fenêtre est réduite.", canAsk)
					}
				case "lock":
					resp.Action = "lock"
					resp.Message = "Temps écoulé pour " + l.subj + ". L'ordinateur est verrouillé."
					if announce && r.PauseMin > 0 {
						s.pause(c.ID, now.Add(time.Duration(r.PauseMin)*time.Minute))
						resp.Message = fmt.Sprintf("Temps écoulé pour %s. Pause de %d min : l'ordinateur est verrouillé.", l.subj, r.PauseMin)
					}
				case "mute":
					resp.MuteExes = append(resp.MuteExes, fgExe)
					if announce {
						resp.Action, resp.Message = "notice", limitMsg(l.subj, " : le son est coupé.", canAsk)
					}
				default: // warn : on prévient une fois, rien d'autre
					if announce {
						resp.Action, resp.Message = "notice", noticeMessage(r, l.subj, canAsk)
					}
				}
			}
		}
	}

	// Arrière-plan audible (écran partagé) : même règle, appliquée fenêtre par fenêtre.
	for _, a := range background {
		l := whatLimits(a)
		if !l.hit || s.st.IsExempt(c.ID, a.exe) {
			continue
		}
		r := s.ruleFor(c.ID, a.cat)
		phase, announce, until := s.limitState(l.k, r, now)
		shorten(until)
		if announce && resp.Action == "ok" {
			resp.Action, resp.Reason, resp.Category = "notice", "limit", a.cat
			markApp(l, a.exe)
			resp.Message = noticeMessage(r, l.subj, !l.appQuota)
		}
		switch {
		case phase == phaseNotice:
		case phase == phaseMinimize:
			resp.MinimizeExes = append(resp.MinimizeExes, a.exe)
		default:
			switch r.Action {
			case "close", "lock": // verrouiller n'a de sens que pour le premier plan : en arrière-plan, on ferme
				resp.BlockExes = append(resp.BlockExes, a.exe)
			case "minimize":
				resp.MinimizeExes = append(resp.MinimizeExes, a.exe)
			case "mute":
				resp.MuteExes = append(resp.MuteExes, a.exe)
			}
		}
	}

	// Avertissements par paliers (10, 5, 1 min…) : un seul par franchissement, pour ce qui se décompte vraiment.
	// `crossedSteps` : paliers franchis pour la clé k (remain = minutes restantes, arrondi supérieur).
	crossedSteps := func(k string, r store.LimitRule, remain int) (crossed []int) {
		s.mu.Lock()
		defer s.mu.Unlock()
		for _, m := range r.WarnAt {
			wk := k + "|warn|" + strconv.Itoa(m)
			switch {
			case remain > m:
				delete(s.warned, wk) // réarmé (temps accordé, par exemple)
			case !s.warned[wk]:
				s.warned[wk] = true
				crossed = append(crossed, m)
			}
		}
		return crossed
	}
	for _, a := range counted {
		if s.st.IsExempt(c.ID, a.exe) {
			continue
		}
		r := s.ruleFor(c.ID, a.cat)
		if cs := byCat[a.cat]; cs.RemainingSec != nil && *cs.RemainingSec > 0 {
			if len(crossedSteps(key(a.cat), r, *cs.Remaining)) > 0 && resp.Action == "ok" {
				resp.Action, resp.Reason, resp.Category, resp.RemainingMin = "warn", "limit", a.cat, cs.Remaining
				resp.Message = "Plus que " + strconv.Itoa(*cs.Remaining) + " min pour « " + a.cat + " »."
			}
			// Revenir pile à l'épuisement du quota.
			*next = min(*next, time.Duration(*cs.RemainingSec)*time.Second)
		}
		if rem := appRemaining(a.exe); rem != nil && *rem > 0 {
			remMin := (*rem + 59) / 60
			if len(crossedSteps(key("app:"+a.exe), r, remMin)) > 0 && resp.Action == "ok" {
				resp.Action, resp.Reason, resp.Category, resp.RemainingMin = "warn", "applimit", a.cat, &remMin
				resp.AppExe, resp.AppLimitMin = a.exe, appLims[a.exe]
				resp.Message = "Plus que " + strconv.Itoa(remMin) + " min pour « " + a.exe + ".exe »."
			}
			*next = min(*next, time.Duration(*rem)*time.Second)
		}
	}
}

// pause / pausedUntil : verrouillage pendant N minutes (règle « lock » avec pause).
func (s *Server) pause(childID int64, until time.Time) {
	s.mu.Lock()
	s.pausedUntil[childID] = until
	s.mu.Unlock()
}

func (s *Server) pausedUntilOf(childID int64, now time.Time) (time.Time, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.pausedUntil[childID]
	if ok && !now.Before(u) {
		delete(s.pausedUntil, childID)
		return time.Time{}, false
	}
	return u, ok
}

// ---------- API ----------

type rulesBody struct {
	Rules  []store.LimitRule `json:"rules"`
	Exempt []string          `json:"exempt"`
}

// rulesFor : règles de TOUTES les catégories (celles sans règle enregistrée ont la règle par défaut) et applis exemptées.
func (s *Server) rulesFor(childID int64) (rulesBody, error) {
	saved, err := s.st.Rules(childID)
	if err != nil {
		return rulesBody{}, err
	}
	ex, err := s.st.Exempt(childID)
	if err != nil {
		return rulesBody{}, err
	}
	out := rulesBody{Exempt: ex}
	for _, cat := range classify.Categories {
		if r, ok := saved[cat]; ok {
			out.Rules = append(out.Rules, r)
		} else {
			out.Rules = append(out.Rules, store.DefaultRule(cat))
		}
	}
	return out, nil
}

func (s *Server) getRules(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	body, err := s.rulesFor(id)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, body)
}

func (s *Server) meRules(w http.ResponseWriter, r *http.Request, c store.Child) {
	body, err := s.rulesFor(c.ID)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, body)
}

func (s *Server) putRules(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b rulesBody
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	for i := range b.Exempt {
		b.Exempt[i] = strings.TrimSpace(b.Exempt[i])
	}
	if err := s.st.SaveRules(id, b.Rules, b.Exempt); err != nil {
		if err == store.ErrBadRule {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id) // l'agent applique tout de suite les nouvelles règles
	w.WriteHeader(http.StatusNoContent)
}

// knownApps : les applications que l'agent connaît pour cet enfant (nom de fichier avec extension), pour choisir celles à
// exempter. Les applis « système » (explorateur, paramètres…) n'ont pas de limite : elles ne sont pas proposées.
func (s *Server) knownApps(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	all, err := s.st.KnownApps(id, 30)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	// Category : le classement AUTOMATIQUE (sans titre) : sert de valeur de départ au reclassement manuel.
	type knownOut struct {
		store.KnownApp
		Category string `json:"category"`
	}
	out := make([]knownOut, 0, len(all))
	for _, a := range all {
		if cat := classify.Classify(a.Exe, ""); cat != classify.System {
			out = append(out, knownOut{a, cat})
		}
	}
	writeJSON(w, 200, out)
}
