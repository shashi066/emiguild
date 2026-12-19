import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { normalizeAnalyticsCount } from './data';
import { addAnalyticsDays, getIndiaAnalyticsDay, toAnalyticsDateKey } from './date';

const ATTEMPT_OPERATION = 'SIGNAL_RELAY_ATTEMPT';
const BONUS_PREFIX = 'balloon_bonus_';
const COHORT_DAYS = 30;

export interface BalloonPumpAnalytics {
  day1Eligible: number;
  day1Returned: number;
  day7Eligible: number;
  day7Returned: number;
}

type CountRow = Record<keyof BalloonPumpAnalytics, bigint>;

export function buildBalloonPumpAnalyticsQuery(now: Date): Prisma.Sql {
  const today = getIndiaAnalyticsDay(now);
  const dateKey = (offset: number) => toAnalyticsDateKey(addAnalyticsDays(today, offset));
  const bonusKey = (offset: number) => BONUS_PREFIX + dateKey(offset);
  const firstKey = bonusKey(-COHORT_DAYS);
  const todayKey = bonusKey(0);
  const reportingDays = Array.from({ length: COHORT_DAYS }, (_, index) => {
    const offset = index - COHORT_DAYS;
    // Map exact IST return dates with the same SQL on Postgres and SQLite.
    return Prisma.sql`(${bonusKey(offset)}, ${bonusKey(offset + 1)}, ${bonusKey(offset + 7)})`;
  });

  return Prisma.sql`
    WITH reporting_days("startKey", "day1Key", "day7Key") AS (
      VALUES ${Prisma.join(reportingDays)}
    ),
    starts AS (
      SELECT receipt."actorId", receipt."requestId"
      FROM "reward_receipts" AS receipt
      JOIN "users" AS player ON player."id" = receipt."actorId" AND player."role" = 'USER'
      WHERE receipt."operation" = ${ATTEMPT_OPERATION}
        AND receipt."requestId" >= ${firstKey}
        AND receipt."requestId" < ${todayKey}
    ),
    new_players AS (
      SELECT start."actorId", MIN(start."requestId") AS "firstKey"
      FROM starts AS start
      WHERE NOT EXISTS (
        SELECT 1
        FROM "reward_receipts" AS earlier
        WHERE earlier."actorId" = start."actorId"
          AND earlier."operation" = ${ATTEMPT_OPERATION}
          AND earlier."requestId" > ${BONUS_PREFIX}
          AND earlier."requestId" < ${firstKey}
      )
      GROUP BY start."actorId"
    )
    SELECT
      COUNT(CASE WHEN days."day1Key" < ${todayKey} THEN 1 END) AS "day1Eligible",
      COUNT(day1."requestId") AS "day1Returned",
      COUNT(CASE WHEN days."day7Key" < ${todayKey} THEN 1 END) AS "day7Eligible",
      COUNT(day7."requestId") AS "day7Returned"
    FROM new_players AS player
    JOIN reporting_days AS days ON days."startKey" = player."firstKey"
    LEFT JOIN starts AS day1 ON day1."actorId" = player."actorId" AND day1."requestId" = days."day1Key"
    LEFT JOIN starts AS day7 ON day7."actorId" = player."actorId" AND day7."requestId" = days."day7Key"
  `;
}

export async function getBalloonPumpAnalytics(now: Date = new Date()): Promise<BalloonPumpAnalytics> {
  const [counts] = await prisma.$queryRaw<CountRow[]>(buildBalloonPumpAnalyticsQuery(now));

  return {
    day1Eligible: normalizeAnalyticsCount(counts?.day1Eligible),
    day1Returned: normalizeAnalyticsCount(counts?.day1Returned),
    day7Eligible: normalizeAnalyticsCount(counts?.day7Eligible),
    day7Returned: normalizeAnalyticsCount(counts?.day7Returned),
  };
}
