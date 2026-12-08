'use client';

import Link from 'next/link';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { CreditCard, Phone } from 'lucide-react';
import { useIntroComplete } from '@/components/TimedIntroBoundary';
import { CAFE_PHONE_HREF, CAFE_WHATSAPP_HREF } from '@/lib/cafe-contact';
import { PASS_AUTOPAY_KEY, PASS_OFFER_IDS, rememberPassAutoPay } from '@/lib/pass-offers';
import styles from './pass-checkout.module.css';

const OPEN_STATUSES = new Set(['CREATING', 'ORDER_REQUESTED', 'PENDING']);
const STATUS_LABELS: Record<string, string> = {
  CREATING: 'Preparing checkout',
  ORDER_REQUESTED: 'Awaiting checkout confirmation',
  PENDING: 'Awaiting payment',
  FULFILLED: 'Pass issued',
  NEEDS_REVIEW: 'Staff review required',
  REFUNDED: 'Refunded',
  FAILED: 'Checkout unavailable',
  EXPIRED: 'Checkout expired',
  CANCELLED: 'Checkout cancelled',
};
const STATUS_HELP: Record<string, string> = {
  ORDER_REQUESTED: 'If money has left your account, do not pay again. Tap Check status; confirmation can take a few minutes.',
  PENDING: 'If money has left your account, do not pay again. Tap Check status; confirmation can take a few minutes.',
  NEEDS_REVIEW: 'Our staff will check this payment. Include the purchase reference if you message support.',
  REFUNDED: 'Razorpay recorded the refund. Contact the café if you have questions about the pass.',
};
const REQUEST_TIMEOUT_MS = 15_000;

type Offer = { passType: string; name: string; amountPaise: number; validityDays: number; anchor: string; rules: string[] };
type Purchase = {
  id: string;
  passType: string;
  label: string;
  amountPaise: number;
  validityDays: number;
  totalHours: number;
  status: string;
  passId: string | null;
  refundedPaise: number;
};
type PurchaseResponse = { purchase: Purchase; url?: string };
type CheckoutContextValue = {
  signedIn: boolean;
  salesAvailable: boolean;
  busy: boolean;
  loading: boolean;
  openPurchase?: Purchase;
  /** The pass whose payment is being opened. */
  starting?: string;
  select: (offer: Offer, button: HTMLButtonElement) => void;
};

const CheckoutContext = createContext<CheckoutContextValue | null>(null);
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });

class CheckoutError extends Error {
  constructor(message: string, readonly data: { code?: string; amountPaise?: number; validityDays?: number }) {
    super(message);
  }
}

async function paymentRequest<T>(path = '', body?: unknown): Promise<T> {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const response = await fetch(`/api/payments/passes${path}`, body === undefined ? { cache: 'no-store', signal } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  }).catch(error => {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new CheckoutError('The payment service is taking too long to respond. Check your connection and try again.', {});
    }
    throw new CheckoutError('Could not reach the payment service. Check your connection and try again.', {});
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new CheckoutError(result.error ?? 'Payment status is unavailable. Please try again.', result);
  return result as T;
}

export function BuyPassButton({ offer }: { offer: Offer }) {
  const checkout = useContext(CheckoutContext);
  if (!checkout) throw new Error('BuyPassButton requires PassCheckout.');
  const price = money.format(offer.amountPaise / 100);
  const buyLabel = `Buy ${offer.name} · ${price}`;
  if (!checkout.salesAvailable && !checkout.openPurchase) {
    return <a className={`btn btn-primary ${styles.buy}`} href={CAFE_PHONE_HREF} aria-label={`Call to buy ${offer.name}, ${price}`}>
      <Phone size={16} aria-hidden="true" /> Call to buy · {price}
    </a>;
  }
  if (!checkout.signedIn) {
    // After sign-in the page opens Razorpay straight away (pay=1), so the customer does not tap Buy twice.
    const destination = `/passes?select=${encodeURIComponent(offer.passType)}&pay=1&quote=${offer.amountPaise}#${offer.anchor}`;
    return <Link className={`btn btn-primary ${styles.buy}`} href={`/login?callbackUrl=${encodeURIComponent(destination)}`}
      onClick={() => rememberPassAutoPay(offer.passType, offer.amountPaise)}
      aria-label={`Sign in to buy ${offer.name}, ${price}`}>{buyLabel}</Link>;
  }
  if (checkout.loading) {
    return <button className={`btn btn-primary ${styles.buy}`} type="button" disabled aria-busy="true">Checking your purchases…</button>;
  }
  return <button className={`btn btn-primary ${styles.buy}`} type="button" disabled={checkout.busy}
    onClick={event => checkout.select(offer, event.currentTarget)}>
    <CreditCard size={16} aria-hidden="true" /> {checkout.openPurchase ? 'View pending purchase'
      : checkout.starting === offer.passType ? 'Opening payment…' : buyLabel}
  </button>;
}

