import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// The board of the assigned work (server/team-work.mjs, migration 0054): each card stands where its record stands, the counts are right for
// thousands of rows, who gave and who finished is kept, and nobody sees more than in My work.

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
const BOARD = '/api/staff/work/board';
const at = (board, name) => board.columns[name].items.map((item) => item.kind + ' ' + item.id).sort();
const total = (board, name) => Object.values(board.columns[name].kinds).reduce((sum, [n]) => sum + n, 0);
const board = (cookie, query = '', status = 200) => call(cookie, BOARD + (query ? '?' + query : ''), { status });
const move = (cookie, id, status, more = {}) => { const { updated_at: updatedAt } = one('SELECT updated_at FROM staff_tasks WHERE id = ?', id); clock += 1000; return call(cookie, '/api/staff/tasks/' + id, { method: 'PATCH', data: { status, updatedAt }, ...more }); };

// ---------- 1. Where each card stands ----------
{
  fresh();
  sql.exec("UPDATE candidates SET lead_email = 'anna@example.com' WHERE id = 'cust1'");
  add.role('free', 'cust1'); add.role('held', 'cust1', { taken_by: 'ben@example.com', taken_at: iso(0.1) }); add.role('person', 'cust1', { state: 'needs-person', reason: 'captcha' });
  add.role('asked', 'cust1', { state: 'waiting-customer', state_at: iso(300) }); add.role('sent', 'cust1', { state: 'applied' }, { decision: 'approved' });
  put('applications', { id: 'app-sent', match_id: 'sent', status: 'submitted', notes: '', evidence_url: '', created_at: iso(1), updated_at: iso(1), recorded_by: 'ben@example.com' });
  add.role('over', 'cust2', {}, { closed_at: iso(3) });
  add.support('s1', 'cust1'); add.support('s2', 'cust1', { reply: 'Yes', replied_at: iso(1) }); put('support_replies', { message_id: 's2', reply: 'Yes', actor_email: 'anna@example.com', created_at: iso(1) });
  add.website('w1', 'x@example.com'); add.website('w2', 'y@example.com', { workflow_status: 'replied', replied_at: iso(2), replied_by: 'bea@example.com' });
  add.call('k1', 'cust1', { starts_at: iso(3) }); add.call('k2', 'cust1', { starts_at: iso(30), status: 'done', done_at: iso(1), done_by: 'anna@example.com' });
  add.chat('c1'); add.chat('c2', { state: 'human', assigned_to: 'bea@example.com' });
  add.task('t1', { due_on: days(-1), assignee_email: 'ben@example.com' }); add.task('t2', { status: 'doing' }); add.task('t3', { status: 'waiting' }); add.task('t4', { status: 'done', done_at: iso(1), assignee_email: 'anna@example.com', done_by: 'ben@example.com' });
  add.followUp('f1', 'cust1', days(0)); add.draft('d1', 'cust1'); add.service('cust1', 'cv');
  const everything = await board(olga, 'person=all');
  assert.deepEqual(at(everything, 'todo'), ['call k1', 'chat c1', 'draft d1', 'follow-up f1', 'role free', 'support s1', 'task t1', 'website w1']);
  assert.deepEqual(at(everything, 'doing'), ['chat c2', 'role held', 'service cust1:cv', 'task t2']);
  assert.deepEqual(at(everything, 'waiting'), ['role asked', 'role person', 'task t3']);
  assert.deepEqual(at(everything, 'done'), ['call k2', 'role sent', 'support s2', 'task t4', 'website w2']);
  assert.equal(everything.stopped, 1, 'the role that is over has no card and is counted');
  assert(everything.columns.waiting.items.every((item) => item.id !== 'asked' || (item.when === 'later' && item.due === null)), 'what waits for the customer is not late');
  assert.deepEqual(everything.columns.todo.kinds.task, [1, 1], 'a late task is counted as late');
  assert(dbCalls <= 6, 'the board asks the database ' + dbCalls + ' times');
  // The done column belongs to who finished it, the others to who has it.
  assert.deepEqual(at(await board(ben), 'done'), ['role sent', 'task t4']);
  assert.deepEqual(at(await board(ben), 'doing'), ['role held'], 'a role in my hands is on my board');
  assert.deepEqual(at(await board(olga, 'person=ben%40example.com'), 'todo'), ['task t1']);
  assert.deepEqual(at(await board(olga, 'person=none'), 'todo'), ['chat c1', 'website w1']);
  assert.deepEqual(at(await board(olga, 'person=none'), 'done'), []);
  assert.deepEqual(at(await board(olga, 'person=all&kind=task,call'), 'todo'), ['call k1', 'task t1']);
  // A record that goes back takes its card back: nothing else has to be changed.
  sql.exec("DELETE FROM applications WHERE id = 'app-sent'"); sql.exec("UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = 'sent'");
  const back = await board(olga, 'person=all&kind=role');
  assert(at(back, 'todo').includes('role sent') && !at(back, 'done').length, 'a role whose application is taken back is to do again');
  // A customer who is being deleted has no card.
  put('service_deletion_requests', { candidate_id: 'cust1', requested_at: iso(1) });
  assert.deepEqual(at(await board(olga, 'person=all'), 'todo').filter((name) => /^(role|follow|draft|service)/.test(name)), []);
  assert.deepEqual(at(await board(olga, 'person=all&done=30'), 'done').filter((name) => /^(role|support|call)/.test(name)), []);
}

