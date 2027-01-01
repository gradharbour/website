import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// What the window of a CV can do beside showing it (docs/AGENT-LINK.md "The window of a CV"): the letter as files, what would raise the score, a link
// that is only scored, many CVs in one step, the words of a CV changed on the page, and the page to prepare an interview.
// Two customers, two keys and every role of the team: nothing of one ever shows up at the other.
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
  exec() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { calls += 1; return this.exec().results[0] || null; }
  async all() { calls += 1; return this.exec(); }
  async run() { return this.all(); }
}
// between: what somebody else does after the reads of a call and before its first batch that writes.
let between = null;
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  calls += 1;
  if (between && queries.some((query) => /^\s*(INSERT|UPDATE|DELETE)/.test(query.query) && !/engine_orders SET\s+state = CASE/.test(query.query))) { const work = between; between = null; work(); }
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
async function raw(path, { method = 'GET', data, body, headers = owner } = {}, status = 200) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}), ...headers }, body: data ? JSON.stringify(data) : body }), env);
  if (status !== null && response.status !== status) assert.equal(response.status, status, method + ' ' + path + ' ' + (await response.text()).slice(0, 400));
  return response;
}
const call = async (path, options, status) => { const text = await (await raw(path, options, status)).text(); return text ? JSON.parse(text) : {}; };
const put = (query, ...args) => sql.prepare(query).run(...args);
const get = (query, ...args) => { const row = sql.prepare(query).get(...args); return row ? { ...row } : null; };
const minutes = (count) => new Date(Date.now() + count * 60000).toISOString();
const sha = (data) => createHash('sha256').update(data).digest('hex');
const said = async (path, options, status, pattern) => { const { error } = await call(path, options, status); assert.match(error, pattern); };

for (const [headers, name] of [[aoife, 'Aoife Byrne'], [brian, 'Brian Kelly']]) {
  await call('/api/account', { method: 'POST', headers });
  await call('/api/me/details', { method: 'PUT', headers, data: { values: { name, locations: 'Dublin', educationLevel: 'master', roles: 'Analyst', skills: 'SQL' } } });
}
for (const [email, role] of [['mate@example.com', 'admin'], ['booker@example.com', 'bookings']]) await call('/api/staff/access', { method: 'PUT', data: { email, role, enabled: true } });
for (const id of ['aoife', 'brian']) {
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)", id, minutes(-900));
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)", id + '-s', id, minutes(-900), minutes(-900));
  put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES (?, 1, 10, ?, 1, 'owner@example.com', ?)", id, minutes(-800), minutes(-800));
}
const keys = {};
for (const name of ['tool-1', 'tool-2']) keys[name] = (await call('/api/staff/agents', { method: 'POST', data: { name } }, 201)).key;
const A = { candidateId: 'aoife', email: 'aoife@example.com' }, B = { candidateId: 'brian', email: 'brian@example.com' };
const agent = (path, { key = 'tool-1', headers = {}, ...more } = {}, status) => call('/api/agent' + path, { ...more, headers: { authorization: 'Bearer ' + keys[key], ...headers } }, status);
const who = (person) => ({ 'x-candidate-id': person.candidateId, 'x-candidate-email': person.email });
for (const person of [A, B]) await agent('/leases', { method: 'POST', data: { ...person, stage: 'tailor' } });

