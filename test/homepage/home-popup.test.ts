import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import {
  createPsvr2PopupPreset, DEFAULT_HOME_POPUP, normalizePopupLink, parseHomePopup, popupActionHref, resolveHomePopup, validateHomePopup,
} from '../../lib/home-popup';
import { DEFAULT_GUILD_MEMBERSHIP_PLANS } from '../../lib/guild-membership';
import { listPriceFor } from '../../lib/pass-catalog';
import {
  DEAL_MAX_PERCENT, DEAL_MIN_PERCENT, DEFAULT_DEAL_POOL, dealBase, dealFromPick, dealPriceRange, eligibleDealOffers, maxDealPercent,
  parseDealEnabled, parseDealPool, pickDailyDeal,
} from '../../lib/pass-deal';
import { applyPassDeal, applyRenewalPrices, buildPassOffers, lowestPayAsYouGoRates, passCheckoutPath, walkInRateFor, type PassOffer } from '../../lib/pass-offers';
import { inRenewalWindow, renewalPrice, renewalPrices } from '../../lib/pass-renewal';
import { loadPassPricing } from '../../lib/pass-pricing';
import { customerFeatureForHref } from '../../lib/customer-feature-visibility';

const plans = [DEFAULT_GUILD_MEMBERSHIP_PLANS.GUILD_HERO, DEFAULT_GUILD_MEMBERSHIP_PLANS.GUILD_MASTER];
const rates = { ps5: 150, racing: 300 };
const byId = (offers: PassOffer[]) => Object.fromEntries(offers.map(offer => [offer.id, offer]));
const homePopupStartingRate = (...args: Parameters<typeof resolveHomePopup>) => resolveHomePopup(...args).startingRate;

test('missing or malformed popup settings fall back to the default GTA slide', () => {
  assert.deepEqual(parseHomePopup(undefined), DEFAULT_HOME_POPUP);
  assert.deepEqual(parseHomePopup('{not json'), DEFAULT_HOME_POPUP);
  assert.deepEqual(parseHomePopup(JSON.stringify({ enabled: 'yes' })), DEFAULT_HOME_POPUP);
  assert.equal(DEFAULT_HOME_POPUP.title, 'GTA 6');
  assert.equal(validateHomePopup(DEFAULT_HOME_POPUP).ok, true);
});

test('older saves keep their GTA fields and drop retired deal fields', () => {
  const saved = parseHomePopup(JSON.stringify({ enabled: false, title: 'GTA Weekend', passCards: [{ id: 'gold' }], dealEnabled: true }));
  assert.equal(saved.title, 'GTA Weekend');
  assert.equal(saved.frequency, 'daily');
  assert.equal(validateHomePopup({ frequency: 'weekly' }).ok, false);
  assert.equal(parseHomePopup('{"frequency":"every_visit"}').frequency, 'every_visit');
  assert.equal(saved.enabled, false);
  assert.equal(Object.hasOwn(saved, 'passCards'), false);
  assert.equal(Object.hasOwn(saved, 'dealEnabled'), false);
});

test('a PSVR2 campaign restores the previous announcement or falls back to GTA defaults', () => {
  const original = {
    ...DEFAULT_HOME_POPUP,
    title: 'GTA Weekend',
    enabled: false,
    prices: [{ label: '90 min', amount: 350 }],
    whatsappMessage: 'Reserve GTA for the weekend.',
  };
  const campaign = { campaign: 'psvr2', title: 'Try PlayStation VR2', enabled: true, subtitle: '' };

  assert.deepEqual(parseHomePopup(JSON.stringify({ ...campaign, previousAnnouncement: JSON.stringify(original) })), original);
  assert.deepEqual(parseHomePopup(JSON.stringify(campaign)), DEFAULT_HOME_POPUP);
  assert.deepEqual(parseHomePopup(JSON.stringify({ ...campaign, previousAnnouncement: '{broken' })), DEFAULT_HOME_POPUP);
});

