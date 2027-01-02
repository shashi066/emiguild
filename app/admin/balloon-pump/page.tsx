'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { BalloonPromotion } from '@/components/admin/Guess36TokenGrants';
import { AdminModalShell } from '@/components/admin/AdminModalShell';
import type { BalloonPumpAnalytics } from '@/lib/analytics/balloon-pump';
import { formatRewardTicketExpiry, getArtifactRewardTicketDisplay } from '@/lib/reward-ticket';
import styles from './balloon-pump-admin.module.css';

type Ticket = {
  id: string;
  source: string;
  status: string;
  rewardSnapshot: string;
  claimedAt: string;
  expiresAt: string;
  user: { name: string; email: string };
};

const endpoint = '/api/admin/armory/tickets';
const numberFormat = new Intl.NumberFormat('en-IN');
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const timeFormat = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' });

type BalloonStatus = { configured: boolean; enabled: boolean; activity: BalloonPumpAnalytics | null };

function BalloonPumpActivity({ activity }: { activity: BalloonPumpAnalytics | null }) {
  return <section className={`card ${styles.activity}`} aria-labelledby="balloon-pump-activity-title">
    <h2 id="balloon-pump-activity-title">Today’s players</h2>
    {activity ? <>
      <p className={styles.detail}><time dateTime={activity.date}>{dateFormat.format(new Date(`${activity.date}T00:00:00+05:30`))}</time> (IST)</p>
      {activity.participants.length ? <>
        <div className={styles.tableScroll}>
          <table className={styles.metrics} aria-labelledby="balloon-pump-activity-title">
            <thead>
              <tr><th scope="col">Player</th><th scope="col">Rounds</th><th scope="col">Last played (IST)</th></tr>
            </thead>
            <tbody>{activity.participants.map(player => <tr key={player.id}>
              <th scope="row">{player.name || 'Player'}{player.email && <small className={styles.email}>{player.email}</small>}</th>
              <td>{numberFormat.format(player.rounds)}</td>
              <td><time dateTime={player.lastPlayedAt}>{timeFormat.format(new Date(player.lastPlayedAt))}</time></td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className={styles.detail}>{activity.hasMore ? 'Showing the most recent ' : ''}{numberFormat.format(activity.participants.length)} {activity.participants.length === 1 ? 'player' : 'players'}</p>
      </> : <p className={styles.detail}>No players have started a round today.</p>}
    </> : <p className={styles.detail}>Could not load today’s players.</p>}
  </section>;
}

function BalloonPumpSwitch() {
  const [status, setStatus] = useState<BalloonStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/admin/balloon-pump', { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setStatus(data);
      })
      .catch(() => setError('Could not load Balloon Pump status.'));
  }, []);

  async function toggle() {
    if (!status || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/balloon-pump', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !status.enabled }), signal: AbortSignal.timeout(20_000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setStatus({ ...status, configured: data.configured, enabled: data.enabled });
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Could not change Balloon Pump. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!status) return error ? <p role="alert" className="alert alert-error">{error}</p> : null;
  if (!status.configured) return <p>Balloon Pump is not configured on this server.</p>;
  return <>
    <div className="card" style={{ padding: 18, display: 'grid', gap: 10 }}>
      <p role="status"><strong>{status.enabled ? 'Open' : 'Paused'}</strong> · {status.enabled
        ? 'Players can start rounds, claim the daily token and earn check-in tokens.'
        : 'No new rounds, daily tokens, check-in tokens or promotional grants. Players can finish open rounds and redeem tickets.'}</p>
      <button className={status.enabled ? 'btn btn-secondary' : 'btn btn-primary'} disabled={busy} onClick={toggle}>
        {busy ? 'Saving…' : status.enabled ? 'Pause Balloon Pump' : 'Resume Balloon Pump'}
      </button>
      {error && <p role="alert" className="alert alert-error">{error}</p>}
    </div>
    <BalloonPromotion enabled={status.enabled && !busy} />
    <BalloonPumpActivity activity={status.activity ?? null} />
  </>;
}

