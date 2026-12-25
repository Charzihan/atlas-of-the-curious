import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { root, runtimeGraph } from '../../scripts/earthxt/graph.mjs';

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generate, staticClosure } from '../../scripts/build-sw.mjs';

const source = await readFile(new URL('sw.js', root), 'utf8');
const lists = runInNewContext(`${source}\n({ SHELL, LATER, CORE, CACHE, PREFIX });`, { self: { addEventListener() {} } });
const { CACHE, PREFIX } = lists, [SHELL, LATER, CORE] = [lists.SHELL, lists.LATER, lists.CORE].map(list => [...list]);
const dir = fileURLToPath(root);
const shipped = path => existsSync(new URL(`.${path.endsWith('/') ? `${path}index.html` : path}`, root));

test('the precache block of sw.js is what scripts/build-sw.mjs writes for this tree', () => {
  assert.equal(source, generate(dir, source), 'run: pnpm build-sw');
  assert.equal(generate(dir, generate(dir, source)), source, 'the generator is idempotent');
  assert.match(CACHE, /^atlas-of-the-curious-v\d{10}$/);
  assert.ok(CACHE.startsWith(PREFIX));
  // The name follows the shipped bytes and the worker's own code.
  assert.notEqual(generate(dir, source.replace('"fetch"', '"fetch" ')).match(/const CACHE = [^;]+/)[0], source.match(/const CACHE = [^;]+/)[0]);
});

test('every listed file exists once, and the flat atlas starts from SHELL alone', () => {
  assert.equal(new Set(CORE).size, CORE.length);
  for (const path of CORE) assert.ok(shipped(path), path);
  for (const file of staticClosure(dir, 'index.html')) assert.ok(SHELL.includes(`/${file}`.replace(/\/index\.html$/, '/')), file);
  assert.ok(SHELL.includes('/') && SHELL.includes('/js/text-worker.js') && SHELL.includes('/manifest.webmanifest'));
  // Megabytes a first visit may never draw stay out of the install, and the
  // social image and the raw raster beside a packed one are never stored.
  assert.ok(!SHELL.some(path => path.startsWith('/earthxt/')));
  assert.ok(!CORE.some(path => /og-cover|\/img\/og\//.test(path)));
  const packed = existsSync(new URL('earthxt/data/world.bin.pack', root));
  assert.equal(CORE.includes('/earthxt/data/world.bin'), !packed);
  assert.equal(CORE.includes('/earthxt/data/world.bin.pack'), packed);
});

test('service worker precaches every globe dependency', async () => {
  assert.ok(LATER.includes('/earthxt/'));
  for (const file of (await runtimeGraph()).keys()) {
    // The raw raster is only a fallback once a packed one ships.
    if (file === 'earthxt/data/world.bin' && !CORE.includes(`/${file}`)) continue;
    assert.ok(CORE.includes(`/${file}`.replace(/\/index\.html$/, '/')), file);
  }
});

// The real sw.js over an in-memory Cache Storage. `fetch` answers each request;
// `names` are caches the origin already holds (this site's and other projects').
const ROOT = 'https://atlas.example', SUB = 'https://atlas.example/atlas-of-the-curious/';
const answer = (url, status = 200, extra = {}) => ({ url, status, ok: status >= 200 && status < 300, type: 'basic', redirected: false, clone() { return this; }, ...extra });
function worker({ scope, fetch = async request => answer(request.url), names = [], saveData = false, selfMessage = true, open = [] }) {
  // The pages of this site that are open, as the worker sees them.
  const navigated = [], windows = open.map(url => ({ url, navigate: async to => { navigated.push(to); } }));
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
    self: { location: { origin: ROOT }, clients: { claim: async () => {}, matchAll: async options => (options.type === 'window' ? windows : []) }, navigator: { connection: { saveData } },
      // A worker may post to itself; `selfMessage: false` is a browser that does not deliver that.
      registration: scope && { scope, active: selfMessage ? { postMessage: data => { queueMicrotask(() => message(data)); } } : undefined },
      addEventListener: (name, callback) => handlers.set(name, callback), skipWaiting() {} },
    fetch: tracked,
    caches: { open: async name => cache(name), keys: async () => [...stores.keys()], delete: async name => stores.delete(name),
      match: async () => { throw new Error('origin-wide caches.match must not be used'); } },
  });
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));
  const lifecycle = name => new Promise(resolve => handlers.get(name)({ waitUntil: promise => promise.then(resolve) }));
  // Work an event keeps the worker alive for; `idle` resolves once it is done.
  const pending = [];
  const idle = async () => { while (pending.length) await pending.pop(); await settle(); };
  // A message event: from the worker to itself, or from a page. Returns how many promises it was asked to wait for.
  const message = data => {
    const held = pending.length;
    handlers.get('message')?.({ data, waitUntil: promise => { pending.push(promise); } });
    return pending.length - held;
  };
  const request = async (url, mode = 'no-cors') => {
    let response;
    handlers.get('fetch')({ request: mode === 'navigate' ? { method: 'GET', mode, url } : new Request(url),
      respondWith: promise => { response = promise; }, waitUntil: promise => { pending.push(promise); } });
    const result = await response;
    await settle();
    return result;
  };
  return { stores, requests, navigated, idle, message, held: () => pending.length, install: () => lifecycle('install'), activate: () => lifecycle('activate'), request, navigate: url => request(url, 'navigate'),
    own: () => stores.get(CACHE) };
}
const offline = async () => { throw new Error('offline'); };

