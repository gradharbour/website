import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// Synthetic checks for the customer services added on top of the application service:
// CV keyword match, deliverables, permission dates, 1-on-1 sessions, progress views and the weekly summary.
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

const copy = (value) => JSON.parse(JSON.stringify(value));

// 1. CV keyword match: same whole-phrase rule as the customer CV checker, run inside his tailored CV builder.
const context = { TextEncoder, crypto };
const services = runInNewContext(await readFile(new URL('./customer-services.mjs', import.meta.url), 'utf8')
  + '\n;({ atsScore, atsTermsFor, permissionDaysLeft });', { ...context });
const terms = services.atsTermsFor({ role: 'Data Analyst', required: ['SQL', 'Power BI', 'sql', '- Python', ''] });
assert.deepEqual(copy(terms.map((item) => item.term)), ['Data Analyst', 'SQL', 'Power BI', 'Python']);
assert.deepEqual(copy(services.atsScore('Data analyst with SQL and Python. NoSQL fan.', terms)), { score: 75, missing: ['Power BI'] });
assert.equal(services.atsScore('MySQL only', services.atsTermsFor({ role: '', required: ['SQL'] })).score, 0);
assert.equal(services.atsScore('anything', []), null);
const document = runInNewContext(await readFile(new URL('./common.mjs', import.meta.url), 'utf8')
  + '\n' + await readFile(new URL('./application-service.mjs', import.meta.url), 'utf8')
  + '\n' + await readFile(new URL('./customer-services.mjs', import.meta.url), 'utf8')
  + '\n;serviceDocument({ role: "Data Analyst", company: "Acme", required: ["SQL", "Tableau"] },'
  + ' { name: "Synthetic Person", experience: "Graduate analyst.", skills: "SQL, Excel", facts: "Built SQL reports for a club." });', { ...context });
// The CV states only the customer's own facts: the target role is not written in as a heading (audit item 57), so it counts as missing.
assert.deepEqual(copy(document.ats), { score: 33, missing: ['Data Analyst', 'Tableau'] });
assert.ok(document.pdf.byteLength > 0);
const saveSource = await readFile(new URL('./application-jobs.mjs', import.meta.url), 'utf8');
assert.match(saveSource, /ats_score,ats_missing_json,ats_kind\) VALUES \(\?,\?,\?,\?,\?,\?,\?,\?,\?\)/);
// The engine's score is the share of the employer's listed requirements found, stored as that kind (migration 0022).
assert.match(saveSource, /ats \? JSON\.stringify\(ats\.missing\) : null,ats \? 'requirements' : null\)/);
console.log('Passed CV keyword match: whole-phrase rule, duplicate terms, tailored CV score and storage with each CV version.');

// Synthetic customers and engine rows, shaped like the application service writes them.
await call('/api/account', { method: 'POST', headers: alice });
await call('/api/account', { method: 'POST', headers: bob });
const at = new Date().toISOString();
const today = at.slice(0, 10);
const insert = (query, ...args) => sql.prepare(query).run(...args);
const match = (id, candidate, role, decision) => insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
  VALUES (?, ?, 'Synthetic Co', ?, 'Dublin', 'https://example.com/job', '', ?, ?, ?)`, id, candidate, role, decision, at, decision === 'pending' ? null : at);
match('m-applied', 'alice', 'Data Analyst <script>', 'approved');
match('m-emailed', 'alice', 'Junior Analyst', 'approved');
match('m-pending', 'alice', 'BI Analyst', 'pending');
match('m-bob', 'bob', 'Bob Role', 'approved');
insert(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_missing_json, ats_kind)
  VALUES ('cv-1', 'alice', 'm-applied', 'a.pdf', 10, ?, 80, '["Tableau"]', 'requirements'), ('cv-2', 'alice', 'm-emailed', 'b.pdf', 10, ?, 60, '[]', 'requirements')`, at, at);
insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id, submitted_on, follow_up_on)
  VALUES ('a-1', 'm-applied', 'submitted', '', '', ?, ?, 'cv-1', ?, ?)`, at, at, today, today);
sql.prepare("UPDATE applications SET status = 'interview', updated_at = ?, first_interview_at = ? WHERE id = 'a-1'").run(at, at);
const work = (id, candidate, state) => insert(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, cv_id, delivery_day)
  VALUES (?, ?, ?, '{"role":"Junior Analyst","company":"Synthetic Co"}', ?, '', 1, ?, ?, ?)`, id, candidate, id, state, at, id === 'm-emailed' ? 'cv-2' : null, today);
