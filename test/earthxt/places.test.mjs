import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { globePlaces, parsePlaceHash, projectPlaces, createPlaceRouter } from '../../earthxt/places.js';
import { PlaceLayer } from '../../earthxt/place-layer.js';
import { TextRenderer } from '../../earthxt/renderer.js';
import { Geography } from '../../earthxt/geography.js';
import { LEVELS } from '../../earthxt/lod.js';
import { cellsOf, createLabelEngine } from '../../js/labels.js';
import { flowPreparationCount } from '../../js/map-art.js';
import { validateCategoryColors } from '../../scripts/validate-data.mjs';
import { readFontRoles, readFontFamily, createMetrics } from '../../js/text.js';
import { readCategoryColors } from '../../js/category-colors.js';
import { fitHoverTagline } from '../../js/hover-card.js';
import { registryDocument, registryCSS } from './fonts-fixture.mjs';

let measurements = 0;
globalThis.OffscreenCanvas = class {
  getContext() { return { measureText(text) { measurements++; return { width: [...text].length * 6 }; } }; }
};
const win = {};
runInNewContext(await readFile(new URL('../../js/data.js', import.meta.url), 'utf8'), { window: win });
const places = globePlaces(win.ATLAS_DATA.places);
const doc = registryDocument();
const roles = readFontRoles(doc, ['map-label', 'hover-card', 'globe-label']);
const role = roles['map-label'];
const viewport = { width: 1000, height: 700, focal: 805 };
const grid = { cols: 100, rows: 70, cellWidth: 10, cellHeight: 10, x: 0, y: 0 };

test('place hashes are decoded and malformed paths are rejected', () => {
  assert.equal(parsePlaceHash('#/place/salar-de-uyuni'), 'salar-de-uyuni');
  assert.equal(parsePlaceHash('#/place/%73alar-de-uyuni'), 'salar-de-uyuni');
  for (const hash of ['', '#/', '#/place/', '#/place/a/b', '#/place/%', '#/place/%2F', '#/place/a?b', '#/place/a#b', '#/place/../', '#/place/%00']) assert.equal(parsePlaceHash(hash), null, hash);
});

test('all atlas coordinates project; perspective horizon hides the far side', () => {
  // Every place in the dataset, however many there are: the count is the
  // dataset's to state (scripts/validate-data.mjs holds index.html to it).
  assert.ok(places.length > 0);
  assert.equal(places.length, win.ATLAS_DATA.places.length);
  const home = places.find(place => place.id === 'salar-de-uyuni');
  assert.equal(home.latitude, -19.917);
  assert.equal(home.longitude, -67.846);
  const markers = projectPlaces(places, { ...home, distance: 2.05 }, viewport, grid);
  const at = markers.find(marker => marker.id === home.id);
  assert.equal(at.visible, true);
  assert.ok(Math.abs(at.x - viewport.width / 2) < 1e-7);
  assert.ok(Math.abs(at.y - viewport.height / 2) < 1e-7);
  assert.equal(markers.find(marker => marker.id === 'zhangjiajie').visible, false);
  const antipode = projectPlaces([home], { latitude: -home.latitude, longitude: home.longitude + 180, distance: 2.05 }, viewport, grid)[0];
  assert.equal(antipode.visible, false);
  const record = markers[0];
  assert.equal(projectPlaces(places, { ...home, longitude: home.longitude + 20, distance: 2.05 }, viewport, grid, markers), markers);
  assert.equal(markers[0], record, 'projection reuses marker records as well as the array');
});

