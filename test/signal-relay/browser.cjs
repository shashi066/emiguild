const assert = require('node:assert/strict');
const { createHash, createHmac, randomUUID } = require('node:crypto');
const { chromium } = require('playwright');

const base = process.env.SIGNAL_RELAY_PREVIEW_URL;
const gamePath = '/balloon-pump';
const numericOdds = /\d+ in \d+ chance to pop|33(?:\.\d+)?%/i;
const rulesVersion = 9;
const instagramUrl = 'https://www.instagram.com/theemiguild/';
const password = process.env.SIGNAL_RELAY_PLAYER_PASSWORD;
const secret = process.env.SIGNAL_RELAY_PILOT_SECRET;
assert.equal(new URL(base).hostname, '127.0.0.1');
assert.ok(password?.startsWith('Pilot-') && /^[a-f0-9]{64}$/.test(secret));

function seedForPumps(userId, day, clears, previousRunId) {
  const derive = purpose => createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(JSON.stringify(previousRunId ? [purpose, rulesVersion, userId, day, previousRunId] : [purpose, rulesVersion, userId, day])).digest('hex');
  const roundId = derive('signal-relay/run');
  const roundSeed = Buffer.from(derive('signal-relay/server-seed'), 'hex');
  for (let n = 0; n < 10000; n += 1) {
    const seed = createHash('sha256').update(String(n)).digest('hex');
    const matches = clears.every((clear, index) => {
      for (let block = 0; ; block += 1) {
        const draw = createHmac('sha256', roundSeed)
          .update(JSON.stringify(['signal-relay/draw', rulesVersion, roundId, seed, index + 1, block])).digest().find(byte => byte < 255);
        if (draw !== undefined) return (draw % 3 < 2) === clear;
      }
    });
    if (matches) return Array.from(Buffer.from(seed, 'hex'));
  }
  throw new Error('Could not select the fixture outcome.');
}

async function signIn(page, email, accountPassword = password, useLegacyCallback = false) {
  await page.goto(`${base}${gamePath}`);
  const gate = page.getByRole('link', { name: 'Sign in to play', exact: true });
  await gate.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Pump', exact: true }).count(), 0);
  const callback = new URL(await gate.getAttribute('href'), base);
  assert.equal(callback.pathname, '/login');
  assert.equal(callback.searchParams.get('callbackUrl'), gamePath);
  await gate.click();
  const signInHeading = page.getByText('Sign in to play Balloon Pump', { exact: true });
  await signInHeading.waitFor();
  if (useLegacyCallback) {
    await page.goto(`${base}/login?callbackUrl=%2Fsignal-relay`);
    await signInHeading.waitFor();
  }
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(accountPassword);
  await page.locator('#login-form button[type=submit]').click();
  await page.waitForURL(`${base}${gamePath}`);
  await page.getByRole('heading', { name: 'Balloon Pump', exact: true }).waitFor();
  return page.getByRole('button', { name: 'Pump', exact: true });
}

async function controlPumps(page, clears) {
  const state = await (await page.request.get(`${base}/api/signal-relay`)).json();
  const session = await (await page.request.get(`${base}/api/auth/session`)).json();
  await page.evaluate(bytes => {
    const original = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = values => {
      if (values instanceof Uint8Array && values.length === 32) {
        crypto.getRandomValues = original;
        values.set(bytes);
        return values;
      }
      return original(values);
    };
  }, seedForPumps(session.user.id, state.day, clears, state.run?.day === state.day ? state.run.id : undefined));
  return state;
}

function assertStableBounds(before, after, label = 'Button slot') {
  assert.ok(before && after);
  for (const dimension of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(before[dimension] - after[dimension]) < 1,
      `${label} changed ${dimension} from ${before[dimension]} to ${after[dimension]}`);
  }
}

function boardBounds(page) {
  return page.locator('[data-balloon-board]').evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + window.scrollX, y: y + window.scrollY, width, height };
  });
}

async function assertStaticFocusWithoutOutline(page, target) {
  await target.waitFor();
  const element = await target.elementHandle();
  try {
    await page.waitForFunction(node => document.activeElement === node, element);
    const state = await target.evaluate(node => ({
      tabIndex: node.tabIndex,
      outline: getComputedStyle(node).outlineStyle,
    }));
    assert.deepEqual(state, { tabIndex: -1, outline: 'none' });
  } finally {
    await element.dispose();
  }
}

async function assertKeyboardFocusRing(button) {
  assert.ok(await button.evaluate(element => {
    const style = getComputedStyle(element);
    return document.activeElement === element && element.matches(':focus-visible')
      && style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
  }), 'Keyboard focus should stay visible on action buttons');
}

async function shortRoundControls(page, pump, collect) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const { width, height } = page.viewportSize();
  const bounds = await Promise.all([pump.boundingBox(), collect.boundingBox()]);
  for (const [index, box] of bounds.entries()) {
    const name = index === 0 ? 'Pump' : 'Collect';
    assert.ok(box && box.height >= 48, `${name} needs a 48px touch target`);
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height,
      `${name} is outside the ${width}×${height} viewport at scroll zero (bounds: ${JSON.stringify(box)})`);
  }
  assert.ok(bounds[1].x + bounds[1].width < bounds[0].x, 'The controls must have separate targets');
  for (const button of [pump, collect]) {
    assert.ok(await button.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return Boolean(target && element.contains(target));
    }), 'Another element covers a control');
  }
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  return bounds;
}

async function assertDecisionFitsAbovePump(page, pumpBounds) {
  const { width } = page.viewportSize();
  assert.equal(await page.getByText(numericOdds).count(), 0);
  const decision = page.locator('#balloon-next-pump');
  assert.equal(await decision.isVisible(), true);
  const box = await decision.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= pumpBounds.y,
    `Next reward must fit above Pump at ${width}px (bounds: ${JSON.stringify(box)})`);
}

async function checkUncappedUI(page) {
  const game = page.locator('section[aria-labelledby="balloon-title"]');
  assert.equal(await game.locator('[data-pump-stage]').count(), 0);
  assert.doesNotMatch(await game.innerText(), /of \d+ cleared|up to 10 min|auto-collect/i);
}

function hasIdleBalloon(art) {
  return art.evaluate(element => element.matches('[data-idle]') || element.querySelector('[data-idle]') !== null);
}

async function poseWidth(art) {
  const width = Number(await art.getAttribute('data-pose-width'));
  assert.ok(Number.isFinite(width) && width > 0, 'Balloon pose should have a positive finite width');
  return width;
}

function paintedBalloonWidth(canvas, greaterThan = -1) {
  return canvas.evaluate(async (element, minimum) => {
    // Read after the canvas effect has painted, including in the reduced-motion path.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { width, height } = element;
    const context = element.getContext('2d');
    const deadline = performance.now() + 3000;
    let paintedWidth;
    do {
      const pixels = context.getImageData(0, 0, width, height).data;
      let left = width;
      let right = -1;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (pixels[(y * width + x) * 4 + 3] < 128) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
        }
      }
      paintedWidth = Math.max(0, right - left + 1);
      if (paintedWidth > minimum) break;
      await new Promise(resolve => requestAnimationFrame(resolve));
    } while (performance.now() < deadline);
    return paintedWidth;
  }, greaterThan);
}

