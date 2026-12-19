import { createHmac, randomUUID } from 'node:crypto';
import type { Prisma, SignalRelayRun } from '@prisma/client';
import { z } from 'zod';
import { getIstDateKey, getNextIstMidnight } from './armory-clock';
import { fingerprint, receipt, receiptResult, requestIdSchema, requireCurrentUser, RewardError, rewardTransaction, saveReceipt } from './november';
import { prisma } from './prisma';
import { BALLOON_PUMP_ENABLED_KEY, getSignalRelaySecret, isSignalRelayEnabled, isSignalRelaySettlementEnabled } from './signal-relay-pilot';
import {
  getSignalRelayStage, getSignalRelayStageCap, SIGNAL_RELAY_MAX_VERSION, SIGNAL_RELAY_RULES,
  signalRelayClears, signalRelayCommitment, signalRelayHex,
  type SignalRelayAction, type SignalRelayRules, type SignalRelayRunView, type SignalRelayState,
} from './signal-relay-rules';

export const SIGNAL_RELAY_TICKET_SOURCE = 'SIGNAL_RELAY';
const PLAY_OPERATION = 'SIGNAL_RELAY';
const ATTEMPT_OPERATION = 'SIGNAL_RELAY_ATTEMPT';
const REVIEW_OPERATION = 'SIGNAL_RELAY_REVIEW';
const CHECK_IN_OPERATION = 'SIGNAL_RELAY_CHECK_IN';
const PROMOTION = 'BALLOON_PROMOTION';
const PROMO_GRANT = 'BALLOON_PROMO_GRANT';
const promoPrefix = (day: string) => 'balloon-promo-' + day + '-';
const TOKEN_OPERATION = 'SIGNAL_RELAY_TOKEN';
const dailyAttemptKey = (day: string) => `balloon_bonus_${day}`;
const reviewKey = (day: string) => `balloon_review_${day}`;
const checkInPrefix = (day: string) => `balloon-check-in-${day}-`;

function rewardExpiry(at: Date) {
  return getNextIstMidnight(getNextIstMidnight(at));
}

/** Configured and not paused by an admin. Open rounds still pump, collect and settle while paused. */
export async function isBalloonPumpOpen(db: Pick<Prisma.TransactionClient, 'setting'> = prisma) {
  if (!isSignalRelayEnabled()) return false;
  const row = await db.setting.findUnique({ where: { key: BALLOON_PUMP_ENABLED_KEY }, select: { value: true } });
  return row?.value !== 'false';
}

async function requireBalloonPumpOpen(tx: Prisma.TransactionClient) {
  if (!(await isBalloonPumpOpen(tx))) throw new RewardError('PAUSED', 'New Balloon Pump rounds are paused.', 403);
}

export async function grantBalloonCheckInToken(tx: Prisma.TransactionClient, userId: string, bookingId: string, checkedInAt: Date) {
  if (!(await isBalloonPumpOpen(tx))) return false;
  const key = checkInPrefix(getIstDateKey(checkedInAt)) + bookingId;
  await saveReceipt(tx, userId, CHECK_IN_OPERATION, key, { bookingId }, { expiresAt: rewardExpiry(checkedInAt).toISOString() });
  return true;
}

export async function getBalloonPromotionPreview(now = new Date()) {
  const recipientCount = await prisma.user.count({ where: { role: 'USER' } });
  return { enabled: await isBalloonPumpOpen(), recipientCount, expiresAt: rewardExpiry(now).toISOString() };
}

