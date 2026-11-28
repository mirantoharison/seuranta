package api

import (
	"fmt"
	"time"

	"seuranta/internal/store"
)

// Horaires de nuit : un jeu d'horaires pour la semaine, un autre (facultatif) pour le week-end.
//
// IMPORTANT : une nuit appartient au jour où elle COMMENCE. Les nuits du vendredi et du samedi (celles
// d'avant un jour sans école) suivent les horaires de week-end, du coucher du soir jusqu'au lever du
// lendemain matin ; les autres nuits suivent ceux de la semaine. Le lever de week-end s'applique donc
// le samedi et le dimanche matin, le coucher de week-end le vendredi et le samedi soir.
// Pas de week-end renseigné (BedWeStart/BedWeEnd vides) = mêmes horaires tous les jours.

// nightWindow : une plage de nuit en minutes depuis minuit de « aujourd'hui » (end > start, peut dépasser 1440).
type nightWindow struct{ start, end int }

func isWeekendNight(d time.Weekday) bool { return d == time.Friday || d == time.Saturday }

// nightSchedule : coucher et lever de la nuit qui COMMENCE ce jour de la semaine (ok=false : pas de nuit).
func nightSchedule(c store.Child, day time.Weekday) (start, end int, ok bool) {
	sv, ev := c.BedStart, c.BedEnd
	if isWeekendNight(day) && c.BedWeStart != "" && c.BedWeEnd != "" {
		sv, ev = c.BedWeStart, c.BedWeEnd
	}
	s, ok1 := parseHM(sv)
	e, ok2 := parseHM(ev)
	return s, e, ok1 && ok2 && s != e
}

// nightWindows : les plages qui commencent hier, aujourd'hui et demain (celle d'hier peut finir ce matin).
func nightWindows(c store.Child, now time.Time) []nightWindow {
	var out []nightWindow
	for off := -1; off <= 1; off++ {
		wd := time.Weekday(((int(now.Weekday())+off)%7 + 7) % 7)
		s, e, ok := nightSchedule(c, wd)
		if !ok {
			continue
		}
		dur := (e - s + 1440) % 1440
		out = append(out, nightWindow{off*1440 + s, off*1440 + s + dur})
	}
	return out
}

func minutesOfDay(now time.Time) int { return now.Hour()*60 + now.Minute() }

// inBedtime : vrai si l'heure courante tombe dans une plage de nuit.
func inBedtime(c store.Child, now time.Time) bool {
	n := minutesOfDay(now)
	for _, w := range nightWindows(c, now) {
		if n >= w.start && n < w.end {
			return true
		}
	}
	return false
}

// untilBedtime : durée avant le prochain coucher (0 si déjà couché ou aucune nuit). Sert à réveiller
// l'agent pile à l'heure pour verrouiller sans 10 s de retard.
func untilBedtime(c store.Child, now time.Time) time.Duration {
	if inBedtime(c, now) {
		return 0
	}
	n, best := minutesOfDay(now), -1
	for _, w := range nightWindows(c, now) {
		if w.start > n && (best < 0 || w.start < best) {
			best = w.start
		}
	}
	if best < 0 {
		return 0
	}
	next := time.Date(now.Year(), now.Month(), now.Day(), 0, best, 0, 0, now.Location())
	return max(next.Sub(now), 0)
}

// nightEnd : heure (« HH:MM ») de fin de la plage de nuit en cours ; "" si on n'est pas en nuit.
func nightEnd(c store.Child, now time.Time) string {
	n := minutesOfDay(now)
	for _, w := range nightWindows(c, now) {
		if n >= w.start && n < w.end {
			m := ((w.end % 1440) + 1440) % 1440
			return fmt.Sprintf("%02d:%02d", m/60, m%60)
		}
	}
	return ""
}
