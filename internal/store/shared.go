package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"sync"
)

// Quota partagé : un budget total pour un groupe de catégories (ex. « 2 h de loisirs » pour jeux + vidéo + réseaux
// sociaux) que l'enfant répartit comme il veut. Il s'ajoute aux quotas par catégorie : le plus strict gagne.
// Réglage JSON par enfant, lu à chaque calcul de quotas : gardé en mémoire.

// SharedBudget : Minutes par jour (semaine) ; WeekendMinutes pour le week-end (0 = les mêmes). Les temps accordés
// aux catégories du groupe s'ajoutent au budget.
type SharedBudget struct {
	Enabled        bool     `json:"enabled"`
	Categories     []string `json:"categories"`
	Minutes        int      `json:"minutes"`
	WeekendMinutes int      `json:"weekendMinutes"`
}

// ErrBadBudget : budget invalide.
var ErrBadBudget = errors.New("quota partagé invalide")

const maxBudgetMin = 24 * 60

type sharedCache struct {
	mu      sync.Mutex
	byChild map[int64]SharedBudget
}

func (b SharedBudget) normalize() (SharedBudget, error) {
	if b.Minutes < 0 || b.Minutes > maxBudgetMin || b.WeekendMinutes < 0 || b.WeekendMinutes > maxBudgetMin {
		return b, ErrBadBudget
	}
	seen := map[string]bool{}
	cats := []string{}
	for _, c := range b.Categories {
		if !validCategory(c) {
			return b, ErrBadBudget
		}
		if !seen[c] {
			seen[c] = true
			cats = append(cats, c)
		}
	}
	sort.Strings(cats)
	b.Categories = cats
	if b.Enabled && (len(cats) < 2 || b.Minutes == 0) {
		return b, ErrBadBudget // un « partage » demande au moins deux catégories et un temps
	}
	return b, nil
}

func (s *Store) loadShared(child int64) SharedBudget {
	if s.shared.byChild == nil {
		s.shared.byChild = map[int64]SharedBudget{}
	}
	if b, ok := s.shared.byChild[child]; ok {
		return b
	}
	b := SharedBudget{Categories: []string{}}
	var raw string
	if err := s.db.QueryRow(`SELECT data FROM shared_budget WHERE child_id=?`, child).Scan(&raw); err == nil {
		_ = json.Unmarshal([]byte(raw), &b)
	} else if !errors.Is(err, sql.ErrNoRows) {
		return b
	}
	s.shared.byChild[child] = b
	return b
}

// SharedBudget : le budget partagé d'un enfant.
func (s *Store) SharedBudget(child int64) SharedBudget {
	s.shared.mu.Lock()
	defer s.shared.mu.Unlock()
	b := s.loadShared(child)
	b.Categories = append([]string{}, b.Categories...)
	return b
}

// SetSharedBudget enregistre le budget partagé.
func (s *Store) SetSharedBudget(child int64, b SharedBudget) error {
	b, err := b.normalize()
	if err != nil {
		return err
	}
	raw, err := json.Marshal(b)
	if err != nil {
		return err
	}
	s.shared.mu.Lock()
	defer s.shared.mu.Unlock()
	if _, err := s.db.Exec(`INSERT INTO shared_budget(child_id,data) VALUES(?,?) ON CONFLICT(child_id) DO UPDATE SET data=excluded.data`, child, string(raw)); err != nil {
		return err
	}
	s.loadShared(child)
	s.shared.byChild[child] = b
	return nil
}
