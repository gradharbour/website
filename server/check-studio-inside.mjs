import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Scrape Studio inside GradHarbour (docs/SCRAPE-STUDIO.md, server/studio-*.mjs): the real class with storage, clock and websites made up here. A request
// is made as the team makes it, and then the object is woken until nothing is left. Part 1: robots.txt, addresses, words and contacts. Part 2: requests.
// Fictional employers only, and no request leaves this computer.

// ---------- A clock that only moves when somebody waits ----------
const RealDate = Date, realTimer = globalThis.setTimeout;
let clock = Date.parse('2026-12-30T10:00:00Z'), turn = 0;
const timers = [];
globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(clock); } static now() { return clock; } };
globalThis.setTimeout = (work, ms = 0, ...args) => { const timer = { at: clock + ms, order: ++turn, work: () => work(...args), unref() { return timer; }, ref() { return timer; } }; timers.push(timer); return timer; };
globalThis.clearTimeout = (timer) => { const at = timers.indexOf(timer); if (at >= 0) timers.splice(at, 1); };
AbortSignal.timeout = () => new AbortController().signal;
async function settle(work) {
  let done = false, quiet = 0;
  const end = work.finally(() => { done = true; });
  end.catch(() => {});
  while (!done) {
    await new Promise((resolve) => { setImmediate(resolve); });
    if (done || ++quiet < 4) continue;
    quiet = 0;
    timers.sort((a, b) => a.at - b.at || a.order - b.order);
    const next = timers.shift();
    if (next) { clock = Math.max(clock, next.at); next.work(); }
  }
  return end;
}

const bundle = new URL('../dist/server/index.js', import.meta.url), probeFile = new URL('../dist/server/studio-inside-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { robots: snRobots, allowed: snAllowed, detect: sbDetect, find: sbFind, board: sbBoard, day: sbDay, level: ssLevel, languages: ssLanguages, visa: ssVisa, fits: ssFits, plain: ssPlain, contacts: seContacts, links: seLinks, sources: soSources, version: SO_VERSION, systems: SB_SYSTEMS, tick: studioTick, retention: retentionRun, closedMark: queueAdvertsClosed };\nexport default createWorker('));
const { __probe: P, ScrapeStudio, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: robots.txt ----------
const open = (text, path) => P.allowed(P.robots(text), 'https://jobs.example.com' + path);
assert.equal(open('', '/x'), true, 'an empty file closes nothing');
assert.equal(open('User-agent: *\nDisallow: /', '/x'), false);
assert.equal(open('User-agent: *\nDisallow:', '/x'), true);
assert.equal(open('User-agent: *\nDisallow: /api/\nAllow: /api/jobs', '/api/jobs?x=1'), true, 'the longer rule counts');
assert.equal(open('User-agent: *\nDisallow: /a\nAllow: /a', '/a'), true, 'an Allow wins at the same length');
assert.equal(open('User-agent: *\nDisallow: /*.json$', '/list.json'), false);
assert.equal(open('User-agent: *\nDisallow: /*.json$', '/list.json?a=1'), true);
assert.equal(open('User-agent: googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private', '/x'), true, 'another program’s group is not ours');
assert.equal(open('User-agent: ScrapeStudio\nDisallow: /\n\nUser-agent: *\nAllow: /', '/x'), false, 'our own group comes first');
assert.equal(open('User-agent: scrape\nDisallow: /', '/x'), false, 'a part of our name means us too');
assert.equal(open('User-agent: *\nDisallow: private', '/private/1'), false, 'a path without its first slash');
assert.equal(open('User-agent: a\nUser-agent: *\nDisallow: /x', '/x'), false, 'one group for two names');
assert.equal(P.robots('User-agent: *\nCrawl-delay: 10').delay, 10);
assert.equal(P.robots('User-agent: *\nRequest-rate: 1/5s').delay, 5);

// ---------- Which board an address belongs to ----------
for (const [address, board] of Object.entries({
  'https://boards.greenhouse.io/acme/jobs/1': 'greenhouse:acme', 'https://job-boards.eu.greenhouse.io/acme': 'greenhouse_eu:acme', 'https://boards.greenhouse.io/embed/job_board?for=Acme': 'greenhouse:acme',
  'https://jobs.lever.co/beta/123': 'lever:beta', 'https://jobs.eu.lever.co/beta': 'lever_eu:beta', 'https://jobs.ashbyhq.com/Gamma%20Labs/1': 'ashby:Gamma Labs', 'https://apply.workable.com/delta/j/ABC/': 'workable:delta',
  'https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/x': 'workday:acme/wd5/Careers', 'https://eps.jobs.personio.de/job/1': 'personio:eps', 'https://eps.jobs.personio.com/': 'personio:eps', 'https://zeta.teamtailor.com/jobs': 'teamtailor:zeta',
  'https://eta.bamboohr.com/careers': 'bamboohr:eta', 'https://ats.rippling.com/iota/jobs': 'rippling:iota', 'https://www.linkedin.com/jobs/view/1': '', 'https://example.com/careers': '', nonsense: '' })) assert.equal(P.detect(address), board, address);
assert.deepEqual(P.find('<a href="https://jobs.lever.co/beta">Jobs</a><script>x="https:\\/\\/jobs.lever.co\\/beta\\/1"</script><a href="https://boards.greenhouse.io/other">x</a>'), ['lever:beta', 'greenhouse:other'], 'the one named most comes first');
assert.equal(P.board('greenhouse:x y'), '');
assert.equal(P.board('nothing:acme'), '');
assert.equal(P.board('ashby:Gamma Labs'), 'ashby:Gamma Labs');
assert.equal(P.day('2026-12-01T10:00:00Z'), '2026-12-01');
assert.equal(P.day(1764547200000), '2025-12-01');
assert.equal(P.day('Tue, 1 Dec 2026 10:00:00 +0000'), '2026-12-01');
assert.equal(P.day('soon'), '');
for (const none of ['0001-01-01T00:00:00', '1970-01-01T00:00:00Z', '1899-12-31', 100000000000]) assert.equal(P.day(none), '', none + ' is what a program writes when it knows no day');

// ---------- What an advert says ----------
assert.equal(P.level('Senior Engineer', 'at least 1 year of experience'), 'senior', 'the title counts first');
assert.equal(P.level('Product Manager', 'What we’re looking for\n4+ years of product management experience'), 'mid');
assert.equal(P.level('Accountant', 'We have been in business for over 20 years.'), '', 'the age of the company is no experience');
assert.equal(P.languages('German Speaking Support Agent', '').speaks, 'de'); // all about languages: check-studio-languages.mjs
assert.equal(P.languages('Account Executive', 'You are fluent in French and English.').speaks, 'fr');
assert.equal(P.visa('We are unable to sponsor visas for this role.'), 'refuses');
assert.equal(P.visa('Visa sponsorship is available for this role.'), 'offers');
assert.equal(P.visa('We sell sponsorship packages to brands.'), '');
for (const [place, answer] of [['Dublin, Ireland', true], ['Cork', true], ['Dublin, Ohio', false], ['Dublin, CA, United States', false], ['Belfast', false], ['London / Dublin', true], ['Remote', null], ['', null], ['Paris, France', false]]) assert.equal(P.fits(place, ['Ireland']), answer, place);

// ---------- Contacts ----------
const team = { url: 'https://acme.ie/team', html: `<h3>Aoife Byrne</h3><p>Talent Acquisition Manager</p><a href="mailto:aoife.byrne@acme.ie">Write</a>
  <h3>Sean Kelly</h3><p>Sales Director</p><a href="mailto:sean.kelly@acme.ie">Write</a><p>Jobs: careers@acme.ie, privacy: gdpr@acme.ie, other: careers@agency.example, one: xy12@acme.ie</p>` };
assert.deepEqual(P.contacts(team, 'acme.ie').map(({ email, kind, full_name: name }) => [email, kind, name]), [['aoife.byrne@acme.ie', 'talent', 'Aoife Byrne'], ['careers@acme.ie', 'inbox', null]], 'who hires, and the inbox for applications. Nobody else');
assert.deepEqual(P.contacts(team, 'acme.ie', ['sales director']).map(({ email }) => email).includes('sean.kelly@acme.ie'), true, 'a job title that was asked for');

// ---------- The list it starts with ----------
const start = P.sources();
assert.equal(new Set(start.map((one) => one.board)).size, start.length, 'no board twice');
for (const one of start) {
  assert.equal(P.board(one.board), one.board, 'every board is written as it is kept: ' + one.board);
  assert.ok(one.name && one.name.length <= 160 && !/[<>\ufffd]/.test(one.name), one.board);
}
assert.ok(start.length > 700 && start.filter((one) => one.chosen).length > 60 && start.some((one) => one.agency), 'employers, those the team picked, and agencies');

// ---------- Part 2: a database, a storage and websites ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((one) => one.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0, broken = null; // broken: which statements the database refuses now
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (broken?.(this.query)) throw new Error('D1_ERROR: made up');
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args), meta: { changes: 0 } };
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
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), row = (query, ...args) => rows(query, ...args)[0];

