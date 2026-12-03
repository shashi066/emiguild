import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { RewardError } from '@/lib/november';

export type RazorpayMode = 'test' | 'live';

export const purchaseIdSchema = z.string().uuid();
export const razorpayLinkId = z.string().regex(/^plink_[a-zA-Z0-9]+$/).max(100);
export const razorpayPaymentId = z.string().regex(/^pay_[a-zA-Z0-9]+$/).max(100);
const razorpayOrderId = z.string().regex(/^order_[a-zA-Z0-9]+$/).max(100);

export const paymentLinkSchema = z.object({
  id: razorpayLinkId,
  reference_id: z.string(),
  amount: z.number().int().positive(),
  currency: z.string(),
  accept_partial: z.literal(false),
  status: z.enum(['created', 'paid', 'partially_paid', 'expired', 'cancelled']),
  amount_paid: z.number().int().nonnegative(),
  short_url: z.string(),
  expire_by: z.number().int().positive(),
  order_id: razorpayOrderId.nullish(),
  payments: z.array(z.object({
    payment_id: razorpayPaymentId,
    status: z.string(),
  })).nullish(),
});
export type PaymentLink = z.infer<typeof paymentLinkSchema>;

const providerPaymentSchema = z.object({
  id: razorpayPaymentId,
  order_id: razorpayOrderId.nullable(),
  amount: z.number().int().positive(),
  currency: z.string(),
  status: z.string(),
  amount_refunded: z.number().int().nonnegative(),
  /** Unix seconds; when the customer paid. */
  created_at: z.number().int().positive().optional(),
});
export type ProviderPayment = z.infer<typeof providerPaymentSchema>;

export function paymentMode(): RazorpayMode {
  const mode = process.env.RAZORPAY_MODE ?? 'test';
  if (mode === 'live') return mode;
  if (mode === 'test' && process.env.VERCEL_ENV !== 'production') return mode;
  throw unavailable();
}

export function providerConfig() {
  const mode = paymentMode();
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId?.startsWith(`rzp_${mode}_`) || !secret) throw unavailable();
  return { mode, keyId, secret };
}

function unavailable() {
  return new RewardError('PASS_PAYMENTS_UNAVAILABLE', 'Online pass checkout is unavailable.', 503);
}

export function passOrigin() {
  const raw = process.env.AUTH_URL || process.env.NEXTAUTH_URL;
  if (!raw) throw unavailable();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw unavailable();
  }
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const allowedProtocol = url.protocol === 'https:'
    || (url.protocol === 'http:' && isLocal && paymentMode() === 'test');
  if (!allowedProtocol || url.username || url.password) throw unavailable();
  return url.origin;
}

export function providerCanStartSales() {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) return false;
  try {
    providerConfig();
    passOrigin();
    return true;
  } catch {
    return false;
  }
}

export function hostedPaymentUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new RewardError('INVALID_HOSTED_URL', 'Razorpay did not return a valid checkout page.', 503);
  }
  if (url.protocol !== 'https:' || url.hostname !== 'rzp.io' || url.port || url.username || url.password || url.pathname === '/') {
    throw new RewardError('INVALID_HOSTED_URL', 'Razorpay did not return a valid checkout page.', 503);
  }
  return url.href;
}

export function validWebhookSignature(raw: Uint8Array, signature: string, secret: string) {
  if (!secret || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export async function razorpay(path: string, deadline: AbortSignal, body?: object): Promise<unknown> {
  const { keyId, secret } = providerConfig();
  try {
    const response = await fetch(new URL(path, 'https://api.razorpay.com/v1/'), {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: deadline,
      cache: 'no-store',
      redirect: 'error',
    });
    if (response.ok) return await response.json();
    // Keys are never logged; Razorpay's status and message are enough to spot revoked keys or bad parameters.
    const failure = await response.json().catch(() => null) as { error?: { code?: string; description?: string } } | null;
    console.warn('[pass-payments] Razorpay rejected a request', {
      path: path.split('?')[0], status: response.status, code: failure?.error?.code, reason: failure?.error?.description,
    });
  } catch {
    // The caller must recheck the purchase when a provider request may have succeeded.
  }
  throw new RewardError('RAZORPAY_UNCONFIRMED', 'Razorpay could not confirm the request. Check your payment status before retrying.', 503);
}

export async function fetchProviderPayment(paymentId: string, deadline: AbortSignal) {
  const id = razorpayPaymentId.parse(paymentId);
  const payment = providerPaymentSchema.parse(await razorpay(`payments/${id}`, deadline));
  if (payment.id !== id || payment.amount_refunded > payment.amount) {
    throw new RewardError('PAYMENT_MISMATCH', 'Razorpay returned a mismatched payment.', 409);
  }
  return payment;
}

const webhookPayload = z.object({
  event: z.string(),
  payload: z.object({
    payment: z.object({ entity: z.object({ id: razorpayPaymentId }) }).optional(),
    payment_link: z.object({ entity: z.object({ id: razorpayLinkId }) }).optional(),
    refund: z.object({ entity: z.object({ payment_id: razorpayPaymentId }) }).optional(),
    dispute: z.object({ entity: z.object({ id: z.string().regex(/^disp_[A-Za-z0-9]+$/) }) }).optional(),
  }).optional(),
});

export function parsePassWebhook(value: unknown) {
  const { event } = z.object({ event: z.string() }).parse(value);
  if (
    event !== 'refund.processed' && event !== 'payment.captured' && event !== 'payment_link.paid'
    && event !== 'payment.dispute.created'
  ) return null;
  const { payload } = webhookPayload.parse(value);
  if (event === 'refund.processed') {
    if (!payload?.refund) throw new RewardError('INVALID_WEBHOOK', 'A payment ID is required.');
    return { kind: event, paymentId: payload.refund.entity.payment_id };
  }
  if (!payload?.payment) throw new RewardError('INVALID_WEBHOOK', 'A payment ID is required.');
  return {
    kind: event, paymentId: payload.payment.entity.id, linkId: payload.payment_link?.entity.id,
    ...(payload.dispute ? { disputeId: payload.dispute.entity.id } : {}),
  };
}
