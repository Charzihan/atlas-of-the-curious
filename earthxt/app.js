import { readFontRoles, readFontFamily, readMapStoryFamily } from '../js/text.js';
import { HOME, EARTH_RADIUS_KM, MIN_DISTANCE, MAX_DISTANCE, clamp, wrapLongitude, distanceToZoom, zoomToDistance } from './geometry.js';
import { LEVELS, selectLOD } from './lod.js';
import { loadGeography, syntheticGeography, CONTINENTS } from './geography.js';
import { TextRenderer } from './renderer.js';
import { globePlaces, parsePlaceHash } from './places.js';
import { PlaceLayer } from './place-layer.js';
import { readCategoryColors, readContinentColors } from '../js/category-colors.js';
import { wheelZooms } from '../js/gesture-hint.js';
import { routeToNearest } from '../js/nearest-target.js';

const $ = id => document.getElementById(id);
// The embedded atlas view carries a leaner control set than the globe page,
// so every optional control and readout is looked up through these.
const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
const listen = (id, type, handler) => $(id)?.addEventListener(type, handler);
// A setting is either a checkbox switch (globe page) or a pressed-state button
// (atlas map controls); both report the new value to `apply`.
function bindToggle(id, apply) {
  const el = $(id);
  if (!el) return;
  if (el.type === 'checkbox') el.addEventListener('change', () => apply(el.checked, el));
  else el.addEventListener('click', () => {
    const next = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', String(next));
    apply(next, el);
  });
}
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Reduced motion, or the atlas page's "Pause motion" (js/views.js).
const still = () => reducedMotion.matches || document.documentElement.dataset.motion === 'paused';
const state = { ...HOME, targetDistance: HOME.distance, autoRotate: !still(), source: 'earth', labels: true, grid: false, serif: false };
let geography = null, renderer, level = selectLOD(distanceToZoom(state.distance));
let dirty = true, lastTime = 0, lastOceanPhase = -1, frameId = 0, metricTime = 0, renderedFrames = 0;
let metricTimer = 0, oceanTimer = 0, serifResize = 0, globeName = '', reportedCamera = '';
let fps = 0, projectionSum = 0, renderSum = 0, averageProjection = 0, averageRender = 0;
let labelSum = 0, averageLabels = 0, frameNumber = 0;
const pointers = new Map();
let pinchDistance = 0;
let placeLayer;
let active = true;
let embeddedMode = false;
// A globe nobody can see draws nothing: its tab is hidden, the atlas shows
// the flat map, the stage is scrolled away, or the field guide or a field
// note lies over the page. Being seen again resumes with one fresh frame.
let onScreen = true, covered = false, blankUnderNote = false, measureExclusions = null;
// `ready` once the geography is in and the first frame may be drawn.
let ready = false, wasSeen = false;
const unseen = () => !ready || document.hidden || !active || !onScreen || covered;
const places = globePlaces(window.ATLAS_DATA?.places || []);

