'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import styles from './payments.module.css';

export function PaymentSalesControl({ paused, providerConfigured, configuredMode, viewingMode }: {
  paused: boolean;
  providerConfigured: boolean;
  configuredMode: 'test' | 'live';
  viewingMode: 'test' | 'live';
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState('');
  const canChange = viewingMode === configuredMode && (providerConfigured || !paused);

  async function toggleSales(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canChange) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/payments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: !paused, reason: reason.trim(), mode: viewingMode }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not update pass sales.');
      setMessage(result.paused ? 'New online sales paused.' : 'New online sales resumed.');
      setEditing(false);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update pass sales.');
    } finally {
      setSaving(false);
    }
  }

  return <section className={`card ${styles.sales}`} aria-labelledby="sales-controls">
    <h2 id="sales-controls">Online pass sales</h2>
    <p>Configured environment <strong>{configuredMode === 'live' ? 'Live' : 'Test'}</strong></p>
    <p>
      {paused ? 'New online purchases are paused.' : 'New online purchases are enabled in Admin.'}
      {!providerConfigured && ' Razorpay configuration is incomplete.'}
      {' '}Pending payments and refunds continue to reconcile.
    </p>
    {viewingMode === configuredMode && <button type="button" className="btn btn-primary btn-sm" disabled={saving || !canChange || editing} onClick={() => {
      setMessage(''); setReason(''); setEditing(true);
    }}>{paused ? 'Resume new online sales' : 'Pause new online sales'}</button>}
    {canChange && editing && <form className={styles.salesForm} onSubmit={toggleSales}>
      <label className="form-label">Audit reason<input className="form-input" required minLength={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <div className={styles.modes}>
        <button className="btn btn-ghost btn-sm" type="button" disabled={saving} onClick={() => { setEditing(false); setMessage(''); }}>Cancel</button>
        <button className="btn btn-primary btn-sm" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Confirm'}</button>
      </div>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
