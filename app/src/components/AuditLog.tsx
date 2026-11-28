import { ScrollText } from 'lucide-react'
import { RefreshButton, Title } from '@/components/stats'
import { Card, CardAction, CardContent, CardHeader } from '@/components/ui/card'
import type { Child } from '@/lib/api'
import { api } from '@/lib/api'
import { usePoll } from '@/lib/usePoll'
import { tr, lazy, locale } from '@/lib/i18n'

/** Ce que veut dire chaque modification du journal (clé = route côté serveur, cf. api/parents.go). */
const LABEL: Record<string, string> = lazy(() => ({
  'PUT /api/children/{id}/limits': tr('a modifié les quotas', 'changed the quotas'),
  'PUT /api/children/{id}/bedtime': tr('a modifié les horaires de nuit', 'changed the night hours'),
  'PUT /api/children/{id}/rules': tr('a modifié les règles à la limite atteinte', 'changed the rules for when the limit is reached'),
  'PUT /api/children/{id}/sync-interval': tr('a changé la cadence d’enregistrement', 'changed the recording interval'),
  'PUT /api/children/{id}/app-limits': tr('a modifié un quota d’application', 'changed an application quota'),
  'PUT /api/children/{id}/app-categories': tr('a reclassé une application', 're-filed an application'),
  'PUT /api/children/{id}/focus': tr('a modifié le mode concentration', 'changed the focus mode'),
  'POST /api/children/{id}/focus/start': tr('a lancé ou arrêté la concentration', 'started or stopped focus'),
  'POST /api/children/{id}/totp/setup': tr('a configuré la double authentification', 'set up two-factor authentication'),
  'PUT /api/children/{id}/shared-budget': tr('a modifié le quota partagé', 'changed the shared quota'),
  'PUT /api/children/{id}/break-reminder': tr('a modifié le rappel de pause', 'changed the break reminder'),
  'PUT /api/children/{id}/insights': tr('a modifié les alertes d’usage', 'changed the usage alerts'),
  'PUT /api/children/{id}/profile': tr('a modifié le profil', 'changed the profile'),
  'POST /api/exceptions': tr('a ajouté une exception au calendrier', 'added a calendar exception'),
  'DELETE /api/exceptions/{id}': tr('a supprimé une exception du calendrier', 'removed a calendar exception'),
  'PUT /api/children/{id}/gate': tr('a modifié l’écran d’accès', 'changed the access screen'),
  'POST /api/children/{id}/gate/approve': tr('a validé ou retiré l’accès au PC', 'approved or revoked PC access'),
  'PUT /api/children/{id}/gate/pin': tr('a défini ou retiré le PIN d’accès', 'set or removed the access PIN'),
  'POST /api/children/{id}/gate/code': tr('a créé un code d’accès', 'created an access code'),
  'POST /api/requests/{id}/decide': tr('a répondu à une demande de temps', 'answered a time request'),
  'POST /api/children': tr('a ajouté un enfant', 'added a child'),
  'DELETE /api/children/{id}': tr('a supprimé un enfant', 'deleted a child'),
  'POST /api/parents': tr('a ajouté un compte parent', 'added a parent account'),
  'DELETE /api/parents/{id}': tr('a supprimé un compte parent', 'removed a parent account'),
}))
const label = (a: string) => LABEL[a] ?? tr(`a modifié un réglage (${a.replace(/^[A-Z]+ \/api\//, '')})`, `changed a setting (${a.replace(/^[A-Z]+ \/api\//, '')})`)

const fmt = lazy(() => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))

/** Journal des modifications : qui a changé quoi, et quand (90 jours). */
export default function AuditLog({ children, refreshMs }: { children: Child[]; refreshMs: number }) {
  const log = usePoll(() => api.audit(), refreshMs, [], 'audit')
  const nameOf = (id: number) => children.find(c => c.id === id)?.name
  const rows = log.data ?? []
  return (
    <Card>
      <CardHeader><Title icon={ScrollText}>{tr('Journal des modifications', 'Change log')}</Title><CardAction><RefreshButton onClick={log.reload} /></CardAction></CardHeader>
      <CardContent>
        {rows.length === 0 ? <p className="text-muted-foreground">{tr('Aucune modification enregistrée pour le moment.', 'No change recorded yet.')}</p> : (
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
