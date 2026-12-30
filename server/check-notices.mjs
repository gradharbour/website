import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// The bell of Operations (server/notices.mjs, table staff_notices with its triggers in 0054): a line only when somebody else did it, in the right words
// for one and for many, never for somebody who may not open the record, and it goes with the customer, with the person and after 60 days.

const migrations = new URL('../drizzle/', import.meta.url);
const files = await Promise.all((await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort().map((name) => readFile(new URL(name, migrations), 'utf8')));
const { default: worker } = await import(new URL('../dist/server/index.js', import.meta.url).href);

// ---------- A small copy of the site ----------
let sql, dbCalls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { return (await this.all()).results[0] || null; }
  async all() { dbCalls += 1; return this.read(); }
  async run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  dbCalls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'work-check-client',
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'work-check-secret', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);

// The clock stands still, on a Tuesday after two public holidays, so late and today mean the same on every run.
const RealDate = Date;
let clock = RealDate.parse('2026-12-29T10:00:00.000Z');
const Still = class extends RealDate { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } };
globalThis.Date = Still;
const iso = (hours = 0) => new Date(clock - hours * 3600000).toISOString();

const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const one = (query, ...args) => { const row = sql.prepare(query).get(...args); return row && { ...row }; };
const many = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
function person(id) {
  const token = randomBytes(32).toString('base64url'), email = id + '@example.com';
  put('account_sessions', { token_hash: createHash('sha256').update(token).digest('hex'), account_id: id, email, name: id, expires_at: '2027-12-31T00:00:00.000Z' });
  return '__Host-gh_session=' + token;
}
let ip = 1;
async function call(cookie, path, { status = 200, method, data, on = env, by = worker } = {}) {
  dbCalls = 0;
  const response = await by.fetch(new Request(origin + path, { method: method || (data ? 'POST' : 'GET'), headers: { origin, accept: 'application/json', 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), cookie,
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), on);
  const body = response.status === 204 ? null : await response.json();
  assert.equal(response.status, status, (method || (data ? 'POST' : 'GET')) + ' ' + path + ': ' + JSON.stringify(body).slice(0, 400));
  return body;
}

// Two customers with a live service and four people: an owner, two admins and one with "bookings".
let olga, anna, ben, bea;
function fresh() {
  sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const file of files) sql.exec(file);
  for (const [email, role] of [['anna@example.com', 'admin'], ['ben@example.com', 'admin'], ['bea@example.com', 'bookings']]) put('booking_access', { email, enabled: 1, role, updated_at: iso(900) });
  for (const id of ['cust1', 'cust2']) customer(id);
  [olga, anna, ben, bea] = ['olga', 'anna', 'ben', 'bea'].map(person);
}
function customer(id, more = {}) {
  put('candidates', { id, email: id + '@example.com', created_at: iso(900), ...more });
  put('candidate_profiles', { candidate_id: id, name: 'Name of ' + id, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: iso(900) });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaExpiry":"2028-01-01"}', updated_at: iso(900) });
  put('customer_services', { id: 'service-' + id, candidate_id: id, service: 'application-support', purchased_on: '2026-10-01', expires_on: '2027-10-01', granted_by: 'olga@example.com', granted_at: iso(900), updated_by: 'olga@example.com', updated_at: iso(900) });
}

