// The search of Operations > Jobs found (dist/staff-jobs-search.js, docs/SCRAPE-STUDIO.md, "The job search"): what is typed, every filter, the number beside
// every choice, the order, and that the page and the server mean the same by a word, a country and a kept search. Fictional employers only.
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { DAYS, EURO, EXTRAS, LEVELS, PAYS, TERMS, WAYS, allOf, barriers, blank, canSpeak, inTowns, landName, landOf, look, placesOf, readAddress, readJobs, readWhat, readWhere, tidy, tongueName, townsOf, wordsOf, writeAddress } from '../dist/staff-jobs-search.js';

const bundle = new URL('../dist/server/index.js', import.meta.url), source = await readFile(bundle, 'utf8');
assert.ok(source.includes('export default createWorker('), 'build first: node server/build.mjs');
const probe = new URL('../dist/server/jobs-search-probe.mjs', import.meta.url);
await writeFile(probe, source.replace('export default createWorker(', 'export const __probe = { words: jfWords, land: jpLandOf, names: JP_NAMES, same: FIT_SAME_JOB, towns: FIT_SUBURBS, filters: JL_FILTERS, columns: Object.keys(JL_JOB), money: KP_CODES, levels: JF_LEVELS, clean: jlQuery, tongue: fitLanguageName, tongues: FIT_LANGUAGES };\nexport default createWorker('));
const { __probe: P } = await import(probe.href + '?at=' + Date.now());
await rm(probe);

const today = '2027-03-20', day = (back) => new Date(Date.parse(today) - back * 86400000).toISOString().slice(0, 10);
let made = 0;
// One job as the server sends it. Only what is named differs from a plain one.
const job = (title, more = {}) => ({ id: ++made, title, company: 'Example ' + made, place: 'Dublin, Ireland', department: '', country: 'IE', way: '', terms: '', level: null, fresh: day(5), posted: day(5), first: day(5), again: null, until: null, came: day(5) + 'T08:00', site: null, agency: 0,
  low: null, high: null, money: null, per: null, pay: null, visa: null, speaks: '', plus: '', written: 'en', ...more });
const part = (...jobs) => ({ columns: P.columns, jobs: jobs.map((one) => P.columns.map((name) => one[name])) });
const read = (...jobs) => readJobs([part(...jobs)], P.towns);
const find = (jobs, state, more = {}) => look(jobs, { ...blank(), ...state }, { today, same: P.same, places: placesOf(jobs), ...more });
const titles = ({ found }) => found.map((one) => one.title);

