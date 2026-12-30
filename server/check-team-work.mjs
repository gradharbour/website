import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Who does what (server/team-work.mjs, migration 0049): every open item is with one person or on the shared list, whatever changes.

const migrations = new URL('../drizzle/', import.meta.url);
const files = await Promise.all((await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort().map((name) => readFile(new URL(name, migrations), 'utf8')));
// The Worker with a few of its own functions to be seen from here.
const built = await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8'), wrote = (text) => text.replace('export default createWorker(',
  'export const __probe = { applydeskIsBoard, connectionBoardHost, agentUrlKey, workDays, workDue, workMorning, workRenderMorning, workNeedsDigest, crmJobLabel, applydeskFollowUps, applydeskReminders, applydeskOwnerTask, applydeskNotifyNeedsPerson, crmRenderTaskMail, applydeskQueueRow: (db, id) => stmt(db, "SELECT * FROM applydesk_queue WHERE match_id = ?", id).first() };\nexport default createWorker(');
async function load(text) {
  const probe = new URL('../dist/server/_team-work-probe-' + randomBytes(4).toString('hex') + '.mjs', import.meta.url);
  await writeFile(probe, text);
  return import(probe.href).finally(() => unlink(probe));
}
const { __probe: made, default: worker } = await load(wrote(built));

// ---------- A small copy of the site ----------
let sql, remote = null, dbCalls = 0, dbRows = 0; // remote: the database of the real D1 engine on this PC, when the last part has one
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { return (await this.all()).results[0] || null; }
  async all() { if (remote) return (await DB.batch([this]))[0]; dbCalls += 1; return this.read(); }
  async run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  dbCalls += 1;
  if (remote) {
    const answers = await remote.batch(queries.map(({ query, args }) => remote.prepare(query).bind(...args)));
    dbRows += answers.reduce((sum, { meta }) => sum + meta.rows_read, 0);
    return answers;
  }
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
  dbCalls = 0; dbRows = 0;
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

// ---------- A plain link is read without parsing it: the answers stay the same ----------
{
  const board = (link) => { try { return made.connectionBoardHost(new URL(link).hostname.toLowerCase()); } catch { return false; } };
  const key = (link) => { let url; try { url = new URL(link); } catch { return ''; } for (const name of [...url.searchParams.keys()]) if (/^utm_/.test(name)) url.searchParams.delete(name); if (!/^#[!/]/.test(url.hash)) url.hash = '';
    url.searchParams.sort(); url.hostname = url.hostname.replace(/^www\./, ''); url.pathname = url.pathname.replace(/\/+$/, ''); return url.href.toLowerCase(); };
  for (const host of ['www.LinkedIn.com', 'ie.indeed.com', 'glassdoor.top', 'linkedin.com.evil.com', 'linkedin.com.', 'linkedin.com:8443', 'user@linkedin.com', 'jobs.example', 'a..example', 'xn--linkedin.com', 'jobs.xn--abc.com', 'linkedin%2ecom', '127.0.0.1', 'localhost', 'www.www.ie', 'e.0xf', 'linkedın.com', '-'])
    for (const path of ['', '/', '//', '/Jobs/View/1', '/jobs/1/', '/jobs//1//', '/a/../b', '/./a', '/a b', '/é', '/%C3%A9', '/x?b=2&a=1&utm_source=z', '?a=1', '#top', '/x#/route', '\\x', '/x\n']) for (const scheme of ['https://', 'HTTP://', 'https:', 'ftp://']) {
      const link = scheme + host + path;
      assert.deepEqual([made.applydeskIsBoard(link), made.agentUrlKey(link)], [board(link), key(link)], link);
    }
  assert.deepEqual([made.applydeskIsBoard(null, undefined, ''), made.applydeskIsBoard('x', 'job-board'), made.agentUrlKey(undefined)], [false, true, '']);
}

// ---------- Who sent an application ----------
{
  fresh();
  const role = (id, candidate) => put('matches', { id, candidate_id: candidate, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: 'approved', created_at: iso(50), decided_at: iso(49) });
  role('sent-1', 'cust1');
  await call(anna, '/api/staff/applications', { status: 201, data: { matchId: 'sent-1' } });
  assert.equal(one("SELECT recorded_by FROM applications WHERE match_id = 'sent-1'").recorded_by, 'anna@example.com', 'the teammate who recorded it');
  // The customer's own export names nobody of the team, also not in the new columns.
  sql.exec("UPDATE candidates SET lead_email = 'ben@example.com'");
  put('support_messages', { id: 'mine', candidate_id: 'cust1', message: 'Hello', created_at: iso(2), assignee_email: 'ben@example.com' });
  const copy = JSON.stringify(await call(person('cust1'), '/api/application-service/export'));
  assert(copy.includes('sent-1') && copy.includes('Hello'), 'the export has the application and the message');
  assert.doesNotMatch(copy, /ben@|anna@|recorded_by|lead_email|assignee/, 'the export names a teammate');
}

// ---------- Two customers, four people, every kind of work ----------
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
function work() {
  fresh();
  add.role('r1', 'cust1'); add.role('r2', 'cust1', { state: 'ready-to-apply' }); add.role('r3', 'cust1', { state: 'needs-person', reason: 'captcha', task_id: 'made' });
  add.role('r4', 'cust2'); add.role('r5', 'cust2', { state: 'ready-to-apply' });
  add.role('r6', 'cust1', { state: 'waiting-customer' }); // not ours to do
  add.role('r7', 'cust1', {}, { decision: 'declined' }); add.role('r8', 'cust2', {}, { closed_at: iso(2) }); // over, though the queue still has them open
  add.support('s1', 'cust1'); add.support('s2', 'cust2'); add.support('s3', 'cust1', { reply: 'Done', replied_at: iso(1) });
  add.website('w1', 'visitor@example.com'); add.website('w2', 'CUST1@example.com'); add.website('w3', 'other@example.com', { workflow_status: 'replied' }); add.website('w4', 'bad@example.com', { spam_status: 'spam' }); add.website('w5', 'odd@example.com', { spam_status: 'suspect' });
  add.call('k1', 'cust1'); add.call('k2', null); add.call('k3', null, { status: 'cancelled' });
  add.chat('c1'); add.chat('c2', { state: 'human', assigned_to: 'bea@example.com' }); add.chat('c3', { state: 'bot' });
  add.task('t1', { assignee_email: 'bea@example.com' }); add.task('t2'); add.task('t3', { candidate_id: 'cust2' }); add.task('t4', { status: 'done', done_at: iso(1), assignee_email: 'anna@example.com', done_by: 'anna@example.com' }); add.task('made', { candidate_id: 'cust1' });
  add.followUp('f1', 'cust1', days(0)); add.followUp('f2', 'cust2', days(-3)); add.followUp('f3', 'cust2', days(3)); add.followUp('f4', 'cust2', days(-3), { status: 'rejected' });
  add.draft('d1', 'cust1'); add.draft('d2', null); add.draft('d3', 'cust1', { state: 'sent' });
  add.service('cust1', 'cv'); add.service('cust2', 'linkedin');
}
const EVERY = ['call k1', 'call k2', 'chat c1', 'chat c2', 'draft d1', 'draft d2', 'follow-up f1', 'follow-up f2', 'role r1', 'role r2', 'role r3', 'role r4', 'role r5', 'service cust1:cv', 'service cust2:linkedin',
  'support s1', 'support s2', 'task t1', 'task t2', 'task t3', 'website w1', 'website w2', 'website w5'];
const PEOPLE = ['olga', 'anna', 'ben', 'bea'];
// Who has what, as each person and the shared list see it. Fails when an open item stands in two places or in none, or when the team view adds up differently.
async function places(expected = EVERY) {
  const where = new Map(), view = await call(olga, '/api/staff/work/team');
  for (const name of [...PEOPLE, null]) {
    const answer = await call(olga, '/api/staff/work?person=' + (name ? name + '@example.com' : 'shared')).catch((error) => { if (/404|not on the team/.test(error.message)) return null; throw error; });
    if (!answer) continue;
    const mine = answer.items.filter((item) => item.why !== 'held');
    for (const item of mine) where.set(item.kind + ' ' + item.id, [...(where.get(item.kind + ' ' + item.id) || []), name]);
    const column = name ? view.people.find((person) => person.email === name + '@example.com') : view.none;
    for (const key of ['open', 'late', 'today', 'stopped']) assert.equal(column[key], answer.counts[key], (name || 'nobody') + ': ' + key + ' in the team view and in the list');
    assert.deepEqual(Object.entries(column.kinds).sort(), Object.entries(answer.counts.kinds).sort());
    assert.equal(answer.counts.open, mine.length);
  }
  assert.deepEqual([...where.keys()].sort(), [...expected].sort(), 'every open item is somewhere and nothing else is');
  for (const [item, at] of where) assert.equal(at.length, 1, item + ' is with ' + at.join(' and '));
  return Object.fromEntries([...where].map(([item, [at]]) => [item, at]));
}
const having = (at, name) => Object.keys(at).filter((item) => at[item] === name).sort();
const lead = (id, who) => sql.prepare('UPDATE candidates SET lead_email = ? WHERE id = ?').run(who && who + '@example.com', id);
const own = (kind, id, who) => sql.prepare(`UPDATE ${KINDS[kind][0]} SET ${KINDS[kind][2] || 'assignee_email'} = ? WHERE ${KINDS[kind][1]} = ?`).run(who && who + '@example.com', id);
const away = (who, cover, from = days(-1), until = days(2)) => put('staff_people', { email: who + '@example.com', away_from: from, away_until: until, cover_email: cover && cover + '@example.com', updated_by: 'x', updated_at: iso() });

work();
{
  // No lead and nobody given anything: all is on the shared list, but the chat and the task that have a person already.
  const at = await places();
  assert.deepEqual(having(at, 'bea'), ['chat c2', 'task t1']);
  assert.equal(having(at, null).length, EVERY.length - 2);
  // A lead has everything of the customer without a person of its own, also a website message from the customer's address.
  lead('cust1', 'anna'); lead('cust2', 'ben');
  const led = await places();
  assert.deepEqual(having(led, 'anna'), ['call k1', 'draft d1', 'follow-up f1', 'role r1', 'role r2', 'role r3', 'service cust1:cv', 'support s1', 'website w2']);
  assert.deepEqual(having(led, 'ben'), ['follow-up f2', 'role r4', 'role r5', 'service cust2:linkedin', 'support s2', 'task t3']);
  // Given on purpose: the item is with its own person, the rest stays with the lead. Then the lead changes.
  own('role', 'r1', 'ben'); own('support', 's1', 'ben'); own('website', 'w2', 'bea'); own('call', 'k2', 'anna'); own('task', 't3', 'anna');
  let now = await places();
  assert.deepEqual(['role r1', 'support s1', 'website w2', 'call k2', 'task t3', 'role r2'].map((item) => now[item]), ['ben', 'ben', 'bea', 'anna', 'anna', 'anna']);
  lead('cust1', 'olga');
  now = await places();
  assert.deepEqual(['role r1', 'role r2', 'website w2'].map((item) => now[item]), ['ben', 'olga', 'bea']);
  lead('cust1', 'anna');
  // Away with a cover: the cover has it. Away without one: the next line of the list, the lead or the shared list. Nothing is written.
  away('ben', 'olga');
  now = await places();
  assert.deepEqual(['role r1', 'support s1', 'role r4', 'task t3'].map((item) => now[item]), ['olga', 'olga', 'olga', 'anna']);
  sql.exec("UPDATE staff_people SET cover_email = NULL");
  now = await places();
  assert.deepEqual(['role r1', 'support s1', 'role r4'].map((item) => now[item]), ['anna', 'anna', null], 'without a cover: the lead, else the shared list');
  assert.equal((await call(anna, '/api/staff/work?person=shared')).items.find((item) => item.id === 'r4').nobody, 'Ben is away');
  // Cover goes one step only, and only to somebody who may do this kind of work. The screens name who covers, so an answer names nobody who does not.
  const covers = async () => [(await call(olga, '/api/staff/work/team')).people.find(({ email }) => email === 'ben@example.com').away.cover, (await call(ben, '/api/staff/work')).me.away.cover];
  sql.exec("UPDATE staff_people SET cover_email = 'anna@example.com'");
  assert.deepEqual(await covers(), ['anna@example.com', 'anna@example.com']);
  away('anna', 'ben');
  now = await places();
  assert.deepEqual(['role r1', 'role r2', 'role r4'].map((item) => now[item]), [null, null, null], 'two who are away and cover each other cover nobody');
  assert.deepEqual(await covers(), [null, null], 'away as well: she covers nobody');
  sql.exec("UPDATE staff_people SET cover_email = 'gone@example.com' WHERE email = 'ben@example.com'");
  assert.deepEqual(await covers(), [null, null], 'who left the team covers nobody');
  sql.exec("DELETE FROM staff_people WHERE email = 'anna@example.com'"); sql.exec("UPDATE staff_people SET cover_email = 'bea@example.com'"); own('website', 'w1', 'ben'); own('task', 't2', 'ben');
  now = await places();
  assert.deepEqual(['role r4', 'website w1', 'task t2'].map((item) => now[item]), [null, 'bea', null], 'bookings may cover a website message, no role and no task of a colleague');
  // The first day after, all is back. The last day still counts, and a holiday that has not begun does not.
  for (const [from, until, who] of [[days(-9), days(-1), 'ben'], [days(-9), days(0), null], [days(1), days(9), 'ben'], [days(0), days(0), null]]) {
    sql.prepare('UPDATE staff_people SET away_from = ?, away_until = ?').run(from, until);
    assert.equal((await places())['role r4'], who, from + ' to ' + until);
  }
  sql.exec('DELETE FROM staff_people');
  // Off the team: the lead, else the shared list, which says why. Admin becomes bookings: the website message stays, the rest does not.
  sql.exec("UPDATE booking_access SET role = 'bookings' WHERE email = 'ben@example.com'");
  now = await places();
  assert.deepEqual(['role r1', 'support s1', 'role r4', 'website w1', 'task t2'].map((item) => now[item]), ['anna', 'anna', null, 'ben', 'ben']);
  sql.exec("UPDATE booking_access SET role = 'admin', enabled = 0 WHERE email = 'ben@example.com'");
  now = await places();
  assert.deepEqual(['role r1', 'role r4', 'website w1', 'task t2'].map((item) => now[item]), ['anna', null, null, null]);
  assert.deepEqual((await call(anna, '/api/staff/work?person=shared')).items.filter((item) => ['r4', 'w1', 't2', 'k2', 'w5'].includes(item.id)).map((item) => [item.id, item.nobody]).sort(), [['r4', 'Ben left the team'], ['t2', 'Ben left the team'], ['w1', 'Ben left the team'], ['w5', 'No lead']]);
  sql.exec("UPDATE booking_access SET enabled = 1 WHERE email = 'ben@example.com'");
  // Paused: the roles are only counted, messages stay. Being deleted: the roles, follow-ups and service work are nowhere.
  put('applydesk_autopilot', { candidate_id: 'cust1', running: 0, started_at: iso(99), daily_cap: 12, version: 1, updated_by: 'x', updated_at: iso(1) });
  const roles = ['role r1', 'role r2', 'role r3'];
  await places(EVERY.filter((item) => !roles.includes(item)));
  assert.equal((await call(anna, '/api/staff/work')).counts.stopped, 3, 'two paused roles and one that is over');
  assert.deepEqual((await call(anna, '/api/staff/work?customers=cust1')).waits, { cust1: 3 }, 'and whose they are, for a screen that is open');
  put('service_deletion_requests', { candidate_id: 'cust1', requested_at: iso(1) });
  await places(EVERY.filter((item) => ![...roles, 'follow-up f1', 'draft d1', 'service cust1:cv'].includes(item)));
  assert.equal((await call(anna, '/api/staff/work')).counts.stopped, 0);
}

// ---------- Late, today, later ----------
{
  const off = [0, 6];
  // [today, working days, late when it came before, today when it came before]. 25 and 26 December are holidays, 26 is a Saturday, so 28 is closed too.
  for (const [today, days, late, soon] of [['2026-12-24', 1, '2026-12-23', '2026-12-24'], ['2026-12-29', 1, '2026-12-24', '2026-12-29'], ['2026-12-26', 1, '2026-12-24', '2026-12-24'], ['2026-12-28', 1, '2026-12-24', '2026-12-24'],
    ['2026-12-21', 1, '2026-12-18', '2026-12-21'], ['2026-12-23', 0, '2026-12-23', '2026-12-24'], ['2027-01-04', 2, '2026-12-30', '2026-12-31'], ['2026-06-15', 1, '2026-06-12', '2026-06-15']]) {
    const midnight = (day) => new RealDate(day + (day < '2026-10-25' && day > '2026-03-29' ? 'T00:00:00+01:00' : 'T00:00:00Z')).toISOString();
    assert.deepEqual(made.workDays(today, days, off), { late: midnight(late), soon: midnight(soon) }, today + ', ' + days + ' working days');
    for (let back = 0; back < 20; back += 1) {
      const came = new RealDate(RealDate.parse(today) - back * 86400000).toISOString().slice(0, 10), due = made.workDue(came, days, off);
      assert.equal(due < today, came < late, came + ' is due on ' + due); assert.equal(due <= today, came < soon, came + ' is due on ' + due);
    }
  }
  assert.equal(made.workDue('2026-12-23', 3, [0, 1, 2, 3, 4, 5]), '2027-01-16', 'only Saturdays, and the first is a holiday');
}
{
  // Tuesday 29 December, 10:00. What came on 24 December is due today, what came before is late.
  fresh();
  lead('cust1', 'anna'); lead('cust2', 'anna'); customer('cust3', { lead_email: 'anna@example.com' });
  const came = (day, hour = '10') => '2026-12-' + day + 'T' + hour + ':00:00.000Z';
  add.role('late', 'cust1', { state_at: came(23) }); add.role('today', 'cust1', { state_at: came(24) }); add.role('later', 'cust1', { state_at: came(29, '08') });
  add.role('late-2', 'cust2', { state_at: came(22) }); add.role('needs', 'cust3', { state: 'needs-person', state_at: came(23, '15') }); add.role('needs-2', 'cust3', { state_at: came(23, '16') });
  add.role('set-late', 'cust2', { state_at: came(29, '08'), due_on: '2026-12-28' }); add.role('set-later', 'cust2', { state_at: came('01'), due_on: '2026-12-30' });
  add.support('asked', 'cust1', { created_at: came(24) }); add.task('plan', { assignee_email: 'anna@example.com', due_on: '2026-12-29' }); add.task('some-day', { assignee_email: 'anna@example.com' });
  add.call('soon1', 'cust2', { starts_at: '2026-12-29T10:40:00.000Z' }); add.call('evening1', 'cust2', { starts_at: '2026-12-29T18:00:00.000Z' }); add.call('forgot1', 'cust2', { starts_at: '2026-12-22T10:00:00.000Z' });
  const answer = await call(anna, '/api/staff/work');
  assert.deepEqual(answer.items.map((item) => item.id + ' ' + item.when + ' ' + item.due), ['soon1 today 2026-12-29', 'needs late 2026-12-24', 'needs-2 late 2026-12-24', 'forgot1 late 2026-12-22', 'late-2 late 2026-12-23', 'set-late late 2026-12-28',
    'late late 2026-12-24', 'asked today 2026-12-29', 'today today 2026-12-29', 'plan today 2026-12-29', 'evening1 today 2026-12-29', 'set-later later 2026-12-30', 'later later 2026-12-30', 'some-day later null']);
  assert.deepEqual([answer.counts.late, answer.counts.today, answer.counts.open], [6, 5, 14]);
}

// ---------- One customer again, one kind again, a role in my hands, and what the role "bookings" gets ----------
{
  work();
  lead('cust1', 'anna'); lead('cust2', 'ben'); own('role', 'r5', 'anna'); own('website', 'w5', 'bea');
  const ids = (answer) => answer.items.map((item) => item.kind + ' ' + item.id).sort();
  const one = await call(anna, '/api/staff/work?customers=cust1');
  assert.deepEqual(ids(one), ['call k1', 'draft d1', 'follow-up f1', 'role r1', 'role r2', 'role r3', 'service cust1:cv', 'support s1', 'website w2']);
  assert.deepEqual(ids(await call(anna, '/api/staff/work?customers=cust2')), ['role r5'], 'what the lead of cust2 has is not hers');
  assert.deepEqual(ids(await call(anna, '/api/staff/work?kinds=website,call,chat,task')), ['call k1', 'website w2']);
  assert.deepEqual(ids(await call(olga, '/api/staff/work?person=shared&kinds=call,task')), ['call k2', 'task t2']);
  const role = one.items.find((item) => item.id === 'r3');
  assert.deepEqual(role, { kind: 'role', id: 'r3', customer: { id: 'cust1', name: 'Name of cust1' }, title: 'Analyst at Company r3', due: '2026-12-30', when: 'later', since: iso(1), own: null, why: 'lead', lead: 'anna@example.com', step: 'needs-person', reason: 'captcha' });
  // Ben has a role of Anna open: it stands in his list too, in no count of his, and in hers with his name.
  const before = await call(ben, '/api/staff/work');
  sql.prepare("UPDATE applydesk_queue SET taken_by = 'ben@example.com', taken_at = ? WHERE match_id = 'r1'").run(iso(1));
  const his = await call(ben, '/api/staff/work'), hers = await call(anna, '/api/staff/work');
  assert.deepEqual(his.counts, before.counts);
  assert.deepEqual([his.items.find((item) => item.id === 'r1').why, hers.items.find((item) => item.id === 'r1').held], ['held', { by: 'ben@example.com', until: iso(-1) }]);
  assert.deepEqual(ids(await call(ben, '/api/staff/work?customers=cust1')), ['role r1']);
  assert.deepEqual([his.me, his.person], [{ email: 'ben@example.com', mail: true, away: null, next: null, covers: [], limit: null }, 'ben@example.com']);
  // What each finished today.
  put('support_replies', { message_id: 's3', reply: 'Done', actor_email: 'anna@example.com', created_at: iso(1) });
  add.followUp('f9', 'cust1', null, { created_at: iso(2), recorded_by: 'anna@example.com' });
  sql.prepare("UPDATE public_enquiries SET replied_by = 'ben@example.com', replied_at = ? WHERE id = 'w3'").run(iso(1));
  assert.deepEqual([(await call(anna, '/api/staff/work')).counts.done, (await call(anna, '/api/staff/work')).counts.sent, (await call(ben, '/api/staff/work')).counts.done], [3, 1, 1]);
  const again = (await call(anna, '/api/staff/work?customers=cust1')).counts;
  assert.deepEqual([again.done, again.sent], [3, 1], 'what is done today comes with a small answer too');
  // A finished task counts for who ticked it, not for who had it, and one the software finished for nobody.
  add.task('led', { assignee_email: 'anna@example.com', status: 'done', done_at: iso(1), done_by: 'ben@example.com' }); add.task('auto', { assignee_email: 'anna@example.com', status: 'done', done_at: iso(1) });
  assert.deepEqual([(await call(anna, '/api/staff/work')).counts.done, (await call(ben, '/api/staff/work')).counts.done], [3, 2], 'done belongs to who did it');
  sql.exec("DELETE FROM staff_tasks WHERE id IN ('led', 'auto')");
  assert.match((await call(olga, '/api/staff/work/team')).nextWorkday, /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual((await call(anna, '/api/staff/work/team')).people.map((person) => [person.email, person.done, person.rolesToday, person.customers]).sort(), [['anna@example.com', 3, 1, 1], ['bea@example.com', 0, 0, 0], ['ben@example.com', 1, 0, 1], ['olga@example.com', 0, 0, 0]]);

  // "bookings": website messages, chats and own tasks. Nothing names a customer, a role or a lead, and asking for more is refused.
  own('task', 't3', 'bea'); own('website', 'w2', 'bea'); away('ben', null);
  const mine = await call(bea, '/api/staff/work'), shared = await call(bea, '/api/staff/work?person=shared');
  assert.deepEqual([ids(mine), ids(shared)], [['chat c2', 'task t1', 'task t3', 'website w2', 'website w5'], ['chat c1', 'website w1']]);
  assert.doesNotMatch(JSON.stringify([mine, shared]), /cust1|cust2|Name of|anna@|ben@|Ben|"lead"|limit|rolesToday|Analyst/);
  await call(bea, '/api/staff/work?person=anna@example.com', { status: 403 }); await call(bea, '/api/staff/work?customers=cust1', { status: 403 }); await call(bea, '/api/staff/work/team', { status: 403 });
  assert.deepEqual(ids(await call(bea, '/api/staff/work?kinds=call')), []);
  await call(bea, '/api/staff/work?person=bea@example.com');
  // Not on the team, and wrong questions.
  await call(person('cust1'), '/api/staff/work', { status: 403 });
  await call(anna, '/api/staff/work?person=nobody@example.com', { status: 404 }); await call(anna, '/api/staff/work?kinds=role', { status: 422 }); await call(anna, '/api/staff/work?kinds=task&customers=cust1', { status: 422 });
  await call(anna, '/api/staff/work?customers=' + [...Array(21)].map((_, n) => 'c' + n), { status: 422 }); await call(anna, '/api/staff/work', { method: 'POST', data: {}, status: 405 }); await call(anna, '/api/staff/work/other', { status: 404 });
}
{
  // Paused customers and roles that are over never push work out of the list: 400 of them wait longest, and 20 real ones come after.
  fresh(); lead('cust1', 'anna'); lead('cust2', 'anna');
  put('applydesk_autopilot', { candidate_id: 'cust2', running: 0, started_at: iso(99), daily_cap: 12, version: 1, updated_by: 'x', updated_at: iso(1) });
  for (let n = 0; n < 400; n += 1) add.role('old' + n, 'cust2', { state_at: iso(900) });
  for (let n = 0; n < 20; n += 1) add.role('new' + n, 'cust1');
  let answer = await call(anna, '/api/staff/work');
  assert.deepEqual([answer.items.length, answer.counts.open, answer.counts.stopped, answer.more], [20, 20, 400, []]);
  assert.equal(answer.waits, undefined, 'not all of the 400 are in the answer, so it does not say whose they are');
  sql.exec('DELETE FROM applydesk_autopilot');
  answer = await call(anna, '/api/staff/work');
  assert.deepEqual([answer.items.length, answer.counts.open, answer.counts.late, answer.more], [300, 420, 400, ['role']], 'at most 300 are sent, all are counted, and the answer says that some are missing');
}

// ---------- Days away and the settings (staff_people, crm_settings) ----------
{
  fresh(); clock = RealDate.parse('2026-12-29T10:00:00.000Z');
  const path = (who) => '/api/staff/work/people/' + who + '@example.com', seen = await call(anna, path('anna'));
  assert.deepEqual(seen, { email: 'anna@example.com', version: 0, awayFrom: null, awayUntil: null, cover: null, limit: null, mail: null, everybody: { limit: 0, mail: true, mailHour: 8 }, mayCover: ['olga@example.com', 'ben@example.com'], coverAway: {}, mayLimit: false });
  const saved = await call(anna, path('anna'), { method: 'PATCH', data: { version: 0, awayFrom: '2026-12-30', awayUntil: '2027-01-02', cover: 'ben@example.com' } });
  assert.deepEqual([saved.version, saved.awayFrom, saved.awayUntil, saved.cover], [1, '2026-12-30', '2027-01-02', 'ben@example.com']);
  assert.deepEqual((await call(anna, '/api/staff/work')).me.next, { from: '2026-12-30', until: '2027-01-02', cover: 'ben@example.com' });
  assert.deepEqual((await call(ben, path('ben'))).coverAway, { 'anna@example.com': { from: '2026-12-30', until: '2027-01-02' } }, 'who chooses a cover hears that she is away herself');
  // Days that are over are not shown any more, so a new last day alone does not make somebody away since the old first one.
  sql.exec("UPDATE staff_people SET away_from = '2026-12-01', away_until = '2026-12-05'");
  assert.deepEqual([(await call(anna, path('anna'))).awayFrom, (await call(anna, path('anna'))).awayUntil], [null, null]);
  await call(anna, path('anna'), { method: 'PATCH', data: { version: 1, awayUntil: '2027-01-02' }, status: 422 });
  sql.exec("UPDATE staff_people SET away_from = '2026-12-30', away_until = '2027-01-02'");
  // An old copy changes nothing and gets the newer row. The same values again write nothing.
  const lines = () => one('SELECT COUNT(*) AS n FROM staff_activity').n, count = lines();
  const late = await call(anna, path('anna'), { method: 'PATCH', data: { version: 0, mail: false }, status: 409 });
  assert.deepEqual([late.current.version, late.current.mail, /changed/.test(late.error)], [1, null, true]);
  assert.equal((await call(anna, path('anna'), { method: 'PATCH', data: { version: 1, cover: 'ben@example.com' } })).version, 1);
  assert.equal(lines(), count);
  assert.equal((await call(anna, path('anna'), { method: 'PATCH', data: { version: 1, mail: false } })).version, 2);
  assert.deepEqual(one('SELECT action, subject_id, details FROM staff_activity ORDER BY id DESC'), { action: 'Work settings of a teammate changed', subject_id: 'anna@example.com', details: '{"changed":["mail"]}' });
  // What is refused: a day in the past, one day alone, the end before the start, covering oneself, a cover who may not do the work, somebody who is not on the team.
  for (const data of [{ awayFrom: '2026-12-01', awayUntil: '2027-01-02' }, { awayFrom: '2026-12-01', awayUntil: '2026-12-02' }, { awayUntil: null }, { awayFrom: '2027-01-05' }, { cover: 'anna@example.com' }, { cover: 'bea@example.com' }, { cover: 'who@example.com' }, { mail: 'yes' }, { limit: 3 }, { colour: 'red' }, { awayFrom: 'soon' }]) {
    await call(anna, path('anna'), { method: 'PATCH', data: { version: 2, ...data }, status: 'limit' in data ? 403 : 422 });
  }
  await call(anna, path('anna'), { method: 'PATCH', data: { mail: true }, status: 422 });
  // While away the last day can move, although the first is in the past.
  sql.exec("UPDATE staff_people SET away_from = '2026-12-20'");
  assert.equal((await call(anna, path('anna'), { method: 'PATCH', data: { version: 2, awayUntil: '2027-01-08' } })).awayUntil, '2027-01-08');
  // Others and the limit are for an owner; "bookings" sets only their own.
  await call(anna, path('ben'), { status: 403 }); await call(bea, path('ben'), { status: 403 }); await call(bea, path('ben'), { method: 'PATCH', data: { version: 0, mail: false }, status: 403 });
  assert.equal((await call(olga, path('ben'), { method: 'PATCH', data: { version: 0, limit: 10 } })).limit, 10);
  assert.equal((await call(ben, '/api/staff/work')).me.limit, 10);
  await call(olga, path('ben'), { method: 'PATCH', data: { version: 1, limit: 4 }, status: 422 });
  assert.equal((await call(olga, path('ben'), { method: 'PATCH', data: { version: 1, limit: 0 } })).limit, 0);
  assert.equal((await call(ben, '/api/staff/work')).me.limit, null, 'no limit');
  assert.equal((await call(bea, path('bea'), { method: 'PATCH', data: { version: 0, cover: 'anna@example.com', awayFrom: '2026-12-29', awayUntil: '2026-12-29' } })).cover, 'anna@example.com');
  await call(olga, path('nobody'), { status: 404 }); await call(olga, path('ben'), { method: 'DELETE', status: 405 }); await call(olga, '/api/staff/work/people/x', { status: 404 });

  // The values for everybody.
  const settings = await call(bea, '/api/staff/work/settings');
  assert.deepEqual(settings, { settings: { roleDays: 1, messageDays: 1, daysOff: [0, 6], roleLimit: 0, mail: true, mailHour: 8, needsMail: true }, version: '' });
  await call(anna, '/api/staff/work/settings', { method: 'PATCH', data: { version: '', roleDays: 2 }, status: 403 });
  const first = await call(olga, '/api/staff/work/settings', { method: 'PATCH', data: { version: '', roleDays: 2, daysOff: [6, 0] } });
  assert.deepEqual([first.settings.roleDays, first.settings.messageDays, first.settings.daysOff, first.version], [2, 1, [0, 6], iso()]);
  const again = await call(olga, '/api/staff/work/settings', { method: 'PATCH', data: { version: '', roleLimit: 8 }, status: 409 });
  assert.deepEqual([again.current.settings.roleDays, again.current.settings.roleLimit], [2, 0]);
  for (const data of [{ roleDays: 9 }, { daysOff: [0, 1, 2, 3, 4, 5, 6] }, { daysOff: [1, 1] }, { roleLimit: 4 }, { mailHour: 7 }, { needsMail: 1 }, { speed: 1 }, { toString: 1 }, JSON.parse('{"__proto__":{}}'), {}]) await call(olga, '/api/staff/work/settings', { method: 'PATCH', data: { version: iso(), ...data }, status: 422 });
  assert.deepEqual(one("SELECT action, subject_id FROM staff_activity ORDER BY id DESC"), { action: 'Team work settings changed', subject_id: 'work' });
}

// ---------- Giving, giving back, undo ----------
const give = (who, items, more = {}) => call(who, '/api/staff/work/assign', { data: { items }, ...more });
const mail = (name) => name && name + '@example.com', given = (kind, id, was, to, more = {}) => ({ kind, id, was: mail(was), to: mail(to), ...more });
const logged = () => many('SELECT actor_email AS who, action, subject_id AS subject, candidate_id AS customer, details FROM staff_activity ORDER BY id').map((line) => ({ ...line, details: JSON.parse(line.details || 'null') }));
{
  work(); lead('cust1', 'anna'); lead('cust2', 'ben');
  sql.prepare("UPDATE applydesk_queue SET taken_by = 'anna@example.com', taken_at = ? WHERE match_id = 'r1'").run(iso(1));
  const queue = () => many('SELECT match_id, state, state_at, taken_by, taken_at, updated_at FROM applydesk_queue ORDER BY match_id'), before = queue();
  const answer = await give(anna, [given('role', 'r1', null, 'ben', { due: '2026-12-31' }), given('role', 'r2', null, 'ben'), given('role', 'r4', null, 'anna'), given('support', 's1', null, 'ben'), given('website', 'w1', null, 'bea'), given('call', 'k2', null, 'olga'), given('task', 't2', null, 'bea', { due: '2026-12-30' })]);
  assert.deepEqual(answer.changed[0], { kind: 'role', id: 'r1', own: 'ben@example.com', person: 'ben@example.com', due: '2026-12-31' });
  assert.deepEqual([answer.changed.length, answer.refused], [7, []]);
  let now = await places();
  assert.deepEqual(['role r1', 'role r2', 'role r3', 'role r4', 'support s1', 'website w1', 'call k2', 'task t2'].map((item) => now[item]), ['ben', 'ben', 'anna', 'anna', 'ben', 'bea', 'olga', 'bea']);
  // A role that is open with somebody stays open with them: giving touches no take, no step and no time.
  assert.deepEqual(queue(), before);
  const role = (await call(ben, '/api/staff/work')).items.find((item) => item.id === 'r1');
  assert.deepEqual([role.due, role.own, role.why, role.held.by], ['2026-12-31', 'ben@example.com', 'own', 'anna@example.com']);
  // One line for each customer, person and new day, one for each other item. No text names a teammate, the details do.
  const lines = logged();
  assert.deepEqual(lines.map(({ action, subject, customer }) => [action, subject, customer]), [['Roles given to a teammate', 'cust1', 'cust1'], ['Roles given to a teammate', 'cust1', 'cust1'], ['Roles given to a teammate', 'cust2', 'cust2'], ['Customer message given to a teammate', 's1', 'cust1'],
    ['Website message given to a teammate', 'w1', null], ['Call given to a teammate', 'k2', null], ['Task given to a teammate', 't2', null]]);
  assert.deepEqual(lines.slice(0, 4).map(({ details }) => details), [{ roles: 1, from: [null], to: ['ben@example.com'], ids: ['r2'], day: 0, due: null }, { roles: 1, from: [null], to: ['ben@example.com'], ids: ['r1'], day: 1, due: '2026-12-31' }, { roles: 1, from: [null], to: ['anna@example.com'], ids: ['r4'], day: 0, due: null }, { from: null, to: 'ben@example.com' }]);
  assert.equal(one('SELECT COUNT(*) AS n FROM staff_activity WHERE tracking_id IS NULL').n, 0);
  // Undo puts back what nobody changed since, also the due day.
  await give(ben, [given('role', 'r2', 'ben', 'olga')]);
  const back = await call(anna, '/api/staff/work/assign', { data: { items: answer.undo } });
  assert.deepEqual([back.changed.length, back.refused], [6, [{ kind: 'role', id: 'r2', now: 'olga@example.com', why: 'This one is with Olga now.' }]]);
  now = await places();
  assert.deepEqual(['role r1', 'role r2', 'role r4', 'support s1', 'website w1', 'call k2', 'task t2'].map((item) => now[item]), ['anna', 'olga', 'ben', 'anna', null, null, null]);
  assert.deepEqual(one("SELECT assignee_email, due_on FROM applydesk_queue WHERE match_id = 'r1'"), { assignee_email: null, due_on: null });
  assert.equal(one("SELECT due_on FROM staff_tasks WHERE id = 't2'").due_on, null);

  // Two at once: the second changes nothing and hears who has it. The rest of a bulk change is saved.
  await give(anna, [given('role', 'r4', null, 'olga')]);
  const second = await give(ben, [given('role', 'r4', null, 'ben'), given('role', 'r5', null, 'anna')]);
  assert.deepEqual([second.changed.map(({ id }) => id), second.refused], [['r5'], [{ kind: 'role', id: 'r4', now: 'olga@example.com', why: 'This one is with Olga now.' }]]);
  // The same in the very same moment, after both have looked: one of them wins, both answers tell the truth.
  const both = await Promise.all([anna, ben].map((who, n) => { const ask = worker.fetch(new Request(origin + '/api/staff/work/assign', { method: 'POST', headers: { origin, 'content-type': 'application/json', cookie: who, 'CF-Connecting-IP': '198.51.100.' + (240 + n) }, body: JSON.stringify({ items: [given('support', 's2', null, ['anna', 'olga'][n])] }) }), env); return ask.then((response) => response.json()); }));
  assert.deepEqual(both.map(({ changed, refused }) => changed.length + refused.length), [1, 1]);
  const [winner, loser] = both[0].changed.length ? both : [both[1], both[0]];
  assert.equal(winner.changed[0].own, one("SELECT assignee_email FROM support_messages WHERE id = 's2'").assignee_email);
  assert.deepEqual([loser.changed, loser.refused[0].now, loser.undo], [[], winner.changed[0].own, []]);

  // To the lead: no own person, so it moves with the customer. A task keeps the name, and today's Tasks screen shows it.
  await give(olga, [given('role', 'r2', 'olga', 'anna'), given('support', 's1', null, 'anna'), given('website', 'w2', null, 'anna'), given('task', 't3', null, 'ben')]);
  assert.deepEqual([one("SELECT assignee_email AS a FROM applydesk_queue WHERE match_id = 'r2'").a, one("SELECT assignee_email AS a FROM support_messages WHERE id = 's1'").a, one("SELECT assignee_email AS a FROM public_enquiries WHERE id = 'w2'").a, one("SELECT assignee_email AS a FROM staff_tasks WHERE id = 't3'").a], [null, null, null, 'ben@example.com']);

  // What can not be given is refused with its reason, and nothing is written.
  own('role', 'r5', null); const count = logged().length;
  const no = await give(olga, [given('role', 'r6', null, 'ben'), given('role', 'r7', null, 'ben'), given('role', 'nothing', null, 'ben'), given('support', 's3', null, 'ben'), given('website', 'w3', null, 'ben'), given('website', 'w4', null, 'ben'), given('call', 'k3', null, 'ben'), given('task', 't4', 'anna', 'ben'), given('role', 'r5', null, null)]);
  assert.deepEqual(no.refused.map(({ id, why }) => [id, why]), [['r6', 'This role is no longer open.'], ['r7', 'This role is over.'], ['nothing', 'This was not found.'], ['s3', 'This message is answered.'], ['w3', 'This message is answered or closed.'], ['w4', 'This message is answered or closed.'], ['k3', 'This call is over.'], ['t4', 'This task is done.']]);
  assert.deepEqual([no.changed.map(({ id, person }) => [id, person]), no.undo, logged().length], [[['r5', 'ben@example.com']], [], count], 'what is so already is told as done');
  for (const [data, status] of [[{}, 422], [{ items: [] }, 422], [{ items: [given('role', 'r1', null, 'bea')] }, 422], [{ items: [given('call', 'k1', null, 'bea')] }, 422], [{ items: [given('role', 'r1', null, 'nobody')] }, 422], [{ items: [given('role', 'r1', null, 'ben', { due: '2026-12-28' })] }, 422],
    [{ items: [given('support', 's1', null, 'ben', { due: '2026-12-30' })] }, 422], [{ items: [given('role', 'r1', null, 'ben'), given('role', 'r1', null, 'anna')] }, 422], [{ items: [given('chat', 'c1', null, 'ben')] }, 422], [{ items: [given('constructor', 'c1', null, 'ben')] }, 422], [{ items: [given('__proto__', 'c1', null, 'ben')] }, 422], [{ items: [given('role', 'none', null, 'ben')] }, 404],
    [{ items: Array.from({ length: 501 }, (_, n) => given('role', 'x' + n, null, 'ben')) }, 422]]) await call(anna, '/api/staff/work/assign', { data, status });
  // Paused: refused with the reason. Being deleted: not there.
  put('applydesk_autopilot', { candidate_id: 'cust2', running: 0, started_at: iso(99), daily_cap: 12, version: 1, updated_by: 'x', updated_at: iso(1) });
  assert.match((await give(anna, [given('role', 'r5', null, 'anna')])).refused[0].why, /paused/i);
  put('service_deletion_requests', { candidate_id: 'cust2', requested_at: iso(1) });
  await give(anna, [given('role', 'r5', null, 'anna')], { status: 404 });

  // "bookings": take a website message, put the own one back, and nothing else. Who it went back to is not told.
  lead('cust1', 'anna');
  assert.deepEqual((await give(bea, [given('website', 'w2', null, 'bea')])).changed, [{ kind: 'website', id: 'w2', own: 'bea@example.com', person: 'bea@example.com', due: null }]);
  const free = await give(bea, [given('website', 'w2', 'bea', null)]);
  assert.deepEqual([free.changed[0].person, /anna/.test(JSON.stringify(free))], [null, false]);
  for (const item of [given('website', 'w2', null, 'ben'), given('website', 'w1', 'ben', 'bea'), given('website', 'w1', 'ben', null), given('role', 'r1', null, 'bea'), given('role', 'r1', null, null), given('task', 't1', 'bea', null), given('task', 't2', null, 'bea'), given('support', 's1', null, 'bea'), given('call', 'k1', null, 'bea')]) await give(bea, [item], { status: 403 });
  await call(bea, '/api/staff/work/leads', { data: { customers: [{ id: 'cust1', was: null }], to: 'bea@example.com' }, status: 403 });
  await call(bea, '/api/staff/work/share', { data: { preview: true, what: 'roles', from: 'shared', people: ['bea@example.com'] }, status: 403 });
  await call(anna, '/api/staff/work/assign', { status: 405 }); await call(person('cust1'), '/api/staff/work/assign', { data: { items: [given('website', 'w1', null, null)] }, status: 403 });
  // A given task tells its new person by email as today, when that is on: once, not oneself, and not on an undo.
  const mailing = { ...env, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40) }, taskMail = (on) => sql.prepare("INSERT OR REPLACE INTO crm_settings (key, value, updated_by, updated_at) VALUES ('tasks', ?, 'x', 'x')").run(JSON.stringify({ assignMail: on }));
  await give(olga, [given('task', 't2', null, 'bea')], { on: mailing }); await give(olga, [given('task', 't2', 'bea', null)], { on: mailing });
  assert.equal(one('SELECT COUNT(*) AS n FROM crm_jobs').n, 0, 'no email for each task until somebody switches it on');
  taskMail(true);
  const tasks = await give(olga, [given('task', 't2', null, 'bea', { due: '2026-12-30' }), given('task', 't1', 'bea', 'bea', { due: '2026-12-30' }), given('task', 't3', null, 'olga')], { on: mailing });
  assert.deepEqual(many('SELECT topic, ref_id, recipient FROM crm_jobs'), [{ topic: 'task-assigned', ref_id: 't2', recipient: 'bea@example.com' }]);
  await call(olga, '/api/staff/work/assign', { data: { items: tasks.undo }, on: mailing });
  taskMail(false); await give(olga, [given('task', 't2', null, 'ben')], { on: mailing });
  assert.equal(one('SELECT COUNT(*) AS n FROM crm_jobs').n, 1);
}

// ---------- Leads ----------
const setLead = (who, customers, to, more = {}) => call(who, '/api/staff/work/leads', { data: { customers, to: mail(to) }, ...more });
{
  work(); own('role', 'r1', 'ben'); own('support', 's1', 'ben'); own('call', 'k1', 'ben'); own('website', 'w2', 'ben'); own('task', 't2', 'ben'); own('role', 'r2', 'olga');
  const first = await setLead(anna, [{ id: 'cust1', was: null }, { id: 'cust2', was: null }], 'ben');
  assert.deepEqual([first.changed, first.refused], [[{ id: 'cust1', lead: 'ben@example.com', person: 'ben@example.com' }, { id: 'cust2', lead: 'ben@example.com', person: 'ben@example.com' }], []]);
  // What was the new lead's own is now theirs as the lead. Website messages and tasks keep their person, and so does what somebody else has.
  const owns = () => [['applydesk_queue', 'match_id', 'r1'], ['support_messages', 'id', 's1'], ['intro_calls', 'id', 'k1'], ['public_enquiries', 'id', 'w2'], ['staff_tasks', 'id', 't2'], ['applydesk_queue', 'match_id', 'r2']].map(([table, key, id]) => one(`SELECT assignee_email AS a FROM ${table} WHERE ${key} = ?`, id).a?.split('@')[0] ?? null);
  assert.deepEqual(owns(), [null, null, null, 'ben', 'ben', 'olga']);
  assert.deepEqual(logged().map(({ action, subject, customer, details }) => [action, subject, customer, details]), ['cust1', 'cust2'].map((id) => ['Responsible teammate changed', id, id, { from: null, to: 'ben@example.com' }]));
  // Undo gives back the lead and the own persons.
  assert.deepEqual(first.undo[0].back.map(({ kind, id }) => kind + ' ' + id).sort(), ['call k1', 'role r1', 'support s1']);
  const back = await call(anna, '/api/staff/work/leads', { data: { customers: first.undo } });
  assert.deepEqual([back.changed.map(({ id, lead }) => [id, lead]), owns()], [[['cust1', null], ['cust2', null]], ['ben', 'ben', 'ben', 'ben', 'ben', 'olga']]);
  await places();
  // A role that waits for the customer comes back to somebody, so it moves in the same way.
  own('role', 'r6', 'ben');
  const waits = await setLead(anna, [{ id: 'cust1', was: null }], 'ben'), r6 = () => one("SELECT assignee_email AS a FROM applydesk_queue WHERE match_id = 'r6'").a;
  assert.deepEqual([r6(), waits.undo[0].back.map(({ id }) => id).sort()], [null, ['k1', 'r1', 'r6', 's1']]);
  await call(anna, '/api/staff/work/leads', { data: { customers: waits.undo } });
  assert.equal(r6(), 'ben@example.com'); own('role', 'r6', null);
  // Two at once, and a second undo.
  await setLead(anna, [{ id: 'cust1', was: null }], 'anna');
  const late = await setLead(ben, [{ id: 'cust1', was: null }, { id: 'cust2', was: null }], 'ben');
  assert.deepEqual([late.changed.map(({ id }) => id), late.refused], [['cust2'], [{ id: 'cust1', now: 'anna@example.com', why: 'This customer is with Anna now.' }]]);
  assert.deepEqual((await call(anna, '/api/staff/work/leads', { data: { customers: [{ ...first.undo[0], back: first.undo[0].back }] } })).refused.length, 1);
  assert.deepEqual(owns().slice(0, 3), ['ben', 'ben', 'ben'], 'an undo that comes too late changes nothing');
  // Work moves with the customer at once; the lead can be nobody; a paused customer keeps a lead and can get another one.
  put('applydesk_autopilot', { candidate_id: 'cust1', running: 0, started_at: iso(99), daily_cap: 12, version: 1, updated_by: 'x', updated_at: iso(1) });
  assert.equal((await setLead(olga, [{ id: 'cust1', was: 'anna@example.com' }], null)).changed[0].lead, null);
  for (const [data, status] of [[{ customers: [], to: null }, 422], [{ customers: [{ id: 'cust1', was: null }], to: 'bea@example.com' }, 422], [{ customers: [{ id: 'cust1', was: null }], to: 'cust1@example.com' }, 422], [{ customers: [{ id: 'cust1', was: null }, { id: 'cust1', was: null }], to: null }, 422],
    [{ customers: [{ id: 'gone', was: null }], to: 'ben@example.com' }, 404], [{ customers: [{ id: 'cust1', was: null, back: [{ kind: 'task', id: 't2' }] }], to: null }, 422]]) await call(anna, '/api/staff/work/leads', { data, status });
  put('service_deletion_requests', { candidate_id: 'cust1', requested_at: iso(1) });
  await setLead(olga, [{ id: 'cust1', was: null }], 'ben', { status: 404 });
}

// ---------- A customer's page hears nothing of all this (the tool: check-engine-link) ----------
{
  work(); lead('cust1', 'anna');
  put('staff_activity', { actor_id: 'x', actor_email: 'x@example.com', action: 'Application updated', subject_id: 'cust1', candidate_id: 'cust1', occurred_at: iso(3) });
  const page = person('cust1'), before = await call(page, '/api/changes');
  assert(before.id > 0);
  await give(anna, [given('role', 'r1', null, 'ben'), given('support', 's1', null, 'ben')]); await setLead(anna, [{ id: 'cust1', was: 'anna@example.com' }], 'ben');
  assert.deepEqual(await call(page, '/api/changes'), before);
  assert.doesNotMatch(JSON.stringify(await call(page, '/api/application-service/export')), /ben@|anna@/, 'the export names nobody of the team');
}

// ---------- Sharing out ----------
{
  const share = (data, more = {}) => call(olga, '/api/staff/work/share', { data: { preview: true, what: 'roles', from: 'shared', people: ['anna@example.com', 'ben@example.com'], ...data }, ...more });
  const roles = () => many("SELECT match_id AS id, candidate_id AS customer, assignee_email AS own, due_on AS due FROM applydesk_queue ORDER BY match_id");
  fresh(); for (const id of ['cust3', 'cust4']) customer(id);
  for (const [who, n] of [['cust1', 5], ['cust2', 3], ['cust3', 3], ['cust4', 1]]) for (let i = 0; i < n; i += 1) add.role(who + '-' + i, who);
  // The customer with the most roles first, to who has the fewest; equal numbers by the alphabet. Roles of one customer stay together.
  let look = await share({ due: '2026-12-30' });
  assert.deepEqual([look.people, look.left, look.why], [[{ email: 'anna@example.com', gets: 6, open: 6, limit: null }, { email: 'ben@example.com', gets: 6, open: 6, limit: null }], 0, []]);
  assert.deepEqual([roles().filter(({ own }) => own).length, logged().length], [0, 0], 'a preview writes nothing');
  assert.equal((await share({ due: '2026-12-30' })).plan, look.plan, 'the same input gives the same');
  assert.notEqual((await share({ due: '2026-12-31' })).plan, look.plan);
  let done = await share({ due: '2026-12-30', preview: false, plan: look.plan });
  assert.deepEqual([done.changed.length, done.refused], [12, []]);
  assert.deepEqual([...new Set(roles().map(({ customer, own, due }) => customer + ' ' + own + ' ' + due))].sort(), ['cust1 anna@example.com 2026-12-30', 'cust2 ben@example.com 2026-12-30', 'cust3 ben@example.com 2026-12-30', 'cust4 anna@example.com 2026-12-30'], 'the result is what the preview said');
  assert.equal((await give(olga, done.undo)).changed.length, 12);
  assert.deepEqual([...new Set(roles().map(({ own, due }) => own + ' ' + due))], ['null null'], 'undo');

  // Something changed since the preview: 409 with a new one, and nothing is written. Something that does not matter for it does not stop it.
  look = await share();
  add.task('other', { assignee_email: 'ben@example.com' }); sql.exec("UPDATE applydesk_queue SET state = 'applied' WHERE match_id = 'cust4-0'");
  const no = await share({ preview: false, plan: look.plan }, { status: 409 });
  assert.deepEqual([no.people.map(({ gets }) => gets), no.plan === look.plan, roles().filter(({ own }) => own).length], [[5, 6], false, 0]);
  await share({ preview: false, plan: no.plan });
  sql.exec("UPDATE applydesk_queue SET assignee_email = NULL");

  // The limit of the day: who is full gets no more, and a customer is split only when nobody has room for all.
  put('staff_people', { email: 'anna@example.com', daily_limit: 5, updated_by: 'x', updated_at: iso() }); put('staff_people', { email: 'ben@example.com', daily_limit: 5, updated_by: 'x', updated_at: iso() });
  look = await share({ due: '2026-12-30' });
  assert.deepEqual([look.people.map(({ email, gets, limit }) => [email, gets, limit]), look.left, look.why], [[['anna@example.com', 5, 5], ['ben@example.com', 5, 5]], 1, ['Anna reached 5 for that day', 'Ben reached 5 for that day']]);
  // Sent today, late and due today count for today; for another day only what is due then.
  add.followUp('sent', 'cust4', null, { created_at: iso(2), recorded_by: 'anna@example.com' }); add.role('late', 'cust4', { assignee_email: 'anna@example.com', due_on: '2026-12-28' }); add.role('that-day', 'cust4', { assignee_email: 'anna@example.com', due_on: '2026-12-30' });
  assert.deepEqual([(await share()).people[0].gets, (await share({ due: '2026-12-30' })).people[0].gets, (await share({ due: '2026-12-31' })).people[0].gets], [3, 4, 5]);
  // Away on that day: left out, with the reason. A role somebody has open, and one that is over, are left out too.
  sql.exec("UPDATE staff_people SET away_from = '2026-12-30', away_until = '2027-01-01', daily_limit = NULL WHERE email = 'ben@example.com'");
  assert.deepEqual((await share({ due: '2026-12-31' })).why.slice(0, 2), ['Ben is away that day', 'Anna reached 5 for that day']);
  assert.equal((await share({ due: '2027-01-04' })).people.length, 2);
  sql.exec('DELETE FROM staff_people'); sql.prepare("UPDATE applydesk_queue SET taken_by = 'ben@example.com', taken_at = ? WHERE match_id = 'cust2-0'").run(iso(1)); sql.exec("UPDATE matches SET closed_at = 'x' WHERE id = 'cust2-1'");
  look = await share();
  assert.deepEqual([look.people.reduce((sum, { gets }) => sum + gets, 0), look.left, look.why], [9, 1, ['1 role is open with somebody now', '1 role waits or is over']]);
  // One person's roles, and ticked ones.
  assert.equal((await share({ from: 'anna@example.com', people: ['ben@example.com'] })).people[0].gets, 2);
  look = await share({ from: ['cust1-0', 'cust1-1', 'gone'], people: ['ben@example.com'] });
  assert.deepEqual([look.people[0].gets, (await share({ from: ['cust1-0', 'cust1-1', 'gone'], people: ['ben@example.com'], preview: false, plan: look.plan })).changed.map(({ id }) => id)], [2, ['cust1-0', 'cust1-1']]);

  // Customers without a lead, balanced by open roles and by number. It answers like a new lead does, undo included.
  look = await share({ what: 'customers' });
  assert.deepEqual([look.people.map(({ gets }) => gets), look.left], [[2, 2], 0]);
  done = await share({ what: 'customers', preview: false, plan: look.plan });
  assert.deepEqual([done.changed.length, one('SELECT COUNT(*) AS n FROM candidates WHERE lead_email IS NULL').n], [4, 0]);
  assert.equal((await share({ what: 'customers', from: 'anna@example.com', people: ['ben@example.com'] })).people[0].gets, 2);
  await call(olga, '/api/staff/work/leads', { data: { customers: done.undo } });
  assert.equal(one('SELECT COUNT(*) AS n FROM candidates WHERE lead_email IS NULL').n, 4);
  await places([...many("SELECT 'role ' || q.match_id AS id FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.state = 'ready-to-decide' AND m.closed_at IS NULL").map(({ id }) => id), 'task other']);

  for (const data of [{ what: 'tasks' }, { from: 'x' }, { from: [] }, { people: [] }, { people: ['bea@example.com'] }, { people: ['who@example.com'] }, { due: '2026-12-01' }, { preview: false }, { from: 'who@example.com' }]) await share(data, { status: 422 });
}

// ---------- Somebody leaves the team or gets the role "bookings" ----------
const access = (data, more = {}) => call(olga, '/api/staff/access', { method: 'PUT', data, ...more });
{
  const everything = () => { work(); lead('cust1', 'ben'); lead('cust2', 'anna'); own('role', 'r4', 'ben'); own('support', 's2', 'ben'); own('website', 'w1', 'ben'); own('website', 'w3', 'ben'); own('call', 'k2', 'ben'); own('task', 't2', 'ben'); own('task', 't4', 'ben'); own('chat', 'c1', 'ben'); own('role', 'r1', 'anna'); };
  const given = () => logged().filter(({ action }) => action === 'Work of a teammate given on').map(({ who, subject, customer, details }) => [who, subject, customer, details]);
  // Without a choice nothing moves and all is on the shared list, or with the lead of the customer.
  everything();
  assert.equal((await access({ email: 'ben@example.com', enabled: false })).given, undefined);
  let now = await places();
  assert.deepEqual([having(now, 'ben'), ['role r2', 'role r4', 'support s1', 'website w1', 'task t2', 'chat c1'].map((item) => now[item])], [[], [null, 'anna', null, null, null, null]]);
  assert.deepEqual(given(), []);
  // Given on later: he is off the team already.
  assert.deepEqual((await access({ email: 'ben@example.com', enabled: false, giveTo: 'anna@example.com' })).given, { customers: 1, roles: 1, messages: 1, website: 1, calls: 1, tasks: 1, chats: 1 });
  now = await places();
  const left = EVERY.filter((item) => !['draft d2', 'task t1', 'chat c2', 'website w5', 'service cust2:linkedin'].includes(item)); // w5, d2: nobody's; t1, c2: Bea's
  assert.deepEqual(having(now, 'anna'), [...left, 'service cust2:linkedin'].sort());
  assert.deepEqual(given(), [['olga@example.com', 'ben@example.com', null, { to: 'anna@example.com', customers: 1, roles: 1, messages: 1, website: 1, calls: 1, tasks: 1, chats: 1 }]]);
  // She leads both customers now, so nothing of theirs has her as its own person. What is over keeps the name.
  assert.deepEqual([one("SELECT COUNT(*) AS n FROM applydesk_queue WHERE assignee_email IS NOT NULL").n, one("SELECT assignee_email AS a FROM support_messages WHERE id = 's2'").a, one("SELECT assignee_email AS a FROM public_enquiries WHERE id = 'w3'").a, one("SELECT assignee_email AS a FROM staff_tasks WHERE id = 't4'").a], [0, null, 'ben@example.com', 'ben@example.com']);
  // The same again finds nothing and writes no line.
  assert.deepEqual(Object.values((await access({ email: 'ben@example.com', enabled: false, giveTo: 'olga@example.com' })).given), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(given().length, 1);
  // Both in one request.
  everything();
  const both = await access({ email: 'ben@example.com', enabled: false, giveTo: 'Olga@example.com' });
  assert.deepEqual([both.member.enabled, both.given.customers, given().length], [false, 1, 1]);
  now = await places();
  assert.deepEqual(['role r2', 'role r4', 'website w1', 'chat c1', 'role r1'].map((item) => now[item]), ['olga', 'olga', 'olga', 'olga', 'anna']);
  // The role "bookings": customers, roles, messages and calls go, the rest stays.
  everything();
  assert.deepEqual((await access({ email: 'ben@example.com', enabled: true, role: 'bookings', giveTo: 'anna@example.com' })).given, { customers: 1, roles: 1, messages: 1, calls: 1 });
  now = await places();
  assert.deepEqual([having(now, 'ben'), now['role r2'], now['call k2']], [['chat c1', 'task t2', 'website w1'], 'anna', 'anna']);
  // His work may now go to somebody with "bookings" too.
  assert.deepEqual((await access({ email: 'ben@example.com', enabled: false, giveTo: 'bea@example.com' })).given, { website: 1, tasks: 1, chats: 1 });
  assert.deepEqual(having(await places(), 'bea'), ['chat c1', 'chat c2', 'task t1', 'task t2', 'website w1']);
  // Also a role that waits for the customer: it comes back later, and then to who has his work now.
  everything(); own('role', 'r6', 'ben'); lead('cust1', 'olga');
  assert.deepEqual((await access({ email: 'ben@example.com', enabled: false, giveTo: 'anna@example.com' })).given, { customers: 0, roles: 2, messages: 1, website: 1, calls: 1, tasks: 1, chats: 1 });
  assert.equal(given()[0][3].roles, 2, 'the log says the same number');
  sql.exec("UPDATE applydesk_queue SET state = 'needs-person' WHERE match_id = 'r6'");
  assert.equal((await places([...EVERY, 'role r6']))['role r6'], 'anna');
  // Refused, and then nothing has changed.
  everything();
  for (const [data, text] of [[{ enabled: true, role: 'admin', giveTo: 'anna@example.com' }, /keeps their work/], [{ enabled: false, giveTo: 'ben@example.com' }, /somebody else/], [{ enabled: false, giveTo: 'bea@example.com' }, /Bea/], [{ enabled: false, giveTo: 'cust1@example.com' }, /./], [{ enabled: false, giveTo: 'nobody' }, /./]])
    assert.match((await access({ email: 'ben@example.com', ...data }, { status: 422 })).error, text);
  assert.deepEqual([one("SELECT enabled FROM booking_access WHERE email = 'ben@example.com'").enabled, one("SELECT lead_email AS l FROM candidates WHERE id = 'cust1'").l, given().length], [1, 'ben@example.com', 0]);
  await call(anna, '/api/staff/access', { method: 'PUT', data: { email: 'ben@example.com', enabled: false, giveTo: 'anna@example.com' }, status: 403 });
}

// ---------- The software's own tasks, and who a row of the Apply queue is with ----------
{
  work();
  const task = (title) => one('SELECT assignee_email AS own, candidate_id AS customer, match_id AS role FROM staff_tasks WHERE title = ?', title);
  await made.applydeskOwnerTask(env, DB, iso(), 'Nobody leads', '', { dedupe: false, customer: 'cust1', role: 'r1' });
  assert.deepEqual(task('Nobody leads'), { own: 'olga@example.com', customer: 'cust1', role: 'r1' }, 'as before: the owner of the queue');
  lead('cust1', 'anna');
  await made.applydeskOwnerTask(env, DB, iso(), 'Anna leads', '', { dedupe: false, customer: 'cust1' });
  await made.applydeskOwnerTask(env, DB, iso(), 'About no customer', '', { dedupe: false });
  assert.deepEqual([task('Anna leads'), task('About no customer')], [{ own: null, customer: 'cust1', role: null }, { own: 'olga@example.com', customer: null, role: null }]);
  const at = await places([...EVERY, ...many("SELECT 'task ' || id AS id FROM staff_tasks WHERE created_by = 'applydesk'").map(({ id }) => id)]);
  assert.equal(at['task ' + one("SELECT id FROM staff_tasks WHERE title = 'Anna leads'").id], 'anna');
  // An email about a new task goes only when that is on, and only when the task has a person of its own: nothing is queued for one that is with a lead.
  const bridge = { ...env, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40) }, site = { origin, email: 'gradharbour@example.com' };
  const reply = (customer) => made.applydeskOwnerTask(bridge, DB, iso(), 'Reply needed', '', { dedupe: false, customer });
  await reply('cust2'); assert.equal(one('SELECT COUNT(*) AS n FROM crm_jobs').n, 0, 'off as standard');
  put('crm_settings', { key: 'tasks', value: '{"assignMail":true}', updated_by: 'x', updated_at: iso() });
  await reply('cust1'); assert.equal(one('SELECT COUNT(*) AS n FROM crm_jobs').n, 0, 'with the lead: nothing is queued, so nothing stands as skipped');
  await reply('cust2');
  const job = one('SELECT ref_id AS refId, recipient FROM crm_jobs');
  assert.deepEqual((await made.crmRenderTaskMail(bridge, job, site)).payload?.to, ['olga@example.com']);
  own('task', job.refId, 'ben'); assert.equal((await made.crmRenderTaskMail(bridge, job, site)).skip, 'the task was given to someone else', 'given on before the email went');
  own('task', job.refId, 'olga'); assert.deepEqual((await made.crmRenderTaskMail(bridge, job, site)).payload.to, ['olga@example.com']);
  own('task', 't2', null); assert.equal((await made.crmRenderTaskMail(bridge, { refId: 't2', recipient: 'olga@example.com' }, site)).skip, 'the task was given to someone else', 'a task by hand that nobody has');
  sql.exec("DELETE FROM staff_tasks WHERE title = 'Reply needed'");
  // A role that needs a person: its task knows the customer and the role, and the role stands for it.
  sql.exec("UPDATE applydesk_queue SET state = 'needs-person', reason = 'captcha', needs_person_at = state_at WHERE match_id = 'r2'");
  await made.applydeskNotifyNeedsPerson(DB, env, await made.applydeskQueueRow(DB, 'r2'), true);
  assert.deepEqual(one("SELECT t.assignee_email AS own, t.candidate_id AS customer, t.match_id AS role FROM staff_tasks t JOIN applydesk_queue q ON q.task_id = t.id WHERE q.match_id = 'r2'"), { own: null, customer: 'cust1', role: 'r2' });
  // A task a teammate writes with the address of a customer on it is about that customer.
  await call(anna, '/api/staff/tasks', { status: 201, data: { title: 'By hand', contactEmail: 'CUST2@example.com' } });
  assert.equal(task('By hand').customer, 'cust2');
  await call(anna, '/api/staff/tasks/' + one("SELECT id FROM staff_tasks WHERE title = 'By hand'").id, { method: 'PATCH', data: { title: 'By hand', contactEmail: null } });
  assert.equal(task('By hand').customer, null);
  // The rows of the Apply queue and the list of customers say who has it.
  own('role', 'r4', 'ben'); lead('cust2', 'olga');
  const rows = Object.fromEntries((await call(anna, '/api/staff/apply-queue')).items.map((item) => [item.matchId, [item.own, item.lead, item.person]]));
  assert.deepEqual([rows.r1, rows.r4, rows.r5], [[null, 'anna@example.com', 'anna@example.com'], ['ben@example.com', 'olga@example.com', 'ben@example.com'], [null, 'olga@example.com', 'olga@example.com']]);
  assert.equal((await call(ben, '/api/staff/apply-queue/r4')).item.person, 'ben@example.com');
  // The Apply queue of one person holds the same roles as the rows say, with the numbers of those roles. Cover and access count as everywhere.
  own('role', 'r3', 'anna'); customer('cust3'); add.role('free', 'cust3');
  const whose = async (name) => { const { items, counts } = await call(anna, '/api/staff/apply-queue?whose=' + name); assert.equal(items.length, Object.values(counts).reduce((sum, n) => sum + n, 0), name); return items.map(({ matchId }) => matchId).sort(); };
  const all_ = async () => (await call(anna, '/api/staff/apply-queue')).items, same = async () => { const rows_ = await all_(); for (const name of ['anna', 'ben', 'olga']) assert.deepEqual(await whose(mail(name)), rows_.filter(({ person: p }) => p === mail(name)).map(({ matchId }) => matchId).sort(), name); assert.deepEqual(await whose('none'), rows_.filter(({ person: p }) => !p).map(({ matchId }) => matchId).sort()); };
  await same(); assert.deepEqual([await whose('none'), await whose('mine'), await whose(mail('ben'))], [['free'], await whose(mail('anna')), ['r4']]);
  assert.deepEqual((await call(anna, '/api/staff/apply-queue?whose=mine&customer=cust1&search=Company r3&state=needs-person')).items.map(({ matchId }) => matchId), ['r3']);
  put('staff_people', { email: 'ben@example.com', away_from: '2026-12-28', away_until: '2026-12-31', cover_email: 'anna@example.com', updated_by: 'x', updated_at: iso() }); await same(); assert.ok((await whose('mine')).includes('r4'), 'covered');
  sql.exec('DELETE FROM staff_people'); sql.exec("UPDATE booking_access SET enabled = 0 WHERE email = 'ben@example.com'");
  assert.deepEqual((await whose(mail('olga'))).includes('r4'), true, 'back to the lead'); sql.exec("UPDATE booking_access SET enabled = 1");
  await call(anna, '/api/staff/apply-queue?whose=gone@example.com', { status: 422 });
  // A task that is with the lead of its customer names who has it, on the page of the tasks, in the customer's window and for the person.
  await call(anna, '/api/staff/tasks', { status: 201, data: { title: 'For the lead', contactEmail: 'cust2@example.com' } });
  const lines = (await call(anna, '/api/staff/tasks')).tasks, his = lines.find(({ title }) => title === 'For the lead');
  assert.deepEqual([his.assignee, his.lead, his.person], [null, 'olga@example.com', 'olga@example.com']);
  assert.deepEqual((({ lead: l, person: p }) => [l, p])(lines.find(({ id }) => id === 't1')), [null, 'bea@example.com']);
  assert.ok((await call(anna, '/api/staff/tasks?assignee=olga@example.com')).tasks.some(({ title }) => title === 'For the lead'), 'the filter finds what the line says');
  assert.equal((await call(olga, '/api/staff/tasks/' + his.id, { method: 'PATCH', data: { title: 'For the lead now' } })).person, 'olga@example.com');
  assert.deepEqual([...new Set((await call(bea, '/api/staff/tasks')).tasks.map(({ assignee, lead: l, person: p }) => [assignee, l, p].join()))], ['bea@example.com,,bea@example.com'], 'bookings hears of no lead');
  await call(anna, '/api/staff/tasks', { status: 201, data: { title: 'For Bea', contactEmail: 'cust2@example.com', assignee: 'bea@example.com' } });
  const hers = async (who) => (await call(who, '/api/staff/tasks')).tasks.find(({ title }) => title === 'For Bea');
  assert.deepEqual([(await hers(anna)).lead, (await hers(anna)).person, (await hers(bea)).lead, (await call(bea, '/api/staff/tasks/' + (await hers(bea)).id)).task.lead], ['olga@example.com', 'bea@example.com', null, null], 'the menu knows who gets it back, bookings hears of no lead');
  assert.deepEqual((await call(anna, '/api/staff/candidates/cust2/file')).file.tasks.filter(({ title }) => title.startsWith('For ')).map(({ title, person: p }) => [title, p]).sort(), [['For Bea', 'bea@example.com'], ['For the lead now', 'olga@example.com']]);
  // The roles in a customer's window say who does them, by the same rule as the Apply queue.
  const roles_ = (await call(anna, '/api/staff/candidates/cust1/progress')).applications, queue_ = (await call(anna, '/api/staff/apply-queue?customer=cust1')).items;
  assert.ok(queue_.length > 1); for (const { matchId, own: o, lead: l, person: p } of queue_) assert.deepEqual((({ own: a, lead: b, person: c }) => [a, b, c])(roles_.find(({ id }) => id === matchId)), [o, l, p], matchId);
  assert.equal((await call(anna, '/api/staff/candidates/cust2/file')).file.tasks.find(({ title }) => title === 'For the lead now').lead, 'olga@example.com');
  assert.match(JSON.stringify(await call(anna, '/api/staff/crm/person?email=cust2@example.com')), /For olga@example.com \(lead\)/);
  assert.equal((await call(anna, '/api/staff/progress')).customers.find(({ id }) => id === 'cust1').lead, 'anna@example.com');
  // The lists of Messages say who has each message, find those of one person, and name no lead to "bookings".
  own('website', 'w1', 'bea'); own('website', 'w2', null); own('support', 's1', 'ben'); own('support', 's2', null);
  for (const [path, list, all, mine, free] of [['support', 'messages', { s1: 'ben', s2: 'olga', s3: 'anna' }, ['s3'], []], ['contact', 'enquiries', { w1: 'bea', w2: 'anna', w3: null, w5: null }, ['w2'], ['w3', 'w5']]]) {
    const read = async (query = '', who = anna) => (await call(who, '/api/staff/' + path + '?' + query))[list], names = (items) => items.map(({ id }) => id).filter((id) => id in all).sort();
    assert.deepEqual(Object.fromEntries((await read()).filter(({ id }) => id in all).map(({ id, person: p }) => [id, p && p.split('@')[0]]).sort()), all, path);
    assert.deepEqual([names(await read('whose=mine')), names(await read('whose=none'))], [mine, free], path);
  }
  const seen = (await call(bea, '/api/staff/contact')).enquiries;
  assert.ok(seen.every((item) => !('lead' in item)) && !JSON.stringify(seen).includes('anna@example.com'), 'bookings hears of no lead');
  assert.deepEqual((await call(bea, '/api/staff/contact?whose=mine')).enquiries.map(({ id }) => id), ['w1']);
  // Asking for the messages of a lead would tell whose customers they are: bookings finds by the own person only, as its lines say it.
  assert.deepEqual((await call(bea, '/api/staff/contact?whose=anna@example.com')).enquiries, [], 'bookings can not ask for the messages of a lead');
  assert.deepEqual((await call(bea, '/api/staff/contact?whose=none')).enquiries.map(({ id }) => id).filter((id) => ['w1', 'w2', 'w3', 'w5'].includes(id)).sort(), ['w3', 'w5'], 'what a lead has is not offered as free, or two people would answer it');
  assert.equal((await call(anna, '/api/staff/contact?whose=mine')).total, 1, 'the number follows the filter');
  await call(anna, '/api/staff/support?whose=gone@example.com', { status: 422 });
  assert.equal((await call(anna, '/api/staff/mail-drafts')).drafts.find(({ id }) => id === 'd1').person, 'anna@example.com');
}

// ---------- To follow up: once ----------
{
  const start = () => { work(); sql.exec('DELETE FROM applydesk_queue'); for (const id of ['f1', 'f2']) put('applydesk_queue', { match_id: 'm-' + id, candidate_id: id === 'f1' ? 'cust1' : 'cust2', state: 'applied', state_at: iso(99), updated_at: iso(99) }); sql.prepare('UPDATE applications SET created_at = ?').run(iso(24 * 9)); sql.exec("UPDATE applications SET follow_up_on = NULL WHERE id = 'f2'"); };
  const titles = () => many("SELECT title FROM staff_tasks WHERE created_by = 'applydesk' ORDER BY title").map(({ title }) => title);
  start();
  await made.applydeskFollowUps(env, DB, iso());
  assert.deepEqual(titles(), ['Follow up: Company f2'], 'no task for one with a follow-up day');
  // A task from before leads and own persons is still there.
  await made.applydeskOwnerTask(env, DB, iso(), 'Follow up: Company f1', '', { dedupe: false, customer: 'cust1', role: 'm-f1' });
  const items = [...(await call(olga, '/api/staff/work?person=shared')).items, ...(await call(olga, '/api/staff/work')).items].map(({ kind, title, id }) => kind === 'follow-up' ? kind + ' ' + id : title);
  assert.deepEqual(['follow-up f1', 'Follow up: Company f1', 'Follow up: Company f2'].map((item) => items.includes(item)), [true, false, true], 'the application with a follow-up day stands there once');
  // The follow-up stands for the task only while there is one: an application that is over shows its task, or nobody would see it.
  sql.exec("UPDATE applications SET status = 'rejected' WHERE id = 'f1'");
  const over = [...(await call(olga, '/api/staff/work?person=shared')).items, ...(await call(olga, '/api/staff/work')).items];
  assert.deepEqual([over.some(({ id }) => id === 'f1'), over.filter(({ title }) => title === 'Follow up: Company f1').length], [false, 1]);
}

// ---------- The emails ----------
{
  const site = { ...env, GRADHARBOUR_RESEND_KEY: 're_' + 'k'.repeat(24) }, sent = [];
  let answer = 200;
  globalThis.fetch = async (url, { body, headers }) => { assert.equal(String(url), 'https://api.resend.com/emails'); const { to, subject, text } = JSON.parse(body); sent.push({ to: to.join(), subject, text, key: headers['idempotency-key'] }); return new Response('{}', { status: answer }); };
  const to = () => sent.splice(0).map((one_) => one_.to.split('@')[0]).sort();
  // One in the morning: on a working day, from the hour of the setting (a quarter past eight), to who has something for today.
  work(); lead('cust1', 'anna'); lead('cust2', 'ben'); own('task', 't1', 'ben'); own('chat', 'c2', 'ben');
  add.call('k9', 'cust1', { starts_at: '2026-12-29T14:00:00.000Z' }); sql.exec("UPDATE applydesk_queue SET due_on = '2026-12-28' WHERE match_id IN ('r1', 'r2')"); sql.exec("UPDATE applydesk_queue SET due_on = '2026-12-29' WHERE match_id = 'r3'");
  clock = RealDate.parse('2026-12-29T08:15:00.000Z');
  dbCalls = 0;
  await Promise.all([made.workMorning(site, iso()), made.workMorning(site, iso())]);
  const first = sent.find((one_) => one_.to === 'anna@example.com'), counts = (await call(anna, '/api/staff/work')).counts;
  assert.deepEqual(to(), ['anna', 'ben'], 'one each, though it ran twice at once; nothing to do, no email');
  assert.ok(first.text.startsWith('You have ' + (counts.late + counts.today) + ' things for today: '), first.text);
  assert.match(first.text, /: 3 roles, 1 call at 14:00, 1 follow-up\. 2 are late\./); assert.doesNotMatch(first.text + first.subject, /cust1|Name of|Company/, 'no customer is named');
  const numbers = [...first.text.split('.')[0].split(': ')[1].matchAll(/(\d+) [a-zA-Z-]+/g)].reduce((sum, [, n]) => sum + Number(n), 0);
  assert.equal(numbers, counts.late + counts.today, 'the parts add up: ' + first.text);
  clock += 3600000; await made.workMorning(site, iso()); assert.deepEqual(to(), [], 'once a day');
  // The next day the service for emails is down: three tries, an hour apart, and no more. When it is back in time, it goes.
  const morning = async (at) => { clock = RealDate.parse(at); await made.workMorning(site, iso()); return to(); };
  answer = 500;
  assert.deepEqual([await morning('2026-12-30T07:15:00.000Z'), await morning('2026-12-30T08:15:00.000Z'), await morning('2026-12-30T09:15:00.000Z')], [[], ['anna', 'ben'], ['anna', 'ben']]);
  answer = 200;
  assert.deepEqual([await morning('2026-12-30T10:15:00.000Z'), await morning('2026-12-30T11:15:00.000Z')], [['anna', 'ben'], []]);
  assert.deepEqual(many("SELECT key, value FROM automation_state WHERE key LIKE 'work-day:%' ORDER BY key"), ['anna', 'ben'].map((name) => ({ key: 'work-day:2026-12-30:' + mail(name), value: 'sent' })), 'the marks of the day before are gone');
  // Weekend, a public holiday (1 January), somebody away, somebody who has it off, everybody off, another hour.
  assert.deepEqual([await morning('2027-01-01T08:15:00.000Z'), await morning('2027-01-02T08:15:00.000Z')], [[], []]);
  put('staff_people', { email: 'anna@example.com', away_from: '2027-01-04', away_until: '2027-01-04', cover_email: 'ben@example.com', updated_by: 'x', updated_at: iso() }); put('staff_people', { email: 'olga@example.com', daily_mail: 0, updated_by: 'x', updated_at: iso() }); own('call', 'k2', 'olga');
  assert.deepEqual(await morning('2027-01-04T08:15:00.000Z'), ['ben'], 'the cover hears of it');
  const setting = (value) => sql.prepare("INSERT OR REPLACE INTO crm_settings (key, value, updated_at, updated_by) VALUES ('work', ?, 'x', 'x')").run(JSON.stringify(value));
  setting({ mailHour: 9 });
  assert.deepEqual([await morning('2027-01-05T08:15:00.000Z'), await morning('2027-01-05T09:15:00.000Z')], [[], ['anna', 'ben']]);
  sql.exec('DELETE FROM crm_settings'); sql.exec('DELETE FROM staff_people');

  // A role needs a person now: to who has it, one an hour for each; nobody has it: to the owner of the queue. Not for a paused customer.
  clock = RealDate.parse('2026-12-29T10:00:00.000Z');
  work(); lead('cust1', 'anna'); sql.exec('DELETE FROM applydesk_queue');
  const needs = (id, who, ago, more = {}) => add.role(id, who, { state: 'needs-person', reason: 'captcha', needs_person_at: iso(ago), state_at: iso(ago), ...more });
  needs('n1', 'cust1', 2); needs('n2', 'cust2', 2); needs('n3', 'cust1', 1, { assignee_email: 'ben@example.com' }); needs('n4', 'cust1', 1, {}); needs('n5', 'cust1', 30);
  assert.equal(await made.workNeedsDigest(site, iso()), 4);
  assert.deepEqual(sent.map((one_) => [one_.to, one_.subject, ['n1', 'n2', 'n3', 'n4', 'n5'].filter((id) => one_.text.includes('Company ' + id))]).sort(), [['anna@example.com', 'ApplyJet: 2 items need a person', ['n1', 'n4']], ['ben@example.com', 'ApplyJet: 1 item needs a person', ['n3']], ['olga@example.com', 'ApplyJet: 1 item needs a person', ['n2']]]);
  to(); needs('n6', 'cust1', 0.01); clock += 1800000;
  await made.workNeedsDigest(site, iso()); assert.deepEqual(to(), [], 'at most one an hour');
  clock += 1900000;
  await made.workNeedsDigest(site, iso()); assert.deepEqual([sent[0].text.includes('Company n6'), sent[0].text.includes('Company n1'), to()], [true, false, ['anna']], 'each role once');
  clock += 7200000; needs('n7', 'cust1', 0.1);
  put('applydesk_autopilot', { candidate_id: 'cust1', running: 0, started_at: iso(99), daily_cap: 12, version: 1, updated_by: 'x', updated_at: iso(1) });
  await made.workNeedsDigest(site, iso()); assert.deepEqual(to(), [], 'paused');
  sql.exec('DELETE FROM applydesk_autopilot'); setting({ needsMail: false });
  await made.workNeedsDigest(site, iso()); assert.deepEqual(to(), [], 'off in the settings');
  sql.exec('DELETE FROM crm_settings');
  // More than three people: the rest comes with the next pass, five minutes later.
  sql.exec('DELETE FROM applydesk_queue'); sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-digest%'"); sql.exec("INSERT INTO booking_access (email, enabled, role, updated_at) VALUES ('cara@example.com', 1, 'admin', 'x')");
  for (const [n, who] of ['anna', 'ben', 'olga', 'cara'].entries()) needs('p' + n, 'cust2', 1 + n / 10, { assignee_email: who + '@example.com' });
  await made.workNeedsDigest(site, iso()); assert.equal(to().length, 3);
  clock += 300000; await made.workNeedsDigest(site, iso()); assert.equal(to().length, 1);

  // The reminder every few hours counts only what nobody has.
  clock = RealDate.parse('2026-12-29T11:00:00.000Z');
  const remind = async () => { sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-remind%'"); await made.applydeskReminders(site, iso()); return sent.splice(0).filter(({ subject }) => subject.endsWith('for the team')).map(({ to: name, subject }) => [name, subject]); };
  work(); sql.prepare('UPDATE applydesk_queue SET state_at = ?').run(iso(30)); lead('cust1', 'anna'); own('role', 'r4', 'ben');
  assert.deepEqual(await remind(), [['olga@example.com', 'Reminder: 1 role waits for the team']], 'r5 only');
  own('role', 'r5', 'ben');
  assert.deepEqual(await remind(), []);
  sql.exec("UPDATE booking_access SET enabled = 0 WHERE email = 'ben@example.com'");
  assert.deepEqual(await remind(), [['olga@example.com', 'Reminder: 2 roles wait for the team']], 'Ben left');

  // Nobody leads and nothing is given: all as before, to the owner of the queue.
  work(); sql.prepare('UPDATE applydesk_queue SET state_at = ?').run(iso(30));
  assert.deepEqual(await remind(), [['olga@example.com', 'Reminder: 5 roles wait for the team']]);

  // Resend is not set or takes nothing: the company Gmail sends the morning email, one job for each person, written when the bridge takes it.
  for (const [way, status] of [['no Resend key', 200], ['Resend is down', 500]]) {
    work(); lead('cust1', 'anna'); lead('cust2', 'ben'); own('task', 't1', 'ben'); own('chat', 'c2', 'ben'); sql.exec("UPDATE applydesk_queue SET due_on = '2026-12-29' WHERE match_id = 'r1'"); sent.length = 0; answer = status; clock = RealDate.parse('2026-12-29T08:15:00.000Z');
    const gmail = { ...site, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40), ...(status === 200 ? { GRADHARBOUR_RESEND_KEY: '' } : {}) }, home = () => ({ origin, email: 'gradharbour@example.com' });
    await made.workMorning(gmail, iso()); clock += 3600000; await made.workMorning(gmail, iso());
    const jobs = many('SELECT topic, ref_id AS refId, recipient, dedupe FROM crm_jobs ORDER BY recipient');
    assert.deepEqual(jobs.map(({ topic, recipient, dedupe }) => [topic, recipient, made.crmJobLabel(topic, dedupe)]), ['anna@example.com', 'ben@example.com'].map((email) => ['form-alert', email, 'Morning email']), way);
    const round = home(); dbCalls = 0;
    const [hers, his] = [await made.workRenderMorning(gmail, jobs[0], round), await made.workRenderMorning(gmail, jobs[1], round)];
    assert.ok(dbCalls <= 3, 'counted once for all: ' + dbCalls);
    assert.deepEqual([hers.payload.to, his.payload.to, hers.payload.text.includes('/staff#my-work')], [['anna@example.com'], ['ben@example.com'], true]); assert.match(hers.payload.subject, /^Your work today: /);
    put('staff_people', { email: 'ben@example.com', daily_mail: 0, updated_by: 'x', updated_at: iso() });
    assert.equal((await made.workRenderMorning(gmail, jobs[1], home())).skip, 'the morning email is off');
    lead('cust1', 'ben'); own('chat', 'c2', 'anna'); sql.exec("UPDATE wa_chats SET state = 'closed'");
    assert.equal((await made.workRenderMorning(gmail, jobs[0], home())).skip, 'nothing is due any more');
    clock += 86400000; assert.equal((await made.workRenderMorning(gmail, jobs[0], home())).skip, 'the day is over');
  }
  answer = 200; sent.length = 0;

  // The hourly run holds the morning email.
  work(); own('role', 'r1', 'anna'); clock = RealDate.parse('2026-12-29T08:15:00.000Z');
  const later = [];
  await worker.scheduled({ cron: '15 * * * *', scheduledTime: clock }, site, { waitUntil: (job) => later.push(job) }); await Promise.all(later);
  assert.ok(sent.some(({ subject }) => /^Your work today: 1 thing/.test(subject)), 'sent by the hourly run: ' + sent.map(({ subject }) => subject));
  globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);
  clock = RealDate.parse('2026-12-29T10:00:00.000Z');
}

// ---------- 10 teammates, 200 customers, 20,000 roles ----------
// Calls are always counted. With MINIFLARE=<its dist/src/index.js> the same database is opened by D1's own engine on this PC, which says how many rows it reads.
{
  const TEAM = [...Array(10)].map((_, n) => 'mate' + n + '@example.com'), pad = (n) => String(n).padStart(3, '0');
  let miniflare = null, folder = null;
  if (process.env.MINIFLARE) {
    const { mkdtemp } = await import('node:fs/promises'), { join } = await import('node:path'), { tmpdir } = await import('node:os'), { pathToFileURL } = await import('node:url');
    const kit = await import(pathToFileURL(process.env.MINIFLARE).href), { Miniflare, convertV4MiniflareOptions } = { ...kit.default, ...kit };
    folder = await mkdtemp(join(tmpdir(), 'team-work-'));
    const open = async () => { globalThis.Date = RealDate; globalThis.fetch = realFetch; miniflare = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', resourcePersistencePath: folder, d1Databases: { DATABASE: 't' } })); return miniflare.getD1Database('DATABASE'); };
    remote = await open(); await remote.prepare('CREATE TABLE zz (a)').run(); await miniflare.dispose(); remote = null;
    const inside = join(folder, 'd1', 'miniflare-D1DatabaseObject'), file = (await readdir(inside)).find((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'));
    sql = new DatabaseSync(join(inside, file)); sql.exec('PRAGMA foreign_keys=ON');
    for (const text of files) sql.exec(text);
    miniflare.again = open;
  } else { sql = new DatabaseSync(':memory:'); sql.exec('PRAGMA foreign_keys=ON'); for (const text of files) sql.exec(text); }
  sql.exec('BEGIN');
  // 0 is the owner, 1 to 7 admins, 8 and 9 bookings. 3 is away and covered by 1, 4 is away without a cover, 2 does at most 10 roles a day.
  TEAM.slice(1).forEach((email, n) => put('booking_access', { email, enabled: 1, role: n > 6 ? 'bookings' : 'admin', updated_at: iso(900) }));
  for (const row of [{ email: TEAM[3], away_from: days(-1), away_until: days(5), cover_email: TEAM[1] }, { email: TEAM[4], away_from: days(-1), away_until: days(5) }, { email: TEAM[2], daily_limit: 10 }]) put('staff_people', { ...row, updated_by: 'x', updated_at: iso(9) });
  for (let c = 0; c < 200; c += 1) {
    const id = 'c_' + pad(c), leader = c < 180 ? TEAM[c % 8] : null;
    customer(id, { lead_email: leader });
    sql.prepare('UPDATE application_permissions SET profile_json = ?, mode = ? WHERE candidate_id = ?').run(JSON.stringify({ visaExpiry: '2028-01-01', answers: 'An answer of about seventy letters, as customers write them in forms. '.repeat(50) }), c % 20 === 9 ? 'paused' : 'active', id);
    if (c % 50 === 13) put('service_deletion_requests', { candidate_id: id, requested_at: iso(1) });
    if (c % 10 < 2) add.service(id, ['cv', 'linkedin'][c % 10]);
    for (let r = 0; r < 100; r += 1) {
      const m = id + '_m' + r, state = r < 4 ? 'ready-to-decide' : r < 6 ? 'ready-to-apply' : r < 7 ? 'needs-person' : r < 8 ? 'waiting-customer' : r < 70 ? 'applied' : 'closed';
      let person = r < 7 && (c * 7 + r) % 5 === 0 ? TEAM[(c + r) % 8] : null; if (person === leader) person = null;
      add.role(m, id, { state, state_at: iso(24 * (r < 8 ? c % 20 === 9 ? 30 : r % 4 : r - 7)), assignee_email: person, due_on: person ? days(r % 3 - 1) : null, ...(state === 'needs-person' ? { reason: 'captcha', task_id: 't_' + m } : {}),
        ...(r === 4 && c % 20 === 0 ? { taken_by: TEAM[(c / 20 + 1) % 8], taken_at: iso(1) } : {}) }, { decision: c % 25 === 2 && r === 1 ? 'declined' : state === 'ready-to-decide' ? 'pending' : 'approved', created_at: iso(24 * r) });
      if (state === 'applied') put('applications', { id: 'a_' + m, match_id: m, status: r % 9 ? 'submitted' : 'rejected', notes: '', evidence_url: '', created_at: iso(24 * (r - 8)), updated_at: iso(24), recorded_by: r % 5 ? TEAM[(c + r) % 8] : null, follow_up_on: r % 30 === 8 ? days(0) : r % 4 === 0 ? days(9) : null });
      if (state === 'needs-person') add.task('t_' + m, { assignee_email: TEAM[0], due_on: days(0), candidate_id: id, match_id: m });
    }
    for (let n = 0; n < 20; n += 1) add.support(id + '_s' + n, id, { created_at: iso(96 * n), ...(n ? { reply: 'ok', replied_at: iso(96 * n - 1) } : {}), assignee_email: n === 0 && c % 9 === 0 ? TEAM[1] : null });
  }
  for (let n = 0; n < 2000; n += 1) add.task('x' + n, { assignee_email: n % 11 ? TEAM[n % 10] : null, candidate_id: n % 3 ? null : 'c_' + pad(n % 200), due_on: days(2 - n % 5), created_at: iso(n % 300), ...(n < 150 ? {} : { status: 'done', done_at: iso(24 * (n - 150) / 10) }) });
  for (let n = 0; n < 3000; n += 1) add.website('e' + n, n % 3 ? 'v' + n + '@example.com' : 'C_' + pad(n % 200) + '@example.com', { created_at: iso(24 * n / 20), ...(n < 30 ? {} : { workflow_status: 'replied', replied_by: TEAM[n % 10], replied_at: iso(24 * (n / 20 - 0.5)) }), spam_status: n % 50 === 7 ? 'spam' : 'clean' });
  for (let n = 0; n < 400; n += 1) add.call('k' + n, n % 4 ? null : 'c_010', { starts_at: iso(-6 * (n - 385) - 0.25), status: n < 380 ? 'done' : 'booked', assignee_email: n % 2 ? TEAM[n % 8] : null });
  for (let n = 0; n < 500; n += 1) put('wa_chats', { id: 'w' + n, wa_id: String(353860000000 + n), state: n < 6 ? 'waiting' : n < 20 ? 'human' : n < 100 ? 'bot' : 'closed', assigned_to: n >= 6 && n < 20 ? TEAM[n % 10] : null, created_at: iso(48), updated_at: iso(24), last_in_at: iso(24) });
  for (let n = 0; n < 600; n += 1) add.draft('d' + n, 'c_' + pad(n % 200), { state: n < 40 ? 'draft' : 'sent', created_at: iso(24) });
  const chief = person('mate0'), first = person('mate1');
  sql.exec('COMMIT');
  if (miniflare) { sql.exec('PRAGMA wal_checkpoint(TRUNCATE)'); sql.close(); remote = await miniflare.again(); clock = RealDate.parse('2026-12-29T10:00:00.000Z'); globalThis.Date = Still; }
  const site = { ...env, GRADHARBOUR_OWNER_EMAIL: TEAM[0] };
  const measure = async (name, most, rows, ...asked) => {
    const answer = await call(...asked);
    console.log(name + ': ' + dbCalls + ' calls with the log-in, ' + (remote ? dbRows + ' rows read, ' : '') + Math.round(JSON.stringify(answer).length / 1024) + ' KB');
    assert(dbCalls <= most, name + ' makes ' + dbCalls + ' database calls'); assert(dbRows <= rows, name + ' reads ' + dbRows + ' rows');
    return answer;
  };
  const LOGIN = 1;
  const mine = await measure('My work with a colleague covered', LOGIN + 2, 12000, first, '/api/staff/work', { on: site });
  assert(mine.counts.kinds.role > 250 && mine.me.covers.some(({ email, until }) => email === TEAM[3] && until), 'a full list: ' + JSON.stringify(mine.counts));
  await measure('The shared list', LOGIN + 2, 14000, first, '/api/staff/work?person=shared', { on: site });
  await measure('One customer again', LOGIN + 2, 1600, first, '/api/staff/work?customers=c_001', { on: site });
  await measure('Work without a customer again', LOGIN + 2, 1700, first, '/api/staff/work?kinds=website,call,chat,task', { on: site });
  const view = await measure('Team view', LOGIN + 2, 21000, chief, '/api/staff/work/team', { on: site });
  // Giving 500 roles, 200 leads, and sharing 500 out. The roles go to somebody who is not their lead.
  const open = remote ? (await remote.prepare("SELECT q.match_id AS id, q.assignee_email AS was FROM applydesk_queue q JOIN application_permissions p ON p.candidate_id = q.candidate_id AND p.mode = 'active' WHERE q.state = 'ready-to-decide' AND q.candidate_id NOT IN (SELECT candidate_id FROM service_deletion_requests) ORDER BY q.match_id LIMIT 500").all()).results
    : many("SELECT q.match_id AS id, q.assignee_email AS was FROM applydesk_queue q JOIN application_permissions p ON p.candidate_id = q.candidate_id AND p.mode = 'active' WHERE q.state = 'ready-to-decide' AND q.candidate_id NOT IN (SELECT candidate_id FROM service_deletion_requests) ORDER BY q.match_id LIMIT 500");
  const gave = await measure('Give 500 roles', LOGIN + 3, 8500, chief, '/api/staff/work/assign', { data: { items: open.map(({ id, was }) => ({ kind: 'role', id, was, to: TEAM[5], due: '2026-12-30' })) }, on: site });
  assert.deepEqual([gave.changed.length + gave.refused.length, gave.refused.every(({ why }) => why === 'This role is over.')], [500, true]);
  const people = [1, 2, 5, 6, 7].map((n) => TEAM[n]);
  const look = await measure('Share 500 out, preview', LOGIN + 2, 19500, chief, '/api/staff/work/share', { data: { preview: true, what: 'roles', from: 'shared', people, due: '2027-01-04' }, on: site });
  await measure('Share 500 out', LOGIN + 3, 21500, chief, '/api/staff/work/share', { data: { preview: false, plan: look.plan, what: 'roles', from: 'shared', people, due: '2027-01-04' }, on: site });
  const led = await measure('New lead for 200 customers', LOGIN + 3, 11500, chief, '/api/staff/work/leads', { data: { customers: [...Array(200)].map((_, c) => ({ id: 'c_' + pad(c), was: c < 180 ? TEAM[c % 8] : null })), to: TEAM[6] }, on: site });
  assert.deepEqual([led.changed.length, led.refused.length], [196, 4], 'four are being deleted');
  // Somebody leaves and all their work goes to a colleague. The counts of the morning email are those of Team view.
  const gone = await measure('Remove a teammate and give their work on', LOGIN + 3, 5000, chief, '/api/staff/access', { method: 'PUT', data: { email: TEAM[6], enabled: false, giveTo: TEAM[7] }, on: site });
  assert.equal(gone.given.customers, 196);
  // Everything open is in exactly one column.
  assert.equal(view.people.reduce((sum, column) => sum + column.open, view.none.open), view.people.concat(view.none).flatMap((column) => Object.values(column.kinds)).reduce((a, b) => a + b, 0));
  remote = null;
  if (miniflare) { await miniflare.dispose(); const { rm } = await import('node:fs/promises'); await rm(folder, { recursive: true, force: true }); }
}
console.log('Team work check passed.');
