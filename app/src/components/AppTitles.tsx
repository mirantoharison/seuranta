import { useEffect, useState } from 'react'
import { ChevronDown, FileVideo } from 'lucide-react'
import type { TitleUsage } from '@/lib/api'
import { fmtDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

/**
 * Retire le nom de l'appli en fin de titre (« Film.mkv - Lecteur multimédia VLC » → « Film.mkv »,
 * « Page – Google Chrome » → « Page ») ; sans effet si le dernier segment ne ressemble pas à l'appli.
 */
export function cleanTitle(title: string, exe: string) {
  const m = title.match(/^(.*\S)\s[-–—]\s([^-–—]+)$/)
  if (!m) return title
  const app = m[2].toLowerCase()
  return app.includes(exe.toLowerCase().slice(0, 4)) || /media player|lecteur|player/.test(app) ? m[1] : title
}

/**
 * Ce qui a été ouvert dans l'appli aujourd'hui (fichiers lus, documents, pages), avec le temps passé : liste dépliable,
 * chargée à l'ouverture. `load` = lecture parent ou enfant : tous deux voient exactement la même chose.
 */
export default function AppTitles({ exe, load, day, alwaysOpen }: { exe: string; load: (exe: string, day?: string) => Promise<TitleUsage[]>; day?: string; alwaysOpen?: boolean }) {
  const [openState, setOpen] = useState(false)
  // alwaysOpen : la liste est montrée d'office (ligne d'un tableau déjà dépliée), sans bouton.
  const open = alwaysOpen || openState
  const [list, setList] = useState<TitleUsage[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let alive = true
    setError(null)
    load(exe, day).then(l => { if (alive) setList(l) }).catch(e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [open, exe, day, load])

  return (
    <div>
      {!alwaysOpen && <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} aria-hidden />{tr('Contenu ouvert', 'Open content')}{' '}</button>}
      {open && (
        <ul className="my-2 space-y-1.5 border-l-2 border-foreground/15 py-1.5 pl-3">
          {error ? <li className="text-destructive">{error}</li>
            : !list ? <li className="text-muted-foreground">{tr('Chargement…', 'Loading…')}</li>
              : list.length === 0 ? <li className="text-muted-foreground">{tr('Aucun titre enregistré aujourd’hui.', 'No title recorded today.')}</li>
                : list.map(t => (
                  <li key={t.title} className="flex items-center gap-2">
                    <FileVideo className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate" title={t.title}>{cleanTitle(t.title, exe)}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{fmtDuration(t.seconds)}</span>
                  </li>
                ))}
        </ul>
      )}
    </div>
  )
}
