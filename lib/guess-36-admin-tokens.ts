import { mineTicketExpiry } from './guess-36-mines-rules';
import { MINES_ENABLED_KEY } from './guess-36-mines';
import { receipt, requireCurrentUser, RewardError, rewardTransaction, saveReceipt } from './november';
import { prisma } from './prisma';
import { caseInsensitiveContains } from './prisma-search';

const MANUAL_OPERATION = 'GUESS36_ADMIN_GRANT';
const PROMOTION_OPERATION = 'GUESS36_PROMOTION';

export type Guess36TokenRecipient = { id: string; name: string; email: string; role: string };
export type Guess36PromotionPreview = { enabled: boolean; recipientCount: number; expiresAt: string };

export async function searchGuess36TokenRecipients(query: string): Promise<Guess36TokenRecipient[]> {
  const search = query.trim().slice(0, 80);
  if (search.length < 2) return [];
  const contains = caseInsensitiveContains(search);
  return prisma.user.findMany({
    where: { role: { in: ['USER', 'ADMIN'] }, OR: [{ name: contains }, { email: contains }] },
    select: { id: true, name: true, email: true, role: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: 10,
  });
}

export async function grantManualGuess36Tokens(userId: string, requestId: string, quantity: number, adminId: string, now = new Date()) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    throw new RewardError('INVALID_QUANTITY', 'Choose between 1 and 10 tokens.');
  }
  const input = { userId, quantity };
  return rewardTransaction(async tx => {
    await requireCurrentUser(adminId, tx, true);
    const previous = await receipt<{ quantity: number; expiresAt: string }>(tx, adminId, MANUAL_OPERATION, requestId, input);
    if (previous) return { ...previous, created: false };

    const recipient = await tx.user.findFirst({ where: { id: userId, role: { in: ['USER', 'ADMIN'] } }, select: { id: true } });
    if (!recipient) throw new RewardError('USER_NOT_FOUND', 'Choose a player or admin account.', 404);

    const expiresAt = mineTicketExpiry(now);
    await tx.guess36Token.createMany({
      data: Array.from({ length: quantity }, (_, index) => ({
        userId, source: 'ADMIN', sourceRefId: `ADMIN:${adminId}:${requestId}:${index + 1}`,
        grantedById: adminId, earnedAt: now, expiresAt,
      })),
    });
    const result = { quantity, expiresAt: expiresAt.toISOString() };
    await saveReceipt(tx, adminId, MANUAL_OPERATION, requestId, input, result);
    return { ...result, created: true };
  });
}

export async function getGuess36PromotionPreview(now = new Date()): Promise<Guess36PromotionPreview> {
  const [setting, recipientCount] = await Promise.all([
    prisma.setting.findUnique({ where: { key: MINES_ENABLED_KEY }, select: { value: true } }),
    prisma.user.count({ where: { role: 'USER' } }),
  ]);
  return { enabled: setting?.value === 'true', recipientCount, expiresAt: mineTicketExpiry(now).toISOString() };
}

export async function grantPromotionalGuess36Tokens(requestId: string, adminId: string, now = new Date()) {
  const input = {};
  return rewardTransaction(async tx => {
    await requireCurrentUser(adminId, tx, true);
    const previous = await receipt<{ recipientCount: number; expiresAt: string }>(tx, adminId, PROMOTION_OPERATION, requestId, input);
    if (previous) return { ...previous, created: false };

    const setting = await tx.setting.findUnique({ where: { key: MINES_ENABLED_KEY }, select: { value: true } });
    if (setting?.value !== 'true') throw new RewardError('PAUSED', 'Enable Guess 36 before granting promotional tokens.', 403);
    const players = await tx.user.findMany({ where: { role: 'USER' }, select: { id: true } });
    if (players.length === 0) throw new RewardError('NO_RECIPIENTS', 'No player accounts are available for this promotion.', 409);

    const expiresAt = mineTicketExpiry(now);
    const { count: recipientCount } = await tx.guess36Token.createMany({
      data: players.map(({ id }) => ({
        userId: id, source: 'PROMOTION', sourceRefId: `PROMOTION:${adminId}:${requestId}:${id}`,
        grantedById: adminId, earnedAt: now, expiresAt,
      })),
    });
    const result = { recipientCount, expiresAt: expiresAt.toISOString() };
    await saveReceipt(tx, adminId, PROMOTION_OPERATION, requestId, input, result);
    return { ...result, created: true };
  });
}
