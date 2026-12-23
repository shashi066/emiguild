import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import { prisma } from '../../lib/prisma';
import { getVaultState } from '../../lib/lifecycle/server';
import { ensureArmoryDefaults } from '../../lib/armory';
import { getEffectiveSpinDate } from '../../lib/daily-spin';

const base = process.env.LIFECYCLE_TEST_URL;
// Run only against a disposable database and a dev server using that same database.
test('Vault and lifecycle API integration', { skip: !base }, async (t) => {
  assert.match(process.env.DATABASE_URL ?? '', /^file:.*lifecycle-test/);
  const prefix = `lifecycle-${Date.now()}`;
  const password = 'lifecycle-test-only';
  const hash = await bcrypt.hash(password, 4);
  const first = await prisma.user.create({ data: { name: 'Vault Test Player', email: `${prefix}@example.test`, password: hash, phone: '+919999999999' } });
  const other = await prisma.user.create({ data: { name: 'Other Player', email: `${prefix}-other@example.test`, password: hash } });
  const admin = await prisma.user.create({ data: { name: 'Preview Admin', email: `${prefix}-admin@example.test`, password: hash, role: 'ADMIN' } });
  async function login(email: string) {
    const csrf = await fetch(`${base}/api/auth/csrf`);
    let cookies = csrf.headers.getSetCookie().map((value) => value.split(';')[0]);
    const { csrfToken } = await csrf.json();
    const response = await fetch(`${base}/api/auth/callback/credentials`, {
      method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookies.join('; '), 'X-Auth-Return-Redirect': '1' },
      body: new URLSearchParams({ csrfToken, email, password, callbackUrl: `${base}/vault` }),
    });
    cookies = [...cookies, ...response.headers.getSetCookie().map((value) => value.split(';')[0])];
    assert.ok(cookies.some((value) => value.startsWith('authjs.session-token=')), `Login failed: ${response.status}`);
    return cookies.join('; ');
  }
  async function api(path: string, cookie = '', options: RequestInit = {}) {
    const response = await fetch(`${base}${path}`, { ...options, headers: { Cookie: cookie, ...options.headers } });
    return { response, body: await response.json() };
  }
  try {
    await ensureArmoryDefaults();
    const [playerCookie, adminCookie] = await Promise.all([login(first.email), login(admin.email)]);
    await t.test('authentication and admin authorization are enforced', async () => {
      for (const path of ['/api/vault', '/api/vault?history=1']) assert.equal((await api(path)).response.status, 401);
      assert.equal((await api('/api/vault/summary')).response.status, 401);
      assert.equal((await fetch(`${base}/api/admin/lifecycle/preview`)).status, 404);
      assert.equal((await api('/api/admin/lifecycle/settings', playerCookie)).response.status, 403);
      assert.equal((await api('/api/admin/lifecycle/settings')).response.status, 403);
      assert.equal((await api('/api/activity', '', { method: 'POST' })).response.status, 401);
      assert.equal((await api('/api/admin/lifecycle/test-email', playerCookie, { method: 'POST', headers: { Origin: base! } })).response.status, 403);
      assert.equal((await api('/api/cron/lifecycle/email')).response.status, 401);
      assert.equal((await api('/api/cron/lifecycle/email', '', { headers: { Authorization: 'Bearer wrong' } })).response.status, 401);
    });
    await t.test('authenticated pages render their entry points and unauthenticated Vault redirects', async () => {
      const redirect = await fetch(`${base}/vault`, { redirect: 'manual' });
      assert.ok([302, 303, 307, 308].includes(redirect.status));
      for (const [path, cookie, text] of [
        ['/vault', playerCookie, 'My Rewards'],
        ['/admin/lifecycle', adminCookie, 'Messaging / Mail'],
        ['/profile', playerCookie, 'My Rewards'],
      ]) {
        const response = await fetch(`${base}${path}`, { headers: { Cookie: cookie } });
        assert.equal(response.status, 200);
        assert.ok((await response.text()).includes(text));
      }
    });
    await t.test('mail settings save without dispatch; cross-origin requests and preview are blocked', async () => {
      const before = await prisma.lifecycleEmailDelivery.count();
      const save = (origin: string, body: unknown) => api('/api/admin/lifecycle/settings', adminCookie, { method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const settings = { emailDigest: false, comebackEmail: false };
      assert.equal((await save('https://other.test', settings)).response.status, 403);
      assert.equal((await save(base!, { ...settings, userId: first.id })).response.status, 400);
      assert.equal((await save(base!, settings)).response.status, 200);
      assert.deepEqual((await api('/api/admin/lifecycle/settings', adminCookie)).body, settings);
      assert.equal((await api('/api/admin/lifecycle/test-email', adminCookie, { method: 'POST', headers: { Origin: 'https://other.test' } })).response.status, 403);
      assert.equal((await api('/api/admin/lifecycle/test-email', adminCookie, { method: 'POST', headers: { Origin: base! } })).response.status, 503);
      if (process.env.CRON_SECRET) assert.equal((await api('/api/cron/lifecycle/email', '', { headers: { Authorization: 'Bearer ' + process.env.CRON_SECRET } })).response.status, 200);
      assert.equal(await prisma.lifecycleEmailDelivery.count(), before);
    });
    await t.test('website visits are authenticated, same-origin and server-throttled', async () => {
      const visit = (origin = base!) => api('/api/activity', playerCookie, { method: 'POST', headers: { Origin: origin } });
      assert.equal((await visit('https://other.test')).response.status, 403);
      assert.equal((await visit()).response.status, 200);
      const recorded = (await prisma.user.findUniqueOrThrow({ where: { id: first.id } })).lastWebsiteVisitAt;
      assert.ok(recorded);
      await visit();
      assert.deepEqual((await prisma.user.findUniqueOrThrow({ where: { id: first.id } })).lastWebsiteVisitAt, recorded);
    });
    const now = new Date();
    const expiry = new Date(now.getTime() + 3600000);
    await prisma.towerToken.create({ data: { userId: first.id, expiresAt: expiry } });
    await prisma.towerToken.createMany({ data: [
      { userId: first.id, expiresAt: now }, { userId: first.id, status: 'USED', expiresAt: expiry },
      { userId: other.id, expiresAt: expiry },
    ] });
    const ticket = await prisma.armoryTicket.create({ data: { userId: first.id, code: `${prefix}-ticket`, source: 'TOWER', expiresAt: expiry, rewardSnapshot: JSON.stringify({ rewardType: 'GAMING_TIME', description: '30 minutes gaming', value: 30 }) } });
    await prisma.armoryTicket.create({ data: { userId: first.id, code: `${prefix}-used`, status: 'REDEEMED', expiresAt: expiry, rewardSnapshot: '{}' } });
    await prisma.armoryTicket.createMany({ data: [
      { userId: first.id, code: `${prefix}-expired`, expiresAt: now, rewardSnapshot: '{}' },
      { userId: other.id, code: `${prefix}-private`, expiresAt: expiry, rewardSnapshot: '{}' },
      { userId: other.id, code: `${prefix}-old`, expiresAt: now, rewardSnapshot: '{}' },
    ] });
    await t.test('My Rewards separates live tickets from private, used and expired tickets', async () => {
      const result = await api(`/api/vault?userId=${other.id}`, playerCookie);
      assert.equal(result.response.status, 200);
      assert.equal(result.body.userId, first.id);
      assert.deepEqual(result.body.tickets.map((row: { id: string }) => row.id), [ticket.id]);
      assert.equal('code' in result.body.tickets[0], false);
      assert.equal(result.body.tickets[0].source, 'Tower');
      const history = await api(`/api/vault?history=1&userId=${other.id}`, playerCookie);
      assert.equal(history.response.status, 200);
      assert.equal(history.body.userId, first.id);
      assert.deepEqual(history.body.tickets.map((row: { status: string }) => row.status).sort(), ['EXPIRED', 'REDEEMED']);
      assert.ok(history.body.tickets.every((row: { code: string }) => !row.code));
      assert.match(history.response.headers.get('cache-control')!, /no-store/);
      const state = await getVaultState(first.id);
      assert.ok(state.items.some(row => row.kind === 'token'));
      assert.ok(state.items.some(row => row.kind === 'forge'), 'The first daily Ascension draw needs no token');
      assert.match(result.response.headers.get('cache-control')!, /no-store/);
    });
    await t.test('Vault summary is session scoped and compact', async () => {
      const result = await api(`/api/vault/summary?userId=${other.id}`, playerCookie);
      assert.equal(result.response.status, 200);
      assert.equal(result.body.pendingCount, 1);
      assert.match(result.response.headers.get('cache-control')!, /no-store/);
      assert.deepEqual(Object.keys(result.body), ['pendingCount']);
    });
    await t.test('concurrent daily spins create one immutable reward despite legacy 100 retries', async () => {
      for (const [key, value] of [['daily_spin_retries_enabled', 'true'], ['daily_spin_max_retries', '100']]) {
        await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
      }
      await prisma.lootItem.create({ data: { id: `${prefix}-spin-loot`, name: 'Common test reward', rarity: 'COMMON', weight: 1 } });
      const cookie = await login(other.email);
      const before = await api('/api/daily-spin', cookie);
      assert.equal(before.body.canSpin, true); assert.equal(before.body.remainingRetries, 0);
      const spin = (requestId: string) => api('/api/daily-spin', cookie, {
        method: 'POST', headers: { Origin: new URL(base!).origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, spinDate: before.body.spinDate }),
      });
      const responses = await Promise.all(Array.from({ length: 6 }, (_, i) => spin(prefix + '-spin-' + i)));
      // Distinct retries recover the saved result and never grant another spin.
      assert.equal(responses.filter(result => !result.body.recovered).length, 1);
      const persisted = await prisma.userDailySpin.findMany({ where: { userId: other.id } });
      assert.equal(persisted.length, 1); assert.equal(persisted[0].attempts, 1);
      for (const result of responses) {
        assert.equal(result.response.status, 200);
        assert.equal(result.body.spinRecord.id, persisted[0].id);
        assert.deepEqual(result.body.reward, responses[0].body.reward);
        assert.equal(result.body.streak.current, 1);
        assert.equal(result.body.remainingRetries, 0);
      }
      assert.deepEqual((await spin(prefix + '-spin-0')).body, responses[0].body);
      assert.deepEqual(await prisma.userDailySpin.findMany({ where: { userId: other.id } }), persisted);
      assert.equal((await api('/api/daily-spin', cookie)).body.canSpin, false);
      const vault = await getVaultState(other.id);
      assert.equal(vault.games.find(row => row.id === 'spin')?.summary, 'Today’s spin used');
    });
    await t.test('disabled games and exhausted attempts do not appear as playable items', async () => {
      await prisma.setting.upsert({ where: { key: 'armory_enabled' }, create: { key: 'armory_enabled', value: 'false', label: 'Test' }, update: { value: 'false' } });
      await prisma.setting.upsert({ where: { key: 'tower_enabled' }, create: { key: 'tower_enabled', value: 'false', label: 'Test' }, update: { value: 'false' } });
      await prisma.lootItem.create({ data: { id: `${prefix}-loot`, name: 'Test reward', weight: 1 } });
      await prisma.userDailySpin.create({ data: { userId: first.id, spinDate: getEffectiveSpinDate().spinDate, attempts: 100 } });
      const state = await getVaultState(first.id);
      assert.equal(state.items.some((row) => ['forge', 'token', 'spin'].includes(row.kind)), false);
      assert.equal(state.items.some((row) => row.kind === 'reward'), true);
      await prisma.armoryTicket.update({ where: { id: ticket.id }, data: { status: 'REDEEMED' } });
      const refreshed = await api('/api/vault', playerCookie);
      assert.deepEqual(refreshed.body.tickets, []);
      assert.equal((await api('/api/vault/summary', playerCookie)).body.pendingCount, 0);

    });
  } finally {
    await prisma.rewardReceipt.deleteMany({ where: { actorId: other.id, operation: 'DAILY_SPIN' } });
    await prisma.user.deleteMany({ where: { id: { in: [first.id, other.id, admin.id] } } });
    await prisma.lootItem.deleteMany({ where: { id: { in: [`${prefix}-loot`, `${prefix}-spin-loot`] } } });
    await prisma.setting.updateMany({ where: { key: { in: ['armory_enabled', 'tower_enabled'] } }, data: { value: 'true' } });
    await prisma.setting.deleteMany({ where: { key: { in: ['lifecycle_comeback_email', 'lifecycle_email_digest', 'daily_spin_retries_enabled', 'daily_spin_max_retries'] } } });
    await prisma.$disconnect();
  }
});
