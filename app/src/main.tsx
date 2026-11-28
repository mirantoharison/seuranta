import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from 'next-themes'
// Police manuscrite embarquée (fichiers woff2 dans le bundle) : le logo reste manuscrit hors ligne.
import '@fontsource/caveat/latin-700.css'
import '@fontsource/caveat/latin-ext-700.css'
import './index.css'
import App from './App.tsx'

// IMPORTANT : zoom par défaut à 80 % via le webview Tauri (pas `zoom` CSS, qui fausse h-dvh et
// laisse une bande vide en bas). Gardé hors Tauri (navigateur de dev) où l'API n'existe pas.
if ('__TAURI_INTERNALS__' in window) {
  import('@tauri-apps/api/webview').then(m => m.getCurrentWebview().setZoom(0.8)).catch(() => { /* zoom par défaut conservé */ })
}

// IMPORTANT : `attribute="class"` pour coller au `@custom-variant dark` de index.css ;
// sans ThemeProvider, useTheme() (sonner) retombe silencieusement sur « system ».
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <App />
    </ThemeProvider>
  </StrictMode>,
)