const KINDS = { role: ['applydesk_queue', 'match_id'], support: ['support_messages', 'id'], website: ['public_enquiries', 'id'], call: ['intro_calls', 'id'], chat: ['wa_chats', 'id', 'assigned_to'], task: ['staff_tasks', 'id'] };
const days = (n) => new Date(clock + n * 86400000).toISOString().slice(0, 10);
const add = {
  role: (id, who, more = {}, match = {}) => { put('matches', { id, candidate_id: who, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: 'pending', created_at: iso(50), ...match });
    put('applydesk_queue', { match_id: id, candidate_id: who, state: 'ready-to-decide', state_at: iso(1), updated_at: iso(1), ...more }); },
  support: (id, who, more = {}) => put('support_messages', { id, candidate_id: who, message: 'Question ' + id, created_at: iso(1), ...more }),
  website: (id, email, more = {}) => put('public_enquiries', { id, reply_email: email, customer_name: 'Visitor ' + id, message: 'Hello ' + id, created_at: iso(1), ...more }),
  call: (id, who, more = {}) => put('intro_calls', { id, name: 'Caller ' + id, email: id + '@example.com', starts_at: iso(-30 - Number(id.replace(/\D/g, '') || 0)), kind: who ? 'session' : 'intro', candidate_id: who, created_at: iso(9), ...more }),
  chat: (id, more = {}) => put('wa_chats', { id, wa_id: '35386' + id.length + String(id.charCodeAt(id.length - 1)).padStart(5, '0'), name: 'Chat ' + id, state: 'waiting', created_at: iso(2), updated_at: iso(1), last_in_at: iso(1), ...more }),
  task: (id, more = {}) => put('staff_tasks', { id, title: 'Task ' + id, status: 'todo', priority: 'normal', created_by: 'olga@example.com', created_at: iso(9), updated_at: iso(9), ...more }),
  followUp: (id, who, day, more = {}) => { put('matches', { id: 'm-' + id, candidate_id: who, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: 'approved', created_at: iso(900) });
    put('applications', { id, match_id: 'm-' + id, status: 'submitted', notes: '', evidence_url: '', created_at: iso(800), updated_at: iso(800), follow_up_on: day, ...more }); },
  draft: (id, who, more = {}) => put('mail_drafts', { id, source_key: 'key-' + id, kind: 'employer-update', candidate_id: who, to_email: 'x@example.com', subject: 'Draft ' + id, body: 'Text', created_at: iso(1), ...more }),
  service: (who, service) => put('service_deliverables', { candidate_id: who, service, status: 'in_progress', updated_by: 'olga@example.com', updated_at: iso(9) }),
};

const away = (who, cover, from = days(-1), until = days(2)) => put('staff_people', { email: who + '@example.com', away_from: from, away_until: until, cover_email: cover && cover + '@example.com', updated_by: 'x', updated_at: iso() });
// Functions of the server that no address leads to.
async function inner(names) {
  const built = await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8');
  return import('data:text/javascript;base64,' + Buffer.from(built + `\nexport { ${names} };`).toString('base64'));
}

const BELL = '/api/staff/notices', mail = (name) => name && name + '@example.com';
const bell = (cookie, query = '') => call(cookie, BELL + query);
const texts = async (cookie) => (await bell(cookie)).items.map(({ text }) => text);
const newest = async (cookie) => (await bell(cookie)).items[0];
const tick = () => { clock += 1000; };
const give = (who, items, more = {}) => { tick(); return call(who, '/api/staff/work/assign', { data: { items: items.map(([kind, id, was, to, extra]) => ({ kind, id, was: mail(was), to: mail(to), ...extra })) }, ...more }); };
const fact = (who, action, subject, customer, details, kind = 'staff') => put('staff_activity', { tracking_id: 'x' + Math.random(), actor_kind: kind, actor_id: who, actor_email: mail(who) || '', action, subject_id: subject, candidate_id: customer || null, details: details ? JSON.stringify(details) : null, occurred_at: iso() });
const lines = (where = '1') => one('SELECT COUNT(*) AS n FROM staff_notices WHERE ' + where).n;

