import type { PassOffer, PassOfferId, PayAsYouGoRates } from './pass-offers';

export type FinderStation = 'solo' | 'duo' | 'racing';

export function findPassPlan({ offers, rates, controllerPrice, station, hours, weekdayShare }: {
  offers: PassOffer[];
  rates: PayAsYouGoRates;
  controllerPrice: number;
  station: FinderStation;
  hours: number;
  weekdayShare: number;
}) {
  const kind = station === 'racing' ? 'racing' : 'ps5';
  const hourlyRate = rates[kind];
  if (hourlyRate === null || !Number.isFinite(hours) || hours < 1 || hours > 120) return null;
  const extras = station === 'duo' ? controllerPrice : 0;
  const payAsYouGo = hours * (hourlyRate + extras);
  let best: { id: PassOfferId | null; name: string; cost: number } = { id: null, name: 'Pay as you go', cost: payAsYouGo };
  for (const offer of offers) {
    if (!offer.isActive || offer.validityDays < 30) continue;
    let cost: number;
    if (offer.kind === kind && offer.hours !== null) {
      cost = offer.price + payAsYouGo - Math.min(offer.hours, weekdayShare * hours) * hourlyRate;
    } else if (offer.kind === 'membership' && station !== 'racing' && (station === 'solo' || offer.id === 'guild-master')) {
      cost = offer.price + payAsYouGo * (1 - (offer.discountPercent ?? 0) / 100);
    } else continue;
    if (cost < best.cost) best = { id: offer.id, name: offer.name, cost };
  }
  return best;
}
