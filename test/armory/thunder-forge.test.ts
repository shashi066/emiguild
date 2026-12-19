import assert from 'node:assert/strict';
import test from 'node:test';
import { drawThunder, strikeThunder } from '../../lib/thunder-forge';

const tiers = ['SHATTERED', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];
const settings = { enabled: true, weights: [40, 30, 17, 10, 3], rescue: 20, bronze: [30, 30, 40] };

// Enumerate each percentile exactly once. Vary the remaining rolls independently
// to exercise card positions without introducing flaky probability tolerances.
function rolls(percentile: number, seed = 0) {
  let first = true;
  return (min: number, max: number) => {
    if (first) {
      first = false;
      assert.equal(min, 0);
      assert.equal(max, 100);
      return percentile;
    }
    return min + seed++ % (max - min);
  };
}

function checkHand({ cards, rarity }: { cards: string[]; rarity: string }) {
  assert.equal(cards.length, 4);
  const rank = Math.min(...cards.map(card => tiers.indexOf(card)));
  assert.ok(rank >= 0);
  assert.equal(tiers[rank], rarity);
  return rank;
}

test('Thunder Forge simulates all 10,000 draw/strike roll pairs and preserves the other three cards', () => {
  const collect = tiers.map(() => 0);
  const rescueOnly = tiers.map(() => 0);
  const alwaysStrike = tiers.map(() => 0);
  for (let draw = 0; draw < 100; draw++) {
    const hand = drawThunder(settings, rolls(draw, draw));
    const rank = checkHand(hand);
    collect[rank]++;
    if (rank >= 2) {
      rescueOnly[rank] += 100;
      alwaysStrike[rank] += 100;
      continue;
    }
    const target = hand.cards.indexOf(hand.rarity);
    assert.equal(hand.cards.lastIndexOf(hand.rarity), target);
    const before = [...hand.cards];
    for (let strike = 0; strike < 100; strike++) {
      const result = strikeThunder([...before], settings, rolls(strike, draw));
      const finalRank = checkHand(result);
      assert.deepEqual(result.cards.filter((_, i) => i !== target), before.filter((_, i) => i !== target));
      rescueOnly[rank === 0 ? finalRank : rank]++;
      alwaysStrike[finalRank]++;
    }
  }
  assert.deepEqual(collect, [40, 30, 17, 10, 3]);
  // A rescued Bronze is final. It cannot be struck again on the same day.
  assert.deepEqual(rescueOnly, [3200, 3800, 1700, 1000, 300]);
  assert.deepEqual(alwaysStrike, [4100, 1700, 2900, 1000, 300]);
});

test('a strike targets the lowest card in any position and respects configured odds', () => {
  for (let i = 0; i < 4; i++) {
    const cards = Array<string>(4).fill('BRONZE');
    cards[i] = 'SHATTERED';
    for (const rescue of [1, 100]) {
      const result = strikeThunder([...cards], { ...settings, rescue }, rolls(50));
      assert.equal(checkHand(result), rescue === 100 ? 1 : 0);
    }
    cards.fill('SILVER');
    cards[i] = 'BRONZE';
    for (const rank of [0, 1, 2]) {
      const bronze = [0, 0, 1];
      bronze[rank] += 99;
      const result = strikeThunder([...cards], { ...settings, bronze }, rolls(50));
      assert.equal(checkHand(result), rank);
    }
  }
});

test('invalid strikes and impossible or malformed admin settings are rejected', () => {
  for (const hand of [
    ['SHATTERED', 'SHATTERED', 'BRONZE', 'GOLD'],
    ['BRONZE', 'BRONZE', 'SILVER', 'GOLD'],
    ['SHATTERED', 'SILVER', 'SILVER', 'GOLD'],
    ['SILVER', 'GOLD', 'GOLD', 'PLATINUM'],
    ['UNKNOWN', 'BRONZE', 'SILVER', 'GOLD'],
    ['BRONZE', 'SILVER', 'GOLD'],
  ]) assert.throws(() => strikeThunder(hand, settings), /INVALID_STRIKE/);
  for (const invalid of [
    { rescue: 0 }, { rescue: -1 }, { rescue: 101 }, { bronze: [50, 50, 0] },
    { bronze: [30, 30, 39] }, { weights: [50, 50] }, { weights: [40, 30, 17, 10, 4] },
  ]) assert.throws(() => drawThunder({ ...settings, ...invalid }), /BAD_THUNDER_SETTINGS/);
});
