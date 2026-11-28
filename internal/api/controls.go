package api

import (
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"seuranta/internal/classify"
	"seuranta/internal/store"
)

// ---------- Fenêtres horaires par catégorie ----------
//
// « Les jeux seulement de 16 h à 19 h » : en plus du quota quotidien, une catégorie peut n'être permise que dans des
// plages. Hors plage, l'application est fermée comme à une limite atteinte (« block », raison « window »).

// TimeWindow : plage permise pour une catégorie. Days : 0 = dimanche … 6 = samedi ; Start < End (pas de passage de minuit).
type TimeWindow struct {
	Category string `json:"category"`
	Days     []int  `json:"days"`
	Start    string `json:"start"`
	End      string `json:"end"`
}

// WindowsCfg : réglage « windows » (par enfant).
type WindowsCfg struct {
	Rules []TimeWindow `json:"rules"`
}

func hm(s string) (int, bool) {
	t, err := time.Parse("15:04", s)
	if err != nil {
		return 0, false
	}
	return t.Hour()*60 + t.Minute(), true
}

func (c WindowsCfg) valid() bool {
	if len(c.Rules) > 40 {
		return false
	}
	for _, r := range c.Rules {
		a, ok1 := hm(r.Start)
		b, ok2 := hm(r.End)
		if !ok1 || !ok2 || a >= b || len(r.Days) == 0 || len(r.Days) > 7 || !validCategory(r.Category) {
			return false
		}
		for _, d := range r.Days {
			if d < 0 || d > 6 {
				return false
			}
		}
	}
	return true
}

func validCategory(cat string) bool {
	return slices.Contains(classify.Categories, cat) && cat != classify.System
}

// windowState : la catégorie est-elle permise maintenant ? `ruled` : au moins une plage existe pour elle ;
// `until` : durée avant la prochaine frontière de plage (0 = aucune aujourd'hui).
func windowState(rules []TimeWindow, cat string, now time.Time) (allowed, ruled bool, until time.Duration) {
	cur := now.Hour()*60 + now.Minute()
	secs := now.Second()
	best := time.Duration(0)
	consider := func(minute int) {
		if d := time.Duration(minute-cur)*time.Minute - time.Duration(secs)*time.Second; d > 0 && (best == 0 || d < best) {
			best = d
		}
	}
	for _, r := range rules {
		if r.Category != cat {
			continue
		}
		ruled = true
		a, _ := hm(r.Start)
		b, _ := hm(r.End)
		if slices.Contains(r.Days, int(now.Weekday())) {
			if cur >= a && cur < b {
				allowed = true
			}
			consider(a)
			consider(b)
		}
	}
	return allowed, ruled, best
}

// applyWindows complète `resp` : une application dont la catégorie est hors plage est fermée.
func (s *Server) applyWindows(c store.Child, now time.Time, fgExe, fgCat string, background []app, resp *heartbeatResp, next *time.Duration) {
	var cfg WindowsCfg
	if s.st.LoadCfg(c.ID, "windows", &cfg) != nil || len(cfg.Rules) == 0 {
		return
	}
	for _, r := range cfg.Rules {
		if _, _, d := windowState(cfg.Rules, r.Category, now); d > 0 {
			*next = min(*next, max(d, time.Second))
		}
	}
	if fgExe != "" && resp.Action != "lock" && !s.st.IsExempt(c.ID, fgExe) {
		if ok, ruled, _ := windowState(cfg.Rules, fgCat, now); ruled && !ok {
			resp.Action, resp.Reason, resp.Category, resp.AppExe = "block", "window", fgCat, fgExe
			resp.Message = "« " + fgCat + " » n'est permis qu'à certaines heures (" + windowsText(cfg.Rules, fgCat) + "). « " + fgExe + ".exe » est fermée."
		}
	}
	for _, a := range background {
		if ok, ruled, _ := windowState(cfg.Rules, a.cat, now); ruled && !ok && !s.st.IsExempt(c.ID, a.exe) {
			resp.BlockExes = append(resp.BlockExes, a.exe)
		}
	}
}

func windowsText(rules []TimeWindow, cat string) string {
	var parts []string
	for _, r := range rules {
		if r.Category == cat {
			parts = append(parts, r.Start+"–"+r.End)
		}
	}
	return strings.Join(parts, ", ")
}

