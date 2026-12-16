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
  assert.equal((await request('/api/profile', { headers: owner, useEnv: open })).status, 401, 'no customer access through headers: ' + JSON.stringify(setting));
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
  gone: { id: 'safety-gone', email: 'niamh.gone@example.com', name: 'Niamh Gone', phone: '+353 87 555 0101', wa: '353875550101' },
  kept: { id: 'safety-kept', email: 'cian.kept@example.com', name: 'Cian Kept', phone: '087 555 0202', wa: '353875550202' },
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
  ins('automation_state', { key: 'details-tick:' + p + ':linkedin', value: '1', updated_at: stamp });
}

// The export: everything held about the person, without secrets (vault password, link tokens) or staff-only notes.
const exported = await call('/api/application-service/export', { headers: who(people.gone) });
const text = JSON.stringify(exported);
for (const key of ['jobAccounts', 'collectLinks', 'applyQueue', 'autopilot', 'cloudSessions', 'runs', 'setups', 'whatsapp', 'inboundMail', 'contactRecord',
  'activity', 'checklist', 'cvs', 'statusEvents', 'emails']) assert(key in exported, 'export has ' + key);
assert.equal(exported.jobAccounts.length, 1);
assert.equal(exported.jobAccounts[0].host, 'www.linkedin.com');
assert.equal(exported.applyQueue[0].state, 'needs-person');
assert.equal(exported.cloudSessions[0].proofScreenshot, true);
assert.equal(exported.whatsapp.length, 1, 'their WhatsApp chat, matched on the phone number they gave');
assert.equal(exported.whatsapp[0].messages.length, 1);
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
    mailJobs: count('SELECT COUNT(*) AS n FROM crm_jobs WHERE recipient = ?', email),
    taskMentions: count('SELECT COUNT(*) AS n FROM staff_tasks WHERE contact_email = ? OR instr(title, ?) > 0 OR instr(notes, ?) > 0', email, person.name, person.name),
    markers: count("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE '%' || ? || '%'", p),
    proof: files.has('applydesk-proof/' + p + '.png') ? 1 : 0,
  };
};
for (const [what, n] of Object.entries(leftFor(people.gone))) assert.equal(n, 0, 'deleted customer: no ' + what + ' left');
for (const [what, n] of Object.entries(leftFor(people.kept))) assert(n > 0, 'other customer keeps their ' + what);
assert.equal(count('SELECT COUNT(*) AS n FROM staff_tasks WHERE id = ?', people.gone.id + '-t'), 1, 'the team task stays, without the person in it');
console.log('PASS 83: deletion removes everything held; the export includes it');
