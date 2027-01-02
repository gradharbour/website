// Jobs from "Jobs found" for a customer's list (docs/SCRAPE-STUDIO.md, "Jobs for a customer"). Rules:
//   - A job is suggested to the team. A teammate puts it on the customer's list, and somebody decides it there like every other role. With the
//     setting "Jobs found" on "Add" (gh.jobs, off for everybody) the best ones go on the list by themselves, up to the day's number.
//     Nothing here ever decides a role or makes a CV, so the customer sees nothing of it.
//   - First the stops: what may never be suggested, however well the title fits. Then a score of 0 to 100. Under the customer's lowest fit
//     (schedule.min_fit) nothing is kept.
//   - The score and the reasons are for the team only. They are not in the customer's pages and not in the copy of their data.
//   - What an advert does not say costs some points and is said ("Level not stated"). It is never read as a no.

// ---------- Words of a job title ----------
// Other ways to write the same job, for finding it: the title must hold all words of one of them.
const FIT_SAME_JOB = [['sales development representative', 'sdr', 'business development representative', 'bdr', 'business development executive'], ['customer success manager', 'csm'],
  ['software engineer', 'software developer', 'swe'], ['front end developer', 'frontend developer', 'front end engineer', 'frontend engineer'],
  ['back end developer', 'backend developer', 'back end engineer', 'backend engineer'], ['full stack developer', 'fullstack developer', 'full stack engineer', 'fullstack engineer'],
  ['human resources', 'hr'], ['user experience', 'ux'], ['quality assurance', 'qa']];
const FIT_PAIRS = [[/ front end /g, ' frontend '], [/ back end /g, ' backend '], [/ full stack /g, ' fullstack '], [/ human resources /g, ' hr '], [/ user experience /g, ' ux '],
  [/ quality assurance /g, ' qa '], [/ health care /g, ' healthcare '], [/ (?:entry|mid) level /g, ' junior ']];
// Words that say how senior a job is, or how it is done, and not which job it is.
const FIT_LEVELS = [['intern', /\b(?:interns?|internships?|placements?|working student)\b/], ['head', /\b(?:director|head of|vice president|s?vp|general manager|managing partner)\b/],
  ['lead', /\b(?:principal|team lead(?:er)?|supervisor|lead(?!s|\s+(?:generation|gen|management|qualification|conversion|sourcing)))\b/], ['senior', /\b(?:senior|sr|snr|experienced|iii|iv)\b/],
  ['graduate', /\b(?:graduates?|grad|trainee|apprentice(?:ship)?|entry level|early careers?)\b(?! (?:recruit|talent|admissions))/], ['junior', /\b(?:junior|jr|jnr)\b/],
  ['mid', /\b(?:mid|mid level|intermediate|ii)\b/]];
const FIT_RANK = { intern: 0, graduate: 1, junior: 2, mid: 3, senior: 4, lead: 5, head: 6 };
const FIT_LEVEL_WORDS = { intern: 'internship', graduate: 'graduate', junior: 'junior', mid: 'mid', senior: 'senior', lead: 'lead', head: 'head' };
// The levels a customer looks for, by what they chose on their form ("Entry or graduate", "Mid-level", "Senior", "Lead or manager").
const FIT_WANTED = { entry: [1, 2], mid: [2, 3], senior: [4, 4], lead: [5, 6] };
const FIT_PLAIN = new Set(('intern internship placement graduate grad trainee apprentice apprenticeship junior jr jnr mid intermediate senior sr snr experienced principal lead leader head director '
  + 'i ii iii iv 1 2 3 role job position vacancy opportunity remote hybrid onsite office site full part time permanent contract contractor temporary temp fixed term month maternity cover ftc shift day night weekend '
  + 'm f d w x h v div all gender immediate start urgent new emea europe european uk ireland irish dublin global international regional national programme program scheme 2025 2026 2027').split(' '));
// Words that make it another job when they stand behind the wanted title: "Data Analyst Recruiter", "Nurse Manager".
const FIT_OTHER_JOB = new Set(('manager director supervisor recruiter recruitment trainer teacher tutor lecturer coordinator administrator assistant consultant engineer analyst developer specialist executive '
  + 'representative officer technician architect designer scientist planner buyer clerk partner advisor adviser operator instructor researcher agent support').split(' '));

const FIT_JOB_WORD = /(?:er|or|ist|ista|yst|ant|ian|ive|ect|sdr|ae|csm|swe|nurse|clerk|associate|chef|admin|partner|secretary|paralegal)$/;
// Words a hundred kinds of jobs end with. Alone they name none ("Administrator" does).
const FIT_WIDE = new Set('manager engineer analyst developer specialist executive representative officer coordinator administrator assistant consultant scientist designer architect technician associate advisor adviser'.split(' '));
// Two words with "and" that are one field.
const FIT_ONE_FIELD = /^(?:health|research|learning|training|food|mergers|trust|data|environment(?:al)?)\b/i;

// The jobs a customer wishes for, one by one. The form is free text: "Data/Business Analyst" is two, "Software Engineer or Developer" too, and what
// stands in brackets is no job ("Data Analyst (SQL, Python)"), only a level is kept from there.
function fitWishes(text) {
  const bare = String(text || '').slice(0, 1000).replace(/\(([^()]*)\)?/g, (all, inside) => (!/,/.test(inside) && fitLevelOf(inside) ? ' ' + inside + ' ' : ' '));
  const last = (one) => one.split(' ').at(-1), job = (one) => FIT_JOB_WORD.test(last(one).toLowerCase()), wide = (one) => FIT_WIDE.has(last(one).toLowerCase());
  return [...new Set(jfRoles(bare).flatMap((name) => {
    const wish = name.replace(/^(?:any(?:thing)?|something|all)\s+(?:in\s+)?/i, '').replace(/^(?:jobs?|roles?|positions?|work)\s+in\s+/i, '');
    const parts = wish.split(/\s*\/\s*|\s+or\s+/i).map((one) => one.trim()).filter(Boolean);
    return parts.flatMap((one, at) => {
      // "Data/Business Analyst": the first one is an analyst too. "Software Engineer or Developer": the second one is for software too.
      if (at < parts.length - 1 && !job(one) && wide(parts.at(-1)) && parts.at(-1).includes(' ')) return [one + ' ' + last(parts.at(-1))];
      if (at && !one.includes(' ') && wide(one) && parts[0].includes(' ') && wide(parts[0])) return [parts[0].slice(0, parts[0].lastIndexOf(' ')) + ' ' + one];
      const both = one.split(/\s+(?:and|&)\s+/i);
      return both.length === 2 && job(both[0]) === job(both[1]) && !FIT_ONE_FIELD.test(one) ? both : [one];
    });
  }))].slice(0, FIT_WISHES);
}

const fitJoined = (text) => jfWords(String(text || '').slice(0, 200).replace(/\s*(?:\/|\band\b)\s*/gi, ' & '));
// The words of a title in their order, the short forms and plurals folded as for duplicates (applydeskRoleKey). "&" stays: it says that what is
// before it and behind it belong together.
// field: for a wish that names a field ("Sales"), in which a sales development representative is not one word.
function fitTokens(text, field = false) {
  let line = fitJoined(text);
  for (const [phrase, short] of field ? FIT_PAIRS : [...FIT_PAIRS, ...APPLYDESK_ROLE_PHRASES]) line = line.replace(phrase, short);
  return line.split(' ').filter(Boolean).map((word) => APPLYDESK_ROLE_WORDS[word] ?? word).filter(Boolean)
    .map((word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word));
}
const fitCore = (tokens) => tokens.filter((word) => word !== '&' && !FIT_PLAIN.has(word));
// A title in its parts: "Data Analyst - Pricing (Dublin)" is three. The job is in the first part that names it.
const fitParts = (title) => String(title || '').slice(0, 200).split(/\s[-–—|:]\s*|\s*[(),;[\]]\s*|\s(?:to|for|in|with|at|within|of)\s/i);
const fitWordsOf = (parts, field) => parts.map((part) => fitTokens(part, field)).filter((part) => part.length);
const fitLevelOf = (title) => {
  const line = jfWords(title);
  return FIT_LEVELS.find(([, words]) => words.test(line))?.[0] ?? '';
};

// One part of a title against one wanted title: how many points of 50, or 0 when it is another job.
function fitPart(part, wanted) {
  const at = wanted.map((word) => part.indexOf(word));
  if (at.includes(-1)) return 0;
  const [from, to] = [Math.min(...at), Math.max(...at)];
  const between = part.slice(from, to + 1).filter((word) => !wanted.includes(word));
  // "Data Centre Analyst" is no data analyst. "HR & Payroll Administrator" is an HR administrator.
  if (fitCore(between).length && !between.includes('&')) return 0;
  const [before, behind] = [fitCore(part.slice(0, from)), fitCore(part.slice(to + 1))];
  const other = behind.some((word) => FIT_OTHER_JOB.has(word)) && !part.slice(to + 1).includes('&');
  // Who wishes for "Sales" or "Customer service" names a field and not a job, so every job in it is close, a manager's less.
  if (other && FIT_JOB_WORD.test(wanted.at(-1))) return 0;
  return other ? (behind.includes('manager') ? 30 : 40) : 50 - Math.min(8, 3 * (before.length + behind.length + fitCore(between).length));
}

function fitTitle(title, roles, level) {
  const cut = fitParts(title), jobs = fitWordsOf(cut, false);
  let best = { points: 0, role: null };
  for (const role of roles) {
    if (role.only && role.only !== level) continue;
    const parts = role.field ? fitWordsOf(cut, true) : jobs;
    for (const part of parts) {
      const points = fitPart(part, role.wanted);
      if (points > best.points) best = { points, role };
    }
    // "Analyst, Data" and "Manager - Product Marketing": the first two parts the other way round.
    if (!best.points && parts.length > 1) {
      const points = fitPart([...parts[1], ...parts[0]], role.wanted);
      if (points > best.points) best = { points: points - 5, role };
    }
  }
  return best;
}

