import { getIstDateKey } from '@/lib/armory-clock';
import { prisma } from '@/lib/prisma';

const PARTICIPANT_LIMIT = 200;

export interface BalloonPumpAnalytics {
  date: string;
  participants: {
    id: string;
    name: string;
    email: string;
    rounds: number;
    lastPlayedAt: string;
  }[];
  hasMore: boolean;
}

export async function getBalloonPumpAnalytics(now: Date = new Date()): Promise<BalloonPumpAnalytics> {
  const date = getIstDateKey(now);
  const groups = await prisma.signalRelayRun.groupBy({
    by: ['userId'],
    where: { day: date },
    _count: { userId: true },
    _max: { startedAt: true },
    orderBy: [{ _max: { startedAt: 'desc' } }, { userId: 'asc' }],
    take: PARTICIPANT_LIMIT + 1,
  });
  const hasMore = groups.length > PARTICIPANT_LIMIT;
  const page = groups.slice(0, PARTICIPANT_LIMIT);
  if (page.length === 0) return { date, participants: [], hasMore };

  const users = await prisma.user.findMany({
    where: { id: { in: page.map(group => group.userId) } },
    select: { id: true, name: true, email: true },
  });
  const userById = new Map(users.map(user => [user.id, user]));
  const participants = page.flatMap(group => {
    const user = userById.get(group.userId);
    const lastPlayedAt = group._max.startedAt;
    if (!user || !lastPlayedAt) return [];
    return [{ ...user, rounds: group._count.userId, lastPlayedAt: lastPlayedAt.toISOString() }];
  });

  return { date, participants, hasMore };
}
