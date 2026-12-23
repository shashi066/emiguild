import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { auth } from '@/auth';
import Guess36MinesClient from '@/components/Guess36MinesClient';
import { GameAccountGuard } from '@/components/GameAccountGuard';
import { getMineState } from '@/lib/guess-36-mines';
import { applyRenewalPrices } from '@/lib/pass-offers';
import { loadPassPricing } from '@/lib/pass-pricing';
import { loadRenewablePasses, renewalPrices } from '@/lib/pass-renewal';
import { loadCachedGuildMembershipPlans, loadCachedPayAsYouGoRates } from '@/lib/public-catalog-cache';
import { prisma } from '@/lib/prisma';
import styles from '@/components/guess36-mines.module.css';

export const metadata = {
  title: 'Guess 36 - Guild Expedition | EMI Guild',
  description: 'Play a 90-second Guild Expedition with a Guess 36 Token. Find five treasures, avoid five traps and collect your reward.',
};

export const dynamic = 'force-dynamic';

// Match the personalized deal card on /passes without sending pricing to the game.
async function passDestination(userId: string, now: Date): Promise<'deal' | 'passes' | 'token'> {
  try {
    const [plans, rates] = await Promise.all([loadCachedGuildMembershipPlans(), loadCachedPayAsYouGoRates()]);
    const { offers, deal } = await loadPassPricing({ db: prisma, plans, rates, now, readOnly: true });
    const active = offers.filter(offer => offer.isActive);
    if (!active.length) return 'token';
    if (!deal || !active.some(offer => offer.id === deal.id)) return 'passes';
    const renewable = await loadRenewablePasses(prisma, userId, now).catch(() => null);
    if (!renewable) return 'passes';
    const applicable = applyRenewalPrices(active, renewalPrices(active, renewable, now), rates);
    return applicable.some(offer => offer.id === deal.id && !offer.renewal) ? 'deal' : 'passes';
  } catch {
    // A pricing outage must never prevent a draw or daily claim.
    return 'token';
  }
}

function GameNavigation() {
  return <div className={styles.navigation}>
    <Link href="/" className="btn btn-ghost btn-sm guess-36-back"><ArrowLeft size={16} /> Back to Home</Link>
    <div id="guess36-chat-dock" className={styles.chatDock} />
  </div>;
}

export default async function Guess36Page() {
  const session = await auth();
  const userId = session?.user?.id ?? null;

  try {
    const state = await getMineState(userId);
    const destination = userId && state.authenticated && state.enabled
      ? passDestination(userId, new Date(state.serverNow)) : 'token';
    return (
      <main className="guess-36-page">
        <div className="guess-36-shell">
          <GameNavigation />
          <GameAccountGuard userId={userId}>
            <Guess36MinesClient initialState={state} destination={destination} />
          </GameAccountGuard>
        </div>
      </main>
    );
  } catch (error) {
    console.error('Guess 36 page failed:', error);
    return (
      <main className="guess-36-page">
        <div className="guess-36-shell">
          <GameNavigation />
          <GameAccountGuard userId={userId}>
            <Guess36MinesClient initialError="Guess 36 could not load. Please refresh once." />
          </GameAccountGuard>
        </div>
      </main>
    );
  }
}
