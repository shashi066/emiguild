import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';

test('groups today’s actual rounds by player, newest first, including staff who played', async t => {
  const folder = mkdtempSync(resolve('prisma', 'balloon-analytics-test-'));
  const databaseFile = join(folder, 'analytics.db');
  const databaseUrl = `file:./${basename(folder)}/analytics.db`;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = databaseUrl;
  let disconnect: (() => Promise<void>) | undefined;
  t.after(async () => {
    await disconnect?.();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    rmSync(databaseFile, { force: true });
    rmdirSync(folder);
  });
  writeFileSync(databaseFile, '', { flag: 'wx' });
  execFileSync(process.execPath, [
    'node_modules/prisma/build/index.js', 'db', 'push', '--schema=prisma/schema.prisma', '--skip-generate',
  ], { env: { ...process.env, DATABASE_URL: databaseUrl } });

  const { prisma } = require('../../lib/prisma') as typeof import('../../lib/prisma');
  const { getBalloonPumpAnalytics } = require('../../lib/analytics/balloon-pump') as typeof import('../../lib/analytics/balloon-pump');
  disconnect = () => prisma.$disconnect();
  const makeUser = (id: string, role: string) => ({
    id, name: id, email: id + '@example.test', password: 'test-only', role,
  });
  const player = makeUser('player', 'USER');
  const admin = makeUser('operator', 'ADMIN');
  const yesterdayOnly = makeUser('yesterday', 'USER');
  await prisma.user.createMany({ data: [player, admin, yesterdayOnly] });

  const day = '2027-01-02';
  const now = new Date('2027-01-02T18:29:59.999Z');
  const round = (id: string, userId: string, date: string, startedAt: string, status: string) => ({
    id, userId, day: date, status, version: 1, stage: 0, startedAt: new Date(startedAt),
    expiresAt: now, settlesAt: now, commitment: 'unused', serverSeed: 'unused', clientSeed: 'unused', rulesSnapshot: '{}',
  });
  const latestPlayerRound = '2027-01-02T18:29:00.000Z';
  const latestAdminRound = '2027-01-02T11:00:00.000Z';
  await prisma.signalRelayRun.createMany({ data: [
    round('p1', player.id, day, '2027-01-01T18:30:00.000Z', 'LOST'),
    round('p2', player.id, day, latestPlayerRound, 'ACTIVE'),
    round('a1', admin.id, day, latestAdminRound, 'KEPT'),
    round('old1', player.id, '2027-01-01', '2027-01-01T18:29:59.999Z', 'KEPT'),
    round('old2', yesterdayOnly.id, '2027-01-01', '2027-01-01T18:29:59.999Z', 'KEPT'),
  ] });
  assert.deepEqual(await getBalloonPumpAnalytics(now), {
    date: day,
    participants: [
      { id: player.id, name: player.name, email: player.email, rounds: 2, lastPlayedAt: latestPlayerRound },
      { id: admin.id, name: admin.name, email: admin.email, rounds: 1, lastPlayedAt: latestAdminRound },
    ],
    hasMore: false,
  });
  assert.deepEqual(await getBalloonPumpAnalytics(new Date('2027-01-02T18:30:00.000Z')), {
    date: '2027-01-03', participants: [], hasMore: false,
  });

  const otherPlayers = Array.from({ length: 199 }, (_, index) => makeUser('other-' + String(index + 1).padStart(3, '0'), 'USER'));
  await prisma.user.createMany({ data: otherPlayers });
  await prisma.signalRelayRun.createMany({ data: otherPlayers.map(user => round(
    'round-' + user.id, user.id, day, '2027-01-02T08:00:00.000Z', 'LOST',
  )) });
  const limited = await getBalloonPumpAnalytics(now);
  assert.equal(limited.participants.length, 200);
  assert.equal(limited.hasMore, true);
  assert.equal(limited.participants[0].id, player.id);
  assert.equal(limited.participants[1].id, admin.id);
  assert.equal(limited.participants.at(-1)?.id, 'other-198');
});