export async function grantPromotionalBalloonTokens(requestId: string, adminId: string, now = new Date()) {
  return rewardTransaction(async tx => {
    await requireCurrentUser(adminId, tx, true);
    const previous = await receipt<{ recipientCount: number; expiresAt: string }>(tx, adminId, PROMOTION, requestId, {});
    if (previous) return { ...previous, created: false };
    await requireBalloonPumpOpen(tx);
    const users = await tx.user.findMany({ where: { role: 'USER' }, select: { id: true } });
    if (!users.length) throw new RewardError('NO_RECIPIENTS', 'No eligible players.', 409);
    const expiresAt = rewardExpiry(now).toISOString();
    const ref = fingerprint([adminId, requestId]);
    const grant = {
      operation: PROMO_GRANT, requestId: promoPrefix(getIstDateKey(now)) + ref,
      fingerprint: ref, response: JSON.stringify({ expiresAt, adminId }), createdAt: now,
    };
    const { count: recipientCount } = await tx.rewardReceipt.createMany({
      data: users.map(({ id }) => ({ ...grant, actorId: id })),
    });
    const result = { recipientCount, expiresAt };
    await saveReceipt(tx, adminId, PROMOTION, requestId, {}, result);
    return { ...result, created: true };
  });
}

const actionFields = {
  requestId: requestIdSchema,
  runId: z.string().regex(signalRelayHex),
  version: z.number().int().min(1).max(SIGNAL_RELAY_MAX_VERSION),
};
const legacyFeedbackSchema = z.object({
  action: z.literal('feedback'), requestId: requestIdSchema, day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rating: z.number().int().min(1).max(5), comment: z.string().trim().max(300).optional(),
}).strict();

export const signalRelayActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), requestId: requestIdSchema, commitment: z.string().regex(signalRelayHex), clientSeed: z.string().regex(signalRelayHex) }).strict(),
  legacyFeedbackSchema,
  z.object({ ...actionFields, action: z.literal('relay') }).strict(),
  z.object({ ...actionFields, action: z.literal('collect') }).strict(),
]);

function requireSignalRelaySecret() {
  const secret = getSignalRelaySecret();
  if (!secret) throw new RewardError('PILOT_UNAVAILABLE', 'Balloon Pump is unavailable.', 404);
  return secret;
}

function termsForRound(userId: string, now: Date, secret: string, previous: SignalRelayRun | null) {
  const day = getIstDateKey(now);
  const rules = SIGNAL_RELAY_RULES;
  const roundKey = previous?.day === day ? [userId, day, previous.id] : [userId, day];
  const derive = (domain: string) => createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(JSON.stringify([domain, rules.version, ...roundKey])).digest('hex');
  return {
    day, rules, runId: derive('signal-relay/run'), serverSeed: derive('signal-relay/server-seed'),
    expiresAt: rewardExpiry(now).toISOString(), settlesAt: getNextIstMidnight(now).toISOString(),
  };
}

type RelayDb = Pick<Prisma.TransactionClient, 'signalRelayRun'>;
const ticketFields = { id: true, expiresAt: true, status: true, rewardSnapshot: true } as const;
type Round = SignalRelayRun & { createdTicket?: Prisma.ArmoryTicketGetPayload<{ select: typeof ticketFields }> };
type Eligibility = Awaited<ReturnType<typeof readTokens>>;
type ActionResult = { run: Round | null; eligibility?: Eligibility; verifiedOpen?: true };

