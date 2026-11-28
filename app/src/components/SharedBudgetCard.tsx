import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Layers, RotateCcw } from 'lucide-react'
import { CatIcon, Title, label } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, type SharedBudget } from '@/lib/api'
import { CATEGORIES, fmtDuration } from '@/lib/format'
import { cn } from '@/lib/utils'

const MINUTES = [30, 45, 60, 90, 120, 150, 180, 240, 300, 360]
const fmtMin = (m: number) => (m === 0 ? 'Les mêmes que la semaine' : fmtDuration(m * 60))
type Draft = Pick<SharedBudget, 'enabled' | 'categories' | 'minutes' | 'weekendMinutes'>
const pick = (b: SharedBudget): Draft => ({ enabled: b.enabled, categories: b.categories, minutes: b.minutes || 120, weekendMinutes: b.weekendMinutes })

function MinSelect({ value, options, onChange, aria, disabled }: { value: number; options: number[]; onChange: (v: number) => void; aria: string; disabled?: boolean }) {
  const all = options.includes(value) ? options : [...options, value].sort((a, b) => a - b)
  return (
    <Select value={String(value)} disabled={disabled} onValueChange={v => { if (v !== null) onChange(Number(v)) }}>
      <SelectTrigger className="w-56 text-xs" aria-label={aria}><SelectValue>{fmtMin(value)}</SelectValue></SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>{all.map(m => <SelectItem key={m} value={String(m)} className="text-xs">{fmtMin(m)}</SelectItem>)}</SelectContent>
    </Select>
  )
}

/**
 * Quota partagé : un budget total pour plusieurs catégories (ex. 2 h de loisirs pour jeux + vidéo + réseaux sociaux),
 * que l'enfant répartit comme il veut. S'ajoute aux quotas par catégorie : le plus strict gagne.
 */
export default function SharedBudgetCard({ childId, name }: { childId: number; name: string }) {
  const [saved, setSaved] = useState<SharedBudget | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const apply = (b: SharedBudget) => { setSaved(b); setDraft(pick(b)) }
  useEffect(() => { api.sharedBudget(childId).then(apply).catch(() => undefined) }, [childId])
  if (!saved || !draft) return null

  const dirty = JSON.stringify(draft) !== JSON.stringify(pick(saved))
  const valid = !draft.enabled || (draft.categories.length >= 2 && draft.minutes > 0)
  const toggle = (c: string) => setDraft(d => d && ({ ...d, categories: d.categories.includes(c) ? d.categories.filter(x => x !== c) : [...d.categories, c] }))
  const save = async () => {
    setSaving(true)
    try { apply(await api.setSharedBudget(childId, draft)); toast.success('Quota partagé enregistré') } catch (e) { toast.error((e as Error).message) }
    setSaving(false)
  }
  const pct = saved.enabled && saved.todayMin > 0 ? Math.min(100, Math.round((saved.usedSec / (saved.todayMin * 60)) * 100)) : 0

  return (
    <Card>
      <CardHeader>
        <Title icon={Layers}>Quota partagé · {name}</Title>
        <CardDescription>Un budget total pour plusieurs catégories : {name} le répartit comme il veut. S’ajoute aux quotas par catégorie (le plus strict gagne). Désactivé les jours libres du calendrier.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch checked={draft.enabled} aria-label="Activer le quota partagé" onCheckedChange={enabled => setDraft(d => d && ({ ...d, enabled }))} />
          <span className="font-medium">Activer</span>
        </div>
        <div className={cn('space-y-3', !draft.enabled && 'opacity-50')}>
          <div role="group" aria-label="Catégories partagées" className="flex flex-wrap gap-2">
            {CATEGORIES.map(c => (
              <button key={c} type="button" disabled={!draft.enabled} aria-pressed={draft.categories.includes(c)} onClick={() => toggle(c)}
                className={cn('flex items-center gap-2 border px-2.5 py-1.5 transition-colors disabled:cursor-not-allowed', draft.categories.includes(c) ? 'border-brand bg-brand/10' : 'hover:bg-accent/40')}>
                <CatIcon cat={c} />{label(c)}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex items-center gap-2">Budget par jour<MinSelect aria="Budget par jour" disabled={!draft.enabled} value={draft.minutes} options={MINUTES} onChange={minutes => setDraft(d => d && ({ ...d, minutes }))} /></label>
            <label className="flex items-center gap-2">Week-end<MinSelect aria="Budget du week-end" disabled={!draft.enabled} value={draft.weekendMinutes} options={[0, ...MINUTES]} onChange={weekendMinutes => setDraft(d => d && ({ ...d, weekendMinutes }))} /></label>
          </div>
          {!valid && <p className="text-hot">Choisis au moins deux catégories à partager.</p>}
        </div>
        {saved.enabled && saved.todayMin > 0 && (
          <div className="space-y-1">
            <div className="flex justify-between text-muted-foreground"><span>Aujourd’hui</span><span className="tabular-nums">{fmtDuration(saved.usedSec)} / {fmtDuration(saved.todayMin * 60)}</span></div>
            <div className="h-1.5 w-full bg-muted"><div className="h-full bg-brand" style={{ width: `${pct}%` }} /></div>
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={!dirty || saving} onClick={() => setDraft(pick(saved))}><RotateCcw />Annuler</Button>
          <Button disabled={!dirty || !valid || saving} onClick={save}>{saving ? 'Enregistrement…' : 'Enregistrer'}</Button>
        </div>
      </CardContent>
    </Card>
  )
}
