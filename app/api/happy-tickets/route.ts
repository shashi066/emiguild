import { auth } from '@/auth';
import { happyPoolState, happyWallet } from '@/lib/happy-tickets';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { rewardFailure } from '@/lib/november';
export async function GET() {
  try {
    const userId = (await auth())?.user?.id;
    const now = new Date();
    const [pool, wallet] = await Promise.all([happyPoolState(userId, now), userId ? happyWallet(userId, now) : null]);
    return lifecycleJson({ pool, wallet });
  } catch (error) { return rewardFailure(error); }
}