const role = (id, candidate, company, more = {}) => {
  put("INSERT INTO matches (id, candidate_id, company, role, location, notes, url, decision, created_at, closed_at) VALUES (?, ?, ?, ?, 'Dublin', '', ?, ?, ?, ?)", id, candidate, company, more.role || 'Data Analyst', 'https://jobs.example.com/' + id, more.decision || 'pending', minutes(-600), more.closed || null);
  if (more.state !== null) put('INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at, taken_by, taken_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, candidate, more.state || 'ready-to-decide', minutes(-500), minutes(-500), more.taken || null, more.taken ? minutes(-1) : null);
};
const cv = (id, candidate, match, { at = -200, letter = null, by = 'tool-1', score = 80 } = {}) => {
  put("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind, cover_letter_text) VALUES (?, ?, ?, ?, 9, ?, ?, 'ats-hound', ?)", id, candidate, match, id + '.pdf', minutes(at), score, letter);
  put("INSERT INTO agent_records (key, candidate_id, kind, agent, result_id, created_at) VALUES (?, ?, 'cv', ?, ?, ?)", sha('cv' + id).slice(0, 32), candidate, by, id, minutes(at));
  put('UPDATE matches SET review_cv_id = ? WHERE id = ?', id, match);
};
const applied = (match, version, status = 'submitted') => put("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, cv_version_id) VALUES (?, ?, ?, '', 'https://example.com/proof', ?, ?, ?, ?)", 'a-' + match, match, status, minutes(-60), minutes(-60), minutes(-60).slice(0, 10), version);
role('m1', 'aoife', 'Harbour Bank');
role('b1', 'brian', 'Quay Foods');
cv('v1', 'aoife', 'm1');
cv('b-v1', 'brian', 'b1');

// ---------- 2. The cover letter as Word and PDF ----------
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
// The smallest zip whose central directory names word/document.xml.
function word(text) {
  const name = Buffer.from('word/document.xml'), data = Buffer.from(text);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
  const at = local.length + name.length + data.length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}
{
  const letter = (id, body, type, { person = A, key, hash = sha(body), name = 'Aoife-Letter-HAR' } = {}, status = 201) => agent('/cv/' + id + '/letter', { method: 'POST', body, key,
    headers: { ...who(person), 'content-type': type, 'x-content-sha256': hash, 'x-filename': name + (type === DOCX ? '.docx' : '.pdf') } }, status);
  const text = (id, words, person = A, status = 201) => agent('/cv/' + id + '/cover-letter', { method: 'POST', data: { ...person, text: words } }, status);
  const docx = word('one'), pdf = Buffer.from('%PDF-1.7 one');
  assert.match((await letter('v1', docx, DOCX, {}, 409)).error, /Send the text of the cover letter first/);
  await text('v1', 'Dear team,\nI write about the role.');
  assert.deepEqual(await letter('v1', docx, DOCX), { state: 'created', id: 'v1', sha256: sha(docx), filename: 'Aoife-Letter-HAR.docx' });
  await letter('v1', pdf, 'application/pdf');
  assert.equal((await letter('v1', docx, DOCX, {}, 200)).state, 'duplicate');
  assert.deepEqual([...files.keys()].filter((key) => key.startsWith('candidate-letters/')).sort(), ['candidate-letters/v1.docx', 'candidate-letters/v1.pdf']);
  // Refused: another customer, another key, a CV nobody knows, another kind of file, a broken one, a wrong fingerprint, one that is too big.
  await letter('v1', docx, DOCX, { person: B }, 404);
  await letter('b-v1', docx, DOCX, {}, 404);
  await letter('v1', docx, DOCX, { key: 'tool-2' }, 409);
  await letter('nobody', docx, DOCX, {}, 404);
  await letter('v1', Buffer.from('hello'), 'text/plain', {}, 415);
  await letter('v1', Buffer.from('hello'), DOCX, {}, 422);
  await letter('v1', Buffer.from('hello'), 'application/pdf', {}, 422);
  await letter('v1', word('two'), DOCX, { hash: sha('else') }, 422);
  sql.prepare("UPDATE application_cv_versions SET files_checked = 1 WHERE id = 'v1'").run();
  assert.match((await letter('v1', word('<w:ins w:id="1"/>'), DOCX, {}, 422)).error, /still says what it was made with/, 'a trace of a program');
  await letter('v1', Buffer.alloc(2 * 1024 * 1024 + 1), DOCX, {}, 413);
  // In the window of the CV and in the Apply pack, for owners and admins only.
  const panel = await call('/api/staff/cvs/v1', { headers: mate });
  assert.deepEqual(panel.cv.letterFiles, { word: 'Aoife-Letter-HAR.docx', pdf: 'Aoife-Letter-HAR.pdf' });
  assert.equal(panel.cv.letter, 'Dear team,\nI write about the role.', 'the text stays readable');
  const got = await raw('/api/staff/cvs/v1/letter.docx', { headers: mate });
  assert.equal(got.headers.get('content-type'), DOCX);
  assert.match(got.headers.get('content-disposition'), /Aoife-Letter-HAR\.docx/);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), docx);
  assert.equal((await raw('/api/staff/cvs/v1/letter.pdf')).headers.get('content-type'), 'application/pdf');
  for (const headers of [booker, aoife, brian]) await raw('/api/staff/cvs/v1/letter.pdf', { headers }, 403);
  await raw('/api/staff/cvs/b-v1/letter.pdf', {}, 404);
  await raw('/api/staff/cvs/v1/letter.exe', {}, 404);
  assert.equal(get("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Cover letter downloaded' AND subject_id = 'v1'").n, 2, 'each download is in the log');
  put("UPDATE matches SET decision = 'approved' WHERE id = 'm1'");
  put("UPDATE applydesk_queue SET state = 'ready-to-apply' WHERE match_id = 'm1'");
  put("UPDATE applydesk_queue SET taken_by = 'mate@example.com', taken_at = ? WHERE match_id = 'm1'", minutes(-1));
  assert.deepEqual((await call('/api/staff/apply-queue/m1/pack', { headers: mate })).pack.coverLetterFiles, { word: 'Aoife-Letter-HAR.docx', pdf: 'Aoife-Letter-HAR.pdf' });
  // Another text: the files of the older one are gone, so that nobody sends a letter that says something else.
  await text('v1', 'Dear team,\nAnother letter.');
  assert.equal((await call('/api/staff/cvs/v1')).cv.letterFiles, null);
  await raw('/api/staff/cvs/v1/letter.pdf', {}, 404);
  between = () => put("UPDATE application_cv_versions SET cover_letter_text = 'A third one' WHERE id = 'v1'");
  assert.match((await letter('v1', word('three'), DOCX, {}, 409)).error, /changed before its file/);
  between = null;
  await letter('v1', word('three'), DOCX);
  assert.deepEqual((await call('/api/staff/cvs/v1')).cv.letterFiles, { word: 'Aoife-Letter-HAR.docx', pdf: null });
  // Once the application went out nothing changes.
  applied('m1', 'v1');
  assert.match((await letter('v1', word('four'), DOCX, {}, 409)).error, /locked/);
  assert.equal((await letter('v1', word('three'), DOCX, {}, 200)).state, 'duplicate');
  put("DELETE FROM applications WHERE id = 'a-m1'");
  // Paused, ended, or asked to be deleted: nothing new.
  put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'aoife'");
  await letter('v1', word('four'), DOCX, {}, 409);
  put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'");
  // The customer hears nothing of the files.
  for (const path of ['/api/progress', '/api/application-service/export']) assert(!/letterFiles|letter_docx|Letter-HAR/.test(await (await raw(path, { headers: aoife })).text()), path);
}
console.log('Passed the cover letter as Word and PDF: with the text, for one CV of one customer, and gone with an older text.');

// ---------- 3. What would raise the score, and the weak lines ----------
{
  const words = (id, more = {}, status = 200, { person = A, key } = {}) => agent('/cv/' + id + '/words', { method: 'PUT', key, data: { ...person, source: '## Professional Summary\nAnalyst with four years of reports.',
    gains: [{ what: 'Power BI', points: 4.26, kind: 'skill' }, { what: 'Data Analyst', points: 5, kind: 'title' }], weak: [{ line: 'Worked on reports', tip: 'add a measured result' }], ...more } }, status);
  const score = async (id) => (await call('/api/staff/cvs/' + id, { headers: mate })).score;
  assert.deepEqual([(await score('v1')).gains, (await score('v1')).weak], [null, null], 'an older CV says nothing, and never "nothing to gain"');
  assert.deepEqual(await words('v1'), { state: 'saved', id: 'v1' });
  assert.deepEqual((await score('v1')).gains, [{ what: 'Power BI', points: 4.3, kind: 'skill' }, { what: 'Data Analyst', points: 5, kind: 'title' }]);
  assert.deepEqual((await score('v1')).weak, [{ line: 'Worked on reports', tip: 'add a measured result' }]);
  assert.deepEqual((await call('/api/staff/cvs/v1')).cv.letterFiles, { word: 'Aoife-Letter-HAR.docx', pdf: null }, 'the letter beside them stays');
  // Nonsense is left out, a long list is cut, and a call without the words keeps those that are there.
  await words('v1', { source: undefined, gains: [{ what: '', points: 4 }, { what: 'x', points: -3 }, { what: 'y', points: 'many' }, 'z', { what: 'SQL', points: 2, kind: 'other' }], weak: Array.from({ length: 40 }, () => ({ line: 'a'.repeat(900), tip: 'b'.repeat(900) })) });
  const now = await score('v1');
  assert.deepEqual([now.gains, now.weak.length > 5 && now.weak.length <= 12, now.weak[0].line.length], [[{ what: 'SQL', points: 2, kind: 'word' }], true, 400]);
  assert.match(get("SELECT source_text AS text FROM cv_papers WHERE version_id = 'v1'").text, /four years of reports/);
  await words('v1', { source: 'x'.repeat(30001) }, 422);
  await words('v1', {}, 404, { person: B });
  await words('b-v1', {}, 404);
  await words('v1', {}, 409, { key: 'tool-2' }); // without the step of this customer
  applied('m1', 'v1');
  await words('v1', {}, 409);
  put("DELETE FROM applications WHERE id = 'a-m1'");
  // Only owners and admins read them, and they are in no page of the customer.
  await raw('/api/staff/cvs/v1', { headers: booker }, 403);
  for (const path of ['/api/progress', '/api/application-service/export']) assert(!/Power BI|gains|measured result|four years of reports/.test(await (await raw(path, { headers: aoife })).text()), path);
}
console.log('Passed the gains and the weak lines: five at most, only for the team, and nothing for an older CV.');