func (s *Server) getWindows(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	cfg := WindowsCfg{Rules: []TimeWindow{}}
	_ = s.st.LoadCfg(id, "windows", &cfg)
	if cfg.Rules == nil {
		cfg.Rules = []TimeWindow{}
	}
	writeJSON(w, 200, cfg)
}

func (s *Server) meWindows(w http.ResponseWriter, r *http.Request, c store.Child) {
	cfg := WindowsCfg{Rules: []TimeWindow{}}
	_ = s.st.LoadCfg(c.ID, "windows", &cfg)
	if cfg.Rules == nil {
		cfg.Rules = []TimeWindow{}
	}
	writeJSON(w, 200, cfg)
}

func (s *Server) putWindows(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var cfg WindowsCfg
	if !ok || readJSON(r, &cfg) != nil || !cfg.valid() {
		fail(w, 400, "plage invalide (heures HH:MM, début avant fin, au moins un jour)")
		return
	}
	if cfg.Rules == nil {
		cfg.Rules = []TimeWindow{}
	}
	if err := s.st.SaveCfg(id, "windows", cfg); err != nil {
		fail(w, 500, err.Error())
		return
	}
	s.signalSync(id)
	writeJSON(w, 200, cfg)
}

// ---------- Délais temporaires : mode invité et pause d'internet ----------

// timedFlag : un état qui dure jusqu'à `Until` (secondes Unix). Réglage « guest » / « netpause » par enfant.
type timedFlag struct {
	Until int64 `json:"until"`
}

const (
	maxGuestMin    = 360
	maxNetPauseMin = 240
)

func (s *Server) flagUntil(childID int64, key string, now time.Time) (time.Time, bool) {
	var f timedFlag
	if s.st.LoadCfg(childID, key, &f) != nil || f.Until <= now.Unix() {
		return time.Time{}, false
	}
	return time.Unix(f.Until, 0), true
}

type flagView struct {
	Active bool  `json:"active"`
	Until  int64 `json:"until,omitempty"`
}

func (s *Server) flagView(childID int64, key string) flagView {
	if u, ok := s.flagUntil(childID, key, time.Now()); ok {
		return flagView{true, u.Unix()}
	}
	return flagView{}
}

// startFlag : POST {minutes} ; 0 arrête. `kind` : genre d'événement du journal.
func (s *Server) startFlag(key, kind string, maxMin int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(r)
		var b struct {
			Minutes int `json:"minutes"`
		}
		if !ok || readJSON(r, &b) != nil || b.Minutes < 0 || b.Minutes > maxMin {
			fail(w, 400, "durée invalide (0 à "+strconv.Itoa(maxMin)+" min)")
			return
		}
		if key == "netpause" && b.Minutes > 0 && !s.netAllowed(id) {
			fail(w, 409, "la pause d'internet est désactivée pour cet enfant (page Enfants → Assistant réseau)")
			return
		}
		f := timedFlag{}
		if b.Minutes > 0 {
			f.Until = time.Now().Add(time.Duration(b.Minutes) * time.Minute).Unix()
		}
		if err := s.st.SaveCfg(id, key, f); err != nil {
			fail(w, 500, err.Error())
			return
		}
		_ = s.st.AddEvent(id, kind, "", strconv.Itoa(b.Minutes))
		s.signalSync(id)
		writeJSON(w, 200, s.flagView(id, key))
	}
}

func (s *Server) getFlag(key string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(r)
		if !ok {
			fail(w, 400, "id invalide")
			return
		}
		writeJSON(w, 200, s.flagView(id, key))
	}
}

func (s *Server) meFlag(key string) deviceHandler {
	return func(w http.ResponseWriter, r *http.Request, c store.Child) { writeJSON(w, 200, s.flagView(c.ID, key)) }
}

// ---------- Objectifs de bien-être ----------

// Goal : « moins de MaxMin min de <catégorie> par jour ». Category « all » = tout le temps d'écran.
type Goal struct {
	Category string `json:"category"`
	MaxMin   int    `json:"maxMin"`
	Scope    string `json:"scope"` // all | weekday | weekend
}

// GoalsCfg : réglage « goals ».
type GoalsCfg struct {
	Goals []Goal `json:"goals"`
}

func (c GoalsCfg) valid() bool {
	if len(c.Goals) > 10 {
		return false
	}
	for _, g := range c.Goals {
		if (g.Category != "all" && !validCategory(g.Category)) || g.MaxMin < 0 || g.MaxMin > 720 ||
			(g.Scope != "all" && g.Scope != "weekday" && g.Scope != "weekend") {
			return false
		}
	}
	return true
}