test('setGrid reuses equal dimensions, refreshes land and clears occupancy without changing atlas results', () => {
  const engine = createLabelEngine();
  engine.setRoles({ 'map-label': role });
  engine.setPlaces([{ id: 'test', name: 'Test Island', col: 50, row: 35 }]);
  const land = new Uint8Array(grid.cols * grid.rows);
  engine.setGrid({ ...grid, land });
  const buffer = engine.occupancy();
  const first = engine.place({ tier: 1, cellW: 10, dotCells: 1 });
  const saved = structuredClone(first);
  assert.ok(buffer.some(Boolean));
  const nextLand = land.slice();
  engine.setGrid({ ...grid, land: nextLand });
  assert.equal(engine.occupancy(), buffer);
  assert.equal(engine.land(), nextLand);
  assert.ok(buffer.every(value => value === 0));
  const next = engine.place({ tier: 1, cellW: 10, dotCells: 1 });
  assert.deepEqual(next, saved);
  assert.notEqual(next.labels, first.labels, 'default atlas outputs are independent');
  assert.deepEqual(first, saved);
  engine.setGrid({ cols: grid.rows, rows: grid.cols, land });
  assert.notEqual(engine.occupancy(), buffer, 'changed shape resizes even at the same cell count');
});

function assertClear(out, blocked, grid) {
  const occupied = new Set();
  for (const rec of out.labels) {
    assert.deepEqual(rec.cells, cellsOf(rec));
    for (const span of rec.cells) {
      assert.ok(span.row >= 0 && span.row < grid.rows && span.c0 >= 0 && span.c1 < grid.cols);
      for (let col = span.c0; col <= span.c1; col++) {
        const cell = span.row * grid.cols + col;
        assert.equal(blocked[cell], 0, 'cell is water on the disc');
        assert.ok(!out.markerCells.has(cell), 'no label cell under a marker');
        assert.ok(!occupied.has(cell), 'labels do not overlap');
        occupied.add(cell);
      }
    }
  }
}

test('routed labels stay on a synthetic disc, clear land and markers, and reserve full line height', () => {
  const blocked = new Uint8Array(grid.cols * grid.rows);
  for (let row = 0; row < grid.rows; row++) for (let col = 0; col < grid.cols; col++) {
    blocked[row * grid.cols + col] = Math.hypot(col - 50, row - 35) > 32 || (col >= 47 && col <= 53 && row >= 31 && row <= 38) ? 1 : 0;
  }
  const items = [{ id: 'island', name: 'AN ISLAND WITH A LONG NAME' }, { id: 'water', name: 'Blue Cove' }];
  const markers = [{ id: 'island', col: 50, row: 35, visible: true }, { id: 'water', col: 58, row: 40, visible: true }];
  const camera = { latitude: 0, longitude: 0, distance: 2.05 };
  const router = createPlaceRouter(items, role), prepared = measurements;
  const preparations = router.preparationCount(), flowCalls = flowPreparationCount();
  const out = router.update(camera, LEVELS[1], viewport, grid, blocked, markers, true);
  const saved = structuredClone(out.labels), record = out.labels[0], line = record.lines[0], cell = record.cells[0];
  assert.equal(out.labels.length, 2);
  assertClear(out, blocked, grid);
  assert.ok(out.labels.every(label => label.rowSpan === 2));
  for (const label of out.labels) for (let i = 1; i < label.lines.length; i++) assert.ok(label.lines[i].row - label.lines[i - 1].row >= 2);
  const held = router.update({ ...camera, longitude: 0.001 }, LEVELS[1], viewport, grid, blocked, markers, true);
  assert.equal(router.passes(), 2, 'even subcell camera travel gets a placement pass');
  assert.deepEqual(held.labels, saved);
  assert.equal(held, out, 'frame result and its arrays are reused');
  assert.equal(held.labels[0], record);
  assert.equal(record.lines[0], line);
  assert.equal(record.cells[0], cell);
  assert.ok(Number.isFinite(held.placeLabelMs) && held.placeLabelMs >= 0);
  const span = out.labels[0].cells[0];
  blocked[span.row * grid.cols + span.c0] = 1;
  const clipped = router.update(camera, LEVELS[1], viewport, grid, blocked, markers, true);
  assert.equal(clipped.labels.length, 2, 'new land triggers a replacement in the same frame');
  assertClear(clipped, blocked, grid);
  router.update({ ...camera, longitude: 2 }, LEVELS[1], viewport, grid, blocked, markers, true);
  assert.equal(router.passes(), 4);
  blocked.fill(1);
  assert.equal(router.update(camera, LEVELS[1], viewport, grid, blocked, markers, true).labels.length, 0, 'no labels when there is no free water');
  assert.equal(measurements, prepared, 'frames never measure glyphs');
  assert.equal(router.preparationCount(), preparations, 'frames never prepare label handles');
  assert.equal(flowPreparationCount(), flowCalls, 'frames never enter the shared prepare cache');
  assert.equal(router.update(camera, LEVELS[0], viewport, grid, blocked, markers, true).labels.length, 0);
  assert.equal(router.update(camera, LEVELS[2], viewport, grid, blocked, markers, false).labels.length, 0);
});

