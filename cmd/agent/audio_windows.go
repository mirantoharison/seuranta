//go:build windows

package main

import (
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Détection « un son sort réellement de cette application » via WASAPI (sessions audio
// + vu-mètre de crête, par session). Aucune capture du son : on lit seulement un niveau.
//
// IMPORTANT : c'est ce qui distingue une vidéo en lecture d'une vidéo en pause. Le premier
// plan et l'inactivité clavier/souris ne suffisent pas : on regarde un film sans toucher la
// souris, et une vidéo en pause laisse la souris bouger.

var (
	ole32               = windows.NewLazySystemDLL("ole32.dll")
	procCoInitializeEx  = ole32.NewProc("CoInitializeEx")
	procCoUninitialize  = ole32.NewProc("CoUninitialize")
	procCoCreateInst    = ole32.NewProc("CoCreateInstance")
	clsidMMDeviceEnum   = windows.GUID{Data1: 0xBCDE0395, Data2: 0xE52F, Data3: 0x467C, Data4: [8]byte{0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}}
	iidMMDeviceEnum     = windows.GUID{Data1: 0xA95664D2, Data2: 0x9614, Data3: 0x4F35, Data4: [8]byte{0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}}
	iidAudioSessionMgr2 = windows.GUID{Data1: 0x77AA99A0, Data2: 0x1BD6, Data3: 0x484F, Data4: [8]byte{0x8B, 0xC7, 0x2C, 0x65, 0x4C, 0x9A, 0x9B, 0x6F}}
	iidAudioSessionCtl2 = windows.GUID{Data1: 0xBFB7FF88, Data2: 0x7239, Data3: 0x4FC9, Data4: [8]byte{0x8F, 0xA2, 0x07, 0xC9, 0x50, 0xBE, 0x9C, 0x6D}}
	iidAudioMeterInfo   = windows.GUID{Data1: 0xC02216F6, Data2: 0x8C67, Data3: 0x4B5B, Data4: [8]byte{0x9D, 0x00, 0xD0, 0x08, 0xE7, 0x3E, 0x00, 0x64}}
)

const (
	clsctxAll            = 0x17
	coinitMultithreaded  = 0x0
	audioSessionActive   = 1
	vtRelease            = 2
	vtQueryInterface     = 0
	peakAudibleThreshold = 0.0001 // en dessous : silence numérique / bruit de fond
)

// vcall appelle la méthode n°idx de la vtable COM de obj ; true = HRESULT >= 0.
func vcall(obj unsafe.Pointer, idx int, args ...uintptr) (uintptr, bool) {
	vtable := *(*unsafe.Pointer)(obj)
	fn := *(*uintptr)(unsafe.Add(vtable, idx*int(unsafe.Sizeof(uintptr(0)))))
	r, _, _ := syscall.SyscallN(fn, append([]uintptr{uintptr(obj)}, args...)...)
	return r, int32(r) >= 0
}

func release(obj unsafe.Pointer) {
	if obj != nil {
		vcall(obj, vtRelease)
	}
}

func queryInterface(obj unsafe.Pointer, iid *windows.GUID) unsafe.Pointer {
	var out unsafe.Pointer
	if _, ok := vcall(obj, vtQueryInterface, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&out))); !ok {
		return nil
	}
	return out
}

// audibleExes retourne l'ensemble des exécutables (minuscules, sans « .exe ») dont une
// session audio est active ET émet un signal non nul à cet instant. Ensemble vide si WASAPI
// est indisponible : on retombe alors sur la seule détection d'inactivité.
func audibleExes() map[string]bool {
	out := map[string]bool{}
	// IMPORTANT : COM est lié au thread ; sans verrouillage, la goroutine peut changer de
	// thread entre CoInitializeEx et les appels suivants.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if hr, _, _ := procCoInitializeEx.Call(0, coinitMultithreaded); int32(hr) < 0 {
		return out
	}
	defer procCoUninitialize.Call()

	var enum unsafe.Pointer
	if hr, _, _ := procCoCreateInst.Call(uintptr(unsafe.Pointer(&clsidMMDeviceEnum)), 0, clsctxAll,
		uintptr(unsafe.Pointer(&iidMMDeviceEnum)), uintptr(unsafe.Pointer(&enum))); int32(hr) < 0 || enum == nil {
		return out
	}
	defer release(enum)

	var dev unsafe.Pointer // IMMDeviceEnumerator::GetDefaultAudioEndpoint(eRender=0, eMultimedia=1)
	if _, ok := vcall(enum, 4, 0, 1, uintptr(unsafe.Pointer(&dev))); !ok || dev == nil {
		return out
	}
	defer release(dev)

	var mgr unsafe.Pointer // IMMDevice::Activate(IAudioSessionManager2)
	if _, ok := vcall(dev, 3, uintptr(unsafe.Pointer(&iidAudioSessionMgr2)), clsctxAll, 0, uintptr(unsafe.Pointer(&mgr))); !ok || mgr == nil {
		return out
	}
	defer release(mgr)

	var sessions unsafe.Pointer // IAudioSessionManager2::GetSessionEnumerator
	if _, ok := vcall(mgr, 5, uintptr(unsafe.Pointer(&sessions))); !ok || sessions == nil {
		return out
	}
	defer release(sessions)

	var count int32
	if _, ok := vcall(sessions, 3, uintptr(unsafe.Pointer(&count))); !ok {
		return out
	}
	for i := int32(0); i < count; i++ {
		var ctl unsafe.Pointer
		if _, ok := vcall(sessions, 4, uintptr(i), uintptr(unsafe.Pointer(&ctl))); !ok || ctl == nil {
			continue
		}
		if name := audibleSessionExe(ctl); name != "" {
			out[name] = true
		}
		release(ctl)
	}
	return out
}

