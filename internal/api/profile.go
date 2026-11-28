package api

import (
	"net/http"
	"strings"
	"unicode/utf8"
)

const (
	maxNameRunes = 40
	// Une photo de profil est un JPEG réduit à ~160 px côté app (quelques Ko) ; cette borne ne sert qu'à
	// refuser une image démesurée envoyée par autre chose que l'app.
	maxPhotoBytes = 150 * 1024
)

// putProfile (parent) : prénom et photo d'un enfant.
func (s *Server) putProfile(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Name  string `json:"name"`
		Photo string `json:"photo"`
	}
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	name := strings.TrimSpace(b.Name)
	if name == "" || utf8.RuneCountInString(name) > maxNameRunes {
		fail(w, 400, "prénom invalide (1 à 40 caractères)")
		return
	}
	// IMPORTANT : on n'accepte qu'une image en data URL — le champ est ensuite injecté dans un attribut src ;
	// une URL quelconque ferait charger une ressource distante depuis l'écran du parent.
	if b.Photo != "" && (!strings.HasPrefix(b.Photo, "data:image/") || len(b.Photo) > maxPhotoBytes) {
		fail(w, 400, "photo invalide")
		return
	}
	if _, err := s.st.Child(id); err != nil {
		fail(w, 404, "enfant introuvable")
		return
	}
	if err := s.st.SetProfile(id, name, b.Photo); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
