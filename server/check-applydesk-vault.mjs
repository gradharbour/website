import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// ApplyJet portal accounts vault (Task 13): encrypted per-customer portal passwords. Synthetic people only; the key is generated here.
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
let beforeBatch = null;
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  if (beforeBatch) { const hook = beforeBatch; beforeBatch = null; hook(); }
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const randomKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const KEY1 = randomKey();
const KEY2 = randomKey();
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, MAIL: { async send() { return { messageId: 'm' }; } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
const bookings = person('desk');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  const result = text ? JSON.parse(text) : null;
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.replace(/"password":"[^"]*"/, '"password":"..."'));
  result && Object.defineProperty(result, 'headers', { value: response.headers });
  return result;
}
for (const id of ['owner', 'akshay', 'desk']) await call('/api/account', { method: 'POST', headers: person(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'akshay@example.com', role: 'admin', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });

const at = new Date().toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const profile = JSON.stringify({ name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin' });
function customer(id, { service = true, mailbox = true, name = 'Riya Test', ends = 30 } = {}) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', at);
  sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', '', '', '', '', ?)").run(id, name, at);
  sql.prepare('INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, ?, ?, ?)').run(id, 'active', '', profile, at);
  if (service) sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, day(-60), day(ends), at, at);
  if (mailbox) sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES (?, ?, 'x', ?)").run(id, id + '.jobs@mail.example', at);
  return `/api/staff/candidates/${id}/portal-accounts`;
}
const PW = 'Sup3r-Secret-pw-' + crypto.randomUUID();
const save = (path, data, headers = admin, status = 200) => call(path, { method: 'PUT', headers, data }, status);
const msg = (r) => r.error ?? r.message;
const reveal = (path, id, headers = owner, status = 200) => call(path + '/' + id + '/reveal', { method: 'POST', headers, data: {} }, status);
const allText = () => JSON.stringify([sql.prepare('SELECT * FROM staff_activity').all(), sql.prepare('SELECT * FROM applydesk_portal_accounts').all().map((r) => ({ ...r, secret_enc: undefined }))]);

const a = customer('c-a');
const b = customer('c-b');

// No key: every vault route is 503 and nothing is stored.
for (const [method, path, data] of [['GET', a], ['PUT', a, { host: 'careers.acme.example', loginEmail: 'c-a.jobs@mail.example', password: PW }], ['POST', a + '/x/reveal', {}], ['DELETE', a + '/x']]) {
  const r = await call(path, { method, headers: owner, data }, 503);
  assert.equal(msg(r), 'The portal vault is not set up yet.');
}
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_portal_accounts').get().n, 0);
env.GRADHARBOUR_PORTAL_VAULT_KEY = 'short';
await call(a, { headers: owner }, 503);
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY1;

// Permissions: bookings cannot list or save; bad input.
await call(a, { headers: bookings }, 403);
await save(a, { host: 'careers.acme.example', loginEmail: 'c-a.jobs@mail.example', password: PW }, bookings, 403);
await call(a, { headers: person('stranger') }, 403);
await save(a, { host: 'careers.acme.example', loginEmail: 'c-a.jobs@mail.example', password: 'short' }, admin, 422);
await save(a, { host: 'careers.acme.example', loginEmail: 'c-a.jobs@mail.example', password: 'x'.repeat(201) }, admin, 422);
for (const host of ['https://acme.example/jobs', 'acme.example/jobs', 'localhost', 'a b.example', '', 'x'.repeat(190) + '.example.com', 'user@acme.example', 'acme.example:8080'])
  await save(a, { host, loginEmail: 'c-a.jobs@mail.example', password: PW }, admin, 422);
await call('/api/staff/candidates/nobody/portal-accounts', { headers: admin }, 404);

// Wrong login email -> 422; no connected job mailbox -> 409.
assert.equal(msg(await save(a, { host: 'careers.acme.example', loginEmail: 'someone@else.example', password: PW }, admin, 422)), "Use the customer's job email for portal accounts.");
const nomb = customer('c-nombox', { mailbox: false });
assert.equal(msg(await save(nomb, { host: 'careers.acme.example', loginEmail: 'x@y.example', password: PW }, admin, 409)), "Connect the customer's job email first.");
sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at, disconnected_at) VALUES ('c-nombox', 'gone@mail.example', 'x', ?, ?)").run(at, at);
await save(nomb, { host: 'careers.acme.example', loginEmail: 'gone@mail.example', password: PW }, admin, 409);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_portal_accounts').get().n, 0);

