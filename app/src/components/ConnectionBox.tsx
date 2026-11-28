import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import { AuthMethods } from '@/components/AuthMethods'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, type Child } from '@/lib/api'
import { usePoll } from '@/lib/usePoll'

const err = (e: unknown) => toast.error((e as Error).message)

/** QR code de l'URI otpauth:// : généré ici, dans l'app — le secret ne passe par aucun service externe. */
function Qr({ uri }: { uri: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(uri, { margin: 1, width: 192 }).then(setSrc).catch(() => setSrc('')) }, [uri])
  return src ? <img src={src} width={192} height={192} alt="QR code à scanner avec l'application d'authentification" className="bg-white" /> : <div className="size-48 bg-muted" />
}

/** Modes de connexion d'un enfant : état de chacun, configuration de l'authentificateur, révocation des passkeys. */
export default function ConnectionBox({ child }: { child: Child }) {
  const auth = usePoll(() => api.childAuth(child.id), 0, [child.id])
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [code, setCode] = useState('')

  const start = async () => {
    try { setSetup(await api.totpSetup(child.id)); setCode('') } catch (e) { err(e) }
  }
  const confirm = async () => {
    try {
      await api.totpConfirm(child.id, code.trim())
      toast.success('Authentificateur configuré')
      setSetup(null)
      auth.reload()
    } catch (e) { err(e) }
  }
  const reset = async () => {
    if (!window.confirm(`Réinitialiser l'authentificateur de ${child.name} ? Son application ne fonctionnera plus.`)) return
    try { await api.totpReset(child.id); auth.reload() } catch (e) { err(e) }
  }
  const revoke = async () => {
    if (!window.confirm(`Révoquer tous les passkeys de ${child.name} ?`)) return
    try { await api.revokePasskeys(child.id); auth.reload() } catch (e) { err(e) }
  }

  if (!auth.data) return <p className="w-full text-muted-foreground">{auth.error ?? 'Chargement…'}</p>
  const st = auth.data
  return (
    <div className="w-full border-t pt-2">
      <AuthMethods state={st} actions={{
        totp: st.totp
          ? <Button size="sm" variant="outline" onClick={reset}>Réinitialiser</Button>
          : <Button size="sm" onClick={start}>Configurer</Button>,
        passkey: st.passkeys > 0 ? <Button size="sm" variant="outline" onClick={revoke}>Révoquer</Button> : undefined,
      }} />

      <Dialog open={!!setup} onOpenChange={o => { if (!o) setSetup(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Authentificateur de {child.name}</DialogTitle>
            <DialogDescription>Scanne ce QR code avec Google Authenticator (ou équivalent), puis saisis le code à 6 chiffres affiché pour confirmer.</DialogDescription>
          </DialogHeader>
          {setup && (
            <div className="flex flex-col items-center gap-3">
              <Qr uri={setup.uri} />
              <div className="text-center text-muted-foreground">Ou saisis ce secret à la main :<br /><code className="select-all text-foreground">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code></div>
              <Input inputMode="numeric" autoComplete="off" maxLength={6} value={code} aria-label="Code à 6 chiffres" placeholder="000000"
                onChange={e => setCode(e.target.value.replace(/\D/g, ''))} className="max-w-40 text-center text-lg tracking-[0.5em]" />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSetup(null)}>Annuler</Button>
            <Button disabled={code.length !== 6} onClick={confirm}>Confirmer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
