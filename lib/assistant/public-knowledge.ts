import { prisma } from '@/lib/prisma';
import { readGuildMembershipPlans } from '@/lib/guild-membership-server';
import { loadActiveSpecialOpening } from '@/lib/special-opening-server';
import { parsePs5RentalPrice, resolvePs5RentalAvailability } from '@/lib/ps5-rental';
import { PUBLIC_HELP_LINKS, PUBLIC_HELP_TOPICS, isHelpLinkVisible } from './public-help';
import { CUSTOMER_FEATURE_SETTING_KEYS, readCustomerFeatureVisibility } from '@/lib/customer-feature-visibility';
import { effectivePsvr2DiscountPercent, getPsvr2Packages, isPsvr2Station, PSVR2_PROMOTION_SETTING_KEY } from '@/lib/station-booking';

// No user/session arguments and no private tables. Never replace with page
// fetching or the broad /api/settings response, which is not a knowledge allowlist.
export async function loadPublicKnowledge() {
  const [stations, games, plans, settings, opening] = await Promise.all([
    prisma.station.findMany({ where: { isActive: true }, select: { name: true, hourlyRate: true, minDuration: true, hasControllers: true, bookingProfile: true, psvr2Rates: true }, orderBy: { position: 'asc' }, take: 50 }),
    prisma.game.findMany({ where: { isActive: true }, select: { name: true, category: true }, orderBy: { name: 'asc' }, take: 201 }),
    readGuildMembershipPlans().catch(error => {
      console.error('[assistant] Guild plan settings unavailable:', error);
      return [];
    }),
    prisma.setting.findMany({ where: { key: { in: ['armory_marketplace_enabled', 'controller_price', 'ps5_rental_status', 'ps5_rental_enabled', 'ps5_rental_price_per_day', 'ps5_rental_extra_controller', PSVR2_PROMOTION_SETTING_KEY, ...Object.values(CUSTOMER_FEATURE_SETTING_KEYS)] } }, select: { key: true, value: true } }),
    loadActiveSpecialOpening(),
  ]);
  const values = Object.fromEntries(settings.map(({ key, value }) => [key, value]));
  const controllerPrice = Number(values.controller_price ?? 0) || 0;
  const psvr2DiscountPercent = effectivePsvr2DiscountPercent(values[PSVR2_PROMOTION_SETTING_KEY]);
  const visibility = { ...readCustomerFeatureVisibility(values), marketplace: values.armory_marketplace_enabled === 'true' };
  return {
    visibility,
    topics: PUBLIC_HELP_TOPICS.filter(topic => topic.links.every(id => isHelpLinkVisible(PUBLIC_HELP_LINKS[id].href, visibility))),
    publicFacts: {
      currency: 'INR', stations: stations.map(station => isPsvr2Station(station)
        ? { name: station.name, packages: getPsvr2Packages({ ...station, psvr2DiscountPercent }).map(({ minutes, price }) => ({ minutes, price })) }
        : { name: station.name, hourlyRate: station.hourlyRate, minDuration: station.minDuration, hasControllers: station.hasControllers }),
      extraControllerPricePerHour: Number.isFinite(controllerPrice) && controllerPrice >= 0 ? controllerPrice : null,
      games: games.slice(0, 200), catalogueMayBeIncomplete: games.length > 200,
      guildPlans: plans.filter((plan) => plan.isActive).map(({ name, price, validityDays, soloDiscountPercentage, squadDiscountPercentage }) => ({ name, price, validityDays, soloDiscountPercentage, squadDiscountPercentage })),
      specialOpening: opening ? { date: opening.date, opensAt: opening.opensAt } : null,
      rental: { status: resolvePs5RentalAvailability(values), pricePerDay: parsePs5RentalPrice(values.ps5_rental_price_per_day, 1200), extraControllerPricePerDay: parsePs5RentalPrice(values.ps5_rental_extra_controller, 500) },
      guidance: 'Facts are a current snapshot, not a quote or reservation. Never infer real-time slot availability. Missing catalogue entries are not proof a game is unavailable. Hour-pass prices and event details must be checked on their pages.',
    },
  };
}
