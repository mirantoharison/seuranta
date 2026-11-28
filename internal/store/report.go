package store

import "strconv"

// Bilan d'une période : agrégats lus directement en SQL (la base est toujours à jour, le cache est écrit en même temps).
// Les jours « system » ne comptent jamais : même règle que partout ailleurs.

// RangeReport : usage de `from` à `to` (jours AAAA-MM-JJ inclus).
type RangeReport struct {
	Daily      map[string]int `json:"daily"`      // jour → secondes (jours sans usage absents)
	Categories map[string]int `json:"categories"` // catégorie → secondes
	Apps       []AppUsage     `json:"apps"`       // les plus utilisées, décroissant
	Events     map[string]int `json:"events"`     // genre d'événement → nombre (warn, block, request, granted, denied, focus…)
	GrantedMin int            `json:"grantedMin"` // minutes accordées sur la période
}

// Report agrège la période. `fromTs`/`toTs` : mêmes bornes en secondes Unix (le journal est daté en Unix).
func (s *Store) Report(child int64, from, to string, fromTs, toTs int64, topN int) (RangeReport, error) {
	r := RangeReport{Daily: map[string]int{}, Categories: map[string]int{}, Events: map[string]int{}, Apps: []AppUsage{}}

	rows, err := s.db.Query(`SELECT day,category,SUM(seconds) FROM usage WHERE child_id=? AND day>=? AND day<=? AND category<>'system' GROUP BY day,category`, child, from, to)
	if err != nil {
		return r, err
	}
	for rows.Next() {
		var d, c string
		var n int
		if err := rows.Scan(&d, &c, &n); err != nil {
			rows.Close()
			return r, err
		}
		r.Daily[d] += n
		r.Categories[c] += n
	}
	rows.Close()

	arows, err := s.db.Query(`SELECT exe,category,SUM(seconds) AS n FROM usage WHERE child_id=? AND day>=? AND day<=? AND category<>'system' GROUP BY exe,category ORDER BY n DESC LIMIT ?`, child, from, to, topN)
	if err != nil {
		return r, err
	}
	for arows.Next() {
		var a AppUsage
		if err := arows.Scan(&a.Exe, &a.Category, &a.Seconds); err != nil {
			arows.Close()
			return r, err
		}
		r.Apps = append(r.Apps, a)
	}
	arows.Close()

	erows, err := s.db.Query(`SELECT kind,COUNT(*) FROM events WHERE child_id=? AND ts>=? AND ts<?  GROUP BY kind`, child, fromTs, toTs)
	if err != nil {
		return r, err
	}
	for erows.Next() {
		var k string
		var n int
		if err := erows.Scan(&k, &n); err != nil {
			erows.Close()
			return r, err
		}
		r.Events[k] = n
	}
	erows.Close()

	grows, err := s.db.Query(`SELECT detail FROM events WHERE child_id=? AND kind='granted' AND ts>=? AND ts<?`, child, fromTs, toTs)
	if err != nil {
		return r, err
	}
	defer grows.Close()
	for grows.Next() {
		var d string
		if err := grows.Scan(&d); err != nil {
			return r, err
		}
		if n, err := strconv.Atoi(d); err == nil {
			r.GrantedMin += n
		}
	}
	return r, grows.Err()
}

// NightSeconds : secondes d'usage entre minuit et 6 h, de `from` (inclus) à `to` (exclu). Sert à repérer un usage de nuit inhabituel.
func (s *Store) NightSeconds(child int64, from, to string) (int, error) {
	var n int
	err := s.db.QueryRow(`SELECT COALESCE(SUM(seconds),0) FROM usage_hour WHERE child_id=? AND day>=? AND day<? AND hour<6`, child, from, to).Scan(&n)
	return n, err
}
