import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// Synthetic checks for the customer services added on top of the application service:
// CV keyword match, deliverables, permission dates, 1-on-1 sessions, progress views and the weekly summary.
// The customer reads all of it in GET /api/progress and changes their details with PUT /api/me/details (customer-dashboard.mjs). Scores and
// the roles nobody has prepared yet are for the team: GET /api/staff/candidates/:id/progress.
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
assert.match(saveSource, /ats_score,ats_missing_json,ats_kind,made_json\) VALUES \(\?,\?,\?,\?,\?,\?,\?,\?,\?,\?\)/);
// The engine's score is the share of the employer's listed requirements found, stored as that kind (migration 0022).
assert.match(saveSource, /ats \? JSON\.stringify\(ats\.missing\) : null,ats \? 'requirements' : null,JSON\.stringify\(\{by:'site'\}\)\)/);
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

// 6. Progress timeline per application, for the customer and for the team. The decision of the team is no step of the customer.
const page = (person) => call('/api/progress', { headers: person });
const teamPage = (id) => call('/api/staff/candidates/' + id + '/progress', { headers: owner });
const listed = (progress) => Object.fromEntries(progress.applications.map((item) => [item.id, item]));
const steps = (item) => item.timeline.map((step) => step.stage);
const [byId, teamById] = [listed(await page(alice)), listed(await teamPage('alice'))];
assert.deepEqual(Object.keys(byId).sort(), ['m-applied', 'm-emailed'], 'a role that nobody has prepared yet is not on the customer\'s page');
assert.deepEqual(Object.keys(teamById).sort(), ['m-applied', 'm-emailed', 'm-pending']);
assert.equal(byId['m-applied'].stage, 'interview');
assert.deepEqual(steps(byId['m-applied']), ['shortlisted', 'submitted', 'interview']);
assert.deepEqual(steps(teamById['m-applied']), ['shortlisted', 'approved', 'submitted', 'interview']);
assert.equal(teamById['m-applied'].atsScore, 80);
assert.deepEqual(teamById['m-applied'].atsMissing, ['Tableau']);
assert.deepEqual(steps(byId['m-emailed']), ['shortlisted', 'submitted', 'reply']);
assert.deepEqual(steps(teamById['m-emailed']), ['shortlisted', 'approved', 'submitted', 'reply']);
assert.equal(teamById['m-emailed'].atsScore, 60);
assert.doesNotMatch(JSON.stringify(byId), /ats[A-Z]|Tableau/, 'the score and the missing keywords stay with the team');
assert.equal(teamById['m-pending'].stage, 'shortlisted');
assert.deepEqual((await page(bob)).applications.map((item) => item.id), ['m-bob']);
console.log('Passed progress timeline: shortlisted, approved, submitted, reply and interview stages, per-application keyword match, customer isolation.');

