import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// A customer connects their Gmail by a button in an email (connect-link.mjs, job-mailbox.mjs; docs/JOB-MAILBOX.md). Google and Gmail are played here: no real address, no
// real customer, nothing leaves this computer. The order of the sections is the order the parts were built in.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    if (args.length > 100) throw new Error('too many SQL variables');
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { calls += 1; return this.read().results[0] || null; }
  all() { calls += 1; return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const origin = 'https://gradharbour.example';
const sent = [];
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_CONTACT_KEY: 'c'.repeat(40),
  MAIL: { async send(mail) { sent.push(mail); return { messageId: 'm' + sent.length }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example',
  GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret', GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40) };
const bundle = new URL('../dist/server/index.js', import.meta.url), probe = new URL('../dist/server/_connect-link-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(', `export const inside = { enabled: jobMailboxEnabled, encrypt: jobEncrypt, decrypt: jobDecrypt };
export default createWorker(`));
const { default: worker, inside } = await import(probe.href);
await unlink(probe);

// Everything the server writes to its log. No token, key or address may be in it (asked at the end).
const logged = [];
for (const name of ['log', 'info', 'warn', 'error']) { const real = console[name]; console[name] = (...args) => { logged.push(args.map(String).join(' ')); if (process.env.LOUD) real(...args); }; }
const say = (text) => process.stdout.write(text + '\n');

const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, admin, applier, bookings, aoife, bob] = ['owner', 'admin', 'applier', 'bookings', 'aoife', 'bob'].map(person);
let ip = 10;
const answers = []; // every answer of the server, for the last section
async function raw(path, { data, form, method = data || form ? 'POST' : 'GET', headers = {}, cookie = '', from = '192.0.2.' + (ip++ % 250 + 1), using = env } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method, redirect: 'manual', headers: { origin, ...headers, ...(cookie ? { cookie } : {}), 'CF-Connecting-IP': from,
    ...(data ? { 'content-type': 'application/json' } : form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) }, body: data ? JSON.stringify(data) : form ? new URLSearchParams(form).toString() : undefined }), using, { waitUntil() {} });
  const text = await response.text();
  answers.push(path.replace(/^\/connect-email\/.*/, '/connect-email/') + ' ' + text);
  return { status: response.status, headers: response.headers, text };
}
async function call(path, options = {}, status = 200) {
  const { text, ...response } = await raw(path, { headers: owner, ...options });
  assert.equal(response.status, status, (options.method || '') + ' ' + path + ' ' + text.slice(0, 400));
  return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
const write = (query, ...args) => sql.prepare(query).run(...args), one = (query, ...args) => sql.prepare(query).get(...args), list = (query, ...args) => sql.prepare(query).all(...args);
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString();
const day = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
async function customer(id, { service = true, jobs = '' } = {}) {
  await call('/api/account', { method: 'POST', headers: person(id) });
  write("INSERT OR IGNORE INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, '', '{}', ?)", id, iso(-20));
  if (service) write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`, 's-' + id, id, day(-20), day(60), iso(-20), iso(-20));
  if (jobs) write('INSERT INTO customer_addresses (candidate_id, jobs_email, jobs_at) VALUES (?, ?, ?)', id, jobs, iso(-10));
}
await customer('aoife', { jobs: 'aoife.jobs@gmail.com' });
await customer('bob');
for (const [email, role] of [['admin@example.com', 'admin'], ['applier@example.com', 'applications'], ['bookings@example.com', 'bookings']]) await call('/api/staff/access', { method: 'PUT', data: { email, role, enabled: true } });

// ---------- The key: two values of Google are enough ----------
{
  const off = { ...env, GRADHARBOUR_GOOGLE_CLIENT_ID: '' }, own = { ...env, GRADHARBOUR_JOB_MAILBOX_KEY: 'k'.repeat(40) };
  assert.deepEqual([inside.enabled(env), inside.enabled(own), inside.enabled(off), inside.enabled({ ...env, GRADHARBOUR_PORTAL_VAULT_KEY: 'short' })], [true, true, false, false]);
  const row = async (using, token) => ({ candidate_id: 'aoife', address: 'a@gmail.com', encrypted_token: await inside.encrypt(using, 'aoife', 'a@gmail.com', token) });
  const vault = await row(env, 'refresh-1'), before = await row(own, 'refresh-2');
  assert.equal(await inside.decrypt(env, vault), 'refresh-1');
  assert.ok(!vault.encrypted_token.includes('refresh'));
  // A key of its own that is set later, or was set before, and a new key of the vault: what was sealed can still be opened. Nobody else's row can.
  assert.deepEqual([await inside.decrypt(own, vault), await inside.decrypt(own, before)], ['refresh-1', 'refresh-2']);
  assert.equal(await inside.decrypt({ ...env, GRADHARBOUR_PORTAL_VAULT_KEY: 'w'.repeat(40), GRADHARBOUR_PORTAL_VAULT_KEY_OLD: 'v'.repeat(40), GRADHARBOUR_PORTAL_VAULT_KEY_VERSION: '2' }, vault), 'refresh-1');
  await assert.rejects(inside.decrypt(env, { ...vault, candidate_id: 'bob' }));
  await assert.rejects(inside.decrypt({ ...env, GRADHARBOUR_PORTAL_VAULT_KEY: 'x'.repeat(40) }, vault));
  assert.equal((await call('/api/staff/candidates/aoife/job-mailbox')).googleSet, true);
  assert.equal((await call('/api/staff/candidates/aoife/job-mailbox', { using: off })).googleSet, false);
  assert.match((await call('/api/application-service/mailbox/connect', { method: 'POST', headers: aoife, using: off }, 503)).error, /not set up yet/);
}

say('Connecting a Gmail by a link: the key');
