//go:build windows

package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	// alertWait : temps laissé à l'écran enfant pour prendre l'alerte avant la fenêtre système. Il lit les alertes
	// toutes les 3 s : 6 s en laissent deux chances, sans trop retarder le secours quand l'app est fermée.
	alertWait = 6 * time.Second
	alertPoll = time.Second
)

// alertTaken : vrai si l'écran enfant a lu l'alerte `id` pendant l'attente. Une erreur réseau compte comme « non » :
// dans le doute, l'enfant doit voir l'alerte.
func (a *agent) alertTaken(id int64) bool {
	deadline := time.Now().Add(alertWait)
	for {
		req, err := http.NewRequest("GET", strings.TrimRight(a.cfg.Server, "/")+"/api/agent/alert-status?id="+strconv.FormatInt(id, 10), nil)
		if err == nil {
			req.Header.Set("X-Device-Token", a.cfg.Token)
			if res, err := a.http.Do(req); err == nil {
				var out struct {
					Delivered bool `json:"delivered"`
				}
				ok := res.StatusCode == 200 && json.NewDecoder(res.Body).Decode(&out) == nil
				res.Body.Close()
				if ok && out.Delivered {
					return true
				}
			}
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(alertPoll)
	}
}
