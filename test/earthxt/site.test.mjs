// Hosting checks: the files that decide where the site lives (the manifest,
// the public URL, the generated pages) must work at a domain root and under
// the GitHub Pages project path alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
// Width and height from a PNG's IHDR chunk.
const pngSize = bytes => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];

test('the manifest starts and scopes the installed app at its own directory, at a root and under a project path', async () => {
  const manifest = JSON.parse(await read('manifest.webmanifest'));
  for (const base of ['https://atlas.example/', 'https://atlas.example/atlas-of-the-curious/']) {
    const at = value => new URL(value, new URL('manifest.webmanifest', base)).href;
    assert.equal(at(manifest.start_url), base);
    assert.equal(at(manifest.scope), base);
    for (const icon of manifest.icons) {
      assert.ok(at(icon.src).startsWith(base), icon.src);
      const bytes = await readFile(new URL(icon.src, root));
      if (icon.type === 'image/png') assert.equal(pngSize(bytes).join('x'), icon.sizes, icon.src);
    }
  }
  // Launchers crop a maskable icon to a shape: there must be one, and a raster for platforms that take no SVG.
  assert.ok(manifest.icons.some(icon => icon.purpose === 'maskable' && icon.type === 'image/png'));
  assert.ok(manifest.icons.some(icon => icon.sizes === '192x192') && manifest.icons.some(icon => icon.sizes === '512x512' && icon.purpose === 'any'));
});

