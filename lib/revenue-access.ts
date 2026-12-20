import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Session } from 'next-auth';
import type { RevenueAccess } from '@prisma/client';
import { prisma } from './prisma';
import { revenueSessionKey, revokeRevenueAccess } from './revenue-revoke';
import { rewardTransaction } from './november';
import { getRevenueRecipient, sendRevenueOtp } from './revenue-mail';

const minute = 60_000;
const windowMs = 15 * minute;
const idleMs = 3 * minute;
const locked = { unlocked: false } as const;
type AccessStatus = (typeof locked & { maskedEmail?: string; codeExpiresAt?: number }) | { unlocked: true; expiresAt: number; idleExpiresAt: number };
type ResponseData = { status: number; body: AccessStatus & { maskedEmail?: string; error?: string } };
export type RevenueAction = 'request' | 'verify' | 'lock' | 'activity' | 'status';

function failure(status: number, error: string): ResponseData {
  return { status, body: { ...locked, error } };
}

function digest(...parts: string[]) {
  return createHmac('sha256', process.env.AUTH_SECRET!).update(JSON.stringify(['revenue-v1', ...parts])).digest('hex');
}

async function identity(session: Session | null) {
  const user = session?.user;
  if (user?.role !== 'ADMIN' || !user.id || !user.revenueSessionId || !process.env.AUTH_SECRET) return null;
  const recipient = getRevenueRecipient();
  if (!recipient) return null;
  return {
    userId: user.id, sessionKey: await revenueSessionKey(user.id, user.revenueSessionId),
    recipientKey: digest('recipient', user.id, recipient.toLowerCase()),
    maskedEmail: recipient.slice(0, 1) + '***@' + recipient.split('@')[1],
  };
}

function statusOf(row: Pick<RevenueAccess, 'expiresAt' | 'idleExpiresAt'> | null, now: number): AccessStatus {
  if (!row?.expiresAt || !row.idleExpiresAt) return locked;
  const expiresAt = row.expiresAt.getTime();
  const idleExpiresAt = row.idleExpiresAt.getTime();
  return expiresAt > now && idleExpiresAt > now ? { unlocked: true, expiresAt, idleExpiresAt } : locked;
}

export async function getRevenueAccessStatus(session: Session | null): Promise<AccessStatus> {
  try {
    const who = await identity(session);
    if (!who) return locked;
    const { sessionKey, userId, recipientKey } = who;
    const row = await prisma.revenueAccess.findFirst({
      where: { sessionKey, userId, recipientKey, user: { role: 'ADMIN' } },
      select: { expiresAt: true, idleExpiresAt: true, codeExpiresAt: true },
    });
    const now = Date.now();
    if (row?.codeExpiresAt && row.codeExpiresAt.getTime() > now) {
      return { ...locked, maskedEmail: who.maskedEmail, codeExpiresAt: row.codeExpiresAt.getTime() };
    }
    return statusOf(row, now);
  } catch {
    return locked;
  }
}

export async function hasRevenueAccess(session: Session | null): Promise<boolean> {
  return (await getRevenueAccessStatus(session)).unlocked;
}

