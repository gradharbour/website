import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Founder command centre: owner-only read route with totals, pipeline, bookings and the weekly mail run.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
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

// QA 17 Dec H15: Today and Customers count "this week" over one window, from Monday 00:00 Irish time (customerWeek).
// Today used the last 7 days, so an application sent last Sunday counted on Today and not on Customers.
{
  const { weekStart } = await call('/api/staff/progress', { headers: owner });
  assert.equal(new Date(weekStart + 'T00:00:00Z').getUTCDay(), 1, 'the week starts on a Monday');
  const edge = (id, createdAt) => {
    insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
      VALUES (?, 'bob', 'Synthetic Co', 'Edge Role', 'Dublin', 'https://example.com/job', '', 'approved', ?, ?)`, 'm-' + id, createdAt, createdAt);
    insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES (?, ?, 'submitted', '', '', ?, ?)`, id, 'm-' + id, createdAt, createdAt);
  };
  const monday = Date.parse(weekStart + 'T00:00:00Z');
  edge('a-before-monday', new Date(monday - 2 * 3600000).toISOString()); // Sunday night: last week
  edge('a-monday', new Date(monday + 2 * 3600000).toISOString()); // Monday morning: this week
  const [week, progress] = [await call('/api/staff/overview', { headers: owner }), await call('/api/staff/progress', { headers: owner })];
  assert.equal(week.weekStart, weekStart);
  const sum = progress.customers.filter((row) => !row.team).reduce((total, row) => total + row.appliedThisWeek, 0);
  assert.equal(week.totals.applicationsWeek, sum, 'Today and Customers show the same "this week"');
  assert.equal(progress.customers.find((row) => row.id === 'bob').appliedThisWeek, 2, "bob's Monday application counts, last Sunday's does not");
  sql.exec("DELETE FROM applications WHERE id IN ('a-before-monday', 'a-monday'); DELETE FROM matches WHERE id IN ('m-a-before-monday', 'm-a-monday')");
}

