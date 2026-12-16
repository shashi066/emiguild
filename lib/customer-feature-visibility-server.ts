import type { Prisma } from '@prisma/client';
import { revalidateTag, unstable_cache } from 'next/cache';
import { cache } from 'react';
import { CUSTOMER_FEATURE_SETTING_KEYS, readCustomerFeatureVisibility, type CustomerFeature } from './customer-feature-visibility';
import { prisma } from '@/lib/prisma';

const tag = 'customer-feature-visibility';

const readVisibility = unstable_cache(async () => {
  const rows = await prisma.setting.findMany({
    where: { key: { in: [...Object.values(CUSTOMER_FEATURE_SETTING_KEYS), 'armory_marketplace_enabled'] } },
    select: { key: true, value: true },
  });
  const values = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
  return { ...readCustomerFeatureVisibility(values), ...(values.armory_marketplace_enabled === 'true' && { marketplace: true }) };
}, [tag], { tags: [tag], revalidate: 300 });

export const getCustomerFeatureVisibility = cache(async () => {
  try {
    return await readVisibility();
  } catch (error) {
    console.error('Customer visibility lookup failed:', error);
    return readCustomerFeatureVisibility({});
  }
});

export async function isCustomerFeatureVisible(feature: CustomerFeature, db: Pick<Prisma.TransactionClient, 'setting'> = prisma) {
  const row = await db.setting.findUnique({
    where: { key: CUSTOMER_FEATURE_SETTING_KEYS[feature] },
    select: { value: true },
  });
  return row?.value === 'true';
}

export function invalidateCustomerFeatureVisibility() {
  revalidateTag(tag, { expire: 0 });
}
