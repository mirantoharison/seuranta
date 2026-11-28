package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"sync"
)

// Petits réglages par enfant, en JSON (table child_cfg : un objet par enfant et par clé). Lus à chaque mesure :
// gardés en mémoire, réécrits à chaque changement. Évite une table et un cache par réglage (rappel de pause,
// alertes de seuil…) ; les réglages plus gros ou interrogés autrement ont leur propre table (focus, quota partagé).

type cfgCache struct {
	mu   sync.Mutex
	data map[string]string // « enfant|clé » → JSON ("" : absent)
}

func cfgKey(child int64, key string) string { return strconv.FormatInt(child, 10) + "|" + key }

// LoadCfg remplit `v` depuis le réglage `key` de l'enfant ; sans réglage enregistré, `v` est laissé tel quel
// (l'appelant y met ses valeurs par défaut avant l'appel).
func (s *Store) LoadCfg(child int64, key string, v any) error {
	s.cfg.mu.Lock()
	defer s.cfg.mu.Unlock()
	if s.cfg.data == nil {
		s.cfg.data = map[string]string{}
	}
	k := cfgKey(child, key)
	raw, ok := s.cfg.data[k]
	if !ok {
		err := s.db.QueryRow(`SELECT data FROM child_cfg WHERE child_id=? AND key=?`, child, key).Scan(&raw)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		s.cfg.data[k] = raw
	}
	if raw == "" {
		return nil
	}
	return json.Unmarshal([]byte(raw), v)
}

// SaveCfg enregistre le réglage `key` de l'enfant.
func (s *Store) SaveCfg(child int64, key string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	s.cfg.mu.Lock()
	defer s.cfg.mu.Unlock()
	if s.cfg.data == nil {
		s.cfg.data = map[string]string{}
	}
	if _, err := s.db.Exec(`INSERT INTO child_cfg(child_id,key,data) VALUES(?,?,?) ON CONFLICT(child_id,key) DO UPDATE SET data=excluded.data`, child, key, string(b)); err != nil {
		return err
	}
	s.cfg.data[cfgKey(child, key)] = string(b)
	return nil
}
