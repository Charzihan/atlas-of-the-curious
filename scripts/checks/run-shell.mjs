/* Atlas of the Curious — the page shell: URL state and the full-screen layout.

   Four things every visitor meets and no other suite looked at:

     - URL state. The search, category and sort live in the query string
       (js/app.js, "URL state"), a place or the reader in the hash. A shared
       link has to restore what its sender saw, and a wrong or broken link has
       to leave a working page.
     - The full-screen layout. From 1100px either view fills the window and
       the header floats over it (js/views.js sets body.atlas-full and
       body.header-over-atlas; css/globe.css does the rest). Below that the
       switch and the control bars leave the map for toolbar rows.
     - Pressing and panning. A ring and a place name open their note on a
       click, a tap or Enter, and a drag that pans the map opens nothing.
     - The note on a phone. Its story reads whole, the field-note box after
       it, and the close button never sits on the text scrolling past.

   Every check is deterministic: no timing, no pixels beyond a 2px tolerance.

   PENDING. A check may describe behaviour that a branch still to be merged
   brings. Such a check is listed in PENDING with the finding it waits for: it
   is reported when it fails and does not fail the run, and `--strict` treats
   it like the rest. The list is empty now, so every check here is enforced;
   an entry is taken off as soon as its check passes.

   Run: pnpm smoke:shell  (or: node scripts/checks/run-shell.mjs [--strict])
   About half a minute. Nothing here ships with the site. */
import { readFileSync } from "node:fs";
import { startServer, launchChromium, INSTALL_HINT } from "../browser-harness.mjs";

const strict = process.argv.includes("--strict");

// name → the audit finding whose fix makes it pass. Empty: all four checks
// that once waited here (the malformed hash, the closed note's route, the
// stepped note's hash, the full-screen class in the markup) are enforced.
const PENDING = new Map();

const BENIGN = /'frame-ancestors' is ignored when delivered via a <meta> element/;
const TOL = 2; // px

function loadData() {
  const win = {};
  new Function("window", readFileSync(new URL("../../js/data.js", import.meta.url), "utf8"))(win);
  return win.ATLAS_DATA;
}

const { browser, reason } = await launchChromium();
if (!browser) {
  console.error(`error: ${reason}\n  install with: ${INSTALL_HINT}`);
  process.exit(1);
}
const server = await startServer();
const DATA = loadData();
const results = [];

// One fresh page per check: URL state is exactly the thing a reused page hides.
async function open(path, viewport = { width: 1280, height: 800 }, device = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block", ...device });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`uncaught: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !BENIGN.test(m.text())) errors.push(m.text()); });
  await page.goto(server.origin + path, { waitUntil: "load" });
  await page.waitForFunction(() => window.ATLAS_TEXT_READY === true && !!window.ATLAS_GRID_DEBUG &&
    !!window.ATLAS_DIALOG && !!window.ATLAS_READER && !!document.querySelector(".map-marker"));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return { context, page, errors };
}

async function check(name, body) {
  const problems = [];
  const expect = (ok, message) => { if (!ok) problems.push(message); };
  let context;
  try {
    context = await body(expect);
  } catch (err) {
    problems.push(String(err && err.message ? err.message : err).split("\n")[0]);
  } finally {
    if (context) await context.close().catch(() => {});
  }
  results.push({ name, problems, pending: PENDING.get(name) || null });
}

const state = (page) => page.evaluate(() => {
  const cards = [...document.querySelectorAll("#grid .card")].filter((c) => !c.hidden && c.getClientRects().length);
  return {
    search: location.search, hash: location.hash, history: history.length,
    query: document.getElementById("search-input").value,
    sort: document.getElementById("sort-select").value,
    pressed: [...document.querySelectorAll("#category-chips .chip[aria-pressed='true']")].map((c) => c.textContent),
    cards: cards.map((c) => c.dataset.placeId),
    status: document.getElementById("results-status").textContent,
    dialog: document.getElementById("place-dialog").open,
    dialogId: window.ATLAS_DIALOG.currentId ? window.ATLAS_DIALOG.currentId() : null,
    reader: window.ATLAS_READER.isOpen(),
    readerPlace: window.ATLAS_READER.isOpen() ? window.ATLAS_READER.placeAt(window.ATLAS_READER.currentPage()) : null,
    storyCleared: document.getElementById("map-art-clear").hidden
  };
});

/* ---------------------------------------------------------------------- *
 * URL state                                                              *
 * ---------------------------------------------------------------------- */

const byId = new Map(DATA.places.map((p) => [p.id, p]));
// The category with the most places: the filter then has something to sort.
const category = DATA.categories
  .map((c) => ({ ...c, n: DATA.places.filter((p) => p.category === c.id).length }))
  .sort((a, b) => b.n - a.n)[0];
const first = DATA.places[0], second = DATA.places[1];

