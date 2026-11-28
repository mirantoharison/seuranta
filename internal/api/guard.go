package api

import (
	"strconv"
	"time"

	"seuranta/internal/store"
)

// Protection contre le contournement : l'enfant ne doit pas pouvoir « disparaître » sans que le parent le sache.
// Le serveur n'empêche rien (il ne tourne pas sur le PC de l'enfant) : il TÉMOIGNE, dans le journal d'activité.
//
//   - agent_off : l'agent ne donne plus signe de vie (arrêté dans le Gestionnaire des tâches, PC éteint, réseau coupé) ;
//     detail « bed » si c'est arrivé pendant l'heure du coucher.
//   - agent_on  : il est de retour ; detail = minutes de silence.
//   - clock     : l'horloge du PC dérive du serveur de plus de maxClockSkew (detail = écart signé, en minutes). Le serveur
//     compte déjà avec SA propre horloge (cf. heartbeat), mais un PC dont l'heure est changée trahit une manipulation.

const (
	maxClockSkew = 2 * time.Minute
	guardEvery   = 20 * time.Second
)

// guardState : volatile (un redémarrage du serveur n'invente aucun événement : l'état « jamais vu » est ignoré).
type guardState struct {
	offlineSince time.Time // zéro : l'agent est en ligne
	clockOff     bool      // dérive déjà signalée (une seule fois par épisode)
}

// guardBeat est appelé à chaque mesure reçue : retour en ligne et contrôle de l'horloge. `agentClock` : l'heure du PC (Unix, 0 = non fournie).
func (s *Server) guardBeat(c store.Child, now time.Time, agentClock int64) {
	s.mu.Lock()
	g := s.guard[c.ID]
	if g == nil {
		g = &guardState{}
		s.guard[c.ID] = g
	}
	back := time.Duration(0)
	if !g.offlineSince.IsZero() {
		back = now.Sub(g.offlineSince)
		g.offlineSince = time.Time{}
	}
	skewEvent := time.Duration(0)
	if agentClock != 0 {
		skew := time.Unix(agentClock, 0).Sub(now)
		switch {
		case skew > maxClockSkew || skew < -maxClockSkew:
			if !g.clockOff {
				g.clockOff, skewEvent = true, skew
			}
		case g.clockOff && skew > -maxClockSkew/2 && skew < maxClockSkew/2:
			g.clockOff = false // revenu à l'heure : un nouvel écart sera de nouveau signalé
		}
	}
	s.mu.Unlock()
	if back > 0 {
		_ = s.st.AddEvent(c.ID, "agent_on", "", strconv.Itoa(int(back/time.Minute)))
	}
	if skewEvent != 0 {
		_ = s.st.AddEvent(c.ID, "clock", "", strconv.Itoa(int(skewEvent/time.Minute)))
	}
}

// watchAgents surveille le silence des agents : une fois par épisode, il écrit « agent_off ».
func (s *Server) watchAgents() {
	for {
		time.Sleep(guardEvery)
		children, err := s.st.ListChildren()
		if err != nil {
			continue
		}
		now := time.Now()
		for _, c := range children {
			s.mu.Lock()
			ls, seen := s.live[c.ID]
			g := s.guard[c.ID]
			if g == nil {
				g = &guardState{}
				s.guard[c.ID] = g
			}
			silent := seen && now.Sub(ls.Seen) > offlineAfter(c) && g.offlineSince.IsZero()
			if silent {
				g.offlineSince = ls.Seen
			}
			s.mu.Unlock()
			if silent {
				detail := ""
				if inBedtime(s.dayAdjusted(c, ls.Seen), ls.Seen) {
					detail = "bed"
				}
				_ = s.st.AddEvent(c.ID, "agent_off", "", detail)
			}
		}
	}
}
