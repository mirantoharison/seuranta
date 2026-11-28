package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

// Pause d'internet : le serveur (parent) demande de couper le réseau de ce PC pendant N minutes (repas, devoirs).
// Réalisée par deux règles du Pare-feu Windows qui bloquent tout trafic SORTANT SAUF vers le serveur Seuranta — l'agent
// doit rester joignable pour recevoir la fin de la pause. Nécessite les droits administrateur ; sans eux, l'échec est
// seulement journalisé (la pause n'a pas lieu, le reste de la surveillance continue).
// IMPORTANT : les règles sont retirées au démarrage de l'agent (reste d'un arrêt brutal) et à l'échéance, par un
// minuteur local : une pause ne peut pas rester coincée si le serveur disparaît.

const (
	netRule4 = "SeurantaNetPause4"
	netRule6 = "SeurantaNetPause6"
)

var (
	netMu    sync.Mutex
	netUntil time.Time
	netTimer *time.Timer
)

func netsh(args ...string) error {
	cmd := exec.Command("netsh", append([]string{"advfirewall", "firewall"}, args...)...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%v: %s", err, string(out))
	}
	return nil
}

// complementRanges : « tout sauf cette adresse IPv4 », au format remoteip de netsh.
func complementRanges(ip net.IP) string {
	v := ip.To4()
	if v == nil {
		return ""
	}
	n := uint32(v[0])<<24 | uint32(v[1])<<16 | uint32(v[2])<<8 | uint32(v[3])
	str := func(x uint32) string { return fmt.Sprintf("%d.%d.%d.%d", x>>24, x>>16&255, x>>8&255, x&255) }
	var parts []string
	if n > 0 {
		parts = append(parts, "0.0.0.0-"+str(n-1))
	}
	if n < 0xFFFFFFFF {
		parts = append(parts, str(n+1)+"-255.255.255.255")
	}
	out := ""
	for i, p := range parts {
		if i > 0 {
			out += ","
		}
		out += p
	}
	return out
}

// netPauseRelease retire les règles (silencieux si elles n'existent pas).
func netPauseRelease() {
	netMu.Lock()
	defer netMu.Unlock()
	netUntil = time.Time{}
	if netTimer != nil {
		netTimer.Stop()
		netTimer = nil
	}
	_ = netsh("delete", "rule", "name="+netRule4)
	_ = netsh("delete", "rule", "name="+netRule6)
}

// isElevated : ce processus a-t-il les droits administrateur (jeton élevé ou SYSTEM) ?
func isElevated() bool { return windows.GetCurrentProcessToken().IsElevated() }

// setNetPause aligne le pare-feu sur la décision du serveur : `want` = couper jusqu'à `untilUnix`.
func setNetPause(server string, want bool, untilUnix int64) {
	want = want && untilUnix > time.Now().Unix()
	netMu.Lock()
	active := !netUntil.IsZero()
	netMu.Unlock()
	switch {
	case want && !active:
		u, err := url.Parse(server)
		if err != nil {
			return
		}
		ips, err := net.LookupIP(u.Hostname())
		var srv net.IP
		for _, ip := range ips {
			if ip.To4() != nil {
				srv = ip
				break
			}
		}
		if err != nil || srv == nil {
			log.Printf("pause internet : adresse du serveur introuvable (%v)", err)
			return
		}
		netPauseRelease()
		if err := netsh("add", "rule", "name="+netRule4, "dir=out", "action=block", "enable=yes", "profile=any", "remoteip="+complementRanges(srv)); err != nil {
			log.Printf("pause internet impossible (droits administrateur ?): %v", err)
			return
		}
		_ = netsh("add", "rule", "name="+netRule6, "dir=out", "action=block", "enable=yes", "profile=any", "remoteip=2000::/3")
		until := time.Unix(untilUnix, 0)
		netMu.Lock()
		netUntil = until
		netTimer = time.AfterFunc(time.Until(until), netPauseRelease)
		netMu.Unlock()
		log.Printf("pause internet jusqu'à %s", until.Format("15:04"))
	case !want && active:
		netPauseRelease()
		log.Printf("pause internet terminée")
	}
}

// applyNetPause : appelé à chaque réponse du serveur. Sans droits administrateur (cas normal : enfant en compte
// standard) il ne fait rien — c'est l'assistant SYSTEM (`-netguard`) qui applique la pause.
func (a *agent) applyNetPause(r heartbeatResp) {
	if isElevated() {
		setNetPause(a.cfg.Server, r.NetPause, r.NetUntil)
	}
}

