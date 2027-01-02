import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Form answers, decline learning and results by source (company audit 16 Dec 2026, section 4, items 45 and 56).
// Part 1: the answer plan (applydeskFormPlan) answers dropdowns, radio buttons and check boxes from the customer's saved answers
// only, and sends every question they do not cover, and every consent box, to a person. Part 2: the worker: a decline needs a
// reason and keeps it, the agent context carries it, each match keeps where it was found, the results route counts by source and
// job-site system, and a cloud session with an unanswered question pauses for a person with a task, saving what it typed (never a
// secret). Part 3: a real local Chrome fills test forms: select, radio, check boxes, two steps with Next, and never presses Submit.
// Fictional people only.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probeFile = new URL('../dist/server/forms-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { plan: applydeskFormPlan, bank: applydeskFormBank, names: applydeskFormNames, forAi: formForAi, entries: applydeskFormEntries, sourceName: applydeskSourceName,'
  + ' systemOf: applydeskSystemOf, provider: applydeskBrowserProvider, reasons: APPLYDESK_DECLINE_REASONS, cloudInput: applydeskCloudInput };\nexport default createWorker('));
const { __probe, default: worker } = await import(probeFile.href);
await rm(probeFile);
const { plan, bank } = __probe;

// ---------- Part 1: the answer plan ----------
const B = bank({ authorised: 'yes', sponsorship: 'no', relocate: 'no', drivingLicence: 'yes', noticePeriod: '1-month', educationLevel: 'master',
  visaType: 'stamp-1g' });
const answersOf = ({ authorised, sponsorship, relocate, drivingLicence, notice, education, visa, diversity }) => ({ authorised, sponsorship, relocate, drivingLicence, notice, education, visa, diversity });
assert.deepEqual(answersOf(B), { authorised: 'yes', sponsorship: 'no', relocate: 'no', drivingLicence: 'yes', notice: '1 month', education: 'Master\'s degree',
  visa: 'Stamp 1G', diversity: 'prefer-not' }, 'the bank is the saved answers in the words forms use');
assert.deepEqual(answersOf(bank({})), { authorised: null, sponsorship: null, relocate: null, drivingLicence: null, notice: null, education: null, visa: null,
  diversity: 'prefer-not' }, 'nothing saved: nothing invented');
assert.ok(Object.entries(bank({})).every(([key, value]) => value === null || (key === 'diversity' && value === 'prefer-not') || (key === 'languages' && !value.length) || (key === 'main' && value === 'IE') || (key === 'money' && value === 'EUR')), 'and nothing in the other details: a country and its money alone say nothing about anybody');
const q = (kind, label, options = [], extra = {}) => ({ id: 'q' + label.length + kind, kind, label, options, required: true, answered: false, ...extra });
const one = (question, b = B) => plan([question], b);
const pick = (question, b) => one(question, b).answers[0]?.option ?? one(question, b).answers[0]?.value ?? one(question, b).answers[0]?.check ?? null;
// Dropdowns and radio buttons pick the option that says the saved answer.
assert.equal(pick(q('select', 'Will you now or in the future require visa sponsorship? *', ['Select one', 'Yes', 'No'])), 'No');
assert.equal(pick(q('select', 'Will you require sponsorship?', ['Yes', 'No']), bank({ sponsorship: 'needs' })), 'Yes');
assert.equal(pick(q('radio', 'Are you legally authorised to work in Ireland?', ['Yes', 'No'])), 'Yes');
assert.equal(pick(q('radio', 'Are you willing to relocate?', ['Yes, I am', 'No, I am not'])), 'No, I am not');
assert.equal(pick(q('select', 'What is your notice period?', ['Immediately', '2 weeks', '1 month', '3 months'])), '1 month');
assert.equal(pick(q('select', 'Highest level of education', ['Secondary', 'Bachelor\'s degree', 'Master\'s degree', 'PhD'])), 'Master\'s degree');
assert.equal(pick(q('select', 'Current visa status', ['EU citizen', 'Stamp 1G', 'Stamp 4'])), 'Stamp 1G');
assert.equal(pick(q('select', 'How did you hear about this role?', ['LinkedIn', 'Company website', 'Referral'])), 'Company website');
assert.equal(pick(q('checkboxes', 'Gender', ['Woman', 'Man', 'Non-binary', 'Prefer not to say'])), 'Prefer not to say', 'diversity: prefer not to say');
assert.equal(pick(q('checkbox', 'I hold a full driving licence')), true, 'a single box is ticked when the saved answer is yes');
assert.equal(pick(q('text', 'Are you legally entitled to work in Ireland?')), 'Yes');
// What the saved answers do not cover goes to a person. Nothing is guessed.
const unknown = (question, b = B) => one(question, b).asks.map((ask) => ask.question);
assert.deepEqual(unknown(q('select', 'Do you hold a forklift licence? *', ['Yes', 'No'])), ['Do you hold a forklift licence?'], 'an unknown question');
assert.deepEqual(unknown(q('select', 'Will you require sponsorship?', ['Yes', 'No']), bank({})), ['Will you require sponsorship?'], 'no saved answer');
assert.deepEqual(unknown(q('select', 'What is your notice period?', ['Two weeks', 'Four weeks'])), ['What is your notice period?'], 'no option says it');
assert.deepEqual(unknown(q('checkbox', 'I agree to the privacy notice')), ['I agree to the privacy notice'], 'a required consent is the person\'s');
assert.deepEqual(one(q('checkbox', 'I agree to the privacy notice', [], { required: false })), { answers: [], asks: [], byHand: [] }, 'an optional consent stays empty');
assert.deepEqual(unknown(q('checkbox', 'I will need sponsorship')), ['I will need sponsorship'], 'a required box the answer says no to');
assert.deepEqual(one(q('checkbox', 'I will need sponsorship', [], { required: false })), { answers: [], asks: [], byHand: [] }, 'optional and the answer is no: empty');
assert.deepEqual(unknown(q('checkboxes', 'Gender', ['Woman', 'Man'])), ['Gender'], 'diversity with no "prefer not" option waits');
assert.deepEqual(unknown(q('checkboxes', 'Gender', ['Woman', 'Prefer not to say']), { ...B, diversity: 'answer-own' }), ['Gender'], 'the customer answers it');
assert.deepEqual(one(q('file', 'Portfolio *')), { answers: [], asks: [], byHand: ['Portfolio'] }, 'a required file other than the CV is for a person');
assert.deepEqual(unknown(q('combobox', 'Country *')), ['Country'], 'a search box with options waits');
assert.deepEqual(unknown(q('text', 'Tell us about a deal you closed *')), ['Tell us about a deal you closed'], 'a free-text question waits');
assert.deepEqual(one(q('text', 'Anything else?', [], { required: false })), { answers: [], asks: [], byHand: [] }, 'an optional question is left empty');
assert.deepEqual(one(q('select', 'Sponsorship?', ['Yes', 'No'], { answered: true })), { answers: [], asks: [], byHand: [] }, 'an answered question is left');
assert.deepEqual(plan('nonsense', B), { answers: [], asks: [], byHand: [] });
// The other details of the customer, each only where the question means exactly that.
const soon = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10), gone = '2020-01-31';
const F = bank({ authorised: 'yes', sponsorship: 'no', noticePeriod: '1-month', educationLevel: 'bachelor', visaType: 'stamp-4', phone: '+353 85 000 0001', city: 'Cork, Ireland', locations: 'Dublin, Cork',
  startDate: soon, visaExpiry: gone, expectedPay: 42000, educationSchool: 'Fictional University', educationSubject: 'Economics', educationYear: 2021, languages: [{ language: 'English', level: 'C1' }, { language: 'German', level: 'A2' }] });
