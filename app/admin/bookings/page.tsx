'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  BookOpen, Search, CheckCircle, XCircle,
  AlertCircle, RefreshCw, Trash2, Globe, UserPlus, Phone, LogIn,
  Pencil, X, Gamepad2, Plus, Minus, Award, CupSoda, Trash,
  IndianRupee, Ticket, Clock,
} from 'lucide-react';
import {
  formatCurrency, formatDate, formatTime,
  getTimeSlotsForDate, getDurationOptions, isSlotAvailable,
} from '@/lib/utils';
import { decryptPhone } from '@/lib/crypto';
import {
  GuildMembershipRecord,
  getGuildMembershipEligibility,
  guildMembershipName,
  isGuildMembershipType,
  selectPreferredGuildMembership,
} from '@/lib/guild-membership';
import {
  getHourPassRemainingForBooking,
  HourPassRecord,
  isHourPassType,
  validateHourPassApplication,
} from '@/lib/hour-pass';
import {
  getAdminWalkinTimeSlots,
  validateAdminWalkinTime,
} from '@/lib/admin-walkin-time';
import { getActiveSpecialOpening, getIndiaClock, validatePublicBookingTime, type SpecialOpeningSettings } from '@/lib/public-booking-time';
import { formatSessionDuration, getPsvr2Packages, isPsvr2Station, stationSessionPrice, stationSlotStep, type StationBookingProfile } from '@/lib/station-booking';
import { ADMIN_GAME_REQUEST_MAX_LENGTH } from '@/lib/game-request';
import { MAX_FNB_QUANTITY } from '@/lib/fnb-rules';
import { useSession } from 'next-auth/react';
import { PendingRewardError, RewardRequestError, submitRewardRequest } from '@/lib/reward-request-client';
import { happyBookingProblem, readHappyConfig, type HappyConfig } from '@/lib/happy-ticket-rules';
import bookingStyles from '@/components/admin/BookingHappyTicket.module.css';
import AdminBookingModalShell from '@/components/admin/AdminBookingModalShell';
import BookingSoloPlayTimeModal from '@/components/admin/BookingSoloPlayTimeModal';

type Station = StationBookingProfile & { id: string; name: string; hourlyRate: number; minDuration: number; hasControllers: boolean };

type CustomerHappyTicket = { id: string; expiresAt: string; rules: HappyConfig };
type BookingHappyRedemption = { id: string; ticketId: string; status: string; discount: number; ticket: { expiresAt: string; rulesSnapshot: string } };

type Booking = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  duration: number;
  totalPrice: number;
  soloMinutesApplied?: number;
  soloDiscount?: number | null;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  happyDiscount: number;
  happyRedemptions?: BookingHappyRedemption[];
  updatedAt: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'CHECKED_IN';
  bookingType: 'ONLINE' | 'OFFLINE';
  customerName: string | null;
  customerPhone: string | null;
  paymentStatus: string;
  notes?: string | null;
  adminComment?: string | null;
  stationId: string;
  extraControllers: number;
  controllerCharge: number;
  discount: number;
  passHoursDeducted: number;
  appliedBenefitType: string | null;
  fnbSubtotal: number;
  user: { id: string; name: string; email: string } | null;
  userPass: HourPassRecord | null;
  station: { id: string; name: string };
  createdAt: string;
};

type BookingBenefitMode = 'STANDARD' | 'HOUR_PASS' | 'GUILD' | 'HAPPY_TICKET';

const PASS_COLOR: Record<string, string> = {
  BRONZE: '#cd7f32',
  SILVER: '#c0c0c0',
  GOLD: '#ffd700',
  BLACK: '#d8dee9',
  APEX: '#67e8f9',
};

const STATUS_CONFIG = {
  PENDING:    { cls: 'badge-pending',   label: 'Pending' },
  CONFIRMED:  { cls: 'badge-confirmed', label: 'Confirmed' },
  CANCELLED:  { cls: 'badge-cancelled', label: 'Cancelled' },
  COMPLETED:  { cls: 'badge-completed', label: 'Completed' },
  CHECKED_IN: { cls: 'badge-checkedin', label: 'Checked In' },
};

const STATUS_TRANSITIONS: Record<string, string[]> = {
  PENDING:    ['CONFIRMED', 'CANCELLED'],
  CONFIRMED:  ['CHECKED_IN', 'CANCELLED'],
  CHECKED_IN: [],
  CANCELLED:  [],
  COMPLETED:  [],
};