// ---------- 1. Work given, taken, with a new day ----------
{
  fresh();
  for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) add.role(id, 'cust1');
  add.role('q1', 'cust2'); add.support('s1', 'cust1'); add.website('w1', 'v@example.com'); add.call('k1', null); add.chat('c1');
  add.task('t1'); add.task('t2', { assignee_email: 'ben@example.com' });
  assert.deepEqual(await bell(ben), { items: [], more: null, fresh: 0, alerts: 0, writes: true });
  const five = await give(anna, ['r1', 'r2', 'r3', 'r4', 'r5'].map((id) => ['role', id, null, 'ben', { due: '2027-01-01' }]));
  const seen = await bell(ben), [line] = seen.items;
  assert.deepEqual([seen.items.length, seen.fresh, line.text, line.open, line.read, line.kind], [1, 1, 'Anna gave you 5 roles of Name of cust1, due Friday 1 January', { kind: 'work' }, false, 'given'], 'one giving is one line');
  assert.deepEqual([await texts(anna), await texts(olga)], [[], []], 'nobody else is told, and not the person who did it');
  assert.equal((await call(ben, '/api/staff/changes')).fresh, 1, 'the number comes with the news of the page');
  // Taken back with Undo: two more truths, no number that stays wrong.
  tick(); await call(anna, '/api/staff/work/assign', { data: { items: five.undo } });
  assert.equal((await texts(ben))[0], 'Anna took 5 roles of Name of cust1 from you');
  // One role, two customers, each other kind of work.
  await give(anna, [['role', 'r1', null, 'ben']]); assert.deepEqual([(await newest(ben)).text, (await newest(ben)).open.id], ['Anna gave you Analyst at Company r1 for Name of cust1', 'r1']);
  await give(anna, [['role', 'r2', null, 'ben'], ['role', 'q1', null, 'ben']]); assert.equal((await newest(ben)).text, 'Anna gave you 2 roles', 'of two customers, so none is named');
  await give(anna, [['role', 'r1', 'ben', 'olga']]);
  assert.deepEqual([(await newest(ben)).text, (await newest(olga)).text], ['Anna took Analyst at Company r1 for Name of cust1 from you', 'Anna gave you Analyst at Company r1 for Name of cust1']);
  await give(anna, [['role', 'r2', 'ben', 'ben', { due: '2027-01-04' }]]); assert.equal((await newest(ben)).text, 'Anna set Monday 4 January for Analyst at Company r2 for Name of cust1');
  await give(anna, [['role', 'r2', 'ben', 'ben', { due: null }]]); assert.equal((await newest(ben)).text, 'Anna took the day off Analyst at Company r2 for Name of cust1');
  await give(anna, [['support', 's1', null, 'ben'], ['website', 'w1', null, 'ben'], ['call', 'k1', null, 'ben'], ['task', 't1', null, 'ben', { due: '2026-12-31' }]]);
  fact('anna', 'WhatsApp chat given to a teammate', 'c1', null, { from: [null], to: [mail('ben')] });
  assert.deepEqual((await texts(ben)).slice(0, 5).sort(), ['Anna gave you a message of Name of cust1', 'Anna gave you the WhatsApp chat with Chat c1', 'Anna gave you the call with Caller k1', 'Anna gave you the task “Task t1”, due Thursday 31 December', 'Anna gave you the website message of Visitor w1']);
  // A person who gives work to themselves, or takes it, hears nothing of it.
  const before = lines("email = 'anna@example.com'"); await give(anna, [['role', 'r3', null, 'anna']]); assert.equal(lines("email = 'anna@example.com'"), before);
  // Leads: one customer opens, twelve are a number.
  tick(); await call(anna, '/api/staff/work/leads', { data: { customers: [{ id: 'cust1', was: null }], to: mail('ben') } });
  assert.deepEqual([(await newest(ben)).text, (await newest(ben)).open], ['Anna made you the lead of Name of cust1', { kind: 'customer', id: 'cust1' }]);
  tick(); await call(anna, '/api/staff/work/leads', { data: { customers: [{ id: 'cust1', was: mail('ben') }, { id: 'cust2', was: null }], to: mail('olga') } });
  assert.deepEqual([(await newest(ben)).text, (await newest(olga)).text], ['Anna gave another lead to Name of cust1', 'Anna made you the lead of 2 customers']);
  // A task written for somebody, changed for somebody, and the same card moved by two people.
  tick(); await call(olga, '/api/staff/tasks', { data: { title: 'Call the bank', assignee: mail('ben'), dueOn: '2026-12-30' }, status: 201 });
  assert.equal((await newest(ben)).text, 'Olga gave you the task “Call the bank”, due Wednesday 30 December');
  const lone = lines(); await call(ben, '/api/staff/tasks', { data: { title: 'My own' , assignee: mail('ben') }, status: 201 }); assert.equal(lines(), lone);
  // A failed change writes no line: the line stands or falls with it.
  const held = lines(); await give(anna, [['role', 'nothing', null, 'ben']], { status: 404 }); assert.equal(lines(), held);
}

