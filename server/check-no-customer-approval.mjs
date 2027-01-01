import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// The team takes every decision (Deepak, 23 Dec 2026: "dont keep this login code", "remove approval from customer for applying
// job or approval for resume all decisions are taken from our team", "no approval taken from customer").
// 1 the customer's pages ask for no code, no tick and no approval; 2 no route takes a code or a consent; 3 a log-in code is read
// from the job mailbox and never asked from the customer; 4 saving the details turns the service on, and a paused or stopped
// service stays off until somebody starts it; 5 a new CV needs no confirmation; 6 the team turns it on without ticks;
// 7 the details checklist asks for details only; 8 no text asks the customer to approve or to give permission to apply.
// Synthetic people only.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', MAIL: { async send(message) { mails.push(message); return { messageId: 'm' }; } },
  BUCKET: { async put(key, value) { files.set(key, value); }, async get(key) { return files.has(key) ? { body: files.get(key), async arrayBuffer() { return files.get(key); } } : null; }, async delete(key) { files.delete(key); } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
let ip = 10;
async function call(path, { method = 'GET', data, body, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : body }), env);
  const result = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(result));
  return result;
}
for (const id of ['owner', 'akshay']) await call('/api/account', { method: 'POST', headers: person(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'akshay@example.com', role: 'admin', enabled: true } });

const at = new Date().toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const msg = (result) => result.error ?? result.message;
const SERVICE = '/api/application-service';
function customer(id, { cv = true } = {}) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', at);
  if (cv) sql.prepare('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 10, ?)').run(id, 'cv-' + id, 'cv.pdf', at);
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, day(-1), day(30), at, at);
  return id;
}
// Only the details: no consent, no "I confirm", no permission to apply or to tailor a CV.
const details = { name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin', workRight: 'Stamp 4', facts: 'MSc Data Analytics, 2026',
  experience: 'Two years of analytics work', skills: 'SQL, Python', sponsorship: 'no', authorised: 'yes', mail: 'each', phone: '+353 85 000 0000', city: 'Dublin',
  visaType: 'stamp-4', noticePeriod: '2-weeks', expectedPay: '42000', educationLevel: 'master', educationSubject: 'Data Analytics',
  educationSchool: 'University College Dublin', educationYear: '2026' };
const row = (id) => sql.prepare('SELECT * FROM application_permissions WHERE candidate_id = ?').get(id);
const revision = (id) => row(id)?.revision ?? 0;
const saved = (id) => JSON.parse(row(id).profile_json);
// What the customer does and reads: save the details, press pause, stop or start, and open the two answers their page is made of.
const DETAILS = '/api/me/details';
const save = (id, extra = {}, status = 200) => call(DETAILS, { method: 'PUT', headers: person(id), data: { values: { ...details, ...extra } } }, status);
const setMode = (id, mode, status = 200) => call(SERVICE, { method: 'PUT', headers: person(id), data: { mode, revision: revision(id), ...(mode === 'active' ? { resume: true } : {}) } }, status);
const mine = (id) => call(DETAILS, { headers: person(id) });
const home = (id) => call('/api/progress', { headers: person(id) });
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

