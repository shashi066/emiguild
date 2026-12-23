import { prisma } from '@/lib/prisma';
import { detectCompleteSet, getForgeAvailability } from '@/lib/armory';
import { getSpinState } from '@/lib/daily-spin';
import { getMineProgressSnapshot } from '@/lib/guess-36-mines';
import { getTowerProgressSnapshot } from '@/lib/tower';
import { NEXT_PLAY_EXPIRY_LABEL, playBalanceUnit } from '@/lib/game-play-balance';
import { GameId, GameProgress, VaultItem } from './rules';

export type GameResult = { game: GameProgress; items: VaultItem[] };
export const GAME_LINKS: Record<GameId, { title: string; href: string }> = {
  guess36: { title: 'Guess 36', href: '/guess-36' },
  spin: { title: 'Guild Spin', href: '/daily-spin' },
  artifacts: { title: 'Artifacts', href: '/armory' },
  tower: { title: 'Tower', href: '/tower' },
  'guild-drop': { title: 'Guild Drop', href: '/draws' },
};
function game(id: GameId, data: Partial<GameProgress>): GameProgress {
  return { id, ...GAME_LINKS[id], status: 'empty', summary: 'No current activity', details: [], action: 'View game', ...data };
}
export async function guess36Progress(userId: string, now: Date): Promise<GameResult> {
  const state = await getMineProgressSnapshot(userId, now);
  const run = state.run;
  const active = run?.status === 'ACTIVE';
  const eligibility = state.eligibility;
  const available = state.enabled && eligibility.tokenCount > 0;
  const { tokenCount, nextTokenExpiresAt } = eligibility;
  return { items: [], game: game('guess36', {
    status: active ? 'active' : available ? 'available' : !state.enabled ? 'disabled' : run ? 'completed' : 'empty',
    summary: active ? `${run.greens}/5 rewards found` : !state.enabled ? 'New runs are paused' : available ? 'Your Guild Expedition is ready' : run?.practice ? 'Practice run complete' : run?.reward ? `${run.reward.name} secured` : 'Earn a token to play',
    details: [`${tokenCount} ${playBalanceUnit(tokenCount)}.`],
    facts: { expedition: { ...eligibility, enabled: state.enabled, recoveryKey: state.recoveryKey } },
    deadline: active ? { at: run.expiresAt, label: 'Run ends' }
      : nextTokenExpiresAt ? { at: nextTokenExpiresAt, label: NEXT_PLAY_EXPIRY_LABEL } : undefined,
    action: active ? 'Resume Expedition' : available ? 'Play Expedition' : 'Open Guess 36',
  }) };
}

export async function spinProgress(userId: string, now: Date): Promise<GameResult> {
  const state = await getSpinState(userId, now);
  const playable = state.items.some((item) => item.weight > 0);
  const available = state.canSpin && playable;
  const summary = !state.settings.enabled ? 'Daily spin is paused' : state.spin ? 'Today’s spin used' : available ? 'Daily spin available' : 'No spin rewards configured';
  const details = ['One spin each day.'];
  const rarity = state.legendary.enabled ? 'LEGENDARY' : 'EPIC';
  if (state.spin?.lootItem) details.push(`Today’s reward: ${state.spin.lootItem.name}.`);
  details.push(state.legendary.enabled
    ? `Legendary Guarantee: ${state.legendary.current} of 30 days. Missing a daily spin resets progress; Epic rewards preserve it.`
    : `Current streak: ${state.streak.current} of ${state.streak.target} days. Epic and legendary rewards reset the streak.`);
  const item: VaultItem = { id: 'spin', kind: 'spin', sourceRef: `DailySpin:${userId}:${state.spinDate}`, title: 'Daily spin available',
    description: 'Your daily spin is ready. One spin each day.', href: '/daily-spin', action: 'Open Guild Spin', validUntil: state.nextReset.toISOString(), expires: false };
  return { items: available ? [item] : [], game: game('spin', {
    status: !state.settings.enabled ? 'disabled' : state.spin ? 'completed' : available ? 'available' : 'empty',
    summary, details, action: 'Open Guild Spin',
    facts: { dailyAvailable: available, usedToday: !!state.spin, rewardName: state.spin?.lootItem?.name, legendary: state.legendary,
      goals: state.settings.enabled && state.items.some((item) => item.weight > 0 && (item.rarity ?? '').toUpperCase() === rarity)
        ? [state.legendary.enabled
          ? { id: 'spin-legendary', title: 'Legendary spin reward', current: state.legendary.current, total: 30, reward: 'A Legendary reward on the guarantee spin' }
          : { id: 'spin', title: 'Epic spin reward', current: state.streak.current, total: state.streak.target, reward: 'An Epic reward on the milestone spin' }] : [] },
    progress: { current: state.streak.current, total: state.streak.target, label: 'Daily spin streak' },
    deadline: { at: state.nextReset.toISOString(), label: 'Daily reset' },
  }) };
}

