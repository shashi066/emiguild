import { z } from 'zod';
import { getBalloonPumpAnalytics } from '@/lib/analytics/balloon-pump';
import { auth } from '@/auth';
import { invalidateBalloonPumpListing } from '@/lib/balloon-pump-server';
import { lifecycleJson } from '@/lib/lifecycle/http';
import { requireCurrentUser, requireOrigin, rewardFailure, rewardTransaction } from '@/lib/november';
import { isBalloonPumpOpen } from '@/lib/signal-relay';
import { BALLOON_PUMP_ENABLED_KEY, isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Forbidden' }, 403);
  try {
    await requireCurrentUser(session.user.id, undefined, true);
    const configured = isSignalRelayEnabled();
    const [enabled, activity] = await Promise.all([
      isBalloonPumpOpen(),
      configured ? getBalloonPumpAnalytics().catch(error => {
        console.error('Failed to load Balloon Pump participants.', error);
        return null;
      }) : null,
    ]);
    return lifecycleJson({ configured, enabled, activity });
  } catch (error) {
    return rewardFailure(error);
  }
}

export async function PATCH(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return lifecycleJson({ error: 'Forbidden' }, 403);
  try {
    requireOrigin(request);
    const input = z.object({ enabled: z.boolean() }).strict().parse(await request.json());
    await rewardTransaction(async tx => {
      await requireCurrentUser(session.user.id, tx, true);
      await tx.setting.upsert({
        where: { key: BALLOON_PUMP_ENABLED_KEY },
        create: { key: BALLOON_PUMP_ENABLED_KEY, value: String(input.enabled), label: 'Balloon Pump enabled' },
        update: { value: String(input.enabled) },
      });
    });
    invalidateBalloonPumpListing();
    return lifecycleJson({ configured: isSignalRelayEnabled(), enabled: isSignalRelayEnabled() && input.enabled });
  } catch (error) {
    return rewardFailure(error);
  }
}
