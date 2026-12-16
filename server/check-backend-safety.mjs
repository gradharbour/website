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
