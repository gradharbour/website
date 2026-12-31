import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// What happened with a customer and with one of their roles, for the team (role-timeline.mjs). 1 the entries of a role and who did them; 2 pages: no
// entry is missing and none comes twice; 3 topics; 4 what comes next; 5 notes stay, and may be taken away; 6 why a role was chosen; 7 who may read
// it, and what the customer gets. Synthetic people only.
const sql = new DatabaseSync(':memory:');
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
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  MAIL: { async send() { return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example' };
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, bookings, alice, bob] = ['owner', 'mate', 'bookings', 'alice', 'bob'].map(person);
let ip = 10;
async function call(path, { method = 'GET', data, headers = owner } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
const write = (query, ...args) => sql.prepare(query).run(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString();
const day = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
for (const headers of [alice, bob]) await call('/api/account', { method: 'POST', headers });
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });
write("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('alice', 'active', 1, '', '{}', ?)", iso(-20));
write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
  VALUES ('s-1', 'alice', 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`, day(-20), day(30), iso(-20), iso(-20));
function role(id) {
  write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, 'alice', ?, 'Analyst', 'Berlin', ?, '', 'approved', ?, ?)`,
    id, 'Company ' + id, 'https://jobs.example.com/' + id, iso(-9), iso(-9));
  write("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES (?, ?, 'submitted', '', '', ?, ?, ?)", 'a-' + id, id, iso(-8), iso(-8), day(-8));
}
const table = (name, row) => { const keys = Object.keys(row); write(`INSERT INTO ${name} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...Object.values(row)); };
const at = (days, hour = '09:00') => iso(days).slice(0, 11) + hour + ':00.000Z';
const log = (action, subject, when, { who = 'mate@example.com', kind = 'staff', details = null } = {}) => table('staff_activity', { tracking_id: 'T' + ip++, actor_id: who, actor_email: who, actor_kind: kind, action, subject_id: subject, occurred_at: when,
  candidate_id: 'alice', details: details && JSON.stringify(details) });
const roleOf = (id, headers = owner, status = 200) => call('/api/staff/roles/' + id, { headers }, status);
const titles = (list) => list.map((entry) => entry.title);
const all = async (path) => {
  const seen = [];
  for (let before = null, turn = 0; ; turn++) {
    assert.ok(turn < 60, 'the pages come to an end');
    const answer = await call(path + (path.includes('?') ? '&' : '?') + (before ? 'before=' + encodeURIComponent(before) : ''));
    seen.unshift(...answer.entries.filter((entry) => !entry.next));
    before = answer.before;
    if (!before) return seen;
  }
};

// ---------- 1. One role ----------
role('r1');
table('match_decision_events', { match_id: 'r1', candidate_id: 'alice', decision: 'approved', occurred_at: at(-9, '10:00') });
log('Apply Desk team approved a role', 'alice', at(-9, '10:00'));
log('Match added', 'r1', at(-9, '08:00'), { who: 'applyjet', kind: 'agent' });
write('UPDATE matches SET created_at = ?, run_id = ? WHERE id = ?', at(-9, '08:00'), 'run-0001', 'r1');
table('engine_runs', { id: 'run-0001', candidate_id: 'alice', agent: 'applyjet', state: 'done', step: 'done', done: 3, total: 3, note: '', steps_json: '[]', waits_json: '[]', started_at: at(-9, '07:00'), beat_at: at(-9, '08:30'), finished_at: at(-9, '08:30') });
table('application_cv_versions', { id: 'cv-1', candidate_id: 'alice', match_id: 'r1', filename: 'Alice.pdf', bytes: 9, created_at: at(-9, '09:00'), ats_score: 91, ats_kind: 'ats-hound', run_id: 'run-0001' });
table('application_updates', { id: 'u-1', application_id: 'a-r1', candidate_id: 'alice', source: 'email', category: 'interview', sender: 'hr@company.example', subject: 'Interview with us', received_at: day(-3) + 'T12:00:00.000Z', added_by: 'agent:applyjet', created_at: at(-3),
  meeting_json: JSON.stringify({ start: at(6, '13:30'), end: at(6, '14:15'), timeZone: 'Europe/Berlin', format: 'Video call', location: '', link: '' }) });
table('hiring_contact_sends', { id: 'h-1', email: 'hr@company.example', match_id: 'r1', candidate_id: 'alice', sent_by: 'mate@example.com', sent_at: at(-4) });
table('support_messages', { id: 'm-1', candidate_id: 'alice', message: 'How is it going?', created_at: at(-2), reply: 'Well.', replied_at: at(-2, '11:00'), match_id: 'r1' });
table('support_replies', { message_id: 'm-1', reply: 'Well.', created_at: at(-2, '11:00'), actor_email: 'mate@example.com' });
const before = one("SELECT updated_at AS at FROM applications WHERE id = 'a-r1'").at;
await call('/api/staff/applications/a-r1', { method: 'PATCH', headers: mate, data: { status: 'interview', note: 'They called.', previousUpdatedAt: before } });
const first = await roleOf('r1');
assert.deepEqual(titles(first.entries.filter((entry) => !entry.next)), ['Run finished', 'Role found', 'CV written', 'Approved', 'Applied', 'Email to an HR contact', 'Interview invitation', 'Message from the customer', 'Reply to the customer', 'Interview', 'Note'],
  'the records of the role, the oldest first, and no line of the log that says one of them again');
const entry = (title, list = first.entries) => list.find((item) => item.title === title && !item.next);
assert.equal(entry('Approved').who, 'mate@example.com', 'who decided');
assert.equal(entry('Interview').who, 'mate@example.com', 'who changed the status');
assert.deepEqual([entry('CV written').who, entry('CV written').text], ['Software', 'Score 91 · Alice.pdf']);
assert.match(entry('Interview invitation').text, /14:30 \(Berlin time\)\. Interview with us$/);
assert.equal(entry('Interview invitation').timed, false, 'a message with only a day shows no time');
assert.equal(entry('Run finished').ref, '#control?run=run-0001');
assert.equal(entry('Email to an HR contact').ref, '#hiring-contacts?role=r1');
assert.equal(entry('Approved').ref, null, 'the role is open already, so nothing links to it');
assert.deepEqual([first.role, first.before], [{ id: 'r1', customerId: 'alice', role: 'Analyst', company: 'Company r1' }, null]);
await roleOf('nobody', owner, 404);
assert.match((await roleOf('nobody', owner, 404)).error || JSON.stringify(await roleOf('nobody', owner, 404)), /not here any more/);
console.log('Passed one role: every record with its day and who did it, links to the run and the contact, and no doubled line.');

// ---------- 2. Pages ----------
role('r2');
for (let n = 0; n < 130; n++) table('application_updates', { id: 'p-' + n, application_id: 'a-r2', candidate_id: 'alice', source: 'email', category: 'info', sender: 'hr@two.example', subject: 'Mail ' + n, received_at: at(-7 + Math.floor(n / 7) / 10, '0' + (Math.floor(n / 7) % 10) + ':00'), added_by: 'agent:applyjet', created_at: at(-1) });
for (let n = 0; n < 70; n++) table('role_notes', { id: 'n-' + n, match_id: 'r2', candidate_id: 'alice', kind: 'application', body: 'Same moment ' + n, written_by: 'mate@example.com', created_at: at(-6, '05:30') });
for (let n = 0; n < 230; n++) log('ApplyJet checked a posting is still open', 'alice', new Date(Date.parse(at(-7)) + n * 1800000).toISOString(), { details: { role: 'r2' } });
const start = await call('/api/staff/roles/r2/timeline');
assert.ok(start.before && start.entries.length <= 50 * 4, 'the first page is a page');
const pages = await all('/api/staff/roles/r2/timeline');
const mails = pages.filter((item) => item.text.startsWith('Mail '));
assert.deepEqual([mails.length, new Set(mails.map((item) => item.text)).size], [130, 130], 'every message once, also those of the same minute');
assert.equal(pages.filter((item) => item.title === 'Checked a posting is still open').length, 230, 'every line of the log once');
assert.ok(pages.filter((item) => item.text.startsWith('Same moment')).length >= 50, 'more records of one moment than a page holds do not stop the pages');
assert.deepEqual(pages.map((item) => item.at), pages.map((item) => item.at).sort(), 'the pages follow each other');
const customer = await all('/api/staff/candidates/alice/timeline');
assert.equal(customer.filter((item) => item.text.startsWith('Mail ')).length, 130, 'the customer too');
assert.equal(customer.find((item) => item.title.startsWith('Approved')).title, 'Approved: Analyst at Company r1', 'here the role has its name');
assert.equal(customer.find((item) => item.title.startsWith('Approved')).ref, '#customers?customer=alice&tab=jobs&job=r1');
await call('/api/staff/candidates/alice/timeline?before=yesterday', {}, 422);
// Messages that have only a day stand in the order in which they were written down.
role('r7');
for (const [n, category] of ['received', 'assessment', 'rejection'].entries()) table('application_updates', { id: 'z' + n, application_id: 'a-r7', candidate_id: 'alice', source: 'team', category, sender: '', subject: 'Letter ' + n, received_at: day(-2) + 'T12:00:00.000Z', added_by: 'owner@example.com', created_at: at(-1, '0' + (n + 1) + ':00') });
assert.deepEqual((await roleOf('r7')).entries.filter((item) => item.topic === 'Employer').map((item) => item.text), ['Letter 0', 'Letter 1', 'Letter 2']);
console.log('Passed the pages: 130 messages, 230 lines of the log and 70 notes of one moment, nothing twice and nothing missing.');

// ---------- 3. Topics ----------
for (let n = 0; n < 14; n++) table('matches', { id: 'f-' + n, candidate_id: 'alice', company: 'Many ' + n, role: 'Clerk', location: '', url: 'https://jobs.example.com/f' + n, notes: '', decision: 'pending', created_at: at(-1, '06:00') });
const topic = async (name) => (await call('/api/staff/candidates/alice/timeline?topic=' + name)).entries;
const jobs = await topic('jobs');
assert.ok(jobs.every((item) => item.topic === 'Jobs'));
assert.equal(jobs.filter((item) => item.title === '14 roles found').length, 1, 'roles that came together are one entry');
assert.equal((await all('/api/staff/candidates/alice/timeline?topic=jobs')).find((item) => item.title.startsWith('Approved')).who, 'mate@example.com');
for (const [name, label] of Object.entries({ cvs: 'CVs', applications: 'Applications', employer: 'Employer', messages: 'Messages', runs: 'Runs', team: 'Team' })) {
  const list = await topic(name);
  assert.ok(list.length && list.every((item) => item.topic === label), name + ' has its own entries only');
}
log('Signed in', 'alice', at(-1, '05:00'), { who: 'alice@example.com', kind: 'customer', details: { country: 'IE', device: 'Chrome on Windows' } });
log('Customer file opened', 'alice', at(-1, '05:10'));
const account = await topic('account');
assert.deepEqual([account.find((item) => item.title === 'Logged in').text, titles(account).includes('Customer file opened')], ['Chrome on Windows, Ireland', true]);
assert.ok(!titles((await call('/api/staff/candidates/alice/timeline')).entries).includes('Customer file opened'), 'who only looked is not in the whole list');
await call('/api/staff/candidates/alice/timeline?topic=gossip', {}, 422);
console.log('Passed the topics: each has its own entries, and 14 roles of one minute are one entry.');

// ---------- 4. What comes next ----------
write("UPDATE applications SET follow_up_on = ? WHERE id = 'a-r2'", day(-1));
table('staff_tasks', { id: 't-1', title: 'Ask for a reference', status: 'todo', priority: 'normal', due_on: day(2), checklist: '[]', position: 1, created_by: 'mate@example.com', created_at: at(-1), updated_at: at(-1), candidate_id: 'alice', match_id: 'r1' });
write("INSERT INTO candidate_search_preferences (candidate_id, role_family, seniority, currency, keywords, permission_type, permission_end) VALUES ('alice', '', '', '', '', 'stamp1g', ?)", day(90));
const next = (await call('/api/staff/candidates/alice/timeline')).entries.filter((item) => item.next);
assert.deepEqual(next.map(({ title, late, ref }) => [title, late, ref]), [['Follow up: Analyst at Company r2', true, '#customers?customer=alice&tab=jobs&job=r2'], ['Task: Ask for a reference', false, '#tasks?task=t-1'],
  ['Interview: Analyst at Company r1', false, '#customers?customer=alice&tab=jobs&job=r1'], ['Service ends: Application Support', false, null], ['Work permission ends', false, null]], 'the soonest first, and what is late says so');
assert.deepEqual(titles((await roleOf('r1')).entries.filter((item) => item.next)), ['Task: Ask for a reference', 'Interview'], 'only what is about the role');
assert.ok(titles((await roleOf('r1')).entries.filter((item) => !item.next)).includes('Task made: Ask for a reference'), 'the day it was made does not read like the day it is due');
write("UPDATE application_updates SET meeting_json = ? WHERE id = 'u-1'", JSON.stringify({ start: new Date(Date.now() - 30 * 60000).toISOString(), noEnd: true, end: null, timeZone: 'Europe/Dublin' }));
assert.ok(titles((await roleOf('r1')).entries.filter((item) => item.next)).includes('Interview'), 'half an hour after its start it is still to come');
write("UPDATE application_updates SET meeting_json = ? WHERE id = 'u-1'", JSON.stringify({ start: new Date(Date.now() - 61 * 60000).toISOString(), noEnd: true, end: null, timeZone: 'Europe/Dublin' }));
assert.ok(!titles((await roleOf('r1')).entries.filter((item) => item.next)).includes('Interview'), 'an hour after its start it is over');
console.log('Passed what comes next: interview, follow-up, task, service and permission, the soonest first.');

// ---------- 5. Notes stay ----------
role('r3');
write("UPDATE applications SET notes = 'Written long ago' WHERE id = 'a-r3'");
const notes = async (id = 'r3') => (await roleOf(id)).entries.filter((item) => item.note).map(({ text, who, note }) => [text, who, note.id]);
assert.deepEqual(await notes(), [['Written long ago', '', 'application']], 'a note that is older than the table still shows');
const added = (await call('/api/staff/roles/r3/notes', { method: 'POST', headers: mate, data: { note: 'Asked for the salary' } }, 201)).note;
assert.deepEqual((await notes()).map((row) => row.slice(0, 2)), [['Written long ago', ''], ['Asked for the salary', 'mate@example.com']], 'both stay');
const standing = (id = 'a-r3') => one('SELECT notes FROM applications WHERE id = ?', id).notes;
assert.equal(standing(), 'Asked for the salary', 'the newest stands where it stood');
const now3 = one("SELECT updated_at AS at FROM applications WHERE id = 'a-r3'").at;
await call('/api/staff/applications/a-r3', { method: 'PATCH', data: { status: 'submitted', notes: 'Written in the older form', previousUpdatedAt: now3 } });
assert.equal((await notes()).length, 3, 'the older form writes a note too, and nothing is lost');
await call('/api/staff/applications/a-r3', { method: 'PATCH', data: { status: 'submitted', note: '', previousUpdatedAt: one("SELECT updated_at AS at FROM applications WHERE id = 'a-r3'").at } });
assert.deepEqual([(await notes()).length, standing()], [3, 'Written in the older form'], 'an empty box changes nothing');
await call('/api/staff/applications/a-r3', { method: 'PATCH', data: { status: 'submitted', note: 'Too late', previousUpdatedAt: now3 } }, 409);
assert.equal((await notes()).length, 3, 'a refused save leaves no note');
const newest = (await notes()).at(-1)[2];
await call('/api/staff/roles/r3/notes/' + newest, { method: 'DELETE', headers: mate }, 204);
assert.equal(standing(), 'Asked for the salary', 'the one before it takes its place');
await call('/api/staff/roles/r3/notes/' + added.id, { method: 'DELETE' }, 204);
assert.equal(standing(), 'Written long ago');
await call('/api/staff/roles/r3/notes/' + added.id, { method: 'DELETE' }, 404);
await call('/api/staff/roles/r3/notes/' + (await notes())[0][2], { method: 'DELETE' }, 204);
assert.deepEqual([await notes(), standing()], [[], '']);
role('r4');
write("UPDATE applications SET notes = 'Never had a row' WHERE id = 'a-r4'");
await call('/api/staff/roles/r4/notes/application', { method: 'DELETE' }, 204);
assert.deepEqual([await notes('r4'), standing('a-r4')], [[], ''], 'a note without a row can be taken away too');
table('applydesk_queue', { match_id: 'f-1', candidate_id: 'alice', state: 'needs-person', reason: 'sign-in', note: 'A password is needed', state_at: at(-1), updated_at: at(-1) });
await call('/api/staff/roles/f-1/notes', { method: 'POST', data: { note: 'Asked the customer' } }, 201);
assert.deepEqual((await notes('f-1')).map((row) => row[0]), ['A password is needed', 'Asked the customer'], 'a role without an application keeps its notes in the queue');
assert.equal(one("SELECT note FROM applydesk_queue WHERE match_id = 'f-1'").note, 'Asked the customer');
table('applydesk_queue', { match_id: 'f-2', candidate_id: 'alice', state: 'ready-to-apply', note: null, state_at: at(-1), updated_at: at(-1) });
await call('/api/staff/apply-queue/f-2/move', { method: 'POST', data: { to: 'needs-person', reason: 'sign-in', note: 'No account there yet' } });
await call('/api/staff/apply-queue/f-2/move', { method: 'POST', data: { to: 'closed', note: 'They want five years' } });
assert.deepEqual((await notes('f-2')).map((row) => row.slice(0, 2)), [['No account there yet', 'owner@example.com'], ['They want five years', 'owner@example.com']], 'a note written with a step in the queue has its writer too');
// The same words on another day are a note again, an old note that is saved unchanged gets no writer, and a longer note does not hide a shorter one.
role('r5');
const change = (id, data, headers = owner) => call('/api/staff/applications/a-' + id, { method: 'PATCH', headers, data: { status: 'submitted', previousUpdatedAt: one('SELECT updated_at AS at FROM applications WHERE id = ?', 'a-' + id).at, ...data } });
write("UPDATE applications SET notes = 'Called them on Monday' WHERE id = 'a-r5'");
await change('r5', { notes: 'Called them on Monday' }, mate);
assert.deepEqual((await notes('r5')).map((row) => row.slice(0, 2)), [['Called them on Monday', '']], 'who changes something else did not write the note');
await change('r5', { note: 'Called' });
await change('r5', { note: 'Wrote an email' }, mate);
await change('r5', { note: 'Called' }, mate);
assert.deepEqual((await notes('r5')).map((row) => row.slice(0, 2)), [['Called them on Monday', ''], ['Called', 'owner@example.com'], ['Wrote an email', 'mate@example.com'], ['Called', 'mate@example.com']]);
role('r6');
for (const text of ['Called them on Monday', 'Called', 'Wrote']) write("UPDATE applications SET notes = ? WHERE id = 'a-r6'", text); // the version of the site before this one
assert.deepEqual((await notes('r6')).map((row) => row[0]).sort(), ['Called', 'Called them on Monday', 'Wrote'], 'a short note is not lost because a longer one has its words');
// A note of the queue holds 500 characters, counted as the database counts them.
table('applydesk_queue', { match_id: 'f-3', candidate_id: 'alice', state: 'needs-person', reason: 'sign-in', note: null, state_at: at(-1), updated_at: at(-1) });
await call('/api/staff/roles/f-3/notes', { method: 'POST', data: { note: 'x'.repeat(499) + '\u{1F600} and more' } }, 201);
assert.equal((await notes('f-3')).length, 1, 'one note, once');
await call('/api/staff/roles/f-3/notes/' + (await notes('f-3'))[0][2], { method: 'DELETE' }, 204);
assert.deepEqual([await notes('f-3'), one("SELECT note FROM applydesk_queue WHERE match_id = 'f-3'").note], [[], null]);
await call('/api/staff/roles/r3/notes', { method: 'POST', data: { note: ' ' } }, 422);
await call('/api/staff/roles/r3/notes', { method: 'POST', data: { note: 'x'.repeat(1001) } }, 422);
console.log('Passed the notes: every one stays with its name and day, the newest stands where it stood, and one can be taken away.');

// ---------- 6. Why this role ----------
write('UPDATE matches SET eval_json = ?, fit_json = ? WHERE id = ?', JSON.stringify({ confidence: 'high', real: 'Posted 3 days ago', gaps: ['German'], lead: ['Budget work'], rows: [{ need: 'Excel', weight: 5, fit: 'strong', proof: 'Three years' }], at: at(-9) }), JSON.stringify({ score: 4, verdict: 'Good fit', flags: [] }), 'r1');
assert.deepEqual((await roleOf('r1')).why, { score: 4, verdict: 'Good fit', flags: [], sure: 'high', real: 'Posted 3 days ago', missing: ['German'], first: ['Budget work'], reasons: [{ need: 'Excel', weight: 5, fit: 'strong', proof: 'Three years' }], at: at(-9) });
assert.equal((await roleOf('r3')).why, null);
for (const path of ['/api/staff/candidates/alice/progress', '/api/staff/apply-queue', '/api/staff/matches?candidateId=alice']) assert.ok(!JSON.stringify(await call(path)).includes('Three years'), path + ' is a list and does not carry it');
console.log('Passed the reasons: they come with one opened role and with no list.');

// ---------- The links between the records ----------
{
  const words = { studio_id: 's-1', title: 'Analyst', company: 'Company r1', title_words: ' analyst ', more_words: '', fresh_on: day(-9), sent_by: 'scraper', received_at: at(-9), updated_at: at(-9) };
  table('job_finds', { id: 41, link: 'https://jobs.example.com/r1', url: 'https://jobs.example.com/r1', status: 'closed', ...words });
  table('job_fits', { candidate_id: 'alice', job_id: 41, score: 90, why_json: '[]', state: 'added', match_id: 'r1', changed_by: 'mate@example.com', created_at: at(-9), updated_at: at(-9) });
  table('applydesk_queue', { match_id: 'r1', candidate_id: 'alice', state: 'applied', state_at: at(-8), updated_at: at(-8) });
  write("UPDATE applications SET status = 'interview' WHERE id = 'a-r1'");
  assert.deepEqual((await roleOf('r1')).links, [{ text: 'Run that found it', ref: '#control?run=run-0001' }, { text: 'Apply queue', ref: '#apply-queue?match=r1' }, { text: 'Hiring contacts', ref: '#hiring-contacts?role=r1' }, { text: 'Jobs found', ref: '#jobs-found?job=41' }]);
  const { job, on } = await call('/api/staff/jobs-found?job=41');
  assert.deepEqual([job.id, job.status, on.map(({ role, customer }) => [role, customer])], [41, 'closed', [['r1', 'alice']]], 'a closed job too, and whose list it is on');
  assert.match((await call('/api/staff/jobs-found?job=42', {}, 404)).error, /not here any more/);
  await call('/api/staff/jobs-found?job=x', {}, 422);
  await call('/api/staff/jobs-found?job=41', { headers: bookings }, 403);
  assert.equal((await call('/api/staff/hiring-contacts?role=r1')).roles[0].matchId, 'r1');
  table('staff_tasks', { id: 'task-of-role', title: 'Call them', notes: '', status: 'todo', priority: 'normal', checklist: '[]', position: 1, created_by: 'owner@example.com', created_at: at(-1), updated_at: at(-1), candidate_id: 'alice', match_id: 'r1' });
  const { task } = await call('/api/staff/tasks/task-of-role');
  assert.deepEqual([task.customerId, task.roleId], ['alice', 'r1'], 'a task names its customer and its role');
  const about = (await call('/api/staff/support')).messages.find((item) => item.id === 'm-1');
  assert.deepEqual([about.roleId, about.role, about.company], ['r1', 'Analyst', 'Company r1'], 'a message names the application it is about');
  console.log('Passed the links: a role names its run, its place in the queue, its contacts and its advert, and each of them names the role.');
}

// ---------- An offer, and the days on the cards ----------
{
  const save = async (id, data, status = 200, headers = owner) => (await call('/api/staff/applications/a-' + id, { method: 'PATCH', headers, data: { previousUpdatedAt: one('SELECT updated_at AS at FROM applications WHERE id = ?', 'a-' + id).at, ...data } }, status));
  const task = () => { const row = one("SELECT title, status, due_on AS due, assignee_email AS own, candidate_id AS customer, match_id AS role, done_at AS done FROM staff_tasks WHERE id = 'offer-a-r3'"); return row && { ...row, done: Boolean(row.done) }; };
  const next = async () => (await roleOf('r3')).entries.filter((entry) => entry.next).map((entry) => [entry.title, entry.text, entry.day]);
  await save('r3', { status: 'interview', offerUntil: day(5) }, 422);
  await save('r3', { status: 'offer', offerUntil: '2027-02-30' }, 422);
  await save('r3', { status: 'offer', offerTerms: 'x'.repeat(201) }, 422);
  await save('r3', { status: 'offer', offerTerms: 'Full time, 25 days of holiday' });
  assert.equal(task(), undefined, 'no day, no task');
  await save('r3', { status: 'offer', offerUntil: day(5) });
  assert.deepEqual(task(), { title: 'Answer the offer: Analyst at Company r3', status: 'todo', due: day(5), own: 'owner@example.com', customer: 'alice', role: 'r3', done: false }, 'without a lead it is with the person who saved it');
  assert.deepEqual(await next(), [['Last day to answer the offer', 'Full time, 25 days of holiday', day(5)]], 'one line for the offer, not a second one for its task');
  write("UPDATE staff_tasks SET status = 'done', done_at = ? WHERE id = 'offer-a-r3'", at(0));
  await save('r3', { status: 'offer', note: 'They called again' });
  assert.equal(task().status, 'done', 'made once: another change does not open it again');
  write("UPDATE candidates SET lead_email = 'mate@example.com' WHERE id = 'alice'");
  await save('r3', { status: 'offer', offerUntil: day(7) });
  assert.deepEqual([task().status, task().due, task().done], ['todo', day(7), false], 'a new last day opens it');
  const calendar = await call('/api/staff/calendar?from=' + day(0) + '&to=' + day(20));
  assert.deepEqual(calendar.offers.map((item) => [item.id, item.dueOn, item.candidateId]), [['a-r3', day(7), 'alice']]);
  // The cards and rows of the Pipeline, Jobs applied and the Apply queue say the same two days.
  table('application_updates', { id: 'u-days', candidate_id: 'alice', application_id: 'a-r2', category: 'interview', subject: 'Interview', received_at: at(-1), created_at: at(-1), source: 'team', added_by: 'owner@example.com', sender: '', meeting_json: JSON.stringify({ start: day(9) + 'T14:00:00.000Z', end: null, noEnd: true, timeZone: 'Europe/Dublin', state: 'confirmed' }) });
  write("UPDATE applications SET status = 'interview' WHERE id = 'a-r2'");
  for (const id of ['r2', 'r3']) table('applydesk_queue', { match_id: id, candidate_id: 'alice', state: 'reply', state_at: at(-1), updated_at: at(-1) });
  const days = (rows, key) => Object.fromEntries(rows.filter((row) => row.interviewOn || row.offerUntil).map((row) => [row[key], [row.interviewOn ?? null, row.offerUntil ?? null]]));
  const both = (a, b) => ({ [a]: [day(9), null], [b]: [null, day(7)] });
  assert.deepEqual(days((await call('/api/staff/candidates/alice/progress')).applications, 'id'), both('r2', 'r3'));
  assert.deepEqual(days((await call('/api/staff/apply-queue')).items, 'matchId'), both('r2', 'r3'));
  assert.deepEqual(days((await call('/api/staff/overview?customer=alice')).pipeline, 'id'), both('a-r2', 'a-r3'));
  assert.deepEqual(days((await call('/api/staff/overview')).pipeline, 'id'), both('a-r2', 'a-r3'));
  assert.ok(!/25 days of holiday|offerUntil|interviewOn/.test(JSON.stringify(await call('/api/progress', { headers: alice }))), 'the customer reads none of it');
  assert.ok(!/25 days of holiday|offer_until|offer_terms/.test(JSON.stringify(await call('/api/application-service/export', { headers: alice }))), 'nor in the copy of their data');
  // The employer said no after the invitation, and nobody has changed the status yet: no list names the interview any more, as on the customer's page.
  table('application_updates', { id: 'u-no', candidate_id: 'alice', application_id: 'a-r2', category: 'rejection', subject: 'Sorry', received_at: at(0, '00:00'), created_at: at(0, '00:00'), source: 'team', added_by: 'owner@example.com', sender: '' });
  assert.equal((await call('/api/staff/calendar?from=' + day(0) + '&to=' + day(20))).interviews.some((item) => item.id === 'a-r2'), false);
  for (const [path, list, key] of [['/api/staff/candidates/alice/progress', 'applications', 'id'], ['/api/staff/apply-queue', 'items', 'matchId'], ['/api/staff/overview', 'pipeline', 'id']])
    assert.ok(!Object.keys(days((await call(path))[list], key)).some((id) => /r2$/.test(id)), path + ' names no interview after a refusal');
  write("DELETE FROM application_updates WHERE id = 'u-no'");
  await save('r3', { status: 'offer', offerUntil: '' });
  assert.deepEqual([task().status, task().done, await next()], ['done', true, []], 'answered: the day is taken out');
  await save('r3', { status: 'offer', offerUntil: day(6) });
  write("UPDATE applications SET status = 'rejected', updated_at = ? WHERE id = 'a-r3'", at(0));
  assert.equal(task().status, 'done', 'gone, whoever changes the application');
  await save('r3', { status: 'offer' });
  assert.deepEqual([task().status, task().due], ['todo', day(6)], 'a wrong step put right brings it back');
  await save('r3', { status: 'submitted' });
  assert.deepEqual([task().status, { ...one("SELECT offer_terms AS terms, offer_until AS until FROM applications WHERE id = 'a-r3'") }], ['done', { terms: null, until: null }], 'there was no offer after all');
  await save('r3', { status: 'offer', offerUntil: day(6) });
  console.log('Passed the offer: one task for the last day that opens and closes by itself, and the days stand on the cards and rows of the team only.');
}

// ---------- The text of the advert ----------
{
  const { key } = await call('/api/staff/agents', { method: 'POST', data: { name: 'desk-bot' } }, 201);
  const put = async (id, body, status, more = {}) => {
    const response = await worker.fetch(new Request(origin + '/api/agent/roles/' + id + '/advert', { method: 'PUT', body, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'text/plain; charset=utf-8', 'X-Candidate-Id': 'alice',
      'X-Candidate-Email': 'alice@example.com', 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...more } }), env);
    const text = await response.text();
    assert.equal(response.status, status, id + ' ' + text.slice(0, 300));
    return JSON.parse(text);
  };
  const rows = () => one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Advert kept'").n;
  const words = 'Analyst\r\n\r\n<b>You</b> bring Excel. Gr\u00fc\u00dfe\u0000';
  assert.equal((await roleOf('r1')).advert, null);
  await call('/api/staff/roles/r1/advert', {}, 404);
  assert.deepEqual(await put('r1', words, 201), { state: 'created', id: 'r1' });
  assert.deepEqual([await put('r1', words, 200), rows()], [{ state: 'duplicate', id: 'r1' }, 1], 'the same text twice is no change');
  assert.equal((await call('/api/staff/roles/r1/advert')).body, 'Analyst\n\n<b>You</b> bring Excel. Gr\u00fc\u00dfe', 'text, letter for letter');
  assert.equal((await roleOf('r1')).advert.size, 'Analyst\n\n<b>You</b> bring Excel. Gr\u00fc\u00dfe'.length, 'one opened role says that there is one, without the text');
  await put('r1', 'A new text', 201);
  assert.equal((await call('/api/staff/roles/r1/advert')).body, 'A new text');
  await put('r1', '\u00e4'.repeat(60000), 201);
  for (const [body, status, more] of [['x'.repeat(60001), 422], [' ', 422], ['x', 415, { 'Content-Type': 'text/html' }], [new Uint8Array([0xff, 0xfe, 0x41]), 422], ['x'.repeat(240001), 413],
    ['x', 404, { 'X-Candidate-Email': 'bob@example.com' }], ['x', 404, { 'X-Candidate-Id': 'bob', 'X-Candidate-Email': 'bob@example.com' }], ['x', 401, { Authorization: 'Bearer gha_' + 'x'.repeat(43) }]]) {
    if (status === 404 && more['X-Candidate-Id']) {
      write("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('bob', 'active', 1, '', '{}', ?)", iso(-20));
      write("INSERT INTO customer_services SELECT 's-2', 'bob', service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at, NULL, NULL FROM customer_services WHERE id = 's-1'");
    }
    await put('r1', body, status, more);
  }
  await put('gone', 'x', 404);
  write("UPDATE customer_services SET expires_on = ? WHERE id = 's-1'", day(-1));
  await put('r2', 'x', 403);
  write("UPDATE customer_services SET expires_on = ? WHERE id = 's-1'", day(30));
  for (const headers of [bookings, alice]) await call('/api/staff/roles/r1/advert', { headers }, 403);
  assert.equal(one('SELECT COUNT(*) AS n FROM role_adverts').n, 1, 'nothing that was refused was kept');
  await put('r1', 'You bring Excel', 201);

  // A page that lets no program read it: a person pastes the advert. The role is not "Page unreadable" any more, and the tool reads the text here.
  const whole = 'Analyst\r\n' + 'You build reports in Excel for the finance team. '.repeat(8) + '\u0000', path = '/api/staff/roles/open/advert';
  write("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES ('open', 'alice', 'Wall', 'Analyst', 'Berlin', 'https://jobs.example.com/open', '', 'pending', ?)", iso(-1));
  table('applydesk_queue', { match_id: 'open', candidate_id: 'alice', state: 'ready-to-decide', reason: 'unreadable', note: 'A program can\'t read the page', state_at: at(-1), updated_at: at(-1) });
  const read = async (id, status, who = 'alice') => {
    const response = await worker.fetch(new Request(origin + '/api/agent/roles/' + id + '/advert?candidateId=' + who, { headers: { Authorization: 'Bearer ' + key, 'X-Candidate-Email': who + '@example.com', 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
    assert.equal(response.status, status, id + ' for ' + who);
    return response.json();
  };
  await read('open', 404);
  assert.match((await call(path, { method: 'PUT', data: { text: 'You build reports.' } }, 422)).error, /not the whole advert: it has only 3 words/);
  assert.match((await call(path, { method: 'PUT', data: { text: 'one '.repeat(16000) } }, 422)).error, /longer than one advert/);
  await call(path, { method: 'PUT', data: { text: 7 } }, 422);
  await call(path, { method: 'POST', data: { text: whole } }, 405);
  for (const headers of [bookings, alice]) await call(path, { method: 'PUT', headers, data: { text: whole } }, 403);
  assert.match((await call('/api/staff/roles/r2/advert', { method: 'PUT', data: { text: whole } }, 409)).error, /already applied for/);
  assert.equal(one("SELECT reason FROM applydesk_queue WHERE match_id = 'open'").reason, 'unreadable', 'nothing of what was refused changed the role');
  await call(path, { method: 'PUT', headers: mate, data: { text: whole } }, 201);
  const clean = whole.replace('\r\n', '\n').replace('\u0000', '').trim();
  assert.deepEqual({ ...one("SELECT body, agent FROM role_adverts WHERE match_id = 'open'") }, { body: clean, agent: 'mate@example.com' });
  assert.deepEqual({ ...one("SELECT state, reason, note FROM applydesk_queue WHERE match_id = 'open'") }, { state: 'ready-to-decide', reason: null, note: null });
  assert.equal((await read('open', 200)).text, clean);
  await read('open', 404, 'bob');
  assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Advert pasted' AND candidate_id = 'alice'").n, 1);
  for (const from of ['role_adverts', 'applydesk_queue']) write('DELETE FROM ' + from + " WHERE match_id = 'open'");
  write("DELETE FROM role_notes WHERE match_id = 'open'"); write("DELETE FROM matches WHERE id = 'open'");
  console.log('Passed the advert: one text for a role, the same twice is no change, and another customer, an ended service or a wrong text is refused.');
}

// ---------- The activity log: everything by day, over all customers ----------
{
  const put = (when, kind, email, action, subject, candidate, details) => write('INSERT INTO staff_activity (actor_id, actor_email, actor_kind, action, subject_id, candidate_id, details, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    email || kind, email || '', kind, action, subject, candidate, details ? JSON.stringify(details) : null, when);
  put('2026-07-01T22:59:00.000Z', 'staff', 'mate@example.com', 'Match added', 'r1', 'alice');
  put('2026-07-01T23:30:00.000Z', 'customer', 'alice@example.com', 'Signed in', 'alice', 'alice', { device: 'Chrome on Windows', country: 'IE' });
  put('2026-07-02T08:00:00.000Z', 'staff', 'mate@example.com', 'Apply Desk moved a role to Needs a person', 'r1', 'alice');
  put('2026-07-02T09:00:00.000Z', 'staff', 'owner@example.com', 'ApplyJet team approved', 'x', 'alice');
  put('2026-07-02T10:00:00.000Z', 'staff', 'owner@example.com', 'Changed the reply time', 'reply', null);
  put('2026-07-02T11:00:00.000Z', 'visitor', null, 'Wrong password entered', 'bob', 'bob');
  put('2026-07-02T22:59:00.000Z', 'customer', 'mate@example.com', 'CV uploaded', 'bob', 'bob');
  put('2026-07-02T23:00:00.000Z', 'staff', 'owner@example.com', 'CV deleted', 'bob', 'bob');
  const log = async (query, headers, status) => (await call('/api/staff/activity?' + query, { headers }, status)).activity;
  const day1 = 'from=2026-07-02&to=2026-07-02';
  const all = await log(day1);
  assert.deepEqual(all.map((row) => row.action), ['CV uploaded', 'Wrong password entered', 'Changed the reply time', 'ApplyJet team approved', 'ApplyJet moved a role to Needs a person', 'Signed in'], 'an Irish day, the newest first');
  assert.deepEqual(all.map((row) => row.topic), ['CVs', 'Log-ins', 'Team', 'Jobs', 'Applications', 'Log-ins']);
  assert.deepEqual([all[1].alert, all[5].alert, all[5].title, all[5].from, all[4].title], [true, false, 'Logged in', 'Chrome on Windows, Ireland', 'Moved to Needs a person'], 'the words of a timeline');
  const role = all[4];
  assert.deepEqual([role.roleId, role.role, role.candidateId, all[2].roleId, all[2].customer], ['r1', one("SELECT role FROM matches WHERE id = 'r1'").role, 'alice', null, null], 'the role it is about');
  // The topics together are the whole log, and each line is in one of them.
  const { choices } = await call('/api/staff/activity?choices=1&' + day1);
  const parts = await Promise.all(choices.topics.map(([topic]) => log(day1 + '&topic=' + topic)));
  assert.deepEqual(parts.flat().map((row) => row.id).sort((a, b) => b - a), all.map((row) => row.id));
  for (const [index, [, name]] of choices.topics.entries()) assert.ok(parts[index].every((row) => row.topic === name), name);
  assert.ok(choices.people.includes('mate@example.com') && choices.people.includes('owner@example.com') && !choices.people.includes('alice@example.com'), 'the team to choose from');
  assert.deepEqual(choices.customers.map((row) => row.id).sort(), sql.prepare('SELECT id FROM candidates').all().map((row) => row.id).sort());
  assert.equal((await call('/api/staff/activity?' + day1)).choices, undefined, 'read once, not with every search');
  assert.deepEqual((await log(day1 + '&customer=bob')).map((row) => row.action), ['CV uploaded', 'Wrong password entered']);
  assert.deepEqual((await log(day1 + '&person=MATE@example.com')).map((row) => row.action), ['ApplyJet moved a role to Needs a person'], 'what a teammate did, not a customer with the same address');
  assert.deepEqual((await log(day1 + '&customer=alice&topic=account&q=signed&kind=customer')).map((row) => row.action), ['Signed in'], 'all of them together');
  assert.ok((await log('to=2026-07-01&customer=alice')).every((row) => row.occurredAt < '2026-07-01T23:00'));
  for (const query of ['topic=nothing', 'topic=constructor', 'from=2026-02-30', 'from=1999-01-01', 'from=2026-07-02&to=2026-07-01']) await log(query, owner, 422);
  await log(day1, mate);
  for (const headers of [bookings, alice]) await log(day1 + '&choices=1', headers, 403);
  write("DELETE FROM staff_activity WHERE occurred_at BETWEEN '2026-07-01' AND '2026-07-03'");
  console.log('Passed the activity log: Irish days, every line under one topic, one customer, one person of the team, and nobody sees more than before.');
}

// ---------- 7. Who may ----------
for (const headers of [bookings, alice]) {
  for (const path of ['/api/staff/roles/r1', '/api/staff/roles/r1/timeline', '/api/staff/candidates/alice/timeline']) await call(path, { headers }, 403);
  await call('/api/staff/roles/r1/notes', { method: 'POST', headers, data: { note: 'x' } }, 403);
}
await roleOf('r1', mate);
await call('/api/staff/roles/r3/notes', { method: 'POST', headers: mate, data: { note: 'Only for us' } }, 201);
await call('/api/staff/roles/f-1/notes', { method: 'POST', headers: mate, data: { note: 'Queue words' } }, 201);
for (const path of ['/api/progress', '/api/me/details']) assert.ok(!/Only for us|Three years|Queue words/.test(JSON.stringify(await call(path, { headers: alice }))), path);
const copy = JSON.stringify(await call('/api/application-service/export', { headers: alice }));
assert.ok(copy.includes('Only for us') && copy.includes('They called.'), 'their own copy has the notes on applications, as before');
assert.ok(!/Queue words|Three years|mate@example\.com/.test(copy), 'and no note of the queue, no reason and no name of the team');
await call('/api/application-service/deletion', { method: 'POST', headers: alice, data: { confirm: true } }, 202);
await call('/api/staff/roles/r3/notes', { method: 'POST', data: { note: 'Too late' } }, 409);
await call('/api/staff/application-service/deletion', { method: 'POST', data: { candidateId: 'alice' } });
assert.equal(one("SELECT (SELECT COUNT(*) FROM role_notes WHERE candidate_id = 'alice') + (SELECT COUNT(*) FROM role_adverts) AS n").n, 0, 'they go with the customer');
await roleOf('r1', owner, 404);
assert.equal(one("SELECT status FROM staff_tasks WHERE id = 'offer-a-r3'").status, 'done', 'nobody is asked to answer an offer of a deleted customer');
console.log('Passed the rights: owner and admin only, the customer reads none of it, and it goes with their account.');
