// Many roles at once, for owners and admins: applications from before as a list (the customer's window > Pipeline > Add several,
// dist/staff-customer-list.js), and roles and employers in the search of Operations (Ctrl K, dist/staff-command.js).

// ---------- Applications from before, as a list ----------
// POST /api/staff/matches/list { candidateId, rows: [{ company, role, url, day, state }], preview }. The first press only looks (preview), the
// second saves, and both check every row here: { rows: [{ pile: new | here | refused, why, company, role, day, status }], added }.
const BEFORE_MOST = 200;
const BEFORE_STATES = new Map(Object.entries({
  submitted: ['', 'sent', 'submitted', 'applied', 'application sent', 'pending', 'open', 'waiting', 'awaiting reply', 'in review', 'under review', 'in progress', 'received', 'no reply', 'no response', 'no answer', 'ghosted'],
  interview: ['interview', 'interviews', 'interviewing', 'interviewed', 'interview invitation', 'invited to interview', 'at interview', 'phone interview', 'first interview', 'second interview', 'final interview', 'phone screen'],
  offer: ['offer', 'offered', 'job offer', 'offer received', 'offer accepted', 'accepted', 'hired'],
  rejected: ['refused', 'rejected', 'rejection', 'refusal', 'declined', 'unsuccessful', 'not successful', 'not selected', 'not progressing', 'turned down', 'no'],
  withdrawn: ['withdrawn', 'withdrew', 'withdraw', 'cancelled', 'canceled'],
}).flatMap(([status, words]) => words.map((word) => [word, status])));
const beforePlain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const BEFORE_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// A day as people and Excel write it: 2026-01-05, 5/1/2026 (the day first, as in Ireland), 5.1.26, 5 Jan 2026, Jan 5, 2026. '' when it is none.
function beforeDay(typed) {
  const text = typed.trim().toLowerCase().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*[,. ]+/, '').replace(/[t ]+\d{1,2}:\d{2}.*$/, '');
  const month = (word) => (word.length > 2 ? BEFORE_MONTHS.findIndex((name) => name.startsWith(word)) + 1 : 0);
  let found, parts = null;
  if ((found = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text))) parts = [found[1], found[2], found[3]];
  else if ((found = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})$/.exec(text))) parts = [found[3], found[2], found[1]];
  else if ((found = /^(\d{1,2})(?:st|nd|rd|th)?[-/. ]+([a-z]+)[-/., ]+(\d{4}|\d{2})$/.exec(text))) parts = [found[3], month(found[2]), found[1]];
  else if ((found = /^([a-z]+)[-/. ]+(\d{1,2})(?:st|nd|rd|th)?[-/., ]+(\d{4}|\d{2})$/.exec(text))) parts = [found[3], month(found[1]), found[2]];
  if (!parts) return '';
  const day = parts.map((part, index) => (index ? String(part).padStart(2, '0') : String(part).padStart(4, '20'))).join('-');
  try { calendarDate(day, 'no day'); } catch { return ''; }
  return day;
}
// One row with the rules of the form for one job (addMatch) and of the record of a sent one (recordApplication): what will be saved, or a refusal with its reason.
function beforeRow(row, today) {
  const shown = (key, most) => (typeof row?.[key] === 'string' ? row[key].trim().slice(0, most) : '');
  const out = { company: shown('company', 160), role: shown('role', 160) };
  try {
    const company = field(row?.company, 'The company', 160), role = field(row?.role, 'The job title', 160), typedDay = field(row?.day, 'The day', 60), state = field(row?.state, 'The state', 60);
    if (!company) fail(422, 'No company.');
    if (!role) fail(422, 'No job title.');
    const url = field(row?.url, 'The link', 2048) ? httpsUrl(row.url, 'The link') : '';
    if (!typedDay) fail(422, 'No day.');
    const day = beforeDay(typedDay);
    if (!day) fail(422, 'The day “' + typedDay + '” is not known. Write it like 5/1/2026.');
    if (day > today) fail(422, 'The day is in the future.');
    if (day < '2020-01-01') fail(422, 'The day is before 2020.');
    const status = BEFORE_STATES.get(beforePlain(state) || state);
    if (!status) fail(422, 'The state “' + state + '” is not known.');
    return { pile: 'new', why: '', company, role, url, day, status };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return { ...out, pile: 'refused', why: error.message };
  }
}
// What is on this customer's list already: the same employer and job title, written in the ways applydeskDuplicateIn knows, or the same link. A row that stands twice in the list counts once.
function beforeKnown(rows, known) {
  const employer = (name) => applydeskCompanyKey(name) || beforePlain(name), title = (name) => applydeskRoleKey(name) || beforePlain(name);
  const fresh = rows.filter((row) => row.pile === 'new').map((row) => ({ row, at: employer(row.company), link: row.url && agentUrlKey(row.url) }));
  const employers = new Set(fresh.map(({ at }) => at)), links = fresh.some(({ link }) => link), seen = new Map();
  // The key of a title is the slow one: only the roles at an employer of the list need it.
  for (const role of known) {
    const at = employer(role.company), why = role.sent ? 'On the list already.' : 'On the list already, and not sent yet.';
    if (employers.has(at)) seen.set(at + '\n' + title(role.role), why);
    if (links && role.url) seen.set(agentUrlKey(role.url), why);
  }
  for (const { row, at, link } of fresh) {
    const key = at + '\n' + title(row.role), why = seen.get(key) || (link && seen.get(link));
    if (why) Object.assign(row, { pile: 'here', why });
    else for (const mark of [key, link]) if (mark) seen.set(mark, 'Twice in this list.');
  }
}
// The time of these rows is the first moment of the day they were sent, so nothing of the past counts as done today. A record that a person makes
// never has it, and by it the email "Application sent" passes them over (customer-mail.mjs).
const BEFORE_TIME = 'T00:00:00.000Z';
const beforeListed = (a) => `${a}.created_at = COALESCE(${a}.submitted_on, '') || '${BEFORE_TIME}'`;

