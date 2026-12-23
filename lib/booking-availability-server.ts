import type { Prisma } from '@prisma/client';

type AvailabilityQuery = {
  date: string;
  stationId: string;
  stationOnly: boolean;
  excludeBookingId?: string;
};

export async function loadBookingAvailability(
  db: Pick<Prisma.TransactionClient, 'booking' | 'setting'>,
  { date, stationId, stationOnly, excludeBookingId }: AvailabilityQuery,
) {
  const [capacitySetting, bookings] = await Promise.all([
    stationOnly ? null : db.setting.findUnique({ where: { key: 'venue_capacity' }, select: { value: true } }),
    db.booking.findMany({
      where: {
        date,
        status: { not: 'CANCELLED' },
        ...(stationOnly && { stationId }),
        ...(excludeBookingId && { id: { not: excludeBookingId } }),
      },
      select: {
        stationId: true,
        startTime: true,
        endTime: true,
        bookingType: true,
        status: true,
        station: !stationOnly && { select: { bookingProfile: true } },
      },
    }),
  ]);
  return { capacitySetting, bookings };
}
