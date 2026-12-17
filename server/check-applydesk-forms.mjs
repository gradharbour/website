import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Form answers, decline learning and results by source (company audit 16 Dec 2026, section 4, items 45 and 56).
// Part 1: the answer plan (applydeskFormPlan) answers dropdowns, radio buttons and check boxes from the customer's saved answers
// only, never ticks a consent or an opt-in (consent is the person's, at the final submit step), reuses the team's approved answers on an exact match, and sends every question
// they do not cover to a person. Part 2: the worker: a decline needs a
// reason and keeps it, the agent context carries it, each match keeps where it was found, the results route counts by source and
// job-site system, and a cloud session with an unanswered question pauses for a person with a task, saving what it typed (never a
// secret). Part 3: a real local Chrome fills test forms: select, radio, check boxes, two steps with Next, and never presses Submit.
// Fictional people only.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/forms-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { plan: applydeskFormPlan, bank: applydeskFormBank, entries: applydeskFormEntries, sourceName: applydeskSourceName,'
  + ' systemOf: applydeskSystemOf, provider: applydeskBrowserProvider, reasons: APPLYDESK_DECLINE_REASONS, cloudInput: applydeskCloudInput };\nexport default createWorker('));
const { __probe, default: worker } = await import(probeFile.href);
await rm(probeFile);
const { plan, bank } = __probe;

// ---------- Part 1: the answer plan ----------
const B = bank({ authorised: 'yes', sponsorship: 'no', relocate: 'no', drivingLicence: 'yes', noticePeriod: '1-month', educationLevel: 'master',
  visaType: 'stamp-1g' });
assert.deepEqual(B, { authorised: 'yes', sponsorship: 'no', relocate: 'no', drivingLicence: 'yes', notice: '1 month', education: 'Master\'s degree',
  visa: 'Stamp 1G', diversity: 'prefer-not' }, 'the bank is the saved answers in the words forms use');
assert.deepEqual(bank({}), { authorised: null, sponsorship: null, relocate: null, drivingLicence: null, notice: null, education: null, visa: null,
  diversity: 'prefer-not' }, 'nothing saved: nothing invented');
const q = (kind, label, options = [], extra = {}) => ({ id: 'q' + label.length + kind, kind, label, options, required: true, answered: false, ...extra });
const one = (question, b = B) => plan([question], b);
const pick = (question, b) => one(question, b).answers[0]?.option ?? one(question, b).answers[0]?.value ?? one(question, b).answers[0]?.check ?? null;
// Dropdowns and radio buttons pick the option that says the saved answer.
assert.equal(pick(q('select', 'Will you now or in the future require visa sponsorship? *', ['Select one', 'Yes', 'No'])), 'No');
assert.equal(pick(q('select', 'Will you require sponsorship?', ['Yes', 'No']), bank({ sponsorship: 'needs' })), 'Yes');
assert.equal(pick(q('radio', 'Are you legally authorised to work in Ireland?', ['Yes', 'No'])), 'Yes');
assert.equal(pick(q('radio', 'Are you willing to relocate?', ['Yes, I am', 'No, I am not'])), 'No, I am not');
assert.equal(pick(q('select', 'What is your notice period?', ['Immediately', '2 weeks', '1 month', '3 months'])), '1 month');
assert.equal(pick(q('select', 'Highest level of education', ['Secondary', 'Bachelor\'s degree', 'Master\'s degree', 'PhD'])), 'Master\'s degree');
assert.equal(pick(q('select', 'Current visa status', ['EU citizen', 'Stamp 1G', 'Stamp 4'])), 'Stamp 1G');
assert.equal(pick(q('select', 'How did you hear about this role?', ['LinkedIn', 'Company website', 'Referral'])), 'Company website');
assert.equal(pick(q('checkboxes', 'Gender', ['Woman', 'Man', 'Non-binary', 'Prefer not to say'])), 'Prefer not to say', 'diversity: prefer not to say');
assert.equal(pick(q('checkbox', 'I hold a full driving licence')), true, 'a single box is ticked when the saved answer is yes');
assert.equal(pick(q('text', 'Are you legally entitled to work in Ireland?')), 'Yes');
// What the saved answers do not cover goes to a person. Nothing is guessed.
const unknown = (question, b = B) => one(question, b).unknown;
assert.deepEqual(unknown(q('select', 'Do you hold a forklift licence? *', ['Yes', 'No'])), ['Do you hold a forklift licence?'], 'an unknown question');
assert.deepEqual(unknown(q('select', 'Will you require sponsorship?', ['Yes', 'No']), bank({})), ['Will you require sponsorship?'], 'no saved answer');
assert.deepEqual(unknown(q('select', 'What is your notice period?', ['Two weeks', 'Four weeks'])), ['What is your notice period?'], 'no option says it');
// Consents: software never ticks one. A required consent is named for the person, who ticks it at the final submit step they
// approve; it is never offered to answer memory (asks), so no approved answer can tick it later. Opt-ins are never ticked.
assert.deepEqual(one(q('checkbox', 'I agree to the privacy notice')), { answers: [], unknown: ['I agree to the privacy notice'], asks: [] },
  'a required consent is the person\'s, at the final submit');
