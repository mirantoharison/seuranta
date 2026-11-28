import { useState } from 'react'
import { Activity, Ban, Inbox, LockKeyhole, LockKeyholeOpen, Moon, Target, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { hhmm } from '@/components/GateCard'
import { Button } from '@/components/ui/button'
import ChildAvatar from '@/components/ChildAvatar'
import { CatIcon, RefreshButton, Title, eventText, label } from '@/components/stats'
import { Card, CardAction, CardContent, CardHeader } from '@/components/ui/card'
import { api, type FamilyChild } from '@/lib/api'
import { CATEGORIES, CATEGORY_LABEL, fmtDuration } from '@/lib/format'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

/** Une couleur par enfant dans la comparaison (les catégories ont déjà les leurs ailleurs). */
const KID_COLORS = ['#e8322a', '#71717a', '#f08ca0', '#b32620', '#3f3f46', '#fda4af']

function stateOf(f: FamilyChild) {
  switch (f.live.state) {
    case 'counting': return { dot: 'bg-ok', text: tr(`En cours${f.live.category ? ` · ${CATEGORY_LABEL[f.live.category] ?? f.live.category}` : ''}`, `Active${f.live.category ? ` · ${CATEGORY_LABEL[f.live.category] ?? f.live.category}` : ''}`) }
    case 'paused': return { dot: 'bg-warn', text: tr('En pause', 'Paused') }
    case 'offline': return { dot: 'bg-hot', text: tr('Hors-ligne', 'Offline') }
    default: return { dot: 'bg-muted-foreground', text: tr('Aucune mesure', 'No sample') }
  }
}

/**
 * Tableau de bord famille : chaque enfant d'un coup d'œil (état, temps du jour, demandes en attente, signaux des 24 h)
 * et leur comparaison par catégorie, aujourd'hui ou sur 7 jours. Cliquer une carte ouvre l'aperçu de l'enfant.
 */
export default function FamilyPage({ refreshMs, onOpen }: { refreshMs: number; onOpen: (childId: number, page: string) => void }) {
  const poll = usePoll(api.family, refreshMs, [], 'family')
  const [range, setRange] = useState<'today' | 'week'>('today')
  const list = poll.data ?? []
  const val = (f: FamilyChild, cat: string) => { const c = f.cats.find(x => x.category === cat); return (range === 'today' ? c?.todaySec : c?.weekSec) ?? 0 }
  const max = Math.max(1, ...list.flatMap(f => CATEGORIES.map(c => val(f, c))))

  if (!poll.data) return <p className="text-muted-foreground">{poll.error ?? tr('Chargement…', 'Loading…')}</p>
  if (list.length === 0) return <p className="text-muted-foreground">{tr('Ajoute un enfant dans la page « Enfants ».', 'Add a child in the “Children” page.')}</p>

  return (
    <div className="space-y-4">
      <div className="flex justify-end"><RefreshButton onClick={poll.reload} /></div>
      <div className="grid gap-4 lg:grid-cols-2">
        {list.map(f => {
          const st = stateOf(f)
          return (
            <Card key={f.child.id}>
              <CardContent className="space-y-3">
                <button type="button" onClick={() => onOpen(f.child.id, 'overview')} className="flex w-full items-center gap-3 text-left">
                  <ChildAvatar name={f.child.name} photo={f.child.photo} className="size-12" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-semibold">{f.child.name}</span>
                    <span className="flex items-center gap-2 text-muted-foreground"><span className={cn('size-2', st.dot)} aria-hidden />{st.text}</span>
                  </span>
                  <span className="text-right">
                    <span className="block text-2xl font-semibold tabular-nums">{fmtDuration(f.todaySec)}</span>
                    <span className="block text-muted-foreground">{tr(`aujourd’hui · ${fmtDuration(f.weekSec)} sur 7 j`, `today · ${fmtDuration(f.weekSec)} over 7 d`)}</span>
                  </span>
                </button>
                <div className="flex flex-wrap gap-2">
                  {f.gate && (f.gate.required
                    ? <Chip icon={LockKeyhole} text={f.gate.pending ? tr('Demande d’accès', 'Access request') : tr('PC verrouillé', 'PC locked')} hot={f.gate.pending} />
                    : <Chip icon={LockKeyholeOpen} text={tr(`Accès jusqu’à ${hhmm(f.gate.until ?? 0)}`, `Access until ${hhmm(f.gate.until ?? 0)}`)} />)}
                  {f.inBedtime && <Chip icon={Moon} text={tr('Heure de dormir', 'Bedtime')} />}
                  {f.focusActive && <Chip icon={Target} text="Concentration" />}
                  {f.pending > 0 && <button type="button" onClick={() => onOpen(f.child.id, 'requests')}><Chip icon={Inbox} text={tr(`${f.pending} demande${f.pending > 1 ? 's' : ''} en attente`, `${f.pending} pending request${f.pending > 1 ? 's' : ''}`)} hot /></button>}
                  {f.blocks24h > 0 && <Chip icon={Ban} text={`${f.blocks24h} blocage${f.blocks24h > 1 ? 's' : ''} (24 h)`} />}
                </div>
                {f.gate?.required && f.gate.pending && (
                  <div className="flex flex-wrap items-center gap-2 border-t pt-2">
                    <span className="mr-auto">{tr(`${f.child.name} demande l’accès à son PC`, `${f.child.name} asks for access to their PC`)}</span>
                    {[30, 60, 120].map(m => (
                      <Button key={m} size="sm" onClick={() => api.approveGate(f.child.id, m).then(() => { toast.success(tr(`Accès accordé pour ${m >= 60 ? `${m / 60} h` : `${m} min`}`, `Access granted for ${m >= 60 ? `${m / 60} h` : `${m} min`}`)); poll.reload() }).catch(e => toast.error((e as Error).message))}>{m >= 60 ? `${m / 60} h` : `${m} min`}</Button>
                    ))}
                  </div>
                )}
                {f.signals.length > 0 && (
                  <ul className="space-y-1 border-t pt-2">
                    {f.signals.slice(0, 3).map((e, i) => (
                      <li key={`${e.ts}-${i}`} className="flex items-start gap-2 text-muted-foreground">
                        {e.kind === 'anomaly' ? <Activity className="mt-0.5 size-3.5 shrink-0 text-hot" aria-hidden /> : <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />}
                        <span>{eventText(e)}{(e.count ?? 1) > 1 && <span className="ml-1.5 text-foreground/70">· {e.count} fois</span>}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>

      <Card>
        <CardHeader>
          <Title icon={Activity}>{tr('Comparaison', 'Comparison')}</Title>
          <CardAction>
            <div role="radiogroup" aria-label={tr('Période', 'Period')} className="flex border">
              {(['today', 'week'] as const).map(r => (
                <button key={r} type="button" role="radio" aria-checked={range === r} onClick={() => setRange(r)}
                  className={cn('px-3 py-1 transition-colors', range === r ? 'bg-brand text-white' : 'hover:bg-accent/40')}>{r === 'today' ? tr('Aujourd’hui', 'Today') : tr('7 jours', '7 days')}</button>
              ))}
            </div>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-4">
          {list.length > 1 && (
            <div className="flex flex-wrap gap-4 text-muted-foreground">
              {list.map((f, i) => <span key={f.child.id} className="flex items-center gap-1.5"><span className="size-2.5" style={{ background: KID_COLORS[i % KID_COLORS.length] }} aria-hidden />{f.child.name}</span>)}
            </div>
          )}
          {CATEGORIES.map(cat => (
            <div key={cat} className="space-y-1.5">
              <div className="flex items-center gap-2 font-medium"><CatIcon cat={cat} />{label(cat)}</div>
              {list.map((f, i) => {
                const n = val(f, cat)
                const limit = range === 'today' ? f.cats.find(x => x.category === cat)?.limitMin ?? 0 : 0
                return (
                  <div key={f.child.id} className="flex items-center gap-3">
                    <span className="w-24 shrink-0 truncate text-muted-foreground">{f.child.name}</span>
                    <span className="h-2 flex-1 bg-muted"><span className="block h-full" style={{ width: `${(n / max) * 100}%`, background: KID_COLORS[i % KID_COLORS.length] }} /></span>
                    <span className="w-28 shrink-0 text-right tabular-nums">{fmtDuration(n)}{limit > 0 && <span className="text-muted-foreground"> / {fmtDuration(limit * 60)}</span>}</span>
                  </div>
                )
              })}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}

function Chip({ icon: Icon, text, hot }: { icon: typeof Ban; text: string; hot?: boolean }) {
  return <span className={cn('flex items-center gap-1.5 border px-2 py-0.5', hot && 'border-hot/50 bg-hot/10 text-hot')}><Icon className="size-3.5" aria-hidden />{text}</span>
}
