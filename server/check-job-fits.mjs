import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Jobs found for a customer's list (server/job-fits.mjs, docs/SCRAPE-STUDIO.md). Part 1: which jobs fit, for many made-up customers. Part 2:
// the step of the 5-minute check. Part 3: the team adds, skips and takes back. Part 4: closed adverts. Fictional people and companies only,
// and at least two customers in every test, so that nothing of one reaches the other.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/job-fits-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { fit: fitJob, person: fitPerson, needles: fitNeedles, words: jfWords, declined: fitDeclinedKeys, tick: jobsFillTick, cron: automationTick };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: does this job fit this customer? ----------
const today = new Date().toISOString().slice(0, 10);
const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const advert = (title, extra = {}) => ({ title, company: 'Acme', place: 'Dublin, Ireland', mode: 'hybrid', level: null, needsLanguage: null, writtenIn: null, visa: null, department: null,
  freshOn: day(2), validUntil: null, ...extra });
const customer = (extra = {}, declined = []) => Object.assign(P.person({ roles: 'Data Analyst', locations: 'Dublin', city: 'Dublin', seniority: 'entry', workModes: '', languages: [], sponsorship: 'no', exclusions: '', skills: '', ...extra }, today), { declined: P.declined(declined) });
// Does the database find it, and what does it score? The title must hold every word of one way to write a wanted title.
const found = (job, person) => P.needles(person).some((words) => words.every((word) => P.words(job.title).includes(word)));
const score = (job, person) => { const fit = P.fit(job, person); return fit.stop ? fit.stop : fit.score; };
const is = (title, person, wanted, extra = {}, text = '') => {
  const job = advert(title, extra), got = score(job, person);
  if (typeof wanted === 'string') assert.equal(got, wanted, title + ' ' + text);
  else assert.ok(typeof got === 'number' && got >= wanted, `${title}: ${got} ${text}`);
  if (typeof wanted === 'number') assert.ok(found(job, person), title + ' is found by its words');
};

