const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');

// Exercise the real handlers, plan reader and cache wrappers without a database or Next server.
async function loadFixture(t) {
  const state = {
    session: { user: { id: 'catalog-admin', role: 'ADMIN' } },
    settings: new Map([['guild_membership_plans', JSON.stringify({ GUILD_HERO: { price: 599 } })]]),
    cached: new Map(), invalidations: [], planReads: 0, gameReads: 0,
    failPlanReads: 0, failGameReads: 0, failGameWrites: false,
    failSettingWrite: null,
    games: [{ id: 'game-1', name: 'Test game', category: 'Single-Player Adventures', isActive: true }],
  };
  globalThis.__catalogFixture = state;
  t.after(() => { delete globalThis.__catalogFixture; });
  const mocks = {
    '@/auth': 'export const auth=async()=>globalThis.__catalogFixture.session;',
    '@/lib/prisma': `export const prisma={
      $transaction:async(work)=>{const state=globalThis.__catalogFixture, before=new Map(state.settings);
        try{return await work(prisma);}catch(error){state.settings=before;throw error;}},
      setting:{
      findUnique:async()=>{const s=globalThis.__catalogFixture;s.planReads++;
        if(s.failPlanReads>0){s.failPlanReads--;throw Error('Plan read failed');}
        return {value:s.settings.get('guild_membership_plans')};},
      findMany:async({where})=>[...globalThis.__catalogFixture.settings].filter(([key])=>where.key.in.includes(key)).map(([key,value])=>({key,value})),
      upsert:async a=>{const s=globalThis.__catalogFixture;
        if(a.where.key===s.failSettingWrite)throw Error('Setting write failed');
        const row=s.settings.has(a.where.key)?a.update:a.create;
        s.settings.set(a.where.key,row.value);return {key:a.where.key,...row};}
    },game:{findMany:async()=>{const s=globalThis.__catalogFixture;s.gameReads++;
      if(s.failGameReads>0){s.failGameReads--;throw Error('Game read failed');}return s.games.filter(game=>game.isActive!==false).map(game=>({...game}));},
      create:async({data})=>{const s=globalThis.__catalogFixture;if(s.failGameWrites)throw Error('Game write failed');
        const game={id:'game-new',isActive:true,...data};s.games=[...s.games,game];return game;},
      update:async({where,data})=>{const s=globalThis.__catalogFixture;if(s.failGameWrites)throw Error('Game write failed');
        const game=s.games.find(game=>game.id===where.id);if(!game)throw Error('Game not found');Object.assign(game,data);return game;},
      delete:async({where})=>{const s=globalThis.__catalogFixture;if(s.failGameWrites)throw Error('Game write failed');
        s.games=s.games.filter(game=>game.id!==where.id);return {id:where.id};}}};`,
    'next/cache': `export const unstable_cache=(read,keys,options)=>async()=>{
      const s=globalThis.__catalogFixture,key=keys.join(':');
      if(s.cached.has(key))return s.cached.get(key).value;
      const value=await read();s.cached.set(key,{value,tags:options.tags});return value;};
      export const revalidateTag=(tag,profile)=>{const s=globalThis.__catalogFixture;
        s.invalidations.push({tag,profile});for(const [key,entry] of s.cached){if(entry.tags.includes(tag))s.cached.delete(key);}};`,
    '@/lib/november': 'export const requireCurrentUser=async()=>{};export const requireOrigin=()=>{};export const rewardFailure=()=>new Response(null,{status:503});export const NOVEMBER_FLAGS=[];',
    '@/lib/spin-selection': 'export const SPIN_SELECTION_KEY="spin_selection";',
    '@/lib/happy-config': 'export const HAPPY_CONFIG_KEY="happy_config";',
    '@/lib/lifecycle/settings-keys': 'export const MESSAGING_SETTING_KEYS=[];export const RETIRED_SPIN_SETTING_KEYS=[];',
    '@/lib/ps5-rental': 'export const PS5_RENTAL_STATUSES=["AVAILABLE"];',
    '@/lib/assistant/knowledge-cache': 'export const invalidateAssistantKnowledge=()=>{};',
  };
  const bundled = await build({
    stdin: { contents: `export { PUT } from './app/api/admin/settings/route';
      export { PATCH } from './app/api/admin/passes/route';
      export * as games from './app/api/games/route';
      export { loadCachedGuildMembershipPlans, loadCachedActiveGames } from './lib/public-catalog-cache';
      export { getCustomerFeatureVisibility } from './lib/customer-feature-visibility-server';
      export { DEFAULT_HOME_POPUP } from './lib/home-popup';
      export { readGuildMembershipPlans } from './lib/guild-membership-server';`,
    resolveDir: process.cwd(), sourcefile: 'catalog-fixture.ts', loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'catalog-fixtures', setup(b) {
      b.onResolve({ filter: /^(?:@\/|next\/cache$)/ }, a => mocks[a.path] ? { path: a.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'js' }));
    } }],
  });
  const filename = path.join(process.cwd(), 'catalog-memory-fixture.cjs');
  const mod = new Module(filename, module); mod.filename = filename; mod.paths = module.paths;
  mod._compile(bundled.outputFiles[0].text, filename);
  return { state, api: mod.exports };
}

