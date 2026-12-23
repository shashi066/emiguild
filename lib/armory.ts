import { readForgeTokens, spendForgeToken, grantForgeCheckInToken } from './forge-tokens';
import { validAscension, ASCENSION_TIERS, ASCENSION_SLOTS, ASCENSION_KEY, OLD_ASCENSION_KEY, DIFFICULTIES, parseAscension, type Difficulty } from './ascension-settings';
import { drawAscension, pickAscensionArtifact, pickReforgeSlot } from './ascension';
import { strikeThunder, type ThunderSettings } from './thunder-forge';
import { drawForgeCards } from './forge-cards';

import { requireCurrentUser, RewardError } from './november';
import { mineTicketExpiry } from './guess-36-mines-rules';
import { FUSION_ODDS, FUSION_VERSION, type FusionTier } from './armory-fusion-rules';
import { armoryTransaction } from './armory-transaction';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { caseInsensitiveContains } from '@/lib/prisma-search';
import { encryptNumber } from '@/lib/crypto';
import { expireArmoryTradeListings, MARKETPLACE_SETTING_KEYS } from '@/lib/armory-marketplace';
import { getIstDateKey, getNextIstMidnight } from '@/lib/armory-clock';
import { towerCheckInTokenData } from '@/lib/tower-check-in-token';
import { grantBalloonCheckInToken } from './signal-relay';

export const ARMORY_SLOTS = ['HEADGEAR', 'ARMOR', 'GLOVES', 'BOOTS'] as const;
export type ArmorySlot = typeof ARMORY_SLOTS[number];

export const ARMORY_SETTING_KEYS = [
  'armory_enabled',
  'armory_fusion_enabled',
  'armory_craft_enabled',
] as const;

export const DEFAULT_ARMORY_SETS = [
  { id: 'iron_vanguard', name: 'Iron Vanguard', shortLabel: 'Vanguard', rarity: 'BRONZE', dropPercentage: 40, displayOrder: 1 },
  { id: 'silver_phantom', name: 'Silver Phantom', shortLabel: 'Phantom', rarity: 'SILVER', dropPercentage: 30, displayOrder: 2 },
  { id: 'golden_titan', name: 'Golden Titan', shortLabel: 'Titan', rarity: 'GOLD', dropPercentage: 20, displayOrder: 3 },
  { id: 'platinum_sovereign', name: 'Platinum Sovereign', shortLabel: 'Sovereign', rarity: 'PLATINUM', dropPercentage: 10, displayOrder: 4 },
] as const;

const DEFAULT_SLOT_WEIGHTS: Record<ArmorySlot, number> = {
  HEADGEAR: 10,
  ARMOR: 20,
  GLOVES: 30,
  BOOTS: 40,
};

export const ADMIN_GRANT_SLOT_WEIGHTS: Readonly<Record<ArmorySlot, number>> = {
  HEADGEAR: 10,
  ARMOR: 20,
  GLOVES: 30,
  BOOTS: 40,
};

const ADMIN_GRANT_SLOT_ORDER: ArmorySlot[] = ['BOOTS', 'GLOVES', 'ARMOR', 'HEADGEAR'];
const ADMIN_GRANT_RARITIES = new Set(['BRONZE', 'SILVER', 'GOLD', 'PLATINUM']);
type RandomInt = (minimum: number, maximum: number) => number;

const ARMORY_DEFAULTS_VERSION_KEY = 'armory_defaults_version';
const ARMORY_DEFAULTS_VERSION = 'launch_rewards_v2';
let armoryDefaultsReady = false;
let armoryForgeConfigCache: {
  expiresAt: number;
  enabled: boolean;
  sets: Array<{
    id: string;
    rarity: string;
    dropPercentage: number;
    artifacts: Array<{
      id: string;
      setId: string;
      slotType: string;
      name: string;
      active: boolean;
      slotDropPercentage: number;
      displayOrder: number;
      set: {
        id: string;
        name: string;
        shortLabel: string;
        rarity: string;
        dropPercentage: number;
        active: boolean;
        displayOrder: number;
      };
    }>;
  }>;
} | null = null;

const ARTIFACT_NAMES: Record<string, Record<ArmorySlot, string>> = {
  iron_vanguard: {
    HEADGEAR: 'Vanguard Helm',
    ARMOR: 'Vanguard Armor',
    GLOVES: 'Vanguard Gloves',
    BOOTS: 'Vanguard Boots',
  },
  silver_phantom: {
    HEADGEAR: 'Phantom Visor',
    ARMOR: 'Phantom Armor',
    GLOVES: 'Phantom Gloves',
    BOOTS: 'Phantom Boots',
  },
  golden_titan: {
    HEADGEAR: 'Titan Crown',
    ARMOR: 'Titan Armor',
    GLOVES: 'Titan Gauntlets',
    BOOTS: 'Titan Boots',
  },
  platinum_sovereign: {
    HEADGEAR: 'Sovereign Headgear',
    ARMOR: 'Sovereign Armor',
    GLOVES: 'Sovereign Gloves',
    BOOTS: 'Sovereign Boots',
  },
};

const DEFAULT_REWARDS: Record<string, any> = {
  iron_vanguard: {
    rewardType: 'GAMING_MINUTES',
    gamingMinutes: 30,
    validityDays: 7,
    eligibleStations: 'Standard gaming stations only',
    description: '30 Minutes Gaming',
  },
  silver_phantom: {
    rewardType: 'RACING_MINUTES',
    racingMinutes: 30,
    validityDays: 7,
    eligibleStations: 'Racing wheel stations only',
    description: '30 Minutes Racing Wheel',
  },
  golden_titan: {
    rewardType: 'SQUAD_NIGHT',
    gamingMinutes: 60,
    validityDays: 10,
    eligibleStations: 'Standard gaming stations only',
    description: 'Squad Night: 1 Hour Gaming for You + 3 Friends',
  },
  platinum_sovereign: {
    rewardType: 'BRONZE_PASS',
    gamingMinutes: 600,
    validityDays: 14,
    eligibleStations: 'Standard gaming stations only',
    description: 'Bronze Pass (10 Hours)',
  },
};

const SLOT_FIELD: Record<ArmorySlot, 'headgearArtifactId' | 'armorArtifactId' | 'glovesArtifactId' | 'bootsArtifactId'> = {
  HEADGEAR: 'headgearArtifactId',
  ARMOR: 'armorArtifactId',
  GLOVES: 'glovesArtifactId',
  BOOTS: 'bootsArtifactId',
};

const ARMORY_RARITY_UPGRADE: Record<string, string> = {
  BRONZE: 'SILVER',
  SILVER: 'GOLD',
  GOLD: 'PLATINUM',
};

export function getArmoryToday(now: Date = new Date()) {
  return getIstDateKey(now);
}

export function validateDropPercentages(sets: Array<{ active?: boolean; dropPercentage: number }>) {
  const total = sets
    .filter((set) => set.active !== false)
    .reduce((sum, set) => sum + Number(set.dropPercentage || 0), 0);
  return total === 100;
}

export function validateSlotWeights(artifacts: Array<{ active?: boolean; setId: string; slotDropPercentage?: number }>) {
  const totals = artifacts.reduce((map, artifact) => {
    if (artifact.active === false) return map;
    map[artifact.setId] = (map[artifact.setId] ?? 0) + Number(artifact.slotDropPercentage || 0);
    return map;
  }, {} as Record<string, number>);
  return Object.values(totals).every((total) => total === 100);
}

export function pickWeightedSet<T extends { dropPercentage: number }>(
  sets: T[],
  randomInt: RandomInt = crypto.randomInt,
): T {
  const total = sets.reduce((sum, set) => sum + set.dropPercentage, 0);
  const roll = randomInt(0, total);
  let cursor = 0;
  for (const set of sets) {
    cursor += set.dropPercentage;
    if (roll < cursor) return set;
  }
  return sets[0];
}

