import { SPIN_SELECTION_KEY } from '@/lib/spin-selection';
import { BALLOON_INSTAGRAM_KEY, GUESS_INSTAGRAM_KEY, normalizeInstagramPost } from '@/lib/game-instagram';
import { requireCurrentUser, requireOrigin, rewardFailure } from '@/lib/november';
import { HAPPY_CONFIG_KEY } from '@/lib/happy-config';
import { NOVEMBER_FLAGS } from '@/lib/november';
import { MESSAGING_SETTING_KEYS, RETIRED_SPIN_SETTING_KEYS } from '@/lib/lifecycle/settings-keys';
import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { z } from 'zod';
import { PS5_RENTAL_STATUSES } from '@/lib/ps5-rental';
import { invalidateAssistantKnowledge } from '@/lib/assistant/knowledge-cache';
import { invalidateGuildMembershipPlans } from '@/lib/public-catalog-cache';
import { HOME_POPUP_SETTING_KEY, validateHomePopup } from '@/lib/home-popup';
import { lowestPayAsYouGoRates, PASS_FINDER_SETTING_KEY } from '@/lib/pass-offers';
import { hourPassFloorPrice, HOUR_PASS_PRICE_PREFIX } from '@/lib/pass-catalog';
import { isHourPassType } from '@/lib/hour-pass';
import { RENEWAL_DISCOUNT_ENABLED_KEY } from '@/lib/pass-renewal';
import { readGuildMembershipPlans } from '@/lib/guild-membership-server';
import { loadPassPricing } from '@/lib/pass-pricing';
import { PASS_DEAL_DAY_PREFIX, PASS_DEAL_ENABLED_KEY, PASS_DEAL_POOL_KEY } from '@/lib/pass-deal';
import { PASS_OFFER_IDS } from '@/lib/pass-offers';
import { isPsvr2Station, PSVR2_PROFILE, PSVR2_PROMOTION_SETTING_KEY, psvr2PromotionSchema } from '@/lib/station-booking';
import { CUSTOMER_FEATURE_SETTING_KEYS } from '@/lib/customer-feature-visibility';
import { invalidateCustomerFeatureVisibility } from '@/lib/customer-feature-visibility-server';

const visibilityKeys = new Set<string>(Object.values(CUSTOMER_FEATURE_SETTING_KEYS));

const INTERNAL_SETTING_KEYS = new Set([
  HAPPY_CONFIG_KEY, SPIN_SELECTION_KEY,
  ...NOVEMBER_FLAGS, 'legendary_pity_launched_at',
  ...MESSAGING_SETTING_KEYS, ...RETIRED_SPIN_SETTING_KEYS,
  'watch_party_economy_version',
  'tower_enabled',
  'tower_rewards',
  'tower_defaults_version',
  'tower_run_duration_seconds',
  'tower_red_cards_per_floor',
  'tower_loss_rewards_enabled',
  'guess_36_enabled',
  'guess_36_mines_enabled',
  'balloon_pump_enabled',
  'guess_36_rewards',
  'guess_36_modes',
  'emic_rewards_catalog',
  'armory_thunder_forge',
  'armory_ascension_v1',
  'armory_ascension_v2',
  'pass_online_sales_paused',
]);
/** Daily deal records (`pass_deal:YYYY-MM-DD`) are written only by the pricing loader. */
const isInternalKey = (key: string) => INTERNAL_SETTING_KEYS.has(key) || key.startsWith(PASS_DEAL_DAY_PREFIX)
  || (key.startsWith('assistant_') && key !== 'assistant_release_mode');

const updateSchema = z.array(
  z.object({
    key:   z.string().min(1),
    value: z.string(),
    label: z.string().optional(),
  })
);

function validDealPool(value: string) {
  try {
    const ids = JSON.parse(value);
    return Array.isArray(ids) && ids.every(id => (PASS_OFFER_IDS as readonly unknown[]).includes(id)) && new Set(ids).size === ids.length;
  } catch {
    return false;
  }
}

