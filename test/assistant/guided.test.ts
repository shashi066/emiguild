import assert from 'node:assert/strict';
import test from 'node:test';
import { changeSelection, guidedStateSchema, guidedWindow, timeLabel } from '../../lib/assistant/flow-state';
import { canCancelOwnBooking, customerScopedAdmin } from '../../lib/assistant/customer-scope';
import { AssistantEventParser } from '../../lib/assistant/stream';
import { getGuidedView } from '../../lib/assistant/guided';
import { quoteBooking } from '../../lib/assistant/quote';
import { quoteFingerprint, verifyActionToken } from '../../lib/assistant/tokens';
import { getAvailability } from '../../lib/assistant/tools';
import { canUseAssistant } from '../../lib/assistant/access';
import { prisma } from '../../lib/prisma';
import { addIndiaCalendarDays, getIndiaClock } from '../../lib/public-booking-time';
import { PSVR2_PROMOTION_SETTING_KEY } from '../../lib/station-booking';
import type { BookingQuote, GuidedState } from '../../types/assistant';

function stub(t: { after: (fn: () => void) => void }, object: any, key: string, implementation: (...args: any[]) => any) {
  const original = object[key];
  object[key] = implementation;
  t.after(() => { object[key] = original; });
}

const user = { user: { id: 'self' }, requestUrl: 'http://localhost:3000', cookieHeader: '' };
const tomorrow = addIndiaCalendarDays(getIndiaClock().date, 1)!;
const station = { id: 'ps1', name: 'PS1', hourlyRate: 100, minDuration: 0.5, hasControllers: true };
const vrStation = { id: 'vr', name: 'PSVR2', hourlyRate: 450, minDuration: 0.25, hasControllers: false, bookingProfile: 'PSVR2', psvr2Rates: JSON.stringify({ trial: 150, standard: 250, extended: 450 }) };

