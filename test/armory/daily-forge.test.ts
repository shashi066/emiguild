import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ensureArmoryDefaults,
  forgeArtifact,
  friendlyArmoryError,
  reforgeArmoryArtifact,
  serializeArmoryState,
  serializeArmoryActionResult,
  getArmoryState,
  getArmoryToday,
  getForgeAvailability,
} from '../../lib/armory';
import { prisma } from '../../lib/prisma';
import { DEFAULT_THUNDER } from '../../lib/thunder-forge';
import { ASCENSION_KEY as key, DEFAULT_ASCENSION } from '../../lib/ascension-settings';

import { grantForgeCheckInToken, grantManualForgeTokens, grantPromotionalForgeTokens, readForgeTokens } from '../../lib/forge-tokens';
import { getNextIstMidnight } from '../../lib/armory-clock';

const grant = (id: string, bookingId = crypto.randomUUID(), at = new Date()) =>
  prisma.$transaction(tx => grantForgeCheckInToken(tx, id, bookingId, at));

const disposable = /^file:.*(?:test|signal-relay)/i.test(process.env.DATABASE_URL ?? '');

async function configure(config: typeof DEFAULT_ASCENSION) {
  const value = JSON.stringify(config);
  await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

async function restore(previous: { value: string } | null) {
  if (previous) await prisma.setting.update({ where: { key }, data: { value: previous.value } });
  else await prisma.setting.deleteMany({ where: { key } });
}

test('Classic Forge requires a token and rejects duplicate rewards', { skip: !disposable }, async () => {
  await ensureArmoryDefaults();
  const previous = await prisma.setting.findUnique({ where: { key } });
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const user = await prisma.user.create({
    data: {
      name: 'Daily Forge Security Test',
      email: `daily-forge-${suffix}@example.test`,
      password: 'test-only',
    },
  });

  try {
    await configure({ ...DEFAULT_ASCENSION, enabled: false });
    assert.equal((await getArmoryState(user.id)).forge.canForge, false);
    const booking = crypto.randomUUID();
    assert.equal(await grant(user.id, booking), true);
    assert.equal(await grant(user.id, booking), false);
    const before = await getArmoryState(user.id);
    assert.equal(before.forge.canForge, true);
    assert.equal(typeof before.serverNow, 'string');
    assert.equal(typeof before.forge.nextResetAt, 'string');

    const firstClaim = await forgeArtifact(user.id, { action: 'draw', requestId: crypto.randomUUID() });
    assert.ok(firstClaim.selected && firstClaim.todayClaim);
    const tiers = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];
    assert.equal(firstClaim.cards.length, 4);
    const minimum = Math.min(...firstClaim.cards.map(card => { assert.equal(typeof card, 'string'); return tiers.indexOf(String(card)); }));
    assert.equal(firstClaim.selected.set.rarity, tiers[minimum]);
    assert.ok(firstClaim.cards.filter(card => card === tiers[minimum]).length >= 2);
    assert.equal(firstClaim.todayClaim.claimDate, getArmoryToday() + ':token:' + firstClaim.roundId);

    const after = await getArmoryState(user.id);
    assert.equal(after.forge.canForge, false);
    assert.equal(after.forge.claimedToday, true);
    assert.equal(after.forge.reason, 'empty');

    await assert.rejects(
      () => forgeArtifact(user.id, { action: 'draw', requestId: crypto.randomUUID() }),
      /NO_FORGE_TOKEN/,
    );

    const [dailyClaims, inventory] = await Promise.all([
      prisma.armoryDailyClaim.count({
        where: {
          userId: user.id,
          claimDate: firstClaim.todayClaim.claimDate,
        },
      }),
      prisma.armoryInventory.aggregate({
        where: { userId: user.id },
        _sum: { quantity: true },
      }),
    ]);

    assert.equal(dailyClaims, 1);
    assert.equal(inventory._sum.quantity, 1);
  } finally {
    await restore(previous);
    await prisma.rewardReceipt.deleteMany({ where: { actorId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
});

// Serialize these fixtures with the legacy case above. They change the same admin setting.
test('Unversioned Thunder hands survive rollout and resolve once under the saved rules', { skip: !disposable }, async () => {
  await ensureArmoryDefaults();
  const previous = await prisma.setting.findUnique({ where: { key } });
  const ids: string[] = [];
  const player = async () => {
    const user = await prisma.user.create({
      data: { name: 'Thunder Test', email: `forge-${crypto.randomUUID()}@example.test`, password: 'test-only' },
    });
    ids.push(user.id);
    return user.id;
  };
  const quantity = async (userId: string) => {
    const { _sum } = await prisma.armoryInventory.aggregate({ where: { userId }, _sum: { quantity: true } });
    return _sum.quantity ?? 0;
  };
  try {
    await configure(DEFAULT_ASCENSION);
    const seedHand = async (actorId: string, rarity = 'BRONZE') => {
      const roundId = crypto.randomUUID();
      const cards = [rarity, rarity === 'BRONZE' ? 'SILVER' : 'BRONZE', 'GOLD', 'PLATINUM'];
      const settings = { ...DEFAULT_THUNDER, bronze: [0, 0, 100], configured: true };
      const round = { cards, roundId, phase: 'pending', rarity, selected: null, todayClaim: null,
        action: 'draw', canStrike: true, rescue: settings.rescue, bronze: settings.bronze };
      await prisma.rewardReceipt.create({ data: { actorId, operation: 'THUNDER_FORGE',
        requestId: 'thunder_' + getArmoryToday(), fingerprint: roundId,
        response: JSON.stringify({ round, settings, initialCards: cards }) } });
    };
    const user = await player();
    const other = await player();
    await seedHand(user);
    await seedHand(other);
    const draw = await forgeArtifact(user, { action: 'draw' });
    assert.ok('phase' in draw && draw.phase === 'pending');
    assert.equal(draw.selected, null);
    assert.equal(draw.rarity, 'BRONZE');
    assert.equal(await quantity(user), 0);
    const roundId = draw.roundId;
    const refresh = await getArmoryState(user);
    assert.equal(refresh.forge.round?.roundId, roundId);
    assert.doesNotMatch(JSON.stringify(serializeArmoryState(refresh)), /"(?:rescue|bronze|weights)":/);
    assert.equal(refresh.forge.claimedToday, false);
    assert.equal((await getForgeAvailability(user)).pending, true);
    assert.deepEqual(refresh.forge.round?.cards, draw.cards);
    const replay = await forgeArtifact(user, { action: 'draw' });
    assert.deepEqual(replay.cards, draw.cards);
    const keep = await forgeArtifact(other, { action: 'draw' });
    assert.ok('roundId' in keep);
    await assert.rejects(() => forgeArtifact(other, { action: 'strike', roundId }), /INVALID_FORGE_ROUND/);
    assert.equal(await quantity(other), 0);
    const kept = await forgeArtifact(other, { action: 'keep', roundId: keep.roundId });
    assert.equal(kept.selected?.set.rarity, 'BRONZE');
    assert.equal(await quantity(other), 1);

    // A mode change must not strand a pending hand or change the promised odds.
    await configure({ ...DEFAULT_ASCENSION, enabled: false });
    assert.equal((await getArmoryState(user)).forge.thunderEnabled, true);
    const strikes = await Promise.all([0, 1].map(() => forgeArtifact(user, { action: 'strike', roundId })));
    for (const strike of strikes) {
      assert.equal(strike.selected?.set.rarity, 'SILVER');
      assert.equal(strike.selected?.id, strikes[0].selected?.id);
    }
    assert.equal(await quantity(user), 1);
    assert.equal(await prisma.armoryDailyClaim.count({ where: { userId: user } }), 1);

    await configure(DEFAULT_ASCENSION);
    const failed = await player();
    await seedHand(failed, 'SHATTERED');
    const shattered = await forgeArtifact(failed, { action: 'draw' });
    assert.ok('roundId' in shattered);
    const loss = await forgeArtifact(failed, { action: 'keep', roundId: shattered.roundId });
    assert.ok('phase' in loss && loss.phase === 'resolved');
    assert.equal(loss.selected, null);
    assert.equal((await getArmoryState(failed)).forge.canForge, false);
    assert.equal((await getForgeAvailability(failed)).missed, true);
    const retry = await forgeArtifact(failed, { action: 'draw' });
    assert.ok('roundId' in retry && retry.roundId === shattered.roundId);
    assert.equal(await quantity(failed), 0);
  } finally {
    await restore(previous);
    await prisma.rewardReceipt.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
});

test('Ascension token draws and Reforge are independent, private and replay-safe', { skip: !disposable }, async t => {
  await ensureArmoryDefaults();
  const previous = await prisma.setting.findUnique({ where: { key } });
  const ids: string[] = [];
  async function player() {
    const user = await prisma.user.create({ data: {
      name: 'Ascension fixture', email: 'asc-' + crypto.randomUUID() + '@example.test', password: 'test-only',
    } });
    ids.push(user.id);
    return user.id;
  }
  const inventory = (userId: string) => prisma.armoryInventory.findMany({ where: { userId } });
  const privateKeys = /"(?:weights|slotWeights|thresholds|dropPercentage|slotDropPercentage|rescue|bronze|initialCards|fingerprint)":/;
  const draw = (userId: string, difficulty: keyof typeof DEFAULT_ASCENSION.weights) =>
    forgeArtifact(userId, { action: 'draw', difficulty, requestId: crypto.randomUUID() });
  try {
    await configure({ ...DEFAULT_ASCENSION, enabled: true, reforgeEnabled: true, reforgeLimit: 1,
      weights: { ...DEFAULT_ASCENSION.weights, easy: [100, 0, 0, 0, 0], medium: [0, 100, 0, 0, 0], hard: [0, 0, 0, 100, 0], expert: [0, 0, 0, 0, 100] } });
    await t.test('a pause on another instance blocks warm-cache draws without spending a token', async () => {
      const id = await player();
      await draw(id, 'easy');
      await grant(id);
      const where = { key: 'armory_enabled' };
      const { value } = await prisma.setting.findUniqueOrThrow({ where });
      await prisma.setting.update({ where, data: { value: 'false' } });
      try {
        await assert.rejects(draw(id, 'expert'), /ARMORY_DISABLED/);
        assert.equal((await readForgeTokens(prisma, id, new Date())).tokenCount, 1);
        assert.deepEqual(await inventory(id), []);
      } finally {
        await prisma.setting.update({ where, data: { value } });
      }
    });
    await t.test('winning cards determine the slot within the chosen rarity', async () => {
      for (const [mode, rarity, slot, floor] of [['medium', 'SILVER', 'BOOTS', 1], ['hard', 'GOLD', 'ARMOR', 3]] as const) {
        const id = await player();
        const round = await draw(id, mode);
        assert.equal(round.selected?.set.rarity, rarity);
        assert.equal(round.selected?.slotType, slot);
        assert.ok(round.multiplier && round.multiplier >= floor && round.multiplier < floor + 1);
        await assert.rejects(draw(id, 'expert'), /NO_FORGE_TOKEN/);
        assert.equal((await inventory(id)).length, 1);
      }
    });
    await t.test('concurrent wins save a single artifact and restore the same cards', async () => {
      const id = await player();
      const requestId = crypto.randomUUID();
      const repeat = () => forgeArtifact(id, { action: 'draw', difficulty: 'expert', requestId });
      const [one, two] = await Promise.all([repeat(), repeat()]);
      assert.equal(one.selected?.set.rarity, 'PLATINUM');
      assert.equal(one.selected?.slotType, 'HEADGEAR');
      assert.ok((one.multiplier ?? 0) >= 4);
      assert.equal(one.cards.length, 3);
      assert.deepEqual(one.cards, two.cards);
      assert.equal(one.selected?.id, two.selected?.id);
      const rows = await inventory(id);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].quantity, 1);
      const state = await getArmoryState(id);
      assert.equal(state.forge.canForge, false);
      assert.deepEqual(state.forge.round?.cards, one.cards);
      assert.doesNotMatch(JSON.stringify(serializeArmoryState(state)), privateKeys);
      assert.doesNotMatch(JSON.stringify(serializeArmoryActionResult(one)), privateKeys);
      assert.equal(await prisma.armoryDailyClaim.count({ where: { userId: id } }), 1);
    });
    await t.test('a free draw wins once even if two tabs submit different requests with a token available', async () => {
      const id = await player();
      await grant(id);
      assert.equal((await getArmoryState(id)).forge.dailyAvailable, true);
      const free = (requestId: string) =>
        forgeArtifact(id, { action: 'draw', difficulty: 'expert', expectFree: true, requestId });
      const requests = [crypto.randomUUID(), crypto.randomUUID()];
      const actions = await Promise.allSettled(requests.map(free));
      const winner = actions.findIndex(a => a.status === 'fulfilled');
      assert.notEqual(winner, -1);
      const rejected = actions[1 - winner];
      assert.ok(rejected.status === 'rejected');
      assert.match(String(rejected.reason), /DAILY_FORGE_USED/);
      const after = (await getArmoryState(id)).forge;
      assert.equal(after.dailyAvailable, false);
      assert.equal(after.tokenCount, 1);
      assert.equal(after.canForge, true);
      const replay = await free(requests[winner]);
      assert.equal(replay.todayClaim?.claimDate, getArmoryToday());
      assert.equal((await draw(id, 'hard')).tokenCount, 0);
      assert.equal((await free(requests[winner])).roundId, replay.roundId);
      assert.equal(await prisma.armoryDailyClaim.count({ where: { userId: id } }), 2);
    });
    await t.test('distinct draws cannot race for a single token', async () => {
      const id = await player();
      await grant(id);
      await draw(id, 'easy');
      const actions = await Promise.allSettled([draw(id, 'expert'), draw(id, 'hard')]);
      assert.equal(actions.filter(a => a.status === 'fulfilled').length, 1);
      assert.equal((await inventory(id)).length, 1);
      assert.equal((await getArmoryState(id)).forge.tokenCount, 0);
    });
    await t.test('grant retries, oldest expiry, sequential wins and historical replay', async () => {
      const id = await player();
      const admin = await player();
      await grant(id);
      await grant(admin);
      await draw(admin, 'easy');
      await draw(id, 'easy');
      await prisma.user.update({ where: { id: admin }, data: { role: 'ADMIN' } });
      const now = new Date();
      const midnight = getNextIstMidnight(now);
      const requestId = crypto.randomUUID();
      await grant(id, crypto.randomUUID(), new Date(now.getTime() - 86400000));
      const manual = () => grantManualForgeTokens(id, requestId, 2, admin);
      assert.equal((await manual()).created, true);
      assert.equal((await manual()).created, false);
      const promotion = () => grantPromotionalForgeTokens(requestId, admin);
      assert.equal((await promotion()).created, true);
      assert.equal((await promotion()).created, false);
      assert.equal((await getArmoryState(admin)).forge.tokenCount, 1);
      await draw(admin, 'hard');
      const spent = (await getArmoryState(admin)).forge;
      assert.equal(spent.tokenCount, 0);
      assert.equal(spent.canForge, false);
      await assert.rejects(draw(admin, 'hard'), /NO_FORGE_TOKEN/);
      const before = await getArmoryState(id);
      assert.equal(before.forge.tokenCount, 5);
      assert.equal(before.forge.nextTokenExpiresAt, midnight.toISOString());
      const first = () => forgeArtifact(id, { action: 'draw', difficulty: 'hard', requestId });
      const one = await first();
      assert.equal(one.tokenCount, 4);
      assert.equal(one.nextTokenExpiresAt, getNextIstMidnight(midnight).toISOString());
      await draw(id, 'expert');
      assert.equal((await first()).roundId, one.roundId);
      assert.equal((await inventory(id)).length, 2);
      assert.equal((await readForgeTokens(prisma, id, midnight)).tokenCount, 3);
      assert.equal((await readForgeTokens(prisma, id, getNextIstMidnight(midnight))).tokenCount, 0);
    });
    await t.test('a stale or future day cannot spend the current IST draw', async () => {
      const id = await player();
      const requestId = crypto.randomUUID();
      const action = (forgeDate: string) => forgeArtifact(id, { action: 'draw', difficulty: 'expert', requestId, forgeDate });
      for (const delta of [-1, 1]) {
        const day = getArmoryToday(new Date(Date.now() + delta * 86_400_000));
        await assert.rejects(action(day), error => {
          const friendly = friendlyArmoryError(error);
          return friendly.status === 409 && friendly.code === 'FORGE_DAY_CHANGED';
        });
      }
      assert.equal((await getForgeAvailability(id)).canForge, true);
      assert.deepEqual(await inventory(id), []);
      const current = await getArmoryState(id);
      assert.equal((await action(current.today)).selected?.set.rarity, 'PLATINUM');
    });
    await t.test('a miss survives refresh and switching difficulty until next IST day', async () => {
      const id = await player();
      // @ts-expect-error Exercise invalid input arriving from an untyped caller.
      await assert.rejects(forgeArtifact(id, { action: 'draw', difficulty: 'impossible' }), /INVALID_DIFFICULTY/);
      const miss = await draw(id, 'easy');
      assert.equal(miss.selected, null);
      assert.equal(miss.rarity, 'NONE');
      assert.equal((await getForgeAvailability(id)).missed, true);
      assert.equal((await getArmoryState(id)).forge.canForge, false);
      await assert.rejects(draw(id, 'expert'), /NO_FORGE_TOKEN/);
      assert.equal((await inventory(id)).length, 0);
      assert.equal(await prisma.armoryDailyClaim.count({ where: { userId: id } }), 0);
      const midnight = new Date((await getForgeAvailability(id)).nextResetAt);
      assert.equal((await getForgeAvailability(id, midnight)).canForge, true);
    });
    await t.test('Reforge preserves the last equipped piece, works at Platinum and cannot charge twice', async () => {
      const userId = await player();
      const { id: artifactId } = await prisma.armoryArtifact.findFirstOrThrow({
        where: { setId: 'platinum_sovereign', slotType: 'BOOTS' },
      });
      const row = await prisma.armoryInventory.create({ data: { userId, artifactId, quantity: 3 } });
      const requestId = crypto.randomUUID();
      const reforge = () => reforgeArmoryArtifact(userId, artifactId, requestId);
      await assert.rejects(reforge, /REFORGE_COPIES/);
      await prisma.armoryLoadout.create({ data: { userId, bootsArtifactId: artifactId } });
      await assert.rejects(reforge, /REFORGE_COPIES/);
      await prisma.armoryInventory.update({ where: { id: row.id }, data: { quantity: 4 } });
      const [one, two] = await Promise.all([reforge(), reforge()]);
      assert.equal([one, two].filter(result => result.replayed).length, 1);
      assert.equal(one.crafted.set.rarity, 'PLATINUM');
      assert.equal(one.crafted.id, two.crafted.id);
      assert.equal(one.reforgeRemaining, 0);
      const rows = await inventory(userId);
      assert.equal(rows.reduce((total, piece) => total + piece.quantity, 0), 2);
      assert.ok(rows.some(piece => piece.artifactId === artifactId && piece.quantity > 0));
      const state = await getArmoryState(userId);
      assert.equal(state.loadout.BOOTS?.id, artifactId);
      assert.equal(state.forge.canForge, true);
      assert.equal(state.reforge.remaining, 0);
      assert.deepEqual(state.reforge.requestIds, [requestId]);
      await prisma.armoryInventory.update({ where: { id: row.id }, data: { quantity: 4 } });
      await assert.rejects(reforgeArmoryArtifact(userId, artifactId, crypto.randomUUID()), /REFORGE_LIMIT/);
      assert.equal((await draw(userId, 'expert')).selected?.set.rarity, 'PLATINUM');
    });
  } finally {
    await restore(previous);
    await prisma.rewardReceipt.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
});
