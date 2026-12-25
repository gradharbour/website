// The words of the emails to people who hire (server/outreach.mjs sends them). Rules write them, no tool and no model: the same choice gives the same text, and what the
// team saw before "Start" is what goes out. They are in the customer's name, first person. A sentence whose field is empty falls out, nothing is guessed.
// Under each one stand the last lines, which the law asks for: who holds the address, from where, since when, and how to say no. The server adds them and nobody changes them.
const OUTREACH_KINDS = { applied: 'About a sent application', role: 'About an open job', open: 'Open application', follow: 'Follow-up' };
const OUTREACH_WORDINGS = {
  applied: [
    { subject: 'my {role} application', body: 'I applied for the {role} job at {company} on {day}. {result} Are you the right person to ask about the next step?' },
    { subject: '{role} application, one question', body: 'On {day} I sent my application for the {role} job at {company}. {result} Could you tell me who looks after it?' },
    { subject: 'question about the {role} job', body: '{company} has had my application for the {role} job since {day}. {result} Is there anything else you need from me?' },
  ],
  role: [
    { subject: '{role} at {company}', body: '{company} is looking for a {role}: {advert}. That is the kind of work I am looking for. {result} Could we talk for ten minutes, or is somebody else better to ask?' },
    { subject: 'your {role} job', body: 'I saw the {role} job at {company}: {advert}. {result} Would a short call make sense, or should I write to somebody else?' },
    { subject: 'the {role} job, a short question', body: 'The {role} job at {company} fits what I am looking for: {advert}. {result} Who is the right person to talk to about it?' },
  ],
  open: [
    { subject: 'open application, {field}', body: 'I am looking for work in {field} in {place}. {result} Is there a job coming up where that would help?' },
    { subject: 'work in {field} at {company}', body: 'I would like to work in {field} at {company}. {result} Do you expect to hire in the next months?' },
    { subject: 'looking for work in {field}', body: 'I live in {place} and I am looking for work in {field}. {result} Who at {company} should I ask about openings?' },
  ],
  follow: [
    { subject: '', body: 'I wrote on {day}: "{subject}". Is it still open, or is somebody else better to ask?' },
    { subject: '', body: 'My email of {day} was called "{subject}". Did it reach the right person?' },
    { subject: '', body: 'I wrote to you on {day}: "{subject}". Could you point me to the right person?' },
  ],
};
const OUTREACH_FIELD_NAMES = { people: 'human resources', customer: 'customer support', sales: 'sales', marketing: 'marketing', finance: 'finance', data: 'data', design: 'design', product: 'product', engineering: 'engineering', legal: 'legal work', operations: 'operations' };

// Texts from outside go into a sentence or a subject: one line, no control characters, no marks that belong to our fields.
const outreachLine = (text, max = 200) => String(text ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// A long title ends at its first bracket, dash or bar.
const outreachRole = (title) => outreachLine(title, 160).split(/\s*[([|\u2013\u2014]|\s+-\s+|\s*\/\/\s*/)[0].trim().slice(0, 60);
let outreachDayWords = null; // made once: a round writes 500 days
const outreachDay = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || '') ? (outreachDayWords ||= new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'long', timeZone: 'UTC' })).format(new Date(iso.slice(0, 10) + 'T12:00:00Z')) : '');

