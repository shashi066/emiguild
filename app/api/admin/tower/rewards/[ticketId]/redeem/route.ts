import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { requireOrigin, rewardFailure } from '@/lib/november';
import { friendlyTowerError, redeemTowerRewardTicket, TowerError } from '@/lib/tower';

export async function POST(request: Request, { params }: { params: Promise<{ ticketId: string }> }) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  try {
    requireOrigin(request);
    const { ticketId } = await params;
    const ticket = await redeemTowerRewardTicket(ticketId, session.user.id);
    return NextResponse.json({ ticket }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (!(error instanceof TowerError)) return rewardFailure(error);
    const friendly = friendlyTowerError(error);
    return NextResponse.json({ error: friendly.error }, { status: friendly.status });
  }
}
