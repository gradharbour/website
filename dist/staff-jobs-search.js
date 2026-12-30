// Operations > Jobs found: the search itself (docs/SCRAPE-STUDIO.md, "The job search"). The page holds every open job (server/job-list.mjs), and this file looks
// through them: the words, the place, every filter, the number beside every choice, and the order. It touches neither the page nor the server, so
// server/check-jobs-search.mjs tries it alone.

// ---------- What is looked for ----------
// The same names stand in the address of the page and in the searches the team keeps (JL_FILTERS, server/job-list.mjs).
//   speak: [] English is enough · ['any'] whatever they ask for · ['de', 'fr'] these are spoken too
//   days: '' or how many days ago at most · again: '' or 'new' (posted once) or 'again' (posted again) · pay: '' or 'given' or at least so many euro a year
export const DAYS = ['1', '3', '7', '14', '30'];
export const WAYS = ['remote', 'hybrid', 'office', 'none'];
export const LEVELS = ['intern', 'graduate', 'junior', 'mid', 'senior', 'lead', 'head', 'none'];
export const TERMS = ['full', 'part', 'perm', 'contract', 'intern', 'none'];
export const PAYS = ['given', '30000', '40000', '50000', '60000', '80000', '100000'];
export const EXTRAS = ['new', 'emails', 'direct', 'visa', 'visaok'];
export const blank = () => ({ q: '', where: '', land: [], speak: [], way: [], days: '', again: '', level: [], terms: [], pay: '', employer: [], more: [] });
const CODE = /^[A-Z]{2}$/, TONGUE = /^[a-z]{2,3}$/;
const ALLOWED = { land: (code) => CODE.test(code), speak: (code) => TONGUE.test(code), way: (one) => WAYS.includes(one), level: (one) => LEVELS.includes(one), terms: (one) => TERMS.includes(one), employer: Boolean, more: (one) => EXTRAS.includes(one) };
const ONE_OF = { days: DAYS, again: ['new', 'again'], pay: PAYS };
// A name can hold a comma ("Example, Inc."), so employers are parted by a line. A line within a name is written twice.
const apart = (key, text) => (key === 'employer' ? text.split(/(?<!\|)\|(?!\|)/).map((one) => one.replaceAll('||', '|')) : text.split(','));
const together = (key, list) => (key === 'employer' ? list.map((one) => one.replaceAll('|', '||')).join('|') : list.join(','));
// What is not known is left out, so an old address still opens.
export function readAddress(params) {
  const state = blank();
  for (const key of Object.keys(state)) {
    const text = (params.get(key) || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (Array.isArray(state[key])) state[key] = [...new Set(apart(key, text).map((one) => one.trim()).filter(ALLOWED[key]))];
    else if (!ONE_OF[key] || ONE_OF[key].includes(text)) state[key] = text;
  }
  return state;
}
export function writeAddress(state) {
  const params = new URLSearchParams();
  for (const key of Object.keys(blank())) {
    const text = Array.isArray(state[key]) ? together(key, state[key]) : state[key];
    if (text) params.set(key, text);
  }
  return params;
}

// ---------- Words ----------
const LETTERS = { ł: 'l', ø: 'o', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i' };
// Written in two ways, and the same.
const PAIRS = [[/ front end /g, ' frontend '], [/ back end /g, ' backend '], [/ full stack /g, ' fullstack '], [/ health care /g, ' healthcare '], [/ cyber security /g, ' cybersecurity '], [/ help desk /g, ' helpdesk '],
  [/ e commerce /g, ' ecommerce '], [/ centre /g, ' center '], [/ programme /g, ' program ']];
const paired = (line) => { for (const [two, one] of PAIRS) if (line.includes(two.source)) line = line.replace(two, one); return line; };
// Small letters, no accents, one space around every word: " head of sales ". C++, C# and R&D keep their signs. '' when there is no word.
export function wordsOf(value) {
  const text = String(value ?? '').toLowerCase();
  if (!text) return '';
  const line = (/^[\x20-\x7e]*$/.test(text) ? text.replace(/[^a-z0-9+#&]+/g, ' ')
    : text.replace(/[łøđßæœı]/g, (one) => LETTERS[one]).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}+#&]+/gu, ' ')).trim();
  return line ? paired(' ' + line + ' ') : '';
}
// What people shorten. Each finds the whole word too.
const SHORT = { admin: 'administrat(?:or|ors|ion|ive)', dev: 'develop(?:er|ers|ment)', eng: 'engineer(?:s|ing)?', exec: 'executives?', mgr: 'managers?', rep: 'representatives?', asst: 'assistants?', ops: 'operations?', acct: 'account(?:s|ant|ants)?',
  tech: 'techn(?:ician|icians|ology|ical)', comms: 'communications?', biz: 'business' };
// A word is found with its endings: engineer in engineers and engineering, develop in developer. Never inside another word: product is not production,
// sales is not Salesforce. A short word (UX, HR, PR) is only itself.
const ENDINGS = '(?:e?s|ing|e?rs?|ors?|e?d|ment|ants?|ists?|ships?)?';
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function term(words, whole = false) {
  const last = words.split(' ').at(-1), plural = !whole && last.length > 4 && /[^s]s$/.test(last), base = escaped(plural ? words.slice(0, -1) : words);
  if (whole || last.length < 3) return { exact: new RegExp(` ${base} `), loose: new RegExp(` ${base} `) };
  const short = SHORT[words] ? '|' + SHORT[words] : '';
  return { exact: new RegExp(` (?:${base}(?:e?s)?${short}) `), loose: new RegExp(last.length < 4 ? ` (?:${base}s?${short}) ` : ` (?:${base}${ENDINGS}${short}) `) };
}
const JOINING = new Set(['of', 'and', 'the', 'for', 'in', 'to', 'a', 'an', 'with', 'at', 'on', '&']);
const MOST_WAYS = 24;
const OUTSIDE = '(?=(?:[^"]*"[^"]*")*[^"]*$)', PARTS = new RegExp(`(?:[,;|]|\\s/\\s|\\bor\\b)${OUTSIDE}`, 'i'); // commas and "or" part the search, but not within quotes
// What stands in the box "What". "sales, marketing" or "sales or marketing" is either of them; within one, every word has to be there; "head of sales" in
// quotes is those words together; -senior leaves out what has that word. "SDR/BDR" is both together or either of them. same: other names of one job, so SDR
// finds "Sales Development Representative".
//   -> { ways: [{ terms, line, other }], never: [term], also: [names] }
export function readWhat(text, same = []) {
  const never = [], ways = [], also = [], seen = new Set();
  // line: " sales manager ". A word that is written in two ("node.js") stays together: "node_js".
  const add = (line, quoted, other = false) => {
    const words = [...new Set(line.trim().split(' '))].filter((word) => word && !JOINING.has(word)), terms = [...words.map((word) => term(word.replaceAll('_', ' '))), ...quoted], key = terms.map((one) => one.loose.source).sort().join();
    if (!terms.length || seen.has(key) || ways.length >= MOST_WAYS) return;
    seen.add(key);
    ways.push({ terms, line: line.trim().replaceAll('_', ' '), other });
  };
  for (const part of String(text ?? '').replace(/[“”„]/g, '"').split(PARTS)) {
    const quoted = [];
    const rest = part.replace(/(?:^|\s)(-?)"([^"]+)"/g, (_, minus, words) => { const line = wordsOf(words).trim(); if (line) (minus ? never : quoted).push(term(line, true)); return ' '; })
      .replace(/(?:^|\s)-(?=[\p{L}\p{N}])(\S+)/gu, (_, word) => { const line = wordsOf(word).trim(); if (line) never.push(term(line)); return ' '; });
    const typed = rest.split(/\s+/).filter(Boolean), halves = (word) => { const bits = word.split('/').filter((bit) => wordsOf(bit)); return bits.length > 1 ? bits : [word]; };
    const either = typed.reduce((lines, word) => lines.flatMap((line) => halves(word).map((bit) => [...line, bit])).slice(0, 8), [[]]), said = wordsOf(rest);
    for (const [index, list] of [typed, ...(typed.some((word) => halves(word).length > 1) ? either : [])].entries()) {
      const line = paired(' ' + list.map((word) => wordsOf(word).trim().replaceAll(' ', '_')).filter(Boolean).join(' ') + ' '), plain = line.replaceAll('_', ' ');
      add(line, quoted, index > 0);
      for (const group of same) {
        const name = group.find((one) => plain.includes(wordsOf(one)));
        if (!name) continue;
        for (const other of group) if (wordsOf(other) !== wordsOf(name)) { add(plain.replace(wordsOf(name), wordsOf(other)), quoted, true); if (!also.includes(other) && !said.includes(wordsOf(other))) also.push(other); }
      }
    }
  }
  return { ways, never, also };
}

// ---------- Places ----------
// Names of our own, and what else people write. EU and WW are jobs that can be done from home anywhere in Europe or in the world.
const NAMES = { EU: 'Anywhere in Europe', WW: 'Anywhere in the world', TR: 'Turkey', HK: 'Hong Kong', MO: 'Macau', PS: 'Palestine', MM: 'Myanmar', CG: 'Congo', CD: 'DR Congo', BA: 'Bosnia and Herzegovina' };
const CALLED = { uk: 'GB', 'u k': 'GB', 'great britain': 'GB', britain: 'GB', usa: 'US', us: 'US', 'u s': 'US', 'u s a': 'US', america: 'US', 'united states of america': 'US', holland: 'NL', 'the netherlands': 'NL', 'czech republic': 'CZ', uae: 'AE',
  eire: 'IE', 'republic of ireland': 'IE', korea: 'KR', turkiye: 'TR', deutschland: 'DE', europe: 'EU', 'european union': 'EU', eu: 'EU', emea: 'EU', worldwide: 'WW', world: 'WW', global: 'WW' };
let lands;
export function landName(code) {
  if (NAMES[code]) return NAMES[code];
  try { return (lands ??= new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })).of(code) || code; } catch { return code; }
}
let byName;
// "Germany" is DE, "Dublin" is ''.
export function landOf(text) {
  if (!byName) {
    byName = new Map(Object.entries(CALLED));
    for (const one of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') for (const two of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const code = one + two, name = landName(code);
      if (name !== code && (NAMES[code] || Intl.getCanonicalLocales('und-' + code)[0] === 'und-' + code)) byName.set(wordsOf(name).trim(), code); // UK is an older code of GB
    }
  }
  return byName.get(wordsOf(text).trim()) || '';
}
// A whole country, as the box "Where" offers it: "all of Ireland". Without these words "Dublin, Ireland" is the town.
const WHOLE = /^(?:all of|anywhere in|all over|across) (?:the )?/i, THE = /^(?:United|Netherlands|Philippines|DR )|(?:Islands|Republic)$/;
export const allOf = (code) => 'all of ' + (code === 'EU' ? 'Europe' : code === 'WW' ? 'the world' : (THE.test(landName(code)) ? 'the ' : '') + landName(code));
const landSaid = (text) => landOf(text) || landOf(wordsOf(text).trim().replace(WHOLE, ''));
let tongues;
export function tongueName(code) {
  if (code === 'xx') return 'another language';
  try { return (tongues ??= new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })).of(code) || code; } catch { return code; }
}
const AT_HOME = /^(?:(?:fully |only )?remote(?:ly)?(?: only)?|(?:work(?:ing)? )?from home|home|home office|wfh)$/;
const SPOTS = /,|;|\||\/|\bor\b/i, spotOf = (text) => wordsOf(text).trim().replace(/^(?:county|co) (?=\w)/, '');
// The box "Where": towns, countries and "remote", and any of them is enough. A country right behind a town that lies in it belongs to the town, because
// "Dublin, Ireland" is not all of Ireland; "Dublin, all of Ireland" is. belongs: see placesOf.
//   -> [{ remote: true } or { land: 'GB' } or { at: ' dublin ', land: 'IE' or '' }]
export function readWhere(text, belongs = () => true) {
  const spots = [];
  for (const one of String(text ?? '').split(SPOTS).map((part) => wordsOf(part).trim())) {
    if (!one || one === 'anywhere') continue;
    const land = landSaid(one), last = spots.at(-1);
    if (AT_HOME.test(one)) spots.push({ remote: true });
    else if (land && last?.at && !last.land && !WHOLE.test(one) && belongs(last.at, land)) last.land = land;
    else spots.push(land ? { land } : { at: ' ' + spotOf(one) + ' ', land: '' });
  }
  return spots;
}

