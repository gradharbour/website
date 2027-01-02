// Runs the browser modules of a staff screen inside a check, with no browser: a very small DOM (elements, events, simple
// selectors) and the page's own api() calls sent to the worker under test. It shows what a click does (which requests go
// out, what the screen then holds), not how anything looks. No packages, like the rest of the checks.
//   const page = await openPage({ views: { contacts: 'contacts-root' }, modules: ['staff-contacts.js'], fetch: (path, init) => Response });
//   const page = await openPage({ html: ['messages'], modules: ['staff-support.js'], fetch });   the view as dist/staff.html has it
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = new URL('../dist/', import.meta.url);
const camel = (name) => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
let observers = [];

class Text {
  constructor(text) { this.data = String(text); this.parentNode = null; }
  get textContent() { return this.data; }
  remove() { this.parentNode?.drop(this); }
}

export class Element extends EventTarget {
  constructor(tag, page) {
    super();
    this.tagName = tag.toUpperCase();
    this.page = page;
    this.nodes = [];
    this.attributes = new Map();
    this.parentNode = null;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.dataset = new Proxy({}, {
      get: (_, key) => this.attributes.get('data-' + String(key).replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())),
      set: (_, key, value) => { this.attributes.set('data-' + key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()), String(value)); return true; },
    });
    this.classList = {
      list: () => (this.attributes.get('class') || '').split(/\s+/).filter(Boolean),
      contains: (name) => this.classList.list().includes(name),
      set: (names) => { this.setAttribute('class', names.join(' ')); },
      add: (...names) => this.classList.set([...new Set([...this.classList.list(), ...names])]),
      remove: (...names) => this.classList.set(this.classList.list().filter((name) => !names.includes(name))),
      toggle: (name, on = !this.classList.contains(name)) => { on ? this.classList.add(name) : this.classList.remove(name); return on; },
    };
  }
  // Attributes that are also properties on a real element.
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'value') this.own = String(value);
    this.changed(name);
  }
  changed(name) { for (const watch of observers) if (watch.target === this && (!watch.options.attributeFilter || watch.options.attributeFilter.includes(name))) queueMicrotask(watch.run); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { if (this.attributes.delete(name)) this.changed(name); }
  toggleAttribute(name, on = !this.hasAttribute(name)) { on ? this.setAttribute(name, '') : this.removeAttribute(name); return on; }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get children() { return this.nodes.filter((node) => node instanceof Element); }
  get childElementCount() { return this.children.length; }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === this.page.documentElement; }
  get textContent() { return this.nodes.map((node) => node.textContent).join(''); }
  set textContent(text) { this.replaceChildren(...(text === '' || text == null ? [] : [String(text)])); }
  drop(node) { this.nodes = this.nodes.filter((item) => item !== node); node.parentNode = null; }
  take(items) {
    return items.map((item) => {
      const node = item instanceof Element || item instanceof Text ? item : new Text(item);
      node.parentNode?.drop(node);
      node.parentNode = this;
      return node;
    });
  }
  append(...items) { this.nodes.push(...this.take(items)); }
  prepend(...items) { this.nodes.unshift(...this.take(items)); }
  replaceChildren(...items) { for (const node of this.nodes) node.parentNode = null; this.nodes = []; this.append(...items); }
  before(...items) { const parent = this.parentNode; const fresh = parent.take(items); parent.nodes.splice(parent.nodes.indexOf(this), 0, ...fresh); }
  after(...items) { const parent = this.parentNode; const fresh = parent.take(items); parent.nodes.splice(parent.nodes.indexOf(this) + 1, 0, ...fresh); }
  replaceWith(...items) { const parent = this.parentNode; this.after(...items); parent.drop(this); }
  remove() { this.parentNode?.drop(this); }
  contains(node) { for (; node; node = node.parentNode) if (node === this) return true; return false; }
  every() { return this.children.flatMap((child) => [child, ...child.every()]); }
  matches(selector) {
    return selector.split(',').some((part) => {
      const steps = part.trim().split(/\s+/);
      const fits = (element, step) => {
        const [, tag, words] = step.match(/^([a-z0-9]*)(.*)$/i);
        if (tag && element.tagName !== tag.toUpperCase()) return false;
        if ([...words.matchAll(/:not\(([^)]+)\)/g)].some(([, other]) => fits(element, other))) return false;
        const rest = words.replace(/:not\([^)]+\)/g, '');
        return [...rest.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="?([^"\]]*)"?)?\]/g)].every(([, id, name, attribute, value]) => (id ? element.id === id
          : name ? element.classList.contains(name) : value === undefined ? element.hasAttribute(attribute) : element.getAttribute(attribute) === value));
      };
      if (!fits(this, steps.pop())) return false;
      let up = this.parentNode;
      while (steps.length) {
        while (up && !fits(up, steps.at(-1))) up = up.parentNode;
        if (!up) return false;
        steps.pop();
        up = up.parentNode;
      }
      return true;
    });
  }
  querySelectorAll(selector) { return this.every().filter((element) => element.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node; return null; }
  get options() { return this.querySelectorAll('option'); }
  // A form's fields, by place and by name. A check may put its own in their place.
  get elements() {
    const fields = this.querySelectorAll('input,select,textarea,button');
    return this.ownElements || Object.assign(fields, Object.fromEntries(fields.filter((item) => item.name).map((item) => [item.name, item])));
  }
  set elements(fields) { this.ownElements = fields; }
  reset() { for (const field of this.querySelectorAll('input,select,textarea')) field.own = undefined; }
  get value() {
    if (this.tagName === 'SELECT') {
      const chosen = this.options.find((option) => option.value === this.own) || this.options.find((option) => option.hasAttribute('selected')) || this.options[0];
      return chosen ? chosen.value : '';
    }
    return this.own ?? (this.tagName === 'OPTION' ? this.textContent : '');
  }
  set value(value) { this.own = String(value ?? ''); }
  focus() { if (this.isConnected) this.page.activeElement = this; }
  blur() { if (this.page.activeElement === this) this.page.activeElement = this.page.body; }
  // As in a browser: a control that is switched off loses the keyboard focus to the page.
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(on) {
    this.toggleAttribute('disabled', Boolean(on));
    if (on && this.page.activeElement === this) this.page.activeElement = this.page.body;
  }
  select() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
  // What a person does.
  click() { if (!this.disabled) this.dispatchEvent(new Event('click', { cancelable: true })); }
  write(text) { this.value = text; this.dispatchEvent(new Event('input')); }
  choose(value) { this.value = value; this.dispatchEvent(new Event('change')); }
  submit() { this.dispatchEvent(new Event('submit', { cancelable: true })); }
}
for (const name of ['id', 'type', 'href', 'target', 'rel', 'name']) {
  Object.defineProperty(Element.prototype, name, { get() { return this.getAttribute(name) || ''; }, set(value) { this.setAttribute(name, value); } });
}
for (const name of ['hidden', 'open', 'required']) {
  Object.defineProperty(Element.prototype, name, { get() { return this.hasAttribute(name); }, set(on) { this.toggleAttribute(name, Boolean(on)); } });
}

