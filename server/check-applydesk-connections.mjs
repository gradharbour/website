import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// ApplyJet Connections (spec 2026-12-15-apply-desk-connections-design.md): the Connections panel on the customer file, the one-time
// collect-login link, what the customer reads of it (nothing on the dashboard, no password in the copy of their data), Glassdoor as a
// by-hand job board, the removed account-access consent gate and the agents' per-customer lookup. Synthetic people only; the vault key
// is generated here.
const sql = new DatabaseSync(':memory:');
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
const KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, MAIL: { async send() { return { messageId: 'm' }; } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_PORTAL_VAULT_KEY: KEY, GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
const bookings = person('desk');
let ip = 10;
async function raw(path, { method = 'GET', data, headers = {}, client } = {}) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': client || '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await raw(path, options);
  const text = await response.text();
  const result = text ? JSON.parse(text) : null;
  assert.equal(response.status, status, (options.method || 'GET') + ' ' + path + ' ' + text.replace(/"password":"[^"]*"/, '"password":"..."'));
  result && Object.defineProperty(result, 'headers', { value: response.headers });
  return result;
}
const msg = (r) => r.error ?? r.message;
for (const id of ['owner', 'akshay', 'desk']) await call('/api/account', { method: 'POST', headers: person(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'akshay@example.com', role: 'admin', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });

const at = new Date().toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const profile = JSON.stringify({ name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin' });
function customer(id, { mailbox = true, name = 'Riya Test' } = {}) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', at);
  sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', '', '', '', '', ?)").run(id, name, at);
  sql.prepare('INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, ?, ?, ?)').run(id, 'active', '', profile, at);
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, day(-10), day(30), at, at);
  if (mailbox) sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES (?, ?, 'x', ?)").run(id, id + '.jobs@mail.example', at);
  return id;
}
const PW = 'Sup3r-Secret-pw-' + crypto.randomUUID();
const base = (id) => '/api/staff/candidates/' + id;
const connections = (id, headers = admin, status = 200) => call(base(id) + '/connections', { headers }, status);
const save = (id, data, headers = admin, status = 200) => call(base(id) + '/portal-accounts', { method: 'PUT', headers, data }, status);
const reveal = (id, accountId, headers = owner, status = 200) => call(base(id) + '/portal-accounts/' + accountId + '/reveal', { method: 'POST', headers, data: {} }, status);
const attention = (id, accountId, data, headers = admin, status = 200) => call(base(id) + '/portal-accounts/' + accountId + '/attention', { method: 'POST', headers, data }, status);
const rowOf = (list, site) => list.connections.find((row) => row.site === site);
const secretsIn = () => JSON.stringify([sql.prepare('SELECT * FROM staff_activity').all(), sql.prepare('SELECT * FROM applydesk_portal_accounts').all().map((r) => ({ ...r, secret_enc: undefined })),
  sql.prepare('SELECT * FROM applydesk_collect_links').all()]);

customer('c-a');
customer('c-b', { name: 'Ben Test' });
customer('c-nomail', { mailbox: false, name: 'No Mail' });

// ---------- 1. Glassdoor is a job board (by hand only), like LinkedIn and Indeed ----------
let seq = 0;
function role(candidateId, url, { state = 'ready-to-apply', route = null } = {}) {
  const id = 'm' + (++seq);
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, ?, 'Acme', 'Analyst', 'Dublin', ?, '', ?)").run(id, candidateId, url, at);
  sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES (?, ?, ?, 'tailored.pdf', 10, ?)").run('v-' + id, candidateId, id, at);
  sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
  sql.prepare('INSERT INTO applydesk_queue (match_id, candidate_id, state, route, state_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, candidateId, state, route, at, at);
  sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES (?, 'check', ?)").run('applydesk-open:' + id, at);
  return id;
}
const queueItem = async (id) => (await call('/api/staff/apply-queue', { headers: admin })).items.find((item) => item.matchId === id);
const boardUrls = ['https://www.glassdoor.com/job-listing/x-JV_1.htm', 'https://www.glassdoor.ie/job-listing/y-JV_2.htm', 'https://glassdoor.co.uk/job-listing/z',
  'https://www.glassdoor.com.au/job-listing/w', 'https://glassdoor.ca/Job/a'];
for (const url of boardUrls) assert.equal((await queueItem(role('c-b', url, { route: 'https://apply.example.com/x' }))).route, 'job-board', url);
for (const url of ['https://glassdoor.example.com/jobs/1', 'https://myglassdoor.com/jobs/2', 'https://careers.acme.example/glassdoor.com'])
  assert.notEqual((await queueItem(role('c-b', url))).route, 'job-board', url);
// Only the real domains are job boards: an explicit list, not any short top-level domain. Lookalikes are employer portals.
const realBoards = ['https://www.linkedin.com/jobs/view/9', 'https://ie.linkedin.com/jobs/view/9', 'https://www.indeed.com/viewjob?jk=1', 'https://ie.indeed.com/viewjob?jk=1',
  'https://www.indeed.co.uk/viewjob?jk=1', 'https://www.indeed.ca/viewjob?jk=1', 'https://www.indeed.de/viewjob?jk=1', 'https://www.indeed.co.in/viewjob?jk=1',
  'https://www.indeed.com.au/viewjob?jk=1', 'https://www.indeed.ie/viewjob?jk=1', 'https://www.glassdoor.fr/job-listing/1', 'https://www.glassdoor.nl/job-listing/1',
  'https://www.glassdoor.de/job-listing/1', 'https://www.glassdoor.co.in/job-listing/1', 'https://www.glassdoor.com.hk/job-listing/1', 'https://www.glassdoor.sg/job-listing/1',
  'https://www.glassdoor.be/job-listing/1', 'https://www.glassdoor.at/job-listing/1', 'https://www.glassdoor.ch/job-listing/1'];
const lookalikes = ['https://glassdoor.top/job/1', 'https://jobs.glassdoor.xyz/job/1', 'https://x.glassdoor.biz/job/1', 'https://glassdoor.co.zz/job/1',
  'https://indeed.top/viewjob', 'https://login.indeed.app/viewjob', 'https://indeed.co.zz/viewjob', 'https://www.linkedin.com.evil.com/jobs/1',
  'https://linkedin.co/jobs/1', 'https://www.glassdoor.com./job/1', 'https://www.indeed.com./viewjob', 'https://www.linkedin.com@evil.example/jobs/1',
  'https://indeed.com@indeed.top/viewjob'];
for (const url of realBoards) assert.equal((await queueItem(role('c-b', url, { route: 'https://apply.example.com/x' }))).route, 'job-board', 'a real board: ' + url);
for (const url of lookalikes) assert.notEqual((await queueItem(role('c-b', url))).route, 'job-board', 'a lookalike is not a board: ' + url);
// The cloud session's route is the queue route, so a Glassdoor session is by hand: "Approve and submit" refuses a job-board session.
sql.exec("UPDATE applydesk_queue SET state = 'closed' WHERE candidate_id = 'c-b'");

// ---------- 2. The account-access consent gate is gone: job-board take, list, Applied and reveal work without it ----------
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'account-access:%'").get().n, 0, 'no customer gave the old consent');
for (const url of ['https://www.linkedin.com/jobs/view/1', 'https://ie.indeed.com/viewjob?jk=2', 'https://www.glassdoor.ie/job-listing/3']) {
  const id = role('c-a', url);
  const item = await queueItem(id);
  assert.equal(item.route, 'job-board');
  assert.equal(item.blocked, null, 'no consent block in the list: ' + url);
  const taken = await call('/api/staff/apply-queue/' + id + '/take', { method: 'POST', headers: admin, data: {} });
  assert.equal(taken.item.takenBy, 'akshay@example.com', 'a job-board take works without consent: ' + url);
  await call('/api/staff/apply-queue/' + id + '/move', { method: 'POST', headers: admin, data: { to: 'applied', confirmation: 'REF-' + seq } });
  assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(id).state, 'applied');
}

// ---------- 3. Connections panel: rows, add/update, reveal, needs attention, remove ----------
await connections('c-a', bookings, 403);
await connections('c-a', person('stranger'), 403);
await connections('nobody', admin, 404);
let list = await connections('c-a');
assert.equal(list.vaultReady, true);
assert.deepEqual(list.connections.map((row) => row.site), ['job-email', 'linkedin', 'indeed', 'glassdoor', 'irishjobs', 'jobs-ie', 'gmail']);
assert.deepEqual(list.connections.map((row) => row.label), ['Job email (Gmail)', 'LinkedIn', 'Indeed', 'Glassdoor', 'IrishJobs', 'Jobs.ie', 'Gmail']);
assert.deepEqual([rowOf(list, 'job-email').status, rowOf(list, 'job-email').loginEmail], ['connected', 'c-a.jobs@mail.example'], 'the job Gmail comes from job-mailbox');
assert.ok(list.connections.slice(1).every((row) => row.status === 'not-set-up' && row.accountId === null));
assert.equal(rowOf(await connections('c-nomail'), 'job-email').status, 'not-set-up');
sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at, disconnected_at) VALUES ('c-nomail', 'gone@mail.example', 'x', ?, ?)").run(at, at);
assert.equal(rowOf(await connections('c-nomail'), 'job-email').status, 'needs-attention', 'a disconnected job Gmail needs attention');