export async function artifactProgress(userId: string, now: Date, includeGoals = true): Promise<GameResult> {
  const [forge, inventory, loadout, sets] = await Promise.all([
    getForgeAvailability(userId, now),
    prisma.armoryInventory.findMany({ where: { userId, quantity: { gt: 0 } }, select: { artifactId: true, quantity: true } }),
    prisma.armoryLoadout.findUnique({ where: { userId }, include: {
      headgear: { include: { set: true } }, armor: { include: { set: true } },
      gloves: { include: { set: true } }, boots: { include: { set: true } },
    } }),
    includeGoals ? prisma.armorySet.findMany({ where: { active: true, rewards: { some: { active: true } } }, include: { artifacts: true, rewards: { where: { active: true } } } }) : Promise.resolve([]),
  ]);
  const equipped = { HEADGEAR: loadout?.headgear ?? null, ARMOR: loadout?.armor ?? null, GLOVES: loadout?.gloves ?? null, BOOTS: loadout?.boots ?? null };
  const pieces = Object.values(equipped).filter((piece) => piece && inventory.some((row) => row.artifactId === piece.id));
  const groups = new Map<string, { count: number; name: string }>();
  for (const piece of pieces) if (piece) groups.set(piece.setId, { count: (groups.get(piece.setId)?.count ?? 0) + 1, name: piece.set.name });
  const leading = [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))[0];
  const setId = detectCompleteSet(equipped);
  const reward = setId && pieces.length === 4 ? await prisma.armorySetReward.findUnique({ where: { setId } }) : null;
  const details = [`${inventory.reduce((sum, row) => sum + row.quantity, 0)} artifacts owned.`,
    leading ? `${leading.name}: ${leading.count} of 4 matching pieces equipped.` : 'No matching set equipped.',
    reward?.active ? 'Your equipped set is ready to exchange for its reward.' : 'Equip four matching pieces to unlock a set reward.'];
  const forgeTitle = forge.pending ? 'Finish your Forge draw' : forge.dailyAvailable ? 'Free Forge draw ready' : 'Forge Token ready';
  const items: VaultItem[] = forge.canForge || forge.pending ? [{ id: 'forge', kind: 'forge', sourceRef: `DailyForge:${userId}:${forge.today}`,
    title: forgeTitle,
    description: forge.pending ? 'Your cards are waiting until midnight IST.' : 'Draw your cards for a chance at an artifact.',
    href: '/armory', action: 'Open Armory', validUntil: forge.pending || forge.dailyAvailable ? forge.nextResetAt : forge.nextTokenExpiresAt ?? forge.nextResetAt,
    expires: !forge.pending && !forge.dailyAvailable && !!forge.nextTokenExpiresAt }] : [];
  return { items, game: game('artifacts', {
    status: !forge.enabled ? 'disabled' : forge.pending ? 'active' : forge.canForge || reward?.active ? 'available' : forge.claimedToday ? 'completed' : pieces.length ? 'active' : 'empty',
    summary: !forge.enabled ? 'Forge is paused' : forge.pending || forge.canForge ? forgeTitle
      : forge.missed ? 'No artifact this round' : forge.claimedToday ? 'Today’s artifact forged' : 'Forge unavailable',
    facts: { tokenCount: forge.tokenCount, ownedArtifacts: inventory.reduce((sum, row) => sum + row.quantity, 0), dailyAvailable: forge.dailyAvailable, usedToday: forge.claimedToday || forge.missed, canClaim: !!reward?.active,
      slots: Object.entries(equipped).map(([slot, piece]) => ({ slot, name: piece && inventory.some((row) => row.artifactId === piece.id) ? piece.name : null })),
      goals: sets.filter((set) => set.artifacts.length === 4).map((set) => {
        const owned = set.artifacts.filter((piece) => inventory.some((row) => row.artifactId === piece.id)).length;
        return { id: set.id, title: set.name, current: owned, total: 4, reward: set.rewards[0].description, missingOwned: 4 - owned, needsEquipment: owned === 4 && setId !== set.id };
      }),
    },
    details, progress: { current: leading?.count ?? 0, total: 4, label: 'Matching equipped set' },
    deadline: forge.pending ? { at: forge.nextResetAt, label: 'Saved hand expires' } : forge.nextTokenExpiresAt ? { at: forge.nextTokenExpiresAt, label: 'Next Forge Token expires' } : undefined, action: 'Open Armory',
  }) };
}