// ── Edit Modal ────────────────────────────────────────────────────────────────
function EditModal({
  booking,
  stations,
  onClose,
  onSaved,
  refreshStations,
}: {
  booking: Booking;
  stations: Station[];
  onClose: () => void;
  onSaved: (updated: Booking) => void;
  refreshStations: () => Promise<void>;
}) {
  const { data: adminSession } = useSession();
  const activeHappy = booking.happyRedemptions?.find(r => r.status === 'APPLIED');
  const [happyTickets, setHappyTickets] = useState<CustomerHappyTicket[]>([]);
  const [ticketsLoaded, setTicketsLoaded] = useState(!booking.user?.id);
  const [ticketError, setTicketError] = useState('');
  const [happyTicketId, setHappyTicketId] = useState(activeHappy?.ticketId ?? '');
  const [pendingEdit, setPendingEdit] = useState<Record<string, unknown> | null>(null);
  const saveFlight = useRef(false);
  const recoveryOwner = `${adminSession?.user?.id}:${booking.id}`;
  useEffect(() => {
    if (!adminSession?.user?.id) return;
    try { const saved = localStorage.getItem(`emiguild:reward:${recoveryOwner}:ADMIN_BOOKING_EDIT`); if (saved) setPendingEdit(JSON.parse(saved).payload); }
    catch { setError('Saved edit could not be read. Check the booking before retrying.'); }
  }, [adminSession?.user?.id, recoveryOwner]);
  const loadHappyTickets = useCallback(async () => {
    if (!booking.user?.id) return;
    setTicketsLoaded(false); setTicketError('');
    try { const response = await fetch(`/api/admin/happy-tickets/customer?userId=${encodeURIComponent(booking.user.id)}`, { cache: 'no-store' }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Could not load tickets.'); setHappyTickets(data.tickets); }
    catch (e) { setTicketError(e instanceof Error ? e.message : 'Could not load tickets.'); }
    finally { setTicketsLoaded(true); }
  }, [booking.user?.id]);
  useEffect(() => { void loadHappyTickets(); }, [loadHappyTickets]);
  const [date, setDate]                   = useState(booking.date);
  const [stationId, setStationId]         = useState(booking.stationId ?? booking.station.id);
  const [startTime, setStartTime]         = useState(booking.startTime);
  const [duration, setDuration]           = useState(booking.duration);
  const [extraControllers, setExtra]      = useState(booking.extraControllers);
  const [discount, setDiscount]           = useState(booking.discount ?? 0);
  const [benefitMode, setBenefitMode] = useState<BookingBenefitMode>(
    activeHappy ? 'HAPPY_TICKET' : booking.passHoursDeducted > 0 && booking.userPass
      ? 'HOUR_PASS'
      : isGuildMembershipType(booking.appliedBenefitType)
        ? 'GUILD'
        : 'STANDARD'
  );
  const [selectedHourPassId, setSelectedHourPassId] = useState(
    booking.passHoursDeducted > 0 ? booking.userPass?.id ?? '' : ''
  );
  const [appliedBenefitType, setAppliedBenefitType] = useState<string | null>(
    isGuildMembershipType(booking.appliedBenefitType) ? booking.appliedBenefitType : null
  );
  const [notes, setNotes]                 = useState(booking.notes ?? '');
  const [customerName, setCustomerName]   = useState(booking.customerName ?? '');
  const [customerPhone, setCustomerPhone] = useState(booking.customerPhone ?? '');
  const [controllerUnitPrice, setCtrlPrice] = useState(0);
  const [openingSettings, setOpeningSettings] = useState<SpecialOpeningSettings>({});
  const [bookedSlots, setBookedSlots]       = useState<{ startTime: string; endTime: string; status: string }[]>([]);
  const [loading, setLoading]               = useState(false);
  const [error, setError]                   = useState('');
  const [activeMembership, setActiveMembership] = useState<GuildMembershipRecord | null>(null);
  const [customerPasses, setCustomerPasses] = useState<HourPassRecord[]>(
    booking.passHoursDeducted > 0 && booking.userPass ? [booking.userPass] : []
  );
  const [membershipLoaded, setMembershipLoaded] = useState(!booking.user?.id);

  const isOffline = booking.bookingType === 'OFFLINE';

  // Fetch controller unit price from settings
  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((d) => {
        setCtrlPrice(parseFloat(d.controller_price ?? '0'));
        setOpeningSettings(d);
      });
  }, []);

  useEffect(() => {
    if (!booking.user?.id) return;
    let active = true;
    setMembershipLoaded(false);
    fetch(`/api/admin/passes?userId=${booking.user.id}`)
      .then((response) => (response.ok ? response.json() : { passes: [] }))
      .then((data) => {
        if (!active) return;
        const passes = Array.isArray(data.passes) ? data.passes : [];
        const hourPasses = passes.filter(
          (pass: HourPassRecord) => isHourPassType(pass.passType)
        ) as HourPassRecord[];
        const currentPass = booking.passHoursDeducted > 0 ? booking.userPass : null;
        setCustomerPasses(
          currentPass && !hourPasses.some((pass) => pass.id === currentPass.id)
            ? [currentPass, ...hourPasses]
            : hourPasses
        );
        setActiveMembership(selectPreferredGuildMembership(passes));
      })
      .catch(() => {
        if (!active) return;
        setActiveMembership(null);
        setCustomerPasses(
          booking.passHoursDeducted > 0 && booking.userPass
            ? [booking.userPass]
            : []
        );
      })
      .finally(() => {
        if (active) setMembershipLoaded(true);
      });
    return () => { active = false; };
  }, [booking.passHoursDeducted, booking.user?.id, booking.userPass]);

  // Fetch booked slots whenever station or date changes
  useEffect(() => {
    if (!stationId || !date) return;
    const params = new URLSearchParams({ stationId, date, excludeBookingId: booking.id });
    fetch(`/api/slots?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => setBookedSlots(data.bookings ?? []))
      .catch(() => setBookedSlots([]));
  }, [stationId, date, booking.id]);

  const selectedStation  = stations.find((s) => s.id === stationId);
  const psvr2 = isPsvr2Station(selectedStation);
  const slotStep = stationSlotStep(selectedStation);
  const currentPackagePrice = selectedStation ? stationSessionPrice(selectedStation, duration) : null;
  const samePsvr2Package = psvr2 && stationId === booking.stationId && duration === booking.duration;
  const sessionCost = samePsvr2Package ? booking.totalPrice : currentPackagePrice ?? 0;
  const durationOptions = psvr2
    ? getPsvr2Packages(selectedStation).map(pkg => ({
      value: pkg.minutes / 60,
      label: `${pkg.minutes} min · ${formatCurrency(pkg.price)}`,
    }))
    : getDurationOptions(selectedStation?.minDuration ?? 1);
  const controllerCharge = extraControllers * controllerUnitPrice * duration;
  const priceBeforeDiscount = sessionCost + controllerCharge;
  const selectedHourPass = customerPasses.find(
    (pass) => pass.id === selectedHourPassId
  ) ?? null;
  const hourPassValidation = validateHourPassApplication({
    pass: selectedHourPass,
    userId: booking.user?.id ?? null,
    bookingDate: date,
    duration,
    hasControllers: selectedStation?.hasControllers ?? false,
    currentPassId: booking.passHoursDeducted > 0 ? booking.userPass?.id ?? null : null,
    currentPassHours: booking.passHoursDeducted,
  });
  const usesHourPass = benefitMode === 'HOUR_PASS';
  const usesHappy = benefitMode === 'HAPPY_TICKET';
  const selectedHappy = happyTickets.find(t => t.id === happyTicketId) ?? (activeHappy?.ticketId === happyTicketId ? { id: activeHappy.ticketId, expiresAt: activeHappy.ticket.expiresAt, rules: readHappyConfig(activeHappy.ticket.rulesSnapshot) } : null);
  const happyProblem = selectedHappy ? happyBookingProblem({ config: selectedHappy.rules, stationId, hasControllers: selectedStation?.hasControllers ?? false, date, startTime, duration, expiresAt: new Date(selectedHappy.expiresAt), now: new Date() }) : 'Select a customer ticket.';
  const canChangeHappy = booking.paymentStatus !== 'PAID' && ['PENDING', 'CONFIRMED'].includes(booking.status) && new Date(`${booking.date}T${booking.startTime}:00+05:30`) > new Date();
  const happyDeduction = usesHappy ? selectedStation?.hourlyRate ?? 0 : 0;
  const totalPrice = usesHourPass ? Math.round(controllerCharge) : Math.round(usesHappy ? Math.max(0, priceBeforeDiscount - happyDeduction) : priceBeforeDiscount * (1 - discount / 100));
  const membershipEligibility = getGuildMembershipEligibility({
    membership: activeMembership,
    bookingDate: date,
    hasControllers: selectedStation?.hasControllers ?? false,
    extraControllers,
  });

  useEffect(() => {
    if (selectedStation && !selectedStation.hasControllers && extraControllers > 0) {
      setExtra(0);
    }
  }, [extraControllers, selectedStation]);

  useEffect(() => {
    if (
      membershipLoaded
      && benefitMode === 'GUILD'
      && appliedBenefitType
      && !membershipEligibility.eligible
    ) {
      setBenefitMode('STANDARD');
      setAppliedBenefitType(null);
      setDiscount(0);
    }
  }, [
    appliedBenefitType,
    benefitMode,
    membershipEligibility.eligible,
    membershipLoaded,
  ]);

  // Offline edits use the admin schedule; online edits retain the public schedule.
  const specialOpening = getActiveSpecialOpening(openingSettings, getIndiaClock().date);
  const editTimeSlots = isOffline
    ? getAdminWalkinTimeSlots(slotStep)
    : getTimeSlotsForDate(date, slotStep, specialOpening);
  const availableSlots = editTimeSlots.filter((t) => {
    const time = isOffline
      ? validateAdminWalkinTime(t, duration, slotStep)
      : validatePublicBookingTime(date, t, duration, specialOpening, slotStep);
    return time.valid && isSlotAvailable(t, duration, bookedSlots);
  });

  // If currently selected startTime is no longer valid after date change, reset
  const startTimeValid = availableSlots.includes(startTime);

  const handleSave = async () => {
    if (saveFlight.current || !adminSession?.user?.id) return;
    setError('');
    if (!pendingEdit && (!startTimeValid || (usesHourPass && !hourPassValidation.valid) || (usesHappy && happyProblem))) {
      setError(!startTimeValid ? 'Please choose an available start time.' : usesHappy ? happyProblem ?? '' : hourPassValidation.valid ? '' : hourPassValidation.reason); return;
    }
    saveFlight.current = true; setLoading(true);
    const payload = pendingEdit ?? {
      date, stationId, startTime, duration, extraControllers,
      ...(psvr2 && !samePsvr2Package && currentPackagePrice !== null && { expectedPackagePrice: currentPackagePrice }),
      discount: usesHourPass || usesHappy ? 0 : discount, benefitMode,
      hourPassId: usesHourPass ? selectedHourPassId : null,
      happyTicketId: usesHappy ? happyTicketId : null,
      appliedBenefitType: benefitMode === 'GUILD' ? appliedBenefitType : null,
      notes, customerName, customerPhone, expectedUpdatedAt: booking.updatedAt,
    };
    try {
      const data = await submitRewardRequest(recoveryOwner, 'ADMIN_BOOKING_EDIT', `/api/bookings/${booking.id}`, payload, 'PUT');
      setPendingEdit(null);
      // A recovered receipt can precede another admin's more recent change.
      const latest = await fetch(`/api/bookings/${booking.id}`, { cache: 'no-store' });
      const current = latest.ok ? await latest.json() : data;
      onSaved({ ...current.booking, customerPhone: decryptPhone(current.booking.customerPhone) });
    } catch (e) {
      if (e instanceof PendingRewardError) setPendingEdit(payload);
      else setPendingEdit(null);
      setError(e instanceof Error ? e.message : 'Unable to save booking.');
      if (e instanceof RewardRequestError && e.code === 'PRICE_CHANGED' && psvr2) {
        await refreshStations().catch(() => setError('Could not load the new PSVR2 price. Try again.'));
      }
    } finally { saveFlight.current = false; setLoading(false); }
  };

  return (
    <AdminBookingModalShell onClose={onClose} labelledBy="edit-booking-title">

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-xl)' }}>
          <div>
            <h2 id="edit-booking-title" style={{ fontSize: '1rem', fontWeight: 700 }}>Edit Booking</h2>
            <p style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
              #{booking.id.slice(-8).toUpperCase()} · {booking.user?.name ?? booking.customerName ?? 'Walk-in'}
            </p>
          </div>
          <button aria-label="Close edit booking" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)' }}>
            <X size={18} />
          </button>
        </div>

        {error && <div className="alert alert-error" style={{ marginBottom: 'var(--space-lg)' }}><AlertCircle size={15} /> {error}</div>}

        <fieldset disabled={loading || !!pendingEdit} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>

          {/* Date */}
          <div className="form-group">
            <label className="form-label">Date</label>
            <input
              type="date"
              className="form-input"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          {/* Station */}
          <div className="form-group">
            <label className="form-label">Station</label>
            <select className="form-input" value={stationId} onChange={(e) => {
              const nextStation = stations.find(station => station.id === e.target.value);
              const nextPsvr2 = isPsvr2Station(nextStation);
              setStationId(e.target.value);
              if (psvr2 !== nextPsvr2 || nextPsvr2) setDuration(nextStation?.minDuration ?? 1);
              if (nextPsvr2) {
                setBenefitMode('STANDARD');
                setAppliedBenefitType(null);
                setExtra(0);
                setDiscount(0);
              }
            }}>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name} — {isPsvr2Station(s) ? 'Package pricing' : `${formatCurrency(s.hourlyRate)}/hr`}</option>
              ))}
            </select>
          </div>

          {/* Start time + Duration */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-md)' }}>
            <div className="form-group">
              <label className="form-label">Start Time</label>
              <select
                className="form-input"
                value={startTimeValid ? startTime : ''}
                onChange={(e) => setStartTime(e.target.value)}
              >
                {availableSlots.length === 0 ? (
                  <option value="">No slots available</option>
                ) : (
                  <>
                    {!startTimeValid && <option value="">Select a time</option>}
                    {availableSlots.map((t) => (
                      <option key={t} value={t}>{formatTime(t)}</option>
                    ))}
                  </>
                )}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Duration</label>
              <select className="form-input" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                {durationOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Extra Controllers */}
          {!psvr2 && <div className="form-group">
            <label className="form-label">
              <Gamepad2 size={13} style={{ display: 'inline', marginRight: 4 }} />
              Extra Controllers
              {controllerUnitPrice > 0 && (
                <span style={{ fontWeight: 400, color: 'var(--color-text-muted)', marginLeft: 6 }}>
                  (₹{controllerUnitPrice}/hr each)
                </span>
              )}
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setExtra(Math.max(0, extraControllers - 1))}
                disabled={extraControllers === 0}
                style={{ width: 36, height: 36, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <Minus size={14} />
              </button>
              <div style={{
                minWidth: 40, textAlign: 'center', fontWeight: 700, fontSize: '1.2rem',
                color: extraControllers > 0 ? 'var(--color-accent-primary)' : 'var(--color-text-muted)',
              }}>
                {extraControllers}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setExtra(Math.min(3, extraControllers + 1))}
                disabled={extraControllers === 3}
                style={{ width: 36, height: 36, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <Plus size={14} />
              </button>
              <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                {extraControllers === 0 ? 'No extra controllers' : `${extraControllers} extra controller${extraControllers > 1 ? 's' : ''}`}
              </span>
            </div>
          </div>}

          {!psvr2 && booking.user && <section className={bookingStyles.panel} aria-label="Customer Happy Ticket">
            <div className={bookingStyles.heading}><Ticket size={17} aria-hidden="true" /><strong>Happy Ticket</strong>{usesHappy && <span>1 hour free</span>}</div>
            {!ticketsLoaded ? <p role="status"><span className="spinner" aria-hidden="true" /> Loading tickets...</p> : ticketError ? <p role="alert">{ticketError} <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadHappyTickets()}>Retry</button></p> : <>
              <div className={bookingStyles.controls}>
                <select className="form-input" aria-label="Select customer Happy Ticket" value={happyTicketId} disabled={!canChangeHappy || !!pendingEdit} onChange={e => setHappyTicketId(e.target.value)}>
                  <option value="">Select ticket</option>
                  {activeHappy && !happyTickets.some(t => t.id === activeHappy.ticketId) && <option value={activeHappy.ticketId}>Applied ticket — expires {new Date(activeHappy.ticket.expiresAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</option>}
                  {happyTickets.map(t => <option key={t.id} value={t.id}>1 free hour — expires {new Date(Date.parse(t.expiresAt) - 1).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</option>)}
                </select>
                <button type="button" className={`btn btn-sm ${usesHappy ? 'btn-ghost' : 'btn-primary'}`} disabled={!canChangeHappy || !!pendingEdit || (!usesHappy && !!happyProblem)} onClick={() => { setBenefitMode(usesHappy ? 'STANDARD' : 'HAPPY_TICKET'); setDiscount(0); setAppliedBenefitType(null); setError(''); }}>{usesHappy ? 'Remove Ticket' : 'Apply Ticket'}</button>
              </div>
              <p>{!canChangeHappy ? 'Ticket changes require an unpaid booking before it starts.' : usesHappy ? happyProblem ?? '1 base hour covered. Extra time and controllers payable.' : selectedHappy ? happyProblem ?? 'Ready to apply.' : 'Choose an available customer ticket.'}</p>
              {activeHappy && !usesHappy && <p className={bookingStyles.notice}>Ticket will be returned with its original expiry. Normal pricing restored.</p>}
            </>}
          </section>}

          {!psvr2 && booking.user && (
            <section
              aria-label="Customer Hour Pass"
              style={{
                padding: '12px 14px',
                borderLeft: `3px solid ${selectedHourPass ? PASS_COLOR[selectedHourPass.passType] ?? '#4ade80' : 'var(--color-border)'}`,
                background: usesHourPass
                  ? 'rgba(74,222,128,0.05)'
                  : 'rgba(255,255,255,0.025)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 9 }}>
                <Award size={15} style={{ color: selectedHourPass ? PASS_COLOR[selectedHourPass.passType] : '#4ade80' }} />
                <strong style={{ fontSize: '0.85rem' }}>Customer Hour Pass</strong>
                {usesHourPass && (
                  <span style={{ marginLeft: 'auto', color: '#4ade80', fontSize: '0.72rem', fontWeight: 700 }}>
                    SELECTED
                  </span>
                )}
              </div>

              {!membershipLoaded ? (
                <div style={{ color: 'var(--color-text-muted)', fontSize: '0.76rem' }}>
                  Loading customer passes...
                </div>
              ) : customerPasses.length === 0 ? (
                <div style={{ color: 'var(--color-text-muted)', fontSize: '0.76rem' }}>
                  This customer has no active hour pass.
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
                    <select
                      className="form-input"
                      aria-label="Select customer pass"
                      value={selectedHourPassId}
                      onChange={(event) => {
                        setSelectedHourPassId(event.target.value);
                        setError('');
                      }}
                      style={{ minWidth: 0, flex: 1 }}
                    >
                      <option value="">Select a pass</option>
                      {customerPasses.map((pass) => {
                        const remaining = getHourPassRemainingForBooking({
                          pass,
                          currentPassId: booking.passHoursDeducted > 0
                            ? booking.userPass?.id ?? null
                            : null,
                          currentPassHours: booking.passHoursDeducted,
                        });
                        return (
                          <option key={pass.id} value={pass.id}>
                            {pass.passType} Pass - {remaining}h available
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      className={`btn btn-sm ${usesHourPass ? 'btn-ghost' : 'btn-success'}`}
                      disabled={!usesHourPass && (!selectedHourPass || !hourPassValidation.valid)}
                      onClick={() => {
                        if (usesHourPass) {
                          setBenefitMode('STANDARD');
                          setDiscount(0);
                          return;
                        }
                        setBenefitMode('HOUR_PASS');
                        setDiscount(0);
                        setAppliedBenefitType(null);
                      }}
                      style={{ flexShrink: 0 }}
                    >
                      {usesHourPass ? 'Remove Pass' : 'Apply Pass'}
                    </button>
                  </div>
                  <div
                    style={{
                      marginTop: 7,
                      fontSize: '0.75rem',
                      color: hourPassValidation.valid ? '#4ade80' : '#f59e0b',
                    }}
                  >
                    {hourPassValidation.valid
                      ? `Covers ${duration}h session cost. Extra controller charges remain payable.`
                      : selectedHourPass
                        ? hourPassValidation.reason
                        : 'Select a compatible pass to apply it to this booking.'}
                  </div>
                </>
              )}
            </section>
          )}

          {!psvr2 && booking.user && activeMembership && (
            <section
              aria-label="Customer Guild Membership"
              style={{
                padding: '12px 14px',
                borderLeft: `3px solid ${activeMembership.passType === 'GUILD_MASTER' ? '#f4cf58' : '#60a5fa'}`,
                background: membershipEligibility.eligible
                  ? 'rgba(74,222,128,0.05)'
                  : 'rgba(245,158,11,0.05)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ color: activeMembership.passType === 'GUILD_MASTER' ? '#f4cf58' : '#93c5fd' }}>
                    {guildMembershipName(activeMembership.passType)}
                  </strong>
                  <div style={{ marginTop: 3, fontSize: '0.74rem', color: 'var(--color-text-muted)' }}>
                    Expires {new Date(activeMembership.expiresAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-success btn-sm"
                  disabled={!membershipEligibility.eligible}
                  onClick={() => {
                    setDiscount(50);
                    setBenefitMode('GUILD');
                    setAppliedBenefitType(activeMembership.passType);
                  }}
                >
                  Apply Guild Discount
                </button>
              </div>
              <div style={{ marginTop: 7, fontSize: '0.76rem', color: membershipEligibility.eligible ? '#4ade80' : '#f59e0b' }}>
                {membershipEligibility.reason}
              </div>
            </section>
          )}

          <div style={{ padding: 'var(--space-md)', background: 'rgba(108,99,255,0.06)', borderRadius: 'var(--radius-md)', border: '1px solid rgba(108,99,255,0.15)', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
              <span style={{ color: 'var(--color-text-secondary)' }}>{psvr2
                ? `PSVR2 package (${formatSessionDuration(duration)})`
                : `Session (${duration}h × ${formatCurrency(selectedStation?.hourlyRate ?? 0)})`}</span>
              <span>
                {usesHourPass ? (
                  <>
                    <s style={{ opacity: 0.5, marginRight: 6 }}>₹{sessionCost}</s>
                    <strong style={{ color: '#4ade80' }}>₹0</strong>
                  </>
                ) : `₹${sessionCost}`}
              </span>
            </div>
            {usesHappy && <div className={bookingStyles.deduction}><span>Happy Ticket · 1 hour free</span><strong>−₹{happyDeduction}</strong></div>}
            {extraControllers > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--color-text-secondary)' }}>
                  Controllers ({extraControllers} × ₹{controllerUnitPrice} × {duration}h)
                </span>
                <span>₹{controllerCharge}</span>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, borderTop: '1px solid rgba(108,99,255,0.15)', paddingTop: 6, color: 'var(--color-accent-primary)' }}>
              <span>
                {usesHourPass
                  ? `${selectedHourPass?.passType ?? 'Customer'} Pass Final`
                  : appliedBenefitType
                    ? `${guildMembershipName(appliedBenefitType)} Final`
                    : 'Total'}
              </span>
              <span>
                {!usesHourPass && discount > 0 && (
                  <s style={{ fontSize: '0.8rem', fontWeight: 400, opacity: 0.5, marginRight: 6 }}>₹{priceBeforeDiscount}</s>
                )}
                ₹{totalPrice}
              </span>
            </div>
          </div>

          {pendingEdit && <p role="status" className={bookingStyles.notice}>An edit is awaiting confirmation. Check its result before making another change.</p>}
          {/* Discount */}
          {!psvr2 && <div className="form-group">
            <label className="form-label">Discount <span style={{ color: 'var(--color-text-muted)', textTransform: 'none', letterSpacing: 0 }}>(optional, 10–100%)</span></label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={discount}
                disabled={usesHourPass || usesHappy || !!pendingEdit}
                onChange={(e) => {
                  setDiscount(Number(e.target.value));
                  setBenefitMode('STANDARD');
                  setAppliedBenefitType(null);
                }}
                style={{ flex: 1, accentColor: 'var(--color-accent-secondary)' }}
              />
              <span style={{ minWidth: 44, textAlign: 'right', fontWeight: 700, color: discount > 0 ? 'var(--color-accent-secondary)' : 'var(--color-text-muted)', fontFamily: 'Orbitron, sans-serif', fontSize: '0.9rem' }}>
                {discount}%
              </span>
            </div>
          </div>}

          {/* Walk-in customer fields */}
          {isOffline && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-md)' }}>
              <div className="form-group">
                <label className="form-label">Customer Name</label>
                <input type="text" className="form-input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Phone</label>
                <input type="tel" className="form-input" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
              </div>
            </div>
          )}

          {/* Game request / notes */}
          <div className="form-group">
            <label className="form-label">Game Request / Notes</label>
            <textarea
              className="form-input"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={ADMIN_GAME_REQUEST_MAX_LENGTH}
              placeholder="Game to prepare or an operational note..."
              style={{ resize: 'vertical' }}
            />
          </div>
        </fieldset>

        <div style={{ display: 'flex', gap: 'var(--space-sm)', marginTop: 'var(--space-xl)' }}>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            style={{ flex: 2 }}
            onClick={handleSave}
            disabled={loading || (!pendingEdit && (!startTimeValid || (psvr2 && currentPackagePrice === null) || (usesHourPass && !hourPassValidation.valid) || (usesHappy && !!happyProblem)))}
          >
            <CheckCircle size={15} />
            {loading ? <><span className="spinner" aria-hidden="true" /> Saving...</> : pendingEdit ? 'Check result / Retry' : 'Save Changes'}
          </button>
        </div>
    </AdminBookingModalShell>
  );
}

type FnbProduct = {
  id: string;
  name: string;
  sellingPrice: number;
  isActive: boolean;
};

type BookingFnbItem = {
  id: string;
  productName: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
  status: 'ACTIVE' | 'VOID';
  voidReason: string | null;
  createdAt: string;
};

function getActiveFnbSubtotal(items: BookingFnbItem[]) {
  return items
    .filter((item) => item.status === 'ACTIVE')
    .reduce((total, item) => total + item.subtotal, 0);
}

function BookingFnbModal({
  booking,
  onClose,
  onSubtotalChange,
}: {
  booking: Booking;
  onClose: () => void;
  onSubtotalChange: (bookingId: string, subtotal: number) => void;
}) {
  const [items, setItems] = useState<BookingFnbItem[]>([]);
  const [products, setProducts] = useState<FnbProduct[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState('');
  const [removeCandidate, setRemoveCandidate] = useState<BookingFnbItem | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [itemsResponse, productsResponse] = await Promise.all([
        fetch(`/api/admin/bookings/${booking.id}/fnb-items`),
        booking.status === 'CANCELLED'
          ? Promise.resolve(null)
          : fetch('/api/admin/fnb/products'),
      ]);
      const [itemsData, productsData] = await Promise.all([
        itemsResponse.json(),
        productsResponse?.json() ?? Promise.resolve({ products: [] }),
      ]);
      if (!itemsResponse.ok) throw new Error(itemsData.error ?? 'Could not load booking F&B items.');
      if (productsResponse && !productsResponse.ok) throw new Error(productsData.error ?? 'Could not load F&B items.');
      const nextItems: BookingFnbItem[] = itemsData.items ?? [];
      setItems(nextItems);
      setProducts(productsData.products ?? []);
      onSubtotalChange(
        booking.id,
        typeof itemsData.activeSubtotal === 'number'
          ? itemsData.activeSubtotal
          : getActiveFnbSubtotal(nextItems),
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load F&B details.');
    } finally {
      setLoading(false);
    }
  }, [booking.id, booking.status, onSubtotalChange]);

  useEffect(() => { void load(); }, [load]);

  const addItem = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setAdding(true);
    try {
      const response = await fetch(`/api/admin/bookings/${booking.id}/fnb-items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: selectedProductId, quantity: Number(quantity) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Could not add F&B item.');
      setItems((current) => [data.item, ...current]);
      onSubtotalChange(booking.id, activeSubtotal + data.item.subtotal);
      setSelectedProductId('');
      setQuantity('1');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not add F&B item.');
    } finally {
      setAdding(false);
    }
  };

  const removeItem = async () => {
    if (!removeCandidate) return;
    setRemovingId(removeCandidate.id);
    setError('');
    try {
      const response = await fetch(`/api/admin/fnb/booking-items/${removeCandidate.id}`, {
        method: 'DELETE',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Could not remove F&B item.');
      setItems((current) => current.map((item) => (
        item.id === data.item.id ? data.item : item
      )));
      onSubtotalChange(
        booking.id,
        Math.max(0, activeSubtotal - removeCandidate.subtotal),
      );
      setRemoveCandidate(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not remove F&B item.');
    } finally {
      setRemovingId('');
    }
  };

  const activeSubtotal = getActiveFnbSubtotal(items);
  const isCancelled = booking.status === 'CANCELLED';
  const filteredProducts = useMemo(() => {
    const query = productSearch.trim().toLowerCase();
    return products
      .filter((product) =>
        !query || product.name.toLowerCase().includes(query),
      )
      .sort((left, right) =>
        left.sellingPrice - right.sellingPrice || left.name.localeCompare(right.name),
      );
  }, [productSearch, products]);
  const selectedProduct = products.find((product) => product.id === selectedProductId) ?? null;
  const quantityNumber = Number(quantity);
  const quantityValid = Boolean(
    selectedProduct &&
      Number.isInteger(quantityNumber) &&
      quantityNumber >= 1 &&
      quantityNumber <= MAX_FNB_QUANTITY,
  );

  const changeQuantity = (change: number) => {
    const current = Number.isInteger(quantityNumber) ? quantityNumber : 1;
    setQuantity(String(Math.min(MAX_FNB_QUANTITY, Math.max(1, current + change))));
  };

  if (removeCandidate) {
    return (
      <AdminBookingModalShell
        onClose={onClose}
        labelledBy="remove-fnb-item-title"
        lightweight
      >
        <div className="admin-modal-header">
          <div>
            <h2 id="remove-fnb-item-title"><Trash size={19} style={{ display: 'inline', marginRight: 7, color: 'var(--color-accent-danger)' }} />Remove F&amp;B item</h2>
            <p>Remove this mistaken add-on from the booking.</p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoveCandidate(null)} aria-label="Close remove confirmation"><X size={18} /></button>
        </div>
        {error && <div className="fnb-error" role="alert">{error}</div>}
        <div className="booking-fnb-void-summary">
          <strong>{removeCandidate.quantity} × {removeCandidate.productName}</strong>
          <span>{formatCurrency(removeCandidate.subtotal)} will be removed from this booking&apos;s F&amp;B subtotal.</span>
        </div>
        <div className="fnb-modal-actions"><button type="button" className="btn btn-ghost" onClick={() => setRemoveCandidate(null)}>Keep Item</button><button type="button" className="btn btn-danger fnb-danger-action" disabled={removingId === removeCandidate.id} onClick={() => void removeItem()}><Trash size={15} /> {removingId === removeCandidate.id ? 'Removing...' : 'Remove Item'}</button></div>
      </AdminBookingModalShell>
    );
  }

  return (
    <AdminBookingModalShell
      onClose={onClose}
      labelledBy="booking-fnb-title"
      size="wide"
      lightweight
    >
      <div className="admin-modal-header">
        <div>
          <h2 id="booking-fnb-title"><CupSoda size={19} style={{ display: 'inline', marginRight: 7 }} />F&amp;B Add-ons</h2>
          <p>{booking.customerName ?? booking.user?.name ?? 'Customer'} · #{booking.id.slice(-8).toUpperCase()} · Separate from gaming charge</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close F&B details"><X size={18} /></button>
      </div>
      {error && <div className="fnb-error" role="alert">{error}</div>}
      {!isCancelled && (
        <form className="booking-fnb-add" onSubmit={addItem}>
          <div className="booking-fnb-search">
            <Search size={16} aria-hidden="true" />
            <input
              className="form-input"
              type="search"
              aria-label="Search F&B items"
              placeholder="Search items"
              value={productSearch}
              onChange={(event) => {
                setProductSearch(event.target.value);
                setSelectedProductId('');
                setQuantity('1');
              }}
            />
          </div>
          <div className="booking-fnb-product-grid" role="radiogroup" aria-label="Available F&B items">
            {filteredProducts.length === 0 ? (
              <p className="booking-fnb-product-empty">
                {products.length === 0 ? 'No F&B items are available.' : 'No items match this search.'}
              </p>
            ) : filteredProducts.map((product) => {
              const selected = selectedProductId === product.id;
              return (
                <button
                  key={product.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`booking-fnb-product-option${selected ? ' is-selected' : ''}`}
                  onClick={() => {
                    setSelectedProductId(product.id);
                    setQuantity('1');
                  }}
                >
                  <span className="booking-fnb-product-name">{product.name}</span>
                  <strong>{formatCurrency(product.sellingPrice)}</strong>
                </button>
              );
            })}
          </div>
          {selectedProduct && quantityValid && (
            <div className="booking-fnb-selection-summary" aria-live="polite">
              <span>{quantityNumber} × {selectedProduct.name}</span>
              <strong>&middot; {formatCurrency(selectedProduct.sellingPrice * quantityNumber)}</strong>
            </div>
          )}
          <div className="booking-fnb-add-controls">
            <div className="booking-fnb-quantity">
              <span>Quantity</span>
              <div className="booking-fnb-stepper">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  onClick={() => changeQuantity(-1)}
                  disabled={!selectedProduct || quantityNumber <= 1}
                >
                  <Minus size={16} />
                </button>
                <input
                  className="form-input"
                  aria-label="Quantity"
                  type="number"
                  min="1"
                  max={MAX_FNB_QUANTITY}
                  step="1"
                  required
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
                <button
                  type="button"
                  aria-label="Increase quantity"
                  onClick={() => changeQuantity(1)}
                  disabled={!selectedProduct || quantityNumber >= MAX_FNB_QUANTITY}
                >
                  <Plus size={16} />
                </button>
              </div>
            </div>
            <button
              className="btn btn-primary fnb-primary-action"
              disabled={adding || !quantityValid}
            >
              {adding ? 'Adding...' : <><Plus size={15} /> Add Item</>}
            </button>
          </div>
        </form>
      )}
      {isCancelled && <p className="booking-fnb-note">This booking is cancelled, so no additional F&amp;B items can be added.</p>}
      {loading ? <div className="loading-state"><div className="spinner" />Loading add-ons...</div> : (
        <div className="booking-fnb-items">
          {items.length === 0 ? (
            <div className="fnb-empty">No F&amp;B items have been recorded for this booking.</div>
          ) : (
            <div className="booking-fnb-item-list">
              {items.map((item) => (
                <article className={`booking-fnb-item${item.status === 'VOID' ? ' is-void' : ''}`} key={item.id}>
                  <div className="booking-fnb-item-main">
                    <strong>{item.productName}</strong>
                    <span>{new Date(item.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}</span>
                  </div>
                  <dl className="booking-fnb-item-values">
                    <div><dt>Unit price</dt><dd>{formatCurrency(item.unitPrice)}</dd></div>
                    <div><dt>Quantity</dt><dd>{item.quantity}</dd></div>
                    <div><dt>Subtotal</dt><dd>{formatCurrency(item.subtotal)}</dd></div>
                  </dl>
                  <div className="booking-fnb-item-status">
                    <span className={`badge ${item.status === 'ACTIVE' ? 'badge-confirmed' : 'badge-cancelled'}`}>{item.status === 'ACTIVE' ? 'Recorded' : 'Removed'}</span>
                    {item.voidReason && <span className="fnb-table-meta">{item.voidReason}</span>}
                  </div>
                  {item.status === 'ACTIVE' && (
                    <button className="btn btn-ghost btn-sm" disabled={adding || Boolean(removingId)} onClick={() => setRemoveCandidate(item)} style={{ color: 'var(--color-accent-danger)' }}>
                      <Trash size={14} /> Remove
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
          <div className="booking-fnb-total">
            <span>F&amp;B subtotal <small>Separate from gaming charge</small></span>
            <strong>{formatCurrency(activeSubtotal)}</strong>
          </div>
        </div>
      )}
      <div className="fnb-modal-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>Close</button></div>
    </AdminBookingModalShell>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function AdminBookingsPage() {
  const [bookings, setBookings]         = useState<Booking[]>([]);
  const [total, setTotal]               = useState(0);
  const [dayRevenue, setDayRevenue]     = useState<{ date: string; amount: number } | null>(null);
  const [dayConfirmedBookings, setDayConfirmedBookings] = useState<{ date: string; count: number } | null>(null);
  const [loading, setLoading]           = useState(true);
  const [search, setSearch]             = useState('');
  useEffect(() => { const query = new URLSearchParams(window.location.search).get('search'); if (query) setSearch(query); }, []);
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFilter, setDateFilter]     = useState('');
  const [typeFilter, setTypeFilter]     = useState('');
  const [updatingId, setUpdatingId]     = useState<string | null>(null);
  const [error, setError]               = useState('');
  const [notice, setNotice]             = useState<{ text: string; success: boolean } | null>(null);
  const [stations, setStations]         = useState<Station[]>([]);

  const [cancelModal, setCancelModal]     = useState<{ id: string; name: string } | null>(null);
  const [cancelComment, setCancelComment] = useState('');
  const [editModal, setEditModal]         = useState<Booking | null>(null);
  const [fnbModal, setFnbModal]           = useState<Booking | null>(null);
  const [playTimeModal, setPlayTimeModal] = useState<Booking | null>(null);

  const handleFnbSubtotalChange = useCallback((bookingId: string, subtotal: number) => {
    const nextSubtotal = Number.isFinite(subtotal) ? Math.max(0, subtotal) : 0;
    setBookings((current) => current.map((booking) => (
      booking.id === bookingId && booking.fnbSubtotal !== nextSubtotal
        ? { ...booking, fnbSubtotal: nextSubtotal }
        : booking
    )));
    setFnbModal((current) => (
      current?.id === bookingId && current.fnbSubtotal !== nextSubtotal
        ? { ...current, fnbSubtotal: nextSubtotal }
        : current
    ));
  }, []);

  const refreshStations = useCallback(async () => {
    const response = await fetch('/api/stations', { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not load stations.');
    const data = await response.json();
    setStations(data.stations ?? []);
  }, []);

  useEffect(() => { void refreshStations().catch(() => {}); }, [refreshStations]);

  const fetchBookings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (search)       params.set('search',      search);
      if (statusFilter) params.set('status',      statusFilter);
      if (dateFilter)   params.set('date',        dateFilter);
      if (typeFilter)   params.set('bookingType', typeFilter);
      const res = await fetch(`/api/bookings?${params}`);
      const data = await res.json();
      setBookings((data.bookings ?? []).map((booking: Booking) => ({
        ...booking,
        customerPhone: decryptPhone(booking.customerPhone),
        fnbSubtotal: Number.isFinite(booking.fnbSubtotal) ? booking.fnbSubtotal : 0,
      })));
      setTotal(data.total ?? 0);
      setDayConfirmedBookings(
        dateFilter && typeof data.dayConfirmedBookings === 'number'
          ? { date: dateFilter, count: data.dayConfirmedBookings }
          : null,
      );
      setDayRevenue(
        dateFilter && typeof data.dayRevenue === 'number'
          ? { date: dateFilter, amount: data.dayRevenue }
          : null,
      );
    } catch {
      setError('Failed to load bookings.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, dateFilter, typeFilter]);

  useEffect(() => {
    const timer = setTimeout(fetchBookings, 300);
    return () => clearTimeout(timer);
  }, [fetchBookings]);

  const updateDayConfirmedBookings = (previous?: Booking, updated?: Booking) => {
    setDayConfirmedBookings((current) => {
      if (!current) return current;
      const wasConfirmed = previous?.date === current.date && (previous.status === 'CONFIRMED' || previous.status === 'CHECKED_IN');
      const isConfirmed = updated?.date === current.date && (updated.status === 'CONFIRMED' || updated.status === 'CHECKED_IN');
      return { ...current, count: Math.max(0, current.count - Number(wasConfirmed) + Number(isConfirmed)) };
    });
  };

  const handleStatusChange = async (id: string, newStatus: string, adminComment?: string) => {
    setUpdatingId(id);
    setError('');
    setNotice(null);
    try {
      const body: Record<string, unknown> = { status: newStatus };
      if (adminComment !== undefined) body.adminComment = adminComment;
      const res  = await fetch(`/api/bookings/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (res.ok) {
        const previousBooking = bookings.find((booking) => booking.id === id);
        if (previousBooking) {
          updateDayConfirmedBookings(previousBooking, { ...previousBooking, status: newStatus as Booking['status'] });
        }
        setBookings((prev) => prev.map((b) => b.id === id ? { ...b, status: newStatus as Booking['status'], adminComment: adminComment ?? b.adminComment } : b));
        if (newStatus === 'CANCELLED' && previousBooking && previousBooking.status !== 'CANCELLED') {
          setDayRevenue((current) => (
            current?.date === previousBooking.date
              ? { ...current, amount: Math.max(0, current.amount - previousBooking.totalPrice) }
              : current
          ));
        }
        if (newStatus === 'CHECKED_IN') {
          const games = [
            ...(data.booking?.towerTokenGranted ? ['Tower'] : []),
            ...(data.booking?.guess36TokenGranted ? ['Guess 36'] : []),
          ];
          setNotice({ text: games.length ? `Checked in. ${games.join(' and ')} ${games.length === 1 ? 'token' : 'tokens'} added.` : 'Checked in.', success: true });
        }
        return true;
      }
      setError(data.error ?? `Failed to update (${res.status})`);
      return false;
    } catch {
      setError('Network error.');
      return false;
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCancelConfirm = async () => {
    if (!cancelModal) return;
    const ok = await handleStatusChange(cancelModal.id, 'CANCELLED', cancelComment);
    if (ok) { setCancelModal(null); setCancelComment(''); }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Permanently delete this booking? This cannot be undone.')) return;
    setUpdatingId(id);
    try {
      const res = await fetch(`/api/bookings/${id}`, { method: 'DELETE' });
      if (res.ok) {
        const deletedBooking = bookings.find((booking) => booking.id === id);
        updateDayConfirmedBookings(deletedBooking);
        setBookings((prev) => prev.filter((b) => b.id !== id));
        if (deletedBooking && deletedBooking.status !== 'CANCELLED') {
          setDayRevenue((current) => (
            current?.date === deletedBooking.date
              ? { ...current, amount: Math.max(0, current.amount - deletedBooking.totalPrice) }
              : current
          ));
        }
      }
    } finally { setUpdatingId(null); }
  };

  const handleEditSaved = (updated: Booking) => {
    const previousBooking = bookings.find((booking) => booking.id === updated.id);
    updateDayConfirmedBookings(previousBooking, updated);
    setBookings((prev) => prev.map((b) => b.id === updated.id ? { ...b, ...updated } : b));
    setDayRevenue((current) => {
      if (!current || !previousBooking) return current;
      let amount = current.amount;
      if (previousBooking.status !== 'CANCELLED' && previousBooking.date === current.date) {
        amount -= previousBooking.totalPrice;
      }
      if (updated.status !== 'CANCELLED' && updated.date === current.date) {
        amount += updated.totalPrice;
      }
      return { ...current, amount: Math.max(0, amount) };
    });
    setEditModal(null);
  };

  const hasFilters = search || statusFilter || dateFilter || typeFilter;

  return (
    <div>
      {editModal && (
        <EditModal booking={editModal} stations={stations} onClose={() => setEditModal(null)} onSaved={handleEditSaved} refreshStations={refreshStations} />
      )}
      {fnbModal && (
        <BookingFnbModal
          booking={fnbModal}
          onClose={() => setFnbModal(null)}
          onSubtotalChange={handleFnbSubtotalChange}
        />
      )}
      {playTimeModal?.user && (
        <BookingSoloPlayTimeModal bookingId={playTimeModal.id} customerName={playTimeModal.user.name} onClose={() => setPlayTimeModal(null)} onApplied={() => void fetchBookings()} />
      )}

      <div className="page-header">
        <div>
          <h1 className="page-title">All Bookings</h1>
          <p className="page-subtitle">{total} total bookings found</p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={fetchBookings} id="refresh-bookings-btn">
          <RefreshCw size={16} /> Refresh
        </button>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 'var(--space-lg)' }}><AlertCircle size={16} /> {error}</div>}
      {notice && (
        <div
          className={notice.success ? 'alert alert-success' : 'alert'}
          style={{ marginBottom: 'var(--space-lg)', ...(!notice.success ? { borderColor: 'rgba(244, 207, 88, 0.35)', color: '#f4cf58', background: 'rgba(244, 207, 88, 0.08)' } : {}) }}
        >
          {notice.success ? <CheckCircle size={16} /> : <AlertCircle size={16} />} {notice.text}
        </div>
      )}

      {/* Filters */}
      <div className="filter-bar">
        <div className="search-input-wrapper" style={{ maxWidth: 300 }}>
          <Search size={16} className="search-icon" />
          <input id="bookings-search" type="text" className="form-input search-input" placeholder="Search name, email, station..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {(['', 'ONLINE', 'OFFLINE'] as const).map((t) => (
            <button key={t} className={`btn btn-sm ${typeFilter === t ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTypeFilter(t)} id={`type-filter-${t || 'all'}`}>
              {t === '' && 'All'}
              {t === 'ONLINE'  && <><Globe size={13} /> Online</>}
              {t === 'OFFLINE' && <><UserPlus size={13} /> Walk-in</>}
            </button>
          ))}
        </div>
        <select id="bookings-status-filter" className="form-input" style={{ width: 'auto' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="CONFIRMED">Confirmed</option>
          <option value="CHECKED_IN">Checked In</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
        <input id="bookings-date-filter" type="date" className="form-input" style={{ width: 'auto' }} value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
        {hasFilters && (
          <button id="clear-booking-filters" className="btn btn-ghost btn-sm" onClick={() => { setSearch(''); setStatusFilter(''); setDateFilter(''); setTypeFilter(''); }}>Clear</button>
        )}
        {dateFilter && (
          <div
            id="selected-day-revenue"
            aria-live="polite"
            title={`Revenue for ${formatDate(dateFilter)}, excluding cancelled bookings`}
            style={{
              minHeight: 36,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              padding: '0 11px',
              border: '1px solid rgba(0, 230, 118, 0.24)',
              borderRadius: 6,
              background: 'rgba(0, 230, 118, 0.07)',
              color: 'var(--color-text-secondary)',
              fontSize: '0.76rem',
              whiteSpace: 'nowrap',
            }}
          >
            <IndianRupee size={14} style={{ color: 'var(--color-accent-success)' }} />
            <span>Day Gaming Total</span>
            <strong style={{ color: 'var(--color-accent-success)', fontFamily: 'Orbitron, sans-serif', fontSize: '0.8rem' }}>
              {dayRevenue?.date === dateFilter ? formatCurrency(dayRevenue.amount) : '...'}
            </strong>
          </div>
        )}
        {dateFilter && (
          <div
            id="selected-day-confirmed-bookings"
            aria-live="polite"
            title={`Confirmed and checked-in bookings for ${formatDate(dateFilter)}, excluding pending and cancelled bookings`}
            style={{
              minHeight: 36,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              padding: '0 11px',
              border: '1px solid rgba(108, 99, 255, 0.3)',
              borderRadius: 6,
              background: 'rgba(108, 99, 255, 0.1)',
              color: 'var(--color-text-secondary)',
              fontSize: '0.76rem',
              whiteSpace: 'nowrap',
            }}
          >
            <BookOpen size={14} style={{ color: 'var(--color-accent-primary)' }} />
            <span>Confirmed Bookings</span>
            <strong style={{ color: 'var(--color-accent-primary)', fontFamily: 'Orbitron, sans-serif', fontSize: '0.8rem' }}>
              {dayConfirmedBookings?.date === dateFilter ? dayConfirmedBookings.count : '...'}
            </strong>
          </div>
        )}
      </div>

      {/* Table */}
      {loading ? (
        <div className="loading-state"><div className="spinner" />Loading bookings...</div>
      ) : bookings.length === 0 ? (
        <div className="table-wrapper">
          <div className="empty-state">
            <div className="empty-state-icon"><BookOpen size={32} /></div>
            <div className="empty-state-title">No Bookings Found</div>
            <p className="empty-state-text">Try adjusting your filters.</p>
          </div>
        </div>
      ) : (
        <div className="table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Booking</th>
                <th>Customer</th>
                <th>Station</th>
                <th>Date &amp; Time</th>
                <th>Price</th>
                <th>Type</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => {
                const cfg         = STATUS_CONFIG[b.status];
                const transitions = STATUS_TRANSITIONS[b.status] ?? [];
                const isBusy      = updatingId === b.id;
                const isOffline   = b.bookingType === 'OFFLINE';
                const soloMinutesApplied = b.soloMinutesApplied ?? 0;
                const canEdit     = !soloMinutesApplied && !['CHECKED_IN', 'CANCELLED'].includes(b.status);
                const usedPass    = b.passHoursDeducted > 0;
                const passLabel   = b.userPass?.passType ? `${b.userPass.passType} Pass` : 'Pass';
                const station = stations.find(station => station.id === b.stationId);
                const canUseSoloMinutes = b.status === 'CHECKED_IN' && b.paymentStatus === 'UNPAID'
                  && !b.razorpayOrderId && !b.razorpayPaymentId && b.totalPrice > 0
                  && b.user && station?.bookingProfile === 'STANDARD' && station.hasControllers
                  && b.extraControllers === 0 && b.controllerCharge === 0
                  && !usedPass && !b.userPass && !b.appliedBenefitType && !b.happyDiscount && !b.discount;
                const fnbActionLabel = b.fnbSubtotal > 0
                  ? formatCurrency(b.fnbSubtotal)
                  : b.status === 'CANCELLED'
                    ? 'View Items'
                    : 'Add Items';
                const fnbActionDescription = b.fnbSubtotal > 0
                  ? `F&B items total ${formatCurrency(b.fnbSubtotal)}. Open add-ons.`
                  : b.status === 'CANCELLED'
                    ? 'View F&B item history for this cancelled booking.'
                    : 'Add F&B items to this booking.';

                return (
                  <tr key={b.id} style={{ opacity: isBusy ? 0.5 : 1 }}>

                    {/* Booking ID + notes */}
                    <td>
                      <span style={{ fontFamily: 'monospace', fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
                        #{b.id.slice(-8).toUpperCase()}
                      </span>
                      <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                        {new Date(b.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
                      </div>
                      {b.notes && (
                        <div className="game-request-note compact">
                          <Gamepad2 size={12} aria-hidden="true" />
                          <span><strong>Game:</strong> {b.notes}</span>
                        </div>
                      )}
                      {b.adminComment && (
                        <div style={{ marginTop: 4, fontSize: '0.7rem', color: 'var(--color-accent-danger)', fontStyle: 'italic', maxWidth: 180 }}>
                          ⚠ {b.adminComment}
                        </div>
                      )}
                    </td>

                    {/* Customer */}
                    <td>
                      {isOffline ? (
                        <>
                          <strong>{b.customerName ?? '—'}</strong>
                          {b.customerPhone && (
                            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                              <Phone size={11} /> {b.customerPhone}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <strong>{b.user?.name ?? '—'}</strong>
                          <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>{b.user?.email}</div>
                        </>
                      )}
                    </td>

                    <td style={{ fontWeight: 600 }}>{b.station.name}</td>

                    <td>
                      <div>{formatDate(b.date)}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                        {formatTime(b.startTime)} – {formatTime(b.endTime)} ({formatSessionDuration(b.duration)})
                      </div>
                    </td>

                    {/* Price + controllers */}
                    <td>
                      <div style={{ fontWeight: 700, color: 'var(--color-accent-primary)' }}>
                        {formatCurrency(b.totalPrice)}
                      </div>
                      {usedPass ? (
                        <div style={{ marginTop: 3, display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.72rem', fontWeight: 700, color: '#00e676' }}>
                          <Award size={11} />
                          {passLabel} · {b.passHoursDeducted}h used
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                          {b.paymentStatus === 'PAID' ? '✓ Paid' : soloMinutesApplied && b.soloDiscount === null ? 'Recorded charge' : soloMinutesApplied && b.totalPrice === 0 ? 'No gaming charge due' : 'At counter'}
                        </div>
                      )}
                      {soloMinutesApplied > 0 && <div className={bookingStyles.badge}><Clock size={12} aria-hidden="true" /> Play time applied · {soloMinutesApplied} min {b.soloDiscount ? <span>−{formatCurrency(b.soloDiscount)}</span> : null}</div>}
                      {(b.happyRedemptions ? b.happyRedemptions.some(r => r.status === 'APPLIED') : b.happyDiscount > 0) ? <div className={bookingStyles.badge}><Ticket size={12} aria-hidden="true" /> Happy Ticket · 1 hour free <span>−{formatCurrency(b.happyDiscount)}</span></div> : !!b.happyRedemptions?.length && <small className={bookingStyles.removed}>Happy Ticket · Removed</small>}
                      {b.appliedBenefitType && (
                        <div style={{ marginTop: 3, display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.72rem', fontWeight: 700, color: '#4ade80' }}>
                          <Award size={11} />
                          {guildMembershipName(b.appliedBenefitType)} · {b.discount}% OFF
                        </div>
                      )}
                      {b.extraControllers > 0 && (
                        <div style={{ marginTop: 3, display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.72rem', color: '#ffaa00' }}>
                          <Gamepad2 size={11} />
                          {b.extraControllers} extra · {formatCurrency(b.controllerCharge)}
                        </div>
                      )}
                    </td>

                    <td>
                      {isOffline ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', background: 'rgba(245,158,11,0.12)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.3)' }}>
                          <UserPlus size={10} /> Walk-in
                        </span>
                      ) : (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', background: 'rgba(108,99,255,0.12)', color: 'var(--color-accent-primary)', border: '1px solid rgba(108,99,255,0.3)' }}>
                          <Globe size={10} /> Online
                        </span>
                      )}
                    </td>

                    <td><span className={`badge ${cfg.cls}`}>{cfg.label}</span></td>

                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {canEdit && (
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setEditModal(b)}
                            disabled={isBusy}
                            id={`edit-${b.id}`}
                            style={{ color: '#00d4ff', border: '1px solid rgba(0,212,255,0.25)' }}
                            title="Edit booking"
                          >
                            <Pencil size={13} />
                          </button>
                        )}
                        <button
                          className="btn btn-ghost btn-sm booking-fnb-total-action"
                          onClick={() => setFnbModal(b)}
                          disabled={isBusy}
                          aria-label={fnbActionDescription}
                          title={fnbActionDescription}
                          style={{ color: '#fbbf24', border: '1px solid rgba(251,191,36,0.25)' }}
                        >
                          <CupSoda size={13} aria-hidden="true" /> {fnbActionLabel}
                        </button>
                        {(canUseSoloMinutes || (soloMinutesApplied > 0 && b.user)) && (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPlayTimeModal(b)} disabled={isBusy}>
                            <Clock size={13} aria-hidden="true" /> Extra Play Time
                          </button>
                        )}
                        {transitions.includes('CONFIRMED') && (
                          <button className="btn btn-success btn-sm" onClick={() => handleStatusChange(b.id, 'CONFIRMED')} disabled={isBusy} id={`confirm-${b.id}`}>
                            <CheckCircle size={13} /> Confirm
                          </button>
                        )}
                        {transitions.includes('CHECKED_IN') && (
                          <button className="btn btn-sm" style={{ background: 'rgba(0,230,118,0.15)', color: '#00e676', border: '1px solid rgba(0,230,118,0.3)' }} onClick={() => handleStatusChange(b.id, 'CHECKED_IN')} disabled={isBusy} id={`checkin-${b.id}`}>
                            <LogIn size={13} /> Check In
                          </button>
                        )}
                        {transitions.includes('CANCELLED') && (
                          <button className="btn btn-danger btn-sm" onClick={() => { setCancelComment(''); setCancelModal({ id: b.id, name: b.user?.name ?? b.customerName ?? 'Customer' }); }} disabled={isBusy} id={`cancel-${b.id}`}>
                            <XCircle size={13} /> Cancel
                          </button>
                        )}
                        {!soloMinutesApplied && <button className="btn btn-ghost btn-sm" onClick={() => handleDelete(b.id)} disabled={isBusy} id={`delete-${b.id}`} style={{ color: 'var(--color-accent-danger)' }}>
                          <Trash2 size={13} />
                        </button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Cancel modal */}
      {cancelModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => setCancelModal(null)}>
          <div className="card" style={{ maxWidth: 440, width: '100%', padding: 'var(--space-xl)' }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: 8 }}>
              <XCircle size={18} style={{ display: 'inline', marginRight: 6, color: 'var(--color-accent-danger)' }} />
              Cancel Booking
            </h3>
            <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.875rem', marginBottom: 'var(--space-lg)' }}>
              Cancelling booking for <strong>{cancelModal.name}</strong>. Add an optional comment.
            </p>
            <div className="form-group" style={{ marginBottom: 'var(--space-lg)' }}>
              <label className="form-label">Cancellation Reason (optional)</label>
              <textarea className="form-input" rows={3} placeholder="e.g. Station under maintenance..." value={cancelComment} onChange={(e) => setCancelComment(e.target.value)} style={{ resize: 'vertical' }} autoFocus />
            </div>
            <div style={{ display: 'flex', gap: 'var(--space-sm)', justifyContent: 'flex-end' }}>
              <button className="btn btn-ghost" onClick={() => { setCancelModal(null); setError(''); }}>Keep Booking</button>
              <button className="btn btn-danger" onClick={handleCancelConfirm} disabled={!!updatingId} id="confirm-cancel-btn">
                <XCircle size={16} /> {updatingId ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
