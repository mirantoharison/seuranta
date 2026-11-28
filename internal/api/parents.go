package api

import (
	"net/http"
	"strconv"
	"strings"

	"golang.org/x/crypto/bcrypt"

	"seuranta/internal/store"
)

// Plusieurs parents : chaque compte a son code ; le journal des modifications dit QUI a fait QUOI.
// Le parent principal (code créé à l'installation, réglage `pin_hash`) est toujours administrateur.

// actor : qui est connecté (clé : jeton de session).
type actor struct {
	Name string
	Role string
}

const primaryName = "Parent principal"

// limitedAllowed : ce qu'un compte « limité » peut faire en écriture (tout le reste est en lecture seule).
var limitedAllowed = map[string]bool{
	"POST /api/requests/{id}/decide": true,
	"POST /api/children/{id}/sync":   true,
}

// statusRecorder retient le code de réponse, pour ne journaliser que les modifications réussies.
type statusRecorder struct {
	http.ResponseWriter
	code int
}

func (r *statusRecorder) WriteHeader(c int) { r.code = c; r.ResponseWriter.WriteHeader(c) }

// pinOwner cherche à qui appartient ce code (parent principal d'abord, puis les comptes ajoutés).
func (s *Server) pinOwner(pin string) (actor, bool) {
	if hash, ok := s.st.Setting("pin_hash"); ok && bcrypt.CompareHashAndPassword([]byte(hash), []byte(pin)) == nil {
		return actor{primaryName, store.RoleAdmin}, true
	}
	list, err := s.st.Parents()
	if err != nil {
		return actor{}, false
	}
	for _, p := range list {
		if bcrypt.CompareHashAndPassword([]byte(p.Hash), []byte(pin)) == nil {
			return actor{p.Name, p.Role}, true
		}
	}
	return actor{}, false
}

func (s *Server) actorOf(r *http.Request) actor {
	t := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.actors[t]
}

// whoami : le compte connecté, pour que l'écran masque ce qui lui est interdit.
func (s *Server) whoami(w http.ResponseWriter, r *http.Request) {
	a := s.actorOf(r)
	writeJSON(w, 200, map[string]string{"name": a.Name, "role": a.Role})
}

func (s *Server) listParents(w http.ResponseWriter, r *http.Request) {
	list, err := s.st.Parents()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	out := append([]store.Parent{{ID: 0, Name: primaryName, Role: store.RoleAdmin}}, list...)
	writeJSON(w, 200, out)
}

func (s *Server) createParent(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Name string `json:"name"`
		Pin  string `json:"pin"`
		Role string `json:"role"`
	}
	if readJSON(r, &b) != nil || len(b.Pin) < 4 {
		fail(w, 400, "nom, rôle et code de 4 caractères minimum requis")
		return
	}
	b.Name = strings.TrimSpace(b.Name)
	if _, taken := s.pinOwner(b.Pin); taken {
		fail(w, 409, "ce code est déjà utilisé : en choisir un autre")
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(b.Pin), bcrypt.DefaultCost)
	if err != nil {
		fail(w, 500, "erreur interne")
		return
	}
	p, err := s.st.AddParent(b.Name, b.Role, string(hash))
	if err == store.ErrBadParent {
		fail(w, 400, err.Error())
		return
	}
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 201, p)
}

func (s *Server) deleteParent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	if err := s.st.DeleteParent(id); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// auditAfter journalise une modification réussie (méthode non-GET), sans en garder le contenu (il peut porter un code).
func (s *Server) auditAfter(r *http.Request, a actor, code int) {
	if r.Method == http.MethodGet || code >= 300 || r.Pattern == "POST /api/children/{id}/sync" {
		return
	}
	child, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if !strings.Contains(r.Pattern, "/api/children/") {
		child = 0
	}
	_ = s.st.AddAudit(a.Name, child, r.Pattern)
}

func (s *Server) listAudit(w http.ResponseWriter, r *http.Request) {
	child, _ := strconv.ParseInt(r.URL.Query().Get("child"), 10, 64)
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	rows, err := s.st.Audit(child, limit)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, rows)
}