for (const [question, want, why] of [
  [q('radio', 'Can you work in Ireland without sponsorship?', ['Yes', 'No']), 'Yes', 'the question the other way round'],
  [q('radio', 'We do not offer sponsorship. Are you authorised to work in Ireland?', ['Yes', 'No']), 'Yes', 'the question is the second sentence'],
  [q('radio', 'Are you authorised to work in Ireland?', ['I am not authorised', 'I am authorised']), 'I am authorised', '"I am not" is no yes'],
  [q('radio', 'Are you authorised to work in the United States?', ['Yes', 'No']), null, 'the right to work in Ireland says nothing about another country'],
  [q('radio', 'Do you have the right to work in the UK?', ['Yes', 'No']), null, 'nor about the UK'],
  [q('radio', 'Will you require sponsorship to work in Canada?', ['Yes', 'No']), null, 'nor does the answer about sponsorship'],
  [q('radio', 'Do you have a full, clean licence and your own car?', ['Yes', 'No']), null, 'a licence is not a car'],
  [q('select', 'Country code', ['Germany (+49)', 'Ireland (+353)', 'United Kingdom (+44)']), 'Ireland (+353)', 'the code of the phone number'],
  [q('select', 'Country', ['Germany', 'Ireland', 'United Kingdom']), 'Ireland', 'the country of the city'],
  [q('select', 'City', ['Dublin, Ireland', 'Cork, Ireland']), 'Cork, Ireland', 'the city'],
  [q('radio', 'Are you over 18?', ['Yes', 'No']), 'Yes', 'a finished degree says so'],
  [q('radio', 'Are you at least 18 years of age?', ['Yes', 'No'], {}), 'Yes', 'in other words'],
  [q('select', 'Expected salary', ['Under €30,000', '€30,000 - €40,000', '€40,000 - €50,000', '€50,000+']), '€40,000 - €50,000', 'the range that holds the amount'],
  [q('text', 'Expected salary'), '42000', 'the amount in a box'],
  [q('text', 'Expected monthly salary'), null, 'a pay for a month is not saved'], [q('text', 'Expected salary (GBP)'), null, 'nor one in pounds'], [q('text', 'Current salary'), null, 'nor what is earned today'],
  [q('date', 'When can you start?'), soon, 'a day to come'], [q('text', 'Earliest start date', [], { hint: 'dd/mm/yyyy' }), soon.split('-').reverse().join('/'), 'in the order the box shows'],
  [q('date', 'When does your visa expire?'), null, 'a day that has passed is not typed'],
  [q('text', 'University'), 'Fictional University'], [q('select', 'Year of graduation', ['2020', '2021', '2022']), '2021'], [q('text', 'Field of study'), 'Economics'],
  [q('radio', 'Do you have a bachelor degree?', ['Yes', 'No']), 'Yes'], [q('radio', 'Do you have a master degree?', ['Yes', 'No']), 'No'], [q('radio', 'Do you have a degree in Computer Science?', ['Yes', 'No']), null, 'a degree in something else is asked'],
  [q('select', 'What is your level of German?', ['Basic', 'Intermediate', 'Fluent']), 'Basic'], [q('radio', 'Are you fluent in German?', ['Yes', 'No']), null, 'some German is not fluent, and a no is a person\'s to say'],
  [q('select', 'What is your level of French?', ['Basic', 'Fluent']), null, 'a language that is not saved'],
  [q('select', 'What is your notice period?', ['Less than 1 month', '1 month', 'More than 1 month']), '1 month'],
  [q('select', 'What is your notice period?', ['Less than 1 month', 'More than 1 month']), null, 'less than a month is not a month'],
  [q('text', 'Why do you want to work here?', [], { long: true }), null, 'why is never written by software'],
]) assert.equal(pick(question, F), want, question.label + ': ' + (why || want));
// Worked out from two details that say the same, and asked when they do not.
for (const [question, details, want, why] of [
  ['Are you over 18?', { educationLevel: 'bachelor', educationYear: new Date().getFullYear() + 1 }, null, 'a degree that is not finished proves nothing'], ['Are you over 18?', { educationLevel: 'certificate', educationYear: 2020 }, null, 'nor does a certificate'],
  ['Are you over 21?', { educationLevel: 'master', educationYear: 2020 }, null, 'another age is another question'],
  ['Country', { city: 'Dublin', phone: '+353 85 000 0001', visaType: 'stamp-1g' }, 'Ireland', 'an Irish number and an Irish permission'], ['Country', { city: 'Newtown', phone: '+353 85 000 0001', visaType: 'eu-eea-uk' }, null, 'a passport says nothing about where somebody lives'],
  ['Country', { city: 'Dublin', phone: '+353 85 000 0001', visaType: 'eu-eea-uk' }, 'Ireland', 'a town in Ireland and an Irish number'], ['Country', { city: 'Dún Laoghaire', phone: '085 000 0001', visaType: 'citizen' }, 'Ireland', 'the number as people in Ireland write it'],
  ['Country', { city: 'Dublin', phone: '+1 614 555 0100', visaType: 'citizen' }, null, 'there is a Dublin in Ohio too'], ['Country', { city: 'Dublin, Ohio', phone: '085 000 0001', visaType: 'citizen' }, null, 'and this one says so'],
  ['Country', { city: 'Leeds', phone: '+44 7700 900000', visaType: 'stamp-1g' }, null, 'the two do not agree'], ['Country', { phone: '+353 85 000 0001', visaType: 'stamp-1g', locations: 'Dublin, Ireland' }, null, 'where somebody wants to work is not where they live'],
]) assert.equal(pick(q('select', question, question === 'Country' ? ['Germany', 'Ireland', 'United Kingdom'] : ['Yes', 'No']), bank(details)), want, question + ': ' + why);
// One question about several countries: what a person says counts for this form alone, and is found under the name it was asked by, also when a list of the page knew none of our answers.
{
  const several = { id: 'several', required: true, ...q('combobox', 'Are you authorized to work in any of these regions without requiring sponsorship: United States, Canada, Ireland or the UK?', ['Yes', 'No']) };
  for (const details of [{}, { authorised: 'yes', sponsorship: 'yes', visaType: 'stamp-1g', city: 'Dublin' }, { authorised: 'yes', sponsorship: 'no', visaType: 'citizen' }]) {
    const [ask] = plan([several], bank(details), { nothingFits: true }).asks;
    assert.equal(ask.keep, false, 'an answer about five countries is not kept as one about the United Kingdom');
    assert.equal(plan([several], bank(details), { own: new Map([[ask.key, 'Yes']]) }).answers[0]?.option, 'Yes', 'and it goes into the form');
  }
}
// Details as people type them: the towns without the country, the number without its code.
const D = bank({ authorised: 'yes', sponsorship: 'no', visaType: 'citizen', phone: '085 000 0001', city: 'Dublin', locations: 'Dublin, Cork' }), CODES = ['Germany +49', 'Ireland +353', 'United Kingdom +44'];
const TOWNS = ['Dublin, California, United States', 'Dublin, County Dublin, Ireland', 'Dublin, Georgia, United States'];
for (const [question, details, want, why] of [
  [q('radio', 'Are you authorised to work in Ireland?', ['Yes', 'No']), D, 'Yes', 'Dublin and Cork are in Ireland'], [q('radio', 'Are you authorised to work in the UK?', ['Yes', 'No']), D, null, 'and not in the UK'],
  [q('radio', 'Are you authorised to work in Ireland?', ['Yes', 'No']), bank({ authorised: 'yes', locations: 'London, Leeds', phone: '+44 7700 900000' }), null, 'nobody said a word of Ireland'],
  [q('radio', 'Are you authorised to work in Ireland?', ['Yes', 'No']), bank({ authorised: 'yes', locations: 'Berlin, Germany; Dublin', phone: '+49 30 000000' }), 'Yes', 'a country named and a town of another'],
  [q('radio', 'Are you authorised to work in Ireland?', ['Yes', 'No']), bank({ authorised: 'yes', locations: 'Dublin, United States', phone: '+1 614 555 0100' }), null, 'another Dublin'],
  [q('select', 'Country', CODES), bank({ phone: '085 000 0001', city: 'Dublin, OH' }), null, 'and another'], [q('select', 'Location (City)', TOWNS), D, TOWNS[1], 'the Dublin of this customer'], [q('select', 'Location (City)', TOWNS), bank({ city: 'Dublin', phone: '+1 614 555 0100', locations: 'Dublin, Ohio' }), null, 'no Dublin for sure'],
  [q('select', 'Country', CODES), D, 'Ireland +353', 'an Irish mobile number of somebody in Dublin'], [q('select', 'Country', CODES), bank({ phone: '085 000 0001', city: 'Passau' }), null, 'the same digits somewhere else'],
  [q('select', 'Country', CODES), bank({ phone: '00353 85 000 0003', city: 'Galway' }), 'Ireland +353', '00 is a +'],
]) assert.equal(pick(question, details), want, question.label + ': ' + why);
for (const [typed, want] of [['+353 (0)85 000 0002', '+353 85 000 0002'], ['+44(0)7700 900000', '+44 7700 900000'], ['00353 85 000 0003', '+353 85 000 0003'], ['085 000 0001', '085 000 0001'], ['(01) 000 0000', '(01) 000 0000'], [' +353 85 000 0001 ', '+353 85 000 0001'], ['', null]])
  assert.equal(bank({ phone: typed }).phone, want, 'a number that a form takes: ' + typed);
