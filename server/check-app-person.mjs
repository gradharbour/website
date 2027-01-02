import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { as, iso, makeWorld, origin, worker } from '../scripts/data-world.mjs';
import { busy } from '../scripts/busy-site.mjs';

// What the app on a computer of the team may do for the person who uses it (app-person.mjs, docs/COMPUTERS.md): the same as this person in Operations, on a short list
// of addresses and nowhere else. And what the app needs beside that: for whom confirmed facts may also go to OpenAI (gptFor), and today's numbers for every customer
// (windowDay, window-link.mjs).

const CLOSED = 'This agent route was not found.', PERSON = 'Only the key of a teammate’s computer does this.', OWNERS = 'Primary owner access is required.';
const sha = (text) => createHash('sha256').update(text).digest('hex');
let made = 0, ip = 0;
function computer({ add }, name, holder, more = {}) {
  const key = 'gha_' + String(++made).padStart(43, 'k');
  add('agent_keys', { name, key_hash: sha(key), created_by: 'owner@example.com', created_at: iso(-3), last_seen_at: iso(), holder, label: holder && 'PC of ' + holder.split('@')[0], system: 'Windows', ...more });
  return key;
}
async function send({ env, count }, path, headers, { method = 'GET', data } = {}) {
  count.calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data) }), env, { waitUntil() {} });
  const bytes = Buffer.from(await response.arrayBuffer()), text = bytes.toString(), type = response.headers.get('content-type') || '', read = /json/.test(type) ? JSON.parse(text) : text;
  assert.ok(count.calls <= 50, `${method} ${path} asks the database ${count.calls} times`);
  return { status: response.status, text, read, bytes, type, name: response.headers.get('content-disposition'), calls: count.calls, cookie: response.headers.get('set-cookie') };
}
const agent = (world, key, path, more) => send(world, '/api/agent/' + path, { authorization: 'Bearer ' + key }, more);
const door = (world, key, rest, more) => agent(world, key, 'as/' + rest, more);
const desk = (world, who, rest, more) => send(world, '/api/staff/' + rest, { origin, ...as(who) }, more);
const says = (answer, status, text) => assert.deepEqual([answer.status, answer.read.error], [status, text], answer.text.slice(0, 300));
const good = (answer, status = 200) => (assert.equal(answer.status, status, answer.text.slice(0, 400)), answer.read);

// ---------- The list ----------
const source = await readFile(new URL('./app-person.mjs', import.meta.url), 'utf8');
const LIST = [...source.match(/const APP_PERSON_MAY = \[([\s\S]*?)\n\];/)[1].matchAll(/^\s*'([^']+)',/gm)].flatMap(([, line]) => { const words = line.split(' '), address = words.pop(); return words.map((method) => method + ' ' + address); });
assert.equal(new Set(LIST).size, LIST.length, 'nothing stands on it twice');

// The same customer in two worlds: in one the owner works in the app on their computer, in the other in Operations.
const FILE = Uint8Array.from({ length: 1024 }, (_, n) => n % 256), WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const TEXT = Array.from({ length: 80 }, (_, n) => 'advert' + n).join(' ');
const WORDS = 'Headline: Tester\n\n## Professional Summary\nTester with 4 years of experience.\n\n## Key Skills\n**Data:** SQL\n\n## Professional Experience\n**Tester**\nHarbour Foods | Cork, Ireland | Jun 2019 - Aug 2021\n- Tested 40 forms a week.';
async function world() {
  const one = await makeWorld(['use']), { add, put } = one, at = iso(-2);
  for (const [id, state, score] of [['yes', 'ready-to-decide', 91], ['low', 'ready-to-decide', 84], ['no', 'ready-to-decide', 90], ['no-2', 'ready-to-decide'], ['no-3', 'ready-to-decide'], ['open', 'ready-to-apply', 92], ['shut', 'ready-to-apply', 92], ['asks', 'needs-person', 92]]) {
    const approved = state !== 'ready-to-decide';
    add('matches', { id, candidate_id: 'ada', company: 'Quay ' + id, role: 'Tester', location: 'Dublin', url: 'https://jobs.example.net/quay/' + id, notes: '', decision: approved ? 'approved' : 'pending', created_at: at, decided_at: approved ? at : null });
    put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, 'ada', ?2, ?3, ?3) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state", id, state, at);
    if (!score) continue;
    add('application_cv_versions', { id: 'cv-' + id, candidate_id: 'ada', match_id: id, filename: 'Ada-Customer.pdf', bytes: 9, created_at: at, ats_score: score, ats_kind: 'ats-hound', made_json: '{"by":"tool","template":{"id":"classic","name":"Classic"},"values":{},"writer":{"cv":0,"words":0}}' });
    add('cv_papers', { version_id: 'cv-' + id, candidate_id: 'ada', source_text: WORDS, updated_at: at });
    put('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'cv-' + id, id);
  }
  // The files of one CV, with every byte there is in them.
  const files = { docx_key: 'candidate-cv-docx/cv-yes', docx_filename: 'Ada-Customer.docx', docx_bytes: FILE.length, docx_sha256: 'a'.repeat(64) };
  put(`UPDATE application_cv_versions SET bytes = ${FILE.length}, ${Object.keys(files).map((name) => name + ' = ?').join()} WHERE id = 'cv-yes'`, ...Object.values(files));
  put(`UPDATE cv_papers SET ${['docx', 'pdf'].map((kind) => `letter_${kind}_name = 'Letter.${kind}', letter_${kind}_bytes = ${FILE.length}, letter_${kind}_sha256 = '${'b'.repeat(64)}'`).join()} WHERE version_id = 'cv-yes'`);
  for (const key of ['candidate-cvs/cv-yes', files.docx_key, 'candidate-letters/cv-yes.docx', 'candidate-letters/cv-yes.pdf']) await one.env.BUCKET.put(key, FILE);
  add('form_questions', { id: 'ask-1', candidate_id: 'ada', match_id: 'asks', ask_key: 'w:which tools do you know', question: 'Which tools do you know?', kind: 'text', keep: 1, asked_at: at });
  add('customer_facts', { candidate_id: 'ada', draft_text: '# Facts\n\n## Experience\n- Tester at Harbour Foods, 2019 to 2021', draft_at: at, version: 3, updated_at: at });
  // HR emails: a round that runs, a draft, and an email that waits.
  const choice = JSON.stringify({ kind: 'best', who: [], left: [], done: 0 });
  put("UPDATE outreach_rounds SET state = 'running', choice_json = ? WHERE id = 'round-1'", choice);
  add('outreach_rounds', { id: 'round-2', name: 'Draft', state: 'draft', choice_json: choice, made_by: 'owner@example.com', made_at: at });
  put("UPDATE outreach_mails SET state = 'planned' WHERE id = 'o-stopped-use'");
  return Object.assign(one, { from: one.row('SELECT MAX(id) AS id FROM staff_activity').id, owner: computer(one, 'owner-pc', 'owner@example.com'), admin: computer(one, 'admin-pc', 'admin@example.com') });
}

