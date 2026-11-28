/**
 * Lancement d'applications depuis l'écran enfant. Ne fonctionne que dans l'application Seuranta (Tauri) : un navigateur
 * ne peut pas lancer de programme. Le garde-fou est dans src-tauri (chemin absolu, .exe existant, hors liste interdite).
 */

/** Vrai si l'écran tourne dans l'application Seuranta (et non dans un navigateur de développement). */
export const canLaunch = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/** Demande à l'application de lancer l'exécutable ; rejette avec un message lisible si c'est refusé ou impossible. */
export async function launchApp(path: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    await invoke('launch_app', { path })
  } catch (e) {
    throw new Error(typeof e === 'string' ? e : (e as Error).message)
  }
}

/**
 * Installe ou retire l'assistant réseau (pause d'internet). Windows demande les identifiants d'un administrateur (UAC) :
 * l'enfant seul ne peut pas aboutir. Le chemin de l'agent est fixé côté Rust, jamais fourni d'ici.
 */
export async function netguardSetup(remove: boolean): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    return await invoke<string>('netguard_setup', { remove })
  } catch (e) {
    throw new Error(typeof e === 'string' ? e : (e as Error).message)
  }
}

/** État du service Windows du serveur (lecture seule, sans droits) : running | stopped | pending | absent | unknown. */
export type ServiceState = 'running' | 'stopped' | 'pending' | 'absent' | 'unknown'
export async function serverServiceStatus(): Promise<ServiceState> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<ServiceState>('server_service_status')
}

/** Installe / désinstalle / démarre / arrête le service. Windows demande un administrateur (UAC). */
export async function serverService(action: 'install' | 'uninstall' | 'start' | 'stop', lan: boolean): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core')
  try {
    return await invoke<string>('server_service', { action, lan })
  } catch (e) {
    throw new Error(typeof e === 'string' ? e : (e as Error).message)
  }
}

const AUTO_KEY = 'seuranta.autoServer'
const PATH_KEY = 'seuranta.serverPath'
export const autoServer = {
  get enabled() { try { return localStorage.getItem(AUTO_KEY) === '1' } catch { return false } },
  set enabled(v: boolean) { try { localStorage.setItem(AUTO_KEY, v ? '1' : '0') } catch { /* réglage non mémorisé */ } },
  get path() { try { return localStorage.getItem(PATH_KEY) ?? '' } catch { return '' } },
  set path(v: string) { try { localStorage.setItem(PATH_KEY, v.trim()) } catch { /* réglage non mémorisé */ } },
}

/**
 * Démarrage de SECOURS : à l'ouverture de l'app parent, si le réglage est actif et que le serveur ne répond pas,
 * on le lance (sans service, sans élévation). Sans effet hors de l'application Seuranta.
 */
export async function ensureServer(serverUrl: string): Promise<void> {
  if (!canLaunch() || !autoServer.enabled) return
  try {
    const r = await fetch(serverUrl + '/api/status', { signal: AbortSignal.timeout(1500) })
    if (r.ok) return
  } catch { /* injoignable : on tente de le démarrer */ }
  const { invoke } = await import('@tauri-apps/api/core')
  try { await invoke('server_spawn', { path: autoServer.path || null }) } catch { /* l'écran de connexion affichera « serveur injoignable » */ }
}

/** Chemin par défaut du serveur (C:/ProgramData/Seuranta/seuranta-server.exe). */
export async function serverDefaultPath(): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<string>('server_default_path')
}

/** Boîte « Ouvrir un fichier » de Windows pour choisir seuranta-server.exe ; null si annulé. */
export async function pickServerFile(start: string): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<string | null>('pick_server_file', { start })
}
