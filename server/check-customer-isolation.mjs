import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Akshay's QA, 10 Dec 2026 (section 4): two synthetic customers, Aoife and Brian. Each one's CV, support questions,
// forms, roles and export stay theirs; a replaced or deleted CV is gone from storage; Brian can neither read nor delete
// Aoife's CV by its id. Also: database migrations only ever add (no DROP, no RENAME), and the journal lists every file.
const migrations = new URL('../drizzle/', import.meta.url);
const sqlFiles = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
for (const name of sqlFiles) sql.exec(await readFile(new URL(name, migrations), 'utf8'));

// 1. Migrations only add. A live database is never changed by removing or renaming a table or column.
for (const name of sqlFiles) {
  const text = (await readFile(new URL(name, migrations), 'utf8')).replace(/--[^\n]*/g, '');
  assert.doesNotMatch(text, /\bDROP\s+(TABLE|COLUMN|INDEX|VIEW|TRIGGER)\b/i, name + ' drops something');
  assert.doesNotMatch(text, /\bRENAME\b/i, name + ' renames something');
}
const journal = JSON.parse(await readFile(new URL('meta/_journal.json', migrations), 'utf8')).entries;
// Two parts were built at the same time, so 0061 stands after 0062: the journal keeps the order of the release, and each entry is later than the one before.
assert.deepEqual(journal.map((entry) => entry.tag + '.sql').sort(), sqlFiles, 'the journal lists every migration');
journal.forEach((entry, index) => assert.ok(!index || entry.when > journal[index - 1].when, entry.tag + ' is later than the one before'));
journal.forEach((entry, index) => assert.equal(entry.idx, index, entry.tag + ' has the next number'));
assert.equal(new Set(sqlFiles.map((name) => name.slice(0, 4))).size, sqlFiles.length, 'no two migrations share a number');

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
const BUCKET = { put(key, bytes) { files.set(key, new Uint8Array(bytes)); }, get(key) { const bytes = files.get(key); return bytes ? { body: bytes } : null; },
  delete(key) { files.delete(key); } };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const origin = 'https://gradharbour.example';
const aoife = { 'oai-authenticated-user-id': 'iso-aoife', 'oai-authenticated-user-email': 'aoife.iso@example.com' };
const brian = { 'oai-authenticated-user-id': 'iso-brian', 'oai-authenticated-user-email': 'brian.iso@example.com' };

async function request(path, { method = 'GET', headers = {}, body, data } = {}) {
  const init = { method, headers: { origin, 'cf-connecting-ip': '203.0.113.7', ...headers } };
  if (data !== undefined) { init.body = JSON.stringify(data); init.headers['content-type'] = 'application/json'; }
  else if (body !== undefined) init.body = body;
  return worker.fetch(new Request(origin + path, init), env);
}
async function call(path, options, status = 200) {
  const response = await request(path, options);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text ? JSON.parse(text) : null;
}
// A small synthetic PDF, different per call so each upload is a new file.
const pdf = (label) => Buffer.from(`%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /ID [(${label})] >>\nstartxref\n29\n%%EOF\n`);
const upload = (who, label) => call('/api/cv', { method: 'POST', headers: { ...who, 'content-type': 'application/pdf', 'x-filename': label + '.pdf' },
  body: pdf(label) }, 201).then((result) => result.cv);
// What a customer finds under Details: their answers and their CV.
const details = (who) => call('/api/me/details', { headers: who });
const key = (id) => 'candidate-cvs/' + id;

await call('/api/account', { method: 'POST', headers: aoife });
await call('/api/account', { method: 'POST', headers: brian });

// 2. Each customer uploads a CV. Brian cannot read or delete Aoife's, even with its exact id.
const aoifeFirst = await upload(aoife, 'aoife-first');
const brianCv = await upload(brian, 'brian-cv');
assert.equal((await request('/api/cv/' + encodeURIComponent(aoifeFirst.id), { headers: brian })).status, 404);
assert.equal((await request('/api/cv/' + encodeURIComponent(aoifeFirst.id), { method: 'DELETE', headers: brian })).status, 404);
assert.equal((await details(aoife)).cv.id, aoifeFirst.id, 'Brian’s delete did not touch Aoife’s CV');
assert(files.has(key(aoifeFirst.id)));
assert.equal((await details(brian)).cv.id, brianCv.id, 'Brian sees only his own CV');

// 3. Aoife replaces her CV: the new one is hers, the old file is gone from storage, Brian's is untouched.
const aoifeSecond = await upload(aoife, 'aoife-second');
assert.notEqual(aoifeSecond.id, aoifeFirst.id);
assert.equal((await details(aoife)).cv.id, aoifeSecond.id);
assert.equal((await request('/api/cv/' + encodeURIComponent(aoifeFirst.id), { headers: aoife })).status, 404, 'the replaced CV no longer downloads');
assert(!files.has(key(aoifeFirst.id)), 'the replaced CV file is removed from storage');
assert(files.has(key(brianCv.id)));
const downloaded = await request('/api/cv/' + encodeURIComponent(aoifeSecond.id), { headers: aoife });
assert.equal(downloaded.status, 200);
assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), pdf('aoife-second'), 'the download is the exact file uploaded');

