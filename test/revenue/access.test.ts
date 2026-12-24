// Run from the repo root with the SQLite Prisma client:
// node --import tsx --test test/revenue/access.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Session } from 'next-auth';
import nodemailer from 'nodemailer';

const folder = mkdtempSync(join(tmpdir(), 'emiguild-revenue-'));
writeFileSync(join(folder, 'access.db'), '', { flag: 'wx' });
const url = 'file:' + join(folder, 'access.db').replaceAll('\\', '/');
Object.assign(process.env, {
  DATABASE_URL: url, DIRECT_URL: url, AUTH_SECRET: randomUUID(), NODE_ENV: 'test',
  ADMIN_NOTIFY_EMAIL: 'owner@example.test', GMAIL_USER: 'sender@example.test', GMAIL_APP_PASSWORD: 'dummy',
});
execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema=prisma/schema.prisma', '--skip-generate']);

// Load database consumers only after setting the disposable datasource.
const { prisma } = require('../../lib/prisma') as typeof import('../../lib/prisma');
const { revenueAccessAction: act, hasRevenueAccess: allowed } = require('../../lib/revenue-access') as typeof import('../../lib/revenue-access');
const { revokeRevenueAccess } = require('../../lib/revenue-revoke') as typeof import('../../lib/revenue-revoke');
const codes: string[] = [];
let mailDown = false;
const original = nodemailer.createTransport;
nodemailer.createTransport = (() => ({
  async sendMail(message: { from: string; to: string; text: string }) {
    assert.equal(message.to, 'sender@example.test');
    assert.equal(message.from, '"EmiGuild" <sender@example.test>');
    assert.ok(!('cc' in message) && !('bcc' in message));
    if (mailDown) throw new Error('Offline');
    const code = message.text.match(/\b\d{6}\b/)?.[0];
    assert.ok(code);
    codes.push(code);
    return { accepted: [message.to] };
  },
})) as unknown as typeof original;
after(async () => {
  nodemailer.createTransport = original;
  await prisma.$disconnect();
  rmSync(folder, { recursive: true, force: true });
});

const minute = 60_000;
const latest = () => codes[codes.length - 1];
const login = (id: string): Session => ({
  user: { role: 'ADMIN', id, revenueSessionId: randomUUID() }, expires: new Date(Date.now() + 3_600_000).toISOString(),
});
async function admin() {
  const user = await prisma.user.create({ data: {
    name: 'Fixture', email: randomUUID() + '@example.test', role: 'ADMIN', password: 'unused',
  } });
  return login(user.id);
}

test('simultaneous requests send once, codes are single-use and bound to the login, sign-out revokes', async () => {
  const s = await admin();
  const other = login(s.user.id);
  const before = codes.length;
  const sent = await Promise.all([act(s, 'request'), act(s, 'request')]);
  assert.deepEqual(sent.map(r => r.status).sort(), [200, 429]);
  assert.equal(codes.length, before + 1);
  assert.equal((await act(other, 'verify', latest())).status, 400);
  const attempts = await Promise.all([act(s, 'verify', latest()), act(s, 'verify', latest())]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  assert.equal((await act(s, 'verify', '000000')).status, 409);
  assert.equal(await allowed(other), false);
  assert.equal(await allowed(s), true);
  await revokeRevenueAccess(s.user.id, s.user.revenueSessionId!);
  assert.equal(await allowed(s), false);
});

test('OTP, inactivity and absolute limits expire and a new request prunes stale logins', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const s = await admin();
  await act(s, 'request');
  now += 5 * minute;
  assert.equal((await act(s, 'verify', latest())).status, 400);
  const other = login(s.user.id);
  await act(other, 'request');
  assert.equal(await prisma.revenueAccess.count({ where: { userId: s.user.id } }), 1);
  assert.equal((await act(other, 'verify', latest())).body.unlocked, true);
  now += 3 * minute;
  assert.equal((await act(other, 'activity')).body.unlocked, false);
  await act(other, 'request');
  await act(other, 'verify', latest());
  for (let i = 1; i <= 5; i++) {
    now += 2 * minute;
    assert.equal((await act(other, 'activity')).body.unlocked, i < 5);
  }
  assert.equal(await allowed(other), false);
});

test('batched activity uses last input, cannot shorten another tab’s grant or revive expired access', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const s = await admin();
  await act(s, 'request');
  await act(s, 'verify', latest());
  now += 90000;
  const expected = now + 179000;
  const first = await act(s, 'activity', undefined, 1000);
  assert.ok(first.body.unlocked);
  assert.equal(first.body.idleExpiresAt, expected);
  now += 10000;
  const late = await act(s, 'activity', undefined, 30000);
  assert.ok(late.body.unlocked);
  assert.equal(late.body.idleExpiresAt, expected);
  now = expected;
  assert.equal((await act(s, 'activity', undefined, 1000)).body.unlocked, false);
});

test('cooldown, rolling send budget and failure lockout span logins and resends', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const s = await admin();
  const other = login(s.user.id);
  for (let i = 0; i < 5; i++) {
    assert.equal((await act(s, 'request')).status, 200);
    assert.equal((await act(other, 'request')).status, 429);
    now += minute;
  }
  assert.equal((await act(other, 'request')).status, 429);
  now += 10 * minute;
  assert.equal((await act(s, 'request')).status, 200);
  const wrong = () => latest() === '000000' ? '111111' : '000000';
  for (let i = 0; i < 4; i++) assert.equal((await act(s, 'verify', wrong())).status, 400);
  now += minute;
  assert.equal((await act(other, 'request')).status, 200);
  assert.equal((await act(other, 'verify', wrong())).status, 429);
  assert.equal((await act(other, 'verify', latest())).status, 429);
  now += 14 * minute;
  assert.equal((await act(s, 'request')).status, 429);
  now += minute;
  assert.equal((await act(s, 'request')).status, 200);
});

test('different admins use only the business mailbox regardless of booking recipients', async () => {
  const original = process.env.ADMIN_NOTIFY_EMAIL;
  try {
    for (const recipients of ['', 'staff@example.test,manager@example.test']) {
      process.env.ADMIN_NOTIFY_EMAIL = recipients;
      const s = await admin();
      const sent = await act(s, 'request');
      assert.equal(sent.status, 200);
      assert.equal(sent.body.maskedEmail, 's***@example.test');
      assert.equal((await act(s, 'verify', latest())).status, 200);
      assert.equal(await allowed(s), true);
    }
  } finally { process.env.ADMIN_NOTIFY_EMAIL = original; }
});

test('failed delivery, missing sender credentials and stale admin roles fail closed', async () => {
  const s = await admin();
  mailDown = true;
  try {
    assert.equal((await act(s, 'request')).status, 503);
    assert.equal(await prisma.revenueAccess.count({ where: { userId: s.user.id } }), 0);
  } finally { mailDown = false; }
  const other = await admin();
  await act(other, 'request');
  await act(other, 'verify', latest());
  assert.equal(await allowed(other), true);
  process.env.GMAIL_APP_PASSWORD = '';
  try { assert.equal(await allowed(other), false); }
  finally { process.env.GMAIL_APP_PASSWORD = 'dummy'; }
  process.env.GMAIL_USER = 'sender@example.test,manager@example.test';
  try { assert.equal((await act(other, 'request')).status, 503); }
  finally { process.env.GMAIL_USER = 'sender@example.test'; }
  await prisma.user.update({ where: { id: other.user.id }, data: { role: 'USER' } });
  assert.equal(await allowed(other), false);
  assert.equal((await act(other, 'activity')).status, 403);
});
