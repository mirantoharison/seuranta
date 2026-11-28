import { useCallback, useEffect, useRef, useState } from 'react'

const CACHE_PREFIX = 'seuranta.cache.'

// Cache mémoire + localStorage : au retour sur un onglet, au changement d'enfant ou au
// redémarrage de l'app, l'écran affiche tout de suite la dernière valeur connue (marquée
// `stale`) au lieu d'un écran vide, puis la remplace dès que le serveur répond.
const memory = new Map<string, unknown>()

function readCache<T>(key?: string): T | null {
  if (!key) return null
  if (memory.has(key)) return memory.get(key) as T
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key)
    if (raw) { const v = JSON.parse(raw) as T; memory.set(key, v); return v }
  } catch { /* stockage indisponible ou corrompu : on repart sans cache */ }
  return null
}

function writeCache(key: string | undefined, value: unknown) {
  if (!key) return
  memory.set(key, value)
  try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value)) } catch { /* quota : cache mémoire seul */ }
}

/** À appeler à la déconnexion / reconfiguration : le cache d'un compte ne doit pas s'afficher chez un autre. */
export function clearPollCache() {
  memory.clear()
  try {
    Object.keys(localStorage).filter(k => k.startsWith(CACHE_PREFIX)).forEach(k => localStorage.removeItem(k))
  } catch { /* rien à nettoyer */ }
}

/**
 * Charge `fn` au montage puis toutes les `ms` ms (ms <= 0 : pas d'actualisation automatique,
 * seulement `reload`). Les erreurs sont exposées, pas avalées. `updatedAt` = dernier succès.
 *
 * Garanties d'exactitude de l'affichage :
 * - jamais deux requêtes qui se chevauchent, et une réponse plus ancienne qu'une réponse déjà
 *   affichée est ignorée (sinon un vieux chiffre « revient » à l'écran) ;
 * - le prochain tirage est planifié `ms` après la FIN du précédent mesuré sur l'horloge
 *   monotone → pas de rafales ni de dérive après une mise en veille de l'onglet ;
 * - onglet masqué : on n'interroge pas, et au retour on rattrape immédiatement ;
 * - `cacheKey` : dernière valeur affichée tout de suite (`stale` jusqu'à la 1re réponse).
 *
 * `receivedAt` (performance.now, horloge monotone) date la réponse pour l'horloge locale des
 * compteurs (cf. useLiveUsage) ; 0 tant que la donnée vient du cache.
 */
export function usePoll<T>(fn: () => Promise<T>, ms = 10_000, deps: unknown[] = [], cacheKey?: string) {
  const [data, setData] = useState<T | null>(() => readCache<T>(cacheKey))
  const [error, setError] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [receivedAt, setReceivedAt] = useState(0)
  const [stale, setStale] = useState(() => readCache<T>(cacheKey) !== null)
  const issued = useRef(0) // n° de la dernière requête lancée
  const shown = useRef(0) // n° de la dernière réponse affichée

  // Changement de clé (autre enfant) : repartir de SON cache, pas de la donnée de l'ancien.
  const lastKey = useRef(cacheKey)
  useEffect(() => {
    if (lastKey.current === cacheKey) return
    lastKey.current = cacheKey
    const c = readCache<T>(cacheKey)
    setData(c); setStale(c !== null); setReceivedAt(0)
  }, [cacheKey])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => {
    const n = ++issued.current
    return fn().then(d => {
      if (n < shown.current) return
      shown.current = n
      writeCache(cacheKey, d)
      setData(d); setError(null); setUpdatedAt(new Date()); setReceivedAt(performance.now()); setStale(false)
    }).catch(e => { if (n >= shown.current) setError(e.message) })
  }, [...deps, cacheKey])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const schedule = () => {
      if (stopped || ms <= 0) return
      timer = setTimeout(async () => {
        if (!document.hidden) await load()
        schedule()
      }, ms)
    }
    const catchUp = () => {
      if (document.hidden) return
      clearTimeout(timer)
      load().finally(schedule)
    }
    load().finally(schedule)
    document.addEventListener('visibilitychange', catchUp)
    window.addEventListener('focus', catchUp)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', catchUp)
      window.removeEventListener('focus', catchUp)
    }
  }, [load, ms])
  return { data, error, reload: load, updatedAt, receivedAt, stale }
}
