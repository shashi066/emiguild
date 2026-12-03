import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Prisma } from '@prisma/client';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { passOnlineSalesPaused } from '@/lib/pass-payments/store';
import { providerCanStartSales } from '@/lib/pass-payments/provider';
import { PaymentSalesControl } from './PaymentSalesControl';
import styles from './payments.module.css';

const pageSize = 25;
const statuses: Record<string, string> = {
  REVIEW: 'Needs staff review',
  CREATING: 'Creating',
  ORDER_REQUESTED: 'Link requested',
  PENDING: 'Awaiting payment',
  FULFILLED: 'Fulfilled',
  NEEDS_REVIEW: 'Payment needs review',
  REFUNDED: 'Refunded',
  FAILED: 'Failed',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
};
const reviewReasons: Record<string, string> = {
  ACCOUNT_MISSING: 'Customer account is unavailable. Review refund with Razorpay.',
  MEMBERSHIP_ACTIVE: 'Customer already had an active membership when the payment cleared.',
  PASS_UNAVAILABLE: 'The purchased pass could not be issued.',
  PARTIAL_REFUND: 'Razorpay processed a partial refund. Review the linked pass and bookings.',
  REFUNDED_PASS_ISSUED: 'Razorpay refunded a purchase with an issued pass. The pass was revoked; check any hours already used.',
  PAYMENT_DISPUTED: 'The customer raised a dispute or chargeback. Respond in Razorpay and decide whether to revoke the pass.',
  RENEWAL_ALREADY_USED: 'An older renewal link was paid after the customer had already renewed this pass. Refund it in Razorpay, or issue the pass in Admin → Passes.',
};
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function istDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const midnightUtc = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(+midnightUtc) || midnightUtc.toISOString().slice(0, 10) !== value) return;
  return new Date(`${value}T00:00:00+05:30`);
}