// ---------- Languages ----------
// Every language with its code (the shortest one it has) and the names people write, the first one being the name we show. Mandarin and Cantonese are two:
// who speaks one does not speak the other.
const FIT_TONGUES = ('en English|ga Irish Gaeilge|cy Welsh Cymraeg|de German Deutsch|fr French Français Francais Francophone|es Spanish Español Espanol Castilian|it Italian Italiano|pt Portuguese Português Portugues|nl Dutch Flemish Nederlands|'
  + 'sv Swedish Svenska|da Danish Dansk|no Norwegian Norsk|fi Finnish Suomi|is Icelandic|pl Polish Polski|cs Czech|sk Slovak Slovakian|hu Hungarian|ro Romanian|bg Bulgarian|hr Croatian|sr Serbian|bs Bosnian|sl Slovenian Slovene|'
  + 'mk Macedonian|sq Albanian|el Greek|tr Turkish|ru Russian|uk Ukrainian|be Belarusian|et Estonian|lv Latvian|lt Lithuanian|ca Catalan Catalán|eu Basque|gl Galician|mt Maltese|lb Luxembourgish|rm Romansh|ar Arabic|he Hebrew|'
  + 'fa Persian Farsi|ku Kurdish|ps Pashto|hy Armenian|ka Georgian|az Azerbaijani|kk Kazakh|ky Kyrgyz|uz Uzbek|tg Tajik|tk Turkmen|mn Mongolian|hi Hindi|ur Urdu|bn Bengali Bangla|pa Punjabi|ta Tamil|te Telugu|kn Kannada|ml Malayalam|'
  + 'mr Marathi|gu Gujarati|or Odia|as Assamese|ne Nepali|si Sinhala Sinhalese|zh Chinese Mandarin Putonghua Guoyu|yue Cantonese|ja Japanese|ko Korean|th Thai|vi Vietnamese|id Indonesian Bahasa|ms Malay|tl Tagalog Filipino|km Khmer|'
  + 'lo Lao|my Burmese|sw Swahili|af Afrikaans|am Amharic|ti Tigrinya|so Somali|ha Hausa|yo Yoruba|ig Igbo|zu Zulu|xh Xhosa|rw Kinyarwanda').split('|').map((line) => line.split(' '));
const FIT_LANGUAGES = new Map(FIT_TONGUES.flatMap(([code, ...names]) => [[code, { code, name: names[0] }], ...names.map((name) => [jfWords(name).trim(), { code, name: names[0] }])]));
const fitLanguageName = (code) => (code === 'xx' ? 'another language' : FIT_LANGUAGES.get(code)?.name ?? code);
// The languages a job needs in words: "de fr/nl" is "German, and French or Dutch". starts: what somebody has begun to learn, as code and level.
function fitTongues(speaks, starts) {
  const groups = String(speaks || '').split(' ').filter(Boolean).map((group) => group.split('/'));
  return groups.map((group) => group.map((code) => fitLanguageName(code) + (starts?.has(code) ? ` (theirs is ${starts.get(code)})` : '')).join(' or ')).join(groups.some((group) => group.length > 1) ? ', and ' : ' and ');
}
// How adverts of other countries say "all genders": it is written in that language when nobody said which one it is in.
const FIT_GENDERS = [['de', /\(\s*(?:[mwdxgn]\s*[/|,*]\s*){1,3}[mwdxgn]\s*\)/i, /w/i], ['fr', /\bh\s*\/\s*f\b|\bf\s*\/\s*h\b/i, /./], ['nl', /\(\s*m\s*\/\s*v(?:\s*\/\s*x)?\s*\)/i, /./]];
const fitWrittenIn = (title) => FIT_GENDERS.find(([, sign, must]) => { const hit = title.match(sign); return hit && must.test(hit[0]); })?.[0] ?? null;

// ---------- Places ----------
// Countries by the names adverts give them, and the towns customers choose (dist/staff-lists.js) with some others around them.
const FIT_LANDS = [
  ['gb', ['united kingdom', 'great britain', 'uk', 'gb', 'england', 'scotland', 'wales', 'northern ireland'], ['belfast', 'london', 'birmingham', 'bristol', 'cambridge', 'edinburgh', 'glasgow', 'leeds', 'manchester', 'oxford', 'liverpool', 'cardiff', 'derry', 'reading', 'sheffield']],
  ['ie', ['ireland', 'ie', 'republic of ireland', 'eire'], ['dublin', 'cork', 'galway', 'limerick', 'waterford', 'kilkenny', 'sligo', 'athlone', 'dundalk', 'drogheda', 'letterkenny', 'tralee', 'wexford', 'carlow', 'cavan', 'clare', 'donegal', 'kerry',
    'kildare', 'laois', 'leitrim', 'longford', 'louth', 'mayo', 'meath', 'monaghan', 'offaly', 'roscommon', 'tipperary', 'westmeath', 'wicklow', 'shannon', 'ennis', 'naas', 'leixlip', 'bray', 'swords', 'navan']],
  ['de', ['germany', 'deutschland', 'de'], ['berlin', 'cologne', 'frankfurt', 'hamburg', 'munich', 'munchen', 'stuttgart', 'dusseldorf', 'koln']], ['nl', ['netherlands', 'holland', 'nl'], ['amsterdam', 'rotterdam', 'utrecht', 'eindhoven', 'the hague']],
  ['fr', ['france', 'fr'], ['paris', 'lyon', 'toulouse', 'nice', 'lille']], ['es', ['spain', 'espana', 'es'], ['barcelona', 'madrid', 'valencia', 'malaga', 'seville']], ['it', ['italy', 'italia', 'it'], ['milan', 'rome', 'turin']],
  ['pt', ['portugal', 'pt'], ['lisbon', 'porto']], ['be', ['belgium'], ['brussels', 'antwerp', 'ghent']], ['ch', ['switzerland', 'ch'], ['zurich', 'geneva', 'basel']], ['at', ['austria'], ['vienna']], ['lu', ['luxembourg'], []],
  ['pl', ['poland', 'pl'], ['warsaw', 'krakow', 'wroclaw', 'gdansk']], ['cz', ['czechia', 'czech republic'], ['prague', 'brno']], ['hu', ['hungary'], ['budapest']], ['ro', ['romania'], ['bucharest', 'cluj']], ['gr', ['greece'], ['athens']],
  ['dk', ['denmark'], ['copenhagen']], ['se', ['sweden'], ['stockholm', 'gothenburg']], ['no', ['norway'], ['oslo']], ['fi', ['finland'], ['helsinki']], ['ae', ['united arab emirates', 'uae'], ['dubai', 'abu dhabi']],
  ['in', ['india'], ['bengaluru', 'bangalore', 'delhi', 'hyderabad', 'mumbai', 'pune', 'chennai', 'gurgaon', 'noida']], ['sg', ['singapore'], ['singapore']], ['hk', ['hong kong'], ['hong kong']],
  ['us', ['united states', 'united states of america', 'usa', 'us', 'california', 'texas', 'florida', 'ohio', 'massachusetts', 'illinois', 'washington', 'georgia'], ['new york', 'san francisco', 'boston', 'chicago', 'austin', 'seattle', 'los angeles', 'atlanta', 'denver']],
  ['ca', ['canada', 'ontario', 'quebec', 'british columbia'], ['toronto', 'vancouver', 'montreal', 'ottawa']], ['au', ['australia'], ['sydney', 'melbourne', 'brisbane', 'perth']], ['nz', ['new zealand'], ['auckland', 'wellington']]];
const FIT_REGIONS = /^ (?:.* )?(?:europe|emea|eu|eea|worldwide|anywhere|global|globally) /;
const fitHas = (line, words) => line.includes(' ' + words + ' ');
// Parts of a town that adverts name alone. They count as the town.
const FIT_SUBURBS = [['dublin', ['sandyford', 'leopardstown', 'blanchardstown', 'tallaght', 'dun laoghaire', 'swords', 'ballsbridge', 'citywest', 'cherrywood', 'parkwest', 'park west', 'dundrum', 'clondalkin', 'lucan', 'malahide', 'santry', 'finglas', 'ballymount',
  'ballycoolin', 'grand canal dock', 'grand canal square', 'sandymount', 'stillorgan', 'blackrock', 'dublin airport', 'damastown', 'mulhuddart', 'clonskeagh', 'donnybrook', 'ringsend', 'ifsc']],
['cork', ['ringaskiddy', 'little island', 'carrigtwohill', 'ballincollig', 'blackpool', 'mahon point']], ['galway', ['oranmore', 'parkmore', 'ballybrit']], ['limerick', ['raheen', 'castletroy', 'plassey', 'annacotty']]];
// The words of an advert's place, without the way of working.
const fitWhere = (place) => {
  const line = jfWords(place).replace(/ (?:fully )?(?:remote|hybrid|onsite|on site) /g, ' ');
  return line + FIT_SUBURBS.filter(([town, parts]) => !fitHas(line, town) && parts.some((part) => fitHas(line, part))).map(([town]) => town + ' ').join('');
};
// An American state behind a comma: "Dublin, OH", "Dublin, CA". IN, OR, ME and DE are left out: they are words, or Germany.
const FIT_US_STATES = /,\s*(?:AZ|CA|CT|FL|GA|IL|MA|MD|MI|MN|MO|NC|NH|NJ|NV|NY|OH|PA|SC|TN|TX|UT|VA|WA|WI)(?![A-Za-z])/;
// The countries a place names itself ("Dublin, Ireland", "UK or Ireland") and the ones its towns lie in. "Northern Ireland" is not Ireland.
function fitLand(line, place = '') {
  const plain = line.replace(/ northern ireland /g, ' gb '), named = FIT_LANDS.filter(([, names]) => names.some((name) => fitHas(plain, name))).map(([land]) => land);
  if (FIT_US_STATES.test(place) && !named.includes('us')) named.push('us');
  return { named, towns: FIT_LANDS.filter(([, , towns]) => towns.some((town) => fitHas(plain, town))).map(([land]) => land) };
}
// Whether a line says nothing but countries: "Ireland", "UK or Ireland".
const fitOnlyLands = (line, named) => {
  let rest = line;
  for (const [id, names] of FIT_LANDS) if (named.includes(id)) for (const name of [...names].sort((a, b) => b.length - a.length)) rest = rest.replace(' ' + name + ' ', '  ');
  return /^(?:\s|or|and|&|the)*$/.test(rest);
};
// Where a customer wants to work. The form is free text here too: "Greater Dublin Area", "Dublin 2", "All of Ireland", "Dublin or Cork".
const FIT_BEFORE_PLACE = /^(?:(?:anywhere(?= in)|any county|all(?: over| of)?|greater|central|north|south|west|east|near(?: to)?|around|close to|outside|county|city of|co\.?|in|of|within)\s+)+/i;
const FIT_BEHIND_PLACE = /(?:[\s,]+(?:city(?: cent(?:re|er))?|cent(?:re|er)|area|region|suburbs?|any county|(?:(?:and|&|or)\s+)?(?:the\s+)?(?:surround(?:s|ing)?(?:\s+(?:areas?|counties))?|nearby)|only|preferred|if possible|\d{1,2}w?))+$/i;
function fitWherever(text) {
  const wishes = String(text || '').slice(0, 1000).replace(/[()]/g, ' ').split(/[,;|\n]+/).map((one) => one.replace(/\s+/g, ' ').trim().replace(FIT_BEHIND_PLACE, '')).flatMap((one) => one.split(/\s*\/\s*|\s+(?:or|and|&)\s+/i)).filter(Boolean);
  const move = (one) => /\b(?:relocat\w*|willing to move|no preference|flexible)\b/i.test(one), places = [];
  for (const wish of wishes.filter((one) => !move(one))) {
    const name = wish.replace(FIT_BEFORE_PLACE, '').replace(FIT_BEHIND_PLACE, ''), words = jfWords(name), land = fitLand(words), country = land.named.length && fitOnlyLands(words, land.named) ? land.named[0] : null;
    // "Dublin, Ireland" is one place: the country only says where the town is. "Ireland, Dublin" and "Dublin, anywhere in Ireland" are two.
    if (country && name === wish && places.some((place) => !place.country && place.lands.includes(country))) continue;
    // The town alone, when more was written around it.
    const town = country ? null : FIT_LANDS.filter(([id]) => !land.named.length || land.named.includes(id)).flatMap(([, , towns]) => towns).find((one) => fitHas(words, one));
    if (words.trim()) places.push({ name, words: town ? ' ' + town + ' ' : words, country, lands: land.named.length ? land.named : land.towns });
  }
  return { places, moves: wishes.some(move) };
}
const FIT_REMOTE = / (?:fully )?(?:remote|remotely|work from home|wfh|telecommute|home based) /;
// The places of somebody who said which countries they look in: each belongs to its own country, so "Dublin" of who looks in the USA is the one in Ohio. A country without a
// place, or with its own name as the place, is all of it. away: places that lie in another country than the one they stand under. Nobody said whether they may work there, so
// no job there is suggested, and the details say it (details-checklist.mjs). null: the countries were never asked (landSaid), and everything stays as it was.
const FIT_NAMESAKES = new Set(['US', 'CA', 'AU', 'NZ', 'ZA']); // countries whose towns have the names of others: Cambridge, Perth, Dublin
function fitAbroad(profile) {
  if (!landSaid(profile)) return null;
  const places = [], away = [];
  let moves = false;
  for (const code of landsOf(profile)) {
    const low = code.toLowerCase(), all = { name: landName(code), words: ' ' + jfWords(landName(code)).trim() + ' ', country: low, lands: [low], of: code }, said = fitWherever(landOf(profile, code).locations), own = [];
    moves ||= said.moves;
    for (const place of said.places) {
      if (place.country === low || place.words.trim() === all.words.trim() || /^(?:anywhere|any|everywhere|worldwide)$/i.test(place.name)) own.push(all);
      else if (place.lands.length && !place.lands.includes(low) && (place.country || !FIT_NAMESAKES.has(code))) away.push({ name: place.name, land: place.lands[0].toUpperCase() });
      else own.push({ ...place, country: null, lands: [low], of: code });
    }
    places.push(...(own.some((one) => one.country) || !said.places.length ? [all] : own));
  }
  return { places, moves, away: away.filter((one) => !landsOf(profile).includes(one.land) || !places.some((place) => place.of === one.land && (place.country || place.name === one.name))) };
}

