import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowRight, CircleHelp, Eye, EyeOff, Fingerprint, GraduationCap, History, Hourglass, KeyRound, Lock, Pencil, Save, Send, Smartphone, X, type LucideIcon } from 'lucide-react'
import { Scatter } from '@/components/GateIllustrations'
import icon from '@/assets/monitor-icon.png'
import { label } from '@/components/stats'
import { getPasskeyAssertion, passkeySupported } from '@/lib/passkey'
import { fmtDuration } from '@/lib/format'
import { cn } from '@/lib/utils'

/**
 * Écran d'accès (fenêtre WebView2 plein écran affichée par l'agent Windows) : tant que le serveur n'a pas validé l'accès,
 * l'enfant ne peut rien faire d'autre. Il le valide avec ses propres codes — PIN, application d'authentification — ou sa
 * clé d'accès (passkey), ou en demandant à ses parents. Le serveur décide ; cet écran ne fait qu'afficher et envoyer.
 * IMPORTANT : la page n'a jamais le jeton de l'appareil : l'agent la sert et relaie ses appels `/api/agent/gate*`
 * (cf. cmd/agent/gate_web_windows.go). Les onglets ne proposent que les modes réellement utilisables par CET enfant.
 */

/** Réponse locale de l'agent (`/api/agent/info`) : jamais relayée au serveur. */
interface AgentInfo { agentVersion: string; server: string; hostname?: string; username?: string; os?: string; cpu?: string; cores?: number; ramMb?: number; diskGb?: number; maker?: string; model?: string }

interface GateCat { category: string; usedSec: number; limitMin: number; remainingSec: number | null }
interface Status {
  required: boolean; pending: boolean; until?: number; message?: string; childName?: string
  theme?: string; canRequest?: boolean; canPasskey?: boolean; canPin?: boolean; canTotp?: boolean; canCode?: boolean
  cats?: GateCat[]; bed?: string; lastAccess?: number
}
type Tone = 'info' | 'ok' | 'bad'
type Mode = 'pin' | 'totp' | 'passkey'

let SERVER = ''
let TOKEN = ''

/** Paramètres de l'écran d'accès : vides (chemins relatifs) quand l'agent relaie, ou, en test dans un navigateur, `#s=…&t=…`. */
export function setGateParams(server: string, token: string) { SERVER = server.replace(/\/+$/, ''); TOKEN = token }
export function gateParamsFromHash() {
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  if (h.get('s') && h.get('t')) sessionStorage.setItem('monitor.gate', JSON.stringify({ s: h.get('s'), t: h.get('t') }))
  const saved = JSON.parse(sessionStorage.getItem('monitor.gate') ?? '{}') as { s?: string; t?: string }
  setGateParams(saved.s ?? '', saved.t ?? '')
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
}

