// Scrape Studio inside GradHarbour: what the words of an advert say (docs/SCRAPE-STUDIO.md). Plain word matching, no database and no
// network. Its rules came from Scrape Studio and are careful in one direction: when an advert does not clearly say something, nothing is said.
//   ssPlain(html)            the readable text of an advert, one line for each paragraph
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
