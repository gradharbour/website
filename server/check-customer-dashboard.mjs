import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// Customer dashboard QA fixes (17 Dec 2026), synthetic people only:
// 1. one answer asked once (checklist reads every form, permission written both ways, form prefill answers),
// 2. "no active services" never shown next to delivered or running work, 3. the next step reloads after a CV upload,
// 4. Resume after Pause and a second step before Withdraw, 5. booking form hidden while a session is booked,
// 6. permission end date at most 5 years ahead, 7. shortlist badge counts only roles the person can act on,
// 8. CV emails open the CV view, 9. one week and one reply rule for the dashboard, the report page and the weekly email.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const owner = person('owner');
let ip = 10;
async function request(path, { method = 'GET', data, headers = {} } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = await response.json();
  assert.equal(response.status, status, (options.method || 'GET') + ' ' + path + ' ' + JSON.stringify(body));
  return body;
}
await call('/api/account', { method: 'POST', headers: owner });

const at = new Date().toISOString();
const dublinDay = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(date);
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const today = dublinDay();
const day = (offset) => addDays(today, offset);
const plusYears = (years) => (Number(today.slice(0, 4)) + years) + today.slice(4).replace('-02-29', '-02-28');
function customer(id) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', at);
  sql.prepare('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 10, ?)').run(id, 'cv-' + id, 'cv.pdf', at);
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, day(-1), day(30), at, at);
  return id;
}
const SERVICE = '/api/application-service';
const base = { name: 'Niamh Test', roles: 'Data Analyst', locations: 'Cork', workRight: 'Stamp 1G', facts: 'MSc Data Analytics, 2026',
  experience: 'Two years of analytics work', skills: 'SQL, Python', sponsorship: 'no', authorised: 'yes', mail: 'each',
  phone: '+353 85 000 0000', city: 'Cork', visaType: 'stamp-1g', visaExpiry: day(200), noticePeriod: '2-weeks', startDate: '',
  expectedPay: '42000', minimumPay: '35000', currentTitle: '', currentEmployer: '', educationLevel: 'master', educationSubject: 'Data Analytics',
  educationSchool: 'University College Cork', educationYear: '2026', languages: [{ language: 'English', level: 'native' }], relocate: 'no', drivingLicence: 'yes',
  portfolio: '', diversity: 'prefer-not' };
const revision = (id) => sql.prepare('SELECT revision FROM application_permissions WHERE candidate_id = ?').get(id)?.revision ?? 0;
const service = (id) => sql.prepare('SELECT mode, cv_id, profile_json FROM application_permissions WHERE candidate_id = ?').get(id);
const save = (id, extra = {}, status = 200) => call(SERVICE, { method: 'PUT', headers: person(id),
  data: { ...base, ...extra, revision: revision(id), mode: 'active' } }, status);
const setMode = (id, mode, extra = {}, status = 200) => call(SERVICE, { method: 'PUT', headers: person(id), data: { mode, revision: revision(id), ...extra } }, status);
const checklist = (id) => call('/api/me/details-checklist', { headers: person(id) });
const status = (list, key) => list.items.find((entry) => entry.key === key)?.status;
const preferences = { roleFamily: 'Data', seniority: 'entry', minimumAnnualPay: null, currency: '', keywords: '', weeklyGoal: 5 };

