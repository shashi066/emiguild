import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PUBLIC_BOOKING_CLOSE_MINUTES,
  PUBLIC_WEEKDAY_OPEN_MINUTES,
  PUBLIC_WEEKEND_OPEN_MINUTES,
  addIndiaCalendarDays,
  getActiveSpecialOpening,
  getIndiaClock,
  getPublicBookingHoursForDate,
  getPublicTimeSlotsForDate,
  isBookingStartPastInIndia,
  validatePublicBookingTime,
} from '../../lib/public-booking-time';
import { validateAdminWalkinTime } from '../../lib/admin-walkin-time';
import { effectivePsvr2DiscountPercent, getPsvr2Packages, readPsvr2Promotion, readPsvr2Rates, stationSessionPrice } from '../../lib/station-booking';
import { getTimeSlotsForDate } from '../../lib/utils';

function assertRejectedWith(
  validation: ReturnType<typeof validatePublicBookingTime>,
  code: Exclude<typeof validation, { valid: true }>['code'],
) {
  assert.equal(validation.valid, false);
  if (validation.valid) assert.fail('Expected booking time to be rejected');
  assert.equal(validation.code, code);
  assert.ok(validation.reason.length > 0);
}

test('derives weekday and weekend hours without using the host timezone', () => {
  const originalTimeZone = process.env.TZ;

  try {
    process.env.TZ = 'America/Los_Angeles';
    const weekdayInLosAngeles = getPublicBookingHoursForDate('2026-07-27');
    const weekendInLosAngeles = getPublicBookingHoursForDate('2026-08-01');

    process.env.TZ = 'Pacific/Kiritimati';
    assert.deepEqual(
      getPublicBookingHoursForDate('2026-07-27'),
      weekdayInLosAngeles,
    );
    assert.deepEqual(
      getPublicBookingHoursForDate('2026-08-01'),
      weekendInLosAngeles,
    );
  } finally {
    if (originalTimeZone == null) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTimeZone;
    }
  }

  assert.deepEqual(getPublicBookingHoursForDate('2026-07-27'), {
    dayKind: 'WEEKDAY',
    openMinutes: PUBLIC_WEEKDAY_OPEN_MINUTES,
    closeMinutes: PUBLIC_BOOKING_CLOSE_MINUTES,
  });
  assert.deepEqual(getPublicBookingHoursForDate('2026-08-01'), {
    dayKind: 'WEEKEND',
    openMinutes: PUBLIC_WEEKEND_OPEN_MINUTES,
    closeMinutes: PUBLIC_BOOKING_CLOSE_MINUTES,
  });
  assert.deepEqual(getPublicBookingHoursForDate('2026-08-02'), {
    dayKind: 'WEEKEND',
    openMinutes: PUBLIC_WEEKEND_OPEN_MINUTES,
    closeMinutes: PUBLIC_BOOKING_CLOSE_MINUTES,
  });
});

test('adds India calendar days without using the device timezone', () => {
  assert.equal(addIndiaCalendarDays('2026-07-31', 1), '2026-08-01');
  assert.equal(addIndiaCalendarDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addIndiaCalendarDays('not-a-date', 1), null);
});

test('uses the saved PSVR2 discount instead of the calendar date', () => {
  const base = { trial: 150, standard: 300, extended: 600 };
  const station = { bookingProfile: 'PSVR2', hourlyRate: 600, psvr2Rates: JSON.stringify(base) };
  const priceWith = (value: string | undefined) => ({ ...station, psvr2DiscountPercent: effectivePsvr2DiscountPercent(value) });
  const promo = priceWith(undefined);
  const off = priceWith('{"enabled":false,"percent":25}');
  const custom = priceWith('{"enabled":true,"percent":25}');

  assert.deepEqual(getPsvr2Packages(promo).map(({ price, regularPrice, discountPercent }) => [price, regularPrice, discountPercent]),
    [[75, 150, 50], [150, 300, 50], [300, 600, 50]]);
  assert.deepEqual([0.25, 0.5, 1].map(duration => stationSessionPrice(promo, duration)), [75, 150, 300]);
  assert.deepEqual(getPsvr2Packages(custom).map(pkg => pkg.price), [112, 225, 450]);
  const regularPackages = getPsvr2Packages(off);
  assert.deepEqual(regularPackages.map(pkg => pkg.price), [150, 300, 600]);
  assert.ok(regularPackages.every(pkg => !Object.hasOwn(pkg, 'regularPrice') && !Object.hasOwn(pkg, 'discountPercent')));
  assert.deepEqual(readPsvr2Rates(station.psvr2Rates), base);
  assert.equal(stationSessionPrice({ ...promo, bookingProfile: 'STANDARD' }, 1), 600);
  assert.equal(stationSessionPrice(promo, 1.5), null);
});

