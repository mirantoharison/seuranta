import { useSyncExternalStore } from 'react'

/**
 * Langue de l'interface (FR / EN). Pas de fichier de dictionnaire : chaque texte porte ses deux versions à l'endroit
 * où il est affiché (`tr('Bonjour', 'Hello')`), ce qui garde les traductions à côté du code qu'elles servent.
 * IMPORTANT : les écrans historiques ne sont pas encore tous traduits ; la navigation et les écrans récents le sont.
 */
export type Lang = 'fr' | 'en'
const KEY = 'monitor.lang'
const listeners = new Set<() => void>()

function initial(): Lang {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'fr' || v === 'en') return v
  } catch { /* stockage indisponible */ }
  return navigator.language?.toLowerCase().startsWith('en') ? 'en' : 'fr'
}
let current: Lang = initial()

export const getLang = (): Lang => current
export function setLang(l: Lang) {
  current = l
  try { localStorage.setItem(KEY, l) } catch { /* langue non mémorisée */ }
  document.documentElement.lang = l
  listeners.forEach(f => f())
}

/** Texte dans la langue courante (à appeler pendant le rendu d'un composant qui utilise `useLang`). */
export const tr = (fr: string, en: string) => (current === 'en' ? en : fr)
export const locale = () => (current === 'en' ? 'en-GB' : 'fr-FR')

/** À appeler dans un composant pour qu'il se redessine quand la langue change. */
export function useLang(): Lang {
  return useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f) } }, () => current)
}
