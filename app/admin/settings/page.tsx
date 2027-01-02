'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { RENEWAL_DISCOUNT_ENABLED_KEY, RENEWAL_DISCOUNT_PERCENT, renewalDiscountEnabled } from '@/lib/pass-renewal';
import { BALLOON_INSTAGRAM_KEY, GUESS_INSTAGRAM_KEY, normalizeInstagramPost } from '@/lib/game-instagram';
import {
  Settings, Save, CheckCircle, AlertCircle,
  Gamepad2, RefreshCw, Clock, Edit2, X, Monitor, Package, Bot, Search, Megaphone, Plus, Trash2, Eye,
} from 'lucide-react';
import {
  SPECIAL_OPENING_DATE_KEY,
  SPECIAL_OPENING_ENABLED_KEY,
  SPECIAL_OPENING_TIME_KEY,
  formatPublicTimeLabel,
  getActiveSpecialOpening,
  getIndiaClock,
} from '@/lib/public-booking-time';
import { parsePs5RentalPrice, resolvePs5RentalAvailability } from '@/lib/ps5-rental';
import { AdminModalShell } from '@/components/admin/AdminModalShell';
import { AssistantAISettings } from '@/components/admin/AssistantAISettings';
import { DealPoolEditor } from '@/components/admin/DealPoolEditor';
import dealPoolStyles from '@/components/admin/deal-pool-editor.module.css';
import { GUILD_PLAN_SETTING_KEY, normalizeGuildMembershipPlans } from '@/lib/guild-membership';
import { buildPassOffers, PASS_FINDER_SETTING_KEY, walkInRateFor, type PayAsYouGoRates } from '@/lib/pass-offers';
import { AnnouncementIcon, HomePopupCard } from '@/components/HomePopup';
import {
  createPsvr2PopupPreset, DEFAULT_HOME_POPUP, HOME_POPUP_DEFAULT_LABELS, HOME_POPUP_MAX_PRICES, HOME_POPUP_SETTING_KEY,
  isHomePopupAction, parseHomePopup, resolveHomePopup, validateHomePopup, type HomePopupConfig, type HomePopupStation,
} from '@/lib/home-popup';
import {
  DEAL_MAX_PERCENT, DEAL_MIN_PERCENT, dealFromPick, eligibleDealOffers, parseDealEnabled, parseDealPool, pickDailyDeal,
  PASS_DEAL_ENABLED_KEY, PASS_DEAL_POOL_KEY, type DealPick,
} from '@/lib/pass-deal';
import type { PassOfferId } from '@/lib/pass-offers';
import { PSVR2_PROMOTION_SETTING_KEY, psvr2PromotionSchema, readPsvr2Promotion } from '@/lib/station-booking';
import { CUSTOMER_FEATURE_LABELS, CUSTOMER_FEATURE_SETTING_KEYS, readCustomerFeatureVisibility, type CustomerFeature } from '@/lib/customer-feature-visibility';

const instagramGames = [
  { key: GUESS_INSTAGRAM_KEY, name: 'Guess 36' },
  { key: BALLOON_INSTAGRAM_KEY, name: 'Balloon Pump' },
];
const SETTINGS_SEARCH = {
  game_instagram: ['venue', 'instagram reels posts side quests guess 36 balloon pump daily token links'],
  home_popup: ['venue', 'home popup frequency once daily every visit pass deal gta psvr2 announcement whatsapp'],
  customer_features: ['venue', 'customer features visibility show hide emic rewards happy ticket watch party tournaments'],
  psvr2_promotion: ['venue', 'psvr2 playstation vr2 promotion discount offer percentage'],
  ai_config: ['assistant', 'emiily ai api key model daily request limit'],
  controller_price: ['venue', 'extra controller price booking charge'],
  venue_capacity: ['venue', 'venue capacity simultaneous booking screens'],
  opening_boost: ['venue', 'early opening hours override'],
  stations_availability: ['venue', 'live station availability homepage'],
  pass_finder: ['venue', 'passes calculator finder recommendation'],
  renewal_discount: ['venue', 'hour pass renewal discount prices passes'],
  ps5_rental_status: ['rentals', 'ps5 rental service status'],
  ps5_rental_price: ['rentals', 'ps5 rental daily price'],
  ps5_rental_controller: ['rentals', 'ps5 extra controller price per day'],
  assistant: ['assistant', 'emi assistant release mode on off'],
} as const;

type Setting = { id: string; key: string; value: string; label: string | null };
type ModalId  = 'game_instagram' | 'home_popup' | 'customer_features' | 'psvr2_promotion' | 'controller_price' | 'venue_capacity' | 'opening_boost' | 'stations_availability' | 'pass_finder' | 'ps5_rental_status' | 'ps5_rental_price' | 'ps5_rental_controller' | 'assistant' | null;
type SettingsCategory = 'all' | 'venue' | 'rentals' | 'assistant';
const SETTINGS_TABS: Array<{ id: SettingsCategory; label: string }> = [
  { id: 'all', label: 'All settings' }, { id: 'venue', label: 'Venue & Booking' },
  { id: 'rentals', label: 'PS5 Rentals' }, { id: 'assistant', label: 'Emiily AI' },
];
const CUSTOMER_FEATURES = Object.keys(CUSTOMER_FEATURE_SETTING_KEYS) as CustomerFeature[];

function parseJson(value: string | undefined): unknown {
  try { return value ? JSON.parse(value) : null; } catch { return null; }
}