async function readTokens(db: Pick<Prisma.TransactionClient, 'rewardReceipt'>, userId: string, now: Date, action?: SignalRelayAction) {
  const day = getIstDateKey(now);
  const previousDay = getIstDateKey(new Date(now.getTime() - 86_400_000));
  const grantKeys = [reviewKey(previousDay), reviewKey(day)];
  const attemptsToday = [dailyAttemptKey(day), `balloon_daily_${day}`];
  const rows = await db.rewardReceipt.findMany({
    where: { actorId: userId, OR: [
      { operation: { in: [REVIEW_OPERATION, TOKEN_OPERATION] }, requestId: { in: grantKeys } },
      ...[previousDay, day].map(date => ({
        operation: { in: [CHECK_IN_OPERATION, TOKEN_OPERATION] }, requestId: { startsWith: checkInPrefix(date) },
      })),
      ...[previousDay, day].map(date => ({
        operation: { in: [PROMO_GRANT, TOKEN_OPERATION] }, requestId: { startsWith: promoPrefix(date) },
      })),
      // The action receipt and token ledger share the same actor and transaction snapshot.
      ...(action ? [{ operation: PLAY_OPERATION, requestId: requestIdSchema.parse(action.requestId) }] : []),
      { operation: ATTEMPT_OPERATION, requestId: { in: attemptsToday } },
    ] },
    select: { operation: true, requestId: true, response: true, createdAt: true, fingerprint: !!action },
  });
  const replay = action ? receiptResult<{ runId: string | null }>(rows.find(row => row.operation === PLAY_OPERATION), action) : null;
  const hasDailyAttempt = rows.some(row => row.operation === ATTEMPT_OPERATION && row.requestId === dailyAttemptKey(day));
  const used = new Set(rows.filter(row => row.operation === TOKEN_OPERATION).map(row => row.requestId));
  const tokens = rows.filter(row => (row.operation === REVIEW_OPERATION || row.operation === CHECK_IN_OPERATION || row.operation === PROMO_GRANT) && !used.has(row.requestId))
    .map(row => ({ key: row.requestId, earnedAt: row.createdAt.getTime(), expiresAt: (JSON.parse(row.response) as { expiresAt: string }).expiresAt }))
    .filter(token => Date.parse(token.expiresAt) > now.getTime())
    .sort((left, right) => left.expiresAt.localeCompare(right.expiresAt) || left.earnedAt - right.earnedAt || left.key.localeCompare(right.key));
  const claimed = rows.some(row => row.operation === ATTEMPT_OPERATION && attemptsToday.includes(row.requestId) && !(JSON.parse(row.response) as { tokenGrant?: string }).tokenGrant
    || row.operation === REVIEW_OPERATION && row.requestId === reviewKey(day));
  return { tokens, replay, hasDailyAttempt,
    startedToday: rows.some(row => row.operation === ATTEMPT_OPERATION && attemptsToday.includes(row.requestId) || row.operation === TOKEN_OPERATION && (JSON.parse(row.response) as {day?: string}).day === day),
    review: { claimed, date: day, nextResetAt: getNextIstMidnight(now).toISOString(), serverNow: now.toISOString() } };
}

export async function getBalloonTokenBalance(userId: string, now: Date) {
  if (!isSignalRelayEnabled()) return undefined;
  const { tokens, startedToday } = await readTokens(prisma, userId, now);
  return { count: tokens.length, nextExpiry: tokens[0]?.expiresAt ?? null, startedToday };
}

function latestRun(db: RelayDb, userId: string) {
  return db.signalRelayRun.findFirst({ where: { userId }, orderBy: [{ day: 'desc' }, { startedAt: 'desc' }] });
}

async function ownedRun(db: RelayDb, userId: string, id: string) {
  const run = await db.signalRelayRun.findFirst({ where: { id, userId } });
  if (!run) throw new RewardError('RUN_NOT_FOUND', 'Balloon Pump round not found.', 404);
  return run;
}

function runRules(run: SignalRelayRun): SignalRelayRules {
  return JSON.parse(run.rulesSnapshot) as SignalRelayRules;
}

function heldMinutes(rules: SignalRelayRules, stage: number) {
  const completed = getSignalRelayStage(rules, stage);
  if (!completed) throw new Error('Invalid saved Balloon Pump stage');
  return completed.returnMinutes;
}

function runView(run: SignalRelayRun, rules: SignalRelayRules, ticket: SignalRelayRunView['ticket']): SignalRelayRunView {
  const status = run.status as SignalRelayRunView['status'];
  const returnMinutes = status === 'LOST' ? 0 : heldMinutes(rules, run.stage);
  const expiresAt = run.expiresAt.toISOString();
  const settlesAt = run.settlesAt.toISOString();
  return {
    id: run.id, day: run.day, status, stage: run.stage, stageCap: getSignalRelayStageCap(rules), version: run.version,
    commitment: run.commitment, expiresAt, settlesAt, returnMinutes, settledAt: run.settledAt?.toISOString() ?? null,
    ticket,
    proof: status === 'ACTIVE' ? null : {
      version: rules.version, runId: run.id, day: run.day, commitment: run.commitment, serverSeed: run.serverSeed,
      clientSeed: run.clientSeed, rules, stage: run.stage, status, returnMinutes, expiresAt, settlesAt,
    },
  };
}

