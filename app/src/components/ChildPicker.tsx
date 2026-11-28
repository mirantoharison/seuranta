import { Users } from 'lucide-react'
import ChildAvatar from '@/components/ChildAvatar'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Child } from '@/lib/api'
import { tr } from '@/lib/i18n'

/** Pastille de profil + prénom : même présentation dans le bouton et dans la liste déroulante. */
function ChildLabel({ child }: { child: Child }) {
  return (
    <>
      <ChildAvatar name={child.name} photo={child.photo} className="size-5 border-0 text-[10px]" />
      <span className="truncate">{child.name}</span>
    </>
  )
}

/**
 * Sélecteur d'enfant de l'en-tête : montre la photo de profil (ou l'initiale) de l'enfant choisi.
 * IMPORTANT : le bouton garde la hauteur standard des autres commandes de l'en-tête (h-8), pour que la
 * rangée soit alignée ; la liste, elle, s'ouvre sous le bouton plutôt que par-dessus.
 * `allLabel` : ajoute en tête une entrée « tous » (valeur 0), pour filtrer plutôt que choisir (page Demandes).
 */
export default function ChildPicker({ children, value, onChange, allLabel }: {
  children: Child[]; value: number | undefined; onChange: (id: number) => void; allLabel?: string
}) {
  const byId = new Map(children.map(c => [String(c.id), c]))
  const allLine = <><Users className="size-5 text-muted-foreground" aria-hidden /><span className="truncate">{allLabel}</span></>
  return (
    <Select value={value === undefined ? '' : String(value)} onValueChange={v => { if (v !== null && v !== '') onChange(+v) }}>
      <SelectTrigger aria-label={tr('Enfant', 'Child')} className="min-w-36 pl-1.5">
        <SelectValue>{(v: string) => { const c = byId.get(v); return c ? <ChildLabel child={c} /> : v === '0' && allLabel ? allLine : null }}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="end" className="min-w-44">
        {allLabel && <SelectItem value="0">{allLine}</SelectItem>}
        {children.map(c => (
          <SelectItem key={c.id} value={String(c.id)}><ChildLabel child={c} /></SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
