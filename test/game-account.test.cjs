const assert = require('node:assert/strict');
const test = require('node:test');
const { checkGameAccount } = require('../lib/game-account');

const owner = 'fixture';
const request = (method, expected) => new Request('http://localhost/', {
  method, headers: expected === undefined ? {} : { 'X-Expected-User-Id': expected },
});

test('matching owner is allowed and legacy reads remain compatible', () => {
  assert.equal(checkGameAccount(request('POST', owner), owner), null);
  assert.equal(checkGameAccount(request('GET'), owner, true), null);
  assert.equal(checkGameAccount(request('GET', owner), owner, true), null);
});

test('all game routes reject a stale owner before reading or mutating game state', async t => {
  let session = null;
  for (const [path, stub] of [
    ['../auth', { auth: async () => session }],
    ['../lib/signal-relay-pilot', { isSignalRelayEnabled: () => true }],
  ]) {
    require(path);
    const mod = require.cache[require.resolve(path)];
    const original = mod.exports;
    mod.exports = { ...original, ...stub };
    t.after(() => { mod.exports = original; });
  }
  const actions = [
    'armory/forge',
    'tower/start', 'tower/pick', 'tower/continue', 'tower/claim', 'tower/review-token',
    'guess-36/reveal', 'guess-36/collect', 'guess-36/review-token',
    'signal-relay', 'signal-relay/review-token',
  ];
  for (const path of actions) {
    const { POST } = require('../app/api/' + path + '/route');
    session = null;
    assert.equal((await POST(request('POST', owner))).status, 401, path);
    session = { user: { id: owner } };
    for (const expected of [undefined, 'previous']) {
      const res = await POST(request('POST', expected));
      assert.equal(res.status, 409, path);
      assert.equal((await res.json()).code, 'ACCOUNT_CHANGED', path);
      assert.match(res.headers.get('cache-control'), /no-store/);
    }
  }
  for (const path of ['armory', 'tower/current', 'guess-36/current', 'signal-relay']) {
    const { GET } = require('../app/api/' + path + '/route');
    assert.equal((await GET(request('GET', 'previous'))).status, 409, path);
  }
});
