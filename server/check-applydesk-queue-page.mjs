import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The Apply queue page (dist/staff-apply-queue.js) run for real against a small stand-in for the browser and the server: no browser, no
// network. QA 23 Dec 2026: the log-in code, the apply pack, a state longer than the list, an Applied role, and the gh:apply-queue event;
// in the second round what is read before the tab opens, the way to the customer, the folded choices and what stays on screen. Part 6 (25 Dec
// 2026): the first rows of 2,000 roles, the filter, the order, one Decline for many, an opened role, and what somebody else changes meanwhile.
// Fictional people only.
registerHooks({ resolve: (name, context, next) => (/^\/[a-z0-9-]+\.js(\?\w+)?$/.test(name) ? { url: new URL('../dist' + name, import.meta.url).href, shortCircuit: true } : next(name, context)) });

// ---------- The stand-in page ----------
let scrolledTo = [];
class Node {
  constructor(tag) { Object.assign(this, { tag, attrs: new Map(), kids: [], parent: null, on: new Map(), hidden: false, disabled: false, checked: false, value: '' }); }
  get className() { return this.getAttribute('class') || ''; } set className(value) { this.setAttribute('class', value); }
  get classList() { const all = () => this.className.split(/\s+/).filter(Boolean); return { contains: (name) => all().includes(name), add: (name) => { if (!all().includes(name)) this.className = [...all(), name].join(' '); }, remove: (name) => { this.className = all().filter((one) => one !== name).join(' '); } }; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); if (name === 'open' || name === 'hidden') this[name] = true; }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); } removeAttribute(name) { this.attrs.delete(name); if (name === 'disabled') this.disabled = false; }
  toggleAttribute(name, on) { if (on) this.attrs.set(name, ''); else this.attrs.delete(name); }
  get textContent() { return this.kids.map((kid) => (typeof kid === 'string' ? kid : kid.textContent)).join(''); }
  set textContent(value) { this.kids = value === '' ? [] : [String(value)]; }
  append(...kids) { for (const kid of kids) { assert.ok(kid != null, 'nothing prints the word null'); if (typeof kid !== 'string') { kid.remove(); kid.parent = this; } this.kids.push(kid); } }
  replaceChildren(...kids) { for (const kid of this.kids) if (typeof kid !== 'string') kid.parent = null; this.kids = []; this.append(...kids); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((kid) => kid !== this); this.parent = null; }
  get children() { return this.kids.filter((kid) => typeof kid !== 'string'); } get parentElement() { return this.parent; } get tagName() { return this.tag.toUpperCase(); }
  insertBefore(node, before) { node.remove(); node.parent = this; this.kids.splice(before ? this.kids.indexOf(before) : this.kids.length, 0, node); }
  after(node) { const { kids } = this.parent, next = kids[kids.indexOf(this) + 1]; if (next) this.parent.insertBefore(node, next); else this.parent.append(node); }
  dispatchEvent(event) { this.fire(event.type); }
  get childElementCount() { return this.kids.filter((kid) => typeof kid !== 'string').length; }
  addEventListener(name, run) { this.on.set(name, [...(this.on.get(name) || []), run]); }
  async fire(name, extra = {}) { for (const run of this.on.get(name) || []) await run({ target: this, currentTarget: this, preventDefault() {}, ...extra }); }
  focus() { document.activeElement = this; } scrollIntoView() { scrolledTo.push(this.getAttribute('data-match') || this.tag); }
  contains(node) { return node === this || this.all.includes(node); }
  closest(selector) { for (let node = this; node; node = node.parent) if (selector.split(',').some((one) => node.fits(one.trim()))) return node; return null; }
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
page.dispatchEvent = (event) => { for (const run of page.on.get(event.type) || []) run({ target: page, currentTarget: page, preventDefault() {}, detail: event.detail }); }; // every listener at once, as a browser does
const place = { hash: '', origin: 'https://queue.invalid', href: 'https://queue.invalid/staff' };
let said = [];
let yes = true;
Object.assign(globalThis, { document: { createElement: (tag) => new Node(tag), getElementById: (id) => (id === 'aq-root' ? root : null), querySelector: (selector) => (selector.includes('#staff-tabs') ? menu : null), querySelectorAll: (selector) => root.querySelectorAll(selector), body: new Node('body'), addEventListener() {} },
  window: Object.assign(page, { confirm: () => yes, location: place }), location: place, addEventListener: page.addEventListener.bind(page) });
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
let answerWaits = null; // a promise: a saved choice is on its way back until it resolves
let listFails = false;
let listWaits = null; // a promise: the list was read on the server, and its answer is on its way until it resolves
const HANDS = ['ready-to-decide', 'ready-to-apply', 'needs-person'];
const hands = () => everything.filter((item) => HANDS.includes(item.state) && !item.takenBy && !item.blocked).length;
globalThis.fetch = async (path, { method = 'GET', body } = {}) => {
  const url = new URL(path, 'https://queue.invalid');
  sentToServer.push(method + ' ' + url.pathname + url.search + (body && body !== '{}' ? ' ' + body : ''));
  const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname.startsWith('/api/staff/apply-queue') && listFails && method === 'GET') throw new TypeError('Failed to fetch');
  if (url.pathname === '/api/staff/apply-queue/count') return answer({ hands: hands() });
  if (url.pathname === '/api/staff/apply-queue/decline') {
    const { roles, reason } = JSON.parse(body);
    const stay = roles.filter((one) => everything.find((item) => item.matchId === one).refuses);
    for (const one of roles) if (!stay.includes(one)) Object.assign(everything.find((item) => item.matchId === one), { state: 'closed', reason: null, note: reason });
    return answer({ declined: roles.filter((one) => !stay.includes(one)), refused: stay.map((matchId) => ({ matchId, why: 'mate@example.invalid is working on this role.' })) });
  }
  if (url.pathname === '/api/staff/apply-queue') { // as applydeskQueueList: the first rows of every state, or the next ones of one
    const asked = (name) => url.searchParams.get(name) || '';
    const found = everything.filter((item) => (!asked('customer') || item.candidateId === asked('customer'))
      && [item.customer, item.role, item.company, item.takenBy].join(' ').toLowerCase().includes(asked('search').toLowerCase()));
    if (asked('sort') === 'fit') found.sort((a, b) => (b.fitScore ?? -1) - (a.fitScore ?? -1));
    const counts = {}; for (const item of found) counts[item.state] = (counts[item.state] || 0) + 1;
    if (!asked('customer') && !asked('search') && counts.closed > 1000) counts.closed = 1001; // QUEUE_COUNTED on the server
    const [from, limit, states] = [Number(asked('from') || 0), Number(asked('limit') || 200), asked('state') ? [asked('state')] : [...new Set(found.map((item) => item.state))]];
    const names = new Map(everything.map((item) => [item.candidateId, item.customer]));
    const list = answer({ items: states.flatMap((state) => found.filter((item) => item.state === state).slice(from, from + limit)), counts, hands: hands(),
      ...(asked('state') ? {} : { customers: [...names].map(([id, name]) => ({ id, name, open: 1 })) }) });
    await listWaits;
    return list;
  }
  if (url.pathname === '/api/staff/engine/orders') {
    const { matchId } = JSON.parse(body), one = everything.find((item) => item.matchId === matchId);
    if (one.noOrder) return answer({ asked: [], refused: [{ customer: 'c-1', code: 'paused', why: 'The team paused this customer.' }] });
    one.left = { kind: 'asked', text: '' };
    return answer({ asked: [{ customer: 'c-1', id: 1 }], refused: [] }, 201);
  }
  if (method === 'PUT' && url.pathname.endsWith('/advert')) { Object.assign(everything.find((item) => item.matchId === url.pathname.split('/')[4]), { reason: null, left: undefined }); return answer({ advert: { readAt: '2026-12-31T00:00:00.000Z', size: 9 } }, 201); }
  if (url.pathname.startsWith('/api/staff/roles/')) return answer({ role: { id: 'code' }, why: { verdict: 'Good fit', sure: 'high', real: 'yes', missing: ['SAP'], first: ['Excel'], reasons: [{ need: 'Reports', fit: 'strong', proof: 'Three years' }] }, advert: null, links: [],
    entries: [{ at: '2026-12-22T10:00:00.000Z', day: '2026-12-22', timed: true, topic: 'Jobs', kind: '', title: 'Role found', text: '', who: '', ref: null }], before: null });
  const [, id, verb] = /^\/api\/staff\/apply-queue\/([^/]+)(?:\/([a-z]+))?/.exec(url.pathname) || [];
  const one = everything.find((item) => item.matchId === id);
  if (id && !verb) return one ? answer({ item: one }) : answer({ error: 'This role is not in the Apply queue.' }, 404);
  if (method === 'POST') await answerWaits;
  if (verb === 'decide' && JSON.parse(body).decision === 'approve') Object.assign(one, { state: 'ready-to-apply', ...(JSON.parse(body).take ? { takenBy: ME } : {}) });
  if (verb === 'take' && one.refuses) { one.takenBy = 'mate@example.invalid'; return answer({ error: 'mate@example.invalid is working on this role.' }, 409); }
  if (verb === 'pack') return id === 'code' || id === 'hand' ? answer({ pack: { ...pack, cv: { id: everything.find((item) => item.matchId === id).cvId } } }) : answer({ error: 'No pack.' }, 409);
  if (verb === 'cloud') return id === 'hand' ? answer({ session: { state: 'manual', route: 'job-board' }, liveUrl: 'https://live.example.invalid/1' }) : answer({ session: null, liveUrl: null });
  if (verb === 'code') return codeAnswer ? answer(codeAnswer) : answer({ error: 'No code found yet.' }, 404);
  return id ? answer({ item: one, match: { decision: 'approved' } }) : answer({ error: 'Not found.' }, 404);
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
const details = async (id) => { await button(row(id), 'Details').fire('click'); await settle(); };
const box = () => root.querySelector('input[type=search]');
// The page asks when nobody typed for a moment.
const type = async (value) => { box().value = value; await box().fire('input'); await new Promise((done) => realTimeout(done, 300)); await settle(); };
const refresh = async () => { await button(root, 'Refresh queue').fire('click'); await settle(); };