// Save then list hides the secret; the stored value is ciphertext.
const saved = await save(a, { host: 'Careers.Acme.Example', loginEmail: 'C-A.jobs@mail.example', password: PW });
const list = await call(a, { headers: admin });
assert.equal(list.accounts.length, 1);
const acct = list.accounts[0];
assert.deepEqual(Object.keys(acct).sort(), ['byHand', 'createdAt', 'host', 'id', 'label', 'lastRevealedAt', 'loginEmail', 'madeAt', 'making', 'opens', 'reason', 'site', 'state', 'updatedAt', 'usedAt']);
assert.deepEqual([acct.site, acct.label, acct.state, acct.reason, acct.byHand, acct.opens], ['other', 'careers.acme.example', 'new', null, false, 'https://careers.acme.example/']);
assert.equal(acct.host, 'careers.acme.example');
assert.equal(acct.lastRevealedAt, null);
assert.ok(!JSON.stringify(list).includes(PW) && !JSON.stringify(saved).includes(PW));
const rowA = sql.prepare('SELECT * FROM applydesk_portal_accounts').get();
assert.ok(!rowA.secret_enc.includes(PW));
assert.equal(rowA.key_version, 1);

// Reveal: owner and admin get the password, no-store, audited without the password; bookings 403; team member needs a live take.
const r1 = await reveal(a, acct.id, owner);
assert.equal(r1.password, PW);
assert.equal(r1.headers.get('cache-control'), 'no-store');
assert.equal((await reveal(a, acct.id, admin)).password, PW);
assert.notEqual(sql.prepare('SELECT last_revealed_at FROM applydesk_portal_accounts').get().last_revealed_at, null);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Portal password viewed'").get().n, 2);
await reveal(a, acct.id, bookings, 403);
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m-a', 'c-a', 'Acme', 'Analyst', 'Dublin', 'https://example.com/j', '', ?)").run(at);
sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, taken_by, taken_at, state_at, updated_at) VALUES ('m-a', 'c-a', 'ready-to-apply', 'desk@example.com', ?, ?, ?)")
  .run(new Date(Date.now() - 3 * 3600000).toISOString(), at, at);
await reveal(a, acct.id, bookings, 403); // expired take
sql.prepare("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = 'm-a'").run(new Date().toISOString());
assert.equal((await reveal(a, acct.id, bookings)).password, PW, 'a live take on this customer allows the reveal');
sql.prepare("UPDATE applydesk_queue SET taken_by = 'other@example.com' WHERE match_id = 'm-a'").run();
await reveal(a, acct.id, bookings, 403);
await reveal(a, 'no-such-id', owner, 404);
await reveal(b, acct.id, owner, 404);

// A row copied to another customer or host cannot be decrypted.
const bid = 'copied-row';
sql.prepare('INSERT INTO applydesk_portal_accounts (id, candidate_id, host, login_email, secret_enc, key_version, created_by, created_at, updated_by, updated_at) SELECT ?, ?, host, ?, secret_enc, key_version, created_by, created_at, updated_by, updated_at FROM applydesk_portal_accounts WHERE id = ?')
  .run(bid, 'c-b', 'c-b.jobs@mail.example', acct.id);
const copied = await reveal(b, bid, owner, 409);
assert.ok(!JSON.stringify(copied).includes(PW));
sql.prepare("UPDATE applydesk_portal_accounts SET host = 'other.example' WHERE id = ?").run(acct.id);
await reveal(a, acct.id, owner, 409);
sql.prepare("UPDATE applydesk_portal_accounts SET host = 'careers.acme.example' WHERE id = ?").run(acct.id);
sql.prepare('DELETE FROM applydesk_portal_accounts WHERE id = ?').run(bid);
assert.equal((await reveal(a, acct.id, owner)).password, PW);

// Saving again replaces the password for the same host (same id, fresh ciphertext).
const before = sql.prepare('SELECT secret_enc FROM applydesk_portal_accounts WHERE id = ?').get(acct.id).secret_enc;
await save(a, { host: 'careers.acme.example', loginEmail: 'c-a.jobs@mail.example', password: PW + '-new' });
assert.equal((await call(a, { headers: admin })).accounts.length, 1);
assert.notEqual(sql.prepare('SELECT secret_enc FROM applydesk_portal_accounts WHERE id = ?').get(acct.id).secret_enc, before);
assert.equal((await reveal(a, acct.id, owner)).password, PW + '-new');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Portal password saved'").get().n, 2);