// 3. Deliverables: editable only by the founder. The team always has all four. The customer sees what is begun, and what one of their
// services includes.
const workOf = (progress) => progress.deliverables.map((item) => [item.service, item.status]);
const nothingBegun = ['cv', 'linkedin', 'cover-letter', 'interview'].map((service) => [service, 'not_started']);
assert.deepEqual([workOf(await page(alice)), workOf(await teamPage('alice'))], [[], nothingBegun]);
const change = { service: 'cv', status: 'in_progress', note: 'First draft with you on Friday', fileUrl: '' };
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change }, 401);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change, headers: alice }, 403);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change, headers: bookingStaff }, 403);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: { ...change, status: 'done' }, headers: owner }, 422);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: { ...change, fileUrl: 'http://insecure.example' }, headers: owner }, 422);
await call('/api/staff/candidates/nobody/deliverables', { method: 'PUT', data: change, headers: owner }, 404);
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: change, headers: owner });
await call('/api/staff/candidates/alice/deliverables', { method: 'PUT', data: { service: 'linkedin', status: 'delivered', note: 'Headline and About rewritten', fileUrl: 'https://drive.example/linkedin' }, headers: owner });
const delivered = (await page(alice)).deliverables;
assert.deepEqual(delivered.map((item) => [item.service, item.status, item.note]), [['cv', 'in_progress', 'First draft with you on Friday'], ['linkedin', 'delivered', 'Headline and About rewritten']]);
assert.equal(delivered[1].fileUrl, 'https://drive.example/linkedin');
assert.deepEqual([workOf(await page(bob)), workOf(await teamPage('bob'))], [[], nothingBegun]);
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
  VALUES ('grant-bob', 'bob', 'cv-rewrite', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`)
  .run(...[-86400000, 30 * 86400000].map((ms) => new Date(Date.now() + ms).toISOString().slice(0, 10)), at, at);
assert.deepEqual(workOf(await page(bob)), [['cv', 'not_started']], 'their service includes it');
sql.exec("DELETE FROM customer_services WHERE id = 'grant-bob'");
assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE subject_id = 'alice' AND action LIKE 'Updated CV Rewrite%'").get());
console.log('Passed deliverables: founder-only edits with audit, status and link validation, customer read-only view and isolation.');

// 4. Self-declared permission and days left. A save that leaves these answers out keeps them.
const details = (person, values, status) => call('/api/me/details', { method: 'PUT', data: { values }, headers: person }, status);
assert.match((await details(alice, { visaType: 'tourist', visaExpiry: '2027-02-28' }, 422)).error, /valid visa or residence status/);
assert.match((await details(alice, { visaType: 'stamp-1g', visaExpiry: '2027-02-30' }, 422)).error, /valid date for permission valid until/);
const end = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
await details(alice, { visaType: 'stamp-1g', visaExpiry: end });
const { answers: saved } = await details(alice, { seniority: 'Entry or graduate' });
assert.deepEqual([saved.visaType, saved.visaExpiry], ['stamp-1g', end]);
// The customer sees the date, the team also the kind of permission.
const [{ permission }, { permission: forTeam }] = [await page(alice), await teamPage('alice')];
assert.deepEqual([permission.end, forTeam.type, forTeam.end], [end, 'Stamp 1G', end]);
assert.ok(Math.abs(permission.daysLeft - 45) <= 1);
assert.equal(forTeam.daysLeft, permission.daysLeft);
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
assert.deepEqual((await page(alice)).sessions.map((item) => [item.id, item.startsAt, item.status]), [[booked.id, slot, 'booked']]);
assert.equal((await page(bob)).sessions.length, 0);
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

// 6. Founder view across customers: behind reasons and today's actions, owner only. The team sets the weekly goal.
await call('/api/staff/candidates/alice/weekly-goal', { method: 'PUT', data: { weeklyGoal: 5 }, headers: owner });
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
assert.ok(aliceRow.behind.some((reason) => reason === '1 found job waits until applying is started'));
assert.ok(aliceRow.behind.some((reason) => /^Permission ends in 4[456] days \(self-declared\)$/.test(reason)));
assert.ok(founder.actions.some((action) => action.startsWith('Follow up Data Analyst <script> at Synthetic Co')));
assert.ok(founder.actions.includes('Finish CV Rewrite for alice@example.com'));
assert.equal((await call('/api/staff/candidates/alice/progress', { headers: owner })).applications.length, 3);
await call('/api/staff/candidates/alice/progress', { headers: bookingStaff }, 403);
console.log('Passed founder progress: owner only, weekly goal, waiting reviews, permission dates, follow-ups and open deliverables.');

// 7. The weekly report page, and a weekly email that an older release had queued. Both reports in full: check-customer-reports.mjs.
const reportWords = async (path, headers) => (await (await request(path, { headers })).text()).replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const weekly = await request('/api/report/weekly', { headers: alice });
assert.equal(weekly.status, 200);
assert.equal(weekly.headers.get('Cache-Control'), 'private, no-store');
const html = await weekly.text();
const shown = await reportWords('/api/report/weekly', alice);
assert.match(shown, /Applications sent 2 /);
assert.match(shown, /Interviews 1 /);
// How well a CV matches an advert is for the team (audit item 67, and the request of 23 December 2026): no score, no average, in no report.
for (const id of ['alice', 'bob']) assert.doesNotMatch(await reportWords('/api/staff/candidates/' + id + '/weekly', owner), /ATS|Average|keyword|out of 100|null/i);
// A role that waits for the team's own decision is not told either. What is told: the applications that are being prepared (part 11).
assert.doesNotMatch(shown, /preparing|checking|decide/);
assert.match(shown, /We are working on your CV Rewrite/);
assert.match(shown, /Your next session is/);
assert.doesNotMatch(html, /<script>/);
assert.doesNotMatch(html, /guarantee|automated|bot\b/i);
assert.equal((await request('/api/report/weekly')).status, 401);
assert.equal((await request('/api/staff/candidates/alice/weekly', { headers: bookingStaff })).status, 403);
assert.match(await reportWords('/api/staff/candidates/alice/weekly', owner), /Applications sent 2 /);
const updates = runInNewContext(await readFile(new URL('./job-updates.mjs', import.meta.url), 'utf8') + '\n;({ jobMailCopy });', {});
const older = (data = {}) => updates.jobMailCopy({ kind: 'weekly', payload_json: JSON.stringify({ total: 1, emailTotal: 1, roles: [], replies: [], ...data }) }, origin)[1];
assert.match(older(), /\nApplications sent: 2\n/);
assert.match(older(), /\n1 of these applications went by email and waits for the employer to confirm it\.\n/);
assert.match(older({ summary: { interviews: 1, atsAverage: 70, nextSteps: ['Our team is checking 1 new job for you.'] } }), /\nApplications sent: 2\nInterviews: 1\n[\s\S]*\nWhat happens next:\n- Our team is checking 1 new job for you\.\n/);
assert.doesNotMatch(older(), /undefined|null|NaN/);
console.log('Passed the weekly report page: counts, no scores, interviews, next steps, escaping, sign-in, owner view, and an email queued by an older release.');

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
for (let index = 0; index < 130; index++) {
  const id = 'm-c-wait-' + String(index).padStart(3, '0');
  role(id, new Date(Date.now() + 1000 + index).toISOString(), 'pending');
  // With a tailored CV ready, so the role is on the customer's page.
  insert(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at)
    VALUES (?, 'carol', ?, 'c.pdf', 10, ?)`, 'cv-' + id, id, at);
  sql.prepare('UPDATE matches SET review_cv_id = ? WHERE id = ?').run('cv-' + id, id);
}
{
  const { applications } = await page(carol);
  assert.equal(applications.find((item) => item.id === 'm-c-old')?.stage, 'interview', 'an old interview stays on the page');
  assert.equal(applications.length, 134, 'every role of this customer');
  assert.equal(applications[0].id, 'm-c-wait-129', 'newest first, as before');
  assert.equal(applications.at(-1).id, 'm-c-old');
  assert.match(await reportWords('/api/report/weekly', carol), /Applications sent 3 /);
  assert.equal((await teamPage('carol')).applications.length, 134);
}

