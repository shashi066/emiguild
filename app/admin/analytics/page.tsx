import { auth } from '@/auth';
import { getAdminAnalytics } from '@/lib/analytics';
import { getBalloonPumpAnalytics, type BalloonPumpAnalytics } from '@/lib/analytics/balloon-pump';
import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';
import {
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Eye,
  History,
  RefreshCcw,
  Users,
} from 'lucide-react';
import { redirect } from 'next/navigation';
import { VisitorAnalyticsTable } from './VisitorAnalyticsTable';
import styles from './analytics.module.css';

export const dynamic = 'force-dynamic';

const NUMBER_FORMAT = new Intl.NumberFormat('en-IN');
const PERCENT_FORMAT = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });

function BalloonPumpActivity({ activity }: { activity: BalloonPumpAnalytics | null }) {
  return (
    <section className={styles.pumpActivity} aria-labelledby="balloon-pump-activity-heading">
      <div className={styles.tableHeading}>
        <h2 id="balloon-pump-activity-heading">Balloon Pump activity</h2>
      </div>
      {activity ? (
        <>
          <p className="page-subtitle">Day 1 and Day 7 returns count players who start another round on that day. All windows use completed IST days.</p>
          <dl className={styles.pumpMetrics}>
            {[
              { day: 1, eligible: activity.day1Eligible, returned: activity.day1Returned },
              { day: 7, eligible: activity.day7Eligible, returned: activity.day7Returned },
            ].map(({ day, eligible, returned }) => (
              <div key={day}>
                <dt>Day {day} return</dt>
                {eligible > 0 ? (
                  <>
                    <dd>{PERCENT_FORMAT.format(returned / eligible)}</dd>
                    <dd className={styles.resultCount}>{NUMBER_FORMAT.format(returned)} of {NUMBER_FORMAT.format(eligible)} eligible players</dd>
                  </>
                ) : (
                  <dd className={styles.resultCount}>No completed cohort yet</dd>
                )}
              </div>
            ))}
          </dl>
          <p className="page-subtitle">Return cohorts include players who started their first round in the last 30 days.</p>
        </>
      ) : (
        <p className="page-subtitle">Balloon Pump activity is temporarily unavailable.</p>
      )}
    </section>
  );
}

export default async function AdminAnalyticsPage() {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') redirect('/');

  const showBalloonPump = isSignalRelayEnabled();
  const now = new Date();
  const [analytics, balloonPump] = await Promise.all([
    getAdminAnalytics(now),
    showBalloonPump ? getBalloonPumpAnalytics(now).catch((error: unknown) => {
      console.error('Failed to load Balloon Pump analytics.', error);
      return null;
    }) : null,
  ]);
  const cards = [
    { label: 'Unique Users Today', value: analytics.uniqueUsersToday, icon: Users, tone: styles.green },
    { label: 'Today', value: analytics.summary.today, icon: Eye, tone: styles.violet },
    { label: 'Yesterday', value: analytics.summary.yesterday, icon: History, tone: styles.cyan },
    { label: 'Last 7 Days', value: analytics.summary.last7Days, icon: CalendarDays, tone: styles.green },
    { label: 'Last 30 Days', value: analytics.summary.last30Days, icon: CalendarRange, tone: styles.amber },
    { label: 'This Month', value: analytics.summary.currentMonth, icon: Calendar, tone: styles.violet },
    { label: 'Last Month', value: analytics.summary.previousMonth, icon: CalendarClock, tone: styles.cyan },
    { label: 'This Year', value: analytics.summary.currentYear, icon: CalendarDays, tone: styles.green },
    { label: 'Rolling Year', value: analytics.summary.rollingYear, icon: RefreshCcw, tone: styles.amber },
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Homepage Analytics</h1>
          <p className="page-subtitle">Visits to the homepage, grouped by India Standard Time.</p>
        </div>
      </div>

      <div className={`stats-grid ${styles.statsGrid}`}>
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <section key={card.label} className={`${styles.statCard} ${card.tone}`} aria-label={card.label}>
              <div className={`stat-icon ${styles.statIcon}`} aria-hidden="true">
                <Icon size={22} />
              </div>
              <div className={`stat-value ${styles.statValue}`}>{NUMBER_FORMAT.format(card.value)}</div>
              <div className="stat-label">{card.label}</div>
            </section>
          );
        })}
      </div>

      {showBalloonPump && <BalloonPumpActivity activity={balloonPump} />}
      <VisitorAnalyticsTable visitors={analytics.visitors} />
    </div>
  );
}
