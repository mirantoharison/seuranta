import { useEffect, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, Fingerprint, Hash, KeyRound, Loader2, LogIn, Monitor, Server, ShieldCheck, TriangleAlert, User, UserRound, type LucideIcon } from 'lucide-react'
import AuthLayout from '@/components/AuthLayout'
import { IconField } from '@/components/IconField'
import ParentPin from '@/components/ParentPin'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, store, type Mode } from '@/lib/api'
import { loginWithPasskey, passkeySupported } from '@/lib/passkey'
import { cn } from '@/lib/utils'

type Method = 'code' | 'totp' | 'passkey'

const ROLES: { id: Mode; label: string; text: string; icon: LucideIcon }[] = [
  { id: 'parent', label: 'Je suis parent', text: 'Voir le temps passé et régler les limites.', icon: UserRound },
  { id: 'kid', label: 'Appareil enfant', text: 'Ce PC sera suivi. L’enfant verra qu’il est surveillé.', icon: Monitor },
]

const METHODS: { id: Method; label: string; text: string; icon: LucideIcon }[] = [
  { id: 'code', label: 'Code', text: 'Le code de l’appareil', icon: Hash },
  { id: 'totp', label: 'Authentificateur', text: 'Prénom + code à 6 chiffres', icon: ShieldCheck },
  { id: 'passkey', label: 'Passkey', text: 'Windows Hello, clé de sécurité', icon: Fingerprint },
]

/** Choix exclusif sous forme de cartes : icône, titre et une ligne d'explication. */
function Choice<T extends string>({ items, value, onChange, label, cols }: {
  items: { id: T; label: string; text: string; icon: LucideIcon; disabled?: boolean }[]; value: T; onChange: (v: T) => void; label: string; cols: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('grid gap-2', cols)}>
      {items.map(m => (
        <button key={m.id} type="button" role="radio" aria-checked={value === m.id} aria-disabled={m.disabled} disabled={m.disabled} onClick={() => onChange(m.id)}
          className={cn('flex flex-col items-start gap-1 border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45',
            value === m.id ? 'border-brand bg-brand/15' : !m.disabled && 'hover:bg-accent/60')}>
          <m.icon className={cn('size-5', value === m.id ? 'text-brand' : 'text-muted-foreground')} aria-hidden />
          <span className="font-semibold">{m.label}</span>
          <span className="text-muted-foreground">{m.text}</span>
        </button>
      ))}
    </div>
  )
}

/** Carte de rôle : icône dans une pastille teintée, titre, explication et chevron. Un clic choisit le rôle ET passe à la suite. */
function RoleCard({ role, disabled, onChoose }: { role: (typeof ROLES)[number]; disabled: boolean; onChoose: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onChoose}
      className="group flex w-full items-center gap-3 border p-3 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50">
      <span className="flex size-11 shrink-0 items-center justify-center bg-brand/15 text-brand"><role.icon className="size-5" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{role.label}</span>
        <span className="block text-muted-foreground">{role.text}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
    </button>
  )
}

type Health = { state: 'checking' } | { state: 'up'; name: string } | { state: 'down'; message: string }

/** Nom affiché du serveur : celui du PC (annoncé par /api/status), à défaut l'adresse (serveur plus ancien que l'app). */
const hostOf = (url: string) => { try { return new URL(url).host } catch { return url } }

/** Pied de carte : l'état de la connexion au serveur, et le moyen d'en changer. */
function ServerStatus({ health, onEdit, onRetry }: { health: Health; onEdit: () => void; onRetry: () => void }) {
  const link = 'font-medium text-foreground underline underline-offset-2 outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring'
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1" role="status">
      {health.state === 'checking' && <><Loader2 className="size-3.5 animate-spin" aria-hidden />Connexion au serveur…</>}
      {health.state === 'up' && <><Check className="size-4 text-ok" aria-hidden />Connecté à « {health.name} »</>}
      {health.state === 'down' && <><TriangleAlert className="size-4 text-hot" aria-hidden /><span className="text-hot">Serveur injoignable</span><button type="button" className={link} onClick={onRetry}>Réessayer</button></>}
      <button type="button" className={link} onClick={onEdit}>Modifier</button>
    </div>
  )
}