async function applicationsBefore(request, env, user) {
  const { DB } = env, data = await readJson(request, 640 * 1024);
  const customer = field(data.candidateId, 'Candidate', 200, true);
  if (typeof data.preview !== 'boolean') fail(422, 'Say with preview if this only looks or saves.');
  if (!Array.isArray(data.rows) || !data.rows.length || data.rows.length > BEFORE_MOST) fail(422, 'Send 1 to ' + BEFORE_MOST + ' rows.');
  const today = todayInDublin(), checked = data.rows.map((row) => beforeRow(row, today));
  // A list is saved only while the customer has as many roles as when it was compared. A second press that comes at the same moment finds more, compares again, and adds nothing twice.
  for (let turn = 0; turn < 3; turn += 1) {
    const rows = checked.map((row) => ({ ...row })), { one, list } = readTogether(DB);
    const [person, known] = await Promise.all([
      one('SELECT EXISTS (SELECT 1 FROM service_deletion_requests WHERE candidate_id = ?1) AS leaving FROM candidates WHERE id = ?1', customer),
      list('SELECT m.company, m.role, m.url, a.id IS NOT NULL AS sent FROM matches m LEFT JOIN applications a ON a.match_id = m.id WHERE m.candidate_id = ?', customer)]);
    if (!person) fail(404, 'This candidate was not found.');
    if (person.leaving) fail(409, 'This account is being deleted. Nothing is added to it.');
    beforeKnown(rows, known);
    const answer = (added) => json({ added, rows: rows.map(({ pile, why, company, role, day = '', status = '' }) => ({ pile, why, company, role, day, status })) });
    const fresh = rows.filter((row) => row.pile === 'new').map(({ company, role, url, day, status }) => ({ id: crypto.randomUUID(), application: crypto.randomUUID(), company, role, url, day, status, at: day + BEFORE_TIME }));
    if (data.preview || !fresh.length) return answer(0);
    const values = JSON.stringify(fresh);
    // Sent before, so nobody decides on it, it is in no queue, and there is no day to follow up.
    const [added] = await batch(DB, [
      stmt(DB, `INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, decided_at, created_at)
        SELECT value ->> 'id', ?2, value ->> 'company', value ->> 'role', '', value ->> 'url', '', 'approved', value ->> 'at', value ->> 'at' FROM json_each(?1)
        WHERE (SELECT COUNT(*) FROM matches WHERE candidate_id = ?2) = ?3 RETURNING id`, values, customer, known.length),
      stmt(DB, `INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, first_interview_at, first_offer_at)
        SELECT v.value ->> 'application', m.id, v.value ->> 'status', '', '', v.value ->> 'at', v.value ->> 'at', v.value ->> 'day',
          CASE v.value ->> 'status' WHEN 'interview' THEN v.value ->> 'at' END, CASE v.value ->> 'status' WHEN 'offer' THEN v.value ->> 'at' END
        FROM json_each(?1) v CROSS JOIN matches m ON m.id = v.value ->> 'id'`, values),
      auditStaff(DB, user, 'Applications from before added: ' + fresh.length, customer, now(), true),
    ]);
    if (added.results.length) return answer(added.results.length);
  }
  fail(409, 'Somebody else is adding roles for this customer at this moment. Press the button again: nothing is added twice.');
}

