import type { ReactNode } from 'react';
import type { DailyPassDeal } from '@/lib/pass-deal';
import { formatCurrency } from '@/lib/utils';
import { DailyPassCountdown } from './DailyPassCountdown';
import styles from './daily-pass-deal-card.module.css';

/**
 * Leads with the price per hour, a big % sticker and the struck walk-in cost of the same hours
 * (founder decisions, 2 Dec 2026). Walk-in is a price customers really pay, read live from station rates.
 */
export function DailyPassDealCard({ deal, walkInRate, titleId, action, more, serverNow, popup = false, preview = false }: {
  deal: DailyPassDeal;
  /** The lowest walk-in hourly rate for this pass's stations, when known. */
  walkInRate: number | null;
  titleId: string;
  /** The buy button. */
  action: ReactNode;
  /** An optional quiet link under the price line. */
  more?: ReactNode;
  serverNow: number;
  popup?: boolean;
  preview?: boolean;
}) {
  const { offer, price, endsAt } = deal;
  const station = offer.kind === 'racing' ? 'racing' : 'PS5';
  // Rounded up, so the card never shows a cheaper hour than the customer really gets.
  const hourly = offer.hours !== null ? Math.ceil(price / offer.hours) : null;
  const walkInCost = hourly !== null && walkInRate !== null && walkInRate > hourly ? walkInRate * offer.hours! : null;
  const saving = walkInCost !== null ? walkInCost - price : null;
  // Against the same hours at the walk-in rate, rounded down so it never overstates the cut.
  const percentOff = walkInCost !== null ? Math.floor(saving! * 100 / walkInCost) : null;
  const memberRate = offer.kind === 'membership' && walkInRate !== null && offer.perHour !== null && offer.perHour < walkInRate ? offer.perHour : null;

  return <section aria-labelledby={titleId} className={styles.deal} data-daily-pass={offer.id} data-popup={popup || undefined}>
    <div className={styles.topRow}>
      <p className={styles.badge}>Today only</p>
      <DailyPassCountdown key={endsAt} endsAt={endsAt} serverNow={serverNow} preview={preview} />
    </div>
    <div className={styles.offer}>
      <div className={styles.valueRow}>
        <h2 id={titleId} className={styles.value}>
          {hourly !== null
            ? <>{formatCurrency(hourly)}<span>/hr {station}</span></>
            : <>{offer.discountPercent}% off<span> PS5 bookings</span></>}
        </h2>
        {/* The sale sticker: the loudest element after the price, read first on the right. */}
        {percentOff !== null && percentOff > 0 && <p className={styles.mark}>
          <strong aria-hidden="true">−{percentOff}%</strong>
          <span className="emi-sr-only">{percentOff}% off</span>
        </p>}
      </div>
      {saving !== null && <p className={styles.support}>Save up to {formatCurrency(saving)}</p>}
      {memberRate !== null && <p className={styles.support}>Solo PS5 at {formatCurrency(memberRate)}/hr instead of {formatCurrency(walkInRate!)}/hr</p>}
      <p className={styles.pass}>
        {offer.name} · {offer.hours !== null ? `${offer.hours} hours` : `${offer.validityDays} days`} · {formatCurrency(price)}
      </p>
      <p className={styles.terms}>
        {offer.hours !== null
          ? `Mon–Fri incl. holidays · unused hours expire after ${offer.validityDays} days`
          : 'Any day · sessions paid separately'}
      </p>
    </div>
    <div className={styles.actions}>
      {action}
      {walkInCost !== null && <p className={styles.usually}>Usually <s>{formatCurrency(walkInCost)}</s></p>}
      {more}
    </div>
  </section>;
}
