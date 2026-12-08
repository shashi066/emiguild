import type { PassPurchase } from '@prisma/client';
import { z } from 'zod';
import { getIstDateKey, getNextIstMidnight } from '@/lib/armory-clock';
import { isGuildMembershipType } from '@/lib/guild-membership';
import { readGuildMembershipPlans } from '@/lib/guild-membership-server';
import { prisma } from '@/lib/prisma';
import { RewardError, rewardTransaction } from '@/lib/november';
import {
  fetchProviderPayment, hostedPaymentUrl, passOrigin, paymentLinkSchema, paymentMode,
  providerCanStartSales, purchaseIdSchema, razorpay, type PaymentLink, type ProviderPayment,
} from './provider';
import {
  flagDisputedPassPurchase, getPassPurchase, passOnlineSalesPaused, passPaymentEventKey, publicPassPurchase,
  reservePassPurchase, settlePassPurchase,
} from './store';

const providerDeadlineMs = 8_000;
const linkLifetimeSeconds = 3_600;
/** Razorpay needs a link to stay open for at least 15 minutes; a little margin avoids rejections. */
const minimumLinkSeconds = 16 * 60;
const creationGraceMs = 120_000;
const listOfLinks = z.object({ payment_links: z.array(z.unknown()).nullable() });
const linkReference = z.object({ reference_id: purchaseIdSchema });

type PurchaseOutcome = { row: PassPurchase; payableUrl?: string };
type VerifiedEvent = { id: string; kind: string };

export async function passSalesAvailable() {
  if (!providerCanStartSales()) return false;
  try {
    return !await passOnlineSalesPaused();
  } catch {
    return false;
  }
}

function confirmationPending() {
  return new RewardError('PAYMENT_PENDING', 'Payment confirmation is pending. Check the status before retrying.', 503);
}

function matchLink(raw: unknown, row: PassPurchase) {
  const parsed = paymentLinkSchema.safeParse(raw);
  if (!parsed.success) throw confirmationPending();
  const link = parsed.data;
  if (row.mode !== paymentMode() || link.reference_id !== row.id || link.amount !== row.amountPaise
      || link.currency !== row.currency || (row.linkId && row.linkId !== link.id)) {
    throw new RewardError('PAYMENT_MISMATCH', 'The Razorpay link does not match this purchase.', 409);
  }
  hostedPaymentUrl(link.short_url);
  return link;
}

function confirmedUnpaid(link: PaymentLink, now = Date.now()) {
  return link.status === 'created' && link.amount_paid === 0 && !link.payments?.length
    && link.expire_by * 1_000 > now;
}

async function attachLink(row: PassPurchase, link: PaymentLink) {
  if (row.linkId) return row;
  await prisma.passPurchase.updateMany({
    where: { id: row.id, mode: row.mode, linkId: null, status: { in: ['CREATING', 'ORDER_REQUESTED', 'PENDING'] } },
    data: {
      linkId: link.id,
      linkUrl: hostedPaymentUrl(link.short_url),
      linkExpiresAt: new Date(link.expire_by * 1_000),
      status: 'PENDING',
    },
  });
  return prisma.passPurchase.findUniqueOrThrow({ where: { id: row.id } });
}

async function settleVerifiedPayment(row: PassPurchase, payment: ProviderPayment, event?: VerifiedEvent) {
  if (!payment.order_id || payment.amount !== row.amountPaise || payment.currency !== row.currency
      || (row.orderId && row.orderId !== payment.order_id) || (row.paymentId && row.paymentId !== payment.id)) {
    throw new RewardError('PAYMENT_MISMATCH', 'The Razorpay payment does not match this purchase.', 409);
  }
  if (payment.status !== 'captured' && (payment.status !== 'refunded' || payment.amount_refunded === 0)) {
    throw confirmationPending();
  }
  if (event?.kind === 'refund.processed' && payment.amount_refunded === 0) throw confirmationPending();
  return settlePassPurchase({
    purchaseId: row.id,
    mode: row.mode,
    paymentId: payment.id,
    orderId: payment.order_id,
    amountPaise: payment.amount,
    currency: payment.currency,
    status: payment.status,
    refundedPaise: payment.amount_refunded,
    paidAt: payment.created_at ? new Date(payment.created_at * 1_000) : undefined,
    event,
  });
}