test('the GTA slide validates its button settings', () => {
  assert.equal(validateHomePopup({ ...DEFAULT_HOME_POPUP, whatsappNumber: '99895abc' }).ok, false);
  assert.equal(validateHomePopup({ ...DEFAULT_HOME_POPUP, prices: Array(7).fill({ label: 'x', amount: 1 }) }).ok, false);
  assert.equal(popupActionHref({ ...DEFAULT_HOME_POPUP, actionType: 'link', linkUrl: 'https://emiguildwars.in/' }), 'https://emiguildwars.in/');
  assert.match(popupActionHref(DEFAULT_HOME_POPUP) ?? '', /^https:\/\/wa\.me\/919989562474\?text=/);
});

test('relative station booking links remain portable while external links still require HTTP(S)', () => {
  const bookingLink = '/book?station=psvr2%20lounge&package=trial';
  assert.equal(normalizePopupLink(bookingLink), bookingLink);
  assert.equal(normalizePopupLink('emiguildwars.in'), 'https://emiguildwars.in/');
  for (const invalid of ['/book', '/book?station=', '/passes?station=psvr2', '//example.org/book?station=psvr2', '/\\example.org/book?station=psvr2', 'javascript:alert(1)']) {
    assert.equal(normalizePopupLink(invalid), '', invalid);
  }
});

test('popup destinations recognize feature URLs on the current preview host', () => {
  const host = 'emiguild-preview.vercel.app';
  const config = { ...DEFAULT_HOME_POPUP, actionType: 'link' as const, linkUrl: `https://${host}/watch-party/fixture?source=popup` };
  assert.equal(customerFeatureForHref(popupActionHref(config), host), 'watchParty');
  assert.equal(customerFeatureForHref(`https://${host}/rewards`, host.toUpperCase()), 'emicRewards');
  assert.equal(customerFeatureForHref(`https://${host}/happy-tickets`, 'different-preview.vercel.app'), undefined);
  assert.equal(customerFeatureForHref(`https://${host}.example.org/rewards`, host), undefined);
  assert.equal(customerFeatureForHref('https://external.example.org/rewards', host), undefined);
  assert.equal(customerFeatureForHref('https://emiguild.in/rewards', host), 'emicRewards');
  assert.equal(customerFeatureForHref(`https://${host}/tournaments/fixture/bracket?source=popup`, host), 'tournaments');
  assert.equal(customerFeatureForHref('/admin/tournaments', host), undefined);
  assert.equal(customerFeatureForHref('/book?station=psvr2&package=trial', host), undefined);
});

