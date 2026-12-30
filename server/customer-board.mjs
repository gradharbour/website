// The dashboard of one customer (the Overview of their window) and of all of them (Operations > Customers > Dashboard), in one answer:
//   GET /api/staff/board?customer=<id>     one customer
//   GET /api/staff/board?lead=<email>      everybody, or the customers of one lead ("nobody": the ones without a lead)
//   GET /api/staff/board?list=<name>&…     the applications behind one number for everybody (BOARD_LISTS, or from, to, place, kind, answered)
// Owners and admins (staffNeed: 'ops'). Every number about applications is counted from one list (boardSent) made with the rules the other
// pages use: SENT_DAY, repliedSql, firstReachSql, EMPLOYER_REFUSED and customerWeek (customer-services.mjs, interviews.mjs). So a number is the
// length of the list it opens. For everybody the team's own accounts and the ones that are being deleted are left out.
const BOARD_DAYS = 7, BOARD_WEEKS = 6, BOARD_NEWEST = 40, BOARD_REMINDERS = 40, BOARD_LIST = 500;

// Where somebody applied, by the address of the advert; without one, by where it was found. An employer's own page or the system behind it is
// the company's site. column names: m is matches.
const BOARD_PLACES = { company: 'Company site', linkedin: 'LinkedIn', indeed: 'Indeed', other: 'Other' };
const BOARD_JOB_SITES = ['irishjobs.', 'jobs.ie', 'glassdoor.', 'monster.', 'totaljobs.', 'reed.co', 'stepstone.', 'adzuna.', 'jooble.', 'gradireland.', 'ziprecruiter.', 'jobsite.', 'seek.com', 'talent.com'];
// Any of these conditions, written in halves: a long row of ORs is one deep condition for the database, and SQLite 3.54 and newer adds the depths
// of all queries inside each other and refuses more than Cloudflare's 100 ("subqueries nested too deep").
const boardAny = (tests) => (tests.length < 3 ? tests.join(' OR ') : [tests.slice(0, tests.length >> 1), tests.slice(tests.length >> 1)].map((half) => `(${boardAny(half)})`).join(' OR '));
const boardPlaceSql = () => `(SELECT CASE WHEN instr(site, 'linkedin.') THEN 'linkedin' WHEN instr(site, 'indeed.') THEN 'indeed' WHEN ${boardAny(BOARD_JOB_SITES.map((name) => `instr(site, '${name}')`))} THEN 'other'
      WHEN site <> '' THEN 'company' WHEN instr(found, 'linkedin') THEN 'linkedin' WHEN instr(found, 'indeed') THEN 'indeed' WHEN instr(found, 'company') THEN 'company' ELSE 'other' END
    FROM (SELECT CASE WHEN instr(m.url, '://') THEN lower(substr(m.url || '/', instr(m.url, '://') + 3, instr(substr(m.url || '/', instr(m.url, '://') + 3), '/') - 1)) ELSE '' END AS site, lower(COALESCE(m.source, '')) AS found))`;

// The kind of a job, by words of its title. The first group with a word in the title wins, so "Data Engineer" is data and "Accountant" is no
// account manager. A word with spaces around it is a whole word.
const BOARD_KINDS = [
  ['sales', 'Sales and accounts', [' sales', 'account executive', 'account manager', 'account director', 'business development', ' sdr ', ' bdr ', 'partnership']],
  ['marketing', 'Marketing', ['marketing', 'content', 'social media', ' seo ', ' brand', 'communications', 'copywriter', 'e commerce', 'ecommerce']],
  ['finance', 'Finance', ['financ', 'accountant', 'accounting', 'accounts ', ' audit', 'payroll', ' tax ', 'treasury', ' credit', ' fund ', 'actuar', ' risk ', 'compliance', ' bank']],
  ['data', 'Data and analysis', [' data ', 'analyst', 'analytics', 'machine learning', 'business intelligence', ' bi ', ' ai ']],
  ['software', 'Software and IT', ['software', 'developer', 'devops', 'cloud', 'front end', 'frontend', 'back end', 'backend', 'full stack', 'fullstack', ' it ', ' cyber', ' network', ' systems ', ' qa ', 'programmer', 'technical support']],
  ['service', 'Customer service', ['customer', 'client', ' support', 'call centre', 'contact centre', 'service desk', 'help desk']],
  ['engineering', 'Engineering and science', ['engineer', 'scientist', 'laborator', ' lab ', 'research', 'quality', 'manufactur', 'technician', 'process ', 'pharma', 'clinical']],
  ['office', 'Operations and office', ['operations', 'admin', 'assistant', 'project', 'programme', 'product manager', ' office', 'human resources', ' hr ', 'recruit', 'talent', 'logistic', 'supply chain', 'procurement', 'coordinator']],
];
const BOARD_KIND_NAMES = Object.fromEntries([...BOARD_KINDS.map(([id, name]) => [id, name]), ['other', 'Other']]);
const boardKindSql = () => `(SELECT CASE ${BOARD_KINDS.map(([id, , words]) => `WHEN ${boardAny(words.map((word) => `instr(title, '${word}')`))} THEN '${id}'`).join(' ')} ELSE 'other' END
    FROM (SELECT ' ' || ${['/', '-', ',', '(', ')', '&'].reduce((text, mark) => `replace(${text}, '${mark}', ' ')`, 'lower(m.role)')} || ' ' AS title))`;