// ---------- From what was typed to the filters ----------
const LOOSE = '(?<![\\p{L}\\p{N}"“-])', END = '(?![\\p{L}\\p{N}"”-])';
const TYPED = [['way', 'remote', new RegExp(`${LOOSE}(?:(?:fully |100% )?remote(?:ly)?(?! (?:sens|control|support|monitor|access|pilot|vehicle|site|operations? cent))|wfh|work(?:ing)? from home|from home)${END}`, 'iu')], ['way', 'hybrid', new RegExp(`${LOOSE}hybrid${END}(?! cloud| infra| vehic| app)`, 'iu')],
  ['terms', 'full', new RegExp(`${LOOSE}full[- ]?time${END}`, 'iu')], ['terms', 'part', new RegExp(`${LOOSE}part[- ]?time${END}`, 'iu')]];
const JOB_WORDS = new RegExp(`${LOOSE}(?:jobs|vacanc(?:y|ies)|openings)${END}|${LOOSE}job(?=\\s*(?:,|$))`, 'giu'); // not in "Job Coach"
// After "Find jobs": "remote", "hybrid" and "part time" among the words become the filters they are, and "sales jobs in Dublin" fills both boxes. Words in
// quotes stay as they are. What stands in "Where" stays there. known(place): a place of a job is called that, so "in" before it does not belong to the job
// ("in house lawyer", "nurse in hospital").
export function tidy(state, known = () => false) {
  const next = { ...state, way: [...state.way], terms: [...state.terms] }, spots = [];
  const add = (key, value) => { if (!next[key].includes(value)) next[key].push(value); };
  let what = ' ' + next.q.replace(/[“”„]/g, '"') + ' ', where = next.where;
  const said = what.match(/^(.*?)\s(?:in|near|around)\s+([^"]+)$/i);
  if (said && !where.trim() && said[2].split(SPOTS).every((one) => landSaid(one) || AT_HOME.test(wordsOf(one).trim()) || known(one))) [what, where] = [said[1] + ' ', said[2]];
  what = what.replace(/"[^"]*"|[^"]+/g, (part) => {
    if (part.startsWith('"')) return part;
    for (const [key, value, pattern] of TYPED) if (pattern.test(part)) { part = part.replace(pattern, ' '); add(key, value); }
    return part.replace(JOB_WORDS, ' ');
  });
  next.q = what.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s+,/g, ',').replace(/,(?:\s*,)+/g, ',');
  for (const one of where.split(SPOTS).map((part) => part.replace(/\s+/g, ' ').trim())) {
    const name = spotOf(one);
    if (name && name !== 'anywhere' && !spots.some((other) => spotOf(other) === name)) spots.push(one);
  }
  next.where = spots.join(', ');
  return next;
}

