import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// The levels of access of the team (ROLE_CAN and staffNeed in server/staff.mjs, server/apply-level.mjs): every route with every level, and what
// somebody with "Applications" gets to know: the roles they have or may take, and nothing about any other customer.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) { return new Statement(this.query, args); }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { return this.read().results[0] || null; }
  async all() { return this.read(); }
  async run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const PDF = new TextEncoder().encode('%PDF-1.4 one page');
const BUCKET = { async put() {}, async delete() {}, async get() { return { body: PDF, size: PDF.length, arrayBuffer: async () => PDF.slice().buffer }; } };
const origin = 'https://gradharbour.example';
const env = { DB, BUCKET, GRADHARBOUR_OWNER_EMAIL: 'olga@example.com', GRADHARBOUR_ACCOUNT_SIGN_IN: 'google', GRADHARBOUR_ACCOUNT_ORIGIN: origin, GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID: 'levels-check-client',
  GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET: 'levels-check-secret', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com',
  GRADHARBOUR_PORTAL_VAULT_KEY: randomBytes(32).toString('base64url') };
globalThis.fetch = async (url) => assert.fail('No outside service is called: ' + url);
const iso = (hours = 0) => new Date(Date.now() - hours * 3600000).toISOString();
const put = (table, row) => sql.prepare(`INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
const one = (query, ...args) => { const row = sql.prepare(query).get(...args); return row && { ...row }; };
function person(id) {
  const token = randomBytes(32).toString('base64url'), email = id + '@example.com';
  put('account_sessions', { token_hash: createHash('sha256').update(token).digest('hex'), account_id: id, email, name: id, expires_at: '2099-12-31T00:00:00.000Z' });
  return '__Host-gh_session=' + token;
}
let ip = 1;
async function ask(cookie, path, { method, data, see } = {}) {
  const response = await worker.fetch(new Request(origin + path, { method: method || (data ? 'POST' : 'GET'), headers: { origin, accept: 'application/json', 'CF-Connecting-IP': '198.51.' + (100 + (ip >> 8)) + '.' + (ip++ % 250 + 1), cookie,
    ...(data ? { 'content-type': 'application/json' } : {}), ...(see ? { 'x-gh-see': see } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  return { status: response.status, text: await response.text(), headers: response.headers };
}
async function call(cookie, path, { status = 200, ...rest } = {}) {
  const { status: got, text } = await ask(cookie, path, rest);
  assert.equal(status === 200 && got === 201 ? 200 : got, status, (rest.method || (rest.data ? 'POST' : 'GET')) + ' ' + path + ': ' + text.slice(0, 300));
  return text && text[0] === '{' ? JSON.parse(text) : text;
}

// Olga is the owner, Anna an admin, Bea has Bookings, Ava and Abe have Applications. Nora had access and has none any more.
for (const [email, enabled, role, access] of [['anna', 1, 'admin', ''], ['bea', 1, 'bookings', ''], ['ava', 1, 'bookings', 'applications'], ['abe', 1, 'bookings', 'applications'], ['nora', 0, 'bookings', 'applications']])
  put('booking_access', { email: email + '@example.com', enabled, role, access, updated_at: iso(900) });
const [olga, anna, bea, ava, abe, nora, carla] = ['olga', 'anna', 'bea', 'ava', 'abe', 'nora', 'c1'].map(person);
// Three customers: the first has a lead, the second none, the third is paused.
for (const [id, name, mode, lead] of [['c1', 'Carla Lead', 'active', 'anna@example.com'], ['c2', 'Dervla Free', 'active', null], ['c3', 'Paul Paused', 'paused', null]]) {
  put('candidates', { id, email: id + '@example.com', created_at: iso(900), lead_email: lead });
  put('candidate_profiles', { candidate_id: id, name, location: 'Dublin', education_level: 'x', target_roles: 'x', skills: 'x', employment_preferences: 'x', updated_at: iso(900) });
  put('application_permissions', { candidate_id: id, mode, revision: 1, cv_id: 'own-' + id, profile_json: JSON.stringify({ name, visaExpiry: '2099-01-01', phone: '+35387000' + id }), updated_at: iso(900) });
  put('customer_services', { id: 'service-' + id, candidate_id: id, service: 'application-support', purchased_on: '2026-10-01', expires_on: '2099-10-01', granted_by: 'olga@example.com', granted_at: iso(900), updated_by: 'olga@example.com', updated_at: iso(900) });
  put('candidate_cvs', { candidate_id: id, id: 'own-' + id, filename: 'own.pdf', bytes: 9, created_at: iso(900) });
  put('job_mailboxes', { candidate_id: id, address: id + '.jobs@mail.example', encrypted_token: 'x', connected_at: iso(900) });
  put('support_messages', { id: 'message-' + id, candidate_id: id, message: 'A question of ' + name, created_at: iso(1) });
}
function role(id, customer, host, queue = {}, decision = 'approved') {
  put('matches', { id, candidate_id: customer, company: 'Company ' + id, role: 'Analyst', location: 'Dublin', url: 'https://' + host + '/jobs/' + id, notes: '', decision, created_at: iso(50), decided_at: decision === 'pending' ? null : iso(49) });
  put('application_cv_versions', { id: 'cv-' + id, candidate_id: customer, match_id: id, filename: id + '.pdf', bytes: 9, created_at: iso(48), cover_letter_text: 'Letter for ' + id, run_id: null });
  sql.prepare('UPDATE matches SET review_cv_id = ? WHERE id = ?').run('cv-' + id, id);
  put('applydesk_queue', { match_id: id, candidate_id: customer, state: 'ready-to-apply', state_at: iso(1), updated_at: iso(1), ...queue });
}
role('free', 'c2', 'portal-a.example');
role('given', 'c1', 'portal-b.example', { assignee_email: 'ava@example.com' });
role('leads', 'c1', 'portal-c.example');
role('abes', 'c2', 'portal-d.example', { state: 'needs-person', reason: 'captcha', assignee_email: 'abe@example.com' });
role('undecided', 'c2', 'portal-e.example', { state: 'ready-to-decide', assignee_email: 'ava@example.com' }, 'pending');
role('sent', 'c2', 'portal-f.example', { state: 'applied' });
role('paused', 'c3', 'portal-g.example');
const MINE = ['free', 'given'], NOT_MINE = ['leads', 'abes', 'undecided', 'sent'];
const PASSWORD = 'Pw-' + randomBytes(9).toString('hex');
const vault = {};
for (const [customer, host] of [['c2', 'portal-a.example'], ['c1', 'portal-b.example'], ['c1', 'portal-c.example']])
  vault[host] = '/api/staff/candidates/' + customer + '/portal-accounts/' + (await call(olga, '/api/staff/candidates/' + customer + '/portal-accounts', { method: 'PUT', data: { host, loginEmail: customer + '.jobs@mail.example', password: PASSWORD } })).account.id + '/reveal';

// ---------- Every route with every level ----------
// Who may call it: O the owner, A Admin, P Applications, B Bookings. Written by hand and not read from the code, so a slip there is seen here.
// The site as it was before Applications is the same table without the P.
const ROUTES = {
  O: ['GET access', 'PUT access', 'POST agents', 'DELETE agents/x', 'POST computers/requests/x', 'POST application-service/integrations', 'POST application-service/deletion', 'POST cv-cleanup', 'DELETE contact/x', 'GET crm/settings', 'PUT crm/settings', 'PATCH mail-drafts/settings', 'GET launch',
    'POST launch', 'GET company', 'PUT company', 'GET alerts', 'GET crm/export', 'DELETE crm/people/x', 'DELETE crm/companies/x', 'DELETE tasks/x', 'PATCH application-updates/x', 'POST candidates/c1/services', 'PATCH candidates/c1/services/x',
    'PUT applydesk/settings', 'PUT applydesk/window', 'PUT engine/defaults', 'POST writer-rules/cv/publish', 'POST writer-rules/cv/again', 'PUT work/settings', 'POST automations', 'PATCH automations/x', 'POST knowledge/seed', 'POST knowledge/import-templates', 'POST knowledge/facts-ack', 'POST knowledge/x/publish',
    'POST knowledge/x/archive', 'POST knowledge/x/rollback', 'GET whatsapp/settings', 'PUT whatsapp/settings', 'DELETE outreach/never', 'PUT outreach/settings', 'POST outreach/allow', 'POST outreach/test'],
  OA: ['GET overview', 'GET progress', 'GET board', 'GET search', 'POST matches/list', 'GET funnel', 'GET leads', 'PATCH leads/x', 'GET candidates', 'GET support', 'POST support/x', 'GET activity', 'GET agents', 'GET computers', 'POST computers/invites', 'PATCH computers/x', 'DELETE computers/x', 'GET calendar', 'GET employer-inbox', 'GET reporting', 'GET mail-drafts', 'POST mail-drafts/x', 'GET service-access',
    'POST customers', 'POST matches', 'PATCH matches/x', 'POST applications', 'PATCH applications/x', 'POST application-updates/x/interview', 'GET candidates/c1/services', 'POST candidates/c1/autopilot', 'GET candidates/c1/details-checklist', 'POST candidates/c1/details-checklist/ask',
    'POST candidates/c1/details-checklist/tick', 'PUT candidates/c1/details', 'POST candidates/c1/cv', 'GET candidates/c1/portal-accounts', 'PUT candidates/c1/portal-accounts', 'DELETE candidates/c1/portal-accounts/x', 'POST candidates/c1/portal-accounts/x/attention',
    'GET candidates/c1/job-mailbox', 'DELETE candidates/c1/job-mailbox/google', 'GET candidates/c1/connections', 'POST candidates/c1/collect-links', 'DELETE candidates/c1/collect-links/x', 'GET candidates/c1/file', 'GET candidates/c1/timeline', 'GET candidates/c1/view/account', 'GET candidates/c1/reports', 'GET candidates/c1/weekly', 'POST candidates/c1/weekly-goal',
    'GET candidates/c1/application-service', 'PATCH candidates/c1/engine', 'PUT candidates/c1/facts', 'PATCH intro-calls/x', 'GET crm/channels', 'GET crm/companies', 'GET crm/lists', 'GET crm/meta', 'GET crm/people', 'POST crm/people/bulk', 'POST crm/activities', 'POST crm/imports',
    'GET applydesk/settings', 'GET engine', 'GET engine/runs', 'GET engine/runs/x', 'POST engine/orders', 'POST engine/bulk', 'POST connect-emails', 'GET engine/defaults', 'GET cv-templates', 'POST cv-templates', 'PUT cv-templates/x', 'POST cv-templates/x/archive', 'POST cv-templates/x/delete', 'GET writer-rules', 'GET writer-rules/cv/1', 'PUT writer-rules/cv', 'GET job-fits', 'GET hiring-contacts', 'GET hiring-contacts/draft', 'POST hiring-contacts/sent', 'GET jobs-found',
    'GET jobs-found/contacts', 'GET jobs-found/list', 'GET jobs-found/marks', 'POST jobs-found/searches', 'DELETE jobs-found/searches/1', 'GET scrapes', 'GET scrapes/1', 'POST scrapes', 'POST scrape-keep', 'GET employer-emails', 'GET employer-emails/x', 'POST employer-emails/x', 'POST employer-emails/undo', 'GET notices/news', 'POST notices/news', 'DELETE notices/news/1', 'GET work/team', 'POST work/share', 'POST work/leads', 'GET workflow', 'GET workflow/customers', 'PUT workflow/layout', 'GET knowledge', 'GET automations', 'GET automations/x/runs',
    'POST apply-queue/decline', 'GET apply-queue/results', 'POST apply-queue/free/decide', 'POST apply-queue/free/gone', 'DELETE roles/free/notes/x', 'POST cvs/cv-free', 'GET cvs/cv-free/words', 'POST cvs/cv-free/edit', 'GET roles/free/interview-page', 'POST roles/free/interview-page', 'POST engine/rewrite', 'GET engine/scores', 'GET outreach', 'GET outreach/numbers', 'GET outreach/people', 'PATCH outreach/people', 'POST outreach/uploads', 'POST outreach/uploads/undo', 'POST outreach/never', 'POST outreach/rounds', 'GET outreach/rounds/x', 'DELETE outreach/rounds/x', 'POST outreach/rounds/x/start', 'GET outreach/mails', 'POST outreach/mails', 'PATCH outreach/mails/x', 'GET outreach/answers', 'POST outreach/answers/x', 'GET outreach/customers/x', 'PUT outreach/customers/x', 'POST outreach/customers/x/go-on', 'POST outreach/stop-all', 'DELETE candidates/c2/cv/cv-free', 'POST made-up-tomorrow', 'GET made-up-tomorrow'],
  OAB: ['GET application-service', 'GET contact', 'PATCH contact/x', 'POST contact/x/spam', 'GET crm/person', 'GET crm/templates', 'GET whatsapp', 'GET whatsapp/x', 'POST whatsapp/x', 'GET apply-queue/free/cloud', 'POST apply-queue/free/cloud/start',
    'POST apply-queue/free/cloud/continue', 'POST apply-queue/free/cloud/approve', 'POST apply-queue/free/cloud/close'],
  OAP: ['GET apply-queue', 'GET apply-queue/count', 'GET apply-queue/free', 'GET apply-queue/free/pack', 'POST apply-queue/free/take', 'POST apply-queue/free/release', 'POST apply-queue/free/move', 'POST apply-queue/free/open', 'GET cvs/cv-free', 'GET cvs/cv-free/word', 'GET cvs/cv-free/letter.pdf', 'GET cvs/cv-free/letter.docx',
    'GET candidates/c2/cv/cv-free', 'GET roles/free', 'GET roles/free/timeline', 'GET roles/free/advert', 'POST roles/free/notes', 'GET candidates/c2/connect-email', 'POST candidates/c2/connect-email'],
  OAPB: ['GET work', 'GET work/settings', 'GET work/board', 'GET work/history', 'POST work/assign', 'POST work/status', 'GET work/people/x', 'PATCH work/people/x', 'PUT work/menu', 'PUT work/animal', 'GET notices', 'POST notices/read', 'GET changes', 'GET tasks', 'POST tasks', 'PATCH tasks/x', 'POST apply-queue/free/code', 'POST candidates/c2/portal-accounts/x/reveal'],
};
const LEVELS = { O: olga, A: anna, P: ava, B: bea };
const WHO = { O: ['owner', 'olga'], A: ['admin', 'anna'], P: ['applications', 'ava'], B: ['bookings', 'bea'] };
const NOT_YOURS = /does not include|Primary owner access is required/;
for (const [level, cookie] of Object.entries(LEVELS)) assert.equal((await call(cookie, '/api/session')).user.role, WHO[level][0]);
let asked = 0;
for (const [may, routes] of Object.entries(ROUTES)) for (const route of routes) {
  const [method, path] = route.split(' ');
  for (const [level, cookie] of [...Object.entries(LEVELS), ['nobody', nora], ['a customer', carla], ['an old session', '__Host-gh_session=' + randomBytes(32).toString('base64url')]]) {
    const allowed = may.includes(level);
    if (allowed && method !== 'GET') continue; // what it does is for its own check
    const { status, text } = await ask(cookie, '/api/staff/' + path, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { data: {} }) });
    asked += 1;
    if (allowed) assert(!NOT_YOURS.test(text), route + ' is closed for ' + level + ': ' + status + ' ' + text.slice(0, 200));
    else assert([401, 403].includes(status), route + ' is open for ' + level + ': ' + status + ' ' + text.slice(0, 200));
  }
}

// ---------- See Operations as ----------
// An owner with the header gets what that access gets and changes nothing. For everybody else the header does nothing at all.
const saved = () => JSON.stringify(sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'").all().filter(({ name }) => !/activity|rate/.test(name)).map(({ name }) => [name, sql.prepare('SELECT * FROM ' + name).all()]));
const stood = saved();
for (const [level, see] of [['A', 'admin'], ['P', 'applications'], ['B', 'bookings']]) {
  const { user } = await call(olga, '/api/session', { see }), own = (await call(LEVELS[level], '/api/session')).user;
  assert.deepEqual([user.role, user.seeing, user.can, user.isOwner, user.email], [see, see, own.can, false, 'olga@example.com']);
  for (const [may, routes] of Object.entries(ROUTES)) for (const route of routes) {
    const [method, path] = route.split(' '), { status, text } = await ask(olga, '/api/staff/' + path, { method, see, ...(method === 'GET' || method === 'DELETE' ? {} : { data: {} }) });
    asked += 1;
    if (method !== 'GET') { assert.equal(status, 403, route + ' as ' + see); assert.match(text, /only looking, as [A-Z]/, route); }
    else assert.equal(NOT_YOURS.test(text), !may.includes(level), route + ' as ' + see + ': ' + status + ' ' + text.slice(0, 200));
  }
  await call(olga, vault['portal-a.example'], { data: {}, see, status: 403 });
}
const looks = async (path) => (await call(olga, path, { see: 'applications' }));
assert.deepEqual((await looks('/api/staff/apply-queue')).items.map((item) => item.matchId).sort(), ['free', 'paused'], 'what nobody has, and not what Ava has');
assert.equal((await ask(olga, '/api/staff/roles/leads', { see: 'applications' })).status, 404);
assert.equal(saved(), stood, 'nothing was saved while she looked');
for (const see of ['owner', 'none', 'x', '__proto__']) assert.equal((await call(olga, '/api/session', { see })).user.role, 'owner', 'no other word does anything');
for (const [level, cookie] of Object.entries(LEVELS).filter(([level]) => level !== 'O')) for (const see of ['owner', 'admin', 'applications', 'bookings']) {
  const { user } = await call(cookie, '/api/session', { see });
  assert.deepEqual([user.role, user.seeing], [WHO[level][0], undefined], 'nobody but an owner looks as somebody else');
  for (const path of ['access', 'candidates', 'contact', 'apply-queue']) assert.equal((await ask(cookie, '/api/staff/' + path, { see })).status, (await ask(cookie, '/api/staff/' + path)).status, path);
}
for (const cookie of [nora, carla]) assert.equal((await ask(cookie, '/api/staff/work', { see: 'admin' })).status, 403);

// ---------- Applications: the roles this person has or may take ----------
const LEAK = /Carla Lead|Paul Paused|@example\.com|\+35387|A question of/;
const list = await call(ava, '/api/staff/apply-queue');
const ids = (answer) => answer.items.map((item) => item.matchId).sort();
assert.deepEqual(ids(list), ['free', 'given', 'paused'], 'the free ones and the one she was given');
assert.deepEqual([Object.entries(list.counts).filter(([, n]) => n), list.team], [[['ready-to-apply', 3]], []], 'the numbers count the same roles');
assert.deepEqual(list.customers.map(({ id }) => id).sort(), ['c1', 'c2', 'c3'], 'the filter names the customers of these roles');
assert(list.items.every((item) => item.lead === undefined || item.lead === null), 'nobody is named as the lead');
assert(list.items.find((item) => item.matchId === 'paused').blocked, 'a paused customer: the row says why nothing can be done');
assert.deepEqual(ids(await call(abe, '/api/staff/apply-queue')), ['abes', 'free', 'paused']);
assert.deepEqual(ids(await call(ava, '/api/staff/apply-queue?customer=c1')), ['given'], 'asking for a customer gives no more');
assert.deepEqual(ids(await call(ava, '/api/staff/apply-queue?search=Company')), ['free', 'given', 'paused']);
for (const state of ['ready-to-decide', 'applied']) assert.deepEqual(ids(await call(ava, '/api/staff/apply-queue?state=' + state)), []);
for (const whose of ['anna@example.com', 'abe@example.com']) { const { status, text } = await ask(ava, '/api/staff/apply-queue?whose=' + whose); assert(status !== 200 || !JSON.parse(text).items.length, 'whose=' + whose); }
assert.deepEqual([(await call(ava, '/api/staff/apply-queue/count')).hands, (await call(olga, '/api/staff/apply-queue/count')).hands], [2, 5]);

const files = (id, customer) => ['cvs/cv-' + id, 'candidates/' + customer + '/cv/cv-' + id, 'roles/' + id, 'roles/' + id + '/timeline'];
for (const id of MINE) {
  const customer = one('SELECT candidate_id AS id FROM matches WHERE id = ?', id).id;
  for (const path of files(id, customer)) await call(ava, '/api/staff/' + path);
  const panel = await call(ava, '/api/staff/cvs/cv-' + id);
  assert.deepEqual([panel.own, panel.improve, panel.edit.newest, panel.contacts, panel.cv.runId, panel.cv.letter], [null, null, false, 0, null, 'Letter for ' + id], 'the letter of the role, and no way to what is not hers');
}
for (const id of NOT_MINE) {
  const customer = one('SELECT candidate_id AS id FROM matches WHERE id = ?', id).id;
  for (const path of [...files(id, customer), 'apply-queue/' + id, 'apply-queue/' + id + '/pack', 'roles/' + id + '/advert', 'cvs/cv-' + id + '/word', 'cvs/cv-' + id + '/letter.pdf']) {
    const { status, text } = await ask(ava, '/api/staff/' + path);
    assert.equal(status, 404, path + ' is open: ' + text.slice(0, 200));
    assert.doesNotMatch(text, LEAK);
  }
  for (const verb of ['take', 'release', 'open']) await call(ava, '/api/staff/apply-queue/' + id + '/' + verb, { data: {}, status: 404 });
  await call(ava, '/api/staff/apply-queue/' + id + '/move', { data: { to: 'needs-person', reason: 'captcha' }, status: 404 });
  await call(ava, '/api/staff/roles/' + id + '/notes', { data: { note: 'x' }, status: 404 });
}
// The customer's own CV, a CV under another customer's address, and a customer who is paused.
for (const path of ['candidates/c1/cv/own-c1', 'candidates/c2/cv/own-c2', 'candidates/c1/cv/cv-free', 'cvs/own-c1', 'roles/%2e%2e', 'cvs/cv-paused', 'candidates/c3/cv/cv-paused', 'roles/paused']) { const { status } = await ask(ava, '/api/staff/' + path); assert([403, 404, 409, 422].includes(status), path + ': ' + status); }
await call(ava, '/api/staff/apply-queue/paused/take', { data: {}, status: 409 });

// The pack, the password and the code: only while she holds the role, and only of that job site.
for (const path of ['/api/staff/apply-queue/free/pack']) assert.notEqual((await ask(ava, path)).status, 200, 'no pack without the role');
for (const reveal of Object.values(vault)) await call(ava, reveal, { data: {}, status: 403 });
await call(ava, '/api/staff/apply-queue/free/code', { data: {}, status: 403 });
for (const verb of ['open', 'take']) await call(ava, '/api/staff/apply-queue/free/' + verb, { data: {} });
const { pack } = await call(ava, '/api/staff/apply-queue/free/pack');
assert.deepEqual([pack.coverLetter, pack.accounts.map(({ host }) => host)], ['Letter for free', ['portal-a.example']]);
assert.doesNotMatch(JSON.stringify(pack), /Carla|Paul/);
assert.equal((await call(ava, vault['portal-a.example'], { data: {} })).password, PASSWORD);
for (const host of ['portal-b.example', 'portal-c.example']) await call(ava, vault[host], { data: {}, status: 403 });
await call(abe, vault['portal-a.example'], { data: {}, status: 403 });
await call(abe, '/api/staff/apply-queue/free', { status: 404 }); // Ava has it now
for (const verb of ['open', 'take']) await call(ava, '/api/staff/apply-queue/given/' + verb, { data: {} });
await call(ava, vault['portal-b.example'], { data: {} });
await call(ava, vault['portal-c.example'], { data: {}, status: 403 }); // the same customer, the site of a role that is not hers

// She closes nothing and records no reply. Sent, the role is not hers to open any more.
for (const to of ['closed', 'reply']) await call(ava, '/api/staff/apply-queue/free/move', { data: { to }, status: 403 });
for (const verb of ['decide', 'gone']) await call(ava, '/api/staff/apply-queue/free/' + verb, { data: { decision: 'approve' }, status: 403 });
await call(ava, '/api/staff/roles/free/notes', { data: { note: 'The form asks for a photo.' } });
assert.match(JSON.stringify(await call(ava, '/api/staff/roles/free')), /asks for a photo/);
await call(ava, '/api/staff/apply-queue/given/move', { data: { to: 'applied', confirmation: 'AB-1' } });
assert.equal(one("SELECT recorded_by AS who FROM applications WHERE match_id = 'given'").who, 'ava@example.com');
await call(ava, '/api/staff/roles/given', { status: 404 });
await call(ava, vault['portal-b.example'], { data: {}, status: 403 });

// My work, the shared list, what is new and the tasks: nothing of another customer, and nothing by name of a lead.
await call(olga, '/api/staff/tasks', { data: { title: 'Call them back', assignee: 'ava@example.com', contactEmail: 'c1@example.com' } });
await call(olga, '/api/staff/tasks', { data: { title: 'Task of Bea', assignee: 'bea@example.com', customerId: 'c1' } });
const mine = await call(ava, '/api/staff/work'), shared = await call(ava, '/api/staff/work?person=shared');
assert.deepEqual(mine.items.map(({ kind, id, title }) => (kind === 'task' ? title : id)).sort(), ['Call them back', 'free']);
assert.deepEqual([...new Set([...mine.items, ...shared.items].map(({ kind }) => kind))].sort(), ['role', 'task']);
for (const answer of [mine, shared]) { assert(answer.items.every((item) => !item.lead && (item.kind === 'role' || !item.customer)), 'no lead, and no customer of a task'); assert.doesNotMatch(JSON.stringify(answer.items), /Carla|anna@/); }
await call(ava, '/api/staff/work?person=anna@example.com', { status: 403 });
const tasks = await call(ava, '/api/staff/tasks');
assert.deepEqual(tasks.tasks.map(({ title }) => title), ['Call them back']);
assert.doesNotMatch(JSON.stringify(tasks), /Task of Bea|"c1"|c1@/);
// She works on the task without learning whom it is about, and her save does not take the customer away.
const [task] = tasks.tasks, path = '/api/staff/tasks/' + task.id, about = () => one('SELECT contact_email AS email, candidate_id AS customer, status FROM staff_tasks WHERE id = ?', task.id);
assert.doesNotMatch(JSON.stringify(await call(ava, path)), /"c1"|c1@/);
for (const contactEmail of ['c2@example.com', null]) await call(ava, path, { method: 'PATCH', data: { contactEmail, updatedAt: task.updatedAt }, status: 403 });
await call(ava, '/api/staff/tasks', { data: { title: 'x', contactEmail: 'c1@example.com' }, status: 403 });
assert.doesNotMatch(JSON.stringify(await call(ava, path, { method: 'PATCH', data: { status: 'doing', updatedAt: task.updatedAt } })), /"c1"|c1@/);
assert.deepEqual(about(), { email: 'c1@example.com', customer: 'c1', status: 'doing' });
assert.deepEqual((await call(ava, '/api/staff/tasks?q=c1%40example')).tasks, [], 'nor by searching for it');
const { crmRenderTaskMail } = await import('data:text/javascript;base64,' + Buffer.from(await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8') + '\nexport { crmRenderTaskMail };').toString('base64'));
const letter = async (recipient) => (await crmRenderTaskMail(env, { refId: task.id, recipient }, { origin, email: 'x@example.com' })).payload.text;
assert.doesNotMatch(await letter('ava@example.com'), /c1@/, 'nor in the email about it');
await call(olga, path, { method: 'PATCH', data: { assignee: 'bea@example.com', updatedAt: one('SELECT updated_at AS at FROM staff_tasks WHERE id = ?', task.id).at } });
assert.match(await letter('bea@example.com'), /Person: c1@example.com/);
await call(olga, path, { method: 'PATCH', data: { assignee: 'ava@example.com', updatedAt: one('SELECT updated_at AS at FROM staff_tasks WHERE id = ?', task.id).at } });
const news = await call(ava, '/api/staff/changes?since=1');
assert.deepEqual([...new Set(news.changes.map(({ area }) => area))].sort(), ['queue', 'tasks', 'work'].filter((area) => news.changes.some((line) => line.area === area)));
assert(news.changes.every(({ customer }) => !customer), 'and nobody is named: ' + JSON.stringify(news.changes));
// She gives nothing to anybody, and takes no role by the route that gives.
for (const to of ['ava@example.com', 'abe@example.com', null]) await call(ava, '/api/staff/work/assign', { data: { items: [{ kind: 'role', id: 'leads', to }] }, status: 403 });

// Whoever may get roles: owners, admins and Applications. A customer for good: owners and admins.
assert.deepEqual((await call(anna, '/api/staff/work/assign', { data: { items: [{ kind: 'role', id: 'leads', to: 'ava@example.com' }] } })).refused, []);
await call(ava, '/api/staff/roles/leads');
await call(anna, '/api/staff/work/assign', { data: { items: [{ kind: 'role', id: 'leads', to: 'bea@example.com' }] }, status: 422 });
await call(anna, '/api/staff/work/assign', { data: { items: [{ kind: 'support', id: 'message-c1', to: 'ava@example.com' }] }, status: 422 });
await call(anna, '/api/staff/work/leads', { data: { customers: [{ id: 'c2', was: null, to: 'ava@example.com' }] }, status: 422 });

// ---------- What each access opens ----------
// The table of the Team page says what the answers above are: made from the one list, a plain name for every permission, "some" only where it is some.
const { roles: levels, opens } = await call(olga, '/api/staff/access');
assert.deepEqual(Object.keys(opens[0].by), ['owner', ...levels]);
for (const { name, by, some } of opens) {
  assert.match(name, /^[A-Z].* /, 'a permission without a plain name in RIGHT_NAMES: ' + name);
  assert.equal(by.owner, 'yes', name);
  assert.equal(Object.values(by).includes('some'), Boolean(some), name);
}
const yes = (level) => opens.filter(({ by }) => by[level] !== 'no').length;
for (const [level, who] of [['owner', olga], ['admin', anna], ['applications', ava], ['bookings', bea]]) assert.equal(yes(level), (await call(who, '/api/session')).user.can.length, level);
assert.deepEqual(opens.filter(({ by }) => by.applications !== 'no').map(({ name, by }) => [name.split(':')[0], by.applications]), [['The Apply queue', 'some'], ['Their own tasks and their own list in My work', 'yes']]);

// ---------- Changing the access ----------
const change = (email, data, status = 200) => call(olga, '/api/staff/access', { method: 'PUT', data: { email: email + '@example.com', ...data }, status });
// An older version of the site reads role alone: this row is Bookings to it, never Admin.
assert.deepEqual(one("SELECT role, access FROM booking_access WHERE email = 'ava@example.com'"), { role: 'bookings', access: 'applications' });
assert.throws(() => sql.prepare("UPDATE booking_access SET access = 'owner' WHERE email = 'ava@example.com'").run());
// What an older version writes when it makes somebody an admin leaves no "applications" beside it, and Bookings from there is Bookings.
sql.prepare("INSERT INTO booking_access (email, enabled, role, updated_at) VALUES ('ava@example.com', 1, 'admin', ?) ON CONFLICT(email) DO UPDATE SET role = excluded.role").run(iso());
assert.deepEqual(one("SELECT role, access FROM booking_access WHERE email = 'ava@example.com'"), { role: 'admin', access: '' });
assert.equal((await call(ava, '/api/session')).user.role, 'admin');

// An admin a second ago: the next click is the smaller access, and what she holds is free again.
assert.equal(one("SELECT taken_by AS who FROM applydesk_queue WHERE match_id = 'free'").who, 'ava@example.com');
await change('ava', { role: 'applications', enabled: true, was: 'admin' });
await call(ava, '/api/staff/overview', { status: 403 });
await call(ava, '/api/staff/support', { status: 403 });
assert.equal(one("SELECT taken_by AS who FROM applydesk_queue WHERE match_id = 'free'").who, 'ava@example.com', 'she may still apply, so she keeps the role');
await change('ava', { role: 'bookings', enabled: true, was: 'applications', giveTo: 'bea@example.com' }, 422);
const { given } = await change('ava', { role: 'bookings', enabled: true, was: 'applications', giveTo: 'abe@example.com' });
assert.equal(given.roles, 2, 'the roles she was given go to Abe: ' + JSON.stringify(given));
assert.equal(one("SELECT taken_by AS who FROM applydesk_queue WHERE match_id = 'free'").who, null, 'without the queue nobody holds a role');
await call(ava, vault['portal-a.example'], { data: {}, status: 403 });
await call(ava, '/api/staff/apply-queue', { status: 403 });
await call(abe, '/api/staff/roles/leads');
assert.deepEqual(sql.prepare("SELECT action FROM staff_activity WHERE subject_id = 'ava@example.com' ORDER BY id").all().map(({ action }) => action).filter((action) => / access$/.test(action)), ['Granted applications access', 'Granted booking access']);
await change('abe', { enabled: false, was: 'applications' });
assert.equal(sql.prepare("SELECT action FROM staff_activity WHERE subject_id = 'abe@example.com' ORDER BY id DESC").get().action, 'Removed applications access');
await call(abe, '/api/staff/apply-queue', { status: 403 });
assert.equal((await ask(abe, '/staff')).status, 403);

console.log('Staff levels check passed: ' + asked + ' answers of every route for every level, and what somebody with Applications can and can not open.');
