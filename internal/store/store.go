// Package store encapsule SQLite (driver pur Go, sans cgo) : enfants, limites, usage, demandes.
package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Store est l'API objet synchrone au-dessus de la base.
type Store struct {
	db           *sql.DB
	c            *cache                      // lectures servies depuis la mémoire (cf. cache.go)
	titlesPruned string                      // dernier jour où les titres anciens ont été purgés (verrou du cache)
	icons        iconCache                   // icônes d'applications (cf. icons.go)
	rules        rulesCache                  // règles à la limite atteinte et applis exemptées (cf. rules.go)
	appcats      appCatCache                 // reclassements manuels d'applications (cf. appcat.go)
	applimits    appLimitCache               // quotas par application (cf. applimit.go)
	focus        focusCache                  // mode concentration (cf. focus.go)
	exc          excCache                    // calendrier d'exceptions (cf. calendar.go)
	shared       sharedCache                 // quota partagé entre catégories (cf. shared.go)
	cfg          cfgCache                    // petits réglages JSON par enfant (cf. cfg.go)
	path         string                      // fichier de la base (santé du système)
	onEvent      func(child int64, ev Event) // appelé (en goroutine) à chaque événement écrit : notifications push
}

const schema = `
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS children(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  bed_start TEXT NOT NULL DEFAULT '21:30',
  bed_end TEXT NOT NULL DEFAULT '07:00',
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS limits(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  category TEXT NOT NULL, minutes INTEGER NOT NULL,
  PRIMARY KEY(child_id, category));
CREATE TABLE IF NOT EXISTS limits_we(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  category TEXT NOT NULL, minutes INTEGER NOT NULL,
  PRIMARY KEY(child_id, category));
CREATE TABLE IF NOT EXISTS usage(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  day TEXT NOT NULL, exe TEXT NOT NULL, category TEXT NOT NULL, seconds INTEGER NOT NULL,
  PRIMARY KEY(child_id, day, exe, category));
CREATE TABLE IF NOT EXISTS batches(
  child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
  batch TEXT NOT NULL);
-- Dernier lot reçu PAR EXÉCUTION d'agent (un poste = une exécution) : plusieurs PC d'un même enfant ne s'écrasent pas.
CREATE TABLE IF NOT EXISTS batches_run(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  run TEXT NOT NULL, batch TEXT NOT NULL,
  PRIMARY KEY(child_id, run));
CREATE TABLE IF NOT EXISTS extra_time(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  day TEXT NOT NULL, category TEXT NOT NULL, minutes INTEGER NOT NULL,
  PRIMARY KEY(child_id, day, category));
CREATE TABLE IF NOT EXISTS requests(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  category TEXT NOT NULL, minutes INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL, decided_at INTEGER);
CREATE TABLE IF NOT EXISTS usage_titles(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  day TEXT NOT NULL, exe TEXT NOT NULL, title TEXT NOT NULL, seconds INTEGER NOT NULL, last_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(child_id, day, exe, title));
CREATE TABLE IF NOT EXISTS usage_hour(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  day TEXT NOT NULL, hour INTEGER NOT NULL, seconds INTEGER NOT NULL,
  PRIMARY KEY(child_id, day, hour));
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL, kind TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS passkeys(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  rp_id TEXT NOT NULL, cred_id BLOB NOT NULL UNIQUE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  sig TEXT NOT NULL, hostname TEXT NOT NULL DEFAULT '', username TEXT NOT NULL DEFAULT '', os TEXT NOT NULL DEFAULT '',
  cpu TEXT NOT NULL DEFAULT '', cores INTEGER NOT NULL DEFAULT 0, ram_mb INTEGER NOT NULL DEFAULT 0, disk_gb INTEGER NOT NULL DEFAULT 0,
  maker TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '',
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
  PRIMARY KEY(child_id, sig));
CREATE TABLE IF NOT EXISTS limit_rules(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  category TEXT NOT NULL, action TEXT NOT NULL DEFAULT 'close', grace_min INTEGER NOT NULL DEFAULT 0,
  escalate INTEGER NOT NULL DEFAULT 0, warn_at TEXT NOT NULL DEFAULT '5', pause_min INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(child_id, category));
CREATE TABLE IF NOT EXISTS exempt_apps(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  exe TEXT NOT NULL, PRIMARY KEY(child_id, exe));
CREATE TABLE IF NOT EXISTS app_categories(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  exe TEXT NOT NULL, category TEXT NOT NULL, PRIMARY KEY(child_id, exe));
CREATE TABLE IF NOT EXISTS app_limits(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  exe TEXT NOT NULL, minutes INTEGER NOT NULL, PRIMARY KEY(child_id, exe));
CREATE TABLE IF NOT EXISTS focus(
  child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
  data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS parents(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, role TEXT NOT NULL, pin_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor TEXT NOT NULL, child_id INTEGER NOT NULL, action TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);
CREATE TABLE IF NOT EXISTS day_exceptions(
  id INTEGER PRIMARY KEY AUTOINCREMENT, child_id INTEGER NOT NULL,
  day_from TEXT NOT NULL, day_to TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shared_budget(
  child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
  data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS child_cfg(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  key TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(child_id, key));
CREATE TABLE IF NOT EXISTS app_paths(
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  exe TEXT NOT NULL, path TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(child_id, exe));
CREATE TABLE IF NOT EXISTS icons(
  exe TEXT PRIMARY KEY, png BLOB NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS events_child_ts ON events(child_id, id DESC);
`

