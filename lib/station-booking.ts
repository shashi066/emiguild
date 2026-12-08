import { z } from 'zod';

export const PSVR2_PROFILE = 'PSVR2';
export const PSVR2_DECEMBER_DISCOUNT_PERCENT = 50;
const PSVR2_DECEMBER_START = Date.parse('2026-12-01T00:00:00+05:30');
const PSVR2_DECEMBER_END = Date.parse('2027-01-01T00:00:00+05:30');

export function nextPsvr2PriceChange(now: number): number | undefined {
  if (now < PSVR2_DECEMBER_START) return PSVR2_DECEMBER_START;
  if (now < PSVR2_DECEMBER_END) return PSVR2_DECEMBER_END;
}

export const PSVR2_PACKAGES = [
  { key: 'trial', minutes: 15 },
  { key: 'standard', minutes: 30 },
  { key: 'extended', minutes: 60 },
] as const;

type Psvr2PackagePrice = typeof PSVR2_PACKAGES[number] & { price: number; regularPrice?: number };

export function psvr2BookingHref(stationId: string, packageKey: typeof PSVR2_PACKAGES[number]['key'] = 'trial') {
  return `/book?station=${encodeURIComponent(stationId)}&package=${packageKey}`;
}

const rate = z.number().int().positive();
export const psvr2RatesSchema = z.object({ trial: rate, standard: rate, extended: rate }).strict();

export type StationBookingProfile = { bookingProfile?: string; psvr2Rates?: string | null };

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

export function getPsvr2Packages(station: StationBookingProfile | null | undefined, now: Date = new Date()): Psvr2PackagePrice[] {
  const rates = isPsvr2Station(station) ? readPsvr2Rates(station?.psvr2Rates) : null;
  if (!rates) return [];
  const instant = now.getTime();
  const isDecemberOffer = instant >= PSVR2_DECEMBER_START && instant < PSVR2_DECEMBER_END;

  return PSVR2_PACKAGES.map(pkg => {
    const regularPrice = rates[pkg.key];
    const price = isDecemberOffer
      ? Math.max(1, Math.floor(regularPrice * (100 - PSVR2_DECEMBER_DISCOUNT_PERCENT) / 100))
      : regularPrice;
    return price < regularPrice ? { ...pkg, price, regularPrice } : { ...pkg, price };
  });
}

export function stationSessionPrice(station: StationBookingProfile & { hourlyRate: number }, duration: number, now: Date = new Date()) {
  if (!isPsvr2Station(station)) return station.hourlyRate * duration;
  return getPsvr2Packages(station, now).find(pkg => pkg.minutes === duration * 60)?.price ?? null;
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
