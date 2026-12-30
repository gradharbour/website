// Scrape Studio inside GradHarbour, part 1 of 3: what the words of an advert say (docs/SCRAPE-STUDIO.md). Plain word matching, no database and no
// network. Its rules came from Scrape Studio and are careful in one direction: when an advert does not clearly say something, nothing is said.
//   ssPlain(html)            the readable text of an advert, one line for each paragraph
//   ssLanguages(title, text) { written, needs }: the languages it is written in, and those its job asks for besides English, as codes ("de nl", "xx": another one)
//   ssVisa(text)             'offers' or 'refuses' a work permit, or '' when it does not say so. The right to work alone says nothing about it
//   ssLevel(title, text)     intern, graduate, junior, mid, senior, lead or head, or ''
//   ssFits(place, want)      true, false, or null when a place does not say ("Remote", "2 Locations")

// ---------- From HTML to text ----------
const SS_TEXT_MAX = 12000;
const SS_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', middot: '·', hellip: '…', euro: '€', pound: '£', copy: '©', reg: '®', trade: '™',
  eacute: 'é', Eacute: 'É', aacute: 'á', Aacute: 'Á', iacute: 'í', oacute: 'ó', uacute: 'ú', egrave: 'è', agrave: 'à', ccedil: 'ç', uuml: 'ü', ouml: 'ö', auml: 'ä', Uuml: 'Ü', Ouml: 'Ö', Auml: 'Ä', szlig: 'ß', ntilde: 'ñ', oslash: 'ø', aring: 'å', zwnj: '', shy: '', ensp: ' ', emsp: ' ', thinsp: ' ' };
const ssUnescape = (text) => String(text ?? '').replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g, (all, number, hex, name) => {
  if (name) return SS_ENTITIES[name] ?? all;
  const code = number ? Number(number) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
});
const ssOne = (text) => ssUnescape(text).replace(/\s+/g, ' ').trim();
const ssLines = (text) => String(text ?? '').replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
function ssPlain(html, most = SS_TEXT_MAX) {
  let text = String(html ?? '').slice(0, 200000);
  if (text.includes('&lt;') && !text.includes('<')) text = ssUnescape(text); // Greenhouse sends its HTML escaped once more
  text = text.replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<!--[\s\S]*?(?:-->|$)/gi, ' ')
    .replace(/<\/?(?:p|br|div|li|ul|ol|h[1-6]|tr|table|section|article|header|footer|dt|dd|dl|blockquote|hr)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, ' ');
  return ssLines(ssUnescape(text).replace(/\u200b/g, '')).slice(0, most);
}

// ---------- Languages ----------
const slSet = (words) => new Set(words.split(' '));
const SL_NAMES = new Map(('en English|ga Irish Gaeilge|de German Deutsch|fr French Français Francais Francophone|es Spanish Español Castilian|it Italian Italiano|pt Portuguese Português|nl Dutch Flemish Nederlands|'
  + ' sv Swedish Svenska|da Danish Dansk|no Norwegian Norsk|fi Finnish Suomi|is Icelandic|pl Polish Polski|cs Czech|sk Slovak Slovakian|hu Hungarian|ro Romanian|bg Bulgarian|hr Croatian|'
  + ' sr Serbian|bs Bosnian|sl Slovenian Slovene|mk Macedonian|sq Albanian|el Greek|tr Turkish|ru Russian|uk Ukrainian|et Estonian|lv Latvian|lt Lithuanian|ca Catalan Catalán|ar Arabic|'
  + ' he Hebrew|fa Persian Farsi|hi Hindi|ur Urdu|bn Bengali|pa Punjabi|ta Tamil|te Telugu|kn Kannada|ml Malayalam|mr Marathi|gu Gujarati|zh Chinese Mandarin Cantonese|ja Japanese|ko Korean|'
  + ' th Thai|vi Vietnamese|id Indonesian Bahasa|ms Malay|tl Tagalog Filipino|sw Swahili')
  .split('|').map((line) => line.trim().split(' ')).map(([code, ...names]) => [code, names]));
const SL_CODE = new Map([...SL_NAMES].flatMap(([code, names]) => names.map((name) => [name.toLowerCase(), code])));
// The small words that a text in each language is full of.
const SL_COMMON = {
  en: 'the and of to in for with you your our we are is will on as be or that this an have from at by their they it who can has',
  de: 'der die und das den dem des ein eine einen einem einer mit für von zu im ist sind du wir sie auf als bei oder nicht auch werden wird deine dein ihre ihr unser unsere sowie zur zum in an',
  fr: 'le la les des et du une un vous nous votre vos notre nos pour dans est sont avec sur au aux par qui que en de ou plus être ce cette',
  es: 'el la los las y de del que en con para una un por su sus tu es son como más nuestro nuestra se o al lo a',
  it: 'il la le gli di e che per con una un del della dei delle nel nella sono siamo è come più al alla tuo nostra nostro o in a da',
  pt: 'o os as e de do da dos das que em no na para com uma um por é são mais seu sua nossa nosso ou ao você a',
  nl: 'de het een en van voor met je jij wij ons onze op te zijn is dat als aan ook niet naar of bij in jouw om we',
  sv: 'och att det som en ett för med på är av vi du till i om den har kan inte vår våra dig eller',
  da: 'og at det som en et for med på er af vi du til i om den har kan ikke vores dig eller',
  no: 'og å det som en et for med på er av vi du til i om den har kan ikke vår våre deg eller',
  fi: 'ja on ei se että sekä tai olemme kanssa meidän sinun olet ovat työ joka hyvä mukaan myös',
  is: 'og að er í á sem við um til með fyrir þú eru',
  pl: 'i w z na do się jest oraz dla nie że przez od po jak lub nasz nasze pracy o ze',
  cs: 'a v na se s je pro že do nebo jsme jsou k z o práce za které',
  sk: 'a v na sa s je pre že do alebo sme sú k z o práce za ktoré',
  hu: 'a az és egy hogy nem van is vagy meg mint valamint szükséges',
  ro: 'și şi de la în cu pe pentru un o este sunt din care sau să',
  hr: 'i u na je se za s da su ili od kao te',
  sl: 'in v na je se za z da so ali ki',
  tr: 've bir için ile bu olarak da de veya olan en',
  et: 'ja on ning või et kui meie',
  lv: 'un ir ar par no uz vai',
  lt: 'ir yra su į kad arba už mūsų',
  ca: 'i el la els les de que en amb per a una un és són',
  ga: 'agus an na ar le i is go tá',
};
const SL_IN = new Map();
for (const [code, words] of Object.entries(SL_COMMON)) for (const word of words.split(' ')) SL_IN.set(word, [...(SL_IN.get(word) || []), code]);
const SL_SCRIPTS = [['el', /[\u0370-\u03ff]/g, 1], ['ru', /[\u0400-\u04ff]/g, 1], ['he', /[\u0590-\u05ff]/g, 1], ['ar', /[\u0600-\u06ff]/g, 1], ['hi', /[\u0900-\u097f]/g, 1], ['th', /[\u0e00-\u0e7f]/g, 1], ['ko', /[\uac00-\ud7af]/g, 2],
  ['ja', /[\u3040-\u30ff]/g, 3], ['zh', /[\u4e00-\u9fff]/g, 3]];

function slWritten(text) {
  const votes = new Map(), vote = (code, n) => votes.set(code, (votes.get(code) || 0) + n);
  if (/[^\x00-\x7f]/.test(text)) {
    const odd = {};
    for (const [code, signs, weight] of SL_SCRIPTS) { const n = weight * (text.match(signs)?.length || 0); if (n) odd[code] = n; }
    if (odd.ja && odd.zh) { odd.ja += odd.zh; delete odd.zh; } // Japanese is written with Chinese signs too
    if (odd.ru && /[іїєґІЇЄҐ]/.test(text)) { odd.uk = odd.ru; delete odd.ru; }
    for (const [code, n] of Object.entries(odd)) vote(code, n / 5); // signs to words
  }
  let words = text.toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length > 1000) words = [...words.slice(0, 500), ...words.slice(-500)];
  for (let at = 0; at < words.length; at += 40) {
    const part = words.slice(at, at + 40);
    if (at && part.length < 12) break;
    const hits = new Map();
    for (const word of part) for (const code of SL_IN.get(word) || []) hits.set(code, (hits.get(code) || 0) + 1);
    let best = null;
    for (const [code, n] of hits) if (!best || n > best[1]) best = [code, n];
    if (best && best[1] >= 3 && best[1] / part.length >= 0.12) vote(best[0], part.length);
  }
  const whole = [...votes.values()].reduce((sum, n) => sum + n, 0);
  return [...votes].sort((a, b) => b[1] - a[1]).filter(([, n]) => n / whole >= 0.25).map(([code]) => code);
}

