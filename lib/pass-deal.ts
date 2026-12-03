import { getIstDateKey, getNextIstMidnight } from './armory-clock';
import { PASS_OFFER_IDS, walkInRateFor, type PassOffer, type PassOfferId, type PayAsYouGoRates } from './pass-offers';

/**
 * Founder decision, 2 Dec 2026: one pass a day at a random 35–50% off what the same hours cost at walk-in,
 * never below its floor. So every deal (₹75–97/hr PS5) beats every everyday pass per hour.
 */
export const DEAL_MIN_PERCENT = 35;
export const DEAL_MAX_PERCENT = 50;

/** The deal has its own settings, so editing the GTA announcement can never switch it on or off. */
export const PASS_DEAL_ENABLED_KEY = 'pass_deal_enabled';
export const PASS_DEAL_POOL_KEY = 'pass_deal_pool';
/** One row per IST day (`pass_deal:2026-12-02`), so each day's deal is pinned and kept as history. */
export const PASS_DEAL_DAY_PREFIX = 'pass_deal:';

/** Memberships work every day, so they do not fill empty weekday hours; staff can still add them. */
export const DEFAULT_DEAL_POOL: PassOfferId[] = ['bronze', 'silver', 'gold', 'black', 'apex'];

/** Missing means on (the default); anything other than "true" means off. */
export function parseDealEnabled(value: string | undefined) {
  return value === undefined || value === 'true';
}

/** Missing means the default pool; unreadable means no deal rather than an unexpected one. */
export function parseDealPool(value: string | undefined): PassOfferId[] {
  if (value === undefined) return DEFAULT_DEAL_POOL;
  try {
    const ids = JSON.parse(value);
    if (!Array.isArray(ids)) return [];
    return PASS_OFFER_IDS.filter(id => ids.includes(id));
  } catch {
    return [];
  }
}

export type DealPick = { id: PassOfferId; percent: number; price: number };

export type DailyPassDeal = {
  id: PassOfferId;
  /** The offer at its everyday price. */
  offer: PassOffer;
  listPrice: number;
  everydayPrice: number;
  price: number;
  /** The real cut from the deal base (see dealBase), rounded down so the claim never overstates it. */
  percent: number;
  endsAt: number;
  dateKey: string;
};

type DealOffer = Pick<PassOffer, 'kind' | 'hours' | 'listPrice' | 'floorPrice' | 'everydayPrice'>;

/**
 * What the deal's % is taken from: the same hours at the walk-in rate. Memberships have no hours, so they use
 * their list price. Null when the walk-in rate is unknown, so no deal is made up.
 */
export function dealBase(offer: Pick<PassOffer, 'kind' | 'hours' | 'listPrice'>, rates: PayAsYouGoRates) {
  if (offer.kind === 'membership' || offer.hours === null) return offer.listPrice;
  const rate = walkInRateFor(offer, rates);
  return rate === null ? null : rate * offer.hours;
}

const priceAt = (offer: DealOffer, base: number, percent: number) => Math.max(offer.floorPrice, Math.floor(base * (100 - percent) / 100));

/** The deepest cut that keeps the deal at or above the pass's floor price; 0 when there is no base. */
export function maxDealPercent(offer: DealOffer, rates: PayAsYouGoRates) {
  const base = dealBase(offer, rates);
  if (!base) return 0;
  return Math.min(DEAL_MAX_PERCENT, Math.floor((1 - offer.floorPrice / base) * 100));
}

/** The cheapest and dearest deal price a pass can get, for staff; null when it cannot be the deal. */
export function dealPriceRange(offer: DealOffer, rates: PayAsYouGoRates): [number, number] | null {
  const base = dealBase(offer, rates);
  const deepest = maxDealPercent(offer, rates);
  if (!base || deepest < DEAL_MIN_PERCENT) return null;
  const highest = priceAt(offer, base, DEAL_MIN_PERCENT);
  return highest < offer.everydayPrice ? [priceAt(offer, base, deepest), highest] : null;
}

/** Passes in the rotation whose smallest deal is still cheaper than their everyday price. */
export function eligibleDealOffers(pool: readonly PassOfferId[], offers: PassOffer[], rates: PayAsYouGoRates) {
  return offers.filter(offer => {
    if (!pool.includes(offer.id) || !offer.isActive || maxDealPercent(offer, rates) < DEAL_MIN_PERCENT) return false;
    return priceAt(offer, dealBase(offer, rates)!, DEAL_MIN_PERCENT) < offer.everydayPrice;
  });
}

/** Picks today's pass and cut from two random numbers in [0, 1), and fixes the price from it. */
export function pickDailyDeal(eligible: PassOffer[], random: readonly [number, number], rates: PayAsYouGoRates): DealPick | null {
  if (!eligible.length) return null;
  const offer = eligible[Math.min(eligible.length - 1, Math.floor(random[0] * eligible.length))];
  const span = maxDealPercent(offer, rates) - DEAL_MIN_PERCENT + 1;
  const percent = DEAL_MIN_PERCENT + Math.min(span - 1, Math.floor(random[1] * span));
  return { id: offer.id, percent, price: priceAt(offer, dealBase(offer, rates)!, percent) };
}

/**
 * Turns the day's stored pick into a deal. The stored price is kept even if staff edit prices later,
 * as long as it is still a real deal: at or above the floor and below today's everyday price.
 */
export function dealFromPick(pick: DealPick | null, offers: PassOffer[], rates: PayAsYouGoRates, now = new Date()): DailyPassDeal | null {
  if (!pick) return null;
  const offer = offers.find(candidate => candidate.id === pick.id && candidate.isActive);
  if (!offer || pick.price < offer.floorPrice || pick.price >= offer.everydayPrice) return null;
  // Worked out from today's rates; if the walk-in rate is unknown, the stored cut is kept.
  const base = dealBase(offer, rates);
  const percent = base ? Math.floor((base - pick.price) * 100 / base) : pick.percent;
  return {
    id: offer.id,
    offer,
    listPrice: offer.listPrice,
    everydayPrice: offer.everydayPrice,
    price: pick.price,
    percent,
    endsAt: getNextIstMidnight(now).getTime(),
    dateKey: getIstDateKey(now),
  };
}