// GET — all settings with labels (admin UI)
export async function GET() {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  try { await requireCurrentUser(session.user.id, prisma, true); } catch (error) { return rewardFailure(error); }
  const [settings, stations] = await Promise.all([
    prisma.setting.findMany({
      where: {
        OR: [{ key: { not: { startsWith: 'assistant_' } } }, { key: 'assistant_release_mode' }],
        AND: [{ key: { notIn: Array.from(INTERNAL_SETTING_KEYS) } }, { key: { not: { startsWith: PASS_DEAL_DAY_PREFIX } } }],
      },
      orderBy: { key: 'asc' },
    }),
    prisma.station.findMany({
      where: { OR: [{ isActive: true }, { bookingProfile: PSVR2_PROFILE }] },
      select: { id: true, hourlyRate: true, hasControllers: true, bookingProfile: true, psvr2Rates: true, isActive: true },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    }),
  ]);
  // The home popup preview uses the same live rates and today's locked deal as the public pages.
  const payAsYouGoRates = lowestPayAsYouGoRates(stations.filter(station => station.isActive && !isPsvr2Station(station)));
  const psvr2Stations = stations.filter(isPsvr2Station)
    .map(({ id, bookingProfile, psvr2Rates, isActive }) => ({ id, bookingProfile, psvr2Rates, isActive }));
  // The preview is optional: a pricing failure (such as unreadable plan settings) must not lock staff out of Settings.
  const deal = await readGuildMembershipPlans()
    .then(plans => loadPassPricing({ db: prisma, plans, rates: payAsYouGoRates }))
    .then(pricing => pricing.deal)
    .catch((error) => {
      console.error('[admin/settings] Daily deal preview failed:', error);
      return null;
    });
  return NextResponse.json({ settings, payAsYouGoRates, psvr2Stations, dailyDeal: deal && { id: deal.id, price: deal.price, percent: deal.percent, listPrice: deal.listPrice, endsAt: deal.endsAt } });
}

