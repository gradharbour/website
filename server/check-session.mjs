import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// The log-in check reads session, account and role in one statement (accountStanding, account-auth.mjs), and with them the order a teammate gave
// the menu. Before 25 Dec 2026 they were three, one after the other. Nobody may see more or less than with the three: here every kind of person
// asks for every kind of page, once at the worker as it is and once at the same worker with the old three functions put back, and the two
// answers must be the same.
const source = (await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const OLD = {
  accountUser: `async function accountUser(request,env,url) {
  if (!usesDirectAccountSignIn(env)) return getUser(request,env);
  if (!accountSignInSettings(env,url)) return null;
  const token=accountCookieToken(request,ACCOUNT_SESSION_COOKIE);
  if (!token) return null;
  const session=await stmt(env.DB,'SELECT account_id,email,name FROM account_sessions WHERE token_hash=? AND expires_at>?',
    await serviceHex(jobEncoder.encode(token)),now()).first();
  if (!session) return null;
  const identity=accountIdentity(env,session.account_id,session.email,session.name);
  return await accountPilotAccess(env,identity) ? identity : null;
}`,
  canonicalUser: `async function canonicalUser(env, user) {
  if (!user) return user;
  const existing = await stmt(env.DB, 'SELECT id FROM candidates WHERE email = ? COLLATE NOCASE AND id <> ? LIMIT 1', user.email, user.id).first();
  return existing ? { ...user, id: existing.id } : user;
}`,
  operationsRole: `async function operationsRole(env, user) {
  if (user.isOwner) return 'owner';
  if (isRetiredOperator(env, user.email)) return null;
  const grant = await stmt(env.DB, 'SELECT enabled, role FROM booking_access WHERE email = ?', user.email).first();
  if (grant) return grant.enabled === 1 && STAFF_ROLES.includes(grant.role) ? grant.role : null;
  return legacyBookingAccounts(env).includes(user.email) ? 'bookings' : null;
}`,
};
let before = source;
for (const [name, text] of Object.entries(OLD)) {
  const found = before.match(new RegExp('^async function ' + name + '\\([\\s\\S]*?^}$', 'm'));
  assert(found, name + ' is in the worker');
  assert.notEqual(found[0], text, name + ' reads in one step');
  before = before.replace(found[0], () => text);
}
const load = async (name, text) => { const file = new URL('../dist/server/' + name, import.meta.url); await writeFile(file, text); return import(file.href).finally(() => unlink(file)); };
const workers = { now: (await load('_session-now.mjs', source)).default, before: (await load('_session-before.mjs', before)).default };

const migrations = new URL('../drizzle/', import.meta.url);
const schema = await Promise.all((await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort().map((name) => readFile(new URL(name, migrations), 'utf8')));
const origin = 'https://gradharbour.example', later = new Date(Date.now() + 3600000).toISOString(), over = new Date(Date.now() - 1000).toISOString(), at = '2026-12-01T10:00:00.000Z';
let calls = 0;
function database() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const text of schema) sql.exec(text);
  class Statement {
    constructor(query, args = []) { this.query = query; this.args = args; }
    bind(...args) {
      const indexed = [];
      const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
      return new Statement(query, indexed.length ? indexed : args);
    }
    read() {
      const prepared = sql.prepare(this.query);
      if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
      return { success: true, results: [], meta: prepared.run(...this.args) };
    }
    async first() { calls += 1; return this.read().results[0] || null; }
    async all() { calls += 1; return this.read(); }
    async run() { calls += 1; return this.read(); }
  }
  const DB = { prepare: (query) => new Statement(query), async batch(queries) {
    calls += 1;
    sql.exec('BEGIN');
    try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
  } };
  return { sql, DB };
}

