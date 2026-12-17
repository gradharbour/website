import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Apply Desk v2 intake (job engine v2, P2, PR A): role scores and reasons, the company cap, the interview pause and the staff-only
// "Can we apply here?" tool. Part 1: migration 0044 only adds. Part 2: the sync keeps the score (staff only) and the plain reason
// (the customer sees it), refuses a bad score, drops a third open role at one employer and any new role where the customer has an
// interview. Part 3: "Can we apply here?" answers portal, account, job-board or closed, reads robots.txt first, keeps one request per
// host per second, retries after 1, 4 and 15 seconds, never reads a job board, refuses local addresses and is staff only.
// Fictional people only; nothing leaves the check (fetch is replaced).
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/intake-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { routeOf: applydeskRouteOf, robots: routeRobotsAllow, publicHost: routePublicHost };\nexport default createWorker('));
const { __probe, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: the migration only adds ----------
const migrations = new URL('../drizzle/', import.meta.url);
const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
assert.ok(names.includes('0044_role_scores.sql'), '0044 is there');
assert.ok((await readFile(new URL('meta/_journal.json', migrations), 'utf8')).includes('0044_role_scores'), '0044 is in the journal');
assert.match((await readFile(new URL('0044_role_scores.sql', migrations), 'utf8')).replace(/--.*$/gm, ''),
  /^\s*ALTER TABLE matches ADD COLUMN role_score[^;]+;\s*ALTER TABLE matches ADD COLUMN role_reason[^;]+;\s*$/, 'the migration only adds');

const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
for (const name of names) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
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
const pauses = [];
const pages = new Map();
const asked = [];
// The pages "Can we apply here?" may read: by URL, a status, a final URL (after redirects) and a body; a list answers in turn.
const fakeFetch = async (url) => {
  asked.push(String(url));
  let page = pages.get(String(url));
  if (Array.isArray(page)) page = page.length > 1 ? page.shift() : page[0];
  if (!page) return Object.assign(new Response('not found', { status: 404 }), {});
  if (page.throws) throw new Error('network down');
  const response = new Response(page.body || '', { status: page.status || 200 });
  Object.defineProperty(response, 'url', { value: page.finalUrl || String(url) });
  return response;
};
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com',
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30),
  APPLYDESK_FETCH: fakeFetch, APPLYDESK_SLEEP: async (ms) => { pauses.push(ms); } };