const SL_JOIN = slSet('& ( ) + , / and both either or');
const SL_SURE = slSet('b2 bilingual c1 c2 conversational fluency fluent fluently multilingual native proficiency proficient speak speaker speakers speaking speaks spoken tongue trilingual'); // before a language: it is asked for
const SL_WEAK = slSet('communication language languages oral verbal written'); // the same, when nothing follows that the word could describe: "written French" yes, "written French law" no
const SL_WEAKER = slSet('business command communicate excellent knowledge level mastery professional skills work working'); // the same, and not before "and" either: "knowledge of Irish and European law"
const SL_LIGHT = slSet('& ( ) + , / : ; a ability able additional an and another any are as at b1 be both e either european following from full fully further g good high highly in is least levels like main more'
  + ' must my near of one or other our plus professionally required skill strong such the these to two very well with your');
const SL_AFTER = slSet('b2 c1 c2 compulsory essential fluency fluent mandatory mother native necessary needed proficiency proficient required skills speaker speakers'); // "German required", "German speakers"
const SL_ENDS = slSet('! & ( ) + , . / : ; a and are as at b1 both desirable for from is language languages on or plus preferred to when will with would' + ' ' + [...SL_AFTER].join(' '));
const SL_THINGS = slSet('accounts audiences authorities banks based brands business businesses citizens client clients colleagues companies companies\' company cuisine culture customer customers developers driving'
  + ' employment entity events food gaap government headquartered hotels investors law laws listed made market markets media nationals office offices owned partners passport payroll people press'
  + ' prospects region regions regulation regulations regulatory retailers schools sites stakeholders stores students subsidiaries subsidiary suppliers tax team teams universities user users');
