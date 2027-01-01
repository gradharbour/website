import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// Agent link and activity log (docs/AGENT-LINK.md): agent keys are owner-made and stored hashed; every agent call names
// one person by id AND email; one agent per person per step; record keys make syncs safe to repeat; jobs are compared
// by canonical link within one person; applications need the person's approval of the exact CV file; ATS scores are
// stored; one email is one person; and every change and sign-in gets a tracking id.
const sql = new DatabaseSync(':memory:');
// The team decides roles now (a customer's own approve or decline is refused), so setup that needs an approved or declined role writes it directly.
const decideRole = (id, decision) => sql.prepare('UPDATE matches SET decision = ?, decided_at = ? WHERE id = ? AND decision = \'pending\'').run(decision, new Date().toISOString(), id);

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
const mate = as('mate', 'mate@example.com');
const bookings = as('staff', 'bookings@example.com');
const alice = as('alice', 'alice@example.com');
const bob = as('bob', 'bob@example.com');
const carol = as('carol', 'carol@example.com');
const dave = as('dave', 'dave@example.com');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
// Agents call without a browser Origin, with their key as a bearer token.
let key1;
async function agent(path, { method = 'GET', data, body, headers = {}, key = key1 } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, ...(key ? { authorization: 'Bearer ' + key } : {}),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: body ?? (data ? JSON.stringify(data) : undefined) }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const hex = (index) => index.toString(16).padStart(32, '0');
const SCHEMA = 'gradharbour.applydesk.push.v2';
const A = { candidateId: 'alice', email: 'alice@example.com' };
const B = { candidateId: 'bob', email: 'bob@example.com' };

// What a customer types in the form of their dashboard, as far as these checks need it.
const saveDetails = (headers, values) => call('/api/me/details', { method: 'PUT', headers,
  data: { values: { locations: 'Dublin', educationLevel: 'master', roles: 'Analyst', skills: 'SQL', ...values } } });
// The roles on a customer's own dashboard, and one of them by the id of its match.
const rolesOf = async (headers) => (await call('/api/progress', { headers })).applications;
const progressOf = (list, id) => list.find((item) => item.id === id);

// People: Alice and Bob have the application service on, Carol paused it, Dave asked for deletion.
for (const [headers, name] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [dave, 'Dave']]) {
  await call('/api/account', { method: 'POST', headers });
  await saveDetails(headers, { name });
}
const permit = sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, 'cv', '{}', ?)");
for (const [id, mode] of [['alice', 'active'], ['bob', 'active'], ['carol', 'paused'], ['dave', 'active']]) permit.run(id, mode, new Date().toISOString());
sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('dave', new Date().toISOString());
// Paid services (migration 0025): everyone bought Application Support; Alice and Bob also the Career Launch Package.
const grantService = sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES (?, ?, ?, '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`);
for (const [id, service] of [['alice', 'application-support'], ['alice', 'career-launch'], ['bob', 'application-support'], ['bob', 'career-launch'],
  ['carol', 'application-support'], ['dave', 'application-support']]) grantService.run(id + ':' + service, id, service, new Date().toISOString(), new Date().toISOString());
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'mate@example.com', role: 'admin', enabled: true } });

// Agent keys: only the owner makes or revokes them; only the SHA-256 is stored; the key is shown once.
await call('/api/staff/agents', { method: 'POST', headers: mate, data: { name: 'desk-1' } }, 403);
await call('/api/staff/agents', { method: 'POST', headers: bookings, data: { name: 'desk-1' } }, 403);
await call('/api/staff/agents', { method: 'POST', headers: alice, data: { name: 'desk-1' } }, 403);
await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: '1-bad name' } }, 422);
const created = await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-1' } }, 201);
key1 = created.key;
assert.match(key1, /^gha_[A-Za-z0-9_-]{43}$/);
const stored = sql.prepare("SELECT * FROM agent_keys WHERE name = 'desk-1'").get();
assert.equal(stored.key_hash, createHash('sha256').update(key1).digest('hex'));
assert(!JSON.stringify(stored).includes(key1));
await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-1' } }, 409);
const key2 = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-2' } }, 201)).key;
const listed = await call('/api/staff/agents', { headers: mate });
assert.deepEqual(listed.agents.map((row) => row.name), ['desk-1', 'desk-2']);
assert(!JSON.stringify(listed).includes('gha_') && !JSON.stringify(listed).includes(stored.key_hash));
await call('/api/staff/agents', { headers: bookings }, 403);

// No key, a wrong key or a person's session: refused the same way.
await agent('/api/agent/roster', { key: null }, 401);
await agent('/api/agent/roster', { key: 'gha_' + 'x'.repeat(43) }, 401);
await agent('/api/agent/roster', { key: 'not-a-key' }, 401);
await agent('/api/agent/roster', { headers: alice, key: null }, 401);

// The roster lists only people with the service on and no deletion request.
const roster = await agent('/api/agent/roster');
assert.deepEqual(roster.people.map((person) => person.candidateId), ['alice', 'bob']);
assert.equal(roster.people[0].name, 'Alice');

// The knowledge library for agents: published "Agent notes" entries only, filled in, behind the same key. Its version is on
// the roster and on each person, and it changes when an owner publishes.
for (const key of [null, 'gha_' + 'x'.repeat(43)]) await agent('/api/agent/knowledge', { key }, 401);
await agent('/api/agent/knowledge', { key: null, headers: owner }, 401);
await agent('/api/agent/knowledge', { method: 'POST', data: {} }, 404);
assert.match(roster.knowledgeVersion, /^[0-9a-f]{16}$/);
assert.deepEqual(await agent('/api/agent/knowledge'), { knowledgeVersion: roster.knowledgeVersion, entries: [] });
const note = async (id, data) => {
  const { entry } = await call('/api/staff/knowledge/' + id, { method: 'PUT', headers: owner, data: { version: 0, kind: 'fact', topic: 'booking', title: id, ...data } });
  return () => call('/api/staff/knowledge/' + id + '/publish', { method: 'POST', headers: owner, data: { version: entry.version } });
};
await (await note('agent-calls', { answer: 'Calls last {call_minutes} minutes.', surfaces: ['agents'] }))();
await (await note('agent-linkedin', { answer: 'Our page: {linkedin}', surfaces: ['agents'] }))();
await (await note('site-only', { answer: 'For the site.', surfaces: ['site'] }))();
await note('agent-draft', { answer: 'Not published.', surfaces: ['agents'] });
const notes = await agent('/api/agent/knowledge');
assert.deepEqual(notes.entries.map(({ publishedAt, ...entry }) => entry), [{ id: 'agent-calls', kind: 'fact', topic: 'booking', service: null, title: 'agent-calls',
  question: '', answer: 'Calls last 30 minutes.', short: '' }], 'no drafts, no other surfaces, and nothing with a placeholder that has no value');
assert.notEqual(notes.knowledgeVersion, roster.knowledgeVersion);
assert.equal((await agent('/api/agent/roster')).knowledgeVersion, notes.knowledgeVersion);

// One person per call, named by id AND email. Any other pairing is "no such person".
await agent('/api/agent/people/alice', { headers: { 'x-candidate-email': 'bob@example.com' } }, 404);
await agent('/api/agent/people/alice', {}, 404);
await agent('/api/agent/people/nobody', { headers: { 'x-candidate-email': 'alice@example.com' } }, 404);
assert.equal((await agent('/api/agent/people/alice', { headers: { 'x-candidate-email': 'ALICE@example.com' } })).person.mode, 'active');
const daveContext = await agent('/api/agent/people/dave', { headers: { 'x-candidate-email': 'dave@example.com' } });
assert.equal(daveContext.person.deleting, true);
assert.equal(daveContext.matches, undefined);
assert.equal(daveContext.knowledgeVersion, notes.knowledgeVersion);
assert.equal((await agent('/api/agent/people/alice', { headers: { 'x-candidate-email': 'alice@example.com' } })).knowledgeVersion, notes.knowledgeVersion);

// The agents work from what the customer saves in the form of the dashboard. The profile has the answers that were saved before the service was
// on. One answer changed while it is on is in the form and in the profile, and the other answers stay.
const savedFor = async (id) => {
  const { profile, form } = await agent('/api/agent/people/' + id, { headers: { 'x-candidate-email': id + '@example.com' } });
  return { profile: ['name', 'location', 'educationLevel', 'targetRoles', 'skills'].map((name) => profile?.[name]),
    form: ['name', 'locations', 'educationLevel', 'roles', 'skills'].map((name) => form[name]) };
};
assert.deepEqual((await savedFor('alice')).profile, ['Alice', 'Dublin', "Master's", 'Analyst', 'SQL']);
await call('/api/me/details', { method: 'PUT', headers: bob, data: { values: { skills: 'SQL, Power BI' } } });
assert.deepEqual(await savedFor('bob'), { profile: ['Bob', 'Dublin', "Master's", 'Analyst', 'SQL, Power BI'],
  form: ['Bob', 'Dublin', 'master', 'Analyst', 'SQL, Power BI'] });

// Leases: one agent per person per step; renewing keeps the start; expired leases can be taken over.
const lease = (data, key = key1, status = 200) => agent('/api/agent/leases', { method: 'POST', data, key }, status);
const first = await lease({ ...A, stage: 'find' });
assert.equal(first.lease.agent, 'desk-1');
assert.match((await lease({ ...A, stage: 'find' }, key2, 409)).error, /desk-1/);
const renewed = await lease({ ...A, stage: 'find', seconds: 1200 });
assert.equal(renewed.lease.acquiredAt, first.lease.acquiredAt);
assert(renewed.lease.expiresAt > first.lease.expiresAt);
await lease({ ...A, stage: 'find', seconds: 30 }, key1, 422);
await lease({ ...A, stage: 'everything' }, key1, 422);
await lease({ ...A, email: 'bob@example.com', stage: 'find' }, key1, 404);
await lease({ candidateId: 'carol', email: 'carol@example.com', stage: 'find' }, key1, 409);
await lease({ candidateId: 'dave', email: 'dave@example.com', stage: 'find' }, key1, 409);
await lease({ candidateId: 'carol', email: 'carol@example.com', stage: 'track' });
await lease({ ...B, stage: 'find' }, key2);
await lease({ ...B, stage: 'find' }, key1, 409);
sql.prepare("UPDATE agent_leases SET expires_at = '2000-01-01T00:00:00.000Z' WHERE candidate_id = 'bob' AND stage = 'find'").run();
await lease({ ...B, stage: 'find' });
await agent('/api/agent/leases/release', { method: 'POST', data: { ...B, stage: 'find' }, key: key2 });
assert.equal(sql.prepare("SELECT agent FROM agent_leases WHERE candidate_id = 'bob' AND stage = 'find'").get().agent, 'desk-1');