// ---------- The customer, once for all jobs ----------
// profile: what they confirmed (application_permissions.profile_json). today: the Irish date. person.declined: fitDeclinedKeys.
// The languages somebody speaks, by their codes. Nearly every advert that needs a language wants it fluent, so it counts from B2 on. Who has begun to learn
// it reads why the job was left out.
function fitSpeaks(languages) {
  const speaks = new Set(['en']), starts = new Map();
  for (const entry of Array.isArray(languages) ? languages : []) {
    const known = FIT_LANGUAGES.get(jfWords(entry?.language).trim().split(' ')[0]);
    if (known && ['A1', 'A2', 'B1'].includes(entry.level)) starts.set(known.code, entry.level); else if (known) speaks.add(known.code);
  }
  return { speaks, starts };
}
function fitPerson(profile, today) {
  const list = (value) => String(value || '').split(/[,;|\n]+/).map((one) => one.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const wishes = fitWishes(profile.roles).map((name) => ({ name, wanted: [...new Set(fitCore(fitTokens(name)))].filter((word) => !JF_JOINING.has(word)), level: fitLevelOf(name) }));
  // "Manager" or "Graduate programme" alone would fit every other job, so they are left out and the page says so.
  // "Graduate Engineer" is a wish for adverts of that level (only).
  const bare = ({ wanted }) => wanted.length === 1 && wanted[0] !== 'administrator' && FIT_WIDE.has(wanted[0]), wide = (role) => !role.wanted.length || (bare(role) && !role.level);
  const roles = wishes.filter((role) => !wide(role)).map((role) => ({ ...role, only: bare(role) ? role.level : null, field: !FIT_JOB_WORD.test(role.wanted.at(-1)) }));
  const chosen = profile.seniority ? FIT_WANTED[detailsLevel(profile.seniority)] : null;
  const named = roles.map((role) => FIT_RANK[role.level]).filter((rank) => rank !== undefined);
  const levels = chosen || named.length ? [Math.min(...(chosen || []), ...named), Math.max(...(chosen || []), ...named)] : null;
  const lands = landSaid(profile) ? landsOf(profile) : null, { places, moves } = fitAbroad(profile) || fitWherever(profile.locations);
  const skills = list(profile.skills).map((name) => ({ name, words: jfWords(name) })).filter((skill) => skill.words.length > 3 || /[^ a-z]/.test(skill.words)).slice(0, 60);
  const { speaks, starts } = fitSpeaks(profile.languages);
  return { lands, roles, tooWide: wishes.filter(wide).map((role) => role.name), levels, speaks, starts, skills, today, places, anywhere: places.some(({ name }) => /^(?:anywhere|worldwide|any|everywhere)$/i.test(name)), home: lands ? lands.filter((code) => code === profile.lives).map((code) => code.toLowerCase()) : fitLand(jfWords(profile.city)).towns,
    ways: new Set([['remote', /remote/i], ['hybrid', /hybrid/i], ['office', /on.?site|office/i]].filter(([, words]) => words.test(profile.workModes || '')).map(([way]) => way)),
    moves: moves || profile.relocate === 'yes', sponsor: profile.sponsorship === 'needs', leftOut: list(profile.exclusions).map((name) => ({ key: applydeskCompanyKey(name), words: jfWords(name) })).filter(({ key }) => key.length > 1), declined: [] };
}
// The roles of a customer the team said no to, newest first ([{ company, role, location, reason }]), as a job is compared with them.
const fitDeclinedKeys = (roles) => roles.map((role) => ({ reason: role.reason, company: applydeskCompanyKey(role.company), words: fitCore(fitTokens(role.role)).join(' '), level: fitLevelOf(role.role), place: jfTown(role.location).toLowerCase() }));

// The job filter: how old a job may be for them (gh.job_days), as the first day that counts, and the words of a title they want or never want.
const fitFresh = (person, settings) => Object.assign(person, { titles: { only: titleWords(settings['gh.title_only']), never: titleWords(settings['gh.title_never']) }, days: settings['gh.job_days'], since: accessAddDays(person.today, -settings['gh.job_days']) });
// What the database can sort out before a job costs any processor time here: levels two steps off and places in another country or town. Never
// stricter than fitJob, which sees whatever is left (check-job-fits.mjs compares the two). null: no limit.
const FIT_LEVEL_SIGNS = { intern: ['intern', 'interns', 'internship'], graduate: ['graduate', 'trainee', 'grad'], junior: ['junior', 'jr', 'jnr', 'entry level'], mid: ['mid', 'intermediate', 'ii'], senior: ['senior', 'sr', 'snr', 'iii', 'iv', 'experienced'], lead: ['principal', 'lead', 'leader', 'supervisor'], head: ['director', 'head of', 'vice president', 'vp', 'general manager'] };
const FIT_UNCLEAR = new Set(['grad', 'graduate', 'lead', 'leader', 'mid', 'ii', 'iii', 'iv', 'experienced', 'vp']); // may mean something else, so they never sort a job out
const FIT_FAR = ['remote', 'remotely', 'work from home', 'wfh', 'telecommute', 'home based', 'hybrid', 'on site', 'onsite', 'multiple', 'various', 'several', 'nationwide', 'countrywide'];
function fitSieve({ lands: own, levels, places, home, anywhere, moves }) {
  const whole = (words) => words.map((word) => ' ' + word + ' '), out = (rank) => Boolean(levels) && Math.max(levels[0] - rank, rank - levels[1]) > 1;
  const far = Object.keys(FIT_RANK).filter((level) => out(FIT_RANK[level])), near = Object.keys(FIT_RANK).filter((level) => !out(FIT_RANK[level]));
  const lands = FIT_LANDS.filter(([id]) => home.includes(id) || places.some((place) => place.lands.includes(id))), whichever = moves || places.some((place) => place.country);
  const suburbs = FIT_SUBURBS.filter(([town]) => (whichever && lands.some(([id]) => id === 'ie')) || places.some(({ words }) => words === ' ' + town + ' ')).flatMap(([, parts]) => parts);
  // Who said their countries gets jobs of these alone, and of a place in them unless they look in all of one.
  const only = own ? { only: whole([...own, 'WW', ...(own.some((code) => LAND_EUROPE.has(code)) ? ['EU'] : [])]) } : {}, names = own ? whole(own.map((code) => jfWords(landName(code)).trim())) : [];
  if (own && whichever) anywhere = true;
  return { ...only, off: far, offWords: whole(far.flatMap((level) => FIT_LEVEL_SIGNS[level]).filter((word) => !FIT_UNCLEAR.has(word))), keepWords: whole(near.flatMap((level) => FIT_LEVEL_SIGNS[level])),
    ...(anywhere ? {} : { places: [...places.map((place) => place.words), ...whole([...FIT_FAR, ...suburbs]), ...(whichever ? whole(lands.flatMap(([, names, towns]) => [...names, ...towns])) : [])], lands: [...whole(lands.flatMap(([, called]) => called)), ...names], towns: whole(lands.flatMap(([, , towns]) => towns)) }) };
}

// A word is looked for at the start of a word. A short one (SDR, UX, PR) must be the whole word: PR is not "Production".
const fitNeedle = (word) => ' ' + word + (word.length < 4 ? ' ' : '');
// The words a title must hold to be looked at, as the database looks for them (fitNeedle): one list for every way to write a wanted title.
function fitNeedles(person) {
  const ways = person.roles.flatMap(({ name }) => {
    const line = jfWords(name).replace(/ (?:entry|mid) level /g, ' '); // the level is compared by itself (FIT_LEVELS)
    const same = FIT_SAME_JOB.flatMap((group) => group.filter((one) => fitHas(line, one)).slice(0, 1).flatMap((one) => group.map((other) => line.replace(' ' + one + ' ', ' ' + other + ' '))));
    return [line, ...same].map((one) => [...new Set(one.trim().split(' '))].filter((word) => word !== '&' && !JF_JOINING.has(word) && !FIT_PLAIN.has(word)).slice(0, JF_ROLE_WORDS));
  });
  return [...new Set(ways.filter((words) => words.length).map((words) => JSON.stringify(words.map((word) => fitNeedle(word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)))))].map((text) => JSON.parse(text)).slice(0, FIT_WAYS);
}

const FIT_MANY = / (?:multiple|various|several) (?:locations?|sites?|offices?|cities) | (?:nation|country)wide /;
// The country of a job against the countries somebody named, first of all. Then the place in it. codes: those of the job (jpLands), "EU" and "WW" only when it is remote.
function fitPlaceIn(codes, line, person, way, at) {
  const own = codes.filter((code) => person.lands.includes(code)), lows = own.map((code) => code.toLowerCase());
  if (!own.length) return codes.includes('WW') || (codes.includes('EU') && person.lands.some((code) => LAND_EUROPE.has(code))) ? at(15, 'Remote') : { stop: 'a country they did not name' };
  const hit = person.places.find((place) => own.includes(place.of) && (place.country || line.includes(place.words)));
  if (hit) return at(15, hit.name);
  if (way === 'remote') return at(15, 'Remote');
  if (!line.trim() || FIT_MANY.test(line) || fitOnlyLands(line, lows) || own.some((code) => line.trim() === jfWords(landName(code)).trim())) return at(8, 'Town not stated');
  return person.moves ? at(5, 'They would have to move') : { stop: 'another place' };
}
function fitPlace(job, person) {
  const line = fitWhere(job.place), way = job.way ?? jpWay(job);
  const onlyRemote = person.ways.size === 1 && person.ways.has('remote');
  if (onlyRemote && way && way !== 'remote') return { stop: 'not remote' };
  const strange = onlyRemote && !way ? 'Remote not stated' : person.ways.size && way && !person.ways.has(way) ? { remote: 'Remote', hybrid: 'Hybrid', office: 'On site' }[way] + ', not what they chose' : '';
  const at = (points, why) => ({ points: strange ? Math.min(points, 8) : points, why: strange ? [why, strange] : [why] });
  const codes = person.lands ? String(job.country || '').split(' ').filter(Boolean) : [];
  if (codes.length) return fitPlaceIn(codes, line, person, way, at);
  if (!line.trim()) return way === 'remote' ? at(15, 'Remote') : at(8, 'Place not stated');
  const land = fitLand(line, job.place), { named, towns } = land;
  if (FIT_MANY.test(line) && !named.length && !towns.length) return at(8, 'Place not stated');
  // "Dublin, Ohio": the town is right and the country is not. Of several places one is enough.
  const several = /[/;|&]|\bor\b|\band\b/i.test(job.place);
  const hit = person.places.find((place) => (place.country ? named.includes(place.country) || ((several || !named.length) && towns.includes(place.country))
    : line.includes(place.words) && (several || !named.length || !place.lands.length || place.lands.some((one) => named.includes(one)))));
  if (hit) return at(15, hit.name);
  if (person.anywhere) return at(15, 'Any place');
  const near = new Set([...person.places.flatMap((place) => place.lands), ...person.home]);
  const lands = named.length ? [...named, ...(several ? towns : [])] : towns;
  if (way === 'remote') return FIT_REGIONS.test(line) || lands.some((one) => near.has(one)) ? at(15, 'Remote') : lands.length ? { stop: 'remote in another country' } : at(8, 'Remote, country not clear');
  if (!lands.some((one) => near.has(one))) return { stop: 'another place' };
  // Only the country is known, or it is another town and they would move.
  if (named.length && !towns.length && fitOnlyLands(line, named)) return at(8, 'Town not stated');
  return person.moves ? at(5, 'They would have to move') : { stop: 'another place' };
}

// What a role the team said no to takes away from a job that looks like it.
const FIT_DECLINED = { field: 25, employer: 25, level: 15, location: 15 };
function fitDeclined(job, person, level) {
  if (!person.declined.length) return null;
  const words = fitCore(fitTokens(job.title)).join(' '), company = applydeskCompanyKey(job.company), place = jfTown(job.place).toLowerCase();
  let worst = null;
  for (const role of person.declined) {
    const like = role.reason === 'employer' ? company && role.company === company : role.words === words
      && (role.reason === 'level' ? role.level === level : role.reason === 'location' ? role.place === place : true);
    const points = FIT_DECLINED[role.reason] ?? 10;
    if (like && points > (worst?.points ?? 0)) worst = { points, reason: role.reason };
  }
  return worst;
}

// One job against one customer: { score, why } or { stop }. job: a row of job_finds (title, company, place, way, level, speaks, speaksPlus,
// writtenIn, visa, department, freshOn, validUntil). Pure: no database. The two tests an advert can fail before it comes here are in the
// query (closed, past its date, the title without the words) and the one behind it is the employer and title within 90 days (jobsFillTick).
function fitJob(job, person) {
  if (job.validUntil && job.validUntil < person.today) return { stop: 'past its date' };
  if (person.since && job.freshOn < person.since) return { stop: 'older than ' + person.days + (person.days === 1 ? ' day' : ' days') };
  const level = job.level || fitLevelOf(job.title), title = fitTitle(job.title, person.roles, level);
  if (!title.points) return { stop: 'another job' };
  if (person.titles && titleLeftOut(job.title, person.titles)) return { stop: 'a title the filter leaves out' };
  if (person.leftOut.some(({ key, words }) => applydeskCompanyKey(job.company) === key || jfWords(job.company).startsWith(words))) return { stop: 'employer left out' };
  const why = [title.points > 44 ? 'Title fits' : 'Title close to ' + title.role.name];
  // Languages: every group is needed, and of a group one language is enough (studio-languages.mjs). "xx" is another language it does not name. When the
  // advert was not read yet, its title says enough to be careful.
  const codes = (text) => String(text || '').split(' ').filter(Boolean), speaks = (code) => person.speaks.has(code) || (code === 'xx' && person.speaks.size > 1);
  const needs = codes(job.speaks ?? ssLanguages(job.title, '').speaks), lacks = needs.filter((group) => !group.split('/').some(speaks));
  if (lacks.length) return { stop: 'asks for ' + fitTongues(lacks.join(' '), person.starts) };
  const written = codes(job.writtenIn).length ? codes(job.writtenIn) : [fitWrittenIn(job.title)].filter(Boolean);
  if (written.length && !written.some((code) => person.speaks.has(code))) return { stop: 'written in ' + written.map(fitLanguageName).join(' and ') };
  if (person.sponsor && job.visa === 'refuses') return { stop: 'no sponsorship' };
  // Level.
  let points = 8;
  if (!level || !person.levels) why.push(level ? 'Level: ' + FIT_LEVEL_WORDS[level] : 'Level not stated');
  else {
    const rank = FIT_RANK[level], off = Math.max(person.levels[0] - rank, rank - person.levels[1], 0);
    if (off > 1) return { stop: 'level ' + FIT_LEVEL_WORDS[level] };
    points = off ? 6 : 15;
    why.push('Level: ' + FIT_LEVEL_WORDS[level] + (off ? rank > person.levels[1] ? ', one step up' : ', one step down' : ''));
  }
  const place = fitPlace(job, person);
  if (place.stop) return place;
  why.push(...place.why);
  const spoken = needs.map((group) => group.split('/').find(speaks)).filter((code) => code !== 'xx'), extra = codes(job.speaksPlus).find((code) => code !== 'xx' && speaks(code));
  if (spoken.length) why.push(fitTongues(spoken.join(' ')) + ' listed');
  if (extra) why.push(fitLanguageName(extra) + ' is a plus');
  if (person.sponsor) why.push(job.visa === 'offers' ? 'Offers sponsorship' : 'Sponsorship not stated');
  const about = jfWords(job.title, job.department), skill = person.skills.find((one) => about.includes(one.words));
  if (skill) why.push('Skill: ' + skill.name);
  const age = (Date.parse(person.today) - Date.parse(job.freshOn)) / 86400000;
  const before = fitDeclined(job, person, level);
  if (before) why.push('Like one that was declined: ' + (APPLYDESK_DECLINE_REASONS[before.reason] || 'Other').toLowerCase());
  const score = title.points + points + place.points + (skill ? 15 : 8) + (age <= 7 ? 5 : age <= 30 ? 3 : 0) + (extra ? 3 : 0) - (before?.points ?? 0);
  return { score: Math.max(0, Math.min(100, score)), why: why.map((text) => text.slice(0, 80)).slice(0, 8) };
}

// ---------- What is set ----------
// How many a day may be added without a person: the settings gh.jobs and gh.jobs_most (engine-settings.mjs), where "same" means as many as the
// customer's CVs a day. settings: the merged list of one customer.
function jobFitsPlan(settings, dailyCap) {
  const most = settings['gh.jobs_most'] === 'same' ? dailyCap : settings['gh.jobs_most'];
  return { mode: settings['gh.jobs'], mostToday: settings['gh.jobs'] === 'add' ? most : 0 };
}

// ---------- Which customers and which jobs, from the database ----------
const FIT_MARK = 'jobs-fill';                // automation_state: how far every customer was looked after, and jobs-fill:<customer> for one
const FIT_CUSTOMERS = 4;                     // looked after in one run of the 5-minute check
const FIT_WAYS = 40;                         // ways to write the wanted titles that are looked for: D1 takes an expression of 100 levels
const FIT_WISHES = 12;                       // wanted titles, when one entry held two
const FIT_JOBS = 60;                         // jobs scored in one run, for all of them together: about 5 of the 10 ms of processor time
const FIT_ROWS_A_DAY = 2000000;             // rows it may read in a day, of the 5 million the database gives; the first look at 200 customers takes some days
const FIT_WAIT_MS = 60000;                   // a job is looked at when it is a minute old, so none that is just being saved is passed over
const FIT_DECLINED_READ = 40;
const FIT_SOURCE = 'Jobs found';
const FIT_JOB = `j.id, j.title, j.company, j.place, j.way, j.department, j.url, j.level, j.speaks, j.speaks_plus AS speaksPlus, j.written_in AS writtenIn, j.visa, j.country, j.fresh_on AS freshOn, j.valid_until AS validUntil,
  j.updated_at AS updatedAt`;
// How many other customers have this job on their list: a declined or stopped role does not count. job: its address.
const fitOthers = (job, customer) => `(SELECT COUNT(DISTINCT o.candidate_id) FROM matches o WHERE o.url = ${job} AND o.candidate_id <> ${customer} AND o.decision <> 'declined' AND o.withdrawn_at IS NULL AND o.closed_at IS NULL)`;
// Whom jobs are looked for: the service is on and not paused, a paid one covers finding jobs, and they are not leaving. Like applydeskActing
// (applydesk-autopilot.mjs), which is only for those we apply for.
const fitFor = (customer) => `EXISTS (SELECT 1 FROM application_permissions g WHERE g.candidate_id = ${customer} AND g.mode = 'active')
      AND NOT EXISTS (SELECT 1 FROM applydesk_autopilot g WHERE g.candidate_id = ${customer} AND g.running <> 1 AND g.started_at IS NOT NULL)
      AND EXISTS (SELECT 1 FROM customer_services g WHERE g.candidate_id = ${customer} AND +g.removed_at IS NULL AND +g.expires_on >= '${todayInDublin()}' AND g.service IN ('${AGENT_KIND_SERVICES.match.join("', '")}'))
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = ${customer})`;
// What a customer is compared by. When it changes, what was suggested goes and they start again from the first open job. ?4 and ?5: the lowest fit
// and "Jobs found" for everybody.
// Whose links the team switched off for a customer (sources.sites.<id>.on): a job that was found there is left out.
const FIT_LINK_SITES = { 'sources.sites.linkedin.on': /(?:^|\.)linkedin\.com$/, 'sources.sites.indeed.on': /(?:^|\.)indeed\.[a-z.]+$/, 'sources.sites.irishjobs.on': /(?:^|\.)irishjobs\.ie$/,
  'sources.sites.jobsie.on': /(?:^|\.)jobs\.ie$/ };
const fitSitesOff = (settings) => Object.entries(FIT_LINK_SITES).filter(([key]) => settings[key] === false).map(([, host]) => host);
const FIT_SITES_REV = Object.keys(FIT_LINK_SITES).map((key) => `COALESCE(e.settings_json ->> '$."${key}"', '')`).join(' || ');
const FIT_REV = `s.revision || '.' || COALESCE(e.settings_json ->> '$."schedule.min_fit"', ?4) || '.' || COALESCE(e.settings_json ->> '$."gh.jobs"', ?5) || ${FIT_SITES_REV} || ?8 || '.' || ${engineJobDays('s.candidate_id')} || '.' || ${engineTitleOnly('s.candidate_id')} || '.' || ${engineTitleNever('s.candidate_id')}`;

const fitRows = (text) => { try { return JSON.parse(text || '{}') || {}; } catch { return {}; } };
const fitSave = (db, key, value, at) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, key, JSON.stringify(value), at);

