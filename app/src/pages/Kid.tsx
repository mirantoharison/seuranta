import { useState } from 'react'
import { toast } from 'sonner'
import {
  BedDouble, CalendarClock, CalendarDays, ChartColumn, ChartPie, Check, Clock, Eraser, Fingerprint, Gauge, History, Hourglass, House, LayoutGrid, Moon, Radio, RefreshCw, Target,
  LogOut, Send, Sunrise, Timer, X,
} from 'lucide-react'
import AlertWatcher from '@/components/AlertWatcher'
import { KidExtras } from '@/components/ExtraCards'
import AppHistory from '@/components/AppHistory'
import CollapsibleGroup, { DEFAULT_OPEN, useGroupState } from '@/components/CollapsibleGroup'
import DevicesCard from '@/components/Devices'
import { NetGuardKid } from '@/components/NetGuardCard'
import LimitsSummary from '@/components/LimitsSummary'
import QuotaContext from '@/components/QuotaContext'
import WeeklyReport from '@/components/WeeklyReport'
import RulesSummary from '@/components/RulesSummary'
import TopApps from '@/components/TopApps'
import AppShell, { StatusCell, type NavItem } from '@/components/AppShell'
import { AuthMethods } from '@/components/AuthMethods'
import LiveStatus from '@/components/LiveStatus'
import LangSwitch from '@/components/LangSwitch'
import ThemeToggle from '@/components/ThemeToggle'
import UsageBar from '@/components/UsageBar'
import { AppIcon, AppsList, CatIcon, EventList, HoursChart, PieChart, RefreshButton, Tile, Title, WeekLimitMarks, label } from '@/components/stats'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, type QuotaInfo } from '@/lib/api'
import { CATEGORIES, CATEGORY_COLOR, CATEGORY_LABEL, fmtClock, fmtDuration, groupByDate, hhmm, timeAgo, weekdayShort } from '@/lib/format'
import { LIVE_MS, showSeconds, slowMs, useRefreshMs } from '@/lib/refresh'
import { useLiveUsage } from '@/lib/useLiveUsage'
import { createPasskey, passkeySupported } from '@/lib/passkey'
import { dayLimitTotalMin } from '@/lib/limits'
import { inNightAt, nightInfo } from '@/lib/schedule'
import { usePoll } from '@/lib/usePoll'
import RefreshSelect from '@/components/RefreshSelect'
import { cn } from '@/lib/utils'
import { tr, lazy, locale } from '@/lib/i18n'

const STATUS_LABEL = lazy(() => ({ pending: tr('En attente', 'Pending'), approved: tr('Accepté', 'Accepted'), denied: tr('Refusé', 'Denied') } as const))
const STATUS_ICON = { pending: Clock, approved: Check, denied: X } as const
const MINUTES = [15, 30, 45, 60]

// Pages du menu latéral : l'accueil ne garde que l'essentiel (combien il reste), le reste est rangé à part.
type PageId = 'home' | 'stats' | 'history' | 'report' | 'requests' | 'events' | 'login'
const PAGE_KEY = 'seuranta.kid-page'
const CLEARED_KEY = 'seuranta.kid-events-cleared'
const PAGE_TITLE: Record<PageId, string> = lazy(() => ({ home: tr('Accueil', 'Home'), stats: tr('Mes statistiques', 'My statistics'), history: tr('Historique', 'History'), report: tr('Bilan de la semaine', 'Week summary'), requests: tr('Demander du temps', 'Ask for time'), events: tr('Ce qui s’est passé', 'What happened'), login: tr('Se connecter', 'Sign in') }))

/** Dernière page ouverte ; une valeur inconnue retombe sur l'accueil. */
function readPage(): PageId {
  try {
    const v = localStorage.getItem(PAGE_KEY)
    if (v && v in PAGE_TITLE) return v as PageId
  } catch { /* stockage indisponible */ }
  return 'home'
}

/** Pastille de choix (catégorie ou durée) : plus rapide à toucher qu'un menu déroulant. */
function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn('flex items-center gap-1.5 rounded-none border px-3 py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'border-brand bg-brand/15 font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60')}>
      {children}
    </button>
  )
}

