import { z } from 'zod';
import { RewardError } from '@/lib/november';
import { reconcilePassWebhook } from '@/lib/pass-payments/checkout';
import { parsePassWebhook, validWebhookSignature } from '@/lib/pass-payments/provider';

export const runtime = 'nodejs';

const maxBodyBytes = 131_072;

async function readWebhookBody(request: Request) {
  if (Number(request.headers.get('content-length')) > maxBodyBytes) {
    throw new RewardError('WEBHOOK_TOO_LARGE', 'Request too large.', 413);
  }
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBodyBytes) {
      await reader.cancel();
      throw new RewardError('WEBHOOK_TOO_LARGE', 'Request too large.', 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, size);
}

export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return new Response('Unavailable', { status: 503 });

  let event: ReturnType<typeof parsePassWebhook>;
  try {
    const raw = await readWebhookBody(request);
    if (!validWebhookSignature(raw, request.headers.get('x-razorpay-signature') ?? '', secret)) {
      return new Response('Invalid signature', { status: 400 });
    }
    event = parsePassWebhook(JSON.parse(raw.toString('utf8')));
  } catch (error) {
    if (error instanceof RewardError) return new Response(error.message, { status: error.status });
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return new Response('Invalid payment event', { status: 400 });
    }
    return new Response('Could not read payment event. Retry.', { status: 503 });
  }
  if (!event) return Response.json({ received: true });

  const id = request.headers.get('x-razorpay-event-id');
  if (!id || id.length > 200) return new Response('Invalid event ID', { status: 400 });

  try {
    await reconcilePassWebhook({ id, ...event });
    return Response.json({ received: true });
  } catch (error) {
    if (error instanceof RewardError && error.status < 500) {
      // A permanent mismatch must not cause endless retries on the shared merchant account.
      console.warn('[pass-payments] Ignored webhook', { code: error.code, eventId: id, kind: event.kind });
      return Response.json({ received: true });
    }
    console.error('[pass-payments] Payment webhook needs retry', {
      code: (error as { code?: string })?.code ?? 'UNKNOWN',
      eventId: id,
      kind: event.kind,
    });
    return new Response('Could not process payment event. Retry.', { status: 503 });
  }
}