test('changing an upstream selection invalidates its dependent values and benefits', () => {
  const state: GuidedState = { task: 'BOOK', stationId: 'ps1', date: tomorrow, startTime: '18:00', duration: 1, extraControllers: 2, notes: 'FC', gameChosen: true, benefitMode: 'GUILD', appliedBenefitType: 'HERO', queue: ['ps2'] };
  assert.deepEqual(changeSelection(state, 'duration'), { task: 'BOOK', stationId: 'ps1', date: tomorrow, startTime: '18:00' });
  assert.equal(state.benefitMode, 'GUILD', 'must not mutate navigation history');
  assert.deepEqual(changeSelection(state, 'stationId'), { task: 'BOOK' });
});
test('guided state rejects injected identity, mutation fields and invalid values', () => {
  for (const patch of [{ userId: 'other' }, { role: 'ADMIN' }, { token: 'bad' }, { duration: 0.1 }, { extraControllers: 4 }, { notes: 'x'.repeat(161) }]) {
    assert.equal(guidedStateSchema.safeParse({ task: 'BOOK', ...patch }).success, false);
  }
  assert.equal(guidedStateSchema.safeParse({ task: 'BOOK', duration: 0.25 }).success, true);
});
test('admin assistant requests only remove privileges and enforce ownership and cutoff', () => {
  assert.equal(customerScopedAdmin('ADMIN', new Headers({ 'x-emiguild-customer-scope': '1' })), false);
  assert.equal(customerScopedAdmin('USER', new Headers()), false);
  assert.equal(customerScopedAdmin('ADMIN', new Headers()), true);
  const booking = { userId: 'self', date: '2026-10-03', startTime: '18:00', status: 'CONFIRMED' };
  assert.equal(canCancelOwnBooking(booking, 'self', new Date('2026-10-03T12:29:00Z')), true);
  assert.equal(canCancelOwnBooking(booking, 'other', new Date('2026-10-03T12:29:00Z')), false);
  assert.equal(canCancelOwnBooking(booking, 'self', new Date('2026-10-03T12:31:00Z')), false);
  assert.equal(canCancelOwnBooking({ ...booking, status: 'CANCELLED' }, 'self'), false);
});
test('guided throttle resets at the minute boundary independently of AI allowance', () => {
  assert.equal(guidedWindow({ guidedWindowStart: 10, guidedWindowCount: 60 }, 659_999, 60).allowed, false);
  assert.deepEqual(guidedWindow({ guidedWindowStart: 10, guidedWindowCount: 60 }, 660_000, 60), { allowed: true, guidedWindowStart: 11, guidedWindowCount: 1 });
});
test('SSE parser handles fragmented and CRLF frames without duplicate events', () => {
  const parser = new AssistantEventParser();
  assert.deepEqual(parser.push('event: status\r\ndata: {"type":"status",'), []);
  assert.deepEqual(parser.push('"message":"Checking"}\r\n\r\n'), [{ type: 'status', message: 'Checking' }]);
  assert.deepEqual(parser.push('event: done\ndata: {"type":"done"}\n\n'), [{ type: 'done' }]);
  assert.deepEqual(parser.push(''), []);
  assert.equal(timeLabel('20:30'), '8:30 PM'); assert.equal(timeLabel('00:00'), '12:00 AM');
});
test('release modes apply equally to admins and customers', async (t) => {
  let mode = 'OFF';
  stub(t, prisma.setting, 'findUnique', async () => ({ value: mode }));
  const admin = { role: 'ADMIN', email: 'admin@example.test' };
  assert.equal(await canUseAssistant(admin), false);
  mode = 'BETA'; assert.equal(await canUseAssistant(admin), true); assert.equal(await canUseAssistant(null), true);
  assert.equal(await canUseAssistant({ role: 'USER', email: 'anyone@example.test' }), true);
  mode = 'ON'; assert.equal(await canUseAssistant(admin), true); assert.equal(await canUseAssistant(null), true);
});
test('button booking reaches a signed quote without AI, writes, or benefit auto-selection', async (t) => {
  process.env.AUTH_SECRET = 'test-guided-secret';
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Guided booking must not call an AI or HTTP service'); });
  stub(t, prisma.station, 'findMany', async () => [station]);
  stub(t, prisma.station, 'findFirst', async () => station);
  stub(t, prisma.setting, 'findMany', async () => []);
  stub(t, prisma.setting, 'findUnique', async (args: any) => ({ value: args.where.key === 'venue_capacity' ? '2' : '25' }));
  stub(t, prisma.booking, 'findMany', async () => []);
  stub(t, prisma.booking, 'create', async () => { throw new Error('Preparation must never write'); });
  stub(t, prisma.userPass, 'findMany', async () => []);
  stub(t, prisma.user, 'findUnique', async () => ({ id: 'self', passes: [] }));
  let v = await getGuidedView({ task: 'BOOK' }, user);
  assert.equal(v.title, 'Choose a station');
  v = await getGuidedView(v.options[0].state, user);
  assert.equal(v.title, 'Choose a date');
  v = await getGuidedView(v.options.find((o) => o.state.date === tomorrow)!.state, user);
  assert.equal(v.title, 'Choose a time');
  v = await getGuidedView(v.options.find((o) => o.state.startTime === '18:00')!.state, user);
  assert.equal(v.title, 'Choose duration');
  v = await getGuidedView(v.options.find((o) => o.state.duration === 1)!.state, user);
  assert.equal(v.title, 'How many controllers?');
  stub(t, prisma.game, 'findMany', async () => [{ id: 'fc', name: 'FC', category: 'Sports' }]);
  v = await getGuidedView(v.options[1].state, user);
  assert.equal(v.title, 'Game request (optional)');
  v = await getGuidedView(v.options[1].state, user);
  assert.equal(v.title, 'Choose a benefit'); assert.equal(v.card, undefined);
  const guest = await getGuidedView(v.state, { ...user, user: null }); assert.equal(guest.login, true);
  v = await getGuidedView(v.options[0].state, user);
  assert.ok(v.card?.actionToken);
  assert.equal((v.card?.data?.quote as any).totalPrice, 125);
  assert.equal((v.card?.data?.quote as any).notes, 'FC');
});
test('next availability defaults to one hour and rechecks capacity after each station', async (t) => {
  let occupied: any[] = [];
  stub(t, prisma.station, 'findMany', async () => [station, { ...station, id: 'ps2', name: 'PS2' }]);
  stub(t, prisma.setting, 'findMany', async () => []);
  stub(t, prisma.setting, 'findUnique', async () => ({ value: '2' }));
  stub(t, prisma.booking, 'findMany', async () => occupied);
  const v = await getGuidedView({ task: 'NEXT', date: tomorrow, afterTime: '18:00', quantity: 2, search: true, extraControllers: 1, notes: 'FC', gameChosen: true }, user);
  assert.equal(v.options[0].state.duration, 1);
  assert.deepEqual(v.options[0].state.queue, ['ps2']);
  assert.equal(v.options[0].state.extraControllers, 1);
  assert.equal(v.options[0].state.notes, 'FC');
  assert.equal(v.options[0].state.gameChosen, true);
  assert.equal(v.card, undefined);
  occupied = [{ date: addIndiaCalendarDays(getIndiaClock().date, 30)!, stationId: 'other', startTime: '16:00', endTime: '23:00' }];
  const noGroup = await getGuidedView({ task: 'NEXT', date: addIndiaCalendarDays(getIndiaClock().date, 30)!, quantity: 2, afterTime: '18:00', search: true }, user);
  assert.equal(noGroup.title, 'No matching slots found');
});

