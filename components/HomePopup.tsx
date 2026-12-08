'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ArrowRight, Award, ExternalLink, Gamepad2, MessageCircle, Phone, X } from 'lucide-react';
import { AdminModalShell } from '@/components/admin/AdminModalShell';
import { DailyPassDealCard } from '@/components/DailyPassDealCard';
import { useHomeRevealed } from '@/components/HomeLoadingBoundary';
import HeroButton from '@/components/HeroButton';
import Psvr2Icon from '@/components/Psvr2Icon';
import { CAFE_PHONE_HREF } from '@/lib/cafe-contact';
import { popupActionHref, type HomePopupConfig, type HomePopupStartingRate } from '@/lib/home-popup';
import type { DailyPassDeal } from '@/lib/pass-deal';
import { passCheckoutPath, rememberPassAutoPay } from '@/lib/pass-offers';
import { openPassPayment } from '@/lib/pass-payments/open-payment';
import { PSVR2_DECEMBER_DISCOUNT_PERCENT } from '@/lib/station-booking';
import { formatCurrency } from '@/lib/utils';
import theme from './pass-theme.module.css';
import styles from './home-popup.module.css';

const OPEN_DELAY_MS = 400;
export type PromoPurchaseMode = 'guest' | 'signed-in';

type PopupContent = {
  config: HomePopupConfig;
  startingRate?: HomePopupStartingRate | null;
  refreshAt?: number;
  deal: DailyPassDeal | null;
  /** The walk-in hourly rate the deal is compared with. */
  walkInRate: number | null;
  serverNow: number;
  purchaseMode?: PromoPurchaseMode;
};

/** Opens on every home visit (founder decision, 2 Dec 2026); the hero button reopens it. */
export default function HomePopup(props: PopupContent) {
  const router = useRouter();
  const revealed = useHomeRevealed();
  const [open, setOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const titleId = useId();
  const enabled = props.deal !== null || props.config.enabled;
  const { serverNow, refreshAt } = props;

  useEffect(() => {
    if (refreshAt === undefined) return;
    const boundary = refreshAt;
    const offset = serverNow - Date.now();
    let timer: number | undefined;
    let refreshed = false;
    function schedule() {
      window.clearTimeout(timer);
      const remaining = boundary - (Date.now() + offset);
      if (remaining > 0) {
        // Browsers cap a single timeout at roughly 25 days.
        timer = window.setTimeout(schedule, Math.min(remaining + 1000, 2_147_483_647));
      } else if (!refreshed) {
        refreshed = true;
        router.refresh();
      }
    }
    const restored = (event: PageTransitionEvent) => { if (event.persisted) schedule(); };
    schedule();
    window.addEventListener('pageshow', restored);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pageshow', restored);
    };
  }, [refreshAt, router, serverNow]);

  useEffect(() => {
    if (!enabled || !revealed || dismissed) {
      setOpen(false);
      return;
    }
    const timer = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, revealed, dismissed]);

  const close = () => {
    setDismissed(true);
    setOpen(false);
    setManualOpen(false);
  };

  return <>
    {/* With no deal the button goes to /passes; the GTA slide still opens by itself. */}
    <HeroButton label={props.deal ? "Today's Pass Deal" : 'Monthly Passes'} icon={Award} variant="pass"
      href={props.deal ? undefined : '/passes'} onClick={props.deal ? () => setManualOpen(true) : undefined} />
    {enabled && (manualOpen || (revealed && open)) && createPortal(<AdminModalShell onClose={close} labelledBy={titleId} lightweight
      dialogClassName={`${styles.dialog} ${props.deal ? styles.wideDialog : ''}`}>
      <HomePopupCard {...props} titleId={titleId} onClose={close} />
    </AdminModalShell>, document.body)}
  </>;
}

/** The popup body; the admin settings page renders it as a preview. */
export function HomePopupCard({ config, startingRate, deal, walkInRate, serverNow, purchaseMode, titleId, onClose, preview = false }: PopupContent & {
  titleId?: string;
  onClose?: () => void;
  preview?: boolean;
}) {
  const ownId = useId();
  const dealTitleId = `${ownId}-deal`;
  const gtaTitleId = `${ownId}-gta`;
  const showGta = config.enabled;
  const carousel = deal !== null && showGta;
  const cardClose = carousel ? undefined : onClose;

  if (!deal && !showGta) return <p className={styles.empty}>Turn on the announcement or add an eligible pass to preview the popup.</p>;

  const dealSlide = deal && <div className={`${theme.theme} ${styles.dealSlide}`} data-closable={cardClose ? true : undefined}>
    {cardClose && <CloseButton onClose={cardClose} className={styles.dealClose} />}
    <DailyPassDealCard deal={deal} walkInRate={walkInRate} titleId={carousel ? dealTitleId : titleId ?? dealTitleId}
      serverNow={serverNow} popup preview={preview} action={<DealActions deal={deal} purchaseMode={purchaseMode} preview={preview} />}
      more={!preview && <a href="/passes">See all passes</a>} />
  </div>;
  const gtaSlide = showGta && <GtaCard config={config} startingRate={startingRate} titleId={carousel ? gtaTitleId : titleId ?? gtaTitleId} onClose={cardClose} preview={preview} />;

  if (!carousel) return dealSlide || gtaSlide;
  return <PopupCarousel titleId={titleId} onClose={onClose} slides={[
    { key: 'deal', label: "Today's deal", titleId: dealTitleId, content: dealSlide },
    { key: 'gta', label: config.title || 'Announcement', titleId: gtaTitleId, content: gtaSlide },
  ]} />;
}

