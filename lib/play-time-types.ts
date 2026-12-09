export const PLAY_TIME_NAME = 'Extra Play Time';

export type PlayTimeCreditReceipt = { id: string; minutes: number; expiresAt: string };

export type PlayTimeBalance = {
  minutes: number;
  buckets: { minutes: number; expiresAt: string }[];
};

export type PlayTimeWalletBalance = PlayTimeBalance & { serverNow: string };

export type CounterPlayTime = PlayTimeBalance & {
  maxMinutes: number;
  usedMinutes: number;
  sessionMinutes: number;
  originalGamingCharge: number | null;
  soloDiscount: number | null;
  gamingAmountDue: number;
};

export function soloGamingAmountDue(originalGamingCharge: number, sessionMinutes: number, appliedMinutes: number) {
  if (sessionMinutes <= 0 || appliedMinutes <= 0) return originalGamingCharge;
  const remainingMinutes = Math.max(0, sessionMinutes - appliedMinutes);
  return Math.min(originalGamingCharge, Math.round(originalGamingCharge * remainingMinutes / sessionMinutes));
}
