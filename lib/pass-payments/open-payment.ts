/**
 * One tap from a Buy button to Razorpay: creates the payment link for the quoted price and opens it.
 * Resolves false when the customer needs to look first (a new price, an open purchase, sales paused, a network
 * error), so the caller can show /passes, where the purchase panel explains what happened.
 */
export async function openPassPayment(quote: { passType: string; amountPaise: number }): Promise<boolean> {
  try {
    const response = await fetch('/api/payments/passes/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(quote),
      signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || typeof result.url !== 'string') return false;
    const link = new URL(result.url);
    if (link.origin !== 'https://rzp.io') return false;
    window.location.assign(link.href);
    return true;
  } catch {
    return false;
  }
}