// QA 17 Dec H15: "Behind plan N of M" counts paying customers only. Alice pays; Bob has an account and no service. Both
// have a role waiting, but only Alice is behind plan, out of one paying customer.
{
  const day = new Date().toISOString().slice(0, 10);
  insert(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES ('svc-alice', 'alice', 'applications', ?, '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`, day, at, at);
  for (const who of ['alice', 'bob']) insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at)
    VALUES (?, ?, 'Synthetic Co', 'Waiting Role', 'Dublin', 'https://example.com/job', '', 'pending', ?)`, 'm-wait-' + who, who, at);
  const progress = await call('/api/staff/progress', { headers: owner });
  assert.deepEqual(progress.customers.filter((row) => row.onPlan).map((row) => row.id), ['alice']);
  assert.ok(progress.customers.find((row) => row.id === 'bob').behind.length, 'bob has a role waiting');
  assert.deepEqual([progress.behind, progress.onPlan], [1, 1], 'Behind plan 1 of 1');
  sql.exec("DELETE FROM matches WHERE id IN ('m-wait-alice', 'm-wait-bob'); DELETE FROM customer_services WHERE id = 'svc-alice'");
  const script = await readFile(new URL('../dist/staff-command.js', import.meta.url), 'utf8');
  assert.match(script, /progress\.behind \+ ' of ' \+ progress\.onPlan/, 'Today shows behind of paying customers');
  assert.doesNotMatch(script, /'7 days'\)/, 'Today says "this week", not "7 days"');
}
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
// The team decides roles: neither Bob nor Alice can approve or decline Alice's pending role themselves.
match('m-p', 'alice', 'Pending Role');
sql.prepare("UPDATE matches SET decision = 'pending', decided_at = NULL WHERE id = 'm-p'").run();
const bobTry = await request('/api/matches/m-p/decision', { method: 'POST', data: { decision: 'declined' }, headers: bob });
assert.ok([403, 404, 409].includes(bobTry.status), 'other customer decision ' + bobTry.status);
assert.equal(sql.prepare("SELECT decision FROM matches WHERE id = 'm-p'").get().decision, 'pending');
await call('/api/matches/m-p/decision', { method: 'POST', data: { decision: 'declined' }, headers: alice }, 409);
assert.equal(sql.prepare("SELECT decision FROM matches WHERE id = 'm-p'").get().decision, 'pending');
console.log('Passed founder overview: owner only (401 signed out, 403 customer and booking staff), totals, pipeline fields, bookings and weekly run; inline notes, snooze and status writes are owner only with stale-write protection; customer approvals stay scoped to the signed-in customer; customers still see only their own data.');

// Combined calendar and reporting use local Irish day boundaries and the latest actual appointment.
// On 20 June Irish time, 23:30 UTC on 19 June is already the next day.
const range = '?from=2026-06-20&to=2026-06-20';
const fixtureTime = '2026-06-19T23:30:00.000Z';
for (const path of ['/api/staff/calendar' + range, '/api/staff/reporting' + range, '/api/staff/employer-inbox']) {
  await call(path, {}, 401);
  await call(path, { headers: bob }, 403);
  await call(path, { headers: bookingStaff }, 403);
}
await call('/api/staff/calendar?from=2026-02-29&to=2026-03-01', { headers: owner }, 422);
await call('/api/staff/reporting?from=2026-01-01&to=2026-12-31', { headers: owner }, 422);
await call('/api/staff/reporting?from=2026-06-21&to=2026-06-20', { headers: owner }, 422);

function interviewFixture(id, candidate, category) {
  match('match-' + id, candidate, 'Interview role');
  insert(`INSERT INTO applications (id,match_id,status,notes,evidence_url,created_at,updated_at,first_interview_at)
    VALUES (?,?,'interview','','',?,?,?)`, id, 'match-' + id, fixtureTime, fixtureTime, fixtureTime);
  insert(`INSERT INTO delegated_work (id,candidate_id,vacancy_key,vacancy_json,state,reason,permission_revision,next_at)
    VALUES (?,?,?,'{}','submitted','',1,?)`, id, candidate, id, fixtureTime);
  const old = JSON.stringify({ start: '2026-06-19T23:10:00.000Z', end: '2026-06-19T23:40:00.000Z' });
  const shifted = JSON.stringify({ start: fixtureTime, end: '2026-06-20T00:00:00.000Z' });
  insert("INSERT INTO job_mail_events(work_id,provider_id,category,received_at,subject,meeting_json) VALUES (?,?,'interview',?,'Invite',?)",
    id, 'initial', '2026-06-19T20:00:00.000Z', old);
  insert("INSERT INTO job_mail_events(work_id,provider_id,category,received_at,subject,meeting_json) VALUES (?,?,?,?,?,?)",
    id, 'update', category, '2026-06-19T22:00:00.000Z', 'Updated invite', category === 'interview-cancelled' ? null : shifted);
}
interviewFixture('a-active-slot', 'alice', 'interview-rescheduled');
interviewFixture('a-cancelled-slot', 'bob', 'interview-cancelled');
insert("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES ('booking-inbox-fixture','guest@example.com','Booked',?)", fixtureTime);
insert(`INSERT INTO intro_calls (id,enquiry_id,name,email,starts_at,duration_min,created_at,kind)
  VALUES ('booking-inbox','booking-inbox-fixture','Fictional Guest','guest@example.com',?,30,?,'intro')`, fixtureTime, fixtureTime);
insert("INSERT INTO support_messages (id,candidate_id,message,created_at) VALUES ('support-inbox-fixture','alice','Question',?)",fixtureTime);
insert(`INSERT INTO application_updates (id,application_id,candidate_id,source,category,subject,received_at,added_by,created_at)
  VALUES ('ops-employer-test','a-active-slot','alice','team','interview','Interview confirmed',?,'owner@example.com',?)`,fixtureTime,fixtureTime);
insert("UPDATE applications SET follow_up_on='2026-06-20' WHERE id='a-active-slot'");
const combined = await call('/api/staff/calendar' + range, { headers: owner });
assert.deepEqual(combined.bookings.map((item) => item.id), ['booking-inbox']);
assert.deepEqual(combined.interviews.map((item) => [item.id, item.startsAt]), [['a-active-slot', fixtureTime]]);
assert.deepEqual(combined.followUps.map((item) => [item.id, item.dueOn]), [['a-active-slot','2026-06-20']]);
const report = await call('/api/staff/reporting' + range, { headers: owner });
assert.deepEqual(report.daily, [{day:'2026-06-20',applications:2,interviews:2,offers:0,accounts:0,leads:0,support:1,employerUpdates:1}]);
assert.deepEqual(report.cohort, { applications: 2, interviews: 2 });
assert.equal(report.bookingCount, 1);
assert.equal(report.scheduledInterviews, 1);
assert.equal(report.snapshot.customers, 2);
assert.equal(report.snapshot.supportWaiting, 1);
const emptyReport = await call('/api/staff/reporting?from=2026-05-01&to=2026-05-02', { headers: owner });
assert.deepEqual(emptyReport.daily.map((day) => [day.day, day.applications]), [['2026-05-01',0],['2026-05-02',0]]);
assert.deepEqual(emptyReport.cohort, { applications: 0, interviews: 0 });
const update = (index) => insert(`INSERT INTO application_updates (id,application_id,candidate_id,source,category,subject,received_at,added_by,created_at)
  VALUES (?,'a-active-slot','alice','team','info','Fixture update',?,'owner@example.com',?)`, 'page-' + index, fixtureTime, fixtureTime);
for (let index = 0; index < 30; index++) update(index);
const mailbox = await call('/api/staff/employer-inbox', { headers: owner });
const page2 = await call('/api/staff/employer-inbox?' + new URLSearchParams(mailbox.next), { headers: owner });
const joined = [...mailbox.updates, ...page2.updates];
assert.equal(mailbox.updates.length, 25);
assert.equal(new Set(joined.map((item) => item.id)).size, joined.length);
assert.ok(joined.some((item) => item.id === 'update:ops-employer-test' && item.subject === 'Interview confirmed'));
assert.ok(joined.some((item) => item.id === 'mail:a-active-slot:update' && item.category === 'interview-rescheduled'));
assert.ok(joined.every((item) => !('meeting_json' in item)));
console.log('Passed operations reporting, combined calendar and employer inbox: permissions, Irish DST, cancellations, rescheduling, counts, empty ranges and cursor paging.');