// ---------- What is typed ----------
const words = (list, q) => titles(find(read(...list.map((title) => job(title))), { q })).sort();
assert.deepEqual(words(['Sales Manager', 'Salesforce Developer', 'Account Manager', 'Presales Engineer'], 'sales'), ['Sales Manager'], 'a word is not found inside another one');
assert.deepEqual(words(['Product Manager', 'Production Manager', 'Products Lead'], 'product'), ['Product Manager', 'Products Lead']);
assert.deepEqual(words(['Software Engineer', 'Engineering Lead', 'Two Engineers', 'Engine Fitter'], 'engineer'), ['Engineering Lead', 'Software Engineer', 'Two Engineers'], 'with its endings');
assert.deepEqual(words(['Software Engineer', 'Nurse', 'Boss'], 'engineers, nurses, boss'), ['Boss', 'Nurse', 'Software Engineer'], 'several finds one');
assert.deepEqual(words(['Web Developer', 'Business Development', 'Devops Lead'], 'develop'), ['Business Development', 'Web Developer']);
assert.deepEqual(words(['Office Administrator', 'Admin Assistant', 'Badminton Coach'], 'admin'), ['Admin Assistant', 'Office Administrator'], 'and what people shorten');
assert.deepEqual(words(['PR Officer', 'Production Officer', 'Spring Developer'], 'PR'), ['PR Officer'], 'a short word is only itself');
assert.deepEqual(words(['C++ Developer', 'C Developer', 'C# Developer', 'R&D Engineer'], 'c++, r&d'), ['C++ Developer', 'R&D Engineer']);
assert.deepEqual(words(['Front-End Developer', 'Frontend Developer', 'Front End Engineer', 'Front Desk Agent'], 'front end developer'), ['Front End Engineer', 'Front-End Developer', 'Frontend Developer'], 'however it is written, and its other name');
assert.deepEqual(words(['Node.js Developer', 'Node Manager, JS Team'], 'node.js'), ['Node.js Developer'], 'a word with a sign in it stays together');
assert.deepEqual(words(['Chargé de clientèle', 'Łódź Site Lead', 'Lodz Driver'], 'clientele, łódź'), ['Chargé de clientèle', 'Lodz Driver', 'Łódź Site Lead'], 'accents do not matter');
assert.deepEqual(words(['Sales Manager', 'Sales Assistant', 'Marketing Assistant', 'Driver'], 'sales manager, marketing or driver'), ['Driver', 'Marketing Assistant', 'Sales Manager'], 'a comma and "or" mean either, words beside each other all of them');
assert.deepEqual(words(['Head of Sales', 'Sales Head Coach', 'Head Chef'], '"head of sales"'), ['Head of Sales'], 'in quotes: these words together');
assert.deepEqual(words(['Director, Sales or Marketing', 'Sales Lead'], '"sales or marketing"'), ['Director, Sales or Marketing'], '"or" in quotes is a word');
assert.deepEqual(words(['Senior Analyst', 'Data Analyst', 'Analyst, Seniors’ Care'], 'analyst -senior'), ['Data Analyst'], 'a minus leaves out');
assert.deepEqual(words(['Data Analyst', 'Data Analyst, Night Shift'], 'analyst -"night shift"'), ['Data Analyst']);
assert.deepEqual(words(['Baker', 'Cook'], '-cook'), ['Baker'], 'a minus alone is a search too');
assert.deepEqual([words(['Baker', 'Cook'], ''), words(['Baker', 'Cook'], ' , '), words(['Baker'], 'the')], [['Baker', 'Cook'], ['Baker', 'Cook'], ['Baker']], 'without a word there is nothing to compare');
// Two words with a line between them are both together or either of them. With spaces around it, it parts the search like a comma.
assert.deepEqual(words(['SDR', 'BDR Lead', 'UI/UX Designer', 'UX Designer', 'Designer', 'Driver'], 'SDR/BDR'), ['BDR Lead', 'SDR']);
assert.deepEqual(words(['UI/UX Designer', 'UX Designer', 'Designer', 'UX Writer'], 'UI/UX designer'), ['UI/UX Designer', 'UX Designer']);
assert.equal(titles(find(read(job('UX Designer'), job('UI/UX Designer')), { q: 'UI/UX designer' }))[0], 'UI/UX Designer', 'the very words first');
assert.deepEqual(words(['Carpenter', 'Joiner', 'Plumber'], 'Carpenter / Joiner'), ['Carpenter', 'Joiner']);
assert.deepEqual(find(read(job('BDR')), { q: 'SDR/BDR' }).also.includes('bdr'), false, 'what was typed is no other name');
// SDR and its other names, and the page can say which they are.
const sdr = find(read(job('SDR, Outbound'), job('Sales Development Representative'), job('BDR'), job('Senior Business Development Representative'), job('Sales Manager')), { q: 'SDR' });
assert.deepEqual(titles(sdr).sort(), ['BDR', 'SDR, Outbound', 'Sales Development Representative', 'Senior Business Development Representative'].sort());
assert.deepEqual(sdr.also, ['sales development representative', 'business development representative', 'bdr', 'business development executive']);
// Beside the title: the employer, the department and the place, there without other endings.
const beside = read(job('Engineer', { company: 'Harbour Bank' }), job('Engineer', { department: 'Sales' }), job('Engineer', { department: 'Accounting' }), job('Engineer', { place: 'Naas, Ireland' }));
assert.deepEqual(['harbour', 'sales', 'account', 'naas', 'sales engineer'].map((q) => find(beside, { q }).found.map((one) => one.id - beside[0].id)), [[0], [1], [], [3], [1]]);
assert.deepEqual(readWhat('x, '.repeat(60)).ways.length, 1);
assert.ok(readWhat(Array.from({ length: 60 }, (_, n) => 'role' + n).join(',')).ways.length <= 24, 'a long text stays a short search');
assert.doesNotThrow(() => ['(', '[a', '\\', '*', '"', '""', '-', '- -', '“', 'a"b', '+++', '\u0000', '🙂', '"-', '-"', '.*.*.*'].forEach((q) => find(beside, { q, where: q })), 'no sign breaks it');

