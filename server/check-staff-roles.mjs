import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Team roles: only the primary owner grants, changes or removes access; admins run the operations dashboard;
// bookings staff keep website messages; every change is audited and applies to the person's next request.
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
  GRADHARBOUR_RETIRED_OPERATOR_EMAILS: 'retired@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const mate = as('mate', 'mate@example.com');
const bookingStaff = as('staff', 'bookings@example.com');
const retired = as('retired', 'retired@example.com');
const alice = as('alice', 'alice@example.com');
let ip = 10;
async function request(path, { method = 'GET', data, headers = {}, from = origin } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin: from, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const body = response.status === 204 ? {} : await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}
const session = async (headers) => (await call('/api/session', { headers })).user;
const grant = (email, role, enabled = true, headers = owner, status = 200) => call('/api/staff/access', { method: 'PUT', data: { email, role, enabled }, headers }, status);
const audit = () => sql.prepare('SELECT actor_email AS actor, action, subject_id AS subject FROM staff_activity ORDER BY id').all().map((row) => ({ ...row }));
const OPS_READS = ['/api/staff/overview', '/api/staff/progress', '/api/staff/funnel', '/api/staff/leads', '/api/staff/candidates', '/api/staff/support'];

// The owner can do everything; a teammate starts with no access.
const ownerSession = await session(owner);
assert.equal(ownerSession.role, 'owner');
assert.deepEqual([...ownerSession.can].sort(), ['apply', 'audit', 'automations', 'bookings', 'delete', 'export', 'knowledge', 'knowledge-publish', 'ops', 'service', 'service-access', 'service-control', 'settings', 'tasks', 'tasks-all', 'team', 'workflow']);
const before = await session(mate);
assert.equal(before.role, null);
assert.equal(before.isStaff, false);
assert.deepEqual(before.can, []);
await call('/api/staff/overview', { headers: mate }, 403);
assert.equal((await request('/staff', { headers: mate })).status, 403);

// Granting admin: the next request already has the whole dashboard, and the grant is audited once.
const granted = await grant('Mate@Example.com', 'admin');
assert.deepEqual(granted.member, { email: 'mate@example.com', role: 'admin', enabled: true });
const admin = await session(mate);
assert.equal(admin.role, 'admin');
assert.equal(admin.isStaff, true);
assert.deepEqual([...admin.can].sort(), ['apply', 'audit', 'bookings', 'knowledge', 'ops', 'service', 'tasks', 'tasks-all', 'workflow']);
for (const path of OPS_READS) await call(path, { headers: mate });
await call('/api/staff/contact', { headers: mate });
await call('/api/staff/activity', { headers: mate });
const service = await call('/api/staff/application-service', { headers: mate });
assert.equal(service.canToggle, false);
assert.deepEqual(service.deletions ?? [], []);
assert.equal((await request('/staff', { headers: mate })).status, 200);
assert.deepEqual(audit().at(-1), { actor: 'owner@example.com', action: 'Granted admin access', subject: 'mate@example.com' });
const auditCount = audit().length;
await grant('mate@example.com', 'admin');
assert.equal(audit().length, auditCount, 'granting the same role again writes no audit entry');

