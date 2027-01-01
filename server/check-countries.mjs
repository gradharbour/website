// Customers from any country (Deepak, 31 December 2026: "make sure data should not get mixed up as our customers can be from any part of world and thir locaction can be anywhere for their
// job hunt"). 1. Phones with the code of the country somebody lives in. 2. Every form is answered for the country of its question or its job: permission, sponsorship, visa and pay of one
// country are never given for another. 3. Whose details stand in a page. 4. Ten customers from ten countries at the same time: what they type, the jobs they get and the papers of
// their forms. Made-up people only.
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { as, day, iso, makeWorld } from '../scripts/data-world.mjs';
import { LAND, landList, landMoney, landName, landOf, landSaid, landsOf, phoneWhole, samePhone } from '../dist/countries.js';

const probeFile = new URL('../dist/server/countries-probe.mjs', import.meta.url);
await writeFile(probeFile, (await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8')).replace('export default createWorker(',
  'export const __probe = { plan: applydeskFormPlan, bank: applydeskFormBank, countries: formCountries, answersAt: formAnswersAt, stranger: formStranger, landOfRole, profile: serviceProfile, missing: serviceAnswersMissing, lands: jpLands, words: jfWords, tick: jobsFillTick };\nexport default createWorker('));
const { __probe } = await import(probeFile.href);
await rm(probeFile);
const { plan, bank, countries, answersAt, stranger, landOfRole } = __probe;

// ---------- 1. Countries and phones ----------
assert.ok(LAND.size >= 170 && landList().length === LAND.size && landList().every(([code, name]) => /^[A-Z]{2}$/.test(code) && name && name !== code), 'every country has its name');
assert.ok([...LAND.values()].every(({ dial, money }) => /^\d{1,3}$/.test(dial) && /^[A-Z]{3}$/.test(money)), 'and its code and money');
// As people write their number at home, and the whole one. A number without its country says nothing.
for (const [typed, home, whole] of [['085 123 4567', 'IE', '+353 851234567'], ['(01) 234 5678', 'IE', '+353 12345678'], ['07700 900123', 'GB', '+44 7700900123'], ['98765 43210', 'IN', '+91 9876543210'], ['098765 43210', 'IN', '+91 9876543210'],
  ['0151 23456789', 'DE', '+49 15123456789'], ['06 12 34 56 78', 'FR', '+33 612345678'], ['312 345 6789', 'IT', '+39 3123456789'], ['06 1234 5678', 'IT', '+39 0612345678'], ['0803 123 4567', 'NG', '+234 8031234567'], ['050 123 4567', 'AE', '+971 501234567'],
  ['(11) 91234-5678', 'BR', '+55 11912345678'], ['090-1234-5678', 'JP', '+81 9012345678'], ['(212) 555-0123', 'US', '+1 2125550123'], ['1 212 555 0123', 'US', '+1 2125550123'], ['+91 98765 43210', 'IE', '+91 9876543210'], ['0091 98765 43210', 'IE', '+91 9876543210'],
  ['+353 (0)85 123 4567', 'IN', '+353 851234567'], ['0851234567', '', ''], ['hello', 'IE', ''], ['', 'IE', '']]) assert.equal(phoneWhole(typed, home), whole, `${typed} of somebody in ${home || 'no country'}`);
assert.ok(samePhone('085 123 4567', '+353 (0)85 1234567', 'IE') && !samePhone('085 123 4567', '085 123 4568', 'IE') && !samePhone('', '', 'IE'));

// ---------- 2. The names of countries in a question, and the country of a job ----------
for (const [text, names] of [['Are you authorised to work in Germany?', ['Germany']], ['Do you have the right to work in Nigeria?', ['Nigeria']], ['Turkey', ['Turkey']], ['Türkiye', ['Turkey']], ['Czech Republic', ['Czechia']], ["Côte d'Ivoire", ['Ivory Coast']], ['Korea, Republic of', ['South Korea']],
  ['Viet Nam', ['Vietnam']], ['Northern Ireland', ['United Kingdom']], ['UK or Ireland', ['Ireland', 'United Kingdom']], ['New Mexico', []], ['Mexico', ['Mexico']], ['Newark, New Jersey', []], ['Georgia', ['Georgia']], ['Atlanta, Georgia', []], ['Tell us about us', []], ['Nigerian', []], ['Bosnia & Herzegovina', ['Bosnia and Herzegovina']]])
  assert.deepEqual(countries(text).sort(), names.sort(), text);
for (const [location, land] of [['Dublin', 'IE'], ['Berlin, Germany', 'DE'], ['London', 'GB'], ['Dublin, Ohio', 'US'], ['Remote', ''], ['Remote - EMEA', ''], ['Dublin or London', ''], ['Bengaluru', 'IN'], ['Lagos, Nigeria', 'NG'], ['São Paulo, Brazil', 'BR'], [null, '']])
  assert.equal(landOfRole({ location }), land, String(location));

// ---------- 3. One customer, three countries ----------
// Lives in India. Germany first, with a permit; Ireland with a stamp; the United Kingdom without permission yet.
const ASHA = { name: 'Asha Example', phone: '+91 9876543210', lives: 'IN', city: 'Pune', country: 'DE', locations: 'Berlin, Munich', authorised: 'yes', visaType: 'other', workRight: 'EU Blue Card', visaExpiry: '2029-05-01', sponsorship: 'no', expectedPay: 62000, minimumPay: 55000,
  more: [{ country: 'IE', locations: 'Dublin', authorised: 'yes', visaType: 'stamp-1g', visaExpiry: '2028-09-30', workRight: '', sponsorship: 'needs', expectedPay: 48000, minimumPay: 42000 },
    { country: 'GB', locations: 'London', authorised: 'no', visaType: 'none', visaExpiry: '', workRight: '', sponsorship: 'needs', expectedPay: 45000, minimumPay: null }] };
// Filled in the way everybody was before: nobody asked for a country.
const RIYA = { name: 'Riya Test', phone: '+353 85 000 0000', country: 'IE', city: 'Dublin', locations: 'Dublin', authorised: 'yes', visaType: 'stamp-1g', visaExpiry: '2028-09-30', sponsorship: 'needs', expectedPay: 42000, minimumPay: 38000 };
assert.deepEqual([landSaid(ASHA), landSaid(RIYA), landsOf(ASHA), landsOf(RIYA)], [true, false, ['DE', 'IE', 'GB'], ['IE']]);
assert.deepEqual([landOf(ASHA, 'IE').visaType, landOf(ASHA, 'GB').authorised, landOf(ASHA, 'FR').authorised, landOf(ASHA, 'FR').unknown, landOf(ASHA, 'FR').name], ['stamp-1g', 'no', null, true, 'Asha Example']);
const q = (kind, label, options = [], extra = {}) => ({ id: 'q', kind, label, options, required: true, answered: false, ...extra }), YES = ['Yes', 'No'];
const say = (who, land, question, given) => { const { answers, asks } = plan([question], bank(who, land), given); const [one] = answers; return one ? one.option ?? one.value ?? one.check : asks[0] ? 'asks ' + asks[0].key : 'by hand'; };
const RIGHT = 'Are you legally authorised to work in the country of this job?', SPONSOR = 'Will you require visa sponsorship?', PAY = 'Expected salary';
const table = [
  // question, then what is said at a job in Germany, Ireland, the United Kingdom, France and one that does not say where it is
  [q('select', RIGHT, YES), 'Yes', 'Yes', 'No', 'asks right-to-work:France', 'asks w:'],
  [q('select', SPONSOR, YES), 'No', 'Yes', 'Yes', 'asks sponsorship:France', 'asks w:'],
  [q('select', 'Do you have the right to work in Ireland?', YES), 'Yes', 'Yes', 'Yes', 'Yes', 'Yes'],
  [q('select', 'Do you have the right to work in the UK?', YES), 'No', 'No', 'No', 'No', 'No'],
  [q('select', 'Do you have the right to work in Spain?', YES), 'asks right-to-work:Spain', 'asks right-to-work:Spain', 'asks right-to-work:Spain', 'asks right-to-work:Spain', 'asks right-to-work:Spain'],
  [q('text', 'What is your current visa status?'), 'EU Blue Card', 'Stamp 1G', 'No permission yet', 'asks visa-type:France', 'asks w:'],
  [q('select', 'Visa type', ['Blue card', 'Stamp 1G', 'Other']), 'Other', 'Stamp 1G', 'asks visa-type:United Kingdom', 'asks visa-type:France', 'asks w:'],
  [q('text', PAY), '62000', '48000', '45000', 'asks expected-pay:France', 'asks w:'],
  [q('text', 'Expected salary (GBP)'), 'asks expected-pay GBP', 'asks expected-pay:Ireland GBP', '45000', 'asks expected-pay:France GBP', 'asks w:'],
  [q('text', 'Expected salary (EUR)'), '62000', '48000', 'asks expected-pay:United Kingdom EUR', 'asks expected-pay:France', 'asks w:'],
  [q('text', 'Expected salary per month'), 'asks w:', 'asks w:', 'asks w:', 'asks w:', 'asks w:'],
  [q('select', 'Country', ['Germany', 'India', 'Ireland']), 'India', 'India', 'India', 'India', 'India'],
  [q('select', 'Phone country code', ['Germany +49', 'India +91', 'Ireland +353']), 'India +91', 'India +91', 'India +91', 'India +91', 'India +91'],
];
for (const [question, ...said] of table) for (const [n, land] of ['DE', 'IE', 'GB', 'FR', ''].entries()) {
  const got = say(ASHA, land, question), want = said[n];
  assert.ok(want === 'asks w:' ? got.startsWith('asks w:') : got === want, `${question.label} at a job in ${landName(land) || 'no country'}: ${got}, not ${want}`);
}
// The same for a customer of before: what is saved is about home. At home nothing changed, elsewhere a person is asked, once for each country.
assert.deepEqual([[q('select', RIGHT, YES), 'IE'], [q('select', RIGHT, YES), 'GB'], [q('select', RIGHT, YES), ''], [q('text', PAY), 'IE'], [q('text', PAY), 'GB'], [q('text', PAY), 'DE'], [q('text', 'Expected salary (GBP)'), 'IE'], [q('text', 'What is your visa status?'), 'DE']].map(([question, land]) => say(RIYA, land, question)),
  ['Yes', 'asks right-to-work:United Kingdom', 'Yes', '42000', 'asks expected-pay:United Kingdom', 'asks expected-pay:Germany', 'asks expected-pay GBP', 'asks visa-type:Germany']);
// What a person answered for one country is never used at a job in another one.
const kept = (key, answer) => ({ kept: new Map([[key, answer]]) }), PERMIT = q('select', 'Do you hold a valid work permit?', YES), TOOLS = q('text', 'Which tools have you used?');
const keyAt = (land, question) => say(ASHA, land, question).slice('asks '.length);
assert.notEqual(keyAt('DE', PERMIT), keyAt('IE', PERMIT)); assert.notEqual(keyAt('IE', PERMIT), keyAt('GB', PERMIT)); assert.equal(keyAt('DE', TOOLS), keyAt('GB', TOOLS), 'a question that has nothing to do with a country is asked once');
assert.equal(say(ASHA, 'IE', PERMIT, kept(keyAt('IE', PERMIT), 'Yes')), 'Yes'); assert.match(say(ASHA, 'GB', PERMIT, kept(keyAt('IE', PERMIT), 'Yes')), /^asks /);
assert.equal(say(ASHA, 'FR', q('select', RIGHT, YES), kept('right-to-work:France', 'No')), 'No'); assert.equal(say(ASHA, 'IE', q('select', RIGHT, YES), kept('right-to-work:France', 'No')), 'Yes');
// Pay goes out in its own money alone, wherever the customer is from.
for (const [country, pay, own, other] of [['IN', 1800000, 'Expected salary (INR)', 'Expected salary (USD)'], ['US', 95000, 'Desired salary ($)', 'Desired salary (€)'], ['BR', 120000, 'Expected salary (R$)', 'Expected salary (USD)'], ['JP', 7000000, 'Expected annual salary (JPY)', 'Expected salary (EUR)'], ['AE', 180000, 'Expected salary AED', 'Expected salary in euro'], ['CA', 90000, 'Expected salary ($)', 'Expected salary (£)']]) {
  const one = { lives: country, country, expectedPay: pay };
  assert.deepEqual([say(one, country, q('text', own)), say(one, country, q('text', PAY)), say(one, country, q('text', other)).slice(0, 5)], [String(pay), String(pay), 'asks '], landMoney(country));
}
assert.match(say({ lives: 'IN', country: 'IN', expectedPay: 1800000 }, 'IN', q('text', 'Expected salary (in LPA)')), /^asks w:/, 'lakhs are not rupees');
// What a form gets as plain details (the cloud browser and the pack of the team) follows the same rule.
assert.deepEqual([answersAt(ASHA, 'IE').expectedPay, answersAt(ASHA, 'GB').visaType, answersAt(ASHA, 'FR').expectedPay, answersAt(RIYA, 'IE').expectedPay, answersAt(RIYA, 'GB').expectedPay, answersAt(RIYA, 'GB').visaType, answersAt(RIYA, '').expectedPay, answersAt(RIYA, 'GB').phone], [48000, 'none', null, 42000, null, null, 42000, RIYA.phone]);

// ---------- 4. Whose details stand in the page ----------
const HERS = [['email', 'asha@example.com'], ['full-name', 'Asha Mária Example'], ['phone', '+91 9876543210']].map(([key, value]) => ({ key, value }));
const page = (...boxes) => stranger(boxes.map(([kind, text]) => ({ kind, text })), HERS);
assert.equal(page(['email', 'ASHA@example.com'], ['phone', '98765 43210'], ['phone', '+91 (0)9876543210'], ['name', 'asha'], ['name', 'EXAMPLE'], ['name', 'Asha M. Example'], ['name', 'Maria'], ['name', 'N/A'], ['phone', '+91']), null, 'her own details, as sites write them');
assert.deepEqual(page(['name', 'Asha'], ['email', 'ben@example.com']), { what: 'email address', text: 'ben@example.com', right: 'asha@example.com' });
assert.deepEqual(page(['phone', '+91 98765 43211']), { what: 'phone number', text: '+91 98765 43211', right: '+91 9876543210' });
assert.deepEqual(page(['name', 'Ben Demo']), { what: 'name', text: 'Ben Demo', right: 'Asha Mária Example' });
assert.equal(stranger([{ kind: 'name', text: 'Ashu' }], HERS, ['Ashu']), null, 'what a person of the team answered is right');
assert.equal(stranger([{ kind: 'name', text: 'Asha K.' }], HERS), null, 'an initial is no other person');
// ---------- 5. Ten customers from ten countries at the same time ----------
// Each types their own number as people at home write it, and says where they live and where they look. [id, name, typed, whole number, lives, town, countries: [code, places, status, more, pay, minimum]]
const TEN = [
  ['asha', 'Asha Kulkarni', '98765 43210', '+91 9876543210', 'IN', 'Pune', ['DE', 'Berlin', 'other', { workRight: 'EU Blue Card', visaExpiry: day(900) }, 62000, 55000], ['IE', 'Dublin', 'stamp-1g', { visaExpiry: day(500), sponsorship: 'needs' }, 48000, 42000]],
  ['bruno', 'Bruno da Silva', '(11) 91234-5678', '+55 11912345678', 'BR', 'São Paulo', ['BR', 'São Paulo', 'citizen', {}, 120000, 90000], ['PT', 'Lisbon', 'none', { authorised: 'no', sponsorship: 'needs' }, 30000, 26000]],
  ['greta', 'Greta Müller', '0151 23456789', '+49 15123456789', 'DE', 'Köln', ['DE', 'Köln', 'citizen', {}, 58000, 52000]],
  ['oliver', "Oliver O'Neill", '07700 900123', '+44 7700900123', 'GB', 'London', ['GB', 'London', 'citizen', {}, 45000, 40000], ['US', 'Dublin', 'none', { authorised: 'no', sponsorship: 'needs' }, 90000, 80000]],
  ['mary', 'Mary-Jo Smith', '(614) 555-0123', '+1 6145550123', 'US', 'Dublin', ['US', 'Dublin', 'citizen', {}, 95000, 85000]],
  ['ngozi', 'Ngozi Okonkwo-Adeyemi', '0803 123 4567', '+234 8031234567', 'NG', 'Lagos', ['NG', 'Nigeria', 'citizen', {}, 14000000, 12000000]],
  ['haruka', 'Haruka Tanaka', '090-1234-5678', '+81 9012345678', 'JP', 'Tokyo', ['JP', 'Tokyo', 'citizen', {}, 6500000, 6000000]],
  ['zofia', 'Zofia Łącka', '512 345 678', '+48 512345678', 'PL', 'Kraków', ['PL', 'Kraków', 'citizen', {}, 130000, 110000], ['DE', 'Berlin', 'eu-eea-uk', {}, 57000, 50000]],
  ['omar', 'Omar Al-Farsi', '050 123 4567', '+971 501234567', 'AE', 'Dubai', ['AE', 'Dubai', 'other', { workRight: 'Golden visa', visaExpiry: day(1200) }, 240000, 200000]],
  ['ciara', 'Ciara Ní Bhriain', '085 123 4567', '+353 851234567', 'IE', 'Cork', ['IE', 'Cork, Dublin', 'citizen', {}, 42000, 38000]],
].map(([id, name, typed, whole, lives, city, ...lands]) => ({ id, name, typed, whole, lives, city, lands: lands.map(([country, locations, visaType, more, expectedPay, minimumPay]) => ({ country, locations, visaType, visaExpiry: '', workRight: '', authorised: 'yes', sponsorship: 'no', expectedPay, minimumPay, ...more })) }));
const site = await makeWorld(['use']), { env, call, add, row, rows } = site, details = (id, values, status) => call('/api/me/details', { method: 'PUT', who: id, data: { values } }, status);
for (const { id } of TEN) {
  add('candidates', { id, email: id + '@example.com', created_at: iso(-9) });
  add('candidate_cvs', { candidate_id: id, id: 'cv-' + id, filename: id + '.pdf', bytes: 1200, created_at: iso(-9) });
  add('customer_services', { id: 'sv-' + id, candidate_id: id, service: 'application-support', purchased_on: day(-9), expires_on: '2199-01-01', granted_by: 'owner@example.com', granted_at: iso(-9), updated_by: 'owner@example.com', updated_at: iso(-9) });
}
await Promise.all(TEN.map(async ({ id, name, typed, lives, city, lands: [first, ...more] }) => {
  const { country, locations, expectedPay, minimumPay, ...rights } = first;
  await details(id, { name, phone: typed, city, lives });
  await details(id, { country, ...rights });
  await details(id, { more });
  await details(id, { roles: 'Data Analyst', locations, expectedPay, minimumPay, noticePeriod: '1-month', relocate: 'no' });
  await details(id, { experience: 'Two years', facts: 'Analyst at Example of ' + name, skills: 'SQL', educationLevel: 'master', educationSubject: 'Statistics', educationSchool: 'University of ' + city, educationYear: 2024 });
}));
const profileOf = (id) => JSON.parse(row('SELECT profile_json AS json FROM application_permissions WHERE candidate_id = ?', id).json);
for (const { id, name, whole, lives, city, lands } of TEN) {
  const saved = profileOf(id), { more } = saved;
  assert.deepEqual([saved.name, saved.phone, saved.lives, saved.city, landsOf(saved)], [name, whole, lives, city, lands.map((one) => one.country)], id + ': their own details, and the phone with its country');
  for (const [n, want] of lands.entries()) for (const [key, value] of Object.entries(want)) assert.deepEqual((n ? more[n - 1] : saved)[key], key === 'workRight' && !n && !value ? saved.workRight : value, `${id}, ${want.country}: ${key}`);
}
// A number that cannot be one of their country, and an Irish stamp for another country, are refused with the reason.
assert.match((await details('greta', { phone: '12' }, 422)).error, /7 to 20 digits/); assert.match((await details('greta', { visaType: 'stamp-4' }, 422)).error, /Irish one\. Choose the one for Germany/);
assert.match((await details('zofia', { more: [{ country: 'PL' }] }, 422)).error, /Poland is on the list already/);
// The same phone at two customers: the team is told whose it is too, the customer never.
add('candidates', { id: 'twin', email: 'twin@example.com', created_at: iso(-3) }); await call('/api/me/details', { method: 'PUT', who: 'twin', data: { values: { name: 'Twin Example', phone: '+49 151 23456789', city: 'Bonn' } } });
{ const list = (id) => call(`/api/staff/candidates/${id}/details-checklist`); assert.deepEqual([(await list('twin')).twins, (await list('asha')).twins], [['Greta Müller'], []]); assert.ok(!('twins' in await call('/api/me/details', { who: 'twin' }))); }

// Jobs of one title in many countries. Everybody gets those of the countries they named, in the places they named there: "Dublin" of who looks in the USA is the one in Ohio.
const PLACES = ['Berlin, Germany', 'Köln, Germany', 'Dublin, Ireland', 'Cork, Ireland', 'Dublin, OH', 'London, UK', 'Lagos, Nigeria', 'Abuja, Nigeria', 'Tokyo, Japan', 'Kraków, Poland', 'Dubai, UAE', 'São Paulo, Brazil', 'Lisbon, Portugal', 'Paris, France', 'Remote - EMEA', 'Remote, worldwide'];
const GETS = { asha: [0, 2, 14, 15], bruno: [11, 12, 14, 15], greta: [1, 14, 15], oliver: [4, 5, 14, 15], mary: [4, 15], ngozi: [6, 7, 15], haruka: [8, 15], zofia: [0, 9, 14, 15], omar: [10, 15], ciara: [2, 3, 14, 15], ada: [2, 14, 15] };
for (const [n, place] of PLACES.entries()) {
  const way = place.startsWith('Remote') ? 'remote' : 'hybrid', url = 'https://jobs.example.net/land-' + n, company = 'Employer ' + String.fromCharCode(65 + n);
  add('job_finds', { id: 9000 + n, link: 'jobs.example.net/land-' + n, studio_id: 'made-up:land-' + n, title: 'Data Analyst', company, place, url, posted_on: day(-1), fresh_on: day(-1), first_on: day(-1), checked_at: iso(-0.1), country: __probe.lands(place, way), way,
    title_words: __probe.words('Data Analyst'), more_words: __probe.words(company, place), status: 'open', sent_by: 'made-up', received_at: iso(-0.1), updated_at: iso(-0.1) });
}
for (let n = 0; n < 12; n += 1) await __probe.tick(env, new Date(Date.now() + n * 300000).toISOString());
for (const [id, want] of Object.entries(GETS)) assert.deepEqual(rows("SELECT j.place FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ? AND j.id >= 9000 ORDER BY j.id", id).map((one) => one.place), want.map((n) => PLACES[n]), id + ' gets the jobs of their own countries');

// The papers of a form, all of them read at the same time: the phone of the person, the permission and the pay of the country of that job, and nothing of anybody else.
const forms = TEN.flatMap((one) => GETS[one.id].filter((n) => n < 14).map((n) => ({ one, n, id: `${one.id}-${n}`, land: __probe.lands(PLACES[n], '') })));
for (const { one, n, id } of forms) {
  add('matches', { id, candidate_id: one.id, company: 'Employer ' + String.fromCharCode(65 + n), role: 'Data Analyst', location: PLACES[n], url: 'https://jobs.example.net/land-' + n, notes: '', decision: 'approved', created_at: iso(-1), decided_at: iso(-0.5) });
  site.put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?1, ?2, 'ready-to-apply', ?3, ?3) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state", id, one.id, iso(-0.5));
}
const packs = await Promise.all(forms.map(({ id }) => call(`/api/staff/apply-queue/${id}/pack`)));
for (const [at, { one, id, land }] of forms.entries()) {
  const text = JSON.stringify(packs[at]), mine = one.lands.find((row) => row.country === land), others = TEN.filter((other) => other !== one);
  assert.ok(text.includes(one.whole) && text.includes(one.id + '@example.com'), id + ': their own phone and email');
  assert.deepEqual(others.filter((other) => [other.whole, other.name, 'University of ' + other.city, other.id + '@example.com'].some((word) => text.includes(word) && !(other.city === one.city && word.startsWith('University')))).map((other) => other.id), [], id + ': nothing of anybody else');
  const pay = packs[at].pack.answers.find((answer) => answer.key === 'expected-pay');
  assert.deepEqual([pay.label, pay.value], [`Expected salary (${landMoney(land)} per year)`, String(mine.expectedPay)], `${id}: the pay of ${land}, in its money`);
  for (const row of one.lands) if (row !== mine) assert.ok(!text.includes(String(row.expectedPay)), `${id}: not the pay of ${row.country}`);
}

console.log(`Countries check passed: ${LAND.size} countries with phone code and money, one customer in three countries, and nothing of one country or one person in the form of another. Ten customers from ten countries at once: ${forms.length} forms, ${PLACES.length} jobs.`);