// ---------- 1. G17: one answer, asked once ----------
const g = customer('c-g17');
let list = await checklist(g);
for (const key of ['roles', 'locations', 'visa-type', 'phone', 'education-level']) assert.equal(status(list, key), 'missing', key + ' starts missing');
// Answers given in Profile (About you), Search preferences, permission dates (My services), LinkedIn and a saved draft of the form.
await call('/api/profile', { method: 'PUT', headers: person(g), data: { name: 'Niamh Test', location: 'Cork', educationLevel: "Master's", targetRoles: 'Data Analyst', skills: 'SQL, Excel', employmentPreferences: '' } });
await call('/api/search-preferences', { method: 'PUT', headers: person(g), data: { ...preferences, permissionType: 'Stamp 1G', permissionEnd: day(300) } });
await call('/api/linkedin', { method: 'PUT', headers: person(g), data: { url: 'https://www.linkedin.com/in/niamh-test' } });
sql.prepare('INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, ?, ?, ?)').run(g, 'cv-' + g, JSON.stringify({ phone: '+353 85 111 2222' }), at);
list = await checklist(g);
for (const key of ['roles', 'locations', 'skills', 'education-level', 'visa-type', 'visa-expiry', 'linkedin', 'seniority', 'phone', 'cv']) {
  assert.equal(status(list, key), 'done', key + ' is answered in another form, so it is not asked again');
}
assert.ok(!list.items.some((entry) => entry.status !== 'done' && /Not answered yet/.test(entry.why) && ['roles', 'locations', 'visa-type', 'phone'].includes(entry.key)));
// The application form prefills from these answers, in its own shape.
assert.deepEqual([list.answers.name, list.answers.roles, list.answers.locations, list.answers.skills, list.answers.visaType, list.answers.visaExpiry,
  list.answers.educationLevel, list.answers.seniority, list.answers.phone, list.answers.linkedin],
['Niamh Test', 'Data Analyst', 'Cork', 'SQL, Excel', 'stamp-1g', day(300), 'master', 'Entry or graduate', '+353 85 111 2222', 'https://www.linkedin.com/in/niamh-test']);
// The confirmed form wins over the other forms where both have an answer.
await save(g, { roles: 'BI Analyst', visaExpiry: day(250) });
list = await checklist(g);
assert.equal(list.answers.roles, 'BI Analyst');
assert.equal(list.answers.visaExpiry, day(250));
// Written both ways: the form's permission shows in My services, and a My services change updates the form.
assert.deepEqual(Object.values(sql.prepare('SELECT permission_type, permission_end FROM candidate_search_preferences WHERE candidate_id = ?').get(g)), ['Stamp 1G', day(250)]);
await call('/api/search-preferences', { method: 'PUT', headers: person(g), data: { ...preferences, permissionType: 'Stamp 2', permissionEnd: day(320) } });
const synced = JSON.parse(service(g).profile_json);
assert.deepEqual([synced.visaType, synced.visaExpiry, synced.roles], ['stamp-2', day(320), 'BI Analyst']);
// A customer who answered only the application form sees that answer in My services.
const w = customer('c-wizard');
await save(w, { visaType: 'stamp-1g', visaExpiry: day(180) });
sql.prepare('DELETE FROM candidate_search_preferences WHERE candidate_id = ?').run(w);
const fromForm = (await call('/api/progress', { headers: person(w) })).permission;
assert.deepEqual([fromForm.type, fromForm.end], ['Stamp 1G', day(180)]);
// The checklist and the form prefill code read the merged answers.
const serviceJs = await readFile(new URL('../dist/application-service.js', import.meta.url), 'utf8');
assert.match(serviceJs, /checklist\.answers/);
console.log('Passed one answer asked once: checklist reads Profile, preferences, permission dates, LinkedIn and drafts; answers for prefill; permission written both ways.');

// ---------- 6. Permission end date: at most 5 years ahead, on the server and in the form ----------
const max = plusYears(5);
const progress = await call('/api/progress', { headers: person(g) });
assert.equal(progress.permission.max, max);
const tooFar = await call('/api/search-preferences', { method: 'PUT', headers: person(g), data: { ...preferences, permissionType: 'Stamp 1G', permissionEnd: addDays(max, 1) } }, 422);
assert.equal(tooFar.error ?? tooFar.message, 'Enter an end date no more than 5 years from today.');
await call('/api/search-preferences', { method: 'PUT', headers: person(g), data: { ...preferences, permissionType: 'Stamp 1G', permissionEnd: '2099-01-01' } }, 422);
await call('/api/search-preferences', { method: 'PUT', headers: person(g), data: { ...preferences, permissionType: 'Stamp 1G', permissionEnd: max } });
const formTooFar = await save(w, { visaExpiry: '2099-01-01' }, 422);
assert.equal(formTooFar.error ?? formTooFar.message, 'Enter an end date no more than 5 years from today.');
const customerServicesJs = await readFile(new URL('../dist/customer-services.js', import.meta.url), 'utf8');
assert.match(customerServicesJs, /form\.elements\.permissionEnd\.max = permission\.max/);
assert.match(serviceJs, /form\.elements\.visaExpiry\.max=permission\.max/);
console.log('Passed permission end date: 5 years from today at most, 2099 refused with a clear message, the limit shown as the date box max.');

