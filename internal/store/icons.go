package store

import (
	"bytes"
	"errors"
	"sync"
	"time"
)

// Icônes des applications (PNG), envoyées une seule fois par l'agent puis servies aux écrans.
//
// Pourquoi une table à part, clé = nom d'exe normalisé (sans chemin ni « .exe », comme la colonne
// usage.exe) : l'icône d'une appli ne dépend pas de l'enfant, et le même nom désigne la même appli
// sur tous les PC. Elles sont gardées en mémoire (quelques dizaines de Ko chacune au plus) pour
// que la lecture ne touche jamais le disque ; la base ne sert qu'à survivre à un redémarrage.

const (
	// MaxIconBytes : plafond d'une icône. Un PNG 48×48 fait ~2-6 Ko ; au-delà, c'est autre chose.
	MaxIconBytes = 24 << 10
	maxIconName  = 64
)

var pngMagic = []byte("\x89PNG\r\n\x1a\n")

// ErrBadIcon : nom ou contenu refusé (pas un PNG, trop gros, nom suspect).
var ErrBadIcon = errors.New("icône invalide")

type iconCache struct {
	mu     sync.RWMutex
	loaded bool
	byExe  map[string][]byte
}

// validIconName : même alphabet que les noms d'exe normalisés, sans séparateur de chemin.
func validIconName(name string) bool {
	if name == "" || len(name) > maxIconName {
		return false
	}
	for _, r := range name {
		if r < 0x20 || r == '/' || r == '\\' || r == 0x7f {
			return false
		}
	}
	return true
}

// loadIcons (verrou d'écriture tenu) lit toutes les icônes au premier accès.
func (s *Store) loadIcons() error {
	if s.icons.loaded {
		return nil
	}
	rows, err := s.db.Query(`SELECT exe,png FROM icons`)
	if err != nil {
		return err
	}
	defer rows.Close()
	m := map[string][]byte{}
	for rows.Next() {
		var exe string
		var png []byte
		if err := rows.Scan(&exe, &png); err != nil {
			return err
		}
		m[exe] = png
	}
	if err := rows.Err(); err != nil {
		return err
	}
	s.icons.byExe, s.icons.loaded = m, true
	return nil
}

// MissingIcons retourne, parmi `exes`, ceux dont on n'a pas encore l'icône.
func (s *Store) MissingIcons(exes []string) ([]string, error) {
	s.icons.mu.Lock()
	defer s.icons.mu.Unlock()
	if err := s.loadIcons(); err != nil {
		return nil, err
	}
	out := []string{}
	for _, e := range exes {
		if _, ok := s.icons.byExe[e]; !ok && validIconName(e) {
			out = append(out, e)
		}
	}
	return out, nil
}

// PutIcon enregistre l'icône d'une appli (PNG uniquement : ce que l'écran affichera dans un <img>).
func (s *Store) PutIcon(exe string, png []byte) error {
	if !validIconName(exe) || len(png) < len(pngMagic) || len(png) > MaxIconBytes || !bytes.HasPrefix(png, pngMagic) {
		return ErrBadIcon
	}
	s.icons.mu.Lock()
	defer s.icons.mu.Unlock()
	if err := s.loadIcons(); err != nil {
		return err
	}
	if _, err := s.db.Exec(`INSERT INTO icons(exe,png,updated_at) VALUES(?,?,?)
		ON CONFLICT(exe) DO UPDATE SET png=excluded.png, updated_at=excluded.updated_at`, exe, png, time.Now().Unix()); err != nil {
		return err
	}
	s.icons.byExe[exe] = png
	return nil
}

// Icons retourne les icônes demandées (celles qui existent).
func (s *Store) Icons(exes []string) (map[string][]byte, error) {
	s.icons.mu.Lock()
	defer s.icons.mu.Unlock()
	if err := s.loadIcons(); err != nil {
		return nil, err
	}
	out := make(map[string][]byte, len(exes))
	for _, e := range exes {
		if p, ok := s.icons.byExe[e]; ok {
			out[e] = p
		}
	}
	return out, nil
}