// ---------- The search of Operations ----------
// GET /api/staff/search?q=: the newest 5 roles with these words in the employer or the job title, and 5 employers with how many roles there are. employer=1: q is the name
// of one employer, and its newest roles come. Without the accounts of the team and the ones that are being deleted. searchIn looks with instr(), so no sign is a wildcard.
const SEARCH_ROLES = 5, SEARCH_ONE = 35;
async function staffSearch(env, query) {
  const typed = field(query.get('q'), 'Search', 160).replace(/\s+/g, ' '), one = query.get('employer') === '1';
  if ([...typed].length < 2) return json({ roles: [], employers: [], more: false });
  const { list } = readTogether(env.DB), team = JSON.stringify((await crmTeam(env)).map((person) => person.email)), most = one ? SEARCH_ONE : SEARCH_ROLES;
  const whose = `m.candidate_id IN (SELECT c.id FROM candidates c WHERE lower(c.email) NOT IN (SELECT value FROM json_each(?1)) AND c.id NOT IN (SELECT candidate_id FROM service_deletion_requests))`;
  // "Acme analyst" and "Analyst at Acme" are the same role.
  const [roles, employers] = await Promise.all([
    list(`SELECT m.id, m.candidate_id AS customer, ${CUSTOMER_NAME} AS name, c.email, m.company, m.role, CASE WHEN a.id IS NOT NULL THEN a.status WHEN m.withdrawn_at IS NOT NULL OR m.decision = 'declined' THEN 'declined'
        WHEN m.closed_at IS NOT NULL THEN 'closed' WHEN m.decision = 'approved' THEN 'approved' ELSE 'shortlisted' END AS stage
      FROM matches m JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS} LEFT JOIN applications a ON a.match_id = m.id
      WHERE ${whose} AND ${one ? 'lower(m.company) = lower(?2)' : searchIn("concat_ws(' ', m.company, m.role, 'at', m.company)", '?2')}
      ORDER BY COALESCE(a.submitted_on, m.created_at) DESC, m.id LIMIT ?3`, team, one ? typed : searchWays(typed), most + 1),
    one ? [] : list(`SELECT MIN(m.company) AS name, COUNT(*) AS roles FROM matches m WHERE ${whose} AND ${searchIn('m.company', '?2')}
      GROUP BY lower(m.company) ORDER BY roles DESC, name LIMIT ?3`, team, searchWays(typed), SEARCH_ROLES)]);
  return json({ roles: roles.slice(0, most), employers, more: roles.length > most });
}

async function roleListsRoute(request, env, url, user) {
  if (url.pathname === '/api/staff/matches/list') {
    if (request.method !== 'POST') fail(405, 'Use POST to add a list.');
    return applicationsBefore(request, env, user);
  }
  if (url.pathname !== '/api/staff/search') return null;
  if (request.method !== 'GET') fail(405, 'Use GET to search.');
  return staffSearch(env, url.searchParams);
}