// A graduate without experience.
const graduate = customer({ roles: 'Data Analyst, Business Analyst', skills: 'SQL, Excel' });
is('Graduate Data Analyst', graduate, 90, { level: 'graduate' });
is('Data Analyst', graduate, 80);
is('Data Analyst - Pricing & Margin (12 month contract)', graduate, 80);
is('Data & Insights Analyst', graduate, 80);
is('Analyst, Data', graduate, 80);
is('Data Analyst II', graduate, 80, {}, 'one step up');
is('Data Analyst (SQL)', graduate, 90, {}, 'a skill in the title');
is('Senior Data Analyst', graduate, 'level senior');
is('Data Analyst', graduate, 'level senior', { level: 'senior' }, 'the advert says it, the title does not');
is('Head of Data', customer({ roles: 'Data' }), 'level head');
// Other jobs with the same words.
for (const title of ['Data Centre Analyst', 'Data Entry Analyst', 'Data Analyst Recruiter', 'Business Intelligence Analyst', 'Business Analyst Manager']) is(title, graduate, 'another job');
is('Software Engineering Manager', customer({ roles: 'Software Engineer', seniority: 'lead' }), 'another job');
is('Accounts Payable Manager', customer({ roles: 'Account Manager', seniority: 'mid' }), 'another job');
is('Nurse Manager', customer({ roles: 'Nurse', seniority: 'lead' }), 'another job');
// A senior.
const senior = customer({ roles: 'Software Engineer', locations: 'Dublin, Galway', seniority: 'senior', skills: 'Java' });
is('Senior Software Engineer (Java)', senior, 95);
is('Principal Software Developer', senior, 80, { place: 'Galway' }, 'a developer is an engineer, and one step up');
is('Software Engineer', senior, 'level junior', { level: 'junior' });
is('Software Engineer Intern', senior, 'level internship');
// Short forms are found from the long ones and the other way round.
is('SDR, UK Market', customer({ roles: 'Sales Development Representative' }), 80);
is('Business Development Representative', customer({ roles: 'SDR' }), 80);
is('Human Resources Administrator (Maternity Cover)', customer({ roles: 'HR Administrator' }), 80);
is('HR/Payroll Administrator', customer({ roles: 'HR Administrator' }), 80);
is('Front End Developer', customer({ roles: 'Frontend Engineer' }), 80);
// A field and not a job.
const field = customer({ roles: 'Sales, Customer Service', locations: 'Dublin, Cork' });
is('Entry Level Sales Executive', field, 80);
is('Customer Service Representative', field, 75, { place: 'Cork' });
is('Sales Manager', field, 0);
assert.ok(P.fit(advert('Sales Manager'), field).score < 70, 'a manager of the field is not close enough');
// Somebody who needs sponsorship: what the advert does not say is no refusal.
const needs = customer({ roles: 'Software Engineer', locations: 'Anywhere in Ireland', sponsorship: 'needs' });
is('Software Engineer', needs, 'no sponsorship', { visa: 'refuses' });
is('Software Engineer', senior, 80, { visa: 'refuses' }, 'who needs none is not kept from it');
assert.ok(P.fit(advert('Software Engineer'), needs).why.includes('Sponsorship not stated'));
assert.ok(P.fit(advert('Software Engineer', { visa: 'offers' }), needs).why.includes('Offers sponsorship'));
// Languages.
const german = customer({ languages: [{ language: 'German', level: 'C1' }, { language: 'French', level: 'A2' }] });
is('Data Analyst', graduate, 'asks for German', { needsLanguage: 'de' });
is('Data Analyst', german, 80, { needsLanguage: 'de nl' }, 'one of several is enough');
is('Data Analyst', german, 'asks for French', { needsLanguage: 'fr' }, 'the first steps are not enough');
is('Multilingual Data Analyst', german, 80, { needsLanguage: 'xx' });
is('Multilingual Data Analyst', graduate, 'asks for another language', { needsLanguage: 'xx' });
is('Data Analyst', graduate, 'written in German', { writtenIn: 'de' });
is('Data Analyst', graduate, 80, { writtenIn: 'de en' });
// An older Scrape Studio does not send the languages: the title says enough to be careful.
is('Data Analyst (German speaking)', graduate, 'asks for German');
is('Data Analyst (m/w/d)', graduate, 'written in German');
is('Data Analyst (m/w/d)', german, 80);
is('Data Analyst H/F', graduate, 'written in French');
is('Data Analyst (m/f/d)', graduate, 80);
is('Irish Tax Accountant', customer({ roles: 'Tax Accountant' }), 80, {}, 'Irish is the country here');
// Titles in another language are found when the customer wishes for them in it.
const berlin = customer({ roles: 'Datenanalyst, Chargé de clientèle', locations: 'Berlin, Paris', city: 'Berlin', languages: [{ language: 'German', level: 'native' }, { language: 'French', level: 'B2' }] });
is('Datenanalyst (m/w/d)', berlin, 80, { place: 'Berlin', writtenIn: 'de' });
is('Chargé de clientèle H/F', berlin, 80, { place: 'Paris', writtenIn: 'fr' });
// Places.
is('Data Analyst', graduate, 'another place', { place: 'Cork, Ireland' });
is('Data Analyst', customer({ relocate: 'yes' }), 70, { place: 'Cork, Ireland' }, 'they would move');
is('Data Analyst', customer({ relocate: 'yes' }), 'another place', { place: 'Berlin, Germany' });
is('Data Analyst', graduate, 'another place', { place: 'Dublin, Ohio' });
is('Data Analyst', graduate, 80, { place: 'Dublin / London / Berlin' });
is('Data Analyst', graduate, 70, { place: 'Ireland' }, 'which town is not said');
is('Data Analyst', graduate, 70, { place: null, mode: null });
is('Data Analyst', customer({ locations: 'Ireland' }), 80, { place: 'Galway' });
is('Data Analyst', customer({ locations: 'Ireland' }), 'another place', { place: 'Belfast, Northern Ireland' });
is('Data Analyst', customer({ locations: 'Anywhere' }), 80, { place: 'Toronto, Canada' });
// Remote.
is('Data Analyst', graduate, 80, { place: 'Remote, Ireland', mode: 'remote' });
is('Data Analyst', graduate, 80, { place: 'Remote - EMEA', mode: 'remote' });
is('Data Analyst', graduate, 'remote in another country', { place: 'United States', mode: 'remote' });
const remote = customer({ workModes: 'Remote' });
is('Data Analyst', remote, 'not remote');
is('Data Analyst', remote, 70, { mode: null }, 'the advert does not say');
is('Data Analyst (Remote)', remote, 80, { mode: null });
// Abroad.
const london = customer({ roles: 'Marketing Manager', locations: 'London', city: 'London', seniority: 'senior' });
is('Senior Marketing Manager', london, 90, { place: 'London, United Kingdom' });
is('Senior Marketing Manager', london, 'another place');
is('Senior Marketing Manager', london, 'another place', { place: 'London, Ontario' });
// Left out, too late, old.
is('Data Analyst', customer({ exclusions: 'Acme Ltd; Meta' }), 'employer left out');
is('Data Analyst', customer({ exclusions: 'Acme Ltd; Meta' }), 80, { company: 'Metalworks' }, 'Metalworks is not Meta');
is('Data Analyst', customer({ exclusions: 'Acme Ltd; Meta' }), 'employer left out', { company: 'Meta Platforms Ireland' });
is('Data Analyst', graduate, 'past its date', { validUntil: day(1) });
is('Data Analyst', graduate, 80, { validUntil: today });
const dated = (back) => P.fit(advert('Data Analyst', { freshOn: day(back) }), graduate).score;
assert.deepEqual([dated(1) - dated(20), dated(1) - dated(60)], [2, 5]);
// What the team said no to before.
const minus = (reason, role, job = {}) => P.fit(advert('Data Analyst'), graduate).score - P.fit(advert('Data Analyst', job), customer({ roles: 'Data Analyst, Business Analyst' }, [{ company: 'Else', location: 'Dublin', reason, ...role }])).score;
assert.deepEqual([minus('field', { role: 'Data Analyst' }), minus('field', { role: 'Business Analyst' }), minus('employer', { role: 'Cook', company: 'Acme Limited' }), minus('employer', { role: 'Data Analyst' }),
  minus('pay', { role: 'Data Analyst' }), minus('location', { role: 'Data Analyst' }), minus('location', { role: 'Data Analyst', location: 'Cork' })], [25, 0, 25, 0, 10, 15, 0]);