export function pickWeightedArtifact<T extends { slotDropPercentage: number }>(
  artifacts: T[],
  randomInt: RandomInt = crypto.randomInt,
): T {
  const total = artifacts.reduce((sum, artifact) => sum + artifact.slotDropPercentage, 0);
  const roll = randomInt(0, total);
  let cursor = 0;
  for (const artifact of artifacts) {
    cursor += artifact.slotDropPercentage;
    if (roll < cursor) return artifact;
  }
  return artifacts[0];
}

export function parseAdminArtifactGrantRequest(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('INVALID_GRANT_REQUEST');
  }

  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== 2
    || !keys.every((key) => key === 'userId' || key === 'setId')
    || typeof record.userId !== 'string'
    || typeof record.setId !== 'string'
  ) {
    throw new Error('INVALID_GRANT_REQUEST');
  }

  const userId = record.userId.trim();
  const setId = record.setId.trim();
  if (!userId || !setId) throw new Error('INVALID_GRANT_REQUEST');
  return { userId, setId };
}

export function pickAdminGrantArtifact<T extends { slotType: string }>(
  artifacts: T[],
  randomInt: RandomInt = crypto.randomInt,
): T {
  if (artifacts.length !== ARMORY_SLOTS.length) throw new Error('INCOMPLETE_SET');

  const weightedArtifacts = ADMIN_GRANT_SLOT_ORDER.map((slotType) => {
    const matches = artifacts.filter((artifact) => artifact.slotType === slotType);
    if (matches.length !== 1) throw new Error('INCOMPLETE_SET');
    return {
      artifact: matches[0],
      slotDropPercentage: ADMIN_GRANT_SLOT_WEIGHTS[slotType],
    };
  });

  return pickWeightedArtifact(weightedArtifacts, randomInt).artifact;
}

export function detectCompleteSet(loadout: Record<ArmorySlot, any | null>) {
  const equipped = ARMORY_SLOTS.map((slot) => loadout[slot]).filter(Boolean);
  if (equipped.length !== 4) return null;
  const setId = equipped[0].setId;
  return equipped.every((artifact) => artifact.setId === setId) ? setId : null;
}

function artifactId(setId: string, slot: ArmorySlot) {
  return `${setId}_${slot.toLowerCase()}`;
}

