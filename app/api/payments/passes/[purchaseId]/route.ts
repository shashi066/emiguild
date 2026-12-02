import { z } from 'zod';
import { RewardError } from '@/lib/november';
import { controlPassCheckout } from '@/lib/pass-payments/checkout';
import { paymentMode, purchaseIdSchema } from '@/lib/pass-payments/provider';
import { getPassPurchase, publicPassPurchase } from '@/lib/pass-payments/store';
import { passPaymentRoute } from '../http';

export const runtime = 'nodejs';

type Context = { params: Promise<{ purchaseId: string }> };
const actionSchema = z.object({ action: z.enum(['recheck', 'resume', 'cancel']) }).strict();

export function GET(request: Request, { params }: Context) {
  return passPaymentRoute(request, async (userId) => {
    const id = purchaseIdSchema.parse((await params).purchaseId);
    const purchase = await getPassPurchase(userId, paymentMode(), id);
    if (!purchase) throw new RewardError('PURCHASE_NOT_FOUND', 'Purchase not found.', 404);
    return { purchase: publicPassPurchase(purchase) };
  });
}

export function POST(request: Request, { params }: Context) {
  return passPaymentRoute(request, async (userId) => {
    const id = purchaseIdSchema.parse((await params).purchaseId);
    const { action } = actionSchema.parse(await request.json());
    return controlPassCheckout(userId, id, action);
  });
}
