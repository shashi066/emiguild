import { getTowerTokenExpiry } from './tower-clock';

export function towerCheckInTokenData(checkInId: string, userId: string, earnedAt: Date, grantedById?: string | null) {
  return {
    userId,
    checkInId,
    source: 'CHECK_IN',
    sourceRefId: `CHECK_IN:${checkInId}`,
    grantedById: grantedById ?? null,
    earnedAt,
    expiresAt: getTowerTokenExpiry(earnedAt),
  };
}
