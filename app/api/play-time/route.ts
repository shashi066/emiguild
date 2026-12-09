import { auth } from '@/auth';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { getPlayTimeBalance } from '@/lib/play-time';
import { PLAY_TIME_NAME, type PlayTimeWalletBalance } from '@/lib/play-time-types';

export async function GET() {
  const userId = (await auth())?.user?.id;
  if (!userId) return lifecycleJson({ error: `Sign in to view ${PLAY_TIME_NAME}.` }, 401);
  const balance = await getPlayTimeBalance(userId);
  return lifecycleJson({ ...balance, serverNow: new Date().toISOString() } satisfies PlayTimeWalletBalance);
}
