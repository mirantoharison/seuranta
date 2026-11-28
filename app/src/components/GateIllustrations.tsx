import { useMemo, type CSSProperties } from 'react'
import FamilyIllustration, { Person } from '@/components/FamilyIllustration'
import { tr } from '@/lib/i18n'

/**
 * Illustrations de l'écran d'accès, dans le même style plat que la famille : de la « personne » (un enfant à son
 * bureau, un parent qui valide sur son téléphone) et du « suivi d'activité » (tableau de bord : barres, courbe, anneau).
 * Les mouvements sont en CSS (`gate-*` dans index.css) ; les origines des rotations sont données en coordonnées du viewBox.
 */

const BRAND = '#e8322a'
const ORANGE = '#f08ca0'
const GREEN = '#2fb38a'
const BLUE = '#71717a'
const RED = '#b32620'

const sparkle = (x: number, y: number, delay: number) => (
  <path d={`M${x} ${y - 5}v10M${x - 5} ${y}h10`} stroke={BRAND} strokeWidth={1.8} strokeLinecap="round" className="gate-twinkle" style={{ animationDelay: `${delay}s` }} />
)

/** Un enfant à son bureau : l'écran s'anime, la main tape, l'horloge murale tourne, la plante se balance. */
export function KidAtDeskIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 250" role="img" aria-label={tr('Un enfant devant son ordinateur', 'A child in front of their computer')} className={className}>
      <defs><clipPath id="kid-above-desk"><rect x="0" y="0" width="320" height="176" /></clipPath></defs>
      <ellipse cx="160" cy="226" rx="140" ry="12" fill="currentColor" fillOpacity=".06" />
      {/* horloge murale */}
      <circle cx="262" cy="58" r="26" fill="#26262b" stroke="rgba(255,255,255,.25)" strokeWidth="2" />
      {[0, 90, 180, 270].map(a => <circle key={a} cx={262 + 20 * Math.sin((a * Math.PI) / 180)} cy={58 - 20 * Math.cos((a * Math.PI) / 180)} r="1.6" fill="rgba(255,255,255,.55)" />)}
      <path d="M262 58v-12" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M262 58v-18" stroke={BRAND} strokeWidth="1.8" strokeLinecap="round" className="gate-spin" style={{ transformOrigin: '262px 58px' }} />
      <circle cx="262" cy="58" r="2.4" fill={BRAND} />
      {sparkle(40, 44, 0)}{sparkle(210, 24, 1.2)}{sparkle(296, 120, 0.6)}
      {/* l'enfant, derrière le bureau */}
      <g clipPath="url(#kid-above-desk)"><Person x={92} y={108} skin="#e8a07f" hair="#1a1512" style="short" top={BLUE} collar="#e5e7eb" /></g>
      {/* bras qui tape */}
      <path d="M118 150Q140 160 148 168" stroke={BLUE} strokeWidth="13" strokeLinecap="round" fill="none" className="ill-nudge" />
      {/* bureau */}
      <rect x="30" y="172" width="260" height="10" rx="3" fill="#3a3a42" />
      <rect x="48" y="182" width="9" height="42" fill="#2e2e35" /><rect x="262" y="182" width="9" height="42" fill="#2e2e35" />
      {/* ordinateur portable : l'écran affiche des lignes qui palpitent et un petit cadenas */}
      <path d="M118 172l8-4h88l8 4z" fill="#4a4a54" />
      <rect x="128" y="104" width="96" height="66" rx="5" fill="#17171b" stroke="#5a5a66" strokeWidth="2" />
      <rect x="134" y="110" width="84" height="54" rx="3" fill="rgba(251,191,36,.10)" />
      <path d="M141 122h38M141 131h56M141 140h30" stroke={BRAND} strokeWidth="3" strokeLinecap="round" className="gate-pulse" />
      <circle cx="202" cy="146" r="9" fill={GREEN} className="gate-twinkle" />
      <path d="M198 146l3 3 6-6" stroke="#0b1f18" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      {/* tasse */}
      <rect x="250" y="156" width="14" height="16" rx="3" fill={RED} /><path d="M264 160q8 0 8 6t-8 6" stroke={RED} strokeWidth="2.4" fill="none" />
      {/* plante */}
      <rect x="276" y="196" width="20" height="26" rx="4" fill="#8a5a3c" />
      <g className="gate-sway" style={{ transformOrigin: '286px 196px' }}>
        <path d="M286 196Q272 178 276 160Q290 172 286 196z" fill={GREEN} /><path d="M286 196Q300 176 298 156Q284 170 286 196z" fill="#38c99b" />
      </g>
    </svg>
  )
}

