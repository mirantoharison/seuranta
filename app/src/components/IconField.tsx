import type { ComponentProps } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** Distance de l'icône au bord gauche du champ, puis début du texte (icône 1 rem + espace). */
const ICON_INSET = '0.875rem'
const TEXT_INSET = '2.75rem'

/**
 * Champ avec une icône à gauche (comme les formulaires de Nemo), son libellé et un texte d'aide dessous.
 * IMPORTANT : marge de l'icône et retrait du texte posés en style, pas en classes — `cn` ne fusionne pas les
 * classes Tailwind, donc un `pl-*` perdait face au `px-2.5` du composant (texte sous l'icône, icône collée au bord).
 * Tous les champs à icône passent par ici : la marge reste la même partout.
 */
export function IconField({ icon: Icon, label, hint, id, className, ...props }: { icon: LucideIcon; label: string; hint?: string; id: string } & ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Icon className="pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted-foreground" style={{ left: ICON_INSET }} aria-hidden />
        <Input id={id} {...props} style={{ paddingLeft: TEXT_INSET }} className={className} />
      </div>
      {hint && <p className="text-muted-foreground">{hint}</p>}
    </div>
  )
}
