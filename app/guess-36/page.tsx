import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { auth } from '@/auth';
import Guess36MinesClient from '@/components/Guess36MinesClient';
import { GameAccountGuard } from '@/components/GameAccountGuard';
import { getMineState } from '@/lib/guess-36-mines';
import { GUESS_INSTAGRAM_KEY } from '@/lib/game-instagram';
import { loadGameInstagram } from '@/lib/game-instagram-server';
import styles from '@/components/guess36-mines.module.css';

export const metadata = {
  title: 'Guess 36 - Guild Expedition | EMI Guild',
  description: 'Play a 90-second Guild Expedition with a Guess 36 Token. Find five treasures, avoid five traps and collect your reward.',
};

export const dynamic = 'force-dynamic';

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
      ? loadGameInstagram(GUESS_INSTAGRAM_KEY) : undefined;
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
