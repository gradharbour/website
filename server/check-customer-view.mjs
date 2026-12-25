import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// The customer's own dashboard, opened by the team (customer-view.mjs): owners and admins see exactly what that customer
// sees, nobody else does, nothing can be changed through it, no log-in code or data export comes out of it, and who opened
// it is on record once an hour. Synthetic people only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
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
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map();
const BUCKET = {
  async get(key) { const bytes = files.get(key); return bytes ? { body: bytes, size: bytes.length, arrayBuffer: async () => bytes.buffer, text: async () => new TextDecoder().decode(bytes) } : null; },
  async head(key) { return files.has(key) ? { size: files.get(key).length } : null; },
};

const origin = 'https://gradharbour.example';
const env = { DB, BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'view-check-client', GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'view-check-secret',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
globalThis.fetch = async (url) => assert.fail('Looking at a dashboard calls no outside service: ' + url);
let ip = 1;
function call(path, { method = 'GET', data, cookie, body, type } = {}) {
  const headers = { origin, accept: 'application/json', 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1) };
  if (cookie) headers.cookie = cookie;
  if (data) headers['content-type'] = 'application/json';
  if (type) headers['content-type'] = type;
  return worker.fetch(new Request(origin + path, { method, headers, body: data ? JSON.stringify(data) : body }), env);
}
function sessionFor(accountId, email) {
  const token = randomBytes(32).toString('base64url');
  sql.prepare('INSERT INTO account_sessions VALUES (?, ?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), accountId, email, email,
    new Date(Date.now() + 3600000).toISOString());
  return '__Host-gh_session=' + token;
}
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
const idOf = (email) => 'email:' + createHash('sha256').update(email).digest('hex');
const at = (offset) => new Date(Date.now() + offset * 60000).toISOString();

// Two customers with the same kinds of records, so a mix-up between them would show.
const alice = idOf('alice@example.com');
const bob = idOf('bob@example.com');
const profile = (tag) => ({ name: tag + ' Person', phone: '+353 87 111 1111', city: 'Dublin', roles: tag + ' Analyst', locations: 'Dublin', skills: 'SQL', visaType: 'stamp-1g',
  visaExpiry: '2027-10-01', experience: tag + ' worked with data', facts: tag + ' fact', languages: [] });
