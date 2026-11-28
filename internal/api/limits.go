package api

import (
	"time"

	"seuranta/internal/store"
)

// Quotas par enfant, avec des quotas distincts le week-end si le parent l'a demandé.
//
// IMPORTANT : un quota est « par jour », donc le week-end est ici le samedi et le dimanche CALENDAIRES
// (contrairement aux nuits, rattachées au jour où elles commencent : cf. bedtime.go). Un jour donné
// (« 2026-11-28 ») détermine à lui seul le jeu de quotas, y compris pour l'historique consulté.

func isWeekendDay(d time.Weekday) bool { return d == time.Saturday || d == time.Sunday }

// dayMode : comment ce jour compte pour cet enfant — "free" (aucun quota ni coucher), "weekend" ou "week".
// Une exception du calendrier (jour férié, vacances…) l'emporte sur le jour de la semaine.
func (s *Server) dayMode(childID int64, day string) string {
	switch s.st.DayKind(childID, day) {
	case store.DayFree:
		return "free"
	case store.DayWeekend:
		return "weekend"
	}
	if t, err := time.ParseInLocation("2006-01-02", day, time.Local); err == nil && isWeekendDay(t.Weekday()) {
		return "weekend"
	}
	return "week"
}

// limitsForDay retourne les quotas en vigueur pour ce jour (format 2006-01-02) de cet enfant.
func (s *Server) limitsForDay(childID int64, day string) (map[string]int, error) {
	c, err := s.st.Child(childID)
	if err != nil {
		return nil, err
	}
	switch mode := s.dayMode(childID, day); {
	case mode == "free":
		return map[string]int{}, nil // jour libre : rien n'est limité
	case mode == "weekend" && c.LimitsWe:
		return s.st.LimitsWeekend(childID)
	}
	return s.st.Limits(childID)
}

// dayAdjusted applique à l'enfant les horaires de nuit du jour courant selon le calendrier d'exceptions :
// jour libre = pas de coucher ce jour-là (matin compris : on peut faire la grasse matinée), jour « week-end » = horaires de week-end.
func (s *Server) dayAdjusted(c store.Child, now time.Time) store.Child {
	switch s.st.DayKind(c.ID, now.Format("2006-01-02")) {
	case store.DayFree:
		c.BedStart, c.BedEnd, c.BedWeStart, c.BedWeEnd = "", "", "", ""
	case store.DayWeekend:
		if c.BedWeStart != "" && c.BedWeEnd != "" {
			c.BedStart, c.BedEnd = c.BedWeStart, c.BedWeEnd
		}
	}
	return c
}

// quotaNote : quota de la catégorie en vigueur aujourd'hui et jeu utilisé — « w » (week-end), « s » (semaine) ou
// "" quand l'enfant n'a pas de quotas distincts le week-end. Sert à dater le contexte d'un événement du journal :
// l'historique doit dire QUEL quota a déclenché l'avertissement ou le blocage, même si les quotas changent ensuite.
func (s *Server) quotaNote(childID int64, cat string) (limit int, set string) {
	c, err := s.st.Child(childID)
	if err != nil {
		return 0, ""
	}
	today := store.Today()
	limits, err := s.limitsForDay(childID, today)
	if err != nil {
		return 0, ""
	}
	if c.LimitsWe {
		set = "s"
		if s.dayMode(childID, today) == "weekend" {
			set = "w"
		}
	}
	return limits[cat], set
}

// allLimits : les deux jeux de quotas, pour l'écran de réglage.
func (s *Server) allLimits(childID int64) (map[string]map[string]int, error) {
	week, err := s.st.Limits(childID)
	if err != nil {
		return nil, err
	}
	weekend, err := s.st.LimitsWeekend(childID)
	if err != nil {
		return nil, err
	}
	return map[string]map[string]int{"week": week, "weekend": weekend}, nil
}
