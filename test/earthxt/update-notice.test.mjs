import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../js/update-notice.js', import.meta.url), 'utf8');
const index = await readFile(new URL('../../index.html', import.meta.url), 'utf8');

// The least of a page the script touches: a worker container that can fire
// "controllerchange", and a body that collects what is appended to it.
function page({ controller }) {
  const listeners = [];
  const reloads = [];
  const timers = [];
  const element = (tag) => ({
    tag, children: [], classes: new Set(), attributes: {}, style: {}, handlers: {}, removed: false,
    set className(value) { this.classes = new Set(value.split(' ')); },
    classList: null,
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.children.push(node); return node; },
    remove() { this.removed = true; },
  });
  const make = (tag) => {
    const node = element(tag);
    node.classList = { add: (name) => node.classes.add(name) };
    return node;
  };
  const body = make('body');
  const context = {
    navigator: { serviceWorker: { controller, addEventListener: (type, handler) => { if (type === 'controllerchange') listeners.push(handler); } } },
    document: { body, createElement: make },
    location: { reload: () => reloads.push(true) },
    setTimeout: (fn) => { timers.push(fn); },
  };
  runInNewContext(source, context);
  return {
    body, reloads,
    change() { for (const handler of listeners) handler(); for (const fn of timers.splice(0)) fn(); },
    notices: () => body.children.filter((node) => node.classes.has('update-notice') && !node.removed),
  };
}

test('a first visit, where the new worker claims the page it was installed from, shows nothing', () => {
  const p = page({ controller: null });
  p.change();
  assert.equal(p.notices().length, 0);
  assert.equal(p.reloads.length, 0);
});

test('a worker replacing the one the page loaded under is announced once, and never reloads by itself', () => {
  const p = page({ controller: {} });
  p.change();
  p.change();
  const [notice, ...rest] = p.notices();
  assert.ok(notice && !rest.length, 'exactly one notice');
  assert.equal(notice.attributes.role, 'status');
  assert.ok(notice.classes.has('toast') && notice.classes.has('show'));
  assert.equal(notice.style.pointerEvents, 'auto', 'its buttons take the pointer even under an older stylesheet');
  assert.match(notice.children[0].textContent, /newer version/i);
  assert.equal(p.reloads.length, 0, 'no reload without the visitor');
  const [reload, later] = notice.children.slice(1);
  assert.equal(reload.textContent, 'Reload');
  reload.handlers.click();
  assert.equal(p.reloads.length, 1);
  later.handlers.click();
  assert.equal(p.notices().length, 0, 'Later puts it away');
});

test('an update after a first visit, in the same page, is announced too', () => {
  const p = page({ controller: null });
  p.change(); // the first claim
  p.change(); // a release while the page is open
  assert.equal(p.notices().length, 1);
});

test('the notice ships as a file of its own, so a page still on an older js/app.js gets it', () => {
  assert.match(index, /<script src="js\/update-notice\.js" defer><\/script>/);
  // Only what the oldest cached stylesheet already had; its own rules are extras.
  for (const name of source.match(/className = "([^"]+)"/g).flatMap((m) => m.slice(13, -1).split(' '))) {
    assert.ok(['toast', 'update-notice', 'ghost-btn'].includes(name), name);
  }
});
