package api

import (
	"net/http"
	"slices"
	"time"

	"seuranta/internal/classify"
	"seuranta/internal/store"
)

// Mode concentration : pendant la plage, seules les applications scolaires (et les toujours-autorisées) restent
// utilisables ; le reste est fermé, quel que soit le quota restant. Plus strict que les limites : il passe après elles.

// focusAllowed : cette application reste-t-elle utilisable pendant la concentration ?
func focusAllowed(f store.Focus, exe, cat string, exempt bool) bool {
	return exempt || slices.Contains(f.Exceptions, exe) || cat == classify.School || cat == classify.System || (f.AllowWeb && cat == classify.Web)
}

// applyFocus complète `resp` (écrase ce qu'applyLimits a décidé : la concentration est plus stricte) et raccourcit
// `next` pour revenir au début ou à la fin de la plage.
func (s *Server) applyFocus(c store.Child, now time.Time, fgExe, fgCat string, background []app, resp *heartbeatResp, next *time.Duration) {
	f := s.st.Focus(c.ID)
	active, end, untilStart := f.Status(now)
	if !active {
		if untilStart > 0 {
			*next = min(*next, max(untilStart, time.Second))
		}
		return
	}
	*next = min(*next, max(time.Until(end), time.Second))
	until := end.Format("15:04")
	if fgExe != "" && resp.Action != "lock" && !focusAllowed(f, fgExe, fgCat, s.st.IsExempt(c.ID, fgExe)) {
		resp.Action, resp.Reason, resp.Category = "block", "focus", fgCat
		resp.AppExe = fgExe
		resp.Message = "Mode concentration jusqu'à " + until + " : seules les applications scolaires sont autorisées. « " + fgExe + ".exe » est fermée."
	}
	for _, a := range background {
		if !focusAllowed(f, a.exe, a.cat, s.st.IsExempt(c.ID, a.exe)) {
			resp.BlockExes = append(resp.BlockExes, a.exe)
		}
	}
}

// focusView : le réglage et son état courant, pour les écrans parent et enfant.
type focusView struct {
	store.Focus
	Active bool  `json:"active"`
	EndsAt int64 `json:"endsAt,omitempty"` // fin de la plage en cours (secondes Unix) ; « end » est déjà l heure planifiée
}

func (s *Server) focusView(childID int64) focusView {
	f := s.st.Focus(childID)
	v := focusView{Focus: f}
	if active, end, _ := f.Status(time.Now()); active {
		v.Active, v.EndsAt = true, end.Unix()
	}
	return v
}

func (s *Server) getFocus(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	writeJSON(w, 200, s.focusView(id))
}

func (s *Server) meFocus(w http.ResponseWriter, r *http.Request, c store.Child) {
	writeJSON(w, 200, s.focusView(c.ID))
}

func (s *Server) putFocus(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var f store.Focus
	if !ok || readJSON(r, &f) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if err := s.st.SetFocusSchedule(id, f); err != nil {
		if err == store.ErrBadFocus {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id)
	writeJSON(w, 200, s.focusView(id))
}

// startFocus : démarrage manuel pour `minutes` minutes ; 0 arrête le mode en cours.
func (s *Server) startFocus(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Minutes int `json:"minutes"`
	}
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if err := s.st.StartFocus(id, b.Minutes, time.Now()); err != nil {
		if err == store.ErrBadFocus {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id)
	writeJSON(w, 200, s.focusView(id))
}