assert.deepEqual(one(q('checkbox', 'I agree to the privacy notice'), { memory: [{ question: 'I agree to the privacy notice', answer: 'Yes' }] }),
  { answers: [], unknown: ['I agree to the privacy notice'], asks: [] }, 'answer memory never ticks a consent');
assert.deepEqual(one(q('checkbox', 'Send me the newsletter and marketing emails', [], { required: false })), { answers: [], unknown: [], asks: [] }, 'an opt-in stays unticked');
assert.deepEqual(one(q('checkbox', 'Join our talent community for future opportunities', [], { required: true })),
  { answers: [], unknown: ['Join our talent community for future opportunities'], asks: [] }, 'a required opt-in is never ticked by software');
// Answer memory: the team's approved answer to the exact same question, and a dropdown only from its real options.
const M = { ...B, memory: [{ question: 'Do you hold a forklift licence?', answer: 'No' }, { question: 'Years of B2B sales experience', answer: '3' },
  { question: 'Preferred office', answer: 'Cork' }] };
assert.equal(pick(q('select', 'Do you hold a forklift licence? *', ['Yes', 'No']), M), 'No', 'an approved answer is reused on an exact match');
assert.equal(pick(q('text', 'Years of B2B sales experience'), M), '3');
assert.deepEqual(unknown(q('select', 'Do you hold a forklift licence today?', ['Yes', 'No']), M), ['Do you hold a forklift licence today?'], 'not the same words: not reused');
assert.deepEqual(unknown(q('select', 'Preferred office', ['Dublin', 'Galway']), M), ['Preferred office'], 'not one of the real options: not picked');
assert.deepEqual(one(q('select', 'Preferred office', ['Dublin', 'Galway']), M).asks, [{ question: 'Preferred office', kind: 'select', options: ['Dublin', 'Galway'] }],
  'the question is kept for the team with its real options');
