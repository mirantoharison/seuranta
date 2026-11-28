import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { BedDouble, Coffee, Gauge, Hourglass, Infinity as InfinityIcon, Info, Leaf, Minus, Moon, Plus, RefreshCw, RotateCcw, Scale, ShieldCheck, Star, Sun, Timer, Zap } from 'lucide-react'
import { CatIcon, Tile, Title, label } from '@/components/stats'
import UsageBar from '@/components/UsageBar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import DayTabs, { type DayTab } from '@/components/DayTabs'
import { api, type CategoryStat, type Overview } from '@/lib/api'
import { CATEGORIES, SYNC_CHOICES, fmtDuration } from '@/lib/format'
import { TIME_RE, hasWeekendBed, hmToMin, minToHm, nightInfo, nightLength } from '@/lib/schedule'
import { cn } from '@/lib/utils'
import { tr, lazy } from '@/lib/i18n'

const err = (e: unknown) => toast.error((e as Error).message)

const STEP_MIN = 15 // pas des boutons ± (minutes) ; Maj + clic = 1 h
const BIG_STEP_MIN = 60
const MAX_MIN = 1440
const DEFAULT_LIMIT = 60 // valeur reprise quand on active un quota sans valeur précédente
const DEFAULT_WAKE = '07:00'

/**
 * Profils de restriction : un point de départ à ajuster ensuite (rien n'est enregistré avant « Enregistrer »).
 * IMPORTANT : ils ne touchent que les catégories « de loisir » ; Scolaire et Autre restent comme réglées
 * (limiter les devoirs par réflexe serait contre-productif), sauf « Sans limite » qui remet tout à zéro.
 */
const PROFILES = lazy(() => ([
  { id: 'strict', label: 'Strict', icon: ShieldCheck, values: { games: 30, social: 30, video: 45, web: 60 } },
  { id: 'moderate', label: tr('Modéré', 'Moderate'), icon: Scale, values: { games: 60, social: 60, video: 90, web: 120 } },
  { id: 'relaxed', label: tr('Souple', 'Relaxed'), icon: Coffee, values: { games: 120, social: 120, video: 180, web: 240 } },
  { id: 'none', label: tr('Sans limite', 'No limit'), icon: InfinityIcon, values: Object.fromEntries(CATEGORIES.map(c => [c, 0])) as Record<string, number> },
] as const))

const SYNC_ICON = { 10: Zap, 30: Leaf } as const
const SYNC_INFO: Record<number, string> = lazy(() => ({
  10: tr('La cadence de 10 s réagit plus vite (blocage à l’heure pile) mais envoie plus souvent ses mesures au serveur.', 'The 10 s interval reacts faster (blocking right on time) but sends its measurements to the server more often.'),
  30: tr('La cadence de 30 s limite le trafic réseau ; le blocage peut arriver jusqu’à 30 s plus tard (il est avancé près d’une limite).', 'The 30 s interval limits network traffic; blocking can come up to 30 s later (it is brought forward near a limit).'),
}))

const fmtMin = (m: number) => fmtDuration(m * 60)
/** Pastille radio visuelle (le bouton parent porte role="radio"). */
function RadioDot({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn('flex size-4 shrink-0 items-center justify-center rounded-full border', on ? 'border-brand' : 'border-muted-foreground/60')}>
      {on && <span className="size-2 rounded-full bg-brand" />}
    </span>
  )
}