// ---------- 2. Who may see what ----------
{
  fresh();
  sql.exec("UPDATE candidates SET lead_email = 'anna@example.com'");
  add.role('r1', 'cust1'); add.website('w1', 'cust1@example.com'); add.website('w2', 'x@example.com', { assignee_email: 'bea@example.com' }); add.task('t1', { assignee_email: 'bea@example.com', candidate_id: 'cust1' }); add.task('t2', { assignee_email: 'anna@example.com' });
  const hers = await board(bea);
  assert.deepEqual([at(hers, 'todo'), hers.kinds, hers.people], [['task t1', 'website w2'], ['website', 'chat', 'task'], []]);
  assert(hers.columns.todo.items.every((item) => item.customer === null && !('lead' in item)), '"bookings" learns nothing about a customer or a lead');
  for (const query of ['person=all', 'person=none', 'person=anna%40example.com', 'by=me']) await board(bea, query, 403);
  for (const query of ['kind=other', 'done=90', 'by=anna']) await board(olga, query, 422);
  await board(olga, 'person=nobody%40example.com', 404);
  await board(person('cust1'), '', 403); await board('', '', 401);
  await call(olga, BOARD, { method: 'POST', data: {}, status: 405 });
  // Somebody who is away: the work is on the board of who covers.
  away('anna', 'ben');
  assert.deepEqual(at(await board(ben), 'todo'), ['role r1', 'task t2', 'website w1']);
  assert.deepEqual(at(await board(anna), 'todo'), []);
}

// ---------- 3. Given by me ----------
{
  fresh();
  add.role('r1', 'cust1'); add.role('r2', 'cust1'); add.task('t1'); add.support('s1', 'cust1');
  const give = (cookie, to, ...items) => call(cookie, '/api/staff/work/assign', { data: { items: items.map(([kind, id, was = null, more = {}]) => ({ kind, id, was, to, ...more })) } });
  const { undo } = await give(olga, 'ben@example.com', ['role', 'r1'], ['task', 't1'], ['support', 's1']);
  assert.deepEqual(at(await board(olga, 'person=all&by=me'), 'todo'), ['role r1', 'support s1', 'task t1']);
  assert.deepEqual(at(await board(anna, 'person=all&by=me'), 'todo'), []);
  assert((await board(ben)).columns.todo.items.every((item) => item.given === 'olga@example.com'));
  // A new day is no giving, giving on is one, and Undo says again who gave it first.
  await call(anna, '/api/staff/work/assign', { data: { items: [{ kind: 'role', id: 'r1', was: 'ben@example.com', to: 'ben@example.com', due: days(3) }] } });
  assert.equal(one("SELECT given_by FROM applydesk_queue WHERE match_id = 'r1'").given_by, 'olga@example.com');
  const on = await give(anna, 'olga@example.com', ['role', 'r1', 'ben@example.com']);
  assert.equal(one("SELECT given_by FROM applydesk_queue WHERE match_id = 'r1'").given_by, 'anna@example.com');
  await call(anna, '/api/staff/work/assign', { data: { items: on.undo } });
  assert.deepEqual(one("SELECT given_by, assignee_email FROM applydesk_queue WHERE match_id = 'r1'"), { given_by: 'olga@example.com', assignee_email: 'ben@example.com' });
  // Taken by oneself is not given to somebody.
  await give(olga, 'olga@example.com', ['role', 'r2']);
  assert(!at(await board(olga, 'person=all&by=me'), 'todo').includes('role r2'));
  await call(olga, '/api/staff/work/assign', { data: { items: undo.filter(({ kind }) => kind === 'support') } });
  assert.equal(one("SELECT given_by FROM support_messages WHERE id = 's1'").given_by, null, 'given back: nobody gave it');
}

