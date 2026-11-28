# Fait confiance au certificat HTTPS auto-signe du serveur Seuranta (pour l'app, sur ce PC).
#
#   .\trust-cert.ps1 -Server https://192.168.1.10:8731 -Fingerprint <empreinte affichee par le serveur>
#
# L'empreinte SHA-256 est affichee dans le journal du serveur au demarrage avec -tls (et par install.ps1 -Role Server -Tls).
# IMPORTANT : le script REFUSE d'importer un certificat dont l'empreinte differe : sans cette comparaison, n'importe qui sur le
# reseau pourrait se faire passer pour le serveur. Le certificat va dans le magasin de l'utilisateur courant (pas d'admin).
#
# Codes de sortie : 0 succes, 1 parametres, 2 telechargement impossible, 3 empreinte differente, 4 echec inattendu.
# NB : ce fichier reste volontairement en ASCII (PowerShell 5.1 lit les scripts sans BOM en ANSI).
param(
    [Parameter(Mandatory)][string]$Server,
    [Parameter(Mandatory)][string]$Fingerprint
)
$ErrorActionPreference = 'Stop'
try {
    if ($Server -notmatch '^https://') { Write-Host '-Server doit commencer par https://' -ForegroundColor Red; exit 1 }
    $want = ($Fingerprint -replace '[: ]', '').ToLower()
    if ($want -notmatch '^[0-9a-f]{64}$') { Write-Host 'Empreinte invalide : 64 caracteres hexadecimaux attendus.' -ForegroundColor Red; exit 1 }

    # Telechargement SANS verifier le certificat (c'est justement lui qu'on recupere) ; la verification est l'empreinte.
    $tmp = Join-Path $env:TEMP ('seuranta-' + [guid]::NewGuid().ToString('N') + '.crt')
    try {
        $handler = New-Object System.Net.Http.HttpClientHandler
        $handler.ServerCertificateCustomValidationCallback = { $true }
        $client = New-Object System.Net.Http.HttpClient($handler)
        $bytes = $client.GetByteArrayAsync($Server.TrimEnd('/') + '/api/tls/cert').GetAwaiter().GetResult()
        $text = [Text.Encoding]::ASCII.GetString($bytes)
        $b64 = ($text -replace '-----[A-Z ]+-----', '' -replace '\s', '')
        [IO.File]::WriteAllBytes($tmp, [Convert]::FromBase64String($b64))
    } catch {
        Write-Host "Telechargement impossible : $_" -ForegroundColor Red
        exit 2
    }
    $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($tmp)
    $got = ([BitConverter]::ToString((New-Object Security.Cryptography.SHA256Managed).ComputeHash($cert.RawData)) -replace '-', '').ToLower()
    if ($got -ne $want) {
        Remove-Item $tmp -Force -ErrorAction SilentlyContinue
        Write-Host "EMPREINTE DIFFERENTE : le serveur presente $got" -ForegroundColor Red
        exit 3
    }
    Import-Certificate -FilePath $tmp -CertStoreLocation Cert:\CurrentUser\Root | Out-Null
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    Write-Host "Certificat approuve pour cet utilisateur ($($cert.Subject)). Relancer l'app Seuranta."
    exit 0
}
catch {
    Write-Host "ERREUR : $_" -ForegroundColor Red
    exit 4
}
