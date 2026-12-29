import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BALLOON_INSTAGRAM_KEY } from '@/lib/game-instagram';
import { loadGameInstagram } from '@/lib/game-instagram-server';
import { auth } from '@/auth';
import SignalRelayClient from '@/components/SignalRelayClient';
import { getSignalRelayState } from '@/lib/signal-relay';
import { isBalloonPumpListed } from '@/lib/balloon-pump-server';
import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Balloon Pump',
  robots: { index: false, follow: false },
};

export default async function BalloonPumpPage() {
  if (!isSignalRelayEnabled()) notFound();

  const userId = (await auth())?.user?.id;
  if (!userId) {
    const open = await isBalloonPumpListed();
    return <SignalRelayClient initialPaused={!open} instagram={open ? loadGameInstagram(BALLOON_INSTAGRAM_KEY) : undefined} />;
  }

  const instagram = loadGameInstagram(BALLOON_INSTAGRAM_KEY);

  try {
    const state = await getSignalRelayState(userId);
    return <SignalRelayClient instagram={instagram} userId={userId} initialState={state} />;
  } catch (error) {
    console.error('Balloon Pump state unavailable:', error);
    return <SignalRelayClient instagram={instagram} userId={userId} />;
  }
}