// 9. A corrected status is corrected everywhere (QA 23 Dec 2026, B5): the steps above the status now are left out of the
// customer's timeline, stage and week, and of the team's timeline. The database keeps the events for the team's record.
{
  const seen = async (id) => {
    const [mine, team] = [listed(await page(carol))['m-' + id], listed(await teamPage('carol'))['m-' + id]];
    return [mine.stage, steps(mine).join(), steps(team).join()];
  };
  setStatus('c-1', 'offer', at);
  assert.deepEqual(await seen('c-1'), ['offer', 'shortlisted,submitted,offer', 'shortlisted,approved,submitted,offer']);
  setStatus('c-1', 'submitted', at);
  assert.deepEqual(await seen('c-1'), ['submitted', 'shortlisted,submitted', 'shortlisted,approved,submitted'], 'a wrong offer, put back');
  assert.match(await reportWords('/api/report/weekly', carol), /Offers 0 /);
  setStatus('c-2', 'interview', at);
  setStatus('c-2', 'rejected', at);
  assert.deepEqual(await seen('c-2'), ['rejected', 'shortlisted,submitted,interview,rejected', 'shortlisted,approved,submitted,interview,rejected'],
    'a real refusal keeps the interview');
  setStatus('c-2', 'interview', at);
  assert.deepEqual(await seen('c-2'), ['interview', 'shortlisted,submitted,interview', 'shortlisted,approved,submitted,interview'],
    'a wrong refusal, put back');
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM application_status_events WHERE application_id = 'c-2'").get().n, 3, 'the events stay in the database');
}