// ---------- 2. A comment, and what is done ----------
{
  fresh();
  add.task('t1', { assignee_email: mail('ben'), given_by: mail('anna') }); add.task('t2', { assignee_email: mail('ben'), given_by: mail('ben') });
  const say = (who, id) => { tick(); return call(who, '/api/staff/tasks/' + id + '/comments', { data: { body: 'A word' }, status: 201 }); };
  await say(olga, 't1');
  assert.deepEqual([await texts(ben), await texts(anna), await texts(olga)], [['Olga wrote a comment on the task “Task t1”'], ['Olga wrote a comment on the task “Task t1”'], []]);
  await say(ben, 't1'); assert.deepEqual([(await texts(anna)).length, (await texts(ben)).length], [2, 1], 'the one who wrote is not told');
  const done = (who, ids) => { tick(); return call(who, '/api/staff/work/status', { data: { items: ids.map((id) => ({ id, was: one('SELECT updated_at AS at FROM staff_tasks WHERE id = ?', id).at, to: 'done' })) } }); };
  await done(ben, ['t1', 't2']);
  assert.deepEqual([(await newest(anna)).text, (await newest(anna)).open.id, (await texts(ben)).length], ['Ben finished the task “Task t1”', 't1', 1], 'own work that is done is no news');
  for (const id of ['a', 'b', 'c']) add.task(id, { assignee_email: mail('ben'), given_by: mail('olga') });
  await done(ben, ['a', 'b', 'c']); assert.equal((await newest(olga)).text, 'Ben finished 3 tasks');
  // A role, a message, a website message, a call. What the software did has no name.
  add.role('r1', 'cust1', { given_by: mail('anna') }); put('applications', { id: 'app1', match_id: 'r1', status: 'submitted', notes: '', evidence_url: '', created_at: iso(), updated_at: iso(), recorded_by: mail('ben') });
  assert.deepEqual([(await newest(anna)).text, (await newest(anna)).open], ['Ben finished Analyst at Company r1 for Name of cust1', { kind: 'customer', id: 'cust1', job: 'r1' }]);
  tick(); add.role('r2', 'cust1', { given_by: mail('anna') }); put('applications', { id: 'app2', match_id: 'r2', status: 'submitted', notes: '', evidence_url: '', created_at: iso(), updated_at: iso() });
  assert.equal((await newest(anna)).text, 'Done: Analyst at Company r2 for Name of cust1');
  add.support('s1', 'cust1', { given_by: mail('anna') }); tick();
  put('support_replies', { message_id: 's1', actor_email: mail('ben'), reply: 'Hi', created_at: iso() }); assert.equal((await newest(anna)).text, 'Ben answered a message of Name of cust1');
  const n = lines(); tick(); put('support_replies', { message_id: 's1', actor_email: mail('ben'), reply: 'More', created_at: iso() }); assert.equal(lines(), n, 'only the first answer');
  add.website('w1', 'v@example.com', { given_by: mail('anna') }); tick(); fact('ben', 'Marked website message replied', 'w1'); assert.equal((await newest(anna)).text, 'Ben answered the website message of Visitor w1');
  add.call('k1', null, { given_by: mail('anna') }); tick(); fact('ben', 'Call outcome: Showed up', 'k1'); assert.equal((await newest(anna)).text, 'Ben finished the call with Caller k1');
}

