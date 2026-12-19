import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { isCustomerFeatureVisible } from '@/lib/customer-feature-visibility-server';
import { getEmicRewards } from '@/lib/emic-rewards';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!await isCustomerFeatureVisible('emicRewards')) {
    return NextResponse.json({ error: 'EMIC Rewards is unavailable right now.', code: 'FEATURE_HIDDEN' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const session = await auth();
  const rewards = await getEmicRewards(session?.user?.id);
  return NextResponse.json(rewards, { headers: { 'Cache-Control': 'no-store' } });
}
