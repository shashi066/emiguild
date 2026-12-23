export const ASCENSION_KEY = 'armory_ascension_v2';
export const OLD_ASCENSION_KEY = 'armory_ascension_v1';
export const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'] as const;
export type Difficulty = typeof DIFFICULTIES[number];
export const ASCENSION_TIERS = ['NONE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'] as const;
export const ASCENSION_SLOTS = ['BOOTS', 'GLOVES', 'ARMOR', 'HEADGEAR'] as const;

export type AscensionSettings = {
  enabled: boolean;
  weights: Record<Difficulty, number[]>;
  thresholds: number[];
  reforgeEnabled: boolean;
  reforgeLimit: number;
};

// Both modifiers use tenths. An integer centre makes every product exact in hundredths.
const modifiers = [3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40];
export const ASCENSION_HANDS = modifiers.flatMap(left =>
  [1, 2, 3, 4, 5].flatMap(middle => modifiers.map(right => ({
    product: left * middle * right,
    cards: [left / 10, middle, right / 10],
  }))),
);

export function rankForProduct(product: number, thresholds: number[]) {
  const firstHigher = thresholds.findIndex(n => product < Math.round(n * 100));
  return firstHigher === -1 ? thresholds.length : firstHigher;
}

// Only one configuration is active. Cache its partition across draws and admin validation.
let lastBands: { key: string; groups: (typeof ASCENSION_HANDS)[] } | undefined;
export function ascensionBands(thresholds: number[]) {
  const key = thresholds.join(',');
  if (lastBands?.key === key) return lastBands.groups;
  const groups = ASCENSION_TIERS.map((): typeof ASCENSION_HANDS => []);
  for (const hand of ASCENSION_HANDS) groups[rankForProduct(hand.product, thresholds)].push(hand);
  lastBands = { key, groups };
  return groups;
}

function decimal(n: number) {
  return Number.isFinite(n) && n >= 0 && n <= 100 && Math.round(n * 100) / 100 === n;
}

function distribution(row: number[], count: number) {
  return Array.isArray(row) && row.length === count && row.every(decimal)
    && row.reduce((total, n) => total + Math.round(n * 100), 0) === 10000;
}

export function validAscension(input: unknown): input is AscensionSettings {
  if (!input || typeof input !== 'object') return false;
  const s = input as AscensionSettings;
  if (typeof s.enabled !== 'boolean' || typeof s.reforgeEnabled !== 'boolean'
    || !Number.isInteger(s.reforgeLimit) || s.reforgeLimit < 1 || s.reforgeLimit > 10
    || 'slotWeights' in s
    || !DIFFICULTIES.every(key => distribution(s.weights?.[key], 5))
    || !Array.isArray(s.thresholds) || s.thresholds.length !== 4
    || !s.thresholds.every((n, i) => n === i + 1)) return false;
  return ascensionBands(s.thresholds).every(group => group.length > 0);
}