/** Carte de choix exclusif (profils, cadence) : icône, titre, valeur, repère « Actif ». */
function ChoiceCard({ active, onClick, icon: Icon, title, value, hint }: {
  active: boolean; onClick: () => void; icon: typeof Star; title: string; value?: string; hint?: string
}) {
  return (
    <button type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn('relative flex flex-col gap-1 border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'border-brand bg-brand/10' : 'hover:bg-accent/60')}>
      <span className="flex items-center gap-2">
        <Icon className={cn('size-5 shrink-0', active ? 'text-brand' : 'text-muted-foreground')} aria-hidden />
        <span className="mr-auto font-medium">{title}</span>
        <RadioDot on={active} />
      </span>
      {value && <span className="text-xl font-semibold tabular-nums">{value}</span>}
      {hint && <span className="text-muted-foreground">{hint}</span>}
      {active && <span className="absolute right-2 bottom-2 bg-brand px-1.5 text-[11px] font-semibold leading-5 text-primary-foreground">{tr('Actif', 'On')}</span>}
    </button>
  )
}

/** Anneau de progression (part du budget consommée) : l'urgence se lit à la couleur. */
function Ring({ pct }: { pct: number }) {
  const r = 22, c = 2 * Math.PI * r
  const shown = Math.max(0, Math.min(100, pct))
  const tone = pct >= 100 ? 'stroke-hot' : pct >= 75 ? 'stroke-warn' : 'stroke-brand'
  return (
    <div className="relative size-14 shrink-0" role="img" aria-label={tr(`${Math.floor(pct)} % du budget utilisé`, `${Math.floor(pct)} % of the budget used`)}>
      <svg viewBox="0 0 56 56" className="size-full -rotate-90">
        <circle cx="28" cy="28" r={r} fill="none" strokeWidth="6" className="stroke-muted" />
        <circle cx="28" cy="28" r={r} fill="none" strokeWidth="6" strokeDasharray={c} strokeDashoffset={c * (1 - shown / 100)} className={cn('transition-[stroke-dashoffset] duration-500', tone)} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold tabular-nums">{Math.floor(pct)} %</span>
    </div>
  )
}

/** Frise 24 h : le jour en couleur, la nuit en gris sombre, repères toutes les 6 h et poignées aux deux heures. */
function NightTimeline({ start, end, on }: { start: string; end: string; on: boolean }) {
  const s = hmToMin(start), e = hmToMin(end)
  const valid = on && s >= 0 && e >= 0 && s !== e
  // La nuit passe souvent minuit (21:30 → 07:00) : deux tronçons à tracer, de part et d'autre de 24 h.
  const spans = !valid ? [] : s < e ? [[s, e]] : [[s, 1440], [0, e]]
  const pos = (m: number) => `${(m / 1440) * 100}%`
  return (
    <div className="space-y-1" aria-hidden>
      <div className="relative h-2 bg-brand/70">
        {spans.map(([a, b]) => <div key={a} className="absolute inset-y-0 bg-muted" style={{ left: pos(a), width: `${((b - a) / 1440) * 100}%` }} />)}
        {valid && [s, e].map((m, i) => <div key={i} className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 bg-foreground" style={{ left: pos(m) }} />)}
      </div>
      <div className="relative h-3 text-[10px] text-muted-foreground">
        {[0, 6, 12, 18, 24].map(h => (
          <span key={h} className={cn('absolute tabular-nums', h === 0 ? 'left-0' : h === 24 ? 'right-0' : '-translate-x-1/2')} style={h > 0 && h < 24 ? { left: `${(h / 24) * 100}%` } : undefined}>{String(h).padStart(2, '0')} h</span>
        ))}
      </div>
    </div>
  )
}

/** Quota compact : interrupteur (limité / aucune limite), valeur réglable par ±, consommation du jour. */
function CategoryLimit({ stat, value, saved, showUsage, onChange }: { stat: CategoryStat; value: number; saved: number; showUsage: boolean; onChange: (v: number) => void }) {
  const cat = stat.category
  const name = label(cat)
  const unlimited = value === 0
  const lastPositive = useRef(saved > 0 ? saved : DEFAULT_LIMIT)
  if (value > 0) lastPositive.current = value
  const cap = (value + stat.extraMin) * 60 // quota effectif du jour, temps accordé compris
  const pct = !unlimited && cap > 0 ? (stat.usedSec / cap) * 100 : 0
  const changed = value !== saved
  const step = (dir: 1 | -1, big: boolean) => onChange(Math.min(MAX_MIN, Math.max(STEP_MIN, value + dir * (big ? BIG_STEP_MIN : STEP_MIN))))

  return (
    <div className={cn('flex gap-3 border p-3', changed && 'border-brand/60 bg-brand/5')}>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center gap-2"><CatIcon cat={cat} className="size-5" /><span className="truncate font-medium">{name}</span></div>
        {!showUsage ? (
          // Jeu de quotas qui ne s'applique pas aujourd'hui : pas de consommation à montrer.
          <div className="text-muted-foreground">{unlimited ? tr('Aucune limite', 'No limit') : tr(`${fmtMin(value)} maximum par jour`, `${fmtMin(value)} maximum per day`)}</div>
        ) : unlimited ? (
          <div className="text-muted-foreground">{tr(`Aucune limite · ${fmtDuration(stat.usedSec)} aujourd’hui`, `No limit · ${fmtDuration(stat.usedSec)} today`)}</div>
        ) : (
          <>
            <UsageBar pct={pct} label={tr(`${name} : ${Math.floor(pct)} % du quota utilisé aujourd’hui`, `${name}: ${Math.floor(pct)} % of today’s quota used`)} />
            <div className="text-muted-foreground tabular-nums">
              {tr(`${fmtDuration(stat.usedSec)} consommées · ${fmtDuration(Math.max(0, cap - stat.usedSec))} restantes`, `${fmtDuration(stat.usedSec)} used · ${fmtDuration(Math.max(0, cap - stat.usedSec))} left`)}{stat.extraMin > 0 && tr(` (+${stat.extraMin} min accordées)`, ` (+${stat.extraMin} min granted)`)}
            </div>
          </>
        )}
        {changed && <div className="text-[11px] text-brand">{tr('avant : ', 'before: ')}{saved === 0 ? tr('aucune limite', 'no limit') : fmtMin(saved)}</div>}
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between gap-2">
        <Switch checked={!unlimited} aria-label={`Limiter ${name}`} onCheckedChange={on => onChange(on ? lastPositive.current : 0)} />
        {unlimited ? (
          <span className="flex h-7 min-w-20 items-center justify-center border text-muted-foreground" aria-label={tr('Illimité', 'Unlimited')}><InfinityIcon className="size-4" aria-hidden /></span>
        ) : (
          <div className="flex items-center border" title={tr('Maj + clic : ±1 h', 'Shift + click: ±1 h')}>
            <button type="button" aria-label={tr(`Moins de temps pour ${name}`, `Less time for ${name}`)} disabled={value <= STEP_MIN} onClick={e => step(-1, e.shiftKey)} className="flex size-7 items-center justify-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"><Minus className="size-3.5" /></button>
            <span className="min-w-14 px-1 text-center font-semibold tabular-nums" aria-live="polite">{fmtMin(value)}</span>
            <button type="button" aria-label={tr(`Plus de temps pour ${name}`, `More time for ${name}`)} disabled={value >= MAX_MIN} onClick={e => step(1, e.shiftKey)} className="flex size-7 items-center justify-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"><Plus className="size-3.5" /></button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Champ d'heure encadré, avec son icône et son titre. */
function TimeBox({ id, icon: Icon, title, value, disabled, onChange }: { id: string; icon: typeof Sun; title: string; value: string; disabled: boolean; onChange: (v: string) => void }) {
  return (
    <label htmlFor={id} className={cn('flex items-center gap-3 border p-2.5', disabled && 'opacity-50')}>
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-muted-foreground">{title}</span>
        <input id={id} type="time" value={value} disabled={disabled} aria-invalid={!TIME_RE.test(value)} onChange={e => onChange(e.target.value)}
          className="w-full bg-transparent text-lg font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed" />
      </span>
    </label>
  )
}

type Hours = { start: string; end: string }

/** Un jeu d'horaires de nuit : titre, interrupteur, frise 24 h, coucher / lever et durée. */
function NightBlock({ id, title, hint, bed, onChange }: { id: string; title?: string; hint?: string; bed: Hours; onChange: (b: Hours) => void }) {
  const length = nightLength(bed.start, bed.end)
  const on = length > 0
  const valid = TIME_RE.test(bed.start) && TIME_RE.test(bed.end)
  // Heure de lever mémorisée quand on désactive la nuit (coucher = lever), pour la retrouver à la réactivation.
  const lastWake = useRef(on ? bed.end : DEFAULT_WAKE)
  const toggle = (next: boolean) => {
    if (!next) {
      if (bed.end !== bed.start) lastWake.current = bed.end
      onChange({ ...bed, end: bed.start })
      return
    }
    const st = hmToMin(bed.start)
    // Réactivation : dernier lever connu ; s'il est identique au coucher, on propose 8 h de nuit.
    onChange({ ...bed, end: lastWake.current !== bed.start ? lastWake.current : minToHm((st < 0 ? 1290 : st) + 480) })
  }
  return (
    <div className="space-y-3 border p-3">
      <div className="flex items-center gap-2">
        {/* Sans titre (onglets au-dessus : ils le disent déjà), le badge et l'interrupteur restent calés à droite. */}
        <div className="mr-auto min-w-0">
          {title && <div className="font-medium">{title}</div>}
          {hint && <div className="text-muted-foreground">{hint}</div>}
        </div>
        <Badge variant={on ? 'default' : 'secondary'}>{on ? tr('Activées', 'On') : tr('Désactivées', 'Off')}</Badge>
        <Switch checked={on} aria-label={`Restrictions nocturnes : ${title ?? (id === 'we' ? tr('Week-end', 'Weekend') : 'Semaine')}`} onCheckedChange={toggle} />
      </div>
      <NightTimeline start={bed.start} end={bed.end} on={on} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TimeBox id={`${id}-start`} icon={BedDouble} title={tr('Heure de coucher', 'Bedtime')} value={bed.start} disabled={!on && valid} onChange={v => onChange({ ...bed, start: v })} />
        <TimeBox id={`${id}-end`} icon={Sun} title={tr('Heure de lever', 'Wake-up time')} value={bed.end} disabled={!on && valid} onChange={v => { lastWake.current = v; onChange({ ...bed, end: v }) }} />
      </div>
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <Timer className="size-3.5 shrink-0" aria-hidden />
        {!valid ? tr('Renseignez deux heures valides.', 'Enter two valid times.') : on ? tr(`Durée de verrouillage : ${fmtMin(length)} · écran autorisé ${fmtMin(1440 - length)} par jour au maximum.`, `Lock length: ${fmtMin(length)} · screen allowed ${fmtMin(1440 - length)} a day at most.`) : tr('Pas de verrouillage de nuit.', 'No night lock.')}
      </p>
    </div>
  )
}

/**
 * Page Limites d'un enfant : résumé, profils, quotas par catégorie, nuit (frise 24 h) et cadence
 * d'enregistrement. IMPORTANT : tout est local jusqu'à « Enregistrer » ; la barre du bas apparaît dès
 * qu'une valeur diffère de ce que le serveur connaît, avec « Annuler » pour tout remettre.
 */
export function LimitsTab({ o, onSaved }: { o: Overview; onSaved: () => void }) {
  const initial = () => ({
    // `limitsAll` : quotas de semaine ; à défaut (serveur ancien), ceux du jour renvoyés avec les catégories.
    limits: Object.fromEntries(CATEGORIES.map(c => [c, o.limitsAll?.week[c] ?? o.categories.find(k => k.category === c)?.limitMin ?? 0])) as Record<string, number>,
    // Quotas de week-end : ceux du serveur s'ils existent, sinon une copie de la semaine (point de départ à l'activation).
    limitsWe: Object.fromEntries(CATEGORIES.map(c => [c, o.limitsAll
      ? (Object.keys(o.limitsAll.weekend).length ? o.limitsAll.weekend[c] ?? 0 : o.limitsAll.week[c] ?? 0)
      : o.categories.find(k => k.category === c)?.limitMin ?? 0])) as Record<string, number>,
    limitsWeOn: !!o.child.limitsWe,
    bed: { start: o.child.bedStart, end: o.child.bedEnd },
    // Horaires de week-end : ceux du serveur s'il y en a, sinon une copie de la semaine (point de départ à l'activation).
    weOn: hasWeekendBed(o.child),
    bedWe: hasWeekendBed(o.child) ? { start: o.child.bedWeStart!, end: o.child.bedWeEnd! } : { start: o.child.bedStart, end: o.child.bedEnd },
    syncSec: o.child.syncSec || 10,
  })
  const [limits, setLimits] = useState(() => initial().limits)
  const [limitsWe, setLimitsWe] = useState(() => initial().limitsWe)
  const [limitsWeOn, setLimitsWeOn] = useState(() => initial().limitsWeOn)
  // Jeu de quotas en cours d'édition ; au départ, celui qui s'applique aujourd'hui.
  // Nuit en cours d'édition ; au départ, celle de CE SOIR (vendredi et samedi = week-end).
  const [nightTab, setNightTab] = useState<DayTab>(() => ([5, 6].includes(new Date(o.serverNow * 1000).getDay()) && hasWeekendBed(o.child) ? 'weekend' : 'week'))
  const [tab, setTab] = useState<DayTab>(() => ([0, 6].includes(new Date(o.serverNow * 1000).getDay()) && initial().limitsWeOn ? 'weekend' : 'week'))
  const [bed, setBed] = useState<Hours>(() => initial().bed)
  const [weOn, setWeOn] = useState(() => initial().weOn)
  const [bedWe, setBedWe] = useState<Hours>(() => initial().bedWe)
  const [syncSec, setSyncSec] = useState(() => initial().syncSec)
  const [saving, setSaving] = useState(false)

  // « Modifié » = différent de ce que le serveur renvoie (après un enregistrement, o se met à jour et la barre disparaît).
  const server = initial()
  const weekDirty = CATEGORIES.some(c => (limits[c] ?? 0) !== (server.limits[c] ?? 0))
  // Les quotas de week-end ne comptent comme modifiés que s'ils sont actifs (désactivés, ils sont conservés tels quels).
  const weekendDirty = limitsWeOn !== server.limitsWeOn || (limitsWeOn && CATEGORIES.some(c => (limitsWe[c] ?? 0) !== (server.limitsWe[c] ?? 0)))
  const limitsDirty = weekDirty || weekendDirty
  const bedDirty = bed.start !== server.bed.start || bed.end !== server.bed.end || weOn !== server.weOn
    || (weOn && (bedWe.start !== server.bedWe.start || bedWe.end !== server.bedWe.end))
  const syncDirty = syncSec !== server.syncSec
  const dirty = limitsDirty || bedDirty || syncDirty
  const validHours = (h: Hours) => TIME_RE.test(h.start) && TIME_RE.test(h.end)
  const bedValid = validHours(bed) && (!weOn || validHours(bedWe))

  const stats = Object.fromEntries(o.categories.map(c => [c.category, c]))
  const todayWeekend = [0, 6].includes(new Date(o.serverNow * 1000).getDay()) // week-end des quotas = samedi et dimanche
  const todayTab: 'week' | 'weekend' = limitsWeOn && todayWeekend ? 'weekend' : 'week'
  const activeTab: 'week' | 'weekend' = limitsWeOn ? tab : 'week'
  const todaySet = todayTab === 'weekend' ? limitsWe : limits // quotas qui s'appliquent aujourd'hui
  const editSet = activeTab === 'weekend' ? limitsWe : limits // quotas en cours d'édition
  const setEdit = (fn: (l: Record<string, number>) => Record<string, number>) => (activeTab === 'weekend' ? setLimitsWe(fn) : setLimits(fn))
  const serverEdit = activeTab === 'weekend' ? server.limitsWe : server.limits
  const limitedList = CATEGORIES.filter(c => (todaySet[c] ?? 0) > 0)
  const hasUnlimited = limitedList.length < CATEGORIES.length
  const budget = limitedList.reduce((n, c) => n + (todaySet[c] ?? 0), 0)
  const usedToday = o.categories.reduce((n, c) => n + c.usedSec, 0)
  const usedLimited = limitedList.reduce((n, c) => n + (stats[c]?.usedSec ?? 0), 0)
  const budgetPct = budget > 0 ? (usedLimited / (budget * 60)) * 100 : 0
  // Nuit en cours / prochaine, selon le jour (semaine ou week-end) et les valeurs en cours d'édition.
  const now = new Date(o.serverNow * 1000)
  const night = nightInfo({ bedStart: bed.start, bedEnd: bed.end, bedWeStart: weOn ? bedWe.start : '', bedWeEnd: weOn ? bedWe.end : '' }, now)
  const nightLen = night.startHM ? nightLength(night.startHM, night.endHM) : 0
  const isNight = bedValid && night.active

  const setWeekend = (on: boolean) => {
    // À l'activation, le week-end part d'une copie de la semaine (déjà réglé si on l'avait configuré avant).
    if (on && !server.weOn && bedWe.start === server.bedWe.start && bedWe.end === server.bedWe.end) setBedWe(bed)
    setWeOn(on)
    setNightTab(on ? 'weekend' : 'week')
  }
  const applyProfile = (values: Record<string, number>) => setEdit(l => ({ ...l, ...values }))
  const setWeekendLimits = (on: boolean) => {
    // À l'activation, le week-end part d'une copie de la semaine, SAUF s'il a déjà des valeurs enregistrées
    // (désactivé puis réactivé : le serveur les a gardées) ou si on vient de les modifier.
    const hasStoredWeekend = !!o.limitsAll && Object.keys(o.limitsAll.weekend).length > 0
    if (on && !hasStoredWeekend && CATEGORIES.every(c => (limitsWe[c] ?? 0) === (server.limitsWe[c] ?? 0))) setLimitsWe(limits)
    setLimitsWeOn(on)
    setTab(on ? 'weekend' : 'week')
  }
  const resetLimits = () => { setLimits(server.limits); setLimitsWe(server.limitsWe); setLimitsWeOn(server.limitsWeOn); setTab(server.limitsWeOn && todayWeekend ? 'weekend' : 'week') }
  const reset = () => { const s0 = initial(); setNightTab(s0.weOn && [5, 6].includes(now.getDay()) ? 'weekend' : 'week'); setLimits(s0.limits); setLimitsWe(s0.limitsWe); setLimitsWeOn(s0.limitsWeOn); setBed(s0.bed); setWeOn(s0.weOn); setBedWe(s0.bedWe); setSyncSec(s0.syncSec) }

  const save = async () => {
    setSaving(true)
    try {
      // Valeurs de week-end envoyées seulement si actives et modifiées (ou tout juste activées) ; sinon le serveur garde les siennes.
      if (limitsDirty) await api.setLimits(o.child.id, limits, limitsWeOn, limitsWeOn && (weekendDirty) ? limitsWe : undefined)
      if (bedDirty) await api.setBedtime(o.child.id, bed.start, bed.end, weOn ? bedWe.start : '', weOn ? bedWe.end : '')
      if (syncDirty) await api.setSyncInterval(o.child.id, syncSec)
      toast.success(tr('Réglages enregistrés', 'Settings saved'))
      onSaved()
    } catch (e) { err(e) }
    setSaving(false)
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card size="sm">
          <CardContent className="space-y-1">
            <div className="flex items-center gap-1.5 text-muted-foreground"><Gauge className="size-3.5 shrink-0" aria-hidden />{tr('Budget quotidien', 'Daily budget')}</div>
            <div className="text-2xl font-semibold tracking-tight tabular-nums">{budget > 0 ? fmtMin(budget) : '—'}</div>
            {hasUnlimited
              ? <Badge variant="secondary"><InfinityIcon aria-hidden />{limitedList.length === 0 ? tr('Illimité', 'Unlimited') : tr(`${CATEGORIES.length - limitedList.length} illimitée${CATEGORIES.length - limitedList.length > 1 ? 's' : ''}`, `${CATEGORIES.length - limitedList.length} unlimited`)}</Badge>
              : <div className="text-muted-foreground">{tr('toutes catégories limitées', 'all limited categories')}</div>}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardContent className="flex items-center gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-muted-foreground"><Timer className="size-3.5 shrink-0" aria-hidden />{tr('Utilisé aujourd’hui', 'Used today')}</div>
              <div className="text-2xl font-semibold tracking-tight tabular-nums">{fmtDuration(usedToday)}</div>
              <div className="truncate text-muted-foreground">{tr('toutes catégories', 'all categories')}</div>
            </div>
            {budget > 0 && <Ring pct={budgetPct} />}
          </CardContent>
        </Card>

        <Tile icon={Moon} title={tr('Plage nocturne', 'Night range')} value={nightLen > 0 ? fmtMin(nightLen) : 'Aucune'} hint={!bedValid ? 'heures invalides' : nightLen > 0 ? `${night.startHM} – ${night.endHM}` : 'désactivée'} />

        <Card size="sm">
          <CardContent className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-muted-foreground">{isNight ? <Moon className="size-3.5 shrink-0" aria-hidden /> : <Sun className="size-3.5 shrink-0" aria-hidden />}{tr('État actuel', 'Current state')}</div>
            <div className={cn('text-2xl font-semibold tracking-tight', isNight ? 'text-hot' : 'text-ok')}>{isNight ? tr('Nuit', 'Night') : tr('Jour', 'Day')}</div>
            <div className={cn(isNight ? 'text-hot' : 'text-ok')}>{isNight ? tr('PC verrouillé', 'PC locked') : tr('PC utilisable', 'PC usable')}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <Title icon={Star}>{tr('Profils de restriction', 'Restriction profiles')}</Title>
          <CardDescription>{tr('Choisissez un profil pour appliquer rapidement une configuration adaptée, puis ajustez. Rien n’est enregistré avant « Enregistrer ».', 'Pick a profile to quickly apply a suitable setup, then adjust. Nothing is saved until “Save”.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div role="radiogroup" aria-label={tr('Profils de restriction', 'Restriction profiles')} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PROFILES.map(p => {
              const active = Object.entries(p.values).every(([c, v]) => (editSet[c] ?? 0) === v)
              const none = p.id === 'none'
              return <ChoiceCard key={p.id} active={active} onClick={() => applyProfile(p.values)} icon={p.icon} title={p.label}
                value={none ? '∞' : fmtMin(p.values.games)} hint={none ? tr('Aucun quota', 'No quota') : tr(`Jeux · ${fmtMin(p.values.web)} de web`, `Games · ${fmtMin(p.values.web)} of web`)} />
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <Title icon={Hourglass}>{tr(`Quotas par catégorie · ${o.child.name}`, `Quotas by category · ${o.child.name}`)}</Title>
          <CardDescription>
            {tr(`Le temps maximum par jour pour chaque catégorie ; les quotas repartent à zéro à minuit. Ces réglages sont propres à ${o.child.name} : chaque enfant a les siens. Week-end = samedi et dimanche.`, `The maximum time per day for each category; quotas reset to zero at midnight. These settings are specific to ${o.child.name}: each child has their own. Weekend = Saturday and Sunday.`)}
          </CardDescription>
          <CardAction className="flex items-center gap-2">
            <label htmlFor="limits-we" className="text-muted-foreground">{tr('Quotas différents le week-end', 'Different quotas on weekends')}</label>
            <Switch id="limits-we" checked={limitsWeOn} aria-label={tr('Quotas différents le week-end', 'Different quotas on weekends')} onCheckedChange={setWeekendLimits} />
            <Button size="xs" variant="outline" disabled={!limitsDirty} onClick={resetLimits} title={tr('Revenir aux quotas enregistrés', 'Revert to saved quotas')}><RotateCcw />{tr('Réinitialiser', 'Reset')}</Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          {limitsWeOn && (
            <DayTabs value={activeTab} onChange={setTab} today={todayTab} todayLabel={tr('aujourd’hui', 'today')} ariaLabel={tr('Jeu de quotas à modifier', 'Quota set to edit')}
              weekDays={tr('lundi au vendredi', 'Monday to Friday')} weekendDays={tr('samedi et dimanche', 'Saturday and Sunday')} />
          )}
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {CATEGORIES.map(c => stats[c]
              ? <CategoryLimit key={`${activeTab}-${c}`} stat={stats[c]} value={editSet[c] ?? 0} saved={serverEdit[c] ?? 0} showUsage={activeTab === todayTab}
                  onChange={v => setEdit(l => ({ ...l, [c]: v }))} />
              : null)}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <Title icon={Moon}>{tr('Restrictions nocturnes', 'Night restrictions')}</Title>
          <CardDescription>{tr('Le PC est verrouillé pendant ces plages horaires. Une nuit compte pour le jour où elle commence : les horaires de week-end s’appliquent aux nuits du vendredi et du samedi (couchers du vendredi et du samedi, levers du samedi et du dimanche).', 'The PC is locked during these hours. A night belongs to the day it starts: weekend hours apply to Friday and Saturday nights (Friday and Saturday bedtimes, Saturday and Sunday wake-ups).')}{' '}</CardDescription>
          <CardAction className="flex items-center gap-2">
            <label htmlFor="we-diff" className="text-muted-foreground">{tr('Horaires différents le week-end', 'Different hours on weekends')}</label>
            <Switch id="we-diff" checked={weOn} aria-label={tr('Horaires différents le week-end', 'Different hours on weekends')} onCheckedChange={setWeekend} />
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          {weOn && (
            <DayTabs value={nightTab} onChange={setNightTab} today={[5, 6].includes(now.getDay()) ? 'weekend' : 'week'} todayLabel="ce soir" ariaLabel={tr('Horaires de nuit à modifier', 'Night hours to edit')}
              weekDays={tr('nuits du dimanche au jeudi', 'Sunday to Thursday nights')} weekendDays={tr('nuits du vendredi et du samedi', 'Friday and Saturday nights')} />
          )}
          {weOn && nightTab === 'weekend'
            ? <NightBlock key="we" id="we" bed={bedWe} onChange={setBedWe} />
            : <NightBlock key="wk" id="wk" title={weOn ? undefined : tr('Tous les jours', 'Every day')} bed={bed} onChange={setBed} />}
        </CardContent>
      </Card>

        <Card>
          <CardHeader>
            <Title icon={RefreshCw}>{tr('Enregistrement des mesures', 'Recording of measurements')}</Title>
            <CardDescription>{tr('Choisissez la fréquence à laquelle l’agent envoie ses mesures. Il compte à la seconde dans sa mémoire.', 'Choose how often the agent sends its measurements. It counts to the second in its memory.')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div role="radiogroup" aria-label={tr('Cadence d’enregistrement', 'Recording interval')} className="grid gap-3 sm:grid-cols-2">
              {SYNC_CHOICES.map(c => (
                <ChoiceCard key={c.sec} active={syncSec === c.sec} onClick={() => setSyncSec(c.sec)} icon={SYNC_ICON[c.sec as 10 | 30]} title={tr(`Toutes les ${c.sec} s`, `Every ${c.sec} s`)} hint={c.hint} />
              ))}
            </div>
            <div className="flex items-start gap-2 border bg-muted/40 p-3 text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{tr(`${SYNC_INFO[syncSec] ?? ''} « Synchroniser » et le mode Live demandent les données tout de suite, quelle que soit la cadence.`, `${SYNC_INFO[syncSec] ?? ''} “Sync” and Live mode ask for the data right away, whatever the interval.`)}</span>
            </div>
          </CardContent>
        </Card>

      {/* Barre d'enregistrement : collée en bas pendant le défilement, visible seulement s'il y a des changements. */}
      {dirty && (
        <div role="region" aria-label={tr('Modifications non enregistrées', 'Unsaved changes')} className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border bg-card px-4 py-3 shadow-lg">
          <span className="mr-auto">{tr('Modifications non enregistrées', 'Unsaved changes')}{' '}<span className="ml-2 text-muted-foreground">
              {[limitsDirty && 'quotas', bedDirty && 'nuit', syncDirty && 'cadence'].filter(Boolean).join(' · ')}
            </span>
          </span>
          <Button variant="ghost" onClick={reset} disabled={saving}><RotateCcw />{tr('Annuler', 'Cancel')}</Button>
          <Button onClick={save} disabled={saving || !bedValid}>{saving ? 'Enregistrement…' : tr('Enregistrer', 'Save')}</Button>
        </div>
      )}
    </>
  )
}
