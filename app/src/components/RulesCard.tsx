import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Bell, Lock, Minimize2, RotateCcw, ShieldCheck, ShieldAlert, VolumeX, X, type LucideIcon } from 'lucide-react'
import { AppIcon, CatIcon, Title, label } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import AppPicker, { normalizeExe } from '@/components/AppPicker'
import { api, type KnownApp, type LimitRule, type RulesBody } from '@/lib/api'
import { CATEGORIES } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Ce qui peut se passer une fois la limite atteinte (mêmes valeurs que store.RuleActions côté serveur). */
export const ACTIONS: { id: LimitRule['action']; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'close', label: 'Fermer l’application', hint: 'un navigateur est seulement réduit', icon: X },
  { id: 'minimize', label: 'Réduire la fenêtre', hint: 'l’enfant peut la rouvrir : à utiliser avec la grâce', icon: Minimize2 },
  { id: 'lock', label: 'Verrouiller la session', hint: 'avec une pause de durée choisie', icon: Lock },
  { id: 'mute', label: 'Couper le son', hint: 'l’application reste ouverte, sans son', icon: VolumeX },
  { id: 'warn', label: 'Prévenir seulement', hint: 'rien n’est fermé', icon: Bell },
]
const GRACE = [0, 1, 2, 5, 10, 15, 30]
const PAUSE = [5, 10, 15, 30, 60, 120]
const WARN_STEPS = [15, 10, 5, 2, 1]

