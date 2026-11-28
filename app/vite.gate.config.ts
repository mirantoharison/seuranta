import { readFileSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Build de l'écran d'accès seul (sans l'app) : sorti dans le dossier embarqué par l'agent Go (cmd/agent/gateui).
// IMPORTANT : `base: './'` (chemins relatifs) et `emptyOutDir` ; le dossier est RÉGÉNÉRÉ à chaque build (cf. scripts/build.ps1).
// Version de l'application = celle de l'installateur Tauri (tauri.conf.json), pas celle de package.json.
const APP_VERSION = (JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'src-tauri/tauri.conf.json'), 'utf8')) as { version: string }).version

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  base: './',
  clearScreen: false,
  build: {
    outDir: path.resolve(import.meta.dirname, '../cmd/agent/gateui'),
    emptyOutDir: true,
    rollupOptions: { input: path.resolve(import.meta.dirname, 'gate.html') },
  },
})
