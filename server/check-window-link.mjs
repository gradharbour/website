import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { durable } from '../scripts/socket-stand-in.mjs';
import worker, { LiveLine } from '../dist/server/index.js';

// The link between the ApplyJet window on a computer and Operations (server/window-link.mjs), and the alerts on a phone (server/push.mjs): who may read and
// say what, that a real role goes nowhere unless an owner switched this very customer on, how questions and answers travel, one look at a form, and which phones hear of it.
// The computer, the makers of the phones and the emails are stand-ins. Fictional example.com people only. The window itself: check-window-live.mjs.
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() { const prepared = sql.prepare(this.query); return prepared.columns().length ? { success: true, results: prepared.all(...this.args) } : { success: true, results: [], meta: prepared.run(...this.args) }; }
  first() { calls++; return this.read().results[0] || null; } all() { calls++; return this.read(); } run() { calls++; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls++;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };

const mails = [], pushes = [], gone = new Set(), relays = [], telegram = [], TOKEN = '123456789:' + 'Ab_-'.repeat(9), blocked = new Set();
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith('https://api.telegram.org/bot')) {
    const [token, method] = String(url).slice(28).split('/'), data = JSON.parse(options.body);
    telegram.push({ token, method, data });
    if (token !== TOKEN && method === 'getMe') return Response.json({ ok: false, error_code: 401 }, { status: 401 });
    if (blocked.has(data.chat_id)) return Response.json({ ok: false, error_code: 403 }, { status: 403 });
    return Response.json({ ok: true, result: method === 'getMe' ? { username: 'made_up_bot' } : true });
  }
  if (String(url).startsWith('https://api.resend.com')) { mails.push(JSON.parse(options.body)); return Response.json({ id: 'e' }); }
  if (String(url).includes('/v1/turn/keys/')) { relays.push([String(url).split('/')[6], options.headers.Authorization]); return options.headers.Authorization.includes('wrong') ? Response.json({}, { status: 403 }) : Response.json({ iceServers: [{ urls: ['turn:turn.example:443'], username: 'u', credential: 'c' }] }, { status: 201 }); }
  pushes.push({ url: String(url), headers: options.headers, body: options.body });
  return new Response(null, { status: gone.has(String(url)) ? 410 : 201 });
};
const files = new Map();
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_RESEND_KEY: 're_test_' + 'x'.repeat(24), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com',
  BUCKET: { put() {}, delete() {}, async get(key) { return files.has(key) ? { arrayBuffer: async () => files.get(key).buffer } : { arrayBuffer: async () => new TextEncoder().encode('%PDF-made-up').buffer }; } } };

