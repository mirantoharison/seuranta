import { useEffect, useRef, useState } from 'react'
import type { CategoryStat, Live } from '@/lib/api'

/** Fraîcheur de l'estimation : au-delà, l'agent est probablement muet, on arrête d'avancer. */
const capSec = (syncSec: number) => syncSec * 1.5 + 2

// Réglages du recalage (secondes, secondes/seconde). Voir le commentaire du hook.
const GAIN = 0.5 // correction par seconde d'écart : écart de 1 s → vitesse 1,5×
const MAX_RATE = 3 // vitesse maximale de rattrapage (jamais de saut visible en dessous)
const SNAP_UP = 8 // retard > 8 s (onglet resté caché, cache périmé) : on se recale d'un coup
const SNAP_DOWN = 15 // avance > 15 s (nouveau jour, base remise à zéro) : idem, vers le bas

interface Source {
  categories: CategoryStat[]
  live: Live
  serverNow: number
  child: { id: number; syncSec: number }
}

/** Ce que dit le serveur à l'instant `at` (horloge monotone locale) : la « vérité » à rejoindre. */
interface Truth {
  base: Record<string, number> // usedSec par catégorie, tel que stocké
  running: Set<string> // catégories décomptées en ce moment
  age: number // secondes écoulées entre la dernière mesure de l'agent et la réponse
  at: number // performance.now() à la réception
  cap: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Compteurs d'affichage SANS SAUT.
 *
 * Problème : le serveur ne connaît que des secondes entières, livrées à des instants irréguliers
 * (l'agent envoie 0, 1 ou 2 s selon qu'un tick tombe juste avant ou juste après la clôture d'une
 * seconde). Recopier ces valeurs telles quelles donne un compteur qui se fige puis saute de 2 s.
 *
 * Solution : le compteur affiché est une horloge locale CONTINUE (valeur flottante, avancée à
 * chaque image) qui court à 1 s/s tant que la catégorie est décomptée, et que chaque réponse du
 * serveur ne fait que RECALER en douceur :
 *
 *   cible   = usedSec (serveur) + âge de la mesure + temps écoulé depuis la réponse
 *   vitesse = clamp(1 + GAIN × (cible − affiché), 0, MAX_RATE)
 *
 * - petit écart (le cas normal, ±1 s de gigue) : la vitesse reste entre 0,5× et 1,5×, invisible ;
 * - affiché en avance sur la cible : on ralentit (jusqu'à s'arrêter), JAMAIS de retour en arrière ;
 * - en retard : on accélère (jusqu'à MAX_RATE×) au lieu de sauter ;
 * - catégorie non décomptée (pause, absence, hors-ligne) : on rejoint la cible vers le haut puis on
 *   se fige ;
 * - écart énorme (onglet caché longtemps, minuit, cache périmé) : seul cas où l'on se recale d'un coup.
 *
 * Jamais en avance de façon durable : la cible est plafonnée (capSec) et ne progresse que si l'état
 * est « counting ». `receivedAt` = 0 (donnée venue du cache) : valeur figée, rien n'est extrapolé.
 */
export function useLiveUsage(src: Source | null, receivedAt: number) {
  const truth = useRef<Truth | null>(null)
  const value = useRef(new Map<string, number>()) // valeur continue par catégorie
  const shown = useRef(new Map<string, number>()) // partie entière affichée (copie de `display`)
  const lastFrame = useRef(0)
  const childId = useRef<number | undefined>(undefined)
  // Ce que l'écran affiche : en état React (et non lu dans un ref au rendu) ; remplacé seulement
  // quand un entier change, donc au plus un rendu par seconde et par catégorie.
  const [display, setDisplay] = useState<Record<string, number>>({})

  // Nouvelle donnée : on met à jour la cible, pas l'affichage.
  useEffect(() => {
    if (!src) { truth.current = null; return }
    if (childId.current !== src.child.id) { // autre enfant : repartir de zéro
      childId.current = src.child.id
      value.current.clear(); shown.current.clear()
    }
    const counting = src.live?.state === 'counting' && receivedAt > 0
    truth.current = {
      base: Object.fromEntries(src.categories.map(c => [c.category, c.usedSec])),
      running: new Set<string>(counting ? [src.live.category, ...(src.live.also ?? [])].filter((c): c is string => !!c) : []),
      age: counting && src.live.seenAt ? Math.max(0, src.serverNow - src.live.seenAt) : 0,
      at: receivedAt > 0 ? receivedAt : performance.now(),
      cap: capSec(src.child.syncSec || 10),
    }
  }, [src, receivedAt])

  // Boucle d'images : une seule, qui ne redessine que lorsqu'un entier affiché change.
  useEffect(() => {
    let raf = 0
    const step = (t: number) => {
      raf = requestAnimationFrame(step)
      const tr = truth.current
      const dt = lastFrame.current ? Math.min((t - lastFrame.current) / 1000, 1) : 0
      lastFrame.current = t
      if (!tr) return
      let changed = false
      for (const [cat, base] of Object.entries(tr.base)) {
        const running = tr.running.has(cat)
        const target = base + (running ? Math.min(tr.age + Math.max(0, t - tr.at) / 1000, tr.cap) : 0)
        let v = value.current.get(cat)
        if (v === undefined || target - v > SNAP_UP || v - target > SNAP_DOWN) {
          v = target
        } else if (running) {
          v += dt * clamp(1 + GAIN * (target - v), 0, MAX_RATE)
        } else {
          v += clamp(target - v, 0, MAX_RATE * dt) // forward seulement : jamais de recul
        }
        value.current.set(cat, v)
        const whole = Math.floor(v + 1e-6)
        if (shown.current.get(cat) !== whole) { shown.current.set(cat, whole); changed = true }
      }
      if (changed) setDisplay(Object.fromEntries(shown.current))
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [])

  /** Durée utilisée (secondes entières) d'une catégorie, lissée. */
  const used = (c: CategoryStat) => display[c.category] ?? c.usedSec
  /** Reste avant la limite (secondes), jamais négatif ; null = illimité. */
  const remaining = (c: CategoryStat) => (c.limitMin > 0 ? Math.max(0, (c.limitMin + c.extraMin) * 60 - used(c)) : null)
  const total = (src?.categories ?? []).reduce((n, c) => n + used(c), 0)
  return { used, remaining, total }
}