// ---------- 4. A follow-up that is ticked, and a call ----------
{
  fresh();
  add.followUp('f1', 'cust1', days(-1));
  const save = async (followUpOn) => { const { updated_at: previousUpdatedAt } = one("SELECT updated_at FROM applications WHERE id = 'f1'"); clock += 1000; return call(anna, '/api/staff/applications/f1', { method: 'PATCH', data: { status: 'submitted', followUpOn, previousUpdatedAt } }); };
  await save(days(1));
  assert.deepEqual(at(await board(olga, 'person=all'), 'done'), [], 'tomorrow is only later');
  await save(days(-1)); await save(days(7));
  const done = (await board(anna)).columns.done.items;
  assert.deepEqual(done.map(({ kind, doneBy }) => [kind, doneBy]), [['follow-up', 'anna@example.com']]);
  await save(days(-1));
  assert.deepEqual([at(await board(anna), 'done'), at(await board(olga, 'person=all'), 'todo')], [[], ['follow-up f1']], 'Undo takes the tick back');
  add.call('k1', 'cust1', { starts_at: iso(2) });
  await call(ben, '/api/staff/intro-calls/k1', { method: 'PATCH', data: { status: 'no_show' } });
  assert.deepEqual(at(await board(ben), 'done'), ['call k1']);
}

// ---------- 5. Who finished a task, and the same card moved by two people ----------
{
  fresh();
  add.task('t1', { assignee_email: 'anna@example.com', candidate_id: 'cust1' });
  const kept = () => one("SELECT status, done_by, done_at IS NOT NULL AS done FROM staff_tasks WHERE id = 't1'");
  const saved = await move(ben, 't1', 'done');
  assert.deepEqual([kept(), saved.doneBy], [{ status: 'done', done_by: 'ben@example.com', done: 1 }, 'ben@example.com']);
  assert.deepEqual([at(await board(ben), 'done'), at(await board(anna), 'done')], [['task t1'], []], 'done belongs to who did it');
  await move(anna, 't1', 'done');
  assert.equal(kept().done_by, 'ben@example.com', 'saved again as done, it stays with who did it');
  await move(anna, 't1', 'doing');
  assert.deepEqual(kept(), { status: 'doing', done_by: null, done: 0 });
  const story = await call(olga, '/api/staff/candidates/cust1/timeline?topic=team');
  assert(!story.entries.some(({ title }) => title.startsWith('Task done')), 'not done any more');
  // Two people move the same card: the second one hears of it.
  const { updated_at: updatedAt } = one("SELECT updated_at FROM staff_tasks WHERE id = 't1'");
  clock += 1000;
  await call(anna, '/api/staff/tasks/t1', { method: 'PATCH', data: { status: 'waiting', updatedAt } });
  await call(ben, '/api/staff/tasks/t1', { method: 'PATCH', data: { status: 'todo', updatedAt }, status: 409 });
  assert.equal(kept().status, 'waiting');
  const made = await call(anna, '/api/staff/tasks', { status: 201, data: { title: 'Already done', status: 'done' } });
  assert.equal(made.doneBy, 'anna@example.com');
}