// ---------- 4. One press starts again after a pause or a stop; Stop applications asks first ----------
const r = customer('c-resume');
await save(r);
const saved = service(r).profile_json;
await setMode(r, 'paused');
assert.equal(service(r).mode, 'paused');
await setMode(r, 'active', { resume: true });
assert.equal(service(r).mode, 'active');
assert.equal(service(r).profile_json, saved, 'resume keeps the saved details');
// A new CV since the pause: one press is still enough (Deepak, 23 Dec 2026), and the service uses the new CV.
await setMode(r, 'paused');
sql.prepare("UPDATE candidate_cvs SET id = 'cv-c-resume-2' WHERE candidate_id = ?").run(r);
await setMode(r, 'active', { resume: true });
assert.deepEqual([service(r).mode, service(r).cv_id], ['active', 'cv-c-resume-2']);
// After a stop as well: the details are still saved, so the customer presses "Start again" once.
await setMode(r, 'withdrawn');
await setMode(r, 'active', { resume: true });
assert.deepEqual([service(r).mode, service(r).profile_json], ['active', saved]);
// Without saved details there is nothing to start: the customer is told what to do.
const nothingSaved = await setMode(customer('c-nothing'), 'active', { resume: true }, 409);
assert.match(nothingSaved.error ?? nothingSaved.message, /Save your details first/);
// Saved details with gaps: the answer names each one by its label in the form, so nobody has to look for it.
const gaps = customer('c-gaps');
await save(gaps);
await setMode(gaps, 'paused');
sql.prepare("UPDATE application_permissions SET profile_json = json_remove(profile_json, '$.workRight', '$.sponsorship') WHERE candidate_id = ?").run(gaps);
const gapAnswer = await setMode(gaps, 'active', { resume: true }, 409);
assert.equal(gapAnswer.error ?? gapAnswer.message, 'Some details are missing: Work authorisation details, Sponsorship. Fill them in and press "Save my details" first.');
assert.equal(service(gaps).mode, 'paused');
sql.prepare("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.workRight', 'EU citizen', '$.sponsorship', 'no', '$.dailyLimit', 99) WHERE candidate_id = ?").run(gaps);
const wrongAnswer = await setMode(gaps, 'active', { resume: true }, 409);
assert.equal(wrongAnswer.error ?? wrongAnswer.message, 'Choose a daily limit from 1 to 20. Then press "Save my details" first.');
const html = await readFile(new URL('../dist/dashboard.html', import.meta.url), 'utf8');
assert.match(html, /id="application-mode-active"[^>]*hidden>Resume applications</);
assert.match(html, /id="application-withdraw-confirm"[^>]*hidden/);
assert.match(html, /id="application-withdraw-yes"/);
assert.match(serviceJs, /\{mode,revision,resume:true\}/);
// "Stop applications" opens the inline confirm; only "Yes, stop" sends it.
assert.match(serviceJs, /byId\('application-mode-withdrawn'\)\.addEventListener\('click',\(\)=>askWithdraw\(/);
assert.match(serviceJs, /byId\('application-withdraw-yes'\)\.addEventListener\('click',event=>setMode\('withdrawn'/);
console.log('Passed resume and stop: one press starts again after a pause, a stop or a new CV, refused without saved details, a second step before Stop.');

// ---------- 3. The next step reloads after a CV upload ----------
const portalJs = await readFile(new URL('../dist/portal.js', import.meta.url), 'utf8');
assert.match(portalJs, /tell\(byId\('cv-feedback'\), 'CV uploaded\.'\);\s*changed\(\);/);
assert.match(serviceJs, /document\.addEventListener\('gh:changed',\(\)=>refresh\(false\)\)/);
console.log('Passed next step: a CV upload tells the page, and the next step and checklist reload.');

// ---------- 2 and 5. Services wording and the booking form ----------
assert.match(html, /id="access-work"[^>]*hidden/);
assert.match(customerServicesJs, /byId\('access-empty'\)\.hidden = active\.length > 0 \|\| working;/);
assert.match(customerServicesJs, /renderAccess\(progress\.services \|\| \[\], progress\.deliverables \|\| \[\]\)/);
assert.match(html, /id="session-booked-note"[^>]*hidden/);
assert.match(customerServicesJs, /byId\('session-form'\)\.hidden = upcoming\.length > 0;/);
// The "Booked for ..." message stays visible when the form hides.
assert.ok(html.indexOf('id="session-feedback"') > html.indexOf('</form>', html.indexOf('id="session-form"')));
console.log('Passed My services: no "no active services" beside running or delivered work, booking form hidden while a session is booked.');

// ---------- 7. Shortlist badge: roles the person can act on ----------
const actionable = runInNewContext(portalJs.match(/function shortlistActionable[\s\S]*?\r?\n}\r?\n/)[0] + ';shortlistActionable', { user: { canManageAccount: true } });
const none = new Set();
assert.equal(actionable({ id: 'a', decision: 'approved' }, none), true, 'approved, not applied: Stop this application');
assert.equal(actionable({ id: 'b', decision: 'pending' }, none), false, 'the team is still checking: no button');
assert.equal(actionable({ id: 'c', decision: 'approved', applicationRecorded: true }, none), false);
assert.equal(actionable({ id: 'd', decision: 'approved', closedAt: at }, none), false);
assert.equal(actionable({ id: 'e', decision: 'approved', withdrawnAt: at }, none), false);
assert.equal(actionable({ id: 'f', decision: 'pending' }, new Set(['f'])), true, 'Apply Desk can still be stopped: Stop this application');
assert.match(portalJs, /shortlistCount\(ordered\.filter\(\(match\) => shortlistActionable\(match, stoppableIds\)\)\.length\)/);
console.log('Passed shortlist badge: counts only roles with a button for the person.');

// ---------- 8. CV links in the emails ----------
const updates = runInNewContext(await readFile(new URL('./job-updates.mjs', import.meta.url), 'utf8') + '\n;({ jobMailCopy });', {});
for (const kind of ['welcome', 'onboarding']) {
  const [, text] = updates.jobMailCopy({ kind, name: 'Niamh', payload_json: '{}' }, origin);
  assert.match(text, /\/dashboard#cv\b/, kind + ' links to the CV view');
  assert.doesNotMatch(text, /#profile/);
}
assert.match(updates.jobMailCopy({ kind: 'reconnect', payload_json: '{}' }, origin)[1], /\/dashboard#profile/, 'reconnect still opens Profile, where the job email is');
for (const file of ['./pilot-notices.mjs', './application-jobs.mjs']) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  assert.match(source, /dashboard#cv/, file);
}
console.log('Passed email links: welcome and set-up reminder open the CV view; reconnect opens Profile.');

// ---------- 9. One week and one reply rule ----------
// The week the weekly email reports: on a Monday the week that just ended, otherwise this week so far.
const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
const reportDay = weekday === 1 ? day(-7) : today;
const reportMonday = addDays(reportDay, -((new Date(reportDay + 'T00:00:00Z').getUTCDay() + 6) % 7));
const T = reportMonday + 'T12:00:00.000Z';
const later = (minutes) => new Date(Date.parse(T) + minutes * 60000).toISOString();
const k = customer('c-week');
// On a Monday the report is about last week, and somebody who joined after it gets none.
sql.prepare('UPDATE candidates SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 30 * 86400000).toISOString(), k);
await save(k);
const match = (id) => sql.prepare(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
  VALUES (?, ?, 'Synthetic Co', ?, 'Dublin', 'https://example.com/job', '', 'approved', ?, ?)`).run(id, k, 'Role ' + id, T, T);
for (const id of ['wk-1', 'wk-2', 'wk-3']) match(id);
const application = (id, matchId) => sql.prepare(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on)
  VALUES (?, ?, 'submitted', '', '', ?, ?, ?)`).run(id, matchId, T, T, reportMonday);
application('wa-1', 'wk-1');
application('wa-2', 'wk-2');
const update = (id, applicationId, category, minutes) => sql.prepare(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at)
  VALUES (?, ?, ?, 'team', ?, ?, 'owner@example.com', ?)`).run(id, applicationId, k, category, later(minutes), later(minutes));
update('u-received', 'wa-1', 'received', 60); // a receipt: not an employer reply
update('u-info', 'wa-2', 'info', 60); // an employer reply
sql.prepare(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, delivery_day)
  VALUES ('wk-3', ?, 'wk-3', '{"role":"Role wk-3","company":"Synthetic Co"}', 'emailed', '', 1, ?, ?)`).run(k, T, reportMonday);
sql.prepare("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject) VALUES ('wk-3', 'pw1', 'receipt', ?, 'Thanks')").run(later(90));
sql.prepare("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject) VALUES ('wk-3', 'pw2', 'recruiter-reply', ?, 'Re: application')").run(later(120));

// The dashboard: this week from the server, counted by the first date each application reached a step.
const mine = await call('/api/progress', { headers: person(k) });
const thisMonday = addDays(today, -((weekday + 6) % 7));
assert.equal(dublinDay(new Date(mine.week.start)), thisMonday);
assert.equal(new Date(mine.week.start).toLocaleTimeString('en-GB', { timeZone: 'Europe/Dublin' }), '00:00:00', 'the week starts at midnight Irish time');
const homeJs = await readFile(new URL('../dist/customer-home.js', import.meta.url), 'utf8');
assert.match(homeJs, /progress\.week\?\.start/);
const ORDER = JSON.parse(homeJs.match(/const ORDER = (\[[^\]]*\])/)[1].replaceAll("'", '"'));
const serverSource = await readFile(new URL('./customer-services.mjs', import.meta.url), 'utf8');
assert.deepEqual(JSON.parse(serverSource.match(/const PROGRESS_REACH = (\[[^\]]*\])/)[1].replaceAll("'", '"')), ORDER, 'the dashboard and the server count with one rule');
const firstReach = (item, stage) => {
  const dates = item.timeline.filter((step) => ORDER.indexOf(step.stage) >= ORDER.indexOf(stage) && step.date).map((step) => Date.parse(step.date)).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : null;
};
const reportStart = Date.parse(new Date(Date.parse(reportMonday + 'T00:00:00Z')).toISOString());
const dashboardCount = (stage, from, to) => mine.applications.filter((item) => { const when = firstReach(item, stage); return when !== null && when >= from && when < to; }).length;
assert.equal(mine.applications.find((item) => item.id === 'wk-1').timeline.filter((step) => step.stage === 'reply').length, 0, '"Application received" is not a reply');

// The weekly email (Operations' "send now", the same code as the Monday run) and the report page.
await call('/api/staff/candidates/' + k + '/weekly-email', { method: 'POST', headers: owner });
const snapshot = JSON.parse(sql.prepare("SELECT payload_json FROM service_mail WHERE candidate_id = ? AND kind = 'weekly'").get(k).payload_json);
assert.equal(snapshot.week.start, reportMonday);
assert.equal(snapshot.week.end, addDays(reportMonday, 7));
assert.deepEqual(snapshot.counts, { submitted: 3, replies: 2, interviews: 0, offers: 0 });
assert.deepEqual([snapshot.roles.length, snapshot.unconfirmed], [3, 0], 'every counted application is in the list, the one by email too; its employer answered, so it waits for nothing');
// The dashboard counts the same applications in that week (Dublin midnight to Dublin midnight).
const weekFrom = Date.parse(mine.week.start) - (reportMonday === thisMonday ? 0 : 7 * 86400000);
assert.ok(Math.abs(weekFrom - reportStart) <= 2 * 3600000, 'the report week starts on the same Monday');
for (const [stage, key] of [['submitted', 'submitted'], ['reply', 'replies'], ['interview', 'interviews'], ['offer', 'offers']]) {
  assert.equal(dashboardCount(stage, weekFrom, weekFrom + 7 * 86400000 + 3600000), snapshot.counts[key], key + ': dashboard and email agree');
}
const reportWords = async (path, headers) => (await (await request(path, { headers })).text()).replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
assert.match(await reportWords('/api/report/weekly?week=' + reportMonday, person(k)), /Applications sent 3 .*Employer replies 2 /);
assert.equal((await request('/api/report/weekly?week=2026-02-30', { headers: person(k) })).status, 422);
assert.equal((await request('/api/report/weekly?week=soon', { headers: person(k) })).status, 422);
assert.match(await reportWords('/api/staff/candidates/' + k + '/weekly?week=' + reportMonday, owner), /Employer replies 2 /);
// The email says the reply count and links to the same week's report.
const [, email] = updates.jobMailCopy({ kind: 'weekly', payload_json: JSON.stringify(snapshot) }, origin);
assert.match(email, /\nEmployer replies: 2\n/);
assert.ok(email.includes(origin + '/api/report/weekly?week=' + reportMonday));
assert.ok(email.includes('All your reports: https://gradharbour.example/dashboard#reports'));
console.log('Passed one week and one reply rule: the dashboard, the report page and the weekly email count the same applications and replies.');

// ---------- 10. What the pages say (QA 23 Dec 2026) ----------
// The scripts run as they are, without a browser: the functions are taken from the page's own source.
const pick = (source, name) => source.match(new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^}', 'm'))[0];
const constant = (source, name) => source.match(new RegExp('^const ' + name + ' = [\\s\\S]*?;\\r?$', 'm'))[0];
{
  // I-extra: a role the customer stopped says so on the home page, as the shortlist does; I9: a new answer from the team is an update.
  const home = runInNewContext([constant(homeJs, 'STAGE'), constant(homeJs, 'SERVICE'), constant(homeJs, 'STAGE_TIP'), constant(homeJs, 'stageOf'), "const seenKey = () => 'seen';",
    pick(homeJs, 'changesSince'), '({ changesSince, STAGE, STAGE_TIP, stageOf })'].join('\n'), { localStorage: { getItem: () => String(Date.parse(T)), setItem() {} } });
  const role = (extra) => ({ role: 'Analyst', company: 'Acme', stage: 'declined', timeline: [{ stage: 'shortlisted', date: later(5) }, { stage: 'declined', date: later(10) }], ...extra });
  const texts = (...args) => Array.from(home.changesSince(...args).items, (item) => item.text);
  assert.deepEqual(texts([role({ stoppedByCustomer: true }), role({})], [], [], []), ['Analyst at Acme: stopped by you', 'Analyst at Acme: skipped']);
  assert.equal(home.STAGE[home.stageOf(role({ stoppedByCustomer: true }))][0], 'Stopped by you');
  assert.match(home.STAGE_TIP.stopped, /^You stopped /);
  assert.equal(home.stageOf({ stage: 'interview', stoppedByCustomer: true }), 'interview');
  assert.doesNotMatch(homeJs, /chip\(item\.stage\)/, 'every status chip goes through stageOf');

  const message = (repliedAt, extra = {}) => ({ id: 's', message: 'Can you check my CV?', createdAt: later(1), reply: repliedAt && 'Yes.', repliedAt, ...extra });
  const [answered] = home.changesSince([], [], [], [message(later(30))]).items;
  assert.deepEqual([answered.text, answered.href], ['The team answered your message “Can you check my CV?”', '#support']);
  assert.deepEqual(texts([], [], [], [message(null), message(later(1)), message(later(-30), { createdAt: later(-60) })]), [], 'not without an answer, not an answer given at once, not one already seen');
  assert.ok(texts([], [], [], [message(later(30), { message: 'x'.repeat(500) })])[0].length < 110, 'a long message is cut');
  assert.match(homeJs, /api\('\/api\/support'\)/);
  assert.match(homeJs, /changesSince\(apps, pending, progress\.deliverables, messages\)/);
  // The route gives what the page reads.
  sql.prepare("INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) VALUES ('sup-1', ?, 'Question', ?, 'Answer', ?)").run(k, later(1), later(2));
  const [fromRoute] = (await call('/api/support', { headers: person(k) })).messages;
  assert.deepEqual([fromRoute.message, fromRoute.createdAt, fromRoute.repliedAt], ['Question', later(1), later(2)]);
}
{
  // G5: the length and hours of a 1-on-1 come from the owner's booking settings. I13: Refresh reloads My services too.
  const parts = new Map();
  const part = () => ({ hidden: false, textContent: '', dataset: {}, style: { setProperty() {} }, listeners: {}, elements: new Proxy({}, { get: (target, key) => (target[key] ??= {}) }),
    append() {}, replaceChildren() {}, setAttribute() {}, toggleAttribute() {}, querySelector: () => null, addEventListener(type, action) { this.listeners[type] = action; } });
  const byId = (id) => { if (!parts.has(id)) parts.set(id, part()); return parts.get(id); };
  byId('session-facts').textContent = '30 min · Mon to Fri, 10:00 to 18:00 Irish time';
  const asked = [];
  let slots = { days: [], durationMin: 45, hours: 'Saturday, 09:00 to 11:00 Irish time' };
  const api = async (path) => { asked.push(path); return path === '/api/sessions/slots' ? slots : JSON.parse(JSON.stringify({ ...mine, services: [] })); };
  const timers = [];
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  runInNewContext(customerServicesJs.replace(/^import .*$/m, ''), { api, byId, node: () => part(), tell() {}, window: { addEventListener() {} }, document: { dispatchEvent() {} }, CustomEvent, Intl,
    setTimeout: (action) => timers.push(action) });
  for (const action of timers.splice(0)) action();
  await settle();
  assert.deepEqual(asked.splice(0), ['/api/progress', '/api/sessions/slots']);
  assert.equal(byId('session-facts').textContent, '45 min · Saturday, 09:00 to 11:00 Irish time');
  slots = { days: [] };
  byId('refresh-dashboard').listeners.click?.();
  await settle();
  assert.deepEqual(asked.splice(0), ['/api/progress', '/api/sessions/slots'], 'Refresh loads the services again while they are open');
  assert.equal(byId('session-facts').textContent, '45 min · Saturday, 09:00 to 11:00 Irish time', 'an answer without the hours keeps the line');
  byId('services').hidden = true;
  byId('refresh-dashboard').listeners.click?.();
  await settle();
  assert.deepEqual(asked, [], 'a closed view loads when it opens');
  assert.match(html, /<span class="vs-sub" id="session-facts">/);
  assert.doesNotMatch(homeJs, /30-minute/);
}
{
  // I12: other roles in About you than in the saved application details: the page says which form applications use.
  const note = async (permission, roles) => runInNewContext(pick(portalJs, 'savedRolesNote') + ';savedRolesNote', { api: async () => ({ permission }) })(roles);
  const inUse = { mode: 'active', profile: { roles: 'Data Analyst, Business Analyst' } };
  const text = ' Applications still use the roles saved in Applications on your behalf. Update them there too.';
  assert.equal(await note(inUse, 'Nurse'), text);
  assert.equal(await note({ ...inUse, mode: 'paused' }, 'Nurse'), text);
  assert.equal(await note(inUse, ' data analyst,business analyst '), '', 'the same roles');
  assert.equal(await note({ ...inUse, mode: 'withdrawn' }, 'Nurse'), '', 'no applications are made');
  assert.equal(await note(null, 'Nurse'), '');
  assert.equal(await runInNewContext(pick(portalJs, 'savedRolesNote') + ';savedRolesNote', { api: async () => { throw new Error('offline'); } })('Nurse'), '', 'the profile is saved all the same');
  assert.match(portalJs, /await savedRolesNote\(data\.targetRoles\)/);
  assert.match(html, /Applications on your behalf/);
}
console.log('Passed the page texts: stopped roles, new answers from the team, session length and hours, Refresh for My services, and the roles applications use.');