/** Un parent qui valide l'accès sur son téléphone : la notification surgit, puis la coche verte. */
export function ParentPhoneIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 250" role="img" aria-label={tr('Un parent qui valide l\'accès sur son téléphone', 'A parent approving access on their phone')} className={className}>
      <ellipse cx="140" cy="228" rx="110" ry="11" fill="currentColor" fillOpacity=".06" />
      {sparkle(36, 70, 0.3)}{sparkle(246, 40, 1.4)}
      {/* le parent, rogné en bas */}
      <defs><clipPath id="parent-clip"><rect x="0" y="0" width="280" height="226" /></clipPath></defs>
      <g clipPath="url(#parent-clip)"><Person x={110} y={112} skin="#f2b79b" hair="#2a1d16" style="bun" top={ORANGE} collar="#ede9f6" glasses /></g>
      {/* bras qui tient le téléphone */}
      <path d="M142 150Q172 148 184 124" stroke={ORANGE} strokeWidth="14" strokeLinecap="round" fill="none" />
      {/* téléphone */}
      <rect x="172" y="70" width="40" height="66" rx="7" fill="#17171b" stroke="#5a5a66" strokeWidth="2" />
      <rect x="177" y="78" width="30" height="50" rx="3" fill="rgba(47,179,138,.14)" />
      <circle cx="192" cy="102" r="10" fill={GREEN} className="gate-pulse" />
      <path d="M187 102l4 4 7-8" stroke="#0b1f18" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="192" cy="132" r="1.6" fill="#5a5a66" />
      {/* la notification qui surgit */}
      <g className="gate-popbubble">
        <rect x="196" y="22" width="76" height="30" rx="10" fill="#26262b" stroke="rgba(255,255,255,.25)" />
        <path d="M206 52l-4 8 12-8z" fill="#26262b" />
        <circle cx="212" cy="37" r="8" fill={BRAND} /><path d="M208 37l3 3 5-6" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <path d="M226 33h38M226 41h26" stroke="rgba(255,255,255,.55)" strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  )
}

