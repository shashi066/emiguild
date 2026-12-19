'use client';

import { Coins, Megaphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Guess36PromotionPreview, Guess36TokenRecipient } from '@/lib/guess-36-admin-tokens';
import { AdminModalShell } from './AdminModalShell';
import styles from './Guess36MinesAdmin.module.css';

const forgeUrl = '/api/admin/armory/tokens';
const expiryDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' });
const countFormat = new Intl.NumberFormat('en-IN');

function validThrough(expiresAt: string) {
  return `${expiryDate.format(Date.parse(expiresAt) - 1)} IST`;
}

function tokenCount(quantity: number) {
  return `${quantity} token${quantity === 1 ? '' : 's'}`;
}

type SearchResult = { query: string; users: Guess36TokenRecipient[]; error?: string };
type Action = 'manual' | 'preview' | 'promotion';
type GrantResult = { created: boolean; expiresAt: string };

export function Guess36TokenGrants({ enabled }: { enabled: boolean }) {
  return <TokenGrants game="Guess 36" enabled={enabled} />;
}

export function ForgeTokenGrants({ enabled }: { enabled: boolean }) {
  return <TokenGrants game="Forge" enabled={enabled} />;
}

export function BalloonPromotion({ enabled }: { enabled: boolean }) {
  return <TokenGrants key={enabled ? "open" : "paused"} game="Balloon Pump" enabled={enabled} />;
}

