import { useEffect, useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { DateGroupId } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Tranches ouvertes au départ : le récent se lit tout de suite, « ce mois-ci » et « plus ancien » restent repliés. */
export const DEFAULT_OPEN: Record<DateGroupId, boolean> = { today: true, yesterday: true, week: true, month: false, older: false }

/**
 * État plié / déplié des tranches d'une liste, mémorisé d'un lancement à l'autre (localStorage, par `scope`).
 * Seuls les choix explicites de l'utilisateur sont enregistrés : une tranche jamais touchée suit sa valeur par défaut.
 */
export function useGroupState(scope: string) {
  const key = `seuranta.groups.${scope}`
  const [state, setState] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, boolean> } catch { return {} }
  })
  const isOpen = (id: string, fallback: boolean) => state[id] ?? fallback
  // IMPORTANT : mise à jour fonctionnelle (et non « état courant + changement ») : deux bascules rapprochées ne s'écrasent pas.
  const toggle = (id: string, fallback: boolean) => setState(prev => ({ ...prev, [id]: !(prev[id] ?? fallback) }))
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(state)) } catch { /* état valable pour cette session seulement */ }
  }, [key, state])
  return { isOpen, toggle }
}

/**
 * Tranche de liste pliable : titre cliquable (chevron, nombre d'éléments) puis contenu.
 * `keepMounted` : le contenu reste monté (masqué) quand c'est plié — pour ne pas perdre l'état local des éléments
 * (par exemple la durée en cours d'ajustement d'une demande).
 */
export default function CollapsibleGroup({ label, count, open, onToggle, keepMounted, className, children }: {
  label: string; count: number; open: boolean; onToggle: () => void; keepMounted?: boolean; className?: string; children: ReactNode
}) {
  const panel = useId()
  return (
    <section aria-label={label} className={cn('space-y-2', className)}>
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle}
        className="flex w-full items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown className={cn('size-4 shrink-0 transition-transform', !open && '-rotate-90')} aria-hidden />
        {label}<span className="font-normal tabular-nums">({count})</span>
        <span className="h-px flex-1 bg-foreground/15" aria-hidden />
      </button>
      {(open || keepMounted) && <div id={panel} hidden={!open} className="space-y-3">{children}</div>}
    </section>
  )
}
