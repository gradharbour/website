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

// The day and the first moment of a day in Ireland, as the console counts them. A UTC day is still the day before in the first
// hour of every summer night, and this check failed then (QA 23 Dec 2026).
const dayMs = 86400000;
const irishDay = (value) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date(value));
const irishDayAfter = (days) => new Date(Date.parse(irishDay(Date.now()) + 'T00:00:00Z') + days * dayMs).toISOString().slice(0, 10);
const irishMidnight = (day) => [0, 1].map((hours) => Date.parse(day + 'T00:00:00Z') - hours * 3600000)
  .find((time) => irishDay(time) === day && irishDay(time - 1) !== day);

// Engine card: the mail queue counts are numbers even before any email is queued (SQL gives NULL for an empty SUM).
assert.deepEqual((await call('/api/staff/application-service', { headers: owner })).email, { accepted: 0, pending: 0, retrying: 0 });
await call('/api/account', { method: 'POST', headers: alice });
await call('/api/account', { method: 'POST', headers: bob });
const at = new Date().toISOString();
const insert = (query, ...args) => sql.prepare(query).run(...args);
const match = (id, candidate, role) => insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
  VALUES (?, ?, 'Synthetic Co', ?, 'Dublin', 'https://example.com/job', '', 'approved', ?, ?)`, id, candidate, role, at, at);
match('m-a', 'alice', 'Data Analyst'); match('m-b', 'bob', 'Bob Role');
insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES ('a-a', 'm-a', 'submitted', '', '', ?, ?, ?), ('a-b', 'm-b', 'submitted', '', '', ?, ?, ?)`, at, at, irishDay(at), at, at, irishDay(at));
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
assert.ok(overview.pipeline.every((row) => Object.keys(row).sort().join() === 'atsKind,atsLimits,atsMissing,atsScore,candidateId,company,coverLetter,cvFilename,cvVersionId,email,evidenceUrl,followUpOn,id,name,notes,phone,replied,role,sentOn,source,status,submittedOn,updatedAt,url'));
// Rows without a CV or a cover-letter record show empty values, never another application's.
assert.ok(overview.pipeline.every((row) => row.cvFilename === null && row.atsScore === null && row.atsKind === null && row.coverLetter === null));
assert.ok(overview.pipeline.every((row) => Array.isArray(row.atsMissing) && row.atsMissing.length === 0 && row.url === 'https://example.com/job'));
assert.deepEqual(overview.bookings, []);
assert.deepEqual(overview.weekly, { lastSent: null, pending: 0 });
// A weekly report that was closed ("Not sent: too late.") waits for nothing.
insert("INSERT INTO service_mail (id, candidate_id, kind, next_at, bridge_error) SELECT 'weekly-closed', id, 'weekly', ?, 'Not sent: too late.' FROM candidates LIMIT 1", at);
insert("INSERT INTO service_mail (id, candidate_id, kind, next_at) SELECT 'weekly-open', id, 'weekly', ? FROM candidates LIMIT 1", at);
assert.deepEqual((await call('/api/staff/overview', { headers: owner })).weekly, { lastSent: null, pending: 1 });
insert("DELETE FROM service_mail WHERE id IN ('weekly-closed', 'weekly-open')");
// New leads · 7 days counts what the leads board lists for those days: spam and older leads stay out.
const lead = (id, created, enquiry = null) => insert(`INSERT INTO funnel_leads (id, enquiry_id, name, email, country, visa_type, target_role, blocker,
  recommended_service, score, consent_version, created_at, updated_at) VALUES (?, ?, 'Lead', 'lead@example.com', 'IE', 'Stamp 1G', 'Analyst', 'other', 'cv', 50, 'v1', ?, ?)`,
  id, enquiry, created, created);
insert("INSERT INTO public_enquiries (id, reply_email, message, created_at, spam_status) VALUES ('spam-enquiry', 'lead@example.com', 'Buy now', ?, 'spam')", at);
lead('lead-new', at);
lead('lead-spam', at, 'spam-enquiry');
lead('lead-old', new Date(Date.now() - 8 * dayMs).toISOString());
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
  insert(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES ('svc-alice', 'alice', 'applications', ?, '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`, irishDay(at), at, at);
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
const tomorrow = irishDayAfter(1);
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
  match(id, candidate, 'Interview role'); // the engine gives a role and its application one id, as the messages of its mailbox need
  insert(`INSERT INTO applications (id,match_id,status,notes,evidence_url,created_at,updated_at,first_interview_at)
    VALUES (?,?,'interview','','',?,?,?)`, id, id, fixtureTime, fixtureTime, fixtureTime);
  insert(`INSERT INTO delegated_work (id,candidate_id,vacancy_key,vacancy_json,state,reason,permission_revision,next_at)
    VALUES (?,?,?,'{}','submitted','',1,?)`, id, candidate, id, fixtureTime);
  const old = JSON.stringify({ start: '2026-06-19T23:10:00.000Z', end: '2026-06-19T23:40:00.000Z' });
  const shifted = JSON.stringify({ start: fixtureTime, end: '2026-06-20T00:00:00.000Z' });
  insert("INSERT INTO job_mail_events(work_id,provider_id,category,received_at,subject,meeting_json) VALUES (?,?,'interview',?,'Invite',?)",
    id, 'initial', '2026-06-19T23:01:00.000Z', old);
  insert("INSERT INTO job_mail_events(work_id,provider_id,category,received_at,subject,meeting_json) VALUES (?,?,?,?,?,?)",
    id, 'update', category, '2026-06-19T23:05:00.000Z', 'Updated invite', category === 'interview-cancelled' ? null : shifted);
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
// Both say whose they are, so an entry opens that customer on the role.
assert.deepEqual(combined.interviews.map((item) => [item.id, item.startsAt, item.candidateId]), [['a-active-slot', fixtureTime, 'alice']]);
assert.deepEqual(combined.followUps.map((item) => [item.id, item.dueOn, item.candidateId]), [['a-active-slot','2026-06-20','alice']]);
const report = await call('/api/staff/reporting' + range, { headers: owner });
assert.deepEqual(report.daily, [{day:'2026-06-20',applications:2,interviews:2,offers:0,accounts:0,leads:0,support:1,employerUpdates:1}]);
assert.deepEqual(report.cohort, { applications: 2, interviews: 2 });
// An offer that is only in the employer's message counts on the day it came, here and on the Overview (customer-services.mjs, firstReachSql).
{
  match('m-offer-only', 'bob', 'Offer role');
  insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('a-offer-only', 'm-offer-only', 'submitted', '', '', ?, ?)`, fixtureTime, fixtureTime);
  const before = (await call('/api/staff/overview', { headers: owner })).totals;
  insert(`INSERT INTO application_updates (id,application_id,candidate_id,source,category,received_at,added_by,created_at) VALUES ('u-offer-only','a-offer-only','bob','email','offer',?,'agent:x',?)`, fixtureTime, fixtureTime);
  const [day] = (await call('/api/staff/reporting' + range, { headers: owner })).daily;
  assert.deepEqual([day.applications, day.interviews, day.offers], [3, 3, 1]);
  // Written down on the day it came: a message can never be dated after that (updateReceivedAt in customer-links.mjs).
  sql.prepare("UPDATE application_updates SET received_at = ?1, created_at = ?1 WHERE id = 'u-offer-only'").run(at);
  const after = (await call('/api/staff/overview', { headers: owner })).totals;
  assert.deepEqual([after.interviews - before.interviews, after.offers - before.offers], [1, 1]);
  sql.exec("DELETE FROM application_updates WHERE id = 'u-offer-only'; DELETE FROM applications WHERE id = 'a-offer-only'; DELETE FROM matches WHERE id = 'm-offer-only'");
}
assert.equal(report.bookingCount, 1);
assert.equal(report.scheduledInterviews, 1);
assert.equal(report.snapshot.customers, 2);
assert.equal(report.snapshot.supportWaiting, 1);
const emptyReport = await call('/api/staff/reporting?from=2026-05-01&to=2026-05-02', { headers: owner });
assert.deepEqual(emptyReport.daily.map((day) => [day.day, day.applications]), [['2026-05-01',0],['2026-05-02',0]]);
assert.deepEqual(emptyReport.cohort, { applications: 0, interviews: 0 });
// Around the clock change of 25 October 2026 every hour belongs to its Irish day, and no table is read again for each day (H8).
{
  const sentAt = (id, created) => { match('m-dst-' + id, 'bob', 'Clock role'); insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at)
    VALUES (?, ?, 'submitted', '', '', ?, ?)`, 'dst-' + id, 'm-dst-' + id, created, created); };
  for (const [index, created] of ['2026-10-23T22:59:59.999Z', '2026-10-23T23:00:00.000Z', '2026-10-24T22:59:59.999Z', '2026-10-24T23:00:00.000Z', '2026-10-25T00:30:00.000Z',
    '2026-10-25T23:59:59.999Z', '2026-10-26T00:00:00.000Z', '2026-10-26T23:59:59.999Z', '2026-10-27T00:00:00.000Z'].entries()) sentAt(index, created);
  asked.length = 0;
  const clock = await call('/api/staff/reporting?from=2026-10-24&to=2026-10-26', { headers: owner });
  assert.deepEqual(clock.daily.map((item) => [item.day, item.applications]), [['2026-10-24', 2], ['2026-10-25', 3], ['2026-10-26', 2]]);
  assert.deepEqual(clock.cohort, { applications: 7, interviews: 0 });
  for (const statement of asked) {
    const steps = sql.prepare('EXPLAIN QUERY PLAN ' + statement.query).all(...statement.args).map((step) => step.detail);
    assert.ok(!steps.some((step, index) => /CORRELATED/.test(steps[index - 1] || '') && /^SCAN (applications|candidates|support_messages|application_updates)/.test(step)), steps.join('\n'));
  }
  sql.exec("DELETE FROM applications WHERE id LIKE 'dst-%'; DELETE FROM matches WHERE id LIKE 'm-dst-%'");
}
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