test('retains the configured PSVR2 percentage when off and uses regular prices for malformed settings', () => {
  assert.deepEqual(readPsvr2Promotion('{"enabled":false,"percent":25}'), { enabled: false, percent: 25 });
  assert.equal(effectivePsvr2DiscountPercent('{"enabled":true,"percent":99}'), 99);
  for (const invalid of ['', '{', '{"enabled":"true","percent":50}', '{"enabled":true,"percent":100}', '{"enabled":true,"percent":0.5}']) {
    assert.equal(effectivePsvr2DiscountPercent(invalid), 0);
  }
});

test('keeps promotional rates positive whole rupees and omits an unchanged regular rate', () => {
  const station = { bookingProfile: 'PSVR2', psvr2DiscountPercent: 50, psvr2Rates: JSON.stringify({ trial: 1, standard: 151, extended: 600 }) };
  const packages = getPsvr2Packages(station);
  assert.deepEqual(packages.map(({ price, regularPrice }) => [price, regularPrice]), [[1, undefined], [75, 151], [300, 600]]);
});

test('uses the centralized public schedule for booking slot lists', () => {
  const weekdaySlots = getPublicTimeSlotsForDate('2026-07-27');
  const weekendSlots = getTimeSlotsForDate('2026-08-01');

  assert.equal(weekdaySlots.length, 20);
  assert.equal(weekdaySlots[0], '13:00');
  assert.equal(weekdaySlots.at(-1), '22:30');
  assert.equal(weekendSlots.length, 24);
  assert.equal(weekendSlots[0], '11:00');
  assert.equal(weekendSlots.at(-1), '22:30');
});

test('applies a valid same-day early opening override to slots and validation', () => {
  const specialOpening = getActiveSpecialOpening(
    {
      special_opening_enabled: 'true',
      special_opening_date: '2026-07-27',
      special_opening_time: '11:00',
    },
    '2026-07-27',
  );

  assert.ok(specialOpening);
  assert.deepEqual(getPublicBookingHoursForDate('2026-07-27', specialOpening), {
    dayKind: 'WEEKDAY',
    openMinutes: PUBLIC_WEEKEND_OPEN_MINUTES,
    closeMinutes: PUBLIC_BOOKING_CLOSE_MINUTES,
  });

  const slots = getPublicTimeSlotsForDate('2026-07-27', 30, specialOpening);
  assert.equal(slots.length, 24);
  assert.equal(slots[0], '11:00');
  assert.equal(slots.at(-1), '22:30');
  assert.equal(
    validatePublicBookingTime('2026-07-27', '11:00', 1, specialOpening).valid,
    true,
  );

  assertRejectedWith(
    validatePublicBookingTime('2026-07-28', '11:00', 1, specialOpening),
    'OUTSIDE_PUBLIC_HOURS',
  );
});

test('ignores disabled, expired, invalid, and non-early opening overrides', () => {
  assert.equal(
    getActiveSpecialOpening(
      {
        special_opening_enabled: 'false',
        special_opening_date: '2026-07-27',
        special_opening_time: '11:00',
      },
      '2026-07-27',
    ),
    null,
  );
  assert.equal(
    getActiveSpecialOpening(
      {
        special_opening_enabled: 'true',
        special_opening_date: '2026-07-26',
        special_opening_time: '11:00',
      },
      '2026-07-27',
    ),
    null,
  );
  assert.equal(
    getActiveSpecialOpening(
      {
        special_opening_enabled: 'true',
        special_opening_date: '2026-07-27',
        special_opening_time: '11:15',
      },
      '2026-07-27',
    ),
    null,
  );
  assert.equal(
    getActiveSpecialOpening(
      {
        special_opening_enabled: 'true',
        special_opening_date: '2026-07-27',
        special_opening_time: '16:00',
      },
      '2026-07-27',
    ),
    null,
  );
});