// The jobs a customer may be suggested, still without a score: open, not past their date, with the words of a wanted title, never suggested to
// them before and not on their list, in the order they came. Only what came or changed after the last look. again: they start again, so what is
// only suggested so far does not count. The title comes first and without a list to unfold for every job, so a job costs one read row.
const fitTitleHas = (needles) => needles.map((words, way) => '(' + words.map((word, at) => `instr(j.title_words, ?6 ->> '$[${way}][${at}]') > 0`).join(' AND ') + ')').join(' OR ');
const fitJobsFor = (list, id, person, again, { since = '', after = 0 }, newest, most, needles = fitNeedles(person)) => list(`SELECT ${FIT_JOB} FROM job_finds j WHERE (j.updated_at, j.id) > (?1, ?2) AND (j.updated_at, j.id) <= (?3, ?4)
    AND +j.status = 'open' AND j.shelf IS NULL AND (j.valid_until IS NULL OR j.valid_until >= ?5) AND j.fresh_on >= ?11
    AND (${fitTitleHas(needles) || '0'})
    AND (CASE WHEN j.level IS NOT NULL THEN j.level NOT IN (SELECT value FROM json_each(?10, '$.off'))
      ELSE NOT EXISTS (SELECT 1 FROM json_each(?10, '$.offWords') w WHERE instr(j.title_words, w.value) > 0) OR EXISTS (SELECT 1 FROM json_each(?10, '$.keepWords') w WHERE instr(j.title_words, w.value) > 0) END)
    AND (?10 ->> '$.only' IS NULL OR COALESCE(j.country, '') = '' OR EXISTS (SELECT 1 FROM json_each(?10, '$.only') w WHERE instr(' ' || j.country || ' ', w.value) > 0))
    AND (?10 ->> '$.places' IS NULL OR COALESCE(j.place, '') = '' OR j.way = 'remote'
      OR EXISTS (SELECT 1 FROM json_each(?10, '$.places') w WHERE instr(j.more_words, w.value) > 0 OR instr(j.title_words, w.value) > 0)
      OR (EXISTS (SELECT 1 FROM json_each(?10, '$.lands') w WHERE instr(j.more_words, w.value) > 0) AND NOT EXISTS (SELECT 1 FROM json_each(?10, '$.towns') w WHERE instr(j.more_words, w.value) > 0)))
    AND NOT EXISTS (SELECT 1 FROM job_fits f WHERE f.candidate_id = ?7 AND f.job_id = j.id AND (?9 = 0 OR f.state <> 'suggested'))
    AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.url = j.url AND m.candidate_id = ?7)
  ORDER BY j.updated_at, j.id LIMIT ?8`, since, after, newest.at, newest.id, person.today, JSON.stringify(needles), id, most, again ? 1 : 0, JSON.stringify(fitSieve(person)), person.since || '');
