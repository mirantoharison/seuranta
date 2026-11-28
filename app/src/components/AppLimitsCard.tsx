import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Hourglass, X } from 'lucide-react'
import AppPicker from '@/components/AppPicker'
import { AppIcon, Title } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, type AppLimitRow, type KnownApp } from '@/lib/api'
import { fmtDuration } from '@/lib/format'
import { tr } from '@/lib/i18n'

const CHOICES = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240]
const DEFAULT_MIN = 30
const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}` : `${m} min`)

/**
 * Quota par application : un plafond de minutes PAR JOUR pour une application précise (ex. Discord : 30 min), en plus du
 * quota de sa catégorie — le plus strict gagne. Enregistré tout de suite à chaque changement.
 * IMPORTANT : pas de « demande de temps en plus » pour ce quota (elle relève le quota d'une catégorie, pas d'une appli).
 */
export default function AppLimitsCard({ childId, name }: { childId: number; name: string }) {
  const [known, setKnown] = useState<KnownApp[]>([])
  const [rows, setRows] = useState<AppLimitRow[]>([])
  const loadKnown = () => { api.knownApps(childId).then(setKnown).catch(() => undefined) }
  const loadRows = () => { api.appLimits(childId).then(setRows).catch(() => undefined) }
  useEffect(() => { loadKnown(); loadRows() }, [childId]) // eslint-disable-line react-hooks/exhaustive-deps

  const fileOf = (e: string) => known.find(k => k.exe === e)?.file ?? `${e}.exe`
  const set = async (exe: string, minutes: number) => {
    try { await api.setAppLimit(childId, exe, minutes); loadRows() } catch (e) { toast.error((e as Error).message) }
  }
  // Choisir une application déjà limitée la retire : un seul geste pour ajouter OU retirer.
  const pick = (exe: string) => { void set(exe, rows.some(r => r.exe === exe) ? 0 : DEFAULT_MIN) }

  return (
    <Card>
      <CardHeader>
        <Title icon={Hourglass}>{tr(`Quota par application · ${name}`, `Per-application quota · ${name}`)}</Title>
        <CardDescription>{tr('Un plafond de temps par jour pour une application précise, en plus du quota de sa catégorie (le plus strict s’applique). Ce que Seuranta fait ensuite suit les règles de sa catégorie, mais l’enfant ne peut pas demander de temps en plus pour ce quota.', 'A daily time cap for one specific application, on top of its category quota (the strictest applies). What Seuranta does next follows its category’s rules, but the child cannot ask for more time for this quota.')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length > 0 && (
          <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
            {rows.map(r => {
              const pct = Math.min(100, Math.round((r.usedSec / (r.minutes * 60)) * 100))
              return (
                <li key={r.exe} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="flex min-w-40 flex-1 items-center gap-2"><AppIcon exe={r.exe} /><span className="truncate font-mono font-medium">{fileOf(r.exe)}</span></span>
                  <span className="flex w-52 items-center gap-2 text-muted-foreground tabular-nums">
                    <span className="h-1.5 flex-1 bg-muted"><span className="block h-full bg-brand" style={{ width: `${pct}%` }} /></span>
                    {fmtDuration(r.usedSec)}
                  </span>
                  <Select value={String(r.minutes)} onValueChange={v => { if (v) void set(r.exe, Number(v)) }}>
                    <SelectTrigger className="w-32 text-xs" aria-label={`Quota par jour : ${fileOf(r.exe)}`}><SelectValue>{fmtMin(r.minutes)} / jour</SelectValue></SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      {(CHOICES.includes(r.minutes) ? CHOICES : [...CHOICES, r.minutes].sort((a, b) => a - b)).map(m => <SelectItem key={m} value={String(m)} className="text-xs">{fmtMin(m)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button variant="ghost" size="icon-sm" aria-label={tr(`Retirer le quota de ${fileOf(r.exe)}`, `Remove the quota of ${fileOf(r.exe)}`)} onClick={() => void set(r.exe, 0)}><X /></Button>
                </li>
              )
            })}
          </ul>
        )}
        <AppPicker apps={known} selected={rows.map(r => r.exe)} onOpen={loadKnown} onPick={pick} checkedLabel={tr('quota défini', 'quota set')} />
      </CardContent>
    </Card>
  )
}
