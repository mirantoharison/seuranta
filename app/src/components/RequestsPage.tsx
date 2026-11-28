import { useState } from 'react'
import { toast } from 'sonner'
import { Check, Clock, Hourglass, Inbox, Minus, Plus, ThumbsDown, ThumbsUp, X } from 'lucide-react'
import ChildAvatar from '@/components/ChildAvatar'
import ChildPicker from '@/components/ChildPicker'
import CollapsibleGroup, { DEFAULT_OPEN, useGroupState } from '@/components/CollapsibleGroup'
import QuotaContext from '@/components/QuotaContext'
import { CatIcon, Tile, label } from '@/components/stats'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api, type Child, type Request } from '@/lib/api'
import { fmtAgo, fmtDuration, groupByDate, timeAgo } from '@/lib/format'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'

const err = (e: unknown) => toast.error((e as Error).message)

const GRANT_STEP = 15 // pas de l'ajustement de la durée accordée (minutes)
const GRANT_MAX = 240 // doit rester ≤ maxGrantMin côté serveur
const fmtMin = (m: number) => fmtDuration(m * 60)

type View = 'pending' | 'history'

/** Début de la journée locale en secondes Unix : « aujourd'hui » pour les compteurs du résumé. */
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return Math.floor(d.getTime() / 1000) }

/** Pastille de choix exclusif (même rendu que les autres pages). */
function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn('flex items-center gap-2 border px-3 py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        active ? 'border-brand bg-brand/15 font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60')}>
      {children}
    </button>
  )
}

/**
 * Demande en attente : qui, quoi, combien, pourquoi — et de quoi décider (quota réel, projection). Le parent peut
 * accorder la durée demandée, moins ou plus (par pas de 15 min) ; la projection suit le réglage.
 */
function PendingCard({ r, child, onDecided }: { r: Request; child?: Child; onDecided: () => void }) {
  const [grant, setGrant] = useState(r.minutes)
  const [busy, setBusy] = useState(false)
  const changed = grant !== r.minutes

  const decide = async (approve: boolean) => {
    setBusy(true)
    try {
      await api.decide(r.id, approve, approve && changed ? grant : 0)
      toast.success(approve ? `${r.childName} : +${grant} min de ${label(r.category)} accordées` : `Demande de ${r.childName} refusée`)
      onDecided()
    } catch (e) { err(e); setBusy(false) }
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 py-3 md:flex-row md:items-start">
        <ChildAvatar name={r.childName} photo={child?.photo} className="size-10 text-base" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <strong>{r.childName}</strong>
            <span className="text-muted-foreground">demande</span>
            <span className="text-xl font-semibold tabular-nums">+{fmtMin(r.minutes)}</span>
            <span className="flex items-center gap-1.5"><CatIcon cat={r.category} />{label(r.category)}</span>
            <span className="text-muted-foreground" title={timeAgo(r.createdAt)}>· {fmtAgo(Math.max(0, Date.now() / 1000 - r.createdAt))}</span>
          </div>
          {r.note && <blockquote className="border-l-2 border-brand pl-3 italic text-muted-foreground">« {r.note} »</blockquote>}
          {r.quota && <QuotaContext q={r.quota} category={r.category} requestMin={grant} />}
        </div>
        <div className="flex shrink-0 flex-col gap-2 md:items-end">
          <div className="flex items-center gap-2 text-muted-foreground">
            <span>Accorder</span>
            <div className="flex items-center border text-foreground" title="Accorder moins ou plus que demandé">
              <button type="button" aria-label="Accorder moins" disabled={busy || grant <= GRANT_STEP} onClick={() => setGrant(g => Math.max(GRANT_STEP, g - GRANT_STEP))}
                className="flex size-7 items-center justify-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"><Minus className="size-3.5" /></button>
              <span className="min-w-16 px-1 text-center font-semibold tabular-nums" aria-live="polite">{fmtMin(grant)}</span>
              <button type="button" aria-label="Accorder plus" disabled={busy || grant >= GRANT_MAX} onClick={() => setGrant(g => Math.min(GRANT_MAX, g + GRANT_STEP))}
                className="flex size-7 items-center justify-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"><Plus className="size-3.5" /></button>
            </div>
          </div>
          {changed && <button type="button" className="text-[11px] text-brand underline-offset-2 hover:underline" onClick={() => setGrant(r.minutes)}>revenir à {fmtMin(r.minutes)} demandées</button>}
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => decide(true)}><ThumbsUp />Accorder</Button>
            <Button variant="outline" disabled={busy} onClick={() => decide(false)}><ThumbsDown />Refuser</Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

/** Ligne de l'historique : décision, durée accordée (si différente de la demande) et date. */
function HistoryRow({ r, child }: { r: Request; child?: Child }) {
  const approved = r.status === 'approved'
  const Icon = approved ? Check : X
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
      <ChildAvatar name={r.childName} photo={child?.photo} className="size-7 text-xs" />
      <div className="mr-auto min-w-0">
        <div className="flex flex-wrap items-center gap-x-2">
          <strong>{r.childName}</strong>
          <span className="tabular-nums">+{fmtMin(r.minutes)}</span>
          <span className="flex items-center gap-1.5"><CatIcon cat={r.category} className="size-3.5" />{label(r.category)}</span>
        </div>
        {r.note && <div className="truncate text-muted-foreground">« {r.note} »</div>}
      </div>
      <span className="text-muted-foreground" title={timeAgo(r.decidedAt || r.createdAt)}>{timeAgo(r.decidedAt || r.createdAt)}</span>
      <Badge variant={approved ? 'default' : 'destructive'}>
        <Icon aria-hidden />{approved ? `Accordé${r.grantedMin && r.grantedMin !== r.minutes ? ` · +${fmtMin(r.grantedMin)}` : ''}` : 'Refusé'}
      </Badge>
    </li>
  )
}