// ---------- From what was typed to the filters ----------
const spots = placesOf(read(job('A', { place: 'Dublin, County Dublin, Ireland' }), job('B', { place: 'Cork, Ireland / London, United Kingdom', country: 'GB IE' }), job('C', { place: 'Mercy Hospital, Galway' }), job('D', { place: 'Remote' })));
const typed = (q, where = '') => { const next = tidy({ ...blank(), q, where }, spots.known); return Object.fromEntries(Object.entries(next).filter(([, value]) => value.length)); };
assert.deepEqual(typed('remote sales jobs in Dublin'), { q: 'sales', where: 'Dublin', way: ['remote'] });
assert.deepEqual(typed('sales in Ireland'), { q: 'sales', where: 'Ireland' });
assert.deepEqual(typed('part-time barista job'), { q: 'barista', terms: ['part'] });
assert.deepEqual([typed('WFH support agent'), typed('hybrid full time analyst')], [{ q: 'support agent', way: ['remote'] }, { q: 'analyst', way: ['hybrid'], terms: ['full'] }]);
assert.deepEqual(typed('"Remote Lead", remote analyst'), { q: '"Remote Lead", analyst', way: ['remote'] }, 'words in quotes stay as they are');
for (const q of ['Remote Sensing Engineer', 'Remote Support Engineer', 'Remote Operations Centre Engineer', 'Remote Monitoring Supervisor', 'Remote Pilot', 'Hybrid Cloud Engineer', 'Job Coach', 'in house lawyer', '"remote"', '"VP of Remote Operations"', '"Part Time Tutor" nurse', 'Sales in Motion', 'home care assistant',
  'Home Office', 'nurse in hospital']) assert.deepEqual(typed(q), { q }, q + ' is a job or an employer and stays');
// What stands in "Where" stays there, in the order it was chosen.
for (const where of ['Dublin, Ireland', 'United Kingdom', 'remote', 'Dublin, remote', 'remote, Dublin', 'Northern Ireland', 'Europe']) assert.deepEqual(typed('Analyst', where), { q: 'Analyst', where });
assert.deepEqual([typed('Analyst', 'anywhere'), typed('Analyst', ' UK/Ireland or  UK ')], [{ q: 'Analyst' }, { q: 'Analyst', where: 'UK, Ireland' }]);
assert.deepEqual(readWhere('Co. Cork, Dublin 2 or Remote, UK', spots.belongs), [{ at: ' cork ', land: '' }, { at: ' dublin 2 ', land: '' }, { remote: true }, { land: 'GB' }]);
assert.deepEqual(readWhere('Dublin, Ireland, London, UK', spots.belongs), [{ at: ' dublin ', land: 'IE' }, { at: ' london ', land: 'GB' }], 'a country behind a town that lies in it belongs to the town');
assert.deepEqual(readWhere('Dublin, UK', spots.belongs), [{ at: ' dublin ', land: '' }, { land: 'GB' }], 'and otherwise it is a place of its own');
assert.deepEqual(readWhere('Dublin, all of Ireland, remote', spots.belongs), [{ at: ' dublin ', land: '' }, { land: 'IE' }, { remote: true }], 'the whole country, although the town lies in it');
for (const code of ['IE', 'GB', 'US', 'NL', 'AE', 'DE', 'CZ', 'CD', 'BA', 'TT', 'CI', 'EU', 'WW']) assert.deepEqual(readWhere('Dublin, ' + allOf(code)).slice(1), [{ land: code }], allOf(code));
assert.deepEqual([allOf('GB'), allOf('WW'), allOf('IE')], ['all of the United Kingdom', 'all of the world', 'all of Ireland']);
assert.deepEqual(readWhere('Paris, France', spots.belongs), [{ at: ' paris ', land: 'FR' }], 'also behind a town nobody here knows');

