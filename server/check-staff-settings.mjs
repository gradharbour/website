import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import worker from '../dist/server/index.js';

// Operations > Settings as an owner uses it: the real dist/staff-settings.js on a small stand-in for the page, with its
// requests answered by the real Worker on a local database (QA 23 Dec 2026: G2, H11, the limits and old CV files panels), and after
// it dist/staff-launch.js, the two rows above the settings.
// No browser and no network: layout is not proved here.

// ---------- The Worker and its database ----------
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
const files = new Set();
let bucketDown = false;
const env = { DB: { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} }, BUCKET: { delete: async (key) => { if (bucketDown) throw new Error('down'); files.delete(key); } },
GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com,second@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const origin = 'https://gradharbour.example';
const ask = (path, { method = 'GET', body, headers = {} } = {}, who = 'owner') => worker.fetch(new Request(origin + path, { method, body, headers: { ...headers, origin,
  'oai-authenticated-user-id': who, 'oai-authenticated-user-email': who + '@example.com' } }), env);
// The other owner saves something, from their own screen.
const other = async (path, data) => {
  const response = await ask(path, { method: 'PUT', body: JSON.stringify(data), headers: { 'content-type': 'application/json' } }, 'second');
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};
const pause = () => new Promise((resolve) => setTimeout(resolve, 5)); // the version is the time of the save

