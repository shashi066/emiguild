import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { hostedPaymentUrl, parsePassWebhook, providerCanStartSales, validWebhookSignature } from '../../lib/pass-payments/provider';

test('live checkout readiness uses the Razorpay credentials, webhook secret and public origin', t => {
  const values = {
    RAZORPAY_MODE: 'live',
    RAZORPAY_KEY_ID: 'rzp_live_fixture',
    RAZORPAY_KEY_SECRET: 'fixture-api-secret',
    RAZORPAY_WEBHOOK_SECRET: 'fixture-webhook-secret',
    AUTH_URL: 'https://emiguild.example',
    VERCEL_ENV: 'production',
  };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, values);
  assert.ok(providerCanStartSales());
  delete process.env.RAZORPAY_WEBHOOK_SECRET;
  assert.equal(providerCanStartSales(), false);
  process.env.RAZORPAY_WEBHOOK_SECRET = values.RAZORPAY_WEBHOOK_SECRET;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
  assert.equal(providerCanStartSales(), false);
  process.env.RAZORPAY_KEY_ID = values.RAZORPAY_KEY_ID;
  process.env.AUTH_URL = 'http://emiguild.example';
  assert.equal(providerCanStartSales(), false);
});

test('only allows Razorpay hosted payment destinations', () => {
  assert.equal(hostedPaymentUrl('https://rzp.io/i/Example'), 'https://rzp.io/i/Example');
  for (const candidate of [
    'http://rzp.io/i/Example',
    'https://rzp.io.attacker.example/i/Example',
    'https://rzp.io@attacker.example/i/Example',
    'https://someone@rzp.io/i/Example',
    'https://rzp.io:444/i/Example',
    'https://rzp.io/',
  ]) {
    assert.throws(() => hostedPaymentUrl(candidate), /valid checkout page/);
  }
});

test('authenticates exact webhook bytes and rejects signatures with different bytes', () => {
  const raw = Buffer.from('{ "event": "payment.captured" }\n');
  const secret = 'test-webhook-secret';
  const signature = createHmac('sha256', secret).update(raw).digest('hex');
  assert.equal(validWebhookSignature(raw, signature, secret), true);
  assert.equal(validWebhookSignature(Buffer.from(raw.toString().trim()), signature, secret), false);
  assert.equal(validWebhookSignature(raw, signature, 'wrong-secret'), false);
  assert.equal(validWebhookSignature(raw, signature.slice(1), secret), false);
});

test('recognizes payment link, capture and refund events on a shared merchant account', () => {
  const payment = { entity: { id: 'pay_abc1' } };
  assert.deepEqual(parsePassWebhook({
    event: 'payment_link.paid',
    payload: { payment, payment_link: { entity: { id: 'plink_abc1' } } },
  }), { kind: 'payment_link.paid', paymentId: 'pay_abc1', linkId: 'plink_abc1' });
  assert.equal(parsePassWebhook({ event: 'payment.captured', payload: { payment } })?.paymentId, 'pay_abc1');
  assert.deepEqual(parsePassWebhook({
    event: 'refund.processed',
    payload: { refund: { entity: { payment_id: 'pay_abc1' } } },
  }), { kind: 'refund.processed', paymentId: 'pay_abc1' });
  // A dispute is keyed on its signed dispute ID, not on the unsigned event-ID header.
  const dispute = parsePassWebhook({
    event: 'payment.dispute.created',
    payload: { payment, dispute: { entity: { id: 'disp_abc1' } } },
  });
  assert.ok(dispute && 'disputeId' in dispute);
  assert.equal(dispute.disputeId, 'disp_abc1');
  assert.throws(() => parsePassWebhook({
    event: 'payment.dispute.created',
    payload: { payment, dispute: { entity: { id: 'not-a-dispute' } } },
  }));
  assert.equal(parsePassWebhook({ event: 'subscription.charged', payload: { subscription: {} } }), null);
  assert.throws(() => parsePassWebhook({ event: 'payment.captured', payload: {} }), /payment ID/);
});
