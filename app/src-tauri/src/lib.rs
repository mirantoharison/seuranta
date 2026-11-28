#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Component, Path};
use tauri::Manager;

/// Programmes qu'on ne lance JAMAIS depuis l'écran enfant : interpréteurs, outils d'administration et
/// de contournement. L'écran enfant ne doit pouvoir relancer que des applications « normales ».
const BLOCKED: &[&str] = &[
  "cmd.exe", "powershell.exe", "pwsh.exe", "wscript.exe", "cscript.exe", "mshta.exe", "wsl.exe", "bash.exe",
  "regsvr32.exe", "rundll32.exe", "reg.exe", "regedit.exe", "taskkill.exe", "tasklist.exe", "schtasks.exe",
  "sc.exe", "net.exe", "net1.exe", "msiexec.exe", "wmic.exe", "bitsadmin.exe", "certutil.exe", "conhost.exe",
  "taskmgr.exe", "mmc.exe", "control.exe", "gpedit.msc", "seuranta-agent.exe", "seuranta-server.exe",
];

/// Lance une application du PC (celle qu'on a vue dans « Tes applications »).
///
/// IMPORTANT : le chemin vient du serveur (déclaré par l'agent), donc on ne lui fait pas confiance aveuglément :
/// chemin absolu, sans « .. », fichier .exe existant, hors liste de programmes interdits. Le processus est
/// détaché : fermer Seuranta ne ferme pas l'application lancée. Le quota de la catégorie reste appliqué par
/// l'agent, qui ferme une application dont la limite est atteinte.
#[tauri::command]
fn launch_app(path: String) -> Result<(), String> {
  let p = Path::new(&path);
  if !p.is_absolute() {
    return Err("chemin non absolu".into());
  }
  if p.components().any(|c| matches!(c, Component::ParentDir)) {
    return Err("chemin invalide".into());
  }
  let name = p
    .file_name()
    .and_then(|n| n.to_str())
    .ok_or("nom de fichier invalide")?
    .to_lowercase();
  if !name.ends_with(".exe") {
    return Err("ce n'est pas une application".into());
  }
  if BLOCKED.contains(&name.as_str()) {
    return Err("cette application ne peut pas être lancée d'ici".into());
  }
  if !p.is_file() {
    return Err("application introuvable sur ce PC".into());
  }
  let mut cmd = std::process::Command::new(p);
  if let Some(dir) = p.parent() {
    cmd.current_dir(dir);
  }
  // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP : l'application vit sa vie, indépendante de Seuranta.
  #[cfg(windows)]
  cmd.creation_flags(0x0000_0008 | 0x0000_0200);
  cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Installe (`remove` = faux) ou retire l'assistant réseau de la pause d'internet.
///
/// IMPORTANT : la validation par le code parent est faite par l'écran enfant AVANT l'appel ; le vrai garde-fou est ici
/// l'UAC de Windows (`-Verb RunAs`) : sans les identifiants d'un administrateur, rien ne se passe. Le chemin de l'agent
/// est FIXE (jamais fourni par l'écran) : seul l'agent protégé de `%ProgramData%/Seuranta/agent`, en lecture seule pour
/// l'enfant, est élevé — élever un fichier modifiable par l'enfant lui donnerait les droits administrateur.
#[tauri::command]
async fn netguard_setup(remove: bool) -> Result<String, String> {
  let base = std::env::var("ProgramData").map_err(|_| "dossier ProgramData introuvable")?;
  let exe = Path::new(&base).join("Seuranta").join("agent").join("seuranta-agent.exe");
  if !exe.is_file() {
    return Err("L'agent protégé n'est pas installé sur ce PC (install.ps1 -Protected).".into());
  }
  let arg = if remove { "-remove-netguard" } else { "-setup-netguard" };
  let script = format!(
    "$p = Start-Process -FilePath '{}' -ArgumentList '{}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode",
    exe.display().to_string().replace('\'', "''"),
    arg
  );
  let mut cmd = std::process::Command::new("powershell");
  cmd.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script]);
  #[cfg(windows)]
  cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  let status = cmd.status().map_err(|e| e.to_string())?;
  match status.code() {
    Some(0) => Ok(if remove { "Assistant retiré." } else { "Assistant installé." }.into()),
    Some(2) => Err("Emplacement de l'agent non sûr : réinstaller avec install.ps1 -Protected.".into()),
    Some(3) => Err("Le planificateur Windows a refusé la tâche (ou config.json est absent).".into()),
    Some(4) => Err("Droits administrateur manquants.".into()),
    _ => Err("Opération annulée ou refusée par Windows (identifiants administrateur requis).".into()),
  }
}

