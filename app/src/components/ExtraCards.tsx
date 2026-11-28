import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Award, Briefcase, CalendarDays, Clock4, Flame, Globe, Plus, Shapes, Sun, Target, Trash2, UserRoundCheck, WifiOff } from 'lucide-react'
import { OptionSelect, type Option } from '@/components/OptionSelect'
import { CATEGORY_ICON, Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { api, type Goal, type GoalProgress, type Heatmap, type TimedFlag, type TimeWindow } from '@/lib/api'
import { CATEGORIES, CATEGORY_LABEL, fmtMin } from '@/lib/format'
import { tr, useLang } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const err = (e: unknown) => toast.error((e as Error).message)
/** Jours dans l'ordre de la semaine française ; `id` = jour côté serveur (0 = dimanche). */
const dayName = (id: number) => [tr('D', 'S'), tr('L', 'M'), tr('M', 'T'), tr('M', 'W'), tr('J', 'T'), tr('V', 'F'), tr('S', 'S')][id]
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]
/** Options de catégorie (icône de la catégorie) ; `withAll` ajoute « Tout l'écran » en tête. */
const catOptions = (withAll: boolean): Option<string>[] => [
  ...(withAll ? [{ value: 'all', label: catName('all'), icon: Globe }] : []),
  ...CATEGORIES.filter(c => c !== 'system').map(c => ({ value: c, label: catName(c), icon: CATEGORY_ICON[c] ?? Shapes })),
]
const catName = (c: string) => (c === 'all' ? tr('Tout l’écran', 'All screen time') : CATEGORY_LABEL[c] ?? c)

/** Boutons de durée rapide qui lancent (ou arrêtent) un état temporaire du serveur : invité, pause d'internet. */
function TimedRow({ icon: Icon, title, hint, flag, durations, onStart }: { icon: typeof Clock4; title: string; hint: string; flag: TimedFlag | null; durations: number[]; onStart: (m: number) => void }) {
  const until = flag?.until ? new Date(flag.until * 1000).toLocaleTimeString(tr('fr-FR', 'en-GB'), { hour: '2-digit', minute: '2-digit' }) : ''
  return (
    <div className={cn('flex flex-wrap items-center gap-3 border p-3', flag?.active && 'border-brand bg-brand/5')}>
      <Icon className={cn('size-5 shrink-0', flag?.active ? 'text-brand' : 'text-muted-foreground')} aria-hidden />
      <span className="mr-auto min-w-48">
        <strong>{title}</strong>{flag?.active && <> · {tr('jusqu’à', 'until')} <strong>{until}</strong></>}
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      {flag?.active
        ? <Button variant="outline" onClick={() => onStart(0)}>{tr('Arrêter', 'Stop')}</Button>
        : durations.map(m => <Button key={m} variant="outline" onClick={() => onStart(m)}>{fmtMin(m)}</Button>)}
    </div>
  )
}