function setRotation(enabled) {
  // The atlas page's Pause motion outranks every way of starting rotation.
  if (enabled && document.documentElement.dataset.motion === 'paused') {
    setText('live-status', 'All motion is paused. Use Resume all motion to rotate the globe.');
    enabled = false;
  }
  // Hovering a marker asks to stop a rotation that is usually already off.
  if (state.autoRotate !== enabled) { state.autoRotate = enabled; invalidate(); }
  $('rotate-toggle')?.setAttribute('aria-pressed', String(enabled));
  // One name for one setting; the pressed state and the icon say whether it is on.
  if (!embeddedMode) $('rotate-toggle')?.setAttribute('aria-label', 'Auto-rotate');
  setText('rotate-icon', enabled ? 'Ⅱ' : '▷');
  setText('rotate-text', 'Auto-rotate');
}
function zoomTo(distance) {
  state.targetDistance = clamp(distance, MIN_DISTANCE, MAX_DISTANCE);
  if (reducedMotion.matches) state.distance = state.targetDistance;
  if ($('zoom-slider')) $('zoom-slider').value = distanceToZoom(state.targetDistance) * 100;
  if ($('zoom-in')) $('zoom-in').disabled = state.targetDistance <= MIN_DISTANCE + 0.0001;
  if ($('zoom-out')) $('zoom-out').disabled = state.targetDistance >= MAX_DISTANCE - 0.0001;
  invalidate();
}
function zoomBy(factor) { zoomTo(1 + (state.targetDistance - 1) * factor); }
function reset() {
  placeLayer?.hide();
  state.latitude = HOME.latitude;
  state.longitude = HOME.longitude;
  setRotation(false);
  zoomTo(HOME.distance);
}
function setSource(source) {
  state.source = source;
  $('source-earth')?.setAttribute('aria-pressed', String(source === 'earth'));
  $('source-synthetic')?.setAttribute('aria-pressed', String(source === 'synthetic'));
  setText('view-name', `${source === 'earth' ? 'EARTH' : 'SYNTHETIC'} / LIVE VIEW`);
  setText('live-status', source === 'earth' ? 'Showing Earth geography.' : 'Showing invented synthetic geography.');
  invalidate();
}
function prepareSerif() {
  if (!state.serif) return;
  const toggle = $('serif-toggle');
  toggle?.setAttribute('aria-busy', 'true');
  renderer.preparePalette(level).then(entry => {
    // A late palette can populate the cache, but cannot activate a stale
    // size/LOD or re-enable a switch the user has since turned off.
    if (!state.serif || renderer.paletteFor(level) !== entry) return;
    toggle?.setAttribute('aria-busy', 'false');
    setText('live-status', entry.status === 'ready' ? 'Measured glyphs ready.' : entry.reason);
    invalidate();
  });
}
function updateLOD(next) {
  level = next;
  renderer.prepareRuns(level);
  prepareSerif();
  for (const button of document.querySelectorAll('[data-level]')) {
    const active = Number(button.dataset.level) === next.index;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  setText('level-number', `${String(next.index).padStart(2, '0')} / ${String(LEVELS.length - 1).padStart(2, '0')}`);
  setText('view-level', embeddedMode ? next.name : `${String(next.index).padStart(2, '0')} — ${next.name.toUpperCase()} VIEW`);
  setText('view-description', next.description);
  if ($('border-legend')) $('border-legend').hidden = !next.borders;
  setText('live-status', `${next.name} detail. ${next.description}`);
}
function toggleDebug(force) {
  if (!$('debug-panel')) return;
  const show = force ?? $('debug-panel').hidden;
  $('debug-panel').hidden = !show;
  $('debug-toggle')?.setAttribute('aria-expanded', String(show));
  if (show) updateMetrics();
}
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
function updateMetrics() {
  const metrics = renderer.metrics;
  const coordinates = `${Math.abs(state.latitude).toFixed(2)}° ${state.latitude >= 0 ? 'N' : 'S'}   ${Math.abs(state.longitude).toFixed(2)}° ${state.longitude >= 0 ? 'E' : 'W'}`;
  setText('coordinates', coordinates);
  setText('metric-fps', fps ? String(Math.round(fps)) : '0');
  setText('metric-glyphs', number.format(metrics.visibleGlyphs));
  setText('metric-altitude', number.format((state.distance - 1) * EARTH_RADIUS_KM));
  setText('metric-data', geography ? `${(geography.loadedBytes / 1024 / 1024).toFixed(2)} MB` : 'Synthetic');
  // The canvas's name says where the globe has come to rest. It is not
  // rewritten while the globe moves: a name that changes every second can be
  // read out again and again by a screen reader with focus on the globe.
  const camera = `${state.latitude} ${state.longitude} ${state.distance}`, moving = camera !== reportedCamera && !state.autoRotate;
  reportedCamera = camera;
  const name = `Text globe, ${state.source === 'earth' ? 'Earth' : 'synthetic geography'}, ${level.name.toLowerCase()} detail, ${state.autoRotate ? 'turning' : `centered at ${coordinates}`}.`;
  if (!moving && name !== globeName) $('globe').setAttribute('aria-label', globeName = name);
  if ($('debug-panel') && !$('debug-panel').hidden) {
    const values = {
      'Rendered frames': `${Math.round(fps)} fps`,
      'Visible / screen slots': `${number.format(metrics.visibleGlyphs)} / ${number.format(metrics.totalGlyphs)}`,
      'Current LOD': `${level.index} · ${level.name}`,
      'Camera distance': `${state.distance.toFixed(3)} R⊕`,
      'Projection + lookup': `${averageProjection.toFixed(2)} ms`,
      'Text render + labels': `${averageRender.toFixed(2)} ms`,
      'Name layout + drawing': `${metrics.labelMs.toFixed(2)} ms (avg ${averageLabels.toFixed(2)})`,
      'Visible / labelled places': `${metrics.visibleMarkers} / ${metrics.labelledPlaces}`,
      'Place label placement': `${metrics.placeLabelMs.toFixed(2)} ms`,
      'Place routing + drawing': `${metrics.placeRenderMs.toFixed(2)} ms`,
      'Silhouette / pill names': `${metrics.silhouetteLabels} / ${metrics.fallbackLabels}`,
      'Resident geography': geography ? `${(geography.loadedBytes / 1024).toFixed(1)} KiB` : 'None',
      'JS heap': performance.memory ? `${(performance.memory.usedJSHeapSize / 1024 / 1024).toFixed(1)} MiB` : 'Unavailable',
      'Source': state.source === 'earth' ? 'Natural Earth 50m + relief + rivers' : 'Synthetic field',
    };
    $('debug-values').replaceChildren(...Object.entries(values).map(([key, value]) => {
      const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = key; dd.textContent = String(value); row.append(dt, dd); return row;
    }));
  }
}
// The loop runs on demand. Every change to what the globe shows goes through
// invalidate(), which marks the picture stale and asks for one frame; a frame
// asks for the next only while the globe is turning or easing to a zoom. A
// still globe schedules nothing at all: the ocean's shimmer wakes it by timer
// every 900 ms, and not even that when motion is paused or reduced.
function invalidate() { dirty = true; requestFrame(); }
function paint(time) {
  const metrics = renderer.draw(state, level, state.source === 'earth' && geography ? geography : syntheticGeography,
    { labels: state.labels, places: state.source === 'earth', grid: state.grid, serif: state.serif, animateOcean: !still(), time });
  renderedFrames++;
  frameNumber++;
  projectionSum += metrics.projectionMs;
  renderSum += metrics.renderMs;
  labelSum += metrics.labelMs;
  dirty = false;
  // The readouts follow drawn frames at their own pace (reportMetrics).
  if (!metricTimer) { metricTime = performance.now(); metricTimer = setTimeout(reportMetrics, 600); }
}
function requestFrame() { if (!frameId && !unseen()) frameId = requestAnimationFrame(frame); }
function frame(time) {
  frameId = 0;
  if (unseen()) return;
  const dt = lastTime ? Math.min((time - lastTime) / 1000, 0.06) : 0;
  lastTime = time;
  if (state.autoRotate && pointers.size === 0) {
    state.longitude = wrapLongitude(state.longitude + dt * 1.6);
    dirty = true;
  }
  if (state.distance !== state.targetDistance) {
    // Ease toward the target and arrive exactly: a target a hair away (the
    // last ratio of a two-finger turn) must not keep the loop awake.
    state.distance += (state.targetDistance - state.distance) * (1 - Math.exp(-dt * 12));
    if (Math.abs(state.distance - state.targetDistance) <= 0.00001) state.distance = state.targetDistance;
    dirty = true;
  }
  const nextLevel = selectLOD(distanceToZoom(state.distance), level);
  if (nextLevel !== level) { updateLOD(nextLevel); dirty = true; }
  const oceanPhase = still() ? 0 : Math.floor(time / 900);
  if (oceanPhase !== lastOceanPhase) { dirty = true; lastOceanPhase = oceanPhase; }
  if (dirty) paint(time);
  if (state.autoRotate || state.distance !== state.targetDistance) requestFrame();
  else {
    // Asleep: the next frame starts a fresh time step.
    lastTime = 0;
    if (!still() && !oceanTimer) oceanTimer = setTimeout(() => { oceanTimer = 0; requestFrame(); }, 900 - performance.now() % 900 + 4);
  }
}
// Frame rate and averages over the frames drawn since the last report, at
// most every 600 ms. It reports once more after the last drawn frame, so a
// globe that has come to rest reads 0 fps, and then stops.
function reportMetrics() {
  const now = performance.now();
  metricTimer = 0;
  fps = renderedFrames * 1000 / (now - metricTime);
  averageProjection = renderedFrames ? projectionSum / renderedFrames : 0;
  averageRender = renderedFrames ? renderSum / renderedFrames : 0;
  averageLabels = renderedFrames ? labelSum / renderedFrames : 0;
  updateMetrics();
  if (renderedFrames) metricTimer = setTimeout(reportMetrics, 600);
  renderedFrames = 0; projectionSum = 0; renderSum = 0; labelSum = 0; metricTime = now;
}
function nearestPlace(latitude, longitude, among = places) {
  const rad = Math.PI / 180;
  let best = among[0], bestCos = -2;
  for (const place of among) {
    const cos = Math.sin(latitude * rad) * Math.sin(place.latitude * rad)
      + Math.cos(latitude * rad) * Math.cos(place.latitude * rad) * Math.cos((place.longitude - longitude) * rad);
    if (cos > bestCos) { bestCos = cos; best = place; }
  }
  return best;
}
function gestureDistance() {
  const [a, b] = [...pointers.values()];
  return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
function setupControls() {
  const canvas = $('globe');
  canvas.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    canvas.focus({ preventScroll: true });
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pinchDistance = gestureDistance();
    canvas.classList.add('dragging');
    setRotation(false);
  });
  canvas.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      const sensitivity = 165 * (state.distance - 1) / 2.2 / Math.min(renderer.viewport.width, renderer.viewport.height);
      state.longitude = wrapLongitude(state.longitude - (event.clientX - previous.x) * sensitivity);
      state.latitude = clamp(state.latitude + (event.clientY - previous.y) * sensitivity, -89, 89);
    } else {
      const nextDistance = gestureDistance();
      if (pinchDistance > 0 && nextDistance > 0) zoomBy(pinchDistance / nextDistance);
      pinchDistance = nextDistance;
      // Two fingers also turn the globe by their shared movement (half each),
      // since one finger may be scrolling the page in the atlas.
      const sensitivity = 165 * (state.distance - 1) / 2.2 / Math.min(renderer.viewport.width, renderer.viewport.height) / pointers.size;
      state.longitude = wrapLongitude(state.longitude - (event.clientX - previous.x) * sensitivity);
      state.latitude = clamp(state.latitude + (event.clientY - previous.y) * sensitivity, -89, 89);
    }
    invalidate();
  });
  const endPointer = event => {
    pointers.delete(event.pointerId);
    pinchDistance = gestureDistance();
    if (!pointers.size) canvas.classList.remove('dragging');
  };
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, endPointer);
  canvas.addEventListener('wheel', event => {
    if (!wheelZooms(event, canvas)) return;
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? renderer.viewport.height : 1);
    zoomBy(Math.exp(clamp(pixels * 0.0015, -0.5, 0.5)));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const step = 5 * (state.distance - 1) / 2.2;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault(); setRotation(false);
      if (event.key === 'ArrowLeft') state.longitude = wrapLongitude(state.longitude - step);
      if (event.key === 'ArrowRight') state.longitude = wrapLongitude(state.longitude + step);
      if (event.key === 'ArrowUp') state.latitude = clamp(state.latitude + step, -89, 89);
      if (event.key === 'ArrowDown') state.latitude = clamp(state.latitude - step, -89, 89);
      invalidate();
    } else if (['+', '=', '-', '0', ' ', 'd', 'D'].includes(event.key)) {
      event.preventDefault();
      if (event.key === '+' || event.key === '=') zoomBy(0.75);
      if (event.key === '-') zoomBy(1 / 0.75);
      if (event.key === '0') reset();
      if (event.key === ' ') setRotation(!state.autoRotate);
      if (event.key.toLowerCase() === 'd') toggleDebug();
    }
  });
  listen('zoom-in', 'click', () => zoomBy(0.72));
  listen('zoom-out', 'click', () => zoomBy(1 / 0.72));
  listen('reset-view', 'click', reset);
  listen('rotate-toggle', 'click', () => setRotation(!state.autoRotate));
  // Button turns for anyone who cannot drag: a quarter of a key-press view each.
  for (const [id, east, north] of [['turn-left', -1, 0], ['turn-right', 1, 0], ['turn-up', 0, 1], ['turn-down', 0, -1]]) {
    listen(id, 'click', () => {
      const step = 15 * (state.distance - 1) / 2.2;
      setRotation(false);
      state.longitude = wrapLongitude(state.longitude + east * step);
      state.latitude = clamp(state.latitude + north * step, -89, 89);
      invalidate();
    });
  }
  listen('zoom-slider', 'input', event => zoomTo(zoomToDistance(Number(event.target.value) / 100)));
  // Choosing a level of detail is choosing to look: rotation stops.
  for (const button of document.querySelectorAll('[data-level]')) button.addEventListener('click', () => {
    setRotation(false);
    const next = LEVELS[Number(button.dataset.level)];
    // Close detail over open ocean shows nothing: frame the open card's place,
    // or else the atlas place nearest the centre of the view.
    // Under a search, only matching places are candidates; with no match at
    // all the camera stays where the visitor left it.
    const ids = window.ATLAS_VISIBLE;
    const candidates = ids && ids.size !== places.length ? places.filter(place => ids.has(place.id)) : places;
    if (embeddedMode && next.labels && state.source === 'earth' && candidates.length) {
      const target = candidates.find(place => place.id === placeLayer?.activeId) || nearestPlace(state.latitude, state.longitude, candidates);
      state.latitude = target.latitude;
      state.longitude = target.longitude;
      setText('live-status', `${next.name} detail around ${target.name}.`);
    }
    zoomTo(next.targetDistance);
  });
  bindToggle('labels-toggle', on => { state.labels = on; invalidate(); });
  bindToggle('grid-toggle', on => { state.grid = on; invalidate(); });
  bindToggle('serif-toggle', (on, toggle) => {
    state.serif = on;
    toggle.setAttribute('aria-busy', 'false');
    if (state.serif) {
      setText('live-status', 'Preparing measured glyphs…');
      prepareSerif();
    }
    invalidate();
  });
  listen('source-earth', 'click', () => setSource('earth'));
  listen('source-synthetic', 'click', () => setSource('synthetic'));
  listen('debug-toggle', 'click', () => toggleDebug());
  listen('debug-close', 'click', () => { toggleDebug(false); $('debug-toggle')?.focus(); });
  for (const name of ['about', 'help']) {
    const dialog = $(`${name}-dialog`);
    if (!dialog) continue;
    $(`${name}-open`).addEventListener('click', () => dialog.showModal());
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
  }
  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) setRotation(false); invalidate(); });
  document.addEventListener('visibilitychange', seenChanged);
  // Scrolled out of view (the atlas's cards lie below the globe).
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(entries => {
      onScreen = entries[entries.length - 1].isIntersecting;
      seenChanged();
      // A resize under a field note can bring a globe that was scrolled away
      // into view, its canvas cleared and the loop still paused by the note.
      if (onScreen && blankUnderNote) paintUnderNote();
    }, { threshold: 0.02 }).observe($('globe-stage'));
  }
  // Under the atlas's field guide (an opaque full-page reader, js/reader.js)
  // or its field-note dialog (js/dialog.js). Neither announces itself, so
  // their open state is watched where it lives: a body class and `open`.
  const note = $('place-dialog');
  const cover = () => { covered = document.body.classList.contains('is-reading') || Boolean(note?.open); seenChanged(); };
  if (typeof MutationObserver === 'function' && (note || $('reader'))) {
    const watch = new MutationObserver(cover);
    watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    if (note) watch.observe(note, { attributes: true, attributeFilter: ['open'] });
    cover();
  }
}
/** One frame for a globe whose canvas a resize cleared while a field note
 * holds the loop still. Off screen it waits until the stage is seen again. */
