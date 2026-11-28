//go:build windows

package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows/registry"
)

// Écran d'accès : un écran plein écran, toujours au premier plan, tant que le serveur n'a pas validé l'accès de l'enfant
// (cf. internal/api/gate.go). Le serveur décide ; l'agent n'affiche que ce qu'il lit toutes les 2 s.
//
// IMPORTANT — robustesse :
//   - au démarrage, l'écran apparaît AVANT toute réponse du serveur si le dernier état connu l'exigeait (gate.state) :
//     tuer puis relancer l'agent ne donne pas une minute de bureau libre ;
//   - serveur injoignable : on garde le dernier état connu (accès expiré = bloqué) ; l'enfant peut saisir le code de
//     SECOURS du jour (identique à celui que le parent lit dans son app), qui ouvre 2 h en local ;
//   - le Gestionnaire des tâches est désactivé pendant le blocage (stratégie HKCU de l'enfant), rétabli ensuite ;
//   - la fenêtre ne se ferme pas (Alt+F4 ignoré) et se replace au premier plan toutes les 500 ms.

const (
	wmApp         uintptr = 0x8000 // message interne : montrer / cacher la fenêtre
	gatePoll              = 2 * time.Second
	gateOfflineMn         = 120 // minutes d'accès accordées par un code de secours saisi hors-ligne
)

// Palette de l'app (thème sombre) : fond, carte, bordure, texte, accent ambre, états.
var (
	procRegisterClassExW  = user32.NewProc("RegisterClassExW")
	procCreateWindowExW   = user32.NewProc("CreateWindowExW")
	procDefWindowProcW    = user32.NewProc("DefWindowProcW")
	procGetMessageW       = user32.NewProc("GetMessageW")
	procTranslateMessage  = user32.NewProc("TranslateMessage")
	procDispatchMessageW  = user32.NewProc("DispatchMessageW")
	procPostMessageW      = user32.NewProc("PostMessageW")
	procSendMessageW      = user32.NewProc("SendMessageW")
	procSetWindowTextW    = user32.NewProc("SetWindowTextW")
	procGetWindowTextLenW = user32.NewProc("GetWindowTextLengthW")
	procGetWindowTextW2   = user32.NewProc("GetWindowTextW")
	procSetWindowPos      = user32.NewProc("SetWindowPos")
	procSetForegroundWin  = user32.NewProc("SetForegroundWindow")
	procSetTimer          = user32.NewProc("SetTimer")
	procGetSystemMetrics  = user32.NewProc("GetSystemMetrics")
	procLoadCursorW       = user32.NewProc("LoadCursorW")
	procEnableWindow      = user32.NewProc("EnableWindow")
	procSetFocus          = user32.NewProc("SetFocus")
	procShowWindowGate    = user32.NewProc("ShowWindow")
	procMoveWindow        = user32.NewProc("MoveWindow")
	procBeginPaint        = user32.NewProc("BeginPaint")
	procEndPaint          = user32.NewProc("EndPaint")
	procFillRect          = user32.NewProc("FillRect")
	procDrawTextW         = user32.NewProc("DrawTextW")
	procInvalidateRect    = user32.NewProc("InvalidateRect")
	procCreateSolidBrush  = gdi32.NewProc("CreateSolidBrush")
	procCreatePen         = gdi32.NewProc("CreatePen")
	procSelectObject      = gdi32.NewProc("SelectObject")
	procGetStockObject    = gdi32.NewProc("GetStockObject")
	procRoundRect         = gdi32.NewProc("RoundRect")
	procEllipse           = gdi32.NewProc("Ellipse")
	procArc               = gdi32.NewProc("Arc")
	procSetTextColor      = gdi32.NewProc("SetTextColor")
	procSetBkColor        = gdi32.NewProc("SetBkColor")
	procSetBkMode         = gdi32.NewProc("SetBkMode")
	procCreateFontW       = gdi32.NewProc("CreateFontW")

	cBg     = rgb(32, 32, 32)    // fond (--background)
	cCard   = rgb(43, 43, 43)    // carte (--card)
	cBorder = rgb(66, 66, 66)    // bordures
	cFg     = rgb(244, 244, 245) // texte
	cMuted  = rgb(161, 161, 170) // texte atténué
	cBrand  = rgb(251, 191, 36)  // accent ambre (--brand)
	cDark   = rgb(24, 24, 27)    // texte sur l'accent
	cOK     = rgb(74, 222, 128)
	cHot    = rgb(248, 113, 113)
)