function TokenGrants({ game, enabled }: { game: 'Guess 36' | 'Forge' | 'Balloon Pump'; enabled: boolean }) {
  const forge = game === 'Forge';
  const balloon = game === 'Balloon Pump';
  const grantUrl = balloon ? '/api/admin/balloon-pump/tokens' : forge ? forgeUrl : '/api/admin/guess-36/tokens';
  const scope = balloon ? 'balloon' : forge ? 'forge' : 'guess36';
  const [query, setQuery] = useState('');
  const [recipient, setRecipient] = useState<Guess36TokenRecipient | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [search, setSearch] = useState<SearchResult | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [action, setAction] = useState<Action | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: true } | null>(null);
  const [promotion, setPromotion] = useState<Guess36PromotionPreview | null>(null);
  const [promotionError, setPromotionError] = useState('');
  const mounted = useRef(false);
  const pendingRequests = useRef(new Map<string, string>());
  const actionInProgress = useRef(false);
  const quantityInput = useRef<HTMLInputElement>(null);
  const queryInput = useRef<HTMLInputElement>(null);

  const term = query.trim();
  const amount = Number(quantity);
  const validQuantity = Number.isInteger(amount) && amount >= 1 && amount <= 10;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (recipient || term.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`${grantUrl}?${new URLSearchParams({ q: term })}`, { cache: 'no-store', signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not search accounts.');
        if (!controller.signal.aborted) setSearch({ query: term, users: result.users });
      } catch (error) {
        if (!controller.signal.aborted) setSearch({ query: term, users: [], error: error instanceof Error ? error.message : 'Could not search accounts.' });
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [recipient, term, grantUrl]);

  async function postGrant<T extends GrantResult>(input?: { userId: string; quantity: number }): Promise<T> {
    const key = input ? `${scope}:manual:${input.userId}:${input.quantity}` : `${scope}:promotion`;
    const getStored = () => {
      try { return sessionStorage.getItem(key); } catch { return null; }
    };
    const requestId = pendingRequests.current.get(key) ?? getStored()
      ?? (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    pendingRequests.current.set(key, requestId);
    try { sessionStorage.setItem(key, requestId); } catch { /* Keep the in-memory request for this page. */ }

    const response = await fetch(input ? grantUrl : `${grantUrl}/promotion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, requestId }),
      signal: AbortSignal.timeout(25_000),
    }).catch(() => { throw new Error('Could not confirm this grant. Retry the same request.'); });
    const result = await response.json().catch(() => { throw new Error('Could not confirm this grant. Retry the same request.'); });
    if (mounted.current && (response.ok || result?.code === 'REQUEST_CONFLICT')) {
      pendingRequests.current.delete(key);
      try { sessionStorage.removeItem(key); } catch { /* Storage can be unavailable. */ }
    }
    if (!response.ok) throw new Error(result.error || 'Could not confirm this grant. Retry the same request.');
    return result;
  }

  async function grantManual() {
    if (!recipient || !validQuantity || actionInProgress.current) return;
    actionInProgress.current = true;
    setAction('manual');
    setFeedback(null);
    try {
      const result = await postGrant<GrantResult & { quantity: number }>({ userId: recipient.id, quantity: amount });
      const text = `${tokenCount(result.quantity)} ${result.created ? 'granted' : 'already granted'} to ${recipient.name}. Valid through ${validThrough(result.expiresAt)}.`;
      setHistoryRevision(n => n + 1);
      setFeedback({ text });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'Could not confirm this grant. Retry the same request.', error: true });
    } finally {
      actionInProgress.current = false;
      setAction(null);
    }
  }

  async function previewPromotion() {
    if (!enabled || actionInProgress.current) return;
    actionInProgress.current = true;
    setAction('preview');
    setFeedback(null);
    setPromotionError('');
    try {
      const response = await fetch(`${grantUrl}/promotion`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not check the promotion.');
      if (!result.enabled) throw new Error(`Enable ${game} before granting promotional tokens.`);
      if (result.recipientCount === 0) throw new Error('No player accounts are available for this promotion.');
      setPromotion(result);
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'Could not check the promotion.', error: true });
    } finally {
      actionInProgress.current = false;
      setAction(null);
    }
  }

  async function grantPromotion() {
    if (!enabled || !promotion || actionInProgress.current) return;
    actionInProgress.current = true;
    setAction('promotion');
    setPromotionError('');
    try {
      const result = await postGrant<GrantResult & { recipientCount: number }>();
      const players = `${countFormat.format(result.recipientCount)} player account${result.recipientCount === 1 ? '' : 's'}`;
      setHistoryRevision(n => n + 1);
      setFeedback({ text: `${players} ${result.created ? 'received' : 'already received'} one token each. Valid through ${validThrough(result.expiresAt)}.` });
      setPromotion(null);
    } catch (error) {
      setPromotionError(error instanceof Error ? error.message : 'Could not confirm this promotion. Retry the same request.');
    } finally {
      actionInProgress.current = false;
      setAction(null);
    }
  }

  return <section className={styles.grants} aria-labelledby={`${scope}-grants-title`}>
    <h2 id={`${scope}-grants-title`}><Coins size={18} aria-hidden="true" /> {game} tokens</h2>
    <p>Each token starts one {forge ? 'draw' : 'run'} and is valid through the end of the next IST day.</p>
    {!balloon && <form className={styles.grantForm} onSubmit={event => { event.preventDefault(); void grantManual(); }}>
      <div className={styles.recipientField}>
        {recipient ? <span className={styles.fieldLabel}>Account</span> : <label htmlFor={`${scope}-token-recipient`}>Account</label>}
        {recipient ? <div className={styles.selectedRecipient}>
          <span><strong>{recipient.name}</strong><small>{recipient.email}{recipient.role === 'ADMIN' && ' · Admin'}</small></span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!action} onClick={() => {
            setRecipient(null);
            setQuery('');
            requestAnimationFrame(() => queryInput.current?.focus());
          }}>Change</button>
        </div> : <input id={`${scope}-token-recipient`} ref={queryInput} className="form-input" type="search" maxLength={80} value={query} placeholder="Search by name or email" autoComplete="off" disabled={!!action} onChange={event => setQuery(event.target.value)} />}
        {!recipient && term.length >= 2 && <div className={styles.searchResults}>
          {search?.query !== term ? <p role="status">Searching accounts…</p>
            : search.error ? <p role="alert" className={styles.error}>{search.error}</p>
            : search.users.length > 0 ? <ul aria-label="Matching accounts">{search.users.map(user => <li key={user.id}>
              <button type="button" disabled={!!action} onClick={() => { setRecipient(user); quantityInput.current?.focus(); }}>
                <strong>{user.name}</strong><small>{user.email}{user.role === 'ADMIN' && ' · Admin'}</small>
              </button>
            </li>)}</ul> : <p role="status">No matching accounts.</p>}
        </div>}
      </div>
      <div>
        <label htmlFor={`${scope}-token-quantity`}>Quantity</label>
        <input id={`${scope}-token-quantity`} ref={quantityInput} className="form-input" type="number" min={1} max={10} step={1} inputMode="numeric" value={quantity} disabled={!!action} onChange={event => setQuantity(event.target.value)} />
      </div>
      <button type="submit" className="btn btn-primary" disabled={!recipient || !validQuantity || !!action}>
        {action === 'manual' ? 'Granting…' : validQuantity ? `Grant ${tokenCount(amount)}` : 'Grant tokens'}
      </button>
    </form>}
    {forge && recipient && <ForgeHistory key={recipient.id + ':' + historyRevision} userId={recipient.id} />}
    <div className={styles.promotion}>
      <Megaphone size={18} aria-hidden="true" />
      <div><strong>Promotional grant</strong><p>One token per player account. Admin accounts are excluded.</p></div>
      <button type="button" className="btn btn-secondary" disabled={!enabled || !!action} onClick={() => void previewPromotion()}>
        {action === 'preview' ? 'Checking…' : 'Preview promotion'}
      </button>
      {!enabled && !balloon && <p className={styles.promotionHint}>Enable {game} to run a promotion.</p>}
    </div>
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? styles.error : styles.grantSuccess}>{feedback.text}</p>}
    {enabled && promotion && <AdminModalShell labelledBy={`${scope}-promotion-title`} describedBy={`${scope}-promotion-description`} onClose={() => { if (!actionInProgress.current) setPromotion(null); }}>
      <div className={styles.grantDialog}>
        <h2 id={`${scope}-promotion-title`}>Grant one {game} token per player?</h2>
        <p id={`${scope}-promotion-description`}>Admin accounts are excluded.</p>
        <dl><div><dt>Player accounts</dt><dd>{countFormat.format(promotion.recipientCount)}</dd></div><div><dt>Valid through</dt><dd>{validThrough(promotion.expiresAt)}</dd></div></dl>
        {promotionError && <p role="alert" className={styles.error}>{promotionError}</p>}
        <div className={styles.grantDialogActions}>
          <button type="button" className="btn btn-secondary" disabled={!!action} onClick={() => setPromotion(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!!action} onClick={() => void grantPromotion()}>{action === 'promotion' ? 'Granting…' : `Grant ${tokenCount(promotion.recipientCount)}`}</button>
        </div>
      </div>
    </AdminModalShell>}
  </section>;
}

type ForgeHistoryData = Awaited<ReturnType<typeof import('@/lib/forge-tokens').getForgeTokenHistory>>;
const activityDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const sources: Record<string, string> = { CHECK_IN: 'Check-in', ADMIN: 'Manual grant', PROMOTION: 'Promotion', SPEND: 'Draw' };

function ForgeHistory({ userId }: { userId: string }) {
  const [data, setData] = useState<ForgeHistoryData>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${forgeUrl}?${new URLSearchParams({ userId })}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [userId]);
  if (failed) return <p role="alert">Could not load token activity.</p>;
  if (!data) return <p role="status">Loading token activity…</p>;
  return <div>
    <strong>{tokenCount(data.tokenCount)} available</strong>
    {data.nextTokenExpiresAt && <p>Next expiry at the end of {validThrough(data.nextTokenExpiresAt)}</p>}
    {data.history.length ? <details>
      <summary>Recent token activity (IST)</summary>
      <ul style={{ listStyle: 'none', padding: 0, maxHeight: 240, overflow: 'auto' }}>
        {data.history.map((entry, index) => <li key={index} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, paddingBlock: 6 }}>
          <small>{activityDate.format(Date.parse(entry.createdAt))}</small>
          <span>{sources[entry.source] ?? entry.source} <strong>{entry.quantity > 0 ? '+' : ''}{entry.quantity}</strong></span>
        </li>)}
      </ul>
    </details> : <p>No recent token activity.</p>}
  </div>;
}
