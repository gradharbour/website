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
const job = (id, title, more = {}) => ({ id: 'lever:' + (more.company || 'Acme').split(' ')[0].toLowerCase() + ':' + id, title, company: 'Acme', url: 'https://jobs.lever.co/acme/' + id, domain: 'acme.ie', place: 'Dublin, Ireland', found_on: 'Lever', system: 'lever', posted: day(3), checked_at: now, speaks: '', speaks_plus: '', written_in: 'en', ...more });
const save = (jobs, gone = []) => P.save(DB, { agent, jobs, gone });
const brook = { company: 'Brook Health', domain: 'brook.example', url: 'https://jobs.lever.co/brook/4' };
await save([job('1', 'Sales Development Representative', { mode: 'remote', type: 'Full-time', department: 'Sales', pay: '€40,000 - €50,000 a year', level: 'junior', speaks_plus: 'fr', visa: 'offers' }),
  job('2', 'Account Manager (German and French speaking)', { place: 'London, UK', posted: day(9), reposted: day(1), speaks: 'de fr' }), job('3', 'Account Manager, DACH', { posted: day(2), speaks: 'de', mode: 'hybrid' }),
  job('4', 'Staff Nurse', { ...brook, posted: day(2), until: day(-5) }), job('5', 'Office Manager', { place: 'Cork, Ireland', posted: undefined }), job('6', 'Sales Manager', { place: 'Galway, Ireland', posted: day(20) }),
  ...Array.from({ length: 30 }, (_, n) => job('b' + n, 'Baker, Shift ' + (n + 1), { company: 'Bread Ltd', domain: undefined, url: 'https://jobs.lever.co/bread/' + n, posted: day(25) }))]);
const idOf = (number) => row("SELECT id FROM job_finds WHERE studio_id LIKE '%:' || ?", String(number)).id;
for (const [who, name, roles, more] of [['eva', 'Eva Example', 'Sales Development Representative, Account Manager', { city: 'Dublin', languages: [{ language: 'German', level: 'C1' }, { language: 'French', level: 'A2' }] }], ['liam', 'Liam Test', 'Sales Development Representative, Account Manager', { city: 'Dublin' }]]) {
  await call(who, 'PUT', '/api/me/details', { values: { name, locations: 'Dublin, Ireland', educationLevel: 'bachelor', roles, skills: 'Sales' } });
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', ?, ?)", who, JSON.stringify({ name, roles, locations: 'Dublin, Ireland', ...more }), now);
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, '2199-01-01', 'owner@example.com', ?, 'owner@example.com', ?)", 's-' + who, who, day(5), now, now);
}
const person = (email, company, domain, more = {}) => put(`INSERT INTO hiring_contacts (id, email, full_name, title, company, company_domain, kind, verification, source, synced_by, created_at, updated_at, source_url, source_on, country) VALUES (?, ?, ?, ?, ?, ?, ?, 'printed', 'Scrape Studio', 'x', ?, ?, ?, ?, 'IE')`,
  'p-' + email, email, more.name ?? null, more.title ?? null, company, domain, more.kind ?? 'inbox', now, now, 'https://' + domain + '/team', day(2));
person('jobs@acme.ie', 'Acme', 'acme.ie'); person('nora@acme.ie', 'Acme', 'acme.ie', { name: 'Nora Byrne', title: 'Talent Partner', kind: 'talent' }); person('hr@brook.example', 'Brook Health', 'brook.example'); person('jobs@quiet.example', 'Quiet Ltd', 'quiet.example');

