package store

import (
	"database/sql"
	"time"
)

// maxEvents : événements gardés en mémoire par enfant (le journal de l'Aperçu n'en montre pas plus).
const maxEvents = 200

// Event : une ligne du journal d'activité. Kind : app | folder | warn | block | lock | request | granted | denied.
// Detail dépend du genre : exécutable (app), nom de dossier (folder), minutes restantes (warn) ou minutes demandées (request…).
type Event struct {
	Ts       int64  `json:"ts"`
	Kind     string `json:"kind"`
	Category string `json:"category,omitempty"`
	Detail   string `json:"detail,omitempty"`
}

type execer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

func insertEvent(ex execer, child int64, kind, category, detail string) (Event, error) {
	ev := Event{Ts: time.Now().Unix(), Kind: kind, Category: category, Detail: detail}
	_, err := ex.Exec(`INSERT INTO events(child_id,ts,kind,category,detail) VALUES(?,?,?,?,?)`, child, ev.Ts, kind, category, detail)
	return ev, err
}

// pushEvent (verrou tenu) répercute un événement déjà écrit en base. Si la liste de l'enfant n'est pas
// encore en mémoire, elle sera relue depuis SQLite (qui le contient déjà) au premier accès.
func (s *Store) pushEvent(child int64, ev Event) {
	list, ok := s.c.events[child]
	if !ok {
		return
	}
	list = append([]Event{ev}, list...)
	if len(list) > maxEvents {
		list = list[:maxEvents]
	}
	s.c.events[child] = list
}

// AddEvent écrit un événement (base + cache sous le même verrou).
func (s *Store) AddEvent(child int64, kind, category, detail string) error {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	ev, err := insertEvent(s.db, child, kind, category, detail)
	if err != nil {
		return err
	}
	s.pushEvent(child, ev)
	if s.onEvent != nil {
		go s.onEvent(child, ev)
	}
	return nil
}

// Events : les n derniers événements d'un enfant, du plus récent au plus ancien.
func (s *Store) Events(child int64, n int) ([]Event, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	list, ok := s.c.events[child]
	if !ok {
		rows, err := s.db.Query(`SELECT ts,kind,category,detail FROM events WHERE child_id=? ORDER BY id DESC LIMIT ?`, child, maxEvents)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		list = []Event{}
		for rows.Next() {
			var e Event
			if err := rows.Scan(&e.Ts, &e.Kind, &e.Category, &e.Detail); err != nil {
				return nil, err
			}
			list = append(list, e)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		s.c.events[child] = list
	}
	if n > len(list) {
		n = len(list)
	}
	return append([]Event{}, list[:n]...), nil
}

// HoursByDay : secondes décomptées par heure locale (0-23) pour un jour.
func (s *Store) HoursByDay(child int64, day string) ([24]int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	d, err := s.loadDay(child, day)
	if err != nil {
		return [24]int{}, err
	}
	return d.hours, nil
}

// CategoriesByDay : usage par catégorie (hors « system ») pour chaque jour de [from, to]. Un jour sans usage est absent.
func (s *Store) CategoriesByDay(child int64, from, to string) (map[string]map[string]int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	start, err := time.Parse("2006-01-02", from)
	if err != nil {
		return nil, err
	}
	end, err := time.Parse("2006-01-02", to)
	if err != nil {
		return nil, err
	}
	out := map[string]map[string]int{}
	for d := start; !d.After(end); d = d.AddDate(0, 0, 1) {
		day := d.Format("2006-01-02")
		u, err := s.loadDay(child, day)
		if err != nil {
			return nil, err
		}
		m := map[string]int{}
		for cat, n := range u.byCat {
			if cat != "system" && n > 0 {
				m[cat] = n
			}
		}
		if len(m) > 0 {
			out[day] = m
		}
	}
	return out, nil
}
