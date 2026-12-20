'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRevenueAccess } from './RevenueAccess';
import { CalendarDays } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';

type Props = {
  initialFrom: string;
  initialTo: string;
  initialRevenue: number | null;
  initialBookingCount: number;
  initialRentalCount: number;
};

export function AdminRevenueRange(props: Props) {
  const { unlocked } = useRevenueAccess();
  return <RevenueRange key={String(unlocked)} {...props} initialRevenue={unlocked ? props.initialRevenue : null} unlocked={unlocked} />;
}

function RevenueRange({
  unlocked,
  initialFrom,
  initialTo,
  initialRevenue,
  initialBookingCount,
  initialRentalCount,
}: Props & { unlocked: boolean }) {
  const { hide, checking } = useRevenueAccess();
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [revenue, setRevenue] = useState(initialRevenue);
  const [bookingCount, setBookingCount] = useState(initialBookingCount);
  const [rentalCount, setRentalCount] = useState(initialRentalCount);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const rangeLabel = useMemo(() => {
    if (from === initialFrom && to === initialTo) return 'This month';
    return 'Selected days';
  }, [from, initialFrom, initialTo, to]);

  useEffect(() => {
    if (!unlocked) return;
    setError('');
    setLoading(false);
    if (from === initialFrom && to === initialTo) {
      setRevenue(initialRevenue);
      setBookingCount(initialBookingCount);
      setRentalCount(initialRentalCount);
      return;
    }
    setRevenue(null);
    if (!from || !to || from > to) {
      setError('Choose a valid date range.');
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError('');

      try {
        const params = new URLSearchParams({ from, to });
        const res = await fetch(`/api/admin/revenue-range?${params}`, { signal: controller.signal });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (res.status === 401 || res.status === 403) { hide(); return; }
        if (!res.ok || typeof data.revenue !== 'number') throw new Error(data.error || 'Could not load revenue.');
        setRevenue(data.revenue);
        setBookingCount(data.bookingCount ?? 0);
        setRentalCount(data.rentalCount ?? 0);
      } catch (err: any) {
        if (!controller.signal.aborted) setError(err.message || 'Could not load revenue.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [from, to, unlocked, hide, initialFrom, initialTo, initialRevenue, initialBookingCount, initialRentalCount]);

  return (
    <section className="admin-revenue-range" aria-label="Dashboard revenue range">
      <div className="admin-revenue-range-heading">
        <span className="admin-revenue-range-icon">
          <CalendarDays size={20} />
        </span>
        <div>
          <div className="admin-revenue-range-title">Revenue period</div>
        </div>
      </div>

      <div className="admin-revenue-range-fields">
        <label>
          <span>From</span>
          <input
            type="date"
            disabled={!unlocked}
            className="form-input"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            aria-label="Revenue start date"
          />
        </label>
        <label>
          <span>To</span>
          <input
            type="date"
            disabled={!unlocked}
            className="form-input"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            aria-label="Revenue end date"
          />
        </label>
      </div>

      <div className="admin-revenue-range-result" aria-live="polite">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <div className="admin-revenue-range-label" style={{ margin: 0 }}>{rangeLabel} revenue</div>
        </div>
        <div className="admin-revenue-range-value">
          {loading ? '...' : (checking || revenue === null ? '••••' : formatCurrency(revenue))}
        </div>
        <div className={error ? 'admin-revenue-range-error' : 'admin-revenue-range-count'}>
          {error || (unlocked && revenue === null ? '' : `${bookingCount} booking${bookingCount === 1 ? '' : 's'} + ${rentalCount} PS5 rental${rentalCount === 1 ? '' : 's'} counted`)}
        </div>
      </div>
    </section>
  );
}


