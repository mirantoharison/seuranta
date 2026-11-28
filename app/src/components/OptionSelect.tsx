import type { ComponentType } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

export interface Option<T extends string> {
  value: T
  label: string
  icon?: ComponentType<{ className?: string }>
}

/**
 * Liste déroulante à options textuelles (composant Select de l'app) avec une icône optionnelle par option, y compris
 * dans le champ fermé. Remplace les <select> natifs : même taille que les champs (h-8) et même thème partout.
 */
export function OptionSelect<T extends string>({ value, options, onChange, aria, className }: { value: T; options: Option<T>[]; onChange: (v: T) => void; aria: string; className?: string }) {
  const current = options.find(o => o.value === value)
  const CurIcon = current?.icon
  return (
    <Select value={value} onValueChange={v => { if (v !== null) onChange(v as T) }}>
      <SelectTrigger className={cn("w-full text-xs", className)} aria-label={aria}>
        <SelectValue>
          <span className="flex items-center gap-2">{CurIcon && <CurIcon className="size-3.5 shrink-0 text-muted-foreground" />}{current?.label ?? value}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {options.map(o => (
          <SelectItem key={o.value} value={o.value} className="text-xs">
            <span className="flex items-center gap-2">{o.icon && <o.icon className="size-3.5 shrink-0 text-muted-foreground" />}{o.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
