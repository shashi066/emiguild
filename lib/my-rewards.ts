import type { Prisma } from '@prisma/client';
import { settleExpiredMineRuns } from './guess-36-mines';
import { serializeGuess36RewardTicket } from './guess-36';
import { prisma } from './prisma';
import { getArtifactRewardTicketDisplay } from './reward-ticket';
import { settleExpiredSignalRelay } from './signal-relay';
import { serializeTowerRewardTicket } from './tower';
import type { MyRewardTicket, MyRewardsResponse } from './my-rewards-types';

const pageSize = 20;
const fields = {
  id: true, source: true, rewardSnapshot: true, status: true,
  claimedAt: true, expiresAt: true, redeemedAt: true,
} as const;
type Ticket = Prisma.ArmoryTicketGetPayload<{ select: typeof fields }>;
type Cursor = { claimedAt: Date; id: string };

export function parseRewardsCursor(value: string): Cursor | null {
  const match = /^(\d{1,15}):([\w-]{1,128})$/.exec(value);
  return match ? { claimedAt: new Date(Number(match[1])), id: match[2] } : null;
}

function displayTicket(ticket: Ticket, now: Date): MyRewardTicket {
  const source = ticket.source === 'TOWER' ? 'Tower' : ticket.source === 'GUESS_36' ? 'Guess 36'
    : ticket.source === 'SIGNAL_RELAY' ? 'Balloon Pump' : 'Artifacts';
  const status = ticket.status === 'REDEEMED' ? 'REDEEMED'
    : ticket.status === 'UNUSED' && ticket.expiresAt > now ? 'UNUSED' : 'EXPIRED';
  let title = source + ' reward';
  try {
    title = source === 'Tower' ? serializeTowerRewardTicket(ticket).reward.name
      : source === 'Guess 36' ? serializeGuess36RewardTicket(ticket).reward.name
      : getArtifactRewardTicketDisplay(ticket).description;
  } catch {
    // A malformed legacy snapshot must not hide all the player's other tickets.
    console.error('Unable to display reward snapshot', ticket.id);
  }
  return {
    id: ticket.id, source, status, title,
    claimedAt: ticket.claimedAt.toISOString(), expiresAt: ticket.expiresAt.toISOString(),
    redeemedAt: ticket.redeemedAt?.toISOString() ?? null,
  };
}

export async function getMyRewards(userId: string, history = false, cursor: Cursor | null = null, now = new Date()): Promise<MyRewardsResponse> {
  let settlementFailed = false;
  if (!history) {
    // Keep the game-owned expiry rules. Read tickets only after both games settle.
    const results = await Promise.allSettled([settleExpiredMineRuns(userId, now), settleExpiredSignalRelay(userId, now)]);
    for (const result of results) {
      if (result.status === 'rejected') {
        settlementFailed = true;
        console.error('Reward settlement failed', result.reason);
      }
    }
  }
  const rows = history ? await prisma.armoryTicket.findMany({
    where: {
      userId,
      OR: [{ status: { in: ['REDEEMED', 'EXPIRED'] } }, { status: 'UNUSED', expiresAt: { lte: now } }],
      ...(cursor && { AND: [{ OR: [
        { claimedAt: { lt: cursor.claimedAt } },
        { claimedAt: cursor.claimedAt, id: { lt: cursor.id } },
      ] }] }),
    },
    select: fields, orderBy: [{ claimedAt: 'desc' }, { id: 'desc' }], take: pageSize + 1,
  }) : await prisma.armoryTicket.findMany({
    where: { userId, status: 'UNUSED', expiresAt: { gt: now } },
    select: fields, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
  });
  const more = history && rows.length > pageSize;
  if (more) rows.pop();
  const last = rows.at(-1);
  return {
    userId, serverNow: now.toISOString(), tickets: rows.map(row => displayTicket(row, now)), settlementFailed,
    nextCursor: more && last ? last.claimedAt.getTime() + ':' + last.id : null,
  };
}