func (g Goal) applies(d time.Time) bool {
	we := d.Weekday() == time.Saturday || d.Weekday() == time.Sunday
	return g.Scope == "all" || (g.Scope == "weekend") == we
}

// goalBadges : les paliers de série qui valent un badge.
var goalBadges = []int{3, 7, 14, 30}

type goalProgress struct {
	Goal
	UsedMin int   `json:"usedMin"`
	Applies bool  `json:"applies"`
	OK      bool  `json:"ok"`
	Streak  int   `json:"streak"` // jours de suite respectés (aujourd'hui compris s'il l'est jusqu'ici)
	Best    int   `json:"best"`   // meilleure série sur 60 jours
	Badges  []int `json:"badges"`
}

const goalWindow = 60

// goalsProgress calcule l'avancement. Un jour où l'objectif ne s'applique pas ne casse pas la série ; les jours
// d'avant l'ajout de l'enfant ne comptent pas (sinon une série « gratuite »).
func (s *Server) goalsProgress(c store.Child, now time.Time) ([]goalProgress, error) {
	var cfg GoalsCfg
	if err := s.st.LoadCfg(c.ID, "goals", &cfg); err != nil {
		return nil, err
	}
	out := []goalProgress{}
	if len(cfg.Goals) == 0 {
		return out, nil
	}
	today := now.Format("2006-01-02")
	from := now.AddDate(0, 0, -goalWindow).Format("2006-01-02")
	byDay, err := s.st.CategoriesByDay(c.ID, from, today)
	if err != nil {
		return nil, err
	}
	used := func(g Goal, day string) int {
		if g.Category != "all" {
			return byDay[day][g.Category]
		}
		t := 0
		for _, n := range byDay[day] {
			t += n
		}
		return t
	}
	start := time.Unix(c.CreatedAt, 0).Format("2006-01-02")
	for _, g := range cfg.Goals {
		p := goalProgress{Goal: g, UsedMin: used(g, today) / 60, Badges: []int{}}
		p.Applies = g.applies(now)
		p.OK = used(g, today) <= g.MaxMin*60
		// Du plus ancien au plus récent : meilleure série ; la série en cours est celle qui se termine aujourd'hui.
		run := 0
		for i := goalWindow; i >= 0; i-- {
			d := now.AddDate(0, 0, -i)
			if d.Format("2006-01-02") < start || !g.applies(d) {
				continue
			}
			if used(g, d.Format("2006-01-02")) <= g.MaxMin*60 {
				run++
				p.Best = max(p.Best, run)
			} else {
				run = 0
			}
		}
		p.Streak = run
		for _, b := range goalBadges {
			if p.Best >= b {
				p.Badges = append(p.Badges, b)
			}
		}
		out = append(out, p)
	}
	return out, nil
}

func (s *Server) getGoals(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	c, err := s.st.Child(id)
	if !ok || err != nil {
		fail(w, 404, "enfant introuvable")
		return
	}
	cfg := GoalsCfg{Goals: []Goal{}}
	_ = s.st.LoadCfg(id, "goals", &cfg)
	if cfg.Goals == nil {
		cfg.Goals = []Goal{}
	}
	pr, err := s.goalsProgress(c, time.Now())
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"goals": cfg.Goals, "progress": pr})
}

func (s *Server) meGoals(w http.ResponseWriter, r *http.Request, c store.Child) {
	pr, err := s.goalsProgress(c, time.Now())
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"progress": pr})
}

