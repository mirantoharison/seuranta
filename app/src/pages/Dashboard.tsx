import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { LockKeyhole, House, FilePenLine, SlidersHorizontal, CalendarClock, ChartColumn, GraduationCap, Timer, MessageSquarePlus, LayoutDashboard, LogOut, RefreshCw, Settings, Users } from 'lucide-react'
import ChildrenPage from '@/components/ChildrenPage'
import AppHistory from '@/components/AppHistory'
import ChildPicker from '@/components/ChildPicker'
import { LimitsTab } from '@/components/LimitsTab'
import RequestsPage from '@/components/RequestsPage'
import WeeklyReport from '@/components/WeeklyReport'
import AuditLog from '@/components/AuditLog'
import { BreakCard, InsightsCard } from '@/components/WellbeingCards'
import FamilyPage from '@/components/FamilyPage'
import GateCard from '@/components/GateCard'
import FocusCard from '@/components/FocusCard'
import { GoalsCard, HeatmapCard, TempAccessCard, WindowsCard } from '@/components/ExtraCards'
import SettingsPage from '@/components/SettingsPage'
import { tr, useLang, locale } from '@/lib/i18n'
import SharedBudgetCard from '@/components/SharedBudgetCard'
import CalendarCard from '@/components/CalendarCard'
import AppLimitsCard from '@/components/AppLimitsCard'
import AppCategoriesCard from '@/components/AppCategoriesCard'
import RulesCard from '@/components/RulesCard'
import OverviewPage from '@/pages/Overview'
import AppShell, { StatusCell, type NavItem } from '@/components/AppShell'
import ThemeToggle from '@/components/ThemeToggle'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type Overview } from '@/lib/api'
import { LIVE_MS, showSeconds, slowMs, useRefreshMs } from '@/lib/refresh'
import { usePoll } from '@/lib/usePoll'
import RefreshSelect from '@/components/RefreshSelect'

const err = (e: unknown) => toast.error((e as Error).message)

const PAGE_KEY = 'seuranta.page'
type PageId = 'family' | 'overview' | 'history' | 'report' | 'requests' | 'limits' | 'gate' | 'focus' | 'rules' | 'audit' | 'children' | 'settings'
const PAGE_IDS: PageId[] = ['family', 'overview', 'history', 'report', 'requests', 'limits', 'gate', 'focus', 'rules', 'audit', 'children', 'settings']
/** Titres dans la langue courante (fonction : la langue peut changer pendant la session). */
const pageTitle = (id: PageId): string => ({ family: tr('Famille', 'Family'), overview: tr('Aperçu', 'Overview'), history: tr('Historique', 'History'), report: tr('Bilan', 'Report'), requests: tr('Demandes', 'Requests'), limits: tr('Limites', 'Limits'), gate: tr('Accès', 'Access'), focus: tr('Concentration', 'Focus'), rules: tr('Règles', 'Rules'), audit: tr('Modifications', 'Changes'), children: tr('Enfants', 'Children'), settings: tr('Réglages', 'Settings') })[id]

/** Dernière page ouverte ; une valeur inconnue (page supprimée depuis) retombe sur l'aperçu. */
function readPage(): PageId {
  try {
    const v = localStorage.getItem(PAGE_KEY)
    if (v && (PAGE_IDS as string[]).includes(v)) return v as PageId
  } catch { /* stockage indisponible */ }
  return 'overview'
}

/** Libellé de l'état de l'agent pour la barre d'état (le détail reste dans LiveStatus). */
function agentCell(o: Overview | null) {
  const st = o?.live?.state
  if (!st || st === 'unknown') return { dot: 'bg-muted-foreground', text: tr('Agent : aucune mesure', 'Agent: no sample') }
  if (st === 'offline') return { dot: 'bg-hot', text: tr('Agent hors-ligne', 'Agent offline') }
  if (st === 'counting') return { dot: 'bg-ok', text: tr('Agent connecté · décompte en cours', 'Agent connected · counting') }
  return { dot: 'bg-warn', text: tr('Agent connecté · en pause', 'Agent connected · paused') }
}

