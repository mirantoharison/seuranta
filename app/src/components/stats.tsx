import {
  AppWindow, Ban, Check, Activity, Clapperboard, Clock, Coffee, Gauge, LockKeyhole, FolderOpen, Gamepad2, GraduationCap, Globe, Inbox, Lock, MessagesSquare, RefreshCw, Shapes, Target, TriangleAlert, Wifi, WifiOff, X, Sparkles, MonitorSmartphone, Layers, UserRoundCheck,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TablePagination } from '@/components/TablePagination'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import type { ActivityEvent } from '@/lib/api'
import { useAppIcon } from '@/lib/appIcons'
import CollapsibleGroup, { DEFAULT_OPEN, useGroupState } from '@/components/CollapsibleGroup'
import { CATEGORY_COLOR, CATEGORY_LABEL, fmtDuration, groupByDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { tr, locale } from '@/lib/i18n'

/** Briques d'affichage partagées par l'Aperçu parent et la vue enfant : les deux montrent les mêmes chiffres, de la même façon. */

export const label = (c?: string) => (c ? CATEGORY_LABEL[c] ?? c : '')

/** Une icône par catégorie, colorée comme ses graphes : on reconnaît la catégorie sans lire son nom. */
export const CATEGORY_ICON: Record<string, LucideIcon> = {
  games: Gamepad2, social: MessagesSquare, video: Clapperboard, web: Globe, school: GraduationCap, other: Shapes,
}
export function CatIcon({ cat, className }: { cat: string; className?: string }) {
  const Icon = CATEGORY_ICON[cat] ?? Shapes
  return <Icon className={cn('size-4 shrink-0', className)} style={{ color: CATEGORY_COLOR[cat] }} aria-hidden />
}

/** Vraie icône de l'application (celle de son .exe) ; icône générique tant qu'elle n'est pas arrivée. */
export function AppIcon({ exe, className }: { exe?: string; className?: string }) {
  const src = useAppIcon(exe)
  if (!src) return <AppWindow className={cn('size-4 shrink-0 text-muted-foreground', className)} aria-hidden />
  return <img src={src} alt="" aria-hidden draggable={false} className={cn('size-4 shrink-0 object-contain', className)} />
}

/** Bouton « actualiser » d'une carte : l'icône tourne le temps du chargement (0,6 s au minimum, pour que le clic se voie). */
export function RefreshButton({ onClick, label = tr('Actualiser', 'Refresh') }: { onClick: () => unknown; label?: string }) {
  const [spinning, setSpinning] = useState(false)
  const run = () => {
    setSpinning(true)
    const minimum = new Promise(r => setTimeout(r, 600))
    Promise.all([Promise.resolve(onClick()).catch(() => undefined), minimum]).finally(() => setSpinning(false))
  }
  return (
    <Button size="xs" variant="outline" disabled={spinning} onClick={run} aria-label={label || tr('Actualiser', 'Refresh')} title={label || tr('Actualiser', 'Refresh')}>
      <RefreshCw className={cn(spinning && 'animate-spin')} aria-hidden />{label}
    </Button>
  )
}

/**
 * Repères de limite d'un graphe 7 jours : un trait pointillé par jour, à la hauteur du total des quotas de CE jour
 * (le week-end peut en avoir d'autres). `limitSec[i]` = limite du jour i en secondes (0 = pas de repère) ; `max` = échelle du graphe.
 */
export function WeekLimitMarks({ limitSec, max }: { limitSec: number[]; max: number }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex gap-2" aria-hidden>
      {limitSec.map((t, i) => (
        <div key={i} className="relative flex-1">
          {t > 0 && <div className="absolute inset-x-0 border-t border-dashed border-foreground/60" style={{ bottom: `${(t / max) * 100}%` }} />}
        </div>
      ))}
    </div>
  )
}

/** Titre de carte avec son icône. */
export function Title({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return <CardTitle className="flex items-center gap-2"><Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />{children}</CardTitle>
}

export const clockOf = (d: Date) => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })

/** Minutes depuis minuit pour « HH:MM » ; -1 si invalide. */
export function minutesOf(hm: string) {
  const [h, m] = hm.split(':').map(Number)
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1
}