env.LINE = durable(LiveLine);
const origin = 'https://gradharbour.example', person = (id) => ({ origin, 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
let ip = 0;
async function ask(path, { method = 'GET', data, headers = person('olga') } = {}) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  assert.ok(calls <= 50, method + ' ' + path + ' took ' + calls + ' database calls');
  return response;
}
async function call(path, more = {}, status = 200) {
  const response = await ask(path, more), text = await response.text();
  assert.equal(response.status, status, (more.method || 'GET') + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const one = (query, ...args) => { const row = sql.prepare(query).get(...args); return row && { ...row }; }, run = (query, ...args) => sql.prepare(query).run(...args);
const minutes = (count) => new Date(Date.now() + count * 60000).toISOString(), at = minutes(-60);
const post = (data, who = 'olga') => ({ method: 'POST', data, headers: person(who) });

// ---------- The team, two customers, five roles, three computers ----------
for (const [who, role, access] of [['anna', 'admin', ''], ['alf', 'bookings', 'applications'], ['bea', 'bookings', '']]) put('booking_access', { email: who + '@example.com', enabled: 1, role, access, updated_at: at });
for (const [id, name] of [['ada', 'Ada Demo'], ['ben', 'Ben Demo']]) {
  put('candidates', { id, email: id + '@example.com', created_at: at });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: at });
  put('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'cv.pdf', bytes: 10, created_at: at });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaType":"eu-eea-uk"}', updated_at: at });
  put('customer_services', { id: 'svc-' + id, candidate_id: id, service: 'application-support', purchased_on: '2025-01-01', expires_on: '2099-12-31', granted_by: 'olga@example.com', granted_at: at, updated_by: 'olga@example.com', updated_at: at });
  put('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 4, started_at: at, updated_by: 'olga@example.com', updated_at: at });
}
put('customer_facts', { candidate_id: 'ada', confirmed_text: '# Ada Demo\n\n## Skills\n- Python, Excel\n', confirmed_cv_id: 'cv-ada', confirmed_by: 'olga@example.com', confirmed_at: at, updated_at: at });
for (const [id, taken, route] of [['a-1', null, 'company-portal'], ['a-2', null, 'company-portal'], ['a-3', 'anna@example.com', 'company-portal'], ['a-4', null, 'job-board'], ['b-1', null, 'company-portal']]) {
  const customer = id[0] === 'a' ? 'ada' : 'ben';
  put('matches', { id, candidate_id: customer, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: route === 'job-board' ? 'https://www.linkedin.com/jobs/view/1' : 'https://careers.' + id + '.example/' + id, notes: '', created_at: at });
  put('application_cv_versions', { id: 'v-' + id, candidate_id: customer, match_id: id, filename: 'Ada-Example-CV-Company-' + id + '.pdf', bytes: 10, created_at: at });
  run("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?", 'v-' + id, id);
  put('applydesk_queue', { match_id: id, candidate_id: customer, state: 'ready-to-apply', route, assignee_email: 'olga@example.com', taken_by: taken, taken_at: taken && minutes(-1), state_at: at, updated_at: at });
  put('automation_state', { key: 'applydesk-open:' + id, value: 'olga@example.com', updated_at: at });
}
async function computer(who, label) {
  const { line } = await call('/api/staff/computers/invites', post({ system: 'windows' }, who), 201);
  const key = 'gha_' + label.padStart(43, 'k');
  await call('/api/agent/join/' + line.match(/join\/([A-Za-z0-9_-]{43})\//)[1], { method: 'POST', headers: {}, data: { code: createHash('sha256').update(key).digest('hex'), label, app: 'v1' } }, 201);
  const waits = one("SELECT id FROM agent_invites WHERE holder = ? AND used_at IS NOT NULL AND allowed IS NULL", who + '@example.com');
  if (waits) await call('/api/staff/computers/requests/' + waits.id, post({ allow: true })); // the computer of an admin: an owner allows it
  return key;
}
const key = await computer('olga', 'One'), second = await computer('anna', 'Two');
const agent = (path, data, status, by = key) => call('/api/agent/window' + path, { ...(data ? { method: 'POST', data } : {}), headers: { authorization: 'Bearer ' + by } }, status);
const tell = (forms, looks = [], by = key) => agent('/forms', { forms: [forms].flat(), looks }, 200, by);
const form = (more) => ({ form: 'practice-eva:everleigh', practice: true, person: 'Eva Example', company: 'Everleigh Foods', role: 'Data analyst', state: 'work', reason: null, note: '', asks: [], ...more });
const YESNO = { kind: 'choice', options: ['Yes', 'No'] };
const ASKS = [{ key: 'w:car', question: 'Do you have your own car?', ...YESNO, keep: true }, { key: 'w:why', question: 'Why us?', kind: 'long', options: [], keep: false }];
const forms = (who = 'olga') => call('/api/staff/window', { headers: person(who) });
const queue = (id) => one('SELECT state, reason, note, taken_by AS by FROM applydesk_queue WHERE match_id = ?', id);

// ---------- Who may read it ----------
for (const who of ['alf', 'bea', 'ada']) for (const path of ['', '/next', '/line']) assert.ok([401, 403].includes((await ask('/api/staff/window' + path, { headers: person(who) })).status), who + ' may not read ' + path);
for (const who of ['alf', 'bea', 'ada']) assert.ok([401, 403].includes((await ask('/api/staff/push', { headers: person(who) })).status), who + ' has no alerts');
assert.equal((await ask('/api/agent/window', { headers: {} })).status, 401);
assert.equal((await ask('/api/staff/window', { headers: {} })).status, 401);

// ---------- Practice: a question goes to Operations and its answer comes back ----------
await tell([form({ state: 'ask', note: '2 questions for you', asks: ASKS }), form({ form: 'practice-liam:aldermoor', person: 'Liam Sample', company: 'Aldermoor' })]);
let { forms: list, live } = await forms();
assert.equal(live, false);
assert.deepEqual(list.map(({ id, since, ...row }) => row), [{ form: 'practice-eva:everleigh', practice: true, customerId: null, matchId: null, person: 'Eva Example', company: 'Everleigh Foods', role: 'Data analyst', state: 'ask', reason: null, note: '2 questions for you',
  cv: null, answered: false, computer: 'One', asks: ASKS, on: true, mine: true, holder: 'olga@example.com' }, { ...list[1], id: undefined, since: undefined, company: 'Aldermoor' }].map(({ id, since, ...row }) => row));
assert.deepEqual((await forms('anna')).forms.map((row) => row.mine), [false, false], 'an admin sees the forms of a colleague');
const eva = list[0].id, answer = (answers, status, id = eva, who) => call('/api/staff/window/forms/' + id + '/answers', post({ answers }, who), status);
await answer([{ key: 'w:car', answer: 'Yes' }], 422);
await answer([{ key: 'w:car', answer: 'Maybe' }, { key: 'w:why', answer: 'x' }], 422);
await answer([{ key: 'w:car', answer: 'Yes' }, { key: 'w:car', answer: 'No' }], 422);
assert.deepEqual((await tell([])).answers, []);
await answer([{ key: 'w:car', answer: 'Yes' }, { key: 'w:why', answer: 'It is near.', keep: true }], 200);
assert.equal((await forms()).forms[0].answered, true);
assert.deepEqual((await tell([], [], second)).answers, [], 'another computer hears nothing of it');
const given = [{ form: 'practice-eva:everleigh', answers: [{ key: 'w:car', answer: 'Yes', keep: true }, { key: 'w:why', answer: 'It is near.', keep: false }] }];
assert.deepEqual((await tell([])).answers, given);
assert.deepEqual((await tell(form({ state: 'ask', note: '2 questions for you', asks: ASKS }))).answers, given, 'until the computer has them, they come again');
assert.deepEqual((await tell(form({ state: 'queue' }))).answers, []);
await answer([{ key: 'w:car', answer: 'Yes' }, { key: 'w:why', answer: 'x' }], 409);
await tell(form({ state: 'ask', asks: [ASKS[0]] }));
assert.deepEqual((await tell([])).answers, [], 'old answers never go into a new question');
// Nonsense is refused, and says nothing to anybody.
for (const wrong of [{ state: 'submit' }, { form: '../x' }, { state: 'ask', asks: [{ key: 'k', question: 'q', kind: 'password', options: [] }] }, { state: 'ask', asks: 'x' }]) await agent('/forms', { forms: [form(wrong)] }, 422);

// ---------- A real role: only of a customer whom an owner switched on ----------
const OFF = 'Real forms are not switched on for this customer.';
// Nobody is switched on, and the window can say what comes first for each customer: numbers, never a role or a detail.
const next = async () => (await agent('')).next, step = { on: false, facts: 'confirmed', decide: 0, write: 0, cv: 0, ready: 0, low: 0, board: 0 };
assert.deepEqual(await agent(''), { live: false, people: [], next: [{ id: 'ada', ...step, ready: 4, board: 1 }, { id: 'ben', ...step, facts: 'none', ready: 1 }] });
put('customer_facts', { candidate_id: 'ben', draft_text: '# Ben Demo', draft_at: at, updated_at: at });
run("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = 'a-1'");
run("UPDATE matches SET review_cv_id = NULL WHERE id = 'a-2'");
assert.deepEqual(await next(), [{ id: 'ada', ...step, decide: 1, cv: 1, ready: 2, board: 1 }, { id: 'ben', ...step, facts: 'check', ready: 1 }]);
// The CV comes before Approve. A job site is known by the link, whatever the row says; an employer with its name in the link is none.
const links = sql.prepare("SELECT id, url FROM matches").all();
run("UPDATE matches SET review_cv_id = NULL, url = 'https://ie.linkedin.com/jobs/view/1' WHERE id = 'a-1'");
run("UPDATE matches SET url = 'https://jobs.example.com/linkedin.com/1' WHERE id = 'a-3'");
assert.deepEqual((await next())[0], { id: 'ada', ...step, decide: 1, write: 1, cv: 1, ready: 2, board: 2 });
for (const { id, url } of links) run('UPDATE matches SET url = ? WHERE id = ?', url, id);
run("UPDATE matches SET review_cv_id = 'v-a-1' WHERE id = 'a-1'");
run("UPDATE matches SET closed_at = ? WHERE id IN ('a-1', 'a-4')", at);
run("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'ben'");
assert.deepEqual(await next(), [{ id: 'ada', ...step, cv: 1, ready: 1 }], 'a job that is closed counts for nothing, and only the customers on the list of the computer');
run("UPDATE matches SET closed_at = NULL WHERE id IN ('a-1', 'a-4')");
run("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'ben'");
run("UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = 'a-1'");
run("UPDATE matches SET review_cv_id = 'v-a-2' WHERE id = 'a-2'");
run("DELETE FROM customer_facts WHERE candidate_id = 'ben'");
// The switch for everybody that there was before counts for nobody.
put('crm_settings', { key: 'applydesk', value: '{"parallel":4,"windowLive":true}', updated_by: 'olga@example.com', updated_at: at });
assert.deepEqual([(await agent('')).people, (await next()).map((row) => row.on), (await forms()).live], [[], [false, false], false]);
await agent('/roles/a-1/open', {}, 409);
await agent('/roles/a-1/cv', null, 409);
const real = (more) => ({ form: 'a-1', practice: false, person: 'x', company: 'x', role: 'x', state: 'work', note: '', asks: [], ...more });
assert.deepEqual((await tell(real())).refused, [{ form: 'a-1', why: OFF }]);
assert.equal(one("SELECT COUNT(*) AS n FROM window_forms WHERE practice = 0").n, 0);
const settings = (data, who, status) => call('/api/staff/applydesk/settings', { method: 'PUT', data: { owner: null, parallel: 4, ...data }, headers: person(who) }, status);
const switched = (customer, on, status, who = 'olga') => call('/api/staff/applydesk/window', { method: 'PUT', data: { customer, on }, headers: person(who) }, status);
await settings({ windowLive: true }, 'olga', 422); // nobody switches everybody on at once
for (const who of ['anna', 'alf', 'bea']) await switched('ada', true, 403, who);
await switched('ada', 'yes', 422); await switched(['ada'], true, 422); await switched('nobody', true, 404);
put('service_deletion_requests', { candidate_id: 'ben', requested_at: at });
await switched('ben', true, 409);
run("DELETE FROM service_deletion_requests WHERE candidate_id = 'ben'");
assert.equal((await forms()).live, false);
assert.deepEqual(await switched('ada', true, 200), { customer: 'ada', on: true });
await switched('ada', true, 200);
await settings({}, 'olga', 200);
assert.equal((await forms()).live, true, 'saving something else leaves the switch as it is');
assert.deepEqual(sql.prepare("SELECT action, actor_email AS by FROM staff_activity WHERE candidate_id = 'ada' AND action LIKE '%real forms%'").all().map((row) => ({ ...row })), [{ action: 'ApplyJet window: switched real forms on', by: 'olga@example.com' }], 'who switched it, once');

// ---------- Everybody else stays out, wherever a computer asks ----------
assert.deepEqual((await agent('')).people.map((row) => [row.id, row.roles.map((role) => role.id)]), [['ada', ['a-1', 'a-2']]], 'only the customer who is switched on');
assert.deepEqual((await next()).map((row) => row.on), [true, false]);
run("UPDATE applydesk_queue SET taken_by = 'olga@example.com', taken_at = ? WHERE match_id = 'b-1'", minutes(-1));
for (const [path, data] of [['open', {}], ['cv'], ['letter']]) assert.equal((await agent('/roles/b-1/' + path, data, 409)).error, OFF, path);
assert.deepEqual((await tell({ ...real(), form: 'b-1' })).refused, [{ form: 'b-1', why: OFF }]);
assert.equal(one("SELECT COUNT(*) AS n FROM window_forms WHERE practice = 0").n, 0);
run("UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = 'b-1'");
await switched('ben', true, 200);

// ---------- A real role: the way of every other form ----------
assert.deepEqual((await agent('')).people.map((row) => [row.id, row.roles.map((role) => role.id)]), [['ada', ['a-1', 'a-2']], ['ben', ['b-1']]], 'no job site, and nothing a colleague has in hand');
await agent('/roles/a-3/open', {}, 409);
await agent('/roles/a-4/open', {}, 404);
await agent('/roles/nothing/open', {}, 404);
// "Start all" puts every role of a customer in a row. The window tells of each at once and takes it only when its turn comes: until then nobody has it, and that is no reason to stop it.
for (const state of ['queue', 'work', 'paused', 'stop']) assert.deepEqual((await tell(real({ state, asks: [] }))).refused, [], state + ': nobody has the role yet, and nobody else either');
assert.deepEqual([queue('a-1').state, queue('a-1').by], ['ready-to-apply', null], 'and saying so takes nothing');
assert.deepEqual((await tell({ ...real({ state: 'queue', asks: [] }), form: 'a-3' })).refused, [{ form: 'a-3', why: 'Somebody else has this role now.' }], 'a colleague has this one in hand');
run("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = 'a-3'", minutes(-150));
assert.deepEqual((await tell({ ...real({ state: 'queue', asks: [] }), form: 'a-3' })).refused, [], 'a take that ran out is nobody’s');
run("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = 'a-3'", minutes(-1)); run("DELETE FROM window_forms WHERE form IN ('a-1', 'a-3')");
for (const state of ['ask', 'you', 'ready', 'sent']) assert.equal((await tell(real({ state }))).refused[0]?.why, 'Somebody else has this role now.', state + ': a role is opened before anything is said about its form');
const paper = await agent('/roles/a-1/open', {});
assert.equal(queue('a-1').by, 'olga@example.com');
assert.ok(paper.fields.some((field) => field.key === 'first-name' && field.value === 'Ada') && paper.fields.some((field) => field.key === 'email' && field.value === 'ada@example.com'));
assert.deepEqual([paper.files.cv.name, paper.facts.facts.includes('Python'), paper.given], ['Ada-Example-CA1.pdf', true, { own: [], kept: [] }], 'a long name of a file goes to the employer as the short one');
const cv = await ask('/api/agent/window/roles/a-1/cv', { headers: { authorization: 'Bearer ' + key } });
assert.deepEqual([cv.status, cv.headers.get('content-type'), await cv.text()], [200, 'application/pdf', '%PDF-made-up']);
assert.equal((await ask('/api/agent/window/roles/a-1/cv', { headers: { authorization: 'Bearer ' + second } })).status, 409, 'the file goes only to who has the role');
await agent('/roles/a-1/letter', null, 404);

await tell(real({ state: 'ask', asks: ASKS }));
assert.deepEqual([queue('a-1').state, queue('a-1').reason], ['needs-person', 'unreadable']);
const row = (await forms()).forms.find((item) => item.matchId === 'a-1');
assert.deepEqual([row.practice, row.person, row.company, row.role], [false, 'Ada Demo', 'Company a-1', 'Analyst'], 'the names come from our own records, never from the computer');
assert.equal(one("SELECT person FROM window_forms WHERE form = 'a-1'").person, null);
await answer([{ key: 'w:car', answer: 'No' }, { key: 'w:why', answer: 'x' }], 409, row.id);
const asked = (await call('/api/staff/apply-queue/questions')).customers[0].questions;
assert.deepEqual(asked.map(({ question }) => question).sort(), ['Do you have your own car?', 'Why us?']);
assert.deepEqual((await tell([])).answers, []);
await call('/api/staff/apply-queue/questions', post({ answers: asked.map(({ id, kind, keep }) => ({ id, answer: kind === 'choice' ? 'No' : 'I like it.', ...(keep ? { keep: true } : {}) })) }));
const back = (await tell([])).answers;
assert.deepEqual(back[0].answers.toSorted((a, b) => (a.key < b.key ? -1 : 1)), [{ key: 'w:car', answer: 'No', keep: true }, { key: 'w:why', answer: 'I like it.', keep: false }]);
assert.equal((await tell(real({ state: 'ask', asks: ASKS }))).answers.length, 1, 'told a second time after a lost answer: what somebody said stays');
// The list of the page does not show what was typed into it: the question says so wherever it is read, so nobody writes the same again.
const TOWN = { key: 'city', question: 'Location (City)', kind: 'text', options: [], keep: true }, asksFor = async () => (await call('/api/staff/apply-queue/questions')).customers[0].questions.map(({ key, missed }) => [key, missed]);
await tell(real({ state: 'ask', asks: [{ ...TOWN, missed: 'Pune' }] }));
assert.deepEqual(await asksFor(), [['city', 'Pune']]);
await tell(real({ state: 'ask', asks: [{ ...TOWN, missed: 'x'.repeat(90) }] }));
assert.equal((await asksFor())[0][1].length, 80, 'so much is typed to search for it, and no more');
await tell(real({ state: 'ask', asks: [TOWN] }));
assert.deepEqual(await asksFor(), [['city', undefined]], 'and it goes with the next time it is asked');
await tell([form({ state: 'ask', note: 'One question for you', asks: [{ ...TOWN, missed: 'Pune' }] })]);
assert.equal((await forms()).forms.find((item) => item.id === eva).asks[0].missed, 'Pune', 'for practice as well');
await tell(real({ state: 'ask', asks: ASKS }));
await call('/api/staff/apply-queue/questions', post({ answers: (await call('/api/staff/apply-queue/questions')).customers[0].questions.map(({ id, kind, keep }) => ({ id, answer: kind === 'choice' ? 'No' : 'I like it.', ...(keep ? { keep: true } : {}) })) }));
await agent('/roles/a-2/open', {});
assert.deepEqual((await agent('/roles/a-2/open', {})).given.kept, [['w:car', 'No']], 'the next form of this customer does not ask it again');
// It was on its way already when that was answered, and asks all the same: it gets the answer at once, and nobody is asked a second time.
const two = (more) => ({ ...real(more), form: 'a-2' }), back2 = async (more) => (await tell(two(more))).answers.filter((item) => item.form === 'a-2').map((item) => item.answers), openNow = async () => (await call('/api/staff/apply-queue/questions')).customers.flatMap((item) => item.questions.map(({ question }) => question));
const answered = (key, id = 'a-2') => one('SELECT answer, keep, answered_by AS by FROM form_questions WHERE match_id = ? AND ask_key = ?', id, key);
assert.deepEqual(await back2({ state: 'ask', asks: [ASKS[0]] }), [[{ key: 'w:car', answer: 'No', keep: true }]], 'the answer of the other form');
assert.deepEqual([queue('a-2').state, await openNow(), answered('w:car').by], ['ready-to-apply', [], 'olga@example.com']);
// It asks the same once more: the answer does not help here, so a person looks at it. Never a circle.
await tell(two({ state: 'work' }));
assert.deepEqual([await back2({ state: 'ask', asks: [ASKS[0]] }), queue('a-2').state, await openNow()], [[], 'needs-person', ['Do you have your own car?']]);
// Two questions, one of them known: only the other is asked, and both come back together. An answer that this form does not offer is no answer.
const SHIFTS = { key: 'w:shifts', question: 'Which shifts suit you?', kind: 'choice', options: ['Early', 'Late'], keep: true }, days = (options) => ({ key: 'w:days', question: 'Which days?', kind: 'choice', options, keep: true });
run("DELETE FROM form_questions WHERE match_id = 'a-2'");
await tell(two({ state: 'work' }));
assert.deepEqual([await back2({ state: 'ask', asks: [ASKS[0], SHIFTS] }), await openNow(), queue('a-2').note.includes('car')], [[], ['Which shifts suit you?'], false]);

// Somebody at the computer answers it in the window: Operations has the answer too, asks nobody any more and uses it on the next form.
const said = (more) => ({ ...SHIFTS, answer: 'Late', ...more });
await tell(two({ state: 'work', said: [said()] }));
assert.deepEqual([answered('w:shifts'), await openNow(), queue('a-2').state], [{ answer: 'Late', keep: 1, by: 'olga@example.com' }, [], 'ready-to-apply']);
assert.deepEqual((await agent('/roles/a-1/open', {})).given.kept.toSorted(), [['w:car', 'No'], ['w:shifts', 'Late']], 'also on another day, when the window has forgotten it');
// So quickly answered that Operations never heard the question. What is about one employer stays with this form.
await tell(two({ state: 'work', said: [days(['Weekdays', 'Weekends']), { ...ASKS[1], key: 'w:why us' }].map((item) => said({ ...item, answer: item.kind === 'long' ? 'I like it.' : 'Weekends' })) }));
assert.deepEqual([answered('w:days').answer, answered('w:why us')], ['Weekends', { answer: 'I like it.', keep: 0, by: 'olga@example.com' }]);
// Never a number of somebody's papers, nor an answer that the form does not offer. And neither stops the news of the form.
assert.deepEqual((await tell(two({ state: 'work', said: [said({ key: 'w:pps number', question: 'PPS number', kind: 'text', options: [], answer: '1234567T' }), said({ key: 'w:size', answer: 'Night' })] }))).refused, []);
assert.deepEqual([answered('w:pps number'), answered('w:size')], [undefined, undefined]);
for (const wrong of [{}, [1], [said({ answer: '' })], [said({ answer: 'x'.repeat(4001) })]]) await agent('/forms', { forms: [two({ state: 'work', said: wrong })], looks: [] }, 422);
assert.equal((await back2({ state: 'ask', asks: [days(['Mondays'])] })).length, 0, 'other choices: asked again');

// Only of a role that this computer has in hand.
run("UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = 'a-2'");
await tell(two({ state: 'work', said: [said({ key: 'w:not mine', question: 'Not mine?' })] }));
assert.equal(answered('w:not mine'), undefined);
run("UPDATE applydesk_queue SET taken_by = 'olga@example.com', taken_at = ? WHERE match_id = 'a-2'", minutes(0));

// Typed into the form itself, and Go on: nothing is open there any more, so nothing is asked in Operations either.
await tell(two({ state: 'ready', note: 'Filled in. Read it, then press Submit yourself' }));
assert.deepEqual([await openNow(), queue('a-2').state, queue('a-2').by, one("SELECT COUNT(*) AS n FROM staff_tasks t JOIN applydesk_queue q ON q.task_id = t.id WHERE q.match_id = 'a-2' AND t.status <> 'done'").n], [[], 'ready-to-apply', 'olga@example.com', 0]);
await tell(two({ state: 'you', reason: 'captcha', note: 'The page asks whether you are human' }));
assert.deepEqual([queue('a-2').state, queue('a-2').reason], ['needs-person', 'captcha']);
// The take of a form that stands open does not run out.
run("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = 'a-2'", minutes(-150));
await tell([]);
assert.ok(one("SELECT taken_at AS t FROM applydesk_queue WHERE match_id = 'a-2'").t > minutes(-1));

// ---------- Alerts ----------
const push = (method, path = '', data, who = 'olga', status = 200) => call('/api/staff/push' + path, { method, data, headers: person(who) }, status);
const open = (await push('GET')).key;
assert.equal((await push('GET', '', undefined, 'anna')).key, open, 'one key for everybody');
assert.match(open, /^B[A-Za-z0-9_-]{86}$/);
assert.doesNotMatch(one("SELECT value FROM automation_state WHERE key = 'push-key'").value, /"d"/, 'the private half is sealed');
for (const endpoint of ['https://evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://127.0.0.1/', 'x', undefined]) await push('POST', '', { endpoint, label: 'x' }, 'olga', 422);
const PHONE = 'https://fcm.googleapis.com/fcm/send/olga', PAD = 'https://web.push.apple.com/anna';
await push('POST', '', { endpoint: PHONE, label: 'iPhone' }, 'olga', 201);
await push('POST', '', { endpoint: PHONE, label: 'iPhone' }, 'olga', 201);
await push('POST', '', { endpoint: PAD, label: 'iPad' }, 'anna', 201);
assert.deepEqual((await push('GET')).devices.map((item) => [item.label, item.endpoint]), [['iPhone', PHONE]], 'everybody sees their own devices only');
assert.equal((await push('POST', '/test', {})).sent, 1);
assert.deepEqual([pushes.length, pushes[0].url, pushes[0].body, pushes[0].headers.TTL], [1, PHONE, undefined, '3600'], 'an alert carries no words');
const [, token, by] = pushes[0].headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/), [head, claims, signature] = token.split('.'), text = (part) => Buffer.from(part, 'base64url');
const verify = await webcrypto.subtle.importKey('raw', text(open), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
assert.ok(by === open && await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verify, text(signature), new TextEncoder().encode(head + '.' + claims)), 'Apple and Google can check that it is from us');
const { aud, exp, sub } = JSON.parse(text(claims));
assert.ok(aud === 'https://fcm.googleapis.com' && exp * 1000 - Date.now() < 86400000 && sub.startsWith('https://'));

const reset = () => { pushes.length = 0; mails.length = 0; telegram.length = 0; run('UPDATE window_forms SET told_at = NULL, mailed_at = NULL, state_at = ?', minutes(-1)); };
run("DELETE FROM window_forms");
await tell(form({ state: 'you', reason: 'captcha', note: 'The page asks whether you are human' }));
pushes.length = 0;
await tell([]);
assert.equal(pushes.length, 0, 'who sits there does it at once: no alert in the first moment');
reset(); await tell([]);
assert.deepEqual(pushes.map(({ url }) => url), [PHONE], 'practice: only the person of this computer');
assert.deepEqual(mails.map(({ to: [who], subject }) => [who, subject]), [['olga@example.com', 'Practice, Everleigh Foods: the page asks whether you are human']], 'and one email to the same person, so that the whole way can be tried');
assert.match(mails[0].text, /\nData analyst\n[^]*made up[^]*3 of these emails a day/);
await tell([]); await tell(form({ form: 'practice-eva:other', company: 'Other', state: 'ready', note: 'Filled in' }));
run("UPDATE window_forms SET state_at = ? WHERE told_at IS NULL", minutes(-1)); await tell([]);
assert.equal(pushes.length, 1, 'one alert a minute, however many forms wait');
assert.deepEqual(await call('/api/staff/window/next'), { count: 2, id: one("SELECT id FROM window_forms ORDER BY state_at, rowid").id, company: 'Everleigh Foods', state: 'you', reason: 'captcha' });
assert.equal((await call('/api/staff/window/next', { headers: person('anna') })).count, 0);
assert.doesNotMatch(JSON.stringify(await call('/api/staff/window/next')), /Eva/, 'no customer is named on a locked screen');
run('DELETE FROM window_forms');
await tell(real({ state: 'ready', note: 'Filled in. Read it, then press Submit yourself' }));
reset(); await tell([]);
assert.deepEqual(pushes.map(({ url }) => url).sort(), [PHONE, PAD].sort(), 'a real role: every owner and admin who turned alerts on');
const READY = 'Ada Demo, Company a-1: the form is ready to submit', to = () => mails.map((mail) => mail.to[0]).sort(), realId = () => one("SELECT id FROM window_forms WHERE form = 'a-1'").id;
assert.deepEqual(mails.map(({ to: [who], subject }) => [who, subject]).sort(), [['anna@example.com', READY], ['olga@example.com', READY]], 'and an email to every owner and admin');
assert.match(mails[0].text, new RegExp('See it live and do it there: https://[\\w.]+/staff/app#form/' + realId() + '\\n'));
assert.match(mails[0].text, /asks for your log-in/); assert.match(mails[0].text, /\nAnalyst\nFilled in\. Read it, then press Submit yourself\n/, 'the role, and what the form says about itself');
await tell([]); assert.equal(mails.length, 2, 'once');
// Another step of the same form at once: the phones hear of it, the next email waits until ten minutes are over.
mails.length = 0; pushes.length = 0;
await tell(real({ state: 'you', reason: 'captcha', note: 'The page asks whether you are human' }));
run('UPDATE window_forms SET mailed_at = ?, state_at = ?', minutes(-5), minutes(-1));
await tell([]); assert.deepEqual([pushes.length, mails.length], [2, 0], 'phones at once, no second email within ten minutes');
run('UPDATE window_forms SET mailed_at = ?', minutes(-11)); await tell([]);
assert.deepEqual([pushes.length, to(), mails[0].subject], [2, ['anna@example.com', 'olga@example.com'], 'Ada Demo, Company a-1: the page asks whether you are human'], 'then it goes, with the words of the page');
await tell([]); assert.equal(mails.length, 2, 'and once for this step');
// Practice never takes the room of real forms: it waits for no real email and holds none back, and stops after three emails a day.
run('UPDATE window_forms SET mailed_at = ?', minutes(-2)); run('UPDATE staff_alerts SET mails = 0'); mails.length = 0;
await tell(form({ state: 'you', reason: 'captcha', note: 'The page asks whether you are human' })); run('UPDATE window_forms SET state_at = ? WHERE practice = 1', minutes(-1)); await tell([]);
assert.deepEqual(mails.map((mail) => mail.subject), ['Practice, Everleigh Foods: the page asks whether you are human']);
for (const [n, sent] of [[2, 1], [3, 0], [14, 0]]) {
  mails.length = 0; run("UPDATE staff_alerts SET mails = ? WHERE email = 'olga@example.com'", n); run('UPDATE window_forms SET mailed_at = NULL WHERE practice = 1'); await tell([]);
  assert.equal(mails.length, sent, n + ' alert emails already today');
}
run('DELETE FROM window_forms WHERE practice = 1'); run("UPDATE staff_alerts SET mails = 3 WHERE email = 'olga@example.com'");
// Who does not want them, and the most for one day.
await push('PUT', '/mail', { on: false }, 'anna'); assert.deepEqual([(await push('GET', '', undefined, 'anna')).mail, (await push('GET')).mail], [false, true]);
reset(); await tell([]); assert.deepEqual(to(), ['olga@example.com']);
await push('PUT', '/mail', { on: true }, 'anna'); await push('PUT', '/mail', { on: 'yes' }, 'anna', 422);
run("UPDATE staff_alerts SET mails = 14 WHERE email = 'olga@example.com'"); reset(); await tell([]);
assert.match(mails.find((mail) => mail.to[0] === 'olga@example.com').text, /last of these emails today/); assert.doesNotMatch(mails.find((mail) => mail.to[0] === 'anna@example.com').text, /last of these emails today/);
reset(); await tell([]); assert.deepEqual([to(), pushes.length], [['anna@example.com'], 2], 'fifteen a day for each person: the log-in codes go by the same service');
run("UPDATE staff_alerts SET mail_day = '2026-01-01' WHERE email = 'olga@example.com'"); reset(); await tell([]);
assert.deepEqual([to(), one("SELECT mails AS n FROM staff_alerts WHERE email = 'olga@example.com'").n], [['anna@example.com', 'olga@example.com'], 1], 'a new day');
assert.equal(mails[0].text.match(/whether you are human/g).length, 1, 'the note is not said again when the title says the same');
// A button for a finger, with the address in full in the words for a mail program without pictures.
assert.match(mails[0].html, new RegExp('<a href="[^"]+/staff/app#form/' + realId() + '"[^>]*>See it live and do it there</a>'));
// A test of the email, on the same count.
mails.length = 0; assert.deepEqual(await push('POST', '/test', { way: 'mail' }), { sent: 1 });
assert.deepEqual([to(), mails[0].subject, one("SELECT mails AS n FROM staff_alerts WHERE email = 'olga@example.com'").n], [['olga@example.com'], 'A test: alerts arrive here', 2]); assert.match(mails[0].html, /Open Operations<\/a>/);
run("UPDATE staff_alerts SET mails = 15 WHERE email = 'olga@example.com'"); assert.match((await push('POST', '/test', { way: 'mail' }, 'olga', 409)).error, /15 of these emails today/); run("UPDATE staff_alerts SET mails = 1 WHERE email = 'olga@example.com'");
// What each of them wants to hear of, whatever the way: Anna no human checks. A question reaches her all the same.
assert.deepEqual((await push('GET')).about, { you: true, ask: true, ready: true });
for (const data of [{ about: 'mail', on: false }, { about: 'constructor', on: false }, { about: 'you' }, {}]) await push('PUT', '/about', data, 'anna', 422);
await push('PUT', '/about', { about: 'you', on: false }, 'anna'); assert.deepEqual((await push('GET', '', undefined, 'anna')).about, { you: false, ask: true, ready: true });
reset(); await tell([]); assert.deepEqual([to(), pushes.length], [['olga@example.com'], 1], 'no human check for Anna');
assert.equal((await call('/api/staff/window/next', { headers: person('anna') })).count, 0, 'and her phone would not name it');
await tell([real({ state: 'you', reason: 'captcha', note: 'The page asks whether you are human' }), form({ form: 'practice-eva:pinebrook', company: 'Pinebrook', state: 'ask', asks: ASKS })]);
run("UPDATE window_forms SET practice = 0, match_id = 'a-2', candidate_id = 'ada', person = NULL WHERE form = 'practice-eva:pinebrook'"); reset(); await tell([]);
assert.deepEqual(mails.map((mail) => [mail.to[0], mail.subject]).sort(), [['anna@example.com', 'Ada Demo, Company a-2: the form has a question'], ['olga@example.com', '2 forms wait for a person']], 'each hears of their own ones');
run("DELETE FROM window_forms WHERE form = 'practice-eva:pinebrook'"); await push('PUT', '/about', { about: 'you', on: true }, 'anna');
// A form that is filled in, with only its own human check and Submit left: it says both, and reaches who wants to hear of the one or of the other.
await tell(real({ state: 'ready', reason: 'captcha', note: 'Filled in. Read it, do the human check, then press Submit yourself' }));
const LAST = 'Ada Demo, Company a-1: the form is filled in, its human check is left', hears = async (you, ready) => { await push('PUT', '/about', { about: 'you', on: you }, 'anna'); await push('PUT', '/about', { about: 'ready', on: ready }, 'anna'); run('UPDATE staff_alerts SET mails = 1'); reset(); await tell([]); return to(); };
assert.deepEqual([await hears(true, false), await hears(false, true), await hears(false, false), await hears(true, true)], [['anna@example.com', 'olga@example.com'], ['anna@example.com', 'olga@example.com'], ['olga@example.com'], ['anna@example.com', 'olga@example.com']]);
assert.deepEqual([...new Set(mails.map(({ subject }) => subject))], [LAST]); assert.match(mails[0].text, /\nAnalyst\nFilled in\. Read it, do the human check, then press Submit yourself\n/);
await push('PUT', '/about', { about: 'you', on: false }, 'anna');
assert.deepEqual((({ count, state, reason }) => ({ count, state, reason }))(await call('/api/staff/window/next', { headers: person('anna') })), { count: 1, state: 'ready', reason: 'captcha' }, 'the alert on a phone names it too');
await push('PUT', '/about', { about: 'you', on: true }, 'anna');
await tell(real({ state: 'you', reason: 'captcha', note: 'The page asks whether you are human' }));

// ---------- Telegram ----------
const HOOK = '/api/telegram/webhook', chat = (text, id = 501, more = {}) => ({ update_id: 1, message: { message_id: 1, chat: { id, type: 'private', first_name: 'Anna\n' }, text, ...more } });
const hear = async (update, secret, status = 200) => { const answer = await worker.fetch(new Request(origin + HOOK, { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) }, body: JSON.stringify(update) }), env, { waitUntil() {} }); assert.equal(answer.status, status, await answer.clone().text()); return answer.json(); };
assert.deepEqual([(await push('GET')).telegram, (await push('GET')).owner, (await push('GET', '', undefined, 'anna')).owner], [{ bot: null }, true, undefined]);
await push('POST', '/telegram', {}, 'anna', 409); await push('PUT', '/telegram/bot', { token: TOKEN }, 'anna', 403);
for (const token of ['', 'x', TOKEN + '/sendMessage', undefined]) await push('PUT', '/telegram/bot', { token }, 'olga', 422);
telegram.length = 0;
assert.match((await push('PUT', '/telegram/bot', { token: '987654321:' + 'x'.repeat(35) }, 'olga', 422)).error, /does not know this token/);
assert.deepEqual(await push('PUT', '/telegram/bot', { token: ' ' + TOKEN + ' ' }), { bot: 'made_up_bot' });
const hook = telegram.find((call) => call.method === 'setWebhook').data, SECRET = hook.secret_token;
assert.ok(hook.url.endsWith(HOOK) && /^[\w-]{43}$/.test(SECRET) && hook.allowed_updates.join() === 'message');
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM automation_state').all()).includes(TOKEN.slice(10)) && !JSON.stringify(sql.prepare('SELECT * FROM staff_activity').all()).includes(TOKEN.slice(10)), 'the token is kept sealed and stands in no log');
const { url: link } = await push('POST', '/telegram', {}, 'anna'), code = link.match(/^https:\/\/t\.me\/made_up_bot\?start=([\w-]{32})$/)[1];
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM staff_alerts').all()).includes(code), 'only the fingerprint of the code is kept');
await hear(chat('/start ' + code), null, 403); await hear(chat('/start ' + code), 'x'.repeat(43), 403);
assert.match((await hear(chat('/start ' + 'y'.repeat(32)), SECRET)).text, /not good any more/);
assert.deepEqual(await hear(chat('/start ' + code, 501, { chat: { id: -9, type: 'group' } }), SECRET), {}, 'never in a group');
run('UPDATE staff_alerts SET telegram_code_at = ? WHERE telegram_code IS NOT NULL', minutes(-16)); assert.match((await hear(chat('/start ' + code), SECRET)).text, /not good any more/);
run('UPDATE staff_alerts SET telegram_code_at = ? WHERE telegram_code IS NOT NULL', minutes(-1));
const hello = await hear(chat('/start ' + code), SECRET);
assert.deepEqual([hello.method, hello.chat_id, /^Connected\./.test(hello.text)], ['sendMessage', '501', true]);
assert.match((await hear(chat('/start ' + code, 777), SECRET)).text, /not good any more/, 'the link is good once');
assert.deepEqual([(await push('GET', '', undefined, 'anna')).telegram.name, (await push('GET')).telegram.name], ['Anna', undefined]);
telegram.length = 0; assert.equal((await push('POST', '/test', { way: 'telegram' }, 'anna')).sent, 1); assert.equal((await push('POST', '/test', { way: 'telegram' })).sent, 0);
reset(); await tell([]);
assert.deepEqual(telegram.map(({ method, data }) => [method, data.chat_id, data.text, data.reply_markup.inline_keyboard[0][0].text, data.reply_markup.inline_keyboard[0][0].url.split('/staff')[1]]),
  [['sendMessage', '501', 'Company a-1: the page asks whether you are human.', 'Company a-1: see it live', '/app#form/' + realId()]]);
