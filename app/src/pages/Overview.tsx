import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import {
  AppWindow, BedDouble, CalendarDays, ChartColumn, ChartPie, Gauge, History, Hourglass, Inbox, LayoutGrid, Radio, Sunrise, Timer, TrendingDown, TrendingUp,
} from 'lucide-react'
import LiveStatus from '@/components/LiveStatus'
import UsageBar from '@/components/UsageBar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import AppTitles from '@/components/AppTitles'
import { api, type Overview, type Request } from '@/lib/api'
import { CATEGORY_COLOR, fmtClock, fmtDuration, hhmm, weekdayShort } from '@/lib/format'
import { dayLimitTotalMin } from '@/lib/limits'
import { inNightAt, nightInfo } from '@/lib/schedule'
import { AppIcon, CatIcon, EVENT_ICON, PieChart, RefreshButton, Tile, Title, WeekLimitMarks, clockOf, eventText, label } from '@/components/stats'
import { useLiveUsage } from '@/lib/useLiveUsage'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

const err = (e: unknown) => toast.error((e as Error).message)
export default function OverviewPage({ o, secs, receivedAt, pending, onChange }: { o: Overview; secs: boolean; receivedAt: number; pending: Request[]; onChange: () => void }) {
  // Compteurs locaux : avancent seconde par seconde entre deux réponses (cf. useLiveUsage).
  const { used, remaining, total } = useLiveUsage(o, receivedAt)
  const [period, setPeriod] = useState<'day' | 'week'>('day')
  const decide = async (id: number, approve: boolean) => {
    try { await api.decide(id, approve); toast.success(approve ? tr('Temps accordé', 'Time granted') : tr('Demande refusée', 'Request denied')); onChange() } catch (e) { err(e) }
  }

  const now = new Date(o.serverNow * 1000)
  const rows = o.categories.filter(c => used(c) > 0 || c.limitMin > 0)
  const events = o.events ?? []

  // ① Ce qui compte en direct : depuis quand l'appli courante est au premier plan (dernier événement « app » correspondant).
  const live = o.live
  const since = live.state === 'counting' ? events.find(e => e.kind === 'app' && e.detail === live.exe)?.ts : undefined

  // Plus petit temps restant parmi les catégories limitées.
  const limited = o.categories.filter(c => c.limitMin > 0)
  const tightest = limited.length ? limited.reduce((a, b) => ((remaining(a) ?? Infinity) <= (remaining(b) ?? Infinity) ? a : b)) : null
  const tightestLeft = tightest ? remaining(tightest) ?? 0 : 0

  // Compte à rebours jusqu'au coucher (ou jusqu'au lever si on y est déjà).
  const nightNow = nightInfo(o.child, now) // horaires de semaine ou de week-end selon le jour
  const isNight = nightNow.active
  const bedValue = isNight ? (nightNow.toEnd >= 0 ? tr(`Lever dans ${fmtDuration(nightNow.toEnd * 60)}`, `Wake-up in ${fmtDuration(nightNow.toEnd * 60)}`) : '—') : nightNow.toStart >= 0 ? fmtDuration(nightNow.toStart * 60) : '—'
  const bedHint = nightNow.startHM ? `${nightNow.startHM} → ${nightNow.endHM}` : tr('aucune nuit', 'no night')

  // ③ Aujourd'hui vs habitude : moyenne des jours précédents qui ont de l'activité.
  const prev = o.week.slice(0, -1).filter(d => d.seconds > 0)
  const avg = prev.length ? prev.reduce((a, d) => a + d.seconds, 0) / prev.length : 0
  const delta = avg > 0 ? total - avg : 0
  const peak = o.week.reduce((a, d) => (d.seconds > a.seconds ? d : a), { day: '', seconds: 0 })

  // ④ Frise 24 h.
  const hours = o.hours ?? Array(24).fill(0)
  const hourMax = Math.max(1, ...hours)

  // ⑤ Applications : part du total.
  const appTotal = Math.max(1, o.apps.reduce((a, x) => a + x.seconds, 0))

  // ⑥ Répartition : aujourd'hui (compteurs vivants) ou 7 jours (somme des catégories).
  const weekSums: Record<string, number> = {}
  for (const d of o.weekCats ?? []) for (const [c, n] of Object.entries(d.byCat ?? {})) weekSums[c] = (weekSums[c] ?? 0) + n
  const parts = (period === 'day'
    ? o.categories.map(c => ({ cat: c.category, sec: used(c) }))
    : Object.entries(weekSums).map(([cat, sec]) => ({ cat, sec })))
    .filter(p => p.sec > 0).sort((a, b) => b.sec - a.sec)
  const partsTotal = parts.reduce((a, p) => a + p.sec, 0)

  // Titres vus par appli : lecture stable (même fonction tant que l'enfant ne change pas), pour ne pas recharger en boucle.
  const loadTitles = useCallback((exe: string, day?: string) => api.appTitles(o.child.id, exe, day), [o.child.id])

  // ⑦ 7 jours empilés ; un trait par jour = somme des quotas de CE jour (hors catégories illimitées), différente le week-end.
  const dayLimitSec = o.week.map(d => dayLimitTotalMin(d.day, !!o.child.limitsWe, o.limitsAll, limited.reduce((a, c) => a + c.limitMin, 0)) * 60)
  const limitTotalSec = Math.max(0, ...dayLimitSec)
  const weekendDiffers = !!o.child.limitsWe && !!o.limitsAll
  const stackMax = Math.max(1, ...o.week.map(d => d.seconds), limitTotalSec)

  return (
    <>
      {/* Les demandes en attente sont ce qui réclame une action : elles passent avant les chiffres. */}
      {pending.filter(r => r.childId === o.child.id).map(r => (
        <Card key={r.id} className="border-brand/60 bg-brand/10">
          <CardContent className="flex flex-wrap items-center gap-3">
            <Inbox className="size-5 shrink-0 text-brand" aria-hidden />
            <div className="mr-auto">
              <div><strong>{r.childName}</strong> {tr(`demande +${r.minutes} min de ${label(r.category)}`, `asks for +${r.minutes} min of ${label(r.category)}`)}</div>
              {r.note && <div className="text-muted-foreground">« {r.note} »</div>}
            </div>
            <Button size="sm" onClick={() => decide(r.id, true)}>{tr('Accorder', 'Grant')}</Button>
            <Button size="sm" variant="outline" onClick={() => decide(r.id, false)}>{tr('Refuser', 'Deny')}</Button>
          </CardContent>
        </Card>
      ))}

      {/* ① Bandeau d'état */}
      <Card>
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5"><Radio className="size-3.5" aria-hidden />{tr(`En ce moment · ${o.child.name}`, `Right now · ${o.child.name}`)}</CardDescription>
          <div className="flex flex-wrap items-center gap-2">
            <LiveStatus live={o.live} serverNow={o.serverNow} />
            {live.state === 'counting' && live.exe && (
              <span className="flex items-center gap-1.5 text-muted-foreground"><AppIcon exe={live.exe} />{live.exe}{since ? tr(` · depuis ${hhmm(since)}`, ` · since ${hhmm(since)}`) : ''}</span>
            )}
          </div>
        </CardHeader>
      </Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile icon={Timer} title={tr('Aujourd\'hui', 'Today')} value={fmtDuration(total, secs)} hint={avg > 0 ? `moyenne : ${fmtDuration(avg)}` : undefined} />
        <Tile icon={Hourglass} title={tightest ? tr(`Reste · ${label(tightest.category)}`, `Left · ${label(tightest.category)}`) : tr('Reste', 'Left')} value={tightest ? fmtClock(tightestLeft) : tr('Illimité', 'Unlimited')} tone={tightest && tightestLeft === 0 ? 'hot' : undefined}
          hint={tightest ? tr('catégorie la plus serrée', 'tightest category') : tr('aucune limite définie', 'no limit set')} />
        <Tile icon={isNight ? Sunrise : BedDouble} title={isNight ? 'Nuit en cours' : tr('Coucher dans', 'Bedtime in')} value={bedValue} hint={bedHint} />
        <Tile icon={LayoutGrid} title={tr('Applications', 'Applications')} value={String(o.apps.length)} hint={o.apps[0] ? tr(`1re : ${o.apps[0].exe}`, `1st: ${o.apps[0].exe}`) : undefined} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ② Quotas par catégorie */}
        <Card>
          <CardHeader><Title icon={Gauge}>{tr('Quotas du jour', 'Today’s quotas')}</Title></CardHeader>
          <CardContent className="space-y-4">
            {rows.map(c => {
              const cap = (c.limitMin + c.extraMin) * 60
              const pct = cap > 0 ? (used(c) / cap) * 100 : 0
              const left = remaining(c) ?? 0
              // Rythme : si la catégorie est décomptée à l'instant, le reste s'écoule à 1 s/s.
              const counting = live.state === 'counting' && (live.category === c.category || live.also?.includes(c.category))
              const eta = counting && c.limitMin > 0 && left > 0 ? new Date(now.getTime() + left * 1000) : null
              return (
                <div key={c.category} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="flex items-center gap-2 font-medium">
                      <CatIcon cat={c.category} />{label(c.category)}
                      {c.extraMin > 0 && <Badge variant="secondary">{tr(`+${c.extraMin} min accordées`, `+${c.extraMin} min granted`)}</Badge>}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {c.limitMin > 0
                        ? <>{fmtClock(used(c))} / {fmtClock(cap)} · <span className={pct >= 100 ? 'font-medium text-hot' : 'text-foreground'}>{tr(`reste ${fmtClock(left)}`, `${fmtClock(left)} left`)}</span></>
                        : fmtDuration(used(c), secs)}
                    </span>
                  </div>
                  {c.limitMin > 0 && <UsageBar pct={pct} label={`${label(c.category)} : ${Math.floor(pct)} % du quota`} />}
                  {eta && <div className="text-muted-foreground">{tr(`À ce rythme, limite atteinte vers ${clockOf(eta)}`, `At this pace, limit reached around ${clockOf(eta)}`)}</div>}
                </div>
              )
            })}
            {total === 0 && <p className="text-muted-foreground">{tr('Aucune activité enregistrée aujourd\'hui.', 'No activity recorded today.')}</p>}
          </CardContent>
        </Card>

        {/* ③ Aujourd'hui vs habitude */}
        <Card>
          <CardHeader><Title icon={delta > 0 ? TrendingUp : TrendingDown}>{tr('Par rapport à d\'habitude', 'Compared with usual')}</Title><CardDescription>{tr('Moyenne des jours précédents de la semaine', 'Average of previous weekdays')}</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            {avg > 0 ? (
              <>
                <div className="flex items-baseline gap-3">
                  <span className={cn('text-3xl font-semibold tabular-nums', delta > 0 ? 'text-warn' : 'text-ok')}>{delta >= 0 ? '+' : '−'}{fmtDuration(Math.abs(delta))}</span>
                  <span className="text-muted-foreground">{delta >= 0 ? tr('de plus', 'more') : 'de moins'} que la moyenne ({fmtDuration(avg)})</span>
                </div>
                <UsageBar pct={(total / Math.max(total, avg)) * 100} label={tr('Aujourd\'hui', 'Today')} className="h-3" />
                <UsageBar pct={(avg / Math.max(total, avg)) * 100} label={tr('Moyenne', 'Average')} className="h-3 opacity-50" />
              </>
            ) : <p className="text-muted-foreground">{tr('Pas encore assez d\'historique pour comparer.', 'Not enough history yet to compare.')}</p>}
            {peak.seconds > 0 && <div className="text-muted-foreground">{tr('Jour le plus chargé :', 'Busiest day:')}{' '}<strong className="text-foreground">{weekdayShort(peak.day)}</strong> ({fmtDuration(peak.seconds)})</div>}
          </CardContent>
        </Card>
      </div>

      {/* ④ Frise de la journée */}
      <Card>
        <CardHeader><Title icon={ChartColumn}>{tr('Journée heure par heure', 'Day hour by hour')}</Title><CardDescription>{tr('Temps décompté par heure ; la nuit est grisée.', 'Time counted per hour; night is greyed.')}</CardDescription></CardHeader>
        <CardContent>
          {o.hours ? (
            <>
              <div className="flex h-24 items-end gap-0.5">
                {hours.map((s, h) => {
                  const night = inNightAt(o.child, now, h * 60 + 30)
                  return (
                    <div key={h} className={cn('flex h-full flex-1 flex-col justify-end', night && 'bg-muted/60')} title={`${String(h).padStart(2, '0')} h : ${fmtDuration(s)}`}>
                      <div className={cn('w-full', h === now.getHours() ? 'bg-brand' : 'bg-brand/60')} style={{ height: `${s > 0 ? Math.max(4, (s / hourMax) * 100) : 0}%` }} />
                    </div>
                  )
                })}
              </div>
              <div className="mt-1 flex justify-between text-muted-foreground tabular-nums"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>24 h</span></div>
            </>
          ) : <p className="text-muted-foreground">{tr('Disponible après mise à jour du serveur (redémarre seuranta-server.exe).', 'Available after updating the server (restart seuranta-server.exe).')}</p>}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ⑤ Top applications */}
        <Card>
          <CardHeader><Title icon={AppWindow}>{tr('Applications', 'Applications')}</Title></CardHeader>
          <CardContent className="space-y-3">
            {o.apps.length === 0 && <p className="text-muted-foreground">—</p>}
            {o.apps.slice(0, 10).map(a => (
              <div key={a.exe + a.category} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2"><AppIcon exe={a.exe} /><span className="truncate font-medium">{a.exe}</span><Badge variant="outline"><CatIcon cat={a.category} className="size-3" />{label(a.category)}</Badge></span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{fmtDuration(a.seconds, secs)} · {Math.round((a.seconds / appTotal) * 100)} %</span>
                </div>
                <div className="h-1.5 w-full bg-muted"><div className="h-full" style={{ width: `${(a.seconds / appTotal) * 100}%`, background: CATEGORY_COLOR[a.category] }} /></div>
                <AppTitles exe={a.exe} load={loadTitles} day={o.day} />
              </div>
            ))}
          </CardContent>
        </Card>

        {/* ⑥ Répartition par catégorie */}
        <Card>
          <CardHeader>
            <Title icon={ChartPie}>{tr('Répartition par catégorie', 'Split by category')}</Title>
            <div role="radiogroup" aria-label={tr('Période', 'Period')} className="flex gap-1">
              {(['day', 'week'] as const).map(p => (
                <Button key={p} role="radio" aria-checked={period === p} size="xs" variant={period === p ? 'default' : 'outline'} onClick={() => setPeriod(p)}>{p === 'day' ? tr('Aujourd\'hui', 'Today') : tr('7 jours', '7 days')}</Button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {partsTotal > 0 ? <PieChart parts={parts} total={partsTotal} caption={period === 'day' ? tr('aujourd\'hui', 'today') : tr('7 jours', '7 days')} /> : <p className="text-muted-foreground">{period === 'week' && !o.weekCats ? tr('Disponible après mise à jour du serveur.', 'Available after updating the server.') : tr('Rien à afficher.', 'Nothing to show.')}</p>}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ⑦ 7 jours empilés */}
        <Card>
          <CardHeader><Title icon={CalendarDays}>{tr('7 derniers jours', 'Last 7 days')}</Title>{limitTotalSec > 0 && <CardDescription>{tr('Trait pointillé : somme des limites de chaque jour', 'Dotted line: sum of each day’s limits')}{weekendDiffers && tr(' (différentes le week-end)', ' (different on weekends)')}</CardDescription>}</CardHeader>
          <CardContent>
            <div className="relative flex h-36 items-end gap-2">
              <WeekLimitMarks limitSec={dayLimitSec} max={stackMax} />
              {o.week.map((d, i) => {
                const cats = o.weekCats?.find(x => x.day === d.day)?.byCat ?? null
                return (
                  <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={fmtDuration(d.seconds, true)}>
                    <div className="flex w-full flex-col-reverse" style={{ height: `${d.seconds > 0 ? Math.max(3, (d.seconds / stackMax) * 100) : 0}%` }}>
                      {cats
                        ? Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, n]) => <div key={c} style={{ height: `${(n / d.seconds) * 100}%`, background: CATEGORY_COLOR[c] }} />)
                        : <div className={cn('h-full w-full', i === o.week.length - 1 ? 'bg-brand' : 'bg-muted-foreground/40')} />}
                    </div>
                    <span className="text-muted-foreground">{weekdayShort(d.day)}</span>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {/* ⑧ Activité récente */}
        <Card>
          <CardHeader><Title icon={History}>{tr('Activité récente', 'Recent activity')}</Title><CardAction><RefreshButton onClick={onChange} /></CardAction></CardHeader>
          <CardContent>
            {events.length === 0 ? (
              <p className="text-muted-foreground">{o.events ? tr('Aucun événement pour le moment.', 'No event yet.') : tr('Disponible après mise à jour du serveur.', 'Available after updating the server.')}</p>
            ) : (
              <ul className="max-h-72 divide-y divide-foreground/15 overflow-y-auto border-y border-foreground/15 pr-1">
                {events.map((e, i) => {
                  const Icon = EVENT_ICON[e.kind] ?? AppWindow
                  const warn = e.kind === 'block' || e.kind === 'lock' || e.kind === 'denied' || e.kind === 'focus' || e.kind === 'agent_off' || e.kind === 'clock' || e.kind === 'anomaly' || e.kind === 'vm' || e.kind === 'newdevice'
                  return (
                    <li key={`${e.ts}-${i}`} className="flex items-start gap-2 py-2">
                      <span className="w-11 shrink-0 tabular-nums text-muted-foreground">{hhmm(e.ts)}</span>
                      {e.kind === 'app' && e.detail
                        ? <AppIcon exe={e.detail} className="size-4" />
                        : <Icon className={cn('mt-0.5 size-3.5 shrink-0', warn ? 'text-hot' : e.kind === 'warn' ? 'text-warn' : 'text-muted-foreground')} aria-hidden />}
                      <span>{eventText(e)}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  )
}
