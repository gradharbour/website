// The search of Operations > Jobs found (dist/staff-jobs-search.js, docs/SCRAPE-STUDIO.md, "The job search"): what is typed, every filter, the number beside
// every choice, the order, and that the page and the server mean the same by a word, a country and a kept search. Fictional employers only.
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { DAYS, EXTRAS, LEVELS, PAYS, TERMS, WAYS, barriers, blank, canSpeak, landName, landOf, look, readAddress, readJobs, readWhat, readWhere, tidy, tongueName, townsOf, wordsOf, writeAddress } from '../dist/staff-jobs-search.js';

const bundle = new URL('../dist/server/index.js', import.meta.url), source = await readFile(bundle, 'utf8');
assert.ok(source.includes('export default createWorker('), 'build first: node server/build.mjs');
const probe = new URL('../dist/server/jobs-search-probe.mjs', import.meta.url);
await writeFile(probe, source.replace('export default createWorker(', 'export const __probe = { words: jfWords, land: jpLandOf, names: JP_NAMES, same: FIT_SAME_JOB, towns: FIT_SUBURBS, filters: JL_FILTERS, columns: Object.keys(JL_JOB), levels: JF_LEVELS, clean: jlQuery, tongue: fitLanguageName, tongues: FIT_LANGUAGES };\nexport default createWorker('));
const { __probe: P } = await import(probe.href + '?at=' + Date.now());
await rm(probe);

const today = '2027-03-20', day = (back) => new Date(Date.parse(today) - back * 86400000).toISOString().slice(0, 10);
let made = 0;
// One job as the server sends it. Only what is named differs from a plain one.
const job = (title, more = {}) => ({ id: ++made, title, company: 'Example ' + made, place: 'Dublin, Ireland', department: '', country: 'IE', way: '', terms: '', level: null, fresh: day(5), posted: day(5), first: day(5), again: null, until: null, came: day(5) + 'T08:00', site: null, agency: 0,
  low: null, high: null, money: null, per: null, pay: null, visa: null, speaks: '', plus: '', written: 'en', ...more });
const part = (...jobs) => ({ columns: P.columns, jobs: jobs.map((one) => P.columns.map((name) => one[name])) });
const read = (...jobs) => readJobs([part(...jobs)], P.towns);
const find = (jobs, state, more = {}) => look(jobs, { ...blank(), ...state }, { today, same: P.same, ...more });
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
const typed = (q, where = '') => { const next = tidy({ ...blank(), q, where }, (place) => ['dublin', 'cork'].includes(place.toLowerCase())); return Object.fromEntries(Object.entries(next).filter(([, value]) => value.length)); };
assert.deepEqual(typed('remote sales jobs in Dublin'), { q: 'sales', where: 'Dublin', way: ['remote'] });
assert.deepEqual(typed('Sales', 'Dublin, Ireland'), { q: 'Sales', where: 'Dublin', land: ['IE'] }, 'a country is the filter for countries');
assert.deepEqual(typed('Sales', 'UK/Ireland or Holland'), { q: 'Sales', land: ['GB', 'IE', 'NL'] });
assert.deepEqual(typed('Sales', 'work from home'), { q: 'Sales', way: ['remote'] });
assert.deepEqual(typed('Sales', 'Dublin, remote'), { q: 'Sales', where: 'Dublin, remote' }, 'in Dublin or from home stays as it is');
assert.deepEqual(typed('Analyst', 'anywhere'), { q: 'Analyst' });
assert.deepEqual(typed('Analyst', 'Europe, worldwide'), { q: 'Analyst', land: ['EU', 'WW'] });
assert.deepEqual(typed('part-time barista job'), { q: 'barista', terms: ['part'] });
assert.deepEqual([typed('WFH support agent'), typed('hybrid full time analyst')], [{ q: 'support agent', way: ['remote'] }, { q: 'analyst', way: ['hybrid'], terms: ['full'] }]);
for (const q of ['Remote Sensing Engineer', 'Remote Support Engineer', 'Hybrid Cloud Engineer', 'Job Coach', 'in house lawyer', '"remote"', 'Sales in Motion', 'home care assistant']) assert.deepEqual(typed(q), { q }, q + ' is a job and stays');
assert.deepEqual(typed('Analyst', 'Northern Ireland'), { q: 'Analyst', where: 'Northern Ireland' }, 'a part of a country is a place');
assert.deepEqual(readWhere('Co. Cork, Dublin 2 or Remote'), [' cork ', ' dublin 2 ', 'remote']);

// ---------- Places ----------
const towns = read(job('A', { place: 'Dublin 2, Ireland' }), job('B', { place: 'Sandyford, Ireland' }), job('C', { place: 'Cork, Ireland / London, United Kingdom', country: 'GB IE' }), job('D', { place: 'Remote', way: 'remote', country: 'EU' }), job('E', { place: 'Corkery House, Galway' }));
assert.deepEqual(['Dublin', 'dublin 2', 'Sandyford', 'London', 'Cork', 'cork, galway', 'Dublin, remote', 'Paris'].map((where) => titles(find(towns, { where })).join('')), ['BA', 'A', 'B', 'C', 'C', 'EC', 'DBA', ''], 'a suburb counts for its town, and a town is a whole word');
assert.deepEqual([['IE'], ['GB'], ['EU'], ['GB', 'EU']].map((land) => titles(find(towns, { land })).join('')), ['ECBA', 'C', 'D', 'DC']);
assert.deepEqual(townsOf(read(job('A', { place: 'Dublin 2, Ireland' }), job('B', { place: 'Dublin, Ireland / Cork' }), job('C', { place: 'Remote - Ireland' }), job('D', { place: 'Ireland' }), job('E', { place: 'Galway (Hybrid), Ireland' }), job('F', { place: '3 Locations' }))), [['Dublin', 2], ['Cork', 1], ['Galway', 1]]);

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
assert.deepEqual(['given', '40000', '50000', '60000', '80000'].map((pay) => titles(find(paid, { pay }, { sort: 'pay' })).join()), ['a day,a year,an hour,a month', 'a day,a year,an hour', 'a day,a year', 'a day', ''], 'the upper end, as pay for a year');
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
const full = { q: 'sales manager, "head of sales" -intern', where: 'Dublin, remote', land: ['IE', 'EU'], speak: ['de', 'fr'], way: ['remote', 'none'], days: '7', again: 'again', level: ['mid', 'senior'], terms: ['full', 'perm'], pay: '50000', employer: ['Example, Inc.', 'R&D | Co'.replace(' | ', ' ')], more: ['emails', 'visaok'] };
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
