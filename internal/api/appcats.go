package api

import (
	"net/http"

	"seuranta/internal/classify"
	"seuranta/internal/store"
)

// classifyFor classe une application POUR UN ENFANT : le reclassement manuel du parent prime sur le classement
// automatique (exe + titre). Le « système » reste intouchable : un reclassement ne peut pas en sortir une appli.
func (s *Server) classifyFor(childID int64, exe, title string) string {
	auto := classify.Classify(exe, title)
	if auto == classify.System {
		return auto
	}
	if c, ok := s.st.AppCategory(childID, exe); ok {
		return c
	}
	return auto
}

// appCatsBody : le reclassement d'une application ; Category == "" le supprime.
type appCatBody struct {
	Exe      string `json:"exe"`
	Category string `json:"category"`
}

func (s *Server) getAppCats(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	s.writeAppCats(w, id)
}

func (s *Server) meAppCats(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.writeAppCats(w, c.ID)
}

func (s *Server) writeAppCats(w http.ResponseWriter, id int64) {
	m, err := s.st.AppCategories(id)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, m)
}

func (s *Server) putAppCat(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b appCatBody
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	if err := s.st.SetAppCategory(id, b.Exe, b.Category); err != nil {
		if err == store.ErrBadAppCat {
			fail(w, 400, err.Error())
			return
		}
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id) // les règles de l'agent dépendent de la catégorie : il relit tout de suite
	w.WriteHeader(http.StatusNoContent)
}
