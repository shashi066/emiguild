const assert = require('node:assert/strict');
const test = require('node:test');
const { build } = require('esbuild');
const { renderToStaticMarkup } = require('react-dom/server');
const Module = require('node:module');
const path = require('node:path');

async function loadPassesPage() {
  const fixtures = {
    '@/auth': "export const auth = async () => ({ user: { id: 'member' } });",
    '@/lib/pass-payments/checkout': 'export const passSalesAvailable = async () => true;',
    '@/lib/prisma': `export const prisma = {
      setting: {
        findMany: async () => [{ key: 'pass_finder_enabled', value: 'true' }],
        findUnique: async () => ({ value: '{"id":"guild-hero","price":355,"percent":36}' }),
      },
      userPass: { findMany: async () => [] },
    };`,
    '@/lib/public-catalog-cache': `import { normalizeGuildMembershipPlans } from './lib/guild-membership';
      export const loadCachedGuildMembershipPlans = async () => normalizeGuildMembershipPlans(globalThis.testGuildPlans);
      export const loadCachedPayAsYouGoRates = async () => ({ ps5: 150, racing: 300 });`,
    'next/link': 'export default function Link({ prefetch, ...props }) { return <a {...props} />; }',
    'next/navigation': 'export const useRouter = () => ({ refresh() {} });',
    css: 'export default {};',
  };
  const result = await build({
    entryPoints: ['app/passes/page.tsx'],
    bundle: true, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', write: false,
    plugins: [{ name: 'passes-fixtures', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, args => {
        const key = args.path.endsWith('.module.css') ? 'css' : args.path;
        if (Object.hasOwn(fixtures, key)) return { path: key, namespace: 'fixture' };
      });
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
        contents: fixtures[args.path], loader: 'jsx', resolveDir: process.cwd(),
      }));
    } }],
  });
  const filename = path.join(process.cwd(), 'passes-visibility-fixture.cjs');
  const bundle = new Module(filename, module);
  bundle.filename = filename;
  bundle.paths = module.paths;
  bundle._compile(result.outputFiles[0].text, filename);
  return bundle.exports.default;
}

test('the passes catalogue omits hidden memberships from discovery and falls back from a stale checkout link', async t => {
  const Page = await loadPassesPage();
  t.after(() => { delete globalThis.testGuildPlans; });
  const request = { searchParams: Promise.resolve({ select: 'GUILD_HERO', pay: '1', quote: '35500' }) };

  const allVisible = renderToStaticMarkup(await Page(request));
  assert.match(allVisible, /id="tab-membership"[^>]+aria-selected="true"/);
  assert.match(allVisible, /id="guild-hero"/);
  assert.match(allVisible, /id="guild-master"/);
  assert.match(allVisible, /id="today-pass-title"/);

  globalThis.testGuildPlans = { GUILD_HERO: { isActive: false }, GUILD_MASTER: { isActive: true } };
  const oneVisible = renderToStaticMarkup(await Page(request));
  assert.match(oneVisible, /id="tab-membership"/);
  assert.match(oneVisible, /id="guild-master"/);
  assert.match(oneVisible, /Guild Master covers eligible solo and squad PS5 bookings/);
  assert.doesNotMatch(oneVisible, /Guild Hero|guild-hero|GUILD_HERO/);
  assert.doesNotMatch(oneVisible, /id="today-pass-title"/);
  assert.match(oneVisible, /id="tab-ps5"[^>]+aria-selected="true"/);

  globalThis.testGuildPlans.GUILD_MASTER.isActive = false;
  const bothHidden = renderToStaticMarkup(await Page(request));
  assert.doesNotMatch(bothHidden, /id="tab-membership"|guild-master|guild-hero|membership/i);
  assert.match(bothHidden, /Bronze Pass/);
  assert.match(bothHidden, /id="tab-racing"/);
});
