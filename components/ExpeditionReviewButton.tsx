'use client';
import { use, useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Ticket } from 'lucide-react';
import type { ExpeditionEligibility } from '@/lib/guess-36-bonuses';
import styles from './expedition-review.module.css';
import { useGameFetch } from './GameAccountGuard';

export type PassDestination = 'deal' | 'passes' | 'token';

export function ExpeditionReviewButton({ review, recoveryKey, disabled, onGranted, destination: offer = 'token', stale }: {
  destination?: PassDestination | Promise<PassDestination>; stale?: boolean;
  review: ExpeditionEligibility['review']; recoveryKey: string | null; disabled?: boolean; onGranted: () => void;
}) {
  const fetch = useGameFetch();
  const resolved = typeof offer === 'string' ? offer : use(offer);
  const destination = stale && resolved === 'deal' ? 'passes' : resolved;
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [claimed, setClaimed] = useState('');
  const flight = useRef(false);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);
  const received = review.claimed || claimed === review.date;
  const claim = async () => {
    if (flight.current || received || disabled || !recoveryKey) return;
    flight.current = true; setBusy(true); setError('');
    const abort = new AbortController(); controller.current = abort;
    const timeout = setTimeout(() => abort.abort(), 20_000);
    const key = `emiguild:guess36:${recoveryKey}:review`;
    try {
      const date = review.date;
      // Always use the current server day. A previous day's lost response
      // must not consume the first click after midnight.
      try { localStorage.setItem(key, date); } catch { /* Server deduplicates retries. */ }
      const response = await fetch('/api/guess-36/review-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date }), signal: abort.signal });
      const result = await response.json();
      if (!mounted.current || abort.signal.aborted) return;
      if (!response.ok) {
        if (response.status === 409) onGranted();
        throw new Error(result.error || 'Could not confirm your daily token.');
      }
      try { if (localStorage.getItem(key) === date) localStorage.removeItem(key); } catch { /* optional */ }
      setClaimed(date);
      onGranted();
    } catch (cause) {
      if (mounted.current) setError(abort.signal.aborted ? 'Connection slow. Check your daily token before trying again.' : cause instanceof Error ? cause.message : 'Could not confirm your daily token.');
    } finally {
      clearTimeout(timeout); controller.current = null; flight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const blocked = disabled || busy || !recoveryKey;
  const link = destination === 'deal' ? '/passes#today-pass-title' : '/passes';
  const content = <>
    <Ticket size={17} aria-hidden="true" />
    <span>{destination === 'deal' ? "Today's Exclusive Pass Deal" : 'Explore Passes'}</span>
    <ExternalLink size={14} aria-hidden="true" />
    {!received && <strong className={styles.bonus}>{busy ? 'Claiming…' : '+1 token'}</strong>}
  </>;
  return <section className={styles.row} aria-label="Daily Guess 36 token">
    {destination === 'token' ? !received && (
      <button type="button" className={styles.action} disabled={blocked} aria-busy={busy} onClick={() => void claim()}>
        <Ticket size={17} aria-hidden="true" />{busy ? 'Claiming…' : 'Claim daily token'}
      </button>
    ) : (
      <a className={styles.action} href={disabled || !recoveryKey ? undefined : link} target="_blank" rel="noopener noreferrer"
        aria-busy={busy} aria-disabled={blocked || undefined}
        onClick={event => {
          if (blocked || flight.current) event.preventDefault();
          else if (!received) void claim();
        }}>{content}</a>
    )}
    <small role="status" className={styles.status} data-confirmed={claimed === review.date}>{received
      ? <><Check size={14} aria-hidden="true" />Daily token claimed</>
      : destination !== 'token' && 'Opens in a new tab. No purchase required.'}</small>
    {!received && error && <p role="alert">{error} <button type="button" className="btn btn-ghost btn-sm" disabled={blocked} onClick={() => void claim()}>Check token</button></p>}
  </section>;
}
