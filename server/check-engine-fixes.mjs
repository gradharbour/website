import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

// Job engine fixes (company audit 16 Dec 2026, section 4): the agent link reads the customer's form answers (38), refuses a CV
// under the ATS floor or past the daily cap (47) and a new CV on a role the team already approved (40), keeps the cover letter
// per CV for the form (42), drops a duplicate only for the same employer AND the same job title (54), sorts more employer mail
// (49), reads a "Log in" link in a page header as no sign-in wall (50), counts a submit only with a confirmation (43), and the
// old second engine finds no jobs unless it is switched on (55). Fictional people only.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/engine-fixes-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { mailKind: jobReplyKind, cloudCheck: applydeskCloudCheck, confirmed: applydeskSubmitConfirmed, duplicateOf: applydeskDuplicateOf,'
  + ' cloudInput: applydeskCloudInput, pack: applydeskPack };\nexport default createWorker('));
const { __probe, default: worker } = await import(probeFile.href);
await rm(probeFile);

const sql = new DatabaseSync(':memory:');
const decideRole = (id, decision) => sql.prepare("UPDATE matches SET decision = ?, decided_at = ? WHERE id = ? AND decision = 'pending'").run(decision, new Date().toISOString(), id);
sql.limits.compoundSelect = 5;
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
const files = new Map();
const BUCKET = { put(key, bytes) { files.set(key, new Uint8Array(bytes)); }, get(key) {
  const bytes = files.get(key);
  return bytes ? { body: bytes, arrayBuffer: async () => bytes.slice().buffer } : null;
}, delete(key) { files.delete(key); } };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
let key;
async function agent(path, { method = 'GET', data, body, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, authorization: 'Bearer ' + key,
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: body ?? (data ? JSON.stringify(data) : undefined) }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const hex = (index) => index.toString(16).padStart(32, '0');
const SCHEMA = 'gradharbour.applydesk.push.v2';
const at = new Date().toISOString();

// Two customers with the service on, a live paid service and the autopilot running. Eva's form answers are the ones she gave
// on the service form (application_permissions.profile_json), not her account profile. Both are written to the database here: a save of
// the details copies the form into the account profile, and this check needs the two to differ.
const FORM = { phone: '+353 85 000 0001', city: 'Dublin', visaType: 'stamp-1g', visaExpiry: new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10), sponsorship: 'needs', authorised: 'yes',
  noticePeriod: '1-month', expectedPay: 45000, minimumPay: 38000, roles: 'Sales Development Representative', locations: 'Dublin, Ireland',
  exclusions: 'Globex', answers: 'I heard about the role on the company site.' };
