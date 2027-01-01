import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// The AI of a team computer answers what a form asks before a person does (server/form-ai.mjs): what it is asked and what never, that nobody is told
// while it works, which answers count, how the form goes on, and what happens when no computer comes. The cloud browser and the computer are stand-ins;
// how the computer proves an answer is in applyjet/tests. Fictional example.com people only.
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() { const prepared = sql.prepare(this.query); return prepared.columns().length ? { success: true, results: prepared.all(...this.args) } : { success: true, results: [], meta: prepared.run(...this.args) }; }
  first() { calls++; return this.read().results[0] || null; } all() { calls++; return this.read(); } run() { calls++; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls++;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };

// ---------- The forms: what each role's form asks ----------
const ask = (question, kind, options = [], keep = true, key = 'w:' + question.toLowerCase()) => ({ key, question, kind, options, keep });
const YESNO = ['Yes', 'No'];
const MAY = [ask('Have you used Python at work?', 'choice', YESNO), ask('How many years have you worked in finance?', 'number'), ask('Why would you like to work here?', 'long', [], false),
  ask('Which of these tools have you used?', 'choices', ['Excel', 'Tableau', 'SAP']), ask('I have a full driving licence', 'tick'), ask('What is your highest level of education?', 'choice', ['Bachelor', 'Master'], true, 'education-level'),
  ask('Which email marketing tools have you used?', 'text'), ask('Have you worked in phone support?', 'choice', YESNO)]; // a skill, not an address or a number
// What only the customer or the team may say. Each one would be a promise or something private.
const NEVER = [ask('I agree to the privacy policy', 'consent', [], false), ask('From which day can you start?', 'date'), ask('Do you need a visa to work here?', 'choice', YESNO), ask('Are you legally allowed to work in Ireland?', 'choice', YESNO),
  ask('Do you have any criminal convictions?', 'choice', YESNO), ask('Do you have a health condition?', 'choice', YESNO), ask('What is your gender?', 'choice', ['Woman', 'Man', 'Prefer not to say']), ask('What salary do you expect?', 'text'),
  ask('What is your notice period?', 'text'), ask('Are you willing to relocate?', 'choice', YESNO), ask('Which county do you live in?', 'text'), ask('Are you related to anybody who works here?', 'choice', YESNO),
  ask('Do you have a relative at this company?', 'choice', YESNO), ask('Who can we ask for a reference?', 'text'), ask('I confirm that everything here is true', 'tick'), ask('Are you able to work weekends?', 'choice', YESNO),
  ask('Which days can you work?', 'choices', ['Weekdays', 'Saturdays']), ask('Email', 'text'), ask('What is the e-mail address of your manager?', 'text'), ask('On which phone number can we call you?', 'text'), ask('Would you like to receive email newsletters?', 'choice', YESNO), ask('What is your date of birth?', 'text'), ask('Which city do you know best?', 'choice', Array.from({ length: 61 }, (_, n) => 'City ' + n)), ask('Which country do you live in?', 'choice', ['Ireland', 'Spain'], true, 'country')];
const FORMS = { 'a-1': [[MAY[0], MAY[2]]], 'a-2': [[...MAY, ...NEVER]], 'a-3': [[MAY[1]], [MAY[3], NEVER[0]]], 'a-4': [[NEVER[0]]], 'a-5': [[MAY[4]]], 'a-6': [[MAY[4]]], 'a-7': [[MAY[4]]], 'b-1': [[MAY[0]]] };
const pages = new Map(), submitted = [];
const mails = [];
globalThis.fetch = async (url, options) => { mails.push(JSON.parse(options?.body || '{}')); return Response.json({ id: 'e' }); };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_RESEND_KEY: 're_test_' + 'x'.repeat(24), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com',
  APPLYDESK_BROWSER_MINUTES: '1440', BUCKET: { put() {}, get() { return null; }, delete() {} },
  APPLYDESK_BROWSER: {
    async open({ url }) { const sessionId = 's' + (pages.size + 1); pages.set(sessionId, { form: new URL(url).pathname.slice(1), page: 0 }); return { sessionId }; },
    async look(sessionId) { const at = pages.get(sessionId); return { text: 'Apply for Analyst', flags: [], atReview: at.page >= FORMS[at.form].length }; },
    // Fills page after page until something on one is not answered, as the real browser does.
    async fill(sessionId, { given }) {
      const at = pages.get(sessionId), has = (one) => given.own.has(one.key) || (one.keep && given.kept.has(one.key));
      while (at.page < FORMS[at.form].length && FORMS[at.form][at.page].every(has)) at.page++;
      return { unanswered: (FORMS[at.form][at.page] || []).filter((one) => !has(one)), byHand: [] };
    },
    async who() { return []; },
    async liveView(sessionId) { return 'https://live.browser.example/view/' + sessionId; }, async submit() { submitted.push(1); throw new Error('nothing is sent'); }, async close() {},
  } };

