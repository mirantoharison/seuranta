package store

import (
	"errors"
	"strings"
	"sync"
)

// Reclassement manuel : le parent range une application dans une autre catégorie que celle devinée par le serveur
// (ex. « javaw » = Jeux, mais « code » = Scolaire). Lu à CHAQUE mesure : gardé en mémoire, réécrit à chaque changement.
//
// IMPORTANT : ne vaut que pour les mesures FUTURES. Les secondes déjà comptées restent dans leur catégorie d'origine,
// sinon un reclassement réécrirait l'historique et les quotas d'hier.

const maxAppCats = 200

// ErrBadAppCat : application ou catégorie invalide.
var ErrBadAppCat = errors.New("reclassement invalide")

type appCatCache struct {
	mu      sync.Mutex
	byChild map[int64]map[string]string
}

// loadAppCats (verrou tenu) lit les reclassements d'un enfant au premier accès.
func (s *Store) loadAppCats(child int64) (map[string]string, error) {
	m := s.appcats.byChild
	if m == nil {
		m = map[int64]map[string]string{}
		s.appcats.byChild = m
	}
	if out, ok := m[child]; ok {
		return out, nil
	}
	rows, err := s.db.Query(`SELECT exe,category FROM app_categories WHERE child_id=?`, child)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var e, c string
		if err := rows.Scan(&e, &c); err != nil {
			return nil, err
		}
		out[e] = c
	}
	m[child] = out
	return out, rows.Err()
}

// AppCategories : les reclassements d'un enfant (nom d'exe normalisé → catégorie).
func (s *Store) AppCategories(child int64) (map[string]string, error) {
	s.appcats.mu.Lock()
	defer s.appcats.mu.Unlock()
	cur, err := s.loadAppCats(child)
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(cur))
	for k, v := range cur {
		out[k] = v
	}
	return out, nil
}

// AppCategory : lecture rapide (chaque mesure). ok=false : pas de reclassement.
func (s *Store) AppCategory(child int64, exe string) (string, bool) {
	s.appcats.mu.Lock()
	defer s.appcats.mu.Unlock()
	cur, err := s.loadAppCats(child)
	if err != nil {
		return "", false
	}
	c, ok := cur[exe]
	return c, ok
}

// SetAppCategory reclasse une application ; category == "" supprime le reclassement (retour au classement automatique).
func (s *Store) SetAppCategory(child int64, exe, category string) error {
	exe = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(exe), ".exe"))
	if !validIconName(exe) || (category != "" && !validCategory(category)) {
		return ErrBadAppCat
	}
	s.appcats.mu.Lock()
	defer s.appcats.mu.Unlock()
	cur, err := s.loadAppCats(child)
	if err != nil {
		return err
	}
	if category == "" {
		if _, err := s.db.Exec(`DELETE FROM app_categories WHERE child_id=? AND exe=?`, child, exe); err != nil {
			return err
		}
		delete(cur, exe)
		return nil
	}
	if _, had := cur[exe]; !had && len(cur) >= maxAppCats {
		return ErrBadAppCat
	}
	if _, err := s.db.Exec(`INSERT INTO app_categories(child_id,exe,category) VALUES(?,?,?)
		ON CONFLICT(child_id,exe) DO UPDATE SET category=excluded.category`, child, exe, category); err != nil {
		return err
	}
	cur[exe] = category
	return nil
}
