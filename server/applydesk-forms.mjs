// ApplyJet forms, declines and results (audit items 45 and 56).
//   Form questions (45): the cloud browser lists the questions on an employer's form (dropdowns, lists that open on a click, radio buttons,
//   Yes and No buttons, check boxes, text, numbers, days), applydeskFormPlan answers each one from the customer's saved details and from what
//   people of the team answered, and the browser sets those answers. A required question that none of them answers is never guessed: the
//   session pauses and the question is asked in Operations (form-questions.mjs). A box that gives consent is ticked only when a person said so
//   for this very form. A number of somebody's papers (PPS, passport) is neither asked nor kept: the box stays empty, and a form that insists
//   on it is for a person. FORM_RULES says which saved detail answers which question; server/practice-forms has forms to try a new rule on.
//   Multi-step forms: the browser presses Next or Continue only (never Submit) and answers the next page the same way.
//   Typed answers (56): what the browser put in each field is saved in applydesk_form_entries for the audit trail. Never a password,
//   a code or anything from a secret field (the browser never fills those, and applydeskFormEntries drops any that look like one).
//   Declines (56): the team's reason for declining a role is kept on the match (decline_reason) and goes to the cloud run, which ranks
//   similar roles lower (apply-desk fit.py declined_penalty).
//   Results (56): GET /api/staff/apply-queue/results -> { since, days, bySource, bySystem, declineReasons } since RESULTS_DAYS ago.

// Decline reasons the team picks from, with the words the staff page shows.
const APPLYDESK_DECLINE_REASONS = { level: 'Wrong level', field: 'Wrong kind of role', location: 'Wrong place', employer: 'Not this employer',
  pay: 'Pay too low', permission: 'Right-to-work wording', language: 'Needs another language', other: 'Other' };

// ---------- Form questions: rules ----------
// Order matters: a sponsorship question also says "to work", so it is read before the right-to-work rule.
const FORM_YES = /^\s*(?:yes|y|true|i am|i do|i have|i will)\b/i;
const FORM_NO = /^\s*(?:no|n|false|i am not|i'?m not|i do not|i don'?t|i have not|i haven'?t|i will not|i won'?t)\b/i;
const FORM_DECLINE = /prefer not|decline to|do not wish|don'?t wish|not to (?:say|disclose|answer|self-identify)|rather not|choose not|not disclosed|i don'?t want to answer/i;
const FORM_CONSENT = new RegExp(['privacy|consent|i agree|agree to|terms|gdpr|data protection|acknowledge|i confirm|confirm that|i certify|accurate and complete|true and complete',
  String.raw`\bi (?:hereby )?(?:accept|understand|authori[sz]e|allow|permit|declare|have read|give (?:my |you )?permission)\b`,
  String.raw`\b(?:stor|process|retain|keep|hold|shar)(?:e|es|ing)? (?:my|your) (?:personal )?(?:data|details|information|cv|r[eé]sum[eé]|application|profile)\b`].join('|'), 'i');
const FORM_DIVERSITY = /\bgender\b|\bsex\b|pronoun|ethnic|\brace\b|racial|disabilit|veteran|sexual orientation|transgender|religio|belief/i;
// Numbers of a person's papers, their bank and their birthday. No application needs them (Akshay, 28 Dec 2026: "pps number is not taken"): they are
// never asked, never kept and never typed by software. An optional box stays empty.
const FORM_PRIVATE = /social security|\bssn\b|\bpps\b|\bppsn\b|passport (?:no|num)|national insurance|\bnino\b|\biban\b|sort code|bank (?:account|details)|(?:credit|debit) card|date of birth|birth ?da(?:te|y)|\bdob\b/i;
// About this employer or this role alone, so the answer is never used on another form.
const FORM_OWN = /\bwhy\b|\bthis (?:role|position|job|company|team|opportunity|vacancy)\b|\bour\b|\bus\b|\bwe\b|worked (?:for|at|with)|previously (?:employed|applied|worked|interviewed)|(?:employed|interviewed) (?:by|at|with)|relative|family member|\breferr|conflict of interest|non.?compete|cover letter|motivat|interest(?:s|ed)? you/i;
const FORM_RIGHT = /(?:authori[sz]ed|eligible|entitled|permitted|allowed|legally able|right|permission) to (?:live and )?(?:legally )?work|work authori[sz]ation|right to work|legally work/i;
// The countries a question names, with the code of their phones. EU stands for itself: a permission for one country is not one for all of it.
const FORM_COUNTRIES = [['Ireland', /(?<!northern )\bireland\b|\bROI\b/i, '353'], ['United Kingdom', /\bunited kingdom\b|\bUK\b|\bgreat britain\b|\bengland\b|\bscotland\b|\bwales\b|\bnorthern ireland\b/i, '44'],
  ['United States', /\b[Uu]nited [Ss]tates\b|\bUSA\b|\bU\.S\.|\bUS\b/, '1'], ['Canada', /\bcanada\b/i, '1'], ['EU', /\bEU\b|\bEEA\b|\beuropean (?:union|economic area)\b/i, null], ['Australia', /\baustralia\b/i, '61'],
  ['New Zealand', /\bnew zealand\b/i, '64'], ['Germany', /\bgermany\b/i, '49'], ['France', /\bfrance\b/i, '33'], ['Spain', /\bspain\b/i, '34'], ['Italy', /\bitaly\b/i, '39'], ['Netherlands', /\bnetherlands\b/i, '31'],
  ['Belgium', /\bbelgium\b/i, '32'], ['Switzerland', /\bswitzerland\b/i, '41'], ['Austria', /\baustria\b/i, '43'], ['Portugal', /\bportugal\b/i, '351'], ['Poland', /\bpoland\b/i, '48'], ['Denmark', /\bdenmark\b/i, '45'],
  ['Sweden', /\bsweden\b/i, '46'], ['Norway', /\bnorway\b/i, '47'], ['Finland', /\bfinland\b/i, '358'], ['Luxembourg', /\bluxembourg\b/i, '352'], ['India', /\bindia\b/i, '91'], ['Singapore', /\bsingapore\b/i, '65'],
  ['United Arab Emirates', /\bunited arab emirates\b|\bUAE\b/i, '971']];
// Every other country of the world (dist/countries.js) by the names that forms and their lists use, the first one being the name we show and remember. Without a line here: its name alone.
const FORM_ALSO = 'TR Turkey,Turkiye|CZ Czechia,Czech Republic|MK North Macedonia,Macedonia|HK Hong Kong|MO Macau,Macao|MM Myanmar,Burma|CD Democratic Republic of the Congo,Congo the Democratic Republic of the,Congo Kinshasa,DR Congo,DRC|CG Republic of the Congo,Congo Brazzaville|'
  + 'CI Ivory Coast,Cote d’Ivoire|PS Palestine,Palestinian Territory,Palestinian Territories,State of Palestine|VN Vietnam,Viet Nam|KR South Korea,Republic of Korea,Korea Republic of,Korea South|LA Laos,Lao People’s Democratic Republic|TL Timor Leste,East Timor|VA Vatican City,Holy See|'
  + 'BA Bosnia and Herzegovina,Bosnia Herzegovina|TT Trinidad and Tobago,Trinidad Tobago|BN Brunei|TW Taiwan|SM San Marino|FO Faroe Islands';
// Names that are something else as well: a state or a town of the USA, a first name.
const FORM_NOT = { GE: /[^\s,;/(]\s*,\s*georgia|georgia\s*,?\s*(?:usa?|united states)/i, MX: /new mexico/i, JE: /new jersey/i, PA: /panama city\s*,\s*(?:fl|florida)/i, LB: /lebanon\s*,\s*(?:pa|nh|tn|oh)\b/i, KR: /democratic people/i };
let formLands = null;
function formLandsRead() {
  const also = new Map(FORM_ALSO.split('|').map((line) => [line.slice(0, 2), line.slice(3).split(',')])), own = new Map(FORM_COUNTRIES.map((one) => [one[0], one])), names = new Map(), codes = new Map();
  for (const [code, { dial }] of LAND) {
    const [name, ...rest] = also.get(code) || [landName(code)];
    codes.set(code, { name, dial });
    if (!own.has(name)) for (const each of [name, ...rest]) names.set(formWordsOnly(formPlain(each)), { name, code });
  }
  formLands = { codes, names, code: new Map([...codes].map(([code, { name }]) => [name, code])), words: new RegExp('(?:^| )(' + [...names.keys()].sort((a, b) => b.length - a.length).join('|') + ')(?= |$)', 'g') };
  return formLands;
}
const formPlain = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '');
const formNameOf = (code) => (formLands || formLandsRead()).codes.get(code)?.name || '';
const formCodeOf = (name) => (formLands || formLandsRead()).code.get(name) || '';
function formCountries(text) {
  const said = String(text || ''), { names, words } = formLands || formLandsRead(), found = FORM_COUNTRIES.filter(([, pattern]) => pattern.test(said)).map(([name]) => name);
  for (const [, word] of formWordsOnly(formPlain(said)).matchAll(words)) { const { name, code } = names.get(word); if (!found.includes(name) && !FORM_NOT[code]?.test(said)) found.push(name); }
  return found;
}
// Other words forms use for the same answer. Only words that mean exactly this: "four weeks" is not "one month".
const FORM_SAME = new Map([['Immediate', ['Immediately', 'Immediately available', 'Available immediately', 'No notice period', 'No notice', 'None']], ['1 week', ['One week', '7 days']], ['2 weeks', ['Two weeks', '14 days', 'Fortnight']],
  ['1 month', ['One month', '30 days']], ['2 months', ['Two months', '60 days']], ['3 months', ['Three months', '90 days']],
  ['Secondary school', ['Secondary', 'Secondary education', 'High school', 'Leaving Certificate', 'Leaving Cert']], ['Certificate or diploma', ['Certificate / diploma', 'Certificate/diploma', 'Diploma or certificate']],
  ['Bachelor\'s degree', ['Bachelor\'s', 'Bachelors degree', 'Bachelors', 'Bachelor degree', 'Bachelor', 'Undergraduate degree']], ['Master\'s degree', ['Master\'s', 'Masters degree', 'Masters', 'Master degree', 'Master']],
  ['PhD', ['Doctorate', 'Doctoral degree', 'Doctor of Philosophy', 'Ph.D.']],
  ['EU, EEA or UK citizen', ['EU/EEA/UK citizen', 'EU / EEA / UK citizen', 'EU, EEA, UK citizen', 'EU/EEA/UK national']], ['Critical Skills Employment Permit', ['Critical Skills Permit', 'Critical Skills']],
  ['General Employment Permit', ['General Work Permit', 'General Permit']]]);
