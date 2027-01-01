// Texts that are changed by voice (docs/VOICE.md): "replace cold calls with outbound calls", "delete the last sentence", "add SQL to the skills", "the subject is …". What is meant is found
// here, and what the text is afterwards. No AI, no server and no page: staff-app-voice.js reads the fields and writes them, and server/check-app-voice.mjs reads this file without a browser.
//
// meant(said, world) -> { act, … } or null: everything of staff-app-words.js, and besides
//   { act: 'edit', how: 'replace' | 'cut' | 'add' | 'set' | 'case' | 'move', … }   a change of a text
//   { act: 'field', name, value }                                               one field, by its name: a choice, a day, a number, a tick or words
//   { act: 'change', about }                                                     open what can be changed: "change the email to Aldermoor", "edit the headline"
//   { act: 'save' } { act: 'redo' } { act: 'recite' } { act: 'dictate', on }         keep it, once more, read it to me, write down what I say
//   { act: 'wish', wish, unsure }                                                a text in somebody's own words, which an AI writes. unsure: ask first
// plan(order, fields, at, last) -> { n, text, from, to, said }, { which: [{ n, from, to, words, then }], all }, { n, line, start, said }, { n, move, said } or { no, missing }.
// fields: [{ name, part, text, most, list, line, kind }], line: this field is one line of a CV.
import { fold, likeness, numberOf, understand } from '/staff-app-words.js';

