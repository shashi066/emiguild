import { auth } from '@/auth';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requireOrigin, rewardFailure } from '@/lib/november';
import { getSignalRelayState, playSignalRelay, signalRelayActionSchema } from '@/lib/signal-relay';
import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!isSignalRelayEnabled()) return lifecycleJson({ error: 'Game unavailable.' }, 404);
  const userId = (await auth())?.user?.id;
  if (!userId) return lifecycleJson({ error: 'Sign in to play Balloon Pump.' }, 401);
  try {
    return lifecycleJson(await getSignalRelayState(userId));
  } catch (error) {
    return rewardFailure(error);
  }
}

export async function POST(request: Request) {
  if (!isSignalRelayEnabled()) return lifecycleJson({ error: 'Game unavailable.' }, 404);
  const userId = (await auth())?.user?.id;
  if (!userId) return lifecycleJson({ error: 'Sign in to play Balloon Pump.' }, 401);
  try {
    requireOrigin(request);
    const input = signalRelayActionSchema.parse(await request.json());
    return lifecycleJson(await playSignalRelay(userId, input));
  } catch (error) {
    return rewardFailure(error);
  }
}