// Storage as Cloudflare has it: what is kept is copied, at most 128 names are deleted at once, and one alarm.
const kept = new Map();
let alarm = null;
const storage = {
  async get(name) { return structuredClone(kept.get(name)); },
  async put(name, value) { assert.ok(JSON.stringify(value).length < 2000000); kept.set(name, structuredClone(value)); },
  async delete(names) { for (const name of [names].flat()) kept.delete(name); assert.ok([names].flat().length <= 128); },
  async list({ prefix, limit = Infinity }) { return new Map([...kept].filter(([name]) => name.startsWith(prefix)).slice(0, limit).map(([name, value]) => [name, structuredClone(value)])); },
  async getAlarm() { return alarm; },
  async setAlarm(time) { alarm = time; },
};
// Websites: a path is a text, an object (JSON), or a function that makes an answer.
let web = {}, asked = [];
const site = (address, answer) => { web[address] = answer; };
const reply = (body, status = 200, headers = {}) => new Response(status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': typeof body === 'string' ? 'text/html' : 'application/json', ...headers } });
const visit = async (address, init = {}) => {
  const url = new URL(address), key = url.host + url.pathname + url.search;
  asked.push({ key, host: url.host, at: clock, init });
  assert.equal(init.headers['User-Agent'].startsWith('ScrapeStudio/'), true);
  assert.equal(/gradharbour/i.test(JSON.stringify(init) + address), false, 'no request names us');
  assert.equal(init.headers.Cookie, undefined);
  const said = web[key] ?? (url.pathname === '/robots.txt' ? () => reply('', 404) : () => reply('Not found', 404));
  return typeof said === 'function' ? said({ url, init }) : reply(said);
};
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, BACKUPS: {}, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', STUDIO_FETCH: visit };
globalThis.fetch = async (address) => { throw new Error('A request that nobody expected: ' + address); };
let studio = new ScrapeStudio({ storage }, env), woken = 0;
env.STUDIO = { idFromName: (name) => name, get: () => ({ async fetch(...args) { woken++; return studio.fetch(new Request(...args)); } }) };
// Its steps, one alarm after the other, until it has nothing left. Each step stays within the 50 requests and 50 database calls of the Free plan.
let steps = 0;
async function works(most = 200) {
  for (let n = 0; alarm !== null; n++) {
    assert.ok(n < most, 'it comes to an end');
    clock = Math.max(clock, alarm);
    alarm = null;
    const [before, had] = [asked.length, calls];
    await settle(studio.alarm());
    steps++;
    assert.ok(asked.length - before <= 50, 'requests in one step: ' + (asked.length - before));
    assert.ok(calls - had <= 50, 'database calls in one step: ' + (calls - had));
  }
}
const origin = 'https://gradharbour.example', as = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
let ip = 10;
async function call(path, { method = 'GET', data, who = 'owner' } = {}, status = 200) {
  const response = await settle(worker.fetch(new Request(origin + path, { method, headers: { origin, ...as(who), 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env, { waitUntil() {} }));
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return text ? JSON.parse(text) : {};
}
const ask = async (data, status = 201) => (await call('/api/staff/scrapes', { method: 'POST', data }, status)).ask;
const askState = async (id) => (await call('/api/staff/scrapes')).asks.find((one) => one.id === id);
const jobsOf = async (id) => (await call('/api/staff/scrapes/' + id)).jobs.map((job) => sql.prepare('SELECT title FROM job_finds WHERE id = ?').get(job).title).sort();
for (const id of ['owner', 'desk', 'eva']) await call('/api/account', { method: 'POST', who: id });
await call('/api/staff/access', { method: 'PUT', data: { email: 'desk@example.com', role: 'bookings', enabled: true } });

// The employers: seeded once, whatever is looked at first.
let answer = await call('/api/staff/scrape-sources');
assert.equal(answer.counts.read, start.length);
assert.equal(answer.sources.length, 25);
assert.equal(answer.sources[0].chosen, true, 'the picked ones first');
assert.ok(answer.sources.every((one) => /^https:/.test(one.url) && one.system && one.name));
assert.equal((await call('/api/staff/scrape-sources?q=stripe')).sources[0].name, 'Stripe');
await call('/api/staff/scrape-sources', { who: 'eva' }, 403);
sql.exec('DELETE FROM scrape_sources');
assert.equal((await call('/api/staff/scrape-sources')).total, 0, 'the same list does not come in twice');
// A new version of the list: a board that gave way to another one of that employer is switched off, and what the team did stays.
sql.exec("UPDATE automation_state SET value = 'an older version' WHERE key LIKE '%:list'");
const listed = (board, by, state) => sql.prepare('INSERT INTO scrape_sources (board, name, agency, chosen, added_by, added_at, state) VALUES (?, ?, 0, 0, ?, ?, ?)').run(board, 'As it was', by, '2026-12-01T00:00:00.000Z', state);
listed('greenhouse:canonical_managed_posts', 'Scrape Studio', 'on');
listed('greenhouse:stripe', 'Scrape Studio', 'off');
listed('lever:own', 'eva@example.com', 'on');
await call('/api/staff/scrape-sources');
assert.deepEqual(['greenhouse:canonical', 'greenhouse:canonical_managed_posts', 'greenhouse:stripe', 'lever:own'].map((board) => Object.values(row('SELECT name, state, problem FROM scrape_sources WHERE board = ?', board)).join(' ').trim()),
  ['Canonical on', 'As it was off Another list of this employer is read.', 'As it was off', 'As it was on']);
sql.exec('DELETE FROM scrape_sources');
const source = (board, name, more = {}) => sql.prepare('INSERT INTO scrape_sources (board, name, site, agency, chosen, added_at) VALUES (?, ?, ?, ?, ?, ?)').run(board, name, more.site ?? null, more.agency ?? 0, more.chosen ?? 0, '2026-12-30T00:00:00.000Z');
source('greenhouse:acme', 'Acme', { site: 'acme.ie', chosen: 1 });
source('greenhouse:big', 'Big Co');
source('lever:beta', 'Beta');
source('ashby:Gamma Labs', 'Gamma Labs');
source('workable:delta', 'Delta Recruitment');
source('personio:eps', 'Epsilon');
source('teamtailor:zeta', 'Zeta');
source('bamboohr:eta', 'Eta');
source('recruitee:theta', 'Theta');
source('lever:iota', 'Iota');

const gh = (name) => 'boards-api.greenhouse.io/v1/boards/' + name + '/jobs';
const ghJob = (id, title, place, more = {}) => ({ id, title, absolute_url: 'https://boards.greenhouse.io/acme/jobs/' + id, location: { name: place }, first_published: '2026-12-2' + (id % 10) + 'T09:00:00Z', departments: [{ name: 'Sales' }], company_name: 'Acme', ...more });
let acme = [ghJob(1, 'Sales Development Representative', 'Dublin, Ireland'), ghJob(2, 'Account Executive', 'New York, NY'), ghJob(3, 'Engineer', 'Remote - EMEA')];
site(gh('acme'), () => reply({ jobs: acme }));
for (const id of [1, 2, 3, 4, 5]) site(gh('acme') + '/' + id, () => { const job = acme.find((one) => one.id === id); return job ? reply({ ...job, content: '&lt;p&gt;You have 2+ years of experience in sales. We are unable to sponsor visas for this role.&lt;/p&gt;' }) : reply('{}', 404); });
const big = Array.from({ length: 14 }, (_, n) => ({ ...ghJob(100 + n, 'Analyst ' + n, 'Cork'), absolute_url: 'https://boards.greenhouse.io/big/jobs/' + (100 + n), company_name: 'Big Co' }));
site(gh('big'), { jobs: big });
site(gh('big') + '?content=true', { jobs: big.map((job) => ({ ...job, content: '&lt;p&gt;Graduate programme. No experience required.&lt;/p&gt;' })) });
site('api.lever.co/v0/postings/beta?mode=json', [{ id: 'b1', text: 'Accountant', hostedUrl: 'https://jobs.lever.co/beta/b1', applyUrl: 'https://jobs.lever.co/beta/b1/apply', categories: { location: 'Galway', team: 'Finance', commitment: 'Full-time' }, workplaceType: 'hybrid', createdAt: Date.parse('2026-12-20T00:00:00Z'), descriptionPlain: 'You bring 6 years of experience.' },
  { id: 'b2', text: 'Comptable', hostedUrl: 'https://jobs.lever.co/beta/b2', categories: { location: 'Paris' }, country: 'FR', createdAt: Date.parse('2026-12-20T00:00:00Z'), descriptionPlain: '' }]);
site('api.ashbyhq.com/posting-api/job-board/Gamma%20Labs?includeCompensation=true', { jobs: [{ id: 'g1', title: 'Support Specialist (German)', jobUrl: 'https://jobs.ashbyhq.com/Gamma%20Labs/g1', applyUrl: 'https://jobs.ashbyhq.com/Gamma%20Labs/g1/application', location: 'Dublin', isListed: true, publishedAt: '2026-12-28T00:00:00Z', employmentType: 'FullTime', descriptionPlain: 'You speak German.' },
  { id: 'g2', title: 'Hidden', jobUrl: 'https://jobs.ashbyhq.com/Gamma%20Labs/g2', location: 'Dublin', isListed: false }] });
site('apply.workable.com/api/v1/widget/accounts/delta?details=true', { name: 'Delta Recruitment', jobs: [{ shortcode: 'D1', title: 'Warehouse Operative', url: 'https://apply.workable.com/j/D1', application_url: 'https://apply.workable.com/j/D1/apply', city: 'Naas', country: 'Ireland', published_on: '2026-12-27', description: '<p>Early start.</p>' },
  { shortcode: 'D1', title: 'Warehouse Operative', url: 'https://apply.workable.com/j/D1', city: 'Newbridge', country: 'Ireland' }] });
let zeta = 0;
site('zeta.teamtailor.com/jobs.rss', () => (zeta++ ? reply('<rss><channel><item><title>Barista</title><link>https://zeta.teamtailor.com/jobs/77-barista</link><pubDate>Mon, 28 Dec 2026 10:00:00 +0000</pubDate><description>&lt;p&gt;Coffee&lt;/p&gt;</description><tt:locations><tt:location><tt:city>Dublin</tt:city><tt:country>Ireland</tt:country></tt:location></tt:locations></item></channel></rss>') : reply('', 429, { 'retry-after': '7' })));
site('eta.bamboohr.com/robots.txt', 'User-agent: *\nDisallow: /careers/');
site('theta.recruitee.com/api/feeds/offers.xml', () => reply('Just a moment', 403, { 'cf-mitigated': 'challenge' }));
site('api.lever.co/v0/postings/iota?mode=json', []);

// ---------- Every employer ----------
await call('/api/staff/scrapes', { method: 'POST', data: { kind: 'project' }, who: 'eva' }, 403);
assert.equal(woken, 0);
let made = await ask({ kind: 'project' });
assert.equal(woken, 1, 'a request wakes it at once');
assert.equal(asked.length, 0, 'and nothing is read inside the request');
await works();
let done = await askState(made.id);
assert.equal(done.state, 'done', done.message);
assert.equal(done.found, 20, 'the jobs that are new: ' + done.message);
assert.match(done.message, /7 employers read, 20 open jobs/);
assert.match(done.message, /3 employers could not be read/);
assert.equal(done.done, done.total);
assert.deepEqual(rows("SELECT title FROM job_finds WHERE studio_id LIKE 'greenhouse:acme:%' ORDER BY title").map((one) => one.title), ['Engineer', 'Sales Development Representative'], 'jobs in Ireland and those from home for all of Europe. New York is not kept');
let job = row("SELECT * FROM job_finds WHERE studio_id = 'greenhouse:acme:1'");
assert.deepEqual([job.company, job.company_site, job.level, job.visa, job.sent_by, job.system, job.found_on, job.agency, job.status], ['Acme', 'acme.ie', 'mid', 'refuses', 'Scrape Studio inside', 'greenhouse', 'Greenhouse', 0, 'open'], 'the advert was read for what it says');
assert.equal(row("SELECT level FROM job_finds WHERE studio_id = 'greenhouse:big:100'").level, 'graduate', 'many new adverts come with one request');
assert.equal(asked.filter((one) => one.key.startsWith(gh('big'))).length, 2, 'the list, and the list with all texts');
job = row("SELECT * FROM job_finds WHERE studio_id = 'ashby:Gamma Labs:g1'");
assert.deepEqual([job.speaks, job.speaks_plus, job.needs_language, job.type, job.terms], ['de', '', 'de', null, 'full']);
job = row("SELECT * FROM job_finds WHERE studio_id = 'workable:delta:D1'");
assert.deepEqual([job.agency, job.place], [1, 'Naas, Ireland / Newbridge, Ireland'], 'an agency is marked, and a job in two towns is one job');
assert.equal(row("SELECT COUNT(*) AS n FROM job_finds WHERE title = 'Barista'").n, 1, 'after "slow down" it came back later');
const about = (board) => row('SELECT * FROM scrape_sources WHERE board = ?', board);
assert.match(about('bamboohr:eta').problem, /robots\.txt/);
assert.equal(asked.some((one) => one.key.startsWith('eta.bamboohr.com/careers')), false, 'what robots.txt closes is never asked for');
assert.match(about('recruitee:theta').problem, /does not let programs/);
assert.equal(asked.filter((one) => one.key.startsWith('theta.recruitee.com/api')).length, 1, 'a refusal is not tried again');
assert.match(about('personio:eps').problem, /not at this address/);
assert.equal(about('greenhouse:acme').jobs, 2);
assert.equal(about('greenhouse:acme').problem, null);
assert.equal(kept.has('run'), false, 'nothing is left in its storage but robots.txt');
assert.deepEqual([...kept.keys()].filter((name) => !name.startsWith('robots:')), ['came'], 'and how many jobs came new today');
// One site is asked at most once a second.
for (const host of new Set(asked.map((one) => one.host))) {
  const times = asked.filter((one) => one.host === host).map((one) => one.at);
  for (let at = 1; at < times.length; at++) assert.ok(times[at] - times[at - 1] >= 1000, host + ' was asked too fast');
}
const retry = asked.filter((one) => one.key === 'zeta.teamtailor.com/jobs.rss').map((one) => one.at);
assert.ok(retry[1] - retry[0] >= 7000, 'its Retry-After is waited out');
answer = await call('/api/staff/jobs-found');
assert.deepEqual([answer.studio.employers, (await call('/api/staff/jobs-found/list')).jobs.length], [10, 20]);
assert.ok(answer.studio.at);
answer = await call('/api/staff/scrape-sources?show=trouble');
assert.deepEqual(answer.sources.map((one) => one.name).sort(), ['Epsilon', 'Eta', 'Theta']);

// ---------- Again: nothing new is written, a job that is gone closes ----------
asked = [];
acme = [ghJob(1, 'Sales Development Representative', 'Dublin, Ireland'), ghJob(4, 'Office Manager', 'Limerick')];
const had = row("SELECT updated_at FROM job_finds WHERE studio_id = 'lever:beta:b1'").updated_at;
clock += 3600000;
made = await ask({ kind: 'project' });
await works();
done = await askState(made.id);
assert.equal(done.found, 1);
assert.match(done.message, /1 closed/);
job = row("SELECT * FROM job_finds WHERE studio_id = 'greenhouse:acme:3'");
assert.equal(job.status, 'closed');
assert.match(job.closed_reason, /own list/);
assert.equal(row("SELECT updated_at FROM job_finds WHERE studio_id = 'lever:beta:b1'").updated_at, had, 'a job that did not change stays as it is');
assert.equal(asked.filter((one) => one.key.startsWith(gh('acme') + '/')).length, 1, 'only the new advert is read');
assert.equal(asked.some((one) => one.host === 'eta.bamboohr.com' && one.key.endsWith('robots.txt')), false, 'robots.txt is kept for a day');
assert.equal(row("SELECT level, visa FROM job_finds WHERE studio_id = 'greenhouse:acme:1'").level, 'mid', 'what was known of an advert stays');

// A list that is empty once is not believed; twice it is, when hours are between.
const hoursLater = () => sql.prepare('UPDATE scrape_sources SET tried_at = ?').run(new Date(clock - 6 * 3600000).toISOString());
acme = [];
made = await ask({ kind: 'project' });
await works();
assert.equal(rows("SELECT id FROM job_finds WHERE studio_id LIKE 'greenhouse:acme:%' AND status = 'open'").length, 2);
assert.match(about('greenhouse:acme').problem, /empty/);
hoursLater();
await ask({ kind: 'project' });
await works();
assert.equal(rows("SELECT id FROM job_finds WHERE studio_id LIKE 'greenhouse:acme:%' AND status = 'open'").length, 0);

// A board that is gone twice loses its jobs, and after five times it is not read any more.
site('api.lever.co/v0/postings/beta?mode=json', () => reply('{}', 404));
for (let n = 1; n <= 5; n++) {
  hoursLater();
  await ask({ kind: 'project' });
  await works();
  assert.equal(row("SELECT status FROM job_finds WHERE studio_id = 'lever:beta:b1'").status, n < 2 ? 'open' : 'closed', 'reading ' + n);
}
assert.equal(about('lever:beta').state, 'off');
assert.match(about('lever:beta').problem, /Taken off/);
assert.equal((await call('/api/staff/scrape-sources?show=off')).sources.length, 2, 'Beta, and Epsilon that was never there');

// The team stops and starts one.
await call('/api/staff/scrape-sources', { method: 'POST', data: { board: 'lever:iota', state: 'nonsense' } }, 422);
await call('/api/staff/scrape-sources', { method: 'POST', data: { board: 'lever:nobody', state: 'off' } }, 404);
answer = await call('/api/staff/scrape-sources', { method: 'POST', data: { board: 'lever:iota', state: 'off' } });
assert.deepEqual([answer.changed, answer.source.state], [true, 'off']);
assert.equal((await call('/api/staff/scrape-sources', { method: 'POST', data: { board: 'lever:iota', state: 'off' } })).changed, false);
asked = [];
await ask({ kind: 'project' });
await works();
assert.equal(asked.some((one) => one.key.includes('/iota')), false);
await call('/api/staff/scrape-sources', { method: 'POST', data: { board: 'lever:beta', state: 'on' } });
assert.deepEqual([about('lever:beta').state, about('lever:beta').problem, about('lever:beta').misses], ['on', null, 0]);

// ---------- One employer, by the website the team typed ----------
site('kappa.ie/', '<html><head><meta property="og:site_name" content="Kappa Foods"></head><body><a href="/about">About</a><a href="/careers">Careers</a></body></html>');
site('kappa.ie/careers', '<html><body><a href="https://jobs.lever.co/kappa">See our jobs</a></body></html>');
site('api.lever.co/v0/postings/kappa?mode=json', [{ id: 'k1', text: 'Baker', hostedUrl: 'https://jobs.lever.co/kappa/k1', categories: { location: 'Tralee' }, createdAt: Date.parse('2026-12-29T00:00:00Z'), descriptionPlain: 'Bread.' }, { id: 'k2', text: 'Boulanger', hostedUrl: 'https://jobs.lever.co/kappa/k2', categories: { location: 'Lyon, France' }, createdAt: Date.parse('2026-12-29T00:00:00Z') }]);
made = await ask({ kind: 'employer', value: 'kappa.ie' });
await works();
done = await askState(made.id);
assert.deepEqual([done.state, done.found, done.listed], ['done', 1, 1], done.message);
assert.match(done.message, /Kappa Foods is on the list of employers now \(Lever\)\. 2 open jobs in all, 1 kept \(Ireland, United Kingdom, remote in Europe\)/);
assert.deepEqual([about('lever:kappa').chosen, about('lever:kappa').site, about('lever:kappa').name], [1, 'kappa.ie', 'Kappa Foods']);
assert.deepEqual(await jobsOf(made.id), ['Baker'], 'exactly the jobs of this request');
// The address of a job is enough.
site(gh('lambda'), { jobs: [] });
made = await ask({ kind: 'employer', value: 'https://boards.greenhouse.io/lambda/jobs/9' });
await works();
assert.equal((await askState(made.id)).state, 'done');
assert.equal(about('greenhouse:lambda').name, 'Lambda');
// Addresses as employers print them: http is taken as https, two adverts with one address are one, and one without an address is left out and said.
site(gh('nu'), { jobs: [ghJob(20, 'Risk Analyst', 'Dublin', { absolute_url: 'http://www.nu.ie/careers?gh_jid=20' }), ghJob(21, 'Risk Analyst', 'Dublin', { absolute_url: 'https://nu.ie/careers/?gh_jid=20' }), ghJob(22, 'Data Analyst', 'Dublin', { absolute_url: 'jobs at nu' })] });
site(gh('nu') + '/20', { ...ghJob(20, 'Risk Analyst', 'Dublin', { absolute_url: 'http://www.nu.ie/careers?gh_jid=20' }), content: 'Sums.' });
made = await ask({ kind: 'employer', value: 'https://boards.greenhouse.io/nu' });
await works();
done = await askState(made.id);
assert.deepEqual([done.state, done.found, done.listed], ['done', 1, 1], done.message);
assert.deepEqual(rows("SELECT url FROM job_finds WHERE studio_id LIKE 'greenhouse:nu:%'"), [{ url: 'https://www.nu.ie/careers?gh_jid=20' }]);
assert.deepEqual([about('greenhouse:nu').jobs, about('greenhouse:nu').problem], [1, '2 jobs left out: no address of their own.']);
sql.exec("DELETE FROM job_finds WHERE studio_id LIKE 'greenhouse:nu:%'");
sql.exec("DELETE FROM scrape_sources WHERE board = 'greenhouse:nu'");
// Nothing to be found.
site('mu.ie/', '<html><body><a href="/contact">Contact</a></body></html>');
made = await ask({ kind: 'employer', value: 'mu.ie' });
await works();
done = await askState(made.id);
assert.deepEqual([done.state, done.listed], ['failed', 0]);
assert.match(done.message, /No list of jobs that can be read was found on mu\.ie/);

// ---------- A search ----------
acme = [ghJob(5, 'Account Executive', 'Dublin, Ireland'), ghJob(2, 'Account Executive', 'New York, NY')];
asked = [];
clock += 13 * 3600000;
made = await ask({ kind: 'search', ask: { titles: ['Account Executive'], places: ['Dublin'], most: 1000 } });
await works();
done = await askState(made.id);
assert.deepEqual([done.state, done.found, done.listed], ['done', 1, 1], done.message);
assert.match(done.message, /^1 is new\./);
assert.deepEqual(await jobsOf(made.id), ['Account Executive']);
// At once again: the boards are fresh, so none is read.
asked = [];
made = await ask({ kind: 'search', ask: { titles: ['Account Executive'], places: ['Ireland'], most: 1000 } });
await works();
done = await askState(made.id);
assert.deepEqual([done.found, asked.length], [1, 0], done.message);
assert.match(done.message, /0 are new\. Every employer was read a short time ago/);
// Abroad: every board is read, and only what fits is kept.
made = await ask({ kind: 'search', ask: { titles: ['Account Executive'], places: ['United States'], most: 1000 } });
await works();
done = await askState(made.id);
assert.equal(done.found, 1, done.message);
assert.equal(row("SELECT place FROM job_finds WHERE studio_id = 'greenhouse:acme:2'").place, 'New York, NY');
assert.equal(row("SELECT COUNT(*) AS n FROM job_finds WHERE studio_id = 'lever:kappa:k2'").n, 0);
// The next reading of Ireland does not close it: it is still on the list.
await ask({ kind: 'project' });
await works();
assert.equal(row("SELECT status FROM job_finds WHERE studio_id = 'greenhouse:acme:2'").status, 'open');
// Words that are never wanted, and a level.
made = await ask({ kind: 'search', ask: { titles: ['Analyst'], levels: ['senior'], unsaid: false, most: 1000 } });
await works();
assert.equal((await askState(made.id)).found, 0);
made = await ask({ kind: 'search', ask: { titles: ['Analyst'], most: 5 } });
await works();
assert.deepEqual([(await askState(made.id)).found, (await askState(made.id)).listed], [5, 5], 'no more than was asked for');

// ---------- HR emails ----------
site('acme.ie/', '<html><head><meta property="og:site_name" content="Acme"></head><body><a href="/team">Our team</a> Call +353 1 555 0100</body></html>');
site('acme.ie/team', team.html);
made = await ask({ kind: 'contacts', value: 'acme.ie' });
await works();
done = await askState(made.id);
assert.deepEqual([done.state, done.found], ['done', 2], done.message);
assert.deepEqual(rows('SELECT email, verification, source, source_url FROM hiring_contacts ORDER BY email'), [{ email: 'aoife.byrne@acme.ie', verification: 'printed', source: 'Scrape Studio', source_url: 'https://acme.ie/team' }, { email: 'careers@acme.ie', verification: 'printed', source: 'Scrape Studio', source_url: 'https://acme.ie/team' }]);
made = await ask({ kind: 'people', ask: { roles: ['Sales Director'], companies: ['acme.ie', 'gone.ie'], most: 100 } });
await works();
done = (await call('/api/staff/scrapes?people=1')).asks.find((one) => one.id === made.id);
assert.deepEqual([done.state, done.found], ['done', 3], done.message);
assert.match(done.message, /1 address is new\. 1 website could not be read/);
made = await ask({ kind: 'contacts', value: 'gone.ie' });
await works();
assert.equal((await askState(made.id)).state, 'failed');

// ---------- Cancelled, repeated, and a step that died ----------
made = await ask({ kind: 'project' });
clock = Math.max(clock, alarm); alarm = null;
await call('/api/staff/scrapes/' + made.id, { method: 'DELETE' });
await studio.fetch(new Request('https://studio/wake'));
await works();
assert.equal((await askState(made.id)).state, 'cancelled', 'a request that was cancelled is not done');
made = await ask({ kind: 'project', repeat: 'morning' });
await works();
done = await askState(made.id);
assert.equal(done.state, 'done');
assert.equal(done.nextAt, '2026-12-31T06:30:00.000Z');
woken = 0;
await settle(P.tick(env));
assert.equal(woken, 0, 'nothing is due, so nobody is woken');
clock = Date.parse('2026-12-31T06:31:00Z');
asked = [];
await settle(P.tick(env));
assert.equal(woken, 1);
await works();
assert.ok(asked.length > 5 && (await askState(made.id)).nextAt === '2027-01-01T06:30:00.000Z');
await call('/api/staff/scrapes/' + made.id, { method: 'DELETE' });
// It died while it read two lists: each is read alone. The one that lets it die twice more is left out, the others are read.
made = await ask({ kind: 'project' });
const deadly = 'greenhouse:big';
let deaths = 0;
site(gh('big'), () => { deaths++; return new Promise(() => {}); });
for (let n = 0; alarm !== null && n < 60; n++) {
  clock = Math.max(clock, alarm); alarm = null;
  const work = studio.alarm(), before = deaths;
  let over = false;
  work.finally(() => { over = true; });
  while (!over && deaths === before) await settle(new Promise((resolve) => { setTimeout(resolve, 100); }));
  if (!over) { // the object is gone and begins again from its storage
    timers.length = 0;
    studio = new ScrapeStudio({ storage }, env);
    alarm = clock + 2000;
  }
}
done = await askState(made.id);
assert.equal(done.state, 'done', done.message);
assert.equal(deaths, 3);
assert.match(about(deadly).problem, /too long/);
assert.ok(about('greenhouse:acme').read_at > made.askedAt, 'the others were read');

// ---------- Trouble: a new start for each ----------
const quiet = async (work) => { const said = [console.error, console.warn]; console.error = console.warn = () => {}; try { return await work(); } finally { [console.error, console.warn] = said; } };
const anew = (...boards) => { sql.exec('DELETE FROM job_finds; DELETE FROM scrape_sources; DELETE FROM scrape_requests'); kept.clear(); alarm = null; web = {}; asked = []; studio = new ScrapeStudio({ storage }, env); for (const board of boards) source(board, board.split(':')[1].split('/')[0]); };
const read = async (data = { kind: 'project' }, most = 200) => { clock += 60000; const { id } = await ask(data); await works(most); return askState(id); };
const list = (name) => 'api.lever.co/v0/postings/' + name + '?mode=json', lever = (name, ...ids) => ids.map((id) => ({ id, text: 'Accountant', hostedUrl: `https://jobs.lever.co/${name}/${id}`, categories: { location: 'Galway' }, createdAt: Date.parse('2026-12-20'), descriptionPlain: 'Sums.' }));
const stand = (order = 'studio_id') => rows('SELECT title, place, status FROM job_finds ORDER BY ' + order).map((one) => Object.values(one).join(' / '));

// Other trouble before it does not make the first empty list, or the first "not there", the second.
for (const [first, second] of [[500, () => reply([])], [403, () => reply('', 404)]]) {
  anew('lever:beta');
  site(list('beta'), lever('beta', 'b1'));
  await read();
  site(list('beta'), () => reply('', first));
  for (let n = 0; n < 4; n++) await read();
  site(list('beta'), second);
  await read();
  assert.deepEqual([stand(), about('lever:beta').state], [['Accountant / Galway / open'], 'on'], first + ', then the first time');
  hoursLater();
  await read();
  assert.deepEqual(stand(), ['Accountant / Galway / closed'], first + ', then the second time');
}

// The adverts of an employer ask to slow down for ever: its jobs are kept with what the list says, and whoever waits behind it is served.
const wd = 'omega.wd1.myworkdayjobs.com/wday/cxs/omega/Careers', wdJob = (id, title, land, place = land) => ({ id, land, title, externalPath: `/job/x/${title.replace(/ /g, '-')}_${id}`, locationsText: place, postedOn: 'Posted Today' });
// field: what its filter is called. lands: the values of that filter that it offers. where: what the advert says of the place.
const workday = (jobs, lands, { field = 'locationCountry', name = 'Country', where = {} } = {}) => {
  site(wd + '/jobs', ({ init }) => {
    const { appliedFacets, offset } = JSON.parse(init.body), ids = Object.values(appliedFacets).flat(), fit = ids.length ? jobs.filter((one) => ids.includes('id-' + one.land)) : jobs;
    return reply({ total: offset ? 0 : fit.length, jobPostings: fit.slice(offset, offset + 20), facets: [{ facetParameter: field, descriptor: name, values: lands.map((land) => ({ descriptor: land, id: 'id-' + land })) }] });
  });
  for (const one of jobs) site(wd + one.externalPath, { jobPostingInfo: { title: one.title, location: one.locationsText, country: { descriptor: where[one.id] || one.land }, startDate: '2026-12-29', jobDescription: '<p>Work.</p>' } });
};
anew('workday:omega/wd1/Careers', 'lever:beta');
site(list('beta'), lever('beta', 'b1'));
workday([wdJob('R1', 'Analyst', 'Ireland', 'Dublin')], ['Ireland']);
site(wd + '/job/x/Analyst_R1', () => reply('', 429));
done = await read(undefined, 20);
assert.equal(done.state, 'done');
assert.deepEqual(stand('title'), ['Accountant / Galway / open', 'Analyst / Dublin / open']);
assert.equal(asked.filter((one) => one.key.endsWith('Analyst_R1')).length, 3);

// The database refuses for a while: every employer is read again. When it goes on, the request ends with words, even if that takes a while too.
const names = Array.from({ length: 12 }, (_, n) => 'e' + n), writes = (query) => /^\s*(?:UPDATE|INSERT|DELETE)/i.test(query);
for (const steps of [2, 8]) {
  anew(...names.map((name) => 'lever:' + name));
  for (const name of names) site(list(name), lever(name, name));
  clock += 60000;
  made = await ask({ kind: 'project' });
  await quiet(async () => {
    for (let n = 0; alarm !== null; n++) {
      assert.ok(n < 60);
      clock = Math.max(clock, alarm); alarm = null;
      broken = n > 0 && n <= steps ? writes : asked.length || n ? null : (query) => asked.length > 0 && writes(query);
      await settle(studio.alarm());
    }
  });
  broken = null;
  done = await askState(made.id);
  if (steps === 2) assert.deepEqual([done.state, stand().length], ['done', 12], 'no employer is lost: ' + done.message);
  else assert.match(done.state + ' ' + done.message, /^failed It stopped because of a fault/);
  assert.equal(kept.has('run'), false);
}
await quiet(async () => {
  anew('lever:beta');
  site(list('beta'), []);
  broken = (query) => /json_object\('at'/.test(query); // the last thing it writes
  assert.equal((await read(undefined, 10)).state, 'failed', 'a fault at the very end comes to an end too');
  broken = null;
});

// Three websites side by side with heavy pages: none waits for the others for ever. And a request that is cancelled is forgotten before the next round.
anew();
const heavy = '<!--' + 'x'.repeat(2 * 1048576) + '-->';
for (const name of ['aa.ie', 'bb.ie', 'cc.ie']) {
  site(name + '/', `<html><body>${Array.from({ length: 9 }, (_, n) => `<a href="/careers/${n}">Careers ${n}</a>`).join('')}${heavy}</body></html>`);
  for (let n = 0; n < 9; n++) site(name + '/careers/' + n, `<html><body>careers@${name}${heavy}</body></html>`);
}
done = null;
clock += 60000;
made = await ask({ kind: 'people', ask: { companies: ['aa.ie', 'bb.ie', 'cc.ie'], most: 100 } });
await works(6);
done = (await call('/api/staff/scrapes?people=1')).asks.find((one) => one.id === made.id);
assert.deepEqual([done.state, done.found], ['done', 3], done.message);
made = await ask({ kind: 'people', ask: { companies: ['aa.ie'], most: 100 } });
kept.set('run', { id: made.id, kind: 'people', boards: [], sites: [], people: ['aa.ie'], fills: {}, tries: {}, notes: [], sum: {} });
await call('/api/staff/scrapes/' + made.id, { method: 'DELETE' });
asked = [];
await works(3);
assert.deepEqual([asked.length, kept.has('run')], [0, false]);
// A website that lets the step die twice when it is alone is left out as well.
kept.set('trying', ['people aa.ie']);
made = await ask({ kind: 'people', ask: { companies: ['aa.ie', 'bb.ie'], most: 100 } });
clock = Math.max(clock, alarm); alarm = null;
kept.set('run', { id: made.id, kind: 'people', at: new Date().toISOString(), want: ['Ireland'], boards: [], sites: [], people: ['aa.ie', 'bb.ie'], fills: {}, tries: {}, notes: [], total: 2, died: { 'people aa.ie': 1 }, sum: { read: 0, jobs: 0, created: 0, closed: 0, failed: 0, people: 0, news: 0 } });
await call('/api/staff/scrapes');
await studio.fetch(new Request('https://studio/wake'));
await works(4);
assert.equal(asked.some((one) => one.host === 'aa.ie'), false);
done = (await call('/api/staff/scrapes?people=1')).asks.find((one) => one.id === made.id);
assert.match(done.state + ' ' + done.message, /^done .*1 website could not be read/);

// Half a list closes nothing: Amazon breaks off, and at Workday a job comes in between two pages.
anew('amazon:IRL');
const parcels = Array.from({ length: 150 }, (_, n) => ({ id_icims: String(1000 + n), title: 'Role ' + n, job_path: '/en/jobs/' + (1000 + n), normalized_location: 'Dublin, IRL', posted_date: 'December 20, 2026' })), page = (from) => `www.amazon.jobs/en/search.json?country=IRL&result_limit=100&offset=${from}&sort=recent`;
site(page(0), { error: null, hits: 150, jobs: parcels.slice(0, 100) });
site(page(100), { error: null, hits: 150, jobs: parcels.slice(100) });
await read();
const opened = () => row("SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open'").n;
assert.equal(opened(), 150);
for (const half of [{ error: 'later', hits: 0 }, { error: null, hits: 0, jobs: [] }]) {
  site(page(100), half);
  await read();
  assert.equal(opened(), 150);
}
site(page(0), { error: null, hits: 99, jobs: parcels.slice(0, 99) });
await read();
assert.equal(opened(), 99, 'a whole list that is shorter closes the others');
anew('workday:omega/wd1/Careers');
const many = Array.from({ length: 40 }, (_, n) => wdJob('R' + n, 'Role ' + n, 'Ireland', 'Dublin'));
workday(many, ['Ireland']);
await read();
assert.equal(opened(), 40);
const plain = web[wd + '/jobs'];
let once = 0;
site(wd + '/jobs', (one) => { if (JSON.parse(one.init.body).offset === 20 && !once++) { many.unshift(wdJob('N1', 'Role new', 'Ireland', 'Dublin')); } return plain(one); });
await read();
assert.equal(row("SELECT COUNT(*) AS n FROM job_finds WHERE status <> 'open'").n, 0);

// Workday and places abroad. Only the jobs of the search are kept from there, a town is looked for by its offices, and a job abroad that nobody asks
// for any more is not called "still there".
const setting = (set) => sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES ('scrape-studio:keep', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(JSON.stringify(set), new Date().toISOString());
const countries = (...keep) => setting({ keep });
countries('IE');
const uk = [wdJob('I1', 'Account Executive', 'Ireland', 'Dublin'), wdJob('U1', 'Account Executive', 'United Kingdom', 'London'), wdJob('U2', 'Forklift Driver', 'United Kingdom', 'London'), wdJob('U3', 'Account Executive', 'United Kingdom', '2 Locations')];
anew('workday:omega/wd1/Careers');
workday(uk, ['Ireland', 'United Kingdom']);
const wants = (...places) => ({ kind: 'search', ask: { titles: ['Account Executive'], places, most: 1000 } });
assert.equal((await read(wants('United Kingdom'))).found, 2);
assert.deepEqual(stand(), ['Account Executive / Dublin, Ireland / open', 'Account Executive / London, United Kingdom / open', 'Account Executive / 2 Locations, United Kingdom / open']);
await read(wants('London'));
assert.equal(stand().every((one) => one.endsWith('open')), true, 'a town is no country: nothing is closed by it');
anew('workday:omega/wd1/Careers');
workday(uk, ['Ireland', 'United Kingdom']);
assert.equal((await read(wants('London'))).found, 1, 'London is found without a filter for it');
uk.splice(1);
for (let n = 0; n < 5; n++) { clock += 40 * 86400000; await read(); }
await settle(P.retention(env));
assert.deepEqual(stand(), ['Account Executive / Dublin, Ireland / open', 'Account Executive / London, United Kingdom / dropped'], 'nobody asked for the job in London any more, so its days are over; the one in Dublin was seen again');
// Offices whose names say nothing: the advert decides.
anew('workday:omega/wd1/Careers');
workday([wdJob('D1', 'Analyst', 'Dublin'), wdJob('H1', 'Nurse', 'Remote'), wdJob('H2', 'Baker', 'Remote')], ['Dublin', 'Remote'], { field: 'locations', name: 'Locations', where: { D1: 'Ireland', H1: 'United States of America', H2: 'Ireland' } });
await read();
assert.deepEqual(stand(), ['Analyst / Dublin, Ireland / open', 'Baker / Remote, Ireland / open']);

// ---------- Which countries are kept, and what the search filters by ----------
sql.exec("DELETE FROM automation_state WHERE key = 'scrape-studio:keep'");
const facts = (id) => { const { country, way, terms, first_on: first, posted_on: posted, reposted_on: again, fresh_on: fresh } = row('SELECT * FROM job_finds WHERE studio_id = ?', id); return { country, way, terms, first, posted, again, fresh }; };
const post = (id, title, location, more = {}) => ({ id, text: title, hostedUrl: 'https://jobs.lever.co/omicron/' + id, categories: { location, ...more.categories }, createdAt: Date.parse(more.posted || '2027-10-01'), descriptionPlain: more.text || 'Sums.', ...(more.way ? { workplaceType: more.way } : {}) });
const today = () => new Date(clock).toISOString().slice(0, 10), ago = (n) => new Date(clock - n * 86400000).toISOString().slice(0, 10);
clock = Date.parse('2027-10-08T09:00:00Z');
let posts = [post('a', 'Accountant', 'London, UK', { categories: { commitment: 'Full Time' } }), post('b', 'Baker', 'Berlin'), post('c', 'Cook', 'Remote, Worldwide', { way: 'remote' }), post('d', 'Driver', 'Dublin / London', { text: 'This is a hybrid role.', categories: { commitment: 'Fixed term contract' } }),
  post('e', 'Editor', 'Remote - EMEA', { way: 'remote' }), post('f', 'Farmer', 'Remote', { way: 'remote' })];
const omicron = () => { anew('lever:omicron'); site(list('omicron'), () => reply(posts)); };
omicron();
await read();
assert.deepEqual(rows('SELECT studio_id, country, way, terms FROM job_finds ORDER BY studio_id').map((one) => Object.values(one).join('|')), ['lever:omicron:a|GB||full', 'lever:omicron:c|WW|remote|', 'lever:omicron:d|GB IE|hybrid|contract', 'lever:omicron:e|EU|remote|'],
  'Ireland, the United Kingdom and from home in Europe or the world, each fact in a column of its own. Berlin and a "Remote" that does not say where are not kept');
// A country more, and one taken off: its jobs go with the next reading, and those that are in another kept country too stay.
countries('IE', 'GB', 'DE');
await read();
assert.equal(row("SELECT country FROM job_finds WHERE studio_id = 'lever:omicron:b'").country, 'DE');
setting({ keep: ['IE'], off: ['GB', 'DE'], offAt: new Date(clock + 1000).toISOString() });
await read();
assert.deepEqual(rows("SELECT studio_id AS id, status, closed_reason AS why FROM job_finds WHERE status <> 'open' ORDER BY studio_id").map((one) => one.id + ' ' + one.status + ' ' + one.why),
  ['lever:omicron:a dropped It is not in the countries that are read.', 'lever:omicron:b dropped It is not in the countries that are read.']);
await read(wants('Berlin').ask ? { kind: 'search', ask: { titles: ['Baker'], places: ['Berlin'], most: 10 } } : {});
assert.equal(row("SELECT status FROM job_finds WHERE studio_id = 'lever:omicron:b'").status, 'open', 'a search abroad brings what it asks for all the same');
setting({ days: 0 }); // from here on adverts of any age, until "What is left out"

// Posted again. The employer has to say so: a later day on the same advert, or a new advert for the same job after the last one had gone.
omicron();
posts = [post('a', 'Accountant', 'Dublin', { posted: '2027-08-01' }), post('b', 'Baker', 'Cork', { posted: '2027-08-01' }), post('c', 'Cook', 'Galway', { posted: '2027-08-01' }), post('c2', 'Cook', 'Galway', { posted: '2027-08-02' }), post('d', 'Driver', 'Naas', { posted: '2027-10-01' })];
await read();
assert.deepEqual(facts('lever:omicron:a'), { country: 'IE', way: '', terms: '', first: '2027-08-01', posted: '2027-08-01', again: null, fresh: '2027-08-01' });
posts[0].createdAt = Date.parse(ago(1));                                     // the same advert, posted again yesterday
posts[1] = post('b2', 'Baker', 'Cork', { posted: ago(2) });                  // a new advert for the same job
posts[2] = post('c3', 'Cook', 'Galway', { posted: ago(2) });                 // one of two: nobody can say that it is the same job
posts[4].createdAt = Date.parse('2027-10-03');                               // two days are a correction
await read();
assert.deepEqual(facts('lever:omicron:a'), { country: 'IE', way: '', terms: '', first: '2027-08-01', posted: ago(1), again: ago(1), fresh: ago(1) });
assert.deepEqual(facts('lever:omicron:b2'), { country: 'IE', way: '', terms: '', first: '2027-08-01', posted: ago(2), again: ago(2), fresh: ago(2) });
assert.equal(facts('lever:omicron:c3').again, null);
assert.deepEqual([facts('lever:omicron:d').again, facts('lever:omicron:d').first], [null, '2027-10-01']);
await read();
assert.deepEqual([facts('lever:omicron:a').again, facts('lever:omicron:a').first], [ago(1), '2027-08-01'], 'it stays with the next reading');
// Workday says only "30+ days ago", which moves every day: that is no news. "Posted 2 days ago" on a job from last month is, and its advert is read again.
anew('workday:omega/wd1/Careers');
const old = [wdJob('W1', 'Welder', 'Ireland', 'Dublin'), wdJob('W2', 'Writer', 'Ireland', 'Dublin')];
old.forEach((one) => { one.postedOn = 'Posted 30+ Days Ago'; });
workday(old, ['Ireland']);
await read();
sql.exec("UPDATE job_finds SET posted_on = '2027-08-15', first_on = '2027-08-15', fresh_on = '2027-08-15'");
clock += 20 * 86400000;
await read();
assert.deepEqual(rows('SELECT posted_on, reposted_on FROM job_finds').map((one) => Object.values(one).join('|')), ['2027-08-15|', '2027-08-15|']);
old[0].postedOn = 'Posted 2 Days Ago';
await read();
assert.deepEqual([facts('workday:omega/wd1/Careers:W1').again, facts('workday:omega/wd1/Careers:W2').again], [ago(2), null]);
// A list that never says a day: the job keeps the day it came with.
anew('rippling:pi');
const ripple = (name) => site('api.rippling.com/platform/api/ats/v1/board/pi/jobs', [{ uuid: 'r1', name, url: 'https://ats.rippling.com/pi/jobs/r1', workLocation: { label: 'Dublin, Ireland' } }]);
ripple('Rigger');
await read();
const came = today();
clock += 5 * 86400000;
ripple('Rigger II');
await read();
assert.deepEqual([stand(), facts('rippling:pi:r1').fresh, facts('rippling:pi:r1').posted], [['Rigger II / Dublin, Ireland / open'], came, null]);

// The database takes only so many new jobs a day: the others wait, nothing is lost, and what is here already is still looked at.
omicron();
posts = [post('a', 'Accountant', 'Dublin'), post('b', 'Baker', 'Cork'), post('c', 'Cook', 'Galway')];
kept.set('came', { day: today(), n: 7998 });
done = await read();
assert.equal(opened(), 2);
assert.match(done.message, /1 new job waits for tomorrow: the database takes 8,000 new ones a day/);
clock += 86400000;
await read();
assert.equal(opened(), 3);

// Jobs that were here before a rule: worked out once, in steps, and that is no news about them. What their advert said stays.
sql.exec("UPDATE job_finds SET country = NULL, terms = NULL, first_on = NULL, way = NULL, level = NULL; UPDATE job_finds SET way = 'hybrid', title = 'Senior Accountant' WHERE studio_id = 'lever:omicron:a'; UPDATE job_finds SET place = 'Remote, Germany', type = 'contract' WHERE studio_id = 'lever:omicron:b'");
sql.exec("DELETE FROM automation_state WHERE key = 'scrape-studio:rules'");
sql.exec("UPDATE job_finds SET place = '2 Locations' WHERE studio_id = 'lever:omicron:c'"); // it was kept because it is in Ireland, so there it is
const stamp = rows('SELECT id, updated_at FROM job_finds ORDER BY id');
await P.tick(env);
await works();
assert.deepEqual(rows('SELECT country, way, terms, level, first_on, mode, type FROM job_finds ORDER BY studio_id').map((one) => Object.values(one).join('|')), ['IE|hybrid||senior|2027-10-01||', 'DE|remote|contract||2027-10-01||', 'IE||||2027-10-01||']);
assert.deepEqual(rows('SELECT id, updated_at FROM job_finds ORDER BY id'), stamp);
const before = woken;
await P.tick(env);
assert.equal(woken, before, 'and then nobody wakes it for that again');

// No statement for a board goes through all open jobs: with every employer that would be more than the plan allows a day. Only how many there are in all is
// counted, once for each request.
const said = new Set();
broken = (query) => { said.add(query); return false; };
workday([wdJob('D1', 'Analyst', 'Dublin')], ['Dublin'], { field: 'locations', name: 'Locations', where: { D1: 'Ireland' } });
await read();
broken = null;
const through = [...said].filter((query) => /job_finds/.test(query)).filter((query) => sql.prepare('EXPLAIN QUERY PLAN ' + query).all(...Array(query.split('?').length - 1).fill('[]')).some((one) => /job_finds_status_idx|SCAN (?:job_finds|j)\b/.test(one.detail)));
assert.ok([...said].filter((query) => /job_finds/.test(query)).length >= 4);
assert.deepEqual(through, ["SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open'"]);
// A Scrape Studio outside that has the same name and sends its whole list takes nothing away from this one.
assert.equal(rows("SELECT DISTINCT sent_by FROM job_finds")[0].sent_by, 'Scrape Studio inside');

// ---------- What is left out ----------
// The rules the team starts with: 60 days old at the most, no entry that is no job, none that is over, none that is there twice.
sql.exec("DELETE FROM automation_state WHERE key = 'scrape-studio:keep'; DELETE FROM job_finds; UPDATE scrape_requests SET state = 'done' WHERE state IN ('waiting', 'taken')");
const why = (id) => { const one = row('SELECT status, closed_reason AS said FROM job_finds WHERE studio_id = ?', id); return one && one.status + (one.said ? ': ' + one.said : ''); };
omicron();
posts = [post('n', 'Nurse', 'Dublin', { posted: ago(50) }), post('o', 'Optician', 'Dublin', { posted: ago(61) }), post('p', 'General Application', 'Dublin', { posted: ago(3) }), post('p2', 'Register your interest', 'Dublin', { posted: ago(3) }),
  post('t1', 'Teacher', 'Cork', { posted: ago(5), text: 'You teach.' }), post('t2', 'Teacher', 'Cork', { posted: ago(4), text: 'You teach.' }), post('u1', 'Usher', 'Cork', { posted: ago(5), text: 'In the evening.' }), post('u2', 'Usher', 'Cork', { posted: ago(4), text: 'In the morning.' })];
done = await read();
assert.deepEqual(rows('SELECT studio_id FROM job_finds ORDER BY 1').map((one) => one.studio_id.split(':')[2]), ['n', 't2', 'u1', 'u2'], 'two jobs of one name are two; the same advert twice is one, the newest');
assert.match(done.message, /1 employer read, 4 open jobs, 0 closed\. Left out: 1 older than 60 days, 2 no job, 1 there twice\.$/);
done = await read();
assert.deepEqual([done.found, opened()], [0, 4], 'the next reading keeps the same ones');
// Its days run on: too old at the next reading. One that stands on the list of a customer stays as long as the employer shows it.
sql.exec("INSERT INTO candidates (id, email, created_at) VALUES ('c1', 'c1@example.com', 'now'); INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) SELECT 'm1', 'c1', company, title, place, url, '', 'now' FROM job_finds WHERE studio_id = 'lever:omicron:u1'");
clock += 57 * 86400000;
done = await read();
assert.deepEqual(['n', 't2', 'u1', 'u2'].map((one) => why('lever:omicron:' + one)), ['dropped: It was posted too long ago.', 'dropped: It was posted too long ago.', 'open', 'dropped: It was posted too long ago.']);
assert.match(done.message, /1 open job, 0 closed\. Left out: 5 older than 60 days, 2 no job/);
await settle(P.retention(env));
assert.equal(why('lever:omicron:u1'), 'open', 'and the nightly clearing leaves it too');
posts.shift(); posts = posts.filter((one) => one.id !== 'u1');
await read();
assert.equal(why('lever:omicron:u1'), 'closed: It is not on the employer’s own list any more.');
// Older ones are kept when the team says so, and newer ones only as well.
setting({ days: 90 });
await read();
assert.deepEqual(rows("SELECT studio_id FROM job_finds WHERE status = 'open' ORDER BY 1").map((one) => one.studio_id.split(':')[2]), ['t2', 'u2']);
setting({ days: 7 });
posts.push(post('v', 'Valet', 'Cork', { posted: ago(2) }));
await read();
assert.deepEqual(rows("SELECT studio_id FROM job_finds WHERE status = 'open' ORDER BY 1").map((one) => one.studio_id.split(':')[2]), ['v']);
// Its last day has passed.
setting({});
anew('recruitee:rho');
const offers = (...list) => site('rho.recruitee.com/api/feeds/offers.xml', `<?xml version="1.0"?><offers>${list.map(([id, title, until]) => `<offer><id>${id}</id><title>${title}</title><careers_url>https://rho.recruitee.com/o/${id}</careers_url><city>Dublin</city><country>Ireland</country><published_at>${ago(9)}</published_at><close_at>${until}</close_at><description>Work.</description></offer>`).join('')}</offers>`);
offers(['1', 'Roofer', ago(-3)], ['2', 'Rigger', ago(1)], ['3', 'Runner', '']);
done = await read();
assert.deepEqual([stand(), row("SELECT valid_until AS until FROM job_finds WHERE studio_id = 'recruitee:rho:1'").until], [['Roofer / Dublin, Ireland / open', 'Runner / Dublin, Ireland / open'], ago(-3)]);
assert.match(done.message, /Left out: 1 over\.$/);
clock += 4 * 86400000;
await read();
assert.equal(why('recruitee:rho:1'), 'dropped: Its last day to apply has passed.');

// Adverts that are opened one by one, because the list does not say it all. One that was left out for what it says is opened once and then never again,
// until the list says that it was posted again or the team wants something else.
anew('workday:omega/wd1/Careers');
const wdAsked = () => asked.filter((one) => one.key.startsWith(wd + '/job/')).map((one) => one.key.split('_').at(-1)).sort();
const wdSays = (one, more) => site(wd + one.externalPath, { jobPostingInfo: { title: one.title, location: 'Dublin', country: { descriptor: 'Ireland' }, startDate: ago(5), jobDescription: '<p>Work.</p>', ...more } });
const welders = [wdJob('A1', 'Welder', 'Ireland', 'Dublin'), wdJob('A2', 'Writer', 'Ireland', 'Dublin'), wdJob('A3', 'Weaver', 'Ireland', 'Dublin'), wdJob('A4', 'Waiter', 'Ireland', 'Dublin')];
welders.forEach((one) => { one.postedOn = 'Posted 30+ Days Ago'; });
workday(welders, ['Ireland']);
wdSays(welders[0], { startDate: ago(40), jobDescription: '<p>You speak German and French. The salary is €40,000 to €50,000 a year.</p>' });
wdSays(welders[1], { startDate: ago(200) });
wdSays(welders[2], { startDate: ago(40), endDate: ago(1) });
wdSays(welders[3], { startDate: ago(40) });
done = await read();
assert.deepEqual([stand('title'), wdAsked()], [['Waiter / Dublin, Ireland / open', 'Welder / Dublin, Ireland / open'], ['A1', 'A2', 'A3', 'A4']]);
assert.match(done.message, /1 employer read, .*Left out: 1 older than 60 days, 1 over\.$/);
assert.equal(about('workday:omega/wd1/Careers').jobs, 2, 'the number of its jobs is counted after the last advert');
assert.deepEqual(Object.values(row("SELECT speaks, speaks_plus, pay, pay_low, pay_high, pay_money, pay_per, posted_on FROM job_finds WHERE title = 'Welder'")), ['de fr', '', null, 40000, 50000, 'EUR', 'year', ago(40)], 'the languages and the pay are read in its text');
asked = [];
done = await read();
assert.deepEqual([wdAsked(), done.found], [[], 0], 'none is opened again');
assert.match(done.message, /Left out: 1 older than 60 days, 1 over\.$/);
setting({ days: 0 });
await read();
assert.deepEqual([wdAsked(), opened()], [['A2'], 3], 'the team wants older adverts too');
setting({});
await read();
assert.deepEqual([why('workday:omega/wd1/Careers:A2'), wdAsked()], ['dropped: It was posted too long ago.', ['A2']], 'and not any more');
welders[1].postedOn = 'Posted 2 Days Ago';
await read();
assert.deepEqual([why('workday:omega/wd1/Careers:A2'), facts('workday:omega/wd1/Careers:A2').again, wdAsked()], ['open', ago(2), ['A2', 'A2']], 'posted again');
// What was read before there were rules for languages is opened once more.
asked = [];
sql.exec("UPDATE job_finds SET speaks_plus = NULL WHERE title = 'Welder'");
await read();
await read();
assert.deepEqual([wdAsked(), row("SELECT speaks FROM job_finds WHERE title = 'Welder'").speaks], [['A1'], 'de fr']);
// Greenhouse: its list has no texts. Two adverts of one name are compared by them, once.
anew('greenhouse:sigma');
const sigma = [1, 2, 3].map((n) => ({ ...ghJob(n, n === 3 ? 'Singer' : 'Sailor', 'Cork'), absolute_url: 'https://boards.greenhouse.io/sigma/jobs/' + n, first_published: ago(n) + 'T09:00:00Z', company_name: 'Sigma' })), song = (one) => ({ ...one, content: '&lt;p&gt;At sea.&lt;/p&gt;' });
site(gh('sigma'), () => reply({ jobs: sigma }));
site(gh('sigma') + '?content=true', () => reply({ jobs: sigma.map(song) }));
for (const one of sigma) site(gh('sigma') + '/' + one.id, song(one));
done = await read();
assert.deepEqual([rows('SELECT studio_id AS id FROM job_finds ORDER BY 1').map((one) => one.id), asked.filter((one) => one.key.includes('content=true')).length], [['greenhouse:sigma:1', 'greenhouse:sigma:3'], 1]);
assert.match(done.message, /Left out: 1 there twice\.$/);
asked = [];
done = await read();
assert.deepEqual([asked.filter((one) => one.key.startsWith(gh('sigma'))).length, done.found, opened()], [1, 0, 2], 'only its list is read again');
sigma.shift(); // the one that stayed is taken down, so the other is the job now
await read();
assert.deepEqual([why('greenhouse:sigma:1'), why('greenhouse:sigma:2')], ['closed: It is not on the employer’s own list any more.', 'open']);
// All texts in one answer are too long: the adverts are opened one by one, the newest first, and the next reading brings the others.
anew('greenhouse:sigma');
const singers = Array.from({ length: 170 }, (_, n) => ({ ...ghJob(1000 + n, 'Singer ' + n, 'Cork'), absolute_url: 'https://boards.greenhouse.io/sigma/jobs/' + (1000 + n), first_published: ago(1 + Math.floor(n / 20)) + 'T09:00:00Z', company_name: 'Sigma' }));
site(gh('sigma'), () => reply({ jobs: singers }));
site(gh('sigma') + '?content=true', () => reply('[' + ' '.repeat(25 * 1048576)));
for (const one of singers) site(gh('sigma') + '/' + one.id, () => reply(song(one)));
done = await read();
assert.deepEqual([done.state, done.found, opened(), about('greenhouse:sigma').problem], ['done', 150, 150, null], done.message);
assert.match(done.message, /20 new jobs come with the next readings: 150 long adverts of one employer at a time\./);
assert.deepEqual([0, 149, 150, 169].map((n) => row("SELECT COUNT(*) AS n FROM job_finds WHERE studio_id = ? AND speaks_plus IS NOT NULL", 'greenhouse:sigma:' + (1000 + n)).n), [1, 1, 0, 0], 'the newest, and each with what its advert says');
done = await read();
assert.deepEqual([done.found, opened()], [20, 170], done.message);
assert.doesNotMatch(done.message, /next reading/);

// A list that is suddenly far shorter is not believed the first time. The second time it is, and so is one that is only a little shorter.
anew('lever:tau');
const tau = (n) => site(list('tau'), lever('tau', ...Array.from({ length: n }, (_, at) => 't' + at)).map((one, at) => ({ ...one, text: 'Role ' + at, createdAt: Date.parse(ago(5)) })));
tau(10);
await read();
tau(4);
done = await read();
assert.deepEqual([opened(), about('lever:tau').jobs, about('lever:tau').problem], [10, 10, 'Its list was far shorter than before. It is looked at once more before 6 jobs are closed.']);
hoursLater();
await read();
assert.deepEqual([opened(), about('lever:tau').jobs, about('lever:tau').problem], [4, 4, null]);
tau(3);
await read();
assert.equal(opened(), 3);

// No more than there is room for in all: the newest come first, and the message says what to do.
anew('lever:tau');
sql.exec("INSERT INTO job_finds (link, studio_id, title, company, url, found_on, status, received_at, updated_at, sent_by, title_words, more_words, fresh_on) WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 14998) SELECT 'https://x.example/' || i, 'x:x:' || i, 'Filler', 'Filler', 'https://x.example/' || i, 'X', 'open', 'now', 'now', 'x', ' filler ', ' ', '" + ago(1) + "' FROM n");
tau(3);
done = await read();
assert.equal(opened(), 15000);
assert.match(done.message, /1 new job has no room: 15,000 are the most\. Take a country off, or keep newer adverts only\./);
sql.exec("DELETE FROM job_finds WHERE company = 'Filler'");
await read();
assert.equal(opened(), 3);

// The proof at the end of a reading: what was on the lists and is not stored is seen, told and read again.
anew('lever:tau', 'lever:beta');
tau(3);
site(list('beta'), lever('beta', 'b1').map((one) => ({ ...one, createdAt: Date.parse(ago(5)) })));
broken = (query) => { if (/^UPDATE scrape_sources SET tried_at = NULL/.test(query)) sql.exec("DELETE FROM job_finds WHERE studio_id = 'lever:tau:t1'"); return false; };
await quiet(async () => { done = await read(); });
broken = null;
assert.match(done.message, /1 employer is read again next time: not all of their jobs were stored\.$/);
assert.deepEqual([about('lever:tau').tried_at, about('lever:beta').tried_at === null], [null, false]);
done = await read();
assert.deepEqual([opened(), /read again/.test(done.message)], [4, false]);

// Jobs from before these rules are cleaned where they are, and what is not kept any more goes. No employer is read for that.
anew();
const older = (id, more) => { const all = { link: 'x.example/' + id, studio_id: 'lever:omicron:' + id, title: 'Clerk', company: 'Omicron', url: 'https://jobs.lever.co/omicron/' + id, found_on: 'Lever', status: 'open', received_at: 'now', updated_at: 'then', sent_by: 'x', title_words: ' clerk ', more_words: ' ', fresh_on: ago(9), posted_on: ago(9), place: 'Dublin, Ireland', ...more };
  sql.prepare(`INSERT INTO job_finds (${Object.keys(all)}) VALUES (${Object.keys(all).fill('?')})`).run(...Object.values(all)); };
older('1', { title: '🚀 Clerk &amp; Typist –', place: 'Ireland - Dublin', department: '4119 Product Support', type: 'Full-time', mode: 'remote', pay: '€35,000 - €45,000 per annum', needs_language: 'de fr', written_in: 'en' });
older('2', { title: 'Talent Community' });
older('3', { posted_on: ago(70), fresh_on: ago(70) });
older('4', { posted_on: ago(70), fresh_on: ago(2), reposted_on: ago(2), written_in: 'en' });
older('5', { valid_until: ago(1) });
older('6', { title: 'Clerk (German speaking)', pay: 'Competitive' });
older('7', { posted_on: ago(70), fresh_on: ago(70), url: 'https://jobs.lever.co/omicron/u1' }); // on the list of a customer
sql.exec("DELETE FROM automation_state WHERE key = 'scrape-studio:rules'; UPDATE matches SET closed_at = NULL");
asked = [];
await P.tick(env);
await works();
assert.equal(asked.length, 0);
assert.deepEqual(Object.values(row("SELECT title, place, department, country, way, terms, mode, type, speaks, pay, pay_low, pay_high, pay_money, pay_per, updated_at, title_words, more_words FROM job_finds WHERE studio_id = 'lever:omicron:1'")),
  ['Clerk & Typist', 'Dublin, Ireland', 'Product Support', 'IE', 'remote', 'full', null, null, 'de/fr', null, 35000, 45000, 'EUR', 'year', 'then', ' clerk & typist ', ' omicron product support dublin ireland ']);
assert.deepEqual(['2', '3', '4', '5', '6', '7'].map((id) => why('lever:omicron:' + id)), ['dropped: It is no job, only a place to leave a CV.', 'dropped: It was posted too long ago.', 'open', 'dropped: Its last day to apply has passed.', 'open', 'open']);
assert.deepEqual(rows("SELECT speaks, pay FROM job_finds WHERE studio_id IN ('lever:omicron:4', 'lever:omicron:6') ORDER BY studio_id").map((one) => Object.values(one)), [['', null], ['de', null]]);

// ---------- What must not go wrong ----------
// Each of these went wrong once. The first Monday is 10 January 2028.
sql.exec("UPDATE scrape_requests SET state = 'done' WHERE state IN ('waiting', 'taken')");
const goOn = (time) => { assert.ok(Date.parse(time) >= clock, 'the clock only goes on: ' + new Date(clock).toISOString()); clock = Date.parse(time) - 60000; }, readAt = async (time, data) => { goOn(time); return read(data); }, night = async (day) => { goOn(day + 'T03:16:00Z'); await settle(P.retention(env)); };
const role = (id, match, more = {}) => { const all = { id: match, candidate_id: 'c1', location: 'Dublin', notes: '', created_at: 'now', decision: 'approved', ...more }; sql.prepare(`INSERT INTO matches (company, role, url, ${Object.keys(all)}) SELECT company, title, url, ${Object.keys(all).fill('?')} FROM job_finds WHERE studio_id = ?`).run(...Object.values(all), id); };
const linkOf = (id) => row('SELECT url FROM job_finds WHERE studio_id = ?', id)?.url;
const says = async (jobUrl) => (await P.closedMark(async (query, ...params) => (await DB.prepare(query).bind(...params).all()).results, [{ matchId: 'm', jobUrl }])).get('m')?.slice(0, 10);

// A job is a role of a customer and its employer takes it down. The role says so, and the employer's website is known, for 60 days. Every other job goes
// after its 7 days, open or closed.
anew('lever:tau');
sql.exec("UPDATE scrape_sources SET site = 'tau.example'");
const taus = (...ids) => site(list('tau'), lever('tau', ...ids).map((one) => ({ ...one, text: 'Role ' + one.id, createdAt: Date.parse(ago(5)) })));
taus('t0', 't1', 't2', 't3', 't4');
await readAt('2028-01-10T06:30:00Z');
role('lever:tau:t1', 'taken-down'); role('lever:tau:t2', 'given-up', { withdrawn_at: 'now' });
const takenDown = linkOf('lever:tau:t1');
taus('t0', 't3', 't4');
await readAt('2028-01-11T06:30:00Z');
assert.deepEqual(['t1', 't2', 't3'].map((one) => why('lever:tau:' + one).split(':')[0]), ['closed', 'closed', 'open']);
await night('2028-01-19');
assert.deepEqual(rows('SELECT studio_id AS id, status, company_site AS site FROM job_finds WHERE id < (SELECT MAX(id) FROM job_finds)').map((one) => Object.values(one).join(' ')), ['lever:tau:t1 closed tau.example'], 'only the job that is a role of a customer is still there');
assert.equal(await says(takenDown), '2028-01-11');
await night('2028-03-10');
assert.equal(await says(takenDown), '2028-01-11', 'still there on the 59th day');
await night('2028-03-11');
assert.equal(await says(takenDown), undefined, 'and never longer than 60 days');

// Two requests read the same employer within a second: every employer, and a search abroad. That is one look, and what one look says is not believed yet.
// Only a look six hours later decides, about a list that is empty, one that is not there and one that is far shorter, also where an employer has few jobs.
const morning = () => { clock = (Math.floor(clock / 86400000) + 1) * 86400000 + 6.5 * 3600000 - 60000; }; // the next day, 06:30 with read()
for (const [what, breaks, left] of [['empty', () => taus(), 0], ['not there', () => site(list('tau'), () => reply('', 404)), 0], ['far shorter', () => taus('t0'), 1]]) {
  anew('lever:tau');
  taus('t0', 't1', 't2', 't3', 't4');
  morning();
  await read();
  breaks();
  morning();
  await ask({ kind: 'search', ask: { titles: ['Baker'], places: ['Berlin'], most: 10 } });
  await read();
  for (let n = 0; n < 5; n++) await read();
  assert.deepEqual([opened(), about('lever:tau').state], [5, 'on'], 'a list that is ' + what + ' for some minutes closes nothing');
  clock += 5.8 * 3600000;
  await read();
  assert.equal(opened(), 5, 'nor for less than six hours');
  clock += 0.2 * 3600000;
  await read();
  assert.equal(opened(), left, 'then it is true: ' + what);
}

// Jobs from before it was written down when an employer last showed them. The rework takes the last reading of that employer for it, so the first clearing
// after the release deletes none that is still on a list, and none stays whose employer has not been read for longer than the days that are kept.
anew('lever:omicron', 'lever:sigma');
const longAgo = ago(10) + 'T06:30:00.000Z';
older('kept', { received_at: longAgo, checked_at: longAgo });
older('lost', { studio_id: 'lever:sigma:lost', received_at: longAgo, checked_at: longAgo });
older('last', { received_at: new Date().toISOString() }); // the newest row of all is never deleted
sql.prepare("UPDATE scrape_sources SET read_at = CASE board WHEN 'lever:omicron' THEN ? ELSE ? END").run(ago(1) + 'T06:30:00.000Z', ago(9) + 'T06:30:00.000Z');
sql.exec("DELETE FROM automation_state WHERE key = 'scrape-studio:rules'");
await P.tick(env);
await works();
await night(ago(-1));
assert.deepEqual(rows('SELECT link FROM job_finds ORDER BY id').map((one) => one.link), ['x.example/kept', 'x.example/last'], 'the first clearing after the release');

// Two countries, and an employer whose site has a filter for its offices but none for the country: a job that leaves this list is closed too.
anew('workday:omega/wd1/Careers');
countries('IE', 'GB');
const offices = (...jobs) => workday(jobs, ['Dublin', 'Cork', 'London', 'Paris'], { field: 'locations', name: 'Locations', where: { W1: 'Ireland', W2: 'United Kingdom', W3: 'Ireland' } }), staying = [wdJob('W1', 'Accountant', 'Dublin', 'Dublin'), wdJob('W2', 'Payroll Specialist', 'London', 'London')];
offices(...staying, wdJob('W3', 'Welder', 'Cork', 'Cork'));
morning();
await read();
assert.equal(opened(), 3);
offices(...staying);
morning();
await read();
assert.deepEqual(['W1', 'W2', 'W3'].map((id) => why('workday:omega/wd1/Careers:' + id).split(':')[0]), ['open', 'open', 'closed'], 'offices of two countries');

// The team wants another country, or older adverts, on a day when every employer was read already. A search does not say then that they were read a short time
// ago: they are read again, because what is wanted now was left out this morning. Wanting less asks for nothing.
anew('lever:omicron');
setting({ days: 14 });
const keeps = (data) => call('/api/staff/scrape-keep', { method: 'POST', data }), looks = async (...places) => (await read({ kind: 'search', ask: { titles: ['Sales Manager'], places } })).found;
site(list('omicron'), [post('k1', 'Sales Manager', 'Dublin', { posted: ago(5) }), post('k2', 'Sales Manager', 'Berlin, Germany', { posted: ago(5) }), post('k3', 'Sales Manager', 'Cork', { posted: ago(30) })]);
morning();
await read();
assert.equal(opened(), 1);
await keeps({ countries: ['IE', 'GB', 'DE'] });
assert.equal(await looks('Berlin'), 1, 'a country that was added');
await keeps({ days: 60 });
assert.equal(await looks('Cork'), 1, 'older adverts');
asked = [];
await keeps({ countries: ['IE', 'GB'], days: 30, store: 14 });
await looks('Dublin');
assert.equal(asked.length, 0, 'less is wanted: nothing is read for that');
// They may change it while a reading is at work. The employers that are left are read with what stands now.
anew('lever:omicron', 'lever:sigma');
countries('IE', 'GB');
const towns = ['Dublin', 'London', 'Berlin, Germany'].map((town, n) => ['m' + n, 'Sales Manager', town]), inTowns = () => towns.map((one) => post(...one, { posted: ago(5) }));
site(list('omicron'), () => { countries('IE', 'DE'); return reply(inTowns()); });
site(list('sigma'), () => reply(inTowns().map((one) => ({ ...one, hostedUrl: one.hostedUrl.replace('omicron', 'sigma') }))));
await read();
assert.deepEqual(rows("SELECT place FROM job_finds WHERE studio_id LIKE 'lever:sigma:%' ORDER BY id").map((one) => one.place), ['Dublin', 'Berlin, Germany'], 'the setting was changed while the first of two employers was read');

// The advert of a role of a customer is opened once more, because the rules are new, and its last day has passed. As long as it is on the list of its employer
// it stays, so that the role hears when it is taken down. It is opened once, and its neighbour, which is on nobody's list, goes.
anew('workday:omega/wd1/Careers');
countries('IE');
const lastDay = ['Welder', 'Waiter'].map((title, n) => wdJob('L' + (n + 1), title, 'Ireland', 'Dublin'));
workday(lastDay, ['Ireland']);
for (const one of lastDay) wdSays(one, { endDate: ago(-3) });
morning();
await read();
role('workday:omega/wd1/Careers:L1', 'still-shown');
sql.exec('UPDATE job_finds SET speaks_plus = NULL, valid_until = NULL');
clock += 5 * 86400000;
asked = [];
for (let n = 0; n < 3; n++) { morning(); done = await read(); }
assert.deepEqual(['L1', 'L2'].map((id) => why('workday:omega/wd1/Careers:' + id)), ['open', 'dropped: Its last day to apply has passed.']);
assert.deepEqual(wdAsked(), ['L1', 'L2'], 'each is opened once');
const shown = linkOf('workday:omega/wd1/Careers:L1');
workday([lastDay[1]], ['Ireland']);
morning();
await read();
assert.equal(await says(shown), today(), 'and then the role says so');

// Two adverts were the same, so one was left out. Then their employer gives the other one a new title: now they are two.
anew('greenhouse:sigma');
const twins = [1, 2].map((n) => song({ ...ghJob(n, 'Sailor', 'Cork'), absolute_url: 'https://boards.greenhouse.io/sigma/jobs/' + n, first_published: ago(5) + 'T09:00:00Z', company_name: 'Sigma' }));
site(gh('sigma'), () => reply({ jobs: twins.map(({ content, ...one }) => one) }));
site(gh('sigma') + '?content=true', () => reply({ jobs: twins }));
twins.forEach((one, at) => site(gh('sigma') + '/' + one.id, () => reply(twins[at])));
morning();
await read();
assert.deepEqual(stand(), ['Sailor / Cork / open'], 'the same advert twice');
twins[1] = { ...twins[1], title: 'Second Mate' };
morning();
await read();
assert.deepEqual(stand(), ['Sailor / Cork / open', 'Second Mate / Cork / open'], 'they are not the same any more');

// One job is one row, whatever its employer changes. Many systems write the title into the address, so a new title is a new address with the same number.
anew('teamtailor:rosa');
const since = new Date(clock - 5 * 86400000).toUTCString(), slug = (title) => title.toLowerCase().replace(/ /g, '-');
const feed = (...jobs) => site('rosa.teamtailor.com/jobs.rss', `<rss><channel>${jobs.map(([id, title]) => `<item><title>${title}</title><link>https://rosa.teamtailor.com/jobs/${id}-${slug(title)}</link><pubDate>${since}</pubDate><description>&lt;p&gt;${title}&lt;/p&gt;</description>
  <tt:locations><tt:location><tt:city>Dublin</tt:city><tt:country>Ireland</tt:country></tt:location></tt:locations></item>`).join('')}</channel></rss>`);
const jobsNow = () => rows('SELECT id, studio_id AS number, title, url, apply_url AS apply, status FROM job_finds ORDER BY id').map((one) => Object.values(one).join(' ').replaceAll('teamtailor:rosa:', '').replaceAll('https://rosa.teamtailor.com/jobs/', '')), next = async () => { morning(); await read(); return jobsNow(); };
feed(['91', 'Nurse'], ['92', 'Porter'], ['93', 'Cook']);
assert.deepEqual(await next(), ['1 91 Nurse 91-nurse  open', '2 92 Porter 92-porter  open', '3 93 Cook 93-cook  open']);
sql.exec("INSERT INTO job_fits (candidate_id, job_id, state, score, changed_by, created_at, updated_at) VALUES ('c1', 1, 'skipped', 70, 'owner', 'now', 'now')");
role('teamtailor:rosa:92', 'renamed');
role('teamtailor:rosa:93', 'refused', { decision: 'declined' });
feed(['91', 'Night Nurse'], ['92', 'Head Porter'], ['93', 'Pastry Cook']);
const renamed = ['1 91 Night Nurse 91-night-nurse  open', '2 92 Head Porter 92-porter 92-head-porter open', '3 93 Pastry Cook 93-cook 93-pastry-cook open'];
assert.deepEqual(await next(), renamed, 'the row moves to the new address. One that is a role of a customer, or was one and was declined, keeps the address the role has');
assert.deepEqual(await next(), renamed, 'and so it stays');
assert.equal(row('SELECT state FROM job_fits WHERE job_id = 1')?.state, 'skipped', 'what the team decided about it stays');
feed(['91', 'Night Nurse'], ['93', 'Pastry Cook']);
await next();
assert.deepEqual([await says('https://rosa.teamtailor.com/jobs/92-porter'), opened()], [today(), 2], 'and the role hears when the job is taken down');
// Such a job came in twice before, at each of its addresses. Now one of its rows goes: never the one of a customer, else the one that is not at the address of
// the list. A row at that address that is closed is opened again.
anew('teamtailor:rosa');
for (const [number, title, status = 'open'] of [['91', 'Nurse'], ['91', 'Night Nurse'], ['92', 'Porter'], ['92', 'Head Porter'], ['93', 'Chef'], ['93', 'Cook', 'closed']]) {
  const url = `https://rosa.teamtailor.com/jobs/${number}-${slug(title)}`, at = new Date().toISOString();
  older(number, { studio_id: 'teamtailor:rosa:' + number, title, url, link: url, status, received_at: at, updated_at: at, ...(status === 'closed' ? { closed_at: at } : {}) });
}
sql.exec("DELETE FROM matches WHERE id IN ('renamed', 'refused')");
sql.exec("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at, decision) SELECT 'renamed', 'c1', company, title, place, url, '', 'now', 'approved' FROM job_finds WHERE title = 'Porter'");
feed(['91', 'Night Nurse'], ['92', 'Head Porter'], ['93', 'Cook']);
const oneEach = ['1 91 Nurse 91-nurse  dropped', '2 91 Night Nurse 91-night-nurse  open', '3 92 Head Porter 92-porter 92-head-porter open', '4 92 Head Porter 92-head-porter  dropped', '5 93 Chef 93-chef  dropped', '6 93 Cook 93-cook  open'];
assert.deepEqual([await next(), await next()], [oneEach, oneEach], 'one row of each job');
// An advert is put up again: it has a new number at the address it had. It is the same job, and it is not closed, not even for the moment between two steps.
anew('recruitee:rho');
const offered = (...jobs) => site('rho.recruitee.com/api/feeds/offers.xml', `<offers>${jobs.map(([id, title]) => `<offer><id>${id}</id><title>${title}</title><careers_url>https://rho.recruitee.com/o/${slug(title)}</careers_url><city>Dublin</city><country>Ireland</country><published_at>${since}</published_at></offer>`).join('')}</offers>`);
offered(['501', 'Roofer'], ['502', 'Runner']);
await next();
sql.exec("INSERT INTO job_fits (candidate_id, job_id, state, score, changed_by, created_at, updated_at) VALUES ('c1', 1, 'suggested', 70, 'engine', 'now', 'now')");
offered(['777', 'Roofer'], ['502', 'Runner']);
await next();
assert.deepEqual(rows('SELECT id, studio_id AS number, title, status FROM job_finds ORDER BY id').map((one) => Object.values(one).join(' ')), ['1 recruitee:rho:777 Roofer open', '2 recruitee:rho:502 Runner open'], 'a new number at the old address');
assert.equal(row('SELECT state FROM job_fits WHERE job_id = 1')?.state, 'suggested', 'nothing about it has changed, so its suggestion stays');
// The numbers change places: the address of the first is now that of another job, so each stays what it is.
offered(['777', 'Head Roofer'], ['888', 'Roofer'], ['502', 'Runner']);
await next();
assert.deepEqual(rows("SELECT studio_id AS number, title, url FROM job_finds WHERE status = 'open' ORDER BY url").map((one) => Object.values(one).join(' ').replace('https://rho.recruitee.com/o/', '')), ['recruitee:rho:777 Head Roofer head-roofer', 'recruitee:rho:888 Roofer roofer', 'recruitee:rho:502 Runner runner']);
// Workday, whose adverts are opened one by one: at the address they have now, once for each change.
anew('workday:omega/wd1/Careers');
const titled = async (title) => { const one = wdJob('N1', title, 'Ireland', 'Dublin'); web = {}; workday([one], ['Ireland']); wdSays(one, {}); asked = []; morning(); await read(); morning(); await read(); return [wdAsked().length, ...rows('SELECT id, title, url, status FROM job_finds ORDER BY id').map((row) => Object.values(row).join(' ').replace(/https:\S*\//, ''))]; };
assert.deepEqual(await titled('Welder'), [1, '1 Welder Welder_N1 open']);
assert.deepEqual(await titled('Senior Welder'), [1, '1 Senior Welder Senior-Welder_N1 open']);
role('workday:omega/wd1/Careers:N1', 'welder');
assert.deepEqual(await titled('Chief Welder'), [1, '1 Chief Welder Senior-Welder_N1 open'], 'a role of a customer has the address before');

// ---------- The website of an employer ----------
// It stands in its adverts, or on the home page of its board, which is asked for once. A website of somebody else is not taken, and what the team typed stays.
anew();
for (const [board, name, more] of [['lever:beta', 'Beta Foods'], ['greenhouse:acme', 'Acme'], ['greenhouse:big', 'Big Co'], ['ashby:Gamma Labs', 'Gamma Labs'], ['workable:delta', 'Delta'], ['teamtailor:zeta', 'Zeta'], ['recruitee:theta', 'Theta'], ['personio:eps', 'Epsilon'], ['bamboohr:eta', 'Eta'],
  ['lever:iota', 'Iota', { site: 'iota.ie' }], ['lever:kappa', 'Kappa']]) source(board, name, more);
const posted = (name, ...ids) => lever(name, ...ids).map((one) => ({ ...one, createdAt: clock })), first_published = new Date(clock).toISOString();
const place = '<p>Work.</p>', rss = (title, id) => `<rss><channel><item><title>${title}</title><link>https://zeta.teamtailor.com/jobs/${id}</link><description>&lt;p&gt;Coffee&lt;/p&gt;</description><tt:location><tt:city>Dublin</tt:city><tt:country>Ireland</tt:country></tt:location></item></channel></rss>`;
site(list('beta'), [{ ...posted('beta', 'b1')[0], description: '<p>More on <a href="https://www.betafoods.ie/team">our own site</a>.</p>' }]);
site(list('iota'), posted('iota', 'i1'));
site(list('kappa'), posted('kappa', 'k1'));
for (const [name, content] of [['acme', '&lt;p&gt;Work.&lt;/p&gt;'], ['big', '&lt;p&gt;Write to jobs@bigco.ie&lt;/p&gt;']]) { site(gh(name), { jobs: [ghJob(1, 'Clerk', 'Dublin', { first_published, absolute_url: `https://boards.greenhouse.io/${name}/jobs/1` })] }); site(gh(name) + '/1', { ...ghJob(1, 'Clerk', 'Dublin', { first_published, absolute_url: `https://boards.greenhouse.io/${name}/jobs/1` }), content }); }
site('api.ashbyhq.com/posting-api/job-board/Gamma%20Labs?includeCompensation=true', { jobs: [{ id: 'g1', title: 'Clerk', jobUrl: 'https://jobs.ashbyhq.com/Gamma%20Labs/g1', location: 'Dublin', descriptionHtml: place, descriptionPlain: 'Work.' }] });
site('apply.workable.com/api/v1/widget/accounts/delta?details=true', { name: 'Delta', jobs: [{ shortcode: 'D1', title: 'Clerk', url: 'https://apply.workable.com/j/D1', city: 'Naas', country: 'Ireland', description: place }] });
site('zeta.teamtailor.com/jobs.rss', rss('Barista', '77-barista'));
site('theta.recruitee.com/api/feeds/offers.xml', '<offers><offer><id>5</id><title>Clerk</title><careers_url>https://theta.recruitee.com/o/clerk</careers_url><city>Cork</city><country>Ireland</country></offer></offers>');
site('eps.jobs.personio.de/xml?language=en', '<workzag-jobs><position><id>7</id><name>Clerk</name><office>Dublin</office></position></workzag-jobs>');
site('eta.bamboohr.com/careers/list', { result: [{ id: 1, jobOpeningName: 'Clerk', atsLocation: { city: 'Dublin', country: 'Ireland' } }] });
site('eta.bamboohr.com/careers/1/detail', { result: { jobOpening: { description: place } } });
// Their home pages: where each system has the website, one that names somebody else, one that refuses, one that does not answer, one that asks to slow down.
site('job-boards.greenhouse.io/acme', '<a class="logo" href="https://www.acme.com/">Acme</a>');
site('jobs.ashbyhq.com/Gamma%20Labs', '<script>window.x={"publicWebsite":"https://gammalabs.io"}</script>');
site('apply.workable.com/api/v1/accounts/delta', { name: 'Delta', url: 'https://delta.ie' });
site('zeta.teamtailor.com/jobs', '<a href="https://www.pier.ie/">pier.ie</a>');
site('theta.recruitee.com/', () => reply('', 403));
site('eps.jobs.personio.de/', () => reply('', 500));
site('jobs.lever.co/kappa', () => reply('', 429));
const homes = ['jobs.lever.co/beta', 'jobs.lever.co/iota', 'jobs.lever.co/kappa', 'job-boards.greenhouse.io/acme', 'job-boards.greenhouse.io/big', 'jobs.ashbyhq.com/Gamma%20Labs', 'apply.workable.com/api/v1/accounts/delta', 'zeta.teamtailor.com/jobs', 'theta.recruitee.com/', 'eps.jobs.personio.de/', 'eta.bamboohr.com/careers'];
const looked = () => homes.filter((one) => asked.some(({ key }) => key === one)), sites = () => Object.fromEntries(rows('SELECT board, site FROM scrape_sources').map((one) => [one.board.split(':')[1], one.site]));
done = await read();
assert.deepEqual([done.state, done.found], ['done', 11], done.message);
assert.deepEqual(sites(), { beta: 'betafoods.ie', acme: 'acme.com', big: 'bigco.ie', 'Gamma Labs': 'gammalabs.io', delta: 'delta.ie', zeta: '', theta: '', eps: null, eta: null, iota: 'iota.ie', kappa: null });
assert.deepEqual(looked(), homes.filter((one) => !/beta|iota|big|bamboohr/.test(one)), 'no home page where the adverts name it, the team typed it, or it has no place for it');
for (const one of rows('SELECT studio_id, company_site, received_at, updated_at FROM job_finds')) {
  assert.equal(one.company_site, sites()[one.studio_id.split(':')[1]] || null, one.studio_id + ' has the website of its employer');
  assert.equal(one.updated_at, one.received_at, 'that is no news about the job');
}
assert.equal((await call('/api/staff/scrape-sources?q=zeta')).sources[0].site, null, 'the team reads "not known"');
// The next reading looks only where nobody answered.
asked = [];
site('eps.jobs.personio.de/', '<a class="logo" href="https://epsilon.eu">x</a>');
await read();
assert.deepEqual([looked(), sites().eps, sites().kappa], [['jobs.lever.co/kappa', 'eps.jobs.personio.de/'], 'epsilon.eu', null]);
// The team types the website of one where none was found: it stands with the employer and with its jobs.
site('zeta.ie/', '<html><body><a href="https://zeta.teamtailor.com/jobs">Jobs</a></body></html>');
await read({ kind: 'employer', value: 'zeta.ie' });
assert.deepEqual([sites().zeta, row("SELECT company_site FROM job_finds WHERE studio_id LIKE 'teamtailor:zeta:%'").company_site], ['zeta.ie', 'zeta.ie']);
// A search is not kept waiting for websites, and one reading looks at 150 home pages.
const crowd = Array.from({ length: 160 }, (_, n) => 'crew' + n);
anew(...crowd.map((name) => 'lever:' + name));
for (const name of crowd) site(list(name), posted(name, name));
await read({ kind: 'search', ask: { titles: ['Accountant'], most: 1000 } });
assert.equal(asked.some(({ host }) => host === 'jobs.lever.co'), false);
for (const seen of [150, 160]) { await read(); assert.equal(asked.filter(({ host, key }) => host === 'jobs.lever.co' && !key.endsWith('robots.txt')).length, seen); }

// ---------- An advert that somebody opens while a reading is at work ----------
// They share what the object knows about each site: it is asked once a second, whoever asks.
anew('lever:beta', 'lever:kappa', 'lever:iota');
for (const name of ['beta', 'kappa', 'iota']) site(list(name), posted(name, name + '1', name + '2'));
for (const id of ['beta1', 'beta2']) site('api.lever.co/v0/postings/beta/' + id, { ...posted('beta', id)[0], description: '<p>Sums.</p>' });
clock += 60000;
made = await ask({ kind: 'project' });
[clock, alarm] = [Math.max(clock, alarm), null];
const advertOf = async (id) => (await studio.fetch(new Request('https://studio/advert', { method: 'POST', body: JSON.stringify({ board: 'lever:beta', id, urls: [] }) }))).json();
const [, ...adverts] = await settle(Promise.all([studio.alarm(), advertOf('beta1'), advertOf('beta2')]));
assert.deepEqual(adverts, Array(2).fill({ parts: [['p', 'Sums.']], cut: false }));
await works();
assert.equal((await askState(made.id)).state, 'done');
const theirs = asked.filter(({ host }) => host === 'api.lever.co'), turns = theirs.map(({ at }) => at);
assert.equal(theirs.filter(({ key }) => !key.endsWith('/robots.txt')).length, 5, 'three lists and two adverts');
for (let n = 1; n < turns.length; n++) assert.ok(turns[n] - turns[n - 1] >= 1000, 'asked too fast');
await settle(advertOf('beta1'));
assert.equal(alarm, null, 'an advert starts no reading');

// ---------- Kept clean ----------
anew();
sql.exec("UPDATE scrape_requests SET state = 'done' WHERE state IN ('waiting', 'taken')");
for (const n of [1, 2, 3, 4, 5]) source('lever:rest' + n, 'Rest ' + n);
clock += 100 * 86400000;
await settle(P.retention(env));
assert.equal(row('SELECT COUNT(*) AS n FROM scrape_requests').n, 0, 'old requests are cleared away');
assert.equal(row('SELECT COUNT(*) AS n FROM scrape_sources').n, 5, 'the employers stay');
assert.equal(row('SELECT COUNT(*) AS n FROM job_finds WHERE id < (SELECT MAX(id) FROM job_finds)').n, 0, 'the jobs do not');
assert.equal(rows("SELECT * FROM staff_activity").filter((one) => /aoife|kelly/i.test(JSON.stringify(one))).length, 0, 'no person in the log');
console.log(`Scrape Studio inside: ${steps} steps, robots.txt, readers, words, contacts, requests, searches, gone jobs and refusals as they should be.`);
