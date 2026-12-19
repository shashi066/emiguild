import { randomInt } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { DEFAULT_THUNDER, THUNDER_KEY, THUNDER_TIERS, validThunderSettings, type ThunderSettings } from './thunder-settings';
export { DEFAULT_THUNDER, THUNDER_KEY, type ThunderSettings } from './thunder-settings';

export function parseThunderSettings(value?: string | null): ThunderSettings & { configured: boolean } {
  if (value == null) return { ...DEFAULT_THUNDER, configured: false };
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new Error('BAD_THUNDER_SETTINGS'); }
  if (!validThunderSettings(parsed)) throw new Error('BAD_THUNDER_SETTINGS');
  return { ...parsed, configured: true };
}

export async function loadThunderSettings(db: Pick<Prisma.TransactionClient, 'setting'> = prisma) {
  const row = await db.setting.findUnique({ where: { key: THUNDER_KEY }, select: { value: true } });
  return parseThunderSettings(row?.value);
}

type Roll = (min: number, max: number) => number;

function choose(weights: number[], roll: Roll) {
  let n = roll(0, 100);
  if (!Number.isInteger(n) || n < 0 || n >= 100) throw new Error('INVALID_ROLL');
  return weights.findIndex(weight => (n -= weight) < 0);
}

export function drawThunder(settings: ThunderSettings, roll: Roll = randomInt) {
  if (!validThunderSettings(settings)) throw new Error('BAD_THUNDER_SETTINGS');
  const rank = choose(settings.weights, roll);
  const rarity = THUNDER_TIERS[rank];
  const cards = [rarity];
  // A strike changes the minimum only when that minimum occurs exactly once.
  const floor = rank < 2 ? rank + 1 : rank;
  cards.push(THUNDER_TIERS[floor]);
  while (cards.length < 4) cards.push(THUNDER_TIERS[roll(floor, THUNDER_TIERS.length)]);
  for (let i = 3; i > 0; i--) {
    const j = roll(0, i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return { cards, rarity };
}

export function strikeThunder(cards: readonly string[], settings: ThunderSettings, roll: Roll = randomInt) {
  if (!validThunderSettings(settings)) throw new Error('BAD_THUNDER_SETTINGS');
  const ranks = cards.map(card => THUNDER_TIERS.indexOf(card));
  const rank = Math.min(...ranks);
  if (cards.length !== 4 || rank < 0 || rank > 1 || ranks.filter(n => n === rank).length !== 1
      || !ranks.includes(rank + 1)) throw new Error('INVALID_STRIKE');
  const result = choose(rank === 0 ? [100 - settings.rescue, settings.rescue] : settings.bronze, roll);
  const next = [...cards];
  next[ranks.indexOf(rank)] = THUNDER_TIERS[result];
  return { cards: next, rarity: THUNDER_TIERS[result] };
}