const failed = [];
const qa = async (name, test) => { try { await test(); } catch (error) { failed.push(name + ': ' + String(error.message || error).split('\n').slice(0, 7).join(' ')); } };

await import('/staff-apply-queue.js');
const kit = await import('/staff-crm-kit.js');
kit.staffReady({ role: 'admin', email: ME, can: ['ops', 'apply'] });
await settle();
await qa('before the tab opens nothing but the number is read, and the server counts it', async () => {
  // Until part 6 the whole list was read for it, up to 500 roles for everybody who opened Operations.
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue/count']);
  assert.equal(menu.querySelector('.s-count')?.textContent, '2', 'the free roles that wait for a person');
  assert.deepEqual(rows(), [], 'nothing is drawn yet');
  sentToServer = [];
  await page.fire('gh:changed', { detail: { all: false, changes: [{ area: 'queue', subject: 'free' }] } }); await settle();
  await page.fire('gh:changed', { detail: { all: false, changes: [{ area: 'messages', subject: 'x' }] } }); await settle();
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue/count'], 'a change in the queue asks for the number again, a message does not');
});
await qa('a state asked for while the tab was closed is the one it opens on', async () => {
  await page.fire('gh:apply-queue', { detail: { state: 'reply' } }); await settle();
  assert.deepEqual(rows(), []);
  openTab(); await settle();
  assert.deepEqual(rows(), ['answer']);
  assert.ok(sentToServer.includes('GET /api/staff/apply-queue?limit=11'), 'the first rows of every state: ' + sentToServer.join(' | '));
  // Until part 6 the pack of every role this person holds was read here; now a role is opened first.
  assert.ok(!sentToServer.some((one) => one.endsWith('/pack')), sentToServer.join(' | '));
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

await qa('the apply pack is read when the role is opened, for the person who holds it', async () => {
  await showState('needs-person');
  assert.ok(!root.querySelector('.aq-pack'), 'not on a closed row');
  assert.equal(button(row('code'), 'Details').getAttribute('aria-expanded'), 'false');
  await details('code');
  assert.equal(button(row('code'), 'Details').getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement, button(row('code'), 'Details'), 'the keyboard stays');
  assert.ok(row('code').querySelector('.cvp'), 'with its CV');
  // Why it was chosen and what happened with it, asked for once for the opened role and never for the list.
  const story = row('code').querySelector('.st-role');
  assert.match(story.textContent, /Reports \(yes\): Three years.*SAP.*Excel.*Sure: high.*Role found/s);
  assert.deepEqual(sentToServer.filter((line) => line.includes('/api/staff/roles/')), ['GET /api/staff/roles/code']);
  const panel = row('code').querySelector('details.aq-pack');
  assert.ok(panel, 'in the role this person holds');
  assert.ok(panel.hasAttribute('open'), 'the role was opened for it, so it is not folded any more (part 6)');
  assert.equal(panel.querySelector('summary').textContent, 'Apply pack');
  for (const text of ['City', 'Cork', 'Notice period', '1 month', 'Phone number', 'Kubernetes', 'A driving licence']) assert.ok(panel.textContent.includes(text), text);
  // The saved answers are ids and dates of the database; the person who fills in a form reads words (seen in the browser, QA 23 Dec 2026).
  for (const text of ['Stamp 1G', '12 May 2027', 'Does not need sponsorship']) assert.ok(panel.textContent.includes(text), text + ' in ' + panel.textContent);
  assert.doesNotMatch(panel.textContent, /stamp-1g|1-month|2027-05-12/);
  const letter = panel.querySelector('textarea');
  assert.equal(letter.value, pack.coverLetter);
  assert.ok(letter.hasAttribute('readonly'));
  // Folded, it stays folded when the list is drawn again.
  panel.open = false; await panel.fire('toggle');
  await showState('ready-to-apply'); await showState('needs-person'); await details('free');
  assert.ok(!row('code').querySelector('.aq-inside'), 'one role is open at a time');
  assert.ok(row('free').querySelector('.aq-inside') && !row('free').querySelector('.aq-pack'), 'no pack for a role nobody holds');
  await details('code');
  assert.ok(!row('code').querySelector('.aq-pack').hasAttribute('open'));
  await row('code').querySelector('.aq-inside').fire('keydown', { key: 'Escape' }); await settle();
  assert.ok(!row('code').querySelector('.aq-inside'), 'Escape closes the role');
  assert.equal(document.activeElement, button(row('code'), 'Details'));
  await details('code');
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
  await details('code');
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
await qa('a role stays busy until its answer is there, so a second press sends nothing', async () => {
  await showState('ready-to-apply');
  let come;
  answerWaits = new Promise((done) => { come = done; });
  sentToServer = [];
  button(row('hand'), 'Release').fire('click'); await settle();
  assert.equal(row('hand').getAttribute('aria-busy'), 'true', 'the choice is on its way');
  button(row('hand'), 'Release').fire('click'); await settle();
  assert.equal(sentToServer.filter((one) => one.startsWith('POST')).length, 1, sentToServer.join(' | '));
  come(); answerWaits = null; await settle();
  assert.ok(!row('hand').hasAttribute('aria-busy'));
  assert.equal(status(), 'Released.');
  assert.ok(!sentToServer.some((one) => one.startsWith('GET /api/staff/apply-queue?')), 'one row is replaced; until part 6 the whole list was read again: ' + sentToServer.join(' | '));
});
await qa('a choice that was saved is said, also when the role can not be read again', async () => {
  listFails = true;
  await button(row('hand').querySelector('.aq-cloud'), 'Close session').fire('click'); await settle(); // an error nobody catches makes this line fail
  assert.match(status(), /^Cloud session closed\. .*Refresh queue/);
  await refresh();
  assert.match(status(), /couldn.t load/, 'pressed again without a connection');
  listFails = false;
  await refresh();
  assert.equal(status(), '', 'an old error does not stay beside a fresh list');
});
await qa('the search looks in every state and says where the roles are', async () => {
  sentToServer = [];
  await type('company sent');
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue?search=company+sent&limit=11'], 'the server looks, in all roles');
  assert.deepEqual(rows(), []);
  assert.equal(chipFor('applied').textContent, 'Applied 2', 'the numbers count what matches');
  assert.equal(chipFor('needs-person').textContent, 'Needs a person 0');
  await button(root.querySelector('.empty'), 'Applied 2').fire('click'); await settle();
  assert.deepEqual(rows(), ['sent', 'sent-mine']);
  await type('');
  assert.equal(chipFor('needs-person').textContent, 'Needs a person 4');
  await refresh();
});
// With 604 roles in one state the button said "Show all 500", a search counted 3 of a customer's 4 roles, and a link to one of the 104 others
// said that it was no longer in the queue (seen with 150 customers, QA 23 Dec 2026). Now every role can be reached, a few rows at a time.
await qa('a state with many roles shows a few and then more, and each of them can be opened by its link', async () => {
  everything.push(...Array.from({ length: 503 }, (_, i) => make('many-' + i, 'waiting-customer')));
  await refresh(); await showState('waiting-customer');
  assert.equal(chipFor('waiting-customer').textContent, 'Waiting on customer 504');
  assert.equal(rows().length, 10);
  assert.match(root.querySelector('.aq-foot').textContent, /10 of 504 shown/);
  sentToServer = [];
  await button(root, 'Show 50 more').fire('click'); await settle();
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue?state=waiting-customer&from=8&limit=53']);
  assert.equal(rows().length, 60);
  assert.equal(new Set(rows()).size, 60, 'none twice');
  assert.equal(document.activeElement, row('many-9').querySelector('.aq-name'), 'the keyboard goes on at the first new row');
  await refresh();
  assert.equal(rows().length, 60, 'also after a refresh');
  await button(root, 'Show fewer').fire('click'); await settle();
  assert.equal(rows().length, 10);
  place.hash = '#apply-queue?match=many-502'; await page.fire('hashchange'); await settle();
  assert.equal(rows()[0], 'many-502', 'far down, so it stands on top');
  assert.ok(row('many-502').classList.contains('is-focus') && row('many-502').querySelector('.aq-inside'), 'marked and opened');
  assert.equal(status(), '');
  place.hash = '#apply-queue?match=gone'; await page.fire('hashchange'); await settle();
  assert.equal(status(), 'This role is no longer in the Apply queue.');
  await type('x');
  assert.equal(status(), '', 'the message goes with the next step');
  await type('');
  everything.splice(-503);
  await refresh();
  assert.ok(!button(root, 'Show 50 more'));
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

// ---------- Part 6: 200 customers in one queue ----------
await qa('both scores stand on the row, and nothing where nobody gave one', async () => {
  everything.push(make('scored', 'ready-to-decide', { cvId: 'cv-9', fitScore: 82, atsScore: 92, atsKind: 'ats-hound' }), make('bare', 'ready-to-decide', { cvId: 'cv-8', fitScore: null, atsScore: null, atsKind: null }));
  await refresh(); await showState('ready-to-decide');
  assert.equal(row('scored').querySelector('.aq-scores').textContent, 'Fit 82 of 100ATS Hound 92 · Good');
  assert.ok(!row('bare').querySelector('.aq-scores'));
  // The verdict of the customer's own goal and lowest score, as the ring of the panel under it says it.
  everything.push(make('high-goal', 'ready-to-decide', { cvId: 'cv-9', atsScore: 88, atsKind: 'ats-hound', atsLimits: { goal: 95, lowest: 90 } }));
  await refresh();
  assert.equal(row('high-goal').querySelector('.aq-scores').textContent, 'ATS Hound 88 · Not accepted');
  everything.splice(-3);
});
await qa('the queue of one customer, and another order', async () => {
  everything.push(make('hers', 'needs-person', { candidateId: 'c-2', customer: 'Second Tester', fitScore: 40 }), make('hers-too', 'needs-person', { candidateId: 'c-2', customer: 'Second Tester', fitScore: 90 }));
  await refresh(); await showState('needs-person');
  const field = root.querySelector('.pick-value');
  sentToServer = [];
  field.value = 'c-2'; await field.fire('change'); await settle();
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue?customer=c-2&limit=11']);
  assert.deepEqual([rows(), chipFor('needs-person').textContent], [['hers', 'hers-too'], 'Needs a person 2']);
  assert.equal(menu.querySelector('.s-count').textContent, '4', 'the number in the menu stays that of all customers');
  const order = root.querySelector('select[name="aq-sort"]');
  assert.deepEqual(order.querySelectorAll('option').map((one) => one.textContent), ['Longest waiting', 'Fit', 'CV score']);
  order.value = 'fit'; await order.fire('change'); await settle();
  assert.deepEqual(rows(), ['hers-too', 'hers']);
  order.value = 'wait'; await order.fire('change'); field.value = ''; await field.fire('change'); await settle();
  assert.equal(rows().length, 6);
  everything.splice(-2); await refresh();
});
await qa('an address opens the roles of one customer, where there is something to decide', async () => {
  everything.push(make('hers', 'needs-person', { candidateId: 'c-2', customer: 'Second Tester' }), make('hers-new', 'ready-to-decide', { candidateId: 'c-2', customer: 'Second Tester', cvId: 'cv-2' }));
  await type('nothing has this'); sentToServer = [];
  place.hash = '#apply-queue?customer=c-2'; await page.fire('hashchange'); await settle();
  assert.deepEqual([rows(), names('hers-new'), root.querySelector('.pick-value').value, box().value], [['hers-new'], ['Approve', 'Decline'], 'c-2', ''], sentToServer.join(' | '));
  everything.pop();
  place.hash = '#apply-queue?customer=c-1'; await page.fire('hashchange'); await settle();
  place.hash = '#apply-queue?customer=c-2'; await page.fire('hashchange'); await settle();
  assert.deepEqual(rows(), ['hers'], 'nothing to decide: where the work is');
  everything.pop();
  place.hash = ''; root.querySelector('.pick-value').value = ''; await root.querySelector('.pick-value').fire('change'); await refresh(); await showState('needs-person');
});
await qa('a role whose CV waits for the facts leads there', async () => {
  const opened = []; page.addEventListener('gh:open-customer', (event) => opened.push(event.detail));
  everything.push(make('no-facts', 'ready-to-decide', { factsWait: true, employerFull: '2 are open at this employer' }), make('no-cv', 'ready-to-decide'));
  await refresh(); await showState('ready-to-decide');
  assert.match(row('no-facts').textContent, /No tailored CV yet: the facts are not confirmed/);
  assert.deepEqual([names('no-facts')[0], names('no-cv')[0]], ['Confirm the facts', 'Add the CV']);
  assert.ok(!names('no-facts').includes('Add the CV') || row('no-facts').querySelectorAll('.primary').length === 1, 'one main button');
  await press('no-facts', 'Confirm the facts');
  assert.deepEqual(opened, [{ id: 'c-1', tab: 'details', part: 'Facts for the CV' }]);
  everything.splice(-2); await refresh(); await showState('needs-person');
});
await qa('a role without a CV says why, and its first button is the cure', async () => {
  const opened = []; page.addEventListener('gh:open-customer', (event) => opened.push(event.detail.part));
  const wall = 'unreadable: a program can\'t read the page of this advert', advert = 'You build reports for the finance team every week. '.repeat(8);
  everything.push(make('thin', 'ready-to-decide', { left: { kind: 'fact', text: 'The facts are too thin for this advert: it can reach 69 on ATS Hound, 85 is the lowest.' } }), make('poor', 'ready-to-decide', { left: { kind: 'cv', text: 'The CV failed our checks 5 times' } }), make('refused', 'ready-to-decide', { left: { kind: 'cv', text: 'GradHarbour did not take the finished CV: The CV is larger than 5 MB.' } }),
    make('wall', 'ready-to-decide', { reason: 'unreadable', left: { kind: 'form', text: wall } }), make('wall-old', 'ready-to-decide', { reason: 'unreadable', noOrder: true }), make('being-written', 'ready-to-decide', { left: { kind: 'asked', text: '' } }));
  await refresh(); await showState('ready-to-decide');
  assert.deepEqual(['thin', 'poor', 'refused', 'wall', 'wall-old', 'being-written'].map((id) => [names(id)[0], row(id).querySelector('.aq-side').querySelector('.cd-ws-sub').textContent]), [
    ['Add true skills', 'No tailored CV yet: the confirmed facts reach 69 of 85'], ['Write it again', 'No tailored CV yet: no version passed our checks'], ['Write it again', 'No tailored CV yet: it was written, and the website did not take it'], ['Paste the advert', 'No tailored CV yet: no program can read the advert'],
    ['Paste the advert', 'No tailored CV yet: no program can read the advert'], ['Add the CV', 'No tailored CV yet: a computer of the team writes it']]);
  assert.equal(row('being-written').querySelectorAll('.primary').length, 0, 'nothing to press while it is written');
  for (const id of ['thin', 'poor', 'wall']) assert.equal(row(id).querySelectorAll('.primary').length, 1, 'one main button: ' + id);
  await press('thin', 'Add true skills');
  assert.deepEqual(opened, ['Facts for the CV']);
  sentToServer = [];
  await press('poor', 'Write it again');
  assert.deepEqual([sentToServer[0], status()], ['POST /api/staff/engine/orders {"kind":"cv","customers":["c-1"],"matchId":"poor"}', 'Asked. The next computer of the team that is on writes the CV.']);
  assert.match(row('poor').textContent, /a computer of the team writes it/);
  // The advert is pasted: too little is said at once and not sent, and then the CV is asked for.
  await press('wall', 'Paste the advert');
  sentToServer = [];
  const paste = async (id, text) => { form(id).querySelector('textarea').value = text; await form(id).fire('submit'); await settle(); };
  await paste('wall', '');
  assert.match(status(), /Paste the text of the advert first/);
  await paste('wall', 'You build reports.');
  assert.deepEqual([sentToServer, status()], [[], 'This is not the whole advert: it has only 3 words. Copy all of it.']);
  await paste('wall', advert);
  assert.deepEqual([sentToServer.slice(0, 2).map((line) => line.slice(0, 60)), status()], [['PUT /api/staff/roles/wall/advert ' + JSON.stringify({ text: advert }).slice(0, 27), 'POST /api/staff/engine/orders {"kind":"cv","customers":["c-1"],"matchId":"wall"}'.slice(0, 60)], 'Saved. The next computer of the team that is on writes the CV.']);
  assert.ok(!form('wall') && !names('wall').includes('Paste the advert'), 'the box is gone');
  await press('wall-old', 'Paste the advert');
  await paste('wall-old', advert);
  assert.equal(status(), 'The advert is saved. The CV is not asked for yet: The team paused this customer.');
  everything.splice(-6); await refresh(); await showState('needs-person');
});
await qa('ticks and one Decline for many, with a reason; what stays says why', async () => {
  const ready = { cvId: 'cv-9' };
  everything.push(make('no-1', 'ready-to-decide', ready), make('no-2', 'ready-to-decide', ready), make('no-3', 'ready-to-decide', { ...ready, refuses: true }), make('no-4', 'ready-to-decide', { ...ready, takenBy: 'mate@example.invalid' }), make('no-5', 'ready-to-decide', { ...ready, blocked: 'The customer paused their applications.' }));
  await refresh(); await showState('ready-to-decide');
  const tick = (id) => row(id).querySelector('.aq-box');
  const bar = root.querySelector('.aq-bar');
  assert.deepEqual(['no-1', 'no-4', 'no-5'].map((id) => Boolean(tick(id))), [true, false, false], 'only what this person can decline');
  assert.equal(bar.hidden, true);
  tick('no-1').checked = true; await tick('no-1').fire('change');
  assert.deepEqual([bar.hidden, bar.querySelector('strong').textContent, button(bar, 'Decline 1 role') !== null], [false, '1 chosen', true]);
  await button(bar, 'Choose all').fire('click');
  assert.ok(button(bar, 'Decline 3 roles') && tick('no-3').checked);
  sentToServer = [];
  await bar.fire('submit'); await settle();
  assert.deepEqual([sentToServer, status()], [[], 'Say why you decline these roles.']);
  bar.querySelector('select').value = 'location';
  yes = false; await bar.fire('submit'); await settle(); yes = true;
  assert.deepEqual(sentToServer, [], 'asked first');
  button(bar, 'Decline 3 roles').focus();
  await bar.fire('submit'); await settle();
  assert.equal(sentToServer[0], 'POST /api/staff/apply-queue/decline {"roles":["no-1","no-2","no-3"],"reason":"location"}');
  assert.equal(document.activeElement, button(row('no-3'), 'Details'), 'the bar goes away, and the keyboard goes on in the list');
  assert.equal(status(), 'Declined 2 roles. 1 role stayed. mate@example.invalid is working on this role.');
  assert.deepEqual([rows(), bar.hidden], [['no-3', 'no-4', 'no-5'], true]);
  tick('no-3').checked = true; await tick('no-3').fire('change');
  await bar.fire('keydown', { key: 'Escape' });
  assert.deepEqual([bar.hidden, tick('no-3').checked], [true, false], 'Escape clears the choice');
  everything.splice(-5); await refresh();
});
await qa('Approve and take, when the posting was seen open today: the page goes on with the role', async () => {
  everything.push(make('today', 'ready-to-decide', { cvId: 'cv-9', postingOpen: true }), make('older', 'ready-to-decide', { cvId: 'cv-9' }));
  await refresh(); await showState('ready-to-decide');
  assert.deepEqual([names('today'), names('older')], [['Approve and take', 'Approve', 'Decline'], ['Approve', 'Decline']]);
  assert.equal(row('today').querySelectorAll('.primary').length, 1, 'one main button');
  sentToServer = [];
  await press('today', 'Approve and take');
  assert.equal(sentToServer[0], 'POST /api/staff/apply-queue/today/decide {"decision":"approve","take":true,"cv":"cv-9"}');
  assert.equal(chipFor('ready-to-apply').getAttribute('aria-pressed'), 'true');
  assert.ok(row('today').querySelector('.aq-inside'), 'opened, for the pack');
  assert.equal(status(), 'Approved. You took this role for 2 hours.');
  assert.equal(chipFor('ready-to-decide').textContent, 'Ready to decide 1');
  everything.splice(-2); await refresh(); await showState('needs-person');
});
await qa('under 85 the next step is a better CV, not Approve', async () => {
  everything.push(make('low', 'ready-to-decide', { cvId: 'cv-9', postingOpen: true, atsScore: 84, atsKind: 'ats-hound' }), make('low-old', 'ready-to-apply', { cvId: 'cv-9', postingOpen: true, atsScore: 66, atsKind: 'ats-hound' }));
  await refresh(); await showState('ready-to-decide');
  assert.deepEqual(names('low'), ['Improve the CV', 'Decline']);
  assert.match(row('low').textContent, /Nothing goes to an employer under 85/);
  await press('low', 'Improve the CV');
  assert.ok(row('low').querySelector('.aq-inside'), 'opened, with its CV');
  await showState('ready-to-apply');
  assert.deepEqual([names('low-old').slice(0, 2), row('low-old').querySelectorAll('.primary').length], [['Improve the CV', 'Take'], 1], 'also one that was approved before');
  everything.splice(-2); await refresh(); await showState('needs-person');
});
await qa('a form that begins by itself: Approve is enough, and the page says what happens', async () => {
  everything.push(make('itself', 'ready-to-decide', { cvId: 'cv-9', postingOpen: true, atsScore: 92, atsKind: 'ats-hound', fills: 'on' }), make('asleep', 'ready-to-decide', { cvId: 'cv-9', atsScore: 92, atsKind: 'ats-hound', fills: 'off' }));
  await refresh(); await showState('ready-to-decide');
  assert.deepEqual([names('itself'), names('asleep')], [['Approve', 'Decline'], ['Approve', 'Decline']], 'nobody takes it: the computer does');
  await press('itself', 'Approve');
  assert.equal(status(), 'Approved. A computer of the team fills in the form now. Then you read it and press Submit.');
  await press('asleep', 'Approve');
  assert.equal(status(), 'Approved. The form is filled in as soon as a computer of the team is on.');
  await showState('ready-to-apply');
  assert.match(row('itself').textContent, /A computer of the team fills in this form by itself\./);
  assert.match(row('asleep').textContent, /No computer of the team is on\. The form is filled in as soon as one is\./);
  everything.splice(-2); await refresh(); await showState('needs-person');
});
await qa('a role that somebody else took says so when Take is refused', async () => {
  everything.push(make('raced', 'ready-to-apply', { postingOpen: true, refuses: true }));
  await refresh(); await showState('ready-to-apply');
  await press('raced', 'Take');
  assert.equal(status(), 'mate@example.invalid is working on this role.');
  assert.match(row('raced').textContent, /Taken by mate@example\.invalid/);
  assert.deepEqual(names('raced'), [], 'and the row stops offering it');
  everything.pop(); await refresh(); await showState('needs-person');
});
await qa('up and down go from role to role, and the keyboard is on Details, which Enter opens', async () => {
  const list = root.querySelector('.aq-list-wrap');
  const key = async (name, from) => { let stopped = false; await list.fire('keydown', { key: name, target: from, preventDefault() { stopped = true; } }); return stopped; };
  assert.deepEqual(rows(), ['code', 'login', 'free', 'mate']);
  assert.equal(await key('ArrowDown', row('code').querySelector('.aq-name')), true);
  assert.equal(document.activeElement, button(row('login'), 'Details'));
  await key('ArrowDown', document.activeElement);
  assert.equal(document.activeElement, button(row('free'), 'Details'));
  await key('ArrowUp', document.activeElement);
  assert.equal(document.activeElement, button(row('login'), 'Details'));
  assert.equal(await key('ArrowUp', button(row('code'), 'Details')), false, 'the first role: the page scrolls as usual');
  if (!form('login')) await press('login', 'Ask the customer');
  assert.equal(await key('ArrowDown', form('login').querySelector('textarea')), false, 'in a box the arrows keep their own work');
  await press('login', 'Ask the customer');
});
// The list was just used, so what others change waits until nobody moved in it for a moment.
const rest = () => new Promise((done) => realTimeout(done, 1700));
const changed = async (changes) => { await page.fire('gh:changed', { detail: { all: false, changes } }); await settle(); };
await qa('what others change: only the row that changed is drawn again', async () => {
  await rest();
  const [code, free] = [row('code'), row('free')];
  Object.assign(everything.find((item) => item.matchId === 'free'), { takenBy: 'mate@example.invalid' });
  await changed([{ area: 'queue', customer: 'c-1', subject: 'free' }]);
  assert.match(row('free').textContent, /Taken by mate@example\.invalid/);
  assert.ok(row('free') !== free && row('code') === code, 'the other rows are the same ones');
  assert.equal(menu.querySelector('.s-count').textContent, '1');
  Object.assign(everything.find((item) => item.matchId === 'free'), { takenBy: null });
  await changed([{ area: 'queue', customer: 'c-1', subject: 'free' }]);
});
// dist/live.js leaves out what this page saved itself (gh:customer-changed without live), so the queue has to hear it here.
await qa('what this person saves in the customer window comes in, and their own step here is told to the other screens and not read again', async () => {
  await rest();
  const free = everything.find((item) => item.matchId === 'free');
  free.takenBy = 'mate@example.invalid';
  sentToServer = [];
  await page.fire('gh:customer-changed', { detail: { id: 'c-1', live: true } }); await settle();
  assert.deepEqual(sentToServer, [], 'with live it came with gh:changed, which is heard already');
  await page.fire('gh:customer-changed', { detail: { id: 'c-1' } }); await settle();
  assert.deepEqual(sentToServer, ['GET /api/staff/apply-queue?limit=11']);
  assert.match(row('free').textContent, /Taken by mate@example\.invalid/);
  Object.assign(free, { takenBy: null, postingOpen: true }); await refresh(); // seen open today, so Take asks nothing first
  const told = [];
  const hear = (event) => told.push(event.detail);
  page.addEventListener('gh:customer-changed', hear);
  sentToServer = [];
  await press('free', 'Take');
  assert.deepEqual(told, [{ id: 'c-1' }], 'the lists and the window of this customer ask again, and live.js knows that it is no news here');
  assert.ok(!sentToServer.includes('GET /api/staff/apply-queue?limit=11'), 'the row came with the answer: ' + sentToServer.join(' | '));
  free.postingOpen = false; await refresh();
});
await qa('a role that is in use stays as it is, and says that somebody else took it', async () => {
  const login = everything.find((item) => item.matchId === 'login');
  await press('login', 'Ask the customer');
  form('login').querySelector('textarea').value = 'Half a sentence';
  const before = row('login');
  login.takenBy = 'mate@example.invalid';
  await changed([{ area: 'queue', customer: 'c-1', subject: 'login' }]);
  assert.equal(row('login'), before, 'not drawn again');
  assert.equal(row('login').querySelector('.aq-news')?.textContent, 'mate@example.invalid took this role.');
  assert.equal(form('login').querySelector('textarea').value, 'Half a sentence');
  await press('login', 'Ask the customer'); // folded: now the row may change
  assert.ok(!row('login').querySelector('.aq-news'));
  assert.match(row('login').textContent, /Taken by mate@example\.invalid/);
  login.takenBy = ME; await refresh();
});
await qa('nothing moves under a finger: a row only says it, and the rest comes when nobody moved for a moment', async () => {
  await root.querySelector('.aq-list-wrap').fire('pointermove');
  const [mate, before] = [everything.find((item) => item.matchId === 'mate'), row('mate')];
  mate.state = 'closed';
  await changed([{ area: 'queue', customer: 'c-1', subject: 'mate' }]);
  assert.equal(row('mate'), before);
  assert.equal(row('mate').querySelector('.aq-news')?.textContent, 'This role is now in Closed. mate@example.invalid has it.');
  await rest(); await settle();
  assert.ok(!row('mate'), 'gone from this list');
  assert.equal(chipFor('needs-person').textContent, 'Needs a person 3');
  mate.state = 'needs-person'; await refresh();
});
await qa('an answer that was read before this person decided does not bring the role back', async () => {
  everything.push(make('mine-now', 'ready-to-decide', { cvId: 'cv-9' }));
  await refresh(); await showState('ready-to-decide'); await rest();
  let comes; listWaits = new Promise((done) => { comes = done; });
  await changed([{ area: 'queue', customer: 'c-1', subject: 'free' }]);
  Object.assign(everything.find((item) => item.matchId === 'mine-now'), { state: 'ready-to-apply' });
  await press('mine-now', 'Approve');
  assert.ok(!rows().includes('mine-now'), 'it left the list');
  listWaits = null; comes(); await settle();
  assert.ok(!rows().includes('mine-now'), 'and it stays away when the older answer comes in');
  everything.pop(); await refresh(); await showState('needs-person');
});
await qa('more than 100 chosen: the first 100 are declined and the others stay chosen', async () => {
  for (let i = 0; i < 120; i += 1) everything.push(make('lot-' + i, 'ready-to-decide', { cvId: 'cv-9' }));
  await refresh(); await showState('ready-to-decide');
  for (const text of ['Show 50 more', 'Show 50 more', 'Show all 120']) { await button(root, text).fire('click'); await settle(); }
  const bar = root.querySelector('.aq-bar');
  await button(bar, 'Choose all').fire('click');
  assert.deepEqual([bar.querySelector('strong').textContent, Boolean(button(bar, 'Decline 100 roles'))], ['120 chosen, 100 at a time', true], 'the button and the text say why they differ');
  bar.querySelector('select').value = 'location';
  await bar.fire('submit'); await settle();
  assert.equal(status(), 'Declined 100 roles.');
  assert.deepEqual([bar.hidden, bar.querySelector('strong').textContent, Boolean(button(bar, 'Decline 20 roles'))], [false, '20 chosen', true]);
  await button(bar, 'Clear').fire('click');
  everything.splice(-120); await refresh(); await showState('needs-person');
});
await qa('more than 1,000 finished roles: the number says so', async () => {
  for (let i = 0; i < 1100; i += 1) everything.push(make('past-' + i, 'closed'));
  await refresh(); await showState('closed');
  assert.equal(chipFor('closed').textContent, 'Closed 1,000+');
  assert.match(root.querySelector('.aq-foot').textContent, /^Show 50 more10 of 1,000\+ shown$/);
  everything.splice(-1100); await refresh(); await showState('needs-person');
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
kit.staffReady({ role: 'owner', email: 'boss@example.invalid', can: ['ops', 'apply', 'audit'] });
await import('/staff-apply-queue.js?owner'); await settle();
await qa('the dashboard link opens the read-only page in a new tab', async () => {
  const link = row('code').querySelector('.aq-dash');
  assert.equal(link?.getAttribute('href'), '/dashboard?customer=c-1#applications?job=code');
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
await qa('while More is open its choices stay under the finger, and the row says what a colleague did', async () => {
  const free = everything.find((item) => item.matchId === 'free'), before = row('free');
  await button(before, 'More').fire('click');
  await rest();
  free.takenBy = 'mate@example.invalid';
  await changed([{ area: 'queue', customer: 'c-1', subject: 'free' }]);
  assert.equal(row('free'), before, 'not drawn again');
  assert.equal(before.querySelector('.aq-news')?.textContent, 'mate@example.invalid took this role.');
  await button(before, 'More').fire('click'); await settle();
  assert.ok(row('free') !== before && !row('free').querySelector('.aq-news'), 'folded: now the row is drawn as it is');
  assert.match(row('free').textContent, /Taken by mate@example\.invalid/);
  free.takenBy = null; await refresh();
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