const fitDeclinedFor = (list, id) => list(`SELECT company, role, location, decline_reason AS reason FROM matches WHERE candidate_id = ?1 AND decision = 'declined' AND decline_reason IS NOT NULL
  ORDER BY decided_at DESC LIMIT ${FIT_DECLINED_READ}`, id);
// What was suggested to them before, as jobs to compare a new one with: the same job is often advertised twice, and the employer's name is then
// written another way ("Acme", "Acme Ireland Ltd"). So the first word of the name finds them, and applydeskDuplicateIn compares the whole name.
const fitFirstWord = (company) => jfWords(company).split(' ').find((word) => word && word !== '&' && word.replace(APPLYDESK_COMPANY_NOISE, ''));
const fitBefore = (list, id, again, companies) => list(`SELECT j.company, j.title AS role, j.url FROM job_fits f JOIN job_finds j ON j.id = f.job_id
  WHERE f.candidate_id = ?1 AND EXISTS (SELECT 1 FROM json_each(?2) w WHERE instr(j.more_words, w.value) > 0) AND (?3 = 0 OR f.state <> 'suggested') ORDER BY f.job_id DESC LIMIT 300`, id,
  JSON.stringify([...new Set(companies.map(fitFirstWord).filter(Boolean).map((word) => ' ' + word + ' '))]), again ? 1 : 0);