/// Chemin FIXE du serveur installé en service : seul `%ProgramData%\Seuranta\seuranta-server.exe` (non modifiable par un
/// compte standard) peut être élevé — élever un fichier que l'enfant pourrait remplacer lui donnerait les droits SYSTEM.
fn service_exe() -> Result<std::path::PathBuf, String> {
  let base = std::env::var("ProgramData").map_err(|_| "dossier ProgramData introuvable".to_string())?;
  let exe = Path::new(&base).join("Seuranta").join("seuranta-server.exe");
  if exe.is_file() {
    Ok(exe)
  } else {
    Err("Le serveur n'est pas dans C:/ProgramData/Seuranta : lance d'abord install.cmd -Role Server (copie le serveur à cet endroit).".into())
  }
}

/// État du service Windows « SeurantaServer » : running | stopped | pending | absent | unknown. Lecture seule : aucun droit requis.
#[tauri::command]
fn server_service_status() -> String {
  let mut cmd = std::process::Command::new("sc");
  cmd.args(["query", "SeurantaServer"]);
  #[cfg(windows)]
  cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  match cmd.output() {
    Ok(o) => {
      let out = String::from_utf8_lossy(&o.stdout).to_uppercase();
      if out.contains("RUNNING") && !out.contains("PENDING") {
        "running".into()
      } else if out.contains("STOPPED") {
        "stopped".into()
      } else if out.contains("PENDING") {
        "pending".into()
      } else if o.status.code() == Some(1060) || out.contains("1060") {
        "absent".into()
      } else {
        "unknown".into()
      }
    }
    Err(_) => "unknown".into(),
  }
}

/// Installe, désinstalle, démarre ou arrête le service du serveur. Windows demande un administrateur (UAC) : c'est le
/// vrai garde-fou. `lan` : écouter sur le réseau (enfants, téléphone) plutôt que sur cet ordinateur seulement.
#[tauri::command]
async fn server_service(action: String, lan: bool) -> Result<String, String> {
  if !["install", "uninstall", "start", "stop"].contains(&action.as_str()) {
    return Err("action inconnue".into());
  }
  let exe = service_exe()?;
  let addr = if lan { "0.0.0.0:8731" } else { "127.0.0.1:8731" };
  let script = format!(
    "$p = Start-Process -FilePath '{}' -ArgumentList '-svc {} -addr {}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode",
    exe.display().to_string().replace('\'', "''"),
    action,
    addr
  );
  let mut cmd = std::process::Command::new("powershell");
  cmd.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script]);
  #[cfg(windows)]
  cmd.creation_flags(0x0800_0000);
  let status = cmd.status().map_err(|e| e.to_string())?;
  match status.code() {
    Some(0) => Ok(match action.as_str() {
      "install" => "Service installé et démarré.",
      "uninstall" => "Service désinstallé (la base est conservée).",
      "start" => "Service démarré.",
      _ => "Service arrêté.",
    }
    .into()),
    Some(2) => Err("Emplacement du serveur non sûr : il doit être dans C:/ProgramData/Seuranta (install.cmd -Role Server).".into()),
    Some(3) => Err("Windows a refusé l'opération (service déjà dans cet état, ou port occupé).".into()),
    Some(4) => Err("Droits administrateur manquants.".into()),
    _ => Err("Opération annulée ou refusée par Windows (identifiants administrateur requis).".into()),
  }
}