// Job boards: the customer's own login email, hosts normalised, reveal audit names the site and the customer.
await save(a, { host: 'www.linkedin.com', loginEmail: 'not an email', password: PW }, admin, 422);
await save(a, { host: 'www.linkedin.com', loginEmail: 'riya.own@mail.example', password: PW });
await save(a, { host: 'ie.indeed.com', loginEmail: 'riya.own@mail.example', password: PW });
await save(a, { host: 'indeed.com', loginEmail: 'riya.own@mail.example', password: PW + '2' });
const boards = (await call(a, { headers: admin })).accounts.filter((x) => /linkedin|indeed/.test(x.host));
assert.deepEqual(boards.map((x) => x.host).sort(), ['indeed.com', 'linkedin.com']);
const li = boards.find((x) => x.host === 'linkedin.com');
const ind = boards.find((x) => x.host === 'indeed.com');
const noMailbox = customer('c-board', { mailbox: false, name: 'Board Only' });
await save(noMailbox, { host: 'linkedin.com', loginEmail: 'board@mail.example', password: PW });
// The account-access consent gate was removed (founder, 15 Dec 2026; ApplyJet Connections spec): a LinkedIn or Indeed password opens on
// the normal reveal rule without it.
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'account-access:c-a'").get().n, 0);
await reveal(a, li.id, owner);
await reveal(a, ind.id, owner);
// Final review I4: the audit text names the site only, never the customer's name or email.
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'LinkedIn password viewed'").get().n, 1);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Indeed password viewed'").get().n, 1);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE '%Riya%' OR action LIKE '%@%'").get().n, 0);

// Eligibility: a paused / ended customer is refused with the reason; an owner can still delete.
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'c-a'").run();
assert.equal(msg(await reveal(a, acct.id, owner, 409)), 'Application Support is stopped for this customer.');
await reveal(a, acct.id, admin, 409);
sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'c-a'").run();

// Key rotation: version 2 current, version 1 old. A reveal of an old row re-encrypts it with the current key.
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY2;
env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD = KEY1;
env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION = '2';
const oldCipher = sql.prepare('SELECT secret_enc FROM applydesk_portal_accounts WHERE id = ?').get(acct.id).secret_enc;
assert.equal((await reveal(a, acct.id, owner)).password, PW + '-new');
const rotated = sql.prepare('SELECT secret_enc, key_version FROM applydesk_portal_accounts WHERE id = ?').get(acct.id);
assert.equal(rotated.key_version, 2);
assert.notEqual(rotated.secret_enc, oldCipher);
assert.equal((await reveal(a, acct.id, owner)).password, PW + '-new');
// Without the old key an old row cannot be read (and nothing leaks).
env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION = '3';
await reveal(a, acct.id, owner, 409);
delete env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD;
delete env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION;
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY1;
await reveal(a, acct.id, owner, 409); // version 2 row, current is version 1 now, no matching key
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY2;
env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION = '2';
assert.equal((await reveal(a, acct.id, owner)).password, PW + '-new');

// Delete: ops, audited, gone. A non-owner is gated by eligibility; an owner is not.
await call(a + '/' + ind.id, { method: 'DELETE', headers: bookings }, 403);
await call(a + '/' + ind.id, { method: 'DELETE', headers: admin }, 200);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Portal password deleted'").get().n, 1);
await call(a + '/' + ind.id, { method: 'DELETE', headers: admin }, 404);
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'c-a'").run();
await call(a + '/' + li.id, { method: 'DELETE', headers: admin }, 409);
await call(a + '/' + li.id, { method: 'DELETE', headers: owner }, 200);
sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'c-a'").run();

// Passwords never reach staff_activity or any non-secret column.
assert.ok(!allText().includes('Sup3r-Secret'));

