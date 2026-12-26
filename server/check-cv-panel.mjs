import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// One tailored CV with its score and its parts (GET /api/staff/cvs/:id, server/cv-panel.mjs), and the Word copy of it: for the team only,
// one call to the database, nothing of another customer, and a part that was never sent is left out and never shown as a zero.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let asked = [];
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  exec() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { asked.push(this.query); return this.exec().results[0] || null; }
  async all() { asked.push(this.query); return this.exec(); }
  async run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  asked.push(queries.map((query) => query.query).join('\n;\n'));
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.exec()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map();
const BUCKET = { put(key, bytes) { files.set(key, new Uint8Array(bytes)); }, get(key) { const bytes = files.get(key); return bytes ? { body: bytes, arrayBuffer: async () => bytes.slice().buffer } : null; }, delete(key) { files.delete(key); } };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com'), mate = as('mate', 'mate@example.com'), booker = as('booker', 'booker@example.com');
const aoife = as('aoife', 'aoife@example.com'), brian = as('brian', 'brian@example.com');
let ip = 0;
async function raw(path, { method = 'GET', data, headers = owner } = {}, status = 200) {
  asked = [];
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined }), env);
  if (response.status !== status) assert.equal(response.status, status, method + ' ' + path + ' ' + (await response.text()).slice(0, 400));
  return response;
}
const call = async (path, options, status) => { const text = await (await raw(path, options, status)).text(); return text ? JSON.parse(text) : {}; };
const put = (query, ...args) => sql.prepare(query).run(...args);
const minutes = (count) => new Date(Date.now() + count * 60000).toISOString();