const request = (method, body, url = '/api/admin/settings') => new Request(`http://localhost${url}`, {
  method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body),
});
const heroPrice = plans => plans.find(plan => plan.type === 'GUILD_HERO').price;

test('both admin price-save paths invalidate the public plan cache', async t => {
  const { state, api } = await loadFixture(t);
  assert.equal(heroPrice(await api.loadCachedGuildMembershipPlans()), 599);
  await api.loadCachedGuildMembershipPlans(); assert.equal(state.planReads, 1);
  const saved = await api.PUT(request('PUT', [{ key: 'guild_membership_plans', value: JSON.stringify({ GUILD_HERO: { price: 799 } }) }]));
  assert.equal(saved.status, 200);
  assert.deepEqual(state.invalidations, [{ tag: 'public-guild-membership-plans', profile: { expire: 0 } }]);
  assert.equal(heroPrice(await api.loadCachedGuildMembershipPlans()), 799);

  const dedicated = await api.PATCH(request('PATCH', { action: 'updatePlan', passType: 'GUILD_HERO', price: 899,
    validityDays: 30, description: 'Updated Guild membership.', isActive: false }));
  assert.equal(dedicated.status, 200);
  assert.equal(state.invalidations.length, 2);
  const plans = await api.loadCachedGuildMembershipPlans();
  assert.equal(heroPrice(plans), 899);
  assert.equal(plans.find(plan => plan.type === 'GUILD_HERO').isActive, false);

  state.settings.set('guild_membership_plans', JSON.stringify({ GUILD_HERO: { price: 999 } }));
  assert.equal(heroPrice(await api.readGuildMembershipPlans()), 999, 'uncached readers still read current prices');
});

test('unrelated settings and rejected popup updates do not invalidate public prices', async t => {
  const { state, api } = await loadFixture(t);
  await api.loadCachedGuildMembershipPlans();
  assert.equal((await api.PUT(request('PUT', [{ key: 'controller_price', value: '100' }]))).status, 200);
  assert.equal((await api.PUT(request('PUT', [{ key: 'home_popup', value: '{"enabled":"yes"}' }]))).status, 400);
  assert.deepEqual(state.invalidations, []);
  await api.loadCachedGuildMembershipPlans(); assert.equal(state.planReads, 1);
});

test('the pass finder can be turned on or off without accepting other setting values', async t => {
  const { state, api } = await loadFixture(t);
  const save = value => api.PUT(request('PUT', [{ key: 'pass_finder_enabled', value }]));
  assert.equal((await save('yes')).status, 400);
  assert.equal(state.settings.has('pass_finder_enabled'), false);
  assert.equal((await save('true')).status, 200);
  assert.equal(state.settings.get('pass_finder_enabled'), 'true');
  assert.equal((await save('false')).status, 200);
  assert.equal(state.settings.get('pass_finder_enabled'), 'false');
});

