import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createMapArtEngine, flowPreparationCount } from '../../js/map-art.js';
import { readFontRoles, readFontFamily, readMapStoryFamily } from '../../js/text.js';
import { InkPaletteCache, scheduleMeasurement } from '../../earthxt/ink-palette.js';
import { TextRenderer } from '../../earthxt/renderer.js';
import { PlaceLayer } from '../../earthxt/place-layer.js';
import { globePlaces } from '../../earthxt/places.js';
import { Geography } from '../../earthxt/geography.js';
import { LEVELS } from '../../earthxt/lod.js';
import { registryDocument } from './fonts-fixture.mjs';
import { bundleEarthxt } from '../../scripts/earthxt/standalone.mjs';

const doc = registryDocument(), roles = readFontRoles(doc);
const fonts = { label: roles['globe-label'], mono: readFontFamily(doc, '--font-mono'), serif: readMapStoryFamily(doc) };
let measurements = 0, inkReads = 0;
// Synthetic advances and alpha coverage exercise the real palette path, not
// browser font rasterization. Every candidate has a different measured tone.
class InkCanvas {
  constructor(width, height) { this.width = width; this.height = height; }
  getContext() {
    return {
      scale(dpr) { this.dpr = dpr; }, clearRect() {},
      measureText(text) { measurements++; return { width: [...text].length * 6 }; },
      fillText(glyph, x, y) { Object.assign(this, { glyph, x, y }); },
      getImageData(x, y, width, height) {
        inkReads++;
        const data = new Uint8ClampedArray(width * height * 4), dpr = this.dpr;
        if (this.glyph !== '\ue000') {
          const alpha = this.glyph.codePointAt(0) % 230 + 25;
          for (let row = Math.ceil((this.y - 3) * dpr); row < Math.floor((this.y + 3) * dpr); row++) {
            for (let col = Math.ceil((this.x + 1) * dpr); col < Math.floor((this.x + 5) * dpr); col++) data[(row * width + col) * 4 + 3] = alpha;
          }
        }
        return { data };
      }
    };
  }
}
globalThis.OffscreenCanvas = InkCanvas;

function scheduledEngine() {
  const engine = createMapArtEngine(), tasks = [];
  const cache = new InkPaletteCache(request => engine.paletteAsync(request, task => tasks.push(task)));
  async function finish(promise) {
    await Promise.resolve(); // let cache enqueue its builder
    while (tasks.length) {
      const before = inkReads;
      tasks.shift()();
      assert.ok(inkReads - before <= 1, 'timer fallback measures at most one glyph per task');
    }
    return promise;
  }
  return { engine, cache, tasks, finish };
}

test('palette preparation yields before measurement, shares the atlas path, and caches every key', async () => {
  const { engine, cache, tasks, finish } = scheduledEngine();
  const before = inkReads;
  const pending = cache.prepare(fonts.serif, 8, 11, 1);
  assert.equal(cache.prepare(fonts.serif, 8, 11, 1), pending, 'duplicate pending requests share a promise');
  assert.equal(cache.get(fonts.serif, 8, 11, 1).status, 'building');
  assert.equal(inkReads, before);
  await Promise.resolve();
  assert.equal(inkReads, before, 'even builder startup defers all ink measurement');
  assert.equal(tasks.length, 1);
  const entry = await finish(pending);
  assert.equal(entry.status, 'ready');
  assert.ok(entry.palette.levels >= 6);
  assert.ok(entry.palette.ramp.every(g => g.width <= 8 && g.spill <= 0.06));
  const built = inkReads;
  const request = { family: fonts.serif, charW: 8, lineH: 11, size: 11, dpr: 1, cols: 1, rows: 1 };
  assert.equal(engine.palette(request), entry.palette, 'synchronous atlas action shares the cache');
  assert.deepEqual(createMapArtEngine().palette(request), entry.palette, 'sliced and synchronous measurement return identical palettes');
  assert.ok(inkReads > built);
  const changes = [
    [fonts.serif, 9, 11, 1], [fonts.serif, 8, 12, 1], [fonts.serif, 8, 11, 2],
    [fonts.mono, 8, 11, 1]
  ];
  for (const key of changes) {
    const old = inkReads;
    const next = await finish(cache.prepare(...key));
    assert.equal(next.status, 'ready');
    assert.notEqual(next, entry);
    assert.ok(inkReads > old, 'family, width, height and DPR each invalidate the cache');
  }
  const prepared = { measurements, inkReads };
  for (const key of [[fonts.serif, 8, 11, 1], ...changes]) await cache.prepare(...key);
  assert.deepEqual({ measurements, inkReads }, prepared, 'returning to any prepared key reuses it');
  assert.equal(cache.get(fonts.serif, 8, 11, 1), entry);
});

