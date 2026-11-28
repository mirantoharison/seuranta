import { FLAG, FlagFR } from '@/components/Flags'
import { Button } from '@/components/ui/button'
import { setLang, tr, useLang } from '@/lib/i18n'

/** Bascule FR / EN en un clic (drapeaux). Présent sur les écrans sans menu Réglages : connexion, espace enfant. */
export default function LangSwitch() {
  const lang = useLang()
  return (
    <div className="flex" role="group" aria-label={tr('Langue', 'Language')}>
      {(['fr', 'en'] as const).map(l => {
        const Flag = FLAG[l] ?? FlagFR
        return (
          <Button key={l} size="icon" variant={lang === l ? 'secondary' : 'ghost'} aria-pressed={lang === l} aria-label={l === 'fr' ? 'Français' : 'English'} title={l === 'fr' ? 'Français' : 'English'} onClick={() => setLang(l)}>
            <Flag />
          </Button>
        )
      })}
    </div>
  )
}
