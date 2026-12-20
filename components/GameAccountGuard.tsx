'use client';

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from 'next-auth/react';

type GameFetch = (url: string, init?: RequestInit) => Promise<Response>;
const GameRequest = createContext<GameFetch>(async () => { throw new Error('Reload the game to continue.'); });

export const useGameFetch = () => useContext(GameRequest);

// Only an explicit rejection proves that a newly queued action did not run.
export class GameAccountRejected extends Error {}

// Bind requests to the owner of the server-rendered board. Cookies may have
// changed in another tab before the session provider learns of the switch.
export function GameAccountGuard({ userId, children }: { userId: string | null; children: ReactNode }) {
  const { data, status } = useSession();
  const changed = status !== 'loading' && (data?.user?.id ?? null) !== userId;
  const [expired, setExpired] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (changed || expired) {
      window.location.reload();
      return;
    }
    const owner = new AbortController();
    lifetime.current = owner;
    return () => { owner.abort(); lifetime.current = null; };
  }, [changed, expired, userId]);

  const request = useCallback<GameFetch>(async (url, init) => {
    const owner = lifetime.current;
    if (!owner || owner.signal.aborted) throw new DOMException('Game closed', 'AbortError');
    const headers = new Headers(init?.headers);
    if (userId) headers.set('X-Expected-User-Id', userId);
    // Older mobile browsers can still cancel on timeout and discard stale responses.
    const signal = init?.signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([owner.signal, init.signal]) : init?.signal ?? owner.signal;
    const response = await fetch(url, { ...init, headers, signal });
    const mismatch = response.status === 409 && (await response.clone().json().catch(() => null))?.code === 'ACCOUNT_CHANGED';
    if (owner.signal.aborted || signal.aborted) throw new DOMException('Game closed', 'AbortError');
    if (mismatch || (userId && response.status === 401)) {
      owner.abort();
      setExpired(true);
      throw new GameAccountRejected('Account changed');
    }
    return response;
  }, [userId]);

  if (changed || expired) return null;
  return <GameRequest.Provider key={userId} value={request}>{children}</GameRequest.Provider>;
}