// audibleSessionExe : nom de l'exécutable de la session si elle est active et audible, sinon "".
func audibleSessionExe(ctl unsafe.Pointer) string {
	var state int32 // IAudioSessionControl::GetState
	if _, ok := vcall(ctl, 3, uintptr(unsafe.Pointer(&state))); !ok || state != audioSessionActive {
		return ""
	}
	meter := queryInterface(ctl, &iidAudioMeterInfo)
	if meter == nil {
		return ""
	}
	defer release(meter)
	var peak float32 // IAudioMeterInformation::GetPeakValue
	if _, ok := vcall(meter, 3, uintptr(unsafe.Pointer(&peak))); !ok || peak < peakAudibleThreshold {
		return ""
	}
	ctl2 := queryInterface(ctl, &iidAudioSessionCtl2)
	if ctl2 == nil {
		return ""
	}
	defer release(ctl2)
	var pid uint32 // IAudioSessionControl2::GetProcessId
	if _, ok := vcall(ctl2, 14, uintptr(unsafe.Pointer(&pid))); !ok || pid == 0 {
		return ""
	}
	return processExeName(pid)
}

func processExeName(pid uint32) string {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return ""
	}
	defer windows.CloseHandle(h)
	buf := make([]uint16, windows.MAX_PATH)
	size := uint32(len(buf))
	if windows.QueryFullProcessImageName(h, 0, &buf[0], &size) != nil {
		return ""
	}
	full := windows.UTF16ToString(buf[:size])
	rememberExePath(full)
	return normalizeExe(full)
}

// normalizeExe : même normalisation que classify.ExeName (minuscules, sans chemin ni « .exe »).
func normalizeExe(path string) string {
	return strings.TrimSuffix(strings.ToLower(filepath.Base(path)), ".exe")
}

// ---------- couper / rétablir le son d'une application (règle « couper le son ») ----------

var iidSimpleAudioVolume = windows.GUID{Data1: 0x87CE5498, Data2: 0x68D6, Data3: 0x44E5, Data4: [8]byte{0x92, 0x15, 0x6D, 0xA4, 0x7E, 0xF8, 0x83, 0xD8}}

// sessionExeName : nom de l'exécutable d'une session audio (quel que soit son niveau sonore), "" si inconnu.
func sessionExeName(ctl unsafe.Pointer) string {
	ctl2 := queryInterface(ctl, &iidAudioSessionCtl2)
	if ctl2 == nil {
		return ""
	}
	defer release(ctl2)
	var pid uint32 // IAudioSessionControl2::GetProcessId
	if _, ok := vcall(ctl2, 14, uintptr(unsafe.Pointer(&pid))); !ok || pid == 0 {
		return ""
	}
	return processExeName(pid)
}

// setMuted applique « muet » (true) ou « son rétabli » (false) aux sessions audio des applis nommées. Les autres
// applis ne sont pas touchées. Sans effet si WASAPI est indisponible.
func setMuted(want map[string]bool) {
	if len(want) == 0 {
		return
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if hr, _, _ := procCoInitializeEx.Call(0, coinitMultithreaded); int32(hr) < 0 {
		return
	}
	defer procCoUninitialize.Call()
	var enum unsafe.Pointer
	if hr, _, _ := procCoCreateInst.Call(uintptr(unsafe.Pointer(&clsidMMDeviceEnum)), 0, clsctxAll,
		uintptr(unsafe.Pointer(&iidMMDeviceEnum)), uintptr(unsafe.Pointer(&enum))); int32(hr) < 0 || enum == nil {
		return
	}
	defer release(enum)
	var dev unsafe.Pointer
	if _, ok := vcall(enum, 4, 0, 1, uintptr(unsafe.Pointer(&dev))); !ok || dev == nil {
		return
	}
	defer release(dev)
	var mgr unsafe.Pointer
	if _, ok := vcall(dev, 3, uintptr(unsafe.Pointer(&iidAudioSessionMgr2)), clsctxAll, 0, uintptr(unsafe.Pointer(&mgr))); !ok || mgr == nil {
		return
	}
	defer release(mgr)
	var sessions unsafe.Pointer
	if _, ok := vcall(mgr, 5, uintptr(unsafe.Pointer(&sessions))); !ok || sessions == nil {
		return
	}
	defer release(sessions)
	var count int32
	if _, ok := vcall(sessions, 3, uintptr(unsafe.Pointer(&count))); !ok {
		return
	}
	for i := int32(0); i < count; i++ {
		var ctl unsafe.Pointer
		if _, ok := vcall(sessions, 4, uintptr(i), uintptr(unsafe.Pointer(&ctl))); !ok || ctl == nil {
			continue
		}
		if mute, ok := want[sessionExeName(ctl)]; ok {
			if vol := queryInterface(ctl, &iidSimpleAudioVolume); vol != nil {
				var m uintptr
				if mute {
					m = 1
				}
				vcall(vol, 5, m, 0) // ISimpleAudioVolume::SetMute(BOOL, LPCGUID)
				release(vol)
			}
		}
		release(ctl)
	}
}
