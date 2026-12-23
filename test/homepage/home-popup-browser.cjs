// Real popup, modal shell and admin editor. The provider and database are not called.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright');

const beforeMidnightIst = new Date('2026-12-02T18:29:59.000Z');
const afterMidnightIst = new Date('2026-12-02T18:30:00.000Z');

async function run() {
  const built = await build({
    stdin: {
      contents: `import {createRoot} from 'react-dom/client';
        import HomePopup from './components/HomePopup';
        import {DEFAULT_HOME_POPUP, resolveHomePopup} from './lib/home-popup';
        import {DEFAULT_GUILD_MEMBERSHIP_PLANS} from './lib/guild-membership';
        import {buildPassOffers, walkInRateFor} from './lib/pass-offers';
        import {dealFromPick} from './lib/pass-deal';
        import AdminSettingsPage from './app/admin/settings/page';
        const rates = {ps5:150,racing:300};
        const offers = buildPassOffers(Object.values(DEFAULT_GUILD_MEMBERSHIP_PLANS), rates);
        let config = {...DEFAULT_HOME_POPUP};
        let dealEnabled = true;
        let pick = {id:'silver', percent:32, price:1737};
        let purchaseMode;
        const stations = [{id:'vr-fixture', bookingProfile:'PSVR2', psvr2Rates: JSON.stringify({trial:150, standard:300, extended:600})}];
        let psvr2DiscountPercent = 50;
        const root = createRoot(document.getElementById('root'));
        function render() {
          const deal = dealEnabled ? dealFromPick(pick, offers, rates) : null;
          root.render(<HomePopup {...resolveHomePopup(config, stations.map(station => ({ ...station, psvr2DiscountPercent })))} deal={deal} walkInRate={deal && walkInRateFor(deal.offer, rates)}
            serverNow={Date.now()} purchaseMode={purchaseMode}/>);
        }
        // The countdown asks the router to refresh at midnight; the next day's pick is Gold.
        window.refreshDailyPass = () => { if (Date.now() >= ${afterMidnightIst.getTime()}) pick = {id:'gold', percent:20, price:2666}; render(); };
        window.updatePopup = patch => { config = {...config, ...patch}; render(); };
        window.setDealEnabled = next => { dealEnabled = next; render(); };
        window.setPsvr2DiscountPercent = next => { psvr2DiscountPercent = next; render(); };
        window.setPick = next => { pick = next; render(); };
        window.setPurchaseMode = next => { purchaseMode = next; render(); };
        window.showAdminSettings = (hasPsvr2 = true) => {
          window.fetch = async (_path, options) => {
            if (options?.method === 'PUT') window.savedSettings = { ...window.savedSettings, ...Object.fromEntries(JSON.parse(options.body).map(item => [item.key, item.value])) };
            const savedSettings = { home_popup: JSON.stringify(config), ...window.savedSettings };
            return Response.json({ settings: Object.entries(savedSettings).map(([key, value]) => ({key, value})), payAsYouGoRates: rates,
              psvr2Stations: hasPsvr2 ? stations : [],
              dailyDeal: { id: 'silver', percent: 32, price: 1737, listPrice: 2555, endsAt: ${afterMidnightIst.getTime()} } });
          };
          root.render(<AdminSettingsPage/>);
        };
        render();`,
      resolveDir: process.cwd(), sourcefile: 'popup-browser-fixture.tsx', loader: 'tsx',
    },
    bundle: true, platform: 'browser', format: 'iife', write: false, outdir: 'popup-memory-output', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.module.css': 'local-css' },
    plugins: [{ name: 'home-readiness-fixture', setup(plugin) {
      plugin.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'fixture' }));
      plugin.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'fixture' }));
      plugin.onLoad({ filter: /^navigation$/, namespace: 'fixture' }, () => ({ loader: 'js',
        contents: 'const router = { refresh: () => window.refreshDailyPass() }; export const useRouter = () => router;' }));
      plugin.onLoad({ filter: /^link$/, namespace: 'fixture' }, () => ({ loader: 'jsx', resolveDir: process.cwd(),
        contents: 'export default function Link(props) { return <a {...props}/> }' }));
      plugin.onLoad({ filter: /AssistantAISettings\.tsx$/ }, () => ({ loader: 'js', contents: 'export const AssistantAISettings=()=>null;' }));
      plugin.onLoad({ filter: /HomeLoadingBoundary\.tsx$/ }, () => ({ loader: 'js', contents: `
        import {useSyncExternalStore} from 'react';let revealed=true;const listeners=new Set();
        window.setHomeRevealed=next=>{revealed=next;listeners.forEach(listener=>listener());};
        const subscribe=listener=>{listeners.add(listener);return()=>listeners.delete(listener);};
        export const useHomeRevealed=()=>useSyncExternalStore(subscribe,()=>revealed,()=>false);`, resolveDir: process.cwd() }));
    } }],
  });
  const script = built.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = built.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
  const globalCss = fs.readFileSync('app/globals.css', 'utf8').replace(/^@import[^\r\n]*[\r\n]*/gm, '');
  const screenshots = fs.mkdtempSync(path.join(os.tmpdir(), 'emiguild-pass-popup-'));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  const both = "Today's deal and GTA 6";
  const setup = async viewport => {
    const mobile = viewport.width <= 430;
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce', hasTouch: mobile, isMobile: mobile });
    await page.clock.setFixedTime(beforeMidnightIst);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://popup.test/fixture.js', route => route.fulfill({ contentType: 'text/javascript', body: script }));
    await page.route('https://popup.test/', route => route.fulfill({ contentType: 'text/html', body:
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <style>${globalCss}\n${css}</style><button id="behind">Behind popup</button><div id="root"></div>
      <script>document.getElementById('behind').focus();</script><script src="/fixture.js"></script>` }));
    await page.goto('https://popup.test/');
    await page.getByRole('dialog', { name: both }).waitFor();
    return page;
  };
  const inView = async (locator, viewport) => {
    const box = await locator.boundingBox();
    return Boolean(box) && box.y >= 0 && box.y + box.height <= viewport.height;
  };

  try {
    for (const viewport of [{ width: 320, height: 480 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      const page = await setup(viewport);
      const dialog = page.getByRole('dialog', { name: both });
      const dealTab = dialog.getByRole('tab', { name: "Today's deal" });
      const gtaTab = dialog.getByRole('tab', { name: 'GTA 6' });
      const deal = dialog.locator('[data-daily-pass]');
      assert.equal(await dealTab.getAttribute('aria-selected'), 'true', 'the deal slide comes first');
      assert.equal(await dialog.locator('[data-slide="gta"]').evaluate(slide => slide.inert), true);
      const cardSizes = await dialog.locator('[data-slide] > *').evaluateAll(cards => cards.map(card => {
        const box = card.getBoundingClientRect();
        return [Math.round(box.width), Math.round(box.height)];
      }));
      assert.deepEqual(cardSizes[0], cardSizes[1], `both slides share one size so a swipe never resizes the popup: ${JSON.stringify(cardSizes)}`);
      assert.equal(await deal.getAttribute('data-daily-pass'), 'silver');
      // Eye path: badge → ₹/hr → walk-in comparison → pass → terms → button → usual price.
      const lines = await deal.locator('p, h2').evaluateAll(nodes => nodes.map(node => node.textContent.replace(/\s+/g, ' ').trim()));
      assert.deepEqual(lines, ['Today only', 'Ends in 1m', '₹87/hr PS5', '−42%42% off', 'Save up to ₹1,263',
        'Silver Pass · 20 hours · ₹1,737', 'Mon–Fri incl. holidays · unused hours expire after 30 days', 'Usually ₹3,000']);
      assert.equal(await deal.locator('s').innerText(), '₹3,000', 'the struck price is the same 20 hours at the ₹150 walk-in rate');
      const valueBox = await deal.getByRole('heading', { name: '₹87/hr PS5' }).evaluate(node => [node.scrollWidth <= node.clientWidth, parseFloat(getComputedStyle(node).lineHeight) >= node.getBoundingClientRect().height - 1]);
      assert.deepEqual(valueBox, [true, true], 'the headline stays on one line');

      const call = deal.getByRole('link', { name: 'Call to buy · ₹1,737' });
      assert.equal(await call.getAttribute('href'), 'tel:+919989562474', 'online sales off: a real call link, not a disabled button');
      await page.evaluate(() => window.setPurchaseMode('signed-in'));
      const buy = deal.getByRole('link', { name: 'Buy Silver Pass · ₹1,737' });
      assert.equal(await buy.getAttribute('href'), '/passes?select=SILVER#silver', 'without script, /passes still sells it');
      assert.ok((await buy.boundingBox()).height >= 44);
      await page.evaluate(() => window.setPurchaseMode('guest'));
      const signIn = new URL(await buy.getAttribute('href'), 'https://popup.test/');
      assert.equal(signIn.pathname, '/login');
      assert.equal(signIn.searchParams.get('callbackUrl'), '/passes?select=SILVER&pay=1&quote=173700#silver', 'after sign-in, straight to payment at the tapped price');
      assert.equal(await deal.getByRole('link', { name: 'See all passes' }).getAttribute('href'), '/passes');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: path.join(screenshots, `deal-${viewport.width}.png`), fullPage: true });

      await gtaTab.click();
      await page.waitForFunction(() => document.querySelector('[data-slide="deal"]').inert);
      const gtaTitle = dialog.getByRole('heading', { name: 'GTA 6' });
      assert.equal(await gtaTitle.evaluate(node => getComputedStyle(node).color), 'rgb(255, 79, 154)', 'GTA keeps its pink title');
      const whatsapp = dialog.getByRole('link', { name: 'Pre-book on WhatsApp' });
      assert.equal(await whatsapp.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(37, 211, 102)');
      await page.screenshot({ path: path.join(screenshots, `gta-${viewport.width}.png`), fullPage: true });
      await gtaTab.focus();
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => !document.querySelector('[data-slide="deal"]').inert);
      assert.equal(await dealTab.evaluate(tab => tab === document.activeElement), true, 'arrow keys move between tabs');

      const close = dialog.getByRole('button', { name: 'Close announcement' });
      assert.equal(await close.count(), 1, 'one shared close button');
      if (viewport.width <= 430) {
        await page.mouse.move(viewport.width / 2, viewport.height / 2);
        await page.mouse.wheel(0, 4000);
        await page.waitForTimeout(100);
        assert.ok(await inView(close, viewport), 'close stays reachable after scrolling');
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await page.locator('#behind').evaluate(button => button === document.activeElement), true);
      console.log(`PASS ${viewport.width}×${viewport.height}: deal slide, GTA slide, buy states, tabs and focus`);
      await page.close();
    }

    {
      const page = await setup({ width: 320, height: 480 });
      const bookingLink = 'https://emiguild.in/book?station=vr-fixture&package=trial';
      await page.evaluate(linkUrl => window.updatePopup({
        title: 'PlayStation VR2', eyebrow: '', subtitle: '15, 30 or 60 minutes', note: 'December 2026 offer', prices: [],
        actionType: 'link', buttonLabel: 'Book PSVR2', linkUrl,
      }), bookingLink);
      const dialog = page.getByRole('dialog', { name: "Today's deal and PlayStation VR2" });
      assert.equal(await dialog.getByRole('tab', { name: "Today's deal" }).getAttribute('aria-selected'), 'true');
      const before = await dialog.boundingBox();
      await dialog.getByRole('tab', { name: 'PlayStation VR2', exact: true }).click();
      const vr = dialog.getByRole('tabpanel', { name: 'PlayStation VR2', exact: true });
      assert.equal(await vr.locator('s').innerText(), '₹150');
      assert.equal(await vr.locator('strong').innerText(), '₹75');
      assert.ok(await vr.getByText('50% off', { exact: true }).isVisible());
      assert.equal(await vr.getByText('Regular price ₹150.', { exact: true }).count(), 1);
      assert.doesNotMatch(await vr.innerText(), /₹300|₹600|December 2026 offer/);
      const book = vr.getByRole('link', { name: 'Book PSVR2', exact: true });
      assert.equal(await book.getAttribute('href'), bookingLink);
      assert.ok(await inView(book, { height: 480 }));
      const after = await dialog.boundingBox();
      assert.equal(after.height, before.height);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.evaluate(() => window.setDealEnabled(false));
      const vrOnly = page.getByRole('dialog', { name: 'PlayStation VR2', exact: true });
      await vrOnly.getByText('₹75', { exact: true }).waitFor();
      await page.clock.setFixedTime(new Date('2026-12-31T18:30:00Z'));
      await page.evaluate(() => window.setPsvr2DiscountPercent(50));
      assert.equal(await vrOnly.locator('strong').innerText(), '₹75', 'January does not end a saved promotion');
      await page.evaluate(() => window.setPsvr2DiscountPercent(20));
      await vrOnly.getByText('20% off', { exact: true }).waitFor();
      assert.equal(await vrOnly.locator('strong').innerText(), '₹120');
      await page.evaluate(() => window.setPsvr2DiscountPercent(0));
      await vrOnly.getByText(/^Starts from\s*₹150\s*for 15 min$/).waitFor();
      assert.equal(await vrOnly.locator('s').count(), 0);
      assert.doesNotMatch(await vrOnly.innerText(), /% off|December 2026 offer/);
      await page.close();
      console.log('PASS the PSVR2 slide shows only the live starting price at 320px');
    }

    {
      // Signed in, one tap on Buy opens Razorpay for the shown price; no /passes stop in between.
      const page = await setup({ width: 390, height: 844 });
      const quotes = [];
      await page.route('https://popup.test/api/payments/passes/links', route => {
        quotes.push(route.request().postDataJSON());
        return route.fulfill({ json: { purchase: { id: 'p1' }, url: 'https://rzp.io/popup-fixture' } });
      });
      await page.route('https://rzp.io/popup-fixture', route => route.fulfill({ contentType: 'text/html', body: '<h1>Razorpay</h1>' }));
      await page.evaluate(() => window.setPurchaseMode('signed-in'));
      const buy = page.getByRole('dialog', { name: both }).getByRole('link', { name: 'Buy Silver Pass · ₹1,737' });
      await buy.click();
      await page.waitForURL('https://rzp.io/popup-fixture');
      await page.goBack();
      await page.waitForFunction(() => typeof window.setPurchaseMode === 'function');
      await page.evaluate(() => window.setPurchaseMode('signed-in'));
      if (!await buy.isVisible()) await page.getByRole('button', { name: "Today's Pass Deal" }).click();
      await buy.click();
      await page.waitForURL('https://rzp.io/popup-fixture');
      assert.deepEqual(quotes, [
        { passType: 'SILVER', amountPaise: 173700 },
        { passType: 'SILVER', amountPaise: 173700 },
      ]);
      await page.close();
      console.log('PASS one tap from the popup to Razorpay and retry after browser Back');
    }

    const page = await setup({ width: 1280, height: 800 });
    const carousel = page.getByRole('dialog', { name: both });
    await page.evaluate(() => window.updatePopup({ enabled: false }));
    const dealOnly = page.getByRole('dialog', { name: '₹87/hr PS5' });
    await dealOnly.waitFor();
    assert.equal(await dealOnly.getByRole('tablist').count(), 0, 'one slide needs no tabs');
    const closeBox = await dealOnly.getByRole('button', { name: 'Close announcement' }).boundingBox();
    const timerBox = await dealOnly.getByRole('timer').boundingBox();
    assert.ok(timerBox.x + timerBox.width <= closeBox.x, 'the close button does not cover the countdown');
    await page.evaluate(() => { window.setDealEnabled(false); window.updatePopup({ enabled: true }); });
    const gtaOnly = page.getByRole('dialog', { name: 'GTA 6' });
    await gtaOnly.waitFor();
    assert.equal(await gtaOnly.locator('[data-daily-pass]').count(), 0);
    await page.evaluate(() => window.updatePopup({ enabled: false }));
    await gtaOnly.waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('link', { name: 'Monthly Passes' }).getAttribute('href'), '/passes');

    await page.evaluate(() => { window.setHomeRevealed(false); window.setDealEnabled(true); window.updatePopup({ enabled: true, frequency: 'every_visit' }); });
    await page.waitForTimeout(450);
    assert.equal(await carousel.count(), 0, 'home readiness delays the popup');
    await page.evaluate(() => window.setHomeRevealed(true));
    await carousel.waitFor();
    await carousel.getByRole('button', { name: 'Close announcement' }).click();
    await page.reload();
    await page.waitForTimeout(700);
    assert.equal(await carousel.count(), 0, 'daily default suppresses automatic reopening on reload');
    await page.evaluate(() => window.updatePopup({ frequency: 'every_visit' }));
    await carousel.waitFor({ timeout: 5000 });
    console.log('PASS once per day and every visit popup settings');
    await carousel.getByRole('button', { name: 'Close announcement' }).click();
    const reopen = page.getByRole('button', { name: "Today's Pass Deal" });
    await reopen.click();
    await carousel.waitFor();
    await carousel.getByRole('button', { name: 'Close announcement' }).click();
    assert.equal(await reopen.evaluate(button => button === document.activeElement), true);

    await reopen.click();
    await carousel.getByRole('timer').getByText('1m', { exact: true }).waitFor();
    await page.clock.setFixedTime(afterMidnightIst);
    await carousel.locator('[data-daily-pass="gold"]').waitFor({ timeout: 25000 });
    assert.ok(await carousel.getByText('Gold Pass · 30 hours · ₹2,666', { exact: true }).isVisible(), 'the next IST day brings the next deal');
    console.log('PASS midnight rollover refreshes to the next day\'s deal');
    await carousel.getByRole('button', { name: 'Close announcement' }).click();
    await page.reload();
    await carousel.waitFor({ timeout: 5000 });
    await carousel.getByRole('button', { name: 'Close announcement' }).click();

    await page.evaluate(() => { window.setPick({ id: 'silver', percent: 32, price: 1737 }); window.showAdminSettings(); });
    await page.locator('#edit-setting-home-popup').click();
    const editor = page.getByRole('dialog');
    const preview = editor.locator('[data-daily-pass]');
    await preview.waitFor();
    assert.equal(await preview.getAttribute('data-daily-pass'), 'silver', 'preview shows today\'s locked deal');
    assert.ok(await editor.getByRole('switch', { name: 'Daily pass deal' }).isVisible());
    const showAnnouncement = editor.getByRole('switch', { name: 'Show announcement' });
    const gtaPreset = editor.getByRole('button', { name: 'Load GTA 6', exact: true });
    const vrPreset = editor.getByRole('button', { name: 'Load PlayStation VR2', exact: true });
    const bookingUrl = '/book?station=vr-fixture&package=trial';
    assert.equal(await editor.getByLabel('Title', { exact: true }).inputValue(), 'GTA 6');
    await showAnnouncement.click();
    await vrPreset.click();
    assert.equal(await showAnnouncement.getAttribute('aria-checked'), 'false', 'the preset preserves the disabled announcement');
    assert.equal(await editor.getByLabel('Website link', { exact: true }).inputValue(), bookingUrl);
    assert.equal(await page.evaluate(() => window.savedSettings === undefined), true, 'loading a preset only edits the draft');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await editor.waitFor({ state: 'detached' });

    await page.locator('#edit-setting-home-popup').click();
    assert.equal(await editor.getByLabel('Title', { exact: true }).inputValue(), 'GTA 6', 'Cancel preserves the current announcement');
    assert.equal(await showAnnouncement.getAttribute('aria-checked'), 'true');
    const frequency = editor.getByLabel('Popup frequency', { exact: true });
    assert.equal(await frequency.inputValue(), 'daily');
    await frequency.selectOption('every_visit');
    assert.equal(await editor.getByLabel(/offer price|regular price/i).count(), 0, 'prices come from the catalogue');
    const pool = editor.getByRole('region', { name: 'Passes in rotation' });
    await pool.getByRole('button', { name: 'Remove Silver Pass' }).click();
    assert.notEqual(await preview.getAttribute('data-daily-pass'), 'silver', 'removed pass leaves the preview');
    await vrPreset.click();
    await gtaPreset.click();
    assert.equal(await editor.getByLabel('Title', { exact: true }).inputValue(), 'GTA 6');
    assert.equal(await editor.getByLabel('Button', { exact: true }).inputValue(), 'whatsapp');
    assert.equal(await editor.getByLabel('Price 1 amount', { exact: true }).inputValue(), '250');
    await vrPreset.click();
    await editor.getByLabel('Subtitle', { exact: true }).fill('VR gaming at the café');
    await editor.getByRole('tab', { name: 'PlayStation VR2', exact: true }).click();
    const announcement = editor.getByRole('tabpanel', { name: 'PlayStation VR2', exact: true });
    assert.equal(await announcement.getByRole('link', { name: 'Book PSVR2', exact: true }).getAttribute('href'), bookingUrl);
    assert.equal(await announcement.locator('s').innerText(), '₹150');
    assert.equal(await announcement.locator('strong').innerText(), '₹75');
    assert.ok(await announcement.getByText('50% off', { exact: true }).isVisible());
    assert.ok(await announcement.getByText('VR gaming at the café', { exact: true }).isVisible());
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.waitFor({ state: 'detached' });
    const saved = await page.evaluate(() => window.savedSettings);
    assert.deepEqual(JSON.parse(saved.pass_deal_pool), ['bronze', 'gold', 'black', 'apex']);
    assert.equal(saved.pass_deal_enabled, 'true');
    const savedPopup = JSON.parse(saved.home_popup);
    assert.equal(savedPopup.frequency, 'every_visit');
    assert.equal(savedPopup.title, 'PlayStation VR2');
    assert.equal(savedPopup.enabled, true);
    assert.equal(savedPopup.actionType, 'link');
    assert.equal(savedPopup.buttonLabel, 'Book PSVR2');
    assert.equal(savedPopup.linkUrl, bookingUrl);
    assert.equal(savedPopup.subtitle, 'VR gaming at the café');
    assert.deepEqual(savedPopup.prices, []);
    assert.equal(Object.hasOwn(savedPopup, 'passCards'), false);

    const editPromotion = page.locator('#edit-setting-psvr2-promotion');
    const promotion = page.getByRole('dialog', { name: 'PSVR2 Promotion', exact: true });
    const enabled = promotion.getByRole('switch', { name: 'Enable PSVR2 promotion' });
    const percentage = promotion.getByLabel('Discount percentage');
    const savePromotion = promotion.getByRole('button', { name: 'Save', exact: true });
    await editPromotion.click();
    assert.equal(await enabled.getAttribute('aria-checked'), 'true');
    assert.equal(await percentage.inputValue(), '50');
    await enabled.click();
    await percentage.fill('100');
    await savePromotion.click();
    await page.getByText('Enter a whole discount percentage from 1 to 99.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.savedSettings.psvr2_promotion), undefined);
    await promotion.getByRole('button', { name: 'Cancel', exact: true }).click();
    await promotion.waitFor({ state: 'detached' });
    await editPromotion.click();
    assert.equal(await enabled.getAttribute('aria-checked'), 'true');
    assert.equal(await percentage.inputValue(), '50');
    await enabled.click();
    await percentage.fill('20');
    await savePromotion.click();
    await promotion.waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => JSON.parse(window.savedSettings.psvr2_promotion)), { enabled: false, percent: 20 });

    await page.locator('#edit-setting-home-popup').click();
    await editor.getByRole('tab', { name: 'PlayStation VR2', exact: true }).click();
    assert.equal(await announcement.locator('strong').innerText(), '₹150');
    assert.equal(await announcement.locator('s').count(), 0);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await editor.waitFor({ state: 'detached' });

    await editPromotion.click();
    assert.equal(await enabled.getAttribute('aria-checked'), 'false');
    assert.equal(await percentage.inputValue(), '20');
    await enabled.click();
    await savePromotion.click();
    await promotion.waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => JSON.parse(window.savedSettings.psvr2_promotion)), { enabled: true, percent: 20 });
    await page.locator('#edit-setting-home-popup').click();
    await editor.getByRole('tab', { name: 'PlayStation VR2', exact: true }).click();
    assert.equal(await announcement.locator('strong').innerText(), '₹120');
    assert.ok(await announcement.getByText('20% off', { exact: true }).isVisible());
    console.log('PASS Admin can cancel, turn the PSVR2 promotion off, and restore the saved percentage');
    await page.close();
    const noVrPage = await setup({ width: 390, height: 844 });
    await noVrPage.evaluate(() => window.showAdminSettings(false));
    await noVrPage.locator('#edit-setting-home-popup').click();
    const noVrEditor = noVrPage.getByRole('dialog', { name: 'Home Popup', exact: true });
    assert.ok(await noVrEditor.getByRole('button', { name: 'Load PlayStation VR2', exact: true }).isDisabled());
    assert.ok(await noVrEditor.getByRole('button', { name: 'Load GTA 6', exact: true }).isEnabled());
    await noVrPage.close();
    assert.deepEqual(errors, []);
    console.log(`PASS GTA 6 and PSVR2 presets, live preview, Cancel and Save; screenshots: ${screenshots}`);
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
