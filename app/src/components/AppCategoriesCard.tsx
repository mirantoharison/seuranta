import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Shapes, X } from 'lucide-react'
import AppPicker from '@/components/AppPicker'
import { AppIcon, CatIcon, Title, label } from '@/components/stats'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, type KnownApp } from '@/lib/api'
import { CATEGORIES } from '@/lib/format'
import { tr } from '@/lib/i18n'

/**
 * Reclassement manuel : ranger une application dans une autre catégorie que celle devinée par le serveur
 * (ex. « javaw » est classé Jeux). Chaque changement est enregistré tout de suite.
 * IMPORTANT : vaut pour la suite seulement — le temps déjà compté reste dans sa catégorie d'origine.
 */
export default function AppCategoriesCard({ childId, name }: { childId: number; name: string }) {
  const [known, setKnown] = useState<KnownApp[]>([])
  const [cats, setCats] = useState<Record<string, string>>({})
  const loadKnown = () => { api.knownApps(childId).then(setKnown).catch(() => undefined) }
  useEffect(() => {
    loadKnown()
    api.appCategories(childId).then(setCats).catch(() => undefined)
  }, [childId]) // eslint-disable-line react-hooks/exhaustive-deps

  const fileOf = (e: string) => known.find(k => k.exe === e)?.file ?? `${e}.exe`
  const set = async (exe: string, category: string) => {
    try {
      await api.setAppCategory(childId, exe, category)
      setCats(c => {
        const n = { ...c }
        if (category) n[exe] = category
        else delete n[exe]
        return n
      })
    } catch (e) { toast.error((e as Error).message) }
  }
  // Choisir une application déjà reclassée la retire (même geste que les applications toujours autorisées).
  const pick = (exe: string) => {
    if (cats[exe]) void set(exe, '')
    else void set(exe, known.find(k => k.exe === exe)?.category ?? 'other')
  }
  const entries = Object.entries(cats).sort(([a], [b]) => a.localeCompare(b))

  return (
    <Card>
      <CardHeader>
        <Title icon={Shapes}>{tr(`Reclasser une application · ${name}`, `Re-file an application · ${name}`)}</Title>
        <CardDescription>{tr('Change la catégorie d’une application (donc ses limites). Ne s’applique qu’au temps compté à partir de maintenant : l’historique ne change pas.', 'Changes an application’s category (and so its limits). Only applies to time counted from now on: history does not change.')}{' '}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {entries.length > 0 && (
          <ul className="divide-y divide-foreground/15 border-y border-foreground/15">
            {entries.map(([exe, cat]) => (
              <li key={exe} className="flex items-center gap-3 py-2">
                <AppIcon exe={exe} />
                <span className="flex-1 truncate font-mono font-medium">{fileOf(exe)}</span>
                <Select value={cat} onValueChange={v => { if (v) void set(exe, v) }}>
                  <SelectTrigger className="w-48 text-xs" aria-label={tr(`Catégorie de ${fileOf(exe)}`, `Category of ${fileOf(exe)}`)}>
                    <SelectValue><CatIcon cat={cat} />{label(cat)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {CATEGORIES.map(c => <SelectItem key={c} value={c} className="text-xs"><CatIcon cat={c} />{label(c)}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button variant="ghost" size="icon-sm" aria-label={tr(`Retirer le reclassement de ${fileOf(exe)}`, `Remove the re-filing of ${fileOf(exe)}`)} onClick={() => void set(exe, '')}><X /></Button>
              </li>
            ))}
          </ul>
        )}
        <AppPicker apps={known} selected={Object.keys(cats)} onOpen={loadKnown} onPick={pick} checkedLabel={tr('déjà reclassée', 'already filed')} />
      </CardContent>
    </Card>
  )
}
