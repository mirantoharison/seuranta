import { Clock, Hand, Hourglass, Radio, Timer, type LucideIcon } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { REFRESH_OPTIONS } from '@/lib/refresh'
import { tr } from '@/lib/i18n'

/** Une icône par fréquence : du direct (Live) jusqu'au manuel, on lit le rythme sans lire le libellé. */
const ICON: Record<number, LucideIcon> = { 1_000: Radio, 10_000: Timer, 30_000: Timer, 60_000: Clock, 300_000: Hourglass, 0: Hand }

const text = (o: (typeof REFRESH_OPTIONS)[number]) => (o.ms ? tr(`Actualiser : ${o.label}`, `Refresh: ${o.label}`) : tr('Actualisation manuelle', 'Manual refresh'))

function Line({ o }: { o: (typeof REFRESH_OPTIONS)[number] }) {
  const Icon = ICON[o.ms] ?? Timer
  return <><Icon className="size-3.5 text-muted-foreground" aria-hidden /><span>{text(o)}</span></>
}

/**
 * Fréquence d'actualisation (barre d'état parent et enfant). Select shadcn : le bouton montre l'icône et le choix
 * courant ; la liste s'ouvre vers le HAUT (le composant est collé au bas de la fenêtre).
 */
export default function RefreshSelect({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  return (
    <Select value={String(value)} onValueChange={v => { if (v !== null) onChange(+v) }}>
      <SelectTrigger size="sm" aria-label={tr('Fréquence d\'actualisation', 'Refresh rate')} title={tr('Fréquence d\'actualisation', 'Refresh rate')} className="h-6! data-[size=sm]:h-6 gap-1.5 border-0 px-2 text-xs text-foreground">
        <SelectValue>{(v: string) => { const o = REFRESH_OPTIONS.find(x => String(x.ms) === v); return o ? <Line o={o} /> : null }}</SelectValue>
      </SelectTrigger>
      <SelectContent side="top" align="end" alignItemWithTrigger={false} className="min-w-52">
        {REFRESH_OPTIONS.map(o => <SelectItem key={o.ms} value={String(o.ms)}><Line o={o} /></SelectItem>)}
      </SelectContent>
    </Select>
  )
}
