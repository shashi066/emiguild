import { grantManualForgeTokens, getForgeTokenHistory } from '@/lib/forge-tokens';
import { z } from 'zod';
import { auth } from '@/auth';
import { searchGuess36TokenRecipients } from '@/lib/guess-36-admin-tokens';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requestIdSchema, requireCurrentUser, requireOrigin, rewardFailure } from '@/lib/november';

const grantSchema = z.object({ userId: z.string().min(1).max(100), requestId: requestIdSchema, quantity: z.number().int().min(1).max(10) }).strict();

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Forbidden' }, 403);
  try {
    await requireCurrentUser(session.user.id, undefined, true);
    const params = new URL(request.url).searchParams;
    if (params.has('userId')) {
      const id = grantSchema.shape.userId.parse(params.get('userId'));
      return lifecycleJson(await getForgeTokenHistory(id));
    }
    const users = await searchGuess36TokenRecipients(params.get('q') ?? '');
    return lifecycleJson({ users });
  } catch (error) {
    return rewardFailure(error);
  }
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Forbidden' }, 403);
  try {
    requireOrigin(request);
    const { userId, requestId, quantity } = grantSchema.parse(await request.json());
    return lifecycleJson(await grantManualForgeTokens(userId, requestId, quantity, session.user.id));
  } catch (error) {
    return rewardFailure(error);
  }
}
