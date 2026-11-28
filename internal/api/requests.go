package api

import (
	"seuranta/internal/store"
)

// Contexte de quota joint aux demandes de temps en attente : le parent décide en connaissant le quota réel
// de la catégorie demandée — celui d'aujourd'hui (semaine ou week-end), ce qui a déjà été consommé, et
// l'autre jeu de quotas si l'enfant en a un pour le week-end.
// IMPORTANT : un temps accordé s'ajoute à AUJOURD'HUI, quel que soit le jeu de quotas en vigueur (comme
// categoryStat.ExtraMin) ; il ne modifie jamais les quotas de semaine ni de week-end.

// quotaContext : durées en minutes (0 = illimité), sauf UsedSec en secondes.
type quotaContext struct {
	TodayMin   int  `json:"todayMin"`
	UsedSec    int  `json:"usedSec"`
	ExtraMin   int  `json:"extraMin"`
	WeekMin    int  `json:"weekMin"`
	WeekendMin int  `json:"weekendMin"`
	WeekendOn  bool `json:"weekendOn"`
	IsWeekend  bool `json:"isWeekend"` // le quota d'aujourd'hui est celui du week-end
}

// requestView : une demande + son contexte de quota (seulement pour les demandes en attente).
type requestView struct {
	store.Request
	Quota *quotaContext `json:"quota,omitempty"`
}

// withQuota ajoute le contexte de quota aux demandes en attente. Les calculs sont mis en commun par enfant.
func (s *Server) withQuota(rs []store.Request) []requestView {
	out := make([]requestView, len(rs))
	type perChild struct {
		stats []categoryStat
		all   map[string]map[string]int
		c     store.Child
		ok    bool
	}
	cache := map[int64]*perChild{}
	today := store.Today()
	for i, r := range rs {
		out[i] = requestView{Request: r}
		if r.Status != "pending" {
			continue
		}
		pc := cache[r.ChildID]
		if pc == nil {
			pc = &perChild{}
			cache[r.ChildID] = pc
			if c, err := s.st.Child(r.ChildID); err == nil {
				pc.c = c
				st, err1 := s.stats(r.ChildID, today)
				all, err2 := s.allLimits(r.ChildID)
				pc.stats, pc.all, pc.ok = st, all, err1 == nil && err2 == nil
			}
		}
		if !pc.ok {
			continue
		}
		q := &quotaContext{
			WeekMin:    pc.all["week"][r.Category],
			WeekendMin: pc.all["weekend"][r.Category],
			WeekendOn:  pc.c.LimitsWe,
			IsWeekend:  pc.c.LimitsWe && s.dayMode(r.ChildID, today) == "weekend",
		}
		for _, cs := range pc.stats {
			if cs.Category == r.Category {
				q.TodayMin, q.UsedSec, q.ExtraMin = cs.LimitMin, cs.UsedSec, cs.ExtraMin
			}
		}
		out[i].Quota = q
	}
	return out
}
