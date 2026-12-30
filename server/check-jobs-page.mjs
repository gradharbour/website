import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { openBrowser } from '../scripts/browser-probe.mjs';

// Operations > Jobs found in a real Chrome, as a person uses it (docs/SCRAPE-STUDIO.md, "The job search"): search, every filter, the address and Back, one job
// opened beside the list and on a phone, the jobs for a customer with their languages, HR emails, and the settings for countries and for how long a job stays.
// The jobs come in the way the reader stores them, and what a press changes is looked up in the database. Everybody here is made up.
const bundle = new URL('../dist/server/index.js', import.meta.url), probeFile = new URL('../dist/server/jobs-page-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(', 'export const __probe = { save: jfSave, retention: retentionRun };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);

const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((one) => one.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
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
  async first() { return this.read().results[0] || null; }
  async all() { return this.read(); }
  async run() { return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; } catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row })), row = (query, ...args) => rows(query, ...args)[0], put = (query, ...args) => sql.prepare(query).run(...args);
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32) };
const as = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' }), site = 'https://gradharbour.example';
let ip = 0;
async function call(who, method, path, data) {
  const response = await worker.fetch(new Request(site + path, { method, headers: { origin: site, ...as(who), 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) }, body: data ? JSON.stringify(data) : undefined }), env, { waitUntil() {} });
  const text = await response.text();
  assert.ok(response.ok, method + ' ' + path + ' ' + response.status + ' ' + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}
for (const who of ['owner', 'admin', 'eva', 'liam']) await call(who, 'POST', '/api/account');
await call('owner', 'PUT', '/api/staff/access', { email: 'admin@example.com', role: 'admin', enabled: true });

// ---------- The jobs, as the reader stores them ----------
const now = new Date().toISOString(), day = (back) => new Date(Date.now() - back * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
const agent = { id: 'agent:scrape-studio', email: 'agent:scrape-studio', name: 'Scrape Studio', sentBy: 'Scrape Studio inside', isAgent: true };
const job = (id, title, more = {}) => ({ id: 'lever:acme:' + id, title, company: 'Acme', url: 'https://jobs.lever.co/acme/' + id, domain: 'acme.ie', place: 'Dublin, Ireland', found_on: 'Lever', system: 'lever', posted: day(3), checked_at: now, speaks: '', speaks_plus: '', written_in: 'en', ...more });
const save = (jobs, gone = []) => P.save(DB, { agent, jobs, gone });
const brook = { company: 'Brook Health', domain: 'brook.example', url: 'https://jobs.lever.co/brook/4' };
await save([job('1', 'Sales Development Representative', { mode: 'remote', type: 'Full-time', department: 'Sales', pay: '€40,000 - €50,000 a year', level: 'junior', speaks_plus: 'fr', visa: 'offers' }),
  job('2', 'Account Manager (German and French speaking)', { place: 'London, UK', posted: day(9), reposted: day(1), speaks: 'de fr' }), job('3', 'Account Manager, DACH', { posted: day(2), speaks: 'de', mode: 'hybrid' }),
  job('4', 'Staff Nurse', { ...brook, posted: day(2), until: day(-5) }), job('5', 'Office Manager', { place: 'Cork, Ireland', posted: undefined }), job('6', 'Sales Manager', { place: 'Galway, Ireland', posted: day(20) }),
  ...Array.from({ length: 30 }, (_, n) => job('b' + n, 'Baker, Shift ' + (n + 1), { company: 'Bread Ltd', domain: undefined, url: 'https://jobs.lever.co/bread/' + n, posted: day(25) }))]);
const idOf = (number) => row('SELECT id FROM job_finds WHERE studio_id = ?', 'lever:acme:' + number).id;
for (const [who, name, roles, more] of [['eva', 'Eva Example', 'Sales Development Representative, Account Manager', { city: 'Dublin', languages: [{ language: 'German', level: 'C1' }, { language: 'French', level: 'A2' }] }], ['liam', 'Liam Test', 'Sales Development Representative, Account Manager', { city: 'Dublin' }]]) {
  await call(who, 'PUT', '/api/me/details', { values: { name, locations: 'Dublin, Ireland', educationLevel: 'bachelor', roles, skills: 'Sales' } });
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', ?, ?)", who, JSON.stringify({ name, roles, locations: 'Dublin, Ireland', ...more }), now);
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, '2199-01-01', 'owner@example.com', ?, 'owner@example.com', ?)", 's-' + who, who, day(5), now, now);
}
const person = (email, company, domain, more = {}) => put(`INSERT INTO hiring_contacts (id, email, full_name, title, company, company_domain, kind, verification, source, synced_by, created_at, updated_at, source_url, source_on, country) VALUES (?, ?, ?, ?, ?, ?, ?, 'printed', 'Scrape Studio', 'x', ?, ?, ?, ?, 'IE')`,
  'p-' + email, email, more.name ?? null, more.title ?? null, company, domain, more.kind ?? 'inbox', now, now, 'https://' + domain + '/team', day(2));
