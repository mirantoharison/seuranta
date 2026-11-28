package api

import (
	"net/http"
	"time"

	"seuranta/internal/store"
)

// Titres vus par application (cf. store/titles.go). Même contenu pour le parent et pour l'enfant : transparence.

// maxTitlesShown : la liste « Contenu ouvert » montre les 20 titres les plus récents.
const maxTitlesShown = 20

func (s *Server) writeTitles(w http.ResponseWriter, r *http.Request, childID int64) {
	exe := r.PathValue("exe")
	day := r.URL.Query().Get("day")
	if _, err := time.Parse("2006-01-02", day); err != nil {
		day = store.Today()
	}
	list, err := s.st.AppTitles(childID, day, exe, maxTitlesShown)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, list)
}

func (s *Server) parentAppTitles(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	s.writeTitles(w, r, id)
}

func (s *Server) meAppTitles(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.writeTitles(w, r, c.ID)
}

// ---------- historique des applications (écran enfant) ----------

const historyDays = 30 // fenêtre proposée dans le sélecteur de date (les titres, eux, ne sont gardés que ce temps-là)

// writeHistory : les jours récents et le temps décompté chacun, du plus récent au plus ancien. Aujourd'hui y figure toujours.
func (s *Server) writeHistory(w http.ResponseWriter, childID int64) {
	today := store.Today()
	end, _ := time.Parse("2006-01-02", today)
	from := end.AddDate(0, 0, -(historyDays - 1)).Format("2006-01-02")
	totals, err := s.st.DailyTotals(childID, from, today)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	days := []store.DayTotal{}
	for i := 0; i < historyDays; i++ {
		d := end.AddDate(0, 0, -i).Format("2006-01-02")
		if totals[d] > 0 || i == 0 {
			days = append(days, store.DayTotal{Day: d, Seconds: totals[d]})
		}
	}
	writeJSON(w, 200, days)
}

// writeApps : les applications d'un jour (par défaut aujourd'hui), de la plus utilisée à la moins utilisée.
func (s *Server) writeApps(w http.ResponseWriter, r *http.Request, childID int64) {
	day := r.URL.Query().Get("day")
	if _, err := time.Parse("2006-01-02", day); err != nil {
		day = store.Today()
	}
	apps, err := s.st.UsageByApp(childID, day)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, apps)
}

func (s *Server) meHistory(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.writeHistory(w, c.ID)
}
func (s *Server) meApps(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.writeApps(w, r, c.ID)
}

func (s *Server) parentHistory(w http.ResponseWriter, r *http.Request) {
	if id, ok := pathID(r); ok {
		s.writeHistory(w, id)
		return
	}
	fail(w, 400, "id invalide")
}

func (s *Server) parentApps(w http.ResponseWriter, r *http.Request) {
	if id, ok := pathID(r); ok {
		s.writeApps(w, r, id)
		return
	}
	fail(w, 400, "id invalide")
}
