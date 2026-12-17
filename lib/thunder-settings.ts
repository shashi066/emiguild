export type ThunderSettings = {
  enabled: boolean;
  weights: number[];
  rescue: number;
  bronze: number[];
};

export const DEFAULT_THUNDER: ThunderSettings = {
  enabled: true, weights: [40, 30, 17, 10, 3], rescue: 20, bronze: [30, 30, 40],
};
export const THUNDER_KEY = 'armory_thunder_forge';
export const THUNDER_TIERS = ['SHATTERED', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];

function percentage(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;
}

function distribution(values: unknown, size: number): values is number[] {
  return Array.isArray(values) && values.length === size && values.every(percentage)
    && values.reduce((sum, n) => sum + n, 0) === 100;
}

export function validThunderSettings(value: unknown): value is ThunderSettings {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<ThunderSettings>;
  return typeof s.enabled === 'boolean' && distribution(s.weights, 5)
    && distribution(s.bronze, 3) && percentage(s.rescue)
    && (!s.enabled || ((!s.weights[0] || s.rescue > 0) && (!s.weights[1] || s.bronze[2] > 0)));
}