export default function BalloonTickets() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ tickets: Ticket[]; hasMore: boolean } | null>(null);
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [busy, setBusy] = useState(false);
  const [redeemedId, setRedeemedId] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function lookup(event?: FormEvent, after?: string) {
    event?.preventDefault();
    if (busy || query.trim().length < 2) return;
    if (!after) setResults(null);
    setRedeemedId(null);
    setError('');
    setBusy(true);
    try {
      const params = new URLSearchParams({ q: query.trim() });
      if (after) params.set('after', after);
      const response = await fetch(endpoint + '?' + params, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.tickets)) {
        setError(data.error || 'Could not find tickets. Please try again.');
        return;
      }
      const tickets = data.tickets.filter((row: Ticket) => row.source === 'SIGNAL_RELAY');
      setResults({ tickets: after && results ? [...results.tickets, ...tickets] : tickets, hasMore: data.hasMore });
    } catch {
      setError('Could not load tickets. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const response = await fetch(endpoint + '/' + encodeURIComponent(selected.id) + '/redeem', { method: 'POST', signal: AbortSignal.timeout(20_000) });
      const data = await response.json();
      if (!response.ok || data.ticket?.status !== 'REDEEMED' || data.ticket.id !== selected.id) {
        setResults(null);
        setError(data.error || 'Check the ticket again before giving the reward.');
        return;
      }
      setResults(previous => previous && ({
        ...previous,
        tickets: previous.tickets.map(row => row.id === selected.id ? data.ticket : row),
      }));
      setRedeemedId(selected.id);
    } catch {
      setResults(null);
      setError('Redemption unconfirmed. Search again to check the ticket before giving the reward.');
    } finally {
      setBusy(false);
      setSelected(null);
    }
  }

  return <section style={{ maxWidth: 560, display: 'grid', gap: 18, overflowWrap: 'anywhere' }}>
    <h1>Balloon Pump</h1>
    <BalloonPumpSwitch />
    <h2>Redeem tickets</h2>
    <form onSubmit={lookup} style={{ display: 'grid', gap: 10, minWidth: 0 }}>
      <label htmlFor="pump-player">Player name or email</label>
      <input id="pump-player" className="form-input" placeholder="Enter at least 2 characters" autoComplete="off" spellCheck={false}
        disabled={busy} required minLength={2} maxLength={120} value={query}
        onChange={event => { setQuery(event.target.value); setResults(null); setError(''); }} />
      <button className="btn btn-secondary" disabled={busy || query.trim().length < 2}>{busy && !selected ? 'Searching…' : 'Find tickets'}</button>
    </form>
    {error && <p role="alert" className="alert alert-error">{error}</p>}
    {results && <p role="status">{!results.tickets.length ? 'No Balloon Pump tickets found.'
      : results.hasMore ? 'More matches available. Search by full email to narrow the results.'
      : results.tickets.length === 1 ? '1 ticket found' : `${results.tickets.length} tickets found`}</p>}
    {results?.tickets.map(ticket => {
      const reward = getArtifactRewardTicketDisplay(ticket);
      return <article key={ticket.id} data-ticket-id={ticket.id} className="card" style={{ padding: 18, display: 'grid', gap: 10, minWidth: 0 }}>
        <h2>{reward.value} gaming</h2>
        <p>{ticket.user.name} · {ticket.user.email}</p>
        <p>Earned {formatRewardTicketExpiry(ticket.claimedAt)} IST</p>
        {ticket.status === 'REDEEMED' ? <strong role="status">{redeemedId === ticket.id ? 'Ticket redeemed' : 'Already redeemed'}</strong>
          : ticket.status !== 'UNUSED' || Date.parse(ticket.expiresAt) <= Date.now() ? <strong>Ticket expired</strong>
          : <><p>{reward.expiry} IST</p>
            <button className="btn btn-primary" disabled={busy} onClick={() => setSelected(ticket)}>Redeem ticket</button></>}
      </article>;
    })}
    {results?.hasMore && <button className="btn btn-secondary" disabled={busy}
      onClick={() => lookup(undefined, results.tickets.at(-1)?.id)}>Load more tickets</button>}
    {selected && <AdminModalShell labelledBy="pump-confirm" onClose={() => { if (!busy) setSelected(null); }}>
      <div style={{ display: 'grid', gap: 16, padding: 20, background: 'var(--color-bg-card)', borderRadius: 16, overflowWrap: 'anywhere' }}>
        <h2 id="pump-confirm">Confirm redemption</h2>
        <p>Mark {getArtifactRewardTicketDisplay(selected).value} of gaming for {selected.user.name} as used?</p>
        <p>{selected.user.email} · Earned {formatRewardTicketExpiry(selected.claimedAt)} IST</p>
        <button className="btn btn-primary" disabled={busy} onClick={redeem}>{busy ? 'Confirming…' : 'Mark used'}</button>
        <button className="btn btn-secondary" disabled={busy} onClick={() => setSelected(null)}>Cancel</button>
      </div>
    </AdminModalShell>}
  </section>;
}
