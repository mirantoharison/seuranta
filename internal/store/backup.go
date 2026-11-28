package store

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const backupPrefix = "seuranta-"
const backupSuffix = ".db"

// Backup écrit une copie cohérente de la base dans dir (seuranta-AAAA-MM-JJ.db) et ne garde que les `keep` plus récentes.
// IMPORTANT : `VACUUM INTO` est sûr à chaud (lecture transactionnelle) ; copier le fichier .db pendant que le serveur
// écrit pourrait donner une copie incohérente (journal WAL non fusionné). Une sauvegarde du jour déjà présente est remplacée.
func (s *Store) Backup(dir string, keep int) (string, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	dst := filepath.Join(dir, backupPrefix+time.Now().Format("2006-01-02")+backupSuffix)
	tmp := dst + ".tmp"
	_ = os.Remove(tmp)
	// VACUUM INTO n'accepte pas de paramètre lié : on double les apostrophes du chemin.
	if _, err := s.db.Exec("VACUUM INTO '" + strings.ReplaceAll(tmp, "'", "''") + "'"); err != nil {
		_ = os.Remove(tmp)
		return "", err
	}
	_ = os.Remove(dst)
	if err := os.Rename(tmp, dst); err != nil {
		return "", err
	}
	return dst, pruneBackups(dir, keep)
}

// LastBackup donne la date de la sauvegarde la plus récente de dir (zéro si aucune).
func LastBackup(dir string) time.Time {
	names := listBackups(dir)
	if len(names) == 0 {
		return time.Time{}
	}
	fi, err := os.Stat(filepath.Join(dir, names[len(names)-1]))
	if err != nil {
		return time.Time{}
	}
	return fi.ModTime()
}

func listBackups(dir string) []string {
	ents, _ := os.ReadDir(dir)
	var names []string
	for _, e := range ents {
		n := e.Name()
		if !e.IsDir() && strings.HasPrefix(n, backupPrefix) && strings.HasSuffix(n, backupSuffix) {
			names = append(names, n)
		}
	}
	sort.Strings(names) // la date ISO dans le nom : l'ordre alphabétique est l'ordre chronologique
	return names
}

func pruneBackups(dir string, keep int) error {
	if keep < 1 {
		return fmt.Errorf("keep doit être ≥ 1")
	}
	names := listBackups(dir)
	for len(names) > keep {
		if err := os.Remove(filepath.Join(dir, names[0])); err != nil {
			return err
		}
		names = names[1:]
	}
	return nil
}
