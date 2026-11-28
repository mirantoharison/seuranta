# Construit le paquet de distribution dans dist\ : serveur, agent, scripts d'installation (+ installateur de l'app avec -WithApp).
#
#   .\scripts\build.ps1                 # serveur + agent + scripts, puis dist\Seuranta-<version>.zip
#   .\scripts\build.ps1 -WithApp        # ajoute l'installateur NSIS de l'app Tauri (long : compile Rust)
#
# Codes de sortie : 0 succes, 1 echec de build.
# NB : ce fichier reste volontairement en ASCII (PowerShell 5.1 lit les scripts sans BOM en ANSI).
param(
    [switch]$WithApp,
    [string]$Version = '0.1.0'
)
$ErrorActionPreference = 'Stop'

# IMPORTANT : ancrage sur l'emplacement du script, jamais sur le dossier courant.
$root = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $root 'dist'
$pack = Join-Path $dist "Seuranta-$Version"

try {
    if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
    New-Item -ItemType Directory -Path $pack | Out-Null

    # L'ecran d'acces (page React) est EMBARQUE dans l'agent : il faut le construire AVANT `go build` de l'agent.
    Write-Host '== Page de l ecran d acces'
    Push-Location (Join-Path $root 'app')
    npm run build:gate
    if ($LASTEXITCODE -ne 0) { throw 'build de la page d acces en echec' }
    Pop-Location

    Push-Location $root
    # -trimpath/-s -w : binaires plus petits, sans chemins de la machine de build.
    Write-Host '== Serveur'
    go build -trimpath -ldflags '-s -w' -o (Join-Path $pack 'seuranta-server.exe') ./cmd/server
    if ($LASTEXITCODE -ne 0) { throw 'build serveur en echec' }
    # -H windowsgui : l'agent n'ouvre aucune fenetre de console chez l'enfant.
    Write-Host '== Agent'
    go build -trimpath -ldflags "-s -w -H windowsgui -X main.agentVersion=$Version" -o (Join-Path $pack 'seuranta-agent.exe') ./cmd/agent
    if ($LASTEXITCODE -ne 0) { throw 'build agent en echec' }
    Pop-Location

    Copy-Item (Join-Path $PSScriptRoot 'install.ps1') $pack
    Copy-Item (Join-Path $PSScriptRoot 'install.cmd') $pack
    Copy-Item (Join-Path $PSScriptRoot 'trust-cert.ps1') $pack
    Copy-Item (Join-Path $PSScriptRoot 'create-child-account.ps1') $pack

    if ($WithApp) {
        Write-Host '== Application (Tauri, installateur NSIS)'
        Push-Location (Join-Path $root 'app')
        npm run tauri build -- --bundles nsis
        if ($LASTEXITCODE -ne 0) { throw 'build de l''application en echec' }
        Pop-Location
        $setup = Get-ChildItem (Join-Path $root 'app\src-tauri\target\release\bundle\nsis') -Filter '*-setup.exe' |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $setup) { throw 'installateur NSIS introuvable apres le build' }
        Copy-Item $setup.FullName (Join-Path $pack 'Seuranta-app-setup.exe')
    }

    $zip = Join-Path $dist "Seuranta-$Version.zip"
    Compress-Archive -Path (Join-Path $pack '*') -DestinationPath $zip
    Write-Host "OK : $zip"
    Get-ChildItem $pack | Format-Table Name, @{ n = 'Ko'; e = { [int]($_.Length / 1KB) } } -AutoSize
    exit 0
}
catch {
    Write-Host "ERREUR : $_" -ForegroundColor Red
    exit 1
}
