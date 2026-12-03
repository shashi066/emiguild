import { auth } from '@/auth';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { audit, requireCurrentUser, requireOrigin, RewardError, rewardFailure, rewardTransaction } from '@/lib/november';
import { PASS_ONLINE_SALES_PAUSED, passOnlineSalesPaused } from '@/lib/pass-payments/store';
import { providerCanStartSales } from '@/lib/pass-payments/provider';
import { z } from 'zod';

const salesSchema = z.object({
  paused: z.boolean(),
  reason: z.string().trim().min(3).max(500),
  mode: z.enum(['test', 'live']),
}).strict();

export async function PATCH(request: Request) {
  const session = await auth();
  if (!session?.user.id) return lifecycleJson({ error: 'Unauthorized.' }, 401);

  try {
    requireOrigin(request);
    const { paused, reason, mode } = salesSchema.parse(await request.json());
    await rewardTransaction(async tx => {
      await requireCurrentUser(session.user.id, tx, true);
      const configuredMode = process.env.RAZORPAY_MODE === 'live' ? 'live' : 'test';
      if (mode !== configuredMode) throw new RewardError('PAYMENT_MODE_CHANGED', 'The configured payment environment changed. Refresh to continue.', 409);
      if (!paused && !providerCanStartSales()) {
        throw new RewardError('PASS_SALES_UNAVAILABLE', 'Complete the Razorpay configuration before resuming.', 409);
      }
      const previous = await passOnlineSalesPaused(tx);
      if (previous === paused) return;
      const value = String(paused);
      await tx.setting.upsert({
        where: { key: PASS_ONLINE_SALES_PAUSED },
        create: { key: PASS_ONLINE_SALES_PAUSED, label: 'Online pass sales paused', value },
        update: { value },
      });
      await audit(tx, session.user.id, 'UPDATE_PASS_SALES', PASS_ONLINE_SALES_PAUSED, { paused: previous }, { paused, reason, mode });
    });
    return lifecycleJson({ paused });
  } catch (error) {
    return rewardFailure(error);
  }
}