async function stateFor(db: Pick<Prisma.TransactionClient, 'rewardReceipt' | 'armoryTicket' | 'setting'>, userId: string, secret: string, now: Date, { run, eligibility: knownEligibility, verifiedOpen }: ActionResult, includeTickets = false): Promise<SignalRelayState> {
  const activeRun = run?.status === 'ACTIVE' ? run : null;
  const savedRules = run ? runRules(run) : null;
  const displayRules = activeRun && savedRules ? savedRules : SIGNAL_RELAY_RULES;
  const day = getIstDateKey(now);
  const commitmentForNextRound = async () => {
    const pendingRound = termsForRound(userId, now, secret, run);
    return signalRelayCommitment(pendingRound, pendingRound.serverSeed);
  };
  const [eligibility, commitment, savedTicket, rewardTickets, open] = await Promise.all([
    knownEligibility ?? readTokens(db, userId, now),
    activeRun?.commitment ?? commitmentForNextRound(),
    run?.status === 'KEPT' ? run.createdTicket ?? db.armoryTicket.findUnique({
      where: { source_sourceRefId: { source: SIGNAL_RELAY_TICKET_SOURCE, sourceRefId: run.id } },
      select: ticketFields,
    }) : null,
    includeTickets ? db.armoryTicket.findMany({
      where: { userId, source: SIGNAL_RELAY_TICKET_SOURCE, status: 'UNUSED', expiresAt: { gt: now } },
      select: ticketFields,
      orderBy: [{ claimedAt: 'desc' }, { id: 'asc' }],
    }) : null,
    verifiedOpen ?? isBalloonPumpOpen(db),
  ]);
  const attempt = eligibility.tokens.length ? 'available' : 'used';
  const ticket = savedTicket ? { id: savedTicket.id, expiresAt: savedTicket.expiresAt.toISOString(), status: savedTicket.status,
    minutes: Number((JSON.parse(savedTicket.rewardSnapshot) as { gamingMinutes?: number }).gamingMinutes ?? (run && heldMinutes(runRules(run), run.stage))) } : null;
  const nextStage = getSignalRelayStage(displayRules, activeRun ? activeRun.stage + 1 : 1);
  return {
    serverNow: now.toISOString(), day, nextResetAt: getNextIstMidnight(now).toISOString(), paused: !open,
    tokenCount: eligibility.tokens.length, nextTokenExpiresAt: eligibility.tokens[0]?.expiresAt ?? null, review: eligibility.review,
    dailyAttempt: attempt, feedbackAttempt: attempt === 'used' ? 'used' : 'unlocked',
    entryMinutes: displayRules.entryMinutes, nextStage,
    autoCollectOnNextPump: !!activeRun && !!nextStage && nextStage.stage === getSignalRelayStageCap(displayRules),
    commitment, run: run && savedRules ? runView(run, savedRules, ticket) : null,
    ...(rewardTickets && { rewardTickets: rewardTickets.map(saved => ({
      id: saved.id, minutes: Number((JSON.parse(saved.rewardSnapshot) as { gamingMinutes?: number }).gamingMinutes ?? 0),
      expiresAt: saved.expiresAt.toISOString(), status: saved.status,
    })) }),
  };
}

