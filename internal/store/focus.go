package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"
)

// Mode concentration : pendant une plage (planifiée, ou lancée à la main pour N minutes), seules les applications
// scolaires (et les applications toujours autorisées) restent utilisables. Réglage par enfant, lu à chaque mesure :
// gardé en mémoire. Stocké en JSON dans une seule colonne (un seul objet à lire / écrire, pas de schéma à migrer).

// Focus : le réglage. Days : jours de la semaine (0 = dimanche … 6 = samedi, comme time.Weekday) où la plage planifiée
// s'applique ; Start/End « HH:MM » (la plage ne passe pas minuit : Start < End). Until : fin d'un démarrage manuel
// (secondes Unix, 0 = aucun) ; il vaut même si le planning est désactivé.
type Focus struct {
	Enabled  bool   `json:"enabled"`
	Days     []int  `json:"days"`
	Start    string `json:"start"`
	End      string `json:"end"`
	AllowWeb bool   `json:"allowWeb"` // le Web (hors sites scolaires reconnus) reste autorisé
	// Exceptions : applications (exe normalisés) toujours permises pendant la concentration, en plus des scolaires.
	Exceptions []string `json:"exceptions"`
	Until      int64    `json:"until"`
}

// ErrBadFocus : réglage invalide.
var ErrBadFocus = errors.New("mode concentration invalide")

// MaxFocusMin : durée maximale d'un démarrage manuel.
const MaxFocusMin = 240

type focusCache struct {
	mu      sync.Mutex
	byChild map[int64]Focus
}

// DefaultFocus : mode désactivé, plage d'étude du soir proposée par défaut dans l'écran de réglage.
func DefaultFocus() Focus {
	return Focus{Days: []int{1, 2, 3, 4, 5}, Start: "17:00", End: "19:00", Exceptions: []string{}}
}

func parseHM(s string) (int, bool) {
	t, err := time.Parse("15:04", s)
	if err != nil {
		return 0, false
	}
	return t.Hour()*60 + t.Minute(), true
}

// normalize valide un réglage et le range (jours triés, sans doublon).
func (f Focus) normalize() (Focus, error) {
	a, ok1 := parseHM(f.Start)
	b, ok2 := parseHM(f.End)
	if !ok1 || !ok2 || a >= b || len(f.Days) > 7 || (f.Enabled && len(f.Days) == 0) {
		return f, ErrBadFocus
	}
	seen := map[int]bool{}
	days := []int{}
	for _, d := range f.Days {
		if d < 0 || d > 6 {
			return f, ErrBadFocus
		}
		if !seen[d] {
			seen[d] = true
			days = append(days, d)
		}
	}
	sort.Ints(days)
	f.Days = days
	apps := map[string]bool{}
	list := []string{}
	for _, e := range f.Exceptions {
		e = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(e), ".exe"))
		if !validIconName(e) {
			return f, ErrBadFocus
		}
		if !apps[e] {
			apps[e] = true
			list = append(list, e)
		}
	}
	if len(list) > maxExempt {
		return f, ErrBadFocus
	}
	sort.Strings(list)
	f.Exceptions = list
	return f, nil
}

// loadFocus (verrou tenu) lit le réglage d'un enfant au premier accès.
func (s *Store) loadFocus(child int64) Focus {
	if s.focus.byChild == nil {
		s.focus.byChild = map[int64]Focus{}
	}
	if f, ok := s.focus.byChild[child]; ok {
		return f
	}
	f := DefaultFocus()
	var raw string
	if err := s.db.QueryRow(`SELECT data FROM focus WHERE child_id=?`, child).Scan(&raw); err == nil {
		_ = json.Unmarshal([]byte(raw), &f)
	} else if !errors.Is(err, sql.ErrNoRows) {
		return f // lecture en échec : réglage par défaut, sans le mettre en cache
	}
	s.focus.byChild[child] = f
	return f
}

func (s *Store) saveFocus(child int64, f Focus) error {
	raw, err := json.Marshal(f)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(`INSERT INTO focus(child_id,data) VALUES(?,?) ON CONFLICT(child_id) DO UPDATE SET data=excluded.data`, child, string(raw)); err != nil {
		return err
	}
	s.focus.byChild[child] = f
	return nil
}

// Focus : le réglage d'un enfant.
func (s *Store) Focus(child int64) Focus {
	s.focus.mu.Lock()
	defer s.focus.mu.Unlock()
	f := s.loadFocus(child)
	f.Days = append([]int(nil), f.Days...)
	f.Exceptions = append([]string{}, f.Exceptions...)
	return f
}

// SetFocusSchedule enregistre le planning (le démarrage manuel en cours est conservé).
func (s *Store) SetFocusSchedule(child int64, f Focus) error {
	f, err := f.normalize()
	if err != nil {
		return err
	}
	s.focus.mu.Lock()
	defer s.focus.mu.Unlock()
	f.Until = s.loadFocus(child).Until
	return s.saveFocus(child, f)
}

// StartFocus lance le mode concentration maintenant pour `minutes` minutes ; 0 l'arrête.
func (s *Store) StartFocus(child int64, minutes int, now time.Time) error {
	if minutes < 0 || minutes > MaxFocusMin {
		return ErrBadFocus
	}
	s.focus.mu.Lock()
	defer s.focus.mu.Unlock()
	f := s.loadFocus(child)
	f.Until = 0
	if minutes > 0 {
		f.Until = now.Add(time.Duration(minutes) * time.Minute).Unix()
	}
	return s.saveFocus(child, f)
}

// Status : le mode est-il actif à `now` ? `end` : fin de la plage en cours ; sinon `untilStart` : durée avant
// la prochaine plage planifiée AUJOURD'HUI (0 = aucune), pour que l'agent revienne au bon moment.
func (f Focus) Status(now time.Time) (active bool, end time.Time, untilStart time.Duration) {
	if f.Until > now.Unix() {
		active, end = true, time.Unix(f.Until, 0)
	}
	if f.Enabled {
		a, ok1 := parseHM(f.Start)
		b, ok2 := parseHM(f.End)
		today := false
		for _, d := range f.Days {
			today = today || d == int(now.Weekday())
		}
		if ok1 && ok2 && today {
			day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
			start, stop := day.Add(time.Duration(a)*time.Minute), day.Add(time.Duration(b)*time.Minute)
			switch {
			case !now.Before(start) && now.Before(stop):
				if !active || stop.After(end) {
					end = stop
				}
				active = true
			case now.Before(start):
				untilStart = start.Sub(now)
			}
		}
	}
	return active, end, untilStart
}
