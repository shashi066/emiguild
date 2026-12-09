import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { caseInsensitiveContains } from '@/lib/prisma-search';
import { requireCurrentUser, rewardTransaction as runSerializableTransaction } from '@/lib/november';
import { getArmoryToday } from '@/lib/armory';
import { getNextIstMidnight } from '@/lib/armory-clock';
import { towerCheckInTokenData } from '@/lib/tower-check-in-token';
import { awardPlayTime, findPlayTimeCredit } from '@/lib/play-time-credits';
import {
  DEFAULT_TOWER_RUN_DURATION_SECONDS,
  TOWER_RUN_DURATION_OPTIONS_SECONDS,
  getTowerRunExpiry,
  getTowerTokenExpiry,
  isTowerDeadlineReached,
} from '@/lib/tower-clock';

export { getTowerTokenExpiry } from '@/lib/tower-clock';

export const TOWER_TOTAL_LEVELS = 10;
export const TOWER_CARD_SLOTS = ['A', 'B', 'C'] as const;
export const TOWER_MANUAL_GRANT_MAX = 10;

const TOWER_REWARDS_KEY = 'tower_rewards';
const TOWER_ENABLED_KEY = 'tower_enabled';
const TOWER_RUN_DURATION_KEY = 'tower_run_duration_seconds';
const TOWER_RED_CARDS_KEY = 'tower_red_cards_per_floor';
const TOWER_DEFAULTS_VERSION_KEY = 'tower_defaults_version';
const TOWER_DEFAULTS_VERSION = 'tower_rewards_v1';
export type TowerRewardType = 'DISCOUNT' | 'GAMING_TIME' | 'RACING_TIME' | 'PASS';
export type TowerRewardConfig = {
  id: string;
  level: number;
  name: string;
  type: TowerRewardType;
  value?: number;
};
export type TowerFloorRiskConfig = {
  level: number;
  redCount: 1 | 2;
};
export type TowerPublicReward = {
  id: string;
  name: string;
  type: TowerRewardType;
  value?: number;
  // Historical Tower tickets may still carry the old tiered pass label.
  passType?: string;
};
export type TowerCard = { id: string };

type TowerPickRecord = {
  level: number;
  cardId: string;
  cardSlot: string;
  result: 'SAFE' | 'LOSS';
  reward?: TowerPublicReward;
  securedReward?: TowerPublicReward | null;
  continued?: boolean;
};

type TowerStore = typeof prisma | Prisma.TransactionClient;
type AttemptWithToken = Prisma.TowerAttemptGetPayload<{ include: { token: true } }>;
type TowerRewardTicketRecord = Prisma.ArmoryTicketGetPayload<{
  select: { id: true; rewardSnapshot: true; expiresAt: true };
}>;

export type TowerPublicRewardTicket = {
  id: string;
  reward: TowerPublicReward;
  expiresAt: string;
};

export const DEFAULT_TOWER_REWARDS: TowerRewardConfig[] = [
  { id: 'tower_l1_10m_gaming', level: 1, name: '10 Minutes Gaming', type: 'GAMING_TIME', value: 10 },
  { id: 'tower_l2_15m_gaming', level: 2, name: '15 Minutes Gaming', type: 'GAMING_TIME', value: 15 },
  { id: 'tower_l3_20m_racing', level: 3, name: '20 Minutes Racing', type: 'RACING_TIME', value: 20 },
  { id: 'tower_l4_30m_gaming', level: 4, name: '30 Minutes Gaming', type: 'GAMING_TIME', value: 30 },
  { id: 'tower_l5_10_discount', level: 5, name: '10% Booking Discount', type: 'DISCOUNT', value: 10 },
  { id: 'tower_l6_45m_gaming', level: 6, name: '45 Minutes Gaming', type: 'GAMING_TIME', value: 45 },
  { id: 'tower_l7_30m_racing', level: 7, name: '30 Minutes Racing', type: 'RACING_TIME', value: 30 },
  { id: 'tower_l8_60m_gaming', level: 8, name: '60 Minutes Gaming', type: 'GAMING_TIME', value: 60 },
  { id: 'tower_l9_20_discount', level: 9, name: '20% Booking Discount', type: 'DISCOUNT', value: 20 },
  { id: 'tower_l10_pass', level: 10, name: 'Bronze Pass', type: 'PASS' },
];
export const DEFAULT_TOWER_RED_CARDS_PER_FLOOR: TowerFloorRiskConfig[] = Array.from(
  { length: TOWER_TOTAL_LEVELS },
  (_, index) => ({ level: index + 1, redCount: index + 1 >= 7 ? 2 : 1 }),
);

let towerConfigReady = false;

export class TowerError extends Error {
  constructor(readonly code: string, message = code, readonly status = 400) {
    super(message);
  }
}

export function friendlyTowerError(error: unknown) {
  const code = error instanceof TowerError ? error.code : error instanceof Error ? error.message : String(error);
  const map: Record<string, { error: string; status: number }> = {
    TOWER_DISABLED: { error: 'Tower of Rewards is closed right now.', status: 403 },
    TOWER_EXPIRED: { error: 'This Tower Token has expired.', status: 410 },
    TOWER_RUN_EXPIRED: { error: 'Time is up for this climb. Start fresh with your next Tower Token.', status: 410 },
    UNAUTHORIZED: { error: 'Please login to use Tower of Rewards.', status: 401 },
    FORBIDDEN: { error: 'This Tower entry does not belong to you.', status: 403 },
    CHECKIN_NOT_FOUND: { error: 'Check-in not found.', status: 404 },
    INVALID_CHECKIN: { error: 'This booking is not checked in yet.', status: 400 },
    NO_LINKED_USER: { error: 'This check-in has no linked user account.', status: 400 },
    USER_NOT_FOUND: { error: 'User account not found.', status: 404 },
    INVALID_GRANT_REQUEST: { error: 'The manual token request is invalid.', status: 400 },
    INVALID_PROMOTION_REQUEST: { error: 'The promotional token request is invalid.', status: 400 },
    NO_PROMOTION_RECIPIENTS: { error: 'No user accounts are available for this promotion.', status: 409 },
    NO_TOWER_TOKEN: { error: 'No valid Tower Token is available.', status: 404 },
    TOKEN_USED: { error: 'This Tower Token has already been used.', status: 409 },
    TICKET_NOT_FOUND: { error: 'Tower ticket not found.', status: 404 },
    TICKET_EXPIRED: { error: 'This Tower ticket has expired.', status: 410 },
    TICKET_UNAVAILABLE: { error: 'This Tower ticket cannot be used.', status: 409 },
    ACTIVE_ATTEMPT_EXISTS: { error: 'You already have an active Tower attempt.', status: 409 },
    INVALID_ATTEMPT: { error: 'Tower attempt not found.', status: 404 },
    ATTEMPT_ENDED: { error: 'This Tower attempt has already ended.', status: 409 },
    INVALID_CARD: { error: 'Choose a valid card.', status: 400 },
    NO_SECURED_REWARD: { error: 'Clear a floor before taking a reward.', status: 400 },
    CLIMB_DECISION_REQUIRED: { error: 'Take your reward or choose the next floor first.', status: 409 },
    CLIMB_COMMITTED: { error: 'You chose the next floor. Pick a card before taking a reward.', status: 409 },
    TICKET_CODE_FAILED: { error: 'The reward ticket could not be created. Please retry.', status: 500 },
    BAD_TOWER_CONFIG: { error: 'Tower rewards need admin configuration.', status: 500 },
    INVALID_TOWER_CONFIG: { error: 'Enter a valid reward for every Tower floor.', status: 400 },
    INVALID_TOWER_TIMER: { error: 'Choose a Tower climb time between 1 and 5 minutes.', status: 400 },
    INVALID_TOWER_RISK: { error: 'Choose one or two red cards for every Tower floor.', status: 400 },
  };
  return map[code] ?? { error: 'Tower action failed.', status: 500 };
}