const fmtMin = (m: number) => (m === 0 ? 'Aucun délai' : `${m} min`)
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function ActionSelect({ value, onChange, name }: { value: LimitRule['action']; onChange: (v: LimitRule['action']) => void; name: string }) {
  const cur = ACTIONS.find(a => a.id === value) ?? ACTIONS[0]
  return (
    <Select value={value} onValueChange={v => { if (v) onChange(v as LimitRule['action']) }}>
      <SelectTrigger className="w-full text-xs" aria-label={`Action à la limite : ${name}`}>
        <SelectValue><cur.icon className="size-3.5 text-muted-foreground" aria-hidden />{cur.label}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="min-w-64">
        {ACTIONS.map(a => (
          <SelectItem key={a.id} value={a.id} className="text-xs">
            <a.icon className="size-3.5 text-muted-foreground" aria-hidden /><span className="flex-1">{a.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function MinSelect({ value, options, onChange, ariaLabel, format = fmtMin }: { value: number; options: number[]; onChange: (v: number) => void; ariaLabel: string; format?: (m: number) => string }) {
  return (
    <Select value={String(value)} onValueChange={v => { if (v !== null) onChange(Number(v)) }}>
      <SelectTrigger className="w-full text-xs" aria-label={ariaLabel}><SelectValue>{format(value)}</SelectValue></SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {options.map(m => <SelectItem key={m} value={String(m)} className="text-xs">{format(m)}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

function Field({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return <div className={cn('space-y-1', className)}><div className="text-[11px] text-muted-foreground">{title}</div>{children}</div>
}

/** Règle d'une catégorie : action, délai de grâce, escalade, paliers d'avertissement, pause. */
function RuleRow({ rule, onChange }: { rule: LimitRule; onChange: (update: (r: LimitRule) => LimitRule) => void }) {
  const name = label(rule.category)
  const escalatable = rule.action !== 'warn' && rule.action !== 'minimize'
  // IMPORTANT : chaque changement part de la règle COURANTE (fonction de mise à jour), pas de celle du dernier rendu : deux réglages rapprochés ne s'écrasent pas.
  const toggleStep = (m: number) => onChange(r => ({ ...r, warnAt: r.warnAt.includes(m) ? r.warnAt.filter(x => x !== m) : [...r.warnAt, m].sort((a, b) => b - a) }))
  return (
    <div className="space-y-3 border p-3">
      <div className="flex items-center gap-2 font-medium"><CatIcon cat={rule.category} className="size-5" />{name}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field title="Quand la limite est atteinte"><ActionSelect name={name} value={rule.action} onChange={a => onChange(r => ({ ...r, action: a, pauseMin: a === 'lock' ? r.pauseMin : 0, escalate: a === 'warn' || a === 'minimize' ? false : r.escalate }))} /></Field>
        <Field title="Délai de grâce"><MinSelect ariaLabel={`Délai de grâce : ${name}`} value={rule.graceMin} options={GRACE} onChange={graceMin => onChange(r => ({ ...r, graceMin }))} /></Field>
        {rule.action === 'lock' && (
          <Field title="Durée de la pause"><MinSelect ariaLabel={`Durée de la pause : ${name}`} value={rule.pauseMin} options={[0, ...PAUSE]} format={m => m === 0 ? 'Un simple verrouillage' : `${m} min`} onChange={pauseMin => onChange(r => ({ ...r, pauseMin }))} /></Field>
        )}
        <Field title="Escalade" className="flex items-center justify-between gap-3 sm:col-span-2">
          <span className="text-xs text-foreground">Réduire la fenêtre une minute avant{!escalatable && <span className="text-muted-foreground"> (sans objet ici)</span>}</span>
          <Switch checked={rule.escalate && escalatable} disabled={!escalatable} aria-label={`Escalade : ${name}`} onCheckedChange={escalate => onChange(r => ({ ...r, escalate }))} />
        </Field>
      </div>
      <Field title="Avertir quand il reste…">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Paliers d’avertissement : ${name}`}>
          {WARN_STEPS.map(m => {
            const on = rule.warnAt.includes(m)
            return (
              <button key={m} type="button" aria-pressed={on} onClick={() => toggleStep(m)}
                className={cn('border px-2 py-1 text-xs tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring', on ? 'border-brand bg-brand/15 font-medium' : 'text-muted-foreground hover:bg-accent/60')}>{m} min</button>
            )
          })}
        </div>
      </Field>
    </div>
  )
}

/**
 * Règles « quand la limite est atteinte » d'un enfant, et applications toujours autorisées. Enregistrement propre à cette
 * carte (bouton en haut à droite dès qu'une valeur change). `apps` : applis vues aujourd'hui, proposées pour l'exemption.
 */
export default function RulesCard({ childId, name }: { childId: number; name: string }) {
  const [saved, setSaved] = useState<RulesBody | null>(null)
  const [draft, setDraft] = useState<RulesBody | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [known, setKnown] = useState<KnownApp[]>([])
  const loadKnown = () => { api.knownApps(childId).then(setKnown).catch(() => undefined) }
  useEffect(loadKnown, [childId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true
    setSaved(null); setDraft(null); setError(null)
    api.rules(childId).then(r => { if (alive) { setSaved(r); setDraft(r) } }).catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [childId])

  if (!draft || !saved) return <Card><CardContent className="text-muted-foreground">{error ?? 'Chargement des règles…'}</CardContent></Card>
  const dirty = !sameJson(saved, draft)
  const setRule = (cat: string, update: (r: LimitRule) => LimitRule) => setDraft(d => d && ({ ...d, rules: d.rules.map(x => x.category === cat ? update(x) : x) }))
  // Choisir une application déjà autorisée la retire (la liste la montre cochée) : un seul geste pour ajouter OU retirer.
  const addExempt = (exe: string) => {
    const e = normalizeExe(exe)
    if (e) setDraft(d => d && ({ ...d, exempt: d.exempt.includes(e) ? d.exempt.filter(x => x !== e) : [...d.exempt, e].sort() }))
  }
  const fileOf = (e: string) => known.find(k => k.exe === e)?.file ?? `${e}.exe`

  const save = async () => {
    setSaving(true)
    try { await api.setRules(childId, draft); setSaved(draft); toast.success('Règles enregistrées') } catch (e) { toast.error((e as Error).message) }
    setSaving(false)
  }

  return (
    <>
      <Card>
        <CardHeader>
          <Title icon={ShieldAlert}>Quand la limite est atteinte · {name}</Title>
          <CardDescription>
            Ce que Monitor fait une fois le quota d’une catégorie épuisé. L’enfant est toujours prévenu tout de suite ; il peut demander du temps en plus depuis la fenêtre d’alerte.
            Un temps accordé remet le délai de grâce à zéro.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 lg:grid-cols-2">
          {CATEGORIES.map(c => {
            const r = draft.rules.find(x => x.category === c)
            return r ? <RuleRow key={c} rule={r} onChange={u => setRule(c, u)} /> : null
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <Title icon={ShieldCheck}>Applications toujours autorisées</Title>
          <CardDescription>Jamais fermées, réduites ni coupées, même quand la catégorie est épuisée (outils scolaires, visioconférence…). Leur temps est tout de même compté.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {draft.exempt.length === 0
            ? <p className="text-muted-foreground">Aucune application exemptée.</p>
            : (
              <ul className="flex flex-wrap gap-2">
                {draft.exempt.map(e => (
                  <li key={e} className="flex items-center gap-1.5 border py-1 pr-1 pl-2">
                    <AppIcon exe={e} /><span className="font-mono font-medium">{fileOf(e)}</span>
                    <Button size="icon-xs" variant="ghost" aria-label={`Retirer ${fileOf(e)}`} onClick={() => setDraft(d => d && ({ ...d, exempt: d.exempt.filter(x => x !== e) }))}><X /></Button>
                  </li>
                ))}
              </ul>
            )}
          <AppPicker apps={known} selected={draft.exempt} onOpen={loadKnown} onPick={addExempt} />
        </CardContent>
      </Card>
      {/* Enregistrement : toujours en bas de la page, collé pendant le défilement (grisé tant que rien n'a changé). */}
      <div role="region" aria-label="Enregistrement des règles" className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border bg-card px-4 py-3 shadow-lg">
        <span className="mr-auto text-muted-foreground">{dirty ? 'Modifications non enregistrées' : 'Aucune modification'}</span>
        <Button variant="ghost" disabled={!dirty || saving} onClick={() => setDraft(saved)}><RotateCcw />Annuler</Button>
        <Button disabled={!dirty || saving} onClick={save}>{saving ? 'Enregistrement…' : 'Enregistrer'}</Button>
      </div>
    </>
  )
}
