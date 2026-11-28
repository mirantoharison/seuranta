import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Play, Trophy } from 'lucide-react'
import { AppIcon, CatIcon, Title, label } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import AppTitles from '@/components/AppTitles'
import { api, type AppUsage } from '@/lib/api'
import { CATEGORY_COLOR, fmtDuration } from '@/lib/format'
import { canLaunch, launchApp } from '@/lib/launch'

const TOP = 10

/**
 * Les applications les plus utilisées aujourd'hui, avec leur icône, leur durée et un bouton pour les lancer.
 * `blockedCats` : catégories dont la limite est atteinte (lancer ne servirait à rien : l'agent la refermerait) ;
 * `locked` : heure de dormir. `paths` : chemins déclarés par l'agent ; une appli sans chemin ne peut pas être lancée.
 */
export default function TopApps({ apps, paths, blockedCats, locked }: {
  apps: AppUsage[]; paths: Record<string, string>; blockedCats: Set<string>; locked: boolean
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const inApp = canLaunch()
  const top = apps.slice(0, TOP)
  const total = Math.max(1, top.reduce((n, a) => n + a.seconds, 0))

  const run = async (a: AppUsage) => {
    setBusy(a.exe)
    try {
      await launchApp(paths[a.exe])
      toast.success(`${a.exe} se lance…`)
    } catch (e) { toast.error(`${a.exe} : ${(e as Error).message}`) }
    // Petit délai : le temps que la fenêtre apparaisse, et un double clic ne lance pas deux fois.
    setTimeout(() => setBusy(null), 1500)
  }

  /** Pourquoi le bouton est inactif (vide = actif). */
  const why = (a: AppUsage) =>
    !inApp ? 'Le lancement fonctionne dans l’application Monitor.'
      : locked ? 'C’est l’heure de dormir.'
        : blockedCats.has(a.category) ? `Tu as atteint ta limite en ${label(a.category)}.`
          : !paths[a.exe] ? 'Chemin inconnu : l’agent ne l’a pas encore transmis.'
            : ''

  if (top.length === 0) return null
  return (
    <Card>
      <CardHeader>
        <Title icon={Trophy}>Tes applications préférées</Title>
        <CardDescription>Les {top.length > 1 ? `${top.length} ` : ''}plus utilisées aujourd’hui. Lancer une application ne contourne pas tes limites.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="divide-y divide-foreground/15 border-y border-foreground/15">
          {top.map((a, i) => {
            const reason = why(a)
            return (
              <li key={a.exe} className="flex items-start gap-3 py-2.5">
                <span className="w-5 shrink-0 text-center leading-7 tabular-nums text-muted-foreground">{i + 1}</span>
                <AppIcon exe={a.exe} className="size-7" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{a.exe}</span>
                    <CatIcon cat={a.category} className="size-3.5" />
                  </div>
                  {/* Chemin de l'exécutable : ce que « Lancer » démarrera (rien de caché). */}
                  <div className="truncate text-[11px] text-muted-foreground" title={paths[a.exe] ?? 'Chemin non transmis par l’agent'}>
                    {paths[a.exe] ?? 'Chemin inconnu (l’agent ne l’a pas encore transmis)'}
                  </div>
                  <AppTitles exe={a.exe} load={api.myAppTitles} />
                  <div className="h-1.5 w-full bg-muted"><div className="h-full" style={{ width: `${(a.seconds / total) * 100}%`, background: CATEGORY_COLOR[a.category] }} /></div>
                </div>
                <span className="w-20 shrink-0 text-right leading-7 tabular-nums">{fmtDuration(a.seconds)}</span>
                <span title={reason || `Lancer ${a.exe}`}>
                  <Button size="sm" variant="outline" disabled={!!reason || busy === a.exe} aria-label={`Lancer ${a.exe}`} onClick={() => run(a)}>
                    {busy === a.exe ? <Loader2 className="animate-spin" /> : <Play />}Lancer
                  </Button>
                </span>
              </li>
            )
          })}
        </ol>
        {!inApp && <p className="mt-3 text-muted-foreground">Les boutons « Lancer » sont actifs dans l’application Monitor installée sur ce PC.</p>}
      </CardContent>
    </Card>
  )
}
