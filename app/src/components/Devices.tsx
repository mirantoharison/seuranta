import { Laptop } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Title } from '@/components/stats'
import type { Device } from '@/lib/api'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'
import { tr, locale } from '@/lib/i18n'

/** Au-delà de cet âge (s), le poste n'a plus donné de nouvelles : l'agent s'annonce toutes les 5 min. */
const ONLINE_WITHIN = 12 * 60

function ago(sec: number) {
  if (sec < 60) return tr('à l\'instant', 'just now')
  if (sec < 3600) return `il y a ${Math.floor(sec / 60)} min`
  if (sec < 86400) return `il y a ${Math.floor(sec / 3600)} h`
  return `il y a ${Math.floor(sec / 86400)} j`
}

const gb = (mb: number) => `${Math.round(mb / 1024)} Go`
const date = (unix: number) => new Date(unix * 1000).toLocaleDateString(locale(), { dateStyle: 'medium' })

function DeviceRow({ d, now }: { d: Device; now: number }) {
  const online = now - d.lastSeen < ONLINE_WITHIN
  const machine = [d.maker, d.model].filter(Boolean).join(' · ')
  const hardware = [d.cpu, d.cores ? tr(`${d.cores} cœurs`, `${d.cores} cores`) : '', d.ramMb ? tr(`${gb(d.ramMb)} de mémoire`, `${gb(d.ramMb)} of memory`) : '', d.diskGb ? tr(`disque ${d.diskGb} Go`, `disk ${d.diskGb} GB`) : ''].filter(Boolean).join(' · ')
  return (
    <li className="space-y-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Laptop className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="font-semibold">{d.hostname || tr('Poste sans nom', 'Unnamed computer')}</span>
        {d.username && <span className="text-muted-foreground">({d.username})</span>}
        <Badge variant={online ? 'default' : 'secondary'}>{online ? tr('Connecté', 'Connected') : `Vu ${ago(now - d.lastSeen)}`}</Badge>
      </div>
      <div className="space-y-0.5 pl-6 text-muted-foreground">
        {machine && <div>{machine}</div>}
        {d.os && <div>{d.os}</div>}
        {hardware && <div>{hardware}</div>}
        <div className={cn('tabular-nums')}>{tr('Signature', 'Signature')}{' '}<code className="text-foreground">{d.sig}</code>{d.ip && <> · {d.ip}</>} · premier lancement le {date(d.firstSeen)}
        </div>
      </div>
    </li>
  )
}

/**
 * Postes d'où l'enfant se connecte avec l'agent (nom, système, matériel, signature). `load` = lecture
 * parent ou enfant : l'enfant voit exactement la même fiche que ses parents.
 */
export default function DevicesCard({ load, cacheKey, title = tr('Postes connectés', 'Connected computers'), description }: {
  load: () => Promise<Device[]>; cacheKey: string; title?: string; description?: string
}) {
  const res = usePoll(load, 60_000, [cacheKey], cacheKey)
  const list = res.data
  const now = Math.floor(Date.now() / 1000)
  return (
    <Card>
      <CardHeader>
        <Title icon={Laptop}>{title}</Title>
        <CardDescription>{description ?? tr('Les ordinateurs où l’agent est installé. La signature identifie le poste sans révéler son identifiant Windows.', 'The computers where the agent is installed. The signature identifies the computer without revealing its Windows identifier.')}</CardDescription>
      </CardHeader>
      <CardContent>
        {!list ? <p className="text-muted-foreground">{res.error ?? tr('Chargement…', 'Loading…')}</p>
          : list.length === 0 ? <p className="text-muted-foreground">{tr('Aucun poste déclaré pour le moment : l’agent s’annonce à son démarrage (mettre à jour l’agent si besoin).', 'No computer declared yet: the agent announces itself at startup (update the agent if needed).')}</p>
          : <ul className="divide-y divide-foreground/15">{list.map(d => <DeviceRow key={d.sig} d={d} now={now} />)}</ul>}
      </CardContent>
    </Card>
  )
}