assert.deepEqual(one(q('checkbox', 'I agree to the privacy notice', [], { required: false })), { answers: [], unknown: [], asks: [] }, 'an optional consent stays empty');
assert.deepEqual(unknown(q('checkbox', 'I will need sponsorship')), ['I will need sponsorship'], 'a required box the answer says no to');
assert.deepEqual(one(q('checkbox', 'I will need sponsorship', [], { required: false })), { answers: [], unknown: [], asks: [] }, 'optional and the answer is no: empty');
assert.deepEqual(unknown(q('checkboxes', 'Gender', ['Woman', 'Man'])), ['Gender'], 'diversity with no "prefer not" option waits');
assert.deepEqual(unknown(q('checkboxes', 'Gender', ['Woman', 'Prefer not to say']), { ...B, diversity: 'answer-own' }), ['Gender'], 'the customer answers it');
assert.deepEqual(unknown(q('file', 'Portfolio *')), ['Portfolio'], 'a required file other than the CV waits');
assert.deepEqual(unknown(q('combobox', 'Country *')), ['Country'], 'a search box with options waits');
assert.deepEqual(unknown(q('text', 'Tell us about a deal you closed *')), ['Tell us about a deal you closed'], 'a free-text question waits');
assert.deepEqual(one(q('text', 'Anything else?', [], { required: false })), { answers: [], unknown: [], asks: [] }, 'an optional question is left empty');
assert.deepEqual(one(q('select', 'Sponsorship?', ['Yes', 'No'], { answered: true })), { answers: [], unknown: [], asks: [] }, 'an answered question is left');
assert.deepEqual(plan('nonsense', B), { answers: [], unknown: [], asks: [] });
// Typed answers for the audit trail: known kinds only, never a secret, short values.
const typed = __probe.entries([
  { field: 'Email', kind: 'text', key: 'email', value: 'eva@example.com', step: 0 },
  { field: 'Password', kind: 'text', key: 'password', value: 'Pw-not-typed-1' },
  { field: 'Enter the code we sent', kind: 'text', value: 'ABC-123' },
  { field: 'Verification', kind: 'text', value: '482916' },
  { field: 'Anything', kind: 'text', value: '123456' },
  { field: 'Sponsorship', kind: 'select', key: 'sponsorship', value: 'No', step: 2 },
  { field: 'Long', kind: 'text', value: 'x'.repeat(900) },
  { field: 'Bad kind', kind: 'script', value: 'x' },
  { field: 'Empty', kind: 'text', value: '  ' },
]);
assert.deepEqual(typed.map((t) => t.field), ['Email', 'Sponsorship', 'Long'], 'secrets, codes, unknown kinds and empty values are dropped');
assert.equal(typed[1].step, 2);
assert.equal(typed[2].value.length, 500);
assert.deepEqual(__probe.entries('x'), []);
// Source names and job-site systems.
assert.deepEqual(['workday', 'Greenhouse', ' personio ', 'Some board', '', null].map(__probe.sourceName), ['Workday', 'Greenhouse', 'Personio', 'Other', null, null]);
assert.throws(() => __probe.sourceName('x'.repeat(41)), /40 characters/);
assert.deepEqual(['https://acme.wd3.myworkdayjobs.com/Careers/job/1', 'https://apply.workable.com/j/1', 'https://acme.jobs.personio.de/job/1',
  'https://boards.greenhouse.io/acme/jobs/1', 'https://careers.acme.example/1', 'not a link'].map(__probe.systemOf),
['Workday', 'Workable', 'Personio', 'Greenhouse', 'Employer site', 'Unknown']);
// The staff page offers the same decline reasons as the server accepts.
const page = await readFile(new URL('../dist/staff-apply-queue.js', import.meta.url), 'utf8');
for (const [id, label] of Object.entries(__probe.reasons)) assert.ok(page.includes(id + ": '" + label + "'") || page.includes("'" + id + "': '" + label + "'"), 'reason ' + id);
assert.match(page, /decision: 'decline', reason: reason\.value/, 'Decline sends the reason');
assert.match(page, /BASE \+ '\/results'/, 'the results section reads the results route');

