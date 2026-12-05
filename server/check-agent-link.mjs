import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import worker from '../dist/server/index.js';

// Agent link and activity log (docs/AGENT-LINK.md): agent keys are owner-made and stored hashed; every agent call names
// one person by id AND email; one agent per person per step; record keys make syncs safe to repeat; jobs are compared
// by canonical link within one person; applications need the person's approval of the exact CV file; ATS scores are
// stored; one email is one person; and every change and sign-in gets a tracking id.
const sql = new DatabaseSync(':memory:');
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
const env = { DB, BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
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

// People: Alice and Bob have the application service on, Carol paused it, Dave asked for deletion.
for (const [headers, name] of [[alice, 'Alice'], [bob, 'Bob'], [carol, 'Carol'], [dave, 'Dave']]) {
  await call('/api/account', { method: 'POST', headers });
  await call('/api/profile', { method: 'PUT', headers, data: { name, location: 'Dublin', educationLevel: 'MSc', targetRoles: 'Analyst', skills: 'SQL', employmentPreferences: '' } });
}
const permit = sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, 'cv', '{}', ?)");
for (const [id, mode] of [['alice', 'active'], ['bob', 'active'], ['carol', 'paused'], ['dave', 'active']]) permit.run(id, mode, new Date().toISOString());
sql.prepare('INSERT INTO service_deletion_requests VALUES (?, ?)').run('dave', new Date().toISOString());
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

// One person per call, named by id AND email. Any other pairing is "no such person".
await agent('/api/agent/people/alice', { headers: { 'x-candidate-email': 'bob@example.com' } }, 404);
await agent('/api/agent/people/alice', {}, 404);
await agent('/api/agent/people/nobody', { headers: { 'x-candidate-email': 'alice@example.com' } }, 404);
assert.equal((await agent('/api/agent/people/alice', { headers: { 'x-candidate-email': 'ALICE@example.com' } })).person.mode, 'active');
const daveContext = await agent('/api/agent/people/dave', { headers: { 'x-candidate-email': 'dave@example.com' } });
assert.equal(daveContext.person.deleting, true);
assert.equal(daveContext.matches, undefined);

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
  'x-candidate-email': 'alice@example.com', 'x-job-url': url, 'x-content-sha256': sha, 'x-ats-score': '84', 'x-filename': 'alice-cv.pdf', ...extra });
const upload = (record, extra, status, body = pdf) => agent('/api/agent/cv', { method: 'PUT', headers: cvHeaders(record, extra), body }, status);
await upload(hex(20), {}, 409);
await lease({ ...A, stage: 'tailor' });
await upload(hex(20), { 'x-content-sha256': 'a'.repeat(64) }, 422);
await upload(hex(20), { 'x-ats-score': '' }, 422);
await upload(hex(20), { 'x-ats-score': '101' }, 422);
await upload(hex(20), { 'x-job-url': 'https://jobs.example.com/unknown' }, 404);
await upload(hex(20), { 'x-candidate-email': 'bob@example.com' }, 404);
const cv = await upload(hex(20), {}, 201);
assert.equal(cv.atsScore, 84);
assert.deepEqual({ ...sql.prepare('SELECT sha256, ats_score AS score, candidate_id AS person FROM application_cv_versions WHERE id = ?').get(cv.id) },
  { sha256: sha, score: 84, person: 'alice' });
assert.equal((await upload(hex(20), {}, 200)).state, 'duplicate');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM application_cv_versions WHERE candidate_id = 'alice'").get().n, 1);