// 4. Aoife deletes her CV: it stops downloading, the file leaves storage, a second delete says not found.
assert.equal((await request('/api/cv/' + encodeURIComponent(aoifeSecond.id), { method: 'DELETE', headers: aoife })).status, 204);
assert.equal((await details(aoife)).cv, null);
assert.equal((await request('/api/cv/' + encodeURIComponent(aoifeSecond.id), { headers: aoife })).status, 404);
assert(!files.has(key(aoifeSecond.id)));
assert.equal((await request('/api/cv/' + encodeURIComponent(aoifeSecond.id), { method: 'DELETE', headers: aoife })).status, 404);
assert.equal((await request('/api/cv/' + encodeURIComponent(brianCv.id), { headers: brian })).status, 200, 'Brian’s CV still downloads');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM cv_cleanup').get().n, 0, 'no cleanup left waiting');

// 5. Details, support questions, forms and the data export stay with their owner.
await call('/api/me/details', { method: 'PUT', headers: aoife, data: { values: { name: 'Aoife Iso', city: 'Galway' } } });
assert.equal((await details(aoife)).answers.city, 'Galway');
assert.doesNotMatch(JSON.stringify(await details(brian)), /aoife|galway/i, 'Brian’s details hold nothing of Aoife’s');
const aoifeQuestion = 'Aoife private question about my visa dates';
await call('/api/support', { method: 'POST', headers: aoife, data: { message: aoifeQuestion } }, 201);
await call('/api/contact', { method: 'POST', data: { service: 'pricing', name: 'Aoife Iso', email: 'aoife.iso@example.com',
  message: 'Aoife contact form message about pricing.' } }, 201);
const brianSupport = JSON.stringify(await call('/api/support', { headers: brian }));
assert.doesNotMatch(brianSupport, /Aoife private question/);
const aoifeTicket = sql.prepare('SELECT id FROM support_messages WHERE candidate_id = ?').get('iso-aoife');
assert(aoifeTicket, 'Aoife’s support question was saved');
{
  const replies = await request('/api/support/' + encodeURIComponent(aoifeTicket.id) + '/replies', { headers: brian });
  const text = await replies.text();
  assert(replies.status === 404 || !/visa dates/.test(text), 'Brian cannot read replies to Aoife’s question');
}
const brianExport = await request('/api/application-service/export', { headers: brian });
assert.equal(brianExport.status, 200);
const brianText = await brianExport.text();
assert.doesNotMatch(brianText, /aoife|iso-aoife/i, 'Brian’s export holds nothing of Aoife’s');
const aoifeText = await (await request('/api/application-service/export', { headers: aoife })).text();
assert.match(aoifeText, /Aoife contact form message/, 'Aoife’s export includes her own contact form');
assert.doesNotMatch(aoifeText, /brian/i, 'Aoife’s export holds nothing of Brian’s');

