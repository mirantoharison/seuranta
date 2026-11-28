import { cn } from '@/lib/utils'

/**
 * Drapeaux en SVG : les emojis de drapeaux ne s'affichent PAS sous Windows (deux lettres « FR » à la place), d'où
 * des dessins embarqués. Ratio 3:2, bord fin pour rester lisibles sur fond clair comme sombre.
 */
type P = { className?: string }
const BASE = 'inline-block h-3.5 w-5 shrink-0 border border-foreground/20'

export function FlagFR({ className }: P) {
  return (
    <svg viewBox="0 0 3 2" className={cn(BASE, className)} role="img" aria-label="Français">
      <rect width="1" height="2" fill="#0055a4" />
      <rect x="1" width="1" height="2" fill="#ffffff" />
      <rect x="2" width="1" height="2" fill="#ef4135" />
    </svg>
  )
}

export function FlagGB({ className }: P) {
  return (
    <svg viewBox="0 0 60 40" className={cn(BASE, className)} role="img" aria-label="English" preserveAspectRatio="none">
      <rect width="60" height="40" fill="#012169" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#ffffff" strokeWidth="8" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#c8102e" strokeWidth="3" />
      <path d="M30 0v40M0 20h60" stroke="#ffffff" strokeWidth="13" />
      <path d="M30 0v40M0 20h60" stroke="#c8102e" strokeWidth="8" />
    </svg>
  )
}

export const FLAG = { fr: FlagFR, en: FlagGB } as const
