'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { AdminModalShell } from './AdminModalShell';

type Access = { unlocked: boolean; expiresAt?: number; idleExpiresAt?: number; maskedEmail?: string; codeExpiresAt?: number };
type Reply = Access & { error?: string };
type Action = 'request' | 'verify' | 'lock' | 'status' | 'activity';
const hidden = { unlocked: false };
const lockEvent = 'emiguild:revenue-locked';
const Context = createContext({ unlocked: false, toggle: () => {}, hide: () => {}, busy: false, lockAt: 0 });
export const useRevenueAccess = () => useContext(Context);

async function post(action: Action, code?: string): Promise<Reply> {
  const response = await fetch('/api/admin/revenue-access/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(code ? { code } : {}), cache: 'no-store',
    signal: AbortSignal.timeout(action === 'request' ? 75000 : 35000),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || 'Could not confirm access. Try again.');
  return data;
}

function deadline(access: Access) {
  return Math.min(access.expiresAt ?? 0, access.idleExpiresAt ?? 0);
}

export function RevenueAccessProvider({ initial, children, userId, loginId }: {
  initial: Access; userId: string; loginId?: string; children: ReactNode;
}) {
  const router = useRouter();
  const session = useSession();
  const signedOut = session.status === 'unauthenticated' || (session.status === 'authenticated' &&
    (session.data.user.id !== userId || session.data.user.role !== 'ADMIN' ||
      loginId !== session.data.user.revenueSessionId));
  const [access, setAccess] = useState(initial);
  const [dialog, setDialog] = useState(false);
  const [email, setEmail] = useState(initial.maskedEmail ?? '');
  const codeExpiresAt = useRef(initial.codeExpiresAt ?? 0);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Action | null>(null);
  const [resendAt, setResendAt] = useState(initial.codeExpiresAt ? initial.codeExpiresAt - 240000 : 0);
  const [seconds, setSeconds] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const busy = useRef(false);
  const current = useRef(initial);
  const dialogOpen = useRef(false);

  const update = useCallback((next: Access) => {
    current.current = next;
    setAccess(next);
  }, []);

  const hide = useCallback(() => {
    revision.current++;
    dialogOpen.current = false;
    update(hidden);
    setDialog(false);
    setCode('');
    setEmail('');
    setError('');
  }, [update]);

  useEffect(() => {
    if (!signedOut) return;
    hide();
    try { localStorage.setItem(lockEvent, String(Date.now())); } catch { /* Private browsing */ }
  }, [signedOut, hide]);

  // A lock in another tab must invalidate outstanding status and activity responses.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === lockEvent) hide();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [hide]);

  useEffect(() => {
    if (!access.unlocked) return;
    const remaining = deadline(access) - Date.now();
    if (remaining <= 0) { hide(); return; }
    const timer = window.setTimeout(hide, remaining);
    return () => window.clearTimeout(timer);
  }, [access, hide]);

  useEffect(() => {
    if (!access.unlocked) return;
    let checking = false;
    const check = async (action: 'activity' | 'status') => {
      if (checking || !current.current.unlocked || document.hidden) return;
      const now = Date.now();
      if (now >= deadline(current.current)) { hide(); return; }
      if (action === 'activity' && (deadline(current.current) - now > 90000 ||
        current.current.idleExpiresAt === current.current.expiresAt)) return;
      checking = true;
      const version = revision.current;
      try {
        const next = await post(action);
        if (version !== revision.current) return;
        if (!next.unlocked || next.expiresAt !== current.current.expiresAt) hide();
        else update(next);
      } catch {
        if (version === revision.current) hide();
      } finally {
        checking = false;
      }
    };
    const activity = () => { void check('activity'); };
    const resume = () => { void check('status'); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    window.addEventListener('pointerdown', activity);
    window.addEventListener('wheel', activity, { passive: true });
    window.addEventListener('keydown', activity);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('wheel', activity);
      window.removeEventListener('keydown', activity);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [access.unlocked, hide, update]);

  useEffect(() => {
    if (!dialog || !resendAt) return;
    function tick() {
      const left = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setSeconds(left);
      if (!left) setResendAt(0);
    }
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [dialog, resendAt]);

  async function submit(action: 'request' | 'verify' | 'lock') {
    if (busy.current) return;
    busy.current = true;
    setPending(action);
    setError('');
    if (action === 'lock') {
      hide();
      try { localStorage.setItem(lockEvent, String(Date.now())); } catch { /* Private browsing */ }
    }
    const version = revision.current;
    try {
      const next = await post(action, action === 'verify' ? code : undefined).catch(async cause => {
        // A dropped response can follow a committed verification. Never replay the code.
        if (action === 'verify' && (cause instanceof TypeError || cause?.name === 'TimeoutError')) {
          const status = await post('status');
          if (status.unlocked) return status;
        }
        throw cause;
      });
      if (version !== revision.current) return;
      if (action === 'request' && !next.unlocked) {
        setEmail(next.maskedEmail ?? '');
        codeExpiresAt.current = next.codeExpiresAt ?? 0;
        setCode('');
        setResendAt(Date.now() + 60000);
        setSeconds(60);
        requestAnimationFrame(() => input.current?.focus());
      } else if (action !== 'lock') {
        if (!dialogOpen.current) return;
        if (!next.unlocked || deadline(next) <= Date.now()) throw new Error('Access expired. Request a new code.');
        dialogOpen.current = false;
        update(next);
        setCode('');
        setEmail('');
        setDialog(false);
        router.refresh();
      } else {
        router.refresh();
      }
    } catch (cause) {
      if (version !== revision.current) return;
      if (action === 'request' && !dialogOpen.current) return;
      setError(action === 'lock' ? 'Revenue hidden here. Server lock failed. Retry before leaving.' :
        cause instanceof Error ? cause.message : 'Unable to verify access.');
      if (action === 'verify') input.current?.select();
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  function close() {
    if (busy.current && pending === 'verify') return;
    dialogOpen.current = false;
    setDialog(false);
    setCode('');
    setError('');
  }

  function toggle() {
    if (busy.current) return;
    if (access.unlocked) return void submit('lock');
    dialogOpen.current = true;
    setDialog(true);
    setSeconds(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    setError('');
    if ((!email || Date.now() >= codeExpiresAt.current) && Date.now() >= resendAt) {
      setEmail('');
      void submit('request');
    }
  }

  // Wait for a server render belonging to this unlock before revealing any totals.
  const unlocked = !signedOut && access.unlocked && initial.unlocked && access.expiresAt === initial.expiresAt;
  const coolingDown = !!seconds && !email;
  return <Context.Provider value={{ unlocked, toggle, hide, lockAt: deadline(access), busy: signedOut || !!pending || (access.unlocked && !unlocked) }}>
    {children}
    {!dialog && error && <div className="revenue-lock-error" role="alert">{error}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void submit('lock')}>Retry lock</button>
    </div>}
    {dialog && <AdminModalShell labelledBy="revenue-title" describedBy="revenue-message"
      onClose={close}>
      <form className="revenue-access-form" onSubmit={event => {
        event.preventDefault();
        if (!coolingDown && code.length === 6) void submit('verify');
      }}>
        <h2 id="revenue-title"><LockKeyhole size={19} aria-hidden />Unlock revenue</h2>
        <p id="revenue-message" role="status">{pending === 'request' ? 'Sending a code to the owner…'
          : coolingDown ? 'The previous code is no longer valid. Wait to resend.'
          : email ? 'Enter the code sent to ' + email + '.' : 'Enter the six-digit code from the owner’s email.'}</p>
        <label>Verification code
          <input ref={input} className="form-input" inputMode="numeric" autoComplete="one-time-code"
            required pattern="[0-9]{6}" value={code} readOnly={!!pending || coolingDown}
            onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
        </label>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="revenue-actions">
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!pending || !!seconds}
            onClick={() => void submit('request')}>{seconds ? 'Resend in ' + seconds + 's' : 'Resend code'}</button>
          <small>Locks after 3 minutes idle or 10 minutes total.</small>
        </div>
        <div className="revenue-actions">
          <button type="button" className="btn btn-ghost" disabled={pending === 'verify'}
            onClick={close}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={code.length !== 6 || !!pending || coolingDown}>
            {pending === 'verify' ? 'Verifying…' : 'Unlock revenue'}
          </button>
        </div>
      </form>
    </AdminModalShell>}
  </Context.Provider>;
}

function LockCountdown({ lockAt }: { lockAt: number }) {
  const [now, setNow] = useState<number>();
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!now) return null;
  const left = Math.max(0, Math.ceil((lockAt - now) / 1000));
  return <span className="revenue-countdown" data-soon={left <= 60} aria-hidden="true">
    {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
  </span>;
}

export function RevenueToggle() {
  const { unlocked, toggle, busy, lockAt } = useRevenueAccess();
  return <button type="button" className="btn btn-ghost btn-sm" onClick={toggle} disabled={busy}
    id="dashboard-revenue-toggle-btn" title={unlocked ? 'Hide Revenue' : 'Show Revenue'}>
    {unlocked ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
    {unlocked ? 'Hide Rev' : 'Show Rev'}
    {unlocked && <LockCountdown lockAt={lockAt} />}
  </button>;
}
