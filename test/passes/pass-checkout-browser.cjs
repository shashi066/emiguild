const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium } = require('playwright');

const origin = 'https://emiguild.example';
const purchaseId = 'cfc242bb-c80b-47cb-b0ad-17ee25608d30';
const memberships = [
  { passType: 'GUILD_HERO', name: 'Guild Hero', amountPaise: 49900, validityDays: 30, anchor: 'guild-hero', rules: ['Eligible solo bookings.'] },
  { passType: 'GUILD_MASTER', name: 'Guild Master', amountPaise: 99900, validityDays: 30, anchor: 'guild-master', rules: ['Eligible solo and squad bookings.'] },
];

async function run() {
  const bundle = await build({
    stdin: { contents: `
      import { createRoot } from 'react-dom/client';
      import PassCheckout, { BuyPassButton } from './app/passes/PassCheckout';
      import {TimedIntroBoundary} from './components/TimedIntroBoundary';
      const query = new URLSearchParams(location.search);
      const offer = { passType: 'BRONZE', name: 'Bronze Pass', amountPaise: 129900, validityDays: 30, anchor: 'bronze', rules: ['10 hours for PS5, Monday to Friday.', 'Book 30 minutes to 12 hours at a time.'] };
      const memberships = ${JSON.stringify(memberships)};
      createRoot(document.getElementById('root')).render(<TimedIntroBoundary durationMs={80} loader={<p>Loading</p>}>
        <PassCheckout offers={[offer, ...memberships]} initialSalesAvailable={!query.has('paused')} signedIn={!query.has('guest')}
          selectedType={query.get('select') || undefined} autoPayQuote={query.get('pay') === '1' ? Number(query.get('quote')) : undefined} returnPurchaseId={query.get('purchase') || undefined}>
          <section id="bronze"><BuyPassButton offer={offer} /></section>
          {memberships.map(plan => <section key={plan.anchor} id={plan.anchor}><BuyPassButton offer={plan} /></section>)}
          <section id="questions"><h2>Questions</h2></section>
        </PassCheckout>
      </TimedIntroBoundary>);
    `, resolveDir: process.cwd(), sourcefile: 'checkout-fixture.tsx', loader: 'tsx' },
    bundle: true, write: false, outdir: 'checkout-memory', platform: 'browser', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.module.css': 'local-css' },
    plugins: [{ name: 'fixture-link', setup(plugin) {
      plugin.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export default function Link(props) { return <a {...props}/> }', loader: 'jsx', resolveDir: process.cwd() }));
    } }],
  });
  const script = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 700 } });
    let checkoutRequests = 0;
    let rechecks = 0;
    let purchase;
    let failNextStatus = false;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(`${origin}/**`, async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/passes') return route.fulfill({ contentType: 'text/html', body: `<style>${css}</style><main id="root"></main><script>${script}</script>` });
      if (url.pathname === '/api/payments/passes') {
        if (failNextStatus) {
          failNextStatus = false;
          return route.fulfill({ status: 503, json: { error: 'Payment status is unavailable. Please try again.' } });
        }
        return route.fulfill({ json: { purchases: purchase ? [purchase] : [], salesAvailable: true } });
      }
      if (url.pathname.endsWith('/links')) {
        checkoutRequests++;
        const { amountPaise, passType } = request.postDataJSON();
        assert.equal(passType, 'BRONZE');
        if (amountPaise === 129900) return route.fulfill({ status: 409, json: { code: 'PRICE_CHANGED', error: 'The price changed. Confirm the current price to continue.', amountPaise: 140000, validityDays: 30 } });
        assert.equal(amountPaise, 140000);
        purchase = { id: purchaseId, passType, label: 'Bronze Pass', amountPaise, validityDays: 30, totalHours: 10, status: 'PENDING', passId: null, refundedPaise: 0 };
        return route.fulfill({ json: { purchase, url: 'https://rzp.io/checkout-fixture' } });
      }
      if (url.pathname.endsWith(`/${purchaseId}`)) {
        if (request.method() === 'POST') {
          if (request.postDataJSON().action === 'resume') return route.fulfill({ json: { purchase, url: 'https://rzp.io/checkout-fixture' } });
          assert.deepEqual(request.postDataJSON(), { action: 'recheck' });
          rechecks++;
          purchase.status = 'FULFILLED';
          purchase.passId = 'issued-pass';
        }
        return route.fulfill({ json: { purchase } });
      }
      return route.fulfill({ status: 404 });
    });
    await page.route('https://rzp.io/checkout-fixture', route => route.fulfill({ contentType: 'text/html',
      body: `<a href="${origin}/passes?purchase=${purchaseId}&payment_return=1">Return after payment</a>`,
    }));

    await page.goto(`${origin}/passes?guest=1`);
    const loginHref = await page.getByRole('link', { name: 'Sign in to buy Bronze Pass, ₹1,299', exact: true }).getAttribute('href');
    assert.equal(new URL(loginHref, origin).searchParams.get('callbackUrl'), '/passes?select=BRONZE&pay=1&quote=129900#bronze', 'after sign-in, straight to payment');
    for (const plan of memberships) {
      const href = await page.getByRole('link', { name: `Sign in to buy ${plan.name}, ₹${plan.amountPaise / 100}`, exact: true }).getAttribute('href');
      assert.equal(new URL(href, origin).searchParams.get('callbackUrl'), `/passes?select=${plan.passType}&pay=1&quote=${plan.amountPaise}#${plan.anchor}`);
    }

    await page.goto(`${origin}/passes?guest=1&paused=1`);
    for (const plan of memberships) {
      const call = page.getByRole('link', { name: `Call to buy ${plan.name}, ₹${plan.amountPaise / 100}`, exact: true });
      await call.waitFor();
      assert.equal(await call.getAttribute('href'), 'tel:+919989562474', 'paused sales offer a real call link');
    }

    await page.goto(`${origin}/passes`);
    for (const plan of memberships) {
      assert.ok(await page.getByRole('button', { name: `Buy ${plan.name} · ₹${plan.amountPaise / 100}`, exact: true }).isEnabled());
    }
    assert.equal(await page.getByRole('region', { name: 'Review your purchase' }).count(), 0, 'no review step before Buy');

    // A link someone sent cannot start a payment: without a Buy tap in this tab, only the review step opens.
    await page.goto(`${origin}/passes?select=BRONZE&pay=1&quote=129900#bronze`);
    await page.getByRole('heading', { name: 'Review your purchase' }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(checkoutRequests, 0, 'a crafted link does not auto-pay');

    // Back from sign-in, but the price moved while signing in: no payment starts; the new price is shown to confirm.
    await page.evaluate(() => sessionStorage.setItem('emiguild-pass-autopay', 'BRONZE:97500'));
    await page.goto(`${origin}/passes?select=BRONZE&pay=1&quote=97500#bronze`);
    await page.getByRole('alert').getByText('The price changed to ₹1,299 while you were signing in.', { exact: false }).waitFor();
    assert.equal(checkoutRequests, 0, 'no payment at a price the customer did not tap');
    assert.ok(await page.getByRole('button', { name: 'Continue to Razorpay' }).isVisible());

    // Back from sign-in at the same price: payment starts without another tap. This quote is stale on the server, so the new price is shown to confirm.
    await page.evaluate(() => sessionStorage.setItem('emiguild-pass-autopay', 'BRONZE:129900'));
    await page.goto(`${origin}/passes?select=BRONZE&pay=1&quote=129900#bronze`);
    await page.getByRole('alert').getByText('The price changed.', { exact: false }).waitFor();
    assert.equal(checkoutRequests, 1, 'payment started once, by itself');
    assert.equal(new URL(page.url()).searchParams.has('pay') || new URL(page.url()).searchParams.has('quote'), false, 'a reload or Back cannot start another payment');

    failNextStatus = true;
    await page.goto(`${origin}/passes?status-retry=1#bronze`);
    await page.getByRole('alert').getByText('Payment status is unavailable.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Try again' }).click();
    const buy = page.getByRole('button', { name: 'Buy Bronze Pass · ₹1,299', exact: true });
    await buy.waitFor();
    assert.ok((await buy.boundingBox()).height >= 44, 'Buy button meets the 44px touch target');

    await page.goto(`${origin}/passes?select=BRONZE#bronze`);
    await page.getByRole('heading', { name: 'Review your purchase' }).waitFor();
    await page.getByText('10 hours for PS5, Monday to Friday.', { exact: true }).waitFor();
    await page.getByText('Book 30 minutes to 12 hours at a time.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'pass-purchases');
    await page.getByRole('button', { name: 'Back to passes' }).click();
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Buy Bronze Pass · ₹1,299');
    // One tap: Buy asks for the payment link at once. The quote is stale, so the review opens with the new price.
    await page.getByRole('button', { name: 'Buy Bronze Pass · ₹1,299', exact: true }).click();
    await page.getByRole('alert').getByText('The price changed.', { exact: false }).waitFor();
    assert.ok(await page.getByText('₹1,400', { exact: false }).isVisible());
    assert.equal(checkoutRequests, 2);
    assert.equal(await page.getByRole('link', { name: 'Purchase and refund terms' }).getAttribute('href'), '/passes/terms');
    await page.getByRole('button', { name: 'Continue to Razorpay' }).click();
    await page.waitForURL('https://rzp.io/checkout-fixture');
    assert.equal(browser.contexts()[0].pages().length, 1);
    await page.goBack();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await page.getByText('If money has left your account, do not pay again.', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Resume checkout' }).click();
    await page.waitForURL('https://rzp.io/checkout-fixture');
    await page.getByRole('link', { name: 'Return after payment' }).click();
    await page.getByText('Pass issued', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'View My Passes' }).getAttribute('href'), '/my-bookings?tab=pass');
    assert.equal(rechecks, 1);

    await page.goto(`${origin}/passes`);
    const history = page.locator('details').filter({ hasText: 'Purchase history' });
    await history.waitFor();
    assert.equal(await page.locator('#pass-purchases').count(), 0, 'past purchases do not add a panel above the offers');
    assert.equal(await history.evaluate(element => !!(document.getElementById('questions').compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
    await history.getByText('Purchase history', { exact: true }).click();
    await history.getByRole('button', { name: /Bronze Pass.*Pass issued/ }).click();
    await page.waitForFunction(() => document.activeElement.id === 'pass-purchases');
    assert.ok(await page.getByRole('link', { name: 'View My Passes' }).isVisible());

    assert.deepEqual(errors, []);
    console.log('Passed one-tap Buy, sign-in straight to payment, status retry, price confirmation, same-tab checkout, fulfilled receipt, and history after the catalogue.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
