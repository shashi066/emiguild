import test from 'node:test';
import assert from 'node:assert/strict';
import { ASCENSION_HANDS, ASCENSION_SLOTS, DEFAULT_ASCENSION, DIFFICULTIES, parseAscension, rankForProduct, validAscension } from '../../lib/ascension-settings';
import { drawAscension, pickAscensionArtifact, pickReforgeSlot } from '../../lib/ascension';

const settings = DEFAULT_ASCENSION;
test('every combination uses exact hundredths with inclusive cutoffs', () => {
  for (const { cards: [left, middle, right], product } of ASCENSION_HANDS) {
    assert.equal(Math.round(left * 10) * middle * Math.round(right * 10), product);
    const expected = product < 100 ? 0 : product < 200 ? 1 : product < 300 ? 2 : product < 400 ? 3 : 4;
    assert.equal(rankForProduct(product, settings.thresholds), expected);
  }
  for (const [i, threshold] of settings.thresholds.entries()) {
    assert.equal(rankForProduct(100 * threshold, settings.thresholds), i + 1);
    assert.equal(rankForProduct(100 * threshold - 1, settings.thresholds), i);
  }
});

test('a missing slot cannot silently substitute another piece', () => {
  const artifacts = ASCENSION_SLOTS.map(slotType => ({ slotType }));
  for (const slotType of ASCENSION_SLOTS) {
    assert.equal(pickAscensionArtifact(artifacts, slotType).slotType, slotType);
    assert.throws(() => pickAscensionArtifact(artifacts.filter(piece => piece.slotType !== slotType), slotType));
  }
});

test('invalid totals, limits and shifted boundaries are rejected', () => {
  for (const patch of [
    { thresholds: [1, 1, 3, 4] }, { thresholds: [1, 2, 3, 5] },
    { reforgeLimit: 0 }, { weights: { ...settings.weights, expert: [96, 2, 1, 0.6, 0.2] } },
  ]) assert.equal(validAscension({ ...settings, ...patch }), false);
});

const targets = {
  easy: ['BRONZE', [4500, 2500, 1700, 1000, 300]],
  medium: ['SILVER', [7000, 1400, 900, 500, 200]],
  hard: ['GOLD', [8500, 700, 500, 250, 50]],
  expert: ['PLATINUM', [9600, 200, 120, 60, 20]],
} as const;

for (const mode of DIFFICULTIES) test(mode + ' targets exactly one tier and maps every product to its equipment slot', () => {
  const [tier, expected] = targets[mode];
  const counts = [0, 0, 0, 0, 0];
  for (let i = 0; i < 10000; i++) {
    const hand = drawAscension(settings, mode, limit => i % limit);
    const [a,b,c] = hand.cards;
    const product = Math.round(a * b * c * 100);
    assert.equal(hand.multiplier, product / 100);
    const rank = rankForProduct(product, settings.thresholds);
    assert.equal(hand.rarity, rank === 0 ? 'NONE' : tier);
    assert.equal(hand.slotType, rank === 0 ? null : ASCENSION_SLOTS[rank - 1]);
    counts[rank]++;
  }
  assert.deepEqual(counts, expected);
});
test('Reforge uses the original equipment distribution independently of target odds', () => {
  for (const weights of [undefined, [40, 30, 20, 10]]) {
    const legacy = weights && JSON.stringify({ slotWeights: weights });
    const counts = new Map<string, number>();
    for (let i = 0; i < 10000; i++) {
      const slot = pickReforgeSlot(legacy, limit => {
        assert.equal(limit, 10000);
        return i;
      });
      counts.set(slot, (counts.get(slot) ?? 0) + 1);
    }
    assert.deepEqual(ASCENSION_SLOTS.map(slot => counts.get(slot)), (weights ?? [45, 30, 20, 5]).map(w => w * 100));
  }
});

test('legacy switches survive without treating old rarity odds as slot weights', () => {
  const legacy = JSON.stringify({
    enabled: false, reforgeEnabled: false, reforgeLimit: 3,
    weights: { expert: [78, 3, 5, 10, 4] }, thresholds: [1, 2, 3, 5], slotWeights: [45, 30, 20, 5],
  });
  const migrated = parseAscension(null, legacy);
  assert.deepEqual(migrated, { ...settings, enabled: false, reforgeEnabled: false, reforgeLimit: 3 });
  assert.deepEqual(parseAscension(JSON.stringify(settings), legacy), settings);
  assert.throws(() => parseAscension(legacy), /BAD_ASCENSION_SETTINGS/);
});
