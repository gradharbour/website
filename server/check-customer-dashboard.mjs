import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// The customer's dashboard as a customer uses it. What the server gives and takes is in check-customer-page.mjs.
// First, without a browser, rules that several parts share: 1 an answer that was given somewhere else is not asked again; 2 one press starts
// applications again; 3 links in emails open the right tab; 4 one week and one reply rule for the page, the report and the weekly email.
// Then the page itself in a real Chrome (scripts/browser-probe.mjs): 5 a new customer from the first visit until applications are on; 6 Overview;
// 7 Jobs; 8 applications on and off, what is being typed, deletion; 9 Support and booking; 10 a server that does not answer; 11 the team's look;
// 12 a phone. Synthetic people only.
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
const mails = [];
const files = new Map();
const bytes = async (value) => new Uint8Array(await new Response(value).arrayBuffer());
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  MAIL: { async send(message) { mails.push(message); return { messageId: 'm' }; } },
  BUCKET: { async put(key, value) { files.set(key, await bytes(value)); }, async get(key) { return files.has(key) ? { body: files.get(key), async arrayBuffer() { return files.get(key).buffer; } } : null; }, async delete(key) { files.delete(key); } } };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const owner = person('owner');
let ip = 10;
const request = (path, { method = 'GET', data, headers = {} } = {}) => worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1),
  ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = await response.json();
  assert.equal(response.status, status, (options.method || 'GET') + ' ' + path + ' ' + JSON.stringify(body));
  return body;
}
await call('/api/account', { method: 'POST', headers: owner });

const DAY = 86400000;
const NOW = Date.now(); // one moment for all of them, so two things "5 days ago" happened together
const iso = (days) => new Date(NOW + days * DAY).toISOString();
const now = iso(0);
const irish = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(date);
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const today = irish();
const day = (offset) => addDays(today, offset);
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const one = (query, ...args) => sql.prepare(query).get(...args);
const write = (query, ...args) => sql.prepare(query).run(...args);
const said = (result) => result.error ?? result.message;

// A PDF with real text, so the page can read it.
function pdf(lines) {
  const text = 'BT /F1 12 Tf 14 TL 72 760 Td ' + lines.map((line) => '(' + line.replace(/[()\\]/g, '\\$&') + ') Tj T*').join(' ') + ' ET';
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    '<</Length ' + text.length + '>>\nstream\n' + text + '\nendstream', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'];
  let out = '%PDF-1.4\n';
  const at = parts.map((part, index) => { const start = out.length; out += (index + 1) + ' 0 obj\n' + part + '\nendobj\n'; return start; });
  return Buffer.from(out + 'xref\n0 ' + (parts.length + 1) + '\n0000000000 65535 f \n' + at.map((start) => String(start).padStart(10, '0') + ' 00000 n \n').join('')
    + 'trailer\n<</Size ' + (parts.length + 1) + '/Root 1 0 R>>\nstartxref\n' + out.length + '\n%%EOF\n', 'latin1');
}
const myCv = pdf(['Ben Test', 'Profile', 'Two years of reporting for a retail group.', 'Skills', 'SQL, Power BI, Python', 'Experience', 'Reporting analyst, Example Retail, 2023 to 2025']);

function customer(id, { cv = true, service = true } = {}) {
  write('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, id + '@example.com', iso(-60));
  if (cv) {
    write('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 10, ?)', id, 'cv-' + id, 'cv.pdf', now);
    files.set('candidate-cvs/cv-' + id, new Uint8Array(myCv));
  }
  if (service) write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`, 'svc-' + id, id, day(-10), day(30), now, now);
  return id;
}
const all = { name: 'Niamh Test', phone: '+353 85 000 0000', city: 'Cork', linkedin: '', portfolio: '', visaType: 'stamp-1g', visaExpiry: day(200), authorised: 'yes', sponsorship: 'no', workRight: '',
  roles: 'Data Analyst', locations: 'Cork', workModes: '', seniority: '', expectedPay: 42000, minimumPay: 35000, noticePeriod: '2-weeks', startDate: '', relocate: '', exclusions: '',
  experience: 'Two years of analytics work.', facts: 'Analyst at Example Ltd, 2024 to 2026', skills: 'SQL, Python', currentTitle: '', currentEmployer: '', educationLevel: 'master',
  educationSubject: 'Data Analytics', educationSchool: 'University College Cork', educationYear: 2026, languages: [], drivingLicence: '', diversity: 'prefer-not', mail: 'each' };
const details = (id) => call('/api/me/details', { headers: person(id) });
const save = (id, values = all, status = 200) => call('/api/me/details', { method: 'PUT', headers: person(id), data: { values } }, status);
const permission = (id) => one('SELECT mode, revision, cv_id, profile_json FROM application_permissions WHERE candidate_id = ?', id);
const setMode = (id, mode, status = 200) => call('/api/application-service', { method: 'PUT', headers: person(id), data: { mode, revision: permission(id)?.revision ?? 0, ...(mode === 'active' ? { resume: true } : {}) } }, status);
const status = (answer, key) => answer.items.find((item) => item.key === key).status;

// ---------- 1. An answer that was given somewhere else is not asked again ----------
{
  const id = customer('told-before');
  for (const key of ['roles', 'locations', 'visa-type', 'phone', 'education-level']) assert.equal(status(await details(id), key), 'missing', key + ' starts missing');
  // From the forms of the page before 23 Dec 2026, and from what the team wrote down: they are in four tables.
  write("INSERT INTO candidate_profiles VALUES (?, 'Niamh Test', 'Cork', 'Master''s', 'Data Analyst', 'SQL, Excel', '', ?)", id, now);
  write("INSERT INTO candidate_search_preferences (candidate_id, seniority, permission_type, permission_end) VALUES (?, 'entry', 'Stamp 1G', ?)", id, day(300));
  write("INSERT INTO candidate_links VALUES (?, 'https://www.linkedin.com/in/niamh-test', ?, 'customer')", id, now);
  write('INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, ?, ?, ?)', id, 'cv-' + id, JSON.stringify({ phone: '+353 85 111 2222' }), now);
  const known = await details(id);
  for (const key of ['name', 'roles', 'locations', 'education-level', 'visa-type', 'visa-expiry', 'phone', 'cv']) assert.equal(status(known, key), 'done', key + ' is not asked again');
  // The form shows them, in its own shape.
  const { answers } = known;
  assert.deepEqual([answers.name, answers.roles, answers.locations, answers.skills, answers.visaType, answers.visaExpiry, answers.educationLevel, answers.seniority, answers.phone, answers.linkedin],
    ['Niamh Test', 'Data Analyst', 'Cork', 'SQL, Excel', 'stamp-1g', day(300), 'master', 'entry', '+353 85 111 2222', 'https://www.linkedin.com/in/niamh-test']);
  // An answer in the form counts more than the same one elsewhere, and a new permission date reaches the team's list.
  await save(id, { ...all, roles: 'BI Analyst', visaExpiry: day(250), linkedin: answers.linkedin });
  const { answers: saved } = await details(id);
  assert.deepEqual([saved.roles, saved.visaExpiry], ['BI Analyst', day(250)]);
  assert.deepEqual({ ...one('SELECT permission_type AS type, permission_end AS until FROM candidate_search_preferences WHERE candidate_id = ?', id) }, { type: 'Stamp 1G', until: day(250) });
  // Without that list the page still knows the end date: it is in the form.
  write('DELETE FROM candidate_search_preferences WHERE candidate_id = ?', id);
  assert.equal((await call('/api/progress', { headers: person(id) })).permission.end, day(250));
  // The old form had a box for the level. Its words are the choices of today's list.
  for (const [typed, level] of [['Entry', 'entry'], ['Entry or graduate', 'entry'], ['Mid-level', 'mid'], ['Senior', 'senior']]) {
    write("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.seniority', ?) WHERE candidate_id = ?", typed, id);
    assert.equal((await details(id)).answers.seniority, level, typed);
  }
  console.log('Passed one answer, asked once: the profile, the wishes, LinkedIn and an unfinished form fill in Details, and Details wins.');
}

// ---------- 2. One press starts applications again ----------
{
  const id = customer('starts-again');
  await save(id);
  const { profile_json: kept } = permission(id);
  for (const off of ['paused', 'withdrawn']) {
    await setMode(id, off);
    write('UPDATE candidate_cvs SET id = ? WHERE candidate_id = ?', 'cv-after-' + off, id); // a newer CV meanwhile is no reason to refuse
    await setMode(id, 'active');
    assert.deepEqual([permission(id).mode, permission(id).cv_id, permission(id).profile_json], ['active', 'cv-after-' + off, kept], 'after ' + off);
  }
  await setMode(customer('nothing-saved'), 'active', 409);
  // A gap is named with the words of the form, so nobody has to look for it.
  await setMode(id, 'paused');
  write("UPDATE application_permissions SET profile_json = json_remove(profile_json, '$.roles', '$.sponsorship') WHERE candidate_id = ?", id);
  const gap = said(await setMode(id, 'active', 409));
  assert.match(gap, /Target roles, Sponsorship|Sponsorship, Target roles/);
  assert.match(gap, /under Details/);
  assert.equal(permission(id).mode, 'paused');
  console.log('Passed one press to start again: after a pause or a stop, with a newer CV, and a gap is named.');
}

// ---------- 3. Links in emails ----------
const updates = runInNewContext(await read('server/job-updates.mjs') + '\n;({ jobMailCopy });', {});
for (const kind of ['welcome', 'onboarding']) {
  const [, text] = updates.jobMailCopy({ kind, name: 'Niamh', payload_json: '{}' }, origin);
  assert.match(text, /\/dashboard#cv\b/, kind + ' leads to the CV');
  assert.doesNotMatch(text, /#profile/);
}
assert.match(updates.jobMailCopy({ kind: 'reconnect', payload_json: '{}' }, origin)[1], /\/dashboard#profile/, 'reconnect leads to Details, where the mailbox is');
for (const file of ['pilot-notices.mjs', 'application-jobs.mjs']) assert.match(await read('server/' + file), /dashboard#cv/, file);
// Every part of the page that an email, a page or the server names in a link exists.
const html = await read('dist/dashboard.html');
const places = new Set(['applications']); // of customerRolePlace (job-updates.mjs), the one place that names an application
for (const folder of ['dist', 'server']) for (const name of await readdir(new URL('../' + folder + '/', import.meta.url))) {
  if (/\.(?:mjs|js|html)$/.test(name) && !name.startsWith('check-')) for (const [, place] of (await read(folder + '/' + name)).matchAll(/\/dashboard(?:\?[^#'"`\s]*)?#([a-z-]+)/g)) places.add(place);
}
assert.ok(places.size >= 6, [...places].join(', '));
for (const place of places) assert.ok(html.includes('id="' + place + '"'), 'a link opens #' + place + ', which the page does not have');
console.log('Passed links: ' + [...places].sort().map((place) => '#' + place).join(', ') + '.');

