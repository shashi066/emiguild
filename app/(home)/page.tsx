import Link from 'next/link';
import { headers } from 'next/headers';
import { HomePageReady } from '@/components/HomeLoadingBoundary';
import HeroActions from '@/components/HeroActions';
import SideQuestShowcase from '@/components/SideQuestShowcase';
import HomeVaultButton from '@/components/HomeVaultButton';
import vaultButtonStyles from '@/components/home-vault-button.module.css';
import HomepageVisitTracker from '@/components/HomepageVisitTracker';
import HomePopup from '@/components/HomePopup';
import { passSalesAvailable } from '@/lib/pass-payments/checkout';
import { HOME_POPUP_SETTING_KEY, parseHomePopup, popupActionHref, resolveHomePopup } from '@/lib/home-popup';
import { customerFeatureForHref } from '@/lib/customer-feature-visibility';
import { getCustomerFeatureVisibility } from '@/lib/customer-feature-visibility-server';
import { BALLOON_PUMP_ENABLED_KEY, isSignalRelayEnabled } from '@/lib/signal-relay-pilot';
import { loadPassPricing } from '@/lib/pass-pricing';
import { walkInRateFor } from '@/lib/pass-offers';
import { loadCachedGuildMembershipPlans, loadCachedPayAsYouGoRates } from '@/lib/public-catalog-cache';
import { StationAvailabilityBoard } from '@/components/StationAvailabilityBoard';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { ASCENSION_KEY, OLD_ASCENSION_KEY } from '@/lib/ascension-rules';
import { formatCurrency } from '@/lib/utils';
import {
  formatPublicTimeLabel, getIndiaClock, getSpecialOpeningNotice,
  PUBLIC_BOOKING_CLOSE_MINUTES, PUBLIC_WEEKDAY_OPEN_MINUTES, PUBLIC_WEEKEND_OPEN_MINUTES,
} from '@/lib/public-booking-time';
import { effectivePsvr2DiscountPercent, getPsvr2Packages, PSVR2_PROFILE, PSVR2_PROMOTION_SETTING_KEY, psvr2BookingHref } from '@/lib/station-booking';
import { loadActiveSpecialOpening } from '@/lib/special-opening-server';
import { getTowerHomePrompt } from '@/lib/tower';
import { getExtraGamePrompts } from '@/lib/game-prompts';
import { resolvePs5RentalAvailability } from '@/lib/ps5-rental';
import {
  Gamepad2,
  Glasses,
  Calendar,
  Zap,
  Shield,
  Clock,
  ChevronRight,
  Monitor,
  Wifi,
  Phone,
  MapPin,
  Instagram,
  Hammer,
  Castle,
  Target,
} from 'lucide-react';

function BalloonIcon({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M19 8c0 4-3.8 8-7 8s-7-4-7-8a7 7 0 1 1 14 0Z" fill="currentColor" fillOpacity=".22" />
    <path d="M8.5 7a4 4 0 0 1 2-2.4M12 16l-1.4 2h2.8L12 16Zm0 2c-3 2 3 3 0 5" />
  </svg>;
}

async function getStations() {
  const [regularStations, vrStations] = await Promise.all([
    prisma.station.findMany({
      where: { isActive: true, bookingProfile: { not: PSVR2_PROFILE } },
      orderBy: { position: 'asc' },
      take: 6,
    }),
    prisma.station.findMany({
      where: { bookingProfile: PSVR2_PROFILE },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    }),
  ]);
  return { regularStations, vrStations };
}

function hoursLabel(minutes: number) {
  const time = [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, '0')).join(':');
  return formatPublicTimeLabel(time);
}

async function getStats() {
  const [totalUsers, totalStations] = await Promise.all([
    prisma.user.count({ where: { role: 'USER' } }),
    prisma.station.count({ where: { isActive: true } }),
  ]);
  return { totalUsers, totalStations };
}

const STATION_ICONS: Record<number, string> = {
  1: '🖥️', 2: '💻', 3: '🎮', 4: '🕹️', 5: '⚡',
  6: '🥽', 7: '📡', 8: '🎯', 9: '🏎️', 10: '✈️',
};

