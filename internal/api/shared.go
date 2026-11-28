package api

import (
	"net/http"

	"seuranta/internal/store"
)

// Quota partagé (cf. store/shared.go) : un budget commun à plusieurs catégories. Appliqué dans stats() : chaque
// catégorie du groupe voit son reste plafonné par le reste du budget ; le plus strict (catégorie ou budget) gagne.

// sharedMinutes : le budget du jour (week-end ou semaine, selon le calendrier) ; 0 = pas de budget ce jour-là.
func (s *Server) sharedMinutes(childID int64, b store.SharedBudget, day string) int {
	switch s.dayMode(childID, day) {
	case "free":
		return 0 // jour libre : rien n'est limité
	case "weekend":
		if b.WeekendMinutes > 0 {
			return b.WeekendMinutes
		}
	}
	return b.Minutes
}

// sharedView : le budget et ce qui en a été consommé / reste aujourd'hui.
type sharedView struct {
	store.SharedBudget
	TodayMin     int  `json:"todayMin"` // budget du jour, extras compris (0 = aucun)
	UsedSec      int  `json:"usedSec"`
	RemainingSec *int `json:"remainingSec"` // nil : pas de budget aujourd'hui
}

func (s *Server) sharedView(childID int64) (sharedView, error) {
	b := s.st.SharedBudget(childID)
	v := sharedView{SharedBudget: b}
	if !b.Enabled {
		return v, nil
	}
	day := store.Today()
	used, err := s.st.UsageByCategory(childID, day)
	if err != nil {
		return v, err
	}
	extra, err := s.st.ExtraMinutes(childID, day)
	if err != nil {
		return v, err
	}
	min := s.sharedMinutes(childID, b, day)
	for _, c := range b.Categories {
		v.UsedSec += used[c]
		min += extra[c]
	}
	if s.sharedMinutes(childID, b, day) > 0 {
		v.TodayMin = min
		rem := max(min*60-v.UsedSec, 0)
		v.RemainingSec = &rem
	}
	return v, nil
}

// applySharedBudget plafonne le reste de chaque catégorie du groupe par le reste du budget partagé.
func (s *Server) applySharedBudget(childID int64, day string, stats []categoryStat) {
	b := s.st.SharedBudget(childID)
	if !b.Enabled {
		return
	}
	base := s.sharedMinutes(childID, b, day)
	if base == 0 {
		return
	}
	in := map[string]bool{}
	for _, c := range b.Categories {
		in[c] = true
	}
	total, used := base, 0
	for _, cs := range stats {
		if in[cs.Category] {
			total += cs.ExtraMin
			used += cs.UsedSec
		}
	}
	sec := max(total*60-used, 0)
	rem := (sec + 59) / 60
	for i := range stats {
		cs := &stats[i]
		if in[cs.Category] && (cs.RemainingSec == nil || sec < *cs.RemainingSec) {
			s2, r2 := sec, rem
			cs.RemainingSec, cs.Remaining = &s2, &r2
		}
	}
}

func (s *Server) getShared(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	s.writeShared(w, id)
}

func (s *Server) meShared(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.writeShared(w, c.ID)
}

func (s *Server) writeShared(w http.ResponseWriter, id int64) {
	v, err := s.sharedView(id)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) putShared(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b store.SharedBudget
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if err := s.st.SetSharedBudget(id, b); err != nil {
		if err == store.ErrBadBudget {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id)
	s.writeShared(w, id)
}
