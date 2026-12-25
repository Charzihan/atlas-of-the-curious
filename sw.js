/* Atlas of the Curious — service worker
   Caches same-origin static assets so the atlas keeps working after the
   first visit, even fully offline. The site's CSP already forbids any
   non-same-origin requests, so the cache never pulls in third-party code and
   stays small and safe.

   Strategy:
   - Navigations: network-first (fresh content wins), cache as offline fallback.
     A page is stored under its path alone (no query string, "index.html"
     folded into its directory), so searches and filters never add entries.
   - Everything else: cache-first, falling back to network and caching the
     result so repeated visits are instant.
   - Only a complete same-origin answer is ever stored (status 200-299, not a
     redirect): an error page served during a deploy or an outage is passed
     on to the page but can neither be replayed later nor replace a good copy.
   - Every copy that enters the cache is fetched past the browser's HTTP cache
     (GitHub Pages lets browsers keep files for 10 minutes), so a visit just
     after a deploy cannot pin the previous release's files in the new cache.
   - Cache Storage belongs to the whole origin (every project of a
     <user>.github.io account), not to this worker's scope: the worker reads
     and writes its own cache only, and on activation deletes only caches
     whose name starts with PREFIX. Keep PREFIX stable, or caches of earlier
     releases would be orphaned instead of deleted.
   - CORE paths are relative to the worker's scope, so the site works from a
     subpath such as https://<user>.github.io/atlas-of-the-curious/. */
const PREFIX = "atlas-of-the-curious-";
const CACHE = PREFIX + "v19";
const CORE = [
  "/",
  "/css/style.css",
  "/css/fonts.css",
  "/css/tokens.css",
  "/css/globe.css",
  "/js/views.js",
  "/js/gesture-hint.js",
  "/js/nearest-target.js",
  "/earthxt/redirect.js",
  "/earthxt/",
  "/earthxt/styles.css",
  "/earthxt/app.js",
  "/earthxt/geometry.js",
  "/earthxt/geography.js",
  "/earthxt/lod.js",
  "/earthxt/renderer.js",
  "/earthxt/ink-palette.js",
  "/earthxt/places.js",
  "/earthxt/place-layer.js",
  "/earthxt/data/world.bin",
  "/earthxt/data/world.json",
  "/css/place.css",
  "/js/data.js",
  "/js/landmap.js",
  "/js/text.js",
  "/js/text-route.js",
  "/js/labels.js",
  "/js/hover-card.js",
  "/js/category-colors.js",
  "/js/sea.js",
  "/js/clouds.js",
  "/js/currents.js",
  "/js/map-art.js",
  "/js/text-worker.js",
  "/js/justify.js",
  "/js/dialog.js",
  "/js/notebook.js",
  "/js/reader.js",
  "/js/app.js",
  "/js/map.js",
  "/js/place.js",
  "/vendor/pretext/layout.js",
  "/vendor/pretext/analysis.js",
  "/vendor/pretext/bidi.js",
  "/vendor/pretext/generated/bidi-data.js",
  "/vendor/pretext/line-break.js",
  "/vendor/pretext/line-text.js",
  "/vendor/pretext/measurement.js",
  "/vendor/pretext/rich-inline.js",
  "/manifest.webmanifest",
  "/img/icon.svg",
  "/img/og-cover.png"
];

// The deployment root: "/" locally, "/atlas-of-the-curious/" on GitHub Pages.
const scope = () => new URL(self.registration ? self.registration.scope : self.location.origin + "/");
const scoped = (path) => new URL(path.replace(/^\//, ""), scope()).href;
const fresh = (url) => new Request(url, { cache: "no-cache" });
// A request's path below the deployment root, with a leading slash.
const below = (url) => "/" + url.pathname.slice(scope().pathname.length);
// The one key a page is stored under: no query string, no fragment, and
// ".../index.html" folded into ".../", the form CORE lists.
const pageKey = (url) => url.origin + url.pathname.replace(/\/index\.html$/, "/");
// Only a complete answer from this site may enter the cache.
const storable = (res) => res.ok && res.type === "basic" && !res.redirected;
const store = (key, res) => {
  if (!storable(res)) return;
  const copy = res.clone();
  caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
};
const cached = (key) => caches.open(CACHE).then((c) => c.match(key));

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(async (c) => {
        const requests = CORE.map((path) => fresh(scoped(path)));
        try {
          await c.addAll(requests);
        } catch (_) {
          // addAll is atomic: one missing asset (e.g. a generated image not yet
          // built) would fail the whole install. Cache whatever exists instead,
          // so the offline cache still works.
          await Promise.all(requests.map((r) => c.add(r).catch(() => {})));
        }
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// What an offline navigation gets when its own page is not in the cache. The
// atlas page uses relative asset URLs, so it is only ever served at the
// deployment root: any other address is redirected to a URL that works.
function offlineFallback(url) {
  const path = below(url);
  // The globe page resolves its assets from /earthxt/, at any path below it.
  if (path.startsWith("/earthxt/")) return cached(scoped("/earthxt/"));
  // A share page that was never stored: open the same place in the atlas.
  const place = path.match(/^\/places\/([a-z0-9-]+)\/(?:index\.html)?$/);
  return Response.redirect(scoped(place ? "/#/place/" + place[1] : "/"));
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return; // cache only idempotent requests
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch external origins

  if (req.mode === "navigate") {
    // Network-first so updated content is served, cache only when offline.
    const key = pageKey(url);
    e.respondWith(
      fetch(req)
        .then((res) => {
          store(key, res);
          return res;
        })
        .catch(() => cached(key).then((hit) => hit || (key === scoped("/") ? Response.error() : offlineFallback(url))))
    );
  } else {
    // Cache-first for static assets.
    e.respondWith(
      cached(req).then(
        (hit) =>
          hit ||
          fetch(fresh(req)).then((res) => {
            store(req, res);
            return res;
          })
      )
    );
  }
});
