import { restoreHappyTicket, editHappyBooking } from '@/lib/happy-tickets';
import { requireCurrentUser, requireOrigin, RewardError, rewardFailure } from '@/lib/november';
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { customerScopedAdmin } from '@/lib/assistant/customer-scope';
import { updateBookingSchema } from '@/lib/validations';
import { addHours } from '@/lib/utils';
import { encryptPhone } from '@/lib/crypto';
import { checkInBooking, friendlyArmoryError } from '@/lib/armory';
import {
  isGuildMembershipType,
  validateGuildBenefitApplication,
} from '@/lib/guild-membership';
import { findActiveGuildMembership } from '@/lib/guild-membership-server';
import {
  calculateHourPassUsageUpdates,
  getHourPassStatusAfterUsage,
  validateHourPassApplication,
} from '@/lib/hour-pass';
import { adminGameRequestSchema } from '@/lib/game-request';
import { validateAdminWalkinTime } from '@/lib/admin-walkin-time';
import {
  isBookingStartPastInIndia,
  validatePublicBookingTime,
} from '@/lib/public-booking-time';
import { loadActiveSpecialOpening } from '@/lib/special-opening-server';
import {
  hasBookingConflict,
  isVenueAtCapacityDuring,
  meetsStationMinimumDuration,
} from '@/lib/booking-availability';
import { runSerializableTransaction } from '@/lib/prisma-transaction';
import { isPsvr2Station, sharedScreenBookings, stationSessionPrice, stationSlotStep } from '@/lib/station-booking';
import { loadBookingAvailability } from '@/lib/booking-availability-server';
import { loadPsvr2DiscountPercent } from '@/lib/psvr2-promotion-server';

type BookingBenefitMode = 'STANDARD' | 'HOUR_PASS' | 'GUILD';

