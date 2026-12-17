import { getNextIstMidnight } from './armory-clock';
import { fingerprint, receipt, requireCurrentUser, RewardError, rewardTransaction, saveReceipt, type RewardTx } from './november';
import { prisma } from './prisma';

const GRANT = 'FORGE_TOKEN_GRANT';
const SPEND = 'FORGE_TOKEN_SPEND';
const MANUAL = 'FORGE_ADMIN_GRANT';
const PROMO = 'FORGE_PROMOTION';
const DAY = 86_400_000;
type Source = 'CHECK_IN' | 'ADMIN' | 'PROMOTION';
type Reader = Pick<RewardTx, 'rewardReceipt'>;

function expiry(now: Date) {
  return new Date(getNextIstMidnight(now).getTime() + DAY).toISOString();
}

function grant(actorId: string, source: Source, ref: string, now: Date, adminId?: string) {
  const requestId = source + ':' + fingerprint(ref);
  const response = JSON.stringify({ source, expiresAt: expiry(now), adminId });
  return { actorId, operation: GRANT, requestId, fingerprint: fingerprint({ source, ref }), response, createdAt: now };
}

// One immutable spend per grant. The receipt's unique key arbitrates concurrent draws.
async function available(db: Reader, actorId: string, now: Date) {
  const rows = await db.rewardReceipt.findMany({
    where: { actorId, createdAt: { gte: new Date(getNextIstMidnight(now).getTime() - 2 * DAY) },
      // A retried transaction must see a concurrent spend even if its timestamp is later.
      OR: [{ operation: GRANT, createdAt: { lte: now } }, { operation: SPEND }] },
    select: { id: true, operation: true, requestId: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const spent = new Set(rows.filter(row => row.operation === SPEND).map(row => row.requestId));
  return rows.filter(row => row.operation === GRANT && !spent.has(row.id));
}

export async function readForgeTokens(db: Reader, userId: string, now: Date) {
  const rows = await available(db, userId, now);
  return { tokenCount: rows.length, nextTokenExpiresAt: rows.length ? expiry(rows[0].createdAt) : null };
}

export async function spendForgeToken(tx: RewardTx, userId: string, now: Date, roundId: string) {
  const [token, ...remaining] = await available(tx, userId, now);
  if (!token) throw new Error('NO_FORGE_TOKEN');
  await tx.rewardReceipt.create({ data: {
    actorId: userId, operation: SPEND, requestId: token.id, fingerprint: fingerprint({ roundId }),
    response: JSON.stringify({ roundId }), createdAt: now,
  } });
  return { tokenCount: remaining.length, nextTokenExpiresAt: remaining.length ? expiry(remaining[0].createdAt) : null };
}

export async function grantForgeCheckInToken(tx: RewardTx, userId: string, bookingId: string, checkedInAt: Date) {
  const data = grant(userId, 'CHECK_IN', bookingId, checkedInAt);
  const { actorId, operation, requestId } = data;
  const existing = await tx.rewardReceipt.findUnique({ where: { actorId_operation_requestId: { actorId, operation, requestId } }, select: { id: true } });
  if (existing) return false;
  await tx.rewardReceipt.create({ data });
  return true;
}

export async function getForgeTokenHistory(actorId: string) {
  const [balance, rows] = await Promise.all([
    readForgeTokens(prisma, actorId, new Date()),
    prisma.rewardReceipt.findMany({
      where: { actorId, operation: { in: [GRANT, SPEND] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
      select: { operation: true, response: true, createdAt: true },
    }),
  ]);
  return { ...balance, history: rows.map(row => {
    const spent = row.operation === SPEND;
    return { source: spent ? 'SPEND' : JSON.parse(row.response).source as Source,
      quantity: spent ? -1 : 1, createdAt: row.createdAt.toISOString(), expiresAt: spent ? null : expiry(row.createdAt) };
  }) };
}

export async function grantManualForgeTokens(userId: string, requestId: string, quantity: number, adminId: string, now = new Date()) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new RewardError('INVALID_QUANTITY', 'Choose 1 to 10 tokens.');
  const input = { userId, quantity };
  return rewardTransaction(async tx => {
    await requireCurrentUser(adminId, tx, true);
    const previous = await receipt<{ quantity: number; expiresAt: string }>(tx, adminId, MANUAL, requestId, input);
    if (previous) return { ...previous, created: false };
    const recipient = await tx.user.findFirst({ where: { id: userId, role: { in: ['USER', 'ADMIN'] } }, select: { id: true } });
    if (!recipient) throw new RewardError('USER_NOT_FOUND', 'Choose a player or admin account.', 404);
    await tx.rewardReceipt.createMany({ data: Array.from({ length: quantity }, (_, i) =>
      grant(userId, 'ADMIN', JSON.stringify([adminId, requestId, i]), now, adminId)) });
    const result = { quantity, expiresAt: expiry(now) };
    await saveReceipt(tx, adminId, MANUAL, requestId, input, result);
    return { ...result, created: true };
  });
}

export async function getForgePromotionPreview(now = new Date()) {
  const [setting, recipientCount] = await Promise.all([
    prisma.setting.findUnique({ where: { key: 'armory_enabled' }, select: { value: true } }),
    prisma.user.count({ where: { role: 'USER' } }),
  ]);
  return { enabled: setting?.value !== 'false', recipientCount, expiresAt: expiry(now) };
}

export async function grantPromotionalForgeTokens(requestId: string, adminId: string, now = new Date()) {
  return rewardTransaction(async tx => {
    await requireCurrentUser(adminId, tx, true);
    const previous = await receipt<{ recipientCount: number; expiresAt: string }>(tx, adminId, PROMO, requestId, {});
    if (previous) return { ...previous, created: false };
    if ((await tx.setting.findUnique({ where: { key: 'armory_enabled' } }))?.value === 'false')
      throw new RewardError('PAUSED', 'Enable Forge before granting promotional tokens.', 403);
    const users = await tx.user.findMany({ where: { role: 'USER' }, select: { id: true } });
    if (!users.length) throw new RewardError('NO_RECIPIENTS', 'No eligible players.', 409);
    const ref = JSON.stringify([adminId, requestId]);
    const template = grant('', 'PROMOTION', ref, now, adminId);
    const { count: recipientCount } = await tx.rewardReceipt.createMany({ data: users.map(({ id }) => ({ ...template, actorId: id })) });
    const result = { recipientCount, expiresAt: expiry(now) };
    await saveReceipt(tx, adminId, PROMO, requestId, {}, result);
    return { ...result, created: true };
  });
}
