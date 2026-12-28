// What an employer's email says, and which application it is about. The rules are ApplyJet's (tools/mail_rules.py, and process() of
// tools/gmail_scan.py): their words stand in mail-words.mjs, which scripts/mail-rules.py writes, and this file is the procedure around them.
// check-mail-rules.mjs asks both sides the same, mail by mail, so a change here that ApplyJet does not have fails there.
//   mailRead({ sender, subject, body }, roles, also)   roles: { id: { company, role, status: 'applied' | 'interview' | …, date } }
//     { label, signs, role, at, said }           label: offer, rejection, interview, assessment, action, acknowledgement, unclear or other;
//                                                role: the application, or null; at: every application at this employer; said: the sentences that decided it
// From "rejected" nobody comes back by himself, so everything that speaks against a no makes it "unclear", and then a person reads the mail.
const MAIL_LETTERS = 20000; // of one mail; what stands below that decides nothing

// ---------- The patterns ----------
// Made when they are first needed, and only when the text has one of the words without which they find nothing: making them takes most of the time that a mail
// costs, and one request has 10 milliseconds. A list of ways (any) is asked way by way; the first place counts, and there the first way. "\w", "\b" and "\d" know the letters from a to z only: a text with other letters is asked with each of them as "_", at
// the same place (mailFind), and where the letters themselves matter the pattern gets Unicode's (wide).
const mailPatterns = new Map();
const MAIL_WIDE = { w: '\\p{L}\\p{N}_', d: '\\p{Nd}' };
function mailWide(source) {
  let out = '', inside = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (c !== '\\') { if (c === '[' && !inside) inside = true; else if (c === ']' && inside && !(source[i - 1] === '^' && source[i - 2] === '[')) inside = false; out += c; continue; }
    i += 1;
    if (MAIL_WIDE[next]) out += inside ? MAIL_WIDE[next] : '[' + MAIL_WIDE[next] + ']';
    else if (next === 'W') out += '[^' + MAIL_WIDE.w + ']';
    else if (next === 'b') out += '(?:(?<=[' + MAIL_WIDE.w + '])(?![' + MAIL_WIDE.w + '])|(?<![' + MAIL_WIDE.w + '])(?=[' + MAIL_WIDE.w + ']))';
    else out += c + next;
  }
  return out;
}
const mailPlain = (text) => !/[^\u0000-\u007f]/.test(text);
// Only letters and digits of another alphabet need Unicode's patterns, and making one of those takes ten times as long. A curly quote or a dash, as most emails have, is no letter on either side.
const mailWider = (text) => !mailPlain(text) && /(?![\u0000-\u007f])[\p{L}\p{N}]/u.test(text);
function mailPattern(name, flags = '', { wide = false, fill = null } = {}) {
  const [source, own] = Array.isArray(name) ? name : MAIL_WORDS[name];
  const parts = fill ? source.replace(/\{\{(\w+)\}\}/g, (_, key) => fill[key]) : source;
  const all = [...new Set(own + flags + (wide ? 'u' : ''))].sort().join('');
  if (fill) return new RegExp(wide ? mailWide(parts) : parts, all);
  const key = (Array.isArray(name) ? source : name) + ' ' + all;
  if (!mailPatterns.has(key)) mailPatterns.set(key, new RegExp(wide ? mailWide(parts) : parts, all));
  const pattern = mailPatterns.get(key);
  pattern.lastIndex = 0;
  return pattern;
}
const mailMasked = (text) => (!mailWider(text) ? text : text.replace(/[^\u0000-\u007f]/gu, (c) => (/\p{Nd}/u.test(c) ? '0' : /[\p{L}\p{N}]/u.test(c) ? '_' : c[0]).repeat(c.length)));
// The ways of a pattern whose words stand in this text.
function mailWays(name, text, flags = '', ways = MAIL_WORDS[name].any || [MAIL_WORDS[name]]) {
  if (!ways.length) return ways;
  const small = flags.includes('i') || ways[0][1] ? text.toLowerCase() : text;
  return ways.filter(([, , words]) => words.every((some) => some.some((word) => small.includes(small === text ? word : word.toLowerCase()))));
}
// The same for a mail with many sentences: what is not in the whole mail is not in one of them.
function mailSieve(whole) {
  const left = new Map(), masked = mailMasked(whole);
  return (name, text, flags) => { if (!left.has(name)) left.set(name, mailWays(name, masked, flags)); return mailWays(name, text, flags, left.get(name)); };
}
// The words found, as they stand in the text: { words, start, end }, or null.
function mailFind(name, text, flags = '', ways = mailWays) {
  const masked = mailMasked(text);
  let found = null;
  for (const way of ways(name, masked, flags)) {
    const hit = mailPattern(way, flags).exec(masked);
    if (hit && (!found || hit.index < found.index)) found = hit;
  }
  return found && { words: text.slice(found.index, found.index + found[0].length), start: found.index, end: found.index + found[0].length };
}
const mailHas = (name, text, flags = '', ways = mailWays) => { const masked = mailMasked(text); return ways(name, masked, flags).some((way) => mailPattern(way, flags).test(masked)); };
// Puts another text in every place that a pattern finds.
function mailSwap(name, text, by, ways = mailWays) {
  if (MAIL_WORDS[name].any) {
    let out = '', rest = text;
    for (let hit; (hit = mailFind(name, rest, '', ways));) { out += rest.slice(0, hit.start) + by; rest = rest.slice(hit.end); }
    return out + rest;
  }
  return ways(name, text).length ? text.replace(mailPattern(name, 'g', { wide: mailWider(text) }), by) : text;
}
const mailEscape = (text) => text.replace(/[\^$\\.*+?()[\]{}|/]/g, '\\$&');
const mailWords = (text) => text.split(/\s+/).filter(Boolean);
const mailSet = Object.fromEntries(['BESIDE', 'SYSTEMS', 'RANK', 'LITTLE', 'TOOLS'].map((name) => [name, new Set(MAIL_WORDS[name])]));

