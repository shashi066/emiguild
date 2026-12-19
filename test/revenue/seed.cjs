const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

assert.match(process.env.DATABASE_URL || '', /^file:.*\/emiguild-revenue-[^/]+\/revenue\.db$/);
const db = new PrismaClient();
async function seed() {
  const password = await bcrypt.hash(process.env.REVENUE_TEST_PASSWORD, 10);
  await db.user.create({ data: { name: 'Fixture Admin', email: 'admin@example.test', password, role: 'ADMIN' } });
  const player = await db.user.create({ data: { name: 'Fixture Player', email: 'player@example.test', password } });
  const station = await db.station.create({ data: { name: 'Fixture Station', description: 'Test', specs: 'Test', hourlyRate: 500 } });
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  for (const [startTime, endTime, totalPrice] of [['13:00', '14:00', 453], ['14:00', '15:00', 380]]) {
    await db.booking.create({ data: {
      userId: player.id, stationId: station.id, date, startTime, endTime, duration: 1,
      totalPrice, status: 'CONFIRMED', paymentStatus: 'PAID',
    } });
  }
}
seed().finally(() => db.$disconnect());
