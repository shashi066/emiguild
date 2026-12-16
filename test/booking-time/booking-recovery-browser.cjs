// Run with node test/booking-time/booking-recovery-browser.cjs. No live bookings.
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium } = require('playwright');

async function run() {
  const fixture = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import BookPageInner from './app/book/BookPageInner';
      createRoot(document.body).render(<BookPageInner serverNow="2026-12-13T14:00:00+05:30" initialSettings={{}}/>);
    ` },
    bundle: true, write: false, outdir: 'booking-fixture', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'booking-fixture', setup(plugin) {
      plugin.onResolve({ filter: /^(next\/(navigation|link)|next-auth\/react)$/ }, ({ path }) => ({ path, namespace: 'stub' }));
      plugin.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `
        const params = new URLSearchParams(location.search);
        export const useSearchParams = () => params;
        export const useRouter = () => ({});
        export const useSession = () => ({data:{user:{id:'test'}}});
        export default 'a';
      ` }));
    } }],
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const station = { id: 'vr', name: 'PSVR2', bookingProfile: 'PSVR2', isActive: true,
      psvr2Rates: JSON.stringify({ trial: 150, standard: 300, extended: 600 }), hourlyRate: 600, minDuration: 0.25 };
    const consoleStation = { id: 'console', name: 'PS5', isActive: true, hourlyRate: 150, minDuration: 1, position: 1 };
    let release;
    const firstLookup = new Promise(resolve => { release = resolve; });
    const dates = [];
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (route.request().method() !== 'GET') errors.push(url.pathname);
      if (url.pathname === '/book') return route.fulfill({ contentType: 'text/html', body: '<body></body>' });
      if (url.pathname === '/api/stations') return route.fulfill({ json: { stations: [station, consoleStation] } });
      if (url.pathname === '/api/happy-tickets') return route.fulfill({ json: { wallet: { tickets: [
        { id: 'mine', status: 'CLAIMED', expiresAt: '2026-12-15T00:00:00Z', rulesSnapshot: '{}' },
      ] } } });
      if (url.pathname === '/api/slots') {
        dates.push(url.searchParams.get('date'));
        await firstLookup;
        return route.fulfill({ json: { bookings: [] } });
      }
      return route.fulfill({ json: {} });
    });
    const openDraft = async () => {
      await page.goto('https://booking.test/book?station=vr&package=trial&date=2026-12-13&time=17:00');
      await page.addScriptTag({ content: fixture.outputFiles.find(file => file.path.endsWith('.js')).text });
    };
    const lookup = page.waitForRequest('**/api/slots?*');
    await openDraft();
    await lookup;
    await page.locator('#book-prev-btn').click();
    await page.getByText('Choose a Station', { exact: true }).waitFor();
    const response = page.waitForResponse('**/api/slots?*');
    release();
    await response;
    await page.locator('#book-next-btn').click();
    await page.locator('.time-slot:enabled').first().waitFor();
    assert(await page.locator('#book-next-btn').isDisabled());

    await openDraft();
    await page.getByText('Confirm Your Booking').waitFor();
    await page.evaluate(() => {
      const now = performance.now();
      performance.now = () => now + 10 * 3600000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByRole('alert').filter({ hasText: 'booking date has passed' }).waitFor();
    await page.locator('.time-slot:enabled').first().click();
    await page.locator('#book-next-btn').click();
    await page.getByText('Confirm Your Booking').waitFor();
    assert.deepEqual(dates, ['2026-12-13', '2026-12-13', '2026-12-14']);
    for (const id of ['missing', 'mine']) {
      await page.goto('https://booking.test/book?station=console&happyTicket=' + id);
      await page.addScriptTag({ content: fixture.outputFiles.find(file => file.path.endsWith('.js')).text });
      const selector = page.locator('#happy-booking-ticket');
      await page.locator('.time-slot:enabled').first().click();
      await selector.waitFor();
      assert.equal(await selector.inputValue(), id === 'mine' ? id : '');
      if (id === 'mine') await page.getByText('Pay normally instead').click();
      await page.locator('#book-prev-btn').click();
      await page.locator('.station-name').filter({ hasText: 'PSVR2' }).click();
      await page.locator('.station-name').filter({ hasText: 'PS5' }).click();
      await page.locator('#book-next-btn').click();
      await page.locator('.time-slot:enabled').first().click();
      await selector.waitFor();
      assert.equal(await selector.inputValue(), '');
      assert.equal(await page.getByText('Pay normally instead').count(), 0);
    }
    assert.deepEqual(errors, []);
    console.log('Booking recovery passed: Back, draft resume, IST midnight and re-selection.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
