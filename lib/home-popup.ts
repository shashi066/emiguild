import { z } from 'zod';
import { getPsvr2Packages, isPsvr2Station, PSVR2_PACKAGES, psvr2BookingHref, type StationBookingProfile } from './station-booking';

export const HOME_POPUP_SETTING_KEY = 'home_popup';
export const HOME_POPUP_MAX_PRICES = 6;
export const HOME_POPUP_ACTIONS = ['none', 'whatsapp', 'link'] as const;
export type HomePopupAction = (typeof HOME_POPUP_ACTIONS)[number];

/** Suggested label per action; the admin editor swaps between these when the action changes. */
export const HOME_POPUP_DEFAULT_LABELS: Record<Exclude<HomePopupAction, 'none'>, string> = {
  whatsapp: 'Pre-book on WhatsApp',
  link: 'Visit website',
};

export function isHomePopupAction(value: string): value is HomePopupAction {
  return (HOME_POPUP_ACTIONS as readonly string[]).includes(value);
}

const text = (max: number) => z.string().trim().max(max);
const POPUP_SITE_ORIGIN = 'https://emiguild.in';

/** Accepts a same-site station booking link, a domain, or a full HTTP(S) URL. */
export function normalizePopupLink(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.startsWith('/')) {
      if (!trimmed.startsWith('/book?')) return '';
      const url = new URL(trimmed, POPUP_SITE_ORIGIN);
      if (url.origin !== POPUP_SITE_ORIGIN || url.pathname !== '/book' || !url.searchParams.get('station')?.trim()) return '';
      return `${url.pathname}${url.search}${url.hash}`;
    }
    if (trimmed.startsWith('\\')) return '';
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') ? url.toString() : '';
  } catch {
    return '';
  }
}

const GTA_DEFAULTS = {
  frequency: 'daily' as const,
  enabled: true,
  eyebrow: 'Pre-bookings live',
  title: 'GTA 6',
  subtitle: 'Lock in your GTA 6 session before launch day.',
  prices: [
    { label: '1 hr', amount: 250 },
    { label: '2 hrs', amount: 450 },
    { label: '3 hrs', amount: 600 },
  ],
  note: 'Separate from regular game bookings and passes.',
  buttonLabel: HOME_POPUP_DEFAULT_LABELS.whatsapp,
  actionType: 'whatsapp' as HomePopupAction,
  whatsappNumber: '919989562474',
  whatsappMessage: 'Hi EmiGuild, I want to pre-book GTA 6.',
  linkUrl: '',
};

/**
 * The GTA announcement slide. The daily deal has its own settings (lib/pass-deal.ts); fields from older
 * saves, such as `passCards`, are ignored. Missing fields fall back to defaults.
 */
export const homePopupSchema = z.object({
  frequency: z.enum(['daily', 'every_visit']).default('daily'),
  enabled: z.boolean().default(GTA_DEFAULTS.enabled),
  eyebrow: text(40).default(GTA_DEFAULTS.eyebrow),
  title: text(60).min(1, 'Title is required.').default(GTA_DEFAULTS.title),
  subtitle: text(160).default(GTA_DEFAULTS.subtitle),
  prices: z.array(z.object({
    label: text(20).min(1, 'Every price needs a label.'),
    amount: z.number().int('Prices must be whole rupees.').min(0).max(100_000),
  })).max(HOME_POPUP_MAX_PRICES, `Up to ${HOME_POPUP_MAX_PRICES} prices.`).default(GTA_DEFAULTS.prices),
  note: text(160).default(GTA_DEFAULTS.note),
  buttonLabel: text(40).default(GTA_DEFAULTS.buttonLabel),
  actionType: z.enum(HOME_POPUP_ACTIONS).default(GTA_DEFAULTS.actionType),
  whatsappNumber: z.string().trim().default(GTA_DEFAULTS.whatsappNumber),
  whatsappMessage: text(300).default(GTA_DEFAULTS.whatsappMessage),
  linkUrl: text(300).default(GTA_DEFAULTS.linkUrl),
}).superRefine((popup, context) => {
  if (popup.actionType !== 'none' && !popup.buttonLabel) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['buttonLabel'], message: 'Button label is required.' });
  }
  if (popup.actionType === 'whatsapp' && !/^\d{10,15}$/.test(popup.whatsappNumber)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['whatsappNumber'], message: 'WhatsApp number must be 10–15 digits, country code included (e.g. 919989562474).' });
  }
  if (popup.actionType === 'link' && !normalizePopupLink(popup.linkUrl)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['linkUrl'], message: 'Enter a valid website or station booking link.' });
  }
}).transform((popup) => ({ ...popup, linkUrl: normalizePopupLink(popup.linkUrl) }));