test('the PSVR2 preset uses the cheapest configured session and keeps prices live', () => {
  const headset = { id: 'psvr2 lounge', bookingProfile: 'PSVR2', psvr2Rates: JSON.stringify({ trial: 200, standard: 180, extended: 450 }) };
  const config = createPsvr2PopupPreset(headset);
  assert.ok(config);
  assert.equal(config.title, 'PlayStation VR2');
  assert.equal(config.buttonLabel, 'Book PSVR2');
  assert.equal(config.linkUrl, '/book?station=psvr2%20lounge&package=standard');
  assert.deepEqual(config.prices, []);
  assert.deepEqual(validateHomePopup(config), { ok: true, config });
  assert.equal(popupActionHref(config), config.linkUrl);
  assert.deepEqual(homePopupStartingRate(config, [headset]), { minutes: 30, price: 180 });
  const updated = { ...headset, psvr2Rates: JSON.stringify({ trial: 150, standard: 250, extended: 450 }) };
  const live = resolveHomePopup({ ...config, linkUrl: config.linkUrl + '&date=2026-12-20#slots' }, [updated]);
  assert.deepEqual(live.startingRate, { minutes: 15, price: 150 });
  assert.equal(new URL(live.config.linkUrl, 'https://emiguild.in').searchParams.get('package'), 'trial');
  assert.match(live.config.linkUrl, /&date=2026-12-20#slots$/);
  assert.equal(resolveHomePopup(config, [{ ...headset, isActive: false }]).config.enabled, false);
  assert.equal(resolveHomePopup(config, []).config.enabled, false);
  assert.equal(resolveHomePopup({ ...config, title: 'Winter headset offer' }, []).config.enabled, false);
  assert.equal(resolveHomePopup({ ...config, title: 'Station offer', linkUrl: '/book?station=screen' }, []).config.enabled, true);
  assert.equal(createPsvr2PopupPreset(), null);
  assert.equal(createPsvr2PopupPreset({ ...headset, bookingProfile: 'STANDARD' }), null);
  assert.equal(createPsvr2PopupPreset({ ...headset, psvr2Rates: '{invalid' }), null);
});

test('the popup shows the live minimum PSVR2 price with the matching session duration', () => {
  const config = { ...DEFAULT_HOME_POPUP, actionType: 'link' as const, prices: [], linkUrl: 'https://emiguild.in/book?station=psvr2&package=trial' };
  const headset = { id: 'psvr2', bookingProfile: 'PSVR2', psvr2Rates: JSON.stringify({ trial: 150, standard: 250, extended: 450 }) };
  const live = resolveHomePopup(config, [{ ...headset, psvr2DiscountPercent: 50 }]);
  assert.deepEqual(live.startingRate, {
    minutes: 15, price: 75, regularPrice: 150, discountPercent: 50,
  });
  assert.deepEqual(homePopupStartingRate(config, [{ ...headset, psvr2DiscountPercent: 20 }]), {
    minutes: 15, price: 120, regularPrice: 150, discountPercent: 20,
  });
  assert.deepEqual(homePopupStartingRate(config, [{ ...headset, psvr2DiscountPercent: 0 }]), { minutes: 15, price: 150 });
  const updated = { ...headset, psvr2Rates: JSON.stringify({ trial: 200, standard: 180, extended: 450 }) };
  assert.deepEqual(homePopupStartingRate(config, [updated]), { minutes: 30, price: 180 });
  assert.equal(homePopupStartingRate(config, [{ ...headset, id: 'different-station' }]), null);
  assert.equal(homePopupStartingRate(config, [{ ...headset, psvr2Rates: '{invalid' }]), null);
  assert.equal(homePopupStartingRate({ ...config, linkUrl: 'https://emiguild.in/games?station=psvr2' }, [headset]), null);
  assert.equal(homePopupStartingRate({ ...config, linkUrl: 'https://another-venue.example/book?station=psvr2' }, [headset]), null);
  assert.equal(homePopupStartingRate({ ...config, prices: [{ label: 'Custom', amount: 175 }] }, [headset]), null);
});

test('deal settings: missing means on with hour passes; anything unreadable means no deal', () => {
  assert.equal(parseDealEnabled(undefined), true);
  assert.equal(parseDealEnabled('false'), false);
  assert.equal(parseDealEnabled('yes'), false, 'an unreadable switch is off, never on');
  assert.deepEqual(parseDealPool(undefined), DEFAULT_DEAL_POOL);
  assert.deepEqual(DEFAULT_DEAL_POOL, ['bronze', 'silver', 'gold', 'black', 'apex'], 'memberships are not in the default rotation');
  assert.deepEqual(parseDealPool('["guild-hero","gold","nope"]'), ['gold', 'guild-hero']);
  assert.deepEqual(parseDealPool('{broken'), []);
});

test('everyday prices stay at today\'s level and sit at least 10% below a list price', () => {
  const offers = byId(buildPassOffers(plans, rates));
  const expected = { bronze: [1299, 1444], silver: [2299, 2555], gold: [2999, 3333], black: [2400, 2667], apex: [2999, 3333], 'guild-hero': [499, 555], 'guild-master': [999, 1110] };
  for (const [id, [everyday, list]] of Object.entries(expected)) {
    assert.deepEqual([offers[id].everydayPrice, offers[id].listPrice], [everyday, list], id);
    assert.ok(everyday <= list * 0.9, `${id} everyday is at least 10% below list`);
  }
  assert.equal(listPriceFor(900), 1000);
});

test('savings are whole numbers against the lowest live hourly rate, and hidden when not real', () => {
  assert.deepEqual(lowestPayAsYouGoRates([{ hourlyRate: 180, hasControllers: true }, { hourlyRate: 150, hasControllers: true }]), { ps5: 150, racing: null });
  const offers = byId(buildPassOffers(plans, rates));
  assert.deepEqual([offers.bronze.perHour, offers.bronze.savings, offers.bronze.savingsPercent], [130, 201, 13]);
  assert.equal(offers['guild-hero'].perHour, 75);
  assert.equal(byId(buildPassOffers(plans, { ps5: 120, racing: null })).bronze.savings, null);
});

test('a deal is 35–50% off the same hours at walk-in, never below ₹75/hr PS5, ₹150/hr racing, or half the list price', () => {
  const offers = byId(buildPassOffers(plans, rates));
  const expected = { bronze: 50, silver: 50, gold: 50, black: 50, apex: 50, 'guild-hero': 49, 'guild-master': 50 };
  for (const [id, percent] of Object.entries(expected)) assert.equal(maxDealPercent(offers[id], rates), percent, id);
  assert.equal(offers['guild-hero'].floorPrice, 278, 'half of ₹555 rounds up');
  assert.deepEqual([dealBase(offers.silver, rates), dealBase(offers['guild-hero'], rates)], [3000, 555], 'memberships have no hours, so they use list');
  assert.deepEqual(dealPriceRange(offers.gold, rates), [2250, 2925]);
  const everydayPerHour = (kind: string) => Math.min(...Object.values(offers).filter(offer => offer.kind === kind).map(offer => offer.perHour!));
  for (const offer of Object.values(offers)) {
    for (const random of [[0, 0], [0, 0.999999], [0.5, 0.5]] as const) {
      const deal = dealFromPick(pickDailyDeal([offer], random, rates), [offer], rates)!;
      assert.ok(deal.price >= offer.floorPrice && deal.price < offer.everydayPrice, offer.id);
      assert.ok(deal.percent >= DEAL_MIN_PERCENT && deal.percent <= DEAL_MAX_PERCENT, `${offer.id} ${deal.percent}`);
      const base = dealBase(offer, rates)!;
      assert.ok(deal.percent <= (base - deal.price) * 100 / base, `${offer.id} never overstates the cut`);
      if (offer.hours !== null) assert.ok(Math.ceil(deal.price / offer.hours) < everydayPerHour(offer.kind), `${offer.id} beats every everyday pass per hour`);
    }
  }
});

test('without a walk-in rate no hour pass can be the deal, so no cut is made up', () => {
  const offers = buildPassOffers(plans, { ps5: null, racing: null });
  assert.deepEqual(eligibleDealOffers(DEFAULT_DEAL_POOL, offers, { ps5: null, racing: null }), []);
  assert.equal(dealFromPick({ id: 'silver', percent: 42, price: 1737 }, offers, { ps5: null, racing: null })?.percent, 42, 'a stored deal keeps its cut');
});

test('a stored deal keeps its price, ends at midnight IST, and changes only its own offer', () => {
  const catalog = buildPassOffers(plans, rates);
  const now = new Date('2026-12-02T09:00:00Z');
  const deal = dealFromPick({ id: 'silver', percent: 42, price: 1737 }, catalog, rates, now)!;
  assert.deepEqual([deal.price, deal.percent, deal.listPrice, deal.everydayPrice], [1737, 42, 2555, 2299], '₹1,737 is 42% below 20 hours at ₹150');
  assert.equal(deal.endsAt, Date.parse('2026-12-02T18:30:00Z'));
  const offers = applyPassDeal(catalog, deal, rates);
  assert.deepEqual([offers[1].price, offers[1].dealPercent, offers[1].perHour, offers[1].savings], [1737, 42, 87, 1263]);
  assert.equal(offers[0], catalog[0]);
  assert.equal(byId(catalog).gold.perHour, 100, '₹2,999 / 30 hours (₹99.97) is rounded up, never down');
  assert.deepEqual([walkInRateFor(offers[1], rates), walkInRateFor(byId(catalog).apex, rates), walkInRateFor(byId(catalog)['guild-hero'], rates)], [150, 300, 150]);
  const cheaperEveryday = buildPassOffers(plans, rates, { hour_pass_price_SILVER: '1700' });
  assert.equal(dealFromPick({ id: 'silver', percent: 42, price: 1737 }, cheaperEveryday, rates, now), null, 'a deal that no longer beats everyday is hidden');
  assert.equal(dealFromPick({ id: 'gold', percent: 55, price: 2000 }, catalog, rates, now), null, 'a price below the floor is refused');
});

test('only active passes in the rotation can be the deal', () => {
  const offers = buildPassOffers([plans[0], { ...plans[1], isActive: false }], rates);
  assert.deepEqual(eligibleDealOffers(['guild-master', 'bronze'], offers, rates).map(offer => offer.id), ['bronze']);
  assert.equal(pickDailyDeal([], [0.5, 0.5], rates), null);
});

test('renewal: 10% off everyday for the same or a bigger pass of the same kind, while the old one is ending', () => {
  const now = new Date('2026-12-10T06:00:00Z');
  const day = 24 * 60 * 60 * 1000;
  const pass = (passType: string, totalHours: number, usedHours: number, endsInDays: number) =>
    ({ id: `${passType}-${endsInDays}`, passType, totalHours, usedHours, expiresAt: new Date(now.getTime() + endsInDays * day) });
  assert.equal(inRenewalWindow(pass('SILVER', 20, 2, 7), now), true, 'ends within 7 days');
  assert.equal(inRenewalWindow(pass('SILVER', 20, 2, -7), now), true, 'ended within the last 7 days');
  assert.equal(inRenewalWindow(pass('SILVER', 20, 2, 8), now), false);
  assert.equal(inRenewalWindow(pass('SILVER', 20, 17, 20), now), true, '3 hours or fewer left');
  assert.equal(inRenewalWindow(pass('SILVER', 20, 17, -8), now), false, 'long expired');

  const catalog = buildPassOffers(plans, rates);
  assert.deepEqual(['bronze', 'silver', 'gold'].map(id => renewalPrice(byId(catalog)[id])), [1169, 2069, 2699]);
  const prices = renewalPrices(catalog, [pass('SILVER', 20, 5, 3)], now);
  assert.deepEqual(Object.keys(prices), ['silver', 'gold'], 'same or more hours; never a smaller pass, never racing');
  assert.equal(prices.gold?.sourcePassId, 'SILVER-3');
  assert.deepEqual(Object.keys(renewalPrices(catalog, [pass('BLACK', 10, 0, 2)], now)), ['black', 'apex']);

  // One price cut: on deal day the cheaper of the two wins.
  const dealDay = applyPassDeal(catalog, { id: 'gold', price: 2250, percent: 50 }, rates);
  const priced = byId(applyRenewalPrices(dealDay, prices, rates));
  assert.deepEqual([priced.gold.price, priced.gold.renewal, priced.gold.dealPercent], [2250, false, 50], 'the deal is cheaper here');
  assert.deepEqual([priced.silver.price, priced.silver.renewal, priced.silver.dealPercent, priced.silver.perHour], [2069, true, null, 104]);
});

test('buy links send guests through sign-in back to the same card', () => {
  assert.equal(passCheckoutPath({ passType: 'SILVER', id: 'silver' }, true, 183000), '/passes?select=SILVER#silver');
  assert.equal(passCheckoutPath({ passType: 'SILVER', id: 'silver' }, false, 183000),
    '/login?callbackUrl=%2Fpasses%3Fselect%3DSILVER%26pay%3D1%26quote%3D183000%23silver', 'after sign-in, straight to payment at the tapped price');
});

/** Just enough of Prisma's setting table for the pricing loader, including the unique-key race. */
function memoryDb(initial: Record<string, string>) {
  const rows = new Map(Object.entries(initial));
  const db = {
    setting: {
      findMany: async ({ where }: { where: { key: { in: string[] } } }) =>
        where.key.in.filter(key => rows.has(key)).map(key => ({ key, value: rows.get(key)! })),
      findUnique: async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { value: rows.get(where.key)! } : null),
      create: async ({ data }: { data: { key: string; value: string } }) => {
        if (rows.has(data.key)) throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
        rows.set(data.key, data.value);
      },
    },
  };
  return { db: db as never, rows };
}