/** Signed in, Buy opens Razorpay in one tap; if the server needs the customer to look first, /passes explains why. */
function DealActions({ deal, purchaseMode, preview }: { deal: DailyPassDeal; purchaseMode?: PromoPurchaseMode; preview: boolean }) {
  const [opening, setOpening] = useState(false);
  // Coming Back from Razorpay restores this page from memory; the button must be tappable again.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) setOpening(false); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, []);
  const { offer, price } = deal;
  const label = `Buy ${offer.name} · ${formatCurrency(price)}`;
  if (preview) return <span className="btn btn-primary" aria-hidden="true">{label} <ArrowRight size={16} /></span>;
  const href = purchaseMode && passCheckoutPath(offer, purchaseMode === 'signed-in', price * 100);
  async function buyNow(event: MouseEvent<HTMLAnchorElement>) {
    if (purchaseMode === 'guest') rememberPassAutoPay(offer.passType, price * 100);
    if (purchaseMode !== 'signed-in' || opening) return;
    event.preventDefault();
    setOpening(true);
    if (!await openPassPayment({ passType: offer.passType, amountPaise: price * 100 })) window.location.assign(href!);
  }
  return <>
    {purchaseMode
      ? <a className="btn btn-primary" href={href!} onClick={buyNow} aria-busy={opening || undefined}>
        {opening ? 'Opening payment…' : <>{label} <ArrowRight size={16} aria-hidden="true" /></>}
      </a>
      : <a className="btn btn-primary" href={CAFE_PHONE_HREF}><Phone size={16} aria-hidden="true" /> Call to buy · {formatCurrency(price)}</a>}
  </>;
}

function CloseButton({ onClose, className = '' }: { onClose: () => void; className?: string }) {
  return <button type="button" className={`${styles.close} ${className}`} onClick={onClose} aria-label="Close announcement">
    <X size={18} aria-hidden="true" />
  </button>;
}

export function AnnouncementIcon({ kind }: { kind: 'gta' | 'psvr2' }) {
  return <span className={styles.announcementIcon} data-announcement-icon={kind} aria-hidden="true">
    {kind === 'gta' ? <Gamepad2 size={18} /> : <Psvr2Icon />}
  </span>;
}

