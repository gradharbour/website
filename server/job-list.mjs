// The job search under Operations > Jobs found (docs/SCRAPE-STUDIO.md, "The job search"). The page loads all open jobs once and looks through them itself
// (dist/staff-jobs-search.js): every filter answers at once, and a search costs the database nothing. Going through them here would read each open job for
// each search, and two hundred searches would use up what the plan allows a day for the whole site. Routes, team ('ops'):
//   GET    /api/staff/jobs-found                         -> { version, studio, asks, customers, closed, emails, searches, keep, words }
//                                    ?job=<id> &customer= -> { job, on, people, mark? }: one job in any state, whose list it is on and who hires there.
//                                      job.seen: when its employer last showed it. job.goes: when it is deleted, if no reading shows it again
//   GET    /api/staff/jobs-found/list ?v= &after=        -> { columns, jobs, next }: the open jobs in parts, the newest first
//   GET    /api/staff/jobs-found/advert ?job=<id>        -> { parts, cut } or { why }: the words of its advert, read on the employer's own board now (studio-advert.mjs)
//   GET    /api/staff/jobs-found/marks ?ids= &customer=  -> { marks }: what the list does not say about the jobs on screen
//   GET    /api/staff/jobs-found/contacts ?after=        -> { columns, contacts, next }: everybody who hires, in parts
//   POST   /api/staff/jobs-found/searches { query }      -> { search }: the team keeps a search
//   DELETE /api/staff/jobs-found/searches/:id            -> { id }
const JL_FORMAT = 1;       // raise it when the columns below change, so that no browser reads an old list as a new one
const JL_PART = 1500;      // about 330 KB: 2 of the Free plan's 10 ms of processor time
const JL_PEOPLE = 1500;
const JL_MARKS = 50;       // jobs compared with a customer in one answer: about 4 ms
const JL_SEARCHES = 40;
const JL_HIRING = 8;       // people of an employer beside its job
// A name for the page, and where it stands. "came": when it was new here. "posted" is empty where the system does not tell a day.
const JL_JOB = { id: 'id', title: 'title', company: 'company', place: 'place', department: 'department', country: 'country', way: 'way', terms: 'terms', level: 'level', fresh: 'fresh_on', posted: 'posted_on', first: 'first_on',
  again: 'reposted_on', until: 'valid_until', came: 'substr(received_at, 1, 16)', site: 'company_site', agency: 'agency', low: 'pay_low', high: 'pay_high', money: 'pay_money', per: 'pay_per', pay: 'pay', visa: 'visa', speaks: 'speaks', plus: 'speaks_plus', written: 'written_in' };
const JL_PERSON = { id: 'h.id', email: 'h.email', name: 'h.full_name', title: 'h.title', company: 'h.company', site: 'h.company_domain', kind: 'h.kind', sure: 'h.verification', country: 'h.country', page: 'h.source_url', seen: 'COALESCE(h.source_on, substr(h.updated_at, 1, 10))',
  wrote: 'substr(h.last_mail_at, 1, 10)', state: 'h.mail_state', never: outreachStopSql('h.email', 'h.company_domain') };
// The database writes the text of the answer. It goes on as it is: taking apart and putting together thousands of jobs would cost too much here.
function jlAnswer(columns, name, { text, n, next }, most, cache = 'no-store') {
  const body = `{"columns":${JSON.stringify(Object.keys(columns))},"${name}":${text},"next":${n === most ? JSON.stringify(String(next)) : 'null'}}`;
  const response = new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });
  ANSWER_TEXT.set(response, body);
  return response;
}

// Which list it is: it changes with every job that comes, changes or closes, when the rules for places have changed (srRework), and with the clearing of
// each night (srNight). updated_at does not move for a change that is no news, and then nothing in the list changes either.
const JL_VERSION = `SELECT (SELECT MAX(updated_at) FROM job_finds) AS at, (SELECT value FROM automation_state WHERE key = '${SR_RULES}') AS rules`;
const jlVersion = ({ at, rules }, time) => [JL_FORMAT, rules === srRulesDone ? JP_VERSION : 'x', Date.parse(at || '1970-01-01').toString(36), srNight(time).slice(2, 10).replaceAll('-', '')].join('-');