async function call<T>(path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const post = body !== undefined
  const res = await fetch(SERVER + path, { method: post ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Device-Token': TOKEN }, body: post ? JSON.stringify(body) : undefined })
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T }
}

/** Ferme la fenêtre d'accès : `gateQuit` est liée par l'agent (WebView2) ; l'agent la fermerait de toute façon au prochain contrôle. */
const quit = () => { try { void (window as unknown as { gateQuit?: () => unknown }).gateQuit?.() } catch { /* l'agent la ferme */ } }
const hhmm = (d: Date) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

const MODE: Record<Mode, { icon: LucideIcon; tab: string; text: string; hint: string; placeholder: string }> = {
  pin: { icon: KeyRound, tab: 'Code PIN', text: 'Ton code personnel', hint: 'Pour continuer, saisis ton code PIN. Il prouve que c’est bien toi qui ouvres cette session, et il reste secret : ne le partage avec personne, pas même avec tes amis. Une fois ton accès validé, tu retrouveras ton bureau et tes applications, et ton temps d’utilisation sera compté comme d’habitude. Si tu as oublié ton code, ouvre « Besoin d’aide ? » en haut à droite.', placeholder: 'Code PIN ou code d’accès' },
  totp: { icon: Smartphone, tab: 'Authentificateur', text: 'Code à 6 chiffres', hint: 'Ouvre ton application d’authentification et saisis le code à 6 chiffres qu’elle affiche. Ce code change toutes les 30 secondes : si le tien est refusé, attends simplement le suivant et réessaie. Il prouve que c’est bien toi qui te connectes, car lui seul se trouve sur ton téléphone. Une fois l’accès validé, tu retrouveras ton bureau et tes applications.', placeholder: 'Code à 6 chiffres' },
  passkey: { icon: Fingerprint, tab: 'Passkey', text: 'Windows Hello, clé de sécurité', hint: 'Valide avec ta clé d’accès : empreinte digitale, reconnaissance du visage ou code de l’ordinateur, selon ce que Windows Hello te propose. C’est la façon la plus simple et la plus sûre de te connecter, sans rien avoir à retenir ni à taper. Une fois l’accès validé, tu retrouveras ton bureau et tes applications, et ton temps sera compté comme d’habitude.', placeholder: '' },
}

/** Délai d'arrivée en cascade : chaque bloc apparaît un peu après le précédent (classe `gate-enter`). */
const at = (n: number): CSSProperties => ({ '--enter-delay': `${(n * 0.08).toFixed(2)}s` } as CSSProperties)

/** Fait « compter » un nombre de 0 à sa valeur (courbe douce), comme un compteur de suivi qui se met à jour. */
function useCountUp(target: number, ms = 900) {
  const [v, setV] = useState(0)
  useEffect(() => {
    const t0 = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / ms)
      setV(Math.round(target * (1 - Math.pow(1 - k, 3))))
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return v
}

/**
 * Panneau « Infos » : version de l'agent et de l'application, matériel du poste, adresse du serveur. Changer l'adresse
 * exige le code de secours du jour (un parent) : sinon l'enfant pourrait pointer l'agent vers un faux serveur qui valide l'accès.
 */
function InfoPanel() {
  const [info, setInfo] = useState<AgentInfo | null>(null)
  const [edit, setEdit] = useState(false)
  const [server, setServer] = useState('')
  const [code, setCode] = useState('')
  const [res, setRes] = useState<{ text: string; ok: boolean } | null>(null)
  useEffect(() => { void call<AgentInfo>('/api/agent/info').then(r => { if (r.status === 200) setInfo(r.data) }).catch(() => undefined) }, [])
  const save = async () => {
    const r = await call<{ server?: string; error?: string }>('/api/agent/server', { server, code }).catch(() => null)
    if (r?.status === 200) { setInfo(i => i && ({ ...i, server: r.data.server ?? server })); setRes({ text: 'Adresse enregistrée : redémarre l’agent pour l’appliquer.', ok: true }); setEdit(false); setCode('') }
    else setRes({ text: r?.data.error ?? 'Échec de l’enregistrement.', ok: false })
  }
  const go = (mb?: number) => (mb ? `${(mb / 1024).toFixed(mb % 1024 ? 1 : 0).replace('.', ',')} Go` : '')
  // Même présentation que la fiche d'un appareil dans l'app : nom, fabricant/modèle, système, puis les composants sur une ligne.
  const lines = info ? [
    [info.maker, info.model].filter(Boolean).join(' '),
    info.os ?? '',
    [info.cpu, info.cores ? `${info.cores} cœurs` : '', info.ramMb ? `${go(info.ramMb)} de mémoire` : '', info.diskGb ? `disque ${info.diskGb} Go` : ''].filter(Boolean).join(' · '),
  ].filter(Boolean) : []
  return (
    <footer aria-label="Informations du poste" className="gate-enter mt-6 w-full max-w-xl space-y-3 text-center text-xs text-foreground/50" style={at(12)}>
      <div className="space-y-1">
        {info && <p className="text-sm font-semibold text-foreground/70">{info.hostname}{info.username && <span className="font-normal text-foreground/60"> ({info.username})</span>}</p>}
        {lines.map(l => <p key={l}>{l}</p>)}
        <p>Application v{__APP_VERSION__} · Agent {info?.agentVersion ?? '…'}</p>
      </div>
      {info && (
        <div className="space-y-2">
          <div className="flex items-center justify-center gap-2"><span>Serveur</span><span className="min-w-0 break-all text-foreground/70">{info.server || '—'}</span>
            {!edit && <button type="button" onClick={() => { setEdit(true); setServer(info.server); setRes(null) }} className="flex items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-foreground/10"><Pencil className="size-3.5" aria-hidden />Modifier</button>}</div>
          {edit && (
            <form className="mx-auto max-w-sm space-y-2 text-left" onSubmit={e => { e.preventDefault(); void save() }}>
              <input value={server} onChange={e => setServer(e.target.value)} aria-label="Adresse du serveur" placeholder="https://hôte:port" className="w-full rounded-lg border border-foreground/20 bg-foreground/10 px-2.5 py-1.5 outline-none focus:border-brand" />
              <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={6} autoComplete="off" aria-label="Code de secours d’un parent" placeholder="Code de secours d’un parent (6 chiffres)" className="w-full rounded-lg border border-foreground/20 bg-foreground/10 px-2.5 py-1.5 outline-none focus:border-brand" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEdit(false)} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 hover:bg-foreground/10"><X className="size-3.5" aria-hidden />Annuler</button>
                <button type="submit" disabled={code.length !== 6 || !server.trim()} className="flex items-center gap-1.5 rounded-lg bg-foreground/10 px-3 py-1.5 font-medium text-foreground hover:bg-foreground/20 disabled:opacity-50"><Save className="size-3.5" aria-hidden />Enregistrer</button>
              </div>
            </form>
          )}
          {res && <p className={res.ok ? 'text-ok' : 'text-hot'}>{res.text}</p>}
        </div>
      )}
    </footer>
  )
}

export default function GateScreen() {
  const [st, setSt] = useState<Status | null>(null)
  const [msg, setMsg] = useState<{ text: string; tone: Tone } | null>(null)
  const [code, setCode] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [help, setHelp] = useState(false)
  const [mode, setMode] = useState<Mode>('pin')
  const fails = useRef(0)

  const refresh = useCallback(async () => {
    try {
      const { status, data } = await call<Status>('/api/agent/gate')
      if (status !== 200) throw new Error('statut')
      fails.current = 0
      setSt(data)
      if (!data.required) { setMsg({ text: 'Accès validé. Bonne session !', tone: 'ok' }); quit() }
    } catch {
      // L'agent répond toujours (même serveur injoignable) : une panne répétée veut dire que l'agent s'arrête.
      if (++fails.current >= 5) quit()
    }
  }, [])

  useEffect(() => {
    void refresh()
    const t = setInterval(() => void refresh(), 2000)
    return () => clearInterval(t)
  }, [refresh])

  // Les trois modes sont toujours montrés ; ceux que cet enfant ne peut pas utiliser sont grisés, avec la raison.
  // L'écran suit le thème de l'app de l'enfant (relayé par le serveur) ; « system » suit celui de Windows.
  const theme = st?.theme ?? 'system'
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && mq.matches))
    apply()
    if (theme !== 'system') return
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  const avail: Record<Mode, boolean> = { pin: !!(st?.canPin || st?.canCode), totp: !!st?.canTotp, passkey: !!st?.canPasskey && passkeySupported() }
  const why: Record<Mode, string> = {
    pin: 'Aucun PIN défini',
    totp: 'Non configuré',
    passkey: passkeySupported() ? 'Aucune clé d’accès enregistrée' : 'Non pris en charge ici',
  }
  const modes = (['pin', 'totp', 'passkey'] as Mode[]).filter(m => avail[m])
  useEffect(() => { if (modes.length > 0 && !modes.includes(mode)) setMode(modes[0]) }) // eslint-disable-line react-hooks/exhaustive-deps

  const ask = async () => {
    setBusy(true)
    try {
      const { status, data } = await call<Status>('/api/agent/gate/request', {})
      if (status === 200) { setSt(data); setMsg({ text: 'Demande envoyée. En attente de tes parents…', tone: 'ok' }) } else setMsg({ text: 'La demande n’est pas possible pour le moment.', tone: 'bad' })
    } catch { setMsg({ text: 'Serveur injoignable.', tone: 'bad' }) }
    setBusy(false)
    setHelp(false)
  }

  const submit = async () => {
    if (code.length < 4) { setMsg({ text: 'Saisis ton code (4 à 8 chiffres).', tone: 'bad' }); return }
    setBusy(true)
    try {
      const { status, data } = await call<Status>('/api/agent/gate/code', { code })
      if (status === 200 && !data.required) { setSt(data); setMsg({ text: 'Accès validé. Bonne session !', tone: 'ok' }); quit() }
      else if (status === 429) setMsg({ text: 'Trop d’essais : réessaie dans quelques minutes.', tone: 'bad' })
      else setMsg({ text: 'Code incorrect. Réessaie.', tone: 'bad' })
    } catch { setMsg({ text: 'Serveur injoignable.', tone: 'bad' }) }
    setCode('')
    setBusy(false)
  }

  const passkey = async () => {
    setBusy(true)
    try {
      const begin = await call<{ sid: string; options: { publicKey: Record<string, unknown> } }>('/api/agent/gate/passkey/begin', {})
      if (begin.status !== 200) throw new Error('Clé d’accès indisponible.')
      const cred = await getPasskeyAssertion(begin.data.options)
      const done = await call<Status>(`/api/agent/gate/passkey/finish?sid=${encodeURIComponent(begin.data.sid)}`, cred)
      if (done.status === 200 && !done.data.required) { setSt(done.data); setMsg({ text: 'Accès validé. Bonne session !', tone: 'ok' }); quit() }
      else setMsg({ text: 'Clé d’accès refusée.', tone: 'bad' })
    } catch (e) { setMsg({ text: (e as Error).message || 'Clé d’accès annulée.', tone: 'bad' }) }
    setBusy(false)
  }

  // Les trois tuiles : temps du jour (avec sa jauge), ce qui n'est pas limité, dernière validation d'accès.
  const cats = st?.cats ?? []
  const used = cats.reduce((n, c) => n + c.usedSec, 0)
  const counted = useCountUp(used)
  const budget = cats.reduce((n, c) => n + (c.limitMin > 0 ? c.limitMin * 60 : 0), 0)
  const unlimited = cats.filter(c => c.limitMin === 0).map(c => label(c.category).toLowerCase())
  const tightest = cats.filter(c => c.remainingSec !== null).sort((a, b) => (a.remainingSec ?? 0) - (b.remainingSec ?? 0))[0]
  const name = st?.childName
  const pending = !!st?.pending
  const shown = msg ?? (pending ? { text: 'Demande envoyée. En attente de tes parents…', tone: 'ok' as Tone } : null)
  const toneCls = { info: 'text-foreground/70', ok: 'text-ok', bad: 'text-hot' } as const

  return (
    <div className="relative min-h-dvh overflow-hidden bg-background text-foreground">
      {/* Fond : halos aux couleurs de l'app (rouge, rose, gris), comme un fond d'écran flouté. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-60 dark:opacity-100">
        <div className="gate-drift absolute -top-40 -left-32 size-[34rem] rounded-full bg-brand/40 blur-[110px]" style={{ '--drift-x': '40px', '--drift-y': '30px', '--drift-duration': '16s' } as CSSProperties} />
        <div className="gate-drift absolute -right-24 -bottom-48 size-[40rem] rounded-full bg-[#f08ca0]/40 blur-[130px]" style={{ '--drift-x': '-36px', '--drift-y': '-26px', '--drift-duration': '19s', '--drift-delay': '-4s' } as CSSProperties} />
        <div className="gate-drift absolute top-1/3 right-1/4 size-80 rounded-full bg-foreground/10 blur-[120px]" style={{ '--drift-x': '-28px', '--drift-y': '34px', '--drift-duration': '13s', '--drift-delay': '-7s' } as CSSProperties} />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,color-mix(in_oklab,var(--background)_70%,transparent)_100%)]" />
      </div>
      <Scatter />

      <header className="gate-enter absolute inset-x-0 top-0 z-10 flex items-center justify-between px-8 py-5">
        <div className="flex items-center gap-3">
          <img src={icon} alt="" className="size-9 object-contain drop-shadow-md" />
          <span className="text-xs font-medium">Bonjour{name ? ` ${name}` : ''}</span>
        </div>
        <div className="relative flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-xs text-foreground/60"><span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-70" /><span className="relative inline-flex size-2 rounded-full bg-ok" /></span>Suivi actif</span>
          <button type="button" onClick={() => setHelp(h => !h)} className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-foreground/80 transition-colors hover:bg-foreground/10"><CircleHelp className="size-4" aria-hidden />Besoin d’aide ?</button>
          {help && (
            <div role="dialog" aria-label="Aide" className="absolute right-0 mt-2 w-72 space-y-3 rounded-xl border border-foreground/15 bg-popover/90 text-popover-foreground p-4 text-xs text-foreground/80 shadow-2xl backdrop-blur-xl">
              <p><strong className="text-foreground">Code oublié ?</strong> Demande à tes parents : ils peuvent te donner un code à usage unique ou valider ton accès depuis leur application.</p>
              {st?.canRequest && <button type="button" disabled={busy || pending} onClick={() => void ask()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-foreground/10 px-3 py-2 font-medium text-foreground transition-colors hover:bg-foreground/20 disabled:opacity-50"><Send className="size-3.5" aria-hidden />Demander l’accès à mes parents</button>}
            </div>
          )}
        </div>
      </header>

      <main className="relative z-[1] mx-auto flex min-h-dvh max-w-4xl flex-col items-center justify-center px-8 pt-16 pb-8">
        <div className="gate-enter relative" style={at(0)}>
          <span aria-hidden className="absolute inset-0 animate-ping rounded-full border border-brand/50" style={{ animationDuration: '2.8s' }} />
          <div className="gate-breathe relative flex size-16 items-center justify-center rounded-full border border-foreground/20 bg-foreground/10 shadow-xl backdrop-blur-md"><Lock className="size-7" aria-hidden /></div>
        </div>
        <h1 className="gate-enter mt-5 text-base font-bold tracking-tight" style={at(1)}>Bonjour{name ? ` ${name}` : ''}</h1>
        <p className="gate-enter mt-1.5 max-w-2xl text-center text-xs leading-relaxed text-foreground/70" style={at(2)}>{modes.length > 0 ? MODE[mode].hint : 'Pour continuer, demande l’accès à tes parents : ils recevront ta demande tout de suite et pourront l’accepter depuis leur application, pour la durée qu’ils jugent adaptée. Tu verras cet écran disparaître dès qu’ils auront répondu, et tu pourras reprendre ce que tu faisais. Si ta demande reste sans réponse, rappelle-leur de regarder leur application.'}</p>

        {/* Les trois modes de connexion en cartes, comme sur la page de connexion : toujours les trois, les indisponibles grisées. */}
        <div role="radiogroup" aria-label="Mode de connexion" className="mt-6 grid w-full max-w-xl grid-cols-3 gap-2">
          {(['pin', 'totp', 'passkey'] as Mode[]).map((m, i) => {
            const M = MODE[m]
            const ok = avail[m]
            return (
              <button key={m} type="button" role="radio" aria-checked={ok && mode === m} aria-disabled={!ok} disabled={!ok} onClick={() => { setMode(m); setMsg(null); setCode('') }} style={at(3 + i)}
                className={cn('gate-enter flex flex-col items-start gap-1 border p-3 text-left text-xs outline-none backdrop-blur-md transition-colors focus-visible:ring-2 focus-visible:ring-foreground/50 disabled:cursor-not-allowed disabled:opacity-45',
                  ok && mode === m ? 'border-brand bg-brand/15' : 'border-foreground/15 bg-foreground/5', ok && mode !== m && 'hover:-translate-y-0.5 hover:bg-foreground/10')}>
                <M.icon className={cn('size-5', ok && mode === m ? 'text-brand' : 'text-foreground/60')} aria-hidden />
                <span className="text-xs font-semibold">{M.tab}</span>
                <span className="text-foreground/60">{ok ? M.text : why[m]}</span>
              </button>
            )
          })}
        </div>

        <div className="gate-enter mt-6 w-full max-w-xl space-y-4" style={at(6)}>
          {modes.length > 0 && mode !== 'passkey' && (
            <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit() }}>
              <div className="flex items-center gap-2.5 rounded-xl border border-foreground/20 bg-foreground/10 px-3.5 py-2.5 backdrop-blur-md focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/40">
                <Lock className="size-4 shrink-0 text-foreground/70" aria-hidden />
                <input id="gate-code" autoFocus type={show ? 'text' : 'password'} inputMode="numeric" autoComplete="off" maxLength={8} value={code} placeholder={MODE[mode].placeholder} aria-label="Code d’accès"
                  onChange={e => setCode(e.target.value.replace(/\D/g, ''))} className="min-w-0 flex-1 bg-transparent text-xs tracking-widest outline-none placeholder:tracking-normal placeholder:text-foreground/40" />
                <button type="button" aria-label={show ? 'Masquer le code' : 'Afficher le code'} onClick={() => setShow(s => !s)} className="text-foreground/60 transition-colors hover:text-foreground">{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>
              </div>
              <button type="submit" disabled={busy || code.length < 4} className="mx-auto flex items-center gap-2 rounded-xl bg-brand px-7 py-2.5 text-xs font-semibold text-white shadow-lg transition-all hover:brightness-110 disabled:opacity-50">Déverrouiller<ArrowRight className="size-4" aria-hidden /></button>
            </form>
          )}
          {mode === 'passkey' && modes.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void passkey()} className="mx-auto flex items-center gap-2 rounded-xl bg-brand px-7 py-2.5 text-xs font-semibold text-white shadow-lg transition-all hover:brightness-110 disabled:opacity-50"><Fingerprint className="size-4" aria-hidden />Utiliser ma clé d’accès<ArrowRight className="size-4" aria-hidden /></button>
          )}
          {st?.canRequest && (
            <button type="button" disabled={busy || pending} onClick={() => void ask()} className={cn('mx-auto flex items-center gap-2 text-xs transition-colors disabled:opacity-50', modes.length === 0 ? 'rounded-xl bg-brand px-7 py-2.5 font-semibold text-white shadow-lg hover:brightness-110' : 'text-foreground/70 hover:text-foreground')}><Send className="size-4" aria-hidden />Demander l’accès à mes parents</button>
          )}
          <p className={cn('min-h-4 text-center text-xs', toneCls[shown?.tone ?? 'info'])} role="status">{shown?.text ?? ''}</p>
        </div>

        {/* Trois tuiles, comme sur la maquette : temps d'utilisation, accès libre, heure du dernier accès. */}
        <div className="mt-8 grid w-full max-w-4xl gap-4 md:grid-cols-3">
          <Tile n={8} icon={Hourglass} value={fmtDuration(counted)} text="Temps d’utilisation aujourd’hui" progress={budget > 0 ? Math.min(100, (used / budget) * 100) : undefined} />
          {unlimited.length > 0
            ? <Tile n={9} icon={GraduationCap} value="Illimité" text={`Accès ${unlimited.length > 1 ? `${unlimited.slice(0, -1).join(', ')} et ${unlimited[unlimited.length - 1]}` : unlimited[0]}`} />
            : <Tile n={9} icon={GraduationCap} value={tightest ? fmtDuration(tightest.remainingSec ?? 0) : '—'} text={tightest ? `Reste en ${label(tightest.category).toLowerCase()}` : 'Aucune limite aujourd’hui'} />}
          <Tile n={10} icon={History} value={st?.lastAccess ? hhmm(new Date(st.lastAccess * 1000)) : '—'} text={st?.lastAccess ? 'Heure de dernier accès' : 'Aucun accès enregistré'} />
        </div>

        <div className="gate-enter mt-8 flex w-full max-w-md items-center gap-4 text-xs text-foreground/50" style={at(11)}>
          <span className="h-px flex-1 bg-foreground/15" />Ensemble, on garde le bon rythme<span className="h-px flex-1 bg-foreground/15" />
        </div>
        <InfoPanel />
      </main>
    </div>
  )
}

/** Une tuile « verre » : pastille avec icône, valeur, intitulé et, au besoin, une jauge qui se remplit à l'arrivée. */
function Tile({ n, icon: Icon, value, text, progress }: { n: number; icon: LucideIcon; value: string; text: string; progress?: number }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => { const t = setTimeout(() => setArmed(true), 400 + n * 80); return () => clearTimeout(t) }, [n])
  return (
    <div className="gate-enter group rounded-xl border border-foreground/15 bg-foreground/10 p-3.5 backdrop-blur-md transition-colors hover:bg-foreground/[.14]" style={at(n)}>
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-foreground/10 text-foreground/80 transition-transform group-hover:scale-110"><Icon className="size-4" aria-hidden /></span>
        <span className="min-w-0"><span className="block truncate text-sm font-semibold tabular-nums">{value}</span><span className="block truncate text-xs text-foreground/70">{text}</span></span>
      </div>
      {progress !== undefined && <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-foreground/15"><div className="h-full rounded-full bg-foreground/70 transition-[width] duration-1000 ease-out" style={{ width: armed ? `${progress}%` : '0%' }} /></div>}
    </div>
  )
}