async function updateRun(tx: Prisma.TransactionClient, run: SignalRelayRun, stage: number, status: SignalRelayRunView['status'], at: Date) {
  const data = { stage, status, version: run.version + 1, settledAt: status === 'ACTIVE' ? null : at };
  const updated = await tx.signalRelayRun.updateMany({ where: { id: run.id, version: run.version, status: 'ACTIVE' }, data });
  if (updated.count !== 1) throw new RewardError('STALE_RUN', 'The round changed. Refresh to check your result.', 409);
  if (status === 'KEPT') {
    const minutes = heldMinutes(runRules(run), stage);
    const createdTicket = await tx.armoryTicket.create({ select: ticketFields, data: {
      userId: run.userId, source: SIGNAL_RELAY_TICKET_SOURCE, sourceRefId: run.id,
      code: `PUMP-${randomUUID().replaceAll('-', '').toUpperCase()}`, claimDate: getIstDateKey(at), claimedAt: at,
      expiresAt: run.expiresAt, rewardSnapshot: JSON.stringify({ source: 'Balloon Pump', rewardType: 'GAMING_MINUTES', gamingMinutes: minutes,
        description: `${minutes} Minutes Gaming`, rulesVersion: runRules(run).version }),
    } });
    return { ...run, ...data, createdTicket };
  }
  return { ...run, ...data };
}

function expireRun(tx: Prisma.TransactionClient, run: SignalRelayRun, now: Date) {
  return run.status === 'ACTIVE' && run.settlesAt <= now
    ? updateRun(tx, run, run.stage, 'KEPT', run.settlesAt) : run;
}

export async function settleExpiredSignalRelay(userId: string, now: Date, tx?: Prisma.TransactionClient): Promise<void> {
  if (!isSignalRelaySettlementEnabled()) return;
  const run = await (tx ?? prisma).signalRelayRun.findFirst({
    where: { userId, status: 'ACTIVE', settlesAt: { lte: now } },
    orderBy: [{ day: 'desc' }, { startedAt: 'desc' }],
  });
  if (!run) return;
  if (tx) await expireRun(tx, run, now);
  else await rewardTransaction(async db => expireRun(db, await ownedRun(db, userId, run.id), now));
}

export async function getSignalRelayState(userId: string, now = new Date()) {
  const secret = requireSignalRelaySecret();
  let run = await latestRun(prisma, userId);
  if (run?.status === 'ACTIVE' && run.settlesAt <= now) {
    run = await rewardTransaction(async tx => {
      const current = await latestRun(tx, userId);
      return current ? expireRun(tx, current, now) : null;
    });
  }
  return stateFor(prisma, userId, secret, now, { run }, true);
}

async function startRun(tx: Prisma.TransactionClient, userId: string, secret: string, now: Date, eligibility: Eligibility, action: Extract<SignalRelayAction, { action: 'start' }>): Promise<ActionResult> {
  await requireBalloonPumpOpen(tx);
  const day = getIstDateKey(now);
  const previous = await latestRun(tx, userId);
  if (previous?.status === 'ACTIVE' && previous.settlesAt > now) {
    throw new RewardError('ROUND_ACTIVE', 'Finish your current round before starting another.', 409);
  }
  const token = eligibility.tokens[0];
  if (!token) throw new RewardError('NO_TOKEN', 'You need a Balloon Token to play.', 409);

  // Each displayed commitment authorizes at most one start, even if that round immediately pops.
  const terms = termsForRound(userId, now, secret, previous);
  const { commitment, clientSeed } = action;
  if (commitment !== await signalRelayCommitment(terms, terms.serverSeed)) {
    throw new RewardError('STALE_COMMITMENT', 'The next round changed. Refresh before playing.', 409);
  }
  if (previous) await expireRun(tx, previous, now);

  const firstStage = getSignalRelayStage(terms.rules, 1);
  if (!firstStage) throw new Error('Balloon Pump is missing its first stage');
  const held = await signalRelayClears(terms.serverSeed, clientSeed, terms.runId, terms.rules, firstStage);
  // Keep same-day ordering stable when two sequential starts share a millisecond.
  const startedAt = previous?.day === day && previous.startedAt >= now ? new Date(previous.startedAt.getTime() + 1) : now;
  await saveReceipt(tx, userId, TOKEN_OPERATION, token.key, { grant: token.key }, { runId: terms.runId, day });
  if (!eligibility.hasDailyAttempt) {
    await saveReceipt(tx, userId, ATTEMPT_OPERATION, dailyAttemptKey(day), { day }, { runId: terms.runId, tokenGrant: token.key });
  }
  const run = await tx.signalRelayRun.create({ data: {
    id: terms.runId, userId, day, status: held ? 'ACTIVE' : 'LOST', version: 1, stage: held ? 1 : 0,
    commitment, serverSeed: terms.serverSeed, clientSeed, rulesSnapshot: JSON.stringify(terms.rules),
    expiresAt: new Date(terms.expiresAt), settlesAt: new Date(terms.settlesAt), startedAt, settledAt: held ? null : now,
  } });
  // A start spends only the earliest-expiring token. A failed write rolls back the whole action.
  return { run, verifiedOpen: true, eligibility: { ...eligibility, tokens: eligibility.tokens.slice(1) } };
}