const urls = (paths, base = SUB) => paths.map(path => base + path.slice(1));

test('precache and runtime fills bypass the HTTP cache and stay inside the scope', async () => {
  const sw = worker({ scope: SUB });
  await sw.install();
  assert.deepEqual(sw.requests.map(request => request.url), urls(SHELL), 'install stores the shell and nothing else');
  await sw.activate();
  await sw.idle();
  assert.deepEqual(sw.requests.map(request => request.url), urls(CORE), 'the rest follows after activation, no file twice');
  assert.deepEqual([...sw.own().keys()].sort(), urls(CORE).sort());
  for (const request of sw.requests) assert.equal(request.cache, 'no-cache');
  await sw.request(`${SUB}js/not-precached.js`);
  assert.equal(sw.requests.at(-1).cache, 'no-cache');
  assert.equal(sw.requests.at(-1).url, `${SUB}js/not-precached.js`);
  // The raw raster a browser without DecompressionStream asks for is not in
  // the lists; it is stored when the globe first fetches it.
  await sw.request(`${SUB}earthxt/data/world.bin`);
  assert.ok(sw.own().has(`${SUB}earthxt/data/world.bin`));
});

test('the background fetch resumes on a later visit, shares a download in flight, and respects the data saver', async () => {
  // Cut short: the first run loses everything after the globe page.
  let online = true;
  const sw = worker({ scope: SUB, fetch: async request => {
    if (!online && !request.url.endsWith('/earthxt/')) throw new Error('offline');
    return answer(request.url);
  } });
  await sw.install();
  online = false;
  await sw.activate();
  await sw.idle();
  assert.ok(sw.own().has(`${SUB}earthxt/`) && !sw.own().has(`${SUB}earthxt/data/world.json`));
  online = true;
  await sw.navigate(SUB);
  await sw.idle();
  assert.deepEqual([...sw.own().keys()].sort(), urls(CORE).sort());
  const count = sw.requests.length;
  await sw.navigate(SUB);
  await sw.idle();
  assert.equal(sw.requests.length, count + 1, 'a complete cache costs a later visit nothing but its own page');

  // A page asks for the first background file while its copy is on the way.
  const first = SUB + LATER[0].slice(1);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const slow = worker({ scope: SUB, fetch: async request => { if (request.url === first) await gate; return answer(request.url); } });
  await slow.install();
  await slow.activate();
  await new Promise(resolve => setTimeout(resolve, 5));
  const asked = slow.request(first);
  release();
  assert.equal((await asked).url, first);
  await slow.idle();
  assert.equal(slow.requests.filter(request => request.url === first).length, 1);

  const lean = worker({ scope: SUB, saveData: true });
  await lean.install();
  await lean.activate();
  await lean.navigate(SUB);
  await lean.idle();
  assert.deepEqual([...lean.own().keys()].sort(), urls(SHELL).sort());
  await lean.request(`${SUB}earthxt/app.js`);
  assert.ok(lean.own().has(`${SUB}earthxt/app.js`), 'still stored when a page asks for it');
});

test('the background fetch runs inside an event of its own, so the browser does not stop the worker part-way', async () => {
  // Activation must not wait for it (requests are held back until activation
  // ends), so an event has to: the worker's message to itself, or the page's.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = SUB + LATER[0].slice(1);
  const slowly = async request => { if (request.url === first) await gate; return answer(request.url); };
  const sw = worker({ scope: SUB, fetch: slowly });
  await sw.install();
  await sw.activate();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(sw.requests.at(-1).url, first, 'activation is over while the first background file is still on its way');
  assert.equal(sw.held(), 1, 'and a message event is keeping the worker alive for the rest');
  release();
  await sw.idle();
  assert.deepEqual([...sw.own().keys()].sort(), urls(CORE).sort());

  // Where a worker's message to itself is not delivered, the page's does the same; any other message does nothing.
  const other = worker({ scope: SUB, selfMessage: false, fetch: async request => { await new Promise(resolve => setTimeout(resolve, 1)); return answer(request.url); } });
  await other.install();
  await other.activate();
  assert.equal(other.held(), 0);
  assert.equal(other.message('something else'), 0);
  assert.equal(other.message('fill'), 1);
  await other.idle();
  assert.deepEqual([...other.own().keys()].sort(), urls(CORE).sort());
  assert.equal(new Set(other.requests.map(request => request.url)).size, other.requests.length, 'no file twice');
});

