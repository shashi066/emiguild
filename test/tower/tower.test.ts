import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { prisma } from '../../lib/prisma';
import { checkInBooking, getArmoryConsumedSets, getArmoryState, getArmoryToday, redeemArmoryTicket } from '../../lib/armory';
import {
  DEFAULT_TOWER_RED_CARDS_PER_FLOOR,
  DEFAULT_TOWER_REWARDS,
  TowerError,
  claimTowerReward,
  continueTowerAttempt,
  getTowerAdminHistory,
  getTowerCurrent,
  getTowerConfig,
  getTowerHomePrompt,
  getTowerPromotionPreview,
  getTowerTokenExpiry,
  grantManualTowerToken,
  grantManualTowerTokens,
  grantPromotionalTowerTokens,
  grantTowerToken,
  grantGoogleReviewTowerToken,
  isTowerTokenExpired,
  normalizeTowerRunDuration,
  normalizeTowerRewards,
  normalizeTowerRedCardsPerFloor,
  pickTowerCard,
  redeemTowerRewardTicket,
  searchTowerUsers,
  startTowerAttempt,
  towerRewardName,
  updateTowerAdminConfig,
} from '../../lib/tower';

const baseNow = new Date('2030-08-20T12:00:00.000Z');
const oneHour = 60 * 60 * 1000;

function towerCardId(attemptId: string, level: number, slot: 'A' | 'B' | 'C') {
  const secret = process.env.TOWER_CARD_SECRET || process.env.AUTH_SECRET || 'tower-dev-secret';
  const digest = crypto.createHmac('sha256', secret).update(`${attemptId}:${level}:${slot}`).digest('base64url').slice(0, 14);
  return `card_${digest}`;
}

function assertActivePrivacy(value: unknown) {
  const json = JSON.stringify(value);
  assert.ok(Buffer.byteLength(json, 'utf8') < 10_000, 'active Tower response exceeded 10 KB');
  for (const privateField of [
    'redCards', 'resolvedPicks', 'cardSlot', 'redPosition', 'tokenId', 'checkInId', 'sourceRefId',
    'startedAt', 'securedLevel', '"code"',
  ]) {
    assert.equal(json.includes(privateField), false, `${privateField} leaked during active play`);
  }
  const record = value as { attemptId?: string; attempt?: Record<string, unknown> };
  const attempt = record.attemptId ? record as Record<string, unknown> : record.attempt;
  assert.equal(attempt ? Object.hasOwn(attempt, 'rewardTicket') : false, false, 'attempt-level reward ticket leaked');
  assert.ok(Buffer.byteLength(json, 'utf8') < 10_000, 'Tower response exceeded 10 KB');
}

