import { revalidateTag, unstable_cache } from 'next/cache';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { BALLOON_PUMP_ENABLED_KEY, isSignalRelayEnabled } from './signal-relay-pilot';

const tag = 'balloon-pump-enabled';

const readEnabled = unstable_cache(async () => {
  const row = await prisma.setting.findUnique({ where: { key: BALLOON_PUMP_ENABLED_KEY }, select: { value: true } });
  return row?.value !== 'false';
}, [tag], { tags: [tag], revalidate: 300 });

/** Whether navigation should list Balloon Pump. Actions re-check the setting inside their transaction. */
export const isBalloonPumpListed = cache(async () => {
  if (!isSignalRelayEnabled()) return false;
  try {
    return await readEnabled();
  } catch (error) {
    console.error('Balloon Pump status lookup failed:', error);
    return false;
  }
});

export function invalidateBalloonPumpListing() {
  revalidateTag(tag, { expire: 0 });
}