// ---------- 3. Customers: a message, an interview, the cover ----------
{
  fresh();
  sql.exec("UPDATE candidates SET lead_email = 'anna@example.com' WHERE id = 'cust1'");
  tick(); add.support('s1', 'cust1', { created_at: iso() }); add.support('s2', 'cust2', { created_at: iso() });
  assert.deepEqual([await texts(anna), await texts(ben), await texts(olga)], [['Name of cust1 wrote a message'], [], []], 'a customer without a lead is nobody’s line');
  assert.deepEqual((await newest(anna)).open, { kind: 'support', id: 's1', who: '', customer: 'cust1' });
  away('anna', 'ben'); tick(); add.support('s3', 'cust1', { created_at: iso() });
  assert.deepEqual([(await texts(anna)).length, await texts(ben)], [2, ['Name of cust1 wrote a message']], 'who covers today hears it too');
  sql.exec('DELETE FROM staff_people');
  add.role('r1', 'cust1', {}, { decision: 'approved' }); put('applications', { id: 'app1', match_id: 'r1', status: 'submitted', notes: '', evidence_url: '', created_at: iso(), updated_at: iso(), recorded_by: mail('anna') });
  const news = (id, by, start, state = 'confirmed') => { tick(); put('application_updates', { id, application_id: 'app1', candidate_id: 'cust1', source: 'team', category: 'interview', received_at: iso(), added_by: by, created_at: iso(), meeting_json: start && JSON.stringify({ state, start }) }); };
  news('u1', mail('ben'), '2027-01-05T10:00');
  assert.deepEqual([(await newest(anna)).text, (await newest(anna)).open], ['Interview set: Analyst at Company r1 for Name of cust1, Tuesday 5 January', { kind: 'customer', id: 'cust1', job: 'r1' }]);
  news('u2', 'agent:desk', null); assert.equal((await newest(anna)).text, 'Interview set: Analyst at Company r1 for Name of cust1', 'no day is made up');
  const change = async (interview, text) => { tick(); await call(ben, '/api/staff/application-updates/u1/interview', { method: 'PUT', data: { interview } }); assert.equal((await newest(anna)).text, text); };
  await change({ state: 'confirmed', day: '2027-01-07', time: '11:00' }, 'Interview moved: Analyst at Company r1 for Name of cust1, Thursday 7 January');
  const same = lines(); await call(ben, '/api/staff/application-updates/u1/interview', { method: 'PUT', data: { interview: { state: 'confirmed', day: '2027-01-07', time: '11:00', place: 'Dublin' } } }); assert.equal(lines(), same, 'another place is no line');
  await change({ state: 'cancelled' }, 'Interview cancelled: Analyst at Company r1 for Name of cust1');
  const own = lines(); news('u3', mail('anna'), '2027-01-09T10:00'); assert.equal(lines(), own, 'what anna wrote down herself is no news for her');
  put('delegated_work', { id: 'r1', candidate_id: 'cust1', vacancy_key: 'k', vacancy_json: '{}', state: 'submitted', reason: '', permission_revision: 1, next_at: iso() }); tick(); put('job_mail_events', { work_id: 'r1', provider_id: 'p1', category: 'interview-cancelled', received_at: iso(), subject: 'Cancelled' });
  assert.equal((await newest(anna)).text, 'Interview cancelled: Analyst at Company r1 for Name of cust1');
  // Nothing but numbers is stored, and all of it goes with the account.
  assert(!JSON.stringify(many('SELECT * FROM staff_notices')).includes('Name of'), 'no name is stored a second time');
  assert(lines("candidate_id = 'cust1'") > 5);
  // The customer learns nothing of it.
  await call(person('cust1'), BELL, { status: 403 }); assert(!JSON.stringify(await call(person('cust1'), '/api/changes')).includes('fresh'));
  const seen = await call(olga, '/api/staff/customers/cust1').catch(() => ({})); assert(!JSON.stringify(seen).includes('notices'));
}

// ---------- 4. Who may see what ----------
{
  fresh();
  add.task('t1', { assignee_email: mail('bea') }); add.task('t2', { assignee_email: mail('bea') }); add.website('w1', 'v@example.com'); add.role('r1', 'cust1');
  await give(anna, [['website', 'w1', null, 'bea']]);
  for (const id of ['t1', 't2']) { tick(); await call(anna, `/api/staff/tasks/${id}/comments`, { data: { body: 'x' }, status: 201 }); }
  assert.equal((await bell(bea)).items.length, 3);
  assert.deepEqual([(await bell(bea)).writes, (await bell(ben)).writes], [false, true]);
  // The task is somebody else's now: the comment on it goes, that it was taken stays. A deleted task has no line at all.
  await give(anna, [['task', 't1', 'bea', 'ben']]);
  assert.deepEqual((await texts(bea)).sort(), ['Anna gave you the website message of Visitor w1', 'Anna took the task “Task t1” from you', 'Anna wrote a comment on the task “Task t2”']);
  sql.exec("DELETE FROM staff_tasks WHERE id = 't2'"); assert.equal((await bell(bea)).items.length, 2); assert.equal((await bell(bea)).fresh, 2, 'the number counts what can be seen');
  // An admin who gets the role "bookings" sees no customer any more. Their old lines of roles and messages are not shown.
  await give(anna, [['role', 'r1', null, 'ben']]); assert.equal((await bell(ben)).items.length, 2);
  await call(olga, '/api/staff/access', { method: 'PUT', data: { email: mail('ben'), enabled: true, role: 'bookings' } });
  assert.deepEqual([(await texts(ben)), (await call(ben, '/api/staff/changes')).fresh], [['Anna gave you the task “Task t1”'], 1]);
  // Somebody who leaves: the work goes to a colleague in one line, and the lines of the person who left are gone.
  await call(olga, '/api/staff/access', { method: 'PUT', data: { email: mail('ben'), enabled: true, role: 'admin' } });
  tick(); await call(olga, '/api/staff/access', { method: 'PUT', data: { email: mail('ben'), enabled: false, giveTo: mail('anna') } });
  assert.deepEqual([lines("email = 'ben@example.com'"), (await newest(anna)).text, (await newest(anna)).open], [0, 'Olga gave you the work of Ben, 2 pieces', { kind: 'work' }]);
  await call(ben, BELL, { status: 403 });
  await give(anna, [['website', 'w1', 'bea', 'ben']], { status: 422 });
  // Owners see how many alerts are open, admins do not.
  put('ops_alerts', { key: 'x', level: 'red', title: 'Something', detail: '', first_at: iso(), last_at: iso() });
  assert.deepEqual([(await bell(olga)).alerts, (await bell(anna)).alerts], [1, 0]);
}