// First and last name: from the full name where there is only one way to read it. Else a person says it, once for all forms, whatever a form calls the box.
for (const [full, first, last] of [['Riya Test', 'Riya', 'Test'], ['  Seán  Ó Súilleabháin ', 'Seán', 'Ó Súilleabháin'], ['Ana de Souza', 'Ana', 'de Souza'], ['Conor O\'Brien', 'Conor', 'O\'Brien'], ['Sunita', 'Sunita', undefined],
  ['Ana de la Cruz', 'Ana', 'de la Cruz'], ['Omar Al Farsi', 'Omar', 'Al Farsi'], ['María de los Ángeles García', undefined, undefined], ['Nguyen Le Anh', undefined, undefined], ['María José García-Márquez', undefined, undefined], ['Sai Teja Reddy Konda', undefined, undefined], ['', undefined, undefined]]) {
  const fields = Object.fromEntries(__probe.names(full).map(({ key, value }) => [key, value]));
  assert.deepEqual([fields['full-name'], fields['first-name'], fields['last-name']], [full.trim().replace(/\s+/g, ' ') || undefined, first, last], 'the name ' + full);
}
for (const [label, key] of [['First name', 'first-name'], ['Given Name(s) *', 'first-name'], ['Forename', 'first-name'], ['Legal first name', 'first-name'], ['Last Name', 'last-name'], ['Surname *', 'last-name'], ['Family name', 'last-name'], ['Preferred first name', 'w:preferred first name'], ['First name of your manager', 'w:first name of your manager']])
  assert.deepEqual(one(q('text', label), D).asks.map((ask) => [ask.key, ask.keep, key.startsWith('w:') || __probe.forAi(ask)]), [[key, true, key.startsWith('w:')]], label + ': the AI never makes up a name');
