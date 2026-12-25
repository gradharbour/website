import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Synthetic checks for the weekly and monthly reports (Deepak, 23 Dec 2026: "all weekly and monthly reports ... that we send are seen in
// their dashboard and also emailed"): who gets one and when, the list in the dashboard, the report page, the email, what Operations
// can do, and that the four of them show the same numbers. Fictional example.com people; the clock is set by each part.
const RealDate = Date;
let clock = RealDate.parse('2026-12-31T10:00:00Z');
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
};
const setClock = (time) => { clock = RealDate.parse(time); return clock; };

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
const sent = [];
const refuse = new Set();
const MAIL = { async send(message) { if (refuse.has(message.to)) throw Object.assign(new Error('rejected'), { code: 'E_DELIVERY_FAILED' }); sent.push(message); return { messageId: 'm-' + sent.length }; } };
const env = { DB, MAIL, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com',
  HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32),
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, bookings, ada, hana] = ['owner', 'bookings', 'ada', 'hana'].map(person);
let ip = 10;
const request = (path, { method = 'GET', data, headers = {} } = {}, useEnv = env) => worker.fetch(new Request(origin + path, { method,
  headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), useEnv);
async function call(path, options = {}, status = 200, useEnv = env) {
  const response = await request(path, options, useEnv);
  const body = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}
const page = async (path, headers) => {
  const response = await request(path, { headers });
  assert.equal(response.status, 200, path);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  return response.text();
};
const words = (html) => html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
async function runs(cron, time, useEnv = env) {
  setClock(time);
  const waits = [];
  const errors = [];
  const [log, error] = [console.log, console.error];
  console.log = () => {};
  console.error = (...line) => errors.push(line.join(' '));
  try {
    await worker.scheduled({ cron, scheduledTime: clock }, useEnv, { waitUntil: (promise) => waits.push(promise) });
    await Promise.all(waits);
  } finally { [console.log, console.error] = [log, error]; }
  return errors;
}
const HOURLY = '15 * * * *';
const TICK = '*/5 * * * *';
const MONDAY = '0 8 * * *';
const put = (query, ...args) => sql.prepare(query).run(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);
const keys = (like) => sql.prepare('SELECT id FROM service_mail WHERE id LIKE ? ORDER BY id').all(like).map((row) => row.id);

// ---------- The people ----------
// ada: the service is on. ben: paused now, with applications in December. cleo: paused, nothing sent in December. dora: stopped.
// eve: her paid service ended in November. fay: joined on 1 January. gus: asked for his account to be deleted. hana: on, nothing sent yet.
const customer = (id, mode, { created = '2026-10-01T09:00:00.000Z', name = null, service = null } = {}) => {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, id + '@example.com', created);
  if (name) put("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', '', '', '', '', ?)", id, name, created);
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, 'cv', '{}', ?)", id, mode, created);
  if (service) put(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', '2026-10-01', ?, 'owner@example.com', ?, 'owner@example.com', ?)`, 'svc-' + id, id, service, created, created);
};
customer('ada', 'active', { name: 'Ada <b>Demo</b>', service: '2027-12-31' });
customer('ben', 'paused', { name: 'Ben Demo' });
customer('cleo', 'paused');
customer('dora', 'withdrawn');
customer('eve', 'active', { service: '2026-11-20' });
customer('fay', 'active', { created: '2027-01-01T08:00:00.000Z' });
customer('gus', 'active');
put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('gus', '2026-12-20T09:00:00.000Z')");
customer('hana', 'active', { service: '2027-12-31' });

let n = 0;
const role = (who, day, company, status = 'submitted') => {
  const [id, at] = ['r' + (++n), day + 'T12:00:00.000Z'];
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, ?, 'Data Analyst', 'Dublin', ?, '', 'approved', ?, ?)",
    id, who, company, 'https://jobs.example.com/' + id, at, at);
  put("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES (?, ?, ?, '', '', ?, ?, ?)", 'a-' + id, id, status, at, at, day);
  return id;
};
const answer = (match, who, day, category) => put(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at)
  VALUES (?, ?, ?, 'team', ?, ?, 'owner@example.com', ?)`, 'u' + (++n), 'a-' + match, who, category, day + 'T15:00:00.000Z', day + 'T15:00:00.000Z');
// Ada: 2 in November; 5 in December (the first and the last day are in it) and one by email; 2 in January.
const november = role('ada', '2026-11-10', 'Alpha');
const answered = role('ada', '2026-11-20', 'Beta');
answer(answered, 'ada', '2026-11-25', 'info');
role('ada', '2026-12-01', 'Gamma');
const interview = role('ada', '2026-12-05', 'Delta <script>');
answer(interview, 'ada', '2026-12-06', 'received'); // a receipt is not a reply
answer(interview, 'ada', '2026-12-14', 'interview');
put("UPDATE applications SET status = 'interview', updated_at = '2026-12-14T15:05:00.000Z', first_interview_at = '2026-12-14T15:05:00.000Z' WHERE id = ?", 'a-' + interview);
put('DELETE FROM application_status_events WHERE application_id = ?', 'a-' + interview);
put("INSERT INTO application_status_events (application_id, status, occurred_at) VALUES (?, 'interview', '2026-12-14T15:05:00.000Z')", 'a-' + interview);
answer(november, 'ada', '2026-12-20', 'rejection'); // an answer in December to an application of November
const own = role('ada', '2026-12-10', 'Epsilon');
put("INSERT INTO automation_state (key, value, updated_at) VALUES (?, '1', '2026-12-10T12:00:00.000Z')", 'applydesk-self-applied:' + own);
role('ada', '2026-12-22', 'Zeta');
role('ada', '2026-12-31', 'Eta');
put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES ('mailed', 'ada', 'Theta', 'Data Analyst', 'Dublin', 'https://jobs.example.com/mailed', '', 'approved', '2026-12-15T12:00:00.000Z', '2026-12-15T12:00:00.000Z')");
put(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, delivery_day)
  VALUES ('mailed', 'ada', 'mailed', '{"role":"Data Analyst","company":"Theta"}', 'emailed', '', 1, '2026-12-15T12:00:00.000Z', '2026-12-15')`);
