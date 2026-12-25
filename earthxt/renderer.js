import { measureNaturalWidth } from '../vendor/pretext/layout.js';
import { prepareFlowText, flowIntoSlots, boxesOverlap } from '../js/map-art.js';
import { cameraBasis, latLonToCartesian, project, RAD } from './geometry.js';
import { InkPaletteCache } from './ink-palette.js';

// The atlas's continent colours (css/tokens.css --continent-*) and texture
// glyphs (scripts/build-map.mjs), in CONTINENTS order. The app passes the
// resolved tokens; these defaults keep node tests and old callers working.
export const CONTINENT_COLORS = Object.freeze(['#6f9e5f', '#d0a05a', '#a88ac4', '#8fc96a', '#e07a5a', '#4fb0c9', '#c6d5e2']);
export const CONTINENT_GLYPHS = Object.freeze(['#', '%', '+', '8', '@', ':', 'x']);
// The atlas sea is a pale steel blue at low alpha; four lit tones of it.
const OCEAN = ['rgba(74, 124, 164, 0.2)', 'rgba(90, 146, 186, 0.27)', 'rgba(110, 172, 208, 0.34)', 'rgba(140, 200, 232, 0.42)'];
// Continental shelves (shallower than SHELF_DEPTH) glow a step paler.
const SHELF = ['rgba(120, 178, 210, 0.3)', 'rgba(140, 196, 224, 0.38)', 'rgba(162, 214, 238, 0.47)', 'rgba(186, 230, 248, 0.56)'];
const LAND_ALPHA = [0.5, 0.66, 0.82, 0.96];
// Height bands (metres): lowland, upland, high ground; each band is the
// continent colour lightened a further step, like a relief map's tints.
const UPLAND = 800, HIGHLAND = 2000, MOUNTAIN = 1000, SHELF_DEPTH = 200;
const BAND_LIGHTEN = [0, 0.22, 0.45];
export const MOUNTAIN_GLYPH = '^';
// Rivers: a line glyph per cell, following the river's direction there.
export const RIVER_GLYPHS = Object.freeze(['-', '|', '/', '\\']);
const RIVER = 'rgba(126, 200, 240, 0.85)';
// Borders are one cell wide and quieter than the land they divide.
const BORDER = 'rgba(244, 232, 204, 0.62)', GRID = 'rgba(232, 180, 90, 0.42)';
// Country names: warm ink on a bed of the stage's ground (--bg-soft).
const LABEL_INK = '#e4e4ca', LABEL_GROUND = 'rgba(16, 23, 51, 0.86)';

function rgba(hex, alpha) {
  const value = parseInt(hex.replace('#', ''), 16);
  return `rgba(${value >> 16 & 255}, ${value >> 8 & 255}, ${value & 255}, ${alpha})`;
}
function lighten(hex, amount) {
  const value = parseInt(hex.replace('#', ''), 16);
  const mix = channel => Math.round(channel + (255 - channel) * amount);
  return `rgb(${mix(value >> 16 & 255)}, ${mix(value >> 8 & 255)}, ${mix(value & 255)})`;
}
function tint(hex, amount, alpha) {
  if (!amount) return rgba(hex, alpha);
  const value = parseInt(hex.replace('#', ''), 16);
  const mix = channel => Math.round(channel + (255 - channel) * amount);
  return `rgba(${mix(value >> 16 & 255)}, ${mix(value >> 8 & 255)}, ${mix(value & 255)}, ${alpha})`;
}
/** Fill styles indexed by cell colour: ocean light 0–3, shelf light 0–3, then
 * per continent four lit tones for each height band and one coast tone, then
 * border and grid. */
export function globePalette(continents = CONTINENT_COLORS) {
  const palette = [...OCEAN, ...SHELF];
  for (const color of continents) {
    for (const amount of BAND_LIGHTEN) palette.push(...LAND_ALPHA.map(alpha => tint(color, amount, alpha)));
    palette.push(lighten(color, 0.28));
  }
  palette.push(RIVER, BORDER, GRID);
  return palette;
}
const LAND_BASE = OCEAN.length + SHELF.length, PER_CONTINENT = LAND_ALPHA.length * BAND_LIGHTEN.length + 1;
const COAST_TONE = PER_CONTINENT - 1;
/** Height band 0–2 for metres above sea level. */
export function heightBand(metres) { return metres >= HIGHLAND ? 2 : metres >= UPLAND ? 1 : 0; }
const MAX_CELLS = 24000;