test('a mask shifting one column per frame under fixed markers never drops a name or changes its side', () => {
  const movingGrid = { cols: 200, rows: 100, cellWidth: 7, cellHeight: 10, x: 0, y: 0 };
  const items = Array.from({ length: 6 }, (_, i) => ({ id: `island-${i}`, name: `Island ${i}` }));
  const markers = items.map((place, i) => ({ id: place.id, col: 40 + (i % 2) * 80,
    row: 15 + Math.floor(i / 2) * 30, visible: true }));
  const blocked = new Uint8Array(movingGrid.cols * movingGrid.rows);
  for (const marker of markers) for (let row = marker.row - 4; row <= marker.row + 8; row++) {
    for (let col = marker.col - 7; col <= marker.col + 1; col++) blocked[row * movingGrid.cols + col] = 1;
  }
  const router = createPlaceRouter(items, role), prepared = measurements;
  let previous;
  for (let frame = 0; frame < 12; frame++) {
    const out = router.update({ latitude: 0, longitude: frame * 0.001, distance: 2.05 },
      LEVELS[1], viewport, movingGrid, blocked, markers, true);
    assert.equal(out.labels.length, items.length, `all six labels survive frame ${frame}`);
    assertClear(out, blocked, movingGrid);
    for (const label of out.labels) {
      const before = previous?.find(rec => rec.id === label.id);
      assert.equal(label.anchor.dc, 1, 'water remains available east of the marker');
      assert.equal(label.anchor.dr, 0);
      if (before) {
        assert.equal(label.dir, before.dir);
        assert.equal(label.col, before.col + 1, 'the replacement follows the moving coast on the same side');
      }
    }
    previous = structuredClone(out.labels);
    // Move the entire mask one column right, including into the old labels.
    for (let row = 0; row < movingGrid.rows; row++) {
      const base = row * movingGrid.cols;
      blocked.copyWithin(base + 1, base, base + movingGrid.cols - 1);
      blocked[base] = 0;
    }
  }
  assert.equal(router.passes(), 12);
  assert.equal(measurements, prepared, 'replacement searches reuse prepared handles');
});

test('valid previous lines and offsets follow their marker even when a preferred default side opens', () => {
  const items = [{ id: 'cove', name: 'Blue Cove' }];
  const markers = [{ id: 'cove', col: 50, row: 35, visible: true }];
  const blocked = new Uint8Array(grid.cols * grid.rows);
  for (let row = 20; row < 50; row++) blocked.fill(1, row * grid.cols + 52, row * grid.cols + 60);
  const router = createPlaceRouter(items, role), camera = { latitude: 0, longitude: 0, distance: 2.05 };
  const first = structuredClone(router.update(camera, LEVELS[1], viewport, grid, blocked, markers, true).labels[0]);
  assert.equal(first.anchor.dc, -1);
  blocked.fill(0);
  markers[0].col++; markers[0].row++;
  const out = router.update(camera, LEVELS[1], viewport, grid, blocked, markers, true);
  assertClear(out, blocked, grid);
  assert.deepEqual(out.labels[0].anchor, first.anchor, 'newly free eastern water does not steal the western label');
  assert.equal(out.labels[0].col, first.col + 1);
  assert.equal(out.labels[0].row, first.row + 1);
  assert.deepEqual(out.labels[0].lines.map(line => line.text), first.lines.map(line => line.text));
  markers[0].visible = false;
  const hidden = router.update(camera, LEVELS[1], viewport, grid, blocked, markers, true);
  assert.equal(hidden.labels.length, 0, 'a marker leaving the disc loses its label immediately');
  assert.equal(hidden.placeLabelMs, 0, 'no placement pass when no marker is visible');
});