role('ada', '2027-01-01', 'Iota');
role('ada', '2027-01-12', 'Kappa');
put(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind)
  VALUES ('cv-ada', 'ada', ?, 'ada.pdf', 10, '2026-12-12T12:00:00.000Z', 84, 'ats-hound')`, own);
put("INSERT INTO service_deliverables (candidate_id, service, status, note, updated_by, updated_at) VALUES ('ada', 'cv', 'delivered', '', 'owner@example.com', '2026-12-18T12:00:00.000Z')");
put("INSERT INTO service_deliverables (candidate_id, service, status, note, updated_by, updated_at) VALUES ('ada', 'linkedin', 'in_progress', '', 'owner@example.com', '2026-12-19T12:00:00.000Z')");
role('ben', '2026-12-09', 'Lambda');
role('ben', '2026-12-30', 'Mu');
put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, team_decides, started_at, updated_by, updated_at) VALUES ('ben', 1, 12, 1, '2026-12-01T09:00:00.000Z', 'owner@example.com', '2026-12-01T09:00:00.000Z')");
role('cleo', '2026-11-12', 'Nu');
role('dora', '2026-12-09', 'Xi');
role('eve', '2026-11-12', 'Omicron');
role('gus', '2026-12-09', 'Pi');

// ---------- 1. The list before any report: this week and this month so far ----------
setClock('2026-12-31T10:00:00Z');
{
  const list = await call('/api/me/reports', { headers: ada });
  assert.deepEqual(list.reports, []);
  assert.deepEqual(list.current.week, { kind: 'weekly', label: '28 December 2026 to 3 January 2027', from: '2026-12-28', to: '2027-01-03',
    counts: { submitted: 2, replies: 0, interviews: 0, offers: 0 }, href: '/api/report/weekly?week=2026-12-28' });
  assert.deepEqual(list.current.month, { kind: 'monthly', label: 'December 2026', from: '2026-12-01', to: '2026-12-31',
    counts: { submitted: 6, replies: 2, interviews: 1, offers: 0 }, href: '/api/report/monthly?month=2026-12' });
  await call('/api/me/reports', {}, 401);
  await call('/api/me/reports', { method: 'POST', headers: ada, data: {} }, 405);
}
console.log('Passed the list without reports: this week and this month so far, by Irish days, the first and the last day of the month in it.');

// ---------- 2. The monthly run ----------
// From 09:00 UTC on the first day of the month, once; an hour that was missed is made up for until the 7th.
await runs(HOURLY, '2027-01-01T08:15:00Z');
assert.deepEqual(keys('monthly-%'), [], 'not before 09:00 UTC');
const failing = { ...env, DB: { ...DB, batch(queries) { if (queries.some((query) => /INTO service_mail/.test(query.query))) throw new Error('Synthetic failure'); return DB.batch(queries); } } };
assert.ok((await runs(HOURLY, '2027-01-01T09:15:00Z', failing)).some((line) => line.startsWith('Monthly report run failed')));
assert.equal(one("SELECT status FROM ops_runs WHERE job = 'monthly'").status, 'failed');
assert.deepEqual(await runs(HOURLY, '2027-01-01T10:15:00Z'), []);
assert.deepEqual(keys('monthly-%'), ['monthly-ada-2026-12', 'monthly-ben-2026-12', 'monthly-hana-2026-12'],
  'on, or paused with something sent in December; not: paused with nothing sent, stopped, service ended before December, joined after it, being deleted');
assert.deepEqual(sql.prepare("SELECT status FROM ops_runs WHERE job = 'monthly' ORDER BY started_at").all().map((row) => row.status), ['failed', 'ok']);
await runs(HOURLY, '2027-01-01T11:15:00Z');
assert.equal(one("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'monthly'").n, 2, 'once a month');
const december = JSON.parse(one("SELECT payload_json AS p FROM service_mail WHERE id = 'monthly-ada-2026-12'").p);
assert.deepEqual(december.month, { start: '2026-12-01', end: '2027-01-01' });
assert.deepEqual(december.counts, { submitted: 6, replies: 2, interviews: 1, offers: 0 });
assert.deepEqual(december.before, { submitted: 2, replies: 1, interviews: 0, offers: 0, name: 'November' });
console.log('Passed the monthly run: from 09:00 on the 1st, tried again after a failure, once a month, for the right customers.');

// ---------- 3. In the dashboard at once, then emailed ----------
{
  const [report] = (await call('/api/me/reports', { headers: ada })).reports;
  assert.deepEqual(report, { kind: 'monthly', label: 'December 2026', from: '2026-12-01', to: '2026-12-31', counts: december.counts,
    href: '/api/report/monthly?month=2026-12', state: 'waiting', at: '2027-01-01T10:15:00.000Z' });
}
await runs(TICK, '2027-01-01T10:20:00Z');
const [mail] = sent.filter((message) => message.to === 'ada@example.com');
assert.equal(sent.filter((message) => message.to === 'ada@example.com').length, 1);
assert.equal(mail.subject, 'Your GradHarbour monthly report: December 2026');
assert.equal(mail.replyTo, 'gradharbour@example.com');
assert.match(mail.text, /^Hi Ada,\n\nHere is your monthly report, for December 2026\.\n\n/);
assert.match(mail.text, /\nApplications sent: 6 \(November: 2\)\nEmployer replies: 2 \(November: 1\)\nInterviews: 1 \(November: 0\)\nOffers: 0 \(November: 0\)\n/);
assert.match(mail.text, /1 of these applications went by email and waits for the employer to confirm it\./);
assert.match(mail.text, /Of the 6 roles applied for in December, 1 has a reply so far \(17%\) and 1 an interview \(17%\)\. Many employers take weeks to answer, so this can still change\./);
// Every counted application is in the list, the one by email too, newest first.
assert.match(mail.text, /\nApplications sent in December:\n- Data Analyst at Eta · submitted\n- Data Analyst at Zeta · submitted\n- Data Analyst at Theta · sent by email\n- Data Analyst at Epsilon · applied by you · submitted\n- Data Analyst at Delta <script> · interview\n- Data Analyst at Gamma · submitted\n/);
// Each answer opens its application.
const placeOf = (id) => '/dashboard#applications?job=' + encodeURIComponent(id);
assert.ok(mail.text.includes('\nAnswers from employers:\n- Data Analyst at Alpha · unsuccessful\n  ' + origin + placeOf(november) + '\n- Data Analyst at Delta <script> · interview invitation\n  ' + origin + placeOf(interview) + '\n'), mail.text);
assert.match(mail.text, /\nFinished for you in December:\n- CV Rewrite\n/);
assert.match(mail.text, /\nWhat happens next:\n- We are working on your LinkedIn Profile Optimisation\.\n/);
assert.ok(mail.text.includes('Open this report (log in first): ' + origin + '/api/report/monthly?month=2026-12\nAll your reports: ' + origin + '/dashboard#reports'));
assert.match(mail.text, /The GradHarbour team$/);
assert.doesNotMatch(mail.text, /<b>|guarantee|automated|ATS score|Apply Desk|ApplyJet|undefined|null|NaN/i);
const quietMail = sent.find((message) => message.to === 'hana@example.com');
assert.match(quietMail.text, /^Hi,\n\nHere is your monthly report, for December 2026\.\n\nNo applications went out in December\.\n/);
assert.doesNotMatch(quietMail.text, /Of the 0 roles|undefined|null|NaN/);
assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Monthly report sent' AND candidate_id = 'ada'").n, 1);
assert.deepEqual((({ state, at }) => [state, at])((await call('/api/me/reports', { headers: ada })).reports[0]), ['emailed', '2027-01-01T10:20:00.000Z']);
console.log('Passed the monthly email: the numbers with the month before, the list, the answers, the finished work, next steps and the links.');

// ---------- 4. The weekly report, the same way ----------
await runs(MONDAY, '2027-01-04T08:00:00Z');
assert.deepEqual(keys('weekly-%-2027-01-04'), ['weekly-ada-2027-01-04', 'weekly-ben-2027-01-04', 'weekly-fay-2027-01-04', 'weekly-hana-2027-01-04'],
  'the same rule; Fay joined in that week, so she has a weekly report and had none for December');
await runs(TICK, '2027-01-04T09:05:00Z');
await runs(TICK, '2027-01-04T09:10:00Z');
const weekMail = sent.filter((message) => message.to === 'ada@example.com').at(-1);
assert.equal(weekMail.subject, 'Your GradHarbour weekly report');
assert.match(weekMail.text, /^Hi Ada,\n\nHere is your weekly report, for 28 December 2026 to 3 January 2027\.\n\n/);
assert.match(weekMail.text, /\nApplications sent: 2\nEmployer replies: 0\nInterviews: 0\nOffers: 0\n/);
assert.match(weekMail.text, /Of the 6 roles applied for in the 30 days to 3 January, 1 has a reply so far \(17%\) and 1 an interview \(17%\)\./);
assert.match(weekMail.text, /\nApplications sent that week:\n- Data Analyst at Iota · submitted\n- Data Analyst at Eta · submitted\n/);
assert.ok(weekMail.text.includes('/api/report/weekly?week=2026-12-28\n'));
// One Monday email: Apply Desk ran for Ben, whose service is paused. He used to get a second one, "Your GradHarbour week".
assert.deepEqual(sent.filter((message) => message.to === 'ben@example.com').map((message) => message.subject),
  ['Your GradHarbour monthly report: December 2026', 'Your GradHarbour weekly report']);
{
  const { reports } = await call('/api/me/reports', { headers: ada });
  assert.deepEqual(reports.map((item) => [item.kind, item.label, item.counts.submitted, item.state]),
    [['weekly', '28 December 2026 to 3 January 2027', 2, 'emailed'], ['monthly', 'December 2026', 6, 'emailed']], 'newest first');
}
console.log('Passed the weekly report: the same rule and the same list, and one Monday email for everybody.');

// ---------- 5. Reports from before this release, and a week with two emails ----------
setClock('2027-01-15T10:00:00Z');
const oldRow = (id, sentAt, payload) => put("INSERT INTO service_mail (id, candidate_id, kind, next_at, sent_at, payload_json) VALUES (?, 'ada', 'weekly', ?, ?, ?)",
  id, (sentAt || '2027-01-13T08:00:00.000Z'), sentAt, JSON.stringify(payload));
oldRow('weekly-ada-2026-11-30', '2026-11-30T08:01:00.000Z', { total: 0, emailTotal: 0, roles: [], replies: [] }); // the week before that Monday
oldRow('weekly-ada-2026-11-18-team', '2026-11-18T14:00:00.000Z', { total: 1, emailTotal: 0, roles: [], replies: [] }); // sent by the team in that week
oldRow('weekly-ada-2027-01-13-team', null, { total: 1, emailTotal: 0, roles: [], replies: [], week: { start: '2027-01-11', end: '2027-01-18' } });
oldRow('weekly-ada-2027-01-12-team', '2027-01-12T14:00:00.000Z', { total: 1, emailTotal: 0, roles: [], replies: [], week: { start: '2027-01-11', end: '2027-01-18' } });
{
  const { current, reports } = await call('/api/me/reports', { headers: ada });
  assert.deepEqual(reports.map((item) => [item.kind, item.from, item.counts.submitted, item.state, item.at?.slice(0, 10)]), [
    ['weekly', '2027-01-11', 1, 'emailed', '2027-01-12'], // two rows for one week are one report, and it was emailed
    ['weekly', '2026-12-28', 2, 'emailed', '2027-01-04'], ['monthly', '2026-12-01', 6, 'emailed', '2027-01-01'],
    ['weekly', '2026-11-23', 0, 'emailed', '2026-11-30'], ['weekly', '2026-11-16', 1, 'emailed', '2026-11-18']]);
  assert.deepEqual([current.week.counts.submitted, current.month.counts.submitted, current.month.label], [1, 2, 'January 2027']);
}
// Twenty-four months of both kinds and hundreds of roles are one short list, for a handful of database calls.
{
  for (let i = 0; i < 100; i++) oldRow('weekly-ada-' + new RealDate(RealDate.parse('2024-12-30T00:00:00Z') + i * 7 * 86400000).toISOString().slice(0, 10), '2025-01-01T08:00:00.000Z', {});
  calls = 0;
  const { reports } = await call('/api/me/reports', { headers: ada });
  assert.ok(reports.length >= 100, 'every report we sent is there: ' + reports.length);
  assert.ok(calls <= 10, 'the list used ' + calls + ' database calls');
  put("DELETE FROM service_mail WHERE sent_at = '2025-01-01T08:00:00.000Z'");
}
console.log('Passed older reports: their week comes from their day, two emails for one week are one report, a long history stays complete.');

// ---------- 6. The report page ----------
{
  const html = await page('/api/report/monthly?month=2026-12', ada);
  const text = words(html);
  assert.match(html, /<title>Your monthly report \| GradHarbour<\/title>/);
  assert.match(text, /Your monthly report December 2026 Ada &lt;b&gt;Demo&lt;\/b&gt;/);
  for (const line of [/Applications sent 6 4 more than in November/, /Employer replies 2 1 more than in November/, /Interviews 1 1 more than in November/, /Offers 0 Same as in November/]) assert.match(text, line);
  // How the team works stays with the team (Deepak, 23 Dec 2026): no CV score, and no number of roles it only looked at.
  assert.doesNotMatch(text, /keyword|requirements found|out of 100|shortlist/i);
  // Week by week, cut at the ends of the month: 1 and 5 December; 10; 15 by email; 22; 31.
  assert.match(text, /1 to 6 December 2 0 7 to 13 December 1 0 14 to 20 December 1 2 21 to 27 December 1 0 28 to 31 December 1 0/);
  assert.match(html, /Delta &lt;script&gt;/);
  assert.match(text, /Data Analyst Epsilon Applied by you/);
  assert.match(text, /Data Analyst Alpha Unsuccessful/);
  assert.match(text, /CV Rewrite/);
  assert.match(html, /href="\/dashboard#reports"/);
  // Every application and every answer on the page opens the application it speaks about.
  assert.equal(html.match(/<a class="r-role"/g).length, html.match(/<time /g).length);
  for (const id of [november, interview]) assert.ok(html.includes('<a class="r-role" href="' + placeOf(id) + '">'), id);
  assert.match(html, /href="\?month=2026-11"/, 'the month before');
  assert.match(html, /href="\?month=2027-01"/, 'the month after');
  assert.doesNotMatch(html, /\sstyle=|<script>|onclick=|ATS score/i, 'the Content-Security-Policy allows no inline code');
  assert.doesNotMatch(text, /undefined|null|NaN|guarantee|automated/i);
}
{
  const html = await page('/api/report/weekly?week=2026-12-30', ada); // any day of the week
  assert.match(words(html), /Your weekly report 28 December 2026 to 3 January 2027/);
  assert.match(words(html), /Applications sent 2 1 more than the week before/);
  assert.match(html, /href="\?week=2026-12-21"/);
}
assert.match(words(await page('/api/report/monthly', ada)), /January 2027 so far/, 'without a month: this month');
assert.match(words(await page('/api/report/weekly', ada)), /11 to 17 January 2027 so far/);
assert.doesNotMatch(await page('/api/report/weekly', ada), /href="\?week=2027-01-18"/, 'no link into the future');
{
  // Hana joined on 1 October 2026: no link to the month before, and nothing to compare her first month with.
  const html = await page('/api/report/monthly?month=2026-10', hana);
  assert.doesNotMatch(html, /href="\?month=2026-09"/);
  assert.doesNotMatch(words(html), /than in September|Same as in September/);
  assert.match(words(html), /No applications went out in October/);
}
for (const bad of ['monthly?month=2026-13', 'monthly?month=soon', 'monthly?month=2027-02', 'weekly?week=2026-02-30', 'weekly?week=2027-01-20']) await call('/api/report/' + bad, { headers: ada }, 422);
await call('/api/report/monthly', { method: 'POST', headers: ada, data: {} }, 405);
console.log('Passed the report page: numbers against the period before, week by week, roles, answers, finished work, no inline code, only real periods.');

// ---------- 7. Four places, the same numbers ----------
{
  const { reports } = await call('/api/me/reports', { headers: ada });
  const emailed = Object.fromEntries([...mail.text.matchAll(/^(Applications sent|Employer replies|Interviews|Offers): (\d+)/gm)].map(([, name, count]) => [name, Number(count)]));
  const shown = words(await page('/api/report/monthly?month=2026-12', ada));
  const listed = reports.find((item) => item.kind === 'monthly').counts;
  for (const [name, key] of [['Applications sent', 'submitted'], ['Employer replies', 'replies'], ['Interviews', 'interviews'], ['Offers', 'offers']]) {
    assert.equal(emailed[name], listed[key], name + ': email and list');
    assert.match(shown, new RegExp(name + ' ' + listed[key] + ' '), name + ': page and list');
  }
}

// ---------- 8. A link in an email, opened while logged out ----------
for (const [path, place] of [['/api/report/monthly?month=2026-12', '#reports'], ['/api/report/weekly', '#reports'], ['/api/cv/some-file', '#cv'], ['/api/application-service/some-work/interview-prep', '#applications?job=some-work']]) {
  const response = await request(path, { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } });
  assert.deepEqual([response.status, response.headers.get('Location')], [303, '/dashboard' + place], path + ': the browser goes to the log-in, not to a line of code');
  assert.equal((await request(path)).status, 401, path + ': a script still gets 401');
}
assert.equal((await request('/api/profile', { headers: { accept: 'text/html' } })).status, 401);
console.log('Passed the links in emails: logged out, they lead to the log-in and then to the right part of the dashboard.');

// ---------- 9. Operations ----------
{
  const mine = await call('/api/me/reports', { headers: ada });
  const team = await call('/api/staff/candidates/ada/reports', { headers: owner });
  assert.deepEqual(team.reports.map(({ note, ...item }) => ({ ...item, href: null })), mine.reports.map((item) => ({ ...item, href: null })), 'the team sees the same reports');
  assert.equal(team.reports[0].href, '/api/staff/candidates/ada/weekly?week=2027-01-11');
  assert.equal(team.reports.find((item) => item.kind === 'monthly').href, '/api/staff/candidates/ada/monthly?month=2026-12');
  assert.deepEqual(team.mail, { ready: true, sender: 'cloudflare' });
  // What "send now" would send, known before anybody presses it: the week and the month, and that both went out already.
  assert.deepEqual(Object.entries(team.send).map(([kind, item]) => [kind, item.label, Object.keys(item)]), [['weekly', '11 to 17 January 2027', ['label', 'sentAt']], ['monthly', 'December 2026', ['label', 'sentAt']]]);
  assert.equal(team.send.monthly.sentAt, team.reports.find((item) => item.kind === 'monthly').at);
  assert.equal(mine.send, undefined, 'only for the team');
  assert.match(words(await page('/api/staff/candidates/ada/monthly?month=2026-12', owner)), /Applications sent 6/);
  assert.match(await page('/api/staff/candidates/ada/monthly?month=2026-12', owner), /href="\/dashboard\?customer=ada#reports"/, 'back to that customer’s dashboard');
  assert.ok((await page('/api/staff/candidates/ada/monthly?month=2026-12', owner)).includes('href="/dashboard?customer=ada#applications?job=' + encodeURIComponent(interview) + '"'), 'and an application opens there too');
  // The read-only look at the customer's dashboard has the same tab.
  assert.deepEqual(await call('/api/staff/candidates/ada/view/me/reports', { headers: owner }), mine);
  assert.match(await page('/api/staff/candidates/ada/view/report/monthly?month=2026-12', owner), /href="\/dashboard\?customer=ada#reports"/);
  for (const path of ['reports', 'monthly', 'monthly-email', 'view/me/reports']) assert.equal((await request('/api/staff/candidates/ada/' + path, { headers: bookings })).status, 403, path);
  await call('/api/staff/candidates/nobody/reports', { headers: owner }, 404);
  await call('/api/staff/candidates/ada/reports', { method: 'POST', headers: owner, data: {} }, 405);
}
// "Send last month's report now": the finished month, never twice, and only to a customer who gets one.
{
  const send = (id, kind, status = 200) => call('/api/staff/candidates/' + id + '/' + kind + '-email', { method: 'POST', headers: owner, data: {} }, status);
  assert.equal((await send('ada', 'monthly')).state, 'already-sent');
  put("DELETE FROM service_mail WHERE id = 'monthly-hana-2026-12'");
  assert.deepEqual((await call('/api/staff/candidates/hana/reports', { headers: owner })).send.monthly, { label: 'December 2026' }, 'can be sent');
  const before = sent.length;
  const answer = await send('hana', 'monthly');
  assert.deepEqual([answer.state, sent.length - before, sent.at(-1).subject], ['sent', 1, 'Your GradHarbour monthly report: December 2026']);
  assert.deepEqual(answer.reports.filter((item) => item.kind === 'monthly').map((item) => [item.label, item.state]), [['December 2026', 'emailed']]);
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Monthly report queued' AND candidate_id = 'hana'").n, 1);
  assert.equal((await send('dora', 'monthly', 409)).error, 'This customer’s Application Support is not on, so they get no monthly report.');
  assert.deepEqual((await call('/api/staff/candidates/dora/reports', { headers: owner })).send, {
    weekly: { label: '11 to 17 January 2027', refused: 'This customer’s Application Support is not on, so they get no weekly report.' },
    monthly: { label: 'December 2026', refused: 'This customer’s Application Support is not on, so they get no monthly report.' } }, 'the same reasons before the press');
  assert.equal((await send('cleo', 'monthly', 409)).error, 'Their Application Support is paused and nothing was sent in December 2026, so there is no report.');
  assert.equal((await send('eve', 'monthly', 409)).error, 'This customer’s paid service has ended.');
  assert.equal((await send('fay', 'monthly', 409)).error, 'This customer joined after December 2026.');
  assert.equal((await send('gus', 'monthly', 409)).error, 'This customer asked for their account to be deleted, so no report goes out.');
  assert.equal((await send('ben', 'weekly', 409)).error, 'Their Application Support is paused and nothing was sent this week, so there is no report.');
  assert.equal((await send('hana', 'weekly')).state, 'sent');
  assert.equal((await send('hana', 'weekly')).state, 'already-sent', 'one weekly report a week');
  await call('/api/staff/candidates/ada/monthly-email', { method: 'PUT', headers: owner, data: {} }, 405);
}
// A report that could not be emailed is still in the dashboard. The customer sees no fault of ours; the team sees why.
{
  refuse.add('hana@example.com');
  put("UPDATE service_mail SET sent_at = NULL, attempts = 5, next_at = ? WHERE id = 'monthly-hana-2026-12'", '2027-01-15T09:00:00.000Z');
  const { reports } = await call('/api/me/reports', { headers: hana });
  assert.deepEqual(reports.filter((item) => item.kind === 'monthly').map(({ state, at, note }) => [state, at, note]), [['ready', '2027-01-15T09:00:00.000Z', undefined]]);
  const team = (await call('/api/staff/candidates/hana/reports', { headers: owner })).reports.find((item) => item.kind === 'monthly');
  assert.deepEqual([team.state, team.note], ['not-sent', 'Not sent: refused 5 times.']);
  refuse.clear();
}
console.log('Passed Operations: the same list with the reason of an email that failed, the pages, "send now" for both kinds, permissions.');

// ---------- 10. Summer time ----------
// March 2027 ends at 23:00 UTC on the 31st, and April begins there: a reply at 23:30 UTC on 31 March is an April reply.
{
  setClock('2027-04-10T10:00:00Z');
  const late = role('ada', '2027-03-31', 'Rho');
  put(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at)
    VALUES ('u-dst', ?, 'ada', 'team', 'info', '2027-03-31T23:30:00.000Z', 'owner@example.com', '2027-03-31T23:30:00.000Z')`, 'a-' + late);
  assert.match(words(await page('/api/report/monthly?month=2027-03', ada)), /Applications sent 1 .*Employer replies 0 /);
  assert.match(words(await page('/api/report/monthly?month=2027-04', ada)), /Applications sent 0 .*Employer replies 1 /);
}
console.log('Passed summer time: a month begins and ends at midnight Irish time.');