// What is asked, and what comes back from a person. An answer about one employer stays with that form; consent is asked every time.
const asked = (question, b = F) => { const [{ keep, kind, options }] = one(question, b).asks; return [kind, keep, options.length]; };
assert.deepEqual(asked(q('radio', 'Do you hold a forklift licence?', ['Yes', 'No'])), ['choice', true, 2]);
assert.deepEqual(asked(q('checkboxes', 'Which shifts suit you?', ['Early', 'Late'])), ['choices', true, 2]);
assert.deepEqual(asked(q('radio', 'Have you worked for our company before?', ['Yes', 'No'])), ['choice', false, 2], 'about this employer: only for this form');
assert.deepEqual(asked(q('text', 'Why this role?', [], { long: true })), ['long', false, 0]);
assert.deepEqual([asked(q('text', 'What is your preferred programming language?')), asked(q('text', 'Who referred you?'))], [['text', true, 0], ['text', false, 0]], '"preferred" is no referral: kept for the next form');
assert.deepEqual(asked(q('checkbox', 'I agree to the privacy notice')), ['consent', false, 0]);
// Forms ask for consent in many words. Each is asked for every form and never kept for the next one (QA 30 Dec 2026).
for (const words of ['I accept the candidate notice', 'I understand that my data will be stored', 'I authorise you to contact my referees', 'I authorize a background check', 'I have read and understood the candidate information',
  'I have read and accept the above', 'I allow you to keep my CV for other roles', 'I give permission to share my details with your clients', 'Keep my details on file for 12 months', 'I hereby declare the above is correct']) {
  assert.deepEqual(asked(q('checkbox', words)), ['consent', false, 0], words);
}
// A box about what somebody can do is no consent.
for (const words of ['I have a full driving licence', 'I can work at weekends', 'I am available immediately']) assert.notEqual(asked(q('checkbox', words))?.[0], 'consent', words);
// No application needs the number of somebody's papers: never asked, never kept, never typed. Its box stays empty, and a form that insists on it is for a person.
for (const label of ['PPS number', 'Passport number', 'Date of birth', 'IBAN']) {
  assert.deepEqual(one(q('text', label), F), { answers: [], asks: [], byHand: [label] }, label + ' is not asked');
  assert.deepEqual(one(q('text', label, [], { required: false }), F), { answers: [], asks: [], byHand: [] }, label + ' stays empty');
}
const given = (own, kept = []) => ({ own: new Map(own), kept: new Map(kept), company: 'Initech' });
const forklift = q('radio', 'Do you hold a forklift licence?', ['No', 'Yes, I do']), forkliftKey = one(forklift, F).asks[0].key;
assert.equal(plan([forklift], F, given([], [[forkliftKey, 'Yes']])).answers[0].option, 'Yes, I do', 'an answer from another form, in the words of this one');
assert.equal(plan([forklift], F, given([[forkliftKey, 'No']], [[forkliftKey, 'Yes']])).answers[0].option, 'No', 'what was said for this form comes first');
const consent = q('checkbox', 'I agree to the privacy notice'), consentKey = one(consent, F).asks[0].key;
assert.equal(plan([consent], F, given([], [[consentKey, 'Yes']])).asks.length, 1, 'consent given on another form counts for nothing here');
assert.equal(plan([consent], F, given([[consentKey, 'Yes']])).answers[0].check, true, 'given for this form it is ticked');
assert.equal(plan([q('text', 'PPS number')], F, given([['w:pps number', '1234567T']])).answers.length, 0, 'a number of somebody\'s papers is never typed');
assert.equal(plan([q('radio', 'Have you worked for Initech before?', ['Yes', 'No'])], F, given([], [])).asks[0].keep, false, 'the employer named: only for this form');
assert.deepEqual(plan([q('checkboxes', 'Which shifts suit you?', ['Early', 'Late', 'Night'])], F, given([['w:which shifts suit you', 'Early\nNight']])).answers.map((a) => a.option), ['Early', 'Night'], 'several choices');
assert.deepEqual(plan([q('select', 'Which site?', ['Naas', 'Athlone'])], F, given([['w:which site', 'Galway']])).asks.map((ask) => ask.question), ['Which site?'], 'an answer this form does not offer is asked again');
// Typed answers for the audit trail: known kinds only, never a secret, short values.
const typed = __probe.entries([
  { field: 'Email', kind: 'text', key: 'email', value: 'eva@example.com', step: 0 },
  { field: 'Password', kind: 'text', key: 'password', value: 'Pw-not-typed-1' },
  { field: 'Enter the code we sent', kind: 'text', value: 'ABC-123' },
  { field: 'Verification', kind: 'text', value: '482916' },
  { field: 'Anything', kind: 'text', value: '123456' },
  { field: 'Sponsorship', kind: 'select', key: 'sponsorship', value: 'No', step: 2 },
  { field: 'Long', kind: 'text', value: 'x'.repeat(900) },
  { field: 'Postal code', kind: 'text', key: 'postcode', value: '10115' },
  { field: 'Bad kind', kind: 'script', value: 'x' },
  { field: 'Empty', kind: 'text', value: '  ' },
]);
assert.deepEqual(typed.map((t) => t.field), ['Email', 'Sponsorship', 'Long', 'Postal code'], 'secrets, codes, unknown kinds and empty values are dropped');
assert.equal(typed[1].step, 2);
assert.equal(typed[2].value.length, 500);
assert.deepEqual(__probe.entries('x'), []);
// Source names and job-site systems.
assert.deepEqual(['workday', 'Greenhouse', ' personio ', 'Some board', '', null].map(__probe.sourceName), ['Workday', 'Greenhouse', 'Personio', 'Other', null, null]);
assert.throws(() => __probe.sourceName('x'.repeat(41)), /40 characters/);
assert.deepEqual(['https://acme.wd3.myworkdayjobs.com/Careers/job/1', 'https://apply.workable.com/j/1', 'https://acme.jobs.personio.de/job/1',
  'https://boards.greenhouse.io/acme/jobs/1', 'https://careers.acme.example/1', 'not a link'].map(__probe.systemOf),
['Workday', 'Workable', 'Personio', 'Greenhouse', 'Employer site', 'Unknown']);
// The staff page offers the same decline reasons as the server accepts.
const page = await readFile(new URL('../dist/staff-apply-queue.js', import.meta.url), 'utf8');
for (const [id, label] of Object.entries(__probe.reasons)) assert.ok(page.includes(id + ": '" + label + "'") || page.includes("'" + id + "': '" + label + "'"), 'reason ' + id);
assert.match(page, /decision: 'decline', reason \}/, 'Decline sends the reason');
assert.match(page, /BASE \+ '\/results'/, 'the results section reads the results route');