assert.doesNotMatch(JSON.stringify(telegram), /Ada/, 'Telegram never reads the name of a customer');
await tell(real({ state: 'you', reason: null, note: 'Ada Demo, ada@example.com is no good address, says the page' })); reset(); await tell([]);
assert.deepEqual([telegram[0].data.text, telegram.some((one) => /Ada|ada@/.test(JSON.stringify(one)))], ['Company a-1: the form needs a person.', false], 'and no note: a page can write anything into one'); assert.match(mails[0].text, /is no good address/);
await tell(real({ state: 'you', reason: 'captcha', note: 'The page asks whether you are human' })); reset(); await tell([]);
await tell([]); assert.equal(telegram.length, 1, 'once');
run("UPDATE booking_access SET enabled = 0 WHERE email = 'anna@example.com'"); reset(); await tell([]); assert.equal(telegram.length, 0, 'who left the team hears nothing');
run("UPDATE booking_access SET enabled = 1 WHERE email = 'anna@example.com'");
blocked.add('501'); reset(); await tell([]); assert.deepEqual([telegram.length, (await push('GET', '', undefined, 'anna')).telegram.name], [1, undefined], 'a chat that blocked the bot is forgotten'); blocked.clear();
const again = (await push('POST', '/telegram', {}, 'anna')).url.split('start=')[1]; await hear(chat('/start ' + again), SECRET);
assert.match((await hear(chat('/stop'), SECRET)).text, /off here/); assert.equal((await push('GET', '', undefined, 'anna')).telegram.name, undefined);
assert.match((await hear(chat('Hello'), SECRET)).text, /only sends alerts/);
const third = (await push('POST', '/telegram', {}, 'anna')).url.split('start=')[1]; await hear(chat('/start ' + third), SECRET); await push('DELETE', '/telegram', undefined, 'anna');
assert.equal((await push('GET', '', undefined, 'anna')).telegram.name, undefined);
await push('DELETE', '/telegram/bot', undefined, 'anna', 403); assert.deepEqual(await push('DELETE', '/telegram/bot'), { bot: null }); assert.equal(telegram.at(-1).method, 'deleteWebhook');
await hear(chat('/stop'), SECRET, 403); assert.deepEqual((await push('GET')).telegram, { bot: null });