// ---------- Where words stand in a text ----------
// LIKE: so alike words have to sound to be offered. SURE: so alike that nobody is asked.
const LIKE = 0.75, SURE = 0.9;
const wordsIn = (text) => [...text.matchAll(/[\p{L}\p{N}]+(?:['’.][\p{L}\p{N}]+)*|[+#%€$£&@]/gu)].map((found) => ({ from: found.index, to: found.index + found[0].length, word: fold(found[0]) || found[0] }));
const digits = (word) => { const number = numberOf(word); return number === null || /^(?:to|too|tu|for|fore|ate|won|tree|free|sex|tin|first|second|third)$/.test(word) ? word : String(number); };
const joined = (words) => words.map(({ word }) => digits(word)).join('');
// Every place where something stands that sounds like it. A place with the very same words counts more than one that is only alike.
export function places(text, said) {
  const own = wordsIn(said), all = wordsIn(text), wanted = joined(own), found = [];
  if (!own.length || !wanted) return [];
  for (let n = 0; n < all.length; n += 1) {
    let best = null;
    for (const size of new Set([own.length, own.length - 1, own.length + 1])) {
      if (size < 1 || n + size > all.length) continue;
      const here = joined(all.slice(n, n + size));
      if (Math.abs(here.length - wanted.length) > Math.max(2, wanted.length * 0.25)) continue;
      const sure = here === wanted ? 1 : wanted.length < 4 ? 0 : likeness(wanted, here);
      if (sure >= (wanted.length < 5 ? 0.84 : LIKE) && sure > (best?.sure || 0)) best = { from: all[n].from, to: all[n + size - 1].to, sure };
    }
    if (best) found.push(best);
  }
  const top = Math.max(0, ...found.map(({ sure }) => sure)), out = [];
  for (const one of found.filter(({ sure }) => sure > top - 0.02).sort((a, b) => b.sure - a.sure || a.from - b.from)) if (!out.some((other) => one.from < other.to && other.from < one.to)) out.push(one);
  return out.sort((a, b) => a.from - b.from);
}
const stands = (texts, words) => (texts || []).some((one) => places(one, words).some(({ sure }) => sure >= SURE));

// ---------- Parts of a text ----------
const UNIT = { word: 'word', words: 'word', phrase: 'word', sentence: 'sentence', sentences: 'sentence', line: 'line', lines: 'line', bullet: 'line', bullets: 'line', 'bullet point': 'line', point: 'line', row: 'line', skill: 'item', skills: 'item', item: 'item', paragraph: 'paragraph', part: 'paragraph' };
const CUTS = { word: /[^\s]+/g, sentence: /[^.!?\n]+(?:[.!?]+(?![^\s])|[.!?](?=\S)[^.!?\n]*)*[.!?]*/g, line: /[^\n]+/g, paragraph: /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g, item: /[^,;\n]+/g };
const partsOf = (text, unit) => [...text.matchAll(CUTS[unit])].map((found) => { const inner = found[0].trim(), from = found.index + found[0].indexOf(inner); return { from, to: from + inner.length }; }).filter(({ from, to }) => to > from);
const NTH = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'], ORDER = '(?<nth>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|next to last|\\d{1,2}(?:st|nd|rd|th))', MANY = { two: 2, three: 3, four: 4, five: 5, six: 6, 'couple of': 2 };
const pick = (list, nth) => (nth === 'last' ? list.at(-1) : nth === 'next to last' ? list.at(-2) : list[(NTH.indexOf(nth) > 0 ? NTH.indexOf(nth) : parseInt(nth, 10)) - 1]);
// How a letter begins and ends: what is put at its start stands behind the greeting, and what is put at its end stands before the closing words.
const HELLO = /^(?:dear|hello|hi|hey|good (?:morning|afternoon|evening|day)|to whom it may concern)\b(?!.{60})/i, BYE = /^(?:(?:best|kind|warm|kindest|warmest|many) (?:regards|wishes|thanks)|regards|yours|sincerely|best|cheers|thank you(?: and)?(?: very much)?|thanks|many thanks|with (?:kind|best) (?:regards|wishes))\b(?!.{40})/i;
const helloOf = (text) => { const [first] = partsOf(text, 'line'); return first && /\n/.test(text) && HELLO.test(text.slice(first.from, first.to)) ? first : null; };
const byeOf = (text) => { const lines = partsOf(text, 'line'); return lines.length > 1 ? lines.slice(1).slice(-4).findLast(({ from, to }) => BYE.test(text.slice(from, to))) || null : null; };

// ---------- Words that are spoken for signs ----------
const SIGNS = [[/\s*\b(?:new|next) paragraph\b\s*/gi, '\n\n'], [/\s*\b(?:new|next) line\b\s*/gi, '\n'], [/\s+(?:comma)\b/gi, ','], [/\s+(?:full stop|period)(?=\s*(?:$|\n))/gi, '.'], [/\s+full stop\b/gi, '.'], [/\s+question mark\b/gi, '?'], [/\s+exclamation (?:mark|point)\b/gi, '!'],
  [/\s+semi ?colon\b/gi, ';'], [/\s+colon\b/gi, ':'], [/\s+hyphen\s+/gi, '-'], [/\s+(?:forward )?slash\s+/gi, '/'], [/\bopen (?:brackets?|parenthesis|parentheses)\s+/gi, '('], [/\s+close (?:brackets?|parenthesis|parentheses)\b/gi, ')'], [/(?<=\d)\s*per ?cent\b/gi, '%'], [/\s+at sign\s+/gi, '@'], [/\bopen quotes?\s+/gi, '“'], [/\s+(?:close|end) quotes?\b/gi, '”']];
const ALONE = { comma: ',', 'full stop': '.', period: '.', 'question mark': '?', 'exclamation mark': '!', 'exclamation point': '!', colon: ':', semicolon: ';', 'semi colon': ';', hyphen: '-', dash: '-' }, SIGN = '(?<sign>comma|full stop|period|question mark|exclamation (?:mark|point)|semi ?colon|colon|hyphen|dash)';
export const signed = (text) => { if (ALONE[text.trim().toLowerCase()]) return ALONE[text.trim().toLowerCase()]; let out = text; for (const [spoken, sign] of SIGNS) out = out.replace(spoken, sign); return out.replace(/([.!?]\s+|\n+)(\p{Ll})/gu, (whole, before, letter) => before + letter.toUpperCase()).trim(); };
export const bigger = (text) => text.replace(/^([^\p{L}\p{N}]*)(\p{Ll})/u, (whole, before, letter) => before + letter.toUpperCase());
// A word that is written small when something stands before it. Names stay as they are: which words are names, nobody knows here.
const smaller = (text) => text.replace(/^(?:the|a|an|we|my|our|this|that|it|you|they|he|she|in|on|at|as|for|with|when|while|there|your|their|these|those|after|before|since|during|and|but|could|would|can|if)\b/i, (word) => word.toLowerCase());
const INTRO = /^(?:by the way|also|however|finally|in addition|at the moment|currently|besides|therefore|first of all|first|unfortunately|luckily|today|in short|as discussed|as you know|since then|at present)$/i;
const QUESTION = /^(?:could|can|would|will|do|does|did|is|are|am|may|shall|should|have|has)\s+(?:i|you|we|they|he|she|it|there|the|this|that|my|your|our|anyone|somebody)\b|^(?:what|when|where|who|why|how|which)\b/i;
// New words for a whole part, as the old ones stood there: with a big letter, and with a sign at the end if there was one.
function dressed(old, by, unit) {
  if (unit === 'word' || unit === 'item') return by;
  const end = /([.!?,:;]+)["”’)]*$/.exec(old)?.[1] || '';
  return bigger(by) + (/[.!?,:;…]["”’)]*$/.test(by) || !end ? '' : /[.!?]/.test(end) ? (QUESTION.test(by) ? '?' : '.') : end);
}

// ---------- What was meant ----------
const POLITE = /^(?:ok(?:ay)?|hey|please|now|so|and|well|um+|uh+|then|just|(?:can|could|would|will) you(?: please)?|i want (?:you )?to|i want|i(?:'|’)?d like (?:you )?to|i would like (?:you )?to|i would like|i(?:'|’)?d like|let(?:'|’)?s|let us)[\s,]+(?=\S)/i, AFTER = /(?<!\b(?:many|with|add|write|say|put|and|best|kind|to|say))[\s,]+(?:please|thanks|thank you)$/i;
const bare = (said) => { let text = said.trim().replace(/\s+/g, ' ').replace(/[.?!]+$/, ''); for (;;) { const less = text.replace(POLITE, '').replace(AFTER, ''); if (less === text) return text; text = less; } };
const THE = '(?:the |my |his |her |their |this |that |our |its )?', CALLED = '(?:word |words |phrase |name |number |text |expression )?', SAYS = '(?: that says| that reads| saying| reading| which says| with the words|:|,)?', UNITS = '(?<unit>bullet point|bullet|sentence|line|paragraph|word|skill|point|item)';
const EDIT_FIRST = /^(?:replace|swap|exchange|delete|remove|erase|take (?:out|away)|cut|drop|strike|scratch|add|insert|append|include|correct|instead of|capitali[sz]e|write|type|dictate|enter)\b/i;
const quoted = (text) => text.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim();
const called = (text) => quoted(text.replace(new RegExp(`^${THE}${CALLED}`, 'i'), ''));
// A part of a text by what it is: "the last sentence", "the first word of the second line", "the last two bullets", "the greeting", "the sentence about the notice period". Else null.
export function aimOf(said) {
  const words = said.trim(), is = (pattern) => new RegExp(`^${pattern}$`, 'i').exec(words)?.groups || null, unitOf = ({ unit }) => UNIT[unit.toLowerCase()];
  if (is('(?<all>everything|all|it all|all of it|all the text|(?:the |this )?(?:whole|entire|full|complete) (?:text|thing|e ?mail|message|letter|note|answer|line)|(?:the |this )?(?:text|e ?mail|message|letter))')) return { whole: true };
  if (is(`${THE}(?<all>greeting|salutation|opening line)`)) return { role: 'greeting' };
  if (is(`${THE}(?<all>closing(?: words| line)?|sign ?off|goodbye|regards)`)) return { role: 'closing' };
  let found = is(`${THE}${ORDER}(?: (?<many>two|three|four|five|six|couple of|\\d))? ${UNITS}s?(?: (?:of|in|from) (?<rest>.+))?`);
  // of: the name of the field or of the part it stands in, "the second bullet of Corner Books".
  if (found) { const inside = found.rest ? aimOf(found.rest) : null; return { nth: found.nth.toLowerCase(), unit: unitOf(found), ...(/^bullet/i.test(found.unit) ? { bullet: true } : {}), ...(found.many ? { many: MANY[found.many.toLowerCase()] || Number(found.many) } : {}), ...(inside ? { inside } : found.rest ? { of: found.rest } : {}) }; }
  found = is(`(?:this|that|the same) ${UNITS}`);
  if (found) return { last: true, unit: unitOf(found) };
  found = is(`${THE}${UNITS} (?:about|with|on|containing|(?:starting|beginning|ending) with|that (?:says|starts with|begins with|ends with|mentions|talks about)|where it says|saying|mentioning)\\s+(?<find>.+)`);
  return found ? { unit: unitOf(found), find: called(found.find) } : null;
}
// Where a sentence can be cut in two: "replace X with Y", at each "with". Which one it was, the text says.
const pairs = (rest, between) => [...rest.matchAll(new RegExp(`\\s+(?:${between})\\s+`, 'gi'))].map((cut) => { const whole = quoted(rest.slice(0, cut.index)), aim = aimOf(whole); return { find: called(rest.slice(0, cut.index)), whole, by: signed(quoted(rest.slice(cut.index + cut[0].length))), ...(aim ? { aim } : {}) }; }).filter(({ find, by }) => find && by);
// The name of a field, as somebody says it. -> its number, or -1.
export function fieldOf(said, fields) {
  const name = fold(said).replace(/^(?:the|my|his|her|their|this) /, '').replace(/ (?:field|box|line|text)$/, ''), rows = fields.map((field) => [field.name, field.part, ...(field.also || [])].filter(Boolean).map(fold));
  if (!name) return -1;
  const same = rows.findIndex((names) => names.includes(name));
  if (same >= 0) return same;
  const near = rows.map((names, n) => [Math.max(0, ...names.map((one, nth) => Math.max(likeness(name, one), !nth && one.split(' ').includes(name) && name.length > 3 ? 0.9 : 0))), n]).filter(([sure]) => sure >= 0.82).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  return near.length ? near[0][1] : -1;
}
// "… in the subject", "… to the skills", "… in the second line": what is meant beside the words, and the sentence without it.
function place(rest, fields, between) {
  for (const cut of [...rest.matchAll(new RegExp(`\\s+(?:${between})\\s+`, 'gi'))].reverse()) {
    const name = rest.slice(cut.index + cut[0].length), less = rest.slice(0, cut.index);
    if (fieldOf(name, fields) >= 0) return { rest: less, where: name };
    const within = aimOf(name);
    if (within && !within.whole) return { rest: less, within };
  }
  return { rest };
}
const FREE = /^(?:make|rewrite|re ?phrase|re ?word|shorten|improve|translate|simplify|polish|mention|say (?:that|something)|tell (?:them|him|her)|expand|lengthen|extend|summari[sz]e|tone|sound|use (?:simpler|better|stronger|more|less|fewer)|talk about|(?:correct|fix|check) (?:the |all )?(?:spelling|grammar|mistakes|errors|typos)|write (?:it|this|that|about|something|a (?:new|better|shorter|friendlier))|it (?:should|must) (?:be|sound)|less|more|not so|an? (?:\w+er|more|less|better) )\b/i;
const MORE = /^(?:a (?:bit|little|lot) |much |far |even |still |not (?:so|as) |less |more |fewer |shorter|longer|warmer|clearer|simpler|stronger|better|nicer|softer|bolder|calmer|friendlier|politer|something|sound|\w+ier\b)/i;
export function editOf(said, world) {
  const text = bare(said), { fields = [] } = world, wish = { act: 'wish', wish: text };
  let found;
  if (/^(?:save|save it|save (?:this|that|the (?:text|changes|email|note|answers?|cv|words))|keep it|keep (?:this|that|the changes)|check and save|done,? save(?: it)?)$/i.test(text)) return { act: 'save' };
  if (/^(?:redo|do it again|again|put it back)$/i.test(text)) return { act: 'redo' };
  if (/^(?:start )?(?:dictate|dictating|dictation|take dictation|write what i say)$/i.test(text)) return { act: 'dictate', on: true };
  if (/^(?:stop|end|finish|quit) (?:dictate|dictating|dictation|writing)$/i.test(text)) return { act: 'dictate', on: false };
  if (/^read (?:it|that|this|the (?:text|email|note|message)) (?:back|to me|again|back to me)$/i.test(text)) return { act: 'recite' };

  // Replace: X with Y, X to Y, instead of X write Y, Y and not X.
  found = /^(?:replace|swap|exchange)\s+(?<rest>.+)$/i.exec(text);
  if (found) { const { rest, ...more } = place(found.groups.rest, fields, 'in|inside'), all = /\s+everywhere$|^(?:all|every)\s+(?:of\s+)?/i, both = pairs(rest.replace(all, ''), 'with|by|for|through'); if (both.length) return both.some(({ by }) => MORE.test(by)) ? wish : { act: 'edit', how: 'replace', pairs: both, all: all.test(rest), ...more }; }
  found = /^instead of\s+(?<find>.+?)\s+(?:write|say|put|use|take)\s+(?<by>.+)$/i.exec(text) || /^(?:write|say|put|use|it (?:is|should be))\s+(?<by>.+?),?\s+(?:not|instead of|rather than)\s+(?<find>.+)$/i.exec(text);
  if (found) { const aim = aimOf(found.groups.find); return { act: 'edit', how: 'replace', pairs: [{ find: quoted(found.groups.find), by: signed(quoted(found.groups.by)), ...(aim ? { aim } : {}) }], all: false }; }

  // Take out.
  found = /^(?:delete|remove|erase|take (?:out|away)|cut(?: out)?|drop|strike(?: out)?|scratch)\s+(?<rest>.+)$/i.exec(text) || /^take (?<rest>.+) out$/i.exec(text);
  if (found) {
    const cut = (order) => ({ act: 'edit', how: 'cut', ...order }), whole = found.groups.rest, part = aimOf(whole);
    if (part) return cut({ aim: part, ...(part.find ? { whole_: quoted(whole) } : {}) });
    let inner = new RegExp(`^${THE}${SIGN}(?: (?<side>after|behind|before|in front of|at the end of|in) (?<find>.+))?$`, 'i').exec(whole)?.groups;
    if (inner) return cut({ sign: ALONE[inner.sign.toLowerCase()], ...(inner.find ? { find: called(inner.find), side: /^(?:before|in front of)$/i.test(inner.side) ? 'before' : 'after' } : {}) });
    if (/^(?:it|that|this|these words|what i said)$/i.test(whole)) return cut({ last: true });
    const { rest, ...more } = place(whole, fields, 'in|from|inside|out of'), aim = aimOf(rest);
    if (aim) return cut({ aim: more.within && !aim.inside ? { ...aim, inside: more.within } : aim, ...(more.where ? { where: more.where } : {}) });
    inner = /^(?:everything|all|the rest|the text) (?<side>after|before|behind|from|until|up to)\s+(?<find>.+)$/i.exec(rest)?.groups;
    if (inner) return cut({ side: /^(?:after|behind|from)$/i.test(inner.side) ? 'after' : 'before', with: /^from$/i.test(inner.side), find: quoted(inner.find), ...more });
    inner = new RegExp(`^${THE}${UNITS}s? (?<find>.+)$`, 'i').exec(rest)?.groups;
    if (inner) return cut({ unit: UNIT[inner.unit.toLowerCase()], find: quoted(inner.find), whole_: rest, ...more });
    return cut({ find: called(rest), whole_: quoted(rest), ...more });
  }

  // Capital letters: "write Aldermoor in capitals".
  found = /^(?:capitali[sz]e|capital letters? (?:for|in|on)|big letters? (?:for|in|on))\s+(?<find>.+)$/i.exec(text) || /^(?:write |put |make |spell |change |set )?(?<find>.+?)\s+(?:with (?:a )?(?:capital|big)(?: letters?)?|(?:in|to|into) (?<big>capitals|capital letters|big letters|upper ?case)|(?:in |to |into )?(?<small>small letters|lower ?case))$/i.exec(text);
  if (found) { const aim = aimOf(found.groups.find); return { act: 'edit', how: 'case', find: called(found.groups.find), to: found.groups.big ? 'upper' : found.groups.small ? 'lower' : 'first', ...(aim ? { aim } : {}) }; }

  // Put in. "Start with …" and "end with …" are the same, at that place.
  found = /^(?:start|begin|open)(?: it| the (?:text|email|message|letter))? with\s+(?<rest>.+)$/i.exec(text);
  if (found) return { act: 'edit', how: 'add', text: signed(quoted(found.groups.rest)), at: 'start' };
  found = /^(?:end|finish|close)(?: it| the (?:text|email|message|letter))? with\s+(?<rest>.+)$/i.exec(text);
  if (found) return { act: 'edit', how: 'add', text: signed(quoted(found.groups.rest)), at: 'end' };
  found = new RegExp(`^(?:add|insert|append|include|write|type|put|enter)(?: in)?\\s+(?<rest>.+)$`, 'i').exec(text);
  if (found && !/^(?:it|this|that|about|something)\b/i.test(found.groups.rest)) {
    let rest = found.groups.rest.replace(new RegExp(`^(?:an?|the|another) (?=${SIGN}\\b)`, 'i'), ''), unit = '', order = {};
    const kind = new RegExp(`^(?:(?:a|an|the|one|another|one more)\\s+)?(?:new\\s+|last\\s+)?${UNITS}${SAYS}\\s+(?<text>.+)$`, 'i').exec(rest)?.groups;
    if (kind && !/^(?:to|after|before|in|about)\b/i.test(kind.text)) { unit = UNIT[kind.unit.toLowerCase()]; rest = kind.text; }
    const beside = [...rest.matchAll(/\s+(?<side>after|before|behind|in front of|above|below|under)\s+/gi)].map((cut) => ({ side: /^(?:after|behind|below|under)$/i.test(cut.groups.side) ? 'after' : 'before', text: signed(quoted(rest.slice(0, cut.index))), find: called(rest.slice(cut.index + cut[0].length)), whole: quoted(rest.slice(cut.index + cut[0].length)) }));
    const asked = place(rest, fields, 'to|in|into|under|at the end of|at the start of|at the beginning of'), end = /\s+(?:at|to|in) the (?<at>end|bottom|beginning|start|top|front)$/i, side = /\s+at the (?:start|beginning) of\s+/i.test(rest) ? 'start' : '';
    if (asked.where || asked.within) { order = { ...(asked.where ? { where: asked.where } : { within: asked.within }), ...(side ? { at: side } : {}) }; rest = asked.rest; }
    const at = end.exec(rest)?.groups.at;
    if (at) { order.at = /^(?:end|bottom)$/i.test(at) ? 'end' : 'start'; rest = rest.replace(end, ''); }
    return { act: 'edit', how: 'add', text: signed(quoted(rest)), ...(unit ? { unit } : {}), ...(beside.length && !order.where ? { beside } : {}), ...order };
  }

  // Up or down.
  found = /^(?:move|put|bring|push)\s+(?<rest>.+?)\s+(?<to>up|down|higher|lower|to the (?:top|bottom|end|beginning|start)|(?:first|last))$/i.exec(text);
  if (found) {
    const { rest } = found.groups, to = { up: 'up', higher: 'up', down: 'down', lower: 'down', first: 'top', last: 'bottom' }[found.groups.to.toLowerCase()] || (/top|beginning|start/i.test(found.groups.to) ? 'top' : 'bottom'), aim = aimOf(rest);
    const about = new RegExp(`^${THE}(?:${UNITS} )?(?<find>.+)$`, 'i').exec(rest).groups;
    return { act: 'edit', how: 'move', to, ...(aim && !aim.whole ? { aim } : /^(?:it|this|that)$/i.test(rest) ? { aim: { last: true, unit: 'line' } } : { aim: { unit: UNIT[(about.unit || 'line').toLowerCase()], find: quoted(about.find) } }) };
  }

  // One field by its name: "the subject is …", "set the font size to 11", "font Arial", "clear the text".
  found = /^(?:clear|empty)\s+(?<name>.+)$/i.exec(text);
  if (found && fieldOf(found.groups.name, fields) >= 0) return { act: 'field', name: found.groups.name, value: '' };
  found = /^(?:tick|check|mark|(?:switch|turn) on|un ?tick|un ?check|(?:switch|turn) off)\s+(?<name>.+)$/i.exec(text);
  if (found && fieldOf(found.groups.name, fields) >= 0) return { act: 'field', name: found.groups.name, value: /^(?:un|(?:switch|turn) off)/i.test(text) ? 'off' : 'on' };
  const cuts = (rest, between) => [...rest.matchAll(new RegExp(between, 'gi'))].map((cut) => [rest.slice(0, cut.index), rest.slice(cut.index + cut[0].length)]);
  found = /^(?:set|change|make|put|turn|correct|fix)\s+(?<rest>.+)$/i.exec(text);
  for (const [name, value] of cuts(found?.groups.rest || '', '\\s+(?:to|at|on|into|as)\\s+|:\\s*')) if (value && fieldOf(name, fields) >= 0) return MORE.test(value) ? wish : { act: 'field', name, value: signed(quoted(value)) };
  for (const [name, value] of cuts(text, '\\s+(?:is|are|should be|should say|says|reads|to|equals)\\s+|:\\s*')) if (value && fieldOf(name, fields) >= 0) return MORE.test(value) ? wish : { act: 'field', name: name.replace(/^(?:set|change|make|put)\s+/i, ''), value: signed(quoted(value)) };
  if (found) {
    const { rest, ...more } = place(found.groups.rest, fields, 'in|inside'), both = pairs(rest, 'to|into'), own = both.filter(({ find, aim }) => !/^(?:it|this|that)$/i.test(find) && (aim || stands(world.texts, find)));
    if (both.some(({ by }) => MORE.test(by))) return wish;
    if (both.length && (!FREE.test(text) || own.length)) return { act: 'edit', how: 'replace', pairs: both, all: false, ...more };
  }
  if (!FREE.test(text + ' ')) {
    // A field and its value with nothing between them: "font Arial", "text size eleven".
    const words = text.split(' ');
    for (let n = Math.min(words.length - 1, 5); n > 0; n -= 1) { const name = words.slice(0, n).join(' ').replace(/^(?:set|change|make|put)\s+/i, ''); if (fields.some((field) => field.kind !== 'text' && fold(field.name) === fold(name))) return { act: 'field', name, value: words.slice(n).join(' ') }; }
    // "Next week should be next month", when those words stand there. "The second sentence should say …".
    const both = pairs(text, 'should be|should say|should read|must be|must say').filter(({ find, aim }) => aim || stands(world.texts, find));
    if (both.length) return MORE.test(both[0].by) ? wish : { act: 'edit', how: 'replace', pairs: both, all: false };
    found = /^(?:change|edit|correct|open|fix)\s+(?<about>.+)$/i.exec(text);
    return found ? { act: 'change', about: found.groups.about } : null;
  }
  return wish;
}

// Everything that can be said. What is known comes first, then a button that is called so, then a change of a text. What nothing here understands while a text is open
// is a wish for the AI. unsure: nobody asked for it plainly, so somebody has to say yes first, for a microphone hears a whole room.
const WEAK = ['type', 'hand', 'press'];
export function meant(said, world) {
  const whole = /^\s*(?:(?:hey|ok|okay) )?(?:computer|pc)\b[\s,:.]+(?<text>\S.*)$/i.exec(said); // called by its name: it is for the whole computer, not for this app
  if (whole) return { act: 'whole', text: whole.groups.text };
  const text = bare(said), short = fold(text), first = EDIT_FIRST.test(text);
  const known = first ? null : understand(said, world);
  if (known && !WEAK.includes(known.act)) return known;
  const edit = editOf(said, world), able = (world.texts || []).length > 0;
  // "Save" is the Save of the open window, and "change the headline" only opens a window: neither waits for a yes as a button would.
  if (['save', 'change'].includes(edit?.act)) return edit;
  if ((world.labels || []).includes(short) && !world.numbers) return { act: 'press', label: short, known: true };
  if (edit && (able || ['save', 'change', 'field', 'dictate', 'redo', 'recite'].includes(edit.act))) return edit;
  return known ?? (first ? understand(said, world) : null) ?? (able ? edit : null) ?? (able && text.split(' ').length > 2 ? { act: 'wish', wish: text, unsure: true } : null);
}

// Which text a wish is about: "make the second bullet shorter", "a warmer end for the summary". -> its number, or -1 when it names none
export function wishAt(said, fields, at = -1, last = null) {
  const words = bare(said).split(' ');
  for (let size = Math.min(8, words.length); size > 1; size -= 1) for (let from = 0; from + size <= words.length; from += 1) {
    const part = words.slice(from, from + size).join(' '), aim = aimOf(part), found = aim && !aim.whole ? plan({ act: 'edit', how: 'at', aim }, fields, at, last).n : /^(?:the|my|his|her|their) /i.test(part) && !aim ? fieldOf(part, fields) : -1;
    if (found >= 0) return found;
  }
  return -1;
}

// ---------- The text afterwards ----------
const starts = (text, at) => !text.slice(0, at).trim() || /[.!?\n]\s*(?:[-*•]\s*)?$/.test(text.slice(0, at));
const near = (text, from, to) => (from > 24 ? '…' : '') + text.slice(Math.max(0, from - 24), to + 24).replace(/\s+/g, ' ').trim() + (to + 24 < text.length ? '…' : '');
const short = (text) => { const one = text.replace(/\s+/g, ' ').trim(); return one.length > 60 ? one.slice(0, 57) + '…' : one; };
const over = (text, from, to, words) => ({ text: text.slice(0, from) + words + text.slice(to), from, to: from + words.length });
function put(text, from, to, said) {
  const old = text.slice(from, to), number = /^\d+$/.test(old) ? numberOf(said) : null, by = number === null ? said : String(number), loud = old.length > 2 && /\p{Lu}/u.test(old) && old === old.toUpperCase() && old !== old.toLowerCase();
  return over(text, from, to, loud && !/\p{Lu}/u.test(by.slice(1)) ? by.toUpperCase() : /^\p{Lu}/u.test(old) && starts(text, from) ? bigger(by) : by);
}
// Takes a piece out and closes the gap: with the sign, the space or the line break that belonged to it. Everything else stays as it was.
function cutOut(text, from, to) {
  let left = text.slice(0, from), right = text.slice(to);
  const begins = /(?:^|\n)[ \t]*(?:[-*•][ \t]*)?$/.test(left), sentence = starts(text, from), rest = begins && /^[ \t]*[.!?,;:]*[ \t]*(?=\n|$)/.exec(right);
  if (rest) {
    // Nothing else stands in this line, so the line goes, and one of the two gaps around it.
    left = left.replace(/[ \t]*(?:[-*•][ \t]*)?$/, ''); right = right.slice(rest[0].length);
    const before = /\n*$/.exec(left)[0].length, after = /^\n*/.exec(right)[0].length;
    left = left.slice(0, left.length - before); right = right.slice(after);
    const gap = left && right ? '\n'.repeat(Math.max(before, after)) : '';
    return { text: left + gap + right, from: left.length + gap.length, to: left.length + gap.length };
  }
  left = left.replace(/[ \t]+$/, ''); right = right.replace(/^[ \t]+/, '');
  if (/^[,;]/.test(right) && (!left || begins || /[,;]$/.test(left))) right = right.replace(/^[,;][ \t]*/, '');
  else if (/[,;]$/.test(left) && /^(?:[.!?]|\n|$)/.test(right)) left = left.slice(0, -1);
  if (sentence && /^[.!?]/.test(right)) right = right.replace(/^[.!?]+[ \t]*/, '');
  if (sentence && !right.startsWith('\n')) right = bigger(right);
  const space = left && right && !/[\n(]$/.test(left) && !/^[\n,.;:!?)%]/.test(right) ? ' ' : '';
  return { text: left + space + right, from: left.length + space.length, to: left.length + space.length };
}
// Text at the end or at the start, as somebody would write it: into a list with a comma, behind a sentence as a sentence, a bullet as the bullets there, and in a letter between greeting and closing.
function join(text, words, { list, unit: asked, start }) {
  if (list === 'lines') return join(text, words, { unit: 'line', start });
  if (!text.trim()) return { text: bigger(words), from: 0, to: words.length };
  if (!list && !asked && !/^[.,;:!?)”]$/.test(words)) {
    const hello = start ? helloOf(text) : null, bye = start ? null : byeOf(text), moved = (part, by) => ({ text: part.text, from: part.from + by, to: part.to + by });
    if (hello) {
      if (HELLO.test(words)) return over(text, hello.from, hello.to, dressed(text.slice(hello.from, hello.to), words, 'line'));
      const at = hello.to + /^\s*/.exec(text.slice(hello.to))[0].length, inner = join(text.slice(at), words, { start }), done = moved(inner, at);
      return { ...done, text: text.slice(0, at) + inner.text };
    }
    if (bye) {
      if (BYE.test(words)) return over(text, bye.from, bye.to, dressed(text.slice(bye.from, bye.to), words, 'line'));
      const body = text.slice(0, bye.from).trimEnd(), inner = join(body, words, {});
      return { ...inner, text: inner.text + text.slice(body.length) };
    }
  }
  if (/^[.,;:!?)”]$/.test(words)) { const own = text.trimEnd().replace(/[.,;:!?]$/, ''); return { text: own + words, from: own.length, to: own.length + 1 }; }
  const unit = asked || (!list && !start && (words.includes('\n') || (BYE.test(words) && /\n/.test(text))) ? 'paragraph' : ''), items = list || (unit === 'item' && /,/.test(text)), bullet = unit === 'line' || unit === 'paragraph';
  if (start) {
    if (!bullet && !items && INTRO.test(words)) { const one = bigger(words) + ', '; return { text: one + smaller(text), from: 0, to: words.length + 1 }; }
    const more = unit === 'paragraph' ? '\n\n' : bullet ? '\n' : items ? ', ' : ' ', one = bullet || !items ? bigger(words) : words, end = !items && !bullet && /[.!?]/.test(text) && !/[.!?]$/.test(one) ? (QUESTION.test(one) ? '?' : '.') : '';
    return { text: one + end + more + text, from: 0, to: one.length + end.length };
  }
  const own = text.trimEnd(), mark = /(?:^|\n)([ \t]*[-*•][ \t]+)[^\n]*$/.exec(own)?.[1] || '';
  if (bullet) { const line = (unit === 'paragraph' ? '\n\n' : '\n') + mark + bigger(words); return { text: own + line, from: own.length + line.length - words.length, to: own.length + line.length }; }
  if (items) { const more = own.replace(/[,;.]$/, '') + ', '; return { text: more + words, from: more.length, to: more.length + words.length }; }
  const whole = /[.!?]$/.test(own) || unit === 'sentence', one = whole ? bigger(words) : words, more = own + (whole && !/[.!?]$/.test(own) ? '. ' : ' '), end = whole && !/[.!?:]$/.test(one) ? (QUESTION.test(one) ? '?' : '.') : '';
  return { text: more + one + end, from: more.length, to: more.length + one.length + end.length };
}

// What is dictated follows what stands there: small behind words, big behind the end of a sentence. No sign is put that nobody said.
export function dictated(text, said) {
  const own = text.replace(/[ \t]+$/, ''), alone = /^(?:new|next) (line|paragraph)[.]?$/i.exec(said.trim());
  if (alone) return over(own, own.length, own.length, alone[1].toLowerCase() === 'line' ? '\n' : '\n\n');
  const words = signed(said), at = own.length;
  if (/^[.,;:!?)”]/.test(words)) return over(own, at, at, words);
  const piece = starts(own, at) ? bigger(words) : smaller(words), gap = !own || own.endsWith('\n') ? '' : ' ', now = over(own, at, at, gap + piece);
  return { ...now, from: at + gap.length };
}
// Two texts, as one with marks: [{ text, how: 'same' | 'gone' | 'new' }]. Texts that are too long to compare word by word are shown as one block gone and one block new.
export function changesOf(before, after) {
  const cut = (text) => text.match(/\S+\s*|^\s+/g) || [], a = cut(before), b = cut(after), same = (x, y) => x.trim() === y.trim(), out = [];
  const say = (how, text) => { if (!text) return; if (out.at(-1)?.how === how) out.at(-1).text += text; else out.push({ how, text }); };
  let front = 0, back = 0;
  while (front < a.length && front < b.length && same(a[front], b[front])) front += 1;
  while (back < a.length - front && back < b.length - front && same(a[a.length - 1 - back], b[b.length - 1 - back])) back += 1;
  const x = a.slice(front, a.length - back), y = b.slice(front, b.length - back);
  say('same', b.slice(0, front).join(''));
  if (x.length * y.length > 4e6) { say('gone', x.join('')); say('new', y.join('')); }
  else {
    const rows = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) rows[i][j] = same(x[i], y[j]) ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && same(x[i], y[j])) { say('same', y[j]); i += 1; j += 1; } else if (i < x.length && (j >= y.length || rows[i + 1][j] >= rows[i][j + 1])) { say('gone', x[i]); i += 1; } else { say('new', y[j]); j += 1; }
    }
  }
  say('same', b.slice(b.length - back).join(''));
  return out;
}

// order: what meant() gave. at: the field somebody is in, -1 for none. last: the last change { n, from, to }, for "delete that" and "this sentence".
export function plan(order, fields, at = -1, last = null) {
  if (!fields.length) return { no: 'There is no text to change here.' };
  const named = order.where ? fieldOf(order.where, fields) : -1, one = named >= 0 ? named : at >= 0 ? at : fields.length === 1 ? 0 : -1, order_ = named >= 0 ? [named] : [...new Set([...(at >= 0 ? [at] : []), ...fields.keys()])];
  if (order.where && named < 0) return { no: 'No field is called “' + order.where + '”.' };
  // The field of a part that nobody named: the one somebody is in, else the longest text.
  const base = one >= 0 ? one : fields.reduce((most, field, n) => (field.text.length > fields[most].text.length ? n : most), 0), wordsAt = ({ n, from, to }) => fields[n].text.slice(from, to);
  const done = (n, { text, from, to }, said) => (fields[n].most && text.length > fields[n].most ? { no: 'That is too long: at most ' + fields[n].most + ' characters.' } : { n, text, from: Math.min(to, from + /^\s*/.exec(text.slice(from, to))[0].length), to: text.slice(from, to).trim() ? from + text.slice(from, to).trimEnd().length : to, said });
  // The places of some words. With the article or without it: the very same words come first, then what is only alike.
  const seen = (find) => {
    const less = find.replace(/^(?:the|a|an|my|his|her|their|our|your)\s+/i, ''), out = [];
    for (const words of less === find ? [find] : [find, less]) for (const n of order_) for (const spot of places(fields[n].text, words)) out.push({ n, ...spot, whole: words === find });
    const top = Math.max(0, ...out.map(({ sure }) => sure)), best = out.filter(({ sure }) => sure > top - 0.02), whole = best.some((spot) => spot.whole) ? best.filter((spot) => spot.whole) : best, here = whole.filter(({ n }) => n === at);
    return here.length ? here : whole;
  };
  const which = (spots, work) => ({ which: spots.slice(0, 6).map((spot) => ({ ...spot, words: near(fields[spot.n].text, spot.from, spot.to), ...work(spot) })), all: spots.length > 6 ? null : spots });
  // A whole sentence, line or item around a place.
  const around = ({ n, from, to }, unit) => ({ n, ...(unit === 'word' ? { from, to } : partsOf(fields[n].text, unit).find((part) => part.from <= from && part.to >= to) || { from, to }), unit });
  const once = (spots) => [...new Map(spots.map((spot) => [spot.n + ':' + spot.from, spot])).values()];
  // The places of a part, as aimOf() names it.
  const spotsOf = (aim) => {
    if (aim.whole) return fields[base].text.trim() ? [{ n: base, from: 0, to: fields[base].text.length, unit: 'whole' }] : [];
    if (aim.role) { const spot = (aim.role === 'greeting' ? helloOf : byeOf)(fields[base].text); return spot ? [{ n: base, ...spot, unit: 'line', role: aim.role }] : []; }
    if (aim.last) return last && fields[last.n] ? [around(last, aim.unit)] : [];
    if (aim.find) return once(seen(aim.find).filter(({ sure }) => sure >= SURE).map((spot) => around(spot, aim.unit)));
    const some = (list) => (!list.length ? null : aim.many ? { ...list.at(aim.nth === 'last' ? -Math.min(aim.many, list.length) : 0), to: (aim.nth === 'last' ? list.at(-1) : list[Math.min(aim.many, list.length) - 1]).to } : pick(list, aim.nth));
    const area = aim.inside && !aim.inside.whole ? spotsOf(aim.inside)[0] : null, own = aim.of ? fieldOf(aim.of, fields) : named;
    if ((aim.inside && !aim.inside.whole && !area) || (aim.of && own < 0)) return [];
    // Every line of a CV is a field of its own: there the second line is the second field.
    if (aim.unit === 'line' && !area && fields.length > 1 && fields[own >= 0 ? own : base].line) {
      const all = [...fields.entries()].filter(([, field]) => field.line && (own < 0 || field.part === fields[own].part)), dots = aim.bullet ? all.filter(([, field]) => field.line === 'bullet') : [], found = pick(dots.length ? dots : all, aim.nth);
      return found && !aim.many ? [{ n: found[0], from: 0, to: found[1].text.length, unit: 'line' }] : [];
    }
    const list = aim.unit === 'item' && !area ? fields.findIndex((field) => field.list || /skill/i.test(field.part || field.name)) : -1, n = area ? area.n : aim.of ? own : list >= 0 ? list : base, { text } = fields[n], letter = !area && ['sentence', 'paragraph'].includes(aim.unit); // in a letter the greeting and the closing words are not counted
    const from = area ? area.from : letter ? helloOf(text)?.to ?? 0 : 0, found = some(partsOf(text.slice(from, area ? area.to : letter ? byeOf(text)?.from : undefined), aim.unit));
    return found ? [{ n, from: from + found.from, to: from + found.to, unit: aim.unit }] : [];
  };
  if (order.how === 'at') { const [spot] = spotsOf(order.aim); return spot ? { n: spot.n } : { no: 'There is no such part here.' }; }
  const missing = (aim) => (aim.role ? { no: aim.role === 'greeting' ? 'There is no greeting here.' : 'There are no closing words here.' } : aim.find ? { no: '“' + short(aim.find) + '” does not stand here.', missing: [aim.find] } : aim.last ? { no: 'Say which one.' } : aim.whole ? { no: 'There is no text yet.' } : { no: 'There is no ' + aim.nth + ' one here.' });
  const area = order.within ? spotsOf(order.within)[0] : null, inArea = (spots) => (area ? spots.filter((spot) => spot.n === area.n && spot.from >= area.from && spot.to <= area.to) : spots);
  if (order.within && !area) return missing(order.within);
  const swap = (spot, by) => { const old = fields[spot.n].text, change = spot.unit && spot.unit !== 'word' ? over(old, spot.from, spot.to, dressed(wordsAt(spot), by, spot.unit)) : put(old, spot.from, spot.to, by); return done(spot.n, change, 'Changed: “' + short(wordsAt(spot)) + '” is now “' + short(change.text.slice(change.from, change.to)) + '”.'); };
  const drop = (spot) => done(spot.n, spot.unit === 'whole' ? { text: '', from: 0, to: 0 } : cutOut(fields[spot.n].text, spot.from, spot.to), spot.unit === 'whole' ? 'The text is empty now.' : 'Taken out: “' + short(wordsAt(spot)) + '”.');

  if (order.how === 'swap') return swap(order.spot, order.by);
  if (order.how === 'drop') return drop(order.spot);
  if (order.how === 'replace') {
    for (const { find, whole, by, aim } of order.pairs) {
      let spots = inArea(seen(find));
      if (whole && whole !== find && !(spots[0]?.sure === 1)) { const more = inArea(seen(whole)); if ((more[0]?.sure || 0) > (spots[0]?.sure || 0)) spots = more; }
      // "The last sentence" is a part of the text, unless these very words stand there and a few words take their place.
      if (aim && !(spots[0]?.sure === 1 && by.split(/\s+/).length < 4)) { const parts = spotsOf(aim); if (parts.length > 1) return which(parts, (spot) => ({ then: { how: 'swap', by, spot } })); if (parts.length) return swap(parts[0], by); if (!spots.length) return missing(aim); }
      if (!spots.length) continue;
      if (order.all && spots.length > 1 && spots[0].sure >= SURE) { const { n } = spots[0], some = spots.filter((each) => each.n === n); let { text } = fields[n], here = null; for (const spot of some.toReversed()) { here = put(text, spot.from, spot.to, by); text = here.text; } return done(n, here, 'Changed in ' + some.length + ' places.'); }
      if (spots.length > 1 || spots[0].sure < SURE) return which(spots, (spot) => ({ then: { how: 'swap', by, spot } }));
      return swap(spots[0], by);
    }
    return { no: '“' + short(order.pairs[0].find) + '” does not stand here.', missing: order.pairs.map(({ find }) => find) };
  }

  if (order.how === 'cut') {
    if (order.last) { if (!last || !fields[last.n]) return { no: 'Say which words.' }; return drop(last.to > last.from ? last : around(last, 'sentence')); }
    if (order.sign) {
      const spots = order.find ? seen(order.find).filter(({ sure }) => sure >= SURE).map(({ n, from, to }) => { const { text } = fields[n], at_ = order.side === 'before' ? text.slice(0, from).trimEnd().length - 1 : to + /^\s*/.exec(text.slice(to))[0].length; return text[at_] === order.sign ? { n, from: at_, to: at_ + 1 } : null; }).filter(Boolean) : [...fields[base].text].flatMap((letter, from) => (letter === order.sign ? [{ n: base, from, to: from + 1 }] : []));
      if (!spots.length) return { no: 'No such sign stands there.' };
      const without = (spot) => done(spot.n, over(fields[spot.n].text, spot.from, spot.to, ''), 'Taken out: “' + order.sign + '”.');
      return spots.length > 1 ? which(spots, (spot) => ({ then: { how: 'cut', sign: order.sign, spot } })) : without(order.spot || spots[0]);
    }
    if (order.aim) { const spots = spotsOf(order.aim); if (spots.length > 1) return which(spots, (spot) => ({ then: { how: 'drop', spot } })); if (spots.length || !order.whole_) return spots.length ? drop(spots[0]) : missing(order.aim); }
    const find = order.find ?? order.aim.find;
    let spots = inArea(seen(find)), unit = order.unit || order.aim?.unit || 'word';
    if (order.whole_ && order.whole_ !== find && !(spots[0]?.sure === 1)) { const more = inArea(seen(order.whole_)); if ((more[0]?.sure || 0) > (spots[0]?.sure || 0)) { spots = more; unit = 'word'; } }
    if (!spots.length) return { no: '“' + short(find) + '” does not stand here.', missing: [find] };
    if (order.side) {
      const end = (n, to) => to + (/^[.!?]+/.exec(fields[n].text.slice(to))?.[0].length || 0);
      const some = spots.map(({ n, from, to, sure }) => (order.side === 'after' ? { n, from: order.with ? from : end(n, to), to: fields[n].text.length, sure } : { n, from: 0, to: from, sure })).filter((spot) => wordsAt(spot).trim());
      if (!some.length) return { no: 'Nothing stands ' + order.side + ' “' + short(find) + '”.' };
      spots = some;
    }
    else { const { sure } = spots[0]; spots = once(spots.map((spot) => around(spot, unit))).map((spot) => ({ ...spot, sure })); }
    return spots.length > 1 || spots[0].sure < SURE ? which(spots, (spot) => ({ then: { how: 'drop', spot } })) : drop(spots[0]);
  }

  if (order.how === 'add') {
    for (const { side, text, find, whole: full } of order.beside || []) {
      const words = inArea(seen(find)).filter(({ sure }) => sure >= SURE), aim = words[0]?.sure === 1 ? null : aimOf(full), [spot] = aim ? spotsOf(aim) : words;
      if (!spot) continue;
      const { n, from, to } = spot, old = fields[n].text, after = side === 'after';
      if (/^[.,;:!?-]$/.test(text)) { const at_ = after ? to : from, own = after ? /^[.,;:!?]/.exec(old.slice(to))?.[0].length || 0 : 0; return done(n, over(old, at_, at_ + own, text), 'Added: “' + text + '”.'); }
      if (aim && (spot.unit === 'line' || spot.unit === 'paragraph')) {
        if (fields[n].line) return { n, line: text, start: !after, said: 'Added: “' + short(text) + '”.' };
        const gap = spot.unit === 'paragraph' || (spot.role && /^\s*\n\s*\n/.test(old.slice(to))) ? '\n\n' : '\n', begin = old.lastIndexOf('\n', from - 1) + 1, line = (/^[ \t]*[-*•][ \t]+/.exec(old.slice(begin))?.[0] || '') + dressed('', text, 'line');
        return done(n, after ? over(old, to, to, gap + line) : over(old, begin, begin, line + gap), 'Added: “' + short(text) + '”.');
      }
      if (aim && spot.unit === 'sentence') { const one_ = dressed('.', text, 'sentence'); return done(n, after ? over(old, to, to, ' ' + one_) : over(old, from, from, one_ + ' '), 'Added: “' + short(one_) + '”.'); }
      const item = fields[n].list ? ', ' : ' ', long = !fields[n].list && text.split(/\s+/).length > 2, own = /^[.!?]+/.exec(old.slice(to))?.[0] || '';
      // Three words and more beside the end or the start of a sentence are a sentence of their own.
      const whole = long && (after ? own || /^\s*(?:\n|$)/.test(old.slice(to)) : starts(old, from)), piece = whole ? dressed('.', text, 'sentence') : !after && starts(old, from) ? bigger(text) : text, at_ = after ? to + (whole ? own.length : 0) : from, start = after ? at_ + item.length : at_;
      return done(n, { text: after ? old.slice(0, at_) + item + piece + old.slice(at_) : old.slice(0, at_) + piece + item + old.slice(at_), from: start, to: start + piece.length }, 'Added: “' + short(text) + '”.');
    }
    const words = order.text, start = order.at === 'start';
    // "Add SQL to the skills", "add a skill SQL": the field of that name, or the first one that is a list.
    const n = area ? area.n : one >= 0 && !(order.unit === 'item' && named < 0 && !fields[one].list) ? one : order.unit === 'item' ? fields.findIndex((field) => field.list || /skill/i.test(field.part || field.name)) : order.at ? base : -1;
    if (n < 0) return { no: 'Where? Say for example “add ' + short(words) + ' to the ' + (fields.find((field) => field.name)?.name || 'text').toLowerCase() + '”.' };
    if (area) { const old = fields[n].text, inner = join(old.slice(area.from, area.to), words, { list: fields[n].list, unit: order.unit, start }); return done(n, { text: old.slice(0, area.from) + inner.text + old.slice(area.to), from: area.from + inner.from, to: area.from + inner.to }, 'Added: “' + short(words) + '”.'); }
    // A line of its own beside this one. Of a part that was named it is the last line, or the first one.
    if (order.unit === 'line' && fields[n].line) return { n: named >= 0 && !start ? fields.findLastIndex((field) => field.part === fields[n].part) : n, line: words, start, said: 'Added: “' + short(words) + '”.' };
    return done(n, join(fields[n].text, words, { list: fields[n].list, unit: order.unit, start }), 'Added: “' + short(words) + '”.');
  }

  if (order.how === 'case') {
    const said_ = seen(order.find).filter(({ sure }) => sure >= SURE), spots = said_[0]?.sure === 1 || !order.aim ? said_ : spotsOf(order.aim);
    if (!spots.length) return order.aim ? missing(order.aim) : { no: '“' + short(order.find) + '” does not stand here.', missing: [order.find] };
    const { n } = spots[0], old = fields[n].text;
    let text = old;
    for (const { from, to } of spots.filter((spot) => spot.n === n)) { const words = old.slice(from, to), now = order.to === 'upper' ? words.toUpperCase() : order.to === 'lower' ? words.toLowerCase() : words.replace(/(^|\s)(\p{Ll})/gu, (whole, before, letter) => before + letter.toUpperCase()); text = text.slice(0, from) + now + text.slice(to); }
    return text === old ? { no: 'It is written so already.' } : done(n, { text, from: spots[0].from, to: spots[0].to }, 'Changed.');
  }

  if (order.how === 'move') {
    const [spot] = spotsOf(order.aim);
    if (!spot) return missing(order.aim);
    if (fields[spot.n].line) return { n: spot.n, move: order.to, said: 'Moved ' + ({ up: 'up', down: 'down', top: 'to the top', bottom: 'to the end' })[order.to] + '.' };
    const unit = order.aim.unit === 'word' || spot.role ? 'line' : order.aim.unit || 'line', { text } = fields[spot.n], hello = helloOf(text), bye = byeOf(text), all = partsOf(text, unit).filter((part) => !(hello && part.from < hello.to) && !(bye && part.to > bye.from)), from = all.findIndex((part) => part.from <= spot.from && part.to >= spot.from), to = { up: from - 1, down: from + 1, top: 0, bottom: all.length - 1 }[order.to];
    if (from < 0 || to < 0 || to >= all.length || to === from) return { no: 'It stands there already.' };
    if (unit === 'sentence' || unit === 'item') {
      const piece = text.slice(all[from].from, all[from].to).replace(/[,;]$/, ''), less = cutOut(text, all[from].from, all[from].to).text, goal = to < from ? all[to].from : all[to].to - (text.length - less.length), gap = unit === 'item' ? ', ' : ' ';
      return done(spot.n, to < from ? over(less, goal, goal, piece + gap) : over(less, goal, goal, gap + piece), 'Moved.');
    }
    const words = all.map((part) => text.slice(part.from, part.to)), between = all.map((part, n) => text.slice(part.to, all[n + 1]?.from ?? text.length)), [moved] = words.splice(from, 1), front = text.slice(0, all[0].from);
    words.splice(to, 0, moved);
    const start = front.length + words.slice(0, to).reduce((sum, word, n) => sum + word.length + between[n].length, 0);
    return done(spot.n, { text: front + words.map((word, n) => word + between[n]).join(''), from: start, to: start + moved.length }, 'Moved.');
  }
  return { no: 'That is not possible here.' };
}

// ---------- One field by its name ----------
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export function dayOf(said, today) {
  const text = fold(said), back = (days) => new Date(Date.parse(today + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
  if (/^today$/.test(text)) return today;
  if (/^yesterday$/.test(text)) return back(-1);
  if (/^tomorrow$/.test(text)) return back(1);
  const whole = /^(\d{4}) (\d{1,2}) (\d{1,2})$/.exec(text);
  if (whole) return whole[1] + '-' + whole[2].padStart(2, '0') + '-' + whole[3].padStart(2, '0');
  const month = MONTHS.findIndex((name) => text.split(' ').some((word) => word.length > 2 && name.startsWith(word))), day = Number(/\b(\d{1,2})(?:st|nd|rd|th)?\b/.exec(text)?.[1] || numberOf(text.replace(/\b(?:the|of)\b/g, '').replace(new RegExp(MONTHS.join('|')), '').trim())), year = Number(/\b(20\d{2})\b/.exec(text)?.[1] || today.slice(0, 4));
  return month < 0 || !(day >= 1 && day <= 31) ? null : year + '-' + String(month + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}
// A phone number as somebody says it: "plus 49 151 000", "zero eight seven, double five five". Groups that were said as numbers stay groups.
export function phoneOf(said) {
  const words = said.replace(/[,;]/g, ' ').trim().split(/\s+/);
  let out = '', times = 1, close = true; // close: no space before what comes next
  for (let n = 0; n < words.length; n += 1) {
    const word = words[n], plain = word.toLowerCase(), ten = /^(?:twen|thir|for|fif|six|seven|eigh|nine)ty$/.test(plain) && /^(?:one|two|three|four|five|six|seven|eight|nine)$/.test(words[n + 1]?.toLowerCase() || '');
    if (/^(?:double|triple)$/.test(plain)) { times = plain === 'double' ? 2 : 3; continue; }
    const digit = /^(?:zero|oh|o|nought)$/.test(plain) ? '0' : /^[a-z]+$/.test(plain) ? String(numberOf(ten ? plain + ' ' + words[n += 1].toLowerCase() : plain) ?? word) : word, one = /^[a-z]+$/.test(plain) && digit.length === 1;
    if (plain === 'plus') { out += '+'; close = true; continue; }
    out += (close ? '' : ' ') + digit.repeat(times);
    times = 1; close = one;
  }
  return out;
}
// A list with a comma between its things: "Berlin and Munich", "Berlin, Munich and Cologne".
export const listOf = (said) => said.split(/\s*,\s*(?:and\s+)?|\s+and\s+(?=[^,]*$)/i).filter(Boolean).join(', ');
// The choice that is meant: { value: words } or a list of [value, words].
export function optionOf(said, options) {
  const plain = (text) => fold(text).split(' ').map(digits).join(' '), wanted = plain(said).replace(/^(?:the|a|an) /, ''), number = numberOf(wanted), rows = options.map(([value, words]) => [value, plain(words)]);
  const same = rows.find(([value, words]) => words === wanted || fold(value) === wanted) || (number !== null && rows.find(([value, words]) => value === String(number) || words.split(' ').includes(String(number))));
  if (same) return same[0];
  const best = rows.map(([value, words]) => [Math.max(likeness(wanted, words), wanted.length > 3 && words.includes(wanted) ? 0.88 : 0), value]).sort((a, b) => b[0] - a[0]);
  if (best[0]?.[0] >= 0.8) return best[0][1];
  // "EU citizen" for "EU, EEA or UK citizen": all of its words stand in one choice, and in no other.
  const each = wanted.split(' '), some = each.length > 1 ? rows.filter(([, words]) => each.every((word) => words.split(' ').includes(word))) : [];
  return some.length === 1 ? some[0][0] : null;
}