test('a file a page is already downloading is not downloaded again by the background fetch', async () => {
  // The visitor opens the globe a moment after load: the page asks for the
  // raster itself, and the background list reaches it while that answer is
  // still on its way.
  const raster = CORE.find(path => path.startsWith('/earthxt/data/world.bin'));
  const url = SUB + raster.slice(1);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const sw = worker({ scope: SUB, selfMessage: false, fetch: async request => { if (request.url === url) await gate; return answer(request.url); } });
  await sw.install();
  await sw.activate();
  const asked = sw.request(url);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(sw.message('fill'), 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sw.requests.filter(request => request.url === url).length, 1, 'the background fetch waits for the page\'s copy');
  release();
  assert.equal((await asked).url, url);
  await sw.idle();
  assert.equal(sw.requests.filter(request => request.url === url).length, 1);
  assert.deepEqual([...sw.own().keys()].sort(), urls(CORE).sort(), 'and goes on to the rest of the list');

  // A page's download that fails does not stop the background fetch from trying the file itself.
  let failures = 1;
  const flaky = worker({ scope: SUB, selfMessage: false, fetch: async request => {
    if (request.url === url && failures-- > 0) throw new Error('reset');
    return answer(request.url);
  } });
  await flaky.install();
  await flaky.activate();
  await assert.rejects(flaky.request(url));
  flaky.message('fill');
  await flaky.idle();
  assert.ok(flaky.own().has(url));
});

test('activation deletes this site\'s older caches and leaves every other project\'s alone', async () => {
  const sw = worker({ scope: SUB, names: ['atlas-of-the-curious-v17', 'portfolio-v3', 'another-project-assets'] });
  await sw.install();
  await sw.activate();
  assert.deepEqual([...sw.stores.keys()].sort(), ['another-project-assets', CACHE, 'portfolio-v3'].sort());
});

test('the worker never navigates an open page, on an update or on a first install', async () => {
  // A worker only knows the address a tab was loaded with, not the note or
  // book page open in it now; js/update-notice.js offers the reload instead.
  const open = [`${SUB}#/place/petra`, `${SUB}places/petra/`];
  for (const names of [['atlas-of-the-curious-v18', 'portfolio-v3'], [], ['portfolio-v3']]) {
    const first = worker({ scope: SUB, names, open });
    await first.install();
    await first.activate();
    await first.idle();
    assert.deepEqual(first.navigated, []);
  }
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
  await sw.activate();
  await sw.idle();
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
    // One share page never reaches the cache (the background fetch was cut short).
    const sw = worker({ scope, fetch: async request => { if (!online || request.url.includes('/places/petra/')) throw new Error('offline'); return answer(request.url); } });
    await sw.install();
    await sw.activate();
    await sw.navigate(`${base}places/angkor-wat/`);
    await sw.idle();
    online = false;
    // The atlas page resolves its assets relative to the root, so it is never
    // served in place at another depth.
    for (const [path, expected] of [
      ['', { url: base }], ['earthxt/', { url: `${base}earthxt/` }], ['earthxt/?bench', { url: `${base}earthxt/` }],
      ['earthxt/somewhere', { url: `${base}earthxt/` }],
      // Deeper, its relative assets would not load: sent up to the page itself.
      ['earthxt/some/where', { redirect: `${base}earthxt/`, url: undefined }], ['earthxt/some/', { redirect: `${base}earthxt/`, url: undefined }],
      ['places/angkor-wat/', { url: `${base}places/angkor-wat/` }], ['places/angkor-wat/index.html', { url: `${base}places/angkor-wat/` }],
      ['places/petra/', { redirect: `${base}#/place/petra` }], ['places/petra/index.html', { redirect: `${base}#/place/petra` }],
      // Without the trailing slash: to the directory, as the host answers online.
      ['places/angkor-wat', { redirect: `${base}places/angkor-wat/` }], ['places/petra', { redirect: `${base}places/petra/` }],
      ['places', { redirect: `${base}places/` }], ['credits?x=1', { redirect: `${base}credits/?x=1` }], ['earthxt', { redirect: `${base}earthxt/` }],
      ['nonexistent/page', { redirect: base }], ['places/no-such-place/', { redirect: `${base}#/place/no-such-place` }],
    ]) {
      const response = await sw.navigate(base + path);
      for (const [key, value] of Object.entries(expected)) assert.equal(response[key], value, path);
    }
  }
  // With nothing stored at all the root cannot redirect to itself, and the
  // globe page falls back to the root like any other.
  const empty = worker({ scope: SUB, fetch: offline });
  assert.equal((await empty.navigate(SUB)).error, true);
  assert.equal((await empty.navigate(`${SUB}earthxt/`)).redirect, SUB);
  assert.equal((await empty.navigate(`${SUB}earthxt/some/where`)).redirect, SUB);
});

test('requests for another project of the same origin are left to the browser', async () => {
  const sw = worker({ scope: SUB });
  await sw.install();
  const count = sw.requests.length;
  assert.equal(await sw.request(`${ROOT}/another-project/app.js`), undefined);
  assert.equal(await sw.navigate(`${ROOT}/another-project/`), undefined);
  assert.equal(sw.requests.length, count);
  assert.ok(![...sw.own().keys()].some(key => key.includes('another-project')));
});
