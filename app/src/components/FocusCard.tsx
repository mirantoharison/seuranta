import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Play, RotateCcw, Square, Target, X } from 'lucide-react'
import AppPicker from '@/components/AppPicker'
import { AppIcon, Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { api, type FocusState, type KnownApp } from '@/lib/api'
import { fmtMin } from '@/lib/format'
import { TIME_RE } from '@/lib/schedule'
import { cn } from '@/lib/utils'
import { tr, locale, lazy } from '@/lib/i18n'

/** Lundi en premier (comme le reste de l'app) ; `id` = jour de la semaine côté serveur (0 = dimanche). */
const DAYS = lazy(() => [
  { id: 1, short: tr('L', 'M'), name: tr('lundi', 'Monday') }, { id: 2, short: tr('M', 'T'), name: tr('mardi', 'Tuesday') }, { id: 3, short: tr('M', 'W'), name: tr('mercredi', 'Wednesday') },
  { id: 4, short: tr('J', 'T'), name: tr('jeudi', 'Thursday') }, { id: 5, short: tr('V', 'F'), name: tr('vendredi', 'Friday') }, { id: 6, short: tr('S', 'S'), name: tr('samedi', 'Saturday') }, { id: 0, short: tr('D', 'S'), name: tr('dimanche', 'Sunday') },
])
const QUICK = [30, 60, 90, 120]
const hhmm = (unix: number) => new Date(unix * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })

type Schedule = Pick<FocusState, 'enabled' | 'days' | 'start' | 'end' | 'allowWeb' | 'exceptions'>
const pick = (f: FocusState): Schedule => ({ enabled: f.enabled, days: f.days, start: f.start, end: f.end, allowWeb: f.allowWeb, exceptions: f.exceptions ?? [] })
const same = (a: Schedule, b: Schedule) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Mode concentration : pendant une plage (planifiée, ou lancée à la main), seules les applications scolaires et celles
 * toujours autorisées restent utilisables. L'enfant voit la même chose sur son écran (transparence).
 */