test('accepts public-hour boundaries and sessions ending exactly at 11 PM', () => {
  assert.equal(validatePublicBookingTime('2026-07-27', '13:00', 0.5).valid, true);
  assert.equal(validatePublicBookingTime('2026-07-27', '22:30', 0.5).valid, true);
  assert.equal(validatePublicBookingTime('2026-08-01', '11:00', 1).valid, true);
  assert.equal(validatePublicBookingTime('2026-08-02', '22:00', 1).valid, true);
});

test('keeps the online schedule separate from the admin walk-in schedule', () => {
  assertRejectedWith(
    validatePublicBookingTime('2026-07-27', '09:00', 1),
    'OUTSIDE_PUBLIC_HOURS',
  );
  assert.equal(validateAdminWalkinTime('09:00', 1).valid, true);
  assert.equal(validateAdminWalkinTime('22:30', 0.5).valid, true);
});

test('rejects starts before opening, at closing, and sessions finishing after closing', () => {
  for (const [date, startTime, duration] of [
    ['2026-07-27', '12:30', 1],
    ['2026-07-27', '22:30', 1],
    ['2026-07-27', '23:00', 0.5],
    ['2026-08-01', '10:30', 1],
    ['2026-08-01', '22:30', 1],
    ['2026-08-01', '23:00', 0.5],
  ] as const) {
    assertRejectedWith(
      validatePublicBookingTime(date, startTime, duration),
      'OUTSIDE_PUBLIC_HOURS',
    );
  }
});

test('rejects invalid dates, times, and non-30-minute intervals with stable codes', () => {
  assertRejectedWith(
    validatePublicBookingTime('2026-02-29', '16:00', 1),
    'INVALID_DATE',
  );
  assertRejectedWith(
    validatePublicBookingTime('2026-07-27', '24:00', 1),
    'INVALID_START_TIME',
  );
  assertRejectedWith(
    validatePublicBookingTime('2026-07-27', '16:15', 1),
    'INVALID_SLOT_INTERVAL',
  );
  assertRejectedWith(
    validatePublicBookingTime('2026-07-27', '16:00', 0.75),
    'INVALID_SLOT_INTERVAL',
  );
});

test('PSVR2 uses quarter-hour starts through closing without changing standard slots', () => {
  const weekday = '2026-07-27';
  assert.deepEqual(getPublicTimeSlotsForDate(weekday, 15).slice(0, 3), ['13:00', '13:15', '13:30']);
  assert.equal(getPublicTimeSlotsForDate(weekday, 15).at(-1), '22:45');
  assert.equal(validatePublicBookingTime(weekday, '22:45', 0.25, null, 15).valid, true);
  assertRejectedWith(validatePublicBookingTime(weekday, '22:45', 0.5, null, 15), 'OUTSIDE_PUBLIC_HOURS');
  assertRejectedWith(validatePublicBookingTime(weekday, '13:15', 0.25), 'INVALID_SLOT_INTERVAL');
  assert.equal(validateAdminWalkinTime('09:15', 0.25, 15).valid, true);
  assert.equal(validateAdminWalkinTime('09:15', 0.25).valid, false);
});

test('gets the authoritative India wall clock from a server instant', () => {
  assert.deepEqual(
    getIndiaClock(new Date('2026-07-27T18:40:00.000Z')),
    {
      date: '2026-07-28',
      time: '00:10',
      minutes: 10,
    },
  );
});

test('preserves the 15-minute past-slot grace period in India time', () => {
  assert.equal(
    isBookingStartPastInIndia(
      '2026-07-28',
      '17:00',
      new Date('2026-07-28T11:44:59.000Z'),
    ),
    false,
  );
  assert.equal(
    isBookingStartPastInIndia(
      '2026-07-28',
      '17:00',
      new Date('2026-07-28T11:45:00.000Z'),
    ),
    true,
  );

  // At this instant UTC is still July 27, but India is already July 28.
  assert.equal(
    isBookingStartPastInIndia(
      '2026-07-28',
      '00:00',
      new Date('2026-07-27T18:45:00.000Z'),
    ),
    true,
  );
  assert.equal(
    isBookingStartPastInIndia(
      '2026-07-27',
      '00:00',
      new Date('2026-07-27T18:45:00.000Z'),
    ),
    true,
  );
  assert.equal(
    isBookingStartPastInIndia(
      '2026-07-27',
      '22:30',
      new Date('2026-07-28T11:45:00.000Z'),
    ),
    true,
  );
  assert.equal(
    isBookingStartPastInIndia(
      '2026-07-29',
      '16:00',
      new Date('2026-07-28T11:45:00.000Z'),
    ),
    false,
  );
});
