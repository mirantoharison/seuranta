import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowLeft, BedDouble, CalendarPlus, Camera, Copy, Hash, History, Hourglass, LayoutGrid, Radio, RefreshCw, ShieldCheck, Timer, TrendingUp, Trash2, TriangleAlert, User } from 'lucide-react'
import ChildAvatar from '@/components/ChildAvatar'
import ConnectionBox from '@/components/ConnectionBox'
import DevicesCard from '@/components/Devices'
import { NetGuardCard } from '@/components/NetGuardCard'
import LimitsSummary from '@/components/LimitsSummary'
import LiveStatus from '@/components/LiveStatus'
import { LimitsTab } from '@/components/LimitsTab'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AppIcon, AppsList, EventList, Tile, Title, label } from '@/components/stats'
import PageTabs, { type PageTab } from '@/components/PageTabs'
import { TabsContent } from '@/components/ui/tabs'
import { api, type Child } from '@/lib/api'
import { fmtDuration, hhmm } from '@/lib/format'
import { bedSummary } from '@/lib/schedule'
import { photoToDataUrl } from '@/lib/image'
import { usePoll } from '@/lib/usePoll'

const err = (e: unknown) => toast.error((e as Error).message)

/** « il y a 3 min » à partir d'un écart en secondes. */
function agoText(sec: number) {
  if (sec < 10) return "à l'instant"
  if (sec < 60) return `il y a ${Math.floor(sec)} s`
  if (sec < 3600) return `il y a ${Math.floor(sec / 60)} min`
  if (sec < 86400) return `il y a ${Math.floor(sec / 3600)} h`
  return `il y a ${Math.floor(sec / 86400)} j`
}

/** Informations de la fiche : état en direct, chiffres du jour, réglages utiles, applis et activité récente. */
function ChildInfo({ child }: { child: Child }) {
  // Même clé de cache que la carte de la page Enfants et l'Aperçu : affichage immédiat, puis mise à jour.
  const ov = usePoll(() => api.overview(child.id), 30_000, [child.id], `overview:${child.id}`)
  const o = ov.data
  if (!o) return <p className="text-muted-foreground">{ov.error ?? 'Chargement…'}</p>

  const today = o.week[o.week.length - 1]?.seconds ?? 0
  const prev = o.week.slice(0, -1).filter(d => d.seconds > 0)
  const avg = prev.length ? prev.reduce((a, d) => a + d.seconds, 0) / prev.length : 0
  const main = [...o.categories].sort((a, b) => b.usedSec - a.usedSec)[0]
  const live = o.live
  const lastSeen = live.seenAt ? agoText(Math.max(0, o.serverNow - live.seenAt)) : null
  const events = o.events ?? []
  const now = new Date(o.serverNow * 1000)

  return (
    <>
      <Card>
        <CardHeader>
          <Title icon={Radio}>État</Title>
          <CardDescription className="flex flex-wrap items-center gap-2">
            <LiveStatus live={live} serverNow={o.serverNow} />
            {live.state === 'counting' && live.exe && <span className="flex items-center gap-1.5"><AppIcon exe={live.exe} />{live.exe}</span>}
            {lastSeen && <span>· dernière mesure {lastSeen}</span>}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Tile icon={Timer} title="Aujourd’hui" value={fmtDuration(today)} hint={main && main.usedSec > 0 ? `surtout : ${label(main.category)}` : undefined} />
            <Tile icon={TrendingUp} title="Moyenne (jours passés)" value={avg > 0 ? fmtDuration(avg) : '—'} hint={prev.length ? `sur ${prev.length} jour${prev.length > 1 ? 's' : ''}` : 'pas encore de données'} />
            <Tile icon={LayoutGrid} title="Applications" value={String(o.apps.length)} hint="utilisées aujourd’hui" />
            <Tile icon={BedDouble} title="Coucher" value={bedSummary(child)} />
            <Tile icon={RefreshCw} title="Enregistrement" value={`toutes les ${child.syncSec} s`} hint="cadence d’envoi de l’agent" />
            <Tile icon={CalendarPlus} title="Ajouté le" value={child.createdAt ? new Date(child.createdAt * 1000).toLocaleDateString('fr-FR', { dateStyle: 'medium' }) : '—'} />
          </div>
        </CardContent>
      </Card>

      {/* Quotas et nuits de semaine / week-end : lecture ; le réglage se fait dans l'onglet Limites. */}
      <LimitsSummary child={o.child} limitsAll={o.limitsAll} now={now} title="Limites : semaine et week-end"
        description={`Les quotas et les horaires de nuit de ${o.child.name} selon le jour. Pour les modifier : onglet Limites.`} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><Title icon={LayoutGrid}>Applications du jour</Title></CardHeader>
          <CardContent><AppsList apps={o.apps} secs={false} limit={5} /></CardContent>
        </Card>
        <Card>
          <CardHeader><Title icon={History}>Dernière activité</Title></CardHeader>
          <CardContent>
            {events.length > 0 ? <EventList events={events.slice(0, 20)} hhmm={hhmm} className="max-h-64" /> : <p className="text-muted-foreground">Aucun événement pour le moment.</p>}
          </CardContent>
        </Card>
      </div>
    </>
  )
}

