import { auth } from '@/auth';
import { readBalloonBalance } from '@/lib/game-prompts';
import { getVaultState } from '@/lib/lifecycle/server';
import { lifecycleJson } from '@/lib/lifecycle/http';

export const dynamic = 'force-dynamic';
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Unauthorized' }, 401);
  try {
    const now = new Date();
    const [state, balloonTokens] = await Promise.all([
      getVaultState(session.user.id, now), readBalloonBalance(session.user.id, now),
    ]);
    return lifecycleJson({ ...state, balloonTokens: balloonTokens && {
      count: balloonTokens.count, nextExpiry: balloonTokens.nextExpiry, startedToday: balloonTokens.startedToday,
    } });
  } catch (error) {
    console.error('Vault load failed', error);
    return lifecycleJson({ error: 'Your Vault could not be loaded. Please try again.' }, 500);
  }
}