// How a form words the level of a language, the closest first.
const FORM_LEVELS = { native: ['Native', 'Mother tongue', 'First language', 'Native or bilingual'], C2: ['C2', 'Proficient', 'Fluent'], C1: ['C1', 'Advanced', 'Fluent'], B2: ['B2', 'Upper intermediate', 'Upper-intermediate'],
  B1: ['B1', 'Intermediate'], A2: ['A2', 'Elementary', 'Basic'], A1: ['A1', 'Beginner', 'Basic'] };
const FORM_LANGUAGE = /\b(english|irish|french|german|spanish|italian|portuguese|dutch|polish|romanian|russian|ukrainian|arabic|hindi|urdu|punjabi|bengali|tamil|telugu|kannada|malayalam|marathi|gujarati|mandarin|chinese|japanese|korean|turkish|swedish|danish|norwegian|finnish|czech|hungarian|greek|croatian|lithuanian|latvian)\b/i;
const FORM_DEGREES = ['Secondary school', 'Certificate or diploma', 'Bachelor\'s degree', 'Master\'s degree', 'PhD'];
const formClean = (text) => String(text ?? '').replace(/\s+/g, ' ').replace(/^\s*[*✱]\s*/, '').replace(/\s*[*✱]\s*$/, '').replace(/\s*\(required\)\s*$/i, '').trim();
const formFold = (text) => formClean(text).toLowerCase().replace(/[’‘`´]/g, "'").replace(/[–—−]/g, '-');
const formWordsOnly = (text) => formFold(text).replace(/'/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const formToday = () => new Date().toISOString().slice(0, 10);
const formComing = (date) => (/^\d{4}-\d{2}-\d{2}$/.test(date || '') && date >= formToday() ? date : null);

// People write "Dublin, Cork" and mean the ones in Ireland. Not when a country overseas or a state of the US stands beside it.
const FORM_IRISH_TOWN = /(?<!\p{L})(?:dublin|d[uú]n laoghaire|cork|galway|limerick|waterford|kilkenny|sligo|athlone|dundalk|drogheda|wexford|wicklow|tralee|killarney|letterkenny|kildare|naas|maynooth|carlow|ennis|mullingar|tullamore|portlaoise|swords|bray|navan|donegal|kerry|mayo|westmeath|meath|louth|laois|offaly|longford|leitrim|roscommon|cavan|monaghan|tipperary|castlebar|shannon)(?!\p{L})/iu;
const FORM_US_STATE = /\b(?:ohio|california|georgia|texas|virginia|pennsylvania|michigan|new hampshire|new york|massachusetts|connecticut|maryland|ontario|OH|CA|GA|TX|VA|PA|MI|NH|NY|MA|CT|MD|ON)\b/;
const formIrishTown = (text) => FORM_IRISH_TOWN.test(String(text || '')) && !formCountries(text).some((name) => ['United States', 'Canada', 'Australia', 'New Zealand'].includes(name)) && !FORM_US_STATE.test(String(text).replace(/\b[a-z]{3,}\b/gi, (word) => word.toLowerCase()));
// A number as a form takes it: "00353" is "+353", and nobody dials the (0) after the code of a country.
const formPhone = (text) => String(text ?? '').trim().replace(/^00(?=[1-9])/, '+').replace(/^(\+\d{1,3})\s*\(0\)\s*/, '$1 ') || null;
// The same with the code of its country. A mobile number as people in Ireland write it ("085 ...") has none: it counts as Irish only for somebody in a town of Ireland.
function formPhoneWhole({ phone, city }) {
  const digits = String(phone || '').replace(/[^\d+]/g, '').replace(/^00/, '+');
  return /^08[35679]\d{7}$/.test(digits) && formIrishTown(city) ? '+353' + digits.slice(1) : digits;
}
// Where the customer may work, as far as their saved answers name a country. Who was asked since 31 December 2026 has said it (lands). For everybody before: their locations, else
// their Irish permission, else their phone.
function formHome(bank) {
  if (bank.lands) return Object.keys(bank.lands).map(formNameOf);
  const named = formCountries(bank.places);
  if (!named.includes('Ireland') && formIrishTown(bank.places)) named.push('Ireland');
  if (named.length) return named;
  if (/^Stamp |Employment Permit$/.test(bank.visa || '')) return ['Ireland'];
  const phone = formPhoneWhole(bank);
  return FORM_COUNTRIES.filter(([, , code]) => code && phone.startsWith('+' + code)).map(([name]) => name);
}
// The country a question is about: the one it names, else that of the job. What somebody may do in Ireland says nothing about Germany, so the saved answers of that country count
// and no other (formHere). away: its name when it is not the customer's first country. A person's answer is remembered under that name, for that country alone.
function formAway(bank, words) {
  const first = bank.lands ? [formNameOf(bank.main)] : formHome(bank), named = formCountries(words), about = named.length ? named : bank.land && first.length ? [formNameOf(bank.land)] : [];
  return about.find((name) => !first.includes(name)) || '';
}
// unsure: the job does not say where it is, and the customer said different things for their countries. Nobody can know which one counts, so a person says it for this form alone.
function formHere(bank, words) {
  const away = formAway(bank, words);
  // "Any of these: the United States, Canada, Ireland": one answer for all of them belongs to this form, not to one of the countries.
  if (away && formCountries(words).length > 1) return { away, mark: '', unsure: true };
  if (away) return { away, mark: ':' + away, ...(bank.lands?.[formCodeOf(away)] || {}) };
  const { land, lands } = bank;
  if (!lands || land || Object.keys(lands).length < 2 || formCountries(words).length) return { away, mark: '', ...(lands?.[bank.main] || bank) };
  const all = Object.values(lands), same = Object.fromEntries(Object.keys(all[0]).map((key) => [key, all.every((one) => one[key] === all[0][key]) ? all[0][key] : null]));
  return { away, mark: '', ...same, unsure: true };
}
const formOwn = (here, key) => (here.unsure ? { key: null, own: true } : { key: key + here.mark }); // under which name a person's answer is remembered
// The country the customer lives in: written beside their city, else an Irish phone together with an Irish permission or a town in Ireland. Never from where they want to work.
function formLives(bank) {
  if (bank.lives) return formNameOf(bank.lives);
  const named = formCountries(bank.city).filter((name) => name !== 'EU')[0];
  if (named || !bank.city) return named;
  return formPhoneWhole(bank).startsWith('+353') && (formIrishTown(bank.city) || formHome({ visa: bank.visa })[0] === 'Ireland') ? 'Ireland' : undefined;
}
const formYesNo = (value) => ({ yes: true, no: false }[value]);
const formSubject = (bank, words) => { const found = FORM_LANGUAGE.exec(words)?.[1].toLowerCase(); return found && { name: found, level: (bank.languages || []).find((entry) => String(entry?.language).trim().toLowerCase() === found)?.level }; };

// Each rule: its name, the words of the question, and what the saved answers say to it. An answer has one of yesNo, text (any: the same in
// other words), date, amount, year, place, country, dial, heard, decline. Nothing in it: the saved answers do not say it, and a person is asked.
// key: the name the person's answer is remembered under, when it is not that of the rule; null: under the words of the question.
const FORM_RULES = [
  ['dial', /country (?:calling |phone |dial(?:l?ing)? )?code|phone (?:country|code)|dial(?:l?ing)? code|calling code/i, (b) => ({ dial: formPhoneWhole(b), from: formLives(b) })],
  // Said by a person when the full name can be read in more than one way (applydeskFormNames), once for all forms, whatever a form calls the box.
  ['first-name', /^(?:your |legal )?(?:(?:first|given)[ -]?names?|forenames?)(?: ?\(s\))?$/i, () => ({})],
  ['last-name', /^(?:your |legal )?(?:(?:last|family)[ -]?names?|surnames?)(?: ?\(s\))?$/i, () => ({})],
  ['visa-until', /(?:visa|permit|permission|stamp|\birp\b|leave to remain|work authori[sz]ation)\b.{0,60}(?:expir|valid until|end date|run out)|expir\w*(?: date)? (?:of|on) (?:your |the )?(?:current )?(?:visa|permit|permission|stamp|irp)/i, (b, words) => { const here = formHere(b, words); return { ...formOwn(here, 'visa-until'), date: formComing(here.visaUntil) }; }],
  ['sponsorship', /sponsor/i, (b, words) => {
    const here = formHere(b, words), needs = { needs: true, no: false }[here.sponsorship], right = FORM_RIGHT.test(words);
    // "Can you work here without sponsorship?" turns the answer round.
    const without = /without (?:[\w'-]+ ){0,6}sponsor|\bi (?:do|will|would) not (?:[\w'-]+ ){0,4}(?:require|need) (?:[\w'-]+ ){0,6}sponsor/i.test(words);
    const mine = formOwn(here, 'sponsorship' + (without ? '-none' : ''));
    if (!without && (/\bor (?:do|will|would) you\b/i.test(words) || (right && !/requir|need/i.test(words)))) return { key: null };
    if (needs === undefined) return mine;
    if (!without) return { ...mine, yesNo: needs };
    return { ...mine, yesNo: needs ? false : right && here.authorised !== 'yes' ? undefined : true };
  }],
  ['right-to-work', FORM_RIGHT, (b, words) => {
    if (/restrict|limit|condition|which|what (?:type|kind|visa|permit)|how long|basis/i.test(words)) return { key: null };
    const here = formHere(b, words);
    return { ...formOwn(here, 'right-to-work'), yesNo: formYesNo(here.authorised) };
  }],
  ['relocate', /relocat/i, (b, words) => (/assist|support|package|help|cost|budget/i.test(words) || (/\bor\b/i.test(words) && b.relocate !== 'yes') ? { key: null } : { yesNo: formYesNo(b.relocate) })],
  // A licence is not a clean one, nor a car.
  ['driving-licence', /driv(?:ing|er'?s)?\s*licen[cs]e/i, (b, words) => (b.drivingLicence === 'yes' && /\bcar\b|vehicle|clean|\bhgv\b|categor|class/i.test(words) ? { key: null } : { yesNo: formYesNo(b.drivingLicence) })],
  ['start-date', /when (?:can|could|would|are) you (?:be )?(?:able to |available to )?(?:start|join|available)|availab(?:le|ility) (?:to start|from|date)|earliest (?:possible )?(?:start|joining|date)|date (?:you are |you're )?available|notice period and start/i,
    (b) => ({ date: formComing(b.start), text: b.notice })],
  ['notice-period', /notice period|how much notice|(?:weeks|months) of notice|notice (?:do|must|are) you/i, (b) => ({ text: b.notice })],
  ['education-held', /(?:do you|have you|are you)\b.{0,40}\b(?:bachelor|master|ph\.?d|doctorate|degree)/i, (b, words) => {
    const asked = /ph\.?d|doctorate/i.test(words) ? 4 : /master/i.test(words) ? 3 : 2, has = FORM_DEGREES.indexOf(b.education ?? '');
    return /degree in\b|\bin (?:a |an )?(?:relevant|related|computer|business|engineering|finance|account|law|market|data|science)|honours|2[.:]1|first.class/i.test(words) || has < 0 ? { key: null } : { yesNo: has >= asked };
  }],
  ['education-level', /highest (?:level of )?(?:education|qualification|degree)|education level|level of (?:education|qualification)|(?:degree|qualification) (?:level|type)|^degree$/i, (b) => ({ text: b.education })],
  ['school', /^(?:school|university|college|institution)(?: name)?$|name of (?:your )?(?:school|university|college|institution)|which (?:school|university|college)|(?:college|school) or university|university or (?:college|school)/i, (b) => ({ text: b.school })],
  ['study-subject', /field of study|area of study|course of study|^(?:discipline|major|subject)$|(?:degree|study) subject|what did you study/i, (b) => ({ text: b.subject })],
  ['study-year', /graduat\w* year|year of graduation|year (?:you )?(?:graduated|finished|completed)|(?:when|what year|which year) did you graduate/i, (b) => ({ year: b.year })],
  ['visa-type', /visa (?:type|status)|immigration status|residen(?:ce|cy) (?:status|permission)|which stamp|type of (?:work )?(?:permit|visa)|current (?:permit|visa)/i, (b, words) => { const here = formHere(b, words); return { ...formOwn(here, 'visa-type'), text: here.permit || here.visa, any: here.permit ? [here.visa] : [] }; }],
  ['current-pay', /(?:current|present|last) (?:annual |base |gross )*(?:salary|pay|compensation|remuneration|package)/i, () => ({ key: null })],
  ['minimum-pay', /(?:minimum|lowest) (?:acceptable |annual |base |gross )*(?:salary|pay)/i, (b, words) => formPay(b, words, 'minimum-pay', 'minimumPay')],
  ['expected-pay', /(?:expected|desired|target|preferred|required) (?:annual |base |gross |yearly )*(?:salary|pay|compensation|remuneration)|(?:salary|pay|compensation|remuneration) (?:expectation|requirement|aspiration)/i,
    (b, words) => formPay(b, words, 'expected-pay', 'pay')],
  ['language', /(?=.*(?:level|proficien|fluen|speak|command|written|spoken))/i, (b, words) => {
    const about = formSubject(b, words);
    if (!about) return null;
    if (!about.level) return { key: 'language:' + about.name };
    const fluent = /fluen|proficien|native/i.test(words), good = ['native', 'C2', 'C1'].includes(about.level);
    return { key: 'language:' + about.name, text: /level|proficien|how well/i.test(words) ? FORM_LEVELS[about.level]?.[0] : null, any: FORM_LEVELS[about.level], yesNo: !fluent || good ? true : undefined };
  }],
  ['work-mode', /(?:preferred|desired) (?:work|working) (?:arrangement|pattern|model|style|setup)|(?:remote|hybrid).{0,30}(?:on.?site|office).{0,20}prefer|prefer.{0,40}(?:remote|hybrid|on.?site)/i,
    (b) => { const modes = String(b.modes || '').split(',').map((mode) => mode.trim()).filter(Boolean); return { text: modes.length === 1 ? modes[0] : null }; }],
  ['heard', /how did you (?:first )?(?:hear|find|learn|come across)|where did you (?:first )?(?:hear|see|find)|referral source|application source|source of (?:your|this) application/i, () => ({ heard: true })],
  ['diversity', FORM_DIVERSITY, (b) => (b.diversity === 'answer-own' ? { key: null, own: true } : { decline: true })],
  ['country', /^(?:your )?(?:current )?country(?: of residence| you live in| ?(?:\/|or) ?region)?$|(?:which|what) country (?:do|are) you\b.{0,20}\b(?:live|reside|based|located|living)|country (?:where|in which) you (?:live|reside)/i, (b) => ({ country: formLives(b) })],
  ['city', /^(?:your )?(?:current )?(?:city|town|location)(?: ?\(city\)| of residence| or county)?$|where (?:are|do) you (?:currently )?(?:live|based|located|living)/i, (b) => ({ place: b.city })],
  ['postcode', /\bpost(?:al)? ?code\b|\bzip(?: ?code)?\b|\beircode\b/i, () => ({})],
  ['address', /^(?:home |street |current |full |postal )*address(?: line 1| \(line 1\))?$|^street$/i, () => ({})],
  ['county', /^(?:state|county|province|region)(?: ?(?:\/|or) ?(?:state|county|province|region))*$/i, () => ({})],
  // Whoever finished a degree is of age. Anything less says nothing about it.
  ['over-18', /(?:over|at least|above|aged?) (?:the age of )?18|18 (?:years|or (?:older|over))/i, (b) => ({ yesNo: FORM_DEGREES.indexOf(b.education) >= 2 && b.year && b.year <= Number(formToday().slice(0, 4)) ? true : undefined })],
];
// The saved pay is for a year, in the money of its country. Any other question about pay is another question: by the hour, in lakhs, in another money.
const FORM_OTHER_PAY = /\bhour|\bdaily\b|\bday rate|per day|month|weekly|per week|\blpa\b|\blakhs?\b|\blacs?\b|crore|in thousands|\(k\)/i;
const FORM_MONEY = [['EUR', /€|\beur\b|\beuros?\b/i], ['GBP', /£|\bgbp\b|sterling/i], ['CHF', /\bchf\b/i], ['INR', /₹|\binr\b/i], ['BRL', /R\$/], ['PLN', /zł|zloty/i], ['TRY', /₺/], ['ILS', /₪/], ['VND', /₫/], ['PHP', /₱/], ['THB', /฿/], ['NGN', /₦/], ['UAH', /₴/], ['KRW', /₩/]];
let formMoneyCodes = null;
// '' when it names none. A dollar is that of the job's country when it has one, else the American one.
function formMoney(words, land) {
  const sign = FORM_MONEY.find(([, pattern]) => pattern.test(words))?.[0];
  if (sign) return sign;
  formMoneyCodes ??= new RegExp('\\b(?:' + [...new Set([...LAND.values()].map(({ money }) => money))].filter((code) => code !== 'ALL').join('|') + ')\\b'); // "ALL" is a word before it is the money of Albania
  const code = formMoneyCodes.exec(words)?.[0], home = landMoney(land);
  return code || (/\$|dollar/i.test(words) ? (/^(?:USD|AUD|CAD|NZD|SGD|HKD|TWD|JMD|TTD|BBD|BSD|BMD|KYD|BZD|FJD|GYD|SRD|NAD|LRD|BND)$/.test(home) ? home : 'USD') : '');
}
function formPay(bank, words, key, name) {
  if (FORM_OTHER_PAY.test(words)) return { key: null };
  // Computers of the team with an older program get no money with the answers: those were all in euro.
  const here = formHere(bank, words), named = formMoney(words, bank.land), money = named || landMoney(formCodeOf(here.away)) || (bank.land ? landMoney(bank.land) : '') || here.money || 'EUR';
  if (money === (here.money || 'EUR') && !(here.away && !here.money)) return { ...formOwn(here, key), amount: here[name] };
  return here.unsure ? { key: null, own: true } : { key: key + here.mark + (named && named !== landMoney(bank.land || bank.main || 'IE') ? ' ' + named : '') };
}

// The saved answers for the country of a job, in the shape they are saved in. Who was never asked for their countries said them for home: at a job in another country they do not count.
function formAnswersAt(profile, land) {
  if (landSaid(profile)) return landOf(profile, land);
  return formAway(applydeskFormBank(profile, land), '') ? { ...profile, ...Object.fromEntries(LAND_ANSWERS.filter((key) => key !== 'locations').map((key) => [key, null])) } : profile;
}

// The customer's own labels for three of the saved answers. form-details.mjs shows them to the team.
const FORM_VISA_LABELS = new Map([['eu-eea-uk', 'EU, EEA or UK citizen'], ['stamp-4', 'Stamp 4'], ['stamp-1g', 'Stamp 1G'], ['stamp-2', 'Stamp 2'],
  ['critical-skills', 'Critical Skills Employment Permit'], ['general-employment', 'General Employment Permit'], ['citizen', 'Citizen or permanent resident where I want to work'], ['other', 'Other'], ['none', 'No permission yet']]);
const FORM_NOTICE_LABELS = new Map([['immediate', 'Immediate'], ['1-week', '1 week'], ['2-weeks', '2 weeks'], ['1-month', '1 month'], ['2-months', '2 months'], ['3-months', '3 months']]);
const FORM_EDUCATION_LABELS = new Map([['secondary', 'Secondary school'], ['certificate', 'Certificate or diploma'], ['bachelor', 'Bachelor\'s degree'],
  ['master', 'Master\'s degree'], ['phd', 'PhD'], ['other', 'Other']]);

// The customer's saved answers in the words forms use (customerKnownAnswers). Nothing is invented: an answer the customer did not give is
// left out, and a question that needs it goes to a person. land: the country of the job, by its two letters; '' when nobody can say.
function applydeskFormBank(profile = {}, land = '') {
  const pick = (map, key) => (map.get(profile[key]) ?? null), text = (key) => String(profile[key] ?? '').trim() || null;
  const whole = (value) => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null), main = profile.country || 'IE';
  // What counts in one country alone: permission, pay and its money.
  // permit: "Other" by its name ("EU Blue Card"), when the note is no longer than a name.
  const inLand = (one, code) => ({ authorised: one.authorised || null, sponsorship: one.sponsorship || null, visa: FORM_VISA_LABELS.get(one.visaType) ?? null, permit: (one.visaType === 'other' && /^.{3,60}$/.exec(String(one.workRight ?? '').trim())?.[0]) || null, visaUntil: String(one.visaExpiry ?? '').trim() || null,
    pay: whole(one.expectedPay), minimumPay: whole(one.minimumPay), money: landMoney(code) });
  return { ...inLand(profile, main), land: LAND.has(land) ? land : null, main, lives: profile.lives || null, lands: landSaid(profile) ? Object.fromEntries(landsOf(profile).map((code) => [code, inLand(landOf(profile, code), code)])) : null,
    relocate: profile.relocate || null, drivingLicence: profile.drivingLicence || null, notice: pick(FORM_NOTICE_LABELS, 'noticePeriod'), education: pick(FORM_EDUCATION_LABELS, 'educationLevel'), diversity: profile.diversity || 'prefer-not',
    phone: formPhone(profile.phone), city: text('city'), places: text('locations'), start: text('startDate'),
    school: text('educationSchool'), subject: text('educationSubject'), year: whole(profile.educationYear), modes: text('workModes'), languages: Array.isArray(profile.languages) ? profile.languages : [] };
}

// The name for the boxes of a form: [{ key, label, value }]. "Riya Test" and "Seán Ó Súilleabháin" read one way only. In "María José García" and "Sai Teja Reddy Konda"
// nobody but the customer knows where the last name begins, so the two boxes are asked. One word is the first name, and the last name is asked.
const FORM_LAST_NAME = /^(?:(?:ó|o|ní|ni|nic|mac|mc|de|de la|de los|de las|di|da|do|dos|das|del|della|du|van|van de|van den|van der|von|bin|bint|ibn|al|el|st\.?) )?\S+$/i;
function applydeskFormNames(full) {
  const name = String(full ?? '').trim().replace(/\s+/g, ' '), [first, ...rest] = name.split(' ');
  if (!name) return [];
  const sure = !rest.length || FORM_LAST_NAME.test(rest.join(' '));
  return [...(sure && rest.length ? [{ key: 'last-name', label: 'Last name', value: rest.join(' ') }] : []), ...(sure ? [{ key: 'first-name', label: 'First name', value: first }] : []), { key: 'full-name', label: 'Full name', value: name }];
}

// ---------- Whose details stand in the page ----------
// Read in the page itself: [{ kind: 'email' | 'phone' | 'name', text }] of the boxes that ask for the person. Those about somebody else (a referee, a manager) are left out.
const FORM_WHO = `[...document.querySelectorAll('input')].flatMap((one) => {
  if (['password', 'hidden', 'file', 'checkbox', 'radio', 'submit', 'button', 'search'].includes(one.type) || !one.value.trim()) return [];
  const label = ((one.labels && one.labels[0] ? one.labels[0].textContent : '') || one.getAttribute('aria-label') || one.placeholder || '').replace(/[*✱]/g, ' ').replace(/\\s+/g, ' ').trim(), code = [one.name, one.id, one.autocomplete].join(' '), words = label + ' ' + code;
  if (/refer|manager|supervisor|emergency|company|employer|school|universit|college|recruiter|friend|colleague|preferred|nick|middle|maiden|\\bcode\\b|country.?code|extension/i.test(words)) return [];
  const kind = one.type === 'email' || /e-?mail/i.test(code) ? 'email' : one.type === 'tel' || /^(?:your )?(?:mobile|phone|telephone|cell)(?: ?phone)?(?: number| no.?)?$/i.test(label) ? 'phone' : /^(?:your |legal )?(?:first|given|last|family|full)[ -]?names?$|^(?:your )?(?:fore|sur)?name$/i.test(label) ? 'name' : '';
  return kind ? [{ kind, text: one.value.trim().slice(0, 200) }] : [];
})`;
const formLetters = (text) => formWordsOnly(formPlain(text)).split(' ').filter((word) => /\p{L}/u.test(word));
// The first of them that is not this customer's: { what, text, right }, or null. fields: the customer's own details, said: what the team answered or this program typed.
function formStranger(boxes, fields, said = []) {
  const own = (key) => String(fields.find((one) => one.key === key)?.value ?? '').trim(), known = new Set(said.map((one) => formFold(one)));
  const names = new Set(['full-name', 'first-name', 'last-name'].flatMap((key) => formLetters(own(key))).concat(['na', 'lnu', 'fnu', 'none'])), digits = (text) => String(text).replace(/\D/g, '').slice(-7);
  for (const { kind, text } of Array.isArray(boxes) ? boxes : []) {
    if (known.has(formFold(text))) continue;
    if (kind === 'email' && own('email') && /^[^@\s]+@[^@\s]+$/.test(text) && text.toLowerCase() !== own('email').toLowerCase()) return { what: 'email address', text, right: own('email') };
    if (kind === 'phone' && own('phone') && digits(text).length === 7 && digits(text) !== digits(own('phone'))) return { what: 'phone number', text, right: own('phone') };
    if (kind === 'name' && own('full-name') && !text.includes('@') && !formLetters(text).every((word) => names.has(word) || word.length === 1)) return { what: 'name', text, right: own('full-name') };
  }
  return null;
}

// What is asked: the one question of a longer text. "We do not offer sponsorship. Are you authorised to work here?" asks about the second.
// Two questions in one box are for a person: null.
function formAsked(label) {
  const parts = label.split(/(?<=[.?!])\s+/), questions = parts.filter((part) => part.endsWith('?') && !/^if\b/i.test(part));
  return questions.length === 1 ? questions[0] : questions.length ? null : label;
}

// "€40,000 - €45,000", "40-45k", "Under 30,000", "60,000+": the lowest and the highest number of a range, or null.
function formRange(option) {
  const text = formFold(option).replace(/(\d)[,. ](?=\d{3}\b)/g, '$1'), shortened = /\d\s*k\b/.test(text);
  const numbers = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(k\b)?/g)].map(([, number, k]) => Number(number) * (k || (shortened && Number(number) < 1000) ? 1000 : 1));
  if (!numbers.length || numbers.length > 2) return null;
  if (numbers.length === 2) return numbers[0] <= numbers[1] ? numbers : null;
  if (/\bunder\b|\bbelow\b|less than|\bup to\b|^</.test(text)) return [0, numbers[0]];
  if (/\bover\b|\babove\b|more than|\+|and up|^>/.test(text)) return [numbers[0], Infinity];
  return null;
}

// The option that says the same as the answer, or null when none does or more than one could: the question then goes to a person.
const formOnly = (list) => (new Set(list).size === 1 ? list[0] : null);
// These hold the word and mean something else: "Less than 1 month", "Not fluent", "Master's in progress".
const FORM_UNLIKE = /^(?:no|not|non|never|less than|more than|under|over|above|below)\b|in progress|ongoing|incomplete|unfinished/;
const FORM_NOTHING = /^(?:-+|\.+|select\b.*|choose\b.*|please (?:select|choose)\b.*)$/i;
function formOption(options, want) {
  const list = (options || []).map(formClean).filter((option) => option && !FORM_NOTHING.test(option));
  if (want.decline) return list.find((o) => FORM_DECLINE.test(o)) ?? null;
  if (want.heard) return list.find((o) => /company(?:'s)? (?:website|careers?)|careers? (?:page|site|website)|employer(?:'s)? website|corporate website/i.test(o))
    ?? list.find((o) => /job board|job site|online (?:job|advert)|internet|website/i.test(o)) ?? list.find((o) => /^(?:a |the |an )?(?:online )?(?:job|vacancy) (?:post(?:ing)?|ad(?:vert(?:isement)?)?|listing)\b/i.test(o)) ?? null;
  for (const word of [want.text, ...(FORM_SAME.get(want.text) || []), ...(want.any || [])]) {
    if (!word) continue;
    const say = formFold(word), whole = new RegExp('(?:^|[^a-z0-9])' + say.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])');
    const found = list.find((o) => formFold(o) === say) ?? list.find((o) => formWordsOnly(o) === formWordsOnly(say)) ?? formOnly(list.filter((o) => whole.test(formFold(o)) && !FORM_UNLIKE.test(formFold(o))));
    if (found) return found;
  }
  if (want.yesNo === true) return list.find((o) => /^(?:yes|y|true)$/i.test(o)) ?? formOnly(list.filter((o) => FORM_YES.test(o) && !FORM_NO.test(o)));
  if (want.yesNo === false) return list.find((o) => /^(?:no|n|false)$/i.test(o)) ?? formOnly(list.filter((o) => FORM_NO.test(o)));
  if (want.year) return list.find((o) => o === String(want.year)) ?? null;
  if (want.amount) {
    const fits = list.map((o) => [o, formRange(o)]).filter(([, range]) => range && want.amount >= range[0] && want.amount <= range[1]);
    return fits.length === 1 ? fits[0][0] : fits.find(([, range]) => range[0] === want.amount)?.[0] ?? null; // 45,000 is in "40-45k" and in "45-50k": the one it begins
  }
  if (want.country) return list.find((o) => formWordsOnly(o) === formWordsOnly(want.country)) ?? formOnly(list.filter((o) => formCountries(o).includes(want.country)));
  if (want.dial) {
    const phone = String(want.dial).replace(/[^\d+]/g, '').replace(/^00/, '+');
    if (!/^\+\d/.test(phone)) return null;
    const codes = list.map((o) => [o, /\+\s?(\d{1,4})\b/.exec(o)?.[1]]).filter(([, code]) => code && phone.startsWith('+' + code));
    const longest = Math.max(0, ...codes.map(([, code]) => code.length)), fits = codes.filter(([, code]) => code.length === longest).map(([o]) => o);
    const named = codes.length ? fits : list.filter((o) => formCountries(o).some((name) => { const dial = formLands.codes.get(formCodeOf(name))?.dial; return dial && phone.startsWith('+' + dial); }));
    return formOnly(named) ?? (want.from ? formOnly(named.filter((o) => formCountries(o).includes(want.from))) : null); // +1 is the USA, Canada and Jamaica, +44 also Jersey: the one they live in
  }
  if (want.place) {
    const [town, ...rest] = formFold(want.place).split(',').map((part) => part.trim()), land = formCountries(rest.join(' ')).concat(want.home || []);
    const named = (one) => list.filter((o) => formFold(o).split(/[,(-]/)[0].trim() === one), fits = named(town).length ? named(town) : named(formTown(town));
    return formOnly(fits) ?? formOnly(fits.filter((o) => land.some((name) => formCountries(o).includes(name))));
  }
  return null;
}

// A day as the box wants it: its own format for a date box, the order its example shows, else in words that nobody reads the wrong way round.
function formDay(date, kind, hint = '') {
  if (kind === 'date' || /y{4}.?m{1,2}.?d{1,2}/i.test(hint)) return date;
  const [year, month, day] = date.split('-'), sign = /[dm]([./ -])[dm]/i.exec(hint)?.[1] || '/';
  if (/d{1,2}.?m{1,2}.?y{2,4}/i.test(hint)) return [day, month, year].join(sign);
  if (/m{1,2}.?d{1,2}.?y{2,4}/i.test(hint)) return [month, day, year].join(sign);
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
const FORM_LISTS = ['select', 'radio', 'buttons', 'combobox', 'checkboxes'];
const FORM_BOXES = ['text', 'number', 'date'];
// What a saved answer puts into this control: { option } | { check } | { value }, or null when it does not fit.
function formPut(q, want) {
  if (FORM_LISTS.includes(q.kind)) { const option = formOption(q.options, want); return option == null ? null : { option }; }
  // A single box states something ("I will need sponsorship"): it is ticked only when the saved answer is yes. A no leaves an optional box empty.
  if (q.kind === 'checkbox') return want.yesNo === true ? { check: true } : want.yesNo === false && q.required !== true ? { leave: true } : null;
  if (!FORM_BOXES.includes(q.kind) || want.decline) return null;
  const value = want.date ? formDay(want.date, q.kind, q.hint) : q.kind === 'date' ? null : want.amount || want.year ? String(want.amount || want.year) : q.kind === 'number' ? null
    : want.text || (want.yesNo === true ? 'Yes' : want.yesNo === false ? 'No' : want.heard ? 'Company website' : want.country || want.place || null);
  return value ? { value } : null;
}
// What a person answered, put into this control. Several options stand on lines of their own.
function formPutPerson(q, answer) {
  const said = String(answer ?? '').trim();
  if (!said) return null;
  if (FORM_LISTS.includes(q.kind)) {
    const list = (q.options || []).map(formClean), bare = (text) => formWordsOnly(text.replace(/\+?\d+/g, ' '));
    const match = (one) => list.find((o) => formFold(o) === formFold(one) || (one.length >= 195 && formFold(o).startsWith(formFold(one)))) ?? // a very long option is cut where it is asked
       formOnly(list.filter((o) => formWordsOnly(o) === formWordsOnly(one)))
      ?? (bare(one).length >= 4 ? formOnly(list.filter((o) => bare(o) === bare(one))) : null) ?? (/^(?:yes|no)$/i.test(one) ? formOption(list, { yesNo: /^yes$/i.test(one) }) : null)
      ?? (formCountries(one).length === 1 && formWordsOnly(one) === formWordsOnly(formCountries(one)[0]) ? formOption(list, { country: formCountries(one)[0] }) : null);
    const found = said.split('\n').map(match);
    return found.every(Boolean) ? (q.kind === 'checkboxes' ? { options: found } : found.length === 1 ? { option: found[0] } : null) : null;
  }
  if (q.kind === 'checkbox') return /^yes$/i.test(said) ? { check: true } : /^no$/i.test(said) ? { leave: true } : null;
  if (!FORM_BOXES.includes(q.kind)) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(said);
  if (q.kind === 'date') return date && said >= formToday() ? { value: said } : null;
  if (q.kind === 'number') return /^-?\d+(?:\.\d+)?$/.test(said) ? { value: said } : null;
  return { value: date ? formDay(said, q.kind, q.hint) : said };
}

// What the saved answers say to one question: { label, key, want, own }. want: null when no rule knows it. own: only for this form.
const FORM_KEY_MAX = 200;
const FORM_GROUND = /visa|permit|permission|citizen|nationalit|resid|passport|authori[sz]|eligib|entitle|right to|sponsor|relocat|commut|travel|locat|based|\blive|countr|salar|\bpay\b|compensat|remunerat|\btax|clearance|licen[cs]e/i;
function formReading(q, bank, company = '') {
  const label = formClean(q.label).slice(0, 300), words = formAsked(label), about = formWordsOnly(company);
  const consent = FORM_CONSENT.test(label), own = consent || q.long === true || FORM_OWN.test(label) || Boolean(about && (' ' + formWordsOnly(label) + ' ').includes(' ' + about + ' '));
  // What a person says about papers, places and pay at a job in another country counts for that country alone.
  const away = FORM_GROUND.test(label) ? formAway(bank, words || label) : '', plain = ('w:' + (away ? away.toLowerCase() + ': ' : '') + formWordsOnly(label)).slice(0, FORM_KEY_MAX);
  if (!label || FORM_PRIVATE.test(label) || ['file', 'odd'].includes(q.kind)) return { label, key: plain, want: null, own: true, byHand: true };
  if (consent && q.kind === 'checkbox') return { label, key: plain, want: null, own: true, consent: true }; // consent is a person's to give, every time
  // A list of phone codes says so itself, whatever it is called ("Country" beside the phone number).
  const codes = (q.options || []).filter((option) => /\+\s?\d{1,4}\b/.test(option)).length;
  const rule = codes >= 2 && codes >= (q.options || []).length / 2 ? FORM_RULES[0] : words && FORM_RULES.find(([, pattern, read]) => pattern.test(words) && read(bank, words, q) !== null);
  if (!rule) return { label, key: plain, want: null, own };
  const want = rule[2](bank, words || label, q);
  if (want.place) want.home = bank.lives ? [formNameOf(bank.lives)] : formHome(bank);
  const key = want.key === undefined ? rule[0] : want.key;
  return { label, key: key || plain, want, own: key ? false : own || Boolean(want.own), rule: rule[0] };
}
const formSays = (want) => Boolean(want && ['yesNo', 'text', 'date', 'amount', 'year', 'place', 'country', 'dial', 'heard', 'decline'].some((name) => want[name] !== undefined && want[name] !== null && want[name] !== ''));

// questions: [{ id, kind: select|radio|buttons|combobox|checkbox|checkboxes|text|number|date|file, label, required, options, answered, long, hint }]
// from the page. given: what people of the team answered: { own: Map(key -> answer) for this form, kept: Map(key -> answer) to use again }.
// Returns { answers: [{ id, kind, option | check | value, field, key }], asks: [{ key, question, kind, options, keep }], byHand: [label] }. byHand:
// what a form insists on and only a person can do, on the page itself (a number of somebody's papers, another file). For each question
// first what a person said for this form, then the customer's saved details, then what a person said for all forms. A required question that
// none of them answers is asked, never guessed. A box that gives consent is only ticked when a person said so for this very form.
// nothingFits: the answers were tried and the list of the page knows none of them. It is asked then, under the same name as always (bank decides it), so that what a person says is found again.
function applydeskFormPlan(questions, bank = {}, { own = new Map(), kept = new Map(), company = '', nothingFits = false } = {}) {
  const answers = [], asks = new Map(), byHand = new Set();
  for (const q of Array.isArray(questions) ? questions : []) {
    if (!q || q.answered) continue;
    const read = formReading(q, bank, company), said = !read.byHand && own.has(read.key) ? formPutPerson(q, own.get(read.key)) : null;
    const put = nothingFits ? null : said ?? (formSays(read.want) ? formPut(q, read.want) : null) ?? (!read.own && kept.has(read.key) ? formPutPerson(q, kept.get(read.key)) : null);
    const base = { id: q.id, kind: q.kind, field: read.label.slice(0, 200), key: read.key };
    if (put?.leave) continue;
    if (put?.options) answers.push(...put.options.map((option) => ({ ...base, option })));
    else if (put) answers.push({ ...base, ...put });
    else if (q.required === true && !asks.has(read.key)) {
      const ask = read.byHand ? null : formAsk(q, read);
      if (ask) asks.set(read.key, ask); else byHand.add((read.label || 'A box with no name').slice(0, 120));
    }
  }
  return { answers, asks: [...asks.values()].slice(0, 30), byHand: [...byHand].slice(0, 10) };
}
// The question as a person reads it. kind: choice, choices, tick, consent, text, long, number or date. null: a list that shows nothing to choose from. With missed (from
// applydesk-browser.mjs): what was typed into the list of the page and is not in it.
function formAsk(q, read) {
  const options = [...new Set((q.options || []).map(formClean).filter((option) => option && !FORM_NOTHING.test(option)))].slice(0, 400).map((option) => option.slice(0, 200));
  const kind = read.consent ? 'consent' : q.kind === 'checkbox' ? 'tick' : FORM_LISTS.includes(q.kind) && options.length ? (q.kind === 'checkboxes' ? 'choices' : 'choice')
    : ['checkboxes', 'radio', 'select', 'buttons'].includes(q.kind) ? null : q.long ? 'long' : q.kind === 'combobox' ? 'text' : q.kind;
  return kind && { key: read.key, question: read.label, kind, options: ['choice', 'choices'].includes(kind) ? options : [], keep: !read.own };
}
// "Dublin 9" is a part of Dublin: a list of towns knows only the town.
function formTown(place) { return place.replace(/ \d{1,2}w?$/i, ''); }
// What is typed into a list to find an answer in it.
const formSearch = (words) => words.split('\n')[0].slice(0, 80);
// Whether a list that opens on a click is worth opening, and the words to search it for.
function applydeskFormOpens(q, bank = {}, { own = new Map(), kept = new Map(), company = '' } = {}) {
  const read = formReading(q, bank, company);
  const said = own.get(read.key) ?? (read.own ? undefined : kept.get(read.key)), want = read.want || {};
  const words = said ?? want.text ?? want.country ?? (want.place ? formTown(String(want.place).split(',')[0].trim()) : want.year ? String(want.year) : null);
  return { open: q.required === true || said !== undefined || formSays(want), search: typeof words === 'string' ? formSearch(words) : null };
}

// ---------- What the AI may answer (form-ai.mjs, and the ApplyJet window) ----------
const FORM_AI_OPTIONS = 60;
// The rules of applydesk-forms.mjs whose answer may stand in the confirmed facts. What the others ask is known from the customer, or from nobody.
const FORM_AI_RULES = ['education-held', 'education-level', 'school', 'study-subject', 'study-year', 'language', 'driving-licence'];
const FORM_AI_NEVER = new RegExp([
  String.raw`\bvisas?\b|\bpermit\b|\bstamp\b|sponsor|immigra|nationalit|citizen|passport`, // permission
  String.raw`convict|criminal|offen[cs]e|vetting|background check|disciplin|dismiss|conflict of interest|non.?compete`,
  String.raw`(?:your|state of|physical|mental) health|health condition|medical condition|illness|pregnan|reasonable adjustment|accommodations?\b`,
  String.raw`salary|\bpay\b|compensation|remuneration|\bbonus\b|(?:day|daily|hourly) rate|wage`,
  String.raw`\baddress\b|post(?:al)? ?code|\bzip\b|eircode|\bcounty\b|mobile number|(?:phone|\be-?mail)(?!s? (?:marketing|campaigns?|newsletters?|automation|outreach|support|sales|etiquette)\b)`, // "email marketing" is a skill
  String.raw`relative|related to (?:any|some|an? (?:employee|current|member|director))|know any(?:one|body)|family member|friend|referr|referee|references?\b|emergency contact|next of kin|marital|children|your age\b|how old`,
  String.raw`relocat|notice period|start date|when (?:can|could|would) you|availab|commut|willing|prepared to|happy to|open to|working hours|how many hours|which days|\bweekends?\b|\bevenings?\b|night shifts?|shift (?:work|pattern)`,
  String.raw`(?:able|like|want) to (?:work|travel|commute|attend|start|lift|provide)\b(?! (?:here|for|at|with))`,
  String.raw`\breceive\b|subscri|(?:may|can|could|should) we\b|(?:contact|call|reach|send|text) you\b|(?:want|like) (?:our |any )?(?:e-?mail|newsletters?|updates)|keep (?:me|you) (?:informed|updated|posted)`, // what somebody wants to get
  String.raw`signature|initials|passcode|password|verification code`].join('|'), 'i');


// May the AI try this question? ask: { key, question, kind, options }, as formAsk makes it (applydesk-forms.mjs).
function formForAi({ key, question, kind, options = [] }) {
  if (!['choice', 'choices', 'tick', 'text', 'long', 'number'].includes(kind) || options.length > FORM_AI_OPTIONS) return false;
  if (!key.startsWith('w:') && !FORM_AI_RULES.includes(key.split(':')[0])) return false;
  if ([FORM_AI_NEVER, FORM_RIGHT, FORM_DIVERSITY, FORM_PRIVATE, FORM_CONSENT].some((never) => never.test(question))) return false;
  return kind !== 'tick' || /\bi (?:have|hold|can|speak)\b|\bi am (?:a |an )/i.test(question); // any other box states something for the person themself
}

// ---------- Form questions: page scripts (run inside the employer's page by applydesk-browser.mjs) ----------
// Lists the form's questions and marks each control with data-gh-q so the answer step finds the same one. Secret fields
// (password, code) are never listed. Text boxes the contact filler already filled count as answered.
const BROWSER_QUESTIONS_IN = (part) => `(() => {${BROWSER_HELPERS}
  const scope = ${part};
  const tidy = (t) => String(t || '').replace(/\\s+/g, ' ').trim();
  const wordsOf = (el) => {
    const parts = [];
    if (el.id) for (const l of document.querySelectorAll('label[for="' + CSS.escape(el.id) + '"]')) parts.push(l.innerText);
    // A label that wraps the control: its own words only, not a dropdown's option texts.
    const wrap = el.closest('label');
    if (wrap) { const copy = wrap.cloneNode(true); for (const c of copy.querySelectorAll('select, input, textarea, option, button, svg, style, script')) c.remove(); parts.push(wordsIn(wrap) || copy.textContent); }
    // A choice is often named by its question and by itself: the words of the question are left out.
    const group = el.matches('[role=radio], [role=checkbox], input[type=radio], input[type=checkbox]') && el.closest('[role=radiogroup], [role=group]')?.getAttribute('aria-labelledby')?.split(/\\s+/) || [];
    const by = el.getAttribute('aria-labelledby'); if (by) for (const id of by.split(/\\s+/)) if (id !== el.id && !group.includes(id)) parts.push(document.getElementById(id)?.innerText);
    // "textbox" beside the real words only tells a screen reader what kind of a box it is (Rippling).
    const named = el.getAttribute('aria-label');
    if (!(parts.some((one) => tidy(one)) && /^(?:text ?(?:box|field|area)|input|search|select|combo ?box|drop ?down|list ?box)$/i.test(tidy(named)))) parts.push(named);
    const said = parts.map(tidy).filter(Boolean);
    if (['radio', 'checkbox'].includes(el.type) || el.matches('[role=radio], [role=checkbox]') || (said.length && !(el.type === 'file' && vague(said.join(' '))))) return said;
    const head = el.matches('button, [role=button]') ? null : headOf([el]);
    return head ? [head.words] : said.length ? said : [el.placeholder, el.name].map(tidy).filter(Boolean);
  };
  // The same words are often there twice (a label, and again for a screen reader): once is enough.
  const labelOf = (el) => {
    const seen = new Set();
    return wordsOf(el).filter((part) => { const plain = part.toLowerCase().replace(/^[\\s*✱]+|[\\s*✱:]+$/g, ''); return !seen.has(plain) && seen.add(plain); }).join(' ');
  };
  // A group's question: its legend, its radiogroup label, else the text around the options that is not an option.
  const groupLabel = (inputs, optionText) => {
    const fs = inputs[0].closest('fieldset');
    const legend = fs && fs.querySelector('legend');
    if (legend && legend.innerText.trim()) return tidy(legend.innerText);
    const rg = inputs[0].closest('[role=radiogroup], [role=group]');
    if (rg) { const by = rg.getAttribute('aria-labelledby'); const t = (by && document.getElementById(by)?.innerText) || rg.getAttribute('aria-label'); if (t) return tidy(t); }
    const head = headOf(inputs);
    if (head) return head.words;
    let box = inputs[0].parentElement;
    while (box && !inputs.every((i) => box.contains(i))) box = box.parentElement;
    for (let i = 0; box && i < 4; i++, box = box.parentElement) {
      let t = ' ' + tidy(box.innerText) + ' ';
      for (const o of optionText) if (o) t = t.split(' ' + tidy(o) + ' ').join('  ');
      t = tidy(t);
      if (t.length >= 3) return t.slice(0, 300);
    }
    return '';
  };
  const needed = (el, label, own = [el]) => el.required || (el.type !== 'radio' && el.type !== 'checkbox' || own.length > 1) && Boolean(headOf(own)?.needed) || el.getAttribute('aria-required') === 'true' || (combo(el) && beside(el)) || /\\*|✱|\\(required\\)/i.test(label + ' ' + wordsOf(el).join(' '));
  // The marks of the last look go first: the boxes of an earlier step may still be on the page, out of sight.
  for (const old of document.querySelectorAll('[data-gh-q]')) { old.removeAttribute('data-gh-q'); old.removeAttribute('data-gh-o'); }
  const out = [];
  let n = 0;
  const mark = (el) => { const id = 'q' + (n++); el.setAttribute('data-gh-q', id); return id; };
  const taken = new Set(); // hidden boxes that belong to a control the page drew itself
  for (const el of scope.querySelectorAll('select')) {
    if (el.disabled || !shown(el) || el.getAttribute('aria-hidden') === 'true') continue;
    const label = labelOf(el);
    const options = [...el.options].filter((o) => !o.disabled && String(o.value).trim() !== '').map((o) => o.text.trim());
    const answered = el.selectedIndex >= 0 && String(el.value).trim() !== '' && !el.options[el.selectedIndex].disabled;
    out.push({ id: mark(el), kind: 'select', label, required: needed(el, label), options, answered });
  }
  // Answers to press: a button Yes beside a button No, or choices the page drew itself (role=radio).
  const YES_NO = /^(yes|no)$/i, sets = new Map();
  for (const b of scope.querySelectorAll('button, [role=button], [role=radio]')) {
    const radio = b.getAttribute('role') === 'radio';
    if (b.matches('input') || !shown(b) || b.disabled || (!radio && !YES_NO.test(buttonText(b)))) continue;
    let box = radio ? b.closest('[role=radiogroup]') || b.parentElement : b.parentElement;
    const pair = (one) => [...one.querySelectorAll('button, [role=button]')].filter((other) => YES_NO.test(buttonText(other))).length;
    if (!radio) for (let i = 0; i < 2 && pair(box) < 2 && box.parentElement; i++) box = box.parentElement;
    if (!sets.has(box)) sets.set(box, []);
    sets.get(box).push(b);
  }
  for (const [box, items] of sets) {
    if (items.length < 2) continue;
    const texts = items.map((b) => labelOf(b) || tidy(buttonText(b))), label = groupLabel(items, texts), id = 'q' + (n++);
    items.forEach((b, i) => { b.setAttribute('data-gh-q', id); b.setAttribute('data-gh-o', texts[i]); });
    for (const hidden of box.querySelectorAll('input')) taken.add(hidden);
    const on = (b) => ['aria-checked', 'aria-pressed', 'data-gh-picked'].some((name) => b.getAttribute(name) === 'true') || /(^|[\\s_-])(active|selected|checked)([\\s_-]|$)/i.test(b.getAttribute('class') || '');
    out.push({ id, kind: 'buttons', label, required: needed(box, label, items) || items.some((b) => b.getAttribute('aria-required') === 'true') || [...box.querySelectorAll('input')].some((el) => el.required), options: texts, answered: items.some(on) });
  }
  for (const el of scope.querySelectorAll('[role=checkbox]:not(input)')) {
    if (!shown(el) || el.getAttribute('aria-disabled') === 'true') continue;
    const label = labelOf(el) || groupLabel([el], []);
    for (const hidden of el.parentElement.querySelectorAll('input')) taken.add(hidden);
    out.push({ id: mark(el), kind: 'checkbox', label, required: needed(el, label), options: [], answered: el.getAttribute('aria-checked') === 'true' });
  }
  // Several boxes to tick under one question, each with a name of its own. What somebody agrees to stays a box of its own.
  const together = new Map();
  for (const set of scope.querySelectorAll('fieldset, [role=group]')) {
    const inside = [...set.querySelectorAll(CONTROLS)], label = inside.length > 1 && headOf(inside)?.words;
    if (label && !/agree|consent|accept|privacy|terms/i.test(label + ' ' + inside.map(labelOf).join(' ')) && inside.every((el) => el.matches('input[type=checkbox]') && !el.required) && new Set(inside.map((el) => el.name)).size === inside.length)
      for (const el of inside) together.set(el, 'checkbox:set ' + label);
  }
  const groups = new Map();
  for (const el of scope.querySelectorAll('input[type=radio], input[type=checkbox]')) {
    if (el.disabled || taken.has(el) || el.getAttribute('aria-hidden') === 'true') continue; // a choice box never holds a password or a code
    const box = el.closest('label') || el.parentElement;
    if (!shown(el) && !(box && shown(box))) continue;
    const key = together.get(el) || el.type + ':' + (el.name || ('#' + (el.id || Math.random())));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(el);
  }
  for (const [key, inputs] of groups) {
    const optionText = inputs.map((i) => labelOf(i) || i.value || '');
    const radio = key.startsWith('radio:');
    if (!radio && inputs.length === 1) {
      const label = optionText[0];
      out.push({ id: mark(inputs[0]), kind: 'checkbox', label, required: needed(inputs[0], label), options: [], answered: inputs[0].checked });
      continue;
    }
    const label = groupLabel(inputs, optionText);
    const id = 'q' + (n++);
    inputs.forEach((el, i) => { el.setAttribute('data-gh-q', id); el.setAttribute('data-gh-o', optionText[i]); });
    out.push({ id, kind: radio ? 'radio' : 'checkboxes', label, required: inputs.some((el) => needed(el, label, inputs)), options: optionText, answered: inputs.some((el) => el.checked) });
  }
  // Lists that open on a click, drawn as a button. Their own words ("Select one") are no part of the question.
  for (const el of scope.querySelectorAll('button[aria-haspopup=listbox], [role=combobox]:not(input):not(select)')) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || !shown(el)) continue;
    const own = tidy(el.innerText), named = tidy((' ' + labelOf(el) + ' ').split(' ' + own + ' ').join(' ')), label = named || groupLabel([el], [own]);
    out.push({ id: mark(el), kind: 'combobox', label, required: needed(el, label), options: [], answered: picked(el) !== '' });
  }
  for (const el of scope.querySelectorAll('input, textarea')) {
    const type = (el.type || 'text').toLowerCase();
    if (['hidden', 'submit', 'button', 'radio', 'checkbox', 'password', 'image', 'reset'].includes(type) || el.disabled || (el.readOnly && !combo(el)) || taken.has(el) || el.getAttribute('aria-hidden') === 'true' || secret(el) || trap(el)) continue;
    if (type === 'file') { const label = labelOf(el); out.push({ id: mark(el), kind: 'file', label, required: needed(el, label), options: [], answered: Boolean(el.files && el.files.length) }); continue; }
    if (!shown(el) || /search|newsletter|subscribe|coupon|promo/.test(combo(el) ? labelOf(el).toLowerCase() : describe(el)) || signUp(el)) continue;
    const label = labelOf(el);
    if (combo(el)) { out.push({ id: mark(el), kind: 'combobox', typing: !el.readOnly, label, required: needed(el, label), options: [], answered: picked(el) !== '' }); continue; }
    out.push({ id: mark(el), kind: ['date', 'number'].includes(type) ? type : ['month', 'week', 'time', 'datetime-local', 'range', 'color'].includes(type) ? 'odd' : 'text', label, required: needed(el, label), options: [],
      answered: held(el) !== '', long: el.tagName === 'TEXTAREA', hint: el.placeholder || '' });
  }
  return { questions: out.slice(0, 150) };
})()`;
const BROWSER_QUESTIONS = BROWSER_QUESTIONS_IN('place()');

// Sets the planned answers. A select gets the option with that text, a radio button, a check box or a button is clicked (so the page's own
// script sees it), a box to type in gets the value. Lists that open on a click have their own way (browserPick). Returns the number set.
const BROWSER_ANSWER = (answers) => `(() => {
  const answers = ${JSON.stringify(answers)};
  const fire = (el, names) => { for (const name of names) el.dispatchEvent(new Event(name, { bubbles: true })); };
  let set = 0;
  for (const a of answers) {
    const els = [...document.querySelectorAll('[data-gh-q="' + CSS.escape(a.id) + '"]')];
    if (!els.length) continue;
    if (a.kind === 'select') {
      const el = els[0];
      const option = [...el.options].find((o) => o.text.replace(/\\s+/g, ' ').trim() === a.option);
      if (!option) continue;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, option.value);
      fire(el, ['input', 'change', 'focusout']);
      set++;
    } else if (a.kind === 'radio' || a.kind === 'checkboxes') {
      const el = els.find((e) => (e.getAttribute('data-gh-o') || '').replace(/\\s+/g, ' ').trim().replace(/^[*✱]\\s*|\\s*[*✱]$/g, '') === a.option);
      if (!el || el.checked) { if (el) set++; continue; }
      el.click();
      if (!el.checked) { el.checked = true; fire(el, ['input', 'change']); }
      set++;
    } else if (a.kind === 'buttons') {
      const el = els.find((e) => (e.getAttribute('data-gh-o') || '').replace(/\\s+/g, ' ').trim().replace(/^[*✱]\\s*|\\s*[*✱]$/g, '') === a.option);
      if (!el) continue;
      el.click();
      for (const other of els) other.removeAttribute('data-gh-picked');
      el.setAttribute('data-gh-picked', 'true');
      set++;
    } else if (a.kind === 'checkbox' && a.check) {
      const el = els[0], box = el.matches('input');
      if (box ? !el.checked : el.getAttribute('aria-checked') !== 'true') { el.click(); if (box && !el.checked) { el.checked = true; fire(el, ['input', 'change']); } }
      set++;
    } else if (['text', 'number', 'date'].includes(a.kind) && typeof a.value === 'string') {
      const el = els[0];
      if (String(el.value || '').trim() && !/^\\(?(\\+|00)\\d{0,3}\\)?$/.test(el.value.trim())) continue; // the code of a country alone is no answer
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, a.value);
      fire(el, ['input', 'change', 'focusout']);
      set++;
    }
  }
  return set;
})()`;

// A multi-step form's Next button: pressed only when the page has no final submit, and only a button with one of these exact labels.
// Never Submit, Apply or Send. Returns true when pressed.
const BROWSER_NEXT = `(() => {${BROWSER_HELPERS}
  if (finalButton()) return false;
  // Never on a sign-in or code page: Continue there would send the customer's email to a sign-in form.
  if ([...document.querySelectorAll('input')].some((el) => shown(el) && (el.type === 'password' || el.getAttribute('autocomplete') === 'one-time-code'))) return false;
  const NEXT = /^(next|next step|continue|save and continue|save & continue|proceed|next page)$/i;
  for (const b of document.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')) {
    if (!shown(b) || b.disabled || b.getAttribute('aria-disabled') === 'true' || !NEXT.test(buttonText(b))) continue;
    const scope = b.closest('form') || document;
    if (![...scope.querySelectorAll('input, select, textarea')].some(fillable)) continue;
    b.click();
    return true;
  }
  return false;
})()`;

// What the page is: its address and the names of its visible fields. The same mark after Next means the page did not move on (a
// field error, a button that does nothing): the browser stops pressing.
const BROWSER_PAGE_MARK = `(() => {${BROWSER_HELPERS}
  return location.href + '|' + [...document.querySelectorAll('input, select, textarea')].filter((el) => shown(el) && el.type !== 'hidden')
    .map((el) => el.tagName + ':' + (el.name || el.id || el.type)).join(',');
})()`;

// The words of a secret are those the page scripts go by (applydesk-browser.mjs): a postal code or the code of a country is none.
const formSecret = (text) => BROWSER_SECRET.test(String(text || '').replace(BROWSER_ORDINARY, ' '));

// ---------- Typed answers (audit trail) ----------
const FORM_ENTRY_KINDS = ['text', 'select', 'radio', 'checkbox', 'checkboxes', 'file', 'cover-letter'];
// The entries worth keeping: known kinds, a label, a value, nothing that looks like a secret. Values are cut to 500 characters.
function applydeskFormEntries(typed) {
  if (!Array.isArray(typed)) return [];
  return typed.filter((t) => t && FORM_ENTRY_KINDS.includes(t.kind) && typeof t.value === 'string' && t.value.trim())
    .filter((t) => !formSecret(t.field) && !formSecret(t.key) && !(!t.key && /^\d{4,8}$/.test(t.value.trim()))) // four to eight digits that nobody knows the question of
    .slice(0, 200).map((t) => ({ field: formClean(t.field).slice(0, 200) || 'A field with no label', kind: t.kind,
      key: typeof t.key === 'string' && t.key ? t.key.slice(0, 40) : null, value: t.value.length > 500 ? t.value.slice(0, 499) + '…' : t.value,
      step: Number.isInteger(t.step) && t.step >= 0 && t.step < 20 ? t.step : 0 }));
}

async function applydeskFormSave(db, row, typed, at = now()) {
  const entries = applydeskFormEntries(typed);
  if (!entries.length) return 0;
  await batch(db, entries.map((e) => stmt(db, `INSERT INTO applydesk_form_entries (id, session_id, match_id, candidate_id, step, field, kind, answer_key, value, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, crypto.randomUUID(), row.id, row.match_id, row.candidate_id, e.step, e.field, e.kind, e.key, e.value, at)));
  return entries.length;
}

