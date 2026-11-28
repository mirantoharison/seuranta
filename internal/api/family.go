package api

import (
	"net/http"
	"time"

	"seuranta/internal/classify"
	"seuranta/internal/store"
)

// Tableau de bord famille : tous les enfants d'un coup d'œil (état, temps du jour, demandes en attente, signaux des
// dernières 24 h) et de quoi les comparer entre eux (temps par catégorie aujourd'hui et sur 7 jours).

type familyCat struct {
	Category string `json:"category"`
	TodaySec int    `json:"todaySec"`
	WeekSec  int    `json:"weekSec"`
	LimitMin int    `json:"limitMin"` // quota du jour, 0 = illimité
}

type familyChild struct {
	Child       store.Child    `json:"child"`
	Live        Live           `json:"live"`
	InBedtime   bool           `json:"inBedtime"`
	FocusActive bool           `json:"focusActive"`
	TodaySec    int            `json:"todaySec"`
	WeekSec     int            `json:"weekSec"`
	Cats        []familyCat    `json:"cats"`
	Pending     int            `json:"pending"`
	Signals     []familySignal `json:"signals"` // alertes d'usage, anomalies, agent muet, horloge… des dernières 24 h
	Blocks24h   int            `json:"blocks24h"`
	Gate        *gateStatus    `json:"gate,omitempty"` // seulement si l'écran d'accès est activé
}

// familySignal : un signal des dernières 24 h ; Count > 1 quand le même s'est répété (le plus récent est gardé).
type familySignal struct {
	store.Event
	Count int `json:"count"`
}

// signalKinds : ce qui mérite l'attention d'un parent, au-delà de l'activité ordinaire.
var signalKinds = map[string]bool{"threshold": true, "anomaly": true, "agent_off": true, "clock": true}

func (s *Server) family(w http.ResponseWriter, r *http.Request) {
	children, err := s.st.ListChildren()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	now := time.Now()
	today := now.Format("2006-01-02")
	from := now.AddDate(0, 0, -6).Format("2006-01-02")
	out := make([]familyChild, 0, len(children))
	for _, c := range children {
		ca := s.dayAdjusted(c, now)
		fc := familyChild{Child: c, Live: s.liveFor(c, now), InBedtime: inBedtime(ca, now), Signals: []familySignal{}}
		fc.FocusActive, _, _ = s.st.Focus(c.ID).Status(now)
		if g := defaultGate(); s.st.LoadCfg(c.ID, "gate", &g) == nil && g.Enabled {
			st := s.gateStatusAt(c, now)
			fc.Gate = &st
		}
		stats, err := s.stats(c.ID, today)
		if err != nil {
			fail(w, 500, err.Error())
			return
		}
		byDay, err := s.st.CategoriesByDay(c.ID, from, today)
		if err != nil {
			fail(w, 500, err.Error())
			return
		}
		week := map[string]int{}
		for _, cats := range byDay {
			for cat, n := range cats {
				week[cat] += n
			}
		}
		for _, cat := range classify.Categories {
			var cs categoryStat
			for _, x := range stats {
				if x.Category == cat {
					cs = x
				}
			}
			fc.Cats = append(fc.Cats, familyCat{cat, cs.UsedSec, week[cat], cs.LimitMin})
			fc.TodaySec += cs.UsedSec
			fc.WeekSec += week[cat]
		}
		if reqs, err := s.st.ListRequests(c.ID, "pending"); err == nil {
			fc.Pending = len(reqs)
		}
		if evs, err := s.st.Events(c.ID, 100); err == nil {
			since := now.Add(-24 * time.Hour).Unix()
			for _, e := range evs {
				if e.Ts < since {
					break // plus récents d'abord
				}
				switch {
				case signalKinds[e.Kind]:
					// Le même signal répété (l'agent est tombé deux fois hors-ligne…) n'est montré qu'UNE fois, avec son nombre.
					merged := false
					for i := range fc.Signals {
						if g := &fc.Signals[i]; g.Kind == e.Kind && g.Category == e.Category && g.Detail == e.Detail {
							g.Count++
							merged = true
							break
						}
					}
					if !merged {
						fc.Signals = append(fc.Signals, familySignal{Event: e, Count: 1})
					}
				case e.Kind == "block" || e.Kind == "focus":
					fc.Blocks24h++
				}
			}
		}
		out = append(out, fc)
	}
	writeJSON(w, 200, out)
}
