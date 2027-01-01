// The jobs in a customer's facts. Every CV is written and checked by them, so each job has to say three things: the title, the employer and the dates. The checks on the computers
// read them from one form only, "### Title | Company, City | Jan 2023 - Present" (applyjet/tools/guard.py, applyjet/gradharbour/truth.py), and refuse every CV of somebody whose jobs
// stand there in another one. People write "### Data Analyst, Example Ltd, Cork, May 2021 to today", "Barista at Sample Coffee, Cork (2019 - 2020)", or the title and the
// employer in two lines. Where no job stands in any of these ways, a point of a list that says all three things is one. factJobs puts such lines into that form: only the signs between the words change (and the "at"), no other word comes or goes. What can be read in more than one way stays as it
// was written and is named in unread, so that a person says it. -> { text, jobs: [{ line, title, company, dates }], unread: [line] }

// The words that make a text the title of a job: the same ones as ROLE in applyjet/gradharbour/own_words.py (server/check-fact-jobs.mjs compares them).
const FJ_ROLE = new RegExp('\\b(?:' + ('engineer|developer|programmer|architect|tester|analyst|scientist|researcher|designer|technician|electrician|mechanic|operator|driver|picker|packer|worker|'
  + 'manager|supervisor|director|lead|head|chief|president|founder|owner|partner|officer|administrator|coordinator|co-ordinator|executive|representative|specialist|'
  + 'consultant|adviser|advisor|agent|associate|assistant|clerk|secretary|receptionist|cashier|accountant|auditor|bookkeeper|buyer|planner|strategist|marketer|recruiter|'
  + 'nurse|midwife|doctor|pharmacist|therapist|carer|caregiver|teacher|tutor|lecturer|trainer|instructor|chef|cook|barista|bartender|waiter|waitress|cleaner|'
  + 'intern|trainee|apprentice|graduate|volunteer|freelancer|contractor|sdet|'
  + 'porter|writer|editor|translator|interpreter|journalist|photographer|videographer|producer|animator|illustrator|artist|paralegal|solicitor|lawyer|economist|statistician|actuary|underwriter|broker|'
  + 'trader|banker|teller|controller|inspector|surveyor|estimator|chemist|biologist|dentist|physiotherapist|psychologist|counsellor|librarian|professor|principal|fellow|host|hostess|housekeeper|'
  + 'concierge|caretaker|steward|stewardess|courier|labourer|plumber|carpenter|painter|welder|fitter|machinist|gardener|farmer|butcher|baker|hairdresser|stylist|beautician|nanny|merchandiser|'
  + 'salesperson|salesman|saleswoman|ambassador|promoter|fundraiser|moderator|evangelist|scrum master') + ')\\b', 'i');
const FJ_ROLE_ENDS = new RegExp(FJ_ROLE.source + '$', 'i');
// A title that often has its field behind a comma ("Manager, Customer Success, Example Ltd"): what follows need not be the employer.
const FJ_GENERAL = /^(?:(?:senior|junior|deputy|vice|assistant|associate|executive|principal|acting|group|general|regional)\s+)*(?:manager|director|head|lead|chief|president|officer|partner)$/i;
// What belongs to the title although a comma or a dash stands before it: "Test Engineer - Contract", "Waiter (part time)", "Account Executive, Mid-Market".
const FJ_KIND = /^(?:full|part)[- ]?time$|^(?:fixed[- ]term |permanent |temporary )?contract$|^(?:freelance|temporary|temp|internship|seasonal|permanent|remote|hybrid|on-?site|casual|weekends?|summer job|placement|apprenticeship|maternity cover|self-employed|enterprise|mid-?market|smb|b2b|b2c)$/i;
const FJ_FIRM = /^(?:inc|llc|ltd|limited|plc|gmbh|ag|corp|co|bv|sa|sarl|srl|pvt ltd|l\.?l\.?c|s\.a|inc)\.?$/i; // "Example, Inc." is one name
const FJ_DAY = '(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.? \\d{4}|\\d{1,2}[/.]\\d{4}|\\d{4})', FJ_RANGE = `${FJ_DAY}\\s*(?:-|–|—|\\bto\\b|\\buntil\\b)\\s*(?:${FJ_DAY}|present|now|today|current|ongoing)\\b`;
const FJ_LAST = new RegExp(`^(.*?)[\\s,(|:·–—-]*(?<![\\w/.])(${FJ_RANGE})\\)?\\.?$`, 'i'), FJ_FIRST = new RegExp(`^\\(?(${FJ_RANGE})\\)?[\\s,:|·–—-]+(.+)$`, 'i'), FJ_ANY = new RegExp(`(?<![\\w/.])${FJ_RANGE}`, 'i');
const FJ_BULLET = /^\s*(?:[-*•▪●◦–—]|o(?= ))\s+/;
const FJ_JOBS = /^(?:(?:professional|work|working|relevant|other|career|employment|previous)\s+)*(?:experience|history|employment|career|jobs)(?:\s+(?:history|summary))?$/i;
const FJ_OTHERS = /^(?:(?:key|core|technical|it|computer|professional|personal|academic|main|selected|career)\s+)*(?:summary|profile|statement|objective|about me|education|qualifications|certificates?|certifications?|training|licen[cs]es|projects?|skills|tools|technologies|software|competencies|languages|interests|hobbies|awards|achievements|volunteering|references|targets|identity and contact|contact)\b[\w ,&/-]{0,30}$/i;

