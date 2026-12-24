import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Customer file (customer-file.mjs): owners and admins see everything held about one customer, and only that customer;
// the sign-in trail records account creation, sign-ins with country and device, wrong passwords, the pause, reset
// codes, locked codes and password changes; no secret leaves the database. Synthetic people only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
const asked = []; // every statement sent to the database, so a check can look at its query plan
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { asked.push(this); return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    asked.push(this);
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

const origin = 'https://gradharbour.example';
const sender = 'https://script.google.com/macros/s/' + 'x'.repeat(40) + '/exec';
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'file-check-client', GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'file-check-secret',
  GRADHARBOUR_LOGIN_MAIL_URL: sender, GRADHARBOUR_LOGIN_MAIL_KEY: 'k'.repeat(32), GRADHARBOUR_PASSWORD_KEY: 'p'.repeat(32),
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const sent = [];
globalThis.fetch = async (url, options) => {
  assert.equal(url, sender, 'only the code sender is called');
  sent.push(JSON.parse(options.body));
  return Response.json({ ok: true });
};
const typed = new Set();
const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const EDGE_WINDOWS = CHROME_WINDOWS + ' Edg/131.0.0.0';
let ip = 1;
function call(path, { method = 'POST', data, cookie, agent = CHROME_WINDOWS, country = 'IE', from = origin } = {}) {
  const headers = { origin: from, accept: 'application/json', 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), 'User-Agent': agent };
  if (country) headers['CF-IPCountry'] = country;
  if (cookie) headers.cookie = cookie;
  if (data?.password) typed.add(data.password);
  if (data) headers['content-type'] = 'application/json';
  return worker.fetch(new Request(origin + path, { method, headers, body: data ? JSON.stringify(data) : undefined }), env);
}
const pair = (response, name) => response.headers.getSetCookie().find((value) => value.startsWith(name + '='))?.split(';')[0];
async function askCode(path, data, options = {}) {
  const response = await call(path, { data, ...options });
  assert.equal(response.status, 200, await response.clone().text());
  return { cookie: pair(response, '__Host-gh_email'), code: sent.at(-1).code };
}
async function finish(asked, options = {}) {
  const response = await call('/auth/email/finish', { data: { code: asked.code }, cookie: asked.cookie, ...options });
  assert.equal(response.status, 200, await response.clone().text());
  return pair(response, '__Host-gh_session');
}
// A teammate's 12-hour session, as Google sign-in would leave it.
function sessionFor(accountId, email) {
  const token = randomBytes(32).toString('base64url');
  sql.prepare('INSERT INTO account_sessions VALUES (?, ?, ?, ?, ?)').run(createHash('sha256').update(token).digest('hex'), accountId, email, email,
    new Date(Date.now() + 3600000).toISOString());
  return '__Host-gh_session=' + token;
}
async function staff(path, cookie, status = 200, method = 'GET') {
  const response = await call(path, { method, cookie });
  const body = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(body));
  return body;
}
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
const idOf = (email) => 'email:' + createHash('sha256').update(email).digest('hex');

// 1. Alice and Bob open email accounts. Each is filed under their own customer id.
const alice = idOf('alice@example.com');
const bob = idOf('bob@example.com');
let aliceSession = await finish(await askCode('/auth/email/create', { name: 'Alice Byrne', email: 'alice@example.com', password: 'Harbour2026a' }));
await call('/api/account', { cookie: aliceSession });
const bobPhone = { agent: SAFARI_IPHONE, country: 'GB' };
const bobSession = await finish(await askCode('/auth/email/create', { name: 'Bob Kelly', email: 'bob@example.com', password: 'Quay2026bob' }, bobPhone), bobPhone);
await call('/api/account', { cookie: bobSession, agent: SAFARI_IPHONE, country: 'GB' });
assert.deepEqual(rows('SELECT id FROM candidates ORDER BY email').map((row) => row.id), [alice, bob]);
const trail = (id) => rows('SELECT actor_kind AS kind, actor_email AS actor, action, details FROM staff_activity WHERE candidate_id = ? ORDER BY id', id)
  .map((row) => ({ ...row, details: row.details ? JSON.parse(row.details) : null }));