const origin = 'https://gradharbour.example', person = (id) => ({ origin, 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
let ip = 0;
async function call(path, { method = 'GET', data, headers = person('olga') } = {}, status = 200) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  assert.ok(calls <= 50, method + ' ' + path + ' took ' + calls + ' database calls');
  return text ? JSON.parse(text) : {};
}
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const one = (query, ...args) => sql.prepare(query).get(...args), rows = (query, ...args) => sql.prepare(query).all(...args), run = (query, ...args) => sql.prepare(query).run(...args);
const minutes = (count) => new Date(Date.now() + count * 60000).toISOString(), at = minutes(-60);
const agent = (path, key, data, status) => call('/api/agent/' + path, { ...(data ? { method: 'POST', data } : {}), headers: { authorization: 'Bearer ' + key, 'X-Candidate-Email': 'ada@example.com' } }, status);
const beat = (key, data = {}) => agent('beat', key, { schema: 'gradharbour.applyjet.beat.v1', ...data });

for (const [id, name] of [['ada', 'Ada Demo'], ['ben', 'Ben Demo']]) {
  put('candidates', { id, email: id + '@example.com', created_at: at });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: at });
  put('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: 'cv.pdf', bytes: 10, created_at: at });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaType":"eu-eea-uk"}', updated_at: at });
  put('customer_services', { id: 'svc-' + id, candidate_id: id, service: 'application-support', purchased_on: '2025-01-01', expires_on: '2099-12-31', granted_by: 'olga@example.com', granted_at: at, updated_by: 'olga@example.com', updated_at: at });
  put('applydesk_autopilot', { candidate_id: id, running: 1, daily_cap: 4, started_at: at, updated_by: 'olga@example.com', updated_at: at });
}
put('customer_facts', { candidate_id: 'ada', confirmed_text: '# Ada Demo\n\n## Skills\n- Python, Excel\n', confirmed_cv_id: 'cv-ada', confirmed_by: 'olga@example.com', confirmed_at: at, updated_at: at });
for (const id of Object.keys(FORMS)) {
  const customer = id[0] === 'a' ? 'ada' : 'ben', company = 'Company ' + id;
  put('matches', { id, candidate_id: customer, company, role: 'Analyst', location: 'Dublin', url: 'https://careers.' + id + '.example/' + id, notes: '', created_at: at });
  put('application_cv_versions', { id: 'v-' + id, candidate_id: customer, match_id: id, filename: 'tailored.pdf', bytes: 10, created_at: at });
  run("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?", 'v-' + id, id);
  put('applydesk_queue', { match_id: id, candidate_id: customer, state: 'ready-to-apply', route: 'company-portal', assignee_email: 'olga@example.com', taken_by: 'olga@example.com', taken_at: minutes(-1), state_at: at, updated_at: at });
  put('automation_state', { key: 'applydesk-open:' + id, value: 'olga@example.com', updated_at: at });
}
put('role_adverts', { match_id: 'a-1', body: 'We look for an analyst who likes numbers.', agent: 'olga-one', read_at: at });
await call('/api/staff/applydesk/settings', { method: 'PUT', data: { owner: null, parallel: 4, cloudLive: true } });

const start = (id) => call('/api/staff/apply-queue/' + id + '/cloud/start', { method: 'POST', data: {} }).then(({ session }) => session);
const queue = (id) => ({ ...one('SELECT state, reason, note, taken_by AS by FROM applydesk_queue WHERE match_id = ?', id) }), session = (id) => ({ ...one('SELECT state, pause_reason AS why FROM applydesk_cloud_sessions WHERE match_id = ? ORDER BY created_at DESC, rowid DESC', id) });
const order = (id) => one("SELECT o.*, p.ask_json AS ask FROM engine_orders o LEFT JOIN engine_order_papers p ON p.order_id = o.id WHERE o.kind = 'answers' AND o.match_id = ? ORDER BY o.id DESC", id);
const asked = () => call('/api/staff/apply-queue/questions').then(({ customers }) => customers.flatMap((customer) => customer.questions.map(({ question }) => question)));
const list = () => call('/api/staff/apply-queue').then(({ items }) => items);
const question = (id, start) => one('SELECT id, answer, answered_by AS by FROM form_questions WHERE match_id = ? AND question LIKE ?', id, start + '%');

