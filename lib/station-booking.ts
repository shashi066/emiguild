import { z } from 'zod';

export const PSVR2_PROFILE = 'PSVR2';
export const PSVR2_PROMOTION_SETTING_KEY = 'psvr2_promotion';
const DEFAULT_PSVR2_DISCOUNT_PERCENT = 50;

export const psvr2PromotionSchema = z.object({
  enabled: z.boolean(),
  percent: z.number().int().min(1).max(99),
}).strict();

export function readPsvr2Promotion(value: string | null | undefined): z.infer<typeof psvr2PromotionSchema> {
  if (value == null) return { enabled: true, percent: DEFAULT_PSVR2_DISCOUNT_PERCENT };
  try {
    const parsed = psvr2PromotionSchema.safeParse(JSON.parse(value));
    if (parsed.success) return parsed.data;
  } catch {
    // Use regular prices if a stored setting can't be read.
  }
  return { enabled: false, percent: DEFAULT_PSVR2_DISCOUNT_PERCENT };
}

export function effectivePsvr2DiscountPercent(value: string | null | undefined): number {
  const promotion = readPsvr2Promotion(value);
  return promotion.enabled ? promotion.percent : 0;
}

export const PSVR2_PACKAGES = [
  { key: 'trial', minutes: 15 },
  { key: 'standard', minutes: 30 },
  { key: 'extended', minutes: 60 },
] as const;

type Psvr2PackagePrice = typeof PSVR2_PACKAGES[number] & { price: number; regularPrice?: number; discountPercent?: number };

export function psvr2BookingHref(stationId: string, packageKey: typeof PSVR2_PACKAGES[number]['key'] = 'trial') {
  return `/book?station=${encodeURIComponent(stationId)}&package=${packageKey}`;
}

const rate = z.number().int().positive();
export const psvr2RatesSchema = z.object({ trial: rate, standard: rate, extended: rate }).strict();

export type StationBookingProfile = { bookingProfile?: string; psvr2Rates?: string | null; psvr2DiscountPercent?: number };

export function isPsvr2Station(station: StationBookingProfile | null | undefined) {
  return station?.bookingProfile === PSVR2_PROFILE;
}

export function readPsvr2Rates(value: string | null | undefined) {
  if (!value) return null;
  try {
    const parsed = psvr2RatesSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function getPsvr2Packages(station: StationBookingProfile | null | undefined): Psvr2PackagePrice[] {
  const rates = isPsvr2Station(station) ? readPsvr2Rates(station?.psvr2Rates) : null;
  if (!rates) return [];
  const discountPercent = station?.psvr2DiscountPercent ?? 0;

  return PSVR2_PACKAGES.map(pkg => {
    const regularPrice = rates[pkg.key];
    const price = discountPercent > 0
      ? Math.max(1, Math.floor(regularPrice * (100 - discountPercent) / 100))
      : regularPrice;
    return price < regularPrice ? { ...pkg, price, regularPrice, discountPercent } : { ...pkg, price };
  });
}

export function stationSessionPrice(station: StationBookingProfile & { hourlyRate: number }, duration: number) {
  if (!isPsvr2Station(station)) return station.hourlyRate * duration;
  return getPsvr2Packages(station).find(pkg => pkg.minutes === duration * 60)?.price ?? null;
}

export function stationSlotStep(station: StationBookingProfile | null | undefined): 15 | 30 {
  return isPsvr2Station(station) ? 15 : 30;
}

export function sharedScreenBookings<T extends { station?: StationBookingProfile | null }>(bookings: T[]) {
  return bookings.filter(booking => !isPsvr2Station(booking.station));
}

export function formatSessionDuration(hours: number) {
  return hours < 1 ? `${Math.round(hours * 60)} min` : `${hours} hr${hours === 1 ? '' : 's'}`;
}