// ---------- Places ----------
const towns = read(job('A', { place: 'Dublin 2, Ireland' }), job('B', { place: 'Sandyford, Ireland' }), job('C', { place: 'Cork, Ireland / London, United Kingdom', country: 'GB IE' }), job('D', { place: 'Remote', way: 'remote', country: 'EU' }), job('E', { place: 'Corkery House, Galway' }));
assert.deepEqual(['Dublin', 'dublin 2', 'Sandyford', 'London', 'Cork', 'cork, galway', 'Dublin, remote', 'Paris'].map((where) => titles(find(towns, { where })).join('')), ['BA', 'A', 'B', 'C', 'C', 'EC', 'DBA', ''], 'a suburb counts for its town, and a town is a whole word');
assert.deepEqual(['Dublin, Ireland', 'Dublin, United Kingdom', 'United Kingdom, Dublin', 'Dublin, remote', 'remote, Dublin', 'remote', 'Ireland', 'Dublin, France'].map((where) => titles(find(towns, { where })).join('')), ['BA', 'CBA', 'CBA', 'DBA', 'DBA', 'D', 'ECBA', 'BA'], 'any of the places is enough, in whatever order they were chosen');
assert.deepEqual([['IE'], ['GB'], ['EU'], ['GB', 'EU']].map((land) => titles(find(towns, { land })).join('')), ['ECBA', 'C', 'D', 'DC']);
assert.deepEqual(townsOf(read(job('A', { place: 'Dublin 2, Ireland' }), job('B', { place: 'Dublin, Ireland / Cork' }), job('C', { place: 'Remote - Ireland' }), job('D', { place: 'Ireland' }), job('E', { place: 'Galway (Hybrid), Ireland' }), job('F', { place: '3 Locations' }))), [['Dublin', 2], ['Cork', 1], ['Galway', 1]]);
// The number beside a town is what the press on it gives, also for its suburbs and for two towns that begin alike.
const near = read(job('A', { place: 'Sandyford, Ireland' }), job('B', { place: 'Dublin 2, Ireland' }), job('C', { place: 'New York, United States', country: 'US' }), job('D', { place: 'Newcastle, United Kingdom / New Ross, Ireland', country: 'GB IE' })), names = ['Dublin', 'Sandyford', 'New York', 'Newcastle', 'New Ross', 'Paris'];
assert.deepEqual([...inTowns(near, names)], names.map((where) => [where, find(near, { where }).found.length]));
assert.deepEqual([...inTowns(near, names).values()], [2, 1, 1, 1, 1, 0]);

// ---------- Languages ----------
// "de fr" needs both, "de/fr" one of them, null was not read yet.
const spoken = read(job('none'), job('German', { speaks: 'de' }), job('both', { speaks: 'de fr' }), job('either', { speaks: 'de/fr' }), job('mixed', { speaks: 'de fr/nl' }), job('unknown', { speaks: null, plus: null, written: null }), job('in French', { written: 'fr' }), job('in two', { written: 'en fr' }), job('other', { speaks: 'xx' }), job('a plus', { plus: 'de' }));
const can = (...speak) => titles(find(spoken, { speak })).sort().join();
assert.equal(can(), 'a plus,in two,none,unknown', 'English is enough: nothing that needs another language or is written in one');
assert.equal(can('de'), 'German,a plus,either,in two,none,unknown', 'one language of two that are needed is not enough');
assert.equal(can('de', 'fr'), 'German,a plus,both,either,in French,in two,mixed,none,unknown');
assert.equal(can('nl'), 'a plus,in two,none,unknown', 'Dutch alone does not do for "German, and French or Dutch"');
assert.equal(find(spoken, { speak: ['any'] }).found.length, 10);
const plain = find(spoken, {});
assert.equal(plain.without.speak, 6, 'six more need another language');
assert.deepEqual([...plain.counts.speak].sort(), [['', 4], ['any', 10], ['de', 4], ['fr', 4], ['nl', 1], ['xx', 1]], 'beside English how many it is enough for, and beside each language how many jobs need it');
assert.deepEqual([barriers(spoken[4]), canSpeak(spoken[4], new Set(['en', 'de', 'nl']))], [['de', 'fr', 'nl'], true]);

