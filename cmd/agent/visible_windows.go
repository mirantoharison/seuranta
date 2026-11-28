//go:build windows

package main

import (
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Fenêtres réellement visibles à l'écran, par exécutable. Sert à compter une vidéo qui joue
// dans une moitié d'écran (écran partagé) alors qu'une autre appli a le focus.

var (
	dwmapi          = windows.NewLazySystemDLL("dwmapi.dll")
	procDwmGetAttr  = dwmapi.NewProc("DwmGetWindowAttribute")
	procIsIconic    = user32.NewProc("IsIconic")
	procGetWinTextW = user32.NewProc("GetWindowTextW")
	dwmwaCloaked    = uintptr(14)
	enumWanted      map[string]bool // état de l'énumération en cours (agent mono-goroutine pour la mesure)
	enumFound       map[string]visibleWindow
	enumPidExeCache map[uint32]string
	enumWindowsProc = syscall.NewCallback(enumWindowCallback) // créé une fois : le nombre de callbacks est limité
)

type visibleWindow struct {
	hwnd  windows.HWND
	title string
}

func windowTitle(hwnd windows.HWND) string {
	buf := make([]uint16, 256)
	n, _, _ := procGetWinTextW.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if n == 0 {
		return ""
	}
	return windows.UTF16ToString(buf[:n])
}

// isOnScreen : visible, non réduite, et pas « occultée » par Windows (autre bureau virtuel,
// appli UWP suspendue) — une fenêtre cloaked est techniquement visible mais invisible à l'écran.
func isOnScreen(hwnd windows.HWND) bool {
	if !windows.IsWindowVisible(hwnd) {
		return false
	}
	if r, _, _ := procIsIconic.Call(uintptr(hwnd)); r != 0 {
		return false
	}
	var cloaked uint32
	if hr, _, _ := procDwmGetAttr.Call(uintptr(hwnd), dwmwaCloaked, uintptr(unsafe.Pointer(&cloaked)), unsafe.Sizeof(cloaked)); hr == 0 && cloaked != 0 {
		return false
	}
	return true
}

func enumWindowCallback(hwnd, _ uintptr) uintptr {
	h := windows.HWND(hwnd)
	if !isOnScreen(h) {
		return 1
	}
	title := windowTitle(h) // les fenêtres sans titre sont des utilitaires internes, pas une appli regardée
	if title == "" {
		return 1
	}
	var pid uint32
	windows.GetWindowThreadProcessId(h, &pid)
	name, ok := enumPidExeCache[pid]
	if !ok {
		name = processExeName(pid)
		enumPidExeCache[pid] = name
	}
	if !enumWanted[name] {
		return 1
	}
	// EnumWindows parcourt de haut en bas de l'ordre Z : la première fenêtre trouvée est la plus
	// au-dessus, c'est elle qu'on garde (et qu'on fermera si la limite est atteinte).
	if _, seen := enumFound[name]; !seen {
		enumFound[name] = visibleWindow{hwnd: h, title: title}
	}
	return 1
}

// visibleWindowsOf retourne, pour chaque exécutable demandé qui a une fenêtre à l'écran, la
// fenêtre la plus haute. Les exécutables sans fenêtre visible (réduits, en arrière-plan
// invisible) sont absents : un son qui sort d'une appli cachée n'est pas décompté.
func visibleWindowsOf(names map[string]bool) map[string]visibleWindow {
	enumWanted, enumFound, enumPidExeCache = names, map[string]visibleWindow{}, map[uint32]string{}
	if len(names) == 0 {
		return enumFound
	}
	_ = windows.EnumWindows(enumWindowsProc, nil)
	return enumFound
}