// Whose numbers these are: a condition on the id of a customer, and its values, which are always the first ones of a query.
function boardWho(customer, team, lead) {
  if (customer) return { one: true, values: [customer], is: (id) => `${id} = ?1` };
  const own = lead && lead !== 'nobody';
  return { one: false, values: [JSON.stringify([...team]), ...(own ? [lead] : [])], is: (id) => `${id} IN (SELECT c.id FROM candidates c WHERE lower(c.email) NOT IN (SELECT value FROM json_each(?1))
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests x WHERE x.candidate_id = c.id)${own ? ' AND c.lead_email = ?2' : lead ? ' AND c.lead_email IS NULL' : ''})` };
}

// Every application of these customers, one row for each, as the list of the customer's window shows them (customerProgress): the applications,
// and the ones that went out as an email and that the employer has not confirmed yet. interviewed, offered: when it first got there.
// The dates are worked out only for the applications where something says so. dates: false without when it got
// where, sorts: false without place and kind, for a query that needs none of them.
function boardSent(who, { dates = true, sorts = true } = {}) {
  const could = `(a.status IN ('interview', 'offer') OR a.first_interview_at IS NOT NULL OR a.first_offer_at IS NOT NULL
      OR EXISTS (SELECT 1 FROM application_updates u WHERE u.application_id = a.id AND ${employerSql('u.category', progressFrom('interview'))})
      OR EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id = a.match_id AND ${employerSql('e.category', progressFrom('interview'))}))`;
  return `s AS MATERIALIZED (SELECT m.id AS role_id, m.candidate_id AS customer, m.company, m.role, ${SENT_DAY} AS day, a.created_at AS made, a.status, ${repliedSql()} AS answered,
      ${dates ? `CASE WHEN ${could} THEN ${firstReachSql('interview')} END AS interviewed, CASE WHEN ${could} THEN ${firstReachSql('offer')} END AS offered,
      CASE WHEN ${could} THEN ${EMPLOYER_REFUSED} ELSE 0 END AS refused` : 'NULL AS interviewed, NULL AS offered, 0 AS refused'}, ${sorts ? `${boardPlaceSql()} AS place, ${boardKindSql()} AS kind` : 'NULL AS place, NULL AS kind'}
    FROM ${who.one ? 'matches m CROSS JOIN applications a ON a.match_id = m.id' : 'applications a CROSS JOIN matches m ON m.id = a.match_id'} WHERE ${who.is('m.candidate_id')}
    UNION ALL SELECT m.id, m.candidate_id, m.company, m.role, d.delivery_day, d.delivery_day, 'submitted',
      EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id = d.id AND ${employerSql('e.category', progressFrom('reply'))}), NULL, NULL, 0, ${sorts ? `${boardPlaceSql()}, ${boardKindSql()}` : 'NULL, NULL'}
    FROM delegated_work d JOIN matches m ON m.id = d.id AND m.candidate_id = d.candidate_id
    WHERE d.state = 'emailed' AND ${who.is('d.candidate_id')} AND NOT EXISTS (SELECT 1 FROM applications b WHERE b.match_id = m.id))`;
}
// What the team's list of a customer's roles (customerProgress) knows of each one, by the same rules.
const boardRoleSql = () => `CASE WHEN a.id IS NULL THEN EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id = d.id AND ${employerSql('e.category', progressFrom('reply'))}) ELSE ${repliedSql()} END AS answered,
      CASE WHEN a.id IS NULL THEN 0 ELSE ${EMPLOYER_REFUSED} END AS refused, ${boardPlaceSql()} AS place, ${boardKindSql()} AS kind`;
