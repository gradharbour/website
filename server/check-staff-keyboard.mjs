import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';

// Operations with the keyboard, with a request that fails, and with two presses at once (QA 23 Dec 2026): the real page (dist/staff.html) and
// the real scripts of Workflow, Growth, Team and Alerts, run on a small stand-in for the browser and the server. The stand-in does what
// browsers do: a button that is switched off, hidden or taken away loses the keyboard to the page, and the page itself hears no Escape
// for a sheet. Fictional people only.
const stubs = { '/staff-canvas.js': 'export const canvasSetExtras = (nodes) => globalThis.drawCards(nodes); export const canvasPorts = () => {}; export const canvasOnSheet = () => {};',
  '/pdf-reader-6.5.438.mjs': 'const page = { getViewport: () => ({ width: 1, height: 1 }), render: () => ({}) }; export const GlobalWorkerOptions = {}; export const getDocument = () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => page }) });' };
registerHooks({ resolve: (name, context, next) => (stubs[name] ? { url: 'data:text/javascript,' + encodeURIComponent(stubs[name]), shortCircuit: true }
  : /^\/[a-z0-9-]+\.js(\?\w+)?$/.test(name) ? { url: new URL('../dist' + name, import.meta.url).href, shortCircuit: true } : next(name, context)) });