test('idle preparation respects the available slice and unavailable palettes are cached', async () => {
  const engine = createMapArtEngine(), tasks = [];
  const pending = engine.paletteAsync({ family: fonts.serif, charW: 1, lineH: 9, size: 9, dpr: 1 }, task => tasks.push(task));
  const before = inkReads;
  tasks.shift()({ timeRemaining: () => 0 });
  assert.equal(inkReads, before, 'no work when the idle deadline has expired');
  while (tasks.length) tasks.shift()();
  const palette = await pending;
  assert.equal(palette.usable, false, 'no glyph advance fits a one-pixel cell');
  let builds = 0;
  const cache = new InkPaletteCache(() => { builds++; return palette; });
  assert.equal((await cache.prepare(fonts.serif, 1, 9, 1)).status, 'unavailable');
  await cache.prepare(fonts.serif, 1, 9, 1);
  assert.equal(builds, 1);
  const failed = new InkPaletteCache(() => { throw new Error('no canvas'); });
  assert.match((await failed.prepare(fonts.serif, 8, 11, 1)).reason, /no canvas/);
});

test('a globe that leaves no idle time still gets its palette: timed-out idle callbacks measure one slice', async () => {
  const previous = globalThis.requestIdleCallback, idle = [];
  globalThis.requestIdleCallback = (callback, options) => idle.push({ callback, options });
  try {
    const request = { family: fonts.serif, charW: 8, lineH: 12, size: 12, dpr: 1, cols: 1, rows: 1 };
    const busy = { didTimeout: true, timeRemaining: () => 0 };
    // The engine's own scheduling never measures on an expired deadline.
    const starved = createMapArtEngine(), tasks = [];
    starved.paletteAsync({ ...request, lineH: 13 }, task => tasks.push(task));
    let before = inkReads;
    for (let turn = 0; turn < 50; turn++) tasks.shift()(busy);
    assert.equal(inkReads, before, 'without a granted slice a saturated page starves the palette');
    // The globe's scheduling sets a timeout and grants each late callback a slice.
    const pending = createMapArtEngine().paletteAsync(request, scheduleMeasurement);
    let settled = false, turns = 0;
    pending.then(() => { settled = true; });
    before = inkReads;
    assert.equal(idle.length, 1);
    assert.equal(inkReads, before, 'still nothing is measured in the calling task');
    while (!settled) {
      assert.ok(idle.length === 1 && turns++ < 5000, 'one pending callback at a time, and an end');
      const { callback, options } = idle.shift();
      assert.ok(options.timeout > 0 && options.timeout <= 200, 'the idle request carries a short timeout');
      const start = performance.now();
      callback(busy);
      assert.ok(performance.now() - start < 50, 'a forced slice is short');
      await Promise.resolve();
    }
    assert.ok(inkReads > before);
    const palette = await pending;
    assert.equal(palette.usable, true);
    assert.deepEqual(createMapArtEngine().palette(request), palette, 'forced slices measure the same palette');
    // With idle time to spare the real deadline is passed through untouched.
    const spare = { didTimeout: false, timeRemaining: () => 40 };
    let seen;
    scheduleMeasurement(deadline => { seen = deadline; });
    idle.shift().callback(spare);
    assert.equal(seen, spare);
  } finally { if (previous === undefined) delete globalThis.requestIdleCallback; else globalThis.requestIdleCallback = previous; }
});

