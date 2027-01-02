import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { getIstDateKey } from '../../lib/armory-clock';
import { GUILD_PLAN_SETTING_KEY } from '../../lib/guild-membership';
import { PASS_DEAL_DAY_PREFIX, PASS_DEAL_ENABLED_KEY, PASS_DEAL_POOL_KEY } from '../../lib/pass-deal';
import type { PaymentLink, ProviderPayment } from '../../lib/pass-payments/provider';

const origin = 'http://localhost:3000';
const secret = 'isolated-payment-test';
const bronze = { passType: 'BRONZE', amountPaise: 129900 };
const hero = { passType: 'GUILD_HERO', amountPaise: 49900 };

class RazorpayFixture {
  readonly links = new Map<string, PaymentLink>();
  readonly payments = new Map<string, ProviderPayment>();
  createCount = 0;
  loseNextResponse = false;
  failCancellation = false;

  linkFor(reference: string) {
    const link = Array.from(this.links.values()).find(link => link.reference_id === reference);
    assert.ok(link, `Missing test payment link for ${reference}`);
    return link;
  }

  paymentFor(reference: string, status: 'authorized' | 'captured' | 'refunded' = 'captured', refunded = 0) {
    const link = this.linkFor(reference);
    const suffix = link.id.slice(6);
    const payment: ProviderPayment = {
      id: `pay_${suffix}`, order_id: `order_${suffix}`, amount: link.amount, currency: link.currency,
      status, amount_refunded: refunded,
    };
    this.payments.set(payment.id, payment);
    link.order_id = payment.order_id;
    link.status = status === 'authorized' ? 'created' : 'paid';
    link.amount_paid = status === 'authorized' ? 0 : payment.amount;
    link.payments = [{ payment_id: payment.id, status: status === 'refunded' ? 'captured' : status }];
    return payment;
  }

  fetch: typeof fetch = async (resource, init) => {
    const url = new URL(resource instanceof Request ? resource.url : resource);
    assert.equal(url.origin, 'https://api.razorpay.com');
    const [, , collection, id, action] = url.pathname.split('/');
    if (collection === 'payment_links' && !id && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      const callback = new URL(body.callback_url);
      assert.equal(callback.origin, origin);
      assert.equal(callback.pathname, '/api/payments/passes/return');
      assert.equal(callback.searchParams.get('purchase'), body.reference_id);
      assert.equal(body.accept_partial, false);
      assert.equal(body.currency, 'INR');
      assert.ok(!Array.from(this.links.values()).some(link => link.reference_id === body.reference_id), 'Razorpay link creation raced or reused a reference');
      const sequence = ++this.createCount;
      const link: PaymentLink = {
        id: `plink_test${sequence}`, reference_id: body.reference_id, amount: body.amount, currency: body.currency,
        accept_partial: false, status: 'created', amount_paid: 0, short_url: `https://rzp.io/test${sequence}`, expire_by: body.expire_by,
      };
      this.links.set(link.id, link);
      if (this.loseNextResponse) {
        this.loseNextResponse = false;
        throw new Error('Provider created the link but the response was lost');
      }
      return Response.json(link);
    }
    if (collection === 'payment_links' && !id) {
      const reference = url.searchParams.get('reference_id');
      const payment = url.searchParams.get('payment_id');
      return Response.json({ payment_links: Array.from(this.links.values()).filter(link => link.reference_id === reference || link.payments?.some(entry => entry.payment_id === payment)) });
    }
    if (collection === 'payment_links' && id) {
      const link = this.links.get(id);
      if (!link) return Response.json({}, { status: 404 });
      if (action === 'cancel') {
        assert.equal(init?.method, 'POST');
        if (link.status !== 'created' || this.failCancellation) return Response.json({}, { status: 409 });
        link.status = 'cancelled';
      }
      return Response.json(link);
    }
    if (collection === 'payments' && id) {
      const payment = this.payments.get(id);
      return payment ? Response.json(payment) : Response.json({}, { status: 404 });
    }
    assert.fail(`Unexpected provider request: ${url.pathname}`);
  };
}