// ---------- The stand-in browser ----------
let focused = null;
let shown = []; // what was brought into view, by its words
const lose = (gone) => { if (focused && (gone === focused || gone.contains(focused))) focused = null; };
class Node {
  constructor(tag) { Object.assign(this, { tag, attrs: new Map(), kids: [], parent: null, on: new Map(), typed: null, checked: false }); }
  get tagName() { return this.tag.toUpperCase(); }
  setAttribute(name, value) { this.attrs.set(name, String(value)); if (name === 'disabled' || name === 'hidden') lose(this); if (name === 'value') this.typed = String(value); if (name === 'checked') this.checked = true; }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  toggleAttribute(name, on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.attrs.set('class', value); }
  get classList() {
    const all = () => this.className.split(/\s+/).filter(Boolean);
    return { contains: (name) => all().includes(name), add: (name) => { if (!all().includes(name)) this.className = [...all(), name].join(' '); }, remove: (name) => { this.className = all().filter((one) => one !== name).join(' '); } };
  }
  get dataset() { return new Proxy({}, { get: (_, key) => this.getAttribute('data-' + key) ?? undefined, set: (_, key, value) => { this.setAttribute('data-' + key, value); return true; } }); }
  set tabIndex(value) { this.attrs.set('tabindex', String(value)); }
  get textContent() { return this.kids.map((kid) => (typeof kid === 'string' ? kid : kid.textContent)).join(''); }
  set textContent(value) { this.replaceChildren(...(value === '' ? [] : [value])); }
  append(...kids) { for (const kid of kids) { assert.ok(kid != null, 'nothing prints the word null'); if (kid instanceof Node) { kid.remove(); kid.parent = this; this.kids.push(kid); } else this.kids.push(String(kid)); } }
  replaceChildren(...kids) { for (const kid of this.kids) if (kid instanceof Node) { lose(kid); kid.parent = null; } this.kids = []; this.append(...kids); }
  remove() { if (!this.parent) return; lose(this); this.parent.kids = this.parent.kids.filter((kid) => kid !== this); this.parent = null; }
  get all() { return this.kids.flatMap((kid) => (kid instanceof Node ? [kid, ...kid.all] : [])); }
  contains(node) { for (let one = node; one; one = one.parent) if (one === this) return true; return false; }
  get isConnected() { return document.body.contains(this); }
  get parentElement() { return this.parent; }
  get childElementCount() { return this.kids.filter((kid) => kid instanceof Node).length; }
  get options() { return this.kids.filter((kid) => kid.tag === 'option'); }
  get elements() { return new Proxy({}, { get: (_, name) => this.all.find((one) => one.getAttribute('name') === name) }); }
  // A choice that is not in the list shows as nothing, as in a browser.
  get value() { if (this.tag !== 'select') return this.typed ?? ''; const values = this.options.map((one) => one.value); return this.typed === null ? values[0] ?? '' : values.includes(this.typed) ? this.typed : ''; }
  set value(value) { this.typed = String(value); }
  fits(simple) {
    const [, tag, rest] = /^([a-z0-9]*)(.*)$/.exec(simple);
    return (!tag || tag === this.tag) && [...rest.matchAll(/([.#])([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]|:(checked)/g)].every(([, mark, name, attr, value, ticked]) =>
      ticked ? this.checked : mark === '.' ? this.classList.contains(name) : mark === '#' ? this.getAttribute('id') === name : value === undefined ? this.hasAttribute(attr) : this.getAttribute(attr) === value);
  }
  matches(selector) {
    return selector.split(',').some((one) => {
      const parts = one.trim().split(/\s+/);
      if (!this.fits(parts.pop())) return false;
      let node = this.parent;
      for (const part of parts.reverse()) { while (node && !node.fits(part)) node = node.parent; if (!node) return false; node = node.parent; }
      return true;
    });
  }
  querySelectorAll(selector) { return this.all.filter((node) => node.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { for (let node = this; node; node = node.parent) if (node.matches(selector)) return node; return null; }
  addEventListener(name, run) { this.on.set(name, [...(this.on.get(name) || []), run]); }
  dispatchEvent(event) { for (const run of this.on.get(event.type) || []) run(event); }
  scrollIntoView() { if (!this.hidden) shown.push(this.textContent); }
  select() {}
  getContext() { return {}; }
  focus() {
    let shut = false;
    for (let node = this; node; node = node.parent) if (node.hidden) shut = true;
    if (this.isConnected && !this.disabled && !shut && (['a', 'button', 'input', 'select', 'textarea', 'summary'].includes(this.tag) || this.hasAttribute('tabindex'))) focused = this;
  }
}
for (const name of ['hidden', 'disabled', 'open', 'id']) Object.defineProperty(Node.prototype, name, name === 'id'
  ? { get() { return this.getAttribute('id') || ''; }, set(value) { this.setAttribute('id', value); } }
  : { get() { return this.hasAttribute(name); }, set(on) { this.toggleAttribute(name, Boolean(on)); } });

// The real page, read into the stand-in.
const html = await readFile(new URL('../dist/staff.html', import.meta.url), 'utf8');
const document = new Node('#document');
document.documentElement = new Node('html');
document.body = new Node('body');
Object.defineProperty(document, 'activeElement', { get: () => focused || document.body });
document.createElement = (tag) => new Node(tag);
document.getElementById = (id) => document.body.querySelector('#' + id);
document.querySelector = (selector) => document.body.querySelector(selector);
document.querySelectorAll = (selector) => document.body.querySelectorAll(selector);
let inside = document.body;
for (const [, end, tag, attrs, text] of html.slice(html.indexOf('>', html.indexOf('<body')) + 1, html.indexOf('</body>')).replace(/<!--[\s\S]*?-->/g, '')
  .matchAll(/<\/([a-z0-9]+)>|<([a-z0-9]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi)) {
  if (text !== undefined) { inside.kids.push(text); continue; }
  if (end) { while (inside.tag !== end) inside = inside.parent; inside = inside.parent; continue; }
  const node = new Node(tag);
  for (const [, name, value] of attrs.matchAll(/([^\s=>/]+)(?:="([^"]*)")?/g)) node.setAttribute(name, value ?? '');
  inside.append(node);
  if (!['input', 'img', 'br', 'hr', 'path', 'use'].includes(tag)) inside = node;
}
assert.equal(inside, document.body, 'the page closes what it opens');

const watching = [];
let asked = [];
let yes = true;
const store = new Map();
const page = new Node('window');
Object.assign(globalThis, { document, window: Object.assign(page, { confirm: (text) => { asked.push(text); return yes; } }), CSS: { escape: (text) => text },
  MutationObserver: class { constructor(run) { this.run = run; } observe(node) { this.node = node; watching.push(this); } disconnect() { watching.splice(watching.indexOf(this), 1); } },
  sessionStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) },
  drawCards: (cards) => { const map = document.getElementById('wf-svg'); map.replaceChildren(...['enquiries', ...cards.map((card) => card.id)].map((id) => { const node = new Node('g'); node.className = 'wf-node'; node.setAttribute('data-id', id); node.tabIndex = 0; return node; })); } });
const byId = document.getElementById;
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((done) => setImmediate(done)); };
const openTab = async (id) => { byId(id).classList.add('is-active'); for (const one of [...watching]) if (one.node === byId(id)) one.run(); await settle(); };
// One press: what a click and the Enter key do. The button has the keyboard first. A button that is off does nothing.
const event = (type, more = {}) => ({ type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = this.over = true; }, ...more });
const press = (node) => { assert.ok(node, 'the button is there'); if (node.disabled) return; node.focus(); node.dispatchEvent(event('click', { target: node, currentTarget: node })); };
const submit = (form) => { const button = form.querySelector('button[type="submit"]'); if (button.disabled) return; button.focus(); form.dispatchEvent(event('submit', { target: form, currentTarget: form })); };
function key(name) {
  const pressed = event('keydown', { key: name });
  for (let node = document.activeElement; node && !pressed.stopped; node = node.parent || (node === document ? null : document)) for (const run of node.on.get('keydown') || []) if (!pressed.over) run(pressed);
  return pressed;
}
const named = (text, within = document.body) => within.querySelectorAll('button').find((one) => one.textContent === text);
const at = () => { const node = document.activeElement; return node === document.body ? 'the page' : node.id || node.getAttribute('data-id') || node.textContent; };

// ---------- The stand-in server ----------
let sent = [];
let failing = null; // requests that do not get through: a pattern on "METHOD path"
let hold = null; // a promise: answers wait for it
const rule = (id, more = {}) => ({ id, name: 'Rule ' + id, step: 'enquiries', event: 'enquiry.created', filterField: null, filterValue: null, action: 'task', config: { title: 'Call back', assignee: 'owner@example.invalid', dueDays: 1 }, enabled: true, test: true, version: 1, lastRun: null, ...more });
const db = { rules: [rule('1'), rule('2')], starters: [{ key: 'quick', name: 'Quick reply', added: false }], run: { status: 'ok', note: 'Task made.' }, customers: [{ id: 'c1', label: 'Aoife Test' }, { id: 'c2', label: 'Mei Test' }],
  library: [], agents: [{ name: 'dub-pc', revokedAt: null, expired: false, lastSeenAt: null, recordsThisWeek: 0, activeLeases: 0, expiresAt: '2027-03-01T00:00:00.000Z' }], calls: [{ id: 'k1', kind: 'call', name: 'Guest One', email: 'guest@example.invalid', startsAt: '2026-12-22T10:00:00.000Z' }] };
globalThis.fetch = async (path, { method = 'GET', body } = {}) => {
  const url = new URL(path, 'https://console.invalid');
  const data = body ? JSON.parse(body) : null;
  sent.push(method + ' ' + url.pathname + url.search);
  await hold;
  if (failing?.test(method + ' ' + url.pathname)) throw new TypeError('Failed to fetch');
  const answer = (value, status = 200) => Response.json(value, { status });
  if (url.pathname === '/api/staff/automations' && method === 'GET') return answer({ rules: db.rules, events: { 'enquiry.created': { step: 'enquiries', label: 'New enquiry', fields: [] } }, team: ['owner@example.invalid'], templates: [], customerEvents: [], starters: db.starters, filterValues: {}, neverRed: [] });
  if (url.pathname.endsWith('/runs')) return answer({ runs: [] });
  if (url.pathname.endsWith('/test')) return answer({ run: db.run });
  if (url.pathname === '/api/staff/automations') { db.rules.push(rule('new', { name: data.name, step: data.step })); return answer({ rule: db.rules.at(-1) }); }
  if (url.pathname.startsWith('/api/staff/automations/') && method === 'PUT') { const saved = db.rules.find((one) => one.id === url.pathname.split('/').at(-1)); saved.name = data.name; return answer({ rule: saved }); }
  if (url.pathname === '/api/staff/automations/starters') { db.starters = db.starters.map((one) => ({ ...one, added: one.added || one.key === data.key })); return answer({}); }
  if (url.pathname.startsWith('/api/staff/automations/') && method === 'DELETE') { db.rules = db.rules.filter((one) => one.id !== url.pathname.split('/').at(-1)); return new Response(null, { status: 204 }); }
  if (url.pathname === '/api/staff/automation-keys') return answer({ keys: [] });
  if (url.pathname === '/api/staff/workflow/customers') return answer({ customers: db.customers });
  if (url.pathname === '/api/staff/workflow') return answer({ at: '2026-12-23T10:00:00.000Z', customer: url.searchParams.get('customer') || undefined, steps: [{ id: 'enquiries', name: 'Enquiries', light: 'green', week: 1, waiting: 0, opens: '#messages' }] });
  if (url.pathname === '/api/staff/knowledge') return answer({ entries: db.library, library: 1, facts: null, services: null });
  if (url.pathname.startsWith('/api/staff/knowledge/')) return answer(url.pathname.endsWith('/history') ? { versions: [] }
    : { entry: { ...data, id: url.pathname.split('/').at(-1), version: 1, state: 'draft', updated_at: '2026-12-23T10:00:00.000Z', problems: [] } });
  if (url.pathname.includes('/cv/')) return new Response('%PDF');
  if (url.pathname === '/api/staff/agents' && method === 'GET') return answer({ agents: db.agents });
  if (url.pathname === '/api/staff/agents') return data.name === 'dub-pc' ? answer({ error: 'That name is taken.' }, 409) : answer({ key: 'made-up-key', agent: { scope: 'all' } });
  if (url.pathname.startsWith('/api/staff/agents/')) { db.agents = db.agents.map((one) => ({ ...one, revokedAt: '2026-12-23T10:00:00.000Z' })); return answer({}); }
  if (url.pathname === '/api/staff/funnel') return answer({ steps: [], sources: [], followUps: [], callsAwaitingOutcome: db.calls });
  if (url.pathname.startsWith('/api/staff/intro-calls/')) { db.calls = []; return answer({}); }
  if (url.pathname === '/api/staff/alerts') return answer({ alerts: [], selfCheckAt: '2026-12-23T10:00:00.000Z', runs: [], backup: { bound: false }, mail: 'on' });
  return answer({ error: 'Not in this check: ' + url.pathname }, 404);
};

const failed = [];
const qa = async (name, test) => { try { await test(); } catch (error) { failed.push(name + ': ' + String(error.message || error).split('\n').slice(0, 7).join(' ')); } failing = hold = null; yes = true; asked = []; sent = []; shown = []; db.run = { status: 'ok', note: 'Task made.' }; };

const { openSheet, closeSheet, sheetIsOpen } = await import('/dash-detail.js');
await qa('Escape closes a sheet also when the keyboard stands on the page, and nothing under it', async () => {
  let under = 0;
  document.addEventListener('keydown', (pressed) => { if (pressed.key === 'Escape' && !pressed.defaultPrevented) under += 1; });
  openSheet({ title: 'Test', body: [new Node('p')] });
  focused = null;
  key('Escape');
  assert.deepEqual([sheetIsOpen(), under], [false, 0]);
  key('Escape');
  assert.equal(under, 1, 'without a sheet the page hears it as before');
  // A dialog over the sheet has the key for itself.
  openSheet({ title: 'Test', body: [new Node('p')] });
  const dialog = new Node('dialog'); dialog.open = true; document.body.append(dialog); focused = null;
  key('Escape');
  assert.equal(sheetIsOpen(), true);
  dialog.remove(); closeSheet();
});
await qa('a sheet with typing in it asks before the person closes it, however they do that', async () => {
  let stay = true; let gone = 0;
  openSheet({ title: 'Test', body: [new Node('p')], leave: () => !stay, closed: () => { gone += 1; } });
  const close = document.querySelector('.d-sheet-close');
  key('Escape'); assert.equal(sheetIsOpen(), true, 'Escape');
  focused = null; key('Escape'); assert.equal(sheetIsOpen(), true, 'Escape from the page');
  press(close); assert.equal(sheetIsOpen(), true, 'Close');
  press(document.querySelector('.d-sheet-scrim')); assert.equal(sheetIsOpen(), true, 'a press beside it');
  stay = false; press(close);
  assert.deepEqual([sheetIsOpen(), gone], [false, 1]);
  // The second click of a double click on a row lands beside the sheet that the first one opened.
  openSheet({ title: 'Test', body: [new Node('p')] });
  const scrim = document.querySelector('.d-sheet-scrim');
  scrim.dispatchEvent(event('click', { target: scrim, currentTarget: scrim, detail: 2 }));
  assert.equal(sheetIsOpen(), true, 'a double click opens it');
  press(scrim); assert.equal(sheetIsOpen(), false, 'one press beside it closes it');
  // The next sheet does not ask for the last one, and the page's own code never asks.
  openSheet({ title: 'Test', body: [new Node('p')] }); key('Escape'); assert.equal(sheetIsOpen(), false);
  openSheet({ title: 'Test', body: [new Node('p')], leave: () => false }); closeSheet(); assert.equal(sheetIsOpen(), false);
});

for (const name of ['staff-workflow', 'staff-automations', 'staff-agents', 'staff-funnel', 'staff-alerts']) await import('/' + name + '.js');
for (const part of [byId('staff-workspace'), ...document.querySelectorAll('[data-need]')]) part.hidden = false; // as staff.js does for an owner
const kit = await import('/staff-crm-kit.js');
store.set('gh-wf-customer', 'c1'); // chosen before this tab was reloaded
kit.staffReady({ role: 'owner', email: 'owner@example.invalid', can: ['workflow', 'knowledge', 'knowledge-publish', 'automations', 'settings', 'ops'] });
document.dispatchEvent(event('gh:staff-ready', { detail: { role: 'owner' } }));
await settle();

// ---------- Workflow: whose steps these are ----------
const chosen = byId('wf-customer');
const choose = async (id) => { chosen.value = id; chosen.dispatchEvent(event('change', { target: chosen })); await settle(); };
const note = byId('workflow-feedback');
await qa('a list of customers that fails is said, keeps the choice and is read again with the steps', async () => {
  failing = /workflow\/customers$/;
  await openTab('workflow');
  assert.deepEqual([chosen.value, chosen.textContent, note.textContent, note.hidden], ['c1', 'Whole teamThis customer', 'We couldn’t load the list of customers. Press Refresh steps.', false]);
  assert.match(byId('workflow-counts').textContent, /^This customer’s workflow/, 'the steps are those of the customer chosen before');
  failing = null;
  press(byId('refresh-workflow')); await settle();
  assert.deepEqual([chosen.value, chosen.options.length, note.hidden, at()], ['c1', 3, true, 'refresh-workflow'], 'the names are there, and the button has the keyboard again');
});
await qa('a customer whose steps cannot be read is not shown over the steps of another', async () => {
  failing = /staff\/workflow$/;
  await choose('c2');
  assert.deepEqual([chosen.value, store.get('gh-wf-customer'), note.hidden], ['c1', 'c1', false], 'the list goes back to the customer on the map');
  assert.match(byId('workflow-counts').textContent, /^Aoife Test’s workflow/);
  press(byId('refresh-workflow')); await settle();
  assert.equal(at(), 'workflow-feedback', 'the message has the keyboard');
  failing = null;
  await choose('c2');
  assert.deepEqual([chosen.value, store.get('gh-wf-customer'), note.hidden], ['c2', 'c2', true]);
});

// ---------- Automations ----------
const sheet = () => document.querySelector('.d-sheet');
const line = () => sheet().querySelector('.portal-feedback');
// What the map does when a card is opened, or an automation is drawn from it.
const onCard = (id, type, detail) => { document.querySelector('.wf-node[data-id="' + id + '"]').focus(); document.dispatchEvent(event(type, { detail })); };
await qa('closing a sheet about a card gives the keyboard to that card', async () => {
  onCard('enquiries', 'gh:canvas-port', { step: 'enquiries' });
  assert.equal(at(), 'Create task');
  key('Escape'); assert.equal(at(), 'enquiries', 'the menu');
  onCard('enquiries', 'gh:canvas-port', { step: 'enquiries' });
  press(named('Create task'));
  key('Escape'); assert.deepEqual([at(), asked], ['enquiries', []], 'a new automation nobody typed in');
  onCard('rule:1', 'gh:canvas-open', { id: 'rule:1' });
  key('Escape'); assert.equal(at(), 'rule:1');
});
await qa('an automation with typing in it asks before it closes', async () => {
  onCard('rule:1', 'gh:canvas-open', { id: 'rule:1' });
  sheet().querySelector('form').elements.name.value = 'A better name';
  yes = false; key('Escape');
  assert.deepEqual([sheetIsOpen(), asked], [true, ['Close without saving? What you typed is lost.']]);
  yes = true; key('Escape');
  assert.equal(sheetIsOpen(), false);
});
await qa('a test gives the keyboard back, a failed one to its message', async () => {
  onCard('rule:1', 'gh:canvas-open', { id: 'rule:1' }); await settle();
  press(named('Run test')); await settle();
  assert.deepEqual([line().textContent, at(), shown.at(-1)], ['Test OK: Task made.', 'Run test', 'Test OK: Task made.'], 'and its answer is brought into view');
  db.run = { status: 'failed', note: 'No answer.' };
  press(named('Run test')); await settle();
  assert.equal(at(), 'Test failed: No answer.');
  key('Escape'); assert.equal(at(), 'rule:1');
});
await qa('what saving an automation answers has the keyboard, so it is in view on a phone too', async () => {
  onCard('enquiries', 'gh:canvas-port', { step: 'enquiries' });
  press(named('Create task'));
  sheet().querySelector('form').elements.name.value = 'New rule';
  submit(sheet().querySelector('form')); await settle();
  assert.match(at(), /^Automation created in test mode/);
  sheet().querySelector('form').elements.name.value = 'A better name';
  press(named('Run test')); await settle();
  assert.match(at(), /^Save your changes first/);
  submit(sheet().querySelector('form')); await settle();
  assert.equal(at(), 'Saved.');
  key('Escape'); assert.equal(at(), 'rule:new');
  db.rules = db.rules.filter((one) => one.id !== 'new');
});
await qa('deleting an automation leaves the keyboard on its step, a failed one on the message', async () => {
  onCard('rule:2', 'gh:canvas-open', { id: 'rule:2' }); await settle();
  failing = /^DELETE/;
  press(named('Delete')); await settle();
  assert.deepEqual([sheetIsOpen(), at()], [true, line().textContent]);
  failing = null;
  press(named('Delete')); await settle();
  assert.deepEqual([sheetIsOpen(), at(), byId('wf-canvas-note').textContent], [false, 'enquiries', 'Automation deleted.']);
});
await qa('starter automations: a failed list is said, one press switches one on, and Escape still works after it', async () => {
  const [rules, starters] = [db.rules, db.starters];
  failing = /automations$/;
  press(byId('wf-starters')); await settle();
  assert.equal(sheetIsOpen(), true, 'the list read before is still there');
  key('Escape');
  failing = null;
  press(byId('wf-starters')); await settle();
  assert.equal(byId('wf-canvas-note').hidden, true, 'the message goes when the list is read');
  failing = /starters$/;
  press(named('Switch on')); await settle();
  assert.equal(at(), line().textContent);
  failing = null; sent = [];
  press(named('Switch on')); press(named('Switch on')); await settle();
  assert.equal(sent.filter((one) => one.startsWith('POST')).length, 1);
  assert.match(at(), /^Switched on in test mode: "Quick reply"/);
  key('Escape'); assert.equal(sheetIsOpen(), false);
  Object.assign(db, { rules, starters });
});
await qa('starter automations that were never read open no empty sheet', async () => {
  db.starters = [];
  press(byId('wf-starters')); await settle(); key('Escape');
  failing = /automations$/;
  press(byId('wf-starters')); await settle();
  assert.deepEqual([sheetIsOpen(), at()], [false, 'wf-canvas-note']);
  assert.match(byId('wf-canvas-note').textContent, /^Automations: /);
});
await qa('a knowledge entry with typing in it asks before it closes', async () => {
  press(byId('kb-new'));
  key('Escape'); await settle();
  assert.deepEqual([sheetIsOpen(), asked], [false, []]);
  press(byId('kb-new'));
  const form = sheet().querySelector('form');
  form.dispatchEvent(event('input', { target: form.elements.answer }));
  yes = false; key('Escape');
  assert.deepEqual([sheetIsOpen(), asked.length], [true, 1]);
  yes = true; key('Escape');
  assert.equal(sheetIsOpen(), false);
});

await qa('a knowledge entry: what a button answers is brought into view, also the versions', async () => {
  press(byId('kb-new'));
  const form = sheet().querySelector('form');
  form.elements.id.value = 'made-up'; form.elements.title.value = 'Made up';
  submit(form); await settle();
  assert.deepEqual([line().textContent, shown.at(-1)], ['Draft saved.', 'Draft saved.']);
  failing = /^PUT/; shown = [];
  submit(form); await settle();
  assert.deepEqual([shown.length, shown[0]], [1, line().textContent]);
  failing = null;
  press(named('History')); await settle();
  assert.deepEqual([shown.at(-1), at()], ['Not published yet.', 'History']);
  key('Escape');
});

// ---------- Team: agents ----------
await qa('agents: a refused name, the end of a key and a revoked one each leave the keyboard somewhere', async () => {
  await openTab('team');
  const form = byId('agent-form');
  form.elements.name.value = 'dub-pc';
  submit(form); await settle();
  assert.equal(at(), 'agent-feedback');
  form.elements.name.value = 'new-pc'; form.reset = () => {};
  submit(form); await settle();
  assert.equal(at(), 'agent-key-value');
  press(byId('agent-key-copy')); await settle();
  assert.deepEqual(shown.at(-1), byId('agent-feedback').textContent, 'what Copy answers is in view');
  press(byId('agent-key-done'));
  assert.equal(at(), 'Make a key for a new agent');
  failing = /^DELETE/;
  press(named('Revoke key', byId('agent-list'))); await settle();
  assert.equal(at(), 'agent-feedback');
  failing = null;
  press(named('Revoke key', byId('agent-list'))); await settle();
  assert.deepEqual([at(), byId('agent-feedback').textContent], ['agent-feedback', 'Key revoked for dub-pc.']);
});

// ---------- Growth: how a call went ----------
await qa('a call gets one answer, also when both buttons are pressed', async () => {
  const calls = byId('funnel-calls');
  failing = /^PATCH/;
  press(named('Showed up', calls)); await settle();
  assert.equal(at(), 'funnel-feedback');
  assert.ok(calls.querySelectorAll('button').every((one) => !one.disabled), 'it can be tried again');
  failing = null; sent = [];
  press(named('Showed up', calls)); press(named('Showed up', calls)); press(named('No-show', calls)); await settle();
  assert.equal(sent.filter((one) => one.startsWith('PATCH')).length, 1);
  assert.deepEqual([at(), byId('funnel-feedback').textContent], ['funnel-feedback', 'Showed up recorded for Guest One.']);
});

// ---------- Apply queue: the CV on a row ----------
await qa('a CV that could not be shown is tried again at the next View, one that was shown is not', async () => {
  const { cvView } = await import('/staff-cv-view.js');
  const line = cvView('/api/staff/candidates/c1/cv/v1', 'Test.pdf');
  document.body.append(line);
  const pages = line.querySelector('.cv-view-pages'), view = line.querySelector('.cv-view-btn');
  failing = /cv/;
  press(view); await settle();
  assert.match(pages.textContent, /could not be shown here/);
  failing = null;
  press(view); press(view); await settle();
  assert.equal(pages.querySelectorAll('canvas').length, 1);
  sent = [];
  press(view); press(view); await settle();
  assert.deepEqual([sent, pages.hidden, pages.querySelectorAll('canvas').length], [[], false, 1]);
  line.remove();
});

// ---------- Today: alerts ----------
await qa('alerts that cannot be read can be tried again', async () => {
  failing = /alerts$/;
  await openTab('today');
  const box = byId('ops-alerts');
  press(named('Try again', box)); await settle();
  assert.match(at(), /^We couldn’t load this information/);
  failing = null;
  press(named('Try again', box)); await settle();
  assert.match(at(), /^Alerts/);
  failing = /alerts$/;
  press(named('Check now', box)); await settle();
  assert.match(at(), /^We couldn’t complete that request/);
});

assert.deepEqual(failed, []);
console.log('Passed Operations by keyboard: sheets close with Escape and ask before typing is lost, the keyboard is never lost after a press, its answer comes into view, a failed list says so and can be tried again.');
