// Hosting checks: the files that decide where the site lives (the manifest,
// the public URL, the generated pages) must work at a domain root and under
// the GitHub Pages project path alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');

test('the manifest starts and scopes the installed app at its own directory, at a root and under a project path', async () => {
  const manifest = JSON.parse(await read('manifest.webmanifest'));
  for (const base of ['https://atlas.example/', 'https://atlas.example/atlas-of-the-curious/']) {
    const at = value => new URL(value, new URL('manifest.webmanifest', base)).href;
    assert.equal(at(manifest.start_url), base);
    assert.equal(at(manifest.scope), base);
    for (const icon of manifest.icons) {
      assert.ok(at(icon.src).startsWith(base), icon.src);
      await readFile(new URL(icon.src, root));
    }
  }
});
