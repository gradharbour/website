// Scrape Studio inside GradHarbour: is a job worth keeping, and each thing it says in a field of its own (docs/SCRAPE-STUDIO.md, "What is kept").
// Plain word matching, no database and no network. Tried on 10,577 adverts of 54 employers' own lists (December 2026, check-studio-keep.mjs).
//   kpLeave(job, today, oldest)  '' or why it is left out: 'pool' (no job, only a place to leave a CV), 'over' (its last day has passed), 'old' (posted before "oldest")
//   kpDoubles(jobs, text)        the numbers of the adverts that stand on one list twice, word for word, each with the newest one that stays. text(job): its words
//   kpTitle(title)               the title without signs that are no words
//   kpPlace(place)               "Dublin, Dublin, Ireland" and "Ireland - Dublin" are both "Dublin, Ireland"
//   kpTeam(department)           "4119 Product Support" and "Finance - CD0105" without the numbers of the employer's own books
//   kpPay(said, text, lands)     { low, high, money: 'EUR', per: 'year' } from the pay the employer entered or from the words of the advert, or null.
//                                "up to" has no low, "from" no high, and one sum is both
//   kpPayWords(row)              the pay as somebody reads it: "€35,000 to €45,000 a year"

// ---------- Left out ----------
// A list of jobs often holds an entry that is none: "Talent Community", "General Application", "Don't see your role?". People who hire have such words in
// their own titles, so what follows counts too ("Talent Community Manager"), and what stands in front ("Head of Talent Community", "Manager, Talent Network").
// "Sales Manager - Talent Pool" is a pool for sales managers: with a dash only a title without a field of its own counts ("Senior Manager - Talent Community").
const KP_WHO = '(?!\\s+(?:\\w+\\s+)?(?:(?:&|and)\\s+\\w+\\s+)?(?:manager|lead|leader|specialist|partner|coordinator|co-ordinator|director|head|recruiter|sourcer|officer|executive|associate|analyst|engineer|developer|consultant|advisor|assistant|intern|architect|scientist|support|administrator|tester|controller|technician|operator)\\b)';
const KP_FOR = '(?<!\\b(?:manager|lead|leader|specialist|partner|coordinator|co-ordinator|director|head|recruiter|sourcer|officer|vp|president|chief)(?:,|\\s+of)\\s+(?:(?!join|our|your)\\w+\\s+)?|^\\W*(?:senior\\s+)?(?:manager|lead|head|director|vp)\\s+(?:[-–—]\\s+)?)';
const KP_POOL = [
  new RegExp(`${KP_FOR}\\btalent[- ](?:pool|community|network|bank|hub|database)s?\\b${KP_WHO}`, 'i'),
  new RegExp(`\\b(?:general|open|speculative|spontaneous|unsolicited|initiative)[- ](?:job )?(?:applications?|applicants?|cvs?|submissions?|candidatures?|enquir(?:y|ies)|interest)\\b${KP_WHO}`, 'i'),
  /\bexpressions? of interest\b|\b(?:register|registration of|submit|express) (?:your |an? )?interest\b|\binterested in (?:joining|working)\b/i,
  new RegExp(`\\b(?:general|job|candidate|applicant|cv) pool\\b${KP_WHO}`, 'i'),
  new RegExp(`${KP_FOR}\\b(?:future|upcoming) (?:job |career |employment |work )?(?:opportunit(?:y|ies)|openings?|vacanc(?:y|ies)|roles?|positions?)\\b${KP_WHO}`, 'i'),
  /\b(?:don['’]?t|do not|didn['’]?t|did not|can['’]?t|cannot|can not|not) (?:see|seeing|find|finding)\b.{0,40}\b(?:role|job|position|fit|match|looking|right|vacancy|opening|here|it)\b/i,
  /\b(?:send|submit|upload|drop|share|leave|register)(?: us)? your (?:cv|c\.v|r[eé]sum[eé]|details|profile)\b|\b(?:keep|stay) in touch\b|\b(?:cv|r[eé]sum[eé]) (?:drop|database|bank|pool)\b/i,
  /^\W*(?:come and )?join (?:our|the) (?:[\w&.'’-]+ ){0,2}(?:team|family|community|crew|network)\W*$/i,
  // Somebody tried the form: "Test Job", "Position (test)", "TUATH TEST". "Automation Test" and "Software Engineer (Test)" are jobs of people who test.
  new RegExp(`^\\W*(?:test|dummy|sample|example) (?:job|posting|advert|position|requisition|vacancy)\\b${KP_WHO}`, 'i'), /\bdo not apply\b|^\W*(?:job|posting|advert|position|requisition|vacancy)\s*\(\s*test\s*\)\W*$/i,
  /^\W*(?!(?:software|hardware|firmware|automat\w+|manual|qa|quality|systems?|integration|functional|performance|load|security|penetration|products?|production|manufacturing|mobile|web|games?|network|electrical|electronics?|mechanical|flight|vehicle|semiconductor|silicon|wafer|user|usability|regression|drug|lab|medical|engineering|development|field) )(?:[\p{L}\d]+ )?test\W*$/iu,
  /\binitiativbewerbung\b|\bcandidatures? (?:spontan[ée]es?|libres?)\b|\bopen sollicitatie\b|\b(?:candidatura|autocandidatura) (?:espont[áa]nea|spontanea)\b|\bspontanans[öo]kan\b|\buopfordret\b/i,
];
// Why a job is not kept, as the team reads it.
const KP_WHY = { pool: 'It is no job, only a place to leave a CV.', over: 'Its last day to apply has passed.', old: 'It was posted too long ago.', twice: 'The same advert stands on the list twice.', land: 'It is not in the countries that are read.' };
const kpPool = (title, type) => KP_POOL.some((words) => words.test(title)) || /\bopen application\b|\btalent pool\b/i.test(type || '');
function kpLeave(job, today, oldest = '') {
  if (kpPool(String(job.title || ''), job.type)) return 'pool';
  if (job.until && job.until < today) return 'over';
  return oldest && job.posted && job.posted < oldest ? 'old' : '';
}
// The same advert with two numbers: the same title and place, and every word of its text. Without a text nobody can tell, and both stay. Of two that were
// posted on one day the higher number stays, so that every reading keeps the same one. Gives the numbers that go, each with the one that stays.
const kpName = (job) => jfWords(kpTitle(job.title)) + '/' + jfWords(kpPlace(job.place));
function kpDoubles(jobs, text = (job) => job.text) {
  const names = new Map(), twice = new Map(), newer = (one) => (one.posted || '') + String(one.id).padStart(24, '0');
  for (const job of jobs) { const name = kpName(job); if (names.has(name)) names.get(name).push(job); else names.set(name, [job]); }
  for (const same of names.values()) {
    if (same.length < 2) continue;
    const texts = new Map();
    for (const job of same) { const words = jfWords(text(job)); if (words !== ' ') texts.set(words, [...(texts.get(words) || []), job]); }
    for (const group of texts.values()) {
      const [stays, ...goes] = group.sort((a, b) => (newer(a) < newer(b) ? 1 : -1));
      for (const job of goes) twice.set(String(job.id), String(stays.id));
    }
  }
  return twice;
}

// ---------- One field, one thing ----------
const KP_SIGNS = /[\u{fe0f}\u{20e3}\p{Extended_Pictographic}\u{1f1e6}-\u{1f1ff}\u{200b}-\u{200f}\u{2060}\u{feff}]/gu; // pictures, flags and signs nobody sees. ™, © and ® are pictures too
const kpTitle = (title) => ssOne(title).replace(KP_SIGNS, (sign) => ('™©®'.includes(sign) ? sign : ' ')).replace(/\s+/g, ' ').replace(/ (?=[)\]])|(?<=[([]) |[([]\s*[)\]]/g, '').replace(/^[\s,;:|•·*–—-]+(?=\S)|(?<=\S)[\s,;:|•·–—]+$/g, '').trim();
// Every place once and each of its parts once. A country that stands first goes last, as in most lists. What we do not know stays as it is written.
function kpPlace(place) {
  const seen = new Set(), whole = ssOne(place);
  const parts = whole.split(/\s*[;|•\n]\s*|\s+\/\s+/).map((one) => {
    const swap = /^([\p{L} .]{4,30}?)\s*(?:,|\s[-–—])\s*([\p{L}\d .'’()&-]+)$/u.exec(one.trim()), land = swap && jpLandOf(swap[1]) && !jpLandOf(swap[2]) && !/\b(?:remote|hybrid|home|office|hq|on-?site|field)\b/i.test(swap[2]);
    const bits = [];
    for (const bit of (land ? [swap[2], swap[1]] : one.split(',')).map((text) => text.trim().replace(/^[\s,–—-]+|[\s,–—-]+$/g, ''))) if (bit && !bits.some((had) => [bit, bit.replace(/^(?:County|Co\.?) +/i, '')].some((name) => name.toLowerCase() === had.toLowerCase()))) bits.push(bit); // "Cork, County Cork" is Cork
    // "Dublin, IRL" and "Dublin, IE": the country as a word, when nothing else could be meant.
    const last = bits.at(-1), code = bits.length > 1 && /^(?:IRL|IE|GBR|GB|UK)$/.test(last) ? (/^I/.test(last) ? 'Ireland' : 'United Kingdom') : '';
    if (code) bits.splice(-1, 1, ...(bits.some((bit) => bit === code) ? [] : [code]));
    return bits.join(', ');
  }).filter((one) => one && !seen.has(one.toLowerCase()) && seen.add(one.toLowerCase()));
  // Whole places as long as they fit, and "…" for the rest.
  let said = parts.shift() || '';
  for (const part of parts) {
    if (said.length + part.length > KP_PLACE - 8) return said + ' / …';
    said += ' / ' + part;
  }
  return said;
}
const KP_PLACE = 160;
// The number of a cost centre is no part of a team's name.
const kpTeam = (name) => ssOne(name).split(' / ').map((one) => one.replace(/^(?:\d{3,}(?:\s*[-–]\s*|\s+)|\d+\s*[-–]\s+|\d+\.\d+\s+)(?=\p{L})/u, '').replace(/(?:\s+[-–])?\s+(?!M365|O365)[A-Z]{1,3}\d{3,5}$/, '').trim()).filter(Boolean).join(' / ');

// ---------- The pay ----------
const KP_CODES = 'EUR|GBP|USD|CAD|AUD|NZD|SGD|HKD|INR|JPY|PLN|SEK|DKK|NOK|CHF|CZK|HUF|RON|BGN|ILS|AED|SAR|QAR|ZAR|BRL|MXN|TRY|THB|MYR|IDR|PHP|VND|KRW|TWD|CNY|ARS|CLP|COP|UAH|NGN|KES|EGP|ISK';
const KP_SIGN = { '€': 'EUR', '£': 'GBP', US$: 'USD', CA$: 'CAD', C$: 'CAD', AU$: 'AUD', A$: 'AUD', NZ$: 'NZD', S$: 'SGD', HK$: 'HKD', R$: 'BRL', MX$: 'MXN', '₹': 'INR' };
const KP_DOLLAR = { CA: 'CAD', AU: 'AUD', NZ: 'NZD', SG: 'SGD', HK: 'HKD', US: 'USD', CL: 'CLP', MX: 'MXN', AR: 'ARS', CO: 'COP', TW: 'TWD' }, KP_EURO = new Set('AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK BG'.split(' '));
const KP_LAND_MONEY = { GB: 'GBP', US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD', SG: 'SGD', HK: 'HKD', IN: 'INR', JP: 'JPY', PL: 'PLN', SE: 'SEK', DK: 'DKK', NO: 'NOK', CH: 'CHF', CZ: 'CZK', HU: 'HUF', RO: 'RON', IL: 'ILS', AE: 'AED', ZA: 'ZAR', BR: 'BRL', MX: 'MXN' };
const KP_CUR = `(?:(?:US|CA|C|AU|A|NZ|S|HK|R|MX)\\$|[€£$₹]|\\b(?:${KP_CODES})\\b)`, KP_NUM = "\\d{1,3}(?:[.,'’\\u00a0\\u202f ]\\d{3})+(?:[.,]\\d{1,2})?(?![\\d])|\\d+(?:[.,]\\d{1,2})?(?![\\d])", KP_K = '(?:\\s?([kKmM])(?![\\p{L}\\d]))?';
// "€35,000 - €45,000 EUR", "EUR 35 to 45k", "£14.50 per hour", and with the currency behind: "35.000 – 45.000 €".
const KP_TO = '\\s*(?:-|–|—|\\bto\\b|\\band\\b|\\bbis\\b|\\bà\\b)\\s*';
const KP_FIRST = `(${KP_CUR})\\s?\\$?\\s?(${KP_NUM})${KP_K}(?:\\s?(${KP_CODES})\\b)?(?:${KP_TO}(?:${KP_CUR})?\\s?\\$?\\s?(${KP_NUM})${KP_K}(?:\\s?(${KP_CODES})\\b)?)?`;
const KP_LAST = `(${KP_NUM})${KP_K}(?:${KP_TO}(${KP_NUM})${KP_K})?\\s?(€|£|(?:${KP_CODES})\\b)`;
const kpFirst = () => new RegExp(KP_FIRST, 'gu'), kpLast = () => new RegExp(KP_LAST, 'gu');
// What a sum can be for, each with its words: behind "per", "a" or "/", the same in other languages, and words of their own. "Perm" is no "per m".
const KP_PER = [['hour', 'hours?|hrs?|h', 'stunde|std|uur|heure|hora|ora|timme', String.raw`\bhourly\b|\bp\.?\s?\/?h\.?(?:r)?\b`], ['day', 'days?|d', 'tag|dag|jour|d[ií]a|giorno', String.raw`\bdaily\b|\bday rate\b|\bp\.?d\.?\b`],
  ['week', 'week|wk|w', 'woche|semaine|semana|settimana|vecka', String.raw`(?<!\bbi[- ]?)\bweekly\b|\bp\.?w\.?\b`], ['month', 'month|mth|mo|m', 'monat|maand|mois|mese|m[eê]s|m[aå]nad|m[aå]ned', String.raw`\bmonthly\b|\bp\.?c?\.?m\.?\b|\bmensil|\bmonatlich`],
  ['year', 'year|yr|y|annum', 'jahr|jaar|an|a[nñ]o|anno|[aå]r', String.raw`\bannual(?:ly|ised|ized)?\b|\byearly\b|\bp\.?\s?a\.?\b|\banno\b`]]
  .map(([per, said, other, words]) => [per, new RegExp(String.raw`(?:\bper(?:\s|(?=\p{L}{3}))(?:(?:calendar|working|full)\s)?|\ban?\s(?=\p{L}{2})|\/\s?)(?:${said})\b|(?:\b(?:per|pro|par|por|al)\s|\/\s?)(?:${other})\b|${words}`, 'giu')]);
// What a sum near these words is. A budget, a bonus or a company's own money is no pay.
const KP_PAY = /\b(?:salar(?:y|ies)|compensation|pay|paid|wages?|remuneration|ote|on[- ]target|earn(?:ings|s)?|rate|base|gross|package|gehalt|vergütung|salaire|stipend[io]*|retribuzione|ral)\b/i;
const KP_NO = /\b(?:bonus(?:es)?|sign(?:ing)?[- ]on|referral|budgets?|allowance|raised|funding|funded|valuation|valued|revenue|arr|mrr|gmv|aum|turnover|donat\w*|match(?:ing|ed)?|learning|training|equipment|home[- ]office|vouchers?|expenses|reimburs\w*|stipend for|portfolio|assets|contracts?|deals?|quota|pipeline|accounts?|acv|tcv|transactions?|spend|savings?|customers?|clients?|companies|invest\w*|series [a-f]|per (?:employee|person|seat|user|click|lead)|insurance|cover|pension|commission(?:s)? of|up front|exceed|(?:top|high) performers?|deposit|relocation|wellness|wellbeing|gym|meal|lunch|childcare|tuition|fines?|prize|awards?|equity|stock|shares?|rsus?)\b/i;
const kpNumber = (text, k) => {
  if (!text) return null;
  const bare = text.replace(/['’\u00a0\u202f ]/g, ''), cents = /[.,](\d{1,2})$/.exec(bare), whole = (cents ? bare.slice(0, -cents[0].length) : bare).replace(/[.,]/g, '');
  return Number(whole + (cents ? '.' + cents[1] : '')) * (/k/i.test(k || '') ? 1000 : /m/i.test(k || '') ? 1e6 : 1);
};
// Sums that can be what a person earns, in the currencies most lists have. Others are only compared with each other.
const KP_LEAST = { hour: 1, day: 20, week: 100, month: 300, year: 5000 }, KP_MOST = { hour: 700, day: 4000, week: 20000, month: 80000, year: 2500000 }, KP_YEAR = { EUR: 500000, GBP: 500000, CHF: 600000 }, KP_BIG = new Set('INR JPY HUF CZK SEK DKK NOK RON ILS AED SAR ZAR MXN TRY THB MYR IDR PHP VND KRW TWD ARS CLP COP UAH NGN KES EGP ISK PLN'.split(' '));
// How long somebody works ("39 hours per week", "4 day week") and when the money comes ("paid monthly"): neither is what the sum is for.
const KP_WORK = /(?:\b(?:\d+(?:[.,]\d+)?|one|two|three|four|five|six)[\s-]*(?:hours?|hrs?|h|days?|shifts?|nights?)|\b(?:hours|hrs|days|shifts|nights))\b(?:\s+\p{L}+){0,2}?[\s,-]*(?:(?:per|an?|each|every|p\.?)\s?|\/\s?)?(?:(?:working|calendar)\s)?(?:day|week|wk|w|month|year|annum|daily|weekly|monthly|annual)\b/giu;
const KP_PAID = /\b(?:paid|payable|payments?|payroll)\s+(?:out\s+)?(?:(?:on|in)\s+an?\s+|once\s+an?\s+|each\s+|every\s+)?(day|dai|week|month)(?:ly)?\b|(?<!\bbi[- ]?)\b(dai|week|month)ly\s+pay(?:ments?|roll|days?|s)?\b/gi;
const KP_COMES = { day: [50, 1000], week: [100, 5000], month: [300, 9999] }; // a sum of this size next to "paid weekly" is one for a week after all
const KP_PIECE = /^\W{0,3}(?:(?:gross|net|euros?)\s+)?(?:bi[- ]?weekly\b|fortnightly\b|per\s+(?=[\p{L}\d])|\/\s?(?=\p{L})(?!doe\b|neg|dep|plus\b|gross|net\b|bonus|commission|ote\b))/iu, KP_SUM = new RegExp(`${KP_CUR}\\s?\\$?\\s?\\d|\\d\\s?(?:€|£|(?:${KP_CODES})\\b)`, 'u');
const kpNear = (words, last) => KP_PER.flatMap(([per, said]) => [...words.matchAll(said)].map((hit) => [per, hit.index])).sort((a, b) => (last ? b[1] - a[1] : a[1] - b[1]))[0] || ['', -1];
// What a sum is for, from the words behind it and in front of it: [per, paid]. The nearest behind counts, else the nearest in front, and none that belongs to
// another sum: "€45,000 (€3,750 per month)". per is '?' for "per shift" and "/visit", which is no period we have. paid: when the money comes, if that is all there is.
function kpPer(behind, before, sum) {
  let paid = '';
  const bare = (words) => words.replace(KP_WORK, ' ').replace(KP_PAID, (all, one, two) => { paid ||= (one || two).toLowerCase().replace('dai', 'day'); return ' '; });
  const first = kpFirst().exec(behind), next = first || kpLast().exec(behind), other = next && kpRead(next, !first), size = other && (other.low || other.high), after = size && Math.max(size, sum) >= Math.min(size, sum) * 4 ? behind.slice(0, other.start) : behind;
  const [per, at] = kpNear(bare(after), false), piece = KP_PIECE.exec(after);
  if (piece && !(per && at <= piece[0].length)) return ['?', ''];
  if (per) return [per, ''];
  const parts = before.split(KP_SUM), front = parts.length > 1 ? parts.at(-1).replace(/^[\d.,'’\s]*[km]?\b\W{0,3}(?:(?:gross|net)\s+)?(?:(?:per|an?|p\.?)\s?|\/\s?)?(?:calendar\s)?\p{L}+\.?/iu, '') : before;
  return [kpNear(bare(front), true)[0], paid];
}
// open: 'low' for "from 30,000" and "30,000+", 'high' for "up to 45,000". guess: the employer entered it as the pay, so it is one.
function kpSum({ low, high, open }, money, [per, paid], guess) {
  if (high && !low) open = 'high';
  if (high && low && high < low) [low, high] = [high, low];
  high ||= low;
  low ||= high;
  if (!(low > 0) || per === '?') return null;
  if (!per && paid && (KP_BIG.has(money) || (low >= KP_COMES[paid][0] && high <= KP_COMES[paid][1]))) per = paid;
  per ||= high >= 10000 ? 'year' : !guess ? '' : high <= 150 ? 'hour' : low >= 1000 ? 'month' : '';
  if (!per || high > low * (guess ? 15 : 6)) return null;
  if (!KP_BIG.has(money) && (low < KP_LEAST[per] || high > (per === 'year' && KP_YEAR[money] || KP_MOST[per]))) return null;
  const round = (sum) => Math.round(sum * 100) / 100, one = high === low;
  return { low: one && open === 'high' ? null : round(low), high: one && open === 'low' ? null : round(high), money, per };
}
const KP_UP = /\b(?:up to|to a max(?:imum)? of|max(?:imum|\.)?|bis zu|jusqu['’]à)\s*(?:[\p{L}]+\s){0,1}$/iu, KP_FROM = /\b(?:from|starting (?:at|from|salary(?: of)?)|starts? (?:at|from)|minimum(?: of)?|min\.?|at least|ab)\s*(?:[\p{L}]+\s){0,1}$/iu;
const kpOpen = (before, after) => (KP_UP.test(before) ? 'high' : KP_FROM.test(before) || /^\s?\+(?!\s?(?:bonus|commission|benefits|equity|super|\p{L}))/iu.test(after) ? 'low' : '');
// One find of a pattern as numbers. "€35-45k": the k is for both.
function kpRead(found, last) {
  const [sign, a, ak, b, bk, code] = last ? [found[5], found[1], found[2], found[3], found[4], ''] : [found[1], found[2], found[3], found[5], found[6], found[7] || found[4]];
  const low = kpNumber(a, ak || (bk && Number(a.replace(',', '.')) < 1000 ? bk : '')), high = kpNumber(b, bk || (b && ak && Number(b.replace(',', '.')) < 1000 ? ak : '')), start = found.index, end = start + found[0].length;
  return { sign: code || sign, low, high, start, end, open: b ? '' : kpOpen(found.input.slice(Math.max(0, start - 40), start), found.input.slice(end, end + 16)) };
}
// "$" is the dollar or peso of the country when the job is in one country, else the dollar of the USA. $12 an hour in Mexico are no pesos either.
const KP_WEAK = { HKD: 30, TWD: 60, MXN: 30, ARS: 1000, CLP: 1500, COP: 3000 };
function kpMoney({ sign, low, high }, lands) {
  if (sign !== '$') return KP_SIGN[sign] || sign;
  const own = lands.length === 1 && KP_DOLLAR[lands[0]];
  return own && (low || high) >= (KP_WEAK[own] || 0) ? own : 'USD';
}
const KP_PLAIN = /^(?:[^\p{L}]|\b(?:salary|pay|wage|from|up|to|ote|basic|base|circa|c|ca|approx|approximately|gross|net|hourly|daily|weekly|monthly|annual|annually|yearly|rate|range|package|starting|at|of|is|between|max|min)\b)*$/iu; // "Grade 4 to 7" is no pay
function kpPay(said, text = '', country = '') {
  const lands = String(country || '').split(' ').filter(Boolean), own = String(said ?? '').slice(0, 300);
  if (/\d/.test(own)) {
    const per = (one) => kpPer(own.slice(one.end), own.slice(0, one.start), one.high || one.low), hit = kpFirst().exec(own), late = !hit && kpLast().exec(own), one = hit ? kpRead(hit, false) : late ? kpRead(late, true) : null;
    // "38,850-€55,125": only the second sum has the sign.
    const lead = hit && !one.high && new RegExp(`(${KP_NUM})${KP_K}\\s*(?:-|–|—|to)\\s*$`, 'u').exec(own.slice(0, one.start));
    if (lead) Object.assign(one, { low: kpNumber(lead[1], lead[2]), high: one.low, open: '' });
    if (one) { const sum = kpSum(one, kpMoney(one, lands), per(one), true); if (sum) return sum; }
    // "14.15" or "55,000-75,000": the money of the country, when there is one.
    const plain = !one && new RegExp(`^\\D{0,20}?(${KP_NUM})${KP_K}(?:${KP_TO}(${KP_NUM})${KP_K})?`, 'u').exec(own), money = [...new Set(lands.map((land) => (KP_EURO.has(land) ? 'EUR' : KP_LAND_MONEY[land])).filter(Boolean))];
    if (plain && money.length === 1 && KP_PLAIN.test(plain[0].slice(0, plain[0].indexOf(plain[1])))) {
      const from = plain[0].indexOf(plain[1]), bare = kpRead(Object.assign([plain[0].slice(from), plain[1], plain[2], plain[3], plain[4], ''], { index: plain.index + from, input: own }), true);
      return kpSum(bare, money[0], per(bare), true);
    }
    if (one) return null;
  }
  if (!text) return null;
  const finds = [];
  for (const [make, last] of [[kpFirst, false], [kpLast, true]]) {
    if (last && (finds.length || !/\d\s?(?:€|£|[A-Z]{3}\b)/.test(text))) break;
    const pattern = make();
    for (let hit, n = 0; n < 40 && (hit = pattern.exec(text)); n++) {
      const one = kpRead(hit, last), before = text.slice(Math.max(0, one.start - 110), one.start), after = text.slice(one.end, one.end + 45), line = before.slice(before.lastIndexOf('\n') + 1), rest = after.split('\n')[0];
      const near = line.slice(-70) + ' | ' + rest, per = kpPer(rest.slice(0, 28), line.slice(-60), one.high || one.low), pay = KP_PAY.test(before) || KP_PAY.test(rest), range = Boolean(one.high) && one.high > one.low;
      if (KP_NO.test(near.replace(/\b(?:base|basic|plus|and|excluding|\+)\s+(?:bonus|commission|equity)\b/gi, ' ')) && !(range && /\b(?:salary|compensation|base pay|pay range|ote|wage)\b/i.test(line.slice(-70)))) continue;
      if (/^\s?(?:m\b|bn\b|b\b|million|billion|mn\b|tn\b)/i.test(after) || (!pay && !(range && one.low >= 15000)) || (!range && !per.some(Boolean) && one.low < 10000)) continue;
      const sum = kpSum(one, kpMoney(one, lands), per, false);
      if (sum) finds.push(sum);
    }
  }
  // Several, one for each region: the one in the money of the job's own country, else the first. A range before a single sum.
  const home = lands.map((land) => (KP_EURO.has(land) ? 'EUR' : KP_LAND_MONEY[land])).filter(Boolean), at = (one) => (home.includes(one.money) ? 2 : 0) + (one.low && one.high > one.low ? 1 : 0);
  return finds.sort((a, b) => at(b) - at(a))[0] || null;
}
// The columns of a row (payLow, payHigh, payMoney, payPer) in words. pay: what the employer wrote, where no sum could be read from it.
const kpForms = new Map();
const KP_A = { hour: 'an hour', day: 'a day', week: 'a week', month: 'a month', year: 'a year' };
function kpPayWords({ payLow: low, payHigh: high, payMoney: money, payPer: per, pay = null }) {
  if (!money || (low == null && high == null)) return pay || null;
  const sum = (n) => {
    const key = money + (n % 1 ? 2 : 0);
    if (!kpForms.has(key)) kpForms.set(key, new Intl.NumberFormat('en-IE', { style: 'currency', currency: money, minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })); // making one costs far more than using it
    return kpForms.get(key).format(n);
  };
  return (low == null ? 'up to ' + sum(high) : high == null ? 'from ' + sum(low) : low === high ? sum(low) : sum(low) + ' to ' + sum(high)) + ' ' + KP_A[per];
}
