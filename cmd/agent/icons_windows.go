//go:build windows

package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"log"
	"net/http"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Icônes des applications : extraites de l'exécutable (PNG 48×48), envoyées UNE fois au serveur
// (qui les garde pour tous les écrans). L'agent ne dépose que ce que le serveur n'a pas encore :
// d'abord « check » (noms vus → manquants), puis le dépôt des seules icônes manquantes.

const (
	iconSize     = 48
	iconBatch    = 20 // doit rester ≤ api.maxIconPut
	iconNamesMax = 60 // doit rester ≤ api.maxIconQuery
)

var (
	gdi32                   = windows.NewLazySystemDLL("gdi32.dll")
	procPrivateExtractIcons = user32.NewProc("PrivateExtractIconsW")
	procExtractIconEx       = windows.NewLazySystemDLL("shell32.dll").NewProc("ExtractIconExW")
	procGetIconInfo         = user32.NewProc("GetIconInfo")
	procDestroyIcon         = user32.NewProc("DestroyIcon")
	procGetDC               = user32.NewProc("GetDC")
	procReleaseDC           = user32.NewProc("ReleaseDC")
	procGetObject           = gdi32.NewProc("GetObjectW")
	procGetDIBits           = gdi32.NewProc("GetDIBits")
	procDeleteObject        = gdi32.NewProc("DeleteObject")
)

// exePaths : nom normalisé → chemin complet vu au premier plan / en son. La mesure ne garde que le
// nom ; le chemin est nécessaire pour lire l'icône.
var exePaths sync.Map

func rememberExePath(path string) {
	if path != "" {
		exePaths.Store(normalizeExe(path), path)
	}
}

// ---------- extraction ----------

type iconInfo struct {
	fIcon    int32
	xHotspot uint32
	yHotspot uint32
	hbmMask  uintptr
	hbmColor uintptr
}

type bitmap struct {
	bmType       int32
	bmWidth      int32
	bmHeight     int32
	bmWidthBytes int32
	bmPlanes     uint16
	bmBitsPixel  uint16
	bmBits       uintptr
}

type bitmapInfoHeader struct {
	biSize          uint32
	biWidth         int32
	biHeight        int32
	biPlanes        uint16
	biBitCount      uint16
	biCompression   uint32
	biSizeImage     uint32
	biXPelsPerMeter int32
	biYPelsPerMeter int32
	biClrUsed       uint32
	biClrImportant  uint32
}

// loadIcon retourne un HICON de l'exécutable (taille la plus proche de iconSize).
func loadIcon(path string) (uintptr, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return 0, err
	}
	var h uintptr
	var id uint32
	// PrivateExtractIconsW choisit la meilleure taille ; ExtractIconExW (32 px) sert de repli.
	n, _, _ := procPrivateExtractIcons.Call(uintptr(unsafe.Pointer(p)), 0, iconSize, iconSize,
		uintptr(unsafe.Pointer(&h)), uintptr(unsafe.Pointer(&id)), 1, 0)
	if n != 0 && n != 0xFFFFFFFF && h != 0 {
		return h, nil
	}
	h = 0
	n, _, _ = procExtractIconEx.Call(uintptr(unsafe.Pointer(p)), 0, uintptr(unsafe.Pointer(&h)), 0, 1)
	if n == 0 || n == 0xFFFFFFFF || h == 0 {
		return 0, errors.New("aucune icône")
	}
	return h, nil
}

// bitmapBits lit les pixels d'un bitmap en BGRA 32 bits, de haut en bas.
func bitmapBits(dc, hbm uintptr, w, h int) ([]byte, bool) {
	hdr := bitmapInfoHeader{biSize: uint32(unsafe.Sizeof(bitmapInfoHeader{})), biWidth: int32(w), biHeight: -int32(h), biPlanes: 1, biBitCount: 32}
	buf := make([]byte, w*h*4)
	r, _, _ := procGetDIBits.Call(dc, hbm, 0, uintptr(h), uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&hdr)), 0)
	return buf, r != 0
}

