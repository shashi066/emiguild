import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '../../lib/prisma';
import { getMyRewards, parseRewardsCursor } from '../../lib/my-rewards';
import { generateMineBoard, MINE_RULES } from '../../lib/guess-36-mines-rules';

test('history cursors reject malformed or oversized keys', () => {
  for (const value of ['', '123', '123:abc:def', '0:' + 'a'.repeat(129), 'abc:123']) {
    assert.equal(parseRewardsCursor(value), null);
  }
  assert.deepEqual(parseRewardsCursor('123:abc-123'), { claimedAt: new Date(123), id: 'abc-123' });
});

test('My Rewards scopes tickets, omits codes, and pages expired or redeemed rewards without duplicates', {
  skip: !process.env.LIFECYCLE_DB_TESTS,
}, async t => {
  assert.match(process.env.DATABASE_URL ?? '', /^file:.*lifecycle-test/);
  const now = new Date('2026-12-14T02:00:00Z');
  const member = () => prisma.user.create({ data: {
    name: 'Rewards test', email: randomUUID() + '@example.test', password: 'fixture',
  } });
  const player = await member();
  const other = await member();
  t.after(async () => {
    await prisma.user.deleteMany({ where: { id: { in: [player.id, other.id] } } });
  });
  const ticket = (source: string, offset: number) => ({
    userId: player.id, source, code: randomUUID(), claimedAt: now,
    expiresAt: new Date(now.getTime() + offset),
    rewardSnapshot: JSON.stringify({ description: '15 Minutes Gaming', gamingMinutes: 15 }),
  });
  const pump = ticket('SIGNAL_RELAY', 10000);
  await prisma.armoryTicket.createMany({ data: [
    { ...ticket('TOWER', 5000), userId: other.id },
    { ...ticket('ARMORY', -1), userId: other.id },
    ticket('ARMORY', 20000), ticket('TOWER', 30000), ticket('GUESS_36', 40000), pump,
    { ...ticket('TOWER', 50000), status: 'REDEEMED', redeemedAt: now },
    ...Array.from({ length: 21 }, (_, i) => ticket('ARMORY', -i)),
  ] });
  const available = await getMyRewards(player.id, false, null, now);
  assert.equal(available.settlementFailed, false);
  assert.deepEqual(available.tickets.map(row => row.source), ['Balloon Pump', 'Artifacts', 'Tower', 'Guess 36']);
  assert.ok(available.tickets.every(ticket => !('code' in ticket)));
  assert.ok(available.tickets.every(row => row.title === '15 Minutes Gaming' && row.status === 'UNUSED'));
  assert.equal(available.nextCursor, null);
  const first = await getMyRewards(player.id, true, null, now);
  assert.equal(first.tickets.length, 20);
  assert.ok(first.nextCursor);
  const next = await getMyRewards(player.id, true, parseRewardsCursor(first.nextCursor), now);
  assert.equal(next.nextCursor, null);
  const history = [...first.tickets, ...next.tickets];
  assert.equal(history.length, 22);
  assert.equal(new Set(history.map(row => row.id)).size, 22);
  assert.equal(history.filter(row => row.status === 'REDEEMED').length, 1);
  assert.equal(history.filter(row => row.status === 'EXPIRED').length, 21);
  assert.ok(history.every(row => !('code' in row)));
});

test('opening My Rewards settles an overdue Guess 36 win once, history alone does not', {
  skip: !process.env.LIFECYCLE_DB_TESTS,
}, async t => {
  assert.match(process.env.DATABASE_URL ?? '', /^file:.*lifecycle-test/);
  const now = new Date('2098-04-24T02:00:00Z');
  const player = await prisma.user.create({ data: {
    name: 'Rewards test', email: randomUUID() + '@example.test', password: 'fixture',
  } });
  t.after(async () => { await prisma.user.delete({ where: { id: player.id } }); });
  const round = await prisma.guess36Round.create({ data: { roundDate: '2098-04-24' } });
  t.after(async () => { await prisma.guess36Round.delete({ where: { id: round.id } }); });
  await prisma.guess36Entry.create({ data: {
    userId: player.id, roundId: round.id, gameMode: 'MINES', attemptKey: 'TOKEN:fixture',
    mineBoard: JSON.stringify(generateMineBoard(max => max - 1)), mineRevealed: '[0]',
    mineStatus: 'ACTIVE', mineRules: JSON.stringify(MINE_RULES),
    mineStartedAt: new Date(now.getTime() - 90000), mineExpiresAt: now,
  } });
  await getMyRewards(player.id, true, null, now);
  assert.equal(await prisma.armoryTicket.count({ where: { userId: player.id } }), 0);
  const first = await getMyRewards(player.id, false, null, now);
  assert.equal(first.settlementFailed, false);
  assert.equal(first.tickets.length, 1);
  assert.equal(first.tickets[0].source, 'Guess 36');
  assert.equal(first.tickets[0].title, '15 Minutes Gaming');
  assert.deepEqual((await getMyRewards(player.id, false, null, now)).tickets, first.tickets);
});