function makeTicketCode() {
  return `ARM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function getSettingsMap(keys: readonly string[] = ARMORY_SETTING_KEYS) {
  const settings = await prisma.setting.findMany({
    where: { key: { in: [...keys] } },
  });
  return settings.reduce((map, setting) => ({ ...map, [setting.key]: setting.value }), {} as Record<string, string>);
}

async function getArmoryForgeConfig() {
  const now = Date.now();
  if (armoryForgeConfigCache && armoryForgeConfigCache.expiresAt > now) {
    return armoryForgeConfigCache;
  }

  await ensureArmoryDefaults();
  const [settings, sets] = await Promise.all([
    getSettingsMap(),
    prisma.armorySet.findMany({
      where: { active: true, dropPercentage: { gt: 0 }, artifacts: { some: { active: true, slotDropPercentage: { gt: 0 } } } },
      select: {
        id: true,
        rarity: true,
        dropPercentage: true,
        artifacts: {
          where: { active: true, slotDropPercentage: { gt: 0 } },
          select: {
            id: true,
            setId: true,
            slotType: true,
            name: true,
            active: true,
            slotDropPercentage: true,
            displayOrder: true,
            set: {
              select: {
                id: true,
                name: true,
                shortLabel: true,
                rarity: true,
                dropPercentage: true,
                active: true,
                displayOrder: true,
              },
            },
          },
          orderBy: { displayOrder: 'asc' },
        },
      },
      orderBy: { displayOrder: 'asc' },
    }),
  ]);

  const config = {
    expiresAt: now + 30_000,
    enabled: settings.armory_enabled !== 'false',
    sets,
  };
  armoryForgeConfigCache = config;
  return config;
}

export async function ensureArmoryDefaults() {
  assertArmoryClientReady();
  if (armoryDefaultsReady) return;

  const [defaultsVersion, enabledSetting] = await Promise.all([
    prisma.setting.findUnique({ where: { key: ARMORY_DEFAULTS_VERSION_KEY } }),
    prisma.setting.findUnique({ where: { key: 'armory_enabled' } }),
  ]);

  if (defaultsVersion?.value === ARMORY_DEFAULTS_VERSION && enabledSetting) {
    armoryDefaultsReady = true;
    return;
  }

  await prisma.setting.upsert({
    where: { key: 'armory_enabled' },
    update: {},
    create: { key: 'armory_enabled', value: 'true', label: 'Enable Artifacts' },
  });

  const shouldApplyLaunchDefaults = defaultsVersion?.value !== ARMORY_DEFAULTS_VERSION;

  for (const set of DEFAULT_ARMORY_SETS) {
    await prisma.armorySet.upsert({
      where: { id: set.id },
      update: shouldApplyLaunchDefaults ? {
        dropPercentage: set.dropPercentage,
        active: true,
        displayOrder: set.displayOrder,
      } : {},
      create: set,
    });

    for (const slot of ARMORY_SLOTS) {
      await prisma.armoryArtifact.upsert({
        where: { id: artifactId(set.id, slot) },
        update: shouldApplyLaunchDefaults ? {
          name: ARTIFACT_NAMES[set.id][slot],
          slotDropPercentage: DEFAULT_SLOT_WEIGHTS[slot],
        } : {},
        create: {
          id: artifactId(set.id, slot),
          setId: set.id,
          slotType: slot,
          name: ARTIFACT_NAMES[set.id][slot],
          slotDropPercentage: DEFAULT_SLOT_WEIGHTS[slot],
          displayOrder: ARMORY_SLOTS.indexOf(slot) + 1,
        },
      });
    }

    await prisma.armorySetReward.upsert({
      where: { setId: set.id },
      update: shouldApplyLaunchDefaults ? {
        ...DEFAULT_REWARDS[set.id],
        discountPercentage: DEFAULT_REWARDS[set.id].discountPercentage ?? null,
        discountAmount: DEFAULT_REWARDS[set.id].discountAmount ?? null,
        gamingMinutes: DEFAULT_REWARDS[set.id].gamingMinutes ?? null,
        racingMinutes: DEFAULT_REWARDS[set.id].racingMinutes ?? null,
        minimumBookingValue: DEFAULT_REWARDS[set.id].minimumBookingValue ?? null,
        maximumDiscount: DEFAULT_REWARDS[set.id].maximumDiscount ?? null,
        weekdayOnly: DEFAULT_REWARDS[set.id].weekdayOnly ?? false,
        active: true,
      } : {},
      create: {
        setId: set.id,
        ...DEFAULT_REWARDS[set.id],
        discountPercentage: DEFAULT_REWARDS[set.id].discountPercentage ?? null,
        discountAmount: DEFAULT_REWARDS[set.id].discountAmount ?? null,
        gamingMinutes: DEFAULT_REWARDS[set.id].gamingMinutes ?? null,
        racingMinutes: DEFAULT_REWARDS[set.id].racingMinutes ?? null,
        minimumBookingValue: DEFAULT_REWARDS[set.id].minimumBookingValue ?? null,
        maximumDiscount: DEFAULT_REWARDS[set.id].maximumDiscount ?? null,
        weekdayOnly: DEFAULT_REWARDS[set.id].weekdayOnly ?? false,
        active: true,
      },
    });
  }

  if (shouldApplyLaunchDefaults) {
    await prisma.setting.upsert({
      where: { key: ARMORY_DEFAULTS_VERSION_KEY },
      update: { value: ARMORY_DEFAULTS_VERSION },
      create: { key: ARMORY_DEFAULTS_VERSION_KEY, value: ARMORY_DEFAULTS_VERSION, label: 'Artifacts defaults version' },
    });
  }

  armoryDefaultsReady = true;
}

function assertArmoryClientReady() {
  if (!prisma.armorySet || !prisma.armoryArtifact || !prisma.armorySetReward) {
    throw new Error('ARMORY_PRISMA_CLIENT_STALE');
  }
}

function serializeArmorySet<T extends { dropPercentage?: number | null }>(set: T) {
  return {
    ...set,
    dropPercentage: encryptNumber(set.dropPercentage),
  };
}

function serializeArmoryArtifact<T extends { slotDropPercentage?: number | null; set?: any }>(artifact: T) {
  return {
    ...artifact,
    slotDropPercentage: encryptNumber(artifact.slotDropPercentage),
    ...(artifact.set ? { set: serializeArmorySet(artifact.set) } : {}),
  };
}

function playerSet(set: any) {
  const copy = { ...set };
  delete copy.dropPercentage;
  return copy;
}

function playerArtifact(artifact: any) {
  const copy = { ...artifact };
  delete copy.slotDropPercentage;
  if (artifact.set) copy.set = playerSet(artifact.set);
  return copy;
}

function serializeInventoryRow<T extends { artifact?: any }>(row: T) {
  return {
    ...row,
    ...(row.artifact ? { artifact: playerArtifact(row.artifact) } : {}),
  };
}

function serializeLoadout(loadout: Record<string, any | null>) {
  return ARMORY_SLOTS.reduce((next, slot) => ({
    ...next,
    [slot]: loadout?.[slot] ? playerArtifact(loadout[slot]) : null,
  }), {} as Record<ArmorySlot, any | null>);
}

export function serializeArmoryState(state: any) {
  return {
    ...state,
    sets: (state.sets ?? []).map((set: any) => ({
      ...playerSet(set),
      rewards: set.rewards ?? [],
    })),
    artifacts: (state.artifacts ?? []).map(playerArtifact),
    inventory: (state.inventory ?? []).map(serializeInventoryRow),
    loadout: serializeLoadout(state.loadout ?? {}),
    forge: {
      ...state.forge,
      round: state.forge?.round ? serializeArmoryActionResult(state.forge.round) : null,
      todayClaim: state.forge?.todayClaim
        ? {
          ...state.forge.todayClaim,
          artifact: state.forge.todayClaim.artifact
            ? playerArtifact(state.forge.todayClaim.artifact)
            : state.forge.todayClaim.artifact,
        }
        : state.forge?.todayClaim,
    },
    progress: {
      ...state.progress,
      completeSet: state.progress?.completeSet ? playerSet(state.progress.completeSet) : state.progress?.completeSet,
    },
  };
}

export function serializeArmoryAdminConfig(config: any) {
  return {
    ...config,
    sets: (config.sets ?? []).map(serializeArmorySet),
    artifacts: (config.artifacts ?? []).map(serializeArmoryArtifact),
    rewards: (config.rewards ?? []).map((reward: any) => ({
      ...reward,
      set: reward.set ? serializeArmorySet(reward.set) : reward.set,
    })),
  };
}

export function serializeArmoryActionResult(result: any) {
  if (!result) return result;
  const publicResult = { ...result };
  delete publicResult.rescue;
  delete publicResult.bronze;
  return {
    ...publicResult,
    ...(result.selected ? { selected: playerArtifact(result.selected) } : {}),
    ...(result.crafted ? { crafted: playerArtifact(result.crafted) } : {}),
    ...(result.todayClaim?.artifact
      ? { todayClaim: { ...result.todayClaim, artifact: playerArtifact(result.todayClaim.artifact) } }
      : {}),
    ...(result.ticket?.set ? { ticket: { ...result.ticket, set: playerSet(result.ticket.set) } } : {}),
  };
}

// Never enable repeat awards outside the disposable local preview database.
async function currentListing(userId: string) {
  const listing = await prisma.armoryTradeListing.findFirst({
    where: { sellerId: userId, status: 'OPEN' },
    select: { id: true, expiresAt: true, offeredArtifactId: true },
  });
  if (!listing || listing.expiresAt > new Date()) return listing;
  await expireArmoryTradeListings({ sellerId: userId, listingId: listing.id });
  return null;
}

export async function getArmoryState(userId: string) {
  const [, listing] = await Promise.all([ensureArmoryDefaults(), currentListing(userId)]);
  const serverNow = new Date();
  const today = getArmoryToday(serverNow);
  const [settings, user, sets, artifacts, inventory, loadout, legacyClaim, tickets, receipts, balance] = await Promise.all([
    getSettingsMap([...ARMORY_SETTING_KEYS, MARKETPLACE_SETTING_KEYS.enabled, ASCENSION_KEY, OLD_ASCENSION_KEY]),
    prisma.user.findUnique({
      where: { id: userId },
      select: { guildGems: true },
    }),
    prisma.armorySet.findMany({ include: { rewards: true }, orderBy: { displayOrder: 'asc' } }),
    prisma.armoryArtifact.findMany({ include: { set: true }, orderBy: [{ set: { displayOrder: 'asc' } }, { displayOrder: 'asc' }] }),
    prisma.armoryInventory.findMany({
      where: { userId, quantity: { gt: 0 } },
      include: { artifact: { include: { set: true } } },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.armoryLoadout.findUnique({
      where: { userId },
      include: {
        headgear: { include: { set: true } },
        armor: { include: { set: true } },
        gloves: { include: { set: true } },
        boots: { include: { set: true } },
      },
    }),
    prisma.armoryDailyClaim.findUnique({
      where: { userId_claimDate: { userId, claimDate: today } },
      include: { artifact: { include: { set: true } } },
    }),
    prisma.armoryTicket.findMany({
      where: { userId, claimDate: today, source: 'ARMORY' },
      select: {
        id: true,
        setId: true,
        rewardSnapshot: true,
        code: true,
        set: { select: { id: true, name: true, rarity: true } },
      },
      orderBy: { id: 'desc' },
      take: 20,
    }),
    prisma.rewardReceipt.findMany({
      where: { actorId: userId, OR: [
        { operation: 'THUNDER_FORGE', requestId: 'thunder_' + today },
        { operation: 'ARMORY_REFORGE', createdAt: reforgeWindow(serverNow) },
      ] },
      select: { operation: true, response: true, requestId: true },
    }),
    readForgeTokens(prisma, userId, serverNow),
  ]);

  const saved = readThunder(receipts.find(row => row.operation === 'THUNDER_FORGE') ?? null);
  const reforgeIds = receipts.filter(row => row.operation === 'ARMORY_REFORGE').map(row => row.requestId);
  const ascension = parseAscension(settings[ASCENSION_KEY], settings[OLD_ASCENSION_KEY]);
  const activeTiers = sets.filter(set => set.active && set.dropPercentage > 0).map(set => ({
    rarity: set.rarity,
    artifacts: artifacts.filter(item => item.setId === set.id && item.active && item.slotDropPercentage > 0),
  }));
  const mode = forgeMode(ascension, activeTiers);
  const pending = saved?.round.phase === 'pending';
  const todayClaim = saved ? saved.round.todayClaim : legacyClaim;
  const claimed = Boolean(todayClaim || saved?.round.phase === 'resolved');
  const enabled = settings.armory_enabled !== 'false';
  const dailyAvailable = enabled && mode === 'ascension' && !saved && !legacyClaim;
  const hasDraw = dailyAvailable || balance.tokenCount > 0;
  const equipped = {
    HEADGEAR: loadout?.headgear ?? null,
    ARMOR: loadout?.armor ?? null,
    GLOVES: loadout?.gloves ?? null,
    BOOTS: loadout?.boots ?? null,
  };
  const completeSetId = detectCompleteSet(equipped);
  const completeSet = completeSetId ? sets.find((set) => set.id === completeSetId) ?? null : null;

  return {
    craftEnabled: settings.armory_craft_enabled !== 'false',
    marketplaceEnabled: settings[MARKETPLACE_SETTING_KEYS.enabled] === 'true',
    withdrawal: listing && settings[MARKETPLACE_SETTING_KEYS.enabled] !== 'true'
      ? { id: listing.id, name: artifacts.find(item => item.id === listing.offeredArtifactId)?.name ?? 'artifact' }
      : null,
    fusion: {
      enabled: settings.armory_fusion_enabled === 'true', odds: FUSION_ODDS, version: FUSION_VERSION,
      availableCopies: Object.fromEntries(inventory.map(row => [row.artifactId, Math.max(0, row.quantity - Object.values(equipped).filter(piece => piece?.id === row.artifactId).length)])),
      availableTiers: (Object.keys(FUSION_ODDS) as FusionTier[]).filter(tier => Object.keys(FUSION_ODDS[tier]).every(outputTier => artifacts.some(a => a.active && a.set.active && a.set.rarity === outputTier))),
    },
    today,
    serverNow: serverNow.toISOString(),
    guildGems: user?.guildGems ?? 0,
    reforge: {
      enabled: enabled && ascension.enabled && ascension.reforgeEnabled,
      requestIds: reforgeIds,
      remaining: Math.max(0, ascension.reforgeLimit - reforgeIds.length),
    },
    forge: {
      enabled,
      ...balance,
      dailyAvailable,
      lastRequestId: saved?.requestId ?? null,
      thunderEnabled: pending,
      ascensionEnabled: !pending && ascension.enabled,
      round: saved?.round ?? null,
      canForge: enabled && !pending && mode !== 'invalid' && hasDraw,
      claimedToday: claimed,
      todayClaim,
      reason: !enabled ? 'disabled' : pending ? 'pending' : mode === 'invalid' ? 'disabled' : hasDraw ? 'ready' : 'empty',
      nextResetAt: getNextIstMidnight(serverNow).toISOString(),
    },
    sets,
    artifacts,
    inventory,
    loadout: equipped,
    progress: {
      completeSet,
      reward: completeSet?.rewards?.[0] ?? null,
    },
    tickets,
  };
}

export function getForgeConfigurationError(config: { enabled: boolean; sets: Array<{ dropPercentage: number; artifacts: Array<{ setId: string; slotDropPercentage: number }> }> }) {
  if (!config.enabled) return 'ARMORY_DISABLED';
  if (!config.sets.length) return 'NO_ARTIFACTS';
  if (!validateDropPercentages(config.sets)) return 'BAD_DROP_TOTAL';
  if (!validateSlotWeights(config.sets.flatMap((set) => set.artifacts))) return 'BAD_SLOT_TOTAL';
  return null;
}

function readForgeSets() {
  return prisma.armorySet.findMany({
    where: { active: true, dropPercentage: { gt: 0 }, artifacts: { some: { active: true, slotDropPercentage: { gt: 0 } } } },
    select: { rarity: true, dropPercentage: true, artifacts: { where: { active: true, slotDropPercentage: { gt: 0 } }, select: { setId: true, slotType: true, slotDropPercentage: true } } },
  });
}

// Share only catalogue data across Home requests. Claims, misses and tokens stay live.
let homeForgeSets: { sets: Awaited<ReturnType<typeof readForgeSets>>; until: number } | undefined;
async function getHomeForgeSets() {
  if (homeForgeSets && homeForgeSets.until > Date.now()) return homeForgeSets.sets;
  const sets = await readForgeSets();
  if (sets.length) homeForgeSets = { sets, until: Date.now() + 30_000 };
  return sets;
}

export async function getForgeAvailability(userId: string, now: Date = new Date(), homeSettings?: Record<string, string>) {
  const today = getArmoryToday(now);
  const [settings, claim, sets, receipt, balance] = await Promise.all([
    homeSettings ?? getSettingsMap(['armory_enabled', ASCENSION_KEY, OLD_ASCENSION_KEY]),
    prisma.armoryDailyClaim.findUnique({ where: { userId_claimDate: { userId, claimDate: today } }, select: { id: true } }),
    homeSettings ? getHomeForgeSets() : readForgeSets(),
    prisma.rewardReceipt.findUnique(thunderQuery(userId, today)),
    readForgeTokens(prisma, userId, now),
  ]);
  const enabled = settings.armory_enabled !== 'false';
  const error = getForgeConfigurationError({ enabled, sets });
  const ascension = parseAscension(settings[ASCENSION_KEY], settings[OLD_ASCENSION_KEY]);
  const round = readThunder(receipt)?.round;
  const pending = round?.phase === 'pending';
  const claimed = Boolean(claim || round?.phase === 'resolved');
  const mode = forgeMode(ascension, sets);
  const dailyAvailable = !error && mode === 'ascension' && !round && !claim;
  return {
    dailyAvailable,
    canForge: !error && mode !== 'invalid' && !pending && (dailyAvailable || balance.tokenCount > 0),
    ...balance, pending: pending && !error, missed: round?.phase === 'resolved' && !round.selected,
    claimedToday: claimed, enabled, today, nextResetAt: getNextIstMidnight(now).toISOString(),
  };
}

type ForgeInput = { difficulty?: Difficulty; action: 'draw' | 'keep' | 'strike'; roundId?: string; requestId?: string; forgeDate?: string; expectFree?: boolean };
type ForgeArtifact = Awaited<ReturnType<typeof getArmoryForgeConfig>>['sets'][number]['artifacts'][number];
type ThunderRound = {
  roundId: string; targeted?: true; cards: string[] | number[]; rarity: string; multiplier?: number; difficulty?: Difficulty; phase: 'pending' | 'resolved';
  action: ForgeInput['action']; canStrike: boolean;
  selected: ForgeArtifact | null;
  todayClaim: { userId: string; claimDate: string; artifactId: string; artifact: ForgeArtifact } | null;
};
type ThunderReceipt = { round: ThunderRound; requestId?: string; tokenDraw?: boolean } & (
  { version?: 1; settings: ThunderSettings; initialCards: string[] }
  | { version: 2 }
);

function thunderQuery(actorId: string, today: string) {
  return {
    where: { actorId_operation_requestId: { actorId, operation: 'THUNDER_FORGE', requestId: 'thunder_' + today } },
    select: { id: true, response: true },
  };
}

function readThunder(row: { response: string } | null): ThunderReceipt | null {
  if (!row) return null;
  const saved = JSON.parse(row.response) as ThunderReceipt;
  // Legacy hands included odds on the public round as well as the private snapshot.
  if (saved.version !== 2) {
    Reflect.deleteProperty(saved.round, 'rescue');
    Reflect.deleteProperty(saved.round, 'bronze');
  }
  return saved;
}

function readAscension(rows: { key: string; value: string }[]) {
  return parseAscension(rows.find(row => row.key === ASCENSION_KEY)?.value, rows.find(row => row.key === OLD_ASCENSION_KEY)?.value);
}

function forgeMode(settings: { enabled: boolean }, sets: { rarity: string; artifacts: { slotType: string }[] }[]) {
  if (!settings.enabled) return 'legacy';
  const tiers = new Set(sets.map(set => set.rarity.toUpperCase()));
  return ASCENSION_TIERS.slice(1).every(tier => tiers.has(tier)) &&
    sets.every(set => ASCENSION_SLOTS.every(slot => set.artifacts.some(item => item.slotType === slot))) ? 'ascension' : 'invalid';
}

export async function forgeArtifact(userId: string, input: ForgeInput = { action: 'draw' }) {
  const now = new Date();
  const today = getArmoryToday(now);
  // Bind retries to the IST day shown when the player tapped Draw. The server still owns the day key.
  if (input.action === 'draw' && input.forgeDate !== undefined && input.forgeDate !== today) {
    throw new Error('FORGE_DAY_CHANGED');
  }
  const config = await getArmoryForgeConfig();
  const configurationError = getForgeConfigurationError(config);
  if (configurationError) throw new Error(configurationError);
  const query = thunderQuery(userId, today);

  return armoryTransaction(async tx => {
    const drawing = input.action === 'draw';
    const requestId = input.requestId;
    const replayKey = drawing && requestId && /^[a-zA-Z0-9_-]{1,80}$/.test(requestId)
      ? { actorId: userId, operation: 'FORGE_DRAW', requestId } : null;
    const [row, prior] = await Promise.all([
      tx.rewardReceipt.findUnique(query),
      replayKey ? tx.rewardReceipt.findUnique({
        where: { actorId_operation_requestId: replayKey }, select: { response: true },
      }) : null,
    ]);
    const result = async (round: ThunderRound, replayed: boolean) => ({
      ...round, dailyAvailable: false, replayed, ...await readForgeTokens(tx, userId, now),
    });
    // An older retry must return its original result even after a later draw.
    if (prior) return result(JSON.parse(prior.response), true);
    const saved = readThunder(row);
    if (!drawing && (!saved || saved.round.roundId !== input.roundId)) throw new Error('INVALID_FORGE_ROUND');
    if (saved && (drawing
      ? saved.round.phase === 'pending' || requestId === saved.requestId
      : saved.round.phase === 'resolved')) return result(saved.round, true);

    // Legacy decisions resolve a previously committed hand without charging a token.
    const legacyHand = !drawing && saved && saved.version !== 2 ? saved : null;
    const rows = drawing ? await tx.setting.findMany({
      where: { key: { in: [ASCENSION_KEY, OLD_ASCENSION_KEY, 'armory_enabled'] } }, select: { key: true, value: true },
    }) : [];
    // Another server can pause draws while this instance still has a warm catalogue.
    if (rows.some(row => row.key === 'armory_enabled' && row.value === 'false')) throw new Error('ARMORY_DISABLED');
    const settings = readAscension(rows);
    const mode = legacyHand ? 'thunder' : forgeMode(settings, config.sets);
    if (mode === 'invalid') throw new Error('BAD_ASCENSION_SETTINGS');
    if (mode === 'legacy' && input.difficulty) throw new Error('INVALID_FORGE_ROUND');
    if (mode === 'ascension' && (!input.difficulty || !DIFFICULTIES.includes(input.difficulty))) throw new Error('INVALID_DIFFICULTY');
    if (drawing && !replayKey) throw new Error('INVALID_FORGE_REQUEST');
    const roundId = drawing ? crypto.randomUUID() : saved!.round.roundId;
    // The unique daily receipt records misses too. Pre-receipt wins only have a dated claim.
    const free = drawing && mode === 'ascension' && !row && !(await tx.armoryDailyClaim.findUnique({
      where: { userId_claimDate: { userId, claimDate: today } }, select: { id: true },
    }));
    if (input.expectFree && !free) throw new Error('DAILY_FORGE_USED');
    const tokenDraw = drawing && !free;
    const balance = tokenDraw ? await spendForgeToken(tx, userId, now, roundId) : null;
    const outcome = legacyHand
      ? input.action === 'strike' ? strikeThunder(legacyHand.round.cards as string[], legacyHand.settings)
        : { cards: legacyHand.round.cards, rarity: legacyHand.round.rarity }
      : mode === 'legacy' ? drawForgeCards(config.sets) : drawAscension(settings, input.difficulty!);
    const { cards, rarity } = outcome;
    const claimDate = tokenDraw ? today + ':token:' + roundId : today;
    let selected: ForgeArtifact | null = null;
    if (rarity !== 'NONE' && rarity !== 'SHATTERED') {
      const candidates = config.sets.filter(set => set.rarity.toUpperCase() === rarity);
      if (!candidates.length) throw new Error('NO_ARTIFACTS');
      const set = candidates.length === 1 ? candidates[0] : pickWeightedSet(candidates);
      selected = mode === 'ascension' ? pickAscensionArtifact(set.artifacts, 'slotType' in outcome ? outcome.slotType : null) : pickWeightedArtifact(set.artifacts);
      await tx.armoryInventory.upsert({
        where: { userId_artifactId: { userId, artifactId: selected.id } },
        update: { quantity: { increment: 1 } },
        create: { userId, artifactId: selected.id, quantity: 1 },
      });
      await tx.armoryDailyClaim.create({ data: { userId, claimDate, artifactId: selected.id } });
    }
    const todayClaim = selected ? { userId, claimDate, artifactId: selected.id, artifact: selected } : null;
    const round: ThunderRound = {
      cards, rarity, roundId, selected, todayClaim, action: input.action,
      phase: 'resolved', canStrike: false,
      ...('multiplier' in outcome ? { targeted: true as const, difficulty: input.difficulty, multiplier: outcome.multiplier } : {}),
    };
    if (replayKey) {
      await tx.rewardReceipt.create({ data: {
        ...replayKey, fingerprint: roundId, response: JSON.stringify(round), createdAt: now,
      } });
    }

    const snapshot: ThunderReceipt = legacyHand ? { ...legacyHand, round }
      : { version: 2, tokenDraw, round, requestId: input.requestId };
    const response = JSON.stringify(snapshot);
    if (row) {
      const updated = await tx.rewardReceipt.updateMany({ where: { id: row.id, response: row.response }, data: { response, fingerprint: roundId } });
      if (!updated.count) throw new Error('INVALID_FORGE_ROUND');
    } else {
      await tx.rewardReceipt.create({ data: { ...query.where.actorId_operation_requestId, response, fingerprint: roundId } });
    }
    return balance ? { ...round, dailyAvailable: false, replayed: false, ...balance } : result(round, false);
  });
}

function reforgeWindow(now: Date) {
  const lt = getNextIstMidnight(now);
  return { gte: new Date(lt.getTime() - 86_400_000), lt };
}

export async function reforgeArmoryArtifact(userId: string, artifactId: string, requestId: string) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(requestId)) throw new Error('REFORGE_CONFLICT');
  const now = new Date();
  const operation = 'ARMORY_REFORGE';
  const key = { actorId: userId, operation, requestId };
  return armoryTransaction(async tx => {
    const existing = await tx.rewardReceipt.findUnique({
      where: { actorId_operation_requestId: key },
      select: { fingerprint: true, response: true },
    });
    if (existing) {
      if (existing.fingerprint !== artifactId) throw new Error('REFORGE_CONFLICT');
      return { ...JSON.parse(existing.response), replayed: true };
    }
    const rows = await tx.setting.findMany({
      where: { key: { in: [ASCENSION_KEY, OLD_ASCENSION_KEY, 'armory_enabled'] } }, select: { key: true, value: true },
    });
    const settings = readAscension(rows);
    if (!settings.enabled || !settings.reforgeEnabled || rows.some(row => row.key === 'armory_enabled' && row.value === 'false')) {
      throw new Error('REFORGE_DISABLED');
    }
    const used = await tx.rewardReceipt.count({ where: { actorId: userId, operation, createdAt: reforgeWindow(now) } });
    if (used >= settings.reforgeLimit) throw new Error('REFORGE_LIMIT');
    const source = await tx.armoryArtifact.findFirst({
      where: { id: artifactId, active: true, set: { active: true, dropPercentage: { gt: 0 } } },
      select: { setId: true },
    });
    if (!source) throw new Error('BAD_ARTIFACT');
    const artifacts = await tx.armoryArtifact.findMany({
      where: { setId: source.setId, active: true, slotDropPercentage: { gt: 0 } }, include: { set: true },
    });
    if (!ASCENSION_SLOTS.every(slot => artifacts.some(item => item.slotType === slot))) throw new Error('BAD_ASCENSION_SETTINGS');
    const crafted = pickAscensionArtifact(artifacts, pickReforgeSlot(rows.find(row => row.key === OLD_ASCENSION_KEY)?.value));
    // The protected copy covers both the last copy and any equipped copy.
    const consumed = await tx.armoryInventory.updateMany({
      where: { userId, artifactId, quantity: { gte: 4 } }, data: { quantity: { decrement: 3 } },
    });
    if (!consumed.count) throw new Error('REFORGE_COPIES');
    await tx.armoryInventory.upsert({
      where: { userId_artifactId: { userId, artifactId: crafted.id } },
      create: { userId, artifactId: crafted.id, quantity: 1 }, update: { quantity: { increment: 1 } },
    });
    const result = { crafted, consumedArtifactId: artifactId, consumedQuantity: 3, reforgeRemaining: settings.reforgeLimit - used - 1 };
    await tx.rewardReceipt.create({ data: { ...key, fingerprint: artifactId, response: JSON.stringify(result), createdAt: now } });
    return result;
  });
}

export async function grantAdminArmoryArtifact(userId: string, setId: string) {
  await ensureArmoryDefaults();

  return armoryTransaction(async (tx) => {
    const [user, set] = await Promise.all([
      tx.user.findFirst({
        where: { id: userId, role: 'USER' },
        select: { id: true, name: true, email: true },
      }),
      tx.armorySet.findFirst({
        where: { id: setId, active: true },
        select: {
          id: true,
          name: true,
          rarity: true,
          artifacts: {
            where: { active: true },
            select: { id: true, setId: true, name: true, slotType: true },
          },
        },
      }),
    ]);

    if (!user) throw new Error('USER_NOT_FOUND');
    if (!set || !ADMIN_GRANT_RARITIES.has(set.rarity)) throw new Error('SET_NOT_AVAILABLE');

    const selected = pickAdminGrantArtifact(set.artifacts);
    const grantToken = crypto.randomUUID();

    await tx.armoryInventory.upsert({
      where: { userId_artifactId: { userId, artifactId: selected.id } },
      update: { quantity: { increment: 1 } },
      create: { userId, artifactId: selected.id, quantity: 1 },
    });
    const claim = await tx.armoryDailyClaim.create({
      data: {
        id: `admin_${grantToken}`,
        userId,
        claimDate: `${getArmoryToday()}:admin:${grantToken}`,
        artifactId: selected.id,
      },
      select: { id: true, claimDate: true, createdAt: true },
    });

    return {
      ...claim,
      source: 'ADMIN_GRANT' as const,
      user,
      artifact: {
        id: selected.id,
        name: selected.name,
        slotType: selected.slotType,
        set: { id: set.id, name: set.name, rarity: set.rarity },
      },
    };
  });
}

const checkInBookingInclude = {
  user: { select: { id: true, name: true, email: true } },
  station: { select: { id: true, name: true } },
} as const;

export async function checkInBooking(bookingId: string, actorId?: string) {
  return armoryTransaction(async (tx) => {
    if (actorId) await requireCurrentUser(actorId, tx, true);
    const booking = await tx.booking.findUnique({ where: { id: bookingId }, include: checkInBookingInclude });
    if (!booking) throw new Error('BOOKING_NOT_FOUND');
    if (booking.status !== 'CONFIRMED' && booking.status !== 'CHECKED_IN') {
      throw new RewardError('INVALID_STATUS_TRANSITION', 'Only confirmed bookings can be checked in.', 409);
    }
    const now = new Date();
    const firstCheckIn = booking.status === 'CONFIRMED' && !booking.checkedInAt;
    const alreadyCheckedIn = booking.status === 'CHECKED_IN' && booking.checkedInAt !== null;
    const checkedInAt = booking.checkedInAt ?? (booking.status === 'CHECKED_IN' ? booking.updatedAt : now);
    const updated = alreadyCheckedIn ? booking : await tx.booking.update({
      where: { id: bookingId }, data: { status: 'CHECKED_IN', checkedInAt }, include: checkInBookingInclude,
    });
    if (!updated.userId) return { ...updated, guess36TokenGranted: false, towerTokenGranted: false, balloonTokenGranted: false, forgeTokenGranted: false };

    if (firstCheckIn) {
      await tx.guess36Token.create({ data: {
        userId: updated.userId, source: 'CHECK_IN', sourceRefId: `CHECK_IN:${updated.id}`,
        grantedById: actorId, earnedAt: checkedInAt, expiresAt: mineTicketExpiry(checkedInAt),
      } });
    }

    const towerToken = towerCheckInTokenData(updated.id, updated.userId, checkedInAt, actorId);
    // A retry can recover an unexpired grant missed by the old two-request check-in.
    const canGrantTowerToken = towerToken.expiresAt > now
      && !await tx.towerToken.findUnique({ where: { checkInId: updated.id }, select: { id: true } });
    if (canGrantTowerToken) await tx.towerToken.create({ data: towerToken });

    const balloonTokenGranted = firstCheckIn && await grantBalloonCheckInToken(tx, updated.userId, updated.id, checkedInAt);
    const forgeTokenGranted = firstCheckIn && await grantForgeCheckInToken(tx, updated.userId, updated.id, checkedInAt);
    return { ...updated, guess36TokenGranted: firstCheckIn, towerTokenGranted: canGrantTowerToken, balloonTokenGranted, forgeTokenGranted };
  });
}

export async function equipArtifact(userId: string, slotType: string, artifactIdValue?: string | null) {
  if (!ARMORY_SLOTS.includes(slotType as ArmorySlot)) throw new Error('BAD_SLOT');
  const slot = slotType as ArmorySlot;
  const field = SLOT_FIELD[slot];

  return armoryTransaction(async tx => {
  if (!artifactIdValue) {
    await tx.armoryLoadout.updateMany({ where: { userId }, data: { [field]: null } });
    return { slotType: slot, artifactId: null };
  }

  const [inventory, loadout] = await Promise.all([
    tx.armoryInventory.findUnique({
      where: { userId_artifactId: { userId, artifactId: artifactIdValue } },
      select: {
        quantity: true,
        artifact: { select: { slotType: true } },
      },
    }),
    tx.armoryLoadout.findUnique({
      where: { userId },
      select: {
        headgearArtifactId: true,
        armorArtifactId: true,
        glovesArtifactId: true,
        bootsArtifactId: true,
      },
    }),
  ]);

  if (!inventory || inventory.quantity <= 0) throw new Error('NOT_OWNED');
  if (inventory.artifact.slotType !== slot) throw new Error('BAD_ARTIFACT');

  const equippedIds = [
    loadout?.headgearArtifactId,
    loadout?.armorArtifactId,
    loadout?.glovesArtifactId,
    loadout?.bootsArtifactId,
  ].filter(Boolean);
  const alreadyEquippedCopies = equippedIds.filter((id) => id === artifactIdValue).length;
  if (inventory.quantity <= alreadyEquippedCopies && loadout?.[field] !== artifactIdValue) {
    throw new Error('NO_FREE_COPY');
  }

  await tx.armoryLoadout.upsert({
    where: { userId },
    update: { [field]: artifactIdValue },
    create: { userId, [field]: artifactIdValue },
  });

  return { slotType: slot, artifactId: artifactIdValue ?? null };
  });
}

export async function craftArmoryArtifact(userId: string, artifactIdValue: string) {
  const config = await getArmoryForgeConfig();
  const artifacts = config.sets.flatMap((set) => set.artifacts);
  const artifact = artifacts.find((item) => item.id === artifactIdValue);
  if (!artifact || !artifact.active) throw new Error('BAD_ARTIFACT');

  const nextRarity = ARMORY_RARITY_UPGRADE[artifact.set.rarity];
  if (!nextRarity) throw new Error('NO_CRAFT_UPGRADE');

  const nextArtifact = artifacts.find((item) => item.slotType === artifact.slotType && item.set.rarity === nextRarity);
  if (!nextArtifact) throw new Error('NO_CRAFT_TARGET');

  return armoryTransaction(async tx => {
  const [inventory, loadout, craftSetting] = await Promise.all([
    tx.armoryInventory.findUnique({
      where: { userId_artifactId: { userId, artifactId: artifact.id } },
      select: { quantity: true },
    }),
    tx.armoryLoadout.findUnique({
      where: { userId },
      select: { headgearArtifactId: true, armorArtifactId: true, glovesArtifactId: true, bootsArtifactId: true },
    }),
    tx.setting.findUnique({ where: { key: 'armory_craft_enabled' }, select: { value: true } }),
  ]);
  if (craftSetting?.value === 'false') throw new Error('CRAFT_DISABLED');
  if (!inventory || inventory.quantity < 3) throw new Error('NOT_ENOUGH_DUPLICATES');

  const equippedIds = [
    loadout?.headgearArtifactId,
    loadout?.armorArtifactId,
    loadout?.glovesArtifactId,
    loadout?.bootsArtifactId,
  ].filter(Boolean);
  const equippedCopies = equippedIds.filter((id) => id === artifact.id).length;
  if (inventory.quantity - equippedCopies < 3) throw new Error('NO_FREE_CRAFT_COPIES');

  const requiredQuantity = 3 + equippedCopies;

    const consumed = await tx.armoryInventory.updateMany({
      where: { userId, artifactId: artifact.id, quantity: { gte: requiredQuantity } },
      data: { quantity: { decrement: 3 } },
    });
    if (consumed.count !== 1) throw new Error('NO_FREE_CRAFT_COPIES');
    await tx.armoryInventory.upsert({
      where: { userId_artifactId: { userId, artifactId: nextArtifact.id } },
      update: { quantity: { increment: 1 } },
      create: { userId, artifactId: nextArtifact.id, quantity: 1 },
    });

  return { crafted: nextArtifact, consumedArtifactId: artifactIdValue, consumedQuantity: 3 };
  });
}

export async function claimArmorySet(userId: string) {
  const claimDate = getArmoryToday();
  const ticket = await armoryTransaction(async (tx) => {
    const loadout = await tx.armoryLoadout.findUnique({
      where: { userId },
      include: {
        headgear: { select: { id: true, setId: true } },
        armor: { select: { id: true, setId: true } },
        gloves: { select: { id: true, setId: true } },
        boots: { select: { id: true, setId: true } },
      },
    });
    if (!loadout?.headgear || !loadout.armor || !loadout.gloves || !loadout.boots) throw new Error('NO_FULL_SET');

    const equipped = {
      HEADGEAR: loadout.headgear,
      ARMOR: loadout.armor,
      GLOVES: loadout.gloves,
      BOOTS: loadout.boots,
    };
    const setId = detectCompleteSet(equipped);
    if (!setId) throw new Error('NO_MATCHING_SET');

    const reward = await tx.armorySetReward.findUnique({ where: { setId }, include: { set: true } });
    if (!reward || !reward.active) throw new Error('REWARD_INACTIVE');

    const artifactIds = [loadout.headgear.id, loadout.armor.id, loadout.gloves.id, loadout.boots.id];
    for (const id of artifactIds) {
      const consumed = await tx.armoryInventory.updateMany({
        where: { userId, artifactId: id, quantity: { gt: 0 } },
        data: { quantity: { decrement: 1 } },
      });
      if (consumed.count !== 1) throw new Error('MISSING_EQUIPPED_ITEM');
    }

    await tx.armoryLoadout.update({
      where: { userId },
      data: {
        headgearArtifactId: null,
        armorArtifactId: null,
        glovesArtifactId: null,
        bootsArtifactId: null,
      },
    });

    const expiresAt = getNextIstMidnight();
    const ticket = await tx.armoryTicket.create({
      data: {
        userId,
        setId,
        code: makeTicketCode(),
        claimDate,
        rewardSnapshot: JSON.stringify({
          setName: reward.set.name,
          setRarity: reward.set.rarity,
          rewardType: reward.rewardType,
          discountPercentage: reward.discountPercentage,
          discountAmount: reward.discountAmount,
          gamingMinutes: reward.gamingMinutes,
          racingMinutes: reward.racingMinutes,
          validityDays: reward.validityDays,
          minimumBookingValue: reward.minimumBookingValue,
          eligibleStations: reward.eligibleStations,
          weekdayOnly: reward.weekdayOnly,
          maximumDiscount: reward.maximumDiscount,
          description: reward.description,
        }),
        expiresAt,
      },
      include: { set: true },
    });

    const user = await tx.user.update({
      where: { id: userId },
      data: { guildGems: { increment: 1 } },
      select: { guildGems: true },
    });
    await tx.guildGemLedger.create({
      data: {
        userId,
        amount: 1,
        balanceAfter: user.guildGems,
        reason: 'SET_CONSUMED',
        referenceId: ticket.id,
      },
    });

    return {
      ticket,
      consumedArtifactIds: artifactIds,
      gemsEarned: 1,
      guildGems: user.guildGems,
    };
  });

  return ticket;
}

export async function getArmoryAdminConfig() {
  await ensureArmoryDefaults();
  const [settings, sets, artifacts, rewards] = await Promise.all([
    getSettingsMap([...ARMORY_SETTING_KEYS, ASCENSION_KEY, OLD_ASCENSION_KEY]),
    prisma.armorySet.findMany({ orderBy: { displayOrder: 'asc' } }),
    prisma.armoryArtifact.findMany({ include: { set: true }, orderBy: [{ set: { displayOrder: 'asc' } }, { displayOrder: 'asc' }] }),
    prisma.armorySetReward.findMany({ include: { set: true }, orderBy: { set: { displayOrder: 'asc' } } }),
  ]);
  const ascension = parseAscension(settings[ASCENSION_KEY], settings[OLD_ASCENSION_KEY]);
  delete settings[ASCENSION_KEY];
  delete settings[OLD_ASCENSION_KEY];
  return { settings, sets, artifacts, rewards, ascension };
}

export async function updateArmoryAdminConfig(body: any) {
  await ensureArmoryDefaults();
  const sets = Array.isArray(body.sets) ? body.sets : [];
  const oddsOnly = body.ascension !== undefined && Object.keys(body).length === 1;
  if (!oddsOnly && !validateDropPercentages(sets)) throw new Error('BAD_DROP_TOTAL');
  const artifacts = Array.isArray(body.artifacts) ? body.artifacts : [];
  if (!oddsOnly && !validateSlotWeights(artifacts)) throw new Error('BAD_SLOT_TOTAL');
  if (body.ascension !== undefined && !validAscension(body.ascension)) throw new Error('BAD_ASCENSION_SETTINGS');

  await armoryTransaction(async (tx) => {
    const settings = body.settings ?? {};
    if (body.ascension !== undefined) {
      const { enabled, weights, thresholds, reforgeEnabled, reforgeLimit } = body.ascension;
      const value = JSON.stringify({ enabled, weights, thresholds, reforgeEnabled, reforgeLimit });
      await tx.setting.upsert({
        where: { key: ASCENSION_KEY }, update: { value },
        create: { key: ASCENSION_KEY, value, label: 'Artifact Ascension' },
      });
    }
    for (const key of ARMORY_SETTING_KEYS) {
      if (settings[key] !== undefined) {
        await tx.setting.upsert({
          where: { key },
          update: { value: String(settings[key] ?? '') },
          create: { key, value: String(settings[key] ?? ''), label: key },
        });
      }
    }

    for (const set of sets) {
      await tx.armorySet.update({
        where: { id: set.id },
        data: {
          dropPercentage: Number(set.dropPercentage ?? 0),
          active: Boolean(set.active),
        },
      });
    }

    for (const artifact of artifacts) {
      await tx.armoryArtifact.update({
        where: { id: artifact.id },
        data: {
          active: Boolean(artifact.active),
          slotDropPercentage: Math.max(0, Number(artifact.slotDropPercentage ?? 0)),
        },
      });
    }

    const mode = body.ascension ?? readAscension(await tx.setting.findMany({ where: { key: { in: [ASCENSION_KEY, OLD_ASCENSION_KEY] } }, select: { key: true, value: true } }));
    if (mode.enabled) {
      const eligible = await tx.armorySet.findMany({
        where: { active: true, dropPercentage: { gt: 0 } },
        select: { rarity: true, artifacts: {
          where: { active: true, slotDropPercentage: { gt: 0 } }, select: { slotType: true },
        } },
      });
      if (forgeMode(mode, eligible) === 'invalid') {
        throw new Error('ASCENSION_MISSING_TIERS');
      }
    }
    for (const reward of Array.isArray(body.rewards) ? body.rewards : []) {
      await tx.armorySetReward.update({
        where: { setId: reward.setId },
        data: {
          rewardType: String(reward.rewardType || 'PERCENT_DISCOUNT'),
          discountPercentage: nullableInt(reward.discountPercentage),
          discountAmount: nullableInt(reward.discountAmount),
          gamingMinutes: nullableInt(reward.gamingMinutes),
          racingMinutes: nullableInt(reward.racingMinutes),
          validityDays: Math.max(1, Number(reward.validityDays || 7)),
          minimumBookingValue: nullableInt(reward.minimumBookingValue),
          eligibleStations: reward.eligibleStations ? String(reward.eligibleStations) : null,
          weekdayOnly: Boolean(reward.weekdayOnly),
          maximumDiscount: nullableInt(reward.maximumDiscount),
          active: Boolean(reward.active),
          description: String(reward.description || 'Armory reward ticket'),
        },
      });
    }
  });

  armoryForgeConfigCache = null;
  homeForgeSets = undefined;
  return getArmoryAdminConfig();
}

export async function getArmoryConsumedSets(date?: string) {
  const claimDate = date || getArmoryToday();
  return prisma.armoryTicket.findMany({
    where: {
      claimDate, source: 'ARMORY',
    },
    select: {
      id: true,
      rewardSnapshot: true,
      claimedAt: true,
      user: { select: { name: true, email: true, phone: true } },
      set: { select: { name: true } },
    },
    orderBy: { claimedAt: 'desc' },
    take: 200,
  });
}

export async function getArmoryDailyDrops(date?: string) {
  const claimDate = date || getArmoryToday();
  return prisma.armoryDailyClaim.findMany({
    where: { claimDate: { startsWith: claimDate } },
    select: {
      id: true,
      claimDate: true,
      createdAt: true,
      user: { select: { name: true, email: true } },
      artifact: {
        select: {
          name: true,
          slotType: true,
          set: { select: { name: true, rarity: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}

export async function searchArmoryInventoryUsers(search: string) {
  const query = search.trim();
  if (query.length < 2) return [];

  return prisma.user.findMany({
    where: {
      role: 'USER',
      OR: [
        { name: caseInsensitiveContains(query) },
        { email: caseInsensitiveContains(query) },
      ],
    },
    select: { id: true, name: true, email: true },
    orderBy: { name: 'asc' },
    take: 12,
  });
}

export async function getArmoryUserInventory(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      armoryInventory: {
        where: { quantity: { gt: 0 } },
        select: {
          id: true,
          quantity: true,
          artifact: {
            select: {
              id: true,
              name: true,
              slotType: true,
              set: { select: { name: true, rarity: true } },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      },
    },
  });
}

function nullableInt(value: unknown) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function lookupArmoryTicket(code: string) {
  return prisma.armoryTicket.findUnique({
    where: { code: code.trim().toUpperCase() },
    select: {
      id: true,
      rewardSnapshot: true,
      code: true,
      status: true,
      claimDate: true,
      claimedAt: true,
      expiresAt: true,
      redeemedAt: true,
      source: true,
      user: { select: { name: true, email: true, phone: true } },
      set: { select: { id: true, name: true, rarity: true } },
    },
  });
}

export async function redeemArmoryTicket(ticketId: string, now: Date = new Date()) {
  return armoryTransaction(async (tx) => {
  const ticket = await tx.armoryTicket.findUnique({
    where: { id: ticketId },
    select: { id: true, status: true, source: true, claimDate: true, expiresAt: true },
  });
  if (!ticket) throw new Error('TICKET_NOT_FOUND');
  if (ticket.status === 'REDEEMED') throw new Error('TICKET_REDEEMED');
  const expired = ticket.source === 'TOWER' || ticket.source === 'GUESS_36' || ticket.source === 'SIGNAL_RELAY'
    ? ticket.expiresAt.getTime() <= now.getTime()
    : ticket.claimDate !== getIstDateKey(now);
  if (expired) throw new Error('TICKET_EXPIRED');
  const changed = await tx.armoryTicket.updateMany({ where: { id: ticketId, status: 'UNUSED' }, data: { status: 'REDEEMED', redeemedAt: now } });
  if (changed.count !== 1) throw new Error('TICKET_REDEEMED');
  return tx.armoryTicket.findUniqueOrThrow({
    where: { id: ticketId },
    select: {
      id: true,
      rewardSnapshot: true,
      code: true,
      status: true,
      claimDate: true,
      claimedAt: true,
      expiresAt: true,
      redeemedAt: true,
      source: true,
      user: { select: { name: true, email: true, phone: true } },
      set: { select: { id: true, name: true, rarity: true } },
    },
  });
  });
}

export function friendlyArmoryError(error: unknown) {
  const code = error instanceof Error ? error.message : String(error);
  const map: Record<string, { error: string; status: number; code?: string }> = {
    ARMORY_DISABLED: { error: 'The Armory is closed right now.', status: 403 },
    BOOKING_NOT_FOUND: { error: 'Booking not found.', status: 404 },
    ARMORY_PRISMA_CLIENT_STALE: { error: 'Artifacts needs a dev server restart after Prisma generation.', status: 500 },
    NO_FORGE_TOKEN: { error: 'You need a Forge Token to draw.', status: 409, code: 'NO_FORGE_TOKEN' },
    DAILY_FORGE_USED: { error: 'Today’s free draw was already used. Refresh the Forge.', status: 409, code: 'DAILY_FORGE_USED' },
    INVALID_FORGE_REQUEST: { error: 'Refresh the Forge to start a new draw.', status: 400, code: 'INVALID_FORGE_REQUEST' },
    INVALID_FORGE_ROUND: { error: 'This round has changed. Refresh your Forge.', status: 409 },
    FORGE_DAY_CHANGED: { error: 'The date changed at midnight IST. Refresh to check your Forge Tokens.', status: 409, code: 'FORGE_DAY_CHANGED' },
    ALREADY_FORGED: { error: 'You already forged an artifact today.', status: 429 },
    BAD_DROP_TOTAL: { error: 'Active drop percentages must total 100%.', status: 400 },
    BAD_ASCENSION_SETTINGS: { error: 'Check equipment probabilities and draw totals for each target.', status: 400 },
    ASCENSION_MISSING_TIERS: { error: 'Ascension needs four active equipment slots with positive weights in each tier. Switch to Classic first.', status: 400 },
    INVALID_DIFFICULTY: { error: 'Choose an available difficulty.', status: 400 },
    CRAFT_DISABLED: { error: 'Crafting is paused.', status: 403 },
    REFORGE_DISABLED: { error: 'Reforge is currently unavailable.', status: 403 },
    REFORGE_LIMIT: { error: 'No Reforges left today. Try again after midnight IST.', status: 409 },
    REFORGE_COPIES: { error: 'You need three spare copies plus one to keep.', status: 409 },
    REFORGE_CONFLICT: { error: 'This request belongs to a different Reforge. Refresh your inventory.', status: 409 },
    BAD_SLOT_TOTAL: { error: 'Active slot weights inside each set must total 100%.', status: 400 },
    NO_ARTIFACTS: { error: 'No artifacts are available right now.', status: 500 },
    BAD_SLOT: { error: 'Invalid equipment slot.', status: 400 },
    BAD_ARTIFACT: { error: 'That artifact cannot be equipped in this slot.', status: 400 },
    NOT_OWNED: { error: 'You do not own this artifact.', status: 400 },
    NO_FREE_COPY: { error: 'No free copy of this artifact is available.', status: 400 },
    NO_CRAFT_UPGRADE: { error: 'This artifact cannot be crafted higher.', status: 400 },
    NO_CRAFT_TARGET: { error: 'No matching higher artifact is available.', status: 400 },
    NOT_ENOUGH_DUPLICATES: { error: 'You need 3 copies of the same artifact to craft.', status: 400 },
    NO_FREE_CRAFT_COPIES: { error: 'Unequip this artifact or collect more copies before crafting.', status: 400 },
    NO_FULL_SET: { error: 'Equip all four slots before claiming a set reward.', status: 400 },
    NO_MATCHING_SET: { error: 'All four equipped artifacts must belong to the same set.', status: 400 },
    REWARD_INACTIVE: { error: 'This set reward is inactive.', status: 400 },
    MISSING_EQUIPPED_ITEM: { error: 'One equipped artifact is no longer in your inventory.', status: 400 },
    TICKET_NOT_FOUND: { error: 'Ticket not found.', status: 404 },
    TICKET_REDEEMED: { error: 'Ticket has already been redeemed.', status: 409 },
    TICKET_EXPIRED: { error: 'Ticket has expired.', status: 410 },
  };
  return map[code] ?? { error: 'Armory action failed.', status: 500 };
}