// ---------- The jobs ----------
const A_YEAR = { year: 1, month: 12, week: 52, day: 230, hour: 2080 };
// What one of it is in euro, about: the European Central Bank's rates of 29 December 2026. Good enough to put pays in order, never shown as a sum.
export const EURO = { EUR: 1, GBP: 1.2, USD: 0.94, CHF: 1.08, CAD: 0.65, AUD: 0.61, NZD: 0.5, SGD: 0.72, HKD: 0.12, PLN: 0.225, CZK: 0.041, HUF: 0.0027, RON: 0.187, BGN: 0.511, SEK: 0.089, NOK: 0.094, DKK: 0.134, ISK: 0.0074, TRY: 0.018, ILS: 0.28, AED: 0.255, SAR: 0.25, QAR: 0.26, ZAR: 0.052,
  INR: 0.01, JPY: 0.0058, KRW: 0.0007, CNY: 0.14, TWD: 0.029, THB: 0.028, MYR: 0.225, IDR: 0.00005, PHP: 0.0146, VND: 0.000036, BRL: 0.165, MXN: 0.047, ARS: 0.0006, CLP: 0.001, COP: 0.00025, UAH: 0.022, NGN: 0.0006, KES: 0.0072, EGP: 0.019 };
// Every group is needed, and one of each is enough: "de fr/nl" is German, and French or Dutch. null: not read yet.
export const asGroups = (text) => (text == null ? null : text.split(' ').filter(Boolean).map((group) => group.split('/')));
export const asList = (text) => (text ? text.split(' ').filter(Boolean) : []);
// The parts of GET /api/staff/jobs-found/list as jobs that can be looked through. towns: [['dublin', ['sandyford', …]]], suburbs that count for their town.
export function readJobs(parts, towns = []) {
  const inTown = towns.map(([town, suburbs]) => [' ' + town + ' ', new RegExp(` (?:${suburbs.map(escaped).join('|')}) `)]);
  return parts.flatMap(({ columns, jobs }) => jobs.map((row) => {
    const job = {};
    columns.forEach((name, index) => { job[name] = row[index]; });
    const place = wordsOf(job.place), title = wordsOf(job.title);
    const { low, high, money, per, country, terms, speaks, plus, written } = job;
    return Object.assign(job, { agency: Boolean(job.agency), lands: asList(country), terms: asList(terms), needs: asGroups(speaks), plus: asList(plus), written: asList(written), paid: Boolean(high || low), year: Math.round((high || low || 0) * (A_YEAR[per] || 0) * (EURO[money] || 0)),
      inTitle: title, in: [title, wordsOf(job.company), wordsOf(job.department), place].join(''), at: place + inTown.filter(([town, suburbs]) => !place.includes(town) && suburbs.test(place)).map(([town]) => town).join('') });
  }));
}
// The languages that are in the way when somebody speaks only English: what is needed, and what it is written in.
export const barriers = (job) => [...new Set([...(job.needs || []).flat(), ...(job.written.length && !job.written.includes('en') ? job.written : [])])];
// Can somebody with these languages do it? One of every group is needed, and the advert has to be read. What was not read yet is not held against it.
export const canSpeak = (job, have) => (job.needs || []).every((group) => group.some((code) => have.has(code))) && (!job.written.length || job.written.some((code) => have.has(code)));
const ENGLISH = new Set(['en']);
const daysOld = (day, today) => Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / 86400000));

