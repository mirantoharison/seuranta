# Installe (ou retire) le serveur ou l'agent Seuranta.
#
#   Serveur (le PC des parents, administrateur requis - il se relance tout seul en administrateur) :
#     .\install.ps1 -Role Server                 # ecoute sur 127.0.0.1:8731
#     .\install.ps1 -Role Server -Lan            # ecoute sur le reseau local + regle de pare-feu (reseau prive)
#     .\install.ps1 -Role Server -Lan -Tls       # idem en HTTPS (certificat auto-signe, empreinte affichee)
#     .\install.ps1 -Role Server -Uninstall      # retire la tache et le pare-feu (garde la base)
#     .\install.ps1 -Role Server -Uninstall -Purge   # supprime AUSSI la base et les sauvegardes
#
#   Agent (le PC de l'enfant, dans SA session ; le jeton vient de l'ecran Enfants de l'app parent) :
#     .\install.ps1 -Role Agent -Server http://192.168.1.10:8731 -Token <jeton>
#     .\install.ps1 -Role Agent -Server https://192.168.1.10:8731 -Token <jeton> -CertSha256 <empreinte>
#     .\install.ps1 -Role Agent -Server ... -Token ... -Protected [-ChildUser enfant]   # administrateur : l'enfant ne peut pas le retirer
#     .\install.ps1 -Role Agent -Uninstall   (avec -Protected si installe ainsi)
#
# Codes de sortie : 0 succes, 1 parametres invalides, 2 fichier introuvable, 4 echec inattendu.
# NB : ce fichier reste volontairement en ASCII (PowerShell 5.1 lit les scripts sans BOM en ANSI).
param(
    [Parameter(Mandatory)][ValidateSet('Server', 'Agent')][string]$Role,
    [string]$Server = 'http://127.0.0.1:8731',
    [string]$Token,
    [string]$Dir,
    [switch]$Lan,
    [switch]$Tls,
    [string]$CertSha256,
    [switch]$Protected,
    [string]$ChildUser,
    [switch]$Uninstall,
    [switch]$Purge
)
$ErrorActionPreference = 'Stop'
$TaskName = 'SeurantaServer'
$Port = 8731
$RuleName = 'Seuranta serveur (TCP 8731)'