class BookingUpdateError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;

  const booking = await prisma.booking.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
      station: true,
      userPass: true,
      happyRedemptions: { orderBy: { createdAt: 'desc' }, select: { id: true, ticketId: true, status: true, discount: true, createdAt: true, restoredAt: true, ticket: { select: { expiresAt: true, rulesSnapshot: true } } } },
    },
  });

  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 });

  const isOwner = booking.userId === session.user.id;
  const isAdmin = session.user.role === 'ADMIN';
  if (!isOwner && !isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const soloRedemption = ['CHECKED_IN', 'COMPLETED'].includes(booking.status)
    ? await prisma.playTimeRedemption.findUnique({ where: { bookingId: id }, select: { minutes: true, soloDiscount: true } })
    : null;
  return NextResponse.json({
    booking: {
      ...booking,
      customerPhone: encryptPhone(booking.customerPhone),
      ...(soloRedemption && { soloMinutesApplied: soloRedemption.minutes, soloDiscount: soloRedemption.soloDiscount }),
    },
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;

  const booking = await prisma.booking.findUnique({ where: { id } });
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 });

  const isOwner = booking.userId === session.user.id;
  const isAdmin = customerScopedAdmin(session.user.role, req.headers);
  try { requireOrigin(req); await requireCurrentUser(session.user.id, prisma, isAdmin); } catch (error) { return rewardFailure(error); }

  const body = await req.json();

  // Users can only cancel their own bookings
  if (!isAdmin) {
    if (!isOwner) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (body.status !== 'CANCELLED') {
      return NextResponse.json({ error: 'Users can only cancel bookings' }, { status: 403 });
    }
  }

  const result = updateBookingSchema.safeParse(body);
  if (!result.success) {
    return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
  }

  if (isAdmin && result.data.status === 'CHECKED_IN') {
    if (booking.status !== 'CONFIRMED' && booking.status !== 'CHECKED_IN') {
      return NextResponse.json(
        {
          error: 'Only confirmed bookings can be checked in.',
          code: 'INVALID_STATUS_TRANSITION',
        },
        { status: 409 },
      );
    }
    try {
      const checkedIn = await checkInBooking(id, session.user.id);
      return NextResponse.json({
        booking: { ...checkedIn, customerPhone: encryptPhone(checkedIn.customerPhone) },
      });
    } catch (error) {
      if (error instanceof RewardError) return rewardFailure(error);
      console.error('Booking check-in failed:', error);
      const friendly = friendlyArmoryError(error);
      return NextResponse.json({ error: friendly.error }, { status: friendly.status });
    }
  }

  const happyLink = await prisma.happyRedemption.findFirst({ where: { bookingId: id } });
  if (happyLink && booking.status === 'CANCELLED' && result.data.status !== 'CANCELLED') {
    return NextResponse.json({ error: 'Create a new booking to reuse a restored Happy Ticket.' }, { status: 409 });
  }
  const updateData = {
    status: result.data.status,
    ...(result.data.status === 'CANCELLED'
      ? { adminComment: result.data.adminComment ?? null }
      : {}),
  };
  const include = {
    user: { select: { name: true, email: true } },
    station: { select: { name: true } },
  } satisfies Prisma.BookingInclude;

  if (
    !isAdmin
    && result.data.status === 'CANCELLED'
    && isBookingStartPastInIndia(booking.date, booking.startTime, new Date(), 0)
  ) {
    return NextResponse.json(
      {
        error: 'This booking has already started and can no longer be cancelled.',
        code: 'CANCELLATION_CLOSED',
      },
      { status: 409 },
    );
  }

  try {
    // Restore a pass reservation once, in the same transaction that cancels the booking.
    const updated = result.data.status === 'CANCELLED'
      ? await runSerializableTransaction(async (tx) => {
        await requireCurrentUser(session.user.id, tx, isAdmin);
        const currentBooking = await tx.booking.findUnique({ where: { id } });
        if (!currentBooking) {
          throw new BookingUpdateError('Booking not found', 404);
        }
        if (!isAdmin && (currentBooking.userId !== session.user.id || isBookingStartPastInIndia(currentBooking.date, currentBooking.startTime, new Date(), 0))) {
          throw new BookingUpdateError('This booking cannot be cancelled.', 403, 'CANCELLATION_CLOSED');
        }
        if (currentBooking.status === 'CANCELLED') {
          return tx.booking.findUniqueOrThrow({ where: { id }, include });
        }
        if (await tx.playTimeRedemption.findUnique({ where: { bookingId: id }, select: { bookingId: true } })) {
          throw new BookingUpdateError('This booking cannot be cancelled after Extra Play Time is applied.', 409, 'SOLO_MINUTES_APPLIED');
        }
        if (!['PENDING', 'CONFIRMED'].includes(currentBooking.status)) {
          throw new BookingUpdateError(
            'Only pending or confirmed bookings can be cancelled.',
            409,
            'INVALID_STATUS_TRANSITION',
          );
        }

        if (!isBookingStartPastInIndia(currentBooking.date, currentBooking.startTime, new Date(), 0)) {
          await restoreHappyTicket(tx, id, new Date());
        }
        if (
          currentBooking.userPassId
          && currentBooking.passHoursDeducted > 0
        ) {
          const pass = await tx.userPass.findUnique({
            where: { id: currentBooking.userPassId },
          });
          if (pass) {
            const restoredUsedHours = Math.max(
              0,
              pass.usedHours - currentBooking.passHoursDeducted,
            );
            await tx.userPass.update({
              where: { id: pass.id },
              data: {
                usedHours: restoredUsedHours,
                status: getHourPassStatusAfterUsage({
                  currentStatus: pass.status,
                  expiresAt: pass.expiresAt,
                  totalHours: pass.totalHours,
                  usedHours: restoredUsedHours,
                  selected: false,
                }),
              },
            });
          }
        }

        return tx.booking.update({
          where: { id },
          data: updateData,
          include,
        });
        })
      : await runSerializableTransaction(async (tx) => {
          await requireCurrentUser(session.user.id, tx, true);
          if (result.data.status !== 'COMPLETED' && await tx.playTimeRedemption.findUnique({ where: { bookingId: id }, select: { bookingId: true } })) {
            throw new BookingUpdateError('This booking cannot be reopened after Extra Play Time is applied.', 409, 'SOLO_MINUTES_APPLIED');
          }
          return tx.booking.update({ where: { id }, data: updateData, include });
        });

    return NextResponse.json({
      booking: { ...updated, customerPhone: encryptPhone(updated.customerPhone) },
    });
  } catch (error) {
    if (error instanceof RewardError) return rewardFailure(error);
    if (error instanceof BookingUpdateError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.status },
      );
    }
    console.error('Booking status update failed:', error);
    return NextResponse.json(
      { error: 'Failed to update booking status.' },
      { status: 500 },
    );
  }
}


