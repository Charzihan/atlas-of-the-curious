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

const site = JSON.parse(await read('site.json'));
// The attribute `value` of the one tag in `html` matching `selector` (a regex source for the tag's identifying attribute).
const attribute = (html, selector, value) => {
  const tags = html.match(/<(?:meta|link)\b[^>]*>/g).filter(tag => new RegExp(selector).test(tag));
  assert.equal(tags.length, 1, selector);
  return tags[0].match(new RegExp(`\\b${value}="([^"]*)"`))?.[1];
};

test('site.json is the one source of the public URL, and the hand-written head of index.html agrees with it', async () => {
  const url = new URL(site.url);
  assert.equal(url.protocol, 'https:');
  assert.ok(url.pathname.endsWith('/') && !url.search && !url.hash);
  const html = await read('index.html');
  assert.equal(attribute(html, 'rel="canonical"', 'href'), site.url);
  assert.equal(attribute(html, 'property="og:url"', 'content'), site.url);
  for (const image of ['property="og:image"', 'name="twitter:image"']) {
    const href = attribute(html, image, 'content');
    assert.ok(href.startsWith(site.url), href);
    await readFile(new URL(href.slice(site.url.length), root));
  }
  assert.equal(attribute(html, 'property="og:site_name"', 'content'), site.name);
  // One description everywhere, short enough not to be cut in a result or a card.
  const description = attribute(html, 'name="description"', 'content');
  assert.ok(description.length <= 155, String(description.length));
  assert.equal(attribute(html, 'property="og:description"', 'content'), description);
  assert.equal(attribute(html, 'name="twitter:description"', 'content'), description);
});
