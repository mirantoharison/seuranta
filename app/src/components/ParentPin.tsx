import { useEffect, useState } from 'react'
import { ArrowLeft, Loader2, Lock, LogIn, ShieldAlert } from 'lucide-react'
import AuthLayout from '@/components/AuthLayout'
import { IconField } from '@/components/IconField'
import { Button } from '@/components/ui/button'
import { api, store } from '@/lib/api'

/**
 * Saisie du PIN parent : création au premier lancement (avec confirmation), connexion ensuite.
 * Partagée par l'écran de connexion classique (Login) et par la 2e étape de la configuration (Connect).
 * - `inWizard` : on arrive d'une configuration en cours → étape « 2 sur 2 » et bouton Retour vers l'étape 1.
 * - sans `inWizard` : simple reconnexion ; « Changer de serveur » (onReset) repart de zéro.
 */
export default function ParentPin({ onDone, inWizard = false, onBack, onReset }: { onDone: () => void; inWizard?: boolean; onBack?: () => void; onReset?: () => void }) {
  const [setup, setSetup] = useState<boolean | null>(null)
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.status().then(s => setSetup(s.setup)).catch(e => { setError((e as Error).message); setSetup(true) })
  }, [])

  const creating = setup === false
  const mismatch = creating && confirm.length > 0 && confirm !== pin
  const ready = setup !== null && pin.length >= 4 && (!creating || confirm === pin)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const { token } = await (creating ? api.setup(pin) : api.login(pin))
      store.parentToken = token
      onDone()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <AuthLayout step={inWizard || creating ? { current: 2, total: 2 } : undefined}
      title={creating ? 'Crée ton PIN parent' : 'Espace parent'}
      description={creating ? 'Il protège les limites : choisis-en un d’au moins 4 caractères.' : 'Entre ton PIN pour accéder au suivi.'}
      footer={<>Les données restent sur ton serveur : l&apos;app ne voit que l&apos;application au premier plan et le temps passé.</>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (ready && !busy) void submit() }}>
        <IconField icon={Lock} id="pin" label={creating ? 'Nouveau PIN' : 'PIN'} type="password" autoFocus autoComplete={creating ? 'new-password' : 'current-password'}
          value={pin} disabled={busy} onChange={e => setPin(e.target.value)} className="text-center text-lg tracking-widest"
          hint={creating ? 'Sans lui, personne ne peut changer les limites : garde-le pour toi.' : 'Le PIN protège les limites et l’historique de tes enfants.'} />
        {creating && (
          <IconField icon={Lock} id="pin2" label="Confirme le PIN" type="password" autoComplete="new-password" value={confirm} disabled={busy}
            onChange={e => setConfirm(e.target.value)} className="text-center text-lg tracking-widest" aria-invalid={mismatch}
            hint={mismatch ? 'Les deux PIN ne sont pas identiques.' : 'Saisis-le une seconde fois pour éviter une faute de frappe.'} />
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 border border-destructive/50 bg-destructive/10 px-3 py-2 text-destructive">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{error}
          </p>
        )}
        <div className="space-y-2">
          <Button type="submit" className="w-full" disabled={!ready || busy}>
            {busy ? <Loader2 className="animate-spin" /> : <LogIn />}
            {busy ? 'Connexion…' : creating ? 'Créer le PIN et entrer' : 'Entrer'}
          </Button>
          {inWizard && onBack && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={onBack}><ArrowLeft />Retour</Button>}
          {!inWizard && onReset && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={onReset}>Changer de serveur</Button>}
        </div>
      </form>
    </AuthLayout>
  )
}