assert.deepEqual(trail(alice).map((row) => row.action), ['Account created with email and password', 'Signed in', 'Account opened']);
assert.deepEqual(trail(alice)[1].details, { method: 'email', country: 'IE', device: 'Chrome on Windows' });
assert.deepEqual(trail(bob)[1].details, { method: 'email', country: 'GB', device: 'Safari on iPhone' });
console.log('Passed account creation: account created, signed in with country and device, account opened, each under its own customer.');

// 2. Wrong passwords: each is on Alice's file; the fifth pauses sign-in. An email with no account leaves nothing.
for (let attempt = 1; attempt <= 5; attempt++) {
  const response = await call('/auth/email/sign-in', { data: { email: 'alice@example.com', password: 'Wrong' + attempt + 'pass' } });
  assert.equal(response.status, attempt < 5 ? 401 : 429);
}
const ghost = await call('/auth/email/sign-in', { data: { email: 'ghost@example.com', password: 'Nobody2026x' } });
assert.equal(ghost.status, 401);
assert.equal((await call('/auth/email/reset', { data: { email: 'ghost@example.com', password: 'Nobody2026y' } })).status, 200);
assert.deepEqual(trail(alice).slice(3).map((row) => row.action), ['Wrong password entered', 'Wrong password entered', 'Wrong password entered',
  'Wrong password entered', 'Wrong password entered', 'Sign-in paused after wrong passwords']);
assert.ok(trail(alice).slice(3).every((row) => row.kind === 'visitor' && row.actor === 'alice@example.com'));
assert.deepEqual(trail(alice).at(-1).details, { minutes: 15, country: 'IE', device: 'Chrome on Windows' });
assert.equal(rows("SELECT * FROM staff_activity WHERE actor_email LIKE 'ghost%' OR details LIKE '%ghost%' OR subject_id = ?", idOf('ghost@example.com')).length, 0);
console.log('Passed wrong passwords: each one and the pause are on the file; an email with no account is not kept.');

// 3. Forgot password: the code sent, a code locked after five wrong tries, then the change, which ends the old sign-in.
const locked = await askCode('/auth/email/reset', { email: 'alice@example.com', password: 'Harbour2026b' }, { agent: EDGE_WINDOWS });
for (let attempt = 1; attempt <= 5; attempt++) {
  const response = await call('/auth/email/finish', { data: { code: locked.code === '000000' ? '111111' : '000000' }, cookie: locked.cookie });
  assert.equal(response.status, attempt < 5 ? 400 : 429);
}
const reset = await askCode('/auth/email/reset', { email: 'alice@example.com', password: 'Harbour2026c' }, { country: 'XX' });
const oldSession = aliceSession;
aliceSession = await finish(reset, { agent: SAFARI_IPHONE, country: 'FR' });
assert.equal((await call('/api/session', { method: 'GET', cookie: oldSession })).status, 200);
assert.equal((await (await call('/api/session', { method: 'GET', cookie: oldSession })).json()).user, null, 'the old sign-in ended');
const resetTrail = trail(alice).slice(9);
assert.deepEqual(resetTrail.map((row) => row.action), ['Password reset code emailed', 'Emailed code locked after wrong tries',
  'Password reset code emailed', 'Password changed with emailed code', 'Signed in']);
assert.deepEqual(resetTrail[0].details, { country: 'IE', device: 'Edge on Windows' });
assert.deepEqual(resetTrail[1].details, { purpose: 'reset', tries: 5, country: 'IE', device: 'Chrome on Windows' });
assert.deepEqual(resetTrail[2].details, { device: 'Chrome on Windows' }, 'an unknown country (XX) is left out');
assert.equal(resetTrail[3].kind, 'customer');
assert.deepEqual(resetTrail[3].details, { signedOutSessions: 1, country: 'FR', device: 'Safari on iPhone' });
console.log('Passed password reset: code sent, code locked, password changed with the other sign-in ended, then signed in.');