test('pass checkout reconciles captured Razorpay payments on an isolated SQLite database', async t => {
  const dir = mkdtempSync(resolve('prisma', 'pass-test-'));
  const dbFile = join(dir, 'passes.db');
  const env = {
    DATABASE_URL: `file:./${basename(dir)}/passes.db`,
    RAZORPAY_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: secret,
    RAZORPAY_WEBHOOK_SECRET: secret, AUTH_URL: origin, VERCEL_ENV: 'preview',
  };
  const previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const provider = new RazorpayFixture();
  const originalFetch = globalThis.fetch;
  let disconnect: (() => Promise<void>) | undefined;
  t.after(async () => {
    try {
      await disconnect?.();
      rmSync(dir, { recursive: true, force: true });
    } finally {
      globalThis.fetch = originalFetch;
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  Object.assign(process.env, env);
  globalThis.fetch = provider.fetch;

  // The Windows Prisma engine can open an empty file even when automatic database creation fails.
  writeFileSync(dbFile, '');
  execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'db', 'push', '--schema', 'prisma/schema.prisma', '--skip-generate']);
  const { prisma } = await import('../../lib/prisma');
  disconnect = () => prisma.$disconnect();

  const { startPassCheckout, controlPassCheckout } = await import('../../lib/pass-payments/checkout');
  const { assignGuildMembership } = await import('../../lib/guild-membership-server');
  const { getPassPurchase, PASS_ONLINE_SALES_PAUSED, reservePassPurchase } = await import('../../lib/pass-payments/store');
  const { POST: deliverWebhook } = await import('../../app/api/payments/razorpay/webhook/route');
  const account = (name: string) => prisma.user.create({ data: { name, email: `${randomUUID()}@example.test`, password: 'test-only' } });
  const status = (id: string) => prisma.passPurchase.findUniqueOrThrow({ where: { id } });
  const passes = (userId: string) => prisma.userPass.findMany({ where: { userId } });
  const setPaused = (paused: boolean) => prisma.setting.upsert({ where: { key: PASS_ONLINE_SALES_PAUSED }, create: { key: PASS_ONLINE_SALES_PAUSED, value: String(paused) }, update: { value: String(paused) } });
  const setSetting = (key: string, value: string) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  // Pins today's deal to Guild Hero at 30% off its ₹555 list price (₹388), so quotes are deterministic.
  const setHeroPromo = async (enabled: boolean) => {
    await setSetting(PASS_DEAL_ENABLED_KEY, String(enabled));
    await setSetting(PASS_DEAL_POOL_KEY, JSON.stringify(['guild-hero']));
    await setSetting(`${PASS_DEAL_DAY_PREFIX}${getIstDateKey()}`, JSON.stringify({ id: 'guild-hero', percent: 30, price: 388 }));
  };
  await setPaused(false);
  await setHeroPromo(false);

  function webhook(event: 'payment_link.paid' | 'payment.captured' | 'refund.processed' | 'payment.dispute.created', paymentId: string, eventId: string, linkId?: string, signed = true) {
    const body = JSON.stringify({ event, payload: event === 'refund.processed' ? { refund: { entity: { payment_id: paymentId } } } : {
      payment: { entity: { id: paymentId } }, ...(linkId ? { payment_link: { entity: { id: linkId } } } : {}),
    } });
    const signature = createHmac('sha256', signed ? secret : 'invalid-secret').update(body).digest('hex');
    return deliverWebhook(new Request(`${origin}/api/payments/razorpay/webhook`, { method: 'POST', body, headers: {
      'x-razorpay-signature': signature, 'x-razorpay-event-id': eventId,
    } }));
  }

  await t.test('requires a fresh amount, verifies ownership, and grants exactly once under payment races', async () => {
    const buyer = await account('Bronze buyer');
    const stranger = await account('Other account');
    await assert.rejects(startPassCheckout(buyer.id, { ...bronze, amountPaise: 100 }), { code: 'PRICE_CHANGED', amountPaise: bronze.amountPaise });
    assert.equal(await prisma.passPurchase.count(), 0);
    const checkout = await startPassCheckout(buyer.id, bronze);
    const id = checkout.purchase.id;
    assert.equal(checkout.purchase.status, 'PENDING');
    assert.match(checkout.url ?? '', /^https:\/\/rzp\.io\//);
    assert.equal(await getPassPurchase(stranger.id, 'test', id), null);
    assert.equal(await getPassPurchase(buyer.id, 'live', id), null);
    await assert.rejects(controlPassCheckout(stranger.id, id, 'resume'), { code: 'PURCHASE_NOT_FOUND' });
    assert.equal((await controlPassCheckout(buyer.id, id, 'recheck')).purchase.status, 'PENDING');
    assert.equal((await passes(buyer.id)).length, 0);
    const payment = provider.paymentFor(id, 'authorized');
    const linkId = provider.linkFor(id).id;
    assert.equal((await webhook('payment.captured', payment.id, 'bad-signature', undefined, false)).status, 400);
    assert.equal((await controlPassCheckout(buyer.id, id, 'recheck')).purchase.status, 'PENDING');
    assert.equal((await passes(buyer.id)).length, 0);

    provider.paymentFor(id);
    const results = await Promise.all([
      webhook('payment_link.paid', payment.id, 'link-paid', linkId),
      webhook('payment_link.paid', payment.id, 'link-paid', linkId),
      controlPassCheckout(buyer.id, id, 'recheck'),
    ]);
    assert.equal(results[0].status, 200);
    assert.equal(results[1].status, 200);
    assert.equal(results[2].purchase.status, 'FULFILLED');
    assert.equal((await webhook('payment.captured', payment.id, 'separate-capture')).status, 200);
    const issued = await passes(buyer.id);
    assert.equal(issued.length, 1);
    assert.equal(issued[0].totalHours, 10);
    assert.equal(issued[0].price, 1299);
    assert.equal(issued[0].expiresAt.getTime() - issued[0].purchasedAt.getTime(), 30 * 86400000);
    assert.equal((await status(id)).passId, issued[0].id);
    assert.equal(await prisma.passPaymentEvent.count({ where: { purchaseId: id } }), 2);

    provider.paymentFor(id, 'captured', 1000);
    provider.links.delete(linkId); // Once matched, refunds can reconcile by the stored payment and order IDs.
    assert.equal((await webhook('refund.processed', payment.id, 'partial-refund')).status, 200);
    assert.equal((await status(id)).status, 'NEEDS_REVIEW');
    assert.equal((await status(id)).refundedPaise, 1000);
    provider.payments.set(payment.id, { ...payment, status: 'refunded', amount_refunded: bronze.amountPaise });
    assert.equal((await webhook('refund.processed', payment.id, 'full-refund')).status, 200);
    provider.payments.set(payment.id, { ...payment, status: 'captured' });
    assert.equal((await webhook('payment.captured', payment.id, 'out-of-order-capture')).status, 200);
    assert.equal((await status(id)).status, 'REFUNDED');
    assert.equal((await passes(buyer.id))[0].status, 'REVOKED', 'a fully refunded pass stops working');
  });

  await t.test('a dispute on a paid pass holds the purchase for staff without revoking the pass', async () => {
    const buyer = await account('Disputing buyer');
    const { purchase } = await startPassCheckout(buyer.id, bronze);
    const payment = provider.paymentFor(purchase.id);
    assert.equal((await webhook('payment.captured', payment.id, 'dispute-capture')).status, 200);
    assert.equal((await status(purchase.id)).status, 'FULFILLED');
    assert.equal((await webhook('payment.dispute.created', payment.id, 'dispute-opened')).status, 200);
    assert.equal((await webhook('payment.dispute.created', payment.id, 'dispute-opened')).status, 200);
    const held = await status(purchase.id);
    assert.equal(held.status, 'NEEDS_REVIEW');
    assert.equal(held.reviewReason, 'PAYMENT_DISPUTED');
    assert.equal((await passes(buyer.id))[0].status, 'ACTIVE');
    assert.equal(await prisma.passPaymentEvent.count({ where: { purchaseId: purchase.id, kind: 'payment.dispute.created' } }), 1);
    assert.equal((await webhook('payment.dispute.created', 'pay_unrelatedapp00', 'other-app-dispute')).status, 200);
  });

  await t.test('recovers a lost link by reference and releases it only after provider cancellation', async () => {
    const buyer = await account('Retry buyer');
    const previousCreates = provider.createCount;
    provider.loseNextResponse = true;
    await assert.rejects(startPassCheckout(buyer.id, bronze), { code: 'RAZORPAY_UNCONFIRMED' });
    const reserved = await prisma.passPurchase.findFirstOrThrow({ where: { userId: buyer.id } });
    assert.equal(reserved.status, 'ORDER_REQUESTED');
    assert.equal(reserved.linkId, null);
    const resumed = await controlPassCheckout(buyer.id, reserved.id, 'resume');
    assert.equal(resumed.purchase.status, 'PENDING');
    assert.equal(provider.createCount, previousCreates + 1);
    assert.equal(resumed.url, provider.linkFor(reserved.id).short_url);
    await assert.rejects(startPassCheckout(buyer.id, hero), { code: 'CHECKOUT_OPEN' });

    provider.failCancellation = true;
    try {
      await assert.rejects(controlPassCheckout(buyer.id, reserved.id, 'cancel'), { code: 'PAYMENT_PENDING' });
    } finally {
      provider.failCancellation = false;
    }
    assert.equal((await status(reserved.id)).status, 'PENDING');
    assert.equal((await controlPassCheckout(buyer.id, reserved.id, 'cancel')).purchase.status, 'CANCELLED');
    assert.equal((await status(reserved.id)).openKey, null);
    assert.notEqual((await startPassCheckout(buyer.id, hero)).purchase.id, reserved.id);
  });

  await t.test('concurrent checkouts share one reservation and provider-confirmed expiry releases it', async () => {
    const buyer = await account('Concurrent buyer');
    const previousCreates = provider.createCount;
    const attempts = await Promise.allSettled([startPassCheckout(buyer.id, bronze), startPassCheckout(buyer.id, bronze)]);
    assert.ok(attempts.some(attempt => attempt.status === 'fulfilled' && attempt.value.url));
    const rows = await prisma.passPurchase.findMany({ where: { userId: buyer.id } });
    assert.equal(rows.length, 1);
    assert.equal(provider.createCount, previousCreates + 1);
    const id = rows[0].id;
    provider.linkFor(id).expire_by = Math.floor(Date.now() / 1000) - 10;
    const overdue = await controlPassCheckout(buyer.id, id, 'recheck');
    assert.equal(overdue.purchase.status, 'PENDING');
    assert.notEqual((await status(id)).openKey, null);
    provider.linkFor(id).status = 'expired';
    assert.equal((await controlPassCheckout(buyer.id, id, 'recheck')).purchase.status, 'EXPIRED');
    assert.notEqual((await startPassCheckout(buyer.id, bronze)).purchase.id, id);
    assert.equal((await passes(buyer.id)).length, 0);
  });

  await t.test('reconciles a paid membership conflict while sales are paused', async () => {
    const buyer = await account('Membership buyer');
    const { purchase } = await startPassCheckout(buyer.id, hero);
    const manual = await assignGuildMembership({ userId: buyer.id, passType: 'GUILD_MASTER', price: 999, validityDays: 30 });
    assert.ok(manual.pass);
    await setPaused(true);
    try {
      await assert.rejects(startPassCheckout(buyer.id, bronze), { code: 'PASS_SALES_PAUSED' });
      const payment = provider.paymentFor(purchase.id);
      assert.equal((await webhook('payment.captured', payment.id, 'membership-conflict')).status, 200);
      const row = await status(purchase.id);
      assert.equal(row.status, 'NEEDS_REVIEW');
      assert.equal(row.reviewReason, 'MEMBERSHIP_ACTIVE');
      assert.equal(row.passId, null);
      assert.deepEqual((await passes(buyer.id)).map(pass => pass.id), [manual.pass.id]);
    } finally {
      await setPaused(false);
    }
    await assert.rejects(startPassCheckout(buyer.id, hero), { code: 'MEMBERSHIP_ACTIVE' });
  });

  await t.test('hiding a membership closes unlinked quotes and honours links already issued', async () => {
    const creatingBuyer = await account('Reserved membership buyer');
    const retryBuyer = await account('Interrupted membership buyer');
    const linkedBuyer = await account('Linked membership buyer');
    const freshBuyer = await account('New membership buyer');
    const creating = await reservePassPurchase({ userId: creatingBuyer.id, mode: 'test', ...hero });
    const retry = await reservePassPurchase({ userId: retryBuyer.id, mode: 'test', ...hero });
    await prisma.passPurchase.update({ where: { id: retry.id }, data: {
      status: 'ORDER_REQUESTED', updatedAt: new Date(Date.now() - 180_000),
    } });
    const linked = await startPassCheckout(linkedBuyer.id, hero);
    const linksBeforeHide = provider.createCount;

    await setSetting(GUILD_PLAN_SETTING_KEY, JSON.stringify({ GUILD_HERO: { isActive: false } }));
    try {
      await assert.rejects(startPassCheckout(freshBuyer.id, hero), { code: 'PASS_UNAVAILABLE' });
      await assert.rejects(startPassCheckout(creatingBuyer.id, hero), { code: 'PASS_UNAVAILABLE' });
      await assert.rejects(controlPassCheckout(retryBuyer.id, retry.id, 'resume'), { code: 'PASS_UNAVAILABLE' });
      for (const id of [creating.id, retry.id]) {
        const row = await status(id);
        assert.deepEqual([row.status, row.openKey, row.linkId], ['CANCELLED', null, null]);
      }
      assert.equal((await controlPassCheckout(linkedBuyer.id, linked.purchase.id, 'resume')).url, linked.url);
      const payment = provider.paymentFor(linked.purchase.id);
      assert.equal((await webhook('payment.captured', payment.id, 'hidden-hero-captured')).status, 200);
      assert.equal((await status(linked.purchase.id)).status, 'FULFILLED');
      assert.deepEqual((await passes(linkedBuyer.id)).map(pass => pass.passType), ['GUILD_HERO']);
      assert.equal(provider.createCount, linksBeforeHide);
      assert.equal((await startPassCheckout(creatingBuyer.id, bronze)).purchase.status, 'PENDING');
    } finally {
      await prisma.setting.delete({ where: { key: GUILD_PLAN_SETTING_KEY } });
    }
  });

  await t.test('a configured hour pass price sets the new Razorpay amount and preserves existing orders', async () => {
    const previousBuyer = await account('Existing quote');
    const existing = await startPassCheckout(previousBuyer.id, bronze);
    await prisma.setting.create({ data: { key: 'hour_pass_price_BRONZE', value: '1199' } });
    try {
      const buyer = await account('Discount buyer');
      await assert.rejects(startPassCheckout(buyer.id, bronze), { code: 'PRICE_CHANGED', amountPaise: 119900 });
      const discounted = await startPassCheckout(buyer.id, { ...bronze, amountPaise: 119900 });
      assert.equal(provider.linkFor(discounted.purchase.id).amount, 119900);
      assert.equal((await status(existing.purchase.id)).amountPaise, 129900);
    } finally {
      await prisma.setting.delete({ where: { key: 'hour_pass_price_BRONZE' } });
    }
  });

  await t.test('the daily Hero deal grants a membership at the Razorpay amount and preserves earlier quotes', async () => {
    const previousBuyer = await account('Existing Hero buyer');
    const previous = await startPassCheckout(previousBuyer.id, hero);
    const buyer = await account('Daily Hero buyer');
    const dailyHero = { ...hero, amountPaise: 38800 };

    await setHeroPromo(true);
    try {
      await assert.rejects(startPassCheckout(buyer.id, hero), { code: 'PRICE_CHANGED', amountPaise: dailyHero.amountPaise });
      await assert.rejects(startPassCheckout(previousBuyer.id, dailyHero), { code: 'PRICE_CHANGED', amountPaise: hero.amountPaise });
      const resumed = await controlPassCheckout(previousBuyer.id, previous.purchase.id, 'resume');
      assert.equal(resumed.purchase.amountPaise, hero.amountPaise);
      assert.equal(provider.linkFor(previous.purchase.id).amount, hero.amountPaise);

      const { purchase } = await startPassCheckout(buyer.id, dailyHero);
      assert.equal(purchase.amountPaise, dailyHero.amountPaise);
      assert.equal(provider.linkFor(purchase.id).amount, dailyHero.amountPaise);

      const payment = provider.paymentFor(purchase.id);
      assert.equal((await webhook('payment.captured', payment.id, 'daily-hero-captured')).status, 200);
      const issued = await passes(buyer.id);
      assert.equal(issued.length, 1);
      assert.equal(issued[0].passType, 'GUILD_HERO');
      assert.equal(issued[0].price, 388);
      const row = await status(purchase.id);
      assert.equal(row.status, 'FULFILLED');
      assert.equal(row.passId, issued[0].id);
    } finally {
      await setHeroPromo(false);
    }
  });

  await t.test('a renewal is 10% off everyday, once per paid pass, and only into the same or a bigger pass', async () => {
    const day = 24 * 60 * 60 * 1000;
    const silver = { passType: 'SILVER', amountPaise: 229900 };
    const renewal = { ...silver, amountPaise: 206900 };
    const buyer = await account('Renewing buyer');
    const old = await prisma.userPass.create({ data: {
      userId: buyer.id, passType: 'SILVER', totalHours: 20, usedHours: 18, price: 2299, expiresAt: new Date(Date.now() + 10 * day),
    } });

    const key = 'pass_renewal_discount_enabled';
    await prisma.setting.create({ data: { key, value: 'false' } });
    try {
      await assert.rejects(startPassCheckout(buyer.id, renewal), { code: 'PRICE_CHANGED', amountPaise: silver.amountPaise });
    } finally {
      await prisma.setting.delete({ where: { key } });
    }
    await assert.rejects(startPassCheckout(buyer.id, silver), { code: 'PRICE_CHANGED', amountPaise: renewal.amountPaise });
    await assert.rejects(startPassCheckout(buyer.id, { ...bronze, amountPaise: 116900 }), { code: 'PRICE_CHANGED', amountPaise: bronze.amountPaise }, 'never into a smaller pass');
    const { purchase } = await startPassCheckout(buyer.id, renewal);
    assert.equal(provider.linkFor(purchase.id).amount, renewal.amountPaise);
    assert.equal((await status(purchase.id)).renewalOfPassId, old.id);
    const payment = provider.paymentFor(purchase.id);
    // The confirmation arrives two days after the customer paid: the 30 days still run from the payment.
    const paidAt = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
    payment.created_at = paidAt;
    assert.equal((await webhook('payment.captured', payment.id, 'renewal-captured')).status, 200);
    const fulfilled = await status(purchase.id);
    assert.equal(fulfilled.status, 'FULFILLED');
    const issued = await prisma.userPass.findUniqueOrThrow({ where: { id: fulfilled.passId! } });
    assert.equal(issued.purchasedAt.getTime(), paidAt * 1000);
    assert.equal(issued.expiresAt.getTime(), paidAt * 1000 + 30 * day);
    await assert.rejects(startPassCheckout(buyer.id, renewal), { code: 'PRICE_CHANGED', amountPaise: silver.amountPaise }, 'the old pass was already renewed');

    // An older renewal link for the same old pass, expired and then paid late, is held for staff, not granted.
    const late = await prisma.passPurchase.create({ data: {
      id: randomUUID(), userId: buyer.id, mode: 'test', passType: 'SILVER', label: 'Silver Pass', amountPaise: renewal.amountPaise,
      totalHours: 20, validityDays: 30, status: 'EXPIRED', renewalOfPassId: old.id, linkId: 'plink_late_renewal',
    } });
    const { settlePassPurchase } = await import('../../lib/pass-payments/store');
    const held = await settlePassPurchase({
      purchaseId: late.id, mode: 'test', orderId: 'order_late_renewal', paymentId: 'pay_late_renewal',
      amountPaise: renewal.amountPaise, currency: 'INR', status: 'captured', refundedPaise: 0,
    });
    assert.deepEqual([held.status, held.reviewReason, held.passId], ['NEEDS_REVIEW', 'RENEWAL_ALREADY_USED', null]);
    assert.equal(await prisma.userPass.count({ where: { userId: buyer.id, passType: 'SILVER', price: 2069 } }), 1, 'only one renewal-priced pass');

    const gifted = await account('Gifted pass holder');
    await prisma.userPass.create({ data: { userId: gifted.id, passType: 'SILVER', totalHours: 20, price: 0, expiresAt: new Date(Date.now() + 2 * day) } });
    await assert.rejects(startPassCheckout(gifted.id, renewal), { code: 'PRICE_CHANGED', amountPaise: silver.amountPaise }, 'free passes do not earn a renewal price');
  });

  await t.test('a checkout that never got a payment link is re-priced on a later day, never charged at the old price', async () => {
    const buyer = await account('Stale quote buyer');
    const stale = await prisma.passPurchase.create({ data: {
      id: randomUUID(), userId: buyer.id, mode: 'test', openKey: `test:${buyer.id}`, passType: 'BRONZE', label: 'Bronze Pass',
      amountPaise: 75000, totalHours: 10, validityDays: 30, status: 'CREATING', createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    } });
    await assert.rejects(startPassCheckout(buyer.id, { ...bronze, amountPaise: 75000 }), { code: 'PRICE_CHANGED', amountPaise: bronze.amountPaise });
    assert.deepEqual([(await status(stale.id)).status, (await status(stale.id)).openKey], ['CANCELLED', null]);
    const { purchase } = await startPassCheckout(buyer.id, bronze);
    assert.equal(provider.linkFor(purchase.id).amount, bronze.amountPaise);
  });

  await t.test('refund before capture and unrelated shared-account events issue no passes', async () => {
    const buyer = await account('Refund-first buyer');
    const { purchase } = await startPassCheckout(buyer.id, bronze);
    const payment = provider.paymentFor(purchase.id, 'refunded', bronze.amountPaise);
    assert.equal((await webhook('refund.processed', payment.id, 'refund-first')).status, 200);
    assert.equal((await status(purchase.id)).status, 'REFUNDED');
    provider.paymentFor(purchase.id);
    assert.equal((await webhook('payment.captured', payment.id, 'refund-first-late-capture')).status, 200);
    assert.equal((await status(purchase.id)).status, 'REFUNDED');
    assert.equal((await passes(buyer.id)).length, 0);

    const foreign = { ...provider.linkFor(purchase.id), id: 'plink_otherapp', reference_id: randomUUID(), order_id: 'order_otherapp', payments: [{ payment_id: 'pay_otherapp', status: 'captured' }] };
    provider.links.set(foreign.id, foreign);
    provider.payments.set('pay_otherapp', { ...payment, id: 'pay_otherapp', order_id: 'order_otherapp', status: 'captured', amount_refunded: 0 });
    assert.equal((await webhook('payment_link.paid', 'pay_otherapp', 'other-app', foreign.id)).status, 200);
    assert.equal(await prisma.passPaymentEvent.count({ where: { id: 'test:other-app' } }), 0);
  });
});