// Applications: only after the person approves the job with that exact CV; one per job.
await lease({ ...A, stage: 'apply' });
const application = (key, extra = {}) => ({ key, kind: 'application', ...A, url, cvSha256: sha, ...extra });
assert.match((await sync([application(hex(30))]))[0].error, /not approved/);
await call(`/api/matches/${made.id}/decision`, { method: 'POST', headers: alice, data: { decision: 'approved', cvVersionId: cv.id } });
assert.match((await sync([application(hex(31), { cvSha256: 'b'.repeat(64) })]))[0].error, /not the one the person approved/);
const [applied] = await sync([application(hex(32))]);
assert.equal(applied.state, 'created', JSON.stringify(applied));
const [twice] = await sync([application(hex(33), { url: url + '/?utm_campaign=x' })]);
assert.deepEqual([twice.state, twice.id], ['duplicate', applied.id]);
assert.equal(sql.prepare('SELECT cv_version_id AS cv FROM applications WHERE id = ?').get(applied.id).cv, cv.id);
// A new CV after approval sends the job back for approval; the old approval no longer counts.
const job11 = 'https://boards.example.com/embed?gh_jid=11';
const cvA = await upload(hex(21), { 'x-job-url': job11 }, 201);
await call(`/api/matches/${again[2].id}/decision`, { method: 'POST', headers: alice, data: { decision: 'approved', cvVersionId: cvA.id } });
const pdf2 = Buffer.concat([pdf, Buffer.from('\n')]);
await upload(hex(22), { 'x-job-url': job11, 'x-content-sha256': createHash('sha256').update(pdf2).digest('hex') }, 201, pdf2);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(again[2].id).decision, 'pending');
assert.equal((await sync([application(hex(34), { url: job11 })]))[0].state, 'rejected');

// Outcomes: a new status updates once; a note is added under the existing notes.
await lease({ ...A, stage: 'track' });
const [moved] = await sync([{ key: hex(40), kind: 'status', ...A, url, status: 'interview', notes: 'Phone screen 12 Dec' }]);
assert.equal(moved.state, 'updated', JSON.stringify(moved));
assert.equal((await sync([{ key: hex(41), kind: 'status', ...A, url, status: 'interview' }]))[0].state, 'duplicate');
assert.equal((await sync([{ key: hex(42), kind: 'status', ...A, url, status: 'hired' }]))[0].state, 'rejected');
const tracked = sql.prepare('SELECT status, notes FROM applications WHERE id = ?').get(applied.id);
assert.equal(tracked.status, 'interview');
assert.match(tracked.notes, /\d{4}-\d{2}-\d{2}: Phone screen 12 Dec$/);

// Paused: no new work, outcomes still tracked. Withdrawn: nothing. A repeated key still answers as before.
sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'alice'").run();
assert.match((await sync([{ key: hex(10), kind: 'match', ...A, ...job, url: 'https://jobs.example.com/new' }]))[0].error, /not on/);
assert.equal((await sync([{ key: hex(43), kind: 'status', ...A, url, status: 'offer' }]))[0].state, 'updated');
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'alice'").run();
assert.match((await sync([{ key: hex(44), kind: 'status', ...A, url, status: 'rejected' }]))[0].error, /withdrew/);
assert.equal((await sync([{ key: hex(1), kind: 'match', ...A, ...job, url }]))[0].state, 'duplicate');
sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'alice'").run();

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

// One email, one person: a second sign-in method with the same verified email opens the same record.
const aliceGoogle = as('google:' + 'a'.repeat(64), 'Alice@Example.com');
await call('/api/account', { method: 'POST', headers: aliceGoogle });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE email = 'alice@example.com' COLLATE NOCASE").get().n, 1);
assert((await call('/api/matches', { headers: aliceGoogle })).matches.some((match) => match.id === made.id));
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
has((row) => row.actor_kind === 'customer' && row.action === 'Profile updated' && row.candidate_id === 'alice', 'profile');
has((row) => row.actor_kind === 'customer' && row.action === 'Match approved' && row.subject_id === made.id && row.candidate_id === 'alice', 'approval');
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
sql.prepare('INSERT INTO service_deletion_requests VALUES (?, ?)').run('bob', new Date().toISOString());
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'bob' } });
for (const table of ['agent_records', 'agent_leases', 'matches']) assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE candidate_id = 'bob'`).get().n, 0, table);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE actor_email = 'bob@example.com' OR candidate_id = 'bob' OR actor_id = 'bob' OR subject_id = 'bob'").get().n, 0);
assert(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE actor_email = 'deleted account'").get().n >= 2);
console.log('Passed one email per person (unique index, second sign-in method) and the activity log: tracking ids, sign-ins, customer, staff, agent and visitor rows, search, paging, deletion.');
