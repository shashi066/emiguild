import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBalloonPumpAnalyticsQuery } from '../../lib/analytics/balloon-pump';

test('maps new players to exact Day 1 and Day 7 IST dates', () => {
  const before = buildBalloonPumpAnalyticsQuery(new Date('2026-01-01T18:29:59.999Z'));
  const after = buildBalloonPumpAnalyticsQuery(new Date('2026-01-01T18:30:00.000Z'));

  assert.deepEqual(before.values.slice(0, 3), [
    'balloon_bonus_2025-12-02',
    'balloon_bonus_2025-12-03',
    'balloon_bonus_2025-12-09',
  ]);
  assert.deepEqual(after.values.slice(0, 3), [
    'balloon_bonus_2025-12-03',
    'balloon_bonus_2025-12-04',
    'balloon_bonus_2025-12-10',
  ]);
  assert.deepEqual(after.values.slice(87, 90), [
    'balloon_bonus_2026-01-01',
    'balloon_bonus_2026-01-02',
    'balloon_bonus_2026-01-08',
  ]);
  assert.deepEqual(after.values.slice(-2), [
    'balloon_bonus_2026-01-02',
    'balloon_bonus_2026-01-02',
  ]);
  assert.ok(!after.values.some(value => typeof value === 'string' && value.startsWith('balloon_feedback_')));
});