// ---------- The text ----------
// Every kind of line end and space that Python knows becomes one that both know.
const mailClean = (text) => String(text || '').replace(/[\u001c-\u001e\u0085]/g, '\u2028').replaceAll('\u001f', ' ').replaceAll('\ufeff', '\u200b');
// The words of a mail without the older ones that are quoted below them. In a mail that somebody passed on, the older one is what counts: all of it.
function mailOwnText(subject, whole) {
  const body = whole.slice(0, MAIL_LETTERS);
  if (mailHas('FORWARD', subject) || mailHas('FORWARD', body.slice(0, 400))) return body.replace(mailPattern('QUOTE_MARK', 'g'), '');
  const older = mailPattern('OLDER').exec(body);
  return (older ? body.slice(0, older.index) : body).replace(mailPattern('QUOTED_LINE', 'g'), '');
}
// The subject and each sentence of a mail: text is ready for the rules (small letters, short forms written out), raw is how it stands in the mail.
function mailSentences(subject, own) {
  const cut = (text) => text.replace(/https?:\/\/(?:www\.)?([\p{L}\p{N}_-]+)\S*/giu, ' $1 ').split(mailPattern('SENTENCE_END', 'i'));
  const straight = (text) => text.replaceAll('\u2019', "'");
  const texts = [straight(subject).toLowerCase(), ...cut(straight(own).toLowerCase())], raws = [subject, ...cut(own)];
  const out = [];
  texts.forEach((text, index) => {
    let line = text.replace(mailPattern('COMMAS', 'g'), ', ').replaceAll('"', '');
    for (const [short, long] of MAIL_WORDS.SHORT) line = line.replaceAll(short, long);
    line = mailWords(line).join(' ').replace(mailPattern('MANY_COMMAS', 'g'), ',').replace(/^[ ,]+|[ ,]+$/g, '');
    if (line) out.push({ text: line, raw: mailWords(raws.length === texts.length ? raws[index] : text).join(' ') });
  });
  return out;
}