// ---------- 6. What happened with one piece ----------
{
  fresh();
  const told = async (cookie, kind, id, status = 200) => { const answer = await call(cookie, '/api/staff/work/history?' + new URLSearchParams({ kind, id }), { status }); return answer.entries?.map(({ title, who }) => title + (who ? ' (' + who + ')' : '')); };
  const give = (cookie, items) => { clock += 60000; return call(cookie, '/api/staff/work/assign', { data: { items } }); };
  add.task('t1', { due_on: days(1) });
  await give(olga, [{ kind: 'task', id: 't1', to: 'ben@example.com' }]);
  await give(olga, [{ kind: 'task', id: 't1', was: 'ben@example.com', to: 'ben@example.com', due: days(3) }]);
  await move(ben, 't1', 'doing');
  clock += 1000; await call(ben, '/api/staff/tasks/t1/comments', { status: 201, data: { body: 'Half of it is ready.' } });
  await move(ben, 't1', 'done');
  assert.deepEqual(await told(ben, 'task', 't1'), ['Task made (Olga)', 'Given to Ben (Olga)', 'Now due 1 January 2027 (Olga)', 'Moved to Doing (Ben)', 'Comment (Ben)', 'Done (Ben)']);
  add.task('t2');
  { const { updated_at: updatedAt } = one("SELECT updated_at FROM staff_tasks WHERE id = 't2'"); clock += 1000; await call(anna, '/api/staff/tasks/t2', { method: 'PATCH', data: { title: 'Another name', assignee: 'bea@example.com', dueOn: days(2), updatedAt } }); }
  assert.deepEqual((await told(bea, 'task', 't2')).at(-1), 'Given to Bea, due 31 December 2026. Title changed (Anna)');
  // With the right to see only what is their own.
  assert.match((await call(bea, '/api/staff/work/history?kind=task&id=t1', { status: 404 })).error, /not found/);
  add.support('s1', 'cust1'); add.call('k1', 'cust1', { starts_at: iso(2) }); add.website('w1', 'x@example.com'); add.chat('c1'); add.draft('d1', 'cust1'); add.service('cust1', 'cv');
  await give(anna, [{ kind: 'support', id: 's1', to: 'ben@example.com' }, { kind: 'call', id: 'k1', to: 'ben@example.com' }, { kind: 'website', id: 'w1', to: 'bea@example.com' }]);
  clock += 1000; await call(ben, '/api/staff/intro-calls/k1', { method: 'PATCH', data: { status: 'done' } });
  assert.deepEqual(await told(ben, 'support', 's1'), ['Message from the customer', 'Given to Ben (Anna)']);
  assert.deepEqual((await told(ben, 'call', 'k1')).sort(), ['Call booked', 'Given to Ben (Anna)', 'Showed up (Ben)', 'The call began'].sort());
  assert.deepEqual(await told(bea, 'website', 'w1'), ['Message came', 'Given to Bea (Anna)']);
  assert.deepEqual([(await told(bea, 'chat', 'c1')).length, (await told(ben, 'draft', 'd1')).length, (await told(ben, 'service', 'cust1:cv')).length], [1, 1, 1]);
  put('service_deletion_requests', { candidate_id: 'cust2', requested_at: iso(1) }); add.service('cust2', 'cv');
  await told(ben, 'service', 'cust1:cv'); await told(ben, 'service', 'cust2:cv', 404); // only of who is leaving
  for (const [kind, id] of [['support', 's1'], ['call', 'k1'], ['draft', 'd1'], ['service', 'cust1:cv']]) await told(bea, kind, id, 403);
  for (const kind of ['task', 'support', 'website', 'call', 'chat', 'draft', 'service']) await told(olga, kind, 'gone', 404);
  for (const [kind, id] of [['role', 'r1'], ['nothing', 'x'], ['task', '']]) await told(olga, kind, id, 422);
  // Many roles given at once are a few lines, and each role finds its own.
  sql.exec('BEGIN');
  for (let n = 0; n < 100; n += 1) add.role('6d1f2c3b-0000-4000-8000-' + String(n).padStart(12, '0'), 'cust1');
  sql.exec('COMMIT');
  const ids = many('SELECT match_id AS id FROM applydesk_queue').map(({ id }) => id);
  await give(olga, ids.map((id) => ({ kind: 'role', id, to: 'ben@example.com', due: days(4) })));
  const lines = many("SELECT details FROM staff_activity WHERE action = 'Roles given to a teammate'");
  assert(lines.length === 3 && lines.every(({ details }) => details.length < 4000), 'the numbers of 100 roles are three lines');
  for (const id of [ids[0], ids[57], ids[99]]) {
    const role = await call(ben, '/api/staff/roles/' + id + '/timeline');
    assert(role.entries.some(({ title, who }) => title === 'Given to Ben, due 2 January 2027' && who === 'olga@example.com'), 'the role says when it was given');
  }
  const whole = await call(ben, '/api/staff/candidates/cust1/timeline?topic=applications');
  assert(whole.entries.some(({ title }) => title === '40 roles: Given to Ben, due 2 January 2027'));
}