export async function towerProgress(userId: string, now: Date): Promise<GameResult> {
  const state = await getTowerProgressSnapshot(userId, now);
  const { attempt, tokens } = state;
  const details = [`${tokens.length} ${playBalanceUnit(tokens.length)}.`];
  if (attempt) {
    details.push(`Current floor: ${attempt.level} of ${attempt.totalLevels}.`);
    if (attempt.canClaim && attempt.securedReward) details.push(`Available to claim: ${attempt.securedReward.name}.`);
  }
  const items: VaultItem[] = state.enabled ? tokens.map((token) => ({ id: `token:${token.id}`, kind: 'token', sourceRef: `TowerToken:${token.id}`,
    title: '1 Tower Token available', description: 'A token in your account is ready to use.', href: '/tower', action: 'Open Tower', validUntil: token.expiresAt.toISOString(), expires: true })) : [];
  return { items, game: game('tower', {
    status: !state.enabled ? 'disabled' : attempt ? 'active' : tokens.length ? 'available' : 'empty',
    summary: !state.enabled ? 'Tower is paused' : attempt?.canClaim ? 'Reward ready to claim' : attempt ? 'Climb in progress' : tokens.length ? 'Ready to climb' : 'No current climb',
    details, action: 'Open Tower',
    facts: { review: state.review, tokenCount: tokens.length, tokenExpiries: tokens.map((token) => token.expiresAt.toISOString()), canClaim: attempt?.canClaim ?? false, rewardName: attempt?.securedReward?.name },
    ...(attempt ? { progress: { current: attempt.level, total: attempt.totalLevels, label: 'Tower floor' }, deadline: { at: attempt.runExpiresAt, label: 'Run ends' } }
      : tokens[0] ? { deadline: { at: tokens[0].expiresAt.toISOString(), label: NEXT_PLAY_EXPIRY_LABEL } } : {}),
  }) };
}

export async function guildDropProgress(userId: string, now: Date): Promise<GameResult> {
  const [current, latest, live] = await Promise.all([
    prisma.drawEntry.findMany({ where: { userId, draw: { status: { in: ['ACTIVE', 'CLOSED'] }, winnerPickedAt: null } }, include: { draw: true }, orderBy: { createdAt: 'desc' } }),
    prisma.drawEntry.findFirst({ where: { userId, draw: { status: 'CLOSED', winnerId: { not: null }, winnerPickedAt: { lte: now } } }, include: { draw: true }, orderBy: { draw: { winnerPickedAt: 'desc' } } }),
    prisma.luckyDraw.findMany({ where: { status: 'ACTIVE', winnerPickedAt: null, entries: { none: { userId } },
      AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] },
      select: { id: true, title: true, endsAt: true }, orderBy: { createdAt: 'desc' } }),
  ]);
  const details = live.map(draw => `${draw.title}: live now, entry available.`);
  details.push(...current.map(({ draw }) => `${draw.title}: ${draw.endsAt && draw.endsAt <= now ? 'awaiting result' : 'entry confirmed'}.`));
  if (latest) details.push(`Latest result — ${latest.draw.title}: ${latest.draw.winnerId === userId ? `you won ${latest.draw.prize}` : 'another player won'}.`);
  const next = [...current.map(({ draw }) => draw.endsAt), ...live.map(draw => draw.endsAt)].filter((date): date is Date => !!date && date > now).sort((a, b) => a.getTime() - b.getTime())[0];
  return { items: [], game: game('guild-drop', { status: live.length ? 'available' : current.length ? 'active' : latest ? 'completed' : 'empty',
    facts: { liveDrops: live.map(draw => ({ id: draw.id, title: draw.title, ...(draw.endsAt ? { endsAt: draw.endsAt.toISOString() } : {}) })), events: current.map(({ draw }) => ({ id: draw.id, title: draw.title, participation: draw.endsAt && draw.endsAt <= now ? 'Awaiting result' : 'Entry confirmed', ...(draw.endsAt ? { at: draw.endsAt.toISOString() } : {}) })) },
    summary: live.length ? `${live.length} live Guild Drop${live.length === 1 ? '' : 's'} to explore` : current.length ? `${current.length} current entr${current.length === 1 ? 'y' : 'ies'}` : 'No current entries', details, action: 'View Guild Drops',
    ...(next ? { deadline: { at: next.toISOString(), label: 'Next draw closes' } } : {}),
  }) };
}

export const gameLoaders: Record<GameId, (userId: string, now: Date) => Promise<GameResult>> = {
  guess36: guess36Progress, spin: spinProgress, artifacts: artifactProgress, tower: towerProgress,
  'guild-drop': guildDropProgress,
};

export async function loadGameSections(userId: string, now: Date, loaders: Partial<typeof gameLoaders> = gameLoaders): Promise<GameResult[]> {
  const entries = Object.entries(loaders) as [GameId, (userId: string, now: Date) => Promise<GameResult>][];
  const results = await Promise.allSettled(entries.map(([, load]) => load(userId, now)));
  return results.map((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    const id = entries[index][0];
    console.error(`Vault ${id} section failed`, result.reason);
    return { items: [], game: game(id, { status: 'error', summary: 'Progress temporarily unavailable', details: ['Refresh the Vault to try again.'], action: 'Open game' }) };
  });
}
