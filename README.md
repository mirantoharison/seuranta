# Seuranta — contrôle parental pour Windows

**Français** · [English](README.en.md)

Seuranta mesure le temps passé par un enfant sur son ordinateur, applique des limites que les parents règlent, et reste **transparent** : l'enfant voit exactement ce que ses parents voient.

> **Ce que Seuranta ne regarde pas** : ni les écrans, ni les sites, ni les frappes. Seulement *quelle application est au premier plan* (et son titre de fenêtre), et pour combien de temps.

Go (serveur + agent) · Tauri + Vite + React + shadcn/ui (app parent / enfant) · SQLite pur Go (sans cgo).

## Aperçu

Données de démonstration (enfant fictif « Lina »).

| Espace parent : aperçu | Espace parent : limites |
|---|---|
| ![Aperçu du parent](docs/screenshots/parent-apercu.png) | ![Limites du parent](docs/screenshots/parent-limites.png) |

| Vue de l'enfant (transparente) | Espace parent mobile (`/m/`) |
|---|---|
| ![Accueil de l'enfant](docs/screenshots/enfant-accueil.png) | <img src="docs/screenshots/mobile.png" alt="Espace parent mobile" width="300"> |

## Fonctionnalités

**Mesure**
- Décompte à la seconde de l'application au premier plan, par jour et par catégorie (Jeux, Réseaux sociaux, Vidéo, Web, Scolaire, Autre). En vidéo, seul le temps où du **son sort** compte.
- Écran partagé, plusieurs postes par enfant, historique jour par jour, contenu ouvert par application (titres de fenêtre, 30 jours), carte de chaleur jour × heure, bilan hebdomadaire.

**Limites**
- Quotas par catégorie et par application, variante week-end, quota partagé entre catégories, plages horaires (« jeux de 16 h à 19 h »), horaires de nuit, calendrier d'exceptions (vacances, jours fériés).
- Règles à la limite atteinte : fermer, réduire, verrouiller, couper le son, prévenir seulement ; délai de grâce, escalade, paliers d'avertissement.
- Mode concentration (applications scolaires seulement), mode invité, rappel de pause, pause d'internet.
- L'enfant peut **demander du temps** ; le parent accorde ou refuse (depuis l'app, le téléphone ou une notification).

**Suivi et alertes**
- Notifications push sur le téléphone (ntfy, Telegram, webhook), alertes d'usage et d'anomalies, nouvelle application, nouvel ordinateur, machine virtuelle, horloge modifiée, agent arrêté.
- Objectifs de bien-être avec séries et badges, comparaison entre enfants (page Famille), journal des modifications, comptes parents (administrateur / limité).

