import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { getBalloonPromotionPreview, grantBalloonCheckInToken, grantPromotionalBalloonTokens, isBalloonPumpOpen, getSignalRelayState, playSignalRelay, grantSignalRelayReviewToken, signalRelayActionSchema, SIGNAL_RELAY_TICKET_SOURCE } from '../../lib/signal-relay';
import {
  BALLOON_PUMP_ENABLED_KEY, getSignalRelayPilotSecret, getSignalRelaySecret, isSignalRelayEnabled,
  isSignalRelaySettlementEnabled,
} from '../../lib/signal-relay-pilot';
import {
  SIGNAL_RELAY_MAX_VERSION, SIGNAL_RELAY_RULES, SIGNAL_RELAY_RULES_V1, SIGNAL_RELAY_RULES_V2,
  SIGNAL_RELAY_RULES_V3, SIGNAL_RELAY_RULES_V4, SIGNAL_RELAY_RULES_V5, SIGNAL_RELAY_RULES_V6, SIGNAL_RELAY_RULES_V7, SIGNAL_RELAY_RULES_V8,
  getSignalRelayStage, signalRelayCommitment,
  verifySignalRelayProof, type SignalRelayAction, type SignalRelayRules, type SignalRelayRunView,
} from '../../lib/signal-relay-rules';
import { getIstDateKey } from '../../lib/armory-clock';
import { checkInBooking, redeemArmoryTicket } from '../../lib/armory';
import { getVaultState } from '../../lib/lifecycle/server';
import { getVaultSummary } from '../../lib/lifecycle/summary';
import { getBalloonPrompt } from '../../lib/game-prompts';
import { prisma } from '../../lib/prisma';

assert.equal(process.env.DATABASE_URL, process.env.SIGNAL_RELAY_TEST_DATABASE_URL);
const pilotSecret = getSignalRelayPilotSecret();
assert.ok(pilotSecret, 'Run with the temporary SQLite verification script.');
after(() => prisma.$disconnect());

const day = '2087-04-15';
const now = new Date(day + 'T12:00:00+05:30');
const settlesAt = '2087-04-15T18:30:00.000Z';
const expiresAt = '2087-04-16T18:30:00.000Z';
const clock = () => now;
const paidV2Stages = [[4, 5], [6, 7], [7, 8], [8, 9], [9, 10], [10, 11], [11, 12], [12, 13], [13, 14], [14, 15]];

async function member(role = 'USER') {
  return prisma.user.create({
    data: { name: 'Balloon Pump test', email: randomUUID() + '@example.test', password: 'disposable fixture', role },
  });
}

// Evaluate deterministic fixtures using Node cryptography independently of the game verifier.
function fixtureSeed(userId: string, clears: boolean[], version: SignalRelayRules['version'] = SIGNAL_RELAY_RULES.version, previousRunId?: string, dayKey = day) {
  const fixtureStages = version === 1 ? [[4, 5], [3, 4], [4, 5], [2, 3]] : paidV2Stages;
  const derive = (purpose: string) => createHmac('sha256', Buffer.from(pilotSecret!, 'hex'))
    .update(JSON.stringify(previousRunId ? [purpose, version, userId, dayKey, previousRunId] : [purpose, version, userId, dayKey])).digest('hex');
  const runId = derive('signal-relay/run');
  const serverSeed = derive('signal-relay/server-seed');
  function draw(clientSeed: string, stage: number) {
    const [winning, total] = version >= 3
      ? stage === 1 && version <= 5 ? [1, 1] : [2, 3]
      : fixtureStages[stage - 1];
    const limit = 256 - 256 % total;
    for (let block = 0; ; block++) {
      const bytes = createHmac('sha256', Buffer.from(serverSeed, 'hex'))
        .update(JSON.stringify(['signal-relay/draw', version, runId, clientSeed, stage, block])).digest();
      const byte = bytes.find(value => value < limit);
      if (byte !== undefined) return byte % total < winning;
    }
  }
  for (let i = 0; i < 10000; i++) {
    const clientSeed = createHash('sha256').update(String(i)).digest('hex');
    if (clears.every((clear, index) => draw(clientSeed, index + 1) === clear)) return { clientSeed, serverSeed, runId };
  }
  throw new Error('Could not generate the deterministic fixture outcome.');
}

