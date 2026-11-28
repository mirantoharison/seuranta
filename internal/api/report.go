package api

import (
	"net/http"
	"sort"
	"strconv"
	"time"

	"seuranta/internal/classify"
	"seuranta/internal/store"
)

// Bilan hebdomadaire : la semaine (lundi → dimanche) vue d'ensemble, comparée à la précédente.
// IMPORTANT : pour la semaine EN COURS, la comparaison se fait sur le même nombre de jours (lundi → aujourd'hui contre
// lundi → même jour la semaine d'avant) ; sinon elle afficherait toujours une forte baisse en début de semaine.

type reportDay struct {
	Day     string `json:"day"`
	Seconds int    `json:"seconds"`
}

type reportCat struct {
	Category string `json:"category"`
	Seconds  int    `json:"seconds"`
	Prev     int    `json:"prevSeconds"`
}

type weekReport struct {
	From       string           `json:"from"`
	To         string           `json:"to"`
	Elapsed    int              `json:"elapsedDays"` // jours écoulés de la semaine (7 pour une semaine passée)
	Offset     int              `json:"offset"`
	TotalSec   int              `json:"totalSec"`
	AvgSec     int              `json:"avgSec"` // moyenne par jour écoulé
	PrevSec    int              `json:"prevSec"`
	Daily      []reportDay      `json:"daily"`
	Categories []reportCat      `json:"categories"`
	Apps       []store.AppUsage `json:"apps"`
	Busiest    *reportDay       `json:"busiest,omitempty"`
	Events     map[string]int   `json:"events"`
	GrantedMin int              `json:"grantedMin"`
}

// mondayOf : le lundi de la semaine de t, à minuit local.
func mondayOf(t time.Time) time.Time {
	d := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, t.Location())
	return d.AddDate(0, 0, -((int(d.Weekday()) + 6) % 7))
}

func (s *Server) buildReport(childID int64, offset int, now time.Time) (weekReport, error) {
	const dayFmt = "2006-01-02"
	monday := mondayOf(now).AddDate(0, 0, 7*offset)
	sunday := monday.AddDate(0, 0, 6)
	elapsed := 7
	if offset == 0 {
		elapsed = int(time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Sub(monday).Hours()/24+0.5) + 1
	}
	prevMonday := monday.AddDate(0, 0, -7)
	prevLast := prevMonday.AddDate(0, 0, elapsed-1)

	cur, err := s.st.Report(childID, monday.Format(dayFmt), sunday.Format(dayFmt), monday.Unix(), sunday.AddDate(0, 0, 1).Unix(), 5)
	if err != nil {
		return weekReport{}, err
	}
	prev, err := s.st.Report(childID, prevMonday.Format(dayFmt), prevLast.Format(dayFmt), prevMonday.Unix(), prevLast.AddDate(0, 0, 1).Unix(), 1)
	if err != nil {
		return weekReport{}, err
	}
	rep := weekReport{From: monday.Format(dayFmt), To: sunday.Format(dayFmt), Elapsed: elapsed, Offset: offset, Apps: cur.Apps, Events: cur.Events, GrantedMin: cur.GrantedMin, Categories: []reportCat{}} // IMPORTANT : [] et jamais null (semaine sans usage), sinon l'écran plante
	for i := 0; i < 7; i++ {
		d := monday.AddDate(0, 0, i).Format(dayFmt)
		n := cur.Daily[d]
		rep.Daily = append(rep.Daily, reportDay{d, n})
		rep.TotalSec += n
		if n > 0 && (rep.Busiest == nil || n > rep.Busiest.Seconds) {
			b := reportDay{d, n}
			rep.Busiest = &b
		}
	}
	rep.AvgSec = rep.TotalSec / elapsed
	for _, n := range prev.Daily {
		rep.PrevSec += n
	}
	for _, cat := range classify.Categories {
		if cur.Categories[cat] > 0 || prev.Categories[cat] > 0 {
			rep.Categories = append(rep.Categories, reportCat{cat, cur.Categories[cat], prev.Categories[cat]})
		}
	}
	sort.SliceStable(rep.Categories, func(i, j int) bool { return rep.Categories[i].Seconds > rep.Categories[j].Seconds })
	return rep, nil
}

func (s *Server) writeReport(w http.ResponseWriter, r *http.Request, childID int64) {
	offset := 0
	if v := r.URL.Query().Get("offset"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n > 0 || n < -52 {
			fail(w, 400, "semaine invalide")
			return
		}
		offset = n
	}
	rep, err := s.buildReport(childID, offset, time.Now())
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, rep)
}

func (s *Server) parentReport(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	s.writeReport(w, r, id)
}

func (s *Server) meReport(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.writeReport(w, r, c.ID)
}