// One application has one place among these: nothing was heard yet, or it is at an interview now.
const BOARD_WAITS = "status = 'submitted' AND NOT answered";
const BOARD_AT_INTERVIEW = "status IN ('submitted', 'interview') AND interviewed IS NOT NULL AND offered IS NULL AND NOT refused";
const BOARD_LISTS = { sent: '1', waiting: BOARD_WAITS, interview: BOARD_AT_INTERVIEW, interviews: 'interviewed IS NOT NULL', offers: 'offered IS NOT NULL' };
const BOARD_STAGE = `CASE WHEN s.status IN ('rejected', 'withdrawn') THEN s.status WHEN s.offered IS NOT NULL THEN 'offer' WHEN s.interviewed IS NOT NULL THEN 'interview' WHEN s.answered THEN 'reply' ELSE 'submitted' END`;
const boardRole = (more = '') => `'customer', r.customer, 'name', COALESCE(${CUSTOMER_NAME}, c.email), 'role', r.role_id, 'company', r.company, 'title', r.role${more}`;
const BOARD_NAMED = `JOIN candidates c ON c.id = r.customer ${CUSTOMER_NAME_JOINS}`;

// What an employer's message is called here. unclear: a person has to say what it means.
const BOARD_SAID = { received: 'received', receipt: 'received', interview: 'interview', 'interview-rescheduled': 'interview', offer: 'offer', rejection: 'refusal', rejected: 'refusal', assessment: 'assessment', review: 'unclear' };

// When the tool works for this customer again. now: it is at work. asked: somebody asked for a run. open: within the hours of the customer, with
// the time of its next look when it said one. later: at the start of their next hours. null: no time is chosen.
// The clock is the same for everybody, and to work out a time of Dublin costs far more than the rest, so each one is kept (time).
function boardClock(at) {
  const today = todayInDublin(Date.parse(at)), kept = new Map();
  return { at, today, time(day, clock) {
    const key = day + clock;
    if (!kept.has(key)) kept.set(key, dublinToUtc(day, ...clock.split(':').map(Number)).toISOString());
    return kept.get(key);
  } };
}
function boardNextRun(row, settings, look, { at, today, time }) {
  if (row.working) return { state: 'now' };
  if (row.asked) return { state: 'asked' };
  if (row.facts) return { state: 'facts' }; // the draft of the facts waits for a person, and no CV is written before that
  const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = accessAddDays(today, ahead);
    if (!settings['schedule.days'].includes(names[new Date(day + 'T12:00:00Z').getUTCDay()])) continue;
    for (const { start, end } of [...settings['schedule.slots']].sort((a, b) => (a.start < b.start ? -1 : 1))) {
      const [from, to] = [time(day, start), end === '24:00' ? time(accessAddDays(day, 1), '00:00') : time(day, end)];
      if (at < from) return { state: 'later', at: from };
      if (at < to) return { state: 'open', at: look > at && look < to ? look : null, until: to };
    }
  }
  return null;
}

// How many applications should go out for a customer in a day (the setting gh.day_goal: their own value, else the one for everybody): a number, or a
// fifth of the goal a week, or without one the most CVs a day while the tool is on. auto: what it is without a value of their own.
function boardDayGoal(row, week, forAll, own) {
  if (!row.live) return { goalDay: 0, goalOwn: null, goalAuto: 0 };
  const count = (value) => (value === 'week' ? week ? Math.ceil(week / 5) : row.running ? row.cap : 0 : value);
  const mine = own['gh.day_goal'] ?? null, auto = count(engineMerge(forAll, {})['gh.day_goal']);
  return { goalDay: mine === null ? auto : count(mine), goalOwn: mine, goalAuto: auto, cap: row.cap };
}

