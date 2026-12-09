'use client';

import { ArrowRight, Clock3 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { PLAY_TIME_NAME, type PlayTimeBalance, type PlayTimeWalletBalance, type PlayTimeCreditReceipt } from '@/lib/play-time-types';
import { getNextIstMidnight } from '@/lib/armory-clock';
import { addIndiaCalendarDays, getIndiaClock } from '@/lib/public-booking-time';
import styles from './play-time-wallet.module.css';

export const SOLO_PLAY_TIME_ANCHOR = 'solo-play-time';
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

function playTimeExpiryLabel(expiresAt: string, now: number | null) {
  const lastValidDay = new Date(Date.parse(expiresAt) - 1);
  if (now !== null) {
    const expiryDay = getIndiaClock(lastValidDay).date;
    const today = getIndiaClock(new Date(now)).date;
    if (expiryDay === today) return 'tonight (IST)';
    if (expiryDay === addIndiaCalendarDays(today, 1)) return 'tomorrow night (IST)';
  }
  return `the end of ${day.format(lastValidDay)} (IST)`;
}

export function PlayTimeReceipt({ credit, now = Date.now(), focusLink = false, variant = 'compact', action }: {
  credit: PlayTimeCreditReceipt;
  now?: number;
  focusLink?: boolean;
  variant?: 'compact' | 'claim';
  action?: ReactNode;
}) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (focusLink) linkRef.current?.focus({ preventScroll: true });
  }, [credit.id, focusLink]);

  const expiry = Date.parse(credit.expiresAt) <= now ? 'Expired' : `Use by ${playTimeExpiryLabel(credit.expiresAt, now)}`;
  const balanceLink = <Link ref={linkRef} className={styles.receiptLink} href={`/vault#${SOLO_PLAY_TIME_ANCHOR}`} prefetch={false}>
    View balance{variant === 'claim' && <ArrowRight size={15} aria-hidden="true" />}
  </Link>;

  if (variant === 'claim') return <div className={styles.claimReceipt}>
    <div className={styles.claimDetails}>
      <span className={styles.claimIcon}><Clock3 size={20} aria-hidden="true" /></span>
      <div className={styles.claimCopy}>
        <strong className={styles.claimAmount}>+{credit.minutes} <span>min</span></strong>
        <span className={styles.claimLabel}>Added to {PLAY_TIME_NAME}</span>
        <span className={styles.claimExpiry}>{expiry}</span>
      </div>
    </div>
    <div className={styles.claimActions}>{balanceLink}{action}</div>
  </div>;

  return <div className={styles.receipt}>
    <div className={styles.receiptCopy}>
      <strong>Added to {PLAY_TIME_NAME}</strong>
      <span>{expiry}</span>
    </div>
    {balanceLink}
  </div>;
}

type WalletSnapshot = {
  balance: PlayTimeBalance;
  serverAtReceipt: number | null;
  monotonicAtReceipt: number;
  now: number | null;
};

export function PlayTimeWallet({ refreshKey }: { refreshKey?: string }) {
  const heading = useId();
  const [snapshot, setSnapshot] = useState<WalletSnapshot>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/play-time', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error(`Could not load ${PLAY_TIME_NAME}.`);
        const monotonicAtReceipt = performance.now();
        const value: PlayTimeBalance & Partial<Pick<PlayTimeWalletBalance, 'serverNow'>> = await response.json();
        const serverAtReceipt = [value.serverNow, response.headers.get('Date'), refreshKey]
          .map(time => Date.parse(time ?? '')).find(Number.isFinite) ?? null;
        const now = serverAtReceipt === null ? null : serverAtReceipt + (performance.now() - monotonicAtReceipt);
        if (!controller.signal.aborted) {
          setSnapshot({ balance: value, serverAtReceipt, monotonicAtReceipt, now });
          setFailed(false);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [refreshKey, revision]);

  const now = snapshot?.now ?? null;
  const liveBuckets = snapshot?.balance.buckets.filter(bucket => now === null || Date.parse(bucket.expiresAt) > now);
  const balance = snapshot && liveBuckets && {
    buckets: liveBuckets,
    minutes: liveBuckets.reduce((sum, bucket) => sum + bucket.minutes, 0),
  };
  const nextExpiry = liveBuckets?.[0]?.expiresAt;

  useEffect(() => {
    if (!snapshot || snapshot.serverAtReceipt === null || snapshot.now === null || !nextExpiry) return;
    const { serverAtReceipt, monotonicAtReceipt } = snapshot;
    const nextBoundary = Math.min(Date.parse(nextExpiry), getNextIstMidnight(new Date(snapshot.now)).getTime());
    const serverNow = () => serverAtReceipt + Math.max(0, performance.now() - monotonicAtReceipt);
    const timer = window.setTimeout(() => {
      setSnapshot(current => current === snapshot ? { ...snapshot, now: serverNow() } : current);
    }, Math.max(0, Math.ceil(nextBoundary - serverNow())));
    return () => window.clearTimeout(timer);
  }, [snapshot, nextExpiry]);

  return <section className={styles.wallet} aria-labelledby={heading} data-funded={Boolean(!failed && balance?.minutes) || undefined}>
    <div className={styles.walletHeader}>
      <h2 id={heading}>
        <span className={styles.walletIcon}><Clock3 size={20} aria-hidden="true" /></span>
        {PLAY_TIME_NAME}
      </h2>
      {balance && !failed && <p className={styles.balance} aria-live="polite"><strong>{balance.minutes}</strong> <span>min available</span></p>}
    </div>
    {failed ? <p className={styles.walletStatus}>Balance unavailable. <button type="button" onClick={() => setRevision(value => value + 1)}>Retry</button></p>
      : !balance ? <p className={styles.walletStatus}>Loading balance…</p>
      : <div className={styles.walletDetails}>
        {balance.buckets.length > 0 ? <ul>{balance.buckets.map(bucket => (
          <li key={bucket.expiresAt}><strong>{bucket.minutes} min</strong> expire by {playTimeExpiryLabel(bucket.expiresAt, now)}</li>
        ))}</ul> : <p>Earn minutes in Tower and Guess 36.</p>}
        <p>Use at the café counter for solo PS5 sessions.</p>
      </div>}
  </section>;
}
