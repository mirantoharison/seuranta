import icon from '@/assets/seuranta-icon.png'
import { useState, type ComponentType, type ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

export interface NavItem {
  id: string
  label: string
  icon: ComponentType<{ className?: string }>
  /** Compteur affiché en pastille (ex. demandes en attente). */
  count?: number
}

const COLLAPSED_KEY = 'seuranta.sidebar-collapsed'

/** Lu une seule fois à l'init : la barre garde son état d'un lancement à l'autre. */
function readCollapsed() {
  try { return localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
}

interface Props {
  items: NavItem[]
  /** Entrées placées en pied de barre (Réglages…). */
  footerItems?: NavItem[]
  activeId: string
  onSelect: (id: string) => void
  /** Titre de la page courante, à gauche de l'en-tête. */
  title: string
  /** Actions à droite de l'en-tête. */
  actions?: ReactNode
  /** Contenu de la barre d'état (toujours visible, quelle que soit la page). */
  status?: ReactNode
  /** La page occupe toute la hauteur disponible (la page gère elle-même son défilement interne). */
  fill?: boolean
  children: ReactNode
}

function NavButton({ item, active, collapsed, onSelect }: { item: NavItem; active: boolean; collapsed: boolean; onSelect: (id: string) => void }) {
  const Icon = item.icon
  const hasCount = !!item.count
  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      aria-current={active ? 'page' : undefined}
      // La pastille est annoncée : la couleur seule ne dit rien à tout le monde.
      aria-label={collapsed || hasCount ? `${item.label}${hasCount ? tr(` — ${item.count} en attente`, ` — ${item.count} pending`) : ''}` : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        'relative flex h-9 w-full items-center gap-3 rounded-md px-3 text-left text-xs outline-none transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring',
        // Repère d'accent vertical sur l'entrée active (même signature que FanController).
        active
          ? 'bg-accent font-medium text-accent-foreground before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-none before:bg-brand'
          : 'text-foreground/80 hover:bg-accent/60 hover:text-accent-foreground',
        collapsed && 'justify-center px-0',
      )}
    >
      <Icon className="size-4 shrink-0" />
      {!collapsed && <span className="truncate">{item.label}</span>}
      {hasCount && (
        <span className={cn(
          'flex min-w-5 items-center justify-center rounded-none bg-brand px-1.5 text-[11px] font-semibold leading-5 text-primary-foreground tabular-nums',
          collapsed ? 'absolute top-0.5 right-1' : 'ml-auto',
        )}>{item.count}</span>
      )}
    </button>
  )
}

/**
 * Coque de l'app parent : barre latérale réductible + en-tête + barre d'état.
 * IMPORTANT : nav et contenu partagent le même fond (comme les Paramètres Windows 11), seules les
 * cartes ressortent. Les pages ne gèrent ni marges ni largeur : tout est ici.
 */
export default function AppShell({ items, footerItems = [], activeId, onSelect, title, actions, status, fill, children }: Props) {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const toggle = () => {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0') } catch { /* état valable pour cette session seulement */ }
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-xs text-foreground">
      <div className="flex min-h-0 flex-1">
        <nav aria-label={tr('Navigation', 'Navigation')} className={cn('flex shrink-0 flex-col justify-between py-2 transition-[width]', collapsed ? 'w-14 px-1.5' : 'w-56 px-2')}>
          <div className="flex flex-col gap-0.5">
            <button type="button" onClick={toggle} aria-label={collapsed ? tr('Déplier la barre latérale', 'Expand the sidebar') : tr('Replier la barre latérale', 'Collapse the sidebar')}
              className="mb-2 flex h-9 w-full items-center gap-3 rounded-md px-3 text-foreground/80 outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring">
              <Menu className="size-4 shrink-0" />
              {!collapsed && <><img src={icon} alt="" className="size-5 shrink-0 object-contain" /><span className="font-hand text-2xl font-bold leading-none">Seuranta</span></>}
            </button>
            {items.map(it => <NavButton key={it.id} item={it} active={it.id === activeId} collapsed={collapsed} onSelect={onSelect} />)}
          </div>
          <div className="flex flex-col gap-0.5">
            {footerItems.map(it => <NavButton key={it.id} item={it} active={it.id === activeId} collapsed={collapsed} onSelect={onSelect} />)}
          </div>
        </nav>

        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-6 pt-4">
          <header className="flex flex-wrap items-center gap-3 pb-4">
            <h1 className="mr-auto text-2xl font-semibold tracking-tight">{title}</h1>
            {actions}
          </header>
          <div className={cn('mx-auto w-full max-w-6xl flex-1 pb-6', fill ? 'flex min-h-0 flex-col' : 'space-y-4')}>{children}</div>
        </main>
      </div>

      {status && <footer role="status" className="flex h-7 shrink-0 items-center border-t bg-card text-xs text-muted-foreground">{status}</footer>}
    </div>
  )
}

/** Cellule de la barre d'état, séparée de sa voisine par un filet vertical. */
export function StatusCell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex h-full items-center gap-1.5 border-l px-3 first:border-l-0 first:pl-4', className)}>{children}</div>
}