// ---------- Days ----------
const dated = read(job('today', { fresh: day(0) }), job('yesterday', { fresh: day(1) }), job('two days', { fresh: day(2) }), job('a week', { fresh: day(7) }), job('old', { fresh: day(40) }), job('again', { fresh: day(1), posted: day(50), again: day(1) }), job('over', { until: day(1), fresh: day(0) }), job('last day', { until: today, fresh: day(3) }));
const inDays = (days) => titles(find(dated, { days })).join();
assert.deepEqual(['1', '3', '7', '30', ''].map(inDays), ['today,again,yesterday', 'today,again,yesterday,two days,last day', 'today,again,yesterday,two days,last day,a week', 'today,again,yesterday,two days,last day,a week', 'today,again,yesterday,two days,last day,a week,old'],
  'the day it was posted last counts, the newest first, and a job whose last day has passed is not shown');
assert.deepEqual([titles(find(dated, { again: 'again' })), find(dated, { again: 'new' }).found.length], [['again'], 6]);

// ---------- Pay, and the rest ----------
const paid = read(job('a year', { low: 40000, high: 50000, money: 'EUR', per: 'year' }), job('an hour', { low: 20, high: 20, money: 'EUR', per: 'hour' }), job('a day', { low: 300, high: null, money: 'GBP', per: 'day' }), job('a month', { low: 2500, high: 3000, money: 'EUR', per: 'month' }), job('nothing'));
assert.deepEqual(['given', '40000', '50000', '60000', '80000', '100000'].map((pay) => titles(find(paid, { pay }, { sort: 'pay' })).join()), ['a day,a year,an hour,a month', 'a day,a year,an hour', 'a day,a year', 'a day', 'a day', ''], 'the upper end, as pay for a year, in euro: 300 pounds a day are about 82,800');
// In euro, whatever the money of the advert. A money without a rate is no number, and still a pay that is given.
const moneys = read(job('zloty', { low: 90000, high: 90000, money: 'PLN', per: 'year' }), job('pound', { low: 75000, high: 75000, money: 'GBP', per: 'year' }), job('euro', { low: 80000, high: 80000, money: 'EUR', per: 'year' }), job('forint', { low: 600000, high: 600000, money: 'HUF', per: 'month' }), job('shell', { low: 9e6, high: 9e6, money: 'XXX', per: 'year' }));
assert.deepEqual([titles(find(moneys, { pay: '80000' })).sort().join(), titles(find(moneys, {}, { sort: 'pay' })).join(), find(moneys, { pay: 'given' }).found.length], ['euro,pound', 'pound,euro,zloty,forint,shell', 5]);
for (const code of P.money.split('|')) assert.ok(EURO[code] > 0, code + ' has a rate');
const rest = read(job('A', { agency: 1, visa: 'offers', site: 'acme.ie' }), job('B', { visa: 'refuses', came: day(0) + 'T09:00' }), job('C', { level: 'senior', terms: 'full perm', way: 'hybrid' }), job('D', { level: 'lead', terms: 'contract', way: 'office', company: 'Example, Inc.' }));
const only = (state, more) => titles(find(rest, state, more)).join('');
assert.deepEqual([only({ more: ['direct'] }), only({ more: ['visa'] }), only({ more: ['visaok'] }), only({ more: ['emails'] }, { emails: { 'acme.ie': 2 } }), only({ more: ['new'] }, { since: day(0) + 'T08:00' }), only({ more: ['new'] })], ['DCB', 'A', 'DCA', 'A', 'B', ''], 'the first visit has nothing new');
assert.deepEqual([only({ level: ['senior', 'none'] }), only({ terms: ['perm'] }), only({ terms: ['none'] }), only({ way: ['hybrid', 'office'] }), only({ way: ['none'] }), only({ employer: ['Example, Inc.'] })], ['CBA', 'C', 'BA', 'DC', 'BA', 'D'], 'what an advert does not say can be chosen too');