const fjBare = (line) => line.replace(/^\s*#+\s*/, '').replace(/\*\*|__/g, '').trim();
// "Example, Inc., Austin" -> ['Example, Inc.', 'Austin']. A comma inside brackets divides nothing.
const fjParts = (text) => text.split(/,\s*(?![^()]*\))/).map((one) => one.trim()).filter(Boolean).reduce((out, one) => { if (out.length && FJ_FIRM.test(one)) out[out.length - 1] += ', ' + one; else out.push(one); return out; }, []);
const fjTitle = (text) => FJ_ROLE.test(text) && /^[\p{Lu}\d]/u.test(text) && text.split(/\s+/).length <= 9 && !/[.:;]$/.test(text);
let fjLands;
const fjLand = (text) => (fjLands ??= new Set([...landList().map(([, name]) => name.toLowerCase()), 'uk', 'u.k.', 'usa', 'u.s.a.', 'us', 'uae', 'england', 'scotland', 'wales', 'holland', 'czech republic'])).has(text.toLowerCase()) || /^(?:co\.?|county)\s+\p{L}+$/iu.test(text) || /^[A-Z]{2}$/.test(text);

// "Data Analyst, Example Ltd, Cork" -> ['Data Analyst', 'Example Ltd, Cork']. null when it is not certain which words are the title and which the employer.
function fjHead(head) {
  const at = head.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (at && fjTitle(at[1])) return fjParts(at[2]).length <= 4 ? [at[1], fjParts(at[2]).join(', ')] : null;
  const dashes = head.split(/\s+[–—-]\s+/), apart = dashes.length > 1 && fjParts(dashes[0]).length === 1, rest = apart ? fjParts(dashes.slice(1).join(', ')) : fjParts(head);
  let title = apart ? dashes[0] : rest.shift() ?? '';
  if (!fjTitle(title)) return null;
  while (rest.length && FJ_KIND.test(rest[0])) title += (apart ? ' - ' : ', ') + rest.shift();
  if (!rest.length || rest.length > 3 || (rest.length === 3 && !fjLand(rest[2])) || (rest.length > 1 && FJ_GENERAL.test(title)) || FJ_ROLE_ENDS.test(rest[0])) return null;
  return [title, rest.join(', ')];
}
// A line without its dates, and the dates: { head, dates }.
function fjDates(line) {
  const last = line.match(FJ_LAST), first = !last && line.match(FJ_FIRST), head = (last ? last[1] : first ? first[2] : line).replace(/^[\s,|–—-]+|[\s,|–—-]+$/g, '');
  return { head, dates: (last ? last[2] : first ? first[1] : '').trim() };
}
// One line that says all three things.
function fjLine(line) {
  const cells = line.split('|').map((one) => one.trim()).filter(Boolean);
  if (cells.length > 2) return { title: cells[0], company: cells.slice(1, -1).join(', '), dates: cells.at(-1), ready: true };
  const { head, dates } = fjDates(line), [title, ...rest] = head.split('|').map((one) => one.trim()).filter(Boolean);
  if (!dates || !title) return null;
  const read = rest.length ? [title, rest.join(', ')] : fjHead(head);
  return read && { title: read[0], company: read[1], dates };
}
// Two lines, one below the other: one has the title, the other the employer, and one of them the dates.
function fjPair(upper, lower) {
  const [one, two] = [upper, lower].map(fjDates), dates = one.dates || two.dates, heads = [one.head, two.head].map((text) => text.split('|').map((each) => each.trim()).filter(Boolean).join(', '));
  if (!dates || (one.dates && two.dates) || !heads[0] || !heads[1]) return null;
  const [a, b] = heads.map((text) => FJ_ROLE.test(text)), [title, company] = a ? heads : [heads[1], heads[0]];
  return a !== b && fjTitle(title) && fjParts(company).length <= 4 && company.split(/\s+/).length <= 12 && !/[.:;]$/.test(company.replace(/\b(?:inc|ltd|co|corp|s\.a)\.$/i, '')) ? { title, company, dates } : null;
}

