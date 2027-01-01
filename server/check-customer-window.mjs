import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';
import worker from '../dist/server/index.js';

// Synthetic checks for one customer in Operations (Deepak, 23 Dec 2026: "maka a easy access to customer dashboard and jobs applied",
// "add drop down where required to keep mostly compact for example for services given to customer"): the list, the customer's window and
// its tabs, in a real Chrome that clicks as a teammate does. Fictional example.com people; the server's clock is set to one afternoon.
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
  GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example',
  GRADHARBOUR_PORTAL_VAULT_KEY: Buffer.alloc(32, 7).toString('base64') };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, bookings, ada, mate] = ['owner', 'bookings', 'ada', 'mate'].map(person);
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
// A small, complete PDF with empty pages.
const pdf = (pages) => {
  const ids = Array.from({ length: pages }, (_, n) => 3 + n), parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[' + ids.map((id) => id + ' 0 R').join(' ') + ']/Count ' + pages + '>>', ...ids.map(() => '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>')];
  let out = '%PDF-1.4\n';
  const starts = parts.map((part, index) => { const start = out.length; out += (index + 1) + ' 0 obj\n' + part + '\nendobj\n'; return start; });
  return Buffer.from(out + 'xref\n0 ' + (parts.length + 1) + '\n0000000000 65535 f \n' + starts.map((start) => String(start).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<</Size ' + (parts.length + 1) + '/Root 1 0 R>>\nstartxref\n' + out.length + '\n%%EOF\n', 'latin1');
}, PDF = pdf(1);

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
put("INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES ('ada', '{\"resume.limits.aim\":95}', 1, 'owner@example.com', ?)", at(-20));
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
    put(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind, ats_missing_json, ats_detail_json) VALUES (?, ?, ?, ?, ${PDF.length}, ?, ?, 'ats-hound', ?, ?)`,
      'cv-' + id, who, id, company.replace(/\W/g, '-') + '-CV.pdf', at(offset - 1), cv, JSON.stringify(['dbt', 'Tableau']), JSON.stringify({ technical: { pct: 80, got: 8, total: 10 } }));
    put('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'cv-' + id, id);
    files.set('candidate-cvs/cv-' + id, PDF);
  }
  if (status) put('INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, cv_version_id, follow_up_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'a-' + id, id, status, notes, 'https://proof.example.com/' + id, at(offset), at(offset), day(offset), cv ? 'cv-' + id : null, followUp);
  return id;
};
const acme = role('ada', -2, 'Acme GmbH', { status: 'interview', cv: 88, notes: 'First talk on Monday', followUp: day(2) });
put('UPDATE application_cv_versions SET files_checked = 1 WHERE match_id = ?', acme); // the server opened its files and found no trace of a program
put('UPDATE matches SET eval_json = ?, fit_json = ? WHERE id = ?', JSON.stringify({ confidence: 'high', real: 'Posted 3 days ago', gaps: ['dbt'], lead: ['Power BI'], rows: [{ need: 'Owns the reports', weight: 5, fit: 'strong', proof: 'Three years of it' }] }), JSON.stringify({ score: 4, verdict: 'Good fit' }), acme);
const birch = role('ada', -5, 'Birch AG', { cv: 74 });
const cedar = role('ada', -9, 'Cedar SE', { status: 'rejected' });
const dune = role('ada', -1, 'Dune GmbH', { status: null, cv: 91 });
const elm = role('ada', -1, 'Elm GmbH', { decision: 'pending', status: null });
for (const [id, state] of [[dune, 'ready-to-apply'], [elm, 'ready-to-decide']]) put('INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, 'ada', state, at(-1), at(-1));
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
  assert.deepEqual(Object.keys(own).sort(), ['company', 'cvId', 'id', 'location', 'proofUrl', 'role', 'stage', 'timeline', 'url'],
    JSON.stringify(own));
  assert.ok(!JSON.stringify(own).includes(team.notes), 'and the note is not in another field');
  // An account that is being deleted says so in the list, and nothing waits for a decision there.
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('ada', ?)", at(-1));
  const leaving = (await call('/api/staff/progress?customer=ada', { headers: owner })).customers[0];
  assert.deepEqual([leaving.deleting, leaving.pendingReview, row.deleting, row.pendingReview], [true, 0, false, 1]);
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'ada'");
  // Where a role stands in the Apply queue. One that came while the engine was off is not in it; a CV that a person puts on it gives it a
  // place, because the team decides only there. One the queue dropped waits for nobody.
  const roleOf = async (id, who = 'ben') => (await call('/api/staff/candidates/' + who + '/progress', { headers: owner })).applications.find((item) => item.id === id);
  assert.deepEqual([(await roleOf(dune, 'ada')).queue, (await roleOf(elm, 'ada')).queue, (await roleOf(acme, 'ada')).queue], ['ready-to-apply', 'ready-to-decide', null]);
  assert.equal('queue' in own, false, 'the customer does not see it');
  const [fresh, twin] = [role('ben', -1, 'Fig Ltd', { decision: 'pending', status: null }), role('ben', -1, 'Gorse Ltd', { decision: 'pending', status: null })];
  put("INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at) VALUES (?, 'ben', 'closed', 'Duplicate of a role from 1 December', ?, ?)", twin, at(-1), at(-1));
  const waits = await roleOf(fresh);
  assert.deepEqual([waits.stage, waits.queue, waits.closedReason], ['shortlisted', null, null]);
  const dropped = await roleOf(twin);
  assert.deepEqual([dropped.stage, dropped.queue, dropped.closedReason, dropped.closedAt, dropped.timeline.at(-1).stage], ['closed', 'closed', 'Duplicate of a role from 1 December', at(-1), 'closed']);
  await call('/api/staff/matches/' + fresh + '/cv', { method: 'POST', headers: { ...owner, 'content-type': 'application/pdf', 'x-filename': 'Ben-for-Fig.pdf' }, body: PDF }, 201);
  const placed = await roleOf(fresh);
  assert.deepEqual([placed.stage, placed.queue, placed.cvFilename], ['shortlisted', 'ready-to-decide', 'Ben-for-Fig.pdf']);
  put("UPDATE matches SET review_cv_id = NULL WHERE candidate_id = 'ben'");
  for (const table of ['applydesk_queue', 'application_cv_versions']) put(`DELETE FROM ${table} WHERE candidate_id = 'ben'`);
  put("DELETE FROM matches WHERE candidate_id = 'ben'");
}
console.log('Passed one customer from the server: the same row as in the list, by id or email, also outside the first 200; the note, follow-up and last change of each application for the team only; and where each role stands in the Apply queue.');

// ---------- 2. The team fills in a customer's own details ----------
{
  const path = '/api/staff/candidates/ada/details';
  const save = (who, values, status = 200, more = {}, as = owner) => call('/api/staff/candidates/' + who + '/details', { method: 'PUT', headers: as, data: { values, channel: 'phone', note: '', ...more } }, status);
  const kept = (who, table = 'application_permissions') => JSON.parse(one(`SELECT profile_json FROM ${table} WHERE candidate_id = ?`, who).profile_json);
  // A part may stay unfinished: a call seldom brings every answer. The customer's own form asks for the whole part.
  const before = one("SELECT mode, revision FROM application_permissions WHERE candidate_id = 'ada'");
  const answer = await save('ada', { phone: '+353 87 000 0001', noticePeriod: '1-month', industries: 'Finance', answers: 'Own car: yes' }, 200, { note: 'Told us on the first call' });
  assert.deepEqual([answer.answers.phone, answer.answers.noticePeriod, answer.answers.roles, answer.complete, answer.service.mode], ['+353 87 000 0001', '1-month', 'Data Analyst', false, 'active']);
  assert.equal('industries' in answer.answers, false, 'the answer has the shape of the customer\'s own page');
  const form = kept('ada');
  assert.deepEqual([form.phone, form.noticePeriod, form.industries, form.answers, form.locations], ['+353 87 000 0001', '1-month', 'Finance', 'Own car: yes', 'Berlin']);
  assert.deepEqual({ ...one("SELECT mode, revision FROM application_permissions WHERE candidate_id = 'ada'") }, { mode: before.mode, revision: before.revision + 1 }, 'the setting stays, the form is a new version');
  assert.deepEqual({ ...one("SELECT action, channel, note, staff_email, revision FROM customer_setups WHERE candidate_id = 'ada'") },
    { action: 'profile', channel: 'phone', note: 'Told us on the first call', staff_email: 'owner@example.com', revision: null }, 'how the team got the answers stays on record');
  const told = one("SELECT actor_kind, actor_email, details FROM staff_activity WHERE action = 'Details saved' AND candidate_id = 'ada'");
  assert.deepEqual([told.actor_kind, told.actor_email, JSON.parse(told.details).answers], ['staff', 'owner@example.com', ['phone', 'noticePeriod', 'industries', 'answers']]);
  // What only the team writes is not taken from the customer's own form, and what the team wrote stays when the customer saves.
  assert.equal((await call('/api/me/details', { method: 'PUT', headers: ada, data: { values: { name: '', phone: '+353 87 000 0002' } } }, 422)).error, 'Fill in: Full name.');
  await call('/api/me/details', { method: 'PUT', headers: ada, data: { values: { industries: 'Mining', name: 'Ada Demo', phone: '+353 87 000 0002', city: 'Berlin' } } });
  assert.deepEqual([kept('ada').industries, kept('ada').phone], ['Finance', '+353 87 000 0002']);
  // The LinkedIn link: who saved it is the teammate. A link that was not changed in the form does not undo a newer one.
  await save('ada', { linkedin: 'linkedin.com/in/ada-demo', linkedinWas: '' });
  const link = () => ({ ...one("SELECT linkedin_url AS url, updated_by AS by FROM candidate_links WHERE candidate_id = 'ada'") });
  assert.deepEqual(link(), { url: 'https://www.linkedin.com/in/ada-demo', by: 'owner@example.com' });
  await save('ada', { linkedin: '', linkedinWas: '', currentTitle: 'Analyst' });
  assert.equal(link().url, 'https://www.linkedin.com/in/ada-demo');
  // Refused, with the reason, and nothing written.
  const same = JSON.stringify(kept('ada'));
  assert.match((await save('ada', { phone: '1' }, 422, { channel: '' })).error, /^Choose how the details came in/);
  assert.equal((await save('ada', {}, 422)).error, 'Send the details to save.');
  assert.equal((await save('ada', { nothing: 'known' }, 422)).error, 'Send the details to save.');
  await save('ada', { linkedin: 'https://example.com/in/ada' }, 422);
  await save('ada', { visaType: 'stamp-2', visaExpiry: 'next year' }, 422);
  assert.equal(JSON.stringify(kept('ada')), same);
  await save('ada', { phone: '+353 87 000 0009' }, 403, {}, bookings);
  assert.equal((await save('nobody', { phone: '+353 87 000 0009' }, 404)).error, 'This customer was not found.');
  assert.equal((await call(path, { headers: owner }, 405)).error, 'Use PUT to save the details.');
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('ada', ?)", at(-1));
  assert.equal((await save('ada', { phone: '+353 87 000 0009' }, 409)).error, 'This account is being deleted, so nothing is changed any more.');
  put("DELETE FROM service_deletion_requests WHERE candidate_id = 'ada'");

  // ben has no form yet: the first answers become a draft, and the last one starts applications once there is a CV.
  service('ben', 'application-support', -1, 60);
  await save('ben', { name: 'Ben Demo', phone: '+353 87 000 0003' }, 200, { channel: 'whatsapp' });
  assert.equal(one("SELECT 1 AS there FROM application_permissions WHERE candidate_id = 'ben'"), undefined);
  assert.equal(kept('ben', 'onboarding_drafts').name, 'Ben Demo');
  put("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('ben', 'ben-cv', 'Ben-CV.pdf', 42000, ?)", at(-1));
  const whole = { city: 'Cork', linkedin: 'https://www.linkedin.com/in/ben-demo', visaType: 'eu-eea-uk', authorised: 'yes', sponsorship: 'no', roles: 'Accountant', locations: 'Cork', workModes: 'Hybrid', noticePeriod: 'immediate',
    expectedPay: 40000, minimumPay: 36000, seniority: 'entry', relocate: 'no', drivingLicence: 'no', educationLevel: 'bachelor', educationSubject: 'Accounting', educationSchool: 'Example College', educationYear: 2025,
    experience: 'One year in audit', facts: 'Closed 40 files', skills: 'Excel, SQL', diversity: 'prefer-not', mail: 'each' };
  sent.length = 0;
  const { roles, ...rest } = whole;
  assert.deepEqual((await save('ben', rest)).items.filter((item) => item.required && item.status !== 'done').map((item) => item.key), ['roles'], 'one answer is still missing');
  assert.equal(one("SELECT 1 AS there FROM application_permissions WHERE candidate_id = 'ben'"), undefined, 'so nothing has started');
  const on = await save('ben', { roles, linkedin: 'https://www.linkedin.com/in/ben-new', linkedinWas: whole.linkedin }, 200, { note: 'The last answer' });
  assert.deepEqual([on.service.mode, on.service.revision, on.complete], ['active', 1, true]);
  assert.equal(one("SELECT 1 AS there FROM onboarding_drafts WHERE candidate_id = 'ben'"), undefined, 'the draft went into the form');
  assert.equal(one("SELECT COUNT(*) AS n FROM customer_setups WHERE candidate_id = 'ben'").n, 3);
  assert.deepEqual(sent.map((mail) => mail.to), ['ben@example.com'], 'the customer is told that applications are on');
  assert.deepEqual({ ...one("SELECT linkedin_url AS url, updated_by AS by FROM candidate_links WHERE candidate_id = 'ben'") }, { url: 'https://www.linkedin.com/in/ben-new', by: 'owner@example.com' }, 'who wrote the link, also with the last answer');
}
console.log("Passed the team's own save of a customer's details: in parts, with the channel and the teammate on record, the same rules as the customer's form, and applications start with the last answer.");

// ---------- In a real Chrome ----------
put("INSERT INTO booking_access (email, enabled, updated_at, role, granted_by) VALUES ('mate@example.com', 1, ?, 'admin', 'owner@example.com')", at(-9));
const browser = await openBrowser('customer window', { worker, env, people: { owner, mate, bookings, ada } });
if (!browser) { console.log('No Chrome here: the window was not clicked through.'); process.exit(0); }
try {
  const STEPS = '.cd-ws figure[aria-labelledby="ch-customer"]'; // the graph From found to offer
const card = (id) => '[data-customer="' + id + '"]';
  const loaded = `document.querySelector('.cd-ws[open]') && !/Loading/.test(document.querySelector('.cd-ws').innerText)`;
  const texts = (page, css) => page.run(`[...document.querySelectorAll(${JSON.stringify(css)})].filter((node) => node.checkVisibility()).map((node) => node.innerText.replace(/\\s+/g, ' ').trim())`);
  const tab = async (page, name) => { await page.click('.cd-ws-tabs button', name); await page.until(loaded, 'the tab ' + name); };
  // The address changes a moment after the window: wait for it.
  const place = (page, hash) => page.until('location.hash === ' + JSON.stringify(hash), 'the address ' + hash);
  const now = (query, ...args) => ({ ...one(query, ...args) });
  // Answers a drop-down that can be searched (dist/staff-pick.js) as a person does: opens it, types, presses Enter. css: what holds it.
  const OPEN = '.pick-pop:popover-open';
  const choose = async (page, css, ...values) => {
    await page.click(css + ' .pick-open');
    for (const value of values) {
      await page.type(OPEN + ' .pick-find', value);
      await page.sees(OPEN + ' .pick-line.is-at', value);
      await page.press('Enter');
    }
    if (await page.run(`Boolean(document.querySelector('${OPEN}'))`)) await page.press('Escape');
    await page.gone(OPEN);
  };
  const holder = (name) => '.cd-ws .pick:has([name="' + name + '"])';
  // The words on a part of glass that cannot be read (under 4.5:1) when black or white lies behind it, in light and in dark, as Chrome paints
  // them: the tokens are compared in check-dashboard-look.mjs, and this sees which colour a word really has.
  const pale = async (page, css) => {
    const found = [];
    for (const theme of ['light', 'dark']) {
      await page.run(`document.documentElement.dataset.theme = '${theme}'`);
      found.push(...await page.run(`(() => {
        const glass = document.querySelector(${JSON.stringify(css)});
        const dot = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
        const read = (colour) => { dot.clearRect(0, 0, 1, 1); dot.fillStyle = colour; dot.fillRect(0, 0, 1, 1); return [...dot.getImageData(0, 0, 1, 1).data]; };
        const over = (top, under) => under.map((part, at) => (top[at] * top[3] + part * (255 - top[3])) / 255);
        const light = (rgb) => rgb.map((part) => part / 255).map((part) => (part <= .03928 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)).reduce((sum, part, at) => sum + part * [.2126, .7152, .0722][at], 0);
        const seen = [];
        for (const words = document.createTreeWalker(glass, NodeFilter.SHOW_TEXT); words.nextNode();) {
          const text = words.currentNode.data.trim(), holder = words.currentNode.parentElement;
          if (!text || !holder.checkVisibility()) continue;
          const under = [];
          for (let part = holder; ; part = part.parentElement) { under.unshift(read(getComputedStyle(part).backgroundColor)); if (part === glass) break; }
          for (const behind of [[0, 0, 0], [255, 255, 255]]) {
            const ground = under.reduce((below, part) => over(part, below), behind);
            const [low, high] = [light(ground), light(over(read(getComputedStyle(holder).color), ground))].sort((a, b) => a - b);
            if ((high + .05) / (low + .05) < 4.5) seen.push('${theme}: ' + text + ' ' + ((high + .05) / (low + .05)).toFixed(2));
          }
        }
        return seen;
      })()`));
    }
    await page.run('delete document.documentElement.dataset.theme');
    return found;
  };

  // ---------- 3. The Details tab asks what the customer's own page asks, in the same words ----------
  {
    // The name, the label, the kind of box and the choices of every answer in a form.
    const read = (page, css) => page.run(`Object.fromEntries([...document.querySelectorAll(${JSON.stringify(css)})].filter((field) => field.name).map((field) => {
      const label = field.labels[0];
      return [field.name, [[...label.childNodes].find((node) => node.nodeType === 3 && node.data.trim()).data.trim(), field.tagName, field.maxLength > 0 ? field.maxLength : null, field.options ? [...field.options].map((item) => item.value + '=' + item.text) : field.type]];
    }))`);
    const own = await browser.open('ada', '/dashboard#profile');
    await own.until(`document.querySelector('[name="visaType"]')`, "the customer's page");
    // The choice of emails stands beside the form there, in the row of settings.
    const theirs = await read(own, ':is(#profile form, .cp-set-row) :is(input, select, textarea):not([type="file"], [type="checkbox"], [type="hidden"])');
    await own.close();
    const page = await browser.open('owner', '/staff#customers?customer=ada&tab=details');
    await page.until(loaded, "ada's details");
    const groups = ['Contact', 'Right to work', 'Other countries', 'Job wanted', 'Experience and education', 'More answers', 'Only for our team', 'Email addresses'];
    // One after the other: the form of a group moves the groups below it.
    for (const [n, name] of groups.entries()) {
      await page.click('.cd-ws .cd-fold > summary', name);
      await page.until(`document.querySelectorAll('.cd-ws .cd-form').length === ${n + 1}`, name + ' open');
    }
    const ours = await read(page, '.cd-ws .cd-form :is(input, select, textarea)');
    const teamOnly = ['industries', 'commute', 'employmentTypes', 'programmeTypes', 'availability', 'answers'];
    assert.deepEqual(Object.keys(ours).filter((name) => !(name in theirs)).sort(), [...teamOnly].sort(), 'what only the team writes down');
    assert.deepEqual(Object.keys(theirs).filter((name) => !(name in ours)), [], 'every answer of the customer can be filled in by the team');
    for (const name of Object.keys(theirs)) assert.deepEqual(ours[name], theirs[name], name + ': the same label, box and choices');
    assert.ok(Object.keys(theirs).length >= 27, Object.keys(theirs).length + ' answers compared');
    // A further country, written down by the team: it stands on the customer's own page at once.
    await page.click('.cd-ws .cd-form button', 'Add a country'); await page.pick('.cd-ws .land-row [data-key="country"]', 'GB'); await page.sees('.cd-ws .land-row label', 'Expected salary (GBP per year)');
    await page.type('.cd-ws .land-row [data-key="locations"]', 'London'); await page.pick('.cd-ws .land-row [data-key="visaType"]', 'none'); await page.pick('.cd-ws .land-row [data-key="sponsorship"]', 'needs');
    await page.run(`document.querySelector('.cd-ws .land-row').closest('form').requestSubmit(); 1`); await page.sees('.cd-ws-status', 'Other countries saved. The customer sees it on their dashboard');
    const theirMore = await browser.open('ada', '/dashboard#profile'); await theirMore.until(`document.querySelector('#your-countries .cp-fold-now')?.textContent === 'United Kingdom'`, 'the country on their own page'); await theirMore.close();
    assert.deepEqual(page.problems, []);
    await page.close();
    console.log('Passed the Details tab against the customer\'s own page: ' + Object.keys(theirs).length + ' answers with the same names, labels, boxes and choices.');
  }

  const page = await browser.open('owner', '/staff#customers');
  // Since 26 Dec 2026 the page opens with the dashboard of all of them (check-customer-board.mjs). The view chosen here is remembered.
  await page.sees('#cd-board .cb-table', 'Ada Demo');
  await page.click('#cd-view-cards');
  await page.sees('#cd-cards ' + card('ada'));

  // ---------- 4. The page: totals, one line to find and sort, cards, the table, other accounts ----------
  {
    assert.deepEqual(await texts(page, '#cd-kpis .cd-kpi-label'), ['Paying customers', 'Something to do', 'Applied this week', 'Roles to decide', 'Interviews · offers', 'Ending in 14 days']);
    assert.deepEqual(await page.run(`[...document.querySelectorAll('#cd-cards [data-customer]')].map((item) => item.dataset.customer).sort()`), ['ada', 'ben'], 'only paying customers at first');
    assert.deepEqual(await texts(page, card('ada') + ' .cd-stat'), ['1 to decide', '3 applied', '1 interview', '0 offers', '84 ATS Hound']);
    // The services in a drop-down, the soonest end first; Escape closes it and nothing else opened.
    await page.click(card('ada') + ' .cd-drop', '2 services');
    assert.deepEqual(await texts(page, '.cd-pop:popover-open li'), ['LinkedIn Profile Optimisation 5 days left · to 28 Dec 2026', 'Application Support 40 days left · to 1 Feb 2027']);
    assert.deepEqual(await pale(page, '.cd-pop:popover-open'), [], 'every word of the menu can be read');
    await page.press('Escape');
    await page.gone('.cd-pop');
    await page.gone('.cd-ws');
    // The customer's dashboard and the jobs are one press away.
    assert.equal(await page.run(`document.querySelector('${card('ada')} a[target="_blank"]').getAttribute('href')`), '/dashboard?customer=ada');
    await page.click(card('ada') + ' .button', 'Jobs applied (3)');
    await page.sees('.cd-ws .cd-role', 'Acme GmbH');
    await page.press('Escape');
    await page.gone('.cd-ws');
    // What the list shows, its filters, the table.
    await page.click('.cd-kpi', 'Roles to decide');
    await page.until(`document.querySelectorAll('#cd-cards [data-customer]').length === 1`, 'only ada has a role to decide');
    assert.equal(await page.run(`document.querySelector('#cd-show').value`), 'review');
    await page.click('#cd-clear');
    await page.click('#cd-filters-open');
    await page.pick('#cd-service', 'linkedin');
    await page.until(`document.querySelectorAll('#cd-cards [data-customer]').length === 1 && document.querySelector('#cd-filters-count').textContent === '1'`, 'one customer has LinkedIn work');
    await page.press('Escape');
    await page.click('#cd-clear');
    await page.click('#cd-view-table');
    assert.deepEqual(await texts(page, '.cd-table thead th'), ['Customer', 'Status', 'Lead', 'Services', 'This week', 'To decide', 'Applied', 'Interviews · offers', 'CV score', '']);
    await page.click('tr' + card('ada') + ' button', '1');
    await page.sees('.cd-ws .cd-role', 'Elm GmbH');
    await place(page, '#customers?customer=ada&tab=jobs');
    await page.click('.cd-ws-close');
    await page.gone('.cd-ws');
    await page.click('#cd-view-cards');
    // 233 accounts, 200 in the list: a search also finds the others, and a name opens the same window.
    await page.pick('#cd-show', 'all');
    await page.sees('#cd-count', '200 accounts of 233');
    await page.type('#cd-search', 'old@');
    await page.click('#cd-others button', 'old@example.com');
    await page.sees('.cd-ws h2', 'old@example.com');
    await page.press('Escape');
    await page.gone('.cd-ws');
    await page.click('#cd-clear');
    // Paid services of everybody: closed, and nothing asked, until somebody opens it.
    assert.equal(page.requests.some((item) => item.includes('/service-access')), false);
    await page.click('#service-access > summary');
    await page.sees('#service-access-rows', 'LinkedIn Profile Optimisation');
    await page.pick('#service-access-view', 'expired');
    await page.sees('#service-access-rows', 'CV Rewrite');
    await page.click('#service-access-rows button', 'Ada Demo');
    await page.sees('.cd-ws [role="tab"][aria-selected="true"]', 'Services');
    await page.press('Escape');
    await page.gone('.cd-ws');
    await page.click('#service-access > summary');
    assert.deepEqual(page.problems, []);
    console.log('Passed the Customers page: totals, cards with their services in a drop-down, filters, the table, accounts outside the list, and the paid services of everybody.');
  }

  // ---------- 5. The window: opening, the keyboard, its address, two customers in a row ----------
  {
    await page.click(card('ada') + ' .cd-name');
    await page.until(loaded, "ada's window");
    assert.deepEqual(await texts(page, '.cd-ws [role="tab"]'), ['Overview', 'Pipeline', 'Timeline', 'Details', 'Services', 'CVs', 'Emails & reports', 'Account']);
    await place(page, '#customers?customer=ada&tab=overview');
    assert.equal(await page.run('document.activeElement.textContent'), 'Overview');
    await page.press('ArrowRight');
    await page.press('ArrowRight');
    await page.press('ArrowRight');
    await page.sees('.cd-ws [aria-selected="true"]', 'Details');
    await page.press('ArrowLeft');
    await page.press('ArrowLeft');
    await page.press('ArrowLeft');
    await page.press('ArrowLeft');
    await page.sees('.cd-ws [aria-selected="true"]', 'Account');
    await page.press('Escape');
    await page.gone('.cd-ws');
    await place(page, '#customers');
    assert.equal(await page.run('document.activeElement.className.includes("cd-name")'), true, 'the focus is back where it was');
    // Closed and opened again in one breath, on somebody else: the second one is not emptied by the first one's end.
    await page.click(card('ada') + ' .cd-name');
    await page.until(loaded, 'ada again');
    await page.run(`document.querySelector('.cd-ws').close(); dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ben', tab: 'services' } }))`);
    await page.until(loaded + ` && document.querySelector('.cd-ws h2').textContent === 'Ben Demo'`, "ben's window");
    await page.sees('.cd-ws .cd-fold', 'Application Support');
    await place(page, '#customers?customer=ben&tab=services');
    await page.press('Escape');
    await page.gone('.cd-ws');
    await place(page, '#customers');
    // From another screen, by email: the screen under it stays, and so does its address.
    await page.goto('/staff#tasks');
    await page.sees('#tasks');
    await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { email: 'ADA@example.com' } }))`);
    await page.sees('.cd-ws h2', 'Ada Demo');
    await page.press('Escape');
    await page.gone('.cd-ws');
    await place(page, '#tasks');
    assert.equal(await page.run(`document.querySelector('#tasks').classList.contains('is-active')`), true);
    // An address with a role in it, as the customer's dashboard and the Apply queue link to; then a link to another screen closes the window.
    await page.goto('/staff#customers?customer=ada&tab=jobs&job=a-' + acme);
    await page.sees('.cd-ws .cd-role.is-focus[open]', 'Acme GmbH');
    // Its name stands under the tabs, however long the opened role is: the tabs cover what is behind them.
    await page.until(`(() => { const tabs = document.querySelector('.cd-ws-tabs').getBoundingClientRect().bottom, name = document.querySelector('.cd-role.is-focus summary').getBoundingClientRect().top;
      return document.querySelector('.cd-role.is-focus .st-role') && name >= tabs && name < tabs + 60; })()`, 'the name of the role under the tabs');
    await page.run(`location.hash = '#tasks'`);
    await page.gone('.cd-ws');
    await place(page, '#tasks');
    // Nobody with that name: the reason, and a way out.
    await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'nobody' } }))`);
    await page.sees('.cd-ws [role="alert"]', 'This customer was not found.');
    await page.click('.cd-ws-close');
    await page.gone('.cd-ws');
    // All of its answers are here before their red lines are taken out: one may be slower than the window is closed.
    await page.quiet();
    page.problems.splice(0, page.problems.length, ...page.problems.filter((item) => !/[/=]nobody\b/.test(item)));
    await page.goto('/staff#customers');
    await page.sees('#cd-cards ' + card('ada'));
    assert.deepEqual(page.problems, []);
    console.log('Passed the window: from a name, an address and another screen, with the keyboard, two customers in a row, and back to where it was opened.');
  }

  // ---------- A colleague changes something while the window is open (dist/live.js) ----------
  {
    const status = (to) => put('UPDATE applications SET status = ? WHERE id = ?', to, 'a-' + acme);
    const news = `dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: 'ada', live: true } }))`;
    const said = () => page.run(`document.querySelector('.cd-ws-status').textContent`);
    const settle = () => page.run('new Promise((done) => setTimeout(done, 600))');
    await page.click(card('ada') + ' .button', 'Jobs applied (3)');
    await page.sees('.cd-ws .cd-role', 'Interview');
    // Nobody touched the tab: it shows the change by itself, and the keyboard stays on the button it was on.
    await page.run(`document.querySelector('.cd-ws-close').focus()`);
    status('offer');
    await page.run(news);
    await page.sees('.cd-ws .cd-role', 'Offer');
    assert.deepEqual([await page.run(`document.activeElement.className.includes('cd-ws-close')`), await said()], [true, '']);
    // Somebody typed in it: it stays, and a line offers what is new.
    await page.type('.cd-ws-body input[type="search"]', 'acme');
    status('interview');
    await page.run(news);
    await page.sees('.cd-ws-status', 'Something changed here meanwhile.');
    assert.deepEqual(await page.run(`[document.querySelector('.cd-ws-body input[type="search"]').value, document.querySelector('.cd-ws .cd-role').innerText.includes('Offer')]`), ['acme', true]);
    await page.click('.cd-ws-status button', 'Show it');
    await page.sees('.cd-ws .cd-role', 'Interview');
    assert.equal(await said(), '');
    // The server is away for a moment: the change is shown when it is heard again.
    status('offer');
    await page.run(`globalThis.real = fetch; globalThis.fetch = async () => new Response('{}', { status: 500 })`);
    await page.run(news);
    await settle();
    await page.run(`globalThis.fetch = real; dispatchEvent(new Event('gh:live'))`);
    await page.sees('.cd-ws .cd-role', 'Offer');
    status('interview');
    await page.run(news);
    await page.sees('.cd-ws .cd-role', 'Interview');
    // News that changes nothing in this tab says nothing, and an open list of the head stays open.
    await page.type('.cd-ws-body input[type="search"]', 'acme');
    await page.click('.cd-ws-side .cd-drop', '2 services');
    await page.run(news);
    await settle();
    assert.deepEqual([await said(), await page.run(`Boolean(document.querySelector('.cd-ws-side [popover]:popover-open'))`)], ['', true]);
    await page.press('Escape');
    await page.click('.cd-ws-close');
    await page.gone('.cd-ws');
    assert.deepEqual(page.problems, []);
    console.log('Passed a change by a colleague: the open tab shows it, or offers it when somebody is at work in it.');
  }

  // ---------- 6. Overview: the goal, the way from CV to offer, the engine ----------
  {
    sql.prepare(`INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, found, built, avg_ats, errors_json)
      VALUES ('run-ada', 'ada', 'agent', ?1, ?1, 7, 2, 88, '["The job page of Acme did not load.","No letter for Birch."]')`).run(new Date().toISOString());
    await page.click(card('ada') + ' .cd-name');
    await page.until(loaded, "ada's window");
    // An answer is a message of the employer, as on Overview and in the Pipeline: a role that is only set to Unsuccessful is none (26 Dec 2026).
    // Since 24 Dec 2026 the row holds the CVs only. The way of the roles is a graph below it: each bar opens the roles it counts, and what is at zero is no button.
    assert.deepEqual(await texts(page, '.cd-path li'), ['Not started CV rewrite', '3 Tailored CVs', '84 ATS Hound, average']);
    assert.deepEqual(await texts(page, STEPS + ' .ch-plot li'), ['Found 5', 'Chosen 4 80%', 'Applied 3 60%', 'Answered 1 20%', 'Interviews 1 20%', 'Offers 0']);
    assert.equal(await page.run(`document.querySelectorAll('${STEPS} .ch-plot button').length`), 5);
    // What went wrong in the last run was saved and shown nowhere, while the task about it sent the owner here (24 Dec 2026).
    await page.click('.cd-ws .cd-fold summary', 'Problems in the last run');
    await page.sees('.cd-ws .cd-fold .cd-needs li', 'No letter for Birch.');
    // The goal and the daily limit have one place, the settings of the tool (Control): the button opens their sheet in place of the window.
    assert.equal(await page.run("document.querySelectorAll('.cd-ws input[name=\"weeklyGoal\"], .cd-ws input[name=\"dailyCap\"]').length"), 0);
    await page.click('.cd-ws button', 'Set a weekly goal');
    await page.gone('.cd-ws[open]');
    await page.sees('.d-sheet .cd-seg [aria-pressed="true"]', 'Rhythm');
    await page.run(`(() => { const list = document.querySelector('.es-row[data-setting="goal"] select'); list.value = 'other'; list.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.type('.es-row[data-setting="goal"] input', '6');
    browser.late('owner', 'GET /api/staff/progress', 900); // the window opens with the line of the list, which is still being read again
    await page.press('Tab');
    await page.sees('.d-sheet .cd-said', 'Saved.');
    await page.press('Escape');
    await page.click(card('ada') + ' .cd-name');
    await page.sees('.cd-ws .cb-goal', '1 of 6');
    browser.late('owner', 'GET /api/staff/progress');
    assert.equal(one("SELECT weekly_goal FROM candidate_search_preferences WHERE candidate_id = 'ada'").weekly_goal, 6);
    await page.until(`document.querySelector('${card('ada')} .cd-week strong').textContent === '1 of 6 applied'`, 'the card behind the window');
    // An account without a name says so instead of the address twice. A customer who is being deleted is not "without a service yet".
    const old = async (service, more) => {
      await page.press('Escape');
      await page.gone('.cd-ws');
      await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'old' } }))`);
      await page.sees('.cd-ws h2', 'old@example.com');
      await page.sees('.cd-ws .cd-cv-list', service);
      assert.equal(await page.text('.cd-ws .cd-cv-list'), service + ' ' + more);
    };
    await old('No paid service yet', 'Nothing is done for this customer until an owner gives one. Services');
    assert.equal(await page.text('.cd-ws-who > p'), 'No name yet Copy email');
    put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('old', ?)", at(-1));
    await old('This account is being deleted', 'Nothing more is done for this customer.');
    put("DELETE FROM service_deletion_requests WHERE candidate_id = 'old'");
    await page.press('Escape');
    await page.gone('.cd-ws');
    await page.click(card('ada') + ' .cd-name');
    await page.until(loaded, 'ada after the others');
    // The LinkedIn link, and the work behind a number.
    await page.click('.cd-ws .cd-li button', 'Change');
    await page.type('.cd-ws .gh-li-form input', 'linkedin.com/in/ada-new');
    await page.click('.cd-ws .gh-li-form button', 'Save');
    await page.sees('.cd-ws-status', 'LinkedIn link saved.');
    assert.equal(one("SELECT linkedin_url AS url FROM candidate_links WHERE candidate_id = 'ada'").url, 'https://www.linkedin.com/in/ada-new');
    await page.click(STEPS + ' .ch-plot li:nth-child(5) button');
    await page.sees('.cd-ws .cd-role', 'Acme GmbH');
    await page.gone('.cd-ws .cd-role', 'Birch AG');
    assert.deepEqual(page.problems, []);
    console.log('Passed Overview: the weekly goal, the LinkedIn link and the numbers that open the jobs behind them.');
  }

  // ---------- 7. Pipeline: everything about a role, and the team's work on it ----------
  {
    // Ada's own goal is higher than the usual one: the row and the ring of the CV say the same about one score.
    await tab(page, 'Pipeline');
    await page.sees('.cd-roles', 'ATS Hound 88 · Below the goal');
    assert.deepEqual(await page.run(`[...document.querySelector('.cd-ws-tools select').options].map((item) => item.text)`), ['Applied (3)', 'Waiting for the team (1)', 'Approved, not sent (1)', 'Chosen by the team (4)', 'Waiting for a reply (1)', 'Employer replied (1)', 'At an interview now (1)', 'Interviews (1)', 'Unsuccessful (1)', 'All roles (5)']);
    await page.click('.cd-role summary', 'Acme GmbH');
    await page.sees('.cd-role[open]', 'Acme-GmbH-CV.pdf');
    const all = await page.text('.cd-role[open]');
    // The CV and its score are the CV panel's (dist/staff-cv-panel.js): its parts, the words it lacks, and no zero for what was never measured.
    for (const words of ['Acme-GmbH-CV.pdf', 'ATS Hound 88', 'Below the goal · ATS Hound Goal 95, lowest 85', 'Technical skills 8 of 10', 'In the advert, not in this CV dbt Tableau', 'File checked: no traces of tools', 'already applied for. What was sent stays as it is.', 'First talk on Monday', 'Job advert', 'Proof of sending', 'Your interview', 'jobs@acme.example']) assert.ok(all.includes(words), words + ' in ' + all);
    assert.ok(!/Abilities|Other words|Improve CV/.test(all), all);
    await page.until(`document.querySelectorAll('.cd-role[open] .cvp canvas').length === 1`, 'the page of the CV');
    await page.click('.cd-role[open] .button', 'Change');
    await page.gone('.cd-role-form [name="offerUntil"]');
    await page.pick('.cd-role-form [name="status"]', 'offer');
    // An offer has its last day to answer and what they offer: on the role, and the day as a task (25 Dec 2026).
    await page.pick('.cd-role-form [name="offerUntil"]', day(9));
    await page.type('.cd-role-form [name="offerTerms"]', 'Two days at home');
    await page.type('.cd-role-form [name="note"]', 'They made an offer');
    await page.click('.cd-role-form button', 'Save');
    await page.sees('.cd-ws-status', 'Application for Data Analyst saved.');
    assert.deepEqual(now('SELECT status, notes FROM applications WHERE id = ?', 'a-' + acme), { status: 'offer', notes: 'They made an offer' });
    assert.deepEqual(now('SELECT status, due_on FROM staff_tasks WHERE id = ?', 'offer-a-' + acme), { status: 'todo', due_on: day(9) });
    await page.sees('.cd-role[open]', 'Two days at home');
    await page.sees('.cd-role[open] summary', 'Offer');
    // Why it was chosen, what happened with it, and the notes: every one stays, and one can be taken away again (25 Dec 2026).
    await page.sees('.cd-role[open] .st-role', 'Owns the reports (yes): Three years of it');
    assert.match(await page.text('.cd-role[open] .st-role'), /Missing dbt.*Put first Power BI.*Sure: high/);
    await page.sees('.cd-role[open] .st-role .tl li', 'They made an offer');
    await page.click('.cd-role[open] .st-role button', 'Add a note');
    await page.type('.cd-role[open] .st-role [name="note"]', 'Ask for the start day.');
    await page.click('.cd-role[open] .st-role button', 'Save the note');
    await page.sees('.cd-role[open] .st-role .cd-said', 'Note saved.');
    await page.sees('.cd-role[open] [data-note]', 'Ask for the start day.');
    await page.sees('.cd-role[open] .st-role .tl li', 'They made an offer');
    await page.click('.cd-role[open] .st-role button[aria-label="Take away the note Ask for the start day."]');
    await page.sees('.cd-role[open] .st-role .cd-said', 'Note taken away.');
    await page.sees('.cd-role[open] [data-note]', 'They made an offer');
    assert.deepEqual(page.dialogs.splice(0), ['confirm']);
    await page.until(`document.querySelector('${card('ada')}').innerText.replace(/\\s+/g, ' ').includes('1 offer')`, 'the offer on the card');
    // An employer's email is written down, and an owner can take it out again.
    await page.click('.cd-role[open] .button', 'Add an employer email');
    await page.pick('.cd-role-form [name="category"]', 'offer');
    await page.pick('.cd-role-form [name="receivedOn"]', day(-1));
    await page.type('.cd-role-form [name="subject"]', 'Our offer to you');
    await page.click('.cd-role-form button', 'Add');
    await page.sees('.cd-role[open] .cd-role-mail', 'Our offer to you');
    await page.click('.cd-role-mail button[aria-label="Delete the email Our offer to you"]');
    await page.gone('.cd-role[open] .cd-role-mail', 'Our offer to you');
    assert.deepEqual([page.dialogs, one("SELECT COUNT(*) AS n FROM application_updates WHERE subject = 'Our offer to you'").n], [['confirm'], 0]);
    // The interview is written on the message that announced it, with the clock of the employer, and the role says it (25 Dec 2026).
    const meeting = () => JSON.parse(one("SELECT meeting_json AS text FROM application_updates WHERE id = 'u1'").text);
    await page.click('.cd-role-mail button', 'Add the interview');
    await page.pick('.cd-role-form [name="interviewDay"]', day(5));
    // A day without its time is asked for before anything is sent.
    await page.click('.cd-role-form button', 'Save the interview');
    await page.until(`document.activeElement?.name === 'interviewTime'`, 'the time that is missing');
    assert.equal(meeting(), null);
    await page.pick('.cd-role-form [name="interviewTime"]', '14:30');
    await choose(page, '.cd-role-form .pick:has([name="interviewZone"])', 'America/New York');
    await choose(page, '.cd-role-form .pick:has([name="interviewFormat"])', 'Video call');
    await page.pick('.cd-role-form [name="interviewMinutes"]', '45');
    await page.click('.cd-role-form button', 'Save the interview');
    await page.sees('.cd-ws-status', 'Interview saved. The customer sees it on their page.');
    await page.sees('.cd-role[open] .cd-facts', '14:30 (America/New York) · 45 min · Video call');
    assert.deepEqual([meeting().timeZone, meeting().state, Date.parse(meeting().end) - Date.parse(meeting().start)], ['America/New_York', 'confirmed', 45 * 60000]);
    // Corrected: the boxes hold what was saved. A teammate was faster: their words stay and the form says so.
    await page.click('.cd-role-mail button', 'Correct the interview');
    assert.deepEqual(await page.run(`['Day', 'Time', 'Zone', 'Minutes', 'Format'].map((name) => document.querySelector('.cd-role-form [name="interview' + name + '"]').value)`), [day(5), '14:30', 'America/New_York', '45', 'Video call']);
    const theirs = JSON.stringify({ ...meeting(), location: 'Room 4' });
    put("UPDATE application_updates SET meeting_json = ? WHERE id = 'u1'", theirs);
    await page.pick('.cd-role-form [name="interviewTime"]', '15:00');
    await page.click('.cd-role-form button', 'Save the interview');
    await page.sees('.cd-role-form .cd-said', 'A teammate just changed this interview.');
    assert.equal(meeting().location, 'Room 4');
    page.problems.splice(0, page.problems.length, ...page.problems.filter((item) => !/409/.test(item)));
    await page.click('.cd-role-form button', 'Cancel');
    await tab(page, 'Overview');
    await page.press('Escape');
    await page.gone('.cd-ws');
    await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ada', tab: 'jobs', job: '${acme}' } }))`);
    await page.sees('.cd-role[open] .cd-facts', 'Room 4');
    await page.click('.cd-role-mail button', 'Correct the interview');
    await page.pick('.cd-role-form [name="interviewState"]', 'cancelled');
    assert.equal(await page.run(`document.querySelector('.cd-role-form [name="interviewDay"]').offsetParent`), null, 'a cancelled interview needs no boxes');
    await page.click('.cd-role-form button', 'Save the interview');
    await page.sees('.cd-role[open] .cd-facts', 'Cancelled: ');
    await page.click('.cd-role-mail button', 'Correct the interview');
    await page.click('.cd-role-form button', 'Take it off this message');
    await page.sees('.cd-ws-status', 'This message has no interview any more.');
    assert.equal(meeting(), null);
    // Known from the older mailbox reader alone: its message is not changed, so the correction is written down as a new one.
    put("INSERT OR IGNORE INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at) VALUES (?, 'ada', 'acme-old', '{}', 'submitted', '', 1, ?)", acme, at(0));
    put("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject, meeting_json) VALUES (?, 'old-mail', 'interview', ?, 'Invite', ?)", acme, at(-1),
      JSON.stringify({ start: day(6) + 'T10:00:00.000Z', end: day(6) + 'T10:30:00.000Z', timeZone: 'UTC', location: 'Main office' }));
    await page.press('Escape');
    await page.gone('.cd-ws');
    await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ada', tab: 'jobs', job: '${acme}' } }))`);
    await page.click('.cd-role[open] .cd-role-mail > .cd-ws-actions button', 'Correct the interview');
    assert.equal(await page.run(`document.querySelector('.cd-role-form [name="interviewPlace"]').value`), 'Main office');
    await page.pick('.cd-role-form [name="interviewTime"]', '11:15');
    await page.pick('.cd-role-form [name="subject"]', 'They called');
    await page.pick('.cd-role-form [name="receivedOn"]', day(0));
    await page.click('.cd-role-form button', 'Add');
    await page.sees('.cd-role[open] .cd-role-mail', 'Interview time changed');
    await page.sees('.cd-role[open] .cd-facts', '11:15 (UTC) · 30 min · Main office');
    assert.equal(one("SELECT COUNT(*) AS n FROM job_mail_events WHERE provider_id = 'old-mail' AND meeting_json LIKE '%10:00%'").n, 1);
    put("DELETE FROM job_mail_events WHERE provider_id = 'old-mail'");
    put("DELETE FROM application_updates WHERE subject = 'They called'");
    put("DELETE FROM delegated_work WHERE vacancy_key = 'acme-old'");
    await page.press('Escape');
    await page.gone('.cd-ws');
    await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ada', tab: 'jobs', job: '${acme}' } }))`);
    await page.sees('.cd-role[open]', 'Acme-GmbH-CV.pdf');
    // An approved role: another CV on it, then recorded as sent with that CV.
    await page.pick('.cd-ws-tools select', 'approved');
    await page.click('.cd-role summary', 'Dune GmbH');
    await page.click('.cd-role[open] .button', 'Put another CV on it');
    await page.upload('.cd-role-form input[type="file"]', 'Ada-for-Dune.pdf', PDF);
    await page.click('.cd-role-form button', 'Put it on this role');
    // A new CV takes the approval back. The role stays in sight, says so, and leads to the decision.
    await page.sees('.cd-ws-status', 'CV saved on Data Analyst. The role waits for a decision again, with the new CV.');
    await page.sees('.cd-role[open]', 'Ada-for-Dune.pdf');
    await page.sees('.cd-role[open] summary', 'Waiting for the team');
    await page.sees('.cd-role[open] .cd-role-body', 'Ready to decide');
    assert.equal(await page.run(`document.querySelector('.cd-role[open] a.button[href^="#"]').getAttribute('href')`), '#apply-queue?match=' + dune);
    // Escape closes the form of "Improve CV" and nothing else: the window with the role stays, and the keyboard is back on the button.
    await page.click('.cd-role[open] .cvp .button', 'Improve CV');
    await page.until(`document.activeElement?.name === 'note'`, 'the keyboard in the note');
    await page.press('Escape');
    await page.gone('.cvp-place form');
    assert.deepEqual(await page.run(`[document.querySelector('.cd-ws').open, document.activeElement.textContent, document.activeElement.getAttribute('aria-expanded')]`), [true, 'Improve CV', 'false']);
    // While a new CV is written, other news of this customer leaves the panel as it is: somebody reads or compares in it. The answer brings the button back.
    await page.click('.cd-role[open] .cvp .button', 'Improve CV');
    await page.click('.cvp-place form button[type="submit"]');
    await page.sees('.cd-role[open] .cvp', 'Asked just now.');
    await page.quiet();
    await page.run(`document.querySelector('.cd-role[open] .cvp-body').dataset.kept = ''`);
    const news = () => page.run(`dispatchEvent(new CustomEvent('gh:customer-changed', { detail: { id: 'ada', live: true } }))`);
    await news();
    await page.quiet();
    assert.equal(await page.run(`document.querySelectorAll('.cd-role[open] .cvp-body[data-kept]').length`), 1, 'the panel was drawn again without anything new in it');
    put("UPDATE engine_orders SET state = 'failed', message = 'x', done_at = ? WHERE match_id = ?", new Date().toISOString(), dune);
    await news();
    await page.sees('.cd-role[open] .cvp .button', 'Improve CV');
    await call('/api/staff/apply-queue/' + dune + '/decide', { method: 'POST', headers: owner, data: { decision: 'approve' } });
    await news();
    await page.quiet();
    await tab(page, 'Overview');
    await page.click(STEPS + ' .ch-plot li:nth-child(1) button');
    await page.pick('.cd-ws-tools select', 'approved');
    await page.click('.cd-role summary', 'Dune GmbH');
    await page.click('.cd-role[open] .button', 'Record as sent');
    await page.pick('.cd-role-form [name="submittedOn"]', day(0));
    await page.click('.cd-role-form button', 'Record as sent');
    await page.sees('.cd-ws-status', 'Data Analyst at Dune GmbH recorded as sent.');
    assert.deepEqual(now('SELECT a.status, a.submitted_on, v.filename FROM applications a JOIN application_cv_versions v ON v.id = a.cv_version_id WHERE a.match_id = ?', dune), { status: 'submitted', submitted_on: day(0), filename: 'Ada-for-Dune.pdf' });
    // A role that waits links to the queue where the team decides. A new job is added here and opens at once.
    await page.pick('.cd-ws-tools select', 'waiting');
    await page.click('.cd-role summary', 'Elm GmbH');
    await page.sees('.cd-role[open] a.button', 'Decide in the Apply queue');
    assert.equal(await page.run(`document.querySelector('.cd-role[open] a.button[href^="#"]').getAttribute('href')`), '#apply-queue?match=' + elm);
    await page.click('.cd-ws .cd-fold summary', 'Add a job');
    for (const [name, value] of [['role', 'BI Analyst'], ['url', 'https://jobs.example.com/fir']]) await page.type('.cd-ws .cd-fold [name="' + name + '"]', value);
    // An answer that is needed and missing: the form stays, and the keyboard is on the box.
    await page.click('.cd-ws .cd-fold button', 'Add the job');
    await page.until(`document.activeElement.closest('.pick-box.is-missing')?.querySelector('[name="company"]')`, 'the box that needs an answer');
    await choose(page, holder('company'), 'Fir Ltd');
    await choose(page, holder('location'), 'Munich');
    await page.click('.cd-ws .cd-fold button', 'Add the job');
    await page.sees('.cd-ws .cd-role.is-focus[open]', 'Fir Ltd');
    assert.equal(one("SELECT location FROM matches WHERE company = 'Fir Ltd'").location, 'Munich');
    assert.deepEqual(page.problems, []);
    console.log('Passed Pipeline: filters, the CV, score, proof and emails of a role, its status, a CV put on a role, a role recorded as sent, and a job added.');
  }

  // ---------- 8. Details: a part saved with how the answers came in, applications paused and started, the CV ----------
  {
    await tab(page, 'Details');
    await page.pick('.cd-ws-tools select', 'email');
    await page.type('.cd-ws-tools input', 'Reply of 22 December');
    await page.click('.cd-ws .cd-fold > summary', 'Job wanted');
    // Several places: what is there stays, and each new one is a chip. One that is not in the list is typed as it is.
    await page.sees(holder('locations') + ' .pick-chip', 'Berlin');
    await choose(page, holder('locations'), 'Hamburg');
    await choose(page, holder('locations'), 'Little Whinging');
    assert.equal(await page.run(`document.querySelector('.cd-ws [name="locations"]').value`), 'Berlin, Hamburg, Little Whinging');
    await page.click(holder('locations') + ' .pick-chip:last-child button');
    // What is typed and not chosen is an answer too, as in a text box: the next box or a press beside the list keeps it, word for word and
    // not as the first line that is like it. What is there already stays there. Escape drops what was typed.
    const typed = async (words, leave) => {
      await page.run(`document.querySelector('.cd-ws [name="locations"]').focus()`);
      await page.press('ArrowDown');
      await page.type(OPEN + ' .pick-find', words);
      await leave();
      await page.gone(OPEN);
      return page.run(`document.querySelector('.cd-ws [name="locations"]').value`);
    };
    assert.equal(await typed('Utrecht', () => page.click('.cd-ws-name')), 'Berlin, Hamburg, Utrecht', 'a press beside the list');
    assert.equal(await typed('hamburg', () => page.press('Tab')), 'Berlin, Hamburg, Utrecht', 'what is there already');
    assert.equal(await typed('hambu', async () => { await page.press('ArrowDown'); await page.press('ArrowUp'); await page.press('Tab'); }), 'Berlin, Hamburg, Utrecht', 'an arrow to what is there already');
    assert.equal(await typed('York', () => page.press('Tab')), 'Berlin, Hamburg, Utrecht, York', 'not New York');
    assert.equal(await typed('Nowhere', () => page.press('Escape')), 'Berlin, Hamburg, Utrecht, York', 'Escape');
    for (const last of ['York', 'Utrecht']) await page.click(holder('locations') + ' .pick-chip:last-child button[aria-label="Remove ' + last + '"]');
    await page.click('.cd-ws .cd-form button', 'Save');
    await page.sees('.cd-ws-status', 'Job wanted saved. The customer sees it on their dashboard.');
    assert.equal(JSON.parse(one("SELECT profile_json FROM application_permissions WHERE candidate_id = 'ada'").profile_json).locations, 'Berlin, Hamburg');
    assert.deepEqual(now("SELECT channel, note FROM customer_setups WHERE candidate_id = 'ada' ORDER BY rowid DESC LIMIT 1"), { channel: 'email', note: 'Reply of 22 December' });
    await page.click('.cd-ws .button', 'Pause');
    await page.sees('.cd-ws-status', 'Applications are paused.');
    await page.sees('.cd-ws-name .d-chip', 'Paused');
    assert.equal(one("SELECT mode FROM application_permissions WHERE candidate_id = 'ada'").mode, 'paused');
    // An end date only for a status that has one.
    await page.click('.cd-ws .cd-fold > summary', 'Right to work');
    await page.pick('.cd-ws .cd-form [name="visaType"]', 'citizen');
    await page.gone('.cd-ws .cd-form [name="visaExpiry"]');
    await page.pick('.cd-ws .cd-form [name="visaType"]', 'stamp-1g');
    await page.sees('.cd-ws .cd-form [name="visaExpiry"]');
    // Languages: a line for each.
    await page.click('.cd-ws .cd-fold > summary', 'Experience and education');
    await page.click('.cd-ws .cd-language-box button', 'Add a language');
    await choose(page, '.cd-ws .cd-languages', 'German');
    await page.pick('.cd-ws .cd-languages select', 'C1');
    await page.run(`document.querySelector('.cd-ws .cd-languages').closest('form').requestSubmit()`);
    await page.sees('.cd-ws-status', 'Experience and education saved.');
    assert.deepEqual(JSON.parse(one("SELECT profile_json FROM application_permissions WHERE candidate_id = 'ada'").profile_json).languages, [{ language: 'German', level: 'C1' }]);
    // Drop-downs by keyboard: a letter opens and searches, the arrows go round, Escape closes the list and not the window, and a line that is
    // on is taken out by the same key that put it in.
    await page.click('.cd-ws .cd-fold > summary', 'Only for our team');
    await page.sees(holder('employmentTypes'));
    await page.run(`document.querySelector('.cd-ws [name="employmentTypes"]').focus()`);
    assert.equal(await page.run(`document.activeElement.className`), 'pick-open', 'the keyboard is on the box, not on what it sends');
    await page.press('ArrowDown');
    const line = () => page.run(`document.querySelector('${OPEN} .pick-line.is-at span').textContent`);
    await page.sees(OPEN + ' .pick-line.is-at', 'Full time');
    await page.press('End');
    assert.equal(await line(), 'Internship');
    await page.press('ArrowDown');
    assert.equal(await line(), 'Full time');
    await page.press('ArrowUp');
    await page.press('Enter');
    await page.press('Home');
    await page.press('Enter');
    const types = () => page.run(`document.querySelector('.cd-ws [name="employmentTypes"]').value`);
    assert.equal(await types(), 'Internship, Full time');
    assert.deepEqual(await texts(page, OPEN + ' [aria-selected="true"]'), ['Full time', 'Internship']);
    await page.press('Enter');
    assert.equal(await types(), 'Internship');
    assert.equal(await page.run(`(() => { const find = document.activeElement; return find.getAttribute('role') + ' ' + document.getElementById(find.getAttribute('aria-activedescendant')).textContent; })()`), 'combobox Full time');
    await page.press('Escape');
    await page.gone(OPEN);
    await page.sees('.cd-ws-name', 'Ada Demo');
    assert.equal(await page.run(`document.activeElement.className`), 'pick-open', 'Escape gives the keyboard back to the box');
    // A short list has no search: a letter goes to the next line that begins with it, as in a select, and hides none. The words for "no
    // answer" (Any place) can be typed too, and are no place of their own.
    await page.run(`import(performance.getEntriesByType('resource').find((item) => item.name.includes('/staff-pick.js')).name).then(({ pick }) => document.querySelector('.cd-ws-body').prepend(pick('Short', 'short', { choices: ['Apple', 'Banana', 'Blue'], empty: 'No fruit' }),
      pick('Where', 'where', { choices: ['Cork'], own: true, empty: 'Any place', value: 'Cork' })))`);
    const fruit = [];
    await page.run(`document.querySelector('[name="short"]').focus()`);
    for (const key of ['b', 'b', 'a']) { await page.press(key); fruit.push(await line()); }
    assert.deepEqual([fruit, await texts(page, OPEN + ' .pick-line')], [['Banana', 'Blue', 'Apple'], ['No fruit', 'Apple', 'Banana', 'Blue']]);
    await page.press('Enter');
    await page.gone(OPEN);
    assert.equal(await page.run(`document.querySelector('[name="short"]').value`), 'Apple');
    await choose(page, '.cd-ws .pick:has([name="where"])', 'Any place');
    assert.equal(await page.run(`document.querySelector('[name="where"]').value`), '');
    // Words from before the lists stay letter for letter, until somebody changes that very answer.
    const old = { industries: 'finance;Tech / IT', programmeTypes: 'Grad scheme (2 yrs)', availability: 'Mon, Wed after 5pm; not on 3 Jan' };
    const store = (values) => put("UPDATE application_permissions SET profile_json = json_patch(profile_json, ?) WHERE candidate_id = 'ada'", JSON.stringify(values));
    const kept = () => { const saved = JSON.parse(one("SELECT profile_json FROM application_permissions WHERE candidate_id = 'ada'").profile_json); return Object.fromEntries([...Object.keys(old), 'commute'].map((key) => [key, saved[key]])); };
    store(old);
    await page.reload();
    await page.until(loaded, "ada's details again");
    await page.click('.cd-ws .cd-fold > summary', 'Only for our team');
    await page.sees(holder('industries') + ' .pick-chip:last-child', 'Tech / IT');
    assert.deepEqual(await texts(page, holder('industries') + ' .pick-chip'), ['Finance ×', 'Tech / IT ×']);
    await page.type('.cd-ws [name="commute"]', '40 minutes');
    await page.click('.cd-ws .cd-form[aria-label="Only for our team"] button', 'Save');
    await page.sees('.cd-ws-status', 'Only for our team saved.');
    assert.deepEqual(kept(), { ...old, commute: '40 minutes' });
    // The server cuts the employers to leave out at every comma, so one with a comma in its name is not offered: it would become two that are
    // no employer at all, and its jobs would still come.
    put("UPDATE matches SET company = 'Fir, Ltd' WHERE company = 'Fir Ltd'");
    // The list is opened before the jobs of this customer are read: it fills in by itself.
    browser.late('owner', 'GET /api/staff/candidates/ada/progress', 900);
    await page.reload();
    await page.until(loaded, "ada's details once more");
    await page.click('.cd-ws .cd-fold > summary', 'Job wanted');
    await page.click(holder('exclusions') + ' .pick-open');
    await page.sees(OPEN + ' .pick-line', 'Elm GmbH');
    browser.late('owner', 'GET /api/staff/candidates/ada/progress');
    assert.equal((await texts(page, OPEN + ' .pick-line')).some((name) => name.startsWith('Fir')), false);
    await page.press('Escape');
    put("UPDATE matches SET company = 'Fir Ltd' WHERE company = 'Fir, Ltd'");
    assert.deepEqual(await pale(page, '.cd-ws-top'), [], 'every word in the head of the window can be read');
    await page.click('.cd-ws .cd-fold > summary', 'CV');
    await page.upload('.cd-ws input[name="cv"]', 'Ada-CV.pdf', PDF);
    await page.click('.cd-ws .cd-form button', 'Upload');
    await page.sees('.cd-ws-status', 'CV uploaded.');
    assert.equal(one("SELECT filename FROM candidate_cvs WHERE candidate_id = 'ada'").filename, 'Ada-CV.pdf');
    // What is still missing is asked for by email, once a day.
    await page.click('.cd-ws .button', 'Ask the customer by email');
    await page.sees('.cd-ws-status', 'Email sent.');
    await page.sees('.cd-ws .cd-fold', 'Set-up history');
    assert.deepEqual(page.problems, []);
    console.log("Passed Details: a part saved with the channel on record, applications paused, dates only where they belong, languages, the CV, and the customer asked for what is missing.");
  }

  // ---------- 9. Services: dates, taken away, two given at once, and the work ----------
  {
    await tab(page, 'Services');
    await page.click('.cd-ws .cd-fold > summary', 'LinkedIn Profile Optimisation');
    await page.click('.cd-ws .cd-fold[open] .button', 'Change dates');
    await page.click('.cd-ws .cd-form button', '3 months');
    await page.click('.cd-ws .cd-form button', 'Save dates');
    await page.sees('.cd-ws-status', 'LinkedIn Profile Optimisation now ends on');
    assert.equal(one("SELECT expires_on FROM customer_services WHERE id = 'svc-ada-linkedin'").expires_on, '2027-03-03', 'three months from the day it was bought');
    await page.click('.cd-ws .cd-fold[open] .button', 'Take away');
    await page.sees('.cd-ws-status', 'LinkedIn Profile Optimisation ended today.');
    assert.equal(one("SELECT removed_by FROM customer_services WHERE id = 'svc-ada-linkedin'").removed_by, 'owner@example.com');
    await page.click('.cd-ws .cd-fold > summary', 'Give a service');
    // The four on offer stand open; the older ones wait behind a line of their own.
    await page.sees('.cd-picks label', 'Application Support');
    assert.deepEqual(await texts(page, '.cd-picks label'), ['Application Support', 'LinkedIn Profile Optimisation', 'LinkedIn Daily Posts', 'HR Email Outreach']);
    await page.click('.cd-ws .cd-form summary', 'Older services');
    for (const name of ['HR Email Outreach', 'CV Rewrite']) await page.click('.cd-picks label', name);
    await page.pick('.cd-ws .cd-form [name="purchasedOn"]', day(-1));
    await page.click('.cd-ws .cd-form button', '1 month');
    await page.click('.cd-ws .cd-form button', 'Give');
    await page.sees('.cd-ws-status', 'given until');
    assert.deepEqual(sql.prepare("SELECT service, expires_on FROM customer_services WHERE candidate_id = 'ada' AND purchased_on = ? ORDER BY service").all(day(-1)).map((item) => ({ ...item })),
      [{ service: 'cv-rewrite', expires_on: '2027-01-22' }, { service: 'hr-outreach', expires_on: '2027-01-22' }]);
    await page.sees('.cd-ws-side .cd-drop', '3 services');
    // The work under a service, and what the customer reads about it.
    await page.run(`[...document.querySelectorAll('.cd-ws .cd-ws-card')].at(-1).querySelector('summary').click()`);
    await page.pick('.cd-ws .cd-form [name="status"]', 'in_progress');
    await page.type('.cd-ws .cd-form [name="note"]', 'First draft on Friday');
    await page.run(`document.querySelector('.cd-ws .cd-form [name="fileUrl"]').closest('form').requestSubmit()`);
    await page.sees('.cd-ws-status', 'CV Rewrite: in progress.');
    assert.deepEqual(now("SELECT status, note FROM service_deliverables WHERE candidate_id = 'ada' AND service = 'cv'"), { status: 'in_progress', note: 'First draft on Friday' });
    // One of them is no longer offered: today's services take its place in one step.
    await page.click('.cd-move .button', 'Move to today’s services');
    await page.sees('.cd-move', 'Ends today and stays on record: CV Rewrite.');
    assert.deepEqual(await page.run(`[...document.querySelectorAll('.cd-move input')].map((pick) => [pick.value, pick.checked])`),
      [['application-support', true], ['linkedin', false], ['linkedin-posts', false], ['hr-outreach', true]]);
    await page.click('.cd-move .cd-form button', 'Move');
    await page.sees('.cd-ws-status', 'Moved to today’s services.');
    assert.equal(one("SELECT COUNT(*) AS n FROM customer_services WHERE candidate_id = 'ada' AND service = 'cv-rewrite' AND removed_at IS NULL AND expires_on > '2026-12-31'").n, 0, 'the old one ended');
    await page.gone('.cd-move');
    assert.deepEqual(page.problems, []);
    console.log('Passed Services: new dates, one taken away, two given at once, and the state of the CV work.');
  }

  // ---------- 10. CVs, emails and reports, account ----------
  {
    await tab(page, 'CVs');
    const cvs = await page.text('.cd-ws-body');
    for (const words of ['The CV they gave us', 'Data Analyst', 'Dune GmbH', 'An older version', '88', 'Below the goal', 'Template: Not written down', 'Keywords missing in more than one CV']) assert.ok(cvs.includes(words), words + ' in ' + cvs);
    // The first CV is open beside the list, and a press opens another one.
    await page.sees('.cvs-open .cvp.is-whole', 'Written with');
    await page.click('.cvs-list button', 'Dune GmbH');
    await page.sees('.cvs-open .cvp-head', 'Dune GmbH');
    await page.sees('.cvs-open .cvp', 'This CV has no score.');
    await page.click('.cvs-open .cd-fold > summary', 'Score, checks and other versions');
    await page.sees('.cvs-open .cvp', 'No details for this version.');
    { // A CV of two pages that comes late, on a phone: what stands under its pages stays where it is.
      const { id } = one('SELECT cv_version_id AS id FROM applications WHERE match_id = ?', dune), file = '/api/staff/candidates/ada/cv/' + id;
      const kept = (body) => { files.set('candidate-cvs/' + id, body); put('UPDATE application_cv_versions SET bytes = ? WHERE id = ?', body.length, id); };
      kept(pdf(2)); browser.late('owner', 'GET ' + file, 1200);
      const phone = await browser.open('owner', '/staff#customers?customer=ada&tab=resume', { width: 390, height: 844, phone: true });
      const under = () => phone.run(`Math.round(document.querySelector('.cvs-open .cv-view-pages').getBoundingClientRect().height)`);
      await phone.click('.cvs-list button', 'Dune GmbH'); await phone.sees('.cvs-open .cv-view-pages [role="status"]'); const before = await under();
      await phone.until(`document.querySelectorAll('.cvs-open .cv-view-pages canvas').length === 2`, 'both pages'); await phone.quiet();
      assert.ok(before > 300, 'the room of a page is kept while it loads: ' + before); assert.equal(await under(), before, 'the place of the pages did not grow under a finger');
      browser.late('owner', 'GET ' + file); kept(PDF); await phone.close();
    }
    assert.equal(await page.run(`document.querySelectorAll('.cvs-list [aria-current="true"]').length`), 1);
    await page.click('.cvs-side .cd-fold > summary', 'The CV they gave us');
    await page.sees('.cvs-side', 'Ada-CV.pdf');
    await tab(page, 'Emails & reports');
    await page.sees('.cd-ws', 'This week so far');
    await page.sees('.cd-ws .cd-fold', 'Emails from employers');
    // Job accounts: saved, shown for a moment, marked, handed over to the customer, removed. The page never holds a password it was not asked for.
    await tab(page, 'Account');
    const news = () => page.run("new Promise((done) => { addEventListener('gh:live', () => setTimeout(done, 200), { once: true }); dispatchEvent(new Event('online')); })");
    await page.click('.cd-ws [data-site="indeed"] button', 'Add');
    await page.type('.cd-ws [data-site="indeed"] [name="loginEmail"]', 'ada.jobs@example.com');
    await page.type('.cd-ws [data-site="indeed"] [name="password"]', 'Correct-horse-9');
    await page.click('.cd-ws [data-site="indeed"] .cd-form button', 'Save');
    await page.sees('.cd-ws-status', 'Indeed saved.');
    assert.equal(await page.run(`document.querySelector('.cd-ws').outerHTML.includes('Correct-horse-9')`), false);
    // Not while the customer's applications are paused (part 8), and the reason is said.
    await page.click('.cd-ws [data-site="indeed"] button', 'Show password');
    await page.sees('.cd-ws-status', "The customer's applications are paused.");
    put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'ada'");
    await page.click('.cd-ws [data-site="indeed"] button', 'Show password');
    await page.sees('.cd-ws [data-site="indeed"] .cd-secret code', 'Correct-horse-9');
    await page.click('.cd-ws [data-site="indeed"] .cd-drop', 'More');
    assert.deepEqual(await texts(page, '.cd-pop:popover-open button'), ['Change', 'Something is wrong', 'Link for the customer', 'Remove']);
    await page.click('.cd-pop:popover-open button', 'Something is wrong');
    await choose(page, '.cd-ws [data-site="indeed"]', 'It asks for a code');
    await page.click('.cd-ws [data-site="indeed"] .cd-form button', 'Save');
    await page.sees('.cd-ws-status', 'Indeed marked.'); // the reason itself stands in the closed box before it is saved
    await page.sees('.cd-ws [data-site="indeed"]', 'It asks for a code');
    // The line of this save comes back with the next news. It was saved right here, so nothing "changed meanwhile". Nor does an email that the system sent: this tab shows none.
    put("INSERT INTO staff_activity (actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES ('system', 'system', '', 'Service email sent', 'made-up', ?, 'ada')", new Date().toISOString());
    await news(); await page.quiet();
    assert.equal(await page.text('.cd-ws-status'), 'Indeed marked.');
    // What a colleague saves in it does.
    put("UPDATE applydesk_portal_accounts SET login_email = 'ada.other@example.com' WHERE candidate_id = 'ada'");
    put("INSERT INTO staff_activity (actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES ('staff', 'mate', 'mate@example.com', 'Indeed account marked connected', 'made-up', ?, 'ada')", new Date().toISOString());
    await news(); await page.sees('.cd-ws-status', 'Something changed here meanwhile.');
    await page.click('.cd-ws-status button', 'Show it'); await page.sees('.cd-ws [data-site="indeed"]', 'ada.other@example.com');
    // Also right after a save of one's own that has come back as such: the next news is compared with what stands here since.
    await page.click('.cd-ws [data-site="indeed"] .cd-drop', 'More'); await page.click('.cd-pop:popover-open button', 'It works again'); await page.sees('.cd-ws-status', 'Indeed is ready again.');
    await news(); await page.quiet(); assert.equal(await page.text('.cd-ws-status'), 'Indeed is ready again.');
    put("UPDATE applydesk_portal_accounts SET login_email = 'ada.third@example.com' WHERE candidate_id = 'ada'");
    put("INSERT INTO staff_activity (actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES ('staff', 'mate', 'mate@example.com', 'Indeed account marked connected', 'made-up', ?, 'ada')", new Date().toISOString());
    await news(); await page.sees('.cd-ws-status', 'Something changed here meanwhile.');
    await page.click('.cd-ws-status button', 'Show it'); await page.sees('.cd-ws [data-site="indeed"]', 'ada.third@example.com');
    await page.click('.cd-ws [data-site="indeed"] .cd-drop', 'More');
    await page.click('.cd-pop:popover-open button', 'Link for the customer');
    await page.sees('.cd-ws [data-site="indeed"] .cd-secret code', '/collect-login#');
    await page.click('.cd-ws [data-site="indeed"] .cd-drop', 'More');
    await page.click('.cd-pop:popover-open button', 'Remove');
    await page.sees('.cd-ws-status', 'Indeed removed.');
    assert.equal(one("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = 'ada'").n, 0);
    // Everything that happened, with a topic that stands in the address, and an entry that opens its record.
    await tab(page, 'Timeline');
    await page.sees('.cd-ws .tl li', 'owner@example.com');
    await page.pick('.cd-ws-tools select', 'account');
    await page.sees('.cd-ws .tl li', 'Logged in');
    await page.gone('.cd-ws .tl li', 'CV written');
    await place(page, '#customers?customer=ada&tab=timeline&topic=account');
    // Back from a record leads to the same list again.
    await page.pick('.cd-ws-tools select', 'applications');
    await page.sees('.cd-ws .tl li a', 'Offer: Data Analyst at Acme GmbH');
    await page.click('.cd-ws .tl li a', 'Offer: Data Analyst at Acme GmbH');
    await page.sees('.cd-role[open] summary', 'Acme GmbH');
    await page.run('history.back()');
    await page.sees('.cd-ws [aria-selected="true"]', 'Timeline');
    await page.sees('.cd-ws .tl li', 'Offer: Data Analyst at Acme GmbH');
    assert.equal(await page.run(`document.querySelector('.cd-ws-tools select').value`), 'applications');
    await page.press('Escape');
    await page.gone('.cd-ws');
    // A window that a button opened is one step further: Back closes it and leads to where the person was, not out of Operations.
    await page.run(`location.hash = '#customers'`);
    await page.sees(card('ada'), 'Ada');
    const steps = await page.run('history.length');
    for (const way of ['the first time', 'and again after it was closed by hand']) {
      await page.click(card('ada') + ' .cd-name', 'Ada');
      await page.until(loaded, 'the window ' + way);
      await page.until(`location.hash.startsWith('#customers?customer=ada')`, 'its address ' + way);
      await page.run('history.back()');
      await page.gone('.cd-ws');
      await place(page, '#customers');
      await page.until(`document.activeElement?.matches('${card('ada')} .cd-name')`, 'the keyboard on the name ' + way);
      await page.click(card('ada') + ' .cd-name', 'Ada');
      await page.until(loaded, 'the window once more');
      await page.press('Escape');
      await page.gone('.cd-ws');
      await place(page, '#customers');
    }
    assert.ok(await page.run('history.length') <= steps + 1, 'opening and closing it does not fill the way back');
    assert.deepEqual(page.problems.splice(0).filter((item) => !item.includes('409 (Conflict)')), []);
    console.log('Passed CVs, emails and reports, and the account: a job account saved, shown, marked, handed over and removed, and every recorded step.');
  }

  // ---------- 11. A new customer, set up by the team ----------
  {
    await page.click('#cd-new-open');
    await page.type('#cd-new [name="email"]', 'cleo@example.com');
    await page.type('#cd-new [name="name"]', 'Cleo Demo');
    await page.click('#cd-new button', 'Set up');
    await page.until(loaded + ` && document.querySelector('.cd-ws h2').textContent === 'Cleo Demo'`, "the new customer's window");
    await page.sees('.cd-ws [aria-selected="true"]', 'Details');
    assert.equal(one("SELECT channel FROM customer_setups s JOIN candidates c ON c.id = s.candidate_id WHERE c.email = 'cleo@example.com' AND action = 'account'").channel, 'whatsapp-call');
    await page.press('Escape');
    await page.gone('.cd-ws');
    // An answer that does not come: the reason stands in its place, with a way to ask again.
    browser.answer('owner', 'GET /api/staff/candidates/ben/services', 500, { error: 'The database is busy.' });
    await page.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ben', tab: 'services' } }))`);
    await page.sees('.cd-ws [role="alert"]', 'The database is busy.');
    browser.answer('owner', 'GET /api/staff/candidates/ben/services');
    await page.click('.cd-ws .cd-later button', 'Try again');
    await page.sees('.cd-ws .cd-fold', 'Application Support');
    assert.deepEqual(page.problems.filter((item) => !item.includes('/ben/services')), []);
    await page.close();
    console.log('Passed a new customer set up from the page, and an answer that fails with a way to try again.');
  }

  // ---------- 11b. The activity log of the Team page: by day, with the drawing of every timeline ----------
  {
    for (let index = 0; index < 70; index += 1) put("INSERT INTO staff_activity (actor_id, actor_email, actor_kind, action, subject_id, occurred_at) VALUES ('owner', 'owner@example.com', 'staff', 'Filler', 'x', ?)", new Date(clock - 86400000 * 3 - index * 3600000).toISOString());
    const log = await browser.open('owner', '/staff#access');
    const rows = () => texts(log, '#staff-activity .tl li:not(.tl-day)');
    await log.sees('#staff-activity .tl-day');
    const days = await texts(log, '#staff-activity .tl-day');
    assert.equal(new Set(days).size, days.length, 'each day has its name once');
    assert.equal((await rows()).length, 15);
    assert.ok((await texts(log, '#staff-activity time')).every((text) => /^\d\d:\d\d$/.test(text)), 'the day stands above, the time beside');
    await log.pick('#activity-search [name="topic"]', 'account');
    await log.gone('#staff-activity .tl-small', 'Team · ');
    assert.ok((await texts(log, '#staff-activity .tl-small')).every((text) => text.startsWith('Log-ins')));
    await log.pick('#activity-search [name="topic"]', '');
    await choose(log, '#activity-search', 'Ada Demo');
    await log.quiet();
    await log.pick('#activity-search [name="kind"]', 'person:owner@example.com');
    await log.quiet();
    const hers = await rows();
    assert.ok(hers.length && hers.every((text) => text.includes('Ada Demo') && text.includes('owner@example.com')), hers[0]);
    assert.ok(log.requests.at(-1).endsWith('/api/staff/activity?person=owner%40example.com&customer=ada'), log.requests.at(-1));
    // An entry about a role leads to it, and Back leads to the log.
    await log.pick('#activity-search [name="topic"]', 'applications');
    await log.quiet();
    await log.click('#staff-activity a.tl-title', 'Data Analyst');
    await log.sees('.cd-ws .cd-role[open]');
    await log.run('history.back()');
    await log.gone('.cd-ws');
    await log.reload();
    // "Show more" goes on with the search on screen, also when other words were typed since.
    await log.sees('#staff-activity .tl-day');
    await log.type('#activity-search [name="q"]', 'filler');
    await log.press('Enter');
    await log.gone('#staff-activity .tl li:not(.tl-day)', 'Ada Demo');
    await log.sees('#staff-activity .tl li', 'Filler');
    await log.type('#activity-search [name="q"]', 'no such words');
    for (const most of [35, 50, 70]) { await log.click('#staff-activity .tl-more'); await log.until(`document.querySelectorAll('#staff-activity .tl li:not(.tl-day)').length === ${most}`, most + ' entries'); }
    assert.ok((await rows()).every((text) => text.startsWith('Filler')));
    // The newest search stands, also when an older one is answered after it.
    const read = "performance.getEntriesByType('resource').filter((item) => item.name.includes('/api/staff/activity')).length";
    const answered = await log.run(read);
    browser.late('owner', 'GET /api/staff/activity', 700);
    await log.pick('#activity-search [name="kind"]', 'staff');
    browser.late('owner', 'GET /api/staff/activity');
    await log.click('#activity-search button', 'Search');
    await log.sees('#staff-activity .tl-empty', 'Nothing recorded for this search.');
    await log.until(read + ' === ' + (answered + 2), 'both answers');
    await log.sees('#staff-activity .tl-empty', 'Nothing recorded for this search.');
    await log.type('#activity-search [name="q"]', 'filler');
    await log.press('Enter');
    await log.sees('#staff-activity .tl li', 'Filler');
    // A search that fails leaves no rows of the one before, and says how to go on.
    browser.answer('owner', 'GET /api/staff/activity', 500, { error: 'No answer.' });
    await log.pick('#activity-search [name="kind"]', '');
    await log.sees('#staff-activity [role="alert"]', 'No answer.');
    assert.deepEqual(await rows(), []);
    browser.answer('owner', 'GET /api/staff/activity');
    await log.click('#staff-activity button', 'Try again');
    await log.sees('#staff-activity .tl li', 'Filler');
    assert.deepEqual(log.problems.filter((item) => !item.includes('500')), []);
    await log.close();
    console.log('Passed the activity log: by day, a topic, a customer, a teammate, older rows of the same search, and a search that fails or is overtaken.');
  }

  // ---------- 12. An admin, a bookings teammate, and a phone ----------
  {
    const admin = await browser.open('mate', '/staff#customers?customer=ada&tab=services', { width: 390, height: 844 });
    await admin.until(loaded, "ada's services for an admin");
    await admin.sees('.cd-ws', 'Only an owner can give, change or take away a service.');
    await admin.click('.cd-ws .cd-fold > summary', 'Application Support');
    assert.equal(await admin.run(`[...document.querySelectorAll('.cd-ws button')].some((item) => /Take away|Change dates/.test(item.textContent))`), false);
    // On a phone the window is the whole screen; nothing is wider than it, and the open tab is in sight.
    for (const name of ['Overview', 'Pipeline', 'Timeline', 'Details', 'Services', 'CVs', 'Emails & reports', 'Account']) {
      await admin.run(`[...document.querySelectorAll('.cd-ws [role="tab"]')].find((item) => item.textContent === ${JSON.stringify(name)}).click()`);
      await admin.until(loaded, name);
      const box = await admin.run(`(() => { const box = document.querySelector('.cd-ws'), body = box.querySelector('.cd-ws-body'), tab = box.querySelector('[aria-selected="true"]').getBoundingClientRect(), at = box.getBoundingClientRect();
        return [at.width === innerWidth && at.height === innerHeight, body.scrollWidth <= body.clientWidth, tab.left >= 0 && tab.right <= innerWidth, document.documentElement.scrollWidth <= innerWidth]; })()`);
      assert.deepEqual(box, [true, true, true, true], name + ' on a phone: the whole screen, no wider body, the tab in sight, no wider page');
      const small = await admin.run(`[...document.querySelectorAll('.cd-ws :is(.button, select, input:not([type="checkbox"]), summary, [role="tab"])')].filter((item) => item.checkVisibility() && item.getBoundingClientRect().height < 43.5).map((item) => item.textContent.slice(0, 40) || item.name)`);
      assert.deepEqual(small, [], name + ': everything to press is 44 points high');
    }
    assert.deepEqual(admin.problems, []);
    await admin.close();
    // The same part in a sheet: what an automation listens for. A list for a source; for a WhatsApp chat a reason can be typed too, and a
    // reason that is in no list stays through a save of something else.
    const owner = await browser.open('owner', '/staff#workflow');
    const make = (name, event, filterField, filterValue) => owner.run(`fetch('/api/staff/automations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ name, step: 'enquiries', event, filterField, filterValue, action: 'task', config: { title: 'Call back', assignee: 'owner@example.com', dueDays: 1 }, enabled: false, test: true }))} }).then((answer) => answer.json())`);
    const ids = [(await make('From LinkedIn', 'enquiry.created', 'source', 'linkedin')).rule.id, (await make('A visa question', 'whatsapp.handoff', 'reason', 'Library: Visa')).rule.id];
    const values = () => ids.map((id) => one('SELECT filter_value AS v FROM automation_rules WHERE id = ?', id).v);
    await owner.reload();
    const openRule = async (id) => { await owner.until(`document.querySelector('.wf-node[data-id="rule:${id}"]')`, 'the automation'); await owner.run(`document.querySelector('.wf-node[data-id="rule:${id}"]').focus()`); await owner.press('Enter'); await owner.sees('.wf-rule-form'); };
    const save = async () => { await owner.click('.d-sheet .button', 'Save changes'); await owner.sees('.wf-rule-form .portal-feedback', 'Saved.'); await owner.press('Escape'); await owner.gone('.d-sheet .wf-rule-form'); };
    // The map draws all its cards again whenever something of it is read again. Somebody who is on a card with the keyboard stays on it: before,
    // the next Enter went nowhere, and since the parts of this screen come later that happened while it was still filling up.
    await owner.until(`document.querySelector('.wf-node[data-id="rule:${ids[0]}"]')`, 'the automation');
    assert.deepEqual(await owner.run(`(async () => {
      const card = () => document.querySelector('.wf-node[data-id="rule:${ids[0]}"]');
      const old = card();
      old.focus();
      document.getElementById('refresh-workflow').click();
      for (let i = 0; i < 200 && card() === old; i += 1) await new Promise((done) => setTimeout(done, 50));
      return [card() !== old, document.activeElement === card()];
    })()`), [true, true], 'the map was drawn again, and the keyboard is still on the same card');
    await openRule(ids[0]);
    assert.equal(await owner.run(`document.querySelector('.wf-rule-form select[name="filterValue"]').selectedOptions[0].text`), 'LinkedIn');
    await owner.pick('.wf-rule-form [name="filterValue"]', 'whatsapp');
    await save();
    await openRule(ids[1]);
    await owner.sees('.wf-rule-form .pick-open', 'Library: Visa');
    await owner.type('.wf-rule-form [name="name"]', 'Another name');
    await save();
    assert.deepEqual(values(), ['whatsapp', 'Library: Visa']);
    await openRule(ids[1]);
    await choose(owner, '.wf-rule-form', 'Asked for a person');
    await owner.press('Tab');
    await save();
    assert.deepEqual(values(), ['whatsapp', 'Asked for a person']);
    assert.deepEqual(owner.problems, []);
    await owner.close();
    const desk = await browser.open('bookings', '/staff#customers?customer=ada');
    await desk.until(`!document.querySelector('#staff-workspace').hidden`, 'the console');
    await desk.run(`dispatchEvent(new CustomEvent('gh:open-customer', { detail: { id: 'ada' } }))`);
    assert.deepEqual([await desk.run(`document.querySelector('.cd-ws')`), desk.requests.filter((item) => /candidates|progress|service-access/.test(item))], [null, []], 'a bookings teammate has no window, and their page asks for nothing it may not have');
    assert.deepEqual(desk.problems, []);
    await desk.close();
    console.log('Passed the roles and the phone: an admin reads the services, bookings has no window, and every tab fits a phone with large targets.');
  }
} finally { await browser.close(); }