export type HomePopupConfig = z.output<typeof homePopupSchema>;

export const DEFAULT_HOME_POPUP: HomePopupConfig = GTA_DEFAULTS;

export type HomePopupStation = StationBookingProfile & { id: string; isActive?: boolean };
type Psvr2Package = ReturnType<typeof getPsvr2Packages>[number];

function lowestPsvr2Package(station?: HomePopupStation): Psvr2Package | null {
  return getPsvr2Packages(station).reduce<Psvr2Package | null>((lowest, current) => (
    !lowest || current.price < lowest.price ? current : lowest
  ), null);
}

export function createPsvr2PopupPreset(station?: HomePopupStation): HomePopupConfig | null {
  const entryPackage = lowestPsvr2Package(station);
  if (!station || station.isActive === false || !entryPackage) return null;
  return {
    ...DEFAULT_HOME_POPUP,
    title: 'PlayStation VR2',
    eyebrow: '',
    subtitle: '',
    note: '',
    prices: [],
    actionType: 'link',
    buttonLabel: 'Book PSVR2',
    linkUrl: psvr2BookingHref(station.id, entryPackage.key),
    whatsappMessage: '',
  };
}

/** Validates a stored or submitted popup; returns the first problem as a readable message. */
export function validateHomePopup(input: unknown): { ok: true; config: HomePopupConfig } | { ok: false; error: string } {
  const result = homePopupSchema.safeParse(input);
  return result.success
    ? { ok: true, config: result.data }
    : { ok: false, error: result.error.issues[0]?.message ?? 'Invalid home popup.' };
}

/** Reads the stored setting; anything missing or invalid falls back to the default so Home never breaks. */
export function parseHomePopup(value: string | null | undefined): HomePopupConfig {
  if (!value) return DEFAULT_HOME_POPUP;
  try {
    let stored: unknown = JSON.parse(value);
    // The temporary PSVR2 campaign kept the original announcement as an archived JSON string.
    if (stored && typeof stored === 'object' && 'campaign' in stored && stored.campaign === 'psvr2') {
      stored = 'previousAnnouncement' in stored && typeof stored.previousAnnouncement === 'string'
        ? JSON.parse(stored.previousAnnouncement)
        : null;
    }
    const result = validateHomePopup(stored);
    return result.ok ? result.config : DEFAULT_HOME_POPUP;
  } catch {
    return DEFAULT_HOME_POPUP;
  }
}

export function whatsappHref(config: Pick<HomePopupConfig, 'whatsappNumber' | 'whatsappMessage'>) {
  const number = config.whatsappNumber.replace(/\D/g, '');
  const message = config.whatsappMessage.trim();
  return `https://wa.me/${number}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}

/** Where the GTA slide's button goes; null when it has no button. */
export function popupActionHref(config: HomePopupConfig): string | null {
  if (config.actionType === 'none') return null;
  if (config.actionType === 'link') return normalizePopupLink(config.linkUrl) || null;
  return whatsappHref(config);
}

export type HomePopupStartingRate = { minutes: number; price: number; regularPrice?: number; discountPercent?: number };

export function resolveHomePopup(
  config: HomePopupConfig,
  stations: HomePopupStation[],
): { config: HomePopupConfig; startingRate: HomePopupStartingRate | null } {
  const unchanged = { config, startingRate: null };
  if (!config.enabled || config.actionType !== 'link') return unchanged;
  const href = popupActionHref(config);
  if (!href) return unchanged;
  const url = new URL(href, POPUP_SITE_ORIGIN);
  const siteHost = ['emiguild.in', 'www.emiguild.in'].includes(url.hostname);
  const localHost = process.env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((!siteHost && !localHost) || url.pathname !== '/book') return unchanged;
  const stationId = url.searchParams.get('station');
  const station = stations.find(item => item.id === stationId);
  const packageKey = url.searchParams.get('package');
  const isVrLink = isPsvr2Station(station)
    || (!!stationId && (PSVR2_PACKAGES.some(pkg => pkg.key === packageKey)
      || /^(?:PlayStation\s+VR2|PSVR2)\b/i.test(config.title)));
  if (!isVrLink) return unchanged;
  const cheapest = lowestPsvr2Package(station);
  if (!cheapest || station?.isActive === false) return { ...unchanged, config: { ...config, enabled: false } };
  if (config.prices.length > 0) return unchanged;

  const { key, minutes, price, regularPrice, discountPercent } = cheapest;
  if (packageKey !== key) url.searchParams.set('package', key);
  return {
    config: { ...config, linkUrl: href.startsWith('/') ? `${url.pathname}${url.search}${url.hash}` : url.href },
    startingRate: { minutes, price, ...(regularPrice !== undefined && { regularPrice, discountPercent }) },
  };
}
