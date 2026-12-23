import { checkGameAccount } from '@/lib/game-account';
import { auth } from '@/auth';
import { z } from 'zod';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requireOrigin, rewardFailure } from '@/lib/november';
import { grantSignalRelayReviewToken } from '@/lib/signal-relay';
import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

const inputSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();

export async function POST(request: Request) {
  if (!isSignalRelayEnabled()) return lifecycleJson({ error: 'Game unavailable.' }, 404);
  const userId = (await auth())?.user?.id;
  if (!userId) return lifecycleJson({ error: 'Sign in to claim a Balloon Token.' }, 401);
  const changed = checkGameAccount(request, userId);
  if (changed) return changed;
  try {
    requireOrigin(request);
    const { date } = inputSchema.parse(await request.json());
    return lifecycleJson(await grantSignalRelayReviewToken(userId, date));
  } catch (error) {
    return rewardFailure(error);
  }
}