/** Maximal same-country runs, inset by one cell at each end. Geometry uses
 * the top-left grid edge in CSS pixels; minRun counts remaining cells. */
export function countryRunSlots(ids, cols, rows, { cellWidth, cellHeight, x = 0, y = 0, minRun = 3 }) {
  const countries = new Map();
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols;) {
      const start = col, id = ids[row * cols + col++];
      while (col < cols && ids[row * cols + col] === id) col++;
      if (!id || col - start - 2 < minRun) continue;
      if (!countries.has(id)) countries.set(id, []);
      countries.get(id).push({ x: x + (start + 1) * cellWidth, y: y + row * cellHeight,
        width: (col - start - 2) * cellWidth, height: cellHeight });
    }
  }
  return countries;
}

function inside(box, slot) {
  return box.x >= slot.x - 1e-7 && box.y >= slot.y - 1e-7 &&
    box.x + box.width <= slot.x + slot.width + 1e-7 && box.y + box.height <= slot.y + slot.height + 1e-7;
}

// Select the run on the anchor's column, then rows outward (above before
// below at equal distance). Flow in reading order, keeping the role's leading.
export function placeSilhouetteName(text, role, measured, slots, anchor) {
  const candidates = slots.filter(slot => anchor.x >= slot.x && anchor.x < slot.x + slot.width && slot.height >= measured.inkHeight)
    .sort((a, b) => Math.abs(a.y + a.height / 2 - anchor.y) - Math.abs(b.y + b.height / 2 - anchor.y) || a.y - b.y);
  const selected = [];
  for (const slot of candidates) {
    if (selected.some(other => Math.abs(other.y - slot.y) < role.lineHeight)) continue;
    selected.push(slot);
    const ordered = [...selected].sort((a, b) => a.y - b.y);
    const flowSlots = ordered.map(slot => ({ ...slot, slot, x: slot.x + measured.overhang,
      width: slot.width - 2 * measured.overhang }));
    const out = flowIntoSlots(text, role.font, flowSlots, { wholeWords: true, prepared: measured.pre, maxLines: 3 });
    if (out.complete && out.lines.length) {
      const lines = out.lines.map(line => {
        // Pretext's range can retain hanging whitespace in the materialized
        // text; its paint width already excludes that whitespace.
        const text = line.text.trimEnd();
        const plan = measured.plans.get(text);
        if (!plan) return null;
        const x = line.slot.x + (line.slot.width - line.width) / 2;
        const baseline = line.y + (line.height - measured.inkHeight) / 2 + measured.ascent;
        const glyphs = plan.glyphs.map(glyph => ({ text: glyph.text, x: x + glyph.x,
          y: baseline, box: { x: x + glyph.x - glyph.left, y: baseline - glyph.ascent,
            width: glyph.left + glyph.right, height: glyph.ascent + glyph.descent } }));
        const box = { x: x - plan.left, y: baseline - plan.ascent,
          width: plan.left + plan.right, height: plan.ascent + plan.descent };
        return { text, x, y: baseline, width: line.width, slot: line.slot, box, glyphs };
      });
      if (lines.every(line => line && inside(line.box, line.slot) && line.glyphs.every(glyph => inside(glyph.box, line.slot)))) return lines;
    }
    if (selected.length === 3) break;
  }
  return null;
}