test('the palette cache keeps the six most recently prepared sizes, however many a resize walks through', async () => {
  let builds = 0;
  const cache = new InkPaletteCache(async () => { builds++; return { usable: false, reason: 'stub' }; });
  const first = cache.prepare(fonts.serif, 8, 11, 2);
  for (let step = 0; step < 100; step++) {
    cache.prepare(fonts.serif, 8 + step / 16, 11 + step / 16, 2);
    if (step % 4 === 0) cache.prepare(fonts.serif, 8, 11, 2); // a size that keeps being asked for
  }
  assert.equal(cache.entries.size, 6);
  assert.equal(cache.prepare(fonts.serif, 8, 11, 2), first, 'a size prepared again and again is never dropped');
  assert.ok(cache.get(fonts.serif, 8 + 99 / 16, 11 + 99 / 16, 2), 'the newest size is kept');
  assert.equal(cache.get(fonts.serif, 8 + 50 / 16, 11 + 50 / 16, 2), undefined, 'sizes passed through are dropped');
  assert.equal((await first).status, 'unavailable');
  await new Promise(resolve => setTimeout(resolve)); // every build started above has run
  const before = builds;
  await cache.prepare(fonts.serif, 8 + 50 / 16, 11 + 50 / 16, 2);
  assert.equal(builds, before + 1, 'a dropped size is measured again if it comes back');
  assert.equal(cache.entries.size, 6);
});

test('standalone bundle executes the same lazy palette without workers or network', async () => {
  const bundled = runInNewContext(await bundleEarthxt('ink-palette.js'), {
    OffscreenCanvas: InkCanvas, Intl, performance, setTimeout: callback => queueMicrotask(callback)
  });
  const cache = new bundled.InkPaletteCache();
  const pending = cache.prepare(fonts.serif, 8, 11, 1);
  assert.equal(cache.prepare(fonts.serif, 8, 11, 1), pending);
  const entry = await pending;
  assert.equal(entry.status, 'ready');
  assert.equal(entry.palette.font, `11px ${fonts.serif}`);
  assert.ok(entry.palette.ramp.every(glyph => glyph.width <= 8 && glyph.spill <= 0.06));
});