// Matches: canonical links within one person; record keys; the engine's own work; no lease, no write.
const sync = async (records, key = key1) => (await agent('/api/agent/sync', { method: 'POST', data: { schema: SCHEMA, records }, key })).results;
await agent('/api/agent/sync', { method: 'POST', data: { schema: 'gradharbour.applydesk.push.v1', records: [{}] } }, 422);
await agent('/api/agent/sync', { method: 'POST', data: { schema: SCHEMA, records: Array.from({ length: 51 }, () => ({})) } }, 422);
const job = { company: 'Example Bank', role: 'Data Analyst', location: 'Dublin' };
const url = 'https://jobs.example.com/careers/analyst-1';
const [made] = await sync([{ key: hex(1), kind: 'match', ...A, ...job, url: url + '?utm_source=linkedin&gh_src=abc#apply' }]);
assert.equal(made.state, 'created', JSON.stringify(made));
assert.equal(sql.prepare('SELECT url FROM matches WHERE id = ?').get(made.id).url, url);
const again = await sync([
  { key: hex(1), kind: 'match', ...A, ...job, url },
  { key: hex(2), kind: 'match', ...A, ...job, url: 'https://www.JOBS.example.com/careers/analyst-1/' },
  { key: hex(3), kind: 'match', ...A, ...job, url: 'https://boards.example.com/embed?gh_jid=11' },
  { key: hex(4), kind: 'match', ...A, ...job, url: 'https://boards.example.com/embed?gh_jid=12' },
  { key: hex(5), kind: 'match', ...B, ...job, url },
  { key: hex(6), kind: 'match', candidateId: 'bob', email: 'alice@example.com', ...job, url },
  { key: hex(1), kind: 'match', ...B, ...job, url },
  { key: 'XYZ', kind: 'match', ...A, ...job, url },
  { key: hex(7), kind: 'match', ...A, ...job, url: 'http://jobs.example.com/plain-http' },
]);
assert.deepEqual(again.map((result) => result.state), ['duplicate', 'duplicate', 'created', 'created', 'created', 'rejected', 'rejected', 'rejected', 'rejected']);
assert.deepEqual([again[0].id, again[1].id], [made.id, made.id]);
assert.notEqual(again[2].id, again[3].id);
assert.notEqual(again[4].id, made.id);
assert.equal(again[5].status, 404);
assert.match(again[6].error, /already used/);
// The keys of a call are read together at its start, so a key used twice inside one call must still save one role only (QA 23 Dec 2026, D2).
const twin = { key: hex(90), kind: 'match', ...A, ...job, url: 'https://jobs.example.com/twin' };
const [firstTwin, secondTwin, otherTwin] = await sync([twin, twin, { ...twin, key: hex(91) }]);
assert.deepEqual([firstTwin.state, secondTwin.state, otherTwin.state], ['created', 'duplicate', 'duplicate']);
assert.deepEqual([secondTwin.id, otherTwin.id], [firstTwin.id, firstTwin.id]);
assert.equal(sql.prepare("SELECT COUNT(*) AS total FROM matches WHERE url LIKE '%/twin'").get().total, 1);
sql.prepare('DELETE FROM matches WHERE id = ?').run(firstTwin.id);
sql.prepare(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at)
  VALUES ('engine-1', 'alice', 'v-engine-1', ?, 'matched', '', 1, ?)`).run(JSON.stringify({ url: 'https://jobs.example.com/engine-job?utm_medium=feed', company: 'E', role: 'R' }), new Date().toISOString());
const [engine] = await sync([{ key: hex(8), kind: 'match', ...A, ...job, url: 'https://jobs.example.com/engine-job' }]);
assert.match(engine.error, /engine/);
const [noLease] = await sync([{ key: hex(9), kind: 'match', ...A, ...job, url: 'https://jobs.example.com/other' }], key2);
assert.match(noLease.error, /find lease/);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'alice'").get().n, 3);

// Tailored CVs: tailor lease, the exact file's SHA-256 and the ATS Hound score are required, for one of the person's jobs.
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const sha = createHash('sha256').update(pdf).digest('hex');
const cvHeaders = (record, extra = {}) => ({ 'content-type': 'application/pdf', 'x-record-key': record, 'x-candidate-id': 'alice',
  'x-candidate-email': 'alice@example.com', 'x-job-url': url, 'x-content-sha256': sha, 'x-ats-score': '86', 'x-filename': 'alice-cv.pdf', ...extra });
const upload = (record, extra, status, body = pdf) => agent('/api/agent/cv', { method: 'PUT', headers: cvHeaders(record, extra), body }, status);
await upload(hex(20), {}, 409);
await lease({ ...A, stage: 'tailor' });
await upload(hex(20), { 'x-content-sha256': 'a'.repeat(64) }, 422);
await upload(hex(20), { 'x-ats-score': '' }, 422);
await upload(hex(20), { 'x-ats-score': '101' }, 422);
await upload(hex(20), { 'x-job-url': 'https://jobs.example.com/unknown' }, 404);
await upload(hex(20), { 'x-candidate-email': 'bob@example.com' }, 404);
// A file that still says what made it is refused, and nothing of it is kept (server/file-traces.mjs, check-file-traces.mjs).
const telling = Buffer.from(pdf.toString().replace('startxref', '<< /Producer (LibreOffice) >>\nstartxref'));
assert.match((await upload(hex(20), { 'x-content-sha256': createHash('sha256').update(telling).digest('hex') }, 422, telling)).error, /still says what it was made with: the PDF has Producer/);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM application_cv_versions').get().n, 0);
const cv = await upload(hex(20), {}, 201);
assert.equal(sql.prepare('SELECT files_checked AS n FROM application_cv_versions WHERE id = ?').get(cv.id).n, 1, 'the server looked and found none');
assert.equal(cv.atsScore, 86);
assert.deepEqual({ ...sql.prepare('SELECT sha256, ats_score AS score, candidate_id AS person FROM application_cv_versions WHERE id = ?').get(cv.id) },
  { sha256: sha, score: 86, person: 'alice' });
// A CV sent without a report keeps its score and kind, with no breakdown.
assert.equal(cv.atsReport, false);
assert.deepEqual({ ...sql.prepare('SELECT ats_kind AS kind, ats_detail_json AS detail, ats_missing_json AS missing FROM application_cv_versions WHERE id = ?').get(cv.id) },
  { kind: 'ats-hound', detail: null, missing: null });
assert.equal((await upload(hex(20), {}, 200)).state, 'duplicate');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM application_cv_versions WHERE candidate_id = 'alice'").get().n, 1);

// The Word copy of a tailored CV (founder rule: forms get the .docx): only for a CV version this agent uploaded for this
// person, under the tailor lease; a real .docx (a zip holding word/document.xml) of up to 2 MB, with its SHA-256; stored
// apart from the PDF. The same file again is a duplicate; a different one is refused.
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
function zip(names) {
  const local = [], central = [];
  let offset = 0;
  for (const name of names) {
    const file = Buffer.from(name), body = Buffer.from('<w:document/>');
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4);
    head.writeUInt32LE(body.length, 18); head.writeUInt32LE(body.length, 22); head.writeUInt16LE(file.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(body.length, 24); entry.writeUInt16LE(file.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(head, file, body); central.push(entry, file);
    offset += head.length + file.length + body.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}
const docx = zip(['[Content_Types].xml', 'word/document.xml']);
const docxSha = createHash('sha256').update(docx).digest('hex');
const docxHeaders = (extra = {}) => ({ 'content-type': DOCX_TYPE, 'x-candidate-id': 'alice', 'x-candidate-email': 'alice@example.com',
  'x-content-sha256': docxSha, 'x-filename': 'alice-cv.docx', ...extra });
const word = (id, extra, status, body = docx, key = key1) => agent(`/api/agent/cv/${id}/docx`, { method: 'POST', headers: docxHeaders(extra), body, key }, status);
await word(cv.id, { 'content-type': 'application/pdf' }, 415);
await word(cv.id, {}, 422, pdf);
const noDocument = zip(['[Content_Types].xml', 'word/styles.xml']);
await word(cv.id, { 'x-content-sha256': createHash('sha256').update(noDocument).digest('hex') }, 422, noDocument);
const traced = zip(['[Content_Types].xml', 'word/document.xml', 'docProps/app.xml']);
assert.match((await word(cv.id, { 'x-content-sha256': createHash('sha256').update(traced).digest('hex') }, 422, traced)).error, /it has the part docProps\/app\.xml/);
await word(cv.id, { 'x-content-sha256': 'a'.repeat(64) }, 422);
await word(cv.id, { 'x-content-sha256': '' }, 422);
await word(cv.id, { 'x-candidate-email': 'bob@example.com' }, 404);
await word('no-such-version', {}, 404);
await word(cv.id, {}, 409, docx, key2); // the tailor lease is desk-1's
const big = Buffer.concat([docx, Buffer.alloc(2 * 1024 * 1024)]);
await word(cv.id, { 'x-content-sha256': createHash('sha256').update(big).digest('hex') }, 413, big);
assert.equal(sql.prepare('SELECT docx_key AS k FROM application_cv_versions WHERE id = ?').get(cv.id).k, null, 'nothing stored on a refusal');
const attached = await word(cv.id, {}, 201);
assert.deepEqual(attached, { state: 'created', id: cv.id, sha256: docxSha, filename: 'alice-cv.docx' });
assert.deepEqual({ ...sql.prepare('SELECT docx_key AS k, docx_filename AS f, docx_sha256 AS s, docx_bytes AS b FROM application_cv_versions WHERE id = ?').get(cv.id) },
  { k: 'candidate-cv-docx/' + cv.id, f: 'alice-cv.docx', s: docxSha, b: docx.length });
assert.deepEqual(files.get('candidate-cv-docx/' + cv.id), new Uint8Array(docx), 'the Word file is stored apart from the PDF');
assert.deepEqual(files.get('candidate-cvs/' + cv.id), new Uint8Array(pdf), 'the PDF is untouched');
assert.equal((await word(cv.id, {}, 200)).state, 'duplicate', 'the same file again is a duplicate');
const other = zip(['word/document.xml', 'word/styles.xml']);
await word(cv.id, { 'x-content-sha256': createHash('sha256').update(other).digest('hex') }, 409, other);
assert.equal(sql.prepare('SELECT docx_sha256 AS s FROM application_cv_versions WHERE id = ?').get(cv.id).s, docxSha);

// Applications: only after the person approves the job with that exact CV; one per job.
await lease({ ...A, stage: 'apply' });
const application = (key, extra = {}) => ({ key, kind: 'application', ...A, url, cvSha256: sha, ...extra });
assert.match((await sync([application(hex(30))]))[0].error, /not approved/);
decideRole(made.id, 'approved');
assert.match((await sync([application(hex(31), { cvSha256: 'b'.repeat(64) })]))[0].error, /not the one the team approved/);
const [applied] = await sync([application(hex(32))]);
assert.equal(applied.state, 'created', JSON.stringify(applied));
const [twice] = await sync([application(hex(33), { url: url + '/?utm_campaign=x' })]);
assert.deepEqual([twice.state, twice.id], ['duplicate', applied.id]);
assert.equal(sql.prepare('SELECT cv_version_id AS cv FROM applications WHERE id = ?').get(applied.id).cv, cv.id);
// Once the application is recorded the CV is locked: no Word copy is attached after it (the same one is still a duplicate).
assert.equal((await word(cv.id, {}, 200)).state, 'duplicate');
sql.prepare('UPDATE application_cv_versions SET docx_key = NULL, docx_filename = NULL, docx_sha256 = NULL, docx_bytes = NULL WHERE id = ?').run(cv.id);
assert.match((await word(cv.id, {}, 409)).error, /locked/);
sql.prepare('UPDATE application_cv_versions SET docx_key = ?, docx_filename = ?, docx_sha256 = ?, docx_bytes = ? WHERE id = ?')
  .run('candidate-cv-docx/' + cv.id, 'alice-cv.docx', docxSha, docx.length, cv.id);
// A new CV after the team approved the job is refused (audit 16 Dec 2026, item 40): the approved CV and the decision stay.
const job11 = 'https://boards.example.com/embed?gh_jid=11';
const cvA = await upload(hex(21), { 'x-job-url': job11 }, 201);
decideRole(again[2].id, 'approved');
const pdf2 = Buffer.concat([pdf, Buffer.from('\n')]);
assert.match((await upload(hex(22), { 'x-job-url': job11, 'x-content-sha256': createHash('sha256').update(pdf2).digest('hex') }, 409, pdf2)).error, /already approved/);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(again[2].id).decision, 'approved');
assert.equal(sql.prepare('SELECT review_cv_id AS cv FROM matches WHERE id = ?').get(again[2].id).cv, cvA.id);

// Outcomes: a new status updates once; a note stands with the application, and the one before it is kept (role_notes).
const noteBefore = sql.prepare('SELECT notes FROM applications WHERE id = ?').get(applied.id).notes;
await lease({ ...A, stage: 'track' });
const [moved] = await sync([{ key: hex(40), kind: 'status', ...A, url, status: 'interview', notes: 'Phone screen 12 Dec' }]);
assert.equal(moved.state, 'updated', JSON.stringify(moved));
assert.equal((await sync([{ key: hex(41), kind: 'status', ...A, url, status: 'interview' }]))[0].state, 'duplicate');
assert.equal((await sync([{ key: hex(42), kind: 'status', ...A, url, status: 'hired' }]))[0].state, 'rejected');
const tracked = sql.prepare('SELECT status, notes FROM applications WHERE id = ?').get(applied.id);
assert.equal(tracked.status, 'interview');
assert.equal(tracked.notes, 'Phone screen 12 Dec');
const keptNotes = sql.prepare('SELECT n.body, n.written_by AS who FROM role_notes n JOIN applications a ON a.match_id = n.match_id WHERE a.id = ? ORDER BY n.created_at, n.rowid').all(applied.id);
assert.deepEqual(keptNotes.map((row) => row.body), [noteBefore, 'Phone screen 12 Dec'].filter(Boolean), 'every note stays');
assert.match(keptNotes.at(-1).who, /^agent:/);

// Paused: no new work, outcomes still tracked. Stopped: nothing. A repeated key still answers as before.
sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'alice'").run();
assert.match((await sync([{ key: hex(10), kind: 'match', ...A, ...job, url: 'https://jobs.example.com/new' }]))[0].error, /not on/);
assert.equal((await sync([{ key: hex(43), kind: 'status', ...A, url, status: 'offer' }]))[0].state, 'updated');
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'alice'").run();
assert.match((await sync([{ key: hex(44), kind: 'status', ...A, url, status: 'rejected' }]))[0].error, /Application Support is stopped/);
assert.equal((await sync([{ key: hex(1), kind: 'match', ...A, ...job, url }]))[0].state, 'duplicate');
sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'alice'").run();

// Employer emails (kind "email", track lease): one row per key, checked kind and date, only for the person's own
// applications; allowed while paused, never after a stop. The person sees them; the key is used across ledgers.
const today = new Date().toISOString().slice(0, 10);
const email = (key, extra = {}) => ({ key, kind: 'email', ...A, url, category: 'interview', from: 'careers@example.com', subject: 'Interview: Data Analyst', receivedOn: today, ...extra });
await lease({ ...A, stage: 'track' }, key2, 409);
assert.match((await sync([email(hex(45))], key2))[0].error, /track lease/);
for (const bad of [{ category: 'party' }, { receivedOn: '2099-01-01' }, { receivedOn: '2019-12-31' }, { receivedOn: '' }, { subject: 's'.repeat(201) }, { from: 'f'.repeat(201) }]) {
  assert.equal((await sync([email(hex(45), bad)]))[0].status, 422, JSON.stringify(bad));
}
assert.equal((await sync([email(hex(45), { url: 'https://jobs.example.com/never-applied' })]))[0].status, 404);
const [mailed] = await sync([email(hex(45))]);
assert.equal(mailed.state, 'created', JSON.stringify(mailed));
assert.deepEqual((await sync([email(hex(45), { subject: 'Changed' })]))[0], { key: hex(45), kind: 'email', state: 'duplicate', id: mailed.id });
assert.match((await sync([{ key: hex(45), kind: 'status', ...A, url, status: 'offer' }]))[0].error, /already used/);
assert.match((await sync([email(hex(40))]))[0].error, /already used/);
sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'alice'").run();
const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
assert.equal((await sync([email(hex(46), { category: 'received', subject: null, from: null, receivedOn: twoDaysAgo })]))[0].state, 'created');
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'alice'").run();
assert.match((await sync([email(hex(47))]))[0].error, /Application Support is stopped/);
sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'alice'").run();
const mailRow = sql.prepare('SELECT source, category, sender, record_key AS recordKey, added_by AS addedBy, application_id AS applicationId FROM application_updates WHERE id = ?').get(mailed.id);
assert.deepEqual({ ...mailRow }, { source: 'email', category: 'interview', sender: 'careers@example.com', recordKey: hex(45), addedBy: 'agent:desk-1', applicationId: applied.id });
// The person's own page: every email of the role is a step with its date, its sender and its subject. Bob's page has nothing of it.
const aliceRole = progressOf(await rolesOf(alice), made.id);
const invited = aliceRole.timeline.filter((step) => step.subject).map(({ note, sender, subject, date }) => ({ note, sender, subject, date }));
assert.deepEqual(invited, [{ note: 'Interview invitation', sender: 'careers@example.com', subject: 'Interview: Data Analyst', date: today + 'T12:00:00.000Z' }]);
for (const [label, sent] of [['Application received', twoDaysAgo], ['Interview invitation', today]]) {
  assert(aliceRole.timeline.some((step) => step.note === label && step.date.slice(0, 10) === sent), label);
}
const bobEarly = JSON.stringify(await call('/api/progress', { headers: bob }));
for (const secret of [made.id, applied.id, cv.id, 'careers@example.com', 'Interview']) assert(!bobEarly.includes(secret), secret);
const mailContext = await agent('/api/agent/people/alice', { headers: { 'x-candidate-email': 'alice@example.com' } });
assert.deepEqual(mailContext.applications.find((row) => row.id === applied.id).updates.map((row) => row.category).sort(), ['interview', 'received']);
assert.equal(mailContext.person.linkedin, null);
console.log('Passed employer emails from ApplyJet: track lease, checked kind and date, own applications only, one key across ledgers, while paused, not after withdrawal, the customer page and agent context.');

// Each person's context holds only their own data.
const bobContext = await agent('/api/agent/people/bob', { headers: { 'x-candidate-email': 'bob@example.com' } });
assert.deepEqual(bobContext.matches.map((match) => match.candidateId), ['bob']);
assert(!JSON.stringify(bobContext).includes('alice'));
const aliceContext = await agent('/api/agent/people/alice', { headers: { 'x-candidate-email': 'alice@example.com' } });
assert(aliceContext.matches.every((match) => match.candidateId === 'alice'));
assert.equal(aliceContext.matches.find((match) => match.id === made.id).reviewCvSha256, sha);
assert.equal(aliceContext.applications.length, 1);

// Revoking a key stops it at once and frees its leases. The name can get a new key later.
await call('/api/staff/agents/desk-2', { method: 'DELETE', headers: mate }, 403);
await lease({ ...B, stage: 'tailor' }, key2);
await call('/api/staff/agents/desk-2', { method: 'DELETE', headers: owner });
await agent('/api/agent/roster', { key: key2 }, 401);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM agent_leases WHERE agent = 'desk-2'").get().n, 0);
await call('/api/staff/agents/desk-2', { method: 'DELETE', headers: owner }, 404);
const reissued = await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-2' } }, 201);
assert.notEqual(reissued.key, key2);
await agent('/api/agent/roster', { key: reissued.key });
console.log('Passed agent link: owner-made hashed keys, 401s, roster, id+email per call, leases, record keys, canonical links per person, engine dedupe, CV hash and ATS score, approval of the exact CV, outcomes, pause and withdrawal, per-person context, revocation.');

// Migration 0022, with Bob's records (the deletion check below covers them too): ApplyJet's fit is kept for the team
// only; a CV can carry its ATS Hound report; an application records whether a cover letter went; a job can close before
// anyone applies, which stops approval, tailoring and applying; service deliverables carry their scores; and close and
// deliverable records have their own ledger while a key is still used once across both ledgers.
const bobJob = 'https://jobs.example.com/careers/bob-2';
const bobJob3 = 'https://jobs.example.com/careers/bob-3';
const bobJob4 = 'https://jobs.example.com/careers/bob-4';
const bobFitIn = { score: 72, verdict: ' Good fit ', flags: [' Needs 2 years of SQL ', 'Hybrid, 3 days in Dublin'] };
for (const fit of [{ score: 101 }, { score: 70.5 }, { score: 70, flags: 'one flag' }, { score: 70, flags: [''] }, { score: 70, verdict: 'x'.repeat(41) }, [70]]) {
  assert.equal((await sync([{ key: hex(60), kind: 'match', ...B, ...job, url: bobJob, fit }]))[0].status, 422, JSON.stringify(fit));
}
const [bobFit, bobThird, bobFourth] = await sync([
  { key: hex(60), kind: 'match', ...B, ...job, url: bobJob, fit: bobFitIn, notes: 'Strong SQL match.' },
  { key: hex(61), kind: 'match', ...B, ...job, url: bobJob3 },
  { key: hex(62), kind: 'match', ...B, ...job, url: bobJob4 },
]);
assert.deepEqual([bobFit.state, bobThird.state, bobFourth.state], ['created', 'created', 'created'], JSON.stringify([bobFit, bobThird, bobFourth]));
assert.deepEqual(JSON.parse(sql.prepare('SELECT fit_json FROM matches WHERE id = ?').get(bobFit.id).fit_json),
  { score: 72, verdict: 'Good fit', flags: ['Needs 2 years of SQL', 'Hybrid, 3 days in Dublin'] });
assert.equal(sql.prepare('SELECT fit_json FROM matches WHERE id = ?').get(bobThird.id).fit_json, null);

// The ATS report: base64url JSON whose overall equals X-ATS-Score. Only the listed fields are kept; keywords are deduplicated.
await lease({ ...B, stage: 'tailor' });
const atsReport = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
const bobAts = { overall: 86, technical: { pct: 80, got: 8, total: 10 }, abilities: { pct: 90, got: 9, total: 10 }, other: { pct: 75, got: 3, total: 4 },
  title: { detected: 'Data Analyst', inCv: true }, degree: { ok: true, note: 'MSc found' }, audit: { score: 88, verdict: 'strong' }, pages: 2,
  humanize: 0, missing: ['Tableau', 'Tableau', ' dbt ', ''], extra: 'not kept' };
const bobUpload = (record, extra, status) => agent('/api/agent/cv', { method: 'PUT', body: pdf, headers: cvHeaders(record,
  { 'x-candidate-id': 'bob', 'x-candidate-email': 'bob@example.com', 'x-job-url': bobJob, 'x-filename': 'bob-cv.pdf', ...extra }) }, status);
for (const bad of ['not base64!', atsReport({ ...bobAts, overall: 80 }), atsReport({ ...bobAts, technical: { pct: 120, got: 1, total: 1 } }),
  atsReport({ ...bobAts, missing: 'Tableau' }), atsReport({ ...bobAts, missing: Array.from({ length: 41 }, (_, index) => 'k' + index) }),
  atsReport({ ...bobAts, pages: 2.5 }), atsReport({ ...bobAts, title: 'Data Analyst' }), atsReport([84]),
  Buffer.from('{"overall":').toString('base64url'), 'A'.repeat(8001)]) {
  await bobUpload(hex(63), { 'x-ats-report': bad }, 422);
}
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM application_cv_versions WHERE candidate_id = 'bob'").get().n, 0);
const bobCv = await bobUpload(hex(63), { 'x-ats-report': atsReport(bobAts) }, 201);
assert.deepEqual([bobCv.atsScore, bobCv.atsReport], [86, true]);
const bobCvRow = sql.prepare('SELECT ats_kind AS kind, ats_detail_json AS detail, ats_missing_json AS missing FROM application_cv_versions WHERE id = ?').get(bobCv.id);
assert.equal(bobCvRow.kind, 'ats-hound');
assert.deepEqual(JSON.parse(bobCvRow.detail), { technical: { pct: 80, got: 8, total: 10 }, abilities: { pct: 90, got: 9, total: 10 },
  other: { pct: 75, got: 3, total: 4 }, title: { detected: 'Data Analyst', inCv: true }, degree: { ok: true, note: 'MSc found' },
  audit: { score: 88, verdict: 'strong' }, pages: 2, humanize: 0 });
assert.deepEqual(JSON.parse(bobCvRow.missing), ['Tableau', 'dbt']);

// Cover letter: true, false or left out. Anything else is refused.
decideRole(bobFit.id, 'approved');
await lease({ ...B, stage: 'apply' });
const bobApplication = (key, extra = {}) => ({ key, kind: 'application', ...B, url: bobJob, cvSha256: sha, ...extra });
assert.equal((await sync([bobApplication(hex(64), { coverLetter: 'yes' })]))[0].status, 422);
assert.equal((await sync([bobApplication(hex(64), { coverLetter: 1 })]))[0].status, 422);
const [bobApplied] = await sync([bobApplication(hex(64), { coverLetter: true, evidenceUrl: 'https://drive.example.com/proof-1' })]);
assert.equal(bobApplied.state, 'created', JSON.stringify(bobApplied));
assert.equal(sql.prepare('SELECT cover_letter FROM applications WHERE id = ?').get(bobApplied.id).cover_letter, 1);
assert.equal(sql.prepare('SELECT cover_letter FROM applications WHERE id = ?').get(applied.id).cover_letter, null);

// Closing a job: the track lease; never after an application. A closed job cannot be approved or given a CV.
await lease({ ...B, stage: 'track' });
const closeJob = (key, extra = {}) => ({ key, kind: 'close', ...B, url: bobJob3, reason: 'Advert taken down before we applied', ...extra });
assert.equal((await sync([closeJob(hex(65), { reason: 'x'.repeat(201) })]))[0].status, 422);
assert.equal((await sync([closeJob(hex(65), { url: 'https://jobs.example.com/careers/none' })]))[0].status, 404);
assert.match((await sync([closeJob(hex(65))], reissued.key))[0].error, /track lease/);
const [bobClosed] = await sync([closeJob(hex(65))]);
assert.deepEqual([bobClosed.state, bobClosed.id], ['updated', bobThird.id]);
assert.equal((await sync([closeJob(hex(65))]))[0].state, 'duplicate');
assert.equal((await sync([closeJob(hex(66), { reason: 'Another reason' })]))[0].state, 'duplicate');
const bobThirdRow = sql.prepare('SELECT closed_at AS closedAt, closed_reason AS reason FROM matches WHERE id = ?').get(bobThird.id);
assert.match(bobThirdRow.closedAt, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(bobThirdRow.reason, 'Advert taken down before we applied');
assert.match((await sync([closeJob(hex(67), { url: bobJob })]))[0].error, /already has an application/);
assert.equal(sql.prepare('SELECT closed_at FROM matches WHERE id = ?').get(bobFit.id).closed_at, null);
for (const decision of ['approved', 'declined']) {
  assert.match((await call(`/api/matches/${bobThird.id}/decision`, { method: 'POST', headers: bob, data: { decision, cvVersionId: '' } }, 409)).error, /Our team decides on roles for you/);
}
await bobUpload(hex(68), { 'x-job-url': bobJob3 }, 409);

// Paused: a job's closing is still recorded; new work and deliverables are not. A closed job cannot be applied to.
const cv4 = await bobUpload(hex(69), { 'x-job-url': bobJob4 }, 201);
decideRole(bobFourth.id, 'approved');
sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'bob'").run();
assert.equal((await sync([closeJob(hex(70), { url: bobJob4, reason: '' })]))[0].state, 'updated');
assert.equal(sql.prepare('SELECT closed_reason FROM matches WHERE id = ?').get(bobFourth.id).closed_reason, null);
assert.match((await sync([{ key: hex(71), kind: 'deliverable', ...B, service: 'linkedin', status: 'in_progress' }]))[0].error, /not on/);
assert.match((await sync([{ key: hex(72), kind: 'match', ...B, ...job, url: 'https://jobs.example.com/careers/bob-5' }]))[0].error, /not on/);
sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'bob'").run();
assert.match((await sync([bobApplication(hex(73), { url: bobJob4 })]))[0].error, /was closed/);
assert.match((await call('/api/staff/applications', { method: 'POST', headers: owner, data: { matchId: bobFourth.id, cvVersionId: cv4.id } }, 409)).error,
  /closed before anyone applied/);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applications WHERE match_id IN (?, ?)').get(bobThird.id, bobFourth.id).n, 0);

// Deliverables: the tailor lease and the service on; scores from 0 to 100 and the rubric's parts are checked. A later
// update without a note or file link keeps the saved ones, and a score left out keeps the saved score.
const linkedinRecord = (key, extra = {}) => ({ key, kind: 'deliverable', ...B, service: 'linkedin', status: 'delivered', score: 86, scoreBefore: 52,
  detail: { parts: [{ id: 'headline', label: 'Headline', max: 12, before: 4, after: 11 }, { id: 'about_open', max: 10, before: 3, after: 9 }] },
  note: 'Headline and About rewritten.', fileUrl: 'https://drive.example.com/linkedin-bob', ...extra });
assert.match((await sync([linkedinRecord(hex(74))], reissued.key))[0].error, /tailor lease/);
for (const bad of [{ detail: { parts: [{ id: 'headline', max: 12, after: 13 }] } }, { detail: { parts: [] } }, { detail: { parts: [{ id: 'Bad Id', max: 5 }] } },
  { detail: [1] }, { score: 101 }, { scoreBefore: -1 }, { score: '86' }, { service: 'website' }, { status: 'done' }, { fileUrl: 'http://drive.example.com/x' }]) {
  assert.equal((await sync([linkedinRecord(hex(74), bad)]))[0].status, 422, JSON.stringify(bad));
}
const [delivered] = await sync([linkedinRecord(hex(74))]);
assert.deepEqual([delivered.state, delivered.id], ['updated', 'bob:linkedin']);
assert.equal((await sync([linkedinRecord(hex(74), { score: 10 })]))[0].state, 'duplicate');
assert.equal((await sync([{ key: hex(75), kind: 'deliverable', ...B, service: 'linkedin', status: 'delivered', score: 90 }]))[0].state, 'updated');
const linkedinOf = async (path, headers) => (await call(path, { headers })).deliverables.find((item) => item.service === 'linkedin');
const linkedinSaved = await linkedinOf('/api/progress', bob);
const linkedinTeam = await linkedinOf('/api/staff/candidates/bob/progress', mate);
for (const saved of [linkedinSaved, linkedinTeam]) assert.deepEqual([saved.status, saved.score, saved.scoreBefore, saved.note, saved.fileUrl],
  ['delivered', 90, 52, 'Headline and About rewritten.', 'https://drive.example.com/linkedin-bob']);
// The points of each part are for the team.
assert.deepEqual(linkedinTeam.detail.parts, [{ id: 'headline', label: 'Headline', max: 12, before: 4, after: 11 },
  { id: 'about_open', label: 'about_open', max: 10, before: 3, after: 9 }]);
assert(!('detail' in linkedinSaved));
// The LinkedIn deliverable may carry the profile link the agent worked on: it becomes the person's saved link.
assert.equal((await sync([{ key: hex(76), kind: 'deliverable', ...B, service: 'linkedin', status: 'delivered', profileUrl: 'https://example.com/in/bob' }]))[0].status, 422);
assert.equal((await sync([{ key: hex(77), kind: 'deliverable', ...B, service: 'cv', status: 'delivered', profileUrl: 'https://www.linkedin.com/in/bob' }]))[0].status, 422);
assert.equal((await sync([{ key: hex(78), kind: 'deliverable', ...B, service: 'linkedin', status: 'delivered', profileUrl: 'ie.linkedin.com/in/bob-example/' }]))[0].state, 'updated');
assert.deepEqual({ ...sql.prepare("SELECT linkedin_url AS url, updated_by AS by FROM candidate_links WHERE candidate_id = 'bob'").get() },
  { url: 'https://www.linkedin.com/in/bob-example', by: 'agent:desk-1' });
assert.equal((await call('/api/me/details', { headers: bob })).answers.linkedin, 'https://www.linkedin.com/in/bob-example');
assert.equal((await agent('/api/agent/people/bob', { headers: { 'x-candidate-email': 'bob@example.com' } })).person.linkedin, 'https://www.linkedin.com/in/bob-example');
console.log('Passed LinkedIn link from the LinkedIn deliverable: checked, linkedin service only, saved as the person\'s link by the agent.');

// One key, one record, across both ledgers.
assert.match((await sync([{ key: hex(65), kind: 'match', ...B, ...job, url: 'https://jobs.example.com/careers/bob-5' }]))[0].error, /already used/);
assert.match((await sync([closeJob(hex(60))]))[0].error, /already used/);
assert.match((await sync([linkedinRecord(hex(64))]))[0].error, /already used/);
assert.match((await sync([{ key: hex(74), kind: 'deliverable', ...A, service: 'linkedin', status: 'delivered' }]))[0].error, /already used/);

// The person sees the role we applied for, with the CV that was sent and the proof, and the closed role that was ready to send as closed. A
// role that closed before it had a CV stays with the team, and so do the fit, the score, the missing keywords, the file name, whether a cover
// letter went and why a job closed.
const bobProgress = await call('/api/progress', { headers: bob });
const bobShown = JSON.stringify(bobProgress);
for (const secret of ['Good fit', 'Needs 2 years', 'Advert taken down', '"fit"', 'fit_json', 'closedReason', 'atsDetail', 'coverLetter', '"cover"', 'atsScore', 'ats-hound',
  'Tableau', 'bob-cv.pdf', 'Strong SQL match', bobThird.id]) assert(!bobShown.includes(secret), secret);
assert.deepEqual(Object.fromEntries(bobProgress.applications.map((item) => [item.id, Object.keys(item).sort().join()])),
  { [bobFit.id]: 'company,cvId,id,location,proofUrl,role,stage,timeline,url', [bobFourth.id]: 'company,id,location,role,stage,timeline,url' });
const [bobSent, bobGone] = [bobFit.id, bobFourth.id].map((id) => progressOf(bobProgress.applications, id));
assert.deepEqual([bobSent.stage, bobSent.cvId, bobSent.proofUrl, bobSent.url], ['submitted', bobCv.id, 'https://drive.example.com/proof-1', bobJob]);
assert.equal(bobGone.stage, 'closed');
assert.deepEqual(bobGone.timeline.map((item) => item.stage), ['shortlisted', 'closed']);
assert.equal(bobGone.timeline[1].date, sql.prepare('SELECT closed_at AS at FROM matches WHERE id = ?').get(bobFourth.id).at);
assert.deepEqual(['score', 'scoreBefore'].map((name) => bobProgress.deliverables.find((item) => item.service === 'linkedin')[name]), [90, 52]);

// The team sees all of it: progress per job, the pipeline, pending reviews without closed jobs, and the agent's context.
const staffProgress = await call('/api/staff/candidates/bob/progress', { headers: mate });
await call('/api/staff/candidates/bob/progress', { headers: bookings }, 403);
const staffFit = progressOf(staffProgress.applications, bobFit.id);
assert.deepEqual({ fit: staffFit.fit, cv: staffFit.cvFilename, cvId: staffFit.cvVersionId, application: staffFit.applicationId, cover: staffFit.coverLetter,
  evidence: staffFit.evidenceUrl, technical: staffFit.atsDetail.technical, url: staffFit.url, closed: staffFit.closedAt },
  { fit: { score: 72, verdict: 'Good fit', flags: ['Needs 2 years of SQL', 'Hybrid, 3 days in Dublin'] }, cv: 'bob-cv.pdf', cvId: bobCv.id,
    application: bobApplied.id, cover: 1, evidence: 'https://drive.example.com/proof-1', technical: { pct: 80, got: 8, total: 10 }, url: bobJob, closed: null });
assert.deepEqual(['atsScore', 'atsKind', 'atsMissing'].map((name) => staffFit[name]), [86, 'ats-hound', ['Tableau', 'dbt']]);
const staffThird = progressOf(staffProgress.applications, bobThird.id);
assert.deepEqual([staffThird.stage, staffThird.closedAt, staffThird.closedReason, staffThird.fit], ['closed', bobThirdRow.closedAt, 'Advert taken down before we applied', null]);
assert.deepEqual(staffThird.timeline.map((item) => item.stage), ['shortlisted', 'closed']);
assert.equal((await call('/api/staff/applications?candidateId=bob', { headers: mate })).applications.find((row) => row.id === bobApplied.id).coverLetter, 1);
const bobPipeline = (await call('/api/staff/overview', { headers: owner })).pipeline.find((row) => row.id === bobApplied.id);
assert.deepEqual(['cvFilename', 'atsScore', 'atsKind', 'atsMissing', 'coverLetter', 'evidenceUrl', 'url'].map((name) => bobPipeline[name]),
  ['bob-cv.pdf', 86, 'ats-hound', ['Tableau', 'dbt'], 1, 'https://drive.example.com/proof-1', bobJob]);
assert.equal((await call('/api/staff/progress', { headers: owner })).customers.find((row) => row.id === 'bob').foundBeforeStart, 1);
const bobLater = await agent('/api/agent/people/bob', { headers: { 'x-candidate-email': 'bob@example.com' } });
assert.equal(bobLater.deliverables.find((item) => item.service === 'linkedin').score, 90);
assert.equal(bobLater.matches.find((match) => match.id === bobThird.id).closedAt, bobThirdRow.closedAt);
assert.equal(bobLater.matches.find((match) => match.id === bobFit.id).reviewCvAtsScore, 86);
assert.deepEqual(['coverLetter', 'atsKind', 'atsScore'].map((name) => bobLater.applications.find((row) => row.id === bobApplied.id)[name]), [1, 'ats-hound', 86]);

// Records this week count both ledgers; closing and deliverables are in the activity log, once per change.
const ledgerCount = (table) => sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE agent = 'desk-1'`).get().n;
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM agent_records_extra WHERE candidate_id = 'bob'").get().n, 6);
assert.equal((await call('/api/staff/agents', { headers: owner })).agents.find((row) => row.name === 'desk-1').recordsThisWeek,
  ledgerCount('agent_records') + ledgerCount('agent_records_extra'));