// ---------- 4. A pasted link is scored, and nothing is put on a list ----------
const LINK = 'https://jobs.example.com/data-analyst?id=7';
const beat = (take = 5, key = 'tool-1', more = {}) => agent('/beat', { method: 'POST', key, data: { schema: 'gradharbour.applyjet.beat.v1', app: 'test', take, ...more } });
const askTool = (data, status = 201, headers = owner) => call('/api/staff/engine/orders', { method: 'POST', data, headers }, status);
const paper = (id, person = A, key) => agent('/orders/' + id + '?candidateId=' + person.candidateId, { key, headers: { 'x-candidate-email': person.email } });
const answer = (id, data, status = 201, key) => agent('/orders/' + id + '/answer', { method: 'POST', key, data }, status);
const noPaper = async (id, person, key) => { const { error } = await agent('/orders/' + id + '?candidateId=' + person.candidateId, { key, headers: { 'x-candidate-email': person.email } }, 404); assert.match(error, /not one this key holds/); };
{
  const counted = () => get('SELECT (SELECT COUNT(*) FROM matches) AS roles, (SELECT COUNT(*) FROM applications) AS sent, (SELECT COUNT(*) FROM applydesk_queue) AS queue');
  const before = counted();
  // Links that nobody may send the tool to.
  for (const link of ['http://jobs.example.com/1', 'https://localhost/1', 'https://127.0.0.1/1', 'https://[::1]/1', 'https://10.0.0.8/admin', 'https://router/1', 'https://nas.local/1', 'https://intranet.lan/x', 'https://user:pass@example.com/1', 'https://example.com:8443/1',
    'file:///etc/passwd', 'javascript:alert(1)', 'not a link', '', undefined, 'https://example.com/' + 'x'.repeat(2100), 'https://gradharbour.com/staff']) await askTool({ customers: ['aoife'], kind: 'score', link }, 422);
  await askTool({ customers: ['aoife', 'brian'], kind: 'score', link: LINK }, 422);
  await askTool({ customers: ['aoife'], kind: 'score', link: LINK }, 403, booker);
  assert.equal((await askTool({ customers: ['aoife'], kind: 'score', link: LINK, preview: true }, 200)).asked.length, 1);
  assert.equal(get("SELECT COUNT(*) AS n FROM engine_orders WHERE kind = 'score'").n, 0);
  const [{ id }] = (await askTool({ customers: ['aoife'], kind: 'score', link: LINK + '&utm_source=x' }, 201, mate)).asked;
  // The same advert again, also under a slightly other address, while the first waits.
  assert.equal((await askTool({ customers: ['aoife'], kind: 'score', link: 'https://www.jobs.example.com/data-analyst/?id=7' }, 200)).refused[0].code, 'open');
  const scores = async (headers = mate) => (await call('/api/staff/engine/scores', { headers })).scores;
  assert.deepEqual((await scores()).map(({ id: one, state, link, answer: got, name }) => [one, state, link, got, name]), [[id, 'waiting', LINK, null, 'Aoife Byrne']]);
  await raw('/api/staff/engine/scores', { headers: booker }, 403);
  await raw('/api/staff/engine/scores', { headers: aoife }, 403);
  // Nobody who does not hold the order reads or answers it.
  const fine = { ...A, kind: 'score', state: 'done', answer: { link: LINK, score: 71, title: 'Data Analyst', company: 'Example Bank', titleFits: true, fits: ['sql', 'sql', 'excel'], facts: ['python'], missing: ['tableau', 7, ''] } };
  await noPaper(id, A);
  await answer(id, fine, 404);
  assert.deepEqual((await beat()).orders.map((order) => [order.id, order.kind, order.candidateId]), [[id, 'score', 'aoife']]);
  assert.deepEqual(await paper(id), { order: { id, kind: 'score', matchId: get('SELECT match_id AS m FROM engine_orders WHERE id = ?', id).m, note: '' }, ask: { link: LINK } });
  await noPaper(id, A, 'tool-2');
  await noPaper(id, B);
  await noPaper(999, A);
  await answer(id, fine, 404, 'tool-2');
  await answer(id, { ...fine, ...B }, 404);
  await answer(id, { ...fine, kind: 'cv' }, 404);
  // The answer of another order of the same kind: it is about another link.
  await answer(id, { ...fine, answer: { ...fine.answer, link: 'https://jobs.example.com/other' } }, 409);
  await answer(id, { ...fine, answer: { ...fine.answer, score: 171 } }, 422);
  await answer(id, { ...fine, state: 'failed', answer: undefined }, 422);
  assert.equal(get('SELECT state FROM engine_orders WHERE id = ?', id).state, 'taken');
  assert.deepEqual(await answer(id, fine), { state: 'saved', id });
  assert.equal((await answer(id, fine, 200)).state, 'duplicate');
  await answer(id, { ...fine, answer: { ...fine.answer, score: 99 } }, 409);
  const [scored] = await scores();
  assert.deepEqual([scored.state, scored.matchId, scored.answer], ['done', null, { score: 71, title: 'Data Analyst', company: 'Example Bank', location: '', titleFits: true, fits: ['sql', 'excel'], facts: ['python'], missing: ['tableau'] }]);
  assert.deepEqual(counted(), before, 'no role, no application and nothing in the queue');
  // "Put it on the list" is the ordinary way to add a role. After it the score knows where the role is.
  const { match } = await call('/api/staff/matches', { method: 'POST', data: { candidateId: 'aoife', company: 'Example Bank', role: 'Data Analyst', location: 'Dublin', url: LINK } }, 201);
  assert.equal((await scores())[0].matchId, match.id);
  // One that could not be read says why. One that was taken back, and one of a customer who is paused, ended or gone, takes no answer.
  const next = async (link) => { const [order] = (await askTool({ customers: ['aoife'], kind: 'score', link })).asked; await beat(); return order.id; };
  const second = await next('https://jobs.example.com/2');
  await answer(second, { ...A, kind: 'score', state: 'failed', message: 'The page asks for a log-in.' });
  assert.deepEqual((({ state, message, answer: got }) => [state, message, got])((await scores())[0]), ['failed', 'The page asks for a log-in.', null]);
  const third = await next('https://jobs.example.com/3'), other = { ...fine, answer: { ...fine.answer, link: 'https://jobs.example.com/3' } };
  between = () => put("UPDATE engine_orders SET state = 'cancelled' WHERE id = ?", third);
  await answer(third, other, 409);
  between = null;
  assert.equal((await scores())[0].answer, null);
  const fourth = await next('https://jobs.example.com/4'), last = { ...fine, answer: { ...fine.answer, link: 'https://jobs.example.com/4' } };
  put("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'aoife'");
  assert.equal((await askTool({ customers: ['aoife'], kind: 'score', link: 'https://jobs.example.com/5' }, 200)).refused[0].code, 'paused');
  await answer(fourth, last, 409);
  put("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'aoife'");
  put("UPDATE customer_services SET expires_on = '2026-01-01' WHERE candidate_id = 'aoife'");
  assert.equal((await askTool({ customers: ['aoife'], kind: 'score', link: 'https://jobs.example.com/5' }, 200)).refused[0].code, 'ended');
  await answer(fourth, last, 409);
  put("UPDATE customer_services SET expires_on = '2099-12-31' WHERE candidate_id = 'aoife'");
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', ?)", minutes(0));
  assert.equal((await askTool({ customers: ['aoife'], kind: 'score', link: 'https://jobs.example.com/5' }, 200)).refused[0].code, 'deleting');
  await answer(fourth, last, 409);
  assert.deepEqual(await scores(), [], 'nothing of somebody who is being deleted');
  put('DELETE FROM service_deletion_requests');
  put('UPDATE engine_orders SET expires_at = ? WHERE id = ?', minutes(-1), fourth);
  assert.equal((await scores())[0].state, 'expired');
  // An older tool knows none of these orders and says "done" with its beat or its report, without an answer. Nobody may take that for a score.
  for (const [number, end] of [[6, (order) => beat(5, 'tool-1', { orders: [{ id: order, state: 'done' }] })], [7, (order) => agent('/runs', { method: 'POST', data: { ...A, runId: 'r-older-tool-1', orderId: order, startedAt: minutes(-3), finishedAt: minutes(-1), outcomes: [] } }, null)]]) {
    const order = await next('https://jobs.example.com/' + number);
    await end(order);
    assert.deepEqual((({ id: one, state, message, answer: got }) => [one, state, /older/.test(message), got])((await scores())[0]), [order, 'failed', true, null], 'https://jobs.example.com/' + number);
  }
  for (const path of ['/api/progress', '/api/application-service/export']) assert(!/tableau|score a link|Link scored/i.test(await (await raw(path, { headers: aoife })).text()), path);
}
console.log('Passed a pasted link: scored for one customer, only by the key that holds the order, and nothing on a list until somebody puts it there.');

