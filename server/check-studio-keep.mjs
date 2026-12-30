// What Scrape Studio keeps of a list of jobs, and how it sorts what a job says (server/studio-keep.mjs). The titles, places and pays are as employers wrote
// them in public lists that were read on 30 December 2026: 10,577 jobs of 54 employers and the 5,324 that were open here on that day.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const bundle = await readFile(new URL('../dist/server/index.js', import.meta.url), 'utf8');
const probe = bundle.replace('export default createWorker(', 'export const __probe = { leave: kpLeave, doubles: kpDoubles, title: kpTitle, place: kpPlace, team: kpTeam, pay: kpPay, words: kpPayWords, lands: jpLands };\nexport default createWorker(');
const { __probe: P } = await import('data:text/javascript;base64,' + Buffer.from(probe).toString('base64'));
const wrong = [], is = (said, wanted, what) => { if (JSON.stringify(said) !== JSON.stringify(wanted)) wrong.push(`${what} => ${JSON.stringify(said)}, not ${JSON.stringify(wanted)}`); };
const today = '2026-12-30', leave = (title, more = {}) => P.leave({ title, ...more }, today, '2026-10-31');

// ---------- 1. Entries that are no job ----------
for (const title of ['Talent Community', 'Join our Talent Community', 'GTM talent pool', 'GTM (German-speaking) Talent Pool', 'Talent Pool: Sales Manager (m/f/d)', 'Housekeeper - Talent Pool', 'AI Trainers Network - Dutch Talent Hub', 'General Application', 'General Applications',
  'RETAIL General Applications', 'General Pool- All Applications', 'Dublin Area – Job Pool', 'Nursing General Interest', 'EMEA: General Interest Submission', 'Speculative Applications (Quantum Computing)', 'Spontaneous Application', 'Open Applications',
  'DevOps – Open Application | DevOps - candidature libre', '[Expression of Interest] Research Manager, Interpretability', 'Strategic Customer Success Manager (Expression Of Interest)', 'Register Your Interest - Veterinary Nursing Opportunities - Dublin', 'Express Your Interest',
  'Future Opportunities', 'Future Roles', 'Product Engineering - Future Opportunities', 'Register your C.V. for upcoming positions', 'Don\'t see what you\'re looking for?', 'Dont see what you are looking for ?', 'Did not find what you were looking for? - Expression of Interest',
  'Don’t see a role that interests you but want to keep in touch? Upload your details here', 'Send Us Your Resume!', 'Interested in Joining Our Team?', 'Join Our Team!', 'Initiativbewerbung', 'Candidature spontanée', 'Test Job - please ignore', 'Do not apply: internal', 'test', 'TUATH TEST'])
  is(leave(title), 'pool', title);
is(leave('Animator', { type: 'Open Application' }), 'pool', 'Animator, whose kind of contract is "Open Application"');
for (const title of ['Talent Community Manager', 'Talent Pool Specialist', 'Senior Talent Acquisition Partner', 'Talent Partner (GTM)', 'General Application Engineer', 'General Assistant - Part & Full Time', 'Test Engineer', 'Test Automation Lead', 'Hardware Engineer, Test', 'Manager, Software Engineering in Test', 'Consultant General Adult Psychiatry - Dublin',
  'ECC Veterinary Surgeon – Special Interest in Cardiology - Full Time', 'Airbnb Host: Join a Fast-Growing AI Startup', 'Design Lead, Hinge Futures', 'Future Talent Programme 2027', 'Carpenter/Joiner', 'SMB Account Executive - Specialist (Evergreen) - Central Market',
  'Member of Technical Staff (Search Core, Indexing & Data Pipeline Stream)', 'Open Source Program Manager', 'Applications Support Analyst', 'Role Mapping Analyst'])
  is(leave(title), '', title);