// runNetGuard : assistant réseau, lancé en SYSTEM par la tâche planifiée « SeurantaNetGuard » (install.ps1 -Protected).
// Il ne mesure rien et n'affiche rien : il demande au serveur (route légère /api/agent/netpause, sans effet sur le
// décompte) si internet doit être coupé, et applique les règles du pare-feu. L'enfant, en compte standard, ne peut ni
// l'arrêter ni modifier son exécutable (répertoire en lecture seule pour lui).
func runNetGuard(cfg config, dir string) int {
	if f, err := os.OpenFile(filepath.Join(dir, "netguard.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
		defer f.Close()
		log.SetOutput(f)
	}
	if !isElevated() {
		log.Println("netguard : droits administrateur absents, arrêt")
		return 1
	}
	log.Printf("netguard démarré, serveur=%s", cfg.Server)
	netPauseRelease() // reste d'une pause interrompue par un arrêt brutal
	client := newHTTPClient(cfg, 8*time.Second)
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		req, err := http.NewRequest("GET", strings.TrimRight(cfg.Server, "/")+"/api/agent/netpause", nil)
		if err == nil {
			req.Header.Set("X-Device-Token", cfg.Token)
			var res *http.Response
			if res, err = client.Do(req); err == nil {
				var st struct {
					Active bool  `json:"active"`
					Until  int64 `json:"until"`
				}
				if res.StatusCode == 200 && json.NewDecoder(res.Body).Decode(&st) == nil {
					setNetPause(cfg.Server, st.Active, st.Until)
				}
				res.Body.Close()
			}
		}
		// Serveur injoignable : on ne touche à rien. Une pause en cours se lève toute seule à son échéance (minuteur).
		select {
		case <-sig:
			netPauseRelease()
			log.Println("netguard arrêté (signal)")
			return 3
		case <-tick.C:
		}
	}
}

// ---- Installation / retrait de l'assistant depuis l'écran enfant (sous validation du parent) ----
//
// L'écran enfant (app Tauri) relance cet exécutable avec « Exécuter en tant qu'administrateur » : Windows demande
// alors les identifiants d'un administrateur (UAC) — c'est le vrai garde-fou, le code parent n'étant qu'une première
// validation dans l'app. Codes de sortie : 0 succès, 2 emplacement non sûr, 3 échec du planificateur, 4 pas administrateur.
//
// IMPORTANT : la tâche SYSTEM exécute CE fichier. S'il était modifiable par l'enfant (ex. %LOCALAPPDATA%), il pourrait
// le remplacer et obtenir SYSTEM. On refuse donc tout emplacement autre que %ProgramData%\Seuranta\agent, que
// `install.ps1 -Protected` rend en lecture seule pour les comptes standard.

const guardTask = "SeurantaNetGuard"

func safeAgentDir() string {
	return filepath.Join(os.Getenv("ProgramData"), "Seuranta", "agent")
}

func schtasks(args ...string) error {
	cmd := exec.Command("schtasks", args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%v: %s", err, string(out))
	}
	return nil
}

// setupNetGuard crée (remove=false) ou retire (remove=true) la tâche planifiée « SeurantaNetGuard » ; renvoie le code de sortie.
func setupNetGuard(exe string, remove bool) int {
	if !isElevated() {
		return 4
	}
	if !strings.EqualFold(filepath.Clean(filepath.Dir(exe)), filepath.Clean(safeAgentDir())) {
		return 2
	}
	if remove {
		_ = schtasks("/End", "/TN", guardTask)
		_ = schtasks("/Delete", "/TN", guardTask, "/F")
		_ = netsh("delete", "rule", "name="+netRule4)
		_ = netsh("delete", "rule", "name="+netRule6)
		return 0
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(exe), "config.json")); err != nil {
		return 3 // pas de config à côté : l'assistant ne saurait pas quel serveur interroger
	}
	if err := schtasks("/Create", "/TN", guardTask, "/TR", `"`+exe+`" -netguard`, "/SC", "ONSTART", "/RU", "SYSTEM", "/RL", "HIGHEST", "/F"); err != nil {
		return 3
	}
	_ = schtasks("/Run", "/TN", guardTask)
	return 0
}