/** Vue enfant : transparente par conception — il voit exactement ce que ses parents voient. */
export default function Kid({ onReset }: { onReset: () => void }) {
  const [refreshMs, setRefreshMs] = useRefreshMs()
  const me = usePoll(() => api.me(refreshMs === LIVE_MS), refreshMs, [refreshMs === LIVE_MS], 'me')
  // Compteurs locaux : avancent seconde par seconde entre deux réponses (cf. useLiveUsage).
  const { used, remaining, total } = useLiveUsage(me.data, me.receivedAt)
  const reqs = usePoll(api.myRequests, slowMs(refreshMs))
  const [category, setCategory] = useState('games')
  const [minutes, setMinutes] = useState(30)
  const [note, setNote] = useState('')
  const [period, setPeriod] = useState<'day' | 'week'>('day')
  const [page, setPage] = useState<PageId>(readPage)
  const myFocus = usePoll(api.myFocus, 30_000, [], 'me-focus') // mode concentration : l'état change avec l'heure
  const myExceptions = usePoll(api.myExceptions, 0, [], 'me-exceptions')
  const myShared = usePoll(api.mySharedBudget, 30_000, [], 'me-shared')
  const myAppCats = usePoll(api.myAppCategories, 0, [], 'me-app-cats')
  const myAppLimits = usePoll(api.myAppLimits, 30_000, [], 'me-app-limits') // le temps consommé avance : relu toutes les 30 s
  const myRules = usePoll(api.myRules, 0, [], 'me-rules') // règles à la limite atteinte : lues une fois, mises à jour au rechargement
  const [confirmLogout, setConfirmLogout] = useState(false)
  const reqGroups = useGroupState('kid-requests') // tranches de « Mes demandes » pliées / dépliées
  // « Nettoyer » : l'historique repart de zéro sur CET écran. IMPORTANT : rien n'est effacé côté serveur,
  // les parents gardent tout (la transparence ne dépend pas du bon vouloir de l'enfant).
  const [clearedAt, setClearedAt] = useState(() => {
    try { return Number(localStorage.getItem(CLEARED_KEY)) || 0 } catch { return 0 }
  })
  const clearEvents = (at: number) => {
    setClearedAt(at)
    try { at ? localStorage.setItem(CLEARED_KEY, String(at)) : localStorage.removeItem(CLEARED_KEY) } catch { /* mémorisation facultative */ }
  }
  const selectPage = (id: string) => {
    setPage(id as PageId)
    try { localStorage.setItem(PAGE_KEY, id) } catch { /* mémorisation facultative */ }
  }
  const auth = usePoll(api.meAuth, 0)
  const addPasskey = async () => {
    try { await createPasskey(); toast.success(tr('Passkey créé : tu pourras te reconnecter sans code', 'Passkey created: you can sign in again without a code')); auth.reload() } catch (e) { toast.error((e as Error).message) }
  }

  const send = async () => {
    try {
      await api.askMore(category, minutes, note)
      toast.success(tr('Demande envoyée à tes parents', 'Request sent to your parents'))
      setNote('')
      reqs.reload()
    } catch (e) { toast.error((e as Error).message) }
  }

  if (me.error) return (
    <div className="p-6 space-y-3"><p className="text-destructive">{me.error}</p><Button variant="outline" onClick={onReset}>{tr('Reconfigurer', 'Reconfigure')}</Button></div>
  )
  if (!me.data) return <p className="p-6">{tr('Chargement…', 'Loading…')}</p>

  const { child, categories, inBedtime, live } = me.data
  const secs = showSeconds(refreshMs)
  const now = new Date(me.data.serverNow * 1000)
  const allEvents = me.data.events ?? []
  const events = allEvents.filter(e => e.ts > clearedAt)
  const rows = categories.filter(c => used(c) > 0 || c.limitMin > 0)

  // La catégorie la plus proche de sa limite est ce que l'enfant veut savoir en premier.
  const limited = categories.filter(c => c.limitMin > 0)
  const closest = limited.length
    ? limited.reduce((a, b) => ((remaining(a) ?? Infinity) <= (remaining(b) ?? Infinity) ? a : b))
    : null
  const closestLeft = closest ? remaining(closest) ?? 0 : 0
  const closestCap = closest ? (closest.limitMin + closest.extraMin) * 60 : 0
  const closestPct = closest && closestCap > 0 ? (used(closest) / closestCap) * 100 : 0

  // Coucher / lever.
  const nightNow = nightInfo(child, now) // horaires de semaine ou de week-end selon le jour
  const isNight = inBedtime || nightNow.active
  const bedValue = isNight ? (nightNow.toEnd >= 0 ? tr(`Lever dans ${fmtDuration(nightNow.toEnd * 60)}`, `Wake-up in ${fmtDuration(nightNow.toEnd * 60)}`) : '—') : nightNow.toStart >= 0 ? fmtDuration(nightNow.toStart * 60) : '—'
  const bedHint = nightNow.startHM ? `${nightNow.startHM} → ${nightNow.endHM}` : tr('aucune nuit', 'no night')

  // Quota de la catégorie choisie dans le formulaire de demande : celui d'aujourd'hui + l'autre jeu si week-end distinct.
  const quotaOf = (cat: string): QuotaInfo | null => {
    const st = categories.find(c => c.category === cat)
    if (!st) return null
    const weekendOn = !!child.limitsWe && !!me.data?.limitsAll
    return {
      todayMin: st.limitMin, usedSec: used(st), extraMin: st.extraMin, weekendOn,
      weekMin: me.data?.limitsAll?.week[cat] ?? st.limitMin, weekendMin: me.data?.limitsAll?.weekend[cat] ?? 0,
      isWeekend: weekendOn && [0, 6].includes(now.getDay()),
    }
  }

  // Comparaison avec les jours précédents.
  const week = me.data.week ?? []
  const prev = week.slice(0, -1).filter(d => d.seconds > 0)
  const avg = prev.length ? prev.reduce((a, d) => a + d.seconds, 0) / prev.length : 0

  // Répartition : aujourd'hui (compteurs vivants) ou 7 jours.
  const weekSums: Record<string, number> = {}
  for (const d of me.data.weekCats ?? []) for (const [c, n] of Object.entries(d.byCat ?? {})) weekSums[c] = (weekSums[c] ?? 0) + n
  const parts = (period === 'day'
    ? categories.map(c => ({ cat: c.category, sec: used(c) }))
    : Object.entries(weekSums).map(([cat, sec]) => ({ cat, sec })))
    .filter(p => p.sec > 0).sort((a, b) => b.sec - a.sec)
  const partsTotal = parts.reduce((a, p) => a + p.sec, 0)

  // 7 jours empilés (+ un trait par jour : la somme des quotas de CE jour, qui diffère le week-end).
  const dayLimitSec = week.map(d => dayLimitTotalMin(d.day, !!child.limitsWe, me.data?.limitsAll, limited.reduce((a, c) => a + c.limitMin, 0)) * 60)
  const limitTotalSec = Math.max(0, ...dayLimitSec)
  const weekendDiffers = !!child.limitsWe && !!me.data?.limitsAll
  const stackMax = Math.max(1, ...week.map(d => d.seconds), limitTotalSec)
  const pendingCount = (reqs.data ?? []).filter(r => r.status === 'pending').length

  const items: NavItem[] = [
    { id: 'home', label: tr('Accueil', 'Home'), icon: House },
    { id: 'stats', label: tr('Mes statistiques', 'My statistics'), icon: ChartPie },
    { id: 'history', label: tr('Historique', 'History'), icon: CalendarClock },
    { id: 'report', label: tr('Bilan', 'Report'), icon: ChartColumn },
    { id: 'requests', label: tr('Demander du temps', 'Ask for time'), icon: Send, count: pendingCount },
    { id: 'events', label: PAGE_TITLE.events, icon: History },
  ]
  const footerItems: NavItem[] = [{ id: 'login', label: PAGE_TITLE.login, icon: Fingerprint }]

  return (
    <AppShell
      items={items}
      footerItems={footerItems}
      activeId={page}
      onSelect={selectPage}
      fill={page === 'events' || page === 'history'}
      title={page === 'home' ? tr(`Salut ${child.name} 👋`, `Hi ${child.name} 👋`) : PAGE_TITLE[page]}
      actions={
        <>
          <Button variant="outline" size="icon" aria-label={tr('Actualiser', 'Refresh')} title={tr('Actualiser', 'Refresh')} onClick={() => { me.reload(); reqs.reload() }}><RefreshCw className="size-4" /></Button>
          <LangSwitch />
          <ThemeToggle />
          <Button variant="ghost" size="icon" aria-label={tr('Déconnexion', 'Sign out')} title={tr('Déconnexion', 'Sign out')} onClick={() => setConfirmLogout(true)}><LogOut className="size-4" /></Button>
        </>
      }
      // État du décompte et fréquence d'actualisation : visibles sur toutes les pages.
      status={
        <>
          <StatusCell>
            <Radio className="size-3.5" aria-hidden />
            <LiveStatus live={live} serverNow={me.data.serverNow} />
            {live.state === 'counting' && live.exe && <><AppIcon exe={live.exe} className="size-3.5" /><span>{live.exe}</span></>}
          </StatusCell>
          <StatusCell className="ml-auto">
            <RefreshSelect value={refreshMs} onChange={setRefreshMs} />
          </StatusCell>
        </>
      }
    >
      {page === 'home' && <>
      {inBedtime && (
        <Card className="border-hot/50 bg-hot/10">
          <CardContent className="flex items-center gap-3">
            <Moon className="size-5 shrink-0 text-hot" aria-hidden />
            <span>{tr('C’est l’heure de dormir', 'It is bedtime')}{nightNow.startHM && <> ({nightNow.startHM} → {nightNow.endHM})</>}.</span>
          </CardContent>
        </Card>
      )}

      {myFocus.data?.active && (
        <Card className="border-brand/50 bg-brand/10">
          <CardContent className="flex items-center gap-3">
            <Target className="size-5 shrink-0 text-brand" aria-hidden />
            <span>{tr('Mode concentration jusqu’à ', 'Focus mode until ')}{new Date((myFocus.data.endsAt ?? 0) * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}{tr(' : seules les applications scolaires sont autorisées.', ': only school applications are allowed.')}</span>
          </CardContent>
        </Card>
      )}

      <KidExtras />

      {/* Carte héros : une seule phrase, le temps qu'il reste là où c'est le plus serré. */}
      {closest && (
        <Card>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2 text-muted-foreground"><CatIcon cat={closest.category} />{closestLeft > 0 ? tr(`Il te reste, en ${label(closest.category)}`, `You have left, in ${label(closest.category)}`) : tr(`Plus de temps en ${label(closest.category)}`, `No more time in ${label(closest.category)}`)}</div>
            <div className={cn('text-5xl font-semibold tracking-tight tabular-nums', closestLeft === 0 && 'text-hot')}>{fmtClock(closestLeft)}</div>
            <UsageBar pct={closestPct} className="h-3" label={tr(`${label(closest.category)} : ${Math.floor(closestPct)} % du temps utilisé`, `${label(closest.category)}: ${Math.floor(closestPct)} % of the time used`)} />
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile icon={Timer} title={tr('Aujourd\'hui', 'Today')} value={fmtDuration(total, secs)} hint={avg > 0 ? `d'habitude : ${fmtDuration(avg)}` : undefined} />
        <Tile icon={Hourglass} title={closest ? tr(`Reste · ${label(closest.category)}`, `Left · ${label(closest.category)}`) : tr('Reste', 'Left')} value={closest ? fmtClock(closestLeft) : tr('Illimité', 'Unlimited')} tone={closest && closestLeft === 0 ? 'hot' : undefined}
          hint={closest ? tr('là où c’est le plus serré', 'where it is tightest') : tr('aucune limite', 'no limit')} />
        <Tile icon={isNight ? Sunrise : BedDouble} title={isNight ? 'Nuit en cours' : tr('Coucher dans', 'Bedtime in')} value={bedValue} hint={bedHint} />
        <Tile icon={LayoutGrid} title={tr('Applications', 'Applications')} value={String((me.data.apps ?? []).length)} hint={pendingCount ? tr(`${pendingCount} demande en attente`, `${pendingCount} pending request`) : undefined} />
      </div>

      <Card>
          <CardHeader>
            <Title icon={Gauge}>{tr('Ton temps aujourd\'hui', 'Your time today')}</Title>
            <CardDescription>{tr('Les quotas repartent à zéro à minuit.', 'Quotas reset to zero at midnight.')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {rows.map(c => {
              const cap = (c.limitMin + c.extraMin) * 60
              const pct = cap > 0 ? (used(c) / cap) * 100 : 0
              const counting = live.state === 'counting' && (live.category === c.category || live.also?.includes(c.category))
              const left = remaining(c) ?? 0
              const eta = counting && c.limitMin > 0 && left > 0 ? new Date(now.getTime() + left * 1000) : null
              return (
                <div key={c.category} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="flex items-center gap-2 font-medium"><CatIcon cat={c.category} />{label(c.category)}
                      {c.extraMin > 0 && <Badge variant="secondary">{tr(`+${c.extraMin} min accordées`, `+${c.extraMin} min granted`)}</Badge>}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {c.limitMin > 0
                        ? tr(`${fmtClock(used(c))} / ${fmtClock(cap)} · reste ${fmtClock(left)}`, `${fmtClock(used(c))} / ${fmtClock(cap)} · ${fmtClock(left)} left`)
                        : fmtDuration(used(c), secs)}
                    </span>
                  </div>
                  {c.limitMin > 0 && <UsageBar pct={pct} label={tr(`${label(c.category)} : ${Math.floor(pct)} % du temps utilisé`, `${label(c.category)}: ${Math.floor(pct)} % of the time used`)} />}
                  {eta && <div className="text-muted-foreground">{tr(`À ce rythme, plus de temps vers ${eta.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`, `At this pace, no more time around ${eta.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`)}</div>}
                </div>
              )
            })}
            {categories.every(c => used(c) === 0 && c.limitMin === 0) && <p className="text-muted-foreground">{tr('Rien d\'enregistré pour le moment.', 'Nothing recorded yet.')}</p>}
          </CardContent>
        </Card>

        <TopApps apps={me.data.apps ?? []} paths={me.data.appPaths ?? {}} locked={inBedtime}
          blockedCats={new Set(categories.filter(c => c.limitMin > 0 && (remaining(c) ?? 1) <= 0).map(c => c.category))} />

        <LimitsSummary child={child} limitsAll={me.data.limitsAll} now={now} />

        <RulesSummary shared={myShared.data ?? undefined} exceptions={myExceptions.data ?? []} focus={myFocus.data ?? undefined} rules={myRules.data ?? undefined} appLimits={myAppLimits.data ?? []} appCats={myAppCats.data ?? {}} />
      </>}

      {page === 'stats' && <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <Title icon={ChartPie}>{tr('Où passe ton temps', 'Where your time goes')}</Title>
            <div role="radiogroup" aria-label={tr('Période', 'Period')} className="flex gap-1">
              {(['day', 'week'] as const).map(p => (
                <Button key={p} role="radio" aria-checked={period === p} size="xs" variant={period === p ? 'default' : 'outline'} onClick={() => setPeriod(p)}>{p === 'day' ? tr('Aujourd\'hui', 'Today') : tr('7 jours', '7 days')}</Button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {partsTotal > 0 ? <PieChart parts={parts} total={partsTotal} caption={period === 'day' ? tr('aujourd\'hui', 'today') : tr('7 jours', '7 days')} /> : <p className="text-muted-foreground">{tr('Rien à afficher.', 'Nothing to show.')}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><Title icon={LayoutGrid}>{tr('Tes applications', 'Your applications')}</Title></CardHeader>
          <CardContent><AppsList apps={me.data.apps ?? []} secs={secs} limit={8} /></CardContent>
        </Card>
      </div>

      {me.data.hours && (
        <Card>
          <CardHeader><Title icon={ChartColumn}>{tr('Ta journée heure par heure', 'Your day hour by hour')}</Title><CardDescription>{tr('La nuit est grisée.', 'Night is greyed.')}</CardDescription></CardHeader>
          <CardContent><HoursChart hours={me.data.hours} night={m => inNightAt(child, now, m)} nowHour={now.getHours()} /></CardContent>
        </Card>
      )}

      <div>
        <Card>
          <CardHeader><Title icon={CalendarDays}>{tr('Ta semaine', 'Your week')}</Title>{limitTotalSec > 0 && <CardDescription>{tr('Trait pointillé : total de tes limites ce jour-là', 'Dotted line: total of your limits that day')}{weekendDiffers && tr(' (différent le week-end)', ' (different on weekends)')}</CardDescription>}</CardHeader>
          <CardContent>
            <div className="relative flex h-36 items-end gap-2">
              <WeekLimitMarks limitSec={dayLimitSec} max={stackMax} />
              {week.map((d, i) => {
                const cats = me.data?.weekCats?.find(x => x.day === d.day)?.byCat ?? null
                return (
                  <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={fmtDuration(d.seconds, true)}>
                    <div className="flex w-full flex-col-reverse" style={{ height: `${d.seconds > 0 ? Math.max(3, (d.seconds / stackMax) * 100) : 0}%` }}>
                      {cats
                        ? Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, n]) => <div key={c} style={{ height: `${(n / d.seconds) * 100}%`, background: CATEGORY_COLOR[c] }} />)
                        : <div className={cn('h-full w-full', i === week.length - 1 ? 'bg-brand' : 'bg-muted-foreground/40')} />}
                    </div>
                    <span className="text-muted-foreground">{weekdayShort(d.day)}</span>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      </>}

      {page === 'history' && <AppHistory refreshMs={slowMs(refreshMs)} scope="me" loadDays={api.myHistory} loadApps={api.myApps} loadTitles={api.myAppTitles} />}

      {page === 'report' && <WeeklyReport scope="me" refreshMs={slowMs(refreshMs)} load={api.myReport} />}

      {page === 'events' && (
        <Card className="min-h-0 flex-1">
          <CardHeader>
            <Title icon={History}>{tr('Ce qui s\'est passé', 'What happened')}</Title>
            <CardAction className="flex gap-1">
              <RefreshButton onClick={me.reload} />
              {clearedAt > 0 && allEvents.length > events.length && (
                <Button size="xs" variant="ghost" onClick={() => clearEvents(0)}>{tr('Tout réafficher', 'Show everything again')}</Button>
              )}
              <Button size="xs" variant="outline" disabled={events.length === 0} onClick={() => clearEvents(Math.floor(me.data!.serverNow))}><Eraser aria-hidden />{tr('Nettoyer', 'Clear')}</Button>
            </CardAction>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            {events.length > 0 ? <EventList events={events} hhmm={hhmm} className="min-h-0 flex-1" grouped /> : <p className="text-muted-foreground">{clearedAt > 0 ? tr('Historique nettoyé : les nouveaux événements apparaîtront ici.', 'History cleared: new events will appear here.') : tr('Rien à signaler pour le moment.', 'Nothing to report yet.')}</p>}
          </CardContent>
        </Card>
      )}

      {page === 'requests' && <>
      <Card>
        <CardHeader><Title icon={Send}>{tr('Demander plus de temps', 'Ask for more time')}</Title></CardHeader>
        <CardContent className="space-y-4">
          <div role="radiogroup" aria-label={tr('Catégorie', 'Category')} className="flex flex-wrap gap-2">
            {CATEGORIES.map(c => <Chip key={c} active={category === c} onClick={() => setCategory(c)}><CatIcon cat={c} className="size-3.5" />{CATEGORY_LABEL[c]}</Chip>)}
          </div>
          {quotaOf(category) && <QuotaContext q={quotaOf(category)!} category={category} requestMin={minutes} ifGranted={tr('Si tes parents acceptent', 'If your parents accept')} />}
          <div role="radiogroup" aria-label={tr('Durée', 'Duration')} className="flex flex-wrap gap-2">
            {MINUTES.map(m => <Chip key={m} active={minutes === m} onClick={() => setMinutes(m)}>+ {m} min</Chip>)}
          </div>
          <Input value={note} onChange={e => setNote(e.target.value)} maxLength={200} placeholder={tr('Pourquoi ? (optionnel)', 'Why? (optional)')} aria-label={tr('Pourquoi ?', 'Why?')} />
          <Button onClick={send}>{tr('Envoyer la demande', 'Send the request')}</Button>
        </CardContent>
      </Card>

      {!!reqs.data?.length && (
        <Card>
          <CardHeader><CardTitle>{tr('Mes demandes', 'My requests')}</CardTitle></CardHeader>
          {/* Toutes les demandes (plus seulement les 8 dernières) : les tranches pliables gardent la liste lisible. */}
          <CardContent className="space-y-4">
            {groupByDate(reqs.data, r => r.createdAt).map(g => (
              <CollapsibleGroup key={g.id} label={g.label} count={g.items.length}
                open={reqGroups.isOpen(g.id, DEFAULT_OPEN[g.id])} onToggle={() => reqGroups.toggle(g.id, DEFAULT_OPEN[g.id])}>
                <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
                  {g.items.map(r => {
                    const Icon = STATUS_ICON[r.status]
                    return (
                      <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                        <span className="flex items-center gap-2">
                          <CatIcon cat={r.category} />+{r.minutes} min · {CATEGORY_LABEL[r.category]} <span className="text-muted-foreground">({g.id === 'today' || g.id === 'yesterday' ? hhmm(r.createdAt) : timeAgo(r.createdAt)})</span>
                        </span>
                        <Badge variant={r.status === 'approved' ? 'default' : r.status === 'denied' ? 'destructive' : 'secondary'}>
                          <Icon aria-hidden />{STATUS_LABEL[r.status]}{r.status === 'approved' && r.grantedMin && r.grantedMin !== r.minutes ? ` · +${r.grantedMin} min` : ''}
                        </Badge>
                      </li>
                    )
                  })}
                </ul>
              </CollapsibleGroup>
            ))}
          </CardContent>
        </Card>
      )}
      </>}

      <AlertWatcher />

      {/* Déconnexion : confirmée, car il faut ensuite se reconnecter pour revoir ses limites. */}
      <Dialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr('Se déconnecter ?', 'Sign out?')}</DialogTitle>
            <DialogDescription>{tr('Tu devras te reconnecter (code, application d’authentification ou passkey) pour revoir tes limites et ton historique. Le suivi de l’ordinateur continue : se déconnecter ici n’arrête rien.', 'You will have to sign in again (code, authenticator app or passkey) to see your limits and history again. Tracking of the computer continues: signing out here stops nothing.')}{' '}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmLogout(false)}>{tr('Annuler', 'Cancel')}</Button>
            <Button onClick={onReset}><LogOut />{tr('Se déconnecter', 'Sign out')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* État de chaque mode de connexion : l'enfant voit ce qui est configuré pour se reconnecter. */}
      {page === 'login' && <NetGuardKid />}
      {page === 'login' && <DevicesCard load={api.myDevices} cacheKey="me-devices" title={tr('Tes ordinateurs', 'Your computers')} description={tr('Les ordinateurs où l’agent est installé : tes parents voient exactement la même chose.', 'The computers where the agent is installed: your parents see exactly the same thing.')} />}

      {page === 'login' && <Card>
        <CardHeader>
          <Title icon={Fingerprint}>{tr('Se connecter', 'Sign in')}</Title>
          <CardDescription>{tr('Les façons de reconnecter cet appareil si besoin.', 'Ways to reconnect this device if needed.')}</CardDescription>
        </CardHeader>
        <CardContent>
          {auth.data
            ? <AuthMethods state={auth.data} actions={{ passkey: passkeySupported() ? <Button size="sm" variant="outline" onClick={addPasskey}>{auth.data.passkeys ? tr('Ajouter', 'Add') : tr('Créer un passkey', 'Create a passkey')}</Button> : undefined }} />
            : <p className="text-muted-foreground">{tr('Chargement…', 'Loading…')}</p>}
        </CardContent>
      </Card>}
    </AppShell>
  )
}