async function firstAction(userId: string, clears: boolean[], at = now): Promise<Extract<SignalRelayAction, { action: 'start' }>> {
  const { commitment, run, day: dayKey } = await getSignalRelayState(userId, at);
  const previousRunId = run?.day === dayKey ? run.id : undefined;
  const { clientSeed } = fixtureSeed(userId, clears, SIGNAL_RELAY_RULES.version, previousRunId, dayKey);
  return { action: 'start', commitment, clientSeed, requestId: randomUUID() };
}

function step(run: Pick<SignalRelayRunView, 'id' | 'version'>, action: 'relay' | 'collect'): SignalRelayAction {
  return { action, requestId: randomUUID(), runId: run.id, version: run.version };
}


async function unlock(userId: string, at = now) {
  return grantSignalRelayReviewToken(userId, getIstDateKey(at), () => at);
}

test('production uses the existing app secret without Balloon settings or unlimited admin play', () => {
  const original = process.env;
  try {
    const key = randomUUID();
    process.env = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://localhost/game', AUTH_SECRET: key };
    assert.equal(getSignalRelayPilotSecret(), null);
    assert.equal(isSignalRelayEnabled(), true);
    const derived = getSignalRelaySecret();
    assert.match(derived ?? '', /^[a-f0-9]{64}$/);
    assert.equal(getSignalRelaySecret(), derived);
    process.env.AUTH_SECRET = randomUUID();
    assert.notEqual(getSignalRelaySecret(), derived);
    delete process.env.AUTH_SECRET;
    assert.equal(isSignalRelayEnabled(), false);
    assert.equal(getSignalRelaySecret(), null);
    assert.equal(isSignalRelaySettlementEnabled(), true);
    process.env.DATABASE_URL = 'file:dev.db';
    assert.equal(isSignalRelaySettlementEnabled(), false);
  } finally { process.env = original; }
});

test('changing the round key preserves active draws and collection', async () => {
  const player = await member();
  await unlock(player.id);
  const started = await playSignalRelay(player.id, await firstAction(player.id, [true, true]), clock);
  assert.ok(started.run);
  const original = process.env;
  try {
    process.env = { ...original, SIGNAL_RELAY_PILOT_SECRET: createHash('sha256').update(randomUUID()).digest('hex') };
    const next = await playSignalRelay(player.id, step(started.run, 'relay'), clock);
    assert.ok(next.run);
    const kept = await playSignalRelay(player.id, step(next.run, 'collect'), clock);
    assert.equal(kept.run?.ticket?.minutes, 3);
  } finally { process.env = original; }
});

