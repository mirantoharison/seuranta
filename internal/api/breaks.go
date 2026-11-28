package api

import (
	"fmt"
	"net/http"
	"time"

	"seuranta/internal/store"
)

// Rappel de pause : après AfterMin minutes d'utilisation CONTINUE, l'enfant reçoit une alerte douce (« lève-toi
// 5 minutes »). Rien n'est fermé ni verrouillé. Une utilisation est « continue » tant qu'il ne s'écoule pas BreakMin
// minutes sans rien de décompté : s'arrêter assez longtemps remet le compteur à zéro (une vraie pause compte).

// BreakReminder : le réglage (clé « break »).
type BreakReminder struct {
	Enabled  bool `json:"enabled"`
	AfterMin int  `json:"afterMin"` // 20 à 180
	BreakMin int  `json:"breakMin"` // 1 à 30 : pause qui remet le compteur à zéro
}

func defaultBreak() BreakReminder { return BreakReminder{AfterMin: 45, BreakMin: 5} }

func (b BreakReminder) valid() bool {
	return b.AfterMin >= 20 && b.AfterMin <= 180 && b.BreakMin >= 1 && b.BreakMin <= 30
}

// streak : l'utilisation continue en cours d'un enfant (volatile : un redémarrage du serveur la remet à zéro).
type streak struct{ start, last time.Time }

// applyBreak est appelé à chaque mesure. `counted` : ce qui est décompté à cet instant.
func (s *Server) applyBreak(c store.Child, now time.Time, counted []app, resp *heartbeatResp, next *time.Duration) {
	if len(counted) == 0 {
		return
	}
	cfg := defaultBreak()
	if s.st.LoadCfg(c.ID, "break", &cfg) != nil || !cfg.Enabled || !cfg.valid() {
		return
	}
	s.mu.Lock()
	st := s.streaks[c.ID]
	if st == nil || now.Sub(st.last) > time.Duration(cfg.BreakMin)*time.Minute {
		st = &streak{start: now} // première mesure, ou une vraie pause s'est écoulée : on repart de zéro
		s.streaks[c.ID] = st
	}
	st.last = now
	due := now.Sub(st.start) >= time.Duration(cfg.AfterMin)*time.Minute
	if due {
		st.start = now // prochain rappel dans AfterMin minutes si ça continue
	}
	left := time.Duration(cfg.AfterMin)*time.Minute - now.Sub(st.start)
	s.mu.Unlock()
	*next = min(*next, max(left, time.Second)) // reviens pile au moment du rappel
	if due && resp.Action == "ok" {
		resp.Action, resp.Reason = "notice", "break"
		resp.Message = fmt.Sprintf("Tu es sur l'ordinateur depuis %d min sans pause. Lève-toi %d minutes, étire-toi, bois un verre d'eau !", cfg.AfterMin, cfg.BreakMin)
	}
}

func (s *Server) getBreak(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	cfg := defaultBreak()
	_ = s.st.LoadCfg(id, "break", &cfg)
	writeJSON(w, 200, cfg)
}

func (s *Server) meBreak(w http.ResponseWriter, r *http.Request, c store.Child) {
	cfg := defaultBreak()
	_ = s.st.LoadCfg(c.ID, "break", &cfg)
	writeJSON(w, 200, cfg)
}

func (s *Server) putBreak(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var cfg BreakReminder
	if !ok || readJSON(r, &cfg) != nil || !cfg.valid() {
		fail(w, 400, "réglage invalide")
		return
	}
	if err := s.st.SaveCfg(id, "break", cfg); err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, cfg)
}
