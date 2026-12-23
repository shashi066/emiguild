import { validAscension, type AscensionSettings } from './ascension-rules';
export * from './ascension-rules';

export const DEFAULT_ASCENSION: AscensionSettings = {
  enabled: true,
  weights: {
    easy: [45, 25, 17, 10, 3],
    medium: [70, 14, 9, 5, 2],
    hard: [85, 7, 5, 2.5, 0.5],
    expert: [96, 2, 1.2, 0.6, 0.2],
  },
  thresholds: [1, 2, 3, 4],
  reforgeEnabled: true,
  reforgeLimit: 1,
};

export function parseAscension(raw?: string | null, legacy?: string | null): AscensionSettings {
  // Prior weights measured rarity, not equipment. Preserve switches without reinterpreting odds.
  if (raw == null && legacy != null) {
    try {
      const { enabled, reforgeEnabled, reforgeLimit } = JSON.parse(legacy);
      const migrated = { ...DEFAULT_ASCENSION, enabled, reforgeEnabled, reforgeLimit };
      if (validAscension(migrated)) return migrated;
    } catch { /* Fail closed if an older configuration cannot be read. */ }
    throw new Error('BAD_ASCENSION_SETTINGS');
  }
  if (raw == null) return DEFAULT_ASCENSION;
  let config: unknown;
  try { config = JSON.parse(raw); } catch { throw new Error('BAD_ASCENSION_SETTINGS'); }
  if (!validAscension(config)) throw new Error('BAD_ASCENSION_SETTINGS');
  return config;
}
