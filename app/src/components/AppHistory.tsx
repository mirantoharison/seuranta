import { Fragment, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react'
import AppTitles from '@/components/AppTitles'
import { AppIcon, CatIcon, RefreshButton, label } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TablePagination } from '@/components/TablePagination'
import type { AppUsage, TitleUsage } from '@/lib/api'
import { CATEGORY_COLOR, fmtDuration } from '@/lib/format'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'
import { tr, lazy, locale } from '@/lib/i18n'

const ALL = 'all'
const PAGE_SIZES = [5, 10, 20] // l'API renvoie au plus 20 applications par jour

const dayFmt = lazy(() => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }))

/** « Aujourd'hui », « Hier », sinon « ven. 21 nov. » ; `today` = jour courant du serveur (2026-11-27). */
function dayLabel(day: string, today: string) {
  if (day === today) return tr('Aujourd\'hui', 'Today')
  const d = new Date(`${day}T12:00:00`), t = new Date(`${today}T12:00:00`)
  if (Math.round((t.getTime() - d.getTime()) / 86_400_000) === 1) return tr('Hier', 'Yesterday')
  return dayFmt.format(d)
}

/**
 * Historique des applications ouvertes, jour par jour, avec ce qui a été ouvert dedans (fichiers lus, documents,
 * pages). Même présentation que les listes de Nemo : barre d'outils (titre, petits sélecteurs, actualiser, compteur),
 * puis tableau bordé à en-tête collant ; une ligne se déplie pour montrer son contenu. L'enfant voit exactement ce que
 * voient ses parents.
 */