globalThis.fetch = async () => new Response('{"id":"e"}', { status: 200 }); // team email: nothing leaves the check
const origin = 'https://gradharbour.example';
const as = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
let key;
async function agent(path, { method = 'GET', data } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { authorization: 'Bearer ' + key,
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}

// ---------- Part 2: scores, reasons, the company cap and the interview pause ----------
const at = new Date().toISOString();
const FORM = { phone: '+353 85 000 0001', city: 'Dublin', visaType: 'stamp-1g', sponsorship: 'no', authorised: 'yes', noticePeriod: '1-month',
  educationLevel: 'master', drivingLicence: 'yes', roles: 'Sales Development Representative', locations: 'Dublin, Ireland' };
for (const id of ['owner', 'desk']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
await call('/api/account', { method: 'POST', headers: as('eva') });
await call('/api/profile', { method: 'PUT', headers: as('eva'), data: { name: 'Eva Example', location: 'Dublin', educationLevel: 'MSc', targetRoles: 'SDR', skills: 'Sales', employmentPreferences: '' } });
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('eva', 'cv-eva', 'cv.pdf', 10, ?)").run(at);
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('eva', 'active', 1, 'cv-eva', ?, ?)").run(JSON.stringify(FORM), at);
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES ('eva:svc', 'eva', 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`).run(at, at);
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('eva', 1, 12, ?, 1, 'owner@example.com', ?)").run(at, at);
key = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-intake' } }, 201)).key;
const E = { candidateId: 'eva', email: 'eva@example.com' };
await agent('/api/agent/leases', { method: 'POST', data: { ...E, stage: 'find' } });
let seq = 0;
const hex = () => (++seq).toString(16).padStart(32, '0');
const sync = async (records) => (await agent('/api/agent/sync', { method: 'POST', data: { schema: 'gradharbour.applydesk.push.v2', records } })).results;
const job = (company, n, extra = {}) => ({ key: hex(), kind: 'match', ...E, company, role: 'Sales Development Representative ' + n, location: 'Dublin',
  url: 'https://jobs.example.com/eva/' + company.replace(/\W/g, '') + '/' + n, ...extra });

const made = await sync([
  job('Exampleco', 1, { score: 5, reason: 'Matches 5 of 5 must-haves' }),
  job('Exampleco Ltd', 2, { score: 3, reason: 'Matches 3 of 5 must-haves; no Salesforce or HubSpot' }),
  job('Exampleco', 3, { score: 4, reason: 'Matches 4 of 5 must-haves; no Salesforce' }),
  job('Otherco', 1, { score: 6 }),
  job('Otherco', 2, { score: '4' }),
  job('Otherco', 3, { reason: 'x'.repeat(201) }),
  job('Otherco', 4, { score: 2, reason: 'Matches 1 of 4 must-haves; posted by a recruitment agency' }),
]);
assert.deepEqual(made.map((r) => r.state + (r.status ? ' ' + r.status : '')), ['created', 'created', 'created', 'rejected 422', 'rejected 422', 'rejected 422', 'created'],
  JSON.stringify(made));
assert.match(made[3].error, /whole number from 1 to 5/);
const row = (id) => sql.prepare('SELECT m.role_score AS score, m.role_reason AS reason, q.state, q.note FROM matches m LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE m.id = ?').get(id);
assert.equal(row(made[0].id).score, 5);
assert.equal(row(made[1].id).reason, 'Matches 3 of 5 must-haves; no Salesforce or HubSpot');
// Two open roles at one employer ("Exampleco" and "Exampleco Ltd" are one employer): the third is dropped with the reason.
assert.equal(row(made[0].id).state, 'ready-to-decide');
assert.equal(row(made[1].id).state, 'ready-to-decide');
assert.equal(row(made[2].id).state, 'closed', 'the third open role at one employer is dropped');
assert.match(row(made[2].id).note, /^Dropped: company cap\. The customer already has 2 open roles at Exampleco\./);
assert.equal(row(made[6].id).state, 'ready-to-decide', 'another employer is not held');
const staffQueue = await call('/api/staff/apply-queue', { headers: owner });
const staffItem = staffQueue.items.find((item) => item.matchId === made[0].id || item.id === made[0].id);
assert.ok(staffItem, 'the staff queue lists the role');
assert.equal(staffItem.roleScore, 5, 'staff see the score');
assert.equal(staffItem.roleReason, 'Matches 5 of 5 must-haves');
const dropped = staffQueue.items.find((item) => item.matchId === made[2].id || item.id === made[2].id);
if (dropped) assert.equal(dropped.dropped, 'company-cap');
// The customer sees the reason, never the score.
const mine = await call('/api/matches', { headers: as('eva') });
const myRole = mine.matches.find((m) => m.id === made[1].id);
assert.equal(myRole.roleReason, 'Matches 3 of 5 must-haves; no Salesforce or HubSpot', 'the customer sees the plain reason');
assert.ok(!JSON.stringify(mine).includes('roleScore') && !JSON.stringify(mine).includes('role_score'), 'the customer never sees the score');
// A declined role no longer counts as open: a new role at that employer is taken.
sql.prepare("UPDATE matches SET decision = 'declined' WHERE id = ?").run(made[1].id);
const after = await sync([job('Exampleco', 4, { score: 4, reason: 'Matches 4 of 5 must-haves' })]);
assert.equal(row(after[0].id).state, 'ready-to-decide', 'a declined role frees a place');
// An interview at an employer pauses every new role there.
sql.prepare(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('app-1', ?, 'interview', '', '', ?, ?)`)
  .run(made[6].id, at, at);
const paused = await sync([job('Otherco', 5, { score: 5, reason: 'Matches 5 of 5 must-haves' })]);
assert.equal(row(paused[0].id).state, 'closed', 'an interview pauses the employer');
assert.match(row(paused[0].id).note, /^Dropped: interview\. The customer has an interview with Otherco/);
const pageAudit = sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Apply Desk dropped a role: %' AND (action LIKE '%company cap' OR action LIKE '%interview at this employer')").get();
assert.ok(pageAudit.n >= 2, 'every drop is in the activity log');

// ---------- Part 3: "Can we apply here?" ----------
// The pure parts.
assert.equal(__probe.robots('User-agent: *\nDisallow: /jobs/', '/jobs/1'), false);
assert.equal(__probe.robots('User-agent: *\nDisallow: /jobs/\nAllow: /jobs/open', '/jobs/open/1'), true, 'the longest rule wins');
assert.equal(__probe.robots('User-agent: otherbot\nDisallow: /', '/jobs/1'), true, 'a rule for another robot does not apply');
assert.equal(__probe.robots('', '/x'), true);
assert.deepEqual(['careers.example.com', 'localhost', '127.0.0.1', 'intranet.local', 'db.internal', 'nodot', '[::1]'].map(__probe.publicHost),
  [true, false, false, false, false, false, false]);
const routeOf = (url, page) => __probe.routeOf(url, page).route;
assert.equal(routeOf('https://ie.linkedin.com/jobs/view/1', null), 'job-board');
assert.equal(routeOf('https://ie.indeed.com/viewjob?jk=1', null), 'job-board');
assert.equal(routeOf('https://www.glassdoor.ie/job-listing/x', null), 'job-board');
assert.equal(routeOf('https://exampleco.wd3.myworkdayjobs.com/Careers/job/1', null), 'account');
assert.equal(routeOf('https://jobs.example.com/1', { status: 410, text: '' }), 'closed');
assert.equal(routeOf('https://jobs.example.com/careers/sdr-1', { status: 200, finalUrl: 'https://jobs.example.com/careers', text: 'Our jobs' }), 'closed', 'sent to the careers home');
assert.equal(routeOf('https://jobs.example.com/1', { status: 200, text: '<p>This position has been filled.</p>' }), 'closed');
assert.equal(routeOf('https://jobs.example.com/1', { status: 200, text: '{"@type":"JobPosting","validThrough":"2020-01-31T00:00"}' }), 'closed');
assert.equal(routeOf('https://jobs.example.com/1', { status: 200, text: '<a>Create an account</a> to apply' }), 'account');
assert.equal(routeOf('https://jobs.example.com/1', { status: 200, text: '<h1>SDR</h1><button>Apply</button>' }), 'portal');

const check = (url, headers = owner, status = 200) => call('/api/staff/apply-queue/route-check', { method: 'POST', headers, data: { url } }, status);
// A job board is answered from the link alone: nothing is read.
asked.length = 0;
let answer = await check('https://ie.linkedin.com/jobs/view/123');
assert.equal(answer.route, 'job-board');
assert.match(answer.why, /by hand/);
assert.equal(asked.length, 0, 'a job board page is never read');
// An open employer page: robots.txt first, then one second, then the page.
pages.set('https://careers.exampleco.example/robots.txt', { body: 'User-agent: *\nDisallow: /private/' });
pages.set('https://careers.exampleco.example/jobs/sdr-1', { body: '<h1>SDR</h1><form><button>Submit application</button></form>' });
pauses.length = 0; asked.length = 0;
answer = await check('https://careers.exampleco.example/jobs/sdr-1');
assert.deepEqual([answer.route, answer.checked], ['portal', true]);
assert.deepEqual(asked, ['https://careers.exampleco.example/robots.txt', 'https://careers.exampleco.example/jobs/sdr-1'], 'robots.txt is read first');
assert.deepEqual(pauses, [1000], 'one second between two requests to one host');
// robots.txt says no: the page is not read and the answer says so.
asked.length = 0;
answer = await check('https://careers.exampleco.example/private/sdr-2');
assert.equal(answer.checked, false);
assert.match(answer.why, /robots\.txt/);
assert.equal(asked.length, 1, 'only robots.txt was read');
// Closed: gone, sent home, closed words.
pages.set('https://careers.exampleco.example/jobs/old', { status: 404 });
assert.equal((await check('https://careers.exampleco.example/jobs/old')).route, 'closed');
pages.set('https://careers.exampleco.example/jobs/moved', { body: 'All jobs', finalUrl: 'https://careers.exampleco.example/jobs' });
assert.equal((await check('https://careers.exampleco.example/jobs/moved')).route, 'closed');
pages.set('https://careers.exampleco.example/jobs/done', { body: 'Sorry, this job is no longer accepting applications.' });
assert.equal((await check('https://careers.exampleco.example/jobs/done')).route, 'closed');
// Account: a Workday host or the page asks for an account.
pages.set('https://exampleco.wd3.myworkdayjobs.com/robots.txt', { status: 404 });
pages.set('https://exampleco.wd3.myworkdayjobs.com/Careers/job/Dublin/SDR_R-1', { body: '<h1>SDR</h1><a>Apply</a>' });
assert.equal((await check('https://exampleco.wd3.myworkdayjobs.com/Careers/job/Dublin/SDR_R-1')).route, 'account');
// Retries after 1, 4 and 15 seconds on 503, then the answer.
pages.set('https://busy.example.com/robots.txt', { status: 404 });
pages.set('https://busy.example.com/jobs/1', [{ status: 503 }, { status: 429 }, { body: '<h1>Role</h1>' }]);
pauses.length = 0;
answer = await check('https://busy.example.com/jobs/1');
assert.equal(answer.route, 'portal');
assert.deepEqual(pauses, [1000, 1000, 4000], 'one second gap, then retries after 1 and 4 seconds');
// Still failing after 1, 4 and 15 seconds: a guess from the address, marked as not checked.
pages.set('https://down.example.com/robots.txt', { status: 404 });
pages.set('https://down.example.com/jobs/1', { status: 503 });
pauses.length = 0;
answer = await check('https://down.example.com/jobs/1');
assert.deepEqual(pauses, [1000, 1000, 4000, 15000]);
assert.equal(answer.checked, false);
assert.match(answer.why, /could not be read \(503\)/);
// Refused: not https, local addresses, no link.
await check('http://careers.exampleco.example/jobs/1', owner, 422);
await check('https://localhost/jobs/1', owner, 422);
await check('https://127.0.0.1/jobs/1', owner, 422);
await check('https://intranet.local/jobs/1', owner, 422);
await check('', owner, 422);
// Staff only: a customer cannot use it.
await call('/api/staff/apply-queue/route-check', { method: 'POST', headers: as('eva'), data: { url: 'https://careers.exampleco.example/jobs/sdr-1' } }, 403);
await call('/api/staff/apply-queue/route-check', { headers: owner }, 405);
// The staff page has the box: a "Job link" label, no example text.
const staffPage = await readFile(new URL('../dist/staff-apply-queue.js', import.meta.url), 'utf8');
assert.match(staffPage, /Can we apply here\?/);
assert.match(staffPage, /'Job link'/);
assert.match(staffPage, /\/route-check/);
assert.doesNotMatch(staffPage, /placeholder[^\n]*(?:https?:|example)/i, 'form boxes carry labels only');

console.log('Apply Desk intake checks passed');
