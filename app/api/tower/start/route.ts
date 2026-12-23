import { checkGameAccount } from '@/lib/game-account';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { friendlyTowerError, startTowerAttempt } from '@/lib/tower';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const changed = checkGameAccount(req, session.user.id);
  if (changed) return changed;

  try {
    const attempt = await startTowerAttempt(session.user.id);
    return NextResponse.json(attempt, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const friendly = friendlyTowerError(error);
    return NextResponse.json({ error: friendly.error }, { status: friendly.status });
  }
}