export function isTowerTokenExpired(expiresAt: Date | string, now: Date = new Date()) {
  return isTowerDeadlineReached(expiresAt, now);
}

export async function ensureTowerDefaults(store: TowerStore = prisma) {
  if (towerConfigReady) return;
  await store.setting.upsert({
    where: { key: TOWER_RED_CARDS_KEY },
    update: {},
    create: {
      key: TOWER_RED_CARDS_KEY,
      value: JSON.stringify(DEFAULT_TOWER_RED_CARDS_PER_FLOOR),
      label: 'Tower red cards per floor',
    },
  });
  await store.setting.upsert({
    where: { key: TOWER_RUN_DURATION_KEY },
    update: {},
    create: {
      key: TOWER_RUN_DURATION_KEY,
      value: String(DEFAULT_TOWER_RUN_DURATION_SECONDS),
      label: 'Tower climb duration in seconds',
    },
  });
  const version = await store.setting.findUnique({ where: { key: TOWER_DEFAULTS_VERSION_KEY } });
  if (version?.value === TOWER_DEFAULTS_VERSION) {
    towerConfigReady = true;
    return;
  }
  await store.setting.upsert({
    where: { key: TOWER_ENABLED_KEY },
    update: {},
    create: { key: TOWER_ENABLED_KEY, value: 'true', label: 'Enable Tower of Rewards' },
  });
  await store.setting.upsert({
    where: { key: TOWER_REWARDS_KEY },
    update: {},
    create: { key: TOWER_REWARDS_KEY, value: JSON.stringify(DEFAULT_TOWER_REWARDS), label: 'Tower Rewards' },
  });
  await store.setting.upsert({
    where: { key: TOWER_DEFAULTS_VERSION_KEY },
    update: { value: TOWER_DEFAULTS_VERSION },
    create: { key: TOWER_DEFAULTS_VERSION_KEY, value: TOWER_DEFAULTS_VERSION, label: 'Tower defaults version' },
  });
  towerConfigReady = true;
}

export async function getTowerConfig(store: TowerStore = prisma) {
  await ensureTowerDefaults(store);
  const settings = await store.setting.findMany({
    where: { key: { in: [TOWER_ENABLED_KEY, TOWER_REWARDS_KEY, TOWER_RUN_DURATION_KEY, TOWER_RED_CARDS_KEY] } },
  });
  const map = Object.fromEntries(settings.map((setting) => [setting.key, setting.value]));
  if (map[TOWER_RUN_DURATION_KEY] === undefined) {
    await store.setting.upsert({
      where: { key: TOWER_RUN_DURATION_KEY },
      update: {},
      create: {
        key: TOWER_RUN_DURATION_KEY,
        value: String(DEFAULT_TOWER_RUN_DURATION_SECONDS),
        label: 'Tower climb duration in seconds',
      },
    });
    map[TOWER_RUN_DURATION_KEY] = String(DEFAULT_TOWER_RUN_DURATION_SECONDS);
  }
  if (map[TOWER_RED_CARDS_KEY] === undefined) {
    const value = JSON.stringify(DEFAULT_TOWER_RED_CARDS_PER_FLOOR);
    await store.setting.upsert({
      where: { key: TOWER_RED_CARDS_KEY },
      update: {},
      create: { key: TOWER_RED_CARDS_KEY, value, label: 'Tower red cards per floor' },
    });
    map[TOWER_RED_CARDS_KEY] = value;
  }
  return {
    enabled: map[TOWER_ENABLED_KEY] !== 'false',
    rewards: normalizeTowerRewards(map[TOWER_REWARDS_KEY]),
    runDurationSeconds: storedTowerRunDuration(map[TOWER_RUN_DURATION_KEY]),
    redCardsPerFloor: normalizeTowerRedCardsPerFloor(map[TOWER_RED_CARDS_KEY]),
  };
}

function storedTowerRunDuration(raw: unknown) {
  const value = Number(raw);
  return TOWER_RUN_DURATION_OPTIONS_SECONDS.includes(value as typeof TOWER_RUN_DURATION_OPTIONS_SECONDS[number])
    ? value
    : DEFAULT_TOWER_RUN_DURATION_SECONDS;
}

export function normalizeTowerRunDuration(raw: unknown) {
  const value = Number(raw);
  if (!TOWER_RUN_DURATION_OPTIONS_SECONDS.includes(value as typeof TOWER_RUN_DURATION_OPTIONS_SECONDS[number])) {
    throw new TowerError('INVALID_TOWER_TIMER');
  }
  return value;
}

export function normalizeTowerRedCardsPerFloor(raw: unknown): TowerFloorRiskConfig[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { throw new TowerError('INVALID_TOWER_RISK'); }
  }
  if (parsed == null) return DEFAULT_TOWER_RED_CARDS_PER_FLOOR.map((row) => ({ ...row }));
  if (!Array.isArray(parsed) || parsed.length !== TOWER_TOTAL_LEVELS) throw new TowerError('INVALID_TOWER_RISK');
  const normalized = parsed.map((item) => {
    const row = item as Partial<TowerFloorRiskConfig>;
    const level = Number(row.level);
    const redCount = Number(row.redCount);
    if (!Number.isInteger(level) || level < 1 || level > TOWER_TOTAL_LEVELS || (redCount !== 1 && redCount !== 2)) {
      throw new TowerError('INVALID_TOWER_RISK');
    }
    return { level, redCount: redCount as 1 | 2 };
  }).sort((a, b) => a.level - b.level);
  if (!normalized.every((row, index) => row.level === index + 1)) throw new TowerError('INVALID_TOWER_RISK');
  return normalized;
}

export function normalizeTowerRewards(raw: unknown): TowerRewardConfig[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { throw new TowerError('BAD_TOWER_CONFIG', undefined, 500); }
  }
  if (parsed == null) return DEFAULT_TOWER_REWARDS.map((reward) => ({ ...reward }));
  if (!Array.isArray(parsed) || parsed.length !== TOWER_TOTAL_LEVELS) throw new TowerError('INVALID_TOWER_CONFIG');
  const normalized = parsed.map((reward) => {
    const row = reward as Partial<TowerRewardConfig>;
    const level = Number(row.level);
    const type = row.type;
    const value = Number(row.value);
    const configuredName = typeof row.name === 'string' ? row.name.trim() : '';
    if (
      !Number.isInteger(level) || level < 1 || level > TOWER_TOTAL_LEVELS
      || !['DISCOUNT', 'GAMING_TIME', 'RACING_TIME', 'PASS'].includes(String(type))
      || (type === 'PASS' && (!configuredName || configuredName.length > 80))
      || (type !== 'PASS' && (!Number.isInteger(value) || Number(value) <= 0 || Number(value) > 10000))
      || (type === 'DISCOUNT' && value > 100)
    ) throw new TowerError('INVALID_TOWER_CONFIG');
    return {
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : `tower_l${level}`,
      level,
      name: towerRewardName(type as TowerRewardType, value, configuredName),
      type: type as TowerRewardType,
      ...(type === 'PASS' ? {} : { value }),
    };
  }).sort((a, b) => a.level - b.level);
  if (!normalized.every((reward, index) => reward.level === index + 1)) throw new TowerError('INVALID_TOWER_CONFIG');
  return normalized;
}