// Customer deletion removes the accounts (before the customer).
const del = customer('c-del');
await save(del, { host: 'careers.del.example', loginEmail: 'c-del.jobs@mail.example', password: PW });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = 'c-del'").get().n, 1);
sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('c-del', at);
const rm = await worker.fetch(new Request(origin + '/api/staff/application-service/deletion', { method: 'POST', headers: { origin, ...owner, 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.200' }, body: JSON.stringify({ candidateId: 'c-del' }) }), env);
if (rm.status !== 200) console.error('delete route status', rm.status);
assert.equal(rm.status, 200);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = 'c-del'").get().n, 0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE id = 'c-del'").get().n, 0);

// 30-day purge by the 5-minute tick: only customers whose service ended more than 30 days ago, a few per tick, audited.
globalThis.fetch = async () => { throw new Error('no network in this check'); };
const purgeIds = [];
for (let i = 0; i < 5; i += 1) {
  const id = 'c-old' + i;
  const path = customer(id, { ends: -31 - i });
  sql.prepare("UPDATE customer_services SET expires_on = ? WHERE candidate_id = ?").run(day(-31 - i), id);
  await save(path, { host: 'careers.old.example', loginEmail: id + '.jobs@mail.example', password: PW }, owner);
  purgeIds.push(id);
}
const recent = customer('c-recent', { ends: -10 });
sql.prepare("UPDATE customer_services SET expires_on = ? WHERE candidate_id = 'c-recent'").run(day(-10));
await save(recent, { host: 'careers.recent.example', loginEmail: 'c-recent.jobs@mail.example', password: PW }, owner);
const live = customer('c-live', { ends: 5 });
await save(live, { host: 'careers.live.example', loginEmail: 'c-live.jobs@mail.example', password: PW }, owner);
const left = () => sql.prepare("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id LIKE 'c-old%'").get().n;
const tick = async () => { const waits = []; await worker.scheduled(fiveMinutes(), env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
await tick();
assert.equal(left(), 2, 'three purged per tick, the longest-ended first');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id = 'c-old4'").get().n, 0, 'the oldest end goes first');
await tick();
assert.equal(left(), 0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE candidate_id IN ('c-recent', 'c-live')").get().n, 2, 'recent and live customers keep their accounts');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Portal password deleted (service ended)'").get().n, 5);
assert.ok(!allText().includes('Sup3r-Secret'));

// Race: the row is deleted between the reveal's read and its write -> 404, no password, no audit row.
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY2; env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION = '2'; delete env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD;
const liveRow = sql.prepare("SELECT id FROM applydesk_portal_accounts WHERE candidate_id = 'c-live'").get();
const viewed = () => sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Portal password viewed'").get().n;
const viewsBefore = viewed();
beforeBatch = () => sql.prepare('DELETE FROM applydesk_portal_accounts WHERE id = ?').run(liveRow.id);
const raced = await reveal(live, liveRow.id, owner, 404);
assert.ok(!JSON.stringify(raced).includes(PW));
assert.equal(viewed(), viewsBefore, 'no audit row for a reveal that returned nothing');
// A normal reveal writes exactly one audit row.
await save(live, { host: 'careers.live.example', loginEmail: 'c-live.jobs@mail.example', password: PW });
const liveAgain = sql.prepare("SELECT id FROM applydesk_portal_accounts WHERE candidate_id = 'c-live'").get();
assert.equal((await reveal(live, liveAgain.id, owner)).password, PW);
assert.equal(viewed(), viewsBefore + 1);

// Re-seal sweep: rows never revealed move to the current key on the tick, so the old key can be dropped.
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY1; delete env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION;
for (const host of ['a.seal.example', 'b.seal.example', 'c.seal.example']) await save(live, { host, loginEmail: 'c-live.jobs@mail.example', password: PW + host });
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY2; env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD = KEY1; env.GRADHARBOUR_PORTAL_VAULT_KEY_VERSION = '2';
const oldRows = () => sql.prepare("SELECT COUNT(*) AS n FROM applydesk_portal_accounts WHERE key_version = 1 AND candidate_id = 'c-live'").get().n;
assert.equal(oldRows(), 3);
await tick();
assert.ok(oldRows() < 3, 'a tick re-seals some old-version rows');
await tick(); await tick();
assert.equal(oldRows(), 0, 'a few ticks re-seal them all');
delete env.GRADHARBOUR_PORTAL_VAULT_KEY_OLD;
const sealed = sql.prepare("SELECT id FROM applydesk_portal_accounts WHERE host = 'b.seal.example'").get();
assert.equal((await reveal(live, sealed.id, owner)).password, PW + 'b.seal.example');
assert.ok(!allText().includes('Sup3r-Secret'));

console.log('ApplyJet vault checks passed.');
