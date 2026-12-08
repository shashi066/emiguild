'use client';

import { useState } from 'react';
import { findPassPlan, type FinderStation } from '@/lib/pass-finder';
import type { PassOffer, PayAsYouGoRates } from '@/lib/pass-offers';
import { formatCurrency } from '@/lib/utils';
import styles from './passes.module.css';

export function PassFinder({ offers, rates, controllerPrice }: { offers: PassOffer[]; rates: PayAsYouGoRates; controllerPrice: number }) {
  const [station, setStation] = useState<FinderStation>('solo');
  const [hours, setHours] = useState(10);
  const [weekdayShare, setWeekdayShare] = useState(1);
  const plan = findPassPlan({ offers, rates, controllerPrice, station, hours, weekdayShare });
  return <details className={styles.finder}>
    <summary>Not sure which plan? Estimate your month</summary>
    <div className={styles.finderFields}>
      <label>How do you play?<select value={station} onChange={event => setStation(event.target.value as FinderStation)}>
        <option value="solo">Solo PS5</option><option value="duo">PS5 with one extra controller</option><option value="racing">Simulator</option>
      </select></label>
      <label>Hours in 30 days<input type="number" inputMode="numeric" min="1" max="120" step="1" value={hours || ''} onChange={event => setHours(Math.round(Number(event.target.value)))} /></label>
      <label>When do you play?<select value={weekdayShare} onChange={event => setWeekdayShare(Number(event.target.value))}>
        <option value={1}>Weekdays</option><option value={0.5}>Half weekdays, half weekends</option><option value={0}>Weekends</option>
      </select></label>
    </div>
    <p aria-live="polite">{plan ? <><a href={plan.id ? `#${plan.id}` : '/book'}>{plan.name}</a> · Estimated total {formatCurrency(plan.cost)}</> : 'An estimate needs a live station rate and 1–120 hours.'}</p>
    <p className={styles.muted}>
      Compares one pass{offers.some(offer => offer.kind === 'membership' && offer.isActive) ? ' or membership' : ''} plus any hours billed at the standard rate. Uses the lowest live station rate.
    </p>
  </details>;
}