// ---------- 5. Reading, 20 at a time, two windows ----------
{
  fresh();
  for (let n = 0; n < 45; n += 1) { add.task('t' + n); await give(anna, [['task', 't' + n, null, 'ben']]); }
  const first = await bell(ben); assert.deepEqual([first.items.length, first.fresh, first.items[0].text], [20, 45, 'Anna gave you the task “Task t44”']);
  assert(dbCalls <= 4, dbCalls + ' database calls for the bell');
  const second = await bell(ben, '?before=' + first.more), third = await bell(ben, '?before=' + second.more);
  assert.deepEqual([second.items.length, third.items.length, third.more, new Set([...first.items, ...second.items, ...third.items].map(({ id }) => id)).size], [20, 5, null, 45]);
  const read = (data, more) => call(ben, BELL + '/read', { data, ...more });
  assert.deepEqual(await read({ ids: [first.items[0].id] }), { fresh: 44 }); assert.deepEqual(await read({ ids: [first.items[0].id] }), { fresh: 44 }, 'read in a second window too: no harm');
  assert.equal((await call(ben, '/api/staff/changes')).fresh, 44);
  // "Mark all as read" means what was on the screen: a line that came since stays new.
  add.task('late'); await give(anna, [['task', 'late', null, 'ben']]);
  assert.deepEqual(await read({ all: first.items[0].id }), { fresh: 1 }); assert.deepEqual((await bell(ben)).items.map((item) => item.read).slice(0, 3), [false, true, true]);
  await call(anna, BELL + '/read', { data: { ids: [first.items[1].id] } }); // somebody else's line is not touched
  for (const data of [{}, { ids: [] }, { ids: ['1'] }, { ids: Array.from({ length: 101 }, (_, n) => n + 1) }, { all: 'x' }, { all: 1.5 }]) await read(data, { status: 422 });
  await call(ben, BELL + '?before=x', { status: 422 }); await call(ben, BELL + '/other', { status: 403 + (ben ? 1 : 0) }); await call(ben, BELL, { data: {}, status: 405 }); await call(ben, BELL + '/read', { status: 405 });
  // 99 is the most a bell shows, so counting stops at 100.
  sql.exec('BEGIN'); for (let n = 0; n < 5000; n += 1) put('staff_notices', { email: mail('ben'), kind: 'message', ref_kind: 'support', ref_id: 'gone', candidate_id: 'cust1', created_at: iso() }); sql.exec('COMMIT');
  const started = performance.now(); assert.equal((await bell(ben)).fresh, 100); assert(performance.now() - started < Number(process.env.SLOW || 1) * 300, 'the bell of 5,000 lines is slow');
}

