package api

import (
	"net/http"
	"sort"

	"seuranta/internal/store"
)

// appLimitRow : un quota d'application avec ce qui a déjà été consommé aujourd'hui (même vue pour le parent et l'enfant).
type appLimitRow struct {
	Exe     string `json:"exe"`
	Minutes int    `json:"minutes"`
	UsedSec int    `json:"usedSec"`
}

func (s *Server) appLimitRows(childID int64) ([]appLimitRow, error) {
	lims, err := s.st.AppLimits(childID)
	if err != nil {
		return nil, err
	}
	day := store.Today()
	out := make([]appLimitRow, 0, len(lims))
	for exe, m := range lims {
		used, err := s.st.AppSeconds(childID, day, exe)
		if err != nil {
			return nil, err
		}
		out = append(out, appLimitRow{exe, m, used})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Exe < out[j].Exe })
	return out, nil
}

func (s *Server) getAppLimits(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	s.writeAppLimits(w, id)
}

func (s *Server) meAppLimits(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.writeAppLimits(w, c.ID)
}

func (s *Server) writeAppLimits(w http.ResponseWriter, id int64) {
	rows, err := s.appLimitRows(id)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, rows)
}

// putAppLimit : fixe (ou, avec minutes = 0, retire) le quota d'une application.
func (s *Server) putAppLimit(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Exe     string `json:"exe"`
		Minutes int    `json:"minutes"`
	}
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if err := s.st.SetAppLimit(id, b.Exe, b.Minutes); err != nil {
		if err == store.ErrBadAppLimit {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id)
	w.WriteHeader(http.StatusNoContent)
}
