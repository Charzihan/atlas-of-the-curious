/* Shared plumbing for the headless-browser checks (scripts/check-text.mjs,
   scripts/smoke.mjs, scripts/checks/*.mjs and scripts/earthxt/smoke*.mjs):
   pick a free port, run the project's own dev server on it, open Playwright's
   Chromium, and — for the checks that hold a frame to a budget — decide what a
   missed budget means (ATLAS_TIMING) and measure the frame in main-thread CPU
   time rather than in vsync intervals (cpuMeter).

   Nothing here ships with the site — it is development tooling only. */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// Ask the OS for an unused port, then hand it to server.mjs. There is a
// microscopic race between closing this probe and the server binding; on a
// developer machine or CI runner that is fine.
export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// Starts server.mjs and resolves once it reports that it is listening.
export async function startServer({ timeoutMs = 10000 } = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ["server.mjs", String(port)], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, HOST: "127.0.0.1" }
  });

  const origin = `http://127.0.0.1:${port}`;
  const stop = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
    });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`dev server did not start within ${timeoutMs}ms`));
    }, timeoutMs);
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (out.includes(String(port))) { clearTimeout(timer); resolve(); }
    });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`dev server exited early (code ${code})`));
    });
  });

  return { origin, port, stop };
}

// Loads Playwright lazily so a missing devDependency is a clear message
// rather than an import crash. Returns null when it cannot be used.
export async function launchChromium(options = {}) {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (err) {
    return { browser: null, reason: `playwright is not installed (${err.message})` };
  }
  try {
    const browser = await chromium.launch({ ...options });
    return { browser, reason: null };
  } catch (err) {
    // Playwright's launch error carries a multi-line install banner; the first
    // line is the actual reason.
    const first = String(err.message).split("\n")[0].trim();
    return { browser: null, reason: `chromium could not be launched (${first})` };
  }
}

/* Where a check writes a screenshot.

   Several checks take pictures as they go (the sky, the serif atlas, a story
   set into a country). The committed copies under docs/screenshots/ are
   documentation, and a test run used to overwrite them every time, leaving
   the working tree dirty with pixel-noise diffs. A run now writes to the
   git-ignored test-results/screenshots/; set ATLAS_UPDATE_SCREENSHOTS=1 to
   refresh the committed pictures on purpose. Paths are resolved from the
   repository root, not from the directory the command was run in. */
