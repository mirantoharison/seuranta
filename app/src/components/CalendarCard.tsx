import { useState } from 'react'
import { toast } from 'sonner'
import { CalendarDays, CalendarPlus, PartyPopper, Trash2, Users, type LucideIcon } from 'lucide-react'
import ChildAvatar from '@/components/ChildAvatar'
import { Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, type Child, type DayException } from '@/lib/api'
import { usePoll } from '@/lib/usePoll'

export const KIND_LABEL: Record<DayException['kind'], string> = { weekend: 'Comme un week-end', free: 'Jour libre (aucune limite)' }
const KIND_ICON: Record<DayException['kind'], LucideIcon> = { weekend: CalendarDays, free: PartyPopper }
const fmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
const at = (d: string) => fmt.format(new Date(`${d}T12:00:00`))
const todayIso = () => new Date().toLocaleDateString('sv-SE') // AAAA-MM-JJ en heure locale

export const rangeText = (e: Pick<DayException, 'from' | 'to'>) => (e.from === e.to ? at(e.from) : `${at(e.from)} → ${at(e.to)}`)

/**
 * Calendrier d'exceptions : un jour férié, une sortie, des vacances. Pendant la plage, le jour compte comme un week-end
 * (quotas et coucher de week-end) ou comme un jour libre (ni quota ni coucher) — sans toucher aux réglages habituels.
 * IMPORTANT : un jour libre supprime aussi le coucher de CE jour, le matin compris.
 */
export default function CalendarCard({ children, defaultChild }: { children: Child[]; defaultChild?: number }) {
  const list = usePoll(() => api.exceptions(), 0, [], 'exceptions')
  const [adding, setAdding] = useState(false)
  const [scope, setScope] = useState(0)
  const [kind, setKind] = useState<DayException['kind']>('weekend')
  const [from, setFrom] = useState(todayIso())
  const [to, setTo] = useState(todayIso())
  const [label, setLabel] = useState('')

  const today = todayIso()
  const upcoming = (list.data ?? []).filter(e => e.to >= today)
  const nameOf = (id: number) => (id === 0 ? 'Tous les enfants' : children.find(c => c.id === id)?.name ?? '?')

  // Même présentation dans le bouton et dans la liste : avatar de l'enfant (ou icône « tous »), icône d'effet.
  const scopeLine = (id: number) => {
    const c = children.find(x => x.id === id)
    return c
      ? <><ChildAvatar name={c.name} photo={c.photo} className="size-5 border-0 text-[10px]" /><span className="truncate">{c.name}</span></>
      : <><Users className="size-5 text-muted-foreground" aria-hidden /><span className="truncate">Tous les enfants</span></>
  }
  const kindLine = (k: DayException['kind']) => {
    const Icon = KIND_ICON[k]
    return <><Icon className="text-muted-foreground" aria-hidden /><span className="truncate">{KIND_LABEL[k]}</span></>
  }

  const open = () => { setScope(defaultChild ?? 0); setKind('weekend'); setFrom(today); setTo(today); setLabel(''); setAdding(true) }
  const add = async () => {
    try { await api.addException({ childId: scope, from, to, kind, label: label.trim() }); setAdding(false); list.reload() } catch (e) { toast.error((e as Error).message) }
  }
  const remove = async (id: number) => { try { await api.deleteException(id); list.reload() } catch (e) { toast.error((e as Error).message) } }

  return (
    <Card>
      <CardHeader>
        <Title icon={CalendarPlus}>Calendrier d’exceptions</Title>
        <CardDescription>Un jour férié, une sortie, les vacances : ces jours-là, les quotas et le coucher changent sans toucher à tes réglages habituels.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {upcoming.length > 0 && (
          <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
            {upcoming.map(e => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-48 font-medium">{rangeText(e)}</span>
                <span className="flex-1 text-muted-foreground">{e.label && <>{e.label} · </>}{KIND_LABEL[e.kind]} · {nameOf(e.childId)}</span>
                <Button variant="ghost" size="icon-sm" aria-label="Supprimer l’exception" onClick={() => void remove(e.id)}><Trash2 /></Button>
              </li>
            ))}
          </ul>
        )}
        {upcoming.length === 0 && <p className="text-muted-foreground">Aucune exception à venir.</p>}
        <Button variant="outline" onClick={open}><CalendarPlus />Ajouter une exception</Button>
      </CardContent>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <form onSubmit={e => { e.preventDefault(); if (from && to && to >= from) void add() }} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Ajouter une exception</DialogTitle>
              <DialogDescription>Du premier au dernier jour inclus (60 jours au plus).</DialogDescription>
            </DialogHeader>
            <Input value={label} maxLength={60} onChange={e => setLabel(e.target.value)} placeholder="Nom (facultatif) : vacances, anniversaire…" aria-label="Nom" />
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">Du<Input type="date" value={from} min={today} onChange={e => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value) }} className="w-36" /></label>
              <label className="flex items-center gap-2">au<Input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} className="w-36" /></label>
            </div>
            <Select value={String(scope)} onValueChange={v => { if (v !== null) setScope(Number(v)) }}>
              <SelectTrigger aria-label="Pour qui" className="w-full pl-1.5"><SelectValue>{scopeLine(scope)}</SelectValue></SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectItem value="0">{scopeLine(0)}</SelectItem>
                {children.map(c => <SelectItem key={c.id} value={String(c.id)}>{scopeLine(c.id)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={kind} onValueChange={v => { if (v) setKind(v as DayException['kind']) }}>
              <SelectTrigger aria-label="Effet" className="w-full"><SelectValue>{kindLine(kind)}</SelectValue></SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {(Object.keys(KIND_LABEL) as DayException['kind'][]).map(k => <SelectItem key={k} value={k}>{kindLine(k)}</SelectItem>)}
              </SelectContent>
            </Select>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>Annuler</Button>
              <Button type="submit" disabled={!from || !to || to < from}>Ajouter</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
