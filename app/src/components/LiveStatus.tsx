import { Badge } from '@/components/ui/badge'
import type { Live } from '@/lib/api'
import { CATEGORY_LABEL } from '@/lib/format'

/**
 * Ce qui est décompté À L'INSTANT, d'après la dernière mesure de l'agent. Rend visible pourquoi
 * un compteur n'avance pas (pause, absence, agent éteint) plutôt que de laisser croire à un bug.
 * `serverNow` (horloge du serveur) sert à dater la mesure : celle de l'écran peut être décalée.
 */
export default function LiveStatus({ live, serverNow }: { live?: Live; serverNow?: number }) {
  // IMPORTANT : un serveur plus ancien que l'app n'envoie pas `live`. Sans ce garde-fou, React
  // plante et toute la page reste blanche ; on affiche plutôt un message qui dit quoi faire.
  if (!live || serverNow === undefined) {
    return <Badge variant="outline">Serveur trop ancien : redémarre monitor-server.exe</Badge>
  }
  if (live.state === 'unknown') return <Badge variant="outline">Agent : aucune mesure reçue</Badge>
  const age = live.seenAt ? Math.max(0, serverNow - live.seenAt) : 0
  if (live.state === 'offline') return <Badge variant="destructive">Agent hors-ligne depuis {age} s — rien n&apos;est décompté</Badge>
  const cat = live.category ? CATEGORY_LABEL[live.category] ?? live.category : ''
  if (live.state === 'counting') {
    // `also` : applis visibles avec du son hors premier plan (écran partagé), décomptées en parallèle.
    const also = (live.also ?? []).map(c => CATEGORY_LABEL[c] ?? c)
    return <Badge>● Décompté : {[cat, ...also].join(' + ')}{live.audio ? ' (son en cours)' : ''}</Badge>
  }
  return <Badge variant="secondary">⏸ En pause — rien n&apos;est décompté{cat ? ` (${cat})` : ''}</Badge>
}
