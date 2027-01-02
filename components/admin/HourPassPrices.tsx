import { useState, type FormEvent } from 'react';
import { configuredHourPass, EVERYDAY_DISCOUNT_PERCENT, HOUR_PASS_CATALOG, HOUR_PASS_PRICE_PREFIX, listPriceFor } from '@/lib/pass-catalog';
import { DEAL_MAX_PERCENT, DEAL_MIN_PERCENT } from '@/lib/pass-deal';
import { RENEWAL_DISCOUNT_ENABLED_KEY, RENEWAL_DISCOUNT_PERCENT, renewalDiscountEnabled } from '@/lib/pass-renewal';
import { formatCurrency } from '@/lib/utils';

export function HourPassPrices({ settings, onSave }: {
  settings: Record<string, string>;
  onSave: (updates: Record<string, string>) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const renewalEnabled = renewalDiscountEnabled(draft[RENEWAL_DISCOUNT_ENABLED_KEY] ?? settings[RENEWAL_DISCOUNT_ENABLED_KEY]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.entries(draft).map(([key, value]) => ({
          key, value, label: key === RENEWAL_DISCOUNT_ENABLED_KEY
            ? 'Hour pass renewal discount' : `${key.slice(HOUR_PASS_PRICE_PREFIX.length)} pass everyday price`,
        }))),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? 'Could not save prices.');
      onSave(draft);
      setDraft({});
      setMessage('Saved. Changes apply to new checkouts.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save prices.');
    } finally {
      setSaving(false);
    }
  }

  return <form className="card" style={{ marginBottom: 24 }} onSubmit={save} aria-labelledby="hour-pass-offers-title">
    <h2 id="hour-pass-offers-title" style={{ fontSize: '1.15rem', marginBottom: 4 }}>Hour pass prices</h2>
    <p style={{ color: 'var(--color-text-muted)', marginBottom: 16 }}>Set each everyday price. The list price is set so everyday is {EVERYDAY_DISCOUNT_PERCENT}% off. On its deal day a pass gets {DEAL_MIN_PERCENT}–{DEAL_MAX_PERCENT}% off what its hours cost at walk-in, never below the per-hour floor.</p>
    <div className="form-group">
      <label className="form-label" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" role="switch" checked={renewalEnabled} disabled={saving} aria-describedby="renewal-info"
          onChange={event => {
            const enabled = event.target.checked;
            setMessage('');
            setDraft(previous => {
              const next = { ...previous };
              if (enabled === renewalDiscountEnabled(settings[RENEWAL_DISCOUNT_ENABLED_KEY])) delete next[RENEWAL_DISCOUNT_ENABLED_KEY];
              else next[RENEWAL_DISCOUNT_ENABLED_KEY] = String(enabled);
              return next;
            });
          }} />
        {RENEWAL_DISCOUNT_PERCENT}% renewal discount
      </label>
      <small id="renewal-info">{renewalEnabled
        ? 'Eligible renewals get the lower of the renewal price and today’s deal. The price floor still applies.'
        : 'Renewals use the everyday price or today’s deal. Existing passes keep their hours and expiry.'}</small>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 170px),1fr))', gap: 12, marginBottom: 16 }}>
      {Object.values(HOUR_PASS_CATALOG).map(({ passType }) => {
        const pass = configuredHourPass(passType, settings);
        const key = `${HOUR_PASS_PRICE_PREFIX}${passType}`;
        const value = draft[key] ?? String(pass.price);
        const entered = Number(value);
        return <div key={passType}>
          <label className="form-label" htmlFor={key}>{pass.name} everyday price (₹)</label>
          <input id={key} className="form-input" type="number" inputMode="numeric" min={pass.floorPrice} max={100000} step={1} required disabled={saving}
            value={value} onChange={event => setDraft(previous => ({ ...previous, [key]: event.target.value }))} />
          <small>{pass.totalHours} hours · floor {formatCurrency(pass.floorPrice)}</small>
          {entered >= pass.floorPrice && <small style={{ display: 'block' }}>List {formatCurrency(listPriceFor(entered))} · {formatCurrency(Math.ceil(entered / pass.totalHours))}/hr</small>}
        </div>;
      })}
    </div>
    <button type="submit" className="btn btn-primary" disabled={saving || !Object.keys(draft).length}>{saving ? 'Saving…' : 'Save prices and discount'}</button>
    {message && <p role="status" style={{ marginTop: 8 }}>{message}</p>}
  </form>;
}
