package api

// Connexion d'un appareil enfant : trois façons d'obtenir le jeton de l'appareil.
//   - code : le jeton permanent, copié depuis l'espace parent (inchangé) ;
//   - authentificateur (TOTP) : prénom + code à 6 chiffres d'une appli type Google Authenticator (cf. totp.go) ;
//   - passkey (WebAuthn) : créé une fois sur l'appareil, il permet ensuite de se reconnecter sans rien saisir.
// Dans les trois cas le résultat est le même jeton d'appareil : agent et vue enfant n'ont rien à savoir de la méthode.

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"seuranta/internal/store"
)

const (
	// Un code à 6 chiffres n'a que 10^6 valeurs : sans limite d'essais il se devinerait. 5 échecs → blocage d'une minute par adresse.
	maxPairFails   = 5
	pairLockout    = time.Minute
	ceremonyTTL    = 5 * time.Minute
	rpDisplayName  = "Seuranta"
	userHandlePref = "kid:"
)

type failCount struct {
	n     int
	until time.Time
}

// ceremony : état d'une cérémonie WebAuthn en cours (entre « begin » et « finish »).
type ceremony struct {
	sd    webauthn.SessionData
	child int64
	exp   time.Time
}

// ---------- limiteur d'essais ----------

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// pairBlocked : vrai si cette adresse est en période de blocage.
func (s *Server) pairBlocked(ip string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	fc := s.pairFails[ip]
	return fc != nil && time.Now().Before(fc.until)
}

func (s *Server) pairFailed(ip string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	fc := s.pairFails[ip]
	if fc == nil || (!fc.until.IsZero() && time.Now().After(fc.until)) {
		fc = &failCount{}
		s.pairFails[ip] = fc
	}
	if fc.n++; fc.n >= maxPairFails {
		fc.until = time.Now().Add(pairLockout)
	}
}

func (s *Server) pairOK(ip string) {
	s.mu.Lock()
	delete(s.pairFails, ip)
	s.mu.Unlock()
}

// ---------- passkeys ----------

// kidUser adapte un enfant à l'interface webauthn.User.
type kidUser struct {
	child store.Child
	creds []webauthn.Credential
}

func (u kidUser) WebAuthnID() []byte {
	return []byte(userHandlePref + strconv.FormatInt(u.child.ID, 10))
}
func (u kidUser) WebAuthnName() string                       { return u.child.Name }
func (u kidUser) WebAuthnDisplayName() string                { return u.child.Name }
func (u kidUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

// relyingParty construit la configuration WebAuthn à partir de l'origine de la page qui appelle.
// IMPORTANT : l'app est servie depuis une origine qui dépend du mode (tauri.localhost en production,
// localhost:1420 en dev) et le serveur ne la connaît pas d'avance. Un passkey étant lié par l'authentificateur
// à son RP ID, une origine inattendue ne peut de toute façon utiliser aucun passkey qu'elle n'a pas créé.
func relyingParty(r *http.Request) (*webauthn.WebAuthn, string, error) {
	origin := r.Header.Get("Origin")
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" {
		return nil, "", fmt.Errorf("origine de la page introuvable")
	}
	wa, err := webauthn.New(&webauthn.Config{RPID: u.Hostname(), RPDisplayName: rpDisplayName, RPOrigins: []string{origin}})
	return wa, u.Hostname(), err
}

func (s *Server) loadKidUser(child store.Child, rpID string) (kidUser, error) {
	pks, err := s.st.PasskeysFor(child.ID, rpID)
	if err != nil {
		return kidUser{}, err
	}
	u := kidUser{child: child}
	for _, p := range pks {
		var cr webauthn.Credential
		if err := unmarshalJSON(p.Data, &cr); err == nil {
			u.creds = append(u.creds, cr)
		}
	}
	return u, nil
}

func (s *Server) putCeremony(c ceremony) string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	sid := hex.EncodeToString(b)
	c.exp = time.Now().Add(ceremonyTTL)
	s.mu.Lock()
	for k, v := range s.ceremonies {
		if time.Now().After(v.exp) {
			delete(s.ceremonies, k)
		}
	}
	s.ceremonies[sid] = c
	s.mu.Unlock()
	return sid
}

