export type SignalRelayStage = {
  stage: number;
  clearNumerator: number;
  clearDenominator: number;
  returnMinutes: number;
};

export type SignalRelayLegacyRules = {
  version: 1 | 2 | 3;
  entryMinutes: 0 | 5;
  stages: readonly SignalRelayStage[];
};

export type SignalRelayOpenRules = {
  entryMinutes: 0;
  clearNumerator: 2;
  clearDenominator: 3;
} & (
  | { version: 4; minimumEntryMinutes: 10; minutesPerPump: 1; guaranteedFirstPump: true }
  | { version: 5; minimumEntryMinutes: 0; minutesPerPump: 1; guaranteedFirstPump: true; privateFeedbackRequired: true }
  | { version: 6; minimumEntryMinutes: 0; minutesPerPump: 2; guaranteedFirstPump: false; privateFeedbackRequired: true }
  | { version: 7; minimumEntryMinutes: 0; payout: 'INCREASING'; guaranteedFirstPump: false; privateFeedbackRequired: true }
  | { version: 8; minimumEntryMinutes: 0; payout: 'INCREASING'; guaranteedFirstPump: false }
  | { version: 9; minimumEntryMinutes: 0; payout: 'INCREASING'; guaranteedFirstPump: false; reviewTokenRequired: true }
);

export type SignalRelayRules = SignalRelayLegacyRules | SignalRelayOpenRules;

export const SIGNAL_RELAY_RULES_V1: SignalRelayLegacyRules = {
  version: 1,
  entryMinutes: 5,
  stages: [
    { stage: 1, clearNumerator: 4, clearDenominator: 5, returnMinutes: 6 },
    { stage: 2, clearNumerator: 3, clearDenominator: 4, returnMinutes: 8 },
    { stage: 3, clearNumerator: 4, clearDenominator: 5, returnMinutes: 10 },
    { stage: 4, clearNumerator: 2, clearDenominator: 3, returnMinutes: 15 },
  ],
};

export const SIGNAL_RELAY_RULES_V2: SignalRelayLegacyRules = {
  version: 2,
  entryMinutes: 5,
  stages: Array.from({ length: 10 }, (_, index) => ({
    stage: index + 1,
    // After the first pump, continuing has the same expected return as collecting.
    clearNumerator: index === 0 ? 4 : 5 + index,
    clearDenominator: index === 0 ? 5 : 6 + index,
    returnMinutes: 6 + index,
  })),
};

export const SIGNAL_RELAY_RULES_V3: SignalRelayLegacyRules = {
  version: 3,
  entryMinutes: 0,
  stages: Array.from({ length: 10 }, (_, index) => ({
    stage: index + 1,
    clearNumerator: index === 0 ? 1 : 2,
    clearDenominator: index === 0 ? 1 : 3,
    returnMinutes: index + 1,
  })),
};

export const SIGNAL_RELAY_RULES_V4: SignalRelayOpenRules = {
  version: 4,
  entryMinutes: 0,
  minimumEntryMinutes: 10,
  minutesPerPump: 1,
  guaranteedFirstPump: true,
  clearNumerator: 2,
  clearDenominator: 3,
};

export const SIGNAL_RELAY_RULES_V5: SignalRelayOpenRules = {
  ...SIGNAL_RELAY_RULES_V4,
  version: 5,
  minimumEntryMinutes: 0,
  privateFeedbackRequired: true,
};

export const SIGNAL_RELAY_RULES_V6: SignalRelayOpenRules = {
  ...SIGNAL_RELAY_RULES_V5,
  version: 6,
  minutesPerPump: 2,
  guaranteedFirstPump: false,
};

export const SIGNAL_RELAY_RULES_V7: SignalRelayOpenRules = {
  version: 7,
  entryMinutes: 0,
  minimumEntryMinutes: 0,
  payout: 'INCREASING',
  guaranteedFirstPump: false,
  clearNumerator: 2,
  clearDenominator: 3,
  privateFeedbackRequired: true,
};