/** Vrai si `min` (minutes depuis minuit) tombe dans la plage de nuit, qui peut passer minuit (21:30 → 07:00). */
export function inNight(min: number, start: number, end: number) {
  if (start < 0 || end < 0 || start === end) return false
  return start < end ? min >= start && min < end : min >= start || min < end
}

export function Tile({ icon: Icon, title, value, hint, tone }: { icon: LucideIcon; title: string; value: string; hint?: string; tone?: 'hot' }) {
  return (
    <Card size="sm">
      <CardContent className="space-y-0.5">
        <div className="flex items-center gap-1.5 text-muted-foreground"><Icon className="size-3.5 shrink-0" aria-hidden />{title}</div>
        <div className={cn('text-2xl font-semibold tracking-tight tabular-nums', tone === 'hot' && 'text-hot')}>{value}</div>
        {hint && <div className="truncate text-muted-foreground">{hint}</div>}
      </CardContent>
    </Card>
  )
}

/**
 * Répartition par catégorie : anneau (le total au centre) + une carte par catégorie (durée en grand, part en %).
 * Sert à la répartition du jour et des 7 jours. Survoler un arc ou une carte met la catégorie en avant.
 * `caption` : ce que représente le total (« aujourd'hui », « 7 jours »).
 */
export function PieChart({ parts, total, caption }: { parts: { cat: string; sec: number }[]; total: number; caption?: string }) {
  const [hover, setHover] = useState<string | null>(null)
  // Anneau : un cercle par part, tracé en « tirets » (longueur de l'arc, puis vide), mis bout à bout depuis midi.
  // IMPORTANT : un petit vide sépare les arcs, sauf pour une catégorie seule (sinon un trou apparaîtrait dans l'anneau).
  const R = 38, C = 2 * Math.PI * R, GAP = parts.length > 1 ? 0.9 : 0
  let done = 0
  const arcs = parts.map(p => {
    const len = (p.sec / total) * C
    const arc = { ...p, dash: Math.max(len - GAP, 0.01), offset: -done }
    done += len
    return arc
  })
  const dim = (cat: string) => (hover && hover !== cat ? 0.35 : 1)
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative size-44 shrink-0">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" role="img" aria-label={tr('Répartition par catégorie', 'Split by category')}>
          {arcs.map(a => (
            <circle key={a.cat} cx="50" cy="50" r={R} fill="none" strokeWidth={hover === a.cat ? 15 : 13}
              strokeDasharray={`${a.dash} ${C - a.dash}`} strokeDashoffset={a.offset}
              style={{ stroke: CATEGORY_COLOR[a.cat], opacity: dim(a.cat), transition: 'opacity 150ms, stroke-width 150ms' }}
              onMouseEnter={() => setHover(a.cat)} onMouseLeave={() => setHover(null)}>
              <title>{`${label(a.cat)} : ${fmtDuration(a.sec)}`}</title>
            </circle>
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-semibold tracking-tight tabular-nums">{fmtDuration(total)}</span>
          {caption && <span className="text-muted-foreground">{caption}</span>}
        </div>
      </div>
      <ul className="grid w-full grid-cols-2 gap-2">
        {parts.map(p => (
          <li key={p.cat} onMouseEnter={() => setHover(p.cat)} onMouseLeave={() => setHover(null)}
            className={cn('space-y-1 border bg-muted/30 p-2.5 transition-opacity', hover === p.cat && 'border-foreground/40')} style={{ opacity: dim(p.cat) }}>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[p.cat] }} aria-hidden />
              <span className="truncate">{label(p.cat)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-lg font-semibold tabular-nums">{fmtDuration(p.sec)}</span>
              <span className="text-[11px] tabular-nums text-muted-foreground">{Math.round((p.sec / total) * 100)} %</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export const EVENT_ICON = { app: AppWindow, folder: FolderOpen, warn: TriangleAlert, block: Ban, lock: Lock, request: Inbox, granted: Check, denied: X, focus: Target, agent_off: WifiOff, agent_on: Wifi, clock: Clock, break: Coffee, threshold: Gauge, anomaly: Activity, gate: LockKeyhole, newapp: Sparkles, newdevice: MonitorSmartphone, vm: Layers, guest: UserRoundCheck, netpause: WifiOff } as const

/**
 * Détail d'un avertissement / blocage : « reste|quota|jeu » (« 5|60|w »). `jeu` : w = quota de week-end, s = de semaine,
 * vide = pas de variante. Les événements plus anciens n'ont que « reste » (ou rien) : aucune mention de quota alors.
 */
function quotaNote(detail?: string) {
  const [main = '', limit, set, exe] = (detail ?? '').split('|')
  const min = Number(limit)
  const which = set === 'w' ? ' de week-end' : set === 's' ? ' de semaine' : ''
  return { main, exe, note: limit !== undefined && min > 0 ? ` (quota${which} : ${fmtDuration(min * 60)})` : '' }
}

export function eventText(e: ActivityEvent) {
  const c = label(e.category)
  switch (e.kind) {
    case 'app': return <><strong>{e.detail}</strong> {tr('au premier plan', 'in the foreground')}{c && <> · {c}</>}</>
    case 'folder': return <>{tr('Dossier ouvert :', 'Folder opened:')}{' '}<strong>{e.detail}</strong></>
    case 'warn': { const q = quotaNote(e.detail); return <>Avertissement : {q.main ? tr(`plus que ${q.main} min`, `only ${q.main} min left`) : tr('bientôt la limite', 'limit soon')} de {q.exe ? <strong>{q.exe}.exe</strong> : c}{q.note}</> }
    case 'block': { const q = quotaNote(e.detail); return q.exe ? <><strong>{q.exe}.exe</strong> {tr(`bloqué : quota de l’application atteint${q.note}`, `blocked: application quota reached${q.note}`)}</> : <>{tr(`${c} bloqué : limite atteinte${q.note}`, `${c} blocked: limit reached${q.note}`)}</> }
    case 'lock': return <>{tr('Verrouillage de la session (heure du coucher)', 'Session locked (bedtime)')}</>
    case 'agent_off': return <>{tr(`L’agent ne répond plus (PC éteint, réseau coupé ou agent arrêté)${e.detail === 'bed' ? ' — pendant l’heure du coucher' : ''}`, `The agent no longer responds (PC off, network down or agent stopped)${e.detail === 'bed' ? ' — during bedtime' : ''}`)}</>
    case 'agent_on': return <>L’agent est de retour{Number(e.detail) > 0 ? tr(` après ${fmtDuration(Number(e.detail) * 60)} de silence`, ` after ${fmtDuration(Number(e.detail) * 60)} of silence`) : ''}</>
    case 'clock': return <>{tr(`L’horloge du PC est décalée de ${Math.abs(Number(e.detail))} min (${Number(e.detail) > 0 ? 'en avance' : 'en retard'}) : l’heure a peut-être été changée`, `The PC clock is off by ${Math.abs(Number(e.detail))} min (${Number(e.detail) > 0 ? 'ahead' : 'behind'}): the time may have been changed`)}</>
    case 'gate': {
      const [kind, until] = (e.detail ?? '').split('|')
      const at = until ? new Date(Number(until) * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : ''
      if (kind === 'request') return <>{tr('Demande d’accès au PC', 'PC access request')}</>
      if (kind === 'revoked') return <>{tr('Accès au PC retiré', 'PC access revoked')}</>
      return <>Accès au PC accordé jusqu’à {at}{({ code: tr(' (code à usage unique)', '(one-time code)'), totp: ' (authentificateur)', pin: ' (PIN)' } as Record<string, string>)[kind] ?? ''}</>
    }
    case 'break': return <>{tr('Rappel de pause envoyé', 'Break reminder sent')}</>
    case 'newapp': return <>{tr('Nouvelle application :', 'New application:')}{' '}<strong>{e.detail}.exe</strong>{c && <> (classée « {c} »)</>}</>
    case 'newdevice': return <>{tr('Nouvel ordinateur connecté :', 'New computer connected:')}{' '}<strong>{e.detail}</strong></>
    case 'vm': return <>{tr(`L’agent tourne dans une machine virtuelle : ${e.detail}`, `The agent is running in a virtual machine: ${e.detail}`)}</>
    case 'guest': return Number(e.detail) > 0 ? <>Mode invité lancé pour {fmtDuration(Number(e.detail) * 60)}</> : <>{tr('Mode invité arrêté', 'Guest mode stopped')}</>
    case 'netpause': return Number(e.detail) > 0 ? <>Internet coupé pour {fmtDuration(Number(e.detail) * 60)}</> : <>{tr('Internet rétabli', 'Internet restored')}</>
    case 'threshold': {
      const [kind, a, limit] = (e.detail ?? '').split('|')
      return kind === 'streak' ? <>{tr(`Seuil de ${fmtDuration(Number(limit) * 60)} dépassé ${a} jours de suite`, `Threshold of ${fmtDuration(Number(limit) * 60)} exceeded ${a} days in a row`)}</> : <>{tr(`Seuil atteint : ${fmtDuration(Number(a) * 60)} d’écran aujourd’hui (seuil ${fmtDuration(Number(limit) * 60)})`, `Threshold reached: ${fmtDuration(Number(a) * 60)} of screen time today (threshold ${fmtDuration(Number(limit) * 60)})`)}</>
    }
    case 'anomaly': {
      const [kind, a, avg] = (e.detail ?? '').split('|')
      return kind === 'night' ? <>{tr(`Usage de nuit inhabituel (vers ${a} h)`, `Unusual night use (around ${a} h)`)}</> : <>{tr(`Journée inhabituelle : ${fmtDuration(Number(a) * 60)} (la moyenne est de ${fmtDuration(Number(avg) * 60)})`, `Unusual day: ${fmtDuration(Number(a) * 60)} (the average is ${fmtDuration(Number(avg) * 60)})`)}</>
    }
    case 'focus': return <>{tr('Mode concentration :', 'Focus mode:')}{' '}<strong>{e.detail}.exe</strong>{' '}{tr('fermée', 'closed')}</>
    case 'request': return <>{tr(`Demande de +${e.detail} min de ${c}`, `Request for +${e.detail} min of ${c}`)}</>
    case 'granted': return <>{tr(`+${e.detail} min de ${c} accordées`, `+${e.detail} min of ${c} granted`)}</>
    case 'denied': return <>{tr(`Demande de +${e.detail} min de ${c} refusée`, `Request for +${e.detail} min of ${c} denied`)}</>
  }
}


/** Frise 24 h : une barre par heure, nuit grisée, heure courante en plein. `night(minute)` dit si cette minute du jour est de nuit. */
export function HoursChart({ hours, night, nowHour }: { hours: number[]; night: (minute: number) => boolean; nowHour: number }) {
  const max = Math.max(1, ...hours)
  return (
    <>
      <div className="flex h-24 items-end gap-0.5">
        {hours.map((s, h) => (
          <div key={h} className={cn('flex h-full flex-1 flex-col justify-end', night(h * 60 + 30) && 'bg-muted/60')} title={`${String(h).padStart(2, '0')} h : ${fmtDuration(s)}`}>
            <div className={cn('w-full', h === nowHour ? 'bg-brand' : 'bg-brand/60')} style={{ height: `${s > 0 ? Math.max(4, (s / max) * 100) : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-muted-foreground tabular-nums"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>24 h</span></div>
    </>
  )
}

/** Applications triées : barre proportionnelle à la part du total, colorée comme sa catégorie. */
export function AppsList({ apps, secs, limit = 10 }: { apps: { exe: string; category: string; seconds: number }[]; secs: boolean; limit?: number }) {
  const total = Math.max(1, apps.reduce((a, x) => a + x.seconds, 0))
  if (apps.length === 0) return <p className="text-muted-foreground">—</p>
  return (
    <div className="space-y-3">
      {apps.slice(0, limit).map(a => (
        <div key={a.exe + a.category} className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2"><AppIcon exe={a.exe} /><span className="truncate font-medium">{a.exe}</span><CatIcon cat={a.category} className="size-3.5" /></span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{fmtDuration(a.seconds, secs)} · {Math.round((a.seconds / total) * 100)} %</span>
          </div>
          <div className="h-1.5 w-full bg-muted"><div className="h-full" style={{ width: `${(a.seconds / total) * 100}%`, background: CATEGORY_COLOR[a.category] }} /></div>
        </div>
      ))}
    </div>
  )
}

/** Une ligne du journal : heure, icône (celle de l'appli pour un premier plan), texte. */
function EventRow({ e, hhmm }: { e: ActivityEvent; hhmm: (unix: number) => string }) {
  const Icon = EVENT_ICON[e.kind] ?? AppWindow
  const warn = e.kind === 'block' || e.kind === 'lock' || e.kind === 'denied' || e.kind === 'focus' || e.kind === 'agent_off' || e.kind === 'clock' || e.kind === 'anomaly' || e.kind === 'vm' || e.kind === 'newdevice'
  return (
    <li className="flex items-start gap-2 py-2">
      <span className="w-11 shrink-0 tabular-nums text-muted-foreground">{hhmm(e.ts)}</span>
      {e.kind === 'app' && e.detail
        ? <AppIcon exe={e.detail} className="size-4" />
        : <Icon className={cn('mt-0.5 size-3.5 shrink-0', warn ? 'text-hot' : e.kind === 'warn' ? 'text-warn' : 'text-muted-foreground')} aria-hidden />}
      <span>{eventText(e)}</span>
    </li>
  )
}

/**
 * Journal d'activité (plus récent en haut). `grouped` : tranches de date pliables (aujourd'hui, hier, cette semaine,
 * ce mois-ci, plus ancien), dont l'état plié / déplié est mémorisé ; sinon une simple liste à défilement.
 */
export function EventList({ events, hhmm, className = 'max-h-72', grouped }: { events: ActivityEvent[]; hhmm: (unix: number) => string; className?: string; grouped?: boolean }) {
  const groups = useGroupState('events')
  const [pageSize, setPageSize] = useState(20)
  const [page, setPage] = useState(1)
  if (!grouped) {
    return (
      <ul className={cn('divide-y divide-foreground/15 overflow-y-auto border-y border-foreground/15 pr-1', className)}>
        {events.map((e, i) => <EventRow key={`${e.ts}-${i}`} e={e} hhmm={hhmm} />)}
      </ul>
    )
  }
  // Pagination (comme les listes de Nemo) : on pagine les événements, PUIS on les groupe par date à l'intérieur de la page.
  const totalPages = Math.max(1, Math.ceil(events.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const shown = events.slice((safePage - 1) * pageSize, safePage * pageSize)
  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        {groupByDate(shown, e => e.ts).map(g => (
          <CollapsibleGroup key={g.id} label={g.label} count={g.items.length} open={groups.isOpen(g.id, DEFAULT_OPEN[g.id])} onToggle={() => groups.toggle(g.id, DEFAULT_OPEN[g.id])}>
            <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
              {g.items.map((e, i) => <EventRow key={`${e.ts}-${i}`} e={e} hhmm={hhmm} />)}
            </ul>
          </CollapsibleGroup>
        ))}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-muted-foreground">{tr(`${shown.length} sur ${events.length} événement${events.length > 1 ? 's' : ''}`, `${shown.length} of ${events.length} event${events.length > 1 ? 's' : ''}`)}</span>
        {events.length > pageSize && <TablePagination page={safePage} totalPages={totalPages} onPageChange={setPage} />}
        <span className="flex items-center gap-1.5">
          <Label htmlFor="events-page-size" className="mb-0 text-[11px] text-muted-foreground">{tr('Taille', 'Size')}</Label>
          <Select value={String(pageSize)} onValueChange={v => { if (v) { setPageSize(Number(v)); setPage(1) } }}>
            <SelectTrigger size="sm" className="h-7 w-16 text-xs" id="events-page-size" aria-label={tr('Événements par page', 'Events per page')}><SelectValue /></SelectTrigger>
            <SelectContent side="top" alignItemWithTrigger={false} align="end">
              {[10, 20, 50, 100].map(n => <SelectItem key={n} value={String(n)} className="text-xs">{n}</SelectItem>)}
            </SelectContent>
          </Select>
        </span>
      </div>
    </div>
  )
}
