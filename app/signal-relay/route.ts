import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  if (!isSignalRelayEnabled()) return new Response(null, { status: 404 });

  const { search } = new URL(request.url);
  // Keep the browser's loopback hostname and the session cookie tied to it.
  return new Response(null, { status: 308, headers: { Location: `/balloon-pump${search}` } });
}
