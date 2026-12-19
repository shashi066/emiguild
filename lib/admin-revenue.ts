import { prisma } from '@/lib/prisma';

type RevenueRange = { from: string; to: string };

function filters(range?: RevenueRange) {
  const dates = range ? { gte: range.from, lte: range.to } : undefined;
  return {
    bookings: { status: { not: 'CANCELLED' }, ...(dates ? { date: dates } : {}) },
    rentals: {
      status: { in: ['CONFIRMED', 'DELIVERED', 'RETURNED'] },
      ...(dates ? { startDate: dates } : {}),
    },
  };
}

export function countRevenueRentals(range?: RevenueRange) {
  return prisma.ps5Rental.count({ where: filters(range).rentals });
}

export async function getRevenueCounts(range: RevenueRange) {
  const [bookingCount, rentalCount] = await Promise.all([
    prisma.booking.count({ where: filters(range).bookings }),
    countRevenueRentals(range),
  ]);
  return { bookingCount, rentalCount, revenue: null };
}

// Keep the existing booking rules. Rentals contribute their stored, discounted
// total once, on their start date, regardless of source or account ownership.
export async function getAdminRevenue(range?: RevenueRange) {
  const where = filters(range);
  const [bookings, rentals] = await Promise.all([
    prisma.booking.aggregate({
      where: where.bookings,
      _sum: { totalPrice: true },
      _count: { _all: true },
    }),
    prisma.ps5Rental.aggregate({
      where: where.rentals,
      _sum: { totalPrice: true },
      _count: { _all: true },
    }),
  ]);

  const bookingRevenue = bookings._sum.totalPrice ?? 0;
  const rentalRevenue = rentals._sum.totalPrice ?? 0;
  return {
    revenue: bookingRevenue + rentalRevenue,
    bookingRevenue,
    rentalRevenue,
    bookingCount: bookings._count._all,
    rentalCount: rentals._count._all,
  };
}