// Add by site: the host comes from the site; the named job sites take the customer's own login email; the password is write-only.
await save('c-a', { site: 'glassdoor', loginEmail: 'riya.own@mail.example', password: PW }, bookings, 403);
await save('c-a', { site: 'monster', loginEmail: 'riya.own@mail.example', password: PW }, admin, 422);
await save('c-a', { site: 'job-email', loginEmail: 'riya.own@mail.example', password: PW }, admin, 422);
await save('c-a', { site: 'glassdoor', loginEmail: 'riya.own@mail.example', password: 'short' }, admin, 422);
const glass = (await save('c-a', { site: 'glassdoor', host: 'evil.example', loginEmail: 'riya.own@mail.example', password: PW })).account;
assert.equal(glass.host, 'glassdoor.com', 'a named site keeps its own host');
await save('c-a', { site: 'irishjobs', loginEmail: 'riya.own@mail.example', password: PW });
await save('c-a', { host: 'www.jobs.ie', loginEmail: 'riya.own@mail.example', password: PW });
await save('c-a', { site: 'linkedin', loginEmail: 'riya.own@mail.example', password: PW });
await save('c-a', { host: 'www.glassdoor.ie', loginEmail: 'riya.own@mail.example', password: PW + '-ie' });
await save('c-a', { site: 'other', host: 'careers.acme.example', loginEmail: 'someone@else.example', password: PW }, admin, 422);
await save('c-a', { site: 'other', host: 'Careers.Acme.Example', loginEmail: 'c-a.jobs@mail.example', password: PW });
list = await connections('c-a');
assert.deepEqual(list.connections.map((row) => row.site), ['job-email', 'linkedin', 'indeed', 'glassdoor', 'irishjobs', 'jobs-ie', 'gmail', 'other']);
assert.equal(list.connections.filter((row) => row.site === 'glassdoor').length, 1, 'glassdoor.ie and glassdoor.com are one account');
assert.equal(rowOf(list, 'other').host, 'careers.acme.example');
assert.equal(rowOf(list, 'other').label, 'careers.acme.example');
for (const site of ['linkedin', 'glassdoor', 'irishjobs', 'jobs-ie', 'other']) assert.equal(rowOf(list, site).status, 'connected', site);
assert.equal(rowOf(list, 'indeed').status, 'not-set-up');
assert.deepEqual(Object.keys(rowOf(list, 'glassdoor')).sort(), ['accountId', 'attentionAt', 'attentionReason', 'byHand', 'host', 'label', 'lastRevealedAt', 'lastRevealedBy',
  'lastUsedAt', 'loginEmail', 'madeAt', 'making', 'opens', 'receivedAt', 'site', 'state', 'status', 'updatedAt']);
