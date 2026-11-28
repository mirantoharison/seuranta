import { CalendarDays, PartyPopper } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

export type DayTab = 'week' | 'weekend'

/**
 * Onglets « Semaine / Week-end » (quotas comme nuits) : une icône par jeu de réglages, le sous-titre dit quels
 * jours sont concernés, et un badge repère celui qui s'applique aujourd'hui (ou ce soir pour les nuits).
 */
export default function DayTabs({ value, onChange, today, todayLabel, weekDays, weekendDays, ariaLabel }: {
  value: DayTab; onChange: (v: DayTab) => void; today: DayTab; todayLabel: string; weekDays: string; weekendDays: string; ariaLabel: string
}) {
  const tabs = [
    { id: 'week' as const, name: 'Semaine', days: weekDays, icon: CalendarDays },
    { id: 'weekend' as const, name: tr('Week-end', 'Weekend'), days: weekendDays, icon: PartyPopper },
  ]
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
      {tabs.map(t => {
        const active = value === t.id, Icon = t.icon
        return (
          <button key={t.id} type="button" role="radio" aria-checked={active} onClick={() => onChange(t.id)}
            className={cn('flex min-h-14 items-start gap-2.5 border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'border-brand bg-brand/15 text-foreground' : 'text-muted-foreground hover:bg-accent/60')}>
            <Icon className={cn('mt-0.5 size-5 shrink-0', active ? 'text-brand' : 'text-muted-foreground')} aria-hidden />
            <span className="flex flex-col gap-0.5">
              <span className="flex items-center gap-2"><span className={cn('font-medium', active && 'text-foreground')}>{t.name}</span>{today === t.id && <Badge variant="secondary">{todayLabel}</Badge>}</span>
              <span className="text-[11px] font-normal text-muted-foreground">{t.days}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}