for (const [headers, name] of [[aoife, 'Aoife Byrne'], [brian, 'Brian Kelly']]) {
  await call('/api/account', { method: 'POST', headers });
  await call('/api/me/details', { method: 'PUT', headers, data: { values: { name, locations: 'Dublin', educationLevel: 'master', roles: 'Analyst', skills: 'SQL' } } });
}
for (const [email, role] of [['mate@example.com', 'admin'], ['booker@example.com', 'bookings']]) await call('/api/staff/access', { method: 'PUT', data: { email, role, enabled: true } });
for (const id of ['aoife', 'brian']) {
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)", id, minutes(-900));
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)", id + ':as', id, minutes(-900), minutes(-900));
}
put("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('aoife', 'aoife-own', 'Aoife CV.pdf', 9, ?)", minutes(-800));
const role = (id, candidate, company, more = {}) => {
  put("INSERT INTO matches (id, candidate_id, company, role, location, notes, url, decision, created_at) VALUES (?, ?, ?, ?, 'Dublin', '', ?, ?, ?)", id, candidate, company, more.role || 'Data Analyst', more.url || 'https://jobs.example.com/' + id, more.decision || 'pending', minutes(-600));
  if (more.state !== null) put('INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, candidate, more.state || 'ready-to-decide', minutes(-500), minutes(-500));
};
const cv = (id, candidate, match, at, { score = null, kind = null, detail = null, missing = null, run = null, letter = null } = {}) => {
  put('INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind, ats_detail_json, ats_missing_json, run_id, cover_letter_text) VALUES (?, ?, ?, ?, 9, ?, ?, ?, ?, ?, ?, ?)',
    id, candidate, match, id + '.pdf', minutes(at), score, kind, detail && JSON.stringify(detail), missing && JSON.stringify(missing), run, letter);
  put('UPDATE matches SET review_cv_id = ? WHERE id = ?', id, match);
};
role('m1', 'aoife', 'Harbour Bank Ltd', { url: 'https://careers.harbourbank.example.ie/jobs/7' });
role('b1', 'brian', 'Harbour Bank Limited');
cv('old', 'aoife', 'm1', -400);
cv('plain', 'aoife', 'm1', -300, { score: 72, kind: 'ats-hound' });
const full = { technical: { pct: 90, got: 18, total: 20 }, abilities: { pct: 82, got: 9, total: 11 }, other: { pct: null, got: null, total: null }, title: { detected: 'Data Analyst', inCv: true }, degree: { ok: false, note: 'A degree in statistics is asked for' },
  audit: { score: 78, verdict: 'one date is missing' }, pages: 1, humanize: 2, scorer: 'ATS Hound 2026.12', rules: 'p12.a4', goal: 88, keywords: { found: 38, total: 40 }, matched: ['sql', 'python'], checks: [{ name: 'read_back', ok: true, note: null }, { name: 'moon phase', ok: false, note: 'never heard of' }] };
cv('new', 'aoife', 'm1', -200, { score: 86, kind: 'ats-hound', detail: full, missing: ['power bi', 'looker'], run: 'r-1', letter: 'Dear team,\nI write about the role.' });
cv('brians', 'brian', 'b1', -100, { score: 64, kind: 'requirements' });
for (const [id, email, company, domain, kind, title] of [['c1', 'hr@harbourbank.example.ie', 'Harbour Bank', 'example.ie', 'hr', null], ['c2', 'jobs@harbourbank.example.ie', 'Harbour Bank DAC', 'other.example', 'inbox', null], ['c3', 'x@else.example', 'Harvest Foods', 'else.example', 'hr', null]])
  put("INSERT INTO hiring_contacts (id, email, full_name, title, company, company_domain, kind, job_function, verification, synced_by, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, 'printed', 'test', ?, ?)", id, email, title, company, domain, kind, minutes(-90), minutes(-90));

// ---------- The whole answer ----------
const panel = await call('/api/staff/cvs/new', { headers: mate });
const work = asked.filter((query) => query.includes('application_cv_versions'));
assert.equal(work.length, 1, 'the CV and everything around it is one call to the database');
assert.deepEqual({ ...panel.cv, createdAt: null }, { id: 'new', filename: 'new.pdf', createdAt: null, bytes: 9, word: null, letter: 'Dear team,\nI write about the role.', letterFiles: null, runId: 'r-1', rules: 'p12.a4' });
assert.deepEqual(panel.customer, { id: 'aoife', name: 'Aoife Byrne' });
assert.deepEqual(panel.role, { id: 'm1', company: 'Harbour Bank Ltd', role: 'Data Analyst', jobUrl: 'https://careers.harbourbank.example.ie/jobs/7', decision: 'pending', queue: 'ready-to-decide' });
assert.deepEqual([panel.score.kind, panel.score.scorer, panel.score.value, panel.score.goal, panel.score.lowest, panel.score.pages], ['ats-hound', 'ATS Hound 2026.12', 86, 88, 60, 1], 'the goal the CV was measured against, and the lowest score of today');
assert.deepEqual(panel.score.parts, [{ name: 'Technical skills', pct: 90, got: 18, total: 20 }, { name: 'Abilities', pct: 82, got: 9, total: 11 }], 'a part that came without numbers is left out');
assert.deepEqual([panel.score.keywords, panel.score.matched, panel.score.missing], [{ found: 38, total: 40 }, ['sql', 'python'], ['power bi', 'looker']]);
assert.deepEqual(panel.score.checks, [{ name: 'title', ok: true, note: 'Data Analyst' }, { name: 'degree', ok: false, note: 'A degree in statistics is asked for' }, { name: 'wording', ok: false, note: '2 phrases to rewrite' },
  { name: 'read_back', ok: true, note: null }, { name: 'moon phase', ok: false, note: 'never heard of' }], 'a check nobody here knows is passed on as it came');
assert.deepEqual(panel.score.audit, { score: 78, verdict: 'one date is missing' });
assert.deepEqual(panel.versions.map((row) => [row.id, row.value, row.kind]), [['new', 86, 'ats-hound'], ['plain', 72, 'ats-hound'], ['old', null, null]], 'newest first, and a CV without a score has none');
assert.equal(panel.own, 'aoife-own');
assert.equal(panel.contacts, 2, 'by the domain of the advert, or by the name of the company however it is written');
assert.deepEqual(panel.improve, { order: null, no: null, takeBack: false });
assert(!JSON.stringify(panel).includes('brian'), 'nothing of the other customer');

// ---------- An older CV answers with what is there ----------
const plain = await call('/api/staff/cvs/plain');
assert.deepEqual([plain.score.value, plain.score.goal, plain.score.lowest], [72, 85, 60]);
assert.deepEqual([plain.score.scorer, plain.score.parts, plain.score.keywords, plain.score.matched, plain.score.missing, plain.score.checks, plain.score.audit, plain.score.pages], [null, [], null, null, null, [], null, null]);
const old = await call('/api/staff/cvs/old');
assert.deepEqual([old.score.value, old.score.kind, old.cv.letter, old.cv.runId, old.cv.rules], [null, null, null, null, null]);
for (const answer of [plain, old]) assert(!/:0[,}\]]/.test(JSON.stringify(answer)), 'nothing that is not known is a zero');
const other = await call('/api/staff/cvs/brians');
assert.deepEqual([other.customer.id, other.own, other.score.kind, other.score.goal, other.score.lowest, other.versions.map((row) => row.id)], ['brian', null, 'requirements', null, null, ['brians']], 'the goal of the other scorer is not in the settings');
// "File checked" only where the server looked itself, not because a tool sent such a name.
put("UPDATE application_cv_versions SET files_checked = 1 WHERE id = 'plain'");
assert.deepEqual((await call('/api/staff/cvs/plain')).score.checks, [{ name: 'traces', ok: true, note: null }]);
put("UPDATE application_cv_versions SET files_checked = 0 WHERE id = 'plain'");
put("UPDATE application_cv_versions SET ats_detail_json = '[1', ats_missing_json = '{' WHERE id = 'brians'");
assert.deepEqual((await call('/api/staff/cvs/brians')).score.parts, [], 'a damaged report is no report');

