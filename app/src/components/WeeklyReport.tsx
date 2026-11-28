import { useState } from 'react'
import { Ban, CalendarDays, ChartColumn, ChevronLeft, ChevronRight, Hourglass, Inbox, TrendingDown, TrendingUp, TriangleAlert } from 'lucide-react'
import { AppsList, CatIcon, RefreshButton, Tile, Title, label } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import type { WeekReport } from '@/lib/api'
import { CATEGORY_COLOR, fmtDuration } from '@/lib/format'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'
import { tr, lazy, locale } from '@/lib/i18n'

const MAX_BACK = 52
const short = lazy(() => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }))
const weekday = lazy(() => new Intl.DateTimeFormat(locale(), { weekday: 'short' }))
const at = (day: string) => new Date(`${day}T12:00:00`)

/** « +12 % » / « −8 % » ; null quand la semaine de comparaison est vide (un pourcentage n'aurait pas de sens). */
function delta(cur: number, prev: number) {
  if (prev <= 0) return null
  const p = Math.round(((cur - prev) / prev) * 100)
  return { p, text: `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p)} %` }
}

/**
 * Bilan d'une semaine (lundi → dimanche) : total, moyenne, comparaison avec la semaine d'avant, jours, catégories,
 * applications, limites atteintes et demandes. Même écran pour le parent et l'enfant (transparence).
 * IMPORTANT : la semaine en cours est comparée à la MÊME portion de la semaine précédente (cf. serveur, report.go).
 */