// ---------- Part 2: the worker ----------
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
for (const name of names) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
assert.ok(names.includes('0042_job_sources_forms.sql'), 'the 0042 migration is there');
assert.ok((await readFile(new URL('meta/_journal.json', migrations), 'utf8')).includes('0042_job_sources_forms'), '0042 is in the journal');
assert.match(await readFile(new URL('0042_job_sources_forms.sql', migrations), 'utf8').then((text) => text.replace(/--.*$/gm, '')),
  /^\s*ALTER TABLE matches ADD COLUMN source[^;]+;\s*ALTER TABLE matches ADD COLUMN decline_reason[^;]+;\s*CREATE TABLE applydesk_form_entries[^;]+;\s*CREATE INDEX[^;]+;\s*$/,
  'the migration only adds');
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com',
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30) };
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
async function agent(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { ...headers, authorization: 'Bearer ' + key,
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const at = new Date().toISOString();
const FORM = { phone: '+353 85 000 0001', city: 'Dublin', visaType: 'stamp-1g', sponsorship: 'no', authorised: 'yes', noticePeriod: '1-month',
  educationLevel: 'master', drivingLicence: 'yes', roles: 'Sales Development Representative', locations: 'Dublin, Ireland' };
for (const id of ['owner', 'desk']) await call('/api/account', { method: 'POST', headers: as(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });
await call('/api/account', { method: 'POST', headers: as('eva') });
await call('/api/me/details', { method: 'PUT', headers: as('eva'),
  data: { values: { name: 'Eva Example', locations: 'Dublin', educationLevel: 'master', roles: 'SDR', skills: 'Sales' } } });
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('eva', 'cv-eva', 'cv.pdf', 10, ?)").run(at);
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('eva', 'active', 1, 'cv-eva', ?, ?)").run(JSON.stringify(FORM), at);
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES ('eva:svc', 'eva', 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`).run(at, at);
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('eva', 1, 12, ?, 1, 'owner@example.com', ?)").run(at, at);
key = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'desk-forms' } }, 201)).key;
const E = { candidateId: 'eva', email: 'eva@example.com' };
await agent('/api/agent/leases', { method: 'POST', data: { ...E, stage: 'find' } });
let seq = 0;
const hex = () => (++seq).toString(16).padStart(32, '0');
const sync = async (records) => (await agent('/api/agent/sync', { method: 'POST', data: { schema: 'gradharbour.applydesk.push.v2', records } })).results;
const job = (n, extra = {}) => ({ key: hex(), kind: 'match', ...E, company: 'Employer ' + n, role: 'Sales Development Representative', location: 'Dublin',
  url: 'https://jobs.example.com/eva/' + n, ...extra });

// 56: each match keeps where it was found; an unknown name is "Other"; a missing one stays empty; a long one is refused.
const made = await sync([job(1, { source: 'Workday', url: 'https://exampleco.wd3.myworkdayjobs.com/Careers/job/Dublin/SDR_R-1' }),
  job(2, { source: 'workable', url: 'https://apply.workable.com/j/AB12' }), job(3, { source: 'A board we never heard of' }), job(4), job(5, { source: 'x'.repeat(41) })]);
assert.deepEqual(made.map((r) => r.state + (r.status ? ' ' + r.status : '')), ['created', 'created', 'created', 'created', 'rejected 422'], JSON.stringify(made));
const src = (id) => sql.prepare('SELECT source FROM matches WHERE id = ?').get(id).source;
assert.deepEqual(made.slice(0, 4).map((r) => src(r.id)), ['Workday', 'Workable', 'Other', null]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM matches WHERE url = 'https://jobs.example.com/eva/5'").get().n, 0, 'nothing saved for a refused record');

// 56: a decline needs a reason, keeps it, and the agent context carries it.
for (const r of made.slice(0, 4)) {
  assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(r.id).state, 'ready-to-decide', 'a found role waits for the team');
}
const decide = (id, data, headers = owner, status = 200) => call('/api/staff/apply-queue/' + id + '/decide', { method: 'POST', headers, data }, status);
const [w, k, o, n] = made.map((r) => r.id);
assert.match((await decide(w, { decision: 'decline' }, owner, 422)).error, /^Say why: level, field, location, employer, pay, permission, language, other\.$/);
await decide(w, { decision: 'decline', reason: 'bored' }, owner, 422);
await decide(w, { decision: 'decline', reason: 'toString' }, owner, 422);
await decide(w, { decision: 'decline', reason: ['pay'] }, owner, 422);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(w).decision, 'pending', 'a refused decline changes nothing');
await decide(w, { decision: 'decline', reason: 'pay' }, as('desk'), 403);
// The reason is saved with the decision. When its write fails nothing is declined, so the same press works again: a role that was
// declined without its reason could never get it back (QA 23 Dec 2026).
const working = DB.prepare;
DB.prepare = (query) => (/SET decline_reason/.test(query) ? Object.assign(new Statement(query), { bind() { return this; }, all() { throw new Error('D1 is down'); } }) : working(query));
try { await decide(w, { decision: 'decline', reason: 'pay' }, owner, 503); } finally { DB.prepare = working; }
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(w).decision, 'pending', 'no reason saved: not declined either');
assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(w).state, 'ready-to-decide');
const declinedInLog = () => sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet team declined a role'").get().n;
assert.equal(declinedInLog(), 0, 'and nothing in the log');
await decide(w, { decision: 'decline', reason: 'pay' });
assert.deepEqual({ ...sql.prepare('SELECT decision, decline_reason FROM matches WHERE id = ?').get(w) }, { decision: 'declined', decline_reason: 'pay' });
assert.equal(declinedInLog(), 1);
assert.equal((await decide(w, { decision: 'decline', reason: 'level' })).already, true, 'a second decline is no new decision');
assert.equal(sql.prepare('SELECT decline_reason FROM matches WHERE id = ?').get(w).decline_reason, 'pay', 'and does not change the reason');
await decide(k, { decision: 'decline', reason: 'employer' });
const context = await agent('/api/agent/people/eva', { headers: { 'x-candidate-email': 'eva@example.com' } });
const byId = Object.fromEntries(context.matches.map((m) => [m.id, m]));
assert.deepEqual([byId[w].declineReason, byId[k].declineReason, 'declineReason' in byId[o], 'declineReason' in byId[n]], ['pay', 'employer', false, false]);
// The customer never reads the reason: a declined role is not on their page, and the copy of their data has the role without the reason.
const theirPage = await call('/api/progress', { headers: as('eva') });
const theirCopy = await call('/api/application-service/export', { headers: as('eva') });
assert.ok(!theirPage.applications.some((item) => item.id === w || item.id === k), 'a declined role is not on the customer\'s page');
assert.deepEqual([w, k].map((id) => theirCopy.matches.find((item) => item.id === id).decision), ['declined', 'declined']);
for (const answer of [theirPage, theirCopy]) assert.doesNotMatch(JSON.stringify(answer), /declineReason|decline_reason|"pay"/, 'no reason for the customer');

// 56: results by source and by job-site system, for staff with operations access only.
await call('/api/staff/apply-queue/results', { headers: as('desk') }, 403);
await call('/api/staff/apply-queue/results', { headers: as('eva') }, 403);
const results = await call('/api/staff/apply-queue/results', { headers: owner });
const row = (list, name) => list.find((g) => g.name === name);
assert.deepEqual(row(results.bySource, 'Workday'), { name: 'Workday', found: 1, approved: 0, declined: 1, applied: 0, interviews: 0, offers: 0, rejected: 0 });
assert.deepEqual([row(results.bySource, 'Workable').declined, row(results.bySource, 'Other').found, row(results.bySource, 'Not recorded').found], [1, 1, 1]);
assert.deepEqual([row(results.bySystem, 'Workday').found, row(results.bySystem, 'Workable').found, row(results.bySystem, 'Employer site').found], [1, 1, 2]);
assert.deepEqual([...results.declineReasons].sort((a, b) => a.reason.localeCompare(b.reason)),
  [{ reason: 'employer', label: 'Not this employer', count: 1 }, { reason: 'pay', label: 'Pay too low', count: 1 }]);
assert.equal(results.days, 90);
// An interview or an offer that was reached still counts after the answer changed (QA 23 Dec 2026, D11).
for (const [id, status, interviewAt, offerAt] of [['r1', 'interview', null, null], ['r2', 'rejected', results.since, null], ['r3', 'offer', results.since, results.since], ['r4', 'rejected', results.since, results.since], ['r5', 'rejected', null, null],
  // An offer with no interview date (a direct offer, or a row from before the dates were kept) counts as both, as in Today and Reporting.
  ['r6', 'offer', null, null], ['r7', 'rejected', null, results.since], ['r8', 'submitted', null, null]]) {
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at, decision, source) VALUES (?, 'eva', 'Reached', 'Analyst', 'Dublin', ?, '', ?, 'approved', 'Lever')")
    .run('m-' + id, 'https://jobs.lever.co/reached/' + id, new Date().toISOString());
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, first_interview_at, first_offer_at) VALUES (?, ?, ?, '', '', ?, ?, ?, ?)")
    .run('a-' + id, 'm-' + id, status, new Date().toISOString(), new Date().toISOString(), interviewAt, offerAt);
}
// r8: the employer's invitation is on record, and nobody changed the status.
sql.prepare("INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at) VALUES ('u-r8', 'a-r8', 'eva', 'email', 'interview', ?, 'agent:x', ?)").run(results.since, results.since);
assert.deepEqual(row((await call('/api/staff/apply-queue/results', { headers: owner })).bySource, 'Lever'),
  { name: 'Lever', found: 8, approved: 8, declined: 0, applied: 8, interviews: 7, offers: 4, rejected: 4 });
sql.exec("DELETE FROM application_updates WHERE id = 'u-r8'; DELETE FROM applications WHERE id LIKE 'a-r_'; DELETE FROM matches WHERE id LIKE 'm-r_'");

// 45: a cloud session that meets a question with no saved answer pauses for a person: Needs a person, the questions named in
// the note and the staff task, what was typed saved without secrets, and Submit never pressed.
const fills = [];
let fillResult = {};
let pageLook = { text: 'Apply', flags: [], atReview: true };
const browser = {
  async open() { return { sessionId: 'ps-' + crypto.randomUUID().slice(0, 8) }; },
  async look() { return pageLook; },
  async fill(sessionId, input) { fills.push(input); return fillResult; }, async who() { return []; },
  async liveView(sessionId) { return 'https://live.browser.example/view/' + sessionId; },
  async submit() { throw new Error('Submit must never be pressed in this check'); },
  async close() {},
};
await call('/api/staff/applydesk/settings', { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: false, parallel: 4, cloudLive: true } });
env.APPLYDESK_BROWSER = browser;
function readyRole(id) {
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, 'eva', 'Initech', 'SDR', 'Dublin', ?, '', ?)").run(id, 'https://apply.workable.com/j/' + id, at);
  sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES (?, 'eva', ?, 'tailored.pdf', 10, ?)").run('v-' + id, id, at);
  sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
  sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, route, state_at, updated_at) VALUES (?, 'eva', 'ready-to-apply', 'company-portal', ?, ?)").run(id, at, at);
  sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, 'owner@example.com', ?)").run('applydesk-open:' + id, at);
}
const start = (id) => call('/api/staff/apply-queue/' + id + '/cloud/start', { method: 'POST', headers: owner, data: {} });
readyRole('mq1');
fillResult = { filled: 3, cv: true, typed: [
  { field: 'Email', kind: 'text', key: 'email', value: 'eva@example.com', step: 0 },
  { field: 'Will you require sponsorship?', kind: 'select', key: 'sponsorship', value: 'No', step: 0 },
  { field: 'Account password', kind: 'text', key: 'password', value: 'never-kept-1', step: 0 },
  { field: 'Enter the code we emailed', kind: 'text', value: '493817', step: 0 }],
unanswered: [{ key: 'w:do you hold a forklift licence', question: 'Do you hold a forklift licence?', kind: 'choice', options: ['Yes', 'No'], keep: true },
  { key: 'w:i agree to the privacy notice', question: 'I agree to the privacy notice', kind: 'consent', options: [], keep: false }] };
const paused = await start('mq1');
assert.equal(paused.session.state, 'paused');
assert.deepEqual(fills[0].bank, __probe.bank(FORM, 'IE'), 'the cloud input carries the bank from the customer\'s saved answers, for a job in Ireland');
const queued = sql.prepare('SELECT state, reason, note, task_id FROM applydesk_queue WHERE match_id = ?').get('mq1');
assert.deepEqual([queued.state, queued.reason], ['needs-person', 'unreadable']);
assert.equal(queued.note, 'Answer in Operations, on the Apply queue page (no saved answer, so nothing was guessed): Do you hold a forklift licence?; I agree to the privacy notice');
const task = sql.prepare('SELECT title, notes, status FROM staff_tasks WHERE id = ?').get(queued.task_id);
assert.ok(task && task.status === 'todo', 'a task for the team');
assert.match(task.notes, /Note: Answer in Operations, on the Apply queue page \(no saved answer, so nothing was guessed\): Do you hold a forklift licence\?/);
const saved = sql.prepare('SELECT field, kind, answer_key AS answerKey, value, step FROM applydesk_form_entries WHERE match_id = ? ORDER BY field').all('mq1').map((r) => ({ ...r }));
assert.deepEqual(saved, [{ field: 'Email', kind: 'text', answerKey: 'email', value: 'eva@example.com', step: 0 },
  { field: 'Will you require sponsorship?', kind: 'select', answerKey: 'sponsorship', value: 'No', step: 0 }], 'what was typed is kept, never a secret');
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM applydesk_form_entries').all()).match(/never-kept|493817/), 'no secret in the table');
// The same question answered by a person: Done, continue fills again and, with nothing left, the session is ready for review.
fillResult = { filled: 0, typed: [], unanswered: [] };
sql.prepare("UPDATE applydesk_queue SET taken_by = 'owner@example.com', taken_at = ? WHERE match_id = 'mq1'").run(new Date().toISOString());
const resumed = await call('/api/staff/apply-queue/mq1/cloud/continue', { method: 'POST', headers: owner, data: {} });
assert.equal(resumed.session.state, 'review', 'answered by a person: ready for the named person to approve');
// Every question covered: no pause, straight to review; a failed save never stops the session.
readyRole('mq2');
fillResult = { filled: 2, typed: [{ field: 'Email', kind: 'text', key: 'email', value: 'eva@example.com' }], unanswered: [] };
assert.equal((await start('mq2')).session.state, 'review');
assert.equal(sql.prepare("SELECT state FROM applydesk_queue WHERE match_id = 'mq2'").get().state, 'ready-to-apply');
readyRole('mq3');
fillResult = { typed: 'not a list', unanswered: 'nor this' };
assert.equal((await start('mq3')).session.state, 'review', 'a provider answer of the wrong shape saves nothing and still works');
// The export and the deletion of an account include the typed answers.
const exported = await call('/api/application-service/export', { headers: as('eva') });
assert.deepEqual(exported.formEntries.map((e) => e.field).sort(), ['Email', 'Email', 'Will you require sponsorship?'], 'the account export lists them');
assert.ok(!JSON.stringify(exported).match(/decline_reason|declineReason/), 'the team\'s decline reason is a staff note: not in the export');
const admin = await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8');
assert.match(admin, /'applydesk_form_entries','applydesk_cloud_sessions'/, 'deleting an account deletes them before the sessions they point to');
assert.equal(env.GRADHARBOUR_SUBMISSIONS_ENABLED, undefined, 'the submissions switch is not touched');

// ---------- Part 3: a real Chrome on local test forms ----------
const chromePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find((path) => path && existsSync(path));
if (!chromePath) {
  if (process.env.CI) throw new Error('No Chrome found for the forms check: set CHROME_PATH.');
  console.log('ApplyJet forms check: parts 1 and 2 passed; no local Chrome, so the form part was skipped.');
  process.exit(0);
}
const QUESTIONS = `<label for="sp">Will you now or in the future require visa sponsorship? *</label>
  <select id="sp" name="sp" required><option value="">Select one</option><option value="y">Yes</option><option value="n">No</option></select>
  <fieldset><legend>Are you legally authorised to work in Ireland? *</legend><label><input type="radio" name="rtw" value="1" required> Yes</label>
  <label><input type="radio" name="rtw" value="0"> No</label></fieldset>
  <fieldset><legend>Gender</legend><label><input type="checkbox" name="g" value="f"> Woman</label><label><input type="checkbox" name="g" value="m"> Man</label>
  <label><input type="checkbox" name="g" value="x"> Prefer not to say</label></fieldset>
  <label><input type="checkbox" name="dl"> I hold a full driving licence</label>
  <label>How did you hear about us? <select name="heard"><option value="">Choose</option><option>LinkedIn</option><option>Company website</option></select></label>
  <label><input type="checkbox" name="consent"> I agree to the privacy notice</label>`;
let posts = 0;
const pages = {
  '/one': `<!doctype html><title>Apply</title><form method="post" action="/done"><label>First name <input name="fn" required></label>
    <label>Last name <input name="ln" required></label><label>Email <input type="email" name="email" required></label>${QUESTIONS}
    <label>Account password <input type="password" name="pw"></label><button type="submit">Submit application</button></form>`,
  '/unknown': `<!doctype html><title>Apply</title><form method="post" action="/done"><label>Email <input type="email" name="email" required></label>
    <label>Phone <input name="phone" required></label><label for="fk">Do you hold a forklift licence? *</label>
    <select id="fk" name="fk" required><option value="">Select</option><option>Yes</option><option>No</option></select>
    <label><input type="checkbox" name="consent" required> I agree to the privacy notice *</label><button type="submit">Submit application</button></form>`,
  '/step1': `<!doctype html><title>Step 1</title><form method="get" action="/step2"><label>Email <input type="email" name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="submit">Next</button></form>`,
  '/step2': `<!doctype html><title>Step 2</title><form method="post" action="/done">${QUESTIONS}<button type="submit">Submit application</button></form>`,
  '/stuck-next': `<!doctype html><title>Step 1</title><form onsubmit="return false"><label>Email <input type="email" name="email" required></label>
    <label>Phone <input name="phone" required></label><button type="button">Next</button></form>`,
  '/sign-in-next': `<!doctype html><title>Sign in</title><form method="get" action="/step2"><label>Email <input type="email" name="email" required></label>
    <label>Password <input type="password" name="password"></label><button type="submit">Continue</button></form>`,
};
const server = createServer((request, response) => {
  if (request.method === 'POST') { posts++; request.resume(); response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>Thank you</h1>'); return; }
  const body = pages[request.url.split('?')[0]];
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html' }).end(body || 'not found');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const local = 'http://127.0.0.1:' + server.address().port;
const profileDir = await mkdtemp(join(tmpdir(), 'gh-forms-check-'));
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profileDir, '--no-first-run',
  '--no-default-browser-check', '--disable-gpu', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
let socketUrl = null;
for (let i = 0; i < 400 && !socketUrl; i++) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  try { const [port, path] = (await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); socketUrl = `ws://127.0.0.1:${port}${path}`; } catch { /* starting */ }
}
assert.ok(socketUrl, 'Chrome started');
const connect = () => new Promise((resolve, reject) => {
  const socket = new WebSocket(socketUrl);
  socket.addEventListener('open', () => resolve(socket), { once: true });
  socket.addEventListener('error', () => reject(new Error('no connection')), { once: true });
});
const provider = __probe.provider({ acquire: async () => 'local', connect }, async () => null);
const peek = async (sessionId, expression) => {
  const socket = await connect();
  const reply = (id) => new Promise((resolve) => socket.addEventListener('message', function on(event) {
    const message = JSON.parse(event.data); if (message.id === id) { socket.removeEventListener('message', on); resolve(message.result); } }));
  socket.send(JSON.stringify({ id: 1, method: 'Target.attachToTarget', params: { targetId: sessionId.split('|')[1], flatten: true } }));
  const { sessionId: pageSession } = await reply(1);
  socket.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression, returnByValue: true }, sessionId: pageSession }));
  const value = (await reply(2)).result.value;
  socket.close();
  return value;
};
const ANSWERS = `({ sp: document.querySelector('[name=sp]').value, rtw: document.querySelector('[name=rtw]:checked')?.value ?? null,
  g: [...document.querySelectorAll('[name=g]:checked')].map((e) => e.value), dl: document.querySelector('[name=dl]').checked,
  heard: document.querySelector('[name=heard]').value, consent: document.querySelector('[name=consent]').checked, pw: document.querySelector('[name=pw]')?.value ?? '' })`;