// ---------- Results by source and job-site system ----------
// The job-site system behind a job link, from its address.
const APPLYDESK_SYSTEMS = [['Greenhouse', /(?:^|\.)greenhouse\.io$/], ['Lever', /(?:^|\.)lever\.co$/], ['Ashby', /(?:^|\.)ashbyhq\.com$/],
  ['Workday', /(?:^|\.)(?:myworkdayjobs\.com|myworkdaysite\.com|workday\.com)$/], ['Workable', /(?:^|\.)workable\.com$/], ['Personio', /(?:^|\.)personio\.(?:de|com)$/],
  ['SmartRecruiters', /(?:^|\.)smartrecruiters\.com$/], ['Teamtailor', /(?:^|\.)teamtailor\.com$/], ['iCIMS', /(?:^|\.)icims\.com$/], ['Taleo', /(?:^|\.)taleo\.net$/],
  ['SuccessFactors', /(?:^|\.)successfactors\.(?:com|eu)$/], ['LinkedIn', /(?:^|\.)linkedin\.com$/], ['Indeed', /(?:^|\.)indeed\.(?:com|ie)$/]];
function applydeskSystemOf(url) {
  const host = applydeskHostOf(url);
  if (!host) return 'Unknown';
  return APPLYDESK_SYSTEMS.find(([, re]) => re.test(host))?.[0] || 'Employer site';
}
const APPLYDESK_SOURCE_NAMES = ['Greenhouse', 'Ashby', 'Lever', 'Workday', 'Workable', 'Personio', 'Recruitee', 'Teamtailor', 'BambooHR', 'Breezy', 'HireHive', 'HiBob', 'Amazon Jobs', 'Google Careers', 'TikTok Careers',
  'LinkedIn', 'Indeed', 'Firecrawl', 'Career page', 'GradHarbour'];
