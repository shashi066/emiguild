import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { loadBookingAvailability } from '@/lib/booking-availability-server';
import {
  getVenueCapacityBlockedIntervals,
  normalizeVenueCapacity,
} from '@/lib/booking-availability';
import { isPsvr2Station, sharedScreenBookings } from '@/lib/station-booking';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const stationId = searchParams.get('stationId');
  const date      = searchParams.get('date');
  const requestedExclusion = searchParams.get('excludeBookingId');

  if (!stationId || !date) {
    return NextResponse.json({ error: 'stationId and date are required' }, { status: 400 });
  }

  let excludeBookingId: string | undefined;
  if (requestedExclusion) {
    const session = await auth();
    if (session?.user.role === 'ADMIN') excludeBookingId = requestedExclusion;
  }

  const station = await prisma.station.findUnique({ where: { id: stationId }, select: { bookingProfile: true } });
  const psvr2 = isPsvr2Station(station);
  const { capacitySetting, bookings: allBookingsToday } = await loadBookingAvailability(prisma, {
    date, stationId, stationOnly: psvr2, excludeBookingId,
  });
  const venueCapacity = psvr2 ? 1 : normalizeVenueCapacity(capacitySetting?.value);

  // ── Bookings specific to this station (always blocked for this station) ─
  const stationBookings = allBookingsToday.filter(b => b.stationId === stationId)
    .map(({ stationId, startTime, endTime, status }) => ({ stationId, startTime, endTime, status }));

  const capacityBlockedIntervals = psvr2 ? [] : getVenueCapacityBlockedIntervals(
    sharedScreenBookings(allBookingsToday),
    venueCapacity,
  ).map((interval) => ({ ...interval, status: 'CAPACITY_BLOCKED' }));

  // ── Merge: station's own bookings + capacity-blocked windows ───────────
  // The client uses this combined list to grey out unavailable slots
  const bookings = [
    ...stationBookings,
    ...capacityBlockedIntervals,
  ];

  return NextResponse.json({ bookings, venueCapacity });
}