await check("a shared ?cat=&sort= link restores the chip, the order and the count", async (expect) => {
  const { context, page, errors } = await open(`/?cat=${category.id}&sort=name`);
  const s = await state(page);
  expect(s.pressed.length === 1 && s.pressed[0].startsWith(category.label),
    `pressed chip(s) ${JSON.stringify(s.pressed)}, expected the one for ${category.label}`);
  expect(s.sort === "name", `sort select shows "${s.sort}"`);
  expect(s.cards.length === category.n, `${s.cards.length} card(s) shown, the dataset has ${category.n} in ${category.id}`);
  expect(s.cards.every((id) => byId.get(id) && byId.get(id).category === category.id), "a card of another category is shown");
  const names = s.cards.map((id) => byId.get(id).name);
  expect(names.join("|") === names.slice().sort((a, b) => a.localeCompare(b)).join("|"), `cards are not in name order: ${names.join(", ")}`);
  expect(new RegExp(`\\b${category.n}\\b`).test(s.status), `the status line "${s.status}" does not state ${category.n}`);
  expect(new URLSearchParams(s.search).get("cat") === category.id, `the URL lost its category (${s.search})`);
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("a shared ?q= link restores the search box and narrows the grid", async (expect) => {
  // A whole place name: whatever the search matches on, it matches that.
  const { context, page, errors } = await open(`/?q=${encodeURIComponent(first.name)}`);
  const s = await state(page);
  expect(s.query === first.name, `search box holds "${s.query}"`);
  expect(s.cards.includes(first.id), `${first.id} is not among the results`);
  expect(s.cards.length < DATA.places.length, "the grid was not narrowed");
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("unknown ?cat= and ?sort= values fall back to everything, and leave the URL", async (expect) => {
  const { context, page, errors } = await open("/?cat=no-such-category&sort=sideways");
  const s = await state(page);
  expect(s.pressed.length === 1 && s.pressed[0] === "All", `pressed chip(s) ${JSON.stringify(s.pressed)}`);
  expect(s.sort === "featured", `sort select shows "${s.sort}"`);
  expect(s.cards.length === DATA.places.length, `${s.cards.length} of ${DATA.places.length} cards shown`);
  const params = new URLSearchParams(s.search);
  expect(!params.has("cat") && !params.has("sort"), `the URL still says ${s.search}`);
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("choosing a category writes it to the URL without a history entry", async (expect) => {
  const { context, page, errors } = await open("/");
  const before = await state(page);
  await page.locator("#category-chips .chip", { hasText: category.label }).click();
  await page.waitForFunction((n) => document.querySelectorAll("#category-chips .chip[aria-pressed='true']").length === 1 &&
    new URLSearchParams(location.search).has("cat"), null, { timeout: 5000 });
  const after = await state(page);
  expect(new URLSearchParams(after.search).get("cat") === category.id, `URL is ${after.search}`);
  expect(after.history === before.history, `history grew from ${before.history} to ${after.history}`);
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("#/place/<id> opens that note and #/read/<id> opens the field guide there", async (expect) => {
  const a = await open(`/#/place/${first.id}`);
  await a.page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
  const s = await state(a.page);
  expect(s.dialogId === first.id, `the dialog shows "${s.dialogId}"`);
  expect(!a.errors.length, a.errors.join("; "));
  await a.context.close();
  const b = await open(`/#/read/${second.id}`);
  await b.page.waitForFunction(() => window.ATLAS_READER.isOpen(), null, { timeout: 5000 });
  const r = await state(b.page);
  expect(r.readerPlace === second.id, `the reader is at "${r.readerPlace}", expected ${second.id}`);
  expect(!b.errors.length, b.errors.join("; "));
  return b.context;
});

await check("an unknown place id leaves a working page with nothing open", async (expect) => {
  const { context, page, errors } = await open("/#/place/no-such-place");
  const s = await state(page);
  expect(!s.dialog && !s.reader, "something opened");
  expect(s.cards.length === DATA.places.length, `${s.cards.length} cards`);
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("a malformed place or reader hash is ignored quietly", async (expect) => {
  let last;
  for (const hash of ["#/place/%E0%A4%A", "#/read/%"]) {
    if (last) await last.close();
    const { context, page, errors } = await open("/" + hash);
    last = context;
    const s = await state(page);
    expect(!s.dialog && !s.reader, `${hash} opened something`);
    expect(!errors.length, `${hash}: ${errors.join("; ")}`);
  }
  return last;
});

await check("closing a note leaves the place route", async (expect) => {
  const { context, page, errors } = await open(`/?cat=${category.id}#/place/${first.id}`);
  await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("place-dialog").open, null, { timeout: 5000 });
  await page.waitForTimeout(300);
  const s = await state(page);
  expect(s.hash === "#/" || s.hash === "", `the hash is still ${s.hash}`);
  expect(s.storyCleared, "the map is still in its reading mode (Clear story is showing)");
  expect(new URLSearchParams(s.search).get("cat") === category.id, `the filter was lost (${s.search})`);
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("stepping to the next note moves the hash with it", async (expect) => {
  const { context, page, errors } = await open(`/#/place/${first.id}`);
  await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction((id) => window.ATLAS_DIALOG.currentId() !== id, first.id, { timeout: 5000 });
  await page.waitForTimeout(300);
  const s = await state(page);
  expect(s.hash === `#/place/${s.dialogId}`, `the dialog shows ${s.dialogId} under ${s.hash}`);
  expect(!errors.length, errors.join("; "));
  return context;
});

// Counts Back presses until the page is left for the blank one before it.
async function pressesToLeave(page, limit = 8) {
  for (let n = 1; n <= limit; n++) {
    await page.goBack({ waitUntil: "commit" }).catch(() => {});
    await page.waitForTimeout(250);
    if (page.url() === "about:blank") return n;
  }
  return Infinity;
}

await check("notes and the book, opened and closed, leave no Back press that does nothing", async (expect) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`uncaught: ${e.message}`));
  await page.goto("about:blank");
  await page.goto(server.origin + "/#/", { waitUntil: "load" });
  await page.waitForFunction(() => window.ATLAS_TEXT_READY === true && !!window.ATLAS_DIALOG && !!window.ATLAS_READER &&
    !!document.querySelector(".map-marker"));
  const before = await page.evaluate(() => history.length);
  for (const place of DATA.places.slice(0, 3)) {
    await page.evaluate((id) => { location.hash = "#/place/" + id; }, place.id);
    await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
    await page.keyboard.press("ArrowRight"); // a note stepped to is closed the same way
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("place-dialog").open, null, { timeout: 5000 });
    await page.waitForTimeout(200);
  }
  await page.click("#read-book-btn");
  await page.waitForFunction(() => window.ATLAS_READER.isOpen(), null, { timeout: 5000 });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.ATLAS_READER.isOpen(), null, { timeout: 5000 });
  await page.waitForTimeout(200);
  // Closing one note and opening the next in the same breath keeps the second.
  const [a, b] = DATA.places;
  await page.evaluate((id) => { location.hash = "#/place/" + id; }, a.id);
  await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
  await page.evaluate((id) => {
    document.getElementById("dialog-close").click();
    location.hash = "#/place/" + id;
  }, b.id);
  await page.waitForTimeout(600);
  const raced = await state(page);
  expect(raced.dialog && raced.dialogId === b.id && raced.hash === `#/place/${b.id}`,
    `a note opened straight after a close shows ${raced.dialogId} under ${raced.hash}`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const s = await state(page);
  expect(s.hash === "#/" && !s.dialog && !s.reader, `after the last close the page is at ${s.hash}`);
  expect(s.history <= before + 1, `history grew from ${before} to ${s.history} entries`);
  const presses = await pressesToLeave(page);
  expect(presses === 1, `it takes ${presses} Back presses to leave the page (1 expected)`);
  expect(!errors.length, errors.join("; "));
  return context;
});

// "Story on the map" and the route button close the note and show its reading
// on the flat map. The note's entry must go the way a close sends it.
await check("a reading sent to the map from a note leaves no Back press that does nothing", async (expect) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`uncaught: ${e.message}`));
  const load = async (hash) => {
    await page.goto("about:blank");
    await page.goto(server.origin + "/" + hash, { waitUntil: "load" });
    await page.waitForFunction(() => window.ATLAS_TEXT_READY === true && !!window.ATLAS_DIALOG && !!window.ATLAS_READER &&
      !!window.ATLAS_VIEWS_READY && !!document.querySelector(".map-marker"));
  };
  const reading = async (label, press) => {
    await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
    await press();
    await page.waitForFunction(() => !document.getElementById("map-story-status").hidden, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    const s = await state(page);
    const shown = await page.evaluate(() => ({
      view: document.getElementById("text-atlas").dataset.view,
      focus: document.activeElement && document.activeElement.id,
      mapTop: Math.round(document.getElementById("text-atlas").getBoundingClientRect().top)
    }));
    expect(!s.dialog && s.hash === "#/", `${label}: the note is ${s.dialog ? "open" : "closed"} at ${s.hash}`);
    expect(!s.storyCleared, `${label}: no reading is on the map`);
    expect(shown.view !== "globe", `${label}: the ${shown.view} view is showing`);
    expect(shown.focus === "map-art-clear", `${label}: focus is on "${shown.focus}", not on Clear`);
    expect(Math.abs(shown.mapTop) <= TOL, `${label}: the map starts ${shown.mapTop}px from the top of the window`);
  };
  const country = () => page.click("#dialog-map-country");
  const routeTo = second.id;
  const route = async () => { await page.selectOption("#dialog-route-to", routeTo); await page.click("#dialog-map-route"); };

  // From a card far down the page.
  for (const [label, press] of [["a story from a card's note", country], ["a route from a card's note", route]]) {
    await load("#/");
    await page.evaluate(() => window.scrollTo(0, document.getElementById("grid").getBoundingClientRect().top + scrollY + 400));
    await page.locator(`#grid .card[data-place-id="${first.id}"] a[href^="#/place/"]`).first().click();
    await reading(label, press);
    const presses = await pressesToLeave(page);
    expect(presses === 1, `${label}: it takes ${presses} Back presses to leave the page (1 expected)`);
  }
  // From the globe: the globe's entry is still the one behind.
  await load("#/globe");
  await page.evaluate((id) => { location.hash = "#/place/" + id; }, first.id);
  await reading("a story from a note over the globe", country);
  await page.goBack({ waitUntil: "commit" }).catch(() => {});
  await page.waitForTimeout(400);
  const back = await page.evaluate(() => ({ hash: location.hash, view: document.getElementById("text-atlas")?.dataset.view }));
  expect(back.hash === "#/globe" && back.view === "globe", `Back after a story read from the globe shows ${back.view} at ${back.hash}`);
  // From a shared link: nothing of this page behind it.
  await load(`#/place/${first.id}`);
  await reading("a story from a shared note", country);
  const presses = await pressesToLeave(page);
  expect(presses === 1, `a story from a shared note: it takes ${presses} Back presses to leave the page (1 expected)`);
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("Back with a note open closes it, and a note from a shared link closes in place", async (expect) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.goto("about:blank");
  await page.goto(server.origin + "/#/", { waitUntil: "load" });
  await page.waitForFunction(() => window.ATLAS_TEXT_READY === true && !!window.ATLAS_DIALOG && !!window.ATLAS_READER &&
    !!document.querySelector(".map-marker"));
  await page.evaluate((id) => { location.hash = "#/place/" + id; }, first.id);
  await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
  await page.goBack();
  await page.waitForFunction(() => !document.getElementById("place-dialog").open, null, { timeout: 5000 });
  expect(page.url().endsWith("/#/"), `Back from a note went to ${page.url()}`);
  // A shared link has no entry of this page behind it: Escape must not step out.
  await page.goto("about:blank");
  await page.goto(server.origin + `/#/place/${first.id}`, { waitUntil: "load" });
  await page.waitForFunction(() => document.getElementById("place-dialog")?.open, null, { timeout: 10000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  expect(page.url().endsWith("/#/"), `closing a shared note went to ${page.url()}`);
  return context;
});

await check("the Flat button leaves an address that matches the filter on screen", async (expect) => {
  // A search typed over the globe is kept by the entry the Flat button returns to.
  const a = await open("/#/");
  await a.page.click('[data-view-target="globe"]');
  await a.page.fill("#search-input", "salt");
  await a.page.waitForFunction(() => new URLSearchParams(location.search).get("q") === "salt", null, { timeout: 5000 });
  await a.page.click('[data-view-target="flat"]');
  await a.page.waitForTimeout(500);
  const typed = await state(a.page);
  const view = () => document.getElementById("text-atlas").dataset.view;
  expect(await a.page.evaluate(view) === "flat", "the globe is still showing after Flat");
  expect(typed.hash === "#/" && new URLSearchParams(typed.search).get("q") === "salt" && typed.query === "salt",
    `the search box says "${typed.query}" under ${typed.search}${typed.hash}`);
  expect(!a.errors.length, a.errors.join("; "));
  await a.context.close();
  // A search cleared over the globe does not come back.
  const b = await open("/?q=salt#/");
  await b.page.click('[data-view-target="globe"]');
  await b.page.fill("#search-input", "");
  await b.page.waitForFunction(() => !new URLSearchParams(location.search).has("q"), null, { timeout: 5000 });
  await b.page.click('[data-view-target="flat"]');
  await b.page.waitForTimeout(500);
  const cleared = await state(b.page);
  expect(await b.page.evaluate(view) === "flat", "the globe is still showing after Flat");
  expect(cleared.hash === "#/" && !new URLSearchParams(cleared.search).has("q") && cleared.cards.length === DATA.places.length,
    `${cleared.cards.length} cards under ${cleared.search}${cleared.hash}`);
  expect(!b.errors.length, b.errors.join("; "));
  await b.context.close();
  // A stale link under the globe: Flat shows the flat map whatever the hash is.
  const c = await open("/#/read/no-such-place");
  await c.page.click('[data-view-target="globe"]');
  await c.page.click('[data-view-target="flat"]');
  await c.page.waitForTimeout(500);
  expect(await c.page.evaluate(view) === "flat", "after a stale link, Flat left the globe showing");
  expect(!c.errors.length, c.errors.join("; "));
  return c.context;
});

/* ---------------------------------------------------------------------- *
 * Pressing and panning on the flat map                                   *
 * ---------------------------------------------------------------------- */

// A ring or a line of a place name that is on screen, clear of the panels
// (the element under its centre is its own), with room to drag from.
const mapTarget = (page, selector, margin) => page.evaluate(({ selector, margin }) => {
  const vp = document.querySelector("#text-atlas .map-viewport").getBoundingClientRect();
  for (const el of document.querySelectorAll(selector)) {
    const boxes = el.matches(".map-label")
      ? [...el.querySelectorAll(".map-label-line")].map((line) => line.getBoundingClientRect())
      : [el.getBoundingClientRect()];
    for (const r of boxes) {
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (r.width < 4 || x < vp.left + margin || x > vp.right - margin || y < vp.top + margin || y > vp.bottom - margin) continue;
      if (y < margin || y > innerHeight - margin) continue;
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === el || el.contains(hit))) return { x, y, id: el.dataset.placeId };
    }
  }
  return null;
}, { selector, margin });
const mapOffset = (page) => page.evaluate(() => {
  const r = document.querySelector("#text-atlas .map-marker").getBoundingClientRect();
  return r.left + "," + r.top;
});
const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120)))));

await check("a drag that starts on a ring or a place name pans the map and opens nothing", async (expect) => {
  const { context, page, errors } = await open("/", { width: 1300, height: 800 });
  await page.evaluate(() => window.ATLAS_MAP_DEBUG.setZoom(3));
  await page.waitForFunction(() => document.querySelectorAll(".map-label.is-placed").length > 0);
  await settle(page);
  for (const [what, selector, dir] of [["a ring", ".map-marker", 1], ["a place name", ".map-label.is-placed:not(.is-veiled)", -1]]) {
    const t = await mapTarget(page, selector, 130);
    if (!t) { expect(false, `no ${what} on screen to drag from`); continue; }
    const before = await mapOffset(page);
    await page.mouse.move(t.x, t.y);
    await page.mouse.down();
    await page.mouse.move(t.x + dir * 60, t.y + dir * 40, { steps: 6 });
    await page.mouse.move(t.x + dir * 120, t.y + dir * 80, { steps: 6 });
    await page.mouse.up();
    await settle(page);
    const s = await state(page);
    expect(await mapOffset(page) !== before, `the drag from ${what} did not pan the map`);
    expect(!s.dialog && !/^#\/place\//.test(s.hash), `the drag from ${what} (${t.id}) opened a note: ${s.hash}`);
    if (s.dialog) { await page.keyboard.press("Escape"); await settle(page); }
  }
  // The same two still answer a press that is not a pan.
  for (const [what, selector] of [["a ring", ".map-marker"], ["a place name", ".map-label.is-placed:not(.is-veiled)"]]) {
    const t = await mapTarget(page, selector, 130);
    if (!t) { expect(false, `no ${what} on screen to click`); continue; }
    await page.mouse.click(t.x, t.y);
    await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 3000 }).catch(() => {});
    const s = await state(page);
    expect(s.dialog && s.hash === `#/place/${t.id}`, `a click on ${what} (${t.id}) left ${s.hash || "no hash"}, note ${s.dialog ? "open" : "closed"}`);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("place-dialog").open && !/^#\/place\//.test(location.hash));
    await settle(page);
  }
  // Enter on a ring, straight after a pan: the last press on the map moved.
  const ring = await mapTarget(page, ".map-marker", 130);
  if (ring) {
    await page.mouse.move(ring.x + 40, ring.y + 70);
    await page.mouse.down();
    await page.mouse.move(ring.x + 70, ring.y + 100, { steps: 6 });
    await page.mouse.up();
    await settle(page);
    expect(!(await state(page)).dialog, "a drag from open map opened a note");
    await page.evaluate((id) => document.querySelector(`.map-marker[data-place-id="${id}"]`).focus(), ring.id);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 3000 }).catch(() => {});
    const s = await state(page);
    expect(s.dialog && s.hash === `#/place/${ring.id}`, `Enter on a ring after a pan left ${s.hash || "no hash"}, note ${s.dialog ? "open" : "closed"}`);
  } else expect(false, "no ring on screen to focus");
  expect(!errors.length, errors.join("; "));
  return context;
});

