import { useEffect, useState } from 'react'
import { ArrowLeft, Loader2, Lock, LogIn, ShieldAlert } from 'lucide-react'
import AuthLayout from '@/components/AuthLayout'
import { IconField } from '@/components/IconField'
import { Button } from '@/components/ui/button'
import { api, store } from '@/lib/api'
import { tr } from '@/lib/i18n'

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
      title={creating ? tr('Crée ton PIN parent', 'Create your parent PIN') : tr('Espace parent', 'Parent area')}
      description={creating ? tr('Il protège les limites : choisis-en un d’au moins 4 caractères.', 'It protects the limits: choose one of at least 4 characters.') : tr('Entre ton PIN pour accéder au suivi.', 'Enter your PIN to access tracking.')}
      footer={<>{tr('Les données restent sur ton serveur : l\'app ne voit que l\'application au premier plan et le temps passé.', 'Data stays on your server: the app only sees the foreground application and the time spent.')}</>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (ready && !busy) void submit() }}>
        <IconField icon={Lock} id="pin" label={creating ? tr('Nouveau PIN', 'New PIN') : tr('PIN', 'PIN')} type="password" autoFocus autoComplete={creating ? 'new-password' : 'current-password'}
          value={pin} disabled={busy} onChange={e => setPin(e.target.value)} className="text-center text-lg tracking-widest"
          hint={creating ? tr('Sans lui, personne ne peut changer les limites : garde-le pour toi.', 'Without it, nobody can change the limits: keep it to yourself.') : tr('Le PIN protège les limites et l’historique de tes enfants.', 'The PIN protects your children’s limits and history.')} />
        {creating && (
          <IconField icon={Lock} id="pin2" label={tr('Confirme le PIN', 'Confirm the PIN')} type="password" autoComplete="new-password" value={confirm} disabled={busy}
            onChange={e => setConfirm(e.target.value)} className="text-center text-lg tracking-widest" aria-invalid={mismatch}
            hint={mismatch ? tr('Les deux PIN ne sont pas identiques.', 'The two PINs are not the same.') : tr('Saisis-le une seconde fois pour éviter une faute de frappe.', 'Enter it a second time to avoid a typo.')} />
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 border border-destructive/50 bg-destructive/10 px-3 py-2 text-destructive">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{error}
          </p>
        )}
        <div className="space-y-2">
          <Button type="submit" className="w-full" disabled={!ready || busy}>
            {busy ? <Loader2 className="animate-spin" /> : <LogIn />}
            {busy ? 'Connexion…' : creating ? tr('Créer le PIN et entrer', 'Create the PIN and enter') : 'Entrer'}
          </Button>
          {inWizard && onBack && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={onBack}><ArrowLeft />{tr('Retour', 'Back')}</Button>}
          {!inWizard && onReset && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={onReset}>{tr('Changer de serveur', 'Change server')}</Button>}
        </div>
      </form>
    </AuthLayout>
  )
}