person('jobs@acme.ie', 'Acme', 'acme.ie'); person('nora@acme.ie', 'Acme', 'acme.ie', { name: 'Nora Byrne', title: 'Talent Partner', kind: 'talent' }); person('hr@brook.example', 'Brook Health', 'brook.example'); person('jobs@quiet.example', 'Quiet Ltd', 'quiet.example');

const browser = await openBrowser('jobs page', { worker, env, people: { admin: as('admin'), owner: as('owner') } });
if (!browser) { console.log('jobs page: no local Chrome, skipped.'); process.exit(0); }
try {
  // ---------- The list, and what it costs ----------
  const page = await browser.open('admin', '/staff#jobs-found', { width: 1360, height: 900 });
  const asked = () => page.requests.filter((line) => line.includes('/api/staff/') && /jobs-found|job-fits|scrape/.test(line)).map((line) => line.replace(/v=[^&]+/, 'v=…')).filter((line) => !line.includes('/marks?'));
  const found = (text) => page.until(`document.getElementById('jf-found').textContent.trim() === ${JSON.stringify(text)}`, text);
  const titles = () => page.run("[...document.querySelectorAll('#jf-list .jf-title')].map((one) => one.textContent)");
  const hash = () => page.run('decodeURIComponent(location.hash.replaceAll("+", " "))');
  const said = (id, words) => page.until(`document.getElementById('${id}').textContent.includes(${JSON.stringify(words)})`, words);
  // A box of the row of filters, one of its lines, and the number that stands beside it.
  const open = async (name) => { await page.click('.ff-button', name); await page.sees('.ff-box:popover-open'); };
  const beside = (line) => page.run(`sight('.ff-box:popover-open .ff-line', ${JSON.stringify(line)}).querySelector('small').textContent`);
  const tick = (line) => page.click('.ff-box:popover-open .ff-line', line);
  const done = async () => { await page.click('.ff-box:popover-open .ff-foot .primary'); await page.gone('.ff-box:popover-open'); };
  const many = async (n) => found(n + (n === 1 ? ' job' : ' jobs'));
  await many(34);
  await page.quiet();
  assert.deepEqual(asked(), ['GET /api/staff/jobs-found', 'GET /api/staff/jobs-found/list?v=…'], 'the jobs come once, and nothing else is asked for before it is opened');
  assert.match(await page.text('#jf-status'), /36 open jobs · 36 new since yesterday/);
  assert.equal((await titles()).length, 25, 'a page of them');
  await page.sees('.jf-hint', '2 more need another language');
  await page.click('#jf-jobs .button', 'Show 9 more');
  await page.until("document.querySelectorAll('#jf-list .jf-title').length === 34", 'all of them');
  const before = asked().length;

  // ---------- Words and filters: each number beside a choice is what the press gives ----------
  await page.type('.jf-what input', 'sales');
  await many(2);
  assert.deepEqual(await titles(), ['Sales Development Representative', 'Sales Manager'], 'the newer one of two that fit alike comes first');
  await page.until("location.hash.includes('q=sales')", 'the address');
  await page.type('.jf-what input', '');
  await many(34);
  assert.equal(asked().length, before, 'a search asks the server for nothing');
  await page.click('.ff-button', 'Remote jobs');
  await many(1);
  assert.equal(await page.run("sight('.ff-button', 'Remote jobs').getAttribute('aria-pressed')"), 'true');
  await page.click('.ff-button', 'Remote jobs');
  await open('Languages');
  assert.deepEqual([await beside('English is enough'), await beside('Any language'), await beside('German'), await beside('French')], ['34', '36', '2', '1'], 'a job that needs German and French counts for both');
  await tick('German');
  await many(35);
  await tick('French');
  await many(36);
  await done();
  await page.sees('.ff-button', 'Languages: English and German and 1 more');
  assert.match(await hash(), /speak=de,fr/);
  await open('Country');
  assert.equal(await beside('United Kingdom'), '1');
  await tick('United Kingdom');
  await many(1);
  assert.deepEqual(await titles(), ['Account Manager (German and French speaking)']);
  await page.sees('#jf-list .d-chip', 'Needs German and French');
  assert.match(await page.text('#jf-list .jf-job'), /Reposted yesterday, first posted/);
  await done();
  // The address holds all of it: the page is the same when it is loaded again, and a colleague sees it too.
  const kept = await hash();
  await page.reload();
  await many(1);
  assert.equal(await hash(), kept);
  await page.click('.ff-clear');
  await many(34);
  await open('Date posted');
  assert.deepEqual([await beside('Last 3 days'), await beside('Last 30 days'), await beside('Posted again')], ['3', '34', '0']);
  await tick('Last 3 days');
  await many(3);
  await done();
  await page.click('.ff-clear');
  await open('Employer');
  await tick('Brook Health');
  await many(1);
  await done();
  await page.click('.ff-clear');
  // A country and "remote" that are typed become the filters they are, and a town is found in its list.
  await page.type('.jf-what input', 'remote sales jobs in Ireland');
  await page.click('.jf-search .button', 'Find jobs');
  await many(1);
  assert.equal(await page.run("document.querySelector('.jf-what input').value"), 'sales');
  assert.match(await hash(), /q=sales&land=IE&way=remote/);
  await page.click('.ff-clear');
  await page.type('.jf-what input', '');
  await page.click('.jf-search .pick-open');
  await page.type('.pick-pop:popover-open .pick-find', 'gal');
  await page.click('.pick-pop:popover-open .pick-line', 'Galway');
  await many(1);
  await page.press('Escape');
  assert.deepEqual(await titles(), ['Sales Manager']);
  // Nothing fits: the page says which filter is in the way.
  await open('Pay');
  await tick('From 40,000 a year');
  await page.press('Escape');
  await page.sees('.jf-nothing', 'No job fits all of this');
  await page.click('.jf-nothing .button', 'Any place: 1 job');
  await many(1);
  assert.deepEqual(await titles(), ['Sales Development Representative']);

  // ---------- A search the team keeps ----------
  await page.click('.jf-head-side .cd-drop', 'Saved searches');
  await page.click('.cd-pop .button', 'Save this search');
  await said('jf-board-feedback', 'Saved.');
  assert.deepEqual(rows('SELECT query FROM job_searches').map((one) => one.query), ['pay=40000']);
  await page.click('.ff-clear');
  const other = await browser.open('owner', '/staff#jobs-found', { width: 1360, height: 900 });
  await other.click('.jf-head-side .cd-drop', 'Saved searches');
  await other.click('.jf-kept .cd-pop-item', 'From 40,000 a year');
  await other.until("document.getElementById('jf-found').textContent === '1 job'", 'the search of a colleague');
  await other.close();

  // ---------- One job, beside the list ----------
  await page.click('.jf-title', 'Sales Development Representative');
  await page.sees('.jf-one', 'Read from Lever');
  await page.quiet();
  const facts = await page.text('.jf-one .jf-facts');
  for (const words of ['Pay €40,000 to €50,000 a year', 'Way of working Remote', 'Languages English is enough. French is a plus', 'Sponsorship Offered', 'Their website acme.ie']) assert.ok(facts.includes(words), words + ' in ' + facts);
  assert.match(await page.text('.jf-one'), /Nora Byrne, Talent Partner.*nora@acme\.ie.*jobs@acme\.ie/);
  assert.match(await hash(), new RegExp('job=' + idOf(1)));
  // To a customer's list: the role waits in the Apply queue, where ApplyJet finds it, and the customer reads no word of how it was found.
  await page.click('.jf-give .pick-open');
  await page.click('.pick-pop:popover-open .pick-line', 'Eva Example');
  await page.click('.jf-give .button', 'Add to their list');
  await page.sees('.jf-one .d-chip', 'On Eva’s list');
  assert.deepEqual(rows("SELECT m.candidate_id, m.company, m.role, m.url, m.notes, q.state FROM matches m JOIN applydesk_queue q ON q.match_id = m.id"), [{ candidate_id: 'eva', company: 'Acme', role: 'Sales Development Representative', url: 'https://jobs.lever.co/acme/1', notes: '', state: 'ready-to-decide' }]);
  // With the keyboard: Enter opens, the next one takes its place, Escape closes and the row has the keyboard again.
  await page.run("sight('.jf-title', 'Staff Nurse').focus()");
  await page.press('Enter');
  await page.until("document.activeElement.classList.contains('jf-one-title') && document.activeElement.textContent === 'Staff Nurse'", 'the keyboard goes on in the opened job');
  await page.press('Escape');
  await page.gone('.jf-one');
  assert.equal(await page.run('document.activeElement.textContent'), 'Staff Nurse');
  assert.doesNotMatch(await hash(), /job=/);

  // ---------- For one customer: their roles, and every language a job needs ----------
  await page.click('.jf-who .pick-open');
  await page.click('.pick-pop:popover-open .pick-line', 'Eva Example');
  await page.click('#jf-fits button', 'All jobs');
  await found('2 jobs for Eva Example');
  assert.deepEqual((await titles()).sort(), ['Account Manager, DACH', 'Sales Development Representative'], 'German she speaks. German and French together she does not: her French is A2');
  await page.sees('#jf-list .d-chip[data-tone="good"]', 'Needs German');
  await page.sees('#jf-list .jf-job', 'On Eva’s list');
  await page.click('#jf-list .jf-tick');
  await page.click('.jf-bar .button', 'Add 1 role');
  await said('jf-board-feedback', '1 role added for Eva Example. ApplyJet writes the CV next, then the team decides in the Apply queue.');
  assert.deepEqual(rows("SELECT role FROM matches WHERE candidate_id = 'eva' ORDER BY role").map((one) => one.role), ['Account Manager, DACH', 'Sales Development Representative']);
  await page.click('.jf-who .pick-open');
  await page.click('.pick-pop:popover-open .pick-line', 'Liam Test');
  await page.click('#jf-fits button', 'All jobs');
  await found('1 job for Liam Test');
  await page.sees('.jf-hint', '2 more need another language');
  await page.click('.jf-who .pick-open');
  await page.click('.pick-pop:popover-open .pick-line', 'Everybody');
  await many(34);

  // ---------- Something changes while somebody looks ----------
  await save([job('7', 'Welder')]);
  await page.run("dispatchEvent(new CustomEvent('gh:changed', { detail: { all: false, changes: [{ area: 'jobs' }], leads: [] } }))");
  assert.equal((await titles()).includes('Welder'), false, 'nothing moves under the hand of somebody');
  browser.answer('admin', 'GET /api/staff/jobs-found', 503, { error: 'Try again later.' });
  await page.click('.lk-refresh');
  await said('jf-feedback', 'Try again later.');
  assert.equal((await titles()).length, 25, 'and an error keeps what is there');
  browser.answer('admin', 'GET /api/staff/jobs-found');
  await page.click('.lk-refresh');
  await many(35);

  // ---------- HR emails, tied to the jobs ----------
  await page.click('#jf-tab-people');
  await said('jf-people-found', '4 HR emails at 3 employers');
  await page.click('#jf-people .ff-button', 'With open jobs');
  await said('jf-people-found', '3 HR emails at 2 employers');
  await page.type('#jf-people .jf-what input', 'nora');
  await said('jf-people-found', '1 HR email at 1 employer');
  await page.click('#jf-people .jf-firm .button', '6 open jobs');
  await many(6);
  assert.match(await hash(), /speak=any&employer=Acme/, 'the open jobs of that employer, in every language');

  // ---------- What is read, and how long it is kept ----------
  await page.click('#jf-tab-requests');
  await page.sees('#jf-keep', 'Countries to read');
  assert.deepEqual(await page.run("[...document.querySelectorAll('#jf-keep .pick-chip')].map((one) => one.textContent)"), ['Ireland×', 'United Kingdom×']);
  assert.equal(await page.run("document.querySelector('#jf-keep [name=store]').value"), '7', 'seven days, until somebody changes it');
  // The bakers were shown four days ago for the last time.
  put("UPDATE job_finds SET listed_at = ?1, received_at = ?1, checked_at = ?1 WHERE company = 'Bread Ltd'", new Date(Date.now() - 4 * 86400000).toISOString());
  const setting = () => JSON.parse(row("SELECT value FROM automation_state WHERE key = 'scrape-studio:keep'").value);
  await page.pick('#jf-keep [name=store]', '3');
  await said('jf-keep-feedback', 'deletes 30 jobs. Until then you can change it back.');
  assert.equal(setting().store, 3);
  await page.pick('#jf-keep [name=store]', '30');
  await page.until("!document.getElementById('jf-keep-feedback').textContent.includes('deletes')", 'taken back');
  assert.equal(setting().store, 30);
  await page.pick('#jf-keep [name=store]', '3');
  await said('jf-keep-feedback', 'deletes 30 jobs');
  // Another country, from the list.
  await page.click('#jf-keep .pick-open');
  await page.type('.pick-pop:popover-open .pick-find', 'germ');
  await page.click('.pick-pop:popover-open .pick-line', 'Germany');
  await page.press('Escape');
  await said('jf-keep-feedback', 'Germany comes with the next reading.');
  assert.deepEqual(setting().keep, ['IE', 'GB', 'DE']);
  // The clearing of the night does what the page said.
  const night = new Date(); night.setUTCHours(3, 15, 0, 0); if (night < new Date()) night.setUTCDate(night.getUTCDate() + 1);
  await P.retention(env, night.toISOString());
  assert.deepEqual([row("SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open'").n, row('SELECT COUNT(*) AS n FROM matches').n], [7, 2], 'the bakers are gone, and the roles of the customer stay');
  // A request says what is wanted and never for whom. What was typed stays when it is refused.
  await page.click('#jf-ask .pick.is-wide .pick-open');
  await page.type('.pick-pop:popover-open .pick-find', 'jobs for eva@example.com');
  await page.press('Enter');
  await page.press('Escape');
  await page.click('#jf-ask .button', 'Ask Scrape Studio');
  await said('jf-ask-feedback', 'Never a customer');
  assert.equal(await page.run("document.querySelector('#jf-ask [name=titles]').value"), 'jobs for eva@example.com');
  assert.equal(row('SELECT COUNT(*) AS n FROM scrape_requests').n, 0);

  // ---------- The other parts open, and nothing went wrong ----------
  await page.click('#jf-tab-employers');
  await page.sees('#jf-employers', 'Scrape Studio reads');
  await page.click('#jf-tab-links');
  await page.sees('#jf-tab-links[aria-pressed="true"]');
  await page.click('#jf-tab-jobs');
  assert.deepEqual(page.problems.filter((line) => !/status of (503|422)/.test(line)), [], 'the two answers that were meant to refuse, and nothing else');
  await page.close();

  // ---------- On a phone: a job is a sheet, and Back closes it ----------
  const phone = await browser.open('admin', '/staff#jobs-found?q=sales', { width: 390, height: 844 });
  await phone.sees('.jf-title', 'Sales Manager');
  await phone.quiet();
  const fits = () => phone.run('document.documentElement.scrollWidth <= innerWidth');
  assert.equal(await fits(), true, 'nothing is wider than the phone');
  await phone.click('.jf-title', 'Sales Manager');
  await phone.sees('.d-sheet', 'Sales Manager');
  await phone.sees('.d-sheet', 'Read from Lever');
  assert.match(await phone.run('location.hash'), /job=/);
  assert.equal(await fits(), true);
  await phone.run('history.back()');
  await phone.gone('.d-sheet');
  assert.equal(await phone.run('location.hash'), '#jobs-found?q=sales', 'the search is as it was');
  await phone.click('.ff-button', 'Country');
  await phone.sees('.ff-box:popover-open', 'Ireland');
  const box = await phone.run("(() => { const at = document.querySelector('.ff-box:popover-open').getBoundingClientRect(); return [at.left >= 0, at.right <= innerWidth, at.bottom <= innerHeight]; })()");
  assert.deepEqual(box, [true, true, true], 'the box of a filter stays on the screen');
  await phone.click('.ff-box:popover-open .ff-foot .primary');
  await phone.sideways(async (name) => assert.equal(await fits(), true, name));
  assert.deepEqual(phone.problems, []);
  console.log('Jobs found in a real Chrome: search, filters, address, one job, customers and their languages, HR emails, countries and storage time are right.');
} finally { await browser.close(); }
