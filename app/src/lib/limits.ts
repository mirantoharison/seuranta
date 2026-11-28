/**
 * Quotas de semaine / week-end : calcul du quota d'un jour donné, pour l'historique.
 * IMPORTANT : même règle que le serveur (internal/api/limits.go) — pour les QUOTAS, le week-end est le samedi et le
 * dimanche calendaires, et les quotas de week-end ne s'appliquent que si l'enfant les a activés.
 */

export interface LimitsAll { week: Record<string, number>; weekend: Record<string, number> }

/** Le jour (format 2026-11-28) est-il un samedi ou un dimanche ? Midi : à l'abri des décalages d'heure. */
export const isWeekendDay = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00`).getDay())

/** Somme (minutes) des quotas en vigueur ce jour-là ; les catégories illimitées ne comptent pas. */
export function dayLimitTotalMin(day: string, weekendOn: boolean, all: LimitsAll | undefined, fallbackMin: number): number {
  if (!all) return fallbackMin // serveur ancien : on ne connaît que les quotas d'aujourd'hui
  const set = weekendOn && isWeekendDay(day) ? all.weekend : all.week
  return Object.values(set).reduce((n, m) => n + (m > 0 ? m : 0), 0)
}