export default function WeeklyReport({ scope, load, refreshMs }: { scope: string; load: (offset: number) => Promise<WeekReport>; refreshMs: number }) {
  const [offset, setOffset] = useState(0)
  const poll = usePoll(() => load(offset), refreshMs, [offset], `${scope}-report-${offset}`)
  const r = poll.data
  const d = r ? delta(r.totalSec, r.prevSec) : null
  const dayMax = Math.max(1, ...(r?.daily.map(x => x.seconds) ?? [0]))
  const catMax = Math.max(1, ...((r?.categories ?? []).flatMap(c => [c.seconds, c.prevSeconds])))
  const ev = r?.events ?? {}

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label={tr('Semaine précédente', 'Previous week')} disabled={offset <= -MAX_BACK} onClick={() => setOffset(o => o - 1)}><ChevronLeft /></Button>
        <span className="min-w-56 text-center font-medium">
          {r ? <>{short.format(at(r.from))} → {short.format(at(r.to))}{offset === 0 && <span className="ml-2 text-muted-foreground">{tr('(cette semaine)', '(this week)')}</span>}</> : '…'}
        </span>
        <Button variant="outline" size="icon" aria-label={tr('Semaine suivante', 'Next week')} disabled={offset >= 0} onClick={() => setOffset(o => o + 1)}><ChevronRight /></Button>
        {offset !== 0 && <Button variant="ghost" onClick={() => setOffset(0)}>{tr('Cette semaine', 'This week')}</Button>}
        <span className="ml-auto"><RefreshButton onClick={poll.reload} /></span>
      </div>

      {!r ? <p className="text-muted-foreground">{poll.error ?? tr('Chargement…', 'Loading…')}</p> : <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile icon={Hourglass} title={tr('Temps total', 'Total time')} value={fmtDuration(r.totalSec)} hint={r.elapsedDays < 7 ? tr(`sur ${r.elapsedDays} jour${r.elapsedDays > 1 ? 's' : ''}`, `over ${r.elapsedDays} day${r.elapsedDays > 1 ? 's' : ''}`) : undefined} />
          <Tile icon={CalendarDays} title={tr('Moyenne par jour', 'Average per day')} value={fmtDuration(r.avgSec)} />
          <Tile icon={d && d.p < 0 ? TrendingDown : TrendingUp} title={tr('Semaine précédente', 'Previous week')} value={d ? d.text : '—'}
            hint={r.prevSec > 0 ? `${fmtDuration(r.prevSec)} la semaine d’avant` : tr('rien à comparer', 'nothing to compare')} />
          <Tile icon={ChartColumn} title={tr('Jour le plus chargé', 'Busiest day')} value={r.busiest ? weekday.format(at(r.busiest.day)) : '—'} hint={r.busiest ? fmtDuration(r.busiest.seconds) : undefined} />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><Title icon={ChartColumn}>{tr('Jour par jour', 'Day by day')}</Title></CardHeader>
            <CardContent>
              <div className="flex h-40 items-end gap-2">
                {r.daily.map(x => (
                  <div key={x.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${weekday.format(at(x.day))} : ${fmtDuration(x.seconds)}`}>
                    <span className="text-muted-foreground tabular-nums">{x.seconds > 0 ? fmtDuration(x.seconds) : ''}</span>
                    <div className={cn('w-full', x.day === r.busiest?.day ? 'bg-brand' : 'bg-brand/60')} style={{ height: `${x.seconds > 0 ? Math.max(3, (x.seconds / dayMax) * 78) : 0}%` }} />
                    <span className="text-muted-foreground">{weekday.format(at(x.day))}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><Title icon={ChartColumn}>{tr('Par catégorie', 'By category')}</Title></CardHeader>
            <CardContent className="space-y-3">
              {(r.categories ?? []).length === 0 && <p className="text-muted-foreground">{tr('Rien d’enregistré.', 'Nothing recorded.')}</p>}
              {(r.categories ?? []).map(c => {
                const dc = delta(c.seconds, c.prevSeconds)
                return (
                  <div key={c.category} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-medium"><CatIcon cat={c.category} />{label(c.category)}</span>
                      <span className="tabular-nums text-muted-foreground">{fmtDuration(c.seconds)}{dc && <span className={cn('ml-2', dc.p > 0 ? 'text-warn' : 'text-brand')}>{dc.text}</span>}</span>
                    </div>
                    <div className="h-1.5 w-full bg-muted"><div className="h-full" style={{ width: `${(c.seconds / catMax) * 100}%`, background: CATEGORY_COLOR[c.category] }} /></div>
                    <div className="h-1 w-full bg-muted/60" title={tr(`Semaine précédente : ${fmtDuration(c.prevSeconds)}`, `Previous week: ${fmtDuration(c.prevSeconds)}`)}><div className="h-full bg-foreground/30" style={{ width: `${(c.prevSeconds / catMax) * 100}%` }} /></div>
                  </div>
                )
              })}
              <p className="text-muted-foreground">{tr('Barre fine : la semaine précédente.', 'Thin bar: the previous week.')}</p>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><Title icon={ChartColumn}>{tr('Applications les plus utilisées', 'Most used applications')}</Title></CardHeader>
            <CardContent><AppsList apps={r.apps} secs={false} limit={5} /></CardContent>
          </Card>

          <Card>
            <CardHeader><Title icon={TriangleAlert}>{tr('Limites et demandes', 'Limits and requests')}</Title></CardHeader>
            <CardContent>
              <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
                <Row icon={TriangleAlert} text="Avertissements" n={ev.warn ?? 0} />
                <Row icon={Ban} text={tr('Limites atteintes (blocages)', 'Limits reached (blocks)')} n={(ev.block ?? 0) + (ev.focus ?? 0)} hot />
                <Row icon={Inbox} text={tr('Demandes de temps', 'Time requests')} n={ev.request ?? 0} extra={(ev.granted ?? 0) + (ev.denied ?? 0) > 0 ? tr(`${ev.granted ?? 0} accordée${(ev.granted ?? 0) > 1 ? 's' : ''}, ${ev.denied ?? 0} refusée${(ev.denied ?? 0) > 1 ? 's' : ''}`, `${ev.granted ?? 0} granted, ${ev.denied ?? 0} denied`) : undefined} />
                <Row icon={TriangleAlert} text={tr('Alertes d’usage et anomalies', 'Usage alerts and anomalies')} n={(ev.threshold ?? 0) + (ev.anomaly ?? 0)} hot />
                <Row icon={Hourglass} text={tr('Temps accordé', 'Time granted')} n={r.grantedMin} unit="min" />
                {(ev.agent_off ?? 0) + (ev.clock ?? 0) > 0 && <Row icon={TriangleAlert} text={tr('Agent hors-ligne / horloge changée', 'Agent offline / clock changed')} n={(ev.agent_off ?? 0) + (ev.clock ?? 0)} hot />}
              </ul>
            </CardContent>
          </Card>
        </div>
      </>}
    </div>
  )
}

function Row({ icon: Icon, text, n, unit, extra, hot }: { icon: typeof Ban; text: string; n: number; unit?: string; extra?: string; hot?: boolean }) {
  return (
    <li className="flex items-center gap-2 py-2">
      <Icon className={cn('size-4 shrink-0', hot && n > 0 ? 'text-hot' : 'text-muted-foreground')} aria-hidden />
      <span className="flex-1">{text}{extra && <span className="ml-2 text-muted-foreground">{extra}</span>}</span>
      <span className="font-semibold tabular-nums">{n}{unit ? ` ${unit}` : ''}</span>
    </li>
  )
}