test('real South American coastlines have at least four visible and routed places with stubbed advances', async () => {
  const bytes = await readFile(new URL('../../earthxt/data/world.bin', import.meta.url));
  const metadata = JSON.parse(await readFile(new URL('../../earthxt/data/world.json', import.meta.url), 'utf8'));
  const geography = new Geography(metadata, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const context = { setTransform() {}, clearRect() {}, fillText() {} };
  const renderer = new TextRenderer({ getContext: () => context }, { append() {} }, { label: roles['globe-label'], mono: readFontFamily(doc, '--font-mono') });
  renderer.resize(1440, 1000);
  const camera = { latitude: -19.917, longitude: -67.846, distance: LEVELS[1].targetDistance };
  renderer.draw(camera, LEVELS[1], geography);
  const markers = projectPlaces(places, camera, renderer.viewport, renderer.grid);
  const router = createPlaceRouter(places, role);
  const out = router.update(camera, LEVELS[1], renderer.viewport, renderer.grid, renderer.blockedCells, markers, true);
  assert.ok(markers.filter(marker => marker.visible).length >= 4);
  assert.ok(out.labels.length >= 4, `${out.labels.length} routed names; Node advances are synthetic, not browser measurements`);
  assertClear(out, renderer.blockedCells, renderer.grid);
  const prepared = measurements;
  for (let frame = 1; frame <= 120; frame++) {
    camera.longitude += 1.6 / 60;
    renderer.draw(camera, LEVELS[1], geography);
    const movingMarkers = projectPlaces(places, camera, renderer.viewport, renderer.grid);
    const moving = router.update(camera, LEVELS[1], renderer.viewport, renderer.grid, renderer.blockedCells, movingMarkers, true);
    assert.equal(movingMarkers.filter(marker => marker.visible).length, 6);
    assert.equal(moving.labels.length, 6, `six labels remain at rotation frame ${frame}; advances are synthetic`);
    assertClear(moving, renderer.blockedCells, renderer.grid);
  }
  assert.equal(router.passes(), 121);
  assert.equal(measurements, prepared);
});

test('shared hover fitting preserves complete taglines and cached metrics across repeated layout', () => {
  const metrics = createMetrics(roles);
  for (const place of places) {
    const options = { maxWidth: 222, minWidth: 160,
      linesOfText: (text, width) => metrics.linesOfText('hover-card', text, width),
      tightWidthOfText: (text, width) => metrics.tightWidthOfText('hover-card', text, width) };
    const fit = fitHoverTagline(place.tagline, options);
    const prepared = measurements;
    assert.deepEqual(fitHoverTagline(place.tagline, options), fit);
    assert.equal(measurements, prepared);
    assert.equal(fit.lines.join('').replace(/\s/g, ''), place.tagline.replace(/\s/g, ''), 'wrapping preserves every non-whitespace character, including breaks at hyphens');
    assert.ok(fit.width <= 222);
    assert.ok(fit.lines.every(line => line === line.trimEnd()));
  }
});

test('both marker adapters resolve the atlas category palette from shared CSS', async () => {
  const css = await readFile(new URL('../../css/tokens.css', import.meta.url), 'utf8');
  const colors = readCategoryColors(registryDocument(registryCSS + css), win.ATLAS_DATA.categories);
  for (const category of win.ATLAS_DATA.categories) assert.equal(colors.get(category.id), category.accent);
  for (const file of ['js/map.js', 'earthxt/app.js']) assert.match(await readFile(new URL('../../' + file, import.meta.url), 'utf8'), /readCategoryColors/);
  assert.deepEqual(validateCategoryColors(win.ATLAS_DATA.categories, css), []);
  const category = { ...win.ATLAS_DATA.categories[0], accent: '#000000' };
  assert.match(validateCategoryColors([category], css).join('\n'), /differs from CSS token/);
  delete category.accent;
  assert.deepEqual(validateCategoryColors([category], css), [], 'documentation field is optional');
  assert.match(validateCategoryColors([category], '').join('\n'), /missing CSS token/);
  const changedCSS = css.replace('--category-geology: #e8b45a', '--category-geology: #123456');
  assert.equal(readCategoryColors(registryDocument(changedCSS), [category]).get(category.id), '#123456');
  for (const file of ['js/app.js', 'js/dialog.js', 'js/place.js', 'scripts/build-place-pages.mjs']) {
    const source = await readFile(new URL('../../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\.accent\b|data-accent/);
    assert.match(source, /--category-|data-category/);
  }
});


// A DOM/canvas command recorder verifies adapter state and preparation, not
// browser layout, focus order, hit testing, fonts, or navigation itself.
test('place adapter mirrors visibility, paints tracked names without preparation, and keeps standalone activation local', () => {
  class Node {
    constructor(tag) { this.tag = tag; this.dataset = {}; this.attributes = new Map(); this.events = new Map(); this.children = []; this.style = { setProperty() {} }; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    addEventListener(name, fn) { this.events.set(name, fn); }
    append(node) { this.children.push(node); }
    contains() { return false; }
    matches() { return false; }
    get offsetWidth() { return parseFloat(this.style.width) || 200; }
    get offsetHeight() { return 200; }
  }
  const document = globalThis.document, window = globalThis.window;
  const destinations = [];
  globalThis.document = { createElement: tag => new Node(tag), activeElement: null };
  globalThis.window = { location: { assign: url => destinations.push(url) } };
  try {
    const here = places.find(place => place.id === 'fez-medina');
    const items = [here, places.find(place => place.id === 'zhangjiajie')];
    const allRoles = readFontRoles(doc, ['map-label', 'hover-card', 'hover-name', 'native-name', 'hover-loc', 'hover-cta']);
    for (const standalone of [false, true]) {
      const adapter = new PlaceLayer(new Node('stage'), new Node('layer'), items, allRoles, new Map(items.map(place => [place.category, '#123456'])), { standalone });
      adapter.resize(viewport.width, viewport.height);
      const marks = [], dots = [];
      const ctx = { letterSpacing: '0px', fillText(text, x, y) { marks.push({ text, x, y, font: this.font, spacing: this.letterSpacing }); }, beginPath() {}, stroke() {}, moveTo() {}, lineTo() {}, arc(...args) { dots.push(args); }, fill() {} };
      const camera = { ...here, distance: 2.05 };
      const blocked = new Uint8Array(grid.cols * grid.rows);
      const prepared = measurements;
      const preparations = flowPreparationCount(), labelPreparations = adapter.router.preparationCount();
      const markerArray = adapter.markers;
      adapter.draw(ctx, camera, LEVELS[1], viewport, grid, blocked, true, true);
      const labelArray = adapter.labels, markerRecord = adapter.markers[0], markerCells = adapter.markerCells;
      const visible = adapter.markers.filter(marker => marker.visible);
      assert.equal(dots.length, visible.length); // one ring per marker (the glyph is text)
      for (const marker of adapter.markers) assert.equal(adapter.nodes.get(marker.id).hidden, !marker.visible);
      assert.equal(adapter.nodes.get(here.id).attributes.get('aria-label'), `${here.name}, ${here.country}`);
      assert.ok(marks.length);
      // Names are tracked map-label text; each ring also carries its category glyph.
      const names = marks.filter(mark => mark.font !== adapter.ringFont);
      assert.equal(marks.length - names.length, visible.length);
      assert.ok(names.every(mark => mark.font === role.font && mark.spacing === `${role.letterSpacing}px` && mark.text === mark.text.toUpperCase()));
      adapter.show(here.id);
      assert.equal(adapter.parts.native.dir, 'rtl');
      assert.equal(adapter.card.hidden, false);
      adapter.nodes.get(here.id).events.get('click')();
      if (standalone) {
        assert.equal(adapter.parts.cta.tag, 'p');
        assert.ok(here.story.startsWith(adapter.parts.cta.textContent));
      } else assert.equal(destinations.at(-1), `../#/place/${here.id}`);
      const count = destinations.length;
      const lines = adapter.labels.flatMap(label => label.lines.map(line => line.text));
      delete ctx.letterSpacing;
      marks.length = 0;
      adapter.draw(ctx, camera, LEVELS[1], viewport, grid, blocked, true, true);
      assert.equal(adapter.markers, markerArray);
      assert.equal(adapter.markers[0], markerRecord);
      assert.equal(adapter.labels, labelArray);
      assert.equal(adapter.markerCells, markerCells);
      assert.equal(marks.filter(mark => mark.font !== adapter.ringFont).map(mark => mark.text).join(''), lines.join(''), 'fallback submits cached graphemes for every routed line');
      adapter.draw(ctx, camera, LEVELS[1], viewport, grid, blocked, true, false);
      assert.equal(adapter.card.hidden, true);
      assert.ok([...adapter.nodes.values()].every(node => node.hidden));
      assert.equal(measurements, prepared, 'show/draw/activation do not prepare or measure text');
      assert.equal(flowPreparationCount(), preparations, 'draw/show never enter the shared prepare cache, including warm hits');
      assert.equal(adapter.router.preparationCount(), labelPreparations);
      assert.equal(destinations.length, count);
    }
    assert.equal(destinations.length, 1, 'standalone click did not navigate');
  } finally {
    if (document === undefined) delete globalThis.document; else globalThis.document = document;
    if (window === undefined) delete globalThis.window; else globalThis.window = window;
  }
});

// On a stage with no room for the card clear of its ring, the layer asks the
// app to lift the globe (onCrowded). The lift must come from where the rings
// are, and must not cost a resting pointer its card.
test('a crowded card lifts from fresh ring positions and survives the ring sliding from under the pointer', async t => {
  class Node {
    constructor(tag) { this.tag = tag; this.dataset = {}; this.attributes = new Map(); this.events = new Map(); this.style = { setProperty() {} }; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    addEventListener(name, fn) { this.events.set(name, fn); }
    append() {}
    contains() { return false; }
    matches() { return false; }
    get offsetWidth() { return parseFloat(this.style.width) || 200; }
    get offsetHeight() { return 200; }
  }
  const document = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag), activeElement: null };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const here = places.find(place => place.id === 'fez-medina');
    const allRoles = readFontRoles(doc, ['map-label', 'hover-card', 'hover-name', 'native-name', 'hover-loc', 'hover-cta']);
    const lifts = [], stage = new Node('stage');
    const layer = new PlaceLayer(stage, new Node('layer'), [here], allRoles, new Map([[here.category, '#123456']]), { onCrowded: lift => lifts.push(lift) });
    const ctx = { letterSpacing: '0px', fillText() {}, beginPath() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {} };
    const camera = { ...here, distance: 2.05 };
    const draw = (width, height) => layer.draw(ctx, camera, LEVELS[1], { width, height, focal: 300 },
      { cols: width / 10, rows: height / 10, cellWidth: 10, cellHeight: 10, x: 0, y: 0 }, new Uint8Array(width * height / 100), true, true);
    // The ring sits at the centre of a 300 x 280 stage; the 200px-tall card
    // fits under it once the ring has risen to 280 - 8 - 200 - 14 = 58.
    layer.resize(300, 280);
    draw(300, 280);
    const ring = layer.nodes.get(here.id);
    ring.events.get('focus')();
    assert.equal(lifts.length, 1);
    assert.ok(Math.abs(lifts[0] - (140 - 58 + 1)) < 1e-6);
    assert.equal(layer.card.hidden, false);
    // Keyboard focus that moves on takes the card with it, lifted or not.
    ring.events.get('blur')();
    t.mock.timers.tick(200);
    assert.equal(layer.card.hidden, true);
    // A pointer resting on the ring: the lift moves the ring away and the
    // browser reports a leave, but the pointer has not moved.
    ring.events.get('pointerenter')({ pointerType: 'mouse', clientX: 150, clientY: 140 });
    assert.equal(lifts.length, 2);
    stage.events.get('pointermove')({ clientX: 150, clientY: 140 });
    ring.events.get('pointerleave')();
    t.mock.timers.tick(200);
    assert.equal(layer.card.hidden, false, 'the card stays while the pointer rests where it was');
    // Its next real move decides: over neither ring nor card, the card goes.
    stage.events.get('pointermove')({ clientX: 151, clientY: 140 });
    t.mock.timers.tick(200);
    assert.equal(layer.card.hidden, true);
    // A resize with the card open: the rings are still where the old stage
    // drew them, so nothing is asked until the next frame has placed them.
    ring.events.get('focus')();
    assert.equal(lifts.length, 3);
    layer.resize(300, 260);
    assert.equal(lifts.length, 3, 'no lift from the old stage\'s ring positions');
    draw(300, 260);
    await Promise.resolve();
    assert.equal(lifts.length, 4, 'one lift after the frame');
    assert.ok(Math.abs(lifts[3] - (130 - 38 + 1)) < 1e-6, `the lift comes from the ring's place on the new stage, not ${lifts[3]}`);
    draw(300, 260);
    await Promise.resolve();
    assert.equal(lifts.length, 4, 'and not again on later frames');
    // A finger's enter is the start of a tap: no card and no lift, or the
    // ring would slide from under the finger and the card take the click.
    layer.hide();
    ring.events.get('pointerenter')({ pointerType: 'touch', clientX: 150, clientY: 130 });
    assert.equal(layer.card.hidden, true, 'a touch on a ring shows no card before its click');
    assert.equal(lifts.length, 4, 'and lifts nothing');
    // The focus a browser gives a tapped ring (after the release, before the
    // click) is part of the tap and waits for the click as well.
    ring.events.get('pointerup')({ pointerType: 'touch' });
    ring.events.get('focus')();
    assert.equal(layer.card.hidden, true, 'the focus of a tap shows no card');
    assert.equal(lifts.length, 4, 'and lifts nothing');
    // A hovering pen gets the card where it fits, on a globe that stays put.
    ring.events.get('pointerenter')({ pointerType: 'pen', clientX: 150, clientY: 130 });
    assert.equal(layer.card.hidden, false);
    assert.equal(lifts.length, 4, 'a pen lifts nothing either');
    // A card left open (touch sends it no leave) goes at the next press on
    // the stage, unless the press is on the card or on its own ring.
    stage.events.get('pointerdown')({ target: ring });
    assert.equal(layer.card.hidden, false, 'a press on the active ring keeps its card');
    layer.card.contains = node => node === layer.parts.cta;
    stage.events.get('pointerdown')({ target: layer.parts.cta });
    assert.equal(layer.card.hidden, false, 'a press inside the card keeps it');
    stage.events.get('pointerdown')({ target: stage });
    assert.equal(layer.card.hidden, true, 'a press elsewhere on the stage hides it');
  } finally {
    t.mock.timers.reset();
    if (document === undefined) delete globalThis.document; else globalThis.document = document;
  }
});