// "Hello Nora," only from a first name that is certain: its own column, or a plain "First Last".
const OUTREACH_NO_NAME = /\b(?:hr|team|jobs?|careers?|recruit\w*|talent|hiring|department|office|admin|info|dr|mr|mrs|ms|miss|prof\w*|sir|the)\b/i;
function outreachFirstName(first, full) {
  const own = outreachLine(first, 60), name = own || (/^[^,]+$/.test(full || '') ? outreachLine(full, 120).split(' ')[0] : '');
  if (!name || (!own && outreachLine(full, 120).split(' ').length < 2)) return '';
  return OUTREACH_NO_NAME.test(own ? own : full) || !/^\p{Lu}[\p{L}'\u2019-]{1,30}$/u.test(name) ? '' : name;
}

// fields: { first, role, company, day, advert, field, place, result, name, mailbox, subject }. Returns { subject, body } without the last lines.
function outreachFill(wording, fields) {
  const value = (key) => outreachLine(fields[key], key === 'advert' ? 500 : 220);
  const fill = (text) => text.replace(/\b([Aa]) \{role\}/g, (all, a) => a + (/^[aeiou]/i.test(value('role')) ? 'n' : '') + ' {role}').replace(/\{(\w+)\}/g, (all, key) => value(key));
  const empty = (text) => [...text.matchAll(/\{(\w+)\}/g)].some(([, key]) => !value(key));
  const sentences = (wording.body.match(/\{result\}|[^.?!\n]+[.?!]+/g) || [wording.body]).map((one) => one.trim()).filter((one) => one && !empty(one)).map(fill);
  return { subject: empty(wording.subject) ? fill(wording.subject.replace(/\{(\w+)\}/g, (all, key) => (value(key) ? all : ''))).replace(/[\s,]+$/, '') : fill(wording.subject),
    body: ['Hello' + (value('first') ? ' ' + value('first') : '') + ',', sentences.join(' '), [value('name'), value('mailbox')].filter(Boolean).join('\n')].join('\n\n') };
}

// The last lines. firm: { name, address, legal }. Where we have the address from stands in words, its exact link stands behind ours.
function outreachLastLines({ firm, sourceUrl, sourceOn, link }) {
  let from = '';
  try { const url = new URL(sourceUrl); from = (/career|job|vacanc|recruit/i.test(url.pathname) ? 'the careers page of ' : 'a page of ') + url.hostname.replace(/^www\./, ''); } catch { from = ''; }
  return `\n\n--\n${[firm.name, firm.legal, firm.address].map((part) => outreachLine(part, 300)).filter(Boolean).join(', ')}, helps me with my applications and holds your work contact.${from ? ` We have it from ${from}${sourceOn ? ` (${outreachDay(sourceOn)} ${sourceOn.slice(0, 4)})` : ''}.` : ''}`
    + ` About your data, or no more emails: ${link} Or answer "no" and you will not get another one.`;
}

// ---------- The check, when a text is written and when somebody changes it ----------
const OUTREACH_NEVER = ['i hope this email finds you well', 'i am writing to express', 'just checking in', 'at your earliest convenience', 'excited', 'thrilled', 'passionate', 'delighted', 'leverage', 'synergy', 'spearheaded', 'delve', 'seamless',
  'robust', 'dynamic', 'cutting-edge', 'results-driven', 'impactful', 'pivotal'];
const OUTREACH_PRIVATE = /\b(?:visas?|permits?|stamp\s?[1-6]\w?|sponsorship|right to work|work authori[sz]ation|residence|nationality|years old|my age|pregnan\w*|disab\w*|illness|medical condition|my health)\b/i;
// How the team works is not for employers. "I automated a report" is a skill of the customer and stays.
const OUTREACH_TOOLS = /\b(?:applyjet|apply\sdesk|scrape studio|ats hound)\b|\b(?:this|an?) automat(?:ed|ic) (?:e-?mail|message|application)\b(?=\s*(?:[.,;:!?]|$|from\b|sent\b))|\b(?:e-?mail|message|application|letter|text)\b[^.!?\n]{0,30}\b(?:by|from) (?:an? |our |the )?(?:ai|artificial intelligence|software|bot|robot|chatgpt|tool|system|automation)\b|\b(?:our|an?|the|this|my) (?:ai|software|tool|bot|robot|system)\b[^.!?\n]{0,20}\b(?:(?:wrote|writes|sent|sends) (?:this|you|it)|appl(?:ied|ies) (?:for|on behalf))\b/i;
const outreachEscape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const OUTREACH_NEVER_SAY = new RegExp('(?<![\\p{L}\\p{N}])(?:' + OUTREACH_NEVER.map(outreachEscape).join('|') + ')(?![\\p{L}\\p{N}])', 'giu');
// The full names of all other customers, by their first word: a text of 120 words is compared with 200 names in 120 steps. A first name alone is no reason, because the
// person it goes to may be called the same.
const outreachNameWords = (text) => String(text || '').toLowerCase().match(/[\p{L}\p{N}'\u2019-]+/gu) || [];
function outreachNames(names) {
  const map = new Map();
  for (const words of names.map(outreachNameWords)) if (words.length > 1) map.set(words[0], [...(map.get(words[0]) || []), words]);
  return map;
}
const outreachNamed = (text, names, self) => { const own = outreachNameWords(self).join(' '), words = outreachNameWords(text); return words.some((word, at) => names.get(word)?.some((name) => name.join(' ') !== own && name.every((part, index) => words[at + index] === part))); };
const outreachWords = (text) => text.split(/\s+/).filter(Boolean).length;
// text: { subject, body } with the last lines. facts: { step, last, lines: [what the numbers may come from], names: [job and company, whose words are not ours], mailbox, links: [advert, our link], others: outreachNames of
// the customers, self: this one's own name, file }. Returns what is wrong, in words for the team; an empty list is a good text.
function outreachCheck({ subject, body }, facts) {
  const wrong = [], say = (words) => { if (!wrong.includes(words)) wrong.push(words); };
  if (facts.last && !body.endsWith(facts.last)) say('The last lines were changed');
  const own = facts.last && body.endsWith(facts.last) ? body.slice(0, -facts.last.length) : body, whole = subject + '\n' + own;
  if (!subject.trim() || /[\r\n]/.test(subject)) say('The subject is missing');
  if (subject.length > 60) say('The subject has more than 60 letters');
  if (outreachWords(own) > (facts.step === 2 ? 110 : 120)) say('The text has more than ' + (facts.step === 2 ? 110 : 120) + ' words');
  if (/[\u2013\u2014]/.test(whole)) say('Take out the long dash');
  if (/[[\]{}<>]/.test(whole)) say('A bracket or an empty field is left');
  const links = (body.match(/https?:\/\/[^\s"<>]+/gi) || []).map((link) => link.replace(/[.,;:]+$/, '')), allowed = (facts.links || []).filter(Boolean);
  if (links.some((link) => !allowed.includes(link)) || /\bwww\.|\bmailto:/i.test(own.replace(/https?:\/\/\S+/gi, ''))) say('A link in it is not the advert');
  if (links.length > 2) say('More than two links');
  for (const address of whole.match(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g) || []) if (address.replace(/\.+$/, '').toLowerCase() !== String(facts.mailbox || '').toLowerCase()) say('An address in it is not the customer’s');
  // The words of the job and the company are theirs: "Dynamic Systems Ltd" and "Sponsorship Manager" are names, not our style.
  let plain = whole.replace(/https?:\/\/\S+/gi, ' ');
  for (const name of [...(facts.names || [])].filter(Boolean).sort((a, b) => b.length - a.length)) plain = plain.replace(new RegExp(outreachEscape(name), 'gi'), ' ');
  for (const problem of copyProblems(plain, 'email')) say(problem);
  for (const [words] of plain.matchAll(OUTREACH_NEVER_SAY)) say('Do not write "' + words.toLowerCase() + '"');
  if (OUTREACH_PRIVATE.test(plain)) say('No word about a visa, a permit, age or health');
  if (OUTREACH_TOOLS.test(plain)) say('No word about our tools, a robot or an automatic email');
  if (!facts.file && /\b(?:attached|attachment|attaching|enclosed)\b/i.test(plain)) say('It says something is attached, and there is no file');
  const known = new Set((facts.lines || []).join(' ').match(/\d+/g) || []);
  for (const number of whole.replace(/https?:\/\/\S+/gi, ' ').replaceAll(facts.mailbox || '\u0000', ' ').match(/\d+/g) || []) if (!known.has(number)) say('The number ' + number + ' stands in none of the facts');
  if (facts.others?.size && outreachNamed(whole, facts.others, facts.self)) say('It names another customer');
  return wrong;
}

// Which of the three wordings a customer has: always the same one, and at one company never the one of another customer (taken).
function outreachWordingOf(settings, kind, customerId, taken = []) {
  const own = [0, 1, 2].map((index) => ({ ...OUTREACH_WORDINGS[kind][index], ...(settings.wordings?.[kind]?.[index] || {}) }));
  const start = [...String(customerId)].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % 3;
  const index = [0, 1, 2].map((step) => (start + step) % 3).find((one) => !taken.includes(one)) ?? start;
  return { ...own[index], index };
}
