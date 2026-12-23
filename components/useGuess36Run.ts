'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { applyMineAction, hasMineAttempt, mineClock, mineNow, minePhase, mineSeconds, nextMineBoundary, olderMineResult, skipMineEntry, readMineStart, mineStartKey, type PendingMineStart } from '@/lib/guess-36-client';
import type { MineActionResponse, MineRun, MineState } from '@/lib/guess-36-mines-rules';
import { useCompleteGuess36Entry } from './Guess36LoadingBoundary';
import { GameAccountRejected, useGameFetch } from './GameAccountGuard';

type Refresh = { view?: 'board' | 'recover' | 'current'; id?: string; reason?: 'entry' | 'manual' | 'resume' | 'deadline' | 'boundary' };
type Pending = number | 'collect' | 'refresh' | null;
const ENTRY_FRESHNESS_MS = 15_000;
let lastServerEntry: string | undefined;

class MineRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

// Undefined means an unreadable pending start. Reconcile on the server without making a pick.
function readStartForRecovery(state: MineState): PendingMineStart | null | undefined {
  try {
    return readMineStart(state);
  } catch {
    const key = mineStartKey(state);
    try { if (key) localStorage.removeItem(key); } catch { /* The read-only check still works without storage. */ }
    return undefined;
  }
}

async function request<T>(fetch: ReturnType<typeof useGameFetch>, url: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const value = await response.json();
  if (!response.ok) throw new MineRequestError(value.error || 'Could not confirm your result.', response.status, value.code);
  return value;
}