export const SIGNAL_RELAY_RULES_V8: SignalRelayOpenRules = {
  version: 8,
  entryMinutes: 0,
  minimumEntryMinutes: 0,
  payout: 'INCREASING',
  guaranteedFirstPump: false,
  clearNumerator: 2,
  clearDenominator: 3,
};

export const SIGNAL_RELAY_RULES: SignalRelayOpenRules = {
  ...SIGNAL_RELAY_RULES_V8,
  version: 9,
  reviewTokenRequired: true,
};

const rulesByVersion: Record<SignalRelayRules['version'], SignalRelayRules> = {
  1: SIGNAL_RELAY_RULES_V1,
  2: SIGNAL_RELAY_RULES_V2,
  3: SIGNAL_RELAY_RULES_V3,
  4: SIGNAL_RELAY_RULES_V4,
  5: SIGNAL_RELAY_RULES_V5,
  6: SIGNAL_RELAY_RULES_V6,
  7: SIGNAL_RELAY_RULES_V7,
  8: SIGNAL_RELAY_RULES_V8,
  9: SIGNAL_RELAY_RULES,
};

// Reserve the last version number for settling a round.
export const SIGNAL_RELAY_MAX_VERSION = 2_147_483_647;
const MAX_INCREASING_STAGE = Math.floor((Math.sqrt(1 + 8 * SIGNAL_RELAY_MAX_VERSION) - 1) / 2);

export function getSignalRelayStage(rules: SignalRelayRules, stage: number): SignalRelayStage | null {
  if (!Number.isInteger(stage) || stage < 1 || stage >= SIGNAL_RELAY_MAX_VERSION) return null;
  if ('stages' in rules) return rules.stages[stage - 1] ?? null;
  const guaranteed = stage === 1 && rules.guaranteedFirstPump;
  if ('payout' in rules && stage > MAX_INCREASING_STAGE) return null;
  const returnMinutes = 'payout' in rules ? stage * (stage + 1) / 2 : stage * rules.minutesPerPump;
  // Reward minutes and run versions both use signed 32-bit database integers.
  if (returnMinutes > SIGNAL_RELAY_MAX_VERSION) return null;
  return {
    stage,
    clearNumerator: guaranteed ? 1 : rules.clearNumerator,
    clearDenominator: guaranteed ? 1 : rules.clearDenominator,
    returnMinutes,
  };
}

export function getSignalRelayStageCap(rules: SignalRelayRules): number | null {
  return 'stages' in rules ? rules.stages.length : null;
}

export type SignalRelayAction =
  | { action: 'start'; requestId: string; commitment: string; clientSeed: string }
  | { action: 'relay' | 'collect'; requestId: string; runId: string; version: number };

type SignalRelayTerms = { runId: string; day: string; expiresAt: string; settlesAt: string; rules: SignalRelayRules };

export type SignalRelayProof = SignalRelayTerms & {
  version: SignalRelayRules['version'];
  commitment: string;
  serverSeed: string;
  clientSeed: string;
  stage: number;
  status: 'LOST' | 'KEPT';
  returnMinutes: number;
};

export type SignalRelayTicket = { id: string; minutes: number; expiresAt: string; status: string };

export type SignalRelayRunView = {
  id: string;
  day: string;
  status: 'ACTIVE' | 'LOST' | 'KEPT';
  stage: number;
  stageCap: number | null;
  version: number;
  commitment: string;
  expiresAt: string;
  settlesAt: string;
  returnMinutes: number;
  settledAt: string | null;
  ticket: SignalRelayTicket | null;
  proof: SignalRelayProof | null;
};