export default function AppHistory({ refreshMs, scope, loadDays, loadApps, loadTitles }: {
  refreshMs: number
  /** Clé de cache (« me » pour l'enfant, « child-3 » côté parent) : un enfant ne reprend pas l'historique d'un autre. */
  scope: string
  loadDays: () => Promise<{ day: string; seconds: number }[]>
  loadApps: (day?: string) => Promise<AppUsage[]>
  loadTitles: (exe: string, day?: string) => Promise<TitleUsage[]>
}) {
  const days = usePoll(loadDays, Math.max(refreshMs, 60_000), [scope], `${scope}-history`)
  const [picked, setPicked] = useState<string | null>(null) // null = aujourd'hui (le plus récent)
  const [cat, setCat] = useState(ALL)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [pageSize, setPageSize] = useState(10)
  const [page, setPage] = useState(1)

  const list = days.data ?? []
  const today = list[0]?.day ?? ''
  const day = picked ?? today
  const apps = usePoll(() => loadApps(day || undefined), refreshMs, [day, scope], day ? `${scope}-apps:${day}` : undefined)

  const filtered = (apps.data ?? []).filter(a => cat === ALL || a.category === cat)
  const total = filtered.reduce((n, a) => n + a.seconds, 0) // la part est calculée sur TOUT le jour filtré, pas sur la page
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const rows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)
  const cats = [...new Set((apps.data ?? []).map(a => a.category))]
  const index = list.findIndex(d => d.day === day)
  const toggle = (exe: string) => setOpen(s => { const n = new Set(s); if (!n.delete(exe)) n.add(exe); return n })

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Barre d'outils */}
      <div className="mb-3 flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="shrink-0 whitespace-nowrap text-sm font-bold">{tr('Applications ouvertes', 'Open applications')}</h2>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="icon" className="h-7 w-7" aria-label={tr('Jour précédent', 'Previous day')} title={tr('Jour précédent', 'Previous day')} disabled={index < 0 || index >= list.length - 1} onClick={() => { setPicked(list[index + 1].day); setPage(1) }}><ChevronLeft className="size-3.5" /></Button>
          <Select value={day} onValueChange={v => { if (v) { setPicked(v); setPage(1) } }}>
            <SelectTrigger size="sm" className="h-7 w-44 text-xs" aria-label={tr('Jour', 'Day')}>
              <SelectValue>{(v: string) => v ? dayLabel(v, today) : '…'}</SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="end" className="min-w-52">
              {list.map(d => (
                <SelectItem key={d.day} value={d.day} className="text-xs">
                  <span className="flex-1">{dayLabel(d.day, today)}</span><span className="tabular-nums text-muted-foreground">{fmtDuration(d.seconds)}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" className="h-7 w-7" aria-label={tr('Jour suivant', 'Next day')} title={tr('Jour suivant', 'Next day')} disabled={index <= 0} onClick={() => { setPicked(list[index - 1].day); setPage(1) }}><ChevronRight className="size-3.5" /></Button>
          <Select value={cat} onValueChange={v => { if (v) { setCat(v); setPage(1) } }}>
            <SelectTrigger size="sm" className="h-7 w-44 text-xs" aria-label={tr('Catégorie', 'Category')}>
              <SelectValue>{(v: string) => v === ALL ? tr('Toutes les catégories', 'All categories') : label(v)}</SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="end">
              <SelectItem value={ALL} className="text-xs">{tr('Toutes les catégories', 'All categories')}</SelectItem>
              {cats.map(c => <SelectItem key={c} value={c} className="text-xs"><CatIcon cat={c} className="size-3.5" />{label(c)}</SelectItem>)}
            </SelectContent>
          </Select>
          <RefreshButton label="" onClick={() => { days.reload(); return apps.reload() }} />
          <span className="text-[11px] text-muted-foreground">{tr(`${rows.length} sur ${filtered.length} application${filtered.length > 1 ? 's' : ''} · ${fmtDuration(total)}`, `${rows.length} of ${filtered.length} application${filtered.length > 1 ? 's' : ''} · ${fmtDuration(total)}`)}</span>
          <span className="flex items-center gap-1.5">
          <Label htmlFor="page-size" className="mb-0 text-[11px] text-muted-foreground">{tr('Taille', 'Size')}</Label>
          <Select value={String(pageSize)} onValueChange={v => { if (v) { setPageSize(Number(v)); setPage(1) } }}>
            <SelectTrigger size="sm" className="h-7 w-16 text-xs" id="page-size" aria-label={tr('Lignes par page', 'Rows per page')}><SelectValue /></SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="end">
              {PAGE_SIZES.map(n => <SelectItem key={n} value={String(n)} className="text-xs">{n}</SelectItem>)}
            </SelectContent>
          </Select>
          </span>
        </div>
      </div>

      {/* Tableau */}
      <div className="relative min-h-60 flex-1">
        {rows.length > 0 ? (
          <div className="absolute inset-0 overflow-auto border bg-background">
            <table className="w-full min-w-[560px] caption-bottom text-xs">
              <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur supports-[backdrop-filter]:bg-muted/60">
                <tr className="border-b text-left text-muted-foreground">
                  <th className="h-8 w-10 px-2 align-middle font-medium"><span className="sr-only">{tr('Application', 'Application')}</span></th>
                  <th className="h-8 px-2 align-middle font-medium">{tr('Application', 'Application')}</th>
                  <th className="h-8 whitespace-nowrap px-2 align-middle font-medium">{tr('Catégorie', 'Category')}</th>
                  <th className="h-8 whitespace-nowrap px-2 text-right align-middle font-medium">{tr('Durée', 'Duration')}</th>
                  <th className="h-8 w-40 px-2 align-middle font-medium">{tr('Part', 'Share')}</th>
                </tr>
              </thead>
              <tbody className="[&_tr:last-child]:border-0">
                {rows.map(a => {
                  const isOpen = open.has(a.exe)
                  return (
                    <Fragment key={a.exe + a.category}>
                      <tr className="cursor-pointer border-b hover:bg-muted/50" onClick={() => toggle(a.exe)}>
                        <td className="p-2 align-middle"><AppIcon exe={a.exe} className="size-5" /></td>
                        <td className="p-2 align-middle">
                          {/* Chevron centré verticalement sur les DEUX lignes (nom + sous-ligne), pas seulement sur le nom. */}
                          <div className="flex items-center gap-1.5">
                            <ChevronDown className={cn('size-3.5 shrink-0 self-center text-muted-foreground transition-transform', !isOpen && '-rotate-90')} aria-hidden />
                            <div className="min-w-0">
                              <button type="button" aria-expanded={isOpen} onClick={e => { e.stopPropagation(); toggle(a.exe) }}
                                className="block text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">{a.exe}</button>
                              <div className="text-[10px] text-muted-foreground">{isOpen ? tr('Contenu ouvert ci-dessous', 'Open content below') : tr('Cliquer pour voir le contenu ouvert', 'Click to see the open content')}</div>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap p-2 align-middle"><span className="flex items-center gap-1.5"><CatIcon cat={a.category} className="size-3.5" />{label(a.category)}</span></td>
                        <td className="whitespace-nowrap p-2 text-right align-middle font-medium tabular-nums">{fmtDuration(a.seconds)}</td>
                        <td className="p-2 align-middle">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 bg-muted"><div className="h-full" style={{ width: `${(a.seconds / Math.max(1, total)) * 100}%`, background: CATEGORY_COLOR[a.category] }} /></div>
                            <span className="w-9 text-right tabular-nums text-muted-foreground">{Math.round((a.seconds / Math.max(1, total)) * 100)} %</span>
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="border-b bg-muted/20">
                          <td />
                          <td colSpan={4} className="px-2 pb-2"><AppTitles exe={a.exe} day={day} load={loadTitles} alwaysOpen /></td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center py-6 text-center">
            <LayoutGrid className="mb-4 size-12 text-muted-foreground" aria-hidden />
            {cat !== ALL
              ? <><p className="mb-4 text-xs text-muted-foreground">{tr('Aucune application de cette catégorie ce jour-là.', 'No application in this category that day.')}</p><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setCat(ALL); setPage(1) }}>{tr('Tout afficher', 'Show all')}</Button></>
              : <p className="text-xs text-muted-foreground">{apps.data ? tr('Aucune application ce jour-là.', 'No application that day.') : apps.error ?? tr('Chargement…', 'Loading…')}</p>}
          </div>
        )}
      </div>

      {/* Pagination (comme Nemo) */}
      {filtered.length > pageSize && (
        <div className="mt-4 flex shrink-0 items-center justify-center">
          <TablePagination page={safePage} totalPages={totalPages} onPageChange={setPage} disabled={apps.data === null} />
        </div>
      )}
    </div>
  )
}
