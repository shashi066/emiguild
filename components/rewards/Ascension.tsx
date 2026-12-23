'use client';

import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { GamePlayBalance, GamePlayExpiry } from '../GamePlayBalance';
import InfoGuideButton from '../InfoGuideButton';
import { Check, Clock, Zap } from 'lucide-react';
import { ASCENSION_SLOTS, ASCENSION_TIERS, DIFFICULTIES as modes, type Difficulty } from '../../lib/ascension-rules';
import { ArtifactSigil, rarityTheme, SLOT_META } from './armory-visuals';
import s from './Ascension.module.css';
import Seal from './AscensionSeal';

export type Deal = { targeted?: boolean; difficulty: Difficulty; cards: number[]; multiplier: number; rarity: string; roundId: string; selected: any; onRevealEnd?: () => void };
const format = (n: number) => Number(n.toFixed(6)) + '×';

// One clock for the three turns and the score changes that follow them.
const turnStarts = [0, 500, 1050];
const readAt = 375;
// A safety net for interrupted CSS animations, not the normal reveal clock.
const revealTimeout = turnStarts[2] + readAt + 440 + 750;

export function revealAscension(deal: Deal, show: (deal: Deal) => void, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motion.matches) {
      show(deal);
      return resolve();
    }
    const finish = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', finish);
      motion.removeEventListener('change', finish);
      resolve();
    };
    const timeout = window.setTimeout(finish, revealTimeout);
    signal.addEventListener('abort', finish);
    motion.addEventListener('change', finish);
    show({ ...deal, onRevealEnd: finish });
  });
}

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
          onAnimationEnd={moving && index === 2 ? event => {
            if (event.target === event.currentTarget && !event.pseudoElement) round?.onRevealEnd?.();
          } : undefined}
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
  forge: { round?: Deal; canForge: boolean; dailyAvailable: boolean; tokenCount: number; nextTokenExpiresAt: string | null };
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
  const drawReady = forge.canForge || forging;
  const rewardActions = !forging && item && showActions;
  const theme = item && rarityTheme(round.rarity);
  const difficulty = round?.difficulty ?? mode;
  const target = ASCENSION_TIERS[modes.indexOf(difficulty) + 1];
  const legacy = round && !round.targeted;
  const pieces = inventory.filter(row => row.quantity > 0 && row.artifact?.set?.rarity === target);
  const owned = new Set(pieces.map(row => row.artifact.slotType));
  const awardedSlot = round?.targeted && item ? item.slotType : null;
  const copies = pieces.find(row => row.artifact.slotType === awardedSlot)?.quantity ?? 0;
  const resultDetail = !copies ? 'Added to inventory' : copies > 1
    ? `${copies} copies owned`
    : owned.size === ASCENSION_SLOTS.length ? 'All 4 pieces collected' : `${owned.size} of 4 pieces collected`;
  const ref = useRef<HTMLHeadingElement>(null);
  const finish = () => { onKeep(); ref.current?.focus({ preventScroll: true }); };
  return <section className={s.panel} style={{ '--target': rewardColors[target] } as CSSProperties}>
    <header><h1 className="font-orbitron" tabIndex={-1} ref={ref}>Artifact Ascension</h1><div>{fusion}<GamePlayBalance game="Artifacts" count={forge.tokenCount} /><InfoGuideButton onClick={onGuide} ariaLabel="Open How Artifacts Work guide" /></div></header>
    {drawReady ? <div className={s.modes} role="group" aria-label="Target rarity">
      {modes.map((name, index) => <button key={name} type="button" disabled={saving || forging} aria-pressed={difficulty===name} onClick={() => {
        setMode(name);
        try { localStorage.setItem('armory-target',name); } catch { /* storage is optional */ }
      }}>{rarityTheme(ASCENSION_TIERS[index+1]).label}</button>)}
    </div> : !legacy && round && <p className={s.lastTarget}>
      Target rarity <strong>{rarityTheme(target).label}</strong>
    </p>}
    {legacy ? <p className={s.previous}>Saved forge · Previous rules</p> : <ul className={s.pieces} aria-label={rarityTheme(target).label + ' equipment'}>
      {ASCENSION_SLOTS.map((slot, index) => {
        const { Icon, label } = SLOT_META[slot];
        const collected = owned.has(slot);
        return <li key={slot} data-owned={collected}
          data-awarded={slot === awardedSlot && collected && showActions && deal?.roundId === round?.roundId}>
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
        <div><strong>{item.name}</strong><small><b style={{color:rewardColors[round.rarity] ?? theme.color}}>{theme.label}</b> · {resultDetail}</small></div>
      </> : round ? 'No artifact this round' : forge.canForge ? 'Multiply the cards. Below 1× earns no item.' : 'Earn Forge Tokens at booking check-in.'}
    </div>
    {(drawReady || rewardActions) && <div className={s.actions}>
      {rewardActions && <button className="armory-secondary" disabled={saving} onClick={async () => { if (await onEquip(item)) finish(); }}>Equip Now</button>}
      {drawReady ?
        <button type="button" className={`btn btn-primary ${s.draw}`} disabled={saving || forging} onClick={() => onForge(mode)}>
          <Zap aria-hidden="true" size={18} fill="currentColor" />
          {forging ? 'Forging…' : forge.dailyAvailable ? 'Forge for Free' : 'Forge · 1 Token'}
        </button> :
        <button className="armory-secondary" disabled={saving} onClick={finish}>Keep in Inventory</button>}
    </div>}
    {!drawReady ? <div className={s.reset} role="status">
      <Clock size={16} aria-hidden="true" /> Next free forge at midnight IST
    </div> : <small className={s.tokenHint}>
      {forge.dailyAvailable ? 'Forge once for free each day.' : 'Next free forge at midnight IST.'}
      {forge.nextTokenExpiresAt && <> · <GamePlayExpiry expiresAt={forge.nextTokenExpiresAt} /></>}
    </small>}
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