// ---------- 1. The customer's pages: no code box, no tick to approve ----------
const dashboard = await read('dist/dashboard.html');
const scripts = (await readdir(new URL('../dist/', import.meta.url))).filter((name) => /^(?:portal|customer-[a-z]+)\.js$/.test(name));
assert.ok(scripts.length >= 8 && scripts.includes('customer-job.js') && scripts.includes('customer-details.js'), scripts.join(', '));
const page = dashboard + (await Promise.all(scripts.map((name) => read('dist/' + name)))).join('\n');
assert.ok(!/code-request|codeRequest|applydesk\/code|log-in code/i.test(page), 'the dashboard has no box for a log-in code');
assert.ok(!/Review CV|Not for me|Approve/.test(page), 'a role asks for no review: its one button is "Stop this application"');
assert.match(await read('dist/customer-job.js'), /text: 'Stop this application'/);
for (const name of ['confirmed', 'tailor', 'apply', 'consent']) {
  assert.ok(!dashboard.includes('name="' + name + '"'), 'the details have no "' + name + '" tick');
  assert.ok(!new RegExp('elements\\.' + name + '\\b|[{,] *' + name + ':').test(page), 'the page sends no "' + name + '"');
}
assert.deepEqual([...dashboard.matchAll(/<input type="checkbox" id="([^"]+)"/g)].map(([, id]) => id), ['tips-on', 'delete-sure'], 'two ticks on the page: whether they want tips and offers by email, and deleting the account');
assert.equal((dashboard.match(/data-group="/g) || []).length, 6, 'six parts of details');
assert.equal((dashboard.match(/<button class="button primary" type="submit">Save<\/button>/g) || []).length, 7, 'and each is only saved, like the two email addresses');
const teamForm = await read('dist/staff-customer-setup.js');
assert.ok(teamForm.includes("person(pane.id, 'application-service')") && teamForm.includes("['visaType',"), "the team's form was found");
for (const name of ['confirmed', 'tailor', 'apply']) assert.ok(!new RegExp("\\['" + name + "',|\\b" + name + ':').test(teamForm), 'the team form has no "' + name + '" tick');
assert.ok(!/gradharbour-delegated|consent|checkbox/i.test(teamForm), 'the team script sends no consent');
console.log('Passed the pages: no code box, no tick to approve, six parts of details.');

// ---------- 2. No route takes a code or a consent ----------
customer('c-routes');
for (const path of ['/api/me/applydesk/code', '/api/me/applydesk/account-access']) {
  await call(path, { headers: person('c-routes') }, 404);
  await call(path, { method: 'POST', headers: person('c-routes'), data: { matchId: 'x', code: '123456', allow: true } }, 404);
}
assert.doesNotMatch(JSON.stringify([await home('c-routes'), await mine('c-routes')]), /code|consent|account-?access/i,
  'nothing that the customer\'s page reads is about a code or a consent');
assert.match(msg(await call('/api/matches/none/decision', { method: 'POST', headers: person('c-routes'), data: { decision: 'approved' } }, 409)), /our team decides/i);

// ---------- 3. A log-in code is read from the job mailbox, never asked from the customer ----------
customer('c-role');
await save('c-role');
sql.prepare(`INSERT INTO applydesk_autopilot (candidate_id, running, started_at, version, updated_by, updated_at) VALUES ('c-role', 1, ?1, 1, 'owner@example.com', ?1)`).run(at);
let made = 0;
function role(state, reason, { hours = 0, takenBy = 'akshay@example.com' } = {}) {
  const id = 'm-' + (made += 1);
  const since = new Date(Date.now() - hours * 3600000).toISOString();
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, decided_at, created_at) VALUES (?, 'c-role', 'Globex', 'Data Analyst', 'Dublin', ?, '', 'approved', ?, ?)")
    .run(id, 'https://www.linkedin.com/jobs/view/' + made, at, at);
  sql.prepare('INSERT INTO applydesk_queue (match_id, candidate_id, state, reason, taken_by, taken_at, state_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'c-role', state, reason, takenBy, takenBy ? at : null, since, since);
  sql.prepare('INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?)').run('applydesk-open:' + id, JSON.stringify({ at, by: 'akshay@example.com' }), at);
  return id;
}
const queue = (id) => sql.prepare('SELECT * FROM applydesk_queue WHERE match_id = ?').get(id);
const move = (id, to, extra = {}, status = 200) => call('/api/staff/apply-queue/' + id + '/move', { method: 'POST', headers: admin, data: { to, ...extra } }, status);
const toCustomer = () => mails.filter((mail) => mail.to === 'c-role@example.com');
mails.length = 0;
const coded = role('ready-to-apply', null);
await move(coded, 'needs-person', { reason: 'code' });
assert.equal(queue(coded).state, 'needs-person');
assert.deepEqual(toCustomer(), [], 'the customer gets no email about a log-in code');
const account = role('ready-to-apply', null);
await move(account, 'needs-person', { reason: 'account' });
assert.deepEqual(toCustomer(), [], 'nor about a new account');
const waiting = (await home('c-role')).applications;
assert.deepEqual(waiting.map((item) => [item.id, item.stage]).sort(), [[coded, 'approved'], [account, 'approved']], 'the customer still sees both roles');
assert.doesNotMatch(JSON.stringify(waiting), /code|needs-person|account/i, 'and the customer\'s page does not say what they wait for');
const puzzle = role('ready-to-apply', null);
await move(puzzle, 'needs-person', { reason: 'captcha' });
for (const [id, why] of [[coded, /never ask a customer for a log-in code/i], [puzzle, /a customer cannot solve a CAPTCHA for us/i]]) {
  for (const ask of [{}, { askCustomer: true }]) assert.match(msg(await move(id, 'waiting-customer', ask, 409)), why);
  assert.equal(queue(id).state, 'needs-person', 'the role stays with the team');
}
assert.deepEqual(toCustomer(), [], 'and the customer hears nothing about either');
assert.match(msg(await call('/api/staff/apply-queue/' + coded + '/code', { method: 'POST', headers: admin, data: {} }, 409)), /job email is not connected/i,
  'without a job mailbox the team is told so');
// Asking for other details still works, and the text asks for no code, no password and no approval.
const signIn = role('needs-person', 'sign-in');
await move(signIn, 'waiting-customer', { askCustomer: true });
assert.equal(toCustomer().length, 1);
assert.match(toCustomer()[0].text, /do not send passwords or log-in codes/i);
assert.doesNotMatch(toCustomer()[0].text, /one-time code|confirmation of|approv|permission/i);
// A role left waiting for a code or a CAPTCHA from before these rules: no reminder to the customer, back to the team after 72 hours.
mails.length = 0;
const waited30 = ['code', 'captcha'].map((reason) => role('waiting-customer', reason, { hours: 30, takenBy: null }));
const waited80 = ['code', 'captcha'].map((reason) => role('waiting-customer', reason, { hours: 80, takenBy: null }));
sql.prepare("DELETE FROM automation_state WHERE key LIKE 'applydesk-remind%'").run();
const jobs = [];
await worker.scheduled(fiveMinutes(), env, { waitUntil(job) { jobs.push(job); } });
await Promise.all(jobs);
assert.deepEqual(toCustomer(), [], 'no reminder asks the customer for a code or a CAPTCHA');
for (const id of waited30) assert.equal(queue(id).state, 'waiting-customer');
for (const id of waited80) assert.equal(queue(id).state, 'needs-person', 'after 72 hours the team has the role back');
// A message with a code in it is not kept, and the answer names no box.
const refused = msg(await call('/api/support', { method: 'POST', headers: person('c-role'), data: { message: 'My verification code is 482913' } }, 422));
assert.match(refused, /never need one from you/i);
assert.doesNotMatch(refused, /box|dashboard/i);
console.log('Passed log-in codes and CAPTCHAs: no email, no box, no route to the customer; the team reads the codes from the job mailbox.');

// ---------- 4. Saving the details is enough; paused and stopped stay off until somebody starts again ----------
customer('c-save');
assert.equal((await save('c-save')).service.mode, 'active', 'the first save turns the service on');
assert.equal(row('c-save').cv_id, 'cv-c-save');
assert.equal(saved('c-save').roles, 'Data Analyst');
customer('c-nocv', { cv: false });
const noCv = await save('c-nocv');
assert.deepEqual([noCv.service.mode, row('c-nocv')], [null, undefined], 'a CV is still needed');
assert.deepEqual(noCv.items.filter((item) => item.required && item.status !== 'done').map((item) => item.why), ['Upload your CV.'], 'and nothing else');
await save('c-save', { roles: '' }, 422);
// The start button needs a CV too: a customer can delete it while the service is paused.
customer('c-gone');
await save('c-gone');
await setMode('c-gone', 'paused');
sql.prepare("DELETE FROM candidate_cvs WHERE candidate_id = 'c-gone'").run();
assert.match(msg(await setMode('c-gone', 'active', 409)), /upload your cv/i);
assert.equal(row('c-gone').mode, 'paused');
// A page that is still open in a browser may send ticks of consent. The details keep none of them, and the whole form of such a page is refused.
const old = { consent: 'gradharbour-delegated-v1', confirmed: true, apply: true, tailor: true, cvId: 'cv-c-save' };
assert.equal((await save('c-save', old)).service.mode, 'active');
const kept = row('c-save');
assert.deepEqual(Object.keys(old).filter((key) => key in saved('c-save')), [], 'no consent is stored');
const oldForm = { ...details, ...old, roles: 'Chef', mode: 'active', revision: revision('c-save') };
assert.match(msg(await call(SERVICE, { method: 'PUT', headers: person('c-save'), data: oldForm }, 409)), /reload this page/i);
assert.deepEqual(row('c-save'), kept, 'a refused form changes nothing');
for (const mode of ['paused', 'withdrawn']) {
  await setMode('c-save', mode);
  sql.prepare("DELETE FROM service_mail WHERE candidate_id = 'c-save'").run();
  assert.equal((await save('c-save', { roles: 'Data Analyst, ' + mode })).service.mode, mode, 'saving details does not start a ' + mode + ' service');
  assert.equal(row('c-save').mode, mode);
  assert.equal(saved('c-save').roles, 'Data Analyst, ' + mode, 'the new details are kept');
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE candidate_id = 'c-save'").get().n, 0, 'no email: nothing went on or off');
  assert.equal((await setMode('c-save', 'active')).mode, 'active', 'one press starts it again from ' + mode);
  assert.equal(saved('c-save').roles, 'Data Analyst, ' + mode, 'with the saved details');
}
await setMode('c-routes', 'active', 409);
console.log('Passed the details form: saving is enough, paused and stopped stay off, one press starts again.');

// ---------- 5. A new CV needs no confirmation ----------
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const before = row('c-save');
const uploaded = (await call('/api/cv', { method: 'POST', headers: { ...person('c-save'), 'content-type': 'application/pdf', 'x-filename': 'new.pdf' }, body: pdf }, 201)).cv;
assert.notEqual(uploaded.id, 'cv-c-save');
assert.equal(row('c-save').cv_id, uploaded.id, 'the service uses the new CV at once');
assert.deepEqual([row('c-save').mode, row('c-save').revision], [before.mode, before.revision], 'and nothing else changed');
assert.equal((await mine('c-save')).cv.id, uploaded.id);
await setMode('c-save', 'paused');
assert.equal((await setMode('c-save', 'active')).mode, 'active', 'start again works with the new CV');
assert.equal(row('c-save').cv_id, uploaded.id);
customer('c-first', { cv: false });
await call('/api/cv', { method: 'POST', headers: { ...person('c-first'), 'content-type': 'application/pdf', 'x-filename': 'first.pdf' }, body: pdf }, 201);
assert.equal(row('c-first'), undefined, 'a CV alone does not turn anything on');
console.log('Passed a new CV: the service uses it at once, nobody confirms anything.');

// ---------- 6. The team turns the service on without ticks ----------
const STAFF = (id) => '/api/staff/candidates/' + id + '/application-service';
customer('c-team');
assert.equal((await call(STAFF('c-team'), { method: 'PUT', headers: admin, data: { ...details, mode: 'active', revision: 0, channel: 'whatsapp-call' } })).mode, 'active');
customer('c-team-nocv', { cv: false });
assert.match(msg(await call(STAFF('c-team-nocv'), { method: 'PUT', headers: admin, data: { ...details, mode: 'active', revision: 0, channel: 'phone' } }, 422)), /upload the customer's cv/i);
for (const mode of ['paused', 'withdrawn', 'active']) await call(STAFF('c-team'), { method: 'PUT', headers: admin, data: { ...details, mode, revision: revision('c-team'), channel: 'email' } });
const teamMails = mails.filter((mail) => mail.to === 'c-team@example.com').map((mail) => mail.subject + '\n' + mail.text);
assert.equal(teamMails.length, 4, 'the customer is told each time');

// ---------- 7. The details checklist asks for details only ----------
const list = await mine('c-save');
assert.deepEqual([...new Set(list.items.map((item) => item.group))],
  ['Contact', 'Right to work', 'Job wanted', 'Experience and education', 'More answers', 'CV', 'Job email'], 'no "Consents" group');
assert.ok(!list.items.some((item) => /consent|account-access/.test(item.key)), 'no item asks for a consent');
assert.doesNotMatch(JSON.stringify(list), /consent|account-?access/i, 'the answer carries no consent');
assert.equal(list.complete, true, JSON.stringify(list.items.filter((item) => item.required && item.status !== 'done')));
await setMode('c-save', 'paused');
assert.equal((await mine('c-save')).complete, true, 'a pause does not make the details incomplete');
await setMode('c-save', 'active');
const setup = { missingFor: (await call('/api/staff/candidates/c-nocv/autopilot', { headers: admin })).autopilot };
assert.equal(setup.missingFor.state, 'missing-cv');
assert.ok(setup.missingFor.missing.includes('Application Support is not turned on yet.'), JSON.stringify(setup.missingFor.missing));
console.log('Passed the team form and the checklist: no ticks, no consents.');

// ---------- 8. No text asks the customer to approve, to give permission to apply or to send a code ----------
const ASKS = [/withdr(?:aw|ew|awn|awing|awal)[^.<>\n]{0,30}\b(?:permission|approval|consent)\b(?! to marketing)/i, /\b(?:application|delegated) permission\b(?!s)/i,
  /\bpermission (?:to|for)\b[^.<>\n]{0,30}\b(?:apply|submit|tailor|use them)\b/i, /\bwithin the permission you give\b/i, /\bconfirm(?:ed|s)? (?:your |my |the |their )?profile(?: and permission)?\b/i,
  /\b(?:customer|client|you)(?:'s|s|r)? (?:has not |have not |must |should |can |will )?(?:approve[sd]?|agreed|agree)\b(?! to be contacted)/i,
  /\b(?:customer|client|your)(?:'s|s)? (?:approval|consent|say-so|permission to apply)\b(?! to marketing)/i, /\bwait(?:s|ing)? for the (?:client|customer) to (?:approve|agree|confirm)\b/i,
  /\bsend our team a log-in code\b/i, /\bneeds a log-in code\b/i, /\bcode box\b/i, /\bneeds? reconfirmation\b/i, /\bconfirm your (?:replacement|new) cv\b/i];
// Said on purpose: the contract, the law's right to withdraw consent to marketing, and that the customer approves nothing.
const FINE = [/because you agreed to career tips and offers/gi, /withdraw consent(?=\. Not happy| or request removal)/gi, /marketing emails only with your consent/gi, /your agreed (?:application support |support )?period/gi,
  /you agree to the service/gi, /(?:client|customer) approves no(?:thing| role)/gi];
const PAGES = [...(await readdir(new URL('../dist/', import.meta.url))).filter((name) => (name.endsWith('.html') || /^(?:portal|customer|application-service|staff)[\w-]*\.js$/.test(name) || name === 'llms.txt')).map((name) => 'dist/' + name),
  ...['service-access', 'customer-setup', 'customer-dashboard', 'customer-view', 'job-updates', 'funnel-emails', 'candidates', 'activity', 'knowledge-seed',
    'application-service', 'details-checklist', 'application-jobs', 'applydesk-autopilot', 'agents', 'form-details', 'founder-ops']
    .map((name) => 'server/' + name + '.mjs'),
  ...['CLAUDE.md', 'docs/gradharbour.md', 'tools/gradharbour.py', 'gradharbour/run.py', 'gradharbour/rules/COMPANY.md', 'gradharbour/rules/CV-RULES.md',
    'gradharbour/rules/PLAYBOOK.md', 'gradharbour/rules/RUN.md'].map((name) => 'applyjet/' + name)];
const found = [];
for (const path of PAGES) {
  const lines = (await read(path)).split('\n');
  for (const [index, line] of lines.entries()) for (const ask of ASKS) {
    const hit = FINE.reduce((text, fine) => text.replace(fine, ''), line).match(ask);
    if (hit) found.push(path + ':' + (index + 1) + ' "' + hit[0] + '"');
  }
}
assert.deepEqual(found, [], 'text that asks the customer to decide or to approve:\n' + found.join('\n'));
for (const text of teamMails) for (const ask of ASKS) assert.doesNotMatch(text, ask);
for (const text of mails.map((mail) => mail.subject + '\n' + mail.text)) assert.doesNotMatch(text, /your permission to apply|log-in code for/i);
console.log('Passed the texts: ' + PAGES.length + ' files and every email ask the customer for nothing but their details.');
