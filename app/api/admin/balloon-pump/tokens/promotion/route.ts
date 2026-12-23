import { z } from 'zod';
import { auth } from '@/auth';
import { getBalloonPromotionPreview, grantPromotionalBalloonTokens } from '@/lib/signal-relay';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requestIdSchema, requireCurrentUser, requireOrigin, rewardFailure } from '@/lib/november';

const promotionSchema = z.object({ requestId: requestIdSchema }).strict();

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Forbidden' }, 403);
  try {
    await requireCurrentUser(session.user.id, undefined, true);
    return lifecycleJson(await getBalloonPromotionPreview());
  } catch (error) {
    return rewardFailure(error);
  }
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Forbidden' }, 403);
  try {
    requireOrigin(request);
    const { requestId } = promotionSchema.parse(await request.json());
    return lifecycleJson(await grantPromotionalBalloonTokens(requestId, session.user.id));
  } catch (error) {
    return rewardFailure(error);
  }
}
