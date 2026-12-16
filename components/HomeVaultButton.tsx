'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Bell } from 'lucide-react';
import { createVaultReader } from '@/lib/vault-client';
import styles from './home-vault-button.module.css';

// Both responsive bells are mounted on Home. Release their shared reader when
// the last bell leaves so returning from a game always checks for new tickets.
function makeBadge(userId: string) {
  return { userId, readers: 0, read: createVaultReader<{ pendingCount: number }>('/api/vault/summary') };
}
let current: ReturnType<typeof makeBadge> | undefined;

export default function HomeVaultButton() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [badge, setBadge] = useState<{ userId: string; count: number }>();
  useEffect(() => {
    if (!userId) return;
    const shared = current?.userId === userId ? current : makeBadge(userId);
    current = shared;
    shared.readers++;
    let active = true;
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { pendingCount } = await shared.read();
        if (active) setBadge({ userId, count: pendingCount });
      } catch { /* The bell still opens My Rewards when the count is unavailable. */ }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      shared.readers--;
      // StrictMode may immediately remount both bells during the same turn.
      if (!shared.readers) queueMicrotask(() => {
        if (!shared.readers && shared === current) current = undefined;
      });
    };
  }, [userId]);
  const count = badge && badge.userId === userId ? badge.count : 0;
  const label = count ? `My Rewards, ${count} available ${count === 1 ? 'ticket' : 'tickets'}` : 'My Rewards';
  return <Link href="/vault" prefetch={false} className={styles.button} aria-label={label} title={label}>
    <Bell size={14} aria-hidden="true" />
    {count > 0 && <span className={styles.badge} aria-hidden="true">{count > 9 ? '9+' : count}</span>}
  </Link>;
}
