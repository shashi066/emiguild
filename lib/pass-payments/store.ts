import { randomUUID } from 'node:crypto';
import type { PassPurchase, Prisma } from '@prisma/client';
import {
  assignGuildMembershipInTransaction,
  findGuildMembershipConflict,
  readGuildMembershipPlans,
} from '@/lib/guild-membership-server';
import { getNextIstMidnight } from '@/lib/armory-clock';
import { isGuildMembershipType } from '@/lib/guild-membership';
import { isHourPassType } from '@/lib/hour-pass';
import { requireCurrentUser, RewardError, rewardTransaction } from '@/lib/november';
import { applyRenewalPrices, lowestPayAsYouGoRates } from '@/lib/pass-offers';
import { loadPassPricing } from '@/lib/pass-pricing';
import { loadRenewablePasses, renewalDiscountEnabled, RENEWAL_DISCOUNT_ENABLED_KEY, renewalPrices } from '@/lib/pass-renewal';
import { prisma } from '@/lib/prisma';
import { PSVR2_PROFILE } from '@/lib/station-booking';

export const PASS_ONLINE_SALES_PAUSED = 'pass_online_sales_paused';

export async function passOnlineSalesPaused(db: Prisma.TransactionClient = prisma) {
  const setting = await db.setting.findUnique({ where: { key: PASS_ONLINE_SALES_PAUSED }, select: { value: true } });
  return setting?.value !== 'false';
}

export class PassPriceChangedError extends RewardError {
  constructor(public readonly amountPaise: number, public readonly validityDays: number) {
    super('PRICE_CHANGED', 'The price changed. Confirm the current price to continue.', 409);
  }
}

const reservationKey = (userId: string, mode: string) => `${mode}:${userId}`;

export function passPaymentEventKey(mode: string, eventId: string) {
  return `${mode}:${eventId}`;
}

export function getPassPurchase(userId: string, mode: string, purchaseId: string) {
  return prisma.passPurchase.findFirst({ where: { id: purchaseId, userId, mode } });
}

export function listPassPurchases(userId: string, mode: string) {
  return prisma.passPurchase.findMany({ where: { userId, mode }, orderBy: { createdAt: 'desc' }, take: 25 });
}