// 6. A role belongs to its customer: Brian neither sees nor stops one of Aoife's that our team is preparing. She can stop it.
{
  const at = new Date().toISOString();
  sql.prepare(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
    VALUES ('iso-role', 'iso-aoife', 'Synthetic Bank', 'Analyst', 'Galway', 'https://jobs.example.com/iso', '', 'approved', ?, ?)`).run(at, at);
  const roles = async (who) => (await call('/api/progress', { headers: who })).applications.map((item) => [item.id, item.stage]);
  const stop = (who, status) => call('/api/me/applications/stop', { method: 'POST', headers: who, data: { matchId: 'iso-role' } }, status);
  assert.deepEqual([await roles(aoife), await roles(brian)], [[['iso-role', 'approved']], []]);
  await stop(brian, 404);
  assert.deepEqual(await roles(aoife), [['iso-role', 'approved']], 'Brian’s stop did not touch Aoife’s role');
  await stop(aoife);
  assert.deepEqual(await roles(aoife), [['iso-role', 'declined']]);
}

// 7. What the tool sends and the team sets for one customer never shows up at the other: not in the tool's file, not in Control, and on
// no customer's page at all.
{
  const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };
  const at = new Date().toISOString();
  for (const id of ['iso-aoife', 'iso-brian']) {
    sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?) ON CONFLICT(candidate_id) DO UPDATE SET mode = 'active'").run(id, at);
    sql.prepare("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?1, ?1, 'application-support', '2025-01-01', '2099-12-31', 'o', ?2, 'o', ?2)").run(id, at);
    sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, updated_by, updated_at) VALUES (?1, 1, 12, ?2, 'o', ?2)").run(id, at);
  }
  const { key: agentKey } = await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'iso-desk' } }, 201);
  const tool = (path, { headers = {}, ...options } = {}, status) => call(path, { ...options, headers: { ...headers, authorization: 'Bearer ' + agentKey } }, status);
  const A = { candidateId: 'iso-aoife', email: 'aoife.iso@example.com' }, B = { candidateId: 'iso-brian', email: 'brian.iso@example.com' };
  const file = (who, status) => tool('/api/agent/people/' + who.candidateId, { headers: { 'X-Candidate-Email': who.email } }, status);
  const sheet = (who) => call('/api/staff/candidates/' + who.candidateId + '/engine', { headers: owner });
  const SECRET = /Zebra/; // in every text below that belongs to Aoife
  await call('/api/staff/candidates/iso-aoife/engine', { method: 'PUT', headers: owner, data: { version: (await sheet(A)).version, change: { settings: { 'gh.note': 'Zebra note', 'schedule.min_fit': 90 } } } });
  await tool('/api/agent/people/iso-aoife/facts', { method: 'POST', headers: { 'X-Candidate-Email': A.email }, data: { text: 'Zebra facts' } }, 201);
  await tool('/api/agent/people/iso-aoife/facts', { method: 'POST', headers: { 'X-Candidate-Email': B.email }, data: { text: 'Wrong person' } }, 404);
  assert.equal((await call('/api/application-service/export', { headers: aoife })).facts, null, 'a draft that nobody confirmed is not in her copy');
  await call('/api/staff/candidates/iso-aoife/facts', { method: 'PUT', headers: owner, data: { version: 1, text: 'Zebra facts', confirm: true } });
  await call('/api/staff/engine/orders', { method: 'POST', headers: owner, data: { customers: ['iso-aoife'], kind: 'find', note: 'Zebra order' } }, 201);
  const beat = (runs) => tool('/api/agent/beat', { method: 'POST', data: { schema: 'gradharbour.applyjet.beat.v1', runs } });
  assert.deepEqual((await beat([{ runId: 'r-iso-00001', ...A, step: 'find', note: 'Zebra run' }])).orders.map((order) => [order.candidateId, order.kind]), [['iso-aoife', 'run'], ['iso-aoife', 'find']], 'hers alone: the one that her confirmed facts gave, and the one just asked for');
  // Brian's id with Aoife's email, and her run under his name.
  assert.deepEqual((await beat([{ runId: 'r-iso-00002', candidateId: 'iso-brian', email: A.email }])).stop, [{ candidateId: 'iso-brian', why: 'unknown' }]);
  await tool('/api/agent/runs', { method: 'POST', data: { ...B, runId: 'r-iso-00001', startedAt: at, finishedAt: at } }, 409);
  assert.deepEqual((await tool('/api/agent/evals', { method: 'POST', data: { ...B, evals: [{ matchId: 'iso-role', score: 5, verdict: 'Skip' }] } })).results.map((row) => row.state), ['ignored']);
  await file({ candidateId: 'iso-aoife', email: B.email }, 404);
  assert.match(JSON.stringify(await file(A)), SECRET);
  const brians = [await file(B), await sheet(B), await call('/api/staff/candidates/iso-brian/facts', { headers: owner }), await call('/api/staff/engine?customer=iso-brian', { headers: owner }), await call('/api/staff/engine/runs?customer=iso-brian', { headers: owner })];
  for (const answer of brians) assert.doesNotMatch(JSON.stringify(answer), /Zebra|aoife/i);
  assert.equal(brians[0].settings['schedule.min_fit'], 70);
  for (const who of [aoife, brian]) for (const path of ['/api/progress', '/api/me/details', '/api/session', '/api/application-service/export']) {
    let text = await (await request(path, { headers: who })).text();
    if (path.endsWith('/export')) {
      // The one place that gives a customer their own confirmed facts. The settings, the notes, the order and the run stay ours (24 Dec 2026).
      const { facts, ...rest } = JSON.parse(text);
      assert.equal(facts?.confirmed ?? null, who === aoife ? 'Zebra facts' : null);
      assert.doesNotMatch(text, /Lowest fit|ownSettings/);
      text = JSON.stringify(rest);
    }
    assert.doesNotMatch(text, /Zebra|min_fit|settingsRev|r-iso-0000/, path);
    assert.equal((await request('/api/staff/engine', { headers: who })).status, 403);
    // The board of the work and the bell are the team's alone.
    for (const closed of ['/api/staff/work/board', '/api/staff/work/history?kind=role&id=iso-role', '/api/staff/notices', '/api/staff/notices/news']) assert.equal((await request(closed, { headers: who })).status, 403, closed);
    assert.doesNotMatch(text, /staff_notices|notices|givenBy|given_by|done_by/, path);
  }
}

console.log('Passed: migrations only add, CV upload/replace/delete per customer, no cross-customer CV read or delete, '
  + 'details, support, export and role isolation, and nothing of the tool or of Control crosses from one customer to the other.');
