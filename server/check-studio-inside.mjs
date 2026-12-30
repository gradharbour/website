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
  'export const __probe = { robots: snRobots, allowed: snAllowed, detect: sbDetect, find: sbFind, board: sbBoard, day: sbDay, level: ssLevel, languages: ssLanguages, visa: ssVisa, fits: ssFits, plain: ssPlain, contacts: seContacts, links: seLinks, sources: soSources, version: SO_VERSION, systems: SB_SYSTEMS, tick: studioTick, retention: retentionRun };\nexport default createWorker('));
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

// ---------- What an advert says ----------
assert.equal(P.level('Senior Engineer', 'at least 1 year of experience'), 'senior', 'the title counts first');
assert.equal(P.level('Product Manager', 'What we’re looking for\n4+ years of product management experience'), 'mid');
assert.equal(P.level('Accountant', 'We have been in business for over 20 years.'), '', 'the age of the company is no experience');
assert.equal(P.languages('German Speaking Support Agent', '').needs, 'de');
assert.equal(P.languages('Account Executive', 'You are fluent in French and English.').needs.split(' ').includes('fr'), true);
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
let calls = 0;
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [], query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args), meta: { changes: 0 } };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { calls++; return sql.prepare(this.query).get(...this.args) || null; }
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
env.STUDIO = { idFromName: (name) => name, get: () => ({ async fetch(...args) { woken++; return studio.fetch(...args); } }) };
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
const jobsOf = async (query = '') => (await call('/api/staff/jobs-found' + query)).jobs.map((job) => job.title).sort();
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
assert.deepEqual([job.company, job.company_site, job.level, job.visa, job.sent_by, job.system, job.found_on, job.agency, job.status], ['Acme', 'acme.ie', 'mid', 'refuses', 'Scrape Studio', 'greenhouse', 'Greenhouse', 0, 'open'], 'the advert was read for what it says');
assert.equal(row("SELECT level FROM job_finds WHERE studio_id = 'greenhouse:big:100'").level, 'graduate', 'many new adverts come with one request');
assert.equal(asked.filter((one) => one.key.startsWith(gh('big'))).length, 2, 'the list, and the list with all texts');
job = row("SELECT * FROM job_finds WHERE studio_id = 'ashby:Gamma Labs:g1'");
assert.deepEqual([job.needs_language, job.type], ['de', 'full time']);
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
assert.deepEqual([...kept.keys()].filter((name) => !name.startsWith('robots:')), []);
// One site is asked at most once a second.
for (const host of new Set(asked.map((one) => one.host))) {
  const times = asked.filter((one) => one.host === host).map((one) => one.at);
  for (let at = 1; at < times.length; at++) assert.ok(times[at] - times[at - 1] >= 1000, host + ' was asked too fast');
}
const retry = asked.filter((one) => one.key === 'zeta.teamtailor.com/jobs.rss').map((one) => one.at);
assert.ok(retry[1] - retry[0] >= 7000, 'its Retry-After is waited out');
answer = await call('/api/staff/jobs-found');
assert.deepEqual([answer.studio.employers, answer.counts.open, answer.total], [10, 20, 20]);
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

// A list that is empty once is not believed; twice it is.
acme = [];
made = await ask({ kind: 'project' });
await works();
assert.equal(rows("SELECT id FROM job_finds WHERE studio_id LIKE 'greenhouse:acme:%' AND status = 'open'").length, 2);
assert.match(about('greenhouse:acme').problem, /empty/);
await ask({ kind: 'project' });
await works();
assert.equal(rows("SELECT id FROM job_finds WHERE studio_id LIKE 'greenhouse:acme:%' AND status = 'open'").length, 0);

// A board that is gone twice loses its jobs, and after five times it is not read any more.
site('api.lever.co/v0/postings/beta?mode=json', () => reply('{}', 404));
for (let n = 1; n <= 5; n++) {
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
assert.match(done.message, /Kappa Foods is on the list of employers now \(Lever\)\. 2 open jobs in all, 1 in Ireland/);
assert.deepEqual([about('lever:kappa').chosen, about('lever:kappa').site, about('lever:kappa').name], [1, 'kappa.ie', 'Kappa Foods']);
assert.deepEqual(await jobsOf('?ask=' + made.id), ['Baker'], 'exactly the jobs of this request');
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
assert.deepEqual(await jobsOf('?ask=' + made.id), ['Account Executive']);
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
await studio.fetch();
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

// ---------- Kept clean ----------
clock += 100 * 86400000;
await settle(P.retention(env));
assert.equal(row('SELECT COUNT(*) AS n FROM scrape_requests').n, 0, 'old requests are cleared away');
assert.ok(row('SELECT COUNT(*) AS n FROM scrape_sources').n > 5, 'the employers stay');
assert.equal(rows("SELECT * FROM staff_activity").filter((one) => /aoife|kelly/i.test(JSON.stringify(one))).length, 0, 'no person in the log');
console.log(`Scrape Studio inside: ${steps} steps, robots.txt, readers, words, contacts, requests, searches, gone jobs and refusals as they should be.`);