// takeCeremony retire la cérémonie : elle ne sert qu'une fois (pas de rejeu).
func (s *Server) takeCeremony(sid string) (ceremony, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.ceremonies[sid]
	delete(s.ceremonies, sid)
	return c, ok && time.Now().Before(c.exp)
}

// passkeyInfo (appareil) : combien de passkeys cet enfant a-t-il ?
func (s *Server) passkeyInfo(w http.ResponseWriter, r *http.Request, c store.Child) {
	n, err := s.st.CountPasskeys(c.ID)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]int{"count": n})
}

// passkeyBegin (appareil déjà connecté) : démarre la création d'un passkey. Identifiant « résident » exigé :
// c'est ce qui permet de se reconnecter plus tard sans dire qui on est.
func (s *Server) passkeyBegin(w http.ResponseWriter, r *http.Request, c store.Child) {
	wa, rpID, err := relyingParty(r)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	u, err := s.loadKidUser(c, rpID)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	creation, sd, err := wa.BeginRegistration(u,
		webauthn.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired),
		webauthn.WithExclusions(webauthn.Credentials(u.creds).CredentialDescriptors()))
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	sid := s.putCeremony(ceremony{sd: *sd, child: c.ID})
	writeJSON(w, 200, map[string]any{"sid": sid, "options": creation})
}

func (s *Server) passkeyFinish(w http.ResponseWriter, r *http.Request, c store.Child) {
	cer, ok := s.takeCeremony(r.URL.Query().Get("sid"))
	if !ok || cer.child != c.ID {
		fail(w, 400, "cérémonie expirée : recommence")
		return
	}
	wa, rpID, err := relyingParty(r)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	u, err := s.loadKidUser(c, rpID)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	cred, err := wa.FinishRegistration(u, cer.sd, r)
	if err != nil {
		fail(w, 400, "passkey refusé : "+err.Error())
		return
	}
	data, err := marshalJSON(cred)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	if err := s.st.AddPasskey(c.ID, rpID, cred.ID, data); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// pairPasskeyBegin : démarre une connexion par passkey (sans savoir de quel enfant il s'agit).
func (s *Server) pairPasskeyBegin(w http.ResponseWriter, r *http.Request) {
	if s.pairBlocked(clientIP(r)) {
		fail(w, 429, "trop d'essais : réessaie dans une minute")
		return
	}
	wa, _, err := relyingParty(r)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	assertion, sd, err := wa.BeginDiscoverableLogin()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	sid := s.putCeremony(ceremony{sd: *sd})
	writeJSON(w, 200, map[string]any{"sid": sid, "options": assertion})
}

func (s *Server) pairPasskeyFinish(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	if s.pairBlocked(ip) {
		fail(w, 429, "trop d'essais : réessaie dans une minute")
		return
	}
	cer, ok := s.takeCeremony(r.URL.Query().Get("sid"))
	if !ok {
		fail(w, 400, "cérémonie expirée : recommence")
		return
	}
	wa, rpID, err := relyingParty(r)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	// L'identifiant présenté désigne l'enfant ; on ne charge que les passkeys créés pour CE rpID.
	handler := func(rawID, userHandle []byte) (webauthn.User, error) {
		pk, err := s.st.PasskeyByCred(rawID)
		if err != nil || pk.RPID != rpID {
			return nil, fmt.Errorf("passkey inconnu")
		}
		child, err := s.st.Child(pk.ChildID)
		if err != nil {
			return nil, err
		}
		u, err := s.loadKidUser(child, rpID)
		if err != nil {
			return nil, err
		}
		if string(userHandle) != string(u.WebAuthnID()) {
			return nil, fmt.Errorf("passkey inconnu")
		}
		return u, nil
	}
	user, cred, err := wa.FinishPasskeyLogin(handler, cer.sd, r)
	if err != nil {
		s.pairFailed(ip)
		fail(w, 401, "passkey refusé")
		return
	}
	ku := user.(kidUser)
	if data, err := marshalJSON(cred); err == nil {
		_ = s.st.UpdatePasskey(cred.ID, data) // compteur de signatures à jour (détecte un passkey cloné)
	}
	s.pairOK(ip)
	writeJSON(w, 200, map[string]string{"token": ku.child.Token, "name": ku.child.Name})
}

func marshalJSON(v any) (string, error) {
	b, err := json.Marshal(v)
	return string(b), err
}

func unmarshalJSON(s string, v any) error { return json.Unmarshal([]byte(s), v) }
