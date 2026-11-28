import type { CSSProperties, ReactNode } from 'react'
import icon from '@/assets/seuranta-icon.png'
import LangSwitch from '@/components/LangSwitch'
import ThemeToggle from '@/components/ThemeToggle'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { tr, lazy } from '@/lib/i18n'

/** Une bulle du fond : ce qui s'y dit, de quel côté, où elle flotte (pourcentages de l'écran) et à quel rythme. */
interface Bubble {
  text: string
  side: 'left' | 'right'
  style: CSSProperties
  /** Visible aussi sur téléphone : quelques-unes, aux bords, pour que le formulaire reste lisible. */
  onPhone?: boolean
  /** Réchauffée par l'accent (ambre), comme un message qui vient d'arriver. */
  accent?: boolean
  drift: { duration: number; delay: number }
  /** Au second plan : plus petite, plus pâle, sous les bulles de devant. */
  far?: boolean
  typing?: boolean
}

// Des phrases qu'on lit vraiment dans l'app : un quota qui s'épuise, une demande acceptée, l'heure du coucher.
const BUBBLES: Bubble[] = lazy(() => ([
  { text: tr('Il te reste 42 min de Jeux.', 'You have 42 min of Games left.'), side: 'left', style: { left: '3%', top: '5%' }, onPhone: true, accent: true, drift: { duration: 10, delay: 0 } },
  { text: tr('Est-ce que je peux avoir 30 minutes de plus ? J’ai fini mes devoirs.', 'Can I have 30 more minutes? I finished my homework.'), side: 'right', style: { left: '12%', top: '19%' }, drift: { duration: 12, delay: 1.1 } },
  { text: tr('+30 min accordées. Bon jeu !', '+30 min granted. Have fun!'), side: 'left', style: { left: '3%', top: '34%' }, drift: { duration: 11, delay: 0.5 } },
  { text: tr('Coucher dans 1 h 20.', 'Bedtime in 1 h 20.'), side: 'right', style: { left: '14%', top: '49%' }, drift: { duration: 9, delay: 1.9 } },
  { text: tr('Vidéo : 0:25 / 1:00', 'Video: 0:25 / 1:00'), side: 'left', style: { left: '3%', top: '63%' }, drift: { duration: 13, delay: 0.8 } },
  { text: tr('Plus que 5 min pour « Réseaux sociaux ».', 'Only 5 min left for “Social”.'), side: 'right', style: { left: '12%', top: '78%' }, drift: { duration: 10, delay: 2.3 } },

  { text: tr('Devoirs terminés ✓', 'Homework done ✓'), side: 'right', style: { right: '4%', top: '6%' }, drift: { duration: 9, delay: 0.3 } },
  { text: tr('Cette semaine : 2 h 05 par jour en moyenne, c’est 20 min de moins que la semaine dernière.', 'This week: 2 h 05 a day on average, 20 min less than last week.'), side: 'left', style: { right: '13%', top: '20%' }, drift: { duration: 12, delay: 1.7 } },
  { text: tr('Demande refusée : il est déjà tard.', 'Request denied: it is already late.'), side: 'right', style: { right: '3%', top: '36%' }, drift: { duration: 11, delay: 0.9 } },
  { text: tr('Minecraft : 1 h 12 aujourd’hui', 'Minecraft: 1 h 12 today'), side: 'left', style: { right: '14%', top: '51%' }, accent: true, drift: { duration: 13, delay: 2.1 } },
  { text: 'Bonne nuit ! 🌙', side: 'right', style: { right: '4%', top: '66%' }, onPhone: true, drift: { duration: 12, delay: 0.6 } },
  { text: tr('Le PC est verrouillé jusqu’à 07:00.', 'The PC is locked until 07:00.'), side: 'left', style: { right: '12%', top: '81%' }, drift: { duration: 9, delay: 1.5 } },

  { text: 'typing-1', side: 'left', style: { left: '46%', top: '3%' }, typing: true, drift: { duration: 8, delay: 0.9 } },
  { text: 'typing-2', side: 'right', style: { left: '47%', bottom: '3%' }, typing: true, drift: { duration: 9, delay: 1.6 } },

  { text: tr('Synchronisé il y a 4 s', 'Synced 4 s ago'), side: 'left', style: { left: '27%', top: '10%' }, far: true, drift: { duration: 14, delay: 0.2 } },
  { text: tr('3 applications aujourd’hui', '3 applications today'), side: 'right', style: { right: '26%', top: '12%' }, far: true, drift: { duration: 15, delay: 1.3 } },
  { text: 'Scolaire : 0:48', side: 'left', style: { left: '30%', bottom: '10%' }, far: true, drift: { duration: 13, delay: 2.2 } },
  { text: tr('Agent connecté', 'Agent connected'), side: 'right', style: { right: '30%', bottom: '12%' }, far: true, drift: { duration: 16, delay: 0.9 } },
]))

