# Cree un compte Windows STANDARD (sans droits administrateur) pour l'enfant, puis explique comment y installer l'agent.
#
#   .\create-child-account.ps1 -Name lea
#   .\create-child-account.ps1 -Name lea -Server http://192.168.1.10:8731 -Token <jeton> -CertSha256 <empreinte>   # + installe l'agent protege
#
# Pourquoi : un enfant administrateur de son PC peut tout arreter, desinstaller ou contourner. Avec un compte standard et
# l'agent installe en mode protege (install.ps1 -Role Agent -Protected -ChildUser ...), il ne peut ni le supprimer, ni le
# modifier, ni arreter durablement la tache qui le relance. Le mot de passe est demande ici (jamais passe en argument) : le
# donner a l'enfant, ou le garder pour le parent selon la politique de la famille.
#
# Codes de sortie : 0 succes, 1 parametres, 2 le compte existe deja, 4 echec inattendu.
# NB : ce fichier reste volontairement en ASCII (PowerShell 5.1 lit les scripts sans BOM en ANSI).
param(
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9._-]{1,20}$')][string]$Name,
    [string]$Server,
    [string]$Token,
    [string]$CertSha256
)
$ErrorActionPreference = 'Stop'

function Test-Admin {
    ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

try {
    if (-not (Test-Admin)) {
        $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Name', $Name)
        if ($Server) { $argList += @('-Server', "`"$Server`"") }
        if ($Token) { $argList += @('-Token', "`"$Token`"") }
        if ($CertSha256) { $argList += @('-CertSha256', "`"$CertSha256`"") }
        $p = Start-Process powershell -Verb RunAs -ArgumentList $argList -Wait -PassThru
        exit $p.ExitCode
    }
    if (Get-LocalUser -Name $Name -ErrorAction SilentlyContinue) {
        Write-Host "Le compte $Name existe deja. Le supprimer d'abord, ou choisir un autre nom." -ForegroundColor Red
        exit 2
    }
    $pwd1 = Read-Host "Mot de passe du compte $Name" -AsSecureString
    $pwd2 = Read-Host 'Confirmer le mot de passe' -AsSecureString
    $a = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($pwd1))
    $b = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($pwd2))
    if ($a.Length -lt 6 -or $a -ne $b) { Write-Host 'Mots de passe differents ou trop courts (6 caracteres minimum).' -ForegroundColor Red; exit 1 }

    New-LocalUser -Name $Name -Password $pwd1 -FullName $Name -Description 'Compte enfant (standard) - Seuranta' -PasswordNeverExpires -UserMayNotChangePassword | Out-Null
    # Groupe Utilisateurs par son SID (S-1-5-32-545) : le nom depend de la langue de Windows.
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $Name
    # Garde-fou : ce compte ne doit jamais etre administrateur.
    $admins = Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue
    if ($admins | Where-Object { $_.Name -like "*\$Name" }) { Remove-LocalGroupMember -SID 'S-1-5-32-544' -Member $Name }
    Write-Host "Compte standard cree : $Name (aucun droit administrateur)."

    if ($Server -and $Token) {
        $inst = Join-Path $PSScriptRoot 'install.ps1'
        $args2 = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $inst, '-Role', 'Agent', '-Protected', '-ChildUser', $Name, '-Server', $Server, '-Token', $Token)
        if ($CertSha256) { $args2 += @('-CertSha256', $CertSha256) }
        & powershell @args2
        exit $LASTEXITCODE
    }
    Write-Host 'Etape suivante (agent protege, administrateur) :'
    Write-Host "  .\install.ps1 -Role Agent -Protected -ChildUser $Name -Server http://IP:8731 -Token <jeton>"
    exit 0
}
catch {
    Write-Host "ERREUR : $_" -ForegroundColor Red
    exit 4
}