test('customer feature switches start hidden and invalidate only the visibility cache', async t => {
  const { state, api } = await loadFixture(t);
  const allHidden = { emicRewards: false, happyTickets: false, watchParty: false, tournaments: false };
  const save = (key, value) => api.PUT(request('PUT', [{ key, value }]));
  assert.deepEqual(await api.getCustomerFeatureVisibility(), allHidden);
  assert.equal((await save('show_emic_rewards', 'yes')).status, 400);
  assert.equal((await save('show_tournaments', 'yes')).status, 400);
  assert.deepEqual(state.invalidations, []);

  assert.equal((await save('show_happy_tickets', 'true')).status, 200);
  assert.deepEqual(await api.getCustomerFeatureVisibility(), { ...allHidden, happyTickets: true });
  assert.equal((await save('show_watch_party', 'true')).status, 200);
  assert.equal((await save('show_happy_tickets', 'false')).status, 200);
  assert.deepEqual(await api.getCustomerFeatureVisibility(), { ...allHidden, watchParty: true });
  assert.deepEqual(state.invalidations.map(entry => entry.tag), Array(3).fill('customer-feature-visibility'));
  assert.equal((await save('show_tournaments', 'true')).status, 200);
  assert.deepEqual(await api.getCustomerFeatureVisibility(), { ...allHidden, watchParty: true, tournaments: true });
  assert.equal((await save('show_tournaments', 'false')).status, 200);

  state.session.user.role = 'USER';
  assert.equal((await save('show_emic_rewards', 'true')).status, 403);
  assert.deepEqual(await api.getCustomerFeatureVisibility(), { ...allHidden, watchParty: true });
});

test('saving several customer feature switches rolls back all changes if one fails', async t => {
  const { state, api } = await loadFixture(t);
  const changes = [
    { key: 'show_emic_rewards', value: 'true' },
    { key: 'show_watch_party', value: 'true' },
  ];
  state.failSettingWrite = 'show_watch_party';
  const response = await api.PUT(request('PUT', changes));
  assert.equal(response.status, 503);
  assert.equal(state.settings.has('show_emic_rewards'), false);
  assert.equal(state.settings.has('show_watch_party'), false);
  assert.deepEqual(state.invalidations, []);
  state.failSettingWrite = null;
  assert.equal((await api.PUT(request('PUT', changes))).status, 200);
  assert.deepEqual(await api.getCustomerFeatureVisibility(), { emicRewards: true, happyTickets: false, watchParty: true, tournaments: false });
});

test('saving the popup and deal rotation never changes catalog prices', async t => {
  const { state, api } = await loadFixture(t);
  const config = { ...api.DEFAULT_HOME_POPUP, passCards: [{ id: 'guild-hero', offerPrice: 399, regularPrice: 599 }] };
  const result = await api.PUT(request('PUT', [
    { key: 'home_popup', value: JSON.stringify(config) },
    { key: 'pass_deal_enabled', value: 'true' },
    { key: 'pass_deal_pool', value: JSON.stringify(['guild-hero']) },
  ]));
  assert.equal(result.status, 200);
  assert.equal(Object.hasOwn(JSON.parse(state.settings.get('home_popup')), 'passCards'), false, 'retired fields are dropped');
  assert.equal(state.settings.get('pass_deal_pool'), '["guild-hero"]');
  for (const value of ['["guild-hero","guild-hero"]', '["nope"]', '{bad']) {
    assert.equal((await api.PUT(request('PUT', [{ key: 'pass_deal_pool', value }]))).status, 400, value);
  }
  assert.equal((await api.PUT(request('PUT', [{ key: 'pass_deal_enabled', value: 'yes' }]))).status, 400);
  assert.equal(heroPrice(await api.readGuildMembershipPlans()), 599);
  assert.deepEqual(state.invalidations, []);
});

test('catalogue read failures do not cache fallback prices or an empty games list', async t => {
  const { state, api } = await loadFixture(t);
  t.mock.method(console, 'error', () => {});
  state.failPlanReads = 1; state.failGameReads = 1;
  assert.deepEqual(await api.loadCachedGuildMembershipPlans(), []);
  assert.equal(heroPrice(await api.loadCachedGuildMembershipPlans()), 599);
  await api.loadCachedGuildMembershipPlans(); assert.equal(state.planReads, 2);
  assert.deepEqual(await api.loadCachedActiveGames(), []);
  assert.deepEqual(await api.loadCachedActiveGames(), state.games);
  await api.loadCachedActiveGames(); assert.equal(state.gameReads, 2);
});

