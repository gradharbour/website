import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Founder command centre: owner-only read route with totals, pipeline, bookings and the weekly mail run.
const sql = new DatabaseSync(':memory:');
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
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };
const bookingStaff = { 'oai-authenticated-user-id': 'staff', 'oai-authenticated-user-email': 'bookings@example.com' };
const alice = { 'oai-authenticated-user-id': 'alice', 'oai-authenticated-user-email': 'alice@example.com' };
const bob = { 'oai-authenticated-user-id': 'bob', 'oai-authenticated-user-email': 'bob@example.com' };
let ip = 10;
async function request(path, { method = 'GET', data, headers = {}, secret } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++),
    ...(data ? { 'content-type': 'application/json' } : {}), ...(secret ? { authorization: 'Bearer ' + secret } : {}) },
  body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}

await call('/api/account', { method: 'POST', headers: alice });
await call('/api/account', { method: 'POST', headers: bob });
const at = new Date().toISOString();
const insert = (query, ...args) => sql.prepare(query).run(...args);
const match = (id, candidate, role) => insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
  VALUES (?, ?, 'Synthetic Co', ?, 'Dublin', 'https://example.com/job', '', 'approved', ?, ?)`, id, candidate, role, at, at);
match('m-a', 'alice', 'Data Analyst'); match('m-b', 'bob', 'Bob Role');
insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES ('a-a', 'm-a', 'submitted', '', '', ?, ?, ?), ('a-b', 'm-b', 'submitted', '', '', ?, ?, ?)`, at, at, at.slice(0, 10), at, at, at.slice(0, 10));
sql.prepare("UPDATE applications SET status = 'interview', first_interview_at = ? WHERE id = 'a-a'").run(at);
insert(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, cv_id, delivery_day)
  VALUES ('m-a', 'alice', 'm-a', '{}', 'tailored', '', 1, ?, null, null)`, at);
insert("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject) VALUES ('m-a', 'p1', 'recruiter-reply', ?, 'Re: application')", at);

await call('/api/staff/overview', {}, 401);
await call('/api/staff/overview', { headers: alice }, 403);
await call('/api/staff/overview', { headers: bookingStaff }, 403);
await call('/api/staff/overview', { method: 'POST', headers: owner }, 404);
const overview = await call('/api/staff/overview', { headers: owner });
assert.equal(overview.totals.applicationsToday, 2);
assert.equal(overview.totals.applicationsMonth, 2);
assert.equal(overview.totals.activeCustomers, 2);
assert.equal(overview.totals.interviews, 1);
assert.equal(overview.totals.replies, 1);
assert.equal(overview.totals.replyRate, 50);
assert.deepEqual(overview.pipeline.map((row) => row.id).sort(), ['a-a', 'a-b']);
assert.ok(overview.pipeline.every((row) => Object.keys(row).sort().join() === 'candidateId,company,email,followUpOn,id,role,status,submittedOn,updatedAt'));
assert.deepEqual(overview.bookings, []);
assert.deepEqual(overview.weekly, { lastSent: null, pending: 0 });
// The customer routes still only show the signed-in customer's own applications.
assert.deepEqual((await call('/api/progress', { headers: bob })).applications.map((item) => item.id), ['m-b']);
console.log('Passed founder overview: owner only (401 signed out, 403 customer and booking staff), totals, pipeline fields, bookings and weekly run; customers still see only their own data.');