// Admins never manage the team, delete permanently or switch the engine.
await call('/api/staff/access', { headers: mate }, 403);
await grant('friend@example.com', 'admin', true, mate, 403);
await grant('mate@example.com', 'bookings', false, mate, 403);
assert.equal((await request('/api/staff/contact/any-id', { method: 'DELETE', headers: mate })).status, 403);
assert.notEqual((await request('/api/staff/contact/any-id', { method: 'PATCH', data: { status: 'replied', previousStatus: 'new' }, headers: mate })).status, 403);
await call('/api/staff/application-service/integrations', { method: 'POST', data: { integration: 'discovery', enabled: false }, headers: mate }, 403);
await call('/api/staff/application-service/deletion', { method: 'POST', data: {}, headers: mate }, 403);
await call('/api/staff/cv-cleanup', { method: 'POST', data: {}, headers: mate }, 403);
// Workflow tab (10 Dec 2026): admins edit knowledge drafts, but only owners publish, archive, roll back or seed.
for (const path of ['/api/staff/knowledge/seed', '/api/staff/knowledge/import-templates', '/api/staff/knowledge/facts-ack', '/api/staff/knowledge/any-entry/publish', '/api/staff/knowledge/any-entry/archive', '/api/staff/knowledge/any-entry/rollback']) {
  const refused = await call(path, { method: 'POST', data: {}, headers: mate }, 403);
  assert.equal(refused.error, 'Primary owner access is required.');
}
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_control WHERE key LIKE 'integration:%' AND value='paused'").get().n, 0);

// Changing the role to bookings narrows access on the very next request.
assert.equal((await grant('mate@example.com', 'bookings')).member.role, 'bookings');
assert.equal((await session(mate)).role, 'bookings');
for (const path of OPS_READS) await call(path, { headers: mate }, 403);
await call('/api/staff/activity', { headers: mate }, 403);
await call('/api/staff/workflow', { headers: mate }, 403);
await call('/api/staff/knowledge', { headers: mate }, 403);
await call('/api/staff/contact', { headers: mate });
await call('/api/staff/application-service', { headers: mate });
assert.equal(audit().at(-1).action, 'Granted booking access');

// Removing access: no staff routes and no operations page; the last role stays on record for the list.
const removed = await grant('mate@example.com', 'admin', false);
assert.deepEqual(removed.member, { email: 'mate@example.com', role: 'bookings', enabled: false });
assert.equal((await session(mate)).isStaff, false);
await call('/api/staff/contact', { headers: mate }, 403);
assert.equal((await request('/staff', { headers: mate })).status, 403);
assert.equal(audit().at(-1).action, 'Removed booking access');

// Settings-file bookings staff: messages only, until the owner gives them a role in the app.
assert.equal((await session(bookingStaff)).role, 'bookings');
await call('/api/staff/overview', { headers: bookingStaff }, 403);
await call('/api/staff/contact', { headers: bookingStaff });
await grant('bookings@example.com', 'admin');
await call('/api/staff/overview', { headers: bookingStaff });
const list = await call('/api/staff/access', { headers: owner });
assert.deepEqual(list.roles, ['admin', 'applications', 'bookings']);
const listed = Object.fromEntries(list.members.map((member) => [member.email, member]));
assert.equal(listed['bookings@example.com'].role, 'admin');
assert.equal(listed['bookings@example.com'].source, 'team');
assert.equal(listed['mate@example.com'].enabled, false);
assert.equal(listed['mate@example.com'].grantedBy, 'owner@example.com');
assert.ok(!listed['owner@example.com']);
assert.ok(list.members[0].enabled, 'members with access are listed first');
assert.deepEqual(list.owners, [{ email: 'owner@example.com', you: true }], 'owners stand beside the members, for the locked rows');

// Two owners change the same person: who still sees the older access gets the newer one and changes nothing.
const change = (data, status) => call('/api/staff/access', { method: 'PUT', data, headers: owner }, status);
const lines = audit().length;
assert.equal((await change({ email: 'mate@example.com', role: 'admin', enabled: true, was: 'admin' }, 409)).current, 'none');
assert.equal((await change({ email: 'new@example.com', role: 'admin', enabled: true, was: 'bookings' }, 409)).current, 'none');
assert.equal(audit().length, lines, 'nothing is written');
assert.equal((await change({ email: 'mate@example.com', role: 'bookings', enabled: true, was: 'none' })).member.role, 'bookings');
// The other owner is faster by a moment: the row changes between the read and the write.
const prepare = DB.prepare;
let turn = 0;
DB.prepare = (query) => { if (query.includes('INSERT INTO booking_access') && !turn++) sql.exec("UPDATE booking_access SET role = 'admin' WHERE email = 'mate@example.com'"); return prepare(query); };
assert.equal((await change({ email: 'mate@example.com', enabled: false, was: 'bookings' }, 409)).current, 'admin');
DB.prepare = prepare;
assert.equal(sql.prepare("SELECT enabled FROM booking_access WHERE email = 'mate@example.com'").get().enabled, 1);
await grant('mate@example.com', 'bookings');
await grant('mate@example.com', 'bookings', false);