// ---------- 2. Too old, over, or there twice ----------
is(leave('Accountant', { posted: '2026-10-30' }), 'old', 'a day before the oldest one that is kept');
is(leave('Accountant', { posted: '2026-10-31' }), '', 'on the oldest day');
is(leave('Accountant', {}), '', 'no day at all');
is(P.leave({ title: 'Accountant', posted: '2020-01-01' }, today), '', 'nobody chose how old an advert may be');
is(leave('Accountant', { until: '2026-12-29' }), 'over', 'its last day was yesterday');
is(leave('Accountant', { until: '2026-12-30' }), '', 'its last day is today');
const same = { title: 'Barista', place: 'Dublin', text: 'We need you.\nApply now.' };
const twice = (...args) => [...P.doubles(...args)];
is(twice([{ ...same, id: 'a', posted: '2026-12-01' }, { ...same, id: 'b', posted: '2026-12-20', text: 'We need you. Apply now!' }, { ...same, id: 'c', posted: '2026-12-10' }, { ...same, id: 'd', place: 'Cork' }, { ...same, id: 'e', text: 'Another shop needs you.' },
  { ...same, id: 'f', text: '' }]), [['c', 'b'], ['a', 'b']], 'the same advert three times: the newest stays, and so do another place, another text and one without a text');
is(twice([{ ...same, id: '9', posted: '2026-12-01' }, { ...same, id: '10', posted: '2026-12-01' }]), [['9', '10']], 'two of one day: the higher number stays');
is(twice([{ ...same, id: '10', posted: '2026-12-01' }, { ...same, id: '9', posted: '2026-12-01' }]), [['9', '10']], 'and so it is when the list turns them round');
{
  let read = 0;
  P.doubles([{ title: 'Chef', place: 'Dublin', id: 1 }, { title: 'Chef', place: 'Cork', id: 2 }], () => { read += 1; return 'We need you.'; });
  is(read, 0, 'the text is only read when a title and a place are there twice');
}

// ---------- 3. Titles and places ----------
for (const [title, wanted] of [['Developer Advocate 🥑', 'Developer Advocate'], ['🚨 O&G Registrar Needed – Letterkenny | Immediate Start', 'O&G Registrar Needed – Letterkenny | Immediate Start'], ['Marketing Manager - EdTech (French fluent 🇫🇷)', 'Marketing Manager - EdTech (French fluent)'],
  ['*Scout Junior Quality Coordinator - Spanish (Mexico)', 'Scout Junior Quality Coordinator - Spanish (Mexico)'], ['Senior AI Backend Engineer\u00a0', 'Senior AI Backend Engineer'], ['C++ Developer', 'C++ Developer'], ['R&amp;D Engineer', 'R&D Engineer'], ['Sales Manager – ', 'Sales Manager'],
  ['Engineer (m/f/d)', 'Engineer (m/f/d)'], ['Salesforce™ Consultant', 'Salesforce™ Consultant']]) is(P.title(title), wanted, title);
for (const [place, wanted] of [['Dublin, IRL', 'Dublin, Ireland'], ['Dublin, IE', 'Dublin, Ireland'], ['Ireland - Dublin', 'Dublin, Ireland'], ['Ireland, Limerick', 'Limerick, Ireland'], ['Dublin, Dublin, Ireland', 'Dublin, Ireland'], ['Dublin, County Dublin, Ireland', 'Dublin, Ireland'], ['Cork, Co. Cork, Ireland', 'Cork, Ireland'], ['Naas, County Kildare, Ireland', 'Naas, County Kildare, Ireland'], ['County Dublin, Ireland', 'County Dublin, Ireland'], ['Dublin - IE, Ireland', 'Dublin - IE, Ireland'],
  ['Cork, Ireland; Dublin, Ireland', 'Cork, Ireland / Dublin, Ireland'], ['San Francisco, CA | New York City, NY; Seattle, WA', 'San Francisco, CA / New York City, NY / Seattle, WA'], ['London, UK / Dublin, Ireland', 'London, United Kingdom / Dublin, Ireland'],
  ['Any Ireland or UK Office,, Ireland', 'Any Ireland or UK Office, Ireland'], ['Ireland - Remote', 'Ireland - Remote'], ['Remote - Ireland', 'Remote - Ireland'], ['395-Dublin-Whse', '395-Dublin-Whse'], ['Singapore, Singapore', 'Singapore'],
  ['Hybrid/Remote - Europe (incl. UK), European Union', 'Hybrid/Remote - Europe (incl. UK), European Union'], ['Portland, ME', 'Portland, ME'], ['', '']]) {
  is(P.place(place), wanted, place);
  is(P.lands(P.place(place)), P.lands(place), 'the countries of ' + place);
}
const many = ['Dublin', 'Cork', 'Galway', 'Limerick', 'Waterford', 'Kilkenny', 'Sligo', 'Athlone', 'Letterkenny', 'Dundalk'].map((town) => town + ', Ireland'), long = P.place(many.join('; '));
is([long.length <= 160, long.endsWith(', Ireland / …'), many.some((one) => long.split(' / ').at(-2) === one)], [true, true, true], 'a long list of places ends behind a whole one: ' + long);
for (const [team, wanted] of [['4119 Product Support', 'Product Support'], ['120-Warehouse Services', 'Warehouse Services'], ['4 - Operations - Ireland', 'Operations - Ireland'], ['Customer Experience / 21505 Professional Services', 'Customer Experience / Professional Services'], ['G&A / 1.24 Internal Systems Engineering', 'G&A / Internal Systems Engineering'],
  ['BIM K201', 'BIM'], ['Client AML - CD0403', 'Client AML'], ['Modern Work - M365', 'Modern Work - M365'], ['2K Publishing', '2K Publishing'], ['Customer Support 1', 'Customer Support 1'], ['B2B Operations', 'B2B Operations'], ['Sales &amp; Marketing', 'Sales & Marketing'], ['', '']]) is(P.team(team), wanted, team);

