import ParentPin from '@/components/ParentPin'

/** Reconnexion du parent (après une déconnexion) : la saisie du PIN est celle de la 2e étape de la configuration. */
export default function Login({ onDone, onReset }: { onDone: () => void; onReset: () => void }) {
  return <ParentPin onDone={onDone} onReset={onReset} />
}