function assertTerminalReveal(
  value: { reveal?: Array<{ level: number; redPositions: number[] }> },
  expectedCounts: number[] = Array(10).fill(1),
) {
  assert.equal(value.reveal?.length, 10);
  assert.deepEqual(value.reveal?.map((row) => row.level), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(value.reveal?.map((row) => row.redPositions.length), expectedCounts);
  assert.ok(value.reveal?.every((row) => (
    new Set(row.redPositions).size === row.redPositions.length
    && row.redPositions.every((position) => position >= 0 && position <= 2)
  )));
  const json = JSON.stringify(value);
  assert.equal(json.includes('redCards'), false);
  assert.equal(json.includes('cardSlot'), false);
  assert.equal(json.includes('resolvedPicks'), false);
}

test('Tower Tokens expire at the exclusive end of the next IST calendar day', () => {
  const earlyFridayIst = new Date('2026-08-20T18:31:00.000Z');
  const lateFridayIst = new Date('2026-08-21T18:20:00.000Z');
  const earlyExpiry = getTowerTokenExpiry(earlyFridayIst);
  const lateExpiry = getTowerTokenExpiry(lateFridayIst);
  assert.equal(earlyExpiry.toISOString(), '2026-08-22T18:30:00.000Z');
  assert.equal(lateExpiry.toISOString(), '2026-08-22T18:30:00.000Z');
  assert.equal(isTowerTokenExpired(lateExpiry, new Date('2026-08-22T18:29:59.999Z')), false);
  assert.equal(isTowerTokenExpired(lateExpiry, new Date('2026-08-22T18:30:00.000Z')), true);
});

test('Tower Token inventory, attempts, admin, banner, and Reward Ticket flows', async (suite) => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const users = await Promise.all(['Owner', 'Inventory', 'Loss', 'Complete', 'Expiry', 'Timeout', 'Banner', 'Batch', 'Timer', 'Risk Safe', 'Risk Loss'].map((name) => prisma.user.create({
    data: { name: `Tower ${name} ${suffix}`, email: `tower-${name.toLowerCase()}-${suffix}@example.test`, password: 'test-only' },
  })));
  const [owner, inventoryUser, lossUser, completeUser, expiryUser, timeoutUser, bannerUser, batchUser, timerUser, riskSafeUser, riskLossUser] = users;
  const admin = await prisma.user.create({
    data: { name: `Tower Admin ${suffix}`, email: `tower-admin-${suffix}@example.test`, password: 'test-only', role: 'ADMIN' },
  });
  const station = await prisma.station.create({
    data: { name: `Tower Station ${suffix}`, description: 'Test', specs: 'Test', hourlyRate: 100 },
  });
  let bookingCounter = 0;
  const booking = (
    userId: string | null,
    status = 'CHECKED_IN',
    checkedInAt: Date | null = status === 'CHECKED_IN' ? baseNow : null,
  ) => prisma.booking.create({
    data: {
      userId,
      stationId: station.id,
      date: '2030-08-20',
      startTime: '10:00',
      endTime: '11:00',
      duration: 1,
      totalPrice: 100,
      status,
      checkedInAt,
      notes: `tower-test-${bookingCounter += 1}`,
    },
  });

  try {
    await updateTowerAdminConfig({ enabled: true, rewards: DEFAULT_TOWER_REWARDS, runDurationSeconds: 120, redCardsPerFloor: DEFAULT_TOWER_RED_CARDS_PER_FLOOR });

    await suite.test('Google review grants are daily, concurrent-safe, and independent of token usage', async () => {
      const beforeMidnight = new Date('2030-08-20T18:29:59.999Z');
      const midnight = new Date('2030-08-20T18:30:00.000Z');
      try {
        await assert.rejects(() => grantGoogleReviewTowerToken('', baseNow), /UNAUTHORIZED/);
        assert.equal((await getTowerCurrent(owner.id, beforeMidnight)).review.claimed, false);
        const results = await Promise.all([
          grantGoogleReviewTowerToken(owner.id, beforeMidnight),
          grantGoogleReviewTowerToken(owner.id, beforeMidnight),
          grantGoogleReviewTowerToken(owner.id, beforeMidnight),
        ]);
        assert.equal(results.filter((result) => result.created).length, 1);
        assert.equal(new Set(results.map((result) => result.token.id)).size, 1);
        const token = results[0].token;
        assert.equal(token.source, 'GOOGLE_REVIEW');
        assert.equal(token.sourceRefId, `GOOGLE_REVIEW:${owner.id}:2030-08-20`);
        assert.equal(token.checkInId, null);
        assert.equal(token.grantedById, null);
        assert.equal(token.expiresAt.toISOString(), '2030-08-21T18:30:00.000Z');
        const state = await getTowerCurrent(owner.id, beforeMidnight);
        assert.equal(state.availableTokens, 1);
        assert.equal(state.review.claimed, true);
        assert.equal(state.review.nextResetAt, midnight.toISOString());
        await prisma.towerToken.update({ where: { id: token.id }, data: { status: 'USED', usedAt: beforeMidnight } });
        const retry = await grantGoogleReviewTowerToken(owner.id, beforeMidnight);
        assert.equal(retry.created, false);
        assert.equal(retry.token.id, token.id);
        assert.equal(retry.token.expiresAt.toISOString(), token.expiresAt.toISOString());
        assert.equal((await getTowerCurrent(owner.id, beforeMidnight)).review.claimed, true);
        assert.equal((await grantGoogleReviewTowerToken(inventoryUser.id, beforeMidnight)).created, true);
        assert.equal((await getTowerCurrent(owner.id, midnight)).review.claimed, false);
        const nextDay = await grantGoogleReviewTowerToken(owner.id, midnight);
        assert.equal(nextDay.created, true);
        assert.notEqual(nextDay.token.id, token.id);
        assert.equal(nextDay.token.expiresAt.toISOString(), '2030-08-22T18:30:00.000Z');
        const history = await getTowerAdminHistory({ query: suffix, now: midnight });
        assert.ok(history.items.some((item) => item.source === 'GOOGLE_REVIEW'));
        await prisma.setting.update({ where: { key: 'tower_enabled' }, data: { value: 'false' } });
        await assert.rejects(() => grantGoogleReviewTowerToken(lossUser.id, midnight), /TOWER_DISABLED/);
        await assert.rejects(() => grantGoogleReviewTowerToken(owner.id, midnight), /TOWER_DISABLED/);
      } finally {
        await prisma.setting.update({ where: { key: 'tower_enabled' }, data: { value: 'true' } });
        await prisma.towerToken.deleteMany({ where: { source: 'GOOGLE_REVIEW', userId: { in: users.map((user) => user.id) } } });
      }
    });

    await suite.test('strictly validates all ten configured rewards', () => {
      const normalized = normalizeTowerRewards(DEFAULT_TOWER_REWARDS);
      assert.equal(normalized.length, 10);
      assert.equal(towerRewardName('GAMING_TIME', 10), '10 Minutes Gaming');
      assert.equal(towerRewardName('RACING_TIME', 30), '30 Minutes Racing');
      assert.equal(towerRewardName('DISCOUNT', 10), '10% Booking Discount');
      assert.equal(towerRewardName('PASS', Number.NaN, 'Bronze Pass'), 'Bronze Pass');
      assert.equal(normalized[9].name, 'Bronze Pass');
      assert.equal(Object.hasOwn(normalized[9], 'passType'), false);
      assert.equal(Object.hasOwn(normalized[9], 'value'), false);
      assert.throws(() => normalizeTowerRewards(DEFAULT_TOWER_REWARDS.slice(0, 9)), /INVALID_TOWER_CONFIG/);
      assert.throws(() => normalizeTowerRewards(DEFAULT_TOWER_REWARDS.map((row) => ({ ...row, level: 1 }))), /INVALID_TOWER_CONFIG/);
      assert.throws(() => normalizeTowerRewards(DEFAULT_TOWER_REWARDS.map((row) => row.level === 5 ? { ...row, value: 101 } : row)), /INVALID_TOWER_CONFIG/);
      assert.throws(() => normalizeTowerRewards(DEFAULT_TOWER_REWARDS.map((row) => row.level === 10 ? { ...row, name: '' } : row)), /INVALID_TOWER_CONFIG/);
      assert.throws(() => normalizeTowerRewards(DEFAULT_TOWER_REWARDS.map((row) => row.level === 1 ? { ...row, value: 1.5 } : row)), /INVALID_TOWER_CONFIG/);
      assert.throws(() => normalizeTowerRewards(DEFAULT_TOWER_REWARDS.map((row) => row.level === 1 ? { ...row, value: 10001 } : row)), /INVALID_TOWER_CONFIG/);

      const legacyPass = normalizeTowerRewards(DEFAULT_TOWER_REWARDS.map((row) => row.level === 10
        ? { ...row, name: 'Gold Pass', value: 1800, passType: 'GOLD' }
        : row));
      assert.equal(legacyPass[9].name, 'Gold Pass');
      assert.equal(Object.hasOwn(legacyPass[9], 'passType'), false);
      assert.equal(Object.hasOwn(legacyPass[9], 'value'), false);
    });

    await suite.test('validates and snapshots independent floor risk', async () => {
      const normalized = normalizeTowerRedCardsPerFloor(DEFAULT_TOWER_RED_CARDS_PER_FLOOR);
      assert.deepEqual(normalized.map((row) => row.redCount), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
      assert.throws(() => normalizeTowerRedCardsPerFloor(normalized.slice(0, 9)), /INVALID_TOWER_RISK/);
      assert.throws(() => normalizeTowerRedCardsPerFloor(normalized.map((row) => ({ ...row, level: 1 }))), /INVALID_TOWER_RISK/);
      assert.throws(() => normalizeTowerRedCardsPerFloor(normalized.map((row) => row.level === 7 ? { ...row, redCount: 3 } : row)), /INVALID_TOWER_RISK/);

      await prisma.setting.delete({ where: { key: 'tower_red_cards_per_floor' } });
      const seededConfig = await getTowerConfig();
      assert.deepEqual(seededConfig.redCardsPerFloor, DEFAULT_TOWER_RED_CARDS_PER_FLOOR);
      assert.ok(await prisma.setting.findUnique({ where: { key: 'tower_red_cards_per_floor' } }));

      for (const [user, slot, expectedResult] of [
        [riskSafeUser, 'C', 'SAFE'],
        [riskLossUser, 'A', 'LOSS'],
      ] as const) {
        await grantManualTowerToken(user.id, `request-${suffix}-risk-${slot}`, admin.id, baseNow);
        const attempt = await startTowerAttempt(user.id, baseNow);
        assert.deepEqual(attempt.floors.map((floor) => floor.redCount), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
        assert.equal(Object.hasOwn(attempt, 'reveal'), false);
        assertActivePrivacy(attempt);
        const redCards = Array.from({ length: 10 }, (_, index) => index >= 6 ? ['A', 'B'] : ['A']);
        await prisma.towerAttempt.update({
          where: { id: attempt.attemptId },
          data: { currentLevel: 7, redCards: JSON.stringify(redCards) },
        });
        const result = await pickTowerCard(user.id, attempt.attemptId, towerCardId(attempt.attemptId, 7, slot), baseNow);
        assert.equal(result.result, expectedResult);
        if (expectedResult === 'LOSS') {
          assertTerminalReveal(result.attempt, [1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
        }
      }

      const allOneRed = DEFAULT_TOWER_RED_CARDS_PER_FLOOR.map((row) => ({ ...row, redCount: 1 as const }));
      await updateTowerAdminConfig({
        enabled: true,
        rewards: DEFAULT_TOWER_REWARDS,
        runDurationSeconds: 120,
        redCardsPerFloor: allOneRed,
      });
      const existingAttempt = await getTowerCurrent(riskSafeUser.id, baseNow);
      assert.deepEqual(existingAttempt.attempt?.floors.map((floor) => floor.redCount), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
      await grantManualTowerToken(riskLossUser.id, `request-${suffix}-risk-next`, admin.id, baseNow);
      const nextAttempt = await startTowerAttempt(riskLossUser.id, baseNow);
      assert.deepEqual(nextAttempt.floors.map((floor) => floor.redCount), Array(10).fill(1));
      const malformedLayout = Array.from({ length: 10 }, () => ['A']);
      malformedLayout[0] = ['A', 'A'];
      await prisma.towerAttempt.update({
        where: { id: nextAttempt.attemptId },
        data: { redCards: JSON.stringify(malformedLayout) },
      });
      await assert.rejects(
        () => getTowerCurrent(riskLossUser.id, baseNow),
        (error: TowerError) => error.code === 'BAD_TOWER_CONFIG',
      );
      await updateTowerAdminConfig({
        enabled: true,
        rewards: DEFAULT_TOWER_REWARDS,
        runDurationSeconds: 120,
        redCardsPerFloor: DEFAULT_TOWER_RED_CARDS_PER_FLOOR,
      });
    });

    await suite.test('one booking grants one immutable token and enforces ownership', async () => {
      const checkedIn = await booking(owner.id);
      const first = await grantTowerToken(checkedIn.id, { id: owner.id, role: 'USER' });
      await prisma.booking.update({ where: { id: checkedIn.id }, data: { notes: 'updated after grant' } });
      const retry = await grantTowerToken(checkedIn.id, { id: owner.id, role: 'USER' });

      assert.equal(first.created, true);
      assert.equal(retry.created, false);
      assert.equal(retry.token.id, first.token.id);
      assert.equal(first.token.source, 'CHECK_IN');
      assert.equal(first.token.sourceRefId, `CHECK_IN:${checkedIn.id}`);
      assert.equal(first.token.earnedAt.toISOString(), baseNow.toISOString());
      assert.equal(first.token.expiresAt.toISOString(), getTowerTokenExpiry(baseNow).toISOString());
      assert.equal(retry.token.expiresAt.toISOString(), first.token.expiresAt.toISOString());
      assert.equal(first.token.grantedById, null);

      await assert.rejects(
        () => grantTowerToken(checkedIn.id, { id: lossUser.id, role: 'USER' }),
        (error: TowerError) => error.code === 'FORBIDDEN',
      );
      const pending = await booking(owner.id, 'CONFIRMED');
      await assert.rejects(
        () => grantTowerToken(pending.id, { id: owner.id }),
        (error: TowerError) => error.code === 'INVALID_CHECKIN',
      );
      const unlinked = await booking(null, 'CONFIRMED', null);
      const firstUnlinkedCheckIn = await checkInBooking(unlinked.id);
      const retriedUnlinkedCheckIn = await checkInBooking(unlinked.id);
      assert.ok(firstUnlinkedCheckIn.checkedInAt);
      assert.equal(
        retriedUnlinkedCheckIn.checkedInAt?.toISOString(),
        firstUnlinkedCheckIn.checkedInAt?.toISOString(),
      );
      const linked = await booking(owner.id, 'CONFIRMED');
      const linkedCheckIn = await checkInBooking(linked.id, admin.id);
      assert.equal(linkedCheckIn.status, 'CHECKED_IN');
      assert.equal(await prisma.armoryDailyClaim.count({ where: { id: `checkin_${linked.id}` } }), 0);
      await assert.rejects(
        () => grantTowerToken(unlinked.id, { id: admin.id, role: 'ADMIN' }),
        (error: TowerError) => error.code === 'NO_LINKED_USER',
      );
      const foreign = await booking(owner.id);
      await assert.rejects(
        () => grantTowerToken(foreign.id, { id: lossUser.id }),
        (error: TowerError) => error.code === 'FORBIDDEN',
      );
    });

    await suite.test('two bookings create two tokens and earliest expiry is consumed first', async () => {
      const firstCheckIn = await booking(inventoryUser.id, 'CHECKED_IN', baseNow);
      const secondEarnedAt = new Date(baseNow.getTime() + 24 * oneHour);
      const inventoryNow = secondEarnedAt;
      const secondCheckIn = await booking(inventoryUser.id, 'CHECKED_IN', secondEarnedAt);
      const firstGrant = await grantTowerToken(firstCheckIn.id, { id: admin.id, role: 'ADMIN' });
      const secondGrant = await grantTowerToken(secondCheckIn.id, { id: admin.id, role: 'ADMIN' });
      const inventory = await getTowerCurrent(inventoryUser.id, inventoryNow);

      assert.equal(inventory.availableTokens, 2);
      assert.equal(inventory.nextTokenExpiresAt, firstGrant.token.expiresAt.toISOString());
      assert.notEqual(firstGrant.token.id, secondGrant.token.id);
      assert.notEqual(firstGrant.token.expiresAt.toISOString(), secondGrant.token.expiresAt.toISOString());

      const firstRun = await startTowerAttempt(inventoryUser.id, inventoryNow);
      const restored = await startTowerAttempt(inventoryUser.id, inventoryNow);
      assert.equal(restored.attemptId, firstRun.attemptId);
      const storedFirstRun = await prisma.towerAttempt.findUniqueOrThrow({ where: { id: firstRun.attemptId } });
      assert.equal(storedFirstRun.tokenId, firstGrant.token.id);
      const generatedLayout = JSON.parse(storedFirstRun.redCards) as string[][];
      assert.deepEqual(generatedLayout.map((slots) => slots.length), [1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
      assert.ok(generatedLayout.every((slots) => new Set(slots).size === slots.length));
      assert.equal((await getTowerCurrent(inventoryUser.id, inventoryNow)).availableTokens, 1);

      await prisma.towerAttempt.update({
        where: { id: firstRun.attemptId },
        data: { redCards: JSON.stringify(Array(10).fill('A')) },
      });
      const loss = await pickTowerCard(inventoryUser.id, firstRun.attemptId, firstRun.cards[0].id, inventoryNow);
      assert.equal(loss.attempt.status, 'LOST');

      const secondRun = await startTowerAttempt(inventoryUser.id, inventoryNow);
      assert.notEqual(secondRun.attemptId, firstRun.attemptId);
      const storedSecondRun = await prisma.towerAttempt.findUniqueOrThrow({ where: { id: secondRun.attemptId } });
      assert.equal(storedSecondRun.tokenId, secondGrant.token.id);
      assert.equal((await getTowerCurrent(inventoryUser.id, inventoryNow)).availableTokens, 0);
    });

    await suite.test('manual grants deduplicate retries while deliberate requests add tokens', async () => {
      await assert.rejects(
        () => grantManualTowerToken(owner.id, `request-${suffix}-unauthorized`, lossUser.id, baseNow),
        (error: TowerError) => error.code === 'FORBIDDEN',
      );
      const first = await grantManualTowerToken(owner.id, `request-${suffix}-1`, admin.id, baseNow);
      const retry = await grantManualTowerToken(owner.id, `request-${suffix}-1`, admin.id, new Date(baseNow.getTime() + oneHour));
      const second = await grantManualTowerToken(owner.id, `request-${suffix}-2`, admin.id, new Date(baseNow.getTime() + oneHour));

      assert.equal(first.created, true);
      assert.equal(retry.created, false);
      assert.equal(retry.token.id, first.token.id);
      assert.equal(retry.token.expiresAt.toISOString(), first.token.expiresAt.toISOString());
      assert.notEqual(second.token.id, first.token.id);
      assert.equal(first.token.source, 'ADMIN');
      assert.equal(first.token.grantedById, admin.id);
      assert.equal(first.token.expiresAt.toISOString(), getTowerTokenExpiry(baseNow).toISOString());
      assert.equal(second.token.expiresAt.toISOString(), getTowerTokenExpiry(new Date(baseNow.getTime() + oneHour)).toISOString());

      for (const quantity of [0, -1, 1.5, Number.NaN, 11]) {
        await assert.rejects(
          () => grantManualTowerTokens(batchUser.id, `request-${suffix}-invalid-quantity`, quantity, admin.id, baseNow),
          (error: TowerError) => error.code === 'INVALID_GRANT_REQUEST',
        );
      }

      const batchRequestId = `request-${suffix}-batch-10`;
      const batch = await grantManualTowerTokens(batchUser.id, batchRequestId, 10, admin.id, baseNow);
      const batchRetry = await grantManualTowerTokens(batchUser.id, batchRequestId, 10, admin.id, new Date(baseNow.getTime() + oneHour));
      assert.equal(batch.created, true);
      assert.equal(batch.createdCount, 10);
      assert.equal(batch.tokens.length, 10);
      assert.equal(new Set(batch.tokens.map((token) => token.id)).size, 10);
      assert.ok(batch.tokens.every((token) => token.source === 'ADMIN' && token.grantedById === admin.id));
      assert.ok(batch.tokens.every((token) => token.earnedAt.toISOString() === baseNow.toISOString()));
      assert.ok(batch.tokens.every((token) => token.expiresAt.toISOString() === getTowerTokenExpiry(baseNow).toISOString()));
      assert.equal(batchRetry.created, false);
      assert.equal(batchRetry.createdCount, 0);
      assert.deepEqual(batchRetry.tokens.map((token) => token.id), batch.tokens.map((token) => token.id));
      await assert.rejects(
        () => grantManualTowerTokens(batchUser.id, batchRequestId, 9, admin.id, baseNow),
        (error: TowerError) => error.code === 'INVALID_GRANT_REQUEST',
      );

      const anotherBatch = await grantManualTowerTokens(batchUser.id, `request-${suffix}-batch-2`, 2, admin.id, baseNow);
      assert.equal(anotherBatch.createdCount, 2);
      assert.equal((await getTowerCurrent(batchUser.id, baseNow)).availableTokens, 12);

      const found = await searchTowerUsers(`OWNER ${suffix}`.toUpperCase());
      assert.ok(found.length <= 10);
      assert.ok(found.some((user) => user.id === owner.id));
    });

    await suite.test('admin timer presets govern new climbs without changing an active deadline', async () => {
      for (const seconds of [60, 90, 120, 150, 180, 210, 240, 270, 300]) {
        assert.equal(normalizeTowerRunDuration(seconds), seconds);
      }
      for (const seconds of [0, 59, 61, 301, 150.5, 'two minutes']) {
        assert.throws(() => normalizeTowerRunDuration(seconds), /INVALID_TOWER_TIMER/);
      }

      const customRewards = DEFAULT_TOWER_REWARDS.map((reward) => reward.level === 1
        ? { ...reward, value: 11, name: '11 Minutes Gaming' }
        : reward);
      const configured = await updateTowerAdminConfig({
        enabled: true,
        rewards: customRewards,
        runDurationSeconds: 150,
      });
      assert.equal(configured.runDurationSeconds, 150);
      assert.equal(configured.rewards[0].value, 11);

      await prisma.setting.delete({ where: { key: 'tower_run_duration_seconds' } });
      const fallback = await getTowerConfig();
      assert.equal(fallback.runDurationSeconds, 120);
      assert.equal(fallback.rewards[0].value, 11);
      const seededTimer = await prisma.setting.findUnique({ where: { key: 'tower_run_duration_seconds' } });
      assert.equal(seededTimer?.value, '120');

      await updateTowerAdminConfig({ enabled: true, rewards: DEFAULT_TOWER_REWARDS, runDurationSeconds: 150 });
      await grantManualTowerToken(timerUser.id, `request-${suffix}-timer`, admin.id, baseNow);
      const attempt = await startTowerAttempt(timerUser.id, baseNow);
      assert.equal(attempt.runExpiresAt, new Date(baseNow.getTime() + 150_000).toISOString());
      assert.equal(attempt.climbDurationSeconds, 150);

      await updateTowerAdminConfig({ enabled: true, rewards: DEFAULT_TOWER_REWARDS, runDurationSeconds: 60 });
      const restored = await getTowerCurrent(timerUser.id, baseNow);
      assert.equal(restored.runDurationSeconds, 60);
      assert.equal(restored.attempt?.runExpiresAt, attempt.runExpiresAt);
      assert.equal(restored.attempt?.climbDurationSeconds, 150);

      await prisma.towerAttempt.update({
        where: { id: attempt.attemptId },
        data: { redCards: JSON.stringify(Array(10).fill('A')) },
      });
      const beforeBoundary = new Date(baseNow.getTime() + 149_999);
      const safe = await pickTowerCard(timerUser.id, attempt.attemptId, attempt.cards[1].id, beforeBoundary);
      assert.equal(safe.result, 'SAFE');
      await assert.rejects(
        () => claimTowerReward(timerUser.id, attempt.attemptId, new Date(baseNow.getTime() + 150_000)),
        (error: TowerError) => error.code === 'TOWER_RUN_EXPIRED',
      );

      await updateTowerAdminConfig({ enabled: true, rewards: DEFAULT_TOWER_REWARDS, runDurationSeconds: 120 });
    });

    await suite.test('promotional grants add one token to every user and deduplicate campaign retries', async () => {
      const firstRequestId = `promotion-${suffix}-first`;
      const secondRequestId = `promotion-${suffix}-second`;
      const cleanupPrefix = `PROMOTION:promotion-${suffix}-`;
      try {
        const recipientIds = (await prisma.user.findMany({
          where: { role: 'USER' },
          select: { id: true },
          orderBy: { id: 'asc' },
        })).map((user) => user.id);
        const ownerTokensBefore = await prisma.towerToken.count({ where: { userId: owner.id } });
        const preview = await getTowerPromotionPreview(baseNow);
        assert.equal(preview.enabled, true);
        assert.equal(preview.recipientCount, recipientIds.length);
        assert.equal(preview.expiresAt.toISOString(), getTowerTokenExpiry(baseNow).toISOString());

        await assert.rejects(
          () => grantPromotionalTowerTokens(`promotion-${suffix}-forbidden`, lossUser.id, baseNow),
          (error: TowerError) => error.code === 'FORBIDDEN',
        );
        await assert.rejects(
          () => grantPromotionalTowerTokens('bad', admin.id, baseNow),
          (error: TowerError) => error.code === 'INVALID_PROMOTION_REQUEST',
        );

        const first = await grantPromotionalTowerTokens(firstRequestId, admin.id, baseNow);
        const retry = await grantPromotionalTowerTokens(firstRequestId, admin.id, new Date(baseNow.getTime() + oneHour));
        assert.equal(first.created, true);
        assert.equal(first.createdCount, recipientIds.length);
        assert.equal(first.recipientCount, recipientIds.length);
        assert.equal(retry.created, false);
        assert.equal(retry.createdCount, 0);
        assert.equal(retry.recipientCount, recipientIds.length);
        assert.equal(retry.expiresAt.toISOString(), first.expiresAt.toISOString());

        const firstTokens = await prisma.towerToken.findMany({
          where: { source: 'PROMOTION', sourceRefId: { startsWith: `PROMOTION:${firstRequestId}:` } },
          orderBy: { userId: 'asc' },
        });
        assert.deepEqual(firstTokens.map((token) => token.userId), recipientIds);
        assert.ok(firstTokens.every((token) => token.grantedById === admin.id));
        assert.ok(firstTokens.every((token) => token.earnedAt.toISOString() === baseNow.toISOString()));
        assert.ok(firstTokens.every((token) => token.expiresAt.toISOString() === getTowerTokenExpiry(baseNow).toISOString()));
        assert.equal(new Set(firstTokens.map((token) => token.sourceRefId)).size, recipientIds.length);
        assert.equal(await prisma.towerToken.count({ where: { userId: admin.id, source: 'PROMOTION' } }), 0);
        assert.equal(await prisma.towerToken.count({ where: { userId: owner.id } }), ownerTokensBefore + 1);

        const concurrent = await Promise.all([
          grantPromotionalTowerTokens(secondRequestId, admin.id, baseNow),
          grantPromotionalTowerTokens(secondRequestId, admin.id, baseNow),
        ]);
        assert.equal(concurrent.filter((result) => result.created).length, 1);
        assert.ok(concurrent.every((result) => result.recipientCount === recipientIds.length));
        assert.equal(await prisma.towerToken.count({
          where: { source: 'PROMOTION', sourceRefId: { startsWith: `PROMOTION:${secondRequestId}:` } },
        }), recipientIds.length);

        const history = await getTowerAdminHistory({ query: owner.email, take: 50, now: baseNow });
        assert.ok(history.items.some((item) => item.source === 'PROMOTION' && item.grantedBy?.name === admin.name));

        await updateTowerAdminConfig({ enabled: false, rewards: DEFAULT_TOWER_REWARDS });
        assert.equal((await getTowerPromotionPreview(baseNow)).enabled, false);
        await assert.rejects(
          () => grantPromotionalTowerTokens(`promotion-${suffix}-disabled`, admin.id, baseNow),
          (error: TowerError) => error.code === 'TOWER_DISABLED',
        );
      } finally {
        await prisma.towerToken.deleteMany({ where: { source: 'PROMOTION', sourceRefId: { startsWith: cleanupPrefix } } });
        await updateTowerAdminConfig({ enabled: true, rewards: DEFAULT_TOWER_REWARDS });
      }
    });

    await suite.test('active response stays private and a safe floor can be cashed out', async () => {
      const first = await startTowerAttempt(owner.id, baseNow);
      const second = await startTowerAttempt(owner.id, baseNow);
      assert.equal(first.attemptId, second.attemptId);
      assert.equal(first.floors.length, 10);
      assert.equal(first.cards.length, 3);
      assertActivePrivacy(first);
      assertActivePrivacy(await getTowerCurrent(owner.id, baseNow));

      await prisma.towerAttempt.update({
        where: { id: first.attemptId },
        data: { redCards: JSON.stringify(Array(10).fill('A')) },
      });
      const safeCard = first.cards[1].id;
      const safe = await pickTowerCard(owner.id, first.attemptId, safeCard, baseNow);
      const duplicate = await pickTowerCard(owner.id, first.attemptId, safeCard, baseNow);
      assert.equal(safe.result, 'SAFE');
      assert.deepEqual(duplicate, safe);
      assert.equal(safe.attempt.canClaim, true);
      assert.equal(safe.attempt.cards.length, 0);
      assert.equal(safe.attempt.history.length, 1);
      assertActivePrivacy(safe);
      const restoredDecision = await getTowerCurrent(owner.id, baseNow);
      assert.equal(restoredDecision.attempt?.canClaim, true);
      assert.equal(restoredDecision.attempt?.cards.length, 0);
      await assert.rejects(
        () => pickTowerCard(owner.id, first.attemptId, first.cards[2].id, baseNow),
        (error: TowerError) => error.code === 'INVALID_CARD',
      );
      await assert.rejects(
        () => pickTowerCard(owner.id, first.attemptId, towerCardId(first.attemptId, 2, 'B'), baseNow),
        (error: TowerError) => error.code === 'CLIMB_DECISION_REQUIRED',
      );
      await assert.rejects(
        () => pickTowerCard(lossUser.id, first.attemptId, first.cards[1].id, baseNow),
        (error: TowerError) => error.code === 'FORBIDDEN',
      );

      const consumed = await prisma.towerAttempt.findUniqueOrThrow({
        where: { id: first.attemptId },
        include: { token: true },
      });
      const claimNow = new Date(consumed.runExpiresAt.getTime() - 1);
      const [claim, retry] = await Promise.all([
        claimTowerReward(owner.id, first.attemptId, claimNow),
        claimTowerReward(owner.id, first.attemptId, claimNow),
      ]);
      assert.ok(claim.ticket);
      assert.equal(JSON.parse(claim.ticket.rewardSnapshot).gamingMinutes, 10);
      assert.equal(claim.ticket.expiresAt.toISOString(), consumed.token.expiresAt.toISOString());
      const claimHistory = await getTowerAdminHistory({ query: owner.email, status: 'REWARD_CLAIMED', now: claimNow });
      assert.equal(claimHistory.items[0]?.claimedRewardName, '10 Minutes Gaming');
      assert.equal(claimHistory.items[0]?.rewardTicket?.id, claim.ticket.id);
      assert.equal(retry.ticket.id, claim.ticket.id);
      const lateRetry = await claimTowerReward(owner.id, first.attemptId, consumed.token.expiresAt);
      assert.equal(lateRetry.ticket.id, claim.ticket.id);
      assert.equal(claim.attempt.status, 'CLAIMED');
      assertTerminalReveal(claim.attempt);
      const recoveredClaim = await getTowerCurrent(owner.id, baseNow, { recoveryAttemptId: first.attemptId });
      assert.equal(recoveredClaim.attempt?.status, 'CLAIMED');
      assertTerminalReveal(recoveredClaim.attempt!);
      const secondVisibleTicket = await prisma.armoryTicket.create({
        data: {
          userId: owner.id,
          rewardSnapshot: JSON.stringify({
            source: 'Tower of Rewards', rewardId: 'tower-extra', rewardType: 'RACING_TIME',
            description: '20 Minutes Racing', value: 20, racingMinutes: 20,
          }),
          code: `TWR-LIST-${suffix}`,
          source: 'TOWER',
          sourceRefId: `tower-list-${suffix}`,
          claimDate: getArmoryToday(baseNow),
          expiresAt: consumed.token.expiresAt,
        },
      });
      const expiredTowerTicket = await prisma.armoryTicket.create({
        data: {
          userId: owner.id,
          rewardSnapshot: JSON.stringify({
            source: 'Tower of Rewards', rewardId: 'tower-expired', rewardType: 'GAMING_TIME',
            description: 'Expired Tower reward', value: 10, gamingMinutes: 10,
          }),
          code: `TWR-EXPIRED-${suffix}`,
          source: 'TOWER',
          sourceRefId: `tower-expired-${suffix}`,
          claimDate: getArmoryToday(baseNow),
          expiresAt: baseNow,
        },
      });
      const refreshedClaim = await getTowerCurrent(owner.id, baseNow);
      assert.equal(refreshedClaim.attempt, null);
      assert.deepEqual(
        new Set(refreshedClaim.rewardTickets.map((ticket) => ticket.id)),
        new Set([claim.ticket.id, secondVisibleTicket.id]),
      );
      assert.ok(refreshedClaim.rewardTickets.every((ticket) => {
        assert.deepEqual(Object.keys(ticket).sort(), ['expiresAt', 'id', 'reward']);
        return !JSON.stringify(ticket).includes('"code"');
      }));
      assert.equal(refreshedClaim.rewardTickets.some((ticket) => ticket.id === expiredTowerTicket.id), false);
      const claimSource = { source: 'TOWER', sourceRefId: first.attemptId };
      assert.equal(await prisma.armoryTicket.count({ where: claimSource }), 1);

      const beforeExpiry = new Date(secondVisibleTicket.expiresAt.getTime() - 1);
      assert.equal((await redeemArmoryTicket(secondVisibleTicket.id, beforeExpiry)).status, 'REDEEMED');
      assert.equal((await getTowerCurrent(owner.id, beforeExpiry)).rewardTickets.some((ticket) => ticket.id === secondVisibleTicket.id), false);

      const armoryTicket = await prisma.armoryTicket.create({
        data: {
          userId: owner.id,
          rewardSnapshot: JSON.stringify({ description: 'Armory regression ticket' }),
          code: `ARMORY-${suffix}`,
          source: 'ARMORY',
          claimDate: '2030-08-20',
          expiresAt: getTowerTokenExpiry(baseNow),
        },
      });
      const nextCalendarDay = new Date(baseNow.getTime() + 23 * oneHour);
      const artifactHistory = await getArmoryConsumedSets(armoryTicket.claimDate);
      assert.ok(artifactHistory.some(ticket => ticket.id === armoryTicket.id));
      assert.ok(artifactHistory.every(ticket => ticket.id !== secondVisibleTicket.id && ticket.id !== expiredTowerTicket.id));
      await assert.rejects(() => redeemArmoryTicket(armoryTicket.id, nextCalendarDay), /TICKET_EXPIRED/);
      assert.equal((await redeemArmoryTicket(armoryTicket.id, baseNow)).status, 'REDEEMED');

      const currentClaimDate = getArmoryToday();
      const currentExpiry = new Date(Date.now() + oneHour);
      const artifactListTicket = await prisma.armoryTicket.create({
        data: {
          userId: owner.id,
          rewardSnapshot: JSON.stringify({ rewardType: 'GAMING_MINUTES', gamingMinutes: 15, description: 'Artifact list reward' }),
          code: `ARMORY-LIST-${suffix}`,
          source: 'ARMORY',
          sourceRefId: `armory-list-${suffix}`,
          claimDate: currentClaimDate,
          expiresAt: currentExpiry,
        },
      });
      const hiddenTowerTicket = await prisma.armoryTicket.create({
        data: {
          userId: owner.id,
          rewardSnapshot: JSON.stringify({ rewardType: 'GAMING_TIME', gamingMinutes: 15, description: 'Tower-only reward' }),
          code: `TWR-HIDDEN-${suffix}`,
          source: 'TOWER',
          sourceRefId: `tower-hidden-${suffix}`,
          claimDate: currentClaimDate,
          expiresAt: currentExpiry,
        },
      });
      const armoryState = await getArmoryState(owner.id);
      assert.equal(armoryState.tickets.some((ticket) => ticket.id === artifactListTicket.id), true);
      assert.equal(armoryState.tickets.some((ticket) => ticket.id === hiddenTowerTicket.id), false);
    });

    await suite.test('a red card ends the climb without a ticket and permits the next token', async () => {
      const firstCheckIn = await booking(lossUser.id, 'CHECKED_IN', baseNow);
      const secondCheckIn = await booking(lossUser.id, 'CHECKED_IN', new Date(baseNow.getTime() + oneHour));
      await grantTowerToken(firstCheckIn.id, { id: lossUser.id });
      await grantTowerToken(secondCheckIn.id, { id: lossUser.id });
      const attempt = await startTowerAttempt(lossUser.id, baseNow);
      await prisma.towerAttempt.update({ where: { id: attempt.attemptId }, data: { redCards: JSON.stringify(Array(10).fill('A')) } });
      await pickTowerCard(lossUser.id, attempt.attemptId, attempt.cards[1].id, baseNow);
      const continued = await continueTowerAttempt(lossUser.id, attempt.attemptId, 1, baseNow);
      const continuedRetry = await continueTowerAttempt(lossUser.id, attempt.attemptId, 1, baseNow);
      assert.equal(continued.canClaim, false);
      assert.equal(continued.securedReward, null);
      assert.deepEqual(continuedRetry, continued);
      assert.equal((await getTowerCurrent(lossUser.id, baseNow)).attempt?.canClaim, false);
      assert.equal(continued.cards.length, 3);
      await assert.rejects(
        () => claimTowerReward(lossUser.id, attempt.attemptId, baseNow),
        (error: TowerError) => error.code === 'CLIMB_COMMITTED',
      );
      const loss = await pickTowerCard(lossUser.id, attempt.attemptId, continued.cards[0].id, baseNow);

      assert.equal(loss.result, 'LOSS');
      assert.equal(loss.attempt.securedReward, null);
      assert.equal(loss.attempt.rewardAddedToVault, false);
      assert.equal(loss.attempt.canClaim, false);
      const lost = await prisma.towerAttempt.findUniqueOrThrow({ where: { id: attempt.attemptId } });
      assert.equal(lost.securedLevel, 0);
      assert.equal(lost.claimedAt, null);
      const replay = await pickTowerCard(lossUser.id, attempt.attemptId, continued.cards[0].id, lost.runExpiresAt);
      assert.equal(replay.result, 'LOSS');
      assert.equal(replay.attempt.status, 'LOST');
      assert.equal(replay.attempt.rewardAddedToVault, false);
      assertTerminalReveal(loss.attempt);
      assert.equal((await getTowerCurrent(lossUser.id, baseNow)).attempt, null);
      const recoveredLoss = await getTowerCurrent(lossUser.id, baseNow, { recoveryAttemptId: attempt.attemptId });
      assert.equal(recoveredLoss.attempt?.status, 'LOST');
      assertTerminalReveal(recoveredLoss.attempt!);
      assert.equal((await getTowerCurrent(owner.id, baseNow, { recoveryAttemptId: attempt.attemptId })).attempt, null);
      await assert.rejects(() => claimTowerReward(lossUser.id, attempt.attemptId, baseNow), TowerError);
      assert.equal(await prisma.armoryTicket.count({ where: { source: 'TOWER', sourceRefId: attempt.attemptId } }), 0);
      assert.notEqual((await startTowerAttempt(lossUser.id, baseNow)).attemptId, attempt.attemptId);
    });

    await suite.test('guarded picks complete floor ten and claimable completion blocks another run', async () => {
      const checkedIn = await booking(completeUser.id);
      await grantTowerToken(checkedIn.id, { id: completeUser.id });
      await grantManualTowerToken(completeUser.id, `request-${suffix}-complete-next`, admin.id, baseNow);
      const attempt = await startTowerAttempt(completeUser.id, baseNow);
      await prisma.towerAttempt.update({ where: { id: attempt.attemptId }, data: { redCards: JSON.stringify(Array(10).fill('A')) } });
      const concurrent = await Promise.all([
        pickTowerCard(completeUser.id, attempt.attemptId, attempt.cards[1].id, baseNow),
        pickTowerCard(completeUser.id, attempt.attemptId, attempt.cards[1].id, baseNow),
      ]);
      assert.deepEqual(concurrent[0], concurrent[1]);
      let result = concurrent[0];
      for (let level = 2; level <= 10; level += 1) {
        const continued = await continueTowerAttempt(completeUser.id, attempt.attemptId, level - 1, baseNow);
        result = await pickTowerCard(completeUser.id, attempt.attemptId, continued.cards[1].id, baseNow);
      }
      assert.equal(result.completed, true);
      assert.equal(result.attempt.status, 'COMPLETED');
      assert.equal((await prisma.towerAttempt.findUniqueOrThrow({ where: { id: attempt.attemptId } })).securedLevel, 10);
      assertTerminalReveal(result.attempt);
      assert.equal((await getTowerCurrent(completeUser.id, baseNow)).attempt?.status, 'COMPLETED');
      await assert.rejects(
        () => startTowerAttempt(completeUser.id, baseNow),
        (error: TowerError) => error.code === 'ACTIVE_ATTEMPT_EXISTS',
      );
      const completeDeadline = new Date(result.attempt.runExpiresAt);
      const completion = await claimTowerReward(completeUser.id, attempt.attemptId, new Date(completeDeadline.getTime() - 1));
      assert.ok(completion.ticket);
      assert.equal(JSON.parse(completion.ticket.rewardSnapshot).rewardType, 'PASS');
      assert.equal(JSON.parse(completion.ticket.rewardSnapshot).description, 'Bronze Pass');
      const replay = await claimTowerReward(completeUser.id, attempt.attemptId, completeDeadline);
      assert.equal(replay.ticket?.id, completion.ticket.id);
      const historyQuery = { query: completeUser.email, status: 'REWARD_CLAIMED', now: completeDeadline };
      const history = await getTowerAdminHistory(historyQuery);
      assert.deepEqual(history.items[0]?.rewardTicket, { id: completion.ticket.id, name: 'Bronze Pass', expiresAt: completion.ticket.expiresAt, status: 'Available' });
      const ticketId = completion.ticket.id;
      await assert.rejects(() => redeemTowerRewardTicket(ticketId, completeUser.id), { code: 'FORBIDDEN' });
      await assert.rejects(() => redeemTowerRewardTicket(ticketId, admin.id, () => completion.ticket!.expiresAt), { code: 'TICKET_EXPIRED' });
      const otherTicket = await prisma.armoryTicket.findFirst({ where: { source: 'ARMORY' }, select: { id: true } });
      assert.ok(otherTicket);
      await assert.rejects(() => redeemTowerRewardTicket(otherTicket.id, admin.id), { code: 'TICKET_NOT_FOUND' });
      const fulfilled = await Promise.all([
        redeemTowerRewardTicket(ticketId, admin.id, () => completeDeadline),
        redeemTowerRewardTicket(ticketId, admin.id, () => completeDeadline),
      ]);
      assert.deepEqual(fulfilled, [{ id: ticketId, status: 'Redeemed' }, { id: ticketId, status: 'Redeemed' }]);
      assert.equal((await prisma.passPurchase.count({ where: { userId: completeUser.id } })), 0);
      assert.equal((await getTowerAdminHistory(historyQuery)).items[0]?.rewardTicket?.status, 'Redeemed');
      await assert.rejects(() => redeemArmoryTicket(completion.ticket!.id, completeDeadline), /TICKET_REDEEMED/);
      assert.notEqual((await startTowerAttempt(completeUser.id, completeDeadline)).attemptId, attempt.attemptId);
    });

    await suite.test('the 120-second boundary forfeits rewards and unlocks the next token', async () => {
      const firstCheckIn = await booking(timeoutUser.id, 'CHECKED_IN', baseNow);
      const secondCheckIn = await booking(timeoutUser.id, 'CHECKED_IN', new Date(baseNow.getTime() + oneHour));
      await grantTowerToken(firstCheckIn.id, { id: timeoutUser.id });
      await grantTowerToken(secondCheckIn.id, { id: timeoutUser.id });
      const attempt = await startTowerAttempt(timeoutUser.id, baseNow);
      assert.equal(attempt.runExpiresAt, new Date(baseNow.getTime() + 120_000).toISOString());
      assert.equal(attempt.serverNow, baseNow.toISOString());
      await prisma.towerAttempt.update({
        where: { id: attempt.attemptId },
        data: { redCards: JSON.stringify(Array(10).fill('A')) },
      });

      const boundary = new Date(attempt.runExpiresAt);
      const beforeBoundary = new Date(boundary.getTime() - 1);
      const safe = await pickTowerCard(timeoutUser.id, attempt.attemptId, attempt.cards[1].id, beforeBoundary);
      assert.equal(safe.result, 'SAFE');
      assert.equal(safe.attempt.canClaim, true);

      await assert.rejects(
        () => pickTowerCard(timeoutUser.id, attempt.attemptId, attempt.cards[1].id, boundary),
        (error: TowerError) => error.code === 'TOWER_RUN_EXPIRED',
      );
      await assert.rejects(
        () => claimTowerReward(timeoutUser.id, attempt.attemptId, boundary),
        (error: TowerError) => error.code === 'TOWER_RUN_EXPIRED',
      );

      const restored = await getTowerCurrent(timeoutUser.id, boundary);
      assert.equal(restored.attempt, null);
      const recovered = await getTowerCurrent(timeoutUser.id, boundary, { recoveryAttemptId: attempt.attemptId });
      assert.equal(recovered.attempt?.status, 'TIMED_OUT');
      assert.equal(recovered.attempt?.securedReward, null);
      assert.equal(recovered.attempt?.canClaim, false);
      assertTerminalReveal(recovered.attempt!);
      assert.equal(await prisma.armoryTicket.count({ where: { source: 'TOWER', sourceRefId: attempt.attemptId } }), 0);
      assert.equal((await getTowerHomePrompt(timeoutUser.id, boundary))?.kind, 'TOKEN');
      assert.notEqual((await startTowerAttempt(timeoutUser.id, boundary)).attemptId, attempt.attemptId);
    });

    await suite.test('the exact expiry boundary excludes tokens and blocks play and claims', async () => {
      const checkedIn = await booking(expiryUser.id);
      const granted = await grantTowerToken(checkedIn.id, { id: expiryUser.id });
      const beforeBoundary = new Date(granted.token.expiresAt.getTime() - 1);
      assert.equal((await getTowerCurrent(expiryUser.id, beforeBoundary)).availableTokens, 1);
      const attempt = await startTowerAttempt(expiryUser.id, beforeBoundary);
      assert.equal(attempt.runExpiresAt, granted.token.expiresAt.toISOString());
      await prisma.towerAttempt.update({ where: { id: attempt.attemptId }, data: { redCards: JSON.stringify(Array(10).fill('A')) } });
      await pickTowerCard(expiryUser.id, attempt.attemptId, attempt.cards[1].id, beforeBoundary);
      const boundary = new Date(granted.token.expiresAt);

      await assert.rejects(
        () => pickTowerCard(expiryUser.id, attempt.attemptId, attempt.cards[1].id, boundary),
        (error: TowerError) => error.code === 'TOWER_EXPIRED',
      );
      await assert.rejects(
        () => claimTowerReward(expiryUser.id, attempt.attemptId, boundary),
        (error: TowerError) => error.code === 'TOWER_EXPIRED',
      );
      const restored = await getTowerCurrent(expiryUser.id, boundary);
      assert.equal(restored.availableTokens, 0);
      assert.equal(restored.nextTokenExpiresAt, null);
      assert.equal(restored.attempt, null);
      const recovered = await getTowerCurrent(expiryUser.id, boundary, { recoveryAttemptId: attempt.attemptId });
      assert.equal(recovered.attempt?.status, 'EXPIRED');
      assert.equal(recovered.attempt?.securedReward, null);
      assertTerminalReveal(recovered.attempt!);
      assert.equal(await getTowerHomePrompt(expiryUser.id, boundary), null);
    });

    await suite.test('homepage prompt covers available and unfinished attempts only', async () => {
      assert.equal(await getTowerHomePrompt(bannerUser.id, baseNow), null);
      const checkedIn = await booking(bannerUser.id);
      await grantTowerToken(checkedIn.id, { id: bannerUser.id });
      assert.equal((await getTowerHomePrompt(bannerUser.id, baseNow))?.kind, 'TOKEN');
      const attempt = await startTowerAttempt(bannerUser.id, baseNow);
      assert.equal((await getTowerHomePrompt(bannerUser.id, baseNow))?.kind, 'ATTEMPT');
      assert.equal((await getTowerHomePrompt(bannerUser.id, baseNow))?.canCollect, false);
      await prisma.towerAttempt.update({ where: { id: attempt.attemptId }, data: { redCards: JSON.stringify(Array(10).fill('A')) } });
      await pickTowerCard(bannerUser.id, attempt.attemptId, attempt.cards[1].id, baseNow);
      assert.equal((await getTowerHomePrompt(bannerUser.id, baseNow))?.canCollect, true);
      assert.equal(await getTowerHomePrompt(bannerUser.id, new Date(attempt.runExpiresAt)), null);
    });

    await suite.test('admin token history is source-aware, filterable, and cursor paginated', async () => {
      const firstPage = await getTowerAdminHistory({ take: 2, query: suffix, now: baseNow });
      assert.equal(firstPage.items.length, 2);
      assert.ok(firstPage.nextCursor);
      assert.ok(firstPage.items.every((item) => item.earnedAt instanceof Date));
      const secondPage = await getTowerAdminHistory({ take: 2, query: suffix, cursor: firstPage.nextCursor!, now: baseNow });
      assert.ok(secondPage.items.length > 0);
      assert.ok(firstPage.items.every((item) => ['ADMIN', 'CHECK_IN', 'PROMOTION'].includes(item.source)));
      const timedOut = await getTowerAdminHistory({
        status: 'NO_REWARD',
        query: `timeout ${suffix}`,
        now: new Date(baseNow.getTime() + 120_000),
      });
      assert.ok(timedOut.items.length > 0);
      assert.ok(timedOut.items.every((item) => item.adminStatus === 'NO_REWARD' && item.attempt?.securedLevel === 0));
      const expired = await getTowerAdminHistory({ status: 'EXPIRED', query: suffix, now: getTowerTokenExpiry(baseNow) });
      assert.ok(expired.items.length > 0);
      assert.ok(expired.items.every((item) => item.adminStatus === 'EXPIRED' || item.attempt?.status !== 'IN_PROGRESS'));
    });
  } finally {
    await updateTowerAdminConfig({ enabled: true, rewards: DEFAULT_TOWER_REWARDS, runDurationSeconds: 120, redCardsPerFloor: DEFAULT_TOWER_RED_CARDS_PER_FLOOR });
    await prisma.station.delete({ where: { id: station.id } });
    const testUserIds = [...users.map((user) => user.id), admin.id];
    // Check-in now also records Forge and Balloon token grants as receipts, which restrict user deletion.
    await prisma.rewardReceipt.deleteMany({ where: { actorId: { in: testUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: testUserIds } } });
  }
});
