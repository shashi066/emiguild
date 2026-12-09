import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { getAdminRevenue } from '../../lib/admin-revenue';
import { awardPlayTime, getCounterPlayTime, getPlayTimeBalance, redeemCounterPlayTime } from '../../lib/play-time';
import { soloGamingAmountDue } from '../../lib/play-time-types';
import { prisma } from '../../lib/prisma';

const url = process.env.DATABASE_URL ?? '';
if (url !== process.env.NOVEMBER_TEST_DATABASE_URL || !/november-test|\/emiguild_november_[a-z0-9_]+(?:\?|$)/.test(url)) {
  throw new Error('Use the explicitly named disposable November database.');
}
after(() => prisma.$disconnect());

test('Solo minutes share their IST day expiry and are spent earliest-first at the counter', async () => {
  const at = (value: string) => new Date(value + '+05:30');
  const first = at('2026-12-08T17:00:00');
  const second = at('2026-12-08T18:00:00');
  const next = at('2026-12-09T17:00:00');
  const cutoff = at('2026-12-10T00:00:00');
  const owner = await prisma.user.create({ data: { name: 'Solo Player', email: `${randomUUID()}@example.test`, password: 'fixture' } });
  const admin = await prisma.user.create({ data: { name: 'Counter Staff', email: `${randomUUID()}@example.test`, password: 'fixture', role: 'ADMIN' } });
  const station = await prisma.station.create({ data: { name: 'Solo PS5', description: 'Fixture', specs: 'PS5', hourlyRate: 150 } });
  const booking = (extraControllers = 0) => prisma.booking.create({ data: {
    userId: owner.id, stationId: station.id, date: '2026-12-09', startTime: '17:00', endTime: '18:00',
    duration: 1, totalPrice: 150, status: 'CHECKED_IN', extraControllers,
  } });

  const credit = (source: 'TOWER' | 'GUESS_36', minutes: number, earnedAt: Date) =>
    awardPlayTime(prisma, { userId: owner.id, source, sourceRefId: randomUUID(), minutes, earnedAt });
  const earlier = await credit('TOWER', 10, first);
  await credit('GUESS_36', 20, second);
  assert.deepEqual(await getPlayTimeBalance(owner.id, second), {
    minutes: 30,
    buckets: [{ minutes: 30, expiresAt: cutoff.toISOString() }],
  });
  await credit('TOWER', 40, next);
  assert.equal((await getPlayTimeBalance(owner.id, cutoff)).minutes, 40);
  assert.equal((await getPlayTimeBalance(admin.id, next)).minutes, 0);

  const session = await booking();
  const squad = await booking(1);
  const clock = () => next;
  await assert.rejects(redeemCounterPlayTime(owner.id, session.id, 15, clock), { code: 'FORBIDDEN' });
  await assert.rejects(redeemCounterPlayTime(admin.id, squad.id, 15, clock), { code: 'PLAY_TIME_INELIGIBLE' });
  const quote = await getCounterPlayTime(session.id, next);
  assert.equal(quote.maxMinutes, 60);
  assert.equal(quote.usedMinutes, 0);
  assert.equal(quote.originalGamingCharge, 150);
  assert.equal(quote.gamingAmountDue, 150);
  const settlement = await redeemCounterPlayTime(admin.id, session.id, 15, clock);
  assert.equal(settlement.usedMinutes, 15);
  assert.equal(settlement.maxMinutes, 0);
  assert.equal(settlement.sessionMinutes, 60);
  assert.equal(settlement.originalGamingCharge, 150);
  assert.equal(settlement.soloDiscount, 37);
  assert.equal(settlement.gamingAmountDue, soloGamingAmountDue(150, 60, 15));
  assert.equal(settlement.minutes, 55);
  assert.deepEqual(await getCounterPlayTime(session.id, next), settlement);
  assert.deepEqual(await redeemCounterPlayTime(admin.id, session.id, 15, clock), settlement);
  await assert.rejects(redeemCounterPlayTime(admin.id, session.id, 16, clock), { code: 'PLAY_TIME_USED' });
  assert.equal((await prisma.playTimeCredit.findUniqueOrThrow({ where: { id: earlier.id } })).remaining, 0);
  assert.equal((await getPlayTimeBalance(owner.id, next)).minutes, 55);
  assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: session.id } })).totalPrice, 113);

  const competing = await Promise.all([booking(), booking()]);
  const outcomes = await Promise.allSettled(competing.map(row => redeemCounterPlayTime(admin.id, row.id, 30, clock)));
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  const denied = outcomes.find(result => result.status === 'rejected');
  assert.equal(denied?.reason.code, 'PLAY_TIME_BALANCE');
  assert.equal((await getPlayTimeBalance(owner.id, next)).minutes, 25);
  assert.equal(await prisma.playTimeRedemption.count({ where: { userId: owner.id } }), 2);
});

