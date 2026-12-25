# Atlas of the Curious

**Live site: [charzihan.github.io/atlas-of-the-curious](https://charzihan.github.io/atlas-of-the-curious/)**

A hand-curated atlas of 40 extraordinary places on Earth: salt mirrors, sunken island seas, singing dunes, blue ice caves and carved cities. The world is drawn entirely in text characters.

It is a static site: the pages need no build step to be served, and they make no third-party requests. The one runtime library, [`@chenglou/pretext`](https://github.com/chenglou/pretext), is vendored for reflow-free text measurement.

## What's in it

- **Two views of the world.** Switch between them at the top right of the map.
  - **Flat:** a character map with real coastlines, relief, mountains and the great rivers, under drifting ASCII clouds and over a living sea. Place names are routed through open water.
  - **Globe:** a turning text globe (`#/globe`) with countries, relief, shelf seas and rivers.

  On wide screens (1100px and up) either view fills the window.
- **40 places in 7 categories.** Each has a story, a field note, the best time to visit, the nearest city, and its name in the local script.
- **Typeset reading.**
  - A detail dialog laid out as an editorial spread, with justified columns.
  - A paginated field guide ("Read as a book") that prints exactly as shown on screen.
  - A private notebook for each place, stored only in your browser.
- **Search and filters.** Live search that ignores accents and also matches native names and categories, category chips and sorting. A daily pick, "Surprise me", and "Locate me".
- **Everything has an address.** The URL always reflects the search, the filters, the view, and the open note or book page, and each has its own tab title.
- **Works offline.** A service worker stores the flat atlas on the first visit, then the globe, the share pages and the credits in the background, and the site can be installed as an app. With the browser's data saver on there is no background fetch: those parts are stored when they are first opened.

## Run it locally

Needs Node 22 or newer (`.node-version` names the version CI uses) and pnpm:

```sh
pnpm install   # also copies the pinned pretext into vendor/ (a no-op unless the pin changed)
pnpm start     # http://localhost:8000
```

`node server.mjs 8000 /atlas-of-the-curious/` serves the site below that path, as GitHub Pages does. Any static server works. It has to be served over HTTP, though: opened from disk (`file://`), browsers block the ES modules, so the cards appear but the map, the globe, the dialog and the reader do not.

## Rebuilding generated assets

Generated files are committed. Rebuild them only when their inputs change; `pnpm check:generated` says whether the generated pages, `sw.js` and the vendored library still match their inputs.

| Command | What it does |
| --- | --- |
| `pnpm build` | Validate the dataset, then regenerate `places/`, `credits/`, `sitemap.xml` and `404.html`, then the precache lists and the cache name in `sw.js`. Run it after editing `js/data.js` or any shipped file, and commit everything it changed. |
| `pnpm build-sw` | Only the last step: rewrite the generated block of `sw.js`. `pnpm check-sw` reports whether it is current. |
| `pnpm build-icons` | Render the PNG icons from `img/icon.svg`. Needs the Playwright Chromium. |
| `pnpm build-map` | Rasterize the flat map (`js/landmap.js`) from Natural Earth 1:110m countries plus the globe's relief and rivers (`earthxt/data/world.bin`). Run it after `pnpm build:earthxt-data`, and after adding a place in a country the atlas did not have. **Not runnable from a fresh clone:** it reads `data/world-110m-countries.geojson`, which is git-ignored and which no script downloads. That file is Natural Earth's `ne_110m_admin_0_countries.geojson`, saved under that name. |
| `pnpm fetch:earthxt-sources` then `pnpm build:earthxt-data` | Download and rebuild the globe's countries, relief and rivers. See [`earthxt/data/README.md`](earthxt/data/README.md). |
| `pnpm vendor` | Re-vendor pretext after an upgrade. |

## Tests

Without a browser, from a fresh clone after `pnpm install`:

| Command | What it checks |
| --- | --- |
| `pnpm check` | Everything in this table, in order. Under ten seconds. |
| `node scripts/validate-data.mjs` | The dataset: required fields, ids, coordinates, colours shared with the CSS, a country outline for every place, and the place counts written into `index.html`. |
| `pnpm test` | Unit tests (Node's test runner): the globe engine, packaging, the service worker's precache list, the flat map's baked relief, the map-reading and cloud geometry. Writes `dist/` and `earthxt-standalone.html`, both git-ignored. Two tests that rebuild the committed geography byte for byte skip unless the git-ignored sources in `data/` are present. |
| `node scripts/checks/clouds.mjs` | The cloud generator's geometry, with four sample clouds printed. |
| `pnpm check:generated` | `places/`, `credits/`, `sitemap.xml`, `404.html`, `sw.js` and `vendor/pretext/` match what their generators produce. Leaves the tree as it found it. |

In headless Chromium (Playwright; install it once with `pnpm exec playwright install --with-deps chromium`):

| Command | What it checks | Takes |
| --- | --- | --- |
| `pnpm validate` | The dataset checks, then text overflow and line breaks with a real font engine. Without a browser the second half is skipped with a warning; `node scripts/check-text.mjs --strict` makes that an error. | 15 s |
| `pnpm smoke:shell` | URL state (shared `?cat=`, `?q=`, `?sort=` links, place and reader hashes, broken links) and the full-screen layout at 1280px and 1099px. Checks listed as pending in the script describe fixes that are not merged yet; `--strict` enforces them. | 30 s |
| `pnpm smoke:nav` | The flat map and the globe on one page: the switch, Back, deep links, the shared filter. | 1 min |
| `pnpm smoke:earthxt` | The globe: all detail levels, input, Serif mode, the standalone file. Builds `dist/` first. | 1 min |
| `pnpm smoke` | The atlas: no console errors, no label overlaps, card layout, the dialog, the reader and the notebook, the sea, stories set into countries, the clouds, an offline reload. Run it after layout, font or map changes. | 12 min |

Things to know about the browser suites:

- **Screenshots go to `test-results/screenshots/`**, which is git-ignored. The committed pictures in `docs/screenshots/` are only rewritten when you ask: `ATLAS_UPDATE_SCREENSHOTS=1 pnpm smoke`.
- **Frame-time budgets depend on the machine.** They measure main-thread CPU time per frame, not the interval between frames, so a slow compositor or a busy machine does not move them much, but a much slower processor will. `ATLAS_TIMING=report pnpm smoke` prints a missed budget as a warning instead of failing; `ATLAS_TIMING=off` does not judge them. Every other check is enforced in all three modes. CI runs with `report`.
- `scripts/checks/run-sea.mjs`, `run-clouds.mjs` and `run-map-art.mjs` run one part of `pnpm smoke` on its own, for a faster loop.
- A group of checks that throws is reported and the run goes on to the next group, so one failure does not hide the rest.

`.github/workflows/ci.yml` runs `pnpm check` and then the browser suites on every pull request and push to `main`.

## Adding a place

1. Add the entry to `js/data.js`. Source every number, and make the tagline, the story and the field note agree with each other; [`docs/data-sources.md`](docs/data-sources.md) records where the figures come from. The `id` is lowercase letters and digits joined by hyphens; it becomes the URL (`#/place/<id>`, `places/<id>/`).
2. Run `pnpm build`. It validates the dataset and regenerates the static pages and `sw.js`. The validator stops on anything the steps below would otherwise leave you to find.
3. If it reports **no outline** for the country, the place is in a country the atlas did not have, and "Read on the map" has no shape to set the story in. Run `pnpm build-map` (see the precondition above). If Natural Earth spells the country differently, add the spelling to `OUTLINE_ALIASES` in `scripts/build-map.mjs` first.
4. If it reports a **place count** in `index.html`, edit the lines it names: the title, the descriptions and the visible copy state the size of the set.
5. Update the tests that state it too. `grep -rnw 40 test scripts` finds them: the page title in `test/earthxt/nav.test.mjs` and `scripts/earthxt/smoke-nav.mjs`, and counts in `test/earthxt/standalone.test.mjs`, `scripts/earthxt/smoke.mjs`, `scripts/checks/reader.mjs` and `scripts/checks/sea.mjs`. Two thresholds are tuned to the current set and may need a nudge: `MIN_LABELS` in `scripts/smoke.mjs` and `MIN_SILHOUETTES` in `scripts/checks/map-art.mjs`.
6. Run `pnpm build` again if you edited anything after step 2, and commit what it wrote with the data: `places/`, `sitemap.xml`, `404.html` and `sw.js`. The cache name in `sw.js` follows the shipped files, which is what moves returning visitors to the new dataset; never edit that block by hand.
7. Run `pnpm check`, then `pnpm validate` and `pnpm smoke`.

## Deploying

The site is fully static, so any host works: GitHub Pages (the live site), Netlify, or plain nginx.

Run `pnpm build` first and commit everything it changed (`places/`, `credits/`, `sitemap.xml`, `404.html`, `sw.js`). The public address is written once, in `site.json`; to move the site, change it there and in the literal URLs in the `<head>` of `index.html`, then run `pnpm build`. The live site is GitHub Pages serving this branch as it is, so everything committed is published, including `scripts/`, `test/` and `docs/`. On another host, `data/`, `node_modules/`, `scripts/`, `test/` and `docs/` can be left out; they are development-only.

## Project layout

```
index.html, css/, js/   the atlas: data (js/data.js), flat map, grid, dialog, reader
earthxt/                the globe engine (see earthxt/README.md)
places/<id>/, credits/  generated share pages and the credits page
404.html, sitemap.xml   generated with them
site.json               the public URL, read by the generators
vendor/pretext/         vendored text-measurement library
img/                    the app icon and the link-preview image
manifest.webmanifest    install metadata
sw.js                   offline cache (its file lists and cache name are generated)
server.mjs              the local static server behind pnpm start
scripts/, test/         builders, validation, unit tests and browser checks
docs/                   history: the original roadmap, a handoff note, screenshots
.github/workflows/      CI
```

## Security and privacy

- A strict Content-Security-Policy: same-origin scripts and styles only, no inline code, no `eval`. The one inline block, the JSON-LD on each share page, is data that browsers do not execute.
- All data is rendered with DOM APIs, never HTML strings.
- No cookies, analytics or third-party requests.
- Notes never leave the visitor's browser.

## Data and credits

- **Countries, coastlines and rivers:** [Natural Earth](https://www.naturalearthdata.com/), public domain.
- **Relief:** [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) and the [Copernicus GLO-90 DEM](https://registry.opendata.aws/copernicus-dem/). The full required attribution is in [`earthxt/data/README.md`](earthxt/data/README.md).
- **Text measurement:** [`@chenglou/pretext`](https://github.com/chenglou/pretext), MIT licence.

More background: [`earthxt/README.md`](earthxt/README.md) covers the globe. [`docs/`](docs/) holds the original development roadmap and a handoff note from September 2026; both are kept as history and describe the project as it was then.
