import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { isCustomerFeatureVisible } from '@/lib/customer-feature-visibility-server';
import { friendlyWatchPartyError, getWatchPartyDetail } from '@/lib/watch-party';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!await isCustomerFeatureVisible('watchParty')) {
    return NextResponse.json({ error: 'Watch Party is unavailable right now.', code: 'FEATURE_HIDDEN' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const session = await auth();
  const { id } = await params;

  try {
    const party = await getWatchPartyDetail(id, session?.user?.id);
    return NextResponse.json({ party }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const friendly = friendlyWatchPartyError(error);
    return NextResponse.json(
      { error: friendly.error, code: friendly.code },
      { status: friendly.status },
    );
  }
}
