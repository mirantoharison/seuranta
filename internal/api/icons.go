package api

import (
	"encoding/base64"
	"net/http"
	"strings"

	"seuranta/internal/store"
)

// Icônes d'applications. L'agent les extrait des exécutables du PC de l'enfant et les dépose une
// seule fois (check → put) ; les écrans parent et enfant les lisent en lot et les gardent en cache
// chez eux. Les écrans s'authentifient par en-tête, donc pas d'URL d'image directe : on renvoie du
// base64 dans du JSON, que le client convertit en data URL.

const (
	maxIconQuery = 60 // noms par requête de lecture / de vérification
	maxIconPut   = 20 // icônes par dépôt
)

type iconNames struct {
	Exes []string `json:"exes"`
}

// iconCheck : l'agent liste les applis vues ; on répond lesquelles n'ont pas encore d'icône.
func (s *Server) iconCheck(w http.ResponseWriter, r *http.Request, _ store.Child) {
	var b iconNames
	if readJSON(r, &b) != nil || len(b.Exes) > maxIconQuery {
		fail(w, 400, "requête invalide")
		return
	}
	missing, err := s.st.MissingIcons(b.Exes)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string][]string{"missing": missing})
}

// iconPut : dépôt d'icônes PNG (base64). Une icône invalide est ignorée, pas fatale pour le lot.
func (s *Server) iconPut(w http.ResponseWriter, r *http.Request, _ store.Child) {
	var b struct {
		Icons map[string]string `json:"icons"`
	}
	if readJSON(r, &b) != nil || len(b.Icons) > maxIconPut {
		fail(w, 400, "requête invalide")
		return
	}
	saved := 0
	for exe, enc := range b.Icons {
		png, err := base64.StdEncoding.DecodeString(enc)
		if err != nil {
			continue
		}
		if err := s.st.PutIcon(exe, png); err == nil {
			saved++
		} else if err != store.ErrBadIcon {
			fail(w, 500, err.Error())
			return
		}
	}
	writeJSON(w, 200, map[string]int{"saved": saved})
}

// appPathsPut : l'agent déclare le chemin complet des applis qu'il a vues. Sert à les relancer depuis l'écran enfant.
func (s *Server) appPathsPut(w http.ResponseWriter, r *http.Request, c store.Child) {
	var b struct {
		Paths map[string]string `json:"paths"`
	}
	if readJSON(r, &b) != nil || len(b.Paths) > maxIconQuery {
		fail(w, 400, "requête invalide")
		return
	}
	n, err := s.st.SaveAppPaths(c.ID, b.Paths)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]int{"saved": n})
}

// icons : lecture en lot (?exes=a,b,c) → {exe: base64}. Les noms inconnus sont simplement absents.
func (s *Server) icons(w http.ResponseWriter, r *http.Request) {
	var exes []string
	for _, e := range strings.Split(r.URL.Query().Get("exes"), ",") {
		if e = strings.TrimSpace(e); e != "" {
			exes = append(exes, e)
		}
	}
	if len(exes) > maxIconQuery {
		fail(w, 400, "trop d'applications")
		return
	}
	found, err := s.st.Icons(exes)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	out := make(map[string]string, len(found))
	for e, p := range found {
		out[e] = base64.StdEncoding.EncodeToString(p)
	}
	writeJSON(w, 200, out)
}
