const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { chromium } = require('playwright');

const base = process.env.AUTH_URL;
assert.equal(base, 'http://127.0.0.1:3029');
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const range = base + '/api/admin/revenue-range?from=' + date + '&to=' + date;
const stats = base + '/api/admin/stats';
const bookings = base + '/api/bookings?date=' + date;
const access = base + '/api/admin/revenue-access/';
const send = (page, action, data = {}) =>
  page.request.post(access + action, { headers: { Origin: base }, data });

async function login(browser, admin) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  const destination = admin ? '/admin' : '/';
  await page.goto(base + '/login?callbackUrl=' + encodeURIComponent(destination), { waitUntil: 'networkidle' });
  await page.fill('#login-email', admin ? 'admin@example.test' : 'player@example.test');
  await page.fill('#login-password', process.env.REVENUE_TEST_PASSWORD);
  await page.click('#login-form button[type=submit]');
  await page.waitForURL(base + destination);
  return page;
}

async function checkTotals(page, unlocked) {
  const totals = await page.request.get(stats);
  assert.equal(totals.status(), 200);
  const data = await totals.json();
  assert.equal(data.totalRevenue, unlocked ? 833 : null);
  assert.equal(data.bookingRevenue, unlocked ? 833 : null);
  assert.equal(data.rentalRevenue, unlocked ? 0 : null);
  const daily = await page.request.get(bookings);
  assert.equal(daily.status(), 200);
  const body = await daily.json();
  assert.equal(body.dayRevenue, unlocked ? 833 : null);
  assert.deepEqual(body.bookings.map(row => row.totalPrice).sort(), [380, 453]);
  const report = await page.request.get(range);
  assert.equal(report.status(), unlocked ? 200 : 403);
  if (unlocked) assert.equal((await report.json()).revenue, 833);
  const dashboard = await page.request.get(base + '/admin');
  assert.equal(dashboard.status(), 200);
  const html = await dashboard.text();
  assert.equal(/(?:totalRevenue|todayRevenue|monthRevenue|initialRevenue).{0,6}:833\b/.test(html), unlocked);
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const player = await login(browser, false);
    assert.equal((await player.request.get(stats)).status(), 403);
    assert.equal((await player.request.get(range)).status(), 403);
    assert.equal((await send(player, 'request')).status(), 403);
    assert.equal((await (await player.request.get(bookings)).json()).dayRevenue, null);
    assert.equal(existsSync(process.env.REVENUE_OUTBOX), false);
    console.log('PASS player cannot request codes or read aggregates');

    const admin = await login(browser, true);
    await checkTotals(admin, false);
    const toggle = admin.locator('#dashboard-revenue-toggle-btn');
    const requested = admin.waitForResponse(access + 'request');
    await toggle.click();
    assert.equal((await requested).status(), 200);
    const field = admin.getByLabel('Verification code', { exact: true });
    await field.waitFor();
    await admin.getByRole('button', { name: 'Unlock revenue', exact: true }).waitFor();
    const code = readFileSync(process.env.REVENUE_OUTBOX, 'utf8');
    assert.match(code, /^\d{6}$/);
    assert.equal((await send(admin, 'request')).status(), 429);
    await admin.getByText(/Enter the code sent to/).waitFor();
    await admin.getByRole('button', { name: 'Cancel', exact: true }).click();
    await field.waitFor({ state: 'detached' });
    await admin.reload({ waitUntil: 'networkidle' });
    await admin.evaluate(() => {
      window.realNow = Date.now;
      Date.now = () => window.realNow() + 65000;
    });
    await toggle.click();
    await field.waitFor({ timeout: 5000 });
    assert.match(await admin.locator('#revenue-message').innerText(), /Enter the code sent to/);
    await admin.evaluate(() => { Date.now = window.realNow; delete window.realNow; });
    assert.equal((await send(admin, 'verify', { code: code === '000000' ? '000001' : '000000' })).status(), 400);
    assert.equal((await admin.request.get(range)).status(), 403);
    await admin.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() - 120000;
    });
    await field.fill(code);
    await admin.getByRole('button', { name: 'Unlock revenue', exact: true }).click();
    await admin.getByText(/₹\s*833/).first().waitFor();
    const clock = await admin.locator('.revenue-countdown').innerText();
    assert.match(clock, /^(?:3:00|2:\d{2})$/, 'timer must be independent of device clock skew');
    await checkTotals(admin, true);
    await admin.reload();
    await admin.getByText(/₹\s*833/).first().waitFor();
    assert.equal((await (await send(admin, 'activity')).json()).unlocked, true);
    console.log('PASS mobile OTP, resend limit, wrong-code rejection, dashboard and APIs');

    const separate = await login(browser, true);
    await checkTotals(separate, false);
    const bookingTab = await admin.context().newPage();
    await bookingTab.goto(base + '/admin/bookings');
    const dayTotal = bookingTab.locator('[title^="Revenue for "] strong');
    // In dev, compiling the station list may refresh the route once and reset the filter.
    for (let attempt = 0; attempt < 2; attempt++) {
      await bookingTab.locator('.data-table tbody tr').first().waitFor();
      await bookingTab.locator('#bookings-date-filter').fill(date);
      try {
        await dayTotal.filter({ hasText: /₹\s*833/ }).waitFor({ timeout: 7000 });
        break;
      } catch (error) {
        if (attempt || await bookingTab.locator('#bookings-date-filter').inputValue()) throw error;
      }
    }
    await admin.bringToFront();
    const reloads = [];
    bookingTab.on('request', req => {
      if (req.url().startsWith(base + '/api/bookings?')) reloads.push(req.url());
    });
    const locked = admin.waitForResponse(access + 'lock');
    await toggle.click();
    assert.equal((await locked).status(), 200);
    await admin.getByText(/₹\s*833/).first().waitFor({ state: 'hidden' });
    await dayTotal.filter({ hasText: '••••' }).waitFor();
    console.log('PASS unlocked reload and cross-tab Bookings day total masking');
    await checkTotals(admin, false);
    assert.deepEqual(reloads, [], 'Locking should not reload filtered bookings');
    assert.equal((await (await send(admin, 'status')).json()).unlocked, false);
    assert.equal((await send(admin, 'verify', { code })).status(), 400);
    console.log('PASS isolated admin sessions, explicit lock and spent-code rejection');
  } finally {
    await browser.close();
  }
})();