/** Accès temporaire : mode invité (aucune limite) et pause d'internet. Réglages du jour, jamais enregistrés dans les quotas. */
export function TempAccessCard({ childId, name }: { childId: number; name: string }) {
  useLang()
  const [guest, setGuest] = useState<TimedFlag | null>(null)
  const [net, setNet] = useState<TimedFlag | null>(null)
  const load = () => { api.flag(childId, 'guest').then(setGuest).catch(() => undefined); api.flag(childId, 'netpause').then(setNet).catch(() => undefined) }
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load() }, 30_000); return () => clearInterval(t) }, [childId]) // eslint-disable-line react-hooks/exhaustive-deps
  const start = (key: 'guest' | 'netpause') => async (m: number) => {
    try { const f = await api.setFlag(childId, key, m); if (key === 'guest') setGuest(f); else setNet(f); toast.success(m ? tr('Lancé', 'Started') : tr('Arrêté', 'Stopped')) } catch (e) { err(e) }
  }
  return (
    <Card>
      <CardHeader>
        <Title icon={UserRoundCheck}>{tr('Accès temporaire', 'Temporary access')} · {name}</Title>
        <CardDescription>
          {tr('Le mode invité lève le coucher, les quotas, la concentration et les plages horaires pour une durée donnée (le temps reste mesuré). La pause d’internet coupe le réseau du PC, sauf vers Monitor.',
            'Guest mode lifts bedtime, quotas, focus and time windows for a set time (usage is still measured). Internet pause cuts the PC’s network, except to Monitor.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <TimedRow icon={UserRoundCheck} title={tr('Mode invité', 'Guest mode')} hint={tr('Soirée film, visite, exception ponctuelle.', 'Movie night, visitors, one-off exception.')} flag={guest} durations={[60, 120, 180, 360]} onStart={start('guest')} />
        <TimedRow icon={WifiOff} title={tr('Pause d’internet', 'Internet pause')} hint={tr('Repas, devoirs. Demande les droits administrateur sur le PC de l’enfant.', 'Meals, homework. Needs administrator rights on the child’s PC.')} flag={net} durations={[15, 30, 60, 120]} onStart={start('netpause')} />
      </CardContent>
    </Card>
  )
}

/** Plages horaires par catégorie : « les jeux seulement de 16 h à 19 h ». */
export function WindowsCard({ childId, name }: { childId: number; name: string }) {
  useLang()
  const [saved, setSaved] = useState<TimeWindow[] | null>(null)
  const [rules, setRules] = useState<TimeWindow[]>([])
  useEffect(() => { api.windows(childId).then(w => { setSaved(w.rules); setRules(w.rules) }).catch(() => undefined) }, [childId])
  if (!saved) return null
  const dirty = JSON.stringify(saved) !== JSON.stringify(rules)
  const patch = (i: number, p: Partial<TimeWindow>) => setRules(r => r.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const valid = rules.every(r => r.start < r.end && r.days.length > 0)
  const save = async () => { try { const w = await api.setWindows(childId, rules); setSaved(w.rules); setRules(w.rules); toast.success(tr('Plages enregistrées', 'Time windows saved')) } catch (e) { err(e) } }
  return (
    <Card>
      <CardHeader>
        <Title icon={Clock4}>{tr('Plages horaires', 'Time windows')} · {name}</Title>
        <CardDescription>
          {tr('Une catégorie avec une plage n’est permise que pendant ces heures (en plus de son quota). Sans plage, elle est permise toute la journée.',
            'A category with a window is only allowed during those hours (on top of its quota). With no window it is allowed all day.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {rules.length === 0 && <p className="text-xs text-muted-foreground">{tr('Aucune plage.', 'No windows.')}</p>}
        {rules.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 border p-2">
            <div className="w-44"><OptionSelect aria={tr('Catégorie', 'Category')} value={r.category} onChange={v => patch(i, { category: v })} options={catOptions(false)} /></div>
            <Input className="w-28" type="time" value={r.start} aria-label={tr('Début', 'Start')} onChange={e => patch(i, { start: e.target.value })} />
            <span>→</span>
            <Input className="w-28" type="time" value={r.end} aria-label={tr('Fin', 'End')} onChange={e => patch(i, { end: e.target.value })} />
            <span className="flex gap-1">
              {DAY_ORDER.map(d => (
                <button key={d} type="button" aria-pressed={r.days.includes(d)} onClick={() => patch(i, { days: r.days.includes(d) ? r.days.filter(x => x !== d) : [...r.days, d].sort() })}
                  className={cn('size-7 border text-xs', r.days.includes(d) ? 'border-brand bg-brand/10 font-semibold' : 'text-muted-foreground')}>{dayName(d)}</button>
              ))}
            </span>
            <Button variant="ghost" size="icon" className="ml-auto" aria-label={tr('Supprimer', 'Delete')} onClick={() => setRules(x => x.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setRules(r => [...r, { category: 'games', days: [1, 2, 3, 4, 5], start: '16:00', end: '19:00' }])}><Plus />{tr('Ajouter une plage', 'Add a window')}</Button>
          {dirty && <Button disabled={!valid} onClick={save}>{tr('Enregistrer', 'Save')}</Button>}
          {dirty && <Button variant="ghost" onClick={() => setRules(saved)}>{tr('Annuler', 'Cancel')}</Button>}
        </div>
      </CardContent>
    </Card>
  )
}

/** Barre de progression d'un objectif + badges de série. Partagée parent / enfant. */
export function GoalRows({ progress }: { progress: GoalProgress[] }) {
  useLang()
  if (progress.length === 0) return <p className="text-xs text-muted-foreground">{tr('Aucun objectif.', 'No goals.')}</p>
  return (
    <div className="space-y-3">
      {progress.map((g, i) => {
        const pct = g.maxMin > 0 ? Math.min(100, (g.usedMin / g.maxMin) * 100) : g.usedMin > 0 ? 100 : 0
        return (
          <div key={i} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto font-medium">{catName(g.category)} · {tr('moins de', 'under')} {fmtMin(g.maxMin)}{g.scope === 'weekday' ? tr(' (semaine)', ' (weekdays)') : g.scope === 'weekend' ? tr(' (week-end)', ' (weekends)') : ''}</span>
              <span className={cn('tabular-nums', !g.ok && 'text-hot')}>{fmtMin(g.usedMin)}</span>
              {g.streak > 0 && <span className="flex items-center gap-1 text-xs text-warn" title={tr('Jours de suite', 'Days in a row')}><Flame className="size-3.5" />{g.streak}</span>}
              {g.badges.map(b => <span key={b} className="flex items-center gap-0.5 border px-1 text-[11px]" title={tr(`${b} jours de suite`, `${b} days in a row`)}><Award className="size-3" />{b}</span>)}
            </div>
            <div className="h-1.5 w-full bg-muted"><div className={cn('h-full', g.ok ? 'bg-ok' : 'bg-hot')} style={{ width: `${pct}%` }} /></div>
          </div>
        )
      })}
    </div>
  )
}

/** Objectifs de bien-être : « moins de 2 h de jeux en semaine ». L'enfant voit la même progression. */
export function GoalsCard({ childId, name }: { childId: number; name: string }) {
  useLang()
  const [goals, setGoals] = useState<Goal[] | null>(null)
  const [progress, setProgress] = useState<GoalProgress[]>([])
  const [saved, setSaved] = useState('')
  const load = () => api.goals(childId).then(r => { setGoals(r.goals); setSaved(JSON.stringify(r.goals)); setProgress(r.progress) }).catch(() => undefined)
  useEffect(() => { void load() }, [childId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!goals) return null
  const patch = (i: number, p: Partial<Goal>) => setGoals(g => (g ?? []).map((x, j) => (j === i ? { ...x, ...p } : x)))
  const dirty = JSON.stringify(goals) !== saved
  const save = async () => { try { await api.setGoals(childId, goals); toast.success(tr('Objectifs enregistrés', 'Goals saved')); await load() } catch (e) { err(e) } }
  return (
    <Card>
      <CardHeader>
        <Title icon={Target}>{tr('Objectifs de bien-être', 'Wellbeing goals')} · {name}</Title>
        <CardDescription>
          {tr('Un objectif n’est pas une limite : rien n’est bloqué. L’enfant voit sa progression, ses séries de jours réussis et ses badges (3, 7, 14, 30 jours).',
            'A goal is not a limit: nothing is blocked. The child sees their progress, streaks of successful days and badges (3, 7, 14, 30 days).')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <GoalRows progress={progress} />
        {goals.map((g, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 border p-2">
            <div className="w-48"><OptionSelect aria={tr('Catégorie', 'Category')} value={g.category} onChange={v => patch(i, { category: v })} options={catOptions(true)} /></div>
            <span className="text-xs">{tr('moins de', 'under')}</span>
            <Input className="w-20" type="number" min={0} max={720} step={5} value={g.maxMin} aria-label={tr('Minutes par jour', 'Minutes per day')} onChange={e => patch(i, { maxMin: Math.max(0, Math.min(720, Number(e.target.value) || 0)) })} />
            <span className="text-xs">{tr('min / jour', 'min / day')}</span>
            <div className="w-44"><OptionSelect aria={tr('Jours', 'Days')} value={g.scope} onChange={v => patch(i, { scope: v })} options={[
              { value: 'all', label: tr('Tous les jours', 'Every day'), icon: CalendarDays }, { value: 'weekday', label: tr('Semaine', 'Weekdays'), icon: Briefcase }, { value: 'weekend', label: tr('Week-end', 'Weekends'), icon: Sun },
            ]} /></div>
            <Button variant="ghost" size="icon" className="ml-auto" aria-label={tr('Supprimer', 'Delete')} onClick={() => setGoals(x => (x ?? []).filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={goals.length >= 10} onClick={() => setGoals(x => [...(x ?? []), { category: 'games', maxMin: 120, scope: 'weekday' }])}><Plus />{tr('Ajouter un objectif', 'Add a goal')}</Button>
          {dirty && <Button onClick={save}>{tr('Enregistrer', 'Save')}</Button>}
        </div>
      </CardContent>
    </Card>
  )
}

/** Carte de chaleur jour × heure : où se concentre l'usage (moyenne sur 4 semaines). Partagée parent / enfant. */
export function HeatmapCard({ load, name }: { load: () => Promise<Heatmap>; name?: string }) {
  useLang()
  const [h, setH] = useState<Heatmap | null>(null)
  useEffect(() => { load().then(setH).catch(() => undefined) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!h) return null
  const days = [tr('Lun', 'Mon'), tr('Mar', 'Tue'), tr('Mer', 'Wed'), tr('Jeu', 'Thu'), tr('Ven', 'Fri'), tr('Sam', 'Sat'), tr('Dim', 'Sun')]
  return (
    <Card>
      <CardHeader>
        <Title icon={Globe}>{tr('Quand l’écran est utilisé', 'When the screen is used')}{name ? ` · ${name}` : ''}</Title>
        <CardDescription>{tr(`Minutes moyennes par heure, sur ${h.days} jours. Plus c’est foncé, plus c’est utilisé.`, `Average minutes per hour over ${h.days} days. Darker means heavier use.`)}</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <div className="min-w-[34rem] space-y-0.5">
          {h.cells.map((row, wd) => (
            <div key={wd} className="flex items-center gap-0.5">
              <span className="w-8 shrink-0 text-xs text-muted-foreground">{days[wd]}</span>
              {row.map((v, hr) => (
                <div key={hr} className="h-5 flex-1 bg-brand" style={{ opacity: v > 0 && h.peak > 0 ? 0.12 + 0.88 * (v / h.peak) : 0.04 }} title={`${days[wd]} ${String(hr).padStart(2, '0')} h : ${(v / 10).toFixed(1)} min`} />
              ))}
            </div>
          ))}
          <div className="ml-8 flex justify-between text-[10px] text-muted-foreground tabular-nums"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>24 h</span></div>
        </div>
      </CardContent>
    </Card>
  )
}

/** Vue enfant : mêmes règles que celles du parent (transparence) — invité, pause d'internet, plages horaires, objectifs, heatmap. */
export function KidExtras() {
  useLang()
  const [guest, setGuest] = useState<TimedFlag | null>(null)
  const [net, setNet] = useState<TimedFlag | null>(null)
  const [rules, setRules] = useState<TimeWindow[]>([])
  const [progress, setProgress] = useState<GoalProgress[]>([])
  useEffect(() => {
    const load = () => {
      api.myFlag('guest').then(setGuest).catch(() => undefined)
      api.myFlag('netpause').then(setNet).catch(() => undefined)
      api.myGoals().then(r => setProgress(r.progress)).catch(() => undefined)
    }
    load(); api.myWindows().then(w => setRules(w.rules)).catch(() => undefined)
    const t = setInterval(() => { if (!document.hidden) load() }, 30_000)
    return () => clearInterval(t)
  }, [])
  const at = (f: TimedFlag | null) => new Date((f?.until ?? 0) * 1000).toLocaleTimeString(tr('fr-FR', 'en-GB'), { hour: '2-digit', minute: '2-digit' })
  const cats = [...new Set(rules.map(r => r.category))]
  return (
    <>
      {guest?.active && <Card className="border-brand/50 bg-brand/10"><CardContent className="flex items-center gap-3"><UserRoundCheck className="size-5 shrink-0 text-brand" aria-hidden />{tr(`Mode invité jusqu’à ${at(guest)} : tes limites sont levées.`, `Guest mode until ${at(guest)}: your limits are lifted.`)}</CardContent></Card>}
      {net?.active && <Card className="border-hot/50 bg-hot/10"><CardContent className="flex items-center gap-3"><WifiOff className="size-5 shrink-0 text-hot" aria-hidden />{tr(`Internet est coupé jusqu’à ${at(net)}.`, `The internet is paused until ${at(net)}.`)}</CardContent></Card>}
      {cats.length > 0 && (
        <Card>
          <CardHeader><Title icon={Clock4}>{tr('Tes plages horaires', 'Your time windows')}</Title></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {cats.map(c => <p key={c}><strong>{catName(c)}</strong> : {rules.filter(r => r.category === c).map(r => `${r.start}–${r.end} (${DAY_ORDER.filter(d => r.days.includes(d)).map(dayName).join('')})`).join(', ')}</p>)}
          </CardContent>
        </Card>
      )}
      {progress.length > 0 && <Card><CardHeader><Title icon={Target}>{tr('Tes objectifs', 'Your goals')}</Title></CardHeader><CardContent><GoalRows progress={progress} /></CardContent></Card>}
    </>
  )
}
