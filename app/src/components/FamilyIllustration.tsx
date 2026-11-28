import type { ReactNode } from 'react'
import { tr } from '@/lib/i18n'

type Hair = 'short' | 'long' | 'bun' | 'bald'
interface P { x: number; y: number; skin: string; hair: string; style: Hair; top: string; tie?: string; beard?: boolean; glasses?: boolean; scale?: number; wave?: boolean; arms?: boolean; collar?: string }

/**
 * Un personnage à plat (tête, cheveux, visage, buste), dessiné en SVG : les couleurs viennent de la palette ci-dessous.
 * `x`, `y` : centre de la tête. Le buste descend en dessous du cadre (il est rogné par le viewBox).
 */
export function Person({ x, y, skin, hair, style, top, tie, beard, glasses, scale = 1, wave, arms, collar }: P) {
  const r = 24
  return (
    <g transform={`translate(${x} ${y}) scale(${scale}) translate(${-x} ${-y})`}>
      {style === 'long' && <path d={`M${x - r - 5} ${y + 30} Q${x - r - 8} ${y - r - 12} ${x} ${y - r - 8} Q${x + r + 8} ${y - r - 12} ${x + r + 5} ${y + 30} Z`} fill={hair} />}
      {/* buste */}
      <rect x={x - 38} y={y + 28} width={76} height={260} rx={30} fill={top} />
      {collar && <path d={`M${x - 12} ${y + 29} L${x} ${y + 52} L${x + 12} ${y + 29} Z`} fill={collar} />}
      {tie && <path d={`M${x - 4} ${y + 50} L${x + 4} ${y + 50} L${x + 6} ${y + 100} L${x} ${y + 108} L${x - 6} ${y + 100} Z`} fill={tie} />}
      {arms && <path d={`M${x - 52} ${y + 92} Q${x} ${y + 70} ${x + 52} ${y + 92} L${x + 52} ${y + 112} Q${x} ${y + 92} ${x - 52} ${y + 112} Z`} fill={top} stroke="rgba(0,0,0,.18)" strokeWidth={1.5} />}
      {wave && <path d={`M${x - 36} ${y + 40} Q${x - 62} ${y + 14} ${x - 56} ${y - 14}`} stroke={top} strokeWidth={16} strokeLinecap="round" fill="none" />}
      {wave && <circle cx={x - 56} cy={y - 20} r={9} fill={skin} />}
      {/* cou et tête */}
      <rect x={x - 7} y={y + 16} width={14} height={18} fill={skin} />
      <circle cx={x} cy={y} r={r} fill={skin} />
      {beard && <path d={`M${x - r + 1} ${y + 2} Q${x - r} ${y + 36} ${x} ${y + 38} Q${x + r} ${y + 36} ${x + r - 1} ${y + 2} Q${x} ${y + 16} ${x - r + 1} ${y + 2} Z`} fill={hair} />}
      {style !== 'bald' && <path d={`M${x - r - 1} ${y - 2} Q${x - r - 2} ${y - r - 10} ${x} ${y - r - 8} Q${x + r + 2} ${y - r - 10} ${x + r + 1} ${y - 2} Q${x + 8} ${y - 14} ${x - r - 1} ${y - 2} Z`} fill={hair} />}
      {style === 'bun' && <circle cx={x} cy={y - r - 12} r={9} fill={hair} />}
      {/* visage */}
      <circle cx={x - 8} cy={y - 2} r={2.4} fill="#1f1a17" />
      <circle cx={x + 8} cy={y - 2} r={2.4} fill="#1f1a17" />
      {glasses && (
        <g fill="rgba(255,255,255,.25)" stroke="#e5e7eb" strokeWidth={1.8}>
          <circle cx={x - 9} cy={y - 2} r={7.5} /><circle cx={x + 9} cy={y - 2} r={7.5} /><path d={`M${x - 1.5} ${y - 2} L${x + 1.5} ${y - 2}`} />
        </g>
      )}
      <path d={`M${x - 7} ${y + 9} Q${x} ${y + 17} ${x + 7} ${y + 9}`} stroke="#7a2e1d" strokeWidth={2.2} strokeLinecap="round" fill="none" />
    </g>
  )
}

const Frame = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 400 290" role="img" aria-label={tr('Une famille souriante', 'A smiling family')} className="h-auto w-full">
    <defs>
      <radialGradient id="fam-glow" cx="50%" cy="55%" r="55%"><stop offset="0%" stopColor="#e8322a" stopOpacity=".22" /><stop offset="100%" stopColor="#e8322a" stopOpacity="0" /></radialGradient>
    </defs>
    <ellipse cx="200" cy="170" rx="195" ry="120" fill="url(#fam-glow)" />
    {children}
  </svg>
)

/** Illustration de l'écran d'accès : une famille réunie (rangée du fond, du milieu, de devant). */
export default function FamilyIllustration() {
  return (
    <Frame>
      {/* rangée du fond */}
      <Person x={72} y={78} skin="#e8a07f" hair="#24201d" style="short" beard top="#3a3a42" collar="#e5e7eb" wave />
      <Person x={200} y={52} skin="#f2b79b" hair="#2a1d16" style="long" glasses top="#e8322a" collar="#fde8e6" />
      <Person x={328} y={78} skin="#f6c6a8" hair="#1b1613" style="short" top="#3a3a42" collar="#ede9f6" />
      {/* rangée du milieu */}
      <Person x={128} y={128} skin="#f2b79b" hair="#2b1d17" style="bun" top="#f08ca0" scale={0.92} />
      <Person x={274} y={128} skin="#e8a07f" hair="#1a1512" style="short" top="#71717a" scale={0.92} />
      {/* rangée de devant */}
      <Person x={82} y={176} skin="#c98a64" hair="#16110e" style="short" top="#2b2b30" collar="#f3f4f6" tie="#d9534f" />
      <Person x={200} y={168} skin="#f2b79b" hair="#3a2a1e" style="short" top="#f4f4f5" collar="#e5e7eb" tie="#e8322a" />
      <Person x={318} y={176} skin="#e8a07f" hair="#1a1512" style="short" top="#b32620" collar="#f3f4f6" tie="#1f2937" />
    </Frame>
  )
}