async function boardAnswer(env, customer, lead) {
  const today = todayInDublin(), at = now(), week = customerWeek(today);
  const team = customer ? null : await teamAccounts(env);
  const db = gatherReads(env.DB), who = boardWho(customer, team, lead);
  const days = accessAddDays(today, 1 - BOARD_DAYS), weeks = accessAddDays(week.startDay, 7 * (1 - BOARD_WEEKS));
  // The values after the ones that say whose numbers these are.
  const ask = (sql, ...more) => all(stmt(db, sql.replace(/:(\d)/g, (_, index) => '?' + (who.values.length + Number(index))), ...who.values, ...more));
  const newestUpdates = who.one ? `SELECT * FROM application_updates WHERE ${who.is('candidate_id')} ORDER BY received_at DESC LIMIT 40` : 'SELECT * FROM application_updates ORDER BY created_at DESC LIMIT 200';
  const [[sums], [sorted], [last], replies, due, people, shared, tools, interviews] = await Promise.all([
    // The list of applications is read twice at most in one query, and not once for every number: SQLite 3.54 and newer counts the queries inside every
    // reading of it and refuses more than Cloudflare's limit ("subqueries nested too deep"). The rest is added up below.
    ask(`WITH ${boardSent(who, { sorts: false })} SELECT
        (SELECT json_group_array(json_object('id', customer, 'sent', sent, 'month', month, 'today', today, 'week', week, 'waiting', waiting, 'oldest', oldest, 'interview', interview, 'interviews', interviews, 'offers', offers, 'offer', offer))
          FROM (SELECT customer, COUNT(*) AS sent, COUNT(CASE WHEN day >= :1 THEN 1 END) AS month, COUNT(CASE WHEN day >= :2 THEN 1 END) AS today, COUNT(CASE WHEN day >= :3 THEN 1 END) AS week,
            COUNT(CASE WHEN ${BOARD_WAITS} THEN 1 END) AS waiting, MIN(CASE WHEN ${BOARD_WAITS} THEN day END) AS oldest, COUNT(CASE WHEN ${BOARD_AT_INTERVIEW} THEN 1 END) AS interview, COUNT(interviewed) AS interviews, COUNT(offered) AS offers,
            MAX(offered || char(10) || company) AS offer FROM s GROUP BY customer)) AS customers,
        (SELECT json_group_array(json_object('day', day, 'sent', sent, 'answered', answered)) FROM (SELECT day, COUNT(*) AS sent, SUM(answered) AS answered FROM s WHERE day >= :4 GROUP BY day)) AS days`,
      today.slice(0, 8) + '01', today, week.startDay, weeks),
    ask(`WITH ${boardSent(who, { dates: false })} SELECT json_group_array(json_object('place', place, 'kind', kind, 'sent', sent, 'answered', answered)) AS rows FROM (SELECT place, kind, COUNT(*) AS sent, SUM(answered) AS answered FROM s GROUP BY place, kind)`),
    ask(`WITH ${boardSent(who, { sorts: false })} SELECT json_group_array(json_object(${boardRole(", 'day', r.day, 'stage', r.stage")})) AS rows FROM (SELECT s.*, ${BOARD_STAGE} AS stage FROM s ORDER BY day DESC, made DESC, role_id LIMIT ${BOARD_NEWEST}) r ${BOARD_NAMED}`),
    // The newest words of employers: messages on an application, those of the older mailbox reader, and emails that a person has to sort.
    ask(`SELECT r.*, COALESCE(${CUSTOMER_NAME}, c.email) AS name FROM (SELECT * FROM (
        SELECT m.candidate_id AS customer, m.id AS role, m.company, m.role AS title, u.category, u.subject, u.received_at AS at, NULL AS mail FROM (${newestUpdates}) u JOIN applications a ON a.id = u.application_id JOIN matches m ON m.id = a.match_id
        UNION ALL SELECT m.candidate_id, m.id, m.company, m.role, e.category, e.subject, e.received_at, NULL FROM job_mail_events e JOIN matches m ON m.id = e.work_id WHERE ${who.is('m.candidate_id')}
        UNION ALL SELECT e.candidate_id, m.id, m.company, m.role, 'review', e.subject, e.received_at, e.id FROM employer_mails e LEFT JOIN applications a ON a.id = e.application_id LEFT JOIN matches m ON m.id = a.match_id WHERE e.state = 'ask' AND e.shelf IS NULL AND ${who.is('e.candidate_id')}
      ) x WHERE ${who.is('x.customer')} ORDER BY x.at DESC LIMIT ${BOARD_NEWEST}) r ${BOARD_NAMED} ORDER BY r.at DESC`),
    // Follow-up days that have come (the same rule as "Follow-up due" of the Pipeline), and open tasks about a customer.
    ask(`SELECT r.*, COALESCE(${CUSTOMER_NAME}, c.email) AS name FROM (SELECT 'follow' AS kind, a.id, m.candidate_id AS customer, m.id AS role, m.company AS what, m.role AS title, a.follow_up_on AS day FROM applications a JOIN matches m ON m.id = a.match_id
          WHERE a.follow_up_on <= :1 AND a.status IN ('submitted', 'interview') AND ${who.is('m.candidate_id')}
        UNION ALL SELECT 'task', t.id, k.id, NULL, t.title, NULL, t.due_on FROM staff_tasks t JOIN candidates k ON k.id = COALESCE(t.candidate_id, (SELECT z.id FROM candidates z WHERE z.email = t.contact_email COLLATE NOCASE LIMIT 1))
          WHERE t.status <> 'done' AND t.shelf IS NULL AND ${who.is('k.id')}) r ${BOARD_NAMED} ORDER BY r.day IS NULL, r.day, r.kind, r.id LIMIT 200`, today),
    // The goal, the hours and the last run of every customer somebody works for.
    ask(`SELECT c.id, sp.weekly_goal AS goal, COALESCE(p.daily_cap, ${AUTOPILOT_DEFAULT_CAP}) AS cap, p.running, p.paused_until AS pausedUntil, e.settings_json AS settings, ${who.one ? "CASE WHEN json_valid(v.profile_json) THEN json_extract(v.profile_json, '$.locations') END" : 'NULL'} AS places,
        EXISTS (SELECT 1 FROM customer_services y WHERE y.candidate_id = c.id AND y.removed_at IS NULL AND y.expires_on >= :1) AS live,
        (SELECT r.finished_at FROM applydesk_runs r WHERE r.candidate_id = c.id ORDER BY r.finished_at DESC LIMIT 1) AS lastRun,
        ${who.one ? `(SELECT json_object('step', r.step, 'done', r.done, 'total', r.total, 'computer', COALESCE(k.label, r.agent)) FROM engine_runs r LEFT JOIN agent_keys k ON k.name = r.agent WHERE r.candidate_id = c.id AND r.state = 'working')` : 'NULL'} AS work,
        ${who.one ? "(SELECT COUNT(*) FROM applydesk_queue q WHERE q.candidate_id = c.id AND q.state = 'ready-to-decide')" : 'NULL'} AS ready, ${who.one ? "(SELECT COUNT(*) FROM applydesk_queue q WHERE q.candidate_id = c.id AND q.state = 'needs-person')" : 'NULL'} AS needs,
        c.id IN (SELECT candidate_id FROM engine_runs WHERE state = 'working') AS working, c.id IN (SELECT candidate_id FROM engine_orders WHERE kind = 'run' AND state IN ('waiting', 'taken') AND expires_at > :2) AS asked,
        EXISTS (SELECT 1 FROM customer_facts f WHERE f.candidate_id = c.id AND f.confirmed_text IS NULL AND f.draft_text IS NOT NULL) AS facts,
        ${who.one ? `(SELECT o.message FROM engine_orders o WHERE o.candidate_id = c.id AND o.kind = 'run' AND o.state IN ('failed', 'expired') AND o.done_at > :3 AND NOT EXISTS (SELECT 1 FROM engine_orders n WHERE n.candidate_id = o.candidate_id AND n.kind = 'run' AND n.id > o.id)
          AND NOT EXISTS (SELECT 1 FROM applydesk_runs r WHERE r.candidate_id = o.candidate_id AND r.finished_at > o.done_at))` : 'NULL'} AS missed
      FROM candidates c LEFT JOIN candidate_search_preferences sp ON sp.candidate_id = c.id LEFT JOIN applydesk_autopilot p ON p.candidate_id = c.id LEFT JOIN engine_settings e ON e.candidate_id = c.id
        LEFT JOIN application_permissions v ON v.candidate_id = c.id
      WHERE ${who.is('c.id')}${who.one ? '' : ' AND c.id IN (SELECT candidate_id FROM applydesk_autopilot UNION SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= :1)'}`, today, at, ...(who.one ? [engineLater(at, -1440)] : [])),
    engineSharedRow(db),
    all(stmt(db, "SELECT last_seen_at AS seen, next_run_at AS next FROM agent_keys WHERE scope = 'all' AND revoked_at IS NULL")),
    interviewRoles(db, { customer: customer || null }),
  ]);
  const read = (name) => jsonOr(sums[name], []), rows = read('customers'), add = (list, key) => list.reduce((all, row) => all + row[key], 0);
  const totals = Object.fromEntries(['sent', 'month', 'today', 'week', 'waiting', 'interview', 'interviews', 'offers'].map((key) => [key, add(rows, key)]));
  totals.oldest = rows.map((row) => row.oldest).filter(Boolean).sort()[0] || null;
  const offerFrom = rows.map((row) => row.offer).filter(Boolean).sort().at(-1)?.split('\n').slice(1).join(' ') || null; // the day it came, a new line, the company
  const counted = new Map(rows.map((row) => [row.id, row])), forAll = engineShared(shared?.value);
  // Control calls a tool on when it was heard of in the last 5 minutes or said when it looks again (dist/staff-control.js).
  const looks = tools.map((tool) => tool.next).filter((next) => next > at).sort(), clock = boardClock(at), toolOn = looks.length > 0 || tools.some((tool) => Date.parse(at) - Date.parse(tool.seen || 0) < 5 * 60000);
  const customers = people.map((row) => {
    const goal = row.live ? row.goal || 0 : 0, { sent = 0, today: sentToday = 0, week: sentWeek = 0, waiting = 0, interview = 0, offers = 0 } = counted.get(row.id) || {}, own = engineParse(row.settings);
    counted.delete(row.id);
    return { id: row.id, sent, today: sentToday, week: sentWeek, waiting, interview, offers, goal, ...boardDayGoal(row, goal, forAll, own), lastRun: row.lastRun, pausedUntil: row.pausedUntil,
      nextRun: row.running ? boardNextRun(row, engineMerge(forAll, own), looks[0], clock) : null, ...(who.one ? { places: row.places || '', work: jsonOr(row.work, null), ready: row.ready, needs: row.needs, missed: row.missed || null } : {}) };
  });
  // Somebody without a service or a switch who applied before.
  const others = [...counted].map(([id, { sent, today: sentToday, week: sentWeek, waiting, interview, offers }]) => ({ id, sent, today: sentToday, week: sentWeek, waiting, interview, offers, goal: 0, goalDay: 0, goalOwn: null, goalAuto: 0, lastRun: null, pausedUntil: null, nextRun: null }));
  const known = new Set([...customers, ...others].map((row) => row.id));
  const ahead = interviews.filter(({ candidateId, interview }) => known.has(candidateId) && (!interview || interviewAhead(interview, at)))
    .map(({ matchId, candidateId, customer: name, company, role, interview }) => ({ kind: 'interview', customer: candidateId, name, role: matchId, what: company, title: role, day: interview ? todayInDublin(Date.parse(interview.start)) : null, start: interview?.start || null, timeZone: interview?.timeZone || null }));
  const order = { interview: 0, follow: 1, task: 2 };
  // By day; what has no day comes last, and an interview without one before a task without one.
  const reminders = [...ahead, ...due].sort((a, b) => (a.day || '9999').localeCompare(b.day || '9999') || order[a.kind] - order[b.kind] || String(a.start).localeCompare(String(b.start)));
  const sorts = jsonOr(sorted.rows, []), sortedBy = (key) => [...Map.groupBy(sorts, (row) => row[key])].map(([id, list]) => ({ id, sent: add(list, 'sent'), answered: add(list, 'answered') }));
  const fill = (ids, names, rows) => ids.map((id) => ({ id, name: names[id], ...(rows.find((row) => row.id === id) || { sent: 0, answered: 0 }) })).filter((row) => row.sent).sort((a, b) => (a.id === 'other') - (b.id === 'other') || b.sent - a.sent);
  const every = [...customers, ...others], sentOn = read('days'), dayOf = new Map(sentOn.map((row) => [row.day, row.sent]));
  return json({ today, month: today.slice(0, 7), weekStart: week.startDay, totals: { ...totals, offerFrom, waitingDays: totals.oldest ? accessDayCount(totals.oldest, today) : null }, goal: { week: add(customers, 'goal'), day: add(customers, 'goalDay') }, dayGoals: ENGINE_DAY_GOALS,
    days: Array.from({ length: BOARD_DAYS }, (_, index) => { const day = accessAddDays(days, index); return { day, sent: dayOf.get(day) || 0 }; }),
    weeks: Array.from({ length: BOARD_WEEKS }, (_, index) => { const from = accessAddDays(weeks, 7 * index), to = accessAddDays(from, 6), inside = sentOn.filter(({ day }) => day >= from && day <= to); return { from, to, sent: add(inside, 'sent'), answered: add(inside, 'answered') }; }),
    places: fill(Object.keys(BOARD_PLACES), BOARD_PLACES, sortedBy('place')), kinds: fill(Object.keys(BOARD_KIND_NAMES), BOARD_KIND_NAMES, sortedBy('kind')), tool: { on: toolOn, known: tools.length > 0 },
    reminders: reminders.slice(0, BOARD_REMINDERS), remindersTotal: reminders.length, newest: jsonOr(last.rows, []),
    replies: replies.map(({ category, ...row }) => ({ ...row, kind: BOARD_SAID[category] || 'update' })), customers: every });
}