// ---------- 5. Every waiting CV of a customer again, in one step ----------
{
  const match5 = get("SELECT id FROM matches WHERE company = 'Example Bank'").id;
  put("UPDATE engine_orders SET state = 'cancelled' WHERE candidate_id = 'aoife' AND state IN ('waiting', 'taken')");
  const old = -4000, two = (n) => 'w' + n;
  put("UPDATE application_cv_versions SET created_at = ? WHERE id = 'b-v1'", minutes(old - 100));
  put("UPDATE agent_records SET created_at = ? WHERE result_id = 'b-v1'", minutes(old - 100));
  put("UPDATE applydesk_autopilot SET daily_cap = 5 WHERE candidate_id = 'brian'");
  // w1 to w5 wait. The others do not: approved, taken by a person, uploaded by a person, asked for already, sent, closed, declined, without a CV.
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    role(two(n), 'brian', 'Firm ' + n, { decision: n === 6 ? 'approved' : n === 11 ? 'declined' : 'pending', state: n === 6 ? 'ready-to-apply' : n === 10 ? 'closed' : undefined, taken: n === 7 ? 'mate@example.com' : undefined, closed: n === 10 ? minutes(-5) : null });
    if (n !== 12) cv('cw' + n, 'brian', two(n), { at: old + n });
  }
  put("UPDATE application_cv_versions SET ats_kind = NULL WHERE id = 'cw8'");
  applied('w9', 'cw9');
  const before = get("SELECT COUNT(*) AS n FROM staff_activity").n;
  const again = (data = {}, status = 201, headers = mate) => call('/api/staff/engine/rewrite', { method: 'POST', headers, data: { customer: 'brian', ...data } }, status);
  const [{ id: single }] = (await askTool({ customers: ['brian'], kind: 'cv', matchId: 'w5' })).asked;
  assert.deepEqual(await again({ preview: true }, 200), { preview: true, waiting: 5, now: 5, dailyCap: 5, room: 5, left: { taken: 1, asked: 1, hand: 1, approved: 1, fresh: 0 }, asked: 0 }, 'b1 and w1 to w4');
  assert.equal(get("SELECT COUNT(*) AS n FROM engine_orders WHERE bulk = 1").n, 0, 'a look asks for nothing');
  await again({}, 403, booker);
  await again({}, 403, brian);
  await again({ customer: 'nobody' }, 404);
  await again({ approved: 'yes' }, 422);
  // Written after the last change of the facts or the settings: they are right already, unless somebody ticks them too.
  put("INSERT INTO customer_facts (candidate_id, confirmed_text, confirmed_by, confirmed_at, updated_at) VALUES ('brian', 'facts', 'mate@example.com', ?, ?)", minutes(old + 3.5), minutes(old + 3.5));
  const look = await again({ preview: true }, 200);
  assert.deepEqual([look.waiting, look.left.fresh, (await again({ preview: true, fresh: true }, 200)).waiting], [4, 1, 5]);
  put("UPDATE customer_facts SET confirmed_at = ? WHERE candidate_id = 'brian'", minutes(-1));
  // One CV was written today, and the limit is 4: room for three, the oldest first.
  put("UPDATE applydesk_autopilot SET daily_cap = 4 WHERE candidate_id = 'brian'");
  put("INSERT INTO agent_records (key, candidate_id, kind, agent, result_id, created_at) VALUES (?, 'brian', 'cv', 'tool-1', 'gone', ?)", sha('today').slice(0, 32), minutes(0));
  const asked = await again();
  assert.deepEqual([asked.waiting, asked.now, asked.asked, asked.room], [5, 3, 3, 3]);
  const orders = () => sql.prepare("SELECT match_id AS m FROM engine_orders WHERE bulk = 1 AND state = 'waiting' ORDER BY id").all().map((row) => row.m);
  assert.deepEqual(orders(), ['b1', 'w1', 'w2']);
  assert.equal(get('SELECT COUNT(*) AS n FROM staff_activity').n - before, 4, 'one line for each order, none for a look');
  assert.equal(get("SELECT decision FROM matches WHERE id = 'w6'").decision, 'approved', 'nobody ticked the approved ones');
  // Again: the limit is used up by what waits. The roster says it too, so an ordinary run leaves room.
  assert.deepEqual((({ now, room, left }) => [now, room, left.asked])(await again({}, 200)), [0, 0, 4]);
  assert.equal((await agent('/roster')).people.find((one) => one.candidateId === 'brian').builtToday, 4);
  // The tool writes them: each counts in the day, and one asked for by itself does not.
  const pdf = (text) => Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /T (' + text + ') >>\nstartxref\n29\n%%EOF\n');
  const upload = (match, text, status = 201) => { const body = pdf(text); return agent('/cv', { method: 'PUT', body, headers: { ...who(B), 'content-type': 'application/pdf', 'x-filename': 'Brian.pdf', 'x-record-key': sha(match + text).slice(0, 32), 'x-content-sha256': sha(body), 'x-job-url': 'https://jobs.example.com/' + match, 'x-ats-score': '88' } }, status); };
  // One that a person waits for goes before the many of another customer.
  const [{ id: first }] = (await askTool({ customers: ['aoife'], kind: 'letter', matchId: match5 })).asked;
  assert((await beat(2)).orders.some((order) => order.id === first));
  assert.equal((await beat()).orders.filter((order) => order.kind === 'cv').length, 4);
  await upload('w1', 'one');
  assert.deepEqual((await agent('/roster')).people.find((one) => one.candidateId === 'brian').builtToday, 4, 'written instead of waiting: still four');
  await upload('w5', 'by itself');
  assert.equal((await agent('/roster')).people.find((one) => one.candidateId === 'brian').builtToday, 4, 'a CV asked for by itself is no part of the day');
  await upload('b1', 'two');
  put("UPDATE applydesk_autopilot SET daily_cap = 3 WHERE candidate_id = 'brian'");
  assert.match((await upload('w2', 'three', 429)).error, /daily cap of 3/, 'the limit holds for these too');
  // The approved ones only when somebody ticks them: the approval goes back, and nobody can send the old CV by mistake.
  put("UPDATE applydesk_autopilot SET daily_cap = 20 WHERE candidate_id = 'brian'");
  assert.equal((await again({ approved: true, preview: true }, 200)).waiting, 3);
  const third = await again({ approved: true });
  assert.deepEqual([third.asked, get("SELECT decision FROM matches WHERE id = 'w6'").decision, get("SELECT state FROM applydesk_queue WHERE match_id = 'w6'").state], [3, 'pending', 'ready-to-decide'], 'w3, w4 and w6');
  // Between the look and the press somebody takes a role, sends one and declines one. Two who press in the same moment: one asks.
  put("UPDATE engine_orders SET state = 'cancelled' WHERE candidate_id = 'brian'");
  between = () => { put("UPDATE applydesk_queue SET taken_by = 'mate@example.com', taken_at = ? WHERE match_id = 'w1'", minutes(0)); put("UPDATE matches SET decision = 'declined' WHERE id = 'w2'"); applied('w3', 'cw3'); };
  await again({ fresh: true });
  assert(!orders().some((id) => ['w1', 'w2', 'w3'].includes(id)) && orders().includes('w4'), orders().join());
  put("UPDATE engine_orders SET state = 'cancelled' WHERE candidate_id = 'brian'");
  between = () => put("INSERT INTO engine_orders (candidate_id, kind, match_id, asked_by, asked_at, expires_at, bulk) VALUES ('brian', 'cv', 'w4', 'mate@example.com', ?, ?, 1)", minutes(0), minutes(60));
  await again({ fresh: true }, 409);
  between = null;
  // Paused, ended, being deleted: nobody asks.
  put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'brian'");
  await again({}, 409);
  put("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'brian'");
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('brian', ?)", minutes(0));
  await again({ preview: true }, 409);
  put('DELETE FROM service_deletion_requests');
  put("UPDATE engine_orders SET state = 'cancelled' WHERE state IN ('waiting', 'taken')");
}
console.log('Passed every waiting CV again: counted first, within the limit of the day, and nothing that is sent, taken, closed or approved.');