**Protection**
- Agent protégé (tâche planifiée, fichiers en lecture seule pour l'enfant), compte Windows enfant standard, écran d'accès plein écran (PIN, authentificateur, passkey, code à usage unique, validation par un parent).
- HTTPS avec certificat épinglé, sauvegardes automatiques de la base.

**Confort**
- Espace parent mobile installable (PWA), serveur en service Windows installable depuis l'app, interface en **français et anglais**, thème clair / sombre.

Le détail de chaque fonctionnalité (comportement, fichiers, API, limites) est dans la **[référence technique](docs/TECHNICAL.md)**.

## Architecture

```
cmd/server    API HTTP + SQLite (pur Go, sans cgo) ; page parent mobile /m/
cmd/agent     agent Windows sur le PC de l'enfant (mesure, avertit, bloque, verrouille, écran d'accès)
internal/     store (SQLite), api (HTTP), classify (application → catégorie)
app/          app Tauri : espace parent + vue enfant (transparente)
scripts/      build et installation (serveur, agent, compte enfant, certificat)
docs/         référence technique et captures d'écran
```

L'agent envoie ses mesures par lots toutes les 10 s (ou 30 s) ; le serveur cumule et répond `ok | warn | block | lock`. Il raccourcit l'envoi à l'approche d'une limite ou du coucher : le blocage tombe à la seconde près.

## Démarrage rapide (développement)

Prérequis : Go 1.26, Node.js, Rust (pour Tauri) et WebView2.

```powershell
# 1. Compiler
go build -o bin/seuranta-server.exe ./cmd/server
go build -ldflags "-H windowsgui" -o bin/seuranta-agent.exe ./cmd/agent

# 2. Serveur (0.0.0.0 pour que le PC de l'enfant l'atteigne sur le réseau local)
./bin/seuranta-server.exe --addr 0.0.0.0:8731

# 3. App parent (dev) : crée le PIN, ajoute l'enfant, copie son code
cd app; npm install; npm run tauri dev

# 4. PC enfant : bin/config.json à côté de l'agent, puis démarrage automatique
#    {"server":"http://IP_DU_PARENT:8731","token":"CODE_ENFANT"}
./bin/seuranta-agent.exe --install
```

> L'écran d'accès de l'agent est une page React embarquée : lancer `cd app; npm run build:gate` **avant** `go build` de l'agent (`scripts\build.ps1` le fait).

## Installation par paquet

```powershell
.\scripts\build.ps1               # -> dist\Seuranta-0.1.0.zip (serveur, agent, scripts) ; -WithApp ajoute l'installateur de l'app

# PC des parents (administrateur) : copie dans %ProgramData%\Seuranta, démarrage avec Windows, sauvegardes quotidiennes
.\install.cmd -Role Server -Lan

# PC de l'enfant : jeton à copier depuis la page « Enfants » de l'app parent
.\install.cmd -Role Agent -Server http://IP_DU_PARENT:8731 -Token CODE_ENFANT
```

Pour une vraie protection, sur le PC de l'enfant (administrateur) :

```powershell
.\scripts\create-child-account.ps1 -Name lea -Server http://IP_DU_PARENT:8731 -Token CODE_ENFANT
# ou, sur un compte existant :
.\install.cmd -Role Agent -Protected -Server http://IP_DU_PARENT:8731 -Token CODE_ENFANT
```

Ces scripts modifient le système (compte, tâches planifiées, droits) : **essayer d'abord sur un PC de test**. `-Uninstall` retire l'un ou l'autre ; `-Purge` supprime aussi la base.

### Serveur en service Windows

Réglages → **Serveur** (app parent, sur le PC du serveur) : installer, démarrer, arrêter ou désinstaller le service `SeurantaServer`. Windows demande les identifiants d'un administrateur (UAC). Le serveur doit être dans `%ProgramData%\Seuranta` (`install.cmd -Role Server` l'y copie). En ligne de commande : `seuranta-server.exe -svc install|uninstall|start|stop`.

### Accès mobile

Réglages → **Accès mobile** liste les adresses du serveur (une par carte réseau) avec un interrupteur et l'état d'usage de chacune. Ouvrir le lien sur le téléphone (même Wi-Fi), saisir le PIN, puis « Ajouter à l'écran d'accueil ». Hors de la maison, passer par un VPN privé (Tailscale, WireGuard) plutôt que d'exposer le serveur sur internet.

## Sécurité et limites

- **Le PIN et les jetons voyagent en clair** sur le réseau local sans `-tls` : activer HTTPS (`seuranta-server -tls`, l'agent épingle le certificat) avant toute exposition.
- **Un enfant administrateur de son PC peut tout arrêter.** Utiliser un compte Windows standard et l'agent protégé ; même ainsi, un enfant qui connaît le mot de passe d'un compte administrateur peut contourner la protection.
- Le serveur **témoigne** plus qu'il n'empêche : arrêt de l'agent, horloge modifiée, machine virtuelle ou nouvel ordinateur sont écrits au journal et peuvent déclencher une notification.
- Le filtrage web se limite à la classification par titre de fenêtre du navigateur.
- Écran partagé : le son est attribué par exécutable, pas par fenêtre. Manette de jeu : un jeu sans son ni clavier/souris au-delà de 60 s cesse d'être décompté.
- Les messages du serveur et de l'agent (erreurs, alertes de blocage) sont en français ; l'interface est bilingue.
- Ne pas modifier la base à la main pendant que le serveur tourne (cache en mémoire).

La liste complète des limites de chaque fonctionnalité est dans la [référence technique](docs/TECHNICAL.md).

## Feuille de route

- [ ] **Agent Android / macOS** : seul l'agent Windows existe. Le serveur et le protocole `/api/agent/*` sont déjà indépendants de la plateforme.
- [ ] Traduire les messages du serveur et de l'agent (réglage de langue côté serveur).
- [ ] Traduire la référence technique en anglais.