/// Chemin par défaut du serveur (affiché dans les Réglages, avec des « / » pour rester lisible).
#[tauri::command]
fn server_default_path() -> String {
  let base = std::env::var("ProgramData").unwrap_or_else(|_| "C:/ProgramData".into());
  Path::new(&base).join("Seuranta").join("seuranta-server.exe").display().to_string().replace('\\', "/")
}

/// Ouvre la boîte « Ouvrir un fichier » de Windows pour choisir `seuranta-server.exe` ; renvoie le chemin, ou rien si
/// l'utilisateur annule. Aucune dépendance : une fenêtre PowerShell/WinForms (STA), au premier plan.
#[tauri::command]
async fn pick_server_file(start: Option<String>) -> Result<Option<String>, String> {
  let dir = start
    .and_then(|p| Path::new(&p.replace('/', "\\")).parent().map(|d| d.display().to_string()))
    .filter(|d| Path::new(d).is_dir())
    .unwrap_or_default();
  let script = format!(
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; \
     $o = New-Object System.Windows.Forms.Form -Property @{{TopMost=$true; ShowInTaskbar=$false; Opacity=0}}; \
     $o.Show(); $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'seuranta-server.exe|seuranta-server.exe'; \
     $d.Title = 'Choisir seuranta-server.exe'; $d.InitialDirectory = '{}'; \
     if ($d.ShowDialog($o) -eq 'OK') {{ Write-Output $d.FileName }}",
    dir.replace('\'', "''")
  );
  let mut cmd = std::process::Command::new("powershell");
  cmd.args(["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", &script]);
  #[cfg(windows)]
  cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
  let out = cmd.output().map_err(|e| e.to_string())?;
  let picked = String::from_utf8_lossy(&out.stdout).trim().replace('\\', "/");
  Ok(if picked.is_empty() { None } else { Some(picked) })
}

/// Démarrage de SECOURS du serveur à l'ouverture de l'app parent (sans service) : lance `seuranta-server.exe`, sans
/// élévation, détaché. Le fichier doit s'appeler exactement `seuranta-server.exe` ; sans chemin, celui de ProgramData.
#[tauri::command]
fn server_spawn(path: Option<String>) -> Result<(), String> {
  let exe = match path.filter(|p| !p.trim().is_empty()) {
    Some(p) => std::path::PathBuf::from(p),
    None => service_exe()?,
  };
  if !exe.is_absolute() || exe.components().any(|c| matches!(c, Component::ParentDir)) {
    return Err("chemin invalide".into());
  }
  if exe.file_name().and_then(|n| n.to_str()).map(|n| n.to_lowercase()) != Some("seuranta-server.exe".into()) {
    return Err("le fichier doit s'appeler seuranta-server.exe".into());
  }
  if !exe.is_file() {
    return Err("serveur introuvable à cet emplacement".into());
  }
  let mut cmd = std::process::Command::new(&exe);
  cmd.args(["--addr", "0.0.0.0:8731"]);
  if let Some(dir) = exe.parent() {
    cmd.current_dir(dir);
  }
  #[cfg(windows)]
  cmd.creation_flags(0x0000_0008 | 0x0000_0200 | 0x0800_0000); // détaché, nouveau groupe, sans fenêtre
  cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Ramène la fenêtre principale au premier plan (alerte à l'enfant : elle doit la voir même si elle était derrière ou réduite).
#[tauri::command]
fn show_main_window(app: tauri::AppHandle) {
  if let Some(w) = app.get_webview_window("main") {
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![launch_app, show_main_window, netguard_setup, server_service_status, server_service, server_spawn, server_default_path, pick_server_file])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
