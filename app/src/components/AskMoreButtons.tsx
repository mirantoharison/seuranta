import { useState } from 'react'
import { toast } from 'sonner'
import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { label } from '@/components/stats'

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
      await api.askMore(category, m, 'Demandé depuis l’alerte')
      setSent(m)
      toast.success(`Demande de +${m} min de ${label(category)} envoyée à tes parents`)
      onSent?.()
    } catch (e) { toast.error((e as Error).message) }
    setBusy(null)
  }
  if (sent) return <span className="text-muted-foreground">Demande de +{sent} min envoyée.</span>
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">Demander du temps :</span>
      {CHOICES.map(m => <Button key={m} size="sm" variant="outline" disabled={busy !== null} onClick={() => ask(m)}><Send />+{m} min</Button>)}
    </div>
  )
}