/**
 * Buy goes straight to Razorpay, whose page shows the amount before anyone pays. The review panel opens only when
 * the customer needs to look first: a new price, an open purchase, or an arrival from the popup that could not pay.
 */
export default function PassCheckout({ offers, initialSalesAvailable, signedIn, selectedType, autoPayQuote, returnPurchaseId, children }: {
  offers: Offer[];
  initialSalesAvailable: boolean;
  signedIn: boolean;
  selectedType?: string;
  /**
   * Set by the sign-in return link: the price (paise) the customer tapped. Razorpay opens without another tap
   * only while the price is still the same; otherwise the new price is shown to confirm.
   */
  autoPayQuote?: number;
  returnPurchaseId?: string;
  children: ReactNode;
}) {
  const [salesAvailable, setSalesAvailable] = useState(initialSalesAvailable);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [focusedId, setFocusedId] = useState(returnPurchaseId);
  const [offer, setOffer] = useState(signedIn && initialSalesAvailable ? offers.find(item => item.passType === selectedType) : undefined);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(signedIn);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState<string>();
  const introComplete = useIntroComplete();
  const requestPending = useRef(false);
  const autoPayStarted = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const initiatingButton = useRef<HTMLButtonElement>(null);
  const openPurchase = purchases.find(item => OPEN_STATUSES.has(item.status));
  const focusedPurchase = purchases.find(item => item.id === focusedId) ?? openPurchase;

  // Waits for purchases to load: the panel they open above the cards would otherwise push the target down.
  useEffect(() => {
    if (!introComplete || loading) return;
    if (signedIn && (returnPurchaseId || selectedType) && panel.current) {
      panel.current.focus();
      return;
    }
    const anchor = window.location.hash.slice(1);
    if ((PASS_OFFER_IDS as readonly string[]).includes(anchor)) {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById(anchor)?.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  }, [introComplete, loading, returnPurchaseId, selectedType, signedIn]);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    async function loadPurchases() {
      setLoadFailed(false);
      try {
        const state = await paymentRequest<{ purchases: Purchase[]; salesAvailable: boolean }>();
        if (!active) return;
        setSalesAvailable(state.salesAvailable);
        setPurchases(state.purchases);
        if (state.purchases.some(item => OPEN_STATUSES.has(item.status))) setOffer(undefined);
        if (returnPurchaseId) {
          const path = `/${encodeURIComponent(returnPurchaseId)}`;
          const detail = await paymentRequest<PurchaseResponse>(path);
          if (!active) return;
          setPurchases(previous => [detail.purchase, ...previous.filter(item => item.id !== detail.purchase.id)]);
          if (OPEN_STATUSES.has(detail.purchase.status)) {
            const verified = await paymentRequest<PurchaseResponse>(path, { action: 'recheck' });
            if (active) setPurchases(previous => [verified.purchase, ...previous.filter(item => item.id !== verified.purchase.id)]);
          }
        }
      } catch (error) {
        if (!active) return;
        setMessage(error instanceof Error ? error.message : 'Could not load your purchases.');
        setLoadFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadPurchases();
    function restorePage(event: PageTransitionEvent) {
      if (!event.persisted) return;
      requestPending.current = false;
      setBusy(false);
      setLoading(true);
      void loadPurchases();
    }
    window.addEventListener('pageshow', restorePage);
    return () => {
      active = false;
      window.removeEventListener('pageshow', restorePage);
    };
  }, [returnPurchaseId, signedIn, reloadKey]);

  function focusPanel() {
    window.requestAnimationFrame(() => panel.current?.focus());
  }

  function select(selected: Offer, button: HTMLButtonElement) {
    initiatingButton.current = button;
    setMessage('');
    if (openPurchase) {
      setFocusedId(openPurchase.id);
      setOffer(undefined);
      focusPanel();
      return;
    }
    void pay(selected);
  }

  function pay(selected: Offer) {
    setStarting(selected.passType);
    return updatePurchase('/links', { passType: selected.passType, amountPaise: selected.amountPaise }, selected);
  }

  // Runs once after sign-in; the flag is removed from the address so Back or a reload does not start another payment.
  useEffect(() => {
    if (autoPayQuote === undefined || autoPayStarted.current || loading || loadFailed || !offer || openPurchase || !salesAvailable) return;
    autoPayStarted.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete('pay');
    url.searchParams.delete('quote');
    window.history.replaceState(window.history.state, '', url);
    // Only a Buy tap in this tab arms auto-pay; a link sent by someone else just opens the review step.
    let armed = false;
    try {
      armed = window.sessionStorage.getItem(PASS_AUTOPAY_KEY) === `${offer.passType}:${autoPayQuote}`;
      window.sessionStorage.removeItem(PASS_AUTOPAY_KEY);
    } catch {
      armed = false;
    }
    if (!armed) {
      focusPanel();
      return;
    }
    if (offer.amountPaise !== autoPayQuote) {
      setMessage(`The price changed to ${money.format(offer.amountPaise / 100)} while you were signing in. Check it, then continue.`);
      focusPanel();
      return;
    }
    void pay(offer);
    // pay() and focusPanel() only read their arguments and refs; they are not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPayQuote, loading, loadFailed, offer, openPurchase, salesAvailable]);

  async function updatePurchase(path: string, body: unknown, selected?: Offer) {
    if (requestPending.current) return;
    requestPending.current = true;
    setBusy(true);
    setMessage('');
    let navigating = false;
    try {
      const result = await paymentRequest<PurchaseResponse>(path, body);
      setPurchases(previous => [result.purchase, ...previous.filter(item => item.id !== result.purchase.id)]);
      setFocusedId(result.purchase.id);
      setOffer(undefined);
      if (result.url) {
        const link = new URL(result.url);
        if (link.origin !== 'https://rzp.io') throw new Error('Unable to open the Razorpay checkout.');
        window.location.assign(link.href);
        navigating = true;
      }
    } catch (error) {
      if (error instanceof CheckoutError && error.data.code === 'PRICE_CHANGED') {
        const { amountPaise, validityDays } = error.data;
        // Show the new price for the customer to confirm.
        const base = selected ?? offer;
        if (typeof amountPaise === 'number' && base) {
          setOffer({ ...base, amountPaise, validityDays: validityDays ?? base.validityDays });
        }
      } else {
        try {
          const state = await paymentRequest<{ purchases: Purchase[]; salesAvailable: boolean }>();
          setPurchases(state.purchases);
          setSalesAvailable(state.salesAvailable);
          const pending = state.purchases.find(purchase => OPEN_STATUSES.has(purchase.status));
          if (pending) {
            setFocusedId(pending.id);
            setOffer(undefined);
          }
        } catch {
          // Keep the last known purchase visible while the server is unavailable.
        }
      }
      setMessage(error instanceof Error ? error.message : 'Unable to confirm the purchase. Please check its status.');
    } finally {
      if (!navigating) {
        requestPending.current = false;
        setBusy(false);
        setStarting(undefined);
        // The button that started the request may now be gone; keep keyboard users in the panel.
        focusPanel();
      }
    }
  }

  const showPanel = signedIn && Boolean(offer || message || focusedPurchase || returnPurchaseId);
  const isOpen = focusedPurchase && OPEN_STATUSES.has(focusedPurchase.status);

  async function copyReference(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return <CheckoutContext.Provider value={{ signedIn, salesAvailable, busy: busy || loading, loading, openPurchase, starting, select }}>
    {showPanel && <div className={`container ${styles.wrapper}`}>
      <section className={styles.panel} id="pass-purchases" ref={panel} tabIndex={-1} aria-labelledby="pass-purchases-title">
        <h2 id="pass-purchases-title">{offer ? 'Review your purchase' : 'Pass purchases'}</h2>
        {message && <p role="alert" className={styles.message}>{message}</p>}
        {loadFailed && !loading && <div className={styles.actions}>
          <button type="button" className="btn btn-ghost" onClick={() => { setMessage(''); setLoading(true); setReloadKey(key => key + 1); }}>Try again</button>
        </div>}
        {loading && <p role="status">Checking your purchases…</p>}
        {offer && !loading && <>
          <p><strong>{offer.name} · {money.format(offer.amountPaise / 100)}</strong> · valid {offer.validityDays} days from payment</p>
          <ul className={styles.rules}>{offer.rules.map(rule => <li key={rule}>{rule}</li>)}</ul>
          <p><Link href="/passes/terms">Purchase and refund terms</Link></p>
          <div className={styles.actions}>
            {salesAvailable && <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void updatePurchase('/links', { passType: offer.passType, amountPaise: offer.amountPaise })}>
              {busy ? 'Opening checkout…' : 'Continue to Razorpay'}
            </button>}
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => {
              setOffer(undefined);
              setMessage('');
              (initiatingButton.current ?? document.getElementById(offer.anchor)?.querySelector('button'))?.focus();
            }}>Back to passes</button>
          </div>
        </>}
        {!offer && focusedPurchase && <div role="status" className={styles.receipt}>
          <p><strong>{focusedPurchase.label} · {money.format(focusedPurchase.amountPaise / 100)}</strong> · {focusedPurchase.validityDays} days{focusedPurchase.totalHours > 0 && ` · ${focusedPurchase.totalHours} hours`}</p>
          <p>{STATUS_LABELS[focusedPurchase.status] ?? 'Status unavailable'}{focusedPurchase.refundedPaise > 0 && ` · ${money.format(focusedPurchase.refundedPaise / 100)} refunded`}</p>
          {STATUS_HELP[focusedPurchase.status] && <p className={styles.help}>{STATUS_HELP[focusedPurchase.status]}</p>}
          <p className={styles.reference}>
            Purchase reference <code>{focusedPurchase.id}</code>{' '}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyReference(focusedPurchase.id)}>{copied ? 'Copied' : 'Copy'}</button>
          </p>
        </div>}
        {!offer && focusedPurchase && <div className={styles.actions}>
          {isOpen && ['resume', 'recheck', 'cancel'].filter(action => action !== 'cancel' || focusedPurchase.status !== 'ORDER_REQUESTED').map(action => (
            <button key={action} type="button" disabled={busy || loading} className={`btn ${action === 'resume' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => void updatePurchase(`/${encodeURIComponent(focusedPurchase.id)}`, { action })}>
              {action === 'resume' ? 'Resume checkout' : action === 'recheck' ? 'Check status' : 'Cancel unpaid checkout'}
            </button>
          ))}
          {focusedPurchase.passId && focusedPurchase.status === 'FULFILLED' && <Link className="btn btn-primary" href="/my-bookings?tab=pass">View My Passes</Link>}
          {focusedPurchase.status === 'NEEDS_REVIEW' && <a href={CAFE_WHATSAPP_HREF} className="btn btn-ghost">Message support</a>}
        </div>}
      </section>
    </div>}
    {children}
    {signedIn && !offer && purchases.length > 0 && <div className={`container ${styles.historyWrapper}`}>
      <div className={styles.panel}>
        <details className={styles.history}>
          <summary>Purchase history</summary>
          <ul>{purchases.map(item => <li key={item.id}><button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setFocusedId(item.id); setMessage(''); focusPanel(); }}>
            {item.label} · {money.format(item.amountPaise / 100)} · {STATUS_LABELS[item.status] ?? item.status}
          </button></li>)}</ul>
        </details>
      </div>
    </div>}
  </CheckoutContext.Provider>;
}