func (s *Server) putGoals(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var cfg GoalsCfg
	if !ok || readJSON(r, &cfg) != nil || !cfg.valid() {
		fail(w, 400, "objectif invalide")
		return
	}
	if cfg.Goals == nil {
		cfg.Goals = []Goal{}
	}
	if err := s.st.SaveCfg(id, "goals", cfg); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- Heatmap jour × heure ----------

// heatmap : usage moyen par (jour de semaine, heure) sur les `days` derniers jours. Lundi = 0.
func (s *Server) heatmap(childID int64, days int) (map[string]any, error) {
	var sum [7][24]int
	var occ [7]int
	now := time.Now()
	for i := 0; i < days; i++ {
		d := now.AddDate(0, 0, -i)
		hrs, err := s.st.HoursByDay(childID, d.Format("2006-01-02"))
		if err != nil {
			return nil, err
		}
		wd := (int(d.Weekday()) + 6) % 7
		occ[wd]++
		for h, n := range hrs {
			sum[wd][h] += n
		}
	}
	cells := make([][]int, 7) // minutes moyennes (×10 : une décimale sans flottant)
	peak := 0
	for wd := range cells {
		cells[wd] = make([]int, 24)
		for h := 0; h < 24; h++ {
			if occ[wd] > 0 {
				cells[wd][h] = sum[wd][h] * 10 / 60 / occ[wd]
				peak = max(peak, cells[wd][h])
			}
		}
	}
	return map[string]any{"days": days, "cells": cells, "peak": peak}, nil
}

func heatDays(r *http.Request) int {
	n, _ := strconv.Atoi(r.URL.Query().Get("days"))
	if n < 7 || n > 90 {
		n = 28
	}
	return n
}

func (s *Server) parentHeatmap(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	h, err := s.heatmap(id, heatDays(r))
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, h)
}

func (s *Server) meHeatmap(w http.ResponseWriter, r *http.Request, c store.Child) {
	h, err := s.heatmap(c.ID, heatDays(r))
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, h)
}

// ---------- Nouvelles applications ----------

const maxSeenApps = 3000

// noteNewApps signale (journal + push) les applications jamais vues pour cet enfant. Le premier passage ne fait que
// mémoriser l'existant (sinon une avalanche d'alertes à l'activation). `entries` : usage du lot qui vient d'être reçu.
func (s *Server) noteNewApps(c store.Child, entries []store.UsageEntry) {
	if len(entries) == 0 {
		return
	}
	s.nt.mu.Lock()
	seen := s.nt.seen[c.ID]
	s.nt.mu.Unlock()
	if seen == nil {
		var cfg struct {
			Exes []string `json:"exes"`
		}
		_ = s.st.LoadCfg(c.ID, "seenapps", &cfg)
		seen = map[string]bool{}
		for _, e := range cfg.Exes {
			seen[e] = true
		}
		fresh := len(cfg.Exes) == 0
		if fresh { // première fois : tout ce qui est déjà connu est « vu »
			if known, err := s.st.KnownApps(c.ID, 365); err == nil {
				for _, k := range known {
					seen[k.Exe] = true
				}
			}
		}
		s.nt.mu.Lock()
		s.nt.seen[c.ID] = seen
		s.nt.mu.Unlock()
		if fresh {
			for _, e := range entries {
				seen[e.Exe] = true
			}
			s.saveSeen(c.ID, seen)
			return
		}
	}
	var added bool
	events := 0
	for _, e := range entries {
		s.nt.mu.Lock()
		known := seen[e.Exe]
		if !known && len(seen) < maxSeenApps {
			seen[e.Exe] = true
		}
		s.nt.mu.Unlock()
		if known || e.Exe == "" {
			continue
		}
		added = true
		if events < 3 { // un lot ne produit pas une avalanche
			events++
			_ = s.st.AddEvent(c.ID, "newapp", e.Category, e.Exe)
		}
	}
	if added {
		s.saveSeen(c.ID, seen)
	}
}

func (s *Server) saveSeen(childID int64, seen map[string]bool) {
	s.nt.mu.Lock()
	list := make([]string, 0, len(seen))
	for e := range seen {
		list = append(list, e)
	}
	s.nt.mu.Unlock()
	slices.Sort(list)
	_ = s.st.SaveCfg(childID, "seenapps", map[string]any{"exes": list})
}

// ---------- Poste : machine virtuelle, nouvel ordinateur ----------

var vmMarkers = []string{"vmware", "virtualbox", "vbox", "qemu", "kvm", "hyper-v", "virtual machine", "xen", "parallels", "bochs", "bhyve"}

// isVirtual : le fabricant / modèle annoncés ressemblent à une machine virtuelle (contournement classique : l'enfant
// lance un Windows dans une VM, hors de portée de l'agent).
func isVirtual(d store.Device) bool {
	s := strings.ToLower(d.Maker + " " + d.Model)
	for _, m := range vmMarkers {
		if strings.Contains(s, m) {
			return true
		}
	}
	return false
}