export type SignalRelayState = {
  serverNow: string;
  /** New rounds and token claims are paused by an admin; an open round can still finish. */
  paused?: boolean;
  day: string;
  nextResetAt: string;
  tokenCount: number;
  nextTokenExpiresAt: string | null;
  review: { claimed: boolean; date: string; nextResetAt: string; serverNow: string };
  dailyAttempt: 'available' | 'used';
  /** @deprecated Prefer dailyAttempt. Older tabs can still open a round. */
  feedbackAttempt: 'unlocked' | 'used';
  entryMinutes: number;
  nextStage: SignalRelayStage | null;
  autoCollectOnNextPump: boolean;
  commitment: string;
  run: SignalRelayRunView | null;
  rewardTickets?: SignalRelayTicket[];
};

export const signalRelayHex = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();

function hex(data: ArrayBuffer) {
  return Array.from(new Uint8Array(data), byte => byte.toString(16).padStart(2, '0')).join('');
}

function canonicalRules(rules: SignalRelayRules) {
  if ('stages' in rules) {
    return [rules.version, rules.entryMinutes, rules.stages.map(stage => [stage.stage, stage.clearNumerator, stage.clearDenominator, stage.returnMinutes])];
  }
  const payout = 'payout' in rules ? rules.payout : rules.minutesPerPump;
  const openRules = [rules.version, rules.entryMinutes, rules.minimumEntryMinutes, payout,
    rules.guaranteedFirstPump, rules.clearNumerator, rules.clearDenominator];
  if ('reviewTokenRequired' in rules) return [...openRules, 'REVIEW_TOKEN'];
  return 'privateFeedbackRequired' in rules ? [...openRules, rules.privateFeedbackRequired] : openRules;
}

export async function signalRelayCommitment(terms: SignalRelayTerms, serverSeed: string) {
  const input = JSON.stringify([
    'signal-relay/commitment', terms.runId, terms.day, terms.expiresAt, terms.settlesAt, canonicalRules(terms.rules), serverSeed,
  ]);
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(input)));
}

export async function signalRelayClears(serverSeed: string, clientSeed: string, runId: string, rules: SignalRelayRules, stage: SignalRelayStage) {
  if (stage.clearNumerator === stage.clearDenominator) return true;
  const seed = Uint8Array.from(serverSeed.match(/../g) ?? [], byte => Number.parseInt(byte, 16));
  const key = await crypto.subtle.importKey('raw', seed, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  // Drop the uneven tail of the byte range so each residue is equally likely.
  const limit = 256 - 256 % stage.clearDenominator;
  for (let block = 0; ; block++) {
    const message = JSON.stringify(['signal-relay/draw', rules.version, runId, clientSeed, stage.stage, block]);
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
    for (const byte of bytes) {
      if (byte < limit) return byte % stage.clearDenominator < stage.clearNumerator;
    }
  }
}

export async function verifySignalRelayProof(proof: SignalRelayProof): Promise<boolean> {
  try {
    const { rules, stage, status, returnMinutes } = proof;
    if (!signalRelayHex.test(proof.serverSeed) || !signalRelayHex.test(proof.clientSeed) || !signalRelayHex.test(proof.runId)) return false;
    const expected = rulesByVersion[proof.version];
    if (!expected || JSON.stringify(canonicalRules(rules)) !== JSON.stringify(canonicalRules(expected))) return false;
    if (await signalRelayCommitment(proof, proof.serverSeed) !== proof.commitment) return false;
    if (!Number.isInteger(stage) || stage < 0 || (stage > 0 && !getSignalRelayStage(rules, stage))) return false;
    for (let pump = 1; pump <= stage; pump += 1) {
      const cleared = getSignalRelayStage(rules, pump);
      if (!cleared || !await signalRelayClears(proof.serverSeed, proof.clientSeed, proof.runId, rules, cleared)) return false;
    }
    if (status === 'KEPT') return stage > 0 && returnMinutes === getSignalRelayStage(rules, stage)?.returnMinutes;
    const failed = getSignalRelayStage(rules, stage + 1);
    return status === 'LOST' && returnMinutes === 0 && !!failed
      && !await signalRelayClears(proof.serverSeed, proof.clientSeed, proof.runId, rules, failed);
  } catch {
    return false;
  }
}