test('every page links one icon set: a PNG tab icon, the SVG master and an apple-touch-icon, all shipped', async () => {
  const pages = new Map([['index.html', await read('index.html')], ...[...generated].filter(([file]) => file.endsWith('.html') && file !== '404.html')]);
  for (const [file, html] of pages) {
    const links = [...html.matchAll(/<link rel="(icon|apple-touch-icon)" href="([^"]+)"/g)];
    assert.deepEqual(links.map(link => link[1]), ['icon', 'icon', 'apple-touch-icon'], file);
    for (const [, , href] of links) await readFile(new URL(href, new URL(file, root)));
  }
  assert.deepEqual(pngSize(await readFile(new URL('img/apple-touch-icon.png', root))), [180, 180]);
  // No glyph in the master: its star must not depend on the fonts of whoever rasterises it.
  assert.doesNotMatch(await read('img/icon.svg'), /<text\b/);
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

const { build } = await import('../../scripts/build-place-pages.mjs');
const generated = build();

test('the committed place pages, their index and the sitemap are what the generator writes today', async () => {
  for (const [file, text] of generated) assert.equal(await read(file).catch(() => null), text, `${file} is stale: run pnpm build`);
  const { readdir } = await import('node:fs/promises');
  const pages = (await readdir(new URL('places/', root), { recursive: true })).filter(name => name.endsWith('.html')).map(name => `places/${name.replaceAll('\\', '/')}`);
  assert.deepEqual(pages.sort(), [...generated.keys()].filter(file => file.startsWith('places/')).sort(), 'no stray page under places/');
});

test('every place page is a complete share target that leads into the atlas and to its neighbours', () => {
  const ids = [...generated.keys()].map(file => file.match(/^places\/([^/]+)\/index\.html$/)?.[1]).filter(Boolean);
  assert.equal(ids.length, 40);
  for (const id of ids) {
    const html = generated.get(`places/${id}/index.html`), url = `${site.url}places/${id}/`;
    assert.equal(attribute(html, 'rel="canonical"', 'href'), url);
    assert.equal(attribute(html, 'property="og:url"', 'content'), url);
    assert.equal(attribute(html, 'property="og:image"', 'content'), `${site.url}img/og-cover.png`);
    assert.equal(attribute(html, 'name="twitter:card"', 'content'), 'summary_large_image');
    const description = attribute(html, 'name="description"', 'content').replace(/&(?:#39|quot|amp|lt|gt);/g, '.');
    assert.ok(description.length >= 100 && description.length <= 160, `${id}: ${description.length}`);
    assert.ok(html.includes(`href="../../#/place/${id}"`) && html.includes(`href="../../#/globe/place/${id}"`), id);
    // Local links resolve to shipped files: neighbours, the index, the root.
    for (const [, href] of html.matchAll(/<a\b[^>]*\bhref="([^"#]*)[^"]*"/g)) {
      if (/^[a-z]+:/.test(href)) continue;
      const target = new URL(href, `https://x.invalid/places/${id}/`).pathname.slice(1);
      assert.ok(target === '' || generated.has(`${target}index.html`) || /^(credits|about)\/$/.test(target), `${id}: ${href}`);
    }
  }
  const hub = generated.get('places/index.html');
  for (const id of ids) assert.ok(hub.includes(`href="${id}/"`), id);
  assert.equal(attribute(hub, 'rel="canonical"', 'href'), `${site.url}places/`);
});

test('the sitemap lists the home page, the index and every place by absolute URL, once', () => {
  const urls = [...generated.get('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(urls.every(url => url.startsWith(site.url) && url.endsWith('/')));
  assert.equal(urls[0], site.url);
  assert.ok(urls.includes(`${site.url}places/`));
  assert.equal(urls.filter(url => /\/places\/[^/]+\/$/.test(url)).length, 40);
});

test('the credits page carries the required attribution and the vendored licence word for word, and every page links to it', async () => {
  const credits = generated.get('credits/index.html');
  const decode = html => html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const text = decode(credits).replace(/\s+/g, ' ');
  const readme = await read('earthxt/data/README.md');
  const required = readme.match(/^### Required attribution\n([\s\S]*?)(?=^## )/m)[1].trim().split('\n').filter(Boolean);
  assert.ok(required.length >= 13);
  for (const line of required) assert.ok(text.includes(line.replace(/^- /, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')), line);
  assert.ok(decode(credits).includes((await read('vendor/pretext/LICENSE')).trim()));
  assert.equal(await read('vendor/pretext/LICENSE'), await read('node_modules/@chenglou/pretext/LICENSE').catch(() => read('vendor/pretext/LICENSE')));
  assert.match(credits, /naturalearthdata\.com\/about\/terms-of-use\//);
  assert.ok(credits.includes(`href="${site.repository}"`));
  assert.doesNotMatch(credits, /<script\b/);
  assert.match(await read('index.html'), /<footer[\s\S]*href="credits\/"[\s\S]*<\/footer>/);
  assert.match(await read('earthxt/index.html'), /href="\.\.\/credits\/"/);
  for (const [file, html] of generated) {
    if (file.startsWith('places/')) assert.ok(html.includes(`href="${'../'.repeat(file.split('/').length - 1)}credits/"`), file);
  }
});

test('every page ships the same meta CSP, without directives a meta element cannot deliver', async () => {
  const { CSP } = await import('../../scripts/page-shell.mjs');
  assert.doesNotMatch(CSP, /frame-ancestors|report-uri|report-to|sandbox/);
  const policy = html => html.match(/<meta http-equiv="Content-Security-Policy"\s+content="([^"]+)">/)[1];
  for (const file of ['index.html', 'earthxt/index.html']) assert.equal(policy(await read(file)), CSP, file);
  for (const [file, html] of generated) if (file.endsWith('.html')) assert.equal(policy(html), CSP, file);
});

test('the 404 page resolves its links from the project path at any depth and stays out of the index', () => {
  const html = generated.get('404.html');
  const base = html.match(/<base href="([^"]+)">/);
  assert.equal(base[1], new URL(site.url).pathname);
  // The base precedes every element that carries a URL.
  assert.ok(base.index < html.search(/<(?:link|script|a)\b/));
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(html, /rel="canonical"|og:url|\.\.\//);
  assert.ok(!generated.get('sitemap.xml').includes('404'));
});

test('the social preview image is the size the meta tags declare and light enough for scrapers', async () => {
  const bytes = await readFile(new URL('img/og-cover.png', root));
  assert.deepEqual(pngSize(bytes), [1200, 630]);
  assert.ok(bytes.length < 300_000, `${bytes.length} bytes`);
});

test('generated pages have one banner, one main and one contentinfo, and nothing outside them', () => {
  for (const [file, html] of generated) {
    if (!file.endsWith('.html')) continue;
    const body = html.slice(html.indexOf('<body>'));
    for (const tag of ['main', 'footer']) assert.equal(body.split(`<${tag}`).length - 1, 1, `${file}: ${tag}`);
    assert.equal(body.split('<header>').length - 1, file === '404.html' ? 0 : 1, file);
    const outside = body.replace(/<header>[\s\S]*?<\/header>|<main>[\s\S]*<\/main>|<footer[\s\S]*<\/footer>/g, '').replace(/<[^>]+>/g, '').trim();
    assert.equal(outside, '', file);
  }
});

test('place pages carry structured data that parses, matches the page and cannot close its own element', async () => {
  const { coordinates } = await import('../../scripts/build-place-pages.mjs');
  assert.deepEqual(coordinates({ coordinates: '34.061° N, -4.979° E' }), { latitude: 34.061, longitude: -4.979 });
  assert.deepEqual(coordinates({ coordinates: '19.917° S, 67.846° W' }), { latitude: -19.917, longitude: -67.846 });
  let count = 0;
  const within = new Map();
  for (const [file, html] of generated) {
    const id = file.match(/^places\/([^/]+)\/index\.html$/)?.[1];
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(blocks.length, id ? 1 : 0, file);
    if (!id) continue;
    count++;
    assert.ok(!blocks[0][1].includes('<'), file);
    const [place, crumbs] = JSON.parse(blocks[0][1])['@graph'];
    assert.equal(place.url, `${site.url}places/${id}/`);
    assert.ok(html.includes(`<h1>${place.name.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}</h1>`), file);
    assert.ok(Math.abs(place.geo.latitude) <= 90 && Math.abs(place.geo.longitude) <= 180);
    assert.deepEqual(crumbs.itemListElement.map(item => item.item), [site.url, `${site.url}places/`, place.url]);
    // Each Country is one country by its plain name, never the display string.
    within.set(id, [place.containedInPlace].flat().map(country => country.name));
    for (const country of [place.containedInPlace].flat()) {
      assert.equal(country['@type'], 'Country');
      assert.match(country.name, /^[^/()]+$/, file);
    }
  }
  assert.equal(count, 40);
  assert.deepEqual(within.get('libyan-glass-desert'), ['Egypt', 'Libya']);
  assert.deepEqual(within.get('danum-valley'), ['Malaysia']);
  // The validator counts countries with the same reading (as does countryCount in js/app.js).
  const { countriesOf } = await import('../../scripts/validate-data.mjs');
  assert.deepEqual(countriesOf('Poland / Belarus'), ['Poland', 'Belarus']);
  assert.deepEqual(countriesOf('Malaysia (Borneo)'), ['Malaysia']);
  // Still no executable inline script anywhere.
  for (const [file, html] of generated) assert.doesNotMatch(html, /<script(?![^>]*\b(?:src=|type="application\/ld\+json"))/, file);
});

test('the head of index.html preloads exactly what its stylesheet and module scripts pull in', async () => {
  const { staticClosure } = await import('../../scripts/build-sw.mjs');
  const html = await read('index.html');
  const hrefs = rel => [...html.matchAll(new RegExp(`<link rel="${rel}" href="([^"]+)"`, 'g'))].map(match => match[1]);
  const scripts = new Set([...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]));
  // Follow the graph from the page without its hints, or they would vouch for themselves.
  const { mkdtemp, cp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const copy = await mkdtemp(join(tmpdir(), 'atlas-head-'));
  try {
    for (const dir of ['css', 'js', 'vendor']) await cp(new URL(dir, root), join(copy, dir), { recursive: true });
    await writeFile(join(copy, 'index.html'), html.replace(/<link rel="(?:modulepreload|preload)"[^>]*>/g, ''));
    const closure = [...staticClosure(copy, 'index.html')];
    assert.deepEqual(hrefs('modulepreload').sort(), closure.filter(file => file.endsWith('.js') && !scripts.has(file)).sort());
    assert.deepEqual(hrefs('preload').sort(), closure.filter(file => file.endsWith('.css') && !hrefs('stylesheet').includes(file)).sort());
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
  assert.ok(html.indexOf('rel="preload"') < html.indexOf('rel="stylesheet"'));
});