func rgb(r, g, b uint32) uintptr { return uintptr(r | g<<8 | b<<16) }

type rect struct{ l, t, r, b int32 }

type wndClassEx struct {
	size, style                                     uint32
	wndProc                                         uintptr
	clsExtra, wndExtra                              int32
	instance, icon, cursor, background, menu, class uintptr
	iconSm                                          uintptr
}

type winMsg struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      struct{ x, y int32 }
}

type paintStruct struct {
	hdc     uintptr
	erase   int32
	rc      rect
	restore int32
	inc     int32
	res     [32]byte
}

// drawItem : DRAWITEMSTRUCT (boutons dessinés à la main, aux couleurs de l'app).
type drawItem struct {
	ctlType, ctlID, itemID, action, state uint32
	hwnd, hdc                             uintptr
	rc                                    rect
	data                                  uintptr
}

// Ton d'un message d'état : détermine sa couleur.
type tone int

const (
	toneInfo tone = iota
	toneOK
	toneBad
)

// gateUI : la fenêtre. Tout appel Win32 d'interface se fait sur le fil `run` ; les autres goroutines passent par
// PostMessage / SetWindowText / MoveWindow (sûrs entre fils).
type gateUI struct {
	hwnd, greeting, status, edit, btnAsk, btnCode, label, hint uintptr
	brush, brushCard, brushEdit                                uintptr
	fonts                                                      struct{ clock, date, title, body, small, btn, edit, label uintptr }
	cx, cy                                                     int // centre de l'écran principal, relatif à la fenêtre
	sw, sh                                                     int // taille de l'écran principal
	onAsk                                                      func()
	onCode                                                     func(code string)
	ready                                                      chan struct{}
	mu                                                         sync.Mutex
	visible                                                    bool
	card                                                       rect
	tone                                                       tone
	lastCfg                                                    [2]string
	backdrop                                                   atomic.Bool // la fenêtre de l'app est au premier plan : l'écran natif reste dessous
	brushBrand                                                 uintptr
	name                                                       string
}

const (
	idAsk  = 1001
	idCode = 1003
	cardW  = 640
)

func utf16(s string) *uint16  { p, _ := syscall.UTF16PtrFromString(s); return p }
func textOf(s string) uintptr { return uintptr(unsafe.Pointer(utf16(s))) }

func newGateUI(onAsk func(), onCode func(string)) *gateUI {
	g := &gateUI{onAsk: onAsk, onCode: onCode, ready: make(chan struct{})}
	go g.run()
	<-g.ready
	return g
}

