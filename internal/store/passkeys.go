package store

import (
	"database/sql"
	"errors"
)

// Passkey : un identifiant WebAuthn d'un enfant. Data = JSON de la credential (clé publique, compteur…),
// opaque pour le store : seule la couche API sait le lire (cf. api/pairing.go).
type Passkey struct {
	ChildID int64
	RPID    string
	Data    string
}

// AddPasskey enregistre un passkey. CredID est l'identifiant brut fourni par l'authentificateur (unique).
func (s *Store) AddPasskey(child int64, rpID string, credID []byte, data string) error {
	_, err := s.db.Exec(`INSERT INTO passkeys(child_id,rp_id,cred_id,data) VALUES(?,?,?,?)`, child, rpID, credID, data)
	return err
}

// UpdatePasskey met à jour la credential après une connexion (le compteur de signatures change à chaque usage).
func (s *Store) UpdatePasskey(credID []byte, data string) error {
	_, err := s.db.Exec(`UPDATE passkeys SET data=? WHERE cred_id=?`, data, credID)
	return err
}

// PasskeyByCred retrouve le passkey (et donc l'enfant) à partir de l'identifiant fourni à la connexion.
func (s *Store) PasskeyByCred(credID []byte) (Passkey, error) {
	var p Passkey
	err := s.db.QueryRow(`SELECT child_id,rp_id,data FROM passkeys WHERE cred_id=?`, credID).Scan(&p.ChildID, &p.RPID, &p.Data)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// PasskeysFor liste les passkeys d'un enfant pour un RP ID donné (un passkey n'est valable que pour le sien).
func (s *Store) PasskeysFor(child int64, rpID string) ([]Passkey, error) {
	rows, err := s.db.Query(`SELECT child_id,rp_id,data FROM passkeys WHERE child_id=? AND rp_id=?`, child, rpID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Passkey
	for rows.Next() {
		var p Passkey
		if err := rows.Scan(&p.ChildID, &p.RPID, &p.Data); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// CountPasskeys : nombre de passkeys d'un enfant, tous RP ID confondus.
func (s *Store) CountPasskeys(child int64) (int, error) {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM passkeys WHERE child_id=?`, child).Scan(&n)
	return n, err
}

// DeletePasskeys révoque tous les passkeys d'un enfant (appareil perdu, doute sur un accès).
func (s *Store) DeletePasskeys(child int64) error {
	_, err := s.db.Exec(`DELETE FROM passkeys WHERE child_id=?`, child)
	return err
}

// ---- Authentificateur (TOTP) ----
// Lu et écrit directement en base : opérations rares (configuration, connexion d'un appareil), hors du cache.

// TOTP retourne le secret (base32), s'il est activé, et le dernier pas accepté.
func (s *Store) TOTP(child int64) (secret string, enabled bool, lastStep int64, err error) {
	var en int
	err = s.db.QueryRow(`SELECT totp_secret,totp_enabled,totp_step FROM children WHERE id=?`, child).Scan(&secret, &en, &lastStep)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return secret, en == 1, lastStep, err
}

// SetTOTPPending enregistre un secret NON activé : il ne sert à rien tant que EnableTOTP n'a pas été appelé.
func (s *Store) SetTOTPPending(child int64, secret string) error {
	_, err := s.db.Exec(`UPDATE children SET totp_secret=?, totp_enabled=0, totp_step=0 WHERE id=?`, secret, child)
	return err
}

// EnableTOTP active l'authentificateur ; step = pas du code de confirmation (déjà consommé).
func (s *Store) EnableTOTP(child, step int64) error {
	_, err := s.db.Exec(`UPDATE children SET totp_enabled=1, totp_step=? WHERE id=? AND totp_secret<>''`, step, child)
	return err
}

// TouchTOTPStep mémorise le pas utilisé : un code ne sert qu'une fois.
func (s *Store) TouchTOTPStep(child, step int64) error {
	_, err := s.db.Exec(`UPDATE children SET totp_step=? WHERE id=?`, step, child)
	return err
}

func (s *Store) DisableTOTP(child int64) error {
	_, err := s.db.Exec(`UPDATE children SET totp_secret='', totp_enabled=0, totp_step=0 WHERE id=?`, child)
	return err
}