test('check-in grants once per booking, funds a Vault ticket and stacks with the daily review', async () => {
  const player = await member();
  const admin = await member('ADMIN');
  const station = await prisma.station.create({ data: {
    name: randomUUID(), description: 'Test', specs: 'Test', hourlyRate: 100,
  } });
  const book = (userId: string | null) => prisma.booking.create({ data: {
    userId, stationId: station.id, date: getIstDateKey(new Date()), status: 'CONFIRMED',
    startTime: '13:00', endTime: '14:00', duration: 1, totalPrice: 100,
  } });
  const booking = await book(player.id);
  const check = () => checkInBooking(booking.id, admin.id);
  const results = await Promise.all([check(), check()]);
  assert.equal(results.filter(result => result.balloonTokenGranted).length, 1);
  assert.equal(results.filter(result => result.forgeTokenGranted).length, 1);
  assert.equal(await prisma.rewardReceipt.count({ where: { actorId: player.id, operation: 'FORGE_TOKEN_GRANT' } }), 1);
  const at = new Date();
  const ready = await getSignalRelayState(player.id, at);
  assert.equal(ready.tokenCount, 1);
  assert.equal(ready.review.claimed, false);
  const start = await playSignalRelay(player.id, await firstAction(player.id, [true], at), () => at);
  assert.equal(start.tokenCount, 0);
  assert.ok(start.run);
  const kept = await playSignalRelay(player.id, step(start.run, 'collect'), () => at);
  assert.equal(kept.run?.ticket?.minutes, 1);
  const vault = await getVaultState(player.id, at);
  assert.ok(vault.items.some(item => item.id === 'ticket:' + kept.run?.ticket?.id && item.href === '/balloon-pump'));
  await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CONFIRMED' } });
  assert.equal((await check()).balloonTokenGranted, false);
  assert.equal((await checkInBooking((await book(null)).id, admin.id)).balloonTokenGranted, false);
  assert.equal((await checkInBooking((await book(player.id)).id, admin.id)).balloonTokenGranted, true);
  const stacked = await unlock(player.id, new Date());
  assert.equal(stacked.tokenCount, 2);
  assert.equal((await getSignalRelayState(player.id, new Date(stacked.nextTokenExpiresAt!))).tokenCount, 0);
  const original = process.env;
  try {
    process.env = { ...original, SIGNAL_RELAY_LOCAL_PILOT: '0' };
    assert.equal(isSignalRelayEnabled(), true);
    delete process.env.AUTH_SECRET;
    const pausedVault = await getVaultState(player.id, at);
    const ticket = pausedVault.items.find(item => item.id === 'ticket:' + kept.run?.ticket?.id);
    assert.ok(ticket && !('ticketCode' in ticket));
    assert.ok(kept.run?.ticket && !('code' in kept.run.ticket));
    assert.equal(ticket?.href, '/vault');
    const disabled = await checkInBooking((await book(player.id)).id, admin.id);
    assert.equal(disabled.balloonTokenGranted, false);
    assert.equal(disabled.guess36TokenGranted, true);
    assert.equal(disabled.towerTokenGranted, true);
  } finally { process.env = original; }
});

test('an active balloon remains on Home and enters the bell count only after collection', async () => {
  const player = await member();
  const initial = await getVaultSummary(player.id, now);
  await unlock(player.id);
  const launched = await playSignalRelay(player.id, await firstAction(player.id, [true]), clock);
  assert.equal(launched.tokenCount, 0);
  assert.equal((await getBalloonPrompt(player.id, now)).balloonActive, true);
  assert.equal((await getVaultSummary(player.id, now)).pendingCount, initial.pendingCount);
  assert.ok(launched.run);
  await playSignalRelay(player.id, step(launched.run, 'collect'), clock);
  assert.equal((await getVaultSummary(player.id, now)).pendingCount, initial.pendingCount + 1);
  assert.equal((await getBalloonPrompt(player.id, new Date(settlesAt))).balloon, false);
});

test('opening a game gives no free token, and review-click grant is concurrent-safe and once daily', async () => {
  const player = await member();
  const empty = await getSignalRelayState(player.id, now);
  assert.equal(empty.tokenCount, 0);
  assert.equal(empty.review.claimed, false);
  await assert.rejects(playSignalRelay(player.id, await firstAction(player.id, [true]), clock), { code: 'NO_TOKEN' });
  const claims = await Promise.all([unlock(player.id), unlock(player.id)]);
  for (const claimed of claims) {
    assert.equal(claimed.tokenCount, 1);
    assert.equal(claimed.review.claimed, true);
    assert.equal(claimed.nextTokenExpiresAt, expiresAt);
  }
  assert.equal((await unlock(player.id)).tokenCount, 1);
  assert.equal(await prisma.rewardReceipt.count({ where: { actorId: player.id, operation: 'SIGNAL_RELAY_REVIEW' } }), 1);
  assert.equal(await prisma.signalRelayRun.count({ where: { userId: player.id } }), 0);
});

