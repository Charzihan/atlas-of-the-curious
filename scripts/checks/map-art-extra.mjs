import assert from 'node:assert/strict';
import { cpuMeter, cheapest, fmtCpu, timingCheck, checkFrameCpu, screenshotPath } from '../browser-harness.mjs';
import { runLabelVeilChecks } from './label-veil.mjs';

export async function runMapArtExtraChecks(browser, origin) {
  // The names on the map against the panels over it: a check of its own,
  // run from here so that both callers of this file run it — and first, so
  // that a missed frame budget further down cannot keep it from running.
  await runLabelVeilChecks(browser, origin);

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('frame-ancestors')) errors.push(m.text()); });
  const frames = () => new Promise(resolve => {
    const samples = [], sentences = [], idleOn = []; let last;
    const tick = t => {
      if (last) {
        samples.push(t - last);
        const state = window.ATLAS_MAP_DEBUG.idleState();
        sentences.push(state.sentences); idleOn.push(state.on);
      }
      last = t;
      if (samples.length < 120) requestAnimationFrame(tick);
      else resolve({ avg: samples.reduce((a, b) => a + b, 0) / samples.length, p95: samples.sort((a, b) => a - b)[113], sentences, idleOn, layouts: window.ATLAS_MAP_DEBUG.mainThreadLayoutCalls() });
    }; requestAnimationFrame(tick);
  });
  // What a frame costs the main thread, in CPU time and with no throttle
  // (cpuMeter in ../browser-harness.mjs): monospace, then serif, each the
  // cheaper of two samples taken on a full sea. These two are what the budgets
  // judge, and they are taken in a page visit of their own so that nothing
  // measured is also being checked; the throttled samples further down carry
  // the counts.
  let idleCpu, serifCpu;
  {
    const timing = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const timed = await timing.newPage();
    try {
      await timed.goto(origin);
      await timed.waitForFunction(() => window.ATLAS_MAP_DEBUG?.workerActive());
      await timed.waitForTimeout(600);
      await timed.evaluate(() => window.ATLAS_MAP_ART.setSerif(false));
      assert(await timed.evaluate(() => window.ATLAS_MAP_DEBUG.startIdle()), 'idle mode did not start on the timing page');
      const full = () => timed.waitForFunction(() => {
        const d = window.ATLAS_MAP_DEBUG.idleState();
        return d.on && d.alpha === 1 && d.sentences === d.maxSentences;
      });
      const meter = await cpuMeter(timing, timed);
      const cpuOf = async () => cheapest([await meter.measure(frames, undefined, 120), await meter.measure(frames, undefined, 120)]).cpu;
      await full();
      idleCpu = await cpuOf();
      await timed.evaluate(() => window.ATLAS_MAP_ART.setSerif(true));
      await timed.waitForFunction(() => window.ATLAS_MAP_ART.debug().base?.serif);
      await full();
      serifCpu = await cpuOf();
      // Serif mode is remembered in localStorage; this context is discarded.
      await meter.detach();
    } finally { await timing.close(); }
  }
  try {
    await page.goto(origin);
    await page.waitForFunction(() => window.ATLAS_MAP_DEBUG?.workerActive());
    await page.waitForTimeout(600);
    await page.evaluate(() => { window.ATLAS_MAP_ART.clear(); window.ATLAS_MAP_DEBUG.resetCounters(); });
    const baseline = await page.evaluate(frames);
    // Prepare both modes before sampling so palette construction is outside
    // the frame timings and cannot age the sentences between the two samples.
    await page.evaluate(() => window.ATLAS_MAP_ART.setSerif(true));
    await page.waitForFunction(() => window.ATLAS_MAP_ART.debug().base?.serif);
    await page.evaluate(() => window.ATLAS_MAP_ART.setSerif(false));
    // The roadmap asks whether the typographic fluid holds frame rate under the
    // same throttle as idle mode, so the comparison is like for like: the same
    // sea, the same drifting sentences, the same 4x CPU, monospace then serif.
    assert(await page.evaluate(() => window.ATLAS_MAP_DEBUG.startIdle()), 'idle mode did not start');
    // A full sea, and a full sea again before the second sample: a sentence
    // reaches the far coast about twenty seconds after it spawns, and the six
    // that start together come to the end of their corridors together, so
    // whichever sample happens to run at that moment would otherwise be timing
    // a thinner sea than the other one.
    const seaIsFull = () => page.waitForFunction(() => {
      const d = window.ATLAS_MAP_DEBUG.idleState();
      return d.on && d.alpha === 1 && d.sentences === d.maxSentences;
    });
    await seaIsFull();
    const sentenceCount = await page.evaluate(() => window.ATLAS_MAP_DEBUG.idleSentences().length);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.resetCounters());
    const idle = await page.evaluate(frames);
    await page.evaluate(() => window.ATLAS_MAP_ART.setSerif(true));
    // The serif ink has to be on the canvas before the frames are timed, not
    // merely requested: wait for the repaint the palette's arrival triggers.
    await page.waitForFunction(() => window.ATLAS_MAP_ART.debug().base?.serif);
    await seaIsFull();
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.resetCounters());
    const serif = await page.evaluate(frames);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const counts = sample => `${Math.min(...sample.sentences)}..${Math.max(...sample.sentences)}`;
    console.log(`serif fluid at 4x CPU: avg ${serif.avg.toFixed(2)}ms, p95 ${serif.p95.toFixed(2)}ms, sentences ${counts(serif)}; idle at 4x CPU: avg ${idle.avg.toFixed(2)}ms, p95 ${idle.p95.toFixed(2)}ms, sentences ${counts(idle)}; unthrottled vsync: avg ${baseline.avg.toFixed(2)}ms, p95 ${baseline.p95.toFixed(2)}ms (intervals, not judged); main-thread layouts ${serif.layouts}`);
    console.log(`serif fluid, main thread (${serifCpu.domain}, 1x CPU, cheaper of 2): ${fmtCpu(serifCpu)}; monospace idle: ${fmtCpu(idleCpu)}`);
    assert(sentenceCount > 0, 'no sentences adrift');
    for (const [name, sample] of [['idle', idle], ['serif', serif]]) {
      assert(sample.idleOn.every(Boolean), `${name} sample ended idle mode`);
      // Both samples start on a full sea, and the sentence counts are printed
      // above. They used to be asserted too ("at most one sentence may finish
      // its drift during a sample"), because the two throttled interval
      // timings were compared with each other and had to be of the same
      // workload. Those intervals are no longer judged — the budgets read the
      // CPU samples taken on the timing page — and a throttled sample lasts
      // six seconds or more, long enough for two sentences to reach the far
      // coast on an ordinary run, so the assertion had become a coin toss
      // guarding nothing. What these samples still prove is below: idle mode
      // stayed on, and no layout ran on the main thread.
    }
    assert.equal(serif.layouts, 0, 'serif fluid performed main-thread layout');
    assert.equal(idle.layouts, 0, 'idle mode performed main-thread layout');
    // Timing budgets (ATLAS_TIMING decides what a miss means): what the serif
    // sea may cost the main thread next to the monospace sea beside it, and
    // the absolute per-frame budget on its own. Both used to be frame
    // intervals at a 4x throttle ("serif within 1.25x of idle"), where every
    // frame lands on a whole vsync and the two seas read the same unless one
    // of them crossed a quantum. In CPU time the difference is visible: over
    // three runs on the calibration machine serif cost 1.13-1.31 times the
    // monospace script (3.72-3.87ms against 2.85-3.42ms) and 1.08-1.21 times
    // its tasks (10.84-12.22ms against 9.26-11.32ms). The ratios allow that
    // much and a little more; a serif path that doubled its work would not fit.
    const SERIF_OVER_MONO = { script: 1.5, task: 1.35 };
    for (const key of ['script', 'task']) {
      timingCheck(serifCpu[key] <= idleCpu[key] * SERIF_OVER_MONO[key], `serif ${key} ${serifCpu[key].toFixed(2)}ms per frame exceeds ${SERIF_OVER_MONO[key]}x monospace idle ${idleCpu[key].toFixed(2)}ms`);
    }
    checkFrameCpu('serif idle frame', serifCpu);
    // Pictures go to test-results/screenshots/ unless ATLAS_UPDATE_SCREENSHOTS=1
    // asks for the committed copies in docs/screenshots/ to be refreshed.
    await page.screenshot({ path: screenshotPath('phase8-serif.png') });
    // The same serif atlas close up, where the glyphs are legible as type.
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.setZoom(2.5));
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.settle());
    await page.waitForTimeout(300);
    await page.screenshot({ path: screenshotPath('phase8-serif-zoom.png') });
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.setZoom(1));
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.settle());
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.stopIdle());
    for (const shot of [['salar-de-uyuni', 'phase7-story'], ['wadi-rum', 'phase7-wadi-rum']]) {
      await page.evaluate(id => window.ATLAS_MAP_ART.country(id), shot[0]);
      const shaped = await (await page.waitForFunction(id => { const d = window.ATLAS_MAP_ART.debug(); return d.result?.id === id ? d.result : false; }, shot[0])).jsonValue();
      assert.equal(shaped.mode, 'country', shot[0] + ' did not fill its country');
      await page.waitForTimeout(400);
      await page.screenshot({ path: screenshotPath(shot[1] + '.png') });
    }
    await page.evaluate(() => window.ATLAS_MAP_ART.route({ lat: -35, lon: -130 }, 'shibuya-crossing'));
    await page.waitForFunction(() => window.ATLAS_MAP_ART.debug().result?.mode === 'route');
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.setZoom(2.5));
    await page.evaluate(() => window.ATLAS_MAP_DEBUG.settle());
    const out = await (await page.waitForFunction(() => { const d = window.ATLAS_MAP_ART.debug(); return d.result?.mode === 'route' ? d : false; })).jsonValue();
    const rects = await page.locator('.map-label-line, .map-ocean-label.is-placed').evaluateAll(els => {
      const z = window.ATLAS_MAP_DEBUG.getZoom(), origin = document.querySelector('.map-zoom').getBoundingClientRect();
      return els.map(el => el.getBoundingClientRect()).filter(r => r.width && r.height).map(r => ({ x0: (r.left - origin.left) / z, x1: (r.right - origin.left) / z, y0: (r.top - origin.top) / z, y1: (r.bottom - origin.top) / z }));
    });
    for (const l of out.result.lines) for (const b of rects) {
      const a = l.bounds;
      assert(a.x1 <= b.x0 + .2 || a.x0 >= b.x1 - .2 || a.y1 <= b.y0 + .2 || a.y0 >= b.y1 - .2, 'route overlaps a painted place/ocean label');
    }
    // Nearly identical and antipodal endpoints must remain finite.
    for (const from of [{ lat: 35.66, lon: 139.7 }, { lat: -35.66, lon: -40.3 }]) {
      await page.evaluate(from => window.ATLAS_MAP_ART.route(from, 'shibuya-crossing'), from);
      const d = await (await page.waitForFunction(() => { const d = window.ATLAS_MAP_ART.debug(); return d.result?.mode === 'route' ? d : false; })).jsonValue();
      assert(d.result.segments.every(s => [s.a.x, s.a.y, s.b.x, s.b.y].every(Number.isFinite)));
    }
    // Geolocation exercises the actual application event and nearest-place lookup.
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 48, longitude: -123 });
    await page.click('#map-locate');
    await page.waitForFunction(() => window.ATLAS_MAP_ART.debug().request?.from?.lat === 48 && window.ATLAS_MAP_ART.debug().request?.from?.lon === -123);
    assert.equal(await page.evaluate(() => window.ATLAS_MAP_ART.debug().request.id), 'hoh-rainforest');
    // Confirm the new worker modules are in the active offline cache.
    await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })); });
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => window.ATLAS_MAP_DEBUG?.workerActive());
    // Serif mode was on before the reload, so it is on after it — and the
    // palette is rebuilt from the cached worker modules with no network at all.
    await page.waitForFunction(() => window.ATLAS_MAP_ART.debug().base?.serif);
    assert.equal(await page.getAttribute('#map-serif', 'aria-pressed'), 'true', 'serif mode did not persist across a reload');
    await page.click('#map-serif');
    assert.equal(await page.getAttribute('#map-serif', 'aria-pressed'), 'false');
    await page.reload();
    await page.waitForFunction(() => window.ATLAS_MAP_DEBUG?.workerActive());
    assert.equal(await page.getAttribute('#map-serif', 'aria-pressed'), 'false', 'serif mode came back after being turned off');
    await page.click('#map-serif');
    await page.waitForFunction(() => window.ATLAS_MAP_ART.debug().base?.serif);
    assert.deepEqual(errors, []);
    console.log('map art: painted labels at 2.5x, degenerate routes, geolocation, offline worker/serif reload and a remembered toggle OK');
  } finally { await context.close(); }

  for (const options of [{ viewport: { width: 390, height: 844 } }, { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }]) {
    const c = await browser.newContext(options), p = await c.newPage();
    try {
      await p.goto(origin);
      await p.waitForFunction(() => window.ATLAS_MAP_DEBUG?.workerActive());
      await p.waitForTimeout(400);
      await p.evaluate(() => window.ATLAS_MAP_ART.country('petra'));
      const out = await (await p.waitForFunction(() => { const d = window.ATLAS_MAP_ART.debug(); return d.result?.id === 'petra' ? d : false; })).jsonValue();
      assert(out.result.complete);
      await p.click('#map-serif');
      await p.waitForFunction(() => window.ATLAS_MAP_ART.debug().palette);
      assert.equal(await p.getAttribute('#map-serif', 'aria-pressed'), 'true');
      assert.equal(await p.evaluate(() => window.ATLAS_MAP_DEBUG.startIdle()), false);
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow');
      if (options.viewport.width === 390) await p.waitForTimeout(200);
      if (options.viewport.width === 390) await p.screenshot({ path: screenshotPath('phase7-phone.png') });
      console.log(`map art ${options.reducedMotion || 'phone'}: complete story as a ${out.result.mode}, serif toggle, no idle, no horizontal overflow OK`);
    } finally { await c.close(); }
  }
  for (const query of ['?noflags=countryStories,routeText,serifAtlas', '?noflags=editorial']) {
    const c = await browser.newContext(), p = await c.newPage();
    try {
      await p.goto(origin + '/' + query);
      await p.waitForFunction(() => window.ATLAS_MAP_ART && window.ATLAS_TEXT_READY);
      await p.waitForSelector('.map-marker');
      assert.equal(await p.locator('#dialog-map-actions').evaluate(el => el.hidden), true);
      if (query.includes('serifAtlas')) {
        assert.equal(await p.locator('#map-serif').isVisible(), false);
        const result = await p.evaluate(() => {
          window.ATLAS_MAP_ART.country('petra');
          window.ATLAS_MAP_ART.route({ lat: 0, lon: 0 }, 'petra');
          return { serif: window.ATLAS_MAP_ART.setSerif(true), art: window.ATLAS_MAP_ART.debug().request };
        });
        assert.deepEqual(result, { serif: false, art: null });
      }
    } finally { await c.close(); }
  }
  console.log('map art: feature flags and editorial fallback hide unavailable controls OK');

}