assert.ok(!JSON.stringify(list).includes(PW), 'no password in the list');
assert.equal(sql.prepare("SELECT site FROM applydesk_portal_accounts WHERE host = 'glassdoor.com'").get().site, 'glassdoor');

// The apply pack offers an account only on the real site: a lookalike job link (planted by a feed) gets no account.
await save('c-a', { site: 'indeed', loginEmail: 'riya.own@mail.example', password: PW + '-indeed' });
const packOf = async (url) => {
  const id = role('c-a', url);
  await call('/api/staff/apply-queue/' + id + '/take', { method: 'POST', headers: admin, data: {} });
  return (await call('/api/staff/apply-queue/' + id + '/pack', { headers: admin })).pack.accounts.map((account) => account.host);
};
assert.deepEqual(await packOf('https://www.glassdoor.ie/job-listing/real'), ['glassdoor.com'], 'a real country domain gets the account');
assert.deepEqual(await packOf('https://uk.indeed.com/viewjob?jk=9'), ['indeed.com']);
for (const url of ['https://jobs.glassdoor.top/x', 'https://indeed.top/viewjob', 'https://www.linkedin.com.evil.com/jobs/1', 'https://www.glassdoor.com./job/1',
  'https://www.linkedin.com@evil.example/jobs/1']) assert.deepEqual(await packOf(url), [], 'no account offered on a lookalike: ' + url);
