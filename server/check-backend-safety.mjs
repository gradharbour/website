import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Backend safety (audit section 7, items 82-85 and 88): sign-in fails closed, deleting a customer removes everything held
// about them, the data export includes it, retention limits run every day, deletion requests get reminders, error logs
// carry a request id and route without personal data, and agent keys expire. Synthetic people only.
const sql = new DatabaseSync(':memory:');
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
const BUCKET = { put(key, bytes) { files.set(key, bytes); }, get(key) { return files.has(key) ? { body: files.get(key) } : null; },
  delete(key) { files.delete(key); } };
const origin = 'https://gradharbour.example';
const base = { DB, BUCKET, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32) };
const env = { ...base, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers' };
const owner = { 'oai-authenticated-user-id': 'safety-owner', 'oai-authenticated-user-email': 'owner@example.com' };
const rows = (query, ...args) => sql.prepare(query).all(...args);
const count = (query, ...args) => rows(query, ...args)[0].n;

async function request(path, { method = 'GET', headers = {}, data, useEnv = env } = {}) {
  const init = { method, headers: { origin, 'cf-connecting-ip': '203.0.113.7', ...headers } };
  if (data !== undefined) { init.body = JSON.stringify(data); init.headers['content-type'] = 'application/json'; }
  return worker.fetch(new Request(origin + path, init), useEnv);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text ? JSON.parse(text) : null;
}

// ---------- Item 82: header sign-in only when GRADHARBOUR_ACCOUNT_SIGN_IN is exactly 'headers' ----------
// Without the setting (or with any other value) the oai-authenticated-* headers are ignored: nobody, owner included, is
// signed in through them, so removing the setting by mistake can not open the site to forged headers.
for (const setting of [undefined, '', 'google ', 'Headers', 'platform']) {
  const open = { ...base, ...(setting === undefined ? {} : { GRADHARBOUR_ACCOUNT_SIGN_IN: setting }) };
  const session = await request('/api/session', { headers: owner, useEnv: open });
  assert.equal(session.status, 200);
  assert.equal((await session.json()).user, null, 'forged owner headers sign nobody in when the setting is ' + JSON.stringify(setting));
  assert.equal((await request('/api/staff/launch', { headers: owner, useEnv: open })).status, 401, 'no staff access through headers: ' + JSON.stringify(setting));
  for (const path of ['/api/progress', '/api/me/details']) {
    assert.equal((await request(path, { headers: owner, useEnv: open })).status, 401, 'no customer access through headers: ' + path + ' ' + JSON.stringify(setting));
  }
}
// Google mode ignores the headers too.
assert.equal((await (await request('/api/session', { headers: owner, useEnv: { ...base, GRADHARBOUR_ACCOUNT_SIGN_IN: 'google',
  GRADHARBOUR_ACCOUNT_ORIGIN: origin } })).json()).user, null, 'Google mode never reads the headers');
// The explicit test mode still works, so local development and the checks keep their sign-in.
const signedIn = (await call('/api/session', { headers: owner })).user;
assert.equal(signedIn.email, 'owner@example.com');
assert.equal(signedIn.isOwner, true);
assert.equal((await request('/api/staff/launch', { headers: owner })).status, 200);
console.log('PASS 82: header sign-in fails closed');

// ---------- Item 83: deleting a customer removes everything held about them; the export includes it ----------
const stamp = new Date().toISOString();
const ins = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`)
  .run(...Object.values(row));
const people = {
  gone: { id: 'safety-gone', email: 'niamh.gone@example.com', name: 'Niamh Gone', typed: 'Niamh "Nia" Typed', phone: '+353 87 555 0101', wa: '353875550101',
    second: { email: 'eve.second@example.org', name: 'Eve Second', phone: '+353 87 555 0303', wa: '353875550303' } },
  kept: { id: 'safety-kept', email: 'cian.kept@example.com', name: 'Cian Kept', typed: 'Cian Typed', phone: '087 555 0202', wa: '353875550202',
    second: { email: 'finn.second@example.org', name: 'Finn Second', phone: '087 555 0404', wa: '353875550404' } },
};
const who = (person) => ({ 'oai-authenticated-user-id': person.id, 'oai-authenticated-user-email': person.email });
for (const person of Object.values(people)) {
  const p = person.id;
  await call('/api/account', { method: 'POST', headers: who(person) });
  ins('candidate_profiles', { candidate_id: p, name: person.name, location: 'Dublin', education_level: 'Masters', target_roles: 'Analyst', skills: 'SQL',
    employment_preferences: 'Full time', updated_at: stamp });
  ins('matches', { id: p + '-m', candidate_id: p, company: 'Example Ltd', role: 'Analyst', location: 'Dublin', url: 'https://jobs.example.com/' + p, notes: '', created_at: stamp });
  ins('delegated_work', { id: p + '-w', candidate_id: p, vacancy_key: p + '-v', vacancy_json: '{"company":"Example Ltd","role":"Analyst"}', state: 'matched', reason: '',
    permission_revision: 1, next_at: stamp });
  ins('recruiter_message_claims', { candidate_id: p, message_id: p + '-msg', work_id: p + '-w' });
  ins('vacancy_send_claims', { candidate_id: p, identity_key: p + '-id', work_id: p + '-w' });
  ins('customer_setups', { id: p + '-s', candidate_id: p, revision: 1, action: 'account', channel: 'email', note: 'Set up on request', staff_email: 'owner@example.com', created_at: stamp });
  ins('applydesk_queue', { match_id: p + '-m', candidate_id: p, state: 'needs-person', reason: 'captcha', note: 'Staff-only note', state_at: stamp, updated_at: stamp });
  ins('applydesk_autopilot', { candidate_id: p, running: 0, updated_by: 'owner@example.com', updated_at: stamp });
  ins('applydesk_runs', { id: p + '-r', candidate_id: p, agent: 'desk', started_at: stamp, finished_at: stamp });
  ins('applydesk_portal_accounts', { id: p + '-v', candidate_id: p, host: 'www.linkedin.com', site: 'linkedin', login_email: person.email, secret_enc: 'iv.sealed-secret',
    created_by: 'owner@example.com', created_at: stamp, updated_by: 'owner@example.com', updated_at: stamp });
  ins('applydesk_collect_links', { id: p + '-l', candidate_id: p, site: 'indeed', host: 'indeed.com', token_hash: (p === 'safety-gone' ? 'h' : 'k').repeat(64), created_by: 'owner@example.com',
    created_at: stamp, expires_at: stamp });
  ins('applydesk_cloud_sessions', { id: p + '-c', match_id: p + '-m', candidate_id: p, context_id: 'ctx-' + p, state: 'done', started_by: 'owner@example.com',
    proof_key: 'applydesk-proof/' + p + '.png', last_activity_at: stamp, created_at: stamp, updated_at: stamp, closed_at: stamp });
  files.set('applydesk-proof/' + p + '.png', new Uint8Array([1]));
  // Before they were a customer: a website message, a fit check, a free call, a WhatsApp chat and an email to support@.
  ins('public_enquiries', { id: p + '-e', reply_email: person.email, message: 'Hello from ' + person.name, created_at: stamp, customer_name: person.name });
  ins('funnel_leads', { id: p + '-f', enquiry_id: p + '-e', name: person.name, email: person.email, phone: person.phone, country: 'IE', visa_type: 'stamp1g',
    target_role: 'Analyst', blocker: 'other', recommended_service: 'cv', score: 50, consent_version: '1', created_at: stamp, updated_at: stamp });
  ins('intro_calls', { id: p + '-call', lead_id: p + '-f', name: person.name, email: person.email.toUpperCase(), phone: person.phone, starts_at: p === 'safety-gone' ? '2026-12-01T10:00:00.000Z' : '2026-12-01T11:00:00.000Z', created_at: stamp });
  ins('inbound_mail', { id: p + '-in', from_address: person.email, subject: 'Question', body: 'Is my CV ready?', received_at: stamp });
  ins('wa_chats', { id: p + '-wa', wa_id: person.wa, name: person.name, created_at: stamp, updated_at: stamp });
  ins('wa_messages', { id: p + '-wam', chat_id: p + '-wa', direction: 'in', author: person.wa, body: 'Hi, this is ' + person.name, created_at: stamp });
  ins('crm_people', { id: p + '-crm', email: person.email, first_name: person.name.split(' ')[0], phone: person.phone, source: 'website', created_by: 'system',
    created_at: stamp, updated_by: 'system', updated_at: stamp });
  ins('crm_jobs', { id: p + '-job', kind: 'mail', topic: 'booking-reminder', ref_id: p + '-call', recipient: person.email, dedupe: 'reminder:' + p, not_before: stamp, created_at: stamp });
  ins('staff_tasks', { id: p + '-t', title: 'Call ' + person.name, notes: person.name + ' asked about Example Ltd', contact_email: person.email, created_by: 'owner@example.com',
    created_at: stamp, updated_at: stamp });
  // An Apply Desk task from before they saved a profile: it names them as the team's set-up did (QA 23 Dec 2026, B12).
  ins('onboarding_drafts', { candidate_id: p, cv_id: '', profile_json: JSON.stringify({ name: person.typed }), updated_at: stamp });
  ins('staff_tasks', { id: p + '-t2', title: 'Apply Desk run failing for ' + person.typed, notes: person.typed + ' needs a person for the Analyst role', created_by: 'applydesk', created_at: stamp, updated_at: stamp });
  ins('staff_task_comments', { id: p + '-tc', task_id: p + '-t2', author_email: 'owner@example.com', body: 'Called ' + person.typed, created_at: stamp });
  // The team names them in more places (QA 23 Dec 2026): a checklist, a project, a deal and a note on it, an email typed in capitals, and
  // the name from Contacts or a website form, which "Follow up with" and "Next step with" write into a new task.
  const first = person.name.split(' ')[0];
  sql.prepare("UPDATE crm_people SET last_name = 'Contact' WHERE id = ?").run(p + '-crm');
  sql.prepare('UPDATE funnel_leads SET name = ? WHERE id = ?').run(first + ' Formname', p + '-f');
  ins('staff_tasks', { id: p + '-t3', title: 'Follow up with ' + first + ' Contact', notes: 'Next step with ' + first + ' Formname. ' + person.email.toUpperCase() + ' wrote.',
    checklist: JSON.stringify([{ text: 'Ring ' + person.typed + ' today', done: true }, { text: 'Send the "Analyst" list', done: false }]), created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  ins('staff_projects', { id: p + '-pr', name: 'Plan for ' + person.typed, description: 'Start with ' + person.name, created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  ins('crm_deals', { id: p + '-d', name: person.name + ', Application Support', person_id: p + '-crm', created_by: 'owner@example.com', created_at: stamp, updated_by: 'owner@example.com', updated_at: stamp });
  ins('crm_activities', { id: p + '-da', kind: 'note', body: person.name + ' wants to start in January', deal_id: p + '-d', occurred_at: stamp, created_by: 'owner@example.com', created_at: stamp });
  ins('automation_state', { key: 'details-tick:' + p + ':linkedin', value: '1', updated_at: stamp });
  // Once they wrote from another address, with another number, and the team merged that contact into theirs (24 Dec 2026).
  const { email: other, name: otherName, phone: otherPhone, wa: otherWa } = person.second;
  for (const email of [person.email, other]) ins('early_access_signups', { email, created_at: stamp, consent_version: '1' });
  ins('crm_people', { id: p + '-crm2', email: other, first_name: otherName.split(' ')[0], last_name: otherName.split(' ')[1], phone: otherPhone, merged_into: p + '-crm', source: 'website',
    created_by: 'system', created_at: stamp, updated_by: 'system', updated_at: stamp });
  ins('public_enquiries', { id: p + '-e2', reply_email: other, message: 'Hello from ' + otherName, created_at: stamp, customer_name: otherName });
  ins('funnel_leads', { id: p + '-f2', enquiry_id: p + '-e2', name: otherName, email: other, phone: otherPhone, country: 'IE', visa_type: 'stamp1g',
    target_role: 'Analyst', blocker: 'other', recommended_service: 'cv', score: 50, consent_version: '1', created_at: stamp, updated_at: stamp });
  ins('intro_calls', { id: p + '-call2', lead_id: p + '-f2', name: otherName, email: other, phone: otherPhone, starts_at: p === 'safety-gone' ? '2026-12-02T10:00:00.000Z' : '2026-12-02T11:00:00.000Z', created_at: stamp });
  ins('inbound_mail', { id: p + '-in2', from_address: other, subject: 'Question', body: 'Is there news?', received_at: stamp });
  ins('wa_chats', { id: p + '-wa2', wa_id: otherWa, name: otherName, created_at: stamp, updated_at: stamp });
  ins('wa_messages', { id: p + '-wam2', chat_id: p + '-wa2', direction: 'in', author: otherWa, body: 'Hi, this is ' + otherName, created_at: stamp });
  ins('crm_jobs', { id: p + '-job2', kind: 'mail', topic: 'booking-reminder', ref_id: p + '-call2', recipient: other, dedupe: 'reminder2:' + p, not_before: stamp, created_at: stamp });
  ins('staff_tasks', { id: p + '-t4', title: 'Reply to ' + otherName, notes: other + ' asked twice', contact_email: other, created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
}
// An address that was merged in the same way and then opened an account of its own is somebody the deletion leaves alone.
const own = { id: 'safety-own', email: 'orla.own@example.com' };
await call('/api/account', { method: 'POST', headers: who(own) });
ins('crm_people', { id: 'own-crm', email: own.email, first_name: 'Orla', merged_into: people.gone.id + '-crm', source: 'website', created_by: 'system', created_at: stamp, updated_by: 'system', updated_at: stamp });
ins('public_enquiries', { id: 'own-e', reply_email: own.email, message: 'Hello from Orla', created_at: stamp, customer_name: 'Orla Own' });

// The export: everything held about the person, without secrets (vault password, link tokens) or staff-only notes.
const exported = await call('/api/application-service/export', { headers: who(people.gone) });
const text = JSON.stringify(exported);
for (const key of ['jobAccounts', 'collectLinks', 'roleSteps', 'applicationSupport', 'applicationSessions', 'workRuns', 'setups', 'inboundMail', 'contactRecord',
  'activity', 'checklist', 'cvs', 'statusEvents', 'emails']) assert(key in exported, 'export has ' + key);
assert.equal(exported.jobAccounts.length, 1);
assert.equal(exported.jobAccounts[0].host, 'www.linkedin.com');
assert.equal(exported.roleSteps[0].state, 'needs-person');
assert.equal(exported.applicationSessions[0].proofScreenshot, true);
// A chat is only known by its number, and anybody can type any number on the website: with the number of somebody else on a fit check their
// messages stood in this file (24 Dec 2026). The team adds a chat by hand when a customer asks for it.
assert(!('whatsapp' in exported) && !text.includes('Hi, this is Niamh'), 'no WhatsApp messages in a file that everybody makes for themselves');
assert.equal(exported.inboundMail.length, 1);
assert.equal(exported.contactRecord.length, 1);
assert.equal(exported.forms.introCalls.length, 1, 'a call booked with the email in another case is theirs too');
assert(!text.includes('sealed-secret'), 'no vault password in the export');
assert(!text.includes('h'.repeat(64)), 'no link token in the export');
assert(!text.includes('Staff-only note'), 'no staff-only notes');
assert(!text.includes('cian.kept@example.com') && !text.includes('Cian Kept'), 'nothing about another person');

// Request, then the owner completes the deletion.
await call('/api/application-service/deletion', { method: 'POST', headers: who(people.gone), data: { confirm: true } }, 202);
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: people.gone.id } });
const leftFor = (person) => {
  const p = person.id;
  const email = person.email;
  return {
    candidates: count('SELECT COUNT(*) AS n FROM candidates WHERE id = ?', p),
    claims: count('SELECT COUNT(*) AS n FROM recruiter_message_claims WHERE candidate_id = ?', p) + count('SELECT COUNT(*) AS n FROM vacancy_send_claims WHERE candidate_id = ?', p),
    setups: count('SELECT COUNT(*) AS n FROM customer_setups WHERE candidate_id = ?', p),
    applyDesk: count(`SELECT (SELECT COUNT(*) FROM applydesk_queue WHERE candidate_id = ?1) + (SELECT COUNT(*) FROM applydesk_portal_accounts WHERE candidate_id = ?1)
      + (SELECT COUNT(*) FROM applydesk_collect_links WHERE candidate_id = ?1) + (SELECT COUNT(*) FROM applydesk_cloud_sessions WHERE candidate_id = ?1) AS n`.replace(/\?1/g, '?'), p, p, p, p),
    enquiries: count('SELECT COUNT(*) AS n FROM public_enquiries WHERE lower(reply_email) = ?', email),
    leads: count('SELECT COUNT(*) AS n FROM funnel_leads WHERE lower(email) = ?', email),
    calls: count('SELECT COUNT(*) AS n FROM intro_calls WHERE lower(email) = ?', email),
    inbound: count('SELECT COUNT(*) AS n FROM inbound_mail WHERE lower(from_address) = ?', email),
    whatsapp: count('SELECT COUNT(*) AS n FROM wa_chats WHERE wa_id = ?', person.wa) + count('SELECT COUNT(*) AS n FROM wa_messages WHERE author = ?', person.wa),
    contacts: count('SELECT COUNT(*) AS n FROM crm_people WHERE lower(email) = ?', email),
    signUps: count('SELECT COUNT(*) AS n FROM early_access_signups WHERE email IN (?, ?)', email, person.second.email),
    mailJobs: count('SELECT COUNT(*) AS n FROM crm_jobs WHERE recipient = ?', email),
    taskMentions: count('SELECT COUNT(*) AS n FROM staff_tasks WHERE contact_email = ? OR instr(title, ?) > 0 OR instr(notes, ?) > 0', email, person.name, person.name),
    typedMentions: count(`SELECT (SELECT COUNT(*) FROM staff_tasks WHERE instr(title, ?1) > 0 OR instr(notes, ?1) > 0) + (SELECT COUNT(*) FROM staff_task_comments
      WHERE instr(body, ?1) > 0) AS n`.replace(/\?1/g, '?'), person.typed, person.typed, person.typed),
    markers: count("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE '%' || ? || '%'", p),
    proof: files.has('applydesk-proof/' + p + '.png') ? 1 : 0,
  };
};
for (const [what, n] of Object.entries(leftFor(people.gone))) assert.equal(n, 0, 'deleted customer: no ' + what + ' left');
for (const [what, n] of Object.entries(leftFor(people.kept))) assert(n > 0, 'other customer keeps their ' + what);
assert.equal(count('SELECT COUNT(*) AS n FROM staff_tasks WHERE id = ?', people.gone.id + '-t'), 1, 'the team task stays, without the person in it');
// Every column of every table, so a new place that names people is found here too.
const named = (text) => rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").flatMap(({ name: table }) => rows(`PRAGMA table_info("${table}")`)
  .filter(({ name: column }) => count(`SELECT COUNT(*) AS n FROM "${table}" WHERE instr(lower("${column}"), lower(?)) > 0`, text)).map(({ name: column }) => table + '.' + column));
const { second } = people.gone;
for (const text of ['Niamh', people.gone.email, people.gone.phone, people.gone.wa, 'Eve ', second.email, second.phone, second.wa]) assert.deepEqual(named(text), [], 'nothing holds ' + text);
assert(named('Cian').length > 10 && named(people.kept.email).length > 5, 'the other customer is still there');
assert(named('Finn ').length > 5 && named(people.kept.second.email).length > 5, 'and so is what they sent from another address');
assert.deepEqual(rows('SELECT title, notes, contact_email AS contact FROM staff_tasks WHERE id = ?', people.gone.id + '-t4').map((row) => ({ ...row })),
  [{ title: 'Reply to a deleted customer', notes: 'a deleted customer asked twice', contact: null }]);
// An import or the scraper feed does not bring back either address.
const hashed = async (text) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex');
for (const email of [people.gone.email, second.email]) assert.equal(count('SELECT COUNT(*) AS n FROM crm_suppressions WHERE email_hash = ?', await hashed(email)), 1, email + ' is not added again');
assert.deepEqual([count('SELECT COUNT(*) AS n FROM candidates WHERE id = ?', own.id), count("SELECT COUNT(*) AS n FROM public_enquiries WHERE id = 'own-e'")], [1, 1], 'an account of its own stays');
const task = rows('SELECT title, notes, checklist FROM staff_tasks WHERE id = ?', people.gone.id + '-t3')[0];
assert.deepEqual([task.title, task.notes, JSON.parse(task.checklist)], ['Follow up with a deleted customer', 'Next step with a deleted customer. a deleted customer wrote.',
  [{ text: 'Ring a deleted customer today', done: true }, { text: 'Send the "Analyst" list', done: false }]]);
assert.equal(rows('SELECT name FROM crm_deals WHERE id = ?', people.gone.id + '-d')[0].name, 'a deleted customer, Application Support');

// A customer with a short name (QA 23 Dec 2026). "Ana" is in "Analyst", and ana@example.com in joana@example.com: only the person goes out
// of a text. "a deleted customer" is longer than "Ana", so a text at the limit of its column is cut: one full title stopped the deletion.
{
  const ana = { id: 'safety-ana', email: 'ana@example.com' };
  await call('/api/account', { method: 'POST', headers: who(ana) });
  ins('candidate_profiles', { candidate_id: ana.id, name: 'Ana', location: '', education_level: '', target_roles: '', skills: '', employment_preferences: '', updated_at: stamp });
  const full = (most) => 'Ana, the Analyst. '.repeat(most).slice(0, most);
  const list = Array.from({ length: 24 }, (_, index) => ({ text: 'Ana ' + '"'.repeat(150), done: index % 2 === 0 }));
  ins('staff_tasks', { id: 'ana-1', title: 'Send the Analyst list to Ana.', notes: 'Not joana@example.com, but ana@example.com.', created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  ins('staff_tasks', { id: 'ana-2', contact_email: ana.email, title: full(160), notes: full(4000), checklist: JSON.stringify(list), created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  ins('staff_tasks', { id: 'ana-6', contact_email: ana.email, title: 'Ana ' + '\u{1F44D}'.repeat(78), created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  ins('staff_task_comments', { id: 'ana-3', task_id: 'ana-2', author_email: 'owner@example.com', body: full(2000), created_at: stamp });
  ins('staff_projects', { id: 'ana-4', name: full(80), description: (ana.email + ' ' + full(2000)).slice(0, 2000), created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  // The activity log keeps its words as well: for a customer called Mat, "Match added" became "a deleted customerch added".
  ins('staff_activity', { actor_id: 'owner', actor_email: 'owner@example.com', action: 'Analyst role added for Ana', subject_id: 'ana-5', occurred_at: stamp, candidate_id: ana.id });
  await call('/api/application-service/deletion', { method: 'POST', headers: who(ana), data: { confirm: true } }, 202);
  // One name alone may mean somebody else, so it is only taken out of texts about her. The owner reads that it may still stand somewhere.
  assert.deepEqual((await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: ana.id } })).stays, ['name']);
  assert.deepEqual({ ...rows("SELECT title, notes FROM staff_tasks WHERE id = 'ana-1'")[0] },
    { title: 'Send the Analyst list to a deleted customer.', notes: 'Not joana@example.com, but a deleted customer.' });
  assert.equal(rows("SELECT action FROM staff_activity WHERE subject_id = 'ana-5'")[0].action, 'Analyst role added for a deleted customer');
  const long = rows("SELECT title, notes, checklist FROM staff_tasks WHERE id = 'ana-2'")[0];
  for (const [text, most] of [[long.title, 160], [long.notes, 4000], [rows("SELECT body FROM staff_task_comments WHERE id = 'ana-3'")[0].body, 2000]]) {
    assert(text.startsWith('a deleted customer, the Analyst. a deleted customer, the Analyst. ') && text.length === most && !/Ana\b/.test(text), text.slice(0, 80));
  }
  assert.equal(rows("SELECT title FROM staff_tasks WHERE id = 'ana-6'")[0].title, 'a deleted customer ' + '\u{1F44D}'.repeat(70), 'no text ends in half an emoji');
  const items = JSON.parse(long.checklist);
  assert.deepEqual([items.length, items.every((item, index) => /^a deleted customer "{50,}$/.test(item.text) && item.done === (index % 2 === 0))], [24, true], 'no step of the checklist is lost');
}
// What belongs to somebody else stays (review of 24 Dec 2026).
{
  const customer = async (id, name) => {
    const person = { id: 'safety-' + id, email: id + '@example.net' };
    await call('/api/account', { method: 'POST', headers: who(person) });
    ins('candidate_profiles', { candidate_id: person.id, name, location: '', education_level: '', target_roles: '', skills: '', employment_preferences: '', updated_at: stamp });
    return person;
  };
  const contact = (id, email, name, more = {}) => ins('crm_people', { id, email, first_name: name.split(' ')[0], last_name: name.split(' ').slice(1).join(' '), source: 'website', created_by: 'system',
    created_at: stamp, updated_by: 'system', updated_at: stamp, ...more });
  const task = (id, title, notes, email = null) => ins('staff_tasks', { id, title, notes, contact_email: email, created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  const words = (id) => Object.values(rows('SELECT title, notes FROM staff_tasks WHERE id = ?', id)[0]);
  const chat = (id, wa) => { ins('wa_chats', { id, wa_id: wa, name: 'Somebody', created_at: stamp, updated_at: stamp }); ins('wa_messages', { id: id + '-1', chat_id: id, direction: 'in', author: wa, body: 'Hi', created_at: stamp }); };
  const chats = (...ids) => ids.map((id) => count('SELECT COUNT(*) AS n FROM wa_messages WHERE chat_id = ?', id));
  const ask = (person) => call('/api/application-service/deletion', { method: 'POST', headers: who(person), data: { confirm: true } }, 202);
  // Whoever had a service is a customer, and an owner answers their request. Everybody else's account goes by itself (accounts.mjs).
  const hadService = (person) => ins('customer_services', { id: person.id + '-service', candidate_id: person.id, service: 'application-support', purchased_on: '2026-01-01',
    expires_on: '2026-02-01', granted_by: 'owner@example.com', granted_at: stamp, updated_by: 'owner@example.com', updated_at: stamp });
  const remove = async (person) => { await ask(person); return call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: person.id } }); };
  const details = (table, person, form) => ins(table, { candidate_id: person.id, cv_id: '', profile_json: JSON.stringify(form), updated_at: stamp, ...(table === 'application_permissions' ? { mode: 'active', revision: 1 } : {}) });
  const call1 = (id, email, name, phone, more = {}) => ins('intro_calls', { id, name, email, phone, starts_at: '2026-01-' + String(10 + count('SELECT COUNT(*) AS n FROM intro_calls')).padStart(2, '0') + 'T10:00:00.000Z', created_at: stamp, ...more });

  // Names: another customer with the same name, a longer name with this one inside, and a first name that is an ordinary word.
  const rahul = await customer('rahul.one', 'Rahul Sharma');
  const sameName = await customer('rahul.two', 'Rahul Sharma');
  task('name-1', 'Call Rahul Sharma', 'Rahul Sharma wants a call', rahul.email);
  task('name-2', 'Call Rahul Sharma', 'He starts in May', sameName.email);
  task('name-3', 'Rahul Sharma asked twice', 'Which of the two?');
  assert.deepEqual(await remove(rahul), { removed: true, pendingFiles: 0, stays: [], textsLeft: 2 }, 'the owner reads that two texts still hold this name');
  assert.deepEqual([words('name-1'), words('name-2'), words('name-3')], [['Call a deleted customer', 'a deleted customer wants a call'],
    ['Call Rahul Sharma', 'He starts in May'], ['Rahul Sharma asked twice', 'Which of the two?']]);
  const ann = await customer('ann.short', 'Ann Kelly');
  const maryAnn = await customer('ann.long', 'Mary Ann Kelly');
  task('name-4', 'Next step with Mary Ann Kelly', 'Ann Kelly knows her. ANN KELLY-BYRNE is somebody else.', maryAnn.email);
  contact('byrne', 'byrne@example.net', 'Ann Kelly-Byrne');
  await remove(ann);
  assert.deepEqual(words('name-4'), ['Next step with Mary Ann Kelly', 'a deleted customer knows her. ANN KELLY-BYRNE is somebody else.']);
  const may = await customer('may.only', 'May');
  task('name-5', 'Call Mary on 5 May', 'May is a good month', maryAnn.email);
  task('name-6', 'May called', 'She may start in January', may.email);
  await remove(may);
  assert.deepEqual([words('name-5'), words('name-6')], [['Call Mary on 5 May', 'May is a good month'], ['a deleted customer called', 'She may start in January']]);

  // WhatsApp: a family shares one number, and an old contact of the customer carries the number of somebody else.
  const ada = await customer('ada.family', 'Ada Family');
  const ben = await customer('ben.family', 'Ben Family');
  contact('ada-c', ada.email, 'Ada Family', { phone: '+353 87 555 0808', candidate_id: ada.id });
  contact('ada-old', 'ada.old@example.net', 'Ada Family', { phone: '+353 87 555 0909', merged_into: 'ada-c' });
  contact('ben-c', ben.email, 'Ben Family', { phone: '087 555 0808', candidate_id: ben.id });
  contact('ben-friend', 'ben.friend@example.net', 'Ben Friend', { phone: '0875550909' });
  contact('ada-own', 'ada.third@example.net', 'Ada Family', { phone: '+353 87 555 0707', merged_into: 'ada-c' });
  chat('family-1', '353875550808'); chat('family-2', '353875550909'); chat('family-3', '353875550707');
  // Each place where somebody else can have given the number, on its own: the details form or its draft, a fit check, a booking, and a
  // booking on another customer's account.
  const others = { form: await customer('form.kept', 'Form Kept'), draft: await customer('draft.kept', 'Draft Kept') };
  details('application_permissions', others.form, { name: 'Form Kept', phone: '087 555 0811' });
  details('onboarding_drafts', others.draft, { name: 'Draft Kept', phone: '87-555-0812' });
  ins('funnel_leads', { id: 'kept-f', name: 'Lead Kept', email: 'lead.kept@example.net', phone: '(087) 5550813', country: 'IE', visa_type: 'stamp1g', target_role: 'Analyst', blocker: 'other',
    recommended_service: 'cv', score: 50, consent_version: '1', created_at: stamp, updated_at: stamp });
  call1('kept-call', 'call.kept@example.net', 'Call Kept', '+353 87 555 0814');
  call1('kept-call2', ada.email, 'Ben Family', '+353 87 555 0815', { candidate_id: ben.id });
  for (const last of [11, 12, 13, 14, 15]) {
    contact('ada-' + last, 'ada.' + last + '@example.net', 'Ada Family', { phone: '+353 87 555 08' + last, merged_into: 'ada-c' });
    chat('place-' + last, '3538755508' + last);
  }
  assert.deepEqual((await remove(ada)).stays, ['chat'], 'the owner reads that a chat stays');
  assert.deepEqual(chats('family-1', 'family-2', 'family-3'), [1, 1, 0], 'only the chat of a number that nobody else gave goes');
  assert.deepEqual(chats('place-11', 'place-12', 'place-13', 'place-14', 'place-15'), [1, 1, 1, 1, 1]);

  // Contacts: somebody who was merged with a customer and has an account of their own is a contact of their own again, also when the
  // shared record carries the other one's account.
  const hugo = await customer('hugo.home', 'Hugo Home');
  const wendy = await customer('wendy.home', 'Wendy Home');
  contact('hugo-c', hugo.email, 'Hugo Home', { candidate_id: hugo.id });
  contact('wendy-c', wendy.email, 'Wendy Home', { merged_into: 'hugo-c', do_not_contact: 1, dnc_at: stamp });
  const bea = await customer('bea.pair', 'Bea Pair');
  const amy = await customer('amy.pair', 'Amy Pair');
  contact('amy-c', amy.email, 'Amy Pair', { candidate_id: bea.id });
  contact('amy-old', 'amy.old@example.net', 'Amy Pair', { merged_into: 'amy-c' });
  contact('bea-c', bea.email, 'Bea Pair', { merged_into: 'amy-c' });
  ins('crm_activities', { id: 'amy-note', kind: 'note', body: 'Amy Pair wants a call after six. Bea Pair too.', person_id: 'amy-c', occurred_at: stamp, created_by: 'owner@example.com', created_at: stamp });
  await remove(hugo); await remove(bea);
  assert.deepEqual(rows("SELECT id, candidate_id, merged_into, do_not_contact FROM crm_people WHERE id IN ('hugo-c', 'wendy-c', 'amy-c', 'amy-old', 'bea-c') ORDER BY id").map((row) => Object.values(row)),
    [['amy-c', amy.id, null, 0], ['amy-old', null, 'amy-c', 0], ['wendy-c', wendy.id, null, 1]]);
  assert.equal(rows("SELECT body FROM crm_activities WHERE id = 'amy-note'")[0].body, 'Amy Pair wants a call after six. a deleted customer too.');

  // The owner reads before the deletion which other addresses go with the account. A merge into the older record counts as well.
  const jane = await customer('jane.new', 'Jane New');
  contact('jane-c', 'jane.older@example.net', 'Jane Older', { candidate_id: jane.id });
  contact('jane-new', jane.email, 'Jane New', { merged_into: 'jane-c' });
  contact('jane-work', 'jane.work@example.net', '', { merged_into: 'jane-c' });
  ins('public_enquiries', { id: 'jane-e', reply_email: 'jane.older@example.net', message: 'Hello', created_at: stamp, customer_name: 'Jane Older' });
  hadService(jane);
  await ask(jane);
  const waiting = (await call('/api/staff/application-service', { headers: owner })).deletions.find((item) => item.id === jane.id);
  assert.deepEqual(waiting.also, [{ email: 'jane.older@example.net', name: 'Jane Older' }, { email: 'jane.work@example.net', name: '' }]);
  await remove(jane);
  assert.deepEqual([count("SELECT COUNT(*) AS n FROM public_enquiries WHERE id = 'jane-e'"), count("SELECT COUNT(*) AS n FROM crm_people WHERE id LIKE 'jane-%'")], [0, 0]);
  for (const email of [jane.email, 'jane.older@example.net', 'jane.work@example.net']) assert.equal(count('SELECT COUNT(*) AS n FROM crm_suppressions WHERE email_hash = ?', await hashed(email)), 1, email);

  // All of theirs goes, however it was written: numbers with "(0)", without the first 0, from the UK or without a country code, from My
  // details, a booking or a merged record, and a name in other capitals or without a last name in a text that is about them.
  const orla = await customer('orla.all', 'Órla Ní Bhriain');
  contact('orla-c', orla.email, 'Órla Ní Bhriain', { candidate_id: orla.id, phone: '87 555 1101' });
  contact('orla-two', 'orla.two@example.net', '', { merged_into: 'orla-c', phone: '07911 123 456' });
  details('application_permissions', orla, { name: 'Órla Ní Bhriain', phone: '+353 (0)87 555 1102' });
  call1('orla-call', 'orla.two@example.net', 'Orla Booked', '98765 43210');
  ins('public_enquiries', { id: 'orla-e', reply_email: 'orla.two@example.net', message: 'Hi', created_at: stamp, customer_name: 'Zofia' });
  chat('orla-1', '353875551101'); chat('orla-2', '447911123456'); chat('orla-3', '919876543210'); chat('orla-4', '353875551102');
  // She sent STOP from one of the numbers: the bare number stays, so that nobody writes to it again (dist/privacy.html).
  sql.exec("UPDATE wa_chats SET opted_out = 1, state = 'closed', assigned_to = 'owner@example.com', handoff_reason = 'Órla asked for a person', handoff_at = created_at, last_in_at = created_at WHERE id = 'orla-4'");
  task('orla-5', 'Reply to Zofia', 'Zofia rang twice. ÓRLA NÍ BHRIAIN, órla  ní bhriain. Zofia’s CV.', orla.email);
  ins('staff_tasks', { id: 'orla-6', title: 'Reply to Zofia', enquiry_id: 'orla-e', created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  task('orla-7', 'Ask Orla Booked', 'ÓRLA NÍ BHRIAIN is away', maryAnn.email);
  task('orla-8', 'Reply to Zofia', 'Another Zofia', maryAnn.email);
  assert.deepEqual(await remove(orla), { removed: true, pendingFiles: 0, stays: [], textsLeft: 0 });
  assert.deepEqual([chats('orla-1', 'orla-2', 'orla-3', 'orla-4'), count("SELECT COUNT(*) AS n FROM wa_chats WHERE id LIKE 'orla-%'")], [[0, 0, 0, 0], 1]);
  assert.deepEqual(Object.values(rows("SELECT wa_id, name, opted_out, assigned_to, handoff_reason, handoff_at, last_in_at FROM wa_chats WHERE id = 'orla-4'")[0]), ['353875551102', '', 1, null, '', null, null]);
  assert.deepEqual(['orla-5', 'orla-6', 'orla-7', 'orla-8'].map(words), [
    ['Reply to a deleted customer', 'a deleted customer rang twice. a deleted customer, a deleted customer. a deleted customer’s CV.'],
    ['Reply to a deleted customer', null], ['Ask a deleted customer', 'a deleted customer is away'], ['Reply to Zofia', 'Another Zofia']]);
  assert.equal(rows("SELECT contact_email FROM staff_tasks WHERE id = 'orla-8'")[0].contact_email, maryAnn.email, 'the task of somebody else keeps its person');

  // An account that the team opened to try something: its name is an ordinary phrase, or its address is the company's own.
  const trial = await customer('trial.account', 'Test Account');
  task('trial-1', 'Check the test account flow', 'Test Account is ours');
  assert.equal((await remove(trial)).textsLeft, 1, 'a name in small letters may be ordinary words: it stays, and the owner reads that it does');
  assert.deepEqual(words('trial-1'), ['Check the test account flow', 'a deleted customer is ours']);
  const desk = { id: 'safety-desk', email: 'support@gradharbour.com' };
  await call('/api/account', { method: 'POST', headers: who(desk) });
  task('desk-1', 'Tell Mary Ann Kelly to write to support@gradharbour.com', 'Not to me', maryAnn.email);
  task('desk-2', 'Look at the mailbox', null, desk.email);
  ins('public_enquiries', { id: 'desk-e', reply_email: desk.email, message: 'A trial', created_at: stamp, customer_name: 'Desk Trial' });
  ins('inbound_mail', { id: 'desk-in', from_address: desk.email, subject: 'Fwd: Mary Ann', body: 'She asks for a call', received_at: stamp });
  await remove(desk);
  assert.deepEqual([words('desk-1'), rows("SELECT contact_email FROM staff_tasks WHERE id = 'desk-2'")[0].contact_email, count("SELECT COUNT(*) AS n FROM inbound_mail WHERE id = 'desk-in'"),
    count("SELECT COUNT(*) AS n FROM public_enquiries WHERE id = 'desk-e'")], [['Tell Mary Ann Kelly to write to support@gradharbour.com', 'Not to me'], desk.email, 1, 0]);

  // What stayed behind until 24 Dec 2026: the address they typed before they were signed in, in the activity log; an email that a missed call
  // left ready to send; what came from the job mailbox they connected; and their entry in Hiring contacts.
  const rosa = await customer('rosa.rest', 'Rosa Rest');
  const mailbox = (person, address) => ins('job_mailboxes', { candidate_id: person.id, address, encrypted_token: 'x', connected_at: stamp, disconnected_at: stamp });
  mailbox(rosa, 'Rosa.Jobs@example.net');
  const logged = (kind, email, action, person = null) => ins('staff_activity', { actor_kind: kind, actor_id: kind === 'visitor' ? 'visitor' : email, actor_email: email, action, subject_id: person?.id ?? 'x', candidate_id: person?.id ?? null, occurred_at: stamp });
  logged('visitor', 'ROSA.REST@example.net', 'Wrong password entered', rosa);
  logged('visitor', rosa.email, 'Password reset code emailed');
  logged('staff', 'mate@example.com', 'Viewed a customer', rosa);
  const ready = (id, email) => ins('mail_drafts', { id, source_key: id, kind: 'intro-call-no-show', to_email: email, subject: 'We missed you today', body: 'Hi', created_at: stamp });
  ready('rosa-d1', 'Rosa.Rest@example.net'); ready('rosa-d2', 'rosa.jobs@example.net'); ready('other-d', maryAnn.email);
  ins('public_enquiries', { id: 'rosa-e', reply_email: 'rosa.jobs@example.net', message: 'Rosa here', created_at: stamp, customer_name: 'Rosa Rest' });
  contact('rosa-c', 'rosa.jobs@example.net', 'Rosa Rest');
  task('rest-1', 'Reply to Rosa Rest', 'rosa.jobs@example.net wrote', 'rosa.jobs@example.net');
  ins('hiring_contacts', { id: 'rosa-h', email: 'Rosa.Rest@example.net', full_name: 'Rosa Rest', company: 'Example', company_domain: 'example.net', kind: 'hr', verification: 'vendor', synced_by: 'x', created_at: stamp, updated_at: stamp });
  // A list saved in Contacts is the team's, and its search may find others too, so it is not changed: the owner reads that one holds this name.
  const list = (id, name, filter) => ins('crm_lists', { id, name, object: 'people', filter: JSON.stringify(filter), created_by: 'owner@example.com', created_at: stamp, updated_at: stamp });
  list('l-1', 'Follow up', { q: 'RÓSA REST acme' }); list('l-2', 'Leads in May', { q: 'rest' });
  for (const name of ['Rosa Rest: employers', 'Rosa Restall', 'Leads in May']) ins('staff_activity', { actor_id: 'x', actor_email: 'mate@example.com', action: 'Saved a Contacts list', subject_id: name, occurred_at: stamp });
  hadService(rosa);
  await ask(rosa);
  assert.deepEqual((await call('/api/staff/application-service', { headers: owner })).deletions.find((item) => item.id === rosa.id).also, [{ email: 'rosa.jobs@example.net', name: 'Rosa Rest' }]);
  assert.deepEqual(await remove(rosa), { removed: true, pendingFiles: 0, stays: ['lists', 'list'], textsLeft: 0 });
  assert.deepEqual(rows("SELECT subject_id FROM staff_activity WHERE action = 'Saved a Contacts list' ORDER BY id").map((row) => row.subject_id), ['a deleted customer: employers', 'Rosa Restall', 'Leads in May'], 'the log loses the name, not a longer one');
  sql.exec("DELETE FROM crm_lists; DELETE FROM staff_activity WHERE action = 'Saved a Contacts list'");
  // A list is found by any name, however it is typed: SQL's lower() leaves Ö and Ł as they are, and a Mac may write ë as two characters.
  for (const [index, [name, saved, filter]] of [['\u00d6mer Kaya', '\u00d6mer Kaya referrals', { tag: 'vip' }], ['\u0141ukasz Nowak', 'To call', { q: '\u0141UKASZ NOWAK' }],
    ['Zo\u00eb N\u00ed Bhriain', 'Zoe\u0308 Ni Bhriain, Cork', { tag: 'vip' }], ['Bea Tagg', 'To call', { tag: 'friend of Bea Tagg' }]].entries()) {
    list('l-cap', saved, filter);
    assert.deepEqual((await remove(await customer('capital-' + index, name))).stays, ['lists'], name);
    sql.exec('DELETE FROM crm_lists');
  }
  assert.deepEqual(['Rosa', 'rosa.rest@', 'rosa.jobs@'].map(named), [['hiring_contact_optouts.email'], ['hiring_contact_optouts.email'], []], 'only the do-not-contact list keeps the address');
  assert.deepEqual(rows("SELECT action, actor_email FROM staff_activity WHERE action IN ('Wrong password entered', 'Password reset code emailed', 'Viewed a customer') ORDER BY action").map((row) => Object.values(row)),
    [['Password reset code emailed', 'deleted account'], ['Viewed a customer', 'mate@example.com'], ['Wrong password entered', 'deleted account']], 'the log keeps what happened, and who on the team did it');
  assert.equal(count("SELECT COUNT(*) AS n FROM mail_drafts WHERE id = 'other-d'"), 1);
  for (const email of [rosa.email, 'rosa.jobs@example.net']) assert.equal(count('SELECT COUNT(*) AS n FROM crm_suppressions WHERE email_hash = ?', await hashed(email)), 1, email);
  // The mailbox somebody connected can be the address of another customer. That one stays as it is.
  const tom = await customer('tom.rest', 'Tom Rest');
  mailbox(tom, maryAnn.email);
  ins('public_enquiries', { id: 'mary-e', reply_email: maryAnn.email, message: 'Hello from Mary', created_at: stamp, customer_name: 'Mary Ann Kelly' });
  await remove(tom);
  assert.deepEqual([count("SELECT COUNT(*) AS n FROM public_enquiries WHERE id = 'mary-e'"), count('SELECT COUNT(*) AS n FROM candidates WHERE id = ?', maryAnn.id)], [1, 1]);

  // Two people share an address, and one of them connected it as job mailbox. It stands in Contacts for the other one, who stays a customer:
  // as the address of the record itself, or merged into it. That record and all that came from the address stay (review of 24 Dec 2026).
  for (const way of ['own', 'merged']) {
    const eve = await customer('eve.' + way, 'Eve Kept'), sam = await customer('sam.' + way, 'Sam Rest'), home = way + '.home@example.net';
    contact('eve-' + way, way === 'own' ? home : eve.email, 'Eve Kept', { candidate_id: eve.id });
    if (way === 'merged') contact('home-merged', home, 'Eve Kept', { merged_into: 'eve-merged' });
    ins('public_enquiries', { id: 'home-' + way, reply_email: home, message: 'Eve here', created_at: stamp, customer_name: 'Eve Kept' });
    mailbox(sam, home);
    assert.deepEqual((await remove(sam)).stays, ['shared'], 'the owner reads that something from that address stays');
    assert.deepEqual([count("SELECT COUNT(*) AS n FROM crm_people WHERE id = ? AND candidate_id = ?", 'eve-' + way, eve.id), count('SELECT COUNT(*) AS n FROM public_enquiries WHERE id = ?', 'home-' + way),
      count('SELECT COUNT(*) AS n FROM crm_suppressions WHERE email_hash = ?', await hashed(home))], [1, 1, 0], way);
  }
  // Mail and drafts filed under a customer who stays are theirs, whatever address they came from. The owner reads that the address stays too.
  const una = await customer('una.gone', 'Una Gone'), kit = await customer('kit.kept', 'Kit Kept');
  mailbox(kit, 'kit.jobs@example.net');
  contact('una-c', una.email, 'Una Gone', { candidate_id: una.id }); contact('kit-old', 'kit.jobs@example.net', 'Kit Kept', { merged_into: 'una-c' });
  ins('inbound_mail', { id: 'kit-in', from_address: 'kit.jobs@example.net', subject: 'Help', body: 'Kit here', candidate_id: kit.id, received_at: stamp });
  ready('kit-d', 'kit.jobs@example.net'); sql.prepare("UPDATE mail_drafts SET candidate_id = ? WHERE id = 'kit-d'").run(kit.id);
  assert.deepEqual((await remove(una)).stays, ['shared']);
  assert.deepEqual([count("SELECT COUNT(*) AS n FROM inbound_mail WHERE id = 'kit-in'"), count("SELECT COUNT(*) AS n FROM mail_drafts WHERE id = 'kit-d'")], [1, 1]);
  // The same without a job mailbox: an email of Kit from the address that Vic logs in with.
  const vic = await customer('vic.gone', 'Vic Gone');
  ins('inbound_mail', { id: 'kit-in-2', from_address: vic.email, subject: 'Help', body: 'Kit here', candidate_id: kit.id, received_at: stamp });
  assert.deepEqual([(await remove(vic)).stays, count("SELECT COUNT(*) AS n FROM inbound_mail WHERE id = 'kit-in-2'")], [['shared'], 1]);
  // Somebody on the team who has a customer account too keeps their name in what the team writes about them.
  const mate = await customer('mate', 'Mia Mate');
  ins('booking_access', { email: mate.email, enabled: 1, role: 'admin', granted_by: 'owner@example.com', updated_at: stamp });
  task('mate-1', 'Ask Mia Mate to call back', 'Mia Mate has the notes', kit.email);
  assert.deepEqual([(await remove(mate)).textsLeft, words('mate-1')], [1, ['Ask Mia Mate to call back', 'Mia Mate has the notes']]);
  // Somebody on the team who also has a customer account: what they did for others stays in the log with their name.
  const tess = await customer('tess.team', 'Tess Team');
  ins('staff_activity', { actor_kind: 'staff', actor_id: tess.id, actor_email: tess.email, action: 'Viewed Zed', subject_id: kit.id, candidate_id: kit.id, details: '{"a":1}', occurred_at: stamp });
  await remove(tess);
  assert.deepEqual(rows("SELECT actor_id, actor_email, candidate_id, details FROM staff_activity WHERE action = 'Viewed Zed'").map((row) => Object.values(row)), [[tess.id, tess.email, kit.id, '{"a":1}']]);

  // A call that is still to come stands in the team's calendar with their name. It is cancelled first, and the calendar gets time to follow.
  const ivy = await customer('ivy.rest', 'Ivy Rest');
  const refused = async (person) => (await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: person.id } }, 409)).error;
  ins('public_enquiries', { id: 'ivy-e', reply_email: ivy.email, message: 'Intro call booked', created_at: stamp, customer_name: 'Ivy Rest' });
  call1('ivy-call', ivy.email.toUpperCase(), 'Ivy Rest', null, { starts_at: '2099-01-05T11:00:00.000Z', enquiry_id: 'ivy-e', calendar_event_id: 'event-ivy' });
  await ask(ivy);
  assert.match(await refused(ivy), /^Cancel their call on .*5 January.* first/);
  sql.exec("UPDATE intro_calls SET status = 'cancelled' WHERE id = 'ivy-call'");
  ins('crm_jobs', { id: 'ivy-job', kind: 'calendar', topic: 'calendar-cancel', ref_id: 'ivy-call', dedupe: 'calendar-cancel:ivy-call', not_before: stamp, created_at: stamp });
  assert.match(await refused(ivy), /out of the calendar. Try again in a few minutes/);
  assert.equal(count('SELECT COUNT(*) AS n FROM candidates WHERE id = ?', ivy.id), 1, 'nothing is deleted before that');
  sql.prepare("UPDATE crm_jobs SET created_at = ? WHERE id = 'ivy-job'").run(new Date(Date.now() - 3 * 3600000).toISOString());
  assert.deepEqual((await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: ivy.id } })).stays, ['calendar'], 'the owner reads that the calendar may still hold the call');
  // Marked as spam, the message is hidden from the list the answer names, so the answer says how to see it.
  const spam = await customer('spam.rest', 'Spam Rest');
  ins('public_enquiries', { id: 'spam-e', reply_email: spam.email, message: 'Intro call booked', created_at: stamp, spam_status: 'spam' });
  call1('spam-call', spam.email, 'Spam Rest', null, { starts_at: '2099-01-06T11:00:00.000Z', enquiry_id: 'spam-e' });
  await ask(spam);
  assert.match(await refused(spam), /Messages > Website \(set Spam to “Show everything”\) and choose/);
  assert.deepEqual(named('ivy.rest@'), [], 'a calendar that never answers does not stop a deletion for good');
}
console.log('PASS 83: deletion removes everything held; the export includes it');

// ---------- Item 84: retention limits run in the daily job (03:15 UTC on the hourly ops cron) ----------
const DAY = 86400000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();
const nightly = new Date(); nightly.setUTCHours(3, 15, 0, 0);
const quiet = [];
const realError = console.error;
async function opsCron(at = nightly.getTime(), useEnv = env) {
  const waits = [];
  await worker.scheduled({ cron: '15 * * * *', scheduledTime: at }, useEnv, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}
const kept = people.kept.id;
// WhatsApp: messages older than 90 days go; a chat with nothing left goes, unless it opted out (its number stays, name cleared).
ins('wa_chats', { id: 'wa-old', wa_id: '353870000001', name: 'Old Chat', created_at: daysAgo(200), updated_at: daysAgo(120) });
ins('wa_messages', { id: 'wa-old-m', chat_id: 'wa-old', direction: 'in', author: '353870000001', body: 'old', created_at: daysAgo(120) });
ins('wa_chats', { id: 'wa-optout', wa_id: '353870000002', name: 'Opted Out', opted_out: 1, created_at: daysAgo(200), updated_at: daysAgo(120) });
ins('wa_chats', { id: 'wa-new', wa_id: '353870000003', name: 'New Chat', created_at: daysAgo(200), updated_at: daysAgo(1) });
ins('wa_messages', { id: 'wa-new-old', chat_id: 'wa-new', direction: 'in', author: '353870000003', body: 'old', created_at: daysAgo(100) });
ins('wa_messages', { id: 'wa-new-m', chat_id: 'wa-new', direction: 'in', author: '353870000003', body: 'new', created_at: daysAgo(1) });
// Activity log: 12 months. CRM imports: 12 months (people keep their record, without the import link).
ins('staff_activity', { actor_id: 'x', actor_email: 'owner@example.com', action: 'Old step', subject_id: 'act-old', occurred_at: daysAgo(400) });
ins('staff_activity', { actor_id: 'x', actor_email: 'owner@example.com', action: 'New step', subject_id: 'act-new', occurred_at: daysAgo(10) });
ins('crm_imports', { id: 'imp-old', object: 'people', source: 'import', file_name: 'old.csv', rows_total: 1, rows_added: 1, rows_updated: 0, rows_skipped: 0, created_by: 'owner@example.com', created_at: daysAgo(400) });
ins('crm_imports', { id: 'imp-new', object: 'people', source: 'import', file_name: 'new.csv', rows_total: 1, rows_added: 1, rows_updated: 0, rows_skipped: 0, created_by: 'owner@example.com', created_at: daysAgo(10) });
ins('crm_people', { id: 'imp-person', email: 'imported@example.com', source: 'import', import_id: 'imp-old', created_by: 'owner@example.com', created_at: daysAgo(400), updated_by: 'owner@example.com', updated_at: daysAgo(400) });
// Mail to support@: refused or duplicate copies 30 days; a customer's copies 12 months (their thread stays in support messages).
ins('inbound_mail', { id: 'in-rejected', from_address: 'spam@example.net', status: 'rejected', received_at: daysAgo(40) });
ins('inbound_mail', { id: 'in-customer-old', from_address: people.kept.email, candidate_id: kept, body: 'old', received_at: daysAgo(400) });
ins('inbound_mail', { id: 'in-customer-new', from_address: people.kept.email, candidate_id: kept, body: 'new', received_at: daysAgo(100) });
// Confirmation screenshots: 12 months after the cloud session closed.
ins('matches', { id: 'proof-m', candidate_id: kept, company: 'Example Ltd', role: 'Analyst', location: 'Dublin', url: 'https://jobs.example.com/proof', notes: '', created_at: daysAgo(400) });
ins('applydesk_cloud_sessions', { id: 'proof-old', match_id: 'proof-m', candidate_id: kept, context_id: 'ctx-proof-old', state: 'done', started_by: 'owner@example.com',
  proof_key: 'applydesk-proof/old.png', last_activity_at: daysAgo(400), created_at: daysAgo(400), updated_at: daysAgo(400), closed_at: daysAgo(400) });
ins('applydesk_cloud_sessions', { id: 'proof-new', match_id: 'proof-m', candidate_id: kept, context_id: 'ctx-proof-new', state: 'done', started_by: 'owner@example.com',
  proof_key: 'applydesk-proof/new.png', last_activity_at: daysAgo(10), created_at: daysAgo(10), updated_at: daysAgo(10), closed_at: daysAgo(10) });
files.set('applydesk-proof/old.png', new Uint8Array([1]));
files.set('applydesk-proof/new.png', new Uint8Array([1]));
// Job-site logins of a customer who never had a paid service: 30 days after they were last saved (the purge in
// applydesk-vault.mjs already covers customers whose service ended).
await call('/api/account', { method: 'POST', headers: who({ id: 'safety-free', email: 'free.user@example.com' }) });
ins('applydesk_portal_accounts', { id: 'vault-old', candidate_id: 'safety-free', host: 'indeed.com', site: 'indeed', login_email: 'free.user@example.com', secret_enc: 'a.b',
  created_by: 'owner@example.com', created_at: daysAgo(60), updated_by: 'owner@example.com', updated_at: daysAgo(40) });
ins('applydesk_portal_accounts', { id: 'vault-new', candidate_id: 'safety-free', host: 'www.linkedin.com', site: 'linkedin', login_email: 'free.user@example.com', secret_enc: 'a.c',
  created_by: 'owner@example.com', created_at: daysAgo(60), updated_by: 'owner@example.com', updated_at: daysAgo(5) });
ins('customer_services', { id: 'svc-kept', candidate_id: kept, service: 'application-support', purchased_on: daysAgo(400).slice(0, 10), expires_on: daysAgo(-30).slice(0, 10),
  granted_by: 'owner@example.com', granted_at: daysAgo(400), updated_by: 'owner@example.com', updated_at: daysAgo(400) });
sql.prepare("UPDATE applydesk_portal_accounts SET updated_at = ? WHERE candidate_id = ?").run(daysAgo(90), kept);
// Hiring contacts (work addresses of employers' hiring staff): 24 months after they last changed, unless a customer's
// application record still names them (a send). The do-not-contact list is kept for ever.
const hc = (id, email, updated) => ins('hiring_contacts', { id, email, company: 'Example Ltd', company_domain: 'example.com', kind: 'hr', verification: 'printed',
  synced_by: 'agent', created_at: updated, updated_at: updated });
hc('hc-old', 'old.hr@example.com', daysAgo(800));
hc('hc-sent', 'sent.hr@example.com', daysAgo(800));
hc('hc-new', 'new.hr@example.com', daysAgo(10));
ins('hiring_contact_sends', { id: 'hcs-1', email: 'SENT.hr@example.com', match_id: 'proof-m', candidate_id: kept, sent_by: 'owner@example.com', sent_at: daysAgo(790) });
ins('hiring_contact_optouts', { email: 'gone.hr@example.com', source: 'gradharbour', recorded_by: 'owner@example.com', recorded_at: daysAgo(2000) });
// Old run records.
ins('ops_runs', { id: 'run-old', job: 'retention', status: 'ok', started_at: daysAgo(100), finished_at: daysAgo(100) });
// What the team asked the tool and its runs: 90 days after they ended. One that never ended counts from its last sign of life. The report of
// a run and what the team set for the customer stay.
const order = (note, state, ended) => ins('engine_orders', { candidate_id: kept, kind: 'find', state, note, asked_by: 'owner@example.com', asked_at: daysAgo(120), expires_at: daysAgo(119), done_at: ended });
order('ended long ago', 'done', daysAgo(91)); order('ended lately', 'done', daysAgo(89)); order('nobody took it', 'expired', null);
const toolRun = (id, state, beat, finished) => ins('engine_runs', { id, candidate_id: kept, agent: 'desk', state, started_at: daysAgo(120), beat_at: beat, finished_at: finished });
toolRun('tool-old-done', 'done', daysAgo(120), daysAgo(91)); toolRun('tool-new-done', 'done', daysAgo(120), daysAgo(89));
toolRun('tool-old-stuck', 'stopped', daysAgo(91), null); toolRun('tool-new-working', 'working', daysAgo(1), null);
// What somebody said to the app on the website, and never came back for: this night takes all of it, except one that somebody may still wait for.
for (const [id, minutes] of [['wish-old', 60], ['wish-new', 1]]) ins('app_wishes', { id: id.padEnd(36, '0'), candidate_id: kept, asked_by: 'owner@example.com', asked_at: new Date(nightly - minutes * 60000).toISOString(), ask_json: '{}', answer_json: '{"state":"done","text":"Old words"}' });
ins('applydesk_runs', { id: 'tool-report', candidate_id: kept, agent: 'desk', started_at: daysAgo(120), finished_at: daysAgo(120), run_id: 'tool-old-done' });
ins('engine_settings', { candidate_id: kept, updated_by: 'owner@example.com', updated_at: daysAgo(400) });

await opsCron();
const ids = (table, where = '1 = 1') => rows(`SELECT id FROM ${table} WHERE ${where} ORDER BY id`).map((row) => row.id);
assert.deepEqual(ids('wa_chats', "id LIKE 'wa-%'"), ['wa-new', 'wa-optout']);
assert.equal(rows("SELECT name FROM wa_chats WHERE id = 'wa-optout'")[0].name, '', 'an opted-out number is kept without the name');
assert.deepEqual(ids('wa_messages', "id LIKE 'wa-%'"), ['wa-new-m']);
assert.deepEqual(rows("SELECT subject_id FROM staff_activity WHERE subject_id LIKE 'act-%'").map((row) => row.subject_id), ['act-new']);
assert.deepEqual(ids('crm_imports'), ['imp-new']);
assert.equal(rows("SELECT import_id FROM crm_people WHERE id = 'imp-person'")[0].import_id, null);
assert.deepEqual(ids('inbound_mail', "id LIKE 'in-%'"), ['in-customer-new']);
assert.equal(files.has('applydesk-proof/old.png'), false, 'the old screenshot leaves the file store');
assert.equal(rows("SELECT proof_key FROM applydesk_cloud_sessions WHERE id = 'proof-old'")[0].proof_key, null);
assert.equal(files.has('applydesk-proof/new.png'), true);
assert.deepEqual(ids('applydesk_portal_accounts', "candidate_id = 'safety-free'"), ['vault-new']);
assert.equal(count('SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = ?', kept), 1, 'a paying customer keeps their logins');
assert.deepEqual(ids('hiring_contacts', "id LIKE 'hc-%'"), ['hc-new', 'hc-sent'], 'an unused hiring contact goes after 24 months');
assert.equal(count('SELECT COUNT(*) AS n FROM hiring_contact_optouts WHERE email = ?', 'gone.hr@example.com'), 1, 'the do-not-contact list stays');
assert.deepEqual(ids('ops_runs', "id = 'run-old'"), []);
assert.deepEqual(rows('SELECT note FROM engine_orders').map((row) => row.note), ['ended lately']);
assert.deepEqual(ids('engine_runs'), ['tool-new-done', 'tool-new-working']);
assert.deepEqual(ids('app_wishes').map((id) => id.slice(0, 8)), ['wish-new'], 'a wish that nobody came back for goes in the night, with the texts in it');
assert.deepEqual([ids('applydesk_runs', "id = 'tool-report'").length, count('SELECT COUNT(*) AS n FROM engine_settings WHERE candidate_id = ?', kept)], [1, 1]);
const retentionRun = rows("SELECT status, detail FROM ops_runs WHERE job = 'retention' ORDER BY started_at DESC LIMIT 1")[0];
assert.equal(retentionRun.status, 'ok');
assert.equal(JSON.parse(retentionRun.detail).whatsappMessages, 2);
assert.equal(JSON.parse(retentionRun.detail).hiringContacts, 1);
assert.deepEqual([JSON.parse(retentionRun.detail).toolOrders, JSON.parse(retentionRun.detail).toolRuns, JSON.parse(retentionRun.detail).logins, JSON.parse(retentionRun.detail).wishes], [2, 2, 1, 1]);
// The limits are written in one place and in docs/OPERATIONS.md.
const operations = await readFile(new URL('../docs/OPERATIONS.md', import.meta.url), 'utf8');
for (const line of ['WhatsApp messages: 90 days', 'Activity log: 12 months', 'Contacts imports: 12 months', 'Confirmation screenshots: 12 months',
  'Mail to support@ that was refused or a duplicate: 30 days', 'Job-site logins of a customer with no paid service: 30 days',
  'Hiring contacts at employers: 24 months', 'What somebody said to the ApplyJet app on the website: one day at most', 'What the team asked the tool that finds roles, and its runs: 90 days after they ended']) assert(operations.includes(line), 'OPERATIONS.md lists ' + line);
console.log('PASS 84: retention limits');

// ---------- Item 85: deletion requests get a staff task at day 21 and an alert at day 28 ----------
ins('candidates', { id: 'del-21', email: 'del.21@example.com', created_at: daysAgo(60) });
ins('service_deletion_requests', { candidate_id: 'del-21', requested_at: daysAgo(22) });
await opsCron();
await opsCron();
const reminders = rows("SELECT title, notes, assignee_email, due_on FROM staff_tasks WHERE title LIKE 'Deletion request%'");
assert.equal(reminders.length, 1, 'one task, however often the job runs');
assert.equal(reminders[0].assignee_email, 'owner@example.com');
assert(!reminders[0].notes.includes('del.21@example.com'), 'the task names no customer');
assert.equal(reminders[0].due_on, daysAgo(22 - 28).slice(0, 10), 'due at day 28');
// The task and both alerts name the place as the menu does, with its link (QA 23 Dec 2026, I14 and G4).
const PLACE = /Operations > Control > Older engine > Needs attention \(https:\/\/[^ ]+\/staff#service-operations\)/;
assert.match(reminders[0].notes, PLACE);
assert.equal(count("SELECT COUNT(*) AS n FROM ops_alerts WHERE key = 'deletion-overdue' AND resolved_at IS NULL"), 0, 'no alert before day 28');
sql.prepare("UPDATE service_deletion_requests SET requested_at = ? WHERE candidate_id = 'del-21'").run(daysAgo(29));
ins('service_file_deletions', { file_id: 'stuck-1', requested_at: daysAgo(2) });
await opsCron();
assert.match(rows("SELECT detail FROM ops_alerts WHERE key = 'files:pending' AND resolved_at IS NULL")[0].detail, PLACE);
assert.match(rows("SELECT detail FROM ops_alerts WHERE key = 'files:pending' AND resolved_at IS NULL")[0].detail, /"Retry file removal"/);
const overdue = rows("SELECT level, title, detail FROM ops_alerts WHERE key = 'deletion-overdue' AND resolved_at IS NULL");
assert.equal(overdue.length, 1);
assert.equal(overdue[0].level, 'red');
assert.match(overdue[0].title, /deletion request/i);
assert.match(overdue[0].detail, PLACE);
console.log('PASS 85: deletion reminders');

// ---------- Item 88: error logs with a request id and route, no personal data; agent keys expire ----------
const broken = { ...env, DB: { prepare(query) { if (/candidate_profiles/.test(query)) throw new Error('boom for niamh.secret@example.com 0871234567'); return DB.prepare(query); }, batch: DB.batch } };
const logged = [];
console.error = (...args) => logged.push(args.map((arg) => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' '));
const failed = await worker.fetch(new Request(origin + '/api/me/details', { headers: { origin, 'cf-ray': '8f00aa11bb22cc33-DUB', ...who(people.kept) } }), broken);
console.error = realError;
assert.equal(failed.status, 503);
assert.equal(failed.headers.get('x-request-id'), '8f00aa11bb22cc33-DUB', 'the answer names the request id for support');
const line = logged.find((entry) => entry.includes('request failed'));
assert(line, 'the failure is logged');
assert(line.includes('8f00aa11bb22cc33-DUB') && line.includes('/api/me/details') && line.includes('GET'), 'request id, method and route are logged: ' + line);
assert(!/@|0871234567|niamh/.test(line), 'no personal data in the log line: ' + line);
assert.equal(count("SELECT total AS n FROM ops_error_counts WHERE route = '/api/me/details'"), 1, 'errors are counted per route for the alerts');
console.error = () => {};
await worker.fetch(new Request(origin + '/api/cv/0f8c2b7e-1a2b-4c3d-9e8f-123456789abc', { headers: { origin, ...who(people.kept) } }),
  { ...broken, DB: { prepare() { throw new Error('down'); }, batch() { throw new Error('down'); } } });
console.error = realError;

// Agent keys work for 90 days from when they were made, then stop; Operations shows the date.
// Keys made before expiry started (17 Dec 2026) count from that day. The clock is moved 200 days past it for this part.
const RealDate = Date;
const since = RealDate.parse('2026-12-17T00:00:00.000Z');
let fakeNow = since + 200 * DAY;
globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [fakeNow])); } static now() { return fakeNow; } };
const agentKey = (n) => 'gha_' + String(n).repeat(43).slice(0, 43);
const keyHash = async (key) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map((b) => b.toString(16).padStart(2, '0')).join('');
ins('agent_keys', { name: 'desk-new', key_hash: await keyHash(agentKey(1)), created_by: 'owner@example.com', created_at: daysAgo(10) });
ins('agent_keys', { name: 'desk-old', key_hash: await keyHash(agentKey(2)), created_by: 'owner@example.com', created_at: daysAgo(91) });
ins('agent_keys', { name: 'desk-soon', key_hash: await keyHash(agentKey(3)), created_by: 'owner@example.com', created_at: daysAgo(80) });
const roster = (key) => worker.fetch(new Request(origin + '/api/agent/roster', { headers: { authorization: 'Bearer ' + key } }), env);
assert.equal((await roster(agentKey(1))).status, 200);
const expired = await roster(agentKey(2));
assert.equal(expired.status, 401);
assert.match((await expired.json()).error, /expired/i);
const listed = (await call('/api/staff/agents', { headers: owner })).agents;
assert.equal(listed.find((agent) => agent.name === 'desk-new').expiresAt.slice(0, 10), daysAgo(10 - 90).slice(0, 10));
assert.equal(listed.find((agent) => agent.name === 'desk-old').expired, true);
await opsCron(Date.now());
assert.equal(count("SELECT COUNT(*) AS n FROM ops_alerts WHERE key = 'agent-key:desk-soon' AND resolved_at IS NULL"), 1, 'a key that ends within 14 days is an alert');
assert.equal(count("SELECT COUNT(*) AS n FROM ops_alerts WHERE key = 'agent-key:desk-new' AND resolved_at IS NULL"), 0);
// A key made before 17 Dec 2026 works until 17 Mar 2027, then stops.
ins('agent_keys', { name: 'desk-legacy', key_hash: await keyHash(agentKey(4)), created_by: 'owner@example.com', created_at: new RealDate(since - 100 * DAY).toISOString() });
assert.equal((await roster(agentKey(4))).status, 401, 'ended 90 days after 17 Dec 2026');
fakeNow = since + 30 * DAY;
assert.equal((await roster(agentKey(4))).status, 200, 'an older key still works in the first 90 days after release');
globalThis.Date = RealDate;
console.log('PASS 88: error logs and agent key expiry');