// The first element of this markup as elements, attributes and text (a view of dist/staff.html: plain, well-formed, no scripts).
const VOID = new Set(['input', 'br', 'img', 'hr']);
const plain = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
function markup(html, page) {
  const open = [];
  for (const [, close, tag, attributes, text] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(?:\/?)>|([^<]+)/gi)) {
    if (text !== undefined) { if (text.trim()) open.at(-1).append(plain(text)); continue; }
    if (close) {
      const done = open.pop();
      if (done.tagName !== tag.toUpperCase()) throw new Error('The markup closes ' + tag + ' inside ' + done.tagName.toLowerCase());
      if (!open.length) return done;
      continue;
    }
    const element = page.createElement(tag);
    for (const [, name, value] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) element.setAttribute(name, plain(value ?? ''));
    open.at(-1)?.append(element);
    if (!VOID.has(tag.toLowerCase())) open.push(element);
  }
  throw new Error('The markup does not close');
}

// views: { 'view id': 'the id of the element the module draws in' } (or several ids, or [id, tag] pairs). Nothing is on screen until show(view).
// extra: more of the browser for a module that needs it, such as a window that carries events ({ window, history, matchMedia }).
// late: modules that are still loading when the page says it is ready, as on a slow connection. They run with arrive().
// opened: modules that a page reads with import('/x.js') when somebody presses something. They are there from the beginning here.
export async function openPage({ views = {}, html = [], modules, late = [], opened = [], fetch, extra = {}, session = { role: 'owner', email: 'owner@example.com', can: ['ops', 'delete', 'bookings', 'tasks'] } }) {
  observers = [];
  const page = new EventTarget();
  page.createElement = (tag) => new Element(tag, page);
  page.createElementNS = (space, tag) => new Element(tag, page); // the bars of a graph
  page.documentElement = page.createElement('html');
  page.body = page.createElement('body');
  page.documentElement.append(page.body);
  page.activeElement = page.body;
  page.getElementById = (id) => page.documentElement.every().find((element) => element.id === id) || null;
  page.querySelector = (selector) => page.documentElement.querySelector(selector);
  page.querySelectorAll = (selector) => page.documentElement.querySelectorAll(selector);
  for (const [view, roots] of Object.entries(views)) {
    const box = page.createElement('div');
    box.id = view;
    box.className = 's-view';
    for (const root of [roots].flat()) {
      const [id, tag = 'section'] = [root].flat();
      const element = page.createElement(tag);
      element.id = id;
      box.append(element);
    }
    page.body.append(box);
  }
  if (html.length) {
    const source = await readFile(new URL('staff.html', dist), 'utf8');
    for (const id of html) page.body.append(markup(source.slice(source.indexOf('<div class="s-view" id="' + id + '"')), page));
  }
  const requests = [];
  const store = new Map();
  const globals = { document: page, Element, HTMLElement: Element, location: { hash: '', origin: 'https://gradharbour.example' }, scrollTo() {},
    history: { replaceState(state, title, address) { if (address.startsWith('#')) location.hash = address; } }, addEventListener() {}, innerWidth: 1200, innerHeight: 800,
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) }, requestAnimationFrame: (run) => setTimeout(run, 16),
    MutationObserver: class { constructor(run) { this.run = run; } observe(target, options) { observers.push({ target, options, run: this.run }); }
      disconnect() { observers = observers.filter((watch) => watch.run !== this.run); } },
    fetch: (path, init = {}) => { requests.push((init.method || 'GET') + ' ' + path); return fetch(path, init); } };
  globals.window = Object.assign(new EventTarget(), { scrollTo() {}, confirm: () => true });
  Object.assign(globals, extra);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  // The page's modules import each other by site address ("/staff-crm-kit.js"): copy them to one folder, by file name.
  const folder = await mkdtemp(join(tmpdir(), 'gh-page-'));
  const wanted = [...modules, ...late, ...opened];
  for (const name of wanted) {
    const source = await readFile(new URL(name, dist), 'utf8');
    await writeFile(join(folder, name.replace(/\.js$/, '.mjs')), source.replace(/\bimport\('\/([\w-]+\.js)'\)/g, (all, file) => (opened.includes(file) ? `Promise.resolve(globalThis.ghOpened['${file}'])` : all)).replace(/(from\s+|import\s+)'\/([\w-]+)\.js'/g, (_, word, file) => {
      if (!wanted.includes(file + '.js')) wanted.push(file + '.js');
      return word + "'./" + file + ".mjs'";
    }));
  }
  const load = (name) => import(pathToFileURL(join(folder, name.replace(/\.js$/, '.mjs'))).href);
  const loaded = Object.fromEntries(await Promise.all(modules.map(async (name) => [camel(name.replace(/\.js$/, '')), await load(name)])));
  globalThis.ghOpened = Object.fromEntries(await Promise.all(opened.map(async (name) => [name, await load(name)])));
  const kit = wanted.includes('staff-crm-kit.js') ? await load('staff-crm-kit.js') : null; // null: a page of the customer
  const tidy = () => rm(folder, { recursive: true, force: true });
  if (!late.length) await tidy();
  return {
    document: page, requests, modules: loaded, kit,
    start: () => kit.staffReady(session),
    async arrive() { for (const name of late) await load(name); await tidy(); },
    show(view) { for (const item of page.querySelectorAll('.s-view')) item.classList.toggle('is-active', item.id === view); },
    // Wait until something is true on the page (requests and drawing are asynchronous).
    async until(test, what = 'the page') {
      for (let i = 0; i < 2000; i++) { // a slow computer has ten seconds; a quick one goes on at once
        const found = test();
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error('Waited too long for ' + what);
    },
    settle: () => new Promise((resolve) => setTimeout(resolve, 40)),
    button: (text, inside = page.documentElement) => inside.querySelectorAll('button').find((item) => item.textContent.trim() === text) || null,
    link: (text, inside = page.documentElement) => inside.querySelectorAll('a').find((item) => item.textContent.trim() === text) || null,
    // The box that a label names: <label for=id> or a label around it.
    field(text, inside = page.documentElement) {
      const label = inside.querySelectorAll('label').find((item) => item.textContent.trim().startsWith(text));
      return label && (label.getAttribute('for') ? page.getElementById(label.getAttribute('for')) : label.querySelector('input,select,textarea'));
    },
  };
}
