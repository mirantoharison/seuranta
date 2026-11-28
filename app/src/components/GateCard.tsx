import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Fingerprint, Hand, Hash, KeyRound, LockKeyhole, LockKeyholeOpen, Plus, RotateCcw, ShieldOff, Smartphone, Ticket, Trash2, type LucideIcon } from 'lucide-react'
import { Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { api, type GateCfg, type GateView } from '@/lib/api'
import { fmtMin } from '@/lib/format'
import { TIME_RE } from '@/lib/schedule'
import { cn } from '@/lib/utils'

const DAYS = [
  { id: 1, short: 'L', name: 'lundi' }, { id: 2, short: 'M', name: 'mardi' }, { id: 3, short: 'M', name: 'mercredi' },
  { id: 4, short: 'J', name: 'jeudi' }, { id: 5, short: 'V', name: 'vendredi' }, { id: 6, short: 'S', name: 'samedi' }, { id: 0, short: 'D', name: 'dimanche' },
]
const DURATIONS = [30, 60, 90, 120, 180, 240, 360]
export const hhmm = (unix: number) => new Date(unix * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
const pick = (v: GateView): GateCfg => ({ enabled: v.enabled, defaultMin: v.defaultMin, auto: v.auto, allowRequest: v.allowRequest, allowCode: v.allowCode, allowTotp: v.allowTotp, allowPin: v.allowPin, allowPasskey: v.allowPasskey, selfMin: v.selfMin })

function DurSelect({ value, onChange, aria }: { value: number; onChange: (n: number) => void; aria: string }) {
  const all = DURATIONS.includes(value) ? DURATIONS : [...DURATIONS, value].sort((a, b) => a - b)
  return (
    <Select value={String(value)} onValueChange={v => { if (v !== null) onChange(Number(v)) }}>
      <SelectTrigger className="w-32 text-xs" aria-label={aria}><SelectValue>{fmtMin(value)}</SelectValue></SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>{all.map(n => <SelectItem key={n} value={String(n)} className="text-xs">{fmtMin(n)}</SelectItem>)}</SelectContent>
    </Select>
  )
}

/**
 * Écran d'accès : quand il est activé, le PC de l'enfant reste bloqué (écran plein écran posé par l'agent) tant que
 * l'accès n'est pas validé — par le parent (demande acceptée), par un code à usage unique, ou par une plage automatique.
 */
export default function GateCard({ childId, name }: { childId: number; name: string }) {
  const [view, setView] = useState<GateView | null>(null)
  const [draft, setDraft] = useState<GateCfg | null>(null)
  const [saving, setSaving] = useState(false)
  const [dur, setDur] = useState(60)
  const [pin, setPin] = useState('')
  const [code, setCode] = useState<{ code: string; expiresAt: number; minutes: number } | null>(null)
  const apply = (v: GateView, resetDraft = true) => { setView(v); if (resetDraft) setDraft(pick(v)) }
  useEffect(() => { api.gate(childId).then(v => { apply(v); setDur(v.defaultMin) }).catch(() => undefined); setCode(null) }, [childId])
  // L'état (verrouillé, demande en attente, accès valide) bouge sans action ici : relu toutes les 5 s.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) api.gate(childId).then(v => apply(v, false)).catch(() => undefined) }, 5_000)
    return () => clearInterval(t)
  }, [childId])
  if (!view || !draft) return null

  const dirty = JSON.stringify(draft) !== JSON.stringify(pick(view))
  const hasMethod = draft.allowRequest || draft.allowCode || draft.allowTotp || draft.allowPin || draft.allowPasskey
  const valid = (!draft.enabled || hasMethod) && draft.auto.every(w => TIME_RE.test(w.start) && TIME_RE.test(w.end) && w.start < w.end && w.days.length > 0)
  const run = async (fn: () => Promise<void>, ok: string) => { try { await fn(); toast.success(ok) } catch (e) { toast.error((e as Error).message) } }
  const approve = (m: number) => run(async () => { apply(await api.approveGate(childId, m), false) }, m ? `Accès accordé pour ${fmtMin(m)}` : 'Accès retiré')
  const save = async () => { setSaving(true); await run(async () => { apply(await api.setGate(childId, draft)) }, 'Écran d’accès enregistré'); setSaving(false) }
  const savePin = (pin: string) => run(async () => { apply(await api.setGatePin(childId, pin), false); setPin('') }, pin ? 'PIN enregistré' : 'PIN retiré')
  const makeCode = () => run(async () => { setCode(await api.gateCode(childId, dur)) }, 'Code créé')
  const setWin = (i: number, patch: Partial<GateCfg['auto'][number]>) => setDraft(d => d && ({ ...d, auto: d.auto.map((w, j) => (j === i ? { ...w, ...patch } : w)) }))

  const st = view.status
  const state = !view.enabled ? null : st.required
    ? { icon: LockKeyhole, text: st.pending ? `${name} demande l’accès` : 'PC verrouillé : en attente de validation', tone: st.pending ? 'border-hot/50 bg-hot/10' : 'border-warn/50 bg-warn/10' }
    : { icon: LockKeyholeOpen, text: `Accès validé jusqu’à ${hhmm(st.until ?? 0)}${st.auto ? ' (plage automatique)' : ''}`, tone: 'border-ok/50 bg-ok/10' }

  const nbMethods = [draft.allowTotp, draft.allowPin, draft.allowPasskey, draft.allowRequest, draft.allowCode].filter(Boolean).length
  const setCfg = (patch: Partial<GateCfg>) => setDraft(d => d && ({ ...d, ...patch }))

  return (
    <div className="space-y-4">
      {/* 1. État + interrupteur général : ce que le parent veut savoir en premier. */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <Title icon={LockKeyhole}>Écran d’accès · {name}</Title>
            <label className="flex items-center gap-2 font-medium">
              {draft.enabled ? 'Activé' : 'Désactivé'}
              <Switch checked={draft.enabled} aria-label="Activer l’écran d’accès" onCheckedChange={enabled => setCfg({ enabled })} />
            </label>
          </div>
          <CardDescription>
            Quand il est activé, le PC de {name} reste bloqué par un écran plein écran tant que l’accès n’est pas validé. Le blocage est décidé par le serveur.
          </CardDescription>
        </CardHeader>
        {state && (
          <CardContent>
            <div className={cn('flex flex-wrap items-center gap-3 border p-3', state.tone)}>
              <state.icon className="size-5 shrink-0" aria-hidden />
              <span className="mr-auto font-medium">{state.text}</span>
              {st.required ? (
                <>
                  <DurSelect aria="Durée de l’accès" value={dur} onChange={setDur} />
                  <Button onClick={() => void approve(dur)}><LockKeyholeOpen />Accepter</Button>
                </>
              ) : (
                <Button variant="outline" onClick={() => void approve(0)}><ShieldOff />Retirer l’accès</Button>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      {/* 2. Outils du parent : codes à donner à l'enfant. */}
      <Card>
        <CardHeader>
          <Title icon={KeyRound}>Codes du parent</Title>
          <CardDescription>À communiquer à {name} pour lui ouvrir l’accès sans passer par ses propres codes.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {view.allowCode ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <span>Code à usage unique pour</span>
                <DurSelect aria="Durée du code" value={dur} onChange={setDur} />
                <Button variant="outline" onClick={() => void makeCode()}>Créer un code</Button>
              </div>
              {code && (
                <div className="flex flex-wrap items-center gap-3 border p-3">
                  <span className="text-3xl font-semibold tracking-[0.3em] tabular-nums">{code.code}</span>
                  <span className="mr-auto text-muted-foreground">valable jusqu’à {hhmm(code.expiresAt)} · {fmtMin(code.minutes)} d’accès · une seule utilisation</span>
                  <Button variant="ghost" size="icon-sm" aria-label="Copier le code" onClick={() => void navigator.clipboard?.writeText(code.code).then(() => toast.success('Code copié'))}><Copy /></Button>
                </div>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground">Les codes à usage unique sont désactivés : active-les dans « Façons de valider » puis enregistre.</p>
          )}
          <div className="border-t pt-3 text-muted-foreground">
            Code de secours du jour : <strong className="tracking-widest text-foreground tabular-nums">{view.backupCode}</strong>
            <p>Marche aussi sans réseau (le PC le calcule lui-même) et ouvre {fmtMin(120)} sur ce PC. À donner seulement si le serveur est injoignable.</p>
          </div>
        </CardContent>
      </Card>

      {/* 3. Façons de valider, regroupées selon qui agit. */}
      <Card>
        <CardHeader>
          <Title icon={ShieldOff}>Façons de valider l’accès</Title>
          <CardDescription>
            {nbMethods} méthode{nbMethods > 1 ? 's' : ''} active{nbMethods > 1 ? 's' : ''} sur 5. Au moins une est requise quand l’écran est activé.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ses propres codes · {name} s’ouvre l’accès seul</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Method icon={Smartphone} on={draft.allowTotp} onChange={allowTotp => setCfg({ allowTotp })} title="Application d’authentification"
                badge={view.hasTotp ? undefined : 'À configurer'}
                hint={view.hasTotp ? 'Code à 6 chiffres, même secret que sa connexion à l’app.' : `Enfants → fiche de ${name} → Connexion → Authentificateur.`} />
              <Method icon={Hash} on={draft.allowPin} onChange={allowPin => setCfg({ allowPin })} title="Code PIN personnel"
                badge={view.hasPin ? 'PIN défini' : 'À configurer'} badgeOk={view.hasPin}
                hint={view.hasPin ? 'Tu peux le changer ou le retirer ci-dessous.' : 'Aucun PIN : saisis-en un ci-dessous.'}>
                <div className="flex flex-wrap items-center gap-2">
                  <Input type="password" inputMode="numeric" autoComplete="new-password" value={pin} maxLength={8} placeholder="4 à 8 chiffres" aria-label="Nouveau PIN" onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
                    className="w-32" />
                  <Button variant="outline" size="sm" disabled={pin.length < 4} onClick={() => void savePin(pin)}>{view.hasPin ? 'Changer' : 'Définir'}</Button>
                  {view.hasPin && <Button variant="ghost" size="sm" onClick={() => void savePin('')}>Retirer</Button>}
                </div>
              </Method>
              <Method icon={Fingerprint} on={draft.allowPasskey} onChange={allowPasskey => setCfg({ allowPasskey })} title="Clé d’accès (passkey)"
                hint="Seulement dans la fenêtre d’accès de l’app Monitor, pas sur l’écran de secours. L’enfant doit avoir créé un passkey." />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
              <span>Durée de l’accès ouvert avec ses codes</span>
              <DurSelect aria="Durée d’un accès personnel" value={draft.selfMin} onChange={selfMin => setCfg({ selfMin })} />
            </div>
          </div>

          <div className="space-y-3 border-t pt-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Avec un parent · tu valides</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Method icon={Hand} on={draft.allowRequest} onChange={allowRequest => setCfg({ allowRequest })} title="Demander à ses parents"
                hint={`${name} appuie sur « Demander » ; tu acceptes depuis cette page ou la page Famille.`} />
              <Method icon={Ticket} on={draft.allowCode} onChange={allowCode => setCfg({ allowCode })} title="Code à usage unique"
                hint="Tu le crées dans « Codes du parent » et tu le lui communiques." />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
              <span>Durée proposée à l’acceptation</span>
              <DurSelect aria="Durée par défaut" value={draft.defaultMin} onChange={defaultMin => setCfg({ defaultMin })} />
            </div>
          </div>
          {!hasMethod && draft.enabled && <p className="text-hot">Choisis au moins une façon de valider l’accès.</p>}
        </CardContent>
      </Card>

      {/* 4. Plages automatiques. */}
      <Card>
        <CardHeader>
          <Title icon={LockKeyholeOpen}>Plages automatiques</Title>
          <CardDescription>Pendant ces horaires, l’accès s’ouvre tout seul, sans rien demander.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {draft.auto.length === 0 && <p className="text-muted-foreground">Aucune plage : l’accès doit toujours être validé.</p>}
          {draft.auto.map((w, i) => (
            <div key={i} className="flex flex-wrap items-center gap-3 border p-2">
              <div role="group" aria-label="Jours" className="flex gap-1">
                {DAYS.map(d => (
                  <button key={d.id} type="button" aria-pressed={w.days.includes(d.id)} aria-label={d.name} onClick={() => setWin(i, { days: w.days.includes(d.id) ? w.days.filter(x => x !== d.id) : [...w.days, d.id].sort() })}
                    className={cn('size-7 border text-xs font-medium transition-colors', w.days.includes(d.id) ? 'border-brand bg-brand text-white' : 'hover:bg-accent/40')}>{d.short}</button>
                ))}
              </div>
              <label className="flex items-center gap-2">de<Input type="time" value={w.start} onChange={e => setWin(i, { start: e.target.value })} className="w-28 tabular-nums" /></label>
              <label className="flex items-center gap-2">à<Input type="time" value={w.end} onChange={e => setWin(i, { end: e.target.value })} className="w-28 tabular-nums" /></label>
              <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Supprimer la plage" onClick={() => setDraft(d => d && ({ ...d, auto: d.auto.filter((_, j) => j !== i) }))}><Trash2 /></Button>
              {w.start >= w.end && <span className="basis-full text-hot">La fin doit être après le début.</span>}
              {w.days.length === 0 && <span className="basis-full text-hot">Choisis au moins un jour.</span>}
            </div>
          ))}
          <Button variant="outline" onClick={() => setDraft(d => d && ({ ...d, auto: [...d.auto, { days: [1, 2, 3, 4, 5], start: '16:00', end: '20:00' }] }))}><Plus />Ajouter une plage</Button>
        </CardContent>
      </Card>

      {/* 5. Barre d'enregistrement collée en bas, visible seulement s'il y a des changements. */}
      {dirty && (
        <div className="sticky bottom-3 z-10 flex items-center justify-end gap-2 border bg-card p-3 shadow-lg">
          <span className="mr-auto text-muted-foreground">Modifications non enregistrées</span>
          <Button variant="ghost" disabled={saving} onClick={() => setDraft(pick(view))}><RotateCcw />Annuler</Button>
          <Button disabled={!valid || saving} onClick={() => void save()}>{saving ? 'Enregistrement…' : 'Enregistrer'}</Button>
        </div>
      )}
    </div>
  )
}

/** Une façon de valider l'accès : tuile avec icône, interrupteur, état de configuration et au besoin un contrôle (ex. le PIN). */
function Method({ icon: Icon, on, onChange, title, hint, badge, badgeOk, children }: { icon: LucideIcon; on: boolean; onChange: (v: boolean) => void; title: string; hint: string; badge?: string; badgeOk?: boolean; children?: React.ReactNode }) {
  // IMPORTANT : "À configurer" ne ressort (texte plus marqué, sans couleur) que si la méthode est activée — inutile de culpabiliser sur une méthode éteinte.
  const alert = !!badge && !badgeOk && on
  return (
    <div className={cn('flex flex-col gap-2 border p-3 transition-colors', on ? 'bg-accent/30' : 'opacity-70')}>
      <div className="flex items-center gap-2">
        <Icon className={cn('size-4 shrink-0', on ? 'text-foreground' : 'text-muted-foreground')} aria-hidden />
        <p className="mr-auto font-medium">{title}</p>
        {badge && <span className={cn('border px-1.5 text-xs', alert ? 'font-medium text-foreground' : 'text-muted-foreground')}>{badge}</span>}
        <Switch checked={on} aria-label={title} onCheckedChange={onChange} />
      </div>
      <p className="text-muted-foreground">{hint}</p>
      {children}
    </div>
  )
}
