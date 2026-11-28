package api

// Authentificateur (TOTP, RFC 6238) : le code à 6 chiffres que produit Google Authenticator, Microsoft
// Authenticator, Aegis, etc. Un secret par enfant, enregistré UNE fois par le parent (QR code), puis l'appareil
// de l'enfant se connecte avec « prénom + code du moment ». Bibliothèque standard seulement.

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"seuranta/internal/store"
)

const (
	totpPeriod = 30 // secondes par code
	totpIssuer = "Seuranta"
)

var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

func newTOTPSecret() (string, error) {
	b := make([]byte, 20) // 160 bits : la taille recommandée pour HMAC-SHA1
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return b32.EncodeToString(b), nil
}

func totpAt(secret []byte, step int64) string {
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(step))
	mac := hmac.New(sha1.New, secret)
	mac.Write(msg[:])
	sum := mac.Sum(nil)
	off := sum[len(sum)-1] & 0x0f
	v := (binary.BigEndian.Uint32(sum[off:off+4]) & 0x7fffffff) % 1_000_000
	return fmt.Sprintf("%06d", v)
}

// verifyTOTP vérifie un code avec une tolérance d'un pas de chaque côté (horloges du téléphone et du serveur
// jamais parfaitement alignées). IMPORTANT : un pas déjà utilisé (≤ lastStep) est refusé — sans cela un code
// espionné se rejouerait pendant plus d'une minute.
func verifyTOTP(secretB32, code string, now time.Time, lastStep int64) (int64, bool) {
	secret, err := b32.DecodeString(strings.ToUpper(strings.ReplaceAll(secretB32, " ", "")))
	if err != nil || len(code) != 6 {
		return 0, false
	}
	cur := now.Unix() / totpPeriod
	for d := int64(-1); d <= 1; d++ {
		step := cur + d
		if step <= lastStep {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(totpAt(secret, step)), []byte(code)) == 1 {
			return step, true
		}
	}
	return 0, false
}

func totpURI(child store.Child, secret string) string {
	label := url.PathEscape(totpIssuer + ":" + child.Name)
	q := url.Values{"secret": {secret}, "issuer": {totpIssuer}, "algorithm": {"SHA1"}, "digits": {"6"}, "period": {"30"}}
	return "otpauth://totp/" + label + "?" + q.Encode()
}

// totpSetup (parent) : génère un secret en attente. Il ne protège rien tant que le parent n'a pas confirmé
// avec un premier code (preuve que l'application l'a bien enregistré).
func (s *Server) totpSetup(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	c, err := s.st.Child(id)
	if err != nil {
		fail(w, 404, "enfant introuvable")
		return
	}
	if _, enabled, _, err := s.st.TOTP(id); err == nil && enabled {
		fail(w, 409, "authentificateur déjà configuré : réinitialise-le d'abord")
		return
	}
	secret, err := newTOTPSecret()
	if err != nil || s.st.SetTOTPPending(id, secret) != nil {
		fail(w, 500, "impossible de générer le secret")
		return
	}
	writeJSON(w, 200, map[string]string{"secret": secret, "uri": totpURI(c, secret)})
}

func (s *Server) totpConfirm(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var b struct {
		Code string `json:"code"`
	}
	if !ok || readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	secret, enabled, _, err := s.st.TOTP(id)
	if err != nil || secret == "" || enabled {
		fail(w, 409, "aucune configuration en attente")
		return
	}
	step, good := verifyTOTP(secret, strings.TrimSpace(b.Code), time.Now(), 0)
	if !good {
		fail(w, 400, "code incorrect : vérifie l'heure du téléphone et réessaie")
		return
	}
	if err := s.st.EnableTOTP(id, step); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) totpReset(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	if err := s.st.DisableTOTP(id); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// pairTOTP : connexion d'un appareil avec « prénom + code de l'authentificateur ».
func (s *Server) pairTOTP(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	if s.pairBlocked(ip) {
		fail(w, 429, "trop d'essais : réessaie dans une minute")
		return
	}
	var b struct {
		Name string `json:"name"`
		Code string `json:"code"`
	}
	if readJSON(r, &b) != nil {
		fail(w, 400, "requête invalide")
		return
	}
	kids, err := s.st.ListChildren()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	name, code := strings.TrimSpace(b.Name), strings.TrimSpace(b.Code)
	for _, c := range kids {
		if !strings.EqualFold(c.Name, name) {
			continue
		}
		secret, enabled, last, err := s.st.TOTP(c.ID)
		if err != nil || !enabled {
			continue
		}
		if step, ok := verifyTOTP(secret, code, time.Now(), last); ok {
			if s.st.TouchTOTPStep(c.ID, step) != nil {
				fail(w, 500, "erreur interne")
				return
			}
			s.pairOK(ip)
			writeJSON(w, 200, map[string]string{"token": c.Token, "name": c.Name})
			return
		}
	}
	// Message volontairement identique que le prénom soit inconnu, sans authentificateur ou le code faux.
	s.pairFailed(ip)
	fail(w, 401, "prénom ou code incorrect")
}

// authState : état de configuration des trois modes de connexion d'un enfant.
type authState struct {
	Code     bool `json:"code"`     // le code d'appareil permanent existe toujours
	TOTP     bool `json:"totp"`     // authentificateur configuré ET confirmé
	Passkeys int  `json:"passkeys"` // nombre de passkeys enregistrés
}

func (s *Server) authState(childID int64) (authState, error) {
	_, enabled, _, err := s.st.TOTP(childID)
	if err != nil {
		return authState{}, err
	}
	n, err := s.st.CountPasskeys(childID)
	return authState{Code: true, TOTP: enabled, Passkeys: n}, err
}

func (s *Server) childAuth(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	st, err := s.authState(id)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, st)
}

func (s *Server) meAuth(w http.ResponseWriter, r *http.Request, c store.Child) {
	st, err := s.authState(c.ID)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, st)
}

func (s *Server) passkeysRevoke(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	if err := s.st.DeletePasskeys(id); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