// ---------- Part 2: the worker ----------
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
for (const name of names) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
assert.ok(names.includes('0042_job_sources_forms.sql'), 'the 0042 migration is there');
assert.ok((await readFile(new URL('meta/_journal.json', migrations), 'utf8')).includes('0042_job_sources_forms'), '0042 is in the journal');
assert.match(await readFile(new URL('0042_job_sources_forms.sql', migrations), 'utf8').then((text) => text.replace(/--.*$/gm, '')),
  /^\s*ALTER TABLE matches ADD COLUMN source[^;]+;\s*ALTER TABLE matches ADD COLUMN decline_reason[^;]+;\s*CREATE TABLE applydesk_form_entries[^;]+;\s*CREATE INDEX[^;]+;\s*$/,
  'the migration only adds');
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com',
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30) };
globalThis.fetch = async () => new Response('{"id":"e"}', { status: 200 }); // team email: nothing leaves the check
const origin = 'https://gradharbour.example';
const as = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
let key;
async function agent(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, authorization: 'Bearer ' + key,
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const at = new Date().toISOString();
const FORM = { phone: '+353 85 000 0001', city: 'Dublin', visaType: 'stamp-1g', sponsorship: 'no', authorised: 'yes', noticePeriod: '1-month',
  educationLevel: 'master', drivingLicence: 'yes', roles: 'Sales Development Representative', locations: 'Dublin, Ireland' };
for (const id of ['owner', 'desk']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
await call('/api/account', { method: 'POST', headers: as('eva') });
await call('/api/profile', { method: 'PUT', headers: as('eva'), data: { name: 'Eva Example', location: 'Dublin', educationLevel: 'MSc', targetRoles: 'SDR', skills: 'Sales', employmentPreferences: '' } });
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('eva', 'cv-eva', 'cv.pdf', 10, ?)").run(at);
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('eva', 'active', 1, 'cv-eva', ?, ?)").run(JSON.stringify(FORM), at);
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES ('eva:svc', 'eva', 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`).run(at, at);
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('eva', 1, 12, ?, 1, 'owner@example.com', ?)").run(at, at);
key = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-forms' } }, 201)).key;
const E = { candidateId: 'eva', email: 'eva@example.com' };
await agent('/api/agent/leases', { method: 'POST', data: { ...E, stage: 'find' } });
let seq = 0;
const hex = () => (++seq).toString(16).padStart(32, '0');
const sync = async (records) => (await agent('/api/agent/sync', { method: 'POST', data: { schema: 'gradharbour.applydesk.push.v2', records } })).results;
const job = (n, extra = {}) => ({ key: hex(), kind: 'match', ...E, company: 'Employer ' + n, role: 'Sales Development Representative', location: 'Dublin',
  url: 'https://jobs.example.com/eva/' + n, ...extra });

// 56: each match keeps where it was found; an unknown name is "Other"; a missing one stays empty; a long one is refused.
const made = await sync([job(1, { source: 'Workday', url: 'https://exampleco.wd3.myworkdayjobs.com/Careers/job/Dublin/SDR_R-1' }),
  job(2, { source: 'workable', url: 'https://apply.workable.com/j/AB12' }), job(3, { source: 'A board we never heard of' }), job(4), job(5, { source: 'x'.repeat(41) })]);
assert.deepEqual(made.map((r) => r.state + (r.status ? ' ' + r.status : '')), ['created', 'created', 'created', 'created', 'rejected 422'], JSON.stringify(made));
const src = (id) => sql.prepare('SELECT source FROM matches WHERE id = ?').get(id).source;
assert.deepEqual(made.slice(0, 4).map((r) => src(r.id)), ['Workday', 'Workable', 'Other', null]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM matches WHERE url = 'https://jobs.example.com/eva/5'").get().n, 0, 'nothing saved for a refused record');

// 56: a decline needs a reason, keeps it, and the agent context carries it.
for (const r of made.slice(0, 4)) {
  assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(r.id).state, 'ready-to-decide', 'a found role waits for the team');
}
const decide = (id, data, headers = owner, status = 200) => call('/api/staff/apply-queue/' + id + '/decide', { method: 'POST', headers, data }, status);
const [w, k, o, n] = made.map((r) => r.id);
assert.match((await decide(w, { decision: 'decline' }, owner, 422)).error, /^Say why: level, field, location, employer, pay, permission, language, other\.$/);
await decide(w, { decision: 'decline', reason: 'bored' }, owner, 422);
await decide(w, { decision: 'decline', reason: 'toString' }, owner, 422);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(w).decision, 'pending', 'a refused decline changes nothing');
await decide(w, { decision: 'decline', reason: 'pay' }, as('desk'), 403);
await decide(w, { decision: 'decline', reason: 'pay' });
assert.deepEqual({ ...sql.prepare('SELECT decision, decline_reason FROM matches WHERE id = ?').get(w) }, { decision: 'declined', decline_reason: 'pay' });
assert.equal((await decide(w, { decision: 'decline', reason: 'level' })).already, true, 'a second decline is no new decision');
assert.equal(sql.prepare('SELECT decline_reason FROM matches WHERE id = ?').get(w).decline_reason, 'pay', 'and does not change the reason');
await decide(k, { decision: 'decline', reason: 'employer' });
const context = await agent('/api/agent/people/eva', { headers: { 'x-candidate-email': 'eva@example.com' } });
const byId = Object.fromEntries(context.matches.map((m) => [m.id, m]));
assert.deepEqual([byId[w].declineReason, byId[k].declineReason, 'declineReason' in byId[o], 'declineReason' in byId[n]], ['pay', 'employer', false, false]);
// The customer's own pages never show the reason.
assert.ok(!JSON.stringify(await call('/api/matches', { headers: as('eva') })).includes('declineReason'), 'no reason on the customer\'s matches');
assert.ok(!JSON.stringify(await call('/api/matches', { headers: as('eva') })).match(/"pay"|decline_reason/), 'no reason column either');

// 56: results by source and by job-site system, for staff with operations access only.
await call('/api/staff/apply-queue/results', { headers: as('desk') }, 403);
await call('/api/staff/apply-queue/results', { headers: as('eva') }, 403);
const results = await call('/api/staff/apply-queue/results', { headers: owner });
const row = (list, name) => list.find((g) => g.name === name);
assert.deepEqual(row(results.bySource, 'Workday'), { name: 'Workday', found: 1, approved: 0, declined: 1, applied: 0, interviews: 0, offers: 0, rejected: 0 });
assert.deepEqual([row(results.bySource, 'Workable').declined, row(results.bySource, 'Other').found, row(results.bySource, 'Not recorded').found], [1, 1, 1]);
assert.deepEqual([row(results.bySystem, 'Workday').found, row(results.bySystem, 'Workable').found, row(results.bySystem, 'Employer site').found], [1, 1, 2]);
assert.deepEqual([...results.declineReasons].sort((a, b) => a.reason.localeCompare(b.reason)),
  [{ reason: 'employer', label: 'Not this employer', count: 1 }, { reason: 'pay', label: 'Pay too low', count: 1 }]);
assert.equal(results.days, 90);

// 45: a cloud session that meets a question with no saved answer pauses for a person: Needs a person, the questions named in
// the note and the staff task, what was typed saved without secrets, and Submit never pressed.
const fills = [];
let fillResult = {};
let pageLook = { text: 'Apply', flags: [], atReview: true };
const browser = {
  async open() { return { sessionId: 'ps-' + crypto.randomUUID().slice(0, 8) }; },
  async look() { return pageLook; },
  async fill(sessionId, input) { fills.push(input); return fillResult; },
  async liveView(sessionId) { return 'https://live.browser.example/view/' + sessionId; },
  async submit() { throw new Error('Submit must never be pressed in this check'); },
  async close() {},
};
await call('/api/staff/applydesk/settings', { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: false, parallel: 4, cloudLive: true } });
env.APPLYDESK_BROWSER = browser;
function readyRole(id) {
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, 'eva', 'Initech', 'SDR', 'Dublin', ?, '', ?)").run(id, 'https://apply.workable.com/j/' + id, at);
  sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES (?, 'eva', ?, 'tailored.pdf', 10, ?)").run('v-' + id, id, at);
  sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
  sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, route, state_at, updated_at) VALUES (?, 'eva', 'ready-to-apply', 'company-portal', ?, ?)").run(id, at, at);
  sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, 'owner@example.com', ?)").run('applydesk-open:' + id, at);
}
const start = (id) => call('/api/staff/apply-queue/' + id + '/cloud/start', { method: 'POST', headers: owner, data: {} });
readyRole('mq1');
fillResult = { filled: 3, cv: true, typed: [
  { field: 'Email', kind: 'text', key: 'email', value: 'eva@example.com', step: 0 },
  { field: 'Will you require sponsorship?', kind: 'select', key: 'sponsorship', value: 'No', step: 0 },
  { field: 'Account password', kind: 'text', key: 'password', value: 'never-kept-1', step: 0 },
  { field: 'Enter the code we emailed', kind: 'text', value: '493817', step: 0 }],
unanswered: ['Do you hold a forklift licence?', 'I agree to the privacy notice'] };
const paused = await start('mq1');
assert.equal(paused.session.state, 'paused');
assert.deepEqual(fills[0].bank, { ...__probe.bank(FORM), memory: [] }, 'the cloud input carries the bank from the customer\'s saved answers (no approved answers yet)');
const queued = sql.prepare('SELECT state, reason, note, task_id FROM applydesk_queue WHERE match_id = ?').get('mq1');
assert.deepEqual([queued.state, queued.reason], ['needs-person', 'unreadable']);
assert.equal(queued.note, 'Answer in the live view (no saved answer, so nothing was guessed): Do you hold a forklift licence?; I agree to the privacy notice');
const task = sql.prepare('SELECT title, notes, status FROM staff_tasks WHERE id = ?').get(queued.task_id);
assert.ok(task && task.status === 'todo', 'a task for the team');
assert.match(task.notes, /Note: Answer in the live view \(no saved answer, so nothing was guessed\): Do you hold a forklift licence\?/);
const saved = sql.prepare('SELECT field, kind, answer_key AS answerKey, value, step FROM applydesk_form_entries WHERE match_id = ? ORDER BY field').all('mq1').map((r) => ({ ...r }));
assert.deepEqual(saved, [{ field: 'Email', kind: 'text', answerKey: 'email', value: 'eva@example.com', step: 0 },
  { field: 'Will you require sponsorship?', kind: 'select', answerKey: 'sponsorship', value: 'No', step: 0 }], 'what was typed is kept, never a secret');
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM applydesk_form_entries').all()).match(/never-kept|493817/), 'no secret in the table');
// The same question answered by a person: Done, continue fills again and, with nothing left, the session is ready for review.
fillResult = { filled: 0, typed: [], unanswered: [] };
sql.prepare("UPDATE applydesk_queue SET taken_by = 'owner@example.com', taken_at = ? WHERE match_id = 'mq1'").run(new Date().toISOString());
const resumed = await call('/api/staff/apply-queue/mq1/cloud/continue', { method: 'POST', headers: owner, data: {} });
assert.equal(resumed.session.state, 'review', 'answered by a person: ready for the named person to approve');
// Every question covered: no pause, straight to review; a failed save never stops the session.
readyRole('mq2');
fillResult = { filled: 2, typed: [{ field: 'Email', kind: 'text', key: 'email', value: 'eva@example.com' }], unanswered: [] };
assert.equal((await start('mq2')).session.state, 'review');
assert.equal(sql.prepare("SELECT state FROM applydesk_queue WHERE match_id = 'mq2'").get().state, 'ready-to-apply');
readyRole('mq3');
fillResult = { typed: 'not a list', unanswered: 'nor this' };
assert.equal((await start('mq3')).session.state, 'review', 'a provider answer of the wrong shape saves nothing and still works');
// Answer memory: a required question nothing answers is kept as waiting for the team, once; a named person approves an answer
// (a dropdown only from its real options); an agent cannot; the next fill gets the approved answer.
readyRole('mq4');
fillResult = { filled: 1, typed: [], unanswered: ['Preferred office'], asks: [{ question: 'Preferred office', kind: 'select', options: ['Dublin', 'Galway'] },
  { question: 'x'.repeat(201), kind: 'text' }, { question: 'Bad kind', kind: 'script' }] };
assert.equal((await start('mq4')).session.state, 'paused');
let waiting = (await call('/api/staff/apply-queue/answers', { headers: owner })).answers;
assert.deepEqual(waiting.map((a) => [a.question, a.kind, a.options, a.state, a.company]), [['Preferred office', 'select', ['Dublin', 'Galway'], 'waiting', 'Initech']],
  'only well-formed questions are kept');
readyRole('mq5');
assert.equal((await start('mq5')).session.state, 'paused');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_answers WHERE question = 'Preferred office'").get().n, 1, 'kept once');
const decideAnswer = (id, data, headers = owner, status = 200) => call('/api/staff/apply-queue/answers/' + id, { method: 'POST', headers, data }, status);
const ask1 = waiting[0];
await decideAnswer(ask1.id, { action: 'approve', answer: 'Cork', version: ask1.version }, owner, 422); // not a real option
await decideAnswer(ask1.id, { action: 'approve', answer: 'Dublin', version: 99 }, owner, 409);
await agent('/api/staff/apply-queue/answers/' + ask1.id, { method: 'POST', data: { action: 'approve', answer: 'Dublin', version: ask1.version } }, 401); // an agent key does not open staff pages
await decideAnswer(ask1.id, { action: 'approve', answer: 'Dublin', version: ask1.version });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Apply Desk approved a form answer'").get().n, 1, 'the approval is audited');
assert.equal((await call('/api/staff/apply-queue/answers?state=approved', { headers: owner })).answers[0].answer, 'Dublin');
readyRole('mq6');
fillResult = { filled: 1, typed: [], unanswered: [] };
fills.length = 0;
await start('mq6');
assert.deepEqual(fills[0].bank.memory.map((m) => ({ ...m })), [{ question: 'Preferred office', answer: 'Dublin' }], 'the next form gets the approved answer');
await call('/api/staff/apply-queue/answers', { headers: as('eva') }, 403);
// The export and the deletion of an account include the typed answers.
const exported = await call('/api/application-service/export', { headers: as('eva') });
assert.deepEqual(exported.formEntries.map((e) => e.field).sort(), ['Email', 'Email', 'Will you require sponsorship?'], 'the account export lists them');
assert.ok(!JSON.stringify(exported).match(/decline_reason|declineReason/), 'the team\'s decline reason is a staff note: not in the export');
const admin = await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8');
assert.match(admin, /'applydesk_form_entries','applydesk_cloud_sessions'/, 'deleting an account deletes them before the sessions they point to');
assert.deepEqual(exported.formAnswers.map((a) => [a.question, a.answer, a.state]), [['Preferred office', 'Dublin', 'approved']], 'the export lists the kept form answers');
assert.match(admin, /'applydesk_answers','applydesk_form_entries'/, 'deleting an account deletes the kept answers');
assert.equal(env.GRADHARBOUR_SUBMISSIONS_ENABLED, undefined, 'the submissions switch is not touched');

// ---------- Part 3: a real Chrome on local test forms ----------
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((path) => path && existsSync(path));
if (!chromePath) {
  if (process.env.CI) throw new Error('No Chrome found for the forms check: set CHROME_PATH.');
  console.log('Apply Desk forms check: parts 1 and 2 passed; no local Chrome, so the form part was skipped.');
  process.exit(0);
}
const QUESTIONS = `<label for="sp">Will you now or in the future require visa sponsorship? *</label>
  <select id="sp" name="sp" required><option value="">Select one</option><option value="y">Yes</option><option value="n">No</option></select>
  <fieldset><legend>Are you legally authorised to work in Ireland? *</legend><label><input type="radio" name="rtw" value="1" required> Yes</label>
  <label><input type="radio" name="rtw" value="0"> No</label></fieldset>
  <fieldset><legend>Gender</legend><label><input type="checkbox" name="g" value="f"> Woman</label><label><input type="checkbox" name="g" value="m"> Man</label>
  <label><input type="checkbox" name="g" value="x"> Prefer not to say</label></fieldset>
  <label><input type="checkbox" name="dl"> I hold a full driving licence</label>
  <label>How did you hear about us? <select name="heard"><option value="">Choose</option><option>LinkedIn</option><option>Company website</option></select></label>
  <label><input type="checkbox" name="consent"> I agree to the privacy notice</label>`;
let posts = 0;
const pages = {
  '/one': `<!doctype html><title>Apply</title><form method="post" action="/done"><label>First name <input name="fn" required></label>
    <label>Last name <input name="ln" required></label><label>Email <input type="email" name="email" required></label>${QUESTIONS}
    <label>Account password <input type="password" name="pw"></label><button type="submit">Submit application</button></form>`,
  '/unknown': `<!doctype html><title>Apply</title><form method="post" action="/done"><label>Email <input type="email" name="email" required></label>
    <label>Phone <input name="phone" required></label><label for="fk">Do you hold a forklift licence? *</label>
    <select id="fk" name="fk" required><option value="">Select</option><option>Yes</option><option>No</option></select>
    <label><input type="checkbox" name="consent" required> I agree to the privacy notice *</label><button type="submit">Submit application</button></form>`,
  '/step1': `<!doctype html><title>Step 1</title><form method="get" action="/step2"><label>Email <input type="email" name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="submit">Next</button></form>`,
  '/step2': `<!doctype html><title>Step 2</title><form method="post" action="/done">${QUESTIONS}<button type="submit">Submit application</button></form>`,
  '/stuck-next': `<!doctype html><title>Step 1</title><form onsubmit="return false"><label>Email <input type="email" name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="button">Next</button></form>`,
  '/sign-in-next': `<!doctype html><title>Sign in</title><form method="get" action="/step2"><label>Email <input type="email" name="email" required></label>
    <label>Password <input type="password" name="password"></label><button type="submit">Continue</button></form>`,
};
const server = createServer((request, response) => {
  if (request.method === 'POST') { posts++; request.resume(); response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>Thank you</h1>'); return; }
  const body = pages[request.url.split('?')[0]];
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html' }).end(body || 'not found');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const local = 'http://127.0.0.1:' + server.address().port;
const profileDir = await mkdtemp(join(tmpdir(), 'gh-forms-check-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profileDir, '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
let socketUrl = null;
for (let i = 0; i < 100 && !socketUrl; i++) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  try { const [port, path] = (await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); socketUrl = `ws://127.0.0.1:${port}${path}`; } catch { /* starting */ }
}
assert.ok(socketUrl, 'Chrome started');
const connect = () => new Promise((resolve, reject) => {
  const socket = new WebSocket(socketUrl);
  socket.addEventListener('open', () => resolve(socket), { once: true });
  socket.addEventListener('error', () => reject(new Error('no connection')), { once: true });
});
const provider = __probe.provider({ acquire: async () => 'local', connect }, async () => null);
const peek = async (sessionId, expression) => {
  const socket = await connect();
  const reply = (id) => new Promise((resolve) => socket.addEventListener('message', function on(event) {
    const message = JSON.parse(event.data); if (message.id === id) { socket.removeEventListener('message', on); resolve(message.result); } }));
  socket.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: sessionId.split('|')[1], flatten: true } }));
  const { sessionId: pageSession } = await reply(1);
  socket.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression, returnByValue: true }, sessionId: pageSession }));
  const value = (await reply(2)).result.value;
  socket.close();
  return value;
};
const ANSWERS = `({ sp: document.querySelector('[name=sp]').value, rtw: document.querySelector('[name=rtw]:checked')?.value ?? null,
  g: [...document.querySelectorAll('[name=g]:checked')].map((e) => e.value), dl: document.querySelector('[name=dl]').checked,
  heard: document.querySelector('[name=heard]').value, consent: document.querySelector('[name=consent]').checked, pw: document.querySelector('[name=pw]')?.value ?? '' })`;
