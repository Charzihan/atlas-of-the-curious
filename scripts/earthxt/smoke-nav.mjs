/** Real browser checks of the atlas's two views (flat map and globe) on one page.
 * Run pnpm build first, then node scripts/earthxt/smoke-nav.mjs.
 * The globe-only dist build does not include the atlas entry.
 * Browser/server unavailability is a failure, never a skipped pass.
 */
import assert from 'node:assert/strict';
import { startServer, launchChromium } from '../browser-harness.mjs';

let server, browser;
try {
  server = await startServer();
  const launch = await launchChromium();
  if (!launch.browser) throw new Error(launch.reason);
  browser = launch.browser;
  const errors = [];
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    // Chromium reports the atlas page's meta-delivered `frame-ancestors` as an
    // error; it is a known no-op of CSP-in-meta, not a page failure.
    const KNOWN = /'frame-ancestors' is ignored when delivered via a <meta> element/;
    page.on('console', message => { if (message.type() === 'error' && !KNOWN.test(message.text())) errors.push(message.text()); });
    const globeReady = () => page.waitForFunction(() => window.EARTHXT_DEBUG?.snapshot().visibleGlyphs > 500);
    const palette = () => page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return ['--bg', '--ink', '--gold'].map(name => style.getPropertyValue(name).trim());
    });

    const view = () => page.evaluate(() => document.getElementById('text-atlas').dataset.view);
    const roomy = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

    // One page: the atlas opens flat, and its hero switch turns the same
    // viewport into the globe without leaving the document.
    await page.goto(`${server.origin}/`);
    await page.waitForFunction(() => window.ATLAS_TEXT_READY === true && window.ATLAS_MAP_DEBUG && document.querySelector('.map-marker'));
    assert.equal(await page.title(), 'Atlas of the Curious — 40 extraordinary places on Earth');
    assert.equal(await view(), 'flat');
    assert.ok(await page.locator('#globe-view').isHidden());
    assert.equal(await page.locator('.site-header a[href*="earthxt"]').count(), 0);
    const flatPalette = await palette();
    const globeButton = page.locator('[data-view-target="globe"]');
    await globeButton.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(`${server.origin}/#/globe`);
    await globeReady();
    assert.equal(await view(), 'globe');
    assert.equal(await globeButton.getAttribute('aria-pressed'), 'true');
    assert.ok(await page.locator('.globe-controls').isVisible());
    assert.ok(await page.locator('.map-controls[data-for="flat"]').isHidden());
    assert.deepEqual(await palette(), flatPalette);
    assert.ok(await roomy());
    // Back returns to the flat map; the globe stops drawing while hidden.
    await page.goBack();
    await page.waitForFunction(() => document.getElementById('text-atlas').dataset.view === 'flat');
    const frames = await page.evaluate(() => EARTHXT_DEBUG.snapshot().frameNumber);
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => EARTHXT_DEBUG.snapshot().frameNumber), frames, 'a hidden globe draws nothing');

    // The field note's globe link turns the hero into the globe at that place.
    await page.goto(`${server.origin}/#/place/salar-de-uyuni`);
    await page.waitForFunction(() => document.getElementById('place-dialog').open && document.getElementById('dialog-globe'));
    const placeLink = page.locator('#dialog-globe');
    assert.equal(await placeLink.innerText(), 'See on the globe →');
    await Promise.all([page.waitForURL(`${server.origin}/#/globe/place/salar-de-uyuni`), placeLink.click()]);
    await globeReady();
    await page.waitForFunction(() => EARTHXT_DEBUG.snapshot().lod === 2 && !document.getElementById('globe-place-card').hidden);
    assert.equal(await page.evaluate(() => document.getElementById('place-dialog').open), false);
    const state = await page.evaluate(() => EARTHXT_DEBUG.snapshot());
    // The camera is on the place, give or take the lift that makes room for
    // its card on a phone's small stage.
    assert.ok(Math.abs(state.latitude + 19.917) < (viewport.width < 700 ? 6 : 0.001) && Math.abs(state.longitude + 67.846) < 0.001);
    // The card never covers the ring it describes, and stays whole on the stage.
    const cardFit = () => page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const card = rect('#globe-place-card'), ring = rect('.globe-marker[data-id="salar-de-uyuni"]'), stage = rect('#globe-stage'), link = rect('#globe-place-card .map-card-cta');
      const x = ring.left + ring.width / 2, y = ring.top + ring.height / 2;
      return { covered: x + 7 > card.left && x - 7 < card.right && y + 7 > card.top && y - 7 < card.bottom,
        whole: card.left >= stage.left && card.right <= stage.right && card.top >= stage.top && card.bottom <= stage.bottom && link.bottom <= card.bottom };
    });
    await page.waitForFunction(() => {
      const card = document.getElementById('globe-place-card').getBoundingClientRect(), ring = document.querySelector('.globe-marker[data-id="salar-de-uyuni"]').getBoundingClientRect();
      const y = ring.top + ring.height / 2;
      return y + 7 <= card.top || y - 7 >= card.bottom || ring.left + ring.width / 2 + 7 <= card.left || ring.left + ring.width / 2 - 7 >= card.right;
    }).catch(() => {});
    assert.deepEqual(await cardFit(), { covered: false, whole: true }, `the place card clears its ring at ${viewport.width}x${viewport.height}`);
    // A globe marker opens the same field note, over the globe.
    const marker = page.locator('.globe-marker[data-id="salar-de-uyuni"]');
    await marker.focus();
    await Promise.all([page.waitForURL(`${server.origin}/#/place/salar-de-uyuni`), page.keyboard.press('Enter')]);
    await page.waitForFunction(() => document.getElementById('place-dialog').open);
    assert.equal(await view(), 'globe');
    // A closed note leaves its route; the same marker opens it again.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('place-dialog').open);
    await marker.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('place-dialog').open);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('place-dialog').open);
    // A note typed and closed at once (inside its save debounce) is kept.
    await page.locator('.card[data-place-id="salar-de-uyuni"] .card-more').click();
    await page.waitForFunction(() => document.getElementById('place-dialog').open);
    const notebook = page.locator('#place-dialog .notebook-input');
    if (await notebook.count()) {
      await notebook.fill('Bring sunglasses.');
      await page.locator('#dialog-close').click();
      await page.waitForFunction(() => !document.getElementById('place-dialog').open);
      await page.locator('.card[data-place-id="salar-de-uyuni"] .card-more').click();
      await page.waitForFunction(() => document.getElementById('place-dialog').open);
      assert.equal(await notebook.inputValue(), 'Bring sunglasses.', 'a note closed inside its debounce is saved');
      await notebook.fill('');
      await page.waitForTimeout(400);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('place-dialog').open);
    }
    // So does the same place's grid link, under the same retained hash.
    await page.locator('.card[data-place-id="salar-de-uyuni"] .card-more').click();
    await page.waitForFunction(() => document.getElementById('place-dialog').open);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('place-dialog').open);
    await page.locator('#text-atlas').scrollIntoViewIfNeeded();
    // A plain wheel turn over an unfocused globe scrolls the page and hints.
    if (viewport.width > 640) {
      await page.locator('#search-input').focus();
      const before = await page.evaluate(() => EARTHXT_DEBUG.snapshot().targetDistance);
      const box = await page.locator('#globe').boundingBox();
      await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.5);
      await page.mouse.wheel(0, -200);
      await page.waitForFunction(() => !document.getElementById('gesture-hint').hidden);
      assert.equal(await page.evaluate(() => EARTHXT_DEBUG.snapshot().targetDistance), before, 'unfocused wheel must not zoom');
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -200);
      await page.keyboard.up('Control');
      assert.ok(await page.evaluate(() => EARTHXT_DEBUG.snapshot().targetDistance) < before, 'Ctrl + wheel zooms');
    }
    // Pause motion stops the globe and is remembered.
    await page.locator('#motion-toggle').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'paused');
    assert.equal(await page.evaluate(() => EARTHXT_DEBUG.snapshot().autoRotate), false);
    await page.locator('#globe').focus();
    await page.keyboard.press(' ');
    assert.equal(await page.evaluate(() => EARTHXT_DEBUG.snapshot().autoRotate), false, 'Space must not rotate while paused');
    await page.locator('#motion-toggle').click();

    // Old globe links land in the unified page with their place.
    await page.goto(`${server.origin}/earthxt/#/place/fez-medina`);
    await page.waitForURL(`${server.origin}/#/globe/place/fez-medina`);
    await globeReady();
    await page.waitForFunction(() => !document.getElementById('globe-place-card').hidden);
    const native = page.locator('#globe-place-card .map-card-native');
    assert.ok(await native.isVisible());
    assert.equal(await native.getAttribute('dir'), 'rtl');
    assert.equal(await native.innerText(), await page.evaluate(() => ATLAS_DATA.places.find(place => place.id === 'fez-medina').nativeName));
    // The atlas filter dims the globe's dots too.
    await page.fill('#search-input', 'salt');
    await page.waitForFunction(() => document.querySelector('.globe-marker[data-id="fez-medina"]').classList.contains('is-dimmed'));
    assert.ok(await roomy());
    await context.close();
  }
  // A globe nobody can see draws nothing. Motion is left on here, so the
  // globe turns by itself whenever it is in view.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    // Count every animation frame the page asks for, whoever asks.
    await page.addInitScript(() => {
      const request = window.requestAnimationFrame.bind(window);
      window.RAF_REQUESTS = 0;
      window.requestAnimationFrame = callback => { window.RAF_REQUESTS++; return request(callback); };
    });
    const frame = () => page.evaluate(() => EARTHXT_DEBUG.snapshot().frameNumber);
    const turning = async why => {
      const from = await frame();
      await page.waitForFunction(n => EARTHXT_DEBUG.snapshot().frameNumber >= n + 3, from, { timeout: 10000 }).catch(() => assert.fail(why));
    };
    const resting = async why => {
      await page.waitForTimeout(250); // observers report asynchronously
      const from = await frame();
      await page.waitForTimeout(700);
      assert.equal(await frame(), from, why);
    };
    await page.goto(`${server.origin}/#/globe`);
    await page.waitForFunction(() => window.EARTHXT_DEBUG?.snapshot().visibleGlyphs > 500);
    assert.equal(await page.evaluate(() => EARTHXT_DEBUG.snapshot().autoRotate), true);
    await turning('the globe turns while it is in view');
    // Its accessible name holds still while it turns.
    const names = new Set();
    for (let sample = 0; sample < 4; sample++) { names.add(await page.locator('#globe').getAttribute('aria-label')); await page.waitForTimeout(350); }
    assert.deepEqual([...names], ['Text globe, Earth, planet detail, turning.']);
    // Down among the cards, past the last of the stage.
    await page.evaluate(() => scrollTo(0, document.getElementById('globe-stage').getBoundingClientRect().bottom + scrollY + 40));
    assert.ok(await page.evaluate(() => document.getElementById('globe-stage').getBoundingClientRect().bottom < 0));
    await resting('a globe scrolled out of view draws nothing');
    await page.evaluate(() => scrollTo(0, 0));
    await turning('the globe turns again when scrolled back into view');
    // Under the field guide, an opaque full-page reader.
    await page.evaluate(() => { location.hash = '#/read/istanbul'; });
    await page.waitForFunction(() => document.body.classList.contains('is-reading'));
    await resting('a globe under the field guide draws nothing');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.classList.contains('is-reading'));
    await turning('the globe turns again when the field guide closes');
    // Under a field note.
    await page.evaluate(() => { location.hash = '#/place/istanbul'; });
    await page.waitForFunction(() => document.getElementById('place-dialog').open);
    await resting('a globe under a field note draws nothing');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('place-dialog').open);
    await turning('the globe turns again when the field note closes');
    // A still globe is not redrawn at every step of a page scroll: at most
    // once when the header's shadow on it comes to rest.
    await page.locator('#motion-toggle').click();
    await page.waitForTimeout(400);
    const still = await frame();
    // One scroll step per frame, from inside the page, so the steps cannot
    // drift apart on a busy machine.
    const steps = await page.evaluate(async () => {
      let events = 0;
      const count = () => events++;
      addEventListener('scroll', count);
      for (let step = 0; step < 20; step++) { scrollBy({ top: 12, behavior: 'instant' }); await new Promise(resolve => requestAnimationFrame(resolve)); }
      removeEventListener('scroll', count);
      return events;
    });
    assert.ok(steps >= 10 && await page.evaluate(() => scrollY) >= 200, 'the page scrolled step by step');
    await page.waitForTimeout(400);
    assert.ok(await frame() - still <= 2, `a still globe redrew ${await frame() - still} times across ${steps} scroll steps`);
    // The loop sleeps when nothing changes. With all motion paused a globe in
    // full view asks for no animation frame at all...
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(600);
    const idle = () => page.evaluate(async () => {
      const requests = RAF_REQUESTS, frames = EARTHXT_DEBUG.snapshot().frameNumber;
      await new Promise(resolve => setTimeout(resolve, 2000));
      return { requests: RAF_REQUESTS - requests, frames: EARTHXT_DEBUG.snapshot().frameNumber - frames };
    });
    assert.deepEqual(await idle(), { requests: 0, frames: 0 }, 'a paused globe schedules and draws nothing');
    // ...and wakes for one frame when asked.
    await page.locator('#globe').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(n => EARTHXT_DEBUG.snapshot().frameNumber > n, await frame() - 1);
    // At rest the name says where the globe is centred.
    await page.waitForFunction(() => /^Text globe, Earth, planet detail, centered at [\d.]+° [NS]\s+[\d.]+° [EW]\.$/.test(document.getElementById('globe').getAttribute('aria-label')));
    // With motion running but rotation off, only the ocean's shimmer wakes
    // it: a frame every 900 ms, not sixty empty ones a second.
    await page.locator('#motion-toggle').click();
    await page.locator('#rotate-toggle').click();
    assert.equal(await page.evaluate(() => EARTHXT_DEBUG.snapshot().autoRotate), false);
    await page.waitForTimeout(300);
    const shimmer = await idle();
    assert.ok(shimmer.frames >= 1 && shimmer.frames <= 4 && shimmer.requests <= 6, `a resting globe shimmers at its own pace: ${JSON.stringify(shimmer)}`);
    await context.close();
  }
  // Without its map data the atlas's globe shows no invented planet: a plain
  // notice, a retry that works, and the way back to the flat map.
  {
    // No service worker here: once active it would answer the retry from its
    // cache, past the failing route.
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    let failing = true;
    await page.route('**/earthxt/data/world.bin*', route => failing ? route.fulfill({ status: 503, body: '' }) : route.continue());
    await page.goto(`${server.origin}/#/globe`);
    const notice = page.locator('#data-error');
    await notice.waitFor({ state: 'visible' });
    assert.equal((await notice.innerText()).replace(/\s+/g, ' ').trim(), 'The globe’s map data could not load. Try again or go back to the flat map.');
    assert.ok(await page.locator('#loading').isHidden());
    assert.equal(await page.evaluate(() => window.EARTHXT_DEBUG), undefined, 'nothing is drawn without real geography');
    assert.equal(await page.evaluate(() => {
      const canvas = document.getElementById('globe');
      return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(value => value);
    }), false, 'the canvas stays empty');
    await notice.getByRole('button', { name: 'Try again' }).click();
    await page.waitForFunction(() => !document.querySelector('#data-error button').disabled);
    assert.ok(await notice.isVisible(), 'a failed retry keeps the notice');
    failing = false;
    await notice.getByRole('button', { name: 'Try again' }).click();
    await page.waitForFunction(() => window.EARTHXT_DEBUG?.snapshot().visibleGlyphs > 500);
    assert.ok(await notice.isHidden());
    const loaded = await page.evaluate(() => EARTHXT_DEBUG.snapshot());
    assert.equal(loaded.source, 'earth');
    assert.equal(loaded.countryCount, 242);
    assert.ok(loaded.visibleMarkers > 0);
    // The other way out: the notice's link returns to the flat map.
    failing = true;
    await page.reload();
    await notice.waitFor({ state: 'visible' });
    await notice.getByRole('link', { name: 'flat map' }).click();
    await page.waitForFunction(() => document.getElementById('text-atlas').dataset.view === 'flat');
    await context.close();
  }
  // A finger on a phone's globe. A ring low on the stage has no room for its
  // card: the tap must still open the note (no card or lift may slide in
  // under the finger first), and a card left open goes at the next press.
  {
    const context = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const touch = await context.newCDPSession(page);
    const tap = async (x, y) => {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await page.waitForTimeout(70);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const scene = () => page.evaluate(() => {
      const stage = document.getElementById('globe-stage').getBoundingClientRect(), ring = document.querySelector('.globe-marker[data-id="istanbul"]').getBoundingClientRect();
      return { top: stage.top, x: ring.left + ring.width / 2, y: ring.top + ring.height / 2, card: !document.getElementById('globe-place-card').hidden };
    });
    await page.goto(`${server.origin}/#/globe/place/istanbul`);
    await page.waitForFunction(() => window.EARTHXT_DEBUG?.snapshot().visibleGlyphs > 500 && !document.getElementById('globe-place-card').hidden);
    await page.waitForTimeout(600);
    await tap(30, (await scene()).top + 20);
    await page.waitForFunction(() => document.getElementById('globe-place-card').hidden);
    // Drag bare globe until the ring sits just under the middle of the stage.
    for (let step = 0; step < 8; step++) {
      const now = await scene(), by = now.top + 165 - now.y;
      if (Math.abs(by) < 2) break;
      await page.mouse.move(30, now.top + 60);
      await page.mouse.down();
      await page.mouse.move(30, now.top + 60 + by * 0.9, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(250);
    }
    await page.mouse.move(5, 5);
    await page.waitForTimeout(300);
    const low = await scene();
    assert.ok(Math.abs(low.y - low.top - 165) < 6 && !low.card, 'the ring waits low on the stage with no card open');
    await tap(low.x, low.y);
    await page.waitForFunction(() => document.getElementById('place-dialog').open, null, { timeout: 5000 })
      .catch(() => assert.fail('a tap on a low ring opens its field note'));
    assert.equal(new URL(page.url()).hash, '#/place/istanbul');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('place-dialog').open);
    await page.waitForTimeout(400);
    // Focus is back on the ring, so its card is; a tap on bare globe closes it.
    await tap(30, (await scene()).top + 20);
    await page.waitForTimeout(400);
    assert.equal((await scene()).card, false, 'a tap elsewhere on the stage puts the card away');
    await context.close();
  }
  // A window resized under a field note, with the globe scrolled away: the
  // resize clears the canvas and can bring the stage back into view while
  // the note still holds the frame loop. The globe is drawn all the same.
  {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${server.origin}/#/globe`);
    await page.waitForFunction(() => window.EARTHXT_DEBUG?.snapshot().visibleGlyphs > 500);
    await page.evaluate(() => scrollTo(0, document.getElementById('globe-stage').getBoundingClientRect().bottom + scrollY + 10));
    await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => document.getElementById('globe-stage').getBoundingClientRect().bottom < 0), 'the globe is scrolled out of view');
    await page.locator('#daily-card').click();
    await page.waitForFunction(() => document.getElementById('place-dialog').open);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(1200);
    const resized = await page.evaluate(() => {
      const canvas = document.getElementById('globe'), stage = document.getElementById('globe-stage').getBoundingClientRect();
      return { open: document.getElementById('place-dialog').open, seen: stage.bottom > 40 && stage.top < innerHeight,
        ink: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(value => value) };
    });
    assert.deepEqual(resized, { open: true, seen: true, ink: true }, 'a globe brought into view by a resize under a field note is drawn');
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS: a touch tap on a low ring, a resize under a field note, desktop/mobile flat ↔ globe switch on one page, Back, paused hidden globe, no frames while scrolled away or under the reader or a field note, a sleeping frame loop, a steady canvas name, dialog and marker links, place card clear of its ring, old-URL redirect, geography failure notice and retry, shared filter and palette, reopen, cooperative wheel, pause motion, no console/page errors.');
} catch (error) {
  console.error(`Globe navigation smoke failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await server.stop();
}
