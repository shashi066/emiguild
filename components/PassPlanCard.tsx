import type { ReactNode } from 'react';
import type { PassOffer } from '@/lib/pass-offers';
import { RENEWAL_DISCOUNT_PERCENT } from '@/lib/pass-renewal';
import { formatCurrency } from '@/lib/utils';
import styles from './pass-plan-card.module.css';

export function PassPlanCard({ offer, action, tag }: { offer: PassOffer; action: ReactNode; tag?: string }) {
  const membership = offer.kind === 'membership';
  const onDeal = offer.dealPercent !== null;
  return <article className={styles.card} data-deal={onDeal || offer.renewal || undefined}>
    {onDeal ? <p className={styles.tag}>Today only</p>
      : offer.renewal ? <p className={styles.tag}>Your renewal price · {RENEWAL_DISCOUNT_PERCENT}% off</p>
      : tag && <p className={styles.tag}>{tag}</p>}
    <h3>{offer.name}</h3>
    <p className={styles.audience}>{offer.audience}</p>
    <div className={styles.priceRow}>
      <p className={styles.price}>{formatCurrency(offer.price)}</p>
      {offer.perHour !== null && <p className={styles.rate}>
        {membership && <span>then </span>}{formatCurrency(offer.perHour)}<span>/hr{membership ? ' solo PS5' : ''}</span>
      </p>}
    </div>
    {/* Founder decision: on the deal, strike what the same hours cost at walk-in rates. */}
    {onDeal && offer.payAsYouGo !== null && <p className={styles.list}>Usually <s>{formatCurrency(offer.payAsYouGo)}</s></p>}
    {offer.renewal && <p className={styles.list}>Usually <s>{formatCurrency(offer.everydayPrice)}</s> · for renewing before your pass runs out</p>}
    {membership
      ? <p className={styles.benefit}>{offer.summary}</p>
      : offer.savings !== null && <p className={styles.save}>
        Save {formatCurrency(offer.savings)} vs pay-as-you-go if you use all {offer.hours} hours
      </p>}
    <p className={styles.rules}>{membership
      ? `${offer.validityDays} days · sessions paid separately`
      : `${offer.hours} ${offer.kind === 'ps5' ? 'PS5' : 'racing'} hours · Mon–Fri · ${offer.validityDays} days`}</p>
    <div className={styles.action}>{action}</div>
  </article>;
}
