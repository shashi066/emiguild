export const CUSTOMER_FEATURE_SETTING_KEYS = {
  emicRewards: 'show_emic_rewards',
  happyTickets: 'show_happy_tickets',
  watchParty: 'show_watch_party',
  tournaments: 'show_tournaments',
} as const;

export type CustomerFeature = keyof typeof CUSTOMER_FEATURE_SETTING_KEYS;
export type CustomerFeatureVisibility = Record<CustomerFeature, boolean> & { marketplace?: boolean };

export const CUSTOMER_FEATURE_LABELS: Record<CustomerFeature, string> = {
  emicRewards: 'EMIC Rewards',
  happyTickets: 'Happy Tickets',
  watchParty: 'Watch Party',
  tournaments: 'Tournaments',
};

export function readCustomerFeatureVisibility(settings: Record<string, string | undefined>): CustomerFeatureVisibility {
  return {
    emicRewards: settings[CUSTOMER_FEATURE_SETTING_KEYS.emicRewards] === 'true',
    happyTickets: settings[CUSTOMER_FEATURE_SETTING_KEYS.happyTickets] === 'true',
    watchParty: settings[CUSTOMER_FEATURE_SETTING_KEYS.watchParty] === 'true',
    tournaments: settings[CUSTOMER_FEATURE_SETTING_KEYS.tournaments] === 'true',
  };
}

const siteOrigin = 'https://emiguild.in';
const siteHosts = new Set(['emiguild.in', 'www.emiguild.in', 'localhost', '127.0.0.1', '[::1]']);

export function customerFeatureForHref(href: string | null | undefined, servingHost?: string | null): CustomerFeature | undefined {
  if (!href) return undefined;
  try {
    const url = new URL(href, siteOrigin);
    if (!['https:', 'http:'].includes(url.protocol)) return undefined;
    if (!siteHosts.has(url.hostname) && url.host !== servingHost?.toLowerCase()) return undefined;
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, '');
    if (path === '/rewards') return 'emicRewards';
    if (path === '/happy-tickets') return 'happyTickets';
    if (path === '/watch-party' || path.startsWith('/watch-party/')) return 'watchParty';
    if (path === '/tournaments' || path.startsWith('/tournaments/')) return 'tournaments';
  } catch {
    return undefined;
  }
}

export function isCustomerFeatureHrefVisible(href: string, visibility: CustomerFeatureVisibility): boolean {
  if (href === '/armory/marketplace') return visibility.marketplace === true;
  const feature = customerFeatureForHref(href);
  return feature === undefined || visibility[feature];
}