export function useGuess36Run(initialState?: MineState, initialError?: string) {
  const gameFetch = useGameFetch();
  const { data: session, status: sessionStatus } = useSession();
  const account = useRef(session?.user?.id ?? null);
  const completeEntry = useCompleteGuess36Entry();
  const [state, setState] = useState(initialState);
  const [error, setError] = useState(initialError ?? '');
  const [pending, setPending] = useState<Pending>(null);
  const [armed, setArmed] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const clock = useRef(mineClock(initialState?.serverNow ?? new Date().toISOString(), performance.now()));
  const [now, setNow] = useState(clock.current.serverMs);
  const current = useRef(initialState);
  const boardView = useRef(false);
  const prepared = useRef(false);
  const [retryStart, setRetryStart] = useState(false);
  const mounted = useRef(true);
  const gate = useRef(false);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const queued = useRef<Refresh | null>(null);
  const refreshRef = useRef<(options?: Refresh) => Promise<void>>(async () => {});
  const expired = useRef<string | null>(null);
  const warned = useRef<string | null>(null);
  const boundaryAttempt = useRef<number | null>(null);
  const checkServerEntry = useRef<boolean | null>(null);

  const install = useCallback((next: MineState, board = false) => {
    if (olderMineResult(current.current, next)) return false;
    if (prepared.current && !board && next.run?.status !== 'ACTIVE' && next.authenticated && next.enabled && hasMineAttempt(next)) next = { ...next, run: null };
    else prepared.current = false;
    current.current = next;
    boardView.current = board;
    clock.current = mineClock(next.serverNow, performance.now());
    setNow(clock.current.serverMs);
    setState(next); setInspecting(board); setUncertain(false); setError('');
    if (skipMineEntry(next) || !next.authenticated) completeEntry();
    setArmed(prepared.current);
    if (next.run?.status === 'ACTIVE' && Date.parse(next.run.expiresAt) > clock.current.serverMs) expired.current = null;
    return true;
  }, [completeEntry]);

  const clearSession = useCallback(() => {
    prepared.current = false; setRetryStart(false);
    const previous = current.current;
    if (previous) install({ ...previous, authenticated: false, recoveryKey: null, run: null, rewardTickets: [],
      eligibility: { ...previous.eligibility, tokenCount: 0, nextTokenExpiresAt: null, review: { ...previous.eligibility.review, claimed: false } },
      serverNow: new Date(mineNow(clock.current, performance.now())).toISOString() });
  }, [install]);

  const finish = useCallback((sequence: number) => {
    if (!mounted.current || sequence !== generation.current) return;
    gate.current = false; controller.current = null; setPending(null);
    const waiting = queued.current; queued.current = null;
    if (waiting) queueMicrotask(() => { if (mounted.current) void refreshRef.current(waiting); });
  }, []);

  const refresh = useCallback(async (options: Refresh = {}) => {
    if (!mounted.current) return;
    if (options.reason === 'deadline' && current.current?.run?.status !== 'ACTIVE') return;
    if (gate.current) { queued.current ??= options; return; }
    gate.current = true; setPending('refresh'); setAnnouncement('');
    const sequence = ++generation.current;
    const abort = new AbortController(); controller.current = abort;
    const timeout = setTimeout(() => abort.abort(), 20_000);
    const query = new URLSearchParams();
    const selected = options.id ?? current.current?.run?.id;
    const board = options.view === 'board' || (!options.view && boardView.current);
    if (selected && options.view !== 'current') query.set(board ? 'inspect' : 'recover', selected);
    try {
      const previous = current.current;
      const saved = previous?.authenticated ? readStartForRecovery(previous) : null;
      if (saved) { query.delete('inspect'); query.delete('recover'); query.set('startRequest', saved.requestId); setUncertain(true); setRetryStart(saved.mode === 'TOKEN'); }
      let next: MineState;
      try {
        next = await request<MineState>(gameFetch, `/api/guess-36/current${query.size ? `?${query}` : ''}`, abort.signal);
      } catch (cause) {
        // A legacy or practice start can recover its result, but cannot start a new run.
        if (!saved || saved.mode === 'TOKEN' || !(cause instanceof MineRequestError) || !['START_NOT_FOUND', 'REFRESH_REQUIRED'].includes(cause.code ?? '')
            || !mounted.current || sequence !== generation.current) throw cause;
        const key = previous && mineStartKey(previous);
        if (key) localStorage.removeItem(key);
        next = await request<MineState>(gameFetch, '/api/guess-36/current', abort.signal);
      }
      if (mounted.current && sequence === generation.current) {
        const accountStart = !saved && next.authenticated ? readStartForRecovery(next) : null;
        if (saved && next.run && previous) { const key = mineStartKey(previous); if (key) localStorage.removeItem(key); setRetryStart(false); }
        install(next, board && !saved);
        if (accountStart) {
          // An account restored after sign-in may have its own interrupted start.
          // Reconcile it before enabling picks; never replay the transaction.
          setUncertain(true); setRetryStart(accountStart.mode === 'TOKEN'); queued.current = { reason: 'entry' };
        }
      }
    } catch (cause) {
      if (mounted.current && sequence === generation.current) {
        if (cause instanceof MineRequestError && (cause.status === 401 || cause.code === 'FORBIDDEN')) clearSession();
        setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : 'Connection slow. Check result to continue.');
      }
    } finally { clearTimeout(timeout); finish(sequence); }
  }, [install, finish, clearSession, gameFetch]);

  useEffect(() => { refreshRef.current = refresh; }, [refresh]);
  useLayoutEffect(() => {
    if (sessionStatus === 'loading') return;
    const next = sessionStatus === 'authenticated' ? session?.user?.id ?? null : null;
    if (next === account.current) return;
    account.current = next;
    // Invalidate old-account responses before they can install private state.
    generation.current++; controller.current?.abort(); controller.current = null;
    gate.current = false; queued.current = null; boardView.current = false;
    expired.current = null; warned.current = null; boundaryAttempt.current = null;
    setPending(null); setUncertain(false); setInspecting(false); setAnnouncement('');
    clearSession();
    if (next) void refreshRef.current({ view: 'current', reason: 'entry' });
  }, [sessionStatus, session?.user?.id, clearSession]);
  useEffect(() => {
    mounted.current = true;
    if (initialError || (current.current && skipMineEntry(current.current))) completeEntry();
    const invalidate = () => { generation.current++; };
    let resume: ReturnType<typeof setTimeout> | undefined;
    const snapshot = current.current;
    if (snapshot?.authenticated) {
      const saved = readStartForRecovery(snapshot);
      if (saved !== null) {
        completeEntry();
        setUncertain(true);
        setRetryStart(saved?.mode === 'TOKEN');
      }
      if (checkServerEntry.current === null) {
        // App Router Back can reuse the last server snapshot after a mutation.
        const entry = `${snapshot.recoveryKey}:${snapshot.serverNow}`;
        checkServerEntry.current = saved !== null || entry === lastServerEntry || Date.now() - Date.parse(snapshot.serverNow) > ENTRY_FRESHNESS_MS;
        lastServerEntry = entry;
      }
      if (checkServerEntry.current) resume = setTimeout(() => void refreshRef.current({ reason: 'entry' }), 0);
    }
    let hidden = document.hidden;
    const resumeGame = () => {
      setNow(mineNow(clock.current, performance.now()));
      clearTimeout(resume);
      resume = setTimeout(() => void refreshRef.current({ reason: 'resume' }), 100);
    };
    const onVisibility = () => {
      const returning = hidden && !document.hidden; hidden = document.hidden;
      if (returning) resumeGame();
    };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted && !document.hidden) resumeGame(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      if (gate.current && current.current?.run?.status === 'ACTIVE') checkServerEntry.current = true;
      mounted.current = false; invalidate(); gate.current = false; queued.current = null;
      clearTimeout(resume); controller.current?.abort(); controller.current = null;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [completeEntry, initialError]);

  const run = state?.run;
  useEffect(() => {
    if (run?.status !== 'ACTIVE') return;
    const tick = () => {
      const instant = mineNow(clock.current, performance.now()); setNow(instant);
      const left = mineSeconds(run, instant);
      if (left > 0 && left <= 15 && warned.current !== run.id) {
        warned.current = run.id;
        setAnnouncement(run.greens > 0 ? '15 seconds or less remaining. Your reward will be secured when time runs out.' : '15 seconds or less remaining.');
      }
      if (!left && expired.current !== run.id) {
        expired.current = run.id; void refreshRef.current({ reason: 'deadline' });
      }
    };
    tick(); const timer = setInterval(tick, 1000); return () => clearInterval(timer);
  }, [run]);

  useEffect(() => {
    if (!state?.authenticated) return;
    const instant = mineNow(clock.current, performance.now());
    const boundary = nextMineBoundary(state, instant);
    if (!Number.isFinite(boundary) || boundaryAttempt.current === boundary) return;
    const timer = setTimeout(() => {
      setNow(mineNow(clock.current, performance.now()));
      if (!document.hidden) { boundaryAttempt.current = boundary; void refreshRef.current({ reason: 'boundary' }); }
    }, Math.max(0, boundary - instant) + 25);
    return () => clearTimeout(timer);
  }, [state]);

  // Resolves with the server-confirmed run only when this action installed it,
  // so presentation feedback never replays on refresh or recovery.
  const act = async (index?: number, retry = false): Promise<MineRun | null> => {
    const previous = current.current;
    if (!previous?.authenticated || gate.current || (uncertain && !retry) || boardView.current) return null;
    if (index === undefined && previous.run?.status !== 'ACTIVE') return null;
    const wasArmed = prepared.current;
    let newStartId: string | undefined;
    if (!retry && previous.run?.status !== 'ACTIVE' && (!wasArmed || !previous.enabled || !hasMineAttempt(previous))) return null;
    prepared.current = false; setArmed(false);
    gate.current = true; setPending(index ?? 'collect'); setError(''); setAnnouncement('');
    const sequence = ++generation.current;
    const abort = new AbortController(); controller.current = abort;
    const timeout = setTimeout(() => abort.abort(), 20_000);
    try {
      // A first-pick retry always uses its saved request ID, even if another
      // device's active board has since been restored. It must not add a pick.
      const activeRun = !retry && previous.run?.status === 'ACTIVE' ? previous.run : null;
      let start = !activeRun ? readMineStart(previous) : null;
      if (!activeRun && index !== undefined && !start && wasArmed) {
        const key = mineStartKey(previous);
        if (!key) throw new Error('Refresh your account before starting.');
        start = { requestId: crypto.randomUUID(), date: previous.date, index, mode: 'TOKEN' };
        localStorage.setItem(key, JSON.stringify(start));
        newStartId = start.requestId;
      }
      if (!activeRun && start?.mode !== 'TOKEN') throw new Error('Check your result before starting again.');
      const result = await request<MineActionResponse>(gameFetch, `/api/guess-36/${index === undefined ? 'collect' : 'reveal'}`, abort.signal,
        index === undefined ? { runId: activeRun!.id, version: activeRun!.version }
          : activeRun ? { date: activeRun.date, index, runId: activeRun.id, version: activeRun.version } : start);
      if (!mounted.current || sequence !== generation.current) return null;
      if (!install(applyMineAction(previous, result))) return null;
      if (start) { const key = mineStartKey(previous); if (key) localStorage.removeItem(key); setRetryStart(false); }
      const { run } = result;
      const tile = run.tiles.find(value => value.index === index);
      setAnnouncement(run.status === 'LOST' ? 'Run ended. Uncollected reward lost.' : run.status !== 'ACTIVE'
        ? run.reward
          ? run.practice && !run.ticketId
            ? `Test run complete. ${run.reward.name} earned in practice.`
            : `${run.reward.name} secured. Added to Reward Tickets.`
          : 'Run finished. No reward.'
        : tile?.color === 'GREEN' ? `Uncollected reward: ${run.reward?.name}. Collect to keep it.` : tile ? 'Clear. Choose another tile.' : 'Your active expedition was restored. Continue on this board.');
      return run;
    } catch (cause) {
      if (cause instanceof GameAccountRejected && newStartId) {
        try {
          const key = mineStartKey(previous);
          if (key && readMineStart(previous)?.requestId === newStartId) localStorage.removeItem(key);
        } catch { /* Storage may be disabled after the request started. */ }
        return null;
      }
      if (mounted.current && sequence === generation.current) {
        if (cause instanceof MineRequestError && (cause.status === 401 || cause.code === 'FORBIDDEN')) clearSession();
        else {
          if ((retry || previous.run?.status !== 'ACTIVE') && cause instanceof MineRequestError && cause.status < 500 && cause.code !== 'REQUEST_CONFLICT') {
            try { const key = mineStartKey(previous); if (key) localStorage.removeItem(key); } catch { /* Preserve recovery when storage is unavailable. */ }
          }
          setUncertain(true); try { setRetryStart(readMineStart(previous)?.mode === 'TOKEN'); } catch { /* Keep uncertain state. */ }
        }
        setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : 'Response interrupted. Check result before continuing.');
      }
      return null;
    } finally { clearTimeout(timeout); finish(sequence); }
  };

  const retryFirstAction = () => {
    const saved = current.current && readStartForRecovery(current.current);
    if (saved?.mode === 'TOKEN') void act(saved.index, true);
    else { setRetryStart(false); void refresh(); }
  };

  return {
    state, error, pending, busy: pending !== null, armed, uncertain, inspecting, announcement,
    seconds: mineSeconds(run, now), now, phase: minePhase(state),
    retryFirst: retryStart ? retryFirstAction : undefined,
    play: () => { const value = current.current; if (!value?.authenticated || uncertain || gate.current || !value.enabled || !hasMineAttempt(value) || value.run?.status === 'ACTIVE') return; prepared.current = true; boardView.current = false; install({ ...value, run: null }); }, act, refresh,
  };
}