export function towerRewardName(type: TowerRewardType, value: number, configuredName = '') {
  if (type === 'PASS') return configuredName.trim();
  if (type === 'DISCOUNT') return `${value}% Booking Discount`;
  if (type === 'GAMING_TIME') return `${value} ${value === 1 ? 'Minute' : 'Minutes'} Gaming`;
  if (type === 'RACING_TIME') return `${value} ${value === 1 ? 'Minute' : 'Minutes'} Racing`;
  return configuredName.trim();
}

export async function updateTowerAdminConfig(body: unknown) {
  const input = body as { enabled?: unknown; rewards?: unknown; runDurationSeconds?: unknown; redCardsPerFloor?: unknown } | null;
  const current = await getTowerConfig();
  const enabled = input?.enabled !== false;
  const rewards = normalizeTowerRewards(input?.rewards);
  const runDurationSeconds = input?.runDurationSeconds === undefined
    ? current.runDurationSeconds
    : normalizeTowerRunDuration(input.runDurationSeconds);
  const redCardsPerFloor = input?.redCardsPerFloor === undefined
    ? current.redCardsPerFloor
    : normalizeTowerRedCardsPerFloor(input.redCardsPerFloor);
  await prisma.$transaction(async (tx) => {
    await tx.setting.upsert({
      where: { key: TOWER_ENABLED_KEY },
      update: { value: enabled ? 'true' : 'false', label: 'Enable Tower of Rewards' },
      create: { key: TOWER_ENABLED_KEY, value: enabled ? 'true' : 'false', label: 'Enable Tower of Rewards' },
    });
    await tx.setting.upsert({
      where: { key: TOWER_REWARDS_KEY },
      update: { value: JSON.stringify(rewards), label: 'Tower Rewards' },
      create: { key: TOWER_REWARDS_KEY, value: JSON.stringify(rewards), label: 'Tower Rewards' },
    });
    await tx.setting.upsert({
      where: { key: TOWER_RUN_DURATION_KEY },
      update: { value: String(runDurationSeconds), label: 'Tower climb duration in seconds' },
      create: {
        key: TOWER_RUN_DURATION_KEY,
        value: String(runDurationSeconds),
        label: 'Tower climb duration in seconds',
      },
    });
    await tx.setting.upsert({
      where: { key: TOWER_RED_CARDS_KEY },
      update: { value: JSON.stringify(redCardsPerFloor), label: 'Tower red cards per floor' },
      create: { key: TOWER_RED_CARDS_KEY, value: JSON.stringify(redCardsPerFloor), label: 'Tower red cards per floor' },
    });
  });
  towerConfigReady = false;
  return getTowerConfig();
}

function publicReward(reward: TowerRewardConfig): TowerPublicReward {
  return {
    id: reward.id,
    name: reward.name,
    type: reward.type,
    ...(reward.value !== undefined ? { value: reward.value } : {}),
  };
}

export function serializeTowerRewardTicket(ticket: TowerRewardTicketRecord): TowerPublicRewardTicket {
  const snapshot = parseJson<Record<string, unknown>>(ticket.rewardSnapshot, {});
  const rawType = String(snapshot.rewardType ?? 'GAMING_TIME');
  const type = ['DISCOUNT', 'GAMING_TIME', 'RACING_TIME', 'PASS'].includes(rawType)
    ? rawType as TowerRewardType
    : 'GAMING_TIME';
  const fallbackValue = type === 'DISCOUNT'
    ? snapshot.discountPercentage
    : type === 'RACING_TIME'
      ? snapshot.racingMinutes
      : snapshot.gamingMinutes;
  const rawValue = Number(snapshot.value ?? fallbackValue);
  const value = Number.isFinite(rawValue) && rawValue > 0 ? rawValue : undefined;
  const passType = typeof snapshot.passType === 'string' && snapshot.passType.trim()
    ? snapshot.passType.trim()
    : undefined;

  return {
    id: ticket.id,
    reward: {
      id: typeof snapshot.rewardId === 'string' && snapshot.rewardId.trim()
        ? snapshot.rewardId.trim()
        : `tower_reward_${ticket.id}`,
      name: typeof snapshot.description === 'string' && snapshot.description.trim()
        ? snapshot.description.trim()
        : 'Tower Reward',
      type,
      ...(value !== undefined ? { value } : {}),
      ...(passType ? { passType } : {}),
    },
    expiresAt: ticket.expiresAt.toISOString(),
  };
}

