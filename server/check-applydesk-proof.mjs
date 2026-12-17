import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Apply Desk v2 proof of sending (job engine v2, P2, PR B; migration 0045). A role recorded as applied is "Submitted, not confirmed"
// until the employer's side confirmed receipt and the proof is kept: a screenshot of the thank-you page or the status, or the
// confirmation email in the job mailbox. The proof row keeps the fingerprints of the exact CV and letter sent. Adding proof is for
// named people only and audited; screenshots are served to staff only; rows and files are deleted with the customer and the
// screenshots follow the one-year clean-up without undoing "Sent with proof". Fictional people only; nothing leaves the check.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/proof-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { proofFromMail: applydeskProofFromMail, retention: retentionRun, state: applydeskProofState };\nexport default createWorker('));
const { __probe, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- The migration only adds ----------
const migrations = new URL('../drizzle/', import.meta.url);
const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
assert.ok(names.includes('0045_proofs_answers.sql'), '0045 is there');
assert.ok((await readFile(new URL('meta/_journal.json', migrations), 'utf8')).includes('0045_proofs_answers'), '0045 is in the journal');
assert.match((await readFile(new URL('0045_proofs_answers.sql', migrations), 'utf8')).replace(/--.*$/gm, ''),
  /^\s*CREATE TABLE applydesk_proofs[^;]+;\s*CREATE INDEX[^;]+;\s*CREATE TABLE applydesk_answers[^;]+;\s*CREATE INDEX[^;]+;\s*$/, 'the migration only adds');

const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
for (const name of names) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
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
const BUCKET = {
  async put(key, body) { files.set(key, body); },
  async get(key) { return files.has(key) ? { body: files.get(key) } : null; },
  async delete(key) { files.delete(key); },
};
const env = { DB, BUCKET, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com',
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30) };
globalThis.fetch = async () => new Response('{"id":"e"}', { status: 200 }); // team email: nothing leaves the check
const origin = 'https://gradharbour.example';
const as = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200, raw = false) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  if (raw) { assert.equal(response.status, status, method + ' ' + path); return response; }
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
const SHA = 'a'.repeat(64);
const LETTER = 'Dear team, I would like to apply.';
function readyRole(id, company = 'Initech') {
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, 'eva', ?, 'SDR', 'Dublin', ?, '', ?)").run(id, company, 'https://careers.example.com/jobs/' + id, at);
  sql.prepare(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, sha256, cover_letter_text, created_at)
    VALUES (?, 'eva', ?, 'tailored.pdf', 10, ?, ?, ?)`).run('v-' + id, id, SHA, LETTER, at);
  sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
  sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, route, state_at, updated_at) VALUES (?, 'eva', 'ready-to-apply', 'company-portal', ?, ?)").run(id, at, at);
  sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, 'owner@example.com', ?)").run('applydesk-open:' + id, at);
}
const QUEUE = '/api/staff/apply-queue';
const item = async (id) => (await call(QUEUE, { headers: owner })).items.find((i) => i.matchId === id);
const proofOf = (id) => call(QUEUE + '/' + id + '/proof', { headers: owner });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]).toString('base64');

// A confirmation number alone: recorded as applied, Submitted, not confirmed; the CV and letter fingerprints are kept.
readyRole('p1');
await call(QUEUE + '/p1/move', { method: 'POST', headers: owner, data: { to: 'applied', confirmation: 'REF-1001' } });
let view = await proofOf('p1');
assert.equal(view.state, 'unconfirmed', 'a number without a kept screenshot is not proof');
assert.deepEqual([view.proof.receipt, view.proof.receiptText, view.proof.cvSha256, view.proof.hasScreenshot],
  ['thank-you', 'Confirmation number: REF-1001', SHA, false]);
assert.equal(view.proof.letterSha256, createHash('sha256').update(LETTER).digest('hex'), 'the letter sent is fingerprinted');
assert.equal((await item('p1')).proof, 'unconfirmed', 'the queue shows Submitted, not confirmed');
// Adding proof: named people only, a thank-you needs its screenshot, the image must be a real PNG or JPEG.
await call(QUEUE + '/p1/proof', { method: 'POST', headers: owner, data: { receipt: 'thank-you' } }, 422);
await call(QUEUE + '/p1/proof', { method: 'POST', headers: owner, data: { receipt: 'guess', screenshot: PNG } }, 422);
await call(QUEUE + '/p1/proof', { method: 'POST', headers: owner, data: { receipt: 'thank-you', screenshot: Buffer.from('<svg/>').toString('base64') } }, 422);
await call(QUEUE + '/p1/proof', { method: 'POST', headers: owner, data: { receipt: 'thank-you', receiptText: 'code 482913', screenshot: PNG } }, 422);
await call(QUEUE + '/p1/proof', { method: 'POST', headers: as('eva'), data: { receipt: 'thank-you', screenshot: PNG } }, 403);
view = await call(QUEUE + '/p1/proof', { method: 'POST', headers: owner, data: { receipt: 'thank-you', receiptText: 'Thanks for applying, Eva', screenshot: PNG } });
assert.equal(view.state, 'sent', 'a receipt with its screenshot: Sent with proof');
assert.equal((await item('p1')).proof, 'sent');
const key = sql.prepare("SELECT screenshot_key AS k FROM applydesk_proofs WHERE match_id = 'p1'").get().k;
assert.match(key, /^applydesk-proof\/eva\/p1-manual-[0-9a-f]{8}\.png$/);
assert.ok(files.has(key), 'the screenshot is in the file store');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Apply Desk added proof of sending: thank-you'").get().n, 1, 'audited');
const image = await call(QUEUE + '/p1/proof/screenshot', { headers: owner }, 200, true);
assert.equal(image.headers.get('content-type'), 'image/png');
await call(QUEUE + '/p1/proof/screenshot', { headers: as('eva') }, 403, true);
await call(QUEUE + '/p1/proof', { headers: as('eva') }, 403);
// A role not yet applied cannot get proof.
readyRole('p0', 'Nothing Yet Ltd');
await call(QUEUE + '/p0/proof', { method: 'POST', headers: owner, data: { receipt: 'email' } }, 409);
// The confirmation email in the job mailbox is proof on its own.
readyRole('p2', 'Mailco');
await call(QUEUE + '/p2/move', { method: 'POST', headers: owner, data: { to: 'applied', screenSeen: true } });
assert.equal((await proofOf('p2')).state, 'unconfirmed');
await __probe.proofFromMail(DB, { id: 'applydesk-system', email: 'applydesk@system', isAgent: true }, { matchId: 'p2', candidateId: 'eva' }, new Date().toISOString());
view = await proofOf('p2');
assert.deepEqual([view.state, view.proof.receipt], ['sent', 'email']);
assert.equal(__probe.state(null, 'mail'), 'sent', 'roles proved by email before this table count too');
assert.equal(__probe.state(null, 'screen'), 'unconfirmed');
// The screenshot clean-up after a year removes the file and the key, but the role stays Sent with proof.
sql.prepare("UPDATE applydesk_proofs SET updated_at = '2020-01-01T00:00:00.000Z' WHERE match_id = 'p1'").run();
await __probe.retention(env);
assert.ok(!files.has(key), 'the old screenshot is removed');
assert.equal(sql.prepare("SELECT screenshot_key AS k FROM applydesk_proofs WHERE match_id = 'p1'").get().k, null);
assert.equal((await proofOf('p1')).state, 'sent', 'still Sent with proof');
// The customer's export lists the proof; deleting the customer removes the rows and the screenshot files.
readyRole('p3', 'Thirdco');
await call(QUEUE + '/p3/move', { method: 'POST', headers: owner, data: { to: 'applied', confirmation: 'REF-3003' } });
await call(QUEUE + '/p3/proof', { method: 'POST', headers: owner, data: { receipt: 'ats-status', screenshot: PNG } });
const exported = await call('/api/application-service/export', { headers: as('eva') });
assert.deepEqual(exported.proofs.map((p) => p.matchId).sort(), ['p1', 'p2', 'p3']);
assert.ok(!JSON.stringify(exported.proofs).includes('applydesk-proof/'), 'the export says a screenshot exists, not where it is kept');
const admin = await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8');
assert.match(admin, /DELETE FROM applydesk_proofs WHERE candidate_id=\?',id\), \/\/ before the CV versions/, 'deletion removes the proof rows before the CV versions');
assert.match(admin, /UNION SELECT screenshot_key FROM applydesk_proofs/, 'deletion removes the proof screenshots from the file store');
// The customer never sees a role as sent while the team still shows "Submitted, not confirmed": until proof exists the
// role stays "Being prepared" on the dashboard, out of the Applications list, and no "Application sent" draft is made.
readyRole('w1', 'Waitco');
await call(QUEUE + '/w1/move', { method: 'POST', headers: owner, data: { to: 'applied', confirmation: 'REF-5005' } });
assert.equal((await proofOf('w1')).state, 'unconfirmed');
const eva = as('eva');
const customerView = async () => {
  const match = (await call('/api/matches', { headers: eva })).matches.find((m) => m.id === 'w1');
  const listed = (await call('/api/applications', { headers: eva })).applications.some((a) => a.matchId === 'w1');
  const progress = (await call('/api/progress', { headers: eva })).applications.find((a) => a.id === 'w1');
  return { awaiting: Boolean(match.awaitingProof), listed, stage: progress.stage };
};
assert.deepEqual(await customerView(), { awaiting: true, listed: false, stage: 'approved' }, 'not confirmed: the customer sees Being prepared');
const waitApp = sql.prepare("SELECT id FROM applications WHERE match_id = 'w1'").get().id;
await call('/api/applications/' + waitApp + '/history', { headers: eva }, 404);
const teamApps = await call('/api/staff/applications?candidateId=eva', { headers: owner });
assert.ok(teamApps.applications.some((a) => a.matchId === 'w1'), 'the team still sees the recorded application');
const portal = await readFile(new URL('../dist/portal.js', import.meta.url), 'utf8');
assert.match(portal, /const sent = \(match\) => match\.applicationRecorded && !match\.awaitingProof;/, 'the portal counts a role as sent only with proof');
assert.match(portal, /match\.awaitingProof \? badge\('approved', 'Being prepared'\)/, 'a role waiting for proof shows Being prepared');
const mailer = await readFile(new URL('./customer-mail.mjs', import.meta.url), 'utf8');
assert.match(mailer, /app-sent:' \|\| a\.id\)\s+AND NOT \$\{APPLYDESK_AWAITING_PROOF\('m\.id'\)\}/, 'no Application sent draft before proof');
await call(QUEUE + '/w1/proof', { method: 'POST', headers: owner, data: { receipt: 'thank-you', screenshot: PNG } });
assert.equal((await proofOf('w1')).state, 'sent');
assert.deepEqual(await customerView(), { awaiting: false, listed: true, stage: 'submitted' }, 'confirmed: the customer sees it as sent');
// The backend sections of the staff Apply queue: these words, this order; a view over the queue states (they never widen).
function decideRole(id, createdAt) {
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, 'eva', ?, 'SDR', 'Dublin', ?, '', ?)").run(id, 'Co ' + id, 'https://careers.example.com/jobs/' + id, createdAt);
  sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, route, state_at, updated_at) VALUES (?, 'eva', 'ready-to-decide', 'company-portal', ?, ?)").run(id, createdAt, createdAt);
}
decideRole('s-new', new Date(Date.now() - 600000).toISOString());
decideRole('s-old', new Date(Date.now() - 2 * 3600000).toISOString());
readyRole('s-prep', 'Prepco');
readyRole('s-unconf', 'Unconfco');
await call(QUEUE + '/s-unconf/move', { method: 'POST', headers: owner, data: { to: 'applied', confirmation: 'REF-4004' } });
const board = await call(QUEUE, { headers: owner });
assert.deepEqual(board.sections.map((s) => s.label), ['New in the last hour', 'Scored', 'Closed or duplicate', 'Being prepared', 'Needs a person',
  'Waiting on customer', 'Submitted, not confirmed', 'Sent with proof', 'Hiring contacts']);
assert.equal(board.sections.at(-1).link, '/staff#hiring-contacts', 'Hiring contacts links to the contacts page');
assert.equal(board.sections.at(-1).count, undefined, 'Hiring contacts is a link, not a queue state');
const sectionOf = Object.fromEntries(board.items.map((it) => [it.matchId, it.section]));
assert.equal(sectionOf['s-new'], 'new', 'found in the last hour');
assert.equal(sectionOf['s-old'], 'scored', 'found earlier');
assert.equal(sectionOf['s-prep'], 'preparing');
assert.equal(sectionOf['s-unconf'], 'unconfirmed', 'a number alone is not proof');
assert.equal(sectionOf.p1, 'sent');
assert.equal(board.sections.filter((s) => s.count !== undefined).reduce((n, s) => n + s.count, 0), Object.values(board.counts).reduce((n, c) => n + c, 0),
  'every queue row is in exactly one section');
const onlyNew = await call(QUEUE + '?section=new', { headers: owner });
assert.deepEqual(onlyNew.items.map((it) => it.matchId), ['s-new']);
assert.ok((await call(QUEUE + '?section=sent', { headers: owner })).items.every((it) => it.section === 'sent'));
await call(QUEUE + '?section=contacts', { headers: owner }, 422);
await call(QUEUE + '?section=bogus', { headers: owner }, 422);
assert.deepEqual(sql.prepare("SELECT DISTINCT state FROM applydesk_queue ORDER BY 1").all().map((r) => r.state).filter((st) =>
  !['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'].includes(st)), [], 'no new queue state');
const migrationText = names.map((name) => name).join(' ');
assert.ok(!/section/i.test(migrationText), 'sections need no migration');
// The customer's words follow the team's sections: a role in Submitted, not confirmed is Being prepared for the customer,
// and only a role in Sent with proof is Sent.
const customerMatches = Object.fromEntries((await call('/api/matches', { headers: eva })).matches.map((m) => [m.id, m]));
assert.equal(customerMatches['s-unconf'].applicationRecorded && !customerMatches['s-unconf'].awaitingProof, false, 'Submitted, not confirmed is not Sent for the customer');
assert.equal(Boolean(customerMatches['s-unconf'].awaitingProof), true);
assert.equal(Boolean(customerMatches.p1.awaitingProof), false, 'Sent with proof is Sent for the customer');
assert.match(portal, /sent\(match\) \? badge\('submitted', 'Sent'\) : match\.awaitingProof \? badge\('approved', 'Being prepared'\)/, 'the customer badge says Sent only with proof');
// The staff page: proof and answers panels, labels only (no example text in any box).
const page = await readFile(new URL('../dist/staff-apply-queue.js', import.meta.url), 'utf8');
for (const words of ["'Proof of sending '", "'aq-contacts-link'", "'Show roles in section'", "'Sent with proof'", "'Submitted, not confirmed'", "'Answers to approve'", "'Add proof'", "path(item, 'proof')", "BASE + '/answers"]) {
  assert.ok(page.includes(words), 'the staff page has ' + words);
}
assert.doesNotMatch(page, /placeholder/i, 'form boxes carry labels only');
console.log('Apply Desk proof checks passed');