const SL_SPOKEN_IN = slSet('area areas audience audiences belux clients communities community countries country customers market markets population region regions territories territory users world');
const SL_TRADE = slSet('air airlines bakery bank barber barbers bbq chef chefs consulate cook cooks cuisine embassy food foods kitchen massage medicine polisher restaurant restaurants shepherd tapas wine wines');
const SL_LINKS = slSet('and or & + /');
const SL_OPTIONAL = /\b(?:nice[- ]to[- ]have|bonus|prefer(?:red|ably|ence|able)?|desir(?:able|ed)|ideal(?:ly)?|beneficial|benefit|helpful|welcomed?|advantage(?:ous)?|assets?|optional|useful|appreciated|encouraged|valued|valuable|recommended|no need|(?:a|an|is|are|as|be|big|huge|strong|real|definite|major|significant) (?:\w+ )?plus)\b/i;
const SL_MUST = /\b(?:required|mandatory|must|essential|necessary|needed|compulsory)\b/i;
const SL_NEVER = /(?:\bno\b|\bnot\b|n['’]t\b|\bnever\b|\bwithout\b)(?: \w+){0,4} (?:required|essential|necessary|needed|mandatory|prerequisite|must|requirement|need)\b/i;
const SL_OPTIONAL_PART = /nice[- ]to[- ]have|bonus|preferred|desir(?:able|ed)|even better|good to have|plus(?:es| points)|apart|stand out|would be (?:great|nice|good)|ideally|extra|advantage|you may also|not required|a plus\b/i;
const SL_OTHER_PART = /^(?:(?:key|minimum|basic|core|essential|main|job|role|required|technical|the|your|our|general) )*(?:requirements?|qualifications?|responsibilit(?:y|ies)|skills|experience|benefits?|perks|compensation|location|eligibility|profile|background|duties|criteria)(?: (?:&|and|\/) \w+| required)?$|^(?:what|who|why|how|about|where|your|our|the role)\b/i;
const SL_CUT = /(?<!languages;)(?<=[.;!?])\s+|\s[•·▪]\s|,\s+(?=(?:and |but |while )?(?:(?:good|basic|working|any|additional) )?(?:knowledge|proficiency|fluency|fluent) |\w+ (?:is|are|would be|as) (?:an? )?(?:\w+ )?(?:plus|bonus|advantage|asset|nice|desirable|preferred|beneficial))/i;
const SL_TOKEN = /[\p{L}\p{N}]+|[^\p{L}\p{N}_\s]/gu;
const SL_ALL = [...SL_CODE.keys()].sort((a, b) => b.length - a.length).join('|');
const SL_FOREIGN = new RegExp(`(?<![\\p{L}\\p{N}_])(?!english)(?:${SL_ALL})(?![\\p{L}\\p{N}_])`, 'iu');
const SL_GROUP = /\b(?:(?<nordic>nordics?|scandinavian)|european|foreign) languages?\b|\b(?<vague>second|additional|another|other|further)(?: \w+)? languages?\b/i;
const SL_MACHINE = /\b(?:programming|coding|scripting|compiled|python|java|javascript|typescript|golang|kotlin|scala|ruby|sql|php|swift|rust|c\+\+|c#)/i;
const SL_TITLE_ANY = /\b(?:(?:bi|tri|multi)[- ]?lingual|language speakers?)\b/i;
const SL_NORDIC = ['sv', 'da', 'no', 'fi'];

const slBare = (piece) => piece.replace(/(?<=[\p{L}\p{N}_])[-‐‑](?=[\p{L}\p{N}_])/gu, ' ').replace(/\band ?\/ ?or\b/gi, 'or');
// "polish" in small letters is what one does to a table.
const slTokens = (piece) => (piece.match(SL_TOKEN) || []).map((word) => (word === 'polish' ? '' : word.toLowerCase()));

// Languages named next to each other: "French, Spanish or Italian" is one chain, [first, last, codes].
function slChains(t) {
  const out = [];
  for (let i = 0; i < t.length;) {
    if (!SL_CODE.has(t[i])) { i++; continue; }
    const a = i;
    let b = i;
    for (let j = i + 1; j < t.length && (SL_CODE.has(t[j]) || SL_JOIN.has(t[j])); j++) if (SL_CODE.has(t[j])) b = j;
    const inside = t.slice(a, b + 1), names = [...new Set(inside.filter((word) => SL_CODE.has(word)).map((word) => SL_CODE.get(word)))];
    const links = new Set(inside.filter((word) => ['and', 'or', '&', '+'].includes(word)));
    if (!(names.includes('en') && links.size === 1 && links.has('or'))) out.push([a, b, names.filter((code) => code !== 'en')]); // "French or English": English is enough
    i = b + 1;
  }
  return out;
}

// Do the words around the languages t[a..b] say that somebody has to know them?
function slAsked(t, a, b) {
  let after = t.slice(b + 1, b + 9).filter((word) => word !== '(' && word !== ')');
  if (after[0] === 'language' || after[0] === 'languages') after = after.slice(1);
  const next = after[0] || '', some = (words) => after.slice(1, 4).some((word) => words.has(word));
  if (next === 'speaking') return !some(SL_SPOKEN_IN);
  if (SL_AFTER.has(next) || ((next === 'is' || next === 'are') && some(new Set(['required', 'essential', 'mandatory', 'necessary', 'needed', 'must'])))) return true;
  for (let j = a - 1; j >= 0 && j > a - 45; j--) {
    if (SL_SURE.has(t[j])) return !SL_THINGS.has(next);
    if (SL_WEAK.has(t[j]) || SL_WEAKER.has(t[j])) return (!next || SL_ENDS.has(next)) && (SL_WEAK.has(t[j]) || !SL_LINKS.has(next));
    if (!SL_LIGHT.has(t[j]) && !SL_CODE.has(t[j])) return false;
  }
  return false;
}

// Is it only nice to have? The words after it say so, then the ones before it, then the heading above it. Only close words count, because some adverts are one long line.
function slWish(piece, start, end, bonus, far = 60) {
  const before = piece.slice(Math.max(0, start - 90), start), after = piece.slice(end, end + far);
  if (SL_NEVER.test(piece.slice(Math.max(0, start - 25), end + 45))) return true;
  const must = SL_MUST.exec(after), nice = SL_OPTIONAL.exec(after) || /\bplus\W*$/.exec(piece.slice(end, end + far + 30));
  if (must || nice) return !must || Boolean(nice && nice.index < must.index);
  if (SL_MUST.test(before.slice(-60))) return false;
  return bonus || SL_OPTIONAL.test(before);
}

function slInText(text) {
  if (!SL_FOREIGN.test(text) && !/\blanguages?\b/i.test(text)) return [];
  const needs = [], vague = [];
  let optional = false;
  for (const line of text.split('\n').map((one) => one.trim()).filter(Boolean)) {
    const named = SL_FOREIGN.test(line);
    if (!named && line.length < 80 && line.split(/\s+/).length <= 9 && !'-•*·'.includes(line[0])) {
      if (SL_OPTIONAL_PART.test(line)) optional = true;
      else if (line.endsWith(':') || SL_OTHER_PART.test(line)) optional = false;
    }
    if (!named && !SL_GROUP.test(line)) continue;
    const first = /^[^:.]{0,40}[:.]/.exec(line), bonus = optional || Boolean(first && SL_OPTIONAL_PART.test(first[0])); // "Nice to have: ..." counts for its whole line
    for (const piece of line.split(SL_CUT).map(slBare)) {
      const at = [...piece.matchAll(SL_TOKEN)].map((hit) => [hit.index, hit.index + hit[0].length]), t = slTokens(piece);
      for (const [a, b, found] of slChains(t)) if (found.length && slAsked(t, a, b) && !slWish(piece, at[a][0], at[b][1], bonus)) needs.push(...found);
      const group = SL_GROUP.exec(piece);
      if (group && !SL_MACHINE.test(piece) && t.some((word) => SL_SURE.has(word)) && ((group.groups.vague || 'second').toLowerCase() === 'second' || t.includes('english')) && !slWish(piece, group.index, group.index + group[0].length, bonus, 110)) {
        vague.push(...(group.groups.nordic ? SL_NORDIC : ['xx']));
      }
    }
  }
  return needs.length ? needs : vague;
}

function slNeeded(title, text) {
  const t = slTokens(slBare(title));
  let sure = [];
  const maybe = [];
  for (const [a, b, found] of slChains(t)) {
    const next = t[b + 1] || '';
    if (slAsked(t, a, b) || next === 'language' || next === 'languages' || !/^[\p{L}\p{N}]/u.test(next)) sure.push(...found); // "(French)", "- Dutch", "Support German": nothing follows that it could describe
    else if (!SL_TRADE.has(next)) maybe.push(...found.filter((code) => code !== 'ga'));
  }
  if (!sure.length) sure = slInText(text);
  if (!sure.length && SL_TITLE_ANY.test(title)) sure = ['xx'];
  if (!sure.length && !text.trim()) sure = maybe;
  return [...new Set(sure)];
}
const ssLanguages = (title, text) => ({ written: slWritten(String(text || '')).join(' '), needs: slNeeded(String(title || ''), String(text || '')).slice(0, 10).join(' ') });

// ---------- Sponsoring a work permit ----------
// Sentence by sentence. What has nothing to do with it is taken out first: a sponsor of events or studies, "if you do not have a visa". A "not" counts only
// when it belongs to the sponsoring itself: a few words may stand between the two, and none of them may start something new, like "we", "who" or "but".
const SV_NEAR = /sponsor|\bvisas?\b|permit|h1b|skilled worker|immigration|critical skills|stamp\W?4|authori[sz]ation|blue card|skilled migrant/i; // a line without one of these says nothing
const SV_END = /(?<=[.!?])\s+|[\n;\u2022\u25cf\u25aa\u00b7]+/;
// How the rules are written: a space is whatever stands between two words, ~6 up to six words of which none starts something new (~~6 lets "who" and
// "that" pass), and a word in capitals is one of these lists.
const svR = String.raw;
const SV_LISTS = {
  NEG: svR`(?:not|cannot|can'?t|won'?t|don'?t|doesn'?t|isn'?t|aren'?t|wouldn'?t|couldn'?t|unable|never|no longer|neither|nor)`,
  WHAT: svR`(?:sponsorships?|(?:visa|permit|immigration) (?:support|assistance|help|applications?|transfers?))`,
  SPON: svR`sponsor(?:ships?|ed|ing)?`,
  VISA: svR`(?:visas?|(?:work|working|employment|residence|residency) (?:permits?|visas?|authori[sz]ation)|critical skills(?: employment)?(?: permits?| visas?)?|h1b(?: visas?)?|(?:skilled|care) worker(?: visas?)?|(?:eu )?blue cards?|(?:highly )?skilled migrant (?:permits?|visas?))`,
  KIND: svR`(?:visas?|work|working|employment|employer|company|immigration|relocation|permits?|h1b|skills|worker|card|authori[sz]ation|full)`, // what stands right before a "sponsorship" that is about work
  OF: svR`(?:a|an|any|the|for|of|to|be|by|need|needs|needing|requires?|requiring|requirement|obtain|obtaining|have|having|get|seek|seeking|visas?|work|working|permits?|employment|employers?|employer's|company|our|us|from|`
    + svR`immigration|current|currently|future|further|additional|ongoing|continued|now|or|and|in|at|this|time|h1b|green|card|critical|skills|skilled|worker|relocation|status|later|point|either|type|form|kind|such|restrictions?|`
    + svR`limitations?|based|new|uk|eu|irish|stem|opt|cpt|support|other|authori[sz]ation|long|term|full)`,
  GIVEN: svR`(?:available|offered|provided|included|on offer|supported)`,
};
const SV_GAP = svR`[^\w'.;:?]+`;
const SV_SOFT = "we|we'(?:ll|re|ve)|but|however|although|though|so|because|if|unless|otherwise";
const SV_HARD = SV_SOFT + svR`|they|who|that|which|where|whereas|while|you(?='| (?:are|can|will|have|need|must|do|live|come|get|join|may|should|require|want|would)\b)`;
// A rule becomes a pattern when it is first needed: most requests to this server read no advert.
function svRule(...rules) {
  let pattern;
  return () => (pattern ??= new RegExp(rules.map((rule) => rule.replace(/(?<![A-Z])(NEG|WHAT|SPON|VISA|KIND|OF|GIVEN)(?![A-Z])/g, (all, name) => SV_LISTS[name])
    .replace(/(~~?)(\d+) /g, (all, wave, most) => svR`(?:(?!(?:` + (wave.length === 2 ? SV_SOFT : SV_HARD) + svR`)\b)[\w']+ ){0,` + most + '}?').replaceAll(' ', SV_GAP)).join('|'), 'gi'));
}
const svHas = (rule, text) => { const pattern = rule(); pattern.lastIndex = 0; return pattern.exec(text); };
const SV_STUDY = svR`(?:stud(?:y|ies|ying|ents?)|exams?|examinations?|educat\w+|academic|college|university|tuition|masters?|degrees?|phd|mba|acca|cpa|cima|aca|cfa|cta|cips|cipd|cpe|cpd|courses?|certificat\w+|qualifications?|training|learning|memberships?)`;
const SV_FUN = svR`(?:events?|sports?|teams?|clubs?|charit\w+|festivals?|conferences?|podcasts?|schools?|athletes?|artists?|brands?|communit\w+|rugby|football|gaa)`;
const SV_OTHER = svRule(svR`\bsponsored (?:products?|brands?|display|ads?|content|posts?|links?|listings?|search|events?|articles?|messages?|by|research|trials?|stud(?:y|ies))\b`,
  svR`\b(?:executive|corporate|clinical|trials?|media|project|commercial|charity|title|${SV_FUN}|${SV_STUDY}) (?:(?:and|or) \w+ )?sponsor(?:ships?|s|ing)?\b`, svR`\bsponsorships? (?:for|of|to|towards|through|on) ~4 (?:${SV_STUDY}|${SV_FUN})\b`,
  svR`\bsponsorships? (?:sales|deals?|packages? for|partner\w*|revenue|income|inventory|manager|executive|activations?|agreements?|proposals?|assets?|budgets?|rights|contracts?|experience|background|targets?|goals?|quotas?|money|funds?|fundrais\w+|from)\b`,
  svR`\bsponsors? (?:the|a|an|our|local|any|many|various|\w+ )?(?: ?${SV_FUN}|quer\w+|audits?|visits?)\b`, svR`\bsponsors? (?:the|a|an|our|local|quer\w+|audits?|visits?)\b(?! (?:~3 )?(?:visa|work|employment|permit|critical|right|candidates?|applicants?))`);
const SV_HARMLESS = svRule(svR`\bnot (?:only|just|least|limited to|to mention)\b`, svR`\bwith or without\b`, svR`\bno (?:limits?|caps?) (?:on|to|for)\b`, svR`\bno need to worry\b`, svR`\b(?:do not|don'?t) (?:hesitate|worry|forget|miss|panic)\b`,
  svR`\bno (?:matter|problems?|worries|issues?|hassle|stress)\b`, svR`\bno (?:extra |additional )?(?:costs?|charge|fees?)\b`, svR`\bwhy not\b`);
const SV_RIGHT = svR`(?:right to work|eu citizenship|(?:work|working) (?:permits?|rights?|visas?|authori[sz]ation)|visas?|permits?|citizenship|authori[sz]ation)`;
const SV_ASKED = svRule(svR`\b(?:even )?if (?:you|they|candidates|applicants|someone|a candidate)\b[^,.;]*,`, // If you need a visa, ...
  svR`\bif (?:(?:you|they|candidates|applicants) )?(?:do not|don'?t|does not|doesn'?t) (?:(?:already|currently|yet) )?have\b[^,.;]{0,60}?\b${SV_RIGHT}\b(?: (?:in|for) (?:the )?\w+)?`,
  svR`\b(?:even )?if (?:you|they) (?:(?:do|are|can) not|don'?t|aren'?t|cannot|can'?t) (?:[\w']+ ){1,6}?(?=(?:we|our|the company)\b)`,
  svR`\b(?:who|that) (?:(?:do|does|are|is|have|has|will|would|may|currently|already|also) ){0,3}NEG (?:[\w']+ ){0,3}?(?:have|hold|possess|live|living|reside|residing|based|located|from|eligible|authori[sz]ed|permitted|allowed|entitled|eu|eea|irish|uk|citizens?|nationals?|residents?)\b`
  + svR`(?:(?! without| sponsor)[^,.;:]){0,60}`, // candidates who do not live here
  svR`\bwithout (?:(?:the|a|an|any|legal|full|existing|valid|current|unrestricted) ){0,3}${SV_RIGHT}\b(?! (?:sponsor|support|assist|or|and)\w*)`);
const SV_UNSURE = svRule(svR`\b(?:may|might) NEG\b`, svR`\bNEG (?:always|usually|normally|typically|generally|necessarily|automatically)\b`, svR`\b(?:usually|normally|typically|generally) (?:not|cannot|can'?t|don'?t|do not|are not|aren'?t|unable)\b`,
  svR`\bsponsorship (?:(?:is|will|would|be) ){0,2}NEG (?:be )?(?:an? )?(?:problem|issue|barrier|obstacle|needed|required|necessary)\b`, svR`\bno (?:OF ){0,4}sponsorships? (?:(?:is|are|will|be) ){0,2}(?:needed|required|necessary)\b`,
  svR`\bNEG (?:all|every|each|everyone|everybody)\b`, svR`\bNEG ~9 (?:for|to|of|in|sponsor|sponsoring) (?:every|all|each)\b`, svR`\bNEG ~12 (?:every|each) (?:roles?|visas?|candidates?|applicants?|positions?|cases?|jobs?|persons?)\b`,
  svR`\b(?:some|certain|many|most|select|selected) (?:[\w']+ ){0,3}?(?:roles?|positions?|jobs?|vacancies|candidates?|visas?|locations?|countries|cases|teams|permits?|applicants?)\b`, svR`\bguarante\w+\b`, svR`\bwhether\b`,
  svR`\bplease (?:also )?(?:state|indicate|let us know|confirm|tell|specify|mention|advise|inform|include|clarify)\b`, svR`\bdiscriminat\w*\b`, svR`\b(?:regardless|irrespective)\b`, svR`\b(?:unless|except\w*|other than|apart from)\b`,
  svR`\b(?:citizens?|nationals?|holders?|residents?) ~5 (?:(?:do|does|will|would|should) NEG|don'?t|doesn'?t|won'?t) (?:need|require)\b`, svR`\b(?:role|position|job|vacancy) (?:(?:does|will) not|doesn'?t|won'?t) (?:need|require)\b`,
  svR`\b(?:costs?|fees?|expenses?) (?:of|for|associated|related|involved) ~5 (?:SPON|VISA)\b`, svR`\bsponsorship (?:costs?|fees?)\b`);
const SV_MAYBE = svRule(svR`\b(?:may|might|could|possibly|potentially|consider(?:ed)?|case by case|depend\w*|discuss\w*|exceptional|only)\b`);
const SV_LICENSED = svR`(?:licen[cs]ed|recogni[sz]ed|registered|approved|accredited) (?:(?:visa|work|employment|immigration|ind|home|office|skilled|worker|tier|2|h1b|uk|a|rated) ){0,3}`;
const SV_NOW = svR`(?! (?:(?:is|are|will|can|be|also) ){0,3}GIVEN\b)`; // "We take no agencies, visa sponsorship is available": the "no" is over
const SV_REFUSES = svRule(
  svR`\bno (?!need|requirement)(?:(?:option|possibility|scope|opportunity|provision|capacity|availability) (?:of|for|to) )?(?:OF ){0,8}WHAT\b`,
  svR`\bNEG ~6 (?:offer|provid|support|extend|includ|arrang|grant|facilitat|consider|accept|entertain|accommodat|assist|help|issu|pursu|undertak|initiat|process)\w* ~9 WHAT\b` + SV_NOW, svR`\bNEG ~3 (?:do|take on) (?:OF ){0,6}WHAT\b`, svR`\b(?:neither|nor) (?:OF ){0,6}WHAT\b`, svR`\bineligible for ~6 WHAT\b`,
  svR`\bNEG ~4 (?:(?:eligible|open|suitable|available|applicable) (?:for|to)|qualif\w+ for|come with) ~6 WHAT\b` + SV_NOW,
  svR`\bNEG (?:(?:now|currently|presently|or|and|in|the|future|at|any|time|later|ever|also|will|this|point|either|be) ){0,10}(?:require|need|requiring|needing|seek|seeking) (?!to (?!be |have |obtain |get )|you )(?:OF ){0,14}SPON\b`,
  svR`\bWHAT ~8 (?:NEG (?:[\w']+ ){0,3}?(?:available|offered|provided|possible|option|included|supported|considered|offer|provide|applicable|granted|extended|part|open|permitted|something)|unavailable|off the table|out of the question|something (?:that )?we ~4 NEG)\b`,
  svR`\bwithout (?:OF ){0,14}(?:[\w']+ )?SPON\b(?! (?:needs?|requirements?|questions?)\b)`,
  svR`\b(?:(?:need|requir|seek)\w* (?:OF ){0,12}SPON|(?:(?:who|that) (?:(?:will|would|may|currently|also) ){0,2}(?:needs?|requires?)|needing|requiring) (?:(?:a|an|any|our|new|sponsored) ){0,2}(?:VISA|permit)) ~14 `
  + svR`(?:NEG (?:(?:be|to|currently|able|being|at|this|time) ){0,4}(?:appl\w+|consider\w*|eligible|accept\w*|proceed\w*|progress\w*|shortlist\w*|taken|review\w*|suitable|contacted|successful|hire\w*|employ\w*|able)|(?:reject|declin|exclud|disqualif|disregard)\w+|ineligible)\b`,
  svR`\bNEG ~6 (?:consider|accept|proceed|progress|review|tak|process|hir|employ|onboard|interview|shortlist|respond|recruit)\w* ~~10 (?:(?:need|requir|seek)\w* (?:OF ){0,12}SPON|(?:who|that) (?:(?:will|would|may|currently|also) ){0,2}(?:need|require)s? (?:(?:a|an|any|our|new|sponsored) ){0,2}(?:VISA|permit))\b`,
  svR`\bNEG (?:(?:be|able|to|in|a|position|currently|at|this|time|the|moment|present|yet|also|now|presently|going|looking|or|offer|provide|support|hire|and|directly|willing|plan|planning|intend|have|ability|capacity|means|consider) ){0,9}`
  + svR`sponsor(?:ing)?(?= (?:[\w']+ ){0,6}?(?:visas?|work|employment|permits?|candidates?|applicants?|applications?|individuals?|people|anyone|persons?|you|h1b|immigration)\b| (?:for|at|in|on) (?:this|the moment|present|any)\b|\W*$)`,
  svR`\bNEG (?:[\w']+ ){0,3}?sponsored\b(?! (?:by|content|products?|posts?|ads?))`,
  svR`\bNEG ~4 (?:eligible|qualify|suitable) for ~5 (?:work permits?|employment permits?|critical skills|work visas?)\b`,
  svR`\bNEG (?:(?!(?:need|have|required|must|we|you|but|who|that)\b)[\w']+ ){0,5}?(?:apply for|support|facilitate|arrange|obtain|process|assist with|provide|offer|secure|issue) (?:[\w']+ ){0,3}?(?:visa applications?|(?:work|employment|working) (?:visas?|permits?))\b`,
  svR`\b(?:NEG ~3 (?:have|hold|possess|holding) ~4 |no (?:OF ){0,3})sponsor(?:ship)? licen[cs]e\b`, svR`\bNEG (?:(?:a|an|currently|yet|be) ){0,3}${SV_LICENSED}sponsor\b`,
  svR`\bnot a (?:role|position|job|vacancy) (?:that|which|for which|where) (?:[\w']+ ){0,8}?SPON\b`);
const SV_IF_NO = svRule(svR`\bNEG (?:be able to )?apply if (?:[\w']+ ){0,6}?(?:need|requir)\w* (?:OF ){0,12}(?:SPON|VISA)\b`,
  svR`\bif (?:you|they|candidates|applicants) (?:[\w']+ ){0,6}?(?:need|requir)\w* (?:[\w']+ ){0,6}?(?:SPON|VISA)\b[^.;:,]{0,60}, (?:[\w']+ ){0,6}?NEG (?:(?:be|to|able) ){0,3}(?:eligible|consider\w*|apply|proceed|progress|process|hire|employ|accept\w*|shortlist\w*|(?:take|move|go|bring) (?:[\w']+ ){0,3}?(?:forward|further|ahead))\b`);
const SV_STAMP4 = svRule(svR`\b(?:must|only|requires?|required|need|needs) ~10 stamp\W?4\b`, svR`\bstamp\W?4 ~8 (?:only|required|essential|mandatory|necessary|needed|must)\b`);
const SV_ALSO = svRule(svR`\bstamp\W?(?:1|2|3)`, svR`\b(?:any|other|valid|existing|current) (?:\w+ )?(?:visa|permit)`, svR`\b(?:work|employment|residence) permits?\b`, svR`\bcritical skills\b`, svR`\bgraduate (?:visa|scheme|permission|programme)\b`, svR`\bright to work\b`,
  svR`\b(?:preferred|a plus|welcome|desirable|ideally|advantage|bonus|equivalent|similar)\b`, svR`\bNEG\b`);
const SV_WE = svR`\b(?:we|we'll|we're|company|employer)`;
const SV_DO = svR`(?:arrange|organi[sz]e|sponsor|obtain|get|handle|support|apply for|process|cover|pay for|take care of|help with|assist with|file|secure|take over|transfer)`;
const SV_OFFERS = svRule(
  svR`(?:\bKIND |\bcertificates? of |(?<![\w'][^\w']))\bsponsorships? (?:(?:and|or|for|of|packages?|relocation|an?|the|this|critical|skills|work|employment|permits?|visas?|support|assistance|role|position|job|right|suitable|successful|qualified|candidates?|applicants?|`
  + svR`our|is|are|will|can|be|also|currently|where|when|if|required|needed|necessary) ){0,12}GIVEN\b`,
  svR`\b(?:VISA|relocation (?:and |or )?immigration) (?:(?:and |or )?(?:relocation|immigration) )?(?:support|assistance) (?:for (?:[\w']+ ){1,3}(?=is |will ))?(?:(?:is|are|will|can|be|also) ){0,3}GIVEN\b`,
  SV_WE + svR` ~6 (?:offer|provide|arrange|support|cover|give)(?:s|ing)? ~10 (?:VISA (?:(?:and |or )?(?:relocation|immigration) )?(?:sponsorship|support|assistance|applications?)|KIND sponsorship)\b`,
  SV_WE + svR` ~6 (?:offer|provide)(?:s|ing)? sponsorship\b`, SV_WE + svR` ~6 (?:help|assist|support)(?:s|ing)? (?:you )?with ~4 VISA\b`,
  SV_WE + svR` ~8 sponsor(?:s|ing)? (?:~5 (?:VISA|permits?)|(?:(?:the|suitable|right|qualified|successful|international|overseas|strong|great|non|eu|outstanding|talented) ){0,4}(?:candidates?|applicants?))\b`, svR`\bhelps? you ~5 VISA\b`, SV_WE + svR` ~6 ${SV_DO}s? ~4 (?:VISA ~4 (?:on your behalf|for you)|your (?!own )~5 VISA)\b`,
  svR`\b(?!you\b)[\w']+ (?:will|can) ~2 ${SV_DO} your (?!own )~3 VISA\b`, SV_WE + svR` ~6 (?:cover|pay)s? ~4 VISA ~2 (?:costs?|fees?|expenses?|applications?)\b`, svR`\bVISA (?:are|is|(?:will|can) be) (?:sponsored|arranged|organi[sz]ed|taken care of|covered|paid for)\b`,
  svR`\b(?:provide|issue|offer)s? ~4 certificates? of sponsorship\b`, svR`\b(?:roles?|positions?|job|vacancy) ~2 comes? with ~6 KIND sponsorship\b`, SV_WE + svR` ~4 (?:hold|have|has)s? ~4 sponsor(?:ship)? licen[cs]e\b`, svR`\bh1b transfers? (?:(?:are|is) )?(?:welcome|accepted|supported)\b`,
  svR`\b(?:roles?|positions?|job|vacancy) ~4 (?:eligible|qualifies|qualify|suitable|open) (?:for|to) ~6 (?:work permits?|employment permits?|critical skills|sponsorship)\b`,
  svR`^\W*(?:\w+ ){1,3}sponsors (?:work |employment )?(?:visas|permits)\b`, svR`\b${SV_LICENSED}sponsor\b(?! of\b)`,
  svR`\b(?:sponsor(?:ed)?|nominate) (?:you )?for ~5 VISA\b`, svR`\byour VISA (?:(?:and )?relocation )?(?:sponsorship|support|assistance|help) (?:begins|starts)\b`, svR`\bKIND sponsorship (?:begins|starts)\b`,
  svR`\b(?:arranges|organi[sz]es|sponsors|handles|obtains|secures|processes|covers|pays for|takes care of) your (?!own )~3 VISA\b`, svR`\b(?:assistance|support|help) with your (?!own )~2 VISA\b`, svR`^\W*(?:yes )?we (?:(?:do|can|will|also) )?sponsor\W*$`,
  svR`\bsponsored (?:[\w']+ ){0,2}?VISA (?:(?:is|are|will|can|be|also) ){0,3}GIVEN\b`, svR`\b(?:will|can|does|able to|happy to|willing to|prepared to) (?:(?:also|now) )?sponsor (?!(?:your|their|his|her) own )~3 VISA\b`,
  svR`\b(?:applicants|candidates|overseas|international|abroad|outside|foreign) ~14 sponsorship (?:(?:is|will|can|be|also) ){1,3}GIVEN\b`, svR`\bsponsorship (?:(?:is|will|can|be|also) ){1,3}GIVEN (?:for|to|with) ~3 (?:applicants|candidates|roles?|posts?|positions?|jobs?|vacancy)\b`,
  svR`\b(?:receive|get|enjoy|benefit from|be (?:offered|given|provided with)) ~6 (?:VISA (?:support|assistance)|KIND sponsorship)\b`, svR`\b(?:offers|provides) ~6 (?:VISA (?:sponsorship|support|assistance)|KIND sponsorship)\b`,
  svR`\bVISA(?:: | )(?:(?:is|are|will|be) ){0,2}(?:provided|arranged|sponsored|covered|paid|organi[sz]ed|handled) (?:(?:and|or) \w+ )?by (?:(?:the|our|your) )?(?:company|employer|us|client|organi[sz]ation)\b`);
const SV_IF_YES = svRule(svR`\bif you (?:[\w']+ ){0,4}?(?:need|require) (?:[\w']+ ){0,3}?(?:SPON|VISA)\b[^.;:,]{0,60}, (?:we|we'll|the company|our (?:[\w']+ ){1,3}?) ?(?:(?:will|can|are|happy|able|to|also|gladly) ){0,5}(?:${SV_DO}|help|assist|sponsor|apply)\b`);
const SV_OTHERS = svRule(svR`\b(?:clients?|customers?|companies|businesses|employers|students|employees|colleagues|merchants?|travell?ers?|tourists?|passengers|governments?|refugees?|families|firms?|organi[sz]ations|users)\b`) // work about visas, not an offer;
const SV_NO = svRule(svR`\b(?:NEG|no|without)\b`);
const SV_NOT = svRule(svR`\bNEG\b`);
const SV_LEARN = new RegExp(svR`\b(?:${SV_STUDY}|${SV_FUN})\b`, 'i');
const SV_PAPER = /\b(?:visas?|permits?|immigration|h1b|authori[sz]ation|relocat\w+|right to work|critical skills|blue card|certificates? of sponsorship)\b/i;
const SV_BARE = new RegExp(svR`^\W*(?:relocation (?:and|&|\+|\/) )?(?:${SV_LISTS.VISA}|permit|immigration) (?:sponsorship|support|assistance|help)(?: (?:and|&|\+|\/) (?:relocation|green card|immigration|visa|permit|accommodation|housing|flights?|travel)(?: \w+)?)?`
  + svR`(?: for (?:(?:the|our|all|any|right|eligible|suitable|qualified|successful|exceptional|strong|international|overseas|foreign|non[- ]e[ue]a?|eu|eea) ){0,4}(?:candidates?|applicants?|hires?|people|persons?|staff|employees?|colleagues?|workers?|professionals?|talent))?[^\w:?]*$`, 'i'); // a line of a list of benefits
// A label with its answer, there or on the next line, and the questions of a form.
const svAnswer = (end) => svR`(?:(?<refuses>(?:no|none|false|unavailable|n(?!\W?a\b))(?=\W*$|\W?[,.!;()\/-])|unable\b|not (?:(?:currently|yet|presently|at|for|on|in) )?(?:available|offered|provided|possible|applicable|supported|included|considered|eligible|this|the|present|these)\b|`
  + svR`(?:unfortunately|sadly|sorry|regret\w+) (?:[\w']+ ){0,5}?(?:NEG|no)\b)|(?<offers>(?:yes|true)\b|(?:available|provided|offered|included)${end}|full (?:sponsorship|support)\b)|(?<unsure>(?:n\/?a|tb[acd]|unknown|maybe|possibly|depend\w*|negotiable|on request|to be \w+|case by case)${end}))`;
const SV_TABLE = svRule(svR`\bWHAT\b[^.;:?|]{0,30}(?::| [-\u2013\u2014|]) ?` + svAnswer(svR`\b(?! from\b)`));
const SV_ANSWER = svRule(svR`^\W*` + svAnswer(svR`\W*$`)); // on the next line
const SV_LABEL = /^\W*(?:[\w'&/()-]+ ){0,6}?(?:sponsorships?|(?:visa|permit|immigration) (?:support|assistance|help))\b(?: [\w'&/()-]+){0,6}[^\w.!]*$/i;
const SV_ASKS_US = /\b(?:you|we|company)\b.{0,40}\b(?:sponsor|offer|provide|support|arrange)\b.{0,60}\b(?:me|my|visas?|permits?|sponsorship|candidates|applicants)\b.{0,60}\?$/i; // "Can you sponsor me?"
const SV_OPTION = /^\W*(?:yes|no|n\/a|maybe|other|not sure|prefer not to say)\W*$/i;
const SV_FORM = /\b(?:you|candidates?|applicants?|i)\b.*\b(?:require|need|have|hold|eligible|authori[sz]ed|entitled|legally)\b|^\W*(?:do|does|did|will|would|are|is|have|can|should) (?:you|i|candidates?|applicants?)\b(?!.*\b(?:offer|provide|sponsor)\b)/i;
const SV_LONG = 600, SV_ROUND = 300, SV_MOST = 40; // some adverts are one endless line: then only what stands round the words is read
const svNamed = (hit) => Object.entries(hit.groups).find(([, said]) => said !== undefined)[0];

function svParts(line) {
  if (line.length <= SV_LONG) return [line];
  const out = [];
  let end = 0;
  for (const hit of [...line.matchAll(new RegExp(SV_NEAR.source, 'gi'))].slice(0, SV_MOST)) {
    if (hit.index < end) continue;
    end = hit.index + hit[0].length + SV_ROUND;
    out.push(line.slice(Math.max(0, hit.index - SV_ROUND), end));
  }
  return out;
}

// What one sentence says: also "listed", for "Visa sponsorship" as a line of its own, and "unsure".
function svSays(line, head) {
  if (svHas(SV_IF_NO, line)) return 'refuses';
  let s = line;
  for (const rule of [SV_ASKED, SV_OTHER, SV_HARMLESS]) s = s.replace(rule(), ' ');
  s = s.split(/\s+/).filter(Boolean).join(' ');
  if (svHas(SV_IF_YES, line) && !svHas(SV_NOT, line)) return 'offers';
  if (!SV_NEAR.test(s)) return '';
  if (SV_BARE.test(s)) return svHas(SV_NO, head) ? '' : 'listed';
  const row = svHas(SV_TABLE, s);
  if (row) return svNamed(row);
  if (svHas(SV_UNSURE, s)) return 'unsure';
  const no = svHas(SV_REFUSES, s) || (svHas(SV_STAMP4, s) && !svHas(SV_ALSO, s));
  if (no) return [...s.matchAll(SV_OFFERS())].some((hit) => !svHas(SV_NO, s.slice(0, hit.index + hit[0].length))) ? 'unsure' : 'refuses';
  const yes = svHas(SV_OFFERS, s);
  if (!yes) return '';
  if (svHas(SV_MAYBE, s)) return 'unsure';
  const end = yes.index + yes[0].length, whose = s.slice(0, end) + s.slice(end).split(/\band\b|,/)[0]; // "We sponsor visas for this job and have helped colleagues move" is no work for others
  return !svHas(SV_NOT, s) && !svHas(SV_OTHERS, whose) && (SV_PAPER.test(s) || !SV_LEARN.test(s)) ? 'offers' : '';
}

function ssVisa(advert) {
  const text = String(advert || '').replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n')
    .replace(/\b([A-Za-z])\.([A-Za-z])\.(?:([A-Za-z])\.)?/g, (all, a, b, c) => a + b + (c || '')).replace(/\bh-?1-?b\b/gi, 'H1B'); // U.S. is no end of a sentence
  if (!SV_NEAR.test(text)) return '';
  const lines = text.split(SV_END).map((line) => line.split(/\s+/).filter(Boolean).join(' ')).filter(Boolean), said = new Set();
  let head = [-99, ''];
  lines.forEach((line, i) => {
    if (line.endsWith(':')) head = [i, line];
    if (!SV_NEAR.test(line)) return;
    const [next = '', then = ''] = lines.slice(i + 1, i + 3);
    const label = line.length < 100 && ((SV_LABEL.test(line) && !svHas(SV_NOT, line)) || SV_ASKS_US.test(line));
    if (line.length <= SV_LONG && SV_FORM.test(line) && (line.endsWith('?') || SV_OPTION.test(next))) return; // a question of a form is no answer
    const told = label && !(SV_OPTION.test(next) && SV_OPTION.test(then)) && svHas(SV_ANSWER, next);
    if (told) { said.add(svNamed(told)); return; }
    if (line.endsWith('?')) return;
    for (const part of svParts(line)) said.add(svSays(part, i - head[0] < 15 ? head[1] : ''));
  });
  if (said.has('refuses')) return said.has('offers') ? '' : 'refuses';
  return said.has('offers') || (said.has('listed') && !said.has('unsure')) ? 'offers' : '';
}

// ---------- The level of a job ----------
const SS_LEVELS = [['intern', /\b(?:interns?|internships?|co-?op|placements?|work(?:ing)? (?:student|placement)|student (?:position|role|job)|summer analyst|off-cycle)\b(?! (?:officer|manager|coordinator|consultant))/i],
  ['head', /\b(?:director|head of|vice president|s?vp|chief (?!of staff)\w+ officer|c[etfom]o|managing partner|general manager|country manager)\b/i],
  ['lead', /\b(?:principal|team lead(?:er)?|tech(?:nical)? lead|lead(?!s|\s+(?:generation|gen|management|qualification|conversion|sourcing|nurtur))|staff (?:\w+ ){0,3}(?:engineer|scientist|developer|designer|architect|researcher)|head chef|chief of staff|supervisor)\b/i],
  ['senior', /\b(?:senior|sr|snr|experienced|expert|iii|iv)\b/i],
  ['graduate', /\b(?:graduates?|grad|trainee|apprentice(?:ship)?|entry[- ]level|early careers?|new grad|campus)\b(?! (?:recruit\w*|talent|programme? manager|admissions|hiring|partnerships?|school|studies))/i],
  ['junior', /\b(?:junior|jr|jnr|assistant (?!manager|store|director|professor|vice|general))\b|\bassistant$/i], ['mid', /\b(?:mid[- ]?(?:level|senior|weight)?|intermediate|ii)\b/i]];
const SS_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10 };
const SS_SPELLED = /\b(one|two|three|four|five|six|seven|eight|ten)\b(?=\s*(?:\(\d+\)\s*)?(?:\+|plus|or more|-|–|to)?\s*(?:\w+\s*)?(?:years?|yrs?))/gi;
const SS_YEARS = /\b(\d{1,2})\s*(?:\+|plus|or more)?\s*(?:(?:-|–|—|to)\s*\d{1,2}\s*\+?)?\s*(?:years?|yrs?)\b['’]?(?!\s*(?:old|of age|ago|contract|history|in business|programme))/gi;
const SS_STARTER = /\b(?:recent(?:ly)? graduat\w+|new graduates?|graduate (?:programme?|role|position|scheme|opportunity)|entry[- ]level|no (?:prior |previous |direct )?(?:\w+ )?experience (?:is )?(?:required|necessary|needed)|early[- ]career|first (?:job|role) (?:after|out of))\b/i;
// The title counts before the years its text asks for. Of those the highest of the lowest numbers; the age of the company does not count.
function ssLevel(title, advert = '') {
  const named = SS_LEVELS.find(([, words]) => words.test(String(title || '')));
  if (named) return named[0];
  const text = ssLines(String(advert || '').slice(0, 20000)).replace(SS_SPELLED, (word) => String(SS_NUMBERS[word.toLowerCase()]));
  let years = null;
  for (const hit of text.matchAll(SS_YEARS)) {
    const near = text.slice(Math.max(0, hit.index - 70), hit.index + hit[0].length + 70).toLowerCase(), n = Number(hit[1]);
    if (n > 12 || !(near.includes('experience') || /\bexp\b|track record|background in|minimum|at least/.test(near))) continue;
    if (/\b(?:we|our|company|founded|established|over the (?:last|past)|for (?:over|more than|nearly))\b[^.\n]{0,40}$/.test(text.slice(Math.max(0, hit.index - 45), hit.index).toLowerCase())) continue;
    years = Math.max(years ?? 0, n);
  }
  if (years !== null) return years < 2 ? 'junior' : years < 5 ? 'mid' : years < 9 ? 'senior' : 'lead';
  return SS_STARTER.test(text) ? 'graduate' : '';
}

// ---------- Places ----------
// A name in SP_AREAS stands for a whole area: "Ireland" also knows Cork, Naas and Sandyford, and knows that Northern Ireland and Dublin, Ohio are somewhere
// else. Any other word is matched as it is written, a country also by its code ("Lisbon, PT").
const SP_IRISH = 'dublin|cork|galway|limerick|waterford|kilkenny|sligo|athlone|letterkenny|dundalk|drogheda|kildare|wicklow|meath|louth|wexford|carlow|laois|offaly|westmeath|longford|roscommon|mayo|donegal|leitrim|cavan|monaghan|clare|tipperary|kerry'
  + '|tralee|killarney|ennis|shannon|naas|maynooth|leixlip|celbridge|newbridge|bray|greystones|navan|ashbourne|swords|tullamore|portlaoise|mullingar|clonmel|castlebar|ballina|westport|tuam|cobh|mallow|ringaskiddy|little island'
  + '|carrigtwohill|midleton|bandon|thurles|nenagh|enniscorthy|new ross|arklow|gorey|balbriggan|skerries|malahide';
const SP_DUBLIN = 'dublin|sandyford|dun laoghaire|dún laoghaire|swords|blanchardstown|tallaght|ballsbridge|cherrywood|leopardstown|citywest|clondalkin|sandymount|ringsend|smithfield|docklands|grand canal|ifsc|ballymount|damastown|ballycoolin'
  + '|santry|dundrum|stillorgan|blackrock|clonskeagh|finglas|parkwest|park west|malahide|balbriggan|skerries|lucan';
const SP_NORTH = 'northern ireland|belfast|derry|londonderry|lisburn|newry|antrim|armagh|craigavon|coleraine|bangor|omagh|enniskillen';
const SP_UK = 'united kingdom|uk|u\\.k\\.|gb|gbr|great britain|england|scotland|wales|london|manchester|birmingham|leeds|bristol|edinburgh|glasgow|liverpool|cambridge|oxford|cardiff|sheffield|nottingham|reading|brighton|newcastle|milton keynes|' + SP_NORTH;
const SP_STATES = 'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan'
  + '|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina'
  + '|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia';
// A Dublin that is not in Ireland: "Dublin, CA", "Dublin, OH, United States", "US-GA-Dublin". State codes only after a comma or a bracket and in capitals, so
// "Co. Dublin" and the word "or" stay Irish. With a dash without the ones that are also a word or County: "CO-DUBLIN", "ON-Site", "IN-Office".
const SP_DASHED = '(?:A[LKZR]|C[AT]|FL|GA|I[AL]|K[SY]|M[DAINSOT]|N[EVHJMYCD]|OH|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY])';
const SP_CODES_US = 'A[LKZR]|C[AOT]|D[CE]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY]';
const SP_FAR = new RegExp(`(?:^|[ (/])${SP_DASHED}-(?=[A-Z])| - ${SP_DASHED}(?=$|[ ,)]|-[A-Z])|\\bUS-[A-Z]{2}\\b|[,(]\\s*(?:${SP_CODES_US}|ON|BC|AB|QC|NSW|VIC|QLD)\\b|\\bUSA?\\b`);
const SP_FAR_WORDS = new RegExp(`united states|\\bcanada\\b|\\baustralia\\b|new zealand|south africa|\\b(?!washington\\b)(?:${SP_STATES}|ontario|new south wales)\\b`, 'i'); // Washington is also a town in England
const SP_FAR_LAND = /united states|\bUSA\b|\bcanada\b|\baustralia\b/i;
// "Virginia, Co. Cavan" is a town in Ireland: a text that says so is only somewhere else when it also names the country.
const SP_HOME = new RegExp(`(?<!northern )(?<![\\p{L}\\p{N}_])(?:ireland|éire|irl)(?![\\p{L}\\p{N}_])|\\bco(?:\\.|unty)\\s*(?:${SP_IRISH})\\b`, 'iu');
// Words that say how, not where, or the whole world: alone they leave the place unknown.
const SP_VAGUE = /\b(?:remote(?:ly)?|distributed|hybrid|on-?\s?site|office|in|or|and|the|fully|home|based|work(?:ing)?|from|wfh|tele(?:work(?:ing)?|commut(?:e|ing))|flexible|multiple|various|several|any|only|within|locations?|cities|countries|anywhere|everywhere|global(?:ly)?|world(?:-?\s?wide)?|international(?:ly)?|field|tbc|tbd|n\/?a|see|description|with|travel|time\s?zones?|hours?|hrs?|utc|gmt|\d+)\b|[\W_]+/gi;
const SP_EUROPE = '(?:\\b(?:western|northern|north[- ]west(?:ern)?) )?\\beurope(?:an (?:union|economic area))?\\b|\\beu\\b|\\bemea\\b|\\beea\\b|\\bces?t\\b';
// Whole areas that are not in Europe: "USA, Europe" is a list of two, "Germany, Europe" is one place.
const SP_ABROAD = /^(?:usa?|u\.s\.a?\.?|united states(?: of america)?|canada|(?:north|south|latin|central) america|(?:the )?americas|latam|apac|asia(?:[- ]pacific)?|africa|mena|middle east|australia|oceania|israel|india)$/i;
// "Austin, TX": a comma, then the two capitals of a state. Some are also the code of a country: "Berlin, DE", "Pune, IN".
const SP_STATE = new RegExp(`, ?(?:${SP_CODES_US})\\b`);
const SP_NOT_STATE = /\b(?:berlin|munich|hamburg|frankfurt|cologne|stuttgart|bangalore|bengaluru|mumbai|delhi|hyderabad|pune|chennai|gurgaon|gurugram|noida|kolkata|tel aviv|jerusalem|haifa|herzliya|jakarta|casablanca|rabat|tunis|medellin|buenos aires|toronto|vancouver|montreal|ottawa|calgary|waterloo|canada|india|germany|israel|colombia|argentina|(?<!new )mexico|tbilisi)\b|münchen|köln|bogot[aá]|medellín|montréal/i;
const SP_COUNTRIES = { IE: 'Ireland', GB: 'United Kingdom', UK: 'United Kingdom', US: 'United States', CA: 'Canada', DE: 'Germany', FR: 'France', NL: 'Netherlands', ES: 'Spain', PT: 'Portugal', IT: 'Italy', BE: 'Belgium', AT: 'Austria', CH: 'Switzerland', PL: 'Poland',
  SE: 'Sweden', DK: 'Denmark', NO: 'Norway', FI: 'Finland', IN: 'India', AU: 'Australia', NZ: 'New Zealand', SG: 'Singapore', JP: 'Japan', BR: 'Brazil', MX: 'Mexico', RO: 'Romania', CZ: 'Czechia', HU: 'Hungary', GR: 'Greece', IL: 'Israel', AE: 'United Arab Emirates',
  ZA: 'South Africa', LT: 'Lithuania', LV: 'Latvia', EE: 'Estonia', BG: 'Bulgaria', HR: 'Croatia', LU: 'Luxembourg', SK: 'Slovakia', SI: 'Slovenia', MT: 'Malta', CY: 'Cyprus', IS: 'Iceland', RS: 'Serbia', UA: 'Ukraine', TR: 'Turkey', HK: 'Hong Kong', CN: 'China', TW: 'Taiwan',
  KR: 'South Korea', TH: 'Thailand', VN: 'Vietnam', PH: 'Philippines', MY: 'Malaysia', ID: 'Indonesia', SA: 'Saudi Arabia', QA: 'Qatar', EG: 'Egypt', MA: 'Morocco', NG: 'Nigeria', KE: 'Kenya', GH: 'Ghana', AR: 'Argentina', CL: 'Chile', CO: 'Colombia', PE: 'Peru', CR: 'Costa Rica' };
const spWords = (words, extra = '') => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words})(?![\\p{L}\\p{N}_])${extra}`, 'iu');
// yes: its words. exact: the same in capitals only. no: words that put it somewhere else. sure: it names the country itself. far: another one of its name lies overseas.
const SP_AREAS = {
  ireland: { yes: new RegExp(`(?<!northern )(?<![\\p{L}\\p{N}_])(?:ireland|éire|eire|irl)(?![\\p{L}\\p{N}_])|(?<![\\p{L}\\p{N}_])(?:${SP_IRISH}|${SP_DUBLIN})(?![\\p{L}\\p{N}_])`, 'iu'), no: spWords(SP_NORTH), far: true },
  dublin: { yes: spWords(SP_DUBLIN), far: true }, cork: { yes: spWords('cork|cobh|mallow|ringaskiddy|little island|carrigtwohill|midleton|bandon'), far: true },
  'northern ireland': { yes: spWords(SP_NORTH) }, 'united kingdom': { yes: spWords(SP_UK), far: true }, london: { yes: spWords('london'), far: true },
  'united states': { yes: new RegExp(`\\bunited states\\b|\\bu\\.s\\.a?\\b|\\b(?:${SP_STATES})\\b|\\b(?:nyc|san francisco|bay area|los angeles|chicago|boston|seattle|austin)\\b`, 'i'), exact: new RegExp(`\\bUSA?\\b|${SP_STATE.source}`), no: SP_NOT_STATE, sure: /united states|\busa\b/i, overseas: true },
  'remote in europe': { yes: new RegExp(SP_EUROPE, 'i') }, anywhere: {},
};
const SP_SAME = { uk: 'united kingdom', 'great britain': 'united kingdom', usa: 'united states', us: 'united states', 'united states of america': 'united states', 'republic of ireland': 'ireland', ie: 'ireland', 'the netherlands': 'netherlands', holland: 'netherlands',
  'remote europe': 'remote in europe', 'remote emea': 'remote in europe', emea: 'remote in europe', europe: 'remote in europe', any: 'anywhere', worldwide: 'anywhere', everywhere: 'anywhere', 'czech republic': 'czechia', uae: 'united arab emirates', deutschland: 'germany' };
const spKey = (word) => { const key = String(word || '').toLowerCase().split(/\s+/).filter(Boolean).join(' '); return SP_SAME[key] || key; };
const spCodesOf = (name) => Object.keys(SP_COUNTRIES).filter((code) => SP_COUNTRIES[code].toLowerCase() === name);
const spQuote = (text) => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&').replaceAll('\\-', '-');
const spCache = new Map();
const spWord = (text, word) => { let pattern = spCache.get(word); if (!pattern) { if (spCache.size > 300) spCache.clear(); spCache.set(word, pattern = spWords(spQuote(word))); } return pattern.test(text); };
const spFar = (part) => (SP_HOME.test(part) ? SP_FAR_LAND.test(part) : SP_FAR.test(part) || SP_FAR_WORDS.test(part));
const spVague = (place) => !String(place || '').replace(SP_VAGUE, '');
// A country by its two capitals, "Lisbon, PT". Some of them are also a state of the USA: "Berlin, DE" is Germany, "Dover, DE" is not.
const spCode = (part, name) => spWord(part, spKey(name)) || spCodesOf(spKey(name)).some((code) => new RegExp(`(?:^|[,(-] ?)${code}(?= ?(?:$|[),-]|\\d))`).test(part) && (!SP_STATE.test(', ' + code) || SP_NOT_STATE.test(part)));
// A town with its country or county, "Naas, Co. Kildare": the town has to be there, and the text must not put it somewhere else.
function spTown(part, word) {
  const [town = '', ...land] = String(word).split(',').map((one) => one.trim().replace(/^co(?:unty\s|\.)\s*/i, '')).filter(Boolean);
  if (town !== String(word).trim() && !land.length) return spOne(part, town); // "County Kildare" is written "Kildare" as well
  if (!land.length || !spOne(part, town)) return false;
  return land.some((one) => spOne(part, one)) || !(spVague(town) || spFar(part) || spFar(String(word)));
}
// Does one place ("Dublin 2, Ireland") match one wanted word?
function spOne(part, word) {
  const area = SP_AREAS[spKey(word)];
  if (!area) return spWord(part, String(word).split(/\s+/).filter(Boolean).join(' ')) || spCode(part, word) || spTown(part, word);
  if (!area.yes) return true;
  if (!area.yes.test(part) && !area.exact?.test(part)) return false;
  if (area.sure?.test(part)) return true;
  return !area.no?.test(part) && !(area.far && spFar(part));
}
// Does this text name Europe as a whole, alone or beside other areas ("EMEA only", "Europe, USA")?
const spWide = (part) => part.split(/&|\+|\band\b/i).some((one) => {
  const bits = one.split(',').map((bit) => bit.replace(SP_VAGUE, ' ').trim()).filter(Boolean), whole = bits.map((bit) => !bit.replace(new RegExp(SP_EUROPE, 'gi'), '').trim());
  return whole.some(Boolean) && (whole[0] || bits.every((bit, i) => whole[i] || SP_ABROAD.test(bit)));
});
const ssEverywhere = (want) => !want?.some((word) => String(word).trim()) || want.some((word) => spKey(word) === 'anywhere');
function ssFits(place, want = []) {
  if (ssEverywhere(want)) return true;
  const parts = String(place || '').split(/[/;|•·\n]|\bor\b/).map((one) => one.trim()).filter((one) => one && !spVague(one));
  if (!parts.length) return null;
  if (parts.some((part) => want.some((word) => spOne(part, word)))) return true;
  // "Remote, Europe" names no country a person must be in: unknown when a country there is wanted.
  return parts.some(spWide) && !want.every((word) => SP_AREAS[spKey(word)]?.overseas) ? null : false;
}
// Dublin + IE: "Dublin, Ireland". A town's name alone can mean the wrong continent. "London, UK" already says it.
const SP_SHORT = { 'United States': /(?<![A-Za-z])(?:USA?|U\.S\.A?\.?)(?![A-Za-z])/, 'United Kingdom': /(?<![A-Za-z])(?:UK|GB|U\.K\.)(?![A-Za-z])/, 'United Arab Emirates': /(?<![A-Za-z])UAE(?![A-Za-z])/ };
function ssWithCountry(place, country) {
  const name = SP_COUNTRIES[String(country || '').toUpperCase()] || ssOne(country), said = ssOne(place);
  if (!name || said.toLowerCase().includes(name.toLowerCase()) || SP_SHORT[name]?.test(said)) return said;
  return [said, name].filter(Boolean).join(', ');
}