export async function grantSignalRelayReviewToken(userId: string, date: string, clock = () => new Date()) {
  const secret = requireSignalRelaySecret();
  return rewardTransaction(async tx => {
    await requireCurrentUser(userId, tx);
    const now = clock();
    const eligibility = await readTokens(tx, userId, now);
    if (date !== eligibility.review.date) throw new RewardError('STALE_DATE', 'A new day started. Refresh before claiming your token.', 409);
    if (!eligibility.review.claimed) {
      // A retry of an earlier claim still returns the state; only a new grant needs the game open.
      await requireBalloonPumpOpen(tx);
      await saveReceipt(tx, userId, REVIEW_OPERATION, reviewKey(date), { date }, { expiresAt: rewardExpiry(now).toISOString() });
    }
    const previous = await latestRun(tx, userId);
    return stateFor(tx, userId, secret, now, {
      run: previous ? await expireRun(tx, previous, now) : null,
      // A retry keeps its token snapshot. A new grant verified availability but changed the balance.
      ...(eligibility.review.claimed ? { eligibility } : { verifiedOpen: true }),
    });
  });
}

async function actOnRun(tx: Prisma.TransactionClient, userId: string, now: Date, action: Extract<SignalRelayAction, { action: 'relay' | 'collect' }>) {
  const run = await ownedRun(tx, userId, action.runId);
  if (run.status === 'ACTIVE' && run.settlesAt <= now) return expireRun(tx, run, now);
  if (run.version !== action.version || run.status !== 'ACTIVE') {
    throw new RewardError('STALE_RUN', 'The round changed. Refresh to check your result.', 409);
  }
  if (action.action === 'collect') return updateRun(tx, run, run.stage, 'KEPT', now);

  const rules = runRules(run);
  const stage = getSignalRelayStage(rules, run.stage + 1);
  if (!stage) throw new RewardError('PUMP_LIMIT', 'Collect the minutes in this round.', 409);
  const cleared = await signalRelayClears(run.serverSeed, run.clientSeed, run.id, rules, stage);
  const status = cleared ? stage.stage === getSignalRelayStageCap(rules) ? 'KEPT' : 'ACTIVE' : 'LOST';
  return updateRun(tx, run, cleared ? stage.stage : run.stage, status, now);
}

export async function playSignalRelay(userId: string, action: SignalRelayAction | z.infer<typeof legacyFeedbackSchema>, clock = () => new Date()) {
  // Older tabs may still retry a pending feedback form. Return current play state without recording feedback.
  if (action.action === 'feedback') return getSignalRelayState(userId, clock());
  const secret = requireSignalRelaySecret();
  return rewardTransaction(async tx => {
    await requireCurrentUser(userId, tx);
    const now = clock();
    const eligibility = await readTokens(tx, userId, now, action);
    const { replay } = eligibility;
    if (replay) {
      const current = await latestRun(tx, userId) ?? (replay.runId ? await ownedRun(tx, userId, replay.runId) : null);
      return stateFor(tx, userId, secret, now, { eligibility, run: current ? await expireRun(tx, current, now) : null });
    }
    const result = action.action === 'start'
      ? await startRun(tx, userId, secret, now, eligibility, action)
      : { eligibility, run: await actOnRun(tx, userId, now, action) };
    await saveReceipt(tx, userId, PLAY_OPERATION, action.requestId, action, { runId: result.run?.id ?? null });
    return stateFor(tx, userId, secret, now, result);
  });
}