const setting = () => JSON.parse(row("SELECT value FROM automation_state WHERE key = 'scrape-studio:keep'").value);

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
  const address = (words) => page.until(`decodeURIComponent(location.hash.replaceAll('+', ' ')) === ${JSON.stringify(words)}`, 'the address ' + words);
  const saved = async (is, what) => { for (let n = 0; n < 200 && !is(); n += 1) await page.run('new Promise((done) => { setTimeout(done, 50); })'); assert.ok(is(), what); };
  const at = (css) => page.run(`document.activeElement.matches(${JSON.stringify(css)})`);
  // What a colleague changes. The page asks at most once a minute whether there is a newer list, so its clock goes on.
  const news = async () => {
    await page.run("(() => { const real = Date.now; Date.now = () => real() + 61000; dispatchEvent(new CustomEvent('gh:changed', { detail: { all: false, changes: [{ area: 'jobs' }], leads: [] } })); })()");
  };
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
  assert.match(await hash(), /q=sales&where=Ireland&way=remote/);
  await page.click('.ff-clear');
  await page.type('.jf-what input', '');
  await page.click('.jf-search .pick-chip button');
  await many(34);
  await page.click('.jf-search .pick-open');
  await page.type('.pick-pop:popover-open .pick-find', 'gal');
  await page.click('.pick-pop:popover-open .pick-line', 'Galway');
  await many(1);
  await page.press('Escape');
  assert.deepEqual(await titles(), ['Sales Manager']);
  // Nothing fits: the page says which filter is in the way.
  await open('Pay');
  await tick('From €40,000 a year');
  await page.press('Escape');
  await page.sees('.jf-nothing', 'No job fits all of this');
  await page.click('.jf-nothing .button', 'Any place: 1 job');
  await many(1);
  assert.deepEqual(await titles(), ['Sales Development Representative']);

  // ---------- The press that ends the typing counts ----------
  await page.click('.ff-clear');
  await many(34);
  const row1 = await page.run("(() => { const box = sight('.jf-title', 'Staff Nurse').getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()");
  await page.run("document.querySelector('.jf-what input').focus()");
  await page.ask('Input.insertText', { text: 'nurse' });
  for (const type of ['mousePressed', 'mouseReleased']) await page.ask('Input.dispatchMouseEvent', { type, ...row1, button: 'left', clickCount: 1 });
  await page.sees('.jf-one', 'Staff Nurse');
  await many(1);

  // ---------- An opened job is a step of the browser: Back closes it, and Close and Escape take the step away ----------
  await page.click('.jf-one .button', 'Close');
  await page.gone('.jf-one');
  await address('#jobs-found?q=nurse');
  await page.click('.jf-title', 'Staff Nurse');
  await address('#jobs-found?q=nurse&job=' + idOf(4));
  await page.run('history.back()');
  await page.gone('.jf-one');
  await address('#jobs-found?q=nurse');
  await many(1);
  // What was looked for beside the opened job stays when Back closes it.
  await page.click('.jf-title', 'Staff Nurse');
  await page.sees('.jf-one', 'Read from');
  await page.type('.jf-what input', 'sales');
  await many(2);
  await page.run('history.back()');
  await page.gone('.jf-one');
  await address('#jobs-found?q=sales');
  assert.equal((await titles()).length, 2);
  // Escape closes it from the list too, and the row has the keyboard.
  await page.click('.jf-title', 'Sales Manager');
  await page.sees('.jf-one', 'Read from');
  await page.press('Escape');
  await page.gone('.jf-one');
  assert.equal(await page.run('document.activeElement.textContent'), 'Sales Manager');
  // The same on the plain page, whose address is the name of a part of it: with Close and with Back.
  await page.type('.jf-what input', '');
  await many(34);
  for (const away of [() => page.click('.jf-one .button', 'Close'), () => page.run('history.back()')]) {
    await page.click('.jf-title', 'Sales Manager');
    await page.sees('.jf-one', 'Read from');
    await away();
    await page.gone('.jf-one');
    await address('#jobs-found');
    await page.run('new Promise((done) => { setTimeout(done, 100); })');
    assert.equal(await page.run('document.activeElement.textContent'), 'Sales Manager');
  }
  await page.type('.jf-what input', 'sales');
  await many(2);
  // A job that is not there any more: the one that was open goes, and the page says why.
  await page.click('.jf-title', 'Sales Manager');
  await page.sees('.jf-one', 'Read from');
  await page.run("location.hash = '#jobs-found?q=sales&job=999999'");
  await page.until("!document.getElementById('jf-feedback').hidden", 'what went wrong');
  await page.gone('.jf-one');
  await address('#jobs-found?q=sales');
  await page.type('.jf-what input', '');
  await many(34);

  // ---------- The order and the jobs of a request stand in the address ----------
  await page.pick('.jf-head-side select', 'employer');
  await address('#jobs-found?sort=employer');
  await page.reload();
  await many(34);
  assert.equal(await page.run("document.querySelector('.jf-head-side select').value"), 'employer');
  await page.pick('.jf-head-side select', 'new');
  put("INSERT INTO scrape_requests (id, kind, value, state, asked_by, asked_at, done_at, found, jobs_json) VALUES (77, 'employer', 'acme.ie', 'done', 'admin@example.com', ?1, ?1, 2, ?2)", now, JSON.stringify([idOf(2), idOf(5)]));
  await page.click('.lk-refresh');
  await page.click('#jf-tab-requests');
  await page.click('.jf-request .button', 'Show 2 jobs');
  await many(2);
  await address('#jobs-found?speak=any&ask=77');
  await page.reload();
  await many(2);
  await page.sees('.jf-hint', 'These are from “One employer: acme.ie”');
  await page.click('.jf-hint .crm-link', 'Show all jobs');
  await many(34);
  assert.equal(await at('#jf-found'), true, 'the keyboard goes on at the number of jobs');
  sql.exec('DELETE FROM scrape_requests');

  // ---------- "Where": the numbers are those of this search, and a press gives as many ----------
  await page.type('.jf-what input', 'manager');
  await many(2);
  await page.click('.jf-search .pick-open');
  await page.sees('.pick-pop:popover-open .pick-line', 'Galway');
  assert.deepEqual(await page.run("[...document.querySelectorAll('.pick-pop:popover-open .pick-line')].map((one) => one.innerText.replace(/\\s+/g, ' ').trim())"), ['Remote jobs 0 jobs', 'All of Ireland 2 jobs', 'Cork 1 job', 'Galway 1 job']);
  await page.click('.pick-pop:popover-open .pick-line', 'Cork');
  await many(1);
  await page.click('.pick-pop:popover-open .pick-line', 'Galway');
  await many(2);
  await page.press('Escape');
  await address('#jobs-found?q=manager&where=Cork, Galway');
  await page.click('.jf-search .pick-chip button');
  await page.click('.jf-search .pick-chip button');
  // A country that is not read: the page says so, and one press has it read.
  await page.type('.jf-what input', 'baker in Germany');
  await page.press('Enter');
  await page.sees('.jf-hint', 'Germany is not read. Only jobs that are also in Ireland or United Kingdom are here.');
  await page.click('.jf-hint .crm-link', 'Read Germany too');
  await said('jf-keep-feedback', 'Germany comes with the next reading.');
  assert.equal(await at('#jf-keep-feedback'), true);
  assert.deepEqual(setting().keep, ['IE', 'GB', 'DE']);
  await call('owner', 'POST', '/api/staff/scrape-keep', { countries: ['IE', 'GB'] });
  await page.click('.lk-refresh');
  await page.until("document.querySelectorAll('#jf-keep .pick-chip').length === 2", 'the countries as they were');
  await page.goto('/staff?again#jobs-found?pay=40000');
  await many(1);

  // ---------- A search the team keeps ----------
  await page.click('.jf-head-side .cd-drop', 'Saved searches');
  await page.click('.cd-pop .button', 'Save this search');
  await said('jf-board-feedback', 'Saved.');
  assert.deepEqual(rows('SELECT query FROM job_searches').map((one) => one.query), ['pay=40000']);
  await page.click('.ff-clear');
  const other = await browser.open('owner', '/staff#jobs-found', { width: 1360, height: 900 });
  await other.click('.jf-head-side .cd-drop', 'Saved searches');
  await other.click('.jf-kept .cd-pop-item', 'From €40,000 a year');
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
  await page.sees('.jf-one .jf-ons', 'Eva Example');
  assert.deepEqual(rows("SELECT m.candidate_id, m.company, m.role, m.url, m.notes, q.state FROM matches m JOIN applydesk_queue q ON q.match_id = m.id"), [{ candidate_id: 'eva', company: 'Acme', role: 'Sales Development Representative', url: 'https://jobs.lever.co/acme/1', notes: '', state: 'ready-to-decide' }]);
  // The same job can go to the next customer at once.
  await page.click('.jf-give .pick-open');
  await page.click('.pick-pop:popover-open .pick-line', 'Liam Test');
  await page.click('.jf-give .button', 'Add to their list');
  await page.sees('.jf-one .jf-ons', 'Liam Test');
  assert.equal(await page.run("document.querySelectorAll('.jf-one .jf-ons li').length"), 2);
  // With the keyboard: Enter opens, the next one takes its place, Escape closes and the row has the keyboard again.
  await page.run("sight('.jf-title', 'Staff Nurse').focus()");
  await page.press('Enter');
  await page.until("document.activeElement.classList.contains('jf-one-title') && document.activeElement.textContent === 'Staff Nurse'", 'the keyboard goes on in the opened job');
  await page.press('Escape');
  await page.gone('.jf-one');
  assert.equal(await page.run('document.activeElement.textContent'), 'Staff Nurse');
  assert.doesNotMatch(await hash(), /job=/);

  // ---------- The words of the advert: read a moment after it was opened, and last in it, so that nothing moves ----------
  const advert = 'GET /api/staff/jobs-found/advert', reads = () => page.requests.filter((line) => line.startsWith(advert)).length;
  const words = { parts: [['h', 'What you do'], ['p', 'Sell boats.\nEvery day.'], ['li', 'Small <b>boats</b>'], ['li', 'Big boats'], ['p', 'Write to us.']], cut: true };
  browser.answer('admin', advert, 200, words);
  browser.late('admin', advert, 400);
  await page.run("globalThis.jumps = 0; new PerformanceObserver((list) => { for (const one of list.getEntries()) if (!one.hadRecentInput) globalThis.jumps += one.value; }).observe({ type: 'layout-shift' }); 1");
  await page.click('.jf-title', 'Office Manager');
  await page.sees('.jf-one .jf-text', 'Reading it on the employer’s site…');
  await page.sees('.jf-one .jf-text h5', 'What you do');
  assert.deepEqual(await page.run("[...document.querySelectorAll('.jf-text > *')].map((one) => [one.tagName, ...[...(one.children.length ? one.children : [one])].map((line) => line.innerText)].join(' | '))"),
    ['H5 | What you do', 'P | Sell boats.\nEvery day.', 'UL | Small <b>boats</b> | Big boats', 'P | Write to us.', 'P | It is longer than that. Press Open advert to read the rest there.'], 'its words, and nothing of its markup');
  assert.equal(await page.run('jumps'), 0, 'nothing moves when they come');
  // Whoever goes through the list asks an employer only for the job where they stay, and going back to one shows it at once.
  const read = reads();
  await page.run("for (const name of ['Staff Nurse', 'Sales Manager', 'Sales Development Representative']) sight('.jf-title', name).click(); 1");
  await page.sees('.jf-one-title', 'Sales Development Representative');
  await page.sees('.jf-one .jf-text h5');
  assert.equal(reads(), read + 1);
  await page.click('.jf-title', 'Office Manager');
  await page.sees('.jf-one-title', 'Office Manager');
  assert.equal(await page.run("Boolean(document.querySelector('.jf-text h5'))"), true, 'it was here a moment ago');
  await page.quiet();
  await page.run('new Promise((done) => { setTimeout(done, 500); })');
  assert.equal(reads(), read + 1);
  // It cannot be read: the reason stands there, and the next look tries again. The last answer is the Worker's own: this site has no Scrape Studio.
  browser.late('admin', advert);
  for (const [status, data, why] of [[503, { error: 'Try again later.' }, 'Try again later. Press Open advert to read it there.'], [200, { why: 'The employer’s site gave no text.' }, 'The employer’s site gave no text.'], [undefined, undefined, 'This employer’s adverts can only be read on its own page. Press Open advert to read it there.']]) {
    browser.answer('admin', advert, status, data);
    await page.click('.jf-title', 'Staff Nurse');
    await page.sees('.jf-one .jf-text', why);
    await page.click('.jf-one .button', 'Close');
    await page.gone('.jf-one');
  }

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
  await page.sees('#jf-list .jf-job', 'On Liam’s list');
  assert.equal(await page.run("Boolean(document.querySelector('#jf-list .jf-tick'))"), false, 'what is on the list has no box to tick');
  // Which part of a customer is open stands in the address. What is taken off can be ticked again.
  await page.click('#jf-fits button', 'Added');
  await address('#jobs-found?customer=liam&show=added');
  await page.reload();
  await page.sees('#jf-fits button[aria-pressed="true"]', 'Added');
  await page.click('#jf-fit-list .button', 'Take off');
  await said('jf-fits-feedback', '1 taken off.');
  await page.click('#jf-fits button', 'All jobs');
  await address('#jobs-found?q=Sales Development Representative, Account Manager&customer=liam&show=all');
  await page.sees('#jf-list .jf-job', 'Skipped');
  await page.sees('#jf-list .jf-tick');
  await page.quiet();
  // A newer list while somebody works in the search: it is offered, and what was ticked and what is shown stay.
  await page.click('#jf-list .jf-tick');
  await save([job('9', 'Sales Development Representative, Evening')]);
  await news();
  await page.sees('.jf-hint', 'The list has changed since you opened it.');
  await found('1 job for Liam Test');
  await page.click('.jf-hint .crm-link', 'Show the new one');
  await found('2 jobs for Liam Test');
  await page.sees('.jf-bar .button', 'Add 1 role');
  await page.gone('.jf-hint', 'The list has changed');
  await save([], [{ id: 'lever:acme:9', url: 'https://jobs.lever.co/acme/9', status: 'closed' }]);
  await page.click('.jf-who .pick-open');
  await page.click('.pick-pop:popover-open .pick-line', 'Everybody');
  await many(35);
  await page.click('.lk-refresh');
  await many(34);

  // ---------- Something changes while somebody looks ----------
  await save([job('7', 'Welder')]);
  await news();
  await page.sees('.jf-hint', 'The list has changed since you opened it.');
  assert.equal((await titles()).includes('Welder'), false, 'nothing moves under the hand of somebody');
  browser.answer('admin', 'GET /api/staff/jobs-found', 503, { error: 'Try again later.' });
  await page.click('.lk-refresh');
  await said('jf-feedback', 'Try again later.');
  assert.equal((await titles()).length, 25, 'and an error keeps what is there');
  browser.answer('admin', 'GET /api/staff/jobs-found');
  await page.click('.lk-refresh');
  await many(35);
  // While another page of Operations is open the news waits, and the list is the new one when somebody comes back.
  await page.run("location.hash = '#customers'");
  await page.gone('#jf-root');
  await save([job('8', 'Lab Technician', { company: 'Acme Labs' })]);
  await news();
  await page.run("location.hash = '#jobs-found'");
  await many(36);

  // ---------- HR emails, tied to the jobs ----------
  await page.click('#jf-tab-people');
  await said('jf-people-found', '4 HR emails at 3 employers');
  await page.click('#jf-people .ff-button', 'With open jobs');
  await said('jf-people-found', '3 HR emails at 2 employers');
  await page.type('#jf-people .jf-what input', 'nora');
  await said('jf-people-found', '1 HR email at 1 employer');
  await page.click('#jf-people .jf-firm .button', '7 open jobs');
  await many(7);
  await page.until("location.hash.includes('speak=any') && location.hash.includes('Labs')", 'the open jobs of that employer, under both of its names and in every language');
  // Somebody new hires there: it is known the next time this part is opened.
  person('finn@acme.ie', 'Acme', 'acme.ie', { name: 'Finn Daly', title: 'Recruiter', kind: 'talent' });
  await news();
  await page.click('#jf-tab-people');
  await page.sees('#jf-people-found', '1 HR email at 1 employer');
  await page.type('#jf-people .jf-what input', 'daly');
  await page.sees('.jf-person', 'finn@acme.ie');
  // An employer whose list has another name than its jobs.
  put("INSERT INTO scrape_sources (board, name, site, agency, chosen, added_at) VALUES ('lever:acme', 'Acme (Ireland)', 'acme.ie', 0, 1, ?)", now);
  await page.click('#jf-tab-employers');
  await page.type('#jf-employers-search input', 'acme');
  await page.click('#jf-employers-search .button', 'Search');
  await page.click('.jf-employer .button', '7 jobs');
  await many(7);

  // ---------- What is read, and how long it is kept ----------
  await page.click('#jf-tab-requests');
  await page.sees('#jf-keep', 'Countries to read');
  assert.deepEqual(await page.run("[...document.querySelectorAll('#jf-keep .pick-chip')].map((one) => one.textContent)"), ['Ireland×', 'United Kingdom×']);
  assert.equal(await page.run("document.querySelector('#jf-keep [name=store]').value"), '7', 'seven days, until somebody changes it');
  // The bakers were shown four days ago for the last time.
  put("UPDATE job_finds SET listed_at = ?1, received_at = ?1, checked_at = ?1 WHERE company = 'Bread Ltd'", new Date(Date.now() - 4 * 86400000).toISOString());
  await page.pick('#jf-keep [name=store]', '5');
  await said('jf-keep-feedback', 'deletes 30 jobs. Until then you can change it back.');
  assert.equal(setting().store, 5);
  await page.pick('#jf-keep [name=store]', '30');
  await page.until("!document.getElementById('jf-keep-feedback').textContent.includes('deletes')", 'taken back');
  assert.equal(setting().store, 30);
  await page.pick('#jf-keep [name=store]', '5');
  await said('jf-keep-feedback', 'deletes 30 jobs');
  // Another country, from the list.
  await page.click('#jf-keep .pick-open');
  await page.type('.pick-pop:popover-open .pick-find', 'germ');
  await page.click('.pick-pop:popover-open .pick-line', 'Germany');
  await page.press('Escape');
  await said('jf-keep-feedback', 'Germany comes with the next reading.');
  assert.deepEqual(setting().keep, ['IE', 'GB', 'DE']);
  // Two settings one after the other, and a third while the first two are on their way: none is lost and none jumps back.
  // And the page reads its start again in between, because a colleague changed something else.
  browser.late('admin', 'POST /api/staff/scrape-keep', 2500);
  await page.pick('#jf-keep [name=days]', '30');
  await page.pick('#jf-keep [name=store]', '14');
  await saved(() => setting().days === 30 && setting().store === 14, 'two at once');
  await page.pick('#jf-keep [name=store]', '5');
  const starts = () => asked().filter((line) => line === 'GET /api/staff/jobs-found').length, startsThen = starts();
  await page.run("window.jumped = new Set(); window.watch = setInterval(() => { const said = [...document.querySelectorAll('#jf-keep select')].map((one) => one.value).join(); if (said !== '30,5,') jumped.add(said); }, 15)");
  await news();
  await saved(() => setting().store === 5, 'the one that was chosen while the answer was on its way');
  assert.ok(starts() > startsThen, 'its start was read in between');
  await page.quiet();
  assert.deepEqual(await page.run('(() => { clearInterval(watch); return [...jumped]; })()'), [], 'nothing jumps back to what it was before');
  assert.deepEqual([setting().days, setting().store], [30, 5]);
  assert.deepEqual(await page.run("[...document.querySelectorAll('#jf-keep select')].map((one) => one.value)"), ['30', '5', '']);
  browser.late('admin', 'POST /api/staff/scrape-keep');
  await page.pick('#jf-keep [name=days]', '60');
  await saved(() => setting().days === 60, 'the age of the adverts');
  // The clearing of the night does what the page said.
  const night = new Date(); night.setUTCHours(3, 15, 0, 0); if (night < new Date()) night.setUTCDate(night.getUTCDate() + 1);
  await P.retention(env, night.toISOString());
  assert.deepEqual([row("SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open'").n, row('SELECT COUNT(*) AS n FROM matches').n], [8, 3], 'the bakers are gone, and the roles of the customers stay');
  // A request says what is wanted and never for whom. What was typed stays when it is refused.
  await page.click('#jf-ask .pick.is-wide .pick-open');
  await page.type('.pick-pop:popover-open .pick-find', 'jobs for eva@example.com');
  await page.press('Enter');
  await page.press('Escape');
  await page.click('#jf-ask .button', 'Ask Scrape Studio');
  await said('jf-ask-feedback', 'Never a customer');
  assert.equal(await page.run("document.querySelector('#jf-ask [name=titles]').value"), 'jobs for eva@example.com');
  assert.equal(row('SELECT COUNT(*) AS n FROM scrape_requests').n, 0);
  // Reading every employer again and again begins with "Start", not with the choice. It ends with the choice.
  await page.pick('#jf-keep [name=repeat]', 'twice');
  await page.sees('#jf-keep-start', 'Every employer is read now, and then on weekdays at 06:30 and 13:00, Irish time.');
  assert.equal(row('SELECT COUNT(*) AS n FROM scrape_requests').n, 0);
  await page.click('#jf-keep-start .button', 'Start');
  await said('jf-keep-feedback', 'Saved. Every employer is being read.');
  await page.gone('#jf-keep-start');
  assert.deepEqual(rows('SELECT kind, repeat, state FROM scrape_requests'), [{ kind: 'project', repeat: 'twice', state: 'waiting' }]);
  await page.pick('#jf-keep [name=repeat]', '');
  await said('jf-keep-feedback', 'Saved. Every employer is read only when somebody asks.');
  assert.deepEqual(rows('SELECT repeat, state FROM scrape_requests'), [{ repeat: null, state: 'cancelled' }]);
  // What was looked for goes into the form of a request.
  await page.goto('/staff?once#jobs-found?q=nurse&where=Cork&way=remote&level=junior');
  await page.click('.jf-nothing .button', 'Ask Scrape Studio');
  assert.deepEqual(await page.run("['titles', 'places', 'levels', 'ways'].map((name) => document.querySelector('#jf-ask [name=' + name + ']').value)"), ['nurse', 'Cork', 'junior', 'remote']);
  await page.sees('#jf-ask .pick-chip', 'Remote jobs');

  // ---------- The other parts open, and nothing went wrong ----------
  await page.click('#jf-tab-employers');
  await page.sees('#jf-employers', 'Scrape Studio reads');
  await page.click('#jf-tab-links');
  await page.sees('#jf-tab-links[aria-pressed="true"]');
  await page.click('#jf-tab-jobs');
  // The page cannot load: nothing can be pressed that would fail, and "Try again" brings all of it.
  browser.answer('admin', 'GET /api/staff/jobs-found', 503, { error: 'Try again later.' });
  await page.goto('/staff?twice#jobs-found');
  await said('jf-feedback', 'Try again later.');
  assert.equal(await page.run("[...document.querySelectorAll('.jf-top .cd-seg button[id]')].every((one) => one.disabled)"), true);
  browser.answer('admin', 'GET /api/staff/jobs-found');
  await page.click('#jf-feedback .button', 'Try again');
  await page.sees('#jf-list .jf-title');
  await page.click('#jf-tab-people');
  await page.sees('#jf-people', 'HR emails at');
  assert.deepEqual(page.problems.filter((line) => !/status of (503|422|404)/.test(line)), [], 'the three answers that were meant to refuse, and nothing else');
  await page.close();

  // ---------- On a phone: a job is a sheet, and Back closes it ----------
  const phone = await browser.open('admin', '/staff#jobs-found?q=sales', { width: 390, height: 844 });
  await phone.sees('.jf-title', 'Sales Manager');
  await phone.quiet();
  const fits = () => phone.run('document.documentElement.scrollWidth <= innerWidth');
  assert.equal(await fits(), true, 'nothing is wider than the phone');
  browser.answer('admin', advert, 200, words);
  await phone.click('.jf-title', 'Sales Manager');
  await phone.sees('.d-sheet', 'Sales Manager');
  await phone.sees('.d-sheet', 'Read from Lever');
  await phone.sees('.d-sheet .jf-text h5', 'What you do');
  assert.match(await phone.run('location.hash'), /job=/);
  assert.equal(await fits(), true);
  await phone.run('history.back()');
  await phone.gone('.d-sheet');
  assert.equal(await phone.run('location.hash'), '#jobs-found?q=sales', 'the search is as it was');
  // Far down in the list the page stays where it is when the job is closed. Another page of Operations closes it too.
  await phone.click('.jf-search .button', 'Find jobs');
  await phone.type('.jf-what input', '');
  await phone.press('Enter');
  await phone.until("document.querySelectorAll('#jf-list .jf-title').length > 5", 'the jobs');
  await phone.run("document.querySelectorAll('#jf-list .jf-title')[5].scrollIntoView({ block: 'center' })");
  const y = await phone.run('scrollY');
  assert.ok(y > 300, 'far down: ' + y);
  await phone.click('#jf-list .jf-job:nth-child(6) .jf-title');
  await phone.sees('.d-sheet', 'Read from');
  await phone.press('Escape');
  await phone.gone('.d-sheet');
  await phone.run('new Promise((done) => { setTimeout(done, 150); })');
  assert.equal(await phone.run('scrollY'), y);
  await phone.click('#jf-list .jf-job:nth-child(6) .jf-title');
  await phone.sees('.d-sheet', 'Read from');
  await phone.run("location.hash = '#customers'");
  await phone.gone('.d-sheet');
  await phone.gone('#jf-root');
  await phone.run("location.hash = '#jobs-found'");
  await phone.click('.ff-button', 'Country');
  await phone.sees('.ff-box:popover-open', 'Ireland');
  const box = await phone.run("(() => { const at = document.querySelector('.ff-box:popover-open').getBoundingClientRect(); return [at.left >= 0, at.right <= innerWidth, at.bottom <= innerHeight]; })()");
  assert.deepEqual(box, [true, true, true], 'the box of a filter stays on the screen');
  await phone.click('.ff-box:popover-open .ff-foot .primary');
  await phone.sideways(async (name) => assert.equal(await fits(), true, name));
  assert.deepEqual(phone.problems, []);
  console.log('Jobs found in a real Chrome: search, filters, address, one job, customers and their languages, HR emails, countries and storage time are right.');
} finally { await browser.close(); }