// ---------- 4. One week and one reply rule ----------
{
  // The week that the weekly email reports: on a Monday the one that just ended, otherwise this week so far.
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
  const reportDay = weekday === 1 ? day(-7) : today;
  const monday = addDays(reportDay, -((new Date(reportDay + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const T = monday + 'T12:00:00.000Z';
  const later = (minutes) => new Date(Date.parse(T) + minutes * 60000).toISOString();
  const id = customer('week');
  await save(id);
  for (const match of ['wk-1', 'wk-2', 'wk-3']) write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
    VALUES (?, ?, 'Synthetic Co', ?, 'Dublin', 'https://example.com/job', '', 'approved', ?, ?)`, match, id, 'Role ' + match, T, T);
  for (const [application, match] of [['wa-1', 'wk-1'], ['wa-2', 'wk-2']]) write(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on)
    VALUES (?, ?, 'submitted', '', '', ?, ?, ?)`, application, match, T, T, monday);
  for (const [update, application, category] of [['u-received', 'wa-1', 'received'], ['u-info', 'wa-2', 'info']]) write(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at)
    VALUES (?, ?, ?, 'team', ?, ?, 'owner@example.com', ?)`, update, application, id, category, later(60), later(60));
  write(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, delivery_day)
    VALUES ('wk-3', ?, 'wk-3', '{"role":"Role wk-3","company":"Synthetic Co"}', 'emailed', '', 1, ?, ?)`, id, T, monday);
  for (const [provider, category, minutes] of [['pw1', 'receipt', 90], ['pw2', 'recruiter-reply', 120]]) {
    write("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject) VALUES ('wk-3', ?, ?, ?, 'Re: application')", provider, category, later(minutes));
  }
  const mine = await call('/api/progress', { headers: person(id) });
  const thisMonday = addDays(today, -((weekday + 6) % 7));
  assert.equal(irish(new Date(mine.week.start)), thisMonday);
  assert.equal(new Date(mine.week.start).toLocaleTimeString('en-GB', { timeZone: 'Europe/Dublin' }), '00:00:00', 'the week starts at midnight Irish time');
  // The page counts with its own copy of the rule: the first date on which an application reached a step or a later one.
  const source = await read('dist/board-parts.js');
  const list = (text, name) => JSON.parse(text.match(new RegExp('const ' + name + ' = (\\[[^\\]]*\\])'))[1].replaceAll("'", '"'));
  const ORDER = list(source, 'ORDER');
  assert.deepEqual(list(await read('server/customer-services.mjs'), 'PROGRESS_REACH'), ORDER, 'the page and the server count the same steps in the same order');
  const firstReach = runInNewContext('const ORDER = ' + JSON.stringify(ORDER) + ';(' + source.match(/^export (function firstReach[\s\S]*?\n\})/m)[1] + ')', {});
  assert.equal(mine.applications.find((item) => item.id === 'wk-1').timeline.filter((step) => step.stage === 'reply').length, 0, '"Application received" is not a reply');
  await call('/api/staff/candidates/' + id + '/weekly-email', { method: 'POST', headers: owner });
  const sent = JSON.parse(one("SELECT payload_json FROM service_mail WHERE candidate_id = ? AND kind = 'weekly'", id).payload_json);
  assert.deepEqual([sent.week.start, sent.week.end, sent.counts], [monday, addDays(monday, 7), { submitted: 3, replies: 2, interviews: 0, offers: 0 }]);
  const from = Date.parse(mine.week.start) - (monday === thisMonday ? 0 : 7 * DAY);
  for (const [stage, key] of [['submitted', 'submitted'], ['reply', 'replies'], ['interview', 'interviews'], ['offer', 'offers']]) {
    const count = mine.applications.filter((item) => { const at = firstReach(item, stage); return at !== null && at >= from && at < from + 7 * DAY + 3600000; }).length;
    assert.equal(count, sent.counts[key], key + ': the page and the email agree');
  }
  const report = async (path, headers) => (await (await request(path, { headers })).text()).replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(await report('/api/report/weekly?week=' + monday, person(id)), /Applications sent 3 .*Employer replies 2 /);
  assert.match(await report('/api/staff/candidates/' + id + '/weekly?week=' + monday, owner), /Employer replies 2 /);
  for (const week of ['2026-02-30', 'soon']) assert.equal((await request('/api/report/weekly?week=' + week, { headers: person(id) })).status, 422);
  const [, email] = updates.jobMailCopy({ kind: 'weekly', payload_json: JSON.stringify(sent) }, origin);
  assert.match(email, /\nEmployer replies: 2\n/);
  assert.ok(email.includes(origin + '/api/report/weekly?week=' + monday) && email.includes('All your reports: ' + origin + '/dashboard#reports'));
  console.log('Passed one week and one reply rule: the page, the report and the weekly email count the same applications and replies.');
}

// ---------- The page in a real Chrome ----------
// ada has had us work for her for a month. cat never had a service, her CV is still being written. ben has just joined. dan filled in everything
// on the page of before 23 Dec 2026 and never turned applications on there.
customer('ada');
customer('dan');
write('INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES (?, ?, ?, ?)', 'dan', 'cv-dan', JSON.stringify({ ...all, name: 'Dan Test', workRight: 'Stamp 1G', country: 'IE' }), iso(-2));
customer('ben', { cv: false });
customer('cat', { service: false });
await save('ada', { ...all, name: 'Ada Test' });
write('INSERT INTO candidate_search_preferences (candidate_id, weekly_goal) VALUES (?, 10) ON CONFLICT (candidate_id) DO UPDATE SET weekly_goal = 10', 'ada');
write("INSERT INTO service_deliverables (candidate_id, service, status, note, updated_by, updated_at) VALUES ('ada', 'linkedin', 'delivered', 'Your new headline is live.', 'owner@example.com', ?)", iso(-3));
write("INSERT INTO service_deliverables (candidate_id, service, status, note, updated_by, updated_at) VALUES ('cat', 'cv', 'in_progress', '', 'owner@example.com', ?)", iso(-1));
function role(id, title, { sent = null, status: step = 'submitted', reached = null, cv = true } = {}) {
  write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, decided_at, created_at)
    VALUES (?, 'ada', ?, ?, 'Dublin', ?, 'TEAM-NOTE', ?, ?, ?)`, id, 'Company ' + id, title, 'https://jobs.example.com/' + id, sent === null ? 'pending' : 'approved', sent === null ? null : iso(sent - 1), iso((sent ?? -2) - 1));
  if (cv) {
    write('INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind) VALUES (?, ?, ?, ?, ?, ?, 88, ?)', 'v-' + id, 'ada', id, 'TEAM-FILE.pdf', myCv.length, iso(-2), 'ats-hound');
    write('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'v-' + id, id);
    files.set('candidate-cvs/v-' + id, new Uint8Array(myCv));
  }
  if (sent === null) return;
  write(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id, submitted_on) VALUES (?, ?, 'submitted', 'TEAM-NOTE', '', ?, ?, ?, ?)`, id, id, iso(sent), iso(sent), cv ? 'v-' + id : null, iso(sent).slice(0, 10));
  if (step !== 'submitted') write('UPDATE applications SET status = ?, updated_at = ?, first_interview_at = ? WHERE id = ?', step, iso(reached), step === 'rejected' ? null : iso(reached), id);
}
role('j-1', 'Data Analyst', { sent: -20, status: 'interview', reached: -5 });
role('j-2', 'Reporting Analyst', { sent: -18, status: 'offer', reached: -4 });
role('j-3', 'Finance Analyst', { sent: -16, status: 'rejected', reached: -9 });
for (const [index, title] of ['BI Developer', 'Insights Analyst', 'Data Engineer', 'Product Analyst'].entries()) role('j-' + (index + 4), title, { sent: -12 - index });
for (const [index, title] of ['Risk Analyst', 'Pricing Analyst', 'Operations Analyst'].entries()) role('p-' + index, title);
write(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, cover_text, delivery_day, sent_at)
  VALUES ('j-1', 'ada', 'key-j-1', '{"company":"Company j-1","role":"Data Analyst"}', 'submitted', '', 1, ?, 'Dear team, …', ?, ?)`, iso(1), iso(-20).slice(0, 10), iso(-20));
write("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject, meeting_json) VALUES ('j-1', 'mail-1', 'interview', ?, 'Interview with us', ?)", iso(-5),
  JSON.stringify({ start: iso(3), end: iso(3.05), timeZone: 'Europe/Dublin', format: 'Video call', location: '', link: 'https://meet.example.com/x', deadline: null }));
// The employer moved it the same day: news of its own, with the new time, while the invitation stays one line.
write("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject, meeting_json) VALUES ('j-1', 'mail-2', 'interview-rescheduled', ?, 'New time', ?)", iso(-5),
  JSON.stringify({ start: iso(4), end: iso(4.05), timeZone: 'Europe/Dublin', format: 'Video call', location: '', link: 'https://meet.example.com/x', deadline: null }));
// The same invitation again: our team wrote it down, and set the status.
write(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, subject, received_at, added_by, created_at)
  VALUES ('u-1', 'j-1', 'ada', 'team', 'interview', 'Interview with us', ?, 'owner@example.com', ?)`, iso(-5), iso(-5));