export async function revenueAccessAction(session: Session | null, action: RevenueAction, code?: string, idleForMs = 0): Promise<ResponseData> {
  if (session?.user?.role !== 'ADMIN' || !session.user.id) return failure(403, 'Forbidden.');
  if (!session.user.revenueSessionId) return failure(403, 'Sign in again to access revenue.');
  if (action === 'lock') {
    await revokeRevenueAccess(session.user.id, session.user.revenueSessionId);
    return { status: 200, body: locked };
  }
  if (action === 'status') return { status: 200, body: await getRevenueAccessStatus(session) };
  const who = await identity(session);
  if (!who) return failure(503, 'Revenue email is unavailable.');
  const { userId, sessionKey, recipientKey, maskedEmail } = who;
  const otp = action === 'request' ? String(randomInt(1_000_000)).padStart(6, '0') : null;
  const result = await rewardTransaction(async (tx): Promise<ResponseData> => {
    const admin = await tx.user.findFirst({ where: { id: userId, role: 'ADMIN' }, select: { id: true } });
    if (!admin) return failure(403, 'Forbidden.');
    const where = { sessionKey, userId, recipientKey };
    const row = await tx.revenueAccess.findFirst({ where });
    const now = Date.now();
    const state = statusOf(row, now);
    if (action === 'activity') {
      if (!state.unlocked) return { status: 200, body: locked };
      const idleExpiresAt = Math.max(state.idleExpiresAt, Math.min(now + idleMs - idleForMs, state.expiresAt));
      await tx.revenueAccess.update({ where: { sessionKey }, data: { idleExpiresAt: new Date(idleExpiresAt) } });
      return { status: 200, body: { ...state, idleExpiresAt } };
    }
    if (state.unlocked) return action === 'verify'
      ? failure(409, 'This code has already been used.')
      : { status: 200, body: state };

    // All logins for this admin and mailbox share one rolling send budget and lockout.
    const key = recipientKey;
    const throttle = await tx.revenueThrottle.findUnique({ where: { key } });
    if (throttle?.lockedUntil && throttle.lockedUntil.getTime() > now) {
      return failure(429, 'Too many incorrect codes. Try again after the 15-minute lockout.');
    }
    if (otp) {
      const times = (JSON.parse(throttle?.sentAt ?? '[]') as number[]).filter(time => time > now - windowMs);
      if (times.some(time => time > now - minute)) return failure(429, 'Wait one minute before requesting another code.');
      if (times.length >= 5) return failure(429, 'Code request limit reached. Try again later.');
      const sentAt = JSON.stringify([...times, now]);
      await tx.revenueThrottle.upsert({ where: { key }, create: { key, sentAt }, update: { sentAt } });
      const cutoff = new Date(now);
      await tx.revenueAccess.deleteMany({ where: {
        userId, sessionKey: { not: sessionKey },
        OR: [{ codeExpiresAt: { lte: cutoff } }, { expiresAt: { lte: cutoff } }, { idleExpiresAt: { lte: cutoff } }],
      } });
      const challenge = {
        userId, recipientKey, codeDigest: digest('otp', sessionKey, recipientKey, otp),
        codeExpiresAt: new Date(now + 5 * minute), expiresAt: null, idleExpiresAt: null,
      };
      await tx.revenueAccess.upsert({ where: { sessionKey }, create: { sessionKey, ...challenge }, update: challenge });
      return { status: 200, body: { ...locked, maskedEmail, codeExpiresAt: challenge.codeExpiresAt.getTime() } };
    }

    if (!row?.codeDigest || !row.codeExpiresAt || row.codeExpiresAt.getTime() <= now || !throttle) {
      return failure(400, 'Request a new code.');
    }
    const expected = Buffer.from(row.codeDigest, 'hex');
    const supplied = Buffer.from(digest('otp', sessionKey, recipientKey, code ?? ''), 'hex');
    if (!timingSafeEqual(expected, supplied)) {
      const failures = throttle.failures + 1;
      const blocked = failures >= 5;
      await tx.revenueThrottle.update({ where: { key }, data: blocked
        ? { failures: 0, lockedUntil: new Date(now + windowMs) } : { failures } });
      // Return instead of throwing so the failed attempt commits.
      return blocked ? failure(429, 'Too many incorrect codes. Try again in 15 minutes.') : failure(400, 'Incorrect code.');
    }
    await tx.revenueThrottle.update({ where: { key }, data: { failures: 0, lockedUntil: null } });
    const updated = await tx.revenueAccess.update({ where: { sessionKey }, data: {
      codeDigest: null, codeExpiresAt: null, expiresAt: new Date(now + 10 * minute), idleExpiresAt: new Date(now + idleMs),
    } });
    return { status: 200, body: statusOf(updated, now) };
  });
  // Send only after commit so transaction retries never duplicate emails.
  if (otp && result.body.maskedEmail) {
    try {
      await sendRevenueOtp(otp);
    } catch {
      await prisma.revenueAccess.deleteMany({ where: { sessionKey, codeDigest: digest('otp', sessionKey, recipientKey, otp) } });
      return failure(503, 'Could not send the code. Try again in a minute.');
    }
  }
  return result;
}