export const UPDATING_SCREENSHOTS = /^(1|true|yes)$/i.test(process.env.ATLAS_UPDATE_SCREENSHOTS || "");
export function screenshotPath(name) {
  const dir = path.join(root, UPDATING_SCREENSHOTS ? "docs/screenshots" : "test-results/screenshots");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

export const INSTALL_HINT =
  "pnpm add -D playwright && pnpm exec playwright install --with-deps chromium";

/* ---------------------------------------------------------------------- *
 * Timing budgets                                                         *
 * ---------------------------------------------------------------------- *
 * The suites make two kinds of claim. Functional ones (a label overlaps
 * nothing, the dialog opens the right place, zero pretext calls on the main
 * thread) are true or false on any machine. Timing ones (a frame costs at most
 * so many milliseconds) depend on the machine and on what else it is doing.
 * They used to share one exit code, so a slow runner turned ten minutes of
 * deterministic checks red. Every timing assertion now goes through
 * `timingCheck`, and one environment variable says what a miss means:
 *
 *   ATLAS_TIMING=enforce  (default) a missed budget fails the run
 *   ATLAS_TIMING=report   a missed budget prints a warning; the exit code is
 *                         decided by the functional checks alone (CI uses this)
 *   ATLAS_TIMING=off      budgets are not judged at all
 *
 * The measurements themselves are taken and printed in every mode — several
 * count-based checks ride on the same frames — and the count-based checks
 * (main-thread layout calls, LayoutCount, placements) are never routed through
 * here: they are enforced always.                                          */
const TIMING_MODES = ["enforce", "report", "off"];
export const TIMING_MODE = (() => {
  const raw = (process.env.ATLAS_TIMING || "enforce").trim().toLowerCase();
  if (!TIMING_MODES.includes(raw)) {
    throw new Error(`ATLAS_TIMING must be one of ${TIMING_MODES.join(", ")} (got "${raw}")`);
  }
  return raw;
})();

let timingMisses = 0;
// One line per run, so a log always says under which rule it was produced.
export function describeTimingMode() {
  return {
    enforce: "timing budgets: enforced (ATLAS_TIMING=report to warn instead, =off to skip)",
    report: "timing budgets: reported, not enforced (ATLAS_TIMING=report)",
    off: "timing budgets: not judged (ATLAS_TIMING=off); the numbers are still printed"
  }[TIMING_MODE];
}
export const timingMissCount = () => timingMisses;

// The one door every frame-time assertion goes through. `fail` is the suite's
// own failure sink; without one a miss throws, for the suites built on
// node:assert. Returns whether the budget held.
export function timingCheck(ok, message, fail) {
  if (ok || TIMING_MODE === "off") return !!ok;
  timingMisses++;
  if (TIMING_MODE === "report") {
    console.warn(`  timing (reported, not enforced): ${message}`);
    return false;
  }
  if (fail) fail(message);
  else throw new Error(message);
  return false;
}

/* What a frame may cost the main thread on the flat map at 1280x800 with the
   sea adrift, unthrottled, in milliseconds of *thread CPU time* per frame.

   Calibrated on the machine these checks were written on (4 cores, no GPU:
   Chromium rasterises and composites in software). Some thirty 120-frame
   samples there read script 2.9–3.4 ms and all main-thread tasks 9.6–11.6 ms
   per frame, creeping to 4.1 ms and 12.7 ms at worst while other suites ran
   beside them and the load average stood at 12–17 (the frame *interval* in
   those same samples went from 27 ms to 170 ms).

     script 5 ms  JavaScript alone. Four of these is 20 ms, so a machine four
                  times slower still has a third of a 30 fps frame left for
                  style and paint — the claim the old "holds 30 fps under a 4x
                  CPU throttle" budget was reaching for.
     task  15 ms  everything the main thread did for the frame: script, style,
                  layout, paint and, without a GPU, canvas raster. A second
                  full-size canvas or a per-frame layout shows up here even
                  when the script did not change.

   Tried against the real page with a busy loop added to every frame: 3 ms
   more script per frame fails (5.8 ms measured), 1.5 ms more passes (4.5 ms).
   A regression smaller than about half the current cost is therefore not
   caught here — the like-for-like comparisons in the individual checks
   (serif against monospace, clouds against sprites, the open ocean against
   the sea it replaced) are tighter. A busy machine does not fail: thread time
   does not advance while the thread is descheduled.                        */
export const FRAME_CPU_BUDGET = { script: 5, task: 15 };

/* Measures what N animation frames cost the page's main thread.

   The budgets used to be requestAnimationFrame intervals. Those measure the
   display pipeline: in headless Chromium without a GPU the interval is set by
   the software compositor in another process (about 27 ms a frame at 1280x800
   on the calibration machine with the page's own frame() taking 3 ms), it is
   quantised to whole vsyncs under a CPU throttle, and it doubles when another
   job shares the machine. None of that is the page's JavaScript.

   CDP's Performance domain keeps running totals of TaskDuration,
   ScriptDuration, LayoutDuration and RecalcStyleDuration for the main thread.
   Asked for the `threadTicks` time domain it accumulates them in thread CPU
   time, which is independent of vsync, of the compositor and of how busy the
   machine is. `measure` reads the totals either side of a page function that
   waits out `frames` frames and divides. Where the browser refuses thread
   ticks the meter falls back to wall-clock totals and says so in `domain`.  */
export async function cpuMeter(context, page) {
  const cdp = await context.newCDPSession(page);
  let domain = "threadTicks";
  try {
    await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
  } catch {
    domain = "timeTicks";
    await cdp.send("Performance.enable");
  }
  const totals = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const by = Object.create(null);
    for (const m of metrics) by[m.name] = m.value;
    return by;
  };
  const perFrame = (a, b, frames) => {
    const ms = (name) => ((b[name] || 0) - (a[name] || 0)) * 1000 / frames;
    return {
      frames, domain,
      task: ms("TaskDuration"), script: ms("ScriptDuration"),
      layout: ms("LayoutDuration"), style: ms("RecalcStyleDuration")
    };
  };
  return {
    cdp, domain,
    // `run` is a page function (or expression) that resolves after `frames`
    // frames; its own result is handed back beside the cost.
    async measure(run, arg, frames) {
      const before = await totals();
      const result = await page.evaluate(run, arg);
      const after = await totals();
      const n = frames || (result && result.frames);
      if (!n) throw new Error("cpuMeter.measure needs a frame count");
      return { result, cpu: perFrame(before, after, n) };
    },
    detach: () => cdp.detach().catch(() => {})
  };
}

// The better of several samples: "how much does this cost when it is the thing
// running", the rule scripts/checks/ocean.mjs already used for its intervals.
export function cheapest(samples) {
  return samples.reduce((best, s) => (s.cpu.task < best.cpu.task ? s : best));
}

export const fmtCpu = (c) =>
  `task ${c.task.toFixed(2)}ms, script ${c.script.toFixed(2)}ms, ` +
  `style ${c.style.toFixed(2)}ms, layout ${c.layout.toFixed(2)}ms per frame`;

// The two absolute budgets, judged together. `what` names the frame.
export function checkFrameCpu(what, cpu, fail, budget = FRAME_CPU_BUDGET) {
  for (const key of ["script", "task"]) {
    timingCheck(
      cpu[key] <= budget[key],
      `${what}: main-thread ${key} ${cpu[key].toFixed(2)}ms per frame (budget ${budget[key]}ms)`,
      fail
    );
  }
}