function capturedLinkPayments(link: PaymentLink) {
  return link.payments?.filter((entry) => entry.status === 'captured' || entry.status === 'refunded') ?? [];
}

async function settleLinkPayment(row: PassPurchase, link: PaymentLink, payment: ProviderPayment, event?: VerifiedEvent) {
  const capturedEntries = capturedLinkPayments(link);
  // A refund can be the first event we receive after capture. If Razorpay no longer
  // lists a captured entry, its exact order ID still ties the refund to the paid link.
  const confirmedRefundOrder = payment.amount_refunded > 0 && !!payment.order_id && link.order_id === payment.order_id;
  if (link.status !== 'paid' || link.amount_paid !== row.amountPaise
      || (!capturedEntries.length && !confirmedRefundOrder)) {
    throw confirmationPending();
  }
  if ((capturedEntries.length && (capturedEntries.length !== 1 || capturedEntries[0].payment_id !== payment.id))
      || (link.order_id && link.order_id !== payment.order_id)) {
    throw new RewardError('PAYMENT_MISMATCH', 'The Razorpay payment does not match this purchase.', 409);
  }
  await attachLink(row, link);
  return settleVerifiedPayment(row, payment, event);
}

async function applyLink(row: PassPurchase, link: PaymentLink, deadline: AbortSignal): Promise<PurchaseOutcome> {
  if (link.status === 'paid') {
    const entries = capturedLinkPayments(link);
    if (entries.length !== 1) throw confirmationPending();
    const payment = await fetchProviderPayment(entries[0].payment_id, deadline);
    return { row: await settleLinkPayment(row, link, payment) };
  }

  const attached = await attachLink(row, link);
  if (link.status === 'expired' || link.status === 'cancelled') {
    await prisma.passPurchase.updateMany({
      where: { id: row.id, mode: row.mode, status: 'PENDING', paymentId: null },
      data: { status: link.status === 'expired' ? 'EXPIRED' : 'CANCELLED', openKey: null },
    });
    return { row: await prisma.passPurchase.findUniqueOrThrow({ where: { id: row.id } }) };
  }
  return {
    row: attached,
    payableUrl: attached.status === 'PENDING' && confirmedUnpaid(link) ? hostedPaymentUrl(link.short_url) : undefined,
  };
}

async function findProviderLinks(filter: 'reference_id' | 'payment_id', value: string, deadline: AbortSignal) {
  const raw = await razorpay(`payment_links?${filter}=${encodeURIComponent(value)}`, deadline);
  const parsed = listOfLinks.safeParse(raw);
  if (!parsed.success) throw confirmationPending();
  return parsed.data.payment_links ?? [];
}

async function inspectPurchase(row: PassPurchase, deadline: AbortSignal): Promise<PurchaseOutcome> {
  if (row.linkId) {
    const raw = await razorpay(`payment_links/${row.linkId}`, deadline);
    return applyLink(row, matchLink(raw, row), deadline);
  }
  if (row.status !== 'ORDER_REQUESTED') return { row };

  const linked = await findProviderLinks('reference_id', row.id, deadline);
  if (linked.length > 1) throw new RewardError('AMBIGUOUS_PAYMENT_LINK', 'This payment needs staff review.', 409);
  if (linked.length === 1) return applyLink(row, matchLink(linked[0], row), deadline);

  if (Date.now() - row.updatedAt.getTime() >= creationGraceMs) {
    await prisma.passPurchase.updateMany({
      where: { id: row.id, mode: row.mode, linkId: null, status: 'ORDER_REQUESTED', updatedAt: row.updatedAt },
      data: { status: 'CREATING' },
    });
    return { row: await prisma.passPurchase.findUniqueOrThrow({ where: { id: row.id } }) };
  }
  return { row };
}

