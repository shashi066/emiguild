'use client';

import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { GamePlayBalance, GamePlayExpiry } from '../GamePlayBalance';
import InfoGuideButton from '../InfoGuideButton';
import { Check } from 'lucide-react';
import { ASCENSION_SLOTS, ASCENSION_TIERS, DIFFICULTIES as modes, type Difficulty } from '../../lib/ascension-rules';
import { ArtifactSigil, rarityTheme, SLOT_META } from './armory-visuals';
import s from './Ascension.module.css';

export type Deal = { targeted?: boolean; difficulty: Difficulty; cards: number[]; multiplier: number; rarity: string; roundId: string; selected: any };
const format = (n: number) => Number(n.toFixed(6)) + '×';

function Seal({ index, face = false }: { index: number; face?: boolean }) {
  return <svg viewBox="0 0 100 150" aria-hidden="true">
    <path d="M10 19L19 10H81L90 19V131L81 140H19L10 131Z M5 12L12 5H88L95 12V138L88 145H12L5 138Z" opacity=".55"/>
    <path d="M50 11L56 19L50 27L44 19Z M50 139L56 131L50 123L44 131Z" fill="currentColor"/>
    <g transform="translate(50 75)">
      <path d="M-25 -26Q0 -49 25 -26 M-25 26Q0 49 25 26" opacity=".65"/>
      <path d="M0 -45V-35 M0 45V35 M-12 -40L-10 -34 M12 -40L10 -34 M-12 40L-10 34 M12 40L10 34"/>
      <circle r="31" strokeDasharray="1 3" strokeWidth="2"/>
      <circle r="27"/>
      {face ? <path d="M0 -28l3 4-3 4-3-4Z M0 28l3-4-3-4-3 4Z" fill="currentColor"/> : index === 1 ? <path d="M0 -39L6 -9L17 -17L9 -6L36 0L9 6L17 17L6 9L0 39L-6 9L-17 17L-9 6L-36 0L-9 -6L-17 -17L-6 -9Z" fill="currentColor"/> :
        <g transform={index === 0 ? 'scale(-1 1)' : undefined}><path d="M-4 -23A24 24 0 1 1 -4 23Q26 0 -4 -23" fill="currentColor"/><path d="M-10 -13L-7 -3L2 0L-7 3L-10 13L-13 3L-22 0L-13 -3Z" fill="currentColor"/></g>}
    </g>
  </svg>;
}

// One clock for the three turns and the score changes that follow them.
const turnStarts = [0, 500, 1050];
const readAt = 375;
export const ascensionRevealMs = turnStarts[2] + readAt + 480;

function Value({ n }: { n: number }) {
  return <>{Number(n.toFixed(2))}<span className={s.times}>×</span></>;
}

const rewardColors: Record<string, string> = {
  BRONZE: '#f2a766', SILVER: '#c9deef', GOLD: '#ffd166', PLATINUM: '#c4a7ff',
};

function Hand({ round, moving }: { round?: Deal; moving: boolean }) {
  const totals = round ? [round.cards[1], round.cards[1] * round.cards[0], round.multiplier] : [];
  const accent = round && round.rarity !== 'NONE' ? rewardColors[round.rarity] ?? rarityTheme(round.rarity).color : undefined;
  return <>
    <div className={s.score} aria-hidden="true">
      {totals.map((n, index) => {
        const delta = index ? Math.sign(n - totals[index - 1]) : 1;
        const nextDelta = Math.sign(totals[index + 1] - n) || 1;
        return <span key={index} className={s.value} data-final={index === 2}
          style={{
            '--enter': (turnStarts[index] + readAt) + 'ms',
            '--leave': ((turnStarts[index + 1] ?? 0) + readAt - 90) + 'ms',
            '--from': (delta || 1) * 54 + '%',
            '--to': nextDelta * -45 + '%',
            color: index === 2 ? accent ?? '#c4d1e3' : undefined,
          } as CSSProperties}><Value n={n} /></span>;
      })}
    </div>
    <div className={s.cards} role="group" aria-label={round && !moving ? round.cards.map(format).join(' times ') + ' equals ' + format(round.multiplier) : 'Three multiplier cards'}>
      {[1,0,2].map((order,i) => <div key={i} className={s.slot} aria-hidden="true"
        style={{ '--delay': turnStarts[order] + 'ms', '--tilt': (i - 1) * 3 + 'deg' } as CSSProperties}>
        <div className={s.card} data-up={!!round}>
          <div className={s.back}><Seal index={i}/></div>
          <div className={s.face}><Seal index={i} face/><b>{round && <Value n={round.cards[i]} />}</b></div>
        </div>
      </div>)}
    </div>
  </>;
}

type PanelProps = {
  inventory: { quantity: number; artifact: { slotType: string; set: { rarity: string } } }[];
  forge: { round?: Deal; unlimited: boolean; canForge: boolean; tokenCount: number; nextTokenExpiresAt: string | null };
  deal?: Deal; saving: boolean; forging: boolean; showActions: boolean;
  fusion: ReactNode; onForge: (difficulty: Difficulty) => void;
  onKeep: () => void; onEquip: (artifact: any) => Promise<boolean>; onGuide: () => void;
};

