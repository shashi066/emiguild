export type RewardTicketKind = 'discount' | 'gaming' | 'racing' | 'pass' | 'reward';

export type RewardTicketDisplay = {
  id: string;
  kind: RewardTicketKind;
  label: string;
  value: string;
  description: string;
  origin: string;
  expiry: string;
};

type ArtifactTicket = {
  id: string;
  rewardSnapshot: string;
  source?: string;
  expiresAt?: Date | string;
  set?: { name?: string | null } | null;
};

type NormalizedRewardTicket = {
  id: string;
  reward: {
    name: string;
    type: 'DISCOUNT' | 'GAMING_TIME' | 'RACING_TIME' | 'PASS';
    value?: number;
    passType?: string;
  };
  expiresAt: string;
};

function parseSnapshot(snapshot: string) {
  try {
    return JSON.parse(snapshot) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** Tickets end at an exclusive IST midnight. Return the last valid moment, so a ticket that
 * ends at 21 Dec 12:00 am reads as valid through 20 Dec 11:59 pm. */
export function getRewardTicketLastValidAt(expiresAt: string | Date) {
  const end = new Date(expiresAt).getTime();
  return new Date((end + IST_OFFSET_MS) % DAY_MS === 0 ? end - 1 : end);
}

export function formatRewardTicketDeadline(expiresAt: string | Date) {
  return formatRewardTicketExpiry(getRewardTicketLastValidAt(expiresAt).toISOString());
}

export function formatRewardTicketExpiry(value: string) {
  return new Date(value).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getArtifactRewardTicketDisplay(ticket: ArtifactTicket): RewardTicketDisplay {
  const reward = parseSnapshot(ticket.rewardSnapshot);
  const type = String(reward.rewardType ?? '');
  const base = {
    id: ticket.id,
    description: typeof reward.description === 'string' ? reward.description : 'Artifact reward ticket',
    origin: ticket.source === 'SIGNAL_RELAY' ? 'Balloon Pump' : ticket.set?.name ?? (typeof reward.setName === 'string' ? reward.setName : 'Artifact Set'),
    expiry: ticket.source === 'SIGNAL_RELAY' && ticket.expiresAt
      ? `Valid until ${formatRewardTicketDeadline(ticket.expiresAt)}` : 'Expires end of today',
  };

  if (type === 'PERCENT_DISCOUNT') return { ...base, kind: 'discount', label: 'Booking Discount', value: `${numberValue(reward.discountPercentage)}%` };
  if (type === 'FIXED_DISCOUNT') return { ...base, kind: 'discount', label: 'Booking Discount', value: `\u20B9${numberValue(reward.discountAmount)}` };
  if (type === 'GAMING_MINUTES') return { ...base, kind: 'gaming', label: 'Gaming Time', value: `${numberValue(reward.gamingMinutes)} min` };
  if (type === 'RACING_MINUTES') return { ...base, kind: 'racing', label: 'Racing Time', value: `${numberValue(reward.racingMinutes)} min` };
  if (type === 'SQUAD_NIGHT') return { ...base, kind: 'gaming', label: 'Squad Night', value: '1 hr' };
  if (type === 'BRONZE_PASS') return { ...base, kind: 'pass', label: 'Bronze Pass', value: '10 hr' };
  return { ...base, kind: 'reward', label: 'Artifact Reward', value: 'Reward' };
}

function getNormalizedRewardTicketDisplay(ticket: NormalizedRewardTicket, origin: string): RewardTicketDisplay {
  const reward = ticket.reward;
  const base = {
    id: ticket.id,
    description: reward.name,
    origin,
    expiry: `Valid until ${formatRewardTicketDeadline(ticket.expiresAt)} IST`,
  };

  if (reward.type === 'DISCOUNT') return { ...base, kind: 'discount', label: 'Booking Discount', value: `${reward.value ?? 0}%` };
  if (reward.type === 'GAMING_TIME') return { ...base, kind: 'gaming', label: 'Gaming Time', value: `${reward.value ?? 0} min` };
  if (reward.type === 'RACING_TIME') return { ...base, kind: 'racing', label: 'Racing Time', value: `${reward.value ?? 0} min` };
  const passName = reward.passType
    ? `${reward.passType[0]}${reward.passType.slice(1).toLowerCase()} Pass`
    : 'Pass';
  const passValue = reward.value
    ? reward.value % 60 === 0 ? `${reward.value / 60} hr` : `${reward.value} min`
    : reward.name;
  return { ...base, kind: 'pass', label: passName, value: passValue };
}

export function getTowerRewardTicketDisplay(ticket: NormalizedRewardTicket): RewardTicketDisplay {
  return getNormalizedRewardTicketDisplay(ticket, 'Tower of Rewards');
}

export function getBalloonRewardTicketDisplay(ticket: { id: string; minutes: number; expiresAt: string }): RewardTicketDisplay {
  return getNormalizedRewardTicketDisplay({
    id: ticket.id,
    expiresAt: ticket.expiresAt,
    reward: { name: `${ticket.minutes} minutes gaming`, type: 'GAMING_TIME', value: ticket.minutes },
  }, 'Balloon Pump');
}

export function getGuess36RewardTicketDisplay(ticket: NormalizedRewardTicket): RewardTicketDisplay {
  return getNormalizedRewardTicketDisplay(ticket, 'Guess 36');
}

// Expedition uses the existing ticket card; only its display labels differ.
export function getExpeditionRewardTicketDisplay(ticket: NormalizedRewardTicket): RewardTicketDisplay {
  const display = getGuess36RewardTicketDisplay(ticket);
  const bronze = ticket.reward.type === 'PASS' && /^Bronze Pass(?: \(10 Hours\))?$/.test(ticket.reward.name);
  return {
    ...display,
    ...(bronze ? { label: 'Bronze Pass', value: '10 hours' } : {}),
    expiry: `Redeem by ${formatRewardTicketDeadline(ticket.expiresAt)} IST`,
  };
}
