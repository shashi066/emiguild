import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeGuildMembershipPlans } from '../../lib/guild-membership';
import { findPassPlan } from '../../lib/pass-finder';
import { buildPassOffers } from '../../lib/pass-offers';

const rates = { ps5: 150, racing: 300 };
const offers = buildPassOffers(normalizeGuildMembershipPlans(null), rates);
const common = { offers, rates, controllerPrice: 30, weekdayShare: 1 };

test('solo estimates include the full membership fee before recommending Hero', () => {
  assert.equal(findPassPlan({ ...common, station: 'solo', hours: 6 })?.id, null);
  assert.deepEqual(findPassPlan({ ...common, station: 'solo', hours: 7 }), { id: 'guild-hero', name: 'Guild Hero', cost: 1024 });
});

test('weekend hours stay outside hour passes and racing is outside memberships', () => {
  assert.equal(findPassPlan({ ...common, station: 'racing', hours: 15 })?.id, 'apex');
  assert.equal(findPassPlan({ ...common, station: 'racing', hours: 15, weekdayShare: 0 })?.id, null);
  assert.equal(findPassPlan({ ...common, station: 'duo', hours: 20 })?.id, 'guild-master');
  assert.equal(findPassPlan({ ...common, station: 'solo', hours: 20, rates: { ps5: null, racing: 300 } }), null);
});
