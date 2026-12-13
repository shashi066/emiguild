import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';

const temporary = mkdtempSync(path.join(tmpdir(), 'emiguild-signal-relay-'));
const database = path.join(temporary, 'signal-relay.db');
const databaseUrl = `file:${database.replaceAll('\\', '/')}`;
const serve = process.argv.includes('--serve');
const browser = process.argv.includes('--browser');
const host = '127.0.0.1';
const port = serve ? '3000' : '3018';
const baseUrl = `http://${host}:${port}`;
function previewAuthSecret() {
  if (!serve) return randomBytes(32).toString('hex');
  const file = path.resolve('.env.signal-relay.local');
  try {
    writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const secret = readFileSync(file, 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('Invalid local preview session key.');
  return secret;
}

const env = {
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL: databaseUrl,
  DIRECT_URL: databaseUrl,
  SIGNAL_RELAY_TEST_DATABASE_URL: databaseUrl,
  SIGNAL_RELAY_LOCAL_PILOT: '1',
  SIGNAL_RELAY_ADMIN_UNLIMITED: (serve || browser) && process.argv.includes('--admin-unlimited') ? '1' : '0',
  SIGNAL_RELAY_PILOT_SECRET: randomBytes(32).toString('hex'),
  SIGNAL_RELAY_PLAYER_EMAIL: 'signal-player@example.test',
  SIGNAL_RELAY_PLAYER_PASSWORD: `Pilot-${randomBytes(10).toString('hex')}`,
  SIGNAL_RELAY_ADMIN_EMAIL: browser ? 'signal-admin@example.test' : '',
  SIGNAL_RELAY_ADMIN_PASSWORD: browser ? `Pilot-${randomBytes(10).toString('hex')}` : '',
  SIGNAL_RELAY_IMPORT_LOCAL_ADMIN: serve ? '1' : '0',
  SIGNAL_RELAY_PREVIEW_URL: baseUrl,
  SIGNAL_RELAY_BROWSER_TEST: browser ? '1' : '0',
  AUTH_SECRET: previewAuthSecret(),
  AUTH_URL: baseUrl,
  NEXTAUTH_URL: baseUrl,
  AUTH_TRUST_HOST: 'true',
  RAZORPAY_KEY_ID: '',
  RAZORPAY_KEY_SECRET: '',
  RAZORPAY_WEBHOOK_SECRET: '',
  GMAIL_USER: '',
  GMAIL_APP_PASSWORD: '',
  ADMIN_EMAIL: '',
  ADMIN_PASSWORD: '',
  ADMIN_NOTIFY_EMAIL: '',
};

const prisma = 'node_modules/prisma/build/index.js';
const currentSchema = 'prisma/schema.prisma';
const migrationsPath = 'prisma/migrations';
const repo = process.cwd();

async function readLocalAdmin() {
  const repoPath = realpathSync(repo);
  const envPath = path.join(repoPath, '.env.local');
  if (realpathSync(envPath) !== envPath) throw new Error('Expected the project’s local configuration file.');

  const config = parseEnv(readFileSync(envPath, 'utf8'));
  const configured = config.DATABASE_URL;
  if (!configured?.startsWith('file:')) throw new Error('The normal admin must be in the project’s local SQLite database.');

  const schemaDir = path.join(repoPath, 'prisma');
  const expected = path.join(schemaDir, 'dev.db');
  const location = configured.slice('file:'.length);
  if (path.resolve(schemaDir, location) !== expected || realpathSync(expected) !== expected) {
    throw new Error('The normal admin must be in prisma/dev.db.');
  }

  const email = config.ADMIN_EMAIL?.trim();
  if (!email) throw new Error('No normal local admin email is configured.');

  const { DatabaseSync } = await import('node:sqlite');
  const local = new DatabaseSync(expected, { readOnly: true });
  try {
    const admin = local.prepare("SELECT id, name, email, password, role FROM users WHERE email = ? AND role = 'ADMIN'").get(email);
    if (!admin || typeof admin.password !== 'string' || !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(admin.password)) {
      throw new Error('The normal local administrator was not found with a valid password hash.');
    }
    return admin;
  } finally {
    local.close();
  }
}

function createPreviewWorkspace() {
  // A sibling path keeps webpack source and package resolution on the same Windows drive.
  const workspace = mkdtempSync(path.join(path.dirname(repo), '.emiguild-signal-relay-preview-'));
  for (const name of ['app', 'components', 'data', 'lib', 'types']) {
    cpSync(path.join(repo, name), path.join(workspace, name), { recursive: true });
  }
  for (const name of ['node_modules', 'public']) {
    symlinkSync(path.join(repo, name), path.join(workspace, name), 'junction');
  }
  for (const item of readdirSync(repo, { withFileTypes: true })) {
    if (item.isFile() && /\.(ts|tsx|json|mjs)$/.test(item.name) && !item.name.startsWith('.env')) {
      copyFileSync(path.join(repo, item.name), path.join(workspace, item.name));
    }
  }
  return workspace;
}

function removeDisposable(folder, parent, prefix) {
  if (!folder || !existsSync(folder)) return;
  const resolved = realpathSync(folder);
  if (path.dirname(resolved) !== realpathSync(parent) || !path.basename(resolved).startsWith(prefix)) {
    throw new Error(`Refusing to remove an unexpected fixture path: ${resolved}`);
  }
  for (const junction of ['node_modules', 'public']) {
    const target = path.join(resolved, junction);
    if (existsSync(target)) unlinkSync(target);
  }
  rmSync(resolved, { recursive: true, force: true });
}

async function startPreview(workspace) {
  const serverFile = path.join(workspace, 'signal-relay-preview.cjs');
  writeFileSync(serverFile, `
const http = require('node:http');
const next = require('next');
(async () => {
  const conf = (await import('./next.config.mjs')).default;
  const app = next({ dev: true, webpack: true, dir: process.cwd(), hostname: '${host}', port: ${port}, conf });
  await app.prepare();
  const handle = app.getRequestHandler();
  const server = http.createServer((request, response) => handle(request, response));
  server.on('upgrade', app.getUpgradeHandler());
  server.on('error', error => { console.error(error); process.exit(1); });
  server.listen(${port}, '${host}', () => process.send('ready'));
  let closing = false;
  const stop = async () => {
    if (closing) return;
    closing = true;
    server.closeAllConnections();
    await app.close();
    server.close(() => process.exit(0));
  };
  process.on('message', message => { if (message === 'close') void stop(); });
  process.on('disconnect', () => void stop());
})().catch(error => { console.error(error); process.exit(1); });
  `);
  const server = spawn(process.execPath, [serverFile], { env, cwd: workspace, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Signal Relay preview startup timed out.')), 60_000);
      server.once('error', error => { clearTimeout(timeout); reject(error); });
      server.once('exit', code => { clearTimeout(timeout); reject(new Error(`Signal Relay preview exited (${code}).`)); });
      server.once('message', message => {
        clearTimeout(timeout);
        if (message === 'ready') resolve();
        else reject(new Error('Unexpected preview startup message.'));
      });
    });
    return server;
  } catch (error) {
    if (server.exitCode === null) server.kill();
    throw error;
  }
}

async function stopPreview(server) {
  if (!server || server.exitCode !== null) return;
  await new Promise(resolve => {
    const timeout = setTimeout(() => { server.kill(); resolve(); }, 5_000);
    server.once('exit', () => { clearTimeout(timeout); resolve(); });
    if (server.connected) server.send('close');
    else server.kill();
  });
}

let workspace;
let server;
let completed = false;
try {
  const baseline = path.join(temporary, 'before.prisma');
  writeFileSync(baseline, execFileSync('git', ['show', '703030f:prisma/schema.prisma'], { encoding: 'utf8', windowsHide: true }));
  const migrationFolders = readdirSync(migrationsPath, { withFileTypes: true }).filter(entry => (
    entry.isDirectory() && entry.name >= '20261208020000_guess_36_tokens'
  )).map(entry => entry.name).sort();

  const run = (file, args, options = {}) => execFileSync(process.execPath, [file, ...args], {
    env, stdio: 'inherit', windowsHide: true, ...options,
  });
  const createSql = run(prisma, ['migrate', 'diff', '--from-empty', '--to-schema-datamodel', baseline, '--script'], { stdio: 'pipe', encoding: 'utf8' });
  const pilotSql = migrationFolders.map(folder => readFileSync(path.join(migrationsPath, folder, 'migration.sqlite.sql'), 'utf8'));
  const setupSql = path.join(temporary, 'setup.sql');
  writeFileSync(setupSql, [createSql, ...pilotSql].join('\n'));
  run(prisma, ['db', 'execute', '--schema', currentSchema, '--file', setupSql]);
  const drift = run(prisma, ['migrate', 'diff', '--from-url', databaseUrl, '--to-schema-datamodel', currentSchema, '--script'], {
    stdio: 'pipe', encoding: 'utf8',
  });
  if (/CREATE |ALTER |DROP |REDEFINE /.test(drift)) throw new Error(`Pilot SQLite migration drift:\n${drift}`);
  console.log('Disposable Signal Relay SQLite migrations match the current schema.');
  if (!serve) run('node_modules/tsx/dist/cli.mjs', ['--test', 'test/signal-relay/signal-relay.test.ts']);
  if (serve || browser) {
    if (serve) {
      const admin = await readLocalAdmin();
      run('node_modules/tsx/dist/cli.mjs', ['test/signal-relay/seed.ts'], {
        input: JSON.stringify(admin), stdio: ['pipe', 'inherit', 'inherit'],
      });
    } else {
      run('node_modules/tsx/dist/cli.mjs', ['test/signal-relay/seed.ts']);
    }
    workspace = createPreviewWorkspace();
    server = await startPreview(workspace);
    if (serve) {
      console.log(`Open ${baseUrl}/balloon-pump\nSign in with your existing local admin login.`);
      await new Promise((resolve, reject) => {
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
        server.once('exit', code => code === 0 ? resolve() : reject(new Error(`Signal Relay preview exited (${code}).`)));
      });
    } else {
      run('test/signal-relay/browser.cjs', []);
    }
  }
  completed = true;
} finally {
  await stopPreview(server);
  if (completed || serve) {
    removeDisposable(workspace, path.dirname(repo), '.emiguild-signal-relay-preview-');
    removeDisposable(temporary, tmpdir(), 'emiguild-signal-relay-');
  } else {
    console.log(`Disposable Signal Relay database: ${database}`);
    if (workspace) console.log(`Disposable preview source copy: ${workspace}`);
  }
}