class Node {
  constructor() { this.style = { setProperty() {} }; this.dataset = {}; this.hidden = true; this.children = []; }
  setAttribute() {} addEventListener() {} append(...nodes) { this.children.push(...nodes); }
  contains() { return false; } matches() { return false; }
}
const raw = await readFile(new URL('../../earthxt/data/world.bin', import.meta.url));
const meta = JSON.parse(await readFile(new URL('../../earthxt/data/world.json', import.meta.url), 'utf8'));
const geography = new Geography(meta, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const window = {};
runInNewContext(await readFile(new URL('../../js/data.js', import.meta.url), 'utf8'), { window });
const places = globePlaces(window.ATLAS_DATA.places);

function recorder(nativeSpacing, inkHeight) {
  const marks = [];
  const context = { setTransform() {}, clearRect() { marks.length = 0; }, fillRect() {},
    measureText(text) {
      measurements++;
      return { width: [...text].length * 6, actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: [...text].length * 6 + Math.max(0, [...text].length - 1) * (parseFloat(this.letterSpacing) || 0),
        actualBoundingBoxAscent: inkHeight - 1, actualBoundingBoxDescent: 1 };
    },
    fillText(text, x, y) { marks.push({ text, x, y, font: this.font, color: this.fillStyle, spacing: this.letterSpacing, align: this.textAlign, baseline: this.textBaseline }); },
    beginPath() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, arc(...args) { marks.push({ dot: args, color: this.fillStyle }); }
  };
  if (nativeSpacing) context.letterSpacing = '0px';
  const renderer = new TextRenderer({ getContext: () => context }, new Node(), fonts);
  renderer.prepareLabels(geography.labels());
  renderer.places = new PlaceLayer(new Node(), new Node(), places, roles, new Map(places.map(place => [place.category, '#abcdef'])));
  renderer.places.resize(1000, 800);
  renderer.resize(1000, 800);
  // One mark per cell is the reference raster; the row-run test below turns
  // runs back on and checks them against it.
  renderer.rowRuns = false;
  return { renderer, marks };
}

test('row runs paint the same glyphs on the same cells as the cell-by-cell path, mono and Serif', async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: tag => tag === 'canvas' ? new InkCanvas() : new Node() };
  try {
    const { renderer, marks } = recorder(true, 8);
    const { cache, finish } = scheduledEngine();
    renderer.palettes = cache;
    const camera = { latitude: 18, longitude: 15, distance: 2.05 }, level = LEVELS[2];
    const entry = await finish(renderer.preparePalette(level));
    assert.equal(entry.runs, true, 'the palette widths were checked against the canvas advance');
    const ramp = new Map(entry.palette.ramp.map(glyph => [glyph.glyph, glyph]));
    for (const serif of [false, true]) {
      const options = { labels: true, grid: true, animateOcean: true, time: 1900, serif };
      const cells = renderer.draw(camera, level, geography, options), reference = structuredClone(marks);
      assert.equal(cells.rowRuns, false);
      assert.equal(cells.textCalls, cells.visibleGlyphs);
      renderer.rowRuns = true;
      if (!serif) {
        assert.equal(renderer.draw(camera, level, geography, options).rowRuns, false, 'no measured advance yet: mono stays cell by cell');
        assert.deepEqual(marks, reference);
        const before = measurements;
        renderer.prepareRuns(level);
        assert.ok(measurements > before);
        renderer.prepareRuns(level);
      }
      const measured = measurements;
      const result = renderer.draw(camera, level, geography, options);
      assert.equal(measurements, measured, 'a frame measures nothing');
      assert.equal(result.rowRuns, true);
      assert.equal(result.visibleGlyphs, cells.visibleGlyphs);
      assert.ok(result.textCalls < cells.textCalls / 2, `${result.textCalls} runs for ${cells.textCalls} cells`);
      const { cellWidth } = renderer.grid, expanded = [];
      for (const mark of marks.slice(0, result.textCalls)) {
        const glyphs = [...mark.text], advance = serif ? ramp.get(glyphs[0]).width : 6;
        if (glyphs.length > 1) assert.equal(mark.spacing, `${cellWidth - advance}px`, 'the canvas spaces a run to the cell pitch');
        if (serif) assert.ok(glyphs.every(glyph => glyph === glyphs[0]), 'a Serif run repeats one measured glyph');
        // The reference centres mono glyphs on the cell and starts Serif
        // glyphs half their width before it; runs always start at the left.
        glyphs.forEach((text, k) => expanded.push({ ...mark, text, x: mark.x + k * cellWidth + (serif ? 0 : advance / 2) }));
      }
      assert.equal(expanded.length, cells.visibleGlyphs);
      for (let i = 0; i < expanded.length; i++) {
        const run = expanded[i], cell = reference[i];
        assert.ok(run.text === cell.text && run.y === cell.y && run.color === cell.color && run.font === cell.font && Math.abs(run.x - cell.x) < 1e-9,
          `cell ${i}: ${JSON.stringify(run)} / ${JSON.stringify(cell)}`);
      }
      assert.deepEqual(marks.slice(result.textCalls), reference.slice(cells.textCalls), 'names, markers and place labels are untouched');
      renderer.rowRuns = false;
    }
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});

