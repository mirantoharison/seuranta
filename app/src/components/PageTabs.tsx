import type { ComponentType, ReactNode } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

/** Une section d'une page : son nom et l'icône à côté. */
export interface PageTab {
  value: string
  label: string
  icon: ComponentType<{ className?: string }>
}

/**
 * Les sections d'une fiche, en onglets « ligne » comme ceux de Nemo : icône + titre, et une petite barre sous
 * l'onglet actif (pas de fond ni de bordure). Seule la rangée est ici : les panneaux sont des `TabsContent` enfants.
 * La rangée défile sur le côté plutôt que d'élargir la page quand elle ne tient pas.
 */
export default function PageTabs({ items, defaultValue, children }: { items: PageTab[]; defaultValue: string; children: ReactNode }) {
  return (
    <Tabs defaultValue={defaultValue} className="gap-6">
      <div className="overflow-x-auto pb-2">
        <TabsList variant="line" className="justify-start">
          {items.map(({ value, label, icon: Icon }) => (
            <TabsTrigger key={value} value={value} className="flex-none gap-2 px-3">
              <Icon className="size-4" />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {children}
    </Tabs>
  )
}