// ---------- The order ----------
const order = read(job('Manager of Sales', { fresh: day(0) }), job('Sales Manager', { fresh: day(4) }), job('Sales Manager', { fresh: day(29) }), job('Regional Sales Manager', { fresh: day(2) }), job('Account Manager', { department: 'Sales', fresh: day(0), company: 'Acme' }));
const ranked = find(order, { q: 'sales manager' });
assert.deepEqual([ranked.sort, ranked.found.map((one) => one.id - order[0].id)], ['best', [1, 3, 2, 0, 4]], 'the words together at the start first, beside the title last, and a month old is behind a new one that fits nearly as well');
assert.deepEqual(titles(find(read(job('SDR'), job('BDR')), { q: 'SDR' })), ['SDR', 'BDR'], 'the name that was typed before its other names');
assert.deepEqual([find(order, {}).sort, find(order, { q: 'sales manager' }, { sort: 'new' }).found.map((one) => one.fresh)], ['new', [day(0), day(0), day(2), day(4), day(29)]]);
assert.equal(find(order, {}, { sort: 'employer' }).found[0].company, 'Acme');

// ---------- The number beside a choice is what somebody finds who takes it ----------
let seed = 11;
const chance = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; }, one = (list) => list[chance(list.length)], some = (list, most) => [...new Set(Array.from({ length: chance(most + 1) }, () => one(list)))];
const LANDS = ['IE', 'GB', 'DE', 'EU', 'WW'], COMPANIES = Array.from({ length: 12 }, (_, n) => 'Employer ' + n), TITLES = ['Sales Manager', 'SDR', 'Data Analyst', 'Senior Engineer', 'Nurse', 'Marketing Lead'];
const crowd = read(...Array.from({ length: 600 }, () => job(one(TITLES), { company: one(COMPANIES), country: some(LANDS, 3).join(' '), way: one(['remote', 'hybrid', 'office', '']), terms: some(['full', 'part', 'perm', 'contract', 'intern'], 2).join(' '), level: one([null, ...P.levels]), fresh: day(chance(45)),
  again: chance(5) ? null : day(2), until: chance(12) ? null : day(chance(9) - 4), came: day(chance(9)) + 'T10:00', site: one([null, 'acme.ie', 'none.ie']), agency: chance(3) ? 0 : 1, high: chance(3) ? null : 20000 + chance(100) * 1000, per: 'year', visa: one([null, 'offers', 'refuses']), speaks: one(['', '', null, 'de', 'de/fr', 'de fr']), written: one(['en', 'en', null, 'de']) })));
const state = () => ({ q: chance(3) ? '' : one(['sales', 'sdr', 'engineer, nurse', 'lead -marketing']), where: '', land: some(LANDS, 2), speak: some(['de', 'fr', 'any'], 1), way: some(WAYS, 2), days: chance(3) ? '' : one(DAYS), again: chance(4) ? '' : one(['new', 'again']), level: some(LEVELS, 2), terms: some(TERMS, 2), pay: chance(4) ? '' : one(PAYS),
  employer: chance(4) ? [] : some(COMPANIES, 3), more: chance(2) ? [] : some(EXTRAS, 2) });