const WANT = { sp: 'n', rtw: '1', g: ['x'], dl: true, heard: 'Company website', consent: false, pw: '' };
const input = { fields: [{ key: 'email', value: 'eva@example.com' }, { key: 'first-name', value: 'Eva' }, { key: 'last-name', value: 'Example' },
  { key: 'full-name', value: 'Eva Example' }, { key: 'phone', value: '+353 85 000 0001' }], cv: null, coverLetter: null, bank: __probe.bank(FORM) };
try {
  for (const round of [1, 2]) {
    const { sessionId } = await provider.open({ url: local + '/one' });
    const result = await provider.fill(sessionId, input);
    assert.deepEqual(result.unanswered, [], 'round ' + round + ': every question is covered');
    assert.deepEqual(result.typed.map((t) => t.field), ['First name', 'Last name', 'Email', 'Will you now or in the future require visa sponsorship?',
      'How did you hear about us?', 'Are you legally authorised to work in Ireland?', 'Gender', 'I hold a full driving licence'], 'each answer under its question');
    assert.equal(result.steps, 1);
    assert.deepEqual(await peek(sessionId, ANSWERS), WANT, 'select, radio, check boxes and the licence box are set; consent and password left');
    assert.equal((await provider.look(sessionId)).atReview, true, 'ready for a person to review');
    const kinds = result.typed.map((t) => t.kind + ':' + (t.key || ''));
    for (const want of ['text:email', 'text:first-name', 'select:sponsorship', 'radio:right-to-work', 'checkboxes:diversity', 'checkbox:driving-licence', 'select:heard']) {
      assert.ok(kinds.includes(want), 'typed lists ' + want + ' in ' + kinds.join(','));
    }
    assert.ok(!JSON.stringify(result.typed).match(/password|privacy/i), 'no password box and no consent box in the typed answers');
    assert.equal(posts, 0, 'nothing was sent');
  }
  const unknownPage = await provider.open({ url: local + '/unknown' });
  const stopped = await provider.fill(unknownPage.sessionId, input);
  assert.deepEqual(stopped.unanswered.map((ask) => ask.question), ['Do you hold a forklift licence?', 'I agree to the privacy notice'], 'the questions for a person, named');
  assert.equal(await peek(unknownPage.sessionId, "document.querySelector('[name=fk]').value"), '', 'nothing guessed');
  assert.equal(await peek(unknownPage.sessionId, "document.querySelector('[name=consent]').checked"), false, 'consent never ticked by software');
  const steps = await provider.open({ url: local + '/step1' });
  const two = await provider.fill(steps.sessionId, input);
  assert.equal(two.steps, 2, 'Next was pressed once');
  assert.equal(await peek(steps.sessionId, 'location.pathname'), '/step2');
  assert.deepEqual(await peek(steps.sessionId, ANSWERS), WANT, 'the second page is answered the same way');
  assert.deepEqual([...new Set(two.typed.map((t) => t.step))], [0, 1], 'each answer is kept with its page');
  assert.equal((await provider.look(steps.sessionId)).atReview, true);
  assert.equal(posts, 0, 'Submit is never pressed: only Next');
  const stuck = await provider.open({ url: local + '/stuck-next' });
  const still = await provider.fill(stuck.sessionId, input);
  assert.equal(still.steps, 1, 'a Next that does not move the page on is pressed once, then a person looks');
  const signIn = await provider.open({ url: local + '/sign-in-next' });
  await provider.fill(signIn.sessionId, input);
  assert.equal(await peek(signIn.sessionId, 'location.pathname'), '/sign-in-next', 'Continue is never pressed on a page with a password box');
  assert.equal(await peek(signIn.sessionId, "document.querySelector('[name=password]').value"), '', 'and the password box stays empty');
  await provider.close('local');
  console.log('ApplyJet forms check passed: answer plan, decline reasons, results by source, paused questions with a task, typed answers, real forms with Next.');
} finally {
  chrome.kill();
  server.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(profileDir, { recursive: true, force: true }).catch(() => {});
}
