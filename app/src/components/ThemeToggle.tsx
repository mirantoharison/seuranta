import { useEffect } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { api, store } from '@/lib/api'
import { tr, lazy } from '@/lib/i18n'

const ORDER = ['system', 'light', 'dark'] as const
const LABEL = lazy(() => ({ system: tr('Thème : système', 'Theme: system'), light: tr('Thème : clair', 'Theme: light'), dark: tr('Thème : sombre', 'Theme: dark') } as const))
const ICON = { system: Monitor, light: Sun, dark: Moon } as const

/** Cycle système → clair → sombre : un seul bouton, pas de menu pour trois choix. */
export default function ThemeToggle() {
  const { theme = 'system', setTheme } = useTheme()
  const current = (ORDER as readonly string[]).includes(theme) ? (theme as (typeof ORDER)[number]) : 'system'
  const Icon = ICON[current]
  // Sur l'appareil d'un enfant, le thème est signalé au serveur : l'écran d'accès (autre processus) le suit.
  useEffect(() => { if (store.mode === 'kid' && store.deviceToken) api.setMyTheme(current).catch(() => undefined) }, [current])
  return (
    <Button variant="ghost" size="icon" aria-label={LABEL[current]} title={LABEL[current]}
      onClick={() => setTheme(ORDER[(ORDER.indexOf(current) + 1) % ORDER.length])}>
      <Icon className="size-4" />
    </Button>
  )
}