function factJobs(text, points = false) { // points: a job may be a point of a list
  const lines = String(text ?? '').split('\n'), out = [], jobs = [], unread = [], spoken = []; // spoken: lines with dates that are no heading, for somebody of whom no job can be read
  const add = ({ title, company, dates, ready }, line) => { const said = ready ? line : `### ${title} | ${company} | ${dates}`; jobs.push({ line: said, title, company, dates }); out.push(said); };
  let part = ''; // 'jobs', 'other', or '' before the first heading and under the name at the top
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n], bare = fjBare(line), title = /^\s*###/.test(line), bullet = !title && FJ_BULLET.test(line), named = bare.replace(/[:\s]+$/, '');
    if (!title && !bullet && bare && (/^\s*##?\s/.test(line) || FJ_JOBS.test(named) || FJ_OTHERS.test(named))) { part = FJ_JOBS.test(named.replace(/\s*\(.*\)$/, '')) ? 'jobs' : /^\s*#\s/.test(line) && !FJ_OTHERS.test(named) ? '' : 'other'; out.push(line); continue; }
    if (!bare || part === 'other' || /^\s*\|/.test(line)) { out.push(line); continue; }
    if (bare.length > 300) { out.push(line); continue; } // a job is one short line
    const dated = FJ_ANY.test(bare), below = lines.findIndex((one, m) => m > n && one.trim()), next = below > 0 && below <= n + 2 && !/^\s*[#|]/.test(lines[below]) && !FJ_BULLET.test(lines[below]) ? fjBare(lines[below]) : '';
    if (bullet && points && dated) {
      const job = bare.replace(FJ_BULLET, ''), one = fjLine(job);
      if (one && FJ_ROLE.test(one.title)) { add({ ...one, ready: false }); continue; }
      if (fjTitle(fjParts(job)[0] ?? '')) unread.push(job);
    } else if (title || (!bullet && part === 'jobs') || (!bullet && dated)) {
      // "### Company | City | dates" under a line with nothing but the title, as the program makes it from many CVs (titles_first in own_words.py).
      const one = fjLine(bare), above = one?.ready && title && FJ_ANY.test(one.dates) && !FJ_ROLE.test(one.title) ? out.findLastIndex((each) => each.trim()) : -1, over = above >= 0 && !out[above].startsWith('#') ? out[above].replace(FJ_BULLET, '').trim() : '';
      const words = (over.match(/[\p{L}\p{N}][\p{L}\p{N}.+#'-]*/gu) || []).filter((word) => !/^(?:of|and|in|for)$/i.test(word));
      if (over && FJ_ROLE.test(over) && words.length < 9 && words.every((word) => /^[\p{Lu}\d]/u.test(word)) && !/^\w+ed\b|[.:;|]$/.test(over)) {
        out.splice(above); if (out.length && out.at(-1).trim()) out.push('');
        add({ title: over, company: one.title + ', ' + one.company, dates: one.dates }); continue;
      }
      if (one) { add(one, line); continue; }
      const both = next && fjPair(bare, next);
      if (both) { add(both); n = below; continue; }
      if (part === 'jobs' && (dated || (title && FJ_ROLE.test(bare)))) unread.push(bare);
    }
    if (dated && !unread.includes(bare)) spoken.push(bare.replace(FJ_BULLET, ''));
    out.push(line);
  }
  if (!jobs.length && !points) { const listed = factJobs(text, true); if (listed.jobs.length) return listed; }
  return { text: out.join('\n'), jobs, unread: (jobs.length ? unread : [...unread, ...spoken]).map((one) => one.slice(0, 160)).slice(0, 20) };
}
// ---------- A CV against the facts ----------
// One employer written in many ways: with and without what stands in brackets or behind a comma, as the computers compare them (_names in applyjet/tools/guard.py).
const fjNames = (company) => { const short = company.replace(/\(.*?\)/g, ' '); return [company, short, short.split(',')[0]].map((one) => (one.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(' ')).filter(Boolean); };
// "Mar 2020 – today" -> [{ year: 2020, month: 3 }, { year: 0, month: 0 }]: the year 0 still goes on, the month 0 was not said. null: no range.
const FJ_ENDS = new RegExp(`(?<![\\w/.])(${FJ_DAY})\\s*(?:-|–|—|\\bto\\b|\\buntil\\b)\\s*(?:(${FJ_DAY})|(?:present|now|today|current|ongoing)\\b)`, 'i'), FJ_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const fjEnd = (text) => (text ? { year: Number(text.slice(-4)), month: /^[a-z]/i.test(text) ? FJ_MONTHS.indexOf(text.slice(0, 3).toLowerCase()) + 1 : Number(/^(\d{1,2})[/.]/.exec(text)?.[1] || 0) } : { year: 0, month: 0 });
const fjEnds = (dates) => { const both = FJ_ENDS.exec(dates); return both && [fjEnd(both[1]), fjEnd(both[2])]; };
const fjSame = (one, two) => one.every(({ year, month }, n) => year === two[n].year && (!month || !two[n].month || month === two[n].month));
// What the words of a CV say about its jobs and the facts do not, in one sentence for the team: an employer they do not have, or dates that none of their jobs there has. '' when nothing. jobs: factJobs(facts).jobs.
function factsAgainst(source, jobs) {
  const known = jobs.map((job) => ({ ...job, names: fjNames(job.company), ends: fjEnds(job.dates) }));
  if (known.length) for (const { part, kind, text } of cvLines(source)) {
    if (kind !== 'place' || !FJ_JOBS.test(part)) continue;
    const cells = text.split('|').map((one) => one.trim()), company = cells[0].slice(0, 80), dates = cells.at(-1).slice(0, 40), names = fjNames(cells[0]), ends = fjEnds(dates), there = known.filter((job) => job.names.some((one) => names.includes(one)));
    if (!there.length) return `It names ${company}, and the confirmed facts do not.`;
    if (ends && there.every((job) => job.ends && !fjSame(ends, job.ends))) return `It says ${dates} at ${company}, and the confirmed facts say ${there[0].dates.slice(0, 40)}.`;
  }
  return '';
}

// What a person is told about a job that cannot be read, '' when all can. Such facts are not confirmed, for every CV would be refused.
const FACT_JOB_FORM = 'Write each job in one line, like this: ### Data Analyst | Example Ltd, Cork | Jan 2023 - Present.';
const factJobsSay = ({ jobs, unread }) => (!unread.length ? '' : jobs.length ? `This cannot be read as a job: "${unread[0]}"${unread.length > 1 ? ', and ' + (unread.length - 1) + ' more' : ''}. ${FACT_JOB_FORM} If it is no job, begin the line with "- ".`
  : `No job can be read here, and without one every CV is refused: "${unread[0]}". ${FACT_JOB_FORM} What is no job goes under another heading, such as "## Other".`);