type Child struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Token    string `json:"token,omitempty"`
	BedStart string `json:"bedStart"`
	BedEnd   string `json:"bedEnd"`
	// BedWeStart/BedWeEnd : horaires des nuits du vendredi et du samedi ; vides = mêmes horaires que la semaine.
	BedWeStart string `json:"bedWeStart"`
	BedWeEnd   string `json:"bedWeEnd"`
	// LimitsWe : quotas distincts le samedi et le dimanche (table limits_we) ; faux = mêmes quotas toute la semaine.
	LimitsWe bool `json:"limitsWe"`
	// SyncSec : cadence (secondes) à laquelle l'agent envoie ses mesures mises en cache. Choisie par
	// le parent parmi SyncChoices ; la mesure elle-même reste à la seconde.
	SyncSec int `json:"syncSec"`
	// Photo : portrait de l'enfant en data URL (JPEG réduit côté app, quelques Ko) ; vide = initiale.
	Photo string `json:"photo,omitempty"`
	// CreatedAt : date d'ajout de l'enfant (secondes Unix).
	CreatedAt int64 `json:"createdAt"`
}

// SyncChoices : cadences d'enregistrement autorisées (secondes).
var SyncChoices = []int{10, 30}

type AppUsage struct {
	Exe      string `json:"exe"`
	Category string `json:"category"`
	Seconds  int    `json:"seconds"`
}

type DayTotal struct {
	Day     string `json:"day"`
	Seconds int    `json:"seconds"`
}

type Request struct {
	ID        int64  `json:"id"`
	ChildID   int64  `json:"childId"`
	ChildName string `json:"childName"`
	Category  string `json:"category"`
	Minutes   int    `json:"minutes"`
	Note      string `json:"note"`
	Status    string `json:"status"`
	CreatedAt int64  `json:"createdAt"`
	// DecidedAt : date de la décision (0 = en attente). GrantedMin : minutes réellement accordées (peut différer
	// de Minutes : le parent peut accorder moins ou plus que demandé) ; 0 si refusée ou en attente.
	DecidedAt  int64 `json:"decidedAt,omitempty"`
	GrantedMin int   `json:"grantedMin,omitempty"`
}

var ErrNotFound = errors.New("not found")

// Open ouvre (et migre) la base. Factory statique, comme le reste du projet.
func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)")
	if err != nil {
		return nil, err
	}
	// IMPORTANT : synchronous(NORMAL) en WAL ne peut pas corrompre la base ; au pire une coupure de
	// courant perd les toutes dernières secondes (acceptable : l'agent mesure en continu).
	// IMPORTANT : un seul writer SQLite ; une connexion unique évite SQLITE_BUSY
	// sans coût réel pour ce volume (quelques écritures toutes les 10 s).
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	if err := migrate(db); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db, c: newCache(), path: path}, nil
}