function paintUnderNote() {
  if (!ready || !active || document.hidden || !$('place-dialog')?.open) { blankUnderNote = false; return; }
  if (!onScreen) return;
  blankUnderNote = false;
  paint(performance.now());
}
function seenChanged() {
  const seen = !unseen();
  if (seen === wasSeen) return;
  wasSeen = seen;
  if (seen) resume();
  else { cancelAnimationFrame(frameId); frameId = 0; clearTimeout(oceanTimer); oceanTimer = 0; }
}
function resume() {
  // The page may have scrolled or reflowed under the floating controls.
  measureExclusions?.();
  lastTime = 0; metricTime = performance.now(); renderedFrames = 0; projectionSum = 0; renderSum = 0; labelSum = 0;
  invalidate();
}
/** Show or hide the globe without tearing it down: a hidden globe draws nothing. */
function setActive(next) {
  active = next;
  if (!active) { placeLayer?.hide(); pointers.clear(); }
  seenChanged();
}
/** Measure country names a few at a time, in idle time or at the latest
 * every 100 ms, about 4 ms a slice. Until the last one is in, the renderer
 * draws the names it has (namesPending). */
function prepareNamesWhenIdle(countries) {
  const idle = typeof requestIdleCallback === 'function' ? callback => requestIdleCallback(callback, { timeout: 100 }) : callback => setTimeout(callback, 0);
  let next = 0;
  renderer.namesPending = true;
  const slice = () => {
    const start = performance.now();
    do { renderer.prepareLabels(countries.slice(next, next + 3)); next += 3; }
    while (next < countries.length && performance.now() - start < 4);
    if (next < countries.length) idle(slice);
    else renderer.namesPending = false;
    if (level.labels) invalidate();
  };
  idle(slice);
}
/** The atlas's globe without its map data: one calm sentence, a way to try
 * again and the way back to the flat map. Resolves with the geography once a
 * retry succeeds; the cause goes to the console, not into the sentence. */