// ---------- 4. The pay an employer entered ----------
const pay = (said, country = 'IE', text = '') => { const one = P.pay(said, text, country); return one && [one.low, one.high, one.money, one.per]; };
for (const [said, wanted, country] of [['€110,000 - €120,000 PA', [110000, 120000, 'EUR', 'year']], ['€100 – €180 per hour', [100, 180, 'EUR', 'hour']], ['€37,000', [37000, 37000, 'EUR', 'year']], ['€40.669.53 per annum', [40669.53, 40669.53, 'EUR', 'year']],
  ['€8,098.27 - €24,294.80 (Depending on Hours)', [8098.27, 24294.8, 'EUR', 'year']], ['€30-35k per annum', [30000, 35000, 'EUR', 'year']], ['EUR 15.4 to 15.4', [15.4, 15.4, 'EUR', 'hour']], ['14.50 PH', [14.5, 14.5, 'EUR', 'hour']], ['49500', [49500, 49500, 'EUR', 'year']],
  ['55,000-75,000', [55000, 75000, 'EUR', 'year']], ['44\'000', [44000, 44000, 'EUR', 'year']], ['14,15', [14.15, 14.15, 'EUR', 'hour']], ['15-20 Euro per hour', [15, 20, 'EUR', 'hour']], ['€70 - €85K DOE', [70000, 85000, 'EUR', 'year']], ['€75,000-80,000', [75000, 80000, 'EUR', 'year']],
  ['Up to €45,000 (DOE)', [null, 45000, 'EUR', 'year']], ['Up to €440 per day', [null, 440, 'EUR', 'day']], ['€0 - €92K', [null, 92000, 'EUR', 'year']], ['Starting at €14.50 per hour', [14.5, null, 'EUR', 'hour']], ['38,850-€55,125 plus commission, up to €80,000 OTE', [38850, 55125, 'EUR', 'year']],
  ['CA$250K - CA$535K', [250000, 535000, 'CAD', 'year'], 'CA EU'], ['US$220K - US$280K', [220000, 280000, 'USD', 'year'], 'CA'], ['$55K - $65K', [55000, 65000, 'CAD', 'year'], 'CA'], ['$120.9K - $181.3K', [120900, 181300, 'USD', 'year'], 'GB US'], ['PLN 128K - PLN 160K', [128000, 160000, 'PLN', 'year'], 'ES RO'],
  ['USD 95500 to 159000', [95500, 159000, 'USD', 'year'], 'GB'], ['£35,000-£40,000 DOE', [35000, 40000, 'GBP', 'year'], 'GB'], ['SGD 5K - SGD 8K', [5000, 8000, 'SGD', 'month'], 'SG']]) is(pay(said, country), wanted, said);
