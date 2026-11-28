import { cn } from '@/lib/utils'

/** Couleur selon la part du quota consommée : l'urgence se lit sans comparer les chiffres. */
export function usageTone(pct: number) {
  if (pct >= 100) return 'bg-hot'
  if (pct >= 75) return 'bg-orange-500'
  return 'bg-brand'
}

/**
 * Barre de quota. IMPORTANT : le pourcentage est plafonné à 100 pour le tracé, mais la couleur
 * est calculée sur la valeur brute (un dépassement reste rouge) ; `label` est lu par les lecteurs d'écran.
 */
export default function UsageBar({ pct, label, className }: { pct: number; label: string; className?: string }) {
  const clamped = Math.max(0, Math.min(100, pct))
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(clamped)}
      className={cn('h-2 w-full overflow-hidden rounded-none bg-muted', className)}>
      <div className={cn('h-full rounded-none transition-[width] duration-500', usageTone(pct))} style={{ width: `${clamped}%` }} />
    </div>
  )
}
