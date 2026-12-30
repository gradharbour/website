// Scrape Studio inside GradHarbour: the languages of an advert (docs/SCRAPE-STUDIO.md, "Languages"). Most people speak one or two, so a
// job that needs one more is no job for them. Plain word matching, no database and no network: when an advert does not clearly say something, nothing is said.
//   ssLanguages(title, text) { written, speaks, plus }, all of them codes
//   written   the languages the advert is written in: "en", "de en"
//   speaks    those its job needs besides English, in groups with a space between them. Every group is needed, and of a group, "fr/nl", one language is
//             enough: "de fr/nl" is German, and French or Dutch. '' when it needs none. English is never named: the adverts are for people who speak it
//   plus      those that are only a plus: "es it"
// "xx" is a language the advert does not name ("fluent in a second European language").
const slSet = (words) => new Set(words.split(' '));
const SL_CODE = new Map(FIT_TONGUES.flatMap(([code, ...names]) => names.map((name) => [name.toLowerCase(), code])));

// ---------- Written in ----------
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

// ---------- The words around a language ----------
const SL_ALL = [...SL_CODE.keys()].sort((a, b) => b.length - a.length).join('|');
const SL_FOREIGN = new RegExp(`(?<![\\p{L}\\p{N}_])(?!english)(?:${SL_ALL})(?![\\p{L}\\p{N}_])`, 'iu');
const SL_AND = slSet('and & + > < into to'), SL_OR = slSet('or |');
const SL_JOIN = slSet('& ( ) + , / > < | and both either into or to');  // what joins the languages of one list
const SL_KIND = slSet('american austrian belgian brazilian british canadian european latam latin mexican modern simplified standard swiss traditional'); // "Brazilian Portuguese"
const SL_BETWEEN = slSet('a advanced an at b1 b2 basic business c1 c2 command communication conversational excellent fluency fluent fluently full good high in intermediate language languages least level minimum native near of oral'
  + ' professional professionally proficiency proficient proficiently skills solid speak speaker speaking spoken strong the tongue verbal very well working written'); // may stand between two of them: "native German and fluent English"
const SL_SURE = slSet('b2 bilingual c1 c2 conversational fluency fluent fluently multilingual native proficiency proficient proficiently speak speaker speakers speaking speaks spoken tongue trilingual'); // before a language: it is asked for
const SL_GRADE = slSet('advanced b1 b2 basic bilingual business c1 c2 conversational excellent fluent high intermediate native near professional proficient working'); // the same with "level": "business level Japanese"
const SL_WEAK = slSet('communication language languages oral verbal written'); // the same, when nothing follows that the word could describe: "written French" yes, "written French law" no
const SL_WEAKER = slSet('business command communicate excellent knowledge level mastery professional skills work working'); // the same, and not before "and" either: "knowledge of Irish and European law"
const SL_LIGHT = slSet('& ( ) + , / : ; > < | a ability able additional an and another any are as at b1 be both direction e either european example following from full fully further g good high highly in into is least level levels like main more'
  + ' must my near of one or other our pair plus professionally read reading required requirement requirements skill strong such the these to two very well with write writing your');
const SL_AFTER = slSet('b2 c1 c2 compulsory essential fluency fluent mandatory mother native necessary needed proficiency proficient required skills speaker speakers'); // "German required", "German speakers"
const SL_ABLE = slSet('abilities ability capabilities capability communication competence competency expertise knowledge'); // "German language ability"
const SL_ENDS = slSet('a across and are as at b1 because both but by desirable during for from in is on or plus preference preferred since so that through to via when where which while who will with within would' + ' ' + [...SL_AFTER].join(' '));
const SL_THINGS = slSet('accounts audiences authorities banks based brands business businesses citizens client clients colleagues companies companies\' company cuisine culture customer customers developers driving'
  + ' employment entity events food gaap government headquartered hotels investors law laws listed made market markets media nationals office offices owned partners passport payroll people press'
  + ' prospects region regions regulation regulations regulatory retailers schools sites stakeholders stores students subsidiaries subsidiary suppliers tax team teams universities user users');