function watchPopFrames(art) {
  return art.evaluate(element => {
    const canvas = element.querySelector('canvas');
    const context = canvas.getContext('2d');
    const { width, height } = canvas;
    const deadline = performance.now() + 3_000;
    const frames = [];
    let start;
    window.balloonPopFrames = new Promise(resolve => {
      function record(now) {
        if (element.hasAttribute('data-popped')) {
          start ??= now;
          const pixels = context.getImageData(0, 0, width, height).data;
          let left = width;
          let right = -1;
          for (let y = 0; y < height; y += 3) {
            for (let x = 0; x < width; x += 3) {
              // Include the fading fragments and ring, which can be more translucent than latex.
              if (pixels[(y * width + x) * 4 + 3] < 28) continue;
              left = Math.min(left, x);
              right = Math.max(right, x);
            }
          }
          frames.push({ ms: now - start, width: Math.max(0, right - left + 1), fresh: element.hasAttribute('data-burst') });
        }
        if ((start !== undefined && now - start >= 480) || now >= deadline) resolve(frames);
        else requestAnimationFrame(record);
      }
      requestAnimationFrame(record);
    });
  });
}

function watchPumpAnimations(page) {
  return page.evaluate(() => {
    const animate = Element.prototype.animate;
    window.pumpAnimations = [];
    window.airPulses = [];
    Element.prototype.animate = function (keyframes, options) {
      const result = animate.call(this, keyframes, options);
      const part = this.matches('[data-pedal]') ? 'pedal' : this.matches('[data-bellows]') ? 'bellows' : null;
      if (part) window.pumpAnimations.push({ part, animation: result });
      if (this.matches('[data-air-pulse]')) window.airPulses.push(result);
      return result;
    };
  });
}

function pumpMotionFrames(page) {
  return page.evaluate(() => window.pumpAnimations.map(({ part, animation }) => ({
    part,
    duration: animation.effect.getComputedTiming().duration,
    frames: animation.effect.getKeyframes().map(frame => {
      const matrix = new DOMMatrix(frame.transform || undefined);
      return { offset: frame.computedOffset, angle: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI, scale: matrix.d };
    }),
  })));
}

async function checkGuestSignIn(browser) {
  const guest = await browser.newPage({ viewport: { width: 375, height: 760 } });
  try {
    const requests = [];
    guest.on('request', request => {
      const url = new URL(request.url());
      if (url.origin === base && ['/api/signal-relay', '/api/play-time'].includes(url.pathname)) {
        requests.push(`${request.method()} ${url.pathname}`);
      }
    });
    await guest.goto(`${base}${gamePath}`);
    const signIn = guest.getByRole('link', { name: 'Sign in to play', exact: true });
    await signIn.waitFor();

    const game = guest.getByRole('region', { name: 'Balloon Pump', exact: true });
    assert.equal(await game.getByText(/sign in and get a Balloon Token to play/i).isVisible(), true);
    assert.equal(await game.getByRole('button', { name: /^(Pump\b|Try one pump|Practice\b|Collect\b)/i }).count(), 0);
    assert.equal(await guest.getByRole('link', { name: 'View balance' }).count(), 0);
    const callback = new URL(await signIn.getAttribute('href'), base);
    assert.equal(callback.pathname, '/login');
    assert.equal(callback.searchParams.get('callbackUrl'), gamePath);
    await signIn.click();
    await guest.getByText('Sign in to play Balloon Pump', { exact: true }).waitFor();
    assert.deepEqual(requests, [], 'Guest sign-in handoff should not request Balloon Pump or Extra Play Time.');
    console.log('Chrome verified guest sign-in handoff without a practice control or game and wallet requests.');
  } finally {
    await guest.close();
  }
}

async function checkMidnightClaim(page, endpoint) {
  await page.context().route(instagramUrl, route => route.fulfill({ body: 'Instagram stub' }), { times: 1 });
  await page.route(endpoint + '/review-token', route => route.fulfill({
    status: 409, json: { code: 'STALE_DATE', error: 'A new day started. Refresh before claiming your token.' },
  }), { times: 1 });
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: /Visit our Instagram/ }).click();
  await (await popup).close();
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  await retry.click();
  await retry.waitFor({ state: 'hidden' });
  assert.equal((await (await page.request.get(endpoint)).json()).review.claimed, false);
}

async function checkInstagramLink(page, endpoint) {
  const before = await (await page.request.get(endpoint)).json();
  const review = page.getByRole('link', { name: /Visit our Instagram/ });
  await review.waitFor();
  assert.equal(await review.getAttribute('href'), instagramUrl);
  assert.equal(await review.getAttribute('target'), '_blank');
  assert.match(await review.getAttribute('rel'), /noopener/);
  const intercept = route => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Instagram destination test</title>' });
  await page.context().route(instagramUrl, intercept);
  try {
    const response = before.review.claimed ? null : page.waitForResponse(result => result.url() === endpoint + '/review-token' && result.request().method() === 'POST');
    const popupPromise = page.waitForEvent('popup');
    await review.click();
    const popup = await popupPromise;
    await popup.waitForLoadState();
    assert.equal(popup.url(), instagramUrl);
    await popup.close();
    if (response) assert.equal((await response).status(), 200);
  } finally {
    await page.context().unroute(instagramUrl, intercept);
  }
  const after = await (await page.request.get(endpoint)).json();
  assert.equal(after.review.claimed, true);
  assert.equal(after.tokenCount, before.tokenCount + (before.review.claimed ? 0 : 1));
  assert.deepEqual(after.run, before.run);
  await page.getByRole('link', { name: /Visit our Instagram/ }).waitFor();
}

async function assertExhaustedReset(page, endpoint, pump) {
  const gameRequests = [];
  const trackRequest = request => {
    if (request.url() === endpoint) gameRequests.push(request.method());
  };
  const reset = page.getByRole('button', { name: 'Reset balloon', exact: true });
  await reset.waitFor();
  page.on('request', trackRequest);
  try {
    await reset.click();
    await page.getByText('Get a token to play', { exact: true }).waitFor();
    assert.equal(await page.getByText('+1 token per booking check-in', { exact: true }).isVisible(), true);
    assert.equal(await reset.count(), 0);
    assert.equal(await pump.count(), 0);
    assert.equal(await page.getByRole('button', { name: /^Collect\b/ }).count(), 0);
    assert.ok(await hasIdleBalloon(page.locator('[data-balloon-art]')));

    assert.deepEqual(gameRequests, [], 'Reset should only clear local presentation.');
  } finally {
    page.off('request', trackRequest);
  }
}

