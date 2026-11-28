import { lazy, locale, tr } from '@/lib/i18n'
export const CATEGORY_LABEL: Record<string, string> = lazy(() => ({
  games: tr('Jeux', 'Games'), social: tr('Réseaux sociaux', 'Social'), video: tr('Vidéo', 'Video'), web: 'Web', school: tr('Scolaire', 'School'), other: tr('Autre', 'Other'),
}))
export const CATEGORIES = Object.keys(CATEGORY_LABEL)

/**
 * 3725 s → « 1 h 02 » ; < 1 h → « 42 min » (ou « 42 min 07 s » si `withSeconds`).
 * IMPORTANT : toujours la troncature, jamais l'arrondi — une durée affichée ne doit jamais
 * être en AVANCE sur ce qui s'est réellement écoulé (59,6 s ≠ « 1 min »). `withSeconds` suit
 * la fréquence d'actualisation choisie (cf. refresh.ts) : afficher les secondes quand on
 * rafraîchit toutes les 10 s, des minutes seules quand l'écran ne bouge que chaque minute.
 */
export function fmtDuration(sec: number, withSeconds = false): string {
  const s = Math.max(0, Math.floor(sec))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return withSeconds ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

export const fmtMin = (m: number) => fmtDuration(m * 60)

/** 3725 s → « 01:02:05 ». Troncature (jamais en avance), heures non plafonnées à 24. */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`
}

const DAY_FMT = lazy(() => new Intl.DateTimeFormat(locale(), { weekday: 'short' }))
export const weekdayShort = (day: string) => DAY_FMT.format(new Date(day + 'T12:00:00'))

/** « à l'instant », « il y a 5 min », « il y a 3 h », « il y a 2 j » à partir d'un écart en secondes. */
export function fmtAgo(sec: number): string {
  if (sec < 60) return tr("à l'instant", 'just now')
  if (sec < 3600) return tr(`il y a ${Math.floor(sec / 60)} min`, `${Math.floor(sec / 60)} min ago`)
  if (sec < 86400) return tr(`il y a ${Math.floor(sec / 3600)} h`, `${Math.floor(sec / 3600)} h ago`)
  return tr(`il y a ${Math.floor(sec / 86400)} j`, `${Math.floor(sec / 86400)} d ago`)
}

/** Tranches de date d'une liste (de la plus récente à la plus ancienne). */
export const DATE_GROUPS = lazy(() => ([
  { id: 'today', label: tr('Aujourd\'hui', 'Today') },
  { id: 'yesterday', label: tr('Hier', 'Yesterday') },
  { id: 'week', label: tr('Cette semaine', 'This week') },
  { id: 'month', label: tr('Ce mois-ci', 'This month') },
  { id: 'older', label: tr('Plus ancien', 'Older') },
] as const))
export type DateGroupId = (typeof DATE_GROUPS)[number]['id']

/**
 * Tranche d'un instant (secondes Unix) par rapport à `now`, en jours CALENDAIRES locaux : « hier » = la veille depuis
 * minuit, pas « il y a moins de 48 h ». « Cette semaine » commence le lundi ; « ce mois-ci » le 1er. Chaque instant
 * tombe dans la première tranche qui le contient (aujourd'hui > hier > semaine > mois > plus ancien).
 */
export function dateGroupOf(unix: number, now = new Date()): DateGroupId {
  const t = unix * 1000
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() // minuit local
  if (t >= day) return 'today'
  if (t >= new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()) return 'yesterday'
  const sinceMonday = (now.getDay() + 6) % 7 // lundi = 0
  if (t >= new Date(now.getFullYear(), now.getMonth(), now.getDate() - sinceMonday).getTime()) return 'week'
  if (t >= new Date(now.getFullYear(), now.getMonth(), 1).getTime()) return 'month'
  return 'older'
}

/** Répartit des éléments (déjà triés du plus récent au plus ancien) par tranche ; les tranches vides sont omises. */
export function groupByDate<T>(items: T[], at: (item: T) => number, now = new Date()) {
  return DATE_GROUPS
    .map(g => ({ ...g, items: items.filter(i => dateGroupOf(at(i), now) === g.id) }))
    .filter(g => g.items.length > 0)
}

export const timeAgo = (unix: number) => new Date(unix * 1000).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })

/** Couleur de chaque catégorie dans les graphes (teintes distinctes, lisibles en clair comme en sombre). */
export const CATEGORY_COLOR: Record<string, string> = Object.fromEntries(
  CATEGORIES.map(c => [c, `var(--cat-${c})`]),
)
export const hhmm = (unix: number) => new Date(unix * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })

/** Cadences d'enregistrement proposées au parent (doivent rester égales à store.SyncChoices côté serveur). */
export const SYNC_CHOICES = lazy(() => ([
  { sec: 10, hint: tr('blocage plus réactif', 'more reactive blocking') },
  { sec: 30, hint: tr('moins de trafic réseau', 'less network traffic') },
] as const))
