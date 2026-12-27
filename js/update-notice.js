/* Atlas of the Curious — "a newer version is ready".

   The service worker (sw.js) answers page requests from the network and
   everything else from its cache. So the first visit after a release gets
   the new index.html with the previous release's styles and scripts, until
   the new worker has installed and taken over, a few seconds later. Nothing
   on screen changes at that moment; the page stays a mix of the two until
   it is loaded again.

   This says so, once, with a button. It never reloads by itself: a note may
   be half written, a book half read. The worker claiming the page it was
   installed from (a first visit, no worker at load) is not an update and is
   passed over.

   It is a file of its own, not part of js/app.js, on purpose: a file the old
   cache has never held is fetched from the network, so the notice also
   reaches a visitor whose page is still running the previous js/app.js. For
   the same reason it leans only on styles the site has long had (.toast,
   .ghost-btn) and sets the one thing they lack itself.

   A field note is a modal dialog and the field guide covers the page: under
   either, a notice in <body> is out of sight, out of reach and (under the
   dialog) inert, so unannounced. Those are the moments it was written for,
   so it lives inside whichever of them is open and moves as they open and
   close. */
(function () {
  "use strict";
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker) return;
  var workers = navigator.serviceWorker;
  var controlled = !!workers.controller;
  var shown = false;

  // Where the notice can be seen and used right now: the open modal dialog,
  // else the open field guide, else the page.
  function host() {
    var modal = null;
    try { modal = document.querySelector("dialog:modal"); }
    catch (e) { modal = document.querySelector("dialog[open]"); } // no :modal yet
    if (modal) return modal;
    var reader = document.getElementById("reader");
    return reader && !reader.hidden ? reader : document.body;
  }

  function show() {
    var notice = document.createElement("div");
    notice.className = "toast update-notice";
    notice.setAttribute("role", "status");
    notice.style.pointerEvents = "auto"; // .toast is a passing message; this one has buttons
    // Inside a field note the foot row (Previous / Copy link / Next) is
    // sticky at the bottom: the notice stands above it, not on it.
    function place(next) {
      next.appendChild(notice);
      var foot = typeof next.querySelector === "function" ? next.querySelector(".dialog-foot") : null;
      notice.style.bottom = "";
      if (!foot || typeof foot.getBoundingClientRect !== "function" || typeof notice.getBoundingClientRect !== "function") return;
      // Measured, not assumed: the dialog need not reach the window's edge.
      var over = notice.getBoundingClientRect().bottom - (foot.getBoundingClientRect().top - 12);
      if (over > 0) notice.style.bottom = (parseFloat(getComputedStyle(notice).bottom) || 0) + over + "px";
    }
    place(host());

    // Neither the dialog nor the field guide says when it opens or closes;
    // their state is watched where it lives (`open`, and the body's class).
    var watch = null;
    if (typeof MutationObserver === "function") {
      watch = new MutationObserver(function () {
        var next = host();
        if (notice.parentNode && notice.parentNode !== next) place(next);
      });
      watch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
      var dialogs = document.querySelectorAll("dialog");
      for (var i = 0; i < dialogs.length; i++) watch.observe(dialogs[i], { attributes: true, attributeFilter: ["open"] });
    }

    var text = document.createElement("span");
    text.textContent = "A newer version of the atlas is ready.";
    var reload = document.createElement("button");
    reload.type = "button";
    reload.className = "ghost-btn";
    reload.textContent = "Reload";
    reload.addEventListener("click", function () { location.reload(); });
    var later = document.createElement("button");
    later.type = "button";
    later.className = "ghost-btn";
    later.textContent = "Later";
    later.addEventListener("click", function () {
      if (watch) watch.disconnect();
      notice.remove();
    });

    // Filled a moment after the status region exists, so it is announced.
    setTimeout(function () {
      notice.append(text, reload, later);
      notice.classList.add("show");
    }, 60);
  }

  workers.addEventListener("controllerchange", function () {
    if (!controlled) { controlled = true; return; }
    if (shown) return;
    shown = true;
    show();
  });
})();
