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
   .ghost-btn) and sets the one thing they lack itself. */
(function () {
  "use strict";
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker) return;
  var workers = navigator.serviceWorker;
  var controlled = !!workers.controller;
  var shown = false;

  function show() {
    var notice = document.createElement("div");
    notice.className = "toast update-notice";
    notice.setAttribute("role", "status");
    notice.style.pointerEvents = "auto"; // .toast is a passing message; this one has buttons
    document.body.appendChild(notice);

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
    later.addEventListener("click", function () { notice.remove(); });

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