// An "Other portal" typed as a lookalike stays its own host; it is never turned into the real site.
for (const host of ['indeed.top', 'glassdoor.xyz', 'linkedin.com.evil.com']) {
  await save('c-a', { host, loginEmail: 'c-a.jobs@mail.example', password: PW });
  assert.deepEqual({ ...sql.prepare('SELECT site, host FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?').get('c-a', host) }, { site: 'other', host });
  sql.prepare('DELETE FROM applydesk_portal_accounts WHERE candidate_id = ? AND host = ?').run('c-a', host);
}
await call('/api/staff/candidates/c-a/portal-accounts/' + rowOf(await connections('c-a'), 'indeed').accountId, { method: 'DELETE', headers: admin });
sql.exec("UPDATE applydesk_queue SET state = 'closed' WHERE candidate_id = 'c-a'");

// Reveal keeps its rule: owner or admin, or the holder of a live take on this customer; it records who and when; it counts as used.
const glassId = rowOf(list, 'glassdoor').accountId;
await reveal('c-a', glassId, bookings, 403);
// The team member (bookings role) holds a live take on one of c-a's roles; queue takes are made by owners and admins or assigned.
const held = role('c-a', 'https://careers.acme.example/jobs/9');
sql.prepare("UPDATE applydesk_queue SET taken_by = 'desk@example.com', taken_at = ? WHERE match_id = ?").run(new Date().toISOString(), held);
assert.equal((await reveal('c-a', glassId, bookings)).password, PW + '-ie', 'the holder of a live take reveals');
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk2@example.com', role: 'bookings', enabled: true } });
await call('/api/account', { method: 'POST', headers: person('desk2') });
await reveal('c-a', glassId, person('desk2'), 403);
list = await connections('c-a');
assert.equal(rowOf(list, 'glassdoor').lastRevealedBy, 'desk@example.com');
assert.ok(rowOf(list, 'glassdoor').lastRevealedAt && rowOf(list, 'glassdoor').lastUsedAt);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Glassdoor password viewed'").get().n, 1);
// Last used also counts a take or a cloud session on a role for that site.
const liRole = role('c-a', 'https://www.linkedin.com/jobs/view/55');
assert.equal(rowOf(await connections('c-a'), 'linkedin').lastUsedAt, null);
await call('/api/staff/apply-queue/' + liRole + '/take', { method: 'POST', headers: admin, data: {} });
assert.ok(rowOf(await connections('c-a'), 'linkedin').lastUsedAt, 'a take on a LinkedIn role counts as using LinkedIn');
const ijRole = role('c-a', 'https://www.irishjobs.ie/job/77');
sql.prepare(`INSERT INTO applydesk_cloud_sessions (id, match_id, candidate_id, route, context_id, state, started_by, last_activity_at, created_at, updated_at)
  VALUES ('s1', ?, 'c-a', NULL, 'gh-1', 'closed', 'owner@example.com', ?, ?, ?)`).run(ijRole, '2026-12-14T10:00:00.000Z', at, at);
