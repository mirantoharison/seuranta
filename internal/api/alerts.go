package api

import (
	"net/http"
	"strconv"
	"time"

	"seuranta/internal/store"
)

// Alertes à l'enfant (avertissement, temps écoulé, heure de dormir).
//
// Avant : une fenêtre système Windows, posée par l'agent. Maintenant : l'écran enfant (l'app Seuranta) l'affiche dans une
// fenêtre de son style. Le serveur sert d'intermédiaire : il garde la dernière alerte de chaque enfant, l'écran enfant
// la lit et l'« accuse », et l'agent ne montre la fenêtre système QUE si personne ne l'a accusée sous quelques secondes
// (app fermée, pas connectée, réduite…). Une alerte n'est donc jamais perdue.

const (
	alertSameKindGap = time.Minute     // même nature d'alerte : pas plus d'une par minute (comme l'agent)
	alertFresh       = 5 * time.Minute // au-delà, une alerte non lue n'a plus de sens : on ne l'affiche plus
)

// alert : la dernière alerte d'un enfant. `delivered` : l'écran enfant l'a lue.
type alert struct {
	ID        int64  `json:"id"`
	Kind      string `json:"kind"` // warn | block | notice | minimize | lock
	Title     string `json:"title"`
	Message   string `json:"message"`
	Category  string `json:"category,omitempty"`
	At        int64  `json:"at"`
	delivered bool
	raised    time.Time
}

var alertTitle = map[string]string{"warn": "Bientôt fini", "block": "Temps écoulé", "notice": "Temps écoulé", "minimize": "Dernier avertissement", "lock": "Heure de dormir"}

// raiseAlert enregistre l'alerte portée par une réponse d'agent et retourne son numéro (0 = rien de nouveau).
func (s *Server) raiseAlert(childID int64, resp heartbeatResp) int64 {
	title, ok := alertTitle[resp.Action]
	if !ok || resp.Message == "" {
		return 0
	}
	switch resp.Reason {
	case "focus":
		title = "Mode concentration"
	case "break":
		title = "Petite pause"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if prev := s.alerts[childID]; prev != nil && prev.Kind == resp.Action && time.Since(prev.raised) < alertSameKindGap {
		return 0 // la même alerte a déjà été annoncée il y a moins d'une minute
	}
	s.alertSeq++
	now := time.Now()
	cat := resp.Category
	if resp.Reason == "applimit" || resp.Reason == "focus" || resp.Reason == "break" {
		cat = "" // ni un quota d'application ni la concentration ne se rallongent par une demande de temps : pas de boutons de demande
	}
	s.alerts[childID] = &alert{ID: s.alertSeq, Kind: resp.Action, Title: title, Message: resp.Message, Category: cat, At: now.Unix(), raised: now}
	return s.alertSeq
}

// meAlert : l'écran enfant lit la dernière alerte récente (null s'il n'y en a pas) et l'accuse.
func (s *Server) meAlert(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.mu.Lock()
	a := s.alerts[c.ID]
	var out *alert
	if a != nil && time.Since(a.raised) < alertFresh {
		a.delivered = true
		cp := *a
		out = &cp
	}
	s.mu.Unlock()
	writeJSON(w, 200, out)
}

// agentAlertStatus : l'agent demande si l'alerte `id` a été prise en charge par l'écran enfant.
func (s *Server) agentAlertStatus(w http.ResponseWriter, r *http.Request, c store.Child) {
	id, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	s.mu.Lock()
	a := s.alerts[c.ID]
	delivered := a != nil && a.ID == id && a.delivered
	s.mu.Unlock()
	writeJSON(w, 200, map[string]bool{"delivered": delivered})
}