// ---------- 11. Many customers, many applications ----------
// One run makes 20 reports and the next hourly run makes the rest, so a run stays small. More to do is no fault: no alert is opened for it.
{
  for (let i = 10; i < 35; i += 1) customer('many' + i, 'active', { created: '2027-04-01T09:00:00.000Z' });
  for (let i = 0; i < 55; i += 1) role('many10', '2027-04-' + String(2 + (i % 28)).padStart(2, '0'), 'Firm ' + i);
  const made = () => one("SELECT COUNT(*) AS n FROM service_mail WHERE id LIKE 'monthly-%-2027-04'").n;
  const alerts = async () => (await call('/api/staff/alerts', { method: 'POST', headers: owner, data: {} })).alerts
    .filter((item) => !item.resolvedAt && item.key.includes('monthly')).map((item) => item.key);
  assert.deepEqual(await runs(HOURLY, '2027-05-01T09:15:00Z'), ['Monthly report run failed: MonthlyNotFinished']);
  assert.equal(made(), 20);
  assert.deepEqual(await alerts(), [], 'the next hourly run carries on, so nobody is told that something failed');
  setClock('2027-05-01T11:30:00Z');
  assert.deepEqual(await alerts(), ['job:monthly'], 'two hours later nothing carried on: now it is a fault');
  assert.deepEqual(await runs(HOURLY, '2027-05-01T12:15:00Z'), []);
  assert.equal(made(), 28, 'the 25 new customers, Ada, Fay and Hana');
  assert.deepEqual(await alerts(), []);
  for (let minute = 20; minute < 60; minute += 5) await runs(TICK, '2027-05-01T12:' + minute + ':00Z');
  const long = sent.find((message) => message.to === 'many10@example.com').text;
  assert.equal(long.match(/^- Data Analyst at Firm /gm).length, 50, 'an email lists 50 applications');
  assert.match(long, /\n- and 5 more in your dashboard\n/);
  assert.match(long, /Of the 55 roles applied for in April, none has a reply yet\. Many employers take weeks to answer/);
  const html = await page('/api/report/monthly?month=2027-04', person('many10'));
  assert.match(html, /<summary>Show 35 more<\/summary>/);
  assert.equal(html.match(/Firm \d+/g).length, 55, 'the page has them all');
}
console.log('Passed many customers and many applications: 20 reports a run, the rest an hour later, no false alert, 50 lines in an email and all on the page.');

