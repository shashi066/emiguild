import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';


// Run with node scripts/verify-revenue-lock.mjs. Use only disposable credentials and SQLite.
const repo = process.cwd();
const temporary = mkdtempSync(path.join(tmpdir(), 'emiguild-revenue-'));
const databaseUrl = 'file:' + path.join(temporary, 'revenue.db').replaceAll('\\', '/');
const host = '127.0.0.1';
const port = 3029;
const baseUrl = 'http://' + host + ':' + port;
const secret = () => randomBytes(32).toString('hex');
const env = {
  ...process.env, NODE_ENV: 'development', DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl,
  AUTH_URL: baseUrl, NEXTAUTH_URL: baseUrl, AUTH_SECRET: secret(), AUTH_TRUST_HOST: 'true',
  ADMIN_NOTIFY_EMAIL: 'owner@example.test', GMAIL_USER: 'sender@example.test', GMAIL_APP_PASSWORD: secret(),
  REVENUE_OUTBOX: path.join(temporary, 'outbox.txt'), REVENUE_TEST_PASSWORD: secret(),
  RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', RAZORPAY_WEBHOOK_SECRET: '',
};

function createPreviewWorkspace() {
  // A sibling path keeps webpack source and package resolution on the same Windows drive.
  const workspace = mkdtempSync(path.join(path.dirname(repo), '.emiguild-revenue-preview-'));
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
  const serverFile = path.join(workspace, 'revenue-preview.cjs');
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
      const timeout = setTimeout(() => reject(new Error('Revenue preview startup timed out.')), 60_000);
      server.once('error', error => { clearTimeout(timeout); reject(error); });
      server.once('exit', code => { clearTimeout(timeout); reject(new Error(`Revenue preview exited (${code}).`)); });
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


function isolateMail(workspace) {
  // Redirect only the transport in the disposable copy. Keep the real OTP email composition.
  const lib = path.join(workspace, 'lib');
  for (const file of readdirSync(lib, { recursive: true })) {
    if (!file.endsWith('.ts')) continue;
    const target = path.join(lib, file);
    const source = readFileSync(target, 'utf8');
    const isolated = source.replace(/from ['"]nodemailer['"]/g, "from '@/lib/revenue-test-mail'");
    if (file === 'revenue-mail.ts') assert.notEqual(isolated, source, 'Expected a mockable OTP transport');
    if (isolated !== source) writeFileSync(target, isolated);
  }
  copyFileSync('test/revenue/mail.cjs', path.join(lib, 'revenue-test-mail.js'));
}

let workspace;
let server;
try {
  const run = (...args) => execFileSync(process.execPath, args, { env, stdio: 'inherit', windowsHide: true });
  const cli = 'node_modules/prisma/build/index.js';
  const sql = path.join(temporary, 'setup.sql');
  writeFileSync(sql, execFileSync(process.execPath, [
    cli, 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script',
  ], { env, windowsHide: true }));
  run(cli, 'db', 'execute', '--file', sql, '--schema=prisma/schema.prisma');
  run('test/revenue/seed.cjs');
  workspace = createPreviewWorkspace();
  isolateMail(workspace);
  server = await startPreview(workspace);
  run('test/revenue/browser.cjs');
} finally {
  await stopPreview(server);
  removeDisposable(workspace, path.dirname(repo), '.emiguild-revenue-preview-');
  removeDisposable(temporary, tmpdir(), 'emiguild-revenue-');
}
