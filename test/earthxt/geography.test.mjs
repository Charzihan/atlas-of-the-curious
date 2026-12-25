import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { Geography, syntheticGeography, loadGeography } from '../../earthxt/geography.js';
import { packGeography, PACK_NAME } from '../../scripts/earthxt/pack-data.mjs';
import { LEVELS } from '../../earthxt/lod.js';
const raw = await readFile(new URL('../../earthxt/data/world.bin', import.meta.url));
const metadataText = await readFile(new URL('../../earthxt/data/world.json', import.meta.url), 'utf8');
const metadata = JSON.parse(metadataText);
const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const geography = new Geography(metadata, buffer, Buffer.byteLength(metadataText));
const sample = (lat, lon, level = LEVELS[2]) => { const out = {}; geography.sample(lat, lon, level, out); return out; };

test('local payload is complete, contains valid IDs, and meets the geographic budget', () => {
  assert.equal(geography.countries.length, 242);
  assert.ok(gzipSync(raw).byteLength + gzipSync(metadataText).byteLength < 10 * 1024 * 1024);
  assert.equal(geography.loadedBytes, raw.byteLength + Buffer.byteLength(metadataText));
  for (const { grid } of geography.levels.values()) for (const id of grid) assert.ok(id <= geography.countries.length);
  // Each level holds ownership, relief and river rasters of the same size.
  assert.equal(metadata.version, 3);
  assert.equal(metadata.levels.reduce((sum, level) => sum + 3 * level.bytes, 0), raw.byteLength);
  for (const level of metadata.levels) {
    assert.equal(level.reliefOffset, level.offset + level.bytes);
    assert.equal(level.riverOffset, level.offset + 2 * level.bytes);
  }
  assert.throws(() => new Geography(metadata, buffer.slice(0, 100)), /incomplete/);
});
const pack = await readFile(new URL(`../../earthxt/data/${PACK_NAME}`, import.meta.url));
test('the pack browsers download inflates byte for byte to world.bin', async () => {
  assert.deepEqual([pack[0], pack[1]], [0x1f, 0x8b], 'gzip magic, which the loader sniffs');
  assert.ok(gunzipSync(pack).equals(raw), 'stale pack: run node scripts/earthxt/pack-data.mjs');
  // The browser's decoder agrees with zlib's.
  const inflated = await new Response(new Blob([pack]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  assert.ok(Buffer.from(inflated).equals(raw));
  assert.ok(pack.byteLength < raw.byteLength / 5, `${pack.byteLength}`);
  assert.ok(gunzipSync(packGeography(raw)).equals(raw));
});

/** Run loadGeography() against the checked-in files, or `files` in their
 * place (null: 404), with or without a DecompressionStream; returns the
 * geography and the file names requested, in order. */
async function load({ files = {}, decompression = true } = {}) {
  const requests = [], original = { fetch: globalThis.fetch, stream: globalThis.DecompressionStream };
  globalThis.fetch = async url => {
    const name = String(url).split('/').pop();
    requests.push(name);
    if (files[name] === null) return new Response('', { status: 404 });
    return new Response(files[name] ?? await readFile(new URL(String(url))));
  };
  if (!decompression) delete globalThis.DecompressionStream;
  try { return { geography: await loadGeography(), requests }; }
  finally { globalThis.fetch = original.fetch; globalThis.DecompressionStream = original.stream; }
}
const sameWorld = loaded => {
  assert.equal(loaded.loadedBytes, geography.loadedBytes);
  for (const [id, { grid, relief, rivers }] of geography.levels) {
    assert.deepEqual(loaded.levels.get(id).grid, grid);
    assert.deepEqual(loaded.levels.get(id).relief, relief);
    assert.deepEqual(loaded.levels.get(id).rivers, rivers);
  }
};
test('loadGeography fetches and inflates the pack, never the raw file', async () => {
  const { geography: loaded, requests } = await load();
  assert.deepEqual(requests.sort(), ['world.bin.pack', 'world.json']);
  sameWorld(loaded);
  // A host that serves the pack with Content-Encoding hands over inflated bytes.
  const served = await load({ files: { 'world.bin.pack': raw } });
  assert.deepEqual(served.requests.sort(), ['world.bin.pack', 'world.json']);
  sameWorld(served.geography);
});
test('loadGeography falls back to the raw world.bin', async () => {
  // No DecompressionStream (Safari before 16.4, Firefox before 113): the pack is not even requested.
  const old = await load({ decompression: false });
  assert.deepEqual(old.requests.sort(), ['world.bin', 'world.json']);
  sameWorld(old.geography);
  const stale = packGeography(raw.subarray(0, 1000));
  for (const [reason, broken] of [['missing', null], ['truncated', pack.subarray(0, pack.byteLength - 4000)],
    ['corrupt', Buffer.concat([pack.subarray(0, 5000), Buffer.alloc(64, 0xff), pack.subarray(5064)])],
    ['not a pack', Buffer.from('<!doctype html>')], ['from another build', stale]]) {
    const { geography: loaded, requests } = await load({ files: { 'world.bin.pack': broken } });
    assert.deepEqual(requests, ['world.json', 'world.bin.pack', 'world.bin'], reason);
    sameWorld(loaded);
  }
  // A raw file that does not match the metadata either (a mixed deploy) is
  // fetched once, not again in the hope of a different answer.
  const short = raw.subarray(0, 1000);
  for (const [reason, files] of [['no pack', { 'world.bin.pack': null, 'world.bin': short }], ['stale pack', { 'world.bin.pack': stale, 'world.bin': short }]]) {
    const requests = [], fetch = globalThis.fetch;
    globalThis.fetch = async url => {
      const name = String(url).split('/').pop();
      requests.push(name);
      return files[name] === null ? new Response('', { status: 404 }) : new Response(files[name] ?? await readFile(new URL(String(url))));
    };
    try { await assert.rejects(loadGeography(), /incomplete or incompatible/, reason); }
    finally { globalThis.fetch = fetch; }
    assert.deepEqual(requests, ['world.json', 'world.bin.pack', 'world.bin'], reason);
  }
  // With neither file the load fails, and the globe turns to its synthetic Earth.
  await assert.rejects(load({ files: { 'world.bin.pack': null, 'world.bin': null } }), /Could not load the local geography/);
  await assert.rejects(load({ files: { 'world.json': null } }), /Could not load the local geography/);
});
test('real-world continental locations and oceans classify correctly at every LOD', () => {
  for (const level of LEVELS) {
    for (const [lat, lon, code] of [[56, -106, 'CAN'], [39, -100, 'USA'], [-10, -52, 'BRA'], [46, 2, 'FRA'], [26, 30, 'EGY'], [-25, 134, 'AUS'], [-80, 0, 'ATA']]) {
      const hit = sample(lat, lon, level);
      assert.equal(geography.countries[hit.country - 1]?.code, code, `${code} at ${level.id}`);
    }
    for (const [lat, lon] of [[0, -140], [0, -25], [-35, 75]]) assert.equal(sample(lat, lon, level).country, 0);
  }
});
test('relief reads real heights, mountains, ice sheets and sea depths', () => {
  const countries = LEVELS[2];
  const at = (lat, lon) => sample(lat, lon, countries);
  // Himalaya and Tibet: high and rugged.
  assert.ok(at(27.99, 86.93).height >= 4000 && at(27.99, 86.93).rugged, 'Everest');
  assert.ok(at(32, 88).height >= 4000, 'Tibetan Plateau');
  // Andes and Alps carry the mountain flag; the Amazon basin and the Netherlands are low.
  assert.ok(at(-32.65, -70.0).rugged, 'Aconcagua');
  assert.ok(at(46.5, 8.0).rugged && at(46.5, 8.0).height >= 1000, 'Bernese Alps');
  assert.ok(at(-3, -60).height <= 200 && !at(-3, -60).rugged, 'Amazon');
  assert.ok(at(52.5, 5.5).height <= 100, 'Netherlands');
  // The ice sheets read as their surface, not the bedrock beneath.
  assert.ok(at(72.58, -38.46).height >= 2500, 'Greenland Summit');
  assert.ok(at(-75.1, 123.35).height >= 2500, 'Dome C');
  assert.ok(at(-89.9, 0).height >= 2000, 'South Pole, beyond the Mercator tiles');
  // Sea depth: shallow shelf, abyssal plain, trench; land carries no depth.
  assert.ok(at(55, 3).depth < 200, 'North Sea shelf');
  assert.ok(at(30, -50).depth >= 3000, 'North Atlantic');
  assert.ok(at(11.35, 142.2).depth >= 6000, 'Mariana Trench');
  assert.equal(at(46, 2).depth, 0);
  for (const level of LEVELS) assert.ok(sample(27.99, 86.93, level).height >= 3000, `Himalaya at ${level.id}`);
});
test('rivers follow their courses, by rank, on land only', () => {
  const countries = LEVELS[2];
  const near = (lat, lon, radius = 0.5) => {
    let best = 0;
    for (let dLat = -radius; dLat <= radius; dLat += 0.25) for (let dLon = -radius; dLon <= radius; dLon += 0.25) {
      const river = sample(lat + dLat, lon + dLon, countries).river;
      if (river && (!best || river < best)) best = river;
    }
    return best;
  };
  // China's two great rivers: the Yangtze at Wuhan and Nanjing, the Yellow River at Lanzhou and Zhengzhou.
  assert.equal(near(30.6, 114.3), 1, 'Yangtze at Wuhan');
  assert.equal(near(32.05, 118.8), 1, 'Yangtze at Nanjing');
  assert.equal(near(36.06, 103.8), 3, 'Yellow River at Lanzhou');
  assert.ok(near(34.9, 113.6) && near(34.9, 113.6) <= 3, 'Yellow River at Zhengzhou');
  assert.ok(near(-3.1, -60.0) === 1, 'Amazon at Manaus');
  assert.ok(near(30.0, 31.2) && near(30.0, 31.2) <= 2, 'Nile at Cairo');
  // No river is recorded at sea, and directions are one of four line glyphs.
  for (const level of LEVELS) {
    const { grid, rivers } = geography.levels.get(level.id);
    let count = 0;
    for (let cell = 0; cell < grid.length; cell++) if (rivers[cell]) { count++; assert.ok(grid[cell] > 0); assert.ok((rivers[cell] & 15) >= 1); }
    assert.ok(count > 0, level.id);
  }
});
test('borders are one cell wide: only the west or north side of a line marks it', () => {
  const level = LEVELS[2], { width, height, grid } = geography.levels.get(level.id);
  let checked = 0;
  for (let row = 1; row < height - 1; row++) for (let col = 1; col < width - 1; col++) {
    const id = grid[row * width + col];
    if (!id) continue;
    const at = (r, c) => grid[r * width + c];
    const foreign = other => other > 0 && other !== id;
    const out = sample(90 - (row + 0.5) * 180 / height, -180 + (col + 0.5) * 360 / width, level);
    const eastOrSouth = foreign(at(row, col + 1)) || foreign(at(row + 1, col)) || foreign(at(row + 1, col + 1));
    assert.equal(out.border, eastOrSouth);
    if (!eastOrSouth && (foreign(at(row, col - 1)) || foreign(at(row - 1, col)))) checked++;
  }
  // Plenty of cells sit just east or south of a border and stay unmarked.
  assert.ok(checked > 1000, `${checked}`);
});
test('version 1 files without relief still load as flat land and sea', () => {
  const ownership = new Uint8Array(metadata.levels.reduce((sum, level) => sum + level.bytes, 0));
  let offset = 0;
  const levels = metadata.levels.map(level => {
    ownership.set(new Uint8Array(buffer, level.offset, level.bytes), offset);
    const moved = { id: level.id, width: level.width, height: level.height, offset, bytes: level.bytes };
    offset += level.bytes;
    return moved;
  });
  const legacy = new Geography({ version: 1, bytes: ownership.byteLength, levels, countries: metadata.countries }, ownership.buffer);
  const out = {};
  legacy.sample(27.99, 86.93, LEVELS[2], out);
  assert.ok(out.country > 0);
  assert.deepEqual([out.height, out.depth, out.rugged], [0, 0, false]);
  legacy.sample(11.35, 142.2, LEVELS[2], out);
  assert.deepEqual([out.country, out.depth, out.river], [0, 0, 0]);
});
test('longitude wraps seamlessly and pole lookups stay in bounds', () => {
  for (const lat of [-90, -70, 0, 50, 90]) {
    assert.deepEqual(sample(lat, -180), sample(lat, 180));
    assert.deepEqual(sample(lat, 45), sample(lat, 405));
    assert.ok(Number.isInteger(sample(lat, -180).country));
  }
});
test('finer levels retain more coastline and country detail', () => {
  const counts = LEVELS.map(level => {
    let coasts = 0, borders = 0;
    const { width, height } = geography.levels.get(level.id);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const hit = sample(90 - (y + 0.5) * 180 / height, -180 + (x + 0.5) * 360 / width, level);
      if (hit.coast) coasts++;
      if (hit.border) { assert.ok(hit.country); borders++; }
    }
    return { coasts, borders };
  });
  assert.ok(counts[2].coasts > counts[1].coasts && counts[1].coasts > counts[0].coasts);
  assert.ok(counts[2].borders > counts[1].borders && counts[1].borders > counts[0].borders);
});
test('synthetic mode supplies both land and water without loading geography', () => {
  const out = {}, ids = new Set();
  for (let lat = -80; lat <= 80; lat += 10) for (let lon = -180; lon < 180; lon += 10) {
    syntheticGeography.sample(lat, lon, LEVELS[2], out); ids.add(out.country);
  }
  assert.ok(ids.has(0) && ids.has(1)); assert.equal(syntheticGeography.loadedBytes, 0); assert.deepEqual(syntheticGeography.labels(), []);
});
