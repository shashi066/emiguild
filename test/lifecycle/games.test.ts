import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '../../lib/prisma';
import { ensureArmoryDefaults } from '../../lib/armory';
import { GameId } from '../../lib/lifecycle/rules';
import { getVaultState } from '../../lib/lifecycle/server';
import { getVaultSummary } from '../../lib/lifecycle/summary';
import { gameLoaders, loadGameSections, artifactProgress, guess36Progress, spinProgress, towerProgress, guildDropProgress } from '../../lib/lifecycle/games';
import { getTowerProgressSnapshot } from '../../lib/tower';
import { getEffectiveSpinDate } from '../../lib/daily-spin';
import { selectVaultAction } from '../../lib/lifecycle/vault-presentation';

const now = new Date('2026-10-01T10:00:00Z');
const later = new Date(now.getTime() + 3600000);

test('one failed game keeps other game sections and does not fabricate messaging items', async () => {
  const loaders = { ...gameLoaders };
  for (const id of Object.keys(loaders) as GameId[]) loaders[id] = async () => {
    if (id === 'tower') throw new Error('simulated database failure');
    return { items: [], game: { id, title: id, status: 'empty', summary: 'No current activity', details: [], href: '/', action: 'View' } };
  };
  const sections = await loadGameSections('test', now, loaders);
  assert.equal(sections.length, 5);
  assert.equal(sections.find((row) => row.game.id === 'tower')?.game.status, 'error');
  assert.equal(sections.filter((row) => row.game.status === 'empty').length, 4);
  assert.deepEqual(sections.flatMap((row) => row.items), []);
});