// ---------- The customer's own goal and lowest score ----------
put("INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES ('aoife', '{\"resume.limits.ats\":70,\"resume.limits.aim\":90}', 1, 'owner@example.com', ?)", minutes(-5));
const own = await call('/api/staff/cvs/plain');
assert.deepEqual([own.score.goal, own.score.lowest], [90, 70]);
assert.equal((await call('/api/staff/cvs/new')).score.goal, 88, 'the goal it was measured against stays');
// A row of the Apply queue and the tabs of the customer get the same limits as the ring in the panel: one CV has one verdict on a screen.
const rowLimits = async (id) => (await call('/api/staff/apply-queue/' + id)).item.atsLimits;
assert.deepEqual(await rowLimits('m1'), { goal: 88, lowest: 70 });
put("UPDATE matches SET review_cv_id = 'plain' WHERE id = 'm1'");
assert.deepEqual(await rowLimits('m1'), { goal: 90, lowest: 70 });
put("UPDATE matches SET review_cv_id = 'new' WHERE id = 'm1'");
assert.equal(await rowLimits('b1'), null, 'the other scorer has limits of its own');
assert.deepEqual((await call('/api/staff/apply-queue')).items.map((item) => [item.matchId, item.atsLimits]).sort(), [['b1', null], ['m1', { goal: 88, lowest: 70 }]]);
assert.deepEqual((await call('/api/staff/candidates/aoife/progress')).cvLimits, { goal: 90, lowest: 70 });
assert.deepEqual((await call('/api/staff/candidates/brian/progress')).cvLimits, { goal: 85, lowest: 60 });
assert(!JSON.stringify(await call('/api/progress', { headers: aoife })).includes('cvLimits'), 'not for the customer');

