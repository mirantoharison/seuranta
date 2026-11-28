package store

import (
	"errors"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Chemins des applications (poste de l'enfant) : de quoi les relancer depuis l'écran enfant.
//
// Pourquoi côté serveur : seul l'agent voit le chemin complet d'un exécutable (la mesure ne garde que son nom).
// Il le déclare une fois ; l'écran enfant, qui tourne sur ce même PC, le relit et demande à l'app de lancer
// l'exécutable. Le serveur ne lance jamais rien : il ne fait que mémoriser.
// IMPORTANT : un chemin n'est accepté que s'il ressemble à un exécutable Windows absolu — l'app refusera de toute
// façon de lancer le reste (cf. src-tauri), mais mieux vaut ne même pas le stocker.

// ErrBadAppPath : nom ou chemin refusé.
var ErrBadAppPath = errors.New("chemin d'application invalide")

const maxAppPath = 400

// validAppPath : « C:\\…\\appli.exe », sans « .. » ni caractère de contrôle.
func validAppPath(p string) bool {
	if len(p) < 7 || len(p) > maxAppPath || !strings.HasSuffix(strings.ToLower(p), ".exe") {
		return false
	}
	if c := p[0] | 0x20; c < 'a' || c > 'z' || p[1] != ':' || p[2] != '\\' {
		return false
	}
	for _, r := range p {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return !strings.Contains(p, `\..\`) && !strings.HasSuffix(p, `\..`)
}

// SaveAppPaths enregistre (ou met à jour) les chemins d'applications d'un enfant. Une entrée invalide est ignorée.
func (s *Store) SaveAppPaths(child int64, paths map[string]string) (saved int, err error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	for exe, p := range paths {
		if !validIconName(exe) || !validAppPath(p) {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO app_paths(child_id,exe,path,updated_at) VALUES(?,?,?,?)
			ON CONFLICT(child_id,exe) DO UPDATE SET path=excluded.path, updated_at=excluded.updated_at`, child, exe, p, now); err != nil {
			return 0, err
		}
		saved++
	}
	return saved, tx.Commit()
}

// AppPaths retourne les chemins connus pour les applis demandées (celles sans chemin sont absentes).
func (s *Store) AppPaths(child int64, exes []string) (map[string]string, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	out := map[string]string{}
	for _, e := range exes {
		var p string
		err := s.db.QueryRow(`SELECT path FROM app_paths WHERE child_id=? AND exe=?`, child, e).Scan(&p)
		if err == nil {
			out[e] = p
		}
	}
	return out, nil
}

// KnownApp : une application connue pour un enfant. File = nom de fichier AVEC extension (« vlc.exe »), tiré du chemin
// déclaré par l'agent ; à défaut, le nom normalisé + « .exe » (la mesure ne garde que le nom sans extension).
type KnownApp struct {
	Exe  string `json:"exe"`
	File string `json:"file"`
	Path string `json:"path,omitempty"`
}

// KnownApps : les applications vues par l'agent (chemins déclarés) et celles qui ont servi ces `days` derniers jours.
func (s *Store) KnownApps(child int64, days int) ([]KnownApp, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	byExe := map[string]*KnownApp{}
	rows, err := s.db.Query(`SELECT exe,path FROM app_paths WHERE child_id=?`, child)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var e, p string
		if err := rows.Scan(&e, &p); err != nil {
			rows.Close()
			return nil, err
		}
		file := p
		if i := strings.LastIndexByte(p, 0x5c); i >= 0 { // 0x5c = antislash
			file = p[i+1:]
		}
		byExe[e] = &KnownApp{Exe: e, File: file, Path: p}
	}
	rows.Close()
	used, err := s.db.Query(`SELECT DISTINCT exe FROM usage WHERE child_id=? AND day >= date('now','localtime',?)`, child, "-"+itoaDays(days)+" day")
	if err != nil {
		return nil, err
	}
	defer used.Close()
	for used.Next() {
		var e string
		if err := used.Scan(&e); err != nil {
			return nil, err
		}
		if _, ok := byExe[e]; !ok {
			byExe[e] = &KnownApp{Exe: e, File: e + ".exe"}
		}
	}
	out := make([]KnownApp, 0, len(byExe))
	for _, a := range byExe {
		out = append(out, *a)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].File) < strings.ToLower(out[j].File) })
	return out, used.Err()
}

func itoaDays(n int) string { return strconv.Itoa(n) }
