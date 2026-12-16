import crypto from 'node:crypto';

const tiers = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];

export function drawForgeCards(
  sets: readonly { rarity: string; dropPercentage: number }[],
  randomInt: (min: number, max: number) => number = crypto.randomInt,
): { cards: string[]; rarity: string } {
  const weights = tiers.map(() => 0);
  for (const { rarity, dropPercentage } of sets) {
    const rank = tiers.indexOf(rarity.toUpperCase());
    if (rank < 0 || !Number.isFinite(dropPercentage) || dropPercentage < 0) {
      throw new Error('BAD_DROP_TOTAL');
    }
    weights[rank] += dropPercentage;
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (Math.abs(total - 100) > 1e-9) throw new Error('BAD_DROP_TOTAL');

  function roll(limit: number) {
    const value = randomInt(0, limit);
    if (!Number.isInteger(value) || value < 0 || value >= limit) throw new Error('INVALID_ROLL');
    return value;
  }

  // Draw the award once. Subsequent rolls only determine its presentation.
  const scale = weights.every(Number.isInteger) ? 1 : 1e9;
  const result = roll(Math.round(total * scale));
  let cumulative = 0;
  const rank = weights.findIndex(weight => {
    cumulative += weight;
    return result < Math.round(cumulative * scale);
  });
  const rarity = tiers[rank];
  // Each step above the award halves the relative filler weight.
  const fillers = tiers.flatMap((tier, i) =>
    i > rank && weights[i] > 0 ? Array<string>(2 ** (tiers.length - 1 - i)).fill(tier) : []);
  const mix = fillers.length ? roll(100) : 99;
  const matches = mix < 60 ? 2 : mix < 90 ? 3 : 4;
  const cards = Array<string>(matches).fill(rarity);
  if (matches < 4) {
    while (cards.length < 4) cards.push(fillers[roll(fillers.length)]);
    for (let i = cards.length - 1; i > 0; i--) {
      const j = roll(i + 1);
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
  }
  return { cards, rarity };
}