test('assistant signs the current PSVR2 package price for a quarter-hour slot', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T04:30:00Z') });
  const previousSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = 'test-guided-vr-secret';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousSecret;
  });
  const vr = { ...vrStation };
  let promotion = { enabled: true, percent: 50 };
  stub(t, prisma.station, 'findMany', async () => [vr]);
  stub(t, prisma.station, 'findFirst', async () => vr);
  stub(t, prisma.setting, 'findMany', async () => []);
  stub(t, prisma.setting, 'findUnique', async ({ where }) => ({
    value: where.key === PSVR2_PROMOTION_SETTING_KEY ? JSON.stringify(promotion) : '1',
  }));
  stub(t, prisma.booking, 'findMany', async () => []);
  stub(t, prisma.booking, 'create', async () => { throw new Error('Preparation must never write'); });
  stub(t, prisma.user, 'findUnique', async () => ({ id: 'self', passes: [] }));

  const vrDate = addIndiaCalendarDays(getIndiaClock().date, 1)!;
  const times = await getGuidedView({ task: 'BOOK', stationId: vr.id, date: vrDate }, user);
  const time = times.options.find(option => option.state.startTime === '18:15');
  assert.ok(time);
  const packages = await getGuidedView(time.state, user);
  assert.equal(packages.title, 'Choose a PSVR2 package');
  assert.deepEqual(packages.options.map(option => option.state.duration), [0.25, 0.5, 1]);
  const confirmation = await getGuidedView(packages.options[0].state, user);
  const quote = confirmation.card?.data?.quote as BookingQuote | undefined;
  const token = confirmation.card?.actionToken;
  assert.ok(quote);
  assert.ok(token);
  assert.equal(quote.benefitMode, 'STANDARD');
  assert.equal(quote.endTime, '18:30');
  assert.equal(quote.totalPrice, 75);

  const signed = verifyActionToken(token);
  assert.equal(signed.action, 'BOOKING');
  assert.equal(signed.quoteHash, quoteFingerprint(quote));
  promotion = { enabled: false, percent: 50 };
  const fresh = await quoteBooking(user.user.id, signed.draft);
  assert.equal(fresh.totalPrice, 150);
  assert.notEqual(quoteFingerprint(fresh), signed.quoteHash);
  await assert.rejects(quoteBooking(user.user.id, { ...signed.draft, duration: 0.75 }), { code: 'INVALID_PACKAGE' });
  await assert.rejects(quoteBooking(user.user.id, { ...signed.draft, extraControllers: 1 }), { code: 'INVALID_BENEFIT' });
});

