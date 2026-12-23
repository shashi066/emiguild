import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { loadPsvr2DiscountPercent } from '@/lib/psvr2-promotion-server';
import { getPsvr2Packages, PSVR2_PROFILE, psvr2BookingHref } from '@/lib/station-booking';
import { auth } from '@/auth';
import SignalRelayClient from '@/components/SignalRelayClient';
import { getSignalRelayState } from '@/lib/signal-relay';
import { isBalloonPumpListed } from '@/lib/balloon-pump-server';
import { isSignalRelayEnabled } from '@/lib/signal-relay-pilot';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Balloon Pump',
  robots: { index: false, follow: false },
};

async function getVrOffer() {
  try {
    const [stations, psvr2DiscountPercent] = await Promise.all([
      prisma.station.findMany({
        where: { isActive: true, bookingProfile: PSVR2_PROFILE },
        select: { id: true, bookingProfile: true, psvr2Rates: true },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      }),
      loadPsvr2DiscountPercent(),
    ]);
    const options = stations.flatMap(station =>
      getPsvr2Packages({ ...station, psvr2DiscountPercent }).map(pkg => ({
        href: psvr2BookingHref(station.id, pkg.key), price: pkg.price, minutes: pkg.minutes,
      })));
    return options.sort((a, b) => a.price - b.price || a.minutes - b.minutes)[0] ?? null;
  } catch {
    // An unavailable station or pricing service must never prevent the daily claim.
    return null;
  }
}

export default async function BalloonPumpPage() {
  if (!isSignalRelayEnabled()) notFound();

  const userId = (await auth())?.user?.id;
  if (!userId) {
    const open = await isBalloonPumpListed();
    return <SignalRelayClient initialPaused={!open} vrOffer={open ? getVrOffer() : undefined} />;
  }

  const vrOffer = getVrOffer();

  try {
    const state = await getSignalRelayState(userId);
    return <SignalRelayClient vrOffer={vrOffer} userId={userId} initialState={state} />;
  } catch (error) {
    console.error('Balloon Pump state unavailable:', error);
    return <SignalRelayClient vrOffer={vrOffer} userId={userId} />;
  }
}
