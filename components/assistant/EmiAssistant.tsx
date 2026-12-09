'use client';

import Link from 'next/link';
import Image from 'next/image';
import emiilyPortrait from '@/public/images/emiily-avatar-v2.png';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { MessageCircle, X, ArrowLeft, RotateCcw, Send } from 'lucide-react';
import type { AssistantAllowance, AssistantCard, AssistantLink, AssistantMessage, BookingQuote, GuidedState, GuidedView } from '@/types/assistant';
import { PUBLIC_HELP_LINKS } from '@/lib/assistant/public-help';
import { isCustomerFeatureHrefVisible, type CustomerFeatureVisibility } from '@/lib/customer-feature-visibility';
import { changeSelection, dateLabel, timeLabel, priceLabel, guidedStateSchema, HOME_OPTIONS } from '@/lib/assistant/flow-state';
import { AssistantEventParser } from '@/lib/assistant/stream';
import { clearChatMemory, readChatMemory, writeChatMemory } from '@/lib/assistant/chat-memory';
import { CHAT_DISPLAY_LIMIT, CHAT_HISTORY_LIMIT } from '@/lib/assistant/chat-limits';
import { formatSessionDuration, isPsvr2Station, PSVR2_PACKAGES } from '@/lib/station-booking';

const HOME: GuidedView = { state: { task: 'HOME' }, title: 'What would you like to do?', options: HOME_OPTIONS };
const PENDING = 'emi-assistant-pending';