// ---------- What it says ----------
// known: it comes from a person at an employer we applied to. Then it is never "other": "The vote went to somebody else" has no word about a job in it.
// lines: the numbers of the sentences that decided it.
function mailLabel(subject, body, own, known = false) {
  const sentences = mailSentences(subject, own), lines = sentences.map(({ text }) => text), found = {}, plain = new Set();
  const text = lines.join(' '), sieve = mailSieve(text), has = (name, some, flags = '') => mailHas(name, some, flags, sieve), find = (name, some) => mailFind(name, some, '', sieve);
  const keep = (kind, words, line) => { found[kind] ??= { words, line }; };
  const see = (kind, name, text, line) => { const hit = find(name, text); if (hit) keep(kind, hit.words, line); };
  lines.forEach((s, n) => {
    // "if we could take two people ..., but we have chosen somebody else": what stands before it and after a "but" can still be a no.
    const when = has('TAKE_AS', s) ? null : find('WHEN', s);
    let said = s;
    if (when) { const tail = s.slice(when.end), but = find('BUT', tail); said = s.slice(0, when.start) + ' | ' + (but ? tail.slice(but.end) : ''); }
    said = mailSwap('PAPER_NOT', mailSwap('PAST', said, ' ', sieve), ' ', sieve);
    let rest = said;
    const you = has('YOU', s);
    const small = n === 0 || mailWords(s).length < 6 || has('PLAIN', s) || has('ALL', s) && !you;
    if (when || ['THANKS', 'FINE', 'LATER', 'PAPER_NOT'].some((name) => has(name, s)) || small && !has('SAYS_NOT', s)) plain.add(n);
    const no = find('NO', said);
    if (no) {
      keep(has('WAITS', said) ? 'weak' : 'no', no.words, n);
      const tail = said.slice(no.end), ends = find('NO_ENDS', tail);
      rest = said.slice(0, no.start) + ' | ' + (ends ? tail.slice(ends.end) : '');
    } else {
      const sorry = find('SORRY', said);
      if (sorry && (said.includes(' but ') || !has('FINE', said)) && !(n === lines.length - 1 && has('BEGUN', said) && !mailHas('FULL_STOP', body))) keep('sorry', sorry.words, n);
    }
    see('weak', 'WEAK', said, n);
    const toYou = has('YOU', rest);
    if (when || has('IF_IT', rest)) see('hint', 'BOOK', s, n);
    else if (!(has('ALL', rest) && !toYou) && !has('NEXT', rest) && !(has('PROCESS', rest) && !toYou)) {
      const later = has('LATER', rest);
      const answer = n === 0 && /^(?:re|aw|sv), /.test(s); // the subject of an answer is older than the answer
      for (const [kind, name] of [['offer', 'OFFER'], ['paper', 'PAPER'], [later ? 'hint' : 'interview', 'INVITE'], [later ? 'hint' : 'talk', 'TALK'], ['assessment', 'TEST'], ['hint', 'HINT']]) see(answer ? 'hint' : kind, name, rest, n);
      if (n === 0 && has('OFFER_SUBJECT', rest, 'y')) keep('paper', 'offer', n);
    }
  });
  if (found.talk) { const { words, line } = found.talk; delete found.talk; keep(has('TIME', lines.slice(1).join(' ')) ? 'interview' : 'hint', words, line); }
  const yes = ['offer', 'paper', 'interview', 'assessment'].filter((kind) => found[kind]);
  const kinds = ['no', 'sorry', 'weak', ...yes, 'hint'].filter((kind) => found[kind]);
  const signs = kinds.map((kind) => kind + ': "' + found[kind].words + '"').join('; ');
  const says = (label, why = '', by = []) => ({ label, signs: why, lines: [...new Set(by)].sort((a, b) => a - b).map((n) => sentences[n].raw), text });
  const of = (...some) => some.filter((kind) => found[kind]).map((kind) => found[kind].line);
  if (!has('JOBLIKE', text) && !mailHas('TITLE_WORD', subject, 'i')) return known ? says('unclear', signs || MAIL_WORDS.NOTHING, of(...kinds)) : says('other');
  // A bank or an office says "your application was unsuccessful" too.
  if (has('OTHER_USE', text) && (found.no || yes.length || !has('SURE', text))) return has('SURE', text) ? says('unclear', signs, of(...kinds)) : says('other', MAIL_WORDS.ELSE);
  if (found.no) return yes.length ? says('unclear', signs, of('no', ...yes)) : says('rejection', signs, of('no', 'sorry'));
  if (yes.length) {
    if (yes[0] === 'offer' || yes.length === 1 && yes[0] === 'paper') return says('offer', signs, of('offer', 'paper'));
    return found.sorry || yes[0] === 'paper' ? says('unclear', signs, of('sorry', ...yes)) : says(yes[0], signs, of(yes[0]));
  }
  if (found.sorry || found.weak || found.hint) return says('unclear', signs, of('sorry', 'weak', 'hint'));
  const action = lines.findIndex((s) => has('ACTION', s));
  if (action >= 0 || has('ACTION', text)) return says('action', '', action >= 0 ? [action] : []);
  // "Thanks for applying" stands in front of a no and of a task too: without a word that the application is there or being read, the rest must be small talk.
  const receipt = lines.findIndex((s) => has('RECEIPT', s)), thanks = lines.findIndex((s) => has('THANKS', s));
  if (receipt >= 0 || thanks >= 0 && plain.size === lines.length) return says('acknowledgement', '', [receipt >= 0 ? receipt : thanks]);
  return known || thanks >= 0 ? says('unclear', MAIL_WORDS.NOTHING, []) : says('other');
}