// ---------- A small stand-in for the page ----------
class Text { constructor(text) { this.text = String(text); } get textContent() { return this.text; } }
class HTMLElement extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.attrs = new Map(); this.parent = null; }
  setAttribute(name, value) { if (name === 'value') this.value = value; else this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  toggleAttribute(name, on) { if (on) this.attrs.set(name, ''); else this.attrs.delete(name); }
  detach() { if (this.parent) this.parent.children = this.parent.children.filter((kid) => kid !== this); this.parent = null; }
  adopt(kids) { return kids.map((kid) => { if (!(kid instanceof HTMLElement)) return new Text(kid); kid.detach(); kid.parent = this; return kid; }); }
  append(...kids) { this.children.push(...this.adopt(kids)); }
  replaceChildren(...kids) { for (const kid of this.children) if (kid.parent) kid.parent = null; this.children = this.adopt(kids); }
  after(...kids) { const { parent } = this; const added = parent.adopt(kids); parent.children.splice(parent.children.indexOf(this) + 1, 0, ...added); }
  replaceWith(kid) { const { parent } = this; if (!parent) return; const at = parent.children.indexOf(this); this.parent = null; parent.children[at] = kid; kid.detach?.(); kid.parent = parent; }
  get textContent() { return this.children.map((kid) => kid.textContent).join(''); }
  set textContent(text) { this.replaceChildren(...(text ? [text] : [])); }
  get isConnected() { return this === page || Boolean(this.parent?.isConnected); }
  get className() { return this.getAttribute('class') || ''; }
  get classList() { return { contains: (name) => this.className.split(/\s+/).includes(name) }; }
  set className(value) { this.attrs.set('class', value); }
  get lastElementChild() { return this.children.at(-1) || null; }
  get options() { return this.children; }
  get value() { return this.typed ?? (this.tag === 'select' ? (this.children.find((kid) => kid.hasAttribute('selected')) || this.children[0])?.value : ''); }
  set value(text) { this.typed = String(text); }
  get checked() { return Boolean(this.ticked); }
  set checked(on) { this.ticked = on; }
  fits(simple) {
    assert.doesNotMatch(simple, /[>+~:]/, 'this stand-in knows only simple selectors, one inside the other');
    const [, tag, rest] = /^([a-z0-9]*)(.*)$/.exec(simple);
    return (!tag || tag === this.tag) && [...rest.matchAll(/([.#])([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, mark, name, attr, value]) =>
      mark === '.' ? this.className.split(/\s+/).includes(name) : mark === '#' ? this.getAttribute('id') === name
        : value === undefined ? this.hasAttribute(attr) : this.getAttribute(attr) === value);
  }
  matches(selector) {
    return selector.split(',').some((one) => {
      const parts = one.trim().split(/\s+/);
      if (!this.fits(parts.pop())) return false;
      let around = this.parent;
      for (const part of parts.reverse()) { while (around && !around.fits(part)) around = around.parent; if (!around) return false; around = around.parent; }
      return true;
    });
  }
  querySelectorAll(selector) { return this.children.flatMap((kid) => kid instanceof HTMLElement ? [...(kid.matches(selector) ? [kid] : []), ...kid.querySelectorAll(selector)] : []); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector) || null; }
  focus() { document.activeElement = this; }
  get parentElement() { return this.parent; }
  contains(node) { for (let one = node; one; one = one.parent) if (one === this) return true; return false; }
  scrollIntoView() { shown.push(this.textContent); }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}
for (const name of ['hidden', 'disabled', 'open', 'readOnly']) {
  Object.defineProperty(HTMLElement.prototype, name, { get() { return this.hasAttribute(name.toLowerCase()); }, set(on) { this.toggleAttribute(name.toLowerCase(), Boolean(on)); } });
}
Object.defineProperty(HTMLElement.prototype, 'tabIndex', { set(value) { this.attrs.set('tabindex', String(value)); } });
const page = new HTMLElement('body');
const make = (tag, attrs = {}, within = page) => { const element = new HTMLElement(tag); for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value); within.append(element); return element; };
const view = make('div', { id: 'settings', class: 's-view' }); // the Settings tab, closed at first
const root = make('div', { id: 'settings-root' }, view);
const refresh = make('button', { id: 'refresh-settings' }, view);
make('span', { id: 'bridge-summary' }, view);
make('div', { id: 'bridge-status' }, view);
make('p', { id: 'settings-feedback' }, view);
const watchers = [];
const shown = []; // what was brought into view, by its words
globalThis.MutationObserver = class { constructor(run) { this.run = run; } observe() { watchers.push(this); } disconnect() { watchers.splice(watchers.indexOf(this), 1); } };
const openTab = () => { view.className = 's-view is-active'; for (const watcher of [...watchers]) watcher.run(); };
const downloads = [];
const questions = [];
let sayYes = true;
globalThis.HTMLElement = HTMLElement;
globalThis.document = { body: page, activeElement: page, createElement: (tag) => new HTMLElement(tag), getElementById: (id) => page.querySelector('#' + id) };
const told = []; // what the page tells its other screens
globalThis.window = { confirm: (text) => { questions.push(text); return sayYes; }, dispatchEvent: (event) => { told.push([event.type, event.detail]); } };
globalThis.localStorage = { getItem: () => null, setItem() {} };

// ---------- The screen's own files, with its requests sent to the Worker ----------
const sent = [];
let refuse = null; // one path that answers 503
let otherWords = null; // what the server says when somebody else saved first, in other words
globalThis.fetch = async (path, options) => {
  sent.push({ path, method: options.method, data: options.body ? JSON.parse(options.body) : undefined });
  if (path === refuse) return Response.json({ error: 'Not available now.' }, { status: 503 });
  const answer = await ask(path, options);
  return answer.status === 409 && otherWords ? Response.json({ error: otherWords }, { status: 409 }) : answer;
};
const folder = await mkdtemp(join(tmpdir(), 'gh-settings-'));
try {
  const names = ['portal-shared.js', 'staff-crm-kit.js', 'staff-lists.js', 'staff-export.js', 'staff-settings.js', 'staff-launch.js'];
  for (const name of names) {
    let code = await readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
    code = code.replace(/from '\/([a-z-]+)\.js'/g, "from './$1.mjs'");
    if (name === 'staff-export.js') code = code.replace(/export function download\([\s\S]*?\n\}/, 'export function download(data, name, type) { globalThis.saved.push({ data, name, type }); }');
    await writeFile(join(folder, name.replace('.js', '.mjs')), code);
  }
  globalThis.saved = downloads;
  const load = (name) => import(pathToFileURL(join(folder, name)));
  const kit = await load('staff-crm-kit.mjs');
  await load('staff-settings.mjs');

  // Waits until a condition holds; the screen has no "finished" signal of its own.
  const until = async (test, what) => {
    for (let turn = 0; turn < 400; turn++) { if (test()) return; await new Promise((resolve) => setTimeout(resolve, 5)); }
    assert.fail('Never happened: ' + what);
  };
  const section = (id) => page.querySelector('#setting-' + id);
  const labelled = (within, text, tag) => within.querySelectorAll('label').find((label) => label.textContent.startsWith(text)).querySelector(tag);
  const button = (within, text) => within.querySelectorAll('button').find((item) => item.textContent === text);
  const feedback = (within) => within.querySelector('.portal-feedback');
  const submit = async (id, wait = /^Saved at|\S/) => {
    const form = section(id).querySelector('form');
    document.activeElement = page; // a browser drops the focus of the button this disables
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !form.hasAttribute('aria-busy') && wait.test(feedback(form).textContent), 'save ' + id);
    return feedback(form).textContent;
  };
  const stored = (key) => JSON.parse(sql.prepare('SELECT value FROM crm_settings WHERE key = ?').get(key)?.value || 'null');
  const lastPut = () => sent.filter((item) => item.method === 'PUT').at(-1).data;

  // Settings that cannot be read: the row of the bridge says so, it does not stay at "Opening…" (QA 23 Dec 2026).
  refuse = '/api/staff/crm/settings';
  kit.staffReady({ role: 'owner', email: 'owner@example.com', can: ['settings', 'export', 'service-control'] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(sent.map((item) => item.path), [], 'nothing is read before somebody opens Settings');
  openTab();
  await until(() => /^Not available now\./.test(page.querySelector('#settings-feedback').textContent), 'the first read fails');
  assert.equal(page.querySelector('#bridge-summary').textContent, 'Not loaded.');
  refuse = null;
  refresh.click();
  await until(() => section('switches'), 'the screen opens');
  assert.deepEqual(root.children.map((item) => item.getAttribute('id').replace('setting-', '')),
    ['export', 'alerts', 'spend', 'booking', 'support', 'templates', 'pages', 'team-work', 'switches', 'applydesk', 'cv-files']);
  // One row per setting: its title and what is set now. The rows are closed and share a name, so a browser keeps one open at a time.
  for (const row of root.children) {
    const id = row.getAttribute('id');
    assert.deepEqual([row.tag, row.open, row.getAttribute('name')], ['details', false, 'settings'], id);
    const summary = row.children[0];
    assert.equal(summary.tag, 'summary', id);
    assert.ok(summary.querySelector('h3').textContent && summary.querySelector('.crm-summary').textContent, id + ' says what is set');
    assert.equal(row.querySelectorAll('.set-edited').filter((mark) => !mark.hidden).length, 0, id);
  }
  assert.match(page.querySelector('#bridge-summary').textContent, /^Not set up/);
  assert.match(section('switches').querySelector('.crm-summary').textContent, /^Task emails off, Google Sheet (on|off)\.$/);
  assert.match(section('switches').textContent, /Email a teammate when someone gives them a task or a chat/, 'the switch counts for a WhatsApp chat too (whatsappAssign)');

  // Typed and not saved: the row says so, a refresh asks first, and the open row stays open.
  const mark = (id) => section(id).querySelector('.set-edited');
  const hours = section('support').querySelector('form');
  labelled(section('support'), 'We reply', 'select').value = 'within 4 hours';
  hours.dispatchEvent(new Event('input'));
  assert.equal(mark('support').hidden, false);
  section('support').open = true;
  sent.length = 0;
  sayYes = false;
  refresh.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(questions.at(-1), /^Refresh drops what you typed and did not save/);
  assert.deepEqual(sent, [], 'No reads nothing');
  assert.equal(labelled(section('support'), 'We reply', 'select').value, 'within 4 hours');
  sayYes = true;
  refresh.click();
  await until(() => section('support') && section('support').querySelector('form') !== hours, 'the refresh');
  assert.deepEqual(root.children.filter((row) => row.open).map((row) => row.getAttribute('id')), ['setting-support']);
  assert.equal(mark('support').hidden, true);
  section('support').open = false;
  // A save clears the mark, and the row shows the new value.
  labelled(section('support'), 'We reply', 'select').value = 'within two working days';
  section('support').querySelector('form').dispatchEvent(new Event('input'));
  await submit('support', /^(Saved|Someone)/);
  assert.equal(mark('support').hidden, true);
  assert.match(shown.at(-1), /^Saved at/, 'the answer under the button is brought into view (QA 23 Dec 2026)');
  // What a form does not send says why, in view as well.
  const ticks = section('support').querySelectorAll('input').filter((input) => input.getAttribute('type') === 'checkbox');
  const before = ticks.map((input) => input.checked);
  for (const input of ticks) input.checked = false;
  document.activeElement = page;
  section('support').querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
  assert.deepEqual([shown.at(-1), document.activeElement], ['Choose at least one day.', feedback(section('support'))]);
  ticks.forEach((input, index) => { input.checked = before[index]; });
  assert.match(section('support').querySelector('.crm-summary').textContent, /Replies within two working days\.$/);

  // G2. Two owners have the reply templates open. The other one saves first.
  const template = (id, name, body) => ({ id, name, channel: 'email', subject: 'Hello', body });
  labelled(section('templates'), 'Text', 'textarea'); // the default templates are listed
  const mine = section('templates').querySelector('textarea');
  mine.value = 'A long answer I typed for ten minutes.';
  mine.dispatchEvent(new Event('input'));
  const theirs = { items: [template('one', 'Theirs', 'Written by the other owner.')] };
  await other('/api/staff/crm/settings', { key: 'templates', value: theirs });
  // They also change the social pages, which this owner is typing in too.
  const linkedin = labelled(section('pages'), 'LinkedIn page', 'input');
  linkedin.value = 'https://www.linkedin.com/company/mine';
  await other('/api/staff/crm/settings', { key: 'channels', value: { linkedin: 'https://www.linkedin.com/company/theirs' } });
  assert.match(await submit('templates'), /^Someone else changed this setting\. Reload it to see their version\. What you typed is kept\. Reload$/);
  assert.deepEqual(stored('templates').items.map((item) => item.name), ['Theirs'], 'nothing was overwritten');
  assert.equal(section('templates').querySelector('textarea').value, 'A long answer I typed for ten minutes.', 'the form is as it was');
  assert.equal(document.activeElement, feedback(section('templates')), 'the message takes the focus');
  button(feedback(section('templates')), 'Reload').click();
  await until(() => section('templates').querySelector('.crm-typed'), 'the reload');
  assert.equal(section('templates').open, true, 'the row is open after the reload');
  const [fresh, kept] = section('templates').querySelectorAll('form');
  assert.deepEqual(fresh.querySelectorAll('textarea').map((box) => box.value), ['Written by the other owner.'], 'their version is in the form');
  assert.equal(kept.querySelector('textarea').value, 'A long answer I typed for ten minutes.', 'what was typed is under it');
  assert.equal(kept.querySelector('textarea').readOnly, true, 'and can still be selected and copied');
  assert(kept.querySelectorAll('button, select').every((item) => item.disabled), 'but not saved');
  assert(kept.querySelectorAll('button').every((item) => item.hidden), 'and no button of the copy is offered (QA 23 Dec 2026)');
  assert.match(section('templates').querySelector('.crm-summary').textContent, /Theirs/);
  assert.match(feedback(fresh).textContent, /What you typed is under it/);
  // Reloading one setting takes only that one: the other form still carries its old version, so it is refused as well.
  assert.match(await submit('pages'), /^Someone else changed/);
  assert.equal(stored('channels').linkedin, 'https://www.linkedin.com/company/theirs');
  assert.equal(labelled(section('pages'), 'LinkedIn page', 'input').value, 'https://www.linkedin.com/company/mine');
  // After the reload a save works, and the next one too, with the version the server gave back.
  for (const text of ['Both together.', 'Both together, once more.']) {
    const box = section('templates').querySelector('textarea');
    box.value = text;
    box.dispatchEvent(new Event('input'));
    await pause();
    assert.match(await submit('templates', /^(Saved|Someone)/), /^Saved at/);
    assert.equal(stored('templates').items[0].body, text);
  }
  assert.equal(section('templates').querySelector('.crm-typed').querySelector('textarea').value, 'A long answer I typed for ten minutes.', 'a save does not remove the kept text');
  // A second clash keeps both texts.
  await pause();
  await other('/api/staff/crm/settings', { key: 'templates', value: theirs });
  const again = section('templates').querySelector('textarea');
  again.value = 'My second try.';
  again.dispatchEvent(new Event('input'));
  await submit('templates', /^Someone/);
  button(feedback(section('templates')), 'Reload').click();
  await until(() => section('templates').querySelectorAll('.crm-typed').length === 2, 'the second reload');
  assert.deepEqual(section('templates').querySelectorAll('.crm-typed').map((item) => item.querySelector('textarea').value), ['My second try.', 'A long answer I typed for ten minutes.']);

  // A switch goes back, and Reload shows the other owner's choice.
  await other('/api/staff/crm/settings', { key: 'tasks', value: { assignMail: true } });
  await other('/api/staff/crm/settings', { key: 'tasks', value: { assignMail: false } });
  const flip = () => section('switches').querySelector('input');
  flip().checked = true;
  document.activeElement = page;
  flip().dispatchEvent(new Event('change'));
  await until(() => /^Someone/.test(feedback(section('switches')).textContent), 'the switch is refused');
  assert.equal(flip().checked, false);
  assert.equal(document.activeElement, feedback(section('switches')), 'the message has the keyboard (QA 23 Dec 2026)');
  assert.doesNotMatch(feedback(section('switches')).textContent, /typed/);
  button(section('switches'), 'Reload').click();
  await until(() => !button(section('switches'), 'Reload'), 'the switches reload');
  flip().checked = true;
  document.activeElement = page;
  flip().dispatchEvent(new Event('change'));
  await until(() => /^Saved/.test(feedback(section('switches')).textContent), 'the switch saves');
  assert.equal(document.activeElement, flip(), 'a saved switch has the keyboard again');
  assert.deepEqual(stored('tasks'), { assignMail: true });

  // Team work: the values for everybody, by their own route. A list for each, with one line that says what it changes.
  const team = () => section('team-work'), line = () => team().querySelector('.crm-summary').textContent;
  assert.equal(line(), 'Roles are due after 1 working day, messages after 1 working day. Days off: Sat, Sun. No limit of roles a day. Morning email at 08:15.');
  for (const [text, count, now] of [['A role is due after', 4, '1'], ['A message is due after', 3, '1'], ['Roles a day', 27, '0'], ['Morning email', 4, '8'], ['Email when a role needs a person', 2, 'true']]) {
    const list = labelled(team(), text, 'select');
    assert.deepEqual([list.children.length, list.value], [count, now], text);
    assert.ok(labelled(team(), text, 'small').textContent.length > 20, text + ' says what it changes');
  }
  const days = () => team().querySelector('fieldset').querySelectorAll('input');
  assert.deepEqual(days().map((box) => box.checked), [false, false, false, false, false, true, true]);
  for (const box of days()) box.checked = true;
  sent.length = 0;
  assert.equal(await submit('team-work', /^Leave/), 'Leave at least one working day.');
  assert.deepEqual(sent, []);
  days().forEach((box, index) => { box.checked = index >= 4; });
  labelled(team(), 'A role is due after', 'select').value = '2';
  labelled(team(), 'Roles a day', 'select').value = '10';
  labelled(team(), 'Morning email', 'select').value = '9';
  assert.match(await submit('team-work'), /^Saved at/);
  assert.deepEqual(stored('work'), { roleDays: 2, messageDays: 1, daysOff: [0, 5, 6], roleLimit: 10, mail: true, mailHour: 9, needsMail: true });
  assert.equal(line(), 'Roles are due after 2 working days, messages after 1 working day. Days off: Fri to Sun. 10 roles a day for each person. Morning email at 09:15.');
  assert.deepEqual(told.at(-1), ['gh:work-changed', { changed: [], leads: [], refused: [], team: true }], 'My work and the Team view read again what is due');
  // The other owner saved first: nothing is written over it, and Reload shows theirs with what was typed under it.
  await pause();
  const theirWork = await ask('/api/staff/work/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: (await (await ask('/api/staff/work/settings')).json()).version, mail: false }) }, 'second');
  assert.equal(theirWork.status, 200);
  labelled(team(), 'A message is due after', 'select').value = '0';
  assert.match(await submit('team-work', /Reload/), /^Someone else changed this setting after you opened it\. What you typed is kept\./);
  assert.equal(stored('work').messageDays, 1);
  button(feedback(team()), 'Reload').click();
  await until(() => labelled(team(), 'Morning email', 'select').value === 'off', 'the version of the other owner');
  assert.match(line(), /No morning email\.$/);
  assert.equal(team().querySelector('.crm-typed').querySelectorAll('select')[1].value, '0');
  labelled(team(), 'A message is due after', 'select').value = '0';
  assert.match(await submit('team-work'), /^Saved at/);
  assert.match(line(), /messages the same day/);
  assert.deepEqual([stored('work').messageDays, stored('work').mail, stored('work').mailHour], [0, false, 9], 'the hour stays for when the email is on again');

  // An empty text in a closed template stops the save, and a browser can only point at it when the template opens. Removing a template
  // leaves the keyboard at the button that adds one, and opening a blocked date again leaves it at the date (QA 23 Dec 2026).
  const folded = section('templates').querySelector('.crm-template');
  folded.open = false;
  folded.querySelector('textarea').dispatchEvent(new Event('invalid'));
  assert.equal(folded.open, true);
  button(folded, 'Remove this template').click();
  assert.equal(document.activeElement, button(section('templates'), 'Add a template'));
  const blockDay = labelled(section('booking'), 'Date to block', 'input');
  blockDay.value = '2100-06-01';
  button(section('booking'), 'Block this date').focus(); // a press in a browser
  button(section('booking'), 'Block this date').click();
  assert.match(shown.at(-1), /added\. Save booking hours to keep it\.$/, 'what is still to do comes into view');
  document.activeElement = page;
  button(section('booking'), '×').click();
  assert.equal(document.activeElement, blockDay);

  // Who gets the alerts: somebody who left the team is not named, because the server sends them none.
  const access = (enabled) => other('/api/staff/access', { email: 'left@example.com', role: 'bookings', enabled });
  await access(true);
  await other('/api/staff/crm/settings', { key: 'alerts', value: { ...stored('alerts') || {}, enabled: true, recipients: ['left@example.com'], suspect: false, dailyCap: 10, forms: {} } });
  await access(false);
  refresh.click();
  await until(() => /up to 10 a day/.test(section('alerts')?.querySelector('.crm-summary').textContent || ''), 'the alerts are read again');
  assert.match(section('alerts').querySelector('.crm-summary').textContent, /Alerts go to the owners, up to 10 a day/);

  // G3: the note says what an owner must still change by hand.
  assert.match(section('support').textContent, /The website pages and customer emails still have their own text for the reply time\. Change them too if you change this\./);

  // The values of the applying tool have one place, Control > Defaults: this row leads there, and a save of the other limit keeps the runs a day.
  assert.match(section('applydesk').querySelector('.crm-summary').textContent, /^In Control, under Defaults$/);
  assert.equal(section('applydesk').querySelector('a').getAttribute('href'), '#control?view=defaults');
  assert.equal(section('applydesk').querySelectorAll('input, select, form').length, 0, 'nothing to change in two places');
  await other('/api/staff/crm/settings', { key: 'spend', value: { whatsappAi: 100, cloudRuns: 33, digest: true } });
  refresh.click();
  await until(() => /at most 100 WhatsApp AI answers/.test(section('spend')?.querySelector('.crm-summary').textContent || '') && !root.hasAttribute('aria-busy'), 'the limits are read again');
  const ai = () => section('spend').querySelector('form').querySelectorAll('input')[0];
  assert.doesNotMatch(section('spend').querySelector('form').textContent, /[Cc]loud runs/);
  ai().value = '40';
  await pause();
  assert.match(await submit('spend', /^(Saved|Someone)/), /^Saved at/);
  assert.deepEqual(stored('spend'), { whatsappAi: 40, cloudRuns: 33, digest: true });
  // Whoever saved first, and whatever words the server has for it (the older settings, the tool's new name, the words of Control): what was
  // typed stays, Reload is offered, and nothing is overwritten. Here somebody changed the runs a day in Control meanwhile.
  for (const [index, words] of ['Someone else changed the Apply Desk settings. Reload to see them.', 'Someone else changed the ApplyJet settings. Reload to see them.', 'Changed by second@example.com 24 Dec, 10:05.'].entries()) {
    await pause();
    await other('/api/staff/crm/settings', { key: 'spend', value: { whatsappAi: 50 + index, cloudRuns: 20 + index, digest: true } });
    const row = section('spend');
    ai().value = '8';
    otherWords = words;
    assert.equal(await submit('spend', /^(Saved|Someone|Changed)/), words + ' What you typed is kept. Reload');
    otherWords = null;
    assert.equal(stored('spend').cloudRuns, 20 + index);
    button(feedback(row), 'Reload').click();
    await until(() => section('spend') !== row && section('spend').querySelector('.crm-typed'), 'the reload after: ' + words);
    assert.deepEqual([ai().value, section('spend').querySelector('.crm-typed').querySelectorAll('input')[0].value], [String(50 + index), '8'], words);
  }

  // Old CV files: asks first, deletes nothing on No, and says what happened.
  const cleanup = async (wait) => {
    button(section('cv-files'), 'Delete old CV files').click();
    await until(() => wait.test(feedback(section('cv-files')).textContent), 'the clean-up: ' + wait);
  };
  sql.prepare("INSERT OR IGNORE INTO candidates (id, email, created_at) VALUES ('c1', 'c1@example.com', '2026-01-01T00:00:00.000Z')").run();
  for (let index = 0; index < 27; index++) sql.prepare('INSERT INTO cv_cleanup (id, candidate_id, created_at, ready) VALUES (?, ?, ?, 1)').run('cv-' + index, 'c1', '2026-01-01T00:00:00.000Z');
  const waiting = () => sql.prepare('SELECT count(*) AS total FROM cv_cleanup').get().total;
  sayYes = false;
  button(section('cv-files'), 'Delete old CV files').click();
  assert.match(questions.at(-1), /^Delete CV files that no record uses\?/);
  assert.equal(waiting(), 27);
  assert(!sent.some((item) => item.path === '/api/staff/cv-cleanup'), 'No sends nothing');
  sayYes = true;
  await cleanup(/^Deleted 25 old CV files\. There may be more: press the button again\.$/);
  bucketDown = true;
  await cleanup(/^2 files could not be deleted\. They stay on the list for the next try\.$/);
  bucketDown = false;
  await cleanup(/^Deleted 2 old CV files\.$/);
  await cleanup(/^There are no old CV files to delete\.$/);
  assert.equal(waiting(), 0);

  // H11: Excel asks for one sheet after another, in parts, and is one line in the activity log.
  const now = new Date().toISOString();
  const add = sql.prepare(`INSERT INTO crm_people (id, email, created_at, updated_at, last_activity_at, kind, lifecycle, source, consent, email_status, created_by, updated_by)
    VALUES (?1, ?1 || '@many.example', ?2, ?2, ?2, 'employer', 'prospect', 'import', 'none', 'unknown', 'owner@example.com', 'owner@example.com')`);
  for (let index = 0; index < 1100; index++) add.run('p' + index, now);
  const exports = () => sql.prepare("SELECT details FROM staff_activity WHERE action = 'Exported CRM data'").all().map((row) => JSON.parse(row.details));
  sent.length = 0;
  button(section('export'), 'Download Excel file').click();
  await until(() => downloads.length === 1 && /^Downloaded/.test(feedback(section('export')).textContent), 'the workbook');
  assert.equal(feedback(section('export')).textContent, 'Downloaded 1100 rows in 13 sheets.');
  const asked = sent.map((item) => new URLSearchParams(item.path.split('?')[1]));
  assert(asked.every((query) => query.get('sheet')), 'never the whole export at once');
  assert.equal(new Set(asked.map((query) => query.get('sheet'))).size, 13);
  assert.equal(asked.filter((query) => query.get('sheet') === 'People').length, 3, '1,100 people come in 3 parts');
  assert.match(downloads[0].name, /^gradharbour-crm-all-.*\.xlsx$/);
  const book = Buffer.from(downloads[0].data).toString('latin1');
  assert(book.includes('p0@many.example<') && book.includes('p1099@many.example<'), 'the first and the last person are in the file');
  assert.equal(exports().length, 1);
  assert.equal(exports()[0].rows, 1100);
  assert.equal(exports()[0].sheets.length, 13);
  // CSV: only its own sheet.
  sent.length = 0;
  labelled(section('export'), 'Or one sheet as CSV', 'select').value = 'People';
  button(section('export'), 'Download CSV').click();
  await until(() => downloads.length === 2 && /^Downloaded/.test(feedback(section('export')).textContent), 'the CSV');
  assert.equal(feedback(section('export')).textContent, 'Downloaded 1100 rows of People.');
  assert.deepEqual([...new Set(sent.map((item) => new URLSearchParams(item.path.split('?')[1]).get('sheet')))], ['People']);
  assert.equal(String(downloads[1].data).trim().split('\r\n').length, 1101);
  assert.equal(exports().length, 2);
  // Both buttons are off while a file is made. After it the keyboard is at the button that was pressed, or at what went wrong.
  const csv = button(section('export'), 'Download CSV');
  const makeCsv = async (wait) => { document.activeElement = page; csv.click(); await until(() => wait.test(feedback(section('export')).textContent), 'the CSV: ' + wait); };
  await makeCsv(/^Downloaded/);
  assert.equal(document.activeElement, csv);
  refuse = sent.find((item) => item.path.includes('sheet=People')).path;
  await makeCsv(/^Not available now\.$/);
  assert.equal(document.activeElement, feedback(section('export')));
  refuse = null;

  // ---------- The launch checklist and the company details ----------
  const launchRow = make('details', { id: 'launch-checklist' }, view);
  make('span', { id: 'launch-summary' }, make('summary', {}, launchRow));
  const launchBody = make('div', { id: 'launch-body' }, launchRow);
  const companyRow = make('details', { id: 'company-details' }, view);
  make('span', { class: 'set-edited', hidden: '' }, companyRow);
  make('span', { id: 'company-summary' }, companyRow);
  const companyBody = make('div', { id: 'company-body' }, companyRow);
  await load('staff-launch.mjs');
  const news = (within) => within.querySelector('[role="status"]');
  const legalName = () => companyBody.querySelector('form input');
  await until(() => legalName() && launchBody.querySelector('fieldset input'), 'both rows are read');
  // Another owner saves the company details while this one types: their version is one press away, and what was typed stays readable.
  const saveTheirs = async (name) => {
    const { company, version } = await (await ask('/api/staff/company')).json();
    await pause();
    await other('/api/staff/company', { ...company, legalName: name, version });
  };
  const saveCompany = async (wait) => {
    document.activeElement = page;
    companyBody.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => wait.test(news(companyBody).textContent), 'the company details: ' + wait);
  };
  legalName().value = 'Mine Limited';
  companyBody.querySelector('form').dispatchEvent(new Event('input'));
  await saveTheirs('Theirs Limited');
  await saveCompany(/^Someone else changed the company details\. Reload to see them\. Reload$/);
  assert.deepEqual([document.activeElement === news(companyBody), legalName().value], [true, 'Mine Limited']);
  refuse = '/api/staff/company';
  button(companyBody, 'Reload').click();
  await until(() => /^Not available now\. Reload$/.test(news(companyBody).textContent), 'the reload fails');
  assert.equal(legalName().value, 'Mine Limited', 'a reload that fails takes nothing away');
  refuse = null;
  button(companyBody, 'Reload').click();
  await until(() => legalName().value === 'Theirs Limited', 'their version');
  assert.equal(news(companyBody).textContent, 'This is the version saved now. You had typed: Mine Limited');
  assert.equal(document.activeElement, news(companyBody));
  legalName().value = 'Mine Limited';
  await pause();
  await saveCompany(/^Saved\./);
  assert.match(shown.at(-1), /^Saved\. The footer/, 'in view');
  // Refresh settings reads them again as well, but not over typing.
  await saveTheirs('Theirs Again Limited');
  refresh.click();
  await until(() => legalName().value === 'Theirs Again Limited', 'Refresh settings');
  legalName().value = 'Typed';
  companyBody.querySelector('form').dispatchEvent(new Event('input'));
  sent.length = 0;
  refresh.click();
  await until(() => sent.some((item) => item.path === '/api/staff/launch'), 'the checklist is read again');
  assert(!sent.some((item) => item.path === '/api/staff/company'));
  assert.equal(legalName().value, 'Typed');
  // A tick that fails goes back, and the message has the keyboard. So does "Check again".
  await new Promise((resolve) => setTimeout(resolve, 30));
  const box = launchBody.querySelector('fieldset input');
  refuse = '/api/staff/launch';
  box.checked = true;
  document.activeElement = page;
  box.dispatchEvent(new Event('change'));
  await until(() => /^Not available now\.$/.test(news(launchBody).textContent), 'the tick is refused');
  assert.deepEqual([box.checked, document.activeElement === news(launchBody)], [false, true]);
  document.activeElement = page;
  button(launchBody, 'Check again').click();
  await until(() => document.activeElement === news(launchBody), 'Check again says what went wrong');
  refuse = null;
  document.activeElement = page;
  button(launchBody, 'Check again').click();
  await until(() => shown.at(-1) === 'Checked again just now.', 'the answer of Check again is in view');
} finally {
  await rm(folder, { recursive: true, force: true });
}
console.log('Passed the Settings screen: a save from an old copy keeps what was typed and offers Reload, the way to Control, old CV files and exports in parts, the company details of two owners, and the keyboard after each press.');
