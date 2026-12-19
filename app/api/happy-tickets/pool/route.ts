import { auth } from '@/auth';
import { happyPoolState } from '@/lib/happy-tickets';
import { isCustomerFeatureVisible } from '@/lib/customer-feature-visibility-server';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { rewardFailure } from '@/lib/november';
export async function GET() {
  try {
    if (!await isCustomerFeatureVisible('happyTickets')) return lifecycleJson({ error: 'Happy Tickets are temporarily unavailable.' }, 404);
    const session = await auth();
    if (!session?.user?.id) return lifecycleJson({ capacity: 5 });
    const pool = await happyPoolState(session.user.id);
    return lifecycleJson({ available: pool.available, capacity: 5 });
  } catch (error) { return rewardFailure(error); }
}
