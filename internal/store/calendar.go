package store

import (
	"errors"
	"sort"
	"sync"
	"time"
)

// Calendrier d'exceptions : un jour férié, une sortie, des vacances. Pendant la plage, le jour est traité comme
//   - weekend : un week-end (quotas et horaires de nuit de week-end, s'ils existent)
//   - free    : un jour libre (aucun quota ni coucher)
// pour un enfant précis ou, avec child_id = 0, pour tous. Les réglages habituels ne sont jamais modifiés.
//
// Lu à chaque mesure : toute la table (quelques lignes) est gardée en mémoire et rechargée à chaque changement.

const (
	DayWeekend  = "weekend"
	DayFree     = "free"
	maxExcRange = 60 // jours : au-delà, ce n'est plus une exception
	maxExc      = 200
)

// ErrBadException : plage, genre ou nombre d'exceptions invalide.
var ErrBadException = errors.New("exception invalide")

// DayException : une plage de jours (inclusive, AAAA-MM-JJ).
type DayException struct {
	ID      int64  `json:"id"`
	ChildID int64  `json:"childId"` // 0 : tous les enfants
	From    string `json:"from"`
	To      string `json:"to"`
	Kind    string `json:"kind"`
	Label   string `json:"label"`
}

type excCache struct {
	mu     sync.Mutex
	loaded bool
	list   []DayException
}

// loadExc (verrou tenu) lit toute la table au premier accès.
func (s *Store) loadExc() error {
	if s.exc.loaded {
		return nil
	}
	rows, err := s.db.Query(`SELECT id,child_id,day_from,day_to,kind,label FROM day_exceptions ORDER BY day_from,id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	list := []DayException{}
	for rows.Next() {
		var e DayException
		if err := rows.Scan(&e.ID, &e.ChildID, &e.From, &e.To, &e.Kind, &e.Label); err != nil {
			return err
		}
		list = append(list, e)
	}
	s.exc.list, s.exc.loaded = list, true
	return rows.Err()
}

// Exceptions : toutes les exceptions (triées par date), ou celles d'un enfant (+ celles de tous) si child > 0.
func (s *Store) Exceptions(child int64) ([]DayException, error) {
	s.exc.mu.Lock()
	defer s.exc.mu.Unlock()
	if err := s.loadExc(); err != nil {
		return nil, err
	}
	out := []DayException{}
	for _, e := range s.exc.list {
		if child == 0 || e.ChildID == 0 || e.ChildID == child {
			out = append(out, e)
		}
	}
	return out, nil
}

// AddException ajoute une exception.
func (s *Store) AddException(e DayException) (DayException, error) {
	a, err1 := time.Parse("2006-01-02", e.From)
	b, err2 := time.Parse("2006-01-02", e.To)
	if err1 != nil || err2 != nil || b.Before(a) || b.Sub(a) > maxExcRange*24*time.Hour ||
		(e.Kind != DayWeekend && e.Kind != DayFree) || len(e.Label) > 60 {
		return e, ErrBadException
	}
	s.exc.mu.Lock()
	defer s.exc.mu.Unlock()
	if err := s.loadExc(); err != nil {
		return e, err
	}
	if len(s.exc.list) >= maxExc {
		return e, ErrBadException
	}
	res, err := s.db.Exec(`INSERT INTO day_exceptions(child_id,day_from,day_to,kind,label) VALUES(?,?,?,?,?)`, e.ChildID, e.From, e.To, e.Kind, e.Label)
	if err != nil {
		return e, err
	}
	e.ID, _ = res.LastInsertId()
	s.exc.list = append(s.exc.list, e)
	sort.SliceStable(s.exc.list, func(i, j int) bool { return s.exc.list[i].From < s.exc.list[j].From })
	return e, nil
}

// DeleteException supprime une exception.
func (s *Store) DeleteException(id int64) error {
	s.exc.mu.Lock()
	defer s.exc.mu.Unlock()
	if _, err := s.db.Exec(`DELETE FROM day_exceptions WHERE id=?`, id); err != nil {
		return err
	}
	s.exc.loaded = false // relu au prochain accès
	return nil
}

// DayKind : le genre d'exception qui s'applique à cet enfant ce jour-là ("" = jour ordinaire). « free » l'emporte.
func (s *Store) DayKind(child int64, day string) string {
	s.exc.mu.Lock()
	defer s.exc.mu.Unlock()
	if s.loadExc() != nil {
		return ""
	}
	kind := ""
	for _, e := range s.exc.list {
		if (e.ChildID == 0 || e.ChildID == child) && day >= e.From && day <= e.To {
			if e.Kind == DayFree {
				return DayFree
			}
			kind = e.Kind
		}
	}
	return kind
}
