//go:build windows

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"log"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// Signature matérielle du poste : de quoi reconnaître CET ordinateur parmi ceux où l'enfant se
// connecte (nom, système, processeur, mémoire, modèle). Inventaire seulement : ni fichiers, ni
// logiciels installés, ni adresse MAC. L'identifiant de machine Windows n'est jamais envoyé tel
// quel : il entre dans un hachage, dont on ne garde qu'un extrait.

const (
	deviceReportEvery = 5 * time.Minute // le serveur en déduit « vu pour la dernière fois »
	deviceRetry       = 30 * time.Second
)

var procGlobalMemoryStatusEx = kernel32.NewProc("GlobalMemoryStatusEx")

// deviceInfo : ce que le serveur enregistre (cf. store.Device). Sig = extrait du hachage.
type deviceInfo struct {
	Sig      string `json:"sig"`
	Hostname string `json:"hostname"`
	Username string `json:"username"`
	OS       string `json:"os"`
	CPU      string `json:"cpu"`
	Cores    int    `json:"cores"`
	RAMMB    int    `json:"ramMb"`
	DiskGB   int    `json:"diskGb"`
	Maker    string `json:"maker"`
	Model    string `json:"model"`
}

func regString(root registry.Key, path, name string) string {
	k, err := registry.OpenKey(root, path, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return ""
	}
	defer k.Close()
	v, _, err := k.GetStringValue(name)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(v)
}

func regInt(root registry.Key, path, name string) int {
	k, err := registry.OpenKey(root, path, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return 0
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue(name)
	if err != nil {
		return 0
	}
	return int(v)
}

// osName : « Windows 11 Pro 23H2 (build 22631.3593) ». ProductName dit encore « Windows 10 » sous
// Windows 11 : le numéro de build (≥ 22000) fait foi.
func osName() string {
	const cv = `SOFTWARE\Microsoft\Windows NT\CurrentVersion`
	name := regString(registry.LOCAL_MACHINE, cv, "ProductName")
	build, _ := strconv.Atoi(regString(registry.LOCAL_MACHINE, cv, "CurrentBuild"))
	if build >= 22000 {
		name = strings.Replace(name, "Windows 10", "Windows 11", 1)
	}
	out := name
	if v := regString(registry.LOCAL_MACHINE, cv, "DisplayVersion"); v != "" {
		out += " " + v
	}
	if build > 0 {
		out += " (build " + strconv.Itoa(build)
		if ubr := regInt(registry.LOCAL_MACHINE, cv, "UBR"); ubr > 0 {
			out += "." + strconv.Itoa(ubr)
		}
		out += ")"
	}
	return strings.TrimSpace(out)
}

func totalRAMMB() int {
	type memoryStatusEx struct {
		Length                                                                         uint32
		MemoryLoad                                                                     uint32
		TotalPhys, AvailPhys, TotalPageFile, AvailPageFile, TotalVirtual, AvailVirtual uint64
		AvailExtendedVirtual                                                           uint64
	}
	m := memoryStatusEx{Length: uint32(unsafe.Sizeof(memoryStatusEx{}))}
	if r, _, _ := procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&m))); r == 0 {
		return 0
	}
	return int(m.TotalPhys >> 20)
}

func systemDiskGB() int {
	root := os.Getenv("SystemDrive")
	if root == "" {
		root = "C:"
	}
	p, err := windows.UTF16PtrFromString(root + `\`)
	if err != nil {
		return 0
	}
	var total uint64
	if windows.GetDiskFreeSpaceEx(p, nil, &total, nil) != nil {
		return 0
	}
	return int(total >> 30)
}

// collectDevice lit l'inventaire du poste (registre + quelques appels système, sans droits admin).
func collectDevice() deviceInfo {
	host, _ := os.Hostname()
	const bios = `HARDWARE\DESCRIPTION\System\BIOS`
	d := deviceInfo{
		Hostname: host,
		Username: os.Getenv("USERNAME"),
		OS:       osName(),
		CPU:      strings.Join(strings.Fields(regString(registry.LOCAL_MACHINE, `HARDWARE\DESCRIPTION\System\CentralProcessor\0`, "ProcessorNameString")), " "),
		Cores:    runtime.NumCPU(),
		RAMMB:    totalRAMMB(),
		DiskGB:   systemDiskGB(),
		Maker:    regString(registry.LOCAL_MACHINE, bios, "SystemManufacturer"),
		Model:    regString(registry.LOCAL_MACHINE, bios, "SystemProductName"),
	}
	guid := regString(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Cryptography`, "MachineGuid")
	// IMPORTANT : sans MachineGuid (très rare), le nom d'hôte sert de repli — la signature reste stable.
	if guid == "" {
		guid = "host:" + strings.ToLower(host)
	}
	sum := sha256.Sum256([]byte("seuranta-device-v1|" + guid + "|" + d.CPU + "|" + d.Model))
	d.Sig = hex.EncodeToString(sum[:])[:16]
	return d
}

// reportDevice (goroutine) : annonce le poste au serveur au démarrage puis périodiquement.
// Hors boucle de mesure : un serveur lent ou absent ne retarde jamais le décompte.
func (a *agent) reportDevice() {
	info := collectDevice()
	for {
		wait := deviceReportEvery
		if err := a.postJSON("/api/agent/device", info, &struct{}{}); err != nil {
			log.Printf("signature du poste non envoyée: %v", err)
			wait = deviceRetry
		}
		time.Sleep(wait)
	}
}
