'use client';

import { useState, type FormEvent } from 'react';
import { AdminModalShell } from '@/components/admin/AdminModalShell';
import { getArtifactRewardTicketDisplay } from '@/lib/reward-ticket';

type Ticket = {
  id: string;
  source: string;
  status: string;
  rewardSnapshot: string;
  expiresAt: string;
  user: { name: string; email: string };
};

const endpoint = '/api/admin/armory/tickets';

export default function BalloonTickets() {
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [justRedeemed, setJustRedeemed] = useState(false);
  const [error, setError] = useState('');
  const reward = ticket && getArtifactRewardTicketDisplay(ticket);

  async function lookup(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setTicket(null);
    setJustRedeemed(false);
    setError('');
    setBusy(true);
    try {
      const response = await fetch(endpoint + '?code=' + encodeURIComponent(code.trim()), { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (data.ticket?.source !== 'SIGNAL_RELAY') {
        setError('Balloon ticket not found. Check the entire code, including PUMP-.');
        return;
      }
      setTicket(data.ticket);
    } catch {
      setError('Could not look up this ticket. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    if (!ticket || busy) return;
    setBusy(true);
    try {
      const response = await fetch(endpoint + '/' + encodeURIComponent(ticket.id) + '/redeem', { method: 'POST', signal: AbortSignal.timeout(20_000) });
      const data = await response.json();
      if (!response.ok || data.ticket?.status !== 'REDEEMED') {
        setTicket(null);
        setError(data.error || 'Check the ticket again before giving the reward.');
        return;
      }
      setTicket(data.ticket);
      setJustRedeemed(true);
    } catch {
      setTicket(null);
      setError('Redemption unconfirmed. Look up this ticket again to check its status.');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return <section style={{ maxWidth: 560, display: 'grid', gap: 18, overflowWrap: 'anywhere' }}>
    <h1>Balloon Pump tickets</h1>
    <form onSubmit={lookup} style={{ display: 'grid', gap: 10, minWidth: 0 }}>
      <label htmlFor="pump-code">Ticket code from the player’s Vault</label>
      <input id="pump-code" className="form-input" placeholder="PUMP-…" autoComplete="off" spellCheck={false}
        disabled={busy} required maxLength={80} value={code}
        onChange={event => { setCode(event.target.value); setTicket(null); setError(''); }} />
      <button className="btn btn-secondary" disabled={busy || !code.trim()}>Look up ticket</button>
    </form>
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    {ticket && reward && <article className="card" aria-live="polite" style={{ padding: 18, display: 'grid', gap: 12 }}>
      <h2>{reward.value} gaming</h2>
      <p>{ticket.user.name} · {ticket.user.email}</p>
      <p>{reward.expiry} IST</p>
      {ticket.status === 'REDEEMED' ? <strong>{justRedeemed ? 'Ticket redeemed' : 'Already redeemed'}</strong>
        : ticket.status !== 'UNUSED' || Date.parse(ticket.expiresAt) <= Date.now() ? <strong>Ticket expired</strong>
        : <button className="btn btn-primary" disabled={busy} onClick={() => setConfirming(true)}>Redeem ticket</button>}
    </article>}
    {confirming && ticket && reward && <AdminModalShell labelledBy="pump-confirm" onClose={() => { if (!busy) setConfirming(false); }}>
      <div style={{ display: 'grid', gap: 16, padding: 20, background: 'var(--color-bg-card)', borderRadius: 16, overflowWrap: 'anywhere' }}>
        <h2 id="pump-confirm">Confirm redemption</h2>
        <p>Mark {reward.value} of gaming for {ticket.user.name} as used?</p>
        <button className="btn btn-primary" disabled={busy} onClick={redeem}>{busy ? 'Confirming…' : 'Mark used'}</button>
        <button className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
      </div>
    </AdminModalShell>}
  </section>;
}