const logged = (action) => sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = ? AND actor_email = 'agent:desk-1' AND candidate_id = 'bob'").get(action).n;
assert.equal(logged('Job closed'), 2);
assert.equal(logged('Updated LinkedIn Profile Optimisation to delivered'), 3);

// Exports: an Applications sheet with the CV used and its score, and a Service deliverables sheet with the scores.
const exportSheets = (await call('/api/staff/crm/export', { headers: owner })).sheets;
const sheetOf = (name) => exportSheets.find((sheet) => sheet.name === name);
const cellOf = (sheet, row, label) => row[sheet.columns.findIndex((column) => column.label === label)];
const applicationsSheet = sheetOf('Applications');
const bobExport = applicationsSheet.rows.find((row) => cellOf(applicationsSheet, row, 'Reference') === bobApplied.id);
assert.deepEqual(['CV used', 'CV score', 'Score type', 'Missing keywords', 'Cover letter', 'Evidence link', 'Job link', 'Email', 'Status']
  .map((label) => cellOf(applicationsSheet, bobExport, label)),
  ['bob-cv.pdf', 86, 'ATS Hound (out of 100)', 'Tableau, dbt', 'Yes', 'https://drive.example.com/proof-1', bobJob, 'bob@example.com', 'Submitted']);
const aliceExport = applicationsSheet.rows.find((row) => cellOf(applicationsSheet, row, 'Reference') === applied.id);
assert.deepEqual(['CV score', 'Score type', 'Missing keywords', 'Cover letter', 'Status'].map((label) => cellOf(applicationsSheet, aliceExport, label)),
  [86, 'ATS Hound (out of 100)', '', 'Not recorded', 'Offer']);