/** Un tableau de bord de suivi d'activité : barres qui poussent, courbe qui se trace, anneau de progression, voyant en direct. */
export function ActivityIllustration({ className }: { className?: string }) {
  const bars = [46, 70, 38, 88, 62, 100, 74]
  const colors = [BLUE, ORANGE, BLUE, BRAND, ORANGE, GREEN, BLUE]
  return (
    <svg viewBox="0 0 320 250" role="img" aria-label={tr('Un tableau de bord du suivi d\'activité', 'An activity-tracking dashboard')} className={className}>
      <rect x="14" y="14" width="292" height="222" rx="14" fill="currentColor" fillOpacity=".06" stroke="currentColor" strokeOpacity=".18" />
      {/* en-tête : avatar, titre, voyant en direct */}
      <circle cx="40" cy="40" r="11" fill={BRAND} /><path d="M40 35v6l4 2" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none" />
      <path d="M58 36h58M58 45h36" stroke="currentColor" strokeOpacity=".55" strokeWidth="3.4" strokeLinecap="round" />
      <circle cx="282" cy="40" r="4" fill="#4ade80" className="gate-pulse" /><path d="M244 40h28" stroke="currentColor" strokeOpacity=".4" strokeWidth="3" strokeLinecap="round" />
      {/* grille */}
      {[88, 118, 148, 178].map(y => <path key={y} d={`M30 ${y}H290`} stroke="currentColor" strokeOpacity=".08" />)}
      {/* barres : l'activité de la semaine */}
      {bars.map((h, i) => <rect key={i} x={38 + i * 24} y={188 - h * 0.9} width="14" height={h * 0.9} rx="3" fill={colors[i]} className="gate-bar" style={{ '--d': `${i * 0.12}s` } as CSSProperties} />)}
      {/* courbe de tendance */}
      <path d="M45 150C70 132 82 156 108 124S150 112 168 96S212 96 244 70" fill="none" stroke="currentColor" strokeOpacity=".85" strokeWidth="2.6" strokeLinecap="round" className="gate-line" />
      <circle cx="244" cy="70" r="5" fill="currentColor" className="gate-pulse" />
      {/* anneau de progression : le temps du jour */}
      <g transform="translate(248 184)">
        <circle r="26" fill="none" stroke="currentColor" strokeOpacity=".12" strokeWidth="7" />
        <circle r="26" fill="none" stroke={BRAND} strokeWidth="7" strokeLinecap="round" pathLength="100" transform="rotate(-90)" className="gate-ring" style={{ '--fill': 64 } as CSSProperties} />
        <path d="M0 -8v8l6 3" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      </g>
      {sparkle(300, 14, 0.8)}
    </svg>
  )
}

/**
 * Les illustrations de l'écran, posées au HASARD dans les marges autour du formulaire : à chaque ouverture de l'écran, les
 * quatre scènes se répartissent autrement entre les quatre emplacements (deux à gauche, deux à droite), avec un décalage,
 * une inclinaison et une taille légèrement différents. Jamais sur la colonne centrale, jamais l'une sur l'autre, et
 * seulement quand la marge est assez large (xl, 1280 px).
 */
const SCENES = [KidAtDeskIllustration, ActivityIllustration, ParentPhoneIllustration, FamilyIllustration] as const
const SLOTS = [
  { side: 'left', from: 5, to: 24 }, { side: 'left', from: 50, to: 66 },
  { side: 'right', from: 5, to: 24 }, { side: 'right', from: 50, to: 66 },
] as const
const rnd = (a: number, b: number) => a + Math.random() * (b - a)

export function Scatter() {
  const items = useMemo(() => {
    const order = [...SCENES.keys()].sort(() => Math.random() - 0.5)
    return SLOTS.map((slot, i) => ({
      Scene: SCENES[order[i]],
      side: slot.side,
      top: rnd(slot.from, slot.to),
      edge: rnd(1.5, 5), // distance au bord de l'écran, en rem
      rotate: rnd(-4, 4),
      scale: rnd(0.92, 1.06),
      bob: -rnd(0, 6),
      n: 4 + i,
    }))
  }, [])
  return (
    <>
      {items.map((it, i) => (
        <div key={i} aria-hidden className="gate-enter pointer-events-none absolute hidden text-foreground xl:block"
          style={{
            top: `${it.top}%`, [it.side]: `${it.edge}rem`,
            // La largeur suit la marge disponible (écran moins la colonne centrale), plafonnée : rien ne mord sur le formulaire.
            width: 'clamp(10rem, calc((100vw - 52rem) / 2 - 3rem), 19rem)',
            transform: `rotate(${it.rotate.toFixed(1)}deg) scale(${it.scale.toFixed(2)})`,
            '--enter-delay': `${(it.n * 0.08).toFixed(2)}s`,
          } as CSSProperties}>
          <div className="gate-bob" style={{ animationDelay: `${it.bob.toFixed(1)}s` }}><it.Scene className="w-full" /></div>
        </div>
      ))}
    </>
  )
}
