'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import CustomerFeatureUnavailable from '@/components/CustomerFeatureUnavailable';

const TournamentHidden = createContext<() => void>(() => {});

export function TournamentVisibilityBoundary({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const hide = useCallback(() => setHidden(true), []);
  if (hidden) return <CustomerFeatureUnavailable title="Tournaments" />;
  return <TournamentHidden.Provider value={hide}>{children}</TournamentHidden.Provider>;
}

export function useTournamentFetch() {
  const hide = useContext(TournamentHidden);
  return useCallback(async (input: string, init?: RequestInit) => {
    const response = await fetch(input, init);
    if (response.status === 404 || response.status === 409) {
      const body = await response.clone().json().catch(() => null);
      if (body?.code === 'FEATURE_HIDDEN') hide();
    }
    return response;
  }, [hide]);
}