// Admin-only: full booking edit (date, time, station, notes, etc.)
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const { id } = await params;

  const booking = await prisma.booking.findUnique({
    where: { id },
    include: { station: true },
  });
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 });

  const body = await req.json();
  try { requireOrigin(req); await requireCurrentUser(session.user.id, prisma, true); } catch (error) { return rewardFailure(error); }
  if (body.requestId || body.benefitMode === 'HAPPY_TICKET' || await prisma.happyRedemption.findFirst({ where: { bookingId: id } })) {
    try {
      requireOrigin(req);
      const updated = await editHappyBooking(session.user.id, id, body);
      return NextResponse.json({ booking: { ...updated, customerPhone: encryptPhone(updated.customerPhone) } });
    } catch (error) { return rewardFailure(error); }
  }
  const {
    date,
    stationId,
    startTime,
    notes,
    customerName,
    customerPhone,
    discount: rawDiscount,
  } = body;
  const notesProvided = Object.prototype.hasOwnProperty.call(body, 'notes');
  const parsedNotes = adminGameRequestSchema.safeParse(notes);
  if (!parsedNotes.success) {
    return NextResponse.json(
      { error: parsedNotes.error.issues[0]?.message ?? 'Invalid game request.' },
      { status: 400 },
    );
  }
  const normalizedNotes = parsedNotes.data ?? null;
  const duration = Number(body.duration);
  const requestedControllers = Number(body.extraControllers ?? booking.extraControllers);
  const discount = Math.min(
    100,
    Math.max(0, parseInt(String(rawDiscount ?? 0), 10) || 0),
  );
  const requestedBenefit = body.appliedBenefitType;
  const rawBenefitMode = body.benefitMode;
  const legacyRequest = rawBenefitMode == null;

  if (
    typeof date !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || typeof stationId !== 'string'
    || !stationId
    || typeof startTime !== 'string'
    || !/^\d{2}:\d{2}$/.test(startTime)
    || !Number.isFinite(duration)
    || duration < 0.25
    || duration > 12
    || !Number.isInteger(duration * 4)
    || !Number.isFinite(requestedControllers)
  ) {
    return NextResponse.json({ error: 'date, stationId, startTime and duration are required' }, { status: 400 });
  }

  const specialOpening = booking.bookingType === 'OFFLINE'
    ? null
    : await loadActiveSpecialOpening(new Date());

  let benefitMode: BookingBenefitMode;
  if (legacyRequest) {
    benefitMode = booking.userPassId && booking.passHoursDeducted > 0
      ? 'HOUR_PASS'
      : requestedBenefit != null
        ? 'GUILD'
        : 'STANDARD';
  } else if (
    rawBenefitMode === 'STANDARD'
    || rawBenefitMode === 'HOUR_PASS'
    || rawBenefitMode === 'GUILD'
  ) {
    benefitMode = rawBenefitMode;
  } else {
    return NextResponse.json(
      { error: 'Invalid booking benefit selection.', code: 'INVALID_BENEFIT' },
      { status: 400 },
    );
  }

  const requestedHourPassId = typeof body.hourPassId === 'string' && body.hourPassId.trim()
    ? body.hourPassId.trim()
    : legacyRequest
      ? booking.userPassId
      : null;

  if (benefitMode === 'HOUR_PASS') {
    if (!requestedHourPassId || !booking.userId) {
      return NextResponse.json(
        { error: 'Select a customer pass for this linked booking.', code: 'PASS_NOT_FOUND' },
        { status: 400 },
      );
    }
    if (discount > 0 || requestedBenefit != null) {
      return NextResponse.json(
        { error: 'A pass cannot be combined with another discount.', code: 'BENEFIT_STACKING' },
        { status: 400 },
      );
    }
  } else if (benefitMode === 'STANDARD' && requestedBenefit != null) {
    return NextResponse.json(
      { error: 'Invalid booking benefit selection.', code: 'INVALID_BENEFIT' },
      { status: 400 },
    );
  }

  const endTime = addHours(startTime, duration);

  const station = await prisma.station.findUnique({ 
    where: { id: stationId },
    select: { 
      id: true, name: true, hourlyRate: true, minDuration: true,
      isActive: true, hasControllers: true, bookingProfile: true,
    }
  });
  if (!station || !station.isActive) {
    return NextResponse.json({ error: 'Station not found or inactive' }, { status: 404 });
  }
  const psvr2 = isPsvr2Station(station);
  const slotStep = stationSlotStep(station);
  const timeValidation = booking.bookingType === 'OFFLINE'
    ? validateAdminWalkinTime(startTime, duration, slotStep)
    : validatePublicBookingTime(date, startTime, duration, specialOpening, slotStep);
  if (!timeValidation.valid) {
    return NextResponse.json(
      { error: timeValidation.reason, code: timeValidation.code },
      { status: 400 },
    );
  }
  if (psvr2 && (benefitMode !== 'STANDARD' || discount > 0)) {
    return NextResponse.json({ error: 'Choose standard booking for your PSVR2 package.', code: 'INVALID_BENEFIT' }, { status: 400 });
  }
  if (!meetsStationMinimumDuration(duration, station.minDuration)) {
    return NextResponse.json(
      {
        error: `This station requires a minimum ${station.minDuration}-hour session.`,
        code: 'MINIMUM_DURATION',
      },
      { status: 400 },
    );
  }

  // Recalculate controller charge with current setting price
  const numControllers = station.hasControllers && !psvr2
    ? Math.min(3, Math.max(0, Math.trunc(requestedControllers)))
    : 0;
  let controllerUnitPrice = 0;
  try {
    const setting = await prisma.setting.findUnique({ where: { key: 'controller_price' } });
    controllerUnitPrice = parseFloat(setting?.value ?? '0');
  } catch { /* use 0 */ }

  const sessionCost = station.hourlyRate * duration;
  const controllerCharge = numControllers * controllerUnitPrice * duration;
  const storedDiscount = benefitMode === 'HOUR_PASS' ? 0 : discount;
  const regularPrice = benefitMode === 'HOUR_PASS'
    ? Math.round(controllerCharge)
    : Math.round((sessionCost + controllerCharge) * (1 - storedDiscount / 100));
  let appliedBenefitType: string | null = null;

  if (benefitMode === 'GUILD') {
    const membership = booking.userId && isGuildMembershipType(requestedBenefit)
      ? await findActiveGuildMembership(booking.userId, requestedBenefit)
      : null;
    const validation = validateGuildBenefitApplication({
      requestedBenefit,
      membership,
      bookingDate: date,
      hasControllers: station.hasControllers,
      extraControllers: numControllers,
      discount: storedDiscount,
      hasLinkedUser: Boolean(booking.userId),
      hasHourPass: false,
    });
    if (!validation.valid) {
      return NextResponse.json(
        { error: validation.reason, code: validation.code },
        { status: 400 }
      );
    }
    appliedBenefitType = validation.benefitType;
  }

  const requestedInterval = { startTime, endTime };

  try {
    const updated = await runSerializableTransaction(async (tx) => {
      await requireCurrentUser(session.user.id, tx, true);
      if (await tx.happyRedemption.findFirst({ where: { bookingId: id } })) throw new BookingUpdateError('Ticket usage changed. Refresh before saving.', 409, 'STALE_EDIT');
      const currentBooking = await tx.booking.findUnique({
        where: { id },
        include: { userPass: true, station: { select: { bookingProfile: true } } },
      });
      if (!currentBooking) {
        throw new BookingUpdateError('Booking not found', 404);
      }
      if (!['PENDING', 'CONFIRMED'].includes(currentBooking.status)) {
        throw new BookingUpdateError(
          'Only pending or confirmed bookings can be edited.',
          409,
          'BOOKING_NOT_EDITABLE',
        );
      }

      const { capacitySetting, bookings: allBookingsToday } = await loadBookingAvailability(tx, {
        date, stationId, stationOnly: psvr2, excludeBookingId: id,
      });
      if (hasBookingConflict(
        requestedInterval,
        allBookingsToday.filter((existing) => existing.stationId === stationId),
      )) {
        throw new BookingUpdateError(
          'This time slot conflicts with another booking on this station.',
          409,
          'STATION_CONFLICT',
        );
      }
      if (!psvr2 && isVenueAtCapacityDuring(
        requestedInterval,
        sharedScreenBookings(allBookingsToday),
        capacitySetting?.value,
      )) {
        throw new BookingUpdateError(
          'The venue is fully booked at this time. Please choose a different slot.',
          409,
          'VENUE_FULL',
        );
      }

      let totalPrice = regularPrice;
      if (psvr2) {
        const currentStation = await tx.station.findUnique({ where: { id: stationId } });
        if (!currentStation?.isActive || !isPsvr2Station(currentStation)) {
          throw new BookingUpdateError('Station not found or inactive.', 404, 'STATION_UNAVAILABLE');
        }
        const samePackage = currentBooking.stationId === stationId && currentBooking.duration === duration;
        const psvr2DiscountPercent = samePackage ? 0 : await loadPsvr2DiscountPercent(tx);
        const packagePrice = stationSessionPrice({ ...currentStation, psvr2DiscountPercent }, duration);
        if (packagePrice === null) throw new BookingUpdateError('Choose an available PSVR2 package.', 400, 'INVALID_PACKAGE');
        totalPrice = samePackage ? currentBooking.totalPrice : packagePrice;
      }
      if ((psvr2 || isPsvr2Station(currentBooking.station))
        && currentBooking.paymentStatus === 'PAID' && totalPrice !== currentBooking.totalPrice) {
        throw new BookingUpdateError('A paid booking cannot be repriced.', 409, 'PAID_PRICE_CHANGE');
      }

      const currentPass = (
        currentBooking.userPassId
        && currentBooking.passHoursDeducted > 0
      )
        ? currentBooking.userPass
        : null;
      const selectedPass = benefitMode === 'HOUR_PASS' && requestedHourPassId
        ? await tx.userPass.findFirst({
            where: {
              id: requestedHourPassId,
              userId: currentBooking.userId!,
            },
          })
        : null;

      if (benefitMode === 'HOUR_PASS') {
        const validation = validateHourPassApplication({
          pass: selectedPass,
          userId: currentBooking.userId,
          bookingDate: date,
          duration,
          hasControllers: station.hasControllers,
          currentPassId: currentPass?.id ?? null,
          currentPassHours: currentBooking.passHoursDeducted,
        });
        if (!validation.valid) {
          throw new BookingUpdateError(validation.reason, 400, validation.code);
        }
      }

      const passUpdates = calculateHourPassUsageUpdates({
        currentPass,
        currentPassHours: currentBooking.passHoursDeducted,
        selectedPass,
        selectedHours: selectedPass ? duration : 0,
      });
      for (const update of passUpdates) {
        await tx.userPass.update({
          where: { id: update.id },
          data: {
            usedHours: update.usedHours,
            status: update.status,
          },
        });
      }

      return tx.booking.update({
        where: { id },
        data: {
          date,
          stationId,
          startTime,
          endTime,
          duration,
          extraControllers: numControllers,
          controllerCharge,
          discount: storedDiscount,
          appliedBenefitType,
          totalPrice,
          notes: notesProvided ? normalizedNotes : currentBooking.notes,
          customerName: customerName ?? currentBooking.customerName,
          customerPhone: customerPhone ?? currentBooking.customerPhone,
          userPassId: selectedPass?.id ?? null,
          passHoursDeducted: selectedPass ? duration : 0,
        },
        include: {
          user: { select: { id: true, name: true, email: true } },
          station: { select: { id: true, name: true } },
          userPass: {
            select: {
              id: true,
              userId: true,
              passType: true,
              totalHours: true,
              usedHours: true,
              status: true,
              expiresAt: true,
            },
          },
        },
      });
    });

    return NextResponse.json({
      booking: { ...updated, customerPhone: encryptPhone(updated.customerPhone) },
    });
  } catch (error) {
    if (error instanceof RewardError) return rewardFailure(error);
    if (error instanceof BookingUpdateError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.status },
      );
    }
    console.error('Booking edit failed:', error);
    return NextResponse.json(
      { error: 'Failed to update booking.' },
      { status: 500 },
    );
  }
}


