import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

// Jobs found for a customer's list (server/job-fits.mjs, docs/SCRAPE-STUDIO.md). Part 1: which jobs fit, for many made-up customers. Part 2:
// the step of the 5-minute check. Part 3: the team adds, skips and takes back. Part 4: closed adverts. Fictional people and companies only,
// and at least two customers in every test, so that nothing of one reaches the other.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/job-fits-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { fit: fitJob, person: fitPerson, needles: fitNeedles, words: jfWords };\nexport default createWorker('));
const { __probe: P, default: worker } = await import(probeFile.href);
await rm(probeFile);

// ---------- Part 1: does this job fit this customer? ----------
const today = new Date().toISOString().slice(0, 10);
const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const advert = (title, extra = {}) => ({ title, company: 'Acme', place: 'Dublin, Ireland', mode: 'hybrid', level: null, needsLanguage: null, writtenIn: null, visa: null, department: null,
  freshOn: day(2), validUntil: null, ...extra });
const customer = (extra = {}, declined = []) => P.person({ roles: 'Data Analyst', locations: 'Dublin', city: 'Dublin', seniority: 'entry', workModes: '', languages: [], sponsorship: 'no', exclusions: '', skills: '', ...extra }, declined, today);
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
const empty = P.person({}, [], today);
assert.deepEqual(P.needles(empty), []);
assert.equal(P.fit(advert('Data Analyst'), empty).stop, 'another job');
for (const odd of ['', '---', '()', '&', 'x'.repeat(400), '数据分析师', '🙂']) assert.ok(P.fit(advert(odd), graduate).stop);
assert.ok(P.needles(customer({ roles: Array.from({ length: 40 }, (_, i) => 'Role number' + i).join(', ') })).length <= 8, 'at most eight wishes');

console.log('Jobs for a customer: which jobs fit is right.');
