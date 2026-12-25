/* Atlas of the Curious — names under the page's floating panels.

   A place or sea name any part of which lies under a panel floating over the
   flat map is veiled (veilLabels() in js/map.js, `.is-veiled`) until the map
   moves it out again. The veil is settled when the names are placed, when the
   map pans or zooms and when the page scrolls, so anything else that changes
   what floats over the map has to ask for it too. Two claims:

     1. The globe is not a panel. It covers the whole viewport while it shows,
        and a scroll under it must not leave every name on the flat map hidden
        when the reader switches back.

     2. A name hidden under a transient panel (the gesture hint in the middle
        of the map) comes back when the panel goes away, without waiting for
        the next scroll, pan or zoom.

   Run with the map-art checks (scripts/checks/run-map-art.mjs --extra-only)
   and in scripts/smoke.mjs, through runMapArtExtraChecks(). */
import assert from 'node:assert/strict';

export async function runLabelVeilChecks(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // Read from the document, not from ATLAS_MAP_DEBUG.veiled(): that hook
  // settles the veil itself, and whether it was settled is the question.
  const veiled = () => page.evaluate(() =>
    [...document.querySelectorAll('.map-stage .is-veiled')].map(el => el.textContent.trim()));
  const oceanNames = () => page.locator('.map-stage .map-ocean-label').count();
  try {
    await page.goto(origin);
    await page.waitForFunction(() => window.ATLAS_MAP_DEBUG?.workerActive());
    await page.waitForSelector('.map-stage .map-ocean-label.is-placed');
    await page.waitForTimeout(600);
    assert(await oceanNames() >= 6, 'the flat map shows fewer than six sea names at 1440x900');
    const before = await veiled();

    // 1. Globe, a scroll under it, and back.
    await page.click('[data-view-target="globe"]');
    await page.waitForFunction(() => document.getElementById('text-atlas').dataset.view === 'globe');
    await page.evaluate(() => window.scrollBy(0, 30));
    await page.waitForTimeout(250);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    await page.click('[data-view-target="flat"]');
    await page.waitForFunction(() => document.getElementById('text-atlas').dataset.view === 'flat');
    await page.waitForTimeout(250);
    assert.deepEqual(await veiled(), before, 'names veiled on the flat map after a visit to the globe');
    console.log(`label veil: all ${await oceanNames()} sea names are back after a scroll under the globe OK`);

    // 2. Zoom until a name sits where the gesture hint appears, then turn the
    // wheel without Ctrl: the hint comes up over the name and the page scrolls.
    await page.evaluate(() => { try { sessionStorage.removeItem('atlas:zoom-hint'); } catch (e) { /* private mode */ } });
    await page.mouse.move(1340, 650);
    await page.keyboard.down('Control');
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(120); }
    await page.keyboard.up('Control');
    await page.waitForTimeout(900);
    const settled = await veiled();
    await page.mouse.move(700, 600);
    await page.mouse.wheel(0, 20);
    await page.waitForFunction(() => !document.getElementById('gesture-hint').hidden);
    await page.waitForTimeout(250);
    const underHint = (await veiled()).filter(name => !settled.includes(name));
    assert(underHint.length > 0, 'no name lies under the gesture hint: the zoom above no longer sets one there');
    await page.waitForFunction(() => document.getElementById('gesture-hint').hidden, null, { timeout: 5000 });
    await page.waitForTimeout(250);
    const left = (await veiled()).filter(name => !settled.includes(name));
    assert.deepEqual(left, [], 'names still veiled after the gesture hint went away');
    console.log(`label veil: ${underHint.join(', ')} hidden under the gesture hint and back when it goes OK`);
    assert.deepEqual(errors, [], 'page errors during the label veil checks');
  } finally { await context.close(); }
}
