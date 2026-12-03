import { configuredHourPass, HOUR_PASS_CATALOG, hourPassKind, listPriceFor } from './pass-catalog';
import type { GuildMembershipPlan, GuildMembershipType } from './guild-membership';
import type { HourPassType } from './hour-pass';

/** Card ids double as /passes anchors. */
export const PASS_OFFER_IDS = ['bronze', 'silver', 'gold', 'black', 'apex', 'guild-hero', 'guild-master'] as const;
export type PassOfferId = (typeof PASS_OFFER_IDS)[number];
export const PASS_TABS = ['ps5', 'racing', 'membership'] as const;
export type PassTab = (typeof PASS_TABS)[number];
export const PASS_FINDER_SETTING_KEY = 'pass_finder_enabled';

/**
 * The lowest active hourly rate for each station kind. Pass savings are measured against it, so a
 * saving is never larger than what a customer would really pay per hour. Null when no station is live.
 */
export type PayAsYouGoRates = { ps5: number | null; racing: number | null };

export type PassOffer = {
  id: PassOfferId;
  passType: HourPassType | GuildMembershipType;
  kind: PassTab;
  name: string;
  /** Who the plan is for, in a few words. */
  audience: string;
  /** What the customer pays today: the deal price on deal day, otherwise the everyday price. */
  price: number;
  everydayPrice: number;
  listPrice: number;
  /** No deal may go below this. */
  floorPrice: number;
  /** Set only on today's deal. */
  dealPercent: number | null;
  /** True when this is the signed-in customer's renewal price. */
  renewal: boolean;
  validityDays: number;
  /** Null for memberships. */
  hours: number | null;
  /** Price per hour for hour passes; the solo member rate for memberships. */
  perHour: number | null;
  /** What the same hours cost at the pay-as-you-go rate; only set when the pass is cheaper. */
  payAsYouGo: number | null;
  savings: number | null;
  savingsPercent: number | null;
  /** The booking discount a membership gives; null for hour passes. */
  discountPercent: number | null;
  /** Shown everywhere the offer is described, including the last step before payment. */
  summary: string;
  isActive: boolean;
};

const HOUR_PASS_IDS: Record<HourPassType, PassOfferId> = {
  BRONZE: 'bronze', SILVER: 'silver', GOLD: 'gold', BLACK: 'black', APEX: 'apex',
};

const AUDIENCE: Record<PassOfferId, string> = {
  bronze: 'A few weekday sessions',
  silver: 'Weekly after-class sessions',
  gold: 'For weekday regulars',
  black: 'Occasional weekday sim racers',
  apex: 'Serious weekday sim racers',
  'guild-hero': 'Solo players, any day',
  'guild-master': 'Your whole squad, any day',
};

function hourPriceDetails(price: number, hours: number, rate: number | null) {
  const payAsYouGo = rate === null ? null : rate * hours;
  const cheaper = payAsYouGo !== null && payAsYouGo > price;
  return {
    // Rounded up, so no card shows a cheaper hour than the customer really gets.
    perHour: Math.ceil(price / hours),
    payAsYouGo: cheaper ? payAsYouGo : null,
    savings: cheaper ? payAsYouGo - price : null,
    savingsPercent: cheaper ? Math.floor((payAsYouGo - price) * 100 / payAsYouGo) : null,
  };
}

function hourPassOffer(passType: HourPassType, rates: PayAsYouGoRates, settings: Record<string, string | undefined>): PassOffer {
  const pass = configuredHourPass(passType, settings);
  const kind = hourPassKind(passType);
  const id = HOUR_PASS_IDS[passType];
  return {
    id,
    passType,
    kind,
    name: pass.name,
    audience: AUDIENCE[id],
    price: pass.price,
    everydayPrice: pass.price,
    listPrice: pass.listPrice,
    floorPrice: pass.floorPrice,
    dealPercent: null,
    renewal: false,
    validityDays: pass.validityDays,
    hours: pass.totalHours,
    ...hourPriceDetails(pass.price, pass.totalHours, rates[kind]),
    discountPercent: null,
    summary: `${pass.totalHours} hours · ${kind === 'ps5' ? 'PS5' : 'Racing simulator'} · Mon–Fri only`,
    isActive: true,
  };
}

function membershipOffer(plan: GuildMembershipPlan, rates: PayAsYouGoRates): PassOffer {
  const id = plan.type === 'GUILD_MASTER' ? 'guild-master' : 'guild-hero';
  const listPrice = listPriceFor(plan.price);
  return {
    id,
    passType: plan.type,
    kind: 'membership',
    name: plan.name,
    audience: AUDIENCE[id],
    price: plan.price,
    everydayPrice: plan.price,
    listPrice,
    // Half the list price, rounded up so no deal goes below half.
    floorPrice: Math.ceil(listPrice / 2),
    dealPercent: null,
    renewal: false,
    validityDays: plan.validityDays,
    hours: null,
    perHour: rates.ps5 === null ? null : rates.ps5 * (1 - plan.soloDiscountPercentage / 100),
    payAsYouGo: null,
    savings: null,
    savingsPercent: null,
    discountPercent: plan.soloDiscountPercentage,
    summary: `${plan.soloDiscountPercentage}% off ${plan.squadDiscountPercentage > 0 ? 'solo and squad' : 'solo'} PS5 bookings · Every day`,
    isActive: plan.isActive,
  };
}