/** A deal link closes when the deal does (next IST midnight), within Razorpay's minimum window. */
function linkExpiry(row: PassPurchase) {
  const now = Math.floor(Date.now() / 1_000);
  const latest = now + linkLifetimeSeconds;
  if (row.dealPercent === null) return latest;
  const dealEnds = Math.floor(getNextIstMidnight(new Date()).getTime() / 1_000);
  return Math.max(now + minimumLinkSeconds, Math.min(latest, dealEnds));
}

async function createHostedLink(row: PassPurchase, deadline: AbortSignal) {
  if (!await passSalesAvailable()) throw new RewardError('PASS_SALES_PAUSED', 'Online pass sales are paused.', 503);
  const unlinkedReservation = { id: row.id, mode: row.mode, status: 'CREATING', linkId: null };
  // A quote (deal, renewal or everyday price) holds for its IST day only. An unlinked checkout left over from an
  // earlier day must not open a payment link at that day's price.
  if (getIstDateKey(row.createdAt) !== getIstDateKey(new Date())) {
    await prisma.passPurchase.updateMany({
      where: unlinkedReservation,
      data: { status: 'CANCELLED', openKey: null },
    });
    throw new RewardError('QUOTE_EXPIRED', "This checkout's price has ended. Tap Buy again to see today's price.", 409);
  }

  const callback = new URL('/api/payments/passes/return', passOrigin());
  callback.searchParams.set('purchase', row.id);

  // Reservations can survive a visibility change. Check the plan when claiming a new link.
  const claimed = isGuildMembershipType(row.passType)
    ? await rewardTransaction(async tx => {
      const plans = await readGuildMembershipPlans(tx);
      const active = plans.some(plan => plan.type === row.passType && plan.isActive);
      const result = await tx.passPurchase.updateMany({
        where: unlinkedReservation,
        data: active ? { status: 'ORDER_REQUESTED' } : { status: 'CANCELLED', openKey: null },
      });
      return !active && result.count > 0 ? null : result;
    })
    : await prisma.passPurchase.updateMany({ where: unlinkedReservation, data: { status: 'ORDER_REQUESTED' } });
  if (claimed === null) throw new RewardError('PASS_UNAVAILABLE', 'This membership is currently unavailable.', 409);
  if (!claimed.count) throw confirmationPending();

  const raw = await razorpay('payment_links', deadline, {
    amount: row.amountPaise,
    currency: row.currency,
    accept_partial: false,
    upi_link: false,
    reference_id: row.id,
    description: `${row.label} · EmiGuild`,
    expire_by: linkExpiry(row),
    notify: { sms: false, email: false },
    reminder_enable: false,
    callback_url: callback.href,
    callback_method: 'get',
    notes: { purchaseId: row.id, product: 'emiguild-pass' },
  });
  return applyLink(row, matchLink(raw, row), deadline);
}

function responseFor(outcome: PurchaseOutcome, includeUrl: boolean) {
  const purchase = publicPassPurchase(outcome.row);
  return includeUrl && outcome.payableUrl ? { purchase, url: outcome.payableUrl } : { purchase };
}

export async function startPassCheckout(userId: string, quote: { passType: string; amountPaise: number }) {
  if (!await passSalesAvailable()) throw new RewardError('PASS_SALES_PAUSED', 'Online pass sales are paused.', 503);
  const row = await reservePassPurchase({ userId, mode: paymentMode(), ...quote });
  const deadline = AbortSignal.timeout(providerDeadlineMs);
  const outcome = await inspectPurchase(row, deadline);
  if (outcome.row.status !== 'CREATING') return responseFor(outcome, true);
  return responseFor(await createHostedLink(outcome.row, deadline), true);
}

