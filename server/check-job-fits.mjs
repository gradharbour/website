import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Jobs found for a customer's list (server/job-fits.mjs, docs/SCRAPE-STUDIO.md). Part 1: which jobs fit, for many made-up customers. Part 2:
// the step of the 5-minute check. Part 3: the team adds, skips and takes back. Part 4: closed adverts. Fictional people and companies only,
// and at least two customers in every test, so that nothing of one reaches the other.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/job-fits-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { fit: fitJob, person: fitPerson, needles: fitNeedles, words: jfWords, declined: fitDeclinedKeys, tick: jobsFillTick, sieve: fitSieve, forCustomer: fitJobsFor };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: does this job fit this customer? ----------
const today = new Date().toISOString().slice(0, 10);
const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const advert = (title, extra = {}) => ({ title, company: 'Acme', place: 'Dublin, Ireland', way: 'hybrid', level: null, speaks: null, speaksPlus: null, writtenIn: null, visa: null, department: null,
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
is('Business Development Executive', customer({ roles: 'Business Development Representative' }), 80);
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
is('Data Analyst', graduate, 'asks for German', { speaks: 'de' });
is('Data Analyst', german, 80, { speaks: 'de/nl' }, 'one of several is enough');
is('Data Analyst', german, 'asks for French (theirs is A2)', { speaks: 'fr' }, 'the first steps are not enough');
// An advert that needs several languages needs all of them: most people do not have both.
is('Data Analyst', german, 'asks for Dutch', { speaks: 'de nl' });
is('Data Analyst', german, 'asks for French (theirs is A2) or Dutch', { speaks: 'de fr/nl' });
is('Data Analyst', graduate, 'asks for German, and French or Dutch', { speaks: 'de fr/nl' });
const both = customer({ languages: [{ language: 'German', level: 'native' }, { language: 'Dutch', level: 'B2' }, { language: 'Spanish', level: 'B1' }, { language: 'Cantonese', level: 'C2' }] });
is('Data Analyst', both, 80, { speaks: 'de nl' });
is('Data Analyst', both, 80, { speaks: 'de fr/nl' });
assert.ok(P.fit(advert('Data Analyst', { speaks: 'de nl' }), both).why.includes('German and Dutch listed'));
is('Data Analyst', both, 'asks for Spanish (theirs is B1)', { speaks: 'es' }, 'it counts from B2 on');
is('Data Analyst', both, 'asks for Chinese', { speaks: 'zh' }, 'Cantonese is another language than Mandarin');
is('Data Analyst', both, 80, { speaks: 'yue/zh' });
// Only a plus: it keeps nobody away, and whoever speaks it fits a little better.
is('Data Analyst', graduate, 80, { speaks: '', speaksPlus: 'de' });
const plain = P.fit(advert('Data Analyst', { speaks: '' }), german), better = P.fit(advert('Data Analyst', { speaks: '', speaksPlus: 'de es' }), german);
assert.equal(better.score, Math.min(100, plain.score + 3));
assert.ok(better.why.includes('German is a plus') && !plain.why.some((why) => why.includes('German')));
is('Multilingual Data Analyst', german, 80, { speaks: 'xx' });
is('Multilingual Data Analyst', graduate, 'asks for another language', { speaks: 'xx' });
is('Data Analyst', graduate, 'written in German', { writtenIn: 'de' });
is('Data Analyst', graduate, 80, { writtenIn: 'de en' });
// Its advert was not read yet: the title says enough to be careful.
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
is('Data Analyst', graduate, 70, { place: null, way: null });
is('Data Analyst', customer({ locations: 'Ireland' }), 80, { place: 'Galway' });
is('Data Analyst', customer({ locations: 'Ireland' }), 'another place', { place: 'Belfast, Northern Ireland' });
is('Data Analyst', customer({ locations: 'Anywhere' }), 80, { place: 'Toronto, Canada' });
// Remote.
is('Data Analyst', graduate, 80, { place: 'Remote, Ireland', way: 'remote' });
is('Data Analyst', graduate, 80, { place: 'Remote - EMEA', way: 'remote' });
is('Data Analyst', graduate, 'remote in another country', { place: 'United States', way: 'remote' });
const remote = customer({ workModes: 'Remote' });
is('Data Analyst', remote, 'not remote');
is('Data Analyst', remote, 70, { way: null }, 'the advert does not say');
is('Data Analyst (Remote)', remote, 80, { way: null });
// Abroad.
const london = customer({ roles: 'Marketing Manager', locations: 'London', city: 'London', seniority: 'senior' });
is('Senior Marketing Manager', london, 90, { place: 'London, United Kingdom' });
is('Senior Marketing Manager', london, 'another place');
is('Senior Marketing Manager', london, 'another place', { place: 'London, Ontario' });
// The form is free text, and people do not write a list the way a computer wants it. Every line here found nothing, or everything, on 25 Dec 2026.
const names = (roles) => customer({ roles }).roles.map((role) => role.name);
assert.deepEqual(names('Data Analyst / Business Analyst'), ['Data Analyst', 'Business Analyst']);
assert.deepEqual(names('Data/Business Analyst'), ['Data Analyst', 'Business Analyst']);
assert.deepEqual(names('Software Engineer or Developer'), ['Software Engineer', 'Software Developer']);
assert.deepEqual(names('Data Analyst or Accountant'), ['Data Analyst', 'Accountant'], 'an accountant is a job of its own');
assert.deepEqual(names('HR / Recruitment, Sales and Marketing'), ['HR', 'Recruitment', 'Sales', 'Marketing']);
assert.deepEqual(names('Health and Safety Officer, Learning & Development'), ['Health and Safety Officer', 'Learning & Development'], 'one field with two words');
assert.deepEqual(names('Data Analyst (SQL, Python), Nurse'), ['Data Analyst', 'Nurse'], 'what stands in brackets is no job');
is('Business Analyst', customer({ roles: 'Data/Business Analyst' }), 80);
is('Python Developer', customer({ roles: 'Data Analyst (SQL, Python)' }), 'another job');
is('Sales Development Representative', customer({ roles: 'Sales Development Representative (SDR)' }), 80);
is('Graduate Data Analyst', customer({ roles: 'Entry level Data Analyst' }), 80, {}, 'the level is not a word of the title');
is('Graduate Data Analyst', customer({ roles: 'Data Analyst (entry level)', seniority: '' }), 85);
is('Head of Marketing', customer({ roles: 'Head of Marketing', seniority: 'lead' }), 80);
is('Digital Marketing Executive', customer({ roles: 'Jobs in marketing' }), 75);
is('Barista', customer({ roles: 'Barista' }), 80);
is('Barista Trainer', customer({ roles: 'Barista' }), 'another job');
// One word that a hundred kinds of jobs end with is no wish: it would suggest all of them.
for (const roles of ['Manager', 'Engineer', 'Analyst', 'Graduate programme', 'Internship']) {
  assert.deepEqual([names(roles), customer({ roles }).tooWide], [[], [roles]]);
  is('Sales Manager', customer({ roles }), 'another job');
}
assert.deepEqual([names('Developer, Data Analyst'), customer({ roles: 'Developer, Data Analyst' }).tooWide], [['Data Analyst'], ['Developer']]);
// With a level it is one, for the adverts that say that level. And "Administrator" is a job of its own (it is on the team's list of roles).
const graduates = customer({ roles: 'Graduate Engineer' });
is('Graduate Civil Engineer', graduates, 80);
is('Civil Engineer', graduates, 80, { level: 'graduate' });
is('Civil Engineer', graduates, 'another job');
is('Office Administrator', customer({ roles: 'Administrator' }), 80);
const { ROLES } = await import('../dist/staff-lists.js');
for (const roles of ROLES) is(roles, customer({ roles }), 80, { level: null }, 'every role on the team’s list finds itself');
// Places, the same.
for (const locations of ['Greater Dublin', 'Greater Dublin Area', 'Dublin 2', 'Dublin City', 'Dublin City Centre', 'Co. Dublin', 'County Dublin', 'Dublin and surrounding areas', 'Dublin or remote', 'Dublin/Cork', 'Cork & Dublin', 'South Dublin', 'Dublin (preferred)', 'All of Ireland', 'Ireland (any county)', 'Anywhere in Ireland', 'Republic of Ireland']) {
  is('Data Analyst', customer({ locations }), 85, {}, 'for ' + locations);
  is('Data Analyst', customer({ locations }), 'another place', { place: 'Berlin, Germany' }, 'for ' + locations);
}
for (const place of ['Sandyford', 'Blanchardstown', 'D\u00fan Laoghaire', 'Grand Canal Dock', 'Swords, Ireland']) is('Data Analyst', graduate, 85, { place }, 'in ' + place);
is('Data Analyst', customer({ locations: 'Dublin, Ireland' }), 'another place', { place: 'Cork, Ireland' }, 'the country only says which Dublin');
is('Data Analyst', customer({ locations: 'Ireland, Dublin' }), 85, { place: 'Cork, Ireland' });
is('Data Analyst', customer({ locations: 'Dublin, open to relocate' }), 70, { place: 'Cork, Ireland' });
is('Data Analyst', graduate, 'another place', { place: 'Dublin, CA' }, 'California');
is('Data Analyst', graduate, 'another place', { place: 'Dublin, OH' });
is('Data Analyst', graduate, 75, { place: 'Multiple locations' });
is('Data Analyst', graduate, 'another place', { place: 'Multiple locations, India' });
is('Data Analyst', graduate, 75, { place: 'UK or Ireland' }, 'which town is not said');
is('Data Analyst', graduate, 85, { place: 'UK or Ireland', way: 'remote' });
is('Data Analyst', customer({ locations: 'Paris', city: 'Paris' }), 85, { place: 'Paris, Île-de-France' });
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
assert.deepEqual(P.fit(advert('Data Analyst', { place: '', way: '' }), graduate).why, ['Title fits', 'Level not stated', 'Place not stated']);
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
let clock = Date.parse(new Date(Date.now() - 86400000).toISOString().slice(0, 10) + 'T06:00:00Z'); // Everything below happens on one made-up day that moves on by itself. It begins early: no midnight comes in between.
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
  const job = { company: 'Employer ' + number, place: 'Dublin, Ireland', way: 'hybrid', url: 'https://jobs.example.com/' + number, level: null, visa: null, until: null, status: 'open', fresh: day(1), ...extra };
  put(`INSERT INTO job_finds (id, link, studio_id, title, company, place, way, url, fresh_on, title_words, more_words, level, visa, valid_until, status, sent_by, received_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scrape-studio', ?, ?)`,
    number, job.url, 'x:' + number, title, job.company, job.place, job.way, job.url, job.fresh, P.words(title), P.words(job.company, job.place), job.level, job.visa, job.until, job.status, time(), time());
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
put("UPDATE job_finds SET level = 'junior', title = 'Junior Nurse', title_words = ' junior nurse ', more_words = ' employer 6 cork ', place = 'Cork', updated_at = ? WHERE company = 'Employer 6'", time());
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
// Somebody is deleted while a run is on its way: it writes nothing about them any more, also not that they were compared.
person('cut');
find('Data Analyst', { company: 'In between' });
time(5);
{
  const batch = DB.batch;
  let sent = 0;
  DB.batch = (list) => {
    if (++sent === 4) for (const query of ["DELETE FROM automation_state WHERE key = 'jobs-fill:cut'", "DELETE FROM applydesk_autopilot WHERE candidate_id = 'cut'", "DELETE FROM customer_services WHERE candidate_id = 'cut'", "DELETE FROM application_permissions WHERE candidate_id = 'cut'", "DELETE FROM candidates WHERE id = 'cut'"]) put(query);
    return batch(list);
  };
  try { await P.tick(env, time(5)); } finally { DB.batch = batch; }
  assert.ok(sent >= 4);
}
assert.deepEqual([suggested('cut'), rows("SELECT key FROM automation_state WHERE key LIKE 'jobs-fill:cut%'")], [[], []], 'nothing of somebody who was deleted in the meantime');
for (let i = 0; i < 4; i++) await tick();
// Another lowest fit for one customer, and "Off".
const setting = (id, values) => { put(`INSERT INTO engine_settings (candidate_id, settings_json, updated_by, updated_at) VALUES (?, ?, 'owner@example.com', ?) ON CONFLICT(candidate_id) DO UPDATE SET settings_json = excluded.settings_json`, id, JSON.stringify(values), time()); said(id); };
setting('c2', { 'schedule.min_fit': 90 });
await tick();
assert.deepEqual([...new Set(suggested('c2'))], ['Graduate Data Analyst']);
setting('c2', { 'gh.jobs': 'off' });
await tick();
assert.deepEqual([suggested('c2'), suggested('c3').length > 90], [[], true]);

// The switches of the sites we only take links of: off, a job that was found there is left out, also one that was suggested before. On again, it is back.
const linked = find('Data Analyst', { company: 'Linked', url: 'https://ie.linkedin.com/jobs/view/77' }), near = find('Data Analyst', { company: 'Near', url: 'https://jobs.notlinkedin.com/78' });
const links = () => rows("SELECT job_id AS id FROM job_fits WHERE candidate_id = 'c3' AND state = 'suggested' AND job_id IN (?, ?)", linked, near).map((row) => row.id);
for (let i = 0; i < 5; i++) await tick();
assert.deepEqual(links(), [linked, near]);
for (const [off, left] of [[false, [near]], [true, [linked, near]]]) {
  setting('c3', { 'sources.sites.linkedin.on': off });
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(links(), left, 'LinkedIn ' + (off ? 'on' : 'off'));
}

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
// Roles that waited too long for a CV hold no place: fresh jobs come in again. And an advert older than the days of this customer never does.
const ago = (days) => new Date(clock - days * 86400000).toISOString();
put("UPDATE matches SET created_at = ? WHERE candidate_id = 'c3'", ago(9));
setting('c3', { 'gh.jobs': 'add', 'gh.jobs_most': 5, 'gh.job_days': 3 });
const stale = find('Data Analyst', { company: 'Stale Advert', fresh: ago(4).slice(0, 10) }), brandNew = find('Data Analyst', { company: 'Brand New Advert', fresh: ago(0).slice(0, 10) });
for (let i = 0; i < 4; i++) await tick();
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'c3'"), 15, 'old roles do not keep fresh jobs out');
put("UPDATE applydesk_autopilot SET daily_cap = 8 WHERE candidate_id = 'c3'");
await tick(24 * 60);
for (let i = 0; i < 4; i++) await tick();
assert.equal(count("SELECT COUNT(*) AS n FROM job_fits WHERE candidate_id = 'c3' AND state = 'added' AND job_id = ?", brandNew), 1, 'of jobs that fit alike the newest goes first');
assert.equal(count("SELECT COUNT(*) AS n FROM job_fits WHERE candidate_id = 'c3' AND job_id = ?", stale), 0, 'older than 3 days');
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'c3' AND company = 'Stale Advert'"), 0);

// The database sorts out only what the score would stop too: 9 kinds of customers, 24 titles in 22 places, asked both ways.
{
  sql.exec('BEGIN');
  sql.exec('DELETE FROM job_fits');
  sql.exec('DELETE FROM job_finds');
  const titles = ['Data Analyst', 'Senior Data Analyst', 'Data Analyst Intern', 'Graduate Data Analyst', 'Junior Data Analyst', 'Data Analyst II', 'Lead Data Analyst', 'Principal Data Analyst', 'Head of Data Analyst Team', 'Trainee Data Analyst',
    'Junior/Senior Data Analyst', 'Data Analyst (Remote)', 'Entry Level Data Analyst', 'Data Analyst, Lead Generation', 'Senior Graduate Data Analyst', 'Director, Data Analyst', 'Data Analyst Internship', 'Sr Data Analyst', 'Data Analyst - Hybrid', 'Mid Level Data Analyst', 'Experienced Data Analyst'];
  const places = ['', 'Dublin', 'Dublin, Ireland', 'Dublin, Ohio', 'Cork', 'Cork, Ireland', 'Cork or Dublin', 'Ireland', 'Remote', 'Remote, Ireland', 'Remote, United States', 'Europe', 'London', 'Belfast, Northern Ireland', 'München', 'Berlin, Germany', 'Germany', 'Hybrid', 'On site', 'Springfield', 'Dublin 2', 'Galway / London', 'Sandyford', 'Little Island', 'Multiple locations', 'Nationwide', 'Dublin, CA', 'UK or Ireland', 'Paris, Île-de-France'];
  for (const title of titles) for (const place of places) for (const way of [null, 'remote', 'hybrid', 'office']) for (const level of [null, ...(place === 'Dublin' ? ['intern', 'senior', 'lead', 'junior'] : [])]) find(title, { place, way, level });
  const everyJob = rows('SELECT id, title, company, place, way, level, fresh_on AS freshOn FROM job_finds');
  let sorted = 0;
  for (const extra of [{}, { seniority: 'mid' }, { seniority: 'senior' }, { seniority: 'lead' }, { seniority: '', roles: 'Data Analyst, Senior Data Analyst' }, { locations: 'Ireland' }, { locations: 'Cork, London' }, { locations: 'Berlin', city: 'Berlin', relocate: 'yes' }, { locations: 'Anywhere' }, { locations: 'Munich', city: 'Galway' }, { locations: 'Greater Dublin Area, Remote' }, { locations: 'Dublin, open to relocate' }, { locations: 'Dublin, Ireland' }]) {
    const who = customer(extra);
    const asked = await P.forCustomer((query, ...args) => new Statement(query).bind(...args).read().results, 'anna', who, false, {}, { at: '9999', id: 0 }, 100000);
    const kept = new Set(asked.map((row) => row.id));
    for (const row of everyJob) if (!kept.has(row.id)) assert.ok(P.fit(row, who).stop, JSON.stringify([extra, row, P.fit(row, who)]));
    sorted += everyJob.length - kept.size;
  }
  assert.ok(sorted > everyJob.length * 3, 'and it sorts out many: ' + sorted + ' of ' + everyJob.length * 13);
  sql.exec('ROLLBACK');
}

// ---------- Part 3: the team adds, skips and takes back ----------
// The site as a browser and Scrape Studio see it. Two customers stand beside each other in every step: Vera is worked on, Will must stay as he is.
const origin = 'https://gradharbour.example';
const as = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
let ip = 1;
async function call(path, { method = 'GET', data, headers = as('admin') } = {}, status = 200) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  used = calls;
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}
for (const id of ['owner', 'admin', 'desk']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/staff/access', { method: 'PUT', headers: as('owner'), data: { email: 'admin@example.com', role: 'admin', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: as('owner'), data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
sql.exec("UPDATE application_permissions SET mode = 'paused'"); // everybody of part 2 rests
clock = Date.now() - 3600000;
while (irish(clock) !== irish()) clock += 60000; // in the first hour of a day: from midnight on, because a new day has a new limit of rows
const wishes = { roles: 'Chemist', locations: 'Cork', city: 'Cork' };
person('vera', wishes);
person('will', wishes);
for (let i = 1; i <= 12; i++) find('Chemist', { company: 'Lab ' + i, place: 'Cork, Ireland' });
await tick();
for (let i = 0; i < 3; i++) await tick(1);
const fits = (customer, state = '') => call('/api/staff/job-fits?customer=' + customer + (state ? '&state=' + state : ''));
const change = (data, status, headers) => call('/api/staff/job-fits', { method: 'POST', data, headers }, status);
// A day has a limit of rows the step may read, so a first look at many customers never eats what the pages need. The next day it goes on.
const full = JSON.parse(rows("SELECT value FROM automation_state WHERE key = 'jobs-fill'")[0].value);
put("UPDATE automation_state SET value = ? WHERE key = 'jobs-fill'", JSON.stringify({ ...full, more: true, read: 2000000 }));
assert.deepEqual(await tick(), { result: null, wrote: 0 });
put("UPDATE automation_state SET value = ? WHERE key = 'jobs-fill'", JSON.stringify({ ...full, more: true, read: 1999999 }));
assert.ok((await tick()).result);
// The line of a run names nobody, and an open page learns of it by that word (dist/staff-jobs-found.js).
assert.deepEqual(rows("SELECT DISTINCT subject_id AS subject, candidate_id AS customer FROM staff_activity WHERE action = 'Jobs found suggested for customers'"), [{ subject: 'jobs-found', customer: null }]);
// Who may: owners and admins. Nobody else learns anything.
await call('/api/staff/job-fits?customer=vera', { headers: {} }, 401);
for (const who of ['vera', 'desk']) { await call('/api/staff/job-fits?customer=vera', { headers: as(who) }, 403); await change({ customer: 'vera', action: 'skip', jobs: [1] }, 403, as(who)); }
await call('/api/staff/job-fits', {}, 422);
await call('/api/staff/job-fits?customer=nobody', {}, 404);
await call('/api/staff/job-fits?customer=vera&state=odd', {}, 422);
await call('/api/staff/job-fits', { method: 'PUT', data: {} }, 405);
// The page reads again as many as it shows, so what somebody ticked further down stays.
assert.deepEqual([(await call('/api/staff/job-fits?customer=vera&show=5')).jobs.length, (await call('/api/staff/job-fits?customer=vera&show=200')).jobs.length], [5, 12]);
for (const odd of ['0', '201', 'x', '1.5']) await call('/api/staff/job-fits?customer=vera&show=' + odd, {}, 422);
const willBefore = JSON.stringify([await fits('will'), rows("SELECT * FROM job_fits WHERE candidate_id = 'will' ORDER BY job_id")]);
const pageOf = async (id) => JSON.stringify([await call('/api/progress', { headers: as(id) }), await call('/api/me/details', { headers: as(id) })]);
const veraPage = await pageOf('vera');
let view = await fits('vera');
assert.ok(used <= 5, 'one customer in few calls: ' + used);
assert.deepEqual([view.counts, view.jobs.length, view.last, view.customer.why, view.customer.mode, view.customer.minFit], [{ suggested: 12, added: 0, skipped: 0 }, 12, null, null, 'suggest', 70]);
assert.deepEqual([view.customer.name, view.customer.roles, view.customer.places], ['Marked Name vera', ['Chemist'], ['Cork']]);
assert.ok(view.jobs.every((job) => job.score >= 70 && job.why[0] === 'Title fits' && job.blocked === null));
assert.equal((await call('/api/staff/jobs-found')).customers.find((one) => one.id === 'vera').suggested, 12, 'the number beside her name');
const ids = view.jobs.map((job) => job.id);

// Add eight. A second press adds nothing, and nobody decided anything.
let answer = await change({ customer: 'vera', action: 'add', jobs: ids.slice(0, 8) });
assert.ok(used <= 7, 'adding took ' + used + ' calls');
assert.deepEqual([answer.added.length, answer.left], [8, []]);
const batchId = answer.batch;
const again = await change({ customer: 'vera', action: 'add', jobs: ids.slice(0, 8) });
assert.deepEqual([again.added, again.batch, new Set(again.left.map((one) => one.why)).size, again.left[0].why], [[], null, 1, 'It is on the list already.']);
const roles = () => rows("SELECT m.id, m.decision, m.closed_at AS closed, m.closed_reason AS why, m.source, m.notes, q.state, q.note FROM matches m LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = 'vera' ORDER BY m.rowid");
assert.equal(roles().length, 8);
assert.ok(roles().every((role) => role.decision === 'pending' && role.state === 'ready-to-decide' && role.source === 'Jobs found' && role.notes === '' && role.note === null));
assert.equal(count("SELECT COUNT(*) AS n FROM application_cv_versions"), 0);
view = await fits('vera', 'added');
assert.deepEqual([view.counts, view.last.batch, view.last.n, view.last.free, view.last.who], [{ suggested: 4, added: 8, skipped: 0 }, batchId, 8, 8, 'admin@example.com']);
assert.ok(view.jobs.every((job) => job.match && job.queue === 'ready-to-decide'));
assert.equal(await pageOf('vera'), veraPage, 'the customer sees nothing of it: the page is the same as before');

// The team works on three of them. Undo takes the other five off and leaves those.
const [decided, withCv, taken] = roles();
put("UPDATE matches SET decision = 'approved', decided_at = ? WHERE id = ?", time(), decided.id);
put("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES ('cv-v', 'vera', ?, 'cv.pdf', 10, ?)", withCv.id, time());
put("UPDATE applydesk_queue SET taken_by = 'owner@example.com', taken_at = ? WHERE match_id = ?", new Date().toISOString(), taken.id);
assert.deepEqual(await change({ customer: 'vera', action: 'undo', batch: batchId }), { done: 5, stay: 3 });
assert.deepEqual(roles().map((role) => [role.closed ? 'closed' : 'open', role.why, role.state]), [...Array(3).fill(['open', null, 'ready-to-decide']), ...Array(5).fill(['closed', 'Taken off the list again.', 'closed'])]);
assert.deepEqual(await change({ customer: 'vera', action: 'undo', batch: batchId }), { done: 0, stay: 3 }, 'a second press takes nothing more');
assert.deepEqual((({ n, free }) => [n, free])((await fits('vera')).last), [3, 0], 'so Undo is not offered again');
assert.equal(rows('SELECT decision FROM matches WHERE id = ?', decided.id)[0].decision, 'approved');
assert.equal((await fits('vera', 'skipped')).counts.skipped, 5);
const offNames = rows("SELECT company FROM matches WHERE candidate_id = 'vera' AND closed_at IS NOT NULL").map((row) => '"' + row.company + '"'), veraNow = await pageOf('vera');
assert.ok(offNames.length === 5 && !/Taken off/.test(veraNow) && !offNames.some((name) => veraNow.includes(name)), 'and a role that was taken off is not there either');
// What was taken off does not come back by itself, also not when the advert changes, but a person can add it again: it is the same role.
for (let i = 0; i < 2; i++) await tick();
const off = (await fits('vera', 'skipped')).jobs[0];
assert.equal(off.fit, 'undone');
answer = await change({ customer: 'vera', action: 'add', jobs: [off.id] });
assert.deepEqual([answer.added.length, answer.added[0].match, roles().length], [1, off.match, 8]);
assert.deepEqual(roles().find((role) => role.id === off.match), { id: off.match, decision: 'pending', closed: null, why: null, source: 'Jobs found', notes: '', state: 'ready-to-decide', note: null });
assert.deepEqual(await change({ customer: 'vera', action: 'undo', jobs: [off.id] }), { done: 1, stay: 0 }, 'one alone can be taken off as well');
// Skipped, and back.
const skipped = ids.slice(8, 10);
assert.deepEqual(await change({ customer: 'vera', action: 'skip', jobs: skipped }), { done: 2 });
assert.deepEqual((await fits('vera')).counts, { suggested: 2, added: 3, skipped: 7 });
for (let i = 0; i < 2; i++) await tick();
assert.equal((await fits('vera')).counts.suggested, 2, 'a skipped job does not come back by itself');
assert.deepEqual(await change({ customer: 'vera', action: 'back', jobs: [skipped[0], off.id] }), { done: 2 });
assert.deepEqual((await fits('vera')).counts, { suggested: 4, added: 3, skipped: 5 });
assert.equal((await fits('vera')).jobs.find((job) => job.id === off.id).blocked, null);
assert.equal((await change({ customer: 'vera', action: 'add', jobs: [off.id] })).added[0].match, off.match, 'suggested again and added again is still the same role');
for (const [bad, status] of [[{ action: 'odd', jobs: [1] }, 422], [{ action: 'add' }, 422], [{ action: 'add', jobs: [] }, 422], [{ action: 'add', jobs: ['1'] }, 422], [{ action: 'add', jobs: Array.from({ length: 101 }, (_, i) => i + 1) }, 422], [{ action: 'undo' }, 422]]) await change({ customer: 'vera', ...bad }, status);
assert.equal((await change({ customer: 'vera', action: 'add', jobs: [999999] })).left[0].why, 'This job was not found.');

// From the list of all jobs: one that was not suggested. It is the team's choice, so a stop does not hold it back. The same job on another site gets a note.
const strange = find('Senior Chemist', { company: 'Far Lab', place: 'Berlin' }), double = find('Chemist', { company: rows('SELECT company FROM matches WHERE id = ?', decided.id)[0].company, place: 'Cork', url: 'https://other.example.org/lab' });
answer = await change({ customer: 'vera', action: 'add', jobs: [strange, double] });
assert.equal(answer.added.length, 2);
assert.match(answer.added.find((one) => one.job === double).note, /Looks like a duplicate/);
assert.deepEqual(rows("SELECT score, why_json AS why FROM job_fits WHERE candidate_id = 'vera' AND job_id = ?", strange), [{ score: 0, why: '["Added by hand: level senior"]' }]);
// Nobody compared it, so the Apply queue shows no "Fit 0 of 100", and whoever decides reads what speaks against it.
assert.equal(answer.added.find((one) => one.job === strange).note, 'Added by hand. Against it: level senior.');
assert.deepEqual(rows("SELECT m.fit_json AS fit, q.note FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE m.id = ?", answer.added.find((one) => one.job === strange).match), [{ fit: null, note: 'Added by hand. Against it: level senior.' }]);
// The job search says it before anybody presses.
const far = find('Chemist', { company: 'Far Away', place: 'Berlin, Germany' }), close = rows("SELECT id FROM job_finds WHERE company = 'Lab 12'")[0].id;
const marks = (await call(`/api/staff/jobs-found/marks?ids=${far},${close}&customer=will`)).marks;
assert.deepEqual([marks[far].against, marks[close].against, marks[close].score > 0], ['another place', undefined, true]);
assert.ok(used <= 5, 'what one customer has against fifty jobs took ' + used + ' calls');
assert.deepEqual((await call('/api/staff/jobs-found/marks?ids=' + far)).marks, { [far]: { lists: 0 } }, 'without a customer nothing is compared');
// The same job for at most two customers (team.sameJob).
person('xena', wishes); person('yann', wishes);
for (let i = 0; i < 4; i++) await tick();
const popular = (await fits('xena')).jobs.find((job) => !job.others).id;
for (const id of ['xena', 'yann']) assert.equal((await change({ customer: id, action: 'add', jobs: [popular] })).added.length, 1);
answer = await change({ customer: 'will', action: 'add', jobs: [popular] });
assert.deepEqual([answer.added, answer.left], [[], [{ job: popular, why: '2 other customers have it on the list.' }]]);
assert.equal((await fits('will')).jobs.find((job) => job.id === popular).blocked, '2 others have it');
// An employer writes its own name in more than one way. What was skipped does not come back as "Weld & Co Ltd", and two runs do not suggest it twice.
{
  person('wes', { roles: 'Welder' }); person('wyn', { roles: 'Welder' });
  const one = find('Welder', { company: 'The Weld & Co' });
  for (let i = 0; i < 3; i++) await tick();
  await change({ customer: 'wes', action: 'skip', jobs: [one] });
  find('Welder', { company: 'Weld and Co. Ltd' }); find('Welder', { company: 'Weldon' });
  for (let i = 0; i < 3; i++) await tick();
  const seen = async (id) => (await fits(id)).jobs.map((job) => job.company).sort();
  assert.deepEqual([await seen('wes'), await seen('wyn')], [['Weldon'], ['The Weld & Co', 'Weldon']]);
}
// Why nothing comes is said, when it is their wish or their permission to work and not the jobs.
{
  person('wide', { roles: 'Manager' }); person('over', { ...wishes, visaExpiry: '2026-01-31' }); person('soon', { ...wishes, visaExpiry: '2199-01-31' });
  const about = async (id) => { const { customer } = await fits(id); return [customer.roles, customer.tooWide, customer.permissionEnded, customer.why]; };
  assert.deepEqual(await about('wide'), [[], ['Manager'], null, null]);
  assert.deepEqual(await about('over'), [['Chemist'], [], '2026-01-31', null]);
  assert.deepEqual(await about('soon'), [['Chemist'], [], null, null]);
  for (const id of ['wide', 'over', 'soon', 'wes', 'wyn']) put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = ?", id);
}
// Paused, and leaving: nothing new is begun. Taking off and skipping still work.
put("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'yann'");
assert.match((await change({ customer: 'yann', action: 'add', jobs: [ids[0]] }, 409)).error, /paused\. Nothing was changed/);
assert.equal((await fits('yann')).customer.why, 'Their application service is paused.');
assert.deepEqual(await change({ customer: 'yann', action: 'undo', jobs: [popular] }), { done: 1, stay: 0 });
put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('xena', ?)", time());
assert.match((await change({ customer: 'xena', action: 'add', jobs: [ids[0]] }, 409)).error, /delete their data/);
// Will: nobody touched his list. (The number of others who have a job is the only thing that moved.)
assert.deepEqual(rows("SELECT * FROM job_fits WHERE candidate_id = 'will' AND job_id <= ? ORDER BY job_id", Math.max(...ids)), JSON.parse(willBefore)[1].map((row) => ({ ...row })));
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE candidate_id = 'will'"), 0);
// Every action is in the log, under the customer's name and with who did it.
assert.deepEqual(rows("SELECT DISTINCT action, actor_email AS who FROM staff_activity WHERE candidate_id = 'vera' AND action LIKE 'Jobs found%' ORDER BY action"),
  ['Jobs found added to the list', 'Jobs found skipped', 'Jobs found suggested again', 'Jobs found taken off the list'].map((action) => ({ action, who: 'admin@example.com' })));

// ---------- Part 4: an advert closes ----------
const studio = (await call('/api/staff/agents', { method: 'POST', headers: as('owner'), data: { name: 'scrape-studio', scope: 'scraper' } }, 201)).key;
const said2 = [];
async function studioSays(data) {
  const response = await worker.fetch(new Request(origin + '/api/agent/jobs', { method: 'POST', headers: { authorization: 'Bearer ' + studio, 'content-type': 'application/json' }, body: JSON.stringify(data) }), env);
  const text = await response.text();
  assert.equal(response.status, 200, text);
  said2.push(text);
  return JSON.parse(text);
}
const gone = (job, how) => ({ id: 'x:' + job, how, reason: 'The page says so.', url: rows('SELECT url FROM job_finds WHERE id = ?', job)[0].url });
person('zoe', { ...wishes, roles: 'Pilot' }); person('abe', { ...wishes, roles: 'Pilot' });
const [shut, lost, held, chosen2, spare] = ['A', 'B', 'C', 'D', 'E'].map((name) => find('Pilot', { company: 'Air ' + name, place: 'Cork' }));
for (let i = 0; i < 3; i++) await tick();
await change({ customer: 'zoe', action: 'add', jobs: [shut, lost, held, chosen2] });
const roleOf = (job, id = 'zoe') => rows('SELECT m.id, m.closed_at IS NOT NULL AS closed, m.closed_reason AS why, m.decision, q.state FROM matches m JOIN job_finds j ON j.url = m.url LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE j.id = ? AND m.candidate_id = ?', job, id)[0];
put("UPDATE applydesk_queue SET taken_by = 'owner@example.com', taken_at = ? WHERE match_id = ?", new Date().toISOString(), roleOf(held).id);
put("UPDATE matches SET decision = 'approved', decided_at = ? WHERE id = ?", time(), roleOf(chosen2).id);
assert.equal((await fits('abe')).counts.suggested, 5);
// Off from the start: the suggestions go, the roles stay.
await studioSays({ event: 'jobs', gone: [gone(shut, 'closed')] });
assert.equal((await fits('abe')).counts.suggested, 4, 'the suggestion for a closed advert is gone at once');
assert.equal(roleOf(shut).closed, 0, 'no role closes by itself until the team wants it');
// On. The advert opens again and closes again; one is only "dropped".
put("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('engine', '{\"team\":{\"autoClose\":true}}', 'owner@example.com', ?)", time());
const record = (job) => { const row = rows('SELECT * FROM job_finds WHERE id = ?', job)[0]; return { id: row.studio_id, title: row.title, company: row.company, place: row.place, way: row.way, url: row.url, posted: row.fresh_on }; };
await studioSays({ event: 'jobs', jobs: [record(shut)] });
await studioSays({ event: 'jobs', gone: [gone(shut, 'closed'), gone(lost, 'dropped'), gone(held, 'closed'), gone(chosen2, 'closed')] });
assert.deepEqual([roleOf(shut), roleOf(lost).closed, roleOf(held).closed, roleOf(chosen2).closed], [{ id: roleOf(shut).id, closed: 1, why: 'The advert is closed.', decision: 'pending', state: 'closed' }, 0, 0, 0], '"dropped", a role somebody holds and a decided one stay');
assert.equal((await fits('abe')).counts.suggested, 1, 'all four suggestions of the other customer are gone');
assert.deepEqual(rows("SELECT actor_kind AS kind, subject_id AS role, candidate_id AS customer FROM staff_activity WHERE action = 'Role closed with its advert'"), [{ kind: 'system', role: roleOf(shut).id, customer: 'zoe' }]);
const { closed } = await call('/api/staff/jobs-found');
assert.deepEqual(closed.map((one) => [one.match, one.customer, one.company, one.role]), [[roleOf(shut).id, 'zoe', 'Air A', 'Pilot']]);
// Put back for a day, by the right customer only, and once.
await change({ customer: 'abe', action: 'reopen', match: roleOf(shut).id }, 409);
assert.deepEqual(await change({ customer: 'zoe', action: 'reopen', match: roleOf(shut).id }), { done: 1 });
assert.deepEqual(roleOf(shut), { id: roleOf(shut).id, closed: 0, why: null, decision: 'pending', state: 'ready-to-decide' });
await change({ customer: 'zoe', action: 'reopen', match: roleOf(shut).id }, 409);
await studioSays({ event: 'jobs', gone: [gone(shut, 'closed')] });
assert.equal(roleOf(shut).closed, 0, 'told once more that it is closed: it stays as the person left it');
put("UPDATE matches SET closed_at = ?, closed_reason = 'The advert is closed.' WHERE id = ?", new Date(Date.now() - 25 * 3600000).toISOString(), roleOf(shut).id);
await change({ customer: 'zoe', action: 'reopen', match: roleOf(shut).id }, 409);
// The advert opened again after that day: it can be put back as long as it is open, and the page says which one.
await studioSays({ event: 'jobs', jobs: [record(shut)] });
assert.deepEqual((({ status, roleClosedAt, back }) => [status, Boolean(roleClosedAt), back])((await fits('zoe', 'added')).jobs.find((job) => job.id === shut)), ['open', true, true]);
assert.deepEqual(await change({ customer: 'zoe', action: 'reopen', match: roleOf(shut).id }), { done: 1 });
assert.equal((await fits('zoe', 'added')).jobs.find((job) => job.id === shut).back, false);
// First "dropped", because it was not in the list any more, and later the employer's page says that it is closed: then the role closes too.
await studioSays({ event: 'jobs', gone: [gone(lost, 'closed')] });
assert.equal(roleOf(lost).closed, 1);
assert.equal((await studioSays({ event: 'jobs', gone: [gone(lost, 'dropped')] })).counts.dropped, 0, 'a closed one is not only dropped again');
// Two adverts with one address to apply at: one closes, and the role made for the other stays.
{
  const shared = 'https://air.example.com/apply', both = [1, 2].map((n) => ({ id: 'x:shared' + n, title: 'Steward ' + n, company: 'Air S', place: 'Cork', url: 'https://air.example.com/jobs/s' + n, apply_url: shared }));
  await studioSays({ event: 'jobs', jobs: both });
  put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('steward', 'zoe', 'Air S', 'Steward 2', 'Cork', ?, '', ?)", shared, time());
  put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES ('steward', 'zoe', 'ready-to-decide', ?, ?)", time(), time());
  const isOpen = () => rows("SELECT closed_at IS NULL AS open FROM matches WHERE id = 'steward'")[0].open;
  await studioSays({ event: 'jobs', gone: [{ id: both[0].id, how: 'closed', url: both[0].url }] });
  assert.equal(isOpen(), 1);
  await studioSays({ event: 'jobs', gone: [{ id: both[1].id, how: 'closed', url: both[1].url }] });
  assert.equal(isOpen(), 0, 'its own advert closes it, by the address to apply at too');
}
// Nobody acts for a paused customer, not even to close something.
await studioSays({ event: 'jobs', jobs: [record(spare)] });
await change({ customer: 'zoe', action: 'add', jobs: [spare] });
put("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'zoe'");
await studioSays({ event: 'jobs', gone: [gone(spare, 'closed')] });
assert.equal(roleOf(spare).closed, 0);
// A change of an advert: its suggestions go and the next look says whether it still fits.
const willHas = async () => (await fits('will')).jobs.map((job) => job.id);
const moved = (await willHas()).find((job) => job !== popular), moving = record(moved);
await studioSays({ event: 'jobs', jobs: [{ ...moving, place: 'Berlin, Germany' }] });
assert.ok(!(await willHas()).includes(moved));
clock = Date.now() + 120000;
for (let i = 0; i < 4; i++) await tick();
assert.ok(!(await willHas()).includes(moved), 'in another country it does not fit');

// Nothing that leaves for Scrape Studio holds a customer: no name, email, id or number of them.
const everything = said2.join('\n');
assert.ok(said2.length >= 7 && !/vera|will|xena|yann|zoe|abe|Marked|example\.com|candidate|customer/i.test(everything), 'an answer names a customer');
// And the customer's own copy of their data holds the log of what the team did, not what we suggested to ourselves.
const copyOf = JSON.stringify(await call('/api/application-service/export', { headers: as('vera') }));
assert.ok(copyOf.includes('Jobs found added to the list') && !/why_json|Title fits|Added by hand|minFit|"score"|skipped|suggested/.test(copyOf), 'their copy says that the team worked on their list, never a score or a reason, and nothing of what was only suggested');

console.log('Jobs for a customer: which jobs fit, the step of the 5-minute check, adding, skipping, taking back and closed adverts are right.');
