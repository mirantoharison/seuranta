import { readFileSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Version de l'application = celle de l'installateur Tauri (tauri.conf.json), pas celle de package.json.
// Définie ici ET dans vite.gate.config.ts : l'écran d'accès l'affiche (aperçu en navigateur compris).
const APP_VERSION = (JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'src-tauri/tauri.conf.json'), 'utf8')) as { version: string }).version

// IMPORTANT : port fixe + strictPort, Tauri (devUrl) doit retrouver exactement ce port.
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
})
