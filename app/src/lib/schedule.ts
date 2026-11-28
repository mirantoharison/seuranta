import { tr } from '@/lib/i18n'
/**
 * Horaires de nuit (coucher / lever) : semaine et week-end. Miroir exact de internal/api/bedtime.go.
 *
 * IMPORTANT : une nuit appartient au jour où elle COMMENCE. Les nuits du vendredi et du samedi (celles
 * d'avant un jour sans école) suivent les horaires de week-end, du coucher du soir au lever du lendemain ;
 * les autres nuits suivent ceux de la semaine. Pas d'horaires de week-end = mêmes horaires tous les jours.
 */

export interface BedConfig { bedStart: string; bedEnd: string; bedWeStart?: string; bedWeEnd?: string }

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** « 21:30 » → minutes depuis minuit ; -1 si invalide. */
export function hmToMin(hm: string) {
  if (!TIME_RE.test(hm)) return -1
  const [h, m] = hm.split(':').map(Number)
  return h * 60 + m
}

export const minToHm = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export const hasWeekendBed = (c: BedConfig) => !!c.bedWeStart && !!c.bedWeEnd

/** Durée (minutes) d'une nuit, qui peut passer minuit ; 0 si coucher = lever ou heure invalide. */
export function nightLength(start: string, end: string) {
  const s = hmToMin(start), e = hmToMin(end)
  return s < 0 || e < 0 || s === e ? 0 : (e - s + 1440) % 1440
}

/** Horaires de la nuit qui COMMENCE ce jour (`day` = Date.getDay : 0 = dimanche) ; null = pas de nuit. */
export function scheduleOf(c: BedConfig, day: number): { start: number; end: number } | null {
  const weekend = (day === 5 || day === 6) && hasWeekendBed(c)
  const s = hmToMin(weekend ? c.bedWeStart! : c.bedStart), e = hmToMin(weekend ? c.bedWeEnd! : c.bedEnd)
  return s < 0 || e < 0 || s === e ? null : { start: s, end: e }
}

/** Plages de nuit commençant hier, aujourd'hui et demain, en minutes depuis minuit d'aujourd'hui. */
export function nightWindows(c: BedConfig, now: Date) {
  const out: { start: number; end: number }[] = []
  for (let off = -1; off <= 1; off++) {
    const sch = scheduleOf(c, (now.getDay() + off + 7) % 7)
    if (!sch) continue
    const start = off * 1440 + sch.start
    out.push({ start, end: start + ((sch.end - sch.start + 1440) % 1440) })
  }
  return out
}

/** Vrai si la minute `minute` (0-1439) d'AUJOURD'HUI est une minute de nuit. */
export const inNightAt = (c: BedConfig, now: Date, minute: number) => nightWindows(c, now).some(w => minute >= w.start && minute < w.end)

export interface NightInfo {
  active: boolean
  /** Minutes avant le prochain coucher (-1 : aucune nuit prévue). */
  toStart: number
  /** Minutes avant le lever, si une nuit est en cours (-1 sinon). */
  toEnd: number
  /** Coucher et lever de la plage en cours, ou de la prochaine ; "" si aucune. */
  startHM: string
  endHM: string
}

export function nightInfo(c: BedConfig, now: Date): NightInfo {
  const n = now.getHours() * 60 + now.getMinutes()
  const ws = nightWindows(c, now)
  const cur = ws.find(w => n >= w.start && n < w.end)
  const next = ws.filter(w => w.start > n).sort((a, b) => a.start - b.start)[0]
  const w = cur ?? next
  return {
    active: !!cur,
    toStart: next ? next.start - n : -1,
    toEnd: cur ? cur.end - n : -1,
    startHM: w ? minToHm(w.start) : '',
    endHM: w ? minToHm(w.end) : '',
  }
}

/** Résumé court pour les fiches : « 21:30 → 07:00 » ou « 21:30 → 07:00 · week-end 23:00 → 09:00 ». */
export function bedSummary(c: BedConfig) {
  const base = nightLength(c.bedStart, c.bedEnd) > 0 ? `${c.bedStart} → ${c.bedEnd}` : tr('aucune nuit', 'no night')
  if (!hasWeekendBed(c)) return base
  const we = nightLength(c.bedWeStart!, c.bedWeEnd!) > 0 ? `${c.bedWeStart} → ${c.bedWeEnd}` : tr('aucune nuit', 'no night')
  return `${base} · week-end ${we}`
}
