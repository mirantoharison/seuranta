import { Check, Fingerprint, Hash, Minus, ShieldCheck, type LucideIcon } from 'lucide-react'
import type { AuthState } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Une ligne par mode de connexion, avec son état de configuration (même rendu côté parent et côté enfant). */
export function AuthRow({ icon: Icon, title, on, detail, actions }: { icon: LucideIcon; title: string; on: boolean; detail: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 py-2">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="mr-auto min-w-40">
        <div className="font-medium">{title}</div>
        <div className="text-muted-foreground">{detail}</div>
      </div>
      <span className={cn('flex items-center gap-1 px-2 py-0.5 font-medium', on ? 'bg-ok/15 text-ok' : 'bg-muted text-muted-foreground')}>
        {on ? <Check className="size-3.5" aria-hidden /> : <Minus className="size-3.5" aria-hidden />}
        {on ? 'Configuré' : 'Non configuré'}
      </span>
      {actions}
    </div>
  )
}

/** Les trois modes dans l'ordre. `actions` : boutons propres à chaque mode (réservés au parent). */
export function AuthMethods({ state, actions = {} }: { state: AuthState; actions?: { totp?: React.ReactNode; passkey?: React.ReactNode } }) {
  return (
    <div className="divide-y">
      <AuthRow icon={Hash} title="Code de l'appareil" on={state.code} detail="Code permanent, toujours disponible." />
      <AuthRow icon={ShieldCheck} title="Application d'authentification" on={state.totp}
        detail={state.totp ? 'Prénom + code à 6 chiffres de Google Authenticator ou équivalent.' : 'Google Authenticator, Microsoft Authenticator, Aegis…'} actions={actions.totp} />
      <AuthRow icon={Fingerprint} title="Passkey" on={state.passkeys > 0}
        detail={state.passkeys > 0 ? `${state.passkeys} passkey enregistré${state.passkeys > 1 ? 's' : ''}.` : 'Windows Hello ou clé de sécurité, créé depuis l’écran enfant.'} actions={actions.passkey} />
    </div>
  )
}
