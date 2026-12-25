import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Who does what (server/team-work.mjs, migration 0049): every open item is with one person or on the shared list, whatever changes.

const migrations = new URL('../drizzle/', import.meta.url);
const files = await Promise.all((await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort().map((name) => readFile(new URL(name, migrations), 'utf8')));
const { default: worker } = await import('../dist/server/index.js');

// ---------- A small copy of the site ----------
let sql, dbCalls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { dbCalls += 1; return this.read().results[0] || null; }
  async all() { dbCalls += 1; return this.read(); }
  async run() { dbCalls += 1; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  dbCalls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'work-check-client',
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'work-check-secret', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);

// The clock stands still, on a Tuesday after two public holidays, so late and today mean the same on every run.
const RealDate = Date;
let clock = RealDate.parse('2026-12-29T10:00:00.000Z');
globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } };
const iso = (hours = 0) => new Date(clock - hours * 3600000).toISOString();

const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const one = (query, ...args) => { const row = sql.prepare(query).get(...args); return row && { ...row }; };
const many = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
function person(id) {
  const token = randomBytes(32).toString('base64url'), email = id + '@example.com';
  put('account_sessions', { token_hash: createHash('sha256').update(token).digest('hex'), account_id: id, email, name: id, expires_at: '2027-12-31T00:00:00.000Z' });
  return '__Host-gh_session=' + token;
}
let ip = 1;
async function call(cookie, path, { status = 200, method, data, on = env } = {}) {
  dbCalls = 0;
  const response = await worker.fetch(new Request(origin + path, { method: method || (data ? 'POST' : 'GET'), headers: { origin, accept: 'application/json', 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), cookie,
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), on);
  const body = response.status === 204 ? null : await response.json();
  assert.equal(response.status, status, (method || (data ? 'POST' : 'GET')) + ' ' + path + ': ' + JSON.stringify(body).slice(0, 400));
  return body;
}

// Two customers with a live service and four people: an owner, two admins and one with "bookings".
let olga, anna, ben, bea;
function fresh() {
  sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const file of files) sql.exec(file);
  for (const [email, role] of [['anna@example.com', 'admin'], ['ben@example.com', 'admin'], ['bea@example.com', 'bookings']]) put('booking_access', { email, enabled: 1, role, updated_at: iso(900) });
  for (const id of ['cust1', 'cust2']) customer(id);
  [olga, anna, ben, bea] = ['olga', 'anna', 'ben', 'bea'].map(person);
}
function customer(id, more = {}) {
  put('candidates', { id, email: id + '@example.com', created_at: iso(900), ...more });
  put('candidate_profiles', { candidate_id: id, name: 'Name of ' + id, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: iso(900) });
  put('application_permissions', { candidate_id: id, mode: 'active', revision: 1, cv_id: 'cv-' + id, profile_json: '{"visaExpiry":"2028-01-01"}', updated_at: iso(900) });
  put('customer_services', { id: 'service-' + id, candidate_id: id, service: 'managed', purchased_on: '2026-10-01', expires_on: '2027-10-01', granted_by: 'olga@example.com', granted_at: iso(900), updated_by: 'olga@example.com', updated_at: iso(900) });
}

// ---------- Who sent an application ----------
{
  fresh();
  const role = (id, candidate) => put('matches', { id, candidate_id: candidate, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://jobs.example/' + id, notes: '', decision: 'approved', created_at: iso(50), decided_at: iso(49) });
  role('sent-1', 'cust1');
  await call(anna, '/api/staff/applications', { status: 201, data: { matchId: 'sent-1' } });
  assert.equal(one("SELECT recorded_by FROM applications WHERE match_id = 'sent-1'").recorded_by, 'anna@example.com', 'the teammate who recorded it');
  // The customer's own export names nobody of the team, also not in the new columns.
  sql.exec("UPDATE candidates SET lead_email = 'ben@example.com'");
  put('support_messages', { id: 'mine', candidate_id: 'cust1', message: 'Hello', created_at: iso(2), assignee_email: 'ben@example.com' });
  const copy = JSON.stringify(await call(person('cust1'), '/api/application-service/export'));
  assert(copy.includes('sent-1') && copy.includes('Hello'), 'the export has the application and the message');
  assert.doesNotMatch(copy, /ben@|anna@|recorded_by|lead_email|assignee/, 'the export names a teammate');
}
console.log('Team work check passed.');