function rewardForLevel(rewards: TowerRewardConfig[], level: number) {
  const reward = rewards.find((item) => item.level === level);
  if (!reward) throw new TowerError('BAD_TOWER_CONFIG', undefined, 500);
  return publicReward(reward);
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function generateRedCards(config: TowerFloorRiskConfig[]) {
  return config.map(({ redCount }) => {
    if (redCount === 1) return [TOWER_CARD_SLOTS[crypto.randomInt(0, TOWER_CARD_SLOTS.length)]];
    const safeSlot = TOWER_CARD_SLOTS[crypto.randomInt(0, TOWER_CARD_SLOTS.length)];
    return TOWER_CARD_SLOTS.filter((slot) => slot !== safeSlot);
  });
}

function parseAttemptRedCards(raw: string) {
  const parsed = parseJson<unknown>(raw, null);
  if (!Array.isArray(parsed) || parsed.length !== TOWER_TOTAL_LEVELS) {
    throw new TowerError('BAD_TOWER_CONFIG', undefined, 500);
  }
  return parsed.map((value) => {
    const slots = typeof value === 'string' ? [value] : value;
    if (
      !Array.isArray(slots)
      || (slots.length !== 1 && slots.length !== 2)
      || new Set(slots).size !== slots.length
      || slots.some((slot) => !TOWER_CARD_SLOTS.includes(slot as typeof TOWER_CARD_SLOTS[number]))
    ) throw new TowerError('BAD_TOWER_CONFIG', undefined, 500);
    return slots as Array<typeof TOWER_CARD_SLOTS[number]>;
  });
}

function towerSecret() {
  return process.env.TOWER_CARD_SECRET || process.env.AUTH_SECRET || 'tower-dev-secret';
}

function cardId(attemptId: string, level: number, slot: string) {
  const digest = crypto.createHmac('sha256', towerSecret()).update(`${attemptId}:${level}:${slot}`).digest('base64url').slice(0, 14);
  return `card_${digest}`;
}

function cardsForLevel(attemptId: string, level: number): TowerCard[] {
  return TOWER_CARD_SLOTS.map((slot) => ({ id: cardId(attemptId, level, slot) }));
}

function slotForCard(attemptId: string, level: number, selectedCardId: string) {
  return TOWER_CARD_SLOTS.find((slot) => cardId(attemptId, level, slot) === selectedCardId) ?? null;
}

function makeTicketCode() {
  return `TWR-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
}

function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function publicFloors(rewards: TowerRewardConfig[], redCards: Array<Array<typeof TOWER_CARD_SLOTS[number]>>) {
  return rewards.map((reward) => ({ level: reward.level, reward: publicReward(reward), redCount: redCards[reward.level - 1].length as 1 | 2 }));
}

function publicHistory(attempt: AttemptWithToken) {
  return parseJson<TowerPickRecord[]>(attempt.resolvedPicks, []).map((record) => ({
    level: record.level,
    selectedPosition: Math.max(0, TOWER_CARD_SLOTS.indexOf(record.cardSlot as typeof TOWER_CARD_SLOTS[number])),
    result: record.result,
  }));
}

function publicReveal(redCards: Array<Array<typeof TOWER_CARD_SLOTS[number]>>) {
  return redCards.map((slots, index) => ({
    level: index + 1,
    redPositions: slots.map((slot) => TOWER_CARD_SLOTS.indexOf(slot)),
  }));
}

function effectiveAttemptStatus(attempt: AttemptWithToken, now: Date) {
  if (!['IN_PROGRESS', 'COMPLETED'].includes(attempt.status)) return attempt.status;
  if (isTowerTokenExpired(attempt.token.expiresAt, now)) return 'EXPIRED';
  if (isTowerDeadlineReached(attempt.runExpiresAt, now)) return 'TIMED_OUT';
  return attempt.status;
}

function serializeAttempt(
  attempt: AttemptWithToken,
  rewards: TowerRewardConfig[],
  now: Date = new Date(),
) {
  rewards = parseJson<TowerRewardConfig[]>(attempt.rewardsSnapshot, rewards);
  const redCards = parseAttemptRedCards(attempt.redCards);
  const status = effectiveAttemptStatus(attempt, now);
  const latestPick = parseJson<TowerPickRecord[]>(attempt.resolvedPicks, []).at(-1);
  const forfeited = status === 'TIMED_OUT' || status === 'EXPIRED'
    || (status === 'IN_PROGRESS' && latestPick?.continued === true);
  const securedReward = forfeited
    ? null
    : parseJson<TowerPublicReward | null>(attempt.securedRewardSnapshot, null);
  const terminal = status !== 'IN_PROGRESS';
  const rewardAddedToVault = status === 'LOST' && Boolean(attempt.claimedAt && securedReward);
  const waitingForDecision = status === 'IN_PROGRESS'
    && Boolean(securedReward)
    && latestPick?.result === 'SAFE'
    && latestPick.continued !== true;
  return {
    attemptId: attempt.id,
    level: attempt.currentLevel,
    totalLevels: TOWER_TOTAL_LEVELS,
    status,
    securedReward,
    lossProtection: attempt.lossProtection && rewardAddedToVault,
    rewardAddedToVault,
    canClaim: Boolean(securedReward)
      && latestPick?.result === 'SAFE'
      && latestPick.continued !== true
      && (status === 'IN_PROGRESS' || status === 'COMPLETED'),
    expiresAt: attempt.token.expiresAt.toISOString(),
    runExpiresAt: attempt.runExpiresAt.toISOString(),
    climbDurationSeconds: Math.max(0, Math.ceil((attempt.runExpiresAt.getTime() - attempt.startedAt.getTime()) / 1000)),
    serverNow: now.toISOString(),
    floors: publicFloors(rewards, redCards),
    history: publicHistory(attempt),
    cards: status === 'IN_PROGRESS' && !waitingForDecision
      ? cardsForLevel(attempt.id, attempt.currentLevel)
      : [],
    ...(terminal ? { reveal: publicReveal(redCards) } : {}),
  };
}

function pickResponse(attempt: AttemptWithToken, rewards: TowerRewardConfig[], record: TowerPickRecord, now: Date) {
  return {
    result: record.result,
    ...(record.reward ? { reward: record.reward } : {}),
    completed: record.result === 'SAFE' && record.level === TOWER_TOTAL_LEVELS,
    attempt: serializeAttempt(attempt, rewards, now),
  };
}

export async function grantGoogleReviewTowerToken(userId: string, now: Date = new Date()) {
  if (!userId) throw new TowerError('UNAUTHORIZED', undefined, 401);
  const sourceRefId = `GOOGLE_REVIEW:${userId}:${getArmoryToday(now)}`;
  try {
    return await runSerializableTransaction(async (tx) => {
      const config = await getTowerConfig(tx);
      if (!config.enabled) throw new TowerError('TOWER_DISABLED', undefined, 403);
      const existing = await tx.towerToken.findUnique({ where: { sourceRefId } });
      if (existing) return { token: existing, created: false };
      const token = await tx.towerToken.create({
        data: {
          userId, source: 'GOOGLE_REVIEW', sourceRefId,
          earnedAt: now, expiresAt: getTowerTokenExpiry(now),
        },
      });
      return { token, created: true };
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const token = await prisma.towerToken.findUnique({ where: { sourceRefId } });
    if (!token) throw error;
    return { token, created: false };
  }
}

export async function grantTowerToken(checkInId: string, actor: { id: string; role?: string | null }) {
  if (!checkInId) throw new TowerError('CHECKIN_NOT_FOUND', undefined, 404);
  try {
    return await runSerializableTransaction(async (tx) => {
      await ensureTowerDefaults(tx);
      const booking = await tx.booking.findUnique({
        where: { id: checkInId },
        select: { id: true, userId: true, status: true, checkedInAt: true, updatedAt: true },
      });
      if (!booking) throw new TowerError('CHECKIN_NOT_FOUND', undefined, 404);
      if (!booking.userId) throw new TowerError('NO_LINKED_USER');
      if (actor.role !== 'ADMIN' && booking.userId !== actor.id) throw new TowerError('FORBIDDEN', undefined, 403);
      const existing = await tx.towerToken.findUnique({ where: { checkInId } });
      if (existing) return { token: existing, created: false };
      if (booking.status !== 'CHECKED_IN') throw new TowerError('INVALID_CHECKIN');
      const earnedAt = booking.checkedInAt ?? booking.updatedAt;
      const token = await tx.towerToken.create({
        data: towerCheckInTokenData(checkInId, booking.userId, earnedAt, actor.role === 'ADMIN' ? actor.id : null),
      });
      return { token, created: true };
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const token = await prisma.towerToken.findUnique({ where: { checkInId } });
    if (!token) throw error;
    return { token, created: false };
  }
}

function manualGrantSourceRefs(requestId: string, quantity: number) {
  const base = `ADMIN:${requestId}`;
  return Array.from({ length: quantity }, (_, index) => index === 0 ? base : `${base}:${index + 1}`);
}

function validateManualGrantBatch<T extends { sourceRefId: string | null; userId: string }>(
  tokens: T[],
  sourceRefs: string[],
  userId: string,
) {
  const tokensByRef = new Map(tokens.map((token) => [token.sourceRefId, token]));
  if (tokens.length !== sourceRefs.length || tokens.some((token) => token.userId !== userId)) {
    throw new TowerError('INVALID_GRANT_REQUEST');
  }
  const ordered = sourceRefs.map((sourceRefId) => tokensByRef.get(sourceRefId));
  if (ordered.some((token) => !token)) throw new TowerError('INVALID_GRANT_REQUEST');
  return ordered as T[];
}

export async function grantManualTowerTokens(
  userId: string,
  requestId: string,
  quantity: number,
  adminId: string,
  now: Date = new Date(),
) {
  const cleanRequestId = requestId.trim();
  if (
    !userId
    || !/^[a-zA-Z0-9-]{8,100}$/.test(cleanRequestId)
    || !Number.isInteger(quantity)
    || quantity < 1
    || quantity > TOWER_MANUAL_GRANT_MAX
  ) throw new TowerError('INVALID_GRANT_REQUEST');
  const sourceRefs = manualGrantSourceRefs(cleanRequestId, quantity);
  const sourceRefBase = sourceRefs[0];
  const findBatch = (store: TowerStore) => store.towerToken.findMany({
    where: {
      OR: [
        { sourceRefId: sourceRefBase },
        { sourceRefId: { startsWith: `${sourceRefBase}:` } },
      ],
    },
  });
  try {
    return await runSerializableTransaction(async (tx) => {
      const grantor = await tx.user.findFirst({ where: { id: adminId, role: 'ADMIN' }, select: { id: true } });
      if (!grantor) throw new TowerError('FORBIDDEN', undefined, 403);
      const existing = await findBatch(tx);
      if (existing.length > 0) {
        const tokens = validateManualGrantBatch(existing, sourceRefs, userId);
        return { tokens, created: false, createdCount: 0 };
      }
      const user = await tx.user.findFirst({ where: { id: userId, role: 'USER' }, select: { id: true } });
      if (!user) throw new TowerError('USER_NOT_FOUND', undefined, 404);
      const expiresAt = getTowerTokenExpiry(now);
      const tokens = [];
      for (const sourceRefId of sourceRefs) {
        tokens.push(await tx.towerToken.create({
          data: {
            userId, source: 'ADMIN', sourceRefId, grantedById: adminId,
            earnedAt: now, expiresAt,
          },
        }));
      }
      return { tokens, created: true, createdCount: tokens.length };
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const existing = await findBatch(prisma);
    if (existing.length === 0) throw error;
    const tokens = validateManualGrantBatch(existing, sourceRefs, userId);
    return { tokens, created: false, createdCount: 0 };
  }
}

export async function grantManualTowerToken(userId: string, requestId: string, adminId: string, now: Date = new Date()) {
  const result = await grantManualTowerTokens(userId, requestId, 1, adminId, now);
  return { token: result.tokens[0], created: result.created };
}

function promotionSourcePrefix(requestId: string) {
  return `PROMOTION:${requestId}:`;
}

function promotionResult(
  tokens: Array<{ userId: string; sourceRefId: string | null; expiresAt: Date }>,
  sourcePrefix: string,
) {
  if (
    tokens.length === 0
    || new Set(tokens.map((token) => token.userId)).size !== tokens.length
    || tokens.some((token) => token.sourceRefId !== `${sourcePrefix}${token.userId}`)
    || tokens.some((token) => token.expiresAt.getTime() !== tokens[0].expiresAt.getTime())
  ) throw new TowerError('INVALID_PROMOTION_REQUEST');

  return {
    created: false,
    createdCount: 0,
    recipientCount: tokens.length,
    expiresAt: tokens[0].expiresAt,
  };
}

export async function getTowerPromotionPreview(now: Date = new Date()) {
  const [config, recipientCount] = await Promise.all([
    getTowerConfig(),
    prisma.user.count({ where: { role: 'USER' } }),
  ]);
  return { enabled: config.enabled, recipientCount, expiresAt: getTowerTokenExpiry(now) };
}

export async function grantPromotionalTowerTokens(
  requestId: string,
  adminId: string,
  now: Date = new Date(),
) {
  const cleanRequestId = requestId.trim();
  if (!/^[a-zA-Z0-9-]{8,100}$/.test(cleanRequestId)) {
    throw new TowerError('INVALID_PROMOTION_REQUEST');
  }

  const sourcePrefix = promotionSourcePrefix(cleanRequestId);
  const findPromotion = (store: TowerStore) => store.towerToken.findMany({
    where: { source: 'PROMOTION', sourceRefId: { startsWith: sourcePrefix } },
    select: { userId: true, sourceRefId: true, expiresAt: true },
    orderBy: { userId: 'asc' },
  });

  try {
    return await runSerializableTransaction(async (tx) => {
      const grantor = await tx.user.findFirst({ where: { id: adminId, role: 'ADMIN' }, select: { id: true } });
      if (!grantor) throw new TowerError('FORBIDDEN', undefined, 403);

      const existing = await findPromotion(tx);
      if (existing.length > 0) return promotionResult(existing, sourcePrefix);

      const config = await getTowerConfig(tx);
      if (!config.enabled) throw new TowerError('TOWER_DISABLED', undefined, 403);

      const users = await tx.user.findMany({ where: { role: 'USER' }, select: { id: true }, orderBy: { id: 'asc' } });
      if (users.length === 0) throw new TowerError('NO_PROMOTION_RECIPIENTS', undefined, 409);

      const expiresAt = getTowerTokenExpiry(now);
      const created = await tx.towerToken.createMany({
        data: users.map((user) => ({
          userId: user.id,
          source: 'PROMOTION',
          sourceRefId: `${sourcePrefix}${user.id}`,
          grantedById: adminId,
          earnedAt: now,
          expiresAt,
        })),
      });
      if (created.count !== users.length) throw new TowerError('INVALID_PROMOTION_REQUEST');

      return {
        created: true,
        createdCount: created.count,
        recipientCount: users.length,
        expiresAt,
      };
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const existing = await findPromotion(prisma);
    if (existing.length === 0) throw error;
    return promotionResult(existing, sourcePrefix);
  }
}

export async function searchTowerUsers(query: string) {
  const clean = query.trim().slice(0, 80);
  if (clean.length < 2) return [];
  return prisma.user.findMany({
    where: { role: 'USER', OR: [{ name: caseInsensitiveContains(clean) }, { email: caseInsensitiveContains(clean) }] },
    select: { id: true, name: true, email: true }, orderBy: { name: 'asc' }, take: 10,
  });
}

export async function getTowerAdminHistory(input: { cursor?: string; take?: number; status?: string; query?: string; now?: Date } = {}) {
  const now = input.now ?? new Date();
  const requestedTake = Number(input.take ?? 25);
  const take = Number.isFinite(requestedTake) ? Math.min(50, Math.max(1, Math.floor(requestedTake))) : 25;
  const query = input.query?.trim().slice(0, 80) ?? '';
  const status = input.status?.toUpperCase() ?? 'ALL';
  const where: Prisma.TowerTokenWhereInput = {
    ...(query ? { user: { OR: [{ name: caseInsensitiveContains(query) }, { email: caseInsensitiveContains(query) }] } } : {}),
  };
  if (status === 'AVAILABLE') Object.assign(where, { status: 'AVAILABLE', expiresAt: { gt: now } });
  if (status === 'ACTIVE') Object.assign(where, {
    status: 'USED',
    expiresAt: { gt: now },
    attempt: { is: { status: { in: ['IN_PROGRESS', 'COMPLETED'] }, runExpiresAt: { gt: now } } },
  });
  if (status === 'IN_CLIMB') Object.assign(where, {
    status: 'USED',
    expiresAt: { gt: now },
    attempt: { is: { status: { in: ['IN_PROGRESS', 'COMPLETED'] }, runExpiresAt: { gt: now } } },
  });
  if (status === 'EXPIRED') Object.assign(where, {
    expiresAt: { lte: now },
    OR: [
      { status: 'AVAILABLE' },
      { attempt: { is: { status: { in: ['IN_PROGRESS', 'COMPLETED'] } } } },
    ],
  });
  if (status === 'TIMED_OUT') Object.assign(where, {
    status: 'USED',
    expiresAt: { gt: now },
    attempt: { is: { status: { in: ['IN_PROGRESS', 'COMPLETED'] }, runExpiresAt: { lte: now } } },
  });
  if (status === 'NO_REWARD') Object.assign(where, {
    OR: [
      { attempt: { is: { status: 'LOST', claimedAt: null } } },
      {
        status: 'USED',
        expiresAt: { gt: now },
        attempt: { is: { status: { in: ['IN_PROGRESS', 'COMPLETED'] }, runExpiresAt: { lte: now } } },
      },
    ],
  });
  if (status === 'COMPLETED') Object.assign(where, {
    expiresAt: { gt: now },
    attempt: { is: { status: 'COMPLETED', runExpiresAt: { gt: now } } },
  });
  if (status === 'REWARD_CLAIMED') Object.assign(where, { OR: [{ attempt: { is: { status: 'CLAIMED' } } }, { attempt: { is: { status: 'LOST', claimedAt: { not: null } } } }] });
  if (['LOST', 'CLAIMED'].includes(status)) Object.assign(where, { attempt: { is: { status } } });
  const rows = await prisma.towerToken.findMany({
    where,
    select: {
      id: true, source: true, status: true, earnedAt: true, expiresAt: true,
      user: { select: { id: true, name: true, email: true } },
      grantedBy: { select: { name: true } },
      attempt: { select: { id: true, status: true, securedLevel: true, runExpiresAt: true, claimedAt: true, securedRewardSnapshot: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    take: take + 1,
  });
  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;
  const claimedAttemptIds = page.flatMap(row => row.attempt?.claimedAt ? [row.attempt.id] : []);
  const tickets = claimedAttemptIds.length ? await prisma.armoryTicket.findMany({
    where: { source: 'TOWER', sourceRefId: { in: claimedAttemptIds } },
    select: { id: true, sourceRefId: true, rewardSnapshot: true, status: true, expiresAt: true },
  }) : [];
  const ticketsByAttempt = new Map(tickets.map(ticket => [ticket.sourceRefId, ticket]));
  return {
    items: page.map((row) => {
      const ticket = row.attempt ? ticketsByAttempt.get(row.attempt.id) : undefined;
      let effectiveStatus = row.attempt?.status ?? (isTowerTokenExpired(row.expiresAt, now) ? 'EXPIRED' : row.status);
      if (row.attempt && ['IN_PROGRESS', 'COMPLETED'].includes(row.attempt.status)) {
        if (isTowerTokenExpired(row.expiresAt, now)) effectiveStatus = 'EXPIRED';
        else if (isTowerDeadlineReached(row.attempt.runExpiresAt, now)) effectiveStatus = 'TIMED_OUT';
      }
      const adminStatus =
        effectiveStatus === 'AVAILABLE' ? 'TOKEN_READY'
        : effectiveStatus === 'CLAIMED' || (effectiveStatus === 'LOST' && row.attempt?.claimedAt) ? 'REWARD_CLAIMED'
        : ['LOST', 'TIMED_OUT'].includes(effectiveStatus) ? 'NO_REWARD'
        : effectiveStatus === 'EXPIRED' ? 'EXPIRED'
        : ['IN_PROGRESS', 'COMPLETED'].includes(effectiveStatus) ? 'IN_CLIMB'
        : effectiveStatus;
      const claimedReward = adminStatus === 'REWARD_CLAIMED' && !ticket
        ? parseJson<TowerPublicReward | null>(row.attempt?.securedRewardSnapshot, null)
        : null;
      return {
        id: row.id,
        source: row.source,
        earnedAt: row.earnedAt,
        expiresAt: row.expiresAt,
        user: row.user,
        grantedBy: row.grantedBy,
        effectiveStatus,
        adminStatus,
        claimedRewardName: claimedReward?.name ?? null,
        rewardTicket: ticket ? {
          id: ticket.id,
          name: serializeTowerRewardTicket(ticket).reward.name,
          expiresAt: ticket.expiresAt,
          status: ticket.status === 'REDEEMED' ? 'Redeemed' : ticket.expiresAt <= now ? 'Expired' : 'Available',
        } : null,
        attempt: row.attempt ? {
          status: row.attempt.status,
          securedLevel: ['TIMED_OUT', 'EXPIRED'].includes(effectiveStatus) ? 0 : row.attempt.securedLevel,
        } : null,
      };
    }),
    nextCursor: hasMore ? page.at(-1)?.id ?? null : null,
  };
}

export async function redeemTowerRewardTicket(ticketId: string, adminId: string, clock = () => new Date()) {
  return runSerializableTransaction(async (tx) => {
    await requireCurrentUser(adminId, tx, true);
    const ticket = await tx.armoryTicket.findFirst({
      where: { id: ticketId, source: 'TOWER' },
      select: { id: true, status: true, expiresAt: true },
    });
    if (!ticket) throw new TowerError('TICKET_NOT_FOUND');
    if (ticket.status === 'REDEEMED') return { id: ticket.id, status: 'Redeemed' as const };

    const now = clock();
    if (ticket.expiresAt <= now) throw new TowerError('TICKET_EXPIRED');
    const changed = await tx.armoryTicket.updateMany({
      where: { id: ticket.id, source: 'TOWER', status: 'UNUSED', expiresAt: { gt: now } },
      data: { status: 'REDEEMED', redeemedAt: now },
    });
    if (changed.count !== 1) throw new TowerError('TICKET_UNAVAILABLE');
    return { id: ticket.id, status: 'Redeemed' as const };
  });
}

export async function getTowerHomePrompt(userId: string, now: Date = new Date()) {
  const token = await prisma.towerToken.findFirst({
    where: {
      userId, expiresAt: { gt: now },
      OR: [
        { status: 'AVAILABLE' },
        {
          status: 'USED',
          attempt: { is: { status: { in: ['IN_PROGRESS', 'COMPLETED'] }, runExpiresAt: { gt: now } } },
        },
      ],
    },
    select: { status: true, expiresAt: true, attempt: { select: { status: true, runExpiresAt: true } } },
    orderBy: [{ expiresAt: 'asc' }, { earnedAt: 'asc' }],
  });
  if (!token) return null;
  return {
    kind: token.attempt ? 'ATTEMPT' as const : 'TOKEN' as const,
    expiresAt: (token.attempt?.runExpiresAt ?? token.expiresAt).toISOString(),
  };
}

type TowerCurrentOptions = {
  recoveryAttemptId?: string | null;
};

export async function getTowerCurrent(
  userId: string,
  now: Date = new Date(),
  options: TowerCurrentOptions = {},
) {
  const config = await getTowerConfig();
  const recoveryAttemptId = options.recoveryAttemptId?.trim();
  const live: Prisma.TowerAttemptWhereInput = {
    status: { in: ['IN_PROGRESS', 'COMPLETED'] },
    runExpiresAt: { gt: now },
    token: { expiresAt: { gt: now } },
  };
  const attemptWhere: Prisma.TowerAttemptWhereInput = recoveryAttemptId
    ? { userId, OR: [live, { id: recoveryAttemptId }] }
    : { userId, ...live };
  const [attempt, inventory, rewardTickets, reviewToken] = await Promise.all([
    prisma.towerAttempt.findFirst({ where: attemptWhere, include: { token: true }, orderBy: { startedAt: 'desc' } }),
    prisma.towerToken.aggregate({
      where: { userId, status: 'AVAILABLE', expiresAt: { gt: now } },
      _count: true,
      _min: { expiresAt: true },
    }),
    prisma.armoryTicket.findMany({
      where: { userId, source: 'TOWER', status: 'UNUSED', expiresAt: { gt: now } },
      select: { id: true, rewardSnapshot: true, expiresAt: true },
      orderBy: [{ claimedAt: 'desc' }, { id: 'desc' }],
      take: 10,
    }),
    prisma.towerToken.findUnique({
      where: { sourceRefId: `GOOGLE_REVIEW:${userId}:${getArmoryToday(now)}` },
      select: { id: true },
    }),
  ]);
  return {
    enabled: config.enabled,
    lossRewardsEnabled: false,
    runDurationSeconds: config.runDurationSeconds,
    availableTokens: inventory._count,
    review: {
      claimed: Boolean(reviewToken),
      nextResetAt: getNextIstMidnight(now).toISOString(),
      serverNow: now.toISOString(),
    },
    nextTokenExpiresAt: inventory._min.expiresAt?.toISOString() ?? null,
    rewardTickets: rewardTickets.map(serializeTowerRewardTicket),
    attempt: attempt ? serializeAttempt(attempt, config.rewards, now) : null,
  };
}

export async function startTowerAttempt(userId: string, now: Date = new Date()) {
  return runSerializableTransaction(async (tx) => {
    const config = await getTowerConfig(tx);
    if (!config.enabled) throw new TowerError('TOWER_DISABLED', undefined, 403);
    const active = await tx.towerAttempt.findFirst({
      where: {
        userId,
        status: 'IN_PROGRESS',
        runExpiresAt: { gt: now },
        token: { expiresAt: { gt: now } },
      },
      include: { token: true }, orderBy: { startedAt: 'desc' },
    });
    if (active) return serializeAttempt(active, config.rewards, now);
    const completed = await tx.towerAttempt.findFirst({
      where: {
        userId,
        status: 'COMPLETED',
        runExpiresAt: { gt: now },
        token: { expiresAt: { gt: now } },
      },
      select: { id: true },
    });
    if (completed) throw new TowerError('ACTIVE_ATTEMPT_EXISTS', undefined, 409);
    const token = await tx.towerToken.findFirst({
      where: { userId, status: 'AVAILABLE', expiresAt: { gt: now } },
      orderBy: [{ expiresAt: 'asc' }, { earnedAt: 'asc' }, { id: 'asc' }],
    });
    if (!token) throw new TowerError('NO_TOWER_TOKEN', undefined, 404);
    const consumed = await tx.towerToken.updateMany({
      where: { id: token.id, status: 'AVAILABLE', expiresAt: { gt: now } }, data: { status: 'USED', usedAt: now },
    });
    if (consumed.count !== 1) throw new TowerError('TOKEN_USED', undefined, 409);
    const attempt = await tx.towerAttempt.create({
      data: {
        tokenId: token.id,
        userId,
        rewardsSnapshot: JSON.stringify(config.rewards),
        redCards: JSON.stringify(generateRedCards(config.redCardsPerFloor)),
        startedAt: now,
        runExpiresAt: getTowerRunExpiry(now, token.expiresAt, config.runDurationSeconds),
      },
      include: { token: true },
    });
    return serializeAttempt(attempt, config.rewards, now);
  });
}

export async function pickTowerCard(userId: string, attemptId: string, selectedCardId: string, now: Date = new Date()) {
  if (!attemptId || !selectedCardId) throw new TowerError('INVALID_CARD');
  return runSerializableTransaction(async (tx) => {
    const config = await getTowerConfig(tx);
    if (!config.enabled) throw new TowerError('TOWER_DISABLED', undefined, 403);
    const attempt = await tx.towerAttempt.findUnique({ where: { id: attemptId }, include: { token: true } });
    if (!attempt) throw new TowerError('INVALID_ATTEMPT', undefined, 404);
    if (attempt.userId !== userId) throw new TowerError('FORBIDDEN', undefined, 403);
    const rewards = parseJson<TowerRewardConfig[]>(attempt.rewardsSnapshot, config.rewards);
    const history = parseJson<TowerPickRecord[]>(attempt.resolvedPicks, []);
    const duplicate = history.find((record) => record.cardId === selectedCardId);
    if (duplicate && attempt.status === 'LOST' && (duplicate.result === 'LOSS' || attempt.claimedAt)) {
      return pickResponse(attempt, rewards, duplicate, now);
    }
    if (isTowerTokenExpired(attempt.token.expiresAt, now)) throw new TowerError('TOWER_EXPIRED', undefined, 410);
    if (isTowerDeadlineReached(attempt.runExpiresAt, now)) throw new TowerError('TOWER_RUN_EXPIRED', undefined, 410);
    if (duplicate) return pickResponse(attempt, rewards, duplicate, now);
    if (attempt.status !== 'IN_PROGRESS') throw new TowerError('ATTEMPT_ENDED', undefined, 409);
    const level = attempt.currentLevel;
    const slot = slotForCard(attempt.id, level, selectedCardId);
    if (!slot) throw new TowerError('INVALID_CARD');
    const latestPick = history.at(-1);
    if (
      latestPick?.result === 'SAFE'
      && latestPick.level === level - 1
      && latestPick.continued !== true
    ) {
      throw new TowerError('CLIMB_DECISION_REQUIRED', undefined, 409);
    }
    const redSlots = parseAttemptRedCards(attempt.redCards)[level - 1];

    if (redSlots.includes(slot)) {
      const record: TowerPickRecord = { level, cardId: selectedCardId, cardSlot: slot, result: 'LOSS', securedReward: null };
      const updated = await tx.towerAttempt.updateMany({
        where: { id: attempt.id, status: 'IN_PROGRESS', currentLevel: level },
        data: {
          status: 'LOST', securedLevel: 0, securedRewardSnapshot: null, completedAt: now, claimedAt: null,
          resolvedPicks: JSON.stringify([...history, record]),
        },
      });
      if (updated.count !== 1) throw new TowerError('ATTEMPT_ENDED', undefined, 409);
      const ended = await tx.towerAttempt.findUniqueOrThrow({ where: { id: attempt.id }, include: { token: true } });
      return pickResponse(ended, config.rewards, record, now);
    }

    const reward = rewardForLevel(rewards, level);
    const status = level === TOWER_TOTAL_LEVELS ? 'COMPLETED' : 'IN_PROGRESS';
    const record: TowerPickRecord = { level, cardId: selectedCardId, cardSlot: slot, result: 'SAFE', reward, securedReward: reward };
    const updated = await tx.towerAttempt.updateMany({
      where: { id: attempt.id, status: 'IN_PROGRESS', currentLevel: level },
      data: {
        currentLevel: level === TOWER_TOTAL_LEVELS ? level : level + 1,
        securedLevel: level, securedRewardSnapshot: JSON.stringify(reward), status,
        completedAt: status === 'COMPLETED' ? now : null, resolvedPicks: JSON.stringify([...history, record]),
      },
    });
    if (updated.count !== 1) throw new TowerError('ATTEMPT_ENDED', undefined, 409);
    const advanced = await tx.towerAttempt.findUniqueOrThrow({ where: { id: attempt.id }, include: { token: true } });
    return pickResponse(advanced, config.rewards, record, now);
  });
}

export async function continueTowerAttempt(userId: string, attemptId: string, level: number, now: Date = new Date()) {
  if (!attemptId || !Number.isInteger(level) || level < 1 || level >= TOWER_TOTAL_LEVELS) {
    throw new TowerError('INVALID_ATTEMPT', undefined, 400);
  }
  return runSerializableTransaction(async (tx) => {
    const config = await getTowerConfig(tx);
    if (!config.enabled) throw new TowerError('TOWER_DISABLED', undefined, 403);
    const attempt = await tx.towerAttempt.findUnique({ where: { id: attemptId }, include: { token: true } });
    if (!attempt) throw new TowerError('INVALID_ATTEMPT', undefined, 404);
    if (attempt.userId !== userId) throw new TowerError('FORBIDDEN', undefined, 403);
    if (isTowerTokenExpired(attempt.token.expiresAt, now)) throw new TowerError('TOWER_EXPIRED', undefined, 410);
    if (isTowerDeadlineReached(attempt.runExpiresAt, now)) throw new TowerError('TOWER_RUN_EXPIRED', undefined, 410);
    if (attempt.status !== 'IN_PROGRESS' || attempt.currentLevel !== level + 1) {
      throw new TowerError('ATTEMPT_ENDED', undefined, 409);
    }

    const history = parseJson<TowerPickRecord[]>(attempt.resolvedPicks, []);
    const latestPick = history.at(-1);
    if (!latestPick || latestPick.level !== level || latestPick.result !== 'SAFE') {
      throw new TowerError('INVALID_ATTEMPT', undefined, 409);
    }
    if (latestPick.continued === true) return serializeAttempt(attempt, config.rewards, now);

    const continuedHistory = [
      ...history.slice(0, -1),
      { ...latestPick, continued: true },
    ];
    const updated = await tx.towerAttempt.updateMany({
      where: {
        id: attempt.id,
        status: 'IN_PROGRESS',
        currentLevel: level + 1,
        resolvedPicks: attempt.resolvedPicks,
      },
      data: {
        securedLevel: 0,
        securedRewardSnapshot: null,
        resolvedPicks: JSON.stringify(continuedHistory),
      },
    });
    if (updated.count !== 1) {
      const current = await tx.towerAttempt.findUnique({ where: { id: attempt.id }, include: { token: true } });
      const currentLatestPick = current ? parseJson<TowerPickRecord[]>(current.resolvedPicks, []).at(-1) : null;
      if (current && currentLatestPick?.level === level && currentLatestPick.continued === true) {
        return serializeAttempt(current, config.rewards, now);
      }
      throw new TowerError('ATTEMPT_ENDED', undefined, 409);
    }
    const continued = await tx.towerAttempt.findUniqueOrThrow({ where: { id: attempt.id }, include: { token: true } });
    return serializeAttempt(continued, config.rewards, now);
  });
}

function towerTicketSnapshot(reward: TowerPublicReward, level: number) {
  return JSON.stringify({ source: 'Tower of Rewards', rewardId: reward.id, rewardType: reward.type,
    description: reward.name, value: reward.value ?? null,
    discountPercentage: reward.type === 'DISCOUNT' ? reward.value ?? null : null,
    gamingMinutes: reward.type === 'GAMING_TIME' || reward.type === 'PASS' ? reward.value ?? null : null,
    racingMinutes: reward.type === 'RACING_TIME' ? reward.value ?? null : null,
    passType: reward.passType ?? null, towerLevel: level });
}

export async function claimTowerReward(userId: string, attemptId: string, now: Date = new Date()) {
  if (!attemptId) throw new TowerError('INVALID_ATTEMPT', undefined, 404);
  for (let codeAttempt = 0; codeAttempt < 4; codeAttempt += 1) {
    const code = makeTicketCode();
    try {
      return await runSerializableTransaction(async (tx) => {
        const config = await getTowerConfig(tx);
        const attempt = await tx.towerAttempt.findUnique({ where: { id: attemptId }, include: { token: true } });
        if (!attempt) throw new TowerError('INVALID_ATTEMPT', undefined, 404);
        if (attempt.userId !== userId) throw new TowerError('FORBIDDEN', undefined, 403);
        const reward = parseJson<TowerPublicReward | null>(attempt.securedRewardSnapshot, null);
        const existingTicket = await tx.armoryTicket.findUnique({
          where: { source_sourceRefId: { source: 'TOWER', sourceRefId: attempt.id } },
        });
        if (existingTicket) return {
          success: true,
          reward,
          ticket: existingTicket,
          playTimeCredit: null,
          attempt: serializeAttempt(attempt, config.rewards, now),
        };
        const existingCredit = attempt.status === 'CLAIMED' && reward?.type === 'GAMING_TIME'
          ? await findPlayTimeCredit(tx, 'TOWER', attempt.id)
          : null;
        if (existingCredit) return {
          success: true,
          reward,
          ticket: null,
          playTimeCredit: existingCredit,
          attempt: serializeAttempt(attempt, config.rewards, now),
        };
        if (isTowerTokenExpired(attempt.token.expiresAt, now)) throw new TowerError('TOWER_EXPIRED', undefined, 410);
        if (isTowerDeadlineReached(attempt.runExpiresAt, now)) throw new TowerError('TOWER_RUN_EXPIRED', undefined, 410);
        const latestPick = parseJson<TowerPickRecord[]>(attempt.resolvedPicks, []).at(-1);
        if (latestPick?.continued === true) throw new TowerError('CLIMB_COMMITTED', undefined, 409);
        if (!reward || attempt.securedLevel <= 0) throw new TowerError('NO_SECURED_REWARD');
        if (!['IN_PROGRESS', 'COMPLETED'].includes(attempt.status)) throw new TowerError('ATTEMPT_ENDED', undefined, 409);

        const rewardSnapshot = towerTicketSnapshot(reward, attempt.securedLevel);
        const claimedAttempt = await tx.towerAttempt.updateMany({
          where: { id: attempt.id, status: { in: ['IN_PROGRESS', 'COMPLETED'] }, resolvedPicks: attempt.resolvedPicks },
          data: { status: 'CLAIMED', completedAt: attempt.completedAt ?? now, claimedAt: now },
        });
        if (claimedAttempt.count !== 1) throw new TowerError('ATTEMPT_ENDED', undefined, 409);

        const claimed = await tx.towerAttempt.findUniqueOrThrow({ where: { id: attempt.id }, include: { token: true } });
        if (reward.type === 'GAMING_TIME') {
          const playTimeCredit = await awardPlayTime(tx, {
            userId, source: 'TOWER', sourceRefId: attempt.id, minutes: reward.value!, earnedAt: now,
          });
          return { success: true, reward, ticket: null, playTimeCredit, attempt: serializeAttempt(claimed, config.rewards, now) };
        }
        const ticket = await tx.armoryTicket.create({
          data: {
            userId, setId: null, code, status: 'UNUSED', source: 'TOWER', sourceRefId: attempt.id,
            claimDate: getArmoryToday(now), rewardSnapshot, expiresAt: attempt.token.expiresAt,
          },
        });
        return { success: true, reward, ticket, playTimeCredit: null, attempt: serializeAttempt(claimed, config.rewards, now) };
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
    }
  }
  throw new TowerError('TICKET_CODE_FAILED', undefined, 500);
}

// Vault reads must not seed configuration or reveal the active card layout.
export async function getTowerProgressSnapshot(userId: string, now: Date = new Date()) {
  const [setting, tokens, attempt, reviewToken] = await Promise.all([
    prisma.setting.findUnique({ where: { key: 'tower_enabled' } }),
    prisma.towerToken.findMany({ where: { userId, status: 'AVAILABLE', expiresAt: { gt: now } }, orderBy: { expiresAt: 'asc' } }),
    prisma.towerAttempt.findFirst({
      where: { userId, status: { in: ['IN_PROGRESS', 'COMPLETED'] }, runExpiresAt: { gt: now }, token: { expiresAt: { gt: now } } },
      include: { token: true }, orderBy: { startedAt: 'desc' },
    }),
    prisma.towerToken.findUnique({
      where: { sourceRefId: `GOOGLE_REVIEW:${userId}:${getArmoryToday(now)}` },
      select: { id: true },
    }),
  ]);
  const publicAttempt = attempt ? serializeAttempt(attempt, DEFAULT_TOWER_REWARDS, now) : null;
  return { enabled: setting?.value !== 'false',
    review: { claimed: Boolean(reviewToken), nextResetAt: getNextIstMidnight(now).toISOString(), serverNow: now.toISOString() },
    tokens, attempt: publicAttempt ? {
    level: publicAttempt.level, totalLevels: publicAttempt.totalLevels,
    status: publicAttempt.status, canClaim: publicAttempt.canClaim,
    securedReward: publicAttempt.securedReward, runExpiresAt: publicAttempt.runExpiresAt,
  } : null };
}