for (const nativeSpacing of [false, true]) test(`only raster glyphs change; all names and markers hold their pixels (spacing API ${nativeSpacing})`, async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: tag => tag === 'canvas' ? new InkCanvas() : new Node() };
  try {
    for (const inkHeight of [8, 18]) {
      const { renderer, marks } = recorder(nativeSpacing, inkHeight);
      const { cache, finish } = scheduledEngine();
      renderer.palettes = cache;
      const camera = { latitude: 18, longitude: 15, distance: 2.05 }, level = LEVELS[2];
      const options = { labels: true, grid: true, animateOcean: false, time: 1000 };
      const original = renderer.draw(camera, level, geography, options);
      const mono = structuredClone(marks), geometry = renderer.labelSnapshot();
      const placeGeometry = () => {
        const { placeLayoutPasses, ...rest } = renderer.places.snapshot();
        return rest;
      };
      const nodes = () => [...renderer.labelNodes.values(), ...renderer.places.nodes.values()].map(node => ({ hidden: node.hidden, transform: node.style.transform }));
      const originalPlaces = placeGeometry(), originalNodes = nodes();
      assert.ok(original.visibleMarkers > 0);
      assert.ok(original.labelledPlaces > 0);
      assert.ok(inkHeight === 8 ? original.silhouetteLabels >= 3 : original.fallbackLabels >= 3);
      const prepared = { measurements, inkReads };
      renderer.draw(camera, level, geography, { ...options, serif: true });
      assert.deepEqual(marks, mono, 'unrequested palette uses mono without starting a build');
      const pending = renderer.preparePalette(level);
      renderer.draw(camera, level, geography, { ...options, serif: true });
      assert.deepEqual(marks, mono, 'pending palette leaves mono visible');
      assert.deepEqual({ measurements, inkReads }, prepared);
      const entry = await finish(pending), warm = { measurements, inkReads };
      const preparations = flowPreparationCount(), labelPreparations = renderer.places.router.preparationCount();
      for (const time of [0, 1900, 5000]) {
        const result = renderer.draw(camera, level, geography, { ...options, serif: true, time });
        assert.equal(flowPreparationCount(), preparations, 'Serif frames never enter preparation, even on a warm cache');
        assert.equal(renderer.places.router.preparationCount(), labelPreparations);
        assert.equal(result.serifActive, true);
        assert.equal(result.visibleGlyphs, original.visibleGlyphs);
        assert.deepEqual(renderer.labelSnapshot(), geometry, 'classification, masks, names and pills stay identical');
        assert.deepEqual(placeGeometry(), originalPlaces);
        assert.deepEqual(nodes(), originalNodes);
        assert.deepEqual(marks.slice(result.visibleGlyphs), mono.slice(original.visibleGlyphs), 'all non-raster canvas marks keep their font and position');
        const raster = marks.slice(0, result.visibleGlyphs);
        const paletteGlyphs = new Map(entry.palette.ramp.map(g => [g.glyph, g]));
        assert.ok(raster.every(mark => paletteGlyphs.has(mark.text) && mark.font === entry.palette.font));
        for (let i = 0; i < raster.length; i++) {
          assert.equal(raster[i].x + paletteGlyphs.get(raster[i].text).width / 2, mono[i].x);
          assert.equal(raster[i].y, mono[i].y);
          assert.equal(raster[i].color, mono[i].color);
        }
      }
      const still = structuredClone(marks);
      renderer.draw(camera, level, geography, { ...options, serif: true, animateOcean: true, time: 1900 });
      assert.notDeepEqual(marks.slice(0, original.visibleGlyphs), still.slice(0, original.visibleGlyphs), 'ocean ripple changes the light-band glyphs');
      renderer.draw(camera, level, geography, options);
      assert.deepEqual(marks, mono, 'switching off restores mono exactly');
      await renderer.preparePalette(level);
      renderer.resize(1001, 800); // below the cap: cell dimensions unchanged
      assert.equal(await renderer.preparePalette(level), entry, 'viewport dimensions alone are not a palette key');
      assert.deepEqual({ measurements, inkReads }, warm, 'frames and prepared toggles perform no measurement');
      renderer.resize(1000, 800, 2);
      assert.equal(renderer.draw(camera, level, geography, { ...options, serif: true }).serifActive, false, 'new DPR cannot paint an old palette');
    }
  } finally { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; }
});