const deliverablesSheet = sheetOf('Service deliverables');
const linkedinExport = deliverablesSheet.rows.find((row) => cellOf(deliverablesSheet, row, 'Email') === 'bob@example.com');
assert.deepEqual(['Service', 'Status', 'Score before', 'Score after', 'Note', 'File link', 'Updated by'].map((label) => cellOf(deliverablesSheet, linkedinExport, label)),
  ['LinkedIn Profile Optimisation', 'Delivered', 52, 90, 'Headline and About rewritten.', 'https://drive.example.com/linkedin-bob', 'agent:desk-1']);
assert(exportSheets.every((sheet) => sheet.rows.every((row) => row.length === sheet.columns.length)));
await call('/api/staff/crm/export', { headers: mate }, 403);
console.log('Passed migration 0022: team-only fit, the checked ATS report, cover letters, closing jobs (track lease, while paused, never after an application, then no approval, CV or application), deliverable scores (tailor lease, notes kept), one key across both ledgers, customer and team views, records this week, the log and the exports.');

// Paid services stop new work when they end. Erin turned the application service on but bought nothing yet: she is
// not on the roster and no new work can start. Job search covers finding jobs only; tailoring and applying need
// Application Support; each deliverable needs its own service. When an owner removes a service, or it expires, new work
// stops at once, while outcomes (status, close, email) are still recorded.
const erin = as('erin', 'erin@example.com');
const E = { candidateId: 'erin', email: 'erin@example.com' };
await call('/api/account', { method: 'POST', headers: erin });
await saveDetails(erin, { name: 'Erin', locations: 'Cork', educationLevel: 'bachelor', roles: 'Marketing', skills: 'SEO' });
permit.run('erin', 'active', new Date().toISOString());
const dublinDay = (offset = 0) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(Date.now() + offset * 86400000)).map(({ type, value }) => [type, value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
};
// Erin joined ten days ago.
sql.prepare("UPDATE candidates SET created_at = ? WHERE id = 'erin'").run(dublinDay(-10) + 'T10:00:00.000Z');
assert(!(await agent('/api/agent/roster')).people.some((person) => person.candidateId === 'erin'));
const erinContext = await agent('/api/agent/people/erin', { headers: { 'x-candidate-email': 'erin@example.com' } });
assert.deepEqual([erinContext.person.joinedOn, erinContext.person.services], [dublinDay(-10), []]);
for (const stage of ['find', 'tailor', 'apply']) assert.match((await lease({ ...E, stage }, key1, 409)).error, /no live paid service/);
assert.match((await lease({ ...E, stage: 'find' }, key1, 409)).error, /Application Support or Job Search Support/);
await lease({ ...E, stage: 'track' });
const erinServices = (data) => call('/api/staff/candidates/erin/services', { method: 'POST', headers: owner, data }, 201);
let erinGrant = (await erinServices({ service: 'job-search', purchasedOn: dublinDay(-1), expiresOn: dublinDay(30) })).services[0];
const erinRoster = (await agent('/api/agent/roster')).people.find((person) => person.candidateId === 'erin');
assert.deepEqual(erinRoster.services.map(({ service, expiresOn, daysLeft }) => [service, expiresOn, daysLeft]), [['job-search', dublinDay(30), 30]]);
await lease({ ...E, stage: 'find' });
for (const stage of ['tailor', 'apply']) assert.match((await lease({ ...E, stage }, key1, 409)).error, /Application Support/);
const erinJob = (n) => 'https://jobs.example.com/careers/erin-' + n;
const erinMatch = (key, n) => ({ key, kind: 'match', ...E, company: 'Example Media ' + n, role: 'Marketing Executive', location: 'Cork', url: erinJob(n) });
const erinMade = await sync([1, 2, 3, 4, 5].map((n) => erinMatch(hex(200 + n), n)));
assert(erinMade.every((result) => result.state === 'created'), JSON.stringify(erinMade));
// Removed by an owner: the find lease and new matches are refused at once; the record stays, marked removed.
await call(`/api/staff/candidates/erin/services/${erinGrant.id}`, { method: 'DELETE', headers: owner });
assert.match((await sync([erinMatch(hex(206), 6)]))[0].error, /no live paid service/);
assert.match((await lease({ ...E, stage: 'find' }, key1, 409)).error, /no live paid service/);
assert(!(await agent('/api/agent/roster')).people.some((person) => person.candidateId === 'erin'));
assert.equal((await call('/api/progress', { headers: erin })).services[0].state, 'removed');
// Expired: a purchase that ended yesterday covers nothing; moving its expiry date forward renews it.
erinGrant = (await erinServices({ service: 'application-support', purchasedOn: dublinDay(-40), expiresOn: dublinDay(-1) })).services
  .find((item) => item.service === 'application-support');
assert.equal(erinGrant.state, 'expired');
assert.match((await lease({ ...E, stage: 'apply' }, key1, 409)).error, /no live paid service/);
await call(`/api/staff/candidates/erin/services/${erinGrant.id}`, { method: 'PATCH', headers: owner, data: { purchasedOn: dublinDay(-40), expiresOn: dublinDay(60) } });
for (const stage of ['find', 'tailor', 'apply']) await lease({ ...E, stage });
// Deliverables: Application Support covers a cover letter, not the LinkedIn rewrite.
assert.match((await sync([{ key: hex(207), kind: 'deliverable', ...E, service: 'linkedin', status: 'in_progress' }]))[0].error, /LinkedIn Profile Optimisation or Career Launch Package/);
assert.equal((await sync([{ key: hex(208), kind: 'deliverable', ...E, service: 'cover-letter', status: 'in_progress' }]))[0].state, 'updated');
assert.equal((await sync([{ key: hex(209), kind: 'deliverable', ...E, service: 'website', status: 'in_progress' }]))[0].status, 422);
console.log('Passed paid services for agents: no service no roster or new work, job search finds only, removal and expiry stop new work at once, renewal, deliverables per service.');

// Past applications (past: true): sent on or before the day the person joined, with the CV that was sent when Apply
// Desk kept it. Dates, the status and its date go in as they happened; the job counts as approved on the day it was sent.
const erinPdf = Buffer.from(pdf.toString().replace('startxref', '<< /Producer (Writer) >>\nstartxref')); // what an employer got stays as it was, and is not marked as checked
const erinSha = createHash('sha256').update(erinPdf).digest('hex');
const erinCv = await agent('/api/agent/cv', { method: 'PUT', body: erinPdf, headers: { 'content-type': 'application/pdf', 'x-record-key': hex(210),
  'x-candidate-id': 'erin', 'x-candidate-email': 'erin@example.com', 'x-job-url': erinJob(1), 'x-content-sha256': erinSha, 'x-ats-score': '77', 'x-past-application': 'true',
  'x-filename': 'erin-cv-example-media.pdf' } }, 201);
assert.equal(sql.prepare('SELECT files_checked AS n FROM application_cv_versions WHERE id = ?').get(erinCv.id).n, 0);
const past = (key, n, extra = {}) => ({ key, kind: 'application', past: true, ...E, url: erinJob(n), submittedOn: dublinDay(-20), ...extra });
for (const [bad, expected] of [
  [{ submittedOn: dublinDay(-9), cvSha256: erinSha }, /on or before .*the day this person joined/],
  [{ submittedOn: dublinDay(1), cvSha256: erinSha }, /from 2020-01-01 to today/],
  [{ submittedOn: '2019-12-31', cvSha256: erinSha }, /from 2020-01-01 to today/],
  [{ submittedOn: '2026-02-30', cvSha256: erinSha }, /real date/],
  [{ submittedOn: undefined, cvSha256: erinSha }, /submittedOn/],
  [{ status: 'hired', cvSha256: erinSha }, /valid application status/],
  [{ status: 'interview', cvSha256: erinSha }, /statusOn/],
  [{ status: 'interview', statusOn: dublinDay(-21), cvSha256: erinSha }, /cannot be before submittedOn/],
  [{ status: 'interview', statusOn: dublinDay(1), cvSha256: erinSha }, /to today/],
  [{ statusOn: dublinDay(-12), cvSha256: erinSha }, /only with a later status/],
  [{ past: 'yes', cvSha256: erinSha }, /past as true/],
  [{ coverLetter: 'yes', cvSha256: erinSha }, /coverLetter/],
  [{}, /SHA-256 of the CV uploaded/],
]) assert.match((await sync([past(hex(211), 1, bad)]))[0].error, expected, JSON.stringify(bad));
assert.match((await sync([past(hex(211), 1, { cvSha256: 'c'.repeat(64) })]))[0].error, /not the one uploaded/);
assert.match((await sync([past(hex(211), 9, { cvSha256: erinSha })]))[0].error, /no match for this job/);
assert.match((await sync([past(hex(211), 2, { cvSha256: erinSha })]))[0].error, /no CV uploaded/);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = 'erin'").get().n, 0);
assert.equal(sql.prepare("SELECT decision FROM matches WHERE candidate_id = 'erin' AND url = ?").get(erinJob(1)).decision, 'pending');
const sentAt = dublinDay(-20) + 'T12:00:00.000Z';
const heardAt = dublinDay(-12) + 'T12:00:00.000Z';
const [erinPast] = await sync([past(hex(211), 1, { cvSha256: erinSha.toUpperCase(), status: 'interview', statusOn: dublinDay(-12), coverLetter: true,
  notes: 'Applied on the employer portal.', evidenceUrl: 'https://drive.example.com/erin-proof-1' })]);
assert.equal(erinPast.state, 'created', JSON.stringify(erinPast));
assert.deepEqual({ ...sql.prepare(`SELECT status, submitted_on AS submittedOn, created_at AS createdAt, updated_at AS updatedAt, first_interview_at AS interviewAt,
    first_offer_at AS offerAt, cv_version_id AS cv, cover_letter AS cover, notes, evidence_url AS evidence FROM applications WHERE id = ?`).get(erinPast.id) },
  { status: 'interview', submittedOn: dublinDay(-20), createdAt: sentAt, updatedAt: heardAt, interviewAt: heardAt, offerAt: null, cv: erinCv.id, cover: 1,
    notes: 'Applied on the employer portal.', evidence: 'https://drive.example.com/erin-proof-1' });
assert.deepEqual({ ...sql.prepare('SELECT decision, decided_at AS decidedAt, created_at AS createdAt FROM matches WHERE id = ?').get(erinMade[0].id) },
  { decision: 'approved', decidedAt: sentAt, createdAt: sentAt });
assert.deepEqual(sql.prepare('SELECT status, occurred_at AS at FROM application_status_events WHERE application_id = ? ORDER BY id').all(erinPast.id).map((row) => ({ ...row })),
  [{ status: 'interview', at: heardAt }]);
assert.deepEqual(sql.prepare('SELECT decision, occurred_at AS at FROM match_decision_events WHERE match_id = ?').all(erinMade[0].id).map((row) => ({ ...row })),
  [{ decision: 'approved', at: sentAt }]);
assert.equal((await sync([past(hex(211), 1, { cvSha256: erinSha })]))[0].state, 'duplicate');
assert.deepEqual([(await sync([past(hex(212), 1, { cvSha256: erinSha })]))[0].state, (await sync([past(hex(212), 1, { cvSha256: erinSha })]))[0].id],
  ['duplicate', erinPast.id]);
// Without a CV (ApplyJet did not keep it), rejected later; the person declined job 3; job 4 closed before anyone applied.
const [erinNoCv] = await sync([past(hex(213), 2, { submittedOn: dublinDay(-25), status: 'rejected', statusOn: dublinDay(-15) })]);
assert.equal(erinNoCv.state, 'created', JSON.stringify(erinNoCv));
assert.deepEqual({ ...sql.prepare('SELECT status, cv_version_id AS cv, cover_letter AS cover FROM applications WHERE id = ?').get(erinNoCv.id) },
  { status: 'rejected', cv: null, cover: null });
decideRole(erinMade[2].id, 'declined');
assert.match((await sync([past(hex(214), 3)]))[0].error, /declined this job/);
assert.equal((await sync([{ key: hex(215), kind: 'close', ...E, url: erinJob(4), reason: 'Advert expired' }]))[0].state, 'updated');
assert.match((await sync([past(hex(216), 4)]))[0].error, /was closed/);
// The person sees each past application with its dates and the CV that was sent. The team sees its score and the day it was approved too.
const erinRoles = await rolesOf(erin);
const erinTeam = (await call('/api/staff/candidates/erin/progress', { headers: mate })).applications;
const stepsOf = (item) => item.timeline.map((step) => [step.stage, String(step.date).slice(0, 10)]);
const shownPast = progressOf(erinRoles, erinMade[0].id);
assert.deepEqual(['stage', 'cvId', 'proofUrl'].map((name) => shownPast[name]), ['interview', erinCv.id, 'https://drive.example.com/erin-proof-1']);
assert.deepEqual(stepsOf(shownPast), [['shortlisted', dublinDay(-20)], ['submitted', dublinDay(-20)], ['interview', dublinDay(-12)]]);
assert.equal(progressOf(erinRoles, erinMade[1].id).stage, 'rejected');
const teamPast = progressOf(erinTeam, erinMade[0].id);
assert.deepEqual(['stage', 'status', 'submittedOn', 'cvFilename', 'atsScore', 'atsKind', 'evidenceUrl'].map((name) => teamPast[name]),
  ['interview', 'interview', dublinDay(-20), 'erin-cv-example-media.pdf', 77, 'ats-hound', 'https://drive.example.com/erin-proof-1']);
assert.deepEqual(stepsOf(teamPast), [['shortlisted', dublinDay(-20)], ['approved', dublinDay(-20)], ['submitted', dublinDay(-20)], ['interview', dublinDay(-12)]]);
assert.deepEqual(['stage', 'status'].map((name) => progressOf(erinTeam, erinMade[1].id)[name]), ['rejected', 'rejected']);
assert.equal((await call('/api/staff/applications?candidateId=erin', { headers: mate })).applications.length, 2);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Past application imported (sent %)' AND actor_email = 'agent:desk-1' AND candidate_id = 'erin'").get().n, 2);
// Outcomes and employer emails still go in after the service ends; new past applications do not.
await call(`/api/staff/candidates/erin/services/${erinGrant.id}`, { method: 'DELETE', headers: owner });
assert.match((await sync([past(hex(217), 5)]))[0].error, /no live paid service/);
assert.equal((await sync([{ key: hex(218), kind: 'status', ...E, url: erinJob(1), status: 'offer' }]))[0].state, 'updated');
assert.equal((await sync([{ key: hex(219), kind: 'email', ...E, url: erinJob(1), category: 'offer', from: 'hr@example.com', subject: 'Offer', receivedOn: dublinDay() }]))[0].state, 'created');
sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'erin'").run();
await erinServices({ service: 'application-support', purchasedOn: dublinDay(), expiresOn: dublinDay(90) });
assert.match((await sync([past(hex(217), 5)]))[0].error, /not on/);
sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'erin'").run();
assert.equal((await sync([past(hex(217), 5)]))[0].state, 'created');
// Each customer is kept apart: nobody else sees Erin's applications, the CV sent with one, services or agent context; the bookings
// role sees no paid services; an admin sees them but only an owner changes them; another person's id never pairs
// with her email.
const aliceOwn = JSON.stringify(await call('/api/progress', { headers: alice }));
for (const secret of [erinPast.id, erinNoCv.id, erinMade[0].id, erinCv.id, 'erin', 'Example Media', erinGrant.id]) assert(!aliceOwn.includes(secret), secret);
await call('/api/cv/' + erinCv.id, { headers: alice }, 404);
const erinFile = await worker.fetch(new Request(origin + '/api/cv/' + erinCv.id, { headers: { origin, ...erin } }), env);
assert.deepEqual([erinFile.status, Buffer.from(await erinFile.arrayBuffer())], [200, erinPdf]);
const erinOwn = JSON.stringify([await call('/api/progress', { headers: erin }),
  await agent('/api/agent/people/erin', { headers: { 'x-candidate-email': 'erin@example.com' } })]);
for (const secret of ['alice', 'bob@example.com', applied.id, made.id]) assert(!erinOwn.includes(secret), secret);
await agent('/api/agent/people/erin', { headers: { 'x-candidate-email': 'alice@example.com' } }, 404);
assert.equal((await sync([past(hex(220), 5, { candidateId: 'alice' })]))[0].status, 404);
await call('/api/staff/candidates/erin/services', { headers: bookings }, 403);
await call('/api/staff/candidates/erin/services', { headers: alice }, 403);
assert((await call('/api/staff/candidates/erin/services', { headers: mate })).services.length >= 3);
await call('/api/staff/candidates/erin/services', { method: 'POST', headers: mate, data: { service: 'job-search', purchasedOn: dublinDay(), expiresOn: dublinDay(30) } }, 403);
console.log('Passed past applications: on or before the join day, checked dates and status, the CV that was sent or none, real dates in the timeline, duplicates, declined and closed jobs, the person and team views, the log, and only with the service live and on.');

// QA G14 (the Accenture case): the person applied on their own. appliedBy: 'customer' records it with no team approval and no
// tailored CV, marks who sent it, moves the queue row to Applied, and the person sees "Applied by you", the team "by the customer".
{
  for (const stage of ['find', 'apply']) await lease({ ...E, stage });
  const selfMade = await sync([6, 7, 8].map((n) => erinMatch(hex(230 + n), n)));
  assert(selfMade.every((result) => result.state === 'created'), JSON.stringify(selfMade));
  const queued = new Date().toISOString();
  for (const made of selfMade) sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, 'erin', 'ready-to-decide', ?, ?) ON CONFLICT(match_id) DO NOTHING").run(made.id, queued, queued);
  const self = (key, n, extra = {}) => ({ key, kind: 'application', ...E, url: erinJob(n), appliedBy: 'customer', submittedOn: dublinDay(-1), ...extra });
  // Without appliedBy a role the team has not approved is still refused, and the answer names the way to record it.
  const erinPdf6 = Buffer.concat([pdf, Buffer.from('\n\n\n')]);
  const erinSha6 = createHash('sha256').update(erinPdf6).digest('hex');
  await lease({ ...E, stage: 'tailor' });
  await agent('/api/agent/cv', { method: 'PUT', body: erinPdf6, headers: { 'content-type': 'application/pdf', 'x-record-key': hex(239), 'x-candidate-id': 'erin',
    'x-candidate-email': 'erin@example.com', 'x-job-url': erinJob(6), 'x-content-sha256': erinSha6, 'x-ats-score': '90', 'x-filename': 'erin-cv-6.pdf' } }, 201);
  const refusedOld = (await sync([{ key: hex(240), kind: 'application', ...E, url: erinJob(6), cvSha256: erinSha6 }]))[0];
  assert.deepEqual([refusedOld.status, /team has not approved/.test(refusedOld.error), /appliedBy: 'customer'/.test(refusedOld.error)], [409, true, true], refusedOld.error);
  for (const [bad, expected] of [
    [{ appliedBy: 'team' }, /appliedBy as 'customer'/],
    [{ past: true }, /either past or appliedBy/],
    [{ submittedOn: undefined }, /submittedOn/],
    [{ submittedOn: dublinDay(1) }, /to today/],
    [{ cvSha256: 'zz' }, /cvSha256/],
    [{ cvSha256: 'c'.repeat(64) }, /not the one uploaded/],
  ]) assert.match((await sync([self(hex(241), 6, bad)]))[0].error, expected, JSON.stringify(bad));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applications WHERE match_id = ?').get(selfMade[0].id).n, 0);
  const [mine] = await sync([self(hex(242), 6, { notes: 'Sent through the Example Media careers page.' })]);
  assert.equal(mine.state, 'created', JSON.stringify(mine));
  assert.deepEqual({ ...sql.prepare('SELECT status, submitted_on AS submittedOn, cv_version_id AS cv, notes FROM applications WHERE id = ?').get(mine.id) },
    { status: 'submitted', submittedOn: dublinDay(-1), cv: null, notes: 'Applied by the customer on their own. Sent through the Example Media careers page.' });
  assert.equal(sql.prepare('SELECT value FROM automation_state WHERE key = ?').get('applydesk-self-applied:' + selfMade[0].id).value, 'customer');
  assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(selfMade[0].id).decision, 'approved', 'nobody is asked to decide it again');
  assert.deepEqual({ ...sql.prepare('SELECT state, note FROM applydesk_queue WHERE match_id = ?').get(selfMade[0].id) }, { state: 'applied', note: 'Applied by the customer on their own.' });
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE instr(action, 'Application recorded: the customer applied on their own (sent ') = 1 AND candidate_id = 'erin'").get().n, 1);
  // Sent again (same key or a new one): the same application, nothing new.
  assert.deepEqual((await sync([self(hex(242), 6)])).map((r) => [r.state, r.id]), [['duplicate', mine.id]]);
  assert.deepEqual((await sync([self(hex(243), 6)])).map((r) => [r.state, r.id]), [['duplicate', mine.id]]);
  // With the CV uploaded for the job, that CV is linked.
  await agent('/api/agent/cv', { method: 'PUT', body: erinPdf6, headers: { 'content-type': 'application/pdf', 'x-record-key': hex(244), 'x-candidate-id': 'erin',
    'x-candidate-email': 'erin@example.com', 'x-job-url': erinJob(7), 'x-content-sha256': erinSha6, 'x-ats-score': '90', 'x-filename': 'erin-cv-7.pdf' } }, 201);
  const [withCv] = await sync([self(hex(245), 7, { cvSha256: erinSha6 })]);
  assert.equal(withCv.state, 'created', JSON.stringify(withCv));
  assert.equal(sql.prepare('SELECT cv_version_id AS cv FROM applications WHERE id = ?').get(withCv.id).cv, sql.prepare('SELECT review_cv_id AS cv FROM matches WHERE id = ?').get(selfMade[1].id).cv);
  // A declined or closed job is refused.
  decideRole(selfMade[2].id, 'declined');
  assert.match((await sync([self(hex(246), 8)]))[0].error, /team declined this job/);
  sql.prepare("UPDATE matches SET decision = 'pending' WHERE id = ?").run(selfMade[2].id);
  assert.equal((await sync([{ key: hex(247), kind: 'close', ...E, url: erinJob(8), reason: 'Advert expired' }]))[0].state, 'updated');
  assert.match((await sync([self(hex(248), 8)]))[0].error, /was closed/);
  // The person, the team and the queue see who sent it. An application the team sent says 'team' on the team's list and nothing on the person's page.
  const own = await rolesOf(erin);
  assert.deepEqual([selfMade[0].id, erinMade[0].id].map((id) => progressOf(own, id).appliedBy), ['customer', undefined]);
  const teamList = (await call('/api/staff/applications?candidateId=erin', { headers: mate })).applications;
  assert.deepEqual([mine.id, erinPast.id].map((id) => teamList.find((row) => row.id === id).appliedBy), ['customer', 'team']);
  const shown = await call('/api/staff/candidates/erin/progress', { headers: owner });
  assert.equal(JSON.stringify(shown).split('"appliedBy":"customer"').length - 1, 2, "the customer's window shows the two applications the customer sent");
  assert.equal((await call('/api/staff/apply-queue?state=applied', { headers: owner })).items.find((item) => item.matchId === selfMade[0].id).appliedBy, 'customer');
  // The weekly email marks a role the person sent on their own, so it is not read as the team's work.
  const weeklyProbe = new URL('../dist/server/_weekly-probe.mjs', import.meta.url);
  const { writeFile: writeProbe, unlink: dropProbe } = await import('node:fs/promises');
  await writeProbe(weeklyProbe, (await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8')).replace('export default createWorker(',
    "export const __probe = { report: (db, id, day) => customerReport(gatherReads(db), id, 'weekly', customerWeek(day)) };\nexport default createWorker("));
  const { __probe: weekly } = await import(weeklyProbe.href);
  await dropProbe(weeklyProbe);
  const weeklyRoles = (await Promise.all([dublinDay(0), dublinDay(-7)].map((day) => weekly.report(DB, 'erin', day)))).flatMap((report) => report.roles);
  assert.equal(weeklyRoles.filter((item) => item.byYou).length >= 1, true, 'the weekly roles mark the one the person sent');
  assert.equal(weeklyRoles.every((item) => item.byYou === true || item.byYou === undefined), true);
  sql.prepare("DELETE FROM applydesk_queue WHERE candidate_id = 'erin'").run(); // the queue checks below start from an empty queue
}
// QA 23 Dec 2026 (D8): however an agent moves a role out of Needs a person, the task that asked for help is done in the same
// save. It stayed open on the Tasks board. A role that stays there keeps its open task.
{
  const roles = Object.fromEntries((await sync([20, 21, 22, 23].map((n) => erinMatch(hex(900 + n), n)))).map((made, i) => [20 + i, made.id]));
  const at = new Date().toISOString();
  // The role waits for a person, with the task that says so.
  const needs = (n) => {
    const task = crypto.randomUUID();
    sql.prepare("INSERT INTO staff_tasks (id, title, status, created_by, created_at, updated_at) VALUES (?, 'ApplyJet: needs a person', 'todo', 'applydesk', ?, ?)").run(task, at, at);
    sql.prepare(`INSERT INTO applydesk_queue (match_id, candidate_id, state, reason, task_id, needs_person_at, state_at, updated_at) VALUES (?, 'erin', 'needs-person', 'code', ?, ?, ?, ?)
      ON CONFLICT(match_id) DO UPDATE SET state = 'needs-person', reason = 'code', task_id = excluded.task_id`).run(roles[n], task, at, at, at);
    return () => [sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(roles[n]).state, sql.prepare('SELECT status FROM staff_tasks WHERE id = ?').get(task).status];
  };
  const self = (key, n) => ({ key, kind: 'application', ...E, url: erinJob(n), appliedBy: 'customer', submittedOn: dublinDay(-1) });
  const send = async (label, n, record, answer, after) => {
    const now = needs(n);
    const [result] = await sync([record]);
    assert.equal(result.status ?? result.state, answer, label + ': ' + JSON.stringify(result));
    assert.deepEqual(now(), after, label);
  };
  await send('the customer applied alone', 20, self(hex(930), 20), 'created', ['applied', 'done']);
  await send('the same again', 20, self(hex(931), 20), 'duplicate', ['applied', 'done']);
  await send('a past application', 21, past(hex(932), 21), 'created', ['applied', 'done']);
  await send('the same past application again', 21, past(hex(933), 21), 'duplicate', ['applied', 'done']);
  await send('an application already on record', 21, { key: hex(934), kind: 'application', ...E, url: erinJob(21), cvSha256: 'd'.repeat(64) }, 'duplicate', ['applied', 'done']);
  await send('the job closed', 22, { key: hex(935), kind: 'close', ...E, url: erinJob(22), reason: 'Advert expired' }, 'updated', ['closed', 'done']);
  await send('a job with an application is not closed', 20, { key: hex(936), kind: 'close', ...E, url: erinJob(20), reason: 'Advert expired' }, 409, ['needs-person', 'todo']);
  // An application the agent sends after the team approved the role and its CV.
  const bytes = Buffer.concat([pdf, Buffer.from('\n'.repeat(5))]);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await agent('/api/agent/cv', { method: 'PUT', body: bytes, headers: { 'content-type': 'application/pdf', 'x-record-key': hex(937), 'x-candidate-id': 'erin',
    'x-candidate-email': 'erin@example.com', 'x-job-url': erinJob(23), 'x-content-sha256': sha, 'x-ats-score': '90', 'x-filename': 'erin-cv-23.pdf' } }, 201);
  decideRole(roles[23], 'approved');
  await send('an approved application', 23, { key: hex(938), kind: 'application', ...E, url: erinJob(23), cvSha256: sha }, 'created', ['applied', 'done']);
  sql.prepare("DELETE FROM applydesk_queue WHERE candidate_id = 'erin'").run();
  sql.prepare("DELETE FROM staff_tasks WHERE title = 'ApplyJet: needs a person'").run();
}
console.log('Passed applied by the customer (QA G14): no approval or CV needed, checked date and CV, marked, queue row Applied, duplicates, declined and closed refused, shown to the person and the team.');

