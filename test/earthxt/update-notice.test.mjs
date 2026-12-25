import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../js/update-notice.js', import.meta.url), 'utf8');
const index = await readFile(new URL('../../index.html', import.meta.url), 'utf8');

// The least of a page the script touches: a worker container that can fire
// "controllerchange", a body that collects what is appended to it, and the
// two things that can cover the page: a modal <dialog> and the field guide
// (#reader), each with an observer that hears it open and close.
function page({ controller, modalSelector = true }) {
  const listeners = [];
  const reloads = [];
  const timers = [];
  const observers = [];
  const element = (tag) => ({
    tag, children: [], classes: new Set(), attributes: {}, style: {}, handlers: {}, removed: false, parentNode: null, hidden: false, open: false,
    set className(value) { this.classes = new Set(value.split(' ')); },
    classList: null,
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    append(...nodes) { this.children.push(...nodes); },
    // As in the DOM: a node has one parent, and appending it elsewhere moves it.
    appendChild(node) {
      if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
      this.children.push(node);
      node.parentNode = this;
      return node;
    },
    remove() { this.removed = true; if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; },
  });
  const make = (tag) => {
    const node = element(tag);
    node.classList = { add: (name) => node.classes.add(name) };
    return node;
  };
  const body = make('body'), dialog = make('dialog'), reader = make('div');
  reader.hidden = true;
  body.appendChild(reader);
  body.appendChild(dialog);
  // What changed, for whoever observes that node and attribute.
  const mutate = (node, attribute) => {
    for (const observer of observers) {
      if (observer.live && observer.watched.some(([target, options]) => target === node && options.attributeFilter.includes(attribute))) observer.callback();
    }
  };
  class MutationObserver {
    constructor(callback) { this.callback = callback; this.watched = []; this.live = true; observers.push(this); }
    observe(target, options) { this.watched.push([target, options]); }
    disconnect() { this.live = false; }
  }
  const context = {
    navigator: { serviceWorker: { controller, addEventListener: (type, handler) => { if (type === 'controllerchange') listeners.push(handler); } } },
    document: { body, createElement: make,
      getElementById: (id) => (id === 'reader' ? reader : null),
      querySelectorAll: (selector) => (selector === 'dialog' ? [dialog] : []),
      querySelector(selector) {
        if (selector === 'dialog:modal' && !modalSelector) throw new SyntaxError('unknown pseudo-class');
        return /^dialog(:modal|\[open\])$/.test(selector) && dialog.open ? dialog : null;
      } },
    location: { reload: () => reloads.push(true) },
    setTimeout: (fn) => { timers.push(fn); },
    MutationObserver,
  };
  runInNewContext(source, context);
  const all = [body, dialog, reader];
  return {
    body, dialog, reader, reloads, observers,
    change() { for (const handler of listeners) handler(); for (const fn of timers.splice(0)) fn(); },
    note(open) { dialog.open = open; mutate(dialog, 'open'); },
    guide(open) { reader.hidden = !open; mutate(body, 'class'); },
    notices: () => all.flatMap((parent) => parent.children).filter((node) => node.classes.has('update-notice') && !node.removed),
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

// A notice in <body> is under a modal dialog (inert: unseen, unclickable,
// unannounced) and under the field guide. It lives in whichever is open.
test('the notice is hosted by the open field note or field guide, and follows them as they open and close', () => {
  for (const modalSelector of [true, false]) {
    const p = page({ controller: {}, modalSelector });
    p.note(true);
    p.change();
    const [notice, ...rest] = p.notices();
    assert.ok(notice && !rest.length, 'exactly one notice');
    assert.equal(notice.parentNode, p.dialog, 'shown inside the open dialog');
    assert.equal(notice.attributes.role, 'status');
    assert.equal(notice.children.length, 3, 'filled after it was placed, so it is announced there');
    p.note(false);
    assert.equal(notice.parentNode, p.body, 'back on the page when the note closes');
    p.guide(true);
    assert.equal(notice.parentNode, p.reader, 'into the field guide when it opens');
    p.guide(false);
    assert.equal(notice.parentNode, p.body);
    p.note(true);
    assert.equal(notice.parentNode, p.dialog, 'and into a note opened later');
    assert.equal(p.notices().length, 1, 'moved, never copied');
    // Later ends it for good: nothing brings it back.
    notice.children[2].handlers.click();
    assert.equal(p.notices().length, 0);
    p.note(false);
    p.guide(true);
    assert.equal(p.notices().length, 0, 'a notice put away stays away');
    assert.ok(p.observers.every((observer) => !observer.live), 'and stops watching');
  }
  // Raised under the field guide.
  const p = page({ controller: {} });
  p.guide(true);
  p.change();
  assert.equal(p.notices()[0].parentNode, p.reader);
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
