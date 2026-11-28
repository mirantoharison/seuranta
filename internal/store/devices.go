package store

import (
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

// Postes d'où l'enfant se connecte (un enfant peut avoir plusieurs PC). Inventaire déclaré par
// l'agent : identité du poste, pas de contenu. `Sig` est un extrait de hachage calculé côté agent
// (l'identifiant de machine Windows ne quitte jamais le PC). Petit volume : pas de cache mémoire,
// une lecture SQL par affichage de la fiche suffit.

// Device : un poste. FirstSeen / LastSeen en secondes Unix.
type Device struct {
	Sig       string `json:"sig"`
	Hostname  string `json:"hostname"`
	Username  string `json:"username"`
	OS        string `json:"os"`
	CPU       string `json:"cpu"`
	Cores     int    `json:"cores"`
	RAMMB     int    `json:"ramMb"`
	DiskGB    int    `json:"diskGb"`
	Maker     string `json:"maker"`
	Model     string `json:"model"`
	IP        string `json:"ip"`
	FirstSeen int64  `json:"firstSeen"`
	LastSeen  int64  `json:"lastSeen"`
}

const (
	maxDevices   = 20  // postes gardés par enfant (au-delà, le plus ancien est oublié)
	maxDeviceStr = 120 // longueur max d'un champ texte
)

// clip nettoie et borne un texte reçu (caractères de contrôle retirés, coupé proprement en runes).
func clip(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	if utf8.RuneCountInString(s) > maxDeviceStr {
		s = string([]rune(s)[:maxDeviceStr])
	}
	return s
}

func clampInt(v, lo, hi int) int { return min(max(v, lo), hi) }

// ErrBadDevice : signature absente ou hors format.
var ErrBadDevice = errors.New("poste invalide")

// SaveDevice crée ou met à jour un poste (clé : enfant + signature).
func (s *Store) SaveDevice(child int64, d Device) error {
	d.Sig = clip(d.Sig)
	if len(d.Sig) < 8 || len(d.Sig) > 64 {
		return ErrBadDevice
	}
	now := time.Now().Unix()
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if _, err := s.db.Exec(`INSERT INTO devices(child_id,sig,hostname,username,os,cpu,cores,ram_mb,disk_gb,maker,model,ip,first_seen,last_seen)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(child_id,sig) DO UPDATE SET hostname=excluded.hostname, username=excluded.username, os=excluded.os,
		  cpu=excluded.cpu, cores=excluded.cores, ram_mb=excluded.ram_mb, disk_gb=excluded.disk_gb, maker=excluded.maker,
		  model=excluded.model, ip=excluded.ip, last_seen=excluded.last_seen`,
		child, d.Sig, clip(d.Hostname), clip(d.Username), clip(d.OS), clip(d.CPU), clampInt(d.Cores, 0, 1024),
		clampInt(d.RAMMB, 0, 1<<24), clampInt(d.DiskGB, 0, 1<<20), clip(d.Maker), clip(d.Model), clip(d.IP), now, now); err != nil {
		return err
	}
	// Borne le nombre de postes par enfant : on oublie les plus anciens.
	_, err := s.db.Exec(`DELETE FROM devices WHERE child_id=? AND sig NOT IN
		(SELECT sig FROM devices WHERE child_id=? ORDER BY last_seen DESC LIMIT ?)`, child, child, maxDevices)
	return err
}

// Devices : les postes d'un enfant, le plus récemment vu d'abord.
func (s *Store) Devices(child int64) ([]Device, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	rows, err := s.db.Query(`SELECT sig,hostname,username,os,cpu,cores,ram_mb,disk_gb,maker,model,ip,first_seen,last_seen
		FROM devices WHERE child_id=? ORDER BY last_seen DESC`, child)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Device{}
	for rows.Next() {
		var d Device
		if err := rows.Scan(&d.Sig, &d.Hostname, &d.Username, &d.OS, &d.CPU, &d.Cores, &d.RAMMB, &d.DiskGB, &d.Maker, &d.Model, &d.IP, &d.FirstSeen, &d.LastSeen); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
