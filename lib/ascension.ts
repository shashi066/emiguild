import { randomInt } from 'node:crypto';
import {
  ascensionBands, ASCENSION_SLOTS, ASCENSION_TIERS, DIFFICULTIES,
  validAscension, type AscensionSettings, type Difficulty,
} from './ascension-settings';

type Roll = (max: number) => number;

function weightedIndex(weights: number[], roll: Roll) {
  const total = weights.reduce((sum, n) => sum + Math.round(n * 100), 0);
  if (!total) throw new Error('BAD_ASCENSION_SETTINGS');
  let ticket = roll(total);
  if (!Number.isInteger(ticket) || ticket < 0 || ticket >= total) throw new Error('INVALID_ROLL');
  return weights.findIndex(weight => (ticket -= Math.round(weight * 100)) < 0);
}

export function drawAscension(settings: AscensionSettings, difficulty: Difficulty, roll: Roll = randomInt) {
  if (!DIFFICULTIES.includes(difficulty)) throw new Error('INVALID_DIFFICULTY');
  if (!validAscension(settings)) throw new Error('BAD_ASCENSION_SETTINGS');
  const rank = weightedIndex(settings.weights[difficulty], roll);
  const hands = ascensionBands(settings.thresholds)[rank];
  const hand = hands[roll(hands.length)];
  if (!hand) throw new Error('INVALID_ROLL');
  const rarity = rank ? ASCENSION_TIERS[DIFFICULTIES.indexOf(difficulty) + 1] : 'NONE';
  return { cards: [...hand.cards], multiplier: hand.product / 100, rarity, slotType: rank ? ASCENSION_SLOTS[rank - 1] : null };
}

// Reforge preserves the earlier independent slot distribution, even on all-miss targets.
export function pickReforgeSlot(legacyRaw?: string | null, roll: Roll = randomInt) {
  let weights: number[] = [45, 30, 20, 5];
  if (legacyRaw != null) {
    try {
      const old = JSON.parse(legacyRaw);
      if (old.slotWeights !== undefined) weights = old.slotWeights;
    } catch { throw new Error('BAD_ASCENSION_SETTINGS'); }
  }
  if (!Array.isArray(weights) || weights.length !== 4 ||
      !weights.every(n => Number.isFinite(n) && n > 0 && Math.round(n * 100) / 100 === n) ||
      weights.reduce((sum, n) => sum + Math.round(n * 100), 0) !== 10000) {
    throw new Error('BAD_ASCENSION_SETTINGS');
  }
  return ASCENSION_SLOTS[weightedIndex(weights, roll)];
}

export function pickAscensionArtifact<T extends { slotType: string }>(
  artifacts: readonly T[], slotType: string | null, roll: Roll = randomInt,
): T {
  const group = artifacts.filter(item => item.slotType === slotType);
  if (!group.length) throw new Error('BAD_ASCENSION_SETTINGS');
  return group.length === 1 ? group[0] : group[roll(group.length)];
}