// ---------- 7. The status of several tasks in one save ----------
{
  fresh();
  const put_ = (cookie, items, status = 200) => { clock += 1000; return call(cookie, '/api/staff/work/status', { status, data: { items } }); };
  const now_ = () => Object.fromEntries(many('SELECT id, status, done_by FROM staff_tasks ORDER BY id').map(({ id, status, done_by: by }) => [id, status + (by ? ' ' + by.split('@')[0] : '')]));
  const version = (id) => one('SELECT updated_at AS v FROM staff_tasks WHERE id = ?', id)?.v || '';
  const of = (to, ...ids) => ids.map((id) => ({ id, was: version(id), to }));
  add.task('t1', { assignee_email: 'ben@example.com' }); add.task('t2', { candidate_id: 'cust1' }); add.task('t3', { assignee_email: 'bea@example.com' }); add.task('t4', { status: 'done', done_at: iso(5), done_by: 'ben@example.com', updated_at: iso(5) });
  const first = await put_(anna, [...of('done', 't1', 't2'), ...of('doing', 't3', 't4')]);
  assert.deepEqual([first.changed.length, first.refused, now_()], [4, [], { t1: 'done anna', t2: 'done anna', t3: 'doing', t4: 'doing' }]);
  assert.deepEqual(many("SELECT action, COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Task moved to%' GROUP BY action ORDER BY action").map(({ action, n }) => action + ' ' + n), ['Task moved to Done 2', 'Task moved to In progress 2']);
  const back = await put_(anna, first.undo);
  assert.deepEqual([back.changed.length, now_()], [4, { t1: 'todo', t2: 'todo', t3: 'todo', t4: 'done ben' }], 'Undo: what Ben had done is his again');
  assert.equal(one("SELECT done_at AS at FROM staff_tasks WHERE id = 't4'").at < iso(4), true, 'and was done when he did it');
  // Two people at once: the second one changes nothing and hears of it. What nobody changed meanwhile is saved.
  const seen = of('waiting', 't1', 't2');
  await put_(ben, of('doing', 't1'));
  const second = await put_(anna, seen);
  assert.deepEqual([second.changed.map(({ id }) => id), second.refused.map(({ id, why }) => [id, why]), now_().t1], [['t2'], [['t1', 'A colleague changed this task a moment ago.']], 'doing']);
  assert.deepEqual((await put_(anna, of('waiting', 't2'))).undo, [], 'where it stands already, nothing is saved');
  // Dismissed: closed, counted for nobody, said in the history, and Undo opens it again.
  add.task('t5', { assignee_email: 'ben@example.com', status: 'doing' });
  const gone = await put_(anna, of('dismissed', 't5')), story = JSON.stringify(await call(anna, '/api/staff/work/history?kind=task&id=t5'));
  assert.deepEqual([gone.changed.length, now_().t5, story.includes('Dismissed')], [1, 'done', true]);
  await put_(anna, gone.undo);
  assert.equal(now_().t5, 'doing', 'Undo opens a dismissed task as it was');
  await put_(bea, of('dismissed', 't5'), 404);
  sql.exec("DELETE FROM staff_tasks WHERE id = 't5'");
  // Only what is their own for "bookings".
  const hers = await put_(bea, [...of('done', 't3'), ...of('done', 't1')]);
  assert.deepEqual([hers.changed.map(({ id }) => id), hers.refused.map(({ why }) => why), now_().t3, now_().t1], [['t3'], ['This was not found.'], 'done bea', 'doing']);
  await put_(bea, of('done', 't1'), 404);
  for (const items of [[], [{ id: 't1', was: 'x', to: 'gone' }], [{ id: 't1', to: 'done' }], [...of('done', 't1'), ...of('todo', 't1')], Array.from({ length: 501 }, (_, n) => ({ id: 't' + n, was: 'x', to: 'done' }))]) await put_(anna, items, 422);
  sql.exec('BEGIN'); for (let n = 0; n < 500; n += 1) add.task('m' + n); sql.exec('COMMIT');
  const large = await put_(olga, many("SELECT id, updated_at AS was FROM staff_tasks WHERE id LIKE 'm%'").map((row) => ({ ...row, to: 'done' })));
  assert(large.changed.length === 500 && dbCalls <= 5, dbCalls + ' database calls for 500 tasks');
}