assert.equal(rowOf(await connections('c-a'), 'irishjobs').lastUsedAt, '2026-12-14T10:00:00.000Z', 'a cloud session on an IrishJobs role counts');
// Another customer's roles never count.
const otherLi = role('c-b', 'https://www.linkedin.com/jobs/view/56');
await call('/api/staff/apply-queue/' + otherLi + '/take', { method: 'POST', headers: admin, data: {} });
await save('c-b', { site: 'linkedin', loginEmail: 'ben.own@mail.example', password: PW + '-b' });
assert.equal(rowOf(await connections('c-b'), 'linkedin').lastUsedAt, sql.prepare('SELECT taken_at FROM applydesk_queue WHERE match_id = ?').get(otherLi).taken_at);
assert.equal(rowOf(await connections('c-b'), 'glassdoor').status, 'not-set-up', 'c-a\'s rows are not c-b\'s');

// Mark needs attention with a short reason; saving again clears it. Another customer's account id is 404.
await attention('c-a', glassId, { needsAttention: true, reason: 'Password changed' }, bookings, 403);
await attention('c-a', glassId, { needsAttention: true, reason: '' }, admin, 422);
await attention('c-a', glassId, { needsAttention: true, reason: 'x'.repeat(201) }, admin, 422);
await attention('c-b', glassId, { needsAttention: true, reason: 'Account locked' }, admin, 404);
await attention('c-a', glassId, { needsAttention: true, reason: 'Account locked' });
let glassRow = rowOf(await connections('c-a'), 'glassdoor');
assert.deepEqual([glassRow.status, glassRow.attentionReason], ['needs-attention', 'Account locked']);
assert.ok(glassRow.attentionAt);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Glassdoor account marked needs attention' AND details NOT LIKE '%locked%'").get().n, 1, 'audited without the reason text');
await attention('c-a', glassId, { needsAttention: false });
assert.equal(rowOf(await connections('c-a'), 'glassdoor').status, 'connected');
await attention('c-a', glassId, { needsAttention: true, reason: 'Password changed' });
await save('c-a', { site: 'glassdoor', loginEmail: 'riya.own@mail.example', password: PW + '-new' });
glassRow = rowOf(await connections('c-a'), 'glassdoor');
assert.deepEqual([glassRow.status, glassRow.attentionReason], ['connected', null], 'Update clears needs attention');

// Remove: the row is Not set up again.
const jobsIe = rowOf(await connections('c-a'), 'jobs-ie').accountId;
await call(base('c-a') + '/portal-accounts/' + jobsIe, { method: 'DELETE', headers: admin });
assert.equal(rowOf(await connections('c-a'), 'jobs-ie').status, 'not-set-up');

