import { prisma } from '@/lib/prisma';
import { isSignalRelaySettlementEnabled } from '@/lib/signal-relay-pilot';

export async function getVaultSummary(userId: string, now = new Date()) {
  const tickets = { status: 'UNUSED', expiresAt: { gt: now } };
  if (!isSignalRelaySettlementEnabled()) {
    return { pendingCount: await prisma.armoryTicket.count({ where: { userId, ...tickets } }) };
  }

  // Midnight awards are earned before opening My Rewards materializes the ticket.
  // Count both sides in one snapshot so a concurrent settlement cannot count twice.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { _count: { select: {
      armoryTickets: { where: tickets },
      signalRelayRuns: { where: { status: 'ACTIVE', settlesAt: { lte: now }, expiresAt: { gt: now } } },
    } } },
  });
  return { pendingCount: user ? user._count.armoryTickets + user._count.signalRelayRuns : 0 };
}
