import { createMapArtEngine } from '../js/map-art.js';

// Font size follows cell height, so geometry + family + raster DPR fully
// describe the measurement. Viewport rows/columns and camera are irrelevant.
function paletteRequest(family, cellWidth, cellHeight, dpr) {
  return { family, charW: cellWidth, lineH: cellHeight, size: cellHeight, dpr, cols: 1, rows: 1 };
}
function paletteKey(request) {
  return JSON.stringify([request.family, request.charW, request.lineH, request.dpr]);
}

// The palette is measured in idle time, a few glyphs per callback. A turning
// globe can leave a frame no idle time at all, and the palette would never
// arrive: an idle callback that has waited IDLE_TIMEOUT ms is run anyway, with
// a deadline that grants it one short slice (paletteAsync measures for at
// most 2 ms of it). The caller still never measures synchronously.
const IDLE_TIMEOUT = 60, FORCED_SLICE = 4;
export function scheduleMeasurement(callback) {
  if (typeof requestIdleCallback !== 'function') { setTimeout(callback, 0); return; }
  requestIdleCallback(deadline => {
    if (!deadline.didTimeout) { callback(deadline); return; }
    const start = performance.now();
    callback({ didTimeout: true, timeRemaining: () => Math.max(0, FORCED_SLICE - (performance.now() - start)) });
  }, { timeout: IDLE_TIMEOUT });
}

// A window keeps three palettes in use, one per level of detail; six leaves
// room for the last size too. A drag-resize of a large window walks through
// dozens of cell sizes, and none of those is worth keeping.
const MAX_ENTRIES = 6;

export class InkPaletteCache {
  constructor(build) {
    const engine = createMapArtEngine();
    this.build = build || (request => engine.paletteAsync(request, scheduleMeasurement));
    this.entries = new Map();
  }
  get(family, cellWidth, cellHeight, dpr) {
    return this.entries.get(paletteKey(paletteRequest(family, cellWidth, cellHeight, dpr)));
  }
  prepare(family, cellWidth, cellHeight, dpr) {
    const request = paletteRequest(family, cellWidth, cellHeight, dpr), key = paletteKey(request);
    const hit = this.entries.get(key);
    // Least recently prepared goes first: the Map keeps that order. A dropped
    // entry that is still building simply resolves to nobody.
    this.entries.delete(key);
    if (hit) { this.entries.set(key, hit); return hit.promise; }
    const entry = { key, status: 'building', palette: null, reason: '' };
    this.entries.set(key, entry);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= MAX_ENTRIES) break;
      this.entries.delete(oldest);
    }
    entry.promise = Promise.resolve().then(() => this.build(request)).then(palette => {
      entry.palette = palette;
      entry.status = palette.usable ? 'ready' : 'unavailable';
      entry.reason = palette.reason;
      if (palette.usable) {
        // On dark ground, ink density is brightness: light=0 is the dim limb,
        // light=3 the bright interior. Coasts always carry the densest ink.
        entry.land = [0.3, 0.47, 0.63, 0.8, 1].map(tone => palette.ramp[Math.round(tone * (palette.levels - 1))]);
        entry.ocean = palette.ramp.slice(0, Math.floor((palette.levels - 1) * 0.1) + 1);
      }
      return entry;
    }).catch(error => {
      entry.status = 'unavailable';
      entry.reason = `The measured glyph palette is unavailable: ${error.message}`;
      return entry;
    });
    return entry.promise;
  }
}