function retryGeography(error) {
  console.warn('The globe geography did not load:', error);
  const notice = $('data-error'), retry = document.createElement('button'), flat = document.createElement('a');
  retry.type = 'button';
  retry.className = 'map-btn';
  retry.textContent = 'Try again';
  flat.href = '#/';
  flat.textContent = 'flat map';
  notice.replaceChildren('The globe’s map data could not load. ', retry, ' or go back to the ', flat, '.');
  $('loading').hidden = true;
  notice.hidden = false;
  return new Promise(resolve => retry.addEventListener('click', async () => {
    retry.disabled = true;
    retry.textContent = 'Trying again…';
    try {
      const loaded = await loadGeography();
      if (document.activeElement === retry) $('globe').focus({ preventScroll: true });
      notice.hidden = true;
      notice.replaceChildren();
      resolve(loaded);
    } catch (again) {
      console.warn('The globe geography did not load:', again);
      retry.disabled = false;
      retry.textContent = 'Try again';
    }
  }));
}
/**
 * Start the globe in the current document. The globe page calls it on load;
 * the atlas calls it when its globe view first opens, passing `embedded`:
 * place links then stay on the page and only `#/globe/place/<id>` steers the
 * camera (`#/place/<id>` belongs to the atlas field-note dialog).
 */
