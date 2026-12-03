import { z } from 'zod';
import { startPassCheckout } from '@/lib/pass-payments/checkout';
import { passPaymentRoute } from '../http';

export const runtime = 'nodejs';

const quoteSchema = z.object({
  passType: z.string().min(1).max(50),
  amountPaise: z.number().int().min(100).max(10_000_000),
}).strict();

export function POST(request: Request) {
  return passPaymentRoute(request, async (userId) => (
    startPassCheckout(userId, quoteSchema.parse(await request.json()))
  ));
}
