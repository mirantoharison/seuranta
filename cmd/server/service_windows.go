//go:build windows

package main

import (
	"fmt"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

// Service Windows « SeurantaServer » : démarre avec Windows (démarrage automatique différé : réseau prêt), redémarre
// seul après un plantage, s'arrête proprement à la demande du gestionnaire de services (même arrêt que SIGTERM).
//
// Géré par le serveur lui-même : `seuranta-server.exe -svc install|uninstall|start|stop [-addr …] [-tls]`, en
// administrateur. L'app parent relance cet exécutable avec l'élévation de Windows (UAC), c'est le vrai garde-fou.
// Codes de sortie : 0 succès, 2 emplacement non sûr, 3 échec, 4 pas administrateur.
//
// IMPORTANT : le service tourne en SYSTEM et exécute CE fichier. On n'accepte donc que %ProgramData%\Seuranta, qui n'est
// pas modifiable par un compte standard : un exécutable que l'enfant pourrait remplacer lui donnerait SYSTEM.

const (
	serviceName  = "SeurantaServer"
	taskName     = "SeurantaServer" // ancienne installation par tâche planifiée (install.ps1) : retirée à l'installation du service
	firewallRule = "Seuranta serveur (TCP 8731)"
)

type svcHandler struct{ run func() int }

func (h svcHandler) Execute(_ []string, req <-chan svc.ChangeRequest, st chan<- svc.Status) (bool, uint32) {
	st <- svc.Status{State: svc.StartPending}
	done := make(chan int, 1)
	go func() { done <- h.run() }()
	st <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for {
		select {
		case c := <-req:
			switch c.Cmd {
			case svc.Interrogate:
				st <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				st <- svc.Status{State: svc.StopPending}
				close(stopCh)
				select {
				case <-done:
				case <-time.After(10 * time.Second):
				}
				return false, 0
			}
		case code := <-done: // le serveur s'est arrêté seul (erreur d'écoute…) : code non nul = échec, le gestionnaire le relancera
			if code == 0 || code == 3 {
				return false, 0
			}
			return true, uint32(code)
		}
	}
}

// runAsService : appelé quand le gestionnaire de services lance l'exécutable (option -service).
func runAsService(run func() int) int {
	if err := svc.Run(serviceName, svcHandler{run}); err != nil {
		log.Println("service:", err)
		return 4
	}
	return 0
}

func isElevated() bool { return windows.GetCurrentProcessToken().IsElevated() }

func quiet(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return cmd.Run()
}

func portOf(addr string) string {
	if _, p, err := net.SplitHostPort(addr); err == nil {
		return p
	}
	return "8731"
}

// serviceCommand exécute une opération sur le service ; renvoie le code de sortie du processus.
func serviceCommand(action, exe, addr string, tls bool) int {
	if !isElevated() {
		return 4
	}
	if action == "install" {
		if !strings.EqualFold(filepath.Clean(filepath.Dir(exe)), filepath.Clean(filepath.Join(os.Getenv("ProgramData"), "Seuranta"))) {
			return 2
		}
	}
	m, err := mgr.Connect()
	if err != nil {
		return 3
	}
	defer m.Disconnect()
	existing, _ := m.OpenService(serviceName)
	if existing != nil {
		defer existing.Close()
	}
	stopAndWait := func(s *mgr.Service) {
		if st, err := s.Control(svc.Stop); err == nil {
			for i := 0; i < 40 && st.State != svc.Stopped; i++ {
				time.Sleep(250 * time.Millisecond)
				if st, err = s.Query(); err != nil {
					break
				}
			}
		}
	}
	switch action {
	case "install":
		if existing != nil { // mise à jour : on remplace l'ancienne définition
			stopAndWait(existing)
			if err := existing.Delete(); err != nil {
				return 3
			}
			existing.Close()
			existing = nil
			time.Sleep(time.Second)
		}
		// Ancienne installation par tâche planifiée : on la retire (deux serveurs se disputeraient le port).
		_ = quiet("schtasks", "/End", "/TN", taskName)
		_ = quiet("schtasks", "/Delete", "/TN", taskName, "/F")
		args := []string{"-service", "-addr", addr}
		if tls {
			args = append(args, "-tls")
		}
		s, err := m.CreateService(serviceName, exe, mgr.Config{
			DisplayName: "Seuranta (serveur de contrôle parental)", Description: "Serveur Seuranta : mesure, limites et API de l'app parent.",
			StartType: mgr.StartAutomatic, DelayedAutoStart: true,
		}, args...)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 3
		}
		defer s.Close()
		_ = s.SetRecoveryActions([]mgr.RecoveryAction{{Type: mgr.ServiceRestart, Delay: 15 * time.Second}, {Type: mgr.ServiceRestart, Delay: time.Minute}, {Type: mgr.ServiceRestart, Delay: 5 * time.Minute}}, 86400)
		_ = s.SetRecoveryActionsOnNonCrashFailures(true)
		_ = quiet("netsh", "advfirewall", "firewall", "delete", "rule", "name="+firewallRule)
		if !strings.HasPrefix(addr, "127.") && !strings.HasPrefix(addr, "localhost") {
			_ = quiet("netsh", "advfirewall", "firewall", "add", "rule", "name="+firewallRule, "dir=in", "action=allow", "protocol=TCP", "localport="+portOf(addr), "profile=private")
		}
		if err := s.Start(); err != nil {
			return 3
		}
		return 0
	case "uninstall":
		if existing != nil {
			stopAndWait(existing)
			if err := existing.Delete(); err != nil {
				return 3
			}
		}
		_ = quiet("netsh", "advfirewall", "firewall", "delete", "rule", "name="+firewallRule)
		return 0
	case "start":
		if existing == nil || existing.Start() != nil {
			return 3
		}
		return 0
	case "stop":
		if existing == nil {
			return 3
		}
		stopAndWait(existing)
		return 0
	}
	return 3
}
