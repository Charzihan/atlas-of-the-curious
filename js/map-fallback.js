/* What the hero says when the flat map cannot be drawn.

   js/map.js is one module at the end of a chain — the dataset, the baked land
   grid, js/text.js, the vendored pretext kernel — and if any link of it fails
   to load the hero used to be an empty dark panel with working-looking
   controls around it and no word of explanation. This module has no imports,
   so it survives every one of those failures:

     - js/map.js imports showMapUnavailable() and calls it when it evaluated
       but had nothing to draw from (no places, no land grid);
     - loaded by its own <script type="module"> tag it also checks, once the
       window has loaded, whether js/map.js evaluated at all. Module scripts
       run before `load`, so by then the map has either published its debug
       surface or failed for good: no timer, and no false alarm on a slow
       device.

   One calm line, created here rather than in the markup so a working page
   never carries it. CSP-safe: a class and textContent, nothing inline. */

export const MAP_UNAVAILABLE_TEXT =
  "The map could not be drawn. Reload the page to try again.";

export function showMapUnavailable(doc) {
  const d = doc || document;
  const viewport = d.querySelector("#text-atlas .map-viewport");
  if (!viewport) return null;
  let note = viewport.querySelector(".map-fallback");
  if (note) return note;
  note = d.createElement("p");
  note.className = "map-fallback";
  note.setAttribute("role", "status");
  note.textContent = MAP_UNAVAILABLE_TEXT;
  viewport.appendChild(note);
  return note;
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  const check = () => { if (!window.ATLAS_MAP_DEBUG) showMapUnavailable(); };
  if (document.readyState === "complete") check();
  else window.addEventListener("load", check, { once: true });
}