const SL_SPOKEN_IN = slSet('area areas audience audiences belux clients communities community countries country customers market markets population region regions territories territory users world');
const SL_CALLERS = slSet('callers clients customers guests members merchants partners patients users'), SL_TALKS = slSet('assist assisting communicate communicating respond responding serve serving speak speaking support supporting talk talking'); // "communicate with German speaking customers"
const SL_TRADE = slSet('air airlines bakery bank barber barbers bbq chef chefs consulate cook cooks cuisine embassy food foods kitchen massage medicine polisher restaurant restaurants shepherd tapas wine wines');
const SL_LINKS = slSet('and or & + / ,');
const SL_LAW = slSet('act employment gaap law laws legislation market markets procurement regulation regulations standard standards tax');
const SL_MANY = /\b(?:interpreters|linguists|natives|speakers|translators)\b/i; // "French and German speakers": each of them speaks one
const SL_WORDS_WORK = slSet('interpretation interpreter interpreters linguist linguists proofreader subtitler transcription translation translations translator translators'); // whoever does this knows them
const SL_OPTIONAL = /\b(?:nice[- ]to[- ]have|bonus|prefer(?:red|ably|ence|able)?|desir(?:able|ed)|ideally|(?:be|is|are) ideal(?! for\b)|beneficial|benefit|helpful|welcomed?|advantage(?:s|ous)?|assets?|optional|useful|appreciated|encouraged|valued|valuable|recommended|priority|prioriti[sz]ed|(?:if|where) applicable|may be (?:required|needed)|(?:a|an|is|are|as|be|big|huge|strong|real|definite|major|significant) (?:[\w-]+ )?plus)\b/i;
const SL_MUST = /\b(?:required|requirement|mandatory|must|essential|necessary|needed|compulsory|prerequisite)\b/i;
const SL_NEVER = /(?:\bno\b|\bnot\b|n['’]t\b|\bnever\b|\bwithout\b)(?: \w+){0,4} (?:required|essential|necessary|needed|mandatory|prerequisite|must|requirement|need)\b/i;
const SL_INSTEAD = /^\W*(?:\([^)]*\)\W*)?or (?:have|experience|equivalent|a |an |strong|are |possess|willing)/i; // "Spanish, or experience in Latin America"
const SL_OR_ELSE = /,\s*or (?:(?:professional|working|native|business|full|strong) )*(?:fluency|proficiency|fluent|knowledge)\b[^,;.]{0,20}$/i; // the same the other way round: "a background in law, or fluency in French"
const SL_OTHER_THING = /\b(?:experience|knowledge|familiarity|background|degree|licen[cs]e|ability)\b/i;
const SL_OPTIONAL_PART = /nice[- ]to[- ]have|bonus|preferred|desir(?:able|ed)|even better|good to have|plus(?:es| points)|apart|stand out|would be (?:great|nice|good)|ideally|extra|advantage|you may also|a plus\b|^\W*plus\s*:/i;
const SL_OTHER_PART = /^(?:(?:key|minimum|basic|core|essential|main|job|role|required|technical|soft|the|your|our|general) )*(?:requirements?|qualifications?|responsibilit(?:y|ies)|skills|languages?|experience|benefits?|perks|compensation|location|eligibility|profile|background|duties|criteria)(?: (?:&|and|\/) \w+| required)?$|^(?:what|who|why|how|about|where|your|our|the role)\b/i;
const SL_NO_HEAD = /\b(?:experience|years?|months?|knowledge|degree|ability|familiarity|background)\b.*(?:preferred|desir|advantage|bonus|plus|ideally)/i; // "Two years of experience preferred" is a line of the list, no heading
const SL_CUT = new RegExp(`(?<!languages;)(?<=[.;!?])\\s+|\\s[•·▪]\\s|,\\s+(?=(?:and |but |while )?(?:(?:good|basic|working|any|additional) )?(?:knowledge|proficiency|fluency|fluent) |(?!(?:${SL_ALL}) )\\w+ (?:is|are|would be|as) (?:an? )?(?:\\w+ )?(?:plus|bonus|advantage|asset|nice|desirable|preferred|beneficial))`, 'i');
const SL_TOKEN = /[\p{L}\p{N}]+|[^\p{L}\p{N}_\s]/gu;
const SL_GROUP = /\b(?:(?<nordic>nordics?|scandinavian)|european|foreign) languages?\b|\b(?<vague>second|additional|another|other|further)(?: (?!official)\w+)? languages?\b/i;
const SL_MACHINE = /\b(?:programming|coding|scripting|compiled|python|java|javascript|typescript|golang|kotlin|scala|ruby|sql|php|swift|rust|c\+\+|c#)/i;
const SL_TITLE_ANY = /\b(?:(?:bi|tri|multi)[- ]?lingual|language speakers?)\b/i;
const SL_NORDIC = ['sv', 'da', 'no', 'fi'];
// "one of French, German", "another language such as", and the other way round: "all of these".
const SL_ONE = /\b(?:(?:at least )?(?:one|1)|any|either|another|second|additional|other)\b(?: or (?:more|two|both)\b)?(?:[ (]+[\p{L}]+){0,4}[ :(,]*$|\b(?:such as|e ?\.? ?g\.?|like|for example|for instance|including)\W*$/iu;
const SL_ONE_AFTER = /^\W*(?:languages?\W+)?(?:at least )?(?:one|either|any) (?:of|is|or)\b/i;
const SL_WHOLE = /\b(?:all|each|both) (?:of )?(?:the |these |those )?(?:following )?(?:languages? )?\W*$/i, SL_WHOLE_AFTER = /^\W*(?:languages?\W+)?(?:all|both)\b[^.;]{0,30}\b(?:required|needed|mandatory|essential|must|necessary|fluent)/i;
const SL_OPEN = /\b(?:another|additional|second|other|any|one)\b[^.;]{0,40}\blanguages?\W{0,3}(?:such as|e ?\.? ?g\.?|like|for example|including)\W*$/i; // one that is not in the list does it too
const SL_MUST_AFTER = /^\s*(?:[([–—:*-]\s*)?(?:(?:is|are|will be)\s+)?(?:[\w-]+\s+){0,4}?(?:an? )?(?:required|requirement|mandatory|must|essential|necessary|needed|compulsory|prerequisite)\b/i;
const SL_LEVEL_AFTER = /^\s*(?:[([–—:,*-]\s*)?(?:(?:at|to|with|of|on|is|are)\s+)?(?:an?\s+|the\s+)?(?:(?:minimum|min\.?|least|high|good|excellent)\s+)?(?:of\s+)?(?:cefr\s+)?(?:level\s+)?(?:[abc][12]\b|native|fluent|fluency|proficien|mother tongue|(?:business|professional|conversational|working|advanced|intermediate|basic|near native|bilingual)\b[^.;,]{0,14}\b(?:level|fluency|proficiency|proficient|fluent|command|knowledge)\b|(?:conversational|advanced|intermediate|basic|bilingual)\s*(?:$|[).,;]))/i;
const SL_TONGUE_AFTER = /^\s*(?:\w+\s+)?(?:as|is)\s+(?:(?:their|your|an?|the|his|her|our)\s+)?(?:(?:first|native|main|mother|second|working)\s+)?(?:language|tongue)\b/i;
const SL_WRITES = /\b(?:write|writes|writing|written|present|presenting|negotiate|negotiating)\b(?: [\p{L}]+){1,6} in $/iu; // "written clear messaging in Japanese"
const SL_NOT_PERSON = /\b(?:available|translated|locali[sz]ed|published|offered|app|site|website|product|platform|courses?|lessons?|classes)\b[^.;]{0,40}$/i;
const SL_PLACES = 'all countries|brazil|brasil|portugal|europe|france|canada|belgium|switzerland|austria|germany|mexico|spain|latam|latin america|chile|argentina|colombia|peru|taiwan|hong kong|china|japan|korea|india|italy|sweden|norway|denmark|netherlands|romani[sz]ed|cyrillic|latin|simplified|traditional|usa?|uk|gb|br|pt|mx|es|fr|de|at|ch';
const SL_PLACE = new RegExp(`((?<![\\p{L}])(?:${SL_ALL})) ?\\((?:${SL_PLACES})(?: based)?\\)`, 'giu'); // "Portuguese (Brazil)"

const slBare = (piece) => piece.replace(/(?<=[\p{L}\p{N}_])[-‐‑](?=[\p{L}\p{N}_])/gu, ' ').replace(/(?<=\p{L})-(?= (?:and|or)\b)/gu, '').replace(/\band ?\/ ?or\b/gi, 'or').replace(/\b([abc][12])\+/gi, '$1').replace(SL_PLACE, '$1')
  .replace(/\b(?:as well as|in addition to|(?:together|along|combined|coupled|paired) with|alongside)\b/gi, 'and').replace(/\bchinese \((mandarin|cantonese)\)/gi, '$1').replace(/\bbahasa indonesia\b/gi, 'Indonesian').replace(/\bbahasa (?:malaysia|melayu)\b/gi, 'Malay');
// "polish" in small letters is what one does to a table.
const slTokens = (piece) => (piece.match(SL_TOKEN) || []).map((word) => (word === 'polish' ? '' : word.toLowerCase()));

// ---------- Lists of languages ----------
// Languages that belong together, "native French, German or Italian", from their first word to their last: [first, last].
function slChains(t) {
  const out = [];
  for (let i = 0; i < t.length;) {
    if (!SL_CODE.has(t[i])) { i++; continue; }
    const a = i;
    let b = i, joined = false, words = false;
    for (let j = i + 1; j < t.length && j - b < 12; j++) {
      if (SL_CODE.has(t[j])) { if (words && !joined) break; b = j; joined = words = false; }
      else if (SL_JOIN.has(t[j])) joined = true;
      else if (SL_BETWEEN.has(t[j])) words = true;
      else if (!SL_KIND.has(t[j])) break;
    }
    out.push([a, b]);
    i = b + 1;
  }
  return out;
}

// What the languages t[a..b] are to each other. "and" needs both, "or" one of them, a comma does what the next joining word does, and "/" is "or", but
// "English/German" is both. Gives the groups without English; one where English is enough ("French or English") is none. how: 'one', 'all' or ''.
function slGroups(t, a, b, how) {
  const names = [], links = [];
  let link = '';
  for (let i = a; i <= b; i++) {
    const code = SL_CODE.get(t[i]);
    if (code) {
      if (names.at(-1) !== code) { if (names.length) links.push(link || ','); names.push(code); } // "Mandarin Chinese" is one
      link = '';
    } else if (SL_OR.has(t[i])) link = 'or';
    else if (SL_AND.has(t[i])) link = link === 'or' ? link : 'and';
    else if (t[i] === '/' || t[i] === ',') link = link || t[i];
  }
  for (let i = links.length - 2; i >= 0; i--) if (links[i] === ',') { const next = links.slice(i + 1).find((one) => one !== '/'); if (next) links[i] = next; }
  const groups = [[names[0]]];
  names.slice(1).forEach((code, i) => {
    const english = code === 'en' || names[i] === 'en', apart = links[i] === 'and' || (how === 'all' && links[i] !== 'or') || (english && links[i] !== 'or');
    if (apart) groups.push([code]); else groups.at(-1).push(code);
  });
  const foreign = groups.filter((group) => !group.includes('en'));
  return how === 'one' && foreign.length > 1 ? [foreign.flat()] : foreign;
}

// ---------- Is it asked for? ----------
// Do the words around the languages t[a..b] say that somebody has to know them? tail: the text behind them, up to the next ones. 'soft' when only the people
// the job is for speak it ("support Dutch speaking merchants"): that counts when the advert says nothing clearer.
function slAsked(piece, t, a, b, at, tail, listed) {
  let k = b + 1, named = false;
  while (k < t.length && (SL_KIND.has(t[k]) || t[k] === 'language' || t[k] === 'languages')) { named ||= !SL_KIND.has(t[k]); k++; } // "French Canadian", "the German language"
  const next = t[k] || '', sign = Boolean(next) && !/^[\p{L}\p{N}]/u.test(next), end = !next || sign || SL_ENDS.has(next), rest = tail.slice(at[k - 1][1] - at[b][1]);
  if (next === 'speaking') {
    const whom = t.slice(k + 1, k + 5), talks = t.slice(Math.max(0, a - 8), a).some((word) => SL_TALKS.has(word));
    if (whom.some((word) => SL_SPOKEN_IN.has(word))) return talks && whom.some((word) => SL_CALLERS.has(word)) ? 'soft' : false;
    return whom.some((word) => SL_CALLERS.has(word)) ? 'soft' : true;
  }
  if (next === 'speaker' && /^\W*speaker (?:must|should|would|will) also\b/i.test(rest)) return false; // "a native Portuguese speaker must also know Spanish"
  if (SL_AFTER.has(next) || (named && SL_ABLE.has(next)) || t.slice(a, b).some((word) => SL_SURE.has(word) || SL_AFTER.has(word)) || SL_LEVEL_AFTER.test(rest) || SL_TONGUE_AFTER.test(rest)) return true;
  if ((named || ['is', 'are', 'will'].includes(next) || (sign && !',.;/&+'.includes(next))) && SL_MUST_AFTER.test(rest)) return true;
  const alone = t.slice(0, a).every((word) => !word || SL_LIGHT.has(word) || SL_KIND.has(word) || SL_CODE.has(word) || !/^[\p{L}\p{N}]/u.test(word));
  if (alone && end && (named || (listed && !t.slice(k).some((word) => /^\p{L}/u.test(word) && !SL_LIGHT.has(word) && !SL_BETWEEN.has(word))))) return true; // a line of its own: "- Greek language", or "German" under "Languages"
  if (SL_WORDS_WORK.has(next) && t.slice(a, b).some((word) => ['into', 'to', '>', '<'].includes(word))) return true; // "English to French linguists"
  if (/\b(?:translat|interpret)/i.test(piece) && t.slice(a, b).some((word) => ['into', '>', '<'].includes(word)) && end) return true; // "translate patents from English into Korean"
  const thing = SL_THINGS.has(next) && !(next === 'business' && ['fluency', 'fluent', 'level', 'proficiency', 'proficient'].includes(t[k + 1]));
  // The work itself is done in it: "answer guests in German and English".
  const inside = t.slice(a, b + 1);
  if (end && (t[a - 1] === 'in' || (t[a - 1] === 'both' && t[a - 2] === 'in')) && inside.includes('english') && inside.some((word) => SL_CODE.has(word) && word !== 'english') && !SL_NOT_PERSON.test(piece.slice(0, at[a][0]))) return true;
  if (end && SL_WRITES.test(piece.slice(0, at[a][0]))) return true;
  for (let j = a - 1; j >= 0 && j > a - 45; j--) {
    if (SL_SURE.has(t[j]) || (t[j] === 'level' && SL_GRADE.has(t[j - 1]))) return !thing;
    if (t[j] === 'written' && t[j + 1] === 'in' && !['and', '&', '/', 'or', ',', 'both'].includes(t[j - 1])) return false; // "our blog (written in Korean)"
    if (SL_WEAK.has(t[j])) return end;
    if (SL_WEAKER.has(t[j])) return end && !(SL_LINKS.has(next) && (next !== ',' || t.slice(k, k + 9).some((word) => SL_LAW.has(word))));
    if (!SL_LIGHT.has(t[j]) && !SL_KIND.has(t[j]) && !SL_CODE.has(t[j])) return false;
  }
  return false;
}
// Is it at least named as a language that somebody speaks? That is enough for a plus: "French is a plus".
function slNamed(piece, t, b) {
  let k = b + 1;
  while (k < t.length && SL_KIND.has(t[k])) k++;
  const next = t[k] || '';
  if (next === 'language' || next === 'languages' || next === 'speaking' || SL_AFTER.has(next) || SL_ABLE.has(next)) return !(next === 'speaking' && t.slice(k + 1, k + 5).some((word) => SL_SPOKEN_IN.has(word)));
  return (!next || !/^[\p{L}\p{N}]/u.test(next) || SL_ENDS.has(next)) && !t.slice(k, k + 6).some((word) => SL_LAW.has(word));
}

// Needed, only a plus, or neither ("no German needed")? The words behind it say so, then the ones before it, then the heading above it. Only close words
// count, because some adverts are one long line. before and tail end where other languages begin (more: some do behind the tail).
const SL_ASIDE = slSet('also and be both but considered highly is it not oral orally read reading speaking spoken strongly that though verbal verbally very which while will would write writing written');
function slMood(before, tail, bonus, more = false) {
  // "German, ideally at C1" and "German and ideally French": the word belongs to what comes after it.
  const near = tail.slice(0, 120).replace(more ? /\b(?:ideally|preferably)\b/gi : /\b(?:ideally|preferably)\b(?=\W*[\p{L}\p{N}])/giu, ''), never = SL_NEVER.test(before.slice(-25) + near.slice(0, 80));
  let nice = SL_OPTIONAL.exec(near) || /\bplus\W*$/i.exec(tail.slice(0, 110));
  // "Fluent German, a driving licence is an advantage": that is about the licence.
  if (nice && near.slice(0, nice.index).includes(',') && slTokens(near.slice(near.indexOf(','), nice.index)).some((word) => /^[\p{L}\p{N}]/u.test(word) && !SL_LIGHT.has(word) && !SL_BETWEEN.has(word) && !SL_ASIDE.has(word) && !SL_CODE.has(word))) nice = null;
  if (nice && SL_OTHER_THING.test(near.slice(0, nice.index).replace(/^\W*(?:languages? )?\w+/, ''))) nice = null;
  if (never) return nice || bonus || SL_OPTIONAL.test(before) ? 'plus' : '';
  if (SL_INSTEAD.test(near) || SL_OR_ELSE.test(before)) return 'plus';
  const must = SL_MUST.exec(near.slice(0, 80));
  if (must || nice) return !must || (nice && nice.index < must.index) ? 'plus' : 'need';
  if (SL_MUST.test(before.slice(-60))) return 'need';
  return bonus || SL_OPTIONAL.test(before) ? 'plus' : 'need';
}

// ---------- The whole advert ----------
function slInText(text) {
  const needs = [], soft = [], plus = [], vague = [];
  if (!SL_FOREIGN.test(text) && !/\blanguages?\b/i.test(text)) return { needs, soft, plus, vague };
  let optional = false, listed = false;
  for (const line of text.split('\n').map((one) => one.trim()).filter(Boolean)) {
    const named = SL_FOREIGN.test(line), words = line.split(/\s+/).length;
    if (!named && line.length < 90 && words <= (line.endsWith(':') ? 13 : 9) && !'-•*·'.includes(line[0])) {
      const nice = SL_OPTIONAL_PART.test(line) && (line.endsWith(':') || !SL_NO_HEAD.test(line)), other = line.endsWith(':') || SL_OTHER_PART.test(line);
      if (nice) optional = true; else if (other) optional = false;
      if (nice || other || /\blanguages?\b/i.test(line)) listed = /\blanguages?\b/i.test(line) && !/programming|coding|scripting|support/i.test(line);
    }
    if (!named && !SL_GROUP.test(line)) continue;
    const first = /^(?:\W*\([^)]{0,30}\)|[^:.\]]{0,40}[:.\]])/.exec(line), bonus = optional || Boolean(first && SL_OPTIONAL_PART.test(first[0])); // "Nice to have: ..." counts for its whole line
    for (const piece of line.split(SL_CUT).map(slBare)) {
      const at = [...piece.matchAll(SL_TOKEN)].map((hit) => [hit.index, hit.index + hit[0].length]), t = slTokens(piece), chains = slChains(t);
      chains.forEach(([a, b], i) => {
        const until = (n) => (chains[n + 1] ? at[chains[n + 1][0]][0] : piece.length), start = i ? at[chains[i - 1][1]][1] : 0, before = piece.slice(Math.max(start, at[a][0] - 130), at[a][0]);
        let tail = piece.slice(at[b][1], until(i));
        if (chains[i + 1] && /^ ?\([^()]*\)[ ,]*(?:and|or|&) $/.test(tail)) tail += piece.slice(at[chains[i + 1][1]][1], until(i + 1)); // "Swedish (the second language there) and English is a plus"
        const how = SL_WHOLE.test(before) || SL_WHOLE_AFTER.test(tail) || /\b(?:multi|tri)lingual\b/i.test(piece) ? 'all' : SL_ONE.test(before) || SL_ONE_AFTER.test(tail) || SL_MANY.test(before) || SL_MANY.test(t[b + 1]) ? 'one' : '';
        let groups = slGroups(t, a, b, how);
        if (!groups.length) return;
        const mood = slMood(before, tail, bonus, Boolean(chains[i + 1])), asked = mood && slAsked(piece, t, a, b, at, tail, listed);
        // "Fluent in German, French is a plus": the last one is the plus.
        const cut = t.lastIndexOf(',', b);
        if (mood === 'plus' && !bonus && cut > a && b - cut <= 2 && !SL_OPTIONAL.test(before) && (/^\W*(?:also|too)\b/i.test(tail) || t.slice(a, cut).filter((word) => SL_CODE.has(word)).length === 1 || t.slice(a, cut).some((word) => SL_AND.has(word)))) {
          const e = t.slice(a, cut).findLastIndex((word) => SL_CODE.has(word)) + a;
          if (slAsked(piece, t, a, e, at, piece.slice(at[e][1], at[b][0]), false)) { needs.push(...slGroups(t, a, e, how)); groups = slGroups(t, b, b, ''); }
        }
        if (mood === 'need' && asked) (asked === 'soft' ? soft : needs).push(...(SL_OPEN.test(before) ? groups.map((group) => [...group, 'xx']) : groups));
        if (mood === 'plus' && (asked || slNamed(piece, t, b))) plus.push(...groups.flat());
      });
      const group = SL_GROUP.exec(piece);
      if (!group || SL_MACHINE.test(piece)) continue;
      if (/\benglish\W*or\b[^.;]{0,20}$/i.test(piece.slice(0, group.index))) continue; // "English (or another language we support)": English is enough
      const mood = slMood(piece.slice(0, group.index), piece.slice(group.index + group[0].length), bonus), codes = group.groups.nordic ? SL_NORDIC : ['xx'];
      if (mood === 'plus') plus.push(...codes);
      if (mood === 'need' && t.some((word) => SL_SURE.has(word)) && ((group.groups.vague || 'second').toLowerCase() === 'second' || t.includes('english'))) vague.push(codes);
    }
  }
  return { needs, soft, plus, vague };
}

function slInTitle(title) {
  const t = slTokens(slBare(title)), at = [...slBare(title).matchAll(SL_TOKEN)].map((hit) => [hit.index, hit.index + hit[0].length]), sure = [], maybe = [], chains = slChains(t);
  chains.forEach(([a, b], i) => {
    const next = t[b + 1] || '', tail = slBare(title).slice(at[b][1], chains[i + 1] ? at[chains[i + 1][0]][0] : undefined);
    const groups = slGroups(t, a, b, /\b(?:multi|tri)lingual\b/i.test(title) ? 'all' : SL_MANY.test(next) ? 'one' : '');
    // "English into Czech biology"; "(French)", "- Dutch", "Support German": nothing follows that it could describe.
    if (t.slice(a, b).some((word) => ['into', 'to', '>', '<'].includes(word)) || slAsked(slBare(title), t, a, b, at, tail, false) || next === 'language' || next === 'languages' || !/^[\p{L}\p{N}]/u.test(next)) sure.push(...groups);
    else if (!SL_TRADE.has(next)) maybe.push(...groups.filter((group) => !group.includes('ga')));
  });
  return { sure, maybe };
}

// The same group once, and none that a smaller one covers already: who needs German has "German or Dutch" too.
function slMerge(groups) {
  const sets = groups.map((group) => [...new Set(group)].sort((a, b) => (a === 'xx') - (b === 'xx') || (a < b ? -1 : 1)));
  return sets.filter((group, i) => !sets.some((other, j) => j !== i && other.every((code) => group.includes(code)) && (other.length < group.length || j < i)));
}
function slText(groups) {
  let text = '';
  for (const group of slMerge(groups).map((one) => one.join('/')).sort()) if (text.length + group.length < 120) text += (text ? ' ' : '') + group;
  return text;
}
function ssLanguages(title, text) {
  const { sure, maybe } = slInTitle(String(title || '')), said = slInText(String(text || ''));
  // A title is short: "German and French speakers" can be one of the two, and then the text says so.
  const either = said.needs.filter((group) => group.length > 1), named = [...sure.filter((group) => !(group.length === 1 && sure.length > 1 && either.some((other) => sure.filter((one) => one.length === 1 && other.includes(one[0])).length > 1 && other.includes(group[0])))), ...said.needs];
  const needs = named.length ? named : said.soft.length ? said.soft : said.vague.length ? said.vague : SL_TITLE_ANY.test(title) ? [['xx']] : text ? [] : maybe, known = new Set(needs.flat());
  return { written: slWritten(String(text || '')).join(' '), speaks: slText(needs), plus: [...new Set(said.plus)].filter((code) => !known.has(code)).sort().slice(0, 10).join(' ') };
}
