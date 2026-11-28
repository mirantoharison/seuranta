import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import GateScreen, { gateParamsFromHash, setGateParams } from './pages/GateScreen.tsx'

/**
 * Point d'entrée de l'écran d'accès, SEPARÉ de l'app (build `npm run build:gate` → cmd/agent/gateui, embarqué dans
 * l'agent Windows qui l'affiche dans une fenêtre WebView2). L'agent sert cette page et relaie ses appels vers le serveur
 * en ajoutant le jeton de l'appareil : la page appelle donc des chemins relatifs et ne voit jamais le jeton.
 * `window.__GATE__` (posé par l'agent) ne sert qu'à dire « mode agent » ; en test dans un navigateur : `/gate.html#s=…&t=…`.
 */
const injected = (window as unknown as { __GATE__?: { relay?: boolean } }).__GATE__
if (injected?.relay) setGateParams('', '')
else gateParamsFromHash()

// Avant la première réponse du serveur (qui donne le thème de l'app) : le thème de Windows, pour éviter un éclair clair/sombre.
document.documentElement.classList.toggle('dark', window.matchMedia('(prefers-color-scheme: dark)').matches)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GateScreen />
  </StrictMode>,
)
