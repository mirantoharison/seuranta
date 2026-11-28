import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Activity, Coffee, RotateCcw } from 'lucide-react'
import { Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, type BreakCfg, type InsightCfg } from '@/lib/api'
import { fmtDuration } from '@/lib/format'
import { cn } from '@/lib/utils'

function NumSelect({ value, options, format, onChange, aria, disabled }: { value: number; options: number[]; format: (n: number) => string; onChange: (n: number) => void; aria: string; disabled?: boolean }) {
  const all = options.includes(value) ? options : [...options, value].sort((a, b) => a - b)
  return (
    <Select value={String(value)} disabled={disabled} onValueChange={v => { if (v !== null) onChange(Number(v)) }}>
      <SelectTrigger className="w-40 text-xs" aria-label={aria}><SelectValue>{format(value)}</SelectValue></SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>{all.map(n => <SelectItem key={n} value={String(n)} className="text-xs">{format(n)}</SelectItem>)}</SelectContent>
    </Select>
  )
}

/** Carte à enregistrement explicite : charge, édite un brouillon, enregistre (même principe que la concentration). */
function useCfg<T>(load: () => Promise<T>, save: (v: T) => Promise<T>, deps: unknown[]) {
  const [saved, setSaved] = useState<T | null>(null)
  const [draft, setDraft] = useState<T | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { load().then(v => { setSaved(v); setDraft(v) }).catch(() => undefined) }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = saved !== null && JSON.stringify(saved) !== JSON.stringify(draft)
  const commit = async (done: string) => {
    if (!draft) return
    setSaving(true)
    try { const v = await save(draft); setSaved(v); setDraft(v); toast.success(done) } catch (e) { toast.error((e as Error).message) }
    setSaving(false)
  }
  return { draft, setDraft, dirty, saving, commit, reset: () => setDraft(saved) }
}

function SaveRow({ dirty, saving, onReset, onSave }: { dirty: boolean; saving: boolean; onReset: () => void; onSave: () => void }) {
  return (
    <div className="flex items-center justify-end gap-2">
      <Button variant="ghost" disabled={!dirty || saving} onClick={onReset}><RotateCcw />Annuler</Button>
      <Button disabled={!dirty || saving} onClick={onSave}>{saving ? 'Enregistrement…' : 'Enregistrer'}</Button>
    </div>
  )
}

/** Rappel de pause : une alerte douce après un temps d'utilisation continue. Rien n'est fermé. */
export function BreakCard({ childId, name }: { childId: number; name: string }) {
  const { draft, setDraft, dirty, saving, commit, reset } = useCfg<BreakCfg>(() => api.breakReminder(childId), v => api.setBreakReminder(childId, v), [childId])
  if (!draft) return null
  return (
    <Card>
      <CardHeader>
        <Title icon={Coffee}>Rappel de pause · {name}</Title>
        <CardDescription>Après un long moment d’utilisation continue, {name} reçoit une alerte douce l’invitant à se lever. Rien n’est fermé ni verrouillé. S’arrêter assez longtemps remet le compteur à zéro.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch checked={draft.enabled} aria-label="Activer le rappel de pause" onCheckedChange={enabled => setDraft(d => d && ({ ...d, enabled }))} />
          <span className="font-medium">Activer</span>
        </div>
        <div className={cn('flex flex-wrap items-center gap-x-6 gap-y-2', !draft.enabled && 'opacity-50')}>
          <label className="flex items-center gap-2">Rappel après<NumSelect aria="Rappel après" disabled={!draft.enabled} value={draft.afterMin} options={[20, 30, 45, 60, 90, 120]} format={n => `${n} min`} onChange={afterMin => setDraft(d => d && ({ ...d, afterMin }))} /></label>
          <label className="flex items-center gap-2">Une pause compte dès<NumSelect aria="Durée de pause" disabled={!draft.enabled} value={draft.breakMin} options={[2, 5, 10, 15]} format={n => `${n} min`} onChange={breakMin => setDraft(d => d && ({ ...d, breakMin }))} /></label>
        </div>
        <SaveRow dirty={dirty} saving={saving} onReset={reset} onSave={() => void commit('Rappel de pause enregistré')} />
      </CardContent>
    </Card>
  )
}

/** Alertes d'usage pour les parents : seuil journalier, série de jours, journée ou nuit inhabituelle (dans le journal). */
export function InsightsCard({ childId, name }: { childId: number; name: string }) {
  const { draft, setDraft, dirty, saving, commit, reset } = useCfg<InsightCfg>(() => api.insights(childId), v => api.setInsights(childId, v), [childId])
  if (!draft) return null
  return (
    <Card>
      <CardHeader>
        <Title icon={Activity}>Alertes d’usage · {name}</Title>
        <CardDescription>Le serveur note dans le journal d’activité (et dans le bilan) quand l’usage sort de l’ordinaire. {name} n’en est pas prévenu et rien n’est bloqué.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch checked={draft.threshold} aria-label="Alerter au seuil journalier" onCheckedChange={threshold => setDraft(d => d && ({ ...d, threshold }))} />
          <span className="font-medium">Seuil journalier</span>
        </div>
        <div className={cn('flex flex-wrap items-center gap-x-6 gap-y-2', !draft.threshold && 'opacity-50')}>
          <label className="flex items-center gap-2">Alerter à partir de<NumSelect aria="Seuil journalier" disabled={!draft.threshold} value={draft.dailyMin} options={[60, 120, 180, 240, 300, 360]} format={n => fmtDuration(n * 60)} onChange={dailyMin => setDraft(d => d && ({ ...d, dailyMin }))} /></label>
          <label className="flex items-center gap-2">Série de jours<NumSelect aria="Série de jours" disabled={!draft.threshold} value={draft.streakDays} options={[0, 2, 3, 5, 7]} format={n => (n === 0 ? 'Pas d’alerte' : `${n} jours de suite`)} onChange={streakDays => setDraft(d => d && ({ ...d, streakDays }))} /></label>
        </div>
        <div className="flex items-center gap-3">
          <Switch checked={draft.anomalies} aria-label="Détecter les anomalies" onCheckedChange={anomalies => setDraft(d => d && ({ ...d, anomalies }))} />
          <span><span className="font-medium">Journées inhabituelles</span> <span className="text-muted-foreground">(au moins deux fois la moyenne des 14 derniers jours, ou usage de nuit alors qu’il n’y en a jamais)</span></span>
        </div>
        <SaveRow dirty={dirty} saving={saving} onReset={reset} onSave={() => void commit('Alertes d’usage enregistrées')} />
      </CardContent>
    </Card>
  )
}
