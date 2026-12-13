const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, realpathSync, rmSync } = require('node:fs');
const Module = require('node:module');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { build } = require('esbuild');

test('tournament visibility hides public routes without blocking staff or existing withdrawals', async t => {
  const temp = mkdtempSync(path.join(tmpdir(), 'emiguild-tournaments-test-'));
  const databaseUrl = `file:${path.join(temp, 'tournaments.db').replaceAll('\\', '/')}`;
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  const fixture = { prisma, session: null };
  globalThis.__tournamentVisibilityFixture = fixture;
  t.after(async () => {
    delete globalThis.__tournamentVisibilityFixture;
    await prisma.$disconnect();
    const target = realpathSync(temp);
    assert.equal(path.dirname(target), realpathSync(tmpdir()));
    assert.ok(path.basename(target).startsWith('emiguild-tournaments-test-'));
    rmSync(target, { recursive: true, force: true });
  });

  const cli = require.resolve('prisma/build/index.js');
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  const sql = execFileSync(process.execPath, [cli, 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { env });
  execFileSync(process.execPath, [cli, 'db', 'execute', '--schema', 'prisma/schema.prisma', '--stdin'], { env, input: sql });

  const mocks = {
    '@/auth': 'export const auth = async () => globalThis.__tournamentVisibilityFixture.session;',
    '@/lib/prisma': 'export const prisma = globalThis.__tournamentVisibilityFixture.prisma;',
    'next/cache': 'export const unstable_cache = read => read; export const revalidateTag = () => {};',
  };
  const bundled = await build({
    stdin: { contents: `export * as list from './app/api/tournaments/route';
      export * as detail from './app/api/tournaments/[id]/route';
      export * as matches from './app/api/tournaments/[id]/matches/route';
      export * as players from './app/api/tournaments/[id]/players/route';
      export * as registration from './app/api/tournaments/[id]/register/route';`,
    resolveDir: process.cwd(), sourcefile: 'tournament-visibility-fixture.ts', loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false,
    plugins: [{ name: 'tournament-fixtures', setup(b) {
      b.onResolve({ filter: /^(?:@\/|next\/cache$)/ }, args => mocks[args.path] ? { path: args.path, namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js' }));
    } }],
  });
  const filename = path.join(process.cwd(), 'tournament-visibility-fixture.cjs');
  const moduleFixture = new Module(filename, module);
  moduleFixture.filename = filename;
  moduleFixture.paths = module.paths;
  moduleFixture._compile(bundled.outputFiles[0].text, filename);
  const { list, detail, matches, players, registration } = moduleFixture.exports;

  const createUser = (name, role) => prisma.user.create({ data: { name, email: `${name}@example.test`, password: 'fixture', role } });
  const [admin, player] = await Promise.all([createUser('admin', 'ADMIN'), createUser('player', 'USER')]);
  const tournament = await prisma.tournament.create({ data: { name: 'Visibility fixture', date: '2080-07-01', status: 'REGISTRATION_OPEN' } });
  const id = tournament.id;
  const ctx = { params: Promise.resolve({ id }) };
  const req = new Request(`http://localhost/api/tournaments/${id}/register`);
  const routes = [list, detail, matches, players];
  const hide = async value => prisma.setting.upsert({ where: { key: 'show_tournaments' }, create: { key: 'show_tournaments', value }, update: { value } });

  for (const route of routes) {
    const response = await route.GET(req, ctx);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).code, 'FEATURE_HIDDEN');
  }

  fixture.session = { user: admin };
  for (const route of routes) {
    const response = await route.GET(req, ctx);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  }
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'USER' } });
  assert.equal((await list.GET()).status, 404, 'a stale staff session must not read hidden tournaments');

  fixture.session = { user: player };
  await hide('true');
  for (const route of routes) assert.equal((await route.GET(req, ctx)).status, 200);
  assert.equal((await registration.POST(req, ctx)).status, 201);
  await hide('false');
  const blocked = await registration.POST(req, ctx);
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).code, 'FEATURE_HIDDEN');
  assert.equal(await prisma.tournamentPlayer.count({ where: { tournamentId: id } }), 1);
  assert.equal((await registration.DELETE(req, ctx)).status, 200);
  assert.equal(await prisma.tournamentPlayer.count({ where: { tournamentId: id } }), 0);
});
