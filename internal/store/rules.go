package store

import (
	"errors"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// Règles « quand la limite est atteinte », par enfant et par catégorie, et applications toujours autorisées.
//
// Lues à chaque mesure de l'agent (parfois chaque seconde en mode Live) : gardées en mémoire, invalidées à
// chaque modification. Une catégorie sans règle enregistrée suit DefaultRule (le comportement d'origine).

// RuleActions : ce qui peut se passer une fois la limite atteinte.
//   - close    : l'application est fermée (un navigateur est seulement réduit : on ne perd pas les devoirs)
//   - minimize : sa fenêtre est réduite
//   - lock     : la session Windows est verrouillée (PauseMin > 0 : pendant ce nombre de minutes)
//   - mute     : le son de l'application est coupé
//   - warn     : on prévient seulement, rien n'est fermé
var RuleActions = []string{"close", "minimize", "lock", "mute", "warn"}

const (
	MaxGraceMin  = 30
	MaxPauseMin  = 120
	MaxWarnSteps = 5
	MaxWarnMin   = 120
	maxExempt    = 100
)

// ErrBadRule : règle invalide.
var ErrBadRule = errors.New("règle invalide")

// LimitRule : une règle. GraceMin : délai entre la limite atteinte et l'action (l'enfant est prévenu tout de suite).
// Escalate : avant l'action, la fenêtre est d'abord réduite, une minute plus tôt. WarnAt : paliers d'avertissement
// (minutes restantes, décroissants). PauseMin : durée du verrouillage pour l'action « lock » (0 = un simple verrouillage).
type LimitRule struct {
	Category string `json:"category"`
	Action   string `json:"action"`
	GraceMin int    `json:"graceMin"`
	Escalate bool   `json:"escalate"`
	WarnAt   []int  `json:"warnAt"`
	PauseMin int    `json:"pauseMin"`
}

// DefaultRule : le comportement d'origine (fermer, sans délai, un avertissement à 5 min).
func DefaultRule(category string) LimitRule {
	return LimitRule{Category: category, Action: "close", WarnAt: []int{5}}
}

// NormalizeRule valide et nettoie une règle (paliers triés, sans doublon, bornés).
func NormalizeRule(r LimitRule) (LimitRule, error) {
	valid := false
	for _, a := range RuleActions {
		valid = valid || a == r.Action
	}
	if !valid || r.GraceMin < 0 || r.GraceMin > MaxGraceMin || r.PauseMin < 0 || r.PauseMin > MaxPauseMin || len(r.WarnAt) > MaxWarnSteps {
		return r, ErrBadRule
	}
	seen := map[int]bool{}
	steps := []int{}
	for _, m := range r.WarnAt {
		if m < 1 || m > MaxWarnMin {
			return r, ErrBadRule
		}
		if !seen[m] {
			seen[m] = true
			steps = append(steps, m)
		}
	}
	sort.Sort(sort.Reverse(sort.IntSlice(steps)))
	r.WarnAt = steps
	if r.Action != "lock" {
		r.PauseMin = 0 // sans objet hors verrouillage
	}
	return r, nil
}

type childRules struct {
	rules  map[string]LimitRule
	exempt map[string]bool
}

type rulesCache struct {
	mu      sync.Mutex
	byChild map[int64]*childRules
}

// loadRules (verrou tenu) lit les règles d'un enfant au premier accès.
func (s *Store) loadRules(child int64) (*childRules, error) {
	if s.rules.byChild == nil {
		s.rules.byChild = map[int64]*childRules{}
	}
	if cr, ok := s.rules.byChild[child]; ok {
		return cr, nil
	}
	cr := &childRules{rules: map[string]LimitRule{}, exempt: map[string]bool{}}
	rows, err := s.db.Query(`SELECT category,action,grace_min,escalate,warn_at,pause_min FROM limit_rules WHERE child_id=?`, child)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r LimitRule
		var warn string
		var esc int
		if err := rows.Scan(&r.Category, &r.Action, &r.GraceMin, &esc, &warn, &r.PauseMin); err != nil {
			rows.Close()
			return nil, err
		}
		r.Escalate = esc != 0
		r.WarnAt = []int{}
		for _, p := range strings.Split(warn, ",") {
			if n, err := strconv.Atoi(strings.TrimSpace(p)); err == nil {
				r.WarnAt = append(r.WarnAt, n)
			}
		}
		cr.rules[r.Category] = r
	}
	rows.Close()
	ex, err := s.db.Query(`SELECT exe FROM exempt_apps WHERE child_id=?`, child)
	if err != nil {
		return nil, err
	}
	defer ex.Close()
	for ex.Next() {
		var e string
		if err := ex.Scan(&e); err != nil {
			return nil, err
		}
		cr.exempt[e] = true
	}
	s.rules.byChild[child] = cr
	return cr, ex.Err()
}

