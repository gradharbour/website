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

// Engine card: the mail queue counts are numbers even before any email is queued (SQL gives NULL for an empty SUM).
assert.deepEqual((await call('/api/staff/application-service', { headers: owner })).email, { accepted: 0, pending: 0, retrying: 0 });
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
assert.ok(overview.pipeline.every((row) => Object.keys(row).sort().join() === 'atsKind,atsMissing,atsScore,candidateId,company,coverLetter,cvFilename,cvVersionId,email,evidenceUrl,followUpOn,id,name,notes,phone,role,status,submittedOn,updatedAt,url'));
// Rows without a CV or a cover-letter record show empty values, never another application's.
assert.ok(overview.pipeline.every((row) => row.cvFilename === null && row.atsScore === null && row.atsKind === null && row.coverLetter === null));
assert.ok(overview.pipeline.every((row) => Array.isArray(row.atsMissing) && row.atsMissing.length === 0 && row.url === 'https://example.com/job'));
assert.deepEqual(overview.bookings, []);
assert.deepEqual(overview.weekly, { lastSent: null, pending: 0 });
// New leads · 7 days counts what the leads board lists for those days: spam and older leads stay out.
const lead = (id, created, enquiry = null) => insert(`INSERT INTO funnel_leads (id, enquiry_id, name, email, country, visa_type, target_role, blocker,
  recommended_service, score, consent_version, created_at, updated_at) VALUES (?, ?, 'Lead', 'lead@example.com', 'IE', 'Stamp 1G', 'Analyst', 'other', 'cv', 50, 'v1', ?, ?)`,
  id, enquiry, created, created);
insert("INSERT INTO public_enquiries (id, reply_email, message, created_at, spam_status) VALUES ('spam-enquiry', 'lead@example.com', 'Buy now', ?, 'spam')", at);
lead('lead-new', at);
lead('lead-spam', at, 'spam-enquiry');
lead('lead-old', new Date(Date.now() - 8 * 86400000).toISOString());
assert.equal((await call('/api/staff/overview', { headers: owner })).totals.newLeads, 1);
// The customer routes still only show the signed-in customer's own applications.
assert.deepEqual((await call('/api/progress', { headers: bob })).applications.map((item) => item.id), ['m-b']);

// Command centre actions reuse existing guarded write routes: inline notes, snooze and status changes.
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const row = overview.pipeline.find((item) => item.id === 'a-b');
const edit = { status: 'submitted', notes: 'Chased by phone', followUpOn: tomorrow, previousUpdatedAt: row.updatedAt };
await call('/api/staff/applications/a-b', { method: 'PATCH', data: edit, headers: bob }, 403);
await call('/api/staff/applications/a-b', { method: 'PATCH', data: edit, headers: bookingStaff }, 403);
const saved = await call('/api/staff/applications/a-b', { method: 'PATCH', data: edit, headers: owner });
assert.equal(saved.application.notes, 'Chased by phone');
assert.equal(saved.application.followUpOn, tomorrow);
await call('/api/staff/applications/a-b', { method: 'PATCH', data: edit, headers: owner }, 409);
const after = (await call('/api/staff/overview', { headers: owner })).pipeline.find((item) => item.id === 'a-b');
assert.equal(after.notes, 'Chased by phone');
// Customer approvals stay scoped: Bob cannot decide Alice's pending role, Alice can.
match('m-p', 'alice', 'Pending Role');
sql.prepare("UPDATE matches SET decision = 'pending', decided_at = NULL WHERE id = 'm-p'").run();
const bobTry = await request('/api/matches/m-p/decision', { method: 'POST', data: { decision: 'declined' }, headers: bob });
assert.ok([403, 404].includes(bobTry.status), 'other customer decision ' + bobTry.status);
assert.equal(sql.prepare("SELECT decision FROM matches WHERE id = 'm-p'").get().decision, 'pending');
await call('/api/matches/m-p/decision', { method: 'POST', data: { decision: 'declined' }, headers: alice });
assert.equal(sql.prepare("SELECT decision FROM matches WHERE id = 'm-p'").get().decision, 'declined');
console.log('Passed founder overview: owner only (401 signed out, 403 customer and booking staff), totals, pipeline fields, bookings and weekly run; inline notes, snooze and status writes are owner only with stale-write protection; customer approvals stay scoped to the signed-in customer; customers still see only their own data.');
