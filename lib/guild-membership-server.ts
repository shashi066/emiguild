import type { Prisma } from '@prisma/client';
import { armoryTransaction } from '@/lib/armory-transaction';
import { prisma } from '@/lib/prisma';
import {
  GUILD_PLAN_SETTING_KEY,
  GUILD_MEMBERSHIP_TYPES,
  GuildMembershipRecord,
  GuildMembershipPlan,
  GuildMembershipType,
  getGuildMembershipPlan,
  normalizeGuildMembershipPlans,
  selectPreferredGuildMembership,
} from '@/lib/guild-membership';

// Throws on failure, so a cache never stores the fallback plans as if they were real prices.
export async function readGuildMembershipPlans(db: Prisma.TransactionClient = prisma): Promise<GuildMembershipPlan[]> {
  const setting = await db.setting.findUnique({
    where: { key: GUILD_PLAN_SETTING_KEY },
    select: { value: true },
  });
  return normalizeGuildMembershipPlans(setting ? JSON.parse(setting.value) : null);
}

export async function loadGuildMembershipPlans(): Promise<GuildMembershipPlan[]> {
  try {
    return await readGuildMembershipPlans();
  } catch (error) {
    console.error('[guild-membership] Failed to load plan settings:', error);
    return normalizeGuildMembershipPlans(null);
  }
}

export async function updateGuildMembershipPlan(
  type: GuildMembershipType,
  updates: Pick<GuildMembershipPlan, 'price' | 'validityDays' | 'description' | 'isActive'>,
) {
  const plans = await loadGuildMembershipPlans();
  const updatedPlans = plans.map((plan) =>
    plan.type === type ? { ...plan, ...updates } : plan
  );
  const storedValue = Object.fromEntries(updatedPlans.map((plan) => [
    plan.type,
    {
      price: plan.price,
      validityDays: plan.validityDays,
      description: plan.description,
      isActive: plan.isActive,
    },
  ]));

  await prisma.setting.upsert({
    where: { key: GUILD_PLAN_SETTING_KEY },
    create: {
      key: GUILD_PLAN_SETTING_KEY,
      label: 'Guild Membership Plans',
      value: JSON.stringify(storedValue),
    },
    update: { value: JSON.stringify(storedValue) },
  });

  return getGuildMembershipPlan(updatedPlans, type);
}

export async function findActiveGuildMembership(
  userId: string,
  requestedType?: GuildMembershipType,
): Promise<GuildMembershipRecord | null> {
  const now = new Date();
  const memberships = await prisma.userPass.findMany({
    where: {
      userId,
      ...(requestedType
        ? { passType: requestedType }
        : { passType: { in: ['GUILD_HERO', 'GUILD_MASTER'] } }),
      status: 'ACTIVE',
      expiresAt: { gte: now },
    },
    select: {
      id: true,
      passType: true,
      status: true,
      purchasedAt: true,
      expiresAt: true,
    },
    orderBy: { expiresAt: 'desc' },
  });

  return requestedType
    ? memberships[0] ?? null
    : selectPreferredGuildMembership(memberships, now);
}

type GuildMembershipAssignment = {
  userId: string;
  passType: GuildMembershipType;
  price: number;
  validityDays: number;
  now?: Date;
};

const guildPassTypes = { in: [...GUILD_MEMBERSHIP_TYPES] };

export function findGuildMembershipConflict(db: Prisma.TransactionClient, userId: string, now: Date) {
  return db.userPass.findFirst({
    where: { userId, passType: guildPassTypes, status: 'ACTIVE', expiresAt: { gte: now } },
    select: { id: true },
  });
}

export async function assignGuildMembershipInTransaction(tx: Prisma.TransactionClient, {
  userId,
  passType,
  price,
  validityDays,
  now = new Date(),
}: GuildMembershipAssignment) {
  await tx.userPass.updateMany({
    where: { userId, passType: guildPassTypes, status: 'ACTIVE', expiresAt: { lt: now } },
    data: { status: 'EXPIRED' },
  });

  const existingMembership = await findGuildMembershipConflict(tx, userId, now);
  if (existingMembership) return { pass: null, existingMembership };

  const pass = await tx.userPass.create({
    data: {
      userId,
      passType,
      totalHours: 0,
      price,
      purchasedAt: now,
      expiresAt: new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000),
    },
  });
  return { pass, existingMembership: null };
}

export async function assignGuildMembership(input: GuildMembershipAssignment) {
  return armoryTransaction(tx => assignGuildMembershipInTransaction(tx, input));
}
