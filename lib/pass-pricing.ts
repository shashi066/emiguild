import { createHmac } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { getIstDateKey } from './armory-clock';
import type { GuildMembershipPlan } from './guild-membership';
import { HOME_POPUP_SETTING_KEY, parseHomePopup, type HomePopupConfig } from './home-popup';
import { HOUR_PASS_PRICE_KEYS } from './pass-catalog';
import {
  dealFromPick, eligibleDealOffers, parseDealEnabled, parseDealPool, pickDailyDeal,
  PASS_DEAL_DAY_PREFIX, PASS_DEAL_ENABLED_KEY, PASS_DEAL_POOL_KEY, type DailyPassDeal, type DealPick,
} from './pass-deal';
import { applyPassDeal, buildPassOffers, PASS_FINDER_SETTING_KEY, PASS_OFFER_IDS, type PassOffer, type PayAsYouGoRates } from './pass-offers';

import { RENEWAL_DISCOUNT_ENABLED_KEY } from './pass-renewal';

const PRICING_KEYS = [RENEWAL_DISCOUNT_ENABLED_KEY, HOME_POPUP_SETTING_KEY, PASS_FINDER_SETTING_KEY, PASS_DEAL_ENABLED_KEY, PASS_DEAL_POOL_KEY, 'controller_price', ...HOUR_PASS_PRICE_KEYS];

/** Keyed by the server secret, so customers cannot work out future deals from the date. */
function dayRandom(dateKey: string): [number, number] | null {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET
    ?? (process.env.NODE_ENV === 'production' ? undefined : 'local-development-only');
  if (!secret) return null;
  const digest = createHmac('sha256', secret).update(`pass-deal:${dateKey}`).digest();
  return [digest.readUInt32BE(0) / 2 ** 32, digest.readUInt32BE(4) / 2 ** 32];
}

function parsePick(value: string | undefined): DealPick | null {
  try {
    const saved = JSON.parse(value ?? 'null');
    return (PASS_OFFER_IDS as readonly string[]).includes(saved?.id) && Number.isInteger(saved.percent) && Number.isInteger(saved.price)
      ? { id: saved.id, percent: saved.percent, price: saved.price }
      : null;
  } catch {
    return null;
  }
}

/** Reads the day's pinned deal, creating it on the first request of the day. The first writer wins. */
async function todaysDeal(db: Prisma.TransactionClient, settings: Record<string, string | undefined>, offers: PassOffer[], rates: PayAsYouGoRates, now: Date, readOnly: boolean) {
  if (!parseDealEnabled(settings[PASS_DEAL_ENABLED_KEY])) return null;
  const key = `${PASS_DEAL_DAY_PREFIX}${getIstDateKey(now)}`;
  const stored = await db.setting.findUnique({ where: { key }, select: { value: true } });
  let pick = parsePick(stored?.value);
  if (!stored) {
    const random = dayRandom(getIstDateKey(now));
    pick = random && pickDailyDeal(eligibleDealOffers(parseDealPool(settings[PASS_DEAL_POOL_KEY]), offers, rates), random, rates);
    if (pick && !readOnly) {
      const offer = offers.find(candidate => candidate.id === pick!.id)!;
      const value = JSON.stringify({ ...pick, listPrice: offer.listPrice, everydayPrice: offer.everydayPrice });
      try {
        await db.setting.create({ data: { key, value, label: 'Daily pass deal' } });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
        pick = parsePick((await db.setting.findUnique({ where: { key }, select: { value: true } }))?.value);
      }
    }
  }
  return dealFromPick(pick, offers, rates, now);
}

export type PassPricing = {
  settings: Record<string, string | undefined>;
  popup: HomePopupConfig;
  deal: DailyPassDeal | null;
  /** Every offer, with today's deal price on the deal pass. */
  offers: PassOffer[];
  /** The walk-in rates the offers were compared with. */
  rates: PayAsYouGoRates;
};

/** The one place the home page, /passes, admin and checkout read prices and today's deal from. */
export async function loadPassPricing({ db, plans, rates, now = new Date(), readOnly = false }: {
  db: Prisma.TransactionClient;
  plans: GuildMembershipPlan[];
  rates: PayAsYouGoRates;
  now?: Date;
  /** Game links can preview today's promotion without pinning a price. */
  readOnly?: boolean;
}): Promise<PassPricing> {
  const rows = await db.setting.findMany({ where: { key: { in: PRICING_KEYS } }, select: { key: true, value: true } });
  const settings: Record<string, string | undefined> = Object.fromEntries(rows.map(({ key, value }) => [key, value]));
  const everyday = buildPassOffers(plans, rates, settings);
  const deal = await todaysDeal(db, settings, everyday, rates, now, readOnly);
  return {
    settings,
    popup: parseHomePopup(settings[HOME_POPUP_SETTING_KEY]),
    deal,
    offers: applyPassDeal(everyday, deal && { id: deal.id, price: deal.price, percent: deal.percent }, rates),
    rates,
  };
}