// A customer to look for: the roles, the town and the languages of their service fill the search with one press.
function jlCustomer({ profile, older, location, ...one }) {
  const said = fitRows(profile);
  return { ...one, roles: jfRoles(String(said.roles || '').trim() || older), town: jfTown(String(said.city || '').trim() || location), speaks: [...fitSpeaks(said.languages).speaks] };
}
// What the page needs before the first search. The numbers of open and new jobs are counted in the list.
async function jlStart(env, user) {
  const { one, list, size } = readTogether(env.DB), at = now();
  const [version, state, sources, kept, asks, emails, searches, customers, closed, news, used] = await Promise.all([
    one(JL_VERSION),
    one('SELECT value FROM automation_state WHERE key = ?', JF_STATE),
    one("SELECT COUNT(*) AS n FROM scrape_sources WHERE state = 'on'"),
    one(SR_KEEP_ROW, SR_KEPT),
    list(JF_ASKS_LAST),
    list('SELECT company_domain AS site, COUNT(*) AS n FROM hiring_contacts WHERE shelf IS NULL GROUP BY company_domain'),
    list(`SELECT ${JL_SEARCH} FROM job_searches ORDER BY id DESC LIMIT ${JL_SEARCHES}`),
    // Whom new roles may be found for today: the service is on, a paid one covers finding jobs, and they are not leaving.
    list(`SELECT c.id, COALESCE(NULLIF(trim(p.name), ''), c.email) AS name, ${fitWaiting('c.id')} AS suggested, s.profile_json AS profile, p.target_roles AS older, p.location FROM application_permissions s JOIN candidates c ON c.id = s.candidate_id
      LEFT JOIN candidate_profiles p ON p.candidate_id = c.id WHERE s.mode = 'active' AND EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id = c.id
        AND x.removed_at IS NULL AND x.expires_on >= ? AND x.service IN ('${AGENT_KIND_SERVICES.match.join("', '")}'))
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) ORDER BY name COLLATE NOCASE LIMIT 500`, todayInDublin()),
    fitClosedLately(list, at),
    user.isOwner ? list(JF_NEWS, new Date(Date.parse(at) - JF_NEWS_DAYS * 86400000).toISOString()) : null,
    size('SELECT 1'),
  ]);
  const studio = jfState(state?.value);
  return json({ version: jlVersion(version, Date.parse(at)), studio: { at: studio.at || null, employers: sources.n, ...(news ? { news: news.map((row) => row.name), contract: studio.contract || null, ours: JF_CONTRACT } : {}) },
    asks: asks.map(jfAskOut), customers: customers.map(jlCustomer), closed, emails: Object.fromEntries(emails.map((row) => [row.site, row.n])), searches,
    keep: { ...srKeepOut(kept), clears: srNight(Date.parse(at)), choices: { countries: SR_KEEP_MOST, days: SR_AGES, store: SR_STORES }, space: { used, most: SR_SPACE } }, words: { same: FIT_SAME_JOB, towns: FIT_SUBURBS } });
}

// With the version in its address the list never changes, so a browser asks for it once a day at most. Only public adverts are in it.
async function jlList(env, url) {
  const after = url.searchParams.get('after') || '', [day, id] = after.split('/');
  if (after && !(jfDay(day) && /^\d{1,15}$/.test(id || ''))) fail(422, 'after must be the "next" of the last answer.');
  const part = await stmt(env.DB, `SELECT json_group_array(json_array(${Object.values(JL_JOB).join(', ')})) AS text, COUNT(*) AS n, MIN(fresh_on || '/' || printf('%015d', id)) AS next
    FROM (SELECT * FROM job_finds WHERE status = 'open' AND shelf IS NULL${after ? ' AND (fresh_on, id) < (?1, ?2)' : ''} ORDER BY fresh_on DESC, id DESC LIMIT ${JL_PART})`, ...(after ? [day, Number(id)] : [])).first();
  return jlAnswer(JL_JOB, 'jobs', part, JL_PART, url.searchParams.get('v') ? 'private, max-age=86400, immutable' : 'no-store');
}

// Everybody who hires, whoever brought them. "never": nobody may write to this address (outreach-people.mjs). Personal data, so no browser keeps it.
async function jlPeople(env, url) {
  const after = url.searchParams.get('after') || '0';
  if (!/^\d{1,15}$/.test(after)) fail(422, 'after must be the "next" of the last answer.');
  const part = await stmt(env.DB, `SELECT json_group_array(json(line)) AS text, COUNT(*) AS n, MAX(at) AS next
    FROM (SELECT h.rowid AS at, json_array(${Object.values(JL_PERSON).join(', ')}) AS line FROM hiring_contacts h WHERE h.rowid > ?1 AND h.shelf IS NULL ORDER BY h.rowid LIMIT ${JL_PEOPLE})`, Number(after)).first();
  return jlAnswer(JL_PERSON, 'contacts', part, JL_PEOPLE);
}

// ---------- One customer ----------
// Their role with this address, where it stands, and whether the team skipped the job for them. c: their number. A role that was taken off again is on no
// list: the job can be added once more.
const jlOn = (m) => `${m}.closed_reason IS NOT '${FIT_TAKEN_OFF}'`;
const JL_THEIRS = (c) => `LEFT JOIN matches m ON m.id = (SELECT x.id FROM matches x WHERE x.url = j.url AND x.candidate_id = ${c} AND ${jlOn('x')} ORDER BY x.created_at DESC LIMIT 1)
  LEFT JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN job_fits f ON f.candidate_id = ${c} AND f.job_id = j.id`;
