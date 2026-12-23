import { auth } from '@/auth';
import { getMyRewards, parseRewardsCursor } from '@/lib/my-rewards';
import { lifecycleJson } from '@/lib/lifecycle/http';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Unauthorized' }, 401);
  const params = new URL(request.url).searchParams;
  const history = params.get('history') === '1';
  const cursor = parseRewardsCursor(params.get('cursor') ?? '');
  if (params.has('cursor') && (!history || !cursor)) {
    return lifecycleJson({ error: 'Invalid history cursor.' }, 400);
  }
  try {
    return lifecycleJson(await getMyRewards(session.user.id, history, cursor));
  } catch (error) {
    console.error('My Rewards load failed', error);
    return lifecycleJson({ error: 'Could not load rewards. Please try again.' }, 500);
  }
}