await check("on a touchscreen a tap on a ring opens its note and a pan from one does not", async (expect) => {
  const { context, page, errors } = await open("/", { width: 390, height: 844 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  await page.evaluate(() => document.getElementById("text-atlas").scrollIntoView({ behavior: "instant" }));
  await page.evaluate(() => window.ATLAS_MAP_DEBUG.setZoom(3));
  await settle(page);
  let t = await mapTarget(page, ".map-marker", 60);
  if (!t) { expect(false, "no ring on screen to touch"); return context; }
  const before = await mapOffset(page);
  await touch("touchStart", t.x, t.y);
  for (let i = 1; i <= 8; i++) { await touch("touchMove", t.x + i * 10, t.y + i * 3); await page.waitForTimeout(16); }
  await touch("touchEnd");
  await settle(page);
  let s = await state(page);
  expect(await mapOffset(page) !== before, "the touch drag from a ring did not pan the map");
  expect(!s.dialog && !/^#\/place\//.test(s.hash), `the touch drag from a ring (${t.id}) opened a note: ${s.hash}`);
  if (s.dialog) { await page.keyboard.press("Escape"); await settle(page); }
  t = await mapTarget(page, ".map-marker", 60);
  if (!t) { expect(false, "no ring on screen to tap"); return context; }
  await touch("touchStart", t.x, t.y);
  await page.waitForTimeout(60);
  await touch("touchEnd");
  await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 3000 }).catch(() => {});
  s = await state(page);
  expect(s.dialog && /^#\/place\//.test(s.hash), `a tap on a ring (${t.id}) left ${s.hash || "no hash"}, note ${s.dialog ? "open" : "closed"}`);
  expect(!errors.length, errors.join("; "));
  return context;
});

/* ---------------------------------------------------------------------- *
 * The note on a phone                                                    *
 * ---------------------------------------------------------------------- */

// In one column the field-note box takes the whole measure. Set partway down
// it cut the story in two, mid-sentence: it belongs under the story's last line.
for (const [w, h] of [[390, 844], [320, 568]]) {
  await check(`at ${w}x${h} no note's story is cut in two by its field-note box`, async (expect) => {
    const { context, page, errors } = await open("/", { width: w, height: h });
    const cut = [], covered = [];
    for (const place of DATA.places) {
      await page.evaluate((id) => { location.hash = "#/place/" + id; }, place.id);
      await page.waitForFunction((id) => document.getElementById("place-dialog").open && window.ATLAS_DIALOG.currentId() === id,
        place.id, { timeout: 5000 });
      const r = await page.evaluate(() => {
        const box = document.querySelector("#place-dialog .pull-quote").getBoundingClientRect();
        const lines = [...document.querySelectorAll("#place-dialog .story-line")].map((l) => l.getBoundingClientRect()).filter((l) => l.width > 0);
        const mid = (l) => (l.top + l.bottom) / 2;
        const beside = lines.filter((l) => mid(l) > box.top && mid(l) < box.bottom);
        return {
          lines: lines.length,
          cut: !beside.length && lines.some((l) => mid(l) < box.top) && lines.some((l) => mid(l) > box.bottom),
          covered: beside.some((l) => l.left < box.right - 1 && l.right > box.left + 1)
        };
      });
      expect(r.lines > 0, `${place.id}: the story has no lines`);
      if (r.cut) cut.push(place.id);
      if (r.covered) covered.push(place.id);
    }
    expect(!cut.length, `the box stands between two parts of the story in ${cut.length} note(s): ${cut.slice(0, 5).join(", ")}`);
    expect(!covered.length, `the box stands on story lines in ${covered.length} note(s): ${covered.slice(0, 5).join(", ")}`);
    expect(!errors.length, errors.join("; "));
    return context;
  });
}

// The close button stays in the dialog's top corner while the note scrolls.
// Whatever of the body passes behind it passes behind a full-width strip.
await check("at 390x844 the close button never sits on the note's text as it scrolls", async (expect) => {
  const { context, page, errors } = await open(`/#/place/${first.id}`, { width: 390, height: 844 });
  await page.waitForFunction(() => document.getElementById("place-dialog").open, null, { timeout: 5000 });
  const at = (y) => page.evaluate((y) => new Promise((resolve) => {
    const dialog = document.getElementById("place-dialog");
    dialog.scrollTop = y;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const box = dialog.getBoundingClientRect();
      const button = document.getElementById("dialog-close").getBoundingClientRect();
      const strip = dialog.querySelector(".dialog-top");
      const s = strip ? strip.getBoundingClientRect() : null;
      const shown = !!strip && getComputedStyle(strip).visibility === "visible";
      const behind = [...dialog.querySelectorAll(".dialog-head *, .dialog-body *")].filter((el) => {
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left < button.right && r.right > button.left && r.top < button.bottom && r.bottom > button.top;
      }).map((el) => el.className || el.tagName);
      resolve({
        y: dialog.scrollTop, max: dialog.scrollHeight - dialog.clientHeight, behind, shown,
        buttonInside: button.top >= box.top && button.bottom <= box.bottom,
        covers: !!s && s.left <= box.left + 2 && s.right >= box.right - 2 && s.top <= button.top && s.bottom >= button.bottom,
        headGone: document.getElementById("dialog-head").getBoundingClientRect().bottom <= box.top
      });
    }));
  }), y);
  const top = await at(0);
  expect(top.max > 200, `the note scrolls only ${top.max}px at 390x844: this check needs a long one`);
  expect(!top.shown, "the strip shows before the note has scrolled");
  let sawStrip = false;
  for (let y = 0; y <= top.max + 20; y += 20) {
    const r = await at(y);
    expect(r.buttonInside, `at ${r.y}px the close button has left the dialog`);
    if (r.behind.length) expect(r.shown && r.covers, `at ${r.y}px the close button sits on ${r.behind[0]} with no strip behind it`);
    if (r.headGone) expect(r.shown, `at ${r.y}px the head has gone and no strip stands behind the close button`);
    sawStrip = sawStrip || r.shown;
  }
  expect(sawStrip, "the strip never showed");
  const back = await at(0);
  expect(!back.shown, "the strip stays after scrolling back to the top");
  expect(!errors.length, errors.join("; "));
  return context;
});