work('m-emailed', 'alice', 'emailed');
insert("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject) VALUES ('m-emailed', 'p1', 'recruiter-reply', ?, 'Re: application')", at);
insert("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject) VALUES ('m-emailed', 'p2', 'receipt', ?, 'Thanks')", at);

// 6. Progress timeline per application for the customer.
const progress = await call('/api/progress', { headers: alice });
const byId = Object.fromEntries(progress.applications.map((item) => [item.id, item]));
assert.deepEqual(Object.keys(byId).sort(), ['m-applied', 'm-emailed', 'm-pending']);
assert.equal(byId['m-applied'].stage, 'interview');
assert.deepEqual(byId['m-applied'].timeline.map((item) => item.stage), ['shortlisted', 'approved', 'submitted', 'interview']);
assert.equal(byId['m-applied'].atsScore, 80);
assert.deepEqual(byId['m-applied'].atsMissing, ['Tableau']);
assert.deepEqual(byId['m-emailed'].timeline.map((item) => item.stage), ['shortlisted', 'approved', 'submitted', 'reply']);
assert.equal(byId['m-emailed'].atsScore, 60);
assert.equal(byId['m-pending'].stage, 'shortlisted');
assert.equal((await call('/api/progress', { headers: bob })).applications.length, 1);
console.log('Passed progress timeline: shortlisted, approved, submitted, reply and interview stages, per-application keyword match, customer isolation.');

// 3. Deliverables: visible to the customer, editable only by the founder.
assert.deepEqual((await call('/api/deliverables', { headers: alice })).deliverables.map((item) => item.status), ['not_started', 'not_started', 'not_started', 'not_started']);
const change = { service: 'cv', status: 'in_progress', note: 'First draft with you on Friday', fileUrl: '' };
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change }, 401);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change, headers: alice }, 403);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change, headers: bookingStaff }, 403);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: { ...change, status: 'done' }, headers: owner }, 422);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: { ...change, fileUrl: 'http://insecure.example' }, headers: owner }, 422);
await call('/api/staff/candidates/nobody/deliverables', { method: 'PUT', data: change, headers: owner }, 404);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change, headers: owner });
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: { service: 'linkedin', status: 'delivered', note: 'Headline and About rewritten', fileUrl: 'https://drive.example/linkedin' }, headers: owner });
const delivered = (await call('/api/deliverables', { headers: alice })).deliverables;
assert.deepEqual(delivered.slice(0, 2).map((item) => [item.service, item.status, item.note]), [['cv', 'in_progress', 'First draft with you on Friday'], ['linkedin', 'delivered', 'Headline and About rewritten']]);
assert.equal(delivered[1].fileUrl, 'https://drive.example/linkedin');
assert.equal((await call('/api/deliverables', { headers: bob })).deliverables[0].status, 'not_started');
assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE subject_id = 'alice' AND action LIKE 'Updated CV Rewrite%'").get());
console.log('Passed deliverables: founder-only edits with audit, status and link validation, customer read-only view and isolation.');

// 4. Self-declared permission and days left. Older clients that omit the fields keep them.
const preferences = { roleFamily: 'Data', seniority: 'entry', minimumAnnualPay: null, currency: '', keywords: '', weeklyGoal: 5 };
await call('/api/search-preferences', { method: 'PUT', data: { ...preferences, permissionType: 'Tourist' }, headers: alice }, 422);
await call('/api/search-preferences', { method: 'PUT', data: { ...preferences, permissionType: 'Stamp 1G', permissionEnd: '2027-02-30' }, headers: alice }, 422);
const end = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
await call('/api/search-preferences', { method: 'PUT', data: { ...preferences, permissionType: 'Stamp 1G', permissionEnd: end }, headers: alice });
await call('/api/search-preferences', { method: 'PUT', data: preferences, headers: alice });
const saved = (await call('/api/search-preferences', { headers: alice })).preferences;
assert.deepEqual([saved.permissionType, saved.permissionEnd], ['Stamp 1G', end]);
const permission = (await call('/api/progress', { headers: alice })).permission;
assert.equal(permission.type, 'Stamp 1G');
assert.ok(Math.abs(permission.daysLeft - 45) <= 1);
assert.equal(services.permissionDaysLeft('2027-01-01', '2026-12-01'), 31);
assert.equal(services.permissionDaysLeft(null, '2026-12-01'), null);
const matching = await readFile(new URL('./application-service.mjs', import.meta.url), 'utf8');
assert.match(matching, /p\.sponsorship === 'needs' && job\.sponsors !== true\) return 'Sponsorship is unconfirmed/);
console.log('Passed permission dates: listed types only, valid end date, kept when omitted, days left in both views, existing sponsorship skip intact.');

