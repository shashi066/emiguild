'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { createVaultReader } from '@/lib/vault-client';
import type { MyRewardsResponse } from '@/lib/my-rewards-types';
import { VaultRouteLoader } from '../VaultLoadingBoundary';
import { VaultDashboard } from './VaultDashboard';

export function VaultClient({ balloon }: { balloon: boolean }) {
  const { data, status } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login?callbackUrl=/vault');
  }, [status, router]);
  const owner = data?.user?.id;
  return owner && status === 'authenticated'
    ? <Rewards key={owner} owner={owner} balloon={balloon} />
    : <VaultRouteLoader />;
}

function Rewards({ owner, balloon }: { owner: string; balloon: boolean }) {
  const read = useMemo(() => createVaultReader<MyRewardsResponse>('/api/vault'), []);
  const [state, setState] = useState<MyRewardsResponse>();
  const [initial, setInitial] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const lastRead = useRef(-Infinity);
  const refresh = useCallback(async (force = true) => {
    setLoading(true);
    setError(false);
    try {
      const next = await read(force);
      if (next.userId !== owner) throw new Error('Account changed');
      lastRead.current = performance.now();
      setState(next);
    } catch {
      setState(undefined);
      setError(true);
    } finally {
      setInitial(false);
      setLoading(false);
    }
  }, [owner, read]);

  useEffect(() => {
    void refresh(false);
    const onReturn = () => {
      if (!document.hidden && performance.now() - lastRead.current >= 15000) void refresh();
    };
    window.addEventListener('focus', onReturn);
    window.addEventListener('pageshow', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pageshow', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [refresh]);

  useEffect(() => {
    if (!state?.tickets.length) return;
    const expiry = Math.min(...state.tickets.map(t => Date.parse(t.expiresAt)));
    const delay = expiry - Date.parse(state.serverNow);
    if (!(delay > 0)) return;
    const timer = window.setTimeout(() => {
      setState(undefined);
      void refresh();
    }, Math.min(2147483647, delay + 100));
    return () => window.clearTimeout(timer);
  }, [state, refresh]);

  if (initial) return <VaultRouteLoader />;
  return <VaultDashboard {...{ state, balloon, loading, error, refresh, owner }} />;
}