// migrate ajoute les colonnes apparues après la première version (CREATE IF NOT EXISTS ne les crée pas).
func migrate(db *sql.DB) error {
	var has int
	if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('children') WHERE name='sync_sec'`).Scan(&has); err != nil {
		return err
	}
	if has == 0 {
		if _, err := db.Exec(`ALTER TABLE children ADD COLUMN sync_sec INTEGER NOT NULL DEFAULT 10`); err != nil {
			return err
		}
	}
	// Authentificateur (TOTP) : secret, activé ou non (confirmé par un premier code), dernier pas accepté (anti-rejeu).
	for _, col := range []string{"totp_secret TEXT NOT NULL DEFAULT ''", "totp_enabled INTEGER NOT NULL DEFAULT 0", "totp_step INTEGER NOT NULL DEFAULT 0", "photo TEXT NOT NULL DEFAULT ''", "bed_we_start TEXT NOT NULL DEFAULT ''", "bed_we_end TEXT NOT NULL DEFAULT ''", "limits_we INTEGER NOT NULL DEFAULT 0"} {
		name := col[:strings.IndexByte(col, ' ')]
		if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('children') WHERE name=?`, name).Scan(&has); err != nil {
			return err
		}
		if has == 0 {
			if _, err := db.Exec(`ALTER TABLE children ADD COLUMN ` + col); err != nil {
				return err
			}
		}
	}
	// Titres : date du dernier passage (pour ne garder que les plus récents).
	if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('usage_titles') WHERE name='last_at'`).Scan(&has); err != nil {
		return err
	}
	if has == 0 {
		if _, err := db.Exec(`ALTER TABLE usage_titles ADD COLUMN last_at INTEGER NOT NULL DEFAULT 0`); err != nil {
			return err
		}
	}
	// Demandes : minutes réellement accordées (le parent peut accorder autre chose que ce qui était demandé).
	if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('requests') WHERE name='granted_min'`).Scan(&has); err != nil {
		return err
	}
	if has == 0 {
		if _, err := db.Exec(`ALTER TABLE requests ADD COLUMN granted_min INTEGER NOT NULL DEFAULT 0`); err != nil {
			return err
		}
		// Demandes déjà acceptées avant cette colonne : elles avaient été accordées telles que demandées.
		if _, err := db.Exec(`UPDATE requests SET granted_min=minutes WHERE status='approved'`); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) Close() error { return s.db.Close() }

// Today retourne le jour local (YYYY-MM-DD). Le quota se remet à zéro à minuit local.
func Today() string { return time.Now().Format("2006-01-02") }

func newToken() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// ---- Réglages ----

func (s *Store) Setting(key string) (string, bool) {
	var v string
	if err := s.db.QueryRow(`SELECT value FROM settings WHERE key=?`, key).Scan(&v); err != nil {
		return "", false
	}
	return v, true
}

