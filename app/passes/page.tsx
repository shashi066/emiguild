import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { auth } from '@/auth';
import { DailyPassDealCard } from '@/components/DailyPassDealCard';
import { CAFE_WHATSAPP_HREF } from '@/lib/cafe-contact';
import { PassPlanCard } from '@/components/PassPlanCard';
import theme from '@/components/pass-theme.module.css';
import { applyRenewalPrices, lowestHourPassId, passRules, walkInRateFor, PASS_FINDER_SETTING_KEY, PASS_TABS, type PassOffer, type PassTab, type PayAsYouGoRates } from '@/lib/pass-offers';
import { passSalesAvailable } from '@/lib/pass-payments/checkout';
import { loadPassPricing } from '@/lib/pass-pricing';
import { loadRenewablePasses, renewalDiscountEnabled, RENEWAL_DISCOUNT_ENABLED_KEY, RENEWAL_DISCOUNT_PERCENT, RENEWAL_LOW_HOURS, RENEWAL_WINDOW_DAYS, renewalPrices } from '@/lib/pass-renewal';
import { prisma } from '@/lib/prisma';
import { loadCachedGuildMembershipPlans, loadCachedPayAsYouGoRates } from '@/lib/public-catalog-cache';
import { formatCurrency } from '@/lib/utils';
import PassCheckout, { BuyPassButton } from './PassCheckout';
import { PassFinder } from './PassFinder';
import { PassTabs } from './PassTabs';
import styles from './passes.module.css';

export const metadata: Metadata = {
  title: 'Gaming Passes',
  description: 'Weekday PS5 and racing simulator hour passes and today\'s pass deal at EmiGuild.',
};

const TAB_LABELS: Record<PassTab, string> = { ps5: 'PS5', racing: 'Racing', membership: 'Memberships' };

function faq(controllerPrice: number, memberships: PassOffer[], renewalsEnabled: boolean): [string, string][] {
  const hasMemberships = memberships.length > 0;
  const membershipQuestions: [string, string][] = [
    ['Can I combine a membership with a pass?', 'Use one benefit per booking.'],
    ['Which bookings can I use a membership for?', memberships.map(offer => (
      `${offer.name} covers eligible ${offer.id === 'guild-master' ? 'solo and squad' : 'solo'} PS5 bookings.`
    )).join(' ')],
  ];
  return [
  ['Can I use a pass on weekends?', `Hour passes work Monday to Friday, including public holidays.${hasMemberships ? ' Guild memberships work every day.' : ''}`],
  ['Can a PS5 pass be used on racing?', 'No. Bronze, Silver and Gold are for PS5 stations. Black and Apex are for racing simulators.'],
  ['Do unused hours roll over?', 'No. A pass ends 30 days after payment, and unused hours are not refunded.'],
  ...(hasMemberships ? membershipQuestions : []),
  ['Can friends play on my pass hours?', `A PS5 pass covers the station's time. Friends can join on extra controllers, charged separately${controllerPrice > 0 ? ` at ${formatCurrency(controllerPrice)} per controller per hour` : ''}.`],
  ['How does the daily deal work?', 'Each day one pass gets 35–50% off what its hours would cost at the walk-in rate. The deal ends at midnight IST, and checkout charges the price you see.'],
  ...(renewalsEnabled ? [['Is there a discount for renewing?', `Yes. Buy the same or a bigger pass within ${RENEWAL_WINDOW_DAYS} days of your pass ending, or when it has ${RENEWAL_LOW_HOURS} hours or fewer left, and get ${RENEWAL_DISCOUNT_PERCENT}% off the everyday price. Sign in to see it. It does not combine with the daily deal; you get whichever is cheaper.`] as [string, string]] : []),
  ['I bought a pass yesterday and it is on deal today. Can I get the difference?', 'No. Prices change daily, and earlier purchases are not adjusted.'],
  ['I paid but cannot see my pass.', 'Check My Passes, or tap Check status under Pass purchases. Do not pay again. Message the café with your purchase reference if it still does not appear.'],
  ];
}

function checkoutOffer(offer: PassOffer) {
  return { passType: offer.passType, name: offer.name, amountPaise: offer.price * 100,
    validityDays: offer.validityDays, anchor: offer.id, rules: passRules(offer) };
}

function PayAsYouGoCard({ rate, kind }: { rate: number; kind: 'ps5' | 'racing' }) {
  return <article className={styles.payg}>
    <div>
      <h3>Pay as you go</h3>
      <p>{kind === 'ps5' ? 'PS5' : 'Racing simulator'} · any day · no commitment</p>
    </div>
    <p className={styles.paygRate}>{formatCurrency(rate)}<span>/hr</span></p>
    <Link href="/book" className={styles.paygLink}>Book a session</Link>
  </article>;
}