func (g *gateUI) run() {
	runtime.LockOSThread()
	hinst, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetModuleHandleW").Call(0)
	g.brush, _, _ = procCreateSolidBrush.Call(cBg)
	g.brushCard, _, _ = procCreateSolidBrush.Call(cCard)
	g.brushEdit, _, _ = procCreateSolidBrush.Call(cDark)
	g.brushBrand, _, _ = procCreateSolidBrush.Call(cBrand)
	cursor, _, _ := procLoadCursorW.Call(0, 32512) // IDC_ARROW
	class := utf16("SeurantaGate")
	wc := wndClassEx{wndProc: syscall.NewCallback(g.wndProc), instance: hinst, cursor: cursor, background: g.brush, class: uintptr(unsafe.Pointer(class))}
	wc.size = uint32(unsafe.Sizeof(wc))
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	vx, _, _ := procGetSystemMetrics.Call(76) // SM_XVIRTUALSCREEN
	vy, _, _ := procGetSystemMetrics.Call(77)
	vw, _, _ := procGetSystemMetrics.Call(78)
	vh, _, _ := procGetSystemMetrics.Call(79)
	pw, _, _ := procGetSystemMetrics.Call(0) // écran principal : où centrer la carte
	ph, _, _ := procGetSystemMetrics.Call(1)
	g.sw, g.sh = int(pw), int(ph)
	g.cx, g.cy = int(pw)/2-int(vx), int(ph)/2-int(vy)
	// WS_POPUP ; WS_EX_TOPMOST | WS_EX_TOOLWINDOW (pas de bouton dans la barre des tâches)
	g.hwnd, _, _ = procCreateWindowExW.Call(0x88, uintptr(unsafe.Pointer(class)), textOf("Seuranta"), 0x80000000, vx, vy, vw, vh, 0, 0, hinst, 0)

	font := func(h int, weight int) uintptr {
		f, _, _ := procCreateFontW.Call(uintptr(-h), 0, 0, 0, uintptr(weight), 0, 0, 0, 1, 0, 0, 5, 0, textOf("Segoe UI"))
		return f
	}
	g.fonts.clock, g.fonts.date = font(56, 300), font(18, 400)
	g.fonts.title, g.fonts.body, g.fonts.small = font(30, 700), font(17, 400), font(14, 400)
	g.fonts.btn, g.fonts.edit, g.fonts.label = font(17, 700), font(26, 700), font(15, 400)
	child := func(class string, style uintptr, id uintptr, f uintptr) uintptr {
		hw, _, _ := procCreateWindowExW.Call(0, textOf(class), textOf(""), 0x50000000|style, 0, 0, 10, 10, g.hwnd, id, hinst, 0)
		procSendMessageW.Call(hw, 0x30, f, 1) // WM_SETFONT
		return hw
	}
	g.greeting = child("STATIC", 1, 0, g.fonts.title) // SS_CENTER
	g.status = child("STATIC", 1, 0, g.fonts.body)
	g.btnAsk = child("BUTTON", 0xB, idAsk, g.fonts.btn) // BS_OWNERDRAW
	g.label = child("STATIC", 1, 0, g.fonts.label)
	g.edit = child("EDIT", 0x800000|1|0x2000, 0, g.fonts.edit) // WS_BORDER | ES_CENTER | ES_NUMBER
	procSendMessageW.Call(g.edit, 0xC5, 8, 0)                  // EM_LIMITTEXT
	g.btnCode = child("BUTTON", 0xB, idCode, g.fonts.btn)
	g.hint = child("STATIC", 1, 0, g.fonts.small)
	procSetWindowTextW.Call(g.btnAsk, textOf("Demander l'accès à mes parents"))
	procSetWindowTextW.Call(g.btnCode, textOf("Déverrouiller"))
	procSetWindowTextW.Call(g.hint, textOf("Code oublié ? Demande à tes parents."))
	procSetWindowTextW.Call(g.greeting, textOf("Ton ordinateur est verrouillé"))
	g.layout(true, true)

	procSetTimer.Call(g.hwnd, 1, 500, 0)
	close(g.ready)
	var m winMsg
	for {
		r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		if m.message == 0x100 && m.wParam == 0x0D && m.hwnd == g.edit { // Entrée dans le champ : valider
			go g.onCode(g.code())
			continue
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
}

// layout place les contrôles dans la carte selon ce qui est offert (bouton « demander », champ de code) et
// ajuste la hauteur de la carte pour qu'elle reste centrée.
func (g *gateUI) layout(canRequest, hasCode bool) {
	const pad = 52
	h := 250 // visuel + salutation + message
	if canRequest {
		h += 52 + 28
	}
	if hasCode {
		h += 26 + 8 + 48 + 14 + 48 + 20 + 22
	}
	h += pad
	top := g.cy - h/2
	left := g.cx - cardW/2
	g.mu.Lock()
	g.card = rect{int32(left), int32(top), int32(left + cardW), int32(top + h)}
	g.mu.Unlock()

	move := func(hw uintptr, x, y, w, hh int) {
		procMoveWindow.Call(hw, uintptr(x), uintptr(y), uintptr(w), uintptr(hh), 1)
	}
	y := top + 150
	move(g.greeting, left+20, y, cardW-40, 48)
	move(g.status, left+40, y+54, cardW-80, 56)
	y += 54 + 56 + 24
	if canRequest {
		move(g.btnAsk, g.cx-190, y, 380, 52)
		y += 52 + 28
	}
	if hasCode {
		move(g.label, left+30, y, cardW-60, 26)
		move(g.edit, g.cx-120, y+34, 240, 48)
		move(g.btnCode, g.cx-120, y+34+48+14, 240, 48)
		move(g.hint, left+30, y+34+48+14+48+20, cardW-60, 22)
	}
	procInvalidateRect.Call(g.hwnd, 0, 1)
}

func (g *gateUI) fill(hdc uintptr, r rect, brush uintptr) {
	procFillRect.Call(hdc, uintptr(unsafe.Pointer(&r)), brush)
}

func (g *gateUI) text(hdc uintptr, s string, r rect, font, color uintptr, flags uintptr) {
	old, _, _ := procSelectObject.Call(hdc, font)
	procSetTextColor.Call(hdc, color)
	procDrawTextW.Call(hdc, textOf(s), ^uintptr(0), uintptr(unsafe.Pointer(&r)), flags|0x800) // DT_NOPREFIX
	procSelectObject.Call(hdc, old)
}

// roundRect : rectangle arrondi, rempli de `fill` (0 = sans remplissage), bordure `border` (0 = aucune).
func (g *gateUI) roundRect(hdc uintptr, r rect, radius int, fill, border uintptr) {
	var br, pen uintptr
	if fill != 0 {
		br, _, _ = procCreateSolidBrush.Call(fill)
	} else {
		br, _, _ = procGetStockObject.Call(5) // NULL_BRUSH
	}
	if border != 0 {
		pen, _, _ = procCreatePen.Call(0, 1, border)
	} else {
		pen, _, _ = procCreatePen.Call(0, 1, fill)
	}
	ob, _, _ := procSelectObject.Call(hdc, br)
	op, _, _ := procSelectObject.Call(hdc, pen)
	procRoundRect.Call(hdc, uintptr(r.l), uintptr(r.t), uintptr(r.r), uintptr(r.b), uintptr(radius), uintptr(radius))
	procSelectObject.Call(hdc, ob)
	procSelectObject.Call(hdc, op)
	procDeleteObject.Call(pen)
	if fill != 0 {
		procDeleteObject.Call(br)
	}
}

// paint dessine le fond : horloge, carte, pastille « cadenas », pied de page.
func (g *gateUI) paint(hwnd uintptr) {
	var ps paintStruct
	hdc, _, _ := procBeginPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
	procSetBkMode.Call(hdc, 1) // TRANSPARENT
	g.mu.Lock()
	card := g.card
	g.mu.Unlock()
	now := time.Now()
	months := []string{"janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"}
	days := []string{"dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"}
	ox, oy := g.cx-g.sw/2, g.cy-g.sh/2 // origine de l'écran principal dans la fenêtre
	g.text(hdc, now.Format("15:04"), rect{int32(ox + 56), int32(oy + 40), int32(ox + 520), int32(oy + 140)}, g.fonts.clock, cFg, 0x20)
	g.text(hdc, fmt.Sprintf("%s %d %s", days[now.Weekday()], now.Day(), months[now.Month()-1]), rect{int32(ox + 62), int32(oy + 138), int32(ox + 520), int32(oy + 172)}, g.fonts.date, cMuted, 0x20)

	g.roundRect(hdc, card, 24, cCard, cBorder)
	// Pastille ambre avec un cadenas dessiné au trait.
	cxm, top := int32(g.cx), card.t+34
	g.roundRect(hdc, rect{cxm - 52, top, cxm + 52, top + 104}, 104, cBrand, 0)
	pen, _, _ := procCreatePen.Call(0, 6, cDark)
	op, _, _ := procSelectObject.Call(hdc, pen)
	nb, _, _ := procGetStockObject.Call(5)
	ob, _, _ := procSelectObject.Call(hdc, nb)
	procArc.Call(hdc, uintptr(cxm-15), uintptr(top+22), uintptr(cxm+15), uintptr(top+62), uintptr(cxm+15), uintptr(top+42), uintptr(cxm-15), uintptr(top+42)) // anse
	procSelectObject.Call(hdc, ob)
	procSelectObject.Call(hdc, op)
	procDeleteObject.Call(pen)
	g.roundRect(hdc, rect{cxm - 25, top + 44, cxm + 25, top + 80}, 10, cDark, 0)
	g.roundRect(hdc, rect{cxm - 5, top + 54, cxm + 5, top + 64}, 10, cBrand, 0)
	g.fill(hdc, rect{cxm - 2, top + 60, cxm + 2, top + 72}, g.brushBrand) // fente du trou de serrure

	// Pied de page : rappel de qui décide.
	g.text(hdc, "Seuranta · contrôle parental", rect{int32(ox), int32(oy + g.sh - 84), int32(ox + g.sw), int32(oy + g.sh - 56)}, g.fonts.label, cMuted, 1|0x20)
	g.text(hdc, "Ton accès est validé par tes parents ou grâce à tes codes personnels.", rect{int32(ox), int32(oy + g.sh - 58), int32(ox + g.sw), int32(oy + g.sh - 34)}, g.fonts.small, cMuted, 1|0x20)
	procEndPaint.Call(hwnd, uintptr(unsafe.Pointer(&ps)))
}

// drawButton dessine un bouton aux couleurs de l'app : plein ambre (valider), contour ambre (demander), gris si inactif.
func (g *gateUI) drawButton(di *drawItem) {
	disabled := di.state&4 != 0
	pressed := di.state&1 != 0
	fill, border, fg := cBrand, uintptr(0), cDark
	if di.ctlID == idAsk {
		fill, border, fg = cCard, cBrand, cBrand
	}
	if disabled {
		fill, border, fg = cCard, cBorder, cMuted
	} else if pressed {
		fill = rgb(217, 160, 20)
		if di.ctlID == idAsk {
			fill, fg = rgb(60, 52, 28), cBrand
		}
	}
	procSetBkMode.Call(di.hdc, 1)
	g.fill(di.hdc, di.rc, g.brushCard) // coins : fond de la carte
	g.roundRect(di.hdc, di.rc, 14, fill, border)
	n, _, _ := procGetWindowTextLenW.Call(di.hwnd)
	buf := make([]uint16, n+1)
	procGetWindowTextW2.Call(di.hwnd, uintptr(unsafe.Pointer(&buf[0])), n+1)
	g.text(di.hdc, syscall.UTF16ToString(buf), di.rc, g.fonts.btn, fg, 1|4|0x20)
}

func (g *gateUI) wndProc(hwnd, msg, wparam, lparam uintptr) uintptr {
	switch msg {
	case 0x10: // WM_CLOSE : l'écran d'accès ne se ferme pas
		return 0
	case 0x112: // WM_SYSCOMMAND : ni Alt+F4 ni menu système
		if wparam&0xFFF0 == 0xF060 {
			return 0
		}
	case 0x0F: // WM_PAINT
		g.paint(hwnd)
		return 0
	case 0x2B: // WM_DRAWITEM : nos boutons
		g.drawButton((*drawItem)(*(*unsafe.Pointer)(unsafe.Pointer(&lparam)))) // lparam est un pointeur fourni par Windows
		return 1
	case 0x111: // WM_COMMAND
		switch wparam & 0xFFFF {
		case idAsk:
			go g.onAsk()
		case idCode:
			go g.onCode(g.code())
		}
		return 0
	case 0x113: // WM_TIMER : se replace au premier plan, rafraîchit l'heure
		g.mu.Lock()
		v := g.visible
		g.mu.Unlock()
		if v {
			if !g.backdrop.Load() {
				procSetWindowPos.Call(hwnd, ^uintptr(0), 0, 0, 0, 0, 0x43) // HWND_TOPMOST, SWP_NOMOVE|NOSIZE|SHOWWINDOW
				procSetForegroundWin.Call(hwnd)
			}
			ox, oy := g.cx-g.sw/2, g.cy-g.sh/2
			clock := rect{int32(ox + 40), int32(oy + 30), int32(ox + 540), int32(oy + 180)}
			procInvalidateRect.Call(hwnd, uintptr(unsafe.Pointer(&clock)), 1)
		}
		return 0
	case 0x138, 0x133, 0x135: // WM_CTLCOLORSTATIC / EDIT / BTN
		hdc := wparam
		switch lparam {
		case g.edit:
			procSetBkColor.Call(hdc, cDark)
			procSetTextColor.Call(hdc, cFg)
			return g.brushEdit
		case g.status:
			g.mu.Lock()
			t := g.tone
			g.mu.Unlock()
			col := cMuted
			if t == toneOK {
				col = cOK
			} else if t == toneBad {
				col = cHot
			}
			procSetBkColor.Call(hdc, cCard)
			procSetTextColor.Call(hdc, col)
		case g.greeting:
			procSetBkColor.Call(hdc, cCard)
			procSetTextColor.Call(hdc, cFg)
		case g.hint:
			procSetBkColor.Call(hdc, cCard)
			procSetTextColor.Call(hdc, cMuted)
		default:
			procSetBkColor.Call(hdc, cCard)
			procSetTextColor.Call(hdc, cFg)
		}
		return g.brushCard
	case wmApp: // 1 = montrer, 0 = cacher
		if wparam == 1 {
			procShowWindowGate.Call(hwnd, 5)
			procSetWindowPos.Call(hwnd, ^uintptr(0), 0, 0, 0, 0, 0x43)
			procSetForegroundWin.Call(hwnd)
			procSetFocus.Call(g.edit)
		} else {
			procShowWindowGate.Call(hwnd, 0)
		}
		return 0
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, msg, wparam, lparam)
	return r
}

func (g *gateUI) code() string {
	n, _, _ := procGetWindowTextLenW.Call(g.edit)
	buf := make([]uint16, n+1)
	procGetWindowTextW2.Call(g.edit, uintptr(unsafe.Pointer(&buf[0])), n+1)
	return strings.TrimSpace(syscall.UTF16ToString(buf))
}

func (g *gateUI) setVisible(v bool) {
	g.mu.Lock()
	changed := g.visible != v
	g.visible = v
	g.mu.Unlock()
	if changed {
		w := uintptr(0)
		if v {
			w = 1
		}
		procPostMessageW.Call(g.hwnd, wmApp, w, 0)
	}
}

func (g *gateUI) isVisible() bool { g.mu.Lock(); defer g.mu.Unlock(); return g.visible }

// setStatus affiche un message d'état (couleur selon le ton) sous la salutation.
func (g *gateUI) setStatus(text string, t tone) {
	g.mu.Lock()
	g.tone = t
	g.mu.Unlock()
	procSetWindowTextW.Call(g.status, textOf(text))
	procInvalidateRect.Call(g.status, 0, 1)
}

// setGreeting : « Salut Léa » quand le prénom est connu.
func (g *gateUI) setGreeting(name string) {
	g.mu.Lock()
	same := g.name == name
	g.name = name
	g.mu.Unlock()
	if same {
		return
	}
	t := "Ton ordinateur est verrouillé"
	if name != "" {
		t = "Salut " + name + " !"
	}
	procSetWindowTextW.Call(g.greeting, textOf(t))
}

// configure adapte l'écran aux méthodes offertes : bouton « demander » et/ou champ de code (libellé vide : pas de champ).
func (g *gateUI) configure(canRequest bool, label string) {
	show := func(h uintptr, on bool) {
		c := uintptr(0)
		if on {
			c = 5
		}
		procShowWindowGate.Call(h, c)
	}
	hasCode := label != ""
	g.mu.Lock()
	same := g.card.b != 0 && g.lastCfg == [2]string{boolStr(canRequest), label}
	g.lastCfg = [2]string{boolStr(canRequest), label}
	g.mu.Unlock()
	if same {
		return
	}
	show(g.btnAsk, canRequest)
	show(g.label, hasCode)
	show(g.edit, hasCode)
	show(g.btnCode, hasCode)
	show(g.hint, hasCode)
	if hasCode {
		procSetWindowTextW.Call(g.label, textOf(label))
	}
	g.layout(canRequest, hasCode)
}

func boolStr(b bool) string {
	if b {
		return "1"
	}
	return "0"
}

func (g *gateUI) clearCode() { procSetWindowTextW.Call(g.edit, textOf("")) }
func (g *gateUI) enableAsk(on bool) {
	v := uintptr(0)
	if on {
		v = 1
	}
	procEnableWindow.Call(g.btnAsk, v)
}

// ---------- état local et logique ----------

type gateLocal struct {
	Enabled bool  `json:"enabled"` // le dernier état connu exigeait un accès validé
	Until   int64 `json:"until"`   // fin du dernier accès accordé (0 : aucun)
}

type gateReply struct {
	Required  bool   `json:"required"`
	Pending   bool   `json:"pending"`
	Until     int64  `json:"until"`
	Message   string `json:"message"`
	ChildName string `json:"childName"`
	Theme     string `json:"theme"`
	// Méthodes offertes par le serveur : bouton « demander » et libellé du champ de code (vide : pas de champ).
	CanRequest bool   `json:"canRequest"`
	CodeLabel  string `json:"codeLabel"`
}

// backupCode : même calcul que le serveur (internal/api/gate.go) : HMAC du jour UTC avec le jeton de l'appareil.
func backupCode(token string, t time.Time) string {
	m := hmac.New(sha256.New, []byte(token))
	m.Write([]byte("gate:" + t.UTC().Format("2006-01-02")))
	return fmt.Sprintf("%06d", binary.BigEndian.Uint32(m.Sum(nil)[:4])%1_000_000)
}

func (a *agent) gateStatePath() string {
	exe, _ := os.Executable()
	return filepath.Join(filepath.Dir(exe), "gate.state")
}

func (a *agent) loadGate() (g gateLocal) {
	if b, err := os.ReadFile(a.gateStatePath()); err == nil {
		_ = json.Unmarshal(b, &g)
	}
	return g
}

// saveGate : best effort — en installation protégée, seul gate.state (comme agent.log) est inscriptible par l'enfant.
func (a *agent) saveGate(g gateLocal) {
	b, _ := json.Marshal(g)
	_ = os.WriteFile(a.gateStatePath(), b, 0o644)
}

func (a *agent) gateCall(method, path string, body any) (gateReply, int, error) {
	var rd *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	} else {
		rd = bytes.NewReader(nil)
	}
	req, err := http.NewRequest(method, strings.TrimRight(a.cfg.Server, "/")+path, rd)
	if err != nil {
		return gateReply{}, 0, err
	}
	req.Header.Set("X-Device-Token", a.cfg.Token)
	req.Header.Set("Content-Type", "application/json")
	res, err := a.http.Do(req)
	if err != nil {
		return gateReply{}, 0, err
	}
	defer res.Body.Close()
	var out gateReply
	_ = json.NewDecoder(res.Body).Decode(&out)
	return out, res.StatusCode, nil
}

// setTaskMgr : désactive / rétablit le Gestionnaire des tâches pour l'utilisateur courant (stratégie HKCU).
func setTaskMgr(disabled bool) {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Policies\System`, registry.SET_VALUE)
	if err != nil {
		return
	}
	defer k.Close()
	if disabled {
		_ = k.SetDWordValue("DisableTaskMgr", 1)
	} else {
		_ = k.DeleteValue("DisableTaskMgr")
	}
}

// État local de l'accès (dernier état connu), partagé entre la boucle et le relais de la page HTML (hors-ligne).
var (
	gateMu        sync.Mutex
	gateSt        gateLocal
	gateLastName  string // prénom vu pour la dernière fois, pour saluer l'enfant même serveur injoignable
	gateLastTheme string // thème vu pour la dernière fois (l'écran garde son apparence hors-ligne)
)

// applyGate retient l'état que vient de donner le serveur (et le persiste : il sert au prochain démarrage).
func (a *agent) applyGate(r gateReply) {
	gateMu.Lock()
	defer gateMu.Unlock()
	switch {
	case r.Required:
		gateSt = gateLocal{Enabled: true}
	case r.Until > 0:
		gateSt = gateLocal{Enabled: true, Until: r.Until}
	default:
		gateSt = gateLocal{}
	}
	if r.ChildName != "" {
		gateLastName = r.ChildName
		gateLastTheme = r.Theme
	}
	a.saveGate(gateSt)
}

// gateOfflineStatus : l'état vu par la page HTML quand le serveur est injoignable — dernier état connu (accès expiré =
// bloqué) ; seul le code de secours du jour permet de continuer.
func (a *agent) gateOfflineStatus() gateReply {
	gateMu.Lock()
	defer gateMu.Unlock()
	if !gateSt.Enabled || gateSt.Until > time.Now().Unix() {
		return gateReply{Until: gateSt.Until}
	}
	return gateReply{Required: true, ChildName: gateLastName, Theme: gateLastTheme, Message: "Serveur injoignable : seul le code de secours fonctionne pour l'instant.",
		CodeLabel: "Saisis le code de secours donné par tes parents :"}
}

// gateOfflineCode : accepte le code de secours du jour (ou d'hier, autour de minuit UTC) quand le serveur est injoignable.
func (a *agent) gateOfflineCode(code string) bool {
	now := time.Now()
	if len(code) != 6 || (code != backupCode(a.cfg.Token, now) && code != backupCode(a.cfg.Token, now.Add(-24*time.Hour))) {
		return false
	}
	gateMu.Lock()
	gateSt = gateLocal{Enabled: true, Until: now.Add(gateOfflineMn * time.Minute).Unix()}
	a.saveGate(gateSt)
	gateMu.Unlock()
	log.Println("accès : code de secours accepté (hors-ligne)")
	return true
}

// gateLoop : lit l'état d'accès toutes les 2 s et montre / cache l'écran.
//
// UN SEUL écran à la fois : la fenêtre HTML (gate_web_windows.go) est l'écran normal, y compris serveur injoignable (le
// relais y gère le code de secours). L'écran NATIF n'apparaît que si la fenêtre HTML est impossible sur ce PC (WebView2
// absent, page non embarquée, plantages répétés) ou qu'elle n'est pas là 6 s après le début du blocage.
func (a *agent) gateLoop() {
	gateMu.Lock()
	gateSt = a.loadGate()
	startRequired := gateSt.Enabled && gateSt.Until <= time.Now().Unix()
	gateMu.Unlock()
	var ui *gateUI
	var offline bool
	win := &appGate{}
	var requiredSince time.Time
	tmOff := false
	ui = newGateUI(
		func() { // « Demander l'accès » (écran natif)
			r, _, err := a.gateCall("POST", "/api/agent/gate/request", nil)
			if err != nil {
				ui.setStatus("Serveur injoignable : utilise le code de secours.", toneBad)
				return
			}
			a.applyGate(r)
			ui.setStatus("Demande envoyée. En attente de tes parents…", toneOK)
			ui.enableAsk(false)
		},
		func(code string) { // code à usage unique, personnel ou de secours (écran natif)
			if len(code) < 4 || len(code) > 8 {
				ui.setStatus("Saisis ton code (4 à 8 chiffres).", toneBad)
				return
			}
			r, status, err := a.gateCall("POST", "/api/agent/gate/code", map[string]string{"code": code})
			switch {
			case err != nil:
				if a.gateOfflineCode(code) {
					ui.clearCode()
				} else {
					ui.setStatus("Code incorrect. Réessaie.", toneBad)
				}
			case status == 200:
				a.applyGate(r)
				ui.clearCode()
			case status == 429:
				ui.setStatus("Trop d'essais : réessaie dans quelques minutes.", toneBad)
			default:
				ui.setStatus("Code incorrect. Réessaie.", toneBad)
			}
		},
	)

	// Avant toute réponse du serveur : si le dernier état connu exigeait l'accès, la fenêtre s'ouvre tout de suite.
	if startRequired {
		setTaskMgr(true)
		tmOff = true
		requiredSince = time.Now()
		win.ensure(a, true, true)
	}
	for {
		r, status, err := a.gateCall("GET", "/api/agent/gate", nil)
		var required bool
		switch {
		case err != nil || status != 200:
			offline = true
			off := a.gateOfflineStatus()
			required = off.Required
		default:
			offline = false
			required = r.Required
			a.applyGate(r)
			ui.setGreeting(r.ChildName)
		}
		if required && requiredSince.IsZero() {
			requiredSince = time.Now()
		}
		if !required {
			requiredSince = time.Time{}
		}
		win.ensure(a, required, true)

		if required && !tmOff {
			setTaskMgr(true) // Gestionnaire des tâches désactivé pendant le blocage, quel que soit l'écran
			tmOff = true
			log.Println("accès : blocage actif")
		}
		showNative := required && (!win.usable() || (!win.alive() && time.Since(requiredSince) > 6*time.Second))
		if showNative {
			if !ui.isVisible() {
				ui.clearCode()
				ui.enableAsk(true)
				log.Println("accès : écran natif de secours affiché")
			}
			switch {
			case offline:
				ui.configure(false, "Saisis le code de secours donné par tes parents :")
				ui.setStatus("Serveur injoignable : seul le code de secours fonctionne pour l'instant.", toneBad)
			case r.Pending:
				ui.configure(r.CanRequest, r.CodeLabel)
				ui.setStatus("Demande envoyée. En attente de tes parents…", toneOK)
				ui.enableAsk(false)
			default:
				ui.configure(r.CanRequest, r.CodeLabel)
				ui.setStatus(r.Message, toneInfo)
				ui.enableAsk(true)
			}
			ui.setVisible(true)
		} else if ui.isVisible() {
			ui.setVisible(false)
		}
		if !required && tmOff {
			setTaskMgr(false)
			tmOff = false
			log.Println("accès : validé, blocage levé")
		}
		time.Sleep(gatePoll)
	}
}
