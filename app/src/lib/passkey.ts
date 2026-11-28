import { api, store } from '@/lib/api'
import { tr } from '@/lib/i18n'

/**
 * Passkeys (WebAuthn) côté appareil enfant. On s'appuie sur les helpers « JSON » du navigateur
 * (parse…OptionsFromJSON / toJSON) : le serveur parle en JSON base64url, sans conversion à la main.
 */

type Json = Record<string, unknown>
type PkStatic = {
  parseCreationOptionsFromJSON(o: Json): PublicKeyCredentialCreationOptions
  parseRequestOptionsFromJSON(o: Json): PublicKeyCredentialRequestOptions
}
type WithToJSON = { toJSON(): Json }

/** Vrai si le webview sait faire des passkeys ; sinon l'interface masque l'option plutôt que d'échouer au clic. */
export const passkeySupported = () =>
  typeof window !== 'undefined' && 'PublicKeyCredential' in window && 'parseCreationOptionsFromJSON' in PublicKeyCredential

const pk = () => PublicKeyCredential as unknown as PkStatic

/** Traduit les refus du navigateur (annulation, aucun passkey…) en message lisible. */
function explain(e: unknown): Error {
  const name = (e as { name?: string }).name
  if (name === 'NotAllowedError') return new Error(tr('Opération annulée ou aucun passkey disponible sur cet appareil', 'Cancelled, or no passkey available on this device'))
  if (name === 'InvalidStateError') return new Error(tr('Cet appareil a déjà un passkey', 'This device already has a passkey'))
  return e instanceof Error ? e : new Error(String(e))
}

/** Crée un passkey pour l'enfant de cet appareil (il doit déjà être connecté). */
export async function createPasskey(): Promise<void> {
  const { sid, options } = await api.passkeyBegin()
  let cred: Credential | null
  try {
    cred = await navigator.credentials.create({ publicKey: pk().parseCreationOptionsFromJSON((options as { publicKey: Json }).publicKey) })
  } catch (e) { throw explain(e) }
  if (!cred) throw new Error(tr('Aucun passkey créé', 'No passkey created'))
  await api.passkeyFinish(sid, (cred as unknown as WithToJSON).toJSON())
}

/** Présente un passkey pour des options reçues du serveur (écran d'accès) : retourne la réponse prête à envoyer. */
export async function getPasskeyAssertion(options: unknown): Promise<Json> {
  let cred: Credential | null
  try {
    cred = await navigator.credentials.get({ publicKey: pk().parseRequestOptionsFromJSON((options as { publicKey: Json }).publicKey) })
  } catch (e) { throw explain(e) }
  if (!cred) throw new Error(tr('Aucun passkey utilisé', 'No passkey used'))
  return (cred as unknown as WithToJSON).toJSON()
}

/** Se connecte avec un passkey : le serveur répond avec le jeton de l'appareil (enregistré ici). */
export async function loginWithPasskey(): Promise<string> {
  const { sid, options } = await api.pairPasskeyBegin()
  let cred: Credential | null
  try {
    cred = await navigator.credentials.get({ publicKey: pk().parseRequestOptionsFromJSON((options as { publicKey: Json }).publicKey) })
  } catch (e) { throw explain(e) }
  if (!cred) throw new Error(tr('Aucun passkey utilisé', 'No passkey used'))
  const { token } = await api.pairPasskeyFinish(sid, (cred as unknown as WithToJSON).toJSON())
  store.deviceToken = token
  return token
}