/** The announcement card also shows the live starting price when linked to PSVR2 booking. */
function GtaCard({ config, startingRate, titleId, onClose, preview }: {
  config: HomePopupConfig; startingRate?: HomePopupStartingRate | null; titleId: string; onClose?: () => void; preview: boolean;
}) {
  const [touchPressed, setTouchPressed] = useState(false);
  const href = popupActionHref(config);
  const subtitle = startingRate && config.subtitle === '15, 30 or 60 minutes' ? '' : config.subtitle;
  const icon = startingRate || /^(?:PlayStation\s+VR2|PSVR2)\b/i.test(config.title) ? 'psvr2'
    : /^GTA\s+(?:6|VI)\b/i.test(config.title) ? 'gta' : null;
  const note = icon === 'psvr2' && config.note === 'December 2026 offer' ? '' : config.note;
  const regularPrice = startingRate?.regularPrice;
  const stopPress = () => setTouchPressed(false);
  return <div className={`${styles.card} ${startingRate ? styles.vrCard : ''} ${preview ? styles.preview : ''}`}>
    {onClose && <CloseButton onClose={onClose} />}
    {config.eyebrow && <span className={styles.eyebrow}><span className={styles.dot} aria-hidden="true" />{config.eyebrow}</span>}
    <h2 id={titleId} className={`${styles.title} ${icon ? styles.titleWithIcon : ''}`}>
      {icon && <AnnouncementIcon kind={icon} />}
      <span>{config.title}</span>
    </h2>
    {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
    {startingRate && <p className={styles.startingRate}>
      <span>Starts from</span>{' '}
      <span className={styles.startingPrices}>
        {regularPrice !== undefined && <s aria-hidden="true">{formatCurrency(regularPrice)}</s>}
        <strong>{formatCurrency(startingRate.price)}</strong>
      </span>{' '}
      <span className={styles.startingDuration}>for {startingRate.minutes} min</span>
      {regularPrice !== undefined && <>
        <span className="emi-sr-only">Regular price {formatCurrency(regularPrice)}.</span>
        <span className={styles.discountLabel}>{PSVR2_DECEMBER_DISCOUNT_PERCENT}% off this December</span>
      </>}
    </p>}
    {config.prices.length > 0 && <ul className={styles.prices} data-wide-prices={config.prices.some(price => price.amount >= 1000) || undefined} aria-label="Prices">
      {config.prices.map((price, index) => <li key={`${price.label}-${index}`} className={styles.price}>
        <span className={styles.priceLabel}>{price.label}</span>
        <strong className={styles.priceAmount}>{formatCurrency(price.amount)}</strong>
      </li>)}
    </ul>}
    {note && <p className={styles.note}>{note}</p>}
    {href && <a
      className={`${styles.action} ${config.actionType === 'link' ? styles.linkAction : ''}`}
      data-touch-pressed={touchPressed || undefined}
      onPointerDown={startingRate ? event => {
        if (event.pointerType === 'touch') setTouchPressed(true);
      } : undefined}
      onPointerUp={startingRate ? stopPress : undefined}
      onPointerCancel={startingRate ? stopPress : undefined}
      onLostPointerCapture={startingRate ? stopPress : undefined}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      tabIndex={preview ? -1 : undefined}
    >
      {config.actionType === 'link' ? <ExternalLink size={18} aria-hidden="true" /> : <MessageCircle size={18} aria-hidden="true" />}
      {config.buttonLabel}
    </a>}
  </div>;
}

/** Swipe, the tabs or the arrow keys move between slides. Both slides share one size, so swiping never resizes the popup. */
function PopupCarousel({ slides, titleId, onClose }: {
  slides: { key: string; label: string; titleId: string; content: ReactNode }[];
  titleId?: string;
  onClose?: () => void;
}) {
  const baseId = useId();
  const trackRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(0);
  // While a tab click scrolls the track, scroll events report the slide being passed, not the target.
  const scrollingTo = useRef<number | null>(null);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const sync = () => {
      if (!track.clientWidth || scrollingTo.current !== null) return;
      setActive(Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / track.clientWidth))));
    };
    const settled = () => { scrollingTo.current = null; sync(); };
    track.addEventListener('scroll', sync, { passive: true });
    track.addEventListener('scrollend', settled);
    return () => {
      track.removeEventListener('scroll', sync);
      track.removeEventListener('scrollend', settled);
    };
  }, [slides.length]);

  function goTo(index: number, focusTab = false) {
    const next = (index + slides.length) % slides.length;
    const track = trackRef.current;
    if (track) {
      scrollingTo.current = next;
      // Browsers without scrollend fall back to a timer.
      window.setTimeout(() => { if (scrollingTo.current === next) scrollingTo.current = null; }, 800);
      track.scrollTo({ left: next * track.clientWidth });
    }
    setActive(next);
    if (focusTab) tabRefs.current[next]?.focus();
  }

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      goTo(active + (event.key === 'ArrowRight' ? 1 : -1), true);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      goTo(event.key === 'Home' ? 0 : slides.length - 1, true);
    }
  }

  return <div className={styles.carousel}>
    {/* Names the dialog after both slides; each slide keeps its own heading. */}
    {titleId && <span id={titleId} className="emi-sr-only">{slides.map(slide => slide.label).join(' and ')}</span>}
    <div className={styles.carouselBar}>
      <div className={styles.tabs} role="tablist" aria-label="Announcements" onKeyDown={onTabKey}>
        {slides.map((slide, index) => <button
          key={slide.key}
          ref={element => { tabRefs.current[index] = element; }}
          type="button"
          role="tab"
          id={`${baseId}-tab-${slide.key}`}
          aria-controls={`${baseId}-slide-${slide.key}`}
          aria-selected={index === active}
          tabIndex={index === active ? 0 : -1}
          onClick={() => goTo(index)}
        >{slide.label}</button>)}
      </div>
      {onClose && <CloseButton onClose={onClose} className={styles.barClose} />}
    </div>
    <div ref={trackRef} className={styles.track}>
      {slides.map((slide, index) => <div
        key={slide.key}
        id={`${baseId}-slide-${slide.key}`}
        role="tabpanel"
        aria-labelledby={slide.titleId}
        className={styles.slide}
        data-slide={slide.key}
        inert={index !== active}
      >{slide.content}</div>)}
    </div>
    <p className={styles.swipeHint} aria-hidden="true">
      {active === 0 ? `Swipe for ${slides[1].label} →` : `← Back to ${slides[0].label.toLowerCase()}`}
    </p>
  </div>;
}
