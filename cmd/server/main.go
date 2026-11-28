// Commande server : API + base SQLite du contrôle parental.
//
// Codes de sortie (orchestration externe) : 0 succès, 1 config, 3 signal, 4 inattendu.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"seuranta/internal/api"
	"seuranta/internal/store"
)

// stopCh : fermé par le gestionnaire de services Windows pour demander l'arrêt propre (équivalent de SIGTERM).
var stopCh = make(chan struct{})

func main() { os.Exit(run()) }

// backupLoop sauvegarde au démarrage si la dernière copie a plus de 24 h, puis revérifie toutes les heures :
// le serveur tourne en continu, mais le PC peut être éteint la nuit — on rattrape donc au lieu de viser une heure fixe.
func backupLoop(st *store.Store, dir string, keep int) {
	for {
		if time.Since(store.LastBackup(dir)) > 24*time.Hour {
			if p, err := st.Backup(dir, keep); err != nil {
				log.Println("sauvegarde:", err)
			} else {
				log.Println("sauvegarde:", p)
			}
		}
		time.Sleep(time.Hour)
	}
}

func run() int {
	// IMPORTANT : ancrage sur l'exécutable, jamais sur le cwd (le serveur peut être
	// lancé par un service ou un raccourci dont le cwd est imprévisible).
	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintln(os.Stderr, "exécutable introuvable:", err)
		return 1
	}
	addr := flag.String("addr", "127.0.0.1:8731", "adresse d'écoute (0.0.0.0:8731 pour exposer au réseau local)")
	// IMPORTANT : avant le renommage en Seuranta, la base s'appelait monitor.db. Sans ce repli, une installation
	// existante démarrerait sur une base vide (données et jetons « perdus »). Une nouvelle installation prend seuranta.db.
	defaultDB := filepath.Join(filepath.Dir(exe), "seuranta.db")
	if legacyDB := filepath.Join(filepath.Dir(exe), "monitor.db"); fileExists(legacyDB) && !fileExists(defaultDB) {
		defaultDB = legacyDB
	}
	dbPath := flag.String("db", defaultDB, "chemin de la base SQLite")
	useTLS := flag.Bool("tls", false, "servir en HTTPS (certificat auto-signé créé dans tls/ à côté de la base)")
	tlsCert := flag.String("tls-cert", "", "certificat HTTPS à utiliser (avec -tls-key) au lieu de l'auto-signé")
	tlsKey := flag.String("tls-key", "", "clé privée du certificat fourni")
	backupDir := flag.String("backup-dir", "", "dossier des sauvegardes (défaut : backups/ à côté de la base)")
	backupKeep := flag.Int("backup-keep", 14, "nombre de sauvegardes quotidiennes conservées (0 = sauvegarde désactivée)")
	svcAction := flag.String("svc", "", "gérer le service Windows : install | uninstall | start | stop (administrateur)")
	asService := flag.Bool("service", false, "lancé par le gestionnaire de services Windows (ne pas utiliser à la main)")
	flag.Parse()

	// Gestion du service = sortie immédiate, avant toute ouverture de base.
	if *svcAction != "" {
		return serviceCommand(*svcAction, exe, *addr, *useTLS)
	}
	if *asService {
		// Pas de console en service : sans fichier journal, un échec de démarrage serait invisible.
		if f, err := os.OpenFile(filepath.Join(filepath.Dir(*dbPath), "server.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
			defer f.Close()
			log.SetOutput(f)
		}
		return runAsService(func() int { return serve(*addr, *dbPath, *useTLS, *tlsCert, *tlsKey, *backupDir, *backupKeep) })
	}
	return serve(*addr, *dbPath, *useTLS, *tlsCert, *tlsKey, *backupDir, *backupKeep)
}

// serve ouvre la base et sert l'API jusqu'à un signal d'arrêt (ou l'arrêt demandé par le service Windows).
func serve(addrV, dbPathV string, useTLSV bool, tlsCertV, tlsKeyV, backupDirV string, backupKeepV int) int {
	addr, dbPath, useTLS, tlsCert, tlsKey, backupDir, backupKeep := &addrV, &dbPathV, &useTLSV, &tlsCertV, &tlsKeyV, &backupDirV, &backupKeepV

	st, err := store.Open(*dbPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "base:", err)
		return 1
	}
	defer st.Close()

	if *backupKeep > 0 {
		dir := *backupDir
		if dir == "" {
			dir = filepath.Join(filepath.Dir(*dbPath), "backups")
		}
		go backupLoop(st, dir, *backupKeep)
	}

	srv := &http.Server{Addr: *addr, Handler: api.New(st), ReadHeaderTimeout: 5 * time.Second}
	errc := make(chan error, 1)
	if *useTLS || *tlsCert != "" {
		certPath, keyPath := *tlsCert, *tlsKey
		if certPath == "" {
			var err error
			if certPath, keyPath, err = ensureCert(filepath.Join(filepath.Dir(*dbPath), "tls")); err != nil {
				fmt.Fprintln(os.Stderr, "certificat:", err)
				return 1
			}
		}
		fp, err := fingerprint(certPath)
		if err != nil {
			fmt.Fprintln(os.Stderr, "certificat:", err)
			return 1
		}
		// Le certificat (public) est téléchargeable pour que scripts\trust-cert.ps1 puisse l'approuver ; on le compare
		// ensuite à l'empreinte affichée ici, seule référence sûre.
		mux := http.NewServeMux()
		mux.HandleFunc("GET /api/tls/cert", func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, certPath) })
		mux.Handle("/", srv.Handler)
		srv.Handler = mux
		go func() { errc <- srv.ListenAndServeTLS(certPath, keyPath) }()
		log.Printf("serveur sur https://%s (base: %s)", *addr, *dbPath)
		log.Printf("empreinte SHA-256 du certificat (certSha256 de l'agent) : %s", fp)
	} else {
		go func() { errc <- srv.ListenAndServe() }()
		log.Printf("serveur sur http://%s (base: %s)", *addr, *dbPath)
	}

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	go func() { <-stopCh; sig <- syscall.SIGTERM }() // arrêt demandé par le service Windows : même chemin qu'un signal
	select {
	case <-sig:
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
		return 3 // arrêt volontaire
	case err := <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			return 0
		}
		log.Println("erreur serveur:", err)
		return 4
	}
}

// fileExists : vrai si path existe (fichier ou dossier) ; sert au repli sur l'ancienne base monitor.db.
func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}