// ---------- 6. The words of a CV, changed on the page ----------
{
  put("DELETE FROM engine_orders");
  const text = ['## Professional Summary', 'Analyst with four years of reports.', '', '## Key Skills', '**Data:** SQL, Excel', '', '## Professional Experience', '**Data Analyst**', 'Quay Foods | Dublin | January 2024 – Present',
    '- Built **monthly** reports in SQL', '- Worked on the stock list', '', '## Education', '- MSc Data Analytics | Example University | 2024 – 2025'].join('\n');
  role('e1', 'aoife', 'Dock Foods', { decision: 'approved', state: 'ready-to-apply' });
  cv('e-old', 'aoife', 'e1', { at: -90 });
  cv('e-v1', 'aoife', 'e1', { at: -80, letter: 'Dear team,\nThe letter.' });
  const save = (id, source) => agent('/cv/' + id + '/words', { method: 'PUT', data: { ...A, source, gains: [], weak: [] } });
  await save('e-old', text);
  const words = (id, status = 200, headers = mate) => call('/api/staff/cvs/' + id + '/words', { headers }, status);
  const edit = (lines, { id = 'e-v1', takeBack = true, headers = mate, added } = {}, status = 201) => call('/api/staff/cvs/' + id + '/edit', { method: 'POST', headers, data: { lines, takeBack, added } }, status);
  const panel = (id = 'e-v1') => call('/api/staff/cvs/' + id, { headers: mate });
  // A CV from before the words were kept says so, and so does an older version.
  assert.deepEqual((await panel()).edit, { newest: true, older: true, failed: null });
  assert.match((await words('e-v1', 409)).error, /were not kept/);
  await save('e-v1', text);
  assert.deepEqual([(await panel()).edit.older, (await panel('e-old')).edit.newest], [false, false]);
  assert.match((await edit([{ n: 1, text: 'Other' }], { id: 'e-old' }, 409)).error, /newer version/);
  const { lines, tried } = await words('e-v1');
  assert.deepEqual(tried, []);
  assert.deepEqual(lines.map((line) => [line.n, line.kind, line.group, line.text]), [[1, 'words', '', 'Analyst with four years of reports.'], [4, 'words', 'Data', 'SQL, Excel'], [7, 'title', '', 'Data Analyst'],
    [8, 'place', '', 'Quay Foods | Dublin | January 2024 – Present'], [9, 'words', '', 'Built monthly reports in SQL'], [10, 'words', '', 'Worked on the stock list'], [13, 'words', '', 'MSc Data Analytics | Example University | 2024 – 2025']]);
  // Only words of a line: no other line, no heading, no job, no employer, and nothing when nothing was changed.
  const asks = () => get("SELECT COUNT(*) AS n FROM engine_orders WHERE kind = 'edit'").n;
  for (const [change, why] of [[[], /Nothing was changed/], [[{ n: 1, text: 'Analyst with  four years of reports. ' }], /Nothing was changed/], [[{ n: 9, text: 'Built monthly reports in SQL' }], /Nothing was changed/], [[{ n: 7, text: 'Head of Data' }], /can not be changed/],
    [[{ n: 8, text: 'Google | Dublin | 2020 – 2024' }], /can not be changed/], [[{ n: 0, text: 'x' }], /can not be changed/], [[{ n: 99, text: 'x' }], /can not be changed/], [[{ n: '1', text: 'x' }], /can not be changed/], [[null], /can not be changed/],
    [[{ n: 1, text: 5 }], /can not be changed/], [[{ n: 10, text: 'Google | Dublin | 2020' }], /sign \|/], [[{ n: 1, text: 'x'.repeat(1001) }], /1000 characters/], ['all', /changed lines/]]) assert.match((await edit(change, {}, 422)).error, why, JSON.stringify(change).slice(0, 60));
  // A new line stands behind a line with words, and is no job and no employer.
  for (const [added, why] of [[[{ after: 7, text: 'x' }], /stands behind a line/], [[{ after: 99, text: 'x' }], /stands behind a line/], [[{ after: 9, text: 5 }], /stands behind a line/], [[{ after: 9, text: 'Google | Dublin | 2020 – 2024' }], /sign \|/], [[{ after: 9, text: 'x'.repeat(1001) }], /1000 characters/], [[{ after: 9, text: ' ' }], /Nothing was changed/], [Array.from({ length: 21 }, () => ({ after: 9, text: 'x' })), /up to 20 lines/], ['all', /up to 20 lines/]]) assert.match((await edit([], { added }, 422)).error, why, JSON.stringify(added).slice(0, 60));
  for (const headers of [booker, aoife, brian]) { await edit([{ n: 1, text: 'x' }], { headers }, 403); await words('e-v1', 403, headers); }
  await raw('/api/staff/cvs/e-v1/edit', {}, 405);
  await raw('/api/staff/cvs/e-v1/words', { method: 'POST', data: {} }, 405);
  await edit([{ n: 1, text: 'x' }], { id: 'nobody' }, 404);
  await askTool({ customers: ['aoife'], kind: 'edit', matchId: 'e1' }, 422);
  // The role is approved: only with its approval taken back.
  const lead = [{ n: 1, text: '## **Analyst** who writes reports.' }, { n: 4, text: '- SQL, Excel, Power BI' }, { n: 10, text: ' ' }, { n: 9, text: 'Built monthly reports in SQL' }];
  assert.equal((await edit(lead, { takeBack: false }, 200)).refused[0].code, 'approved');
  assert.equal(asks(), 0);
  const added = [{ after: 9, text: 'Trained two new colleagues' }, { after: 4, text: '- Reports in Power BI' }, { after: 9, text: '**Wrote** the handbook' }], [{ id }] = (await edit(lead, { added })).asked;
  assert.deepEqual([get("SELECT decision FROM matches WHERE id = 'e1'").decision, get("SELECT state FROM applydesk_queue WHERE match_id = 'e1'").state], ['pending', 'ready-to-decide']);
  const ask = JSON.parse(get('SELECT ask_json AS ask FROM engine_order_papers WHERE order_id = ?', id).ask);
  assert.deepEqual(ask, { cvId: 'e-v1', text: text.replace('Analyst with four years of reports.', 'Analyst who writes reports.').replace('SQL, Excel', 'SQL, Excel, Power BI').replace('- Worked on the stock list\n', '').replace(/(.*SQL, Excel, Power BI\n)/, '$1Reports in Power BI\n').replace('- Built **monthly** reports in SQL\n', '- Built **monthly** reports in SQL\n- Trained two new colleagues\n- Wrote the handbook\n'),
    lines: [{ n: 1, text: 'Analyst who writes reports.' }, { n: 4, text: 'SQL, Excel, Power BI' }, { n: 10, text: '' }], added: [{ after: 9, text: 'Trained two new colleagues' }, { after: 4, text: 'Reports in Power BI' }, { after: 9, text: 'Wrote the handbook' }] }, 'exactly these words, and every sign of the page stays');
  // Two people at the same CV: the second hears who was first. So does somebody who asks for a new one.
  assert.equal((await edit([{ n: 1, text: 'Second' }], { headers: owner }, 200)).refused[0].code, 'open');
  assert.equal((await askTool({ customers: ['aoife'], kind: 'cv', matchId: 'e1' }, 200)).refused[0].code, 'open');
  assert.deepEqual([(await panel()).improve.order.kind, (await panel()).improve.order.askedBy], ['edit', 'mate@example.com']);
  // And when both press in the same moment: one version is made, not two.
  for (const [mine, other] of [[() => edit([{ n: 1, text: 'Same moment' }], {}, null), 'cv'], [() => askTool({ customers: ['aoife'], kind: 'cv', matchId: 'e1' }, null), 'edit']]) {
    put("UPDATE engine_orders SET state = 'cancelled' WHERE id = ?", id);
    between = () => put("INSERT INTO engine_orders (candidate_id, kind, match_id, asked_by, asked_at, expires_at) VALUES ('aoife', ?, 'e1', 'owner@example.com', ?, ?)", other, minutes(0), minutes(60));
    assert.equal((await mine()).refused[0]?.code, 'open', other);
    assert.equal(get("SELECT COUNT(*) AS n FROM engine_orders WHERE match_id = 'e1' AND state = 'waiting'").n, 1);
    put("DELETE FROM engine_orders WHERE match_id = 'e1' AND asked_by = 'owner@example.com'");
    put("UPDATE engine_orders SET state = 'waiting' WHERE id = ?", id);
  }
  // The tool: only the key that holds it reads the words. It can not say "done" without a new version.
  const upload = (name, status = 201, { key, score = '88' } = {}) => { const body = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 /T (' + name + ') >>\nstartxref\n29\n%%EOF\n');
    return agent('/cv', { method: 'PUT', key, body, headers: { ...who(A), 'content-type': 'application/pdf', 'x-filename': 'Aoife.pdf', 'x-record-key': sha(name).slice(0, 32), 'x-content-sha256': sha(body), 'x-job-url': 'https://jobs.example.com/e1', 'x-ats-score': score } }, status); };
  assert((await beat()).orders.some((order) => order.id === id && order.kind === 'edit' && order.matchId === 'e1'));
  await agent('/orders/' + id + '?candidateId=aoife', { key: 'tool-2', headers: { 'x-candidate-email': A.email } }, 404);
  assert.deepEqual([(await paper(id)).ask, (await paper(id)).order.made], [ask, false]);
  const tell = (state, more = {}, status = 201, person = A) => answer(id, { ...person, kind: 'edit', state, ...more }, status);
  assert.match((await tell('done', {}, 409)).error, /Send the new version/);
  await tell('failed', { message: 'x' }, 404, B);
  await answer(id, { ...A, kind: 'score', state: 'failed', message: 'x' }, 404);
  // It did not pass: the line is named, the older version stays, and what was typed waits in the boxes.
  await tell('failed', { message: '1 line does not stand in the facts.', answer: { lines: [{ line: 'SQL, Excel, Power BI', why: 'Power BI', other: 1 }, 'x', { why: 'no line' }], checks: [{ name: 'audit', note: '70 of 100' }] } });
  const { edit: failed, improve } = await panel();
  assert.deepEqual([failed.failed.message, failed.failed.lines, failed.failed.checks, failed.failed.askedBy, improve.order], ['1 line does not stand in the facts.', [{ line: 'SQL, Excel, Power BI', why: 'Power BI' }], [{ name: 'audit', note: '70 of 100' }], 'mate@example.com', null]);
  assert.deepEqual((await words('e-v1')).tried, ask.lines);
  assert.equal(get("SELECT review_cv_id AS id FROM matches WHERE id = 'e1'").id, 'e-v1');
  // Again with other words. A new CV that came in the meantime is not written over.
  const [{ id: second }] = (await edit([{ n: 1, text: 'Analyst who writes reports.' }])).asked;
  await beat();
  put("UPDATE matches SET review_cv_id = 'e-old' WHERE id = 'e1'");
  assert.match((await upload('late', 409)).error, /newer version/);
  put("UPDATE matches SET review_cv_id = 'e-v1' WHERE id = 'e1'");
  put("UPDATE applydesk_autopilot SET daily_cap = 1 WHERE candidate_id = 'aoife'");
  const made = await upload('changed');
  assert.equal((await paper(second)).order.made, true, 'when the answer gets lost the tool learns that it arrived');
  await answer(second, { ...A, kind: 'edit', state: 'done' });
  assert.equal((await answer(second, { ...A, kind: 'edit', state: 'done' }, 200)).state, 'duplicate');
  const fresh = await panel(made.id);
  assert.deepEqual([fresh.versions.length, fresh.cv.letter, fresh.edit.failed, (await panel()).edit.newest], [3, 'Dear team,\nThe letter.', null, false], 'the older version stays, and the letter goes with the new one');
  assert.match((await edit([{ n: 1, text: 'Too late' }], {}, 409)).error, /newer version/);
  // Between the look at the CV and the order somebody declines the role. Sent, closed, paused, ended, being deleted: nobody changes it.
  await save(made.id, text);
  const no = async (sqlText, back, code) => { put(sqlText); const answered = await edit([{ n: 1, text: 'Again' }], { id: made.id }, 200); assert.equal(answered.refused[0].code, code); put(back); };
  await no("UPDATE matches SET decision = 'declined' WHERE id = 'e1'", "UPDATE matches SET decision = 'pending' WHERE id = 'e1'", 'declined');
  await no("UPDATE matches SET closed_at = '2026-12-01' WHERE id = 'e1'", "UPDATE matches SET closed_at = NULL WHERE id = 'e1'", 'closed');
  await no("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'aoife'", "UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'", get("SELECT 1") && 'paused');
  put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', ?)", minutes(0));
  await edit([{ n: 1, text: 'Again' }], { id: made.id }, 404);
  put('DELETE FROM service_deletion_requests');
  applied('e1', made.id);
  await no("UPDATE matches SET role = role WHERE id = 'e1'", "UPDATE matches SET role = role WHERE id = 'e1'", 'sent');
  put("DELETE FROM applications WHERE id = 'a-e1'");
  // One that nobody took within a day.
  const [{ id: old }] = (await edit([{ n: 1, text: 'Nobody took this' }], { id: made.id })).asked;
  put('UPDATE engine_orders SET expires_at = ? WHERE id = ?', minutes(-1), old);
  assert.match((await panel(made.id)).edit.failed.message, /Nobody took this order/);
  for (const path of ['/api/progress', '/api/application-service/export']) assert(!/Nobody took this|Changed CV|Check the changed/.test(await (await raw(path, { headers: aoife })).text()), path);
  put("UPDATE engine_orders SET state = 'cancelled' WHERE state IN ('waiting', 'taken')");
}
console.log('Passed the changed words of a CV: only lines of words, one person at a time, never over a newer version, and a line outside the facts is named.');