export default function FocusCard({ childId, name }: { childId: number; name: string }) {
  const [state, setState] = useState<FocusState | null>(null)
  const [draft, setDraft] = useState<Schedule | null>(null)
  const [saving, setSaving] = useState(false)
  const [known, setKnown] = useState<KnownApp[]>([])
  const loadKnown = () => { api.knownApps(childId).then(setKnown).catch(() => undefined) }
  useEffect(loadKnown, [childId]) // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (f: FocusState) => { setState(f); setDraft(pick(f)) }
  useEffect(() => { api.focus(childId).then(apply).catch(() => undefined) }, [childId])
  // L'état « actif » change avec l'heure : relu régulièrement (la page masquée ne coûte presque rien).
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) api.focus(childId).then(f => setState(s => (s ? { ...s, active: f.active, endsAt: f.endsAt, until: f.until } : f))).catch(() => undefined) }, 30_000)
    return () => clearInterval(t)
  }, [childId])

  if (!state || !draft) return null
  const dirty = !same(draft, pick(state))
  const valid = TIME_RE.test(draft.start) && TIME_RE.test(draft.end) && draft.start < draft.end && (!draft.enabled || draft.days.length > 0)

  const start = async (minutes: number) => {
    try { apply({ ...(await api.startFocus(childId, minutes)), ...{} }); toast.success(minutes ? tr(`Concentration lancée pour ${fmtMin(minutes)}`, `Focus started for ${fmtMin(minutes)}`) : tr('Concentration arrêtée', 'Focus stopped')) } catch (e) { toast.error((e as Error).message) }
  }
  const save = async () => {
    setSaving(true)
    try { apply(await api.setFocus(childId, draft)); toast.success(tr('Mode concentration enregistré', 'Focus mode saved')) } catch (e) { toast.error((e as Error).message) }
    setSaving(false)
  }
  const fileOf = (e: string) => known.find(k => k.exe === e)?.file ?? `${e}.exe`
  // Choisir une application déjà en exception la retire : un seul geste pour ajouter OU retirer.
  const toggleException = (exe: string) => setDraft(d => d && ({ ...d, exceptions: d.exceptions.includes(exe) ? d.exceptions.filter(x => x !== exe) : [...d.exceptions, exe].sort() }))
  const toggleDay = (id: number) => setDraft(d => d && ({ ...d, days: d.days.includes(id) ? d.days.filter(x => x !== id) : [...d.days, id].sort() }))

  return (
    <Card>
      <CardHeader>
        <Title icon={Target}>{tr(`Mode concentration · ${name}`, `Focus mode · ${name}`)}</Title>
        <CardDescription>{tr('Pendant la plage, seules les applications scolaires (et celles toujours autorisées) restent utilisables : le reste est fermé, même s’il reste du temps. Un temps accordé ne le lève pas.', 'During the time range, only school applications (and always-allowed ones) stay usable: everything else is closed, even if time remains. Granted time does not lift it.')}{' '}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className={cn('flex flex-wrap items-center gap-3 border p-3', state.active && 'border-brand bg-brand/5')}>
          <Target className={cn('size-5 shrink-0', state.active ? 'text-brand' : 'text-muted-foreground')} aria-hidden />
          <span className="mr-auto">
            {state.active ? <>{tr('Concentration en cours jusqu’à', 'Focus running until')}{' '}<strong>{hhmm(state.endsAt ?? 0)}</strong></> : tr('Concentration inactive', 'Focus inactive')}
          </span>
          {state.active
            ? <Button variant="outline" onClick={() => void start(0)}><Square />{tr('Arrêter', 'Stop')}</Button>
            : QUICK.map(m => <Button key={m} variant="outline" onClick={() => void start(m)}><Play />{fmtMin(m)}</Button>)}
        </div>

        <div className="flex items-center gap-3">
          <Switch checked={draft.enabled} aria-label={tr('Planifier la concentration', 'Schedule focus')} onCheckedChange={enabled => setDraft(d => d && ({ ...d, enabled }))} />
          <span className="font-medium">{tr('Planifier automatiquement', 'Schedule automatically')}</span>
        </div>

        <div className={cn('space-y-3', !draft.enabled && 'opacity-50')}>
          <div role="group" aria-label={tr('Jours', 'Days')} className="flex flex-wrap gap-1.5">
            {DAYS.map(d => (
              <button key={d.id} type="button" disabled={!draft.enabled} aria-pressed={draft.days.includes(d.id)} aria-label={d.name} onClick={() => toggleDay(d.id)}
                className={cn('size-8 border text-xs font-medium transition-colors disabled:cursor-not-allowed', draft.days.includes(d.id) ? 'border-brand bg-brand text-white' : 'hover:bg-accent/40')}>{d.short}</button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">{tr('De', 'From')}{' '}<Input type="time" value={draft.start} disabled={!draft.enabled} aria-invalid={!TIME_RE.test(draft.start)} onChange={e => setDraft(d => d && ({ ...d, start: e.target.value }))}
                className="w-28 tabular-nums" />
            </label>
            <label className="flex items-center gap-2">{tr('à', 'to')}
              <Input type="time" value={draft.end} disabled={!draft.enabled} aria-invalid={!TIME_RE.test(draft.end)} onChange={e => setDraft(d => d && ({ ...d, end: e.target.value }))}
                className="w-28 tabular-nums" />
            </label>
            {draft.start >= draft.end && <span className="text-hot">{tr('La fin doit être après le début.', 'The end must be after the start.')}</span>}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Switch checked={draft.allowWeb} aria-label={tr('Autoriser le Web', 'Allow the Web')} onCheckedChange={allowWeb => setDraft(d => d && ({ ...d, allowWeb }))} />
          <span>{tr('Autoriser aussi le Web', 'Also allow the Web')}{' '}<span className="text-muted-foreground">{tr('(les sites scolaires connus le sont toujours)', '(known school sites always are)')}</span></span>
        </div>

        <div className="space-y-2">
          <p className="font-medium">{tr('Applications autorisées malgré la concentration', 'Applications allowed despite focus')}</p>
          {draft.exceptions.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {draft.exceptions.map(e => (
                <li key={e} className="flex items-center gap-1.5 border py-0.5 pr-0.5 pl-2">
                  <AppIcon exe={e} /><span className="font-mono">{fileOf(e)}</span>
                  <Button variant="ghost" size="icon-sm" aria-label={`Retirer ${fileOf(e)}`} onClick={() => toggleException(e)}><X /></Button>
                </li>
              ))}
            </ul>
          )}
          <AppPicker apps={known} selected={draft.exceptions} onOpen={loadKnown} onPick={toggleException} checkedLabel={tr('déjà en exception', 'already an exception')} />
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={!dirty || saving} onClick={() => setDraft(pick(state))}><RotateCcw />{tr('Annuler', 'Cancel')}</Button>
          <Button disabled={!dirty || !valid || saving} onClick={save}>{saving ? 'Enregistrement…' : tr('Enregistrer', 'Save')}</Button>
        </div>
      </CardContent>
    </Card>
  )
}
