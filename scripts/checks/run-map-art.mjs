/* Dev-only: run just the map-art checks (scripts/checks/map-art.mjs and
   map-art-extra.mjs) without the rest of the smoke suite. Both also run in
   `pnpm smoke`. --extra-only skips the first, slower half.
     node scripts/checks/run-map-art.mjs [--extra-only] */
import { startServer, launchChromium, INSTALL_HINT, describeTimingMode } from "../browser-harness.mjs";
import { runMapArtChecks } from "./map-art.mjs";
import { runMapArtExtraChecks } from "./map-art-extra.mjs";

const { browser, reason } = await launchChromium();
if (!browser) {
  console.error(`error: ${reason}\n  install with: ${INSTALL_HINT}`);
  process.exit(1);
}
let failed = false;
console.log(describeTimingMode());
const server = await startServer();
try {
  if (!process.argv.includes("--extra-only")) await runMapArtChecks(browser, server.origin);
  await runMapArtExtraChecks(browser, server.origin);
} catch (err) {
  console.error(err.stack || err.message);
  failed = true;
} finally {
  await server.stop();
  await browser.close();
}
console.log(failed ? "\nmap art checks FAILED" : "\nmap art checks OK");
process.exit(failed ? 1 : 0);