/** Display adapter: geography is painted exclusively with browser text glyphs. */
export class TextRenderer {
  constructor(canvas, labelLayer, fonts, { continents = CONTINENT_COLORS } = {}) {
    this.fonts = fonts;
    this.palette = globePalette(continents);
    this.riverColor = this.palette.length - 3;
    this.borderColor = this.palette.length - 2;
    this.gridColor = this.palette.length - 1;
    this.preparedLabels = new Map();
    this.canvas = canvas;
    this.context = canvas.getContext('2d', { alpha: true });
    if (!this.context) throw new Error('This browser cannot create a 2D text canvas.');
    this.labelLayer = labelLayer;
    this.labelNodes = new Map();
    this.labelOrder = new WeakMap();
    this.namesPending = false;
    this.pills = new Map();
    this.viewport = { width: 1, height: 1, focal: 1 };
    this.metrics = { visibleGlyphs: 0, totalGlyphs: 0, projectionMs: 0, renderMs: 0, labelMs: 0, placeLabelMs: 0, placeRenderMs: 0, visibleMarkers: 0, labelledPlaces: 0, visibleLabels: 0, silhouetteLabels: 0, fallbackLabels: 0 };
    this.cells = new Uint8Array(MAX_CELLS);
    this.order = new Uint16Array(MAX_CELLS);
    this.variants = new Uint8Array(MAX_CELLS);
    this.tones = new Uint8Array(MAX_CELLS);
    this.continents = new Uint8Array(MAX_CELLS);
    this.palettes = new InkPaletteCache();
    this.dpr = 1;
    this.countryIds = new Uint8Array(MAX_CELLS);
    this.blockedCells = new Uint8Array(MAX_CELLS);
    this.labelPlacements = [];
    this.exclusions = [];
    this.nativeSpacing = 'letterSpacing' in this.context;
    // Row runs (see draw): on by default wherever the canvas can space
    // letters; the browser smoke turns it off to compare the two paths.
    this.rowRuns = this.nativeSpacing;
    this.monoAdvances = new Map();
  }
  // Called at load/font changes, never by draw(): all names are ready before
  // they reach the frame loop. Keep handles by font, spacing, and uppercase text.
  prepareLabels(countries) {
    const role = this.fonts.label;
    const key = JSON.stringify([role.font, role.letterSpacing]);
    let prepared = this.preparedLabels.get(key);
    if (!prepared) { prepared = new Map(); this.preparedLabels.set(key, prepared); }
    this.labelMetrics = prepared;
    const ctx = this.context;
    ctx.font = role.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (this.nativeSpacing) ctx.letterSpacing = '0px';
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    for (const country of countries) {
      const text = country.name.toUpperCase();
      if (prepared.has(text)) continue;
      const pre = prepareFlowText(text, role.font, role);
      const plans = new Map(), ink = new Map();
      let ascent = 0, descent = 0, overhang = 0;
      // Only preparation reads canvas ink bounds. Advances always come from
      // pretext; all possible whole-segment lines and graphemes are cached.
      for (const { segment } of segmenter.segment(text)) {
        if (ink.has(segment)) continue;
        const bounds = ctx.measureText(segment);
        const glyph = { text: segment, left: bounds.actualBoundingBoxLeft, right: bounds.actualBoundingBoxRight,
          ascent: bounds.actualBoundingBoxAscent, descent: bounds.actualBoundingBoxDescent,
          width: measureNaturalWidth(prepareFlowText(segment, role.font)) };
        ink.set(segment, glyph);
        ascent = Math.max(ascent, glyph.ascent); descent = Math.max(descent, glyph.descent);
      }
      for (let start = 0; start < pre.segments.length; start++) {
        for (let end = start + 1; end <= pre.segments.length; end++) {
          const line = pre.segments.slice(start, end).join('').trim();
          if (!line || plans.has(line)) continue;
          const width = measureNaturalWidth(prepareFlowText(line, role.font, role));
          const glyphs = [];
          let prefix = '';
          for (const { segment } of segmenter.segment(line)) {
            prefix += segment;
            const glyph = ink.get(segment);
            // Prefix advances preserve kerning and use terminal spacing once.
            const x = measureNaturalWidth(prepareFlowText(prefix, role.font, role)) - glyph.width - role.letterSpacing;
            glyphs.push({ ...glyph, x });
          }
          if (this.nativeSpacing) ctx.letterSpacing = `${role.letterSpacing}px`;
          const bounds = ctx.measureText(line);
          if (this.nativeSpacing) ctx.letterSpacing = '0px';
          const left = Math.max(this.nativeSpacing ? bounds.actualBoundingBoxLeft : 0, ...glyphs.map(g => g.left - g.x));
          const right = Math.max(this.nativeSpacing ? bounds.actualBoundingBoxRight : 0, ...glyphs.map(g => g.x + g.right));
          const planAscent = Math.max(bounds.actualBoundingBoxAscent, ...glyphs.map(g => g.ascent));
          const planDescent = Math.max(bounds.actualBoundingBoxDescent, ...glyphs.map(g => g.descent));
          ascent = Math.max(ascent, planAscent); descent = Math.max(descent, planDescent);
          overhang = Math.max(overhang, left, right - width);
          plans.set(line, { glyphs, left, right, ascent: planAscent, descent: planDescent });
        }
      }
      // This vendored version includes terminal CSS spacing in natural width
      // (line-break.js: finalizeLinePaintWidth). Add only padding/borders.
      prepared.set(text, { pre, width: measureNaturalWidth(pre) + 22, plans, ascent, inkHeight: ascent + descent, overhang });
    }
  }
  resize(width, height, pixelRatio = 1) {
    const dpr = Math.min(pixelRatio, 2);
    this.dpr = dpr;
    this.viewport = { width, height, focal: Math.min(width, height) * 1.15 };
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  rasterGeometry(level) {
    const { width, height } = this.viewport;
    const scale = Math.max(1, Math.sqrt((width / level.cellWidth) * (height / level.cellHeight) / MAX_CELLS));
    // The pitch is rounded up to an eighth of a device pixel: a no-op at the
    // native pitches on common pixel ratios, and on large windows (scale > 1)
    // it keeps a row run's glyphs on exactly the positions the cell-by-cell
    // path gives them. Rounding up never raises the cell count past MAX_CELLS.
    const step = 8 * this.dpr, snap = value => Math.ceil(value * step - 1e-9) / step;
    return { scale, cellWidth: snap(level.cellWidth * scale), cellHeight: snap(level.cellHeight * scale) };
  }
  // Row runs need every mono glyph a level can paint to share one advance,
  // alone and side by side (no kerning, no fallback face of another width).
  // Measured here, on resize and LOD changes, and cached by font; draw() only
  // looks the answer up and paints cell by cell while there is none.
  prepareRuns(level) {
    if (!this.nativeSpacing) return;
    const font = this.monoFont(level);
    if (this.monoAdvances.has(font)) return;
    const ctx = this.context;
    ctx.font = font;
    ctx.letterSpacing = '0px';
    const glyphs = [...new Set([level.ocean, '~', '·', '+', MOUNTAIN_GLYPH, ...CONTINENT_GLYPHS, ...RIVER_GLYPHS])];
    const advance = ctx.measureText(glyphs[0]).width, near = (value, count) => Math.abs(value - advance * count) < 0.005 * count;
    const uniform = advance > 0 && glyphs.every(glyph => near(ctx.measureText(glyph).width, 1) && near(ctx.measureText(glyph + glyph).width, 2))
      && near(ctx.measureText(glyphs.join('')).width, glyphs.length);
    this.monoAdvances.set(font, uniform ? advance : 0);
  }
  monoFont(level) { return `${level.fontSize * this.rasterGeometry(level).scale}px ${this.fonts.mono}`; }
  // Input, resize and LOD changes request preparation; draw only looks up a
  // completed entry. The async builder never measures in the calling task.
  preparePalette(level) {
    const { cellWidth, cellHeight } = this.rasterGeometry(level);
    return this.palettes.prepare(this.fonts.serif, cellWidth, cellHeight, this.dpr).then(entry => {
      // A Serif run repeats one ramp glyph, so the canvas must advance it by
      // exactly the width the palette measured. Checked once per palette.
      if (entry.status === 'ready' && entry.runs === undefined) {
        const ctx = this.context;
        entry.runs = false;
        if (this.nativeSpacing) {
          ctx.font = entry.palette.font;
          ctx.letterSpacing = '0px';
          entry.runs = [...entry.land, ...entry.ocean].every(glyph => Math.abs(ctx.measureText(glyph.glyph).width - glyph.width) < 0.005
            && Math.abs(ctx.measureText(glyph.glyph + glyph.glyph).width - glyph.width * 2) < 0.01);
        }
      }
      return entry;
    });
  }
  paletteFor(level) {
    const { cellWidth, cellHeight } = this.rasterGeometry(level);
    return this.palettes.get(this.fonts.serif, cellWidth, cellHeight, this.dpr);
  }
  paletteSnapshot(level) {
    const entry = this.paletteFor(level);
    return entry ? { key: entry.key, status: entry.status, reason: entry.reason,
      font: entry.palette?.font, ramp: entry.palette?.ramp.map(glyph => ({ ...glyph })) } : { status: 'unprepared' };
  }
  draw(camera, level, geography, options = {}) {
    const start = performance.now();
    const { width, height, focal } = this.viewport;
    const { scale, cellWidth, cellHeight } = this.rasterGeometry(level);
    const entry = options.serif && this.paletteFor(level);
    const ink = entry?.status === 'ready' ? entry : null;
    const cols = Math.floor(width / cellWidth), rows = Math.floor(height / cellHeight);
    const xOffset = (width - cols * cellWidth) / 2 + cellWidth / 2;
    const yOffset = (height - rows * cellHeight) / 2 + cellHeight / 2;
    this.grid = { cols, rows, cellWidth, cellHeight, x: xOffset - cellWidth / 2, y: yOffset - cellHeight / 2 };
    const { east, north, front } = cameraBasis(camera.latitude, camera.longitude);
    const distance = camera.distance, d2 = distance * distance;
    const sample = { country: 0, coast: false, border: false, height: 0, depth: 0, rugged: false, river: 0, riverDirection: 0 };
    const continentByCountry = geography.continentByCountry || new Uint8Array(256).fill(1);
    let visible = 0;
    for (let row = 0; row < rows; row++) {
      const rayY = (height / 2 - (yOffset + row * cellHeight)) / focal;
      for (let col = 0; col < cols; col++) {
        const index = row * cols + col;
        const rayX = (xOffset + col * cellWidth - width / 2) / focal;
        const a = rayX * rayX + rayY * rayY + 1;
        const discriminant = d2 - a * (d2 - 1);
        this.cells[index] = 0;
        this.countryIds[index] = 0;
        this.blockedCells[index] = 1;
        if (discriminant <= 0) continue;
        // Inverse projection bounds work by viewport size instead of world size.
        // Choosing the near root excludes every point behind the visible surface.
        const t = (distance - Math.sqrt(discriminant)) / a;
        const x = t * rayX, y = t * rayY, z = distance - t;
        const wx = east[0] * x + north[0] * y + front[0] * z;
        const wy = north[1] * y + front[1] * z;
        const wz = east[2] * x + north[2] * y + front[2] * z;
        const latitude = Math.asin(Math.max(-1, Math.min(1, wy))) / RAD;
        const longitude = Math.atan2(wx, wz) / RAD;
        geography.sample(latitude, longitude, level, sample);
        this.countryIds[index] = sample.country;
        // A routed cell's corners must stay on the disc, including at the rim.
        const farX = Math.abs(xOffset + col * cellWidth - width / 2) + cellWidth / 2;
        const farY = Math.abs(yOffset + row * cellHeight - height / 2) + cellHeight / 2;
        this.blockedCells[index] = sample.country || farX * farX + farY * farY >= focal * focal / (d2 - 1) ? 1 : 0;
        const facing = (distance * z - 1) / Math.hypot(x, y, distance - z);
        const light = Math.max(0, Math.min(3, Math.floor((facing * 0.85 - x * 0.24 + y * 0.1) * 4)));
        const band = sample.country ? heightBand(sample.height) : 0;
        const mountain = sample.rugged && sample.height >= MOUNTAIN;
        // Serif ink: higher ground takes denser ink, mountains and coasts the densest.
        this.tones[index] = sample.coast || mountain ? 4 : Math.min(3, light + band);
        const continent = sample.country ? continentByCountry[sample.country] : 0;
        this.continents[index] = continent;
        // Land is the atlas's continent colour, tinted paler with height and
        // shaded by the light; at name-bearing detail the darkest tone is
        // skipped so names keep ground. Shelf seas take the paler water.
        const landBase = LAND_BASE + continent * PER_CONTINENT;
        let color = sample.country ? landBase + band * LAND_ALPHA.length + (level.labels ? Math.max(1, light) : light)
          : (sample.depth < SHELF_DEPTH ? OCEAN.length : 0) + light;
        let variant = sample.country ? (mountain ? 5 : 1) : 0;
        if (sample.coast && level.index > 0) { color = landBase + COAST_TONE; variant = 2; }
        if (sample.border && level.borders) { color = this.borderColor; variant = 3; }
        // A river runs over land, coast and border alike: many borders are rivers.
        if (sample.country && sample.river && sample.river <= level.riverRank) {
          color = this.riverColor; variant = 6;
          // River cells carry their direction where land cells carry ink tone.
          this.tones[index] = sample.riverDirection;
        }
        if (options.grid && !sample.country && (Math.abs(latitude % 30) < 0.4 || Math.abs(longitude % 30) < 0.4)) { color = this.gridColor; variant = 4; }
        this.cells[index] = color + 1;
        this.variants[index] = variant;
        visible++;
      }
    }
    // Floating page controls over the stage are no place for a name.
    for (const zone of this.exclusions) {
      const c0 = Math.max(0, Math.floor((zone.x - this.grid.x) / cellWidth)), c1 = Math.min(cols - 1, Math.floor((zone.x + zone.width - this.grid.x) / cellWidth));
      const r0 = Math.max(0, Math.floor((zone.y - this.grid.y) / cellHeight)), r1 = Math.min(rows - 1, Math.floor((zone.y + zone.height - this.grid.y) / cellHeight));
      for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) this.blockedCells[row * cols + col] = 1;
    }
    const projected = performance.now();
    const ctx = this.context;
    ctx.clearRect(0, 0, width, height);
    const font = ink ? ink.palette.font : this.monoFont(level);
    // Adjacent cells of one colour in a row are one fillText: the canvas spaces
    // the letters out to the cell pitch, which is a sixth of the calls of one
    // per cell and the same pixels. Mono runs need the measured common advance
    // (prepareRuns), Serif runs the palette's verified widths; without either
    // every cell is drawn on its own, exactly as a run of one would be.
    const advance = ink ? 0 : this.monoAdvances.get(font) || 0;
    const runs = this.rowRuns && (ink ? ink.runs === true : advance > 0);
    ctx.font = font;
    ctx.textAlign = ink || runs ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    if (this.nativeSpacing) ctx.letterSpacing = '0px';
    const oceanPhase = options.animateOcean ? Math.floor((options.time ?? 0) / 900) : 0;
    const glyphs = [level.ocean, '', '', '·', '+', MOUNTAIN_GLYPH];
    let spacing = 0, textCalls = 0;
    // One run: `text` starts at cell `first`; each glyph advances by `glyphWidth`.
    const submit = (text, first, glyphWidth) => {
      const row = Math.floor(first / cols), col = first - row * cols;
      if (cellWidth - glyphWidth !== spacing) { spacing = cellWidth - glyphWidth; ctx.letterSpacing = `${spacing}px`; }
      ctx.fillText(text, xOffset + col * cellWidth - glyphWidth / 2, yOffset + row * cellHeight);
      textCalls++;
    };
    // Batch by palette to avoid thousands of canvas state changes: a counting
    // sort groups the cells by colour in two passes, keeping row-major order.
    const total = rows * cols, starts = new Uint32Array(this.palette.length + 2);
    for (let index = 0; index < total; index++) starts[this.cells[index] + 1]++;
    for (let color = 1; color < starts.length; color++) starts[color] += starts[color - 1];
    const fill = starts.slice();
    for (let index = 0; index < total; index++) this.order[fill[this.cells[index]]++] = index;
    for (let color = 0; color < this.palette.length; color++) {
      if (starts[color + 1] === starts[color + 2]) continue;
      ctx.fillStyle = this.palette[color];
      let run = '', first = 0, next = -1, measured = null;
      for (let at = starts[color + 1]; at < starts[color + 2]; at++) {
        const index = this.order[at], row = Math.floor(index / cols), col = index - row * cols;
        const variant = this.variants[index];
        let glyph, serif = null;
        if (ink) {
          // Serif rivers keep to the measured palette, in its densest ink, in
          // river blue. Glyphs are centred by measured advance, as the palette
          // probe drew them; cell geometry and every overlay stay unchanged.
          const ripple = (row * 13 + col * 7 + oceanPhase) % 17 === 0;
          serif = this.countryIds[index] ? ink.land[variant === 6 ? 4 : this.tones[index]]
            : ink.ocean[ripple && ink.ocean.length > 1 ? 1 + oceanPhase % (ink.ocean.length - 1) : 0];
          glyph = serif.glyph;
        } else if (variant === 6) {
          // Mono rivers are line glyphs along their course.
          glyph = RIVER_GLYPHS[this.tones[index]];
        } else {
          // Land and coast take their continent's atlas texture glyph.
          glyph = variant === 1 || variant === 2 ? CONTINENT_GLYPHS[this.continents[index]] : glyphs[variant];
          if (variant === 0 && (row * 13 + col * 7 + oceanPhase) % 17 === 0) glyph = '~';
        }
        if (!runs) {
          ctx.fillText(glyph, xOffset + col * cellWidth - (serif ? serif.width / 2 : 0), yOffset + row * cellHeight);
          textCalls++;
          continue;
        }
        // A run ends at a gap, at the end of its row, or (Serif) where the
        // glyph, and with it the advance, changes.
        if (run && (index !== next || col === 0 || serif !== measured)) { submit(run, first, measured ? measured.width : advance); run = ''; }
        if (!run) { first = index; measured = serif; }
        run += glyph;
        next = index + 1;
      }
      if (run) submit(run, first, measured ? measured.width : advance);
    }
    // Names, markers and place labels set their own spacing from here on.
    if (this.nativeSpacing) ctx.letterSpacing = '0px';
    const labelStart = performance.now();
    const visibleLabels = this.drawLabels(camera, level, geography, options.labels);
    // DOM country pills can occupy water; reserve their rectangles too.
    for (const label of this.labelPlacements) {
      if (label.mode !== 'pill') continue;
      const { box } = label;
      for (let row = Math.max(0, Math.floor((box.y - this.grid.y) / cellHeight)); row < Math.min(rows, Math.ceil((box.y + box.height - this.grid.y) / cellHeight)); row++) {
        for (let col = Math.max(0, Math.floor((box.x - this.grid.x) / cellWidth)); col < Math.min(cols, Math.ceil((box.x + box.width - this.grid.x) / cellWidth)); col++) this.blockedCells[row * cols + col] = 1;
      }
    }
    const placeStart = performance.now();
    const placeMetrics = this.places?.draw(ctx, camera, level, this.viewport, this.grid, this.blockedCells,
      options.labels, options.places !== false) || { visibleMarkers: 0, labelledPlaces: 0 };
    // The frame's last canvas call is behind us: now the pills may move.
    this.commitPills();
    const placeRenderMs = performance.now() - placeStart;
    const labelMs = performance.now() - labelStart;
    const silhouetteLabels = this.labelPlacements.filter(label => label.mode === 'silhouette').length;
    this.metrics = { visibleGlyphs: visible, totalGlyphs: cols * rows, projectionMs: projected - start,
      renderMs: performance.now() - projected, labelMs, visibleLabels, silhouetteLabels,
      fallbackLabels: visibleLabels - silhouetteLabels, placeLabelMs: 0, ...placeMetrics, placeRenderMs, cellWidth, cellHeight,
      serifActive: Boolean(ink), textCalls, rowRuns: Boolean(runs) };
    return this.metrics;
  }
  // Canvas names are drawn here; pills (DOM) are only decided here and written
  // by commitPills once the frame's canvas work is over. A write to the page
  // between two canvas text calls makes the browser restyle for the second.
  drawLabels(camera, level, geography, enabled) {
    this.labelPlacements = [];
    this.pills = new Map();
    if (!enabled || !level.labels) return 0;
    const occupied = [...this.exclusions], { width, height, focal } = this.viewport;
    const radiusSquared = focal * focal / (camera.distance * camera.distance - 1);
    const { cols, rows } = this.grid;
    const slots = countryRunSlots(this.countryIds, cols, rows, this.grid);
    const fallback = [];
    const role = this.fonts.label, ctx = this.context;
    ctx.font = role.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = LABEL_INK;
    if (this.nativeSpacing) ctx.letterSpacing = `${role.letterSpacing}px`;
    const safe = { x: 32, y: 60, width: width - 96, height: height - 150 };
    // Rank order, sorted once per country list rather than every frame.
    const countries = geography.labels();
    let labels = this.labelOrder.get(countries);
    if (!labels) this.labelOrder.set(countries, labels = [...countries].sort((a, b) => a.rank - b.rank || a.id - b.id));
    for (const country of labels) {
      const point = project(latLonToCartesian(country.latitude, country.longitude), camera, this.viewport);
      if (!point.visible) continue;
      const text = country.name.toUpperCase();
      const measured = this.labelMetrics?.get(text);
      // While the app is still preparing names in idle slices (namesPending),
      // a country without metrics simply waits for a later frame.
      if (!measured) { if (this.namesPending) continue; throw new Error('Country labels must be prepared before drawing.'); }
      const lines = placeSilhouetteName(text, role, measured, (slots.get(country.id) || []).filter(slot => inside(slot, safe)), point);
      if (!lines || lines.some(line => occupied.some(other => boxesOverlap(line.box, other)))) {
        fallback.push({ country, point, measured });
        continue;
      }
      for (const line of lines) {
        // A ground-coloured bed under each line, padded, so the name reads
        // over the continent's glyphs in either texture.
        const { box } = line;
        ctx.fillStyle = LABEL_GROUND;
        ctx.fillRect(box.x - 3, box.y - 2, box.width + 6, box.height + 4);
        ctx.fillStyle = LABEL_INK;
        if (this.nativeSpacing) ctx.fillText(line.text, line.x, line.y);
        else for (const glyph of line.glyphs) ctx.fillText(glyph.text, glyph.x, glyph.y);
        occupied.push(line.box);
      }
      this.labelPlacements.push({ id: country.id, name: text, mode: 'silhouette', lines });
    }
    // Silhouette ink owns its ground first. Pills retain the existing viewport
    // margins and collision padding, including against all canvas name lines.
    for (const { country, point, measured } of fallback) {
      // Test the actual rounded DOM position, including its farthest corner.
      const px = Math.round(point.x), py = Math.round(point.y);
      const box = { x: px - measured.width / 2, y: py - 12, width: measured.width, height: 24 };
      if (!inside(box, safe)) continue;
      const farX = Math.abs(px - width / 2) + box.width / 2;
      const farY = Math.abs(py - height / 2) + box.height / 2;
      if (farX * farX + farY * farY > radiusSquared) continue;
      if (occupied.some(other => box.x < other.x + other.width + 12 && box.x + box.width + 12 > other.x && box.y < other.y + other.height + 8 && box.y + box.height + 8 > other.y)) continue;
      const name = country.name.toUpperCase();
      occupied.push(box);
      this.pills.set(country.id, { name, width: measured.width, transform: `translate(${px}px, ${py}px) translate(-50%, -50%)` });
      this.labelPlacements.push({ id: country.id, name, mode: 'pill', box });
    }
    return this.labelPlacements.length;
  }
  // One node per country that ever needed a pill. Only what changed since
  // the last frame is written: a pill that stays put costs nothing.
  commitPills() {
    for (const [id, pill] of this.pills) {
      let item = this.labelNodes.get(id);
      if (!item) {
        item = document.createElement('span');
        item.className = 'country-label';
        item.textContent = pill.name;
        item.hidden = true;
        this.labelLayer.append(item);
        this.labelNodes.set(id, item);
      }
      item.labelWidth = pill.width;
      if (item.placedAt !== pill.transform) { item.placedAt = pill.transform; item.style.transform = pill.transform; }
      if (item.hidden) item.hidden = false;
    }
    for (const [id, item] of this.labelNodes) if (!item.hidden && !this.pills.has(id)) item.hidden = true;
  }
  // Copy only on explicit inspection, never in the frame loop. Callers cannot
  // mutate the reusable country buffer or the renderer's placement records.
  labelSnapshot() {
    return structuredClone({ labelPlacements: this.labelPlacements, grid: this.grid && { ...this.grid,
      blockedCells: Array.from(this.blockedCells.subarray(0, this.grid.cols * this.grid.rows)),
      countryIds: Array.from(this.countryIds.subarray(0, this.grid.cols * this.grid.rows)) } });
  }
}