// Rules : les règles enregistrées (les catégories sans règle sont absentes : voir DefaultRule).
func (s *Store) Rules(child int64) (map[string]LimitRule, error) {
	s.rules.mu.Lock()
	defer s.rules.mu.Unlock()
	cr, err := s.loadRules(child)
	if err != nil {
		return nil, err
	}
	out := make(map[string]LimitRule, len(cr.rules))
	for k, v := range cr.rules {
		out[k] = v
	}
	return out, nil
}

// Exempt : les applications (noms d'exe normalisés) qui ne sont jamais fermées, triées.
func (s *Store) Exempt(child int64) ([]string, error) {
	s.rules.mu.Lock()
	defer s.rules.mu.Unlock()
	cr, err := s.loadRules(child)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(cr.exempt))
	for e := range cr.exempt {
		out = append(out, e)
	}
	sort.Strings(out)
	return out, nil
}

// IsExempt : lecture rapide (chaque mesure).
func (s *Store) IsExempt(child int64, exe string) bool {
	s.rules.mu.Lock()
	defer s.rules.mu.Unlock()
	cr, err := s.loadRules(child)
	return err == nil && cr.exempt[exe]
}

// SaveRules remplace les règles ET la liste d'applications exemptées d'un enfant, en une seule transaction.
func (s *Store) SaveRules(child int64, rules []LimitRule, exempt []string) error {
	clean := make([]LimitRule, 0, len(rules))
	for _, r := range rules {
		n, err := NormalizeRule(r)
		if err != nil || !validCategory(n.Category) {
			return ErrBadRule
		}
		clean = append(clean, n)
	}
	apps := map[string]bool{}
	for _, e := range exempt {
		e = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(e), ".exe"))
		if !validIconName(e) {
			return ErrBadRule
		}
		apps[e] = true
	}
	if len(apps) > maxExempt {
		return ErrBadRule
	}
	s.rules.mu.Lock()
	defer s.rules.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM limit_rules WHERE child_id=?`, child); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM exempt_apps WHERE child_id=?`, child); err != nil {
		return err
	}
	cr := &childRules{rules: map[string]LimitRule{}, exempt: apps}
	for _, r := range clean {
		warn := make([]string, len(r.WarnAt))
		for i, m := range r.WarnAt {
			warn[i] = strconv.Itoa(m)
		}
		esc := 0
		if r.Escalate {
			esc = 1
		}
		if _, err := tx.Exec(`INSERT INTO limit_rules(child_id,category,action,grace_min,escalate,warn_at,pause_min) VALUES(?,?,?,?,?,?,?)`,
			child, r.Category, r.Action, r.GraceMin, esc, strings.Join(warn, ","), r.PauseMin); err != nil {
			return err
		}
		cr.rules[r.Category] = r
	}
	for e := range apps {
		if _, err := tx.Exec(`INSERT INTO exempt_apps(child_id,exe) VALUES(?,?)`, child, e); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if s.rules.byChild == nil {
		s.rules.byChild = map[int64]*childRules{}
	}
	s.rules.byChild[child] = cr
	return nil
}

// validCategory : catégories connues (mêmes que le classement ; « system » n'a pas de limite).
func validCategory(c string) bool {
	switch c {
	case "games", "social", "video", "web", "school", "other":
		return true
	}
	return false
}
