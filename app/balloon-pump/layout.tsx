import { notFound } from 'next/navigation';
import BalloonPumpLoader from '@/components/BalloonPumpLoader';
import { TimedIntroBoundary } from '@/components/TimedIntroBoundary';
import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

export default function BalloonPumpLayout({ children }: { children: React.ReactNode }) {
  if (!isSignalRelayEnabled()) notFound();
  return <div style={{ backgroundColor: 'var(--color-bg-base)' }}>
    <TimedIntroBoundary durationMs={5000} loader={<BalloonPumpLoader />}>
      {children}
    </TimedIntroBoundary>
  </div>;
}