func (s *Store) SetSetting(key, value string) error {
	_, err := s.db.Exec(`INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	return err
}

// ---- Enfants ----

func (s *Store) CreateChild(name string) (Child, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	c := Child{Name: name, Token: newToken(), BedStart: "21:30", BedEnd: "07:00", SyncSec: 10, CreatedAt: time.Now().Unix()}
	r, err := s.db.Exec(`INSERT INTO children(name,token,created_at) VALUES(?,?,?)`, c.Name, c.Token, c.CreatedAt)
	if err != nil {
		return c, err
	}
	c.ID, _ = r.LastInsertId()
	s.c.childrenLoaded = false
	return c, nil
}

func (s *Store) ListChildren() ([]Child, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if err := s.loadChildren(); err != nil {
		return nil, err
	}
	return append([]Child{}, s.c.children...), nil
}

func (s *Store) Child(id int64) (Child, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if err := s.loadChildren(); err != nil {
		return Child{}, err
	}
	if c, ok := s.c.byID[id]; ok {
		return c, nil
	}
	return Child{}, ErrNotFound
}

func (s *Store) ChildByToken(token string) (Child, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if err := s.loadChildren(); err != nil {
		return Child{}, err
	}
	if c, ok := s.c.byToken[token]; ok {
		return c, nil
	}
	return Child{}, ErrNotFound
}

// SetSyncSec change la cadence d'enregistrement d'un enfant (valeur de SyncChoices).
func (s *Store) SetSyncSec(id int64, sec int) error {
	ok := false
	for _, c := range SyncChoices {
		ok = ok || c == sec
	}
	if !ok {
		return errors.New("cadence non autorisée")
	}
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if _, err := s.db.Exec(`UPDATE children SET sync_sec=? WHERE id=?`, sec, id); err != nil {
		return err
	}
	s.c.childrenLoaded = false
	return nil
}

func (s *Store) DeleteChild(id int64) error {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if _, err := s.db.Exec(`DELETE FROM children WHERE id=?`, id); err != nil {
		return err
	}
	s.c.childrenLoaded = false
	s.dropChild(id)
	return nil
}

// SetProfile change le prénom et la photo d'un enfant (photo vide = retirer).
func (s *Store) SetProfile(id int64, name, photo string) error {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if _, err := s.db.Exec(`UPDATE children SET name=?, photo=? WHERE id=?`, name, photo, id); err != nil {
		return err
	}
	s.c.childrenLoaded = false
	return nil
}

// SetBedtime enregistre les horaires de nuit ; weStart/weEnd vides = pas d'horaires de week-end distincts.
func (s *Store) SetBedtime(id int64, start, end, weStart, weEnd string) error {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if _, err := s.db.Exec(`UPDATE children SET bed_start=?, bed_end=?, bed_we_start=?, bed_we_end=? WHERE id=?`, start, end, weStart, weEnd, id); err != nil {
		return err
	}
	s.c.childrenLoaded = false
	return nil
}

// ---- Limites ----

func (s *Store) Limits(childID int64) (map[string]int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if m, ok := s.c.limits[childID]; ok {
		return copyInts(m), nil
	}
	rows, err := s.db.Query(`SELECT category,minutes FROM limits WHERE child_id=?`, childID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]int{}
	for rows.Next() {
		var c string
		var n int
		if err := rows.Scan(&c, &n); err != nil {
			return nil, err
		}
		m[c] = n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.c.limits[childID] = m
	return copyInts(m), nil
}

// LimitsWeekend : quotas du samedi et du dimanche (peuvent exister même désactivés : on les garde pour la réactivation).
func (s *Store) LimitsWeekend(childID int64) (map[string]int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	if m, ok := s.c.limitsWe[childID]; ok {
		return copyInts(m), nil
	}
	rows, err := s.db.Query(`SELECT category,minutes FROM limits_we WHERE child_id=?`, childID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]int{}
	for rows.Next() {
		var c string
		var n int
		if err := rows.Scan(&c, &n); err != nil {
			return nil, err
		}
		m[c] = n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.c.limitsWe[childID] = m
	return copyInts(m), nil
}

// SetWeekendLimits active ou désactive les quotas de week-end. `limits` nil = on ne touche pas aux
// valeurs (désactivation : elles sont conservées) ; sinon elles remplacent les précédentes (<= 0 = illimité).
func (s *Store) SetWeekendLimits(childID int64, enabled bool, limits map[string]int) error {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if limits != nil {
		if _, err := tx.Exec(`DELETE FROM limits_we WHERE child_id=?`, childID); err != nil {
			return err
		}
		for cat, min := range limits {
			if min <= 0 {
				continue
			}
			if _, err := tx.Exec(`INSERT INTO limits_we(child_id,category,minutes) VALUES(?,?,?)`, childID, cat, min); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(`UPDATE children SET limits_we=? WHERE id=?`, enabled, childID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if limits != nil {
		kept := map[string]int{}
		for cat, min := range limits {
			if min > 0 {
				kept[cat] = min
			}
		}
		s.c.limitsWe[childID] = kept
	}
	s.c.childrenLoaded = false
	return nil
}

// ReplaceLimits remplace toutes les limites d'un enfant (minutes <= 0 = illimité).
func (s *Store) ReplaceLimits(childID int64, limits map[string]int) error {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM limits WHERE child_id=?`, childID); err != nil {
		return err
	}
	for cat, min := range limits {
		if min <= 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO limits(child_id,category,minutes) VALUES(?,?,?)`, childID, cat, min); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	kept := map[string]int{}
	for cat, min := range limits {
		if min > 0 {
			kept[cat] = min
		}
	}
	s.c.limits[childID] = kept
	return nil
}

// ---- Usage ----

// UsageEntry : une ligne d'usage à cumuler (jour déjà résolu côté serveur).
type UsageEntry struct {
	Day, Exe, Category string
	// Hour : heure locale (0-23) du serveur à laquelle ces secondes ont été mesurées (frise de la journée).
	Hour    int
	Seconds int
	// Title : titre de la fenêtre au moment de la mesure (cf. titles.go) ; "" = non gardé.
	Title string
}

// batchRun extrait l'identifiant d'exécution de l'agent d'un lot « <run>-<seq> » ; sans tiret, le lot est son propre run.
func batchRun(id string) string {
	if i := strings.LastIndexByte(id, '-'); i > 0 {
		return id[:i]
	}
	return id
}

func (s *Store) AddUsageBatch(childID int64, batchID string, entries []UsageEntry) (duplicate bool, err error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	// Rien à écrire : pas de transaction (une mesure vide par seconde ne doit pas toucher le disque).
	if batchID == "" && len(entries) == 0 {
		return false, nil
	}
	if batchID != "" {
		key := batchKey{childID, batchRun(batchID)}
		last, known := s.c.lastBatch[key]
		if !known {
			if err := s.db.QueryRow(`SELECT batch FROM batches_run WHERE child_id=? AND run=?`, childID, key.run).Scan(&last); err != nil && !errors.Is(err, sql.ErrNoRows) {
				return false, err
			}
		}
		if last == batchID {
			s.c.lastBatch[key] = last
			return true, nil
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	if batchID != "" {
		if _, err := tx.Exec(`INSERT INTO batches_run(child_id,run,batch) VALUES(?,?,?) ON CONFLICT(child_id,run) DO UPDATE SET batch=excluded.batch`, childID, batchRun(batchID), batchID); err != nil {
			return false, err
		}
	}
	for _, e := range entries {
		if _, err := tx.Exec(`INSERT INTO usage(child_id,day,exe,category,seconds) VALUES(?,?,?,?,?)
			ON CONFLICT(child_id,day,exe,category) DO UPDATE SET seconds=seconds+excluded.seconds`,
			childID, e.Day, e.Exe, e.Category, e.Seconds); err != nil {
			return false, err
		}
		if _, err := tx.Exec(`INSERT INTO usage_hour(child_id,day,hour,seconds) VALUES(?,?,?,?)
			ON CONFLICT(child_id,day,hour) DO UPDATE SET seconds=seconds+excluded.seconds`,
			childID, e.Day, e.Hour, e.Seconds); err != nil {
			return false, err
		}
		if e.Title != "" {
			if _, err := tx.Exec(`INSERT INTO usage_titles(child_id,day,exe,title,seconds,last_at) VALUES(?,?,?,?,?,?)
				ON CONFLICT(child_id,day,exe,title) DO UPDATE SET seconds=seconds+excluded.seconds, last_at=excluded.last_at`,
				childID, e.Day, e.Exe, e.Title, e.Seconds, time.Now().UnixMilli()); err != nil {
				return false, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return false, err
	}
	// Ménage des titres anciens, au plus une fois par jour et par exécution.
	if today := Today(); s.titlesPruned != today {
		s.titlesPruned = today
		s.pruneTitles()
	}
	// Base validée → cache mis à jour sous le même verrou : aucun lecteur ne voit un état intermédiaire.
	s.applyUsage(childID, entries)
	if batchID != "" {
		s.c.lastBatch[batchKey{childID, batchRun(batchID)}] = batchID
	}
	return false, nil
}

func (s *Store) UsageByCategory(childID int64, day string) (map[string]int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	d, err := s.loadDay(childID, day)
	if err != nil {
		return nil, err
	}
	return copyInts(d.byCat), nil
}

func (s *Store) UsageByApp(childID int64, day string) ([]AppUsage, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	d, err := s.loadDay(childID, day)
	if err != nil {
		return nil, err
	}
	return topApps(d, 20), nil
}

func (s *Store) DailyTotals(childID int64, from, to string) (map[string]int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	start, err := time.Parse("2006-01-02", from)
	if err != nil {
		return nil, err
	}
	end, err := time.Parse("2006-01-02", to)
	if err != nil {
		return nil, err
	}
	m := map[string]int{}
	for d := start; !d.After(end); d = d.AddDate(0, 0, 1) {
		day := d.Format("2006-01-02")
		u, err := s.loadDay(childID, day)
		if err != nil {
			return nil, err
		}
		total := 0
		for cat, n := range u.byCat {
			if cat != "system" {
				total += n
			}
		}
		if total > 0 {
			m[day] = total
		}
	}
	return m, nil
}

// ---- Temps supplémentaire ----

func (s *Store) ExtraMinutes(childID int64, day string) (map[string]int, error) {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	k := dayKey{childID, day}
	if m, ok := s.c.extra[k]; ok {
		return copyInts(m), nil
	}
	rows, err := s.db.Query(`SELECT category,minutes FROM extra_time WHERE child_id=? AND day=?`, childID, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]int{}
	for rows.Next() {
		var c string
		var n int
		if err := rows.Scan(&c, &n); err != nil {
			return nil, err
		}
		m[c] = n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	s.c.extra[k] = m
	return copyInts(m), nil
}

// ---- Demandes ----

func (s *Store) CreateRequest(childID int64, category string, minutes int, note string) (int64, error) {
	r, err := s.db.Exec(`INSERT INTO requests(child_id,category,minutes,note,created_at) VALUES(?,?,?,?,?)`,
		childID, category, minutes, note, time.Now().Unix())
	if err != nil {
		return 0, err
	}
	id, err := r.LastInsertId()
	if err == nil {
		_ = s.AddEvent(childID, "request", category, strconv.Itoa(minutes))
	}
	return id, err
}

// ListRequests : childID=0 → tous les enfants ; status="" → tous les statuts.
func (s *Store) ListRequests(childID int64, status string) ([]Request, error) {
	rows, err := s.db.Query(`SELECT r.id,r.child_id,c.name,r.category,r.minutes,r.note,r.status,r.created_at,COALESCE(r.decided_at,0),r.granted_min
		FROM requests r JOIN children c ON c.id=r.child_id
		WHERE (?1=0 OR r.child_id=?1) AND (?2='' OR r.status=?2)
		ORDER BY r.created_at DESC LIMIT 100`, childID, status)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Request{}
	for rows.Next() {
		var r Request
		if err := rows.Scan(&r.ID, &r.ChildID, &r.ChildName, &r.Category, &r.Minutes, &r.Note, &r.Status, &r.CreatedAt, &r.DecidedAt, &r.GrantedMin); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DecideRequest approuve/refuse une demande en attente ; l'approbation crédite le jour courant, atomiquement.
// `grantMin` > 0 : le parent accorde cette durée au lieu de celle demandée (moins ou plus) ; 0 = comme demandé.
func (s *Store) DecideRequest(id int64, approve bool, grantMin int) error {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var childID int64
	var cat string
	var minutes int
	err = tx.QueryRow(`SELECT child_id,category,minutes FROM requests WHERE id=? AND status='pending'`, id).Scan(&childID, &cat, &minutes)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	status := "denied"
	granted := 0
	if approve {
		status = "approved"
		granted = minutes
		if grantMin > 0 {
			granted = grantMin
		}
		if _, err := tx.Exec(`INSERT INTO extra_time(child_id,day,category,minutes) VALUES(?,?,?,?)
			ON CONFLICT(child_id,day,category) DO UPDATE SET minutes=minutes+excluded.minutes`, childID, Today(), cat, granted); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`UPDATE requests SET status=?, decided_at=?, granted_min=? WHERE id=?`, status, time.Now().Unix(), granted, id); err != nil {
		return err
	}
	kind, shown := "denied", minutes
	if approve {
		kind, shown = "granted", granted // le journal dit ce qui a été accordé, pas ce qui était demandé
	}
	ev, err := insertEvent(tx, childID, kind, cat, strconv.Itoa(shown))
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.pushEvent(childID, ev)
	delete(s.c.extra, dayKey{childID, Today()}) // relu depuis la base au prochain accès
	return nil
}

// Path : fichier de la base SQLite.
func (s *Store) Path() string { return s.path }

// SetOnEvent enregistre un observateur des événements du journal (appelé en goroutine, après l'écriture).
// IMPORTANT : à appeler avant de servir ; l'observateur ne doit jamais rappeler le store sous verrou.
func (s *Store) SetOnEvent(f func(child int64, ev Event)) { s.onEvent = f }

// HasDevice : ce poste (signature) est-il déjà connu de l'enfant ?
func (s *Store) HasDevice(child int64, sig string) bool {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	var n int
	return s.db.QueryRow(`SELECT COUNT(*) FROM devices WHERE child_id=? AND sig=?`, child, clip(sig)).Scan(&n) == nil && n > 0
}

// DeviceCount : nombre de postes déjà enregistrés pour l'enfant.
func (s *Store) DeviceCount(child int64) int {
	s.c.mu.Lock()
	defer s.c.mu.Unlock()
	var n int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM devices WHERE child_id=?`, child).Scan(&n)
	return n
}
