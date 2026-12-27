/* Atlas of the Curious — static pages generated from the dataset
   - places/<id>/index.html, one per place, so that https://<host>/places/<id>/
     is a real, indexable URL (its own <title>, description, canonical link and
     share card) instead of only a #/place/<id> fragment of the main page.
     Each links into the atlas (the same place on the flat map and on the
     globe) and to its neighbours in the dataset.
   - places/index.html, the plain list of all of them by category: what a
     crawler, a reader without scripts, or someone trimming a URL lands on.
   - credits/index.html, the data attribution and licences (the page itself
     is in scripts/build-credits.mjs).
   - sitemap.xml, the absolute addresses of all of the above.
   - 404.html, which GitHub Pages serves for any missing path of the project.

   The content is written into the HTML at BUILD time from js/data.js — there is
   no runtime interpolation, so the strict CSP on these pages stays intact.
   All values are escaped and only ever inserted as static text. Absolute URLs
   come from site.json through scripts/page-shell.mjs.

   Run: pnpm build-pages  (or: node scripts/build-place-pages.mjs)
   test/earthxt/site.test.mjs fails while the committed files are stale. */
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// dirForLang is the same helper the page itself uses for a name whose script
// has no strong RTL run to read levels from.
import { dirForLang } from "../js/text.js";
import { root, site, abs, esc, head, back, foot } from "./page-shell.mjs";
import { creditsPage } from "./build-credits.mjs";
import { countriesOf } from "./validate-data.mjs";

function load() {
  const src = readFileSync(path.join(root, "js", "data.js"), "utf8");
  const win = {};
  new Function("window", src)(win);
  return win.ATLAS_DATA;
}

// The name in its own language and script, under the H1. Printed only when it
// is genuinely a second name, and carrying its own `lang` and `dir` (an
// Arabic, Hebrew, Persian or Urdu tag runs right to left).
function nativeBlock(p) {
  const text = String(p.nativeName || "");
  if (!text || text === p.name) return "";
  const lang = String(p.nativeLang || "");
  const dir = dirForLang(lang);
  return `\n        <p class="native"${lang ? ` lang="${esc(lang)}"` : ""} dir="${dir}">${esc(text)}</p>`;
}

// The share-card and search-result text: the tagline, then as much of the
// story's first sentence as fits in 155 characters, cut between words.
export function describe(p) {
  const first = (String(p.story).match(/^.*?[.!?](?=\s|$)/) || [p.story])[0];
  const full = `${p.tagline} ${first}`;
  if (full.length <= 155) return full;
  return full.slice(0, 155).replace(/\s+\S*$/, "").replace(/[,;:—–-]+$/, "") + "…";
}

// The same parser as the atlas page (js/app.js parseCoords): "19.917° S,
// 67.846° W" as signed decimal degrees.
export function coordinates(p) {
  const m = /(-?\d+(?:\.\d+)?)\s*°?\s*([NSns])[\s,]+(-?\d+(?:\.\d+)?)\s*°?\s*([EWew])/.exec(p.coordinates || "");
  if (!m) throw new Error(`build-place-pages: cannot read the coordinates of ${p.id}`);
  return { latitude: m[1] * (m[2].toUpperCase() === "S" ? -1 : 1), longitude: m[3] * (m[4].toUpperCase() === "W" ? -1 : 1) };
}

// schema.org data for a place page: the place itself and where the page sits.
function structured(p) {
  const url = abs(`places/${p.id}/`);
  const crumb = (position, name, item) => ({ "@type": "ListItem", position, name, item });
  // One Country per country: "Egypt / Libya" is two, "Malaysia (Borneo)" is Malaysia.
  const countries = countriesOf(p.country).map((name) => ({ "@type": "Country", name }));
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TouristAttraction",
        "@id": `${url}#place`,
        name: p.name,
        ...(p.nativeName && p.nativeName !== p.name ? { alternateName: p.nativeName } : {}),
        description: p.tagline,
        url,
        geo: { "@type": "GeoCoordinates", ...coordinates(p) },
        containedInPlace: countries.length === 1 ? countries[0] : countries,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [crumb(1, site.name, abs()), crumb(2, "Places", abs("places/")), crumb(3, p.name, url)],
      },
    ],
  };
}

