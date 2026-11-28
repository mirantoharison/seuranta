import { useState } from 'react'
import { BedDouble, CalendarRange, Hourglass, Sun, Timer } from 'lucide-react'
import DayTabs, { type DayTab } from '@/components/DayTabs'
import { CatIcon, Title, label } from '@/components/stats'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import type { Child } from '@/lib/api'
import { CATEGORIES, fmtDuration } from '@/lib/format'
import { hasWeekendBed, nightLength } from '@/lib/schedule'
import { cn } from '@/lib/utils'

const fmtLimit = (min: number) => fmtDuration(min * 60)

/**
 * Limites de l'enfant, semaine ET week-end, avec les mêmes onglets que l'écran parent : il voit à l'avance
 * de quoi demain est fait, exactement comme ses parents. N'affiche rien tant que rien ne diffère le week-end.
 * IMPORTANT : pour les quotas, le week-end = samedi et dimanche ; pour les nuits, ce sont celles du vendredi
 * et du samedi (une nuit appartient au jour où elle commence) — même règle que le serveur (cf. internal/api).
 */
export default function LimitsSummary({ child, limitsAll, now, title = 'Tes limites : semaine et week-end', description = 'Ce n’est pas pareil tous les jours : choisis un onglet pour voir ce qui t’attend.' }: {
  child: Child; limitsAll?: { week: Record<string, number>; weekend: Record<string, number> }; now: Date; title?: string; description?: string
}) {
  const quotasDiffer = !!child.limitsWe && !!limitsAll
  const nightsDiffer = hasWeekendBed(child)
  const todayQuotas: DayTab = [0, 6].includes(now.getDay()) ? 'weekend' : 'week'
  const todayNight: DayTab = [5, 6].includes(now.getDay()) ? 'weekend' : 'week'
  // Chaque section s'ouvre sur ce qui s'applique aujourd'hui (quotas) ou ce soir (nuit).
  const [quotaTab, setQuotaTab] = useState<DayTab>(todayQuotas)
  const [nightTab, setNightTab] = useState<DayTab>(todayNight)
  if (!quotasDiffer && !nightsDiffer) return null

  const limits = limitsAll?.[quotaTab === 'weekend' ? 'weekend' : 'week'] ?? {}
  const start = nightTab === 'weekend' ? child.bedWeStart! : child.bedStart
  const end = nightTab === 'weekend' ? child.bedWeEnd! : child.bedEnd
  const length = nightLength(start, end)

  return (
    <Card>
      <CardHeader>
        <Title icon={CalendarRange}>{title}</Title>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {quotasDiffer && (
          <section className="space-y-3" aria-label="Quotas">
            <div className="flex items-center gap-2 font-medium"><Hourglass className="size-4 text-muted-foreground" aria-hidden />Temps par jour</div>
            <DayTabs value={quotaTab} onChange={setQuotaTab} today={todayQuotas} todayLabel="aujourd’hui" ariaLabel="Quotas à afficher"
              weekDays="lundi au vendredi" weekendDays="samedi et dimanche" />
            <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
              {CATEGORIES.map(c => {
                const min = limits[c] ?? 0
                return (
                  <li key={c} className="flex items-center gap-2 py-2">
                    <CatIcon cat={c} className="size-5" />
                    <span className="mr-auto font-medium">{label(c)}</span>
                    <span className={cn('tabular-nums', min > 0 ? 'font-semibold' : 'text-muted-foreground')}>{min > 0 ? fmtLimit(min) : 'Aucune limite'}</span>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {nightsDiffer && (
          <section className="space-y-3" aria-label="Nuit">
            <div className="flex items-center gap-2 font-medium"><BedDouble className="size-4 text-muted-foreground" aria-hidden />Nuit</div>
            <DayTabs value={nightTab} onChange={setNightTab} today={todayNight} todayLabel="ce soir" ariaLabel="Horaires de nuit à afficher"
              weekDays="nuits du dimanche au jeudi" weekendDays="nuits du vendredi et du samedi" />
            {length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {([[BedDouble, 'Heure de coucher', start], [Sun, 'Heure de lever', end]] as const).map(([Icon, title, value]) => (
                  <div key={title} className="flex items-center gap-3 border p-2.5">
                    <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-muted-foreground">{title}</span>
                      <span className="text-lg font-semibold tabular-nums">{value}</span>
                    </span>
                  </div>
                ))}
              </div>
            ) : <p className="text-muted-foreground">Pas de verrouillage de nuit.</p>}
            {length > 0 && (
              <p className="flex items-center gap-1.5 text-muted-foreground"><Timer className="size-3.5 shrink-0" aria-hidden />Verrouillé pendant {fmtDuration(length * 60)}.</p>
            )}
          </section>
        )}
      </CardContent>
    </Card>
  )
}