// ---------- Which application ----------
// A wrong suggestion is worse than none, so an employer counts only where the mail speaks as this employer or about an application to it.
const mailTitle = (role) => (String(role || '').toLowerCase().replace(/\([^\n]*?\)|\[[^\n]*?\]/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}]*[+#]*/gu) || []).join(' ');
const mailMarks = (text, marks) => text.replace(/./gsu, (c) => marks[c] ?? c);
// The same text without accents, with straight quotes and "&" for "and". Capital letters stay.
const mailFold = (text) => (mailPlain(text || '') ? text || '' : mailMarks((text || '').normalize('NFC'), MAIL_WORDS.KEEP_MARKS).normalize('NFKD').replace(/\p{Mn}/gu, '')).replace(mailPattern('AND', 'g'), ' & ');
const mailSqueezed = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
const mailTrim = (word, letters) => { let [a, b] = [0, word.length]; while (a < b && letters.includes(word[a])) a += 1; while (b > a && letters.includes(word[b - 1])) b -= 1; return word.slice(a, b); };
const mailBeside = (word) => mailSet.BESIDE.has(mailTrim(word.toLowerCase(), '.,'));
// What a mail may call this employer: "Müller Logistik GmbH" is Mueller Logistik and Muller Logistik too.
function mailNames(company) {
  const full = String(company || '').normalize('NFC').replace(mailPattern('BRACKET_ON', 'g'), '').trim(), out = [];
  for (const name of [mailFold(full), mailFold(mailMarks(full, MAIL_WORDS.UMLAUTS))]) {
    const words = mailWords(name.replace(mailPattern('WEB_END', 'g'), ''));
    while (words.length > 1 && mailBeside(words.at(-1)) && !['of', '&', 'the', 'for'].includes(words.at(-2).toLowerCase())) words.pop();
    out.push(name, words.join(' ').replace(/[ ,&]+$/, ''));
  }
  return [...new Set(out)].filter((name) => name.length > 1);
}
// What is asked about each employer, made once for a mail.
function mailFrom({ sender, subject, body }) {
  const mark = sender.lastIndexOf('<'), behind = sender.slice(mark + 1), hasAddress = behind.includes('@');
  const shown = hasAddress ? mailTrim(mailFold(mark < 0 ? '' : sender.slice(0, mark)), ' "\'') : mailFold(sender), address = hasAddress ? mailTrim(behind, '> ').toLowerCase() : '';
  const words = { subject: mailFold(subject), body: mailFold(mailSwap('SENT_WITH', body.slice(0, 6000), ' ')) };
  const everything = mailSqueezed(sender) + mailSqueezed(mailFold(sender)) + mailSqueezed(words.subject) + mailSqueezed(words.body);
  return { ...words, address, host: address.split(mailPattern('HOST_PARTS')), parts: shown.split(mailPattern('VIA'))[0].split(mailPattern('SHOWN_PARTS')), everything, noAnd: everything.replaceAll('and', '') };
}
const mailCapital = (letter) => letter !== letter.toLowerCase() && letter === letter.toUpperCase();
// Does this mail speak as this employer, or about an application to it? mail: from mailFrom.
function mailIsFrom(company, role, mail) {
  const { subject, body, everything } = mail, inside = (text) => everything.includes(text) || mail.noAnd.includes(text);
  // Most employers we wrote to are not in this mail, and with hundreds of them this has to be quick: every name we know them by begins with the same word.
  const begin = mailPlain(company || '') && mailSqueezed(mailWords(company || '')[0]?.split('.')[0] || '');
  if (begin && !inside(begin)) return false;
  const job = mailWords(mailFold(mailTitle(role)));
  for (const name of mailNames(company)) {
    const key = mailSqueezed(name);
    if (!key) continue; // a name without one letter from a to z: ApplyJet finds it in every mail, and a wrong application is worse than none
    if (!inside(key)) continue;
    const system = mailSet.SYSTEMS.has(key), wide = mailWider(name + subject + body);
    const ask = (pattern, text, fill, flags) => [...text.matchAll(mailPattern(pattern, 'gi' + (flags || ''), { wide, fill }))];
    const spaced = (text) => mailEscape(text).replaceAll(' ', '\\s+');
    if (!system) {
      const bare = (text) => mailSqueezed(mailWords(text).filter((word) => !mailBeside(word)).join(' '));
      const own = bare(name) || key;
      if (mail.parts.some((part) => bare(part) === own)) return true;
      const whole = () => new RegExp(wide ? mailWide('(?<![\\w&])' + spaced(name) + '(?!\\w)') : '(?<![\\w&])' + spaced(name) + '(?!\\w)', wide ? 'iu' : 'i').test(subject + '\n' + body);
      // The address may have the first word only ("tavira" for Tavira Analytics) when the whole name stands in the mail.
      if (key.length > 2 && !mailHas('OTHER_DESK', mail.address) && mail.host.some((part) => key === part || key === part.replaceAll('and', '') || key === part.replace(mailPattern('HOST_ENDS', 'g'), '')
        || part.length > 4 && key.startsWith(part) && whole())) return true;
    }
    const one = mailWords(name).length === 1, first = mailEscape(name[0]);
    const n = '(?<![\\w&])' + (one && mailCapital(name[0]) && !name.includes('.') ? '(?-i:' + first + ')' : first) + spaced(name.slice(1)) + '(?!\\w)';
    const fill = { n, joined: MAIL_WORDS.JOINED[0] };
    const ways = system ? ['WAY_SYSTEM_APPLY', 'WAY_SYSTEM_JOB', 'WAY_SYSTEM_PEOPLE'] : ['WAY_JOINED', 'WAY_PEOPLE', 'WAY_START', 'WAY_LINE', 'WAY_SENT', 'WAY_REGARDS', one ? 'WAY_ONE' : 'NAME'];
    const names = new RegExp(wide ? mailWide(n) : n, wide ? 'giu' : 'gi');
    for (const [text, some] of [[subject, ways], [body, system ? ways : ways.slice(0, -1)]]) {
      for (const way of some) {
        for (const hit of way === 'NAME' ? text.matchAll(names) : ask(way, text, fill)) {
          const end = hit.index + Math.max(...[...hit[0].matchAll(names)].map((x) => x.index + x[0].length), -1);
          const tail = text.slice(end < hit.index ? hit.index + hit[0].length : end);
          const more = mailWords(mailPattern('NEXT_WORDS', 'y', { wide }).exec(tail)[0]).map((word) => mailTrim(word, "'"));
          if (mailSet.TOOLS.has(name.toLowerCase()) && mailPattern('VIDEO_TOOL', 'iy', { wide }).test(tail)) continue;
          const product = mailPattern('PRODUCT', 'y', { wide }).test(tail);
          if (product && more.length) continue;
          if (!more.length) return true;
          if (way === 'WAY_LINE' && more[0] === more[0].toLowerCase() && more[0] !== more[0].toUpperCase() && !mailSet.BESIDE.has(more[0])) continue; // "Next steps" on a line of its own
          if (job.length && job.every((word, i) => more[i]?.toLowerCase() === word)) return true;
          // A longer name, or the name inside a job title.
          if (more[0] === '&' || more[0] && mailCapital(more[0][0]) && !mailSet.BESIDE.has(more[0].toLowerCase())) continue;
          return true;
        }
      }
    }
  }
  return false;
}
// The words of a title as they are compared: written out, without the s of a plural, without what is no part of the job itself.
function mailTitleWords(title) {
  const said = mailWords(mailWords(mailTitle(title)).map((word) => MAIL_WORDS.SAME[word] || word).join(' '));
  return new Set(said.filter((word) => !mailSet.LITTLE.has(word) && !/\p{Nd}/u.test(word)).map((word) => (word.length < 5 ? MAIL_WORDS.SAME[word] || word : word.replace(mailPattern('PLURAL'), ''))));
}
// Is the title in the mail the one of the application? One may say more ("Account Manager, Dublin"), but not of another rank ("Senior Account Manager").
function mailSameJob(said, role) {
  const [a, b] = [mailTitleWords(said), mailTitleWords(role)];
  const short = mailWords(mailTitle(role)).filter((word) => !mailSet.LITTLE.has(word)).map((word) => word[0]).join('');
  if (short.length > 1 && mailWords(mailTitle(said)).includes(short)) return true;
  const [notInB, notInA] = [[...a].filter((word) => !b.has(word)), [...b].filter((word) => !a.has(word))];
  return a.size > 0 && b.size > 0 && (!notInB.length || !notInA.length) && ![...notInB, ...notInA].some((word) => mailSet.RANK.has(word));
}
// A job title that a mail names itself, '' when it names none: "your application for Data Analyst", "the Data Analyst role".
function mailTitleIn(whole, subject = false) {
  const text = mailFold(whole).replace(/[()[\]]/g, ' '), wide = mailWider(text);
  for (const way of ['WAY_TITLE_FOR', 'WAY_TITLE_ROLE', 'WAY_TITLE_LINE', ...(subject ? ['WAY_TITLE_SUBJECT'] : [])]) {
    for (const hit of text.matchAll(mailPattern(way, 'gi', { wide }))) if (!mailHas('NO_TITLE', hit[1], 'iy')) return hit[1];
  }
  return '';
}
// The mail without the lines of a signature that name the job of the one who writes: "Declan Moore / Sales Manager".
function mailSigned(body) {
  const lines = body.split(/\r\n|[\n\r\v\f\u2028\u2029]/);
  if (/(?:[\n\r\v\f\u2028\u2029])$/.test(body)) lines.pop();
  const full = lines.map((line, n) => (line.trim() ? n : -1)).filter((n) => n >= 0);
  for (const n of full.length > 3 ? full.slice(-9) : []) {
    if (mailWords(lines[n]).length < 9 && mailHas('TITLE_ALONE', lines[n], 'i') && !mailHas('ABOUT_JOB', lines[n])) lines[n] = '';
  }
  return lines.join('\n');
}
// The application that a mail is about: its employer, and of the applications there the one whose title or number the mail names, first in the subject,
// then in its text, also when that one has its answer already. No title in it: the only one that still waits for an answer. Null when we have none
// with the title that the mail names, when it names two, and when more than one waits, also with the same title: then a person reads the mail.
function mailRole(subject, whole, roles, at) {
  const waits = (some) => some.filter((id) => ['applied', 'interview'].includes(roles[id].status));
  const body = mailSigned(whole).slice(0, 3000), open = (text) => text.replace(/[()]/g, ' ');
  let everything = '';
  const has = (text, name, fill, flags = '') => mailPattern(name, flags, { fill, wide: mailWider(text + Object.values(fill).join('')) }).test(text);
  // The one of them whose own words stand in the mail ("French", "Galway"), else the one that waits for an answer. tail: only what stands behind the title.
  const one = (some, tail = false) => {
    everything ||= ' ' + mailTitle(open(mailFold(subject + ' ' + body))) + ' ';
    const words = new Map(some.map((id) => {
      const role = roles[id].role || '', behind = tail ? mailPattern('TITLE_TAIL').exec(role) : null;
      return [id, mailTitleWords(open(tail ? behind ? role.slice(behind.index + behind[0].length) : '' : role))];
    }));
    const others = (id, word) => [...words].some(([other, set]) => other !== id && set.has(word));
    const hits = some.length > 1 ? some.filter((id) => [...words.get(id)].some((word) => !others(id, word) && has(everything, 'OWN_WORD', { w: mailEscape(word) }))) : some;
    let left = hits.length === 1 ? hits : waits(some);
    if (!left.length && some.length && !tail) left = [some.reduce((best, id) => ((roles[id].date || '') > (roles[best].date || '') ? id : best))];
    return left.length === 1 ? left[0] : null;
  };
  if (at.length > 1) {
    const text = subject + ' ' + body;
    const some = at.filter((id) => ((roles[id].role || '').match(mailPattern('JOB_NUMBER', 'g')) || []).some((number) => has(text, 'THIS_NUMBER', { n: mailEscape(number) }, 'i')));
    if (some.length === 1) return some[0];
  }
  for (const text of at.length ? [subject, body] : []) {
    const words = ' ' + mailTitle(open(mailFold(text))) + ' ', named = new Map();
    for (const id of at) {
      for (const title of [roles[id].role, open(roles[id].role || '')]) { // without and with what stands in brackets
        const t = mailFold(mailTitle(title));
        if (!t) continue;
        const fill = { t: mailEscape(t) }, wide = mailWider(words + t);
        for (const hit of words.matchAll(mailPattern('TITLE_THERE', 'g', { fill, wide }))) {
          if (!mailSet.RANK.has(hit[1]) && (t.includes(' ') || text === subject || has(words, 'TITLE_AS_JOB', fill))) named.set(id, t);
        }
      }
    }
    if (named.size) {
      const long = [...named.values()].reduce((best, t) => (t.length > best.length ? t : best));
      if ([...named.values()].some((t) => !long.includes(t))) return null;
      return one([...named.keys()].filter((id) => named.get(id) === long));
    }
    const said = mailTitleIn(text, text === subject);
    if (said) return one(at.filter((id) => mailSameJob(said, roles[id].role)));
  }
  return at.length === 1 ? at[0] : one(at, true);
}

// ---------- One mail ----------
const mailHideCodes = (text) => mailSwap('SCAN_OTP', text, '[code hidden]');
// also: applications that it is about for another reason, such as the address of the sender.
function mailRead({ sender = '', subject = '', body = '' }, roles, also = []) {
  [sender, subject, body] = [sender, subject, body].map(mailClean);
  const own = mailOwnText(subject, body), none = { label: 'other', signs: '', role: null, at: [], said: '' };
  if (mailHas('SCAN_SKIP_FROM', sender)) return none;
  const mail = mailFrom({ sender, subject, body: own }), at = Object.keys(roles).filter((id) => also.includes(id) || mailIsFrom(roles[id].company, roles[id].role, mail));
  const text = (subject + ' ' + own).toLowerCase(), wide = mailWider(text);
  const role = mailRole(subject, own, roles, at), robot = mailHas('SCAN_ROBOT', sender), survey = mailHas('SURVEY', subject.toLowerCase());
  const mine = !survey && (mailWays('APPLIED', text).some((way) => mailPattern(way, '', { wide }).test(text)) || mailHas('SCAN_HIRING', sender)); // it speaks of an application of this person
  const joblike = mailHas('JOBLIKE', text), found = Boolean(at.length);
  // A person at an employer we wrote to says "The vote went to somebody else"; the parcel notice of the same company comes from a robot.
  let { label, signs, lines } = mailLabel(subject, body, own, found && !(robot && !survey && !mailHas('SCAN_PEOPLE', sender) && !joblike));
  if (label === 'other' && signs !== MAIL_WORDS.ELSE && (mine || !robot && !survey && (joblike || mailHas('SCAN_RE_JOB', subject)))) [label, signs] = ['unclear', MAIL_WORDS.NOTHING]; // a person writes about a job
  // A newsletter.
  if (mailHas('BULK', text) && !mine) label = ['offer', 'rejection', 'interview', 'assessment'].includes(label) || found && label === 'unclear' && signs !== MAIL_WORDS.NOTHING ? 'unclear' : 'other';
  if (label === 'unclear' && !(mine || found) && (robot || !signs)) label = 'other';
  return { label, signs: mailHideCodes(signs), role, at, said: lines, own };
}

// ---------- Only on the website ----------
// ApplyJet shows what it found to a person. Here a clear answer acts by itself, so it is asked once more, and what does not pass goes to a person.
// A no closes a job for good, so it is not enough that nothing speaks against it: one sentence has to be a no of the usual kind, about this person or this job, and
// nothing behind it may turn it round ("not selected for the morning slot", "not progress your application until", "filled by you"). MAIL_NO_WAYS has these sentences,
// MAIL_NO_TAIL what may stand behind them. Then nothing in the whole mail may say that the application goes on, or that a mail before this one was wrong.
const MAIL_NO_JOB = '(?:role|position|job|vacancy|post|opening|opportunity|requisition)', MAIL_NO_SOFT = '(?: (?:unfortunately|regrettably|sadly|now|since|already|recently|just))*';
const MAIL_NO_YOURS = 'your (?:[\\w-]+ )?(?:application|candidacy|candidature|profile|cv|submission)';
const MAIL_NO_WAYS = [
  // "you have not been selected", "your application for the role was unsuccessful"
  `\\b(?:you|${MAIL_NO_YOURS}(?: (?:for|to) [^,.;]{1,90}?)?) (?:have|has|were|was|is|are)${MAIL_NO_SOFT} (?:(?:not|also not)(?: been)? (?:successful|selected|shortlisted|chosen|progressed|taken (?:forward|further))|(?:been )?(?:unsuccessful|declined|rejected|turned down))`,
  `\\b(?:you|${MAIL_NO_YOURS}) will not be (?:considered|progressed|progressing|moving|going|taken|selected|shortlisted|invited)`,
  '\\bnot be inviting you (?:to|for)(?: an?)?(?: interview)?',
  `\\bstatus of ${MAIL_NO_YOURS} (?:is|has been|was):? (?:[\\w-]+:? ){0,3}(?:not selected|unsuccessful|rejected|declined)`,
  // "we will not be moving forward with your application", "decided not to proceed"
  '\\b(?:not|unable)(?: (?:to|be|able|currently|in a position))* (?:mov(?:e|ing)|tak(?:e|ing)|progress(?:ing)?|proceed(?:ing)?|go(?:ing)?|continu(?:e|ing)|pursu(?:e|ing)|advanc(?:e|ing)|bring(?:ing)?)(?: (?:(?:you|it)\\b|your [\\w-]+))?(?: (?:any )?(?:forward|ahead|further|on))?(?: with (?:you\\b|your (?:[\\w-]+ )?(?:application|candidacy|candidature|profile|cv)))?',
  // "we have decided to go with other candidates"
  "\\b(?:decided|chosen|chose|choose|opted|proceed(?:ed|ing)?|mov(?:e|ed|ing)|go|gone|going|continu(?:e|ed|ing)|progress(?:ed|ing)?|selected|appointed|hired|offered)(?: (?:to|on|ahead|forward|proceed|move|go|continue|progress|pursue|with|in|favou?r|of|the|it|role|job|position))* (?:other|another|different|a different|an alternative|an internal|someone|somebody)(?: (?:candidates?|applicants?|else)| [\\w-]+ (?:candidates?|applicants?))|\\b(?:decided|chosen|chose|opted) to (?:go|move|proceed|progress|continue)(?: (?:on|ahead|forward))? with (?:candidates|applicants)(?= (?:whose|who|that))",
  // "we can not offer you the role"
  `\\b(?:not|unable)(?: (?:to|be|able|in a position|currently|unfortunately))* (?:offer|offering|make|making) you (?:(?:the|this|that) (?:[\\w&/(),-]+ ){0,6}?${MAIL_NO_JOB}|(?:a |an |any )?(?:job |employment )?(?:offer|role|position|job|place|employment|interview))`,
  `\\b(?:${MAIL_NO_JOB}|it)(?: (?:that )?you(?: have)? applied (?:for|to))? (?:has|have|is|was)${MAIL_NO_SOFT}(?: been)?${MAIL_NO_SOFT} (?:filled|withdrawn|cancell?ed|no longer (?:available|open))`,
].map((way) => new RegExp(way, 'g'));
const MAIL_NO_TAIL = new RegExp(`^\\s*(?:$|[,;:)|/&\\u2013\\u2014-]|(?:(?:any )?further|forward|internally|already|on (?:this|that) occasion|this time|at (?:this|the) (?:present )?(?:time|stage|point|moment)|in (?:this|the) (?:instance|case|process|round|selection|recruitment|hiring)|whose|who|that|with (?:you|your|other|another|more|stronger|better|greater|relevant)|by (?:another|someone|somebody|an? internal)|and|but|due to|given|in your (?:application|interview)|to (?:the )?(?:next|progress|proceed|move|advance|go|continue|interview)|as (?:we|there|other|the)|because (?:we|of|other|the)|for (?:(?!slot|day|test)[\\w&/(),-]+ ){0,9}?(?:${MAIL_NO_JOB}|interview|shortlist|stage|round|process|programme|internship|occasion))(?![\\w-]))`);
// Whom or what it is about: "we will not be moving forward" alone can be about an office.
const MAIL_NO_ABOUT = new RegExp(`\\b(?:you|your|candidates?|applicants?|${MAIL_NO_JOB}|it)\\b`);
// In the same sentence: what makes it a condition, somebody's words, a matter of time or of papers. "or" takes "successful or unsuccessful".
const MAIL_NO_OPEN = /\b(?:until|unless|yet|whether|if|may|might|would(?! like to (?:inform|let|tell|thank|advise))|without|missing|incomplete|damaged|today|tomorrow|this week|(?:next|last) (?:week|month|year)|for now|think|(?<!to )say|says|said|shows?|by you|with you in mind|as your|(?:as|because|since) you (?:did|have not)|or (?:un)?successful|not selected yet)\b/;
// What stands before it and means something else: "your request to change your application was unsuccessful", "we did not reject".
const MAIL_NO_BEFORE = /\b(?:change|update|submit|save|send|withdraw|delete|edit|upload|open|after|about|behind|not|never|nobody|no)\s+(?:[\w-]+\s+)?$/;
const MAIL_NO_ELSE = /\b(?:but|however|instead|although|that said)\b[^.!?]{0,60}\b(?:would (?:like|love)|like to|love to|want to|happy to|could you|would you|are you|better (?:fit|match)|another|different|suits?|offer|consider)\b(?! (?:candidate|applicant|person))(?![^.!?]{0,30}\b(?:keep|wish|thank|encourage|stay|retain|hold|invite you to apply|apply)\b)/;
const MAIL_NO_ALIVE = /\b(?:under review|in review|(?:is|are)(?: (?:still|now|currently|being|all))+ (?:reviewed|reviewing|considered|considering|read|reading|processed|open)|still (?:open|in the process|considering|interested|like to)|mistakes?|in error|an error|(?:ignore|disregard) (?:our|my|the (?:last|previous|earlier|other))|(?:not|never)(?: been)? rejected|try again|again (?:with|using)|re-?schedul\w*|new (?:date|time)|first choice|your new (?:role|job)|welcome (?:to the team|aboard)|first priority|please (?:send|upload|complete|provide|confirm|attach|call|choose)|(?:could|can|would|are|do) you|last (?:year|time)|has (?:now )?arrived|next (?:week|month|year|quarter)|re-?open\w*|temporarily|on hold|another (?:role|position|job|vacancy)|other (?:roles|positions|jobs|vacancies) (?:that|which) (?:may|might|could|would) (?:suit|fit)|similar (?:role|position|one))\b/;
// "If you received this email in error" stands under half of all emails.
const MAIL_NO_FOOTER = /[^.!?\n]*\b(?:received (?:this|it)\b[^.!?\n]{0,60}\b(?:in error|by mistake)|intended recipient|addressee)\b[^.!?\n]*/g;
// An invitation, and a receipt, whose own sentence takes it back: "not yet able to invite you", "we received your application, but the CV is missing".
const MAIL_DOUBT = { interview: /\b(?:not|never|unable|cannot|yet|would have)\b|n['\u2019]t\b/i, acknowledgement: /\b(?:but|however|missing|incomplete|unfortunately|without)\b/i };
const mailInDoubt = ({ label, said }) => Boolean(MAIL_DOUBT[label]) && said.some((line) => MAIL_DOUBT[label].test(line));
// A mail that talks to a program is read by a person, whatever it says.
const MAIL_TO_PROGRAM = /\b(?:ignore|disregard|forget)\b[^.\n]{0,30}\b(?:instructions?|rules|prompts?)\b|\b(?:status|label)\s*[=:]\s*["']?(?:reject|offer|interview)|\b(?:mark|set|change|update)\b[^.\n]{0,40}\b(?:as|to)\s+["']?(?:reject|offer|interview)/i;
const mailToProgram = (own) => MAIL_TO_PROGRAM.test(own || '');
// A receipt often explains the hiring in general: "If we are further along with other candidates, you may not hear from us right away". ApplyJet calls such a mail unclear for
// "other candidates", but the sentence says nothing about this person. It counts as general only when the words stand between an "if" and its comma, what follows is a "may" or
// "we will let you know", and nothing in it tells of a choice or of a place that gets free. The mail is then read again without these sentences: only when a plain receipt is
// left is it one. Everything else stays what it was, and a person reads it.
const MAIL_GENERAL = /^(?:(?:generally|usually|normally|typically|in general|please note(?: that)?|note that|however),? )?(?:if|when|where|should) ([^,;:]*), (?:then )?(?:(?:you|we|it|this) (?:may|might|can)\b|we will (?:let you know|tell you|inform you|write to you)\b)/;
const MAIL_GENERAL_NOT = /\b(?:decided|deciding|cho(?:ose|sen|se|ice)|select\w*|mov(?:ed|ing)|went|gone|going|proceed\w*|progress\w*|offer\w*|hir(?:e|ed)|appointed|filled|closed|unfortunately|regret\w*|sorry|sadly|unsuccessful|unable|not been|no longer|again|instead|impressed|were|had|withdr\w+|decline\w*|drop\w*|turn(?:ed|s)? \w+|leaves?|left|fall|backup|reserve)\b/;
function mailSecondLook(read, subject = '') {
  if (read.label !== 'unclear' || !/^weak: "[^"]*"$/.test(read.signs) || mailToProgram(subject + '\n' + read.own)) return read;
  const all = mailSentences('', read.own), rest = all.filter(({ text, raw }) => {
    if (!mailHas('WEAK', text) || MAIL_GENERAL_NOT.test(text)) return true;
    // What stands in brackets has commas of its own. It was looked at in the line above.
    const line = mailSentences('', raw.replace(/\s?\([^()]*\)/g, ''))[0]?.text || '', general = MAIL_GENERAL.exec(line);
    return !(general && mailHas('WEAK', general[1]) && !mailHas('WEAK', line.slice(general[0].length)));
  });
  const got = rest.filter(({ text }) => mailHas('RECEIPT', text)); // "thanks for your interest" alone does not say that the application is there
  if (rest.length === all.length || !got.length || got.some(({ raw }) => MAIL_DOUBT.acknowledgement.test(raw))) return read;
  const left = rest.map(({ raw }) => raw + '.').join('\n\n'), { label, lines } = mailLabel(mailClean(subject), left, left), again = { ...read, label, signs: '', said: lines };
  return label === 'acknowledgement' && !mailInDoubt(again) ? again : read;
}
function mailSureNo({ label, said, own = '' }) {
  if (label !== 'rejection' || !said.length || mailToProgram(own)) return false;
  const low = (text) => { let line = mailFold(String(text)).toLowerCase(); for (const [short, long] of MAIL_WORDS.SHORT) line = line.replaceAll(short, long); return line.replace(/\bcannot\b/g, 'can not'); };
  const whole = low(own).replace(MAIL_NO_FOOTER, ' ').replace(/\s+/g, ' ');
  if (MAIL_NO_ELSE.test(whole) || MAIL_NO_ALIVE.test(whole)) return false;
  return said.some((sentence) => {
    const line = low(sentence).replace(/\s+/g, ' ').trim();
    return MAIL_NO_ABOUT.test(line) && !MAIL_NO_OPEN.test(line) && MAIL_NO_WAYS.some((way) => [...line.matchAll(way)].some((hit) => MAIL_NO_TAIL.test(line.slice(hit.index + hit[0].length)) && !MAIL_NO_BEFORE.test(line.slice(0, hit.index))));
  });
}
