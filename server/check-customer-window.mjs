import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Synthetic checks for one customer in Operations (Deepak, 23 Dec 2026: "maka a easy access to customer dashboard and jobs applied",
// "add drop down where required to keep mostly compact for example for services given to customer"): the list, the customer's window and
// its tabs, with the page's own modules running against the server. Fictional example.com people; the clock is set to one afternoon.
const RealDate = Date;
let clock = RealDate.parse('2026-12-23T15:00:00Z'); // a Wednesday
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
};

const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { calls += 1; return sql.prepare(this.query).get(...this.args) || null; }
  all() { calls += 1; return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map();
const BUCKET = { async put(key, body) { files.set(key, body); return { key }; }, async get(key) { return files.has(key) ? { body: files.get(key), size: 10 } : null; }, async delete(key) { files.delete(key); } };
const sent = [];
const env = { DB, BUCKET, MAIL: { async send(message) { sent.push(message); return { messageId: 'm-' + sent.length }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32),
  GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, bookings, ada] = ['owner', 'bookings', 'ada'].map(person);
let ip = 10;
const request = (path, { method = 'GET', data, body, headers = {} } = {}) => worker.fetch(new Request(origin + path, { method,
  headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : body }), env);
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const answer = response.status === 204 ? null : await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(answer));
  return answer;
}
const put = (query, ...args) => sql.prepare(query).run(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);
const day = (offset) => new RealDate(RealDate.parse('2026-12-23T12:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const at = (offset) => day(offset) + 'T12:00:00.000Z';

// ---------- The people ----------
// ada: applying, two services, seven roles. ben: a new account with nothing yet. old: the oldest of 230 accounts, so the list leaves them out.
const customer = (id, { name = null, created = at(-60), mode = null, profile = {} } = {}) => {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, id + '@example.com', created);
  if (name) put("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Berlin', 'MSc', 'Data Analyst', 'SQL', 'Full time', ?)", id, name, created);
  if (mode) put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, 'cv', ?, ?)", id, mode, JSON.stringify(profile), created);
};
const service = (who, name, bought, ends, removed = null) => put(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at, removed_by, removed_at)
  VALUES (?, ?, ?, ?, ?, 'Agreed on the call', 'owner@example.com', ?, 'owner@example.com', ?, ?, ?)`, 'svc-' + who + '-' + name, who, name, day(bought), day(ends), at(bought), at(bought), removed && 'owner@example.com', removed && at(removed));
customer('ada', { name: 'Ada Demo', mode: 'active', profile: { roles: 'Data Analyst', locations: 'Berlin' } });
service('ada', 'application-support', -20, 40);
service('ada', 'linkedin', -20, 5);
service('ada', 'cv-rewrite', -200, -20);
customer('ben', { created: at(-1) });
customer('old', { created: '2024-01-01T09:00:00.000Z' });
for (let i = 0; i < 230; i++) customer('free' + i, { created: '2026-0' + (1 + (i % 9)) + '-10T09:00:00.000Z' });

let n = 0;
const role = (who, offset, company, { decision = 'approved', status = 'submitted', cv = null, notes = '', followUp = null, title = 'Data Analyst' } = {}) => {
  const id = who + '-m' + (++n);
  put('INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, who, company, title, 'Berlin', 'https://jobs.example.com/' + id, '', decision, at(offset - 1), decision === 'pending' ? null : at(offset - 1));
  if (cv) {
    put(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind, ats_missing_json, ats_detail_json) VALUES (?, ?, ?, ?, 42000, ?, ?, 'ats-hound', ?, ?)`,
      'cv-' + id, who, id, company.replace(/\W/g, '-') + '-CV.pdf', at(offset - 1), cv, JSON.stringify(['dbt', 'Tableau']), JSON.stringify({ technical: { pct: 80, got: 8, total: 10 } }));
    put('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'cv-' + id, id);
  }
  if (status) put('INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, cv_version_id, follow_up_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'a-' + id, id, status, notes, 'https://proof.example.com/' + id, at(offset), at(offset), day(offset), cv ? 'cv-' + id : null, followUp);
  return id;
};
const acme = role('ada', -2, 'Acme GmbH', { status: 'interview', cv: 88, notes: 'First talk on Monday', followUp: day(2) });
const birch = role('ada', -5, 'Birch AG', { cv: 74 });
const cedar = role('ada', -9, 'Cedar SE', { status: 'rejected' });
const dune = role('ada', -1, 'Dune GmbH', { status: null, cv: 91 });
const elm = role('ada', -1, 'Elm GmbH', { decision: 'pending', status: null });
put(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, sender, subject, received_at, added_by, created_at)
  VALUES ('u1', ?, 'ada', 'team', 'interview', 'jobs@acme.example', 'Your interview', ?, 'owner@example.com', ?)`, 'a-' + acme, at(-1), at(-1));

// ---------- 1. One customer from the server: the same row as in the list, also when the list leaves them out ----------
{
  const list = await call('/api/staff/progress', { headers: owner });
  assert.deepEqual([list.customers.length, list.totalAccounts], [200, 233]);
  assert.equal(list.customers.find((row) => row.id === 'old'), undefined, 'the oldest free account is not in the list');
  const before = calls;
  const { customers: [row, ...more] } = await call('/api/staff/progress?customer=ada', { headers: owner });
  assert.deepEqual([row, more.length], [list.customers.find((item) => item.id === 'ada'), 0], 'the same row as in the list');
  assert.ok(calls - before <= 12, (calls - before) + ' database calls for one customer');
  for (const who of ['old', 'old@example.com', 'OLD@Example.com']) {
    const { customers } = await call('/api/staff/progress?customer=' + encodeURIComponent(who), { headers: owner });
    assert.deepEqual(customers.map((item) => item.id), ['old'], who);
  }
  assert.equal((await call('/api/staff/progress?customer=nobody', { headers: owner }, 404)).error, 'This customer was not found.');
  await call('/api/staff/progress?customer=ada', { headers: bookings }, 403);
  // One answer feeds the Jobs tab: the edit form needs the note, the follow-up day and the last change. The customer's own answer has none of them.
  const team = (await call('/api/staff/candidates/ada/progress', { headers: owner })).applications.find((item) => item.id === acme);
  assert.deepEqual([team.notes, team.followUpOn, team.updatedAt, team.status], ['First talk on Monday', day(2), at(-2), 'interview']);
  const own = (await call('/api/progress', { headers: ada })).applications.find((item) => item.id === acme);
  assert.deepEqual(Object.keys(own).sort(), ['company', 'cvId', 'id', 'location', 'proofUrl', 'role', 'stage', 'timeline', 'update', 'url'],
    JSON.stringify(own));
  assert.ok(!JSON.stringify(own).includes(team.notes), 'and the note is not in another field');
  // An account that is being deleted says so in the list, and nothing waits for a decision there.
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('ada', ?)", at(-1));
  const leaving = (await call('/api/staff/progress?customer=ada', { headers: owner })).customers[0];
  assert.deepEqual([leaving.deleting, leaving.pendingReview, row.deleting, row.pendingReview], [true, 0, false, 1]);
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'ada'");
}
console.log('Passed one customer from the server: the same row as in the list, by id or email, also outside the first 200; the note, follow-up and last change of each application for the team only.');
