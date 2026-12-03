import type { HourPassType } from '@/lib/hour-pass';

export const HOUR_PASS_PRICE_PREFIX = 'hour_pass_price_';

/** Everyday prices. Staff can override them in Admin → Passes, never below the floor. */
export const HOUR_PASS_CATALOG = {
  BRONZE: { passType: 'BRONZE', name: 'Bronze Pass', totalHours: 10, price: 1299, validityDays: 30 },
  SILVER: { passType: 'SILVER', name: 'Silver Pass', totalHours: 20, price: 2299, validityDays: 30 },
  GOLD: { passType: 'GOLD', name: 'Gold Pass', totalHours: 30, price: 2999, validityDays: 30 },
  BLACK: { passType: 'BLACK', name: 'Black Pass', totalHours: 10, price: 2400, validityDays: 30 },
  APEX: { passType: 'APEX', name: 'Apex Pass', totalHours: 15, price: 2999, validityDays: 30 },
} as const satisfies Record<HourPassType, {
  passType: HourPassType;
  name: string;
  totalHours: number;
  price: number;
  validityDays: number;
}>;

export const HOUR_PASS_PRICE_KEYS = Object.keys(HOUR_PASS_CATALOG).map(type => `${HOUR_PASS_PRICE_PREFIX}${type}`);

/** Founder decision, 2 Dec 2026: no pass sells below this per hour, deal or not. */
export const PASS_FLOOR_PER_HOUR = { ps5: 75, racing: 150 } as const;

/** The everyday price is always at least this far below the list price. */
export const EVERYDAY_DISCOUNT_PERCENT = 10;

/** The smallest list price whose 10% discount still covers the everyday price. */
export function listPriceFor(everydayPrice: number) {
  return Math.ceil(everydayPrice * 100 / (100 - EVERYDAY_DISCOUNT_PERCENT));
}

export function hourPassKind(type: HourPassType) {
  return type === 'BLACK' || type === 'APEX' ? 'racing' : 'ps5';
}

export function hourPassFloorPrice(type: HourPassType) {
  return HOUR_PASS_CATALOG[type].totalHours * PASS_FLOOR_PER_HOUR[hourPassKind(type)];
}

export function configuredHourPass(type: HourPassType, settings: Record<string, string | undefined> = {}) {
  const plan = HOUR_PASS_CATALOG[type];
  const floorPrice = hourPassFloorPrice(type);
  const saved = Number(settings[`${HOUR_PASS_PRICE_PREFIX}${type}`]);
  const price = Number.isInteger(saved) && saved >= floorPrice && saved <= 100_000 ? saved : plan.price;
  return { ...plan, price, listPrice: listPriceFor(price), floorPrice };
}
