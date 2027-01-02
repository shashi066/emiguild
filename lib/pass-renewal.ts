import type { Prisma } from '@prisma/client';
import { HOUR_PASS_TYPES, isHourPassType } from './hour-pass';
import { hourPassKind } from './pass-catalog';
import type { PassOffer, PassOfferId } from './pass-offers';

/**
 * Founder decision, 2 Dec 2026: 10% off the everyday price for buying the same or a bigger hour pass while the
 * old one is ending. One price cut per purchase: the customer gets the renewal price or the day's deal, whichever
 * is cheaper, never below the floor.
 */
export const RENEWAL_DISCOUNT_ENABLED_KEY = 'pass_renewal_discount_enabled';
export function renewalDiscountEnabled(value?: string) {
  return value !== 'false';
}

export const RENEWAL_DISCOUNT_PERCENT = 10;
export const RENEWAL_WINDOW_DAYS = 7;
export const RENEWAL_LOW_HOURS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export type RenewablePass = { id: string; passType: string; totalHours: number; usedHours: number; expiresAt: Date };
export type RenewalPrices = Partial<Record<PassOfferId, { price: number; sourcePassId: string }>>;

/** Ends within the next 7 days, ended in the last 7, or has 3 hours or fewer left while still valid. */
export function inRenewalWindow(pass: Pick<RenewablePass, 'totalHours' | 'usedHours' | 'expiresAt'>, now: Date) {
  const untilEnd = pass.expiresAt.getTime() - now.getTime();
  return Math.abs(untilEnd) <= RENEWAL_WINDOW_DAYS * DAY_MS
    || (untilEnd > 0 && pass.totalHours - pass.usedHours <= RENEWAL_LOW_HOURS);
}

export function renewalPrice(offer: Pick<PassOffer, 'everydayPrice' | 'floorPrice'>) {
  return Math.max(offer.floorPrice, Math.floor(offer.everydayPrice * (100 - RENEWAL_DISCOUNT_PERCENT) / 100));
}

/** The renewal price for each hour pass the customer can renew into: same station type, same or more hours. */
export function renewalPrices(offers: PassOffer[], passes: RenewablePass[], now: Date): RenewalPrices {
  const open = passes.filter(pass => isHourPassType(pass.passType) && inRenewalWindow(pass, now))
    // The pass ending soonest is the one being renewed.
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
  const prices: RenewalPrices = {};
  for (const offer of offers) {
    if (offer.hours === null || !offer.isActive) continue;
    const source = open.find(pass => hourPassKind(pass.passType as (typeof HOUR_PASS_TYPES)[number]) === offer.kind && pass.totalHours <= offer.hours!);
    if (source) prices[offer.id] = { price: renewalPrice(offer), sourcePassId: source.id };
  }
  return prices;
}

/** A purchase in these states has used, or is using, its old pass for a renewal price. */
const CLAIMING_STATUSES = ['CREATING', 'ORDER_REQUESTED', 'PENDING', 'FULFILLED', 'NEEDS_REVIEW'];

/**
 * The customer's paid hour passes that can still earn a renewal price: not revoked, not refunded, and not
 * already used for another renewal. Free or staff-granted passes (price 0) do not count.
 */
export async function loadRenewablePasses(db: Prisma.TransactionClient, userId: string, now: Date): Promise<RenewablePass[]> {
  const passes = await db.userPass.findMany({
    where: {
      userId,
      passType: { in: [...HOUR_PASS_TYPES] },
      status: { not: 'REVOKED' },
      price: { gt: 0 },
      expiresAt: { gte: new Date(now.getTime() - RENEWAL_WINDOW_DAYS * DAY_MS) },
    },
    select: { id: true, passType: true, totalHours: true, usedHours: true, expiresAt: true },
  });
  if (!passes.length) return [];
  const ids = passes.map(pass => pass.id);
  const claimed = await db.passPurchase.findMany({
    where: { renewalOfPassId: { in: ids }, status: { in: CLAIMING_STATUSES } }, select: { renewalOfPassId: true },
  });
  const refunded = await db.passPurchase.findMany({ where: { passId: { in: ids }, refundedPaise: { gt: 0 } }, select: { passId: true } });
  const unavailable = new Set<string | null>([...claimed.map(row => row.renewalOfPassId), ...refunded.map(row => row.passId)]);
  return passes.filter(pass => !unavailable.has(pass.id));
}