const browser = await openBrowser('customer dashboard', { worker, env, people: { ada: person('ada'), ben: person('ben'), cat: person('cat'), dan: person('dan'), owner } });
if (!browser) {
  console.log('The page itself: no local Chrome, skipped. GitHub runs it.');
  process.exit(0);
}
try {
  const ready = `!document.getElementById('workspace').hidden && !document.querySelector('#customer-home.is-loading') && !document.getElementById('details-parts').hidden`;
  const show = async (who, path, options) => { const page = await browser.open(who, path, options); await page.until(ready, 'the dashboard'); return page; };
  const values = (page, css) => page.run(`[...document.querySelectorAll(${JSON.stringify(css)})].map((node) => node.innerText.replace(/\\s+/g, ' ').trim())`);
  const DOWN = 'the page has nothing in red';

  // ---------- 5. A new customer ----------
  {
    mails.length = 0;
    const page = await show('ben', '/dashboard');
    assert.match(await page.text('#home-title'), /^Good (?:morning|afternoon|evening)$/);
    assert.deepEqual(await values(page, '.c-next-item strong'), ['Upload your CV', '16 details to add or update']);
    assert.equal(await page.text('.c-tabs [data-details-count]'), '17');
    assert.match(await page.text('#act-body'), /No applications sent yet/);
    assert.match(await page.text('#services-body'), /^Application Support 30 days left /);
    await page.click('.c-next-item', 'details to add');
    await page.sees('#details-state', '17 things still needed before we can apply.');
    assert.equal(await page.text('#mode-now'), 'Not on yet');
    assert.deepEqual(await values(page, '#details-parts [data-group] .cp-fold-now'), ['3 needed', '3 needed', '', '4 needed', '6 needed', '']);
    const press = (id) => page.click('#' + id + ' button[type="submit"]');
    const feedback = (id, text) => page.sees('#' + id + ' .cp-save .portal-feedback', text);
    // Contact, and from there from part to part.
    await page.click('#your-contact summary');
    await page.type('#your-contact [name="name"]', 'Ben Test');
    await press('your-contact');
    assert.equal(await page.run(`document.activeElement.name + ' ' + document.activeElement.validity.valueMissing`), 'phone true', 'the browser shows the box that is still empty');
    await page.type('#your-contact [name="phone"]', '+353 85 000 0000');
    await page.type('#your-contact [name="city"]', 'Dublin');
    await press('your-contact');
    await feedback('your-contact', 'Saved. Next: Right to work ›');
    assert.equal(await page.run(`document.querySelector('#your-contact .portal-feedback').hasAttribute('data-done')`), true, 'a tick stands beside what is saved');
    assert.match(await page.text('#details-state'), /^14 things/);
    assert.equal(await page.text('#account-name'), 'Ben Test');
    await page.click('#your-contact .cp-save .cp-link');
    await page.gone('#your-contact form');
    await page.until(`document.activeElement.name === 'country' && document.activeElement.value === 'IE'`, 'the focus in the next part, and Ireland until somebody says another country');
    await page.pick('#your-right-to-work [name="visaType"]', 'stamp-4');
    await page.gone('#your-right-to-work [name="visaExpiry"]');
    await page.pick('#your-right-to-work [name="visaType"]', 'stamp-1g');
    await page.pick('#your-right-to-work [name="visaExpiry"]', day(200));
    await page.pick('#your-right-to-work [name="authorised"]', 'yes');
    await page.pick('#your-right-to-work [name="sponsorship"]', 'no');
    await press('your-right-to-work');
    await page.click('#your-right-to-work .cp-save .cp-link', 'Next: Job wanted');
    await page.type('#your-job [name="roles"]', 'Data Analyst, BI Analyst');
    await page.type('#your-job [name="locations"]', 'Dublin');
    await page.type('#your-job [name="expectedPay"]', '42000');
    await page.pick('#your-job [name="noticePeriod"]', '2-weeks');
    await page.pick('#your-job [name="workModes"]', 'Remote, Hybrid');
    await press('your-job');
    // The CV before the last part: its text fills the boxes, the customer checks and saves.
    await page.sees('#your-job .cp-save .cp-link', 'Next: Experience and education');
    await page.upload('#cv-upload', 'cv.docx', Buffer.from('x'));
    await page.sees('#cv-said', 'Choose a PDF file.');
    await page.upload('#cv-upload', 'My CV.pdf', myCv);
    await page.sees('#cv-said', 'CV uploaded.');
    await page.sees('#cv-now', 'My CV.pdf');
    assert.equal(permission('ben'), undefined, 'not on while something is missing');
    await page.click('#your-job .cp-save .cp-link');
    await page.click('#cv-read');
    await feedback('your-experience', 'Filled in from your CV.');
    assert.deepEqual(await page.run(`['experience', 'facts', 'skills'].map((name) => document.querySelector('#your-experience [name="' + name + '"]').value.split('\\n').at(-1))`),
      ['Two years of reporting for a retail group.', 'Reporting analyst, Example Retail, 2023 to 2025', 'SQL, Power BI, Python']);
    await page.pick('#your-experience [name="educationLevel"]', 'master');
    await page.type('#your-experience [name="educationSubject"]', 'Data Analytics');
    await page.type('#your-experience [name="educationSchool"]', 'Example College');
    await page.type('#your-experience [name="educationYear"]', '2025');
    await page.click('#language-add');
    await page.type('.cp-language input', 'Irish');
    await page.pick('.cp-language select', 'C1');
    await press('your-experience');
    await feedback('your-experience', 'Saved. We have everything we need, so applications are on.');
    await page.sees('#details-state', 'We have what we need.');
    await page.gone('.c-tabs [data-details-count]');
    assert.equal(await page.text('#mode-now'), 'On');
    assert.deepEqual([permission('ben').mode, JSON.parse(permission('ben').profile_json).languages], ['active', [{ language: 'Irish', level: 'C1' }]]);
    assert.deepEqual(mails.map((mail) => mail.subject), ['Your GradHarbour Application Support is on']);
    // All of it is there on the next visit, and nothing is asked any more.
    await page.reload();
    await page.until(ready, 'the dashboard');
    assert.deepEqual(await values(page, '#details-parts [data-group] .cp-fold-now'),
      ['Ben Test · +353 85 000 0000 · Dublin', 'Ireland · Stamp 1G · ' + (await page.text('#your-right-to-work .cp-fold-now')).split(' · ')[2], '', 'Data Analyst, BI Analyst · Dublin · €42,000', "Master's degree · Data Analytics · Example College", '']);
    // Work in more than one country: each has its own permission and pay, in its own money (Deepak, 31 December 2026: "our customers can be from any part of world").
    const row = (n, key) => `.land-row:nth-child(${n}) [data-key="${key}"]`, more = () => JSON.parse(permission('ben').profile_json).more;
    await page.click('#your-countries summary', 'Other countries');
    await page.click('#land-add'); await page.until(`document.activeElement.dataset.key === 'country'`, 'the focus in the new row');
    await page.pick(row(1, 'country'), 'DE'); await page.sees('.land-row summary', 'Germany');
    await page.type(row(1, 'locations'), 'Berlin'); await page.pick(row(1, 'authorised'), 'yes'); await page.pick(row(1, 'visaType'), 'eu-eea-uk'); await page.pick(row(1, 'sponsorship'), 'no'); await page.type(row(1, 'expectedPay'), '55000');
    await page.click('#land-add'); await page.pick(row(2, 'country'), 'DE');
    assert.equal(await page.run(`document.querySelector('${row(2, 'country')}').validationMessage`), 'Germany has its answers already.', 'one row for a country');
    await page.pick(row(2, 'country'), 'IE'); assert.equal(await page.run(`document.querySelector('${row(2, 'country')}').validationMessage`), 'Ireland has its answers already.', 'and none for the first one');
    await page.pick(row(2, 'country'), 'IN'); await page.sees('.land-row:nth-child(2) label', 'Expected salary (INR per year)');
    await page.pick(row(2, 'visaType'), 'citizen'); await page.gone(row(2, 'visaExpiry')); await page.type(row(2, 'expectedPay'), '25000000');
    await press('your-countries'); await feedback('your-countries', 'Saved.');
    await page.until(`document.querySelector('#your-countries .cp-fold-now').textContent === 'Germany · India'`, 'both countries on the closed line');
    assert.deepEqual(more().map((one) => [one.country, one.locations, one.visaType, one.expectedPay]), [['DE', 'Berlin', 'eu-eea-uk', 55000], ['IN', '', 'citizen', 25000000]]);
    await page.sees('.land-why', 'Not answered yet: authorised to work there, sponsorship.');
    await page.click('.land-row:nth-child(2) summary'); await page.click('.land-row:nth-child(2) .button', 'Remove'); await press('your-countries'); await page.until(`document.querySelector('#your-countries .cp-fold-now').textContent === 'Germany'`, 'one is left');
    assert.deepEqual(more().map((one) => one.country), ['DE']);
    await page.click('.c-tabs a', 'Overview');
    await page.sees('.c-next', 'Nothing needs you right now.');
    assert.match(await page.text('#home-title'), /, Ben$/);
    assert.deepEqual([page.problems, page.dialogs], [[], []], DOWN);
    await page.close();
    // Everything was there already and nothing is on: one press.
    const old = await show('dan', '/dashboard');
    await old.click('.c-next-item', 'Start your applications');
    await old.sees('#mode-words', 'We have everything we need. Press Start');
    assert.equal(permission('dan'), undefined);
    await old.click('#mode-start', 'Start');
    await old.sees('#page-said', 'Applications are on.');
    await old.sees('#mode-now', 'On');
    assert.equal(permission('dan').mode, 'active');
    assert.deepEqual(old.problems, [], DOWN);
    await old.close();
    console.log('Passed a new customer: what is next, saved part by part, filled in from the CV, on as soon as everything is there.');
  }

  // ---------- 6. Overview ----------
  {
    const page = await show('ada', '/dashboard');
    assert.match(await page.text('#home-title'), /, Ada$/);
    assert.deepEqual(await values(page, '.c-next-item strong'), ['Interview with Company j-1', 'Prepare for Company j-1']);
    assert.equal(await page.text('#home-week'), await page.run(`(() => { const [sent, answers] = [...document.querySelectorAll('#home-stats .c-sr')].map((node) => node.textContent);
      return 'This week: 3 in preparation, ' + sent + ' sent, ' + answers + ' answer' + (answers === '1' ? '' : 's') + '. Goal 10.'; })()`), 'the line of the week says what the numbers say');
    await page.click('.c-next-item', 'Interview');
    await page.sees('.d-sheet', 'Add to calendar');
    assert.equal(await page.run('location.hash'), '#applications?job=j-1', 'an open role has its own address');
    await page.press('Escape');
    await page.gone('.d-sheet');
    await page.until(`location.hash === ''`, 'the address of the page under it');
    assert.equal(await page.run(`!document.getElementById('overview').hidden`), true, 'the page under it stays');
    // Month is the calendar month, as the monthly report counts it.
    await page.click('#home-range button', 'Month');
    const month = today.slice(0, 7);
    const inMonth = one("SELECT COUNT(*) AS n FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = 'ada' AND substr(a.submitted_on, 1, 7) = ?", month).n;
    await page.sees('#act-dates', new Date(month + '-15T12:00:00Z').toLocaleDateString('en-IE', { month: 'long', year: 'numeric' }));
    assert.equal(Number(await page.run(`document.querySelector('#home-stats .c-sr').textContent`)), inMonth);
    assert.equal((await call('/api/me/reports', { headers: person('ada') })).current.month.counts.submitted, inMonth, 'the report of this month says the same');
    await page.click('#home-range button', 'So far');
    await page.sees('#act-dates', 'Since');
    const numbers = await page.run(`[...document.querySelectorAll('#home-stats .c-stat')].map((tile) => Number(tile.querySelector('.c-sr').textContent))`);
    assert.deepEqual(numbers, [7, 2, 2, 1], 'sent, replies, interviews, offers: a later step counts as the earlier ones');
    for (const [index, count] of numbers.entries()) {
      await page.click('#home-stats .c-stat:nth-child(' + (index + 1) + ')');
      await page.sees('.d-sheet .cp-row');
      assert.equal(await page.run(`document.querySelectorAll('.d-sheet .cp-row').length`), count, 'the roles behind number ' + index);
      if (!index) { // a role from the list, and back
        await page.click('.d-sheet .cp-row', 'Finance Analyst');
        await page.sees('.d-sheet', 'Unsuccessful');
        await page.click('.d-sheet .cp-back');
        await page.sees('.d-sheet .cp-row', 'BI Developer');
      }
      await page.press('Escape');
      await page.gone('.d-sheet');
      assert.equal(await page.run(`document.activeElement.dataset.stage`), ['submitted', 'reply', 'interview', 'offer'][index], 'the focus is back on the number');
    }
    // The ring and the facts of this week say what the line of the week says.
    assert.equal(await page.run(`document.querySelector('#act-goal .cb-ring').getAttribute('aria-label') + ' / ' + document.querySelector('#home-facts dd:last-of-type').textContent`),
      (await page.text('#home-week')).match(/(\d+) sent/)[1] + ' of 10 sent this week / ' + (10 - Number((await page.text('#home-week')).match(/(\d+) sent/)[1])) + ' to go');
    // The choice stays for this visit.
    await page.reload();
    await page.until(ready, 'the dashboard');
    assert.equal(await page.text('#home-range [aria-pressed="true"]'), 'So far');
    // What is new since the last visit, once. Also when the clock that wrote it is ahead of this one.
    assert.doesNotMatch(await page.text('#home-sub'), /update/, 'a first visit has no last one');
    write("UPDATE service_deliverables SET updated_at = ? WHERE candidate_id = 'ada' AND updated_at IS NOT NULL", iso(0.1));
    await page.run(`localStorage.setItem('gh-seen-ada', JSON.stringify({ at: Date.now() - 4.5 * 86400000, keys: [] }))`);
    await page.reload();
    await page.sees('.c-news', '2 updates since your last visit');
    await page.click('.c-news');
    await page.sees('.d-sheet', 'LinkedIn Profile Optimisation');
    await page.sees('.d-sheet', 'Reporting Analyst at Company j-2');
    await page.press('Escape');
    await page.reload();
    await page.until(ready, 'the dashboard');
    await page.gone('.c-news');
    // The services, and an answer from the team.
    assert.match(await page.text('#services-body'), /^Application Support 30 days left .*Work on your documents LinkedIn Profile Optimisation Delivered Your new headline is live\.$/);
    write("INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) VALUES ('s-1', 'ada', 'Can you check my CV?', ?, 'Yes, it is ready.', ?)", iso(-1), now);
    await page.click('#c-refresh-quick');
    await page.sees('#page-said', 'Up to date.');
    await page.sees('.c-latest .cp-line', 'Our team answered you');
    // A press on something that is in sight already still shows where it is, and a second press on the same link too.
    const outlined = () => page.until(`document.querySelector('.is-here')?.id === 'services'`, 'a line around the services');
    await page.click('.c-latest .cp-line', 'LinkedIn Profile Optimisation');
    await outlined();
    await page.run(`document.querySelector('.is-here').classList.remove('is-here')`);
    await page.click('.c-latest .cp-line', 'LinkedIn Profile Optimisation');
    await outlined();
    await page.until(`!document.querySelector('.is-here')`, 'the line to go');
    await page.click('.c-latest .cp-line', 'Our team answered you');
    await page.sees('#support-history', 'Yes, it is ready.');
    assert.deepEqual(page.problems, [], DOWN);
    await page.close();
    const other = await show('cat', '/dashboard#services');
    assert.equal(await other.text('#services-body'), 'Work on your documents CV Rewrite In progress', '"no active services" does not stand beside work that is going on');
    assert.deepEqual(other.problems, [], DOWN);
    await other.close();
    console.log('Passed Overview: the numbers and the roles behind them, updates once, services beside running work.');
  }

  // ---------- 7. Jobs ----------
  {
    const page = await show('ada', '/dashboard#applications');
    const rows = () => page.run(`document.querySelectorAll('#job-list .cp-row').length`);
    assert.deepEqual([await values(page, '#matches button'), await rows()], [['Applied 7', 'In preparation 3'], 7]);
    await page.type('#job-tools [name="q"]', 'company j-5');
    await page.sees('#job-count', '1 role of 7');
    assert.equal(await rows(), 1);
    await page.type('#job-tools [name="q"]', 'nurse');
    await page.sees('#job-list', 'No role fits');
    await page.click('#job-list button', 'Show all roles');
    assert.deepEqual([await rows(), await page.run(`document.querySelector('#job-tools [name="q"]').value`)], [7, '']);
    await page.pick('#job-tools [name="stage"]', 'Offer');
    await page.sees('#job-count', '1 role of 7');
    await page.pick('#job-tools [name="stage"]', '');
    await page.click('#job-list .cp-row', 'Data Analyst');
    await page.sees('.d-sheet', 'Your interview');
    const sheet = await page.text('.d-sheet');
    // From top to bottom: the steps, what happens next, the interview, what we sent, the history, and what the customer can do.
    let place = -1;
    for (const words of ['Company j-1 · Dublin', 'Preparing', 'Applied', 'Reply', 'Interview', 'Offer', 'Your interview is on ', 'Your interview, at a new time', 'Irish time · Video call', 'Add to calendar', 'Open the call link', 'Book a 1-on-1',
      'What we sent', 'The CV we sent', 'The cover letter we sent', 'Job advert', 'Interview preparation', 'History', 'Your interview', 'Role found', 'Ask about this role']) {
      const at = sheet.indexOf(words, place + 1);
      assert.ok(at > place, words + ' after ' + sheet.slice(Math.max(0, place - 40), place) + ' in ' + sheet);
      place = at;
    }
    assert.doesNotMatch(sheet, /TEAM-|88|score|approved/i);
    assert.deepEqual(await values(page, '.d-sheet .tl-strip li'), ['Preparing , done', 'Applied , done', 'Reply , done', 'Interview , now', 'Offer , not yet']);
    assert.deepEqual(await values(page, '.d-sheet .tl-title'), ['Your interview', 'Interview invitation', 'Interview rescheduled', 'Applied', 'Role found'], 'what comes next first; one invitation is one line, although three records tell of it');
    assert.match((await values(page, '.d-sheet .tl-list li'))[2], /^Interview rescheduled .*“New time”$/, 'the subject of a message is read here');
    assert.deepEqual(await page.run(`Promise.all([...document.querySelectorAll('.d-sheet a[href^="/api/"]')].map(async (link) => (await fetch(link.href)).status))`), [200], 'the calendar file opens');
    // What we sent is read on the page, with "Download" beside it, and the way back leads to the same line.
    const paper = async (label) => { await page.click('.d-sheet .cp-line', label); await page.sees('.d-sheet .cp-read-head', label); };
    await paper('The CV we sent');
    await page.until(`document.querySelectorAll('.d-sheet .cp-pages canvas').length === 1`, 'the page of the CV');
    assert.equal(await page.run(`(() => { const page = document.querySelector('.d-sheet .cp-pages canvas'); const inks = page.getContext('2d').getImageData(0, 0, page.width, page.height).data; return inks.some((value, at) => at % 4 === 0 && value < 90); })()`), true, 'something is written on it');
    assert.equal(await page.run(`fetch(document.querySelector('.d-sheet .cp-read-head a').href).then((answer) => answer.status + ' ' + answer.headers.get('content-type'))`), '200 application/pdf');
    await page.click('.d-sheet .cp-back');
    assert.equal(await page.run('document.activeElement.dataset.paper'), 'The CV we sent');
    await paper('The cover letter we sent');
    await page.sees('.d-sheet .cp-letter', 'Dear team, …');
    await page.click('.d-sheet .cp-back');
    await paper('Interview preparation');
    await page.sees('.d-sheet .cp-letter', 'Data Analyst at Company j-1');
    await page.press('Escape');
    await page.gone('.d-sheet');
    await page.until(`location.hash === '#applications'`, 'the address of the tab');
    await page.until(`document.activeElement.dataset.job === 'j-1'`, 'the keyboard back on the role');
    // The browser's Back closes a role, Forward opens it again, and a reload keeps it.
    await page.click('#job-list .cp-row', 'Finance Analyst');
    await page.sees('.d-sheet .cp-next', 'The employer did not go ahead with this application. Work on your other roles goes on.');
    assert.deepEqual(await values(page, '.d-sheet .tl-strip li'), ['Preparing , done', 'Applied , done', 'Unsuccessful , ended here'], 'an ended application shows the steps it reached and one cross');
    await page.run('history.back()');
    await page.gone('.d-sheet');
    await page.run('history.forward()');
    await page.sees('.d-sheet', 'Finance Analyst');
    await page.reload();
    await page.sees('.d-sheet', 'Finance Analyst');
    await page.press('Escape');
    await page.gone('.d-sheet');
    // "Ask about this role" and "Book a 1-on-1" bring the role along.
    await page.click('#job-list .cp-row', 'Data Engineer');
    await page.sees('.d-sheet .cp-next', 'We watch for an answer.');
    await page.click('.d-sheet .cp-stop a', 'Ask about this role');
    await page.gone('.d-sheet');
    await page.until(`document.activeElement.name === 'message'`, 'the box for the message');
    assert.equal(await page.run(`document.querySelector('#support-form select').selectedOptions[0].textContent`), 'Data Engineer at Company j-6');
    await page.type('#support-form textarea', 'Did they answer?');
    await page.click('#support-form button');
    await page.sees('#support-said', 'Sent to the GradHarbour team.');
    assert.deepEqual({ ...one("SELECT message, match_id AS role FROM support_messages WHERE candidate_id = 'ada' AND message LIKE '%Did they answer%'") }, { message: 'About Data Engineer at Company j-6\nDid they answer?', role: 'j-6' });
    await page.sees('#support-history > li', 'Did they answer?');
    assert.match((await values(page, '#support-history > li'))[0], /^You · .* About Data Engineer at Company j-6 Did they answer\? With our team/);
    assert.equal(await page.run(`document.querySelector('#support-form select').value`), '', 'the next message is a general one again');
    await call('/api/support', { method: 'POST', headers: person('ben'), data: { message: 'Whose role is this?', matchId: 'j-6' } }, 422);
    write("DELETE FROM support_messages WHERE match_id = 'j-6'");
    await page.run('history.back()');
    await page.until(`!document.getElementById('applications').hidden`, 'Jobs again');
    assert.equal(await page.run(`document.querySelector('.d-sheet').hidden`), true, 'the role is not opened again');
    // Stopping a role: a second step, no way to do it by accident, and nothing else is decided here.
    await page.click('#matches button', 'In preparation');
    await page.until(`document.querySelectorAll('#job-list .cp-row').length === 3`, 'three roles in preparation');
    await page.click('#job-list .cp-row', 'Pricing Analyst');
    assert.deepEqual(await values(page, '.d-sheet .cp-stop > .cp-actions > *'), ['Ask about this role', 'Stop this application']);
    await page.sees('.d-sheet .cp-next', 'We are preparing this application.');
    await page.click('.cp-stop > .cp-actions > button');
    assert.equal(await page.run('document.activeElement.textContent'), 'Keep it', 'the safe answer has the focus');
    await page.click('.d-sheet .c-confirm button', 'Keep it');
    await page.gone('.d-sheet .c-confirm');
    assert.equal(one("SELECT withdrawn_at FROM matches WHERE id = 'p-1'").withdrawn_at, null);
    await page.click('.cp-stop > .cp-actions > button');
    await page.click('.d-sheet .c-confirm button', 'Yes, stop');
    await page.sees('#page-said', 'Stopped. We will not apply for this role.');
    await page.sees('#job-list .cp-row', 'Stopped by you');
    assert.ok(one("SELECT withdrawn_at FROM matches WHERE id = 'p-1'").withdrawn_at);
    // An address opens a role, also one in preparation.
    await page.goto('/dashboard#applications?job=p-2');
    await page.sees('.d-sheet', 'Operations Analyst');
    assert.equal(await page.text('#matches [aria-pressed="true"]'), 'In preparation 3');
    // A role that is not there any more: the list, and a word about it.
    await page.run(`location.hash = '#applications?job=gone'`);
    await page.sees('#page-said', 'This role is not in your list any more.');
    assert.equal(await page.run('location.hash'), '#applications');
    await page.gone('.d-sheet');
    assert.deepEqual(page.problems, [], DOWN);
    await page.close();
    // The team sent it a moment before "Yes, stop": the role is drawn as it is now, and the page says that it was not stopped.
    const late = await show('ada', '/dashboard#applications?job=p-2');
    await late.click('.cp-stop > .cp-actions > button');
    write("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES ('late', 'p-2', 'submitted', '', '', ?, ?, ?)", iso(0), iso(0), iso(0).slice(0, 10));
    await late.click('.d-sheet .c-confirm button', 'Yes, stop');
    await late.sees('.d-sheet .cp-next', 'We watch for an answer.');
    await late.sees('.d-sheet .cp-stop [role="status"]', 'We already applied for this role, so it cannot be stopped here. Send us a message if you want to withdraw.');
    await late.until(`document.activeElement.textContent.startsWith('We already applied')`, 'the answer in view');
    write("DELETE FROM applications WHERE id = 'late'");
    await late.close();
    console.log('Passed Jobs: search, steps, one role with its papers and history, stopped with a second step.');
  }

  // ---------- 8. Applications on and off, what is being typed, deletion ----------
  {
    const page = await show('ada', '/dashboard#applying');
    assert.equal(await page.text('#mode-now'), 'On');
    await page.click('#mode-pause');
    await page.sees('#mode-now', 'Paused');
    assert.deepEqual([permission('ada').mode, await page.run('document.activeElement.id')], ['paused', 'mode-start']);
    await page.click('.c-tabs a', 'Overview');
    await page.click('.c-next-item', 'Applications are paused');
    await page.click('#mode-start');
    await page.sees('#mode-now', 'On');
    await page.click('#mode-stop');
    await page.click('#applying .c-confirm button', 'Keep going');
    assert.equal(permission('ada').mode, 'active', 'Stop asks first');
    await page.click('#mode-stop');
    await page.click('#applying .c-confirm button', 'Yes, stop');
    await page.sees('#mode-now', 'Stopped');
    assert.equal(permission('ada').mode, 'withdrawn');
    await page.gone('#mode-stop');
    await page.click('#mode-start');
    await page.sees('#mode-now', 'On');
    // Refresh brings newer answers, but not over what somebody is typing. Leaving with something unsaved asks first.
    await page.click('#your-contact summary');
    await page.type('#your-contact [name="city"]', 'Galway');
    await save('ada', { phone: '+353 85 999 9999' });
    await page.click('#c-refresh-quick');
    await page.sees('#page-said', 'Up to date.');
    assert.deepEqual(await page.run(`['city', 'phone'].map((name) => document.querySelector('#your-contact [name="' + name + '"]').value)`), ['Galway', '+353 85 000 0000']);
    await page.reload();
    await page.until(ready, 'the dashboard');
    assert.deepEqual(page.dialogs, ['beforeunload']);
    assert.match(await page.text('#your-contact .cp-fold-now'), /\+353 85 999 9999 · Cork$/);
    // Our team saves a LinkedIn link while the customer has that part of the page open. The customer's own save keeps it.
    await call('/api/staff/candidates/ada/linkedin', { method: 'PUT', headers: owner, data: { url: 'https://www.linkedin.com/in/ada-test' } });
    await page.click('#your-contact summary');
    await page.type('#your-contact [name="city"]', 'Galway');
    await page.click('#your-contact button[type="submit"]');
    await page.sees('#your-contact .cp-save .portal-feedback', 'Saved.');
    assert.deepEqual([(await details('ada')).answers.city, one("SELECT linkedin_url AS url FROM candidate_links WHERE candidate_id = 'ada'").url,
      await page.run(`document.querySelector('#your-contact [name="linkedin"]').value`)], ['Galway', 'https://www.linkedin.com/in/ada-test', 'https://www.linkedin.com/in/ada-test']);
    // A CV that cannot be read is said in a sentence with the way out, and not in the reader's own word for it.
    const good = files.get('candidate-cvs/cv-ada');
    files.set('candidate-cvs/cv-ada', new TextEncoder().encode('%PDF-1.4 broken'));
    await page.click('#your-experience summary');
    await page.click('#cv-read');
    await page.sees('#your-experience .portal-feedback', 'This PDF could not be read. Upload it again as a new PDF, or type your details.');
    if (good) files.set('candidate-cvs/cv-ada', good); else files.delete('candidate-cvs/cv-ada');
    // Without a CV nothing is sent. The page says so and asks for one.
    await page.click('#cv-remove');
    await page.click('.cp-cv .c-confirm button', 'Yes, remove');
    await page.sees('#mode-now', 'Waiting');
    await page.sees('#details-state', '1 thing still needed before we can apply.');
    await page.upload('#cv-upload', 'back.pdf', myCv);
    await page.sees('#mode-now', 'On');
    // Deletion needs the tick. A customer's request waits for our team. It stops everything and asks for nothing any more.
    await page.click('#your-data summary');
    await page.sees('#delete-press', 'Request deletion');
    await page.gone('#leave-account'); // a customer writes to the team
    await page.click('#delete-account button');
    await page.sees('#delete-said', 'Tick the box first.');
    assert.equal((await details('ada')).deletion, false);
    assert.deepEqual(page.problems, [], DOWN);
    await page.close();
    const asks = await show('dan', '/dashboard#your-data');
    await asks.click('#delete-sure');
    await asks.click('#delete-account button');
    await asks.sees('#details-state', 'You asked us to delete your account data.');
    await asks.sees('#delete-asked', 'Applications are stopped.');
    assert.equal(await asks.text('#mode-now'), 'Stopped');
    await asks.gone('#delete-keep');
    assert.deepEqual([(await details('dan')).deletion, permission('dan').mode], [true, 'withdrawn']);
    assert.deepEqual(asks.problems, [], DOWN);
    await asks.close();
    console.log('Passed Details: pause, stop and start, nothing typed is lost, no CV, the deletion request.');
    // Whoever never had a service deletes the account themselves. It goes four weeks later, they are told by email, and one press keeps it.
    mails.length = 0;
    const leaving = await show('cat', '/dashboard#your-data', { width: 390, height: 844 });
    await leaving.sees('#delete-press', 'Delete my account');
    await leaving.click('#delete-press');
    await leaving.sees('#delete-said', 'Tick the box first.');
    await leaving.click('#delete-sure');
    await leaving.click('#delete-press');
    await leaving.sees('#delete-now', 'Your account will be deleted on ');
    const goes = (await leaving.text('#delete-now')).replace(/, with your CV.*/s, '');
    assert.match(goes, /^Your account will be deleted on \d{1,2} \p{L}+ \d{4}$/u);
    assert.deepEqual([(await details('cat')).goesOn, mails.map((mail) => [mail.to, mail.subject.replace(/ on .*/, '')])], [day(28), [['cat@example.com', 'Your GradHarbour account will be deleted']]]);
    assert.equal(await leaving.run("document.activeElement.id"), 'delete-asked', 'the keyboard is where the news stands');
    assert.deepEqual([await leaving.text('#details-state'), await leaving.text('#mode-now')], [goes + '.', 'Stopped']);
    await leaving.gone('#delete-account');
    // The first page says it as well, and leads to the button.
    await leaving.goto('/dashboard');
    await leaving.click('.c-next-item', goes);
    await leaving.sees('#delete-keep', 'Keep my account');
    assert.equal(await leaving.run('document.documentElement.scrollWidth <= innerWidth'), true, 'nothing runs out of a phone');
    await leaving.click('#delete-keep');
    await leaving.sees('#delete-press', 'Delete my account');
    assert.deepEqual([(await details('cat')).deletion, await leaving.run("document.getElementById('delete-sure').checked"), await leaving.run("document.activeElement.closest('details')?.id")], [false, false, 'your-data']);
    await leaving.gone('#delete-asked');
    await leaving.goto('/dashboard');
    await leaving.gone('.c-next-item', 'will be deleted');
    // Or they leave for now: one press, and they are logged out. The page after that says that the account waits, once. Opening the dashboard again brings it back.
    const stands = () => one("SELECT standing, standing_by AS by FROM candidates WHERE id = 'cat'");
    await leaving.goto('/dashboard#your-data');
    await leaving.click('#leave-account button', 'Leave for now');
    await leaving.until("decodeURIComponent(location.href).includes('signed_out=1')", 'the way out');
    assert.deepEqual({ ...stands() }, { standing: 'churned', by: 'self' });
    await leaving.goto('/?signed_out=1');
    await leaving.sees('.v3-notice', 'You left for now. Your account waits for you.');
    await leaving.goto('/?signed_out=1');
    await leaving.sees('.v3-notice', 'You’re logged out.');
    await leaving.goto('/dashboard#your-data');
    await leaving.sees('#leave-account button', 'Leave for now');
    assert.deepEqual({ ...stands() }, { standing: null, by: null });
    assert.deepEqual(leaving.problems.filter((problem) => !problem.includes('/signout-with-chatgpt')), [], DOWN); // the hosting platform logs people out, and it is not here
    await leaving.close();
    console.log('Passed Details: an account without a service is deleted by the person: a day, an email, and one press keeps it. Or they leave for now, and are back when they log in.');
  }

  // ---------- 9. Support and booking ----------
  {
    const page = await show('ada', '/dashboard#support');
    assert.ok(await page.run(`document.querySelector('#support-form select').getBoundingClientRect().height >= 40`), 'the list of roles looks like the other lists');
    await page.type('#support-form textarea', 'When does my next report come?');
    await page.click('#support-form button');
    await page.sees('#support-said', 'Sent to the GradHarbour team.');
    await page.sees('#support-history > li', 'When does my next report come?'); // read again after the words
    assert.match((await values(page, '#support-history > li'))[0], /^You · .* When does my next report come\? With our team\. We answer here\.$/);
    assert.equal(await page.run(`document.querySelector('#support-form textarea').value`), '');
    // Length and hours of a session are the ones that Operations has set. With no free time the page says what to do.
    browser.answer('ada', 'GET /api/sessions/slots', 200, { days: [], durationMin: 45, hours: 'Saturday, 09:00 to 11:00 Irish time' });
    await page.click('#book summary');
    await page.sees('#session-facts', '45 minutes · Saturday, 09:00 to 11:00 Irish time');
    await page.sees('#session-said', 'No times are free right now.');
    browser.answer('ada', 'GET /api/sessions/slots');
    await page.goto('/dashboard#overview');
    await page.reload();
    await page.until(ready, 'the dashboard');
    await page.goto('/dashboard#book');
    await page.sees('#session-days button');
    await page.pick('#session-form [name="matchId"]', 'j-1');
    await page.click('#session-form button[type="submit"]');
    await page.sees('#session-said', 'Choose a day and a time first.');
    await page.click('#session-days button:nth-child(2)');
    await page.click('#session-times button');
    await page.click('#session-form button[type="submit"]');
    await page.sees('#session-said', 'Booked for ');
    await page.sees('#session-booked', 'To move it, reply');
    await page.gone('#session-form');
    const booked = one("SELECT kind, status, starts_at AS startsAt, enquiry_id AS enquiry FROM intro_calls WHERE candidate_id = 'ada'");
    assert.deepEqual([booked.kind, booked.status, Date.parse(booked.startsAt) > Date.now()], ['session', 'booked', true]);
    assert.ok(one('SELECT message FROM public_enquiries WHERE id = ?', booked.enquiry).message.endsWith('\nNote: About Data Analyst at Company j-1'), 'our team reads which role the 1-on-1 is about');
    // A role of somebody else is not a choice.
    assert.match(said(await call('/api/sessions', { method: 'POST', headers: person('cat'), data: { startsAt: booked.startsAt, note: '', matchId: 'j-1' } }, 422)), /Choose one of your roles, or General/);
    await page.click('.c-tabs a', 'Overview');
    await page.sees('.c-next-item', '1-on-1 with our team');
    assert.deepEqual(page.problems, [], DOWN);
    await page.close();
    console.log('Passed Support and booking: a message to the team, the hours from Operations, one session at a time.');
  }

  // ---------- 10. A server that does not answer ----------
  {
    const fail = { error: 'Something went wrong. Please try again.' };
    browser.answer('ada', 'GET /api/progress', 500, fail);
    const page = await browser.open('ada', '/dashboard');
    await page.sees('#home-problem .d-error', fail.error);
    assert.equal(await page.run(`sight('.c-stats') === null && !/Loading/.test(document.getElementById('overview').innerText)`), true, 'no empty numbers, no "Loading" that never ends');
    browser.answer('ada', 'GET /api/progress');
    await page.click('#home-problem button', 'Try again');
    await page.sees('#home-stats .c-stat');
    await page.gone('#home-problem .d-error');
    // Later failures leave what is on the page.
    await page.sees('#home-title', ', Ada');
    browser.answer('ada', 'GET /api/me/details', 500, fail);
    await page.click('#c-refresh-quick');
    await page.sees('#page-said', 'We could not load everything. Please try again.');
    browser.answer('ada', 'GET /api/me/details');
    assert.match(await page.text('#home-title'), /, Ada$/);
    assert.ok(page.problems.length >= 2 && page.problems.every((line) => /500/.test(line)), page.problems.join('\n'));
    await page.close();
    console.log('Passed a server that does not answer: said in words, with a way to try again.');
  }

  // ---------- Something new while the page is used (dist/live.js) ----------
  // Nothing that comes by itself takes away what somebody opened, marked, loaded or stands on.
  {
    const page = await show('ada', '/dashboard#support');
    const news = `dispatchEvent(new CustomEvent('gh:changed', { detail: { id: 1 } }))`;
    const asked = (path) => page.requests.filter((line) => line === 'GET ' + path).length;
    const settle = () => page.run('new Promise((done) => setTimeout(done, 700))');
    const old = (n, more = {}) => ({ id: 'm-' + n, message: 'Question ' + n, createdAt: new Date(Date.UTC(2026, 10, n)).toISOString(), reply: 'Answer to ' + n, repliedAt: new Date(Date.UTC(2026, 10, n, 5)).toISOString(), replyCount: 1, ...more });
    browser.answer('ada', 'GET /api/support', 200, { messages: [old(9, { replyCount: 2 }), old(8)], next: { before: 'x' } });
    browser.answer('ada', 'GET /api/support/m-9/replies', 200, { replies: [{ reply: 'The first answer', createdAt: old(9).createdAt }], next: null });
    await page.run(news);
    await page.sees('#more-support');
    browser.answer('ada', 'GET /api/support', 200, { messages: [old(7), old(6)], next: null });
    await page.click('#more-support');
    await page.until(`document.querySelectorAll('#support-history > li').length === 4`, 'the older messages');
    await page.click('.cp-earlier summary');
    await page.sees('.cp-earlier', 'The first answer');
    // An answer to the older question comes in: the rest stays loaded, open and the same.
    await page.run(`document.querySelector('#support-history > li').marked = true`);
    browser.answer('ada', 'GET /api/support', 200, { messages: [old(9, { replyCount: 2 }), old(8, { reply: 'A new answer' })], next: { before: 'x' } });
    await page.run(news);
    await page.sees('#support-history', 'A new answer');
    assert.deepEqual(await page.run(`[document.querySelectorAll('#support-history > li').length, document.querySelector('#support-history > li').marked === true, document.querySelector('.cp-earlier').open]`), [4, true, true],
      'the older messages, the row that did not change and the opened answers stay');
    // A second answer to the opened one: it stays open and shows both.
    browser.answer('ada', 'GET /api/support/m-9/replies', 200, { replies: [{ reply: 'The first answer', createdAt: old(9).createdAt }, { reply: 'The third answer', createdAt: old(9).createdAt }], next: null });
    browser.answer('ada', 'GET /api/support', 200, { messages: [old(9, { replyCount: 3, reply: 'The third answer' }), old(8, { reply: 'A new answer' })], next: { before: 'x' } });
    await page.run(news);
    await page.sees('.cp-earlier[open]', 'The third answer');
    // Marked words, to copy them, wait as well.
    await page.run(`getSelection().selectAllChildren(document.querySelector('#support-history p'))`);
    const before = asked('/api/progress');
    await page.run(news);
    await settle();
    assert.equal(asked('/api/progress'), before, 'nothing is asked while words are marked');
    await page.run(`getSelection().removeAllRanges()`);
    for (let n = 0; n < 30 && asked('/api/progress') === before; n += 1) await settle();
    assert.equal(asked('/api/progress'), before + 1);
    // An answer that comes while somebody writes a message is drawn: the words, the box and the place in it stay.
    await page.run(`globalThis.real = fetch; globalThis.fetch = async (...asks) => { await new Promise((done) => { globalThis.go = [...(globalThis.go || []), done]; }); return real(...asks); }`);
    browser.answer('ada', 'GET /api/support', 200, { messages: [old(10), old(9, { replyCount: 3 })], next: null });
    await page.run(news);
    await page.until(`globalThis.go?.length >= 3`);
    await page.type('#support-form textarea', 'Half a sentence');
    await page.run(`document.activeElement.setSelectionRange(4, 4); globalThis.box = document.activeElement; globalThis.fetch = real; for (const run of go) run();`);
    await page.sees('#support-history', 'Question 10');
    assert.deepEqual(await page.run(`[document.activeElement === box, box.isConnected, box.value, box.selectionStart]`), [true, true, 'Half a sentence', 4]);
    await page.run(`box.value = ''; box.blur()`);
    // A box of Details is filled from the answer, so there a late one waits until the customer is done with it.
    await page.click('.c-tabs a[href="#profile"]');
    await page.run(`document.querySelector('#your-contact').open = true; globalThis.go = []; globalThis.fetch = async (...asks) => { await new Promise((done) => { go.push(done); }); return real(...asks); }`);
    browser.answer('ada', 'GET /api/support', 200, { messages: [old(12), old(9, { replyCount: 3 })], next: null });
    await page.run(news);
    await page.until(`go.length >= 3`);
    await page.run(`document.querySelector('#your-contact [name="city"]').focus(); globalThis.fetch = real; for (const run of go) run();`);
    await settle();
    assert.equal(await page.run(`document.querySelector('#support-history').textContent.includes('Question 12')`), false, 'nothing moves under somebody who fills in a form');
    await page.run(`document.activeElement.blur()`);
    await page.until(`document.querySelector('#support-history').textContent.includes('Question 12')`, 'the answer afterwards');
    await page.click('.c-tabs a[href="#support"]');
    // A question that fails is asked again as soon as the server is heard again, and only then.
    browser.answer('ada', 'GET /api/support', 500, { error: 'Try again.' });
    await page.run(news);
    await settle();
    browser.answer('ada', 'GET /api/support', 200, { messages: [old(11), old(10)], next: null });
    await page.run(`dispatchEvent(new Event('gh:live'))`);
    await page.sees('#support-history', 'Question 11');
    await settle();
    const calm = asked('/api/progress');
    await page.run(`dispatchEvent(new Event('gh:live'))`);
    await settle();
    assert.equal(asked('/api/progress'), calm);
    for (const path of ['support', 'support/m-9/replies']) browser.answer('ada', 'GET /api/' + path);

    // The reports: a quiet question that fails leaves the numbers, and one that says the same leaves the rows and the keyboard.
    await page.click('.c-tabs a[href="#reports"]');
    await page.sees('#reports-now .cp-now-card');
    const words = await page.run(`document.querySelector('#reports').innerText`);
    const reports = () => asked('/api/me/reports');
    await page.run(`document.querySelector('#reports-now a').focus(); document.querySelector('#reports-now a').marked = true`);
    for (const status of [200, 500]) {
      if (status === 500) browser.answer('ada', 'GET /api/me/reports', 500, { error: 'Try again.' });
      const count = reports();
      await page.run(news);
      for (let n = 0; n < 30 && reports() === count; n += 1) await settle();
      await page.quiet();
      assert.deepEqual(await page.run(`[document.querySelector('#reports').innerText, document.activeElement.marked === true]`), [words, true], 'the reports after a quiet question: ' + status);
    }
    // From 13 reports on there is a list of months. A new report does not change the month that was chosen.
    const many = (extra = 0) => ({ current: { week: { href: '/api/report/weekly', counts: { submitted: 1 } }, month: { href: '/api/report/monthly', counts: { submitted: 2 } } },
      reports: Array.from({ length: 13 + extra }, (_, n) => ({ kind: 'weekly', label: 'Week ' + (13 + extra - n), from: n < 5 + extra ? '2026-11-0' + (n + 1) : '2026-10-1' + (n - 5 - extra), href: '/api/report/weekly?n=' + n, counts: { submitted: 1 }, state: 'ready' })) });
    const lines = () => page.run(`document.querySelectorAll('#reports-list > li').length`);
    assert.equal(await page.run(`sight('#reports-period')`), null, 'a short list has no list of months');
    browser.answer('ada', 'GET /api/me/reports', 200, many());
    await page.run(news);
    await page.sees('.cp-pick', 'October 2026');
    assert.equal(await lines(), 13);
    await page.pick('#reports-period', '2026-10');
    assert.equal(await lines(), 8);
    await page.run(`document.activeElement.blur()`);
    browser.answer('ada', 'GET /api/me/reports', 200, many(1));
    const before13 = reports();
    await page.run(news);
    for (let n = 0; n < 30 && reports() === before13; n += 1) await settle();
    await page.quiet();
    assert.deepEqual([await page.run(`document.querySelector('#reports-period').value`), await lines()], ['2026-10', 8]);
    await page.pick('#reports-period', '');
    assert.equal(await lines(), 14);
    browser.answer('ada', 'GET /api/me/reports');
    await page.close();

    // One role is open and its news comes in: it is drawn there. What was unfolded stays open, what the reader looks at stays where it is,
    // the keyboard stays on its control, and a paper that is being read stays until the reader goes back.
    const sheet = await show('ada', '/dashboard#applications?job=j-1', { width: 1000, height: 520 });
    await sheet.sees('.d-sheet', 'History');
    const real = await call('/api/progress', { headers: person('ada') });
    const told = (count, more = {}) => ({ ...real, applications: real.applications.map((item) => (item.id === 'j-1' ? { ...item, ...more, timeline: [...item.timeline,
      ...Array.from({ length: count }, (_, n) => ({ stage: 'reply', date: iso(-4 + n / 10), note: 'employer reply', kind: 'employer', sender: 'Company j-1', subject: 'Message ' + (n + 1) }))] } : item)) });
    const tell = (answer) => { browser.answer('ada', 'GET /api/progress', 200, answer); return sheet.run(news); };
    await tell(told(8));
    await sheet.sees('.d-sheet .tl-list', 'Message 8');
    await sheet.click('.d-sheet .tl-more');
    await sheet.sees('.d-sheet .tl-list', 'Message 1');
    const rows = () => sheet.run(`document.querySelectorAll('.d-sheet .tl-list > li').length`);
    const long = await rows();
    await sheet.run(`globalThis.link = [...document.querySelectorAll('.d-sheet a')].find((node) => node.textContent === 'Ask about this role'); link.scrollIntoView({ block: 'center' }); link.focus()`);
    const stand = () => sheet.run(`(() => { const node = [...document.querySelectorAll('.d-sheet a')].find((one) => one.textContent === 'Ask about this role'); const part = document.querySelector('.d-sheet [data-part="history"]');
      return [document.activeElement === node, Math.round(part.getBoundingClientRect().top)]; })()`);
    const stood = await stand();
    // The new line is the preparation for the interview, which stands above the place that is read.
    await tell(told(8, { prep: true }));
    await sheet.until(`document.querySelector('.d-sheet [data-paper="Interview preparation"]')`, 'the new line');
    const stands = await stand();
    assert.equal(await rows(), long, 'the unfolded history stays unfolded');
    assert.deepEqual([stands[0], Math.abs(stands[1] - stood[1]) <= 1], [true, true], 'the keyboard and the place that is read: ' + stood + ' and ' + stands);
    assert.equal(await sheet.run('location.hash'), '#applications?job=j-1');
    await sheet.click('.d-sheet [data-paper="The CV we sent"]');
    await sheet.until(`document.querySelector('.d-sheet .cp-pages canvas')`, 'the CV');
    await sheet.run(`document.querySelector('.d-sheet canvas').marked = true`);
    const count = sheet.requests.filter((line) => line === 'GET /api/progress').length;
    await tell(told(9, { prep: true }));
    for (let n = 0; n < 30 && sheet.requests.filter((line) => line === 'GET /api/progress').length === count; n += 1) await sheet.run('new Promise((done) => setTimeout(done, 500))');
    await sheet.run('new Promise((done) => setTimeout(done, 500))');
    assert.equal(await sheet.run(`document.querySelector('.d-sheet canvas').marked`), true, 'the paper that is read stays');
    await sheet.click('.d-sheet .cp-back');
    await sheet.sees('.d-sheet .tl-list', 'Message 9');
    browser.answer('ada', 'GET /api/progress');
    assert.deepEqual(sheet.problems, [], DOWN);
    await sheet.close();
    console.log('Passed something new on an open page: what is opened, loaded, marked or typed stays, and an open role shows its news in place.');
  }

  // One role in every state it can be in: the sentence, the interview and "Next for you" are true for each of them.
  {
    const real = await call('/api/progress', { headers: person('ada') });
    const [role] = real.applications.filter((item) => item.id === 'j-6');
    const [found, sent] = role.timeline;
    const at = (hours, more = {}) => ({ start: iso(hours / 24), end: null, timeZone: 'Europe/Dublin', format: '', location: '', link: 'https://meet.example.com/y', with: '', state: 'confirmed', ...more });
    const told = (kind, stage, days, note = 'Employer update', subject = 'A message') => ({ stage, date: iso(days), note, kind, subject });
    const invited = told('interview', 'interview', -9, 'Interview invitation');
    const cases = [
      ['a test after the interview', { stage: 'interview', interview: at(-100), timeline: [found, sent, invited, told('assessment', 'reply', -1, 'Assessment')] }, 'The employer asks you to take a test. Check your email for the link.', 'Interview'],
      ['a second invitation without a time', { stage: 'interview', interview: at(-100), timeline: [found, sent, invited, told('interview', 'interview', -1, 'Interview invitation', 'Round two')] }, 'The employer wants to talk to you. Check your email for the day and time.', 'Interview', 'Prepare for Company j-6'],
      ['a message after the interview', { stage: 'interview', interview: at(-100), timeline: [found, sent, invited, told('info', 'reply', -1)] }, 'We read the message and tell you if you need to do something.', 'Interview'],
      ['after the interview', { stage: 'interview', interview: at(-100), timeline: [found, sent, invited] }, 'We wait for the result. How did it go? Tell us.', 'Interview'],
      ['a refusal that is only a message', { stage: 'interview', interview: at(-100), timeline: [found, sent, invited, told('rejection', 'reply', -1, 'Not progressing')] }, 'The employer did not go ahead with this application. Work on your other roles goes on.', 'Interview'],
      ['a refusal before the interview', { stage: 'rejected', interview: at(50), timeline: [found, sent, invited, { stage: 'rejected', date: iso(-1) }] }, 'The employer did not go ahead with this application. Work on your other roles goes on.', null],
      ['the interview began ten minutes ago', { stage: 'interview', interview: at(-1 / 6), timeline: [found, sent, invited] }, /^Your interview is on /, 'Your interview', 'Interview with Company j-6'],
      ['an interview in New York', { stage: 'interview', interview: at(50, { timeZone: 'America/New_York' }), timeline: [found, sent, invited] }, /^Your interview is on .*, \d\d:\d\d, New York time\.$/, 'Your interview', 'Interview with Company j-6'],
      ['a cancelled interview', { stage: 'interview', interview: at(50, { state: 'cancelled' }), timeline: [found, sent, invited, told('info', 'reply', -1, 'Interview cancelled')] }, 'The employer cancelled the interview. We tell you if they name a new day.', 'Interview cancelled'],
      ['a time that is not known yet', { stage: 'interview', timeline: [found, sent, invited] }, 'The employer wants to talk to you. Check your email for the day and time.', null, 'Prepare for Company j-6'],
    ];
    const page = await show('ada', '/dashboard');
    for (const [name, change, sentence, title, next] of cases) {
      const { interview, ...rest } = role;
      browser.answer('ada', 'GET /api/progress', 200, { ...real, sessions: [], applications: [{ ...rest, ...change }] });
      await page.goto('/dashboard');
      await page.reload();
      await page.sees('#next-title'); // the card itself stands there before the answer does
      const steps = (await values(page, '.c-next-item strong')).filter((text) => text.includes('Company j-6'));
      assert.deepEqual(steps, next ? [next, ...(next.startsWith('Interview') ? ['Prepare for Company j-6'] : [])] : [], name + ': next for you');
      if (next) assert.deepEqual(await page.run(`[...document.querySelectorAll('a.c-next-item')].filter((link) => link.textContent.includes('Prepare')).map((link) => link.getAttribute('href'))`), ['#book?job=j-6'], name);
      await page.goto('/dashboard#applications?job=j-6');
      await page.sees('.d-sheet', 'History');
      const said = await page.text('.d-sheet .cp-next');
      if (typeof sentence === 'string') assert.equal(said, sentence, name); else assert.match(said, sentence, name);
      assert.equal((await values(page, '.d-sheet .cp-box h3'))[0] || null, title, name);
      assert.equal((await page.text('.d-sheet')).includes('Open the call link'), title === 'Your interview', name + ': the way into the call stays while it runs');
    }
    // Two people of the employer write on one day, without a subject: two messages. The same message without its sender is one.
    const wrote = (sender) => ({ stage: 'reply', date: iso(-2), note: 'Employer update', kind: 'info', ...(sender ? { sender } : {}) });
    browser.answer('ada', 'GET /api/progress', 200, { ...real, applications: [{ ...role, stage: 'reply', timeline: [found, sent, wrote('Anna'), wrote('Ben'), wrote('')] }] });
    await page.reload();
    await page.sees('.d-sheet', 'History');
    assert.deepEqual(await values(page, '.d-sheet .tl-small'), ['Ben', 'Anna']);
    browser.answer('ada', 'GET /api/progress');
    assert.deepEqual(page.problems, [], DOWN);
    await page.close();
    console.log('Passed one role in ten states: what happens next, its interview and "Next for you" say the same and what is true.');
  }

  // Inbox replies: what employers wrote, the newest first, with a sign, the company, the kind and the subject. The four newest stand on the
  // Overview, the rest behind one button, and each line opens its role. A receipt that comes by itself is no reply.
  {
    const real = await call('/api/progress', { headers: person('ada') });
    const [role] = real.applications.filter((item) => item.id === 'j-6');
    const [found, sent] = role.timeline;
    const wrote = (kind, stage, days, note, subject) => ({ stage, date: iso(days), note, kind, ...(subject ? { subject } : {}) });
    const from = (id, company, ...steps) => ({ ...role, id, company, interview: undefined, stage: steps.at(-1).stage, timeline: [found, sent, ...steps] });
    const long = 'Your application for the position of Senior Reporting Analyst with our team in Dublin and what happens next';
    const applications = [
      from('r-1', 'North Bank', wrote('received', 'submitted', -9, 'Application received', 'Thank you'), wrote('rejection', 'reply', -6, 'Not progressing', long)),
      from('r-2', 'Harbour Pay', wrote('interview', 'interview', -5, 'Interview invitation', 'Harbour Pay interview'), wrote('info', 'reply', -4, 'Interview cancelled', 'We have to cancel')),
      from('r-3', 'Quay Foods', wrote('assessment', 'reply', -3, 'Assessment', 'Your test')),
      from('r-4', 'River Data', wrote('interview', 'interview', -2.5, 'Interview time changed', 'A new time'), wrote('offer', 'offer', -2, 'Offer', 'Your offer'), wrote('employer', 'reply', -1, 'employer')),
      from('r-5', 'Only a receipt', wrote('received', 'submitted', -0.5, 'Application received', 'We got it')),
    ];
    const lines = (page, scope) => page.run(`[...document.querySelectorAll('${scope} .is-reply')].map((line) => [line.querySelector('.cp-ico').dataset.tone, line.querySelector('strong').textContent, line.querySelector('.cp-row-main span').textContent])`);
    const page = await show('ada', '/dashboard');
    browser.answer('ada', 'GET /api/progress', 200, { ...real, applications });
    await page.reload();
    await page.sees('#replies-title', 'Inbox replies');
    const all = [['info', 'River Data', 'Update: ' + role.role], ['good', 'River Data', 'Offer: Your offer'], ['violet', 'River Data', 'Interview time changed: A new time'], ['warn', 'Quay Foods', 'Assessment: Your test'],
      ['bad', 'Harbour Pay', 'Interview cancelled: We have to cancel'], ['good', 'Harbour Pay', 'Interview: Harbour Pay interview'], ['bad', 'North Bank', 'Rejection: ' + long]];
    assert.deepEqual(await lines(page, '.c-replies'), all.slice(0, 4));
    assert.doesNotMatch(await page.text('.c-latest'), /Not progressing|Interview|Assessment|Application received/, 'what an employer wrote is not said twice');
    await page.click('.c-replies .cp-link', 'Show all 7');
    await page.sees('.d-sheet', '7 messages from employers');
    assert.deepEqual(await lines(page, '.d-sheet'), all);
    // The long subject keeps to its line, in the card and in the list.
    assert.deepEqual(await page.run(`[...document.querySelectorAll('.d-sheet .is-reply')].map((line) => Math.round(line.getBoundingClientRect().height)).filter((high, at, list) => high !== list[0])`), []);
    await page.click('.d-sheet .is-reply', 'North Bank');
    await page.sees('.d-sheet .tl-list', long);
    await page.click('.d-sheet .cp-back', 'Inbox replies');
    await page.sees('.d-sheet .is-reply', 'Harbour Pay');
    await page.press('Escape');
    await page.gone('.d-sheet');
    await page.click('.c-replies .is-reply', 'Quay Foods');
    await page.sees('.d-sheet .tl-list', 'Your test');
    await page.press('Escape');
    await page.gone('.d-sheet');
    // Only a receipt: the card says what comes here.
    browser.answer('ada', 'GET /api/progress', 200, { ...real, applications: applications.slice(-1) });
    await page.reload();
    await page.sees('.c-replies', 'Answers from employers appear here.');
    assert.equal(await page.run(`document.querySelectorAll('.c-replies .is-reply, .c-replies .cp-link').length`), 0);
    browser.answer('ada', 'GET /api/progress');
    assert.deepEqual(page.problems, [], DOWN);
    await page.close();
    console.log('Passed Inbox replies: each kind with its sign, the newest first, all of them in one list, and the way to the role and back.');
  }

  // ---------- 11. The team's look ----------
  {
    const before = JSON.stringify([permission('ada'), one("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'ada' AND withdrawn_at IS NOT NULL").n]);
    const page = await show('owner', '/dashboard?customer=ada');
    await page.sees('#viewing-banner', 'Ada Test’s dashboard');
    assert.equal(await page.run(`document.querySelector('#viewing-banner a').getAttribute('href')`), '/staff#customers?customer=ada');
    for (const tab of ['applications', 'reports', 'profile', 'support']) {
      await page.click('.c-tabs a[href="#' + tab + '"]');
      await page.sees('#' + tab);
      await page.run(`for (const fold of document.querySelectorAll('#${tab} details')) fold.open = true`);
      assert.deepEqual(await page.run(`[...document.querySelectorAll('#${tab} :is(input, select, textarea, .cp-file, button)')].filter((field) => !field.disabled && field.offsetParent
        && !field.closest('#job-tools, .c-range') && !field.matches('.cp-row, .cp-line, .gh-more')).map((field) => field.id || field.name || field.textContent)`), [], tab + ': nothing can be changed');
    }
    await page.goto('/dashboard?customer=ada#applications?job=p-2');
    await page.sees('.d-sheet', 'Operations Analyst');
    assert.equal(await page.run(`sight('.d-sheet .cp-stop')`), null);
    await page.goto('/dashboard?customer=ada#applications?job=j-1');
    await page.sees('.d-sheet', 'The CV we sent');
    const papers = await page.run(`Promise.all([...document.querySelectorAll('.d-sheet a[href^="/api/"]')].map(async (link) => link.getAttribute('href') + ' ' + (await fetch(link.href)).status))`);
    for (const paper of papers) assert.match(paper, /^\/api\/staff\/candidates\/ada\/view\/.* 200$/);
    assert.equal(papers.length, 1);
    await page.click('.d-sheet .cp-line', 'The CV we sent');
    await page.until(`document.querySelectorAll('.d-sheet .cp-pages canvas').length === 1`, 'the CV');
    await page.click('.d-sheet .cp-back');
    assert.equal(await page.run(`sight('.d-sheet .cp-stop')`), null, 'the team asks nothing in the name of the customer');
    assert.equal(JSON.stringify([permission('ada'), one("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'ada' AND withdrawn_at IS NOT NULL").n]), before);
    assert.deepEqual(page.problems, [], DOWN);
    // Everything it reads is the customer's, through the address that writes down who looked. Nothing is sent.
    const others = page.requests.filter((line) => / \/api\//.test(line) && !line.startsWith('GET /api/staff/candidates/ada/view/'));
    assert.deepEqual([...new Set(others)], []);
    await page.close();
    console.log("Passed the team's look: the same page and papers, and nothing to change.");
  }

  // ---------- 12. A phone ----------
  for (const who of ['ada', 'ben']) {
    const page = await show(who, '/dashboard', { width: 390, height: 844, theme: 'dark' });
    const measure = (scope) => page.run(`({ wide: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll('${scope} :is(a, button, select, input, textarea, summary), .cp-bar a, .topbar :is(a, button)')].filter((node) => node.offsetParent && !node.closest('p, [hidden]') && !['checkbox', 'file'].includes(node.type))
        .filter((node) => { const { width, height } = node.getBoundingClientRect(); return width && (height < 43.5 || width < 30); }).map((node) => (node.id || node.name || node.className) + ' ' + node.textContent.trim().slice(0, 30)) })`);
    for (const tab of ['applications', 'reports', 'profile', 'support', 'overview']) {
      await page.click('.cp-bar a[href="#' + tab + '"]');
      await page.sees('#' + tab);
      await page.run(`for (const fold of document.querySelectorAll('#${tab} details')) fold.open = true`);
      assert.deepEqual(await measure('#' + tab), { wide: 0, small: [] }, who + ' ' + tab + ': fits the screen and is easy to touch');
    }
    if (who === 'ada') { // the side sheet: the roles behind a number, one of them, and the way back
      await page.click('#home-range button', 'So far');
      await page.click('#home-stats .c-stat');
      await page.sees('.d-sheet .cp-row');
      assert.deepEqual(await measure('.d-sheet'), { wide: 0, small: [] }, 'the list of roles');
      await page.click('.d-sheet .cp-row', 'Data Analyst');
      await page.sees('.d-sheet .cp-back');
      assert.deepEqual(await measure('.d-sheet'), { wide: 0, small: [] }, 'one role');
    }
    assert.deepEqual(page.problems, [], DOWN);
    await page.close();
  }
  { // The smallest phone: a step of the strip stays one word, apart from the next one, and all steps stand on one line. A break inside a word is
    // the only way one word takes two lines. Every phone brings its own letters, so the same is measured with wide ones.
    const page = await show('ada', '/dashboard', { width: 320, height: 640, theme: 'light' });
    await page.click('.cp-bar a[href="#applications"]');
    for (const letters of ['', 'Verdana, "DejaVu Sans", sans-serif']) {
      const names = await page.run(`(async () => {
        if (${JSON.stringify(letters)}) for (const node of [document.documentElement, document.body]) node.style.setProperty('--font', ${JSON.stringify(letters)});
        const found = [];
        for (const row of document.querySelectorAll('#applications .cp-row')) {
          row.click();
          await new Promise((done) => setTimeout(done, 60));
          let before = null;
          for (const node of document.querySelectorAll('.d-sheet .tl-strip .tl-name')) {
            const range = document.createRange(); range.selectNodeContents(node);
            const boxes = [...range.getClientRects()]; const { left, right, top } = range.getBoundingClientRect();
            found.push({ word: node.textContent, lines: new Set(boxes.map((box) => Math.round(box.top))).size, apart: before ? Math.round(left - before.right) : null, row: before ? Math.round(top - before.top) : 0 });
            before = { right, top };
          }
          document.querySelector('.d-sheet-close').click();
          await new Promise((done) => setTimeout(done, 60));
        }
        return found;
      })()`);
      assert.ok(names.some((name) => name.word === 'Interview'), 'a role with an interview has the most steps');
      assert.deepEqual(names.filter((name) => name.word && !name.word.includes(' ') && name.lines > 1), [], 'no step is broken inside its word ' + letters);
      assert.deepEqual(names.filter((name) => name.row || (name.apart !== null && name.apart < 3)), [], 'the steps stand apart, on one line ' + letters);
      assert.equal(await page.run('document.documentElement.scrollWidth - innerWidth'), 0);
    }
    await page.close();
  }
  console.log('Passed a phone: every tab fits a 390 pixel screen, and every control is large enough for a finger.');
} finally { await browser.close(); }