// GET /api/staff/board?list=…: the applications one number for everybody counts, the newest first.
async function boardList(env, asked) {
  const list = asked.get('list'), lead = field(asked.get('lead'), 'Lead', 254);
  if (!Object.hasOwn(BOARD_LISTS, list)) fail(422, 'Choose a list: ' + Object.keys(BOARD_LISTS).join(', ') + '.');
  const [from, to] = ['from', 'to'].map((name) => crmDay(asked.get(name) || '', 'day') || '');
  const place = asked.get('place') || '', kind = asked.get('kind') || '', customer = field(asked.get('customer'), 'Customer', 200);
  if (place && !Object.hasOwn(BOARD_PLACES, place) || kind && !Object.hasOwn(BOARD_KIND_NAMES, kind)) fail(422, 'Choose a place or a kind of job from the dashboard.');
  const who = boardWho(customer, customer ? null : await teamAccounts(env), lead), values = [...who.values], bound = (value) => '?' + values.push(value);
  const where = [BOARD_LISTS[list], from && `day >= ${bound(from)}`, to && `day <= ${bound(to)}`, place && `place = ${bound(place)}`, kind && `kind = ${bound(kind)}`, asked.get('answered') === '1' && 'answered'].filter(Boolean).join(' AND ');
  const rows = await all(stmt(env.DB, `WITH ${boardSent(who)} SELECT r.customer, COALESCE(${CUSTOMER_NAME}, c.email) AS name, r.role_id AS role, r.company, r.role AS title, r.day, r.stage, r.total
    FROM (SELECT s.*, ${BOARD_STAGE} AS stage, COUNT(*) OVER () AS total FROM s WHERE ${where} ORDER BY day DESC, made DESC, role_id LIMIT ${BOARD_LIST}) r ${BOARD_NAMED} ORDER BY r.day DESC, r.made DESC, r.role_id`, ...values));
  return json({ total: rows[0]?.total || 0, roles: rows.map(({ total, ...row }) => row) });
}

async function customerBoardRoute(request, env, url) {
  if (url.pathname !== '/api/staff/board') return null;
  if (request.method !== 'GET') fail(405, 'Use GET to read the dashboard.');
  if (url.searchParams.get('list')) return boardList(env, url.searchParams);
  const customer = field(url.searchParams.get('customer'), 'Customer', 200);
  if (customer && !await candidateExists(env.DB, customer)) fail(404, 'This customer was not found.');
  return boardAnswer(env, customer, field(url.searchParams.get('lead'), 'Lead', 254));
}