// ---------- WhatsApp to the owner, once the company number is connected ----------
Object.assign(env, { WHATSAPP_TOKEN: 'w'.repeat(40), WHATSAPP_PHONE_NUMBER_ID: '123456' });
reset(); await tell([]); assert.equal(pushes.filter(({ url }) => url.includes('graph.facebook')).length, 0, 'no number, no message');
const owned = JSON.parse(one("SELECT value FROM crm_settings WHERE key = 'applydesk'").value);
// The number is put in where all the ways are, by an owner. Whatever else stands in these settings stays as it is.
assert.deepEqual((await push('GET')).whatsapp, { to: null }); assert.equal((await push('GET', '', undefined, 'anna')).whatsapp, undefined);
await push('PUT', '/whatsapp', { number: '+353850000001' }, 'anna', 403); for (const number of ['12', 5, null, undefined]) await push('PUT', '/whatsapp', { number }, 'olga', 422);
assert.deepEqual(await push('PUT', '/whatsapp', { number: '085 000 0001' }), { to: '+353 85 000 0001' }); assert.deepEqual((await push('GET')).whatsapp, { to: '+353 85 000 0001' });
assert.deepEqual(JSON.parse(one("SELECT value FROM crm_settings WHERE key = 'applydesk'").value), { ...owned, ownerWhatsapp: '+353850000001' });
pushes.length = 0; assert.deepEqual([await push('POST', '/test', { way: 'whatsapp' }), await push('POST', '/test', { way: 'whatsapp' }, 'anna')], [{ sent: 1 }, { sent: 0 }]);
assert.match(JSON.parse(pushes.find(({ url }) => url.includes('graph.facebook')).body).text.body, /^A test from GradHarbour/);
reset(); await tell([]);
const whats = pushes.filter(({ url }) => url.includes('graph.facebook')).map(({ body }) => JSON.parse(body));
assert.deepEqual([whats.length, whats[0]?.to, whats[0]?.text.body.split('\n')[0]], [1, '353850000001', 'Company a-1: the page asks whether you are human.']); assert.match(whats[0].text.body, /#form\//);
assert.deepEqual(await push('PUT', '/whatsapp', { number: '' }), { to: null }); reset(); await tell([]); assert.equal(pushes.filter(({ url }) => url.includes('graph.facebook')).length, 0, 'taken away: no message');
delete env.WHATSAPP_TOKEN; delete env.WHATSAPP_PHONE_NUMBER_ID; assert.equal((await push('GET')).whatsapp, null); run("UPDATE crm_settings SET value = ? WHERE key = 'applydesk'", JSON.stringify(owned));
await tell(real({ state: 'ready', note: 'Filled in. Read it, then press Submit yourself' })); reset();
gone.add(PHONE); run("UPDATE booking_access SET enabled = 0 WHERE email = 'anna@example.com'");
reset(); await tell([]);
assert.deepEqual([pushes.map(({ url }) => url), (await push('GET')).devices], [[PHONE], []], 'who left the team hears nothing, a phone that is gone is forgotten');
run("UPDATE booking_access SET enabled = 1 WHERE email = 'anna@example.com'");
const pad = (await push('GET', '', undefined, 'anna')).devices[0].id;
await push('DELETE', '/' + pad); assert.equal((await push('GET', '', undefined, 'anna')).devices.length, 1, 'nobody turns off the device of a colleague');
await push('DELETE', '/' + pad, undefined, 'anna'); assert.equal((await push('GET', '', undefined, 'anna')).devices.length, 0);

// The switch goes off while a real form stands open: nobody looks at it from here any more, and it is not taken up again.
const openReal = "SELECT id FROM window_forms WHERE form = 'a-1'", watch = (status) => call('/api/staff/window/forms/' + one(openReal).id + '/look', post({ offer: 'v=0 phone' }), status);
await watch(201);
// One of two customers: the forms of the other go on.
await agent('/roles/b-1/open', {});
await tell([real({ state: 'work' }), { ...real({ state: 'work' }), form: 'b-1' }]);
// ApplyJet presses Submit itself only where an owner switched that on for this customer, with a CV of 85 or more, and once for a role.
const sends = (data, status = 200, who = 'olga') => call('/api/staff/applydesk/send', { method: 'PUT', data, headers: person(who) }, status);
assert.equal((await agent('/roles/b-1/send', {}, 409)).error, 'For this customer a person presses Submit.');
await sends({ customer: 'ben', on: true }, 403, 'anna'); await sends({ customer: 'ben', on: true }); await settings({}, 'olga', 200);
assert.deepEqual([(await agent('/roles/b-1/open', {})).sends, (await agent('/roles/a-1/open', {})).sends], [true, undefined], 'a save of the other settings does not forget it');
assert.equal((await agent('/roles/a-1/send', {}, 409)).error, 'For this customer a person presses Submit.');
await agent('/roles/nothing/send', {}, 404);
const scored = (score, kind) => run("UPDATE application_cv_versions SET ats_score = ?, ats_kind = ? WHERE id = (SELECT review_cv_id FROM matches WHERE id = 'b-1')", score, kind);
const before = one("SELECT ats_score AS score, ats_kind AS kind FROM application_cv_versions WHERE id = (SELECT review_cv_id FROM matches WHERE id = 'b-1')");
for (const [score, kind] of [[null, null], [84, 'ats-hound'], [95, 'requirements']]) { scored(score, kind); await agent('/roles/b-1/send', {}, 409); }
scored(90, 'ats-hound');
assert.deepEqual(await agent('/roles/b-1/send', {}), { press: true });
assert.match((await agent('/roles/b-1/send', {}, 409)).error, /^Submit was pressed for this job before/);
scored(before.score, before.kind);
await sends({ customer: 'ben', on: false });
assert.equal((await agent('/roles/b-1/send', {}, 409)).error, 'For this customer a person presses Submit.');
// Every linked AI: the computers hear of it, and ChatGPT is one of them.
const allowed = async () => (await call('/api/agent/roster', { headers: { authorization: 'Bearer ' + key } })).people.find((row) => row.candidateId === 'ben');
await call('/api/staff/applydesk/ai', { method: 'PUT', data: { customer: 'ben', on: true }, headers: person('anna') }, 403);
await call('/api/staff/applydesk/ai', { method: 'PUT', data: { customer: 'ben', on: true }, headers: person('olga') });
assert.deepEqual([(await allowed())?.ai, (await allowed())?.gpt], [true, true]);
await call('/api/staff/applydesk/ai', { method: 'PUT', data: { customer: 'ben', on: false }, headers: person('olga') });
assert.deepEqual([(await allowed())?.ai, (await allowed())?.gpt], [undefined, undefined]);
await switched('ada', false, 200);
await watch(409);
const half = await tell([]);
assert.deepEqual([half.live, half.refused, half.looks], [true, [{ form: 'a-1', why: OFF }], []], 'the window hears of it at its next call, though this form had nothing new to say');
assert.deepEqual((await tell([])).refused, [], 'and once: the window calls every few seconds, and wrote the same line into the form each time');
assert.deepEqual((await forms()).forms.filter((row) => !row.practice).map((row) => [row.form, row.state, row.note]), [['b-1', 'work', ''], ['a-1', 'stop', OFF]], 'Operations shows it as stopped, and the other one as it is');
assert.deepEqual((await agent('')).people.map((row) => row.id), ['ben']);
await switched('ben', false, 200);
run("DELETE FROM window_forms WHERE form = 'b-1'");
const off = await tell(real({ state: 'you', note: 'x' }));
assert.deepEqual([off.live, off.refused.length, off.looks], [false, 1, []], 'the window hears of it, and a look that was asked for before is not opened');
run('DELETE FROM window_looks');

// ---------- Submit was pressed by a person at the computer, just when the switch went off ----------
assert.deepEqual((await tell({ ...real({ state: 'sent', note: 'Sent' }), form: 'b-1' })).refused.map((item) => item.form), ['b-1'], 'not of a form that this computer never had');
assert.deepEqual((await tell(real({ state: 'sent', note: 'Sent' }))).refused, [], 'what was sent is recorded all the same');
await switched('ada', true, 200);
assert.equal(queue('a-1').state, 'applied');
assert.ok(one("SELECT 1 AS yes FROM applications WHERE match_id = 'a-1'"));
assert.doesNotMatch(JSON.stringify(sql.prepare("SELECT * FROM applydesk_queue WHERE match_id = 'a-1'").get().note), /olga|computer|ApplyJet|window/i, 'the note is one the customer may read');
await tell(real({ state: 'sent', note: 'Sent' }));
assert.equal(one("SELECT COUNT(*) AS n FROM applications WHERE match_id = 'a-1'").n, 1, 'told twice, counted once');

// ---------- One look ----------
await tell(form({ state: 'you', reason: 'captcha', note: 'x' }));
const id = one("SELECT id FROM window_forms WHERE form = 'practice-eva:everleigh'").id, look = (data, status, who) => call('/api/staff/window/forms/' + id + '/look', post(data, who), status), looked = (which, who = 'olga') => call('/api/staff/window/looks/' + which, { headers: person(who) });
await look({ offer: 'x' }, 422); await look({}, 422);
const first = await look({ offer: 'v=0 phone' }, 201);
assert.deepEqual(await looked(first.id), {});
assert.deepEqual((await tell([], [], second)).looks, []);
let heard = await tell([]);
assert.deepEqual([heard.looks, heard.line], [[{ id: first.id, offer: 'v=0 phone', by: 'olga', form: 'practice-eva:everleigh', at: 'wss://gradharbour.example/api/live-line' }], [{ urls: ['stun:stun.cloudflare.com:3478'] }]]);
await tell([], [{ id: first.id, answer: 'v=0 wrong' }], second);
assert.deepEqual(await looked(first.id), {}, 'only the computer of this form answers');
await tell([], [{ id: first.id, answer: 'v=0 computer' }]);
assert.deepEqual(await looked(first.id, 'anna'), {}, 'only who asked reads it');
assert.deepEqual(await looked(first.id), { answer: 'v=0 computer' });
assert.deepEqual([await looked(first.id), one('SELECT COUNT(*) AS n FROM window_looks').n], [{}, 0], 'read once, then gone');
const no = await look({ offer: 'v=0 phone' }, 201);
await tell([], [{ id: no.id, no: 'This form has no page open just now.' }]);
assert.deepEqual(await looked(no.id), { no: 'This form has no page open just now.' });
await look({ offer: 'v=0 phone' }, 201);
run('UPDATE window_looks SET asked_at = ?', minutes(-2));
assert.deepEqual([(await tell([])).looks, one('SELECT COUNT(*) AS n FROM window_looks').n], [[], 0], 'gone after a minute');
// A TURN key of Cloudflare in the settings of the site, where there is one. Nobody needs it: the second way does the same.
assert.match(JSON.stringify((await call('/api/staff/window/line')).line), /^\[\{"urls":\["stun:/);
Object.assign(env, { GRADHARBOUR_TURN_KEY_ID: 'k', GRADHARBOUR_TURN_TOKEN: 't' }); assert.equal((await call('/api/staff/window/line')).line[0].credential, 'c'); assert.deepEqual(relays, [['k', 'Bearer t']]);
// The second way (live-line.mjs): one line for a look, one place for each side, and only for these two.
const lineLook = await look({ offer: 'v=0 phone' }, 201), lineAt = async (path, { id = lineLook.id, from, who, word = 'gradharbour-look', upgrade = 'websocket' }) => (await worker.fetch(new Request(origin + path, { headers: { ...(who ? person(who) : {}), origin: from || '',
  ...(upgrade ? { Upgrade: upgrade } : {}), 'Sec-WebSocket-Protocol': word + ', ' + id } }), env));
const PHONE_LINE = '/api/staff/window/looks/line', DESK_LINE = '/api/live-line', window_ = 'http://127.0.0.1:50123', state = async (...words) => (await lineAt(...words)).status;
assert.deepEqual([await state(PHONE_LINE, { from: origin, who: 'olga', upgrade: '' }), await state(PHONE_LINE, { from: 'https://elsewhere.example', who: 'olga' }), await state(PHONE_LINE, { from: origin }), await state(PHONE_LINE, { from: origin, who: 'anna' }), await state(PHONE_LINE, { from: origin, who: 'olga', word: 'other' })], [426, 403, 401, 404, 404], 'only who asked for this look, from the site itself');
assert.deepEqual([await state(DESK_LINE, { from: origin }), await state(DESK_LINE, {}), await state(DESK_LINE, { from: window_ + '.evil.example' }), await state(DESK_LINE, { from: window_, id: crypto.randomUUID() }), await state(DESK_LINE, { from: window_, id: "x' OR 1=1" })], [403, 403, 403, 404, 404], 'only the window of a computer, with the number of the look');
const phoneEnd = (await lineAt(PHONE_LINE, { from: origin, who: 'olga' })).webSocket, deskEnd = (await lineAt(DESK_LINE, { from: window_ })).webSocket, over = [], read = [];
phoneEnd.hears = (data) => read.push(['phone', Buffer.from(data).toString()]); deskEnd.hears = (data) => read.push(['computer', Buffer.from(data).toString()]); phoneEnd.ends = () => over.push('phone'); deskEnd.ends = () => over.push('computer');
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
phoneEnd.send(new TextEncoder().encode('a').buffer); deskEnd.send(new TextEncoder().encode('b').buffer); await settle();
assert.deepEqual(read, [['computer', 'a'], ['phone', 'b']], 'what one side sends, the other one gets');
assert.deepEqual([await state(PHONE_LINE, { from: origin, who: 'olga' }), await state(DESK_LINE, { from: window_ })], [409, 409], 'nobody else gets in');
deskEnd.close(); await settle(); assert.deepEqual(over, ['phone'], 'when one leaves, it is over for both');
const big = (await lineAt(PHONE_LINE, { from: origin, who: 'olga' })).webSocket; big.ends = (code) => over.push(code); big.send(new ArrayBuffer(1000001)); await settle(); assert.equal(over.at(-1), 1009, 'nothing larger than a picture');
run('UPDATE window_looks SET asked_at = ?', minutes(-2)); assert.equal(await state(DESK_LINE, { from: window_ }), 404, 'a minute after it was asked for, nobody comes in any more');
assert.ok(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet: opened a form on a computer live'").n >= 3, 'every look stands in the activity');
run('UPDATE window_forms SET seen_at = ?', minutes(-3));
await look({ offer: 'v=0 phone' }, 409);
assert.equal((await forms()).forms.find((item) => item.id === id).on, false);
assert.equal((await call('/api/staff/window/next')).count, 0, 'no alert for a window that is closed');

// ---------- What the AI writes by ----------
{
  const writing = (person, status, by) => agent('/writing' + (person ? '?person=' + person : ''), undefined, status, by);
  const { template, prompts } = await writing('ada');
  assert.deepEqual(template, { name: 'GradHarbour', mine: false, style: '' });
  assert.deepEqual(prompts.map(({ id, label, number }) => [id, label, number]), [['advert', 'Reading an advert', 0], ['cv', 'CV', 0], ['letter', 'Letter', 0], ['words', 'Human wording', 0], ['form', 'Answers in forms', 0]]);
  assert.ok(prompts.every((item) => item.text.length > 200));
  // A template of a customer's own and a published prompt. Drafts stay in Operations.
  const { id: own } = await call('/api/staff/cv-templates', post({ name: 'Ada her own', customer: 'ada', values: { 'gh.style': 'Bullets: 4 in the newest job.' } }), 201);
  put('engine_settings', { candidate_id: 'ada', settings_json: JSON.stringify({ 'resume.template': own }), version: 1, updated_by: 'olga@example.com', updated_at: at });
  put('writer_rules', { kind: 'cv', text: '- Short.', number: 3, draft: '- A draft.', version: 4, updated_by: 'olga@example.com', updated_at: at });
  put('writer_texts', { kind: 'form', draft: '- Another draft.', version: 1, updated_by: 'olga@example.com', updated_at: at });
  const now = await writing('ada');
  assert.deepEqual([now.template, now.prompts[1]], [{ name: 'Ada her own', mine: true, style: 'Bullets: 4 in the newest job.' }, { id: 'cv', label: 'CV', text: '- Short.', number: 3 }]);
  assert.deepEqual([now.prompts[4].number, JSON.stringify(now).includes('draft')], [0, false]);
  for (const who of ['ben', '']) assert.ok(!JSON.stringify(await writing(who)).includes('Ada'), 'nobody else hears of it');
  await writing('nobody', 404);
  run("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'ben'"); await writing('ben', 404);
  run("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'ben'");
  for (const method of ['POST', 'PUT']) assert.ok([404, 405].includes((await ask('/api/agent/window/writing', { method, data: {}, headers: { authorization: 'Bearer ' + key } })).status), 'a computer only reads it');
  assert.equal((await ask('/api/agent/window/writing', { headers: {} })).status, 401);
}

// ---------- After Approve a form begins by itself, on one computer, and never with a CV under 85 ----------
{
  for (const who of ['ada', 'ben']) await switched(who, true, 200);
  const role = (id, { score = 92, kind = 'ats-hound', state = 'ready-to-apply', since = at } = {}) => {
    put('matches', { id, candidate_id: 'ben', company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://careers.' + id + '.example/' + id, notes: '', created_at: at });
    put('application_cv_versions', { id: 'v-' + id, candidate_id: 'ben', match_id: id, filename: 'tailored.pdf', bytes: 10, created_at: at, ats_score: score, ats_kind: score === null ? null : kind });
    run('UPDATE matches SET review_cv_id = ?, decision = ? WHERE id = ?', 'v-' + id, state === 'ready-to-decide' ? 'pending' : 'approved', id);
    put('applydesk_queue', { match_id: id, candidate_id: 'ben', state, route: 'company-portal', assignee_email: 'olga@example.com', state_at: since, updated_at: since });
  };
  const list = async (by) => ((await agent('', undefined, 200, by)).people.find((row) => row.id === 'ben')?.roles || []).filter(({ id }) => id !== 'b-1').map(({ id, go }) => (go ? id + '!' : id)).sort().join(' ');
  const beat = async (by = key, more = {}) => (await call('/api/agent/beat', { method: 'POST', data: { schema: 'gradharbour.applyjet.beat.v1', app: 'v1', take: 0, ...more }, headers: { authorization: 'Bearer ' + by } })).fill;
  assert.equal(await beat(), undefined, 'nothing to fill in');
  const [first, newest] = [minutes(-30), minutes(-10)];
  role('b-2', { since: first }); role('b-3', { score: 84 }); role('b-4', { score: null }); role('b-5', { score: 70, kind: 'requirements' }); role('b-6', { score: 85, since: newest });
  assert.equal(await list(), 'b-2! b-4 b-5 b-6!', 'under 85 there is no form; a CV without this score waits for a person who starts it');
  const LOW = 'This CV scores 84 on ATS Hound. Nothing goes to an employer under 85. Ask for a better CV first.';
  assert.equal((await agent('/roles/b-3/open', {}, 409)).error, LOW);
  assert.equal(queue('b-3').by, null, 'and nobody has it in hand after that');
  assert.equal((await next()).find((row) => row.id === 'ben').low, 1);
  // The program that runs all day hears of the newest one, so that it opens the window; whatever Claude's log-in is like, but not on a computer that is paused.
  assert.deepEqual([await beat(), await beat(second), await beat(key, { problem: { code: 'claude-signed-out', text: null, until: null } })], [newest, newest, newest]);
  run("UPDATE agent_keys SET works = 'paused' WHERE label = 'One'");
  assert.deepEqual([await beat(), await beat(second)], [undefined, newest]);
  run("UPDATE agent_keys SET works = 'auto' WHERE label = 'One'");
  assert.equal(await beat(key, { problem: { code: 'other', text: 'Paused on this computer', until: null } }), undefined);
  // Nobody has to look at the posting first: the window opens the employer's own page, and a page without a form stops there.
  // Two computers may both have it in their row. Whose turn comes first has it, and the other one's line about it is gone.
  for (const by of [key, second]) await tell({ ...real({ state: 'queue' }), form: 'b-2' }, [], by);
  assert.equal(await list(second), 'b-2! b-4 b-5 b-6!');
  await agent('/roles/b-2/open', {});
  assert.equal((await agent('/roles/b-2/open', {}, 409, second)).error, 'This form stands open on another computer.');
  assert.deepEqual(sql.prepare("SELECT state FROM window_forms WHERE form = 'b-2'").all().map(({ state }) => state), ['work'], 'it counts as open from here on, before the window says anything');
  assert.deepEqual([await list(), await list(second)], ['b-2! b-4 b-5 b-6!', 'b-4 b-5 b-6!'], 'one computer has it');
  // Also when the two hours of the take are over, and also on a second computer of the same person: as long as the form stands open there.
  run("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = 'b-2'", minutes(-150));
  assert.equal(await list(second), 'b-4 b-5 b-6!');
  assert.equal((await agent('/roles/b-2/open', {}, 409, second)).error, 'This form stands open on another computer.');
  assert.equal(queue('b-2').by, 'olga@example.com', 'whoever comes too late takes nothing');
  run("UPDATE window_forms SET seen_at = ? WHERE form = 'b-2'", minutes(-3));
  assert.equal(await list(second), 'b-2! b-4 b-5 b-6!', 'the window there was closed: the next computer may');
  // What a person stopped, or what went wrong, begins again only when somebody says so.
  for (const state of ['paused', 'stop']) { await tell({ ...real({ state }), form: 'b-2' }); assert.equal(await list(), 'b-2 b-4 b-5 b-6!', state); }
  run("UPDATE window_forms SET state = 'ready' WHERE form = 'b-2'");
  assert.equal(await list(), 'b-2! b-4 b-5 b-6!', 'filled in, and then the window was closed: it is filled in again');
  // While a question waits for its answer nothing begins, and neither beside the cloud browser.
  run("UPDATE applydesk_queue SET state = 'needs-person', reason = 'unreadable', taken_by = 'olga@example.com', taken_at = ? WHERE match_id = 'b-2'", minutes(-1));
  assert.equal(await list(), 'b-2 b-4 b-5 b-6!');
  put('applydesk_cloud_sessions', { id: 'cloud-1', match_id: 'b-6', candidate_id: 'ben', context_id: 'c-1', state: 'running', started_by: 'olga@example.com', last_activity_at: at, created_at: at, updated_at: at });
  assert.equal(await list(), 'b-2 b-4 b-5 b-6');
  assert.equal(await beat(), undefined);
  run("DELETE FROM applydesk_cloud_sessions WHERE id = 'cloud-1'");
  // Approve: under 85 it is refused, and with real forms on it says whether a computer is there to fill it in.
  role('b-7', { score: 84, state: 'ready-to-decide' }); role('b-8', { score: 90, state: 'ready-to-decide' }); role('b-9', { score: 90, state: 'ready-to-decide' });
  const decide = (id, more, status) => call('/api/staff/apply-queue/' + id + '/decide', post({ decision: 'approve', ...more }), status);
  assert.equal((await decide('b-7', {}, 409)).error, LOW);
  assert.equal(queue('b-7').state, 'ready-to-decide');
  assert.equal((await decide('b-8', {}, 200)).item.fills, 'on');
  run('UPDATE agent_keys SET last_seen_at = ?', minutes(-20));
  assert.equal((await decide('b-9', {}, 200)).item.fills, 'off');
  const fills = async () => Object.fromEntries((await call('/api/staff/apply-queue')).items.filter(({ candidateId }) => candidateId === 'ben').map((item) => [item.matchId, item.fills]));
  run('UPDATE agent_keys SET last_seen_at = ?', minutes(0));
  assert.deepEqual(await fills(), { 'b-1': undefined, 'b-2': undefined, 'b-3': undefined, 'b-4': undefined, 'b-5': undefined, 'b-6': 'on', 'b-7': undefined, 'b-8': 'on', 'b-9': 'on' }, 'the queue says of which roles');
  assert.equal(await list(), 'b-2 b-4 b-5 b-6! b-8! b-9!');
  await switched('ben', false, 200);
  assert.deepEqual([await list(), await beat()], ['', undefined], 'switched off: nothing begins');
  await switched('ben', true, 200);
  run("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'ben'");
  assert.deepEqual([await list(), await beat()], ['', undefined], 'a customer who is paused: nothing either');
  run("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'ben'");
  run("UPDATE applydesk_queue SET state = 'closed' WHERE candidate_id = 'ben'"); run("DELETE FROM window_forms WHERE form LIKE 'b-%'");
}

// ---------- An advert that no program can read: the browser of a computer reads it, once ----------
{
  const text = 'We look for an Analyst who likes numbers. ' + 'You write clear reports for our team in Dublin every week. '.repeat(10), waits = (id, more = {}) => {
    put('matches', { id, candidate_id: 'ben', company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: more.url || 'https://careers.example/' + id, notes: '', created_at: at });
    put('applydesk_queue', { match_id: id, candidate_id: 'ben', state: 'ready-to-decide', reason: 'unreadable', note: 'A program can’t read the page', route: 'company-portal', assignee_email: 'olga@example.com', state_at: more.since || at, updated_at: at });
  };
  const list = async (by) => ((await agent('', undefined, 200, by)).reads || []).map(({ id }) => id).sort().join(' '), kept = (id) => one('SELECT body, agent FROM role_adverts WHERE match_id = ?', id);
  const beat = async () => (await call('/api/agent/beat', { method: 'POST', data: { schema: 'gradharbour.applyjet.beat.v1', app: 'v1', take: 0 }, headers: { authorization: 'Bearer ' + key } })).fill;
  const since = minutes(-5);
  waits('r-1', { since }); waits('r-2'); waits('r-3'); waits('r-4', { url: 'https://www.linkedin.com/jobs/view/4' }); waits('r-5');
  run("UPDATE applydesk_queue SET taken_by = 'anna@example.com', taken_at = ? WHERE match_id = 'r-5'", minutes(-1));
  assert.deepEqual((await agent('')).reads.find((row) => row.id === 'r-1'), { id: 'r-1', person: 'ben', company: 'Company r-1', role: 'Analyst', url: 'https://careers.example/r-1' });
  assert.equal(await list(), 'r-1 r-2 r-3', 'not a job site, and not what a colleague has in hand');
  assert.match((await agent('/roles/r-1/advert', { text: 'Too short.' }, 422)).error, /not the whole advert/);
  await agent('/roles/r-1/advert', { text }, 201);
  assert.deepEqual([kept('r-1').body, kept('r-1').agent.startsWith('browser:'), queue('r-1').reason, queue('r-1').note, queue('r-1').state], [text.trim(), true, null, null, 'ready-to-decide']);
  // Why there was none is told once, and then it is a person's. What a person pasted is never written over.
  await agent('/roles/r-2/advert', { no: 'The page asks for a log-in.' }, 200);
  assert.deepEqual([queue('r-2').reason, queue('r-2').note], ['unreadable', 'In the browser: The page asks for a log-in.']);
  await call('/api/staff/roles/r-3/advert', { method: 'PUT', data: { text: 'Pasted. ' + text }, headers: person('olga') }, 201);
  run("UPDATE applydesk_queue SET reason = 'unreadable' WHERE match_id IN ('r-1', 'r-3')");
  for (const id of ['r-1', 'r-2', 'r-3', 'r-4', 'r-5']) assert.equal((await agent('/roles/' + id + '/advert', { text }, 409)).error, 'Nobody waits for this advert any more.', id);
  assert.match(kept('r-3').body, /^Pasted/);
  assert.equal(await list(), '', 'each page once');
  // The program that runs all day opens the window for it, not for a customer who is switched off or paused.
  waits('r-6', { since }); assert.deepEqual([await list(), await beat()], ['r-6', since]);
  run("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'ben'"); assert.deepEqual([await list(), await beat()], ['', undefined]);
  run("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'ben'"); await switched('ben', false, 200); assert.deepEqual([await list(), await beat()], ['', undefined]);
  assert.equal((await agent('/roles/r-6/advert', { text }, 409)).error, 'Nobody waits for this advert any more.');
  await switched('ben', true, 200);
  run("UPDATE applydesk_queue SET state = 'closed' WHERE candidate_id = 'ben'");
}

// ---------- What goes, goes ----------
await tell([form(), { ...real(), form: 'a-2' }]);
run('UPDATE window_forms SET seen_at = ?', minutes(-25 * 60));
const clean = async () => { const jobs = []; await worker.scheduled({ cron: '0 8 * * *', scheduledTime: Date.parse('2026-12-29T08:00:00Z') }, env, { waitUntil: (job) => jobs.push(job) }); await Promise.all(jobs); };
await clean();
assert.deepEqual(sql.prepare('SELECT form FROM window_forms ORDER BY form').all().map((item) => item.form), ['a-1', 'a-2'], 'practice is gone after a day');
run("UPDATE window_forms SET seen_at = ? WHERE form = 'a-1'", minutes(-8 * 24 * 60)); await clean();
assert.deepEqual(sql.prepare('SELECT form FROM window_forms').all().map((item) => item.form), ['a-2'], 'a real form after a week');
run("UPDATE agent_keys SET revoked_at = ? WHERE label = 'One'", minutes(0));
assert.equal((await forms()).forms.length, 0, 'a computer that was taken off the list shows nothing');
assert.equal((await ask('/api/agent/window', { headers: { authorization: 'Bearer ' + key } })).status, 401);
console.log('Link of the ApplyJet window passed: real roles only with the switch, a form begins by itself after Approve and never under 85, questions and answers both ways, one look, alerts to the right phones.');
