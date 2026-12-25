/* Cooperative gestures for the hero map. The map sits in the page's scroll
   path, so a plain wheel turn always scrolls the page and zooming takes
   Ctrl/⌘ (or the + and − buttons and keys). A blocked attempt shows a brief
   hint over whichever projection is showing.

   The hint is advice, not an alarm: most plain wheel turns over the map are a
   reader scrolling on to the list, not a failed zoom. So it is shown twice a
   session at most (counted here and mirrored in sessionStorage, so a reload
   does not start over), and only while the map is still at the top of what
   the window shows — a reader who is already leaving it is not told how to
   zoom it. */
const hint = typeof document !== "undefined" ? document.getElementById("gesture-hint") : null;
let timer = 0;

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");

const HINT_LIMIT = 2, HINT_KEY = "atlas:zoom-hint";
let hintsShown = 0;
try { hintsShown = Number(sessionStorage.getItem(HINT_KEY)) || 0; } catch (e) { /* private mode */ }

// Has the map this wheel turned over already been scrolled partly away?
function leaving(surface) {
  const el = surface && typeof surface.closest === "function"
    ? surface.closest(".map-viewport") || surface : null;
  return !!el && el.getBoundingClientRect().top < -40;
}

/** True when this wheel event should zoom the map. `surface` is the element
    the wheel turned over (the flat stage or the globe canvas). */
export function wheelZooms(event, surface) {
  if (!hint) return true; // pages without the hint (the globe bench) keep plain wheel zoom
  if (event.ctrlKey || event.metaKey) return true;
  // One hint per gesture: a wheel turn is a burst of events, and the ones
  // that arrive while the hint is still up neither restart nor recount it.
  if (hint.hidden && hintsShown < HINT_LIMIT && !leaving(surface)) {
    hintsShown++;
    try { sessionStorage.setItem(HINT_KEY, String(hintsShown)); } catch (e) { /* private mode */ }
    show(`Hold ${mac ? "⌘" : "Ctrl"} while scrolling to zoom — or use + and −`);
  }
  return false;
}

/** Show a line in the transient pill over the map, for `ms` milliseconds. */
export function show(text, ms = 1600) {
  if (!hint) return;
  hint.textContent = text;
  hint.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { hint.hidden = true; }, ms);
}