// QA 23 Dec 2026 (A3, A4, A5, A6, A7, A9, A14, B6, B7, B12, F3, H4, H7, H13): the numbers and lists of Today and Customers.
{
  const [ago, day] = [(days) => new Date(Date.now() - days * dayMs).toISOString(), (days) => irishDayAfter(-days)];
  const account = (id, created, name = null) => {
    insert('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, id + '@example.com', created);
    if (name) insert(`INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, '', ?, ?)`, id, JSON.stringify({ name }), created);
  };
  const roleRow = (id, candidate, created, decision = 'approved', title = 'Listed Role') => insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
    VALUES (?, ?, 'Synthetic Co', ?, 'Dublin', 'https://example.com/job', '', ?, ?, ?)`, id, candidate, title, decision, created, decision === 'pending' ? null : created);
  const application = (id, candidate, { created = at, status = 'submitted', submittedOn = null, followUpOn = null, title } = {}) => {
    roleRow('m-' + id, candidate, created, 'approved', title);
    insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, follow_up_on)
      VALUES (?, ?, ?, '', '', ?, ?, ?, ?)`, id, 'm-' + id, status, created, created, submittedOn, followUpOn);
  };
  const get = (path, status) => call(path, { headers: owner }, status);
  const count = (query, ...args) => Object.values(sql.prepare(query).get(...args))[0];

  // Counts go by the day an application was sent, not the day it was typed in (A7).
  account('dan', ago(70));
  const sent = (list) => [list.totals.applicationsToday, list.totals.applicationsWeek, list.totals.applicationsMonth];
  const danWeek = async () => (await get('/api/staff/progress')).customers.find((row) => row.id === 'dan').appliedThisWeek;
  const counted = sent(await get('/api/staff/overview'));
  application('late-typed', 'dan', { submittedOn: day(10) });
  assert.deepEqual(sent(await get('/api/staff/overview')), [counted[0], counted[1], counted[2] + 1], 'sent 10 days ago, typed in today');
  assert.equal(await danWeek(), 0, 'not this week on the Customers card either');
  application('sent-today', 'dan', { submittedOn: day(0) });
  assert.deepEqual(sent(await get('/api/staff/overview')), [counted[0] + 1, counted[1] + 1, counted[2] + 2]);
  assert.equal(await danWeek(), 1);

  // "Bookings, next 7 days" is today and the six Irish days after it. A call on the eighth day was counted and never drawn (A13).
  const booking = (id, time) => {
    insert("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES (?, 'guest@example.com', 'Booked', ?)", 'enquiry-' + id, at);
    insert("INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, duration_min, created_at, kind) VALUES (?, ?, 'Fictional Guest', 'guest@example.com', ?, 30, ?, 'intro')",
      id, 'enquiry-' + id, new Date(time).toISOString(), at);
  };
  booking('call-yesterday', irishMidnight(irishDayAfter(0)) - 60000);
  booking('call-first', irishMidnight(irishDayAfter(0)));
  booking('call-last', irishMidnight(irishDayAfter(7)) - 60000);
  booking('call-eighth-day', irishMidnight(irishDayAfter(7)));
  assert.deepEqual((await get('/api/staff/overview')).bookings.map((item) => item.id), ['call-first', 'call-last']);

  // A reply is a reply wherever it was recorded; one role counts once and a receipt is not a reply (A5).
  const replies = async () => (await get('/api/staff/overview')).totals.replies;
  const before = await replies();
  const employer = (id, applicationId, category) => insert(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, subject, received_at, added_by, created_at)
    VALUES (?, ?, 'dan', 'team', ?, 'Synthetic', ?, 'owner@example.com', ?)`, id, applicationId, category, at, at);
  employer('u-1', 'late-typed', 'received');
  assert.equal(await replies(), before, '"Application received" is not a reply');
  employer('u-2', 'late-typed', 'info'); employer('u-3', 'late-typed', 'rejection'); employer('u-4', 'sent-today', 'assessment');
  assert.equal(await replies(), before + 2, 'two roles with a reply');

  // The reply rate is about the applications sent in the last 30 days: how many of them got a reply. Replies that come now to older
  // applications were divided by the new ones, so the rate could pass 100% (QA 23 Dec 2026).
  const rate = async () => { const { totals } = await get('/api/staff/overview'); return [totals.replies, totals.applicationsMonth, totals.replyRate]; };
  assert.deepEqual(await rate(), [3, 4, 75]);
  account('nora', ago(90));
  for (const id of ['nora-old-1', 'nora-old-2']) {
    application(id, 'nora', { created: ago(45), submittedOn: day(45) });
    employer('u-' + id, id, 'info');
  }
  assert.deepEqual(await rate(), [3, 4, 75], 'a reply to an application sent 45 days ago is not a reply to a new one');
  // An interview the team saved without the employer's message is a reply too, as on the customer's page (progressFirstReach).
  application('nora-interview', 'nora', { submittedOn: day(2), status: 'interview' });
  sql.prepare("UPDATE applications SET first_interview_at = ? WHERE id = 'nora-interview'").run(at);
  application('nora-quiet', 'nora', { submittedOn: day(2) });
  assert.deepEqual(await rate(), [4, 6, 67]);

  // Over 200 applications: work that is due, interviews and offers stay on the page, and the page can say how many there are (A3, B7, H7).
  account('cian', ago(80), 'Cian Synthetic');
  const cianLast = ago(60);
  application('cian-due', 'cian', { created: cianLast, submittedOn: day(60), followUpOn: day(1) });
  application('cian-interview', 'cian', { created: ago(61), submittedOn: day(61), status: 'interview' });
  application('cian-offer', 'cian', { created: ago(62), submittedOn: day(62), status: 'offer' });
  application('cian-quiet', 'cian', { created: ago(63), submittedOn: day(63) });
  account('lena', ago(75));
  sql.exec('BEGIN');
  for (let index = 0; index < 220; index++) application('lena-' + index, 'lena', { created: new Date(Date.now() - 3 * dayMs + index * 1000).toISOString(), submittedOn: day(3) });
  sql.exec('COMMIT');
  insert(`INSERT INTO funnel_leads (id, name, email, phone, country, visa_type, target_role, blocker, recommended_service, score, consent_version, created_at, updated_at)
    VALUES ('lead-cian', 'Cian', 'cian@example.com', '+353 1 555 0100', 'IE', 'Stamp 1G', 'Analyst', 'other', 'cv', 50, 'v1', ?, ?)`, ago(80), ago(80));
  asked.length = 0;
  const full = await get('/api/staff/overview');
  const ids = new Set(full.pipeline.map((item) => item.id));
  assert.equal(full.pipeline.length, 200);
  assert.deepEqual(['cian-due', 'cian-interview', 'cian-offer', 'cian-quiet'].map((id) => ids.has(id)), [true, true, true, false]);
  assert.equal(full.pipelineTotal, count('SELECT COUNT(*) FROM applications'));
  assert.deepEqual(full.pipeline.map((item) => item.updatedAt), full.pipeline.map((item) => item.updatedAt).sort().reverse(), 'newest first, as before');
  assert.deepEqual([full.pipeline.find((item) => item.id === 'cian-due').name, full.pipeline.find((item) => item.id === 'cian-due').phone], ['Cian Synthetic', '+353 1 555 0100']);
  // The phone is found through the index on the lead's email, never by reading every lead for every application (H4).
  const plan = (statement) => sql.prepare('EXPLAIN QUERY PLAN ' + statement.query).all(...statement.args).map((step) => step.detail);
  const phones = asked.find((statement) => /l\.phone/.test(statement.query) && /FROM applications|JOIN applications/.test(statement.query));
  assert.ok(plan(phones).some((step) => /SEARCH l USING INDEX funnel_leads_email/.test(step)), plan(phones).join('\n'));
  // The replies of an application too: its own rows only, so the count does not read every employer message again for each one.
  const answers = plan(asked.find((statement) => /AS replies/.test(statement.query))).filter((step) => /^(SCAN|SEARCH) [ue] /.test(step));
  // The interviews and the offers are counted in the same statement, and it looks everything up as well.
  assert.deepEqual(answers.slice(0, 2).map((step) => step.split(' USING ')[0]), ['SEARCH u', 'SEARCH e'], answers.join('\n'));
  assert.ok(answers.every((step) => /^SEARCH . USING .*INDEX/.test(step)), answers.join('\n'));

  // One customer's applications, whatever their age: the console asks for them when it filters by customer (H7).
  const cian = await get('/api/staff/overview?customer=cian');
  assert.deepEqual(Object.keys(cian).sort(), ['pipeline', 'pipelineTotal']);
  assert.deepEqual([cian.pipeline.map((item) => item.id), cian.pipelineTotal], [['cian-due', 'cian-interview', 'cian-offer', 'cian-quiet'], 4]);
  assert.deepEqual(Object.keys(cian.pipeline[0]).sort(), Object.keys(full.pipeline[0]).sort(), 'the same row');
  const lena = await get('/api/staff/overview?customer=lena');
  assert.deepEqual([lena.pipeline.length, lena.pipelineTotal, lena.pipeline[0].id], [220, 220, 'lena-219']);
  assert.deepEqual(await get('/api/staff/overview?customer=team-nobody', 404), { error: 'This customer was not found.' });
  await call('/api/staff/overview?customer=cian', { headers: bookingStaff }, 403);
  await call('/api/staff/overview?customer=bob', { headers: bob }, 403);

  // Overdue follow-ups stay on the Customers list until done, oldest first; an offer needs none, as on Today (A14).
  const actions = async () => (await get('/api/staff/progress')).actions;
  sql.prepare("UPDATE applications SET follow_up_on = ? WHERE id = 'cian-offer'").run(day(0));
  sql.prepare("UPDATE applications SET follow_up_on = ? WHERE id = 'cian-interview'").run(day(0));
  sql.exec("UPDATE matches SET role = 'Role of ' || id WHERE candidate_id = 'cian'");
  assert.deepEqual((await actions()).filter((line) => line.endsWith('for cian@example.com')), ['Follow up Role of m-cian-due at Synthetic Co for cian@example.com', 'Follow up Role of m-cian-interview at Synthetic Co for cian@example.com']);

  // New leads leave out spam and name every source, as the board the line opens (A9).
  sql.exec("UPDATE funnel_leads SET status = 'contacted' WHERE id = 'lead-cian'");
  assert.deepEqual((await actions()).filter((line) => /lead/.test(line)), ['Contact 2 new leads']);

  // Who counts as active is the tile's own rule: a role found in the last 30 days (A14).
  const today = await get('/api/staff/progress');
  const row = (id, list = today) => list.customers.find((item) => item.id === id);
  assert.deepEqual([row('lena').active, row('cian').active], [true, false]);
  assert.equal(today.customers.filter((item) => item.active).length, full.totals.activeCustomers);
  assert.equal(today.totalAccounts, count('SELECT COUNT(*) FROM candidates'));
  assert.equal(row('cian').name, 'Cian Synthetic', 'the name the team typed shows before the customer confirms a profile (B12)');

  // Roles waiting for a decision: not the ones the queue dropped, not those of a customer being deleted (A6, F3).
  account('mei', ago(20));
  for (const id of ['mei-1', 'mei-2', 'mei-3']) roleRow(id, 'mei', at, 'pending');
  const queue = (id, state, note = null) => insert("INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at) VALUES (?, 'mei', ?, ?, ?, ?)", id, state, note, at, at);
  queue('mei-1', 'ready-to-decide'); queue('mei-2', 'closed', 'Dropped: duplicate. Already applied.');
  const mei = async () => { const found = row('mei', await get('/api/staff/progress')); return [found.pendingReview, found.behind]; };
  // Only the one in the Apply queue can be decided there, so every page says the same number; the other waits for the start.
  assert.deepEqual(await mei(), [1, ['1 job waiting for our team to decide', '1 found job waits until applying is started']]);
  insert("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('mei', ?)", at);
  assert.deepEqual(await mei(), [0, []]);

  // Every number of a card, next to the same number counted alone; and no query that starts again for every customer (H13).
  const cv = (id, candidate, kind, score) => insert(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind)
    VALUES (?, ?, 'm-cian-due', 'a.pdf', 10, ?, ?, ?)`, id, candidate, at, score, kind);
  cv('cv-c1', 'cian', 'ats-hound', 80); cv('cv-c2', 'cian', 'ats-hound', 91); cv('cv-c3', 'cian', 'requirements', 60);
  insert("INSERT INTO service_deliverables (candidate_id, service, status, updated_by, updated_at) VALUES ('cian', 'cv', 'in_progress', 'owner@example.com', ?)", at);
  asked.length = 0;
  const card = row('cian', await get('/api/staff/progress'));
  assert.deepEqual([card.appliedTotal, card.interviews, card.offers, card.lastUpdate, card.pendingReview, card.appliedThisWeek, card.atsAverage, card.matchAverage, card.deliverablesOpen, card.nextSession],
    [4, 2, 1, cianLast, 0, 0, 86, 60, 1, null], 'an offer counts as an interview too, as on the customer\'s own page');
  // The score in the pipeline is judged by the customer's own goal and lowest score, and by the goal the CV was measured against (atsLimits).
  const [due] = sql.prepare("SELECT id FROM applications WHERE match_id = 'm-cian-due'").all();
  const judged = async (path = '/api/staff/overview') => (await get(path)).pipeline.find((item) => item.id === due.id).atsLimits;
  assert.equal(await judged(), null, 'no CV, nothing to judge');
  sql.prepare("UPDATE applications SET cv_version_id = 'cv-c1' WHERE id = ?").run(due.id);
  assert.deepEqual(await judged(), { goal: 90, lowest: 85 }, 'the values for everybody');
  insert("INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES ('cian', ?, 1, 'owner@example.com', ?)", JSON.stringify({ 'resume.limits.aim': 95, 'resume.limits.ats': 90 }), at);
  assert.deepEqual([await judged(), await judged('/api/staff/overview?customer=cian')], [{ goal: 95, lowest: 90 }, { goal: 95, lowest: 90 }], 'their own');
  sql.exec("UPDATE application_cv_versions SET ats_detail_json = '{\"goal\":80}' WHERE id = 'cv-c1'");
  assert.deepEqual(await judged(), { goal: 80, lowest: 90 }, 'the goal it was measured against');
  sql.exec("UPDATE application_cv_versions SET ats_detail_json = NULL WHERE id = 'cv-c1'; DELETE FROM engine_settings WHERE candidate_id = 'cian'");
  sql.prepare('UPDATE applications SET cv_version_id = NULL WHERE id = ?').run(due.id);
  const dan = row('dan', await get('/api/staff/progress'));
  assert.deepEqual([dan.appliedTotal, dan.interviews, dan.offers, dan.lastUpdate], [2, 0, 0, at]);
  assert.ok(asked.some((statement) => /FROM candidates c/.test(statement.query)));
  for (const statement of asked.filter((item) => /FROM candidates c/.test(item.query))) {
    // The only look-ups per row, each by its key: a waiting role's own line in the Apply queue, and whether the account is churned or on its way out.
    const steps = plan(statement);
    const again = steps.filter((step, index) => /CORRELATED/.test(steps[index - 1] || ''));
    assert.ok(again.every((step) => /^SEARCH (q USING .*match_id|gone USING .*candidate_id|off USING .*\(id)=\?/.test(step)), steps.join('\n'));
  }

  // Over 200 accounts: paying customers and customers with a role waiting are never the ones left out (A4, B6).
  account('old-paying', ago(400)); account('old-waiting', ago(401)); account('old-free', ago(402));
  insert(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES ('svc-old', 'old-paying', 'applications', ?, '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`, day(400), at, at);
  roleRow('m-old-waiting', 'old-waiting', ago(3), 'pending');
  sql.exec('BEGIN');
  for (let index = 0; index < 205; index++) account('free-' + index, at);
  sql.exec('COMMIT');
  const crowded = await get('/api/staff/progress');
  assert.equal(crowded.customers.length, 200);
  assert.equal(crowded.totalAccounts, count('SELECT COUNT(*) FROM candidates'));
  assert.deepEqual(['old-paying', 'old-waiting', 'old-free'].map((id) => Boolean(row(id, crowded))), [true, true, false]);
  assert.equal(crowded.onPlan, 1);
}
console.log('Passed Today and Customers with real amounts of data: sent dates, replies from both sources, the pipeline and account limits, one customer\'s applications, waiting roles, overdue follow-ups, leads without spam, names and grouped queries.');

// QA 23 Dec 2026, second round: what Today and Pipeline do on screen (scripts/page-probe.mjs, no browser), on the same data.
{
  const { openPage, Element } = await import('../scripts/page-probe.mjs');
  Object.defineProperty(Element.prototype, 'style', { configurable: true, get: () => ({ setProperty() {} }), set() {} });
  Object.assign(Element.prototype, { showModal() { this.open = true; }, close() { this.open = false; } });
  const [startTimer, inDays] = [globalThis.setInterval, (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date(Date.now() + days * 86400000))];
  globalThis.setInterval = (...args) => startTimer(...args).unref(); // the page looks at the clock; this check must still end
  const site = (path, init) => worker.fetch(new Request(origin + path, { method: init.method, body: init.body, headers: { origin, ...owner, ...init.headers,
    'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
  // Opens the command centre at one tab. sent: the events it gives to the other screens, and the pages it opens.
  const command = async (view, { fetch = site, can = ['ops', 'delete', 'audit'], search = '' } = {}) => {
    const sent = [];
    const win = Object.assign(new EventTarget(), { scrollTo() {}, open: (url) => { sent.push(['new tab', url]); } });
    for (const name of ['gh:open-customer', 'gh:apply-queue']) win.addEventListener(name, (event) => sent.push([name, event.detail]));
    const address = { pathname: '/staff', search, hash: '#' + view };
    const go = (state, title, url) => { const { pathname, search, hash } = new URL(url, origin); Object.assign(address, { pathname, search, hash }); };
    const page = await openPage({ views: { today: 'command-centre', pipeline: 'pipeline-root', engine: 'engine-root' }, modules: ['staff-command.js'], fetch,
      session: { role: 'owner', email: 'owner@example.com', can },
      extra: { window: win, innerHeight: 900, addEventListener: win.addEventListener.bind(win), matchMedia: () => ({ matches: true, addEventListener() {} }), location: address, history: { replaceState: go, pushState: go }, CSS: { escape: (text) => text } } });
    page.document.addEventListener('gh:new-task', ({ detail }) => sent.push(['gh:new-task', detail]));
    page.start();
    page.show(view);
    const all = (selector) => page.document.querySelectorAll(selector);
    return { ...page, win, sent, address, all, rows: () => all('#cc-pipeline tbody tr').filter((row) => row.dataset.id), said: () => page.document.getElementById('cc-count')?.textContent,
      asked: () => page.requests.splice(0).map((line) => line.replace('/api/staff/', '')).sort() };
  };
  const press = (target, key) => target.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key }));
  insert(`INSERT INTO candidates (id, email, created_at) VALUES ('nuala', 'nuala@example.com', ?)`, at);
  insert("INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES ('nuala', '', ?, ?)", JSON.stringify({ name: 'Nuala Synthetic' }), at);
  insert(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES ('svc-nuala', 'nuala', 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`, inDays(-20), inDays(6), at, at);
  const total = sql.prepare('SELECT COUNT(*) AS n FROM applications').get().n;

  // The list says when it holds only part of the applications (A3, B7, H7), and one customer's are all there, whatever their age.
  const pipeline = await command('pipeline');
  await pipeline.until(() => pipeline.rows().length, 'the applications');
  assert.deepEqual(pipeline.asked(), ['GET overview', 'GET progress'], 'Pipeline asks for what it shows, and nothing else');
  assert.equal(pipeline.said(), `The latest 200 of ${total} applications`);
  pipeline.document.getElementById('cc-status').choose('offer');
  assert.equal(pipeline.said(), `1 of the latest 200 applications (${total} in all)`);
  pipeline.document.getElementById('cc-status').choose('');
  assert.ok(!pipeline.rows().some((row) => row.dataset.id === 'cian-quiet'), 'an old application is not among the latest 200');
  pipeline.document.getElementById('cc-customer').choose('cian');
  await pipeline.until(() => pipeline.said() === '4 applications', "one customer's applications");
  assert.deepEqual(pipeline.asked(), ['GET overview?customer=cian']);
  assert.deepEqual(pipeline.rows().map((row) => row.dataset.id), ['cian-due', 'cian-interview', 'cian-offer', 'cian-quiet']);
  press(pipeline.document, 'r');
  await pipeline.settle();
  assert.deepEqual(pipeline.asked(), ['GET overview?customer=cian'], 'a refresh asks for the list on screen');

  // A customer's name opens their window at the jobs applied for, on the application that was clicked.
  pipeline.button('Cian Synthetic', pipeline.rows()[1]).click();
  assert.deepEqual(pipeline.sent, [['gh:open-customer', { id: 'cian', email: 'cian@example.com', tab: 'jobs', job: 'cian-interview' }]]);

  // The team alone reads the note on its screens, so no label says that the customer sees it. The copy of their records that a
  // customer may download holds it, and the box says that too.
  assert.ok(pipeline.all('#cc-pipeline thead th').some((cell) => cell.textContent === 'Team note'));
  pipeline.document.querySelector('[data-notes="cian-due"]').click();
  assert.match(pipeline.document.activeElement.getAttribute('aria-label'), /^Team note for /);
  assert.match(pipeline.document.getElementById('cc-note-hint').textContent, /^The team reads this\. The customer’s data download has it too\. Enter saves/);

  // The email that is ready to send greets a customer by first name. Somebody saved under their address has no name to greet (B12).
  const greeting = (id) => {
    pipeline.rows().find((row) => row.dataset.id === id).querySelector('[data-part="more"]').click();
    const menu = pipeline.document.getElementById('cc-menu');
    const link = menu.querySelectorAll('a').map((item) => item.getAttribute('href')).find((href) => href.startsWith('mailto:'));
    press(menu, 'Escape');
    return decodeURIComponent(link).split('&body=')[1].split(' about your ')[0];
  };
  assert.equal(greeting('cian-offer'), 'Hi Cian, a quick update from the GradHarbour team');
  insert("INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES ('dan', '', ?, ?)", JSON.stringify({ name: 'dan@example.com' }), at);
  pipeline.document.getElementById('cc-customer').choose('dan');
  await pipeline.until(() => pipeline.said() === '2 applications', "another customer's applications");
  assert.equal(greeting('late-typed'), 'Hi, a quick update from the GradHarbour team');

  // While another tab is open, none of this is asked.
  const elsewhere = await command('customers');
  await elsewhere.settle();
  assert.deepEqual(elsewhere.asked(), []);

  // Closing the page loses nothing (B10). Everything that waits for its undo goes out at once, one request per application with
  // all that changed in it: a second request for the same application would wait for the first answer, which a closed page never gets.
  const cians = async (options) => {
    const page = await command('pipeline', options);
    await page.until(() => page.rows().length, 'the applications');
    page.document.getElementById('cc-customer').choose('cian');
    await page.until(() => page.said() === '4 applications', "one customer's applications");
    const leave = () => { const asks = !page.win.dispatchEvent(new Event('beforeunload', { cancelable: true })); page.win.dispatchEvent(new Event('pagehide')); return asks; };
    return { ...page, leave, row: (id) => page.rows().find((row) => row.dataset.id === id), stage: (id) => page.document.querySelector('[data-status="' + id + '"]'),
      note: (id, text) => { page.document.querySelector('[data-notes="' + id + '"]').click(); page.document.activeElement.value = text; return page.document.activeElement; } };
  };
  const held = [];
  const hold = (path, init) => (init.method === 'PATCH' ? new Promise(() => { held.push([path.split('/').at(-1), JSON.parse(init.body), init.keepalive]); }) : site(path, init));
  const closing = await cians({ fetch: hold });
  assert.equal(closing.leave(), false, 'nothing changed: nothing to ask');
  const tokens = Object.fromEntries(sql.prepare("SELECT a.id, a.updated_at AS at FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = 'cian'").all().map((row) => [row.id, row.at]));
  closing.stage('cian-interview').choose('offer');
  press(closing.note('cian-interview', 'Call on Monday'), 'Enter');
  closing.stage('cian-quiet').choose('rejected');
  assert.equal(closing.leave(), true, 'a change still waits: the browser asks first');
  await closing.settle();
  assert.deepEqual(held.splice(0).sort(), [
    ['cian-interview', { status: 'offer', notes: 'Call on Monday', previousUpdatedAt: tokens['cian-interview'] }, true],
    ['cian-quiet', { status: 'rejected', previousUpdatedAt: tokens['cian-quiet'] }, true]]);
  const many = await cians({ fetch: hold });
  const everyRow = many.document.querySelector('#cc-pipeline thead input');
  everyRow.checked = true;
  everyRow.dispatchEvent(new Event('change'));
  many.button('Change', many.document.querySelector('.d-bulk')).click();
  many.button('Followed up, next check in 7 days', many.document.getElementById('cc-menu')).click();
  many.leave();
  await many.settle();
  assert.deepEqual(held.splice(0).map(([id]) => id).sort(), ['cian-due', 'cian-interview', 'cian-offer', 'cian-quiet'], 'a change of many applications too');

  // Undo takes back one change, not the other one on the same application. A note still being typed also makes the browser ask.
  const open = await cians();
  open.stage('cian-due').choose('rejected');
  press(open.note('cian-due', 'We sent a reminder'), 'Enter');
  open.document.querySelector('.d-toast-undo').click();
  assert.equal(open.stage('cian-due').value, 'submitted');
  assert.equal(open.document.querySelector('[data-notes="cian-due"]').textContent, 'We sent a reminder');
  assert.equal(open.leave(), true);
  const inTable = (id) => ({ ...sql.prepare('SELECT status, notes FROM applications WHERE id = ?').get(id) });
  await open.until(() => inTable('cian-due').notes === 'We sent a reminder', 'the note in the table');
  assert.equal(inTable('cian-due').status, 'submitted');
  // Going through the statuses with the arrow keys saves the last one only: an interview and an offer on the way to Unsuccessful
  // would be recorded, and the customer sees those. One Undo goes back to what is saved. Also after a change of many.
  const undos = () => open.all('.d-toast-undo');
  for (const status of ['interview', 'offer', 'rejected']) open.stage('cian-due').choose(status);
  assert.equal(undos().length, 1);
  undos()[0].click();
  assert.equal(open.stage('cian-due').value, 'submitted');
  assert.equal(undos().length, 0);
  open.document.querySelector('#cc-pipeline thead input').checked = true;
  open.document.querySelector('#cc-pipeline thead input').dispatchEvent(new Event('change'));
  open.button('Change', open.document.querySelector('.d-bulk')).click();
  open.button('Set to Offer', open.document.getElementById('cc-menu')).click();
  const onHowMany = () => Number(open.all('.d-toast').map((toast) => /^Offer set on (\d+)/.exec(toast.textContent)).find(Boolean)[1]);
  const chosen = onHowMany();
  open.stage('cian-due').choose('withdrawn');
  assert.equal(undos().length, 2);
  assert.equal(onHowMany(), chosen - 1, 'the message counts what it still changes');
  undos()[1].click();
  assert.deepEqual([open.stage('cian-due').value, open.stage('cian-quiet').value], ['submitted', 'offer'], 'the change of many no longer holds this one');
  undos()[0].click();
  assert.deepEqual([open.stage('cian-due').value, open.stage('cian-quiet').value], ['submitted', inTable('cian-quiet').status]);
  const typed = open.note('cian-offer', 'Half a sent');
  assert.equal(!open.win.dispatchEvent(new Event('beforeunload', { cancelable: true })), true);
  press(typed, 'Escape');
  await open.settle();
  assert.equal(open.leave(), false);

  // A save the server refuses says so, puts the old value back and shows what the server has now.
  sql.prepare("UPDATE applications SET notes = 'From a teammate', updated_at = ? WHERE id = 'cian-offer'").run(new Date(Date.now() + 1000).toISOString());
  open.asked();
  open.stage('cian-offer').choose('withdrawn');
  open.leave();
  await open.until(() => open.document.querySelector('.d-toast.is-error'), 'the message about the refused save');
  assert.match(open.document.querySelector('.d-toast.is-error').textContent, /^Not saved: Someone else changed this application/);
  await open.until(() => open.document.querySelector('[data-notes="cian-offer"]').textContent === 'From a teammate', 'the current values');
  assert.equal(open.stage('cian-offer').value, 'offer');

  // For the firm: each line opens the place where that work is done (A6, A8, A11), and can become a task. What one person does stands in My work.
  const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
  const quoted = (id, name, state) => {
    lead(id, ago(12));
    sql.prepare('UPDATE funnel_leads SET name = ?, email = ?, status = ?, quote_sent_at = ? WHERE id = ?').run(name, id + '@example.com', state, ago(10), id);
  };
  quoted('quote-open', 'Ana Synthetic', 'contacted');
  quoted('quote-won', 'Tom Synthetic', 'converted');
  insert("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES ('enquiry-late', 'liam@example.com', 'Booked', ?)", at);
  insert(`INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, duration_min, created_at, kind) VALUES ('call-late', 'enquiry-late', 'Liam Synthetic', 'liam@example.com', ?, 30, ?, 'intro')`, ago(1), ago(2));
  insert(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES ('svc-cian', 'cian', 'linkedin', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`, inDays(-28), inDays(2), at, at);
  // The older engine is off on the live site: it has no run to miss, so nothing about it stands here (QA 30 Dec 2026).
  const quiet = await command('today');
  await quiet.until(() => quiet.all('#cc-firm li').length, 'what belongs to the firm');
  assert.equal(quiet.all('#cc-firm li').filter((item) => item.querySelector('.d-chip').textContent === 'Engine').length, 0, 'an engine that is switched off raises no alarm');
  env.GRADHARBOUR_SERVICE_RUN_KEY = 'r'.repeat(40); // switched on, and it never ran
  const today = await command('today');
  const lines = () => today.all('#cc-firm li');
  await today.until(() => lines().length, 'what belongs to the firm');
  assert.deepEqual(today.asked(), ['GET application-service', 'GET funnel', 'GET overview', 'GET progress'], 'Overview asks for what it shows, and nothing else');
  const action = (pattern) => lines().filter((item) => pattern.test(item.textContent));
  const kind = (item) => item.querySelector('.d-chip').textContent;
  const follow = (item) => { today.sent.length = 0; item.querySelector('button').click(); return today.sent; };
  assert.deepEqual([...new Set(lines().map(kind))].filter((name) => !['Engine', 'Lead', 'Renewal', 'No-show', 'Quote', 'To do'].includes(name)), [], 'roles, follow-ups and calls have one place, My work');
  assert.equal(action(/to decide|follow-ups? (is|are) due|Liam Synthetic/).length, 0);
  assert.equal(kind(lines()[0]), 'Engine', 'a fault in the engine stands on top, not behind "Show all"');
  assert.deepEqual(lines().filter((item) => kind(item) === 'Renewal').map((item) => item.textContent.match(/ends in \d days/)?.[0]), ['ends in 2 days', 'ends in 6 days'], 'the service that ends first stands first');
  const [renewal] = action(/Application Support for Nuala Synthetic ends in 6 days/);
  assert.equal(kind(renewal), 'Renewal');
  assert.deepEqual(follow(renewal), [['gh:open-customer', { id: 'nuala', email: 'nuala@example.com', tab: 'services' }]]);
  assert.deepEqual(follow(action(/for Cian Synthetic ends in 2 days/)[0]), [['gh:open-customer', { id: 'cian', email: 'cian@example.com', tab: 'services' }]]);
  assert.equal(action(/Ana Synthetic/).length, 1, 'an open quote is one line');
  assert.equal(action(/Tom Synthetic/).length, 0, 'a customer needs no quote');
  // "Make a task" opens the sheet of a new task with the words of the line and its customer.
  assert.ok(lines().every((item) => today.button('Make a task', item)), 'a line without "Make a task"');
  today.sent.length = 0;
  today.button('Make a task', renewal).click();
  assert.deepEqual(today.sent, [['gh:new-task', { title: 'Application Support for Nuala Synthetic ends in 6 days', contactEmail: 'nuala@example.com' }]]);

  // The tile opens the customers it counts, and only customers with a service are on or behind a plan (A14). This data has over
  // 200 accounts, so some of the counted ones are left out of the list, and it says so.
  const tile = (label) => today.all('.s-band .d-kpi').find((item) => item.querySelector('dt').textContent === label);
  const { totals } = await call('/api/staff/overview', { headers: owner });
  tile('Active customers').click();
  await today.settle();
  const active = (await call('/api/staff/progress', { headers: owner })).customers.filter((item) => item.active);
  assert.deepEqual(today.all('.d-sheet li').map((item) => [item.querySelector('button').textContent, Boolean(item.querySelector('.d-chip'))]).sort(), active.map((item) => [item.name || item.email, item.onPlan]).sort());
  assert.ok(active.length && active.length < totals.activeCustomers);
  assert.ok(today.document.querySelector('.d-sheet').textContent.includes(active.length + ' of ' + totals.activeCustomers + ' customers with a new role'));
  today.button('Close', today.document.querySelector('.d-sheet')).click();

  // An outcome is given in My work (check-my-work.mjs). Here it is one more entry in the activity log.
  await call('/api/staff/intro-calls/call-late', { method: 'PATCH', headers: owner, data: { status: 'done' } });
  // The activity log is asked for when its fold is opened, not before.
  today.asked();
  const fold = today.document.getElementById('cc-feed');
  fold.open = true;
  fold.dispatchEvent(new Event('toggle'));
  await today.until(() => fold.querySelectorAll('li').length, 'the recent activity');
  assert.deepEqual(today.asked(), ['GET activity']);
  // An entry about a record nobody knows by its id says who did it.
  const entry = fold.querySelectorAll('li').find((item) => /^Call outcome/.test(item.textContent));
  assert.match(entry.textContent, /· owner@example\.com/);
  assert.ok(!/call-late/.test(fold.textContent));

  // The address names the open tab, also after a key or a tile, so a reload and the Overview tab itself work (A10).
  // The page before stays until the new one is drawn: then there is one alone.
  const openTab = async (page) => (await page.until(() => { const open = page.document.querySelectorAll('.s-view').filter((item) => item.classList.contains('is-active')); return open.length === 1 && open[0]; }, 'one page alone')).id;
  const keys = await command('today');
  await keys.until(() => keys.all('#cc-firm li').length, 'what belongs to the firm');
  press(keys.document, '/');
  await keys.settle();
  assert.deepEqual([await openTab(keys), keys.address.hash, keys.document.activeElement.id], ['pipeline', '#pipeline', 'cc-search']);
  const tiles = await command('today');
  await tiles.until(() => tiles.all('.s-band .d-kpi').length, 'the tiles');
  tiles.all('.s-band .d-kpi').find((item) => item.querySelector('dt').textContent === 'Interviews').click();
  await tiles.settle();
  assert.deepEqual([await openTab(tiles), tiles.address.search, tiles.address.hash, tiles.document.getElementById('cc-status').value], ['pipeline', '?status=interview', '#pipeline', 'interview']);

  // Ctrl K, on a tab that loaded none of this: each customer with their jobs applied for, their services and their own dashboard.
  const search = async (options) => {
    const page = await command('customers', options);
    await page.settle();
    page.asked();
    const found = () => page.all('#cc-palette-list [role="option"]').map((item) => item.querySelector('.d-palette-label').textContent);
    const box = () => page.document.activeElement;
    const look = async (text) => {
      page.document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'k', ctrlKey: true }));
      await page.settle();
      await page.until(() => !/Loading customers/.test(page.document.querySelector('.d-palette').textContent), 'customers and leads'); // a busy computer answers later
      if (text) box().write(text);
      return found();
    };
    const run = async (text, label) => {
      page.sent.length = 0;
      const at = (await look(text)).indexOf(label);
      for (let step = 0; step < at; step++) press(box(), 'ArrowDown');
      press(box(), 'Enter');
      return page.sent;
    };
    return { ...page, look, run };
  };
  const ctrlK = await search();
  const first = await ctrlK.look();
  assert.deepEqual(ctrlK.asked(), ['GET leads', 'GET progress']);
  assert.deepEqual([first.slice(0, 5).every((label) => /Synthetic|@example\.com$/.test(label)), first[5]], [true, 'All applications'], 'nothing typed: a few customers, then pages, views and actions');
  assert.match(ctrlK.document.querySelector('.d-palette').textContent, /Type a name to find the other \d+ customers\./);
  const nuala = { id: 'nuala', email: 'nuala@example.com' };
  assert.deepEqual(await ctrlK.look('nuala'), ['Nuala Synthetic', 'Jobs applied: Nuala Synthetic', 'Services: Nuala Synthetic', 'Dashboard: Nuala Synthetic', 'Pipeline: Nuala Synthetic']);
  assert.deepEqual(await ctrlK.run('nuala', 'Nuala Synthetic'), [['gh:open-customer', nuala]]);
  assert.deepEqual(await ctrlK.run('nuala', 'Jobs applied: Nuala Synthetic'), [['gh:open-customer', { ...nuala, tab: 'jobs' }]]);
  assert.deepEqual(await ctrlK.run('nuala', 'Services: Nuala Synthetic'), [['gh:open-customer', { ...nuala, tab: 'services' }]]);
  assert.deepEqual(await ctrlK.run('nuala', 'Dashboard: Nuala Synthetic'), [['new tab', '/dashboard?customer=nuala']]);
  assert.equal((await ctrlK.look('jobs nuala'))[0], 'Jobs applied: Nuala Synthetic');
  assert.deepEqual((await ctrlK.look('núala')).slice(0, 1), ['Nuala Synthetic'], 'an accent does not hide a name');
  const crowd = await ctrlK.look('jobs applied free-');
  assert.equal(crowd.length, 40);
  assert.match(ctrlK.document.querySelector('.d-palette').textContent, /\d+ more\. Type more of the name\./, 'a cut list says so');
  const noAudit = await search({ can: ['ops'] });
  assert.deepEqual(await noAudit.look('nuala'), ['Nuala Synthetic', 'Jobs applied: Nuala Synthetic', 'Services: Nuala Synthetic', 'Pipeline: Nuala Synthetic'], 'only people who may look at a dashboard are offered it');

  const keyHelp = noAudit.document.querySelector('.d-help').textContent;
  assert.ok(/Search the Pipeline/.test(keyHelp) && /Roles the team has to decide/.test(keyHelp) && !/\[object/.test(keyHelp), keyHelp);

  // The tabs: a broken address opens the first tab (A10), and a link keeps its place through the log-in (I7).
  const tabs = async (hash, kept) => {
    const tab = new Map(kept ? [['gh-place-staff', kept]] : []);
    const address = { pathname: '/staff', search: '', hash };
    const win = Object.assign(new EventTarget(), { scrollTo() {} });
    const page = await openPage({ views: { today: 'command-centre', tasks: 'crm-tasks' }, modules: ['staff-views.js', 'staff-crm-kit.js'], fetch: site, extra: { window: win, location: address,
      history: { replaceState: (state, title, url) => { address.hash = new URL(url, origin).hash; } }, sessionStorage: { getItem: (key) => tab.get(key) ?? null, removeItem: (key) => tab.delete(key) } } });
    page.document.dispatchEvent(new Event('gh:staff-ready'));
    const [opened, at] = [page.document.querySelector('.is-active')?.id, address.hash];
    // Back to an address with other filters as well: Chrome then sends popstate only, no hashchange.
    Object.assign(address, { search: '?status=submitted', hash: opened === 'tasks' ? '#today' : '#tasks' });
    win.dispatchEvent(new Event('popstate'));
    assert.equal(await openTab(page), address.hash.slice(1), 'Back opens the tab in the address');
    return [opened, at, tab.size];
  };
  assert.deepEqual(await tabs('#%'), ['today', '#%', 0]);
  assert.deepEqual(await tabs('', '#crm-tasks?task=1'), ['tasks', '#crm-tasks?task=1', 0]);
  assert.deepEqual(await tabs('#today', '#tasks'), ['today', '#today', 0], 'an address with its own place wins');
  // The review of the second round (QA 23 Dec 2026): two clicks at once, slow and failed answers, long names, wrong addresses.
  // Every part is tried, so one run names all that is wrong.
  const wrong = [];
  const part = async (what, run) => { try { await run(); } catch (error) { wrong.push(what + ': ' + error.message); } };
  // The same site with some answers changed: { 'overview': (ask) => a Response }. ask gives the site's own answer.
  const instead = (change) => (path, init) => { const name = path.replace('/api/staff/', ''); return Object.hasOwn(change, name) ? change[name](() => site(path, init)) : site(path, init); };
  const edit = (how) => async (ask) => Response.json(how(await (await ask()).json()));
  const broken = (status = 500) => Response.json({ error: 'A synthetic fault.' }, { status });
  // An answer that comes when it is let through: go() lets one through, and good says whether it is the real one.
  const slow = (real = (ask) => ask()) => {
    const held = [];
    return { good: false, answer(ask) { return new Promise((resolve) => { held.push(resolve); }).then(() => (this.good ? real(ask) : broken())); }, go() { for (const pass of held.splice(0)) pass(); } };
  };
  const click = (button, detail = 1) => button.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), { detail })); // detail 2: the second click of a double click
  const text = (page, id) => page.document.getElementById(id)?.textContent || '';
  const waiting = (page, pattern) => page.all('#cc-firm li').filter((item) => pattern.test(item.textContent));
  const messages = (page) => page.all('.d-toast').map((item) => item.textContent).join(' | ');

  await part('a double click answers for one application only', async () => {
    const due = await command('pipeline', { search: '?due=1' });
    await due.until(() => due.said() === '3 follow-ups due', 'the follow-ups that are due');
    click(due.button('Followed up', due.rows()[0]));
    click(due.button('Followed up', due.rows()[0]), 2);
    click(due.button('Snooze', due.rows()[0]), 2);
    assert.equal(due.said(), '2 follow-ups due', 'the second click changed the next application');
    due.document.querySelector('.d-toast-undo').click();
  });

  // Deepak, 26 Dec 2026: "here i pressed snooze for tomorrow and now it cant be undone / so make sure i can remove it as well".
  await part('a follow-up day can be taken away long after it was set', async () => {
    const page = await command('pipeline', { search: '?due=1' });
    await page.until(() => page.said() === '3 follow-ups due', 'the follow-ups that are due');
    const id = page.rows()[0].dataset.id, saved = () => sql.prepare('SELECT follow_up_on AS day, followed_up_at AS ticked FROM applications WHERE id = ?').get(id), before = saved();
    const keep = async (day) => { page.win.dispatchEvent(new Event('pagehide')); for (let turn = 0; turn < 60 && saved().day !== day; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 20); }); assert.equal(saved().day, day); }; // the time for Undo is over
    page.button('Snooze', page.rows()[0]).click();
    await keep(inDays(1));
    const list = await command('pipeline');
    await list.until(() => list.rows().some((row) => row.dataset.id === id), 'the application with its new day');
    const row = () => list.rows().find((item) => item.dataset.id === id), menu = () => list.document.getElementById('cc-menu');
    const day = () => row().querySelector('[data-part="follow"]');
    assert.match(day().getAttribute('aria-label'), /^Follow-up of .+ at .+: \d+ \w+( \d{4})?$/);
    day().click();
    list.button('Remove the follow-up day', menu()).click();
    assert.equal(day().textContent, '–');
    list.document.querySelector('.d-toast-undo').click();
    assert.notEqual(day().textContent, '–', 'Undo gives the day back');
    day().click();
    list.button('Remove the follow-up day', menu()).click();
    list.win.dispatchEvent(new Event('pagehide'));
    for (let turn = 0; turn < 60 && saved().day !== null; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
    assert.deepEqual({ ...saved() }, { day: null, ticked: before.ticked }, 'the day is gone, and nobody is said to have followed up');
    day().click();
    assert.doesNotMatch(menu().textContent, /Remove/, 'nothing to remove');
    list.button('In 7 days', menu()).click();
    list.win.dispatchEvent(new Event('pagehide'));
    for (let turn = 0; turn < 60 && saved().day !== inDays(7); turn += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
    assert.equal(saved().day, inDays(7));
    sql.prepare('UPDATE applications SET follow_up_on = ?, followed_up_at = ? WHERE id = ?').run(before.day, before.ticked, id);
  });

  await part('a line opens what is known now', async () => {
    const when = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10) + 'T10:00:00.000Z';
    insert("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES ('enquiry-orla', 'orla@example.com', 'Booked', ?)", at);
    insert(`INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, duration_min, created_at, kind) VALUES ('call-orla', 'enquiry-orla', 'Orla Synthetic', 'orla@example.com', ?, 30, ?, 'intro')`, when, at);
    const page = await command('today');
    await page.until(() => /Orla/.test(text(page, 'cc-bookings')), 'the call');
    sql.prepare("UPDATE intro_calls SET duration_min = 45 WHERE id = 'call-orla'").run();
    press(page.document, 'r');
    await page.settle();
    // The line reads the same before and after the new answer, so it is pressed until the new one is there.
    await page.until(() => { page.button('Orla Synthetic', page.document.getElementById('cc-bookings')).click(); return /45 minutes/.test(page.document.querySelector('.d-sheet').textContent); }, 'the same words on the line, another length behind it');
  });

  await part('loading is not a fault, and nothing is no answer', async () => {
    const engine = slow();
    const page = await command('pipeline', { fetch: instead({ 'application-service': (ask) => engine.answer(ask) }) });
    await page.until(() => page.rows().length, 'the applications');
    page.show('engine');
    await page.settle();
    assert.match(text(page, 'cc-engine'), /Loading/);
    engine.go();
    await page.until(() => /did not load/.test(text(page, 'cc-engine')), 'the fault of the engine');
    engine.good = true;
    page.button('Try again', page.document.getElementById('cc-engine')).click();
    assert.ok(page.button('Trying…', page.document.getElementById('cc-engine')), 'the button says that it is trying');
    engine.go();
    await page.until(() => /Last run/.test(text(page, 'cc-engine')), 'the engine');

    const calls = slow(edit((answer) => ({ ...answer, followUps: [], callsAwaitingOutcome: [] })));
    const calm = await command('pipeline', { fetch: instead({ overview: edit((answer) => ({ ...answer, pipeline: [], bookings: [] })), progress: edit((answer) => ({ ...answer, customers: [], actions: [] })),
      'application-service': edit((answer) => ({ ...answer, health: { ...answer.health, issues: [] } })), funnel: (ask) => calls.answer(ask) }) });
    await calm.until(() => /applications/.test(calm.said()), 'the pipeline');
    calm.show('today');
    await calm.settle();
    assert.ok(/Loading/.test(text(calm, 'cc-firm')) && !/Nothing is waiting/.test(text(calm, 'cc-firm')), text(calm, 'cc-firm'));
    calls.go();
    await calm.until(() => /Part of this list did not load/.test(text(calm, 'cc-firm')), 'the fault');
    calls.good = true;
    calm.button('Try again', calm.document.getElementById('cc-firm')).click();
    assert.ok(calm.button('Trying…', calm.document.getElementById('cc-firm')));
    calls.go();
    await calm.until(() => /Nothing is waiting/.test(text(calm, 'cc-firm')), 'an empty list');

    const some = await command('today', { fetch: instead({ funnel: () => broken() }) });
    await some.until(() => /Part of this list did not load/.test(text(some, 'cc-firm')), 'the fault of one part');
    assert.ok(waiting(some, /ends in/).length && !/\d open/.test(text(some, 'cc-firm')), 'a count of a list that is not whole: ' + text(some, 'cc-firm'));
  });

  await part('one customer\'s list that does not load', async () => {
    const own = slow();
    const page = await command('pipeline', { fetch: instead({ 'overview?customer=cian': (ask) => own.answer(ask) }) });
    await page.until(() => page.rows().length, 'the applications');
    page.document.getElementById('cc-customer').choose('cian');
    own.go();
    const notice = page.document.querySelector('.s-notice');
    await page.until(() => /A synthetic fault/.test(notice.textContent), 'the fault');
    assert.ok(page.rows().length && /only a part of this customer/.test(notice.textContent), 'the rows below are not all: ' + notice.textContent);
    page.document.getElementById('cc-more').click();
    page.button('Export this list as CSV', page.document.getElementById('cc-menu')).click();
    await page.settle();
    assert.match(messages(page), /Not exported/, 'a part of the list went out as if it were all: ' + messages(page));
    page.button('Try again', notice).click();
    assert.ok(page.button('Trying…', notice), 'nothing shows that it asks again');
    own.go();
    await page.until(() => page.button('Try again', notice), 'the button after a second fault');
    own.good = true;
    page.button('Try again', notice).click();
    own.go();
    await page.until(() => page.said() === '4 applications' && notice.hidden, 'the whole list');
  });

  await part('"Show fewer" after going down with j', async () => {
    const page = await command('pipeline', { fetch: instead({ overview: edit((answer) => ({ ...answer, pipeline: answer.pipeline.slice(0, 15) })) }) });
    await page.until(() => page.rows().length === 10, 'the first applications');
    for (let step = 0; step < 11; step++) press(page.document, 'j');
    assert.equal(page.rows().length, 15);
    page.button('Show fewer').click();
    assert.equal(page.rows().length, 10, 'the first press did nothing');
  });

  await part('saved views', async () => {
    const page = await command('pipeline');
    await page.until(() => page.rows().length, 'the applications');
    const names = () => JSON.parse(localStorage.getItem('gh-cc-views')).map((view) => view.name).join();
    const more = () => { page.document.getElementById('cc-more').click(); return page.document.getElementById('cc-menu'); };
    localStorage.setItem('gh-cc-views', 'null');
    assert.ok(page.button('Export this list as CSV', more()), 'the menu does not open');
    page.document.getElementById('cc-more').click();
    localStorage.setItem('gh-cc-views', JSON.stringify(['One', 'Two', 'Three'].map((name) => ({ name, filters: { status: 'offer' } }))));
    const remove = (name) => more().querySelectorAll('button').find((item) => item.getAttribute('aria-label') === 'Delete the view “' + name + '”').click();
    remove('One');
    remove('Two');
    page.document.querySelector('.d-toast-undo').click();
    assert.equal(names(), 'One,Three', 'Undo brings back the one view, not the other');
  });

  await part('WhatsApp numbers', async () => {
    const typed = ['087 123 4567', '+353 (0)87 123 4567', '00353 87 123 4567', '555 12', ''];
    const page = await command('pipeline', { search: '?sort=changed', fetch: instead({ overview: edit((answer) => ({ ...answer, pipeline: answer.pipeline.map((row, index) => ({ ...row, phone: typed[index] ?? null })) })) }) });
    await page.until(() => page.rows().length, 'the applications');
    const links = typed.map((_, index) => {
      page.rows()[index].querySelector('[data-part="more"]').click();
      const menu = page.document.getElementById('cc-menu');
      const link = page.link('WhatsApp', menu)?.getAttribute('href').split('?')[0] || null;
      press(menu, 'Escape');
      return link;
    });
    assert.deepEqual(links, [...Array(3).fill('https://wa.me/353871234567'), null, null], 'a number as the server reads it, and no link for one that leads nowhere');
  });

  await part('the filters in the address', async () => {
    const page = await command('pipeline', { search: '?status=synthetic&due=0' });
    await page.until(() => page.rows().length, 'the applications');
    assert.match(page.said(), /^The latest 200 of/, 'a status nobody knows is no filter');
    const nobody = await command('pipeline', { search: '?customer=nuala' });
    await nobody.until(() => nobody.said() === '0 applications', 'a customer with nothing');
    const box = nobody.document.getElementById('cc-customer');
    assert.equal(box.options.find((item) => item.value === box.value).textContent, 'Nuala Synthetic');
  });

  await part('a phone has no keys', async () => {
    const [page, due] = [await command('today'), await command('pipeline', { search: '?due=1' })];
    await page.until(() => page.document.getElementById('cc-refresh'), 'today');
    await due.until(() => due.rows().length, 'the follow-ups that are due');
    const tips = [page, due].flatMap((item) => item.all('[data-tip]').map((node) => node.getAttribute('data-tip'))).filter((tip) => /\(\w\)$/.test(tip));
    assert.deepEqual([...new Set(tips)], []);
    due.document.querySelector('[data-part="note"]').click();
    assert.ok(!/Esc/.test(text(due, 'cc-note-hint')), text(due, 'cc-note-hint'));
    press(due.document.activeElement, 'Escape');
  });

  await part('a note that was not saved is not lost', async () => {
    const page = await cians({ fetch: (path, init) => (init.method === 'PATCH' ? broken() : site(path, init)) });
    const saved = page.document.querySelector('[data-notes="cian-due"]').textContent;
    press(page.note('cian-due', 'A long note somebody typed'), 'Enter');
    page.leave();
    await page.until(() => page.document.querySelector('.d-toast.is-error'), 'the message about the failed save');
    const cell = () => page.document.querySelector('[data-notes="cian-due"]');
    assert.equal(cell().textContent, saved);
    cell().click();
    assert.equal(page.document.activeElement.value, 'A long note somebody typed');
    assert.ok(/^Not saved yet/.test(text(page, 'cc-note-hint')) && !/customer sees/.test(text(page, 'cc-note-hint')), 'the customer does not see it: ' + text(page, 'cc-note-hint'));
    press(page.document.activeElement, 'Escape');
    cell().click();
    assert.equal(page.document.activeElement.value, saved, 'Escape forgets it');
    press(page.document.activeElement, 'Escape');
  });

  await part('how old the numbers are', async () => {
    let status = 0;
    const page = await command('today', { fetch: instead({ overview: (ask) => (status ? broken(status) : ask()) }) });
    await page.until(() => text(page, 'cc-stamp') === 'Updated just now', 'the numbers');
    press(page.document, 'r');
    assert.equal(text(page, 'cc-stamp'), 'Refreshing…', 'Refresh shows that it does something');
    await page.settle();
    status = 500;
    press(page.document, 'r');
    await page.until(() => text(page, 'cc-stamp') !== 'Refreshing…', 'the answer of the refresh');
    assert.equal(text(page, 'cc-stamp'), 'Not refreshed. Trying again in a minute');
    press(page.document, 'p');
    assert.equal(text(page, 'cc-stamp'), 'Paused · Not refreshed', 'paused: it does not try again by itself');
    status = 401;
    press(page.document, 'r');
    await page.until(() => text(page, 'cc-stamp') !== 'Refreshing…', 'the answer of the refresh');
    assert.match(text(page, 'cc-stamp'), /Reload the page to log in/);
  });

  await part('going to a card of Overview that does not load', async () => {
    const overview = slow();
    const page = await command('pipeline', { search: '?customer=cian', fetch: instead({ overview: (ask) => overview.answer(ask) }) });
    await page.until(() => page.said() === '4 applications', "one customer's applications");
    const toBehind = () => { press(page.document, 'g'); press(page.document, 'c'); };
    toBehind();
    assert.deepEqual([await openTab(page), page.address.hash], ['today', '#today'], 'the address names the open tab, also while it loads');
    page.show('pipeline'); // somebody goes on to another tab before the answer is here
    page.address.hash = '#pipeline';
    overview.go();
    await page.settle();
    assert.deepEqual([await openTab(page), page.address.hash], ['pipeline', '#pipeline'], 'nobody is pulled back');
    toBehind();
    overview.go();
    await page.until(() => /A synthetic fault/.test(page.document.getElementById('command-centre').textContent), 'the fault');
    assert.equal(page.address.hash, '#today');
    page.button('Try again').click();
    assert.ok(!/A synthetic fault/.test(page.document.getElementById('command-centre').textContent), 'the old fault stays while it asks again');
    overview.good = true;
    overview.go();
    await page.until(() => page.document.getElementById('cc-behind'), 'today');
  });

  await part('Back takes away what is open over the page', async () => {
    const page = await command('today');
    await page.until(() => /Orla/.test(text(page, 'cc-bookings')), 'the calls');
    const back = () => page.win.dispatchEvent(new Event('popstate'));
    const sheet = () => !page.document.querySelector('.d-sheet').hidden;
    const booking = () => page.button('Orla Synthetic', page.document.getElementById('cc-bookings')).click();
    booking();
    back();
    assert.ok(!sheet(), 'a booking stays on the screen over another tab');
    booking();
    press(page.document, '?');
    assert.ok(sheet() && !page.document.querySelector('.d-help').open, 'the keys wait while a sheet is open');
    page.document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'k', ctrlKey: true }));
    page.all('#cc-palette-list li').find((item) => /For the firm|Pipeline/.test(item.textContent)).click();
    assert.ok(!sheet(), 'the search goes on to another place, under the sheet');
    page.document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'k', ctrlKey: true }));
    back();
    assert.ok(!page.document.querySelector('.d-palette').open, 'the search stays open');
  });

  await part('a key that is held down', async () => {
    const page = await command('pipeline', { search: '?due=1' });
    await page.until(() => page.rows().length > 1, 'the follow-ups that are due');
    const said = page.said();
    const hold = (key) => { press(page.document, key); for (let time = 0; time < 3; time++) page.document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, repeat: true })); };
    hold('j');
    assert.equal(page.all('tr.is-cursor')[0].dataset.id, page.rows().at(Math.min(3, page.rows().length - 1)).dataset.id, 'j goes on down the list');
    hold('f');
    assert.equal(Number(said.match(/\d+/)[0]) - Number(page.said().match(/\d+/)[0]), 1, 'one press marked ' + said + ', then ' + page.said());
    page.document.querySelector('.d-toast-undo').click();
  });

  await part('the refresh every minute', async () => {
    const page = await command('pipeline');
    await page.until(() => page.rows().length, 'the applications');
    const minute = () => { const now = Date.now; Date.now = () => now() + 61000; page.document.dispatchEvent(new Event('visibilitychange')); Date.now = now; const asked = page.asked(); return asked.length; };
    page.asked();
    const stage = page.document.querySelector('.s-status');
    stage.focus();
    assert.equal(minute(), 0, 'it waits while the drop-down is open');
    stage.matches = (selector) => (selector === ':open' ? false : Element.prototype.matches.call(stage, selector));
    assert.equal(minute(), 1, 'a closed drop-down that still has the keyboard stops it for good');
    await page.settle();
    page.button('Board').click();
    const job = page.document.querySelector('.s-job');
    job.classList.add('is-dragging');
    assert.equal(minute(), 0, 'it would take the card out of the hand');
    job.classList.remove('is-dragging');
    assert.equal(minute(), 1);
    await page.settle();

    // The more applications there are, the more each question reads: with 1,200 of them it is asked every 3 minutes.
    const many = await command('pipeline', { fetch: async (path, options) => {
      const answer = await site(path, options);
      return String(path).includes('/overview') ? Response.json({ ...await answer.json(), pipelineTotal: 1200 }) : answer;
    } });
    await many.until(() => many.rows().length, 'the applications');
    const after = (minutes) => { const now = Date.now; Date.now = () => now() + minutes * 61000; many.document.dispatchEvent(new Event('visibilitychange')); Date.now = now; return many.asked().length; };
    many.asked();
    assert.deepEqual([after(1), after(2), after(3)], [0, 0, 1]);
    await many.settle();
  });
  assert.deepEqual(wrong, []);
}
console.log('Passed Today and the Pipeline on screen: every line and tile opens the right place, the outcome of a call, honest counts, one customer\'s full list, a note that says who reads it, and nothing lost when the page closes.');