// ---------- No computer: a person is asked at once, as before ----------
mails.length = 0;
assert.equal((await start('a-7')).pauseReason, 'unreadable');
assert.deepEqual([queue('a-7').state, order('a-7'), mails.length > 0, await asked()], ['needs-person', undefined, true, ['I have a full driving licence']]);

// ---------- Two computers of the team ----------
async function computer(who, label) {
  const { line } = await call('/api/staff/computers/invites', { method: 'POST', headers: person(who), data: { system: 'windows' } }, 201);
  const key = 'gha_' + label.padStart(43, 'k');
  await call('/api/agent/join/' + line.match(/join\/([A-Za-z0-9_-]{43})\//)[1], { method: 'POST', headers: {}, data: { code: createHash('sha256').update(key).digest('hex'), label, app: 'v1' } }, 201);
  return key;
}
const key = await computer('olga', 'One'), other = await computer('olga', 'Two');
const { app } = await beat(key, { app: 'v1' });
assert.ok(app.version, 'the program was packed');
// It is on, but its program is older than today's: it would not know such an order.
await start('a-6');
assert.deepEqual([order('a-6'), queue('a-6').state], [undefined, 'needs-person']);
await beat(key, { app: app.version, forms: 'too' });

// ---------- The AI has the questions: the page waits and nobody is told ----------
mails.length = 0;
const waits = await start('a-1');
assert.deepEqual([waits.state, waits.answering, waits.asks], ['paused', true, undefined]);
assert.deepEqual([queue('a-1').state, order('a-1').state, order('a-1').asked_by, mails.length], ['ready-to-apply', 'waiting', 'olga@example.com', 0]);
assert.ok(!(await asked()).includes('Why would you like to work here?'));
assert.deepEqual((await list()).filter((item) => item.answering).map((item) => item.matchId), ['a-1']);

// A tool that does not know such orders gets none. A computer in the middle of other work takes it beside the order it is at.
put('engine_orders', { candidate_id: 'ada', kind: 'find', asked_by: 'olga@example.com', asked_at: minutes(-5), expires_at: minutes(600) });
put('engine_orders', { candidate_id: 'ada', kind: 'run', asked_by: 'olga@example.com', asked_at: minutes(-5), expires_at: minutes(600) });
const kinds = ({ orders }) => orders.map(({ kind }) => kind).join();
assert.equal(kinds(await beat(other, { app: app.version, take: 1 })), 'find');
const both = await beat(other, { app: app.version, take: 1, forms: 'only' });
assert.deepEqual(both.orders.filter(({ kind }) => kind === 'answers').map(({ matchId, email }) => [matchId, email]), [['a-1', 'ada@example.com']]);
assert.equal(kinds(both), 'answers,find', 'and nothing else new');
assert.equal(kinds(await beat(other, { app: app.version, take: 0 })), 'find', 'a sign of life does not name it');
assert.equal(kinds(await beat(key, { app: app.version, take: 1, forms: 'too' })), 'run', 'an order goes to one computer');
run("UPDATE engine_orders SET state = 'done', done_at = ?1, lease_until = NULL WHERE kind <> 'answers'", at);

// ---------- What it reads ----------
const mine = { candidateId: 'ada', email: 'ada@example.com' }, read = (id, key, status) => agent('orders/' + id + '?candidateId=ada', key, undefined, status), first = order('a-1').id;
run("INSERT INTO form_questions (id, candidate_id, match_id, ask_key, question, kind, keep, asked_at, answer, answered_by, answered_at) VALUES ('old-1', 'ada', 'a-7', 'w:tools', 'Which tools do you like?', 'text', 1, ?1, 'Excel', 'olga@example.com', ?1), ('old-2', 'ada', 'a-7', 'w:pay', 'What salary do you expect?', 'text', 1, ?1, '40000', 'olga@example.com', ?1), ('old-3', 'ada', 'a-7', 'w:ai', 'What do you do best?', 'text', 1, ?1, 'Numbers', 'AI', ?1)", at);
await read(first, key, 404);
const { ask: page } = await read(first, other);
assert.deepEqual([page.role, page.company, page.advert, page.facts.startsWith('# Ada Demo')], ['Analyst', 'Company a-1', 'We look for an analyst who likes numbers.', true]);
assert.deepEqual(page.known, [{ question: 'Which tools do you like?', answer: 'Excel' }], 'what a person said before, without pay, and not what the AI said itself');
// The prompt "Answers in forms" comes along once an owner published one. A draft does not.
assert.equal(page.rules, undefined);
run("INSERT INTO writer_texts (kind, draft, updated_by, updated_at) VALUES ('form', '- A draft.', 'olga@example.com', ?1)", at);
assert.equal((await read(first, other)).ask.rules, undefined);
run("UPDATE writer_texts SET text = '- Two sentences.', number = 1, updated_at = ?1", at);
assert.equal((await read(first, other)).ask.rules, '- Two sentences.');
assert.deepEqual(page.questions.map(({ question, kind, options }) => [question, kind, options]), [['Have you used Python at work?', 'choice', YESNO], ['Why would you like to work here?', 'long', []]]);

// ---------- Its answers ----------
const answer = (id, key, answers, status = 201, more = {}) => agent('orders/' + id + '/answer', key, { ...mine, kind: 'answers', state: 'done', answer: { answers }, ...more }, status);
const [python, why] = page.questions.map(({ id }) => id);
await answer(first, key, [], 404);
await answer(first, other, [{ id: 'old-1', answer: 'Yes', proof: '' }], 422);
await answer(first, other, [{ id: python, answer: '', proof: '' }], 422);
await answer(first, other, [{ id: python, answer: 'Yes' }, { id: python, answer: 'No' }], 422);
await answer(first, other, [{ id: python, answer: 'Yes', proof: 'Python, Excel' }, { id: why, answer: 'I like numbers.', proof: '' }]);
assert.deepEqual([question('a-1', 'Have').answer, question('a-1', 'Have').by, question('a-1', 'Why').answer], ['Yes', 'AI', 'I like numbers.']);
assert.deepEqual(rows("SELECT actor_email AS by FROM staff_activity WHERE action LIKE '%questions of a form%'").map(({ by }) => by), ['agent:olga-two'], 'the log names the computer');
assert.ok(!JSON.stringify(rows('SELECT * FROM staff_activity')).includes('I like numbers'), 'the log never has the answer');

// ---------- The form goes on by itself, up to the page where a person looks ----------
await agent('orders/' + first + '/go-on', key, mine, 404);
assert.equal((await agent('orders/' + first + '/go-on', other, mine)).state, 'review');
assert.deepEqual([session('a-1').state, queue('a-1').state, submitted.length], ['review', 'ready-to-apply', 0]);
assert.equal(mails.length, 1, 'one email: ready to look at');
assert.equal((await agent('orders/' + first + '/go-on', other, mine)).state, 'none', 'told twice, done once');
const view = await call('/api/staff/apply-queue/a-1/cloud');
assert.deepEqual(view.said, [{ question: 'Have you used Python at work?', answer: 'Yes', proof: 'Python, Excel' }, { question: 'Why would you like to work here?', answer: 'I like numbers.', proof: '' }]);

// The customer's own copy of their data has the answer, and nothing about who found it.
const copy = JSON.stringify(await call('/api/application-service/export', { headers: person('ada') }));
assert.ok(copy.includes('I like numbers.'));
assert.doesNotMatch(copy, /\bAI\b|answered_?by|"proof"|Python, Excel"|questions of a form/i);

// ---------- What it is never asked, and what is left for a person ----------
run("DELETE FROM form_questions WHERE match_id = 'a-7'");
run("UPDATE form_questions SET keep = 0 WHERE match_id = 'a-1'");
mails.length = 0;
await start('a-2');
assert.deepEqual(rows('SELECT question FROM form_questions WHERE id IN (SELECT value FROM json_each(?)) ORDER BY rowid', JSON.stringify(JSON.parse(order('a-2').ask).ids)).map(({ question }) => question), MAY.map(({ question }) => question), 'only what the facts can say');
const second = order('a-2').id;
await beat(key, { app: app.version, take: 5, forms: 'too' });
const open = (await read(second, key)).ask.questions, id = (start) => open.find((one) => one.question.startsWith(start)).id;
// An answer the form does not take is left out and stays open; no answer at all is fine too.
await answer(second, key, [{ id: id('Have'), answer: 'Yes', proof: 'Python, Excel' }, { id: id('How many'), answer: 'many', proof: '' }, { id: id('Which of'), answer: 'Excel\nWord', proof: 'Python, Excel' }]);
assert.deepEqual([question('a-2', 'How many').answer, question('a-2', 'Which of').answer], [null, null]);
assert.equal(mails.length, 0);
assert.equal((await agent('orders/' + second + '/go-on', key, mine)).state, 'asked');
assert.deepEqual([queue('a-2').state, queue('a-2').reason, session('a-2').state, mails.length], ['needs-person', 'unreadable', 'paused', 1]);
assert.equal((await asked()).filter((one) => one !== 'I have a full driving licence').length, MAY.length + NEVER.length - 2, 'one is answered, and the box is asked once for all forms');
// The AI had its try: a person is not kept waiting for the same questions again.
await call('/api/staff/apply-queue/a-2/cloud/continue', { method: 'POST', data: {} });
assert.equal(order('a-2').id, second);
await call('/api/staff/apply-queue/a-2/cloud/close', { method: 'POST', data: {} });

// ---------- The next page of a form asks something new ----------
await start('a-3');
const third = order('a-3').id;
await beat(key, { app: app.version, take: 5, forms: 'too' });
await answer(third, key, [{ id: question('a-3', 'How many').id, answer: '3', proof: '' }]);
assert.equal((await agent('orders/' + third + '/go-on', key, mine)).state, 'paused');
assert.deepEqual([JSON.parse(order('a-3').ask).ids, queue('a-3').state], [[question('a-3', 'Which of').id], 'ready-to-apply'], 'the AI again, without the consent');
// It can not say it: the person gets both questions, at once.
await beat(key, { app: app.version, take: 5, forms: 'too' });
await answer(order('a-3').id, key, [], 201, { state: 'failed', message: 'Claude did not answer.' });
await agent('orders/' + order('a-3').id + '/go-on', key, mine);
assert.deepEqual([queue('a-3').state, queue('a-3').note.includes('Which of these tools') && queue('a-3').note.includes('privacy policy')], ['needs-person', true]);

// ---------- Nothing for the AI on the form, or no confirmed facts: a person at once ----------
await start('a-4');
assert.deepEqual([order('a-4'), queue('a-4').state], [undefined, 'needs-person']);
await start('b-1');
assert.deepEqual([order('b-1'), queue('b-1').state], [undefined, 'needs-person']);

// ---------- The computer never comes back: the 5-minute check asks a person ----------
const tick = async () => { let ticking = null; calls = 0; await worker.scheduled(fiveMinutes(), env, { waitUntil(promise) { ticking = promise; } }); await ticking; assert.ok(calls <= 50, 'the check took ' + calls + ' calls'); };
run("UPDATE applydesk_cloud_sessions SET state = 'closed', closed_at = ?1 WHERE match_id <> 'a-5'", at);
await start('a-5');
await tick();
mails.length = 0; // the digest of the day went out with the first one
assert.deepEqual([queue('a-5').state, order('a-5').state], ['ready-to-apply', 'waiting'], 'it still has time');
run("UPDATE engine_orders SET expires_at = ? WHERE id = ?", minutes(-1), order('a-5').id);
assert.ok((await asked()).includes('I have a full driving licence'), 'its time is over, so a person sees the question even before the check ran');
await tick();
assert.deepEqual([queue('a-5').state, session('a-5').state, order('a-5').state === 'waiting', mails.length], ['needs-person', 'paused', false, 1]);
// Taken, and then silent.
run("UPDATE applydesk_queue SET state = 'ready-to-apply', reason = NULL, state_at = ? WHERE match_id = 'a-5'", at);
run("UPDATE engine_orders SET state = 'taken', taken_by = 'olga-one', lease_until = ?, done_at = NULL, asked_at = ? WHERE id = ?", minutes(10), minutes(-16), order('a-5').id);
run("UPDATE applydesk_cloud_sessions SET created_at = ? WHERE match_id = 'a-5'", minutes(-17));
await tick();
assert.deepEqual([queue('a-5').state, order('a-5').state], ['needs-person', 'cancelled']);
await tick();
assert.equal(submitted.length, 0, 'nothing was sent to an employer');
console.log('Passed the AI answering forms: what it is asked and never asked, nobody told meanwhile, its answers, going on, and a person when it can not.');