// ---------- 7b. The animal of a teammate ----------
{
  fresh();
  const mine_ = (cookie, animal, status = 200, more = {}) => call(cookie, '/api/staff/work/animal', { method: 'PUT', status, data: { animal, ...more } }), all_ = async () => (await call(ben, '/api/session')).user.animals;
  await mine_(bea, 'owl'); await mine_(anna, 'fox'); await mine_(anna, 'panda');
  assert.deepEqual(await all_(), { 'anna@example.com': 'panda', 'bea@example.com': 'owl' });
  await mine_(anna, null);
  assert.deepEqual(await all_(), { 'bea@example.com': 'owl' }, 'back to letters');
  for (const [animal, more] of [['dragon', {}], ['', {}], ['cat', { email: 'ben@example.com' }]]) await mine_(anna, animal, 422, more);
}

// ---------- 8. 1,000 open pieces and 5,000 done ----------
{
  fresh();
  sql.exec('BEGIN');
  for (let n = 0; n < 1000; n += 1) n % 2 ? add.role('r' + n, n % 3 ? 'cust1' : 'cust2') : add.task('t' + n, { due_on: n < 100 ? days(-2) : null, assignee_email: 'ben@example.com' });
  for (let n = 0; n < 5000; n += 1) add.task('d' + n, { status: 'done', done_at: iso(n / 10), done_by: 'ben@example.com', assignee_email: 'ben@example.com' });
  sql.exec('COMMIT');
  const started = performance.now(), big = await board(olga, 'person=all&done=30');
  assert(performance.now() - started < Number(process.env.SLOW || 1) * 1500, 'the board of 6,000 pieces is slow');
  assert.deepEqual([total(big, 'todo'), total(big, 'done'), big.columns.todo.items.length, big.columns.done.items.length], [1000, 5000, 60, 60]);
  assert(big.columns.todo.items.slice(0, 50).every((item) => item.when === 'late'), 'the late ones come first');
  assert(JSON.stringify(big).length < 90000, 'the answer is small');
  assert(dbCalls <= 6, dbCalls + ' database calls');
}

