import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Launch checklist and company details (launch.mjs): owner only; never shows a secret; company details reach /api/site-info.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_CONTACT_KEY: 'contact-secret-'.padEnd(40, 'x'), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };
const bookingStaff = { 'oai-authenticated-user-id': 'staff', 'oai-authenticated-user-email': 'bookings@example.com' };
const alice = { 'oai-authenticated-user-id': 'alice', 'oai-authenticated-user-email': 'alice@example.com' };
const bob = { 'oai-authenticated-user-id': 'bob', 'oai-authenticated-user-email': 'bob@example.com' };
let ip = 10;
async function request(path, { method = 'GET', data, headers = {}, secret } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++),
    ...(data ? { 'content-type': 'application/json' } : {}), ...(secret ? { authorization: 'Bearer ' + secret } : {}) },
  body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}

const admin = { 'oai-authenticated-user-id': 'admin', 'oai-authenticated-user-email': 'admin@example.com' };
await call('/api/account', { method: 'POST', headers: alice });
await call('/api/account', { method: 'POST', headers: admin });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'admin@example.com', role: 'admin', enabled: true } });

// Who may see it: the owner only.
for (const path of ['/api/staff/launch', '/api/staff/company']) {
  await call(path, {}, 401);
  await call(path, { headers: alice }, 403);
  await call(path, { headers: bookingStaff }, 403);
  await call(path, { headers: admin }, 403);
}

// The list: every item has an id, a label, a group and ok as true or false; no secret value ever appears in it.
const byId = (list) => Object.fromEntries(list.items.map((item) => [item.id, item]));
let launch = await call('/api/staff/launch', { headers: owner });
for (const item of launch.items) {
  assert.equal(typeof item.id, 'string');
  assert.equal(typeof item.label, 'string');
  assert.ok(['website', 'business'].includes(item.group), item.id);
  assert.equal(typeof item.ok, 'boolean', item.id);
}
assert.doesNotMatch(JSON.stringify(launch), /contact-secret|whatsapp-token|vault-secret/, 'no secret value is ever shown');
let items = byId(launch);
assert.equal(items.contact.ok, true, 'the contact key is set');
assert.equal(items.vault.ok, false, 'the vault key is missing');
assert.equal(items.whatsapp.ok, false, 'WhatsApp is not connected');
assert.equal(items.company.ok, false, 'company details are empty');
assert.equal(items.knowledge.ok, false, 'nothing published in the library yet');
assert.equal(items['public-email'].ok, true);
assert.equal(launch.ready, false);
assert.equal(launch.counts.ok + launch.counts.todo, launch.items.length);

// The five switches are shown, and shown as off: this page never turns them on.
assert.deepEqual(launch.switches.map((item) => [item.id, item.on]),
  [['submissions', false], ['cloudLive', false], ['cloudCodes', false], ['windowLive', false], ['accountAccessLive', false]]);
await call('/api/staff/launch', { method: 'POST', headers: owner, data: {} }, 405);

// Outside tasks: the owner ticks them; a tick is kept with who and when; an unknown id is refused.
assert.ok(launch.outside.length >= 5);
assert.ok(launch.outside.every((item) => item.done === false));
const first = launch.outside[0].id;
await call('/api/staff/launch', { method: 'PUT', headers: admin, data: { id: first, done: true } }, 403);
await call('/api/staff/launch', { method: 'PUT', headers: owner, data: { id: 'not-a-task', done: true } }, 422);
await call('/api/staff/launch', { method: 'PUT', headers: owner, data: { id: first, done: 'yes' } }, 422);
launch = await call('/api/staff/launch', { method: 'PUT', headers: owner, data: { id: first, done: true } });
const ticked = launch.outside.find((item) => item.id === first);
assert.equal(ticked.done, true);
assert.equal(ticked.doneBy, 'owner@example.com');
assert.ok(Date.parse(ticked.doneAt));
launch = await call('/api/staff/launch', { method: 'PUT', headers: owner, data: { id: first, done: false } });
assert.equal(launch.outside.find((item) => item.id === first).done, false);