// ---------- "Improve CV": why it cannot be asked for ----------
const improve = async () => (await call('/api/staff/cvs/new')).improve;
const { asked: [order] } = await call('/api/staff/engine/orders', { method: 'POST', data: { kind: 'cv', customers: ['aoife'], matchId: 'm1', note: 'Name the reporting job' } }, 201);
const open = await improve();
assert.deepEqual([open.order.id, open.order.askedBy, open.order.note, open.no], [order.id, 'owner@example.com', 'Name the reporting job', null]);
assert.match(open.order.said, /^Asked (on \d+ \w+ )?at \d\d:\d\d$/);
await call('/api/staff/engine/orders/' + order.id, { method: 'DELETE' });
assert.equal((await improve()).order, null);
put("UPDATE matches SET decision = 'approved' WHERE id = 'm1'");
assert.deepEqual(await improve(), { order: null, no: null, takeBack: true }, 'the approval would go');
put("UPDATE applydesk_queue SET state = 'ready-to-apply', taken_by = 'mate@example.com', taken_at = ? WHERE match_id = 'm1'", minutes(-1));
assert.match((await improve()).no, /^mate@example\.com is working on this role now\.$/);
put("UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = 'm1'");
put("UPDATE matches SET decision = 'declined' WHERE id = 'm1'");
assert.match((await improve()).no, /declined/);
put("UPDATE matches SET decision = 'pending', closed_at = ? WHERE id = 'm1'", minutes(-1));
assert.match((await improve()).no, /closed/);
put("UPDATE matches SET closed_at = NULL WHERE id = 'm1'");
// What it says is what the order itself answers.
const refusal = async () => (await call('/api/staff/engine/orders', { method: 'POST', data: { kind: 'cv', customers: ['aoife'], matchId: 'm1' } })).refused[0].why;
for (const [off, on] of [["UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'aoife'", "UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'"],
  ["UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'aoife'", "UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'"],
  ["UPDATE customer_services SET expires_on = '2025-02-01' WHERE candidate_id = 'aoife'", "UPDATE customer_services SET expires_on = '2099-12-31' WHERE candidate_id = 'aoife'"]]) {
  put(off);
  const { no } = await improve();
  assert(no, 'a reason after: ' + off);
  assert.equal(no, await refusal());
  assert.equal((await call('/api/staff/cvs/brians')).improve.no, null, 'the other customer goes on');
  put(on);
}

