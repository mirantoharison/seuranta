// Package classify range une application (exe + titre de fenêtre) dans une catégorie.
//
// IMPORTANT : on ne capture ni URL ni contenu. Pour les navigateurs, seul le
// titre de la fenêtre active est examiné (mots-clés), puis jeté : il n'est
// jamais stocké. C'est un choix de vie privée assumé du MVP.
package classify

import "strings"

// Catégories exposées aux parents (« system » est interne, jamais limité ni affiché).
const (
	Games  = "games"
	Social = "social"
	Video  = "video"
	Web    = "web"
	School = "school"
	Other  = "other"
	System = "system"
)

// Categories liste les catégories configurables, dans l'ordre d'affichage.
var Categories = []string{Games, Social, Video, Web, School, Other}

var exeCategory = map[string]string{
	// Jeux
	"steam": Games, "steamwebhelper": Games, "epicgameslauncher": Games, "minecraft": Games,
	"minecraftlauncher": Games, "robloxplayerbeta": Games, "roblox": Games, "valorant": Games,
	"riotclientservices": Games, "fortniteclient-win64-shipping": Games, "leagueclient": Games,
	"battle.net": Games, "javaw": Games, "gta5": Games, "eadesktop": Games,
	// Social
	"discord": Social, "whatsapp": Social, "telegram": Social, "signal": Social,
	// Vidéo / média
	"vlc": Video, "netflix": Video, "spotify": Video, "primevideo": Video, "disneyplus": Video,
	// Scolaire / productivité
	"winword": School, "excel": School, "powerpnt": School, "onenote": School, "acrobat": School,
	"acrord32": School, "code": School, "notepad": School, "teams": School, "ms-teams": School,
	"outlook": School, "calc": School, "libreoffice": School, "soffice": School,
	// Système : jamais comptabilisé, jamais bloqué
	"explorer": System, "searchhost": System, "shellexperiencehost": System, "lockapp": System,
	"startmenuexperiencehost": System, "taskmgr": System, "applicationframehost": System,
	"textinputhost": System, "systemsettings": System, "seuranta-agent": System, "seuranta": System,
	"seuranta-app": System, "screenclippinghost": System, "logonui": System,
}

var browsers = map[string]bool{
	"chrome": true, "msedge": true, "firefox": true, "brave": true, "opera": true,
	"vivaldi": true, "iexplore": true, "arc": true,
}

// titleRules : premier mot-clé trouvé dans le titre d'un navigateur gagne.
// L'ordre compte (ex. « youtube » avant « docs »).
var titleRules = []struct{ keyword, category string }{
	{"tiktok", Social}, {"instagram", Social}, {"facebook", Social}, {"snapchat", Social},
	{"twitter", Social}, {"reddit", Social}, {"discord", Social},
	{"youtube", Video}, {"netflix", Video}, {"twitch", Video}, {"disney+", Video}, {"prime video", Video},
	{"roblox", Games}, {"minecraft", Games}, {"steam", Games}, {"poki", Games}, {"crazygames", Games},
	{"google docs", School}, {"google classroom", School}, {"wikipedia", School}, {"khan academy", School},
	{"moodle", School}, {"pronote", School}, {"ent ", School}, {"duolingo", School},
}

// ExeName normalise un nom d'exécutable : minuscules, sans chemin ni « .exe ».
func ExeName(path string) string {
	p := strings.ToLower(strings.ReplaceAll(path, "\\", "/"))
	if i := strings.LastIndex(p, "/"); i >= 0 {
		p = p[i+1:]
	}
	return strings.TrimSuffix(p, ".exe")
}

// Classify retourne la catégorie d'une application. exe doit déjà être normalisé (cf. ExeName).
func Classify(exe, title string) string {
	if browsers[exe] {
		t := strings.ToLower(title)
		for _, r := range titleRules {
			if strings.Contains(t, r.keyword) {
				return r.category
			}
		}
		return Web
	}
	if c, ok := exeCategory[exe]; ok {
		return c
	}
	if exe == "" {
		return System
	}
	return Other
}
