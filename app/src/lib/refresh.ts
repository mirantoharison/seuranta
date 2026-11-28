import { useState } from 'react'
import { lazy, tr } from '@/lib/i18n'

const KEY = 'seuranta.refreshMs'

/**
 * Choix d'actualisation. Le mode Live (1 s) demande aussi au serveur de faire envoyer une mesure
 * à l'agent chaque seconde (?live=1) : sans cela, rafraîchir sous 10 s n'afficherait rien de nouveau.
 */
export const REFRESH_OPTIONS = lazy(() => ([
  { ms: 1_000, label: 'Live (1 s)' },
  { ms: 10_000, label: '10 s' },
  { ms: 30_000, label: '30 s' },
  { ms: 60_000, label: '1 min' },
  { ms: 300_000, label: '5 min' },
  { ms: 0, label: tr('Manuel', 'Manual') },
] as const))

const DEFAULT_MS = 10_000

export const LIVE_MS = 1_000

/** Les listes secondaires (demandes, enfants) n'ont pas besoin d'un tirage par seconde. */
export const slowMs = (ms: number) => (ms > 0 && ms < 10_000 ? 10_000 : ms)

/** Afficher les secondes seulement si l'écran bouge assez vite pour qu'elles aient un sens. */
export const showSeconds = (ms: number) => ms > 0 && ms <= 30_000

function read(): number {
  const v = Number(localStorage.getItem(KEY))
  return REFRESH_OPTIONS.some(o => o.ms === v) && localStorage.getItem(KEY) !== null ? v : DEFAULT_MS
}

/** Intervalle d'actualisation persistant (localStorage), partagé par tous les onglets du dashboard. */
export function useRefreshMs() {
  const [ms, setMs] = useState(read)
  const update = (v: number) => { localStorage.setItem(KEY, String(v)); setMs(v) }
  return [ms, update] as const
}