// 5. 1-on-1 sessions from the dashboard on the shared slot engine.
await call('/api/sessions/slots', {}, 401);
const days = (await call('/api/sessions/slots', { headers: alice })).days;
assert.equal(days.length, 14);
const slot = days.find((day) => day.slots.length).slots[0].startsAt;
await call('/api/sessions', { method: 'POST', data: { startsAt: '2027-01-02T10:00:00.000Z' }, headers: alice }, 422);
const booked = await call('/api/sessions', { method: 'POST', data: { startsAt: slot, note: 'CV questions' }, headers: alice }, 201);
// A retry of the same booking (lost response, double click) returns that session, not an error; one session is saved.
assert.equal(booked.confirmation, 'email');
const retriedSession = await call('/api/sessions', { method: 'POST', data: { startsAt: slot, note: 'CV questions' }, headers: alice }, 201);
assert.deepEqual([retriedSession.id, retriedSession.startsAt, retriedSession.manage], [booked.id, slot, undefined]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM intro_calls WHERE kind = 'session'").get().n, 1);
await call('/api/sessions', { method: 'POST', data: { startsAt: days.find((day) => day.slots.length > 1).slots[1].startsAt }, headers: alice }, 409);
await call('/api/sessions', { method: 'POST', data: { startsAt: slot }, headers: bob }, 409);
await call('/api/intro-call', { method: 'POST', data: { name: 'Visitor', email: 'visitor@example.com', startsAt: slot, consent: true } }, 409);
assert.equal((await call('/api/sessions', { headers: alice })).sessions[0].id, booked.id);
assert.equal((await call('/api/sessions', { headers: bob })).sessions.length, 0);
const claim = await call('/api/booking-mail/claim', { method: 'POST', data: { version: 2 }, secret: env.GRADHARBOUR_BOOKING_MAIL_KEY });
const sessionMail = claim.messages.filter((item) => item.enquiryKind === 'follow-up');
assert.deepEqual(sessionMail.map((item) => item.kind).sort(), ['customer', 'staff']);
assert.ok(sessionMail.every((item) => item.startsAt === slot));
assert.ok(sessionMail.every((item) => item.durationMin === 30));
// At the booking-mail daily limit (30 pairs) nothing more is emailed, so the booking pages promise no email.
const fill = sql.prepare("INSERT INTO booking_mail (id, enquiry_id, kind, created_at, enquiry_kind) VALUES (?, ?, 'staff', ?, 'intro-call')");
const fillEnquiry = sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES (?, 'filler@example.com', 'Filler.', ?)");
const filledAt = new Date().toISOString();
for (let i = 0; i < 30; i++) { const id = crypto.randomUUID(); fillEnquiry.run(id, filledAt); fill.run(crypto.randomUUID(), id, filledAt); }
assert.equal((await call('/api/intro-call/slots')).confirmation, 'none');
assert.equal((await call('/api/sessions/slots', { headers: alice })).confirmation, 'none');
sql.exec("DELETE FROM booking_mail WHERE enquiry_id IN (SELECT id FROM public_enquiries WHERE reply_email = 'filler@example.com')");
sql.exec("DELETE FROM public_enquiries WHERE reply_email = 'filler@example.com'");
assert.equal((await call('/api/intro-call/slots')).confirmation, 'email');
const script = await readFile(new URL('../docs/booking-mail.gs', import.meta.url), 'utf8');
assert.match(script, /mail\.enquiryKind === 'follow-up'/);
console.log('Passed 1-on-1 sessions: signed-in only, offered times only, one open session, shared double-booking refusal and the existing booking mail queue.');

// An Apply Desk CV (ATS Hound, out of 100) next to the engine's: each kind keeps its own average.
insert(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind)
  VALUES ('cv-3', 'alice', 'm-pending', 'c.pdf', 10, ?, 84, 'ats-hound')`, at);

// 6. Founder view across customers: behind reasons and today's actions, owner only.
await call('/api/staff/progress', { headers: bookingStaff }, 403);
await call('/api/staff/progress', { headers: alice }, 403);
// A team member's own account (made at a Google sign-in) is marked, so the Customers dashboard leaves it out.
insert("INSERT INTO candidates (id, email, created_at) VALUES ('team-own', 'bookings@example.com', ?)", at);
const founder = await call('/api/staff/progress', { headers: owner });
assert.equal(founder.customers.find((row) => row.id === 'team-own').team, true);
assert.equal(founder.customers.find((row) => row.id === 'alice').team, false);
const aliceRow = founder.customers.find((row) => row.id === 'alice');
assert.equal(aliceRow.appliedThisWeek, 2);
assert.deepEqual([aliceRow.atsAverage, aliceRow.matchAverage], [84, 70]);
assert.deepEqual([founder.customers.find((row) => row.id === 'bob').atsAverage, founder.customers.find((row) => row.id === 'bob').matchAverage], [null, null]);
assert.equal(aliceRow.deliverablesOpen, 1);
// The Customers dashboard sorts and labels by when each account was made.
assert.match(aliceRow.joinedAt, /^\d{4}-\d{2}-\d{2}T/);
assert.ok(aliceRow.behind.some((reason) => reason.startsWith('Below weekly goal (2 of 5)')));
assert.ok(aliceRow.behind.some((reason) => reason === '1 job waiting for our team to decide'));
assert.ok(aliceRow.behind.some((reason) => /^Permission ends in 4[456] days \(self-declared\)$/.test(reason)));
assert.ok(founder.actions.some((action) => action.startsWith('Follow up Data Analyst <script> at Synthetic Co')));
assert.ok(founder.actions.includes('Finish CV Rewrite for alice@example.com'));
assert.equal((await call('/api/staff/candidates/alice/progress', { headers: owner })).applications.length, 3);
await call('/api/staff/candidates/alice/progress', { headers: bookingStaff }, 403);
console.log('Passed founder progress: owner only, weekly goal, waiting reviews, permission dates, follow-ups and open deliverables.');

// 7. Weekly summary page and the gated email copy.
const page = await request('/api/report/weekly', { headers: alice });
assert.equal(page.status, 200);
assert.equal(page.headers.get('Cache-Control'), 'private, no-store');
const html = await page.text();
assert.match(html, /Applications submitted<\/th><td>2</);
assert.match(html, /Interviews<\/th><td>1</);
assert.match(html, /Average requirements found<\/th><td>70%</);
assert.match(html, /Average keyword match<\/th><td>84 out of 100</);
// Customers never see "ATS score" (audit item 67).
assert.doesNotMatch(html, /ATS score/);
assert.doesNotMatch(html, /Average CV score/);
assert.match(await (await request('/api/staff/candidates/bob/weekly', { headers: owner })).text(), /Average CV score<\/th><td>No new tailored CVs</);
assert.match(html, /Our team is checking 1 new job for you/);
assert.match(html, /We are working on your CV Rewrite/);
assert.match(html, /Your next session is/);
assert.doesNotMatch(html, /<script>/);
assert.doesNotMatch(html, /guarantee|automated|bot\b/i);
assert.equal((await request('/api/report/weekly')).status, 401);
assert.equal((await request('/api/staff/candidates/alice/weekly', { headers: bookingStaff })).status, 403);
assert.match(await (await request('/api/staff/candidates/alice/weekly', { headers: owner })).text(), /Applications submitted<\/th><td>2</);
const updates = runInNewContext(await readFile(new URL('./job-updates.mjs', import.meta.url), 'utf8') + '\n;({ jobMailCopy });', {});
const plain = { kind: 'weekly', payload_json: JSON.stringify({ total: 1, emailTotal: 0, roles: [], replies: [] }) };
const [, without] = updates.jobMailCopy(plain, origin);
assert.doesNotMatch(without, /keyword match|requirements found/i);
const enriched = { ...plain, payload_json: JSON.stringify({ total: 1, emailTotal: 0, roles: [], replies: [], summary: { interviews: 1, atsAverage: 70, nextSteps: ['Our team is checking 1 new job for you.'] } }) };
const [, withSummary] = updates.jobMailCopy(enriched, origin);
assert.match(withSummary, /Interviews this week: 1\. Average requirements found: 70%\./);
// Summaries with one average per kind.
const summaryCopy = (summary) => updates.jobMailCopy({ ...plain, payload_json: JSON.stringify({ total: 1, emailTotal: 0, roles: [], replies: [],
  summary: { interviews: 0, nextSteps: [], ...summary } }) }, origin)[1];
assert.match(summaryCopy({ atsAverage: 84, matchAverage: 70 }), /Interviews this week: 0\. Average keyword match: 84 out of 100\. Average requirements found: 70%\./);
assert.match(summaryCopy({ atsAverage: 84, matchAverage: null }), /Interviews this week: 0\. Average keyword match: 84 out of 100\.\n/);
assert.match(summaryCopy({ atsAverage: null, matchAverage: 70 }), /Interviews this week: 0\. Average requirements found: 70%\.\n/);
assert.match(summaryCopy({ atsAverage: null, matchAverage: null }), /Interviews this week: 0\. No new tailored CVs\.\n/);
assert.match(withSummary, /- Our team is checking 1 new job/);
const jobs = await readFile(new URL('./application-jobs.mjs', import.meta.url), 'utf8');
assert.match(jobs, /jobScheduleCustomerUpdates\(db,pilot\?\.candidate,env\.GRADHARBOUR_WEEKLY_SUMMARY_ENABLED==='true'\)/);
console.log('Passed weekly summary: counts, keyword average, interviews, next steps, escaping, sign-in, owner view and the email addition gated off by default.');

// 8. A long list keeps every application (QA 23 Dec 2026, A-extra, B3, I3). Carol has an interview from two months ago, 130
// newer roles without an application and three applications from today. The page, the week's numbers and the weekly page
// all used the newest 100 roles, so the interview and part of the applications went missing.
await call('/api/account', { method: 'POST', headers: { 'oai-authenticated-user-id': 'carol', 'oai-authenticated-user-email': 'carol@example.com' } });
const carol = { 'oai-authenticated-user-id': 'carol', 'oai-authenticated-user-email': 'carol@example.com' };
const daysAgo = (days) => new Date(Date.now() - days * 86400000).toISOString();
const role = (id, created, decision = 'approved') => insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
  VALUES (?, 'carol', 'Synthetic Co', ?, 'Dublin', 'https://example.com/job', '', ?, ?, ?)`, id, 'Role ' + id, decision, created, decision === 'pending' ? null : created);
