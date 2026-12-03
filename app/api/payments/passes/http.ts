import { auth } from '@/auth';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requireCurrentUser, requireOrigin, RewardError, rewardFailure } from '@/lib/november';

export async function passPaymentRoute(request: Request, work: (userId: string) => Promise<unknown>) {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Sign in to view your pass purchases.' }, 401);
  try {
    if (request.method !== 'GET') requireOrigin(request);
    await requireCurrentUser(session.user.id);
    return lifecycleJson(await work(session.user.id));
  } catch (error) {
    if (error instanceof RewardError && error.code === 'PRICE_CHANGED' && 'amountPaise' in error) {
      return lifecycleJson({
        error: error.message,
        code: error.code,
        amountPaise: error.amountPaise,
        validityDays: 'validityDays' in error ? error.validityDays : undefined,
      }, error.status);
    }
    return rewardFailure(error);
  }
}
