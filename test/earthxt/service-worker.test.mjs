import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { root, runtimeGraph } from '../../scripts/earthxt/graph.mjs';

const source = await readFile(new URL('sw.js', root), 'utf8');
const { CORE, CACHE, PREFIX } = runInNewContext(`${source}\n({ CORE, CACHE, PREFIX });`, { self: { addEventListener() {} } });

test('service worker precaches every globe dependency', async () => {
  assert.equal(CACHE, 'atlas-of-the-curious-v19');
  assert.ok(CACHE.startsWith(PREFIX));
  assert.ok(CORE.includes('/earthxt/'));
  for (const file of (await runtimeGraph()).keys()) assert.ok(CORE.includes(`/${file}`.replace(/\/index\.html$/, '/')), file);
});

// The real sw.js over an in-memory Cache Storage. `fetch` answers each request;
// `names` are caches the origin already holds (this site's and other projects').
const ROOT = 'https://atlas.example', SUB = 'https://atlas.example/atlas-of-the-curious/';
const answer = (url, status = 200, extra = {}) => ({ url, status, ok: status >= 200 && status < 300, type: 'basic', redirected: false, clone() { return this; }, ...extra });
function worker({ scope, fetch = async request => answer(request.url), names = [] }) {
  const handlers = new Map(), stores = new Map(names.map(name => [name, new Map()])), requests = [];
  const tracked = async request => { requests.push(request); return fetch(request); };
  const keyOf = key => typeof key === 'string' ? key : key.url;
  const cache = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    const add = async request => {
      const response = await tracked(request);
      if (!response.ok) throw new TypeError('bad response');
      store.set(keyOf(request), response);
    };
    return { add, addAll: async requests => { for (const request of requests) await add(request); },
      put: async (key, response) => { store.set(keyOf(key), response); }, match: async key => store.get(keyOf(key)) };
  };
  class Response { static redirect(url) { return { redirect: url }; } static error() { return { error: true }; } }
  runInNewContext(source, {
    URL, Request, Response,
    self: { location: { origin: ROOT }, registration: scope && { scope }, clients: { claim: async () => {} },
      addEventListener: (name, callback) => handlers.set(name, callback), skipWaiting() {} },
    fetch: tracked,
    caches: { open: async name => cache(name), keys: async () => [...stores.keys()], delete: async name => stores.delete(name),
      match: async () => { throw new Error('origin-wide caches.match must not be used'); } },
  });
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));
  const lifecycle = name => new Promise(resolve => handlers.get(name)({ waitUntil: promise => promise.then(resolve) }));
  const request = async (url, mode = 'no-cors') => {
    let response;
    handlers.get('fetch')({ request: mode === 'navigate' ? { method: 'GET', mode, url } : new Request(url), respondWith: promise => { response = promise; } });
    const result = await response;
    await settle();
    return result;
  };
  return { stores, requests, install: () => lifecycle('install'), activate: () => lifecycle('activate'), request, navigate: url => request(url, 'navigate'),
    own: () => stores.get(CACHE) };
}
const offline = async () => { throw new Error('offline'); };

test('precache and runtime fills bypass the HTTP cache and stay inside the scope', async () => {
  const sw = worker({ scope: SUB });
  await sw.install();
  assert.ok(sw.requests.length > 40);
  for (const request of sw.requests) {
    assert.equal(request.cache, 'no-cache');
    assert.ok(request.url.startsWith(SUB), request.url);
  }
  assert.ok(sw.own().has(`${SUB}earthxt/data/world.json`));
  assert.equal(new Set(sw.requests.map(request => request.url)).size, sw.requests.length, 'no file is fetched twice');
  await sw.request(`${SUB}js/not-precached.js`);
  assert.equal(sw.requests.at(-1).cache, 'no-cache');
  assert.equal(sw.requests.at(-1).url, `${SUB}js/not-precached.js`);
});

test('activation deletes this site\'s older caches and leaves every other project\'s alone', async () => {
  const sw = worker({ scope: SUB, names: ['atlas-of-the-curious-v17', 'portfolio-v3', 'another-project-assets'] });
  await sw.install();
  await sw.activate();
  assert.deepEqual([...sw.stores.keys()].sort(), ['another-project-assets', CACHE, 'portfolio-v3'].sort());
});

test('an error response is passed on but never stored or replayed', async () => {
  let status = 404;
  const sw = worker({ scope: SUB, fetch: async request => answer(request.url, request.url.endsWith('new-module.js') ? status : 200) });
  await sw.install();
  const size = sw.own().size;
  assert.equal((await sw.request(`${SUB}js/new-module.js`)).status, 404);
  assert.equal(sw.own().size, size);
  status = 200;
  assert.equal((await sw.request(`${SUB}js/new-module.js`)).status, 200);
  assert.equal(sw.own().size, size + 1);
  // Opaque and redirected answers are not this site's files either.
  for (const extra of [{ type: 'opaque' }, { redirected: true }]) {
    const odd = worker({ scope: SUB, fetch: async request => answer(request.url, 200, request.url.endsWith('odd.js') ? extra : {}) });
    await odd.install();
    await odd.request(`${SUB}js/odd.js`);
    assert.equal(odd.own().has(`${SUB}js/odd.js`), false);
  }
});

test('a failed navigation leaves the stored page intact, and query strings add no entries', async () => {
  let mode = 'ok';
  const sw = worker({ scope: SUB, fetch: async request => {
    if (mode === 'offline') throw new Error('offline');
    return answer(request.url, mode === 'ok' ? 200 : 503, { body: mode });
  } });
  await sw.install();
  const size = sw.own().size;
  mode = '503';
  assert.equal((await sw.navigate(SUB)).status, 503);
  mode = 'offline';
  assert.equal((await sw.navigate(SUB)).body, 'ok');
  mode = 'ok';
  for (const query of ['?q=salt', '?q=ice', '?cat=desert', 'index.html', 'index.html?utm_source=x']) await sw.navigate(SUB + query);
  assert.equal(sw.own().size, size);
  mode = 'offline';
  for (const query of ['?q=salt', 'index.html', '#/globe']) assert.equal((await sw.navigate(SUB + query)).body, 'ok');
});

test('offline navigations get their own page or a redirect to one that works, at the root and under a subpath', async () => {
  for (const [base, scope] of [[`${ROOT}/`, undefined], [SUB, SUB]]) {
    let online = true;
    const sw = worker({ scope, fetch: async request => { if (!online) throw new Error('offline'); return answer(request.url); } });
    await sw.install();
    await sw.navigate(`${base}places/angkor-wat/`);
    online = false;
    // The atlas page resolves its assets relative to the root, so it is never
    // served in place at another depth.
    for (const [path, expected] of [
      ['', { url: base }], ['earthxt/', { url: `${base}earthxt/` }], ['earthxt/?bench', { url: `${base}earthxt/` }],
      ['earthxt/somewhere', { url: `${base}earthxt/` }],
      ['places/angkor-wat/', { url: `${base}places/angkor-wat/` }], ['places/angkor-wat/index.html', { url: `${base}places/angkor-wat/` }],
      ['places/petra/', { redirect: `${base}#/place/petra` }], ['places/petra/index.html', { redirect: `${base}#/place/petra` }],
      ['places/', { redirect: base }], ['nonexistent/page', { redirect: base }],
    ]) {
      const response = await sw.navigate(base + path);
      for (const [key, value] of Object.entries(expected)) assert.equal(response[key], value, path);
    }
  }
  // With nothing stored at all the root cannot redirect to itself.
  const empty = worker({ scope: SUB, fetch: offline });
  assert.equal((await empty.navigate(SUB)).error, true);
});
