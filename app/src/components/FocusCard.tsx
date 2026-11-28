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

/** Lundi en premier (comme le reste de l'app) ; `id` = jour de la semaine côté serveur (0 = dimanche). */
const DAYS = [
  { id: 1, short: 'L', name: 'lundi' }, { id: 2, short: 'M', name: 'mardi' }, { id: 3, short: 'M', name: 'mercredi' },
  { id: 4, short: 'J', name: 'jeudi' }, { id: 5, short: 'V', name: 'vendredi' }, { id: 6, short: 'S', name: 'samedi' }, { id: 0, short: 'D', name: 'dimanche' },
]
const QUICK = [30, 60, 90, 120]
const hhmm = (unix: number) => new Date(unix * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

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
    try { apply({ ...(await api.startFocus(childId, minutes)), ...{} }); toast.success(minutes ? `Concentration lancée pour ${fmtMin(minutes)}` : 'Concentration arrêtée') } catch (e) { toast.error((e as Error).message) }
  }
  const save = async () => {
    setSaving(true)
    try { apply(await api.setFocus(childId, draft)); toast.success('Mode concentration enregistré') } catch (e) { toast.error((e as Error).message) }
    setSaving(false)
  }
  const fileOf = (e: string) => known.find(k => k.exe === e)?.file ?? `${e}.exe`
  // Choisir une application déjà en exception la retire : un seul geste pour ajouter OU retirer.
  const toggleException = (exe: string) => setDraft(d => d && ({ ...d, exceptions: d.exceptions.includes(exe) ? d.exceptions.filter(x => x !== exe) : [...d.exceptions, exe].sort() }))
  const toggleDay = (id: number) => setDraft(d => d && ({ ...d, days: d.days.includes(id) ? d.days.filter(x => x !== id) : [...d.days, id].sort() }))

  return (
    <Card>
      <CardHeader>
        <Title icon={Target}>Mode concentration · {name}</Title>
        <CardDescription>
          Pendant la plage, seules les applications scolaires (et celles toujours autorisées) restent utilisables : le reste est fermé, même s’il reste du temps.
          Un temps accordé ne le lève pas.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className={cn('flex flex-wrap items-center gap-3 border p-3', state.active && 'border-brand bg-brand/5')}>
          <Target className={cn('size-5 shrink-0', state.active ? 'text-brand' : 'text-muted-foreground')} aria-hidden />
          <span className="mr-auto">
            {state.active ? <>Concentration en cours jusqu’à <strong>{hhmm(state.endsAt ?? 0)}</strong></> : 'Concentration inactive'}
          </span>
          {state.active
            ? <Button variant="outline" onClick={() => void start(0)}><Square />Arrêter</Button>
            : QUICK.map(m => <Button key={m} variant="outline" onClick={() => void start(m)}><Play />{fmtMin(m)}</Button>)}
        </div>

        <div className="flex items-center gap-3">
          <Switch checked={draft.enabled} aria-label="Planifier la concentration" onCheckedChange={enabled => setDraft(d => d && ({ ...d, enabled }))} />
          <span className="font-medium">Planifier automatiquement</span>
        </div>

        <div className={cn('space-y-3', !draft.enabled && 'opacity-50')}>
          <div role="group" aria-label="Jours" className="flex flex-wrap gap-1.5">
            {DAYS.map(d => (
              <button key={d.id} type="button" disabled={!draft.enabled} aria-pressed={draft.days.includes(d.id)} aria-label={d.name} onClick={() => toggleDay(d.id)}
                className={cn('size-8 border text-xs font-medium transition-colors disabled:cursor-not-allowed', draft.days.includes(d.id) ? 'border-brand bg-brand text-white' : 'hover:bg-accent/40')}>{d.short}</button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">De
              <Input type="time" value={draft.start} disabled={!draft.enabled} aria-invalid={!TIME_RE.test(draft.start)} onChange={e => setDraft(d => d && ({ ...d, start: e.target.value }))}
                className="w-28 tabular-nums" />
            </label>
            <label className="flex items-center gap-2">à
              <Input type="time" value={draft.end} disabled={!draft.enabled} aria-invalid={!TIME_RE.test(draft.end)} onChange={e => setDraft(d => d && ({ ...d, end: e.target.value }))}
                className="w-28 tabular-nums" />
            </label>
            {draft.start >= draft.end && <span className="text-hot">La fin doit être après le début.</span>}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Switch checked={draft.allowWeb} aria-label="Autoriser le Web" onCheckedChange={allowWeb => setDraft(d => d && ({ ...d, allowWeb }))} />
          <span>Autoriser aussi le Web <span className="text-muted-foreground">(les sites scolaires connus le sont toujours)</span></span>
        </div>

        <div className="space-y-2">
          <p className="font-medium">Applications autorisées malgré la concentration</p>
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
          <AppPicker apps={known} selected={draft.exceptions} onOpen={loadKnown} onPick={toggleException} checkedLabel="déjà en exception" />
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={!dirty || saving} onClick={() => setDraft(pick(state))}><RotateCcw />Annuler</Button>
          <Button disabled={!dirty || !valid || saving} onClick={save}>{saving ? 'Enregistrement…' : 'Enregistrer'}</Button>
        </div>
      </CardContent>
    </Card>
  )
}