// Every address of the list, in the order in which one sits on the other: [its line, what is asked for, what is sent, the answer when it has to be a certain one].
// last: the answer before it, in the same world. No status: whatever Operations says, but no fault of the server.
const ASK = [
  ['GET app', 'app'],
  ['GET app/pulse', 'app/pulse?since=1', undefined, 200],
  ['GET app/list', 'app/list?what=decide'],
  ['GET app/auto', 'app/auto', undefined, 200],
  ['POST scrapes', 'scrapes', { kind: 'project', repeat: 'morning' }, 201],
  ['DELETE scrapes/:id', (last) => 'scrapes/' + last.ask.id, undefined, 200],
  ['POST scrape-keep', 'scrape-keep', { countries: ['IE', 'GB', 'DE'] }, 200],
  ['GET app/gmail', 'app/gmail', undefined, 200],
  ['POST candidates/:id/connect-here', 'candidates/ada/connect-here', {}, 503], // no Google here
  ['GET app/rooms', 'app/rooms'],
  ['PUT app/rooms', 'app/rooms', {}],
  ['GET engine', 'engine', undefined, 200],
  ['POST engine/orders', 'engine/orders', { customers: ['ada', 'nobody'], kind: 'run', note: 'Now, please.' }, 201],
  ['DELETE engine/orders/:id', (last) => 'engine/orders/' + last.asked[0].id, undefined, 200],
  ['GET candidates/:id/autopilot', 'candidates/ada/autopilot', undefined, 200],
  ['PUT candidates/:id/autopilot', 'candidates/ada/autopilot', (last) => ({ version: last.autopilot.version, action: 'cap', dailyCap: 7 }), 200],
  ['PUT candidates/:id/autopilot', 'candidates/ada/autopilot', (last) => ({ version: last.autopilot.version - 1, action: 'pause' }), 409],
  ['GET candidates/:id/details-checklist', 'candidates/ada/details-checklist', undefined, 200],
  ['PUT candidates/:id/details', 'candidates/ada/details', { values: { lives: 'IE', more: [{ country: 'DE', locations: 'Berlin', authorised: 'yes', visaType: 'eu-eea-uk', visaExpiry: '', workRight: '', sponsorship: 'no', expectedPay: '55000', minimumPay: '' }] }, channel: 'phone', note: '' }, 200],
  ['GET candidates/:id/facts', 'candidates/ada/facts', undefined, 200],
  ['PUT candidates/:id/facts', 'candidates/ada/facts', { version: 2, text: '# Facts\n- Tester', confirm: true }, 409],
  ['PUT candidates/:id/facts', 'candidates/ada/facts', (last) => ({ version: last.current.version, text: '# Facts\n- Tester at Harbour Foods', confirm: true }), 200],
  ['GET candidates/:id/formats', 'candidates/ada/formats', undefined, 200],
  ['PUT candidates/:id/formats', 'candidates/ada/formats', (last) => ({ version: last.version, on: true, places: ['modern', 'classic'] }), 200],
  ['PUT candidates/:id/formats', 'candidates/ada/formats', { version: '0.0', places: ['classic'] }, 409],
  ['PUT candidates/:id/linkedin', 'candidates/ada/linkedin', { url: 'https://www.linkedin.com/in/ada-customer' }, 200],
  ['GET candidates/:id/linkedin', 'candidates/ada/linkedin', undefined, 200],
  ['GET candidates/:id/cv/:id', 'candidates/ada/cv/cv-ada', undefined, 200],
  ['GET cvs/:id', 'cvs/cv-yes', undefined, 200],
  ['GET cvs/:id/words', 'cvs/cv-yes/words', undefined, 200],
  ['POST cvs/:id/edit', 'cvs/cv-yes/edit', { lines: [] }, 422],
  ...['html', 'word', 'pdf'].flatMap((kind) => [['GET cvs/:id/layout', 'cvs/cv-yes/layout', undefined, 200], ['POST cvs/:id/files/' + kind, 'cvs/cv-yes/files/' + kind, (last) => ({ layout: last.layout }), kind === 'pdf' ? 503 : 200]]), // no browser prints here
  ['GET cvs/:id/word', 'cvs/cv-yes/word', undefined, 200],
  ['GET cvs/:id/word', 'cvs/cv-low/word', undefined, 404],
  ['GET cvs/:id/letter.docx', 'cvs/cv-yes/letter.docx', undefined, 200],
  ['GET cvs/:id/letter.pdf', 'cvs/cv-yes/letter.pdf', undefined, 200],
  ['PUT roles/:id/advert', 'roles/yes/advert', { text: TEXT }, 201],
  ['GET roles/:id/advert', 'roles/yes/advert', undefined, 200],
  ['GET apply-queue', 'apply-queue?state=ready-to-decide&limit=2&sort=cv', undefined, 200],
  ['GET apply-queue/count', 'apply-queue/count', undefined, 200],
  ['GET apply-queue/:id', 'apply-queue/yes', undefined, 200],
  ['GET apply-queue/questions', 'apply-queue/questions', undefined, 200],
  ['POST apply-queue/questions', 'apply-queue/questions', { answers: [{ id: 'ask-1', answer: 'Jira', keep: true }] }, 200],
  ['POST apply-queue/:id/decide', 'apply-queue/yes/decide', { decision: 'approve' }, 200],
  ['POST apply-queue/:id/decide', 'apply-queue/no/decide', { decision: 'decline', reason: 'field' }, 200],
  ['POST apply-queue/decline', 'apply-queue/decline', { roles: ['no-2', 'no-3', 'nowhere'], reason: 'level' }, 200],
  ['GET roles/:id', 'roles/yes', undefined, 200],
  ['POST apply-queue/:id/open', 'apply-queue/open/open', {}, 200],
  ['POST apply-queue/:id/gone', 'apply-queue/shut/gone', {}, 200],
  ['PUT applydesk/window', 'applydesk/window', { customer: 'ada', on: true }, 200],
  ['PUT applydesk/gpt', 'applydesk/gpt', { customer: 'ada', on: true }, 200],
  ['PUT applydesk/send', 'applydesk/send', { customer: 'ada', on: true }, 200],
  ['PUT applydesk/ai', 'applydesk/ai', { customer: 'ada', on: false }, 200],
  ['GET applydesk/settings', 'applydesk/settings', undefined, 200],
  ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => [method + ' linkedin/*', method === 'GET' ? 'linkedin/ada' : 'linkedin/people/one', method === 'GET' ? undefined : {}]),
  ['GET candidates/:id/vault', 'candidates/ada/vault', undefined, 200],
  ['PUT candidates/:id/vault', 'candidates/ada/vault', (last) => ({ version: last.version, password: 'Quay-2-Harbour' }), 200],
  ['PUT candidates/:id/vault', 'candidates/ada/vault', (last) => ({ version: last.version - 1, way: 'own' }), 409],
  ['POST candidates/:id/vault/reveal', 'candidates/ada/vault/reveal', {}, 200],
  ['PUT candidates/:id/portal-accounts', 'candidates/ada/portal-accounts', { site: 'linkedin', loginEmail: 'ada.own@example.com', password: 'Made-up-7-words' }, 200],
  ['POST candidates/:id/portal-accounts/:id/attention', (last) => `candidates/ada/portal-accounts/${last.account.id}/attention`, { needsAttention: true, reason: 'Password changed' }, 200],
  ['POST candidates/:id/portal-accounts/:id/reveal', (last) => `candidates/ada/portal-accounts/${last.account.id}/reveal`, {}, 200],
  ['GET candidates/:id/connections', 'candidates/ada/connections', undefined, 200],
  ['GET candidates/:id/portal-accounts', 'candidates/ada/portal-accounts', undefined, 200],
  ['DELETE candidates/:id/portal-accounts/:id', (last) => 'candidates/ada/portal-accounts/' + last.accounts[0].id, undefined, 200],
  ['GET candidates/:id/connect-email', 'candidates/ada/connect-email', undefined, 200],
  ['POST candidates/:id/connect-email', 'candidates/ada/connect-email', {}, 503], // no Google here
  ...['', '/numbers', '/people', '/answers'].map((part) => ['GET outreach' + part, 'outreach' + part, undefined, 200]),
  ['GET outreach/mails', 'outreach/mails?show=sent', undefined, 200],
  ['GET outreach/rounds/:id', 'outreach/rounds/round-1', undefined, 200],
  ['GET outreach/customers/:id', 'outreach/customers/ada', undefined, 200],
  ['PUT outreach/customers/:id', 'outreach/customers/ada', (last) => ({ version: last.version, on: true, employer: 'Harbour Foods' }), 200],
  ['POST outreach/customers/:id/go-on', 'outreach/customers/ada/go-on', {}, 409],
  ['POST outreach/rounds', 'outreach/rounds', { name: 'Third' }, 201],
  ['POST outreach/rounds/:id/plan', 'outreach/rounds/round-2/plan', {}, 200],
  ['POST outreach/rounds/:id/start', 'outreach/rounds/round-2/start', { plan: 'old' }, 409],
  ['DELETE outreach/rounds/:id', 'outreach/rounds/round-2', {}, 200],
  ['POST outreach/rounds/:id/stop', 'outreach/rounds/round-1/stop', {}, 200],
  ['POST outreach/rounds/:id/go', 'outreach/rounds/round-1/go', {}, 200],
  ['POST outreach/mails', 'outreach/mails', {}, 422],
  ['PATCH outreach/mails/:id', 'outreach/mails/o-stopped-use', { act: 'leave-out' }, 200],
  ['POST outreach/answers/:id', 'outreach/answers/o-sent-use', { act: 'done' }, 200],
  ['POST outreach/stop-all', 'outreach/stop-all', {}, 200],
  ['GET job-fits', 'job-fits?customer=ada', undefined, 200],
  ['POST job-fits', 'job-fits', (last) => ({ customer: 'ada', action: 'skip', jobs: [last.jobs[0].id] }), 200],
  ['GET job-fits', 'job-fits?customer=ada&state=skipped', undefined, 200],
  ['POST job-fits', 'job-fits', (last) => ({ customer: 'ada', action: 'add', jobs: [last.jobs[0].id] }), 200],
  ['GET roles/:id', (last) => 'roles/' + last.added[0].match, undefined, 200],
];
assert.deepEqual([...new Set(ASK.map(([line]) => line))].sort(), [...LIST].sort(), 'every address of the list is asked for here');
// Two answers say the same, but for the moment and the ids that were made on the way. If not, the first place where they part is shown.
const same = (line, one, two) => {
  const [left, right] = [one, two].map(({ status, type, name, text, bytes }) => [status, type, name, /json/.test(type) ? plain(text) : bytes.toString('latin1')].join(' '));
  if (left === right) return;
  const at = Math.max(0, [...left].findIndex((letter, n) => letter !== right[n]) - 60);
  assert.fail(`${line}\n in the app:      …${left.slice(at, at + 260)}\n in Operations: …${right.slice(at, at + 260)}`);
};
const plain = (text) => text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'time').replace(/"mark":"[0-9a-f]{16}"/g, '"mark":"of those times"').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22,27}/g, 'id');
const LOG = "SELECT actor_kind AS kind, actor_email AS who, action, subject_id AS subject, candidate_id AS customer, details FROM staff_activity WHERE id > ? AND actor_kind = 'staff' ORDER BY id";
const log = (one) => one.rows(LOG, one.from).map((line) => ({ ...line, subject: plain(line.subject), details: line.details && JSON.parse(plain(line.details)) }));