// How well the words fit: all of them together in the title, all in the title, or some beside it (employer, department, place), there without other endings.
// -1: it does not fit.
function fits(job, { ways, never }) {
  if (never.some((one) => one.loose.test(job.in))) return -1;
  if (!ways.length) return 0;
  let best = -1;
  for (const { terms, line, other } of ways) {
    let points = 0, all = true;
    for (const one of terms) {
      const at = one.exact.test(job.inTitle) ? 1 : one.loose.test(job.inTitle) ? 0.75 : one.exact.test(job.in) ? 0.35 : 0;
      if (!at) { all = false; break; }
      points += at;
    }
    if (all) best = Math.max(best, 60 * points / terms.length + (line.includes(' ') && job.inTitle.includes(' ' + line) ? 25 : 0) + (line && job.inTitle.startsWith(' ' + line) ? 15 : 0) - (other ? 5 : 0));
  }
  return best;
}

const newest = (a, b) => (a.fresh < b.fresh ? 1 : a.fresh > b.fresh ? -1 : b.id - a.id);
const letters = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
export const SORTS = ['best', 'new', 'employer', 'pay'];
// Looks through the jobs. today: the day in Dublin. emails: { 'acme.ie': 3 }, HR emails by website. since: when somebody was here last. same: readWhat.
//   found: the jobs, in order · counts: for every filter how many jobs each of its choices has · without: how many come back when that filter goes
// The number beside a choice is what somebody finds who takes it, all the other filters left as they are.
export function look(jobs, state, { today, emails = {}, since = '', same = [], places = null, sort = '' } = {}) {
  const what = readWhat(state.q, same), where = readWhere(state.where, places?.belongs), have = new Set(['en', ...state.speak]), pay = Number(state.pay) || 0, employers = new Set(state.employer);
  const has = (key, values) => !state[key].length || values.some((value) => state[key].includes(value));
  const extra = { new: (job) => job.came > since && since !== '', emails: (job) => emails[job.site] > 0, direct: (job) => !job.agency, visa: (job) => job.visa === 'offers', visaok: (job) => job.visa !== 'refuses' };
  // Each filter: does this job pass, and which of its choices has it?
  const FILTERS = [
    ['q', (job) => job.rank >= 0], ['where', (job) => !where.length || where.some((one) => (one.remote ? job.way === 'remote' : (!one.at || job.at.includes(one.at)) && (!one.land || job.lands.includes(one.land))))],
    // Beside a language stands how many jobs it is needed for. '': English is enough.
    ['land', (job) => has('land', job.lands), (job) => job.lands], ['speak', (job) => state.speak.includes('any') || canSpeak(job, have), (job) => ['any', ...(canSpeak(job, ENGLISH) ? [''] : []), ...barriers(job)]],
    ['way', (job) => has('way', [job.way || 'none']), (job) => [job.way || 'none']], ['days', (job) => !state.days || job.age <= Number(state.days), (job) => DAYS.filter((days) => job.age <= Number(days))],
    ['again', (job) => !state.again || state.again === (job.again ? 'again' : 'new'), (job) => [job.again ? 'again' : 'new']], ['level', (job) => has('level', [job.level || 'none']), (job) => [job.level || 'none']],
    ['terms', (job) => has('terms', job.terms.length ? job.terms : ['none']), (job) => (job.terms.length ? job.terms : ['none'])],
    ['pay', (job) => !state.pay || (job.paid && job.year >= pay), (job) => (job.paid ? PAYS.filter((one) => one === 'given' || job.year >= Number(one)) : [])],
    ['employer', (job) => !employers.size || employers.has(job.company), (job) => [job.company]],
    ...EXTRAS.map((name) => ['more.' + name, (job) => !state.more.includes(name) || extra[name](job), (job) => (extra[name](job) ? [name] : [])]),
  ];
  const counts = Object.fromEntries(FILTERS.map(([name]) => [name, new Map()])), without = Object.fromEntries(FILTERS.map(([name]) => [name, 0])), found = [];
  for (const job of jobs) {
    if (job.until && job.until < today) continue; // its last day has passed
    job.age = daysOld(job.fresh, today);
    job.rank = fits(job, what);
    let failed = -1, more = false;
    for (let index = 0; index < FILTERS.length; index++) if (!FILTERS[index][1](job)) { if (failed >= 0) { more = true; break; } failed = index; }
    if (more) continue;
    if (failed < 0) found.push(job); else without[FILTERS[failed][0]]++;
    for (let index = failed < 0 ? 0 : failed; index < (failed < 0 ? FILTERS.length : failed + 1); index++) {
      const [name, , choices] = FILTERS[index];
      if (choices) for (const choice of choices(job)) counts[name].set(choice, (counts[name].get(choice) || 0) + 1);
    }
  }
  const way = sort || (what.ways.length ? 'best' : 'new');
  // The best match first, and between two that fit alike the newer one: twenty days count as much as a word that stands beside the title.
  const worth = (job) => job.rank - Math.min(20, job.age / 1.5);
  found.sort({ best: (a, b) => worth(b) - worth(a) || newest(a, b), new: newest, employer: (a, b) => letters.compare(a.company, b.company) || newest(a, b), pay: (a, b) => b.year - a.year || newest(a, b) }[way]);
  return { found, counts, without, also: what.also, sort: way };
}