export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }
  const { id } = await params;

  try {
    requireOrigin(req);
    await runSerializableTransaction(async (tx) => {
      await requireCurrentUser(session.user.id, tx, true);
      const booking = await tx.booking.findUnique({
        where: { id },
        include: { userPass: true },
      });
      if (!booking) throw new BookingUpdateError('Booking not found', 404);
      if (await tx.happyRedemption.findFirst({ where: { bookingId: id } })) throw new BookingUpdateError('Cancel Happy Ticket bookings instead of deleting their history.', 409);
      if (await tx.playTimeRedemption.findUnique({ where: { bookingId: id }, select: { bookingId: true } })) {
        throw new BookingUpdateError('Keep this booking record because Extra Play Time was applied.', 409, 'SOLO_MINUTES_APPLIED');
      }

      if (
        ['PENDING', 'CONFIRMED'].includes(booking.status)
        && booking.userPass
        && booking.passHoursDeducted > 0
      ) {
        const restoredUsedHours = Math.max(
          0,
          booking.userPass.usedHours - booking.passHoursDeducted,
        );
        await tx.userPass.update({
          where: { id: booking.userPass.id },
          data: {
            usedHours: restoredUsedHours,
            status: getHourPassStatusAfterUsage({
              currentStatus: booking.userPass.status,
              expiresAt: booking.userPass.expiresAt,
              totalHours: booking.userPass.totalHours,
              usedHours: restoredUsedHours,
              selected: false,
            }),
          },
        });
      }

      await tx.booking.delete({ where: { id } });
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof RewardError) return rewardFailure(error);
    if (error instanceof BookingUpdateError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.status },
      );
    }
    console.error('Booking deletion failed:', error);
    return NextResponse.json({ error: 'Failed to delete booking.' }, { status: 500 });
  }
}