// One email, one person: a second sign-in method with the same verified email opens the same record.
const aliceGoogle = as('google:' + 'a'.repeat(64), 'Alice@Example.com');
await call('/api/account', { method: 'POST', headers: aliceGoogle });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE email = 'alice@example.com' COLLATE NOCASE").get().n, 1);
assert(progressOf(await rolesOf(aliceGoogle), made.id));
assert.throws(() => sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('copy', 'BOB@example.com', 'now')").run(), /UNIQUE/);

// Activity log: sign-ins (platform: once per 12 hours), customer, staff, agent and visitor changes, each with a tracking id.
await call('/api/session', { headers: bob });
await call('/api/session', { headers: bob });
const bobSignIns = sql.prepare("SELECT * FROM staff_activity WHERE actor_id = 'bob' AND action = 'Signed in'").all();
assert.equal(bobSignIns.length, 1);
assert.deepEqual([bobSignIns[0].actor_kind, JSON.parse(bobSignIns[0].details).method], ['customer', 'platform']);
await call('/api/session', { headers: mate });
const mateIn = sql.prepare("SELECT actor_kind AS kind, details FROM staff_activity WHERE actor_email = 'mate@example.com' AND action = 'Signed in'").get();
assert.deepEqual([mateIn.kind, JSON.parse(mateIn.details).role], ['staff', 'admin']);
await call('/api/contact', { method: 'POST', data: { email: 'visitor@example.com', message: 'Hello from the website form.', requestId: 'd'.repeat(32) } }, 201);
const visit = sql.prepare("SELECT * FROM staff_activity WHERE actor_kind = 'visitor'").get();
assert.equal(visit.action, 'Website message received');
assert(!JSON.stringify(visit).includes('visitor@example.com'));
const rows = sql.prepare('SELECT * FROM staff_activity ORDER BY id').all();
assert(rows.every((row) => /^T\d{6}-[0-9A-HJKMNP-TV-Z]{8}$/.test(row.tracking_id)), JSON.stringify(rows.find((row) => !/^T\d{6}-[0-9A-HJKMNP-TV-Z]{8}$/.test(row.tracking_id))));
assert.equal(new Set(rows.map((row) => row.tracking_id)).size, rows.length);
const has = (test, label) => assert(rows.some(test), label);
for (const action of ['Match added', 'Tailored CV added', 'Application recorded', 'Application updated']) {
  has((row) => row.actor_kind === 'agent' && row.actor_email === 'agent:desk-1' && row.action === action && row.candidate_id === 'alice', action);
}
has((row) => row.action === 'Agent key created' && row.actor_email === 'owner@example.com' && row.subject_id === 'desk-1', 'key created');
has((row) => row.action === 'Agent key revoked' && row.subject_id === 'desk-2', 'key revoked');
has((row) => row.action === 'Granted admin access' && row.subject_id === 'mate@example.com', 'access');
has((row) => row.actor_kind === 'customer' && row.action === 'Details saved' && row.candidate_id === 'alice'
  && JSON.parse(row.details).answers.join() === 'name,roles,locations,skills,educationLevel', 'details');
assert.equal(rows.filter((row) => row.action === 'Account opened' && row.candidate_id === 'alice').length, 1);
assert.equal(rows.filter((row) => row.actor_kind === 'customer' && row.action.startsWith('PUT ')).length, 0);

// Search: by tracking id, by kind, by person; admins and the owner only.
const target = rows.find((row) => row.action === 'Application recorded');
assert.deepEqual((await call('/api/staff/activity?q=' + target.tracking_id.toLowerCase(), { headers: mate })).activity.map((row) => row.trackingId), [target.tracking_id]);
const agentOnly = await call('/api/staff/activity?kind=agent', { headers: owner });
assert(agentOnly.activity.length >= 4 && agentOnly.activity.every((row) => row.kind === 'agent'));
const byPerson = await call('/api/staff/activity?q=alice@example.com', { headers: owner });
assert(byPerson.activity.length >= 6 && byPerson.activity.every((row) => [row.candidateEmail, row.actorEmail].includes('alice@example.com')));
await call('/api/staff/activity', { headers: bookings }, 403);
await call('/api/staff/activity', { headers: alice }, 403);
await call('/api/staff/activity?kind=robot', { headers: owner }, 422);
const insert = sql.prepare("INSERT INTO staff_activity (actor_id, actor_email, action, subject_id, occurred_at) VALUES ('x', 'filler@example.com', 'Filler', 'x', ?)");
for (let index = 0; index < 60; index++) insert.run(new Date().toISOString());
const pageOne = await call('/api/staff/activity', { headers: owner });
assert.equal(pageOne.activity.length, 50);
const pageTwo = await call('/api/staff/activity?before=' + pageOne.nextBefore, { headers: owner });
assert(pageTwo.activity.length && pageTwo.activity.every((row) => row.id < pageOne.nextBefore));
assert(sql.prepare("SELECT tracking_id FROM staff_activity WHERE action = 'Filler' LIMIT 1").get().tracking_id.includes('-L'));

// Deleting a person removes their agent records and leases and takes their identity out of the log.
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidate_links WHERE candidate_id = 'bob'").get().n, 1);
sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('bob', new Date().toISOString());
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'bob' } });
for (const table of ['agent_records', 'agent_records_extra', 'agent_leases', 'matches', 'service_deliverables', 'candidate_links', 'application_updates']) assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE candidate_id = 'bob'`).get().n, 0, table);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE actor_email = 'bob@example.com' OR candidate_id = 'bob' OR actor_id = 'bob' OR subject_id = 'bob'").get().n, 0);
assert(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE actor_email = 'deleted account'").get().n >= 2);
console.log('Passed one email per person (unique index, second sign-in method) and the activity log: tracking ids, sign-ins, customer, staff, agent and visitor rows, search, paging, deletion.');

// ApplyJet autopilot additions: roster fields, base CV read, run summary, queue rows from match sync, a service that
// ends mid-run, and customer A's ids sent under customer B.
const gina = as('gina', 'gina@example.com');
const hank = as('hank', 'hank@example.com');
const G = { candidateId: 'gina', email: 'gina@example.com' };
const H = { candidateId: 'hank', email: 'hank@example.com' };
for (const [headers, name] of [[gina, 'Gina'], [hank, 'Hank']]) {
  await call('/api/account', { method: 'POST', headers });
  await saveDetails(headers, { name });
}
for (const id of ['gina', 'hank']) {
  permit.run(id, 'active', new Date().toISOString());
  grantService.run(id + ':application-support', id, 'application-support', new Date().toISOString(), new Date().toISOString());
  sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, 'base.pdf', ?, ?)").run(id, 'basecv-' + id, pdf.length, new Date().toISOString());
  BUCKET.put('candidate-cvs/basecv-' + id, pdf);
}
// team: 1 = the standing OK recorded and confirmed by the customer; 2 = recorded but not confirmed yet.
const setAutopilot = (id, running, cap, team) => sql.prepare(`INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, team_decides, team_consent_at, team_confirmed_at, started_at, version, updated_by, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'owner@example.com', ?) ON CONFLICT(candidate_id) DO UPDATE SET running = excluded.running, daily_cap = excluded.daily_cap, team_decides = excluded.team_decides,
    team_consent_at = excluded.team_consent_at, team_confirmed_at = excluded.team_confirmed_at`)
  .run(id, running, cap, team ? 1 : 0, team ? new Date().toISOString() : null, team === 1 ? new Date().toISOString() : null, new Date().toISOString(), new Date().toISOString());
const setWording = (live) => sql.prepare("INSERT INTO crm_settings (key, value, updated_at) VALUES ('applydesk', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ teamDecidesLive: live }), new Date().toISOString());
setAutopilot('gina', 1, 5, 1);
setWording(true);

// roster shows autopilot only for running
{
  const people = (await agent('/api/agent/roster')).people;
  const g = people.find((person) => person.candidateId === 'gina');
  const h = people.find((person) => person.candidateId === 'hank');
  assert.deepEqual([g.autopilot, g.dailyCap, g.builtToday], [true, 5, 0], JSON.stringify(g));
  assert.deepEqual([h.autopilot, h.dailyCap, h.builtToday], [false, 12, 0], JSON.stringify(h));
  assert.equal('teamDecides' in g, false, 'the roster no longer carries a team-decides flag');
  setAutopilot('gina', 0, 5, 1);
  assert.equal((await agent('/api/agent/roster')).people.find((person) => person.candidateId === 'gina').autopilot, false);
  setAutopilot('gina', 1, 5, 1);
  // parallel: from the owner's settings, 1 to 8, default 4
  assert.equal((await agent('/api/agent/roster')).parallel, 4);
  const setParallel = (value) => sql.prepare("INSERT INTO crm_settings (key, value, updated_at) VALUES ('applydesk', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ parallel: value }), new Date().toISOString());
  for (const [saved, expected] of [[6, 6], [1, 1], [8, 8], [9, 4], [0, 4], [2.5, 4], ['3', 4]]) {
    setParallel(saved);
    assert.equal((await agent('/api/agent/roster')).parallel, expected, String(saved));
  }
  sql.prepare("DELETE FROM crm_settings WHERE key = 'applydesk'").run();
}

// cv read needs key and matching email; wrong email, another person or no autopilot all give the same 404
const cvRead = async (id, address, key = key1) => worker.fetch(new Request(origin + '/api/agent/people/' + id + '/cv', { headers: {
  ...(key ? { authorization: 'Bearer ' + key } : {}), ...(address ? { 'x-candidate-email': address } : {}) } }), env);
assert.equal((await cvRead('gina', 'gina@example.com', null)).status, 401);
{
  const ok = await cvRead('gina', 'GINA@example.com');
  assert.equal(ok.status, 200);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), pdf);
  assert.equal(ok.headers.get('content-type'), 'application/pdf');
  assert.equal(ok.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.equal(ok.headers.get('x-cv-id'), sql.prepare("SELECT id FROM candidate_cvs WHERE candidate_id = 'gina'").get().id, 'which CV it is, for the draft of the facts');
  for (const [id, address] of [['gina', 'hank@example.com'], ['gina', null], ['hank', 'hank@example.com'], ['hank', 'gina@example.com'], ['nobody', 'gina@example.com'], ['alice', 'alice@example.com']]) {
    const refused = await cvRead(id, address);
    assert.equal(refused.status, 404, id + ' ' + address);
    assert.equal((await refused.json()).error, 'No CV on file.');
  }
  // A person who asked for deletion, or paused the service, is not readable even with the switch on.
  setAutopilot('hank', 1, 8, 0);
  assert.equal((await cvRead('hank', 'hank@example.com')).status, 200);
  sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'hank'").run();
  assert.equal((await cvRead('hank', 'hank@example.com')).status, 404);
  sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'hank'").run();
  setAutopilot('hank', 0, 8, 0);
  assert.equal((await cvRead('hank', 'hank@example.com')).status, 404);
  // From here on Hank was never started. Started and off again is a pause: then no new role comes in (check-engine-link.mjs).
  sql.prepare("UPDATE applydesk_autopilot SET started_at = NULL WHERE candidate_id = 'hank'").run();
}
// cv read logged: one activity row per successful read, none for refusals.
{
  const reads = sql.prepare("SELECT actor_kind, actor_email, subject_id, candidate_id FROM staff_activity WHERE action = 'Base CV read' ORDER BY id").all();
  assert.deepEqual(reads.map((row) => ({ ...row })), [
    { actor_kind: 'agent', actor_email: 'agent:desk-1', subject_id: 'basecv-gina', candidate_id: 'gina' },
    { actor_kind: 'agent', actor_email: 'agent:desk-1', subject_id: 'basecv-hank', candidate_id: 'hank' }]);
}

// runs: counts per customer; checked shape
{
  const run = (data, status = 201, key = key1) => agent('/api/agent/runs', { method: 'POST', data, key }, status);
  const good = { candidateId: 'gina', startedAt: '2026-12-13T07:00:00.000Z', finishedAt: '2026-12-13T07:12:00.000Z', found: 12,
    dropped: { fit: 4, ats: 1, closed: 2, 'job-board': 1, duplicate: 0, language: 2 }, built: 4, avgAts: 86, errors: ['portal timed out'] };
  await run(good, 401, null);
  const saved = await run(good);
  assert.match(saved.id, /^[0-9a-f-]{36}$/);
  const row = sql.prepare('SELECT * FROM applydesk_runs WHERE id = ?').get(saved.id);
  assert.deepEqual([row.candidate_id, row.agent, row.found, row.built, row.avg_ats], ['gina', 'desk-1', 12, 4, 86]);
  assert.deepEqual(JSON.parse(row.dropped_json), good.dropped);
  assert.deepEqual(JSON.parse(row.errors_json), ['portal timed out']);
  assert.equal(JSON.parse(row.dropped_json).language, 2);
  // Every accepted run is one activity row; refused runs write none.
  assert.deepEqual(sql.prepare("SELECT actor_kind, actor_email, subject_id, candidate_id FROM staff_activity WHERE action = 'Run summary'").all().map((item) => ({ ...item })),
    [{ actor_kind: 'agent', actor_email: 'agent:desk-1', subject_id: saved.id, candidate_id: 'gina' }]);
  await run({ ...good, errors: Array.from({ length: 21 }, (_, index) => 'e' + index) }, 422);
  await run({ ...good, errors: ['x'.repeat(201)] }, 422);
  await run({ ...good, errors: 'one' }, 422);
  await run({ ...good, dropped: { weather: 1 } }, 422);
  await run({ ...good, dropped: { fit: -1 } }, 422);
  await run({ ...good, found: 1.5 }, 422);
  await run({ ...good, avgAts: 101 }, 422);
  await run({ ...good, finishedAt: '2026-12-13T06:00:00.000Z' }, 422);
  await run({ ...good, startedAt: 'yesterday' }, 422);
  await run({ ...good, candidateId: 'nobody' }, 404);
  await run({ candidateId: 'gina', startedAt: good.startedAt, finishedAt: good.finishedAt }, 201);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_runs").get().n, 2);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Run summary'").get().n, 2);
}

// match with needsPerson creates queue row (only for customers whose autopilot runs); invalid values are 422 and write nothing
await lease({ ...G, stage: 'find' });
await lease({ ...H, stage: 'find' });
const ginaJob = 'https://jobs.example.com/careers/gina-1';
const queueRow = (matchId) => sql.prepare('SELECT * FROM applydesk_queue WHERE match_id = ?').get(matchId);
{
  const matchesBefore = sql.prepare('SELECT COUNT(*) AS n FROM matches').get().n;
  const bad = await sync([
    { key: hex(300), kind: 'match', ...G, ...job, url: ginaJob, needsPerson: 'robots' },
    { key: hex(301), kind: 'match', ...G, ...job, url: ginaJob, needsPerson: 'captcha', route: 'http://apply.example.com/x' },
    { key: hex(302), kind: 'match', ...G, ...job, url: ginaJob, route: 'not a link' },
    { key: hex(303), kind: 'match', ...G, ...job, url: ginaJob, needsPerson: 7 }]);
  assert.deepEqual(bad.map((item) => [item.state, item.status]), [['rejected', 422], ['rejected', 422], ['rejected', 422], ['rejected', 422]], JSON.stringify(bad));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM matches').get().n, matchesBefore);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_queue').get().n, 0);
  const [withReason, plain, hankMatch] = await sync([
    { key: hex(304), kind: 'match', ...G, ...job, url: ginaJob, needsPerson: 'captcha', route: 'https://apply.example.com/gina-1' },
    { key: hex(305), kind: 'match', ...G, ...job, role: 'Data Engineer', url: 'https://jobs.example.com/careers/gina-2' }, // its own title: the same title at the same employer is one role
    { key: hex(306), kind: 'match', ...H, ...job, url: 'https://jobs.example.com/careers/hank-1', needsPerson: 'sign-in' }]);
  assert.deepEqual([withReason.state, plain.state, hankMatch.state], ['created', 'created', 'created']);
  const row = queueRow(withReason.id);
  assert.deepEqual([row.candidate_id, row.state, row.reason, row.route], ['gina', 'ready-to-decide', 'captcha', 'https://apply.example.com/gina-1']);
  assert.match(row.state_at, /^\d{4}-/);
  const plainRow = queueRow(plain.id);
  assert.deepEqual([plainRow.state, plainRow.reason, plainRow.route], ['ready-to-decide', null, null]);
  // hank's autopilot was never started: no queue row, and the match is still made
  assert.equal(queueRow(hankMatch.id), undefined);
  // the same job again changes nothing
  assert.equal((await sync([{ key: hex(307), kind: 'match', ...G, ...job, url: ginaJob, needsPerson: 'code' }]))[0].state, 'duplicate');
  assert.equal(queueRow(withReason.id).reason, 'captcha');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_queue').get().n, 2);
  // needsNote says it in one sentence, for the team only. A role that waits undecided without a reason learns it later; a note of the team stays.
  const half = 'The page shows only the first part of the advert. Open it in a browser';
  assert.deepEqual((await sync([{ key: hex(2340), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-2', needsPerson: 'unreadable', needsNote: 'x'.repeat(301) },
    { key: hex(2341), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-2', needsPerson: 'unreadable', needsNote: 7 }])).map((item) => item.status), [422, 422]);
  assert.equal((await sync([{ key: hex(2342), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-2', needsPerson: 'unreadable', needsNote: half }]))[0].state, 'duplicate');
  assert.deepEqual([queueRow(plain.id).state, queueRow(plain.id).reason, queueRow(plain.id).note], ['ready-to-decide', 'unreadable', half]);
  await sync([{ key: hex(2343), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-2', needsPerson: 'captcha', needsNote: 'Another one.' }]);
  assert.deepEqual([queueRow(plain.id).reason, queueRow(plain.id).note], ['unreadable', half], 'the first reason stays');
  sql.prepare("DELETE FROM agent_records WHERE key >= ? AND key <= ?").run(hex(2340), hex(2343));
  // A queue row lost after the match was saved comes back when the record is sent again (new key, or the same key when
  // the first try never reached the ledger); nothing else changes.
  const state = () => [sql.prepare('SELECT COUNT(*) AS n FROM matches').get().n, sql.prepare('SELECT COUNT(*) AS n FROM agent_records').get().n];
  sql.prepare('DELETE FROM applydesk_queue WHERE match_id = ?').run(withReason.id);
  sql.prepare('DELETE FROM applydesk_queue WHERE match_id = ?').run(plain.id);
  sql.prepare('DELETE FROM agent_records WHERE key = ?').run(hex(305));
  const matchesBefore2 = state()[0];
  const [healedNewKey, healedSameKey] = await sync([{ key: hex(308), kind: 'match', ...G, ...job, url: ginaJob, needsPerson: 'account', route: 'https://apply.example.com/gina-1' },
    { key: hex(305), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-2' }]);
  assert.deepEqual([healedNewKey.state, healedNewKey.id, healedSameKey.state, healedSameKey.id], ['duplicate', withReason.id, 'duplicate', plain.id]);
  assert.deepEqual([queueRow(withReason.id).state, queueRow(withReason.id).reason, queueRow(withReason.id).route], ['ready-to-decide', 'account', 'https://apply.example.com/gina-1']);
  assert.equal(queueRow(plain.id).state, 'ready-to-decide');
  assert.equal(state()[0], matchesBefore2);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_queue').get().n, 2);
  // A job that is already decided is not put back in the queue by a re-sent record.
  sql.prepare("UPDATE matches SET decision = 'declined' WHERE id = ?").run(plain.id);
  sql.prepare('DELETE FROM applydesk_queue WHERE match_id = ?').run(plain.id);
  await sync([{ key: hex(309), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-2' }]);
  assert.equal(queueRow(plain.id), undefined);
  sql.prepare("UPDATE matches SET decision = 'pending' WHERE id = ?").run(plain.id);
  // Final review C1: a LinkedIn or Indeed job is a job-board role, decided on the server from the job link. A client-sent link
  // cannot downgrade it; 'job-board' is also accepted as a route value.
  const boardUrls = ['https://www.linkedin.com/jobs/view/9001', 'https://ie.linkedin.com/jobs/view/9002', 'https://linkedin.com/jobs/view/9003',
    'https://ie.indeed.com/viewjob?jk=9004', 'https://indeed.com/viewjob?jk=9005', 'https://uk.indeed.co.uk/viewjob?jk=9006'];
  const boards = await sync(boardUrls.map((url, index) => ({ key: hex(2320 + index), kind: 'match', ...G, ...job, url, ...(index === 0 ? { route: 'https://apply.example.com/x' } : {}) })));
  assert.deepEqual(boards.map((item) => item.state), boardUrls.map(() => 'created'), JSON.stringify(boards));
  assert.deepEqual(boards.map((item) => queueRow(item.id).route), boardUrls.map(() => 'job-board'), 'board hosts become job-board, even with a client link');
  const [plainBoard, notBoard] = await sync([{ key: hex(2330), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-9', route: 'job-board' },
    { key: hex(2331), kind: 'match', ...G, ...job, url: 'https://notlinkedin.com/jobs/1' }]);
  assert.equal(queueRow(plainBoard.id).route, 'job-board');
  assert.equal(queueRow(notBoard.id).route, null, 'a host that only ends in the board name is not a board');
  sql.prepare("DELETE FROM agent_records WHERE key >= ? AND key <= ?").run(hex(2320), hex(2331));
  for (const item of [...boards, plainBoard, notBoard]) {
    sql.prepare('DELETE FROM applydesk_queue WHERE match_id = ?').run(item.id);
    sql.prepare('DELETE FROM matches WHERE id = ?').run(item.id);
  }
}

// builtToday: tailored CVs the agents synced for that person today
await lease({ ...G, stage: 'tailor' });
await lease({ ...H, stage: 'tailor' });
const ginaCv = await agent('/api/agent/cv', { method: 'PUT', body: pdf, headers: cvHeaders(hex(310), { ...{ 'x-candidate-id': 'gina', 'x-candidate-email': 'gina@example.com', 'x-job-url': ginaJob } }) }, 201);
{
  const g = (await agent('/api/agent/roster')).people.find((person) => person.candidateId === 'gina');
  assert.equal(g.builtToday, 1);
  // A CV synced on an earlier Irish day does not count.
  sql.prepare("UPDATE agent_records SET created_at = '2026-01-01T10:00:00.000Z' WHERE key = ?").run(hex(310));
  assert.equal((await agent('/api/agent/roster')).people.find((person) => person.candidateId === 'gina').builtToday, 0);
  sql.prepare('UPDATE agent_records SET created_at = ? WHERE key = ?').run(new Date().toISOString(), hex(310));
  assert.equal((await agent('/api/agent/roster')).people.find((person) => person.candidateId === 'gina').builtToday, 1);
}

// cross-customer: A's match id / CV id / application under B is rejected and nothing is written
{
  await lease({ ...H, stage: 'apply' });
  await lease({ ...H, stage: 'track' });
  const hankJob = 'https://jobs.example.com/careers/hank-1';
  const counts = () => ['matches', 'application_cv_versions', 'applications', 'agent_records', 'agent_records_extra', 'application_updates', 'applydesk_queue', 'staff_activity']
    .map((table) => sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
  const before = counts();
  const results = await sync([
    { key: hex(320), kind: 'status', ...H, url: hankJob, status: 'interview', applicationId: applied.id },
    { key: hex(321), kind: 'match', ...H, ...job, url: 'https://jobs.example.com/careers/hank-9', matchId: made.id },
    { key: hex(322), kind: 'application', ...H, url: hankJob, cvSha256: sha, cvId: cv.id },
    { key: hex(323), kind: 'close', ...H, url: hankJob, reason: 'gone', matchId: made.id },
    // Alice's own job link under Hank: Hank has no such match or application.
    { key: hex(324), kind: 'status', ...H, url, status: 'offer' },
    { key: hex(325), kind: 'application', ...H, url, cvSha256: sha },
    { key: hex(326), kind: 'close', ...H, url, reason: 'gone' },
    { key: hex(327), kind: 'match', ...H, candidateId: 'alice', url: 'https://jobs.example.com/careers/hank-9' }]);
  assert.deepEqual(results.map((item) => [item.state, item.status]), [['rejected', 404], ['rejected', 404], ['rejected', 404], ['rejected', 404],
    ['rejected', 404], ['rejected', 404], ['rejected', 404], ['rejected', 404]], JSON.stringify(results));
  assert.deepEqual(counts(), before);
  // A's own ids under A still work: the guard only refuses another customer's.
  assert.equal((await sync([{ key: hex(328), kind: 'status', ...A, url, status: 'offer', applicationId: applied.id, matchId: made.id }]))[0].state, 'duplicate');
  const sameAfterOwn = counts();
  // CV upload: A's match id or A's job under B
  const hankCv = (record, extra) => agent('/api/agent/cv', { method: 'PUT', body: pdf, headers: cvHeaders(record, { 'x-candidate-id': 'hank', 'x-candidate-email': 'hank@example.com', ...extra }) }, 404);
  await hankCv(hex(329), { 'x-job-url': hankJob, 'x-match-id': made.id });
  await hankCv(hex(330), { 'x-job-url': url });
  assert.deepEqual(counts(), sameAfterOwn);
  // CV read with A's id and B's email
  assert.equal((await cvRead('alice', 'hank@example.com')).status, 404);
  assert.equal((await cvRead('gina', 'hank@example.com')).status, 404);
}

// At one employer at most (gh.at_employer, 2 unless the team says otherwise): the server counts, so no computer goes round it.
{
  const place = (n) => 'https://jobs.example.com/careers/hank-place-' + n, before = sql.prepare('SELECT COUNT(*) AS n FROM applydesk_queue').get().n;
  setAutopilot('hank', 1, 20, 0);
  const roles = await sync(['Acme Ltd', 'ACME', 'The Acme Group', 'Globex', ' ', 'Ltd', 'Limited', 'Ltd.'].map((company, n) => ({ key: hex(350 + n), kind: 'match', ...H, ...job, company, role: 'Role ' + n, url: place(n) })));
  assert.deepEqual(roles.map((one) => one.state), ['created', 'created', 'created', 'created', 'rejected', 'created', 'created', 'created'], JSON.stringify(roles));
  const write = (n, status, key = 370 + n) => agent('/api/agent/cv', { method: 'PUT', body: pdf, headers: cvHeaders(hex(key), { 'x-candidate-id': 'hank', 'x-candidate-email': 'hank@example.com', 'x-job-url': place(n) }) }, status);
  const reason = async (n) => (await call('/api/staff/apply-queue?state=ready-to-decide&customer=hank', { headers: owner })).items.find((item) => item.matchId === roles[n].id).employerFull;
  const limit = (value) => sql.prepare(`INSERT INTO engine_settings (candidate_id, settings_json, updated_by, updated_at) VALUES ('hank', ?1, 'o', ?2)
    ON CONFLICT (candidate_id) DO UPDATE SET settings_json = ?1`).run(JSON.stringify({ 'gh.at_employer': value }), new Date().toISOString());
  await write(0, 201);
  assert.equal(await reason(2), undefined, 'one is open, a second may come');
  await write(1, 201);
  assert.match((await write(2, 409)).error, /^2 are open at this employer for them\./);
  assert.equal(await reason(2), '2 are open at this employer');
  assert.equal(await reason(3), undefined, 'another employer');
  assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(roles[2].id).decision, 'pending', 'it is not declined, it waits on the list');
  // Two runs in the same minute: one of them may not write at all, and the other is counted.
  assert.deepEqual((await Promise.allSettled([write(2, 409, 380), write(2, 409, 381)])).map((one) => one.status), ['fulfilled', 'fulfilled']);
  // A CV that is there already may be written again, and names without a name are never one employer.
  await agent('/api/agent/cv', { method: 'PUT', body: Buffer.concat([pdf, Buffer.from('\n')]), headers: cvHeaders(hex(382), { 'x-candidate-id': 'hank', 'x-candidate-email': 'hank@example.com', 'x-job-url': place(1),
    'x-content-sha256': createHash('sha256').update(Buffer.concat([pdf, Buffer.from('\n')])).digest('hex') }) }, 201);
  for (const n of [5, 6, 7]) await write(n, 201);
  // An application that is over makes room, and one that opens again takes it back.
  const sent = (status) => sql.prepare(`INSERT INTO applications (id, match_id, cv_version_id, status, notes, evidence_url, submitted_on, created_at, updated_at) SELECT 'app-hank-0', id, review_cv_id, ?2, '', '', date(?3, '-7 days'), ?3, ?3 FROM matches WHERE id = ?1
    ON CONFLICT (id) DO UPDATE SET status = excluded.status`).run(roles[0].id, status, new Date().toISOString());
  sent('submitted'); assert.equal(await reason(2), '2 are open at this employer');
  sent('rejected'); assert.equal(await reason(2), undefined);
  // Closed in the queue by the team after it was sent: the application keeps its status, and the role is over all the same.
  const queue = (state) => sql.prepare('UPDATE applydesk_queue SET state = ?1 WHERE match_id = ?2').run(state, roles[0].id), was = sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(roles[0].id).state;
  sent('submitted'); queue('closed'); assert.equal(await reason(2), undefined); queue(was);
  // Most employers never say no. After 90 days without an answer it holds the place no longer; an interview does, however old it is.
  const day = (ago) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10), sentOn = (date) => sql.prepare("UPDATE applications SET submitted_on = ? WHERE id = 'app-hank-0'").run(date);
  sent('submitted'); sentOn(day(89)); assert.equal(await reason(2), '2 are open at this employer');
  sentOn(day(92)); assert.equal(await reason(2), undefined, 'a silent employer blocks for 90 days at most');
  sent('interview'); assert.equal(await reason(2), '2 are open at this employer'); sentOn('2026-12-24');
  sent('interview'); await write(2, 409, 383);
  // The team chooses the number, and may ask for one CV at any time.
  limit('none'); assert.equal(await reason(2), undefined);
  limit(1); assert.equal(await reason(2), '2 are open at this employer');
  sql.prepare(`INSERT INTO engine_orders (id, candidate_id, kind, match_id, state, taken_by, asked_by, asked_at, expires_at) VALUES (99001, 'hank', 'cv', ?1, 'taken', 'desk-1', 'o', ?2, '2099-01-01')`).run(roles[2].id, new Date().toISOString());
  await write(2, 201, 384);
  // Nothing of this stays for the checks below.
  const mine = roles.filter((one) => one.id).map((one) => one.id);
  sql.exec('PRAGMA foreign_keys=OFF');
  for (const id of mine) for (const [table, column] of [['applydesk_queue', 'match_id'], ['applications', 'match_id'], ['application_cv_versions', 'match_id'], ['engine_orders', 'match_id'], ['matches', 'id']]) sql.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(id);
  sql.prepare("DELETE FROM agent_records WHERE key BETWEEN ? AND ?").run(hex(350), hex(384));
  sql.prepare("DELETE FROM engine_settings WHERE candidate_id = 'hank'").run();
  sql.exec('PRAGMA foreign_keys=ON');
  setAutopilot('hank', 0, 8, 0);
  sql.prepare("UPDATE applydesk_autopilot SET started_at = NULL WHERE candidate_id = 'hank'").run();
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_queue').get().n, before);
  console.log('Passed at one employer at most: names, two runs, a role that opens again, the number of the team and a CV somebody asked for.');
}

// service ended mid-run: the person leaves the roster and the next write under a held lease is 403
{
  assert((await agent('/api/agent/roster')).people.some((person) => person.candidateId === 'gina'));
  sql.prepare("UPDATE customer_services SET removed_at = ?, removed_by = 'owner@example.com' WHERE candidate_id = 'gina'").run(new Date().toISOString());
  assert(!(await agent('/api/agent/roster')).people.some((person) => person.candidateId === 'gina'));
  const [ended] = await sync([{ key: hex(340), kind: 'match', ...G, ...job, url: 'https://jobs.example.com/careers/gina-3' }]);
  assert.deepEqual([ended.state, ended.status], ['rejected', 403], JSON.stringify(ended));
  assert.match(ended.error, /no live paid service/);
  await agent('/api/agent/cv', { method: 'PUT', body: pdf, headers: cvHeaders(hex(341), { 'x-candidate-id': 'gina', 'x-candidate-email': 'gina@example.com', 'x-job-url': ginaJob, 'x-content-sha256': sha }) }, 403);
  assert.equal((await cvRead('gina', 'gina@example.com')).status, 404);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'gina'").get().n, 2);
}
console.log('Passed autopilot agent link: roster fields and parallel, base CV read (key, matching email, running only, logged), run summary, queue rows from match sync, service ended mid-run 403, nothing written across customers.');
// Deleting a customer removes their queue rows, run summaries and autopilot row, with their matches.
{
  assert(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_queue WHERE candidate_id = 'gina'").get().n >= 1);
  // What the tool and Control keep about her (0048), and an email of a start that still waits.
  const at = new Date().toISOString();
  sql.prepare("INSERT INTO engine_settings (candidate_id, settings_json, updated_by, updated_at) VALUES ('gina', '{}', 'o', ?)").run(at);
  sql.prepare("INSERT INTO customer_facts (candidate_id, draft_text, updated_at) VALUES ('gina', 'Gina facts', ?)").run(at);
  sql.prepare("INSERT INTO engine_orders (candidate_id, kind, asked_by, asked_at, expires_at) VALUES ('gina', 'run', 'o', ?1, ?1)").run(at);
  sql.prepare("INSERT INTO engine_runs (id, candidate_id, agent, started_at, beat_at) VALUES ('r-gina-0001', 'gina', 'desk', ?1, ?1)").run(at);
  sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk-start-mail:gina', '1', ?)").run(at);
  sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('gina', new Date().toISOString());
  await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'gina' } });
  for (const table of ['applydesk_queue', 'applydesk_runs', 'applydesk_autopilot', 'matches', 'engine_settings', 'customer_facts', 'engine_orders', 'engine_runs']) assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE candidate_id = 'gina'`).get().n, 0, table);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE '%:gina'").get().n, 0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE id = 'gina'").get().n, 0);
  console.log('Passed autopilot data deleted with the customer.');
}