test('coasts use the densest tone even at Planet detail; oceans including grid cells use the sparse band', async () => {
  const { cache, finish } = scheduledEngine();
  const draws = [], samples = [];
  const context = { setTransform() {}, clearRect() { draws.length = 0; }, fillRect() {},
    fillText(text, x, y) { draws.push({ text, x, y }); } };
  const renderer = new TextRenderer({ getContext: () => context }, new Node(), fonts);
  renderer.palettes = cache;
  renderer.resize(400, 400);
  const entry = await finish(renderer.preparePalette(LEVELS[0]));
  assert.ok(entry.land[0].inkCoverage < entry.land[3].inkCoverage, 'the limb is sparser than the centre');
  for (let band = 1; band < entry.land.length; band++) assert.ok(entry.land[band].inkCoverage >= entry.land[band - 1].inkCoverage);
  assert.equal(entry.land[4], entry.palette.ramp.at(-1));
  assert.ok(entry.ocean.every(glyph => entry.palette.ramp.indexOf(glyph) / (entry.palette.levels - 1) <= 0.1));
  const provider = { sample(latitude, longitude, level, out) {
    out.country = latitude > 0 ? 1 : 0;
    out.coast = out.country && latitude < 5;
    out.border = Boolean(out.coast);
    samples.push({ country: out.country, coast: out.coast });
  } };
  renderer.draw({ latitude: 0, longitude: 0, distance: 3.2 }, LEVELS[0], provider, { serif: true, grid: true });
  // The painter batches by colour; recover row/column order from positions.
  draws.sort((a, b) => a.y - b.y || a.x - b.x);
  assert.equal(draws.length, samples.length);
  assert.ok(samples.some(sample => sample.coast));
  const inland = new Set();
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].coast) assert.equal(draws[i].text, entry.palette.ramp.at(-1).glyph);
    else if (!samples[i].country) assert.ok(entry.ocean.some(g => g.glyph === draws[i].text));
    else inland.add(draws[i].text);
  }
  assert.ok(inland.size >= 2, 'lighting varies inland ink density');
});

test('a six-entry palette keeps oceans in the sparsest tenth, including animated ripple cells', async () => {
  const ramp = Array.from({ length: 6 }, (_, i) => ({ glyph: String(i), width: 6, inkCoverage: (i + 1) / 10 }));
  const cache = new InkPaletteCache(() => ({ usable: true, levels: 6, ramp, font: roles['globe-label'].font }));
  const entry = await cache.prepare(fonts.serif, 8, 11, 1);
  assert.deepEqual(entry.ocean, [ramp[0]]);
  const draws = [];
  const ctx = { setTransform() {}, clearRect() {}, fillRect() {}, fillText(text) { draws.push(text); } };
  const renderer = new TextRenderer({ getContext: () => ctx }, new Node(), fonts);
  renderer.palettes = cache;
  renderer.resize(400, 400);
  const level = { ...LEVELS[0], cellWidth: 8, cellHeight: 11 };
  const water = { sample(lat, lon, lod, out) { out.country = 0; out.coast = false; out.border = false; } };
  renderer.draw({ latitude: 0, longitude: 0, distance: 3.2 }, level, water, { serif: true, animateOcean: true, time: 1900 });
  assert.ok(draws.length > 100);
  assert.ok(draws.every(glyph => glyph === '0'));
});
