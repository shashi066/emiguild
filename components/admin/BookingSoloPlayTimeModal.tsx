'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Clock, X } from 'lucide-react';
import { soloGamingAmountDue, type CounterPlayTime } from '@/lib/play-time-types';
import { formatCurrency } from '@/lib/utils';
import AdminBookingModalShell from './AdminBookingModalShell';

export default function BookingSoloPlayTimeModal({ bookingId, customerName, onClose, onApplied }: {
  bookingId: string;
  customerName: string;
  onClose: () => void;
  onApplied: () => void;
}) {
  const url = `/api/admin/bookings/${encodeURIComponent(bookingId)}/solo-play-time`;
  const [balance, setBalance] = useState<CounterPlayTime | null>(null);
  const [minutes, setMinutes] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Could not load Extra Play Time.');
        if (controller.signal.aborted) return;
        setBalance(data);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load Extra Play Time.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [url]);

  const maxMinutes = balance?.maxMinutes ?? 0;
  const usedMinutes = balance?.usedMinutes ?? 0;
  const amount = Number(minutes);
  const valid = Number.isInteger(amount) && amount > 0 && amount <= maxMinutes;
  const previewMinutes = valid && !usedMinutes ? amount : 0;
  const legacy = Boolean(usedMinutes && balance?.originalGamingCharge === null);
  const amountDue = balance && (previewMinutes
    ? soloGamingAmountDue(balance.gamingAmountDue, balance.sessionMinutes, previewMinutes)
    : balance.gamingAmountDue);

  async function applyMinutes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || saving || usedMinutes) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minutes: amount }),
        signal: AbortSignal.timeout(12_000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Could not apply minutes.');
      setBalance(data);
      onApplied();
    } catch (cause) {
      setError(cause instanceof Error && cause.name !== 'TimeoutError'
        ? cause.message
        : 'Could not confirm the debit. Retry with the same number of minutes.');
    } finally {
      setSaving(false);
    }
  }

  return <AdminBookingModalShell labelledBy="counter-play-time-title" onClose={() => { if (!saving) onClose(); }} lightweight>
    <div className="admin-modal-header">
      <div>
        <h2 id="counter-play-time-title"><Clock size={19} aria-hidden="true" style={{ display: 'inline', marginRight: 7 }} />Extra Play Time</h2>
        <p>{customerName} · #{bookingId.slice(-8).toUpperCase()}</p>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={saving} aria-label="Close Extra Play Time"><X size={18} /></button>
    </div>
    {error && <p className="alert alert-error" role="alert">{error}</p>}
    {loading ? <p role="status">Loading balance…</p> : balance && (
      <>
        <div className="booking-detail-item" aria-live="polite">
          <div className="booking-detail-label">{legacy ? 'Recorded gaming charge' : previewMinutes ? 'Gaming amount due after applying' : 'Gaming amount due'}</div>
          <div className="booking-detail-value" style={{ fontSize: '1.4rem' }}>{formatCurrency(amountDue ?? 0)}</div>
        </div>
        <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', columnGap: 12, rowGap: 5, margin: '12px 0' }}>
          {balance.originalGamingCharge !== null && <>
            <dt>Original gaming charge</dt><dd style={{ margin: 0 }}>{formatCurrency(balance.originalGamingCharge)}</dd>
          </>}
          <dt>{usedMinutes ? 'Play time applied' : 'Minutes to apply'}</dt><dd style={{ margin: 0 }}>{usedMinutes || previewMinutes} min</dd>
          <dt>{previewMinutes ? 'Wallet after applying' : 'Wallet balance'}</dt><dd style={{ margin: 0 }}>{balance.minutes - previewMinutes} min</dd>
        </dl>
        {usedMinutes > 0 ? (
          <p className={legacy ? 'form-helper' : 'alert alert-success'} role="status">
            {legacy ? 'Play time was applied before checkout totals were recorded. Check the counter record for the amount collected.' : 'Play time applied to this booking.'}
          </p>
        ) : maxMinutes > 0 ? (
          <form onSubmit={applyMinutes}>
            <div className="form-group">
              <label className="form-label" htmlFor="counter-play-time-minutes">Minutes to use</label>
              <input id="counter-play-time-minutes" className="form-input" type="number" inputMode="numeric" min={1} max={maxMinutes} step={1} required
                aria-describedby="counter-play-time-limit" value={minutes} disabled={saving} onChange={event => setMinutes(event.target.value)} />
              <small className="form-helper" id="counter-play-time-limit">Use up to {maxMinutes} min toward this solo PS5 session.</small>
            </div>
            <button type="submit" className="btn btn-primary" disabled={!valid || saving}>{saving ? 'Applying…' : 'Apply minutes'}</button>
          </form>
        ) : <p className="form-helper">{balance.minutes ? 'This session is ineligible for Extra Play Time.' : 'The customer has no Extra Play Time available.'}</p>}
      </>
    )}
  </AdminBookingModalShell>;
}
