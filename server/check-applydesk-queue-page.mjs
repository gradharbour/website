import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The Apply queue page (dist/staff-apply-queue.js) run for real against a small stand-in for the browser and the server: no browser, no
// network. QA 23 Dec 2026: the log-in code, the apply pack, a state longer than the list, an Applied role, and the gh:apply-queue event.
// Fictional people only.
registerHooks({ resolve: (name, context, next) => (/^\/[a-z0-9-]+\.js$/.test(name) ? { url: new URL('../dist' + name, import.meta.url).href, shortCircuit: true } : next(name, context)) });

// ---------- The stand-in page ----------
let scrolledTo = [];
class Node {
  constructor(tag) { Object.assign(this, { tag, attrs: new Map(), kids: [], parent: null, on: new Map(), hidden: false, disabled: false, checked: false, value: '' }); }
  get className() { return this.getAttribute('class') || ''; } set className(value) { this.setAttribute('class', value); }
  get classList() { const all = () => this.className.split(/\s+/).filter(Boolean); return { contains: (name) => all().includes(name), add: (name) => { if (!all().includes(name)) this.className = [...all(), name].join(' '); } }; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); if (name === 'open') this.open = true; }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); } removeAttribute(name) { this.attrs.delete(name); if (name === 'disabled') this.disabled = false; }
  toggleAttribute(name, on) { if (on) this.attrs.set(name, ''); else this.attrs.delete(name); }
  get textContent() { return this.kids.map((kid) => (typeof kid === 'string' ? kid : kid.textContent)).join(''); }
  set textContent(value) { this.kids = value === '' ? [] : [String(value)]; }
  append(...kids) { for (const kid of kids) { assert.ok(kid != null, 'nothing prints the word null'); if (typeof kid !== 'string') { kid.remove(); kid.parent = this; } this.kids.push(kid); } }
  replaceChildren(...kids) { for (const kid of this.kids) if (typeof kid !== 'string') kid.parent = null; this.kids = []; this.append(...kids); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((kid) => kid !== this); this.parent = null; }
  get childElementCount() { return this.kids.filter((kid) => typeof kid !== 'string').length; }
  addEventListener(name, run) { this.on.set(name, [...(this.on.get(name) || []), run]); }
  async fire(name, extra = {}) { for (const run of this.on.get(name) || []) await run({ target: this, currentTarget: this, preventDefault() {}, ...extra }); }
  focus() {} scrollIntoView() { scrolledTo.push(this.getAttribute('data-match') || this.tag); }
  get all() { return this.kids.flatMap((kid) => (typeof kid === 'string' ? [] : [kid, ...kid.all])); }
  fits(selector) { const [, tag, rest] = /^([a-z0-9]*)(.*)$/.exec(selector);
    return (!tag || tag === this.tag) && [...rest.matchAll(/\.([\w-]+)|\[([\w-]+)(?:="?([^\]"]*)"?)?\]/g)].every(([, css, name, value]) => (css ? this.classList.contains(css) : this.hasAttribute(name) && (value === undefined || this.getAttribute(name) === value))); }
  querySelectorAll(selector) { const any = selector.split(',').map((one) => one.trim()); return this.all.filter((node) => any.some((one) => node.fits(one))); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
const root = new Node('div');
const page = new Node('window');
const place = { hash: '', origin: 'https://queue.invalid', href: 'https://queue.invalid/staff' };
let said = [];
let yes = true;
Object.assign(globalThis, { document: { createElement: (tag) => new Node(tag), getElementById: (id) => (id === 'aq-root' ? root : null), querySelector: () => null, body: new Node('body'), addEventListener() {} },
  window: Object.assign(page, { confirm: () => yes, location: place }), location: place });
const timers = [];
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (run, ms, ...args) => { if (ms >= 60000) { timers.push({ run, ms }); return { unref() {} }; } return realTimeout(run, ms, ...args); };
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => setImmediate(done)); };

// ---------- The stand-in server ----------
const ME = 'holder@example.invalid';
const make = (matchId, state, extra = {}) => ({ matchId, candidateId: 'c-1', customer: 'Fictional Tester', role: 'Designer', company: 'Company ' + matchId, state, reason: null, takenBy: null, postingOpen: false, waitedHours: 2, blocked: null, cvId: null, ...extra });
const everything = [
  make('code', 'needs-person', { reason: 'code', takenBy: ME, cvId: 'cv-1' }), make('wait', 'waiting-customer', { reason: 'account', takenBy: ME }),
  make('captcha', 'needs-person', { reason: 'captcha', takenBy: ME }), make('free', 'needs-person', { reason: 'code' }), make('mate', 'needs-person', { reason: 'code', takenBy: 'mate@example.invalid' }),
  make('ready', 'ready-to-apply'), make('sent', 'applied'), make('sent-mine', 'applied', { takenBy: ME }), make('answer', 'reply'),
  make('hand', 'ready-to-apply', { takenBy: ME }),
  ...['old-1', 'old-2', 'old-3'].map((id) => make(id, 'closed')),
];
const pack = { jobUrl: 'https://jobs.example.invalid/1', cv: { id: 'cv-1' }, coverLetter: 'Dear team,\nI would like to join you.', answers: [{ key: 'city', label: 'City', value: 'Cork' }, { key: 'notice', label: 'Notice period', value: '1 month' }],
  answersMissing: ['Phone number'], claims: ['Kubernetes', 'A driving licence'], accounts: [] };
let codeAnswer = { code: '447755', from: 'no-reply@workday.example.invalid', receivedAt: '2026-12-23T10:00:00.000Z' };
let sentToServer = [];
let listed = (item) => !item.matchId.startsWith('old-') || item.matchId === 'old-1'; // the full list leaves two closed roles out
globalThis.fetch = async (path, { method = 'GET', body } = {}) => {
  const url = new URL(path, 'https://queue.invalid');
  sentToServer.push(method + ' ' + url.pathname + url.search + (body && body !== '{}' ? ' ' + body : ''));
  const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/api/staff/apply-queue') {
    const state = url.searchParams.get('state');
    const counts = {}; for (const item of everything) counts[item.state] = (counts[item.state] || 0) + 1;
    return answer({ items: everything.filter((item) => (state ? item.state === state : listed(item))), counts });
  }
  const [, id, verb] = /^\/api\/staff\/apply-queue\/([^/]+)\/([a-z]+)/.exec(url.pathname) || [];
  if (verb === 'pack') return id === 'code' || id === 'hand' ? answer({ pack: { ...pack, cv: { id: everything.find((item) => item.matchId === id).cvId } } }) : answer({ error: 'No pack.' }, 409);
  if (verb === 'cloud') return id === 'hand' ? answer({ session: { state: 'manual', route: 'job-board' }, liveUrl: 'https://live.example.invalid/1' }) : answer({ session: null, liveUrl: null });
  if (verb === 'code') return codeAnswer ? answer(codeAnswer) : answer({ error: 'No code found yet.' }, 404);
  return answer({ item: {} });
};
const rows = () => root.querySelectorAll('.aq-row').map((row) => row.getAttribute('data-match'));
const row = (id) => root.querySelector('.aq-row[data-match="' + id + '"]');
const button = (where, text) => where.querySelectorAll('button').find((one) => one.textContent === text) || null;
const names = (id) => row(id).querySelectorAll('.aq-actions')[0]?.querySelectorAll('button').map((one) => one.textContent) || [];
const press = async (id, text) => { const one = button(row(id), text); assert.ok(one, text + ' on ' + id + ': ' + names(id).join(', ')); await one.fire('click'); await settle(); };
const chipFor = (state) => root.querySelector('button[data-state="' + state + '"]');
const status = () => root.querySelector('.aq-status').textContent;
const showState = async (state) => { await chipFor(state).fire('click'); await settle(); };

const failed = [];
const qa = async (name, test) => { try { await test(); } catch (error) { failed.push(name + ': ' + String(error.message || error).split('\n').slice(0, 7).join(' ')); } };

await import('/staff-apply-queue.js');
(await import('/staff-crm-kit.js')).staffReady({ role: 'admin', email: ME, can: ['ops'] });
await settle();
assert.deepEqual(rows(), ['code', 'captcha', 'free', 'mate'], 'the page opens on Needs a person');

await qa('D3 the code button is there for the person holding the role', async () => {
  assert.ok(names('code').includes('Get log-in code'));
  for (const id of ['captcha', 'free', 'mate']) assert.ok(!names(id).includes('Get log-in code'), id);
  await press('code', 'Get log-in code');
  assert.ok(sentToServer.includes('POST /api/staff/apply-queue/code/code'), 'asked with POST');
  assert.match(row('code').textContent, /Log-in code: 447755/);
  assert.match(row('code').textContent, /from an email sent by no-reply@workday\.example\.invalid/, 'and where it came from');
  assert.doesNotMatch(status(), /447755/, 'the code is not repeated in the status line');
  // It stays when the list is drawn again, and goes by itself.
  await showState('ready-to-apply'); await showState('needs-person');
  assert.match(row('code').textContent, /447755/);
  const timer = timers.at(-1);
  assert.ok(timer && timer.ms <= 10 * 60000, 'hidden again after at most 10 minutes');
  timer.run();
  assert.doesNotMatch(root.textContent, /447755/);
  await showState('ready-to-apply'); await showState('needs-person');
  assert.doesNotMatch(root.textContent, /447755/, 'and it does not come back');
});
await qa('D3 no code yet', async () => {
  codeAnswer = null;
  await press('code', 'Get log-in code');
  assert.equal(status(), 'No code found yet.');
  assert.ok(!root.querySelector('.aq-code'));
  assert.equal(button(row('code'), 'Get log-in code').disabled, false, 'it can be pressed again');
  codeAnswer = { code: 'AB12', from: 'mail.example.invalid', receivedAt: '2026-12-23T10:00:00.000Z' };
  await showState('waiting-customer');
  await press('wait', 'Get log-in code');
  assert.match(row('wait').textContent, /Log-in code: AB12/, 'also while the role waits on the customer');
});
// Deepak, 23 Dec 2026: a customer is never asked for a log-in code, so a role that waits for one has no such button.
await qa('D4 a code is never asked from the customer', async () => {
  await showState('needs-person');
  assert.ok(!names('code').includes('Ask the customer'), names('code').join(', '));
  await press('captcha', 'Ask the customer');
  await row('captcha').querySelector('form').fire('submit'); await settle();
  assert.match(status(), /The customer has been asked/);
});

await qa('the apply pack is a folded panel on a taken row', async () => {
  await showState('needs-person');
  const panel = row('code').querySelector('details.aq-pack');
  assert.ok(panel, 'on the row this person holds');
  assert.ok(!panel.hasAttribute('open'), 'folded');
  assert.equal(panel.querySelector('summary').textContent, 'Apply pack');
  for (const text of ['City', 'Cork', 'Notice period', '1 month', 'Phone number', 'Kubernetes', 'A driving licence']) assert.ok(panel.textContent.includes(text), text);
  const letter = panel.querySelector('textarea');
  assert.equal(letter.value, pack.coverLetter);
  assert.ok(letter.hasAttribute('readonly'));
  for (const id of ['captcha', 'free', 'mate']) assert.ok(!row(id).querySelector('.aq-pack'), id);
  // Left open, it stays open when the list is drawn again.
  panel.open = true; await panel.fire('toggle');
  await showState('ready-to-apply'); await showState('needs-person');
  assert.ok(row('code').querySelector('.aq-pack').hasAttribute('open'));
});
await qa('the pack is read again for a new CV and dropped with the role', async () => {
  const reads = () => sentToServer.filter((one) => one === 'GET /api/staff/apply-queue/code/pack').length;
  const refresh = async () => { await button(root, 'Refresh queue').fire('click'); await settle(); };
  const before = reads();
  await refresh(); assert.equal(reads(), before, 'the same CV: not read again');
  const role = everything.find((item) => item.matchId === 'code');
  role.cvId = 'cv-2'; await refresh(); assert.equal(reads(), before + 1, 'a new CV: read again');
  role.takenBy = null; await refresh();
  assert.ok(!row('code').querySelector('.aq-pack'), 'not after the role was let go');
  role.takenBy = ME; await refresh();
});

await qa('D9 a by-hand cloud session has no Done, continue', async () => {
  await showState('ready-to-apply');
  const cloud = row('hand').querySelector('.aq-cloud');
  assert.deepEqual(cloud.querySelectorAll('button').map((one) => one.textContent), ['Close session']);
  assert.ok(cloud.textContent.includes('Open live view'));
});

await qa('Applied and Reply ask nothing about the posting', async () => {
  assert.ok(row('ready').querySelector('.aq-check'), 'asked before applying');
  await showState('applied');
  assert.ok(!row('sent').querySelector('.aq-check'));
  await press('sent', 'Take');
  assert.ok(sentToServer.includes('POST /api/staff/apply-queue/sent/take') && !sentToServer.includes('POST /api/staff/apply-queue/sent/open'));
  assert.deepEqual(names('sent-mine'), ['Release', 'Mark reply', 'Close']);
  await press('sent-mine', 'Mark reply');
  assert.ok(sentToServer.includes('POST /api/staff/apply-queue/sent-mine/move {"to":"reply"}'));
  await showState('reply');
  assert.ok(!row('answer').querySelector('.aq-check'));
});

await qa('D5 a state longer than the list is read on its own', async () => {
  sentToServer = [];
  await showState('closed');
  assert.deepEqual(rows().sort(), ['old-1', 'old-2', 'old-3']);
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue?state=closed']);
  await showState('needs-person'); await showState('closed');
  assert.equal(sentToServer.length, 1, 'once');
  await button(root, 'Refresh queue').fire('click'); await settle();
  assert.equal(rows().length, 3, 'also after a refresh');
});
await qa('D5 a link to a role outside the list opens it', async () => {
  await showState('needs-person');
  await button(root, 'Refresh queue').fire('click'); await settle();
  place.hash = '#apply-queue?match=old-3'; await page.fire('hashchange'); await settle();
  assert.ok(rows().includes('old-3'));
  assert.ok(row('old-3').classList.contains('is-focus'));
  place.hash = '#apply-queue?match=gone'; await page.fire('hashchange'); await settle();
  assert.equal(status(), 'This role is no longer in the Apply queue.');
});

const ask = async (detail) => { await page.fire('gh:apply-queue', { detail }); await settle(); };
await qa('gh:apply-queue opens a state or a role', async () => {
  scrolledTo = [];
  await ask({ state: 'ready-to-apply' });
  assert.equal(chipFor('ready-to-apply').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(rows(), ['ready', 'hand']);
  assert.deepEqual(scrolledTo, ['div'], 'the queue is scrolled into view');
  scrolledTo = [];
  await ask({ state: 'needs-person', match: 'mate' });
  assert.deepEqual(rows(), ['mate'], 'only that role');
  assert.equal(root.querySelector('input[type=search]').value, 'Company mate', 'and the search box says why');
  assert.ok(row('mate').classList.contains('is-focus'));
  assert.deepEqual(scrolledTo, ['div', 'mate'], 'and then the role');
  await ask({ state: 'needs-person' });
  assert.deepEqual(rows(), ['code', 'captcha', 'free', 'mate'], 'a state alone shows all of it');
  await ask({ state: 'needs-person', match: 'answer' });
  assert.deepEqual(rows(), ['answer'], 'a role that moved on is shown in the state it is in now');
  await ask({ state: 'needs-person', match: 'nobody' });
  assert.equal(status(), 'This role is no longer in the Apply queue.');
  assert.equal(root.querySelector('input[type=search]').value, '');
  await ask({ state: 'no-such-state' });
  assert.equal(chipFor('needs-person').getAttribute('aria-pressed'), 'true', 'an unknown state changes nothing');
  await ask(null);
});

assert.deepEqual(failed, [], failed.join('\n'));
console.log('Apply queue page checks passed.');