const context = { emails: { 'acme.ie': 1 }, since: day(4) + 'T00:00' }, CHOICES = { land: LANDS, way: WAYS, level: LEVELS, terms: TERMS, employer: COMPANIES, days: DAYS, pay: PAYS, again: ['new', 'again'] };
let compared = 0;
for (let turn = 0; turn < 120; turn++) {
  const now = state(), { counts, without, found } = find(crowd, now, context), n = (more) => { compared++; return find(crowd, { ...now, ...more }, context).found.length; };
  for (const [key, choices] of Object.entries(CHOICES)) {
    for (const choice of choices) assert.equal(counts[key].get(choice) || 0, n({ [key]: Array.isArray(now[key]) ? [choice] : choice }), key + ' ' + choice + ' ' + JSON.stringify(now));
    assert.equal(found.length + without[key], n({ [key]: Array.isArray(now[key]) ? [] : '' }), 'without ' + key + ' ' + JSON.stringify(now));
  }
  for (const extra of EXTRAS) assert.equal(counts['more.' + extra].get(extra) || 0, n({ more: [...new Set([...now.more, extra])] }), extra);
  assert.equal(found.length + without.speak, n({ speak: ['any'] }));
  assert.deepEqual([counts.speak.get('any') || 0, counts.speak.get('') || 0], [n({ speak: ['any'] }), n({ speak: [] })]);
  assert.equal(found.length + without.q, n({ q: '' }));
}

// ---------- The page and the server mean the same ----------
assert.deepEqual(Object.keys(blank()), Object.keys(P.filters), 'the filters of the page are those of a kept search, in the same order');
const full = { q: 'sales manager, "head of sales" -intern', where: 'Dublin, remote', land: ['IE', 'EU'], speak: ['de', 'fr'], way: ['remote', 'none'], days: '7', again: 'again', level: ['mid', 'senior'], terms: ['full', 'perm'], pay: '50000', employer: ['Example, Inc.', 'R&D | Co'], more: ['emails', 'visaok'] };
assert.deepEqual(readAddress(new URLSearchParams(writeAddress(full).toString())), full, 'an address opens what was looked for');
assert.equal(P.clean(writeAddress(full).toString()).toString(), writeAddress(full).toString(), 'a kept search is letter for letter what the address says');
assert.equal(writeAddress(blank()).toString(), '');
assert.deepEqual(readAddress(new URLSearchParams('way=remote,home&days=5&land=ie,GB,XYZ&level=boss&pay=1&again=x&more=emails,x&zz=1')), { ...blank(), way: ['remote'], land: ['GB'], more: ['emails'] }, 'what is not known is left out');
assert.deepEqual(LEVELS.slice(0, -1), P.levels);
for (const text of ['Sales & Marketing', 'C++/C# Developer', 'Señor Ingeniero', 'R&D – Lead', 'IT, HR; QA', '(m/w/d)', '', '  ', 'Áth Cliath', 'Zażółć']) assert.equal(wordsOf(text) || ' ', P.words(text).replace(/ł/g, 'l'), text);
// Every country the server knows has a name here, and the name leads back to it.
const lands = P.names.split('|').map((line) => line.slice(0, 2));
for (const code of lands) { assert.notEqual(landName(code), code, code); assert.equal(landOf(landName(code)), code, landName(code)); }
for (const name of ['Ireland', 'UK', 'United Kingdom', 'USA', 'Germany', 'Holland', 'Czech Republic', 'Turkey', 'Republic of Ireland', 'Hong Kong', 'South Korea', 'United Arab Emirates']) assert.equal(landOf(name), P.land(name), name);
for (const name of ['Dublin', 'London', 'Northern Ireland', 'Remote', '', 'zz']) assert.equal(landOf(name), '', name);
for (const { code } of P.tongues.values()) assert.notEqual(tongueName(code), code, code + ' has a name');
assert.equal(tongueName('xx'), 'another language');
console.log(`The job search: words, places, languages, days, pay, order, and ${compared} numbers beside choices are right.`);