export function publicPassPurchase(row: PassPurchase) {
  return {
    id: row.id,
    passType: row.passType,
    label: row.label,
    amountPaise: row.amountPaise,
    currency: row.currency,
    totalHours: row.totalHours,
    validityDays: row.validityDays,
    status: row.status,
    passId: row.passId,
    refundedPaise: row.refundedPaise,
    fulfilledAt: row.fulfilledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * The price this customer pays now: today's deal or their renewal price, whichever is cheaper (one price cut).
 * Worked out here, inside the purchase transaction, so the page can never set its own price.
 */
async function pinTodaysDeal(now: Date) {
  const rates = lowestPayAsYouGoRates(await prisma.station.findMany({ where: { isActive: true, bookingProfile: { not: PSVR2_PROFILE } }, select: { hourlyRate: true, hasControllers: true } }));
  await loadPassPricing({ db: prisma, plans: await readGuildMembershipPlans(prisma), rates, now });
}

async function passOffer(tx: Prisma.TransactionClient, passType: string, userId: string, now: Date) {
  if (!isHourPassType(passType) && !isGuildMembershipType(passType)) {
    throw new RewardError('INVALID_PASS_TYPE', 'Unknown pass.');
  }
  // Walk-in rates decide the day's deal when this is the day's first pricing request.
  const rates = lowestPayAsYouGoRates(await tx.station.findMany({ where: { isActive: true, bookingProfile: { not: PSVR2_PROFILE } }, select: { hourlyRate: true, hasControllers: true } }));
  const { offers, settings } = await loadPassPricing({ db: tx, plans: await readGuildMembershipPlans(tx), rates, now });
  const renewals = renewalPrices(offers, renewalDiscountEnabled(settings[RENEWAL_DISCOUNT_ENABLED_KEY])
    ? await loadRenewablePasses(tx, userId, now) : [], now);
  const offer = applyRenewalPrices(offers, renewals, rates).find(candidate => candidate.passType === passType);
  if (!offer?.isActive) throw new RewardError('PASS_UNAVAILABLE', 'This membership is currently unavailable.', 409);
  return { offer, renewalOfPassId: offer.renewal ? renewals[offer.id]!.sourcePassId : null };
}

export async function reservePassPurchase({ userId, mode, passType, amountPaise }: {
  userId: string;
  mode: string;
  passType: string;
  amountPaise: number;
}) {
  const openKey = reservationKey(userId, mode);
  // One clock for the quote and its stored date, so a request at midnight cannot file yesterday's price under today.
  const now = new Date();
  // A checkout that never got a payment link and was priced on an earlier IST day is closed first, in its own
  // write, so it stays closed even when the new quote below is refused. Its old price can never be charged.
  const startOfTodayIst = new Date(getNextIstMidnight(now).getTime() - 24 * 60 * 60 * 1000);
  await prisma.passPurchase.updateMany({
    where: { openKey, status: 'CREATING', linkId: null, createdAt: { lt: startOfTodayIst } },
    data: { status: 'CANCELLED', openKey: null },
  });
  // Pins today's deal outside the purchase transaction. On Postgres a duplicate-key error would abort that
  // transaction; here a race just re-reads the winner's row. Failure is harmless: the quote below re-prices.
  await pinTodaysDeal(now).catch(() => {});
  return rewardTransaction(async tx => {
    await requireCurrentUser(userId, tx);
    const open = await tx.passPurchase.findUnique({ where: { openKey } });
    if (open) {
      if (open.passType !== passType) {
        throw new RewardError('CHECKOUT_OPEN', 'Finish or cancel your open pass purchase first.', 409);
      }
      if (open.amountPaise !== amountPaise) throw new PassPriceChangedError(open.amountPaise, open.validityDays);
      return open;
    }
    if (await passOnlineSalesPaused(tx)) {
      throw new RewardError('PASS_SALES_PAUSED', 'Online pass sales are currently paused.', 503);
    }

    const { offer, renewalOfPassId } = await passOffer(tx, passType, userId, now);
    const currentAmountPaise = offer.price * 100;
    if (amountPaise !== currentAmountPaise) throw new PassPriceChangedError(currentAmountPaise, offer.validityDays);
    if (isGuildMembershipType(passType) && await findGuildMembershipConflict(tx, userId, now)) {
      throw new RewardError('MEMBERSHIP_ACTIVE', 'You already have an active Guild Membership.', 409);
    }

    return tx.passPurchase.create({ data: {
      id: randomUUID(), userId, mode, openKey, passType, label: offer.name, createdAt: now,
      amountPaise: currentAmountPaise, totalHours: offer.hours ?? 0, validityDays: offer.validityDays,
      // Kept so the daily deal and renewals can be measured against everyday sales.
      dealPercent: offer.dealPercent, listPricePaise: offer.listPrice * 100, everydayPricePaise: offer.everydayPrice * 100,
      renewalOfPassId,
    } });
  });
}

/** A chargeback does not change the money yet, so the purchase is held for staff rather than revoked. */
export async function flagDisputedPassPurchase(input: { mode: string; paymentId: string; event: { id: string; kind: string } }) {
  return rewardTransaction(async tx => {
    const row = await tx.passPurchase.findFirst({ where: { mode: input.mode, paymentId: input.paymentId } });
    if (!row) return null; // The shared merchant account also receives EmiGuildWars disputes.
    const id = passPaymentEventKey(row.mode, input.event.id);
    if (await tx.passPaymentEvent.findUnique({ where: { id } })) return row;
    await tx.passPaymentEvent.create({ data: { id, purchaseId: row.id, kind: input.event.kind, paymentId: input.paymentId } });
    return tx.passPurchase.update({ where: { id: row.id }, data: { status: 'NEEDS_REVIEW', reviewReason: 'PAYMENT_DISPUTED' } });
  });
}

export async function settlePassPurchase(input: {
  purchaseId: string;
  mode: string;
  orderId: string;
  paymentId: string;
  amountPaise: number;
  currency: string;
  status: string;
  refundedPaise: number;
  /** When the customer paid; validity runs from here even if our confirmation arrives later. */
  paidAt?: Date;
  event?: { id: string; kind: string };
}) {
  const now = new Date();
  // "Validity begins at payment" (pass rules). Never a future time, whatever the provider sends.
  const validFrom = input.paidAt && input.paidAt.getTime() <= now.getTime() ? input.paidAt : now;
  return rewardTransaction(async tx => {
    const row = await tx.passPurchase.findUnique({ where: { id: input.purchaseId } });
    if (!row || row.mode !== input.mode) throw new RewardError('PURCHASE_NOT_FOUND', 'Pass purchase not found.', 404);
    if (
      row.amountPaise !== input.amountPaise || row.currency !== input.currency
      || (row.paymentId && row.paymentId !== input.paymentId) || (row.orderId && row.orderId !== input.orderId)
      || !Number.isSafeInteger(input.refundedPaise) || input.refundedPaise < 0 || input.refundedPaise > row.amountPaise
    ) throw new RewardError('PAYMENT_MISMATCH', 'Payment does not match this pass purchase.', 409);

    if (
      (!row.orderId || !row.paymentId) && await tx.passPurchase.findFirst({
        where: { id: { not: row.id }, OR: [{ orderId: input.orderId }, { paymentId: input.paymentId }] },
        select: { id: true },
      })
    ) throw new RewardError('PAYMENT_MISMATCH', 'Payment does not match this pass purchase.', 409);

    if (input.status !== 'captured' && input.refundedPaise === 0) return row;
    if (input.event) {
      const id = passPaymentEventKey(row.mode, input.event.id);
      const duplicate = await tx.passPaymentEvent.findUnique({ where: { id } });
      if (duplicate) return row;
      await tx.passPaymentEvent.create({ data: {
        id, purchaseId: row.id, kind: input.event.kind, paymentId: input.paymentId,
      } });
    }

    const refundedPaise = Math.max(row.refundedPaise, input.refundedPaise);
    const settled = { orderId: input.orderId, paymentId: input.paymentId, openKey: null };
    if (refundedPaise > 0) {
      if (row.refundedPaise === refundedPaise) return row;
      const fullyRefunded = refundedPaise === row.amountPaise;
      if (fullyRefunded && row.passId) {
        // The money is back with the customer, so the pass stops working; staff still review any hours used.
        await tx.userPass.updateMany({ where: { id: row.passId, status: 'ACTIVE' }, data: { status: 'REVOKED' } });
      }
      return tx.passPurchase.update({ where: { id: row.id }, data: {
        ...settled,
        refundedPaise,
        status: fullyRefunded ? 'REFUNDED' : 'NEEDS_REVIEW',
        reviewReason: fullyRefunded ? (row.passId ? 'REFUNDED_PASS_ISSUED' : null) : 'PARTIAL_REFUND',
      } });
    }
    if (row.status === 'FULFILLED' || row.status === 'NEEDS_REVIEW') return row;

    const needsReview = (reviewReason: string) => tx.passPurchase.update({
      where: { id: row.id }, data: { ...settled, status: 'NEEDS_REVIEW', reviewReason },
    });
    if (!await tx.user.findUnique({ where: { id: row.userId }, select: { id: true } })) {
      return needsReview('ACCOUNT_MISSING');
    }
    // Each old pass earns one renewal price. An expired renewal link paid late, after the customer renewed again,
    // is held for staff (refund or honour) instead of granting a second discounted pass.
    if (row.renewalOfPassId && await tx.passPurchase.findFirst({
      where: { id: { not: row.id }, renewalOfPassId: row.renewalOfPassId, status: 'FULFILLED' }, select: { id: true },
    })) {
      return needsReview('RENEWAL_ALREADY_USED');
    }

    const price = row.amountPaise / 100;
    const { passType, userId, validityDays, totalHours } = row;
    let passId: string;
    if (isGuildMembershipType(passType)) {
      const { pass } = await assignGuildMembershipInTransaction(tx, { userId, passType, price, validityDays, now: validFrom });
      if (!pass) return needsReview('MEMBERSHIP_ACTIVE');
      passId = pass.id;
    } else {
      if (!isHourPassType(passType)) return needsReview('PASS_UNAVAILABLE');
      const pass = await tx.userPass.create({ data: {
        userId, passType, totalHours, price, purchasedAt: validFrom,
        expiresAt: new Date(validFrom.getTime() + validityDays * 24 * 60 * 60 * 1000),
      } });
      passId = pass.id;
    }

    return tx.passPurchase.update({ where: { id: row.id }, data: {
      ...settled, status: 'FULFILLED', passId, fulfilledAt: now,
    } });
  });
}