// noteDevice journalise un poste inconnu et une éventuelle machine virtuelle (une seule fois par poste).
func (s *Server) noteDevice(c store.Child, d store.Device) {
	if s.st.HasDevice(c.ID, d.Sig) {
		return
	}
	if s.st.DeviceCount(c.ID) > 0 {
		_ = s.st.AddEvent(c.ID, "newdevice", "", d.Hostname)
	}
	if isVirtual(d) {
		_ = s.st.AddEvent(c.ID, "vm", "", strings.TrimSpace(d.Maker+" "+d.Model))
	}
}

// ---------- Santé du système ----------

var startedAt = time.Now()

type childHealth struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	State      string `json:"state"`
	SeenAt     int64  `json:"seenAt,omitempty"`
	AgeSec     int    `json:"ageSec"`
	CadenceSec int    `json:"cadenceSec"`
	Late       bool   `json:"late"` // plus de 2 cadences sans nouvelle
	Devices    int    `json:"devices"`
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	now := time.Now()
	children, err := s.st.ListChildren()
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	list := []childHealth{}
	for _, c := range children {
		lv := s.liveFor(c, now)
		h := childHealth{ID: c.ID, Name: c.Name, State: lv.State, SeenAt: lv.SeenAt, CadenceSec: cadence(c), Devices: s.st.DeviceCount(c.ID)}
		if lv.SeenAt > 0 {
			h.AgeSec = int(now.Unix() - lv.SeenAt)
			h.Late = h.AgeSec > 2*h.CadenceSec+5
		}
		list = append(list, h)
	}
	dbSize, walSize := fileSize(s.st.Path()), fileSize(s.st.Path()+"-wal")
	s.nt.mu.Lock()
	lastErr := s.nt.lastErr
	var lastOK int64
	if !s.nt.lastOK.IsZero() {
		lastOK = s.nt.lastOK.Unix()
	}
	s.nt.mu.Unlock()
	writeJSON(w, 200, map[string]any{
		"uptimeSec": int(now.Sub(startedAt).Seconds()), "dbBytes": dbSize, "walBytes": walSize,
		"lastBackup": lastBackupAt(s.st.Path()), "children": list,
		"notify": map[string]any{"enabled": s.loadNotify().Enabled, "lastOk": lastOK, "lastErr": lastErr},
		"mem":    memStats(),
	})
}

// ---------- Assistant réseau (pause d'internet) : état et autorisation ----------

// NetGuardCfg : réglage « netguard » par enfant. Allowed : la pause d'internet est permise (désactivée, le serveur
// répond toujours « pas de pause » à l'assistant, qui retire alors ses règles — sans rien désinstaller).
type NetGuardCfg struct {
	Allowed bool `json:"allowed"`
}

func (s *Server) netAllowed(childID int64) bool {
	cfg := NetGuardCfg{Allowed: true}
	_ = s.st.LoadCfg(childID, "netguard", &cfg)
	return cfg.Allowed
}

// agentNetPause : interrogé toutes les 5 s par l'assistant SYSTEM. Note sa présence (affichée au parent) et répond
// « pause » seulement si elle est autorisée et en cours.
func (s *Server) agentNetPause(w http.ResponseWriter, r *http.Request, c store.Child) {
	s.nt.mu.Lock()
	s.nt.guardSeen[c.ID] = time.Now()
	s.nt.mu.Unlock()
	if !s.netAllowed(c.ID) {
		writeJSON(w, 200, flagView{})
		return
	}
	writeJSON(w, 200, s.flagView(c.ID, "netpause"))
}

// guardView : ce que la page parent affiche — autorisation, présence de l'assistant, pause en cours.
func (s *Server) guardView(childID int64) map[string]any {
	s.nt.mu.Lock()
	seen := s.nt.guardSeen[childID]
	s.nt.mu.Unlock()
	out := map[string]any{"allowed": s.netAllowed(childID), "pause": s.flagView(childID, "netpause")}
	if !seen.IsZero() {
		out["seenAt"] = seen.Unix()
	}
	return out
}

func (s *Server) getNetGuard(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	writeJSON(w, 200, s.guardView(id))
}

func (s *Server) putNetGuard(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var cfg NetGuardCfg
	if !ok || readJSON(r, &cfg) != nil {
		fail(w, 400, "réglage invalide")
		return
	}
	if err := s.st.SaveCfg(id, "netguard", cfg); err != nil {
		fail(w, 500, err.Error())
		return
	}
	if !cfg.Allowed { // interdire arrête aussi la pause en cours
		_ = s.st.SaveCfg(id, "netpause", timedFlag{})
	}
	s.signalSync(id)
	writeJSON(w, 200, s.guardView(id))
}