/**
 * Page Demandes (parent) : un résumé du jour, les demandes en attente à traiter (avec quota réel et projection),
 * puis l'historique. Filtrable par enfant quand il y en a plusieurs.
 */
export default function RequestsPage({ refreshMs, children, onChange }: { refreshMs: number; children: Child[]; onChange: () => void }) {
  const all = usePoll(() => api.requests(''), refreshMs, [], 'requests')
  const [view, setView] = useState<View>('pending')
  const [childId, setChildId] = useState(0) // 0 = tous
  const pendingState = useGroupState('requests-pending')
  const historyState = useGroupState('requests-history')
  const byId = new Map(children.map(c => [c.id, c]))

  const rows = (all.data ?? []).filter(r => !childId || r.childId === childId)
  const pending = rows.filter(r => r.status === 'pending')
  // Historique : trié et groupé selon la date de DÉCISION (celle qu'affiche la ligne), à défaut celle de la demande.
  const decidedAt = (r: Request) => r.decidedAt || r.createdAt
  const history = rows.filter(r => r.status !== 'pending').sort((a, b) => decidedAt(b) - decidedAt(a))
  const pendingGroups = groupByDate(pending, r => r.createdAt)
  const historyGroups = groupByDate(history, decidedAt)

  // Résumé : ce qui a été décidé aujourd'hui.
  const t0 = startOfToday()
  const grantedToday = history.filter(r => r.status === 'approved' && (r.decidedAt ?? 0) >= t0)
  const deniedToday = history.filter(r => r.status === 'denied' && (r.decidedAt ?? 0) >= t0)
  const grantedMinToday = grantedToday.reduce((n, r) => n + (r.grantedMin || r.minutes), 0)

  const decided = () => { all.reload(); onChange() }

  if (!all.data) return <p className="text-muted-foreground">{all.error ?? 'Chargement…'}</p>

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile icon={Inbox} title="En attente" value={String(pending.length)} tone={pending.length > 0 ? 'hot' : undefined} hint={pending.length ? 'à traiter' : 'rien à traiter'} />
        <Tile icon={ThumbsUp} title="Accordées aujourd’hui" value={String(grantedToday.length)} hint={grantedMinToday > 0 ? `+${fmtMin(grantedMinToday)} au total` : undefined} />
        <Tile icon={ThumbsDown} title="Refusées aujourd’hui" value={String(deniedToday.length)} />
        <Tile icon={Hourglass} title="Temps accordé aujourd’hui" value={grantedMinToday > 0 ? `+${fmtMin(grantedMinToday)}` : '—'} hint="s’ajoute au quota du jour" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Affichage" className="flex flex-wrap gap-2">
          <Chip active={view === 'pending'} onClick={() => setView('pending')}><Clock className="size-3.5" aria-hidden />En attente<Badge variant={pending.length ? 'default' : 'secondary'}>{pending.length}</Badge></Chip>
          <Chip active={view === 'history'} onClick={() => setView('history')}><Check className="size-3.5" aria-hidden />Historique<Badge variant="secondary">{history.length}</Badge></Chip>
        </div>
        {children.length > 1 && (
          <div className="ml-auto"><ChildPicker children={children} value={childId} onChange={setChildId} allLabel="Tous les enfants" /></div>
        )}
      </div>

      {view === 'pending' && (pending.length > 0
        ? (
          <div className="space-y-5">
            {pendingGroups.map(g => (
              // À traiter : toutes les tranches s'ouvrent par défaut, et restent montées une fois pliées (durée en cours de réglage conservée).
              <CollapsibleGroup key={g.id} label={g.label} count={g.items.length} keepMounted
                open={pendingState.isOpen(g.id, true)} onToggle={() => pendingState.toggle(g.id, true)}>
                {g.items.map(r => <PendingCard key={r.id} r={r} child={byId.get(r.childId)} onDecided={decided} />)}
              </CollapsibleGroup>
            ))}
          </div>
        )
        : (
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
              <Inbox className="size-8" aria-hidden />
              <p>Aucune demande en attente.</p>
              {history.length > 0 && <Button variant="outline" size="sm" onClick={() => setView('history')}>Voir l’historique</Button>}
            </CardContent>
          </Card>
        ))}

      {view === 'history' && (history.length > 0
        ? (
          <div className="space-y-5">
            {historyGroups.map(g => (
              <CollapsibleGroup key={g.id} label={g.label} count={g.items.length}
                open={historyState.isOpen(g.id, DEFAULT_OPEN[g.id])} onToggle={() => historyState.toggle(g.id, DEFAULT_OPEN[g.id])}>
                <Card><CardContent><ul className="divide-y divide-foreground/15">{g.items.map(r => <HistoryRow key={r.id} r={r} child={byId.get(r.childId)} />)}</ul></CardContent></Card>
              </CollapsibleGroup>
            ))}
          </div>
        )
        : <Card><CardContent className="py-10 text-center text-muted-foreground">Aucune demande traitée pour le moment.</CardContent></Card>)}
    </>
  )
}
