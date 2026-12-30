import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// The routes of the job search under Operations > Jobs found (job-list.mjs) and of what is read and kept (studio-set.mjs), in the built worker with a
// database of its own. What the page does with the list is in check-jobs-search.mjs and check-jobs-page.mjs. Nobody here is real.
const bundle = new URL('../dist/server/index.js', import.meta.url), probeFile = new URL('../dist/server/job-list-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(', 'export const __probe = { save: jfSave, retention: retentionRun, night: srNight, goesAt: srGoesAt, rulesDone: srRulesDone, version: SO_VERSION };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);
const RealDate = Date;
let clock = RealDate.parse('2027-02-10T10:00:00Z');
globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(clock); } static now() { return clock; } };
const day = (back) => new Date(clock - back * 86400000).toISOString().slice(0, 10);

const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((one) => one.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args), meta: { changes: 0, size_after: 7340032 } };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { calls++; return this.read().results[0] || null; }
  async all() { calls++; return this.read(); }
  async run() { calls++; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  calls++;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), row = (query, ...args) => rows(query, ...args)[0], put = (query, ...args) => sql.prepare(query).run(...args);
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, BACKUPS: {}, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
globalThis.fetch = async (address) => { throw new Error('Nobody is called for this: ' + address); };
const origin = 'https://gradharbour.example', as = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
let ip = 10, headers = null;
async function call(path, { method = 'GET', data, who = 'admin' } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + '/api/staff/' + path, { method, headers: { origin, ...(who ? as(who) : {}), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env, { waitUntil() {} });
  const text = await response.text();
  headers = response.headers;
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return text ? JSON.parse(text) : {};
}
const refused = async (path, options, words, status = 422) => assert.match((await call(path, options, status)).error, words);
for (const id of ['owner', 'admin', 'desk', 'eva', 'liam']) {
  await worker.fetch(new Request(origin + '/api/account', { method: 'POST', headers: { origin, ...as(id), 'CF-Connecting-IP': '192.0.2.' + ip++ } }), env, { waitUntil() {} });
}
await call('access', { method: 'PUT', who: 'owner', data: { email: 'admin@example.com', role: 'admin', enabled: true } });
await call('access', { method: 'PUT', who: 'owner', data: { email: 'desk@example.com', role: 'bookings', enabled: true } });

// Jobs as the reader brings them.
const agent = { id: 'agent:scrape-studio', email: 'agent:scrape-studio', name: 'Scrape Studio', sentBy: 'Scrape Studio inside', isAgent: true };
const job = (id, title, more = {}) => ({ id: 'lever:acme:' + id, title, company: 'Acme', url: 'https://jobs.lever.co/acme/' + id, domain: 'acme.ie', place: 'Dublin, Ireland', found_on: 'Lever', system: 'lever', posted: day(3), checked_at: new Date(clock).toISOString(), ...more });
const save = (jobs, gone = []) => P.save(DB, { agent, jobs, gone });
const sdr = job('1', 'Sales Development Representative', { mode: 'remote', type: 'Full-time', department: 'Sales', pay: '€40,000 - €50,000 a year', level: 'junior', speaks: '', speaks_plus: 'fr', written_in: 'en', visa: 'offers' });
await save([sdr,
  job('2', 'Account Manager (German and French speaking)', { place: 'London, UK', posted: day(9), reposted: day(1), speaks: 'de fr', speaks_plus: '', written_in: 'en' }),
  job('3', 'Staff Nurse', { company: 'Brook Health', domain: 'brook.example', url: 'https://jobs.lever.co/brook/3', until: day(-5), posted: day(2) }),
  job('4', 'Office Manager', { posted: undefined }), job('5', 'Accountant', { posted: day(20) }),
]);
await save([], [{ id: 'lever:acme:5', url: 'https://jobs.lever.co/acme/5', how: 'closed', reason: 'It is not on the employer’s own list any more.' }]);
const id = (number) => row('SELECT id FROM job_finds WHERE studio_id = ?', 'lever:acme:' + number).id;

// ---------- Who may see it, and the first answer ----------
await call('jobs-found', { who: null }, 401);
for (const who of ['eva', 'desk']) for (const path of ['jobs-found', 'jobs-found/list', 'jobs-found/contacts', 'jobs-found/marks?ids=1', 'jobs-found?job=1']) await call(path, { who }, 403);
await call('scrape-keep', { method: 'POST', who: 'desk', data: { store: 5 } }, 403);
await call('jobs-found/searches', { method: 'POST', who: 'eva', data: { query: 'q=nurse' } }, 403);
calls = 0;
let start = await call('jobs-found');
assert.ok(calls <= 6, 'the first answer needs few database calls: ' + calls);
assert.deepEqual(Object.keys(start).sort(), ['asks', 'closed', 'customers', 'emails', 'keep', 'searches', 'studio', 'version', 'words']);
assert.deepEqual(start.keep, { countries: ['IE', 'GB'], days: 60, store: 7, by: null, at: null, clears: '2027-02-11T03:15:00.000Z', choices: { countries: 12, days: [7, 14, 30, 60, 90, 0], store: [5, 7, 14, 30, 60, 90] }, space: { used: 7340032, most: 524288000 } }, 'what is read and kept, to start with');
assert.ok(start.words.same.some((group) => group.includes('sdr')) && start.words.towns.some(([town]) => town === 'dublin'));
assert.deepEqual([start.customers, start.searches, start.asks, start.emails], [[], [], [], {}]);

// ---------- The list ----------
const list = async (query = '') => { const { columns, jobs, next } = await call('jobs-found/list' + query); return { next, jobs: jobs.map((line) => Object.fromEntries(columns.map((name, at) => [name, line[at]]))) }; };
let all = await list();
assert.deepEqual([all.jobs.map((one) => one.title), all.next], [['Office Manager', 'Account Manager (German and French speaking)', 'Staff Nurse', 'Sales Development Representative'], null], 'the open ones, the newest first');
const { id: number, came, ...first } = all.jobs[3];
assert.equal(number, id(1));
assert.equal(came, '2027-02-10T10:00');
assert.deepEqual(first, { title: 'Sales Development Representative', company: 'Acme', place: 'Dublin, Ireland', department: 'Sales', country: 'IE', way: 'remote', terms: 'full', level: 'junior', fresh: day(3), posted: day(3), first: day(3), again: null, until: null, site: 'acme.ie', agency: 0,
  low: 40000, high: 50000, money: 'EUR', per: 'year', pay: null, visa: 'offers', speaks: '', plus: 'fr', written: 'en' }, 'each fact in a field of its own');
assert.deepEqual((({ country, speaks, plus, again, posted, first: began, fresh }) => [country, speaks, plus, again, posted, began, fresh])(all.jobs[1]), ['GB', 'de fr', '', day(1), day(9), day(9), day(1)], 'German and French, posted again yesterday');
assert.deepEqual((({ posted, fresh, until }) => [posted, fresh, until])(all.jobs[0]), [null, day(0), null], 'no day on its list: the day it came');
assert.equal(all.jobs[2].until, day(-5));
assert.equal(headers.get('cache-control'), 'no-store');
await list('?v=' + start.version);
assert.equal(headers.get('cache-control'), 'private, max-age=86400, immutable', 'one version never changes, so the browser asks for it once');
await refused('jobs-found/list?after=x', {}, /"next"/);
await refused('jobs-found/list?after=2027-02-30/1', {}, /"next"/);

// The version: a job that comes, changes or closes makes a new one, and so do the clearing of the night and new rules. A job that was only seen again does not.
const version = async () => (await call('jobs-found')).version;
put("INSERT INTO automation_state (key, value, updated_at) VALUES ('scrape-studio:rules', ?, 'now')", P.rulesDone);
let before = await version();
assert.notEqual(before, start.version, 'the rules for places are worked in');
clock += 60000;
put("UPDATE job_finds SET listed_at = '2027-02-10T10:01:00.000Z'");
assert.equal(await version(), before);
await save([sdr]);
assert.equal(await version(), before, 'nothing new about it');
await save([job('6', 'Baker')]);
assert.notEqual(await version(), before, 'a new job');
before = await version();
clock += 60000;
await save([], [{ url: 'https://jobs.lever.co/acme/6', how: 'dropped', reason: 'x' }]);
assert.notEqual(await version(), before, 'a job that is gone');
before = await version();
clock = RealDate.parse('2027-02-11T03:14:00Z');
assert.equal(await version(), before);
clock = RealDate.parse('2027-02-11T03:15:00Z');
assert.notEqual(await version(), before, 'the clearing of the night');
clock = RealDate.parse('2027-02-10T11:00:00Z');

// In parts, each job once, also when many have one day.
put(`INSERT INTO job_finds (link, studio_id, title, company, url, found_on, sent_by, received_at, updated_at, title_words, more_words, fresh_on) WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3200)
  SELECT 'many.example/' || i, 'many:many:' || i, 'Role ' || i, 'Many', 'https://many.example/' || i, 'Many', 'x', 'now', '2027-02-10T10:30:00.000Z', ' role ', ' many ', date('2027-02-09', '-' || (i / 900) || ' days') FROM n`);
const parts = [];
for (let after = ''; after !== null; ) { const part = await list(after && '?after=' + after); parts.push(part.jobs.length); all = parts.length === 1 ? part : { jobs: [...all.jobs, ...part.jobs] }; after = part.next; }
assert.deepEqual([parts, new Set(all.jobs.map((one) => one.id)).size], [[1500, 1500, 204], 3204]);
assert.deepEqual(all.jobs.map((one) => one.fresh + String(one.id).padStart(9, '0')), all.jobs.map((one) => one.fresh + String(one.id).padStart(9, '0')).sort().reverse());
const plan = rows("EXPLAIN QUERY PLAN SELECT * FROM job_finds WHERE status = 'open' AND (fresh_on, id) < ('2027-02-09', 5) ORDER BY fresh_on DESC, id DESC LIMIT 1500").map((one) => one.detail).join(' ');
assert.match(plan, /job_finds_status_idx/);
assert.doesNotMatch(plan, /TEMP B-TREE/, 'a part reads its own jobs and no others');
put("DELETE FROM job_finds WHERE company = 'Many'");

// ---------- One job: whose list it is on, who hires there, and how long it stays ----------
for (const [who, name, roles, more] of [['eva', 'Eva Example', 'Sales Development Representative, Account Manager', { city: 'Dublin 8', languages: [{ language: 'German', level: 'C1' }, { language: 'French', level: 'A2' }] }], ['liam', 'Liam O’Test', '', {}]]) {
  const saved = await worker.fetch(new Request(origin + '/api/me/details', { method: 'PUT', headers: { origin, ...as(who), 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.' + ip++ },
    body: JSON.stringify({ values: { name, locations: 'Dublin, Ireland', educationLevel: 'bachelor', roles: roles || 'Any', skills: 'Sales' } }) }), env, { waitUntil() {} });
  assert.equal(saved.status, 200, await saved.text());
  put('UPDATE candidate_profiles SET target_roles = ? WHERE candidate_id = ?', roles, who);
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', ?, 'now')", who, JSON.stringify({ name, roles, locations: 'Dublin, Ireland', ...more }));
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', '2026-12-01', '2199-01-01', 'owner@example.com', 'now', 'owner@example.com', 'now')", 's-' + who, who);
}
const person = (email, more = {}) => put(`INSERT INTO hiring_contacts (id, email, full_name, title, company, company_domain, kind, verification, source, synced_by, created_at, updated_at, source_url, source_on) VALUES (?, ?, ?, ?, 'Acme', ?, ?, ?, 'Scrape Studio', 'x', 'now', '2027-02-01T00:00:00.000Z', ?, ?)`,
  'p-' + email, email, more.name ?? null, more.title ?? null, more.site ?? 'acme.ie', more.kind ?? 'hr', more.sure ?? 'printed', more.page ?? null, more.on ?? null);
person('jobs@acme.ie', { kind: 'inbox' }); person('nora@acme.ie', { name: 'Nora Byrne', title: 'Talent Partner', kind: 'talent', page: 'https://acme.ie/team', on: '2027-02-08' }); person('ian@acme.ie', { name: 'Ian Boss', kind: 'hiring-manager', sure: 'pattern' }); person('hr@brook.example', { site: 'brook.example' });
await call('hiring-contacts/do-not-contact', { method: 'POST', who: 'owner', data: { email: 'ian@acme.ie' } });
start = await call('jobs-found');
assert.deepEqual(start.customers, [{ id: 'eva', name: 'Eva Example', suggested: 0, roles: ['Sales Development Representative', 'Account Manager'], town: 'Dublin', speaks: ['en', 'de'] }, { id: 'liam', name: 'Liam O’Test', suggested: 0, roles: [], town: 'Dublin', speaks: ['en'] }],
  'whom jobs may be looked for, with what fills the search. French at A2 is not enough for a job');
assert.equal(start.emails['acme.ie'] >= 2 && start.emails['brook.example'] === 1, true, 'how many people we have at each employer');
let one = await call('jobs-found?job=' + id(1));
assert.deepEqual([one.job.title, one.job.pay, one.job.type, one.job.mode, one.on, one.mark], ['Sales Development Representative', '€40,000 to €50,000 a year', 'full-time', 'remote', [], undefined]);
assert.deepEqual([one.job.seen, one.job.goes], ['2027-02-10T10:01:00.000Z', '2027-02-17T03:15:00.000Z'], 'last shown on the 10th, so it goes in the night to the 17th');
assert.deepEqual(one.people.list.map((who) => [who.email, who.never]).slice(0, 2), [['nora@acme.ie', false], ['jobs@acme.ie', false]], 'people before inboxes');
assert.equal(one.people.list.some((who) => who.email === 'ian@acme.ie' && !who.never), false, 'nobody writes to somebody who said no');
await call('matches', { method: 'POST', data: { candidateId: 'eva', company: 'Acme', role: 'Sales Development Representative', location: 'Dublin', url: 'https://jobs.lever.co/acme/1', notes: '' } }, 201);
one = await call('jobs-found?customer=eva&job=' + id(1));
assert.deepEqual(one.on.map((who) => [who.customer, who.name, who.queue]), [['eva', 'Eva Example', 'ready-to-decide']], 'and where it stands in the Apply queue');
assert.deepEqual([one.mark.queue, typeof one.mark.role, one.mark.score > 40, one.mark.why[0]], ['ready-to-decide', 'string', true, 'Title fits']);
assert.equal((await call('jobs-found?job=' + id(5))).job.goes, null, 'a closed one says why it closed');
assert.match((await call('jobs-found?job=' + id(5))).job.closedReason, /own list/);
await refused('jobs-found?job=999', {}, /not here any more/, 404);
await refused('jobs-found?job=x', {}, /valid job/);
await refused('jobs-found?customer=nobody&job=' + id(1), {}, /not found/, 404);

// What the list does not say about the jobs on screen.
let { marks } = await call('jobs-found/marks?ids=' + [id(1), id(2), id(3)]);
assert.deepEqual(marks, { [id(1)]: { lists: 1 }, [id(2)]: { lists: 0 }, [id(3)]: { lists: 0 } });
({ marks } = await call('jobs-found/marks?customer=eva&ids=' + [id(1), id(2), id(3)]));
assert.deepEqual([marks[id(1)].queue, marks[id(1)].score > 40, marks[id(2)].against, marks[id(3)].against], ['ready-to-decide', true, 'asks for French (theirs is A2)', 'another job'], 'Eva speaks German, and the job needs French too');
({ marks } = await call('jobs-found/marks?customer=liam&ids=' + id(1)));
assert.deepEqual(marks[id(1)], { lists: 1 }, 'nothing is compared without a target role');
// Put on the list of a customer and taken off again: it stands on no list any more, and the page says that it was skipped for them.
const put2 = (action) => call('job-fits', { method: 'POST', data: { customer: 'eva', action, jobs: [id(2)] } }), eva2 = async () => (await call('jobs-found/marks?customer=eva&ids=' + id(2))).marks[id(2)], on2 = async () => (await call('jobs-found?customer=eva&job=' + id(2))).on.length;
await put2('add');
let mark2 = await eva2();
assert.deepEqual([mark2.lists, mark2.queue, typeof mark2.role, mark2.skipped, await on2()], [1, 'ready-to-decide', 'string', undefined, 1]);
await put2('undo');
mark2 = await eva2();
assert.deepEqual([mark2.lists, mark2.queue, mark2.role, mark2.skipped, await on2()], [0, undefined, undefined, true, 0], 'taken off again');
await put2('back');
assert.equal((await eva2()).skipped, undefined, 'and suggested again');
await put2('add');
mark2 = await eva2();
assert.deepEqual([mark2.lists, mark2.queue, typeof mark2.role, await on2()], [1, 'ready-to-decide', 'string', 1], 'and on the list again');
await put2('undo');
await refused('jobs-found/marks?ids=', {}, /numbers/);
await refused('jobs-found/marks?ids=' + Array(51).fill(1), {}, /at most 50/);
await refused('jobs-found/marks?customer=nobody&ids=1', {}, /not found/, 404);

// ---------- Everybody who hires ----------
const { columns, contacts, next } = await call('jobs-found/contacts');
const people = contacts.map((line) => Object.fromEntries(columns.map((name, at) => [name, line[at]])));
assert.equal(next, null);
assert.equal(headers.get('cache-control'), 'no-store', 'people are not kept in a browser');
const nora = people.find((who) => who.email === 'nora@acme.ie');
assert.deepEqual([nora.name, nora.title, nora.company, nora.site, nora.kind, nora.sure, nora.page, nora.seen, nora.wrote, nora.never], ['Nora Byrne', 'Talent Partner', 'Acme', 'acme.ie', 'talent', 'printed', 'https://acme.ie/team', '2027-02-08', null, 0]);
assert.equal(people.some((who) => who.email === 'ian@acme.ie' && !who.never), false);
await refused('jobs-found/contacts?after=x', {}, /"next"/);

// ---------- Searches the team keeps ----------
const keep = (query, status) => call('jobs-found/searches', { method: 'POST', data: { query } }, status);
const { search } = await keep('q=sales%2C+account+manager&land=IE,GB&way=remote&speak=en&pay=40000&days=7', 201);
assert.deepEqual([search.query, search.by], ['q=sales%2C+account+manager&land=IE%2CGB&speak=en&way=remote&days=7&pay=40000', 'admin@example.com'], 'written one way');
assert.equal((await keep('days=7&pay=40000&way=remote&speak=en&land=IE%2CGB&q=sales,+account+manager', 200)).search.id, search.id, 'the same search is kept once');
assert.deepEqual((await call('jobs-found')).searches.map((one) => one.id), [search.id]);
for (const [query, words] of [['', /Search/], ['q=', /Choose a filter/], ['customer=eva', /no filter customer/], ['q=jobs+for+Eva+Example', /customer/], ['q=liam+o%27test', /customer/], ['q=sales&level=eva+example', /customer/], ['q=eva@example.com', /customer/], ['q=' + 'x'.repeat(301), /./], ['q=' + '%C3%A9'.repeat(300) + '&employer=' + '%C3%A9'.repeat(100), /too long to keep/]]) await refused('jobs-found/searches', { method: 'POST', data: { query } }, words);
assert.equal((await call('jobs-found/searches/' + search.id, { method: 'DELETE' })).id, search.id);
await refused('jobs-found/searches/' + search.id, { method: 'DELETE' }, /not kept/, 404);
for (let n = 0; n < 40; n++) await keep('q=role+' + n, 201);
await refused('jobs-found/searches', { method: 'POST', data: { query: 'q=one+more' } }, /40 searches/, 409);
assert.deepEqual(rows("SELECT action, COUNT(*) AS n FROM staff_activity WHERE action LIKE '%job search%' GROUP BY 1 ORDER BY 1").map((one) => Object.values(one)), [['Kept a job search', 41], ['Took a job search off', 1]]);

// ---------- What is read and kept: the countries, how old an advert may be, how long a job stays ----------
const change = (data, status) => call('scrape-keep', { method: 'POST', data }, status);
await call('scrape-sources');
const boards = () => rows("SELECT board, state FROM scrape_sources WHERE board LIKE 'amazon:%' OR board LIKE 'tiktok:%' ORDER BY board").map((one) => one.board + ' ' + one.state);
assert.deepEqual(boards(), ['amazon:GBR on', 'amazon:IRL on', 'tiktok:CT_37 on'], 'the lists of the two countries it starts with');
for (const [data, words] of [[{}, /what to change/], [{ store: 3 }, /how long/], [{ store: '7' }, /how long/], [{ days: 61 }, /how old/], [{ countries: [] }, /at least one/], [{ countries: 'IE' }, /from the list/], [{ countries: ['IE', 'Germany'] }, /from the list/], [{ countries: ['QQ'] }, /from the list/],
  [{ countries: 'IE GB DE FR ES PT IT NL BE LU AT CH DK'.split(' ') }, /at most 12/], [{ keep: ['IE'] }, /no setting keep/]]) await refused('scrape-keep', { method: 'POST', data }, words);
let now = await change({ store: 14 });
assert.deepEqual([now.keep, now.goes, now.clears], [{ countries: ['IE', 'GB'], days: 60, store: 14, by: 'admin@example.com', at: '2027-02-10T11:00:00.000Z' }, 0, '2027-02-11T03:15:00.000Z']);
assert.equal((await call('jobs-found?job=' + id(1))).job.goes, '2027-02-24T03:15:00.000Z', 'a job says its new day at once');
now = await change({ countries: ['IE', 'GB', 'DE'], days: 0 });
assert.deepEqual([now.keep.countries, now.keep.days, now.keep.store], [['IE', 'GB', 'DE'], 0, 14], 'what was not named stays');
assert.deepEqual(boards(), ['amazon:DEU on', 'amazon:GBR on', 'amazon:IRL on', 'tiktok:CT_37 on'], 'a country brings the lists that are only for it');
assert.equal(row("SELECT name FROM scrape_sources WHERE board = 'amazon:DEU'").name, 'Amazon (Germany)');
// Taken off: its jobs go with the next clearing, and until then the change can be taken back. One that a search brings later stays its days.
clock += 60000;
now = await change({ countries: ['IE'] });
assert.deepEqual([now.keep.countries, now.goes], [['IE'], 1], 'the account manager in London');
assert.deepEqual(boards(), ['amazon:DEU off', 'amazon:GBR off', 'amazon:IRL on', 'tiktok:CT_37 on']);
clock += 60000;
assert.equal((await change({ countries: ['IE', 'GB'] })).goes, 0, 'taken back the same day');
clock += 60000;
await change({ countries: ['IE'] });
clock += 60000;
await save([job('7', 'Welder', { place: 'London, UK' }), job('8', 'Writer', { place: 'London / Dublin' })]);
const open = () => rows("SELECT title FROM job_finds WHERE status = 'open' ORDER BY title").map((one) => one.title);
clock = RealDate.parse('2027-02-11T03:15:00Z');
await P.retention(env, new Date(clock).toISOString());
assert.deepEqual(open(), ['Office Manager', 'Sales Development Representative', 'Staff Nurse', 'Welder', 'Writer']);
// How long: counted from the last time the employer showed it, and never longer than the days that were chosen. Employers are read on weekdays, so with every
// choice a job that was there on Friday is still there after the next reading, on Monday.
for (const store of (await call('jobs-found')).keep.choices.store) assert.ok(P.goesAt('2027-02-12T06:30:00.000Z', store) > '2027-02-15T06:30:00.000Z', store + ' days: gone before the next reading');
now = await change({ store: 5 });
assert.equal(now.goes, 0);
clock = RealDate.parse('2027-02-14T09:00:00Z');
put("UPDATE job_finds SET listed_at = ? WHERE title IN ('Staff Nurse', 'Office Manager')", new Date(clock).toISOString());
assert.equal((await change({ days: 60 })).goes, 3, 'three were not shown since the 10th');
clock = RealDate.parse('2027-02-15T03:15:00Z');
await P.retention(env, new Date(clock).toISOString());
assert.deepEqual(open(), ['Office Manager', 'Staff Nurse']);
assert.equal(row("SELECT COUNT(*) AS n FROM matches WHERE url = 'https://jobs.lever.co/acme/1'").n, 1, 'the role of the customer stays');
clock = RealDate.parse('2027-02-19T03:15:00Z');
await P.retention(env, new Date(clock).toISOString());
assert.deepEqual(open(), [], 'and the last ones go after five days');
assert.deepEqual(rows("SELECT DISTINCT actor_email AS who FROM staff_activity WHERE action = 'Changed what Scrape Studio reads and keeps'"), [{ who: 'admin@example.com' }]);
for (const [seen, days, goes] of [['2027-02-10T03:14:00.000Z', 7, '2027-02-16T03:15:00.000Z'], ['2027-02-10T03:15:00.000Z', 7, '2027-02-17T03:15:00.000Z'], ['2027-02-10T23:00:00.000Z', 5, '2027-02-15T03:15:00.000Z']]) {
  assert.equal(P.goesAt(seen, days), goes);
  assert.ok(RealDate.parse(goes) - RealDate.parse(seen) <= days * 86400000, 'never longer');
}

// Thousands may go at once: as many in one night as can come in a day, the oldest first. And when that fails, everything else was deleted before.
const night = async (time) => { clock = RealDate.parse(time); return (await P.retention(env, new Date(clock).toISOString())).detail; }, stock = () => row('SELECT COUNT(*) AS n FROM job_finds').n;
put(`INSERT INTO job_finds (link, studio_id, title, company, url, found_on, status, received_at, updated_at, sent_by, title_words, more_words, fresh_on)
  WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 8100) SELECT 'https://x.example/' || i, 'x:x:' || i, 'Filler', 'Filler', 'https://x.example/' || i, 'X', 'open', '2027-02-01', '2027-02-01', 'x', ' filler ', ' ', '2027-02-01' FROM n`);
const had = stock();
assert.equal((await night('2027-02-20T03:15:00Z')).jobsFound, 8000);
assert.equal(stock(), had - 8000);
const old = () => rows("SELECT id FROM staff_activity WHERE subject_id = 'long-ago'").length;
put("INSERT INTO staff_activity (actor_id, actor_email, action, subject_id, occurred_at) VALUES ('x', 'x@example.com', 'x', 'long-ago', '2020-01-01')");
sql.exec("CREATE TRIGGER broken BEFORE DELETE ON job_finds BEGIN SELECT RAISE(ABORT, 'made up'); END");
await assert.rejects(night('2027-02-21T03:15:00Z'), /made up/, 'a night that did not do all of its work says so');
assert.deepEqual([old(), stock()], [0, had - 8000], 'what has to go by law is gone');
sql.exec('DROP TRIGGER broken');
await night('2027-02-22T03:15:00Z');
assert.equal(stock(), 1, 'and the rest goes the next night');

// ---------- One request and the jobs it found ----------
clock = RealDate.parse('2027-02-22T09:00:00Z');
put("INSERT INTO scrape_requests (id, kind, value, state, asked_by, asked_at, found, jobs_json) VALUES (77, 'search', 'Nurse', 'done', 'admin@example.com', 'now', 2, '[3,1]'), (78, 'project', '', 'done', 'admin@example.com', 'now', 2, NULL)");
const asked = await call('scrapes/77');
assert.deepEqual([asked.ask.id, asked.ask.value, asked.ask.listed, asked.jobs], [77, 'Nurse', 2, [3, 1]]);
assert.deepEqual((await call('scrapes/78')).jobs, []);
await refused('scrapes/79', {}, /not found/, 404);
await call('scrapes/77', { who: 'desk' }, 403);

console.log('Job search: the list in parts, one job, marks, people, kept searches, and what is read and kept are right.');
