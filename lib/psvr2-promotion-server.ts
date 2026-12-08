import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { effectivePsvr2DiscountPercent, PSVR2_PROMOTION_SETTING_KEY } from '@/lib/station-booking';

export async function loadPsvr2DiscountPercent(db: Pick<Prisma.TransactionClient, 'setting'> = prisma) {
  const setting = await db.setting.findUnique({ where: { key: PSVR2_PROMOTION_SETTING_KEY }, select: { value: true } });
  return effectivePsvr2DiscountPercent(setting?.value);
}
