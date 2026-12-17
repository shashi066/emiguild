import type { CSSProperties } from 'react';
import styles from './ForgeCards.module.css';

const tiers = ['SHATTERED', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];

const turnMs = 490;
const staggerMs = 165;
const highlightMs = turnMs + staggerMs * 3;
const sweepStepMs = 78;
const sweepMs = 150;
export const forgeRevealMs = highlightMs + sweepStepMs * 3 + sweepMs;
export const forgeResetMs = 240;

export const strikeImpactMs = 850;
const timing = {
  '--strike': strikeImpactMs + 'ms',
  '--turn': turnMs + 'ms',
  '--highlight': highlightMs + 'ms',
  '--sweep': sweepMs + 'ms',
  '--reset': forgeResetMs + 'ms',
} as CSSProperties;

function Crest({ tier }: { tier: string }) {
  switch (tier) {
    case 'SHATTERED':
      return <>
        <path d="M5 -32L-5 -6L3 -5L-14 25L-26 4L-25 -18Z" />
        <path d="M13 -27L30 -11L23 9L0 32L14 0L6 -2Z" />
        <path fill="currentColor" d="M-12 -25L-33 -15L-31 0ZM16 25L32 13L27 24Z" />
      </>;
    case 'BRONZE':
      return <>
        <path d="M0 -32L28 -22L24 10L0 34L-24 10L-28 -22Z" />
        <path fill="currentColor" d="M0 -25L21 -18L18 7L0 26V13L9 3L11 -10L0 -15Z" />
        <path d="M0 -25L-21 -18L-18 7L0 26M-11 -10L0 -15V13L-9 3Z" />
      </>;
    case 'SILVER':
      return <>
        <path d="M-30 -3Q-24 -31 0 -35Q24 -31 30 -3L21 21L0 32L-21 21Z" />
        <path fill="currentColor" d="M-22 -10L0 -28L22 -10L0 -19ZM-24 -3L-5 3L0 22L-10 12L-18 10ZM24 -3L5 3L0 22L10 12L18 10Z" />
        <path d="M0 -15L4 -8L0 -1L-4 -8Z" />
      </>;
    case 'GOLD':
      return <>
        {Array.from({length: 12}, (_, i) => <path key={i} transform={`rotate(${i * 30})`} fill="currentColor" d={i % 2 ? 'M-2 -20L0 -27L2 -20Z' : 'M-3 -20L0 -35L3 -20Z'} />)}
        <circle r="16" />
        <path fill="currentColor" d="M0 -12L9 0L0 12L-9 0Z" />
      </>;
    case 'PLATINUM':
      return <>
        <path fill="currentColor" d="M-31 -16L-16 -4L-13 -23L0 -8L13 -23L16 -4L31 -16L21 12L0 6L-21 12Z" />
        <path d="M0 -37L6 -28L0 -18L-6 -28ZM-20 18L0 12L20 18L0 24ZM0 24V32" />
        <path stroke="#102136" d="M-16 -4L-10 5M16 -4L10 5M0 -8V2" />
      </>;
  }
}

function Engraving({ tier }: { tier?: string }) {
  return <svg viewBox="0 0 100 160" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    {!tier && <path opacity=".32" strokeWidth="1" d="M6 21L21 6H79L94 21V139L79 154H21L6 139Z" />}
    {[0,180].map(angle => <g key={angle} transform={`rotate(${angle} 50 80)`}>
      {!tier && <path d="M6 15V6H15M85 6H94V15" />}
      <path fill="currentColor" d="M50 6L53 9L50 12L47 9Z" />
    </g>)}
    {tier ? <g transform="translate(50 63) scale(.91)" strokeLinejoin="round">
      <circle r="38" opacity=".25" strokeWidth="1" />
      <Crest tier={tier} />
    </g> : <g transform="translate(50 80)">
      <path opacity=".32" strokeWidth="1" d="M0 -57L33 0L0 57L-33 0ZM0 -40L33 0L0 40L-33 0Z" />
      <circle r="30" strokeWidth="1" />
      <circle r="26" strokeDasharray="1 5.8" strokeWidth="2" />
      <g stroke="#f4d69c" strokeWidth="1.3">
        <path d="M0 -31L6 -6L21 0L6 6L0 31L-6 6L-21 0L-6 -6Z" fill="#243456" />
        <path d="M0 -31L6 -6L0 0L-6 6L0 31V0L-6 -6Z" fill="#ffe2ad" />
        <path d="M-21 0H21" />
        <circle r="4" fill="#131f37" />
      </g>
      {[-1,1].map(side => <g key={side} transform={`scale(1 ${side})`} fill="currentColor" stroke="none">
        <path d="M-23 38l2 4 3 1-3 1-2 4-1-4-4-1 4-1Z" />
        <circle cx="23" cy="43" r="2" />
      </g>)}
    </g>}
  </svg>;
}

export function ForgeCards({ cards, compact, returning, awarded, striking }: {
  cards?: readonly string[];
  compact?: boolean;
  returning?: boolean;
  awarded?: boolean;
  striking?: boolean;
}) {
  const lowest = cards && Math.min(...cards.map(tier => tiers.indexOf(tier)));
  const matches = cards?.filter(tier => tiers.indexOf(tier) === lowest).length;
  return <div className={styles.row} style={timing} data-awarded={awarded || undefined} data-returning={returning || undefined} data-matches={matches} data-compact={compact || undefined} data-flip={!!cards && !returning || undefined}
    role="group" aria-label={(!cards || returning) ? 'Four face-down forge cards' : matches === 4 ? 'All four cards match. One artifact.' : 'Forge cards'}>
    {[0, 1, 2, 3].map(index => {
      const tier = cards?.[index];
      const minimum = tier && tiers.indexOf(tier) === lowest;
      return <div key={index} className={styles.slot} style={{
        '--delay': [2, 0, 1, 3][index] * staggerMs + 'ms',
        '--shine-delay': highlightMs + index * sweepStepMs + 'ms',
      } as CSSProperties}>
        {striking && minimum && <svg className={styles.bolt} aria-hidden="true" viewBox="0 0 100 160">
          <path d="M65 0L42 34L54 32L27 72L42 66L40 92L70 48L54 53L73 24L61 27Z" fill="currentColor" />
          <path d="M44 62L20 49L11 53L0 37M51 73L76 80L93 70" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>}
        <div className={styles.card} data-revealed={!!tier && !returning || undefined}>
          <div className={styles.back}><Engraving /></div>
          {tier && <div className={styles.face} aria-hidden={returning} data-tier={tier} data-minimum={minimum || undefined}>
            <Engraving tier={tier} />
            <span aria-label={minimum ? tier + ', lowest tier' : undefined}>{tier[0] + tier.slice(1).toLowerCase()}</span>
          </div>}
        </div>
      </div>;
    })}
  </div>;
}