const app = await world(), office = await world();
{
  let there = {}, here = {};
  for (const [line, asked, sent, status] of ASK) {
    const of = (value, last) => (typeof value === 'function' ? value(last) : value), more = (last) => ({ method: line.split(' ')[0], data: of(sent, last) });
    const [one, two] = [await door(app, app.owner, of(asked, there), more(there)), await desk(office, 'owner', of(asked, here), more(here))];
    same(line, one, two);
    assert.ok(one.read.error !== CLOSED && one.status !== 403 && (one.status < 500 || status), line + ' is let through: ' + one.text.slice(0, 200));
    if (status) assert.equal(one.status, status, line + ': ' + one.text.slice(0, 300));
    assert.equal(one.cookie, null, 'nobody is logged in by it');
    [there, here] = [one.read, two.read];
  }
  // The activity log has the name of the person, as in Operations, and says which computer it was.
  const lines = log(app);
  assert.ok(lines.length > 14, 'every change stands in the log: ' + lines.length);
  for (const line of lines) assert.deepEqual([line.who, line.details?.computer], ['owner@example.com', 'PC of owner'], line.action);
  const without = lines.map(({ details: { computer: _, ...details }, ...line }) => ({ ...line, details: Object.keys(details).length ? details : null }));
  assert.deepEqual(without, log(office), 'and nothing else is different');
  for (const action of ['ApplyJet team approved a role', 'ApplyJet team declined a role', 'Facts confirmed', 'Asked the engine: Full run', 'ApplyJet window: switched real forms on', 'Outreach round stopped', 'Outreach answer decided', 'Jobs found skipped', 'Jobs found added to the list']) assert.ok(lines.some((line) => line.action === action), action);
  assert.equal(app.rows('SELECT * FROM account_sessions').length, 0, 'no log-in is made');
  assert.equal(app.rows("SELECT * FROM staff_activity WHERE actor_email LIKE 'agent:%'").length, 0, 'the computer itself is nobody in the log');
  const role = (id) => app.row('SELECT m.decision, q.state, q.decided_by AS who FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE m.id = ?', id);
  assert.deepEqual(['yes', 'no', 'no-2', 'no-3'].map((id) => Object.values(role(id)).join()), ['approved,ready-to-apply,owner@example.com', ...Array(3).fill('declined,closed,owner@example.com')]);
  assert.deepEqual({ ...app.row("SELECT confirmed_by AS who, version FROM customer_facts WHERE candidate_id = 'ada'") }, { who: 'owner@example.com', version: 4 });
  // A file comes as it lies there, byte for byte and with its own type.
  for (const [rest, type] of [['candidates/ada/cv/cv-yes', 'application/pdf'], ['cvs/cv-yes/word', WORD], ['cvs/cv-yes/letter.docx', WORD], ['cvs/cv-yes/letter.pdf', 'application/pdf']]) {
    const file = await door(app, app.owner, rest);
    assert.deepEqual([file.status, file.type, file.bytes.equals(FILE)], [200, type, true], rest);
  }
  // Nothing goes to an employer under 85, whoever presses Approve and wherever.
  says(await door(app, app.owner, 'apply-queue/low/decide', { method: 'POST', data: { decision: 'approve' } }), 409, 'This CV scores 84 on ATS Hound. Nothing goes to an employer under 85. Ask for a better CV first.');
  says(await door(app, app.owner, 'apply-queue/ada-m2/decide', { method: 'POST', data: { decision: 'approve' } }), 409, 'This role has no tailored CV to review yet.');
  assert.deepEqual(['low', 'ada-m2'].map((id) => role(id).decision), ['pending', 'pending']);
}