/** Every offer at its everyday price, in display order. Inactive memberships are kept so callers can show them as unavailable. */
export function buildPassOffers(guildPlans: GuildMembershipPlan[], rates: PayAsYouGoRates, settings: Record<string, string | undefined> = {}): PassOffer[] {
  return [
    ...(Object.keys(HOUR_PASS_CATALOG) as HourPassType[]).map(type => hourPassOffer(type, rates, settings)),
    ...guildPlans.map(plan => membershipOffer(plan, rates)),
  ];
}

/** The same offer at another price, with its per-hour and saving figures worked out again. */
function repriced(offer: PassOffer, price: number, rates: PayAsYouGoRates): PassOffer {
  return offer.kind === 'membership' || offer.hours === null
    ? { ...offer, price }
    : { ...offer, price, ...hourPriceDetails(price, offer.hours, rates[offer.kind]) };
}

/** Puts today's deal price on its offer; every other offer keeps its everyday price. */
export function applyPassDeal(offers: PassOffer[], deal: { id: PassOfferId; price: number; percent: number } | null, rates: PayAsYouGoRates) {
  if (!deal) return offers;
  return offers.map(offer => offer.id === deal.id ? { ...repriced(offer, deal.price, rates), dealPercent: deal.percent } : offer);
}

/** One price cut per purchase: a renewal price replaces today's price only where it is cheaper. */
export function applyRenewalPrices(offers: PassOffer[], prices: Partial<Record<PassOfferId, { price: number }>>, rates: PayAsYouGoRates) {
  return offers.map(offer => {
    const renewal = prices[offer.id];
    return renewal && renewal.price < offer.price ? { ...repriced(offer, renewal.price, rates), dealPercent: null, renewal: true } : offer;
  });
}

/** The walk-in hourly rate an offer is compared with; memberships discount PS5 bookings. */
export function walkInRateFor(offer: Pick<PassOffer, 'kind'>, rates: PayAsYouGoRates) {
  return rates[offer.kind === 'membership' ? 'ps5' : offer.kind];
}

export function lowestPayAsYouGoRates(stations: { hourlyRate: number; hasControllers: boolean }[]): PayAsYouGoRates {
  const lowest = (withControllers: boolean) => {
    const rates = stations.filter(station => station.hasControllers === withControllers && station.hourlyRate > 0).map(station => station.hourlyRate);
    return rates.length ? Math.min(...rates) : null;
  };
  return { ps5: lowest(true), racing: lowest(false) };
}

export function passRules(offer: Pick<PassOffer, 'kind' | 'discountPercent' | 'id' | 'hours'>) {
  const bookingLimit = 'Book 30 minutes to 12 hours at a time, subject to station minimums and availability.';
  const validity = 'Validity begins at payment. One payment, no auto-renewal.';
  if (offer.kind === 'membership') return [
    `${offer.discountPercent}% off eligible ${offer.id === 'guild-master' ? 'solo and squad' : 'solo'} PS5 bookings, every day.`,
    'Simulators are excluded. Cannot be combined with an hour pass or another offer.',
    validity,
    bookingLimit,
  ];
  return [
    `${offer.hours} hours for ${offer.kind === 'ps5' ? 'PS5' : 'racing simulator sessions'}, Monday to Friday.`,
    validity,
    'Split your hours across visits. Unused hours are non-refundable.',
    ...(offer.kind === 'ps5' ? ['The pass covers station time. Extra controllers are charged separately.'] : []),
    'Cannot be combined with another offer on the same booking.',
    bookingLimit,
  ];
}

/** Where a buy button sends a customer; guests sign in first and come back to the same card. */
/** Set in this tab when a guest taps Buy; the page after sign-in pays only if it finds the same pass and price. */
export const PASS_AUTOPAY_KEY = 'emiguild-pass-autopay';

export function rememberPassAutoPay(passType: string, amountPaise: number) {
  try {
    window.sessionStorage.setItem(PASS_AUTOPAY_KEY, `${passType}:${amountPaise}`);
  } catch {
    // Without storage the customer simply confirms once more after sign-in.
  }
}

export function passCheckoutPath(offer: Pick<PassOffer, 'passType' | 'id'>, signedIn: boolean, amountPaise: number) {
  const select = `/passes?select=${encodeURIComponent(offer.passType)}`;
  // A guest who signs in goes straight on to Razorpay (pay=1), but only at the price they tapped (quote);
  // if it changed during sign-in, /passes shows the new price to confirm first.
  return signedIn ? `${select}#${offer.id}` : `/login?callbackUrl=${encodeURIComponent(`${select}&pay=1&quote=${amountPaise}#${offer.id}`)}`;
}

/** The hour pass with the cheapest everyday rate per hour, for a computed "lowest ₹/hr" tag. */
export function lowestHourPassId(offers: PassOffer[]) {
  const hourPasses = offers.filter(offer => offer.hours !== null);
  if (hourPasses.length < 2) return null;
  const rate = (offer: PassOffer) => offer.everydayPrice / offer.hours!;
  return hourPasses.reduce((best, offer) => rate(offer) < rate(best) ? offer : best).id;
}