// ---------- Who asks ----------
const tokens = new Map();
const token = (name) => tokens.get(name) ?? tokens.set(name, randomBytes(32).toString('base64url')).get(name);
const PEOPLE = [ // name, account id, email, what is on record
  ['a customer', 'cara', 'cara@example.com', { candidate: 'cara' }],
  ['a customer without a record yet', 'google:1', 'new@example.com', {}],
  ['a customer who logs in the other way', 'google:2', 'dan@example.com', { candidate: 'dan' }],
  ['the same with capitals in the record', 'google:3', 'eve@example.com', { candidate: 'eve', as: 'Eve@Example.com' }],
  ['an ended session', 'fay', 'fay@example.com', { candidate: 'fay', until: over }],
  ['the session of a deleted account', 'gone', 'gone@example.com', {}],
  ['a closed account, its deletion asked for', 'hal', 'hal@example.com', { candidate: 'hal', closing: true }],
  ['an owner by variable', 'google:9', 'owner@example.com', {}],
  ['an owner who is a customer too', 'google:10', 'second.owner@example.com', { candidate: 'ownerself' }],
  ['an admin', 'google:11', 'mate@example.com', { team: ['admin', 1] }],
  ['a teammate for bookings', 'google:12', 'desk@example.com', { team: ['bookings', 1] }],
  ['a teammate who was removed', 'google:13', 'left@example.com', { team: ['admin', 0] }],
  ['a removed teammate who is a customer', 'google:14', 'leftcustomer@example.com', { team: ['admin', 0], candidate: 'lc' }],
  ['a teammate who is a customer too', 'google:15', 'both@example.com', { team: ['admin', 1], candidate: 'both' }],
  ['an invitation in other letters', 'google:16', 'invited@example.com', { team: ['admin', 1], invite: 'Invited@Example.com' }],
  ['a teammate by variable', 'google:17', 'legacy@example.com', {}],
  ['a teammate by variable who was removed', 'google:18', 'legacyleft@example.com', { team: ['bookings', 0] }],
  ['a former owner', 'google:19', 'former@example.com', { team: ['admin', 1] }],
];
const seed = ({ sql }) => {
  const put = (query, ...args) => sql.prepare(query).run(...args);
  for (const [name, id, email, { candidate, as = email, until = later, closing, team, invite = email }] of PEOPLE) {
    if (candidate) put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', candidate, as, at);
    if (closing) put('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)', candidate, at);
    if (team) put("INSERT INTO booking_access (email, enabled, role, granted_by, updated_at) VALUES (?, ?, ?, 'owner@example.com', ?)", invite, team[1], team[0], at);
    put('INSERT INTO account_sessions VALUES (?, ?, ?, ?, ?)', createHash('sha256').update(token(name)).digest('hex'), id, email, 'Name of ' + id, until);
  }
};
const ASKERS = [['nobody', {}], ['a wrong cookie', { cookie: '__Host-gh_session=' + 'x'.repeat(43) }], ['a broken cookie', { cookie: '__Host-gh_session=<b>' }],
  ...PEOPLE.map(([name]) => [name, { cookie: '__Host-gh_session=' + token(name) }])];
const PAGES = ['/api/session', '/api/changes', '/api/support', '/api/progress', '/api/me/details', '/api/staff/changes', '/api/staff/overview', '/api/staff/tasks', '/api/staff/contact', '/api/staff/access', '/api/staff/candidates/cara/file',
  '/api/staff/candidates/cara/view/session', '/api/staff/crm/settings', '/api/staff/crm/person?email=cara@example.com', '/api/staff/whatsapp', '/api/staff/application-service', '/api/staff/candidates/cara/portal-accounts', '/dashboard', '/dashboard?customer=cara', '/staff', '/login', '/login?area=staff',
  '/staff-tasks.js', '/portal.js'];
const CHANGES = [['/api/staff/access', 'PUT', { email: 'x@example.com', role: 'admin', enabled: true }], ['/api/staff/tasks', 'POST', { title: 'A task' }], ['/api/support', 'POST', { message: 'Hello there' }], ['/api/staff/candidates/cara/deliverables', 'PUT', { service: 'cv', status: 'delivered' }],
  ['/api/staff/crm/settings', 'PUT', { key: 'nothing', value: 1 }]];
