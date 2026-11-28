package api

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"seuranta/internal/store"
)

// Calendrier d'exceptions (cf. store/calendar.go) : l'écran parent les gère, l'enfant voit celles à venir.

func (s *Server) listExceptions(w http.ResponseWriter, r *http.Request) {
	child, _ := strconv.ParseInt(r.URL.Query().Get("child"), 10, 64)
	list, err := s.st.Exceptions(child)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, list)
}

// meExceptions : les exceptions d'aujourd'hui et à venir qui concernent cet enfant (transparence).
func (s *Server) meExceptions(w http.ResponseWriter, r *http.Request, c store.Child) {
	list, err := s.st.Exceptions(c.ID)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	today := time.Now().Format("2006-01-02")
	out := []store.DayException{}
	for _, e := range list {
		if e.To >= today {
			out = append(out, e)
		}
	}
	writeJSON(w, 200, out)
}

func (s *Server) createException(w http.ResponseWriter, r *http.Request) {
	var e store.DayException
	if readJSON(r, &e) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	e.Label = strings.TrimSpace(e.Label)
	if e.ChildID > 0 {
		if _, err := s.st.Child(e.ChildID); err != nil {
			fail(w, 400, "enfant inconnu")
			return
		}
	}
	e, err := s.st.AddException(e)
	if err == store.ErrBadException {
		fail(w, 400, err.Error())
		return
	}
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	if e.ChildID > 0 {
		s.signalSync(e.ChildID)
	}
	writeJSON(w, 201, e)
}

func (s *Server) deleteException(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	if err := s.st.DeleteException(id); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
