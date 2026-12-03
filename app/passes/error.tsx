'use client';

import Link from 'next/link';
import { Phone, RotateCw } from 'lucide-react';
import { CAFE_PHONE, CAFE_PHONE_HREF } from '@/lib/cafe-contact';

/** Shown if prices cannot be loaded (for example a brief database outage), instead of a bare error page. */
export default function PassesError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="container" style={{ display: 'grid', gap: 16, justifyItems: 'start', padding: '48px 16px' }}>
    <h1 style={{ margin: 0 }}>Passes are taking a moment to load</h1>
    <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>
      Try again in a few seconds. To buy a pass now, call the café on {CAFE_PHONE}.
    </p>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
      <button type="button" className="btn btn-primary" onClick={reset}><RotateCw size={16} aria-hidden="true" /> Try again</button>
      <a className="btn btn-ghost" href={CAFE_PHONE_HREF}><Phone size={16} aria-hidden="true" /> Call the café</a>
      <Link className="btn btn-ghost" href="/">Back to home</Link>
    </div>
  </main>;
}
