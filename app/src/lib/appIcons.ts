import { useEffect, useSyncExternalStore } from 'react'
import { api } from '@/lib/api'

/**
 * Cache des icônes d'applications.
 *
 * Pourquoi : l'agent envoie l'icône UNE fois au serveur ; ici on ne la redemande jamais tant qu'on
 * l'a. Elle vit en mémoire (affichage instantané, zéro scintillement) et dans localStorage (elle est
 * encore là au prochain lancement, avant même que le serveur réponde). Les demandes sont groupées :
 * une liste de 20 applis = une seule requête, pas vingt.
 *
 * Une icône absente du serveur (l'agent ne l'a pas encore envoyée) n'est pas mémorisée comme
 * « inexistante » : on réessaie, au plus toutes les RETRY_MS, tant que l'écran l'affiche.
 */

const LS_KEY = 'seuranta.icons'
const MAX_KEPT = 300 // bornes du stockage (≈ 4 Ko base64 par icône → ~1,2 Mo au pire)
const RETRY_MS = 30_000
const BATCH = 50 // ≤ plafond serveur (maxIconQuery)

const known = new Map<string, string>() // exe → data URL
const lastTry = new Map<string, number>() // exe → dernier essai (ms)
const queue = new Set<string>()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined

try {
  const raw = localStorage.getItem(LS_KEY)
  if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, string>)) known.set(k, v)
} catch { /* stockage indisponible ou corrompu : on repart sans cache */ }

const notify = () => listeners.forEach(l => l())

function persist() {
  try {
    const entries = [...known.entries()].slice(-MAX_KEPT) // les plus récentes d'abord conservées
    localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch { /* quota : le cache mémoire suffit */ }
}

async function flush() {
  timer = undefined
  const names = [...queue].slice(0, BATCH)
  names.forEach(n => queue.delete(n))
  if (names.length === 0) return
  try {
    const found = await api.appIcons(names)
    for (const [exe, b64] of Object.entries(found)) known.set(exe, `data:image/png;base64,${b64}`)
    if (Object.keys(found).length) { persist(); notify() }
  } catch { /* serveur injoignable ou ancien : on réessaiera plus tard */ }
  if (queue.size > 0) timer = setTimeout(flush, 0)
}

/** Demande l'icône d'une appli (sans effet si on l'a ou si un essai est trop récent). */
export function requestIcon(exe: string) {
  if (!exe || known.has(exe) || queue.has(exe)) return
  const now = Date.now()
  if (now - (lastTry.get(exe) ?? 0) < RETRY_MS) return
  lastTry.set(exe, now)
  queue.add(exe)
  timer ??= setTimeout(flush, 40) // laisse les autres lignes de la liste s'ajouter au même lot
}

/** À appeler quand on change de serveur : ses icônes ne sont pas celles du précédent. */
export function clearIconCache() {
  known.clear(); lastTry.clear(); queue.clear()
  try { localStorage.removeItem(LS_KEY) } catch { /* rien à nettoyer */ }
  notify()
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** Data URL de l'icône (undefined tant qu'on ne l'a pas). Se met à jour dès qu'elle arrive. */
export function useAppIcon(exe?: string): string | undefined {
  const icon = useSyncExternalStore(subscribe, () => (exe ? known.get(exe) : undefined))
  useEffect(() => {
    if (!exe || icon) return
    requestIcon(exe)
    const t = setInterval(() => requestIcon(exe), RETRY_MS)
    return () => clearInterval(t)
  }, [exe, icon])
  return icon
}
