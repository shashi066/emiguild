import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatRewardTicketDeadline,
  getArtifactRewardTicketDisplay,
  getBalloonRewardTicketDisplay,
  getExpeditionRewardTicketDisplay,
  getRewardTicketLastValidAt,
  getTowerRewardTicketDisplay,
} from '../../lib/reward-ticket';

test('normalizes Artifact and Tower rewards for one shared ticket card', () => {
  const artifact = getArtifactRewardTicketDisplay({
    id: 'artifact-ticket',
    rewardSnapshot: JSON.stringify({
      rewardType: 'PERCENT_DISCOUNT',
      discountPercentage: 15,
      description: '15% off a booking',
    }),
    set: { name: 'Ember Set' },
  });
  assert.deepEqual(artifact, {
    id: 'artifact-ticket',
    kind: 'discount',
    label: 'Booking Discount',
    value: '15%',
    description: '15% off a booking',
    origin: 'Ember Set',
    expiry: 'Expires end of today',
  });

  const tower = getTowerRewardTicketDisplay({
    id: 'tower-ticket',
    reward: { name: '30 Minutes Racing', type: 'RACING_TIME', value: 30 },
    expiresAt: '2030-08-22T18:30:00.000Z',
  });
  assert.equal(tower.kind, 'racing');
  assert.equal(tower.value, '30 min');
  assert.equal(tower.origin, 'Tower of Rewards');
  assert.match(tower.expiry, /^Valid until /);
  assert.equal(JSON.stringify(tower).includes('code'), false);

  const genericPass = getTowerRewardTicketDisplay({
    id: 'generic-pass-ticket',
    reward: { name: 'Weekend Pass', type: 'PASS' },
    expiresAt: '2030-08-22T18:30:00.000Z',
  });
  assert.equal(genericPass.label, 'Pass');
  assert.equal(genericPass.value, 'Weekend Pass');

  const legacyPass = getTowerRewardTicketDisplay({
    id: 'legacy-pass-ticket',
    reward: { name: 'Bronze Pass', type: 'PASS', value: 600, passType: 'BRONZE' },
    expiresAt: '2030-08-22T18:30:00.000Z',
  });
  assert.equal(legacyPass.label, 'Bronze Pass');
  assert.equal(legacyPass.value, '10 hr');
});

test('ticket deadlines show the last valid IST day instead of the next midnight', () => {
  const endsAtMidnight = '2026-12-20T18:30:00.000Z'; // 21 Dec 12:00 am IST
  assert.equal(getRewardTicketLastValidAt(endsAtMidnight).toISOString(), '2026-12-20T18:29:59.999Z');
  assert.match(formatRewardTicketDeadline(endsAtMidnight), /20 Dec, 11:59 pm/);
  assert.doesNotMatch(formatRewardTicketDeadline(endsAtMidnight), /21 Dec/);
  const midAfternoon = '2026-12-20T09:30:00.000Z'; // 20 Dec 3:00 pm IST stays as stored
  assert.equal(getRewardTicketLastValidAt(midAfternoon).toISOString(), midAfternoon);
  const tower = getTowerRewardTicketDisplay({ id: 't', expiresAt: endsAtMidnight, reward: { type: 'GAMING_TIME', value: 30, name: '30 min' } });
  const balloon = getBalloonRewardTicketDisplay({ id: 'b', minutes: 6, expiresAt: endsAtMidnight });
  assert.equal(tower.expiry, 'Valid until 20 Dec, 11:59 pm IST');
  assert.equal(balloon.expiry, 'Valid until 20 Dec, 11:59 pm IST');
  const expedition = getExpeditionRewardTicketDisplay({ id: 'e', expiresAt: endsAtMidnight, reward: { type: 'GAMING_TIME', value: 15, name: '15 min' } });
  assert.equal(expedition.expiry, 'Redeem by 20 Dec, 11:59 pm IST');
});
