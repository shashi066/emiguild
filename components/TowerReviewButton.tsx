'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, LogIn } from 'lucide-react';
import { useGameFetch } from './GameAccountGuard';
import { GOOGLE_REVIEW_URL, type TowerReviewState } from '@/lib/tower-review';

type TowerReviewGrant = { created: boolean; expiresAt: string };

export function TowerReviewButton({
  initialReview,
  onTokenGranted,
  onClaimingChange,
  statusSource = 'tower',
}: {
  statusSource?: 'tower' | 'vault';
  initialReview?: TowerReviewState;
  onTokenGranted?: (grant: TowerReviewGrant) => void;
  onClaimingChange?: (busy: boolean) => void;
}) {
  const fetch = useGameFetch();
  const review = initialReview;
  const [busy, setBusy] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  async function claim() {
    if (submitting.current || review?.claimed || authRequired) return;
    submitting.current = true;
    setBusy(true);
    onClaimingChange?.(true);
    setError('');
    try {
      const response = await fetch('/api/tower/review-token', { method: 'POST' });
      const data = await response.json();
      if (response.status === 401) {
        setAuthRequired(true);
        setError('');
        return;
      }
      if (!response.ok) throw new Error(data.error ?? 'Unable to claim your token. Please try again.');
      setAuthRequired(false);
      onTokenGranted?.({ created: data.created === true, expiresAt: String(data.expiresAt) });
    } catch (claimError) {
      setError(claimError instanceof Error ? claimError.message : 'Unable to claim your token. Please try again.');
    } finally {
      submitting.current = false;
      setBusy(false);
      onClaimingChange?.(false);
    }
  }

  return (
    <section className={`tower-review${review?.claimed ? ' claimed' : ''}${statusSource === 'vault' ? ' subtle' : ''}`} aria-label="Daily Tower Token">
      <div>
        <strong role="status">{review?.claimed ? 'Today’s token claimed' : 'Daily Tower Token'}</strong>
        {statusSource !== 'vault' && <p>1 free Tower Token daily · Resets at midnight IST.</p>}
      </div>
      <div className="tower-review-actions">
        {!review?.claimed && !authRequired && (
          <button type="button" className="tower-review-action" disabled={busy} aria-busy={busy || undefined} onClick={() => void claim()}>
            {busy ? 'Claiming token…' : 'Claim daily token'}
          </button>
        )}
        <a className="tower-review-link" href={GOOGLE_REVIEW_URL} target="_blank" rel="noopener noreferrer">
          Review on Google <ExternalLink size={13} aria-hidden="true" />
        </a>
      </div>
      {authRequired && (
        <div className="tower-review-login" role="status">
          <LogIn size={20} aria-hidden="true" />
          <strong>Sign in to claim your Tower Token</strong>
          <Link className="btn btn-primary btn-sm" href="/login?callbackUrl=/tower">Sign in</Link>
        </div>
      )}
      {error && <p className="tower-review-error" role="alert">{error}</p>}
      <style jsx>{`
        .tower-review { position: relative; isolation: isolate; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 14px; margin-bottom: 16px; border: 1px solid #3b6d77; border-radius: 8px; background: #0b1421; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); }
        .tower-review::before { content: ''; position: absolute; z-index: 0; inset: -3px; border: 1px solid #69d9e7; border-radius: 10px; pointer-events: none; opacity: 0; transform: scale(1); animation: towerReviewBorderPulse 850ms ease-in-out 3; }
        .tower-review > div { min-width: 0; }
        .tower-review strong { color: #69d9e7; font-size: .9rem; line-height: 1.25; }
        .tower-review p { margin: 5px 0 0; color: var(--color-text-secondary); font-size: .75rem; line-height: 1.4; }
        .tower-review-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; }
        .tower-review-action { display: inline-flex; align-items: center; justify-content: center; min-height: 46px; padding: 8px 12px; border: 1px solid #4bc487; border-radius: 6px; background: #4bc487; color: #062116; font: inherit; font-size: .81rem; font-weight: 800; text-decoration: none; cursor: pointer; max-width: 100%; white-space: normal; text-align: center; transition: transform var(--transition-fast), border-color var(--transition-fast), background var(--transition-fast); }
        .tower-review-link { display: inline-flex; align-items: center; gap: 5px; min-height: 44px; color: var(--color-text-secondary); font-size: .78rem; text-decoration: underline; text-underline-offset: 3px; }
        .tower-review-action:focus-visible, .tower-review-link:focus-visible { outline: 2px solid #69d9e7; outline-offset: 2px; }
        .tower-review-action:enabled:active { transform: scale(.98); }
        .tower-review-action:disabled { cursor: wait; }
        .tower-review.claimed { border-color: #3f8d67; background: #10251b; }
        .tower-review.claimed::before { border-color: #4bc487; }
        .tower-review.claimed strong { color: #d0f8e1; }
        .tower-review-login { flex-basis: 100%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding-top: 12px; border-top: 1px solid #35445a; color: #69d9e7; }
        .tower-review-login strong { color: var(--color-text-primary); font-size: .8rem; }
        .tower-review .tower-review-error { flex-basis: 100%; color: var(--color-text-primary); }
        @media (hover: hover) {
          .tower-review-action:enabled:hover { border-color: #61d9e7; background: #61d9e7; }
          .tower-review-link:hover { color: var(--color-text-primary); }
        }
        @keyframes towerReviewBorderPulse {
          0%, 100% { opacity: .15; transform: scale(1); }
          45% { opacity: .9; transform: scale(1.015); }
        }
        @media (max-width: 480px) {
          .tower-review-actions { flex-basis: 100%; flex-direction: column; align-items: stretch; }
          .tower-review-link { justify-content: center; }
          .tower-review-login { grid-template-columns: auto minmax(0, 1fr); }
          .tower-review-login :global(.btn) { grid-column: 1 / -1; width: 100%; }
        }
        .tower-review.subtle { padding: 12px 0 0; margin: 0; border: 0; border-top: 1px solid var(--color-border); border-radius: 0; background: transparent; box-shadow: none; gap: 8px 16px; }
        .tower-review.subtle::before { display: none; }
        .tower-review.subtle strong { font-size: .8rem; font-weight: 500; color: var(--color-text-secondary); }
        @media (prefers-reduced-motion: reduce) {
          .tower-review::before { animation: none; opacity: .55; transform: none; }
        }
      `}</style>
    </section>
  );
}
