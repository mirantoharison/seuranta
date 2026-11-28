export const CATEGORY_LABEL: Record<string, string> = {
  games: 'Jeux', social: 'Réseaux sociaux', video: 'Vidéo', web: 'Web', school: 'Scolaire', other: 'Autre',
}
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

const DAY_FMT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' })
export const weekdayShort = (day: string) => DAY_FMT.format(new Date(day + 'T12:00:00'))

/** « à l'instant », « il y a 5 min », « il y a 3 h », « il y a 2 j » à partir d'un écart en secondes. */
export function fmtAgo(sec: number): string {
  if (sec < 60) return "à l'instant"
  if (sec < 3600) return `il y a ${Math.floor(sec / 60)} min`
  if (sec < 86400) return `il y a ${Math.floor(sec / 3600)} h`
  return `il y a ${Math.floor(sec / 86400)} j`
}

/** Tranches de date d'une liste (de la plus récente à la plus ancienne). */
export const DATE_GROUPS = [
  { id: 'today', label: "Aujourd'hui" },
  { id: 'yesterday', label: 'Hier' },
  { id: 'week', label: 'Cette semaine' },
  { id: 'month', label: 'Ce mois-ci' },
  { id: 'older', label: 'Plus ancien' },
] as const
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

export const timeAgo = (unix: number) => new Date(unix * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })

/** Couleur de chaque catégorie dans les graphes (teintes distinctes, lisibles en clair comme en sombre). */
export const CATEGORY_COLOR: Record<string, string> = Object.fromEntries(
  CATEGORIES.map(c => [c, `var(--cat-${c})`]),
)
export const hhmm = (unix: number) => new Date(unix * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

/** Cadences d'enregistrement proposées au parent (doivent rester égales à store.SyncChoices côté serveur). */
export const SYNC_CHOICES = [
  { sec: 10, hint: 'blocage plus réactif' },
  { sec: 30, hint: 'moins de trafic réseau' },
] as const
