'use client';

import { Fragment, useEffect, useMemo, useState, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import {
  Calendar, Monitor, Clock, CheckCircle, ChevronRight,
  ChevronLeft, AlertCircle, Snowflake, Gamepad2, Minus, Award, ArrowLeft,
} from 'lucide-react';
import Psvr2Icon from '@/components/Psvr2Icon';
import {
  CLOSING_HOUR, formatTime, formatDate,
  formatCurrency, isSlotAvailable, addHours, getTimeSlotsForDate,
  getDurationOptions,
} from '@/lib/utils';
import {
  addIndiaCalendarDays,
  getActiveSpecialOpening,
  getIndiaClock,
  getSpecialOpeningNotice,
  isBookingStartPastInIndia,
  validatePublicBookingTime,
} from '@/lib/public-booking-time';
import { isPassDateEligible } from '@/lib/pass-rules';
import {
  GUILD_MEMBERSHIP_DISCOUNT_PERCENTAGE,
  getGuildMembershipEligibility,
  getGuildMembershipDiscountedTotal,
  guildMembershipName,
  isGuildMembershipType,
  selectPreferredGuildMembership,
} from '@/lib/guild-membership';
import { happyBookingProblem, readHappyConfig } from '@/lib/happy-ticket-rules';
import { submitRewardRequest } from '@/lib/reward-request-client';
import { CUSTOMER_GAME_REQUEST_MAX_LENGTH } from '@/lib/game-request';
import { formatSessionDuration, getPsvr2Packages, isPsvr2Station, stationSessionPrice, stationSlotStep, type StationBookingProfile } from '@/lib/station-booking';
import { authPageHref } from '@/lib/auth-return';
import { clearPsvr2DraftNotes, PSVR2_DRAFT_PARAM, psvr2DraftPath, readPsvr2DraftNotes, savePsvr2DraftNotes } from '@/lib/psvr2-booking-draft';
import styles from './booking.module.css';

type Station = StationBookingProfile & {
  id: string;
  name: string;
  hourlyRate: number;
  minDuration: number;
  hasControllers: boolean;
  position: number;
};

async function fetchActiveStations(signal?: AbortSignal): Promise<Station[]> {
  const response = await fetch('/api/stations', { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Could not load stations.');
  const data = await response.json();
  return (data.stations ?? []).filter((station: Station & { isActive: boolean }) => station.isActive);
}

type BookedSlot = { startTime: string; endTime: string; status: string };
type BookingBenefitMode = 'STANDARD' | 'HOUR_PASS' | 'GUILD' | 'HAPPY_TICKET';

const STATION_ICONS: Record<number, string> = {
  1: '🖥️', 2: '💻', 3: '🎮', 4: '🕹️', 5: '⚡',
  6: '🥽', 7: '📡', 8: '🎯', 9: '🏎️', 10: '✈️',
};

const STEPS = [
  { num: 1, label: 'Pick Date', icon: Calendar },
  { num: 2, label: 'Choose Station', icon: Monitor },
  { num: 3, label: 'Select Time', icon: Clock },
  { num: 4, label: 'Confirm', icon: CheckCircle },
];

export default function BookPageInner({
  serverNow,
  initialSettings,
}: {
  serverNow: string;
  initialSettings?: Record<string, string>;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const draftId = searchParams.get(PSVR2_DRAFT_PARAM);
  const { data: session } = useSession();
  const initialIndiaClock = getIndiaClock(new Date(serverNow));

  const [step, setStep] = useState(1);
  const [stations, setStations] = useState<Station[]>([]);
  const [stationsLoading, setStationsLoading] = useState(true);
  const [stationLoadFailed, setStationLoadFailed] = useState(false);
  const [slotAvailability, setSlotAvailability] = useState<{ key: string; bookings: BookedSlot[] | null } | null>(null);
  const [slotRefresh, setSlotRefresh] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [bookingClock, setBookingClock]         = useState(initialIndiaClock);
  const [selectedDate, setSelectedDate]         = useState(initialIndiaClock.date);
  const [selectedStation, setSelectedStation]   = useState<Station | null>(null);
  const appliedStationLink = useRef<string | null>(null);
  const isVrBooking = isPsvr2Station(selectedStation);
  const shouldLoadBenefits = selectedStation != null && !isVrBooking;
  const sessionUserId = session?.user?.id;
  const [selectedTime, setSelectedTime]         = useState('');
  const [resumeTime, setResumeTime]             = useState('');
  const [selectedDuration, setSelectedDuration] = useState<number>(1);
  const [extraControllers, setExtraControllers] = useState(0);
  const [controllerPrice, setControllerPrice]   = useState(
    initialSettings ? parseFloat(initialSettings.controller_price ?? '0') : 0
  );
  const [settingsMap, setSettingsMap]           = useState<Record<string, string>>(initialSettings ?? {});
  const [notes, setNotes]                       = useState('');

  const [benefitMode, setBenefitMode]           = useState<BookingBenefitMode>('STANDARD');
  const [activePasses, setActivePasses]         = useState<Array<{
    id: string; passType: string; totalHours: number; usedHours: number;
    status: string; purchasedAt: string; expiresAt: string;
  }>>([]);

  const [happyTickets, setHappyTickets] = useState<Array<{ id: string; status: string; expiresAt: string; rulesSnapshot: string }>>([]);
  const [happyTicketId, setHappyTicketId] = useState('');
  const [pendingHappyBooking, setPendingHappyBooking] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    try {
      const raw = sessionUserId && localStorage.getItem(`emiguild:reward:${sessionUserId}:HAPPY_BOOKING`);
      setPendingHappyBooking(raw ? JSON.parse(raw).payload : null);
    } catch {
      setError('Saved booking could not be read. Check My Bookings before retrying.');
    }
  }, [sessionUserId]);

  const linkedHappyTicketId = searchParams.get('happyTicket');
  const ticketLinkKey = JSON.stringify([sessionUserId, linkedHappyTicketId]);
  const handledTicketLink = useRef<string | null>(null);
  const [checkingTicket, setCheckingTicket] = useState(false);
  useEffect(() => {
    if (!sessionUserId || !shouldLoadBenefits) {
      setActivePasses([]);
      setHappyTickets([]);
      setHappyTicketId('');
      setCheckingTicket(false);
      setBenefitMode(mode => mode === 'HAPPY_TICKET' ? 'STANDARD' : mode);
      return;
    }

    const request = new AbortController();
    fetch('/api/user/pass', { signal: request.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (!request.signal.aborted) setActivePasses(data?.passes ?? []); })
      .catch(() => undefined);
    setCheckingTicket(Boolean(linkedHappyTicketId && handledTicketLink.current !== ticketLinkKey));
    fetch('/api/happy-tickets', { cache: 'no-store', signal: request.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (request.signal.aborted) return;
        const tickets = data?.wallet?.tickets?.filter((ticket: { status: string }) => ticket.status === 'CLAIMED') ?? [];
        setHappyTickets(tickets);
        if (handledTicketLink.current === ticketLinkKey) return;
        handledTicketLink.current = ticketLinkKey;
        if (linkedHappyTicketId && tickets.some((ticket: { id: string }) => ticket.id === linkedHappyTicketId)) {
          setHappyTicketId(linkedHappyTicketId);
          setBenefitMode(mode => mode === 'STANDARD' ? 'HAPPY_TICKET' : mode);
        }
      })
      .catch(() => undefined)
      .finally(() => { if (!request.signal.aborted) setCheckingTicket(false); });

    return () => request.abort();
  }, [sessionUserId, shouldLoadBenefits, linkedHappyTicketId, ticketLinkKey]);
  const happyTicket = happyTickets.find(t => t.id === happyTicketId);
  const usesHappyTicket = !isVrBooking && benefitMode === 'HAPPY_TICKET';
  const bookingNow = useMemo(() => new Date(`${bookingClock.date}T${bookingClock.time}:00+05:30`), [bookingClock.date, bookingClock.time]);
  const today = bookingClock.date;
  const maxDateStr = addIndiaCalendarDays(today, 30) ?? today;
  const specialOpening = useMemo(() => getActiveSpecialOpening(settingsMap, today), [settingsMap, today]);
  const happyProblem = happyTicket && selectedStation && selectedTime ? happyBookingProblem({ config: readHappyConfig(happyTicket.rulesSnapshot), stationId: selectedStation.id, hasControllers: selectedStation.hasControllers,
    date: selectedDate, startTime: selectedTime, duration: selectedDuration, expiresAt: new Date(happyTicket.expiresAt), now: bookingNow }) : 'Choose a ticket and session.';
  const controllerSectionRef = useRef<HTMLDivElement>(null);

  // Advance the booking UI from the server-rendered instant with a monotonic
  // browser timer. Device date, time, and timezone changes cannot alter it.
  useEffect(() => {
    const serverEpochMs = Date.parse(serverNow);
    if (!Number.isFinite(serverEpochMs)) return;

    const monotonicAnchorMs = performance.now();
    const tick = () => {
      const elapsedMs = Math.max(0, performance.now() - monotonicAnchorMs);
      const nextClock = getIndiaClock(new Date(serverEpochMs + elapsedMs));
      setBookingClock((current) => (
        current.date === nextClock.date
        && current.time === nextClock.time
          ? current
          : nextClock
      ));
    };

    tick();
    const timer = window.setInterval(tick, 15_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [serverNow]);

  useEffect(() => {
    if (selectedDate >= bookingClock.date) return;
    setSelectedDate(bookingClock.date);
    setSelectedTime('');
    setResumeTime('');
    setSlotRefresh(current => current + 1);
    if (step === 4) {
      setStep(3);
      setError('The booking date has passed. Choose a new time for today.');
    }
  }, [bookingClock.date, selectedDate, step]);

  // Load stations
  useEffect(() => {
    const request = new AbortController();
    fetchActiveStations(request.signal)
      .then(activeStations => { if (!request.signal.aborted) setStations(activeStations); })
      .catch(() => { if (!request.signal.aborted) setStationLoadFailed(true); })
      .finally(() => { if (!request.signal.aborted) setStationsLoading(false); });
    return () => request.abort();
  }, []);

  // Load controller price from settings
  useEffect(() => {
    if (initialSettings) return;
    fetch('/api/settings')
      .then((r) => r.json())
      .then((d) => {
        setSettingsMap(d);
        setControllerPrice(parseFloat(d.controller_price ?? '0'));
      });
  }, [initialSettings]);

  // Pre-select station from URL param after stations load
  useEffect(() => {
    const stationId = searchParams.get('station');
    if (!stationId) {
      appliedStationLink.current = null;
      return;
    }
    const link = searchParams.toString();
    if (stationsLoading || appliedStationLink.current === link) return;

    appliedStationLink.current = link;
    const found = stations.find((station) => station.id === stationId);
    const isVrLink = isPsvr2Station(found) || searchParams.has('package');
    const date = searchParams.get('date');
    const validDate = date && date >= today && date <= maxDateStr && addIndiaCalendarDays(date, 0) === date;
    const packages = getPsvr2Packages(found);
    if (isVrLink && validDate) setSelectedDate(date);

    setSelectedTime('');
    setResumeTime('');
    setSlotRefresh(current => current + 1);
    if (!found || (isVrLink && !packages.length)) {
      setSelectedStation(null);
      setStep(2);
      setError(stationLoadFailed ? 'Could not load stations. Refresh to try again.' : 'That station is unavailable. Choose another station.');
      return;
    }

    setError('');
    setSelectedStation(found);
    if (isVrLink) {
      const linkedPackage = packages.find(item => item.key === searchParams.get('package'));
      setSelectedDuration((linkedPackage ?? packages[0]).minutes / 60);
      setBenefitMode('STANDARD');
      setExtraControllers(0);
      const startTime = searchParams.get('time');
      setNotes(startTime && linkedPackage && validDate
        ? readPsvr2DraftNotes(draftId, psvr2DraftPath(found.id, linkedPackage.key, date, startTime)) ?? ''
        : '');
      if (startTime && linkedPackage && validDate) {
        setResumeTime(startTime);
      } else if (startTime) {
        setError('Choose a new time for your PSVR2 session.');
      }
    }
    setStep(3);
  }, [searchParams, stations, stationsLoading, stationLoadFailed, today, maxDateStr, draftId]);

  // Load booked slots when station or date changes
  const selectedStationId = selectedStation?.id;
  const slotParams = selectedStationId && selectedDate
    ? new URLSearchParams({ stationId: selectedStationId, date: selectedDate }).toString()
    : '';
  const slotKey = `${slotParams}:${slotRefresh}`;
  const checkedAvailability = slotParams && slotAvailability?.key === slotKey ? slotAvailability : null;
  const loading = !!slotParams && !checkedAvailability;
  const slotRequestFailed = checkedAvailability?.bookings === null;
  const bookedSlots = checkedAvailability?.bookings ?? null;
  useEffect(() => {
    if (!slotParams) return;
    const request = new AbortController();
    fetch('/api/slots?' + slotParams, { signal: request.signal, cache: 'no-store' })
      .then(res => {
        if (!res.ok) throw new Error('Could not check availability.');
        return res.json();
      })
      .then(data => {
        if (!Array.isArray(data.bookings)) throw new Error('Missing availability data.');
        if (!request.signal.aborted) setSlotAvailability({ key: slotKey, bookings: data.bookings });
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setSlotAvailability({ key: slotKey, bookings: null });
          setSelectedTime('');
        }
      });
    return () => request.abort();
  }, [slotParams, slotKey]);

  useEffect(() => {
    if (step !== 3 || selectedDate < today || !resumeTime || !bookedSlots || !isVrBooking) return;
    setResumeTime('');
    if (!validatePublicBookingTime(selectedDate, resumeTime, selectedDuration, specialOpening, 15).valid
      || isBookingStartPastInIndia(selectedDate, resumeTime, bookingNow, 0)
      || !isSlotAvailable(resumeTime, selectedDuration, bookedSlots)) {
      setError('That time is no longer available. Choose a different slot.');
      return;
    }

    setSelectedTime(resumeTime);
    setStep(4);
  }, [step, today, resumeTime, bookedSlots, isVrBooking, selectedDate, selectedDuration, specialOpening, bookingNow]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [step]);

  const controllerCharge = extraControllers * controllerPrice * selectedDuration;
  const packageOptions = getPsvr2Packages(selectedStation);
  const selectedPackage = packageOptions.find(pkg => pkg.minutes === selectedDuration * 60);
  const bookingCallback = selectedStation && selectedPackage && selectedTime
    ? psvr2DraftPath(selectedStation.id, selectedPackage.key, selectedDate, selectedTime)
    : null;
  const loginHref = authPageHref('/login', bookingCallback);
  const loginHrefWithDraft = () => authPageHref('/login', bookingCallback && savePsvr2DraftNotes(bookingCallback, notes));
  const sessionCost = selectedStation ? stationSessionPrice(selectedStation, selectedDuration) ?? 0 : 0;
  const normalPrice = sessionCost + controllerCharge;
  const usesHourPass = !isVrBooking && benefitMode === 'HOUR_PASS';
  const usesGuildMembership = !isVrBooking && benefitMode === 'GUILD';
  const guildMembershipPrice = getGuildMembershipDiscountedTotal(normalPrice);
  const totalPrice = usesHourPass
    ? controllerCharge
    : usesGuildMembership
      ? guildMembershipPrice
      : usesHappyTicket ? Math.max(0, normalPrice - (selectedStation?.hourlyRate ?? 0)) : normalPrice;
  const stationPassAllowed = selectedStation != null && !isVrBooking;
  const hourPasses = activePasses.filter((pass) => !isGuildMembershipType(pass.passType));
  const compatiblePass = selectedStation && !isVrBooking
    ? hourPasses.find((pass) =>
        selectedStation.hasControllers
          ? ['BRONZE', 'SILVER', 'GOLD'].includes(pass.passType)
          : ['BLACK', 'APEX'].includes(pass.passType)
      ) ?? null
    : null;
  const passDateAllowed = isPassDateEligible(selectedDate);
  const activeMembership = selectPreferredGuildMembership(activePasses);
  const membershipEligibility = getGuildMembershipEligibility({
    membership: activeMembership,
    bookingDate: selectedDate,
    hasControllers: selectedStation?.hasControllers ?? false,
    extraControllers,
  });
  const compatiblePassRemaining = compatiblePass
    ? compatiblePass.totalHours - compatiblePass.usedHours
    : 0;
  const canUseHourPass = Boolean(
    compatiblePass
    && compatiblePassRemaining >= selectedDuration
    && stationPassAllowed
    && passDateAllowed,
  );

  useEffect(() => {
    if (benefitMode === 'HOUR_PASS' && !canUseHourPass) setBenefitMode('STANDARD');
    if (benefitMode === 'GUILD' && !membershipEligibility.eligible) setBenefitMode('STANDARD');
  }, [benefitMode, canUseHourPass, membershipEligibility.eligible]);

  const handleSubmit = async () => {
    if (!selectedStation || !selectedTime || (isVrBooking && !selectedPackage)) return;
    if (!session) {
      router.push(loginHrefWithDraft());
      return;
    }
    if (isVrBooking && isBookingStartPastInIndia(selectedDate, selectedTime, bookingNow, 0)) {
      setSelectedTime('');
      setStep(3);
      setError('That time has already passed. Choose a different slot.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const payload = {
          stationId:       selectedStation.id,
          date:            selectedDate,
          startTime:       selectedTime,
          duration:        selectedDuration,
          extraControllers,
          notes,
          benefitMode: isVrBooking ? 'STANDARD' : benefitMode,
          ...(selectedPackage && { expectedPackagePrice: selectedPackage.price }),
          hourPassId: usesHourPass ? compatiblePass?.id ?? null : null,
          appliedBenefitType: usesGuildMembership ? activeMembership?.passType ?? null : null,
          usePass: usesHourPass,
          passId: usesHourPass ? compatiblePass?.id ?? null : null,
        };
      if (usesHappyTicket) {
        if (!happyTicketId || happyProblem) throw new Error(happyProblem || 'Choose a Happy Ticket.');
        const data = await submitRewardRequest(session.user!.id, 'HAPPY_BOOKING', '/api/bookings', { ...payload, happyTicketId });
        router.push(`/book/confirm?id=${data.booking.id}`); return;
      }
      const res = await fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Booking failed. Please try again.');
        if (data.code === 'STATION_CONFLICT' || data.code === 'VENUE_FULL') {
          setSelectedTime('');
          setStep(3);
          setSlotRefresh(current => current + 1);
        } else if (isVrBooking && ['PRICE_CHANGED', 'STATION_UNAVAILABLE', 'INVALID_PACKAGE'].includes(data.code)) {
          const freshStations = await fetchActiveStations();
          setStations(freshStations);
          const fresh = freshStations.find(station => station.id === selectedStation.id);
          const freshPackage = getPsvr2Packages(fresh).some(pkg => pkg.key === selectedPackage?.key);
          if (fresh && freshPackage) {
            setSelectedStation(fresh);
          } else {
            setSelectedStation(null);
            setSelectedTime('');
            setStep(2);
            setError('That PSVR2 session is unavailable. Choose another station.');
          }
        }
        setSubmitting(false);
        return;
      }
      clearPsvr2DraftNotes(draftId);
      router.push(`/book/confirm?id=${data.booking.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong. Please try again.');
      try { const raw = localStorage.getItem(`emiguild:reward:${session?.user?.id}:HAPPY_BOOKING`); if (raw) setPendingHappyBooking(JSON.parse(raw).payload); } catch { /* Keep visible failure. */ }
      setSubmitting(false);
    }
  };

  const canProceed = () => {
    if (step === 1) return !!selectedDate;
    if (step === 2) return !!selectedStation;
    if (step === 3) return !checkingTicket && !!bookedSlots && !!selectedTime && (!isVrBooking || !!selectedPackage) && (!usesHappyTicket || !happyProblem);
    return true;
  };

  const selectDate = (nextDate: string) => {
    if (nextDate === selectedDate) return;
    setSelectedDate(nextDate);
    setSelectedTime('');
    setResumeTime('');
    setSlotRefresh(current => current + 1);
  };

  const selectStation = (station: Station) => {
    setSelectedStation(station);
    setSelectedDuration(station.minDuration ?? 1);
    if (isPsvr2Station(station)) setBenefitMode('STANDARD');
    setSelectedTime('');
    setResumeTime('');
    setSlotRefresh(current => current + 1);
    setError('');
    setExtraControllers(0);
    setTimeout(
      () => controllerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      50,
    );
  };

  const specialOpeningNotice = getSpecialOpeningNotice(
    specialOpening,
    bookingClock.minutes,
  );

  return (
    <div className="page-wrapper">
      <div className="container-sm">
        <Link href="/" className="btn btn-ghost btn-sm" style={{ marginBottom: 'var(--space-lg)' }}>
          <ArrowLeft size={16} />
          Back to Home
        </Link>

        {/* Header */}
        <div style={{ marginBottom: 'var(--space-2xl)' }}>
          <h1 className="page-title">
            <span className="text-gradient">Book</span> Your Session
          </h1>
          <p style={{ color: 'var(--color-text-secondary)', marginTop: 8 }}>
            Reserve your gaming station in a few easy steps
          </p>
        </div>

        {specialOpeningNotice && (
          <div className={`special-opening-banner ${specialOpeningNotice.state}`}>
            <Clock size={18} />
            <div>
              <strong>{specialOpeningNotice.title}</strong>
              <span>{specialOpeningNotice.detail}</span>
            </div>
          </div>
        )}

        {/* Step Indicators */}
        <div className="booking-steps" style={{ marginBottom: 'var(--space-2xl)' }}>
          {STEPS.map((s, i) => (
            <Fragment key={s.num}>
              <div
                className={`booking-step ${step === s.num ? 'active' : step > s.num ? 'done' : ''}`}
              >
                <div className="booking-step-num">
                  {step > s.num ? <CheckCircle size={16} /> : s.num}
                </div>
                <div className="booking-step-label">{s.label}</div>
              </div>
              {i < STEPS.length - 1 && (
                <div className="booking-step-connector" />
              )}
            </Fragment>
          ))}
        </div>

        {/* ── STEP 1: Date ── */}
        {step === 1 && (
          <div className="card animate-fade-in-up">
            <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 'var(--space-xl)' }}>
              <Calendar
                size={20}
                style={{ display: 'inline', marginRight: 8, color: 'var(--color-accent-primary)' }}
              />
              Choose a Date
            </h2>

            <div className="form-group">
              <label className="form-label" htmlFor="booking-date">Select Date</label>
              <input
                id="booking-date"
                type="date"
                className="form-input"
                value={selectedDate}
                min={today}
                max={maxDateStr}
                onChange={(e) => selectDate(e.target.value)}
                style={{ fontSize: '1rem', padding: '16px' }}
              />
            </div>

            {selectedDate && (
              <div className="alert alert-info" style={{ marginTop: 'var(--space-md)' }}>
                <Calendar size={16} />
                Selected: <strong>{formatDate(selectedDate)}</strong>
              </div>
            )}

            {/* Quick date buttons */}
            <div
              style={{
                display: 'flex',
                gap: 'var(--space-sm)',
                flexWrap: 'wrap',
                marginTop: 'var(--space-lg)',
              }}
            >
              {[0, 1, 2, 3, 4, 5, 6].map((offset) => {
                const dateStr = addIndiaCalendarDays(today, offset) ?? today;
                const label =
                  offset === 0
                    ? 'Today'
                    : offset === 1
                    ? 'Tomorrow'
                    : new Date(`${dateStr}T00:00:00+05:30`).toLocaleDateString('en-IN', {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        timeZone: 'Asia/Kolkata',
                      });
                return (
                  <button
                    key={dateStr}
                    className={`btn ${selectedDate === dateStr ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                    onClick={() => selectDate(dateStr)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ── STEP 2: Station ── */}
        {step === 2 && (
          <div className="animate-fade-in-up">
            <div className="card" style={{ marginBottom: 'var(--space-lg)' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: 700 }}>
                <Monitor
                  size={20}
                  style={{ display: 'inline', marginRight: 8, color: 'var(--color-accent-primary)' }}
                />
                Choose a Station
              </h2>
              <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.875rem', marginTop: 6 }}>
                Booking for <strong>{formatDate(selectedDate)}</strong>
              </p>
            </div>

            {error && <p className="alert alert-error" role="alert">{error}</p>}
            {stationLoadFailed && !error && <p className="alert alert-error" role="alert">Could not load stations. Refresh to try again.</p>}
            <div className="stations-grid booking-station-grid">
              {stationsLoading
                ? /* ── Skeleton placeholder cards ── */
                  Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="station-skeleton-card">
                      <div className="skeleton station-skeleton-icon" />
                      <div className="station-skeleton-details">
                        <div className="skeleton" style={{ height: 13, width: '70%' }} />
                        <div className="skeleton" style={{ height: 10, width: '45%' }} />
                      </div>
                      <div className="station-skeleton-rate">
                        <div className="skeleton" style={{ height: 13, width: 44 }} />
                        <div className="skeleton" style={{ height: 9,  width: 32 }} />
                      </div>
                    </div>
                  ))
                : stations.map((station) => {
                const vr = isPsvr2Station(station);
                const firstSession = getPsvr2Packages(station)[0];
                return (
                <button
                  type="button"
                  key={station.id}
                  className={`station-card booking-station-option ${selectedStation?.id === station.id ? 'selected' : ''}`}
                  onClick={() => selectStation(station)}
                  aria-pressed={selectedStation?.id === station.id}
                >
                  <span className="booking-station-icon" aria-hidden="true">
                    {vr ? <Psvr2Icon size={24} /> : STATION_ICONS[station.position] || '🖥️'}
                  </span>

                  <span className="booking-station-details">
                    <span className="booking-station-heading">
                      <span className="station-name">{station.name}</span>
                      {selectedStation?.id === station.id && (
                        <CheckCircle
                          className="booking-station-check"
                          size={17}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    {!vr && <span className={`booking-station-type ${station.hasControllers ? '' : 'racing'}`}>
                      <Gamepad2 size={12} aria-hidden="true" />
                      {station.hasControllers ? 'PlayStation' : 'Racing simulator'}
                    </span>}
                  </span>

                  <span className="booking-station-rate">
                    <strong>{firstSession ? formatCurrency(firstSession.price) : vr ? 'Unavailable' : formatCurrency(station.hourlyRate)}</strong>
                    {firstSession ? <span>{firstSession.minutes} min</span> : !vr && <span>per hour</span>}
                  </span>
                </button>
              ); })}
            </div>

            {/* ── Controller Selector (appears after station is picked, only if station supports controllers) ── */}
            {selectedStation && selectedStation.hasControllers && (
              <div className="controller-selector" ref={controllerSectionRef}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--space-sm)' }}>
                  <div>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Gamepad2 size={18} style={{ color: 'var(--color-accent-primary)' }} />
                      Controllers
                    </h3>
                    <p style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginTop: 4 }}>
                      1 controller included free · Add up to 3 more
                    </p>
                  </div>
                  {controllerPrice > 0 && (
                    <span className="controller-price-badge">
                      +{formatCurrency(controllerPrice)} / hr / extra
                    </span>
                  )}
                </div>

                {/* Visual slot row */}
                <div className="controller-slots">
                  {/* Slot 0: Always included free */}
                  <div className="controller-slot included" title="Included free">
                    <span className="controller-icon">🎮</span>
                    <span>Free</span>
                  </div>

                  {/* Divider */}
                  <div className="controller-divider" />

                  {/* Slots 1–3: Extra (clickable) */}
                  {[1, 2, 3].map((n) => {
                    const isSelected = extraControllers >= n;
                    return (
                      <div
                        key={n}
                        className={`controller-slot ${isSelected ? 'extra' : 'empty'}`}
                        title={isSelected ? `Click to remove extra controller ${n}` : `Add extra controller ${n} — ${formatCurrency(controllerPrice)}`}
                        onClick={() => setExtraControllers(isSelected && extraControllers === n ? n - 1 : n)}
                        role="button"
                        aria-label={`Extra controller ${n}`}
                        tabIndex={0}
                        onKeyDown={(e) => e.key === 'Enter' && setExtraControllers(isSelected && extraControllers === n ? n - 1 : n)}
                      >
                        <span className="controller-icon">{isSelected ? '🎮' : '➕'}</span>
                        <span>{isSelected ? `+${n}` : `Slot ${n}`}</span>
                      </div>
                    );
                  })}
                </div>

                {/* Summary row */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--space-sm)', paddingTop: 'var(--space-sm)', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                  <div style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)' }}>
                    {extraControllers === 0
                      ? '1 controller (included)'
                      : `${1 + extraControllers} controllers total · 1 free + ${extraControllers} extra`
                    }
                  </div>
                  {extraControllers > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                        onClick={() => setExtraControllers(0)}
                        title="Remove all extra controllers"
                      >
                        <Minus size={12} /> Remove all
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── STEP 3: Time ── */}
        {step === 3 && (
          <div className="card animate-fade-in-up">
            <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 4 }}>
              <Clock
                size={20}
                style={{ display: 'inline', marginRight: 8, color: 'var(--color-accent-primary)' }}
              />
              Select Time Slot
            </h2>
            <p
              style={{
                color: 'var(--color-text-secondary)',
                fontSize: '0.875rem',
                marginBottom: 'var(--space-xl)',
              }}
            >
              {selectedStation?.name} · {formatDate(selectedDate)}
            </p>

            {error && <p className="alert alert-error" role="alert">{error}</p>}

            {/* Duration selector */}
            <div className="form-group" style={{ marginBottom: 'var(--space-xl)' }}>
              <label className="form-label">Session Duration</label>
              <div style={{ display: 'flex', gap: 'var(--space-sm)', flexWrap: 'wrap' }}>
                {(isVrBooking ? packageOptions.map(pkg => ({
                  value: pkg.minutes / 60,
                  label: `${pkg.minutes} min · ${formatCurrency(pkg.price)}`,
                  regularPrice: pkg.regularPrice,
                })) : getDurationOptions(selectedStation?.minDuration ?? 1)).map((opt) => (
                  <button
                    key={opt.value}
                    aria-pressed={selectedDuration === opt.value}
                    className={`btn ${
                      selectedDuration === opt.value ? 'btn-primary' : 'btn-ghost'
                    } btn-sm`}
                    onClick={() => {
                      setSelectedDuration(opt.value);
                      setSelectedTime('');
                      setResumeTime('');
                    }}
                  >
                    {opt.label}
                    {'regularPrice' in opt && typeof opt.regularPrice === 'number' && <>
                      <s className="psvr2-regular-price" aria-hidden="true">{formatCurrency(opt.regularPrice)}</s>
                      <span className="emi-sr-only">Regular price {formatCurrency(opt.regularPrice)}</span>
                    </>}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: 'var(--space-2xl)',
                  color: 'var(--color-text-muted)',
                }}
              >
                Loading availability...
              </div>
            ) : slotRequestFailed ? (
              <div className="alert alert-error" role="alert">
                Availability could not be checked.
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => setSlotRefresh(current => current + 1)}>Try again</button>
              </div>
            ) : (
              <>
                <div className="form-label" style={{ marginBottom: 'var(--space-sm)' }}>
                  Available Start Times
                </div>
                <div className={`time-slots-grid ${styles.timeSlots}`}>
                  {getTimeSlotsForDate(selectedDate, stationSlotStep(selectedStation), specialOpening).map((time) => {
                    const [slotH, slotM] = time.split(':').map(Number);
                    const slotStartMinsVal = slotH * 60 + slotM;
                    const slotEndMinsVal = slotStartMinsVal + Math.round(selectedDuration * 60);
                    // Hide slots where booking would run past closing time (11 PM = 1380 mins)
                    if (slotEndMinsVal > CLOSING_HOUR * 60) return null;

                    // Shared-screen bookings retain their existing grace period.
                    const isPast = (
                      selectedDate < bookingClock.date
                      || (
                        selectedDate === bookingClock.date
                        && slotStartMinsVal + (isVrBooking ? 0 : 15) <= bookingClock.minutes
                      )
                    );

                    // Detect frozen (BLOCKED) vs normal booked overlap
                    const isFrozen = bookedSlots?.some((b) => {
                      if (b.status !== 'BLOCKED') return false;
                      const [bSH, bSM] = b.startTime.split(':').map(Number);
                      const [bEH, bEM] = b.endTime.split(':').map(Number);
                      const bStartM = bSH * 60 + bSM;
                      const bEndM = bEH * 60 + bEM;
                      return slotStartMinsVal < bEndM && slotEndMinsVal > bStartM;
                    });
                    const booked = !isFrozen && !isSlotAvailable(time, selectedDuration, bookedSlots ?? []);
                    const unavailable = isPast || isFrozen || booked;

                    // Determine slot state class
                    const slotClass = isPast    ? 'slot-past'
                                    : isFrozen  ? 'slot-frozen'
                                    : booked    ? 'slot-booked'
                                    : selectedTime === time ? 'selected'
                                    : '';

                    return (
                      <button
                        key={time}
                        className={`time-slot ${slotClass}`}
                        onClick={() => {
                          setSelectedTime(time);
                          setError('');
                        }}
                        disabled={unavailable}
                        aria-pressed={selectedTime === time && !unavailable}
                        title={
                          isPast    ? 'This time has already passed'
                          : isFrozen  ? 'Reserved for walk-in customer'
                          : booked    ? 'Already booked'
                          : `Book from ${formatTime(time)}`
                        }
                      >
                        {isFrozen
                          ? <><Snowflake size={11} style={{ display: 'inline', marginRight: 2 }} />{formatTime(time)}</>
                          : formatTime(time)
                        }
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', gap: 'var(--space-lg)', marginTop: 'var(--space-lg)', fontSize: '0.8rem', color: 'var(--color-text-muted)', flexWrap: 'wrap' }}>
                  {/* Available */}
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 12, height: 12, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--color-border)', borderRadius: 2 }} />
                    Available
                  </span>
                  {/* Selected */}
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={styles.selectedSlotSwatch} />
                    Selected
                  </span>
                  {/* Past */}
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: 0.5 }}>
                    <span style={{ width: 12, height: 12, background: 'transparent', border: '1px solid var(--color-border)', borderRadius: 2 }} />
                    <span style={{ textDecoration: 'line-through' }}>Past</span>
                  </span>
                  {/* Booked */}
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 12, height: 12, background: 'rgba(239,68,68,0.05)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 2 }} />
                    <span style={{ color: '#ef4444', textDecoration: 'line-through' }}>Booked</span>
                  </span>
                </div>

              </>
            )}

            {selectedTime && (
              <>
                {!isVrBooking && hourPasses.length > 0 && !compatiblePass && (
                  <div className="alert alert-info" style={{ marginTop: 'var(--space-lg)' }}>
                    <Award size={16} />
                    {selectedStation?.hasControllers
                      ? 'This station uses Bronze, Silver, or Gold passes.'
                      : 'This station uses Black or Apex simulator passes.'}
                  </div>
                )}

                {!isVrBooking && (activeMembership || compatiblePass) && (() => {
                  const PASS_COLOR: Record<string, string> = {
                    BRONZE: '#cd7f32',
                    SILVER: '#c0c0c0',
                    GOLD: '#FFD700',
                    BLACK: '#d8dee9',
                    APEX: '#67e8f9',
                  };
                  const PASS_BG: Record<string, string> = {
                    BRONZE: '205,127,50',
                    SILVER: '192,192,192',
                    GOLD: '255,215,0',
                    BLACK: '216,222,233',
                    APEX: '103,232,249',
                  };
                  const passColor = compatiblePass ? PASS_COLOR[compatiblePass.passType] ?? '#FFD700' : '#FFD700';
                  const membershipColor = activeMembership?.passType === 'GUILD_MASTER' ? '#f4cf58' : '#93c5fd';
                  return (
                    <div style={{ marginTop: 'var(--space-lg)' }}>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 8 }}>
                        Booking Benefit
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {activeMembership && (
                          <button
                            type="button"
                            aria-pressed={usesGuildMembership}
                            onClick={() => membershipEligibility.eligible && setBenefitMode('GUILD')}
                            disabled={!membershipEligibility.eligible}
                            style={{
                              minHeight: 64, display: 'flex', alignItems: 'center', gap: 12,
                              padding: '12px 14px', borderRadius: 'var(--radius-md)', textAlign: 'left',
                              border: `2px solid ${usesGuildMembership ? membershipColor : membershipEligibility.eligible ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.06)'}`,
                              background: usesGuildMembership ? 'rgba(244,207,88,0.07)' : 'var(--color-bg-card)',
                              color: 'inherit', cursor: membershipEligibility.eligible ? 'pointer' : 'not-allowed',
                              opacity: membershipEligibility.eligible ? 1 : 0.58,
                              transition: 'border-color 0.15s, background 0.15s',
                            }}
                          >
                            <span style={{ width: 18, height: 18, borderRadius: '50%', border: `2px solid ${membershipColor}`, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                              {usesGuildMembership && <span style={{ width: 8, height: 8, borderRadius: '50%', background: membershipColor }} />}
                            </span>
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, fontSize: '0.875rem', color: usesGuildMembership ? membershipColor : 'var(--color-text-primary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <Award size={14} /> Apply {guildMembershipName(activeMembership.passType)}
                                </span>
                                {membershipEligibility.eligible && <strong style={{ color: '#4ade80', fontSize: '0.76rem' }}>{GUILD_MEMBERSHIP_DISCOUNT_PERCENTAGE}% OFF</strong>}
                              </span>
                              <span style={{ display: 'block', fontSize: '0.76rem', color: membershipEligibility.eligible ? 'var(--color-text-muted)' : '#f59e0b', marginTop: 3, lineHeight: 1.4 }}>
                                {membershipEligibility.eligible
                                  ? `Save ${formatCurrency(normalPrice - guildMembershipPrice)}. Valid until ${new Date(activeMembership.expiresAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}.`
                                  : membershipEligibility.reason}
                              </span>
                            </span>
                          </button>
                        )}

                        {compatiblePass && (
                          <button
                            type="button"
                            aria-pressed={usesHourPass}
                            onClick={() => canUseHourPass && setBenefitMode('HOUR_PASS')}
                            disabled={!canUseHourPass}
                            style={{
                              minHeight: 64, display: 'flex', alignItems: 'center', gap: 12,
                              padding: '12px 14px', borderRadius: 'var(--radius-md)', textAlign: 'left',
                              border: `2px solid ${usesHourPass ? passColor : canUseHourPass ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.06)'}`,
                              background: usesHourPass ? `rgba(${PASS_BG[compatiblePass.passType] ?? '255,215,0'},0.08)` : 'var(--color-bg-card)',
                              color: 'inherit', cursor: canUseHourPass ? 'pointer' : 'not-allowed',
                              opacity: canUseHourPass ? 1 : 0.58,
                              transition: 'border-color 0.15s, background 0.15s',
                            }}
                          >
                            <span style={{ width: 18, height: 18, borderRadius: '50%', border: `2px solid ${passColor}`, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                              {usesHourPass && <span style={{ width: 8, height: 8, borderRadius: '50%', background: passColor }} />}
                            </span>
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, fontSize: '0.875rem', color: usesHourPass ? passColor : 'var(--color-text-primary)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <Award size={14} /> Use {compatiblePass.passType.charAt(0) + compatiblePass.passType.slice(1).toLowerCase()} Pass
                                </span>
                                {canUseHourPass && <strong style={{ color: '#4ade80', fontSize: '0.76rem' }}>SESSION COVERED</strong>}
                              </span>
                              <span style={{ display: 'block', fontSize: '0.76rem', color: 'var(--color-text-muted)', marginTop: 3, lineHeight: 1.4 }}>
                                {!passDateAllowed
                                  ? 'Passes are available Monday through Friday only.'
                                  : canUseHourPass
                                    ? `${compatiblePassRemaining} hrs remaining - ${compatiblePassRemaining - selectedDuration} after this session`
                                    : `Only ${compatiblePassRemaining} hr(s) left - need ${selectedDuration} hr(s)`}
                              </span>
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          aria-pressed={benefitMode === 'STANDARD'}
                          onClick={() => {
                            handledTicketLink.current = ticketLinkKey;
                            setBenefitMode('STANDARD');
                          }}
                          style={{
                            minHeight: 64, display: 'flex', alignItems: 'center', gap: 12,
                            padding: '12px 14px', borderRadius: 'var(--radius-md)', textAlign: 'left',
                            border: `2px solid ${benefitMode === 'STANDARD' ? 'var(--color-accent-primary)' : 'rgba(255,255,255,0.12)'}`,
                            background: benefitMode === 'STANDARD' ? 'rgba(108,99,255,0.08)' : 'var(--color-bg-card)',
                            color: 'inherit', cursor: 'pointer', transition: 'border-color 0.15s, background 0.15s',
                          }}
                        >
                          <span style={{ width: 18, height: 18, borderRadius: '50%', border: '2px solid var(--color-accent-primary)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                            {benefitMode === 'STANDARD' && <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--color-accent-primary)' }} />}
                          </span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: 'block', fontWeight: 700, fontSize: '0.875rem', color: benefitMode === 'STANDARD' ? 'var(--color-accent-primary)' : 'var(--color-text-primary)' }}>Pay Normally</span>
                            <span style={{ display: 'block', fontSize: '0.76rem', color: 'var(--color-text-muted)', marginTop: 3 }}>Pay the regular amount when you arrive.</span>
                          </span>
                          <strong style={{ flexShrink: 0, fontSize: '0.82rem', color: 'var(--color-text-secondary)' }}>{formatCurrency(normalPrice)}</strong>
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {!isVrBooking && happyTickets.length > 0 && <div className="card" style={{ padding: 14, marginTop: 14 }}>
                  <label htmlFor="happy-booking-ticket">Happy Ticket · 1 free base PS5 hour</label>
                  <select id="happy-booking-ticket" className="form-input" value={usesHappyTicket ? happyTicketId : ''} onChange={e => { setHappyTicketId(e.target.value); setBenefitMode(e.target.value ? 'HAPPY_TICKET' : 'STANDARD'); }} style={{ minHeight: 44, width: '100%', marginTop: 8 }}>
                    <option value="">Choose a ticket</option>{happyTickets.map(t => <option key={t.id} value={t.id}>Expires {new Date(Date.parse(t.expiresAt) - 1).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</option>)}
                  </select>
                  {usesHappyTicket && <><p>{happyProblem || 'One base hour covered. Extra time and controllers remain payable.'}</p><button type="button" className="btn btn-ghost" onClick={() => { setBenefitMode('STANDARD'); setHappyTicketId(''); }}>Pay normally instead</button></>}
                </div>}
                <div
                  className="alert alert-success"
                  style={{ marginTop: 'var(--space-lg)', flexWrap: 'wrap', gap: 4 }}
                >
                  <CheckCircle size={16} style={{ flexShrink: 0 }} />
                  <span style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                    <span>Selected:</span>
                    <strong>{formatTime(selectedTime)}</strong>
                    <span>—</span>
                    <strong>{formatTime(addHours(selectedTime, selectedDuration))}</strong>
                    <span>·</span>
                    <span>
                      {usesHourPass
                        ? <><strong style={{ color: '#4ade80' }}>Pass Booking</strong>{controllerCharge > 0 ? ` + ${formatCurrency(controllerCharge)} controllers` : ''}</>
                        : usesGuildMembership
                          ? <><strong style={{ color: '#4ade80' }}>{guildMembershipName(activeMembership?.passType ?? '')} applied</strong> · Total: <strong>{formatCurrency(totalPrice)}</strong></>
                          : <>Total: <strong>{formatCurrency(totalPrice)}</strong></>
                      }
                    </span>
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── STEP 4: Confirm ── */}
        {pendingHappyBooking && <div className="alert alert-warning" role="status" style={{ flexWrap: 'wrap' }}>
          <span>Previous Happy Ticket booking: {String(pendingHappyBooking.date)} ? {String(pendingHappyBooking.startTime)}. Check its result before booking again.</span>
          <button className="btn btn-secondary" disabled={submitting} onClick={async () => {
            if (!session?.user?.id) return; setSubmitting(true);
            try { const data = await submitRewardRequest(session.user.id, 'HAPPY_BOOKING', '/api/bookings', pendingHappyBooking); setPendingHappyBooking(null); router.push(`/book/confirm?id=${data.booking.id}`); }
            catch (e) { setError(e instanceof Error ? e.message : 'Unable to recover booking.'); }
            finally { setSubmitting(false); }
          }}>Check result / Retry</button>
        </div>}
        {step === 4 && (
          <div className="card animate-fade-in-up">
            <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: 'var(--space-xl)' }}>
              <CheckCircle
                size={20}
                style={{ display: 'inline', marginRight: 8, color: 'var(--color-accent-primary)' }}
              />
              Confirm Your Booking
            </h2>

            <div className="booking-details-grid">
              <div className="booking-detail-item">
                <div className="booking-detail-label">Station</div>
                <div className="booking-detail-value">{selectedStation?.name}</div>
              </div>
              <div className="booking-detail-item">
                <div className="booking-detail-label">Date</div>
                <div className="booking-detail-value">{formatDate(selectedDate)}</div>
              </div>
              <div className="booking-detail-item">
                <div className="booking-detail-label">Start Time</div>
                <div className="booking-detail-value">{formatTime(selectedTime)}</div>
              </div>
              <div className="booking-detail-item">
                <div className="booking-detail-label">End Time</div>
                <div className="booking-detail-value">
                  {formatTime(addHours(selectedTime, selectedDuration))}
                </div>
              </div>
              <div className="booking-detail-item">
                <div className="booking-detail-label">Duration</div>
                <div className="booking-detail-value">
                  {selectedPackage ? `${selectedPackage.minutes} min` : formatSessionDuration(selectedDuration)}
                </div>
              </div>

              {/* Controllers — only shown for stations that support them */}
              {selectedStation?.hasControllers && (
                <div className="booking-detail-item">
                  <div className="booking-detail-label">🎮 Controllers</div>
                  <div className="booking-detail-value" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span>1 × Free (included)</span>
                    {extraControllers > 0 && (
                      <span style={{ color: 'var(--color-accent-primary)', fontSize: '0.85rem' }}>
                        + {extraControllers} extra = {formatCurrency(controllerCharge)}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Pricing breakdown */}
              <div className="booking-detail-item" style={{ background: usesHourPass ? 'rgba(0,230,118,0.04)' : 'rgba(255,255,255,0.02)', borderColor: usesHourPass ? 'rgba(0,230,118,0.2)' : 'rgba(255,255,255,0.06)' }}>
                <div className="booking-detail-label">Session Cost</div>
                <div className="booking-detail-value" style={{ fontSize: '0.95rem' }}>
                  {isVrBooking ? formatCurrency(sessionCost) : usesHourPass ? (
                    <span>
                      <s style={{ opacity: 0.4, marginRight: 8 }}>{formatCurrency(selectedStation!.hourlyRate)} × {selectedDuration}h = {formatCurrency(sessionCost)}</s>
                      <span style={{ color: 'var(--color-accent-success)', fontWeight: 700 }}>₹0 (Pass)</span>
                    </span>
                  ) : (
                    <>{formatCurrency(selectedStation!.hourlyRate)} × {selectedDuration}h = {formatCurrency(sessionCost)}</>
                  )}
                </div>
              </div>
              {selectedStation?.hasControllers && extraControllers > 0 && (
                <div className="booking-detail-item" style={{ background: 'rgba(108,99,255,0.04)', borderColor: 'rgba(108,99,255,0.12)' }}>
                  <div className="booking-detail-label">Controller Add-on</div>
                  <div className="booking-detail-value" style={{ fontSize: '0.95rem', color: 'var(--color-accent-primary)' }}>
                    {extraControllers} × {formatCurrency(controllerPrice)}/hr × {selectedDuration}h = +{formatCurrency(controllerCharge)}
                  </div>
                </div>
              )}

              {usesGuildMembership && activeMembership && (
                <div className="booking-detail-item" style={{ gridColumn: '1 / -1', background: 'rgba(74,222,128,0.05)', borderColor: 'rgba(74,222,128,0.22)' }}>
                  <div className="booking-detail-label">Guild Membership</div>
                  <div className="booking-detail-value" style={{ color: '#4ade80' }}>
                    {guildMembershipName(activeMembership.passType)} · {GUILD_MEMBERSHIP_DISCOUNT_PERCENTAGE}% OFF entire booking
                  </div>
                </div>
              )}

              {/* Total */}
              <div
                className="booking-detail-item"
                style={{
                  background: usesHourPass || usesGuildMembership ? 'rgba(0,230,118,0.08)' : 'rgba(108,99,255,0.08)',
                  borderColor: usesHourPass || usesGuildMembership ? 'rgba(0,230,118,0.25)' : 'rgba(108,99,255,0.25)',
                }}
              >
                <div className="booking-detail-label">Total Price</div>
                <div
                  className="booking-detail-value"
                  style={{ color: usesHourPass || usesGuildMembership ? 'var(--color-accent-success)' : 'var(--color-accent-primary)', fontSize: '1.2rem' }}
                >
                  {usesGuildMembership && <s style={{ marginRight: 8, color: 'var(--color-text-muted)', fontSize: '0.88rem', fontWeight: 400 }}>{formatCurrency(normalPrice)}</s>}
                  {formatCurrency(totalPrice)}
                  {(usesHourPass || usesGuildMembership) && (
                    <span style={{ fontSize: '0.75rem', fontWeight: 400, marginLeft: 8, color: 'var(--color-accent-success)' }}>
                      ({usesHourPass ? 'Pass' : guildMembershipName(activeMembership?.passType ?? '')} applied)
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Game request */}
            <div className="form-group" style={{ marginBottom: 'var(--space-lg)' }}>
              <label className="form-label" htmlFor="booking-notes">
                Game Request <span className="form-optional">(optional)</span>
              </label>
              <p className="form-helper">
                Tell us which game to prepare. We will do our best to have it
                ready, subject to availability and update time.
              </p>
              <textarea
                id="booking-notes"
                className="form-input"
                placeholder="e.g. EA Sports FC 26, Tekken 8, GTA V"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={CUSTOMER_GAME_REQUEST_MAX_LENGTH}
                rows={2}
                style={{ resize: 'vertical' }}
              />
            </div>

            {!session && (
              <div className="alert alert-error" style={{ marginBottom: 'var(--space-md)' }}>
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span>
                  You need to{' '}
                  <Link
                    href={loginHref}
                    onNavigate={(event) => {
                      if (!bookingCallback || !notes.trim()) return;
                      event.preventDefault();
                      router.push(loginHrefWithDraft());
                    }}
                    style={{ color: 'var(--color-accent-secondary)', fontWeight: 700 }}
                  >
                    sign in
                  </Link>{' '}
                  to complete your booking.
                </span>
              </div>
            )}

            {error && (
              <div className="alert alert-error" style={{ marginBottom: 'var(--space-md)' }}>
                <AlertCircle size={16} />
                {error}
              </div>
            )}

            <button
              id="confirm-booking-btn"
              className="btn btn-primary"
              style={{ width: '100%', padding: '16px', fontSize: '1rem' }}
              onClick={handleSubmit}
              disabled={submitting || !session}
            >
              {submitting ? (
                'Processing...'
              ) : (
                <>
                  <CheckCircle size={20} />
                  Confirm Booking
                </>
              )}
            </button>

            <p
              style={{
                textAlign: 'center',
                fontSize: '0.8rem',
                color: 'var(--color-text-muted)',
                marginTop: 'var(--space-md)',
              }}
            >
              Payment collected at the cafe. No online payment required.
            </p>
          </div>
        )}

        {/* Navigation buttons */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginTop: 'var(--space-xl)',
            gap: 'var(--space-md)',
          }}
        >
          {step > 1 ? (
            <button
              className="btn btn-ghost"
              onClick={() => {
                setStep(step - 1);
                setResumeTime('');
                setError('');
              }}
              id="book-prev-btn"
            >
              <ChevronLeft size={18} />
              Back
            </button>
          ) : (
            <div />
          )}

          {step < 4 && (
            <button
              className="btn btn-primary"
              onClick={() => setStep(step + 1)}
              disabled={!canProceed()}
              id="book-next-btn"
            >
              Continue
              <ChevronRight size={18} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