/* ---------------------------------------------------------------------- *
 * The full-screen layout                                                 *
 * ---------------------------------------------------------------------- */

const layout = (page) => page.evaluate(() => {
  const box = (sel) => {
    const el = document.querySelector(sel);
    if (!el || !el.getClientRects().length) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  const parentOf = (sel) => {
    const el = document.querySelector(sel);
    return el && el.parentElement ? el.parentElement.className : null;
  };
  return {
    full: document.body.classList.contains("atlas-full"),
    over: document.body.classList.contains("header-over-atlas"),
    view: document.getElementById("text-atlas").dataset.view,
    inner: { width: innerWidth, height: innerHeight },
    overflow: document.documentElement.scrollWidth - innerWidth,
    frame: box(".atlas-frame"), viewport: box(".map-viewport"),
    brand: box(".site-header .brand"), search: box("#search-input"), legend: box("#atlas-legend"),
    tools: box(".view-tools"), controls: box('.map-controls[data-for="flat"]'),
    globeControls: box(".map-controls.globe-controls"),
    toolsParent: parentOf(".view-tools"), controlsParent: parentOf('.map-controls[data-for="flat"]')
  };
});
const inside = (b, inner) => b && b.left >= -TOL && b.top >= -TOL && b.right <= inner.width + TOL && b.bottom <= inner.height + TOL;
const apart = (a, b) => !a || !b || a.right <= b.left + TOL || b.right <= a.left + TOL || a.bottom <= b.top + TOL || b.bottom <= a.top + TOL;

for (const view of ["flat", "globe"]) {
  await check(`at 1280x800 the ${view} view fills the window under a floating header`, async (expect) => {
    const { context, page, errors } = await open(view === "globe" ? "/#/globe" : "/");
    if (view === "globe") await page.waitForFunction(() => window.EARTHXT_DEBUG?.snapshot().visibleGlyphs > 500, null, { timeout: 20000 });
    const l = await layout(page);
    expect(l.view === view, `the page is showing the ${l.view} view`);
    expect(l.full, "body.atlas-full is missing");
    expect(l.over, "body.header-over-atlas is missing at the top of the page");
    expect(l.frame && Math.abs(l.frame.height - l.inner.height) <= TOL, `.atlas-frame is ${l.frame && l.frame.height}px tall in a ${l.inner.height}px window`);
    expect(l.frame && Math.abs(l.frame.top) <= TOL, `.atlas-frame starts at ${l.frame && l.frame.top}px`);
    expect(l.overflow <= 0, `the page is ${l.overflow}px wider than the window`);
    for (const [name, b] of [["brand", l.brand], ["search box", l.search], ["view switch", l.tools]]) {
      expect(inside(b, l.inner), `the ${name} is not wholly inside the window (${JSON.stringify(b)})`);
    }
    const bar = view === "globe" ? l.globeControls : l.controls;
    expect(inside(bar, l.inner), `the ${view} control bar is not wholly inside the window (${JSON.stringify(bar)})`);
    for (const [name, b] of [["brand", l.brand], ["search box", l.search]]) {
      expect(apart(b, l.tools), `the ${name} overlaps the view switch`);
      expect(apart(b, bar), `the ${name} overlaps the control bar`);
    }
    expect(apart(l.tools, bar), "the view switch overlaps the control bar");
    expect(!/map-toolbar/.test(l.toolsParent || ""), `the view switch sits in a toolbar row (${l.toolsParent})`);
    // Further down the page the header takes its solid ground back.
    await page.locator("#grid").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.getElementById("grid").getBoundingClientRect().top + scrollY));
    await page.waitForFunction(() => !document.body.classList.contains("header-over-atlas"), null, { timeout: 5000 })
      .catch(() => expect(false, "body.header-over-atlas is still set with the grid at the top of the window"));
    expect(!errors.length, errors.join("; "));
    return context;
  });
}

