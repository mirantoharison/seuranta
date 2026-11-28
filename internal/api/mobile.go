package api

import (
	"embed"
	"net/http"
)

// Espace parent mobile : une page autonome (sans bundler), servie par le serveur lui-même sous /m/. Le téléphone du
// parent l'ouvre depuis le lien affiché dans l'app (Réglages → Accès mobile) puis « Ajouter à l'écran d'accueil ».
// IMPORTANT : même origine que l'API, donc aucun CORS ; l'authentification reste le PIN (jeton de session en
// sessionStorage de l'onglet, jamais dans l'URL).

//go:embed mobile/*
var mobileFS embed.FS

func (s *Server) mobileRoutes(mux *http.ServeMux) {
	serve := func(name, ctype string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			b, err := mobileFS.ReadFile("mobile/" + name)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", ctype)
			w.Header().Set("Cache-Control", "no-cache")
			_, _ = w.Write(b)
		}
	}
	mux.HandleFunc("GET /m/{$}", serve("index.html", "text/html; charset=utf-8"))
	mux.HandleFunc("GET /m/manifest.webmanifest", serve("manifest.webmanifest", "application/manifest+json"))
	mux.HandleFunc("GET /m/sw.js", serve("sw.js", "text/javascript"))
	mux.HandleFunc("GET /m/icon.png", serve("icon.png", "image/png"))
	mux.HandleFunc("GET /m/icon.svg", serve("icon.svg", "image/svg+xml"))
	mux.HandleFunc("GET /m", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/m/", http.StatusMovedPermanently) })
}