const JL_THEIR = 'm.id AS role, m.closed_at AS roleClosedAt, q.state AS queue, f.state AS fit';
const JL_WHO = "SELECT s.profile_json AS profile, p.target_roles AS older FROM candidates c LEFT JOIN candidate_profiles p ON p.candidate_id = c.id LEFT JOIN application_permissions s ON s.candidate_id = c.id WHERE c.id = ?";
function jlPerson(row) {
  if (!row) fail(404, 'This customer was not found.');
  const profile = fitRows(row.profile);
  return fitPerson({ ...profile, roles: String(profile.roles || '').trim() || row.older }, todayInDublin()); // the older profile only while the details of their service have no role
}
// What speaks for the job or against it, as in their suggestions, so nobody has to add it to find out. Without a target role nothing is compared.
function jlMark(row, person) {
  const mark = { ...(row.role ? { role: row.role, queue: row.roleClosedAt ? 'closed' : row.queue || '' } : {}), ...(FIT_STATES.skipped.includes(row.fit) ? { skipped: true } : {}) };
  if (!person?.roles.length) return mark;
  const { stop, score, why } = fitJob(row, person);
  return stop ? { ...mark, against: stop } : { ...mark, score, why };
}
async function jlMarks(env, url) {
  const ids = (url.searchParams.get('ids') || '').split(','), customer = field(url.searchParams.get('customer'), 'Customer', 200);
  if (ids.length > JL_MARKS || !ids.every((id) => /^\d{1,15}$/.test(id))) fail(422, `ids must be the numbers of at most ${JL_MARKS} jobs.`);
  const { one, list } = readTogether(env.DB);
  const [rows, who] = await Promise.all([
    list(`SELECT ${customer ? FIT_JOB + ', ' + JL_THEIR : 'j.id'}, (SELECT COUNT(*) FROM matches o WHERE o.url = j.url AND ${jlOn('o')}) AS lists FROM job_finds j ${customer ? JL_THEIRS('?2') : ''} WHERE j.id IN (SELECT value FROM json_each(?1))`, JSON.stringify(ids.map(Number)), ...(customer ? [customer] : [])),
    customer ? one(JL_WHO, customer) : null,
  ]);
  const person = customer ? jlPerson(who) : null;
  return json({ marks: Object.fromEntries(rows.map((row) => [row.id, { lists: row.lists, ...(customer ? jlMark(row, person) : {}) }])) });
}

// One job whatever its state: the address #jobs-found?job=, and the opened job of the search.
async function jlOne(env, url) {
  const id = url.searchParams.get('job'), customer = field(url.searchParams.get('customer'), 'Customer', 200);
  if (!/^\d{1,15}$/.test(id)) fail(422, 'Choose a valid job.');
  const { one, list } = readTogether(env.DB), site = '(SELECT company_site FROM job_finds WHERE id = ?1)';
  const [job, kept, on, people, count, who] = await Promise.all([
    one(`SELECT ${JF_SELECT}, j.more_json AS more, j.closed_at AS closedAt, j.received_at AS receivedAt, max(COALESCE(j.listed_at, ''), COALESCE(j.checked_at, ''), j.received_at) AS seen${customer ? ', ' + JL_THEIR : ''} FROM job_finds j ${customer ? JL_THEIRS('?2') : ''} WHERE j.id = ?1 AND j.shelf IS NULL`, Number(id), ...(customer ? [customer] : [])),
    one(SR_KEEP_ROW, SR_KEPT),
    list(`SELECT m.id AS role, m.candidate_id AS customer, ${CUSTOMER_NAME} AS name, c.email, q.state AS queue, m.closed_at AS closedAt FROM job_finds j JOIN matches m ON m.url = j.url JOIN candidates c ON c.id = m.candidate_id ${customerNameJoins('m.candidate_id')}
      LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE j.id = ? AND ${jlOn('m')} ORDER BY m.created_at DESC LIMIT 50`, Number(id)),
    list(`SELECT h.id, h.email, h.full_name AS name, h.title, h.kind, h.verification AS sure, ${JL_PERSON.never} AS never FROM hiring_contacts h WHERE h.company_domain = ${site} AND h.shelf IS NULL
      ORDER BY CASE h.kind WHEN 'hr' THEN 0 WHEN 'talent' THEN 0 WHEN 'hiring-manager' THEN 1 WHEN 'inbox' THEN 2 ELSE 3 END, CASE h.verification WHEN 'printed' THEN 0 WHEN 'vendor' THEN 1 WHEN 'pattern' THEN 2 ELSE 3 END, h.email LIMIT ${JL_HIRING}`, Number(id)),
    one(`SELECT COUNT(*) AS n FROM hiring_contacts WHERE company_domain = ${site} AND shelf IS NULL`, Number(id)),
    customer ? one(JL_WHO, customer) : null,
  ]);
  if (!job) fail(404, 'This job is not here any more. It was deleted.');
  const { role, roleClosedAt, queue, fit, ...rest } = job;
  return json({ job: { ...jfView(rest), more: jfState(job.more), goes: job.status === 'open' ? srGoesAt(job.seen, srSet(kept?.value).store) : null }, on: on.map(({ email, closedAt, queue: state, ...row }) => ({ ...row, name: row.name || email, queue: closedAt ? 'closed' : state || '' })),
    people: { list: people.map((person) => ({ ...person, never: Boolean(person.never) })), total: count.n }, ...(customer ? { mark: jlMark(job, jlPerson(who)) } : {}) });
}