test('game progress uses owned, published, current account state without writes', { skip: !process.env.LIFECYCLE_DB_TESTS }, async (t) => {
  assert.match(process.env.DATABASE_URL ?? '', /^file:.*lifecycle-test/);
  const prefix = `progress-${Date.now()}`;
  const user = await prisma.user.create({ data: { name: 'Progress player', email: `${prefix}@example.test`, password: 'test' } });
  const other = await prisma.user.create({ data: { name: 'Other player', email: `${prefix}-other@example.test`, password: 'test' } });
  const settingsBefore = await prisma.setting.findMany();
  const setting = (key: string, value: string) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  try {
    await ensureArmoryDefaults();
    await Promise.all(['armory_enabled', 'daily_spin_enabled', 'tower_enabled', 'guess_36_mines_enabled'].map((key) => setting(key, 'true')));
    await setting('daily_spin_reset_hour', '0');
    const empty = await getVaultState(user.id, now);
    assert.equal(empty.games.length, 5);
    assert.ok(empty.games.every((row) => row.status !== 'error'));
    assert.equal(empty.games.find((row) => row.id === 'guild-drop')?.status, 'empty');
    assert.equal(await prisma.guess36Round.count({ where: { roundDate: '2026-10-01' } }), 0, 'read-only Vault must not create today’s round');

    await t.test('Guild Expedition uses owned live tokens and preserves legacy ticket links', async () => {
      const state = (await guess36Progress(user.id, now)).game;
      assert.equal(state.status, 'empty');
      assert.equal(state.facts?.expedition?.tokenCount, 0);
      assert.equal(state.action, 'Open Guess 36');
      const today = await prisma.guess36Round.create({ data: { id: `${prefix}-today`, roundDate: '2026-10-01' } });
      await prisma.guess36Entry.create({ data: { userId: user.id, roundId: today.id, selectionType: 'RANGE', selectionValue: 2 } });
      assert.equal((await guess36Progress(user.id, now)).game.facts?.expedition?.tokenCount, 0);
      await prisma.guess36Token.create({ data: {
        userId: user.id, source: 'ADMIN', sourceRefId: `${prefix}-token`, earnedAt: now, expiresAt: later,
      } });
      const ready = (await guess36Progress(user.id, now)).game;
      assert.equal(ready.status, 'available');
      assert.equal(ready.facts?.expedition?.tokenCount, 1);
      assert.deepEqual(ready.details, ['1 play left.']);
      assert.deepEqual(ready.deadline, { at: later.toISOString(), label: 'Next expiry' });
      assert.equal(ready.action, 'Play Expedition');
      assert.equal((await guess36Progress(user.id, later)).game.facts?.expedition?.tokenCount, 0);
      assert.equal((await guess36Progress(other.id, now)).game.facts?.expedition?.tokenCount, 0);
      await setting('guess_36_mines_enabled', 'false');
      const paused = (await guess36Progress(other.id, now)).game;
      assert.equal(paused.status, 'disabled');
      assert.equal(paused.summary, 'New runs are paused');
      const ticket = await prisma.armoryTicket.create({ data: {
        userId: user.id, code: `${prefix}-guess-reward`, source: 'GUESS_36', claimDate: '2026-09-30',
        expiresAt: later, rewardSnapshot: JSON.stringify({ reward: { type: 'GAMING_TIME', name: '30 minutes gaming', value: 30 } }),
      } });
      try { assert.ok((await getVaultState(user.id, now)).items.some(item => item.id === `ticket:${ticket.id}` && item.href === '/guess-36')); }
      finally { await prisma.armoryTicket.delete({ where: { id: ticket.id } }); }
      await setting('guess_36_mines_enabled', 'true');
    });
    await t.test('the bell ignores unsettled games and counts individual usable tickets until exact expiry', async () => {
      const { pendingCount } = await getVaultSummary(other.id, now);
      const entry = await prisma.guess36Entry.create({ data: {
        userId: other.id, roundId: `${prefix}-today`, gameMode: 'MINES', mineStatus: 'ACTIVE', mineExpiresAt: later,
      } });
      assert.equal((await getVaultSummary(other.id, now)).pendingCount, pendingCount);
      await prisma.guess36Entry.update({ where: { id: entry.id }, data: { mineExpiresAt: now } });
      const ticket = { userId: other.id, source: 'GUESS_36', rewardSnapshot: '{}', expiresAt: later };
      await prisma.armoryTicket.createMany({ data: [
        { ...ticket, code: prefix + '-one' },
        { ...ticket, code: prefix + '-two' },
        { ...ticket, code: prefix + '-used', status: 'REDEEMED' },
      ] });
      assert.equal((await getVaultSummary(other.id, now)).pendingCount, pendingCount + 2);
      assert.equal((await getVaultSummary(user.id, now)).pendingCount, 0);
      assert.equal((await getVaultSummary(other.id, later)).pendingCount, 0);
      await prisma.armoryTicket.deleteMany({ where: { userId: other.id, code: { startsWith: prefix } } });
      assert.equal((await getVaultSummary(other.id, now)).pendingCount, pendingCount);
    });

    await t.test('Spin displays one opportunity then used, daily reward, and actual streak', async () => {
      const loot = await prisma.lootItem.create({ data: { id: `${prefix}-loot`, name: 'Progress reward', rarity: 'COMMON', weight: 1 } });
      await setting('daily_spin_retries_enabled', 'true'); await setting('daily_spin_max_retries', '100');
      assert.equal((await spinProgress(user.id, now)).game.summary, 'Daily spin available');
      await prisma.userDailySpin.create({ data: { userId: user.id, spinDate: getEffectiveSpinDate(0, now).spinDate, lootItemId: loot.id, attempts: 100 } });
      const used = await spinProgress(user.id, now);
      assert.equal(used.game.summary, 'Today’s spin used');
      assert.equal(used.items.length, 0);
      assert.equal(used.game.progress?.current, 1);
      assert.ok(used.game.details.some((line) => line.includes('Progress reward')));
      await setting('daily_spin_enabled', 'false');
      assert.equal((await spinProgress(user.id, now)).game.status, 'disabled');
      await setting('daily_spin_enabled', 'true');
    });
    await t.test('Artifacts count owned copies and equipped matching pieces before offering a set reward', async () => {
      const artifacts = await prisma.armoryArtifact.findMany({ where: { setId: 'iron_vanguard' } });
      for (const artifact of artifacts) await prisma.armoryInventory.create({ data: { userId: user.id, artifactId: artifact.id, quantity: 1 } });
      const ids = Object.fromEntries(artifacts.map((artifact) => [artifact.slotType, artifact.id]));
      await prisma.armoryLoadout.create({ data: { userId: user.id, headgearArtifactId: ids.HEADGEAR, armorArtifactId: ids.ARMOR, glovesArtifactId: ids.GLOVES, bootsArtifactId: ids.BOOTS } });
      const full = await artifactProgress(user.id, now);
      assert.equal(full.game.progress?.current, 4);
      assert.equal(full.game.facts?.ownedArtifacts, 4);
      assert.equal(full.game.facts?.slots?.filter((slot) => slot.name).length, 4);
      assert.equal(full.game.facts?.canClaim, true);
      const equippedGoal = full.game.facts?.goals?.find((goal) => goal.id === 'iron_vanguard');
      assert.equal(equippedGoal?.missingOwned, 0);
      assert.equal(equippedGoal?.needsEquipment, false);
      assert.ok(full.game.details.includes('4 artifacts owned.'));
      assert.ok(full.game.details.some((line) => line.includes('ready to exchange')));
      await prisma.armoryDailyClaim.create({ data: { userId: user.id, claimDate: '2026-10-01', artifactId: ids.HEADGEAR } });
      assert.equal((await artifactProgress(user.id, now)).game.summary, 'Today’s artifact forged');
      await setting('armory_enabled', 'false');
      assert.equal((await artifactProgress(user.id, now)).game.status, 'disabled');
      await setting('armory_enabled', 'true');
    });
    await t.test('Tower exposes secured progress without card layouts and respects exact run expiry', async () => {
      const token = await prisma.towerToken.create({ data: { userId: user.id, expiresAt: later, status: 'USED' } });
      await prisma.towerToken.create({ data: { userId: user.id, expiresAt: later } });
      await prisma.towerToken.create({ data: { userId: other.id, expiresAt: later } });
      const reward = { id: 'test-reward', name: '30 minutes gaming', type: 'GAMING_TIME', value: 30 };
      const attempt = await prisma.towerAttempt.create({ data: { userId: user.id, tokenId: token.id, currentLevel: 3, securedLevel: 3, securedRewardSnapshot: JSON.stringify(reward),
        redCards: JSON.stringify(Array(10).fill('A')), resolvedPicks: JSON.stringify([{ level: 3, cardSlot: 'B', cardId: 'test', result: 'SAFE' }]), startedAt: now, runExpiresAt: later } });
      const state = await towerProgress(user.id, now);
      assert.equal(state.game.summary, 'Reward ready to claim'); assert.equal(state.game.progress?.current, 3);
      assert.equal(state.items.length, 1);
      assert.equal(state.game.facts?.tokenCount, 1);
      assert.deepEqual(state.game.facts?.tokenExpiries, [later.toISOString()]);
      assert.equal(state.game.details[0], '1 play left.');
      assert.deepEqual(state.game.deadline, { at: later.toISOString(), label: 'Run ends' });
      assert.equal(state.game.facts?.rewardName, '30 minutes gaming');
      const snapshot = await getTowerProgressSnapshot(user.id, now);
      assert.ok(!JSON.stringify(snapshot.attempt).includes('redCards'));
      assert.ok(!JSON.stringify(snapshot.attempt).includes('cards'));
      await prisma.towerAttempt.update({ where: { id: attempt.id }, data: { runExpiresAt: now } });
      const ready = (await towerProgress(user.id, now)).game;
      assert.equal(ready.summary, 'Ready to climb');
      assert.deepEqual(ready.deadline, { at: later.toISOString(), label: 'Next expiry' });
      await setting('tower_enabled', 'false'); assert.equal((await towerProgress(user.id, now)).game.status, 'disabled'); await setting('tower_enabled', 'true');
    });
    await t.test('Guild Drop shows owned entries and latest published outcome, excluding drafts', async () => {
      for (const [suffix, status] of [['active', 'ACTIVE'], ['draft', 'DRAFT'], ['won', 'CLOSED']]) {
        const draw = await prisma.luckyDraw.create({ data: { id: `${prefix}-${suffix}`, title: `${suffix} draw`, prize: 'Gaming time', status,
          endsAt: now, ...(suffix === 'won' ? { winnerId: user.id, winnerPickedAt: now } : {}) } });
        await prisma.drawEntry.create({ data: { userId: user.id, drawId: draw.id } });
      }
      const state = await guildDropProgress(user.id, now);
      assert.ok(state.game.details.some((line) => line.includes('awaiting result')));
      assert.ok(state.game.details.some((line) => line.includes('you won')));
      assert.ok(!state.game.details.some((line) => line.includes('draft')));
    });
    await t.test('only live drops the user has not entered take first Vault priority', async () => {
      const eligibleId = `${prefix}-unentered-live`;
      for (const [suffix, data] of [
        ['unentered-live', { status: 'ACTIVE', startsAt: now, endsAt: later }],
        ['future', { status: 'ACTIVE', startsAt: later, endsAt: null }],
        ['expired', { status: 'ACTIVE', endsAt: now }],
        ['closed-no-entry', { status: 'CLOSED', endsAt: later }],
        ['draft-no-entry', { status: 'DRAFT', endsAt: later }],
      ] as const) {
        await prisma.luckyDraw.create({ data: { id: `${prefix}-${suffix}`, title: suffix, prize: 'Gaming time', ...data } });
      }
      const before = (await guildDropProgress(user.id, now)).game;
      assert.deepEqual(before.facts?.liveDrops?.map(drop => drop.id), [eligibleId]);
      assert.equal(selectVaultAction([before], now)?.game.id, 'guild-drop');
      await prisma.drawEntry.create({ data: { userId: user.id, drawId: eligibleId } });
      const after = (await guildDropProgress(user.id, now)).game;
      assert.deepEqual(after.facts?.liveDrops, []);
      assert.equal(selectVaultAction([after], now), null);
      assert.ok(after.facts?.events?.some(event => event.id === eligibleId), 'joined drop remains in entry history');
      const otherPlayer = (await guildDropProgress(other.id, now)).game;
      assert.ok(otherPlayer.facts?.liveDrops?.some(drop => drop.id === eligibleId));
    });
    await t.test('Vault reads leave account, game records, and settings untouched', async () => {
      const before = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      const settings = await prisma.setting.findMany({ orderBy: { key: 'asc' } });
      const rounds = await prisma.guess36Round.findMany({ orderBy: { roundDate: 'asc' } });
      const state = await getVaultState(user.id, now);
      assert.equal(state.games.length, 5); assert.ok(state.games.every((row) => row.status !== 'error'));
      const tickets = state.items.filter(item => item.kind === 'reward' && Date.parse(item.validUntil) > now.getTime());
      assert.equal((await getVaultSummary(user.id, now)).pendingCount, tickets.length);
      assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }), before);
      assert.deepEqual(await prisma.setting.findMany({ orderBy: { key: 'asc' } }), settings);
      assert.deepEqual(await prisma.guess36Round.findMany({ orderBy: { roundDate: 'asc' } }), rounds);
    });
  } finally {
    await prisma.tournament.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.watchParty.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.luckyDraw.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.guess36Round.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
    await prisma.lootItem.deleteMany({ where: { id: `${prefix}-loot` } });
    await prisma.setting.deleteMany({ where: { key: { notIn: settingsBefore.map((row) => row.key) } } });
    for (const row of settingsBefore) await prisma.setting.update({ where: { key: row.key }, data: { value: row.value } });
    await prisma.$disconnect();
  }
});