const applied = (id, created) => {
  role('m-' + id, created);
  insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on)
    VALUES (?, ?, 'submitted', '', '', ?, ?, ?)`, id, 'm-' + id, created, created, created.slice(0, 10));
};
const setStatus = (id, status, when) => sql.prepare('UPDATE applications SET status = ?, updated_at = ? WHERE id = ?').run(status, when, id);
applied('c-old', daysAgo(60));
setStatus('c-old', 'interview', daysAgo(50));
for (const id of ['c-1', 'c-2', 'c-3']) applied(id, at);
for (let index = 0; index < 130; index++) role('m-c-wait-' + String(index).padStart(3, '0'), new Date(Date.now() + 1000 + index).toISOString(), 'pending');
{
  const { applications } = await call('/api/progress', { headers: carol });
  assert.equal(applications.find((item) => item.id === 'm-c-old')?.stage, 'interview', 'an old interview stays on the page');
  assert.equal(applications.length, 134, 'every role of this customer');
  assert.equal(applications[0].id, 'm-c-wait-129', 'newest first, as before');
  assert.equal(applications.at(-1).id, 'm-c-old');
  assert.match(await (await request('/api/report/weekly', { headers: carol })).text(), /Applications submitted<\/th><td>3</);
  assert.equal((await call('/api/staff/candidates/carol/progress', { headers: owner })).applications.length, 134);
}

// 9. A corrected status is corrected everywhere (QA 23 Dec 2026, B5): the steps above the status now are left out of the
// customer's timeline, stage, week and "Status history". The database keeps the events for the team's record.
{
  const seen = async (id) => {
    const item = (await call('/api/progress', { headers: carol })).applications.find((row) => row.id === 'm-' + id);
    const { history } = await call('/api/applications/' + id + '/history', { headers: carol });
    return [item.stage, item.timeline.map((step) => step.stage).join(), history.map((step) => step.status).join()];
  };
  setStatus('c-1', 'offer', at);
  assert.deepEqual(await seen('c-1'), ['offer', 'shortlisted,approved,submitted,offer', 'submitted,offer']);
  setStatus('c-1', 'submitted', at);
  assert.deepEqual(await seen('c-1'), ['submitted', 'shortlisted,approved,submitted', 'submitted'], 'a wrong offer, put back');
  assert.match(await (await request('/api/report/weekly', { headers: carol })).text(), /Offers<\/th><td>0</);
  setStatus('c-2', 'interview', at);
  setStatus('c-2', 'rejected', at);
  assert.deepEqual(await seen('c-2'), ['rejected', 'shortlisted,approved,submitted,interview,rejected', 'submitted,interview,rejected'], 'a real refusal keeps the interview');
  setStatus('c-2', 'interview', at);
  assert.deepEqual(await seen('c-2'), ['interview', 'shortlisted,approved,submitted,interview', 'submitted,interview'], 'a wrong refusal, put back');
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM application_status_events WHERE application_id = 'c-2'").get().n, 3, 'the events stay in the database');
}

// 10. A role the customer stopped is told apart from one the team did not choose (QA 23 Dec 2026, I-extra). The stage stays
// 'declined', so counts and filters do not change.
{
  role('m-c-stopped', at, 'declined');
  sql.prepare("UPDATE matches SET withdrawn_at = ? WHERE id = 'm-c-stopped'").run(at);
  role('m-c-passed', at, 'declined');
  const pick = (list, id) => { const { stage, stoppedByCustomer } = list.applications.find((item) => item.id === id); return [stage, stoppedByCustomer]; };
  for (const list of [await call('/api/progress', { headers: carol }), await call('/api/staff/candidates/carol/progress', { headers: owner })]) {
    assert.deepEqual(pick(list, 'm-c-stopped'), ['declined', true]);
    assert.deepEqual(pick(list, 'm-c-passed'), ['declined', undefined]);
  }
}
// 11. A role the Apply queue closed is not waiting for anybody (QA 23 Dec 2026, F3): the weekly page and the team's customer
// file count the same roles as the queue.
{
  const waiting = async () => [(await (await request('/api/report/weekly', { headers: carol })).text()).match(/checking (\d+) new jobs/)[1],
    (await call('/api/staff/candidates/carol/file', { headers: owner })).file.work.matches.pending];
  assert.deepEqual(await waiting(), ['130', 130]);
  for (const [id, state, note] of [['m-c-wait-001', 'closed', 'Dropped: duplicate.'], ['m-c-wait-002', 'closed', 'Job expired'], ['m-c-wait-003', 'ready-to-decide', null]]) {
    insert("INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at) VALUES (?, 'carol', ?, ?, ?, ?)", id, state, note, at, at);
  }
  assert.deepEqual(await waiting(), ['128', 128]);
}
// 12. The activity log names what the customer did (QA 23 Dec 2026, I5 and I-extra): stopping a role read "Match declined", as
// if the team had passed on it, and on, paused and withdrawn all read "Application service setting saved".
{
  const logged = () => sql.prepare("SELECT action FROM staff_activity WHERE candidate_id = 'carol' AND actor_kind = 'customer' ORDER BY id DESC LIMIT 1").get().action;
  role('m-c-stop-me', at);
  await call('/api/matches/m-c-stop-me/decision', { method: 'POST', data: { decision: 'withdraw' }, headers: carol });
  assert.equal(logged(), 'Customer stopped the application');
  insert("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('carol', 'cv-carol', 'carol.pdf', 10, ?)", at);
  const answers = { name: 'Carol', roles: 'Data Analyst', locations: 'Dublin', workRight: 'Stamp 1G', facts: 'MSc', experience: 'Two years', skills: 'SQL', sponsorship: 'no', authorised: 'yes', mail: 'none',
    cvId: 'cv-carol', consent: 'gradharbour-delegated-v1', confirmed: true, apply: true, tailor: true };
  const save = async (mode, revision, data = {}) => { await call('/api/application-service', { method: 'PUT', data: { mode, revision, ...data }, headers: carol }); return logged(); };
  assert.equal(await save('active', 0, answers), 'Application service turned on');
  assert.equal(await save('active', 1, answers), 'Application service setting saved', 'the form saved again while it is on');
  assert.equal(await save('paused', 2), 'Application service paused');
  assert.equal(await save('active', 3, { resume: true }), 'Application service turned on');
  assert.equal(await save('withdrawn', 4), 'Application service withdrawn');
}
console.log('Passed long lists, corrected statuses and roles the customer stopped: page, week, weekly page and status history agree.');
