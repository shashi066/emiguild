import type { Prisma } from '@prisma/client';
import { settleExpiredMineRuns } from './guess-36-mines';
import { RewardError, requireCurrentUser, rewardTransaction } from './november';
import { prisma } from './prisma';
import { soloGamingAmountDue, type CounterPlayTime, type PlayTimeBalance } from './play-time-types';

export { awardPlayTime, findPlayTimeCredit, playTimeExpiry } from './play-time-credits';

const REDEMPTION_SELECT = { userId: true, minutes: true, originalGamingCharge: true, soloDiscount: true } as const;
type CounterBooking = Awaited<ReturnType<typeof counterBooking>>;
type CounterRedemption = Prisma.PlayTimeRedemptionGetPayload<{ select: typeof REDEMPTION_SELECT }>;

async function readPlayTimeBalance(userId: string, now: Date, db: Prisma.TransactionClient): Promise<PlayTimeBalance> {
  const rows = await db.playTimeCredit.groupBy({
    by: ['expiresAt'],
    where: { userId, expiresAt: { gt: now }, remaining: { gt: 0 } },
    _sum: { remaining: true },
    orderBy: { expiresAt: 'asc' },
  });
  const buckets = rows.map(row => ({ minutes: row._sum.remaining ?? 0, expiresAt: row.expiresAt.toISOString() }));
  return { minutes: buckets.reduce((sum, row) => sum + row.minutes, 0), buckets };
}

export async function getPlayTimeBalance(userId: string, now = new Date()): Promise<PlayTimeBalance> {
  await settleExpiredMineRuns(userId, now);
  return readPlayTimeBalance(userId, now, prisma);
}

async function counterBooking(id: string, db: Prisma.TransactionClient) {
  const booking = await db.booking.findUnique({
    where: { id },
    select: {
      userId: true, duration: true, status: true, totalPrice: true, extraControllers: true, controllerCharge: true, discount: true,
      appliedBenefitType: true, userPassId: true, happyDiscount: true, paymentStatus: true,
      razorpayOrderId: true, razorpayPaymentId: true,
      station: { select: { bookingProfile: true, hasControllers: true } },
    },
  });
  if (!booking?.userId) throw new RewardError('PLAY_TIME_BOOKING', 'Choose a session with a linked customer.', 409);
  return { ...booking, userId: booking.userId };
}

function eligibleCounterMinutes(booking: CounterBooking) {
  return booking.status === 'CHECKED_IN' && booking.paymentStatus === 'UNPAID'
    && !booking.razorpayOrderId && !booking.razorpayPaymentId && booking.totalPrice > 0
    && booking.station.bookingProfile === 'STANDARD' && booking.station.hasControllers && booking.extraControllers === 0 && booking.controllerCharge === 0
    && !booking.userPassId && !booking.appliedBenefitType && !booking.discount && !booking.happyDiscount
    ? Math.floor(booking.duration * 60)
    : 0;
}

async function counterPlayTimeState(booking: CounterBooking, redemption: CounterRedemption | null, now: Date, tx: Prisma.TransactionClient): Promise<CounterPlayTime> {
  const balance = await readPlayTimeBalance(booking.userId, now, tx);
  return {
    ...balance,
    maxMinutes: redemption ? 0 : Math.min(balance.minutes, eligibleCounterMinutes(booking)),
    usedMinutes: redemption?.minutes ?? 0,
    sessionMinutes: Math.floor(booking.duration * 60),
    originalGamingCharge: redemption ? redemption.originalGamingCharge : booking.totalPrice,
    soloDiscount: redemption ? redemption.soloDiscount : 0,
    gamingAmountDue: booking.totalPrice,
  };
}

export async function getCounterPlayTime(bookingId: string, now = new Date()): Promise<CounterPlayTime> {
  return rewardTransaction(async tx => {
    const booking = await counterBooking(bookingId, tx);
    await settleExpiredMineRuns(booking.userId, now, tx);
    const redemption = await tx.playTimeRedemption.findUnique({ where: { bookingId }, select: REDEMPTION_SELECT });
    return counterPlayTimeState(booking, redemption, now, tx);
  });
}

export async function redeemCounterPlayTime(actorId: string, bookingId: string, minutes: number, clock = () => new Date()): Promise<CounterPlayTime> {
  return rewardTransaction(async tx => {
    await requireCurrentUser(actorId, tx, true);
    const booking = await counterBooking(bookingId, tx);
    const existing = await tx.playTimeRedemption.findUnique({ where: { bookingId }, select: REDEMPTION_SELECT });
    const now = clock();
    if (existing) {
      if (existing.minutes !== minutes || existing.userId !== booking.userId) throw new RewardError('PLAY_TIME_USED', 'Play time was already applied to this session.', 409);
      await settleExpiredMineRuns(booking.userId, now, tx);
      return counterPlayTimeState(booking, existing, now, tx);
    }
    const eligibleMinutes = eligibleCounterMinutes(booking);
    if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > eligibleMinutes) {
      throw new RewardError('PLAY_TIME_INELIGIBLE', 'Choose a valid amount for a checked-in, unpaid solo PS5 session.', 409);
    }
    const gamingAmountDue = soloGamingAmountDue(booking.totalPrice, eligibleMinutes, minutes);
    const soloDiscount = booking.totalPrice - gamingAmountDue;
    if (soloDiscount <= 0) throw new RewardError('PLAY_TIME_NO_DISCOUNT', 'Choose enough minutes to reduce the gaming charge.', 409);
    await settleExpiredMineRuns(booking.userId, now, tx);
    const credits = await tx.playTimeCredit.findMany({
      where: { userId: booking.userId, expiresAt: { gt: now }, remaining: { gt: 0 } },
      orderBy: [{ expiresAt: 'asc' }, { earnedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, remaining: true },
    });
    if (credits.reduce((sum, credit) => sum + credit.remaining, 0) < minutes) {
      throw new RewardError('PLAY_TIME_BALANCE', 'The customer does not have enough Extra Play Time available.', 409);
    }
    let unallocated = minutes;
    const allocations: { creditId: string; minutes: number }[] = [];
    for (const credit of credits) {
      if (unallocated === 0) break;
      const amount = Math.min(unallocated, credit.remaining);
      await tx.playTimeCredit.update({ where: { id: credit.id }, data: { remaining: { decrement: amount } } });
      allocations.push({ creditId: credit.id, minutes: amount });
      unallocated -= amount;
    }
    const redemption = await tx.playTimeRedemption.create({
      data: {
        bookingId, userId: booking.userId, actorId, minutes, originalGamingCharge: booking.totalPrice,
        soloDiscount, allocations: JSON.stringify(allocations), createdAt: now,
      },
      select: REDEMPTION_SELECT,
    });
    await tx.booking.update({ where: { id: bookingId }, data: { totalPrice: gamingAmountDue } });
    return counterPlayTimeState({ ...booking, totalPrice: gamingAmountDue }, redemption, now, tx);
  });
}