// Bad input never changes access.
const rows = sql.prepare('SELECT COUNT(*) AS n FROM booking_access').get().n;
await grant('x@example.com', 'owner', true, owner, 422);
await grant('x@example.com', 'superadmin', true, owner, 422);
await grant('not-an-email', 'admin', true, owner, 422);
await grant('a@b', 'admin', true, owner, 422);
await grant('owner@example.com', 'bookings', true, owner, 422);
await grant('retired@example.com', 'admin', true, owner, 422);
await call('/api/staff/access', { method: 'PUT', data: { email: 'x@example.com', role: 'admin', enabled: 'yes' }, headers: owner }, 422);
await call('/api/staff/access', { method: 'DELETE', headers: owner }, 405);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM booking_access').get().n, rows);

// A cross-site form cannot change access, even with the owner's session.
assert.equal((await request('/api/staff/access', { method: 'PUT', data: { email: 'evil@example.com', role: 'admin', enabled: true }, headers: owner, from: 'https://evil.example' })).status, 403);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM booking_access WHERE email='evil@example.com'").get().n, 0);

// A retired operator stays out even with an old admin row; a plain customer never reaches staff routes.
sql.prepare("INSERT INTO booking_access (email, enabled, role, updated_at) VALUES ('retired@example.com', 1, 'admin', '2026-01-01T00:00:00.000Z')").run();
assert.equal((await session(retired)).role, null);
await call('/api/staff/overview', { headers: retired }, 403);
await call('/api/staff/contact', { headers: alice }, 403);
assert.equal((await request('/staff', { headers: alice })).status, 403);
assert.equal((await request('/staff')).status, 303);
assert.equal((await request('/staff.html')).status, 308);

// GRADHARBOUR_OWNER_EMAIL can list several owners. Each has full access, none can be given a team role,
// and owners never appear in the team list. Removing an email from the setting ends its owner access.
env.GRADHARBOUR_OWNER_EMAIL = 'owner@example.com, Second.Owner@example.com';
const secondOwner = as('second', 'second.owner@example.com');
const second = await session(secondOwner);
assert.equal(second.role, 'owner');
assert.deepEqual([...second.can].sort(), ['apply', 'audit', 'automations', 'bookings', 'delete', 'export', 'knowledge', 'knowledge-publish', 'ops', 'service', 'service-access', 'service-control', 'settings', 'tasks', 'tasks-all', 'team', 'workflow']);
assert.equal((await session(owner)).role, 'owner');
await call('/api/staff/overview', { headers: secondOwner });
await grant('second.owner@example.com', 'admin', true, owner, 422);
await grant('owner@example.com', 'admin', true, secondOwner, 422);
const team = (await call('/api/staff/access', { headers: secondOwner })).members.map((member) => member.email);
assert.ok(!team.includes('owner@example.com') && !team.includes('second.owner@example.com'));
env.GRADHARBOUR_OWNER_EMAIL = 'owner@example.com';
assert.equal((await session(secondOwner)).role, null);
await call('/api/staff/overview', { headers: secondOwner }, 403);

// The database refuses roles the app does not know.
assert.throws(() => sql.prepare("INSERT INTO booking_access (email, enabled, role, updated_at) VALUES ('y@example.com', 1, 'owner', '2026-01-01T00:00:00.000Z')").run());
console.log('staff roles: all checks passed');
