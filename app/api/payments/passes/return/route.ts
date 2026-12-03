import { auth } from '@/auth';
import { passOrigin, purchaseIdSchema } from '@/lib/pass-payments/provider';
import { rewardFailure } from '@/lib/november';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const origin = passOrigin();
    const query = new URL(request.url).searchParams;
    const reference = purchaseIdSchema.safeParse(query.get('purchase') ?? query.get('razorpay_payment_link_reference_id'));
    const destination = new URL('/passes', origin);
    if (reference.success) {
      destination.searchParams.set('purchase', reference.data);
      destination.searchParams.set('payment_return', '1');
    }
    // Return parameters only choose the screen. Authenticated status checks verify payment with Razorpay.
    const session = await auth();
    if (!session?.user?.id && reference.success) {
      const login = new URL('/login', origin);
      login.searchParams.set('callbackUrl', destination.pathname + destination.search);
      return redirect(login);
    }
    return redirect(destination);
  } catch (error) {
    return rewardFailure(error);
  }
}

function redirect(url: URL) {
  return new Response(null, {
    status: 303,
    headers: { Location: url.href, 'Cache-Control': 'private, no-store' },
  });
}
