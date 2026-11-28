package api

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"
)

// Accès mobile : le parent active ou coupe l'accès EN GÉNÉRAL et adresse par adresse (ex. couper les cartes réseau
// virtuelles VirtualBox / WSL qui ne servent à rien), et voit lesquelles servent réellement.
//
// Ce qui est coupé : la page /m/ et les appels d'API que cette page envoie (en-tête X-Seuranta-Client: mobile), reçus
// par une adresse désactivée. IMPORTANT : l'API reste, comme pour l'app parent, protégée par le seul PIN ; ce réglage
// retire un point d'entrée (page + session mobile), il ne remplace pas le PIN ni un pare-feu.

// MobileCfg : réglage « mobile » (settings). Enabled : accès mobile permis ; Disabled : adresses (IP) coupées une à une.
type MobileCfg struct {
	Enabled  bool     `json:"enabled"`
	Disabled []string `json:"disabled"`
}

func (s *Server) loadMobile() MobileCfg {
	cfg := MobileCfg{Enabled: true, Disabled: []string{}}
	if raw, ok := s.st.Setting("mobile"); ok {
		_ = json.Unmarshal([]byte(raw), &cfg)
	}
	if cfg.Disabled == nil {
		cfg.Disabled = []string{}
	}
	return cfg
}

// hostOnly : « 192.168.1.5:8731 » → « 192.168.1.5 ».
func hostOnly(hostport string) string {
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		return h
	}
	return hostport
}

func (c MobileCfg) allows(host string) bool { return c.Enabled && !slices.Contains(c.Disabled, host) }

// mobileGuard : enregistre l'usage de chaque adresse par le mobile (page /m/ ou API avec l'en-tête) et refuse
// ce qui passe par une adresse coupée.
func (s *Server) mobileGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mobile := r.Header.Get("X-Seuranta-Client") == "mobile"
		if mobile || r.URL.Path == "/m" || strings.HasPrefix(r.URL.Path, "/m/") {
			host := hostOnly(r.Host)
			if !s.loadMobile().allows(host) {
				if mobile {
					fail(w, 403, "accès mobile désactivé par le parent")
				} else {
					http.Error(w, "Accès mobile désactivé par le parent.", http.StatusForbidden)
				}
				return
			}
			s.nt.mu.Lock()
			s.nt.mobileSeen[host] = time.Now()
			s.nt.mu.Unlock()
		}
		next.ServeHTTP(w, r)
	})
}

type mobileLinkView struct {
	URL      string `json:"url"`
	Host     string `json:"host"`
	Enabled  bool   `json:"enabled"`
	LastSeen int64  `json:"lastSeen,omitempty"` // dernier usage depuis le démarrage du serveur (volatile)
	Iface    string `json:"iface,omitempty"`    // nom de la carte réseau (« Wi-Fi », « Ethernet 2 »…)
	Virtual  bool   `json:"virtual"`            // carte de machine virtuelle : injoignable depuis un téléphone
}

// mobileLink : les adresses (réseau local) où l'espace parent mobile est joignable, avec leur état.
func (s *Server) mobileLink(w http.ResponseWriter, r *http.Request) {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	port := ""
	if i := strings.LastIndexByte(r.Host, ':'); i >= 0 && !strings.Contains(r.Host[i:], "]") {
		port = r.Host[i:]
	}
	cfg := s.loadMobile()
	links := []mobileLinkView{}
	urls := []string{} // compat : l'écran Assistant réseau y prend la première adresse
	s.nt.mu.Lock()
	for _, a := range lanIPv4() {
		v := mobileLinkView{URL: fmt.Sprintf("%s://%s%s/m/", scheme, a.IP, port), Host: a.IP, Enabled: !slices.Contains(cfg.Disabled, a.IP), Iface: a.Iface, Virtual: a.Virtual}
		if t, ok := s.nt.mobileSeen[a.IP]; ok {
			v.LastSeen = t.Unix()
		}
		links = append(links, v)
		if !a.Virtual { // les cartes virtuelles ne sont jamais proposées comme adresse « à saisir » (ex. commande d'installation de l'agent)
			urls = append(urls, v.URL)
		}
	}
	s.nt.mu.Unlock()
	writeJSON(w, 200, map[string]any{"enabled": cfg.Enabled, "links": links, "urls": urls})
}

func (s *Server) putMobile(w http.ResponseWriter, r *http.Request) {
	var cfg MobileCfg
	if readJSON(r, &cfg) != nil || len(cfg.Disabled) > 64 {
		fail(w, 400, "réglage invalide")
		return
	}
	for _, h := range cfg.Disabled {
		if net.ParseIP(h) == nil {
			fail(w, 400, "adresse invalide : "+h)
			return
		}
	}
	if cfg.Disabled == nil {
		cfg.Disabled = []string{}
	}
	b, _ := json.Marshal(cfg)
	if err := s.st.SetSetting("mobile", string(b)); err != nil {
		fail(w, 500, err.Error())
		return
	}
	s.mobileLink(w, r)
}