for (const said of ['Grade 4 to 7', 'Band 6', 'Level 5 (DOE)', 'DOE', 'Negotiable', 'Competitive', 'Fixed salary + commission', 'Neg', 'as advertised', '650000 Euro', '']) is(pay(said), null, said);
is(pay('40000', 'GB IE'), null, 'a number without its money, in two countries');

// ---------- 5. The pay in the words of an advert ----------
for (const [text, wanted, country] of [['Annual Salary:\n€155.000 — €205.000 EUR\nLogistics', [155000, 205000, 'EUR', 'year']], ['The salary range shown (€70–85k gross/year) is a general guideline.', [70000, 85000, 'EUR', 'year'], 'IT'], ['Remuneration: €18.74 per hour, 39-hour week (€38,005 per annum)', [18.74, 18.74, 'EUR', 'hour']],
  ['With an hourly rate starting at £12.90 per hour.', [12.9, null, 'GBP', 'hour'], 'GB'], ['Salary - £26,500', [26500, 26500, 'GBP', 'year'], 'GB'], ['Salary range: 20 300 - 27 000 PLN per month', [20300, 27000, 'PLN', 'month'], 'PL'], ['COMPENSATION\nCAD $196,800 - $270,600', [196800, 270600, 'CAD', 'year'], 'CA'],
  ['Pay Rate: $44 USD/hour', [44, 44, 'USD', 'hour'], 'CA'], ['Compensation: $12/hr', [12, 12, 'USD', 'hour'], 'MX'], ['The base salary for this role starts at $90K+ USD for Mid-level and $100K USD for Senior.', [90000, null, 'USD', 'year'], 'DE'], ['Base salary: €73,500 per year\nPerformance bonus: €24,500 per year', [73500, 73500, 'EUR', 'year'], 'LU'],
  ['Competitive salary (up to €10,000 gross, depending on the level of experience)', [null, 10000, 'EUR', 'year'], 'BG'], ['US based applicants only\n$110,494 — $227,486 USD\nOur Commitment', [110494, 227486, 'USD', 'year'], 'US'],
  ['The base salary range for the U.S. is: $128,100 — $223,600 USD\nThe base salary range for Ireland is: €72.000 — €99.000 EUR', [72000, 99000, 'EUR', 'year']], ['Salary €32,760 pro rata', [32760, 32760, 'EUR', 'year']]]) is(pay('', country, text), wanted, text);
for (const text of ['We\'ve raised $781M in funding and our last valuation was $22B - multiples of 11.', 'A dedicated annual L&D budget of €2000 for your individual development.', 'We match up to $2000 (or local currency equivalent) for financial donations.', '€1K (or equivalent) per year to spend on courses.',
  'Manage a portfolio of accounts worth €50,000 - €250,000 each.', 'Own a quota of $900,000 - $1,200,000 a year.', 'A sign-on bonus of €5,000 after six months.', 'Amazon FBA | PPC $50K+/mo | $10M+ Revenue Brands', 'You bring 5 to 10 years of experience.', 'High performers can exceed €100K+++',
  'Deals from €10,000 to €60,000 in annual contract value', 'Our customers save $30,000 to $80,000 per year.']) is(pay('', 'IE', text), null, text);
is(pay('€40K - €48K', 'IE', 'Salary: €99,000 per year'), [40000, 48000, 'EUR', 'year'], 'what the employer entered counts before the words of the advert');
// In words, for people and for the agents.
for (const [low, high, per, money, wanted] of [[35000, 45000, 'year', 'EUR', '€35,000 to €45,000 a year'], [14.15, 14.15, 'hour', 'EUR', '€14.15 an hour'], [null, 45000, 'year', 'GBP', 'up to £45,000 a year'], [500, null, 'day', 'EUR', 'from €500 a day']])
  is(P.words({ payLow: low, payHigh: high, payMoney: money, payPer: per }), wanted, wanted);
is([P.words({ payLow: null, payHigh: null, payMoney: null, payPer: null, pay: 'Grade 4 to 7' }), P.words({})], ['Grade 4 to 7', null], 'what could not be read as a sum, and nothing');

assert.deepEqual(wrong, []);
console.log('What is kept of a job, and its title, place and pay: ok');
