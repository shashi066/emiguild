import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { auth } from '@/auth';
import SignalRelayClient from '@/components/SignalRelayClient';
import { getSignalRelayState } from '@/lib/signal-relay';
import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Balloon Pump',
  robots: { index: false, follow: false },
};

export default async function BalloonPumpPage() {
  if (!isSignalRelayEnabled()) notFound();

  const userId = (await auth())?.user?.id;
  if (!userId) return <SignalRelayClient />;

  try {
    const state = await getSignalRelayState(userId);
    return <SignalRelayClient userId={userId} initialState={state} />;
  } catch (error) {
    console.error('Balloon Pump state unavailable:', error);
    return <SignalRelayClient userId={userId} />;
  }
}