test('Guess 36 previews the same pass deal without pinning it', async () => {
  const store = memoryDb({});
  const input = { db: store.db, plans, rates, now: new Date('2026-12-02T03:00:00Z') };
  const preview = await loadPassPricing({ ...input, readOnly: true });
  assert.ok(preview.deal);
  assert.equal(store.rows.size, 0);
  const pinned = await loadPassPricing(input);
  assert.deepEqual(preview.deal, pinned.deal);
  assert.equal(store.rows.size, 1);
});

test('the day\'s deal is stored once with its price, survives staff edits, and keeps a history', async () => {
  const store = memoryDb({});
  const first = await loadPassPricing({ db: store.db, plans, rates, now: new Date('2026-12-02T03:00:00Z') });
  assert.ok(first.deal && DEFAULT_DEAL_POOL.includes(first.deal.id));
  const saved = JSON.parse(store.rows.get('pass_deal:2026-12-02')!);
  assert.deepEqual([saved.id, saved.price], [first.deal.id, first.deal.price]);

  store.rows.set('pass_deal_pool', JSON.stringify(['guild-hero']));
  store.rows.set(`hour_pass_price_${first.deal.offer.passType}`, String(first.deal.everydayPrice + 100));
  const evening = await loadPassPricing({ db: store.db, plans, rates, now: new Date('2026-12-02T18:00:00Z') });
  assert.deepEqual([evening.deal?.id, evening.deal?.price], [first.deal.id, first.deal.price], 'staff edits do not change today\'s deal or its price');

  const tomorrow = await loadPassPricing({ db: store.db, plans, rates, now: new Date('2026-12-02T19:00:00Z') });
  assert.equal(tomorrow.deal?.id, 'guild-hero', 'the next IST day uses the edited rotation');
  assert.ok(store.rows.has('pass_deal:2026-12-02') && store.rows.has('pass_deal:2026-12-03'), 'each day is kept');

  store.rows.set('pass_deal_enabled', 'false');
  const off = await loadPassPricing({ db: store.db, plans, rates, now: new Date('2026-12-03T08:00:00Z') });
  assert.equal(off.deal, null);
  assert.ok(off.offers.every(offer => offer.price === offer.everydayPrice));
});

test('if two first requests race, both use the deal that was stored first', async () => {
  const store = memoryDb({ 'pass_deal:2026-12-04': JSON.stringify({ id: 'black', percent: 30, price: 1866 }) });
  const originalCreate = (store.db as { setting: { create: unknown } }).setting.create;
  const raced = await loadPassPricing({ db: store.db, plans, rates, now: new Date('2026-12-04T05:00:00Z') });
  assert.deepEqual([raced.deal?.id, raced.deal?.price], ['black', 1866]);
  assert.equal((store.db as { setting: { create: unknown } }).setting.create, originalCreate);
});

test('production shows no deal without a secret, so future deals cannot be worked out', async () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = { NODE_ENV: env.NODE_ENV, AUTH_SECRET: env.AUTH_SECRET, NEXTAUTH_SECRET: env.NEXTAUTH_SECRET };
  try {
    Object.assign(env, { NODE_ENV: 'production' });
    delete env.AUTH_SECRET;
    delete env.NEXTAUTH_SECRET;
    const pricing = await loadPassPricing({ db: memoryDb({}).db, plans, rates, now: new Date('2026-12-05T05:00:00Z') });
    assert.equal(pricing.deal, null);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  }
});
