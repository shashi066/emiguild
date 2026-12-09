'use client';

import { Coins, Megaphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Guess36PromotionPreview, Guess36TokenRecipient } from '@/lib/guess-36-admin-tokens';
import { AdminModalShell } from './AdminModalShell';
import styles from './Guess36MinesAdmin.module.css';

const grantUrl = '/api/admin/guess-36/tokens';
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
  const [query, setQuery] = useState('');
  const [recipient, setRecipient] = useState<Guess36TokenRecipient | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [search, setSearch] = useState<SearchResult | null>(null);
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
  }, [recipient, term]);

  async function postGrant<T extends GrantResult>(input?: { userId: string; quantity: number }): Promise<T> {
    const key = input ? `guess36:manual:${input.userId}:${input.quantity}` : 'guess36:promotion';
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
      setFeedback({ text });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'Could not confirm this grant. Retry the same request.', error: true });
    } finally {
      actionInProgress.current = false;
      setAction(null);
    }
  }

  async function previewPromotion() {
    if (actionInProgress.current) return;
    actionInProgress.current = true;
    setAction('preview');
    setFeedback(null);
    setPromotionError('');
    try {
      const response = await fetch(`${grantUrl}/promotion`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not check the promotion.');
      if (!result.enabled) throw new Error('Enable Guess 36 before granting promotional tokens.');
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
    if (!promotion || actionInProgress.current) return;
    actionInProgress.current = true;
    setAction('promotion');
    setPromotionError('');
    try {
      const result = await postGrant<GrantResult & { recipientCount: number }>();
      const players = `${countFormat.format(result.recipientCount)} player account${result.recipientCount === 1 ? '' : 's'}`;
      setFeedback({ text: `${players} ${result.created ? 'received' : 'already received'} one token each. Valid through ${validThrough(result.expiresAt)}.` });
      setPromotion(null);
    } catch (error) {
      setPromotionError(error instanceof Error ? error.message : 'Could not confirm this promotion. Retry the same request.');
    } finally {
      actionInProgress.current = false;
      setAction(null);
    }
  }

  return <section className={styles.grants} aria-labelledby="guess36-grants-title">
    <h2 id="guess36-grants-title"><Coins size={18} aria-hidden="true" /> Guess 36 tokens</h2>
    <p>Each token starts one run and is valid through the end of the next IST day.</p>
    <form className={styles.grantForm} onSubmit={event => { event.preventDefault(); void grantManual(); }}>
      <div className={styles.recipientField}>
        {recipient ? <span className={styles.fieldLabel}>Account</span> : <label htmlFor="guess36-token-recipient">Account</label>}
        {recipient ? <div className={styles.selectedRecipient}>
          <span><strong>{recipient.name}</strong><small>{recipient.email}{recipient.role === 'ADMIN' && ' · Admin'}</small></span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!action} onClick={() => {
            setRecipient(null);
            setQuery('');
            requestAnimationFrame(() => queryInput.current?.focus());
          }}>Change</button>
        </div> : <input id="guess36-token-recipient" ref={queryInput} className="form-input" type="search" maxLength={80} value={query} placeholder="Search by name or email" autoComplete="off" disabled={!!action} onChange={event => setQuery(event.target.value)} />}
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
        <label htmlFor="guess36-token-quantity">Quantity</label>
        <input id="guess36-token-quantity" ref={quantityInput} className="form-input" type="number" min={1} max={10} step={1} inputMode="numeric" value={quantity} disabled={!!action} onChange={event => setQuantity(event.target.value)} />
      </div>
      <button type="submit" className="btn btn-primary" disabled={!recipient || !validQuantity || !!action}>
        {action === 'manual' ? 'Granting…' : validQuantity ? `Grant ${tokenCount(amount)}` : 'Grant tokens'}
      </button>
    </form>
    <div className={styles.promotion}>
      <Megaphone size={18} aria-hidden="true" />
      <div><strong>Promotional grant</strong><p>One token per player account. Admin accounts are excluded.</p></div>
      <button type="button" className="btn btn-secondary" disabled={!enabled || !!action} onClick={() => void previewPromotion()}>
        {action === 'preview' ? 'Checking…' : 'Preview promotion'}
      </button>
      {!enabled && <p className={styles.promotionHint}>Enable Guess 36 to run a promotion.</p>}
    </div>
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? styles.error : styles.grantSuccess}>{feedback.text}</p>}
    {promotion && <AdminModalShell labelledBy="guess36-promotion-title" describedBy="guess36-promotion-description" onClose={() => { if (!actionInProgress.current) setPromotion(null); }}>
      <div className={styles.grantDialog}>
        <h2 id="guess36-promotion-title">Grant one Guess 36 token per player?</h2>
        <p id="guess36-promotion-description">Admin accounts are excluded.</p>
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
