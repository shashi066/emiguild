import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { DEAL_MAX_PERCENT, DEAL_MIN_PERCENT, dealPriceRange } from '@/lib/pass-deal';
import type { PassOffer, PassOfferId, PayAsYouGoRates } from '@/lib/pass-offers';
import { formatCurrency } from '@/lib/utils';
import styles from './deal-pool-editor.module.css';

/** The passes that can be the day's deal. */
export function DealPoolEditor({ pool, offers, rates, onChange }: {
  pool: PassOfferId[];
  offers: PassOffer[];
  rates: PayAsYouGoRates;
  onChange: (pool: PassOfferId[]) => void;
}) {
  const [selection, setSelection] = useState('');
  const available = offers.filter(({ id }) => !pool.includes(id));
  const selected = available.find(({ id }) => id === selection) ?? available[0];

  return <section className={styles.editor} aria-labelledby="deal-pool-editor">
    <h3 id="deal-pool-editor">Passes in rotation</h3>
    <p>Each IST day one of these passes gets a random {DEAL_MIN_PERCENT}–{DEAL_MAX_PERCENT}% off what its hours cost at the walk-in rate (memberships: off their list price), never below the per-hour floor. The deal ends at midnight.</p>
    <ol className={styles.cards}>
      {pool.map(id => {
        const offer = offers.find(candidate => candidate.id === id);
        if (!offer) return null;
        const range = dealPriceRange(offer, rates);
        return <li key={id} className={styles.card}>
          <div className={styles.summary}>
            <strong>{offer.name}</strong>
            <span>{formatCurrency(offer.everydayPrice)} everyday · {range ? `deal ${formatCurrency(range[0])}–${formatCurrency(range[1])}` : 'no deal possible at the current walk-in rate'}</span>
            {!offer.isActive && <span className={styles.warning}>Skipped while this plan is inactive.</span>}
          </div>
          <div className={styles.actions}>
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove ${offer.name}`} onClick={() => onChange(pool.filter(item => item !== id))}><Trash2 size={16} aria-hidden="true" /></button>
          </div>
        </li>;
      })}
    </ol>
    {selected && <div className={styles.add}>
      <label className="form-label">Pass to add
        <select className="form-input" value={selected.id} onChange={event => setSelection(event.currentTarget.value)}>
          {available.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
        onChange([...pool, selected.id]);
        setSelection('');
      }}><Plus size={16} aria-hidden="true" /> Add pass</button>
    </div>}
    {pool.length === 0 && <p>Add at least one pass to run the daily deal.</p>}
  </section>;
}