// ---------- The step of the 5-minute check: suggestions for the customers that waited longest ----------
// At most 7 calls: what is new, whom it is for, their jobs, what they had before, saving; and with the setting "Add" the best ones and putting
// them on the list. With nothing new it is one call that reads four rows and writes nothing.
async function jobsFillTick(env, at = now()) {
  let read = 0;
  const db = { prepare: (sql) => env.DB.prepare(sql), batch: async (list) => { const done = await env.DB.batch(list); for (const one of done) read += one.meta?.rows_read || 0; return done; } };
  const today = todayInDublin(Date.parse(at)), cut = new Date(Date.parse(at) - FIT_WAIT_MS).toISOString();
  const reads = gatherReads(db);
  const [mark, newest, log, shared] = await Promise.all([stmt(reads, 'SELECT value FROM automation_state WHERE key = ?', FIT_MARK).first(),
    stmt(reads, 'SELECT updated_at AS at, id FROM job_finds WHERE updated_at <= ? ORDER BY updated_at DESC, id DESC LIMIT 1', cut).first(),
    // The newest number of the activity log, looked for from the last one seen.
    stmt(reads, "SELECT MAX(id) AS id FROM staff_activity WHERE id >= COALESCE((SELECT value ->> 'log' FROM automation_state WHERE key = ?), 0)", FIT_MARK).first().then((row) => row?.id || 0), engineSharedRow(reads)]);
  if (!newest) return null;
  const last = fitRows(mark?.value), forAll = engineShared(shared?.value), everybody = engineMerge(forAll, {}), { sameJob } = engineTeamValues(forAll);
  const sitesOff = fitSitesOff(everybody).map(String).join('');
  const seen = { job: newest.at + '|' + newest.id, values: everybody['schedule.min_fit'] + '.' + everybody['gh.jobs'] + sitesOff + '.' + everybody['gh.job_days'] + '.' + everybody['gh.title_only'] + '.' + everybody['gh.title_never'], day: today, log };
  // Every customer is looked at when there is a new job, a new day or a new value for all, or when somebody is left from the last run. Else only
  // those that a line of the activity log is about: every change of a customer writes one.
  const everyone = Boolean(last.more) || ['job', 'values', 'day'].some((key) => last[key] !== seen[key]);
  if (!everyone && last.log === log) return null;
  const before = last.day === today ? last.read || 0 : 0;
  if (before >= FIT_ROWS_A_DAY) return null; // enough for today: the next day goes on where this one stopped
  const [{ results: waiting }] = await batch(db, [stmt(db, `SELECT s.candidate_id AS id, s.profile_json AS profile, e.settings_json AS own, COALESCE(a.daily_cap, ${AUTOPILOT_DEFAULT_CAP}) AS cap, k.value AS state, ${FIT_REV} AS rev
    FROM application_permissions s LEFT JOIN automation_state k ON k.key = '${FIT_MARK}:' || s.candidate_id
      LEFT JOIN engine_settings e ON e.candidate_id = s.candidate_id LEFT JOIN applydesk_autopilot a ON a.candidate_id = s.candidate_id
    WHERE (?1 = 1 OR s.candidate_id IN (SELECT l.candidate_id FROM staff_activity l WHERE l.id > ?7))
      AND (k.value IS NULL OR k.value ->> 'rev' <> ${FIT_REV} OR (k.value ->> 'since', k.value ->> 'after') < (?2, ?3)
        OR (COALESCE(e.settings_json ->> '$."gh.jobs"', ?5) = 'add' AND k.value ->> 'day' <> ?6))
      AND ${fitFor('s.candidate_id')} AND COALESCE(NULLIF(substr(s.profile_json ->> 'visaExpiry', 1, 10), ''), '9999') >= ?6
    ORDER BY COALESCE(k.updated_at, ''), s.candidate_id LIMIT ${FIT_CUSTOMERS + 1}`, everyone ? 1 : 0, newest.at, newest.id, String(everybody['schedule.min_fit']), everybody['gh.jobs'], today, last.log || 0, sitesOff)]);
  const chosen = waiting.slice(0, FIT_CUSTOMERS);
  // An advert whose last day has passed is no suggestion any more: looked for once a day. A closed one is taken out when that is said (jfReceive).
  // So is one that became older than its customer wants.
  const tidy = last.day === today ? [] : [stmt(db, `DELETE FROM job_fits WHERE state = 'suggested' AND job_id IN (SELECT j.id FROM job_finds j WHERE j.id = job_fits.job_id AND j.fresh_on < date(?1, '-' || ${engineJobDays('job_fits.candidate_id')} || ' days'))`, today), stmt(db, "DELETE FROM job_fits WHERE state = 'suggested' AND job_id IN (SELECT id FROM job_finds WHERE status = 'open' AND valid_until < ?1)", today)];
  const markNow = () => fitSave(db, FIT_MARK, { ...seen, read: before + read, more: waiting.length > FIT_CUSTOMERS || chosen.some((row) => row.more) }, at);
  if (!chosen.length) { await batch(db, [...tidy, markNow()]); return { customers: 0, suggested: 0, added: 0 }; }

  // Their jobs. "Off" for a customer: nothing is read, and turning it on starts from the first open job.
  const { list } = readTogether(db), most = Math.floor(FIT_JOBS / chosen.length);
  await Promise.all(chosen.map(async (row) => {
    const settings = engineMerge(forAll, engineParse(row.own)), state = fitRows(row.state);
    row.minFit = settings['schedule.min_fit'];
    row.plan = jobFitsPlan(settings, row.cap);
    row.again = Boolean(row.state) && state.rev !== row.rev;
    const person = fitFresh(fitPerson(fitRows(row.profile), today), settings);
    if (row.plan.mode === 'off' || !person.roles.length) return;
    const [jobs, declined] = await Promise.all([fitJobsFor(list, row.id, person, row.again, state.rev === row.rev ? state : {}, newest, most), fitDeclinedFor(list, row.id)]);
    let keys;
    Object.defineProperty(person, 'declined', { get: () => keys ??= fitDeclinedKeys(declined) }); // only when a job gets as far as that
    row.more = jobs.length === most; // the next run goes on where this one stops
    row.last = jobs.at(-1);
    const off = fitSitesOff(settings);
    row.good = jobs.filter((job) => !off.some((host) => host.test(applydeskHostOf(job.url)))).map((job) => ({ job, ...fitJob(job, person) })).filter((fit) => !fit.stop && fit.score >= row.minFit).sort((a, b) => b.score - a.score);
  }));
  const some = chosen.filter((row) => row.good?.length);
  if (some.length) {
    const next = readTogether(db).list;
    await Promise.all(some.map(async (row) => {
      const [known, earlier] = await Promise.all([applydeskJobsBefore(next, row.id, '', at), fitBefore(next, row.id, row.again, [...new Set(row.good.map(({ job }) => job.company))])]);
      const open = [...known.open, ...earlier.map(applydeskJobKeys)];
      row.good = row.good.filter(({ job }) => {
        const own = applydeskJobKeys({ company: job.company, role: job.title, url: job.url });
        if (applydeskDuplicateIn(own, { applied: known.applied, open })) return false;
        open.push(own);
        return true;
      });
    }));
  }
  const good = some.flatMap((row) => row.good.map((fit) => ({ customer: row.id, job: fit.job.id, score: fit.score, why: fit.why })));
  const again = chosen.filter((row) => row.again).map((row) => row.id);
  const saved = await batch(db, [
    ...tidy, ...(again.length ? [stmt(db, "DELETE FROM job_fits WHERE state = 'suggested' AND candidate_id IN (SELECT value FROM json_each(?1))", JSON.stringify(again))] : []),
    // How far each of them was compared. Whoever was deleted while this ran is not written about any more.
    stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT '${FIT_MARK}:' || c.id, v.value ->> 'state', ?2 FROM json_each(?1) v JOIN candidates c ON c.id = v.value ->> 'id' WHERE true
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, JSON.stringify(chosen.map((row) => ({ id: row.id,
      state: { since: row.more ? row.last.updatedAt : newest.at, after: row.more ? row.last.id : newest.id, rev: row.rev, day: today } }))), at), markNow(),
    stmt(db, `INSERT INTO job_fits (candidate_id, job_id, score, why_json, changed_by, created_at, updated_at) SELECT c.id, j.id, v.value ->> 'score', v.value ->> 'why', 'system', ?2, ?2 FROM json_each(?1) v
      JOIN candidates c ON c.id = v.value ->> 'customer' JOIN job_finds j ON j.id = v.value ->> 'job' AND j.status = 'open' AND j.shelf IS NULL WHERE true ON CONFLICT DO NOTHING RETURNING candidate_id`, JSON.stringify(good), at),
    // One line for the run, so that open screens read the numbers again. It names nobody.
    trackActivity(db, 'system', applydeskSystem(), 'Jobs found suggested for customers', 'jobs-found', at, { details: { jobs: good.length, customers: some.length }, afterWrite: true }),
  ]);
  const added = await fitAddByItself(db, chosen.filter((row) => row.plan.mostToday > 0), sameJob, at, today);
  return { customers: chosen.length, suggested: saved.at(-2).results?.length || 0, added };
}

// "Add" (off for everybody until the team turns it on): the best suggestions become roles that wait for the team's decision, up to the day's
// number, and none while twice the day's CVs already wait. Two calls.
async function fitAddByItself(db, people, sameJob, at, today) {
  if (!people.length) return 0;
  const { list } = readTogether(db);
  const best = (await Promise.all(people.map(async (row) => {
    const batchId = 'auto:' + today + ':' + row.id;
    const jobs = await list(`SELECT f.job_id AS job FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ?1 AND f.state = 'suggested' AND j.status = 'open' AND j.shelf IS NULL AND f.score >= ?2
        AND ${fitOthers('j.url', '?1')} < ?3 AND (SELECT COUNT(*) FROM applydesk_queue q WHERE q.candidate_id = ?1 AND q.state = 'ready-to-decide' AND NOT ${roleOut('?7')}) < 2 * ?4
      ORDER BY ${ownOrder('f')}, f.score DESC, j.fresh_on DESC, f.job_id LIMIT max(0, ?5 - (SELECT COUNT(*) FROM job_fits t WHERE t.batch_id = ?6))`, row.id, row.minFit, sameJob, row.cap, row.plan.mostToday, batchId, today);
    return { row, batchId, jobs: jobs.map(({ job }) => ({ job, match: crypto.randomUUID() })) };
  }))).filter(({ jobs }) => jobs.length);
  if (!best.length) return 0;
  const parts = best.map(({ row, batchId, jobs }) => fitAddStatements(db, applydeskSystem(), 'system', row.id, jobs, batchId, sameJob, at));
  const results = await batch(db, parts.flat());
  let from = 0, added = 0;
  for (const part of parts) { added += results[from].results?.length || 0; from += part.length; }
  return added;
}