// ---------- What is not on it ----------
{
  const { from } = app, before = app.row('SELECT MAX(id) AS id FROM staff_activity').id;
  for (const line of ['GET access', 'PUT access', 'POST team-email', 'GET agents', 'POST agents', 'GET computers', 'POST computers/invites', 'GET activity', 'GET alerts', 'GET candidates', 'POST candidates', 'GET candidates/ada', 'DELETE candidates/ada', 'GET candidates/ada/services',
    'POST candidates/ada/services', 'POST candidates/ada/portal-accounts', 'GET candidates/ada/portal-accounts/x', 'PUT candidates/ada/portal-accounts/x', 'DELETE candidates/ada/portal-accounts/x/reveal', 'GET candidates/ada/vault/reveal', 'POST candidates/ada/vault',
    'DELETE candidates/ada/vault', 'POST candidates/ada/connections', 'POST candidates/ada/collect-links', 'DELETE candidates/ada/collect-links/x', 'DELETE candidates/ada/connect-email', 'POST connect-emails', 'GET candidates/ada/mailbox', 'GET candidates/ada/file', 'POST candidates/ada/autopilot', 'DELETE candidates/ada/facts', 'GET candidates/ada/view/session', 'POST application-service/deletion', 'GET application-service', 'GET data/kinds',
    'POST data/delete', 'GET apply-queue/results', 'POST apply-queue/yes/take', 'POST apply-queue/yes/release', 'POST apply-queue/yes/move', 'POST apply-queue/yes/code', 'GET apply-queue/yes/pack', 'POST apply-queue/yes/cloud/start', 'GET apply-queue/yes/decide', 'GET engine/defaults', 'PUT engine/defaults', 'POST engine/rewrite',
    'PUT applydesk/settings', 'GET applydesk/window', 'GET window', 'GET window/looks/line', 'POST cvs/cv-yes/layout', 'POST cvs/cv-yes/files/tex', 'GET cvs/cv-yes/files/pdf', 'PATCH computers/owner-pc', 'GET outreach/never', 'POST outreach/never', 'DELETE outreach/never', 'POST outreach/allow', 'PUT outreach/settings', 'POST outreach/test',
    'POST outreach/uploads', 'POST outreach/uploads/undo', 'PATCH outreach/people', 'GET linkedin', 'POST app', 'GET session', 'GET crm/settings', 'POST writer-rules/cv/publish', 'GET knowledge', 'HEAD engine', 'GET ', 'GET engine/', 'GET app/x', 'POST app/list', 'POST app/rooms', 'DELETE app/rooms', 'GET app/rooms/ada', 'PUT job-fits', 'DELETE job-fits', 'GET job-fits/1',
    'PUT roles/yes', 'DELETE roles/yes', 'GET roles/yes/timeline', 'POST roles/yes/notes', 'GET roles/yes/interview-page', 'POST roles/yes/interview-page', 'GET linkedin/../access', 'GET /engine']) {
    const [method, rest] = line.split(' '), answer = await door(app, app.owner, rest, { method, data: ['GET', 'HEAD'].includes(method) ? undefined : {} });
    if (method === 'HEAD') assert.equal(answer.status, 404); else says(answer, 404, CLOSED);
  }
  assert.equal((await door(app, app.owner, 'linkedin/ada%2f..%2f..%2faccess')).status, 400, 'a slash in disguise');
  assert.equal(app.row('SELECT MAX(id) AS id FROM staff_activity').id, before);
  assert.ok(from < before);
  // A page of another site can't send a change with it.
  const stranger = await send(app, '/api/agent/as/apply-queue/low/decide', { authorization: 'Bearer ' + app.owner, origin: 'https://elsewhere.example' }, { method: 'POST', data: { decision: 'decline', reason: 'field' } });
  assert.equal(stranger.status, 403, stranger.text);
  assert.equal(app.row("SELECT decision FROM matches WHERE id = 'low'").decision, 'pending');
}