// ---------- 4. Collect-login link: one customer, one site, 48 hours, single use, stored as a hash ----------
const links = (id, data, headers = admin, status = 200) => call(base(id) + '/collect-links', { method: 'POST', headers, data }, status);
await links('c-a', { site: 'linkedin' }, bookings, 403);
await links('c-a', { site: 'job-email' }, admin, 422);
await links('c-a', { site: 'monster' }, admin, 422);
await links('c-a', { site: 'other', host: 'not a host' }, admin, 422);
await links('c-a', { site: 'gmail' }, admin, 422); // the password of a mailbox never comes with a link: the customer connects it with Google
await links('nobody', { site: 'linkedin' }, admin, 404);
const made = await links('c-a', { site: 'indeed' });
assert.match(made.url, /^https:\/\/gradharbour\.example\/collect-login#[A-Za-z0-9_-]{43}$/);
const token = made.url.split('#')[1];
assert.ok(Date.parse(made.link.expiresAt) - Date.now() > 47.9 * 3600000 && Date.parse(made.link.expiresAt) - Date.now() <= 48 * 3600000, '48 hours');
const stored = sql.prepare('SELECT * FROM applydesk_collect_links WHERE id = ?').get(made.link.id);
assert.match(stored.token_hash, /^[0-9a-f]{64}$/);
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM applydesk_collect_links').all()).includes(token), 'the token itself is never stored');
assert.deepEqual((await connections('c-a')).links.map((link) => [link.site, link.id]), [['indeed', made.link.id]], 'the panel lists the open link');
assert.ok(!JSON.stringify(await connections('c-a')).includes(token), 'the panel never shows the token again');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Login collect link made for Indeed'").get().n, 1);

// The public page: no-store and noindex, no sign-in needed.
const page = await raw('/collect-login');
assert.equal(page.status, 200);
assert.match(page.headers.get('cache-control'), /no-store/);
assert.match(page.headers.get('x-robots-tag'), /noindex/);
assert.match(page.headers.get('referrer-policy'), /no-referrer/);
const html = await page.text();
assert.match(html, /<meta name="robots" content="noindex/);
assert.doesNotMatch(html, /placeholder=/, 'labels only, no example text in the boxes');

const CHECK = '/api/collect-login/check';
const SEND = '/api/collect-login';
const GONE = 'This link has expired or was already used. Ask GradHarbour for a new one.';
assert.equal(msg(await call(CHECK, { method: 'POST', data: { token: 'x'.repeat(43) } }, 410)), GONE);
assert.equal(msg(await call(CHECK, { method: 'POST', data: { token: 'short' } }, 410)), GONE);
const checked = await call(CHECK, { method: 'POST', data: { token } });
assert.deepEqual(Object.keys(checked).sort(), ['expiresAt', 'site']);
assert.equal(checked.site, 'Indeed', 'only the site name, never the customer');
await call(SEND, { method: 'POST', data: { token, loginEmail: 'not an email', password: PW } }, 422);
await call(SEND, { method: 'POST', data: { token, loginEmail: 'riya.own@mail.example', password: 'short' } }, 422);
assert.equal(sql.prepare('SELECT used_at FROM applydesk_collect_links WHERE id = ?').get(made.link.id).used_at, null, 'a bad form does not use the link');
const sent = await call(SEND, { method: 'POST', data: { token, loginEmail: 'Riya.Own@mail.example', password: PW + '-collected' } });
assert.deepEqual(sent, { saved: true, site: 'Indeed' });
assert.equal(msg(await call(SEND, { method: 'POST', data: { token, loginEmail: 'riya.own@mail.example', password: PW + '-again' } }, 410)), GONE, 'single use');
assert.equal(msg(await call(CHECK, { method: 'POST', data: { token } }, 410)), GONE);
list = await connections('c-a');
const indeedRow = rowOf(list, 'indeed');
assert.deepEqual([indeedRow.status, indeedRow.loginEmail], ['connected', 'riya.own@mail.example']);
assert.ok(indeedRow.receivedAt, 'the panel shows Received');
assert.deepEqual(list.links, [], 'a used link leaves the open list');
assert.equal((await reveal('c-a', indeedRow.accountId)).password, PW + '-collected', 'saved straight into the vault');
assert.equal(rowOf(await connections('c-b'), 'indeed').status, 'not-set-up', 'only the link\'s own customer gets it');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Indeed login received from the customer' AND candidate_id = 'c-a'").get().n, 1);

// Expiry: past 48 hours the link is dead, and a new link for the same customer and site replaces the old one.
const old = await links('c-b', { site: 'linkedin' });
sql.prepare('UPDATE applydesk_collect_links SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), old.link.id);
assert.equal(msg(await call(SEND, { method: 'POST', data: { token: old.url.split('#')[1], loginEmail: 'ben.own@mail.example', password: PW } }, 410)), GONE);
const first = await links('c-b', { site: 'glassdoor' });
const second = await links('c-b', { site: 'glassdoor' });
await call(CHECK, { method: 'POST', data: { token: first.url.split('#')[1] } }, 410);
await call(CHECK, { method: 'POST', data: { token: second.url.split('#')[1] } });
assert.deepEqual((await connections('c-b')).links.map((link) => link.id), [second.link.id]);
// Wrong customer: c-a's panel cannot cancel c-b's link.
await call(base('c-a') + '/collect-links/' + second.link.id, { method: 'DELETE', headers: admin }, 404);
await call(base('c-b') + '/collect-links/' + second.link.id, { method: 'DELETE', headers: bookings }, 403);
await call(base('c-b') + '/collect-links/' + second.link.id, { method: 'DELETE', headers: admin });
await call(CHECK, { method: 'POST', data: { token: second.url.split('#')[1] } }, 410);
// An "Other portal" link uses the job-email rule for the login email.
const portal = await links('c-b', { site: 'other', host: 'jobs.initech.example' });
await call(SEND, { method: 'POST', data: { token: portal.url.split('#')[1], loginEmail: 'ben.own@mail.example', password: PW } }, 422);
await call(SEND, { method: 'POST', data: { token: portal.url.split('#')[1], loginEmail: 'c-b.jobs@mail.example', password: PW } });
assert.equal(rowOf(await connections('c-b'), 'other').host, 'jobs.initech.example');
// A customer asking for deletion cannot receive anything more.
const late = await links('c-b', { site: 'irishjobs' });
sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('c-b', at);
await call(SEND, { method: 'POST', data: { token: late.url.split('#')[1], loginEmail: 'ben.own@mail.example', password: PW } }, 410);
sql.prepare("DELETE FROM service_deletion_requests WHERE candidate_id = 'c-b'").run();

// Rate limit: the public routes share the per-network form limit (10 tries in 15 minutes).
const client = '198.51.100.7';
for (let i = 0; i < 10; i += 1) await call(CHECK, { method: 'POST', client, data: { token: 'y'.repeat(43) } }, 410);
await call(CHECK, { method: 'POST', client, data: { token: 'y'.repeat(43) } }, 429);
// The link is built only from the configured site address (GRADHARBOUR_ACCOUNT_ORIGIN), never from the request's host.
for (const value of [undefined, '', 'not a url', 'ftp://gradharbour.example', 'http://gradharbour.example']) {
  if (value === undefined) delete env.GRADHARBOUR_ACCOUNT_ORIGIN; else env.GRADHARBOUR_ACCOUNT_ORIGIN = value;
  const before = sql.prepare('SELECT COUNT(*) AS n FROM applydesk_collect_links').get().n;
  await links('c-a', { site: 'linkedin' }, admin, 503);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_collect_links').get().n, before, 'no link is made without a site address: ' + value);
}
env.GRADHARBOUR_ACCOUNT_ORIGIN = 'https://gradharbour.example/';
assert.match((await links('c-a', { site: 'linkedin' })).url, /^https:\/\/gradharbour\.example\/collect-login#/, 'a trailing slash is fine');
env.GRADHARBOUR_ACCOUNT_ORIGIN = 'http://localhost:8942';
assert.match((await links('c-a', { site: 'linkedin' })).url, /^http:\/\/localhost:8942\/collect-login#/, 'plain http only for a local test copy');
env.GRADHARBOUR_ACCOUNT_ORIGIN = 'https://gradharbour.example';
// Without the vault key the link routes are closed.
delete env.GRADHARBOUR_PORTAL_VAULT_KEY;
await call(CHECK, { method: 'POST', data: { token } }, 503);
await links('c-a', { site: 'linkedin' }, admin, 503);
assert.equal((await connections('c-a')).vaultReady, false, 'the panel still lists rows (no secrets) without the key');
env.GRADHARBOUR_PORTAL_VAULT_KEY = KEY;

// ---------- 5. Customer: no login on the dashboard, and the copy of their own data names the sites without a password ----------
assert.deepEqual((await connections('c-a')).connections.map((row) => [row.site, row.status]), [['job-email', 'connected'], ['linkedin', 'connected'],
  ['indeed', 'connected'], ['glassdoor', 'connected'], ['irishjobs', 'connected'], ['jobs-ie', 'not-set-up'], ['gmail', 'not-set-up'], ['other', 'connected']]);
await attention('c-a', glassId, { needsAttention: true, reason: 'Account locked' });
for (const path of ['/api/progress', '/api/me/details']) {
  const text = JSON.stringify(await call(path, { headers: person('c-a') }));
  assert.doesNotMatch(text, /riya\.own|Sup3r|password|jobAccounts|not-set-up/i, path + ' has no login');
  assert.doesNotMatch(text, /needs-attention|Account locked/i, path + ' does not say what the team has to repair');
}
const { mailbox } = await call('/api/me/details', { headers: person('c-a') });
assert.deepEqual([mailbox.address, mailbox.connected], ['c-a.jobs@mail.example', true], 'the job email is the one connection the customer reads');
const copy = await call('/api/application-service/export', { headers: person('c-a') });
assert.deepEqual(copy.jobAccounts.map((row) => row.site).sort(), ['glassdoor', 'indeed', 'irishjobs', 'linkedin', 'other']);
assert.doesNotMatch(JSON.stringify(copy.jobAccounts), /Sup3r|password|secret/i, 'no password in the copy, not even the sealed one');
await call('/api/account', { method: 'POST', headers: person('c-fresh') });
assert.ok((await connections('c-fresh')).connections.every((row) => row.status === 'not-set-up'), 'a new customer has none');

// ---------- 6. Agents read one customer's connections, by that customer's id and email only ----------
const { key } = await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'apply-bot' } }, 201);
const agent = (id, email) => call('/api/agent/people/' + id + '/connections', { headers: { authorization: 'Bearer ' + key, 'x-candidate-email': email } }, 200);
const seen = await agent('c-a', 'c-a@example.com');
assert.deepEqual(seen.connections.map((row) => row.site), ['job-email', 'linkedin', 'indeed', 'glassdoor', 'irishjobs', 'jobs-ie', 'other']);
assert.ok(!JSON.stringify(seen).includes('ben.own') && !JSON.stringify(seen).includes(PW), 'only this customer, no password');
assert.ok(!JSON.stringify(seen).includes('gmail"'), 'and nothing about a saved log-in for the mailbox: only a person uses it');
await call('/api/agent/people/c-a/connections', { headers: { authorization: 'Bearer ' + key, 'x-candidate-email': 'c-b@example.com' } }, 404);
await call('/api/agent/people/c-a/connections', { headers: { 'x-candidate-email': 'c-a@example.com' } }, 401);

// ---------- 7. Nothing secret anywhere it should not be; deleting a customer removes the links ----------
assert.ok(!secretsIn().includes('Sup3r-Secret'), 'no password in the audit, the vault columns or the links');
await links('c-b', { site: 'linkedin' });
sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('c-b', at);
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'c-b' } });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_collect_links WHERE candidate_id = 'c-b'").get().n, 0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE id = 'c-b'").get().n, 0);

console.log('ApplyJet connections checks passed.');
