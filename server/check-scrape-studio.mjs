import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Scrape Studio and Operations (docs/SCRAPE-STUDIO.md). Part 1: the rules for one job. Part 2: the worker: what a Scrape Studio key
// opens, jobs in, closed jobs, the list for agents, requests from the team, the staff list with its filters and hiring contacts,
// the alert, the clean-up, and that nothing about a customer ever goes back. Fictional people and companies only.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/scrape-studio-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { check: jfCheckJob, words: jfRoleWords, problems: opsProblems, retention: retentionRun };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: one job ----------
const today = new Date().toISOString().slice(0, 10);
const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const job = (extra = {}) => ({ change: 'new', id: 'greenhouse:acme:101', title: 'Sales Development Representative', company: 'Acme', domain: 'www.acme.ie',
  place: 'Dublin, Ireland', mode: 'hybrid', type: 'full-time', pay: '', department: 'Sales', url: 'https://boards.greenhouse.io/acme/jobs/101?gh_src=abc',
  apply_url: 'https://boards.greenhouse.io/acme/jobs/101#app', posted: day(3), until: '', found_on: 'Careers page', system: 'greenhouse', job_id: '101',
  agency: false, verdict: 'true', reason: 'Seen on the careers page and open.', checked_at: '2026-12-23T10:00:00+00:00', first_seen: day(2) + 'T10:00:00+00:00',
  last_seen: '2026-12-23T10:00:00+00:00', ...extra });
const good = P.check(job(), today);
assert.equal(good.ok, true, JSON.stringify(good));
assert.deepEqual(good.row, { link: 'https://boards.greenhouse.io/acme/jobs/101', id: 'greenhouse:acme:101', title: 'Sales Development Representative', company: 'Acme',
  site: 'acme.ie', place: 'Dublin, Ireland', country: 'IE', way: 'hybrid', terms: 'full', titleLevel: null, titleSpeaks: null, firstOn: day(3), repostedOn: null, pay: null, payLow: null, payHigh: null, payMoney: null, payPer: null, department: 'Sales', url: 'https://boards.greenhouse.io/acme/jobs/101',
  applyUrl: 'https://boards.greenhouse.io/acme/jobs/101', postedOn: day(3), validUntil: null, foundOn: 'Careers page', system: 'greenhouse', agency: 0,
  freshOn: day(3), checkedAt: '2026-12-23T10:00:00.000Z' });
const why = (extra) => P.check(job(extra), today).reason;
assert.equal(why({ id: '' }), 'no-id');
assert.equal(why({ title: '  ' }), 'no-title');
assert.equal(why({ company: null }), 'no-company');
for (const url of ['', 'http://acme.ie/jobs/1', 'javascript:alert(1)', 'nonsense', 42, 'https://acme.ie/' + 'x'.repeat(2000), 'https://user:pass@acme.ie/jobs/1']) {
  assert.equal(why({ url }), 'no-link', String(url).slice(0, 40));
}
assert.equal(why({ verdict: 'false' }), 'not-checked', 'only a job that was proven true comes in');
assert.equal(why({ verdict: 'again' }), 'not-checked');
assert.equal(P.check(job({ verdict: undefined }), today).ok, true, 'a sender without a verdict is taken at its word');
assert.equal(P.check(null, today).reason, 'no-id');
assert.equal(P.check([], today).reason, 'no-id');
const row = (extra) => P.check(job(extra), today).row;
assert.equal(row({ title: 'Sales\u0000\n  Lead ' }).title, 'Sales Lead');
assert.equal(row({ title: 'x'.repeat(400) }).title.length, 160, 'a long title is cut, not refused');
assert.equal(row({ posted: '' }).freshOn, day(2), 'without a posting date: the day it was first seen');
assert.equal(row({ posted: '', first_seen: '' }).freshOn, today);
assert.deepEqual([row({ posted: '2199-01-01' }), row({ posted: day(-1) }), row({ posted: '1970-01-01' })].map((one) => [one.postedOn, one.freshOn]), [[null, day(2)], [today, today], [null, day(2)]], 'a day far in the future is none, tomorrow is today somewhere else, and 1970 is a system that does not know');
assert.equal(row({ posted: '2026-13-45' }).postedOn, null);
assert.equal(row({ domain: '', url: 'https://careers.acme.co.uk/jobs/7' }).site, 'acme.co.uk', 'the employer\'s own site tells the domain');
assert.equal(row({ domain: '' }).site, null, 'a hiring system tells nothing about the employer');
assert.equal(row({ domain: 'boards.greenhouse.io' }).site, null);
assert.equal(row({ domain: 'gmail.com' }).site, null);
assert.equal(row({ apply_url: 'http://acme.ie/x' }).applyUrl, null);
assert.equal(row({ agency: true }).agency, 1);
assert.equal(row({ url: 'https://Acme.ie/jobs/1/?utm_source=x&id=9#top', apply_url: '' }).link, 'https://acme.ie/jobs/1?id=9');
// The gate: what is no job, over or older than the team wants does not come in.
assert.equal(why({ title: 'General Application' }), 'no-job');
assert.equal(why({ title: 'Animator', type: 'Open Application' }), 'no-job');
assert.equal(why({ until: day(1) }), 'over');
assert.equal(P.check(job({ until: today }), today).ok, true, 'its last day is today');
assert.deepEqual([P.check(job({ posted: day(61) }), today, day(60)).reason, P.check(job({ posted: day(60) }), today, day(60)).ok, P.check(job({ posted: day(61) }), today).ok, P.check(job({ posted: '' }), today, day(60)).ok], ['too-old', true, true, true], 'older than the first day that is kept; one without a day stays');
assert.equal(P.check(job({ posted: day(90), reposted: day(4) }), today, day(60)).ok, true, 'posted again four days ago');
// Each thing in a field of its own, clean.
const tidy = row({ title: '🚨 Sales Lead 🇮🇪 –', company: 'Acme_Ireland &amp; Co', place: 'Dublin, Dublin, IRL; London, UK', department: '4119 Sales - CD0403', pay: '€35k - €45k DOE', type: 'Permanent, Full-Time' });
assert.deepEqual([tidy.title, tidy.company, tidy.place, tidy.country, tidy.department, tidy.terms, tidy.pay, tidy.payLow, tidy.payHigh, tidy.payMoney, tidy.payPer], ['Sales Lead', 'Acme Ireland & Co', 'Dublin, Ireland / London, United Kingdom', 'GB IE', 'Sales', 'full perm', null, 35000, 45000, 'EUR', 'year']);
assert.deepEqual([row({ pay: 'Competitive' }), row({ pay: 'Grade 4 to 7' })].map((one) => [one.pay, one.payMoney]), [[null, null], ['Grade 4 to 7', null]], 'words that say nothing are not kept, a number that is no sum is');
assert.deepEqual([row({ pay: '', text: 'Salary: €40,000 to €50,000 a year' }), row({ pay: undefined })].map((one) => [one.payLow, one.payHigh, 'payLow' in one, JSON.stringify(one).includes('Salary')]), [[40000, 50000, true, false], [undefined, undefined, false, false]],
  'the pay is read from the words of the advert, which go no further. Not a word about it: what is known stays');
assert.deepEqual(['mode', 'type'].filter((name) => name in tidy), [], 'the employer\'s own words for them are not kept');
// The words of a customer's target roles: each role on its own, short joining words left out.
assert.deepEqual(P.words('Sales Development Representative (SDR), Account Executive; Head of Sales / BDR'),
  [['sales', 'development', 'representative'], ['sdr'], ['account', 'executive'], ['head', 'sales'], ['bdr']]);
assert.deepEqual(P.words(''), []);
assert.deepEqual(P.words('R&D engineer, C++ developer, UX'), [['r&d', 'engineer'], ['c++', 'developer'], ['ux']]);
assert.equal(P.words(Array.from({ length: 30 }, (_, i) => 'role' + i).join(', ')).length, 8, 'at most eight roles are compared');

