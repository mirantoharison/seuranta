import { ScrollText } from 'lucide-react'
import { RefreshButton, Title } from '@/components/stats'
import { Card, CardAction, CardContent, CardHeader } from '@/components/ui/card'
import type { Child } from '@/lib/api'
import { api } from '@/lib/api'
import { usePoll } from '@/lib/usePoll'

/** Ce que veut dire chaque modification du journal (clé = route côté serveur, cf. api/parents.go). */
const LABEL: Record<string, string> = {
  'PUT /api/children/{id}/limits': 'a modifié les quotas',
  'PUT /api/children/{id}/bedtime': 'a modifié les horaires de nuit',
  'PUT /api/children/{id}/rules': 'a modifié les règles à la limite atteinte',
  'PUT /api/children/{id}/sync-interval': 'a changé la cadence d’enregistrement',
  'PUT /api/children/{id}/app-limits': 'a modifié un quota d’application',
  'PUT /api/children/{id}/app-categories': 'a reclassé une application',
  'PUT /api/children/{id}/focus': 'a modifié le mode concentration',
  'POST /api/children/{id}/focus/start': 'a lancé ou arrêté la concentration',
  'POST /api/children/{id}/totp/setup': 'a configuré la double authentification',
  'PUT /api/children/{id}/shared-budget': 'a modifié le quota partagé',
  'PUT /api/children/{id}/break-reminder': 'a modifié le rappel de pause',
  'PUT /api/children/{id}/insights': 'a modifié les alertes d’usage',
  'PUT /api/children/{id}/profile': 'a modifié le profil',
  'POST /api/exceptions': 'a ajouté une exception au calendrier',
  'DELETE /api/exceptions/{id}': 'a supprimé une exception du calendrier',
  'PUT /api/children/{id}/gate': 'a modifié l’écran d’accès',
  'POST /api/children/{id}/gate/approve': 'a validé ou retiré l’accès au PC',
  'PUT /api/children/{id}/gate/pin': 'a défini ou retiré le PIN d’accès',
  'POST /api/children/{id}/gate/code': 'a créé un code d’accès',
  'POST /api/requests/{id}/decide': 'a répondu à une demande de temps',
  'POST /api/children': 'a ajouté un enfant',
  'DELETE /api/children/{id}': 'a supprimé un enfant',
  'POST /api/parents': 'a ajouté un compte parent',
  'DELETE /api/parents/{id}': 'a supprimé un compte parent',
}
const label = (a: string) => LABEL[a] ?? `a modifié un réglage (${a.replace(/^[A-Z]+ \/api\//, '')})`

const fmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Journal des modifications : qui a changé quoi, et quand (90 jours). */
export default function AuditLog({ children, refreshMs }: { children: Child[]; refreshMs: number }) {
  const log = usePoll(() => api.audit(), refreshMs, [], 'audit')
  const nameOf = (id: number) => children.find(c => c.id === id)?.name
  const rows = log.data ?? []
  return (
    <Card>
      <CardHeader><Title icon={ScrollText}>Journal des modifications</Title><CardAction><RefreshButton onClick={log.reload} /></CardAction></CardHeader>
      <CardContent>
        {rows.length === 0 ? <p className="text-muted-foreground">Aucune modification enregistrée pour le moment.</p> : (
          <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
            {rows.map(e => (
              <li key={e.id} className="flex items-start gap-3 py-2">
                <span className="w-32 shrink-0 tabular-nums text-muted-foreground">{fmt.format(new Date(e.ts * 1000))}</span>
                <span><strong>{e.actor}</strong> {label(e.action)}{nameOf(e.childId) && <> · {nameOf(e.childId)}</>}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