for (const [id, name, cap] of [['eva', 'Eva Example', 12], ['finn', 'Finn Example', 2]]) {
  await call('/api/account', { method: 'POST', headers: as(id, id + '@example.com') });
  sql.prepare(`INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at)
    VALUES (?, ?, 'Cork', 'MSc', 'Analyst', 'SQL', '', ?)`).run(id, name, at);
  sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', ?, ?)")
    .run(id, JSON.stringify(id === 'eva' ? FORM : {}), at);
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`).run(id + ':svc', id, at, at);
  sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES (?, 1, ?, ?, 1, 'owner@example.com', ?)")
    .run(id, cap, at, at);
}
key = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-engine' } }, 201)).key;
const E = { candidateId: 'eva', email: 'eva@example.com' };
const F = { candidateId: 'finn', email: 'finn@example.com' };
for (const person of [E, F]) for (const stage of ['find', 'tailor', 'apply']) await agent('/api/agent/leases', { method: 'POST', data: { ...person, stage } });

// 38: the agent context carries the form answers, so the run sees city, visa, sponsorship, phone, notice and pay.
const context = await agent('/api/agent/people/eva', { headers: { 'x-candidate-email': 'eva@example.com' } });
assert.deepEqual(context.form, FORM, 'the service form answers are in the context');
assert.equal(context.profile.location, 'Cork', 'the account profile is still there as it was');
assert.deepEqual((await agent('/api/agent/people/finn', { headers: { 'x-candidate-email': 'finn@example.com' } })).form, {}, 'no answers: an empty form');

// Matches to tailor for.
const sync = async (records) => (await agent('/api/agent/sync', { method: 'POST', data: { schema: SCHEMA, records } })).results;
let seq = 0;
const job = (person, n, extra = {}) => ({ key: hex(++seq), kind: 'match', ...person, company: 'Employer ' + n, role: 'Data Analyst', location: 'Dublin',
  url: 'https://jobs.example.com/' + person.candidateId + '/' + n, ...extra });
const matchOf = async (person, n, extra) => {
  const [made] = await sync([job(person, n, extra)]);
  assert.equal(made.state, 'created', JSON.stringify(made));
  return made.id;
};
const BASE_PDF = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF';
// Each upload is a different file (trailing whitespace only), so each has its own SHA-256; shas keeps the last one sent per job.
let pdfs = 0;
const pdf = () => Buffer.from(BASE_PDF + '\n'.repeat(++pdfs));
const shas = new Map();
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const upload = (person, n, score, status, extra = {}) => {
  const bytes = pdf();
  shas.set(person.candidateId + '/' + n, sha(bytes));
  return agent('/api/agent/cv', { method: 'PUT', body: bytes, headers: { 'content-type': 'application/pdf', 'x-record-key': hex(++seq),
    'x-candidate-id': person.candidateId, 'x-candidate-email': person.email, 'x-job-url': 'https://jobs.example.com/' + person.candidateId + '/' + n,
    'x-content-sha256': sha(bytes), 'x-ats-score': String(score), 'x-filename': 'cv.pdf', ...extra } }, status);
};

// 47: the ATS floor (85) is enforced by the server. A past application's CV (sent before the
// person joined) keeps its real score, and such a CV can never be used for a new application.
const m1 = await matchOf(E, 1);
assert.match((await upload(E, 1, 84, 422)).error, /85/);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM application_cv_versions WHERE match_id = ?').get(m1).n, 0, 'nothing saved under the floor');
const low = await upload(E, 1, 84, 201, { 'x-past-application': 'true' });
assert.equal(low.atsScore, 84);
decideRole(m1, 'approved');
const lowApply = (await sync([{ key: hex(++seq), kind: 'application', ...E, url: 'https://jobs.example.com/eva/1', cvSha256: shas.get('eva/1') }]))[0];
assert.equal(lowApply.status, 409, JSON.stringify(lowApply));
assert.match(lowApply.error, /85/);
const m2 = await matchOf(E, 2);
const good = await upload(E, 2, 85, 201);
assert.equal(good.atsScore, 85, 'exactly the floor passes');

// 40: a new CV for a role the team already approved is refused (it would put the decision back to pending), and the decision stays.
decideRole(m2, 'approved');
assert.match((await upload(E, 2, 92, 409)).error, /approved/);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(m2).decision, 'approved');
assert.equal(sql.prepare('SELECT review_cv_id FROM matches WHERE id = ?').get(m2).review_cv_id, good.id, 'the approved CV stays the one to send');

// 47: the daily cap (applydesk_autopilot.daily_cap, else 12) is enforced on the server: Finn's cap is 2 tailored CVs today.
for (const n of [1, 2, 3]) await matchOf(F, n);
await upload(F, 1, 90, 201);
await upload(F, 2, 90, 201);
assert.match((await upload(F, 3, 90, 429)).error, /daily cap/i);
sql.prepare("UPDATE applydesk_autopilot SET daily_cap = 3 WHERE candidate_id = 'finn'").run();
await upload(F, 3, 90, 201);
const roster = await agent('/api/agent/roster');
assert.equal(roster.people.find((person) => person.candidateId === 'finn').builtToday, 3);

// 42: the cover letter's text, per CV version this agent uploaded, kept for the form.
const cover = (id, text, status, person = E) => agent('/api/agent/cv/' + id + '/cover-letter', { method: 'POST', data: { ...person, text } }, status);
const m3 = await matchOf(E, 3);
const cv3 = await upload(E, 3, 88, 201);
const letter = 'Dear hiring team,\n\nI would like to apply for the Data Analyst role.\n\nEva Example';
await cover(cv3.id, '', 422);
await cover(cv3.id, 'x'.repeat(6001), 422);
await cover(cv3.id, letter, 404, F);
await cover('no-such-cv', letter, 404);
assert.deepEqual(await cover(cv3.id, letter, 201), { state: 'created', id: cv3.id });
assert.deepEqual(await cover(cv3.id, letter, 200), { state: 'duplicate', id: cv3.id });
assert.equal(sql.prepare('SELECT cover_letter_text AS text FROM application_cv_versions WHERE id = ?').get(cv3.id).text, letter);
await agent('/api/agent/leases/release', { method: 'POST', data: { ...E, stage: 'tailor' } });
await cover(cv3.id, letter + ' Again.', 409);
await agent('/api/agent/leases', { method: 'POST', data: { ...E, stage: 'tailor' } });
// The cloud browser and the apply pack hand it on.
decideRole(m3, 'approved');
sql.prepare("UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = ?").run(m3);
const input = await __probe.cloudInput(DB, { match_id: m3, candidate_id: 'eva' });
assert.equal(input.coverLetter, letter, 'the cloud browser gets the cover letter');
const pack = await __probe.pack(DB, { id: 'owner', email: 'owner@example.com', isOwner: true }, m3);
assert.equal(pack.coverLetter, letter, 'the apply pack shows the cover letter');
// Once the application is recorded, the letter is locked like the CV.
await sync([{ key: hex(++seq), kind: 'application', ...E, url: 'https://jobs.example.com/eva/3', cvSha256: shas.get('eva/3') }]);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applications WHERE match_id = ?').get(m3).n, 1, 'applied with the 88 CV');
await cover(cv3.id, letter + ' Changed.', 409);
assert.deepEqual(await cover(cv3.id, letter, 200), { state: 'duplicate', id: cv3.id });
// A CV without a letter answers null, as before.
assert.equal((await __probe.cloudInput(DB, { match_id: m2, candidate_id: 'eva' })).coverLetter, null);

// 54: a duplicate is the same employer AND the same job title (SDR = Sales Development Representative), not the whole employer.
const m4 = await matchOf(E, 4, { company: 'Acme Ireland Ltd', role: 'Sales Development Representative (SDR)' });
const cv4 = await upload(E, 4, 90, 201);
decideRole(m4, 'approved');
await sync([{ key: hex(++seq), kind: 'application', ...E, url: 'https://jobs.example.com/eva/4', cvSha256: shas.get('eva/4') }]);
assert.ok(cv4.id);
const sameTitle = await matchOf(E, 5, { company: 'ACME, Limited', role: 'SDR' });
const otherTitle = await matchOf(E, 6, { company: 'Acme', role: 'Account Executive' });
assert.deepEqual(await __probe.duplicateOf(DB, 'eva', sameTitle), { company: 'Acme Ireland Ltd', on: sql.prepare("SELECT COALESCE(submitted_on, substr(created_at, 1, 10)) AS d FROM applications WHERE match_id = ?").get(m4).d });
assert.equal(await __probe.duplicateOf(DB, 'eva', otherTitle), null, 'another job at the same employer is not a duplicate');
assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(sameTitle).state, 'closed');
assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(otherTitle).state, 'ready-to-decide');

// 49: the answers to an application that we sent by email are read by the rules of every employer's email (check-mail-rules.mjs). What those do not say for sure
// is 'review': a person reads it. The website's own lists of words, which took a phone screen or a calendar title for an interview, are gone.
for (const [subject, snippet, kind] of [
  ['Next steps for your application', 'We would like to arrange a short call with you.', 'interview'],
  ['Your application to Acme', 'We would like to invite you to a phone screen with our recruiter.', 'review'],
  ['Invitation: Chat with Acme @ Tue 3pm - 3:30pm (IST)', 'You have been invited to the following event.', 'review'],
  ['Acme: next stage', 'Please complete the online test by Friday. You will find the HackerRank link below.', 'assessment'],
  ['Your Codility assessment', '', 'review'],
  ['Good news from Acme', 'We are delighted to offer you the position of Data Analyst.', 'offer'],
  ['Thank you for applying', 'Thank you for applying. Next steps: our team will review your application.', 'receipt'],
  ['Update on your application', 'Unfortunately we will not be moving forward. Thank you for your interest.', 'review'],
  ['Update on your application', 'Unfortunately, you have not been selected for this position.', 'rejected'],
  ['Interview cancelled: Data Analyst', 'We have to cancel the interview.', 'interview-cancelled'],
  ['Your availability', 'When are you free next week?', 'availability'],
  ['Update on your application', 'A note about our office opening hours.', 'review'],
]) assert.equal(__probe.mailKind({ id: 'a1', company: 'Acme', role: 'Data Analyst' }, 'Acme Talent <talent@acme.example>', subject, snippet), kind, subject + ' / ' + snippet);

// 50: a "Log in" link in the page header is not a sign-in wall; a real wall still is.
assert.equal(__probe.cloudCheck({ flags: [], text: 'Careers  Jobs  Log in\nData Analyst\nApply for this job\nFirst name\nEmail' }), null);
assert.equal(__probe.cloudCheck({ flags: [], text: 'Home | Sign in | Search jobs\nApply now' }), null);
assert.equal(__probe.cloudCheck({ flags: ['password-field'], text: 'Sign in' }), 'sign-in');
for (const text of ['Please log in to continue', 'Sign in to apply', 'You must sign in before you apply', 'Log in required']) {
  assert.equal(__probe.cloudCheck({ flags: [], text }), 'sign-in', text);
}

// 43: a submit counts only with a confirmation: thank-you text that was not there before, a confirmation address, or the form gone
// with no errors. Any other change is not proof.
const page = (url, text) => url + '\n' + text;
const form = { formGone: false, invalid: false, errors: false };
assert.ok(__probe.confirmed(page('https://jobs.example/apply', 'Apply. Name. Email.'), page('https://jobs.example/apply', 'Thank you for applying! We will be in touch.'), form));
assert.ok(__probe.confirmed(page('https://jobs.example/apply', 'Apply'), page('https://jobs.example/apply/confirmation', 'Done'), form));
assert.ok(__probe.confirmed(page('https://jobs.example/apply', 'Apply'), page('https://jobs.example/apply', 'We have it.'), { formGone: true, invalid: false, errors: false }));
assert.ok(!__probe.confirmed(page('https://jobs.example/apply', 'Apply'), page('https://jobs.example/apply', 'Apply. This field is required.'), { formGone: false, invalid: true, errors: true }), 'a validation error is not a confirmation');
assert.ok(!__probe.confirmed(page('https://jobs.example/apply', 'Apply'), page('https://jobs.example/apply', 'Loading...'), { formGone: true, invalid: false, errors: true }), 'form gone with an error message is not one');
assert.ok(!__probe.confirmed(page('https://jobs.example/apply', 'Thank you for your interest. Apply below.'), page('https://jobs.example/apply', 'Thank you for your interest. Apply below. Phone is invalid.'), form), 'thank-you text already on the page before Submit is not proof');
assert.ok(!__probe.confirmed(page('https://jobs.example/apply/confirmation-step', 'Apply'), page('https://jobs.example/apply/confirmation-step', 'Apply 2'), form), 'an address that did not change is not proof');

// 55: the old second engine (server/application-jobs.mjs) finds no jobs and starts no new work unless GRADHARBOUR_OLD_ENGINE is on.
const boardCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url || input);
  if (url.includes('greenhouse.io')) { boardCalls.push(url); return Response.json({ jobs: [] }); }
  return realFetch(input, init);
};
Object.assign(env, { GRADHARBOUR_SERVICE_RUN_KEY: 'r'.repeat(40), GRADHARBOUR_GREENHOUSE_BOARDS: JSON.stringify([{ token: 'acme', employer: 'Acme', employerKey: 'acme' }]) });
const tick = () => call('/api/background/application-service', { method: 'POST', headers: { authorization: 'Bearer ' + 'r'.repeat(40) } });
// A job it found before it was switched off stays as it is: the engine adds no role to a customer's list, so the Apply queue misses none.
sql.prepare(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at)
  VALUES ('old-find', 'eva', 'acme:1', ?, 'matched', 'Found earlier.', 1, '2000-01-01')`).run(JSON.stringify({ employerKey: 'acme', requisition: '1', company: 'Acme',
  role: 'Sales Development Representative', location: 'Dublin', country: 'IE', active: true, url: 'https://job-boards.greenhouse.io/acme/jobs/1', publicBoard: 'acme' }));
const oldFind = () => sql.prepare("SELECT state FROM delegated_work WHERE id = 'old-find'").get().state;
const roleCount = () => sql.prepare('SELECT COUNT(*) AS n FROM matches').get().n;
const rolesBefore = roleCount();
assert.equal((await tick()).discovery, 'retired');
assert.equal(boardCalls.length, 0, 'no job board is read while the old engine is off');
assert.deepEqual([oldFind(), roleCount()], ['matched', rolesBefore], 'and no role is added');
env.GRADHARBOUR_OLD_ENGINE = 'on';
await tick();
assert.ok(boardCalls.length > 0, 'switched on, it reads the boards as before');
assert.equal(oldFind(), 'skipped', 'and takes up the job it had found');
globalThis.fetch = realFetch;

console.log('Engine fixes check passed: form answers, ATS floor, daily cap, approved roles kept, cover letters, duplicates by employer and title, reply sorting, header log-in links, confirmed submits, old engine off.');