await check("at 1099x800 the switch and the control bar sit in toolbar rows around the map", async (expect) => {
  const { context, page, errors } = await open("/", { width: 1099, height: 800 });
  const l = await layout(page);
  expect(/map-toolbar-top/.test(l.toolsParent || ""), `the view switch's parent is "${l.toolsParent}"`);
  expect(/map-toolbar-bottom/.test(l.controlsParent || ""), `the control bar's parent is "${l.controlsParent}"`);
  expect(l.tools && l.viewport && l.tools.bottom <= l.viewport.top + TOL, "the view switch is not above the map");
  expect(l.controls && l.viewport && l.controls.top >= l.viewport.bottom - TOL, "the control bar is not below the map");
  expect(l.overflow <= 0, `the page is ${l.overflow}px wider than the window`);
  // And the tools go back over the map when the window grows.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => !/map-toolbar/.test(document.querySelector(".view-tools").parentElement.className), null, { timeout: 5000 })
    .catch(() => expect(false, "the view switch stayed in its toolbar row at 1280px"));
  expect(!errors.length, errors.join("; "));
  return context;
});

// A short desktop window: the cover fit carries northern land up behind the
// floating header and leaves little sea for the corner key.
for (const [width, height] of [[1280, 600], [1366, 650], [1100, 600]]) {
  await check(`at ${width}x${height} neither the floating header nor the corner key takes a ring's click`, async (expect) => {
    const { context, page, errors } = await open("/", { width, height });
    await page.waitForTimeout(600);
    const covered = await page.evaluate(() => {
      const out = [];
      for (const marker of document.querySelectorAll(".map-marker")) {
        const r = marker.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (!r.width || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        const top = document.elementFromPoint(x, y);
        const chrome = top && top.closest(".site-header, .atlas-foot");
        if (chrome) out.push(`${marker.dataset.placeId} at ${Math.round(x)},${Math.round(y)} is under .${chrome.className.split(" ")[0]}`);
      }
      return out;
    });
    expect(!covered.length, covered.join("; "));
    // The header's own controls still work.
    await page.click("#search-input");
    expect(await page.evaluate(() => document.activeElement === document.getElementById("search-input")),
      "a click on the search field did not focus it");
    expect(!errors.length, errors.join("; "));
    return context;
  });
}

await check("the full-screen class is in the markup, so nothing shifts when the scripts arrive", async (expect) => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  expect(/<body[^>]*\bclass="[^"]*\batlas-full\b/.test(html), "index.html's <body> does not carry atlas-full");
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__shift = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__shift += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(server.origin + "/", { waitUntil: "load" });
  await page.waitForFunction(() => window.ATLAS_TEXT_READY === true && !!document.querySelector(".map-marker"));
  await page.waitForTimeout(1000);
  const shift = await page.evaluate(() => window.__shift);
  expect(shift < 0.05, `cumulative layout shift ${shift.toFixed(3)} at 1440x900 (limit 0.05)`);
  return context;
});