async function checkFirstPumpPop(browser, endpoint) {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
  try {
    const email = 'signal-first-pop@example.test';
    const registered = await page.request.post(`${base}/api/register`, {
      data: { name: 'First pump fixture', email, password, phone: '0000000000' },
    });
    assert.equal(registered.status(), 201);
    const pump = await signIn(page, email);
    await checkInstagramLink(page, endpoint);

    await controlPumps(page, [false]);
    const readyBoard = await boardBounds(page);
    const inGame = request => request.url() === endpoint && request.method() === 'POST';
    const response = page.waitForResponse(candidate => inGame(candidate.request()));
    await pump.click();
    const result = await response;
    assert.equal(result.status(), 200);
    const state = await result.json();
    assert.equal(state.dailyAttempt, 'used');
    assert.equal(state.run.status, 'LOST');
    assert.equal(state.run.stage, 0);
    assert.equal(state.run.version, 1);
    assert.equal(state.run.returnMinutes, 0);
    assert.equal(state.run.ticket, null);
    assert.equal(state.run.proof.version, rulesVersion);
    await assertStaticFocusWithoutOutline(page, page.getByRole('heading', { name: 'Balloon popped', exact: true }));
    await page.getByText('No minutes collected.', { exact: true }).waitFor();
    assert.equal(await page.getByText('Popped on pump 1', { exact: true }).isVisible(), true);
    assert.equal(await page.getByRole('link', { name: 'View balance' }).count(), 0);
    assertStableBounds(readyBoard, await boardBounds(page), 'Board on first-pump pop');
    await assertExhaustedReset(page, endpoint, pump);
    assertStableBounds(readyBoard, await boardBounds(page), 'Board on exhausted reset');
    const denied = await page.request.post(endpoint, {
      data: { action: 'start', requestId: randomUUID(), commitment: state.commitment, clientSeed: 'b'.repeat(64) },
      headers: { 'X-Expected-User-Id': (await (await page.request.get(base + '/api/auth/session')).json()).user.id, Origin: base },
    });
    assert.equal(denied.status(), 409);
    assert.equal((await denied.json()).code, 'NO_TOKEN');
  } finally {
    await page.close();
  }
}

async function setTournamentsVisibility(page, enabled) {
  const settingsUrl = `${base}/admin/settings`;
  try {
    await page.goto(settingsUrl, { waitUntil: 'domcontentloaded' });
  } catch (error) {
    if (!error.message.includes('net::ERR_ABORTED')) throw error;
    await page.goto(settingsUrl, { waitUntil: 'domcontentloaded' });
  }
  await page.locator('#edit-setting-customer-features').click();
  const dialog = page.getByRole('dialog', { name: 'Customer Features' });
  const toggle = dialog.getByRole('switch', { name: 'Tournaments', exact: true });
  assert.equal(await toggle.getAttribute('aria-checked'), String(!enabled));
  assert.equal(await dialog.getByRole('switch', { name: 'Balloon Pump' }).count(), 0);
  await toggle.click();
  const saved = page.waitForResponse(response => response.url() === `${base}/api/admin/settings` && response.request().method() === 'PUT');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal((await saved).status(), 200);
  await dialog.waitFor({ state: 'hidden' });
}