function Test-Admin {
    ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# IMPORTANT : on cherche les binaires a cote du script (paquet de distribution), sinon dans bin\ ou dist\ du depot.
function Find-Binary([string]$name) {
    foreach ($d in @($PSScriptRoot, (Join-Path $PSScriptRoot '..\bin'), (Join-Path $PSScriptRoot '..\dist'))) {
        $p = Join-Path $d $name
        if (Test-Path $p) { return (Resolve-Path $p).Path }
    }
    Write-Host "Introuvable : $name (a cote de install.ps1, ou dans bin\ / dist\)" -ForegroundColor Red
    exit 2
}

try {
    if ($Role -eq 'Server') {
        if (-not (Test-Admin)) {
            # Relance en administrateur avec les memes parametres : un double-clic suffit.
            $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Role', 'Server')
            if ($Dir) { $argList += @('-Dir', "`"$Dir`"") }
            if ($Lan) { $argList += '-Lan' }
            if ($Tls) { $argList += '-Tls' }
            if ($Uninstall) { $argList += '-Uninstall' }
            if ($Purge) { $argList += '-Purge' }
            $p = Start-Process powershell -Verb RunAs -ArgumentList $argList -Wait -PassThru
            exit $p.ExitCode
        }
        if (-not $Dir) { $Dir = Join-Path $env:ProgramData 'Seuranta' }

        if ($Uninstall) {
            if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
                Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
                Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
            }
            Get-Process seuranta-server -ErrorAction SilentlyContinue | Stop-Process -Force
            Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
            Start-Sleep -Milliseconds 500
            Remove-Item (Join-Path $Dir 'seuranta-server.exe') -Force -ErrorAction SilentlyContinue
            if ($Purge) { Remove-Item $Dir -Recurse -Force -ErrorAction SilentlyContinue; Write-Host 'Base et sauvegardes supprimees.' }
            else { Write-Host "Serveur retire. La base reste dans $Dir (utiliser -Purge pour la supprimer)." }
            exit 0
        }

        $src = Find-Binary 'seuranta-server.exe'
        New-Item -ItemType Directory -Path $Dir -Force | Out-Null
        # Mise a jour : on arrete l'ancienne version avant de remplacer son fichier (Windows verrouille un exe en cours).
        if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }
        Get-Process seuranta-server -ErrorAction SilentlyContinue | Stop-Process -Force
        Start-Sleep -Milliseconds 500
        $exe = Join-Path $Dir 'seuranta-server.exe'
        Copy-Item $src $exe -Force

        $addr = if ($Lan) { "0.0.0.0:$Port" } else { "127.0.0.1:$Port" }
        $srvArgs = "-addr $addr"
        if ($Tls) { $srvArgs += ' -tls' }
        $action = New-ScheduledTaskAction -Execute $exe -Argument $srvArgs -WorkingDirectory $Dir
        $trigger = New-ScheduledTaskTrigger -AtStartup
        $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
        # Redemarre seul en cas de plantage (3 essais, 1 minute d'ecart) ; pas de limite de duree.
        $settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null

        Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
        if ($Lan) {
            New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private | Out-Null
        }
        Start-ScheduledTask -TaskName $TaskName
        $scheme = if ($Tls) { 'https' } else { 'http' }
        Write-Host "Serveur installe dans $Dir, demarre a chaque demarrage de Windows, ecoute sur ${scheme}://${addr}."
        if ($Tls) {
            # Le certificat est cree au premier demarrage : on attend son apparition pour afficher l'empreinte.
            $crt = Join-Path $Dir 'tls\server.crt'
            for ($i = 0; $i -lt 20 -and -not (Test-Path $crt); $i++) { Start-Sleep -Milliseconds 500 }
            if (Test-Path $crt) {
                $c = New-Object Security.Cryptography.X509Certificates.X509Certificate2($crt)
                $fp = ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256Managed).ComputeHash($c.RawData)) -replace '-', '').ToLower()
                Write-Host "Empreinte du certificat : $fp"
                Write-Host "Agent : -CertSha256 $fp   |   App : trust-cert.ps1 -Server https://IP:$Port -Fingerprint $fp"
            }
        }
        Write-Host "Premier lancement : ouvrir l'app et creer le code parent. Sauvegardes quotidiennes dans $Dir\backups."
        exit 0
    }

    # ---- Agent ----
    # Mode simple : dans la session de l'enfant, demarrage a l'ouverture de session, sans droits administrateur.
    # Mode -Protected (administrateur) : l'enfant ne peut ni supprimer ni modifier l'agent.
    #   - fichiers dans %ProgramData%\Seuranta\agent, en lecture seule pour les comptes standard (seul agent.log est inscriptible)
    #   - tache planifiee " SeurantaAgent " creee par l'administrateur : lancee a chaque ouverture de session ET toutes les
    #     minutes (si l'enfant ferme l'agent, il revient en moins d'une minute ; le parent voit " agent hors-ligne " au journal)
    #   - -ChildUser : ne s'applique qu'a ce compte Windows (sinon, a tous les comptes standard du PC)
    $AgentTask = 'SeurantaAgent'
    $GuardTask = 'SeurantaNetGuard'   # assistant SYSTEM : pause d'internet (pare-feu), cf. cmd/agent/netpause_windows.go
    if ($Protected -and -not (Test-Admin)) {
        # Relance en administrateur avec les memes parametres.
        $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Role', 'Agent', '-Protected')
        if ($Uninstall) { $argList += '-Uninstall' }
        if ($Server) { $argList += @('-Server', "`"$Server`"") }
        if ($Token) { $argList += @('-Token', "`"$Token`"") }
        if ($CertSha256) { $argList += @('-CertSha256', "`"$CertSha256`"") }
        if ($ChildUser) { $argList += @('-ChildUser', "`"$ChildUser`"") }
        if ($Dir) { $argList += @('-Dir', "`"$Dir`"") }
        $p = Start-Process powershell -Verb RunAs -ArgumentList $argList -Wait -PassThru
        exit $p.ExitCode
    }
    if (-not $Dir) { $Dir = if ($Protected) { Join-Path $env:ProgramData 'Seuranta\agent' } else { Join-Path $env:LOCALAPPDATA 'Seuranta' } }
    $exe = Join-Path $Dir 'seuranta-agent.exe'

    if ($Uninstall) {
        foreach ($t in @($AgentTask, $GuardTask)) {
            if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) {
                Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue
                Unregister-ScheduledTask -TaskName $t -Confirm:$false
            }
        }
        if ($Protected) {
            # Retire aussi les regles de pause d'internet laissees par un arret brutal.
            & netsh advfirewall firewall delete rule name=SeurantaNetPause4 2>$null | Out-Null
            & netsh advfirewall firewall delete rule name=SeurantaNetPause6 2>$null | Out-Null
        }
        if ((Test-Path $exe) -and -not $Protected) { & $exe -uninstall }
        Get-Process seuranta-agent -ErrorAction SilentlyContinue | Stop-Process -Force
        Start-Sleep -Milliseconds 500
        Remove-Item $Dir -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host 'Agent retire.'
        exit 0
    }

    if (-not $Token) { Write-Host 'Le parametre -Token est obligatoire (jeton de l''appareil, ecran Enfants de l''app parent).' -ForegroundColor Red; exit 1 }
    if ($Server -notmatch '^https?://') { Write-Host '-Server doit commencer par http:// ou https://' -ForegroundColor Red; exit 1 }
    if ($ChildUser -and -not $Protected) { Write-Host '-ChildUser demande -Protected.' -ForegroundColor Red; exit 1 }
    if ($ChildUser -and -not (Get-LocalUser -Name $ChildUser -ErrorAction SilentlyContinue)) {
        Write-Host "Compte Windows introuvable : $ChildUser (le creer avec create-child-account.ps1)." -ForegroundColor Red; exit 1
    }
    $src = Find-Binary 'seuranta-agent.exe'
    foreach ($t in @($AgentTask, $GuardTask)) { if (Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue } }
    Get-Process seuranta-agent -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 500
    New-Item -ItemType Directory -Path $Dir -Force | Out-Null
    Copy-Item $src $exe -Force
    # config.json : encodage UTF-8 sans BOM (le BOM ferait echouer la lecture JSON de l'agent).
    $cfgObj = @{ server = $Server.TrimEnd('/'); token = $Token }
    if ($CertSha256) { $cfgObj.certSha256 = ($CertSha256 -replace '[: ]', '').ToLower() }
    $cfg = $cfgObj | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $Dir 'config.json'), $cfg, (New-Object Text.UTF8Encoding($false)))

    if (-not $Protected) {
        & $exe -install
        if ($LASTEXITCODE -ne 0) { throw 'echec de l''ajout au demarrage automatique' }
        Start-Process $exe -WorkingDirectory $Dir
        Write-Host "Agent installe dans $Dir et lance. Il redemarrera a chaque ouverture de session."
        exit 0
    }

    # Droits : heritage coupe, administrateurs et SYSTEM = controle total, utilisateurs = lecture / execution seulement.
    # SIDs bien connus (S-1-5-32-545 = Utilisateurs) : les noms de groupes changent avec la langue de Windows.
    $log = Join-Path $Dir 'agent.log'
    if (-not (Test-Path $log)) { New-Item -ItemType File -Path $log | Out-Null }
    $gateState = Join-Path $Dir 'gate.state'   # dernier etat de l'ecran d'acces : l'agent y ecrit en tant qu'enfant
    if (-not (Test-Path $gateState)) { New-Item -ItemType File -Path $gateState | Out-Null }
    & icacls $Dir /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null
    & icacls $log /grant '*S-1-5-32-545:M' | Out-Null    # seuls le journal et gate.state restent inscriptibles : l'agent y ecrit en tant qu'enfant
    & icacls $gateState /grant '*S-1-5-32-545:M' | Out-Null
    # Le jeton (config.json) reste lisible par l'agent mais pas modifiable ; un enfant technique pourrait le lire :
    # il ne permet que d'envoyer des mesures pour SON propre compte.

    $action = New-ScheduledTaskAction -Execute $exe -WorkingDirectory $Dir
    $logon = if ($ChildUser) { New-ScheduledTaskTrigger -AtLogOn -User $ChildUser } else { New-ScheduledTaskTrigger -AtLogOn }
    $every = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
    $logon.Repetition = $every.Repetition   # relance toutes les minutes ; " IgnoreNew " evite les doublons
    $principal = if ($ChildUser) { New-ScheduledTaskPrincipal -UserId $ChildUser -LogonType Interactive -RunLevel Limited }
                 else { New-ScheduledTaskPrincipal -GroupId 'S-1-5-32-545' -RunLevel Limited }
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $AgentTask -Action $action -Trigger $logon -Principal $principal -Settings $settings -Force | Out-Null
    # Assistant reseau (pause d'internet) : meme executable en mode -netguard, execute en SYSTEM des le demarrage de Windows.
    # Seul l'administrateur le cree ; l'enfant (compte standard) ne peut ni l'arreter ni modifier l'executable.
    $gAction = New-ScheduledTaskAction -Execute $exe -Argument '-netguard' -WorkingDirectory $Dir
    $gTrigger = New-ScheduledTaskTrigger -AtStartup
    $gPrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $gSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $GuardTask -Action $gAction -Trigger $gTrigger -Principal $gPrincipal -Settings $gSettings -Force | Out-Null
    Start-ScheduledTask -TaskName $GuardTask
    Write-Host "Assistant reseau (pause d'internet) installe : tache $GuardTask, executee en SYSTEM."
    Write-Host "Agent protege installe dans $Dir. Il demarre a chaque ouverture de session de $(if ($ChildUser) { $ChildUser } else { 'chaque compte standard' }) et est relance chaque minute."
    Write-Host "Se deconnecter puis se reconnecter avec le compte de l'enfant pour le lancer."
    exit 0
}
catch {
    Write-Host "ERREUR : $_" -ForegroundColor Red
    exit 4
}
