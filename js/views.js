/* One atlas, two projections. The hero map is either the flat character map
   (js/map.js, always built) or the character globe (earthxt/app.js, imported
   the first time the globe opens). Both share the viewport, the intro panel,
   the control bar, the legend and the place dialog; only one draws at a time.

   The view follows the URL: #/globe and #/globe/place/<id> open the globe,
   the Globe button pushes #/globe, and Back from a globe hash returns to
   the flat map. The Flat button goes back to the entry the Globe button left
   when that is still the previous one, so switching to and fro does not grow
   the history. #/place/<id> (the field-note dialog) and #/read/<id> keep
   whichever view is showing, so a globe marker opens its note over the globe. */

const section = document.getElementById("text-atlas");
const globeView = document.getElementById("globe-view");

if (section && globeView) {
  const buttons = [...section.querySelectorAll("[data-view-target]")];
  const panels = [...section.querySelectorAll("[data-for]")];
  let view = "flat";
  let globe = null;

  const isGlobeHash = (hash) => /^#\/globe(?:\/|$)/.test(hash || "");

  // The globe's engine arrives on demand. When the import itself fails (the
  // network, a file missing after a deploy) nothing of the globe has run, so
  // the failure is said where the globe would be and can be tried again; a
  // retry asks for a fresh URL, since a browser may remember the failed one.
  // A failure inside mountGlobe writes its own message (earthxt/app.js) and is
  // not retried: its listeners are already attached.
  const loading = document.getElementById("loading");
  const loadingParts = loading ? [...loading.childNodes] : [];
  let attempts = 0;
  function mountGlobe() {
    if (!globe) {
      let imported = false;
      const pending = import(attempts ? `../earthxt/app.js?retry=${attempts}` : "../earthxt/app.js")
        .then((module) => { imported = true; return module.mountGlobe({ embedded: true }); })
        .catch((error) => {
          console.warn("The globe could not start:", error);
          if (!imported && globe === pending) { globe = null; attempts += 1; showGlobeFailure(); }
          return null;
        });
      globe = pending;
    }
    return globe;
  }
  function startGlobe() {
    mountGlobe().then((controller) => { if (view === "globe") controller?.setActive(true); });
  }
  function showGlobeFailure() {
    if (!loading) return;
    const text = document.createElement("span");
    text.textContent = "The globe could not load. Check your connection, then try again; the flat map still works.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "map-btn";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => {
      loading.classList.remove("is-failed");
      loading.replaceChildren(...loadingParts);
      if (view === "globe") startGlobe();
    });
    loading.classList.add("is-failed");
    loading.replaceChildren(text, retry);
    loading.hidden = false;
  }

  function setView(next) {
    if (next === view) return;
    view = next;
    section.dataset.view = next;
    globeView.hidden = next !== "globe";
    // Each view's keyboard instructions are read only while it is showing.
    const flatHelp = document.getElementById("flat-instructions");
    if (flatHelp) flatHelp.hidden = next === "globe";
    for (const panel of panels) panel.hidden = panel.dataset.for !== next;
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.viewTarget === next));
    }
    // js/map.js pauses its sea and clouds while the globe is up.
    window.dispatchEvent(new CustomEvent("atlas:view", { detail: next }));
    if (next === "globe") startGlobe();
    else globe?.then((controller) => controller?.setActive(false));
  }

  // Wide screens give either view the whole window (css/globe.css). Both
  // classes are already in index.html's markup, so the first paint is the
  // full-screen layout; this only covers a page served without them.
  document.body.classList.add("atlas-full");
  // While the atlas lies under the header, the full-screen atlas's header
  // floats clear over it; further down the page it keeps its solid ground.
  // A browser that cannot tell when the atlas has scrolled away keeps the
  // header solid throughout, rather than transparent over the whole page.
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver(([entry]) => {
      document.body.classList.toggle("header-over-atlas", entry.isIntersecting);
    }, { rootMargin: "0px 0px -90% 0px" }).observe(section);
  } else document.body.classList.remove("header-over-atlas");

  // The mark the Globe button leaves on the entry it pushes. It is good for
  // this page load only: after a reload the entry behind belongs to another
  // load of the page, and stepping back to it would load the page again.
  const fromFlat = `${Date.now()}.${Math.floor(Math.random() * 1e9)}`;

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const target = button.dataset.viewTarget;
      if (target === view) return;
      // A globe hash change switches the view itself (see below).
      if (target === "globe") {
        // Pushed with a mark, so the Flat button knows the entry behind this
        // one is the flat page it came from.
        const from = location.href;
        try {
          history.pushState({ atlasFromFlat: fromFlat }, "", location.pathname + location.search + "#/globe");
          window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: from, newURL: location.href }));
        } catch (error) { location.hash = "#/globe"; }
      } else if (isGlobeHash(location.hash)) {
        // The switch is made here, not left to the hash: the entry stepped
        // back to may hold anything (a stale link's hash, another filter's
        // query string, in which case no hashchange fires at all).
        setView("flat");
        if (history.state && history.state.atlasFromFlat === fromFlat) history.back();
        else {
          const from = location.href;
          try {
            history.replaceState(history.state, "", location.pathname + location.search + "#/");
            window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: from, newURL: location.href }));
          } catch (error) { location.hash = "#/"; }
        }
      } else setView("flat");
    });
  }

  window.addEventListener("hashchange", (event) => {
    if (isGlobeHash(location.hash)) {
      setView("globe");
      if (location.hash.startsWith("#/globe/place/")) {
        section.scrollIntoView({ behavior: "instant", block: "start" });
      }
      return;
    }
    // Leaving a globe hash for the bare page (Back, or the flat switch).
    let from = "";
    try { from = new URL(event.oldURL || location.href).hash; } catch (error) { /* no old URL */ }
    if (isGlobeHash(from) && (!location.hash || location.hash === "#/")) setView("flat");
  });
  // Back or Forward between two entries whose query strings differ as well
  // (the filter was changed on one of them) fires no hashchange: the view
  // follows the entry arrived at all the same.
  window.addEventListener("popstate", () => {
    if (isGlobeHash(location.hash)) setView("globe");
    else if (!location.hash || location.hash === "#/") setView("flat");
  });

  // "Skip the map" and the corner key's "field notes below" go to the notes'
  // heading without becoming the route: the hash stays what the page shows.
  const notes = document.getElementById("hero-title");
  for (const link of document.querySelectorAll('a[href="#hero-title"]')) {
    link.addEventListener("click", (event) => {
      if (!notes) return;
      event.preventDefault();
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "paused";
      notes.closest(".hero")?.scrollIntoView({ behavior: still ? "instant" : "smooth", block: "start" });
      notes.setAttribute("tabindex", "-1");
      notes.focus({ preventScroll: true });
    });
  }

  // Reading a country or a route happens on the flat map.
  for (const name of ["atlas:map-country", "atlas:map-route"]) {
    window.addEventListener(name, () => setView("flat"));
  }

  // One "Pause motion" for both projections: map.js stops its sea and
  // clouds, the globe its rotation and ocean shimmer. Remembered per visitor.
  const motion = document.getElementById("motion-toggle");
  function setMotion(paused) {
    document.documentElement.dataset.motion = paused ? "paused" : "running";
    motion?.setAttribute("aria-pressed", String(paused));
    const label = motion?.querySelector(".motion-label");
    if (label) label.textContent = paused ? "Resume all motion" : "Pause all motion";
    const short = motion?.querySelector(".motion-short");
    if (short) short.textContent = paused ? "Resume" : "Pause";
    const glyph = motion?.querySelector(".motion-glyph");
    if (glyph) glyph.textContent = paused ? "▷" : "❚❚";
    try { localStorage.setItem("atlas-motion", paused ? "paused" : "running"); } catch (error) { /* private mode */ }
    window.dispatchEvent(new CustomEvent("atlas:motion", { detail: paused }));
  }
  motion?.addEventListener("click", () => setMotion(motion.getAttribute("aria-pressed") !== "true"));
  let savedMotion = null;
  try { savedMotion = localStorage.getItem("atlas-motion"); } catch (error) { /* private mode */ }
  if (savedMotion === "paused") setMotion(true);

  // Search and category feedback where the map shows it, with one way out.
  const filter = document.getElementById("atlas-filter");
  const filterText = document.getElementById("atlas-filter-text");
  const showFilter = (detail) => {
    if (!detail) return;
    const { shown, total, query, category } = detail;
    const active = shown !== total || query || category;
    if (!filter || !filterText) return;
    filter.hidden = !active;
    // Phones keep this row on screen either way (css/globe.css), so an
    // unfiltered map still says what it shows.
    // Nothing to list when nothing matches.
    const lister = document.getElementById("atlas-filter-view");
    if (lister) lister.hidden = active && shown === 0;
    if (!active) { filterText.textContent = `All ${total} places`; return; }
    // The count always shows; the scope can give way on a narrow toolbar.
    const scope = [query && `“${query}”`, category].filter(Boolean).join(" in ");
    const count = document.createElement("span");
    count.className = "filter-count";
    count.textContent = `${shown} of ${total}`;
    const rest = document.createElement("span");
    rest.className = "filter-scope";
    rest.textContent = ` places${scope ? ` match ${scope}` : ""}`;
    if (shown === 0) {
      count.textContent = "No places";
      rest.textContent = scope ? ` match ${scope}` : "";
    }
    filterText.replaceChildren(count, rest);
  };
  window.addEventListener("atlas:filter", (event) => showFilter(event.detail));
  showFilter(window.ATLAS_FILTER_STATE);
  // The matches as a list: scroll to the filtered cards and focus the first.
  document.getElementById("atlas-filter-view")?.addEventListener("click", () => {
    const status = document.getElementById("results-status");
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "paused";
    status?.scrollIntoView({ behavior: still ? "instant" : "smooth", block: "start" });
    const first = document.querySelector("#grid .card:not(.is-leaving) .card-more");
    (first || status)?.focus({ preventScroll: true });
  });
  document.getElementById("atlas-filter-clear")?.addEventListener("click", () => window.ATLAS_CLEAR_FILTER?.());

  // Below the wide layout (phones and tablets) the switch, filter readout
  // and control bars leave the map for toolbar rows above and below rather
  // than covering or overflowing it; wide screens float them over the map.
  const viewport = section.querySelector(".map-viewport");
  const phone = matchMedia("(max-width: 1099px)"); // where the globe bar no longer fits over the map
  const topBar = document.createElement("div");
  topBar.className = "map-toolbar map-toolbar-top";
  const bottomBar = document.createElement("div");
  bottomBar.className = "map-toolbar map-toolbar-bottom";
  viewport.before(topBar);
  viewport.after(bottomBar);
  const floating = {
    top: [section.querySelector(".view-tools"), document.getElementById("atlas-filter")].filter(Boolean),
    bottom: [...section.querySelectorAll(".map-controls")]
  };
  function placeTools() {
    if (phone.matches) {
      topBar.append(...floating.top);
      bottomBar.append(...floating.bottom);
    } else {
      viewport.prepend(...floating.top);
      viewport.append(...floating.bottom);
    }
  }
  phone.addEventListener("change", placeTools);
  placeTools();

  // Phones: the globe's appearance settings open from an Options button.
  const optToggle = document.getElementById("appearance-toggle");
  const optGroup = document.getElementById("appearance-group");
  const setOptions = (open) => {
    optGroup?.classList.toggle("is-open", open);
    optToggle?.setAttribute("aria-expanded", String(open));
    if (optToggle) optToggle.textContent = open ? "Options ▴" : "Options ▾";
  };
  // On a phone Auto-rotate joins Serif and Names inside Options, so the
  // globe's controls stay in two rows; wider screens keep it in the bar.
  const rotate = document.getElementById("rotate-toggle");
  const narrow = matchMedia("(max-width: 640px)");
  const placeRotate = () => {
    if (!rotate || !optGroup || !optToggle) return;
    if (narrow.matches) optGroup.prepend(rotate);
    else optToggle.before(rotate);
  };
  narrow.addEventListener("change", placeRotate);
  placeRotate();
  optToggle?.addEventListener("click", () => setOptions(!optGroup.classList.contains("is-open")));
  optGroup?.addEventListener("keydown", (e) => { if (e.key === "Escape") { setOptions(false); optToggle.focus(); } });
  document.addEventListener("click", (e) => {
    if (optGroup?.classList.contains("is-open") && !e.target.closest("#appearance-group, #appearance-toggle")) setOptions(false);
  });

  // Zoom takes Command on a Mac and Control elsewhere (js/gesture-hint.js).
  if (/Mac|iPhone|iPad/.test(navigator.platform || "")) {
    for (const el of document.querySelectorAll(".mod-key")) el.textContent = "⌘";
    for (const el of document.querySelectorAll(".mod-key-name")) el.textContent = "Command";
  }

  if (isGlobeHash(location.hash)) setView("globe");
  // js/app.js waits for this at load before it trusts the full-screen layout.
  window.ATLAS_VIEWS_READY = true;
}
