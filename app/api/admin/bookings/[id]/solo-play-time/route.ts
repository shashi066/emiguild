import { z } from 'zod';
import { auth } from '@/auth';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requireCurrentUser, requireOrigin, rewardFailure } from '@/lib/november';
import { getCounterPlayTime, redeemCounterPlayTime } from '@/lib/play-time';

type Context = { params: Promise<{ id: string }> };
const redeemSchema = z.object({ minutes: z.number().int().min(1).max(720) }).strict();

export async function GET(_req: Request, { params }: Context) {
  const adminId = (await auth())?.user?.id;
  if (!adminId) return lifecycleJson({ error: 'Sign in as staff.' }, 401);
  try {
    await requireCurrentUser(adminId, undefined, true);
    return lifecycleJson(await getCounterPlayTime((await params).id));
  } catch (error) {
    return rewardFailure(error);
  }
}

export async function POST(req: Request, { params }: Context) {
  const adminId = (await auth())?.user?.id;
  if (!adminId) return lifecycleJson({ error: 'Sign in as staff.' }, 401);
  try {
    requireOrigin(req);
    const { minutes } = redeemSchema.parse(await req.json());
    return lifecycleJson(await redeemCounterPlayTime(adminId, (await params).id, minutes));
  } catch (error) {
    return rewardFailure(error);
  }
}