// ---------- On the list, off it again ----------
// jobs: [{ job, match, note? }], match the id of the new role. A role needs no decision to be here: it waits in Ready to decide like every other
// one, without a CV. The first statement gives the roles that were made; a job that somebody added in the meantime, that closed, or that
// enough other customers have, makes none.
const FIT_TAKEN_OFF = 'Taken off the list again.';
function fitAddStatements(db, user, kind, customer, jobs, batchId, sameJob, at) {
  const asked = JSON.stringify(jobs), made = 'SELECT v.value ->> \'match\' FROM json_each(?1) v';
  return [
    stmt(db, `INSERT INTO matches (id, candidate_id, company, role, location, url, notes, source, fit_json, created_at)
      SELECT v.value ->> 'match', f.candidate_id, j.company, j.title, COALESCE(NULLIF(j.place, ''), CASE WHEN j.way = 'remote' THEN 'Remote' ELSE 'Not stated' END), j.url, '', '${FIT_SOURCE}',
        CASE WHEN f.score > 0 THEN json_object('score', f.score, 'verdict', '', 'flags', json(f.why_json)) END, ?3
      FROM json_each(?1) v JOIN job_fits f ON f.candidate_id = ?2 AND f.job_id = v.value ->> 'job' JOIN job_finds j ON j.id = f.job_id
      WHERE f.state <> 'added' AND j.status = 'open' AND j.shelf IS NULL AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.candidate_id = ?2 AND m.url = j.url) AND ${fitOthers('j.url', '?2')} < ?4 RETURNING id`, asked, customer, at, sameJob),
    // A role that was taken off by the team comes back as the same one.
    stmt(db, `UPDATE matches SET closed_at = NULL, closed_reason = NULL WHERE candidate_id = ?2 AND decision = 'pending' AND closed_reason = '${FIT_TAKEN_OFF}'
      AND id IN (SELECT f.match_id FROM json_each(?1) v JOIN job_fits f ON f.candidate_id = ?2 AND f.job_id = v.value ->> 'job' JOIN job_finds j ON j.id = f.job_id WHERE f.state <> 'added' AND j.status = 'open' AND ${fitOthers('j.url', '?2')} < ?3)`, asked, customer, sameJob),
    stmt(db, `UPDATE job_fits SET state = 'added', match_id = CASE WHEN EXISTS (SELECT 1 FROM matches m WHERE m.id IN (${made} WHERE v.value ->> 'job' = job_fits.job_id)) THEN (${made} WHERE v.value ->> 'job' = job_fits.job_id) ELSE match_id END,
        batch_id = ?3, changed_by = ?4, updated_at = ?5 WHERE candidate_id = ?2 AND state <> 'added' AND job_id IN (SELECT v.value ->> 'job' FROM json_each(?1) v)
        AND EXISTS (SELECT 1 FROM matches m WHERE m.closed_at IS NULL AND (m.id IN (${made} WHERE v.value ->> 'job' = job_fits.job_id) OR m.id = job_fits.match_id)) RETURNING job_id AS job, match_id AS match`,
    asked, customer, batchId, kind === 'system' ? 'system' : user.email, at),
    trackActivity(db, kind, user, 'Jobs found added to the list', customer, at, { candidateId: customer, details: { batch: batchId }, afterWrite: true }),
    stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at, own_order)
      SELECT m.id, m.candidate_id, 'ready-to-decide', (SELECT v.value ->> 'note' FROM json_each(?1) v WHERE v.value ->> 'job' = f.job_id), ?4, ?4, f.own_order FROM job_fits f JOIN matches m ON m.id = f.match_id
      WHERE f.batch_id = ?3 AND f.candidate_id = ?2 AND f.state = 'added' AND f.updated_at = ?4
      ON CONFLICT(match_id) DO UPDATE SET state = 'ready-to-decide', note = NULL, state_at = excluded.state_at, updated_at = excluded.updated_at WHERE applydesk_queue.state = 'closed'`, asked, customer, batchId, at),
  ];
}

// The numbers a page may show for a customer: how many jobs wait to be looked at. It stops counting at FIT_COUNT, so a long list costs little.
const FIT_COUNT = 100;
const fitWaiting = (customer) => `(SELECT COUNT(*) FROM (SELECT 1 FROM job_fits w WHERE w.candidate_id = ${customer} AND w.state = 'suggested' LIMIT ${FIT_COUNT}))`;

// Nobody has done anything with the role yet: no decision, CV, application or order, and nobody holds it. ${cutoff}: takeCutoff().
const fitFree = (match, cutoff) => `EXISTS (SELECT 1 FROM matches x WHERE x.id = ${match} AND x.decision = 'pending' AND x.closed_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM applications x WHERE x.match_id = ${match}) AND NOT EXISTS (SELECT 1 FROM application_cv_versions x WHERE x.match_id = ${match})
  AND NOT EXISTS (SELECT 1 FROM applydesk_queue x WHERE x.match_id = ${match} AND x.taken_by IS NOT NULL AND x.taken_at > ${cutoff})
  AND NOT EXISTS (SELECT 1 FROM engine_orders x WHERE x.candidate_id = (SELECT candidate_id FROM matches WHERE id = ${match}) AND x.match_id = ${match} AND x.state IN ('waiting', 'taken'))`;

// ---------- An advert closed ----------
// With every post of Scrape Studio (jfReceive, in its own batch, at: its time). A suggestion for a job that changed, closed or was taken out
// goes; one that is still open is looked at again by the next check (jobsFillTick). With the setting
// "Close a role nobody decided when its advert is closed" (team.autoClose, off from the start) such a role closes too, and a teammate can put
// it back for a day. Several adverts of one employer can share the address to apply at, so by that one a role closes only with its own title. Only "closed" counts for that: "dropped" says that the job is not in the list any more, not that the employer closed it.
const FIT_ADVERT_CLOSED = 'The advert is closed.';
const FIT_BACK_HOURS = 24;
const fitGoneStatements = (db, at) => [
  stmt(db, "DELETE FROM job_fits WHERE state = 'suggested' AND job_id IN (SELECT id FROM job_finds WHERE updated_at = ?1)", at),
  stmt(db, `UPDATE matches SET closed_at = ?1, closed_reason = '${FIT_ADVERT_CLOSED}' WHERE (SELECT value ->> '$.team.autoClose' FROM crm_settings WHERE key = 'engine') = 1
    AND id IN (SELECT m.id FROM job_finds j CROSS JOIN json_each(json_array(j.url, j.link, j.apply_url)) u CROSS JOIN matches m ON m.url = u.value WHERE j.updated_at = ?1 AND j.closed_at = ?1 AND +j.status = 'closed'
      AND (u.key < 2 OR lower(j.title) = lower(m.role)))
    AND closed_at IS NULL AND withdrawn_at IS NULL AND decision = 'pending' AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = matches.id)
    AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = matches.id AND q.taken_by IS NOT NULL AND q.taken_at > ?2) AND ${fitFor('matches.candidate_id')} RETURNING id`, at, takeCutoff()),
];
// The queue and the log follow, only when a role closed: one call.
async function fitClosedRoles(db, ids, at) {
  if (!ids.length) return;
  const system = applydeskSystem();
  await batch(db, ids.slice(0, 200).flatMap((id) => [stmt(db, `UPDATE applydesk_queue SET state = 'closed', note = ?3, taken_by = NULL, taken_at = NULL, state_at = ?2, updated_at = ?2 WHERE match_id = ?1 AND state NOT IN ('applied', 'reply', 'closed')`, id, at, FIT_ADVERT_CLOSED),
    applydeskTaskDone(db, id, at), trackActivity(db, 'system', system, 'Role closed with its advert', id, at)]));
}
// Those of the last day, for the page: { match, role, company, customer, name, at }.
const fitClosedLately = (list, at) => list(`SELECT m.id AS match, m.role, m.company, c.id AS customer, COALESCE(${CUSTOMER_NAME}, c.email) AS name, m.closed_at AS at FROM applydesk_queue q JOIN matches m ON m.id = q.match_id
    JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS}
  WHERE q.state = 'closed' AND q.state_at >= ? AND m.closed_reason = '${FIT_ADVERT_CLOSED}' ORDER BY m.closed_at DESC LIMIT 50`, new Date(Date.parse(at) - FIT_BACK_HOURS * 3600000).toISOString());

// ---------- For the team: /api/staff/job-fits ----------
//   GET  ?customer=&state=suggested|added|skipped&offset=&show=   -> { customer, counts, jobs, last }, last.free: how many of the last batch can still be taken off   1 call
//   POST { customer, action, ... }                                                                                         2 to 4 calls
//     add    { jobs }            their list gets them, each as a role that waits for a decision -> { added, left, batch }
//     skip   { jobs }            not for them; it does not come back by itself -> { done }
//     back   { jobs }            a skipped one, or one taken off, is suggested again -> { done }
//     undo   { batch } or { jobs }   off the list again, only what nobody has worked on -> { done, stay }
//     reopen { match }           a role that closed with its advert comes back, for a day or as long as the advert is open again -> { done }
const FIT_PAGE = 25;
const FIT_SHOW = 200; // the most in one answer: the page reads again as many as it shows
const FIT_MOST = 100;
const FIT_STATES = { suggested: ['suggested'], added: ['added'], skipped: ['skipped', 'undone'] };
const fitPersonSql = () => `SELECT c.id, COALESCE(${CUSTOMER_NAME}, c.email) AS name, s.mode, s.profile_json AS profile, e.settings_json AS own, COALESCE(a.daily_cap, ${AUTOPILOT_DEFAULT_CAP}) AS cap,
    k.value AS looked, k.updated_at AS lookedAt, a.running <> 1 AND a.started_at IS NOT NULL AS stopped, EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS leaving, ${fitFor('c.id')} AS acting
  FROM candidates c ${CUSTOMER_NAME_JOINS} LEFT JOIN application_permissions s ON s.candidate_id = c.id LEFT JOIN engine_settings e ON e.candidate_id = c.id
    LEFT JOIN applydesk_autopilot a ON a.candidate_id = c.id LEFT JOIN automation_state k ON k.key = '${FIT_MARK}:' || c.id WHERE c.id = ?1`;
// Why nothing may be done for a customer today, or null.
const fitWhyNot = (row) => (row.acting ? null : row.leaving ? 'They asked us to delete their data.' : !row.mode ? 'Their application service is not set up yet.'
  : row.mode !== 'active' || row.stopped ? 'Their application service is paused.' : 'No paid service of theirs covers finding jobs today.');

async function fitStaffList(env, url) {
  const id = field(url.searchParams.get('customer'), 'Customer', 200, true), state = url.searchParams.get('state') || 'suggested', offset = jfOffset(url.searchParams);
  if (!Object.hasOwn(FIT_STATES, state)) fail(422, 'Choose suggested, added or skipped.');
  const show = Number(url.searchParams.get('show') ?? FIT_PAGE);
  if (!Number.isInteger(show) || show < 1 || show > FIT_SHOW) fail(422, `show must be a whole number from 1 to ${FIT_SHOW}.`);
  const { one, list } = readTogether(env.DB), today = todayInDublin();
  const [row, shared, counts, jobs, last] = await Promise.all([one(fitPersonSql(), id), one("SELECT value FROM crm_settings WHERE key = 'engine'"),
    list('SELECT state, COUNT(*) AS n FROM job_fits WHERE candidate_id = ?1 GROUP BY state', id),
    list(`SELECT ${JF_SELECT}, f.score, f.why_json AS why, f.state AS fit, f.changed_by AS changedBy, f.updated_at AS changedAt, m.id AS match, m.decision, m.closed_at AS roleClosedAt, m.closed_reason AS roleClosedWhy, q.state AS queue, ${fitOthers('j.url', '?1')} AS others,
        (SELECT COUNT(*) FROM hiring_contacts h WHERE h.company_domain = j.company_site AND h.shelf IS NULL) AS contacts
      FROM job_fits f JOIN job_finds j ON j.id = f.job_id LEFT JOIN matches m ON m.id = COALESCE(f.match_id, (SELECT x.id FROM matches x WHERE x.url = j.url AND x.candidate_id = ?1)) LEFT JOIN applydesk_queue q ON q.match_id = m.id
      WHERE f.candidate_id = ?1 AND f.state IN (SELECT value FROM json_each(?2)) ORDER BY ${state === 'suggested' ? 'f.score DESC, j.fresh_on DESC, f.job_id DESC' : 'f.updated_at DESC, f.job_id DESC'} LIMIT ?4 OFFSET ?3`,
    id, JSON.stringify(FIT_STATES[state]), offset, show),
    // What was added last, and how many of them nobody has worked on: only those can be taken off.
    one(`SELECT l.*, (SELECT COUNT(*) FROM job_fits f WHERE f.batch_id = l.batch AND f.candidate_id = ?1 AND f.state = 'added' AND ${fitFree('f.match_id', '?2')}) AS free
      FROM (SELECT batch_id AS batch, MAX(updated_at) AS at, changed_by AS who, COUNT(*) AS n FROM job_fits WHERE candidate_id = ?1 AND state = 'added' AND batch_id IS NOT NULL GROUP BY batch_id ORDER BY 2 DESC LIMIT 1) l`, id, takeCutoff())]);
  if (!row) fail(404, 'This customer was not found.');
  const settings = engineMerge(engineShared(shared?.value), engineParse(row.own)), { sameJob } = engineTeamValues(engineShared(shared?.value)), sum = (names) => counts.filter((one) => names.includes(one.state)).reduce((total, one) => total + one.n, 0);
  const profile = fitRows(row.profile), person = fitPerson(profile, today), ended = String(profile.visaExpiry || '').slice(0, 10), looked = fitRows(row.looked);
  return json({ customer: { id: row.id, name: row.name, roles: person.roles.map((role) => role.name), places: person.places.map((one) => one.name), tooWide: person.tooWide, permissionEnded: ended && ended < today ? ended : null, why: fitWhyNot(row), mode: settings['gh.jobs'], minFit: settings['schedule.min_fit'], lookedAt: looked.since === undefined ? null : row.lookedAt },
    counts: Object.fromEntries(Object.entries(FIT_STATES).map(([name, states]) => [name, sum(states)])),
    // back: the role closed with its advert, which is open again. blocked: why it can not be ticked. A teammate sees it and can still skip it.
    jobs: jobs.map((job) => ({ ...jfView(job), why: JSON.parse(job.why), back: Boolean(job.roleClosedAt) && job.roleClosedWhy === FIT_ADVERT_CLOSED && job.status === 'open', blocked: state !== 'suggested' ? null : job.match && !job.roleClosedAt ? 'On the list already' : job.match && job.roleClosedWhy !== FIT_TAKEN_OFF ? 'Was on the list before' : job.others >= sameJob ? job.others + ' others have it' : null })), last: last || null });
}

// The numbers of the jobs asked for, each once.
function fitJobIds(data) {
  if (!Array.isArray(data.jobs) || !data.jobs.length || data.jobs.length > FIT_MOST || !data.jobs.every((id) => Number.isSafeInteger(id) && id > 0)) fail(422, `Choose 1 to ${FIT_MOST} jobs.`);
  return [...new Set(data.jobs)];
}

async function fitStaffAdd(env, user, row, shared, ids, at) {
  const db = env.DB, { sameJob } = engineTeamValues(engineShared(shared?.value)), { list } = readTogether(db), asked = JSON.stringify(ids);
  const [jobs, declined, before] = await Promise.all([list(`SELECT ${FIT_JOB}, j.status, f.state, ${fitOthers('j.url', '?1')} AS others, (SELECT json_object('closed', m.closed_at, 'why', m.closed_reason, 'decision', m.decision) FROM matches m WHERE m.url = j.url AND m.candidate_id = ?1 LIMIT 1) AS mine
      FROM json_each(?2) v JOIN job_finds j ON j.id = v.value LEFT JOIN job_fits f ON f.candidate_id = ?1 AND f.job_id = j.id WHERE j.shelf IS NULL`, row.id, asked), fitDeclinedFor(list, row.id), applydeskJobsBefore(list, row.id, '', at)]);
  const person = fitFresh(fitPerson(fitRows(row.profile), todayInDublin()), engineMerge(engineShared(shared?.value), engineParse(row.own)));
  person.declined = fitDeclinedKeys(declined);
  const left = ids.filter((id) => !jobs.some((job) => job.id === id)).map((job) => ({ job, why: 'This job was not found.' })), good = [], fresh = [];
  for (const job of jobs) {
    const mine = job.mine && JSON.parse(job.mine);
    const why = job.status !== 'open' ? 'The advert is closed.' : mine && !mine.closed && mine.decision === 'pending' ? 'It is on the list already.' : mine && mine.why !== FIT_TAKEN_OFF ? 'It was on the list before.'
      : job.others >= sameJob ? `${job.others} other customer${job.others === 1 ? ' has' : 's have'} it on the list.` : null;
    if (why) { left.push({ job: job.id, why }); continue; }
    // The same job on another site: it is added, with a note for whoever decides, as when a role is added by hand (addMatch).
    const own = applydeskJobKeys({ company: job.company, role: job.title, url: job.url }), twin = applydeskDuplicateIn(own, before);
    before.open.push(own);
    // Somebody took it from the list of all jobs: it was not suggested, so it has no score yet. What speaks against it is said to whoever decides.
    const fit = job.state ? {} : fitJob(job, person);
    if (!job.state) fresh.push({ job: job.id, score: fit.score ?? 0, why: fit.why ?? ['Added by hand: ' + fit.stop] });
    good.push({ job: job.id, match: crypto.randomUUID(), note: twin ? applydeskLooksDuplicate(twin) : fit.stop ? 'Added by hand. Against it: ' + fit.stop + '.' : null });
  }
  if (!good.length) return { added: [], left, batch: null };
  const batchId = crypto.randomUUID();
  const saved = await batch(db, [stmt(db, `INSERT INTO job_fits (candidate_id, job_id, score, why_json, changed_by, created_at, updated_at) SELECT ?2, v.value ->> 'job', v.value ->> 'score', v.value ->> 'why', ?3, ?4, ?4 FROM json_each(?1) v WHERE true ON CONFLICT DO NOTHING`,
    JSON.stringify(fresh), row.id, user.email, at), ...fitAddStatements(db, user, user.isAgent ? 'agent' : 'staff', row.id, good, batchId, sameJob, at)]);
  const added = saved[3].results || [], notes = new Map(good.map((one) => [one.job, one.note]));
  for (const one of good) if (!added.some(({ job }) => job === one.job)) left.push({ job: one.job, why: 'Somebody changed this just now.' });
  return { added: added.map((one) => ({ ...one, note: notes.get(one.job) })), left, batch: added.length ? batchId : null };
}

async function fitStaffChange(request, env, user) {
  const db = env.DB, data = await readJson(request, 8192), at = now();
  const id = field(data.customer, 'Customer', 200, true), action = field(data.action, 'Action', 20, true);
  if (!['add', 'skip', 'back', 'undo', 'reopen'].includes(action)) fail(422, 'Choose add, skip, back, undo or reopen.');
  const { one } = readTogether(db);
  const [row, shared] = await Promise.all([one(fitPersonSql(), id), one("SELECT value FROM crm_settings WHERE key = 'engine'")]);
  if (!row) fail(404, 'This customer was not found.');
  const why = fitWhyNot(row);
  // Taking off and skipping are always possible. Nothing new is begun for somebody we may not act for.
  if (why && ['add', 'back', 'reopen'].includes(action)) fail(409, why + ' Nothing was changed.');
  const by = user.isAgent ? 'agent' : 'staff', noted = { candidateId: id, afterWrite: true };
  if (action === 'add') return json(await fitStaffAdd(env, user, row, shared, fitJobIds(data), at));
  if (action === 'reopen') {
    const match = field(data.match, 'Role', 200, true);
    const [saved] = await batch(db, [
      stmt(db, `UPDATE matches SET closed_at = NULL, closed_reason = NULL WHERE id = ?1 AND candidate_id = ?2 AND decision = 'pending' AND closed_reason = '${FIT_ADVERT_CLOSED}'
        AND (closed_at >= ?3 OR EXISTS (SELECT 1 FROM job_fits f JOIN job_finds j ON j.id = f.job_id WHERE f.candidate_id = ?2 AND f.match_id = ?1 AND j.status = 'open')) RETURNING id`, match, id, new Date(Date.parse(at) - FIT_BACK_HOURS * 3600000).toISOString()),
      trackActivity(db, by, user, 'Role put back on the list', match, at, noted),
      stmt(db, "UPDATE applydesk_queue SET state = 'ready-to-decide', note = NULL, state_at = ?2, updated_at = ?2 WHERE match_id = ?1 AND state = 'closed' AND EXISTS (SELECT 1 FROM matches m WHERE m.id = ?1 AND m.closed_at IS NULL AND m.decision = 'pending')", match, at),
    ]);
    if (!saved.results.length) fail(409, `It can be put back for ${FIT_BACK_HOURS} hours after it closed, or when its advert opens again.`);
    return json({ done: 1 });
  }
  if (action === 'undo') {
    const batchId = data.batch === undefined ? '' : field(data.batch, 'What was added', 300, true), jobs = JSON.stringify(batchId ? [] : fitJobIds(data)), mine = 'candidate_id = ?1 AND (batch_id = ?2 OR job_id IN (SELECT value FROM json_each(?3)))';
    const off = "SELECT match_id FROM job_fits WHERE candidate_id = ?1 AND state = 'undone' AND updated_at = ?2";
    const [taken, , , , stay] = await batch(db, [
      stmt(db, `UPDATE job_fits SET state = 'undone', changed_by = ?4, updated_at = ?5 WHERE ${mine} AND state = 'added' AND ${fitFree('job_fits.match_id', '?6')} RETURNING job_id`, id, batchId, jobs, user.email, at, takeCutoff()),
      trackActivity(db, by, user, 'Jobs found taken off the list', id, at, noted),
      stmt(db, `UPDATE matches SET closed_at = ?2, closed_reason = '${FIT_TAKEN_OFF}' WHERE candidate_id = ?1 AND id IN (${off}) AND closed_at IS NULL AND decision = 'pending'`, id, at),
      stmt(db, `UPDATE applydesk_queue SET state = 'closed', note = '${FIT_TAKEN_OFF}', taken_by = NULL, taken_at = NULL, state_at = ?2, updated_at = ?2 WHERE match_id IN (${off})`, id, at),
      stmt(db, `SELECT COUNT(*) AS n FROM job_fits WHERE ${mine} AND state = 'added' AND EXISTS (SELECT 1 FROM matches m WHERE m.id = job_fits.match_id AND m.closed_at IS NULL)`, id, batchId, jobs),
    ]);
    return json({ done: taken.results.length, stay: stay.results[0].n });
  }
  const jobs = fitJobIds(data), skip = action === 'skip';
  const [saved] = await batch(db, [stmt(db, `UPDATE job_fits SET state = ?4, changed_by = ?3, updated_at = ?5 WHERE candidate_id = ?1 AND job_id IN (SELECT value FROM json_each(?2)) AND state IN (${skip ? "'suggested'" : "'skipped', 'undone'"})
      ${skip ? '' : "AND EXISTS (SELECT 1 FROM job_finds j WHERE j.id = job_fits.job_id AND j.status = 'open' AND j.shelf IS NULL)"} RETURNING job_id`, id, JSON.stringify(jobs), user.email, skip ? 'skipped' : 'suggested', at),
  trackActivity(db, by, user, skip ? 'Jobs found skipped' : 'Jobs found suggested again', id, at, noted)]);
  if (!saved.results.length && !skip) fail(409, 'The advert is closed, so it can not be suggested again.');
  return json({ done: saved.results.length });
}

// Called from staffRoute (staff.mjs). The role check ('ops') has already happened. null when the path is not ours.
async function jobFitsRoute(request, env, url, user) {
  if (url.pathname !== '/api/staff/job-fits') return null;
  if (request.method === 'GET') return fitStaffList(env, url);
  if (request.method === 'POST') return fitStaffChange(request, env, user);
  fail(405, 'Use GET to read the jobs for a customer, or POST to add, skip or take them back.');
}
