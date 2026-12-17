import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import bcrypt from 'bcryptjs';
import { prisma } from '../../lib/prisma';
import { getSignalRelayPilotSecret } from '../../lib/signal-relay-pilot';

async function seed() {
  const url = process.env.DATABASE_URL;
  assert.ok(getSignalRelayPilotSecret(), 'Expected the isolated Balloon Pump database.');
  assert.equal(url, process.env.SIGNAL_RELAY_TEST_DATABASE_URL);

  if (process.env.SIGNAL_RELAY_IMPORT_LOCAL_ADMIN === '1') {
    const { id, name, email, password, role } = JSON.parse(readFileSync(0, 'utf8')) as Record<string, unknown>;
    if (typeof id !== 'string' || !id || typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string' || role !== 'ADMIN' || !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(password)) {
      throw new Error('Invalid local administrator fixture.');
    }
    const admin = await prisma.user.create({ data: { id, name, email, password, role } });
    return;
  }

  const email = process.env.SIGNAL_RELAY_PLAYER_EMAIL;
  const password = process.env.SIGNAL_RELAY_PLAYER_PASSWORD;
  assert.equal(email, 'signal-player@example.test');
  assert.ok(typeof password === 'string' && password.startsWith('Pilot-'));
  const player = await prisma.user.create({
    data: { name: 'Signal Relay Pilot Player', email, password: await bcrypt.hash(password, 12) },
  });
  if (process.env.SIGNAL_RELAY_BROWSER_TEST === '1') {
    await prisma.station.create({ data: {
      id: 'vr-test', name: 'PSVR2', bookingProfile: 'PSVR2', hourlyRate: 600,
      description: 'VR fixture', specs: 'PSVR2',
      psvr2Rates: JSON.stringify({ trial: 150, standard: 300, extended: 600 }),
    } });
    const expiresAt = new Date(Date.now() + 3600000);
    await prisma.setting.upsert({ where: { key: 'guess_36_mines_enabled' }, create: { key: 'guess_36_mines_enabled', value: 'true' }, update: { value: 'true' } });
    await prisma.towerToken.create({ data: { userId: player.id, expiresAt } });
    await prisma.guess36Token.create({ data: { userId: player.id, earnedAt: new Date(), expiresAt, source: 'ADMIN', sourceRefId: 'home-browser-guess' } });
    await prisma.lootItem.create({ data: { name: 'Browser Spin Reward', weight: 1 } });
    const adminEmail = process.env.SIGNAL_RELAY_ADMIN_EMAIL;
    const adminPassword = process.env.SIGNAL_RELAY_ADMIN_PASSWORD;
    assert.equal(adminEmail, 'signal-admin@example.test');
    assert.ok(typeof adminPassword === 'string' && adminPassword.startsWith('Pilot-'));
    const admin = await prisma.user.create({
      data: { name: 'Balloon Pump Staff Fixture', email: adminEmail, password: await bcrypt.hash(adminPassword, 12), role: 'ADMIN' },
    });
    const lossPlayer = await prisma.user.create({
      data: { name: 'Signal Relay Loss Fixture', email: 'signal-loss@example.test', password: player.password },
    });
    await prisma.user.create({
      data: { name: 'Balloon Pump Zero Balance Fixture', email: 'signal-zero-balance@example.test', password: player.password },
    });
  }
}

seed().catch(error => {
  console.error(process.env.SIGNAL_RELAY_IMPORT_LOCAL_ADMIN === '1' ? 'Could not seed the disposable admin preview.' : error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
