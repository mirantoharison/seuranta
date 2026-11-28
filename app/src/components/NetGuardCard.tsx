import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Download, KeyRound, ShieldAlert, Trash2, X } from 'lucide-react'
import { Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { api, store, type Child, type NetGuard } from '@/lib/api'
import { tr, useLang } from '@/lib/i18n'
import { canLaunch, netguardSetup } from '@/lib/launch'
import { cn } from '@/lib/utils'

/** Au-delà de cet âge (s) sans interrogation, l'assistant est considéré absent (il interroge toutes les 5 s). */
const ALIVE_WITHIN = 20

/**
 * Assistant réseau d'un enfant : état (présent / absent), autorisation de la pause d'internet, et les deux commandes à
 * coller dans PowerShell, EN ADMINISTRATEUR, sur le PC de l'enfant (installation / retrait). IMPORTANT : l'app ne peut
 * pas l'installer à distance — créer une tâche SYSTEM exige un administrateur sur place, sinon quiconque détient le
 * jeton de l'enfant pourrait le faire aussi.
 */
export function NetGuardCard({ child }: { child: Child }) {
  useLang()
  const [g, setG] = useState<NetGuard | null>(null)
  const [server, setServer] = useState(store.server)
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const load = () => { api.netGuard(child.id).then(setG).catch(() => undefined); setNow(Math.floor(Date.now() / 1000)) }
  useEffect(() => {
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => clearInterval(t)
  }, [child.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // Adresse joignable depuis le PC de l'enfant : 127.0.0.1 ne l'est pas, on propose l'adresse réseau du serveur.
  useEffect(() => {
    if (!/127\.0\.0\.1|localhost/.test(store.server)) return
    api.mobileLink().then(r => { const u = r.urls[0]; if (u) setServer(u.replace(/\/m\/$/, '')) }).catch(() => undefined)
  }, [])

  if (!g) return null
  const alive = g.seenAt !== undefined && now - g.seenAt <= ALIVE_WITHIN
  const base = `.\\scripts\\install.ps1 -Role Agent -Protected -Server ${server} -Token ${child.token}`
  const uninstall = '.\\scripts\\install.ps1 -Role Agent -Protected -Uninstall'
  const copy = (text: string) => { void navigator.clipboard?.writeText(text).then(() => toast.success(tr('Commande copiée', 'Command copied'))) }
  const toggle = async (allowed: boolean) => { try { setG(await api.setNetGuard(child.id, allowed)) } catch (e) { toast.error((e as Error).message) } }

  return (
    <Card>
      <CardHeader>
        <Title icon={ShieldAlert}>{tr('Assistant réseau (pause d’internet)', 'Network helper (internet pause)')}</Title>
        <CardDescription>
          {tr('Petit programme système qui coupe internet quand tu lances une pause. Il s’installe une seule fois, en administrateur, sur le PC de l’enfant ; ensuite tout se règle ici.',
            'A small system program that cuts the internet when you start a pause. Install it once, as administrator, on the child’s PC; then everything is managed here.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className={cn('size-2.5 shrink-0', alive ? 'bg-ok' : 'bg-hot')} aria-hidden />
          <span className="mr-auto">
            {alive
              ? tr('Assistant actif', 'Helper running')
              : g.seenAt ? tr('Assistant injoignable', 'Helper not responding') : tr('Assistant non détecté', 'Helper not detected')}
            <span className="block text-xs text-muted-foreground">
              {g.seenAt ? tr(`dernière réponse il y a ${Math.max(0, now - g.seenAt)} s`, `last seen ${Math.max(0, now - g.seenAt)} s ago`) : tr('Il n’a pas encore contacté le serveur depuis son démarrage.', 'It has not contacted the server since it started.')}
              {g.pause.active && ` · ${tr('pause en cours', 'pause running')}`}
            </span>
          </span>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={g.allowed} onCheckedChange={v => void toggle(v)} />
            {tr('Pause d’internet autorisée', 'Internet pause allowed')}
          </label>
        </div>
        {!alive && g.allowed && <p className="text-xs text-warn">{tr('Une pause lancée maintenant ne coupera rien tant que l’assistant n’est pas installé.', 'A pause started now will cut nothing until the helper is installed.')}</p>}

        <div className="space-y-1.5">
          <Label htmlFor={`ng-server-${child.id}`}>{tr('Adresse du serveur vue depuis le PC de l’enfant', 'Server address as seen from the child’s PC')}</Label>
          <Input id={`ng-server-${child.id}`} className="h-7 max-w-sm" value={server} onChange={e => setServer(e.target.value.trim())} />
        </div>
        {[
          { title: tr('Installer ou mettre à jour', 'Install or update'), cmd: base },
          { title: tr('Désinstaller (agent protégé et assistant)', 'Uninstall (protected agent and helper)'), cmd: uninstall },
        ].map(({ title, cmd }) => (
          <div key={title} className="space-y-1">
            <div className="text-xs font-medium">{title}</div>
            <div className="flex items-center gap-2 border p-2"><code className="mr-auto break-all text-xs">{cmd}</code><Button size="sm" variant="outline" onClick={() => copy(cmd)}><Copy />{tr('Copier', 'Copy')}</Button></div>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          {tr('À coller dans PowerShell ouvert en administrateur, depuis le dossier de Seuranta sur le PC de l’enfant. La commande installe aussi l’agent protégé. Le jeton de l’enfant est dans la commande : ne la partage pas.',
            'Paste into PowerShell opened as administrator, from the Seuranta folder on the child’s PC. The command also installs the protected agent. The child’s token is in the command: do not share it.')}
        </p>
      </CardContent>
    </Card>
  )
}

/**
 * Écran enfant : installer / retirer l'assistant réseau, SOUS VALIDATION DU PARENT. Deux verrous : le code parent
 * (vérifié par le serveur, jamais conservé : le jeton reçu est jeté) puis l'UAC de Windows (identifiants administrateur).
 * IMPORTANT : le code parent n'est qu'un premier filtre côté interface ; seul l'UAC protège réellement le PC.
 */
export function NetGuardKid() {
  useLang()
  const [g, setG] = useState<NetGuard | null>(null)
  const [remove, setRemove] = useState<boolean | null>(null) // action en attente du code parent
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => { api.myNetGuard().then(setG).catch(() => undefined) }
  useEffect(() => {
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => clearInterval(t)
  }, [])
  if (!g) return null
  const alive = g.seenAt !== undefined && Math.floor(Date.now() / 1000) - g.seenAt <= ALIVE_WITHIN
  const inApp = canLaunch()
  const go = async (e: React.FormEvent) => {
    e.preventDefault()
    if (remove === null) return
    setBusy(true)
    try {
      await api.login(pin) // 401 « PIN incorrect » si ce n'est pas un code parent ; le jeton renvoyé n'est pas gardé
      setPin('')
      toast.info(tr('Code accepté. Windows va demander un administrateur…', 'Code accepted. Windows will ask for an administrator…'))
      toast.success(await netguardSetup(remove))
      setRemove(null)
      setTimeout(load, 3000)
    } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  return (
    <Card>
      <CardHeader>
        <Title icon={ShieldAlert}>{tr('Assistant réseau', 'Network helper')}</Title>
        <CardDescription>{tr('Il permet à tes parents de couper internet un moment (repas, devoirs). L’installer ou le retirer demande le code d’un parent, puis un administrateur de Windows.', 'It lets your parents pause the internet for a while (meals, homework). Installing or removing it needs a parent’s code, then a Windows administrator.')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-3">
          <span className={cn('size-2.5 shrink-0', alive ? 'bg-ok' : 'bg-muted-foreground')} aria-hidden />
          <span className="mr-auto">{alive ? tr('Installé et actif', 'Installed and running') : tr('Non installé', 'Not installed')}</span>
          {remove === null ? (
            <Button size="sm" className="h-[30px] min-h-[30px] max-h-[30px] box-border py-0 px-3" variant="outline" disabled={!inApp} onClick={() => setRemove(alive)}>{alive ? <Trash2 /> : <Download />}{alive ? tr('Retirer…', 'Remove…') : tr('Installer…', 'Install…')}</Button>
          ) : (
            // Le code parent et les deux boutons REMPLACENT « Installer… » dans la même ligne (même hauteur, 30 px).
            <form className="flex items-center gap-2" onSubmit={e => void go(e)}>
              <Input id="ng-pin" aria-label={tr('Code parent', 'Parent code')} placeholder={tr('Code parent', 'Parent code')} className="h-[30px] min-h-[30px] max-h-[30px] box-border py-0 w-44" type="password" autoComplete="off" autoFocus value={pin} onChange={e => setPin(e.target.value)} />
              <Button size="sm" className="h-[30px] min-h-[30px] max-h-[30px] box-border py-0 px-3 border-primary bg-clip-border" type="submit" disabled={busy || pin.length < 4}>{remove ? <Trash2 /> : <KeyRound />}{remove ? tr('Retirer', 'Remove') : tr('Installer', 'Install')}</Button>
              <Button size="sm" className="h-[30px] min-h-[30px] max-h-[30px] box-border py-0 px-3" type="button" variant="outline" disabled={busy} onClick={() => { setRemove(null); setPin('') }}><X />{tr('Annuler', 'Cancel')}</Button>
            </form>
          )}
        </div>
        {!inApp && <p className="text-xs text-muted-foreground">{tr('Disponible uniquement dans l’application Seuranta.', 'Only available in the Seuranta app.')}</p>}
      </CardContent>
    </Card>
  )
}
