package store

import (
	"sort"
	"sync"
	"time"
)

// Cache mémoire « write-through » devant SQLite.
//
// Pourquoi : en mode live, chaque seconde l'agent poste une mesure ET l'écran relit tout
// (usage, limites, temps accordé, enfant). Sans cache, c'est une dizaine de requêtes SQL par
// seconde sur une base qui n'a qu'une connexion. Avec lui, les lectures ne touchent plus le
// disque, et l'écriture d'un lot met à jour base ET cache sous le même verrou : ce que lit
// l'écran est, à la seconde près, exactement ce qui a été décompté.
//
// IMPORTANT : le serveur est le seul écrivain de la base (une instance, une connexion). C'est ce
// qui rend le cache exact. Deux serveurs sur la même base, ou une modification externe de
// seuranta.db pendant l'exécution, le rendraient périmé : redémarrer le serveur le recharge.

// retentionDays : jours d'usage gardés en mémoire (au-delà, rechargés à la demande depuis SQLite).
const retentionDays = 14

type dayKey struct {
	child int64
	day   string
}

type appKey struct{ exe, category string }

// dayUsage : usage d'un jour, déjà agrégé par catégorie (lecture O(catégories)) et par appli.
type dayUsage struct {
	byCat map[string]int
	apps  map[appKey]int
	hours [24]int // secondes décomptées par heure locale (frise de la journée)
}

// batchKey : un enfant peut avoir plusieurs postes ; chacun (= une exécution d'agent) a son dernier lot.
type batchKey struct {
	child int64
	run   string
}

type cache struct {
	mu        sync.Mutex // protège tout ; tenu aussi pendant les écritures SQL (cf. ci-dessus)
	days      map[dayKey]*dayUsage
	limits    map[int64]map[string]int
	limitsWe  map[int64]map[string]int // quotas du week-end (cf. LimitsWeekend)
	extra     map[dayKey]map[string]int
	lastBatch map[batchKey]string
	events    map[int64][]Event // plus récent d'abord, borné à maxEvents (cf. events.go)

	childrenLoaded bool
	children       []Child
	byID           map[int64]Child
	byToken        map[string]Child
}

func newCache() *cache {
	return &cache{
		days:      map[dayKey]*dayUsage{},
		limits:    map[int64]map[string]int{},
		limitsWe:  map[int64]map[string]int{},
		extra:     map[dayKey]map[string]int{},
		lastBatch: map[batchKey]string{},
		events:    map[int64][]Event{},
	}
}

func copyInts(m map[string]int) map[string]int {
	out := make(map[string]int, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// loadDay (verrou tenu) retourne l'usage d'un jour, chargé depuis SQLite au premier accès.
func (s *Store) loadDay(child int64, day string) (*dayUsage, error) {
	k := dayKey{child, day}
	if d, ok := s.c.days[k]; ok {
		return d, nil
	}
	rows, err := s.db.Query(`SELECT exe,category,seconds FROM usage WHERE child_id=? AND day=?`, child, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	d := &dayUsage{byCat: map[string]int{}, apps: map[appKey]int{}}
	for rows.Next() {
		var exe, cat string
		var n int
		if err := rows.Scan(&exe, &cat, &n); err != nil {
			return nil, err
		}
		d.apps[appKey{exe, cat}] += n
		d.byCat[cat] += n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	hrows, err := s.db.Query(`SELECT hour,seconds FROM usage_hour WHERE child_id=? AND day=?`, child, day)
	if err != nil {
		return nil, err
	}
	defer hrows.Close()
	for hrows.Next() {
		var h, n int
		if err := hrows.Scan(&h, &n); err != nil {
			return nil, err
		}
		if h >= 0 && h < 24 {
			d.hours[h] += n
		}
	}
	if err := hrows.Err(); err != nil {
		return nil, err
	}
	s.pruneDays()
	s.c.days[k] = d
	return d, nil
}

// pruneDays (verrou tenu) évite que la mémoire grossisse : seuls les jours récents restent.
func (s *Store) pruneDays() {
	if len(s.c.days) < 64 {
		return
	}
	cutoff := time.Now().AddDate(0, 0, -retentionDays).Format("2006-01-02") // ISO : l'ordre alphabétique = chronologique
	for k := range s.c.days {
		if k.day < cutoff {
			delete(s.c.days, k)
		}
	}
}

// applyUsage (verrou tenu) répercute un lot déjà validé en base. Un jour non chargé est ignoré :
// il sera relu depuis SQLite (qui contient déjà le lot) à son premier accès.
func (s *Store) applyUsage(child int64, entries []UsageEntry) {
	for _, e := range entries {
		if d, ok := s.c.days[dayKey{child, e.Day}]; ok {
			d.apps[appKey{e.Exe, e.Category}] += e.Seconds
			d.byCat[e.Category] += e.Seconds
			if e.Hour >= 0 && e.Hour < 24 {
				d.hours[e.Hour] += e.Seconds
			}
		}
	}
}

// dropChild (verrou tenu) oublie tout ce qui concerne un enfant supprimé.
func (s *Store) dropChild(id int64) {
	for k := range s.c.days {
		if k.child == id {
			delete(s.c.days, k)
		}
	}
	for k := range s.c.extra {
		if k.child == id {
			delete(s.c.extra, k)
		}
	}
	delete(s.c.limits, id)
	delete(s.c.limitsWe, id)
	for k := range s.c.lastBatch {
		if k.child == id {
			delete(s.c.lastBatch, k)
		}
	}
	delete(s.c.events, id)
}

// loadChildren (verrou tenu) charge la liste des enfants (quelques lignes) et ses index.
func (s *Store) loadChildren() error {
	if s.c.childrenLoaded {
		return nil
	}
	rows, err := s.db.Query(`SELECT id,name,token,bed_start,bed_end,bed_we_start,bed_we_end,limits_we,sync_sec,photo,created_at FROM children ORDER BY id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	list := []Child{}
	byID, byToken := map[int64]Child{}, map[string]Child{}
	for rows.Next() {
		var c Child
		if err := rows.Scan(&c.ID, &c.Name, &c.Token, &c.BedStart, &c.BedEnd, &c.BedWeStart, &c.BedWeEnd, &c.LimitsWe, &c.SyncSec, &c.Photo, &c.CreatedAt); err != nil {
			return err
		}
		list = append(list, c)
		byID[c.ID], byToken[c.Token] = c, c
	}
	if err := rows.Err(); err != nil {
		return err
	}
	s.c.children, s.c.byID, s.c.byToken, s.c.childrenLoaded = list, byID, byToken, true
	return nil
}

// topApps : les n applis les plus utilisées d'un jour (hors « system »), triées de façon stable.
func topApps(d *dayUsage, n int) []AppUsage {
	out := make([]AppUsage, 0, len(d.apps))
	for k, sec := range d.apps {
		if k.category != "system" {
			out = append(out, AppUsage{Exe: k.exe, Category: k.category, Seconds: sec})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Seconds != out[j].Seconds {
			return out[i].Seconds > out[j].Seconds
		}
		return out[i].Exe < out[j].Exe
	})
	if len(out) > n {
		out = out[:n]
	}
	return out
}