export default function Dashboard({ onLogout }: { onLogout: () => void }) {
  useLang()
  const children = usePoll(api.children, 30_000)
  const [refreshMs, setRefreshMs] = useRefreshMs()
  const pending = usePoll(() => api.requests('pending'), slowMs(refreshMs))
  const [picked, setPicked] = useState<number | null>(null)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [page, setPage] = useState<PageId>(readPage)
  const list = children.data ?? []
  const selected = list.find(c => c.id === picked) ?? list[0] ?? null
  // Lectures de l'historique pour l'enfant choisi (références stables tant que l'enfant ne change pas : pas de rechargement en boucle).
  const childId = selected?.id ?? 0
  const loadHistory = useCallback(() => api.history(childId), [childId])
  const loadApps = useCallback((day?: string) => api.apps(childId, day), [childId])
  const loadTitles = useCallback((exe: string, day?: string) => api.appTitles(childId, exe, day), [childId])
  const overview = usePoll(() => (selected ? api.overview(selected.id, refreshMs === LIVE_MS) : Promise.resolve(null)), refreshMs, [selected?.id, refreshMs === LIVE_MS], selected ? `overview:${selected.id}` : undefined)

  const selectPage = (id: string) => {
    setPage(id as PageId)
    try { localStorage.setItem(PAGE_KEY, id) } catch { /* la page ne sera pas mémorisée */ }
  }

  /** Demande expresse : l'agent envoie son cache maintenant, puis on relit (et pas avant). */
  const [syncing, setSyncing] = useState(false)
  const syncNow = async () => {
    setSyncing(true)
    try {
      if (selected) {
        const r = await api.syncNow(selected.id)
        if (!r.fresh) toast.warning(tr('L\'agent n\'a pas répondu : dernières données enregistrées affichées', 'The agent did not answer: last saved data shown'))
      }
    } catch (e) { err(e) }
    setSyncing(false)
    overview.reload(); pending.reload(); children.reload()
  }

  if (children.error?.includes('non authentifié') /* message du serveur : protocole, jamais traduit */) { onLogout(); return null }

  const agent = agentCell(overview.data)
  const items: NavItem[] = [
    { id: 'family', label: pageTitle('family'), icon: House },
    { id: 'overview', label: pageTitle('overview'), icon: LayoutDashboard },
    { id: 'history', label: pageTitle('history'), icon: CalendarClock },
    { id: 'report', label: pageTitle('report'), icon: ChartColumn },
    { id: 'requests', label: pageTitle('requests'), icon: MessageSquarePlus, count: pending.data?.length },
    { id: 'limits', label: pageTitle('limits'), icon: Timer },
    { id: 'gate', label: pageTitle('gate'), icon: LockKeyhole },
    { id: 'focus', label: pageTitle('focus'), icon: GraduationCap },
    { id: 'rules', label: pageTitle('rules'), icon: SlidersHorizontal },
    { id: 'audit', label: pageTitle('audit'), icon: FilePenLine },
    { id: 'children', label: pageTitle('children'), icon: Users },
  ]

  return (
    <AppShell
      items={items}
      footerItems={[{ id: 'settings', label: pageTitle('settings'), icon: Settings }]}
      activeId={page}
      onSelect={selectPage}
      title={pageTitle(page)}
      fill={page === 'history'}
      actions={
        <>
          {list.length > 0 && (
            <ChildPicker children={list} value={selected?.id} onChange={setPicked} />
          )}
          <Button variant="outline" disabled={syncing} title={tr('Demande à l\'agent d\'envoyer ses mesures maintenant', 'Ask the agent to send its measurements now')} onClick={syncNow}>
            <RefreshCw className={syncing ? 'animate-spin' : ''} />{syncing ? tr('Synchro…', 'Syncing…') : tr('Synchroniser', 'Sync')}
          </Button>
          <ThemeToggle />
          <Button variant="ghost" size="icon" aria-label={tr('Déconnexion', 'Sign out')} title={tr('Déconnexion', 'Sign out')} onClick={() => setConfirmLogout(true)}><LogOut className="size-4" /></Button>
        </>
      }
      status={
        <>
          <StatusCell><span className={`size-2 ${agent.dot}`} aria-hidden />{agent.text}</StatusCell>
          {overview.updatedAt && <StatusCell>{overview.stale ? tr('Données en cache · ', 'Cached data ·') : ''}{tr('Mis à jour à ', 'Updated at ')}{overview.updatedAt.toLocaleTimeString(locale())}</StatusCell>}
          <StatusCell className="ml-auto">
            <RefreshSelect value={refreshMs} onChange={setRefreshMs} />
          </StatusCell>
        </>
      }
    >
      {children.error && <p className="text-xs text-destructive">{children.error}</p>}

      {page === 'family' && <FamilyPage refreshMs={slowMs(refreshMs)} onOpen={(id, p) => { setPicked(id); selectPage(p) }} />}
      {page === 'overview' && (overview.data
        ? <OverviewPage o={overview.data} receivedAt={overview.receivedAt} secs={showSeconds(refreshMs)} pending={pending.data ?? []} onChange={() => { pending.reload(); overview.reload() }} />
        : <p className="text-xs text-muted-foreground">{tr('Ajoute un enfant dans la page « Enfants ».', 'Add a child in the “Children” page.')}</p>)}
      {page === 'history' && (selected
        ? <AppHistory key={selected.id} refreshMs={slowMs(refreshMs)} scope={`child-${selected.id}`} loadDays={loadHistory} loadApps={loadApps} loadTitles={loadTitles} />
        : <p className="text-xs text-muted-foreground">{tr('Ajoute un enfant dans la page « Enfants ».', 'Add a child in the “Children” page.')}</p>)}
      {page === 'report' && selected && <HeatmapCard key={`heat-${selected.id}`} name={selected.name} load={() => api.heatmap(selected.id)} />}
      {page === 'report' && (selected
        ? <WeeklyReport key={selected.id} scope={`child-${selected.id}`} refreshMs={slowMs(refreshMs)} load={offset => api.report(selected.id, offset)} />
        : <p className="text-xs text-muted-foreground">{tr('Ajoute un enfant dans la page « Enfants ».', 'Add a child in the “Children” page.')}</p>)}
      {page === 'limits' && overview.data && selected && (
        <>
          <CalendarCard children={list} defaultChild={selected.id} />
          <SharedBudgetCard key={`sb-${selected.id}`} childId={selected.id} name={selected.name} />
          <AppLimitsCard key={`al-${selected.id}`} childId={selected.id} name={selected.name} />
          <WindowsCard key={`win-${selected.id}`} childId={selected.id} name={selected.name} />
          <LimitsTab key={selected.id} o={overview.data} onSaved={overview.reload} />
        </>
      )}
      {page === 'gate' && selected && <GateCard key={`gate-${selected.id}`} childId={selected.id} name={selected.name} />}
      {page === 'focus' && selected && (
        <>
          <FocusCard key={`focus-${selected.id}`} childId={selected.id} name={selected.name} />
          <TempAccessCard key={`temp-${selected.id}`} childId={selected.id} name={selected.name} />
          <GoalsCard key={`goals-${selected.id}`} childId={selected.id} name={selected.name} />
          <BreakCard key={`break-${selected.id}`} childId={selected.id} name={selected.name} />
        </>
      )}
      {/* Règles « quand la limite est atteinte » et applications toujours autorisées (enregistrement propre à la page). */}
      {page === 'rules' && overview.data && selected && (
        <>
          <InsightsCard key={`ins-${selected.id}`} childId={selected.id} name={selected.name} />
          <AppCategoriesCard key={`cat-${selected.id}`} childId={selected.id} name={selected.name} />
          <RulesCard key={selected.id} childId={selected.id} name={selected.name} />
        </>
      )}
      {page === 'requests' && <RequestsPage refreshMs={slowMs(refreshMs)} children={list} onChange={() => { pending.reload(); overview.reload() }} />}
      {page === 'audit' && <AuditLog children={list} refreshMs={slowMs(refreshMs)} />}
      {page === 'children' && <ChildrenPage list={list} onChange={children.reload} />}
      {page === 'settings' && <SettingsPage />}

      {/* Déconnexion confirmée : un clic malheureux ne doit pas redemander le code PIN. */}
      <Dialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr('Se déconnecter ?', 'Sign out?')}</DialogTitle>
            <DialogDescription>{tr('Tu devras ressaisir ton code PIN pour revoir le temps passé et régler les limites. Le suivi des enfants continue.', 'You will have to re-enter your PIN to see the time spent and set limits. Tracking of the children continues.')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmLogout(false)}>{tr('Annuler', 'Cancel')}</Button>
            <Button onClick={onLogout}><LogOut />{tr('Se déconnecter', 'Sign out')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  )
}

