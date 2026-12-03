'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from './daily-pass-deal-card.module.css';

/** "3h 39m", rounded up, so the last minute reads "1m" rather than "0m". */
export function formatTimeLeft(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/**
 * Counts down on the server's clock, not the phone's: a fast phone clock would otherwise refresh before
 * the server has rolled over and stay stuck on "Deal ended". The text changes once a minute; ticking
 * seconds read like a time of day and add pressure without adding information.
 */
export function DailyPassCountdown({ endsAt, serverNow, preview }: { endsAt: number; serverNow: number; preview: boolean }) {
  const router = useRouter();
  const offset = useRef<number | null>(null);
  const offsetFrom = useRef<number | null>(null);
  // Starts from the server's time, so the first render already shows the real countdown.
  const [minutesLeft, setMinutesLeft] = useState(Math.ceil(Math.max(0, endsAt - serverNow) / 60_000));

  // A page restored by Back keeps its old server time and deal: fetch both again.
  useEffect(() => {
    if (preview) return;
    const restored = (event: PageTransitionEvent) => { if (event.persisted) router.refresh(); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [preview, router]);

  useEffect(() => {
    // Measured once per server time, so a refreshed page is not compared against an old one.
    if (offsetFrom.current !== serverNow) {
      offset.current = serverNow - Date.now();
      offsetFrom.current = serverNow;
    }
    const refreshes: number[] = [];
    function tick() {
      const milliseconds = Math.max(0, endsAt - (Date.now() + (offset.current ?? 0)));
      setMinutesLeft(Math.ceil(milliseconds / 60_000));
      if (milliseconds > 0) return;
      window.clearInterval(interval);
      if (preview) return;
      // Spread the reload across visitors, then try once more in case the first arrived early.
      refreshes.push(window.setTimeout(() => router.refresh(), 2000 + Math.random() * 3000));
      refreshes.push(window.setTimeout(() => router.refresh(), 15_000));
    }
    // Checked every second so the midnight refresh is on time; React skips renders while the minute is unchanged.
    const interval = window.setInterval(tick, 1000);
    tick();
    return () => {
      window.clearInterval(interval);
      refreshes.forEach(window.clearTimeout);
    };
  }, [endsAt, serverNow, preview, router]);

  return <p className={styles.deadline} role="timer">
    {minutesLeft === 0 ? 'Deal ended' : <>Ends in <span>{formatTimeLeft(minutesLeft)}</span></>}
  </p>;
}
