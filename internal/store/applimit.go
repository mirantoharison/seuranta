package store

import (
	"errors"
	"strings"
	"sync"
)

// Quota par application : un plafond de minutes PAR JOUR pour une application précise (ex. « discord » : 30 min),
// en plus du quota de sa catégorie. Le plus restrictif des deux gagne. Lu à chaque mesure : gardé en mémoire.

const (
	maxAppLimits   = 100
	MaxAppLimitMin = 720
)

// ErrBadAppLimit : application ou durée invalide.
var ErrBadAppLimit = errors.New("quota d'application invalide")

type appLimitCache struct {
	mu      sync.Mutex
	byChild map[int64]map[string]int
}

// loadAppLimits (verrou tenu) lit les quotas d'un enfant au premier accès.
func (s *Store) loadAppLimits(child int64) (map[string]int, error) {
	if s.applimits.byChild == nil {
		s.applimits.byChild = map[int64]map[string]int{}
	}
	if out, ok := s.applimits.byChild[child]; ok {
		return out, nil
	}
	rows, err := s.db.Query(`SELECT exe,minutes FROM app_limits WHERE child_id=?`, child)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var e string
		var m int
		if err := rows.Scan(&e, &m); err != nil {
			return nil, err
		}
		out[e] = m
	}
	s.applimits.byChild[child] = out
	return out, rows.Err()
}

// AppLimits : les quotas par application d'un enfant (exe normalisé → minutes par jour).
func (s *Store) AppLimits(child int64) (map[string]int, error) {
	s.applimits.mu.Lock()
	defer s.applimits.mu.Unlock()
	cur, err := s.loadAppLimits(child)
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(cur))
	for k, v := range cur {
		out[k] = v
	}
	return out, nil
}

// SetAppLimit fixe le quota d'une application ; minutes == 0 le supprime.
func (s *Store) SetAppLimit(child int64, exe string, minutes int) error {
	exe = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(exe), ".exe"))
	if !validIconName(exe) || minutes < 0 || minutes > MaxAppLimitMin {
		return ErrBadAppLimit
	}
	s.applimits.mu.Lock()
	defer s.applimits.mu.Unlock()
	cur, err := s.loadAppLimits(child)
	if err != nil {
		return err
	}
	if minutes == 0 {
		if _, err := s.db.Exec(`DELETE FROM app_limits WHERE child_id=? AND exe=?`, child, exe); err != nil {
			return err
		}
		delete(cur, exe)
		return nil
	}
	if _, had := cur[exe]; !had && len(cur) >= maxAppLimits {
		return ErrBadAppLimit
	}
	if _, err := s.db.Exec(`INSERT INTO app_limits(child_id,exe,minutes) VALUES(?,?,?)
		ON CONFLICT(child_id,exe) DO UPDATE SET minutes=excluded.minutes`, child, exe, minutes); err != nil {
		return err
	}
	cur[exe] = minutes
	return nil
}

// AppSeconds : secondes décomptées aujourd'hui pour une application (toutes catégories confondues : un reclassement
// en cours de journée ne remet pas son compteur à zéro).
func (s *Store) AppSeconds(child int64, day, exe string) (int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	d, err := s.loadDay(child, day)
	if err != nil {
		return 0, err
	}
	n := 0
	for k, v := range d.apps {
		if k.exe == exe {
			n += v
		}
	}
	return n, nil
}