// The other side of that: the classes are only true while js/views.js keeps
// them so, and nothing does without scripts.
const headerState = (page) => page.evaluate(() => {
  const header = document.querySelector(".site-header");
  const style = getComputedStyle(header);
  const note = document.querySelector(".noscript");
  return {
    position: style.position, background: style.backgroundColor,
    headerBottom: header.getBoundingClientRect().bottom,
    noteTop: note ? note.getBoundingClientRect().top : null,
    frame: document.querySelector(".atlas-frame").getBoundingClientRect().height
  };
});

await check("if js/views.js never runs, the header goes back to solid ground", async (expect) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.route("**/js/views.js", (route) => route.abort());
  await page.goto(server.origin + "/", { waitUntil: "load" });
  await page.waitForFunction(() => !!document.querySelector("#grid .card"), null, { timeout: 10000 });
  await page.evaluate(() => document.querySelector("#grid .card").scrollIntoView({ behavior: "instant", block: "start" }));
  await page.waitForTimeout(400);
  const h = await headerState(page);
  expect(h.position !== "fixed" && h.background !== "rgba(0, 0, 0, 0)",
    `over the field notes the header is ${h.position} on ${h.background}`);
  return context;
});

await check("without JavaScript the header is solid and the notice sits below it", async (expect) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false, serviceWorkers: "block" });
  const page = await context.newPage();
  // As a browser that does not know the `scripting` media feature sees it.
  await page.route("**/css/*.css", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/\(scripting: none\)/g, "(width: 1px)") });
  });
  await page.goto(server.origin + "/", { waitUntil: "load" });
  await page.waitForTimeout(400);
  const h = await headerState(page);
  expect(h.position !== "fixed" && h.background !== "rgba(0, 0, 0, 0)", `the header is ${h.position} on ${h.background}`);
  expect(h.noteTop !== null && h.noteTop >= h.headerBottom - TOL,
    `the notice starts at ${h.noteTop}px, under a header that ends at ${h.headerBottom}px`);
  expect(h.frame < 450, `the empty map frame is ${Math.round(h.frame)}px tall`);
  // Nothing on show that only a script could fill or answer, and a way on
  // to the pages that need none.
  const left = await page.evaluate(() => {
    const shown = (el) => { const box = el.getBoundingClientRect(); return box.width > 1 && box.height > 1 && getComputedStyle(el).visibility !== "hidden"; };
    return {
      dead: Array.from(document.querySelectorAll("button, input, select, #daily-pick, #text-atlas .atlas-overlay")).filter(shown)
        .map((el) => el.id || el.className || el.tagName),
      links: Array.from(document.querySelectorAll(".noscript a")).filter(shown).map((a) => a.getAttribute("href")),
      heading: shown(document.getElementById("hero-title"))
    };
  });
  expect(!left.dead.length, `controls and boxes that do nothing without scripts are shown: ${left.dead.join(", ")}`);
  expect(left.links.length === 1 && left.links[0] === "places/", `the notice links ${JSON.stringify(left.links)}, not the plain pages`);
  expect(left.heading, "the page's heading is still shown");
  return context;
});