/**
 * Fond des écrans de connexion (même esprit que Nemo) : lumières ambrées floues et bulles de verre dépoli qui
 * dérivent doucement. Bâti sur les jetons du thème, il suit le mode clair/sombre tout seul.
 * Décoratif : masqué aux lecteurs d'écran ; son mouvement s'arrête si le système demande de réduire les animations.
 */
function AuthBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-linear-to-br from-background via-muted to-secondary">
      <div className="absolute -top-40 -left-32 h-[30rem] w-[30rem] rounded-full bg-brand/25 blur-3xl dark:bg-brand/10" />
      <div className="absolute -right-32 -bottom-48 h-[34rem] w-[34rem] rounded-full bg-brand/20 blur-3xl dark:bg-brand/10" />
      <div className="absolute top-1/3 left-1/2 h-[22rem] w-[22rem] -translate-x-1/2 rounded-full bg-brand/10 blur-3xl dark:bg-brand/5" />

      {BUBBLES.map((b, i) => (
        <div key={b.text} className={cn('bubble-enter absolute', b.far ? 'z-0 opacity-70' : 'z-10', b.onPhone ? 'block' : 'hidden md:block')}
          style={{ ...b.style, '--enter-delay': `${0.15 + i * 0.07}s` } as CSSProperties}>
          <div className="bubble-drift" style={{ '--drift-duration': `${b.drift.duration}s`, '--drift-delay': `${b.drift.delay}s` } as CSSProperties}>
            <div className={cn('relative border leading-snug shadow-lg backdrop-blur-md', b.accent && 'bubble-arrive',
              b.far ? 'max-w-[13rem] px-3 py-2 text-xs' : 'max-w-[17rem] px-4 py-3 text-sm',
              b.accent ? 'border-brand/50 bg-brand/25 text-foreground/80' : 'border-border/80 bg-card/60 text-muted-foreground dark:bg-card/40')}>
              {b.typing ? (
                <span className="flex h-5 items-center gap-1">
                  {[0, 0.2, 0.4].map(d => <span key={d} className="bubble-dot size-1.5 rounded-full bg-muted-foreground" style={{ animationDelay: `${d}s` }} />)}
                </span>
              ) : b.text}
              {/* La queue : un triangle sous la bulle, du côté de celui qui parle. */}
              <span className={cn('absolute top-full h-3 w-4 backdrop-blur-md', b.side === 'left' ? 'left-5' : 'right-5', b.accent ? 'bg-brand/25' : 'bg-card/60 dark:bg-card/40')}
                style={{ clipPath: b.side === 'left' ? 'polygon(0 0, 100% 0, 0 100%)' : 'polygon(0 0, 100% 0, 100% 100%)' }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

/** Séparateur « ou » entre deux façons d'agir (comme Nemo). */
export function OrSeparator({ children = 'ou' }: { children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 text-muted-foreground" role="separator">
      <span className="h-px flex-1 bg-border" />{children}<span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** Page de connexion : fond animé, interrupteur de thème, pastille de marque à cheval sur la carte, carte centrée. */
export default function AuthLayout({ title, description, children, footer, step }: {
  title: string; description?: string; children: ReactNode; footer?: ReactNode
  /** Étape en cours d'un parcours en plusieurs écrans : une barre segmentée et « Étape 1 sur 2 ». */
  step?: { current: number; total: number }
}) {
  return (
    // `isolate` : le z-index négatif du fond reste dans cette page, au-dessus du fond du body et sous le formulaire.
    <div className="relative isolate flex min-h-dvh w-full items-center justify-center px-4 py-10">
      <AuthBackdrop />
      <div className="absolute top-4 right-4 z-10 flex items-center gap-1"><LangSwitch /><ThemeToggle /></div>
      <div className="relative flex w-full max-w-md flex-col items-center gap-6">
        <div className="absolute top-0 left-1/2 z-10 flex size-24 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-card shadow-md">
          <img src={icon} alt="Seuranta" className="size-16 object-contain" />
        </div>
        <Card className="w-full pt-16 shadow-xl">
          <CardHeader className="text-center">
            {step && (
              <div className="mb-1 space-y-1.5" role="group" aria-label={tr(`Étape ${step.current} sur ${step.total}`, `Step ${step.current} of ${step.total}`)}>
                <div className="flex gap-1">
                  {Array.from({ length: step.total }, (_, i) => <span key={i} className={cn('h-1 flex-1', i < step.current ? 'bg-brand' : 'bg-muted')} />)}
                </div>
                <div className="text-muted-foreground">{tr(`Étape ${step.current} sur ${step.total}`, `Step ${step.current} of ${step.total}`)}</div>
              </div>
            )}
            <CardTitle className="text-xl">{title}</CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
          </CardHeader>
          <CardContent className="space-y-4">{children}</CardContent>
        </Card>
        {footer && <div className="w-full bg-background/85 px-4 py-3 text-center leading-relaxed text-muted-foreground backdrop-blur-md">{footer}</div>}
      </div>
    </div>
  )
}