// ---------- Whose computer it is ----------
{
  // An admin may what an admin may. The settings are for owners, in the app as in Operations.
  assert.equal(good(await door(app, app.admin, 'applydesk/settings')).settings.windowFor[0], 'ada');
  for (const part of ['window', 'gpt']) for (const on of [true, false]) says(await door(app, app.admin, 'applydesk/' + part, { method: 'PUT', data: { customer: 'ada', on } }), 403, OWNERS);
  good(await door(app, app.admin, 'apply-queue/low/decide', { method: 'POST', data: { decision: 'decline', reason: 'pay' } }));
  assert.deepEqual({ ...app.row('SELECT actor_id AS actor, actor_email AS who, details FROM staff_activity ORDER BY id DESC LIMIT 1') }, { actor: 'email:' + sha('admin@example.com'), who: 'admin@example.com', details: '{"computer":"PC of admin"}' });
  // Somebody who is a customer as well has one record, and the log names it, as after their log-in (canonicalUser).
  app.add('candidates', { id: 'own-record', email: 'Admin@example.com', created_at: iso(-9) });
  good(await door(app, app.admin, 'apply-queue/open/open', { method: 'POST', data: {} }));
  assert.equal(app.row('SELECT actor_id AS actor FROM staff_activity ORDER BY id DESC LIMIT 1').actor, 'own-record');
  // The access is read again every time.
  const may = (values) => app.put(`UPDATE booking_access SET ${values} WHERE email = 'admin@example.com'`), GONE = 'The person of this computer is no longer on the team.';
  may('enabled = 0');
  says(await door(app, app.admin, 'engine'), 401, GONE);
  may("enabled = 1, role = 'bookings'");
  says(await door(app, app.admin, 'engine'), 401, GONE);
  may("role = 'admin'");
  good(await door(app, app.admin, 'engine'));
  app.put("UPDATE agent_keys SET revoked_at = ? WHERE name = 'admin-pc'", iso());
  says(await door(app, app.admin, 'engine'), 401, 'Send a valid agent key.');
  // The key of a tool has no person, that of Scrape Studio opens nothing of a customer, and without a key there is nothing at all.
  const tool = computer(app, 'tool', null), studio = computer(app, 'studio', null, { scope: 'scraper' });
  for (const rest of ['engine', 'apply-queue', 'access']) says(await door(app, tool, rest), 403, PERSON);
  assert.equal((await door(app, studio, 'engine')).status, 403);
  assert.equal((await send(app, '/api/agent/as/engine', {})).status, 401);
  assert.equal((await send(app, '/api/agent/as/engine', as('owner'))).status, 401, 'a log-in is no key');
  // While the site lets nobody log in (the controlled pilot, accountPilotAccess), the app opens nothing either.
  says(await door({ ...app, env: { ...app.env, GRADHARBOUR_MODE: 'pilot' } }, app.owner, 'engine'), 403, 'Staff access is required.');
}