function seed(id, tag) {
  const email = tag.toLowerCase() + '@example.com';
  const put = (query, ...args) => sql.prepare(query).run(...args);
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, email, at(-5000));
  put("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES (?, 'customer', ?, ?, 'Signed in', ?, ?, ?)",
    'GH-' + tag, id, email, id, at(-4000), id);
  put('INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, tag + ' Person', tag + ' Dublin', "Master's", tag + ' Analyst', tag + ' SQL', 'Full time', at(-50));
  put('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 9, ?)', id, tag + '-cv', tag + '-base.pdf', at(-49));
  files.set('candidate-cvs/' + tag + '-cv', new TextEncoder().encode('%PDF-' + tag));
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, ?, 'Data Analyst', 'Dublin', ?, ?, 'approved', ?, ?)",
    tag + '-m1', id, tag + ' Bank', 'https://jobs.example/' + tag + '/1', 'Good fit for ' + tag, at(-48), at(-47));
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, ?, 'BI Analyst', 'Cork', ?, '', 'approved', ?, ?)",
    tag + '-m2', id, tag + ' Telecom', 'https://jobs.example/' + tag + '/2', at(-46), at(-46));
  put(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_missing_json, sha256, ats_kind)
    VALUES (?, ?, ?, ?, 9, ?, 88, ?, ?, 'ats-hound')`, tag + '-v1', id, tag + '-m1', tag + '-bank-cv.pdf', at(-45), JSON.stringify([tag + ' Power BI']), 'a'.repeat(64));
  files.set('candidate-cvs/' + tag + '-v1', new TextEncoder().encode('%PDF-' + tag + '-tailored'));
  put(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id, submitted_on, first_interview_at)
    VALUES (?, ?, 'interview', '', ?, ?, ?, ?, ?, ?)`, tag + '-m1', tag + '-m1', 'https://proof.example/' + tag, at(-44), at(-40), tag + '-v1', at(-44).slice(0, 10), at(-40));
  put("INSERT INTO applydesk_queue (match_id, candidate_id, state, reason, note, state_at, updated_at) VALUES (?, ?, 'needs-person', 'code', 'PRIVATE TEAM NOTE', ?, ?)", tag + '-m2', id, at(-39), at(-39));
  put('INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) VALUES (?, ?, ?, ?, ?, ?)', tag + '-s1', id, tag + ' needs help', at(-38), 'We are on it, ' + tag, at(-37));
  for (const text of ['First reply', 'We are on it, ' + tag]) put('INSERT INTO support_replies (message_id, reply, created_at, actor_email) VALUES (?, ?, ?, ?)', tag + '-s1', text, at(-37), 'team-private@example.com');
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, ?, ?, ?)", id, tag + '-cv', JSON.stringify(profile(tag)), at(-36));
  put('INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, ?, ?, ?)', id, tag + '-cv', JSON.stringify({ ...profile(tag), city: 'Cork' }), at(-35));
  put("INSERT INTO candidate_search_preferences (candidate_id, role_family, weekly_goal, permission_type, permission_end) VALUES (?, 'data', 10, 'Stamp 1G', '2027-10-01')", id);
  put('INSERT INTO candidate_links (candidate_id, linkedin_url, updated_at, updated_by) VALUES (?, ?, ?, ?)', id, 'https://www.linkedin.com/in/' + tag.toLowerCase(), at(-34), 'team-private@example.com');
  put("INSERT INTO service_deliverables (candidate_id, service, status, note, updated_by, updated_at) VALUES (?, 'linkedin', 'in_progress', ?, 'team-private@example.com', ?)", id, 'Working on it, ' + tag, at(-33));
  put(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', '2026-12-01', '2027-03-01', 'PRIVATE TEAM NOTE', 'team-private@example.com', ?, 'team-private@example.com', ?)`, tag + '-svc', id, at(-32), at(-32));
  put(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, cv_id, cover_text)
    VALUES (?, ?, ?, ?, 'submitted', '', 1, ?, ?, ?)`, tag + '-m1', id, tag + '-key', JSON.stringify({ company: tag + ' Bank', role: 'Data Analyst', url: 'https://jobs.example/' + tag + '/1' }), at(-31), tag + '-v1', 'Dear ' + tag + ' Bank');
  const meeting = { start: at(3000), end: at(3060), timeZone: 'Europe/Dublin', format: 'Video call', location: '',
    link: 'https://meet.example/' + tag, deadline: null };
  put(`INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject, meeting_json)
    VALUES (?, ?, 'interview', ?, 'Your interview', ?)`, tag + '-m1', tag + '-e1', at(-30), JSON.stringify(meeting));
  put("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES (?, ?, 'SEALED-TOKEN', ?)", id, tag.toLowerCase() + '.jobs@mail.example', at(-30));
}
seed(alice, 'Alice');
seed(bob, 'Bob');
sql.prepare("INSERT INTO booking_access (email, enabled, updated_at, role) VALUES ('admin@example.com', 1, ?, 'admin')").run(at(-10));
const cookies = { owner: sessionFor('google-owner', 'owner@example.com'), admin: sessionFor('google-admin', 'admin@example.com'),
  bookings: sessionFor('google-bookings', 'bookings@example.com'), alice: sessionFor(alice, 'alice@example.com'), bob: sessionFor(bob, 'bob@example.com') };
const view = (id, path) => '/api/staff/candidates/' + encodeURIComponent(id) + '/view/' + path;

// Every address the customer's dashboard reads. The list is made from the page's own scripts below, so a new one cannot be forgotten.
const reads = (tag) => ['progress', 'me/details', 'cv/' + tag + '-cv', 'cv/' + tag + '-v1', 'me/addresses', 'me/reports', 'report/weekly',
  'report/weekly?week=' + at(-10080).slice(0, 10), 'report/monthly', 'sessions/slots', 'changes', 'support', 'support/' + tag + '-s1/replies',
  ...['cover', 'interview-prep', 'interview.ics'].map((paper) => 'application-service/' + tag + '-m1/' + paper)];
// Everything stored, table by table, except the activity log (checked on its own).
const tables = rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'staff_activity'").map((row) => row.name);
const stored = () => Object.fromEntries(tables.map((name) => [name, rows('SELECT * FROM "' + name + '"')]));
const bodyOf = async (response) => Buffer.from(await response.arrayBuffer()).toString('utf8');
const OPENED = 'Customer dashboard viewed';

// 1. Who may look: owners and admins. A Bookings teammate, another customer and a signed-out visitor may not.
for (const [who, status] of [['owner', 200], ['admin', 200], ['bookings', 403], ['bob', 403], [null, 401]]) {
  for (const path of ['session', 'progress', 'me/details', 'cv/Alice-cv']) {
    const response = await call(view(alice, path), { cookie: who && cookies[who] });
    assert.equal(response.status, status, who + ' ' + path);
    if (status !== 200) assert.ok(!(await bodyOf(response)).includes('Alice'), 'a refused view says nothing about the customer');
  }
}
assert.equal((await call(view(idOf('nobody@example.com'), 'session'), { cookie: cookies.owner })).status, 404);
assert.equal((await call(view(idOf('nobody@example.com'), 'progress'), { cookie: cookies.owner })).status, 404);
console.log('Passed who may look: owner and admin yes; Bookings, another customer and a signed-out visitor no; an unknown customer is not found.');

// 2. The session answer names the customer and gives the page no team rights and no right to change anything.
const { user } = await (await call(view(alice, 'session'), { cookie: cookies.owner })).json();
assert.deepEqual(user, { id: alice, email: 'alice@example.com', name: 'Alice Person', role: null, can: [], isStaff: false, canManageAccount: false });

// 3. Every read gives exactly what that customer gets, and stores nothing.
const before = stored();
const customerRows = () => rows("SELECT * FROM staff_activity WHERE actor_kind = 'customer'");
const customerBefore = customerRows();
for (const [id, tag, cookie] of [[alice, 'Alice', cookies.alice], [bob, 'Bob', cookies.bob]]) {
  for (const path of reads(tag)) {
    const own = await call('/api/' + path, { cookie });
    const seen = await call(view(id, path), { cookie: cookies.owner });
    assert.equal(own.status, 200, 'the customer reads ' + path + ': ' + (own.status === 200 ? '' : await own.clone().text()));
    assert.equal(seen.status, 200, 'the team reads ' + path);
    for (const header of ['content-type', 'content-disposition']) assert.equal(seen.headers.get(header), own.headers.get(header), path + ' ' + header);
    assert.match(seen.headers.get('cache-control') || '', /no-store/, path + ' is never stored by a browser');
    // The time of making stands in the calendar file, and the two were made one after the other.
    const [mine, theirs] = [await bodyOf(own), await bodyOf(seen)].map((body) => typeof body === 'string' ? body.replace(/^(DTSTAMP|SEQUENCE):.*$/gm, '$1') : body);
    // Only the ways to the dashboard differ: "All reports" and each application on a report page lead to the look at this customer's dashboard.
    const back = path.startsWith('report/') ? 'href="/dashboard?customer=' + encodeURIComponent(id) + '#' : null;
    if (back) assert.ok(theirs.includes(back), path + ' leads back to this customer');
    assert.equal(back ? theirs.replaceAll(back, 'href="/dashboard#') : theirs, mine, 'the team sees exactly what the customer sees at ' + path);
    for (const secret of [tag === 'Alice' ? 'Bob' : 'Alice', 'team-private@example.com', 'PRIVATE TEAM NOTE', 'SEALED-TOKEN']) {
      assert.ok(!theirs.includes(secret), path + ' must not hold ' + secret);
    }
  }
}
assert.deepEqual(stored(), before, 'looking changes nothing that is stored');
assert.deepEqual(customerRows(), customerBefore, 'looking never counts as something the customer did');
// One customer's file number under another customer's view opens nothing.
for (const path of reads('Bob').filter((path) => path.includes('Bob'))) {
  assert.equal((await call(view(alice, path), { cookie: cookies.owner })).status, 404, path);
}
console.log('Passed the same view: ' + reads('Alice').length + ' addresses give the team exactly what each customer gets, with nothing stored and nothing mixed up.');

// 4. Nothing can be changed, and nothing outside the list can be read: no code box, no data export, no staff or agent route.
// Values that the customer's own addresses take, so a change that got through would also show in what is stored.
const change = { values: { city: 'Cork' }, item: 'linkedin-forwarded', done: true, decision: 'withdraw', matchId: 'Alice-m2', mode: 'paused', revision: 1,
  confirm: true, code: '123456', message: 'Hello' };
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
  for (const path of ['me/details', 'me/details/tick', 'cv', 'cv/Alice-cv', 'support', 'account', 'me/applydesk/code', 'me/applications/stop',
    'me/applydesk/stop', 'matches/Alice-m2/decision', 'application-service', 'application-service/mailbox/connect', 'application-service/deletion',
    'sessions', 'progress']) {
    const response = await call(view(alice, path), { method, cookie: cookies.owner, data: method === 'DELETE' ? undefined : change });
    assert.equal(response.status, 405, method + ' ' + path);
  }
}
for (const path of ['application-service/export', 'application-service/deletion', 'application-service/mailbox', 'application-service/mailbox/connect',
  'application-service/feedback/Alice-m1', 'me/applydesk/code', 'me/details/tick', 'account', 'staff/overview', 'staff/candidates', 'agent/desk',
  'version', '', 'session/', 'progress/', 'cv/', 'cv/a/b', '%2e%2e/staff/overview', 'cv/%2e%2e%2fstaff', 'report', 'unknown',
  // The addresses that tell the customer "Reload this page" (410, customer-dashboard.mjs): a look does not open them either.
  'profile', 'cv', 'cv-versions', 'matches', 'applications', 'applications/Alice-m1/history', 'overview', 'services', 'deliverables', 'linkedin',
  'search-preferences', 'sessions', 'application-service', 'application-service/draft', 'application-service/linkedin-copy', 'me/details-checklist',
  'me/job-accounts']) {
  const response = await call(view(alice, path), { cookie: cookies.owner });
  // An address with a hidden slash is refused as a bad address (400, security.mjs) before it gets this far.
  assert.ok([400, 404].includes(response.status), 'not in the view: ' + path + ' ' + response.status);
}
assert.deepEqual(stored(), before);
assert.deepEqual(customerRows(), customerBefore);
console.log('Passed read only: every change is refused, and codes, the data export and every other address stay closed.');

// 5. Who looked is on record: one line per teammate, customer and hour, filed under the customer.
const opened = () => rows('SELECT actor_kind AS kind, actor_email AS actor, candidate_id AS customer, subject_id AS subject FROM staff_activity WHERE action = ? ORDER BY id', OPENED);
assert.deepEqual(opened(), [{ kind: 'staff', actor: 'owner@example.com', customer: alice, subject: alice }, { kind: 'staff', actor: 'admin@example.com', customer: alice, subject: alice }],
  'one line each for the owner and the admin, however often they looked in this hour');
await call(view(bob, 'session'), { cookie: cookies.owner });
await call(view(alice, 'session'), { cookie: cookies.owner });
assert.equal(opened().length, 3);
sql.prepare("UPDATE staff_activity SET occurred_at = ? WHERE action = ? AND actor_email = 'owner@example.com' AND candidate_id = ?").run(at(-61), OPENED, alice);
await call(view(alice, 'session'), { cookie: cookies.owner });
assert.equal(opened().length, 4, 'an hour later it is on record again');
const { file } = await (await call('/api/staff/candidates/' + encodeURIComponent(alice) + '/file', { cookie: cookies.owner })).json();
assert.equal(file.customer.lastSeenAction, 'Signed in', 'the customer was last seen when they were last here, not when the team looked');
console.log('Passed the record: one line an hour per teammate and customer, never the customer\'s own activity.');

// 6. The page: /dashboard?customer=<id> opens for owners and admins; anyone else goes to their own dashboard.
const page = '/dashboard?customer=' + encodeURIComponent(alice);
for (const [who, status, location] of [['owner', 200, null], ['admin', 200, null], ['bookings', 303, '/dashboard'], ['alice', 303, '/dashboard'], ['bob', 303, '/dashboard'], [null, 303, '/login']]) {
  const response = await call(page, { cookie: who && cookies[who] });
  assert.equal(response.status, status, String(who));
  assert.equal(response.headers.get('location'), location, String(who));
  assert.match(response.headers.get('cache-control'), /no-store/);
}
assert.equal((await call('/dashboard', { cookie: cookies.alice })).status, 200);
console.log('Passed the page: owners and admins open it, everyone else is sent to their own dashboard.');

// 7. The page's scripts. In the view every read goes to the view address and no change leaves the browser.
const shared = new URL('../dist/portal-shared.js', import.meta.url);
const asked = [];
globalThis.fetch = async (path, options) => { asked.push([options.method, path]); return Response.json({ ok: true }); };
async function sharedAt(address) {
  globalThis.location = new URL(address, origin);
  return import(shared.href + '?at=' + encodeURIComponent(address));
}
const looking = await sharedAt(page);
assert.equal(looking.viewing, alice);
assert.equal(looking.own('/api/cv/one'), view(alice, 'cv/one'));
assert.equal(looking.own('#applications'), '#applications');
assert.equal(looking.own('https://jobs.example/api/1'), 'https://jobs.example/api/1');
await looking.api('/api/support?after=5');
assert.deepEqual(asked, [['GET', view(alice, 'support?after=5')]]);
for (const method of ['POST', 'PUT', 'DELETE']) await assert.rejects(looking.api('/api/me/details', { method, data: {} }), /only looking/i);
assert.equal(asked.length, 1, 'a refused change is never sent');
for (const address of ['/dashboard', '/dashboard?mailbox=connected', '/staff?customer=' + encodeURIComponent(alice), '/login']) {
  asked.length = 0;
  const usual = await sharedAt(address);
  assert.equal(usual.viewing, null, address);
  assert.equal(usual.own('/api/cv/one'), '/api/cv/one');
  await usual.api('/api/me/details', { method: 'PUT', data: {} });
  assert.deepEqual(asked, [['PUT', '/api/me/details']], address);
}
delete globalThis.location;
// No script of the dashboard opens or fetches a customer address around own() and api(), and each address it reads is in the list above.
const html = await readFile(new URL('../dist/dashboard.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*\ssrc="\/([a-z0-9-]+\.js)"/g)].map(([, name]) => name);
for (const name of [...scripts]) {
  const text = await readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
  for (const [, inner] of text.matchAll(/from '\.?\/([a-z0-9-]+\.js)'/g)) if (!scripts.includes(inner)) scripts.push(inner);
}
for (const name of ['portal.js', 'customer-kit.js', 'customer-home.js', 'customer-jobs.js', 'customer-job.js', 'customer-reports.js', 'customer-details.js', 'customer-support.js']) assert.ok(scripts.includes(name), name);
const known = reads('Alice').map((path) => path.split('?')[0]).concat('session');
// account-menu.js checks that the person at the screen is still logged in, which is the team member in the view too.
for (const name of scripts.filter((name) => !['portal-shared.js', 'account-menu.js'].includes(name))) {
  const text = await readFile(new URL('../dist/' + name, import.meta.url), 'utf8');
  for (const [line, quote] of text.matchAll(/^.*?(['"`])\/api\/.*$/gm)) {
    const start = line.indexOf(quote + '/api/');
    const ahead = line.slice(0, start);
    // An address with a name of its own (PATHS, cvPath) is used through api() or own() as well: see below.
    assert.match(ahead, /(\bapi\(|\bown\(|^const PATHS = \{.*|^const cvPath = \(id\) => )$/, name + ': a customer address goes through api() or own(): ' + line.trim().slice(0, 160));
    if (/method:\s*'(POST|PUT|DELETE)'/.test(line.slice(start))) continue;
    const address = line.slice(start + 6).match(/^[^'"`?]*/)[0].replace(/\/$/, '');
    assert.ok(known.some((path) => path === address || path.startsWith(address + '/')), name + ' reads /api/' + address + ', which the view does not cover');
  }
  for (const [use, before] of text.matchAll(/^(?!const (?:PATHS|cvPath) )(.*?)\b(?:PATHS\[|cvPath\()/gm)) assert.match(before, /\b(?:api|own)\($/, name + ': ' + use.trim());
}
console.log('Passed the scripts: every read of ' + scripts.length + ' dashboard scripts follows the view, and no change leaves the browser.');
