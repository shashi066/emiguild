import type { Prisma } from '@prisma/client';
import { getNextIstMidnight } from './armory-clock';
import type { PlayTimeCreditReceipt } from './play-time-types';

const CREDIT_SELECT = { id: true, minutes: true, expiresAt: true } as const;
type Source = 'TOWER' | 'GUESS_36';
type Credit = Prisma.PlayTimeCreditGetPayload<{ select: typeof CREDIT_SELECT }>;

export function playTimeExpiry(earnedAt: Date) {
  return getNextIstMidnight(getNextIstMidnight(earnedAt));
}

function creditReceipt(credit: Credit): PlayTimeCreditReceipt {
  return { id: credit.id, minutes: credit.minutes, expiresAt: credit.expiresAt.toISOString() };
}

export async function findPlayTimeCredit(db: Prisma.TransactionClient, source: Source, sourceRefId: string) {
  const credit = await db.playTimeCredit.findUnique({
    where: { source_sourceRefId: { source, sourceRefId } },
    select: CREDIT_SELECT,
  });
  return credit ? creditReceipt(credit) : null;
}

export async function awardPlayTime(db: Prisma.TransactionClient, award: {
  userId: string;
  source: Source;
  sourceRefId: string;
  minutes: number;
  earnedAt: Date;
}) {
  if (!Number.isSafeInteger(award.minutes) || award.minutes <= 0) throw new Error('Invalid Extra Play Time award');
  const credit = await db.playTimeCredit.create({
    data: { ...award, remaining: award.minutes, expiresAt: playTimeExpiry(award.earnedAt) },
    select: CREDIT_SELECT,
  });
  return creditReceipt(credit);
}