// ---------- Whose facts may also go to OpenAI ----------
{
  const put = (data) => door(app, app.owner, 'applydesk/gpt', { method: 'PUT', data }), kept = () => JSON.parse(app.row("SELECT value FROM crm_settings WHERE key = 'applydesk'").value);
  const roster = async () => Object.fromEntries(good(await agent(app, app.owner, 'roster')).people.map((one) => [one.candidateId, one.gpt]));
  assert.deepEqual([kept().gptFor, await roster()], [['ada'], { ada: true }]);
  // A save of the settings leaves both lists as they are.
  const { settings, version } = (await desk(app, 'owner', 'applydesk/settings')).read;
  assert.deepEqual([settings.gptFor, settings.windowFor], [['ada'], ['ada']]);
  const saved = good(await desk(app, 'owner', 'applydesk/settings', { method: 'PUT', data: { owner: null, parallel: 3, version } }));
  assert.deepEqual([saved.settings.parallel, saved.settings.gptFor, saved.settings.windowFor], [3, ['ada'], ['ada']]);
  assert.deepEqual(good(await put({ customer: 'ada', on: false })), { customer: 'ada', on: false });
  assert.deepEqual([kept().gptFor, kept().windowFor, await roster()], [[], ['ada'], { ada: undefined }], 'one switch, one list');
  const count = () => app.row("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Changed the engine settings: GPT%'").n, before = count();
  good(await put({ customer: 'ada', on: false }));
  assert.equal(count(), before, 'what is so already is no change');
  for (const data of [{}, { customer: 'ada' }, { customer: 'ada', on: 'yes' }, { customer: '', on: true }, { customer: 7, on: true }]) assert.equal((await put(data)).status, 422);
  says(await put({ customer: 'nobody', on: true }), 404, 'No customer has this ID.');
  app.add('service_deletion_requests', { candidate_id: 'ben', requested_at: iso() });
  assert.equal((await put({ customer: 'ben', on: true })).status, 409);
  good(await put({ customer: 'ben', on: false }));
  // Nobody is on it by itself, and a list that something else spoiled counts as empty.
  const fresh = await makeWorld(['use']), key = computer(fresh, 'owner-pc', 'owner@example.com');
  for (const value of [null, '{}', '{"gptFor":"ada"}', '{"gptFor":[7]}']) {
    if (value) fresh.put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', ?1, 'owner@example.com', ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", value, iso());
    assert.deepEqual(good(await agent(fresh, key, 'roster')).people.map((one) => Object.hasOwn(one, 'gpt')), [false], String(value));
  }
}