// The source an agent sends with a match: one of the known names (any case), else "Other". Missing: null.
function applydeskSourceName(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 40) fail(422, 'Send source as up to 40 characters.');
  return APPLYDESK_SOURCE_NAMES.find((name) => name.toLowerCase() === value.trim().toLowerCase()) || 'Other';
}

const RESULTS_DAYS = 90;
async function applydeskResults(env, user) {
  const db = env.DB;
  const since = new Date(Date.now() - RESULTS_DAYS * 86400000).toISOString();
  // Counted by the database for each source and site: at 20,000 roles the counting alone took more time than the plan gives a request.
  // Counted by whether it was ever reached: an interview that became an offer or a no was still an interview (QA 23 Dec 2026).
  // An offer counts as an interview too, and so does an employer's message: the same rule as Overview and Reporting (firstReachSql).
  const { list } = readTogether(db);
  const [rows, reasons] = await Promise.all([
    list(`SELECT source, site, COUNT(*) AS found, COUNT(CASE WHEN decision = 'approved' THEN 1 END) AS approved, COUNT(CASE WHEN decision = 'declined' THEN 1 END) AS declined,
        COUNT(status) AS applied, COUNT(interviewAt) AS interviews, COUNT(offerAt) AS offers, COUNT(CASE WHEN status = 'rejected' THEN 1 END) AS rejected
      FROM (SELECT m.source, substr(m.url, 1, instr(substr(m.url || '/', 9), '/') + 7) AS site, m.decision, a.status, ${firstReachSql('interview')} AS interviewAt, ${firstReachSql('offer')} AS offerAt
        FROM matches m LEFT JOIN applications a ON a.match_id = m.id WHERE m.created_at >= ?) GROUP BY source, site`, since),
    list(`SELECT COALESCE(NULLIF(decline_reason, ''), 'not-recorded') AS reason, COUNT(*) AS count FROM matches WHERE created_at >= ? AND decision = 'declined' GROUP BY 1`, since),
  ]);
  const tally = (keyOf) => {
    const groups = new Map();
    for (const row of rows) {
      const name = keyOf(row);
      const g = groups.get(name) || { name, found: 0, approved: 0, declined: 0, applied: 0, interviews: 0, offers: 0, rejected: 0 };
      for (const what of ['found', 'approved', 'declined', 'applied', 'interviews', 'offers', 'rejected']) g[what] += row[what];
      groups.set(name, g);
    }
    return [...groups.values()].sort((a, b) => b.found - a.found || a.name.localeCompare(b.name));
  };
  return json({ since: since.slice(0, 10), days: RESULTS_DAYS,
    bySource: tally((row) => row.source || 'Not recorded'), bySystem: tally((row) => applydeskSystemOf(row.site)),
    declineReasons: reasons.map(({ reason, count }) => ({ reason, label: APPLYDESK_DECLINE_REASONS[reason] || 'Not recorded', count })).sort((a, b) => b.count - a.count) });
}