const WANT = { sp: 'n', rtw: '1', g: ['x'], dl: true, heard: 'Company website', consent: false, pw: '' };
const input = { fields: [{ key: 'email', value: 'eva@example.com' }, { key: 'first-name', value: 'Eva' }, { key: 'last-name', value: 'Example' },
  { key: 'full-name', value: 'Eva Example' }, { key: 'phone', value: '+353 85 000 0001' }], cv: null, coverLetter: null, bank: __probe.bank(FORM) };
try {
  for (const round of [1, 2]) {
    const { sessionId } = await provider.open({ url: local + '/one' });
    const result = await provider.fill(sessionId, input);
    assert.deepEqual(result.unanswered, [], 'round ' + round + ': every question is covered');
    assert.deepEqual(result.typed.map((t) => t.field), ['First name', 'Last name', 'Email', 'Will you now or in the future require visa sponsorship?',
      'How did you hear about us?', 'Are you legally authorised to work in Ireland?', 'Gender', 'I hold a full driving licence'], 'each answer under its question');
    assert.equal(result.steps, 1);
    assert.deepEqual(await peek(sessionId, ANSWERS), WANT, 'select, radio, check boxes and the licence box are set; consent and password left');
    assert.equal((await provider.look(sessionId)).atReview, true, 'ready for a person to review');
    const kinds = result.typed.map((t) => t.kind + ':' + (t.key || ''));
    for (const want of ['text:email', 'text:first-name', 'select:sponsorship', 'radio:right-to-work', 'checkboxes:diversity', 'checkbox:driving-licence', 'select:heard']) {
      assert.ok(kinds.includes(want), 'typed lists ' + want + ' in ' + kinds.join(','));
    }
    assert.ok(!JSON.stringify(result.typed).match(/password|privacy/i), 'no password box and no consent box in the typed answers');
    assert.equal(posts, 0, 'nothing was sent');
  }
  const unknownPage = await provider.open({ url: local + '/unknown' });
  const stopped = await provider.fill(unknownPage.sessionId, input);
  assert.deepEqual(stopped.unanswered, ['Do you hold a forklift licence?', 'I agree to the privacy notice'], 'the questions for a person, named');
  assert.deepEqual(stopped.asks.map((a) => a.question), ['Do you hold a forklift licence?'], 'and kept for the team to answer');
  assert.equal(await peek(unknownPage.sessionId, "document.querySelector('[name=fk]').value"), '', 'nothing guessed');
  assert.equal(await peek(unknownPage.sessionId, "document.querySelector('[name=consent]').checked"), false, 'consent never ticked by software');
  const steps = await provider.open({ url: local + '/step1' });
  const two = await provider.fill(steps.sessionId, input);
  assert.equal(two.steps, 2, 'Next was pressed once');
  assert.equal(await peek(steps.sessionId, 'location.pathname'), '/step2');
  assert.deepEqual(await peek(steps.sessionId, ANSWERS), WANT, 'the second page is answered the same way');
  assert.deepEqual([...new Set(two.typed.map((t) => t.step))], [0, 1], 'each answer is kept with its page');
  assert.equal((await provider.look(steps.sessionId)).atReview, true);
  assert.equal(posts, 0, 'Submit is never pressed: only Next');
  const stuck = await provider.open({ url: local + '/stuck-next' });
  const still = await provider.fill(stuck.sessionId, input);
  assert.equal(still.steps, 1, 'a Next that does not move the page on is pressed once, then a person looks');
  const signIn = await provider.open({ url: local + '/sign-in-next' });
  await provider.fill(signIn.sessionId, input);
  assert.equal(await peek(signIn.sessionId, 'location.pathname'), '/sign-in-next', 'Continue is never pressed on a page with a password box');
  assert.equal(await peek(signIn.sessionId, "document.querySelector('[name=password]').value"), '', 'and the password box stays empty');
  await provider.close('local');
  console.log('Apply Desk forms check passed: answer plan, decline reasons, results by source, paused questions with a task, typed answers, real forms with Next.');
} finally {
  chrome.kill();
  server.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(profileDir, { recursive: true, force: true }).catch(() => {});
}
