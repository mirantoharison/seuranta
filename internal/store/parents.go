package store

import (
	"errors"
	"time"
)

// Comptes parents supplémentaires et journal des modifications.
//
// Le premier code (créé à l'installation, réglage `pin_hash`) reste le parent « principal » : toujours administrateur,
// il ne peut pas être supprimé. Les autres comptes ont un nom, un code (haché, jamais relu) et un rôle :
//   - admin   : tout faire
//   - limited : lire, accorder / refuser des demandes, synchroniser — rien d'autre

const (
	RoleAdmin   = "admin"
	RoleLimited = "limited"
	maxParents  = 10
	auditKeep   = 90 * 24 * time.Hour
)

// ErrBadParent : nom, code ou rôle invalide.
var ErrBadParent = errors.New("compte parent invalide")

// Parent : un compte (le hash n'est jamais exposé).
type Parent struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Role string `json:"role"`
	Hash string `json:"-"`
}

// AuditEntry : une ligne du journal des modifications.
type AuditEntry struct {
	ID      int64  `json:"id"`
	Ts      int64  `json:"ts"`
	Actor   string `json:"actor"`
	ChildID int64  `json:"childId"`
	Action  string `json:"action"` // clé stable, traduite à l'affichage
}

// Parents : les comptes supplémentaires (hors parent principal).
func (s *Store) Parents() ([]Parent, error) {
	rows, err := s.db.Query(`SELECT id,name,role,pin_hash FROM parents ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Parent{}
	for rows.Next() {
		var p Parent
		if err := rows.Scan(&p.ID, &p.Name, &p.Role, &p.Hash); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// AddParent crée un compte ; `hash` est le code déjà haché par l'appelant.
func (s *Store) AddParent(name, role, hash string) (Parent, error) {
	if name == "" || len(name) > 40 || (role != RoleAdmin && role != RoleLimited) {
		return Parent{}, ErrBadParent
	}
	list, err := s.Parents()
	if err != nil {
		return Parent{}, err
	}
	if len(list) >= maxParents {
		return Parent{}, ErrBadParent
	}
	res, err := s.db.Exec(`INSERT INTO parents(name,role,pin_hash) VALUES(?,?,?)`, name, role, hash)
	if err != nil {
		return Parent{}, err
	}
	id, _ := res.LastInsertId()
	return Parent{ID: id, Name: name, Role: role}, nil
}

// DeleteParent supprime un compte.
func (s *Store) DeleteParent(id int64) error {
	_, err := s.db.Exec(`DELETE FROM parents WHERE id=?`, id)
	return err
}

// AddAudit note une modification ; les lignes de plus de 90 jours sont purgées au passage (au plus une fois par appel).
func (s *Store) AddAudit(actor string, child int64, action string) error {
	now := time.Now()
	if _, err := s.db.Exec(`INSERT INTO audit(ts,actor,child_id,action) VALUES(?,?,?,?)`, now.Unix(), actor, child, action); err != nil {
		return err
	}
	_, err := s.db.Exec(`DELETE FROM audit WHERE ts<?`, now.Add(-auditKeep).Unix())
	return err
}

// Audit : les `limit` dernières modifications, plus récentes d'abord ; child > 0 filtre sur un enfant.
func (s *Store) Audit(child int64, limit int) ([]AuditEntry, error) {
	q, args := `SELECT id,ts,actor,child_id,action FROM audit`, []any{}
	if child > 0 {
		q += ` WHERE child_id=?`
		args = append(args, child)
	}
	q += ` ORDER BY id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		if err := rows.Scan(&e.ID, &e.Ts, &e.Actor, &e.ChildID, &e.Action); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
