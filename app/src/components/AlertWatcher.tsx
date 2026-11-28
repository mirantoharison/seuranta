import { useEffect, useState } from 'react'
import { Ban, Moon, TriangleAlert, type LucideIcon } from 'lucide-react'
import AskMoreButtons from '@/components/AskMoreButtons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type KidAlert } from '@/lib/api'
import { canLaunch } from '@/lib/launch'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'

const POLL_MS = 3_000 // doit rester < alertWait de l'agent (cmd/agent/alert_windows.go) : il laisse 2 lectures avant sa fenêtre de secours
const SEEN_KEY = 'seuranta.kid-alert-seen'

const KIND: Record<KidAlert['kind'], { icon: LucideIcon; tone: string }> = {
  warn: { icon: TriangleAlert, tone: 'text-warn' },
  block: { icon: Ban, tone: 'text-hot' },
  notice: { icon: Ban, tone: 'text-hot' },
  minimize: { icon: Ban, tone: 'text-hot' },
  lock: { icon: Moon, tone: 'text-brand' },
}

/**
 * Alertes de l'agent (« plus que 5 min », « temps écoulé », « heure de dormir ») montrées dans une fenêtre de l'app,
 * du même style que la confirmation de déconnexion, à la place de la fenêtre système Windows.
 * Lire une alerte l'ACCUSE auprès du serveur : l'agent sait alors qu'il n'a pas besoin de sa fenêtre de secours.
 * Si l'app est fermée, réduite (page masquée : plus de lecture) ou pas connectée, l'agent affiche la sienne.
 * IMPORTANT : la lecture s'arrête quand la page est masquée (usePoll) — sinon une alerte serait « accusée » sans que
 * personne ne la voie, et l'agent n'afficherait pas son secours.
 */
export default function AlertWatcher() {
  const poll = usePoll(api.myAlert, POLL_MS, [])
  const [shown, setShown] = useState<KidAlert | null>(null)

  useEffect(() => {
    const a = poll.data
    if (!a) return
    let seen = 0
    try { seen = Number(localStorage.getItem(SEEN_KEY)) || 0 } catch { /* première lecture */ }
    if (a.id <= seen) return // déjà montrée (rechargement de l'app, ou deuxième lecture de la même alerte)
    try { localStorage.setItem(SEEN_KEY, String(a.id)) } catch { /* mémorisation facultative */ }
    setShown(a)
    // Dans l'app Tauri : ramène la fenêtre au premier plan, pour que l'enfant la voie même si elle était derrière.
    if (canLaunch()) void import('@tauri-apps/api/core').then(m => m.invoke('show_main_window')).catch(() => undefined)
  }, [poll.data])

  const k = shown ? KIND[shown.kind] : null
  return (
    <Dialog open={!!shown} onOpenChange={o => { if (!o) setShown(null) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{k && <k.icon className={cn('size-5', k.tone)} aria-hidden />}{shown?.title}</DialogTitle>
          <DialogDescription>{shown?.message}</DialogDescription>
        </DialogHeader>
        {shown && shown.kind !== 'lock' && shown.category && <AskMoreButtons category={shown.category} />}
        <DialogFooter><Button onClick={() => setShown(null)}>OK</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