// ---------- The Word copy ----------
await call('/api/staff/cvs/new/word', {}, 404);
put("UPDATE application_cv_versions SET docx_key = 'candidate-cv-docx/new', docx_filename = 'Aoife Byrné CV.docx', docx_bytes = 4 WHERE id = 'new'");
assert.deepEqual((await call('/api/staff/cvs/new')).cv.word, { filename: 'Aoife Byrné CV.docx', bytes: 4 });
await call('/api/staff/cvs/new/word', {}, 404); // The file itself is gone.
files.set('candidate-cv-docx/new', new Uint8Array([1, 2, 3, 4]));
const word = await raw('/api/staff/cvs/new/word');
assert.deepEqual([...new Uint8Array(await word.arrayBuffer())], [1, 2, 3, 4]);
assert.equal(word.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
assert.match(word.headers.get('content-disposition'), /^attachment; filename="Aoife Byrn_ CV\.docx"; filename\*=UTF-8''Aoife%20Byrn%C3%A9%20CV\.docx$/);
assert.equal(word.headers.get('cache-control'), 'private, no-store');
assert.deepEqual({ ...sql.prepare("SELECT actor_email, subject_id FROM staff_activity WHERE action = 'CV downloaded'").get() }, { actor_email: 'owner@example.com', subject_id: 'new' }, 'a download is written down');

// ---------- Who may not ---------
for (const path of ['/api/staff/cvs/new', '/api/staff/cvs/new/word']) {
  for (const headers of [aoife, brian, booker]) await call(path, { headers }, 403);
  await call(path, { headers: {} }, 401);
  await call(path, { method: 'POST', data: {} }, 405);
}
for (const id of ['nothing', 'aoife-own', '%27', 'm1']) { await call('/api/staff/cvs/' + id, {}, 404); await call('/api/staff/cvs/' + id + '/word', {}, 404); }
put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', ?)", minutes(-1));
for (const path of ['/api/staff/cvs/new', '/api/staff/cvs/old', '/api/staff/cvs/new/word']) await call(path, {}, 404);
await call('/api/staff/cvs/brians');

// ---------- 200 customers and 2,000 waiting roles: the Apply queue opens with a few rows and a few calls to the database ----------
const QUEUE = '/api/staff/apply-queue';
sql.exec(`DELETE FROM applydesk_queue; WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 199) INSERT INTO candidates (id, email, created_at) SELECT 'busy' || i, 'busy' || i || '@example.com', '2026-01-01' FROM n;
  INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) SELECT id, 'Busy ' || id, 'Dublin', '', '', '', '', '2026-01-01' FROM candidates WHERE id LIKE 'busy%';
  INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) SELECT id, 'active', 1, 'cv', '{}', '2026-01-01' FROM candidates WHERE id LIKE 'busy%';
  INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) SELECT 'svc-' || id, id, 'application-support', '2025-01-01', '2099-12-31', 'x', '2026-01-01', 'x', '2026-01-01' FROM candidates WHERE id LIKE 'busy%';
  WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1999) INSERT INTO matches (id, candidate_id, company, role, location, notes, url, decision, created_at, fit_json)
    SELECT 'r' || i, 'busy' || (i % 200), 'Company ' || i, 'Analyst', 'Dublin', '', 'https://jobs.example.com/r/' || i, 'pending', '2026-01-01', json_object('score', i % 101) FROM n;
  INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) SELECT id, candidate_id, 'ready-to-decide', '2026-01-01', '2026-01-01' FROM matches WHERE id LIKE 'r%' AND candidate_id LIKE 'busy%';
  WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1499) INSERT INTO matches (id, candidate_id, company, role, location, notes, url, decision, created_at, fit_json)
    SELECT 'done' || i, 'busy' || (i % 200), 'Past ' || i, 'Analyst', 'Dublin', '', '', 'declined', '2026-01-01', json_object('score', i % 101) FROM n;
  INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) SELECT id, candidate_id, 'closed', strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', '+' || substr(id, 5) || ' minutes'), '2026-01-01' FROM matches WHERE id LIKE 'done%'`);
for (const [query, rows] of [['?limit=11', 11], ['?limit=11&sort=fit', 11], ['?limit=11&sort=cv', 11], ['?limit=11&customer=busy7', 10], ['?limit=11&search=Company+1234', 1], ['?state=ready-to-decide&from=8&limit=53', 53]]) {
  const answer = await call(QUEUE + query);
  assert.equal(answer.items.filter((item) => item.state !== 'closed').length, rows, query + ' answers with only the rows it shows');
  assert.ok(asked.length <= 6, query + ' asked the database ' + asked.length + ' times');
  assert.ok(JSON.stringify(answer).length < 80000, query + ' is a small answer: ' + JSON.stringify(answer).length);
  if (query.includes('search')) continue; // a search looks at every role
  // The finished roles only ever become more. Opening the queue, or reading it again, never reads them all: they are found by an index, newest first.
  const steps = asked.flatMap((batch) => batch.split('\n;\n')).filter((one) => /applydesk_queue|FROM candidates/.test(one)).map((one) => [one, sql.prepare('EXPLAIN QUERY PLAN ' + one).all().map((step) => step.detail)]);
  for (const [one, plan] of steps) {
    assert.ok(!plan.some((step) => /^SCAN (q|applydesk_queue)\b/.test(step)), query + ' reads the whole queue: ' + one);
    if (/state_at DESC/.test(one)) assert.ok(!plan.some((step) => /USE TEMP B-TREE FOR ORDER BY/.test(step)), query + ' sorts all the finished roles: ' + plan.join('; '));
  }
}
const start = await call(QUEUE + '?limit=2&sort=fit');
assert.deepEqual([start.counts['ready-to-decide'], start.counts.closed, start.items.filter((item) => item.state === 'closed').map((item) => item.matchId)], [2000, 1001, ['done1499', 'done1498']],
  'finished roles are counted up to 1,000 and stand newest first, whatever the order of the open ones is');
assert.deepEqual(start.customers.find((one) => one.id === 'busy7'), { id: 'busy7', name: 'Busy busy7', open: 10 });
assert.equal((await call(QUEUE + '?customer=busy7')).counts.closed, 8, 'the numbers of one customer are whole');
assert.ok((await call(QUEUE + '/count')).hands >= 2000);
assert.ok(asked.length <= 4, 'the number on the tab is a count, not a list');
const many = Array.from({ length: 100 }, (_, i) => 'r' + i);
assert.equal((await call(QUEUE + '/decline', { method: 'POST', data: { roles: many, reason: 'level' } })).declined.length, 100);
assert.ok(asked.length <= 6, 'one Decline for 100 roles asked the database ' + asked.length + ' times, not once per role');
console.log('CV panel checks passed: the whole answer in one call, older CVs without zeros, unknown checks, goals, orders, the Word copy, who may not look, and the Apply queue with 2,000 waiting roles.');