test('non-admin users cannot update prices or invalidate their cache', async t => {
  const { state, api } = await loadFixture(t);
  state.session.user.role = 'USER';
  assert.equal((await api.PUT(request('PUT', [{ key: 'guild_membership_plans', value: '{}' }]))).status, 403);
  assert.equal((await api.PATCH(request('PATCH', { action: 'updatePlan' }))).status, 403);
  assert.equal(state.planReads, 0);
  assert.deepEqual(state.invalidations, []);
});

test('creating, editing, deactivating and deleting games each invalidate the public list', async t => {
  const { state, api } = await loadFixture(t);
  assert.equal((await api.loadCachedActiveGames()).length, 1);
  assert.equal((await api.games.POST(request('POST', { name: 'New game', category: 'Single-Player Adventures' }, '/api/games'))).status, 201);
  assert.equal((await api.loadCachedActiveGames()).length, 2);
  assert.equal((await api.games.PATCH(request('PATCH', { id: 'game-new', name: 'Renamed game' }, '/api/games'))).status, 200);
  assert.equal((await api.loadCachedActiveGames()).find(game => game.id === 'game-new').name, 'Renamed game');
  assert.equal((await api.games.PATCH(request('PATCH', { id: 'game-new', isActive: false }, '/api/games'))).status, 200);
  assert.equal((await api.loadCachedActiveGames()).some(game => game.id === 'game-new'), false);
  assert.equal((await api.games.DELETE(request('DELETE', undefined, '/api/games?id=game-1'))).status, 200);
  assert.deepEqual(await api.loadCachedActiveGames(), []);
  assert.deepEqual(state.invalidations, Array.from({ length: 4 }, () => ({ tag: 'public-active-games', profile: { expire: 0 } })));
  assert.equal(state.gameReads, 5);
});

test('rejected or failed game writes leave the cache intact', async t => {
  const { state, api } = await loadFixture(t);
  t.mock.method(console, 'error', () => {});
  await api.loadCachedActiveGames();
  assert.equal((await api.games.POST(request('POST', { name: '', category: 'test' }, '/api/games'))).status, 400);
  assert.equal((await api.games.PATCH(request('PATCH', {}, '/api/games'))).status, 400);
  assert.equal((await api.games.DELETE(request('DELETE', undefined, '/api/games'))).status, 400);
  state.failGameWrites = true;
  assert.equal((await api.games.POST(request('POST', { name: 'New game', category: 'test' }, '/api/games'))).status, 500);
  assert.equal((await api.games.PATCH(request('PATCH', { id: 'game-1', name: 'Rename' }, '/api/games'))).status, 500);
  assert.equal((await api.games.DELETE(request('DELETE', undefined, '/api/games?id=game-1'))).status, 500);
  assert.deepEqual(state.invalidations, []);
  await api.loadCachedActiveGames(); assert.equal(state.gameReads, 1);
});

test('game mutations remain admin-only and public reads do not invalidate anything', async t => {
  const { state, api } = await loadFixture(t);
  state.session = null;
  assert.equal((await api.games.GET()).status, 200);
  assert.equal((await api.games.POST(request('POST', { name: 'New game', category: 'test' }, '/api/games'))).status, 401);
  assert.equal((await api.games.PATCH(request('PATCH', { id: 'game-1', name: 'Rename' }, '/api/games'))).status, 401);
  assert.equal((await api.games.DELETE(request('DELETE', undefined, '/api/games?id=game-1'))).status, 401);
  state.session = { user: { id: 'ordinary-user', role: 'USER' } };
  assert.equal((await api.games.POST(request('POST', { name: 'New game', category: 'test' }, '/api/games'))).status, 401);
  assert.deepEqual(state.invalidations, []);
  assert.equal(state.games.length, 1);
});