const FEATURES = [
  {
    icon: Zap,
    title: 'Ultra-Fast Console',
    description: 'AMD Zen 2, 8-core CPU, RDNA 2 GPU (10.3 TFLOPS), 16GB GDDR6 RAM, high-speed SSD — built for peak performance.',
    color: 'rgba(108, 99, 255, 0.12)',
    iconColor: '#6c63ff',
  },
  {
    icon: Monitor,
    title: '4K & 144Hz Displays',
    description: 'Crystal-clear visuals with ultra-smooth refresh rates on every station.',
    color: 'rgba(0, 212, 255, 0.08)',
    iconColor: '#00d4ff',
  },
  {
    icon: Gamepad2,
    title: 'DualSense Sony Controllers',
    description: 'Experience next-gen haptic feedback and adaptive triggers with Sony DualSense controllers on every PS5 setup.',
    color: 'rgba(255, 45, 85, 0.08)',
    iconColor: '#ff2d55',
  },
  {
    icon: Wifi,
    title: 'High-Speed Internet',
    description: '1Gbps fiber connection with dedicated bandwidth per station.',
    color: 'rgba(0, 230, 118, 0.08)',
    iconColor: '#00e676',
  },
  {
    icon: Calendar,
    title: 'Easy Online Booking',
    description: 'Reserve your slot in seconds. Instant confirmation, no waiting.',
    color: 'rgba(255, 170, 0, 0.08)',
    iconColor: '#ffaa00',
  },
  {
    icon: Shield,
    title: 'Safe & Secure',
    description: 'Clean, sanitized stations with secure accounts and protected payments.',
    color: 'rgba(108, 99, 255, 0.08)',
    iconColor: '#6c63ff',
  },
];