// ---------- 12. The Reports tab ----------
// The tab's own script (dist/customer-reports.js) with the answers of this server: what a customer sees and where each line leads.
{
  setClock('2027-05-01T13:00:00Z');
  const html = await readFile(new URL('../dist/dashboard.html', import.meta.url), 'utf8');
  assert.equal(html.match(/<a href="#reports"/g).length, 2, 'in the tabs and in the icon rail');
  assert.match(html, /<section id="reports" data-view hidden aria-labelledby="reports-title">/);
  const { openPage } = await import('../scripts/page-probe.mjs');
  const tab = (who, answer) => openPage({ views: { reports: ['reports-feedback', 'reports-now', 'reports-filter', 'reports-pick', ['reports-period', 'select'], ['reports-list', 'ul']] }, modules: ['customer-reports.js'],
    fetch: (path, init) => (answer ? answer(path) : request(path, { ...init, headers: who })) });
  const text = (element) => element.textContent.replace(/\s+/g, ' ').trim();
  let view = await tab(ada);
  const list = () => view.document.getElementById('reports-list').children;
  await view.until(() => list().length > 1, 'the reports');
  assert.deepEqual(view.requests, ['GET /api/me/reports'], 'one request');
  assert.deepEqual(view.document.getElementById('reports-now').children.map((card) => [text(card), card.href]), [
    ['This week 0 applications sent No answers yet', '/api/report/weekly?week=2027-04-26'], ['This month 0 applications sent No answers yet', '/api/report/monthly?month=2027-05']]);
  const lines = list().map((row) => [text(row).replace(/ ?›$/, ''), row.querySelector('a').href]);
  assert.ok(lines.some(([words, href]) => words === 'December 2026 Monthly · 6 sent · 2 replies · 1 interview Emailed 1 January' && href === '/api/report/monthly?month=2026-12'), JSON.stringify(lines));
  assert.ok(lines.some(([words, href]) => words === '28 December 2026 to 3 January 2027 Weekly · 2 sent Emailed 4 January' && href === '/api/report/weekly?week=2026-12-28'), JSON.stringify(lines));
  const all = list().length;
  const filter = view.document.getElementById('reports-filter');
  assert.equal(filter.hidden, false);
  view.button('Monthly', filter).click();
  assert.ok(list().length < all && list().every((row) => /Monthly · /.test(text(row))));
  assert.equal(view.button('Monthly', filter).getAttribute('aria-pressed'), 'true');
  view.button('All', filter).click();
  assert.equal(list().length, all);
  // Somebody new has no report yet: this week and month show, the list says when the first one comes, and there is nothing to filter.
  put("DELETE FROM service_mail WHERE candidate_id = 'many11'");
  view = await tab(person('many11'));
  await view.until(() => list().length === 1, 'the empty list');
  assert.equal(text(list()[0]), 'Your first report comes on the Monday after your applications start.');
  assert.equal(view.document.getElementById('reports-filter').hidden, true);
  // A failure says so and "Try again" loads it. An email that did not go is not the customer's worry.
  let broken = true;
  view = await tab(null, (path) => (broken ? Response.json({ error: 'We are having a short problem. Please try again.' }, { status: 503 }) : request(path, { headers: hana })));
  const feedback = view.document.getElementById('reports-feedback');
  await view.until(() => /short problem/.test(feedback.textContent), 'the message');
  broken = false;
  view.button('Try again').click();
  await view.until(() => list().length > 1, 'the reports after a second try');
  assert.equal(feedback.hidden, true);
  const quiet = list().map(text).find((words) => words.startsWith('December 2026'));
  assert.equal(quiet, 'December 2026 Monthly · nothing sent›');
}

