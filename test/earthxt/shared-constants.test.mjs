/* Constants that are written down more than once, held to each other.

   The flat map and the globe are meant to draw the same Earth, and the dataset
   validator is meant to accept exactly the coordinates the views can parse.
   Each of those rests on a constant that is pasted into two or more files
   (scripts/build-map.mjs cannot import earthxt/renderer.js's private ones, and
   js/app.js is a classic script). Until they are shared, this test is what
   notices one copy changing without the others. It reads source text where a
   value is not exported, and says which file to look at when it fails. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { CONTINENT_COLORS, CONTINENT_GLYPHS, MOUNTAIN_GLYPH, RIVER_GLYPHS } from '../../earthxt/renderer.js';
import { COORD_RE } from '../../scripts/validate-data.mjs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const buildMap = read('scripts/build-map.mjs');
const renderer = read('earthxt/renderer.js');
const sandbox = { window: {} };
runInNewContext(read('js/landmap.js'), sandbox);
const LANDMAPS = sandbox.window.LANDMAPS;

// `const A = 1, B = 2;` → the number after `name =`, or undefined.
const numberIn = (source, name) => {
  const match = new RegExp(`\\b${name}\\s*=\\s*(-?[\\d.]+)`).exec(source);
  return match ? Number(match[1]) : undefined;
};
const arrayIn = (source, name) => {
  const match = new RegExp(`\\b${name}\\s*=\\s*(\\[[^\\]]*\\])`).exec(source);
  return match ? runInNewContext(match[1]) : undefined;
};

test('the flat map builder and the globe renderer agree on relief', () => {
  for (const name of ['UPLAND', 'HIGHLAND', 'MOUNTAIN']) {
    const flat = numberIn(buildMap, name), globe = numberIn(renderer, name);
    assert.ok(Number.isFinite(flat), `scripts/build-map.mjs no longer defines ${name}`);
    assert.equal(flat, globe, `${name}: scripts/build-map.mjs has ${flat}, earthxt/renderer.js has ${globe}`);
  }
  // The renderer's bands start with the unlightened lowland; the builder lists
  // only the two raised bands.
  assert.deepEqual([...arrayIn(buildMap, 'BAND_LIGHTEN')], [...arrayIn(renderer, 'BAND_LIGHTEN')].slice(1));
  assert.deepEqual([...arrayIn(buildMap, 'RIVER_GLYPHS')], [...RIVER_GLYPHS]);
  assert.ok(buildMap.includes(`relief.mountain ? "${MOUNTAIN_GLYPH}"`), 'scripts/build-map.mjs no longer writes the globe\'s mountain glyph');
});

test('the baked flat map carries the globe\'s continent colours and glyphs', () => {
  assert.deepEqual([...LANDMAPS.continentGlyphs], [...CONTINENT_GLYPHS]);
  const hex = rgb => '#' + /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(rgb).slice(1)
    .map(n => Number(n).toString(16).padStart(2, '0')).join('');
  assert.deepEqual(Array.from(LANDMAPS.palette).slice(0, CONTINENT_COLORS.length).map(hex), [...CONTINENT_COLORS]);
  // River blue: the same colour, opaque on the flat map.
  const river = /RIVER\s*=\s*'rgba\((\d+),\s*(\d+),\s*(\d+)/.exec(renderer);
  assert.ok(river, 'earthxt/renderer.js no longer defines RIVER');
  assert.equal(LANDMAPS.palette.at(-1), `rgb(${river[1]},${river[2]},${river[3]})`);
});

test('every view parses coordinates with the pattern the validator checks them against', () => {
  // A file that stops carrying its own copy (because it imports one) is fine;
  // a file that carries a different one is the bug.
  const literal = /\/(\(-\?\\d[^\n]*?\[EWew\]\))\//;
  let copies = 0;
  for (const path of ['js/app.js', 'js/map.js', 'earthxt/places.js']) {
    const match = literal.exec(read(path));
    if (!match) continue;
    copies++;
    assert.equal(match[1], COORD_RE.source, `${path} parses coordinates with a different pattern from scripts/validate-data.mjs`);
  }
  assert.ok(copies > 0 || /coordinates/.test(read('earthxt/places.js')), 'no view parses coordinates any more?');
});