// ---------- 7. The page to prepare an interview ----------
{
  put('DELETE FROM engine_orders');
  const source = '## Professional Experience\n**Data Analyst**\nQuay Foods | Dublin | January 2024 – Present\n- Built monthly reports in SQL';
  role('i1', 'aoife', 'Lake Bank', { decision: 'approved', state: 'applied' });
  cv('i-v1', 'aoife', 'i1', { at: -70 });
  await agent('/cv/i-v1/words', { method: 'PUT', data: { ...A, source, gains: [], weak: [] } });
  applied('i1', 'i-v1');
  const at = '/api/staff/roles/i1/interview-page', mine = '/api/application-service/i1/interview-prep';
  const look = (headers = mate, status = 200) => call(at, { headers }, status);
  const ask = (status = 201, headers = mate) => call(at, { method: 'POST', headers }, status);
  const save = (data, status = 200, headers = mate) => call(at, { method: 'PUT', headers, data }, status);
  const status = (value) => put('UPDATE applications SET status = ?, first_interview_at = COALESCE(first_interview_at, ?) WHERE id = ?', value, minutes(-10), 'a-i1');
  const seen = async (headers = aoife) => (await raw(mine, { headers }, null)).text();
  const inList = async () => (await call('/api/progress', { headers: aoife })).applications.find((item) => item.id === 'i1').prepared;
  // Only for an application at the interview, and only owners and admins.
  assert.match((await look()).no, /not at the interview/);
  assert.equal((await ask(200)).refused[0].code, 'no-interview');
  status('interview');
  for (const [method, data] of [['GET'], ['POST'], ['PUT', { version: 0, page: {} }]]) for (const headers of [booker, aoife]) await raw(at, { method, headers, data }, 403);
  assert.deepEqual(await look(), { page: null, version: 0, writtenAt: null, updatedBy: null, updatedAt: null, shownBy: null, shownAt: null, order: null, failed: null, no: null, most: 6000 });
  await call('/api/staff/roles/nobody/interview-page', {}, 404);
  assert.match((await askTool({ customers: ['aoife'], kind: 'prepare', matchId: 'i1' }, 422)).error, /window of/);
  // The order holds the words of the CV that was sent, not those of a newer one.
  cv('i-v2', 'aoife', 'i1', { at: -5 });
  const [{ id }] = (await ask()).asked;
  assert.equal((await ask(200, owner)).refused[0].code, 'open', 'the same order twice');
  assert((await beat()).orders.some((order) => order.id === id && order.kind === 'prepare'));
  assert.deepEqual((await paper(id)).ask, { role: 'Data Analyst', company: 'Lake Bank', link: 'https://jobs.example.com/i1', cv: source, version: 0 });
  await noPaper(id, A, 'tool-2');
  const page = { questions: 'Tell me about yourself.\n- Tell me about a piece of work where you used SQL.', examples: 'For SQL: Built monthly reports in SQL (Quay Foods)', ask: 'Who would I work with most?', know: '' };
  const kept = { ...page, questions: page.questions.replace('- ', '') };
  const tell = (order, more = {}, code = 201, person = A) => answer(order, { ...person, kind: 'prepare', state: 'done', answer: page, ...more }, code);
  await tell(id, {}, 404, B);
  await answer(id, { ...A, kind: 'edit', state: 'done' }, 404);
  await tell(id, { answer: { questions: '' } }, 422);
  await tell(id);
  assert.equal((await tell(id, {}, 200)).state, 'duplicate');
  const first = await look();
  assert.deepEqual([first.page, first.version, first.shownAt, first.updatedBy], [kept, 1, null, null]);
  // Before the team shows it the customer sees nothing of it: not in the list, not on its page, not in their data.
  assert.equal(await inList(), undefined);
  assert(!/piece of work/.test(await seen()));
  const data = async () => (await raw('/api/application-service/export', { headers: aoife })).text();
  assert(!/piece of work|Interview page/.test(await data()));
  const number = async () => (await call('/api/changes', { headers: aoife })).id;
  const before = await number();
  // Two people: the second one hears who was first, and nothing is written over.
  const better = { ...kept, know: 'Ask for Mary at the front desk.' };
  assert.equal((await save({ version: 1, page: better })).version, 2);
  const late = await save({ version: 1, page: kept }, 409, owner);
  assert.match(late.error, /mate@example.com/);
  assert.equal(await number(), before, 'a draft is no news for the customer');
  for (const name of ['ApplyJet', 'ApplyJet', 'ATS Hound', 'Scrape Studio']) assert.match((await save({ version: 2, page: { ...better, know: 'Made with ' + name } }, 422)).error, new RegExp(name));
  await save({ version: 2, page: { ...better, know: 'x'.repeat(601) } }, 422);
  await save({ version: 2, page: { ...better, know: ('y'.repeat(590) + '\n').repeat(11) } }, 422);
  await save({ version: 2, page: { know: 'Only this' }, shown: true }, 422);
  await save({ version: 2, page: better, shown: 'yes' }, 422);
  // Shown: their list, their page and their data have it, and only theirs.
  const shown = await save({ version: 2, page: better, shown: true });
  assert.deepEqual([shown.version, shown.shownBy, Boolean(shown.shownAt)], [3, 'mate@example.com', true]);
  assert.notEqual(await number(), before);
  assert.equal(await inList(), 3);
  const text = await seen();
  assert.match(text, /^Prepare for your interview\nData Analyst at Lake Bank\n\nQuestions they may ask\n- Tell me about yourself\.\n- Tell me about a piece/);
  assert.match(text, /Ask for Mary/);
  assert(!/mate@|tool|version|order/i.test(text), 'nothing says how it was made');
  assert.match(await data(), /piece of work/);
  assert(!/mate@example/.test(await data()));
  await raw(mine, { headers: brian }, 404);
  assert.match(await (await raw('/api/staff/candidates/aoife/view/application-service/i1/interview-prep')).text(), /Ask for Mary/);
  // A shown page is corrected where the customer reads it, and is not written again before it is taken back.
  assert.match((await ask(409)).error, /Take it back first/);
  await save({ version: 3, page: { ...better, know: 'Ask for Tom.' } });
  assert.match(await seen(), /Ask for Tom/);
  const open = await number();
  assert.equal((await save({ version: 4, shown: false })).shownAt, null);
  assert.equal(get('SELECT action FROM staff_activity ORDER BY id DESC LIMIT 1').action, 'Interview page taken back from the customer');
  assert.notEqual(await number(), open, 'their open page hears that it is gone');
  assert(!/Ask for Tom/.test(await seen()));
  // The tool never writes over what a person changed after the order.
  const [{ id: again }] = (await ask()).asked;
  await beat();
  await save({ version: 5, page: better });
  assert.equal((await tell(again)).state, 'saved');
  assert.deepEqual([(await look()).page, (await look()).failed.message], [better, 'Somebody changed the page while it was written, so the changed page stays.']);
  // The application is over: the customer sees the page no more, and nobody writes one.
  await save({ version: 6, page: better, shown: true });
  for (const over of ['rejected', 'withdrawn', 'offer']) { status(over); assert.equal(await inList(), undefined); assert(!/Ask for Mary/.test(await seen()), over); assert(!/Ask for Mary/.test(await data())); }
  await save({ version: 7, page: better }, 409);
  await save({ version: 7, shown: false });
  status('interview');
  const [{ id: third }] = (await ask()).asked;
  await beat();
  status('rejected');
  await tell(third);
  assert.match(get('SELECT message FROM engine_orders WHERE id = ?', third).message, /not at the interview/);
  status('interview');
  // Paused, ended, being deleted: nobody acts for them.
  for (const [off, on, why] of [["UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'aoife'", "UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'aoife'", 'paused'],
    ["UPDATE customer_services SET expires_on = '2025-02-01' WHERE candidate_id = 'aoife'", "UPDATE customer_services SET expires_on = '2099-12-31' WHERE candidate_id = 'aoife'", 'ended'],
    ["INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', '2026-12-01')", 'DELETE FROM service_deletion_requests', 'deleting']]) {
    put(off);
    assert((await look()).no, why);
    assert.equal((await ask(200)).refused[0].code, why);
    await save({ version: 8, page: better }, 409);
    put(on);
  }
  // By hand, without the tool, and reads stay few.
  role('i2', 'brian', 'Hill Foods', { decision: 'approved', state: 'applied' });
  cv('i-b', 'brian', 'i2');
  applied('i2', 'i-b', 'interview');
  put("UPDATE applications SET first_interview_at = ? WHERE id = 'a-i2'", minutes(-1));
  assert.equal((await call('/api/staff/roles/i2/interview-page', { method: 'PUT', data: { version: 0, page: { questions: 'Why us?' }, shown: true } })).version, 1);
  assert(calls < 12, String(calls));
  assert.match(await (await raw('/api/application-service/i2/interview-prep', { headers: brian })).text(), /Why us/);
}
console.log('Passed the page to prepare an interview: nothing before the team shows it or after the application is over, never over a person\'s words, and only their own.');