test('assistant searches PSVR2 and shared-screen capacity independently', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T04:30:00Z') });
  const availabilityDate = addIndiaCalendarDays(getIndiaClock().date, 1)!;
  const secondStation = { ...station, id: 'ps2', name: 'PS2' };
  let occupied: Array<{ date: string; stationId: string; startTime: string; endTime: string; station?: { bookingProfile: string } }> = [];
  stub(t, prisma.station, 'findMany', async () => [station, secondStation, vrStation]);
  stub(t, prisma.setting, 'findMany', async () => []);
  stub(t, prisma.setting, 'findUnique', async ({ where }) => where.key === PSVR2_PROMOTION_SETTING_KEY ? null : { value: '1' });
  stub(t, prisma.booking, 'findMany', async () => occupied);
  const filters = { date: availabilityDate, stationQuery: null, afterTime: '18:00', duration: 1, quantity: 1, searchDays: 1 };

  const mixed = await getAvailability({ ...filters, quantity: 2 });
  assert.equal(mixed.slots[0].availableCount, 2);
  assert.deepEqual(mixed.slots[0].stations.map(slot => slot.stationId), [station.id, vrStation.id]);

  occupied = [{ date: availabilityDate, stationId: vrStation.id, startTime: '18:00', endTime: '19:00', station: { bookingProfile: 'PSVR2' } }];
  const shared = await getAvailability(filters);
  assert.equal(shared.slots[0].startTime, '18:00');
  assert.equal(shared.slots[0].availableCount, 1);
  assert.ok(shared.slots[0].stations.every(slot => slot.stationId !== vrStation.id));

  occupied = [{ date: availabilityDate, stationId: station.id, startTime: '18:00', endTime: '19:00' }];
  const vrOnly = await getAvailability({ ...filters, stationQuery: 'PlayStation VR2', duration: 0.25 });
  assert.deepEqual(vrOnly.slots[0].stations.map(slot => slot.stationId), [vrStation.id]);
  assert.equal(vrOnly.slots[0].startTime, '18:00');
  assert.equal(vrOnly.slots[0].stations[0].sessionPrice, 75);
  assert.equal(vrOnly.slots[1].startTime, '18:15');
});

test('assistant cuts off started VR packages and keeps the shared-screen grace period', async (t) => {
  const date = '2026-12-07';
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${date}T18:07:00+05:30`) });
  stub(t, prisma.station, 'findMany', async () => [station, vrStation]);
  stub(t, prisma.station, 'findFirst', async ({ where }) => where.id === vrStation.id ? vrStation : station);
  stub(t, prisma.setting, 'findMany', async () => []);
  stub(t, prisma.setting, 'findUnique', async () => null);
  stub(t, prisma.booking, 'findMany', async () => []);
  stub(t, prisma.user, 'findUnique', async () => ({ id: 'self', passes: [] }));
  const filters = { date, afterTime: '18:00', quantity: 1, searchDays: 1 };

  const shared = await getAvailability({ ...filters, stationQuery: station.name, duration: 1 });
  const vr = await getAvailability({ ...filters, stationQuery: vrStation.name, duration: 0.25 });
  assert.equal(shared.slots[0].startTime, '18:00');
  assert.equal(vr.slots[0].startTime, '18:15');
  await assert.rejects(quoteBooking(user.user.id, {
    stationId: vrStation.id, date, startTime: '18:00', duration: 0.25, extraControllers: 0,
    notes: null, benefitMode: 'STANDARD', hourPassId: null, appliedBenefitType: null,
  }), { code: 'PAST_SLOT' });
});
