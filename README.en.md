# Seuranta — parental control for Windows

[Français](README.md) · **English**

Seuranta measures how long a child spends on their computer, enforces limits that the parents set, and stays **transparent**: the child sees exactly what their parents see.

> **What Seuranta does not look at**: no screens, no websites, no keystrokes. Only *which application is in the foreground* (and its window title), and for how long.

Go (server + agent) · Tauri + Vite + React + shadcn/ui (parent / child app) · pure-Go SQLite (no cgo).

## Overview

Demo data (fictional child “Lina”). The screenshots show the French interface; the app also runs in English.

| Parent area: overview | Parent area: limits |
|---|---|
| ![Parent overview](docs/screenshots/parent-apercu.png) | ![Parent limits](docs/screenshots/parent-limites.png) |

| Child view (transparent) | Mobile parent area (`/m/`) |
|---|---|
| ![Child home](docs/screenshots/enfant-accueil.png) | <img src="docs/screenshots/mobile.png" alt="Mobile parent area" width="300"> |

## Features

**Measuring**
- Per-second counting of the foreground application, by day and by category (Games, Social, Video, Web, School, Other). For video, only the time when **sound is playing** counts.
- Split screen, several computers per child, day-by-day history, open content per application (window titles, 30 days), day × hour heatmap, weekly summary.

**Limits**
- Quotas per category and per application, weekend variant, quota shared between categories, time windows (“games from 4 pm to 7 pm”), night hours, exceptions calendar (holidays, days off).
- Rules when a limit is reached: close, minimize, lock, mute, or just warn; grace period, escalation, warning steps.
- Focus mode (school applications only), guest mode, break reminder, internet pause.
- The child can **ask for more time**; the parent approves or denies it (from the app, the phone or a notification).

**Monitoring and alerts**
- Phone push notifications (ntfy, Telegram, webhook), usage and anomaly alerts, new application, new computer, virtual machine, clock changed, agent stopped.
- Wellbeing goals with streaks and badges, comparison between children (Family page), change log, parent accounts (administrator / limited).

**Protection**
- Protected agent (scheduled task, files read-only for the child), standard Windows account for the child, full-screen access screen (PIN, authenticator, passkey, one-time code, approval by a parent).
- HTTPS with a pinned certificate, automatic database backups.

**Comfort**
- Installable mobile parent area (PWA), server installable as a Windows service from the app, interface in **French and English**, light / dark theme.

The details of each feature (behaviour, files, API, limits) are in the **[technical reference](docs/TECHNICAL.md)** (currently in French).

## Architecture

```
cmd/server    HTTP API + SQLite (pure Go, no cgo); mobile parent page /m/
cmd/agent     Windows agent on the child's PC (measures, warns, blocks, locks, access screen)
internal/     store (SQLite), api (HTTP), classify (application → category)
app/          Tauri app: parent area + child view (transparent)
scripts/      build and install (server, agent, child account, certificate)
docs/         technical reference and screenshots
```

The agent sends its measurements in batches every 10 s (or 30 s); the server accumulates them and answers `ok | warn | block | lock`. It shortens the interval as a limit or bedtime approaches, so blocking lands to the second.

## Quick start (development)

Prerequisites: Go 1.26, Node.js, Rust (for Tauri) and WebView2.

```powershell
# 1. Build
go build -o bin/seuranta-server.exe ./cmd/server
go build -ldflags "-H windowsgui" -o bin/seuranta-agent.exe ./cmd/agent

# 2. Server (0.0.0.0 so the child's PC can reach it on the local network)
./bin/seuranta-server.exe --addr 0.0.0.0:8731

# 3. Parent app (dev): create the PIN, add the child, copy their code
cd app; npm install; npm run tauri dev

# 4. Child's PC: bin/config.json next to the agent, then autostart
#    {"server":"http://PARENT_IP:8731","token":"CHILD_CODE"}
./bin/seuranta-agent.exe --install
```

> The agent's access screen is an embedded React page: run `cd app; npm run build:gate` **before** `go build` of the agent (`scripts\build.ps1` does it for you).

## Package install

```powershell
.\scripts\build.ps1               # -> dist\Seuranta-0.1.0.zip (server, agent, scripts); -WithApp adds the app installer

# Parents' PC (administrator): copies to %ProgramData%\Seuranta, starts with Windows, daily backups
.\install.cmd -Role Server -Lan

# Child's PC: copy the token from the "Children" page of the parent app
.\install.cmd -Role Agent -Server http://PARENT_IP:8731 -Token CHILD_CODE
```

For real protection, on the child's PC (administrator):

```powershell
.\scripts\create-child-account.ps1 -Name lea -Server http://PARENT_IP:8731 -Token CHILD_CODE
# or, on an existing account:
.\install.cmd -Role Agent -Protected -Server http://PARENT_IP:8731 -Token CHILD_CODE
```

These scripts change the system (account, scheduled tasks, permissions): **try them on a test PC first**. `-Uninstall` removes either one; `-Purge` also deletes the database.

### Server as a Windows service

Settings → **Server** (parent app, on the server's PC): install, start, stop or uninstall the `SeurantaServer` service. Windows asks for an administrator’s credentials (UAC). The server must be in `%ProgramData%\Seuranta` (`install.cmd -Role Server` copies it there). From the command line: `seuranta-server.exe -svc install|uninstall|start|stop`.

### Mobile access

Settings → **Mobile access** lists the server’s addresses (one per network adapter) with a switch and the usage status of each. Open the link on your phone (same Wi-Fi), enter the PIN, then “Add to home screen”. Away from home, use a private VPN (Tailscale, WireGuard) rather than exposing the server to the internet.

## Security and limits

- **The PIN and tokens travel in clear text** on the local network without `-tls`: turn on HTTPS (`seuranta-server -tls`, the agent pins the certificate) before any exposure.
- **A child who is an administrator of their PC can stop everything.** Use a standard Windows account and the protected agent; even then, a child who knows an administrator account’s password can get around the protection.
- The server **bears witness** more than it prevents: a stopped agent, a changed clock, a virtual machine or a new computer are written to the log and can trigger a notification.
- Web filtering is limited to classification by the browser’s window title.
- Split screen: sound is attributed per executable, not per window. Game controllers: a game with no sound and no keyboard/mouse for over 60 s stops being counted.
- Server and agent messages (errors, blocking alerts) are in French; the interface is bilingual.
- Do not edit the database by hand while the server is running (in-memory cache).

The full list of limits for each feature is in the [technical reference](docs/TECHNICAL.md).

## Roadmap

- [ ] **Android / macOS agent**: only the Windows agent exists. The server and the `/api/agent/*` protocol are already platform-independent.
- [ ] Translate the server and agent messages (server-side language setting).
- [ ] Translate the technical reference into English.