// PUT — upsert one or more settings
export async function PUT(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try { requireOrigin(req); await requireCurrentUser(session.user.id, prisma, true); } catch (error) { return rewardFailure(error); }
  const body = await req.json();
  const result = updateSchema.safeParse(body);
  if (!result.success) {
    return NextResponse.json({ error: 'Invalid data', issues: result.error.issues }, { status: 400 });
  }
  if (result.data.some((setting) => isInternalKey(setting.key))) {
    return NextResponse.json({ error: 'Internal settings cannot be edited.' }, { status: 400 });
  }
  const updatesVisibility = result.data.some(setting => visibilityKeys.has(setting.key));
  const updatesInstagram = result.data.some(({ key }) => key === GUESS_INSTAGRAM_KEY || key === BALLOON_INSTAGRAM_KEY);
  const atomic = updatesVisibility || updatesInstagram || result.data.some(({ key }) => key === RENEWAL_DISCOUNT_ENABLED_KEY);
  if (atomic && new Set(result.data.map(setting => setting.key)).size !== result.data.length) {
    return NextResponse.json({ error: 'Send one value per setting.' }, { status: 400 });
  }
  for (const setting of result.data) {
    if (setting.key === RENEWAL_DISCOUNT_ENABLED_KEY && setting.value !== 'true' && setting.value !== 'false') {
      return NextResponse.json({ error: 'The renewal discount must be on or off.' }, { status: 400 });
    }
    if (setting.key === GUESS_INSTAGRAM_KEY || setting.key === BALLOON_INSTAGRAM_KEY) {
      const value = normalizeInstagramPost(setting.value);
      if (value === null) return NextResponse.json({ error: 'Enter an Instagram Reel or post link, or leave it blank.' }, { status: 400 });
      setting.value = value;
    }
    if (visibilityKeys.has(setting.key) && setting.value !== 'true' && setting.value !== 'false') {
      return NextResponse.json({ error: 'Customer feature visibility must be on or off.' }, { status: 400 });
    }
    if (setting.key.startsWith(HOUR_PASS_PRICE_PREFIX)) {
      const type = setting.key.slice(HOUR_PASS_PRICE_PREFIX.length);
      const price = Number(setting.value);
      if (!isHourPassType(type) || !/^\d+$/.test(setting.value) || price < hourPassFloorPrice(type) || price > 100_000) {
        return NextResponse.json({ error: `Enter a whole-rupee everyday price of at least ₹${isHourPassType(type) ? hourPassFloorPrice(type) : 0} (the per-hour floor).` }, { status: 400 });
      }
    }
    if (setting.key === PASS_DEAL_ENABLED_KEY && setting.value !== 'true' && setting.value !== 'false') {
      return NextResponse.json({ error: 'The daily deal must be on or off.' }, { status: 400 });
    }
    if (setting.key === PASS_DEAL_POOL_KEY && !validDealPool(setting.value)) {
      return NextResponse.json({ error: 'The deal rotation must be a list of known passes.' }, { status: 400 });
    }
    if (setting.key === PASS_FINDER_SETTING_KEY && setting.value !== 'true' && setting.value !== 'false') {
      return NextResponse.json({ error: 'Pass Finder must be on or off.' }, { status: 400 });
    }
    if (setting.key === 'daily_spin_reset_hour' && (!/^\d{1,2}$/.test(setting.value) || Number(setting.value) > 23)) {
      return NextResponse.json({ error: 'Spin reset hour must be a whole IST hour from 0 to 23.' }, { status: 400 });
    }
    if (setting.key === 'assistant_release_mode' && !['OFF', 'ON'].includes(setting.value)) {
      return NextResponse.json({ error: 'Assistant release mode must be OFF or ON.' }, { status: 400 });
    }
    if (setting.key === 'ps5_rental_status' && !PS5_RENTAL_STATUSES.includes(setting.value as (typeof PS5_RENTAL_STATUSES)[number])) {
      return NextResponse.json({ error: 'Invalid PS5 rental status.' }, { status: 400 });
    }
    if (setting.key === 'ps5_rental_price_per_day' || setting.key === 'ps5_rental_extra_controller') {
      const price = Number(setting.value);
      if (!Number.isSafeInteger(price) || price < 0 || price > 100_000) {
        return NextResponse.json({ error: 'PS5 rental prices must be whole numbers from 0 to 100,000.' }, { status: 400 });
      }
    }
    if (setting.key === PSVR2_PROMOTION_SETTING_KEY) {
      let parsed: unknown;
      try { parsed = JSON.parse(setting.value); } catch { parsed = null; }
      const result = psvr2PromotionSchema.safeParse(parsed);
      if (!result.success) {
        return NextResponse.json({ error: 'Set the PSVR2 promotion on or off and enter a whole discount percentage from 1 to 99.' }, { status: 400 });
      }
      setting.value = JSON.stringify(result.data);
    }
    if (setting.key === HOME_POPUP_SETTING_KEY) {
      let parsed: unknown;
      try { parsed = JSON.parse(setting.value); } catch { parsed = null; }
      const popup = validateHomePopup(parsed);
      if (!popup.ok) return NextResponse.json({ error: `Home popup: ${popup.error}` }, { status: 400 });
      setting.value = JSON.stringify(popup.config);
    }
  }

  const saveSettings = (db: Pick<Prisma.TransactionClient, 'setting'>) => Promise.all(
    result.data.map(s =>
      db.setting.upsert({
        where: { key: s.key },
        update: { value: s.value, ...(s.label ? { label: s.label } : {}) },
        create: { key: s.key, value: s.value, label: s.label },
      })
    )
  );
  let updated;
  try {
    updated = atomic && result.data.length > 1
      ? await prisma.$transaction(saveSettings)
      : await saveSettings(prisma);
  } catch (error) {
    return rewardFailure(error);
  }

  invalidateAssistantKnowledge();
  if (updatesVisibility) invalidateCustomerFeatureVisibility();
  if (result.data.some((setting) => setting.key === 'guild_membership_plans')) invalidateGuildMembershipPlans();
  return NextResponse.json({ settings: updated });
}