export async function controlPassCheckout(userId: string, purchaseId: string, action: 'recheck' | 'resume' | 'cancel') {
  const row = await getPassPurchase(userId, paymentMode(), purchaseId);
  if (!row) throw new RewardError('PURCHASE_NOT_FOUND', 'Purchase not found.', 404);
  const deadline = AbortSignal.timeout(providerDeadlineMs);
  const outcome = await inspectPurchase(row, deadline);
  if (action === 'recheck') return responseFor(outcome, false);
  if (action === 'resume') {
    if (outcome.row.status === 'CREATING') return responseFor(await createHostedLink(outcome.row, deadline), true);
    return responseFor(outcome, true);
  }

  if (outcome.row.status === 'CREATING' && !outcome.row.linkId) {
    await prisma.passPurchase.updateMany({
      where: { id: row.id, mode: row.mode, status: 'CREATING', linkId: null },
      data: { status: 'CANCELLED', openKey: null },
    });
    return responseFor({ row: await prisma.passPurchase.findUniqueOrThrow({ where: { id: row.id } }) }, false);
  }
  if (!outcome.payableUrl || !outcome.row.linkId) return responseFor(outcome, false);

  let cancelled: PurchaseOutcome;
  try {
    const raw = await razorpay(`payment_links/${outcome.row.linkId}/cancel`, deadline, {});
    cancelled = await applyLink(outcome.row, matchLink(raw, outcome.row), deadline);
  } catch {
    // If payment won the race, fetch the outcome and fulfill it normally.
    cancelled = await inspectPurchase(outcome.row, deadline);
  }
  if (cancelled.payableUrl) throw confirmationPending();
  return responseFor(cancelled, false);
}

export async function reconcilePassWebhook(event: VerifiedEvent & { paymentId: string; linkId?: string; disputeId?: string }) {
  const mode = paymentMode();
  if (event.kind === 'payment.dispute.created') {
    // Keyed on the signed dispute ID, so replaying the same body under a new event-ID header changes nothing.
    const id = event.disputeId ? `dispute:${event.disputeId}` : event.id;
    await flagDisputedPassPurchase({ mode, paymentId: event.paymentId, event: { id, kind: event.kind } });
    return;
  }
  const seen = await prisma.passPaymentEvent.findUnique({
    where: { id: passPaymentEventKey(mode, event.id) },
    select: { id: true },
  });
  if (seen) return;

  const deadline = AbortSignal.timeout(providerDeadlineMs);
  const payment = await fetchProviderPayment(event.paymentId, deadline);
  if (!payment.order_id) return;

  const existing = await prisma.passPurchase.findFirst({
    where: { mode, OR: [{ paymentId: payment.id }, { orderId: payment.order_id }] },
  });
  if (existing?.paymentId === payment.id && existing.orderId === payment.order_id) {
    // A prior settlement already matched this captured payment to its link. Refunds can
    // arrive after the original link stops listing the payment as captured.
    await settleVerifiedPayment(existing, payment, event);
    return;
  }
  if (existing?.linkId) {
    const raw = await razorpay(`payment_links/${existing.linkId}`, deadline);
    await settleLinkPayment(existing, matchLink(raw, existing), payment, event);
    return;
  }

  const links = event.linkId
    ? [await razorpay(`payment_links/${event.linkId}`, deadline)]
    : await findProviderLinks('payment_id', payment.id, deadline);
  for (const raw of links) {
    const reference = linkReference.safeParse(raw);
    if (!reference.success) continue;
    const row = await prisma.passPurchase.findFirst({ where: { id: reference.data.reference_id, mode } });
    if (!row) continue; // The shared merchant account also receives EmiGuildWars events.
    await settleLinkPayment(row, matchLink(raw, row), payment, event);
    return;
  }
}
