import { useState } from 'react'
import { toast } from 'sonner'
import { BedDouble, CalendarRange, Fingerprint, Hash, Hourglass, Pencil, Plus, ShieldCheck, Timer } from 'lucide-react'
import ChildAvatar from '@/components/ChildAvatar'
import ChildEditor from '@/components/ChildEditor'
import ParentsCard from '@/components/ParentsCard'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, type Child, type Live } from '@/lib/api'
import { CATEGORY_LABEL, fmtDuration } from '@/lib/format'
import { bedSummary } from '@/lib/schedule'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

const err = (e: unknown) => toast.error((e as Error).message)

/** État en direct, en un mot : suffisamment pour repérer d'un coup d'œil quel enfant est en train d'utiliser son PC. */
function liveBadge(live?: Live) {
  switch (live?.state) {
    case 'counting': return { dot: 'bg-ok', text: tr(`En cours${live.category ? ` · ${CATEGORY_LABEL[live.category] ?? live.category}` : ''}`, `Active${live.category ? ` · ${CATEGORY_LABEL[live.category] ?? live.category}` : ''}`) }
    case 'paused': return { dot: 'bg-warn', text: tr('En pause', 'Paused') }
    case 'offline': return { dot: 'bg-hot', text: tr('Hors-ligne', 'Offline') }
    default: return { dot: 'bg-muted-foreground', text: tr('Aucune mesure', 'No sample') }
  }
}

function Info({ icon: Icon, label, value }: { icon: typeof Timer; label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="flex items-center gap-1.5 text-muted-foreground"><Icon className="size-3.5 shrink-0" aria-hidden />{label}</div>
      <div className="truncate font-semibold tabular-nums">{value}</div>
    </div>
  )
}

/** Carte d'un enfant : portrait, état en direct, chiffres du jour et modes de connexion. « Modifier » ouvre tout le reste. */
function ChildCard({ child, onEdit }: { child: Child; onEdit: () => void }) {
  // Même clé de cache que l'Aperçu : la carte s'affiche tout de suite avec la dernière valeur connue.
  const ov = usePoll(() => api.overview(child.id), 30_000, [child.id], `overview:${child.id}`)
  const auth = usePoll(() => api.childAuth(child.id), 0, [child.id])
  const o = ov.data
  const live = liveBadge(o?.live)
  const today = o ? o.week[o.week.length - 1]?.seconds ?? 0 : null

  // Le temps qu'il reste là où c'est le plus serré, comme sur l'Aperçu.
  const limited = o?.categories.filter(c => c.limitMin > 0 && c.remainingSec !== null) ?? []
  const tight = limited.length ? limited.reduce((a, b) => ((a.remainingSec ?? Infinity) <= (b.remainingSec ?? Infinity) ? a : b)) : null

  return (
    <Card className="gap-4">
      <CardHeader>
        <div className="flex items-center gap-3">
          <ChildAvatar name={child.name} photo={child.photo} />
          <div className="min-w-0 mr-auto">
            <CardTitle className="truncate text-lg">{child.name}</CardTitle>
            <div className="mt-1 flex items-center gap-1.5 text-muted-foreground"><span className={cn('size-2 rounded-full', live.dot)} aria-hidden />{live.text}</div>
          </div>
          <Button variant="outline" size="sm" onClick={onEdit}><Pencil />{tr('Modifier', 'Edit')}</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <Info icon={Timer} label={tr('Aujourd’hui', 'Today')} value={today === null ? '…' : fmtDuration(today)} />
          <Info icon={Hourglass} label={tight ? tr(`Reste · ${CATEGORY_LABEL[tight.category]}`, `Left · ${CATEGORY_LABEL[tight.category]}`) : tr('Reste', 'Left')} value={tight ? fmtDuration(tight.remainingSec ?? 0) : o ? tr('Illimité', 'Unlimited') : '…'} />
          <Info icon={BedDouble} label={tr('Coucher', 'Bedtime')} value={bedSummary(child)} />
        </div>
        {(child.limitsWe || (child.bedWeStart && child.bedWeEnd)) && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <CalendarRange className="size-3.5 shrink-0" aria-hidden />
            <span className="inline-block first-letter:uppercase">{[child.limitsWe && tr('quotas', 'quotas'), child.bedWeStart && child.bedWeEnd && tr('nuits', 'nights')].filter(Boolean).join(tr(' et ', ' and '))} {tr('différents le week-end', 'different on weekends')}</span>
          </div>
        )}
        {/* Modes de connexion configurés : un coup d'œil, le détail est dans « Modifier ». */}
        <div className="flex flex-wrap items-center gap-2 border-t pt-3 text-muted-foreground">
          <span>{tr('Connexion :', 'Sign-in:')}</span>
          <span className="flex items-center gap-1 text-foreground"><Hash className="size-3.5" aria-hidden />{tr('Code', 'Code')}</span>
          <span className={cn('flex items-center gap-1', auth.data?.totp ? 'text-foreground' : 'opacity-50')}><ShieldCheck className="size-3.5" aria-hidden />Authentificateur{auth.data?.totp ? '' : tr(' (non configuré)', '(not set up)')}</span>
          <span className={cn('flex items-center gap-1', auth.data?.passkeys ? 'text-foreground' : 'opacity-50')}><Fingerprint className="size-3.5" aria-hidden />Passkey{auth.data?.passkeys ? ` ×${auth.data.passkeys}` : tr(' (aucun)', ' (none)')}</span>
        </div>
      </CardContent>
    </Card>
  )
}

/** Page « Enfants » : une carte par enfant ; « Modifier » ouvre la fiche complète (comme les comptes de Nemo). */
export default function ChildrenPage({ list, onChange }: { list: Child[]; onChange: () => void }) {
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const editing = list.find(c => c.id === editingId) ?? null

  const add = async () => {
    try { await api.addChild(name.trim()); setName(''); setAdding(false); onChange() } catch (e) { err(e) }
  }
  const openAdd = () => { setName(''); setAdding(true) }

  if (editing) return <ChildEditor child={editing} onBack={() => setEditingId(null)} onChange={onChange} />

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={openAdd}><Plus />{tr('Ajouter', 'Add')}</Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {list.map(c => <ChildCard key={c.id} child={c} onEdit={() => setEditingId(c.id)} />)}
        {list.length === 0 && <p className="text-muted-foreground">{tr('Aucun enfant pour le moment : clique sur « Ajouter ».', 'No child yet: click “Add”.')}</p>}
      </div>

      <ParentsCard />

      {/* Formulaire en fenêtre : la page reste dédiée aux enfants existants. */}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <form onSubmit={e => { e.preventDefault(); if (name.trim()) add() }} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{tr('Ajouter un enfant', 'Add a child')}</DialogTitle>
              <DialogDescription>{tr('Son prénom suffit : l\'appareil se connecte ensuite avec un code.', 'Their first name is enough: the device then signs in with a code.')}</DialogDescription>
            </DialogHeader>
            <Input autoFocus value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder={tr('Prénom', 'First name')} aria-label={tr('Prénom', 'First name')} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>{tr('Annuler', 'Cancel')}</Button>
              <Button type="submit" disabled={!name.trim()}>{tr('Ajouter', 'Add')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