// ---------- 13. The same reports in the customer's window in Operations ----------
{
  setClock('2027-06-02T10:00:00Z'); // a Wednesday; the monthly run of 1 June has not been
  const { openPage } = await import('../scripts/page-probe.mjs');
  const view = await openPage({ modules: ['staff-customer-reports.js'], fetch: (path, init) => request(path, { ...init, headers: { ...owner, ...init?.headers } }) });
  const show = async (id) => { const box = view.modules.staffCustomerReports.reportsPart(id); view.document.body.replaceChildren(box); await view.until(() => /so far/.test(box.textContent), 'the reports'); return box; };
  const text = (element) => element.textContent.replace(/\s+/g, ' ').trim();
  let box = await show('ada');
  assert.deepEqual(view.requests, ['GET /api/staff/candidates/ada/reports'], 'one request');
  assert.equal(view.link('This week so far', box).href, '/api/staff/candidates/ada/weekly?week=2027-05-31');
  const december = view.link('December 2026', box);
  assert.equal(december.href, '/api/staff/candidates/ada/monthly?month=2026-12');
  assert.match(text(december.closest('li')), /^December 2026Monthly · 6 sent · 2 replies · 1 interviewEmailed 1 Jan$/);
  // May's report can go now: one press, and the list says so. A second press is not offered.
  const before = sent.length;
  view.button('Email the monthly report now', box).click();
  await view.until(() => /Monthly report emailed\./.test(box.textContent), 'the answer');
  assert.deepEqual([sent.length - before, sent.at(-1).subject], [1, 'Your GradHarbour monthly report: May 2027']);
  assert.equal(view.button('Email the monthly report now', box), null);
  assert.match(text(box), /Monthly report, May 2027: emailed /);
  assert.equal(view.document.activeElement.textContent, 'Monthly report emailed.', 'the keyboard is at the answer');
  // An email that did not go: the team reads why, under the report it is about.
  put("UPDATE service_mail SET sent_at = NULL, attempts = 2, bridge_error = 'The mailbox is full.' WHERE id = 'monthly-ada-2026-12'");
  box = await show('ada');
  assert.match(text(view.link('December 2026', box).closest('li')), /Tried 2 times: The mailbox is full\.Email waiting$/);
  // Somebody who gets none: one sentence for each kind, and no button that would only fail.
  box = await show('dora');
  assert.equal(view.button('Email the weekly report now', box), null);
  assert.match(text(box), /Application Support is not on, so they get no weekly report\./);
}
console.log('Passed the Reports tab and the team’s list in Operations: this week and month, every report with its numbers and its email, the filter, "send now" once, somebody without a report, a failure with "Try again".');
