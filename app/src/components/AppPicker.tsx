import { useMemo, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Check, ChevronDown, Plus, Search } from 'lucide-react'
import { AppIcon } from '@/components/stats'
import { Input } from '@/components/ui/input'
import type { KnownApp } from '@/lib/api'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

/** Au-delà, la liste n'affiche que les premiers résultats : des centaines de lignes (et d'icônes) ralentiraient l'ouverture. */
const MAX_RESULTS = 80

/** « Zoom.EXE » → « zoom » : le nom normalisé que le serveur compare aux mesures de l'agent. */
export const normalizeExe = (s: string) => s.trim().toLowerCase().replace(/^.*[\\/]/, '').replace(/\.exe$/, '')

/**
 * Sélecteur d'application avec zone de recherche (même principe que celui de FanController) : la liste des applications
 * connues par l'agent, avec leur icône et leur nom de fichier AVEC extension. Un nom absent de la liste peut quand même
 * être saisi (« Utiliser … »). `selected` : noms normalisés déjà choisis (cochés) ; en choisir un le retire.
 */
export default function AppPicker({ apps, selected, onPick, onOpen, className, checkedLabel = tr('déjà autorisée', 'already allowed') }: {
  apps: KnownApp[]
  selected: string[]
  onPick: (exe: string) => void
  /** Appelé à chaque ouverture : relire la liste (l'agent a pu voir une nouvelle application depuis). */
  onOpen?: () => void
  className?: string
  /** Texte d'accessibilité de la coche des applications déjà choisies. */
  checkedLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const q = query.trim().toLowerCase()
  const results = useMemo(() => apps.filter(a => a.file.toLowerCase().includes(q)), [apps, q])
  const typed = normalizeExe(query)
  const isCustom = typed.length > 0 && !/[\\/:*?"<>|]/.test(typed) && !apps.some(a => a.exe === typed)

  const pick = (exe: string) => { onPick(exe); setOpen(false) }

  return (
    <Popover.Root open={open} onOpenChange={o => { setOpen(o); if (o) { setQuery(''); onOpen?.() } }}>
      <Popover.Trigger className={cn('flex h-8 w-fit items-center justify-between gap-2 border border-input bg-transparent pr-2 pl-2.5 text-xs whitespace-nowrap outline-none transition-colors hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/30', className)}>
        <span className="flex items-center gap-2"><Plus className="size-3.5 text-muted-foreground" aria-hidden />{tr('Ajouter une application', 'Add an application')}</span>
        <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" className="isolate z-50">
          <Popover.Popup className="w-80 bg-popover text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none">
            <div className="relative border-b p-2">
              <Search className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input autoFocus value={query} placeholder={tr('Rechercher une application…', 'Search for an application…')} aria-label={tr('Rechercher une application', 'Search for an application')} className="pl-7" onChange={e => setQuery(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (results.length === 1) pick(results[0].exe); else if (isCustom && results.length === 0) pick(typed) } }} />
            </div>
            <div className="h-64 overflow-y-auto p-1">
              {isCustom && (
                <button type="button" className="flex w-full items-center gap-2 px-1.5 py-1 text-left hover:bg-accent" onClick={() => pick(typed)}>
                  <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />Utiliser « {typed}.exe »
                </button>
              )}
              {results.slice(0, MAX_RESULTS).map(a => {
                const on = selected.includes(a.exe)
                return (
                  <button key={a.exe} type="button" title={a.path ?? a.file} onClick={() => pick(a.exe)}
                    className={cn('flex w-full items-center gap-2 px-1.5 py-1 text-left hover:bg-accent', on && 'bg-accent/60')}>
                    <AppIcon exe={a.exe} />
                    <span className="flex-1 truncate font-mono">{a.file}</span>
                    {on && <Check className="size-3.5 shrink-0 text-brand" aria-label={checkedLabel} />}
                  </button>
                )
              })}
              {results.length > MAX_RESULTS && <p className="px-1.5 py-1 text-muted-foreground">{tr(`… et ${results.length - MAX_RESULTS} autres : précise la recherche.`, `… and ${results.length - MAX_RESULTS} more: refine the search.`)}</p>}
              {results.length === 0 && !isCustom && (
                <p className="px-1.5 py-2 text-muted-foreground">{apps.length === 0 ? tr('L’agent n’a encore vu aucune application. Saisis un nom (ex. zoom.exe).', 'The agent has not seen any application yet. Type a name (e.g. zoom.exe).') : tr('Aucune application trouvée. Saisis le nom complet (ex. zoom.exe).', 'No application found. Type the full name (e.g. zoom.exe).')}</p>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
