package api

import (
	"net/http"
	"strconv"
	"time"

	"seuranta/internal/store"
)

// Alertes de seuil et détection d'anomalies : le serveur écrit dans le journal d'activité (visible du parent) quand
// l'usage sort de l'ordinaire. Rien n'est jamais bloqué ni dit à l'enfant : ce sont des signaux pour les parents.
//
//   - threshold « day|min|seuil »    : le temps du jour atteint le seuil réglé
//   - threshold « streak|jours|seuil » : le seuil est atteint depuis N jours de suite (aujourd'hui compris)
//   - anomaly   « heavy|min|moyenne » : au moins deux fois la moyenne des 14 derniers jours (et ≥ 60 min)
//   - anomaly   « night|heure »       : usage de nuit (0 h – 6 h) alors que l'enfant n'y touche jamais d'habitude

// InsightCfg : le réglage (clé « insights »).
type InsightCfg struct {
	Threshold  bool `json:"threshold"`
	DailyMin   int  `json:"dailyMin"`   // 30 à 720
	StreakDays int  `json:"streakDays"` // 0 = pas d'alerte de série ; sinon 2 à 14
	Anomalies  bool `json:"anomalies"`
}

func defaultInsights() InsightCfg { return InsightCfg{DailyMin: 180, StreakDays: 3} }

func (c InsightCfg) valid() bool {
	return c.DailyMin >= 30 && c.DailyMin <= 720 && (c.StreakDays == 0 || (c.StreakDays >= 2 && c.StreakDays <= 14))
}

const (
	insightEvery   = time.Minute // évaluation au plus une fois par minute et par enfant
	anomalyWindow  = 14          // jours de référence
	anomalyMinDays = 5           // jours d'usage nécessaires pour juger « inhabituel »
	anomalyFactor  = 2
	anomalyMinMin  = 60
)

// insightMark : vrai la première fois qu'on note (enfant, jour, genre) ; rien n'est signalé deux fois dans la journée.
func (s *Server) insightMark(childID int64, day, kind string) bool {
	k := strconv.FormatInt(childID, 10) + "|" + day + "|" + kind
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.insightDone[k] {
		return false
	}
	s.insightDone[k] = true
	return true
}

// checkInsights est appelé à chaque mesure ; `counting` : quelque chose est décompté à cet instant.
func (s *Server) checkInsights(c store.Child, now time.Time, counting bool) {
	s.mu.Lock()
	if last, ok := s.insightAt[c.ID]; ok && now.Sub(last) < insightEvery {
		s.mu.Unlock()
		return
	}
	s.insightAt[c.ID] = now
	s.mu.Unlock()

	cfg := defaultInsights()
	if s.st.LoadCfg(c.ID, "insights", &cfg) != nil || (!cfg.Threshold && !cfg.Anomalies) || !cfg.valid() {
		return
	}
	day := now.Format("2006-01-02")
	from := now.AddDate(0, 0, -anomalyWindow).Format("2006-01-02")
	totals, err := s.st.DailyTotals(c.ID, from, day)
	if err != nil {
		return
	}
	today := totals[day]
	if s.dayMode(c.ID, day) == "free" {
		return // jour libre du calendrier : un usage élevé est voulu
	}

	if cfg.Threshold && today >= cfg.DailyMin*60 {
		if s.insightMark(c.ID, day, "threshold") {
			_ = s.st.AddEvent(c.ID, "threshold", "", "day|"+strconv.Itoa(today/60)+"|"+strconv.Itoa(cfg.DailyMin))
		}
		if cfg.StreakDays >= 2 && s.insightMark(c.ID, day, "streak") {
			run := 1
			for d := now.AddDate(0, 0, -1); run < cfg.StreakDays; d = d.AddDate(0, 0, -1) {
				if totals[d.Format("2006-01-02")] < cfg.DailyMin*60 {
					break
				}
				run++
			}
			if run >= cfg.StreakDays {
				_ = s.st.AddEvent(c.ID, "threshold", "", "streak|"+strconv.Itoa(run)+"|"+strconv.Itoa(cfg.DailyMin))
			}
		}
	}
	if !cfg.Anomalies {
		return
	}
	days, sum := 0, 0
	for d, n := range totals {
		if d != day && n > 0 {
			days++
			sum += n
		}
	}
	if days < anomalyMinDays {
		return // pas assez d'historique pour dire ce qui est « inhabituel »
	}
	avg := sum / days
	if today >= anomalyFactor*avg && today >= anomalyMinMin*60 && s.insightMark(c.ID, day, "heavy") {
		_ = s.st.AddEvent(c.ID, "anomaly", "", "heavy|"+strconv.Itoa(today/60)+"|"+strconv.Itoa(avg/60))
	}
	if counting && now.Hour() < 6 && s.insightMark(c.ID, day, "night") {
		if n, err := s.st.NightSeconds(c.ID, from, day); err == nil && n == 0 {
			_ = s.st.AddEvent(c.ID, "anomaly", "", "night|"+strconv.Itoa(now.Hour()))
		}
	}
}

func (s *Server) getInsights(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		fail(w, 400, "id invalide")
		return
	}
	cfg := defaultInsights()
	_ = s.st.LoadCfg(id, "insights", &cfg)
	writeJSON(w, 200, cfg)
}

func (s *Server) putInsights(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	var cfg InsightCfg
	if !ok || readJSON(r, &cfg) != nil || !cfg.valid() {
		fail(w, 400, "réglage invalide")
		return
	}
	if err := s.st.SaveCfg(id, "insights", cfg); err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, cfg)
}