for (const width of [390, 320]) {
  await check(`at ${width}px every line of a row in the places index starts at one edge, right of its glyph`, async (expect) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.goto(server.origin + "/places/", { waitUntil: "load" });
    const rows = await page.evaluate(() => [...document.querySelectorAll(".index li")].map((row) => {
      const lefts = (selector) => [...row.querySelector(selector).getClientRects()].map((box) => box.left);
      // The glyph, then where each line of text begins: the name after its
      // glyph and on any further line, a country that wrapped below the name
      // (one still beside the name starts mid-line), and the tagline.
      const mark = row.querySelector(".mark").getBoundingClientRect(), name = row.querySelector("a").getClientRects();
      const where = row.querySelector(".where").getBoundingClientRect();
      const starts = lefts("a").slice(1).concat(lefts(".line"));
      if (where.top >= name[name.length - 1].bottom - 2) starts.push(where.left);
      return { name: row.querySelector("a").textContent.trim(), glyph: mark.right, starts, wrapped: starts.length > 1 };
    }));
    expect(rows.length >= 40, `the index lists ${rows.length} places`);
    expect(rows.some((row) => row.wrapped), "no row wraps at this width: the check measures nothing");
    for (const row of rows) {
      const edge = row.starts[row.starts.length - 1];
      expect(edge >= row.glyph && row.starts.every((left) => Math.abs(left - edge) <= TOL),
        `${row.name}: lines start at ${row.starts.map(Math.round).join(", ")}px beside a glyph ending at ${Math.round(row.glyph)}px`);
    }
    return context;
  });
}

await server.stop();
await browser.close();

/* ---- Report ------------------------------------------------------------- */
let failed = 0, pendingFailed = 0;
for (const r of results) {
  const ok = !r.problems.length;
  if (ok && r.pending) {
    console.log(`ok       ${r.name}\n           (listed as pending on ${r.pending}: it passes now, take it off PENDING)`);
  } else if (ok) {
    console.log(`ok       ${r.name}`);
  } else if (r.pending && !strict) {
    pendingFailed++;
    console.log(`pending  ${r.name}\n           (needs ${r.pending})`);
    for (const p of r.problems) console.log(`           - ${p}`);
  } else {
    failed++;
    console.error(`FAILED   ${r.name}${r.pending ? ` (pending on ${r.pending}; --strict)` : ""}`);
    for (const p of r.problems) console.error(`           - ${p}`);
  }
}
console.log(
  `\nshell checks ${failed ? "FAILED" : "OK"}: ${results.length - failed - pendingFailed} passed, ` +
  `${failed} failed, ${pendingFailed} pending`
);
process.exit(failed ? 1 : 0);