test('a first pump pop consumes the token once and creates no reward', async () => {
  const player = await member();
  await unlock(player.id);
  const action = await firstAction(player.id, [false]);
  const [played, replay] = await Promise.all([playSignalRelay(player.id, action, clock), playSignalRelay(player.id, action, clock)]);
  assert.equal(played.run?.status, 'LOST');
  assert.equal(played.run.stage, 0);
  assert.equal(played.run.returnMinutes, 0);
  assert.equal(played.run.ticket, null);
  assert.equal(played.tokenCount, 0);
  assert.deepEqual(replay.run, played.run);
  assert.deepEqual(played.review, replay.review);
  assert.equal(replay.tokenCount, 0);
  await assert.rejects(playSignalRelay(player.id, {
    ...step(played.run, 'collect'), requestId: action.requestId,
  }, clock), { code: 'REQUEST_CONFLICT' });
  assert.ok(played.run.proof && await verifySignalRelayProof(played.run.proof));
  assert.equal((await unlock(player.id)).tokenCount, 0);
  await assert.rejects(playSignalRelay(player.id, await firstAction(player.id, [true]), clock), { code: 'NO_TOKEN' });
  assert.equal(await prisma.armoryTicket.count({ where: { userId: player.id } }), 0);
});

test('competing starts consume one token and twelve holds collect one 78-minute ticket', async () => {
  const player = await member();
  await unlock(player.id);
  const start = await firstAction(player.id, Array(12).fill(true));
  const results = await Promise.allSettled([playSignalRelay(player.id, start, clock), playSignalRelay(player.id, { ...start, requestId: randomUUID() }, clock)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  let state = await getSignalRelayState(player.id, now);
  assert.equal(state.run?.stage, 1);
  for (let stage = 2; stage <= 12; stage++) {
    assert.ok(state.run);
    state = await playSignalRelay(player.id, step(state.run, 'relay'), clock);
    assert.equal(state.run?.returnMinutes, stage * (stage + 1) / 2);
  }
  assert.ok(state.run);
  const action = step(state.run, 'collect');
  const [collected, replay] = await Promise.all([playSignalRelay(player.id, action, clock), playSignalRelay(player.id, action, clock)]);
  assert.equal(collected.run?.ticket?.minutes, 78);
  assert.equal(collected.run?.ticket?.expiresAt, expiresAt);
  assert.equal(collected.run?.ticket?.status, 'UNUSED');
  assert.equal(collected.run?.ticket?.id, replay.run?.ticket?.id);
  assert.deepEqual(collected.run?.ticket, replay.run?.ticket);
  assert.ok(collected.run?.proof && await verifySignalRelayProof(collected.run.proof));
  assert.equal(await prisma.armoryTicket.count({ where: { source: SIGNAL_RELAY_TICKET_SOURCE, sourceRefId: state.run.id } }), 1);
});

test('a later pop loses held reward, rejects another account, and cannot be collected', async () => {
  const player = await member();
  const outsider = await member();
  await unlock(player.id);
  const state = await playSignalRelay(player.id, await firstAction(player.id, [true, false]), clock);
  assert.ok(state.run);
  await assert.rejects(playSignalRelay(outsider.id, step(state.run, 'relay'), clock), { code: 'RUN_NOT_FOUND' });
  const lost = await playSignalRelay(player.id, step(state.run, 'relay'), clock);
  assert.equal(lost.run?.status, 'LOST');
  assert.equal(lost.run?.ticket, null);
  await assert.rejects(playSignalRelay(player.id, step(state.run, 'collect'), clock), { code: 'STALE_RUN' });
});

test('a Balloon reward can be redeemed once at the counter and cannot be redeemed after expiry', async () => {
  const player = await member();
  await unlock(player.id);
  const played = await playSignalRelay(player.id, await firstAction(player.id, [true]), clock);
  assert.ok(played.run);
  const kept = await playSignalRelay(player.id, step(played.run, 'collect'), clock);
  assert.ok(kept.run?.ticket);
  const first = await redeemArmoryTicket(kept.run.ticket.id, now);
  assert.equal(first.status, 'REDEEMED');
  await assert.rejects(redeemArmoryTicket(kept.run.ticket.id, now), { message: 'TICKET_REDEEMED' });
  const state = await getSignalRelayState(player.id, now);
  assert.equal(state.run?.ticket?.status, 'REDEEMED');

  const other = await member();
  await unlock(other.id);
  const round = await playSignalRelay(other.id, await firstAction(other.id, [true]), clock);
  assert.ok(round.run);
  const reward = await playSignalRelay(other.id, step(round.run, 'collect'), clock);
  assert.ok(reward.run?.ticket);
  await assert.rejects(redeemArmoryTicket(reward.run.ticket.id, new Date(expiresAt)), { message: 'TICKET_EXPIRED' });
});

test('a settled Balloon round uses its existing ticket without reissuing the original amount', async () => {
  const player = await member();
  const rules = SIGNAL_RELAY_RULES_V8;
  const { runId, serverSeed, clientSeed } = fixtureSeed(player.id, [true, true, true], rules.version);
  const commitment = await signalRelayCommitment({ runId, day, expiresAt, settlesAt, rules }, serverSeed);
  await prisma.signalRelayRun.create({ data: {
    id: runId, userId: player.id, day, status: 'KEPT', version: 4, stage: 3, commitment, serverSeed, clientSeed,
    rulesSnapshot: JSON.stringify(rules), expiresAt: new Date(expiresAt), settlesAt: new Date(settlesAt),
    startedAt: now, settledAt: now,
  } });
  const ticket = await prisma.armoryTicket.create({ data: {
    userId: player.id, source: SIGNAL_RELAY_TICKET_SOURCE, sourceRefId: runId, code: randomUUID(), expiresAt: new Date(expiresAt),
    rewardSnapshot: JSON.stringify({ rewardType: 'GAMING_MINUTES', gamingMinutes: 2 }),
  } });
  const state = await getSignalRelayState(player.id, now);
  assert.equal(state.run?.returnMinutes, 6);
  assert.equal(state.run?.ticket?.id, ticket.id);
  assert.equal(state.run?.ticket?.minutes, 2);
  await getSignalRelayState(player.id, now);
  assert.equal(await prisma.armoryTicket.count({ where: { userId: player.id } }), 1);
});

test('GET exposes earlier valid Balloon tickets while actions avoid loading history', async () => {
  const player = await member();
  const old = await prisma.armoryTicket.create({ data: {
    userId: player.id, source: SIGNAL_RELAY_TICKET_SOURCE, sourceRefId: 'earlier-' + randomUUID(), code: randomUUID(), expiresAt: new Date(expiresAt),
    rewardSnapshot: JSON.stringify({ rewardType: 'GAMING_MINUTES', gamingMinutes: 7 }),
  } });
  await prisma.armoryTicket.create({ data: {
    userId: player.id, source: SIGNAL_RELAY_TICKET_SOURCE, sourceRefId: 'expired-' + randomUUID(), code: randomUUID(), expiresAt: now,
    rewardSnapshot: JSON.stringify({ rewardType: 'GAMING_MINUTES', gamingMinutes: 9 }),
  } });
  await unlock(player.id);
  const start = await playSignalRelay(player.id, await firstAction(player.id, [true]), clock);
  assert.ok(start.run);
  assert.equal(start.rewardTickets, undefined);
  const collected = await playSignalRelay(player.id, step(start.run, 'collect'), clock);
  assert.equal(collected.rewardTickets, undefined);
  const state = await getSignalRelayState(player.id, now);
  assert.equal(state.rewardTickets?.length, 2);
  assert.deepEqual(state.rewardTickets?.find(ticket => ticket.id === old.id), {
    id: old.id, minutes: 7, expiresAt, status: 'UNUSED',
  });
});

test('yesterday and today tokens can accumulate, are spent oldest first, and expire at next-day end', async () => {
  const player = await member();
  const yesterday = new Date(now.getTime() - 86_400_000);
  await unlock(player.id, yesterday);
  const both = await unlock(player.id);
  assert.equal(both.tokenCount, 2);
  assert.equal(both.nextTokenExpiresAt, settlesAt);
  const start = await playSignalRelay(player.id, await firstAction(player.id, [true]), clock);
  assert.ok(start.run);
  assert.equal(start.tokenCount, 1);
  assert.equal(start.nextTokenExpiresAt, expiresAt);
  await playSignalRelay(player.id, step(start.run, 'collect'), clock);
  const second = await playSignalRelay(player.id, await firstAction(player.id, [false]), clock);
  assert.equal(second.tokenCount, 0);
  assert.equal(second.run?.status, 'LOST');
  const later = new Date(expiresAt);
  assert.equal((await getSignalRelayState(player.id, later)).tokenCount, 0);
  await assert.rejects(grantSignalRelayReviewToken(player.id, day, () => later), { code: 'STALE_DATE' });
});

test('spending yesterday token before claiming today does not block today grant', async () => {
  const player = await member();
  await unlock(player.id, new Date(now.getTime() - 86_400_000));
  const round = await playSignalRelay(player.id, await firstAction(player.id, [false]), clock);
  assert.equal(round.tokenCount, 0);
  assert.equal(round.review.claimed, false);
  assert.equal((await unlock(player.id)).tokenCount, 1);
});

test('midnight auto-collect creates one reward with the original expiry', async () => {
  const player = await member();
  await unlock(player.id);
  const first = await playSignalRelay(player.id, await firstAction(player.id, [true, true]), clock);
  assert.ok(first.run);
  await playSignalRelay(player.id, step(first.run, 'relay'), clock);
  const next = new Date(settlesAt);
  const beforeSettlement = await getVaultSummary(player.id, next);
  const settled = await getSignalRelayState(player.id, next);
  assert.equal(settled.run?.status, 'KEPT');
  assert.equal(settled.run?.ticket?.minutes, 3);
  assert.deepEqual(await getVaultSummary(player.id, next), beforeSettlement);
  assert.equal(settled.run?.ticket?.expiresAt, expiresAt);
  const replay = await getSignalRelayState(player.id, next);
  assert.equal(replay.run?.ticket?.id, settled.run?.ticket?.id);
});

test('old consumed daily attempts block another review grant while old review records grant no automatic token', async () => {
  for (const key of ['balloon_bonus_', 'balloon_daily_']) {
    const player = await member();
    await prisma.rewardReceipt.create({ data: { actorId: player.id, operation: 'SIGNAL_RELAY_ATTEMPT', requestId: key + day, fingerprint: 'legacy', response: JSON.stringify({ runId: 'old-run' }) } });
    const state = await unlock(player.id);
    assert.equal(state.review.claimed, true);
    assert.equal(state.tokenCount, 0);
  }
  const player = await member();
  await prisma.rewardReceipt.create({ data: { actorId: player.id, operation: 'SIGNAL_RELAY_ATTEMPT', requestId: 'balloon_feedback_' + day, fingerprint: 'legacy', response: '{}' } });
  assert.equal((await getSignalRelayState(player.id, now)).tokenCount, 0);
  assert.equal((await unlock(player.id)).tokenCount, 1);
});

test('obsolete private feedback retries do not grant tokens', async () => {
  const player = await member();
  const action = signalRelayActionSchema.parse({ action: 'feedback', requestId: randomUUID(), day, rating: 5 });
  const state = await playSignalRelay(player.id, action, clock);
  assert.equal(state.tokenCount, 0);
  assert.equal(state.review.claimed, false);
  assert.equal(await prisma.rewardReceipt.count({ where: { actorId: player.id } }), 0);
});

test('local admins spend a real Balloon token even with the obsolete test flag', async () => {
  const original = process.env;
  try {
    process.env = { ...original, SIGNAL_RELAY_ADMIN_UNLIMITED: '1' };
    const admin = await member('ADMIN');
    const start = async () => playSignalRelay(admin.id, await firstAction(admin.id, [true]), clock);
    await assert.rejects(start(), { code: 'NO_TOKEN' });
    assert.equal((await unlock(admin.id)).tokenCount, 1);
    const state = await start();
    assert.ok(state.run);
    assert.equal(state.tokenCount, 0);
    await playSignalRelay(admin.id, step(state.run, 'collect'), clock);
    await assert.rejects(start(), { code: 'NO_TOKEN' });
  } finally { process.env = original; }
});

test('current odds and incremental totals remain exact with safe integer bounds', () => {
  assert.equal(SIGNAL_RELAY_RULES.version, 9);
  for (let stage = 1; stage <= 100; stage++) {
    assert.deepEqual(getSignalRelayStage(SIGNAL_RELAY_RULES, stage), { stage, clearNumerator: 2, clearDenominator: 3, returnMinutes: stage * (stage + 1) / 2 });
  }
  assert.equal(getSignalRelayStage(SIGNAL_RELAY_RULES, 65_535)?.returnMinutes, 2_147_450_880);
  assert.equal(getSignalRelayStage(SIGNAL_RELAY_RULES, 65_536), null);
});

for (const rules of [SIGNAL_RELAY_RULES_V1, SIGNAL_RELAY_RULES_V2, SIGNAL_RELAY_RULES_V3, SIGNAL_RELAY_RULES_V4, SIGNAL_RELAY_RULES_V5, SIGNAL_RELAY_RULES_V6, SIGNAL_RELAY_RULES_V7, SIGNAL_RELAY_RULES_V8]) {
  test('saved v' + rules.version + ' keeps its original odds and payout and issues one individual ticket', async () => {
    const player = await member();
    const { runId, serverSeed, clientSeed } = fixtureSeed(player.id, [true, true], rules.version);
    const commitment = await signalRelayCommitment({ runId, day, expiresAt, settlesAt, rules }, serverSeed);
    await prisma.signalRelayRun.create({ data: {
      id: runId, userId: player.id, day, status: 'ACTIVE', version: 1, stage: 1, commitment, serverSeed, clientSeed,
      rulesSnapshot: JSON.stringify(rules), expiresAt: new Date(expiresAt), settlesAt: new Date(settlesAt), startedAt: now,
    } });
    const initial = await getSignalRelayState(player.id, now);
    assert.deepEqual(initial.nextStage, getSignalRelayStage(rules, 2));
    assert.ok(initial.run);
    const second = await playSignalRelay(player.id, step(initial.run, 'relay'), clock);
    assert.ok(second.run);
    const collected = await playSignalRelay(player.id, step(second.run, 'collect'), clock);
    assert.equal(collected.run?.ticket?.minutes, getSignalRelayStage(rules, 2)?.returnMinutes);
    assert.ok(collected.run?.proof && await verifySignalRelayProof(collected.run.proof));
    assert.equal(collected.run.proof.version, rules.version);
  });
}

test('Balloon promotion reaches players once, shows on Home and spends before later bonuses', async () => {
  const player = await member();
  const other = await member();
  const admin = await member('ADMIN');
  const id = randomUUID();
  const preview = await getBalloonPromotionPreview(now);
  assert.ok(preview.enabled);
  assert.equal(preview.expiresAt, expiresAt);
  await assert.rejects(grantPromotionalBalloonTokens(id, player.id, now), /Forbidden/);
  const grant = () => grantPromotionalBalloonTokens(id, admin.id, now);
  const results = await Promise.all([grant(), grant()]);
  assert.equal(results.filter(r => r.created).length, 1);
  assert.equal(results[0].recipientCount, preview.recipientCount);
  assert.equal((await getSignalRelayState(admin.id, now)).tokenCount, 0);
  assert.equal((await getSignalRelayState(other.id, now)).tokenCount, 1);
  assert.equal((await getBalloonPrompt(player.id, now)).balloon, true);
  assert.equal((await getBalloonPrompt(other.id, new Date(expiresAt))).balloon, false);
  const tomorrow = new Date(settlesAt);
  assert.equal((await unlock(player.id, tomorrow)).tokenCount, 2);
  const result = await playSignalRelay(player.id, await firstAction(player.id, [false], tomorrow), () => tomorrow);
  assert.equal(result.tokenCount, 1);
  assert.equal((await getSignalRelayState(player.id, new Date(expiresAt))).tokenCount, 1);
  assert.equal((await grant()).created, false);
  assert.equal((await getSignalRelayState(player.id, tomorrow)).tokenCount, 1);
});

test('an admin pause stops new rounds and token grants while an open round can still be collected', async () => {
  const setEnabled = (value: string) => prisma.setting.upsert({
    where: { key: BALLOON_PUMP_ENABLED_KEY }, create: { key: BALLOON_PUMP_ENABLED_KEY, value }, update: { value },
  });
  const player = await member();
  const admin = await member('ADMIN');
  const granted = await unlock(player.id);
  assert.equal(granted.paused, false);
  assert.equal(granted.tokenCount, 1);
  assert.equal(await prisma.$transaction(tx => grantBalloonCheckInToken(tx, player.id, randomUUID(), now)), true);
  const start = await firstAction(player.id, [true]);
  const started = await playSignalRelay(player.id, start, clock);
  assert.equal(started.paused, false);
  assert.equal(started.run?.status, 'ACTIVE');
  assert.equal(started.tokenCount, 1);
  try {
    await setEnabled('false');
    assert.equal(await isBalloonPumpOpen(), false);
    assert.equal((await getSignalRelayState(player.id, now)).paused, true);
    assert.equal(await prisma.$transaction(tx => grantBalloonCheckInToken(tx, player.id, randomUUID(), now)), false);
    const retried = await unlock(player.id);
    assert.equal(retried.review.claimed, true);
    assert.equal(retried.paused, true);
    assert.equal(retried.tokenCount, 1);
    const replay = await playSignalRelay(player.id, start, clock);
    assert.equal(replay.paused, true);
    assert.equal(replay.run?.id, started.run.id);
    assert.equal(replay.tokenCount, 1);
    const fresh = await member();
    await assert.rejects(unlock(fresh.id), { code: 'PAUSED' });
    assert.equal((await getSignalRelayState(fresh.id, now)).tokenCount, 0);
    await assert.rejects(grantPromotionalBalloonTokens(randomUUID(), admin.id, now), { code: 'PAUSED' });
    assert.equal((await getBalloonPromotionPreview(now)).enabled, false);
    assert.deepEqual(await getBalloonPrompt(player.id, now), { balloon: true, balloonActive: true });
    const kept = await playSignalRelay(player.id, step(started.run, 'collect'), clock);
    assert.equal(kept.run?.status, 'KEPT');
    assert.ok(kept.run.ticket);
    const vault = await getVaultState(player.id, now);
    assert.equal(vault.items.find(item => item.id === 'ticket:' + kept.run?.ticket?.id)?.href, '/vault');
    assert.deepEqual(await getBalloonPrompt(player.id, now), { balloon: false, balloonActive: false });
    await assert.rejects(playSignalRelay(player.id, await firstAction(player.id, [true]), clock), { code: 'PAUSED' });
    assert.equal((await getSignalRelayState(player.id, now)).tokenCount, 1);
    await setEnabled('true');
    assert.equal(await isBalloonPumpOpen(), true);
  } finally {
    await prisma.setting.deleteMany({ where: { key: BALLOON_PUMP_ENABLED_KEY } });
  }
  const resumed = await getSignalRelayState(player.id, now);
  assert.equal(resumed.paused, false);
  assert.equal(resumed.tokenCount, 1);
});