// Ids, moments and tracking numbers differ from one run to the next.
const plain = (text) => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<id>').replace(/T\d{6}-[0-9A-Z]{8}/g, '<tracking>').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<moment>').replace(/\b1\d{12}\b/g, '<moment>');
let ip = 1;
async function answer(worker, env, path, { headers = {}, method = 'GET', data } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, accept: '*/*', 'CF-Connecting-IP': '198.51.' + (100 + (ip >> 8)) + '.' + (ip++ % 250 + 1), ...headers, ...(data ? { 'content-type': 'application/json' } : {}) }, body: data && JSON.stringify(data) }), env);
  return { status: response.status, location: response.headers.get('location'), body: plain(await response.text()) };
}
const base = { GRADHARBOUR_OWNER_EMAIL: 'owner@example.com,second.owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'legacy@example.com,legacyleft@example.com', GRADHARBOUR_RETIRED_OPERATOR_EMAILS: 'former@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin };
const google = { ...base, GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'session-check-client', GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'session-check-secret' };
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);

const table = [];
let asked = 0;
async function compare(settings, askers, label) {
  const homes = Object.fromEntries(Object.keys(workers).map((side) => { const home = database(); seed(home); return [side, home]; }));
  const both = async (path, options) => { const out = {}; for (const side of Object.keys(workers)) out[side] = await answer(workers[side], { ...settings, DB: homes[side].DB }, path, options); asked += 1; return out; };
  for (const [name, headers] of askers) {
    const row = [];
    for (const path of PAGES) { const { now, before } = await both(path, { headers }); assert.deepEqual(now, before, label + ', ' + name + ': ' + path); row.push(now.status); }
    for (const [path, method, data] of CHANGES) { const { now, before } = await both(path, { headers, method, data }); assert.deepEqual(now, before, label + ', ' + name + ': ' + method + ' ' + path); row.push(now.status); }
    table.push([label, name, row.join(' ')]);
  }
  return { homes, both };
}
{
  const { homes, both } = await compare(google, ASKERS, 'log-in with Google or email');
  const statusOf = (name) => table.find((row) => row[1] === name)[2].split(' ').map(Number);
  const place = (path) => PAGES.indexOf(path);
  // The table is not empty of meaning: who is let in where.
  const may = (path) => ASKERS.map(([name]) => name).filter((name) => statusOf(name)[place(path)] === 200);
  assert.deepEqual(may('/api/staff/access'), ['an owner by variable', 'an owner who is a customer too']);
  assert.deepEqual(may('/api/staff/overview'), ['an owner by variable', 'an owner who is a customer too', 'an admin', 'a teammate who is a customer too']);
  assert.deepEqual(may('/api/staff/changes'), ['an owner by variable', 'an owner who is a customer too', 'an admin', 'a teammate for bookings', 'a teammate who is a customer too', 'a teammate by variable']);
  assert.deepEqual(['nobody', 'a wrong cookie', 'a broken cookie', 'an ended session'].map((name) => statusOf(name)[place('/api/support')]), [401, 401, 401, 401]);
  // A role that changed a moment ago counts at the next request, and so does an account that was closed.
  const cookie = (name) => ({ headers: { cookie: '__Host-gh_session=' + token(name) } });
  const everywhere = (query, ...args) => { for (const { sql } of Object.values(homes)) sql.prepare(query).run(...args); };
  const same = async (name, path, status, label) => { const { now, before } = await both(path, cookie(name)); assert.deepEqual(now, before, label); assert.equal(now.status, status, label); };
  await same('an admin', '/api/staff/overview', 200, 'still an admin');
  everywhere("UPDATE booking_access SET role = 'bookings' WHERE email = 'mate@example.com'");
  await same('an admin', '/api/staff/overview', 403, 'made a booking teammate a moment ago');
  await same('an admin', '/api/staff/contact', 200, 'made a booking teammate a moment ago');
  everywhere("UPDATE booking_access SET enabled = 0 WHERE email = 'mate@example.com'");
  await same('an admin', '/api/staff/contact', 403, 'removed a moment ago');
  await same('an admin', '/staff-tasks.js', 404, 'removed a moment ago');
  everywhere("UPDATE booking_access SET enabled = 1, role = 'admin' WHERE email = 'mate@example.com'");
  await same('an admin', '/api/staff/overview', 200, 'back a moment ago');
  everywhere("DELETE FROM account_sessions WHERE account_id = 'cara'");
  await same('a customer', '/api/support', 401, 'logged out everywhere a moment ago');
  everywhere('INSERT INTO account_sessions VALUES (?, ?, ?, ?, ?)', createHash('sha256').update(token('late')).digest('hex'), 'google:20', 'late@example.com', 'Late', later);
  await same('late', '/api/support', 200, 'no record yet');
  everywhere("INSERT INTO candidates (id, email, created_at) VALUES ('made', 'late@example.com', ?)", at);
  everywhere("INSERT INTO support_messages (id, candidate_id, message, created_at) VALUES ('s-late', 'made', 'Hello', ?)", at);
  await same('late', '/api/support', 200, 'the record came a moment ago');

  // What it saves: calls of the log-in check alone.
  const cost = async (name, path) => { const out = []; for (const side of ['before', 'now']) { calls = 0; await answer(workers[side], { ...google, DB: homes[side].DB }, path, cookie(name)); out.push(calls); } return out; };
  const [was, is] = await cost('an admin', '/api/session');
  assert.deepEqual([was, is], [4, 1], 'session, account, role and the order of the menu: four calls before, one now');
  assert.deepEqual(await cost('an admin', '/staff-tasks.js'), [2, 1], 'each script of the team page');
}
// With the hosting platform's log-in there is no session of ours: account and role in one statement.
const platform = { ...base, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers' };
await compare(platform, [['nobody', {}], ...PEOPLE.map(([name, id, email]) => [name, { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email }])], "the platform's log-in");
// The private pilot lets in only invited people.
await compare({ ...google, GRADHARBOUR_MODE: 'pilot' }, ASKERS, 'the private pilot, not set up');
await compare({ ...google, GRADHARBOUR_MODE: 'pilot', GRADHARBOUR_CONTROLLED_PILOT: JSON.stringify({ board: 'demo', jobId: 1, candidate: 'cara@example.com', mailbox: 'jobs@example.com', recruiter: 'hr@example.com', employer: 'Demo' }) }, ASKERS, 'the private pilot');

// The team line beside a person's object is old after a second: a request that waited for something slow asks again.
{
  const { __probe: { accountStanding, operationsRole } } = await load('_session-probe.mjs', source.replace('export default createWorker(', 'export const __probe = { accountStanding, operationsRole };\nexport default createWorker('));
  const { sql, DB } = database();
  sql.prepare("INSERT INTO booking_access (email, enabled, role, updated_at) VALUES ('mate@example.com', 1, 'admin', ?)").run(at);
  const user = { id: 'google:11', email: 'mate@example.com', isOwner: false }, real = Date.now;
  assert.equal(await operationsRole({ DB }, user), 'admin');
  sql.exec('UPDATE booking_access SET enabled = 0');
  assert.equal(await operationsRole({ DB }, user), 'admin', 'the same moment');
  try { Date.now = () => real() + 1001; assert.equal(await operationsRole({ DB }, user), null, 'a second later it is read again'); } finally { Date.now = real; }
  assert.deepEqual(Object.keys(user), ['id', 'email', 'isOwner'], 'nothing of it is on the object that goes to the page');
  assert(accountStanding);
}
if (process.env.TABLE) { console.log(PAGES.concat(CHANGES.map(([path, method]) => method + ' ' + path)).join(' | ')); for (const row of table) console.log(row.join(' | ')); }
console.log('Session check passed: ' + asked + ' questions of ' + table.length + ' kinds of people had the same answer with one statement as with three.');
