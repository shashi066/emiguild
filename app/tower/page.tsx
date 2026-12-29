import Link from 'next/link';
import { auth } from '@/auth';
import { TowerClient } from '@/components/TowerClient';
import { GameAccountGuard } from '@/components/GameAccountGuard';
import { getTowerCurrent } from '@/lib/tower';
import { GOOGLE_REVIEW_URL } from '@/lib/tower-review';

export const metadata = {
  title: 'Tower of Rewards',
  description: 'Claim a free Tower Token each day or earn tokens at booking check-in to climb the Tower of Rewards.',
};

export const dynamic = 'force-dynamic';

export default async function TowerPage() {
  const session = await auth();

  if (!session?.user?.id) {
    return (
      <main className="container" style={{ paddingTop: 'var(--space-2xl)', paddingBottom: 'var(--space-2xl)' }}>
        <section style={{ minHeight: 'calc(100dvh - 150px)', display: 'grid', placeItems: 'start center' }}>
          <div className="card" style={{ width: 'min(100%, 430px)', minHeight: 320, display: 'grid', placeItems: 'center', alignContent: 'center', gap: 12, padding: 22, textAlign: 'center' }}>
            <span className="tower-kicker">Booking Check-in Reward</span>
            <h1 style={{ margin: 0, fontSize: '1.45rem' }}>Tower of Rewards</h1>
            <p style={{ margin: 0, maxWidth: 280, color: 'var(--color-text-secondary)' }}>Sign in to claim your free daily Tower Token or use tokens from booking check-ins.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
              <Link href="/login?callbackUrl=/tower" className="btn btn-primary">Sign in</Link>
              <a href={GOOGLE_REVIEW_URL} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">Review on Google</a>
            </div>
          </div>
        </section>
      </main>
    );
  }

  try {
    const state = await getTowerCurrent(session.user.id);
    return <GameAccountGuard userId={session.user.id}><TowerClient initialState={JSON.parse(JSON.stringify(state))} /></GameAccountGuard>;
  } catch (error) {
    console.error('Tower server state failed:', error);
    return <GameAccountGuard userId={session.user.id}><TowerClient initialError="Tower of Rewards is taking longer than expected. Please refresh once." /></GameAccountGuard>;
  }
}