function Comparison({ offers, tab }: { offers: PassOffer[]; tab: PassTab }) {
  const membership = tab === 'membership';
  const rows: [string, (offer: PassOffer) => string][] = membership ? [
    ['Price today', offer => `${formatCurrency(offer.price)} / ${offer.validityDays} days`],
    ['Solo PS5 bookings', offer => `${offer.discountPercent}% off`],
    ['Squad PS5 bookings', offer => offer.id === 'guild-master' ? `${offer.discountPercent}% off` : 'Not included'],
    ['When', () => 'Every day'],
    ['Racing simulators', () => 'Not included'],
    ['With an hour pass', () => 'Cannot be combined'],
  ] : [
    ['Price today', offer => formatCurrency(offer.price)],
    ['Hours', offer => `${offer.hours} hours`],
    ['Per hour if fully used', offer => `${formatCurrency(offer.perHour ?? 0)}/hr`],
    ['When', () => 'Mon–Fri, 30 days'],
    ['Saving if fully used', offer => offer.savings === null ? '—' : `${formatCurrency(offer.savings)} vs pay-as-you-go`],
  ];
  return <div className={styles.compare}>
    <h3>Compare {membership ? 'memberships' : `${TAB_LABELS[tab]} passes`}</h3>
    <div className={styles.compareScroll} role="region" aria-label={`Compare ${TAB_LABELS[tab]} plans`} tabIndex={0}>
      <table>
        <thead><tr><th scope="col">Plan</th>{offers.map(offer => <th key={offer.id} scope="col"><a href={`#${offer.id}`}>{offer.name.replace(/ Pass$/, '')}</a></th>)}</tr></thead>
        <tbody>{rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th>
          {offers.map(offer => <td key={offer.id}>{value(offer)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </div>;
}

/** What a month of solo PS5 costs each way, so a regular can choose between a pass and Guild Hero on one screen. */
function MonthlyCost({ offers, rate }: { offers: PassOffer[]; rate: number }) {
  const hero = offers.find(offer => offer.id === 'guild-hero' && offer.isActive && offer.perHour !== null);
  const passes = offers.filter(offer => offer.kind === 'ps5' && offer.hours !== null);
  if (!hero || !passes.length) return null;
  const bestPass = (hours: number) => passes
    .map(offer => ({ offer, cost: offer.price + Math.max(0, hours - offer.hours!) * rate }))
    .sort((a, b) => a.cost - b.cost)[0];
  return <div className={styles.compare}>
    <h3>Which is cheaper for solo PS5?</h3>
    <div className={styles.compareScroll} role="region" aria-label="Monthly cost for solo PS5" tabIndex={0}>
      <table>
        <thead><tr><th scope="col">Hours in 30 days</th><th scope="col">Pay-as-you-go</th><th scope="col">{hero.name}</th><th scope="col">Best PS5 pass</th></tr></thead>
        <tbody>{[10, 20, 30].map(hours => {
          const pass = bestPass(hours);
          return <tr key={hours}>
            <th scope="row">{hours} hours</th>
            <td>{formatCurrency(hours * rate)}</td>
            <td>{formatCurrency(hero.price + hours * hero.perHour!)}</td>
            <td>{formatCurrency(pass.cost)} <span className={styles.muted}>({pass.offer.name})</span></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className={styles.muted}>{hero.name} counts every day; hour passes count Monday to Friday only. Extra controllers are charged separately.</p>
  </div>;
}

function Panel({ tab, offers, rates }: { tab: PassTab; offers: PassOffer[]; rates: PayAsYouGoRates }) {
  const plans = offers.filter(offer => offer.kind === tab);
  const rate = tab === 'membership' ? null : rates[tab];
  const lowest = lowestHourPassId(plans);
  return <>
    {rate !== null && tab !== 'membership' && <PayAsYouGoCard rate={rate} kind={tab} />}
    <div className={styles.grid}>
      {plans.map(offer => <div key={offer.id} id={offer.id} className={styles.anchor}>
        <PassPlanCard offer={offer} tag={offer.id === lowest ? 'Lowest everyday ₹/hr' : undefined}
          action={<BuyPassButton offer={checkoutOffer(offer)} />} />
      </div>)}
    </div>
    <Comparison offers={plans} tab={tab} />
    {tab === 'membership' && rates.ps5 !== null && <MonthlyCost offers={offers} rate={rates.ps5} />}
  </>;
}

export default async function PassesPage({ searchParams }: {
  searchParams: Promise<{ purchase?: string | string[]; select?: string | string[]; pay?: string | string[]; quote?: string | string[] }>;
}) {
  const now = new Date();
  const [plans, rates, session, salesAvailable, query] = await Promise.all([
    loadCachedGuildMembershipPlans(), loadCachedPayAsYouGoRates(), auth(), passSalesAvailable(), searchParams,
  ]);
  const pricing = await loadPassPricing({ db: prisma, plans, rates, now });
  const { settings, deal } = pricing;
  // A signed-in customer whose pass is ending sees their renewal price; checkout charges the same.
  const userId = session?.user?.id;
  const renewalsEnabled = renewalDiscountEnabled(settings[RENEWAL_DISCOUNT_ENABLED_KEY]);
  const renewable = renewalsEnabled && userId ? await loadRenewablePasses(prisma, userId, now).catch(error => {
    console.error('[passes] Renewal prices unavailable:', error);
    return [];
  }) : [];
  const activeOffers = pricing.offers.filter(offer => offer.isActive);
  const offers = applyRenewalPrices(activeOffers, renewalPrices(activeOffers, renewable, now), rates);
  const memberships = offers.filter(offer => offer.kind === 'membership');
  const dealOffer = offers.find(offer => offer.id === deal?.id);
  const selection = typeof query.select === 'string' ? query.select : undefined;
  const selectedOffer = offers.find(offer => offer.passType === selection || offer.id === selection);
  const purchaseId = typeof query.purchase === 'string' && /^[0-9a-f-]{36}$/i.test(query.purchase) ? query.purchase : undefined;
  const controllerPrice = Math.max(0, Number(settings.controller_price) || 0);
  const quoted = typeof query.quote === 'string' ? Number(query.quote) : NaN;
  const autoPayQuote = query.pay === '1' && Number.isSafeInteger(quoted) && quoted > 0 ? quoted : undefined;
  const tabs = PASS_TABS.filter(tab => tab !== 'membership' || memberships.length > 0).map(tab => ({
    id: tab,
    label: TAB_LABELS[tab],
    offerIds: offers.filter(offer => offer.kind === tab).map(offer => offer.id),
    content: <Panel tab={tab} offers={offers} rates={rates} />,
  }));

  return <div className={`${theme.theme} ${styles.page}`}>
    <header className={`container ${styles.pageHeader}`}>
      <Link href="/" className={styles.backHome} prefetch={false}><ArrowLeft size={18} aria-hidden="true" /> Back to home</Link>
      <p className={styles.eyebrow}>{memberships.length ? 'Monthly passes & memberships' : 'Monthly passes'}</p>
      <h1>Pick how you play.</h1>
      <p className={styles.lede}>{memberships.length ? 'Prepaid weekday hours, or memberships with 50% off PS5 bookings.' : 'Prepaid weekday hours for PS5 and racing.'} One payment, no auto-renewal.</p>
    </header>
    <PassCheckout offers={offers.map(checkoutOffer)} initialSalesAvailable={salesAvailable} signedIn={Boolean(session?.user?.id)}
      selectedType={selectedOffer?.passType} autoPayQuote={autoPayQuote} returnPurchaseId={purchaseId}>
      <div className={`container ${styles.content}`}>
        {/* Hidden when this customer's renewal price on the same pass is cheaper; their card shows that price. */}
        {deal && dealOffer && !dealOffer.renewal && <DailyPassDealCard deal={deal} walkInRate={walkInRateFor(deal.offer, rates)} titleId="today-pass-title"
          serverNow={now.getTime()} action={<BuyPassButton offer={checkoutOffer(dealOffer)} />} />}
        {settings[PASS_FINDER_SETTING_KEY] === 'true' && <PassFinder offers={offers} rates={rates} controllerPrice={controllerPrice} />}
        <PassTabs tabs={tabs} initialTab={selectedOffer?.kind ?? deal?.offer.kind ?? 'ps5'} />
        <section className={styles.faq} aria-labelledby="pass-faq-title">
          <h2 id="pass-faq-title">Questions</h2>
          <dl>{faq(controllerPrice, memberships, renewalsEnabled).map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
          <p className={styles.footnote}>
            Pay-as-you-go is the lowest current hourly rate for that station type. Extra controllers are charged separately.{' '}
            <Link href="/passes/terms">Purchase and refund terms</Link> · <a href={CAFE_WHATSAPP_HREF}>Message the café</a>
          </p>
        </section>
      </div>
    </PassCheckout>
  </div>;
}
