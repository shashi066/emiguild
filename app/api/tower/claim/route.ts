import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { claimTowerReward, friendlyTowerError, serializeTowerRewardTicket } from '@/lib/tower';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const attemptId = typeof body?.attemptId === 'string' ? body.attemptId.trim() : '';
    const result = await claimTowerReward(session.user.id, attemptId);
    return NextResponse.json({
      ticket: result.ticket ? serializeTowerRewardTicket(result.ticket) : null,
      playTimeCredit: result.playTimeCredit,
      attempt: result.attempt,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const friendly = friendlyTowerError(error);
    return NextResponse.json({ error: friendly.error }, { status: friendly.status });
  }
}
