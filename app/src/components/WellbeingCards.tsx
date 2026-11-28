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
import { tr } from '@/lib/i18n'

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
      <Button variant="ghost" disabled={!dirty || saving} onClick={onReset}><RotateCcw />{tr('Annuler', 'Cancel')}</Button>
      <Button disabled={!dirty || saving} onClick={onSave}>{saving ? 'Enregistrement…' : tr('Enregistrer', 'Save')}</Button>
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
        <Title icon={Coffee}>{tr(`Rappel de pause · ${name}`, `Break reminder · ${name}`)}</Title>
        <CardDescription>{tr(`Après un long moment d’utilisation continue, ${name} reçoit une alerte douce l’invitant à se lever. Rien n’est fermé ni verrouillé. S’arrêter assez longtemps remet le compteur à zéro.`, `After a long stretch of continuous use, ${name} gets a gentle alert inviting them to get up. Nothing is closed or locked. Stopping long enough resets the counter to zero.`)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch checked={draft.enabled} aria-label={tr('Activer le rappel de pause', 'Turn on the break reminder')} onCheckedChange={enabled => setDraft(d => d && ({ ...d, enabled }))} />
          <span className="font-medium">{tr('Activer', 'Turn on')}</span>
        </div>
        <div className={cn('flex flex-wrap items-center gap-x-6 gap-y-2', !draft.enabled && 'opacity-50')}>
          <label className="flex items-center gap-2">{tr('Rappel après', 'Remind after')}<NumSelect aria={tr('Rappel après', 'Remind after')} disabled={!draft.enabled} value={draft.afterMin} options={[20, 30, 45, 60, 90, 120]} format={n => `${n} min`} onChange={afterMin => setDraft(d => d && ({ ...d, afterMin }))} /></label>
          <label className="flex items-center gap-2">{tr('Une pause compte dès', 'A break counts from')}<NumSelect aria={tr('Durée de pause', 'Pause length')} disabled={!draft.enabled} value={draft.breakMin} options={[2, 5, 10, 15]} format={n => `${n} min`} onChange={breakMin => setDraft(d => d && ({ ...d, breakMin }))} /></label>
        </div>
        <SaveRow dirty={dirty} saving={saving} onReset={reset} onSave={() => void commit(tr('Rappel de pause enregistré', 'Break reminder saved'))} />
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
        <Title icon={Activity}>{tr(`Alertes d’usage · ${name}`, `Usage alerts · ${name}`)}</Title>
        <CardDescription>{tr(`Le serveur note dans le journal d’activité (et dans le bilan) quand l’usage sort de l’ordinaire. ${name} n’en est pas prévenu et rien n’est bloqué.`, `The server records in the activity log (and in the summary) when usage goes beyond the ordinary. ${name} is not told and nothing is blocked.`)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch checked={draft.threshold} aria-label={tr('Alerter au seuil journalier', 'Alert at the daily threshold')} onCheckedChange={threshold => setDraft(d => d && ({ ...d, threshold }))} />
          <span className="font-medium">{tr('Seuil journalier', 'Daily threshold')}</span>
        </div>
        <div className={cn('flex flex-wrap items-center gap-x-6 gap-y-2', !draft.threshold && 'opacity-50')}>
          <label className="flex items-center gap-2">{tr('Alerter à partir de', 'Alert from')}<NumSelect aria={tr('Seuil journalier', 'Daily threshold')} disabled={!draft.threshold} value={draft.dailyMin} options={[60, 120, 180, 240, 300, 360]} format={n => fmtDuration(n * 60)} onChange={dailyMin => setDraft(d => d && ({ ...d, dailyMin }))} /></label>
          <label className="flex items-center gap-2">{tr('Série de jours', 'Streak of days')}<NumSelect aria={tr('Série de jours', 'Streak of days')} disabled={!draft.threshold} value={draft.streakDays} options={[0, 2, 3, 5, 7]} format={n => (n === 0 ? tr('Pas d’alerte', 'No alert') : tr(`${n} jours de suite`, `${n} days in a row`))} onChange={streakDays => setDraft(d => d && ({ ...d, streakDays }))} /></label>
        </div>
        <div className="flex items-center gap-3">
          <Switch checked={draft.anomalies} aria-label={tr('Détecter les anomalies', 'Detect anomalies')} onCheckedChange={anomalies => setDraft(d => d && ({ ...d, anomalies }))} />
          <span><span className="font-medium">{tr('Journées inhabituelles', 'Unusual days')}</span> <span className="text-muted-foreground">{tr('(au moins deux fois la moyenne des 14 derniers jours, ou usage de nuit alors qu’il n’y en a jamais)', '(at least twice the average of the last 14 days, or night use when there never is any)')}</span></span>
        </div>
        <SaveRow dirty={dirty} saving={saving} onReset={reset} onSave={() => void commit(tr('Alertes d’usage enregistrées', 'Usage alerts saved'))} />
      </CardContent>
    </Card>
  )
}