// ---------- What the places of the jobs say ----------
const NO_TOWN = /\b(?:remote|hybrid|office|locations?|flexible|headquarters|hq|estate|road|park|home|any|only|various|multiple)\b/i;
// known('Dublin'): a place is called that, in full. belongs(' dublin ', 'GB'): this country behind this town says which town it is. It does not when all the
// jobs there are in another country: then somebody wants both places.
export function placesOf(jobs) {
  const lands = new Map();
  for (const job of jobs) for (const spot of String(job.place || '').split(' / ')) {
    const parts = spot.split(','), land = landOf(parts.at(-1)) || (job.lands.length === 1 ? job.lands[0] : '');
    for (const part of parts) for (const name of new Set([spotOf(part), spotOf(part).replace(/ \d+\w?$/, '')])) {
      if (!name || NO_TOWN.test(name) || landOf(name)) continue;
      if (!lands.has(name)) lands.set(name, new Set());
      if (land) lands.get(name).add(land);
    }
  }
  return { known: (place) => lands.has(spotOf(place)), belongs: (town, code) => { const its = lands.get(town.trim()); return !its?.size || its.has(code); } };
}
// The towns the jobs name, with how many jobs each has, the most first. For the choices of "Where".
export function townsOf(jobs, most = 400) {
  const seen = new Map();
  for (const job of jobs) for (const part of new Set(String(job.place || '').split(' / '))) {
    const town = part.split(',')[0].replace(/\s*\((?:remote|hybrid)\)$/i, '').replace(/\s+\d+\w?$/, '').trim();
    if (!/^\p{Lu}[\p{L}'’. -]{1,30}$/u.test(town) || NO_TOWN.test(town) || landOf(town)) continue;
    seen.set(town, (seen.get(town) || 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1] || letters.compare(a[0], b[0])).slice(0, most);
}
// How many of these jobs each of these towns has, as the box "Where" finds them (a suburb counts for its town).
export function inTowns(jobs, towns) {
  const byWord = new Map(), counts = new Map(towns.map((town) => [town, 0]));
  for (const town of towns) {
    const at = ' ' + spotOf(town) + ' ', word = at.split(' ')[1];
    byWord.set(word, [...(byWord.get(word) || []), [town, at]]);
  }
  for (const job of jobs) for (const word of new Set(job.at.split(' '))) for (const [town, at] of byWord.get(word) || []) if (job.at.includes(at)) counts.set(town, counts.get(town) + 1);
  return counts;
}