test('counter checkout protects existing payments and reports the net charge without rewriting manual redemptions', async () => {
  const now = new Date('2031-01-09T17:00:00+05:30');
  const date = '2031-01-09';
  const clock = () => now;
  const owner = await prisma.user.create({ data: { name: 'Solo Player', email: `${randomUUID()}@example.test`, password: 'fixture' } });
  const admin = await prisma.user.create({ data: { name: 'Counter Staff', email: `${randomUUID()}@example.test`, password: 'fixture', role: 'ADMIN' } });
  const station = await prisma.station.create({ data: { name: 'Solo PS5', description: 'Fixture', specs: 'PS5', hourlyRate: 150 } });
  const createBooking = (data: { paymentStatus?: string; razorpayOrderId?: string; razorpayPaymentId?: string } = {}) => prisma.booking.create({ data: {
    userId: owner.id, stationId: station.id, date, startTime: '17:00', endTime: '18:00',
    duration: 1, totalPrice: 150, status: 'CHECKED_IN', ...data,
  } });

  await awardPlayTime(prisma, { userId: owner.id, source: 'TOWER', sourceRefId: randomUUID(), minutes: 60, earnedAt: now });
  const guardedBookings = await Promise.all([
    createBooking({ paymentStatus: 'PAID' }),
    createBooking({ razorpayOrderId: 'order_fixture' }),
    createBooking({ razorpayPaymentId: 'pay_fixture' }),
  ]);
  for (const booking of guardedBookings) {
    assert.equal((await getCounterPlayTime(booking.id, now)).maxMinutes, 0);
    await assert.rejects(redeemCounterPlayTime(admin.id, booking.id, 15, clock), { code: 'PLAY_TIME_INELIGIBLE' });
    assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).totalPrice, 150);
  }
  assert.equal((await getPlayTimeBalance(owner.id, now)).minutes, 60);

  const manual = await createBooking();
  await prisma.playTimeRedemption.create({ data: { bookingId: manual.id, userId: owner.id, actorId: admin.id, minutes: 7, allocations: '[]' } });
  const legacy = await getCounterPlayTime(manual.id, now);
  assert.equal(legacy.originalGamingCharge, null);
  assert.equal(legacy.soloDiscount, null);
  assert.equal(legacy.gamingAmountDue, 150);
  assert.equal(legacy.usedMinutes, 7);
  assert.equal(legacy.minutes, 60);
  assert.deepEqual(await redeemCounterPlayTime(admin.id, manual.id, 7, clock), legacy);

  const session = await createBooking();
  const before = await getAdminRevenue({ from: date, to: date });
  const settlement = await redeemCounterPlayTime(admin.id, session.id, 60, clock);
  assert.equal(settlement.gamingAmountDue, 0);
  assert.equal(settlement.soloDiscount, 150);
  assert.equal(settlement.minutes, 0);
  assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: session.id } })).paymentStatus, 'UNPAID');
  assert.equal((await getAdminRevenue({ from: date, to: date })).bookingRevenue, before.bookingRevenue - 150);
  await prisma.booking.update({ where: { id: session.id }, data: { status: 'COMPLETED' } });
  assert.deepEqual(await redeemCounterPlayTime(admin.id, session.id, 60, clock), settlement);
});