// exeIconPNG extrait l'icône d'un exécutable et l'encode en PNG.
func exeIconPNG(path string) ([]byte, error) {
	hicon, err := loadIcon(path)
	if err != nil {
		return nil, err
	}
	defer procDestroyIcon.Call(hicon)

	var ii iconInfo
	if r, _, _ := procGetIconInfo.Call(hicon, uintptr(unsafe.Pointer(&ii))); r == 0 {
		return nil, errors.New("GetIconInfo")
	}
	defer func() {
		if ii.hbmColor != 0 {
			procDeleteObject.Call(ii.hbmColor)
		}
		if ii.hbmMask != 0 {
			procDeleteObject.Call(ii.hbmMask)
		}
	}()
	if ii.hbmColor == 0 {
		return nil, errors.New("icône monochrome ignorée")
	}
	var bm bitmap
	if r, _, _ := procGetObject.Call(ii.hbmColor, unsafe.Sizeof(bm), uintptr(unsafe.Pointer(&bm))); r == 0 {
		return nil, errors.New("GetObject")
	}
	w, h := int(bm.bmWidth), int(bm.bmHeight)
	if w <= 0 || h <= 0 || w > 256 || h > 256 {
		return nil, fmt.Errorf("taille d'icône inattendue %dx%d", w, h)
	}
	dc, _, _ := procGetDC.Call(0)
	if dc == 0 {
		return nil, errors.New("GetDC")
	}
	defer procReleaseDC.Call(0, dc)

	px, ok := bitmapBits(dc, ii.hbmColor, w, h)
	if !ok {
		return nil, errors.New("GetDIBits")
	}
	// Les anciennes icônes (sans canal alpha) ont alpha = 0 partout : la transparence vient alors
	// du masque (noir = opaque, blanc = transparent).
	hasAlpha := false
	for i := 3; i < len(px); i += 4 {
		if px[i] != 0 {
			hasAlpha = true
			break
		}
	}
	if !hasAlpha {
		mask, mok := bitmapBits(dc, ii.hbmMask, w, h)
		for i := 0; i < w*h; i++ {
			px[i*4+3] = 255
			if mok && mask[i*4] != 0 {
				px[i*4+3] = 0
			}
		}
	}
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < w*h; i++ { // BGRA → RGBA
		img.Pix[i*4], img.Pix[i*4+1], img.Pix[i*4+2], img.Pix[i*4+3] = px[i*4+2], px[i*4+1], px[i*4], px[i*4+3]
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// ---------- synchronisation avec le serveur ----------

// iconSync : noms d'applis vus mais dont l'icône n'est pas encore confirmée côté serveur.
type iconSync struct {
	mu    sync.Mutex
	known map[string]bool // le serveur a l'icône (ou l'extraction est impossible : inutile de réessayer)
	queue map[string]bool
	busy  bool
}

func (s *iconSync) note(name string) {
	if name == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.known == nil {
		s.known, s.queue = map[string]bool{}, map[string]bool{}
	}
	if !s.known[name] {
		s.queue[name] = true
	}
}

// take retourne les noms à traiter (au plus iconNamesMax) et marque le traitement en cours.
func (s *iconSync) take() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy || len(s.queue) == 0 {
		return nil
	}
	names := make([]string, 0, min(len(s.queue), iconNamesMax))
	for n := range s.queue {
		if len(names) == iconNamesMax {
			break
		}
		names = append(names, n)
		delete(s.queue, n)
	}
	s.busy = true
	return names
}

// finish : ok → les noms sont réglés ; sinon ils repartent en file pour le prochain passage.
func (s *iconSync) finish(names []string, ok bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, n := range names {
		if ok {
			s.known[n] = true
		} else {
			s.queue[n] = true
		}
	}
	s.busy = false
}

func (a *agent) postJSON(path string, in, out any) error {
	body, _ := json.Marshal(in)
	req, err := http.NewRequest("POST", strings.TrimRight(a.cfg.Server, "/")+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-Token", a.cfg.Token)
	res, err := a.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("http %d", res.StatusCode)
	}
	return json.NewDecoder(res.Body).Decode(out)
}

// syncIcons (goroutine) : demande au serveur lesquelles manquent, puis envoie celles-là seulement.
// Hors de la boucle de mesure : une extraction lente ou un réseau en panne ne retarde jamais le décompte.
func (a *agent) syncIcons() {
	names := a.icons.take()
	if names == nil {
		return
	}
	// Chemins des applis (pour les relancer depuis l'écran enfant) : une fois par nom, avec le dépôt d'icônes.
	paths := map[string]string{}
	for _, name := range names {
		if p, found := exePaths.Load(name); found {
			paths[name] = p.(string)
		}
	}
	if len(paths) > 0 {
		if err := a.postJSON("/api/agent/app-paths", map[string]any{"paths": paths}, &struct{}{}); err != nil {
			log.Printf("chemins d'applications non envoyés: %v", err)
			a.icons.finish(names, false)
			return
		}
	}
	var chk struct {
		Missing []string `json:"missing"`
	}
	if err := a.postJSON("/api/agent/icons/check", map[string][]string{"exes": names}, &chk); err != nil {
		log.Printf("icônes : vérification échouée: %v", err)
		a.icons.finish(names, false)
		return
	}
	ok := true
	for start := 0; start < len(chk.Missing); start += iconBatch {
		icons := map[string]string{}
		for _, name := range chk.Missing[start:min(start+iconBatch, len(chk.Missing))] {
			p, found := exePaths.Load(name)
			if !found {
				continue
			}
			data, err := exeIconPNG(p.(string))
			if err != nil {
				log.Printf("icône de %s illisible: %v", name, err)
				continue // marquée « réglée » : on ne réessaie pas à chaque envoi
			}
			icons[name] = base64.StdEncoding.EncodeToString(data)
		}
		if len(icons) == 0 {
			continue
		}
		var res map[string]int
		if err := a.postJSON("/api/agent/icons", map[string]any{"icons": icons}, &res); err != nil {
			log.Printf("icônes : dépôt échoué: %v", err)
			ok = false
			break
		}
	}
	a.icons.finish(names, ok)
}