function pageFor(p, cat, prev, next, count) {
  const title = `${p.name}, ${p.country} — ${site.name}`;
  return `<!DOCTYPE html>
<html lang="en">
${head({ title, description: describe(p), path: `places/${p.id}/`, type: "article", script: "js/place.js", data: structured(p) })}
<body>
  <div class="wrap">
    ${back(`places/${p.id}/`)}
    <main>
    <p class="kicker">Hand-curated field note</p>
    <div class="head">
      <span class="symbol" data-category="${esc(p.category)}" aria-hidden="true">${esc(p.symbol)}</span>
      <div>
        <span class="badge" data-category="${esc(p.category)}">${esc(cat ? cat.label : "")}</span>
        <h1>${esc(p.name)}</h1>${nativeBlock(p)}
        <p class="loc">${esc(p.country)} &mdash; ${esc(p.region)}</p>
      </div>
    </div>
    <p class="tagline">${esc(p.tagline)}</p>
    <p class="story">${esc(p.story)}</p>
    <div class="fact">
      <span class="fact-label">Field note</span>
      <p>${esc(p.fact)}</p>
    </div>
    <div class="field-grid">
      <div class="field"><span>Best time to visit</span><em>${esc(p.bestTime)}</em></div>
      <div class="field"><span>Nearest town or city</span><em>${esc(p.nearestCity)}</em></div>
      <div class="field"><span>Approximate coordinates</span><em>${esc(p.coordinates)}</em></div>
    </div>
    <div class="actions">
      <a class="btn" href="../../#/place/${esc(p.id)}">Open in the atlas</a>
      <a class="btn" href="../../#/globe/place/${esc(p.id)}">See on the globe</a>
      <button class="btn" id="share" type="button">Copy link</button>
    </div>
    <nav class="more" aria-label="More places">
      <a href="../${esc(prev.id)}/"><span aria-hidden="true">&#8592;</span> ${esc(prev.name)}</a>
      <a href="../">All ${count} places</a>
      <a href="../${esc(next.id)}/">${esc(next.name)} <span aria-hidden="true">&#8594;</span></a>
    </nav>
    </main>
    ${foot(`places/${p.id}/`)}
  </div>
</body>
</html>
`;
}

// places/index.html: every place under its category, in dataset order.
function hubFor(data) {
  const count = data.places.length;
  const sections = data.categories.map((cat) => {
    const items = data.places.filter((p) => p.category === cat.id).map((p) => `
        <li>
          <a href="${esc(p.id)}/"><span class="mark" data-category="${esc(cat.id)}" aria-hidden="true">${esc(p.symbol)}</span> ${esc(p.name)}</a>
          <span class="where">${esc(p.country)}</span>
          <span class="line">${esc(p.tagline)}</span>
        </li>`).join("");
    return `
    <section aria-labelledby="cat-${esc(cat.id)}">
      <h2 class="badge" id="cat-${esc(cat.id)}" data-category="${esc(cat.id)}">${esc(cat.label)}</h2>
      <ul class="index">${items}
      </ul>
    </section>`;
  }).join("");
  return `<!DOCTYPE html>
<html lang="en">
${head({ title: `All ${count} places — ${site.name}`, path: "places/", script: "js/place.js",
    description: `The ${count} places of ${site.name} as plain pages, by category: each with its story, field note, best time to visit and coordinates.` })}
<body>
  <div class="wrap">
    ${back("places/")}
    <main>
    <p class="kicker">The index</p>
    <h1>All ${count} places</h1>
    <p class="tagline">Every field note as a plain page, for reading, linking and printing.</p>${sections}
    </main>
    ${foot("places/")}
  </div>
</body>
</html>
`;
}

// The absolute address of every page meant to be found. No lastmod or
// priority: nothing here knows them, and an invented value is worse than none.
function sitemapFor(data) {
  const urls = ["", "places/", ...data.places.map((p) => `places/${p.id}/`), "credits/"];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${esc(abs(url))}</loc></url>`).join("\n")}
</urlset>
`;
}

// 404.html. The host answers with it at the address that was asked for, so
// its links are written from the root and resolved by the <base> in its head.
function lostPage(data) {
  return `<!DOCTYPE html>
<html lang="en">
${head({ title: `Off the map — ${site.name}`, description: "Nothing is charted at this address.", anywhere: true })}
<body>
  <div class="wrap">
    <main>
    <p class="kicker">404 &middot; Not found</p>
    <h1>Off the map</h1>
    <p class="tagline">Nothing is charted at this address. It may be mistyped, or the page may have moved.</p>
    <div class="actions">
      <a class="btn" href="./">Open the atlas</a>
      <a class="btn" href="places/">All ${data.places.length} places</a>
    </div>
    </main>
    ${foot()}
  </div>
</body>
</html>
`;
}

// Every generated file, by its path below the repository root.
export function build(data = load()) {
  const byId = new Map(data.categories.map((c) => [c.id, c]));
  const files = new Map(), n = data.places.length;
  data.places.forEach((p, i) => {
    files.set(`places/${p.id}/index.html`, pageFor(p, byId.get(p.category), data.places[(i + n - 1) % n], data.places[(i + 1) % n], n));
  });
  files.set("places/index.html", hubFor(data));
  files.set("credits/index.html", creditsPage());
  files.set("sitemap.xml", sitemapFor(data));
  files.set("404.html", lostPage(data));
  return files;
}

function main() {
  const files = build();
  // places/ holds nothing but generated pages: start it clean, so a place
  // removed from the dataset loses its page.
  rmSync(path.join(root, "places"), { recursive: true, force: true });
  for (const [file, text] of files) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text, "utf8");
  }
  console.log(`wrote ${files.size} files: ${files.size - 4} place pages, places/index.html, credits/index.html, sitemap.xml and 404.html`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