export function Ascension({ forge, inventory, deal, saving, forging, showActions, fusion, onForge, onKeep, onEquip, onGuide }: PanelProps) {
  const [mode,setMode] = useState<Difficulty>('easy');
  useEffect(() => {
    try {
      const last = localStorage.getItem('armory-target') as Difficulty;
      if (modes.includes(last)) setMode(last);
    } catch { /* storage is optional */ }
  }, []);
  const previous = forge.round?.difficulty && (!forge.canForge || forge.round.difficulty === mode) ? forge.round : undefined;
  const round = forging ? deal : previous;
  const resetting = forging && !deal && !!previous;
  const hand = resetting ? previous : round;
  const item = round?.selected;
  const locked = !forge.canForge || saving;
  const theme = item && rarityTheme(round.rarity);
  const difficulty = round?.difficulty ?? mode;
  const target = ASCENSION_TIERS[modes.indexOf(difficulty) + 1];
  const legacy = round && !round.targeted;
  const owned = new Set(inventory.filter(row => row.quantity > 0 && row.artifact?.set?.rarity === target).map(row => row.artifact.slotType));
  const ref = useRef<HTMLHeadingElement>(null);
  const finish = () => { onKeep(); ref.current?.focus({ preventScroll: true }); };
  return <section className={s.panel} style={{ '--target': rewardColors[target] } as CSSProperties}>
    <header><h1 className="font-orbitron" tabIndex={-1} ref={ref}>Artifact Ascension</h1><div>{fusion}<GamePlayBalance game="Artifacts" count={forge.tokenCount} /><InfoGuideButton onClick={onGuide} ariaLabel="Open How Artifacts Work guide" /></div></header>
    {(!legacy || forge.canForge) && <div className={s.modes} role="group" aria-label="Target rarity">
      {modes.map((name, index) => <button key={name} type="button" disabled={saving || (!forge.canForge && !!round)} aria-pressed={difficulty===name} onClick={() => {
        setMode(name);
        try { localStorage.setItem('armory-target',name); } catch { /* storage is optional */ }
      }}>{rarityTheme(ASCENSION_TIERS[index+1]).label}</button>)}
    </div>}
    {legacy ? <p className={s.previous}>Saved draw · Previous rules</p> : <ul className={s.pieces} aria-label={rarityTheme(target).label + ' equipment'}>
      {ASCENSION_SLOTS.map((slot, index) => {
        const { Icon, label } = SLOT_META[slot];
        const collected = owned.has(slot);
        return <li key={slot} data-owned={collected}>
          <b><Icon size={17} aria-hidden="true" />{index + 1}×{slot === 'HEADGEAR' && '+'}</b>
          <span className={s.pieceName}>
            {label}
            {collected && <Check aria-hidden="true" size={12} strokeWidth={3} />}
            <span className={s.srOnly}>{collected ? ', owned' : ', missing'}</span>
          </span>
        </li>;
      })}
    </ul>}
    <div className={s.stage} aria-busy={forging} data-resetting={resetting}
      data-result={round ? item ? 'reward' : 'miss' : undefined} data-moving={forging && !!deal}>
      <Hand key={hand?.roundId ?? 'initial'} round={hand} moving={forging} />
    </div>
    <div className={s.status} role="status" data-fresh={!!deal && !forging && deal.roundId === round?.roundId}>
      {forging ? <span className={s.srOnly}>Revealing cards…</span> : item ? <>
        <span className={s.sigil} style={{ color: rewardColors[round.rarity] }}><ArtifactSigil artifact={item} size="sm" /></span>
        <div><strong>{item.name}</strong><small><b style={{color:rewardColors[round.rarity] ?? theme.color}}>{theme.label}</b> · Added to inventory</small></div>
      </> : round ? 'No artifact this round' : forge.canForge ? 'Multiply the cards. Below 1× earns no item.' : 'Get a token to draw'}
    </div>
    <div className={s.actions}>
      {!forging && item && showActions && <button className="armory-secondary" disabled={saving} onClick={async () => { if (await onEquip(item)) finish(); }}>Equip Now</button>}
      {!forging && item && showActions && !forge.canForge ?
        <button className="armory-secondary" disabled={saving} onClick={finish}>Keep in Inventory</button> :
        <button className={s.draw} disabled={locked} onClick={() => onForge(mode)}>
          {forging ? 'Drawing…' : !forge.canForge ? 'No tokens available' : forge.round?.difficulty ? 'Draw Again' : 'Draw Cards'}
        </button>}
    </div>
    <small className={s.tokenHint}>
      {forge.unlimited ? 'Unlimited local testing' : forge.nextTokenExpiresAt
        ? <>1 token per draw · <GamePlayExpiry expiresAt={forge.nextTokenExpiresAt} /></>
        : 'Earn a Forge Token at booking check-in.'}
    </small>
  </section>;
}

export function ReforgeButton({ artifact, remaining, saving, onReforge }: {
  artifact: any; remaining: number; saving: boolean; onReforge: (id:string, key:string) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const key = useRef<string | null>(null);
  return <>
    <button type="button" className="equip-pill" disabled={!remaining || saving} onClick={() => dialog.current?.showModal()}>{remaining ? 'Reforge ×3' : 'Reforge used'}</button>
    <dialog className={s.dialog} ref={dialog} aria-label="Confirm Reforge">
      <h2>Reforge {artifact.name}?</h2>
      <p>Spend 3 spare copies for one random {rarityTheme(artifact.set.rarity).label} piece. You may get the same piece again. Your last copy stays safe.</p>
      <small>{remaining} remaining today</small>
      <div className={s.actions}><button className="armory-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className={s.draw} disabled={saving || !remaining} onClick={async () => {
          dialog.current?.close();
          key.current ??= crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
          if (await onReforge(artifact.id,key.current)) key.current = null;
        }}>Reforge</button></div>
    </dialog>
  </>;
}
