import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The Apply queue page (dist/staff-apply-queue.js) run for real against a small stand-in for the browser and the server: no browser, no
// network. QA 23 Dec 2026: the log-in code, the apply pack, a state longer than the list, an Applied role, and the gh:apply-queue event;
// in the second round what is read before the tab opens, the way to the customer, the folded choices and what stays on screen.
// Fictional people only.
registerHooks({ resolve: (name, context, next) => (/^\/[a-z0-9-]+\.js(\?\w+)?$/.test(name) ? { url: new URL('../dist' + name, import.meta.url).href, shortCircuit: true } : next(name, context)) });

// ---------- The stand-in page ----------
let scrolledTo = [];
class Node {
  constructor(tag) { Object.assign(this, { tag, attrs: new Map(), kids: [], parent: null, on: new Map(), hidden: false, disabled: false, checked: false, value: '' }); }
  get className() { return this.getAttribute('class') || ''; } set className(value) { this.setAttribute('class', value); }
  get classList() { const all = () => this.className.split(/\s+/).filter(Boolean); return { contains: (name) => all().includes(name), add: (name) => { if (!all().includes(name)) this.className = [...all(), name].join(' '); } }; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); if (name === 'open' || name === 'hidden') this[name] = true; }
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
  focus() { document.activeElement = this; } scrollIntoView() { scrolledTo.push(this.getAttribute('data-match') || this.tag); }
  contains(node) { return node === this || this.all.includes(node); }
  closest(selector) { for (let node = this; node; node = node.parent) if (node.fits(selector)) return node; return null; }
  get all() { return this.kids.flatMap((kid) => (typeof kid === 'string' ? [] : [kid, ...kid.all])); }
  fits(selector) { const [, tag, rest] = /^([a-z0-9]*)(.*)$/.exec(selector);
    return (!tag || tag === this.tag) && [...rest.matchAll(/\.([\w-]+)|\[([\w-]+)(?:="?([^\]"]*)"?)?\]/g)].every(([, css, name, value]) => (css ? this.classList.contains(css) : this.hasAttribute(name) && (value === undefined || this.getAttribute(name) === value))); }
  querySelectorAll(selector) { const any = selector.split(',').map((one) => one.trim()); return this.all.filter((node) => any.some((one) => node.fits(one))); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
// The tab this queue lives on. Closed at first, as on every other page of Operations.
const view = new Node('div'); view.className = 's-view';
const root = new Node('div'); view.append(root);
const watching = [];
globalThis.MutationObserver = class { constructor(run) { this.run = run; } observe() { watching.push(this); } disconnect() { watching.splice(watching.indexOf(this), 1); } };
const openTab = () => { view.classList.add('is-active'); for (const one of [...watching]) one.run(); };
const menu = new Node('a');
const page = new Node('window');
page.dispatchEvent = (event) => page.fire(event.type, { detail: event.detail });
const place = { hash: '', origin: 'https://queue.invalid', href: 'https://queue.invalid/staff' };
let said = [];
let yes = true;
Object.assign(globalThis, { document: { createElement: (tag) => new Node(tag), getElementById: (id) => (id === 'aq-root' ? root : null), querySelector: (selector) => (selector.includes('#staff-tabs') ? menu : null), body: new Node('body'), addEventListener() {} },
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
  make('login', 'needs-person', { reason: 'sign-in', takenBy: ME }), make('free', 'needs-person', { reason: 'code' }), make('mate', 'needs-person', { reason: 'code', takenBy: 'mate@example.invalid' }),
  make('ready', 'ready-to-apply'), make('sent', 'applied'), make('sent-mine', 'applied', { takenBy: ME }), make('answer', 'reply'),
  make('hand', 'ready-to-apply', { takenBy: ME }),
  ...['old-1', 'old-2', 'old-3'].map((id) => make(id, 'closed')),
];
const pack = { jobUrl: 'https://jobs.example.invalid/1', cv: { id: 'cv-1' }, coverLetter: 'Dear team,\nI would like to join you.', answers: [{ key: 'city', label: 'City', value: 'Cork' }, { key: 'notice-period', label: 'Notice period', value: '1-month' },
    { key: 'visa-type', label: 'Visa or residence status', value: 'stamp-1g' }, { key: 'visa-expiry', label: 'Permission valid until', value: '2027-05-12' }, { key: 'sponsorship', label: 'Sponsorship', value: 'no' }],
  answersMissing: ['Phone number'], claims: ['Kubernetes', 'A driving licence'], accounts: [] };
let codeAnswer = { code: '447755', from: 'no-reply@workday.example.invalid', receivedAt: '2026-12-23T10:00:00.000Z' };
let sentToServer = [];
let listed = (item) => !item.matchId.startsWith('old-') || item.matchId === 'old-1'; // the full list leaves two closed roles out
let listWaits = null; // a promise: the list is on its way until it resolves
let listFails = false;
globalThis.fetch = async (path, { method = 'GET', body } = {}) => {
  const url = new URL(path, 'https://queue.invalid');
  sentToServer.push(method + ' ' + url.pathname + url.search + (body && body !== '{}' ? ' ' + body : ''));
  const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/api/staff/apply-queue') {
    if (listFails) throw new TypeError('Failed to fetch');
    await listWaits;
    const state = url.searchParams.get('state');
    const counts = {}; for (const item of everything) counts[item.state] = (counts[item.state] || 0) + 1;
    return answer({ items: everything.filter((item) => (state ? item.state === state : listed(item))).slice(0, 500), counts }); // 500 at most, as the server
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
const form = (id) => row(id).querySelector('form');
const showState = async (state) => { await chipFor(state).fire('click'); await settle(); };
const refresh = async () => { await button(root, 'Refresh queue').fire('click'); await settle(); };

const failed = [];
const qa = async (name, test) => { try { await test(); } catch (error) { failed.push(name + ': ' + String(error.message || error).split('\n').slice(0, 7).join(' ')); } };

await import('/staff-apply-queue.js');
const kit = await import('/staff-crm-kit.js');
kit.staffReady({ role: 'admin', email: ME, can: ['ops'] });
await settle();
await qa('before the tab opens only the list is read, for the number in the menu', async () => {
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue']);
  assert.equal(menu.querySelector('.s-count')?.textContent, '2', 'the free roles that wait for a person');
  assert.deepEqual(rows(), [], 'nothing is drawn yet');
});
await qa('a state asked for while the tab was closed is the one it opens on', async () => {
  await page.fire('gh:apply-queue', { detail: { state: 'reply' } }); await settle();
  assert.deepEqual(rows(), []);
  openTab(); await settle();
  assert.deepEqual(rows(), ['answer']);
  assert.ok(sentToServer.includes('GET /api/staff/apply-queue/code/pack'), 'now the packs of the roles this person holds are read');
});
openTab(); await page.fire('gh:apply-queue', { detail: { state: 'needs-person' } }); await settle();
assert.deepEqual(rows(), ['code', 'login', 'free', 'mate'], 'Needs a person');

await qa('the name opens the customer on this job; no dashboard link without the right to it', async () => {
  const opened = []; page.addEventListener('gh:open-customer', (event) => opened.push(event.detail));
  const name = row('login').querySelector('.aq-name');
  assert.equal(name?.textContent, 'Fictional Tester');
  await name.fire('click');
  assert.deepEqual(opened, [{ id: 'c-1', tab: 'jobs', job: 'login' }]);
  assert.ok(!root.querySelector('.aq-dash'));
});

await qa('D3 the code button is there for the person holding the role', async () => {
  assert.ok(names('code').includes('Get log-in code'));
  for (const id of ['login', 'free', 'mate']) assert.ok(!names(id).includes('Get log-in code'), id);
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
// Deepak, 23 Dec 2026: a customer is never asked for a log-in code, so a role that waits for one has no such button. Nor can a customer
// solve a CAPTCHA for us.
await qa('D4 a code or a CAPTCHA is never asked from the customer', async () => {
  await showState('needs-person');
  assert.ok(!names('code').includes('Ask the customer'), names('code').join(', '));
  const role = everything.find((item) => item.matchId === 'login');
  role.reason = 'captcha'; await refresh();
  assert.ok(!names('login').includes('Ask the customer'), names('login').join(', '));
  role.reason = 'sign-in'; await refresh();
  await press('login', 'Ask the customer');
  await row('login').querySelector('form').fire('submit'); await settle();
  assert.match(status(), /The customer has been asked/);
});

await qa('the apply pack is a folded panel on a taken row', async () => {
  await showState('needs-person');
  const panel = row('code').querySelector('details.aq-pack');
  assert.ok(panel, 'on the row this person holds');
  assert.ok(!panel.hasAttribute('open'), 'folded');
  assert.equal(panel.querySelector('summary').textContent, 'Apply pack');
  for (const text of ['City', 'Cork', 'Notice period', '1 month', 'Phone number', 'Kubernetes', 'A driving licence']) assert.ok(panel.textContent.includes(text), text);
  // The saved answers are ids and dates of the database; the person who fills in a form reads words (seen in the browser, QA 23 Dec 2026).
  for (const text of ['Stamp 1G', '12 May 2027', 'Does not need sponsorship']) assert.ok(panel.textContent.includes(text), text + ' in ' + panel.textContent);
  assert.doesNotMatch(panel.textContent, /stamp-1g|1-month|2027-05-12/);
  const letter = panel.querySelector('textarea');
  assert.equal(letter.value, pack.coverLetter);
  assert.ok(letter.hasAttribute('readonly'));
  for (const id of ['login', 'free', 'mate']) assert.ok(!row(id).querySelector('.aq-pack'), id);
  // Left open, it stays open when the list is drawn again.
  panel.open = true; await panel.fire('toggle');
  await showState('ready-to-apply'); await showState('needs-person');
  assert.ok(row('code').querySelector('.aq-pack').hasAttribute('open'));
});
await qa('the pack is read again for a new CV and dropped with the role', async () => {
  const reads = () => sentToServer.filter((one) => one === 'GET /api/staff/apply-queue/code/pack').length;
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

// The question used to stand on every row as a tick box; now Take asks it (QA 23 Dec 2026, second round).
await qa('Take asks whether the posting is open, but not once it was applied to', async () => {
  sentToServer = [];
  await press('ready', 'Take');
  assert.match(form('ready')?.textContent || '', /posting/, 'asked before applying');
  assert.deepEqual(sentToServer, [], 'nothing is taken yet');
  await form('ready').fire('submit'); await settle();
  assert.deepEqual(sentToServer.slice(0, 2), ['POST /api/staff/apply-queue/ready/open', 'POST /api/staff/apply-queue/ready/take']);
  await showState('applied');
  sentToServer = [];
  await press('sent', 'Take');
  assert.ok(!form('sent'));
  assert.equal(sentToServer[0], 'POST /api/staff/apply-queue/sent/take');
  assert.deepEqual(names('sent-mine'), ['Release', 'Mark reply', 'Close']);
  await press('sent-mine', 'Mark reply');
  assert.ok(sentToServer.includes('POST /api/staff/apply-queue/sent-mine/move {"to":"reply"}'));
  await showState('reply');
  await press('answer', 'Take');
  assert.ok(!form('answer'));
});

// Until 24 Dec 2026 the only answer to "Is it still open?" was yes, so a job that was gone stayed, or was declined as the team's choice.
await qa('a job that is gone is closed as that: from Take, from Decline and from a role in hand', async () => {
  const goneTo = (id) => sentToServer.filter((one) => one.startsWith('POST')).join(' | ') === 'POST /api/staff/apply-queue/' + id + '/gone';
  everything.push(make('unseen', 'ready-to-apply', { jobUrl: 'https://jobs.example.invalid/unseen' }), make('undecided', 'ready-to-decide', { cvId: 'cv-9' }));
  await refresh(); await showState('ready-to-apply');
  await press('unseen', 'Take');
  assert.equal(form('unseen').querySelector('a')?.getAttribute('href'), 'https://jobs.example.invalid/unseen', 'the posting is one press away');
  yes = false; sentToServer = [];
  await button(form('unseen'), 'No, the job is closed').fire('click'); await settle();
  assert.deepEqual(sentToServer, [], 'asked first: a closed role does not come back');
  yes = true;
  await button(form('unseen'), 'No, the job is closed').fire('click'); await settle();
  assert.ok(goneTo('unseen'), sentToServer.join(' | '));
  assert.equal(status(), 'Closed. The employer closed this job.');
  await showState('ready-to-decide');
  await press('undecided', 'Decline');
  const why = form('undecided').querySelector('select');
  assert.equal(why.querySelectorAll('option').at(-1).textContent, 'The job is closed');
  why.value = why.querySelectorAll('option').at(-1).value; sentToServer = [];
  await form('undecided').fire('submit'); await settle();
  assert.ok(goneTo('undecided'), 'not declined, so no similar role is ranked lower for it: ' + sentToServer.join(' | '));
  await showState('needs-person'); sentToServer = [];
  const more = row('login').querySelector('.aq-more');
  await button(more, 'Mark job closed').fire('click'); await settle();
  assert.ok(goneTo('login'), sentToServer.join(' | '));
  everything.splice(-2);
  await refresh();
});
await qa('a role whose advert was seen closed says so and offers that step first', async () => {
  const shut = { advertClosedAt: '2026-12-22T09:30:00.000Z', jobUrl: 'https://jobs.example.invalid/shut' };
  everything.push(make('shut', 'ready-to-apply', { ...shut, postingOpen: true }), make('shut-new', 'ready-to-decide', { ...shut, cvId: 'cv-9' }), make('shut-mate', 'ready-to-apply', { ...shut, takenBy: 'mate@example.invalid' }));
  await refresh(); await showState('ready-to-apply');
  assert.match(row('shut').textContent, /Advert closed/);
  assert.match(row('shut').querySelector('.aq-note').textContent, /22 Dec 2026/);
  assert.doesNotMatch(row('ready').textContent, /Advert closed/);
  assert.equal(row('shut').querySelector('.aq-post')?.getAttribute('href'), 'https://jobs.example.invalid/shut', 'the role opens its posting');
  assert.deepEqual(names('shut'), ['Mark job closed', 'Take']);
  assert.ok(button(row('shut'), 'Mark job closed').classList.contains('primary') && !button(row('shut'), 'Take').classList.contains('primary'));
  assert.deepEqual(names('shut-mate'), [], 'left to the person who works on it');
  await press('shut', 'Take');
  assert.match(form('shut')?.textContent || '', /still open/, 'seen open before it closed: asked again');
  await showState('ready-to-decide');
  assert.deepEqual(names('shut-new'), ['Mark job closed', 'Approve', 'Decline']);
  sentToServer = [];
  await press('shut-new', 'Mark job closed');
  assert.ok(sentToServer.includes('POST /api/staff/apply-queue/shut-new/gone'), sentToServer.join(' | '));
  everything.splice(-3);
  await showState('needs-person'); await refresh();
});

await qa('a message that is being typed survives a refresh, and a double click sends once', async () => {
  await showState('needs-person');
  if (!form('login')) await press('login', 'Ask the customer'); // this test server moves no role, so the form of D4 can still be open
  form('login').querySelector('textarea').value = 'Which phone number may we use?';
  await button(root, 'Refresh queue').fire('click'); await settle();
  assert.equal(form('login')?.querySelector('textarea').value, 'Which phone number may we use?');
  sentToServer = [];
  form('login').fire('submit'); form('login').fire('submit'); await settle();
  assert.equal(sentToServer.filter((one) => one.startsWith('POST')).length, 1, sentToServer.join(' | '));
});
// Seen in the browser with a list that takes a second to load (QA 23 Dec 2026): the second press was sent as well, and "This role cannot move
// from Applied to Applied." stood where "Application recorded." had been.
await qa('a role stays busy until the queue is read again, so a second press sends nothing', async () => {
  await showState('ready-to-apply');
  let come;
  listWaits = new Promise((done) => { come = done; });
  sentToServer = [];
  button(row('hand'), 'Release').fire('click'); await settle();
  assert.equal(row('hand').getAttribute('aria-busy'), 'true', 'the choice is saved and the list is on its way');
  button(row('hand'), 'Release').fire('click'); await settle();
  assert.equal(sentToServer.filter((one) => one.startsWith('POST')).length, 1, sentToServer.join(' | '));
  come(); listWaits = null; await settle();
  assert.ok(!row('hand').hasAttribute('aria-busy'));
  assert.equal(status(), 'Released.');
});
await qa('a choice that was saved is said, also when the queue can not be read again', async () => {
  listFails = true;
  await press('hand', 'Release'); // an error nobody catches makes this line fail
  assert.match(status(), /^Released\. .*Refresh queue/);
  await refresh();
  assert.match(status(), /couldn.t load/, 'pressed again without a connection');
  listFails = false;
  await refresh();
  assert.equal(status(), '', 'an old error does not stay beside a fresh list');
});
await qa('the search looks in every state and says where the roles are', async () => {
  const box = root.querySelector('input[type=search]');
  const type = async (value) => { box.value = value; await box.fire('input'); await settle(); };
  sentToServer = [];
  await type('company sent');
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue?state=closed'], 'a state the list holds only a part of is read first');
  assert.deepEqual(rows(), []);
  assert.equal(chipFor('applied').textContent, 'Applied 2', 'the numbers count what matches');
  assert.equal(chipFor('needs-person').textContent, 'Needs a person 0');
  await button(root.querySelector('.empty'), 'Applied 2').fire('click'); await settle();
  assert.deepEqual(rows(), ['sent', 'sent-mine']);
  await type('');
  assert.equal(chipFor('needs-person').textContent, 'Needs a person 4');
  await button(root, 'Refresh queue').fire('click'); await settle();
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
// With 604 roles in one state the button said "Show all 500", a search counted 3 of a customer's 4 roles, and a link to one of the 104 others
// said that it was no longer in the queue (seen with 150 customers, QA 23 Dec 2026).
await qa('a state with more roles than the server lists says so, and a link past them claims nothing false', async () => {
  everything.push(...Array.from({ length: 503 }, (_, i) => make('many-' + i, 'waiting-customer')));
  await refresh(); await showState('waiting-customer');
  assert.equal(chipFor('waiting-customer').textContent, 'Waiting on customer 504');
  assert.match(root.textContent, /Only the first 500 of the 504 roles in Waiting on customer are listed here\./);
  place.hash = '#apply-queue?match=many-502'; await page.fire('hashchange'); await settle();
  assert.match(status(), /^This role is not in the list\. It left the queue, or it stands behind the first 500/);
  const box = root.querySelector('input[type=search]');
  box.value = 'x'; await box.fire('input'); await settle();
  assert.equal(status(), '', 'the message goes with the next step');
  box.value = ''; await box.fire('input'); await settle();
  everything.splice(-503);
  await refresh();
  assert.doesNotMatch(root.textContent, /are listed here/);
  place.hash = ''; await showState('needs-person');
});
await qa('a role that came in after the queue was read is found', async () => {
  // Added by hand in Customers and opened from the link there: the page said it was no longer in the queue (seen in the browser, QA 23 Dec 2026).
  everything.push(make('by-hand', 'ready-to-decide'));
  place.hash = '#apply-queue?match=by-hand'; await page.fire('hashchange'); await settle();
  assert.deepEqual([rows(), status()], [['by-hand'], '']);
  assert.equal(chipFor('ready-to-decide').textContent, 'Ready to decide 1', 'the numbers are the new ones too');
  everything.pop();
  await showState('needs-person');
  await button(root, 'Refresh queue').fire('click'); await settle();
});

await qa('the note on a role is on its row, and a closed role says why it is closed', async () => {
  // "Looks like a duplicate" is written for the person who decides (applydeskLooksDuplicate on the server), and nobody saw it here.
  const looks = 'Looks like a duplicate: already applied to Openco on 2026-12-01.';
  everything.push(make('twin', 'ready-to-decide', { note: looks }));
  const old = everything.find((item) => item.matchId === 'old-1');
  Object.assign(old, { note: 'The customer stopped this application', blocked: 'Applications are paused.' });
  await refresh();
  await showState('ready-to-decide');
  assert.equal(row('twin').querySelector('.aq-note')?.textContent, 'Note: Looks like a duplicate: already applied to Openco on 1 Dec 2026.');
  await showState('closed');
  assert.equal(row('old-1').querySelector('.aq-note')?.textContent, 'Note: The customer stopped this application');
  assert.doesNotMatch(row('old-1').textContent, /paused/, 'nobody works on a closed role, so what stops the team is not on it');
  assert.ok(!row('old-2').querySelector('.aq-note'), 'no note, no line');
  Object.assign(old, { note: null, blocked: null });
  everything.pop();
  await refresh();
});
// Saying no harms nobody (mayClearBlocked on the server), and an application that was sent just before the block is still written down.
await qa('a role the team may not work on: the person who holds it can record what was sent, or close it', async () => {
  const blocked = 'The customer paused their applications.';
  everything.push(make('off-mine', 'needs-person', { reason: 'account', takenBy: ME, blocked }), make('off-free', 'needs-person', { blocked }), make('off-new', 'ready-to-decide', { takenBy: ME, blocked, cvId: 'cv-3' }),
    make('off-over', 'needs-person', { reason: 'account', takenBy: ME, blocked: 'The customer stopped this application.' }));
  await refresh();
  await showState('needs-person');
  assert.deepEqual(names('off-over'), ['Close'], 'a role that is over takes no application any more');
  assert.match(row('off-mine').textContent, /paused their applications/);
  assert.deepEqual(names('off-mine'), ['Mark applied', 'Close']);
  assert.deepEqual(names('off-free'), [], 'somebody who does not hold it reads why and gets no button');
  await press('off-mine', 'Mark applied');
  assert.match(form('off-mine').textContent, /already sent/);
  form('off-mine').querySelector('input').value = 'REF-1';
  sentToServer = [];
  await form('off-mine').fire('submit'); await settle();
  assert.ok(sentToServer.includes('POST /api/staff/apply-queue/off-mine/move {"to":"applied","confirmation":"REF-1"}'), sentToServer.join(' | '));
  await showState('ready-to-decide');
  assert.deepEqual(names('off-new'), ['Close'], 'nobody can approve it, so it is cleared away');
  sentToServer = [];
  await press('off-new', 'Close');
  assert.ok(sentToServer.includes('POST /api/staff/apply-queue/off-new/move {"to":"closed"}'), sentToServer.join(' | '));
  everything.splice(-4);
  await showState('needs-person');
  await refresh();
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
  assert.deepEqual(rows(), ['code', 'login', 'free', 'mate'], 'a state alone shows all of it');
  await ask({ state: 'needs-person', match: 'answer' });
  assert.deepEqual(rows(), ['answer'], 'a role that moved on is shown in the state it is in now');
  await ask({ state: 'needs-person', match: 'nobody' });
  assert.equal(status(), 'This role is no longer in the Apply queue.');
  assert.equal(root.querySelector('input[type=search]').value, '');
  await ask({ state: 'no-such-state' });
  assert.equal(chipFor('needs-person').getAttribute('aria-pressed'), 'true', 'an unknown state changes nothing');
  await ask(null);
});

// ---------- An owner, who may also look at a customer's own dashboard ----------
for (let i = 1; i <= 14; i += 1) everything.push(make('new-' + i, 'ready-to-decide'));
place.hash = '';
sentToServer = [];
kit.staffReady({ role: 'owner', email: 'boss@example.invalid', can: ['ops', 'audit'] });
await import('/staff-apply-queue.js?owner'); await settle();
await qa('the dashboard link opens the read-only page in a new tab', async () => {
  const link = row('code').querySelector('.aq-dash');
  assert.equal(link?.getAttribute('href'), '/dashboard?customer=c-1#applications');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.match(link.getAttribute('rel'), /noopener/);
  assert.match(link.getAttribute('aria-label'), /Dashboard/);
});
await qa('what an owner may do beside Take waits under More', async () => {
  assert.deepEqual(names('free'), ['Take', 'More']);
  const more = button(row('free'), 'More');
  const rest = row('free').querySelector('.aq-more');
  assert.equal(rest.hidden, true);
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  await more.fire('click');
  assert.equal(rest.hidden, false);
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  // This role waits for a log-in code, so there is no question for the customer (Deepak, 23 Dec 2026).
  assert.deepEqual(rest.querySelectorAll('button').map((one) => one.textContent), ['Get log-in code', 'Mark applied', 'Mark job closed', 'Close']);
  await rest.fire('keydown', { key: 'Escape' });
  assert.equal(rest.hidden, true, 'Escape folds it');
  assert.equal(document.activeElement, more, 'and the keyboard is back on More');
});
await qa('an owner may close a role the team may not work on, also in Ready to decide', async () => {
  everything.push(make('off-owner', 'ready-to-decide', { blocked: 'This job was closed.' }));
  await refresh();
  await showState('ready-to-decide');
  await button(root, 'Show all 15').fire('click'); await settle();
  assert.deepEqual(names('off-owner'), ['Close']);
  await button(root, 'Show fewer').fire('click'); await settle();
  everything.pop();
  await refresh();
});
await qa('a role without a tailored CV cannot be approved, so the page does not offer it', async () => {
  // The server answers 409 "This role has no tailored CV to review yet." (applydeskTeamDecide). Seen in the browser, QA 23 Dec 2026.
  everything.find((item) => item.matchId === 'new-1').cvId = 'cv-new';
  await button(root, 'Refresh queue').fire('click'); await settle();
  await showState('ready-to-decide');
  assert.deepEqual(names('new-1').filter((name) => ['Approve', 'Add the CV', 'Decline'].includes(name)), ['Approve', 'Decline']);
  assert.deepEqual(names('new-2'), ['Add the CV', 'Decline']);
  assert.match(row('new-2').textContent, /No tailored CV yet/);
  const opened = []; page.addEventListener('gh:open-customer', (event) => opened.push(event.detail));
  await button(row('new-2'), 'Add the CV').fire('click');
  assert.deepEqual(opened, [{ id: 'c-1', tab: 'jobs', job: 'new-2' }], 'it opens the job in the customer window');
});
await qa('a long state shows ten roles and then all', async () => {
  await button(root, 'Refresh queue').fire('click'); await settle();
  await showState('ready-to-decide');
  assert.equal(rows().length, 10);
  await button(root, 'Show all 14').fire('click'); await settle();
  assert.equal(rows().length, 14);
  await button(root, 'Show fewer').fire('click'); await settle();
  assert.equal(rows().length, 10);
  place.hash = '#apply-queue?match=new-13'; await page.fire('hashchange'); await settle();
  assert.ok(rows().includes('new-13'), 'a linked role is always on the list');
});

assert.deepEqual(failed, [], failed.join('\n'));
console.log('Apply queue page checks passed.');