export default async function AdminPaymentsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user.id || session.user.role !== 'ADMIN') redirect('/');
  const admin = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (admin?.role !== 'ADMIN') redirect('/');

  const params = await searchParams;
  const field = (key: string) => {
    const value = params[key];
    return typeof value === 'string' ? value : '';
  };
  const configuredMode = process.env.RAZORPAY_MODE === 'live' ? 'live' : 'test';
  const requestedMode = field('mode');
  const mode = requestedMode === 'test' || requestedMode === 'live' ? requestedMode : configuredMode;
  const requestedStatus = field('status');
  const status = Object.hasOwn(statuses, requestedStatus) ? requestedStatus : '';
  const query = field('q').trim().slice(0, 120);
  const from = field('from');
  const to = field('to');
  const start = istDate(from);
  const lastDay = istDate(to);
  const invalidRange = Boolean((from && !start) || (to && !lastDay) || (start && lastDay && start > lastDay));
  const end = lastDay && new Date(+lastDay + 86_400_000);
  const page = /^\d{1,4}$/.test(field('page')) ? Math.max(1, Number(field('page'))) : 1;
  const matchingUsers = query ? await prisma.user.findMany({
    where: { OR: [{ email: { contains: query.toLowerCase() } }, { name: { contains: query } }] },
    select: { id: true },
    take: 101,
  }) : [];
  const searchTooBroad = matchingUsers.length > 100;
  const where: Prisma.PassPurchaseWhereInput = {
    mode,
    ...(status === 'REVIEW' ? { reviewReason: { not: null } } : status ? { status } : {}),
    ...(!invalidRange && (start || end) ? { createdAt: { gte: start, lt: end } } : {}),
    ...(query ? { OR: [
      { id: { contains: query } }, { linkId: { contains: query } }, { orderId: { contains: query } },
      { paymentId: { contains: query } }, { passId: { contains: query } },
      { userId: { in: matchingUsers.map(user => user.id) } },
    ] } : {}),
  };
  const [purchases, counts, paused] = await Promise.all([
    searchTooBroad || invalidRange ? [] :
    prisma.passPurchase.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    }),
    searchTooBroad || invalidRange ? [0, 0, 0] : Promise.all([
      prisma.passPurchase.count({ where }),
      prisma.passPurchase.count({ where: { AND: [where, { status: 'FULFILLED' }] } }),
      prisma.passPurchase.count({ where: { AND: [where, { OR: [{ reviewReason: { not: null } }, { status: 'ORDER_REQUESTED' }] }] } }),
    ]),
    passOnlineSalesPaused(),
  ]);
  const rows = purchases.slice(0, pageSize);
  const [users, passes] = rows.length ? await Promise.all([
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map(row => row.userId))] } }, select: { id: true, name: true, email: true } }),
    prisma.userPass.findMany({ where: { id: { in: rows.flatMap(row => row.passId ? [row.passId] : []) } }, select: { id: true, status: true, usedHours: true } }),
  ]) : [[], []];
  const usersById = new Map(users.map(user => [user.id, user]));
  const passesById = new Map(passes.map(pass => [pass.id, pass]));

  function pageLink(changes: Record<string, string> = {}) {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries({ mode, status, q: query, from, to, ...changes })) {
      if (value) next.set(key, value);
    }
    return `/admin/payments?${next}`;
  }

  return <div className={styles.page}>
    <header className={styles.heading}>
      <h1>Pass payments</h1>
      <p>Review Razorpay purchases, refunds, and pass delivery.</p>
    </header>
    <nav className={styles.modes} aria-label="Payment environment">
      {(['live', 'test'] as const).map(option => <Link key={option} href={pageLink({ mode: option })}
        className={`btn btn-sm ${mode === option ? 'btn-primary' : 'btn-ghost'}`} aria-current={mode === option ? 'page' : undefined}>
        {option === 'live' ? 'Live' : 'Test'}
      </Link>)}
    </nav>
    <form className={`card ${styles.filters}`} action="/admin/payments">
      <input type="hidden" name="mode" value={mode} />
      <label className="form-label" style={{ margin: 0 }}>Customer or reference
        <input className="form-input" name="q" maxLength={120} defaultValue={query} placeholder="Name, email, or payment ID" />
      </label>
      <label className="form-label" style={{ margin: 0 }}>Status
        <select className="form-input" name="status" defaultValue={status}>
          <option value="">All statuses</option>
          {Object.entries(statuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
      <label className="form-label" style={{ margin: 0 }}>From (IST)<input className="form-input" type="date" name="from" defaultValue={from} /></label>
      <label className="form-label" style={{ margin: 0 }}>To (IST)<input className="form-input" type="date" name="to" defaultValue={to} /></label>
      <button className="btn btn-ghost" type="submit">Apply filters</button>
      <Link className="btn btn-ghost" href={`/admin/payments?mode=${mode}`}>Clear filters</Link>
    </form>
    {invalidRange ? <p role="status">Choose a valid date range.</p> : searchTooBroad ? <p role="status">More than 100 customers match. Try a full email address or payment reference.</p> : <>
    <dl className={styles.stats}>
      {['Matching purchases', 'Fulfilled', 'Need attention'].map((label, index) => <div className="card" key={label}><dt>{label}</dt><dd>{counts[index]}</dd></div>)}
    </dl>
    <section className={`card ${styles.records}`} aria-labelledby="purchase-records">
    <div className={styles.recordsHeader}><h2 id="purchase-records">Purchase records</h2><Link href="/admin/passes" className="btn btn-ghost btn-sm">Manage passes</Link></div>
    {rows.length === 0 ? <p>No {mode} purchases match these filters.</p> : <div className="table-wrapper">
      <table className="table">
        <caption className="sr-only">Pass purchase payment records</caption>
        <thead><tr>
          <th scope="col">Purchase</th><th scope="col">Customer</th><th scope="col">Amount</th>
          <th scope="col">Status</th><th scope="col">Razorpay references</th><th scope="col">Issued pass</th>
        </tr></thead>
        <tbody>{rows.map(row => {
          const user = usersById.get(row.userId);
          const pass = row.passId ? passesById.get(row.passId) : null;
          return <tr key={row.id}>
            <td><strong>{row.label}</strong><br />{dateTime.format(row.createdAt)}<br /><small>{row.mode.toUpperCase()} · {row.id}</small></td>
            <td>{user?.name ?? 'Unavailable account'}<br /><small>{user?.email ?? row.userId}</small></td>
            <td>{money.format(row.amountPaise / 100)}{row.refundedPaise > 0 && <><br /><small>{money.format(row.refundedPaise / 100)} refunded</small></>}</td>
            <td>{statuses[row.status] ?? row.status}{row.reviewReason && <><br /><small>{reviewReasons[row.reviewReason] ?? row.reviewReason}</small></>}</td>
            <td>{row.linkId || row.orderId || row.paymentId ? <>
              {row.linkId && <div><code>{row.linkId}</code></div>}
              {row.orderId && <div><code>{row.orderId}</code></div>}
              {row.paymentId && <div><code>{row.paymentId}</code></div>}
            </> : '—'}</td>
            <td>{row.passId ? <><code>{row.passId}</code><br /><small>{pass ? `${pass.status} · ${pass.usedHours}h used` : 'Pass record unavailable'}</small></> : '—'}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {(page > 1 || purchases.length > pageSize) && <nav aria-label="Payment records pages" style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '16px' }}>
      {page > 1 && <Link className="btn btn-ghost btn-sm" href={pageLink({ page: String(page - 1) })}>Previous</Link>}
      <span>Page {page}</span>
      {purchases.length > pageSize && <Link className="btn btn-ghost btn-sm" href={pageLink({ page: String(page + 1) })}>Next</Link>}
    </nav>}
    </section></>}
    <PaymentSalesControl paused={paused} providerConfigured={providerCanStartSales()} configuredMode={configuredMode} viewingMode={mode} />
    <details className={`card ${styles.help}`}>
      <summary>How to resolve payment issues</summary>
      <p>Compare the purchase and payment references in the matching Razorpay environment. If a link request is unconfirmed, check its reference before retrying.</p>
      <p>Process refunds in Razorpay. After the signed refund event appears here, review the issued pass and bookings in Manage passes.</p>
    </details>
  </div>;
}