// 10. A role the customer stopped is told apart from one the team did not choose (QA 23 Dec 2026, I-extra), which stays with the
// team. The stage stays 'declined', so counts and filters do not change.
{
  role('m-c-stopped', at, 'declined');
  sql.prepare("UPDATE matches SET withdrawn_at = ? WHERE id = 'm-c-stopped'").run(at);
  role('m-c-passed', at, 'declined');
  const [mine, team] = [listed(await page(carol)), listed(await teamPage('carol'))];
  for (const list of [mine, team]) assert.deepEqual([list['m-c-stopped'].stage, list['m-c-stopped'].stoppedByCustomer], ['declined', true]);
  assert.deepEqual([team['m-c-passed'].stage, team['m-c-passed'].stoppedByCustomer], ['declined', undefined]);
  assert.equal(mine['m-c-passed'], undefined);
}
// 11. A role the Apply queue closed is not waiting for anybody (QA 23 Dec 2026, F3): the weekly page, the customer's own page and
// the team's customer file count the same roles as the queue.
{
  const waiting = async () => [(await (await request('/api/report/weekly', { headers: carol })).text()).match(/We are preparing (\d+) more applications for you\./)[1],
    (await page(carol)).applications.filter((item) => item.stage === 'shortlisted').length,
    (await call('/api/staff/candidates/carol/file', { headers: owner })).file.work.matches.pending];
  assert.deepEqual(await waiting(), ['130', 130, 130]);
  for (const [id, state, note] of [['m-c-wait-001', 'closed', 'Dropped: duplicate.'], ['m-c-wait-002', 'closed', 'Job expired'], ['m-c-wait-003', 'ready-to-decide', null]]) {
    insert("INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at) VALUES (?, 'carol', ?, ?, ?, ?)", id, state, note, at, at);
  }
  assert.deepEqual(await waiting(), ['128', 128, 128]);
}
// 12. The activity log names what the customer did (QA 23 Dec 2026, I5 and I-extra): stopping a role read "Match declined", as
// if the team had passed on it, and on, paused and stopped all read "Application service setting saved".
{
  const logged = () => sql.prepare("SELECT action FROM staff_activity WHERE candidate_id = 'carol' AND actor_kind = 'customer' ORDER BY id DESC LIMIT 1").get().action;
  role('m-c-stop-me', at);
  await call('/api/me/applications/stop', { method: 'POST', data: { matchId: 'm-c-stop-me' }, headers: carol });
  assert.equal(logged(), 'Customer stopped the application');
  insert("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('carol', 'cv-carol', 'carol.pdf', 10, ?)", at);
  const answers = { name: 'Carol', phone: '+353 85 000 0000', city: 'Dublin', visaType: 'stamp-4', roles: 'Data Analyst', locations: 'Dublin',
    expectedPay: 40000, noticePeriod: '1-month', facts: 'MSc', experience: 'Two years', skills: 'SQL', sponsorship: 'no', authorised: 'yes',
    educationLevel: 'master', educationSubject: 'Data Analytics', educationSchool: 'University College Dublin', educationYear: 2025, mail: 'none' };
  const save = async (values) => { await details(carol, values); return logged(); };
  const setting = async (mode, revision, data = {}) => {
    await call('/api/application-service', { method: 'PUT', data: { mode, revision, ...data }, headers: carol });
    return logged();
  };
  assert.equal(await save(answers), 'Application service turned on', 'the save that completes the details');
  assert.equal(await save(answers), 'Details saved', 'the details saved again while it is on');
  assert.equal(await setting('paused', 2), 'Application service paused');
  assert.equal(await setting('paused', 3), 'Application service setting saved', 'the same setting again is no change');
  assert.equal(await setting('active', 4, { resume: true }), 'Application service turned on');
  assert.equal(await setting('withdrawn', 5), 'Application service stopped');
}
console.log('Passed long lists, corrected statuses and roles the customer stopped: page, week, weekly page and the team\'s list agree.');
