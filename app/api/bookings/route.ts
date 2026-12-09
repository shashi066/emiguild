import { after, NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { caseInsensitiveContains } from '@/lib/prisma-search';
import { auth } from '@/auth';
import { customerScopedAdmin } from '@/lib/assistant/customer-scope';
import { verifyActionToken, quoteFingerprint } from '@/lib/assistant/tokens';
import { quoteBooking } from '@/lib/assistant/quote';
import { bookingSchema } from '@/lib/validations';
import { addHours } from '@/lib/utils';
import { notifyAdminNewBooking, notifyUserNewBooking } from '@/lib/notify';
import { encryptPhone } from '@/lib/crypto';
import { isPassDateEligible, PASS_WEEKDAY_ONLY_ERROR } from '@/lib/pass-rules';
import {
  GUILD_MEMBERSHIP_DISCOUNT_PERCENTAGE,
  GUILD_MEMBERSHIP_TYPES,
  getGuildMembershipDiscountedTotal,
  isGuildMembershipType,
  selectPreferredGuildMembership,
  validateGuildBenefitApplication,
} from '@/lib/guild-membership';
import {
  addIndiaCalendarDays,
  getIndiaClock,
  isBookingStartPastInIndia,
  validatePublicBookingTime,
} from '@/lib/public-booking-time';
import { loadActiveSpecialOpening } from '@/lib/special-opening-server';
import {
  hasBookingConflict,
  isVenueAtCapacityDuring,
  meetsStationMinimumDuration,
} from '@/lib/booking-availability';
import { rewardTransaction as runSerializableTransaction, requestIdSchema, receipt, saveReceipt, requireOrigin, RewardError, rewardFailure } from '@/lib/november';
import { applyHappyTicket } from '@/lib/happy-tickets';
import { getActiveFnbSubtotals } from '@/lib/fnb';
import { isPsvr2Station, sharedScreenBookings, stationSessionPrice, stationSlotStep } from '@/lib/station-booking';
import { loadBookingAvailability } from '@/lib/booking-availability-server';
import { loadPsvr2DiscountPercent } from '@/lib/psvr2-promotion-server';

const CONTROLLER_PASS_TYPES = new Set(['BRONZE', 'SILVER', 'GOLD']);
const SIMULATOR_PASS_TYPES = new Set(['BLACK', 'APEX']);
type BookingBenefitMode = 'STANDARD' | 'HOUR_PASS' | 'GUILD' | 'HAPPY_TICKET';

function isPassTypeAllowedForStation(passType: string, hasControllers: boolean) {
  return hasControllers
    ? CONTROLLER_PASS_TYPES.has(passType)
    : SIMULATOR_PASS_TYPES.has(passType);
}

class BookingCreationError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const page = parseInt(searchParams.get('page') ?? '1');
  const limit = parseInt(searchParams.get('limit') ?? '20');
  const status = searchParams.get('status');
  const date = searchParams.get('date');
  const search = searchParams.get('search');

  const isAdmin = session.user.role === 'ADMIN';

  const where: Record<string, unknown> = {};

  if (!isAdmin) {
    where.userId = session.user.id;
  }
  if (status) where.status = status;
  if (date) where.date = date;

  // bookingType filter (admin only)
  const bookingType = searchParams.get('bookingType');
  if (bookingType && isAdmin) where.bookingType = bookingType;

  if (search && isAdmin) {
    where.OR = [
      { customerName: caseInsensitiveContains(search) },
      { user: { name: caseInsensitiveContains(search) } },
      { user: { email: caseInsensitiveContains(search) } },
      { station: { name: caseInsensitiveContains(search) } },
    ];
  }

  const [bookings, total, dayRevenue, dayConfirmedBookings] = await Promise.all([
    prisma.booking.findMany({
      where,
      include: {
        user: { select: { id: true, name: true, email: true } },
        station: { select: { id: true, name: true } },
        happyRedemptions: { orderBy: { createdAt: 'desc' }, select: { id: true, ticketId: true, status: true, discount: true, createdAt: true, restoredAt: true, ticket: { select: { expiresAt: true, rulesSnapshot: true } } } },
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
      orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.booking.count({ where }),
    isAdmin && date
      ? prisma.booking.aggregate({
          where: {
            date,
            status: { not: 'CANCELLED' },
          },
          _sum: { totalPrice: true },
        })
      : Promise.resolve(null),
    isAdmin && date
      ? prisma.booking.count({ where: { date, status: { in: ['CONFIRMED', 'CHECKED_IN'] } } })
      : Promise.resolve(null),
  ]);

  const bookingIds = bookings.map(booking => booking.id);
  const [fnbSubtotals, soloRedemptions] = isAdmin && bookingIds.length ? await Promise.all([
    getActiveFnbSubtotals(bookingIds),
    prisma.playTimeRedemption.findMany({ where: { bookingId: { in: bookingIds } }, select: { bookingId: true, minutes: true, soloDiscount: true } }),
  ]) : [null, []];
  const soloByBooking = new Map(soloRedemptions.map(redemption => [redemption.bookingId, redemption]));

  const encryptedBookings = bookings.map((booking) => ({
    ...booking,
    customerPhone: encryptPhone(booking.customerPhone),
    ...(fnbSubtotals
      ? { fnbSubtotal: fnbSubtotals.get(booking.id) ?? 0 }
      : {}),
    ...(isAdmin ? {
      soloMinutesApplied: soloByBooking.get(booking.id)?.minutes ?? 0,
      soloDiscount: soloByBooking.get(booking.id)?.soloDiscount ?? null,
    } : {}),
  }));

  return NextResponse.json({
    bookings: encryptedBookings,
    total,
    page,
    limit,
    dayConfirmedBookings,
    dayRevenue: isAdmin && date
      ? dayRevenue?._sum.totalPrice ?? 0
      : null,
  });
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const isAdmin = customerScopedAdmin(session.user.role, req.headers);

  try {
    const body = await req.json();
    const happyRequested = body.benefitMode === 'HAPPY_TICKET';
    const happyRequestId = happyRequested ? requestIdSchema.parse(body.happyRequestId ?? body.requestId) : null;
    const happyTicketId = happyRequested && typeof body.happyTicketId === 'string' ? body.happyTicketId : null;
    const happyPayload = { stationId: body.stationId, date: body.date, startTime: body.startTime, duration: body.duration,
      extraControllers: body.extraControllers ?? 0, notes: body.notes ?? '', happyTicketId };
    if (happyRequested) {
      requireOrigin(req);
      if (!happyTicketId || body.usePass === true || body.appliedBenefitType != null || body.hourPassId || body.passId || Number(body.discount ?? 0) > 0) throw new RewardError('BENEFIT_STACKING', 'Happy Tickets cannot be combined with another benefit.');
      const replay = await runSerializableTransaction(tx => receipt<any>(tx, session.user.id, 'HAPPY_BOOKING', happyRequestId!, happyPayload));
      if (replay) return NextResponse.json({ booking: { ...replay.booking, customerPhone: encryptPhone(replay.booking.customerPhone) } });
    }

    const confirmation = req.headers.get('x-assistant-confirmation');
    const assistantAction = confirmation ? verifyActionToken(confirmation) : null;
    if (assistantAction && (assistantAction.action !== 'BOOKING' || assistantAction.userId !== session.user.id
      || quoteFingerprint({ ...body, notes: body.notes || null }) !== quoteFingerprint({ ...assistantAction.draft, notes: assistantAction.draft.notes || null }))) {
      return NextResponse.json({ error: 'Invalid booking confirmation.' }, { status: 403 });
    }
    const result = bookingSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json({ error: 'Validation failed', issues: result.error.issues }, { status: 400 });
    }

    const { stationId, date, startTime, duration, notes, expectedPackagePrice } = result.data;
    const requestTime = new Date();
    const specialOpening = await loadActiveSpecialOpening(requestTime);

    const endTime = addHours(startTime, duration);
    const requestedControllers = Number(body.extraControllers ?? 0);
    const extraControllers = Number.isFinite(requestedControllers)
      ? Math.min(3, Math.max(0, Math.trunc(requestedControllers)))
      : 0;
    const legacyUsePass = body.usePass === true;
    const requestedBenefit = body.appliedBenefitType;
    const rawBenefitMode = body.benefitMode;
    let benefitMode: BookingBenefitMode;
    if (rawBenefitMode == null) {
      benefitMode = legacyUsePass
        ? 'HOUR_PASS'
        : requestedBenefit != null
          ? 'GUILD'
          : 'STANDARD';
    } else if (
      rawBenefitMode === 'STANDARD'
      || rawBenefitMode === 'HOUR_PASS'
      || rawBenefitMode === 'GUILD'
      || rawBenefitMode === 'HAPPY_TICKET'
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
      : typeof body.passId === 'string' && body.passId.trim()
        ? body.passId.trim()
        : null;

    if (benefitMode === 'HOUR_PASS' && requestedBenefit != null) {
      return NextResponse.json(
        { error: 'A pass cannot be combined with a Guild Membership.', code: 'BENEFIT_STACKING' },
        { status: 400 },
      );
    }
    if (
      benefitMode === 'GUILD'
      && (legacyUsePass || (typeof body.hourPassId === 'string' && body.hourPassId.trim()))
    ) {
      return NextResponse.json(
        { error: 'A Guild Membership cannot be combined with an hour pass.', code: 'BENEFIT_STACKING' },
        { status: 400 },
      );
    }
    if (benefitMode === 'STANDARD' && (legacyUsePass || requestedBenefit != null)) {
      return NextResponse.json(
        { error: 'Invalid booking benefit selection.', code: 'INVALID_BENEFIT' },
        { status: 400 },
      );
    }

    // Check station exists and fetch the booking user's profile in parallel
    const [station, bookingUser] = await Promise.all([
      prisma.station.findUnique({ 
        where: { id: stationId },
        select: { 
          id: true, name: true, hourlyRate: true, minDuration: true,
          isActive: true, hasControllers: true, bookingProfile: true,
        }
      }),
      prisma.user.findUnique({
        where: { id: session.user.id! },
        select: {
          name: true,
          phone: true,
          passes: benefitMode === 'GUILD' && {
            where: {
              passType: { in: [...GUILD_MEMBERSHIP_TYPES] },
              status: 'ACTIVE',
              expiresAt: { gte: requestTime },
            },
            select: {
              id: true,
              passType: true,
              status: true,
              purchasedAt: true,
              expiresAt: true,
            },
            orderBy: { expiresAt: 'desc' },
          },
        },
      }),
    ]);
    if (!station || !station.isActive) {
      return NextResponse.json({ error: 'Station not found or inactive', code: 'STATION_UNAVAILABLE' }, { status: 404 });
    }
    const psvr2 = isPsvr2Station(station);
    if (psvr2 && benefitMode !== 'STANDARD') {
      return NextResponse.json(
        { error: 'Choose standard booking for your PSVR2 package.', code: 'INVALID_BENEFIT' },
        { status: 400 },
      );
    }
    const timeValidation = validatePublicBookingTime(date, startTime, duration, specialOpening, stationSlotStep(station));
    if (!timeValidation.valid) {
      return NextResponse.json(
        { error: timeValidation.reason, code: timeValidation.code },
        { status: 400 },
      );
    }
    if (psvr2 && !isAdmin && date > addIndiaCalendarDays(getIndiaClock(requestTime).date, 30)!) {
      return NextResponse.json({ error: 'Choose a date within the next 30 days.', code: 'DATE_OUT_OF_RANGE' }, { status: 400 });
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
    const activeMembership = selectPreferredGuildMembership(
      bookingUser?.passes ?? [],
      requestTime,
    );

    // Server-side guard: ignore controller add-ons for stations that don't support them
    const safeExtraControllers = station.hasControllers && !psvr2 ? extraControllers : 0;
    let appliedBenefitType: string | null = null;
    if (benefitMode === 'GUILD') {
      const selectedMembership = activeMembership?.passType === requestedBenefit
        && isGuildMembershipType(requestedBenefit)
        ? activeMembership
        : null;
      const validation = validateGuildBenefitApplication({
        requestedBenefit,
        membership: selectedMembership,
        bookingDate: date,
        hasControllers: station.hasControllers,
        extraControllers: safeExtraControllers,
        discount: GUILD_MEMBERSHIP_DISCOUNT_PERCENTAGE,
        hasLinkedUser: Boolean(bookingUser),
        hasHourPass: false,
        now: requestTime,
      });
      if (!validation.valid) {
        return NextResponse.json(
          { error: validation.reason, code: validation.code },
          { status: 400 },
        );
      }
      appliedBenefitType = validation.benefitType;
    }

    // Shared screens retain their grace period. A short VR session starts on time.
    if (
      !isAdmin
      && isBookingStartPastInIndia(date, startTime, requestTime, psvr2 ? 0 : 15)
    ) {
      return NextResponse.json(
        { error: 'Cannot book a time slot that has already passed.' },
        { status: 400 }
      );
    }

    const requestedInterval = { startTime, endTime };

    // Controller price from settings
    let controllerUnitPrice = 0;
    if (safeExtraControllers > 0) {
      const setting = await prisma.setting.findUnique({ where: { key: 'controller_price' } });
      controllerUnitPrice = parseFloat(setting?.value ?? '0');
    }
    const controllerCharge = safeExtraControllers * controllerUnitPrice * duration;

    if (benefitMode === 'HOUR_PASS') {
      if (!isPassDateEligible(date)) {
        return NextResponse.json(
          { error: PASS_WEEKDAY_ONLY_ERROR, code: 'PASS_WEEKDAY_ONLY' },
          { status: 400 }
        );
      }
    }

    const outcome = await runSerializableTransaction(async (tx) => {
      if (happyRequestId) {
        const replay = await receipt<any>(tx, session.user.id, 'HAPPY_BOOKING', happyRequestId, happyPayload);
        if (replay) return { ...replay, recovered: true };
      }
      let sessionPrice = station.hourlyRate * duration;
      let psvr2DiscountPercent: number | undefined;
      if (psvr2) {
        const currentStation = await tx.station.findUnique({ where: { id: stationId } });
        if (!currentStation?.isActive || !isPsvr2Station(currentStation)) {
          throw new BookingCreationError('Station not found or inactive', 404, 'STATION_UNAVAILABLE');
        }
        psvr2DiscountPercent = await loadPsvr2DiscountPercent(tx);
        const packagePrice = stationSessionPrice({ ...currentStation, psvr2DiscountPercent }, duration);
        if (packagePrice === null) {
          throw new BookingCreationError('Choose an available PSVR2 package.', 400, 'INVALID_PACKAGE');
        }
        if (!assistantAction && expectedPackagePrice !== packagePrice) {
          throw new BookingCreationError('The PSVR2 price changed. Review the current price before booking.', 409, 'PRICE_CHANGED');
        }
        sessionPrice = packagePrice;
      }
      if (assistantAction?.action === 'BOOKING') {
        const freshQuote = await quoteBooking(session.user.id, assistantAction.draft, tx, psvr2DiscountPercent);
        if (quoteFingerprint(freshQuote) !== assistantAction.quoteHash
          || (!psvr2 && freshQuote.hourlyRate !== station.hourlyRate) || freshQuote.controllerCharge !== controllerCharge) {
          throw new BookingCreationError('The quote changed. Please review it again.', 409, 'QUOTE_STALE');
        }
      }
      const { capacitySetting, bookings: allBookingsToday } = await loadBookingAvailability(tx, { date, stationId, stationOnly: psvr2 });

      if (hasBookingConflict(
        requestedInterval,
        allBookingsToday.filter((booking) => booking.stationId === stationId),
      )) {
        throw new BookingCreationError(
          'This time slot is already booked. Please choose a different time.',
          409,
          'STATION_CONFLICT',
        );
      }
      if (!psvr2 && isVenueAtCapacityDuring(
        requestedInterval,
        sharedScreenBookings(allBookingsToday),
        capacitySetting?.value,
      )) {
        throw new BookingCreationError(
          'The venue is fully booked at this time. Please choose a different slot.',
          409,
          'VENUE_FULL',
        );
      }

      if (benefitMode === 'GUILD') {
        const currentMembership = activeMembership
          ? await tx.userPass.findFirst({
              where: {
                id: activeMembership.id,
                userId: session.user.id!,
                status: 'ACTIVE',
                expiresAt: { gte: requestTime },
              },
              select: {
                id: true,
                passType: true,
                status: true,
                purchasedAt: true,
                expiresAt: true,
              },
            })
          : null;
        const validation = validateGuildBenefitApplication({
          requestedBenefit,
          membership: currentMembership,
          bookingDate: date,
          hasControllers: station.hasControllers,
          extraControllers: safeExtraControllers,
          discount: GUILD_MEMBERSHIP_DISCOUNT_PERCENTAGE,
          hasLinkedUser: Boolean(bookingUser),
          hasHourPass: false,
          now: requestTime,
        });
        if (!validation.valid) {
          throw new BookingCreationError(validation.reason, 400, validation.code);
        }
        appliedBenefitType = validation.benefitType;
      }

      let userPassId: string | null = null;
      let passHoursDeducted = 0;
      let usedPassType: string | null = null;

      if (benefitMode === 'HOUR_PASS') {
        const pass = requestedHourPassId
          ? await tx.userPass.findFirst({
              where: {
                id: requestedHourPassId,
                userId: session.user.id!,
                status: 'ACTIVE',
                expiresAt: { gte: requestTime },
              },
            })
          : (await tx.userPass.findMany({
              where: {
                userId: session.user.id!,
                status: 'ACTIVE',
                expiresAt: { gte: requestTime },
              },
              orderBy: { purchasedAt: 'desc' },
            })).find((candidate) => (
              isPassTypeAllowedForStation(candidate.passType, station.hasControllers)
            )) ?? null;

        if (!pass) {
          throw new BookingCreationError('No active pass found.', 400, 'PASS_NOT_FOUND');
        }
        if (!isPassTypeAllowedForStation(pass.passType, station.hasControllers)) {
          throw new BookingCreationError(
            'This pass cannot be used on the selected station.',
            400,
            'PASS_STATION_MISMATCH',
          );
        }

        const remaining = pass.totalHours - pass.usedHours;
        if (remaining + Number.EPSILON < duration) {
          throw new BookingCreationError(
            `Not enough pass hours. You have ${remaining} hr(s) remaining but need ${duration} hr(s).`,
            400,
            'PASS_HOURS_INSUFFICIENT',
          );
        }

        const newUsedHours = pass.usedHours + duration;
        await tx.userPass.update({
          where: { id: pass.id },
          data: {
            usedHours: newUsedHours,
            status: newUsedHours >= pass.totalHours ? 'EXHAUSTED' : 'ACTIVE',
          },
        });
        userPassId = pass.id;
        passHoursDeducted = duration;
        usedPassType = pass.passType;
        sessionPrice = 0;
      }

      const happyDiscount = benefitMode === 'HAPPY_TICKET'
        ? await applyHappyTicket(tx, { ticketId: happyTicketId!, userId: session.user.id, stationId, date, startTime, duration }, requestTime)
        : 0;
      if (happyDiscount && happyDiscount !== station.hourlyRate) throw new RewardError('PRICE_CHANGED', 'The station price changed. Refresh before booking.', 409);
      const normalPrice = sessionPrice + controllerCharge;
      const discount = benefitMode === 'GUILD'
        ? GUILD_MEMBERSHIP_DISCOUNT_PERCENTAGE
        : 0;
      const totalPrice = benefitMode === 'GUILD'
        ? getGuildMembershipDiscountedTotal(normalPrice)
        : Math.max(0, normalPrice - happyDiscount);

      const booking = await tx.booking.create({
        data: {
          ...(assistantAction ? { id: `assistant-${assistantAction.jti}` } : {}),
          userId: session.user.id,
          stationId,
          date,
          startTime,
          endTime,
          duration,
          totalPrice,
          discount,
          notes: notes || null,
          status: 'CONFIRMED',
          bookingType: 'ONLINE',
          paymentStatus: benefitMode === 'HOUR_PASS' || totalPrice === 0 ? 'PAID' : 'UNPAID',
          happyDiscount,
          extraControllers: safeExtraControllers,
          controllerCharge,
          userPassId,
          passHoursDeducted,
          appliedBenefitType,
          customerName: bookingUser?.name ?? null,
          customerPhone: bookingUser?.phone ?? null,
        },
        include: {
          station: true,
          user: { select: { name: true, email: true } },
        },
      });

      const result = { booking, passHoursDeducted, usedPassType, discount };
      if (happyRequestId) {
        await tx.happyRedemption.create({ data: { ticketId: happyTicketId!, bookingId: booking.id, activeBookingId: booking.id, activeTicketId: happyTicketId!, discount: happyDiscount } });
        await saveReceipt(tx, session.user.id, 'HAPPY_BOOKING', happyRequestId, happyPayload, result);
      }
      return { ...result, recovered: false };
    });
    const { booking, passHoursDeducted, usedPassType, discount } = outcome;

    if (outcome.recovered) return NextResponse.json({ booking: { ...booking, customerPhone: encryptPhone(booking.customerPhone) } });
    const notificationPayload = {
      bookingId:        booking.id,
      customerName:     booking.customerName ?? booking.user?.name ?? 'Unknown',
      customerEmail:    booking.user?.email ?? null,
      customerPhone:    booking.customerPhone ?? null,
      stationName:      booking.station.name,
      date:             booking.date,
      startTime:        booking.startTime,
      endTime:          booking.endTime,
      duration:         booking.duration,
      totalPrice:       booking.totalPrice,
      discount,
      bookingType:      booking.bookingType,
      extraControllers: booking.extraControllers,
      passType:         usedPassType,
      passHoursDeducted,
      membershipType: appliedBenefitType,
      membershipExpiresAt: appliedBenefitType ? activeMembership?.expiresAt ?? null : null,
      appliedBenefitType,
      normalPrice: psvr2 ? booking.totalPrice : station.hourlyRate * duration + controllerCharge,
      notes:            booking.notes,
    };

    // Send admin and customer confirmations after responding to the booking request.
    after(async () => {
      await Promise.all([
        notifyAdminNewBooking(notificationPayload),
        booking.user?.email
          ? notifyUserNewBooking({
              ...notificationPayload,
              customerEmail: booking.user.email,
              paymentStatus: booking.paymentStatus,
            })
          : Promise.resolve(),
      ]);
    });

    return NextResponse.json({
      booking: { ...booking, customerPhone: encryptPhone(booking.customerPhone) },
    }, { status: 201 });
  } catch (error) {
    if (error instanceof RewardError || (error as { name?: string })?.name === 'ZodError') return rewardFailure(error);
    if (error instanceof BookingCreationError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code } : {}) },
        { status: error.status },
      );
    }
    console.error('Booking error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