/**
 * Premier lancement, en deux étapes pour le parent comme pour l'enfant.
 *   1. Le serveur et le rôle de cet appareil.
 *   2. Parent : le PIN (écran Login). Enfant : la façon de se connecter.
 * Un appareil enfant se connecte de trois façons — code permanent, application d'authentification (prénom + code
 * à 6 chiffres) ou passkey — qui aboutissent toutes au même jeton d'appareil : c'est ce qui permet de toujours
 * se reconnecter, même si le code a été perdu.
 */
export default function Connect({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<1 | 2>(1)
  const [server, setServer] = useState(store.server)
  const [token, setToken] = useState('')
  const [name, setName] = useState('')
  const [otp, setOtp] = useState('')
  const [mode, setMode] = useState<Mode>('parent')
  const [method, setMethod] = useState<Method>('code')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Serveur : vérifié au lancement (nom du PC) ; « Modifier » change l'adresse après l'avoir essayée.
  const [health, setHealth] = useState<Health>({ state: 'checking' })
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(store.server)
  const [editError, setEditError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let alive = true
    setHealth({ state: 'checking' })
    api.status().then(s => { if (alive) setHealth({ state: 'up', name: s.name || hostOf(store.server) }) })
      .catch(e => { if (alive) setHealth({ state: 'down', message: (e as Error).message }) })
    return () => { alive = false }
  }, [attempt, server])

  /** Essaie une nouvelle adresse ; elle n'est gardée que si le serveur répond (sinon l'ancienne revient). */
  const saveServer = async () => {
    const url = draft.trim()
    if (!url) return
    setChecking(true)
    setEditError(null)
    const previous = store.server
    store.server = url // les requêtes relisent l'adresse du store : elle doit être posée AVANT l'essai
    try {
      await api.status()
      setServer(store.server)
      setEditing(false)
    } catch (e) {
      store.server = previous
      setEditError((e as Error).message)
    }
    setChecking(false)
  }

  const finish = (deviceToken?: string) => {
    store.mode = mode
    if (deviceToken) store.deviceToken = deviceToken
    onDone()
  }

  /** Fin de l'étape 1 : un clic sur un rôle le choisit. Le parent passe au PIN ; l'enfant au choix de sa méthode de connexion. */
  const choose = (role: Mode) => {
    // IMPORTANT : l'adresse du serveur est déjà enregistrée (store) : les requêtes de l'étape suivante la relisent.
    setMode(role)
    setError(null)
    setStep(2)
  }

  const connect = async () => {
    setBusy(true)
    setError(null)
    try {
      if (method === 'code') {
        const t = token.trim()
        await api.checkToken(t) // refuse tout de suite un code faux, au lieu d'un écran d'erreur après coup
        finish(t)
      } else if (method === 'totp') {
        const r = await api.pairTotp(name.trim(), otp.trim())
        finish(r.token)
      } else {
        finish(await loginWithPasskey())
      }
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  // Les trois modes sont toujours montrés ; celui que ce webview ne sait pas faire est grisé, avec la raison.
  const methods = METHODS.map(m => (m.id === 'passkey' && !passkeySupported() ? { ...m, disabled: true, text: 'Non pris en charge sur cet appareil' } : m))
  const ready2 = method === 'code' ? !!token.trim() : method === 'totp' ? !!name.trim() && /^\d{6}$/.test(otp.trim()) : true
  const usePasskey = method === 'passkey'

  // Parent : l'étape 2 est la saisie du PIN (création au premier lancement). Elle enregistre le jeton, puis on valide le rôle.
  if (step === 2 && mode === 'parent') return <ParentPin inWizard onDone={() => finish()} onBack={() => setStep(1)} />

  if (step === 1) {
    return (
      <>
        <AuthLayout step={{ current: 1, total: 2 }} title="Bienvenue sur Monitor" description="Choisis le rôle de cet appareil."
          footer={
            <div className="space-y-2">
              <ServerStatus health={health} onRetry={() => setAttempt(n => n + 1)} onEdit={() => { setDraft(store.server); setEditError(null); setEditing(true) }} />
              <p>Monitor ne regarde ni les écrans, ni les sites, ni les frappes : seulement quelle application est au premier plan, et pour combien de temps.</p>
            </div>
          }>
          <div role="group" aria-label="Rôle de cet appareil" className="space-y-3">
            {ROLES.map(r => <RoleCard key={r.id} role={r} disabled={health.state === 'down'} onChoose={() => choose(r.id)} />)}
          </div>
          {health.state === 'down' && <p role="alert" className="border border-destructive/50 bg-destructive/10 px-3 py-2 text-destructive">{health.message}</p>}
        </AuthLayout>

        <Dialog open={editing} onOpenChange={o => { if (!checking) setEditing(o) }}>
          <DialogContent>
            <form className="grid gap-4" onSubmit={e => { e.preventDefault(); void saveServer() }}>
              <DialogHeader>
                <DialogTitle>Adresse du serveur</DialogTitle>
                <DialogDescription>L’adresse du PC où tourne monitor-server, sur le réseau local (port 8731 par défaut). Elle n’est gardée que si le serveur répond.</DialogDescription>
              </DialogHeader>
              <IconField icon={Server} id="srv" label="Adresse" value={draft} onChange={e => setDraft(e.target.value)} disabled={checking} autoFocus
                placeholder="http://192.168.1.10:8731" />
              {editError && <p role="alert" className="border border-destructive/50 bg-destructive/10 px-3 py-2 text-destructive">{editError}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={checking} onClick={() => setEditing(false)}>Annuler</Button>
                <Button type="submit" disabled={!draft.trim() || checking}>{checking && <Loader2 className="animate-spin" />}Enregistrer</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </>
    )
  }

  return (
    <AuthLayout step={{ current: 2, total: 2 }} title="Connecte cet appareil" description="Choisis comment l’appareil de l’enfant se reconnaît auprès du serveur."
      footer={<>Quelle que soit la méthode, l’appareil reçoit le même accès : tu pourras toujours en changer plus tard.</>}>
      <form className="space-y-5" onSubmit={e => { e.preventDefault(); if (ready2 && !busy) void connect() }}>
        <Choice items={methods} value={method} onChange={m => { setMethod(m); setError(null) }} label="Méthode de connexion" cols="grid-cols-3" />

        {method === 'code' && (
          <IconField icon={KeyRound} id="tok" label="Code de l’appareil" value={token} onChange={e => setToken(e.target.value)} disabled={busy} autoFocus
            placeholder="Colle le code ici" hint="Ton parent le trouve dans sa page Enfants, sous ton prénom." />
        )}
        {method === 'totp' && (
          <div className="space-y-3">
            <IconField icon={User} id="kid-name" label="Ton prénom" autoComplete="off" value={name} onChange={e => setName(e.target.value)} disabled={busy} autoFocus
              placeholder="Comme dans l’espace parent" />
            <IconField icon={ShieldCheck} id="otp" label="Code de l’application" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} disabled={busy}
              onChange={e => setOtp(e.target.value.replace(/\D/g, ''))} placeholder="000000" className="text-center text-xl tracking-[0.4em]"
              hint="Ouvre Google Authenticator (ou équivalent) : le code change toutes les 30 secondes. Ton parent doit d’abord configurer l’application pour toi." />
          </div>
        )}
        {method === 'passkey' && (
          <p className="border bg-muted/50 p-3 text-muted-foreground">
            Utilise le passkey créé sur cet appareil (Windows Hello ou clé de sécurité) : rien à saisir. Il se crée depuis l’écran enfant, une fois connecté une première fois.
          </p>
        )}
        {error && <p role="alert" className="border border-destructive/50 bg-destructive/10 px-3 py-2 text-destructive">{error}</p>}

        <div className="space-y-2">
          <Button type="submit" className="w-full" disabled={!ready2 || busy}>
            {busy ? <Loader2 className="animate-spin" /> : usePasskey ? <Fingerprint /> : <LogIn />}
            {busy ? 'Connexion…' : usePasskey ? 'Se connecter avec un passkey' : 'Connecter cet appareil'}
          </Button>
          <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => { setStep(1); setError(null) }}><ArrowLeft />Retour</Button>
        </div>
      </form>
    </AuthLayout>
  )
}