/** Onglet Général : portrait et prénom. La photo n'est enregistrée qu'avec le bouton, comme le prénom. */
function GeneralTab({ child, onChange }: { child: Child; onChange: () => void }) {
  const [name, setName] = useState(child.name)
  const [photo, setPhoto] = useState(child.photo ?? '')
  const file = useRef<HTMLInputElement>(null)
  const dirty = name.trim() !== child.name || photo !== (child.photo ?? '')

  const pick = async (f?: File) => {
    if (!f) return
    try { setPhoto(await photoToDataUrl(f)) } catch (e) { err(e) }
  }
  const save = async () => {
    try { await api.setProfile(child.id, name.trim(), photo); toast.success('Profil enregistré'); onChange() } catch (e) { err(e) }
  }

  return (
    <>
    <Card>
      <CardHeader><CardTitle>Profil</CardTitle><CardDescription>Le prénom sert aussi à la connexion par application d’authentification.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <ChildAvatar name={name || child.name} photo={photo} className="size-24 text-4xl" />
          <div className="space-y-2">
            <input ref={file} type="file" accept="image/*" className="hidden" onChange={e => { void pick(e.target.files?.[0]); e.target.value = '' }} />
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => file.current?.click()}><Camera />{photo ? 'Changer la photo' : 'Ajouter une photo'}</Button>
              {photo && <Button variant="ghost" size="sm" onClick={() => setPhoto('')}>Retirer</Button>}
            </div>
            <p className="text-muted-foreground">La photo est recadrée en carré et réduite : elle reste sur ton serveur.</p>
          </div>
        </div>
        <div className="max-w-sm space-y-1.5">
          <Label htmlFor="child-name">Prénom</Label>
          <Input id="child-name" value={name} maxLength={40} onChange={e => setName(e.target.value)} />
        </div>
        <Button disabled={!dirty || !name.trim()} onClick={save}>Enregistrer</Button>
      </CardContent>
    </Card>
    <ChildInfo child={child} />
    <DevicesCard load={() => api.devices(child.id)} cacheKey={`devices:${child.id}`} />
    <NetGuardCard child={child} />
    </>
  )
}

/** Onglet Limites : même écran que la page Limites, mais pour CET enfant. */
function LimitsPane({ child }: { child: Child }) {
  const ov = usePoll(() => api.overview(child.id), 0, [child.id], `overview:${child.id}`)
  if (!ov.data) return <p className="text-muted-foreground">{ov.error ?? 'Chargement…'}</p>
  return <LimitsTab key={child.id} o={ov.data} onSaved={ov.reload} />
}

/** Onglet Connexion : le code permanent, puis l'état et la configuration des autres modes. */
function ConnectionTab({ child }: { child: Child }) {
  return (
    <Card>
      <CardHeader><CardTitle>Connexion de l’appareil</CardTitle><CardDescription>Trois façons de connecter l’appareil de {child.name} ; elles donnent toutes le même accès.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Hash className="size-4 text-muted-foreground" aria-hidden />
          <span className="font-medium">Code de l’appareil</span>
          <code className="bg-muted px-2 py-1">{child.token}</code>
          <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(child.token).then(() => toast.success('Copié'))}><Copy />Copier</Button>
        </div>
        <p className="text-muted-foreground">À saisir dans l’agent (config.json) et dans l’app enfant. Il reste toujours valable.</p>
        <ConnectionBox child={child} />
      </CardContent>
    </Card>
  )
}

/** Onglet Zone sensible : suppression définitive. */
function DangerTab({ child, onDeleted }: { child: Child; onDeleted: () => void }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const close = () => { setOpen(false); setTyped('') }
  const remove = async () => {
    try { await api.deleteChild(child.id); close(); onDeleted() } catch (e) { err(e) }
  }
  return (
    <Card className="border-destructive/40">
      <CardHeader><CardTitle>Supprimer {child.name}</CardTitle><CardDescription>Son historique, ses limites et ses modes de connexion sont effacés définitivement.</CardDescription></CardHeader>
      <CardContent><Button variant="destructive" onClick={() => setOpen(true)}><Trash2 />Supprimer cet enfant</Button></CardContent>
      {/* IMPORTANT : suppression définitive → il faut retaper le prénom, un simple « OK » se clique trop vite. */}
      <Dialog open={open} onOpenChange={o => { if (!o) close() }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer {child.name} ?</DialogTitle>
            <DialogDescription>Cette action est définitive. Retape son prénom pour confirmer.</DialogDescription>
          </DialogHeader>
          <Input value={typed} onChange={e => setTyped(e.target.value)} placeholder={child.name} aria-label="Prénom de l'enfant à supprimer" />
          <DialogFooter>
            <Button variant="outline" onClick={close}>Annuler</Button>
            <Button variant="destructive" disabled={typed.trim() !== child.name} onClick={remove}>Supprimer définitivement</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

const TABS: PageTab[] = [
  { value: 'general', label: 'Général', icon: User },
  { value: 'limits', label: 'Limites', icon: Hourglass },
  { value: 'connection', label: 'Connexion', icon: ShieldCheck },
  { value: 'danger', label: 'Zone sensible', icon: TriangleAlert },
]

/** Fiche d'un enfant : en-tête (portrait, prénom) puis onglets Général, Limites, Connexion et Zone sensible. */
export default function ChildEditor({ child, onBack, onChange }: { child: Child; onBack: () => void; onChange: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" aria-label="Retour aux enfants" title="Retour aux enfants" onClick={onBack}><ArrowLeft className="size-4" /></Button>
        <ChildAvatar name={child.name} photo={child.photo} />
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{child.name}</h2>
          <div className="text-muted-foreground">Modifier le profil, les limites et la connexion</div>
        </div>
      </div>

      <PageTabs items={TABS} defaultValue="general">
        <TabsContent value="general" className="space-y-4"><GeneralTab child={child} onChange={onChange} /></TabsContent>
        <TabsContent value="limits" className="space-y-4"><LimitsPane child={child} /></TabsContent>
        <TabsContent value="connection" className="space-y-4"><ConnectionTab child={child} /></TabsContent>
        <TabsContent value="danger" className="space-y-4"><DangerTab child={child} onDeleted={() => { onBack(); onChange() }} /></TabsContent>
      </PageTabs>
    </div>
  )
}
