'use client';

import Link from 'next/link';
import { ArrowLeft, Check, ExternalLink, Gamepad2, LoaderCircle, Lock, RotateCcw, X } from 'lucide-react';
import { Suspense, use, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { GameAccountGuard, GameAccountRejected, useGameFetch } from './GameAccountGuard';
import { getSignalRelayStage, type SignalRelayAction, type SignalRelayState } from '@/lib/signal-relay-rules';
import BalloonLatex, { balloonInk, balloonTone } from './BalloonLatex';
import BalloonPedal, { airArrivalMs } from './BalloonPedal';
import { InfoGuideButton } from './InfoGuideButton';
import { InfoGuideModal } from './InfoGuideModal';
import { GamePlayBalance, GamePlayExpiry } from './GamePlayBalance';
import { RewardTicketCard } from './RewardTicketCard';
import { getBalloonRewardTicketDisplay } from '@/lib/reward-ticket';
import Psvr2Icon from './Psvr2Icon';
import { formatCurrency } from '@/lib/utils';
import styles from './signal-relay.module.css';

const endpoint = '/api/signal-relay';
const recoveryKey = (userId: string) => `emiguild:signal-relay:${userId}`;

function preserveRewardTickets(next: SignalRelayState, previous?: SignalRelayState): SignalRelayState {
  const tickets = new Map((next.rewardTickets ?? previous?.rewardTickets ?? []).map(ticket => [ticket.id, ticket]));
  if (!next.rewardTickets && previous?.run?.ticket) tickets.set(previous.run.ticket.id, previous.run.ticket);
  if (next.run?.ticket) tickets.set(next.run.ticket.id, next.run.ticket);
  return { ...next, rewardTickets: [...tickets.values()] };
}

function readPending(userId: string): SignalRelayAction | null {
  try {
    const action = JSON.parse(sessionStorage.getItem(recoveryKey(userId)) ?? 'null');
    if (action?.action === 'feedback') {
      savePending(userId, null);
      return null;
    }
    if (typeof action?.requestId !== 'string') return null;
    if (action.action === 'start' && typeof action.commitment === 'string' && typeof action.clientSeed === 'string') return action;
    if (['relay', 'collect'].includes(action.action) && typeof action.runId === 'string' && Number.isInteger(action.version)) return action;
  } catch {
    // Recovery can still use the saved server state when tab storage is unavailable.
  }
  return null;
}

function savePending(userId: string, action: SignalRelayAction | null) {
  try {
    if (action) sessionStorage.setItem(recoveryKey(userId), JSON.stringify(action));
    else sessionStorage.removeItem(recoveryKey(userId));
  } catch {
    // Keep the same request in memory while the page is open.
  }
}

const guide = [
  { title: 'Pump to add minutes', description: 'The first successful pump adds 1 minute, the second adds 2, the third adds 3, and so on. Any pump can pop the balloon, including the first.' },
  { title: 'Collect before it pops', description: 'Collect after any pump that holds. A pop loses the minutes you have not collected. A round still open at midnight IST is collected for you.' },
  { title: 'Redeem your Reward Ticket', description: 'Collect to receive a Reward Ticket. Show it at the café counter before its redemption deadline.' },
];

function BalloonPumpInfo({ paused }: { paused: boolean }) {
  const [open, setOpen] = useState(false);
  const steps = [paused ? { title: 'New rounds paused', description: 'Finish any balloon already in play. You can still redeem your reward tickets at the counter. Token and ticket deadlines still apply.' } : { title: '1 token per balloon', description: 'Get one token per booking check-in and one free daily token below the game. Explore PSVR2 opens booking in a new tab. No purchase required. Your first pump uses one token, even if it pops. Tokens expire at the end of the following IST day.' },
  ...guide];
  return <>
    <InfoGuideButton ariaLabel="Balloon Pump rules" onClick={() => setOpen(true)} variant="subtle" />
    {open && <InfoGuideModal eyebrow="Balloon Pump" title="How to play" subtitle="Pump the balloon, then collect before it pops." titleId="balloon-pump-guide" steps={steps} onClose={() => setOpen(false)} lightweight />}
  </>;
}

type VrOffer = Promise<{ href: string; price: number; minutes: number } | null>;

function DailyBalloon({ vrOffer, claimable, busy, disabled, claimed, confirmed, onClaim }: {
  vrOffer?: VrOffer; claimable: boolean; busy: boolean; disabled: boolean;
  claimed: boolean; confirmed: boolean; onClaim: () => void;
}) {
  const offer = vrOffer ? use(vrOffer) : null;
  if (!offer && !claimable && !claimed) return null;
  const bonus = claimable && <span className={styles.bonus}>{busy ? <LoaderCircle size={15} className={styles.spinner} aria-hidden /> : '+1 Balloon Token'}</span>;
  const content = offer && <>
    <Psvr2Icon size={30} />
    <span className={styles.vrLabel}><strong>Explore PSVR2 <ExternalLink size={13} aria-hidden /></strong>
      <span>From {formatCurrency(offer.price)} · {offer.minutes} min</span>
    </span>
    {bonus}
  </>;
  return <div className={styles.daily}>
    {offer ? disabled && !busy ? <span className={styles.vrOffer} aria-disabled="true">{content}</span> :
      <Link className={styles.vrOffer} href={offer.href} target="_blank" rel="noopener noreferrer" prefetch={false}
        aria-busy={busy} aria-disabled={busy || undefined}
        onClick={event => { if (disabled || busy) event.preventDefault(); else if (claimable) onClaim(); }}>{content}</Link>
      : claimable && <button type="button" className={styles.vrOffer} disabled={disabled} onClick={onClaim}>Claim daily token {bonus}</button>}
    {claimed && <span className={styles.confirmed} data-fresh={confirmed} role="status">
      <Check size={15} aria-hidden /> Daily Balloon Token claimed
    </span>}
  </div>;
}

type BalloonProps = { initialPaused?: boolean; userId?: string; initialState?: SignalRelayState; vrOffer?: VrOffer };

export default function SignalRelayClient(props: BalloonProps) {
  return <GameAccountGuard key={props.userId} userId={props.userId ?? null}>
    <BalloonGame {...props} />
  </GameAccountGuard>;
}

function BalloonGame({ userId, initialState, vrOffer, initialPaused = false }: BalloonProps) {
  const gameFetch = useGameFetch();
  const [stale, setStale] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const notifyTabs = useRef<() => void>(() => {});
  const [state, setState] = useState(initialState);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [recovery, setRecovery] = useState<SignalRelayAction | null>(null);
  const [pending, setPending] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [error, setError] = useState('');
  const [confirmedDay, setConfirmedDay] = useState<string>();
  const [claimBusy, setClaimBusy] = useState(false);
  const [stroke, setStroke] = useState(0);
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);
  const [impact, setImpact] = useState({ key: 0, kind: '', bonus: 0 });
  const [pageVisible, setPageVisible] = useState(true);
  const inFlight = useRef(false);
  const focusTarget = useRef<'pump' | 'result' | 'ready' | null>(null);
  const pumpRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const readyRef = useRef<HTMLParagraphElement>(null);

  // Send only an invalidation. The receiving tab gets its own authenticated state.
  useEffect(() => {
    if (!userId) return;
    const name = 'emiguild:balloon-changed:' + userId;
    let channel: BroadcastChannel | undefined;
    try { channel = new BroadcastChannel(name); } catch { /* Use storage events instead. */ }
    const onStorage = (event: StorageEvent) => {
      if (event.key === name && event.newValue) setStale(true);
    };
    if (channel) channel.onmessage = () => setStale(true);
    else window.addEventListener('storage', onStorage);
    notifyTabs.current = () => {
      try {
        if (channel) channel.postMessage('changed');
        else {
          localStorage.setItem(name, '1');
          localStorage.removeItem(name);
        }
      } catch { /* Tab communication is optional in private browsing. */ }
    };
    return () => {
      notifyTabs.current = () => {};
      channel?.close();
      window.removeEventListener('storage', onStorage);
    };
  }, [userId]);

  useEffect(() => {
    const update = () => setPageVisible(document.visibilityState === 'visible');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  useEffect(() => {
    if (userId) setRecovery(readPending(userId));
    setRecoveryReady(true);
  }, [userId]);

  useEffect(() => {
    if (pending || !focusTarget.current) return;
    const target = focusTarget.current === 'pump' ? pumpRef : focusTarget.current === 'result' ? resultRef : readyRef;
    target.current?.focus({ preventScroll: true });
    focusTarget.current = null;
  }, [pending, dismissedRunId]);

  const lastBalanceRead = useRef(-Infinity);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    lastBalanceRead.current = performance.now();
    setSyncing(true);
    setStale(false);
    setPending(true);
    setError('');
    try {
      const response = await gameFetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error();
      setState(await response.json() as SignalRelayState);
      setImpact(current => ({ ...current, kind: '', bonus: 0 }));
      setNeedsRefresh(false);
    } catch {
      setError('Could not check your round. Try again.');
      setNeedsRefresh(true);
    } finally {
      setSyncing(false);
      inFlight.current = false;
      setPending(false);
    }
  }, [gameFetch]);

  const resetAt = state?.nextResetAt;
  const serverNow = state?.serverNow;
  useEffect(() => {
    if (!resetAt || !serverNow || recovery || needsRefresh) return;
    const timer = window.setTimeout(() => setStale(true),
      Math.max(0, Date.parse(resetAt) - Date.parse(serverNow)) + 100);
    return () => window.clearTimeout(timer);
  }, [resetAt, serverNow, recovery, needsRefresh]);

  const startPending = pending && !replaying && recovery?.action === 'start';
  const pumping = pending && !replaying && (recovery?.action === 'relay' || startPending);
  const keeping = pending && !replaying && recovery?.action === 'collect';
  const savedRun = state?.run;
  const hideResult = savedRun && savedRun.status !== 'ACTIVE'
    && (savedRun.id === dismissedRunId || savedRun.day !== state?.day);
  const run = startPending || hideResult ? null : savedRun;
  const active = run?.status === 'ACTIVE';
  const kept = run?.status === 'KEPT';
  const popped = run?.status === 'LOST';
  const done = kept || popped;
  const nextStage = state?.nextStage;
  const cleared = run?.stage ?? 0;
  const minutes = run?.returnMinutes ?? 0;
  const paused = state?.paused ?? initialPaused;
  const canStart = !paused && (state?.tokenCount ?? 0) > 0;
  const blocked = pending || !!recovery || !recoveryReady || needsRefresh;
  const unavailable = blocked || stale;
  useEffect(() => {
    if (!stale || !pageVisible || blocked) return;
    // Side-by-side windows can both be visible. Only the focused one needs the new round.
    let timer: number | undefined;
    const onFocus = () => {
      if (timer !== undefined || document.hidden || !document.hasFocus()) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        if (!document.hidden && document.hasFocus()) void refresh();
      }, 100);
    };
    window.addEventListener('focus', onFocus);
    onFocus();
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearTimeout(timer);
    };
  }, [stale, pageVisible, blocked, refresh]);
  useEffect(() => {
    if (!userId || !state || active || canStart || unavailable) return;
    const onReturn = () => {
      if (document.hidden || !document.hasFocus() || inFlight.current || performance.now() - lastBalanceRead.current < 5000) return;
      void refresh();
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [userId, state, active, canStart, unavailable, refresh]);
  const checkInHint = !paused && <div className={styles.checkInHint}>+1 token per booking check-in</div>;
  const freshPop = popped && impact.kind === 'pop';
  const lostMinutes = popped && run.proof ? getSignalRelayStage(run.proof.rules, cleared)?.returnMinutes ?? 0 : 0;
  const lossMessage = lostMinutes ? `${lostMinutes} min lost this round.` : 'No minutes collected.';
  const freshCollect = kept && impact.kind === 'keep';
  const playing = !!state && (active || canStart || startPending);
  const roundReady = Boolean(userId && canStart && !active && !done && !unavailable && pageVisible);
  const savedTickets = new Map((state?.rewardTickets ?? []).map(ticket => [ticket.id, ticket]));
  if (state?.run?.ticket) savedTickets.set(state.run.ticket.id, state.run.ticket);
  const olderTickets = [...savedTickets.values()].filter(ticket => ticket.status === 'UNUSED'
    && ticket.id !== run?.ticket?.id && Date.parse(ticket.expiresAt) > Date.parse(state?.serverNow ?? ''));

  async function claimDailyToken() {
    if (!userId || !state || active || unavailable || state.paused || state.review.claimed || inFlight.current) return;
    inFlight.current = true;
    setClaimBusy(true);
    setPending(true);
    setError('');
    try {
      const response = await gameFetch(`${endpoint}/review-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: state.review.date }),
        signal: AbortSignal.timeout(20_000),
      });
      const next = await response.json();
      if (!response.ok && next.code === 'PAUSED') {
        setState(current => current && { ...current, paused: true });
        return;
      }
      if (!response.ok) {
        if (next.code === 'STALE_DATE') setNeedsRefresh(true);
        throw new Error(next.error ?? 'Could not confirm your Balloon Token.');
      }
      setState(current => preserveRewardTickets(next as SignalRelayState, current));
      notifyTabs.current();
      if (next.review.claimed) setConfirmedDay(next.review.date);
      if (done && run && next.tokenCount > 0) {
        setDismissedRunId(run.id);
        setImpact(current => ({ ...current, kind: '', bonus: 0 }));
      }
      focusTarget.current = active ? 'pump' : next.tokenCount > 0 ? 'pump' : 'ready';
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not confirm your Balloon Token.');
    } finally {
      inFlight.current = false;
      setClaimBusy(false);
      setPending(false);
    }
  }

  async function send(action: SignalRelayAction) {
    if (!userId || inFlight.current) return;
    inFlight.current = true;
    const isPump = action.action === 'start' || action.action === 'relay';
    const isReplay = recovery !== null;
    const strokeStarted = isPump && !isReplay ? performance.now() : null;
    if (isPump && !isReplay) setStroke(value => value + 1);
    setImpact(current => ({ ...current, kind: '', bonus: 0 }));
    setReplaying(isReplay);
    setPending(true);
    setError('');
    setRecovery(action);
    savePending(userId, action);

    try {
      const response = await gameFetch(endpoint, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status >= 500) throw new Error();
      const result = await response.json();
      if (response.ok && strokeStarted !== null && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const travelRemaining = airArrivalMs - (performance.now() - strokeStarted);
        if (travelRemaining > 0) await new Promise(resolve => window.setTimeout(resolve, travelRemaining));
      }
      savePending(userId, null);
      setRecovery(null);
      if (!response.ok) {
        if (result.code === 'PAUSED') {
          setState(current => current && { ...current, paused: true });
          return;
        }
        setError(typeof result.error === 'string' ? result.error : 'This action is no longer available.');
        setNeedsRefresh(true);
        return;
      }
      const next = result as SignalRelayState;
      notifyTabs.current();
      setState(current => preserveRewardTickets(next, current));
      const updated = next.run;
      if (updated?.status === 'ACTIVE') focusTarget.current = 'pump';
      else if (updated) focusTarget.current = 'result';

      const matchesAction = updated && (action.action === 'start'
        ? updated.commitment === action.commitment && updated.version === 1
        : updated.id === action.runId && updated.version === action.version + 1);
      if (!isReplay && updated && matchesAction) {
        const previousMinutes = action.action === 'start' ? 0 : minutes;
        const expectedStage = action.action === 'start' ? 1 : cleared + 1;
        const clearedPump = isPump && updated.stage === expectedStage && updated.status !== 'LOST';
        const lostPump = isPump && updated.status === 'LOST' && updated.stage === (action.action === 'start' ? 0 : cleared);
        const collected = action.action === 'collect' && updated.status === 'KEPT' && updated.stage === cleared;
        if (clearedPump || lostPump || collected) setImpact(current => ({
          key: current.key + 1,
          kind: lostPump ? 'pop' : updated.status === 'KEPT' ? 'keep' : 'clear',
          bonus: clearedPump ? Math.max(0, updated.returnMinutes - previousMinutes) : 0,
        }));
      }
    } catch (cause) {
      if (cause instanceof GameAccountRejected && !isReplay && readPending(userId)?.requestId === action.requestId) {
        savePending(userId, null);
        return;
      }
      setError('Could not confirm your last action. Check the result to continue.');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function pump() {
    if (!state || unavailable || inFlight.current) return;
    if (active) {
      void send({ action: 'relay', requestId: crypto.randomUUID(), runId: run.id, version: run.version });
      return;
    }
    if (!canStart) return;
    try {
      const clientSeed = Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
      void send({ action: 'start', requestId: crypto.randomUUID(), commitment: state.commitment, clientSeed });
    } catch {
      setError('This browser could not prepare a secure round.');
    }
  }

  function newBalloon() {
    if (!run || !done || unavailable) return;
    focusTarget.current = canStart ? 'pump' : 'ready';
    setImpact(current => ({ ...current, kind: '', bonus: 0 }));
    setDismissedRunId(run.id);
  }

  const hudLabel = active ? 'To collect' : 'Today’s balloon';
  const dailyClaim = {
    claimable: !!userId && !!state && !state.review.claimed,
    claimed: !!state?.review.claimed,
    confirmed: !!confirmedDay && confirmedDay === state?.review.date,
    busy: claimBusy,
    disabled: active || (!!userId && (unavailable || !state)),
    onClaim: () => void claimDailyToken(),
  };
  const hudValue = active ? <><span className={styles.amount}>{minutes}</span> <span className={styles.unit}>min</span></>
    : playing ? <span className={styles.readyLabel}>Ready to pump</span>
    : <><Lock size={18} aria-hidden="true" /> Get a token to play</>;

  return <div className={styles.page}>
    <div className={styles.shell}>
      <nav className={styles.navigation} aria-label="Back to home">
        <Link href="/" prefetch={false} className="btn btn-ghost btn-sm"><ArrowLeft size={16} aria-hidden="true" /> Back to Home</Link>
      </nav>
      <section className={styles.game} aria-labelledby="balloon-title" data-ready-round={roundReady || undefined}
        data-outcome={kept ? 'kept' : popped ? 'popped' : undefined} data-impact={freshPop ? 'pop' : undefined}>
        <header className={styles.header}>
          <div>
            <span className={styles.eyebrow}>SIDE QUEST</span>
            <h1 id="balloon-title" className={`${styles.title} font-orbitron`}>Balloon Pump</h1>
          </div>
          <div className={styles.controls}>
            {userId && state && <GamePlayBalance game="Balloon Pump" count={stale || syncing || needsRefresh ? null : state.tokenCount} />}
            <BalloonPumpInfo paused={paused} />
          </div>
        </header>

        {paused && <p role="status" className={styles.paused}>
          <strong>New rounds paused</strong>
          {active ? 'You can finish this round.' : 'You can still redeem valid tickets at the counter.'}
        </p>}
        {userId && state && (!paused || active || done) && <div className={styles.hud}>
          {done ? <div className={styles.stakeBox}>
            <span className={styles.hudLabel}>{kept ? 'Reward Ticket' : `Popped on pump ${cleared + 1}`}</span>
            {kept
              ? <h2 ref={resultRef} tabIndex={-1} className={`${styles.hudValue} ${styles.resultValue}`} data-collected={freshCollect || undefined}>
                <span className={styles.amount}>{minutes}</span> <small>min collected</small>
              </h2>
              : <h2 ref={resultRef} tabIndex={-1} className={styles.hudValue}>Balloon popped</h2>}
          </div> : <div className={styles.stakeBox} data-holding={active && minutes > 0 || undefined} data-empty={!active || undefined}>
            <span className={styles.hudLabel}>{hudLabel}</span>
            <p className={styles.hudValue} ref={readyRef} tabIndex={-1}>
              {hudValue}
              {impact.bonus > 0 && <span key={impact.key} className={styles.gainCue} aria-hidden="true">+{impact.bonus}</span>}
            </p>
          </div>}
        </div>}

        <div className={styles.board} data-balloon-board data-active={active || undefined} data-pumping={pumping || undefined}
          data-sealed={freshCollect || undefined} aria-hidden="true"
          style={{ '--latex-scrap': balloonInk(balloonTone(cleared)) } as CSSProperties}>
          <div className={styles.scene}>
            <div className={styles.shadow} />
            <div className={styles.rig}>
              <BalloonLatex pumps={cleared} popped={popped} animate={impact.bonus > 0 || freshPop} delay={0} />
            </div>
            {popped && <span className={styles.scrap} data-fresh={freshPop || undefined} />}
            <BalloonPedal stroke={stroke} />
          </div>
        </div>

        {!userId ? paused ? <Link className="btn btn-ghost btn-sm" href="/login?callbackUrl=%2Fballoon-pump&intent=resume" prefetch={false}>Sign in to check an open round</Link> : <div className={styles.signIn}>
            <h2 className="font-orbitron">Pump it. Collect before it pops.</h2>
            <p>Sign in and get a Balloon Token to play.</p>
            <Link className={styles.cta} data-ready href="/login?callbackUrl=%2Fballoon-pump" prefetch={false}>Sign in to play</Link>
          </div>
          : done && run ? <div className={styles.result} data-outcome={kept ? 'kept' : 'popped'} data-fresh={(freshCollect || freshPop) || undefined}>
            <div className={styles.resultIcon} aria-hidden="true">{kept ? <Check size={26} strokeWidth={3} /> : <X size={26} strokeWidth={3} />}</div>
            {popped && <p className={styles.resultCopy}>{lostMinutes
              ? <>You were holding <b>{lostMinutes} min</b>.</> : lossMessage}</p>}
            {run.ticket && <div className={styles.receipt} data-fresh={freshCollect || undefined}>
              <RewardTicketCard inVault={run.ticket.status === 'UNUSED' && !!state && Date.parse(run.ticket.expiresAt) > Date.parse(state.serverNow)} ticket={getBalloonRewardTicketDisplay(run.ticket)} />
              {run.ticket.status === 'REDEEMED' && <p className={styles.resultCopy}>Reward already redeemed.</p>}
              {run.ticket.status === 'UNUSED' && state && Date.parse(run.ticket.expiresAt) <= Date.parse(state.serverNow) && <p className={styles.resultCopy}>Reward redemption deadline has passed.</p>}
            </div>}
            {canStart
              ? <button type="button" className={styles.cta} data-ready onClick={newBalloon} disabled={unavailable}>
                <RotateCcw size={16} aria-hidden="true" /> {popped ? 'Retry' : 'New balloon'}
              </button>
              : <>
                {checkInHint}
                {popped && !paused && <button type="button" className={styles.cta} onClick={newBalloon} disabled={unavailable}>
                  <RotateCcw size={16} aria-hidden="true" /> Reset balloon
                </button>}
              </>}
          </div>
          : <div className={styles.actions} aria-busy={pending}>
            {state && playing ? <>
              <p className={styles.decision} id="balloon-next-pump">
                {nextStage && <>
                  Pump for <strong data-next-total>{nextStage.returnMinutes} min</strong>
                  {state.autoCollectOnNextPump && ' · Auto-collect on success'}
                </>}
              </p>
              <div className={styles.buttons}>
                <button type="button" className={styles.collect} disabled={!active || unavailable} onClick={active ? () => void send({
                  action: 'collect', requestId: crypto.randomUUID(), runId: run.id, version: run.version,
                }) : undefined}>{keeping ? <LoaderCircle className={styles.spinner} size={18} aria-hidden="true" />
                  : active ? <Check size={18} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}
                  {active ? `Collect ${minutes} min` : 'Collect'}
                </button>
                <button ref={pumpRef} type="button" className={styles.cta} data-ready aria-describedby="balloon-next-pump" onClick={pump} disabled={unavailable}>
                  {pumping ? <LoaderCircle className={styles.spinner} size={18} aria-hidden="true" /> : <Gamepad2 size={18} aria-hidden="true" />} Pump
                </button>
              </div>
            </> : state ? checkInHint
              : !error && <p className={styles.reset}>Balloon Pump could not load.</p>}
          </div>}

        {error && <p className={styles.error} role="alert">{error}</p>}
        {recovery && (!pending || replaying) && <button type="button" className={styles.collect} disabled={pending} onClick={() => void send(recovery)}>Check result</button>}
        {userId && !recovery && (needsRefresh || !state) && <button type="button" className={styles.collect} disabled={pending} onClick={refresh}>Try again</button>}

        {olderTickets.length > 0 && <section id="balloon-rewards" className={styles.tickets} aria-labelledby="balloon-tickets-title">
          <h2 id="balloon-tickets-title">Reward Tickets</h2>
          {olderTickets.map(ticket => <RewardTicketCard inVault key={ticket.id} ticket={getBalloonRewardTicketDisplay(ticket)} />)}
        </section>}

        {!paused && <Suspense fallback={<DailyBalloon {...dailyClaim} />}>
          <DailyBalloon vrOffer={vrOffer} {...dailyClaim} />
        </Suspense>}
        {state?.nextTokenExpiresAt && <p className={styles.tokenExpiry}><GamePlayExpiry expiresAt={state.nextTokenExpiresAt} /></p>}

        <span className="emi-sr-only" role="status">{claimBusy ? 'Claiming your Balloon Token.' : pending ? 'Checking your round.'
          : active ? `${minutes} min to collect.`
          : kept ? `${minutes} min collected.`
          : popped ? `Balloon popped. ${lossMessage}` : ''}</span>
      </section>
    </div>
  </div>;
}