async function main({ embedded = false } = {}) {
  const hashPrefix = embedded ? '#/globe/place/' : '#/place/';
  embeddedMode = embedded;
  const roles = readFontRoles(document, ['globe-label', 'map-label', 'hover-card', 'native-name', 'hover-name', 'hover-loc', 'hover-cta']);
  if (!roles['globe-label']) throw new Error('The globe-label font role is missing.');
  renderer = new TextRenderer($('globe'), $('country-labels'), {
    label: roles['globe-label'], mono: readFontFamily(document, '--font-mono'), serif: readMapStoryFamily(document)
  }, { continents: readContinentColors(document, CONTINENTS) });
  placeLayer = new PlaceLayer($('globe-stage'), $('globe-markers'), places, roles,
    readCategoryColors(document, window.ATLAS_DATA.categories), {
      standalone: document.documentElement.hasAttribute('data-standalone'), onInspect: () => setRotation(false),
      placeHref: embedded ? id => `#/place/${encodeURIComponent(id)}` : undefined,
      spacedText: renderer.nativeSpacing,
      // On a stage with no room for a place card clear of its ring (a phone's),
      // the globe turns until the ring has risen `lift` pixels: near the
      // centre of the view a pixel is (distance - 1) / focal radians.
      onCrowded: lift => {
        const degrees = lift * (state.distance - 1) / renderer.viewport.focal * 180 / Math.PI;
        state.latitude = clamp(state.latitude - degrees, -89, 89);
        invalidate();
      },
      // Crowded rings merge at planet scale; a merged ring zooms to its places.
      onCluster: embedded ? members => {
        setRotation(false);
        state.latitude = members.reduce((sum, place) => sum + place.latitude, 0) / members.length;
        state.longitude = members.reduce((sum, place) => sum + place.longitude, 0) / members.length;
        zoomTo(LEVELS[Math.min(level.index + 1, LEVELS.length - 1)].targetDistance);
        $('globe').focus({ preventScroll: true });
        setText('live-status', `Zoomed to ${members.map(place => place.name).join(', ')}.`);
        invalidate();
      } : null
    });
  renderer.places = placeLayer;
  routeToNearest($('globe-markers'), '.globe-marker');
  // Inside the atlas, the search box and category chips dim globe dots too.
  if (embedded) {
    // The atlas floats its switch, filter readout and control bar over the
    // stage (not on phones): names keep clear of them. Measured on resize and
    // when they change, never in a frame.
    const stageEl = $('globe-stage');
    // Everything that floats over the stage: the control bars, and on the
    // full-screen globe the header's brand and search and the corner legend.
    const floating = () => [...document.querySelectorAll('.globe-controls, .view-tools, #atlas-filter, .site-header .brand, .site-header .search, .atlas-foot')];
    // Only a rectangle that moved asks for a new frame, and an unseen globe
    // is measured when it is seen again (resume).
    let measured = '';
    measureExclusions = () => {
      if (unseen()) return;
      const base = stageEl.getBoundingClientRect();
      const zones = floating().filter(el => !el.hidden && el.getClientRects().length).map(el => el.getBoundingClientRect())
        .filter(r => r.width && r.right > base.left && r.left < base.right && r.bottom > base.top && r.top < base.bottom)
        .map(r => ({ x: r.left - base.left - 6, y: r.top - base.top - 6, width: r.width + 12, height: r.height + 12 }));
      const key = JSON.stringify(zones);
      if (key === measured) return;
      measured = key;
      renderer.exclusions = zones;
      invalidate();
    };
    if (typeof ResizeObserver === 'function') {
      const watch = new ResizeObserver(() => requestAnimationFrame(measureExclusions));
      watch.observe(stageEl);
      for (const el of floating()) watch.observe(el);
    }
    window.addEventListener('atlas:filter', () => requestAnimationFrame(measureExclusions));
    window.addEventListener('atlas:view', event => { if (event.detail === 'globe') requestAnimationFrame(measureExclusions); });
    // The floating header stays put while the page scrolls under it. Names
    // move out of its way once the scroll comes to rest, not at every step:
    // a still globe is not redrawn all the way down the page.
    let scrollRest = 0;
    window.addEventListener('scroll', () => {
      clearTimeout(scrollRest);
      scrollRest = setTimeout(measureExclusions, 140);
    }, { passive: true });
    // The page's Pause motion is the one authority: it holds rotation (and the
    // ocean) still, disables Auto-rotate meanwhile, and Resume restores
    // whatever rotation intent the visitor had before pausing.
    // A page loaded paused still means to rotate once resumed.
    let rotateIntent = !reducedMotion.matches;
    const holdMotion = (paused, initial = false) => {
      const toggle = $('rotate-toggle');
      if (paused) { if (!initial) rotateIntent = state.autoRotate; setRotation(false); }
      else if (rotateIntent && !reducedMotion.matches) setRotation(true);
      if (toggle) {
        toggle.disabled = paused;
        toggle.title = paused ? 'All motion is paused — Resume all motion turns rotation back on' : 'Turn the globe on its own';
      }
      invalidate();
    };
    window.addEventListener('atlas:motion', event => holdMotion(Boolean(event.detail)));
    if (still() && !reducedMotion.matches) holdMotion(true, true);
    placeLayer.setFilter(window.ATLAS_VISIBLE || null);
    // A search whose matches all lie on the far side would leave the globe
    // looking empty: turn to the match nearest the current view instead.
    const turnToMatches = () => {
      const ids = window.ATLAS_VISIBLE;
      if (!active || !ids || !ids.size || ids.size === places.length || state.source !== 'earth') return;
      if (placeLayer.markers.some(marker => marker.visible && ids.has(marker.id))) return;
      const target = nearestPlace(state.latitude, state.longitude, places.filter(place => ids.has(place.id)));
      setRotation(false);
      state.latitude = target.latitude;
      state.longitude = target.longitude;
      setText('live-status', `Turned the globe to ${target.name}, the nearest match.`);
      invalidate();
    };
    window.addEventListener('atlas:visible', event => {
      placeLayer.setFilter(event.detail); invalidate();
      requestAnimationFrame(turnToMatches);
    });
    window.addEventListener('atlas:view', event => { if (event.detail === 'globe') requestAnimationFrame(turnToMatches); });
  }
  setupControls();
  const resize = (width, height) => {
    if (width <= 0 || height <= 0) return;
    renderer.resize(width, height, devicePixelRatio);
    renderer.prepareRuns(level);
    // On a large window every step of a drag-resize is another cell size and
    // another palette: measure only for the size the window comes to rest at
    // (the globe is mono in between), as the flat map does.
    clearTimeout(serifResize);
    serifResize = setTimeout(prepareSerif, 150);
    placeLayer.resize(width, height);
    invalidate();
    // Resizing clears the canvas, and a field note pauses the loop without
    // hiding the globe (it is a translucent sheet over part of the page):
    // repaint once here, or the rings would float over empty ground.
    blankUnderNote = true;
    paintUnderNote();
  };
  const observer = new ResizeObserver(entries => {
    const { width, height } = entries[0].contentRect;
    resize(width, height);
  });
  observer.observe($('globe-stage'));
  try { geography = await loadGeography(); }
  catch (error) {
    // An atlas of real places never shows an invented planet: it waits, with
    // a plain notice, until the map data loads. The globe page (a bench) keeps
    // its synthetic source and says so.
    if (embedded) geography = await retryGeography(error);
    else {
      setSource('synthetic');
      if ($('source-earth')) $('source-earth').disabled = true;
      $('data-error').textContent = `${error.message} Showing synthetic geography. Reload to retry loading Earth.`;
      $('data-error').hidden = false;
    }
  }
  // Country names show only at Countries detail, and measuring all of them
  // is the longest task of opening the globe. The atlas's globe opens at
  // Planet detail, so there it starts turning first and measures the names in
  // idle slices; a link to a place opens at Countries and measures them now,
  // as the globe page always does.
  const countries = geography ? geography.labels() : syntheticGeography.labels();
  if (embedded && !parsePlaceHash(location.hash, hashPrefix)) prepareNamesWhenIdle(countries);
  else renderer.prepareLabels(countries);
  const stageSize = $('globe-stage').getBoundingClientRect();
  resize(stageSize.width, stageSize.height);
  $('loading').hidden = true;
  setRotation(state.autoRotate);
  zoomTo(state.distance);
  updateLOD(level);
  // Read-only instrumentation for manual profiling and end-to-end verification;
  // rowRuns(false) repaints cell by cell so a check can compare the two paths.
  window.EARTHXT_DEBUG = Object.freeze({ rowRuns: enabled => { renderer.rowRuns = Boolean(enabled) && renderer.nativeSpacing; invalidate(); },
    snapshot: ({ includeGeometry = false } = {}) => ({ ...state, lod: level.index, lodId: level.id,
    serifPalette: renderer.paletteSnapshot(level),
    ...renderer.metrics, ...placeLayer.snapshot(), fps, averageProjection, averageRender, averageLabels, frameNumber, loadedBytes: geography?.loadedBytes ?? 0,
    ...(includeGeometry ? renderer.labelSnapshot() : {}),
    countryCount: geography?.countries.length ?? 0, viewport: { ...renderer.viewport },
    reducedMotion: reducedMotion.matches, activePointers: pointers.size, ready: true }) });
  const openHash = () => {
    const id = parsePlaceHash(location.hash, hashPrefix);
    const place = places.find(item => item.id === id);
    if (!place || !geography) return;
    setRotation(false);
    setSource('earth');
    state.latitude = place.latitude;
    state.longitude = place.longitude;
    state.distance = LEVELS[2].targetDistance;
    zoomTo(state.distance);
    updateLOD(LEVELS[2]);
    renderer.draw(state, level, geography, { labels: state.labels, places: true, grid: state.grid, serif: state.serif });
    placeLayer.show(id);
    invalidate();
  };
  window.addEventListener('hashchange', openHash);
  openHash();
  updateMetrics();
  ready = true;
  seenChanged();
}
export function mountGlobe(options) {
  return main(options).then(() => ({ setActive }), error => {
    setText('loading', `The globe could not start: ${error.message} Please reload in a browser with Canvas 2D support.`);
    throw error;
  });
}
// The globe page starts itself; the atlas mounts it on demand (js/views.js).
if (!document.getElementById('text-atlas')) mountGlobe().catch(() => {});
