package store

import (
	"strconv"
	"strings"
	"unicode/utf8"
)

// Titres vus par application : ce qui était affiché dans la fenêtre au premier plan (nom du fichier d'un lecteur
// multimédia, du document d'un traitement de texte, titre d'une page…), avec le temps passé dessus.
//
// IMPORTANT : c'est une collecte de plus que « quelle appli, combien de temps ». Elle est visible de l'enfant comme
// de ses parents (mêmes écrans), bornée dans le temps (RetentionTitleDays) et dans la taille (MaxTitle). Seul le titre
// de la fenêtre est gardé : ni contenu, ni chemin, ni capture.

const (
	// MaxTitle : longueur maximale d'un titre gardé (au-delà : tronqué).
	MaxTitle = 120
	// RetentionTitleDays : durée de conservation des titres (l'usage par appli, lui, est gardé plus longtemps).
	RetentionTitleDays = 30
)

// CleanTitle nettoie un titre de fenêtre : espaces, caractères de contrôle, longueur. "" = rien à garder.
func CleanTitle(t string) string {
	t = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, t))
	t = strings.Join(strings.Fields(t), " ")
	if utf8.RuneCountInString(t) > MaxTitle {
		t = string([]rune(t)[:MaxTitle])
	}
	return t
}

// TitleUsage : un titre et le temps passé dessus.
type TitleUsage struct {
	Title   string `json:"title"`
	Seconds int    `json:"seconds"`
}

// pruneTitles (verrou tenu) supprime les titres plus anciens que la durée de conservation.
func (s *Store) pruneTitles() {
	_, _ = s.db.Exec(`DELETE FROM usage_titles WHERE day < date('now','localtime',?)`, "-"+strconv.Itoa(RetentionTitleDays)+" day")
}

// AppTitles : les `limit` titres les plus RÉCENTS vus dans une appli ce jour-là (le plus récent d'abord).
func (s *Store) AppTitles(child int64, day, exe string, limit int) ([]TitleUsage, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	rows, err := s.db.Query(`SELECT title,seconds FROM usage_titles WHERE child_id=? AND day=? AND exe=?
		ORDER BY last_at DESC, seconds DESC LIMIT ?`, child, day, exe, max(limit, 1))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TitleUsage{}
	for rows.Next() {
		var t TitleUsage
		if err := rows.Scan(&t.Title, &t.Seconds); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}