// ---------- 9. Somebody with "Applications" ----------
{
  fresh();
  for (const name of ['ava', 'abe']) put('booking_access', { email: name + '@example.com', enabled: 1, role: 'bookings', access: 'applications', updated_at: iso(900) });
  const [ava, abe] = ['ava', 'abe'].map(person), to = (id, email, more = {}) => ({ items: [{ kind: 'role', id, to: email && email + '@example.com', ...more }] });
  sql.exec("UPDATE candidates SET lead_email = 'anna@example.com' WHERE id = 'cust1'");
  const ready = { state: 'ready-to-apply', assignee_email: 'ava@example.com' }, approved = { decision: 'approved' };
  add.role('r1', 'cust1', ready, approved); add.role('r2', 'cust1', { ...ready, state: 'needs-person', reason: 'captcha' }, approved); add.role('r3', 'cust1', { ...ready, taken_by: 'ava@example.com', taken_at: iso(0.1) }, approved);
  add.role('open1', 'cust1', { assignee_email: 'ava@example.com' }); add.role('open2', 'cust2', { assignee_email: 'ava@example.com' }); add.role('lead', 'cust1', { state: 'ready-to-apply' }, approved); add.role('sent', 'cust1', { ...ready, state: 'applied' }, approved);
  put('applications', { id: 'app-sent', match_id: 'sent', status: 'submitted', notes: '', evidence_url: '', created_at: iso(1), updated_at: iso(1), recorded_by: 'ava@example.com' });
  add.task('t1', { assignee_email: 'ava@example.com', candidate_id: 'cust1', contact_email: 'cust1@example.com', given_by: 'anna@example.com' }); add.support('s1', 'cust1'); add.website('w1', 'x@example.com');
  const hers = await board(ava);
  assert.deepEqual([at(hers, 'todo'), at(hers, 'doing'), at(hers, 'waiting'), at(hers, 'done'), hers.kinds, hers.stopped], [['role r1', 'task t1'], ['role r3'], ['role r2'], ['role sent'], ['role', 'task'], 0], 'the roles to apply for, and none that waits for a decision');
  assert.deepEqual(hers.columns.todo.items.map(({ kind, customer, lead }) => [kind, customer?.name ?? null, lead]).sort(), [['role', 'Name of cust1', undefined], ['task', null, undefined]]);
  for (const query of ['person=all', 'person=none', 'person=anna%40example.com', 'by=me']) await board(ava, query, 403);
  // Until somebody decided, both are where My work has them: with the lead, and on the shared list.
  const cardOf = (answer, id) => Object.values(answer.columns).flatMap(({ items }) => items).find((item) => item.id === id);
  assert.deepEqual([cardOf(await board(olga, 'person=all'), 'open1').person, cardOf(await board(olga, 'person=all'), 'open2').person, at(await board(olga, 'person=none'), 'todo').includes('role open2')], ['anna@example.com', null, true]);
  assert(at(await board(anna), 'todo').includes('role open1')); assert(!at(await board(olga, 'person=ava%40example.com'), 'todo').includes('role open1'));
  // Such a role is not given to her, by hand or by sharing out.
  add.role('open3', 'cust2');
  const no = await call(olga, '/api/staff/work/assign', { data: to('open3', 'ava') });
  assert.deepEqual([no.changed, no.refused.map(({ why }) => why)], [[], ['Somebody has to decide on this role first.']]);
  assert.equal((await call(olga, '/api/staff/work/assign', { data: to('open3', 'ben') })).changed.length, 1);
  const share = (people, more = {}) => call(olga, '/api/staff/work/share', { data: { what: 'roles', from: ['open2', 'open3'], people: people.map((name) => name + '@example.com'), ...more } });
  sql.exec("UPDATE applydesk_queue SET assignee_email = NULL WHERE match_id IN ('open2', 'open3')"); add.role('go', 'cust2', { state: 'ready-to-apply' }, approved);
  const alone = await share(['ava'], { from: ['open2', 'open3', 'go'] });
  assert.deepEqual([alone.people.map(({ gets }) => gets), alone.left, alone.why], [[1], 2, ['2 roles wait for a decision of an owner or an admin']]);
  const both = await share(['ava', 'ben'], { from: ['open2', 'open3', 'go'] }), done = await share(['ava', 'ben'], { from: ['open2', 'open3', 'go'], preview: false, plan: both.plan });
  assert.deepEqual([both.left, done.refused, many("SELECT match_id AS id, assignee_email AS own FROM applydesk_queue WHERE match_id IN ('open2', 'open3') ORDER BY 1").map(({ own }) => own)], [0, [], ['ben@example.com', 'ben@example.com']]);
  // Anna is away. Abe was to cover for her as an admin and may only apply now: what waits for a decision may not vanish with him.
  add.role('annas', 'cust2', { assignee_email: 'anna@example.com' }); away('anna', 'abe');
  assert.deepEqual([cardOf(await board(olga, 'person=all'), 'annas').person, (await call(olga, '/api/staff/work?person=shared')).items.some(({ id }) => id === 'annas'), (await board(abe)).columns.todo.items.length], [null, true, 0]);
}

// ---------- 10. Undo after a colleague chose another day ----------
{
  fresh();
  add.role('r1', 'cust1');
  const give = (cookie, items) => { clock += 1000; return call(cookie, '/api/staff/work/assign', { data: { items } }); }, day = () => one("SELECT due_on AS due FROM applydesk_queue WHERE match_id = 'r1'").due;
  const first = await give(anna, [{ kind: 'role', id: 'r1', was: null, to: 'ben@example.com', due: days(1) }]);
  await give(olga, [{ kind: 'role', id: 'r1', was: 'ben@example.com', to: 'ben@example.com', due: days(3) }]);
  const late = await give(anna, first.undo);
  assert.deepEqual([late.changed, late.refused.map(({ why }) => why), day()], [[], ['A colleague chose another day a moment ago.'], days(3)], 'what Olga chose stays');
}
console.log('check-work-board passed');
