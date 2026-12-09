import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { isCustomerFeatureVisible } from '@/lib/customer-feature-visibility-server';
import { getWatchPartyList } from '@/lib/watch-party';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!await isCustomerFeatureVisible('watchParty')) {
    return NextResponse.json({ error: 'Watch Party is unavailable right now.', code: 'FEATURE_HIDDEN' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const session = await auth();
  const state = await getWatchPartyList(session?.user?.id);
  return NextResponse.json(state, { headers: { 'Cache-Control': 'no-store' } });
}
