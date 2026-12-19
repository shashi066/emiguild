'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { BalloonIcon } from '../BalloonIcon';
import { Castle, ChevronDown, ChevronRight, Hammer, History, RotateCw, Target } from 'lucide-react';
import type { MyRewardTicket, MyRewardsResponse } from '@/lib/my-rewards-types';
import { getRewardTicketLastValidAt } from '@/lib/reward-ticket';
import { RewardQuests } from './RewardQuests';
import s from './vault.module.css';

const icons = { Tower: Castle, 'Guess 36': Target, 'Balloon Pump': BalloonIcon, Artifacts: Hammer };
const date = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });

function Reward({ ticket, now, featured }: { ticket: MyRewardTicket; now: string; featured: boolean }) {
  const [open, setOpen] = useState(featured);
  const face = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = face.current;
    if (!featured || !button) return;
    const focus = () => {
      button.focus({ preventScroll: true });
      button.closest('article')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    };
    const intro = button.closest('[inert]');
    if (!intro) return focus();
    const observer = new MutationObserver(() => {
      observer.disconnect();
      focus();
    });
    observer.observe(intro, { attributes: true, attributeFilter: ['inert'] });
    return () => observer.disconnect();
  }, [featured]);
  const id = useId();
  const Icon = icons[ticket.source];
  const minutes = /^(\d+)\s*(?:minutes?|mins?)\s+gaming$/i.exec(ticket.title);
  // Show the last valid moment and flag tickets that end tonight, not tomorrow's 12:00 am.
  const expiry = getRewardTicketLastValidAt(ticket.expiresAt);
  const today = date.format(expiry) === date.format(new Date(now));
  const day = date.format(expiry);
  return <article className={s.ticket} data-source={ticket.source} data-featured={featured || undefined}>
    <button ref={face} type="button" className={s.face} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <span className={s.details}>
        <span className={s.source}><Icon aria-hidden size={18} />{ticket.source}</span>
        <strong>{minutes ? <b>{minutes[1]} min</b> : ticket.title}</strong>
        <span className={today ? s.urgent : s.expiry}>Expires {day} · <time dateTime={ticket.expiresAt}>{time.format(expiry)} IST</time></span>
      </span>
      <span className={s.stub}><ChevronDown aria-hidden size={18} />{open ? 'Close' : 'View'}</span>
    </button>
    <div id={id} hidden={!open} className={s.counter}>
      <span>Show this ticket at the café counter</span>
      <p>Earned {date.format(new Date(ticket.claimedAt))} · {time.format(new Date(ticket.claimedAt))} IST</p>
    </div>
  </article>;
}

function Empty() {
  return <div className={s.empty}>
    <strong>No tickets yet</strong>
    <p>Choose a game below to start earning rewards.</p>
  </div>;
}

function RewardHistory({ owner }: { owner: string }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<MyRewardsResponse>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const load = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(false);
    try {
      const cursor = page?.nextCursor;
      const response = await fetch('/api/vault?history=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { cache: 'no-store' });
      if (!response.ok) throw new Error();
      const next: MyRewardsResponse = await response.json();
      if (next.userId !== owner) throw new Error();
      setPage({ ...next, tickets: [...(page?.tickets ?? []), ...next.tickets] });
    } catch { setError(true); }
    finally { pending.current = false; setBusy(false); }
  };
  return <section className={s.history}>
    <button className={s.toggle} aria-expanded={open} aria-controls="reward-history" onClick={() => {
      setOpen(!open);
      if (!open && !page) void load();
    }}><History size={19} aria-hidden />Reward history{open ? <ChevronDown /> : <ChevronRight />}</button>
    <div className={s.drawer} id="reward-history" hidden={!open}>
      {page?.tickets.map(ticket => <div className={s.row} key={ticket.id}>
        <div><strong>{ticket.title}</strong><span>{ticket.source}</span></div>
        <div><strong>{ticket.status === 'REDEEMED' ? 'Redeemed' : 'Expired'}</strong>
          <span>{date.format(ticket.redeemedAt ? new Date(ticket.redeemedAt) : getRewardTicketLastValidAt(ticket.expiresAt))}</span></div>
      </div>)}
      {page?.tickets.length === 0 && <p>No past tickets yet.</p>}
      {busy && <p role="status">Loading history…</p>}
      {error && <p role="alert">Couldn’t load reward history.</p>}
      {!busy && (error || page?.nextCursor) && <button className={s.more} onClick={load}>{error ? 'Try again' : 'Load more'}</button>}
    </div>
  </section>;
}

export function VaultDashboard({ state, loading, error, refresh, balloon, owner }: {
  state?: MyRewardsResponse; loading: boolean; error: boolean; refresh: () => void; balloon: boolean; owner: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [requested] = useState(() => typeof window === 'undefined' ? '' : window.location.hash);
  const tickets = state?.tickets ?? [];
  const featured = tickets.find(ticket => requested === '#ticket-' + encodeURIComponent(ticket.id));
  const ordered = featured ? [featured, ...tickets.filter(ticket => ticket !== featured)] : tickets;
  return <div className={s.shell}>
    <header className={s.header}>
      <h1>My Rewards</h1>
      <button aria-label="Refresh rewards" disabled={loading} onClick={() => refresh()}><RotateCw size={18} /></button>
    </header>
    <div className={s.machine}>
      <section aria-label="Available rewards" aria-busy={loading} className={s.rewards}>
        {error && <p role="alert">Couldn’t load your tickets. <button className={s.more} onClick={() => refresh()}>Try again</button></p>}
        {loading && !state && <p role="status">Loading tickets…</p>}
        {state?.settlementFailed && <p role="alert">Some results are still pending. Refresh to check again.</p>}
        {state && requested.startsWith('#ticket-') && !featured && !state.settlementFailed &&
          <p role="status">This ticket isn’t available. Check reward history below.</p>}
        {state && (state.tickets.length ? <>
          {tickets.length > 1 && <div className={s.listHeading}>
            <h2>Available tickets <span>{state.tickets.length}</span></h2>
            {tickets.length > 2 && <button className={s.expand} aria-expanded={expanded} aria-controls="active-tickets"
              onClick={() => setExpanded(!expanded)} aria-label={expanded ? 'Show fewer tickets' : 'View all ' + tickets.length + ' tickets'}>
              {expanded ? 'Show less' : 'View all'}
              <ChevronDown size={16} aria-hidden />
            </button>}
          </div>}
          <div className={s.feed}>
            <div id="active-tickets" className={s.list}>
              {(expanded ? ordered : ordered.slice(0, 2)).map(ticket =>
                <Reward key={ticket.id} ticket={ticket} now={state.serverNow} featured={ticket === featured} />)}
            </div>
          </div>
        </> : !state.settlementFailed && <Empty />)}
      </section>
      <RewardQuests balloon={balloon} />
    </div>
    <RewardHistory key={state?.tickets.map(ticket => ticket.id).join(',')} owner={owner} />
  </div>;
}