function AnswerLinks({ links, visibility }: { links: AssistantLink[]; visibility: CustomerFeatureVisibility }) {
  const visibleLinks = links.filter(link => isCustomerFeatureHrefVisible(link.href, visibility));
  if (!visibleLinks.length) return null;
  return <div className="emi-link-grid">{visibleLinks.map((link) => link.kind === 'internal' || !link.kind
    ? <Link key={link.href} href={link.href}>{link.label}</Link>
    : <a key={link.href} href={link.href} {...(link.kind === 'external' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{link.label}</a>)}</div>;
}

function Confirmation({ card, busy, confirm }: { card: AssistantCard; busy: boolean; confirm: () => void }) {
  const quote = card.data?.quote as BookingQuote | undefined;
  const booking = card.data?.booking as { stationName?: string; date: string; startTime: string; endTime: string; totalPrice: number } | undefined;
  return <div className={`emi-card emi-card-${card.kind}`}>
    <strong>{card.title}</strong>
    {card.description && <p>{card.description}</p>}
    {quote && <dl className="emi-details">
      <div><dt>Station</dt><dd>{quote.stationName}</dd></div>
      <div><dt>When</dt><dd>{dateLabel(quote.date)} · {timeLabel(quote.startTime)}–{timeLabel(quote.endTime)} IST</dd></div>
      <div><dt>Duration</dt><dd>{formatSessionDuration(quote.duration)}</dd></div>
      <div><dt>Extra controllers</dt><dd>{quote.extraControllers} · {priceLabel(quote.controllerCharge)}</dd></div>
      <div><dt>Benefit</dt><dd>{quote.benefitLabel}</dd></div>
      {quote.notes && <div><dt>Game request</dt><dd>{quote.notes}</dd></div>}
      <div><dt>Normal price</dt><dd>{priceLabel(quote.normalPrice)}</dd></div>
      {quote.discount > 0 && <div><dt>Discount</dt><dd>{quote.discount}% · −{priceLabel(quote.normalPrice - quote.totalPrice)}</dd></div>}
      {quote.benefitMode === 'HOUR_PASS' && <div><dt>Pass usage</dt><dd>{quote.duration} hr · {quote.passHoursRemaining} hr left</dd></div>}
      <div className="emi-total"><dt>Total</dt><dd>{priceLabel(quote.totalPrice)}</dd></div>
    </dl>}
    {booking && card.kind === 'cancellation_confirmation' && <dl className="emi-details">
      <div><dt>Station</dt><dd>{booking.stationName}</dd></div>
      <div><dt>When</dt><dd>{dateLabel(booking.date)} · {timeLabel(booking.startTime)}–{timeLabel(booking.endTime)} IST</dd></div>
      <div><dt>Amount</dt><dd>{priceLabel(booking.totalPrice)}</dd></div>
    </dl>}
    {card.actionToken && <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{busy ? 'Confirming…' : card.actionLabel ?? 'Confirm'}</button>}
  </div>;
}

function NextFilters({ view, busy, navigate }: { view: GuidedView; busy: boolean; navigate: (state: GuidedState) => void }) {
  const initial = view.state;
  const [filter, setFilter] = useState(initial.stationId ?? initial.stationQuery ?? '');
  const [date, setDate] = useState(initial.date ?? view.nextFilters!.dates[0]);
  const [duration, setDuration] = useState(initial.duration ?? 1);
  const [quantity, setQuantity] = useState(initial.quantity ?? 1);
  const [afterTime, setAfterTime] = useState(initial.afterTime ?? '');
  const stationOptions = view.nextFilters!.stations;
  const vr = isPsvr2Station(stationOptions.find(station => station.id === filter));
  const durations = vr ? PSVR2_PACKAGES.map(pkg => pkg.minutes / 60)
    : Array.from({ length: 24 }, (_, i) => (i + 1) / 2);
  const timeStep = vr ? 15 : 30;
  const afterTimes = Array.from({ length: 24 * 60 / timeStep }, (_, index) => {
    const minutes = index * timeStep;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  });
  return <form className="emi-fields" onSubmit={(event) => {
    event.preventDefault();
    const stationId = view.nextFilters!.stations.some((s) => s.id === filter) ? filter : undefined;
    navigate({ task: 'NEXT', search: true, stationId, stationQuery: stationId ? undefined : filter || undefined, date, duration, quantity, afterTime: afterTime || undefined });
  }}>
    <label>Station<select value={filter} onChange={(event) => {
      const next = event.target.value;
      const isVr = isPsvr2Station(stationOptions.find(station => station.id === next));
      setFilter(next);
      if (isVr) { setDuration(0.25); setQuantity(1); }
      else {
        if (duration === 0.25) setDuration(1);
        if (afterTime && !/:(00|30)$/.test(afterTime)) setAfterTime('');
      }
    }}><option value="">Any station</option><option value="ps5">PS5 stations</option><option value="racing">Racing stations</option>{stationOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <label>From date<select value={date} onChange={(e) => setDate(e.target.value)}>{view.nextFilters!.dates.map((d) => <option key={d} value={d}>{dateLabel(d, view.nextFilters!.dates[0])}</option>)}</select></label>
    <label>After time<select value={afterTimes.includes(afterTime) ? afterTime : ''} onChange={(e) => setAfterTime(e.target.value)}><option value="">Any time</option>{afterTimes.map((time) => <option key={time} value={time}>{timeLabel(time)}</option>)}</select></label>
    <label>Duration<select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>{durations.map((d) => <option key={d} value={d}>{formatSessionDuration(d)}</option>)}</select></label>
    <label>Stations needed<select disabled={vr} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((q) => <option key={q} value={q}>{q}</option>)}</select></label>
    <button className="btn btn-primary" disabled={busy}>Find slots</button>
  </form>;
}

export function EmiAssistant({ visibility }: { visibility: CustomerFeatureVisibility }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<GuidedView>(HOME);
  const [busy, setBusy] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [typing, setTyping] = useState(false);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [customGame, setCustomGame] = useState('');
  const [retry, setRetry] = useState<GuidedState | null>(null);
  const [retryText, setRetryText] = useState('');
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [allowance, setAllowance] = useState<AssistantAllowance | null>(null);
  const [usageError, setUsageError] = useState('');
  const [usageRevision, setUsageRevision] = useState(0);
  const [chatBusy, setChatBusy] = useState(false);
  const usageSnapshot = useRef<{ userId: string; at: number; resetsAt: string } | null>(null);
  const history = useRef<GuidedState[]>([]);
  const transcript = useRef<AssistantMessage[]>([]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const abort = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const actionLock = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const chatToggle = useRef<HTMLButtonElement>(null);
  const chatInput = useRef<HTMLInputElement>(null);
  const chatInfo = useRef<HTMLDivElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  // Emiily appears on the homepage only.
  const hidden = pathname !== '/';
  useEffect(() => { if (hidden) setOpen(false); }, [hidden]);

  const restoreLauncherFocus = useRef(false);
  const close = useCallback(() => { restoreLauncherFocus.current = true; setOpen(false); }, []);
  useLayoutEffect(() => {
    if (!open && restoreLauncherFocus.current && launcher.current) {
      launcher.current.focus({ preventScroll: true });
      restoreLauncherFocus.current = false;
    }
  }, [open]);
  useEffect(() => {
    if (!open || hidden) return;
    heading.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab') return;
      const elements = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a,input:not(:disabled),select:not(:disabled),[tabindex="0"]') ?? []).filter((e) => e.getClientRects().length);
      const first = elements[0], last = elements.at(-1);
      if (!first || !last) return;
      if (!panel.current?.contains(document.activeElement) || document.activeElement === heading.current) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [open, hidden, close]);
  useEffect(() => { if (open) heading.current?.focus(); }, [view, open]);
  useEffect(() => {
    if (!open || hidden || !panel.current || !window.visualViewport) return;
    const sheet = panel.current;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia('(max-width: 600px), (max-width: 1000px) and (pointer: coarse)');
    let frame = 0;
    const reset = () => {
      sheet.style.removeProperty('--emi-visible-height');
      sheet.style.removeProperty('--emi-keyboard-offset');
      sheet.removeAttribute('data-compact');
    };
    const update = () => {
      frame = 0;
      const focused = document.activeElement;
      const editing = focused instanceof HTMLElement && sheet.contains(focused) && focused.matches('input,select,textarea');
      // Keep manual pinch zoom independent of the keyboard accommodation.
      if (!mobile.matches || !editing || Math.abs(viewport.scale - 1) > 0.01) { reset(); return; }
      sheet.style.setProperty('--emi-visible-height', `${viewport.height}px`);
      sheet.style.setProperty('--emi-keyboard-offset', `${Math.max(0, document.documentElement.clientHeight - viewport.height - viewport.offsetTop)}px`);
      sheet.toggleAttribute('data-compact', viewport.height < 400);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    update();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      reset();
    };
  }, [open, hidden]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { if (open && messages.length) chatEnd.current?.scrollIntoView({ block: 'nearest' }); }, [messages, open]);
  useEffect(() => {
    if (!open || hidden || chatBusy || sessionStatus !== 'authenticated' || !session?.user?.id) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let refreshSequence = 0;
    let refreshing = false;
    const schedule = (resetsAt: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), Math.max(1000, new Date(resetsAt).getTime() - Date.now() + 250));
    };
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      const refreshId = ++refreshSequence;
      try {
        const response = await fetch('/api/assistant/usage', { cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Could not check your AI allowance.');
        if (controller.signal.aborted || refreshId !== refreshSequence) return;
        setAllowance(data); setUsageError('');
        usageSnapshot.current = { userId: session.user.id, at: Date.now(), resetsAt: data.resetsAt };
        schedule(data.resetsAt);
      } catch (failure) {
        if (!controller.signal.aborted && refreshId === refreshSequence) setUsageError(failure instanceof Error ? failure.message : 'Could not check your AI allowance.');
      } finally { refreshing = false; }
    };
    const snapshot = usageSnapshot.current;
    if (snapshot?.userId === session.user.id && Date.now() - snapshot.at < 30000 && Date.parse(snapshot.resetsAt) > Date.now()) schedule(snapshot.resetsAt);
    else void refresh();
    const focus = () => { if (Date.now() - (usageSnapshot.current?.at ?? 0) >= 30000) void refresh(); };
    window.addEventListener('focus', focus);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('focus', focus); };
  }, [open, hidden, chatBusy, sessionStatus, session?.user?.id, usageRevision]);

  const navigate = useCallback(async (state: GuidedState, remember = true) => {
    if (actionLock.current) return;
    abort.current?.abort();
    const id = ++sequence.current;
    const controller = new AbortController(); abort.current = controller;
    const previous = viewRef.current.state;
    setBusy(true); setError(''); setNotice('Loading options…'); setRetry(null); setRetryText('');
    setView((v) => ({ ...v, card: undefined }));
    try {
      const response = await fetch('/api/assistant/guided', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state), signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Unable to load options.');
      if (sequence.current !== id) return;
      if (remember) history.current = [...history.current, previous].slice(-24);
      setView(data); setQuery(state.query ?? ''); setCustomGame(''); setNotice('Options ready.');
    } catch (failure) {
      if (sequence.current !== id || controller.signal.aborted) return;
      setRetry(state); setError(`${state.completed?.length ? `${state.completed.length} booking(s) succeeded. The next booking was not made. ` : ''}${failure instanceof Error ? failure.message : 'Unable to load options.'}`);
    } finally { if (sequence.current === id) { setBusy(false); setNotice(''); abort.current = null; } }
  }, []);

  const account = useRef<string | null | undefined>(undefined);
  const memoryAccountChanged = useRef(false);
  useEffect(() => {
    if (sessionStatus === 'loading') return;
    const id = session?.user?.id ?? null;
    if (account.current !== id) memoryAccountChanged.current = true;
    if (account.current !== undefined && account.current !== id) {
      clearChatMemory();
      abort.current?.abort(); abort.current = null; sequence.current++; history.current = []; transcript.current = []; setView(HOME); setError(''); setBusy(false);
      setMessages([]); setAllowance(null); setUsageError(''); setChatBusy(false); setRetry(null); setRetryText(''); setInput(''); setNotice('');
      actionLock.current = false; setMutating(false);
    }
    if (account.current === undefined && id) {
      const saved = readChatMemory(id);
      if (saved) { transcript.current = saved.transcript; setMessages(saved.messages); }
    }
    if (!id) clearChatMemory();
    account.current = id;
    if (!id) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('assistant') !== 'resume') return;
    try {
      const raw = sessionStorage.getItem(PENDING); sessionStorage.removeItem(PENDING);
      params.delete('assistant'); window.history.replaceState({}, '', `${window.location.pathname}${params.size ? `?${params}` : ''}${window.location.hash}`);
      if (!raw) return;
      const state = guidedStateSchema.parse(JSON.parse(raw));
      // Login always returns to fresh eligibility and explicit benefit selection.
      delete state.benefitMode; delete state.hourPassId; delete state.appliedBenefitType;
      setOpen(true); void navigate(state, false);
    } catch { setError('Your saved selections expired. Please start again.'); }
  }, [session?.user?.id, sessionStatus, navigate]);

  useEffect(() => {
    // Account hydration schedules new messages; do not save the previous render.
    if (memoryAccountChanged.current) { memoryAccountChanged.current = false; return; }
    if (sessionStatus === 'authenticated' && session?.user?.id && account.current === session.user.id && messages.length) {
      writeChatMemory(session.user.id, messages, transcript.current);
    }
  }, [messages, sessionStatus, session?.user?.id]);

  const startOver = () => {
    if (actionLock.current) return;
    clearChatMemory();
    abort.current?.abort(); abort.current = null; sequence.current++; history.current = []; transcript.current = [];
    setMessages([]); setChatBusy(false); setUsageRevision((value) => value + 1);
    setView(HOME); setError(''); setNotice(''); setBusy(false); setRetry(null); setRetryText(''); setInput('');
  };
  const login = () => {
    try { sessionStorage.setItem(PENDING, JSON.stringify(view.state)); } catch { setError('Please allow tab storage to keep your selections during sign-in.'); return; }
    const url = new URL(window.location.href); url.searchParams.set('assistant', 'resume');
    router.push(`/login?callbackUrl=${encodeURIComponent(url.pathname + url.search + url.hash)}`);
  };
  const confirm = async () => {
    if (!view.card?.actionToken || actionLock.current) return;
    const id = ++sequence.current;
    const current = view; actionLock.current = true; setMutating(true); setError('');
    try {
      const response = await fetch('/api/assistant/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: current.card!.actionToken }) });
      const data = await response.json();
      if (sequence.current !== id) return;
      if (response.status === 409 && data.code === 'QUOTE_STALE' && data.card) { setView({ ...current, card: data.card }); return; }
      if (!response.ok) throw new Error(data.error ?? 'The action could not be completed.');
      history.current = [];
      const remaining = current.state.queue ?? [];
      const completed = [...(current.state.completed ?? []), ...(current.state.stationId ? [current.state.stationId] : [])];
      let options = remaining.length ? [{ label: 'Continue to next station', state: {
        task: 'BOOK' as const, stationId: remaining[0], date: current.state.date, startTime: current.state.startTime,
        duration: current.state.duration, notes: current.state.notes, gameChosen: current.state.gameChosen,
        queue: remaining.slice(1), completed,
      } }] : HOME.options;
      let description: string | undefined;
      if (remaining.length) {
        try {
          const check = await fetch('/api/assistant/guided', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options[0].state) });
          const checked = await check.json();
          if (!check.ok) {
            description = `${completed.length} booking(s) confirmed. The next station was not booked: ${checked.error ?? 'please check availability again.'}`;
            options = [{ label: 'Find another slot', state: { task: 'NEXT', date: current.state.date, duration: current.state.duration, search: false } }, ...HOME.options];
          }
        } catch {
          description = `${completed.length} booking(s) confirmed. Continue to recheck the next station when your connection returns.`;
        }
      }
      if (sequence.current !== id) return;
      setView({ state: { task: 'HOME' }, title: 'Done', description, options, card: data.card });
      setNotice(remaining.length ? 'Booking confirmed. The next station still needs confirmation.' : 'Action completed.');
    } catch (failure) {
      if (sequence.current !== id) return;
      setView({ ...current, card: undefined }); setRetry(current.state);
      setError(`${current.state.completed?.length ? `${current.state.completed.length} booking(s) succeeded. ` : ''}${failure instanceof Error ? failure.message : 'Unable to confirm.'}`);
    } finally { if (sequence.current === id) { actionLock.current = false; setMutating(false); } }
  };

  const send = async (text: string) => {
    if (!text.trim() || busy || mutating || actionLock.current || abort.current || !session?.user?.id || allowance?.remaining === 0) return;
    const id = ++sequence.current;
    const controller = new AbortController(); abort.current = controller;
    setBusy(true); setChatBusy(true); setError(''); setRetry(null); setRetryText(''); setNotice(''); setInput('');
    setMessages((current) => [...current, { role: 'user' as const, content: text }].slice(-CHAT_DISPLAY_LIMIT));
    let answered = false;
    let receivedUsage = false;
    try {
      const response = await fetch('/api/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ message: text, history: transcript.current.slice(-CHAT_HISTORY_LIMIT).map(({ role, content }) => ({ role, content })) }) });
      if (sequence.current !== id) return;
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        if (sequence.current !== id) return;
        if (data.usage) {
          setAllowance(data.usage); receivedUsage = true;
          usageSnapshot.current = { userId: session.user.id, at: Date.now(), resetsAt: data.usage.resetsAt };
        }
        throw new Error(data.error ?? 'Chat is unavailable. Please use the buttons.');
      }
      const reader = response.body.getReader(), decoder = new TextDecoder(), parser = new AssistantEventParser();
      while (true) {
        const { value, done } = await reader.read();
        if (sequence.current !== id) break;
        for (const event of parser.push(decoder.decode(value, { stream: !done }))) {
          if (event.type === 'usage') {
            setAllowance(event.usage); receivedUsage = true;
            usageSnapshot.current = { userId: session.user.id, at: Date.now(), resetsAt: event.usage.resetsAt };
          }
          if (event.type === 'status') continue;
          if (event.type === 'answer') {
            const links = event.answer.links.filter((link) => Object.values(PUBLIC_HELP_LINKS).some((allowed) => allowed.href === link.href && allowed.label === link.label));
            const message: AssistantMessage = { role: 'assistant', content: event.answer.content, links };
            transcript.current = [...transcript.current, { role: 'user' as const, content: text }, message].slice(-CHAT_HISTORY_LIMIT);
            setMessages((current) => [...current, message].slice(-CHAT_DISPLAY_LIMIT));
            answered = true;
          }
          if (event.type === 'error') throw new Error(event.message);
        }
        if (done) break;
      }
      if (!answered && !controller.signal.aborted && sequence.current === id) throw new Error('The answer was interrupted. Check your allowance before retrying.');
    } catch (failure) {
      if (!controller.signal.aborted && sequence.current === id) {
        const content = failure instanceof Error ? failure.message : 'AI chat is unavailable right now. You can still use the buttons.';
        setMessages((current) => [...current, { role: 'assistant' as const, content }].slice(-CHAT_DISPLAY_LIMIT));
        setRetryText(text);
      }
    } finally {
      if (sequence.current === id) {
        if (!receivedUsage) usageSnapshot.current = null;
        setBusy(false); setChatBusy(false); setNotice(''); abort.current = null;
      }
    }
  };
  const toggleChat = () => {
    const next = !typing;
    // Mount and focus during the tap so mobile browsers can open the keyboard.
    flushSync(() => setTyping(next));
    if (!next) chatToggle.current?.focus({ preventScroll: true });
    else if (chatInput.current && !chatInput.current.disabled) chatInput.current.focus({ preventScroll: true });
    else chatInfo.current?.focus();
  };
  if (hidden) return null;
  const disabled = busy || mutating;
  const launcherButton = <button ref={launcher} className="emi-launcher" tabIndex={open ? -1 : 0} aria-label={open ? 'Close Emiily assistant' : 'Open Emiily chat and help'} aria-expanded={open} onClick={() => open ? close() : setOpen(true)}>{open ? <X size={23} /> : <Image className="emi-launcher-avatar" src={emiilyPortrait} alt="" width={40} height={40} sizes="40px" />}{!open && <span>Chat &amp; help</span>}</button>;
  return <div className={`emi-assistant ${open ? 'is-open' : ''}`}>
    {open && <button className="emi-backdrop" tabIndex={-1} aria-label="Close Emiily assistant" onClick={close} />}
    {open && <div ref={panel} className="emi-panel" role="dialog" aria-modal="true" aria-label="Emiily, the EmiGuild assistant">
      <header className="emi-header"><div className="emi-avatar"><Image src={emiilyPortrait} alt="Emiily" width={36} height={36} sizes="36px" loading="lazy" /></div><div><div className="emi-name-row"><strong>EMIILY · AI assistant</strong><span className="emi-beta-badge">Beta</span></div><span>Choose a quick action or chat with Emiily.</span></div><button className="emi-icon-button" aria-label="Close Emiily assistant" onClick={close}><X size={19} /></button></header>
      <nav className="emi-flow-nav" aria-label="Assistant navigation">
        <button disabled={disabled || !history.current.length} onClick={() => { const previous = history.current.pop(); if (previous) void navigate(previous, false); }}><ArrowLeft size={14} />Back</button>
        <button disabled={mutating} onClick={startOver}><RotateCcw size={14} />Start over</button>
      </nav>
      <div className="emi-messages emi-flow" aria-busy={disabled}>
        {view.state.task === 'HOME' && <div className="emi-home-welcome"><p>Hi, I&apos;m Emiily!</p><p>Welcome to EmiGuild!!</p></div>}
        <h2 ref={heading} tabIndex={-1}>{view.card?.actionToken ? 'Review your selection' : view.title}</h2>
        {view.description && <p>{view.description}</p>}
        <p className={notice ? 'emi-status' : 'emi-sr-only'} role="status">{notice}</p>
        {error && <div className="emi-error" role="alert"><p>{error}</p>{retry && <button disabled={disabled} onClick={() => void navigate(retry, false)}>Refresh options</button>}</div>}
        {view.state.task === 'BOOK' && view.state.stationId && <details className="emi-change"><summary>Change selections</summary>{(['stationId', 'date', 'startTime', 'duration', 'extraControllers', 'notes'] as const).filter((field) => view.state[field] !== undefined).map((field) => <button key={field} disabled={disabled} onClick={() => void navigate(changeSelection(view.state, field))}>Change {({ stationId: 'station', date: 'date', startTime: 'time', duration: 'duration', extraControllers: 'controllers', notes: 'game' })[field]}</button>)}</details>}
        {view.login && <button className="btn btn-primary" disabled={disabled} onClick={login}>Sign in</button>}
        {view.nextFilters && <NextFilters key={JSON.stringify(view.state)} view={view} busy={disabled} navigate={(state) => void navigate(state)} />}
        {view.search && <form className="emi-inline-form" onSubmit={(event: FormEvent) => { event.preventDefault(); void navigate({ ...view.state, query }, false); }}><input aria-label="Search games" placeholder="Search games" maxLength={80} value={query} onChange={(e) => setQuery(e.target.value)} /><button disabled={disabled}>Search</button></form>}
        {view.card && <Confirmation card={view.card} busy={disabled} confirm={() => void confirm()} />}
        <div className={`emi-options ${view.state.task === 'HOME' ? 'emi-options-home' : ''}`}>{view.options.map((option, i) => <button key={`${option.label}-${i}`} disabled={disabled} onClick={() => void navigate(option.state)}><strong>{option.label}</strong>{option.detail && <span>{option.detail}</span>}</button>)}</div>
        {view.customGame && <form className="emi-fields" onSubmit={(event) => { event.preventDefault(); void navigate({ ...view.state, notes: customGame.trim(), gameChosen: true, query: undefined }); }}><label>Other game request<input value={customGame} maxLength={160} onChange={(e) => setCustomGame(e.target.value)} placeholder="Optional" /></label><button disabled={disabled || !customGame.trim()}>Use this request</button></form>}
        <div className="emi-chat-log" role="log" aria-label="Emiily AI conversation" aria-live="polite">
          {messages.map((message, index) => <div key={index} className={`emi-message ${message.role}`}><span className="emi-sr-only">{message.role === 'user' ? 'You' : 'Emiily'}</span><p className="emi-bubble">{message.content}</p>{message.links?.length ? <AnswerLinks links={message.links} visibility={visibility} /> : null}{message.role === 'assistant' && index === messages.length - 1 && retryText && <button className="btn btn-secondary btn-sm" disabled={disabled || !session?.user?.id || allowance?.remaining === 0} onClick={() => void send(retryText)}>Retry AI request</button>}</div>)}
          {chatBusy && <div className="emi-message assistant" role="status" aria-label="Emiily is typing"><span className="emi-sr-only">Emiily is typing…</span><div className="emi-typing" aria-hidden="true"><span /><span /><span /></div></div>}
          <div ref={chatEnd} />
        </div>
        {typing && <div ref={chatInfo} className="emi-ai-info" tabIndex={-1}>
          <p><strong>Ask Emiily a question.</strong></p>
          {!session?.user?.id ? <><p>Sign in to use AI chat. You can still use the buttons above.</p><button className="btn btn-primary" disabled={disabled || sessionStatus === 'loading'} onClick={login}>Sign in for AI chat</button></> : <>
            <p role="status">{allowance ? `${allowance.remaining} of ${allowance.limit} AI requests remaining today.` : 'Checking your AI allowance…'}</p>
            {allowance?.remaining === 0 && <p>Resets at midnight IST ({new Date(allowance.resetsAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}). The buttons still work.</p>}
            <details className="emi-ai-details"><summary>More info</summary><p>Don’t share passwords or private account details. Each sent request counts, including unsupported questions, failed answers and retries. Guided buttons don’t use this allowance. The allowance resets at midnight IST.</p><p>Chat is restored after reloads in this tab when tab storage is available. AI context includes the latest 12 successful messages. Sign-out, account changes and Start over clear the chat.</p></details>
            {usageError && <p role="alert">{usageError} <button type="button" onClick={() => { usageSnapshot.current = null; setUsageRevision((value) => value + 1); }}>Refresh allowance</button></p>}
          </>}
        </div>}
      </div>
      <button ref={chatToggle} type="button" className="emi-type-toggle" aria-expanded={typing} disabled={mutating} onClick={toggleChat}>{typing ? <X size={18} aria-hidden="true" /> : <MessageCircle size={18} aria-hidden="true" />}{typing ? 'Hide chat' : 'Chat with Emiily'}</button>
      {typing && session?.user?.id && <form className="emi-composer" onSubmit={(event) => { event.preventDefault(); void send(input); }}><input ref={chatInput} aria-label="Message Emiily" value={input} onChange={(e) => setInput(e.target.value)} maxLength={1000} placeholder="Build tic-tac-toe in HTML" disabled={disabled || allowance?.remaining === 0} />{chatBusy ? <button type="button" aria-label="Stop response" onClick={() => { usageSnapshot.current = null; abort.current?.abort(); abort.current = null; sequence.current++; setBusy(false); setChatBusy(false); setNotice('Request stopped. Requests already sent still count.'); setUsageRevision((value) => value + 1); }}><X size={17} /></button> : <button aria-label="Send request" disabled={!input.trim() || disabled || allowance?.remaining === 0}><Send size={17} /></button>}</form>}
      <div className="emi-direct-links"><Link href="/book">Book</Link><Link href="/#live-station-availability">Availability</Link><Link href="/my-bookings">My bookings</Link><Link href="/games">Games</Link><Link href="/daily-spin">Daily Spin</Link></div>
    </div>}
    {launcherButton}
  </div>;
}