// The parts add up to 100 at most, and the reasons are short.
const best = P.fit(advert('Graduate Data Analyst', { level: 'graduate', department: 'SQL team' }), graduate);
assert.deepEqual(best, { score: 100, why: ['Title fits', 'Level: graduate', 'Dublin', 'Skill: SQL'] });
assert.deepEqual(P.fit(advert('Data Analyst', { place: '', mode: '' }), graduate).why, ['Title fits', 'Level not stated', 'Place not stated']);
// Nothing on the form breaks it.
const empty = P.person({}, today);
assert.deepEqual(P.needles(empty), []);
assert.equal(P.fit(advert('Data Analyst'), empty).stop, 'another job');
for (const odd of ['', '---', '()', '&', 'x'.repeat(400), '数据分析师', '🙂']) assert.ok(P.fit(advert(odd), graduate).stop);
assert.ok(P.needles(customer({ roles: Array.from({ length: 40 }, (_, i) => 'Role number' + i).join(', ') })).length <= 8, 'at most eight wishes');


// ---------- Part 2: the step of the 5-minute check ----------
const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0, asked = [];
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    if (indexed.length) assert.equal(Math.max(...[...this.query.matchAll(/\?(\d+)/g)].map((hit) => Number(hit[1]))), args.length, 'as many values as the highest number: ' + this.query.slice(0, 80));
    return new Statement(query, indexed.length ? indexed : args);
  }
  read() {
    asked.push(this);
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  first() { calls++; asked.push(this); return sql.prepare(this.query).get(...this.args) || null; }
  all() { calls++; return this.read(); }
  run() { calls++; return this.read(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls++;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, BACKUPS: {}, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
globalThis.fetch = async () => new Response('{}', { status: 200 });
const put = (query, ...args) => sql.prepare(query).run(...args);
const rows = (query, ...args) => sql.prepare(query).all(...args).map((row) => ({ ...row }));
const count = (query, ...args) => rows(query, ...args)[0].n;
let clock = Date.now() - 86400000; // Everything below happens on one made-up day that moves on by itself.
const time = (minutes = 0) => new Date(clock += minutes * 60000).toISOString();
const irish = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date(ms));

// Customers with a paid service that is on. profile: what they confirmed.
function person(id, profile = {}, { mode = 'active', service = 'application-support', running = 1, ends = '2199-01-01' } = {}) {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, id + '@example.com', time());
  put('INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, ?, ?, ?)', id, mode, 'cv-' + id,
    JSON.stringify({ name: 'Marked Name ' + id, roles: 'Data Analyst', locations: 'Dublin', city: 'Dublin', seniority: 'entry', workModes: '', languages: [], sponsorship: 'no', exclusions: '', skills: '', visaExpiry: '', ...profile }), time());
  if (service) put(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, ?, '2026-01-01', ?, 'owner@example.com', ?, 'owner@example.com', ?)`, 's-' + id, id, service, ends, time(), time());
  put('INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, updated_by, updated_at) VALUES (?, ?, 8, ?, ?, ?)', id, running, time(), 'owner@example.com', time());
}
// An advert as Scrape Studio sends it, straight into the table: what happens on the way is tested in check-scrape-studio.mjs.
let number = 0;
function find(title, extra = {}) {
  number++;
  const job = { company: 'Employer ' + number, place: 'Dublin, Ireland', mode: 'hybrid', url: 'https://jobs.example.com/' + number, level: null, visa: null, until: null, status: 'open', ...extra };
  put(`INSERT INTO job_finds (id, link, studio_id, title, company, place, mode, url, fresh_on, title_words, more_words, level, visa, valid_until, status, sent_by, received_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, 'scrape-studio', ?, ?)`,
    number, job.url, 'x:' + number, title, job.company, job.place, job.mode, job.url, day(1), P.words(title), job.level, job.visa, job.until, job.status, time(), time());
  return number;
}
// One run, and how many calls and written rows it took.
let used = 0;
async function tick(minutes = 5) {
  calls = 0;
  const written = count('SELECT total_changes() AS n'), result = await P.tick(env, time(minutes));
  used = calls;
  assert.ok(calls <= 8, 'the step may use 8 calls, used ' + calls);
  return { result, wrote: count('SELECT total_changes() AS n') - written };
}
const suggested = (id, state = 'suggested') => rows('SELECT j.title FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ? AND f.state = ? ORDER BY f.job_id', id, state).map((row) => row.title);

person('anna');
person('ben', { roles: 'Nurse', locations: 'Cork', city: 'Cork' }, { service: 'job-search' });
assert.deepEqual([(await tick()).result, used], [null, 1], 'no jobs yet: one call');
find('Data Analyst');
find('Graduate Data Analyst', { level: 'graduate' });
find('Senior Data Analyst');
find('Staff Nurse', { place: 'Cork' });
find('Registered Nurse', { place: 'Galway' });
find('Warehouse Operative');
assert.equal((await P.tick(env, time())), null, 'a job that is not a minute old waits for the next run');
let run = await tick();
assert.deepEqual(run.result, { customers: 2, suggested: 3, added: 0 });
assert.deepEqual([suggested('anna'), suggested('ben')], [['Data Analyst', 'Graduate Data Analyst'], ['Staff Nurse']], 'each customer gets their own');
assert.equal(count('SELECT COUNT(*) AS n FROM matches'), 0, 'a suggestion is no role');
assert.equal(count("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Jobs found suggested for customers' AND candidate_id IS NULL"), 1);
assert.ok(!/anna|ben|Marked/.test(JSON.stringify(rows("SELECT subject_id, details FROM staff_activity WHERE action LIKE 'Jobs found%'"))), 'the line of a run names nobody');
assert.deepEqual(rows("SELECT f.score, f.why_json AS why, f.changed_by AS who FROM job_fits f WHERE f.candidate_id = 'anna' ORDER BY f.score DESC").map((row) => [row.score > 90, JSON.parse(row.why)[0], row.who]), [[true, 'Title fits', 'system'], [false, 'Title fits', 'system']]);
await tick(); // the line of the last run itself
asked = [];
run = await tick();
assert.deepEqual([run.result, used, run.wrote], [null, 1, 0], 'nothing new: one call and nothing written');
// ... and those reads touch a few rows, not a table.
for (const { query, args } of asked) assert.ok(!sql.prepare('EXPLAIN QUERY PLAN ' + query).all(...args).some((row) => /^SCAN (staff_activity|job_finds|automation_state|matches)/.test(row.detail)), query);
// Another line in the log without a customer costs one more read and the mark.
put("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at) VALUES ('t1', 'staff', 'o', 'owner@example.com', 'Created task', 't', ?)", time());
assert.deepEqual([(await tick()).result, used], [{ customers: 0, suggested: 0, added: 0 }, 3]);
assert.deepEqual([(await tick()).result, used], [null, 1]);

// The same advert twice, a job that is on the list already and a role they said no to are not suggested.
const profileOf = (id, change) => put("UPDATE application_permissions SET revision = revision + 1, profile_json = json_patch(profile_json, ?) WHERE candidate_id = ?", JSON.stringify(change), id);
const said = (id) => put(`INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES (?, 'customer', ?, ?, 'Details saved', ?, ?, ?)`, 't' + clock + id, id, id, id, time(), id);
const twin = find('Data Analyst', { company: 'Twin Ltd' });
find('Data Analyst', { company: 'Twin Ltd', url: 'https://boards.example.net/twin' });
const listed = find('Data Analyst', { company: 'Listed Ltd' });
put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m-listed', 'anna', 'Listed Ltd', 'Data Analyst', 'Dublin', ?, '', ?)", 'https://jobs.example.com/' + listed, time());
await tick();
assert.equal(count("SELECT COUNT(*) AS n FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = 'anna' AND j.company = 'Twin Ltd'"), 1, 'one of two adverts for one job');
assert.equal(count("SELECT COUNT(*) AS n FROM job_fits WHERE candidate_id = 'anna' AND job_id = ?", listed), 0);

// Who is looked after: active, a paid service that is not over, not paused, not leaving, their permission not over. Nobody else is read or written.
person('paused', {}, { mode: 'paused' });
person('stopped', {}, { running: 0 });
person('ended', {}, { ends: '2026-02-01' });
person('free', {}, { service: '' });
person('expired', { visaExpiry: '2026-01-31' });
person('leaving');
put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('leaving', ?)", time());
person('noroles', { roles: '' });
find('Data Analyst', { company: 'For everybody' });
for (let i = 0; i < 4; i++) await tick();
for (const id of ['paused', 'stopped', 'ended', 'free', 'expired', 'leaving', 'noroles']) assert.deepEqual([suggested(id), id === 'noroles' || !count('SELECT COUNT(*) AS n FROM automation_state WHERE key = ?', 'jobs-fill:' + id)], [[], true], id);
// Back on: they are looked after from the first open job on.
put("UPDATE application_permissions SET mode = 'active', revision = revision + 1 WHERE candidate_id = 'paused'");
said('paused');
await tick();
assert.ok(suggested('paused').length >= 3 && suggested('paused').includes('Graduate Data Analyst'));

// Up to four at a time, the longest waiting first, and the rest in the next run.
for (const id of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']) person(id);
find('Data Analyst', { company: 'Newest' });
const looked = () => rows("SELECT key FROM automation_state WHERE key LIKE 'jobs-fill:%' AND updated_at = ?", new Date(clock).toISOString()).map((row) => row.key.slice(10)).sort();
await tick();
assert.deepEqual(looked(), ['c1', 'c2', 'c3', 'c4']);
await tick();
assert.equal(looked().length, 4);
assert.ok(looked().includes('c5') && looked().includes('c6'));
for (let i = 0; i < 3; i++) await tick();
for (const id of ['anna', 'paused', 'c1', 'c5']) assert.ok(rows("SELECT j.company FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ?", id).some((row) => row.company === 'Newest'), id);
assert.equal((await tick()).result, null, 'and then it is quiet again');

// More jobs than one run can look at: the next runs go on where it stopped, and none is left out.
for (let i = 0; i < 90; i++) find('Data Analyst', { company: 'Many ' + i });
for (let i = 0; i < 40 && (await tick()).result; i++);
for (const id of ['anna', 'c1', 'c6']) assert.equal(count("SELECT COUNT(*) AS n FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ? AND j.company LIKE 'Many %'", id), 90, id);
// A job that changes is looked at again: now it says the level.
put("UPDATE job_finds SET level = 'junior', title = 'Junior Nurse', title_words = ' junior nurse ', place = 'Cork', updated_at = ? WHERE company = 'Employer 6'", time());
await tick();
for (let i = 0; i < 4; i++) await tick();
assert.ok(suggested('ben').includes('Junior Nurse'));

// Changed wishes: what was suggested goes, what the team did with a job stays.
put("UPDATE job_fits SET state = 'skipped' WHERE candidate_id = 'c1' AND job_id = ?", twin);
profileOf('c1', { roles: 'Nurse', locations: 'Cork', city: 'Cork' });
said('c1');
run = await tick();
assert.deepEqual([suggested('c1'), suggested('c1', 'skipped'), run.result.customers], [['Staff Nurse', 'Junior Nurse'], ['Data Analyst'], 1]);
assert.ok(suggested('c2').length > 90, 'nobody else changes');
// Another lowest fit for one customer, and "Off".
const setting = (id, values) => { put(`INSERT INTO engine_settings (candidate_id, settings_json, updated_by, updated_at) VALUES (?, ?, 'owner@example.com', ?) ON CONFLICT(candidate_id) DO UPDATE SET settings_json = excluded.settings_json`, id, JSON.stringify(values), time()); said(id); };
setting('c2', { 'schedule.min_fit': 90 });
await tick();
assert.deepEqual([...new Set(suggested('c2'))], ['Graduate Data Analyst']);
setting('c2', { 'gh.jobs': 'off' });
await tick();
assert.deepEqual([suggested('c2'), suggested('c3').length > 90], [[], true]);

// An advert whose last day is over leaves the suggestions the next day.
const short = find('Data Analyst', { company: 'Short', until: irish(clock) });
for (let i = 0; i < 5; i++) await tick();
assert.equal(count("SELECT COUNT(*) AS n FROM job_fits WHERE job_id = ? AND state = 'suggested'", short) > 0, true);
await tick(24 * 60);
assert.equal(count("SELECT COUNT(*) AS n FROM job_fits WHERE job_id = ? AND state = 'suggested'", short), 0);
for (let i = 0; i < 5; i++) await tick();

// "Add" is a choice of the team and off for everybody. On, for one customer: the day's number of roles and not one more, without a decision
// and without a CV, and never a job that enough other customers have.
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE source = 'Jobs found'"), 0);
const shared = rows("SELECT j.url, j.id FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = 'c3' ORDER BY f.score DESC, f.job_id LIMIT 1")[0];
for (const [index, id] of ['c4', 'c5', 'c6'].entries()) put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, ?, 'x', 'Data Analyst', 'Dublin', ?, '', ?)", 'same' + index, id, shared.url, time());
setting('c3', { 'gh.jobs': 'add', 'gh.jobs_most': 5 });
run = await tick();
assert.equal(run.result.added, 5);
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'c3' AND url = ?", shared.url), 0, 'three others have it');
assert.deepEqual(rows("SELECT DISTINCT m.decision, m.closed_at AS closed, q.state, m.candidate_id AS id FROM matches m LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE m.source = 'Jobs found'"), [{ decision: 'pending', closed: null, state: 'ready-to-decide', id: 'c3' }]);
assert.equal(count("SELECT COUNT(*) AS n FROM application_cv_versions"), 0);
find('Data Analyst', { company: 'Later that day' });
for (let i = 0; i < 4; i++) await tick();
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'c3'"), 5, 'the day has its number');
await tick(24 * 60);
for (let i = 0; i < 3; i++) await tick();
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'c3'"), 10, 'the next day has its own');
put("UPDATE applydesk_autopilot SET daily_cap = 2 WHERE candidate_id = 'c3'");
await tick(24 * 60);
for (let i = 0; i < 3; i++) await tick();
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'c3'"), 10, 'enough roles wait for a decision: none is added');

console.log('Jobs for a customer: which jobs fit and the step of the 5-minute check are right.');