// Company details: empty to start; bad input refused; a stale version refused; saved details reach the public site info.
let company = await call('/api/staff/company', { headers: owner });
assert.deepEqual(company.company, { legalName: '', croNumber: '', registeredAddress: '', location: '' });
assert.equal(company.version, '');
assert.deepEqual((await call('/api/site-info')).company, { legalName: '', croNumber: '', registeredAddress: '', location: '' });
const details = { legalName: 'Harbour Example Limited', croNumber: '123456', registeredAddress: 'Example Street, Dublin 2', location: 'Dublin, Ireland' };
await call('/api/staff/company', { method: 'PUT', headers: admin, data: details }, 403);
await call('/api/staff/company', { method: 'PUT', headers: owner, data: { ...details, croNumber: '12AB' } }, 422);
await call('/api/staff/company', { method: 'PUT', headers: owner, data: { ...details, legalName: 'x'.repeat(161) } }, 422);
await call('/api/staff/company', { method: 'PUT', headers: owner, data: { ...details, registeredAddress: 'Line one\nLine two' } }, 422);
await call('/api/staff/company', { method: 'PUT', headers: owner, data: { ...details, location: 42 } }, 422);
company = await call('/api/staff/company', { method: 'PUT', headers: owner, data: { ...details, legalName: '  Harbour Example Limited  ' } });
assert.deepEqual(company.company, details, 'saved trimmed');
assert.ok(company.version);
await call('/api/staff/company', { method: 'PUT', headers: owner, data: { ...details, version: 'old' } }, 409);
// QA 23 Dec 2026 G9: a missing field is refused. It used to clear the detail. An empty text still clears one.
for (const missing of Object.keys(details)) {
  const { [missing]: _, ...rest } = details;
  assert.match((await call('/api/staff/company', { method: 'PUT', headers: owner, data: { ...rest, version: company.version } }, 422)).error, /is missing\.$/);
}
await call('/api/staff/company', { method: 'PUT', headers: owner, data: {} }, 422);
assert.deepEqual((await call('/api/staff/company', { headers: owner })).company, details, 'nothing was cleared');
assert.deepEqual((await call('/api/site-info')).company, details);
const audit = sql.prepare("SELECT action, actor_email FROM staff_activity WHERE action = 'Changed company details'").all();
assert.equal(audit.length, 1);
assert.equal(audit[0].actor_email, 'owner@example.com');

// With the details saved and an entry published, those two items turn green.
sql.prepare(`INSERT INTO kb_entries (id, kind, topic, title, state, updated_by, updated_at) VALUES ('faq-one', 'faq', 'general', 'One', 'published', 'owner@example.com', ?)`).run(new Date().toISOString());
items = byId(await call('/api/staff/launch', { headers: owner }));
assert.equal(items.company.ok, true);
assert.equal(items.knowledge.ok, true);

// Every website item set: the website group is all green.
// (Sign-in stays in test-header mode here, so the Google sign-in item stays red: it needs GRADHARBOUR_ACCOUNT_SIGN_IN=google.)
Object.assign(env, { GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'client-id', GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'client-secret-xxxxxxxx',
  GRADHARBOUR_PASSWORD_KEY: 'p'.repeat(40), GRADHARBOUR_RESEND_KEY: 're_'.padEnd(30, 'r'), GRADHARBOUR_LOGIN_MAIL_KEY: 'l'.repeat(40),
  GRADHARBOUR_LOGIN_MAIL_URL: 'https://mail.example.com/send', GRADHARBOUR_PORTAL_VAULT_KEY: 'vault-secret-'.padEnd(44, 'v'),
  AUTOMATION_SIGNING_SECRET: 's'.repeat(48), GRADHARBOUR_BRIDGE_KEY: 'g'.repeat(40), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(40),
  WHATSAPP_TOKEN: 'whatsapp-token-'.padEnd(40, 'w'), WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_APP_SECRET: 'a'.repeat(32),
  WHATSAPP_VERIFY_TOKEN: 'v'.repeat(32), BUCKET: {}, APPLYDESK_CODES: {} });
launch = await call('/api/staff/launch', { headers: owner });
assert.deepEqual(launch.items.filter((item) => item.group === 'website' && item.required && !item.ok).map((item) => item.id), ['sign-in']);
assert.doesNotMatch(JSON.stringify(launch), /contact-secret|whatsapp-token|vault-secret|client-secret/, 'no secret value is ever shown');

console.log('Passed launch checklist and company details: owner only, no secret values, switches shown off, outside ticks, company details validated, versioned, audited and public.');
