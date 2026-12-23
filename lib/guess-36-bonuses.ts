import { randomUUID } from 'node:crypto';
import { prisma } from './prisma';
import { addIstDateDays, getIstDateKey, getNextIstMidnight, isValidIstDateKey } from './guess-36-clock';
import { fingerprint, receipt, requireCurrentUser, RewardError, rewardTransaction, type RewardTx } from './november';
import { mineTicketExpiry } from './guess-36-mines-rules';

export const GUESS_REVIEW_OPERATION = 'GUESS36_REVIEW';
const reviewKey = (date: string) => `guess_review_${date}`;
export type ExpeditionEligibility = {
  tokenCount: number;
  nextTokenExpiresAt: string | null;
  review: { claimed: boolean; date: string; nextResetAt: string; serverNow: string };
};

async function reviewTokens(userId: string, now: Date, db: RewardTx) {
  const date = getIstDateKey(now);
  const grants = await db.rewardReceipt.findMany({
    where: { actorId: userId, operation: GUESS_REVIEW_OPERATION,
      requestId: { in: [reviewKey(addIstDateDays(date, -1)), reviewKey(date)] } },
    select: { id: true, requestId: true, response: true, createdAt: true, guessEntry: { select: { id: true } } },
  });
  return {
    claimed: grants.some(row => row.requestId === reviewKey(date)),
    available: grants.filter(row => !row.guessEntry).map(row => ({
      id: row.id, earnedAt: row.createdAt, expiresAt: new Date((JSON.parse(row.response) as { expiresAt: string }).expiresAt),
      source: 'REVIEW' as const,
    })).filter(row => row.expiresAt > now),
  };
}

function usableTokens(userId: string, now: Date) {
  return { userId, usedAt: null, expiresAt: { gt: now } };
}

export async function nextMineToken(userId: string, now: Date, db: RewardTx) {
  const [ledger, review] = await Promise.all([
    db.guess36Token.findFirst({ where: usableTokens(userId, now),
      orderBy: [{ expiresAt: 'asc' }, { earnedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, earnedAt: true, expiresAt: true } }),
    reviewTokens(userId, now, db),
  ]);
  const candidates = ledger ? [...review.available, { ...ledger, source: 'LEDGER' as const }] : review.available;
  return candidates.sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime()
    || a.earnedAt.getTime() - b.earnedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
}

export async function getMineEligibility(userId: string | null, now = new Date(), db: RewardTx = prisma): Promise<ExpeditionEligibility> {
  const review = { claimed: false, date: getIstDateKey(now), nextResetAt: getNextIstMidnight(now).toISOString(), serverNow: now.toISOString() };
  if (!userId) return { tokenCount: 0, nextTokenExpiresAt: null, review };
  const [ledger, rewards] = await Promise.all([
    db.guess36Token.aggregate({ where: usableTokens(userId, now), _count: true, _min: { expiresAt: true } }),
    reviewTokens(userId, now, db),
  ]);
  const earliest = Math.min(ledger._min.expiresAt?.getTime() ?? Infinity, ...rewards.available.map(token => token.expiresAt.getTime()));
  return {
    tokenCount: ledger._count + rewards.available.length,
    nextTokenExpiresAt: Number.isFinite(earliest) ? new Date(earliest).toISOString() : null,
    review: { ...review, claimed: rewards.claimed },
  };
}

export async function grantGuessReviewBonus(userId: string, date: string, now = new Date()) {
  if (!isValidIstDateKey(date)) throw new RewardError('INVALID_DATE', 'Invalid daily token date.');
  return rewardTransaction(async tx => {
    await requireCurrentUser(userId, tx);
    const key = reviewKey(date);
    const replay = await receipt<{ id: string; expiresAt: string }>(tx, userId, GUESS_REVIEW_OPERATION, key, { date });
    if (replay) return { ...replay, created: false };
    if (date !== getIstDateKey(now)) throw new RewardError('STALE_DATE', 'A new day started. Refresh before claiming.', 409);
    if ((await tx.setting.findUnique({ where: { key: 'guess_36_mines_enabled' } }))?.value !== 'true') throw new RewardError('PAUSED', 'New runs are paused.', 403);
    const result = { id: randomUUID(), expiresAt: mineTicketExpiry(now).toISOString() };
    await tx.rewardReceipt.create({ data: { id: result.id, actorId: userId, operation: GUESS_REVIEW_OPERATION, requestId: key, fingerprint: fingerprint({ date }), response: JSON.stringify(result), createdAt: now } });
    return { ...result, created: true };
  });
}