// ── Main Page ──────────────────────────────────────────────────────────────────
export default function AdminSettingsPage() {
  const router = useRouter();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [loading,  setLoading]  = useState(true);
  const [toast,    setToast]    = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Modal
  const [modalId, setModalId] = useState<ModalId>(null);
  const [draft,   setDraft]   = useState<Record<string, string>>({});
  const [saving,  setSaving]  = useState(false);
  const [category, setCategory] = useState<SettingsCategory>('all');
  const [search, setSearch] = useState('');
  const [popupDraft, setPopupDraft] = useState<HomePopupConfig | null>(null);
  const [psvr2PromoDraft, setPsvr2PromoDraft] = useState<{ enabled: boolean; percent: string } | null>(null);
  const [psvr2Stations, setPsvr2Stations] = useState<HomePopupStation[]>([]);
  const [payAsYouGoRates, setPayAsYouGoRates] = useState<PayAsYouGoRates>({ ps5: null, racing: null });
  const [todaysPick, setTodaysPick] = useState<DealPick | null>(null);
  const [dealDraft, setDealDraft] = useState<{ enabled: boolean; pool: PassOfferId[] } | null>(null);

  // ── Helpers ────────────────────────────────────────────────────────────────
  const showToast = (type: 'success' | 'error', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const load = async () => {
    setLoading(true);
    try {
      const res  = await fetch('/api/admin/settings');
      const data = await res.json();
      const map: Record<string, string> = {};
      (data.settings as Setting[]).forEach((s) => { map[s.key] = s.key === 'assistant_release_mode' && s.value === 'BETA' ? 'ON' : s.value; });
      setSettings(map);
      setPsvr2Stations(data.psvr2Stations ?? []);
      if (data.payAsYouGoRates) setPayAsYouGoRates(data.payAsYouGoRates);
      setTodaysPick(data.dailyDeal ? { id: data.dailyDeal.id, percent: data.dailyDeal.percent, price: data.dailyDeal.price } : null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openModal = (id: ModalId) => {
    const indiaClock = getIndiaClock();
    const nextDraft = { ...settings };

    if (id === 'opening_boost' && nextDraft[SPECIAL_OPENING_DATE_KEY] !== indiaClock.date) {
      nextDraft[SPECIAL_OPENING_ENABLED_KEY] = 'false';
      nextDraft[SPECIAL_OPENING_DATE_KEY] = indiaClock.date;
    }

    if (id === 'home_popup') {
      setPopupDraft(parseHomePopup(settings[HOME_POPUP_SETTING_KEY]));
      setDealDraft({ enabled: parseDealEnabled(settings[PASS_DEAL_ENABLED_KEY]), pool: parseDealPool(settings[PASS_DEAL_POOL_KEY]) });
    }
    if (id === 'psvr2_promotion') {
      setPsvr2PromoDraft({ enabled: psvr2Promotion.enabled, percent: String(psvr2Promotion.percent) });
    }
    setDraft(nextDraft);   // seed draft with current saved values
    setModalId(id);
  };

  const closeModal = () => { setModalId(null); setDraft({}); setPopupDraft(null); setDealDraft(null); setPsvr2PromoDraft(null); };

  const persist = async (payload: { key: string; value: string; label: string }[], onSaved?: () => void) => {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json();
        showToast('error', data.error ?? 'Save failed.');
        return;
      }
      setSettings((prev) => {
        const next = { ...prev };
        payload.forEach((p) => { next[p.key] = p.value; });
        return next;
      });
      closeModal();
      showToast('success', 'Settings saved!');
      onSaved?.();
    } catch {
      showToast('error', 'Something went wrong.');
    } finally {
      setSaving(false);
    }
  };

  // ── Derived values ─────────────────────────────────────────────────────────
  const indiaClock         = getIndiaClock();
  const controllerPrice    = settings['controller_price'] ?? '0';
  const venueCapacity      = settings['venue_capacity']   ?? '2';
  const specialStoredDate  = settings[SPECIAL_OPENING_DATE_KEY];
  const specialStoredEnabled = settings[SPECIAL_OPENING_ENABLED_KEY] === 'true';
  const specialEnabled     = specialStoredEnabled && specialStoredDate === indiaClock.date;
  const specialTime        = settings[SPECIAL_OPENING_TIME_KEY]    ?? '11:00';
  const activeSpecial      = getActiveSpecialOpening(
    {
      [SPECIAL_OPENING_ENABLED_KEY]: specialEnabled,
      [SPECIAL_OPENING_DATE_KEY]:    specialStoredDate,
      [SPECIAL_OPENING_TIME_KEY]:    specialTime,
    },
    indiaClock.date,
  );
  const showStationsAvailability = settings['show_stations_availability'] !== 'false';
  const ps5RentalStatus           = resolvePs5RentalAvailability(settings);
  const ps5RentalPrice            = settings['ps5_rental_price_per_day']     ?? '1200';
  const ps5ExtraControllerPrice   = settings['ps5_rental_extra_controller']  ?? '500';
  const assistantReleaseMode      = settings['assistant_release_mode'] ?? 'OFF';
  const normalizedSearch = search.trim().toLowerCase();
  const visible = (key: keyof typeof SETTINGS_SEARCH) => {
    const [group, terms] = SETTINGS_SEARCH[key];
    return (category === 'all' || category === group) && (!normalizedSearch || terms.includes(normalizedSearch));
  };
  const visibleCount = (Object.keys(SETTINGS_SEARCH) as Array<keyof typeof SETTINGS_SEARCH>).filter(visible).length;
  const visibility = readCustomerFeatureVisibility(settings);
  const draftVisibility = readCustomerFeatureVisibility(draft);
  const visibleFeatureLabels = CUSTOMER_FEATURES.filter(feature => visibility[feature]).map(feature => CUSTOMER_FEATURE_LABELS[feature]);

  // Draft variants (inside modal)
  const draftSpecialDate    = draft[SPECIAL_OPENING_DATE_KEY];
  const draftSpecialEnabled = draft[SPECIAL_OPENING_ENABLED_KEY] === 'true'
    && draftSpecialDate === indiaClock.date;
  const draftSpecialTime    = draft[SPECIAL_OPENING_TIME_KEY]    ?? '11:00';
  const draftActiveSpecial  = getActiveSpecialOpening(
    {
      [SPECIAL_OPENING_ENABLED_KEY]: draftSpecialEnabled,
      [SPECIAL_OPENING_DATE_KEY]:    draftSpecialDate,
      [SPECIAL_OPENING_TIME_KEY]:    draftSpecialTime,
    },
    indiaClock.date,
  );

  // ── Save handlers ──────────────────────────────────────────────────────────
  const saveControllerPrice = () =>
    persist([{ key: 'controller_price', value: draft['controller_price'] ?? '0', label: 'Extra Controller Price' }]);

  const saveVenueCapacity = () =>
    persist([{ key: 'venue_capacity', value: draft['venue_capacity'] ?? '2', label: 'Max Concurrent Bookings (Venue Capacity)' }]);

  const saveOpeningBoost = () =>
    persist([
      { key: SPECIAL_OPENING_ENABLED_KEY, value: draftSpecialEnabled ? 'true' : 'false', label: 'Early Hours Override' },
      { key: SPECIAL_OPENING_DATE_KEY,    value: indiaClock.date,                         label: 'Early Hours Override Date' },
      { key: SPECIAL_OPENING_TIME_KEY,    value: draftSpecialTime,                         label: 'Early Hours Override Time' },
    ]);

  const saveStationsAvailability = () =>
    persist([{ key: 'show_stations_availability', value: draft['show_stations_availability'] ?? 'true', label: 'User Live Station Availability' }]);

  const saveCustomerFeatures = () => {
    const changes = CUSTOMER_FEATURES.filter(feature => visibility[feature] !== draftVisibility[feature]).map(feature => ({
      key: CUSTOMER_FEATURE_SETTING_KEYS[feature],
      value: String(draftVisibility[feature]),
      label: `Show ${CUSTOMER_FEATURE_LABELS[feature]}`,
    }));
    if (changes.length === 0) return closeModal();
    return persist(changes, () => router.refresh());
  };

  const savePs5RentalStatus = () =>
    persist([{ key: 'ps5_rental_status', value: draft['ps5_rental_status'] ?? ps5RentalStatus, label: 'PS5 Rental Service Status' }]);

  const savePs5RentalPrice = () => {
    const value = parsePs5RentalPrice(draft['ps5_rental_price_per_day'], -1);
    if (value < 0) return showToast('error', 'Enter a whole-number price between ₹0 and ₹100,000.');
    return persist([{ key: 'ps5_rental_price_per_day', value: String(value), label: 'PS5 Rental Price Per Day' }]);
  };

  const savePs5RentalController = () => {
    const value = parsePs5RentalPrice(draft['ps5_rental_extra_controller'], -1);
    if (value < 0) return showToast('error', 'Enter a whole-number price between ₹0 and ₹100,000.');
    return persist([{ key: 'ps5_rental_extra_controller', value: String(value), label: 'PS5 Rental Extra Controller Price Per Day' }]);
  };

  const homePopup = parseHomePopup(settings[HOME_POPUP_SETTING_KEY]);
  const psvr2Promotion = readPsvr2Promotion(settings[PSVR2_PROMOTION_SETTING_KEY]);
  const psvr2DiscountPercent = psvr2Promotion.enabled ? psvr2Promotion.percent : 0;
  const pricedPsvr2Stations = psvr2Stations.map(station => ({ ...station, psvr2DiscountPercent }));
  const psvr2Preset = pricedPsvr2Stations.map(createPsvr2PopupPreset).find(preset => preset !== null);
  const popupPreview = popupDraft ? resolveHomePopup(popupDraft, pricedPsvr2Stations) : null;
  const savePsvr2Promotion = () => {
    if (!psvr2PromoDraft) return;
    const promo = psvr2PromotionSchema.safeParse({ ...psvr2PromoDraft, percent: Number(psvr2PromoDraft.percent) });
    if (!promo.success) return showToast('error', 'Enter a whole discount percentage from 1 to 99.');
    return persist([{ key: PSVR2_PROMOTION_SETTING_KEY, value: JSON.stringify(promo.data), label: 'PSVR2 Promotion' }]);
  };
  const passOffers = buildPassOffers(normalizeGuildMembershipPlans(parseJson(settings[GUILD_PLAN_SETTING_KEY])), payAsYouGoRates, settings);
  const dailyDeal = dealFromPick(todaysPick, passOffers, payAsYouGoRates);
  const dealOn = parseDealEnabled(settings[PASS_DEAL_ENABLED_KEY]);
  const popupStatus = [
    homePopup.frequency === 'every_visit' ? 'Every Home visit' : 'Once a day',
    dealOn ? (dailyDeal ? `Deal: ${dailyDeal.offer.name} ${dailyDeal.percent}% off` : 'Deal: no eligible pass') : 'Deal off',
    `${homePopup.title} slide ${homePopup.enabled ? 'on' : 'off'}`,
  ].join(' · ');
  // Today's deal if it is still in the draft rotation; otherwise a sample from the rotation, so staff see the layout.
  const previewDeal = dealDraft?.enabled
    ? (todaysPick && dealDraft.pool.includes(todaysPick.id) ? dailyDeal : null)
      ?? dealFromPick(pickDailyDeal(eligibleDealOffers(dealDraft.pool, passOffers, payAsYouGoRates), [0, 0.5], payAsYouGoRates), passOffers, payAsYouGoRates)
    : null;
  const updatePopup = (patch: Partial<HomePopupConfig>) => setPopupDraft((previous) => previous && { ...previous, ...patch });
  const loadPopupPreset = (preset: HomePopupConfig) => setPopupDraft((previous) => previous && {
    ...preset, enabled: previous.enabled, frequency: previous.frequency,
  });
  const updatePopupPrice = (index: number, patch: Partial<HomePopupConfig['prices'][number]>) => setPopupDraft((previous) => previous && {
    ...previous,
    prices: previous.prices.map((price, priceIndex) => priceIndex === index ? { ...price, ...patch } : price),
  });
  // Swap in the new action's suggested label unless the admin already wrote their own.
  const changePopupAction = (value: string) => setPopupDraft((previous) => {
    if (!previous || !isHomePopupAction(value)) return previous;
    const suggested: string[] = Object.values(HOME_POPUP_DEFAULT_LABELS);
    const keepLabel = previous.buttonLabel && !suggested.includes(previous.buttonLabel);
    const buttonLabel = value === 'none' || keepLabel ? previous.buttonLabel : HOME_POPUP_DEFAULT_LABELS[value];
    return { ...previous, actionType: value, buttonLabel };
  });
  const saveHomePopup = () => {
    if (!popupDraft) return;
    const result = validateHomePopup(popupDraft);
    if (!result.ok) return showToast('error', result.error);
    return persist([
      { key: HOME_POPUP_SETTING_KEY, value: JSON.stringify(result.config), label: 'Home Popup' },
      ...(dealDraft ? [
        { key: PASS_DEAL_ENABLED_KEY, value: String(dealDraft.enabled), label: 'Daily pass deal' },
        { key: PASS_DEAL_POOL_KEY, value: JSON.stringify(dealDraft.pool), label: 'Daily pass deal rotation' },
      ] : []),
    ]);
  };

  const saveInstagram = () => {
    const changes = [];
    for (const { key, name } of instagramGames) {
      const value = normalizeInstagramPost(draft[key] ?? '');
      if (value === null) return showToast('error', `Check the Instagram link for ${name}.`);
      if (value !== (settings[key] ?? '')) changes.push({ key, value, label: name + ' Instagram link' });
    }
    return changes.length ? persist(changes, () => router.refresh()) : closeModal();
  };

  const saveAssistant = () => persist([
    { key: 'assistant_release_mode', value: draft['assistant_release_mode'] ?? 'OFF', label: 'Emi Assistant Release Mode' },
  ]);

  const priceEditor = modalId === 'controller_price'
    ? { key: 'controller_price', label: 'Extra Controller Price', fallback: '0', max: 9999, unit: '/ controller / hour', multiplier: 3, preview: '3 extra controllers for 1 hour', save: saveControllerPrice }
    : modalId === 'ps5_rental_price'
    ? { key: 'ps5_rental_price_per_day', label: 'PS5 Rental Price Per Day', fallback: '1200', max: 100000, unit: '/ day', multiplier: 7, preview: '7-day rental', save: savePs5RentalPrice }
    : modalId === 'ps5_rental_controller'
    ? { key: 'ps5_rental_extra_controller', label: 'PS5 Extra Controller Per Day', fallback: '500', max: 100000, unit: '/ controller / day', multiplier: 7, preview: '1 extra controller for 7 days', save: savePs5RentalController }
    : null;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div>
      {/* Page header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Settings size={26} style={{ display: 'inline', marginRight: 10, color: 'var(--color-accent-primary)' }} />
            Settings
          </h1>
          <p className="page-subtitle">Manage pricing and cafe configuration</p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={load} id="refresh-settings-btn">
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {/* Toast notification */}
      {toast && (
        <div
          className={`alert ${toast.type === 'success' ? 'alert-success' : 'alert-error'}`}
          style={{ marginBottom: 'var(--space-lg)' }}
        >
          {toast.type === 'success' ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
          {toast.msg}
        </div>
      )}

      {loading ? (
        <div className="loading-state"><div className="spinner" />Loading settings…</div>
      ) : (
        <div className="admin-settings-shell">
          <div className="admin-settings-toolbar">
            <div className="admin-settings-search"><Search size={17} aria-hidden="true" /><input aria-label="Search settings" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search settings…" />{search && <button type="button" onClick={() => setSearch('')} aria-label="Clear settings search"><X size={15} /></button>}</div>
            <div className="admin-settings-tabs" role="group" aria-label="Settings categories">{SETTINGS_TABS.map((tab) => <button key={tab.id} type="button" aria-pressed={category === tab.id} className={category === tab.id ? 'active' : ''} onClick={() => setCategory(tab.id)}>{tab.label}</button>)}</div>
          </div>
          <div className="admin-settings-result-count">{visibleCount} setting{visibleCount === 1 ? '' : 's'}</div>
          <div className="admin-settings-grid">
          <AssistantAISettings hidden={!visible('ai_config')} />

          {/* ── Home Popup ── */}
          {visible('home_popup') && <SettingCard
            icon={<Megaphone size={20} />}
            title="Home Popup"
            description="Manage the Home announcement and today's pass deal. The deal also appears on the Passes page."
            value={popupStatus}
            badge={dailyDeal ? 'active' : undefined}
            onEdit={() => openModal('home_popup')}
          />}
          {visible('customer_features') && <SettingCard
            icon={<Eye size={20} />}
            title="Customer Features"
            description="Choose which features customers can open from the site."
            value={visibleFeatureLabels.length ? `Visible · ${visibleFeatureLabels.join(', ')}` : 'All hidden'}
            onEdit={() => openModal('customer_features')}
          />}
          {visible('psvr2_promotion') && <SettingCard
            icon={<AnnouncementIcon kind="psvr2" />}
            title="PSVR2 Promotion"
            description="Set the discount for new PlayStation VR2 bookings and walk-ins."
            value={psvr2Promotion.enabled ? `${psvr2Promotion.percent}% off` : 'Off · Regular prices'}
            badge={psvr2Promotion.enabled ? 'active' : undefined}
            onEdit={() => openModal('psvr2_promotion')}
          />}

          {/* ── Controller Price ── */}
          {visible('controller_price') && <SettingCard
            icon={<Gamepad2 size={20} />}
            title="Extra Controller Price"
            description="Charge per extra controller per booking. 1 controller is always included free."
            value={`₹${controllerPrice} / controller`}
            onEdit={() => openModal('controller_price')}
          />}

          {/* ── Venue Capacity ── */}
          {visible('venue_capacity') && <SettingCard
            icon={<Monitor size={20} />}
            title="Venue Capacity"
            description="Max concurrent bookings allowed at the same time (limited by number of TVs / screens)."
            value={`${venueCapacity} simultaneous booking${parseInt(venueCapacity) === 1 ? '' : 's'}`}
            onEdit={() => openModal('venue_capacity')}
          />}

          {/* ── Early Hours Override ── */}
          {visible('opening_boost') && <SettingCard
            icon={<Clock size={20} />}
            title="Early Hours Override"
            description="Temporarily open the venue earlier than normal hours for today only."
            value={
              specialEnabled && activeSpecial
                ? `Active — opens at ${formatPublicTimeLabel(activeSpecial.opensAt)}`
                : specialEnabled
                ? 'Enabled (pick a valid time before normal opening)'
                : 'Disabled — normal hours active'
            }
            badge={
              specialEnabled && activeSpecial ? 'active'
              : specialEnabled                 ? 'warning'
              : undefined
            }
            onEdit={() => openModal('opening_boost')}
          />}

          {/* ── Show Stations Availability ── */}
          {visible('game_instagram') && <SettingCard
            icon={<Megaphone size={20} />}
            title="Instagram links"
            description="Choose which Reel or post opens from Guess 36 and Balloon Pump."
            value={instagramGames.filter(({ key }) => normalizeInstagramPost(settings[key] ?? '')).map(game => game.name).join(' · ') || '@theemiguild profile'}
            onEdit={() => openModal('game_instagram')}
          />}

          {visible('stations_availability') && <SettingCard
            icon={<Monitor size={20} />}
            title="User Live Station Availability"
            description="Enable or disable showing the Live Station Availability timeline block on the user home page."
            value={showStationsAvailability ? 'Enabled — Visible to users' : 'Disabled — Hidden from users'}
            badge={showStationsAvailability ? 'active' : undefined}
            onEdit={() => openModal('stations_availability')}
          />}
          {visible('renewal_discount') && <SettingCard icon={<RefreshCw size={20} />} title="Hour pass renewal discount"
            description="Manage renewal discounts and everyday prices in Passes."
            value={renewalDiscountEnabled(settings[RENEWAL_DISCOUNT_ENABLED_KEY]) ? `On · ${RENEWAL_DISCOUNT_PERCENT}%` : 'Off'}
            onEdit={() => router.push('/admin/passes#hour-pass-pricing')} />}
          {visible('pass_finder') && <SettingCard icon={<Search size={20} />} title="Pass Finder"
            description="Show the cost comparison finder on the passes page."
            value={settings[PASS_FINDER_SETTING_KEY] === 'true' ? 'On' : 'Off'}
            badge={settings[PASS_FINDER_SETTING_KEY] === 'true' ? 'active' : undefined}
            onEdit={() => openModal('pass_finder')} />}

          {/* ── PS5 Rental Enabled ── */}
          {visible('ps5_rental_status') && <SettingCard
            icon={<Package size={20} />}
            title="PS5 Rental Service"
            description="Enable or disable the PS5 home rental service for users."
            value={ps5RentalStatus === 'AVAILABLE' ? 'Available — Accepting orders' : ps5RentalStatus === 'COMING_SOON' ? 'Coming Soon — Visible, not accepting orders' : 'Disabled — Hidden from homepage'}
            badge={ps5RentalStatus === 'AVAILABLE' ? 'active' : undefined}
            onEdit={() => openModal('ps5_rental_status')}
          />}

          {/* ── PS5 Rental Price ── */}
          {visible('ps5_rental_price') && <SettingCard
            icon={<Package size={20} />}
            title="PS5 Rental Price (Per Day)"
            description="Daily rental price for PS5 console with 1 controller included."
            value={`₹${ps5RentalPrice} / day`}
            onEdit={() => openModal('ps5_rental_price')}
          />}

          {/* ── PS5 Extra Controller Price ── */}
          {visible('ps5_rental_controller') && <SettingCard
            icon={<Gamepad2 size={20} />}
            title="PS5 Extra Controller (Per Day)"
            description="Additional charge per extra controller per day of rental."
            value={`₹${ps5ExtraControllerPrice} / controller / day`}
            onEdit={() => openModal('ps5_rental_controller')}
          />}

          {visible('assistant') && <SettingCard
            icon={<Bot size={20} />}
            title="Emi Assistant"
            description="Enable Emiily for all visitors. AI chat requires sign-in. Emiily is still in beta."
            value={assistantReleaseMode === 'ON' ? 'On — all visitors' : 'Off'}
            badge={assistantReleaseMode === 'ON' ? 'active' : undefined}
            onEdit={() => openModal('assistant')}
          />}
          {!visibleCount && <div className="admin-settings-empty"><Search size={26} /><strong>No matching settings</strong><span>Try another search or choose a different category.</span><button className="btn btn-ghost btn-sm" onClick={() => { setSearch(''); setCategory('all'); }}>Clear filters</button></div>}
          </div>
        </div>
      )}


      {/* ══ Modal: Venue Capacity ════════════════════════════════════════════════ */}
      {priceEditor && <Modal title={priceEditor.label} icon={<Gamepad2 size={18} />} onClose={closeModal} onSave={priceEditor.save} saving={saving}>
        <label className="form-label" htmlFor="setting-price">{priceEditor.label}</label>
        <div className="admin-price-input"><span>₹</span><input id="setting-price" className="form-input" type="number" min={0} max={priceEditor.max} value={draft[priceEditor.key] ?? priceEditor.fallback} onChange={(event) => setDraft((previous) => ({ ...previous, [priceEditor.key]: event.target.value }))} /><small>{priceEditor.unit}</small></div>
        <p className="admin-price-preview">{priceEditor.preview}: <strong>₹{(Number(draft[priceEditor.key] ?? priceEditor.fallback) * priceEditor.multiplier).toLocaleString('en-IN')}</strong></p>
      </Modal>}
      {modalId === 'venue_capacity' && (
        <Modal
          title="Venue Capacity"
          icon={<Monitor size={18} />}
          onClose={closeModal}
          onSave={saveVenueCapacity}
          saving={saving}
        >
          <div className="form-group">
            <label className="form-label" htmlFor="modal-venue-capacity">
              Max concurrent bookings
            </label>
            <p style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginBottom: 'var(--space-sm)' }}>
              How many sessions can run simultaneously (e.g. number of TVs available).
              When this limit is reached, all station slots for that time are blocked.
            </p>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                id="modal-venue-capacity"
                type="number"
                className="form-input"
                style={{ paddingRight: 110 }}
                value={draft['venue_capacity'] ?? '2'}
                min={1}
                max={100}
                onChange={(e) => setDraft((p) => ({ ...p, venue_capacity: e.target.value }))}
              />
              <span style={{ position: 'absolute', right: 14, fontSize: '0.8rem', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
                bookings
              </span>
            </div>
          </div>
        </Modal>
      )}

      {/* ══ Modal: Early Hours Override ══════════════════════════════════════ */}
      {modalId === 'opening_boost' && (
        <Modal
          title="Early Hours Override"
          icon={<Clock size={18} />}
          onClose={closeModal}
          onSave={saveOpeningBoost}
          saving={saving}
        >
          <div style={{ display: 'grid', gap: 'var(--space-lg)' }}>

            {/* Toggle row */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '14px 16px', borderRadius: 'var(--radius-md)',
              background: draftSpecialEnabled ? 'rgba(16,185,129,0.06)' : 'rgba(255,255,255,0.04)',
              border: `1px solid ${draftSpecialEnabled ? 'rgba(16,185,129,0.25)' : 'rgba(255,255,255,0.1)'}`,
              transition: 'all 0.2s',
            }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--color-text-primary)' }}>
                  {draftSpecialEnabled ? '🟢 Early opening enabled' : '⚫ Early opening disabled'}
                </div>
                <div style={{ fontSize: '0.73rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                  {draftSpecialEnabled ? 'Set the time below to open early today' : 'Venue opens at normal hours'}
                </div>
              </div>
              {/* Toggle switch */}
              <button
                type="button"
                id="opening-boost-toggle"
                onClick={() => setDraft((p) => ({
                  ...p,
                  [SPECIAL_OPENING_ENABLED_KEY]: p[SPECIAL_OPENING_ENABLED_KEY] === 'true' ? 'false' : 'true',
                  [SPECIAL_OPENING_DATE_KEY]:    indiaClock.date,
                  [SPECIAL_OPENING_TIME_KEY]:    p[SPECIAL_OPENING_TIME_KEY] ?? '11:00',
                }))}
                style={{
                  width: 48, height: 26, borderRadius: 13, flexShrink: 0,
                  background: draftSpecialEnabled ? '#10b981' : 'rgba(255,255,255,0.15)',
                  border: 'none', cursor: 'pointer', position: 'relative',
                  transition: 'background 0.2s',
                }}
                aria-label="Toggle early opening"
              >
                <span style={{
                  position: 'absolute', top: 3,
                  left: draftSpecialEnabled ? 25 : 3,
                  width: 20, height: 20, borderRadius: '50%',
                  background: 'white',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
                  transition: 'left 0.2s', display: 'block',
                }} />
              </button>
            </div>

            {/* Time picker — custom select, disabled when toggle is off */}
            <div className="form-group">
              <label
                className="form-label"
                htmlFor="modal-opening-time"
                style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: draftSpecialEnabled ? 1 : 0.4 }}
              >
                <Clock size={14} /> Opens From
              </label>
              <div style={{ position: 'relative' }}>
                <select
                  id="modal-opening-time"
                  className="form-input"
                  disabled={!draftSpecialEnabled}
                  value={draftSpecialTime}
                  onChange={(e) => setDraft((p) => ({ ...p, [SPECIAL_OPENING_TIME_KEY]: e.target.value }))}
                  style={{
                    width: '100%',
                    appearance: 'none',
                    WebkitAppearance: 'none',
                    padding: '12px 44px 12px 16px',
                    borderRadius: 'var(--radius-md)',
                    border: `1px solid ${draftSpecialEnabled ? 'rgba(108,99,255,0.35)' : 'rgba(255,255,255,0.08)'}`,
                    background: draftSpecialEnabled
                      ? 'rgba(108,99,255,0.06)'
                      : 'rgba(255,255,255,0.03)',
                    color: draftSpecialEnabled ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                    fontSize: '0.9rem',
                    fontFamily: 'Orbitron, sans-serif',
                    fontWeight: 600,
                    cursor: draftSpecialEnabled ? 'pointer' : 'not-allowed',
                    outline: 'none',
                    transition: 'border-color 0.2s, background 0.2s',
                  }}
                >
                  {Array.from({ length: 48 }, (_, i) => {
                    const totalMins = i * 30;                // 00:00 → 23:30
                    const h   = Math.floor(totalMins / 60);
                    const m   = totalMins % 60;
                    const val = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
                    const label = `${h > 12 ? h - 12 : h === 0 ? 12 : h}:${m === 0 ? '00' : '30'} ${h < 12 ? 'AM' : 'PM'}`;
                    return <option key={val} value={val}>{label}</option>;
                  })}
                </select>
                {/* Custom chevron */}
                <span style={{
                  position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)',
                  pointerEvents: 'none', opacity: draftSpecialEnabled ? 0.7 : 0.3,
                  fontSize: '0.7rem', color: 'var(--color-accent-primary)',
                }}>▼</span>
              </div>
              {!draftSpecialEnabled && (
                <p style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: 6 }}>
                  Enable the toggle above to set an early opening time.
                </p>
              )}
            </div>

            <div className={draftSpecialEnabled && draftActiveSpecial ? 'alert alert-success' : 'alert alert-info'}>
              <Clock size={16} style={{ flexShrink: 0 }} />
              <span>
                {draftSpecialEnabled
                  ? draftActiveSpecial
                    ? `Early access starts at ${formatPublicTimeLabel(draftActiveSpecial.opensAt)} today.`
                    : 'Choose a valid 30-minute time earlier than normal opening.'
                  : 'Normal public opening hours remain active.'}
              </span>
            </div>
          </div>
        </Modal>
      )}

      {modalId === 'customer_features' && (
        <Modal title="Customer Features" icon={<Eye size={18} />} onClose={closeModal} onSave={saveCustomerFeatures} saving={saving}>
          <div style={{ display: 'grid', gap: 'var(--space-sm)' }}>
            {CUSTOMER_FEATURES.map(feature => (
              <PopupSwitch key={feature} label={CUSTOMER_FEATURE_LABELS[feature]} on={draftVisibility[feature]} disabled={saving}
                onToggle={() => setDraft(previous => ({
                  ...previous,
                  [CUSTOMER_FEATURE_SETTING_KEYS[feature]]: String(!readCustomerFeatureVisibility(previous)[feature]),
                }))} />
            ))}
          </div>
        </Modal>
      )}

      {modalId === 'psvr2_promotion' && psvr2PromoDraft && (
        <Modal title="PSVR2 Promotion" icon={<AnnouncementIcon kind="psvr2" />} onClose={closeModal} onSave={savePsvr2Promotion} saving={saving}>
          <div style={{ display: 'grid', gap: 'var(--space-md)' }}>
            <PopupSwitch label="Enable PSVR2 promotion" on={psvr2PromoDraft.enabled}
              hint="Turn it off to restore the regular prices set under Stations."
              onToggle={() => setPsvr2PromoDraft({ ...psvr2PromoDraft, enabled: !psvr2PromoDraft.enabled })} />
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="psvr2-promotion-percent">Discount percentage</label>
              <input id="psvr2-promotion-percent" type="number" min={1} max={99} step={1} className="form-input"
                value={psvr2PromoDraft.percent} aria-describedby="psvr2-promotion-percent-help"
                onChange={event => setPsvr2PromoDraft({ ...psvr2PromoDraft, percent: event.target.value })} />
              <small id="psvr2-promotion-percent-help" className="form-helper">Enter a whole percentage from 1 to 99.</small>
            </div>
          </div>
        </Modal>
      )}

      {/* ══ Modal: User Live Station Availability ════════════════════════════════ */}
      {modalId === 'pass_finder' && <Modal title="Pass Finder" onClose={closeModal} saving={saving}
        onSave={() => persist([{ key: PASS_FINDER_SETTING_KEY, value: draft[PASS_FINDER_SETTING_KEY] ?? 'false', label: 'Pass Finder' }])}>
        <label><input type="checkbox" checked={draft[PASS_FINDER_SETTING_KEY] === 'true'}
          onChange={event => setDraft(previous => ({ ...previous, [PASS_FINDER_SETTING_KEY]: String(event.target.checked) }))} /> Show the finder on the passes page</label>
      </Modal>}

      {modalId === 'game_instagram' && <Modal title="Instagram links" onClose={closeModal} saving={saving} onSave={saveInstagram}>
        <p className="form-helper">Paste a public Instagram Reel or post link. Leave a field blank to open @theemiguild.</p>
        {instagramGames.map(({ key, name }) => (
          <div className="form-group" key={key}>
            <label className="form-label" htmlFor={key}>{name}</label>
            <input className="form-input" id={key} type="url" placeholder="https://www.instagram.com/reel/…"
              value={draft[key] ?? ''} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
            {normalizeInstagramPost(draft[key] ?? '') === null &&
              <small role="alert" className="form-helper">Use an HTTPS link from instagram.com with /reel/ or /p/.</small>}
          </div>
        ))}
      </Modal>}

      {modalId === 'stations_availability' && (
        <Modal
          title="User Live Station Availability"
          icon={<Monitor size={18} />}
          onClose={closeModal}
          onSave={saveStationsAvailability}
          saving={saving}
        >
          <div style={{ display: 'grid', gap: 'var(--space-lg)' }}>
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              background: 'rgba(255,255,255,0.02)', padding: '12px var(--space-md)',
              borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)',
            }}>
              <div>
                <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>Show Timeline on Home Page</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                  Visible to public customers on home page
                </div>
              </div>
              <label style={{ cursor: 'pointer', display: 'inline-block' }}>
                <input
                  type="checkbox"
                  checked={draft['show_stations_availability'] !== 'false'}
                  onChange={(e) => setDraft((p) => ({ ...p, show_stations_availability: e.target.checked ? 'true' : 'false' }))}
                  style={{ display: 'none' }}
                />
                <div style={{
                  width: 44, height: 22,
                  background: draft['show_stations_availability'] !== 'false' ? 'var(--color-accent-success)' : 'rgba(255,255,255,0.1)',
                  borderRadius: 99, position: 'relative', transition: 'background 0.2s',
                }}>
                  <div style={{
                    width: 16, height: 16, background: '#fff', borderRadius: '50%',
                    position: 'absolute', top: 3,
                    left: draft['show_stations_availability'] !== 'false' ? 25 : 3,
                    transition: 'left 0.2s',
                  }} />
                </div>
              </label>
            </div>
          </div>
        </Modal>
      )}

      {/* ══ Modal: PS5 Rental Enabled ══════════════════════════════════════════ */}
      {modalId === 'ps5_rental_status' && (
        <Modal
          title="PS5 Rental Service"
          icon={<Package size={18} />}
          onClose={closeModal}
          onSave={savePs5RentalStatus}
          saving={saving}
        >
          <div style={{ display: 'grid', gap: 'var(--space-lg)' }}>
            <div className="form-group">
              <label className="form-label" htmlFor="modal-ps5-status">Public availability</label>
              <select id="modal-ps5-status" className="form-input" value={draft['ps5_rental_status'] ?? ps5RentalStatus} onChange={(e) => setDraft((p) => ({ ...p, ps5_rental_status: e.target.value }))}>
                <option value="AVAILABLE">Available — accept orders</option>
                <option value="COMING_SOON">Coming Soon — show announcement</option>
                <option value="DISABLED">Disabled — hide from homepage</option>
              </select>
            </div>
          </div>
        </Modal>
      )}

      {modalId === 'home_popup' && popupDraft && dealDraft && (
        <Modal
          title="Home Popup"
          icon={<Megaphone size={18} />}
          onClose={closeModal}
          onSave={saveHomePopup}
          saving={saving}
          wide
        >
          <div style={{ display: 'grid', gap: 'var(--space-md)' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="popup-frequency">Popup frequency</label>
              <select id="popup-frequency" className="form-input" aria-describedby="popup-frequency-hint"
                value={popupDraft.frequency} disabled={saving}
                onChange={event => updatePopup({ frequency: event.target.value === 'every_visit' ? 'every_visit' : 'daily' })}>
                <option value="daily">Once a day</option>
                <option value="every_visit">Every Home visit</option>
              </select>
              <small id="popup-frequency-hint" className="form-helper">
                {popupDraft.frequency === 'every_visit'
                  ? 'The popup opens whenever someone returns to Home or reloads it.'
                  : 'The popup opens once per browser each day. Resets at midnight IST.'}
              </small>
            </div>
            <PopupSwitch label="Daily pass deal" on={dealDraft.enabled}
              hint={`One pass a day at a random ${DEAL_MIN_PERCENT}–${DEAL_MAX_PERCENT}% off what its hours cost at walk-in, never below its floor, ending at midnight IST. Shown first in the popup and at the top of /passes.`}
              onToggle={() => setDealDraft({ ...dealDraft, enabled: !dealDraft.enabled })} />
            <PopupSwitch label="Show announcement" on={popupDraft.enabled}
              hint="Shown after the deal slide, or on its own when there is no deal."
              onToggle={() => updatePopup({ enabled: !popupDraft.enabled })} />

            <div className="form-group" role="group" aria-labelledby="popup-preset-label" style={{ margin: 0 }}>
              <span className="form-label" id="popup-preset-label">Announcement presets</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadPopupPreset(DEFAULT_HOME_POPUP)}>
                  <AnnouncementIcon kind="gta" /> Load GTA 6
                </button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={!psvr2Preset}
                  onClick={() => { if (psvr2Preset) loadPopupPreset(psvr2Preset); }}>
                  <AnnouncementIcon kind="psvr2" /> Load PlayStation VR2
                </button>
              </div>
              <small className="form-helper">Loading a preset fills the draft. Save to apply it.{!psvr2Preset && ' Enable an active PSVR2 station with session rates to use its preset.'}</small>
            </div>

            <div className={dealPoolStyles.layout}>
              <div style={{ display: 'grid', gap: 'var(--space-md)', alignContent: 'start' }}>
                <DealPoolEditor pool={dealDraft.pool} offers={passOffers} rates={payAsYouGoRates} onChange={pool => setDealDraft({ ...dealDraft, pool })} />
                <Link className="btn btn-ghost btn-sm" href="/admin/passes#hour-pass-pricing" style={{ justifySelf: 'start' }}>Edit everyday prices</Link>

                <h3 style={{ margin: '8px 0 0', fontSize: '1rem' }}>Announcement</h3>
                <PopupField id="popup-eyebrow" label="Small tag" value={popupDraft.eyebrow} maxLength={40} onChange={(eyebrow) => updatePopup({ eyebrow })} />
                <PopupField id="popup-title" label="Title" value={popupDraft.title} maxLength={60} onChange={(title) => updatePopup({ title })} />
                <PopupField id="popup-subtitle" label="Subtitle" value={popupDraft.subtitle} maxLength={160} onChange={(subtitle) => updatePopup({ subtitle })} />
                <div className="form-group" style={{ margin: 0 }}>
                  <span className="form-label">Prices</span>
                  {popupPreview?.startingRate && <small className="form-helper">The starting price comes from the linked PSVR2 station.</small>}
                  {popupDraft.enabled && popupPreview?.config.enabled === false && <small className="form-helper">The linked PSVR2 station is unavailable. This announcement is hidden.</small>}
                  <div style={{ display: 'grid', gap: 8 }}>
                    {popupDraft.prices.map((price, index) => (
                      <div key={index} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) auto', gap: 8, alignItems: 'center' }}>
                        <input className="form-input" aria-label={`Price ${index + 1} label`} placeholder="1 hr" maxLength={20} value={price.label} onChange={(event) => updatePopupPrice(index, { label: event.target.value })} />
                        <div className="admin-price-input"><span>₹</span><input className="form-input" aria-label={`Price ${index + 1} amount`} type="number" min={0} max={100000} step={1} value={price.amount} onChange={(event) => updatePopupPrice(index, { amount: Number(event.target.value) || 0 })} /></div>
                        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove price ${index + 1}`} onClick={() => updatePopup({ prices: popupDraft.prices.filter((_, priceIndex) => priceIndex !== index) })}><Trash2 size={15} /></button>
                      </div>
                    ))}
                    {popupDraft.prices.length < HOME_POPUP_MAX_PRICES && (
                      <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => updatePopup({ prices: [...popupDraft.prices, { label: '', amount: 0 }] })}><Plus size={15} /> Add price</button>
                    )}
                  </div>
                </div>
                <PopupField id="popup-note" label="Note" value={popupDraft.note} maxLength={160} onChange={(note) => updatePopup({ note })} />
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="popup-action">Button</label>
                  <select id="popup-action" className="form-input" value={popupDraft.actionType} onChange={(event) => changePopupAction(event.target.value)}>
                    <option value="none">No button (information only)</option>
                    <option value="whatsapp">WhatsApp chat</option>
                    <option value="link">Custom link (e.g. emiguildwars.in)</option>
                  </select>
                </div>
                {popupDraft.actionType !== 'none' && <PopupField id="popup-button" label="Button label" value={popupDraft.buttonLabel} maxLength={40} onChange={(buttonLabel) => updatePopup({ buttonLabel })} />}
                {popupDraft.actionType === 'link' && <PopupField id="popup-link-url" label="Website link" value={popupDraft.linkUrl} maxLength={300} placeholder="https://emiguildwars.in" onChange={(linkUrl) => updatePopup({ linkUrl })} />}
                {popupDraft.actionType === 'whatsapp' && <>
                  <PopupField id="popup-whatsapp-number" label="WhatsApp number (country code + number, digits only)" value={popupDraft.whatsappNumber} maxLength={15} inputMode="numeric" onChange={(whatsappNumber) => updatePopup({ whatsappNumber: whatsappNumber.replace(/\D/g, '') })} />
                  <PopupField id="popup-whatsapp-message" label="WhatsApp message" value={popupDraft.whatsappMessage} maxLength={300} multiline onChange={(whatsappMessage) => updatePopup({ whatsappMessage })} />
                </>}
              </div>
              <div className={dealPoolStyles.preview}>
                <span className="form-label">Mobile preview</span>
                {popupPreview && <HomePopupCard {...popupPreview} deal={previewDeal} serverNow={Date.now()}
                  walkInRate={previewDeal && walkInRateFor(previewDeal.offer, payAsYouGoRates)} preview />}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {modalId === 'assistant' && (
        <Modal
          title="Emi Assistant"
          icon={<Bot size={18} />}
          onClose={closeModal}
          onSave={saveAssistant}
          saving={saving}
        >
          <div style={{ display: 'grid', gap: 'var(--space-lg)' }}>
            <div className="form-group">
              <label className="form-label" htmlFor="modal-assistant-mode">Release mode</label>
              <select id="modal-assistant-mode" className="form-input" value={draft['assistant_release_mode'] ?? 'OFF'} onChange={(e) => setDraft((p) => ({ ...p, assistant_release_mode: e.target.value }))}>
                <option value="OFF">Off — hidden for everyone</option>
                <option value="ON">On — all visitors (AI still requires sign-in)</option>
              </select>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ── PopupSwitch / PopupField ───────────────────────────────────────────────────
function PopupSwitch({ label, hint, on, onToggle, disabled }: { label: string; hint?: string; on: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
      padding: '12px 16px', borderRadius: 'var(--radius-md)',
      background: on ? 'rgba(16,185,129,0.06)' : 'rgba(255,255,255,0.04)',
      border: `1px solid ${on ? 'rgba(16,185,129,0.25)' : 'rgba(255,255,255,0.1)'}`,
    }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{label}: {on ? 'on' : 'off'}</div>
        {hint && <div style={{ fontSize: '0.73rem', color: 'var(--color-text-muted)', marginTop: 2 }}>{hint}</div>}
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onToggle} disabled={disabled} style={{
        width: 48, height: 26, borderRadius: 13, flexShrink: 0, border: 'none', cursor: 'pointer', position: 'relative',
        background: on ? '#10b981' : 'rgba(255,255,255,0.15)', transition: 'background 0.2s',
      }}>
        <span style={{
          position: 'absolute', top: 3, left: on ? 25 : 3, width: 20, height: 20, borderRadius: '50%',
          background: 'white', boxShadow: '0 1px 4px rgba(0,0,0,0.3)', transition: 'left 0.2s', display: 'block',
        }} />
      </button>
    </div>
  );
}

function PopupField({ id, label, value, maxLength, multiline = false, inputMode, placeholder, onChange }: {
  id: string;
  label: string;
  value: string;
  maxLength: number;
  multiline?: boolean;
  inputMode?: 'numeric';
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="form-group" style={{ margin: 0 }}>
      <label className="form-label" htmlFor={id}>{label}</label>
      {multiline
        ? <textarea id={id} className="form-input" rows={2} maxLength={maxLength} value={value} onChange={(event) => onChange(event.target.value)} />
        : <input id={id} className="form-input" maxLength={maxLength} inputMode={inputMode} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} />}
    </div>
  );
}

// ── SettingCard ────────────────────────────────────────────────────────────────
function SettingCard({
  icon, title, description, value, badge, onEdit,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  value: string;
  badge?: 'active' | 'warning';
  onEdit: () => void;
}) {
  return (
    <div className="card admin-setting-card">
      <span style={{ color: 'var(--color-accent-primary)', flexShrink: 0 }}>{icon}</span>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: 3 }}>{title}</div>
        <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', marginBottom: 8 }}>{description}</div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={{
            fontFamily: 'Orbitron, sans-serif',
            fontSize:   '0.88rem',
            fontWeight: 700,
            color:      'var(--color-text-primary)',
            background: 'rgba(108,99,255,0.08)',
            border:     '1px solid rgba(108,99,255,0.2)',
            borderRadius: 6,
            padding:    '3px 10px',
          }}>
            {value}
          </span>
          {badge === 'active' && (
            <span style={{
              fontSize: '0.7rem', fontWeight: 700, color: '#10b981',
              background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.3)',
              borderRadius: 999, padding: '2px 8px',
            }}>Active</span>
          )}
          {badge === 'warning' && (
            <span style={{
              fontSize: '0.7rem', fontWeight: 700, color: '#f59e0b',
              background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.3)',
              borderRadius: 999, padding: '2px 8px',
            }}>Check time</span>
          )}
        </div>
      </div>

      <button
        className="btn btn-ghost btn-sm"
        onClick={onEdit}
        id={`edit-setting-${title.toLowerCase().replace(/[\s/]+/g, '-')}`}
        style={{ flexShrink: 0 }}
      >
        <Edit2 size={14} /> Edit
      </button>
    </div>
  );
}

// ── Modal ──────────────────────────────────────────────────────────────────────
function Modal({
  title, icon, children, onClose, onSave, saving, wide = false,
}: {
  title:    string;
  icon?:    React.ReactNode;
  children: React.ReactNode;
  onClose:  () => void;
  onSave:   () => void;
  saving:   boolean;
  wide?: boolean;
}) {
  return (
    <AdminModalShell labelledBy="setting-editor-title" onClose={() => { if (!saving) onClose(); }} size={wide ? 'wide' : 'default'} lightweight>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-xl)' }}>
          <h2 id="setting-editor-title" style={{ fontSize: '1.1rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            {icon && <span style={{ color: 'var(--color-accent-primary)' }}>{icon}</span>}
            {title}
          </h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} disabled={saving} id="modal-x-btn" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        {children}

        {/* Footer */}
        <div style={{ display: 'flex', gap: 'var(--space-sm)', marginTop: 'var(--space-xl)' }}>
          <button
            className="btn btn-ghost"
            style={{ flex: 1 }}
            onClick={onClose}
            disabled={saving}
            id="modal-cancel-btn"
          >
            Cancel
          </button>
          <button
            className="btn btn-primary"
            style={{ flex: 1 }}
            onClick={onSave}
            disabled={saving}
            id="modal-save-btn"
          >
            <Save size={15} />
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
    </AdminModalShell>
  );
}
