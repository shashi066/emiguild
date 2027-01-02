import assert from 'node:assert/strict';
import test from 'node:test';
import type { Prisma } from '@prisma/client';

test('Balloon Pump admin status and activity', async t => {
  const configuredEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_URL: 'file:balloon-pump-route-test.db',
    AUTH_SECRET: 'balloon-pump-test-fixture',
    SIGNAL_RELAY_LOCAL_PILOT: '0',
  };
  const originalEnv = process.env;
  process.env = configuredEnv;
  t.after(() => { process.env = originalEnv; });

  const adminSession = { user: { id: 'balloon-fixture-user', role: 'ADMIN' } };
  let session: typeof adminSession | null = adminSession;
  let currentRole: 'ADMIN' | 'USER' | null = 'ADMIN';
  let enabled = true;
  const member = { id: 'player-id', name: 'Example player', email: 'player@example.test' };
  const lastPlayedAt = new Date('2027-01-02T18:29:00.000Z');
  const participant = { ...member, rounds: 2, lastPlayedAt: lastPlayedAt.toISOString() };
  const findUser = t.mock.fn(async () => currentRole ? { id: adminSession.user.id, role: currentRole } : null);
  const findSetting = t.mock.fn(async () => ({ value: String(enabled) }));
  const queryActivity = t.mock.fn(async ({ where }: Prisma.SignalRelayRunGroupByArgs) => where?.day === '2027-01-02'
    ? [{ userId: member.id, _count: { userId: 2 }, _max: { startedAt: lastPlayedAt } }]
    : []);
  const findParticipants = t.mock.fn(async () => [member]);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-02T18:29:59.999Z') });

  require('../../auth');
  const authModule = require.cache[require.resolve('../../auth')]!;
  const prismaModule = require.cache[require.resolve('../../lib/prisma')]!;
  const originalAuth = authModule.exports;
  const originalPrisma = prismaModule.exports;
  authModule.exports = { auth: async () => session };
  prismaModule.exports = {
    prisma: {
      user: { findUnique: findUser, findMany: findParticipants },
      setting: { findUnique: findSetting },
      signalRelayRun: { groupBy: queryActivity },
    },
  };
  t.after(() => {
    authModule.exports = originalAuth;
    prismaModule.exports = originalPrisma;
  });

  const { GET } = require('../../app/api/admin/balloon-pump/route') as typeof import('../../app/api/admin/balloon-pump/route');
  async function getBody(status: number) {
    const response = await GET();
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return response.json();
  }

  await t.test('refuses anonymous sessions and sessions whose current account is not an admin', async () => {
    session = null;
    assert.deepEqual(await getBody(403), { error: 'Forbidden' });
    assert.equal(findUser.mock.callCount(), 0);

    session = adminSession;
    for (const role of ['USER', null] as const) {
      currentRole = role;
      assert.deepEqual(await getBody(403), { error: 'Forbidden', code: 'FORBIDDEN' });
    }
    assert.equal(findUser.mock.callCount(), 2);
    assert.equal(findSetting.mock.callCount(), 0);
    assert.equal(queryActivity.mock.callCount(), 0);
    assert.equal(findParticipants.mock.callCount(), 0);
  });

  await t.test('returns today’s participants for a configured game even while it is paused', async () => {
    currentRole = 'ADMIN';
    const activity = { date: '2027-01-02', participants: [participant], hasMore: false };
    for (const gameIsOpen of [true, false]) {
      enabled = gameIsOpen;
      assert.deepEqual(await getBody(200), { configured: true, enabled, activity });
    }
    assert.equal(queryActivity.mock.callCount(), 2);
  });

  await t.test('switches to an empty new day exactly at midnight IST', async () => {
    t.mock.timers.setTime(Date.parse('2027-01-02T18:30:00.000Z'));
    assert.deepEqual(await getBody(200), {
      configured: true, enabled: false, activity: { date: '2027-01-03', participants: [], hasMore: false },
    });
    assert.equal(findParticipants.mock.callCount(), 2);
  });

  await t.test('keeps the game status available when the activity query fails', async subtest => {
    enabled = true;
    const queryError = new Error('Analytics database unavailable');
    queryActivity.mock.mockImplementationOnce(async () => { throw queryError; });
    const log = subtest.mock.method(console, 'error', () => {});

    assert.deepEqual(await getBody(200), { configured: true, enabled: true, activity: null });
    assert.equal(log.mock.callCount(), 1);
  });

  await t.test('skips activity and settings queries when the game is unconfigured', async () => {
    delete process.env.AUTH_SECRET;
    const previousActivityQueries = queryActivity.mock.callCount();
    const previousSettingQueries = findSetting.mock.callCount();

    assert.deepEqual(await getBody(200), { configured: false, enabled: false, activity: null });
    assert.equal(queryActivity.mock.callCount(), previousActivityQueries);
    assert.equal(findSetting.mock.callCount(), previousSettingQueries);
  });
});
