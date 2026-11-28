import { ShieldAlert, Target } from 'lucide-react'
import { ACTIONS } from '@/components/RulesCard'
import { AppIcon, CatIcon, Title, label } from '@/components/stats'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { KIND_LABEL, rangeText } from '@/components/CalendarCard'
import type { AppLimitRow, DayException, FocusState, RulesBody, SharedBudget } from '@/lib/api'
import { fmtDuration } from '@/lib/format'
import { tr, lazy } from '@/lib/i18n'

/**
 * Ce qui se passe quand l'enfant atteint une limite — même règles que celles de ses parents (transparence) : action,
 * délai, paliers d'avertissement, applications toujours autorisées. Lecture seule.
 */
const DAY_NAME = lazy(() => [tr('dim', 'Sun'), tr('lun', 'Mon'), tr('mar', 'Tue'), tr('mer', 'Wed'), tr('jeu', 'Thu'), tr('ven', 'Fri'), tr('sam', 'Sat')])

export default function RulesSummary({ rules, appLimits = [], appCats = {}, focus, exceptions = [], shared }: { shared?: SharedBudget; exceptions?: DayException[]; rules?: RulesBody; appLimits?: AppLimitRow[]; appCats?: Record<string, string>; focus?: FocusState }) {
  if (!rules) return null
  return (
    <Card>
      <CardHeader>
        <Title icon={ShieldAlert}>{tr('Quand tu atteins une limite', 'When you reach a limit')}</Title>
        <CardDescription>{tr('Tu es toujours prévenu avant. Tu peux demander du temps en plus à tes parents depuis l’alerte.', 'You are always warned first. You can ask your parents for more time from the alert.')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
          {rules.rules.map(r => {
            const a = ACTIONS.find(x => x.id === r.action)
            return (
              <li key={r.category} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="flex w-44 items-center gap-2 font-medium"><CatIcon cat={r.category} className="size-5" />{label(r.category)}</span>
                <span className="flex flex-1 items-center gap-1.5">{a && <a.icon className="size-3.5 text-muted-foreground" aria-hidden />}{a?.label}
                  {r.action === 'lock' && r.pauseMin > 0 && ` (pause de ${r.pauseMin} min)`}
                </span>
                <span className="text-muted-foreground">
                  {r.graceMin > 0 ? tr(`après ${r.graceMin} min`, `after ${r.graceMin} min`) : tr('tout de suite', 'right away')}{r.escalate && r.action !== 'warn' && r.action !== 'minimize' ? tr(' · fenêtre réduite avant', '· window minimized first') : ''}
                  {r.warnAt.length > 0 && tr(` · prévenu à ${r.warnAt.join(', ')} min`, ` · warned at ${r.warnAt.join(', ')} min`)}
                </span>
              </li>
            )
          })}
        </ul>
        {shared?.enabled && shared.todayMin > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span>{tr('Budget partagé', 'Shared budget')}</span>
            {shared.categories.map(c => <span key={c} className="flex items-center gap-1 text-foreground"><CatIcon cat={c} className="size-3.5" />{label(c)}</span>)}
            <span className="tabular-nums">{tr(`: ${fmtDuration(shared.usedSec)} / ${fmtDuration(shared.todayMin * 60)} aujourd’hui, à répartir comme tu veux.`, `: ${fmtDuration(shared.usedSec)} / ${fmtDuration(shared.todayMin * 60)} today, to split as you like.`)}</span>
          </p>
        )}
        {exceptions.length > 0 && (
          <div className="space-y-1">
            <p className="font-medium">{tr('Jours spéciaux', 'Special days')}</p>
            <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
              {exceptions.map(e => <li key={e.id} className="flex flex-wrap gap-x-3 py-2"><span className="font-medium">{rangeText(e)}</span><span className="text-muted-foreground">{e.label && <>{e.label} · </>}{KIND_LABEL[e.kind]}</span></li>)}
            </ul>
          </div>
        )}
        {focus?.enabled && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Target className="size-4 shrink-0" aria-hidden />
            <span>{tr('Mode concentration (seulement les applications scolaires) : ', 'Focus mode (school applications only): ')}{[...focus.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => DAY_NAME[d]).join(', ')}{tr(`, de ${focus.start} à ${focus.end}.`, `, from ${focus.start} to ${focus.end}.`)}</span>
          </p>
        )}
        {appLimits.length > 0 && (
          <div className="space-y-1">
            <p className="font-medium">{tr('Quotas par application (aujourd’hui)', 'Per-application quotas (today)')}</p>
            <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
              {appLimits.map(l => (
                <li key={l.exe} className="flex items-center gap-3 py-2">
                  <AppIcon exe={l.exe} /><span className="flex-1 font-mono">{l.exe}.exe</span>
                  <span className="tabular-nums text-muted-foreground">{fmtDuration(l.usedSec)} / {fmtDuration(l.minutes * 60)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {Object.keys(appCats).length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span>{tr('Classées à la main :', 'Filed by hand:')}</span>
            {Object.entries(appCats).map(([e, c]) => <span key={e} className="flex items-center gap-1.5 border px-2 py-0.5 text-foreground"><AppIcon exe={e} />{e}<CatIcon cat={c} className="size-3.5" />{label(c)}</span>)}
          </div>
        )}
        {rules.exempt.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span>{tr('Toujours autorisées :', 'Always allowed:')}</span>
            {rules.exempt.map(e => <span key={e} className="flex items-center gap-1.5 border px-2 py-0.5 text-foreground"><AppIcon exe={e} />{e}</span>)}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
