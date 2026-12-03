import { passSalesAvailable } from '@/lib/pass-payments/checkout';
import { paymentMode } from '@/lib/pass-payments/provider';
import { listPassPurchases, publicPassPurchase } from '@/lib/pass-payments/store';
import { passPaymentRoute } from './http';

export const runtime = 'nodejs';

export function GET(request: Request) {
  return passPaymentRoute(request, async (userId) => {
    if (!process.env.RAZORPAY_MODE && process.env.VERCEL_ENV === 'production') {
      return { purchases: [], salesAvailable: false };
    }
    const [rows, salesAvailable] = await Promise.all([
      listPassPurchases(userId, paymentMode()),
      passSalesAvailable(),
    ]);
    return { purchases: rows.map(publicPassPurchase), salesAvailable };
  });
}