// ---------- 6. News for the team ----------
{
  fresh();
  const write = (who, data, status = 201) => { tick(); return call(who, BELL + '/news', { data, status }); };
  assert.deepEqual(await write(olga, { title: 'Closed on Friday', text: 'We are back on Monday.', to: '' }), { saved: true, readers: 3 });
  for (const who of [anna, ben, bea]) { const line = await newest(who); assert.deepEqual([line.text, line.body, line.by, line.kind, 'open' in line], ['Closed on Friday', 'We are back on Monday.', mail('olga'), 'news', false]); }
  assert.deepEqual(await texts(olga), [], 'the writer has no line of it');
  assert.deepEqual(await write(anna, { title: 'Only for Ben', to: mail('ben') }), { saved: true, readers: 1 });
  assert.deepEqual([(await newest(ben)).text, (await newest(bea)).text], ['Only for Ben', 'Closed on Friday']);
  // Who has read it.
  await call(ben, BELL + '/read', { data: { ids: [(await bell(ben)).items[1].id] } });
  const { items } = await call(olga, BELL + '/news');
  assert.deepEqual(items.map(({ title, by, mine, readers }) => [title, by, mine, readers.map(({ email, read }) => [email, Boolean(read)])]), [['Only for Ben', mail('anna'), true, [[mail('ben'), false]]],
    ['Closed on Friday', mail('olga'), true, [[mail('anna'), false], [mail('bea'), false], [mail('ben'), true]]]]);
  assert.deepEqual((await call(anna, BELL + '/news')).items.map(({ mine }) => mine), [true, false], 'an admin takes back their own');
  // Taken back while it is being read: gone everywhere, and reading it late is no fault.
  const seen = (await newest(bea)).id;
  await call(anna, BELL + '/news/' + items[1].id, { method: 'DELETE', status: 404 });
  await call(olga, BELL + '/news/' + items[1].id, { method: 'DELETE', status: 204 });
  assert.deepEqual([await texts(bea), (await texts(ben)).length], [[], 1]); assert.deepEqual(await call(bea, BELL + '/read', { data: { ids: [seen] } }), { fresh: 0 });
  await call(olga, BELL + '/news/' + items[1].id, { method: 'DELETE', status: 404 });
  await call(olga, BELL + '/news/' + items[0].id, { method: 'DELETE', status: 204 }); assert.equal(lines(), 0, 'an owner takes back anybody’s');
  assert.deepEqual(many("SELECT action FROM staff_activity WHERE action LIKE 'News for the team%'").map(({ action }) => action), ['News for the team written', 'News for the team written', 'News for the team taken back', 'News for the team taken back']);
  assert(!many('SELECT details, subject_id FROM staff_activity').some((row) => JSON.stringify(row).includes('Friday')), 'the log holds no text of it');
  for (const data of [{ title: '' }, { title: 'x'.repeat(81) }, { title: 'x', text: 'x'.repeat(501) }, { title: 'x', to: 'nobody@example.com' }, { title: 'x', to: mail('olga') }]) await write(olga, data, 422);
  await write(olga, { title: 'x'.repeat(80), text: 'x'.repeat(500) });
  // The role "bookings" reads its line and writes none.
  await write(bea, { title: 'x' }, 403); await call(bea, BELL + '/news', { status: 403 }); await call(bea, BELL + '/news/1', { method: 'DELETE', status: 403 });
  // Older than 60 days goes in the daily run.
  sql.prepare('UPDATE staff_notices SET created_at = ? WHERE email IN (?, ?)').run(iso(24 * 61), '', mail('ben'));
  const { retentionRun } = await inner(['retentionRun']);
  await retentionRun(env, new Date(clock).toISOString()); assert.deepEqual(many('SELECT email FROM staff_notices ORDER BY email').map(({ email }) => email), [mail('anna'), mail('bea')]);
}

