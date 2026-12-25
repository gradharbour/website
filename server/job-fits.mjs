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
const FIT_SAME_JOB = [['sales development representative', 'sdr', 'business development representative', 'bdr'], ['customer success manager', 'csm'],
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

const FIT_JOB_WORD = /(?:er|or|ist|yst|ant|ian|ive|ect|sdr|ae|csm|swe|nurse|clerk|associate|chef|admin|partner)$/;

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

function fitTitle(title, roles) {
  const cut = fitParts(title), jobs = fitWordsOf(cut, false);
  let best = { points: 0, role: null };
  for (const role of roles) {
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
// The codes Scrape Studio sends, and the names people write.
const FIT_LANGUAGES = new Map(('en English|ga Irish Gaeilge|de German Deutsch|fr French Francais|es Spanish Espanol Castilian|it Italian Italiano|pt Portuguese Portugues|nl Dutch Flemish Nederlands|sv Swedish|da Danish|no Norwegian|fi Finnish|'
  + 'is Icelandic|pl Polish Polski|cs Czech|sk Slovak|hu Hungarian|ro Romanian|bg Bulgarian|hr Croatian|sr Serbian|bs Bosnian|sl Slovenian|mk Macedonian|sq Albanian|el Greek|tr Turkish|ru Russian|uk Ukrainian|et Estonian|lv Latvian|'
  + 'lt Lithuanian|ca Catalan|ar Arabic|he Hebrew|fa Persian Farsi|hi Hindi|ur Urdu|bn Bengali Bangla|pa Punjabi|ta Tamil|te Telugu|kn Kannada|ml Malayalam|mr Marathi|gu Gujarati|zh Chinese Mandarin Cantonese|ja Japanese|ko Korean|'
  + 'th Thai|vi Vietnamese|id Indonesian|ms Malay|tl Tagalog Filipino|sw Swahili').split('|').flatMap((line) => {
  const [code, ...names] = line.split(' ');
  return [[code, { code, name: names[0] }], ...names.map((name) => [name.toLowerCase(), { code, name: names[0] }])];
}));
const fitLanguageName = (code) => (code === 'xx' ? 'another language' : FIT_LANGUAGES.get(code)?.name ?? code);
// Languages a title names. "Irish Tax Accountant" is about the country, and an English teacher is found by the title.
const fitTitleLanguages = (line) => line.trim().split(' ').map((word) => (word.length > 2 ? FIT_LANGUAGES.get(word)?.code : null)).filter((code) => code && !['en', 'ga'].includes(code));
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
// The country a place names itself ("Dublin, Ireland") and the ones its towns lie in. "Northern Ireland" is not Ireland.
function fitLand(line) {
  const plain = line.replace(/ northern ireland /g, ' gb ');
  return { named: FIT_LANDS.find(([, names]) => names.some((name) => fitHas(plain, name)))?.[0] ?? null, towns: FIT_LANDS.filter(([, , towns]) => towns.some((town) => fitHas(plain, town))).map(([land]) => land) };
}
const FIT_REMOTE = / (?:fully )?(?:remote|remotely|work from home|wfh|telecommute|home based) /;
function fitWay(mode, place, title) {
  const said = jfWords(mode);
  if (/ hybrid /.test(said)) return 'hybrid';
  if (FIT_REMOTE.test(said)) return 'remote';
  if (/ (?:office|on site|onsite|in person) /.test(said)) return 'office';
  const near = jfWords(place, title);
  return / hybrid /.test(near) ? 'hybrid' : FIT_REMOTE.test(near) ? 'remote' : / (?:on site|onsite) /.test(near) ? 'office' : '';
}

// ---------- The customer, once for all jobs ----------
// profile: what they confirmed (application_permissions.profile_json). declined: their roles the team said no to, newest first:
// [{ company, role, location, reason }]. today: the Irish date.
function fitPerson(profile, declined, today) {
  const list = (value) => String(value || '').split(/[,;|\n]+/).map((one) => one.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const roles = jfRoles(profile.roles).map((name) => ({ name, wanted: [...new Set(fitCore(fitTokens(name)))], level: fitLevelOf(name) })).filter((role) => role.wanted.length)
    .map((role) => ({ ...role, field: !FIT_JOB_WORD.test(role.wanted.at(-1)) }));
  const chosen = profile.seniority ? FIT_WANTED[detailsLevel(profile.seniority)] : null;
  const named = roles.map((role) => FIT_RANK[role.level]).filter((rank) => rank !== undefined);
  const levels = chosen || named.length ? [Math.min(...(chosen || []), ...named), Math.max(...(chosen || []), ...named)] : null;
  const wishes = list(profile.locations);
  const places = wishes.map((name) => {
    const words = jfWords(name.replace(/^\s*(?:anywhere|all|all of|county|co\.?)\s+(?:in\s+)?/i, '')), land = fitLand(words);
    return { name: name.replace(/^anywhere in /i, ''), words, country: FIT_LANDS.find(([id, names]) => id === land.named && names.some((one) => words === ' ' + one + ' '))?.[0] ?? null, lands: land.named ? [land.named] : land.towns };
  });
  const skills = list(profile.skills).map((name) => ({ name, words: jfWords(name) })).filter((skill) => skill.words.length > 3 || /[^ a-z]/.test(skill.words)).slice(0, 60);
  const speaks = new Set(['en']);
  for (const entry of Array.isArray(profile.languages) ? profile.languages : []) {
    const known = FIT_LANGUAGES.get(jfWords(entry?.language).trim().split(' ')[0]);
    if (known && !['A1', 'A2'].includes(entry.level)) speaks.add(known.code); // a job that asks for it needs more than the first steps
  }
  return { roles, levels, speaks, skills, today, places, anywhere: wishes.some((name) => /^(?:anywhere|worldwide|any|everywhere)$/i.test(name)), home: fitLand(jfWords(profile.city)).towns,
    ways: new Set([['remote', /remote/i], ['hybrid', /hybrid/i], ['office', /on.?site|office/i]].filter(([, words]) => words.test(profile.workModes || '')).map(([way]) => way)),
    moves: profile.relocate === 'yes', sponsor: profile.sponsorship === 'needs', leftOut: list(profile.exclusions).map((name) => ({ key: applydeskCompanyKey(name), words: jfWords(name) })).filter(({ key }) => key.length > 1),
    declined: declined.map((role) => ({ reason: role.reason, company: applydeskCompanyKey(role.company), words: fitCore(fitTokens(role.role)).join(' '), level: fitLevelOf(role.role), place: jfTown(role.location).toLowerCase() })) };
}

// The words a title must hold to be looked at, as the database looks for them (jfNeedle): one list for every way to write a wanted title.
function fitNeedles(person) {
  const ways = person.roles.flatMap(({ name }) => {
    const line = jfWords(name);
    const same = FIT_SAME_JOB.flatMap((group) => group.filter((one) => fitHas(line, one)).slice(0, 1).flatMap((one) => group.map((other) => line.replace(' ' + one + ' ', ' ' + other + ' '))));
    return [line, ...same].map((one) => [...new Set(one.trim().split(' '))].filter((word) => word !== '&' && !JF_JOINING.has(word) && !FIT_PLAIN.has(word)).slice(0, JF_ROLE_WORDS));
  });
  return [...new Set(ways.filter((words) => words.length).map((words) => JSON.stringify(words.map((word) => jfNeedle(word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)))))].map((text) => JSON.parse(text));
}

function fitPlace(job, person) {
  const line = jfWords(job.place).replace(/ (?:fully )?(?:remote|hybrid|onsite|on site) /g, ' '), way = fitWay(job.mode, job.place, job.title);
  const onlyRemote = person.ways.size === 1 && person.ways.has('remote');
  if (onlyRemote && way && way !== 'remote') return { stop: 'not remote' };
  const strange = onlyRemote && !way ? 'Remote not stated' : person.ways.size && way && !person.ways.has(way) ? { remote: 'Remote', hybrid: 'Hybrid', office: 'On site' }[way] + ', not what they chose' : '';
  const at = (points, why) => ({ points: strange ? Math.min(points, 8) : points, why: strange ? [why, strange] : [why] });
  if (!line.trim()) return way === 'remote' ? at(15, 'Remote') : at(8, 'Place not stated');
  const land = fitLand(line);
  // "Dublin, Ohio": the town is right and the country is not. Of several places one is enough.
  const several = /[/;|&]|\bor\b|\band\b/i.test(job.place);
  const hit = person.places.find((place) => (place.country ? land.named === place.country || (!land.named && land.towns.includes(place.country)) || (several && land.towns.includes(place.country))
    : line.includes(place.words) && (several || !land.named || !place.lands.length || place.lands.includes(land.named))));
  if (hit) return at(15, hit.name);
  if (person.anywhere) return at(15, 'Any place');
  const near = new Set([...person.places.flatMap((place) => place.lands), ...person.home]);
  const lands = land.named ? [land.named, ...(several ? land.towns : [])] : land.towns;
  if (way === 'remote') return FIT_REGIONS.test(line) || lands.some((one) => near.has(one)) ? at(15, 'Remote') : lands.length ? { stop: 'remote in another country' } : at(8, 'Remote, country not clear');
  if (!lands.some((one) => near.has(one))) return { stop: 'another place' };
  // Only the country is known, or it is another town and they would move.
  if (land.named && !land.towns.length && FIT_LANDS.some(([id, names]) => id === land.named && names.some((name) => line === ' ' + name + ' '))) return at(8, 'Town not stated');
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

// One job against one customer: { score, why } or { stop }. job: a row of job_finds (title, company, place, mode, level, needsLanguage,
// writtenIn, visa, department, freshOn, validUntil). Pure: no database. The two tests an advert can fail before it comes here are in the
// query (closed, past its date, the title without the words) and the one behind it is the employer and title within 90 days (fitTwin).
function fitJob(job, person) {
  if (job.validUntil && job.validUntil < person.today) return { stop: 'past its date' };
  const title = fitTitle(job.title, person.roles);
  if (!title.points) return { stop: 'another job' };
  if (person.leftOut.some(({ key, words }) => applydeskCompanyKey(job.company) === key || jfWords(job.company).startsWith(words))) return { stop: 'employer left out' };
  const why = [title.points > 44 ? 'Title fits' : 'Title close to ' + title.role.name];
  // Languages. Of several an advert asks for, one is enough; "xx" is another language it does not name.
  const line = jfWords(job.title), codes = (text) => String(text || '').split(' ').filter(Boolean);
  const needs = codes(job.needsLanguage).length ? codes(job.needsLanguage) : fitTitleLanguages(line);
  const spoken = needs.find((code) => person.speaks.has(code)) ?? (needs.includes('xx') && person.speaks.size > 1 ? 'xx' : null);
  if (needs.length && !spoken) return { stop: 'asks for ' + needs.map(fitLanguageName).join(' or ') };
  const written = codes(job.writtenIn).length ? codes(job.writtenIn) : [fitWrittenIn(job.title)].filter(Boolean);
  if (written.length && !written.some((code) => person.speaks.has(code))) return { stop: 'written in ' + written.map(fitLanguageName).join(' and ') };
  if (person.sponsor && job.visa === 'refuses') return { stop: 'no sponsorship' };
  // Level.
  const level = job.level || fitLevelOf(job.title);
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
  if (spoken && spoken !== 'en' && spoken !== 'xx') why.push(fitLanguageName(spoken) + ' listed');
  if (person.sponsor) why.push(job.visa === 'offers' ? 'Offers sponsorship' : 'Sponsorship not stated');
  const about = jfWords(job.title, job.department), skill = person.skills.find((one) => about.includes(one.words));
  if (skill) why.push('Skill: ' + skill.name);
  const age = (Date.parse(person.today) - Date.parse(job.freshOn)) / 86400000;
  const before = fitDeclined(job, person, level);
  if (before) why.push('Like one that was declined: ' + (APPLYDESK_DECLINE_REASONS[before.reason] || 'Other').toLowerCase());
  const score = title.points + points + place.points + (skill ? 15 : 8) + (age <= 7 ? 5 : age <= 30 ? 3 : 0) - (before?.points ?? 0);
  return { score: Math.max(0, Math.min(100, score)), why: why.map((text) => text.slice(0, 80)).slice(0, 8) };
}

// ---------- What is set ----------
// How many a day may be added without a person: the settings gh.jobs and gh.jobs_most (engine-settings.mjs), where "same" means as many as the
// customer's CVs a day. settings: the merged list of one customer.
function jobFitsPlan(settings, dailyCap) {
  const most = settings['gh.jobs_most'] === 'same' ? dailyCap : settings['gh.jobs_most'];
  return { mode: settings['gh.jobs'], mostToday: settings['gh.jobs'] === 'add' ? most : 0 };
}

// GET, POST /api/staff/job-fits go here. null: no such page.
const jobFitsRoute = (request, env, url, user) => null;
