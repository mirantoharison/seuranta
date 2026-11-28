import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Activity, BellRing, ChevronDown, CircleDashed, Copy, Download, FolderOpen, Hash, History, Layers, KeyRound, Languages, Link2, Play, Radio, RotateCcw, Send, Server, ShieldOff, Smartphone, Square, Trash2, Webhook } from 'lucide-react'
import { FLAG, FlagFR, FlagGB } from '@/components/Flags'
import { OptionSelect } from '@/components/OptionSelect'
import { Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { autoServer, canLaunch, pickServerFile, serverDefaultPath, serverService, serverServiceStatus, type ServiceState } from '@/lib/launch'
import { api, type Health, type MobileLink, type MobileState, type NotifyCfg, type NotifyState } from '@/lib/api'
import { fmtDuration } from '@/lib/format'
import { getLang, setLang, tr, useLang, locale } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const err = (e: unknown) => toast.error((e as Error).message)

const KIND_LABEL = (k: string) => ({
  request: tr('Demande de temps en plus', 'Request for more time'),
  agent_off: tr('Agent hors-ligne', 'Agent offline'),
  agent_on: tr('Agent de retour', 'Agent back online'),
  clock: tr('Horloge du PC modifiée', 'PC clock changed'),
  lock: tr('PC verrouillé', 'PC locked'),
  block: tr('Application fermée (limite)', 'App closed (limit)'),
  threshold: tr('Seuil d’usage atteint', 'Usage threshold reached'),
  anomaly: tr('Usage inhabituel', 'Unusual usage'),
  newapp: tr('Nouvelle application', 'New application'),
  newdevice: tr('Nouvel ordinateur', 'New computer'),
  vm: tr('Machine virtuelle détectée', 'Virtual machine detected'),
  guest: tr('Mode invité lancé', 'Guest mode started'),
  goal: tr('Objectif', 'Goal'),
} as Record<string, string>)[k] ?? k

/** Notifications push : ntfy (le plus simple), Telegram ou webhook. Le jeton Telegram n'est jamais relu en clair. */
function NotifyCard() {
  useLang()
  const [st, setSt] = useState<NotifyState | null>(null)
  const [cfg, setCfg] = useState<NotifyCfg | null>(null)
  const load = () => api.notify().then(s => { setSt(s); setCfg(s.cfg) }).catch(() => undefined)
  useEffect(() => { void load() }, [])
  if (!st || !cfg) return null
  const dirty = JSON.stringify(cfg) !== JSON.stringify(st.cfg)
  const set = (p: Partial<NotifyCfg>) => setCfg(c => (c ? { ...c, ...p } : c))
  const toggleKind = (k: string) => set({ events: cfg.events.includes(k) ? cfg.events.filter(x => x !== k) : [...cfg.events, k] })
  const save = async () => { try { await api.setNotify(cfg); toast.success(tr('Notifications enregistrées', 'Notifications saved')); await load() } catch (e) { err(e) } }
  const test = async () => { try { await api.testNotify(cfg); toast.success(tr('Message d’essai envoyé', 'Test message sent')) } catch (e) { err(e) } }
  return (
    <Card>
      <CardHeader>
        <Title icon={BellRing}>{tr('Notifications sur le téléphone', 'Phone notifications')}</Title>
        <CardDescription>
          {tr('Reçois une alerte même app fermée. ntfy : installe l’app « ntfy » sur ton téléphone et abonne-toi à un sujet long et secret (le sujet fait office de mot de passe).',
            'Get alerted even when the app is closed. ntfy: install the “ntfy” app on your phone and subscribe to a long, secret topic (the topic acts as the password).')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex items-center gap-3"><Switch checked={cfg.enabled} onCheckedChange={v => set({ enabled: v })} />{tr('Activer les notifications', 'Enable notifications')}</label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label className="gap-1.5"><Send className="size-3.5 text-muted-foreground" />{tr('Service', 'Service')}</Label>
            <OptionSelect aria={tr('Service', 'Service')} value={cfg.kind} onChange={v => set({ kind: v })} options={[
              { value: 'ntfy', label: 'ntfy', icon: BellRing }, { value: 'telegram', label: 'Telegram', icon: Send }, { value: 'webhook', label: 'Webhook JSON', icon: Webhook },
            ]} />
          </div>
          <div className="space-y-1.5">
            <Label className="gap-1.5"><Languages className="size-3.5 text-muted-foreground" />{tr('Langue des messages', 'Message language')}</Label>
            <OptionSelect aria={tr('Langue des messages', 'Message language')} value={cfg.lang} onChange={v => set({ lang: v })} options={[
              { value: 'fr', label: 'Français', icon: FlagFR }, { value: 'en', label: 'English', icon: FlagGB },
            ]} />
          </div>
          {cfg.kind !== 'telegram' && (
            <div className="space-y-1.5">
              <Label htmlFor="nf-url" className="gap-1.5"><Link2 className="size-3.5 text-muted-foreground" />{cfg.kind === 'ntfy' ? tr('Serveur ntfy', 'ntfy server') : tr('Adresse du webhook', 'Webhook URL')}</Label>
              <Input id="nf-url" value={cfg.url} placeholder={cfg.kind === 'ntfy' ? 'https://ntfy.sh' : 'https://…'} onChange={e => set({ url: e.target.value })} />
            </div>
          )}
          {cfg.kind !== 'webhook' && (
            <div className="space-y-1.5">
              <Label htmlFor="nf-topic" className="gap-1.5"><Hash className="size-3.5 text-muted-foreground" />{cfg.kind === 'ntfy' ? tr('Sujet (secret)', 'Topic (secret)') : tr('Identifiant du chat', 'Chat id')}</Label>
              <Input id="nf-topic" value={cfg.topic} autoComplete="off" onChange={e => set({ topic: e.target.value })} />
            </div>
          )}
          {cfg.kind === 'telegram' && (
            <div className="space-y-1.5">
              <Label htmlFor="nf-token" className="gap-1.5"><KeyRound className="size-3.5 text-muted-foreground" />{tr('Jeton du bot', 'Bot token')}</Label>
              <Input id="nf-token" type="password" value={cfg.token} autoComplete="off" onChange={e => set({ token: e.target.value })} />
            </div>
          )}
        </div>
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {st.kinds.map(k => (
            <label key={k} className="flex items-center gap-2 text-xs"><Checkbox checked={cfg.events.includes(k)} onCheckedChange={() => toggleKind(k)} />{KIND_LABEL(k)}</label>
          ))}
        </div>
        {st.lastErr && <p className="text-xs text-destructive">{tr('Dernier envoi échoué : ', 'Last send failed: ')}{st.lastErr}</p>}
        {st.lastOk && !st.lastErr && <p className="text-xs text-muted-foreground">{tr('Dernier envoi réussi à ', 'Last successful send at ')}{new Date(st.lastOk * 1000).toLocaleTimeString(locale())}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={test}>{tr('Envoyer un essai', 'Send a test')}</Button>
          {dirty && <Button onClick={save}>{tr('Enregistrer', 'Save')}</Button>}
        </div>
      </CardContent>
    </Card>
  )
}

/** Une adresse est « en cours d'usage » si le mobile l'a utilisée dans cette fenêtre (s). */
const IN_USE_WITHIN = 120

/** Accès mobile : interrupteur général, un interrupteur par adresse, et l'état d'usage de chacune. */
function MobileCard() {
  useLang()
  const [st, setSt] = useState<MobileState | null>(null)
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const load = () => { api.mobileLink().then(r => { const s: MobileState = { enabled: r.enabled ?? true, links: r.links ?? [], urls: r.urls ?? [] }; setSt(s); setNow(Math.floor(Date.now() / 1000)) }).catch(() => setSt({ enabled: true, links: [], urls: [] })) }
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load() }, 5000); return () => clearInterval(t) }, [])
  const save = async (enabled: boolean, disabled: string[]) => { try { setSt(await api.setMobile(enabled, disabled)) } catch (e) { err(e) } }
  const copy = (u: string) => { void navigator.clipboard?.writeText(u).then(() => toast.success(tr('Lien copié', 'Link copied'))) }
  const off = st?.links.filter(l => !l.enabled).map(l => l.host) ?? []
  const real = st?.links.filter(l => !l.virtual) ?? []
  const virt = st?.links.filter(l => l.virtual) ?? []
  /** Une ligne d'adresse : interrupteur, lien, nom de la carte, état d'usage, copie. */
  const row = (l: MobileLink) => {
    const s = status(l)
    const Icon = s.icon
    return (
      <div key={l.url} className={cn('flex flex-wrap items-center gap-3 border p-2', (!st?.enabled || !l.enabled) && 'opacity-60')}>
        <Switch size="sm" checked={l.enabled} disabled={!st?.enabled} aria-label={tr('Activer cette adresse', 'Enable this address')} onCheckedChange={v => toggleLink(l.host, v)} />
        <div className="mr-auto min-w-0">
          <code className="break-all text-xs">{l.url}</code>
          {l.iface && <span className="ml-2 text-xs text-muted-foreground">({l.iface})</span>}
          <span className={cn('mt-0.5 flex items-center gap-1.5 text-xs', s.tone)}><Icon className="size-3.5 shrink-0" aria-hidden />{s.text}</span>
        </div>
        <Button size="sm" variant="outline" disabled={!st?.enabled || !l.enabled} onClick={() => copy(l.url)}><Copy />{tr('Copier', 'Copy')}</Button>
      </div>
    )
  }
  const toggleLink = (host: string, on: boolean) => void save(st?.enabled ?? true, on ? off.filter(h => h !== host) : [...off, host])

  /** Icône + texte d'état d'une adresse : coupée, en cours, utilisée avant, jamais utilisée. */
  const status = (l: MobileLink) => {
    if (!st?.enabled || !l.enabled) return { icon: ShieldOff, tone: 'text-muted-foreground', text: tr('Désactivée', 'Disabled') }
    if (l.lastSeen === undefined) return { icon: CircleDashed, tone: 'text-muted-foreground', text: tr('Jamais utilisée depuis le démarrage du serveur', 'Never used since the server started') }
    const age = Math.max(0, now - l.lastSeen)
    if (age <= IN_USE_WITHIN) return { icon: Radio, tone: 'text-ok', text: tr('En cours d’utilisation', 'In use now') }
    return { icon: History, tone: 'text-warn', text: tr(`Utilisée il y a ${fmtDuration(age)}`, `Last used ${fmtDuration(age)} ago`) }
  }

  return (
    <Card>
      <CardHeader>
        <Title icon={Smartphone}>{tr('Accès mobile', 'Mobile access')}</Title>
        <CardDescription>
          {tr('Ouvre l’un de ces liens sur ton téléphone (connecté au même Wi-Fi), saisis ton PIN, puis « Ajouter à l’écran d’accueil ». Tu peux y valider les demandes, lancer un mode invité, une pause d’internet ou la concentration.',
            'Open one of these links on your phone (same Wi-Fi), enter your PIN, then “Add to home screen”. You can approve requests, start guest mode, an internet pause or focus mode.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {st === null && <p className="text-xs text-muted-foreground">…</p>}
        {st && (
          <>
            <label className="flex items-center gap-3 text-sm"><Switch checked={st.enabled} onCheckedChange={v => void save(v, off)} />{tr('Accès mobile activé', 'Mobile access enabled')}</label>
            {real.length === 0 && virt.length === 0 && <p className="text-xs text-muted-foreground">{tr('Aucune adresse réseau trouvée : le serveur écoute-t-il sur 0.0.0.0 ?', 'No network address found: is the server listening on 0.0.0.0?')}</p>}
            {real.map(row)}
            {/* Adresses injoignables depuis un téléphone (cartes de machines virtuelles) : repliées par défaut, utiles aux VM de ce PC. */}
            {virt.length > 0 && (
              <details className="group border">
                <summary className="flex cursor-pointer items-center gap-2 p-2 text-xs text-muted-foreground">
                  <Layers className="size-3.5 shrink-0" aria-hidden />
                  {tr(`${virt.length} adresse${virt.length > 1 ? 's' : ''} de machine virtuelle (pour les VM de ce PC, pas pour le téléphone)`, `${virt.length} virtual-machine address${virt.length > 1 ? 'es' : ''} (for this PC’s VMs, not for the phone)`)}
                  <ChevronDown className="ml-auto size-3.5 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <div className="space-y-3 border-t p-2">{virt.map(row)}</div>
              </details>
            )}
            <p className="text-xs text-muted-foreground">
              {tr('Désactiver une adresse retire ce point d’entrée ; le PIN reste la vraie protection. Hors de la maison : passe par un VPN privé (Tailscale, WireGuard) plutôt que d’exposer le serveur sur internet.',
                'Disabling an address removes that entry point; the PIN remains the real protection. Away from home: use a private VPN (Tailscale, WireGuard) rather than exposing the server to the internet.')}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}

const mb = (n: number) => `${(n / 1048576).toFixed(1)} Mo`

/** Santé du système : serveur, base, sauvegarde, et pour chaque enfant l'âge de la dernière mesure. */
function HealthCard() {
  useLang()
  const [h, setH] = useState<Health | null>(null)
  useEffect(() => { const load = () => api.health().then(setH).catch(() => undefined); load(); const t = setInterval(() => { if (!document.hidden) load() }, 10_000); return () => clearInterval(t) }, [])
  if (!h) return null
  const backupAge = h.lastBackup ? Math.floor(Date.now() / 1000) - h.lastBackup : 0
  return (
    <Card>
      <CardHeader><Title icon={Activity}>{tr('Santé du système', 'System health')}</Title></CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
          <div><dt className="text-muted-foreground">{tr('Serveur actif depuis', 'Server up for')}</dt><dd>{fmtDuration(h.uptimeSec)}</dd></div>
          <div><dt className="text-muted-foreground">{tr('Base de données', 'Database')}</dt><dd>{mb(h.dbBytes)} (+ {mb(h.walBytes)} WAL)</dd></div>
          <div><dt className="text-muted-foreground">{tr('Dernière sauvegarde', 'Last backup')}</dt><dd className={cn(!h.lastBackup || backupAge > 2 * 86400 ? 'text-hot' : '')}>{h.lastBackup ? tr(`il y a ${fmtDuration(backupAge)}`, `${fmtDuration(backupAge)} ago`) : tr('aucune', 'none')}</dd></div>
          <div><dt className="text-muted-foreground">{tr('Mémoire du serveur', 'Server memory')}</dt><dd>{h.mem.allocMb} Mo · {h.mem.goroutines} tâches</dd></div>
        </dl>
        <ul className="divide-y text-xs">
          {h.children.map(c => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className={cn('size-2', c.state === 'offline' || c.late ? 'bg-hot' : c.state === 'unknown' ? 'bg-muted-foreground' : 'bg-ok')} aria-hidden />
              <strong className="mr-auto">{c.name}</strong>
              <span className="text-muted-foreground">{c.seenAt ? tr(`dernière mesure il y a ${fmtDuration(c.ageSec)} (cadence ${c.cadenceSec} s)`, `last sample ${fmtDuration(c.ageSec)} ago (every ${c.cadenceSec} s)`) : tr('aucune mesure depuis le démarrage du serveur', 'no sample since the server started')}</span>
              <span className="text-muted-foreground">{c.devices} {tr(c.devices > 1 ? 'postes' : 'poste', c.devices > 1 ? 'computers' : 'computer')}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          {h.notify.enabled ? (h.notify.lastErr ? tr('Notifications : dernier envoi en échec.', 'Notifications: last send failed.') : tr('Notifications actives.', 'Notifications on.')) : tr('Notifications désactivées.', 'Notifications off.')}
        </p>
      </CardContent>
    </Card>
  )
}

const SERVICE_TEXT = (s: ServiceState | null) => ({
  running: tr('Service en marche', 'Service running'), stopped: tr('Service installé, arrêté', 'Service installed, stopped'), pending: tr('Service en transition…', 'Service changing state…'),
  absent: tr('Service non installé', 'Service not installed'), unknown: tr('État inconnu', 'Unknown state'),
} as Record<string, string>)[s ?? 'unknown']

/**
 * Serveur : service Windows installable / désinstallable d'ici (Windows demande un administrateur : UAC), ou démarrage
 * de secours à l'ouverture de l'app. Le service démarre avec Windows, même sans session ouverte, et redémarre après un plantage.
 * IMPORTANT : ne marche que si l'app parent tourne sur le même PC que le serveur.
 */
function ServerCard() {
  useLang()
  const inApp = canLaunch()
  const [state, setState] = useState<ServiceState | null>(null)
  const [lan, setLan] = useState(true)
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState(autoServer.enabled)
  const [path, setPath] = useState(autoServer.path)
  const [defPath, setDefPath] = useState('')
  // Le chemin par défaut est POSÉ dans le champ (et mémorisé) tant que rien n'a été choisi : le champ n'est jamais vide.
  useEffect(() => {
    if (!inApp) return
    void serverDefaultPath().then(d => { setDefPath(d); if (!autoServer.path) { autoServer.path = d; setPath(d) } }).catch(() => undefined)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const setServerPath = (v: string) => { setPath(v); autoServer.path = v }
  const browse = async () => {
    try { const p = await pickServerFile(path || defPath); if (p) setServerPath(p) } catch (e) { err(e) }
  }
  const load = () => { if (inApp) serverServiceStatus().then(setState).catch(() => setState('unknown')) }
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load() }, 3000); return () => clearInterval(t) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (action: 'install' | 'uninstall' | 'start' | 'stop') => {
    setBusy(true)
    try { toast.success(await serverService(action, lan)); load() } catch (e) { err(e) }
    setBusy(false)
  }
  const installed = state === 'running' || state === 'stopped' || state === 'pending'
  const dot = state === 'running' ? 'bg-ok' : state === 'stopped' ? 'bg-hot' : 'bg-muted-foreground'
  return (
    <Card>
      <CardHeader>
        <Title icon={Server}>{tr('Serveur', 'Server')}</Title>
        <CardDescription>
          {tr('Le serveur doit tourner en permanence pour que le suivi et les blocages fonctionnent. En service Windows, il démarre avec l’ordinateur, même sans session ouverte, et redémarre seul après un plantage.',
            'The server must run all the time for tracking and blocking to work. As a Windows service it starts with the computer, even with no one signed in, and restarts itself after a crash.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!inApp && <p className="text-xs text-muted-foreground">{tr('La gestion du service n’est disponible que dans l’application Seuranta, sur l’ordinateur qui héberge le serveur.', 'Service management is only available in the Seuranta app, on the computer hosting the server.')}</p>}
        {inApp && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('size-2.5 shrink-0', dot)} aria-hidden />
              <span className="mr-auto">{SERVICE_TEXT(state)}</span>
              {!installed && <Button size="sm" disabled={busy} onClick={() => void run('install')}><Download />{tr('Installer le service', 'Install service')}</Button>}
              {installed && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('install')}><Download />{tr('Mettre à jour', 'Update')}</Button>}
              {state === 'stopped' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('start')}><Play />{tr('Démarrer', 'Start')}</Button>}
              {state === 'running' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('stop')}><Square />{tr('Arrêter', 'Stop')}</Button>}
              {installed && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('uninstall')}><Trash2 />{tr('Désinstaller', 'Uninstall')}</Button>}
            </div>
            <label className="flex items-center gap-3 text-sm"><Switch checked={lan} onCheckedChange={setLan} />{tr('Accessible depuis le réseau (PC des enfants, téléphone)', 'Reachable from the network (children’s PCs, phone)')}</label>
            <p className="text-xs text-muted-foreground">
              {tr('Chaque action ouvre la demande d’identifiants administrateur de Windows. Le serveur doit être dans C:/ProgramData/Seuranta (install.cmd -Role Server l’y copie) ; la base de données est conservée à la désinstallation. Installer un service remplace l’ancienne tâche planifiée « SeurantaServer ».',
                'Each action opens Windows’ administrator prompt. The server must be in C:/ProgramData/Seuranta (install.cmd -Role Server copies it there); the database is kept on uninstall. Installing the service replaces the old “SeurantaServer” scheduled task.')}
            </p>
            <div className="space-y-2 border-t pt-3">
              <label className="flex items-center gap-3 text-sm"><Switch checked={auto} onCheckedChange={v => { setAuto(v); autoServer.enabled = v }} />{tr('Démarrage de secours : lancer le serveur à l’ouverture de cette app s’il ne répond pas', 'Fallback: start the server when this app opens if it does not respond')}</label>
              {auto && (
                <div className="space-y-1.5">
                  <Label htmlFor="srv-path">{tr('Chemin de seuranta-server.exe', 'Path to seuranta-server.exe')}</Label>
                  <div className="flex max-w-xl items-center gap-2">
                    <Input id="srv-path" value={path} onChange={e => setServerPath(e.target.value)} />
                    <Button variant="outline" onClick={() => void browse()}><FolderOpen />{tr('Parcourir…', 'Browse…')}</Button>
                    <Button variant="outline" disabled={!defPath || path === defPath} onClick={() => setServerPath(defPath)}><RotateCcw />{tr('Par défaut', 'Default')}</Button>
                  </div>
                </div>
              )}
              <p className="text-xs text-muted-foreground">{tr('Le serveur s’arrête avec Windows ou s’il plante : sans service, les PC des enfants ne sont plus suivis tant que cette app reste fermée.', 'Without the service the server stops with Windows or on a crash: the children’s PCs are no longer tracked while this app stays closed.')}</p>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function LanguageCard() {
  const lang = useLang()
  return (
    <Card>
      <CardHeader><Title icon={Languages}>{tr('Langue', 'Language')}</Title></CardHeader>
      <CardContent className="space-y-2">
        <div className="flex gap-2">
          {(['fr', 'en'] as const).map(l => { const Flag = FLAG[l]; return <Button key={l} variant={lang === l ? 'default' : 'outline'} onClick={() => setLang(l)}><Flag />{l === 'fr' ? 'Français' : 'English'}</Button> })}
        </div>
        <p className="text-xs text-muted-foreground">{getLang() === 'en' ? 'The interface is translated into French and English; messages sent by the server and the agent (alerts, errors) remain in French.' : 'L’interface est traduite en français et en anglais ; les messages envoyés par le serveur et l’agent (alertes, erreurs) restent en français.'}</p>
      </CardContent>
    </Card>
  )
}

export default function SettingsPage() {
  return (
    <>
      <LanguageCard />
      <ServerCard />
      <NotifyCard />
      <MobileCard />
      <HealthCard />
    </>
  )
}