// ---------- 7. Somebody with "Applications" ----------
{
  fresh();
  put('booking_access', { email: mail('ava'), enabled: 1, role: 'bookings', access: 'applications', updated_at: iso(900) });
  const ava = person('ava'), told = async () => (await bell(ava)).items.map(({ text, open }) => [text, open]);
  for (const id of ['r1', 'r2', 'r3']) add.role(id, 'cust1', { state: 'ready-to-apply' }, { decision: 'approved' });
  add.task('t1', { candidate_id: 'cust1' }); add.task('t2', { candidate_id: 'cust1' });
  await give(anna, [['role', 'r1', null, 'ava']]);
  assert.deepEqual(await told(), [['Anna gave you Analyst at Company r1 for Name of cust1', { kind: 'role', id: 'r1', who: '', customer: null }]], 'her role by name, and no way to the customer');
  assert.equal((await call(ava, '/api/staff/changes')).fresh, 1, 'the number on the button too');
  await give(anna, [['role', 'r2', null, 'ava'], ['role', 'r3', null, 'ava']]); await give(anna, [['task', 't1', null, 'ava'], ['task', 't2', null, 'ava']]);
  assert.deepEqual((await told()).slice(0, 2), [['Anna gave you 2 tasks', { kind: 'work' }], ['Anna gave you 2 roles of Name of cust1', { kind: 'work' }]], 'of whom the tasks are stays out');
  assert(dbCalls <= 5, dbCalls + ' database calls for the bell');
  // Back to a decision the role is not hers to see. The line waits, and "Mark all as read" does not reach what was not on the screen.
  sql.exec("UPDATE applydesk_queue SET state = 'ready-to-decide' WHERE match_id = 'r1'");
  const seen = await bell(ava); assert.deepEqual([seen.items.length, seen.fresh], [2, 2]);
  await call(ava, BELL + '/read', { data: { all: seen.items[0].id } });
  sql.exec("UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = 'r1'");
  assert.deepEqual((await bell(ava)).items.map(({ read }) => read), [true, true, false]);
  // Taken away again: she hears that, and no line names the customer or the role any more.
  await give(anna, [['role', 'r1', 'ava', 'ben']]); assert.deepEqual((await told())[0], ['Anna took a role from you', { kind: 'work' }]);
  await give(anna, [['role', 'r2', 'ava', 'ben'], ['role', 'r3', 'ava', 'ben']]);
  assert.deepEqual((await told()).slice(0, 2), [['Anna took 2 roles from you', { kind: 'work' }], ['Anna took a role from you', { kind: 'work' }]]);
  assert.doesNotMatch(JSON.stringify(await bell(ava)), /Name of|cust1|Company/);
  // What she was told as an admin or with Bookings: the lead of a customer, their messages and interviews, a visitor.
  for (const [kind, ref_kind, ref_id] of [['given', 'customer', 'cust1'], ['message', 'support', 's1'], ['interview', 'confirmed', 'a1'], ['given', 'website', 'w1'], ['given', 'support', 's1'], ['given', 'chat', 'c1'], ['given', 'call', 'k1']])
    { tick(); put('staff_notices', { email: mail('ava'), kind, ref_kind, ref_id, candidate_id: 'cust1', by_email: mail('anna'), created_at: iso() }); }
  assert.doesNotMatch(JSON.stringify(await bell(ava)), /Name of|cust1|message|WhatsApp|call|Interview|lead/); assert.equal((await bell(ava)).items.length, 4);
  // An admin a moment ago: "Ben finished 3 tasks of ..." names nobody any more. The same for Bookings.
  put('staff_notices', { email: mail('ben'), kind: 'given', ref_kind: 'task', candidate_id: 'cust1', many: 2, by_email: mail('anna'), created_at: iso() });
  assert.match(JSON.stringify(await texts(ben)), /2 tasks of Name of cust1/);
  await call(olga, '/api/staff/access', { method: 'PUT', data: { email: mail('ben'), enabled: true, role: 'bookings' } }); assert.doesNotMatch(JSON.stringify(await bell(ben)), /Name of|cust1/);
  // Somebody who left and comes back starts with an empty bell, also when something was written about their old work meanwhile.
  await call(olga, '/api/staff/access', { method: 'PUT', data: { email: mail('ben'), enabled: false } });
  add.task('t9', { assignee_email: mail('anna'), given_by: mail('ben') }); tick(); fact('anna', 'Task moved to Done', 't9'); assert.equal(lines("email = 'ben@example.com'"), 1);
  await call(olga, '/api/staff/access', { method: 'PUT', data: { email: mail('ben'), enabled: true, role: 'admin' } }); assert.deepEqual(await texts(ben), []);
  // The version of the site before this one gives a role without its number in the log: the line opens My work, never a role that is not there.
  tick(); fact('anna', 'Roles given to a teammate', 'cust1', 'cust1', { roles: 1, from: [null], to: [mail('ben')] });
  assert.deepEqual([(await newest(ben)).text, (await newest(ben)).open], ['Anna gave you a role of Name of cust1', { kind: 'work' }]);
}
console.log('check-notices passed');