// ---------- Searches the team keeps ----------
// A search is its filters as they stand in the address of the page. Whoever keeps it, the team sees it, so it never says for which customer it is.
const JL_SEARCH = 'id, query, made_by AS by, made_at AS at';
const JL_FILTERS = { q: 300, where: 100, land: 160, speak: 80, way: 40, days: 3, again: 5, level: 80, terms: 60, pay: 20, employer: 600, more: 80 };
function jlQuery(value) {
  const typed = new URLSearchParams(field(value, 'Search', 4000, true)), clean = new URLSearchParams();
  for (const key of new Set(typed.keys())) if (!Object.hasOwn(JL_FILTERS, key)) fail(422, 'A search has no filter ' + key.slice(0, 40) + '.');
  for (const [key, most] of Object.entries(JL_FILTERS)) { const text = field(typed.get(key), 'A filter', most).replace(/\s+/g, ' '); if (text) clean.set(key, text); }
  if (!clean.size) fail(422, 'Choose a filter first.');
  return clean;
}
async function jlKeep(request, env, user) {
  const db = env.DB, query = jlQuery((await readJson(request, 4096)).query), words = jfWords(...query.values()), at = now();
  if (words.includes('@') || /@/.test([...query.values()].join(' ')) || await jfNamesCustomer(db, words)) fail(422, 'This holds the name or the email address of a customer. A search has only jobs, places and employers.');
  const text = query.toString();
  if (text.length > 2000) fail(422, 'This search is too long to keep. Take some of it off.');
  const [made, , there, all] = await batch(db, [
    stmt(db, `INSERT INTO job_searches (query, made_by, made_at) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM job_searches) < ${JL_SEARCHES} ON CONFLICT(query) DO NOTHING RETURNING ${JL_SEARCH}`, text, user.email, at),
    trackActivity(db, 'staff', user, 'Kept a job search', 'jobs-found', at, { details: { query: text }, afterWrite: true }),
    stmt(db, `SELECT ${JL_SEARCH} FROM job_searches WHERE query = ?`, text),
    stmt(db, 'SELECT COUNT(*) AS n FROM job_searches'),
  ]);
  if (!there.results.length) fail(409, `${all.results[0].n} searches are kept already. Take one off first.`);
  return json({ search: there.results[0] }, made.results.length ? 201 : 200);
}
async function jlForget(env, user, id) {
  const db = env.DB;
  const [gone] = await batch(db, [stmt(db, 'DELETE FROM job_searches WHERE id = ? RETURNING id', id), trackActivity(db, 'staff', user, 'Took a job search off', String(id), now(), { afterWrite: true })]);
  if (!gone.results.length) fail(404, 'This search is not kept any more.');
  return json({ id });
}

// Called from scrapeStudioStaffRoute (scrape-studio.mjs). null when the path is not ours.
async function jobListRoute(request, env, url, user) {
  const { pathname } = url, { method } = request, base = '/api/staff/jobs-found';
  if (method === 'GET') {
    if (pathname === base) return url.searchParams.has('job') ? jlOne(env, url) : jlStart(env, user);
    if (pathname === base + '/list') return jlList(env, url);
    if (pathname === base + '/advert') return saStaffRoute(env, url);
    if (pathname === base + '/marks') return jlMarks(env, url);
    if (pathname === base + '/contacts') return jlPeople(env, url);
  }
  if (pathname === base + '/searches' && method === 'POST') return jlKeep(request, env, user);
  const one = pathname.match(/^\/api\/staff\/jobs-found\/searches\/([1-9]\d{0,14})$/);
  if (one && method === 'DELETE') return jlForget(env, user, Number(one[1]));
  return null;
}
