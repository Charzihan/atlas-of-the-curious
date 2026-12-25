/* Atlas of the Curious — dataset validation
   Loads js/data.js the same way the browser does (a `window` shim) and checks
   the invariants the app and the Text Atlas rely on:
     - place ids are unique, non-empty and in the form the globe's router
       accepts (earthxt/places.js)
     - every place references a known category
     - required text fields are present and non-empty
     - coordinates parse with the SAME regex the map uses, and fall in range
     - every country a place names has an outline in js/landmap.js, which is
       what "Read on the map" draws the story into
     - every place count written into index.html is the size of the dataset
   Run: pnpm validate  (or: node scripts/validate-data.mjs)
   Exits non-zero on any error so it can gate a CI step. */
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
// The very same helpers the browser uses (js/text.js is a module whose boot
// half is guarded on `document`), so the script a place is counted under here
// is the script the page reasons about.
import { scriptOfText, dirForLang } from "../js/text.js";

const root = fileURLToPath(new URL("..", import.meta.url));

// BCP 47, as much of it as this dataset needs: a 2-3 letter primary subtag
// followed by any number of script / region / variant subtags.
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

// The map (js/map.js) uses exactly this regex; a coordinate the validator
// accepts here is a coordinate that will project correctly on the map.
export const COORD_RE =
  /(-?\d+(?:\.\d+)?)\s*°?\s*([NSns])[\s,]+(-?\d+(?:\.\d+)?)\s*°?\s*([EWew])/;

// earthxt/places.js (parsePlaceHash) accepts exactly this in #/globe/place/<id>.
// An id outside it validates as a string and then fails silently as a link.
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const REQUIRED = [
  "id", "name", "country", "region", "category", "symbol",
  "tagline", "story", "fact", "coordinates", "bestTime", "nearestCity",
  // Phase 4: the name in the local language and script, and the tag that says
  // which language that is.
  "nativeName", "nativeLang"
];

function load() {
  const src = readFileSync(path.join(root, "js", "data.js"), "utf8");
  const win = {};
  new Function("window", src)(win);
  const data = win.ATLAS_DATA;
  if (!data || !Array.isArray(data.places) || !Array.isArray(data.categories)) {
    throw new Error("js/data.js did not define window.ATLAS_DATA");
  }
  return data;
}

function parseCoords(s) {
  const m = COORD_RE.exec(s || "");
  if (!m) return null;
  return {
    lat: m[1] * (m[2].toUpperCase() === "S" ? -1 : 1),
    lon: m[3] * (m[4].toUpperCase() === "W" ? -1 : 1)
  };
}

// Optional dataset accents are documentation only; CSS is authoritative.
export function validateCategoryColors(categories, css) {
  const tokens = new Map(Array.from(css.matchAll(/--category-([a-z-]+)\s*:\s*([^;{}]+);/g), match => [match[1], match[2].trim().toLowerCase()]));
  const errors = [];
  for (const category of categories) {
    const token = tokens.get(category.id);
    if (!token) errors.push(`category ${category.id}: missing CSS token --category-${category.id}`);
    if (Object.hasOwn(category, 'accent') && String(category.accent).trim().toLowerCase() !== token) {
      errors.push(`category ${category.id}: dataset accent ${category.accent} differs from CSS token ${token}`);
    }
  }
  return errors;
}

// The flat map bakes continent colours into js/landmap.js and the globe reads
// them from CSS, so the two views must agree colour for colour.
export function validateContinentColors(landmaps, css) {
  const errors = [];
  for (const [name, index] of Object.entries(landmaps.continents || {})) {
    const id = name.toLowerCase().replace(/\s+/g, '-');
    const token = new RegExp(`--continent-${id}\\s*:\\s*#([0-9a-f]{6})\\s*;`, 'i').exec(css);
    const baked = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(landmaps.palette[index] || '');
    if (!token) { errors.push(`continent ${name}: missing CSS token --continent-${id}`); continue; }
    const hex = baked && baked.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('');
    if (hex !== token[1].toLowerCase()) errors.push(`continent ${name}: js/landmap.js ${landmaps.palette[index]} differs from --continent-${id} #${token[1]}`);
  }
  return errors;
}

// "Read on the map" needs the country's polygon, which scripts/build-map.mjs
// bakes into js/landmap.js only for countries the dataset named when it ran.
// The lookup is the one js/map.js makes: alias, then Natural Earth's name.
export function validateOutlines(places, landmaps) {
  const errors = [];
  for (const place of places) {
    for (const part of String(place.country || "").split(" / ")) {
      const name = (landmaps.countryAliases || {})[part] || part;
      const code = (landmaps.countryNames || {})[name];
      if (!code || !(landmaps.outlines || {})[code]) {
        errors.push(
          `${place.name || place.id}: no outline for "${part}" in js/landmap.js — ` +
          "rerun pnpm build-map (README, \"Adding a place\"), or add a countryAliases " +
          "entry in scripts/build-map.mjs if Natural Earth spells the country differently"
        );
      }
    }
  }
  return errors;
}

// The size of the set is written into index.html's title, descriptions and
// visible copy by hand. Every such number has to be the dataset's.
const COUNT_PHRASES = [
  /\b(\d+) (?:of the most )?extraordinary places\b/g,
  /\b(\d+) marked (?:places|wonders)\b/g,
  /\bfrom all (\d+)\b/g
];
const COUNT_WORDS = ["thirty-eight", "thirty-nine", "forty", "forty-one", "forty-two",
  "forty-three", "forty-four", "forty-five", "forty-six", "forty-seven", "forty-eight",
  "forty-nine", "fifty"];