// 4. What the file shows. Seed Alice's and Bob's records the way the routes write them.
const at = (offset) => new Date(Date.now() + offset * 60000).toISOString();
const seed = (person, tag) => {
  sql.prepare('INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(person, tag + ' Person', tag + ' Dublin', 'Masters', tag + ' Analyst', tag + ' SQL', 'Full time', at(-50));
  sql.prepare('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, ?, ?)').run(person, tag + '-cv', tag + '-base.pdf', 20480, at(-49));
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, '', 'approved', ?, ?)")
    .run(tag + '-m1', person, tag + ' Bank', 'Data Analyst', 'Dublin', 'https://jobs.example/' + tag + '/1', at(-48), at(-47));
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES (?, ?, ?, ?, ?, ?, '', 'pending', ?)")
    .run(tag + '-m2', person, tag + ' Telecom', 'BI Analyst', 'Cork', 'https://jobs.example/' + tag + '/2', at(-46));
  sql.prepare(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_missing_json, sha256, ats_kind, ats_detail_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ats-hound', ?)`).run(tag + '-v1', person, tag + '-m1', tag + '-bank-cv.pdf', 30720, at(-45), 88,
    JSON.stringify([tag + ' Power BI', 'Tableau']), 'a'.repeat(64), JSON.stringify({ technical: { pct: 90, got: 9, total: 10 } }));
  sql.prepare("UPDATE matches SET review_cv_id = ? WHERE id = ?").run(tag + '-v1', tag + '-m1');
  sql.prepare(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id, submitted_on, cover_letter)
    VALUES (?, ?, 'submitted', '', ?, ?, ?, ?, ?, 1)`).run(tag + '-a1', tag + '-m1', 'https://proof.example/' + tag, at(-44), at(-44), tag + '-v1', at(-44).slice(0, 10));
  sql.prepare('INSERT INTO support_messages (id, candidate_id, message, created_at) VALUES (?, ?, ?, ?)').run(tag + '-s1', person, tag + ' needs help with the CV', at(-43));
  sql.prepare(`INSERT INTO funnel_leads (id, name, email, country, visa_type, target_role, blocker, recommended_service, status, source, score, created_at, updated_at, consent_version, phone)
    VALUES (?, ?, ?, 'IE', 'stamp-1g', ?, 'no_replies', 'application-support', 'new', 'fit-check', 72, ?, ?, 'v1', ?)`)
    .run(tag + '-lead', tag, tag.toLowerCase() + '@example.com', tag + ' Analyst', at(-60), at(-60), tag === 'Alice' ? '+353 87 111 1111' : '+353 87 222 2222');
  sql.prepare("INSERT INTO service_mail (id, candidate_id, kind, next_at, sent_at, attempts) VALUES (?, ?, 'welcome', ?, ?, 1)").run(tag + '-mail', person, at(-42), at(-42));
  sql.prepare("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', '2026-12-01', '2027-03-01', 'owner@example.com', ?, 'owner@example.com', ?)")
    .run(tag + '-svc', person, at(-41), at(-41));
};
seed(alice, 'Alice');
seed(bob, 'Bob');
const ownerCookie = sessionFor('google-owner', 'owner@example.com');
const path = (id, part) => '/api/staff/candidates/' + encodeURIComponent(id) + '/' + part;
const { file } = await staff(path(alice, 'file'), ownerCookie);
assert.equal(file.customer.email, 'alice@example.com');
assert.equal(file.customer.name, 'Alice Person');
// The phone (WhatsApp) number the person gave on a form or a booking, newest first, never another customer's.
assert.deepEqual([file.customer.phone, file.customer.phoneFrom], ['+353 87 111 1111', 'fit check']);
assert.deepEqual(file.account.methods, ['password']);
assert.ok(file.account.password.changedAt > file.account.password.setAt);
assert.equal(file.account.sessions.length, 1);
assert.equal(file.account.sessions[0].method, 'password', 'an email account sign-in is shown as email and password');
assert.deepEqual({ ...file.account.lastSignIn, at: 'at' }, { at: 'at', method: 'email', country: 'FR', device: 'Safari on iPhone' });
assert.equal(file.account.wrongPasswords, null, 'the change clears the wrong passwords');
assert.deepEqual(file.account.codes.map((code) => [code.purpose, code.wrongTries, code.live]), [['reset', 5, false]]);
assert.equal(file.account.signIns30Days, 2);
assert.equal(file.account.events, 14);
assert.equal(file.profile.location, 'Alice Dublin');
assert.deepEqual(file.resumes.uploaded.map((cv) => cv.filename), ['Alice-base.pdf']);
assert.deepEqual(file.resumes.tailored.map((cv) => [cv.filename, cv.company, cv.atsScore, cv.atsKind, cv.atsMissing, cv.sent]),
  [['Alice-bank-cv.pdf', 'Alice Bank', 88, 'ats-hound', ['Alice Power BI', 'Tableau'], true]]);
assert.equal(file.resumes.tailored[0].atsDetail.technical.pct, 90);
// The tailored CVs are found through the customer's own roles (QA 23 Dec 2026, H10): reading every customer's CVs, and every
// application for each of them, took most of the time of this page.
{
  const query = asked.findLast((statement) => /FROM application_cv_versions v|JOIN application_cv_versions v/.test(statement.query) && /AS sent/.test(statement.query));
  const steps = sql.prepare('EXPLAIN QUERY PLAN ' + query.query).all(...query.args).map((step) => step.detail);
  assert.ok(steps.some((step) => /SEARCH v USING INDEX application_cv_match/.test(step)) && !steps.some((step) => /^SCAN (v|a|m)\b/.test(step)), steps.join('\n'));
}
// The roles are an answer of their own (…/progress): the file does not read them a second time.
const roles = async (id) => (await staff(path(id, 'progress'), ownerCookie)).applications;
assert.equal('jobs' in file, false);
assert.deepEqual((await roles(alice)).map((job) => [job.company, job.stage, job.cvFilename, job.atsScore, job.coverLetter]).sort(),
  [['Alice Bank', 'submitted', 'Alice-bank-cv.pdf', 88, 1], ['Alice Telecom', 'shortlisted', null, null, null]]);
assert.equal(file.work.matches.total, 2);
assert.equal(file.work.applications.total, 1);
assert.deepEqual(file.service.paid.map((item) => [item.service, item.state]), [['application-support', 'active']]);
assert.equal(file.support[0].message, 'Alice needs help with the CV');
assert.deepEqual(file.before.leads.map((lead) => [lead.source, lead.score]), [['fit-check', 72]]);
assert.equal(file.mail.sent, 1);
const text = JSON.stringify(file);
for (const secret of ['Bob', 'bob@', bob, 'password_hash', 'token_hash', 'code_hash', 'pbkdf2', 'encrypted_token', ...typed]) {
  assert.ok(!text.includes(secret), 'the file must not hold ' + secret);
}
// The stored secrets themselves (sign-in tokens, code and password hashes, sign-in limits) never leave the database.
const stored = [...rows('SELECT token_hash AS v FROM account_sessions'), ...rows('SELECT password_hash AS v FROM account_passwords'),
  ...rows('SELECT token_hash AS v FROM account_email_codes'), ...rows('SELECT code_hash AS v FROM account_email_codes'),
  ...rows('SELECT password_hash AS v FROM account_email_codes'), ...rows('SELECT state_hash AS v FROM account_login_attempts')]
  .map((row) => row.v).filter((value) => typeof value === 'string' && value.length >= 16);
assert.ok(stored.length >= 4, 'secrets were stored to compare against');
for (const value of stored) assert.ok(!text.includes(value) && !text.includes(value.slice(0, 16)), 'a stored secret is in the file');
const bobFile = (await staff(path(bob, 'file'), ownerCookie)).file;
assert.equal(bobFile.customer.email, 'bob@example.com');
assert.deepEqual((await roles(bob)).map((job) => job.company).sort(), ['Bob Bank', 'Bob Telecom']);
assert.ok(!JSON.stringify(bobFile).includes('Alice') && !JSON.stringify(bobFile).includes('alice@'));
assert.deepEqual({ ...bobFile.account.lastSignIn, at: 'at' }, { at: 'at', method: 'email', country: 'GB', device: 'Safari on iPhone' });
console.log('Passed the file: profile, CVs with scores and missing keywords, jobs with the CV sent, sign-ins, services, support, leads; nothing of another customer and no secret.');

// 5. The timeline: newest first, filters, pages of 50, and who opened the file (once an hour per teammate).
const opened = () => rows("SELECT actor_email AS actor FROM staff_activity WHERE candidate_id = ? AND action = 'Customer file opened'", alice);
assert.deepEqual(opened(), [{ actor: 'owner@example.com' }]);
await staff(path(alice, 'file'), ownerCookie);
assert.equal(opened().length, 1);
const security = await staff(path(alice, 'timeline') + '?group=account', ownerCookie);
assert.deepEqual(security.events.map((event) => event.action).reverse(), ['Account created with email and password', 'Signed in', 'Account opened',
  ...Array(5).fill('Wrong password entered'), 'Sign-in paused after wrong passwords', 'Password reset code emailed', 'Emailed code locked after wrong tries',
  'Password reset code emailed', 'Password changed with emailed code', 'Signed in']);
assert.match(security.events[0].trackingId, /^T\d{6}-[0-9A-Z]{8}$/);
assert.deepEqual(security.events[0].details, { method: 'email', country: 'FR', device: 'Safari on iPhone' });
assert.deepEqual((await staff(path(alice, 'timeline') + '?group=team', ownerCookie)).events.map((event) => event.action), ['Customer file opened']);
assert.ok((await staff(path(alice, 'timeline') + '?group=customer', ownerCookie)).events.every((event) => event.kind === 'customer'));
assert.ok((await staff(path(alice, 'timeline'), ownerCookie)).events.every((event) => !JSON.stringify(event).includes('bob')));
const insert = sql.prepare("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES (?, 'system', 'system:mail', 'mail sender', ?, ?, ?, ?)");
for (let n = 0; n < 120; n++) insert.run('T260101-SYS' + String(n).padStart(5, '0'), 'Weekly update sent', alice, at(n), alice);
const first = await staff(path(alice, 'timeline'), ownerCookie);
assert.equal(first.events.length, 50);
const second = await staff(path(alice, 'timeline') + '?before=' + first.nextBefore, ownerCookie);
const third = await staff(path(alice, 'timeline') + '?before=' + second.nextBefore, ownerCookie);
const all = [...first.events, ...second.events, ...third.events];
assert.equal(third.nextBefore, null);
assert.equal(all.length, rows('SELECT id FROM staff_activity WHERE candidate_id = ?', alice).length);
assert.equal(new Set(all.map((event) => event.id)).size, all.length);
assert.ok(all.every((event, index) => index === 0 || all[index - 1].id > event.id));
await staff(path(alice, 'timeline') + '?group=everything', ownerCookie, 422);
await staff(path(alice, 'timeline') + '?before=abc', ownerCookie, 422);
await staff(path(alice, 'timeline') + '?before=-5', ownerCookie, 422);
await staff(path('nobody', 'file'), ownerCookie, 404);
await staff(path('nobody', 'timeline'), ownerCookie, 404);
console.log('Passed the timeline: filters, three pages with no row twice, file opens logged once an hour, bad filters and unknown customers refused.');

// 6. Who may read it: owners and admins; not booking staff, not customers, not signed-out visitors; GET only.
sql.prepare("INSERT INTO booking_access (email, enabled, updated_at, role, granted_by) VALUES ('mate@example.com', 1, ?, 'admin', 'owner@example.com')").run(at(0));
const adminCookie = sessionFor('google-mate', 'mate@example.com');
const bookingsCookie = sessionFor('google-bookings', 'bookings@example.com');
assert.equal((await staff(path(alice, 'file'), adminCookie)).file.customer.email, 'alice@example.com');
assert.deepEqual(opened().map((row) => row.actor).sort(), ['mate@example.com', 'owner@example.com']);
await staff(path(alice, 'file'), bookingsCookie, 403);
await staff(path(alice, 'timeline'), bookingsCookie, 403);
await staff(path(alice, 'file'), aliceSession, 403);
await staff(path(bob, 'file'), aliceSession, 403);
await staff(path(bob, 'timeline'), bobSession, 403);
await staff(path(alice, 'file'), null, 401);
await staff(path(alice, 'file'), ownerCookie, 405, 'POST');
await staff(path(alice, 'timeline'), ownerCookie, 405, 'DELETE');
console.log('Passed roles: owners and admins read files; booking staff, customers and signed-out visitors cannot; GET only.');

// 7. No password typed here is stored or logged as typed, anywhere.
const tables = rows("SELECT name FROM sqlite_master WHERE type = 'table'").map((row) => row.name);
for (const password of typed) {
  for (const table of tables) {
    assert.ok(!rows(`SELECT * FROM "${table}"`).some((row) => Object.values(row).some((value) => typeof value === 'string' && value.includes(password))),
      'a typed password is stored in ' + table);
  }
}
console.log('Passed storage: no typed password is stored or logged.');