export default async function HomePage() {
  const now = new Date();
  const sessionPromise = auth();
  const homeSettingsPromise = prisma.setting.findMany({
    where: { key: { in: [
      'show_stations_availability', 'ps5_rental_status', 'ps5_rental_enabled',
      'tower_enabled', 'armory_enabled', ASCENSION_KEY, OLD_ASCENSION_KEY, 'guess_36_mines_enabled', BALLOON_PUMP_ENABLED_KEY, HOME_POPUP_SETTING_KEY, PSVR2_PROMOTION_SETTING_KEY,
    ] } },
    select: { key: true, value: true },
  }).then(rows => Object.fromEntries(rows.map(({ key, value }) => [key, value])));
  const balloonListedPromise = homeSettingsPromise.then(settings => isSignalRelayEnabled() && settings[BALLOON_PUMP_ENABLED_KEY] !== 'false');
  const towerPromptPromise = sessionPromise.then((currentSession) => (
    currentSession?.user?.id ? getTowerHomePrompt(currentSession.user.id, now) : null
  )).catch((error) => {
    console.error('Tower homepage prompt failed:', error);
    return null;
  });
  const extraPromptsPromise = sessionPromise.then((currentSession) => (
    currentSession?.user?.id ? getExtraGamePrompts(
      currentSession.user.id, now, homeSettingsPromise, balloonListedPromise,
    ) : null
  )).catch((error) => {
    console.error('Game homepage prompts failed:', error);
    return null;
  });
  // The pass deal must never take the home page down: any failure just means no deal today.
  const pricingPromise = Promise.all([loadCachedGuildMembershipPlans(), loadCachedPayAsYouGoRates()])
    .then(([plans, rates]) => loadPassPricing({ db: prisma, plans, rates, now }))
    .catch((error) => {
      console.error('Home pass deal failed:', error);
      return null;
    });
  const [{ regularStations, vrStations }, stats, session, specialOpening, homeSettingsMap, availableTowerPrompt, extraPrompts, pricing, salesAvailable, visibility] = await Promise.all([
    getStations(),
    getStats(),
    sessionPromise,
    loadActiveSpecialOpening(now),
    homeSettingsPromise,
    towerPromptPromise,
    extraPromptsPromise,
    pricingPromise,
    passSalesAvailable(),
    getCustomerFeatureVisibility(),
  ]);
  const towerPaused = homeSettingsMap.tower_enabled === 'false';
  const towerPrompt = towerPaused && !availableTowerPrompt?.canCollect ? null : availableTowerPrompt;
  const balloonListed = await balloonListedPromise;
  const showStationsAvailability = homeSettingsMap.show_stations_availability !== 'false';
  const ps5RentalStatus = resolvePs5RentalAvailability(homeSettingsMap);
  const dailyDeal = pricing?.deal ?? null;
  const psvr2DiscountPercent = effectivePsvr2DiscountPercent(homeSettingsMap[PSVR2_PROMOTION_SETTING_KEY]);
  const pricedVrStations = vrStations.map(station => ({ ...station, psvr2DiscountPercent }));
  const popupConfig = parseHomePopup(homeSettingsMap[HOME_POPUP_SETTING_KEY]);
  const popupLink = popupConfig.enabled && popupConfig.actionType === 'link' ? popupActionHref(popupConfig) : null;
  const popupFeature = popupLink ? customerFeatureForHref(popupLink, (await headers()).get('host')) : undefined;
  const popup = resolveHomePopup(popupFeature && !visibility[popupFeature] ? { ...popupConfig, enabled: false } : popupConfig, pricedVrStations);
  const availableVrStations = pricedVrStations.filter(station => station.isActive && getPsvr2Packages(station).length);
  const stations = [...availableVrStations, ...regularStations];
  const hasVrStations = availableVrStations.length > 0;
  const indiaClock = getIndiaClock(now);
  const specialOpeningNotice = getSpecialOpeningNotice(
    specialOpening,
    indiaClock.minutes,
  );
  const towerActive = towerPrompt?.kind === 'ATTEMPT';
  const prompts = [
    { show: towerPrompt, active: towerActive, href: '/tower', Icon: Castle, name: 'Tower',
      heading: towerPaused ? 'Tower Reward Ready' : towerActive ? 'Continue Your Tower' : 'Tower Token Ready',
      hint: towerPaused ? 'Collect before time runs out.' : 'How high can you climb?',
      action: towerPaused ? 'Collect' : towerActive ? 'Resume' : 'Climb Now' },
    { show: extraPrompts?.guess36, active: !!extraPrompts?.guess36Active, href: '/guess-36', Icon: Target, name: 'Guess 36', hint: 'Find the hidden loot.', action: extraPrompts?.guess36Active ? 'Resume' : 'Play Now' },
    { show: extraPrompts?.balloon, active: !!extraPrompts?.balloonActive, href: '/balloon-pump', Icon: BalloonIcon, name: 'Balloon', hint: 'Collect before it pops.', action: extraPrompts?.balloonActive ? 'Resume' : 'Play Now' },
    { show: extraPrompts?.forge, free: extraPrompts?.forgeFree, active: false, href: '/armory', Icon: Hammer, name: 'Forge',
      heading: extraPrompts?.forgeFree ? 'Free Forge Ready' : 'Forge Token Ready', hint: 'Choose a rarity and flip three cards.', action: 'Open Forge' },
  ].filter(prompt => prompt.show).sort((a, b) => Number(b.active) - Number(a.active));
  const single = prompts.length === 1 ? prompts[0] : null;

  return (
    <>
      <HomePageReady />
      <HomepageVisitTracker />

      {/* ── HERO ─────────────────────────────────────────── */}
      <section className="hero">
        <div className="hero-bg" />
        <div className="hero-grid" />
        <div className="hero-orb hero-orb-1" />
        <div className="hero-orb hero-orb-2" />

        <div className="container">
          <div className="hero-content animate-fade-in-up" style={{ maxWidth: 680 }}>
            <div className={`hero-eyebrow-row ${vaultButtonStyles.header}${prompts.length ? ' has-tower-banner' : ''}`}>
              <div className="hero-eyebrow">
                <Zap size={14} />
                Premium Gaming Experience
              </div>


              <div className={vaultButtonStyles.mobileBell}>
                <HomeVaultButton />
              </div>
              {specialOpeningNotice && (
                <div className={`hero-opening-pill ${specialOpeningNotice.state}`}>
                  <Clock size={14} />
                  <span className="hero-opening-pill-copy">
                    <strong>{specialOpeningNotice.title}</strong>
                    <span>{specialOpeningNotice.detail}</span>
                  </span>
                </div>
              )}
            </div>

            {single && (
              <Link href={single.href} className="tower-home-banner">
                <span className="tower-home-banner-visual" aria-hidden="true"><single.Icon size={22} /></span>
                <span className="tower-home-banner-copy">
                  <strong>{single.heading ?? (single.active ? `Continue ${single.name}` : `${single.name} Token Ready`)}</strong>
                  <span>{single.hint}</span>
                </span>
                <span className="tower-home-banner-action">
                  {single.action} <ChevronRight size={17} aria-hidden="true" />
                </span>
              </Link>
            )}
            {prompts.length > 1 && (
              <nav className="home-game-prompts" aria-labelledby="ready-games-heading">
                <strong id="ready-games-heading">Ready to play</strong>
                {prompts.map(({ href, Icon, name, active, free, action }) => (
                  <Link key={href} href={href} data-resume={active || undefined}>
                    <Icon size={22} aria-hidden="true" />
                    {name}
                    {active ? <small>{action}</small> : free && <small>Free</small>}
                  </Link>
                ))}
              </nav>
            )}

            <h1 className="hero-title">
              Level Up Your
              <br />
              <span className="hero-title-gradient">Gaming Sessions</span>
            </h1>

            <HeroActions ps5RentalStatus={ps5RentalStatus} visibility={visibility} passAction={<HomePopup {...popup} deal={dailyDeal} serverNow={now.getTime()}
              walkInRate={dailyDeal && pricing ? walkInRateFor(dailyDeal.offer, pricing.rates) : null}
              purchaseMode={salesAvailable ? (session?.user?.id ? 'signed-in' : 'guest') : undefined} />} />

            <SideQuestShowcase signalRelayPilot={balloonListed} />

            <div className="hero-stats">
              <div>
                <div className="hero-stat-value">{stats.totalStations}+</div>
                <div className="hero-stat-label">Gaming Stations</div>
              </div>
              <div>
                <div className="hero-stat-value">{stats.totalUsers}+</div>
                <div className="hero-stat-label">Active Gamers</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {showStationsAvailability && <StationAvailabilityBoard mode="public" />}

      {/* ── FEATURES ─────────────────────────────────────── */}
      <section className="section" style={{ background: 'var(--color-bg-surface)' }}>
        <div className="container">
          <div className="section-header">
            <div className="section-tag">Why Choose Us</div>
            <h2 className="section-title">
              Everything You Need to{' '}
              <span className="text-gradient">Game Like a Pro</span>
            </h2>
            <p className="section-description">
              State-of-the-art equipment, blazing-fast internet, and a premium atmosphere.
              Your ultimate gaming destination.
            </p>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
              gap: 'var(--space-lg)',
            }}
          >
            {FEATURES.map((f, i) => (
              <div
                key={i}
                className="card card-hover animate-fade-in-up"
                style={{ animationDelay: `${i * 80}ms` }}
              >
                <div
                  className="stat-icon"
                  style={{
                    background: f.color,
                    marginBottom: 'var(--space-md)',
                    color: f.iconColor,
                  }}
                >
                  <f.icon size={22} />
                </div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 8 }}>
                  {f.title}
                </h3>
                <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', lineHeight: 1.6 }}>
                  {f.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── STATIONS ─────────────────────────────────────── */}
      <section className="section" id="stations">
        <div className="container">
          <div className="section-header">
            <div className="section-tag">Our Stations</div>
            <h2 className="section-title">
              Choose Your{' '}
              <span className="text-gradient">Battle Station</span>
            </h2>
            <p className="section-description">
              {hasVrStations ? 'Choose a PS5, a racing simulator, or a PlayStation VR2 session.' : 'Choose a PS5 or a racing simulator.'}
            </p>
          </div>

          <div className="stations-grid">
            {stations.map((station, i) => {
              const packages = getPsvr2Packages(station);
              const hasVrSessions = packages.length > 0;
              const description = hasVrSessions && station.description === 'Play in virtual reality with PlayStation VR2. Choose a quick trial or a longer session.'
                ? 'Play in virtual reality with PlayStation VR2.'
                : station.description;
              return (
                <div
                  key={station.id}
                  className="station-card animate-fade-in-up"
                  style={{ animationDelay: `${i * 60}ms` }}
                >
                  <div className="station-image">
                    {hasVrSessions ? <Glasses size={48} aria-hidden="true" /> : STATION_ICONS[station.position] || '🖥️'}
                  </div>
                  <div className="station-body">
                    <div className="station-name">{station.name}</div>
                    <div className="station-description">{description}</div>
                    <div className="station-specs">{station.specs}</div>
                    {hasVrSessions && <ul className="station-packages">
                      {packages.map(pkg => <li key={pkg.key}>
                        {pkg.minutes} min · {pkg.regularPrice !== undefined && <>
                          <s className="psvr2-regular-price" aria-hidden="true">{formatCurrency(pkg.regularPrice)}</s>{' '}
                          <span className="emi-sr-only">Regular price {formatCurrency(pkg.regularPrice)}, offer price </span>
                        </>}{formatCurrency(pkg.price)}
                      </li>)}
                    </ul>}
                    <div className="station-footer">
                      {!hasVrSessions && <div>
                        <div className="station-price">{formatCurrency(station.hourlyRate)}</div>
                        <div className="station-price-label">per hour</div>
                      </div>}
                      <Link href={hasVrSessions ? psvr2BookingHref(station.id) : `/book?station=${station.id}`} className="btn btn-primary btn-sm">
                        {hasVrSessions ? 'Book PSVR2' : 'Book Now'}
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ textAlign: 'center', marginTop: 'var(--space-2xl)' }}>
            <Link href="/book" className="btn btn-secondary">
              View All Stations & Book
              <ChevronRight size={16} />
            </Link>
          </div>
        </div>
      </section>

      {/* ── CTA ──────────────────────────────────────────── */}
      <section className="section">
        <div className="container">
          <div
            className="card"
            style={{
              textAlign: 'center',
              padding: 'var(--space-3xl)',
              background:
                'linear-gradient(135deg, rgba(108,99,255,0.15) 0%, rgba(0,212,255,0.08) 100%)',
              border: '1px solid rgba(108, 99, 255, 0.3)',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: '-100px',
                right: '-100px',
                width: '400px',
                height: '400px',
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(108,99,255,0.15), transparent 70%)',
                pointerEvents: 'none',
              }}
            />
            <Gamepad2
              size={56}
              style={{ color: 'var(--color-accent-primary)', marginBottom: 'var(--space-lg)' }}
            />
            <h2 className="section-title" style={{ marginBottom: 'var(--space-md)' }}>
              Ready to <span className="text-gradient">Game?</span>
            </h2>
            <p
              style={{
                color: 'var(--color-text-secondary)',
                fontSize: '1rem',
                maxWidth: '500px',
                margin: '0 auto var(--space-xl)',
              }}
            >
              Book your station right now and get gaming within minutes. No waiting in
              queues. Instant slot reservation.
            </p>
            <div className="flex justify-center gap-md flex-wrap">
              {session ? (
                <Link href="/book" className="btn btn-primary btn-lg" id="cta-book-btn">
                  <Calendar size={18} />
                  Book a Slot Now
                </Link>
              ) : (
                <Link href="/register" className="btn btn-primary btn-lg" id="cta-register-btn">
                  <UserPlus size={18} />
                  Create Account
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ── FOOTER ───────────────────────────────────────── */}
      <footer className="footer">
        <div className="container">
          <div className="footer-grid">
            <div>
              <Link href="/" className="navbar-logo" style={{ display: 'inline-flex', marginBottom: 'var(--space-md)' }}>
                <Gamepad2 size={22} />
                EmiGuild
              </Link>
              <p style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)', lineHeight: 1.7 }}>
                Your ultimate gaming destination. Premium setups, unbeatable experience.
              </p>
            </div>
            <div>
              <div style={{ fontWeight: 700, marginBottom: 'var(--space-md)', fontSize: '0.9rem' }}>Quick Links</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {[
                  ['/book', 'Book a Slot'],
                  ['/games', 'Games'],
                  ['/passes', 'Passes'],
                  ...(visibility.tournaments ? [['/tournaments', 'Tournaments']] : []),
                  ['/daily-spin', 'Guild Spin'],
                  ...(session ? [['/my-bookings', 'My Bookings']] : []),
                ].map(([href, label]) => (
                  <Link
                    key={href}
                    href={href}
                    style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)' }}
                  >
                    {label}
                  </Link>
                ))}
              </div>
            </div>  
            <div>
              <div style={{ fontWeight: 700, marginBottom: 'var(--space-md)', fontSize: '0.9rem' }}>Hours</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '0.875rem', color: 'var(--color-text-muted)' }}>
                <span>Mon–Fri: {hoursLabel(PUBLIC_WEEKDAY_OPEN_MINUTES)} – {hoursLabel(PUBLIC_BOOKING_CLOSE_MINUTES)}</span>
                <span>Sat–Sun: {hoursLabel(PUBLIC_WEEKEND_OPEN_MINUTES)} – {hoursLabel(PUBLIC_BOOKING_CLOSE_MINUTES)}</span>
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 700, marginBottom: 'var(--space-md)', fontSize: '0.9rem' }}>Contact</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <a
                  href="tel:+919989562474"
                  className="footer-map-link"
                  style={{ fontWeight: 600 }}
                >
                  <Phone size={14} style={{ marginTop: 2, flexShrink: 0 }} />
                  +91 9989562474
                </a>
                <a
                  href="https://maps.app.goo.gl/BguSp1D4LwCuX2PD9"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="footer-map-link"
                >
                  <MapPin size={14} style={{ marginTop: 2, flexShrink: 0 }} />
                  Find us on Google Maps
                </a>
                <a
                  href="https://www.instagram.com/theemiguild"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="footer-map-link"
                >
                  <Instagram size={14} style={{ marginTop: 2, flexShrink: 0 }} />
                  Instagram
                </a>
              </div>
            </div>
          </div>
          <div className="footer-bottom">
            <div className="footer-copyright">
              © {new Date().getFullYear()} EmiGuild. All rights reserved.
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}

function UserPlus({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <line x1="19" y1="8" x2="19" y2="14"/>
      <line x1="22" y1="11" x2="16" y2="11"/>
    </svg>
  );
}