// The countries a place's `country` field names. The field is display text: it
// can name two ("Poland / Belarus") or carry a note ("Malaysia (Borneo)").
// Same reading as countryCount() in js/app.js, which writes the hero line.
export function countriesOf(country) {
  return String(country || "").replace(/\s*\([^)]*\)/g, "").split(/\s*\/\s*/).map((c) => c.trim()).filter(Boolean);
}

export function validateStatedCounts(html, count) {
  const errors = [];
  for (const re of COUNT_PHRASES) {
    for (const m of html.matchAll(re)) {
      if (Number(m[1]) !== count) {
        errors.push(`index.html says "${m[0]}" but the dataset has ${count} places`);
      }
    }
  }
  const spelled = COUNT_WORDS[count - 38];
  for (const m of html.matchAll(/\b(thirty|forty|fifty)(?:-[a-z]+)? (?:rings|places|wonders)\b/gi)) {
    const word = m[0].split(" ")[0].toLowerCase();
    if (word !== spelled) {
      errors.push(`index.html says "${m[0]}" but the dataset has ${count} places`);
    }
  }
  return errors;
}

function main() {
  const { categories, places } = load();
  const tokensCss = readFileSync(path.join(root, 'css', 'tokens.css'), 'utf8');
  const landmapSandbox = { window: {} };
  vm.runInNewContext(readFileSync(path.join(root, 'js', 'landmap.js'), 'utf8'), landmapSandbox);
  const indexHtml = readFileSync(path.join(root, 'index.html'), 'utf8');
  const errors = [
    ...validateCategoryColors(categories, tokensCss),
    ...validateContinentColors(landmapSandbox.window.LANDMAPS, tokensCss),
    ...validateOutlines(places, landmapSandbox.window.LANDMAPS),
    ...validateStatedCounts(indexHtml, places.length)
  ];
  const warnings = [];
  const catIds = new Set(categories.map((c) => c.id));

  // Categories
  const catLabels = new Map();
  for (const c of categories) {
    catLabels.set(c.id, c.label);
    if (!c.id || !c.label) errors.push(`category missing id/label: ${JSON.stringify(c)}`);
  }

  const seen = new Set();
  for (const p of places) {
    const where = p.name || p.id || "(unnamed)";
    for (const f of REQUIRED) {
      if (typeof p[f] !== "string" || !p[f].trim()) errors.push(`${where}: missing/empty field "${f}"`);
    }
    if (!p.id || seen.has(p.id)) errors.push(`${where}: duplicate or empty id "${p.id}"`);
    seen.add(p.id);
    if (typeof p.id === "string" && p.id && !ID_RE.test(p.id)) {
      errors.push(`${where}: id "${p.id}" must be lowercase letters and digits joined by single hyphens (the globe's #/globe/place/<id> route accepts nothing else)`);
    }
    if (!catIds.has(p.category)) errors.push(`${where}: unknown category "${p.category}"`);

    if (typeof p.nativeLang === "string" && p.nativeLang.trim() &&
        !LANG_RE.test(p.nativeLang)) {
      errors.push(`${where}: nativeLang "${p.nativeLang}" is not a BCP 47 tag`);
    }

    const c = parseCoords(p.coordinates);
    if (!c) {
      errors.push(`${where}: coordinates do not match the map's regex: "${p.coordinates}"`);
    } else {
      if (c.lat < -90 || c.lat > 90) errors.push(`${where}: latitude ${c.lat} out of range`);
      if (c.lon < -180 || c.lon > 180) errors.push(`${where}: longitude ${c.lon} out of range`);
    }
  }

  // Distribution sanity (informational)
  const byCat = new Map();
  for (const p of places) byCat.set(p.category, (byCat.get(p.category) || 0) + 1);
  const countries = new Set(places.flatMap((p) => countriesOf(p.country)));

  // Phase 4: how many writing systems the atlas now carries, and how many of
  // the names run right to left.
  const byScript = new Map();
  const langs = new Set();
  let rtl = 0, distinct = 0;
  for (const p of places) {
    const script = scriptOfText(p.nativeName || "");
    byScript.set(script, (byScript.get(script) || 0) + 1);
    langs.add(p.nativeLang);
    if (dirForLang(p.nativeLang) === "rtl") rtl++;
    if (String(p.nativeName || "") !== String(p.name || "")) distinct++;
  }
  const scripts = Array.from(byScript.keys()).sort();

  console.log(`dataset: ${places.length} places, ${categories.length} categories, ${countries.size} countries`);
  for (const c of categories) {
    console.log(`  ${c.label}: ${byCat.get(c.id) || 0}`);
  }
  console.log(
    `native names: ${scripts.length} script(s), ${langs.size} language tag(s), ` +
    `${rtl} right-to-left, ${distinct} that differ from the Latin name`
  );
  console.log(
    "  " + scripts.map((s) => `${s} ${byScript.get(s)}`).join(", ")
  );

  for (const w of warnings) console.warn(`  warning: ${w}`);
  if (errors.length) {
    console.error(`\n${errors.length} error(s):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`\nOK: all ${places.length} places valid.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
