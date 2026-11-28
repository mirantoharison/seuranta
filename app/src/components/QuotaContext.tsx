import { CalendarRange, Gauge, TrendingUp } from 'lucide-react'
import { label } from '@/components/stats'
import { Badge } from '@/components/ui/badge'
import type { QuotaInfo } from '@/lib/api'
import { fmtDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

const fmtMin = (m: number) => (m > 0 ? fmtDuration(m * 60) : tr('sans limite', 'no limit'))

/**
 * Où en est le quota de la catégorie demandée : celui d'aujourd'hui (semaine ou week-end), ce qui est déjà
 * consommé, et l'autre jeu de quotas si l'enfant en a un pour le week-end. Partagé par le formulaire de
 * l'enfant et la liste des demandes du parent : tous deux décident avec les mêmes chiffres.
 * IMPORTANT : un temps accordé s'ajoute à AUJOURD'HUI seulement ; il ne change pas les quotas enregistrés.
 */
export default function QuotaContext({ q, category, requestMin, ifGranted = tr('Si accordé', 'If granted'), className }: {
  q: QuotaInfo; category: string; className?: string
  /** Minutes demandées : ajoute la projection « après le temps demandé ». */
  requestMin?: number
  /** Début de la phrase de projection (« Si accordé » côté parent, « Si tes parents acceptent » côté enfant). */
  ifGranted?: string
}) {
  const cap = q.todayMin > 0 ? q.todayMin + q.extraMin : 0
  // Projection : le temps accordé s'ajoute au quota d'AUJOURD'HUI ; sans limite aujourd'hui, il ne change rien.
  const leftNow = cap > 0 ? Math.max(0, cap * 60 - q.usedSec) : 0
  const capAfter = cap + (requestMin ?? 0)
  const leftAfter = cap > 0 ? Math.max(0, capAfter * 60 - q.usedSec) : 0
  return (
    <div className={cn('space-y-1 border bg-muted/40 p-2.5 text-muted-foreground', className)}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Gauge className="size-3.5 shrink-0" aria-hidden />
        <span>
          {label(category)} {tr('aujourd’hui : ', 'today: ')}<span className="font-medium text-foreground tabular-nums">{fmtDuration(q.usedSec)}</span>
          {cap > 0 ? <>{' '}{tr('sur', 'of')}{' '}<span className="font-medium text-foreground tabular-nums">{fmtDuration(cap * 60)}</span></> : ' · aucune limite'}
          {q.extraMin > 0 && cap > 0 && tr(` (dont +${q.extraMin} min accordées)`, ` (of which +${q.extraMin} min granted)`)}
        </span>
        {q.weekendOn && <Badge variant="secondary">quota de {q.isWeekend ? 'week-end' : 'semaine'}</Badge>}
      </div>
      {requestMin ? (
        <div className="flex flex-wrap items-center gap-x-2">
          <TrendingUp className="size-3.5 shrink-0" aria-hidden />
          {cap > 0 ? (
            <span>
              {ifGranted} (+{requestMin} min){tr(' : quota du jour ', ': day quota ')}<span className="font-medium text-foreground tabular-nums">{fmtDuration(capAfter * 60)}</span>
              {' · '}<span className="font-medium text-foreground tabular-nums">{fmtDuration(leftAfter)}</span> {tr('restantes', 'left')}
              <span className="tabular-nums"> {tr(`(au lieu de ${fmtDuration(leftNow)})`, `(instead of ${fmtDuration(leftNow)})`)}</span>
            </span>
          ) : <span>{tr(`Aucune limite aujourd’hui : ces ${requestMin} min ne changeraient rien.`, `No limit today: these ${requestMin} min would change nothing.`)}</span>}
        </div>
      ) : null}
      {q.weekendOn && (
        <div className="flex flex-wrap items-center gap-x-2">
          <CalendarRange className="size-3.5 shrink-0" aria-hidden />
          <span>
            <span className={cn(!q.isWeekend && 'font-medium text-foreground')}>Semaine : {fmtMin(q.weekMin)}</span>
            {' · '}
            <span className={cn(q.isWeekend && 'font-medium text-foreground')}>Week-end : {fmtMin(q.weekendMin)}</span>
          </span>
        </div>
      )}
    </div>
  )
}
