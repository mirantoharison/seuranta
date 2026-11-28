import { useState } from 'react'
import { toast } from 'sonner'
import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { label } from '@/components/stats'
import { tr } from '@/lib/i18n'

const CHOICES = [15, 30]

/**
 * « Demander du temps » directement depuis l'alerte (limite atteinte ou proche), sans repasser par le menu :
 * envoie la même demande que l'écran « Demander du temps » ; le parent la voit dans ses demandes.
 */
export default function AskMoreButtons({ category, onSent }: { category: string; onSent?: () => void }) {
  const [busy, setBusy] = useState<number | null>(null)
  const [sent, setSent] = useState<number | null>(null)
  const ask = async (m: number) => {
    setBusy(m)
    try {
      await api.askMore(category, m, tr('Demandé depuis l’alerte', 'Requested from the alert'))
      setSent(m)
      toast.success(tr(`Demande de +${m} min de ${label(category)} envoyée à tes parents`, `Request for +${m} min of ${label(category)} sent to your parents`))
      onSent?.()
    } catch (e) { toast.error((e as Error).message) }
    setBusy(null)
  }
  if (sent) return <span className="text-muted-foreground">{tr(`Demande de +${sent} min envoyée.`, `Request for +${sent} min sent.`)}</span>
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">{tr('Demander du temps :', 'Ask for more time:')}</span>
      {CHOICES.map(m => <Button key={m} size="sm" variant="outline" disabled={busy !== null} onClick={() => ask(m)}><Send />+{m} min</Button>)}
    </div>
  )
}
