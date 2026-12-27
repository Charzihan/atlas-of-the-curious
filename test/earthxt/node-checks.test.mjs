/* The Node-only halves of the browser checks, run with the unit tests.

   scripts/checks/map-art-geometry.mjs and the geometry half of
   scripts/checks/clouds.mjs need no browser, but nothing ran them: the first
   was reachable from no command at all. They stay where they are (their
   browser halves live beside them) and are driven from here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runCloudGeometryChecks } from '../../scripts/checks/clouds.mjs';

const run = promisify(execFile);

test('map reading-view geometry: holes, notches, clearances, outline clustering', async () => {
  // A script of top-level assertions that installs its own OffscreenCanvas
  // stub, so it runs in a process of its own. A failed assertion exits 1.
  const script = fileURLToPath(new URL('../../scripts/checks/map-art-geometry.mjs', import.meta.url));
  const { stdout } = await run(process.execPath, [script], { timeout: 60_000 });
  assert.match(stdout, /PASS\s*$/);
});

test('cloud outlines: twenty different drawings, balanced, closed and inside their bounds', () => {
  const geometry = runCloudGeometryChecks();
  assert.equal(geometry.count, 20);
  assert.ok(geometry.widest >= geometry.narrowest && geometry.tallest > 0);
});
