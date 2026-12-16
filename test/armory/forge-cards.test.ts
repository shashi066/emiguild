import assert from 'node:assert/strict';
import test from 'node:test';
import { drawForgeCards } from '../../lib/forge-cards';

const tiers = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];
const sets = (...weights: number[]) => weights.map((dropPercentage, i) => ({ rarity: tiers[i], dropPercentage }));
const defaults = sets(40, 30, 20, 10);

function rolls(...values: number[]) {
  return (min: number, max: number) => {
    assert.equal(min, 0);
    return values.shift() ?? max - 1;
  };
}

test('all reward and mix rolls preserve admin odds and the lowest card reveals the award', () => {
  for (const odds of [[40, 30, 20, 10], [7, 0, 19, 74]]) {
    const config = sets(...odds).reverse();
    const totals = tiers.map(() => [0, 0, 0]);
    for (let reward = 0; reward < 100; reward++) {
      for (let mix = 0; mix < 100; mix++) {
        const { rarity, cards } = drawForgeCards(config, rolls(reward, mix));
        assert.equal(cards.length, 4);
        const rank = tiers.indexOf(rarity);
        assert.equal(Math.min(...cards.map(card => tiers.indexOf(card))), rank);
        totals[rank][cards.filter(card => card === rarity).length - 2]++;
      }
    }
    assert.deepEqual(totals, odds.map((weight, rank) =>
      rank === 3 ? [0, 0, weight * 100] : [60 * weight, 30 * weight, 10 * weight]));
  }
});

test('higher card weights halve per rank and both filler draws are independent', () => {
  const fillers = Array.from({ length: 7 }, (_, i) => drawForgeCards(defaults, rolls(0, 60, i)).cards[3]);
  assert.deepEqual(fillers, ['SILVER', 'SILVER', 'SILVER', 'SILVER', 'GOLD', 'GOLD', 'PLATINUM']);
  assert.deepEqual(drawForgeCards(defaults, rolls(0, 0, 0, 4, 0, 1, 1)).cards,
    ['GOLD', 'SILVER', 'BRONZE', 'BRONZE']);
});

test('missing and zero tiers are excluded, duplicates combine, highest enabled tier always matches four', () => {
  const config = [...sets(25, 0, 50), { rarity: 'bronze', dropPercentage: 25 }];
  assert.deepEqual(drawForgeCards(config, rolls(49, 0)).cards, ['BRONZE', 'BRONZE', 'GOLD', 'GOLD']);
  assert.deepEqual(drawForgeCards(config, rolls(50)).cards, Array(4).fill('GOLD'));
  assert.deepEqual(drawForgeCards(sets(0, 0, 0, 100)).cards, Array(4).fill('PLATINUM'));
});

test('fractional percentages preserve the boundary', () => {
  const config = sets(12.5, 87.5);
  assert.equal(drawForgeCards(config, rolls(12499999999)).rarity, 'BRONZE');
  assert.equal(drawForgeCards(config, rolls(12500000000)).rarity, 'SILVER');
});

test('rejects invalid weights, tiers and out-of-range random values', () => {
  for (const config of [[], sets(99), sets(101, -1), sets(NaN), [{ rarity: 'UNKNOWN', dropPercentage: 100 }]]) {
    assert.throws(() => drawForgeCards(config), /BAD_DROP_TOTAL/);
  }
  assert.throws(() => drawForgeCards(sets(100), (_, max) => max), /INVALID_ROLL/);
});
