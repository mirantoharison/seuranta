import { useEffect, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { store } from '@/lib/api'
import { clearIconCache } from '@/lib/appIcons'
import { ensureServer } from '@/lib/launch'
import { useLang } from '@/lib/i18n'
import { clearPollCache } from '@/lib/usePoll'
import Connect from '@/pages/Connect'
import Dashboard from '@/pages/Dashboard'
import Kid from '@/pages/Kid'
import Login from '@/pages/Login'

/** Routage minimal par état : pas de router, 4 écrans suffisent. */
export default function App() {
  useLang() // la langue change : tout l'écran se redessine, quel que soit l'écran
  const [, bump] = useState(0)
  const refresh = () => bump(n => n + 1)
  // Démarrage de secours du serveur (réglage « Serveur » → option), seulement côté parent : l'écran enfant ne lance jamais le serveur.
  useEffect(() => { if (store.mode === 'parent') void ensureServer(store.server).then(refresh) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const reset = () => { clearPollCache(); clearIconCache(); store.mode = null; store.parentToken = null; store.deviceToken = null; refresh() }
  const logout = () => { clearPollCache(); store.parentToken = null; refresh() }

  let screen
  if (!store.mode) screen = <Connect onDone={refresh} />
  else if (store.mode === 'kid') screen = <Kid onReset={reset} />
  else if (!store.parentToken) screen = <Login onDone={refresh} onReset={reset} />
  else screen = <Dashboard onLogout={logout} />

  return (<>{screen}<Toaster position="top-center" /></>)
}
