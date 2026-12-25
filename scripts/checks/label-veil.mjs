/* Atlas of the Curious — names under the page's floating panels.

   A place or sea name any part of which lies under a panel floating over the
   flat map is veiled (veilLabels() in js/map.js, `.is-veiled`) until the map
   moves it out again. The veil is settled when the names are placed, when the
   map pans or zooms and when the page scrolls, so anything else that changes
   what floats over the map has to ask for it too. One claim so far:

     The globe is not a panel. It covers the whole viewport while it shows,
     and a scroll under it must not leave every name on the flat map hidden
     when the reader switches back.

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

    // Globe, a scroll under it, and back.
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
    assert.deepEqual(errors, [], 'page errors during the label veil checks');
  } finally { await context.close(); }
}
