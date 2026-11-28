package api

import (
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"seuranta/internal/store"
)

func fileSize(p string) int64 {
	if fi, err := os.Stat(p); err == nil {
		return fi.Size()
	}
	return 0
}

// lastBackupAt : date (Unix) de la dernière sauvegarde dans le dossier par défaut (backups/ à côté de la base).
func lastBackupAt(dbPath string) int64 {
	t := store.LastBackup(filepath.Join(filepath.Dir(dbPath), "backups"))
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}

func memStats() map[string]any {
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return map[string]any{"allocMb": m.Alloc >> 20, "goroutines": runtime.NumGoroutine()}
}

// lanAddr : une adresse IPv4 privée de ce PC. Virtual : carte réseau de machine virtuelle (VirtualBox, VMware, Hyper-V,
// WSL, Docker…) — elle n'existe que dans le PC, un téléphone ne peut pas la joindre.
type lanAddr struct {
	IP      string
	Iface   string
	Virtual bool
}

// Préfixes d'adresses matérielles (OUI) des cartes virtuelles : plus fiable que le nom, que l'utilisateur ou Windows
// peut avoir changé (« Ethernet 2 » est la carte VirtualBox de ce PC).
var virtualOUI = []string{"0a:00:27", "08:00:27", "00:50:56", "00:0c:29", "00:05:69", "00:15:5d", "00:1c:42", "00:16:3e", "52:54:00"}
var virtualName = []string{"vethernet", "virtualbox", "vbox", "vmware", "vmnet", "hyper-v", "wsl", "docker", "veth", "br-", "virbr", "loopback"}

func isVirtualIface(ifc net.Interface) bool {
	mac := strings.ToLower(ifc.HardwareAddr.String())
	for _, p := range virtualOUI {
		if strings.HasPrefix(mac, p) {
			return true
		}
	}
	n := strings.ToLower(ifc.Name)
	for _, p := range virtualName {
		if strings.Contains(n, p) {
			return true
		}
	}
	return false
}

// lanIPv4 : adresses IPv4 privées de ce PC, les cartes actives uniquement, avec l'indication « virtuelle ».
func lanIPv4() []lanAddr {
	out := []lanAddr{}
	ifaces, err := net.Interfaces()
	if err != nil {
		return out
	}
	for _, ifc := range ifaces {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := ifc.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok {
				if ip := n.IP.To4(); ip != nil && ip.IsPrivate() {
					out = append(out, lanAddr{IP: ip.String(), Iface: ifc.Name, Virtual: isVirtualIface(ifc)})
				}
			}
		}
	}
	return out
}