// ---------- The numbers of today ----------
const irish = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }), dayOf = (ms) => irish.format(new Date(ms));
const midnightOf = (day) => [23, 24].map((hour) => Date.parse(day + 'T00:00:00Z') + (hour - 24) * 3600000).find((ms) => dayOf(ms) === day);
// Today at home: what somebody in Ireland calls today, from a second after midnight on.
function fill(one, midnight) {
  const { add, put } = one, t = (seconds) => new Date(midnight + seconds * 1000).toISOString(), today = dayOf(midnight);
  for (const [n, [id, mode]] of [['cora', 'active'], ['dan', 'paused'], ['eve', 'active'], ['fay', 'active']].entries()) {
    add('candidates', { id, email: 'z' + n + '@example.com', created_at: iso(-60) });
    add('application_permissions', { candidate_id: id, mode, revision: 1, cv_id: '', profile_json: '{}', updated_at: iso(-40) });
    if (id !== 'fay') add('customer_services', { id: 'sv-' + id, candidate_id: id, service: 'application-support', purchased_on: '2026-01-01', expires_on: '2199-01-01', granted_by: 'owner@example.com', granted_at: iso(-40), updated_by: 'owner@example.com', updated_at: iso(-40) });
  }
  add('service_deletion_requests', { candidate_id: 'eve', requested_at: iso() });
  add('customer_facts', { candidate_id: 'cora', draft_text: 'Facts', draft_at: iso(-2), version: 1, updated_at: iso(-2) });
  put("INSERT INTO candidate_search_preferences (candidate_id, role_family, weekly_goal) VALUES ('ada', 'data', 12) ON CONFLICT(candidate_id) DO UPDATE SET weekly_goal = 12");
  // Adverts judged: what the steps of a run say, also of one that began yesterday, and only the steps of today.
  const run = (id, from, steps) => add('engine_runs', { id: 'run-' + id + '-000', candidate_id: 'ada', agent: 'owner-pc', state: 'done', started_at: t(from), beat_at: t(from), steps_json: JSON.stringify(steps.map(([step, at, count]) => ({ step, at: at === null ? null : t(at), seconds: 9, count }))) });
  run('late', -900, [['find', -900, 40], ['evaluate', -600, 6], ['write', -300, 2], ['evaluate', 5, 4]]);
  run('early', 60, [['find', 60, 31], ['evaluate', 90, 12], ['push', 120, 2], ['evaluate', null, 3]]);
  run('before', -90000, [['evaluate', -90000, 50]]);
  // Roles with their CV, what the team decided, and what went out.
  const role = (id, { cvs = [], decision = 'pending', decided = null, by = decided, state = 'ready-to-decide', moved = decided ?? -900, sent, on }) => {
    add('matches', { id, candidate_id: 'ada', company: 'Pier ' + id, role: 'Tester', location: 'Dublin', url: 'https://jobs.example.net/pier/' + id, notes: '', decision, created_at: iso(-3), decided_at: decided === null ? null : t(decided) });
    put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, 'ada', ?2, ?3, ?3) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state, state_at = excluded.state_at", id, state, t(moved));
    if (by !== null) put('UPDATE applydesk_queue SET decided_at = ?, decided_by = ? WHERE match_id = ?', t(by), 'owner@example.com', id);
    for (const [n, [at, score, kind = 'ats-hound']] of cvs.entries()) {
      add('application_cv_versions', { id: id + '-' + n, candidate_id: 'ada', match_id: id, filename: 'a.pdf', bytes: 9, created_at: t(at), ats_score: score, ats_kind: kind });
      put('UPDATE matches SET review_cv_id = ? WHERE id = ?', id + '-' + n, id);
    }
    if (sent !== undefined) add('applications', { id: 'sent-' + id, match_id: id, status: 'submitted', notes: '', evidence_url: '', created_at: t(sent), updated_at: t(sent), submitted_on: on });
  };
  role('d-good', { cvs: [[10, 90]] });
  role('d-again', { cvs: [[-500, 70], [11, 80], [12, 85]] }); // three versions, one CV: the one that counts now
  role('d-low', { cvs: [[13, 84]] });
  role('d-other', { cvs: [[14, 99, 'requirements']] }); // the share of the advert's words is no ATS Hound score
  role('d-old', { cvs: [[-10, 95]] });
  role('d-yes', { decision: 'approved', decided: 20, state: 'ready-to-apply' });
  role('d-yes-gone', { decision: 'approved', decided: 21, state: 'closed', moved: 60 }); // approved today, and then the job was closed
  role('d-yes-before', { decision: 'approved', decided: -20, state: 'ready-to-apply', moved: 30 });
  role('d-brought', { decision: 'approved', decided: 22, by: null, state: 'applied' }); // came in with its approval: nobody of the team decided
  role('d-no', { decision: 'declined', decided: 23, state: 'closed' });
  role('d-no-2', { decision: 'declined', decided: 24, state: 'closed' });
  role('d-no-before', { decision: 'declined', decided: -24, state: 'closed' });
  role('d-double', { decision: 'declined', decided: 25, by: null, state: 'closed' }); // closed by itself
  role('d-sent', { decision: 'approved', decided: -90, state: 'applied', sent: 30, on: today });
  role('d-sent-2', { decision: 'approved', decided: -90, state: 'applied', sent: 31, on: null });
  role('d-sent-late', { decision: 'approved', decided: -90, state: 'applied', sent: 32, on: dayOf(midnight - 1000) }); // written down today, sent yesterday
}
const DAY = { ada: { judged: 19, written: 4, good: 2, approved: 2, declined: 2, sent: 2, goal: 3, cap: 5, running: true, facts: 'none' }, cora: { judged: 0, written: 0, good: 0, approved: 0, declined: 0, sent: 0, goal: 0, cap: 12, running: false, facts: 'check' } };
// d-sent-2 has no day of its own, so it counts for the day of the server, as everywhere in Operations: in winter that is the Irish day, in summer it is still yesterday.
const sentOn = (midnight) => (new Date(midnight + 31000).toISOString().startsWith(dayOf(midnight)) ? 2 : 1);
{
  const one = await makeWorld(['use']), key = computer(one, 'owner-pc', 'owner@example.com'), today = dayOf(Date.now());
  const read = async () => good(await agent(one, key, 'window/day'));
  assert.deepEqual(await read(), { day: today, customers: [{ id: 'ada', judged: 0, written: 0, good: 0, approved: 0, declined: 0, sent: 0, goal: 5, cap: 5, running: true, facts: 'none' }] }, 'a day on which nothing happened yet');
  fill(one, midnightOf(today));
  const sent = sentOn(midnightOf(today)), answer = await agent(one, key, 'window/day'), { day, customers } = good(answer);
  assert.deepEqual({ day, customers: Object.fromEntries(customers.map(({ id, ...row }) => [id, row])) }, { day: today, customers: { ...DAY, ada: { ...DAY.ada, sent } } });
  assert.deepEqual(customers.map((row) => row.id), good(await agent(one, key, 'roster')).people.map((row) => row.candidateId), 'the same people in the same order as on the roster');
  assert.ok(answer.calls <= 3, 'one call to the database beside those of the key: ' + answer.calls);
  // Their own goal for a day, and the facts once a person confirmed them.
  one.add('engine_settings', { candidate_id: 'ada', settings_json: '{"gh.day_goal":9}', updated_by: 'owner@example.com', updated_at: iso() });
  one.add('customer_facts', { candidate_id: 'ada', draft_text: 'New', confirmed_text: 'Facts', confirmed_at: iso(), version: 2, updated_at: iso() });
  const [ada] = (await read()).customers;
  assert.deepEqual([ada.goal, ada.facts], [9, 'confirmed']);
  for (const [tool, status] of [[computer(one, 'tool', null), 403], ['gha_' + 'x'.repeat(43), 401]]) assert.equal((await agent(one, tool, 'window/day')).status, status);
  // It is asked for all day, so none of its reads goes through a table that grows with the work (check-free-plan-limits.mjs).
  const GROWING = ['matches', 'applications', 'applydesk_queue', 'engine_runs', 'application_cv_versions', 'staff_activity'], asked = [], { prepare } = one.env.DB;
  one.env.DB.prepare = (query) => { asked.push(query); return prepare(query); };
  await read();
  one.env.DB.prepare = prepare;
  assert.ok(asked.length > 6);
  const scans = asked.flatMap((query) => {
    const names = new Map([...query.matchAll(/\b(?:FROM|JOIN)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)].flatMap(([, table, alias]) => [[table, table], [alias, table]]));
    return one.sql.prepare('EXPLAIN QUERY PLAN ' + query).all().map((line) => names.get(line.detail.match(/^SCAN (\w+)/)?.[1])).filter((name) => GROWING.includes(name)).map((name) => name + ' in: ' + query.replace(/\s+/g, ' ').slice(0, 120));
  });
  assert.deepEqual(scans, []);
}
{
  // On a summer night the Irish day begins an hour before that of the server.
  const one = await makeWorld(['use']), key = computer(one, 'owner-pc', 'owner@example.com', { created_at: '2027-07-09T10:00:00.000Z', last_seen_at: '2027-07-09T23:09:50.000Z' });
  fill(one, Date.parse('2027-07-09T23:00:00Z'));
  const RealDate = Date, fixed = RealDate.parse('2027-07-09T23:10:00Z');
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  };
  const answer = await agent(one, key, 'window/day').finally(() => { globalThis.Date = RealDate; });
  const { day, customers: [ada] } = good(answer);
  assert.equal(sentOn(Date.parse('2027-07-09T23:00:00Z')), 1);
  assert.deepEqual([day, ada], ['2027-07-10', { id: 'ada', ...DAY.ada, sent: 1 }]);
}

// ---------- A busy site ----------
// The Free plan allows 50 calls to the database in one request (asserted in send): what Operations reads together is read together here too.
{
  const one = await makeWorld(['use']);
  busy(one);
  const key = computer(one, 'owner-pc', 'owner@example.com');
  for (const rest of ['app', 'app/rooms', 'engine', 'apply-queue', 'apply-queue/count', 'apply-queue/questions', 'outreach', 'applydesk/settings', 'candidates/busy-0/autopilot', 'candidates/busy-0/facts', 'job-fits?customer=busy-0']) {
    const [there, here] = [await door(one, key, rest), await desk(one, 'owner', rest)];
    if (['app', 'app/rooms'].includes(rest) && here.status === 404) continue; // the board and the rooms are not in yet
    good(there);
    assert.ok(there.calls <= here.calls + 3, `${rest}: ${there.calls} calls, ${here.calls} in Operations`);
  }
  const { customers } = good(await agent(one, key, 'window/day'));
  assert.ok(customers.length > 5);
  assert.deepEqual(customers.map((row) => row.id), good(await agent(one, key, 'roster')).people.map((row) => row.candidateId));
}

console.log('The app does for its person what they may do in Operations, on ' + LIST.length + ' addresses and nowhere else.');