// ---------- Part 2: the worker ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
for (const name of names) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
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
  first() { calls++; return sql.prepare(this.query).get(...this.args) || null; }
  all() { calls++; return this.read(); }
  run() { calls++; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls++;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const put = (query, ...args) => sql.prepare(query).run(...args);
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, BACKUPS: {}, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
let outside = 0;
globalThis.fetch = async () => { outside++; return new Response('{}', { status: 200 }); };
const origin = 'https://gradharbour.example';
const as = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner');
let ip = 10;
async function call(path, { method = 'GET', data, headers = owner } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return text ? JSON.parse(text) : {};
}
let studioKey;
async function agent(path, { method = 'GET', data, raw, auth } = {}, status = 200) {
  const body = raw ?? (data ? JSON.stringify(data) : undefined);
  const response = await worker.fetch(new Request(origin + path, { method, headers: { authorization: 'Bearer ' + (auth ?? studioKey),
    ...(body ? { 'content-type': 'application/json' } : {}) }, body }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return text ? JSON.parse(text) : {};
}
for (const id of ['owner', 'desk', 'admin', 'eva', 'liam']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/staff/access', { method: 'PUT', data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
await call('/api/staff/access', { method: 'PUT', data: { email: 'admin@example.com', role: 'admin', enabled: true } });
await call('/api/me/details', { method: 'PUT', headers: as('eva'), data: { values: { name: 'Eva Example', locations: 'Dublin, Ireland', educationLevel: 'master',
  educationSubject: 'Marketing', roles: 'Sales Development Representative (SDR), Account Executive', skills: 'Sales, CRM' } } });
await call('/api/me/details', { method: 'PUT', headers: as('liam'), data: { values: { name: 'Liam Test', locations: 'Cork', educationLevel: 'bachelor',
  roles: 'Nurse', skills: 'Care' } } });

// 1. The key: an owner chooses what it opens. A Scrape Studio key sees no customer.
studioKey = (await call('/api/staff/agents', { method: 'POST', data: { name: 'scrape-studio', scope: 'scraper' } }, 201)).key;
const agentKey = (await call('/api/staff/agents', { method: 'POST', data: { name: 'desk-agent' } }, 201)).key;
await call('/api/staff/agents', { method: 'POST', data: { name: 'odd', scope: 'everything' } }, 422);
const listed = (await call('/api/staff/agents')).agents;
assert.deepEqual(Object.fromEntries(listed.map((a) => [a.name, a.scope])), { 'desk-agent': 'all', 'scrape-studio': 'scraper' });
for (const [path, method] of [['/api/agent/roster', 'GET'], ['/api/agent/knowledge', 'GET'], ['/api/agent/people/eva', 'GET'], ['/api/agent/people/eva/cv', 'GET'],
  ['/api/agent/people/eva/connections', 'GET'], ['/api/agent/runs', 'POST'], ['/api/agent/leases', 'POST'], ['/api/agent/sync', 'POST'], ['/api/agent/cv', 'PUT'], ['/api/agent/nothing', 'GET']]) {
  const refused = await agent(path, { method, ...(method === 'GET' ? {} : { data: { candidateId: 'eva', email: 'eva@example.com' } }) }, 403);
  assert.match(refused.error, /Scrape Studio/, path);
  assert.ok(!JSON.stringify(refused).includes('eva'), path);
}
await agent('/api/agent/roster', { auth: agentKey });
await agent('/api/agent/contacts/optouts');
// A revoked name can be made again with another scope.
await call('/api/staff/agents', { method: 'POST', data: { name: 'spare', scope: 'scraper' } }, 201);
await call('/api/staff/agents/spare', { method: 'DELETE' });
const spare = (await call('/api/staff/agents', { method: 'POST', data: { name: 'spare' } }, 201)).key;
await agent('/api/agent/roster', { auth: spare });
// Scrape Studio may make its key itself. Then only the code of it (its SHA-256) comes here, and no key goes out.
const ownKey = 'gha_' + 'o'.repeat(43), ownCode = (await import('node:crypto')).createHash('sha256').update(ownKey).digest('hex');
await agent('/api/agent/scrapes', { auth: ownKey }, 401);
for (const data of [{ scope: 'scraper', code: ownKey }, { scope: 'scraper', code: ownCode.slice(1) }, { scope: 'all', code: ownCode }, { code: ownCode }]) {
  await call('/api/staff/agents', { method: 'POST', data: { name: 'own-key', ...data } }, 422);
}
assert.deepEqual(Object.keys(await call('/api/staff/agents', { method: 'POST', data: { name: 'own-key', scope: 'scraper', code: ownCode.toUpperCase() } }, 201)), ['agent'], 'no key to show');
await agent('/api/agent/scrapes', { auth: ownKey });
await agent('/api/agent/roster', { auth: ownKey }, 403);
await agent('/api/agent/scrapes', { auth: ownCode }, 401);
await call('/api/staff/agents', { method: 'POST', data: { name: 'other', scope: 'scraper', code: ownCode } }, 409);
await call('/api/staff/agents/own-key', { method: 'DELETE' });
await agent('/api/agent/scrapes', { auth: ownKey }, 401);
await call('/api/staff/agents', { method: 'POST', data: { name: 'own-key', scope: 'scraper', code: ownCode } }, 409); // a revoked key does not come back
await agent('/api/agent/scrapes', { auth: ownKey }, 401);
const nextKey = 'gha_' + 'p'.repeat(43);
await call('/api/staff/agents', { method: 'POST', data: { name: 'own-key', scope: 'scraper', code: (await import('node:crypto')).createHash('sha256').update(nextKey).digest('hex') } }, 201);
await agent('/api/agent/scrapes', { auth: nextKey });
await call('/api/staff/agents/own-key', { method: 'DELETE' });

// 2. Jobs in.
const post = (body, status) => agent('/api/agent/jobs', { method: 'POST', data: { event: 'jobs', id: 'd1', sent_at: '2026-12-23T10:00:00Z', project: 'gradharbour', part: 1, parts: 1, ...body } }, status);
await agent('/api/agent/jobs', { method: 'POST', data: { event: 'jobs', jobs: [] }, auth: 'gha_' + 'x'.repeat(43) }, 401);
assert.deepEqual(await agent('/api/agent/jobs', { method: 'POST', data: { event: 'ping', id: 'p' } }), { ok: true, contract: 3, asks: [] }, 'the Test button');
await agent('/api/agent/jobs', { method: 'PUT', data: {} }, 405);
await post({ event: 'results', rows: [] }, 422);
await post({ jobs: 'x' }, 422);
await post({ gone: {} }, 422);
await post({ jobs: Array.from({ length: 51 }, (_, i) => job({ id: 'j' + i })) }, 413);
await post({ gone: Array.from({ length: 51 }, (_, i) => ({ id: 'j' + i })) }, 413);
assert.match((await agent('/api/agent/jobs', { method: 'POST', raw: JSON.stringify({ event: 'jobs', jobs: [job({ text: 'x'.repeat(140000) })] }) }, 413)).error, /too large|text/i);
calls = 0;
const first = await post({ jobs: [
  job(),
  job({ id: 'lever:globex:7', title: 'Account Executive', company: 'Globex Teoranta', domain: 'globex.ie', url: 'https://jobs.lever.co/globex/7', apply_url: '', place: 'Cork', system: 'lever', posted: day(1) }),
  job({ id: 'site:acme:nurse', title: 'Staff Nurse', url: 'https://careers.acme.ie/jobs/nurse', place: 'Remote, Ireland', mode: 'remote', department: 'Care' }),
  job({ id: 'li:55', title: 'Senior Account Executive', company: 'Initech', domain: 'initech.com', url: 'https://www.linkedin.com/jobs/view/55?trk=x', system: 'linkedin', posted: day(0) }),
  job({ id: 'again', url: 'https://boards.greenhouse.io/acme/jobs/101?utm_source=board' }),
  job({ id: 'bad', url: 'http://acme.ie/1' }),
  job({ id: 'open?', verdict: 'again', url: 'https://acme.ie/2' }),
], text: 'ignored', read_since: '2026-12-23T09:30:00Z', open: 4 });
assert.ok(calls <= 6, 'one post stays far below the database limit: ' + calls);
assert.deepEqual(first, { ok: true, contract: 3, counts: { created: 4, updated: 0, unchanged: 0, closed: 0, dropped: 0, rejected: 3 },
  rejected: [{ id: 'again', reason: 'duplicate' }, { id: 'bad', reason: 'no-link' }, { id: 'open?', reason: 'not-checked' }], asks: [] });
const stored = (where = '1=1') => sql.prepare('SELECT * FROM job_finds WHERE ' + where + ' ORDER BY id').all();
assert.equal(stored().length, 4);
assert.equal(stored()[0].sent_by, 'scrape-studio');
assert.ok(!Object.keys(stored()[0]).some((name) => /text|description/.test(name)), 'no advert text is kept');
const second = await post({ jobs: [job({ checked_at: '2026-12-23T12:00:00Z' }), job({ id: 'lever:globex:7', title: 'Account Executive, SMB', company: 'Globex Teoranta', domain: 'globex.ie',
  url: 'https://jobs.lever.co/globex/7', apply_url: '', place: 'Cork', system: 'lever', posted: day(1), change: 'changed' })] });
assert.deepEqual(second.counts, { created: 0, updated: 1, unchanged: 1, closed: 0, dropped: 0, rejected: 0 }, 'a later look alone is no change');
assert.equal(stored("studio_id = 'lever:globex:7'")[0].title, 'Account Executive, SMB');
assert.equal(stored("studio_id = 'lever:globex:7'")[0].received_at <= stored("studio_id = 'lever:globex:7'")[0].updated_at, true);
// Closed and dropped; an unknown one and one without a link change nothing; closed again changes nothing; open again opens it.
const shut = await post({ gone: [{ id: 'lever:globex:7', how: 'closed', reason: 'The page says the job is closed.', title: 'x', company: 'Globex', url: 'https://jobs.lever.co/globex/7?utm_medium=a' },
  { id: 'li:55', how: 'dropped', reason: 'It does not say where it is.', title: 'x', company: 'Initech', url: 'https://www.linkedin.com/jobs/view/55' },
  { id: 'never', how: 'closed', reason: '', title: 'x', company: 'x', url: 'https://acme.ie/never' }, { id: 'nolink', how: 'closed' }] });
assert.deepEqual(shut.counts, { created: 0, updated: 0, unchanged: 0, closed: 1, dropped: 1, rejected: 1 });
assert.deepEqual(shut.rejected, [{ id: 'nolink', reason: 'no-link' }]);
const closed = stored("studio_id = 'lever:globex:7'")[0];
assert.equal(closed.status, 'closed');
assert.equal(closed.closed_reason, 'The page says the job is closed.');
assert.ok(closed.closed_at);
assert.equal((await post({ gone: [{ id: 'lever:globex:7', how: 'closed', reason: 'again', url: 'https://jobs.lever.co/globex/7' }] })).counts.closed, 0);
assert.equal(stored("studio_id = 'lever:globex:7'")[0].closed_reason, 'The page says the job is closed.');
const back = await post({ jobs: [job({ id: 'lever:globex:7', title: 'Account Executive, SMB', company: 'Globex Teoranta', domain: 'globex.ie', url: 'https://jobs.lever.co/globex/7', apply_url: '', place: 'Cork', system: 'lever', posted: day(1) })] });
assert.equal(back.counts.updated, 1, 'a job that is open again is a change');
assert.deepEqual([stored("studio_id = 'lever:globex:7'")[0]].map((r) => [r.status, r.closed_at, r.closed_reason]), [['open', null, null]]);
// The activity log: one entry for a post that changed something, with numbers only; none for a post without news.
const logged = () => sql.prepare("SELECT actor_kind, actor_email, details FROM staff_activity WHERE action = 'Jobs received from Scrape Studio' ORDER BY occurred_at, rowid").all();
const before = logged().length;
assert.equal(before, 4);
assert.equal(logged()[0].actor_email, 'agent:scrape-studio');
assert.ok(!/acme|globex|http/i.test(logged()[0].details));
await post({ jobs: [], gone: [], read_since: '2026-12-23T13:00:00Z', open: 3 });
assert.equal(logged().length, before, 'a post that only says "I was here" is not logged');
// Fifty full jobs fit in one post.
calls = 0;
const bulk = (from) => Array.from({ length: 50 }, (_, n) => n + from).map((i) => job({ id: 'bulk:' + i, title: 'Production Warehouse Operative ' + i, company: 'Bulk & Sons', domain: 'bulk.ie', url: 'https://bulk.ie/jobs/' + i, apply_url: '', department: 'Logistics', posted: day(20) }));
assert.equal((await post({ jobs: bulk(0) })).counts.created, 50);
assert.ok(calls <= 6);
assert.equal((await post({ jobs: bulk(50) })).counts.created, 50);

// 3. The list for the agents that prepare applications: pages, only what changed, open or everything.
const page1 = await agent('/api/agent/jobs?limit=60', { auth: agentKey });
assert.equal(page1.jobs.length, 60);
const page2 = await agent(`/api/agent/jobs?limit=60&since=${encodeURIComponent(page1.next.since)}&after=${page1.next.after}`, { auth: agentKey });
assert.equal(page2.jobs.length, 43);
assert.equal(page2.next, null);
assert.equal(new Set([...page1.jobs, ...page2.jobs].map((j) => j.id)).size, 103, 'every open job once');
const acme = [...page1.jobs, ...page2.jobs].find((j) => j.company === 'Acme' && j.title.startsWith('Sales'));
assert.deepEqual(Object.keys(acme).sort(), ['agency', 'applyUrl', 'byHand', 'checkedAt', 'closedReason', 'company', 'companySite', 'department', 'foundOn', 'freshOn', 'id', 'mode', 'pay', 'payLow', 'payHigh', 'payMoney', 'payPer', 'place',
  'postedOn', 'status', 'system', 'title', 'type', 'updatedAt', 'url', 'validUntil', 'country', 'way', 'terms', 'firstOn', 'repostedOn', 'level', 'speaks', 'speaksPlus', 'needsLanguage', 'writtenIn', 'visa'].sort(), 'with what the advert says about itself');
assert.deepEqual([acme.mode, acme.way, acme.type, acme.terms, acme.pay], ['hybrid', 'hybrid', 'full-time', 'full', null], 'in words and in codes');
const everything = await agent('/api/agent/jobs?status=all&limit=300', { auth: agentKey });
const board = everything.jobs.find((j) => j.company === 'Initech');
assert.equal(board.status, 'dropped');
assert.equal(board.byHand, true, 'LinkedIn, Indeed and Glassdoor are for a person only');
assert.equal(acme.byHand, false);
await agent('/api/agent/jobs?since=yesterday', {}, 422);
await agent('/api/agent/jobs?status=odd', {}, 422);
assert.equal((await agent('/api/agent/jobs?limit=9999')).jobs.length, 103, 'the limit has a top');

// The whole list again (a new start of Scrape Studio, or the team asked): what is not in it any more is taken out, but only once all of it is here.
const record = (r) => ({ change: 'new', id: r.studio_id, title: r.title, company: r.company, domain: r.company_site, place: r.place, mode: r.way, type: r.terms === 'full' ? 'full-time' : '', pay: '', department: r.department, url: r.url,
  apply_url: r.apply_url || '', posted: r.posted_on || '', until: r.valid_until || '', found_on: r.found_on, system: r.system, agency: Boolean(r.agency), verdict: 'true', reason: '', first_seen: r.fresh_on });
const openNow = stored("status = 'open'");
assert.equal(openNow.length, 103);
const stillThere = openNow.filter((r) => r.studio_id !== 'bulk:99').map(record);
await new Promise((resolve) => setTimeout(resolve, 5));
const startedAt = new Date().toISOString();
const part1 = await post({ full: startedAt, jobs: stillThere.slice(0, 50) });
assert.deepEqual(part1.counts, { created: 0, updated: 0, unchanged: 50, closed: 0, dropped: 0, rejected: 0 }, 'the same jobs again are no news');
const early = await post({ full: startedAt, end: true, open: 102, jobs: [] });
assert.deepEqual([early.counts.dropped, early.full], [0, { here: 50 }], 'half a list takes nothing out');
await post({ full: startedAt, jobs: stillThere.slice(50, 100) });
await post({ jobs: [job({ id: 'late', url: 'https://acme.ie/late' })] });
const whole = await post({ full: startedAt, end: true, open: 102, jobs: stillThere.slice(100) });
assert.deepEqual([whole.counts.dropped, whole.full], [1, { here: 102 }]);
const lost = stored("studio_id = 'bulk:99'")[0];
assert.deepEqual([lost.status, lost.closed_reason], ['dropped', 'It is not in the whole list of Scrape Studio any more.']);
assert.equal(stored("studio_id = 'late'")[0].status, 'open', 'a job that came while the list was on its way stays');
sql.exec("DELETE FROM job_finds WHERE studio_id = 'late'");
assert.deepEqual(stored("status = 'open'").map((r) => r.updated_at), openNow.filter((r) => r.studio_id !== 'bulk:99').map((r) => r.updated_at), 'the agents do not have to read everything again');
assert.equal((await post({ full: startedAt, end: true, open: 102, jobs: [] })).counts.dropped, 0, 'said twice is fine');
const older = new Date(Date.parse(startedAt) - 3600000).toISOString();
assert.equal((await post({ full: older, end: true, open: 1, jobs: [stillThere[0]] })).counts.dropped, 0, 'an older list that arrives late takes nothing out');
assert.equal(stored("studio_id = '" + stillThere[0].id + "'")[0].listed_at, startedAt);
await post({ full: startedAt, end: true, jobs: [] }, 422);
await post({ full: startedAt, end: true, open: 0, jobs: [] }, 422);
await post({ full: 'now', jobs: [] }, 422);
assert.match((await post({ full: day(-3) + 'T00:00:00Z', jobs: [] }, 422)).error, /clock/i, 'a list from the future would block every later one');
assert.equal((await post({ jobs: [record(lost)], open: 3 })).counts.updated, 1, 'a job that is found again is open again');
assert.equal(stored("status = 'open'").length, 103);

// 4. What the team asks for. Never with a customer's details in it.
for (const headers of [as('eva'), as('desk')]) await call('/api/staff/scrapes', { method: 'POST', headers, data: { kind: 'project' } }, 403);
const ask = (data, status = 201, headers = as('admin')) => call('/api/staff/scrapes', { method: 'POST', headers, data }, status);
await ask({ kind: 'odd' }, 422);
await ask({ kind: 'employer', value: 'not a site' }, 422);
await ask({ kind: 'search', value: '' }, 422);
await ask({ kind: 'search', value: 'jobs for eva@example.com' }, 422);
await ask({ kind: 'contacts', value: 'gmail.com' }, 422);
const all1 = (await ask({ kind: 'project' })).ask;
assert.deepEqual([all1.kind, all1.value, all1.place, all1.state], ['project', '', '', 'waiting']);
assert.equal((await ask({ kind: 'project' }, 200)).ask.id, all1.id, 'the same request is not made twice');
const emp = (await ask({ kind: 'employer', value: 'https://www.Stripe.com/jobs?x=1' })).ask;
assert.equal(emp.value, 'https://www.stripe.com/jobs?x=1');
const search = (await ask({ kind: 'search', value: ' Data  Analyst ', place: 'Galway' })).ask;
assert.deepEqual([search.value, search.place], ['Data Analyst', 'Galway']);
const mail = (await ask({ kind: 'contacts', value: 'https://www.stripe.com/about' })).ask;
assert.equal(mail.value, 'stripe.com');
const waiting = await agent('/api/agent/scrapes');
assert.deepEqual(waiting.asks.map((a) => [a.id, a.kind, a.value, a.place]), [[all1.id, 'project', '', ''], [emp.id, 'employer', emp.value, ''], [search.id, 'search', 'Data Analyst', 'Galway'], [mail.id, 'contacts', 'stripe.com', '']]);
assert.deepEqual(Object.keys(waiting.asks[0]).sort(), ['askedAt', 'id', 'kind', 'place', 'value'], 'not who asked');
assert.equal((await post({ jobs: [] })).asks.length, 4, 'every answer brings the waiting requests along');
const tell = (id, data, status) => agent('/api/agent/scrapes/' + id, { method: 'POST', data }, status);
assert.equal((await tell(all1.id, { state: 'taken' })).ask.state, 'taken');
assert.equal((await tell(all1.id, { state: 'taken' })).ask.state, 'taken', 'said twice is fine');
assert.deepEqual((await agent('/api/agent/scrapes')).asks.map((a) => a.id), [emp.id, search.id, mail.id], 'a request that was taken is not given out again');
assert.deepEqual((({ state, message, found }) => ({ state, message, found }))((await tell(all1.id, { state: 'done', message: '60 employers read.', found: 1165 })).ask), { state: 'done', message: '60 employers read.', found: 1165 });
await tell(all1.id, { state: 'taken' }, 409);
await tell(emp.id, { state: 'failed', message: 'The site does not let robots in.' });
await tell(999, { state: 'done' }, 404);
await tell(search.id, { state: 'waiting' }, 422);
await call('/api/staff/scrapes/' + search.id, { method: 'DELETE', headers: as('desk') }, 403);
assert.equal((await call('/api/staff/scrapes/' + search.id, { method: 'DELETE', headers: as('admin') })).ask.state, 'cancelled');
await call('/api/staff/scrapes/' + search.id, { method: 'DELETE' }, 409);
assert.match((await tell(search.id, { state: 'done' }, 409)).error, /cancelled/);
for (let i = 0; i < 19; i++) await ask({ kind: 'search', value: 'Role ' + i });
assert.match((await ask({ kind: 'search', value: 'One too many' }, 409)).error, /20/);
sql.exec("DELETE FROM scrape_requests WHERE value LIKE 'Role %'");

// 4b. The full contract (S/studio-contract, docs/SCRAPE-STUDIO.md): new facts, adverts seen open, a full search, progress, a repeat. Everything above was
// said by the Scrape Studio that runs today, which knows none of it.
{
  const facts = (id) => { const { level, needs_language, written_in, visa, updated_at } = stored("studio_id = '" + id + "'")[0]; return { level, needs_language, written_in, visa, updated_at }; };
  const known = (extra) => job({ id: 'facts', url: 'https://acme.ie/facts', ...extra });
  assert.equal((await post({ jobs: [known({ level: 'graduate', needs_language: 'de nl', written_in: 'en', visa: 'offers' })] })).counts.created, 1);
  const told = facts('facts');
  assert.deepEqual({ ...told, updated_at: 0 }, { level: 'graduate', needs_language: 'de nl', written_in: 'en', visa: 'offers', updated_at: 0 });
  assert.equal((await post({ jobs: [known()] })).counts.unchanged, 1, 'an older Scrape Studio that does not send them wipes nothing');
  assert.deepEqual(facts('facts'), told);
  assert.equal((await post({ jobs: [known({ level: '', needs_language: '', written_in: 'en', visa: '' })] })).counts.updated, 1, 'an empty one says that the advert does not tell');
  assert.deepEqual({ ...facts('facts'), updated_at: 0 }, { level: null, needs_language: null, written_in: 'en', visa: null, updated_at: 0 });
  assert.equal((await post({ jobs: [known({ level: 'boss', needs_language: 'German', written_in: ['en'], visa: 'no' })] })).counts.rejected, 0, 'a value nobody knows is left out, the job is kept');
  assert.deepEqual({ ...facts('facts'), updated_at: 0 }, { level: null, needs_language: null, written_in: 'en', visa: null, updated_at: 0 });
  assert.deepEqual((({ level, needsLanguage, writtenIn, visa }) => [level, needsLanguage, writtenIn, visa])((await agent('/api/agent/jobs?status=all', { auth: agentKey })).jobs.find((j) => j.url === 'https://acme.ie/facts')), [null, null, 'en', null]);
  // The languages it needs, in groups: all of them, and of a group one is enough. The older field has no groups, so one of its languages is enough.
  const tongues = () => { const { speaks, speaks_plus, needs_language, written_in } = stored("studio_id = 'facts'")[0]; return [speaks, speaks_plus, needs_language, written_in]; };
  const now4 = async (extra) => { await post({ jobs: [known(extra)] }); return tongues(); };
  assert.deepEqual(await now4({ needs_language: 'de nl', written_in: 'en' }), ['de/nl', null, 'de nl', 'en']);
  assert.deepEqual(await now4({ speaks: 'de fr/nl', speaks_plus: 'es yue', written_in: 'en' }), ['de fr/nl', 'es yue', 'de fr nl', 'en']);
  assert.deepEqual(await now4({}), ['de fr/nl', 'es yue', 'de fr nl', 'en'], 'who does not send them wipes nothing');
  assert.deepEqual(await now4({ speaks: '', speaks_plus: '' }), ['', '', null, 'en'], 'read, and it needs none');
  assert.deepEqual(await now4({ speaks: 'German!', speaks_plus: 'de gsw' }), [null, 'de xx', null, 'en'], 'what nobody can read is not known');
  assert.deepEqual(await now4({ title: 'Representative (German and Italian speaking)' }), ['de it', 'de xx', null, 'en'], 'until the advert was read its title says it');
  assert.deepEqual(await now4({ title: 'Representative (German and Italian speaking)', speaks: 'de', speaks_plus: 'it' }), ['de', 'it', 'de', 'en'], 'and then the advert does');
  assert.deepEqual((({ speaks, speaksPlus }) => [speaks, speaksPlus])((await agent('/api/agent/jobs?status=all', { auth: agentKey })).jobs.find((j) => j.url === 'https://acme.ie/facts')), ['de', 'it']);
  sql.exec("DELETE FROM job_finds WHERE studio_id = 'facts'; DELETE FROM automation_state WHERE key LIKE 'scrape-studio:new:%'");

  // A later Scrape Studio, made up: new fields, a board, a language and a level we do not know, and a higher number. Nothing is refused, the known part is
  // used, the unknown one is kept in short beside the job, and an owner reads one line. (The words of facts above are news as well, so begin again.)
  const learned = () => sql.prepare("SELECT key FROM automation_state WHERE key LIKE 'scrape-studio:new:%' ORDER BY key").all().map((row) => row.key.slice(18));
  const forget = () => sql.exec("DELETE FROM automation_state WHERE key LIKE 'scrape-studio:new:%'");
  const list = async (who) => (await call('/api/staff/jobs-found', { headers: who })).studio;
  forget();
  assert.deepEqual(await list(owner).then(({ news, contract, ours }) => ({ news, contract, ours })), { news: [], contract: null, ours: 3 });
  const later = (extra) => job({ id: 'later', url: 'https://acme.ie/later', system: 'NewBoard', level: 'principal', needs_language: 'de gsw', remote_days: 3, benefits: ['Bike', 'Pension'], ...extra });
  const came = await post({ contract: 3, jobs: [later({ about: 'x'.repeat(4000), recruiter: 'jane@acme.ie', phone: '+353 1 234 5678', deep: { a: { b: 1 } }, nothing: null, '<b>x</b>': 1, constructor: 'odd' })] });
  assert.deepEqual([came.counts.created, came.counts.rejected, came.contract], [1, 0, 3]);
  const kept = stored("studio_id = 'later'")[0];
  assert.deepEqual([kept.system, kept.level, kept.needs_language], ['NewBoard', null, 'de xx'], 'the known part is used: German, or another language');
  assert.deepEqual(JSON.parse(kept.more_json), { level: 'principal', needs_language: 'de gsw', remote_days: '3', benefits: 'Bike, Pension', about: 'a long text, not kept', recruiter: 'an address or a number, not kept', phone: 'an address or a number, not kept', deep: 'several values', constructor: 'odd' });
  assert.deepEqual((await list(owner)).news, ['board newboard', 'field about', 'field benefits', 'field constructor', 'field deep', 'field phone', 'field recruiter', 'field remote_days', 'language gsw', 'level principal']);
  assert.deepEqual([(await list(owner)).contract, (await list(as('admin'))).news, (await list(as('admin'))).contract], [3, undefined, undefined], 'only an owner reads it');
  assert.equal((await call('/api/staff/jobs-found?q=Representative')).jobs.find((j) => j.url === 'https://acme.ie/later').more.remote_days, '3');
  assert.ok(!('more' in (await agent('/api/agent/jobs?status=all', { auth: agentKey })).jobs.find((j) => j.url === 'https://acme.ie/later')), 'the agents get what the contract names');
  assert.equal((await post({ contract: 3, jobs: [later({ remote_days: 4 })] })).counts.unchanged, 1, 'a change in what we do not know is no news');
  // Nobody's name, address or number comes in by an unknown field, and none becomes a word of the line for owners.
  await post({ contract: 3, jobs: [job({ id: 'person', url: 'https://acme.ie/person', recruiter_name: 'Mary Byrne', contact_name: '', mobile: ' ', posted_by: ['Mary Byrne', 'Tom Ward'], hiring_manager: 'Tom Ward', tel: '087.123.4567', team: 'Sales, 087/123.4567',
    visa: 'ask Mary on 087 123 4567', level: 'mary@acme.ie', needs_language: 'ask Tom on 087 123 4567', contacts: 3 })] });
  const person = stored("studio_id = 'person'")[0].more_json;
  assert.doesNotMatch(person + learned().join(' '), /mary|byrne|tom|ward|4567/i);
  assert.deepEqual([JSON.parse(person).recruiter_name, JSON.parse(person).contacts], ['a person, not kept', '3']);
  sql.exec("DELETE FROM job_finds WHERE studio_id = 'person'"); sql.exec("DELETE FROM automation_state WHERE key LIKE 'scrape-studio:new:%' AND (key LIKE '%name' OR key LIKE '%_by' OR key LIKE '%manager' OR key LIKE '%tel' OR key LIKE '%team' OR key LIKE '%contacts' OR key LIKE '% visa' OR key LIKE '%:visa%')");
  // An older one: no number, no new fields. A number that is none is no number. 99 is only a number.
  for (const [contract, is] of [[undefined, null], [99, 99], ['3', null], [-1, null], [1e9, null]]) { await post({ contract, jobs: [] }); assert.equal((await list(owner)).contract, is, String(contract)); }
  // After two weeks it is no news any more, and it does not come back as news.
  const all0 = learned();
  sql.prepare("UPDATE automation_state SET updated_at = ? WHERE key = 'scrape-studio:new:field remote_days'").run(day(15) + 'T00:00:00.000Z');
  await post({ jobs: [later()] });
  assert.ok(!(await list(owner)).news.includes('field remote_days') && (await list(owner)).news.includes('field benefits'));
  assert.deepEqual(learned(), all0);
  // 5,000 jobs with 30 unknown fields each, every name another one: every job is there, 2 KB at most, and what is remembered has an end.
  forget();
  const flood = (from) => Array.from({ length: 50 }, (_, n) => job({ id: 'flood:' + (from + n), url: 'https://flood.ie/jobs/' + (from + n), apply_url: '', company: 'Flood', domain: 'flood.ie', reason: '',
    ...Object.fromEntries(Array.from({ length: 30 }, (_, f) => ['f' + (from + n) + '_' + f, 'value \u00e9 ' + 'y'.repeat(40)])) }));
  calls = 0;
  const began = performance.now();
  for (let from = 0; from < 5000; from += 50) assert.equal((await post({ contract: 99, jobs: flood(from) })).counts.created, 50);
  assert.ok(calls <= 700, 'seven calls for a post: ' + calls);
  console.log('5,000 jobs with 30 unknown fields each: ' + Math.round((performance.now() - began) / 100) + ' ms for a post of 50, with this database');
  assert.equal(stored("studio_id LIKE 'flood:%'").length, 5000);
  assert.ok(stored("studio_id LIKE 'flood:%'").every((row) => Buffer.byteLength(row.more_json) <= 2048 && row.more_json.length > 1500));
  assert.equal(learned().length, 200);
  sql.exec("DELETE FROM job_finds WHERE studio_id = 'later' OR studio_id LIKE 'flood:%'");
  forget();
  await post({ jobs: [] });

  // A search in full. A Scrape Studio outside gets what was asked and nothing about the team.
  const wanted = { titles: ['Data Analyst', ' Business  Analyst ', 'Data Analyst'], places: ['Ireland'], levels: ['graduate', 'junior'], ways: ['hybrid', 'remote'], days: 14, skills: ['SQL'], languages: ['English'] };
  const full = (await ask({ kind: 'search', ask: wanted, repeat: 'twice' })).ask;
  const out = (await agent('/api/agent/scrapes')).asks.find((a) => a.id === full.id);
  const { id: askId, askedAt, ...rest } = out;
  assert.deepEqual(rest, { kind: 'search', value: 'Data Analyst, Business Analyst', place: 'Ireland', ask: { look: ['sources', 'companies'], most: 200, titles: ['Data Analyst', 'Business Analyst'], places: ['Ireland'], levels: ['graduate', 'junior'],
    ways: ['hybrid', 'remote'], skills: ['SQL'], languages: ['English'], days: 14 } }, 'nobody is told that it repeats, who asked or for whom');
  assert.equal((await ask({ kind: 'search', ask: wanted }, 200)).ask.id, full.id, 'the same search is not made twice');
  // Today's Scrape Studio reads value and place, and splits both at the commas.
  assert.deepEqual([out.value.split(', '), out.place.split(', ')], [['Data Analyst', 'Business Analyst'], ['Ireland']]);
  // Asked, looked at as one outside sees it, and taken away again.
  const looked = async (data) => {
    const { ask: made } = await ask(data);
    const seen = (await agent('/api/agent/scrapes')).asks.find((a) => a.id === made.id);
    sql.prepare('DELETE FROM scrape_requests WHERE id = ?').run(made.id);
    return seen;
  };
  const many = await looked({ kind: 'search', ask: { titles: Array.from({ length: 60 }, (_, i) => 'Role number ' + i) } });
  assert.ok(many.value.length <= 200 && many.ask.titles.length === 60 && many.ask.titles.slice(0, 3).every((title) => many.value.includes(title)) && !/,$/.test(many.value), 'a long list is cut between two titles for the older one');
  for (const [bad, words] of [[{ titles: [] }, /job title/], [{ titles: 'Data' }, /list/], [{ titles: ['a'] }, /2 letters/], [{ titles: ['x'.repeat(121)] }, /at most 60/], [{ titles: Array.from({ length: 61 }, (_, i) => 'Role ' + i) }, /at most 60/],
    [{ titles: ['Nurse'], levels: ['boss'] }, /list/], [{ titles: ['Nurse'], days: 366 }, /0 to 365/], [{ titles: ['Nurse'], most: 1001 }, /0 to 1000/], [{ titles: ['Nurse'], fresh: 1.5 }, /0 to 168/], [{ titles: ['Nurse'], customer: 'eva' }, /no field/],
    [{ titles: ['Nurse'], employers: ['https://www.linkedin.com/company/x'] }, /not read/], [{ titles: ['Nurse'], skills: ['eva@example.com'] }, /Never a customer/], [{ titles: ['Nurse'], skip: ['Eva Example'] }, /name of a customer/],
    [{ titles: ['Nurse'], places: ['near EVA  EXAMPLE, Dublin'] }, /name of a customer/], [{ titles: Array.from({ length: 60 }, (_, i) => 'x'.repeat(110) + i) }, /too long/]]) assert.match((await ask({ kind: 'search', ask: bad }, 422)).error, words, JSON.stringify(bad).slice(0, 80));
  assert.match((await ask({ kind: 'search', value: 'Eva Example' }, 422)).error, /name of a customer/);
  // Names as people have them and as a teammate types them, and a name that only their application service knows.
  const hers = sql.prepare("SELECT name FROM candidate_profiles WHERE candidate_id = 'eva'").get().name;
  for (const [name, typed] of [['Zoë O’Brien', "zoe o'brien"], ['José García', 'José García'], ['Mary-Ann  Walsh', 'Mary Ann Walsh'], ['Seán Ó Súilleabháin', 'SEÁN Ó SÚILLEABHÁIN'], ['王 小明', '王 小明']]) {
    sql.prepare("UPDATE candidate_profiles SET name = ? WHERE candidate_id = 'eva'").run(name);
    assert.match((await ask({ kind: 'search', value: 'CV for ' + typed }, 422)).error, /name of a customer/, name);
    assert.ok(await looked({ kind: 'search', value: 'Brien Analyst' }), 'one name alone is no customer');
  }
  sql.prepare("UPDATE candidate_profiles SET name = ? WHERE candidate_id = 'eva'").run(hers);
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('liam', 'active', 1, 'cv', '{\"name\":\"Benjamin Okafor\"}', ?)", today);
  assert.match((await ask({ kind: 'search', ask: { titles: ['Analyst Benjamin Okafor'] } }, 422)).error, /name of a customer/);
  sql.exec("DELETE FROM application_permissions WHERE candidate_id = 'liam'");
  assert.match((await ask({ kind: 'employer', value: 'acme.ie', repeat: 'twice' }, 422)).error, /repeat/);
  assert.match((await ask({ kind: 'search', value: 'Nurse', repeat: 'hourly' }, 422)).error, /weekday/);
  assert.equal((await looked({ kind: 'search', value: 'Nurse' })).ask, undefined, 'the short form stays as it was');

  // Progress, said by "taken" again.
  const row = () => sql.prepare('SELECT * FROM scrape_requests WHERE id = ?').get(full.id);
  const shownNow = async () => (await call('/api/staff/scrapes')).asks.find((a) => a.id === full.id);
  await tell(full.id, { state: 'taken' });
  await tell(full.id, { state: 'taken', done: 3, total: 12, message: 'Reading employers.' });
  assert.deepEqual((({ state, done, total, message, repeat }) => ({ state, done, total, message, repeat }))(await shownNow()), { state: 'taken', done: 3, total: 12, message: 'Reading employers.', repeat: 'twice' });
  await tell(full.id, { state: 'taken', done: -1, total: 'x' });
  assert.equal((await shownNow()).done, 3, 'a number that is none changes nothing');
  assert.deepEqual(Object.keys((await tell(full.id, { state: 'done', found: 4, message: '4 open jobs fit.' })).ask).sort(), ['askedAt', 'doneAt', 'found', 'id', 'kind', 'message', 'place', 'state', 'takenAt', 'value'].sort(), 'the answer says nothing new to Scrape Studio');
  // It comes back at the next time, and only then, as the same request.
  const next = row().next_at, clockOf = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  assert.match(clockOf(next), /^(Mon|Tue|Wed|Thu|Fri),? (06:30|13:00)$/);
  assert.ok(next > new Date().toISOString());
  assert.ok(!(await agent('/api/agent/scrapes')).asks.some((a) => a.id === full.id));
  sql.prepare('UPDATE scrape_requests SET next_at = ? WHERE id = ?').run('2026-01-01T06:30:00.000Z', full.id);
  assert.deepEqual((await agent('/api/agent/scrapes')).asks.filter((a) => a.id === full.id).length, 1, 'a computer that was off catches up once');
  assert.deepEqual([row().state, row().next_at, row().progress_done, row().taken_at], ['waiting', null, null, null]);
  await tell(full.id, { state: 'taken' });
  await tell(full.id, { state: 'failed', message: 'No internet.' });
  assert.ok(row().next_at, 'after a failure it is tried at the next time too');
  // Asked for once more by a person: now, and not at its next time. It goes on repeating, and it is still one request.
  assert.deepEqual((({ id, state, repeat }) => ({ id, state, repeat }))((await ask({ kind: 'search', ask: wanted }, 200)).ask), { id: full.id, state: 'waiting', repeat: 'twice' });
  assert.equal(row().next_at, null);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Asked Scrape Studio' AND details LIKE '%Business Analyst%'").get().n, 2, 'and the log says that somebody asked');
  assert.equal((await agent('/api/agent/scrapes')).asks.filter((a) => a.id === full.id).length, 1);
  await tell(full.id, { state: 'taken' });
  assert.equal((await ask({ kind: 'search', ask: wanted }, 200)).ask.state, 'taken', 'one that runs is left alone');
  await tell(full.id, { state: 'done', found: 1 });
  // The same search with another repeat, or with one for the first time: what the person chose last counts.
  assert.equal((await ask({ kind: 'search', ask: wanted, repeat: 'morning' }, 200)).ask.repeat, 'morning');
  const once = (await ask({ kind: 'search', value: 'Once only' })).ask, twice = (await ask({ kind: 'search', value: 'Once only', repeat: 'twice' }, 200)).ask;
  assert.deepEqual([once.repeat, twice.id === once.id, twice.repeat, twice.state], [null, true, 'twice', 'waiting']);
  await call('/api/staff/scrapes/' + once.id, { method: 'DELETE' });
  // Cancelled: also between two times, and then it never comes back.
  assert.equal((await call('/api/staff/scrapes/' + full.id, { method: 'DELETE' })).ask.state, 'cancelled');
  assert.deepEqual([row().repeat, row().next_at], [null, null]);
  await agent('/api/agent/scrapes');
  assert.equal(row().state, 'cancelled');
  await tell(full.id, { state: 'taken', done: 1, total: 2 }, 409);
  // One that was taken and never heard of again waits again after a day. One that says how far it is does not.
  const lost = (await ask({ kind: 'search', value: 'Lost one' })).ask, busy = (await ask({ kind: 'search', value: 'Busy one' })).ask;
  for (const one of [lost, busy]) { await tell(one.id, { state: 'taken' }); sql.prepare('UPDATE scrape_requests SET taken_at = ? WHERE id = ?').run(new Date(Date.now() - 25 * 3600000).toISOString(), one.id); }
  await tell(busy.id, { state: 'taken', done: 5, total: 9 });
  assert.deepEqual((await agent('/api/agent/scrapes')).asks.map((a) => a.value).filter((value) => /one$/.test(value)), ['Lost one']);
  const before = sql.prepare('SELECT total_changes() AS n').get().n;
  await agent('/api/agent/scrapes');
  assert.equal(sql.prepare('SELECT total_changes() AS n').get().n, before, 'a look with nothing due writes nothing');
  sql.exec('DELETE FROM scrape_requests WHERE id > ' + mail.id);

  // Adverts seen open. The answer only says how many links came.
  const hook = (data, status) => agent('/api/agent/jobs', { method: 'POST', data }, status);
  assert.deepEqual(await hook({ event: 'seen', links: ['https://boards.greenhouse.io/acme/jobs/101', 'nonsense', 42] }), { ok: true, received: 3 });
  await hook({ event: 'seen', links: 'x' }, 422);
  await hook({ event: 'seen', links: Array.from({ length: 501 }, (_, i) => 'https://acme.ie/' + i) }, 422);
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('seen-1', 'eva', 'Acme', 'Sales Development Representative', 'Dublin', 'https://boards.greenhouse.io/acme/jobs/101', '', ?), ('seen-2', 'liam', 'Acme', 'x', 'Dublin', 'https://acme.ie/other', '', ?)", today, today);
  put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES ('seen-1', 'eva', 'ready-to-decide', ?, ?), ('seen-2', 'liam', 'closed', ?, ?)", today, today, today, today);
  const open = () => sql.prepare("SELECT key, value FROM automation_state WHERE key LIKE 'applydesk-open:%'").all().map((row) => ({ ...row }));
  calls = 0;
  const said = await hook({ event: 'seen', links: ['https://boards.greenhouse.io/acme/jobs/101?utm_source=x', 'https://acme.ie/other', 'https://acme.ie/unknown'] });
  assert.ok(calls <= 3, 'one write for all links: ' + calls);
  assert.deepEqual([said, open()], [{ ok: true, received: 3 }, [{ key: 'applydesk-open:seen-1', value: 'Scrape Studio' }]], 'only roles in work, and the answer is the same as before');
  sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-open:%'");
  put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('engine', '{\"team\":{\"studioOpen\":false}}', 'owner@example.com', ?)", today);
  await hook({ event: 'seen', links: ['https://boards.greenhouse.io/acme/jobs/101'] });
  assert.deepEqual(open(), [], 'the team can turn it off');
  sql.exec("DELETE FROM crm_settings WHERE key = 'engine'");
  sql.exec("DELETE FROM applydesk_queue WHERE match_id LIKE 'seen-%'");
  sql.exec("DELETE FROM matches WHERE id LIKE 'seen-%'");
}

// 5. The team's list.
await call('/api/staff/jobs-found', { headers: {} }, 401);
for (const headers of [as('eva'), as('desk')]) await call('/api/staff/jobs-found', { headers }, 403);
calls = 0;
const list = await call('/api/staff/jobs-found', { headers: as('admin') });
assert.ok(calls <= 8, 'the page needs few database calls: ' + calls);
assert.equal(list.total, 103);
assert.equal(list.jobs.length, 25);
assert.deepEqual(list.jobs.slice(0, 2).map((j) => j.company), ['Globex Teoranta', 'Acme'], 'the newest adverts first');
assert.equal(list.counts.open, 103);
assert.equal(list.counts.newToday, 103);
assert.equal(list.counts.closedWeek, 0, 'dropped jobs were never real openings');
assert.deepEqual([Object.keys(list.studio).sort(), Boolean(list.studio.at)], [['at', 'employers'], true], 'when it read last and how many employers it reads; the contract is for owners');
assert.deepEqual(list.asks.map((a) => [a.kind, a.state]), [['contacts', 'waiting'], ['search', 'cancelled'], ['employer', 'failed'], ['project', 'done']], 'the last requests, newest first');
assert.equal((await call('/api/staff/jobs-found?offset=100')).jobs.length, 3);
const search1 = await call('/api/staff/jobs-found?q=' + encodeURIComponent('acme sales'));
assert.deepEqual(search1.jobs.map((j) => j.title), ['Sales Development Representative'], 'every word must be there, in any order');
assert.equal((await call('/api/staff/jobs-found?q=' + encodeURIComponent('100% _x'))).total, 0, 'signs with a meaning in SQL are only text');
assert.deepEqual((await call('/api/staff/jobs-found?place=cork')).jobs.map((j) => j.company), ['Globex Teoranta', 'Acme'], 'a place, and what can be done from anywhere');
const oldPlace = sql.prepare("SELECT place FROM job_finds WHERE company = 'Globex Teoranta'").get().place;
sql.prepare("UPDATE job_finds SET place = 'Łódź' WHERE company = 'Globex Teoranta'").run();
for (const place of ['lodz', 'Łódź', 'ŁÓDŹ']) assert.deepEqual((await call('/api/staff/jobs-found?place=' + encodeURIComponent(place))).jobs.map((j) => j.company), ['Globex Teoranta', 'Acme'], 'a place with marks: ' + place);
assert.deepEqual((await call('/api/staff/jobs-found?q=acme&place=cork')).jobs.map((j) => j.company), ['Acme'], 'a word and a place together');
sql.prepare("UPDATE job_finds SET place = ? WHERE company = 'Globex Teoranta'").run(oldPlace);
assert.deepEqual((await call('/api/staff/jobs-found?status=dropped')).jobs.map((j) => j.company), ['Initech']);
const filtered = async (query) => (await call('/api/staff/jobs-found?' + query)).jobs.map((j) => j.company);
assert.deepEqual(await filtered('employer=acme'), ['Acme', 'Acme'], 'an employer by its name');
assert.deepEqual(await filtered('employer=globex'), ['Globex Teoranta']);
assert.deepEqual([await filtered('employer=glob'), await filtered('employer=sales'), await filtered('employer=cork')], [[], [], []], 'not by a part of a word, a title or a place');
assert.deepEqual(await filtered('employer=' + encodeURIComponent('Bulk & Sons') + '&offset=99'), ['Bulk & Sons'], 'signs in a name');
put("UPDATE job_finds SET level = 'senior' WHERE studio_id = 'lever:globex:7'");
assert.deepEqual([await filtered('level=senior'), await filtered('level=head')], [['Globex Teoranta'], []]);
put("UPDATE job_finds SET level = NULL WHERE studio_id = 'lever:globex:7'");
await call('/api/staff/jobs-found?level=boss', {}, 422);
await call('/api/staff/jobs-found?status=odd', {}, 422);
await call('/api/staff/jobs-found?offset=-1', {}, 422);
// The customers to choose from: only those we may find new roles for today (service on and paid, not leaving).
assert.deepEqual(list.customers, []);
const serve = (id, service, ends) => sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES (?, ?, ?, '2026-12-01', ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('s-' + id + service, id, service, ends, today, today);
for (const id of ['eva', 'liam']) sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)").run(id, today);
serve('eva', 'application-support', '2199-01-01');
serve('liam', 'interview-prep', '2199-01-01');
serve('liam', 'job-search', '2026-12-02');
assert.deepEqual((await call('/api/staff/jobs-found')).customers, [{ id: 'eva', name: 'Eva Example', suggested: 0 }], 'not one whose service that finds jobs has ended');
assert.equal((await call('/api/staff/jobs-found?offset=25')).customers, undefined, 'only with the first page');
// For one customer: roles that fit what they look for, without the ones already on their list.
const forEva = await call('/api/staff/jobs-found?customer=eva');
assert.deepEqual(forEva.jobs.map((j) => j.title), ['Account Executive, SMB', 'Sales Development Representative']);
assert.deepEqual(forEva.customer, { id: 'eva', name: 'Eva Example', roles: ['Sales Development Representative (SDR)', 'Account Executive'], place: 'Dublin' });
await call('/api/staff/jobs-found?customer=nobody', {}, 404);
const target = forEva.jobs[1];
await call('/api/staff/matches', { method: 'POST', headers: as('admin'), data: { candidateId: 'eva', company: target.company, role: target.title, location: target.place, url: target.url, notes: '' } }, 201);
const after = await call('/api/staff/jobs-found?customer=eva');
assert.deepEqual(after.jobs.map((j) => j.title), ['Account Executive, SMB'], 'a job on their list is not offered again');
assert.equal((await call('/api/staff/jobs-found?q=representative')).jobs[0].onLists, 1);
assert.equal((await call('/api/staff/jobs-found?customer=liam')).jobs[0].title, 'Staff Nurse');
sql.prepare("UPDATE candidate_profiles SET target_roles = 'PR, UX' WHERE candidate_id = 'liam'").run();
assert.equal((await call('/api/staff/jobs-found?customer=liam')).total, 0, 'PR is not "Production": a short word must stand alone');
sql.prepare("UPDATE candidate_profiles SET target_roles = 'operatives, warehouse operative' WHERE candidate_id = 'liam'").run();
assert.equal((await call('/api/staff/jobs-found?customer=liam')).total, 100, 'a longer word may have an ending');
sql.prepare("UPDATE candidate_profiles SET target_roles = '' WHERE candidate_id = 'liam'").run();
const noRoles = await call('/api/staff/jobs-found?customer=liam');
assert.equal(noRoles.total, 0);
assert.deepEqual(noRoles.customer.roles, [], 'without a target role nothing can be compared: the page says so');
// Nothing about a customer goes back to Scrape Studio, whatever happens here.
const answer = JSON.stringify([await post({ jobs: [job({ title: 'Sales Development Representative II' })] }), await agent('/api/agent/jobs?status=all'), await agent('/api/agent/scrapes')]);
assert.ok(!/eva|liam|example\.com|onLists|admin@/i.test(answer), 'no customer and no teammate in any answer');

// 6. Hiring contacts of the employers: how many a job has, and a search over all of them.
const person = (email, extra = {}) => ({ email, full_name: 'Nora Byrne', title: 'Talent Partner', company: 'Acme Ltd', company_domain: 'acme.ie', kind: 'talent', verification: 'printed', source: 'Site', do_not_contact: false, opted_out_at: null, ...extra });
await agent('/api/agent/contacts', { method: 'POST', data: { contacts: [person('nora@acme.ie'), person('jobs@acme.ie', { full_name: null, title: null, kind: 'inbox' }),
  person('sile@globex.ie', { full_name: 'S\u00edle Ryan', title: 'HR Manager', company: 'Globex', company_domain: 'globex.ie', kind: 'hr', verification: 'pattern' })] } });
assert.equal((await call('/api/staff/jobs-found?q=nurse')).jobs[0].contacts, 2);
for (const headers of [as('eva'), as('desk')]) await call('/api/staff/jobs-found/contacts', { headers }, 403);
const people = await call('/api/staff/jobs-found/contacts');
assert.equal(people.total, 3);
assert.deepEqual((await call('/api/staff/jobs-found/contacts?q=sile')).contacts.map((c) => c.email), ['sile@globex.ie'], 'with or without the fada');
sql.prepare("UPDATE hiring_contacts SET full_name = 'Jürgen Groß' WHERE email = 'sile@globex.ie'").run();
for (const text of ['jurgen', 'Groß Jürgen', 'GROSS', 'globex groß']) assert.deepEqual((await call('/api/staff/jobs-found/contacts?q=' + encodeURIComponent(text))).contacts.map((c) => c.email), ['sile@globex.ie'], 'a person with marks: ' + text);
assert.equal((await call('/api/staff/jobs-found/contacts?site=globex.ie&q=jurgen')).total, 1, 'an employer and a name together');
sql.prepare("UPDATE hiring_contacts SET full_name = 'Síle Ryan' WHERE email = 'sile@globex.ie'").run();
assert.deepEqual((await call('/api/staff/jobs-found/contacts?site=acme.ie')).contacts.map((c) => c.email), ['nora@acme.ie', 'jobs@acme.ie'], 'people before inboxes');
assert.deepEqual(Object.keys(people.contacts[0]).sort(), ['company', 'companyDomain', 'email', 'fullName', 'id', 'kind', 'kindLabel', 'source', 'title', 'updatedAt', 'verification', 'verificationLabel'].sort());
await call('/api/staff/hiring-contacts/do-not-contact', { method: 'POST', data: { email: 'nora@acme.ie' } });
assert.deepEqual((await call('/api/staff/jobs-found/contacts?site=acme.ie')).contacts.map((c) => c.email), ['jobs@acme.ie'], 'somebody who does not want to be written to is gone');

// 7. The owners hear when Scrape Studio stops coming; a clean-up keeps the list small.
const keysOf = async () => (await P.problems(env, new Date().toISOString())).map((p) => p.key);
assert.ok(!(await keysOf()).includes('scrape-studio:late'));
const setSeen = (iso) => sql.prepare("UPDATE automation_state SET value = json_set(value, '$.at', ?), updated_at = ? WHERE key = 'scrape-studio'").run(iso, iso);
setSeen(new Date(Date.now() - 4 * 86400000).toISOString());
assert.ok((await keysOf()).includes('scrape-studio:late'));
await call('/api/staff/agents/scrape-studio', { method: 'DELETE' });
assert.ok(!(await keysOf()).includes('scrape-studio:late'), 'without a key it is switched off, not late');
// Jobs are kept for the days the team set, 7 to start with, counted from when the employer last showed them. It is cleared once a day, so what would be
// older before the next time goes today.
const old = (back) => new Date(Date.now() - back * 86400000).toISOString(), bulkNow = () => stored("studio_id IN ('bulk:1','bulk:2','bulk:3','bulk:4','bulk:5','bulk:6','bulk:7','bulk:8','bulk:9')").map((r) => Number(r.studio_id.slice(5)));
const lastSeen = (n, back, more = {}) => { const all = { received_at: old(back), updated_at: old(back), checked_at: null, listed_at: null, ...more }; sql.prepare(`UPDATE job_finds SET ${Object.keys(all).map((name) => name + ' = ?').join(', ')} WHERE studio_id = 'bulk:${n}'`).run(...Object.values(all)); };
lastSeen(1, 8, { status: 'closed', closed_at: old(1), updated_at: old(1) });
lastSeen(2, 3, { status: 'closed', closed_at: old(1), updated_at: old(1) });
lastSeen(3, 6.1);
lastSeen(4, 5.9);
lastSeen(5, 40, { listed_at: old(1) });
lastSeen(6, 40, { checked_at: old(2) });
lastSeen(7, 1, { valid_until: day(1) });
lastSeen(8, 1, { posted_on: day(61) });
lastSeen(9, 1, { status: 'dropped', closed_at: old(0.1) });
sql.prepare("UPDATE scrape_requests SET asked_at = ?, done_at = ? WHERE state = 'failed'").run(old(7), old(6.5));
const TABLES = ['job_finds', 'job_fits', 'scrape_requests', 'automation_state'];
for (const table of TABLES) sql.exec(`CREATE TEMP TABLE kept_${table} AS SELECT * FROM ${table}`);
const asBefore = () => { sql.exec("DELETE FROM matches WHERE id LIKE 'kept-%'"); for (const table of TABLES) sql.exec(`DELETE FROM main.${table}`); for (const table of TABLES) sql.exec(`INSERT INTO main.${table} SELECT * FROM kept_${table}`); };
const cleaned = await P.retention(env);
assert.deepEqual(bulkNow(), [2, 4, 5, 6], 'closed or open, what was last seen six days ago or longer goes, and so does what is over, too old or taken out');
assert.deepEqual([cleaned.detail.jobsFound, cleaned.detail.scrapeRequests], [5 + 1, 1], 'with the one that was taken out before, and the request that is over');
asBefore();
// The team chooses other days: 30, and adverts of any age.
sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES ('scrape-studio:keep', ?, ?)").run(JSON.stringify({ keep: ['IE'], off: [], days: 0, store: 30 }), old(0));
await P.retention(env);
assert.deepEqual(bulkNow(), [1, 2, 3, 4, 5, 6, 8], 'changed at any time, and it counts from the next night');
asBefore();
// On the list of a customer: it stays as long as the employer shows it, however old it is, and goes with the others when nobody has seen it.
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) SELECT 'kept-' || id, 'eva', company, title, place, url, '', ?1 FROM job_finds WHERE studio_id IN ('bulk:3', 'bulk:8')").run(old(0));
await P.retention(env);
assert.deepEqual(bulkNow(), [2, 4, 5, 6, 8]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM matches WHERE id LIKE 'kept-%'").get().n, 2, 'and the roles stay in any case');
asBefore();
// No number is ever given twice: the job with the highest one stays.
sql.prepare('UPDATE job_finds SET received_at = ?1, checked_at = NULL, listed_at = NULL').run(old(100));
const highest = sql.prepare('SELECT MAX(id) AS id FROM job_finds').get().id;
await P.retention(env);
assert.deepEqual(stored().map((r) => [r.id, r.status]), [[highest, 'dropped']], 'and nobody sees it any more');
asBefore();
sql.prepare("DELETE FROM job_finds WHERE studio_id IN ('bulk:1', 'bulk:3', 'bulk:9')").run();
sql.prepare("UPDATE job_finds SET posted_on = fresh_on, valid_until = NULL WHERE studio_id IN ('bulk:7', 'bulk:8')").run();
assert.equal(outside, 0, 'the worker never calls anybody for this');

// ---------- Part 3: the page (Operations > Jobs found), with clicks ----------
const { openPage } = await import('../scripts/page-probe.mjs');
const site = (path, init = {}) => worker.fetch(new Request(origin + path, { ...init, headers: { origin, ...as('admin'), 'CF-Connecting-IP': '192.0.2.9', ...init.headers } }), env);
let broken = false;
const page = await openPage({ html: ['jobs-found'], modules: ['staff-jobs-found.js'], session: { role: 'admin', email: 'admin@example.com', can: ['ops'] },
  fetch: (path, init) => (broken ? Promise.resolve(new Response('{"error":"Try again later."}', { status: 503, headers: { 'content-type': 'application/json' } })) : site(path, init)) });
const at$ = (id) => page.document.getElementById(id);
page.start();
await page.settle();
assert.deepEqual(page.requests, [], 'nothing is asked for before the tab opens');
page.show('jobs-found');
const root = at$('jf-root');
const rows = () => root.querySelectorAll('.jf-job');
await page.until(() => rows().length, 'the first jobs');
assert.deepEqual(page.requests, ['GET /api/staff/jobs-found']);
assert.equal(rows().length, 25);
assert.match(at$('jf-status').textContent, /Last read .* 99 open/);
assert.doesNotMatch(at$('jf-status').textContent, /New from Scrape Studio/);
assert.match(rows()[0].textContent, /Account Executive, SMB.*Globex Teoranta.*Cork/s);
// More, and a search.
page.button('Show 25 more', root).click();
await page.until(() => rows().length === 50, 'the next page');
page.field('Search', root).write('acme');
at$('jf-search').submit();
await page.until(() => rows().length === 2, 'the search');
assert.match(at$('jf-found').textContent, /^2 jobs/);
// Opened: the facts, the advert, and the employer's contacts, asked for once and only now.
const nurse = rows().find((item) => item.textContent.includes('Nurse'));
assert.ok(!page.requests.some((line) => line.includes('/contacts')));
const more = nurse.querySelector('details');
more.open = true; more.dispatchEvent(new Event('toggle'));
await page.until(() => nurse.textContent.includes('jobs@acme.ie'), 'the contacts');
assert.equal(page.link('Open advert', nurse).href, 'https://careers.acme.ie/jobs/nurse');
assert.equal(page.requests.filter((line) => line.includes('/contacts')).length, 1);
// For one customer: their roles, their town as a filter, and one press puts a job on their list.
page.field('Search', root).write('');
page.field('Jobs for', root).write('eva');
page.field('Jobs for', root).dispatchEvent(new Event('change'));
await page.until(() => page.requests.at(-1) === 'GET /api/staff/job-fits?customer=eva', 'her suggestions first');
page.button('All jobs', at$('jf-fits')).click();
await page.until(() => page.requests.at(-1).includes('customer=eva') && rows().length === 1 && rows()[0].textContent.includes('Account Executive'), 'the jobs for one customer');
assert.match(at$('jf-found').textContent, /Sales Development Representative \(SDR\), Account Executive/);
page.button('Add to Eva\u2019s list', rows()[0]).click();
await page.until(() => /On Eva\u2019s list/.test(rows()[0].textContent), 'the added job');
const made = sql.prepare("SELECT company, role, location, notes FROM matches WHERE candidate_id = 'eva' AND url = 'https://jobs.lever.co/globex/7'").get();
assert.deepEqual({ ...made }, { company: 'Globex Teoranta', role: 'Account Executive, SMB', location: 'Cork', notes: '' }, 'nothing in the notes: the customer can read them');
assert.equal(sql.prepare("SELECT q.state FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE m.url = 'https://jobs.lever.co/globex/7'").get().state, 'ready-to-decide');
// All hiring contacts.
at$('jf-tab-people').click();
await page.until(() => root.querySelectorAll('.jf-person').length === 2, 'the contacts tab');
page.field('Search', at$('jf-people')).write('sile');
at$('jf-people-search').submit();
await page.until(() => root.querySelectorAll('.jf-person').length === 1, 'one contact');
assert.match(root.querySelectorAll('.jf-person')[0].textContent, /S\u00edle Ryan.*HR Manager.*Globex.*sile@globex\.ie/s);
// Requests: ask, see it wait, cancel it. A mistake is said at the form and nothing is lost.
at$('jf-tab-requests').click();
const form = at$('jf-ask');
page.field('What', form).choose('search');
page.field('Job titles', form).write('jobs for eva@example.com');
form.submit();
await page.until(() => /Never a customer/.test(at$('jf-ask-feedback').textContent), 'the refusal');
assert.equal(page.field('Job titles', form).value, 'jobs for eva@example.com');
page.field('Job titles', form).write('Data Analyst');
page.field('Places', form).write('Galway');
page.field('Level', form).write('junior, mid');
// One press asks. What was asked stands under the request, and the form is empty for the next one.
form.submit();
await page.until(() => root.querySelectorAll('.jf-request').some((item) => /Data Analyst.*Galway.*Waiting/s.test(item.textContent)), 'the request');
assert.match(root.querySelectorAll('.jf-request')[0].querySelector('dl').textContent, /Job titlesData AnalystPlacesGalwayLevelJunior, Mid level/);
assert.doesNotMatch(root.querySelectorAll('.jf-request')[0].textContent, /eva|null/i);
assert.equal(page.field('Job titles', form).value, '');
page.button('Cancel', root.querySelectorAll('.jf-request')[0]).click();
await page.until(() => /Cancelled/.test(root.querySelectorAll('.jf-request')[0].textContent), 'the cancelled request');
assert.ok(!page.button('Cancel', root.querySelectorAll('.jf-request')[0]));
// What a finished request found opens as a list of exactly these jobs, and every other filter brings all jobs back.
{
  const nurseId = sql.prepare("SELECT id FROM job_finds WHERE title = 'Staff Nurse' AND status = 'open'").get().id;
  sql.prepare("UPDATE scrape_requests SET state = 'done', done_at = ?, found = 1, jobs_json = ?, message = '1 employer read.' WHERE id = (SELECT MAX(id) FROM scrape_requests)").run(new Date().toISOString(), JSON.stringify([nurseId]));
  at$('jf-tab-jobs').click();
  page.button('Refresh', root).click();
  await page.until(() => page.button('Show 1 job', root), 'the finished request');
  at$('jf-tab-requests').click();
  assert.ok(root.querySelectorAll('.jf-request').some((item) => /Data Analyst.*Done.*1 found.*1 employer read/s.test(item.textContent)));
  page.button('Show 1 job', root).click();
  await page.until(() => !at$('jf-jobs').hidden && rows().length === 1 && /Staff Nurse/.test(rows()[0].textContent), 'the jobs of the request');
  assert.match(at$('jf-found').textContent, /^1 open job from “Job search: Data Analyst in Galway”/);
  page.button('Show all jobs', root).click();
  await page.until(() => rows().length === 25, 'all jobs again');
}
// The employers it reads: found by name, stopped and read again, and their jobs one press away.
{
  assert.ok(!page.requests.some((line) => line.includes('/scrape-sources')), 'not asked for before the part is opened');
  at$('jf-tab-employers').click();
  const box = at$('jf-employers'), employers = () => box.querySelectorAll('.jf-employer');
  await page.until(() => employers().length === 25, 'the first employers');
  assert.match(box.textContent, /Scrape Studio reads \d{3} employers/);
  put("UPDATE scrape_sources SET name = 'Acme', jobs = 2, read_at = ? WHERE board = 'greenhouse:stripe'", new Date().toISOString());
  page.field('Search', box).write('greenhouse stripe');
  at$('jf-employers-search').submit();
  await page.until(() => employers().length === 1, 'one employer');
  assert.match(employers()[0].textContent, /Acme.*Greenhouse.*read /s);
  assert.equal(page.link('Greenhouse', employers()[0]).href, 'https://job-boards.greenhouse.io/stripe');
  page.button('Stop', employers()[0]).click();
  await page.until(() => /is not read any more/.test(at$('jf-employers-feedback').textContent), 'stopped');
  assert.equal(sql.prepare("SELECT state FROM scrape_sources WHERE board = 'greenhouse:stripe'").get().state, 'off');
  page.button('Read again', employers()[0]).click();
  await page.until(() => /is read again/.test(at$('jf-employers-feedback').textContent), 'read again');
  assert.equal(sql.prepare("SELECT state FROM scrape_sources WHERE board = 'greenhouse:stripe'").get().state, 'on');
  page.button('2 jobs', employers()[0]).click();
  await page.until(() => !at$('jf-jobs').hidden && rows().length > 0 && rows().every((one) => /Acme/.test(one.textContent)), 'the jobs of this employer');
  at$('jf-tab-employers').click();
  page.button('Add an employer', box).click();
  assert.ok(!at$('jf-requests').hidden && page.field('What', form).value === 'employer', 'the form for one employer');
  page.field('Employer', root).write('');
  at$('jf-tab-jobs').click();
}
// When the server does not answer, the page says so, keeps what it shows and can be tried again.
at$('jf-tab-jobs').click();
broken = true;
page.button('Refresh', root).click();
await page.until(() => /Try again later/.test(at$('jf-feedback').textContent), 'the error');
broken = false;
page.button('Refresh', root).click();
await page.until(() => at$('jf-feedback').hidden, 'the error is gone');

// The one line for an owner: what Scrape Studio sends that we do not know yet.
{
  sql.exec("UPDATE automation_state SET value = json_patch(value, '{\"contract\":4}') WHERE key = 'scrape-studio'");
  for (const [name, back] of [['field remote_days', 1], ['board newboard', 0]]) put("INSERT INTO automation_state (key, value, updated_at) VALUES (?, '', ?)", 'scrape-studio:new:' + name, day(back) + 'T00:00:00.000Z');
  const theirs = await openPage({ html: ['jobs-found'], modules: ['staff-jobs-found.js'], session: { role: 'owner', email: 'owner@example.com', can: ['ops', 'settings'] }, fetch: (path, init) => site(path, { ...init, headers: { ...init?.headers, ...as('owner') } }) });
  theirs.start();
  theirs.show('jobs-found');
  const line = () => theirs.document.getElementById('jf-status').textContent;
  await theirs.until(() => /New from Scrape Studio/.test(line()), 'the line');
  assert.match(line(), /New from Scrape Studio: board newboard, field remote_days\. The jobs are kept, nothing is lost\..*Scrape Studio is newer/s);
}

// ---------- Part 4: making its key (Team > agents), with clicks ----------
const team = await openPage({ html: ['team'], modules: ['staff-agents.js'], session: { role: 'owner', email: 'owner@example.com', can: ['ops', 'team', 'audit'] },
  fetch: (path, init) => site(path, { ...init, headers: { ...init?.headers, ...as('owner') } }) });
const team$ = (id) => team.document.getElementById(id);
for (const id of ['agents', 'agent-form']) team$(id).hidden = false; // staff.js opens them for an owner
team.document.dispatchEvent(new CustomEvent('gh:staff-ready', { detail: { role: 'owner' } }));
team.show('team');
await team.until(() => /desk-agent/.test(team$('agent-list').textContent), 'the list of keys');
const keyRow = (name) => team$('agent-list').children.find((item) => item.textContent.includes(name));
assert.match(keyRow('scrape-studio').textContent, /jobs and HR emails only · revoked/, 'the list says what a key opens');
assert.doesNotMatch(keyRow('desk-agent').textContent, /HR emails only/);
const keyForm = team$('agent-form');
team.field('Agent name', keyForm).write('jobs-computer');
keyForm.submit();
await team.until(() => !team$('agent-key').hidden, 'the new key');
assert.match(team$('agent-key-value').value, /^gha_/);
assert.equal(sql.prepare("SELECT scope FROM agent_keys WHERE name = 'jobs-computer'").get().scope, 'all');
assert.match(team$('agent-key').textContent, /agent\.env/, 'it says where this key goes');
await team.until(() => keyRow('jobs-computer'), 'the new key in the list');
assert.doesNotMatch(keyRow('scrape-studio').textContent, /people in progress/, 'one for jobs only never works for a person');

console.log('Scrape Studio: keys, jobs, requests, the staff list, hiring contacts, alert and clean-up are right.');