async function checkStaffAndTournamentVisibility(browser, player, ticket) {
  const admin = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
  const start = await signIn(admin, process.env.SIGNAL_RELAY_ADMIN_EMAIL, process.env.SIGNAL_RELAY_ADMIN_PASSWORD);
  const endpoint = `${base}/api/signal-relay`;
  const preview = await (await admin.request.get(endpoint)).json();
  assert.equal(preview.tokenCount, 0);
  assert.equal(await start.count(), 0);
  await checkInstagramLink(admin, endpoint);
  assert.equal(await admin.locator('[data-test-mode]').count(), 0);
  await controlPumps(admin, [true]);
  await start.click();
  await admin.getByRole('button', { name: 'Collect 1 min', exact: true }).click();
  await admin.getByRole('heading', { name: '1 min collected' }).waitFor();
  assert.equal(await admin.locator('[data-sealed]').count(), 1);
  const used = await (await admin.request.get(endpoint)).json();
  assert.equal(used.dailyAttempt, 'used');
  assert.equal(await admin.getByRole('button', { name: /^(Retry|New balloon)$/ }).count(), 0);

  const secondAttempt = await admin.request.post(endpoint, {
    data: { action: 'start', requestId: randomUUID(), commitment: used.commitment, clientSeed: 'b'.repeat(64) },
    headers: { 'X-Expected-User-Id': (await (await admin.request.get(base + '/api/auth/session')).json()).user.id, Origin: base },
  });
  assert.equal(secondAttempt.status(), 409);
  assert.equal((await secondAttempt.json()).code, 'NO_TOKEN');
  console.log('Chrome verified standard admin needs a daily token and cannot reuse it after collecting.');

  const email = 'signal-zero-balance@example.test';
  const lookup = `${base}/api/admin/armory/tickets?q=${encodeURIComponent(email)}`;
  const redeem = `${base}/api/admin/armory/tickets/${ticket.id}/redeem`;
  assert.equal((await player.request.get(lookup)).status(), 403);
  assert.equal((await player.request.post(redeem, { headers: { Origin: base } })).status(), 403);
  // The pause switch: admin-only, blocks new rounds for players, and the generic settings editor cannot set it.
  // Calling the route first also compiles it, so the dev server does not reload the page mid-search.
  const pumpSwitch = `${base}/api/admin/balloon-pump`;
  assert.equal((await player.request.get(pumpSwitch)).status(), 403);
  const { activity, ...pumpStatus } = await (await admin.request.get(pumpSwitch)).json();
  assert.deepEqual(pumpStatus, { configured: true, enabled: true });
  assert.match(activity.date, /^\d{4}-\d{2}-\d{2}$/);
  const adminPlayer = activity.participants.find(row => row.email === process.env.SIGNAL_RELAY_ADMIN_EMAIL);
  assert.equal(adminPlayer?.rounds, 1);
  assert.ok(Number.isFinite(Date.parse(adminPlayer.lastPlayedAt)));
  const setPump = async enabled => (await admin.request.patch(pumpSwitch, { data: { enabled }, headers: { Origin: base } })).json();
  assert.deepEqual(await setPump(false), { configured: true, enabled: false });
  assert.equal((await (await player.request.get(endpoint)).json()).paused, true);
  await admin.goto(base + '/admin/balloon-pump');
  await admin.getByRole('button', { name: 'Resume Balloon Pump' }).waitFor();
  const participants = admin.getByRole('table', { name: /today.s players/i });
  await participants.getByRole('columnheader', { name: 'Last played (IST)' }).waitFor();
  const adminRow = participants.getByRole('row').filter({ hasText: process.env.SIGNAL_RELAY_ADMIN_EMAIL });
  await adminRow.getByRole('cell', { name: '1', exact: true }).waitFor();
  const promotion = admin.getByRole('button', { name: 'Preview promotion' });
  assert.ok(await promotion.isDisabled());
  const pausedGuest = await browser.newPage({ viewport: { width: 320, height: 720 } });
  await pausedGuest.goto(base + gamePath);
  await pausedGuest.getByRole('link', { name: 'Sign in to check an open round' }).click();
  await pausedGuest.getByText('Sign in to check your Balloon Pump round', { exact: true }).waitFor();
  assert.equal(new URL(pausedGuest.url()).searchParams.get('callbackUrl'), gamePath);
  await pausedGuest.close();
  const paused = await browser.newPage({
    storageState: await player.context().storageState(), viewport: { width: 320, height: 720 },
  });
  await paused.goto(base + gamePath);
  await paused.getByText('New rounds paused', { exact: true }).waitFor();
  assert.equal(await paused.getByText('+1 Balloon Token', { exact: true }).count(), 0);
  await paused.goto(base + '/vault');
  const shortcuts = paused.locator('nav[aria-labelledby="reward-quests-heading"]');
  await shortcuts.getByRole('link', { name: 'Artifacts' }).waitFor();
  assert.equal(await shortcuts.locator('a[href="/balloon-pump"]').count(), 0);
  const midnight = '2026-12-20T18:30:00.000Z';
  await paused.route('**/api/vault?history=1', async route => {
    const response = await route.fetch();
    const history = await response.json();
    const row = { source: 'Balloon Pump', expiresAt: midnight, redeemedAt: null };
    await route.fulfill({ json: { ...history, nextCursor: null, tickets: [
      { ...row, id: 'expired', title: 'Expired ticket', status: 'EXPIRED' },
      { ...row, id: 'used', title: 'Used ticket', status: 'REDEEMED', redeemedAt: '2026-12-18T18:30:00.000Z' },
    ] } });
  });
  await paused.getByRole('button', { name: 'Reward history' }).click();
  await paused.locator('#reward-history').getByText('20 Dec 2026', { exact: true }).waitFor();
  await paused.locator('#reward-history').getByText('19 Dec 2026', { exact: true }).waitFor();
  assert.deepEqual(await setPump(true), { configured: true, enabled: true });
  assert.equal((await (await player.request.get(endpoint)).json()).paused, false);
  await paused.reload();
  await shortcuts.getByRole('link', { name: 'Balloon Pump' }).waitFor();
  await paused.close();
  const genericPause = await admin.request.put(`${base}/api/admin/settings`, {
    data: [{ key: 'balloon_pump_enabled', value: 'false' }], headers: { Origin: base },
  });
  assert.equal(genericPause.status(), 400);
  console.log('Chrome verified the admin-only Balloon Pump pause switch.');

  await admin.goto(base + '/admin/balloon-pump');
  await admin.getByRole('button', { name: 'Pause Balloon Pump', exact: true }).waitFor();
  await admin.getByLabel('Player name or email').fill(email.toUpperCase());
  const find = admin.getByRole('button', { name: 'Find tickets' });
  await find.click();
  const match = admin.locator(`article[data-ticket-id="${ticket.id}"]`);
  await match.getByRole('heading', { name: '78 min gaming', exact: true }).waitFor();
  await match.getByRole('button', { name: 'Redeem ticket' }).click();
  await admin.getByRole('button', { name: 'Mark used' }).click();
  await admin.getByText('Ticket redeemed', { exact: true }).waitFor();
  await find.click();
  await admin.getByText('Already redeemed', { exact: true }).waitFor();
  assert.equal((await admin.request.post(redeem, { headers: { Origin: base } })).status(), 409);
  const lookedUp = await (await admin.request.get(lookup)).json();
  assert.equal(lookedUp.tickets.find(row => row.id === ticket.id).status, 'REDEEMED');
  assert.ok(lookedUp.tickets.every(row => row.user.email === email && row.source === 'SIGNAL_RELAY' && !('code' in row)));
  console.log('Chrome verified staff ticket lookup, confirmation, duplicate protection and player access denial.');

  await admin.setViewportSize({ width: 1440, height: 900 });
  // Fresh deployments must hide Tournaments without an admin changing the switch.
  const events = `${base}/api/tournaments`;
  const response = await admin.request.post(events, { data: { name: 'Browser tournament fixture', date: '2090-01-01' } });
  assert.equal(response.status(), 201);
  const { tournament } = await response.json();
  assert.equal((await player.request.get(events)).status(), 404);
  assert.equal((await player.request.get(`${events}/${tournament.id}/players`)).status(), 404);
  assert.equal((await admin.request.get(`${events}/${tournament.id}/players`)).status(), 200);
  await admin.goto(`${base}/admin/tournaments`);
  await admin.getByText(tournament.name, { exact: true }).waitFor();

  await setTournamentsVisibility(admin, true);
  assert.equal((await player.request.get(events)).status(), 200);
  for (const width of [320, 375, 1440]) {
    await player.setViewportSize({ width, height: 900 });
    await player.goto(base);
    const hero = player.locator('.hero-actions');
    await hero.getByRole('link', { name: 'Tournaments', exact: true }).waitFor();
    assert.equal(await hero.getByRole('link', { name: 'Tournaments', exact: true }).count(), 1);
    assert.ok(await hero.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    const wheel = player.getByRole('navigation', { name: 'Side quests', exact: true });
    assert.equal(await wheel.getByRole('link', { name: 'Balloon Pump' }).count(), 1);
    assert.equal(await wheel.getByRole('link', { name: 'Tournaments' }).count(), 0);
  }

  await setTournamentsVisibility(admin, false);
  assert.equal((await player.request.get(`${events}/${tournament.id}`)).status(), 404);
  assert.equal((await admin.request.get(`${events}/${tournament.id}`)).status(), 200);
  assert.equal((await player.request.post(`${events}/${tournament.id}/register`)).status(), 409);
  await player.goto(`${base}/tournaments/${tournament.id}/bracket`);
  await player.getByRole('heading', { name: 'Tournaments temporarily unavailable' }).waitFor();
  await player.goto(base);
  const balloonLink = player.getByRole('navigation', { name: 'Side quests', exact: true }).getByRole('link', { name: 'Balloon Pump' });
  await balloonLink.waitFor();
  assert.equal(await player.locator('a[href="/tournaments"]').count(), 0);
  assert.equal(await balloonLink.count(), 1);
  assert.equal(await balloonLink.getAttribute('href'), gamePath);
  console.log('Chrome verified admin Balloon Pump play, both Tournaments switch states, Home placement, and hidden public routes with staff access.');
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await checkGuestSignIn(browser);
    const playerContext = await browser.newContext({ viewport: { width: 320, height: 760 }, reducedMotion: 'reduce' });
    const page = await playerContext.newPage();
    const balloonHydrationWarnings = [];
    page.on('console', message => {
      const text = message.text();
      if (/hydrated|hydration/i.test(text) && /--balloon-(?:width|scale)/.test(text)) balloonHydrationWarnings.push(text);
    });
    const endpoint = `${base}/api/signal-relay`;
    assert.equal((await page.request.get(endpoint)).status(), 401);
    const legacyPage = await page.request.get(`${base}/signal-relay?source=legacy`, { maxRedirects: 0 });
    assert.equal(legacyPage.status(), 308);
    const canonical = new URL(legacyPage.headers().location, base);
    assert.equal(canonical.pathname, gamePath);
    assert.equal(canonical.searchParams.get('source'), 'legacy');
    const start = await signIn(page, process.env.SIGNAL_RELAY_PLAYER_EMAIL, password, true);
    const backgroundMatchesSite = await page.locator('main > :first-child').evaluate(surface =>
      getComputedStyle(surface).backgroundColor === getComputedStyle(document.body).backgroundColor);
    assert.ok(backgroundMatchesSite, 'Balloon Pump page should use the site background');
    const before = await (await page.request.get(endpoint)).json();
    assert.equal(before.tokenCount, 0);
    assert.equal(await start.count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Check tokens', exact: true }).count(), 0);
    assert.ok(await page.getByText('+1 token per booking check-in', { exact: true }).isVisible());
    const balanceResponse = page.waitForResponse(response => response.url() === endpoint && response.request().method() === 'GET');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    assert.equal((await (await balanceResponse).json()).tokenCount, 0);
    await page.waitForFunction(() => !document.querySelector('[aria-labelledby="balloon-title"] [aria-busy="true"]'));
    await checkMidnightClaim(page, endpoint);
    await checkInstagramLink(page, endpoint);
    await start.waitFor();
    const home = await browser.newPage({ storageState: await page.context().storageState() });
    const choices = home.locator('.home-game-prompts a');
    async function checkReadyPanel(destinations) {
      await home.goto(base);
      await choices.first().waitFor({ state: 'visible' });
      assert.equal(await home.locator('.home-game-prompts').count(), 1);
      assert.equal(await home.locator('.tower-home-banner').count(), 0);
      assert.deepEqual(await choices.evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))), destinations);
      await home.evaluate(() => document.fonts.ready);
      for (const width of [320, 768, 1440]) {
        await home.setViewportSize({ width, height: 800 });
        assert.ok(await choices.evaluateAll(nodes => nodes.every(node => {
          const box = node.getBoundingClientRect();
          return box.height >= 44 && box.width >= 44 && box.left >= 0 && box.right <= innerWidth + 1
            && node.scrollWidth <= node.clientWidth + 1 && Math.abs(box.top - nodes[0].getBoundingClientRect().top) < 1;
        })), `All ${destinations.length} game choices must fit one tappable row at ${width}px`);
      }
    }
    await checkReadyPanel(['/tower', '/guess-36', '/balloon-pump']);
    await home.goto(base + '/vault');
    await home.getByText('No tickets yet', { exact: true }).waitFor();
    const quests = home.locator('nav[aria-labelledby="reward-quests-heading"]');
    await quests.waitFor();
    assert.deepEqual(await quests.locator('a').evaluateAll(links => links.map(link => link.getAttribute('href'))),
      ['/tower', '/guess-36', '/balloon-pump', '/armory']);
    await page.bringToFront();
    await page.locator('[data-ready-round]').waitFor();
    assert.equal(await page.locator('[data-ready-round]').count(), 1);
    assert.ok(await page.locator('[data-balloon-board]').evaluate(board =>
      [...board.querySelectorAll('*')].every(node => getComputedStyle(node).animationName === 'none')));
    assert.equal(await page.getByRole('region', { name: 'Balloon Pump', exact: true }).getByRole('form').count(), 0);
    assert.equal((await page.request.post(endpoint, { data: { action: 'start' }, headers: { 'X-Expected-User-Id': (await (await page.request.get(base + '/api/auth/session')).json()).user.id, Origin: 'http://localhost:1' } })).status(), 403);
    const idleCollect = page.getByRole('button', { name: 'Collect', exact: true });
    for (const width of [320, 375, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.locator('section[aria-labelledby="balloon-title"]').evaluate(board => board.scrollWidth <= board.clientWidth));
      assert.equal(await idleCollect.isDisabled(), true);
      const startBounds = await start.boundingBox();
      const idleCollectBounds = await idleCollect.boundingBox();
      assert.ok(startBounds.width > 100 && startBounds.height >= 48 && idleCollectBounds.height >= 48);
      assert.ok(idleCollectBounds.x + idleCollectBounds.width < startBounds.x);
    }
    const info = page.getByRole('button', { name: 'Balloon Pump rules' });
    await page.setViewportSize({ width: 320, height: 760 });
    let guidePosts = 0;
    const countGuidePosts = request => { if (request.url() === endpoint && request.method() === 'POST') guidePosts += 1; };
    page.on('request', countGuidePosts);
    await info.click();
    const guide = page.getByRole('dialog', { name: 'How to play' });
    await guide.waitFor();
    assert.doesNotMatch(await guide.innerText(), numericOdds);
    assert.match(await guide.innerText(), /Any pump can pop the balloon, including the first/i);
    assert.match(await guide.innerText(), /one token per booking check-in/i);
    assert.equal(await guide.getByText('Round commitment', { exact: true }).count(), 0);
    assert.equal(await guide.getByRole('table').count(), 0);
    assert.doesNotMatch(await guide.innerText(), /10 pump odds|up to 10 min|auto-collect/i);
    assert.ok(await guide.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    await page.keyboard.press('Escape');
    await guide.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Balloon Pump rules');
    await info.click();
    await guide.getByRole('button', { name: 'Got It', exact: true }).click();
    await guide.waitFor({ state: 'hidden' });
    assert.equal(guidePosts, 0);
    page.off('request', countGuidePosts);
    await page.setViewportSize({ width: 320, height: 568 });
    const [readyPumpBounds, readyCollectBounds] = await shortRoundControls(page, start, idleCollect);
    const readyBoard = await boardBounds(page);
    await assertDecisionFitsAbovePump(page, readyPumpBounds);
    const nextPumpDecision = page.locator('#balloon-next-pump');
    const readyDecision = await nextPumpDecision.innerText();
    assert.match(readyDecision, /^Pump for\s*1 min$/i);
    await checkUncappedUI(page);
    const balloon = page.locator('[data-balloon-art]');
    const canvas = page.locator('canvas[data-balloon-art], [data-balloon-art] canvas');
    const firstCanvas = await canvas.elementHandle();
    assert.equal(await canvas.isVisible(), true);
    assert.equal(await hasIdleBalloon(balloon), true);
    assert.equal(await balloon.getAttribute('data-tone'), 'green');
    const initialWidth = await poseWidth(balloon);
    const initialPaintedWidth = await paintedBalloonWidth(canvas);
    assert.ok(initialPaintedWidth >= 125 && initialPaintedWidth <= 150, 'The 400px canvas starts with a small upright balloon');
    const sibling = await playerContext.newPage();
    await sibling.goto(base + gamePath);
    const siblingBalance = sibling.getByLabel('Balloon Pump token balance').locator('strong');
    await siblingBalance.filter({ hasText: /^1$/ }).waitFor();
    await sibling.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    let siblingReads = 0;
    sibling.on('request', req => { if (req.url() === endpoint && req.method() === 'GET') siblingReads++; });
    await page.bringToFront();
    await controlPumps(page, [true]);
    let posts = 0;
    page.on('request', request => { if (request.url() === endpoint && request.method() === 'POST') posts += 1; });
    let sendPump;
    const waitingForPump = new Promise(resolve => { sendPump = resolve; });
    await page.route(endpoint, async route => {
      await waitingForPump;
      await route.continue();
    }, { times: 1 });
    try {
      await start.focus();
      await page.keyboard.press('Enter');
      await page.locator('[data-pumping]').waitFor();
      assert.equal(await page.locator('[data-ready-round]').count(), 0);
      assert.equal(await nextPumpDecision.innerText(), readyDecision);
      assert.equal(await page.getByText(numericOdds).count(), 0);
      assertStableBounds(readyBoard, await boardBounds(page), 'Board while the opening pump is pending');
      const reducedHardwareAnimations = await page.locator('[data-pedal], [data-bellows], [data-air-pulse]').evaluateAll(parts =>
        parts.map(part => part.getAnimations().length));
      assert.deepEqual(reducedHardwareAnimations, [0, 0, 0]);
      assert.equal(await hasIdleBalloon(balloon), true);
      assert.equal(await poseWidth(balloon), initialWidth);
      assert.equal(await paintedBalloonWidth(canvas), initialPaintedWidth);
    } finally {
      sendPump();
    }
    const keep = page.getByRole('button', { name: 'Collect 1 min', exact: true });
    const advance = page.getByRole('button', { name: 'Pump', exact: true });
    await keep.waitFor();
    await siblingBalance.filter({ hasText: '—' }).waitFor({ state: 'attached' });
    assert.equal(siblingReads, 0);
    await sibling.evaluate(() => {
      delete document.hidden;
      Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      // Simulate a second visible window while the player pumps in the first.
      window.dispatchEvent(new Event('blur'));
    });
    await sibling.bringToFront();
    await sibling.waitForTimeout(350);
    assert.equal(siblingReads, 0, 'Visible but unfocused windows must not fetch a round');
    await sibling.evaluate(() => {
      delete document.hasFocus;
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await siblingBalance.filter({ hasText: /^0$/ }).waitFor();
    assert.equal(siblingReads, 1);
    await sibling.close();
    await page.bringToFront();
    console.log('PASS hidden and unfocused Balloon windows issued no reads and refreshed once on focus.');
    const pumpDescription = await advance.evaluate(button =>
      button.getAttribute('aria-describedby')?.split(/\s+/)
        .map(id => document.getElementById(id)?.textContent).join(' '));
    assert.match(pumpDescription, /^Pump for\s*3 min$/i);
    const actions = await page.locator('section[aria-labelledby="balloon-title"] [aria-busy="false"]').getByRole('button').allTextContents();
    assert.deepEqual(actions.map(label => label.trim()), ['Collect 1 min', 'Pump']);
    const [activePumpBounds, activeCollectBounds] = await shortRoundControls(page, advance, keep);
    await assertDecisionFitsAbovePump(page, activePumpBounds);
    assertStableBounds(readyPumpBounds, activePumpBounds);
    assertStableBounds(readyCollectBounds, activeCollectBounds);
    assertStableBounds(readyBoard, await boardBounds(page), 'Board on first hold');
    await checkUncappedUI(page);
    assert.ok((await page.getByRole('status').allTextContents()).includes('1 min to collect.'));
    assert.equal(await advance.evaluate(button => button === document.activeElement), true);
    assert.equal(await advance.isVisible(), true);
    await page.keyboard.press('Shift+Tab');
    await assertKeyboardFocusRing(keep);
    await page.keyboard.press('Tab');
    await assertKeyboardFocusRing(advance);
    assert.equal(await hasIdleBalloon(balloon), false);
    assert.equal(await balloon.getAttribute('data-tone'), 'green');
    assert.ok(await poseWidth(balloon) > initialWidth, 'The first confirmed pump should enlarge the balloon.');
    assert.ok(await paintedBalloonWidth(canvas) >= initialPaintedWidth * 1.35, 'The painted silhouette must inflate after confirmation');
    assert.equal(await canvas.evaluate((element, original) => element === original, firstCanvas), true);
    await firstCanvas.dispose();
    assert.equal(await balloon.evaluate(art => getComputedStyle(art).animationName), 'none');
    assert.equal(await balloon.evaluate(art => getComputedStyle(art).transitionDuration), '0s');
    const active = await (await page.request.get(endpoint)).json();
    assert.equal(active.run.proof, null);
    assert.equal(active.run.stageCap, null);
    assert.equal(active.dailyAttempt, 'used');
    assert.equal(posts, 1);
    await checkReadyPanel(['/balloon-pump', '/tower', '/guess-36']);
    assert.match(await choices.first().innerText(), /resume/i);

    await page.reload();
    await keep.waitFor();
    assert.equal(await balloon.getAttribute('data-grow'), null);
    await page.route(endpoint, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort();
    }, { times: 1 });
    await keep.click();
    await page.getByRole('button', { name: 'Check result' }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Check result' }).focus();
    await page.keyboard.press('Enter');
    await assertStaticFocusWithoutOutline(page, page.getByRole('heading', { name: '1 min collected' }));
    assert.ok((await page.getByRole('status').allTextContents()).includes('1 min collected.'));
    assertStableBounds(readyBoard, await boardBounds(page), 'Board on collect');
    assert.equal(await page.locator('[data-collected]').count(), 0);
    assert.equal(await page.locator('[data-press]').count(), 0);
    assert.equal(await page.locator('[data-sealed]').count(), 0);
    assert.equal(await page.getByText('Verify round', { exact: true }).count(), 0);
    const saved = await (await page.request.get(endpoint)).json();
    assert.equal(saved.run.ticket.minutes, 1);
    assert.equal(saved.run.ticket.expiresAt, active.run.expiresAt);
    assert.equal(saved.dailyAttempt, 'used');
    assert.equal(posts, 3);
    await checkReadyPanel(['/tower', '/guess-36']);
    await home.close();
    console.log('Verified the three-game Home panel, My Rewards shortcuts, active round priority and two remaining choices after collection.');
    assert.deepEqual(balloonHydrationWarnings, [], 'Reloading an active round must hydrate identical balloon geometry.');
    assert.equal((await page.request.get(`${base}/api/play-time`)).status(), 404);

    assert.equal(await start.count(), 0);

    assert.equal(await page.getByText('+1 token per booking check-in', { exact: true }).isVisible(), true);
    await checkFirstPumpPop(browser, endpoint);

    const lossPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await lossPage.clock.install();
    const lossStart = await signIn(lossPage, 'signal-loss@example.test');
    await checkInstagramLink(lossPage, endpoint);
    await lossStart.waitFor();
    await lossPage.bringToFront();
    await lossPage.locator('[data-ready-round]').waitFor();
    assert.equal(await lossPage.locator('[data-ready-round]').count(), 1);
    assert.ok(await lossPage.locator('[data-balloon-board]').evaluate(board =>
      [...board.querySelectorAll('*')].some(node => getComputedStyle(node).animationName.includes('ready-balloon'))));

    await controlPumps(lossPage, [true, false]);
    await watchPumpAnimations(lossPage);
    await lossStart.click();
    const lossCollect = lossPage.getByRole('button', { name: 'Collect 1 min', exact: true });
    await lossCollect.waitFor();
    const lossBalloon = lossPage.locator('[data-balloon-art]');
    assert.equal(await lossBalloon.getAttribute('data-grow'), 'true');
    await lossPage.waitForFunction(() => window.pumpAnimations.length >= 2);
    const firstMotion = await pumpMotionFrames(lossPage);
    assert.equal(firstMotion.length, 2);
    const pulses = await lossPage.evaluate(() => window.airPulses.map(({ effect }) => {
      const { delay, duration, iterations } = effect.getTiming();
      const frames = effect.getKeyframes();
      return { delay, duration, iterations, from: frames[0].offsetDistance, to: frames.at(-1).offsetDistance };
    }));
    assert.deepEqual(pulses, [{ delay: 85, duration: 435, iterations: 1, from: '0%', to: '100%' }]);
    const firstPedal = firstMotion.find(effect => effect.part === 'pedal');
    const firstBellows = firstMotion.find(effect => effect.part === 'bellows');
    assert.ok(firstPedal && firstBellows);
    assert.ok(Math.abs(Math.abs(firstPedal.frames[0].angle) - 16) < 1);
    assert.ok(firstPedal.frames.some(frame => Math.abs(frame.angle) < 1 && frame.offset >= .35 && frame.offset < .4));
    assert.ok(firstBellows.frames.some(frame => frame.scale >= .59 && frame.scale <= .65));
    assert.ok(firstPedal.frames.some(frame => Math.abs(frame.angle) < 1 && frame.offset > .42 && frame.offset < .5));
    assert.ok(Math.abs(Math.abs(firstPedal.frames.at(-1).angle) - 16) < 1 && Math.abs(firstBellows.frames.at(-1).scale - 1) < .01);
    assert.ok(firstPedal.duration >= 180 && firstPedal.duration <= 235 && firstPedal.duration === firstBellows.duration);
    const heldWidth = await poseWidth(lossBalloon);
    const heldBoard = await boardBounds(lossPage);
    let paintedHeldWidth;
    let lostAction;
    const decision = lossPage.locator('#balloon-next-pump');
    const nextPumpText = await decision.innerText();
    assert.match(nextPumpText, /^Pump for\s*3 min$/i);
    let pendingPosts = 0;
    const countPendingPosts = request => { if (request.url() === endpoint && request.method() === 'POST') pendingPosts += 1; };
    lossPage.on('request', countPendingPosts);
    let releasePendingPump;
    const pausePendingPump = new Promise(resolve => { releasePendingPump = resolve; });
    await lossPage.route(endpoint, async route => {
      lostAction = route.request().postDataJSON();
      await pausePendingPump;
      await route.continue();
    }, { times: 1 });
    try {
      // Keep the running stroke near contact so the next press reliably interrupts compression.
      await lossPage.evaluate(() => {
        for (const { animation } of window.pumpAnimations) {
          animation.playbackRate = .001;
          animation.currentTime = animation.effect.getComputedTiming().duration * .4;
          animation.play();
        }
      });
      const pumpBounds = await lossStart.boundingBox();
      await lossPage.mouse.dblclick(pumpBounds.x + pumpBounds.width / 2, pumpBounds.y + pumpBounds.height / 2);
      await lossPage.locator('[data-pumping]').waitFor();
      assert.equal(await lossCollect.isDisabled(), true);
      assert.equal(await lossPage.getByText('To collect', { exact: true }).isVisible(), true);
      await checkUncappedUI(lossPage);
      assert.equal(await lossPage.locator('[data-grow]').count(), 0);
      assert.equal(await lossPage.locator('[data-popped]').count(), 0);
      assert.equal(await lossPage.locator('[data-burst]').count(), 0);
      assert.equal(await poseWidth(lossBalloon), heldWidth);
      paintedHeldWidth = await paintedBalloonWidth(lossBalloon.locator('canvas'));
      assert.ok(paintedHeldWidth > 0);
      assert.equal(await decision.innerText(), nextPumpText);
      assert.equal(await lossPage.getByText(numericOdds).count(), 0);
      assertStableBounds(heldBoard, await boardBounds(lossPage), 'Board while an active pump is pending');
      await lossPage.waitForFunction(() => window.pumpAnimations.length >= 4);
      const secondMotion = (await pumpMotionFrames(lossPage)).slice(2);
      assert.equal(secondMotion.length, 2, 'A fresh press should restart both parts once');
      assert.ok(Math.abs(secondMotion.find(effect => effect.part === 'pedal').frames[0].angle) < 1);
      assert.ok(secondMotion.find(effect => effect.part === 'bellows').frames[0].scale <= .65);
      assert.equal(pendingPosts, 1);
      // Sample all burst frames even when the browser skips frames under load.
      await lossPage.clock.pauseAt(await lossPage.evaluate(() => Date.now() + 1000));
      await watchPopFrames(lossBalloon);
    } finally {
      releasePendingPump();
    }
    await assertStaticFocusWithoutOutline(lossPage, lossPage.getByRole('heading', { name: 'Balloon popped' }));
    await lossPage.clock.runFor(520);
    await lossPage.clock.resume();
    assert.ok((await lossPage.getByRole('status').allTextContents()).includes('Balloon popped. 1 min lost this round.'));
    assert.match(await lossPage.locator('[data-outcome="popped"] p').filter({ hasText: 'You were holding' }).innerText(), /You were holding 1 min/i);
    assertStableBounds(heldBoard, await boardBounds(lossPage), 'Board after an active pump pops');
    lossPage.off('request', countPendingPosts);
    assert.equal(pendingPosts, 1);
    assert.equal(await lossPage.locator('[data-outcome="popped"] [data-popped]').getAttribute('data-popped'), 'true');
    const burstFrames = await lossPage.evaluate(() => window.balloonPopFrames);
    assert.ok(burstFrames.some(frame => frame.ms < 75 && frame.width > 0 && frame.fresh), 'Fresh pop should start with visible art');
    assert.ok(burstFrames.some(frame => frame.ms > 35 && frame.ms < 280 && frame.width > paintedHeldWidth * 1.12),
      `Pop fragments should expand beyond the ${paintedHeldWidth}px held silhouette (frames: ${JSON.stringify(burstFrames)})`);
    assert.equal(burstFrames.at(-1).width, 0, 'Canvas should clear when the burst settles');
    assert.equal(await lossPage.getByText('Verify round', { exact: true }).count(), 0);
    const loss = await (await lossPage.request.get(endpoint)).json();
    assert.equal(loss.run.returnMinutes, 0);
    assert.equal(loss.run.ticket, null);
    assert.equal(loss.dailyAttempt, 'used');
    assert.equal(await lossPage.locator('[data-ready-round]').count(), 0);
    await checkInstagramLink(lossPage, endpoint);
    assert.equal(await lossStart.count(), 0);


    assert.equal(await lossPage.getByRole('button', { name: /Retry|New balloon/ }).count(), 0);
    assert.equal(await lossPage.getByText('+1 token per booking check-in', { exact: true }).isVisible(), true);

    const lossSession = await (await lossPage.request.get(`${base}/api/auth/session`)).json();
    await lossPage.evaluate(({ userId, action }) => {
      sessionStorage.setItem(`emiguild:signal-relay:${userId}`, JSON.stringify(action));
    }, { userId: lossSession.user.id, action: lostAction });
    await lossPage.reload();
    await lossPage.getByRole('heading', { name: 'Balloon popped' }).waitFor();
    assert.equal(await lossBalloon.getAttribute('data-burst'), null);
    assert.equal(await paintedBalloonWidth(lossBalloon.locator('canvas')), 0);
    await watchPopFrames(lossBalloon);
    const replayPop = lossPage.getByRole('button', { name: 'Check result' });
    await replayPop.click();
    await replayPop.waitFor({ state: 'hidden' });
    const replayFrames = await lossPage.evaluate(() => window.balloonPopFrames);
    assert.ok(replayFrames.length > 0 && replayFrames.every(frame => frame.width === 0 && !frame.fresh),
      'Refreshing and replaying a saved pop should leave the result still');
    await assertExhaustedReset(lossPage, endpoint, lossStart);
    const exhausted = await (await lossPage.request.get(endpoint)).json();
    assert.equal(exhausted.run.id, loss.run.id);
    assert.equal(exhausted.dailyAttempt, 'used');
    const deniedRetry = await lossPage.request.post(endpoint, {
      data: { action: 'start', requestId: randomUUID(), commitment: exhausted.commitment, clientSeed: 'b'.repeat(64) },
      headers: { 'X-Expected-User-Id': (await (await lossPage.request.get(base + '/api/auth/session')).json()).user.id, Origin: base },
    });
    assert.equal(deniedRetry.status(), 409);
    assert.equal((await deniedRetry.json()).code, 'NO_TOKEN');

    const zeroBalancePage = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
    const nextPump = await signIn(zeroBalancePage, 'signal-zero-balance@example.test');
    let discoveryRequests = 0;
    const trackDiscovery = request => { if (request.url() === endpoint) discoveryRequests += 1; };
    zeroBalancePage.on('request', trackDiscovery);
    await zeroBalancePage.goto(`${base}/daily-spin`);
    const spin = zeroBalancePage.getByRole('button', { name: /spin now/i });
    const discover = zeroBalancePage.getByRole('link', { name: 'Play Balloon Pump' });
    await spin.waitFor();
    assert.equal(await discover.count(), 0);
    await spin.click();
    await zeroBalancePage.getByRole('heading', { name: /Browser Spin Reward/ }).waitFor();
    assert.equal(await discover.count(), 0);
    assert.equal(discoveryRequests, 0);
    zeroBalancePage.off('request', trackDiscovery);
    await zeroBalancePage.goto(base + gamePath);
    await zeroBalancePage.waitForURL(`${base}${gamePath}`);
    await checkInstagramLink(zeroBalancePage, endpoint);
    await nextPump.waitFor();

    await controlPumps(zeroBalancePage, Array(12).fill(true));
    const nextDecision = zeroBalancePage.locator('#balloon-next-pump');
    const toneBalloon = zeroBalancePage.locator('[data-balloon-art]');
    const expectedTones = ['green', 'yellow', 'yellow', 'orange', 'orange'];
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      const held = attempt * (attempt + 1) / 2;
      await nextPump.click();
      await zeroBalancePage.getByRole('button', { name: `Collect ${held} min`, exact: true }).waitFor();
      assert.equal(await nextDecision.innerText(), `Pump for ${held + attempt + 1} min`);
      assert.match(await nextDecision.locator('[data-next-total]').innerText(), new RegExp(`^${held + attempt + 1} min$`, 'i'));
      assert.equal(await toneBalloon.getAttribute('data-tone'), expectedTones[attempt - 1] ?? 'red');
      if (attempt >= 9) {
        await checkUncappedUI(zeroBalancePage);
      }
    }
    await zeroBalancePage.getByRole('button', { name: 'Collect 78 min', exact: true }).click();
    await zeroBalancePage.getByRole('heading', { name: '78 min collected' }).waitFor();
    await checkUncappedUI(zeroBalancePage);
    assert.equal(await nextPump.count(), 0);
    const awarded = await (await zeroBalancePage.request.get(endpoint)).json();
    assert.equal(awarded.run.ticket.minutes, 78);
    assert.ok(!('code' in awarded.run.ticket));
    assert.ok(awarded.rewardTickets.every(row => !('code' in row)));
    await zeroBalancePage.locator('.reward-ticket-card').first().waitFor();
    assert.doesNotMatch(await zeroBalancePage.locator('body').innerText(), /PUMP-[0-9A-F]+/);
    await zeroBalancePage.locator('.reward-ticket-card a[href^="/vault#ticket-"]').first().click();
    await zeroBalancePage.waitForURL(base + '/vault#ticket-' + awarded.run.ticket.id);
    const rewardCard = zeroBalancePage.locator('article[data-source="Balloon Pump"][data-featured]');
    await rewardCard.waitFor();
    assert.equal(await rewardCard.locator('b').innerText(), '78 min');
    assert.equal(await rewardCard.getByRole('button').getAttribute('aria-expanded'), 'true');
    await rewardCard.getByText('Show this ticket at the café counter').waitFor();
    assert.doesNotMatch(await rewardCard.innerText(), /PUMP-[0-9A-F]+/);
    assert.equal(await zeroBalancePage.getByText('Extra Play Time', { exact: true }).count(), 0);
    console.log('Chrome verified Guild Spin stays separate. Verified daily token -> Pump -> Collect -> individual reward ticket in Vault.');
    await checkStaffAndTournamentVisibility(browser, page, awarded.run.ticket);
    const refreshedVault = await (await zeroBalancePage.request.get(base + '/api/vault')).json();
    assert.ok(!refreshedVault.tickets.some(item => item.id === awarded.run.ticket.id));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