// QA 23 Dec 2026 (E3): a role the customer applied to alone (appliedBy: 'customer') is not the team's work, so an automation that
// drafts an email after "Application sent" or "Match approved" says nothing about it. The role the team approved and sent has both.
{
  const answer = 'Hi {first_name},\n\nOur team approved a role for you.\n\nThe GradHarbour team';
  sql.prepare(`INSERT INTO kb_entries (id, kind, topic, channel, subject, surfaces, title, answer, published, state, updated_by, updated_at)
    VALUES ('tpl-news', 'template', 'greeting', 'email', 'News about your roles', '["templates"]', 'News', ?1, ?2, 'published', 'owner@example.com', ?3)`)
    .run(answer, JSON.stringify({ kind: 'template', topic: 'greeting', channel: 'email', subject: 'News about your roles', surfaces: ['templates'], title: 'News', answer }), new Date().toISOString());
  for (const [step, event] of [['applications', 'application.sent'], ['matches', 'match.approved']]) {
    const data = { name: event, step, event, action: 'customer-email', config: { template: 'tpl-news' } };
    const { rule } = await call('/api/staff/automations', { method: 'POST', headers: owner, data }, 201);
    await call('/api/staff/automations/' + rule.id, { method: 'PUT', headers: owner, data: { ...data, version: rule.version, enabled: true, test: false } });
    // The rule reads from three days ago, so it meets every role Erin applied to alone above (each one sent yesterday).
    sql.prepare(`INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run('cursor:' + event, dublinDay(-3) + 'T00:00:00.000Z');
  }
  const waiting = () => sql.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE status = 'queued'").get().n;
  for (let turn = 0; turn < 20 && (turn === 0 || waiting()); turn += 1) {
    const jobs = [];
    await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => jobs.push(promise) });
    await Promise.all(jobs);
  }
  assert.equal(waiting(), 0);
  const role = (n) => sql.prepare("SELECT m.id, a.id AS application FROM matches m JOIN applications a ON a.match_id = m.id WHERE m.candidate_id = 'erin' AND m.url = ?").get(erinJob(n));
  assert.deepEqual([6, 7, 20].map((n) => sql.prepare('SELECT value FROM automation_state WHERE key = ?').get('applydesk-self-applied:' + role(n).id)?.value), ['customer', 'customer', 'customer']);
  const drafted = sql.prepare("SELECT source_key AS source FROM mail_drafts WHERE kind = 'automation' AND candidate_id = 'erin'").all().map((row) => row.source.split(':').slice(2).join(':')).sort();
  assert.deepEqual(drafted, ['application.sent:' + role(23).application, 'match.approved:' + role(23).id]);
  console.log('Passed automations and a role the customer applied to alone: no draft says we approved it or sent it.');
}
