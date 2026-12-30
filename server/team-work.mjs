// Who does what (migration 0049, docs/OPERATIONS.md: Team work). Each customer has one lead. A piece of work may have a person of its own;
// without one it is the lead's, and without a lead it is on the shared list. This is worked out each time a screen asks and never copied, so
// new work is with the right person at once and all screens give the same answer. No customer ever sees a name from here.
//   GET /api/staff/work          my work. ?person=shared the shared list, ?person=<email> a colleague's (owners and admins),
//                                ?customers=a,b only these customers again (up to 20), ?kinds=website,call,chat,task only these kinds again
//   GET /api/staff/work/team     what everybody has, and what nobody has (owners and admins)
//   GET /api/staff/work/board    the same work in four columns: ?person= me (everybody may), all, none or an email, ?by=me what I gave to others,
//                                ?kind= one or several kinds, ?done= today, 7 or 30 days of what is finished
//   GET /api/staff/work/history  what happened with one piece: ?kind=&id=. That of a role is its own timeline (role-timeline.mjs)
//   POST /api/staff/work/assign  give items to somebody, give them back, set a due day, undo
//   POST /api/staff/work/status  another status for one or several tasks, undo
//   POST /api/staff/work/leads   who is the lead of these customers (owners and admins)
//   POST /api/staff/work/share   share roles or customers out: first a preview, then the same choice with its plan (owners and admins)
//   GET, PATCH /api/staff/work/people/<email>   days away, who covers, roles a day, morning email: the own ones, an owner everybody's
//   GET, PATCH /api/staff/work/settings         the values for everybody (an owner changes them)
// A person with the role "bookings" gets website messages, WhatsApp chats and their own tasks, and nothing about a role, a customer or a lead. One with
// "applications" gets roles to apply for and their own tasks, and no lead by name. Somebody has to decide on a role first: until then a role that was given
// to a person with "applications" is still with its lead, or on the shared list (workOwn).

// The emails about work: each person gets one in the morning (workMorning). A role that needs a person is told to who has it (workNeedsDigest).
// The reminder counts only what nobody has (applydeskTeamReminder). A chat or a task given to somebody sends an email only when that is on in
// Settings, and an application with a follow-up day gets no task: it stands in My work.

// ---------- What the founders set for everybody ----------
// crm_settings, key 'work'. roleDays and messageDays: working days until a role or a message is due. daysOff: 0 is Sunday. roleLimit: roles a
// day for each person, 0 for no limit. mail and mailHour: the morning email. needsMail: an email when a role needs a person now.
const WORK_DEFAULTS = { roleDays: 1, messageDays: 1, daysOff: [0, 6], roleLimit: 0, mail: true, mailHour: 8, needsMail: true };
const WORK_CHOICES = {
  roleDays: (value) => [0, 1, 2, 3].includes(value), messageDays: (value) => [0, 1, 2].includes(value),
  daysOff: (value) => Array.isArray(value) && value.length < 7 && new Set(value).size === value.length && value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  roleLimit: (value) => value === 0 || (Number.isInteger(value) && value >= 5 && value <= 30),
  mail: (value) => typeof value === 'boolean', mailHour: (value) => [8, 9, 10].includes(value), needsMail: (value) => typeof value === 'boolean',
};
function workSettingsOf(text) {
  let saved = {};
  try { saved = JSON.parse(text || '{}') || {}; } catch { saved = {}; }
  return Object.fromEntries(Object.entries(WORK_DEFAULTS).map(([key, usual]) => [key, WORK_CHOICES[key](saved[key]) ? saved[key] : usual]));
}

// ---------- Days ----------
// A working day is not one of the days off for everybody and not an Irish public holiday.
const workDay = (day, off) => !off.includes(new Date(day + 'T12:00:00Z').getUTCDay()) && !irishPublicHolidays(Number(day.slice(0, 4))).has(day);
// The day something is due that came on `day`: so many working days later. Zero days: the same day, or the next working day.
function workDue(day, days, off) {
  let due = day;
  for (let left = days; left > 0 || !workDay(due, off);) {
    due = crmNextDay(due);
    if (left > 0 && workDay(due, off)) left -= 1;
  }
  return due;
}
// What came before `late` was due before today, and what came before `soon` is due today or earlier: two midnights in Dublin, so the
// database can compare them with the time something came.
function workDays(today, days, off) {
  let late = today, soon = crmNextDay(today);
  while (workDue(crmNextDay(late, -1), days, off) >= today) late = crmNextDay(late, -1);
  while (workDue(crmNextDay(soon, -1), days, off) > today) soon = crmNextDay(soon, -1);
  return { late: dublinToUtc(late, 0, 0).toISOString(), soon: dublinToUtc(soon, 0, 0).toISOString() };
}

// ---------- Who has an item ----------
// What a person's role must allow to hold a kind of work of their own. A lead can always open customers ('ops').
const WORK_GROUPS = { role: 'apply', support: 'ops', call: 'ops', 'follow-up': 'ops', draft: 'ops', service: 'ops', website: 'desk', chat: 'desk', task: 'task' };
const WORK_NEED = { ops: 'ops', apply: 'apply', desk: 'bookings', task: 'tasks' };
const WORK_RIGHTS = ['ops', 'apply', 'bookings']; // what open work asks of a person, beside their own tasks

// The team today: { today, settings, assignMail, people: email -> { email, role, away, limit, mail }, does: group -> email -> who does
// that person's work today }. Somebody who is away is covered by one person, or by nobody when that one can not act either.
function workTeamOf(team, rows, saved, today = todayInDublin()) {
  const settings = workSettingsOf(saved.get('work')), own = new Map(rows.map((row) => [row.email, row]));
  const people = new Map(team.map(({ email, role }) => {
    const row = own.get(email), away = row?.away_from && row.away_from <= today && today <= row.away_until;
    return [email, { email, role, away: away ? { from: row.away_from, until: row.away_until, cover: row.cover_email } : null,
      next: row?.away_from && row.away_from > today ? { from: row.away_from, until: row.away_until, cover: row.cover_email } : null,
      limit: (row?.daily_limit ?? settings.roleLimit) || null, mail: row?.daily_mail === null || row?.daily_mail === undefined ? settings.mail : row.daily_mail === 1 }];
  }));
  const does = Object.fromEntries(Object.entries(WORK_NEED).map(([group, need]) => [group, new Map([...people.values()].map(({ email, role, away }) => {
    if (!roleCan(role).includes(need)) return [email, null];
    if (!away) return [email, email];
    const cover = people.get(away.cover);
    // A task may be read by its own person and by those who see every task, so only one of them can cover it. The roles of an owner or an admin
    // are also those that wait for a decision, so nobody who only applies covers them.
    return [email, cover && !cover.away && roleCan(cover.role).includes(group === 'task' ? 'tasks-all' : group === 'apply' && roleCan(role).includes('ops') ? 'ops' : need) ? cover.email : null];
  }))]));
  // The screens name who covers: only somebody who really does this work today, not a colleague who is away as well or who left.
  for (const { email, role, away } of people.values()) if (away) away.cover = does[['ops', 'apply', 'desk'].find((group) => roleCan(role).includes(WORK_NEED[group]))].get(email) ?? null;
  const appliers = new Set([...people.values()].filter(({ role }) => applyOnly(roleCan(role))).map(({ email }) => email));
  return { today, settings, people, rows: own, does, appliers, assignMail: crmSettingOf('tasks', saved.get('tasks') ?? null).assignMail };
}
// The one place that says who has an item: its own person or who covers for them, else the lead of its customer or who covers for the lead,
// else nobody, which is the shared list. The queries below follow the same rule (workBelongs).
const workPerson = (own, lead, kind, team, step = '') => (own && !(step === 'ready-to-decide' && team.appliers.has(own)) && team.does[WORK_GROUPS[kind]].get(own)) || (lead && team.does.ops.get(lead)) || null;
const workName = (email) => { const name = email.split(/[@.+_-]/)[0]; return name.charAt(0).toUpperCase() + name.slice(1); };
// Why an item is on the shared list.
function workNobody(own, lead, team) {
  const about = own || lead, person = team.people.get(about);
  return !about ? 'No lead' : !person ? workName(about) + ' left the team' : person.away ? workName(about) + ' is away' : workName(about) + ' may not open this';
}

// Everything an answer needs to know first, in one call: the team, what each set, the settings, and with `customers` who may be worked for
// (true: everybody, or a list of ids).
async function workTeam(env, customers = null) {
  const reads = gatherReads(env.DB);
  const [team, rows, saved, may] = await Promise.all([crmTeam({ ...env, DB: reads }), all(stmt(reads, 'SELECT * FROM staff_people')),
    all(stmt(reads, "SELECT key, value FROM crm_settings WHERE key IN ('work', 'tasks')")), customers ? applydeskEligibleFor(reads, customers === true ? null : customers) : null]);
  return { ...workTeamOf(team, rows, new Map(saved.map((row) => [row.key, row.value]))), may };
}

// ---------- The questions ----------
// Values stand in the text as :name, so one text serves many questions. D1 wants them numbered.
function workQuery(sql, values) {
  const used = [];
  return [sql.replace(/:([a-z]\w*)/gi, (_, name) => '?' + (used.includes(name) ? used.indexOf(name) + 1 : used.push(name))), ...used.map((name) => values[name])];
}
const workIn = (name) => `IN (SELECT value FROM json_each(:${name}))`;
// An item is a person's when its own person is one whose work they do, or when nobody does the own person's work and they do the lead's. The
// lists: whose work this person does (mine_), and whose work anybody does (does_).
const workBelongs = (own, group) => `(${own} ${workIn('mine_' + group)} OR ((${own} IS NULL OR ${own} NOT ${workIn('does_' + group)}) AND c.lead_email ${workIn('mine_ops')}))`;
const workShared = (own, group) => `((${own} IS NULL OR ${own} NOT ${workIn('does_' + group)}) AND (c.lead_email IS NULL OR c.lead_email NOT ${workIn('does_ops')}))`;
const WORK_OPEN = "('ready-to-decide', 'ready-to-apply', 'needs-person')";
// The team's own name for a customer; the longer way round is asked only when the profile has none.
const workCustomer = () => `c.id AS customer, CASE WHEN c.id IS NOT NULL THEN COALESCE(NULLIF(trim(p.name), ''), (SELECT ${CUSTOMER_NAME} FROM (SELECT 1) ${customerNameJoins('c.id')}), 'A customer') END AS name, c.lead_email AS lead`;
const workNotLeaving = (id) => `NOT EXISTS (SELECT 1 FROM service_deletion_requests x WHERE x.candidate_id = ${id})`;
// The own person of a role as far as it counts today: nobody who only applies has a role that is not decided. In SQL for the questions here (workValues).
const workOwn = "CASE WHEN q.state = 'ready-to-decide' AND q.assignee_email " + workIn('appliers') + ' THEN NULL ELSE q.assignee_email END';
const WORK_OVER = "(m.decision = 'declined' OR m.withdrawn_at IS NOT NULL OR m.closed_at IS NOT NULL)";
const workHot = (since) => `(${since} < :message_soon) + (${since} < :message_late)`;

// Each kind of work: who its own person is, which rows are open, and how it is told. hot: 2 late, 1 today, 0 later. The plus signs and the
// CROSS JOINs keep SQLite from reading all old rows. of: its column with the customer, where that is not c.id. most: how many are sent; the counts are of all.
const WORK_KINDS = {
  role: { own: 'q.assignee_email', person: workOwn, most: 300, order: "stopped, hot DESC, step <> 'needs-person', COALESCE(due, since)",
    what: () => `q.match_id AS id, m.role || ' at ' || m.company AS title, q.state AS step, q.reason, q.due_on AS due, q.state_at AS since,
      CASE WHEN q.state = 'needs-person' AND q.reason = 'unreadable' THEN (SELECT NULLIF(COUNT(*), 0) FROM form_questions f WHERE f.match_id = q.match_id AND f.answered_at IS NULL) END AS questions,
      CASE WHEN q.taken_at > :cut THEN q.taken_by END AS taken, q.taken_at AS takenAt,
      CASE WHEN q.due_on IS NOT NULL THEN (q.due_on <= :today) + (q.due_on < :today) ELSE (q.state_at < :role_soon) + (q.state_at < :role_late) END AS hot,
      ${WORK_OVER} OR q.candidate_id NOT ${workIn('may')} AS stopped`,
    from: (rows) => `${rows ? `(${rows}) r CROSS JOIN applydesk_queue q ON q.match_id = r.match_id` : 'applydesk_queue q'} CROSS JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id`,
    where: `q.state IN ${WORK_OPEN} AND ${workNotLeaving('q.candidate_id')}` },
  support: { own: 's.assignee_email', of: 's.candidate_id', most: 100, what: () => `s.id, substr(s.message, 1, 140) AS title, s.created_at AS since, ${workHot('s.created_at')} AS hot`,
    from: () => 'support_messages s JOIN candidates c ON c.id = s.candidate_id', where: 's.replied_at IS NULL AND s.reply IS NULL AND s.shelf IS NULL' },
  website: { own: 'e.assignee_email', most: 100, what: () => `e.id, substr(e.message, 1, 140) AS title, e.customer_name AS who, e.created_at AS since, ${workHot('e.created_at')} AS hot`,
    from: () => 'public_enquiries e LEFT JOIN candidates c ON c.email = e.reply_email COLLATE NOCASE', where: "e.workflow_status = 'new' AND +e.spam_status <> 'spam' AND e.shelf IS NULL" },
  // The first condition is that of the index, the second says which ones. A call whose outcome nobody saved is late an hour after it began.
  call: { own: 'k.assignee_email', of: 'k.candidate_id', most: 50, what: () => 'k.id, k.kind AS step, k.name AS who, k.starts_at AS since, k.meet_url AS link, CASE WHEN k.starts_at < :call_late THEN 2 ELSE k.starts_at < :day_end END AS hot',
    from: () => 'intro_calls k LEFT JOIN candidates c ON c.id = k.candidate_id', where: "k.status IN ('booked', 'done') AND k.status = 'booked' AND k.starts_at >= :call_from AND k.starts_at < :call_until AND k.shelf IS NULL" },
  chat: { own: 'w.assigned_to', most: 50, what: () => 'w.id, w.handoff_reason AS title, w.name AS who, w.state AS step, w.last_in_at AS since, w.version, 1 AS hot',
    from: () => 'wa_chats w LEFT JOIN (SELECT NULL AS id, NULL AS lead_email) c', where: "w.state IN ('waiting', 'human') AND w.shelf IS NULL" },
  // Left out: a task the software made for a role that needs a person (the role stands for it), or to follow up an application that has a
  // follow-up day and is not over (the follow-up stands for it).
  task: { own: 't.assignee_email', of: 't.candidate_id', most: 200, what: () => `t.id, t.title, t.status AS step, t.priority, t.due_on AS due, t.created_at AS since, t.updated_at AS version, (COALESCE(t.due_on, '9') <= :today) + (COALESCE(t.due_on, '9') < :today) AS hot`,
    from: () => 'staff_tasks t LEFT JOIN candidates c ON c.id = t.candidate_id',
    where: "t.status IN ('todo', 'doing', 'waiting') AND t.shelf IS NULL AND t.id NOT IN (SELECT task_id FROM applydesk_queue WHERE state = 'needs-person' AND task_id IS NOT NULL) AND NOT (t.created_by = 'applydesk' AND substr(t.title, 1, 10) = 'Follow up:' AND EXISTS (SELECT 1 FROM applications f WHERE f.match_id = t.match_id AND f.follow_up_on <> '' AND f.status IN ('submitted', 'interview')))" },
  // The last three have no person of their own: they are the lead's.
  'follow-up': { own: 'NULL', of: 'm.candidate_id', most: 100, what: () => "a.id, m.role || ' at ' || m.company AS title, m.id AS role, a.follow_up_on AS due, a.follow_up_on AS since, 1 + (a.follow_up_on < :today) AS hot",
    from: (rows) => (rows ? 'matches m CROSS JOIN applications a ON a.match_id = m.id' : 'applications a CROSS JOIN matches m ON m.id = a.match_id') + ' CROSS JOIN candidates c ON c.id = m.candidate_id',
    where: `a.follow_up_on <= :today AND a.follow_up_on <> '' AND +a.status IN ('submitted', 'interview') AND ${workNotLeaving('m.candidate_id')}` },
  draft: { own: 'NULL', of: 'd.candidate_id', most: 50, what: () => `d.id, d.subject AS title, d.kind AS step, d.created_at AS since, ${workHot('d.created_at')} AS hot`,
    from: () => 'mail_drafts d LEFT JOIN candidates c ON c.id = d.candidate_id', where: `d.state = 'draft' AND d.shelf IS NULL AND ${mailDraftShown} AND ${workNotLeaving('d.candidate_id')}` },
  service: { own: 'NULL', most: 50, what: () => "x.candidate_id || ':' || x.service AS id, x.service AS step, x.updated_at AS since, 0 AS hot",
    from: () => 'candidates c CROSS JOIN service_deliverables x ON x.candidate_id = c.id', where: `x.status = 'in_progress' AND ${workNotLeaving('c.id')}` },
};
const WORK_NAMES = 'LEFT JOIN candidate_profiles p ON p.candidate_id = c.id';
// Which roles, by the shortest way to them: those of the people whose work this is, those of their customers, and those this person has open.
const WORK_MY_ROLES = `SELECT match_id FROM applydesk_queue WHERE assignee_email ${workIn('mine_apply')} AND state IN ${WORK_OPEN}
  UNION SELECT o.match_id FROM candidates l CROSS JOIN applydesk_queue o ON o.candidate_id = l.id AND o.state IN ${WORK_OPEN} WHERE l.lead_email ${workIn('mine_ops')} AND (o.assignee_email IS NULL OR o.assignee_email NOT ${workIn('does_apply')} OR (o.state = 'ready-to-decide' AND o.assignee_email ${workIn('appliers')}))
  UNION SELECT match_id FROM applydesk_queue WHERE taken_by = :me AND taken_at > :cut AND state IN ${WORK_OPEN}`;
const WORK_THEIR_ROLES = `SELECT match_id FROM applydesk_queue WHERE candidate_id ${workIn('customers')} AND state IN ${WORK_OPEN}`;

// The open items of one kind that a person has (or the shared list), the most urgent first, with the counts of all beside them. A role this
// person has open now although it is somebody else's stands in the list and in no count.
// decides: false for a person who only applies, who reads no role that waits for a decision.
function workList(kind, { shared = false, customers = false, decides = true } = {}) {
  const { own, person = own, of = 'c.id', most, what, from, where, order } = WORK_KINDS[kind], group = WORK_GROUPS[kind], role = kind === 'role';
  const place = (shared ? workShared : workBelongs)(person, group), only = customers ? ` AND ${of} ${workIn('customers')}` : '';
  const rows = !role ? customers : shared ? null : customers ? WORK_THEIR_ROLES : WORK_MY_ROLES;
  const inner = `SELECT ${what()}, ${own} AS own, ${workCustomer()}, ${role && !shared ? place : '1'} AS mine FROM ${from(rows)} ${WORK_NAMES}
    WHERE ${where}${role && !shared ? customers ? ` AND (${place} OR (q.taken_by = :me AND q.taken_at > :cut))` : '' : ' AND ' + place}${only}${role && !decides ? " AND q.state <> 'ready-to-decide'" : ''}`;
  const open = role ? 'mine AND NOT stopped' : 'mine';
  return `WITH w AS MATERIALIZED (${inner}) SELECT *, SUM(${open}) OVER () AS allOpen, SUM((${open}) AND hot = 2) OVER () AS allLate, SUM((${open}) AND hot = 1) OVER () AS allSoon, ${role ? 'SUM(mine AND stopped) OVER ()' : '0'} AS allStopped
    FROM w ORDER BY ${order || 'hot DESC, since'}, id LIMIT ${most}`;
}
// The same rows, only counted, for everybody: by own person and lead, and roles by customer too. dueOn: also how many roles are due that day.
function workCounted(kind) {
  const { own, what, from, where } = WORK_KINDS[kind], role = kind === 'role';
  return `SELECT ${role ? "customer, name, CASE WHEN step = 'ready-to-decide' THEN step END AS step," : ''} own, lead, MIN(since) AS first, SUM(${role ? 'NOT stopped' : '1'}) AS open, SUM(${role ? 'NOT stopped AND ' : ''}hot = 2) AS late, SUM(${role ? 'NOT stopped AND ' : ''}hot = 1) AS soon, SUM(${role ? 'stopped' : '0'}) AS stopped
    FROM (SELECT ${what()}, ${own} AS own, ${role ? workCustomer() : 'c.lead_email AS lead'} FROM ${from(null)} ${role ? WORK_NAMES : ''} WHERE ${where}) GROUP BY ${role ? "customer, step = 'ready-to-decide', " : ''}own, lead`;
}
// How old a record can be that counts as finished since a time: the graph and the board ask the same.
const workDoneOld = (from) => new Date(Date.parse(from) - 90 * 86400000).toISOString();
// The values of all questions. me: whose list it is.
function workValues(team, me = null, customers = null) {
  const { today, settings } = team, at = Date.now(), start = dublinToUtc(today, 0, 0), before = (hours) => new Date(at - hours * 3600000).toISOString();
  const role = workDays(today, settings.roleDays, settings.daysOff), message = workDays(today, settings.messageDays, settings.daysOff);
  const lists = Object.entries(team.does).flatMap(([group, does]) => [['mine_' + group, JSON.stringify([...does].filter(([, who]) => who && who === me).map(([email]) => email))],
    ['does_' + group, JSON.stringify([...does].filter(([, who]) => who).map(([email]) => email))]]);
  return { ...Object.fromEntries(lists), appliers: JSON.stringify([...team.appliers]), me, today, cut: takeCutoff(), role_soon: role.soon, role_late: role.late, message_soon: message.soon, message_late: message.late,
    day_start: start.toISOString(), done_old: workDoneOld(start), day_end: dublinToUtc(crmNextDay(today), 0, 0).toISOString(), month_ago: before(30 * 24), call_late: before(1), call_from: before(14 * 24), call_until: before(-7 * 24),
    customers: customers && JSON.stringify(customers), may: team.may && JSON.stringify([...team.may].filter(([, may]) => may.ok).map(([id]) => id)) };
}

// ---------- My work, a colleague's, and the shared list ----------
// A row as the screens get it. For somebody who may not open customers nothing says whose customer it is about, except of a role they apply for.
// why: held is a role in this person's hands that is somebody else's or nobody's. It stands in the list and in no count.
function workItem(kind, row, team, me, full) {
  const { settings, does } = team, own = kind === 'role' && row.step === 'ready-to-decide' && team.appliers.has(row.own) ? null : row.own;
  const first = own && does[WORK_GROUPS[kind]].get(own), person = workPerson(own, row.lead, kind, team);
  const days = { role: settings.roleDays, support: settings.messageDays, website: settings.messageDays, draft: settings.messageDays }[kind];
  const came = row.since && row.since.length > 10 ? todayInDublin(Date.parse(row.since)) : row.since;
  const item = { kind, id: row.id, customer: (full || kind === 'role') && row.customer ? { id: row.customer, name: row.name } : null, title: kind === 'service' ? DELIVERABLES.get(row.step) || row.step : row.title,
    due: row.due ?? (days === undefined ? kind === 'call' ? came : null : workDue(came, days, settings.daysOff)), when: ['later', 'today', 'late'][row.hot], since: row.since, own: row.own ?? null,
    why: !me ? 'shared' : person !== me ? 'held' : first ? first === own ? 'own' : 'cover' : person === row.lead ? 'lead' : 'cover' };
  if (full) item.lead = row.lead ?? null;
  // Why nobody has it. Without the right to open customers a lead is not named.
  if (!person) item.nobody = workNobody(own, full ? row.lead : null, team);
  if (row.taken) item.held = { by: row.taken, until: new Date(Date.parse(row.takenAt) + TAKE_MS).toISOString() };
  for (const key of ['step', 'reason', 'questions', 'who', 'link', 'version', 'priority', 'role']) if (row[key] !== undefined && row[key] !== null) item[key] = row[key];
  return item;
}

// Calls that begin within the hour, then late, today, later. In each part the roles of one customer stand together, because their CV and
// accounts are open anyway; the customer with the most urgent role first: a person is needed, then the earliest day, then the longest wait.
function workOrder(items) {
  const soon = new Date(Date.now() + 3600000).toISOString(), hourAgo = new Date(Date.now() - 3600000).toISOString();
  const keyed = items.map((item) => {
    const part = item.kind === 'call' && item.since <= soon && item.since > hourAgo ? 0 : { late: 1, today: 2, later: 3 }[item.when];
    return { item, block: part + ' ' + (item.kind === 'role' ? 'customer ' + item.customer.id : item.kind + ' ' + item.id), key: [part, item.step === 'needs-person' ? 0 : 1, item.due || '9', item.since || '9', item.id].join(' ') };
  }).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const first = new Map();
  for (const { block, key } of keyed) if (!first.has(block)) first.set(block, key);
  return keyed.sort((a, b) => first.get(a.block) < first.get(b.block) ? -1 : first.get(a.block) > first.get(b.block) ? 1 : 0).map(({ item }) => item);
}

const WORK_AGAIN_KINDS = ['website', 'call', 'chat', 'task'];
async function workMine(env, user, role, asked) {
  const can = roleCan(role), full = can.includes('ops'), applies = can.includes('apply');
  const ids = [...new Set((asked.get('customers') || '').split(',').filter(Boolean))], again = [...new Set((asked.get('kinds') || '').split(',').filter(Boolean))];
  if (ids.length > 20) fail(422, 'Ask for up to 20 customers at a time.');
  if (again.some((kind) => !WORK_AGAIN_KINDS.includes(kind))) fail(422, 'Choose kinds from: ' + WORK_AGAIN_KINDS.join(', ') + '.');
  if (ids.length && again.length) fail(422, 'Ask for customers or for kinds, not for both.');
  if (ids.length && !applies) fail(403, 'Your team role does not include this.');
  const shared = asked.get('person') === 'shared', me = shared ? null : asked.get('person') ? cleanEmail(asked.get('person')) : user.email;
  if (!shared && me !== user.email && !can.includes('tasks-all')) fail(403, 'Your team role does not include this.');
  const team = await workTeam(env, ids.length ? ids : !again.length && applies);
  const person = team.people.get(me);
  if (!shared && !person) fail(404, 'This person is not on the team.');
  // The shared list holds what the reader may do, a person's list what that person may do.
  const may = roleCan(shared || me === user.email ? role : person.role);
  const kinds = Object.keys(WORK_KINDS).filter((kind) => may.includes(shared && kind === 'task' ? 'tasks-all' : WORK_NEED[WORK_GROUPS[kind]]) && (!again.length || again.includes(kind)) && !(ids.length && kind === 'chat'));
  const values = workValues(team, me, ids.length ? ids : null), { list } = readTogether(env.DB), part = ids.length || again.length;
  const [rows, done] = await Promise.all([Promise.all(kinds.map((kind) => list(...workQuery(workList(kind, { shared, customers: Boolean(ids.length), decides: may.includes('ops') }), values)))),
    shared ? [] : Promise.all(Object.entries(WORK_DONE).map(async ([kind, sql]) => [kind, (await list(...workQuery(sql, values))).find((row) => row.person === me)?.n || 0]))]);
  const counts = { late: 0, today: 0, open: 0, stopped: 0, ...(shared ? {} : { done: done.reduce((sum, [, n]) => sum + n, 0), ...(may.includes('apply') ? { sent: done.find(([kind]) => kind === 'role')[1] } : {}) }), kinds: {} };
  const items = [], more = [], waits = {};
  kinds.forEach((kind, index) => {
    const [first] = rows[index];
    if (!first) return;
    counts.late += first.allLate; counts.today += first.allSoon; counts.open += first.allOpen; counts.stopped += first.allStopped;
    if (first.allOpen) counts.kinds[kind] = first.allOpen;
    if (applies) for (const row of rows[index]) if (row.stopped && row.mine) waits[row.customer] = (waits[row.customer] || 0) + 1;
    const shown = rows[index].filter((row) => !row.stopped);
    if (shown.filter((row) => row.mine).length < first.allOpen) more.push(kind);
    items.push(...shown.map((row) => workItem(kind, row, team, me, full && may.includes('ops'))));
  });
  const answer = { today: team.today, counts, more, items: workOrder(items) };
  // How many of the roles that wait or are over belong to which customer, when all of them are in the answer: a screen that asks about one
  // customer again moves its number by the difference.
  if (applies && Object.values(waits).reduce((sum, n) => sum + n, 0) === counts.stopped) answer.waits = waits;
  if (shared || part) return json({ ...answer, person: me ?? 'shared' });
  return json({ ...answer, person: me, me: { email: me, mail: person.mail, away: person.away, next: person.next, covers: [...new Set(Object.values(team.does).flatMap((does) => [...does].filter(([email, who]) => who === me && email !== me).map(([email]) => email)))].map((email) => ({ email, until: team.people.get(email).away.until })),
    ...(may.includes('apply') ? { limit: person.limit } : {}) } });
}

// ---------- The board ----------
// To do, Doing, Waiting and Done. A task has a status of its own. Every other card stands where its record stands, so nothing is written down
// twice: a role is Doing while somebody has it open, and Waiting while it needs a person or an answer of the customer.
const WORK_BOARD_MOST = 60; // cards in one column, the most urgent first; the counts are of all
const WORK_BOARD_DAYS = { today: 0, 7: 6, 30: 29 };
const WORK_BOARD_PLACE = { role: "CASE WHEN q.taken_at > :cut THEN 'doing' WHEN q.state IN ('needs-person', 'waiting-customer') THEN 'waiting' ELSE 'todo' END", chat: "CASE w.state WHEN 'human' THEN 'doing' ELSE 'todo' END", task: 't.status', service: "'doing'" };
const WORK_GIVER = { role: 'q.given_by', support: 's.given_by', website: 'e.given_by', call: 'k.given_by', chat: 'w.given_by', task: 't.given_by' };
const workBoardRoles = () => `q.state IN (${QUEUE_OPEN.map((state) => `'${state}'`).join(', ')}) AND ${workNotLeaving('q.candidate_id')}`;
// The open pieces of one kind. who: 'all', 'none', or one person (:me). given: only what :giver gave to somebody else. decides: as in workList.
function workBoardOpen(kind, who, given, decides) {
  const { own, person = own, what, from, where } = WORK_KINDS[kind], group = WORK_GROUPS[kind], role = kind === 'role', giver = WORK_GIVER[kind];
  const has = who === 'all' ? '1' : who === 'none' ? workShared(person, group) : role ? `(${workBelongs(person, group)} OR (q.taken_by = :me AND q.taken_at > :cut))` : workBelongs(person, group);
  // What waits for the customer is late only when somebody gave it a day.
  const hot = role ? "CASE WHEN step = 'waiting-customer' AND due IS NULL THEN 0 ELSE hot END" : 'hot', dated = ['role', 'task', 'follow-up'].includes(kind);
  return `WITH w AS MATERIALIZED (SELECT ${what()}, ${own} AS own, c.id AS customer, c.lead_email AS lead, ${giver || 'NULL'} AS given, ${WORK_BOARD_PLACE[kind] || "'todo'"} AS place${kind === 'follow-up' ? ', a.status AS step, a.updated_at AS version' : ''}
      FROM ${from(null)} WHERE ${role ? workBoardRoles() : where} AND ${has}${role && !decides ? " AND q.state <> 'ready-to-decide'" : ''}${given ? ` AND ${giver} = :giver AND COALESCE(${own}, c.lead_email, '') <> :giver` : ''}),
    r AS (SELECT *, ${hot} AS heat, ${role ? "CASE WHEN stopped THEN 'stopped' ELSE place END" : 'place'} AS col FROM w),
    n AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY col ORDER BY heat DESC, ${dated ? 'COALESCE(due, since)' : 'since'}, id) AS nth, COUNT(*) OVER (PARTITION BY col) AS n, SUM(heat = 2) OVER (PARTITION BY col) AS late FROM r)
    SELECT n.*, ${workCustomer().replace(/^c\.id AS customer, /, '').replace(/, c\.lead_email AS lead$/, '')} FROM n LEFT JOIN candidates c ON c.id = n.customer ${WORK_NAMES} WHERE nth <= CASE col WHEN 'stopped' THEN 1 ELSE ${WORK_BOARD_MOST} END ORDER BY nth`;
}
// What was finished since :done_from, by whom and when. Work the software finished has nobody. :done_old: such a record can not be older.
const WORK_BOARD_DONE = {
  role: "SELECT m.id, m.role || ' at ' || m.company AS title, NULL AS who, a.created_at AS at, a.recorded_by AS doer, m.candidate_id AS customer, q.given_by AS given, NULL AS role FROM applications a CROSS JOIN matches m ON m.id = a.match_id LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE a.created_at >= :done_from AND a.recorded_by IS NOT NULL",
  support: "SELECT s.id, substr(s.message, 1, 140) AS title, NULL AS who, MAX(r.created_at) AS at, r.actor_email AS doer, s.candidate_id AS customer, s.given_by AS given, NULL AS role FROM support_replies r CROSS JOIN support_messages s ON s.id = r.message_id WHERE r.created_at >= :done_from AND r.actor_email IS NOT NULL AND s.shelf IS NOT 'deleted' GROUP BY s.id",
  website: "SELECT e.id, substr(e.message, 1, 140) AS title, e.customer_name AS who, e.replied_at AS at, e.replied_by AS doer, NULL AS customer, e.given_by AS given, NULL AS role FROM public_enquiries e WHERE e.created_at >= :done_old AND e.replied_at >= :done_from AND +e.workflow_status = 'replied' AND e.shelf IS NOT 'deleted'",
  call: "SELECT k.id, NULL AS title, k.name AS who, k.done_at AS at, k.done_by AS doer, k.candidate_id AS customer, k.given_by AS given, NULL AS role FROM intro_calls k WHERE k.done_at >= :done_from AND +k.status IN ('done', 'no_show') AND k.shelf IS NOT 'deleted'",
  task: "SELECT t.id, t.title, NULL AS who, t.done_at AS at, t.done_by AS doer, t.candidate_id AS customer, t.given_by AS given, NULL AS role, t.updated_at AS version, t.due_on AS due, t.assignee_email AS own FROM staff_tasks t WHERE t.done_at >= :done_from AND +t.status = 'done' AND t.shelf IS NOT 'deleted'",
  'follow-up': "SELECT a.id, m.role || ' at ' || m.company AS title, NULL AS who, a.followed_up_at AS at, a.followed_up_by AS doer, m.candidate_id AS customer, NULL AS given, m.id AS role FROM applications a CROSS JOIN matches m ON m.id = a.match_id WHERE a.followed_up_at >= :done_from",
  draft: "SELECT d.id, d.subject AS title, NULL AS who, d.sent_at AS at, d.decided_by AS doer, d.candidate_id AS customer, NULL AS given, NULL AS role FROM mail_drafts d WHERE d.state = 'sent' AND d.created_at >= :done_old AND d.sent_at >= :done_from AND d.shelf IS NOT 'deleted'",
  service: "SELECT x.candidate_id || ':' || x.service AS id, x.service AS title, NULL AS who, x.updated_at AS at, x.updated_by AS doer, x.candidate_id AS customer, NULL AS given, NULL AS role FROM service_deliverables x WHERE x.status = 'delivered' AND x.updated_at >= :done_from",
};
// What each person finished today: the same pieces as the column Done of the board, so a number opens exactly what it counts. A task counts for
// who ticked it, not for who had it.
const WORK_DONE = Object.fromEntries(Object.entries(WORK_BOARD_DONE).map(([kind, sql]) => [kind, `SELECT w.doer AS person, COUNT(*) AS n
  FROM (${sql.replaceAll(':done_from', ':day_start')}) w WHERE w.doer IS NOT NULL AND (w.customer IS NULL OR ${workNotLeaving('w.customer')}) GROUP BY +w.doer`]));
const workBoardDone = (kind, who, given) => `WITH w AS (${WORK_BOARD_DONE[kind]}) SELECT w.*, ${workCustomer().replace(/^c\.id AS customer, /, '')}, COUNT(*) OVER () AS n FROM w LEFT JOIN candidates c ON c.id = w.customer ${WORK_NAMES}
  WHERE ${who === 'all' ? '1' : 'w.doer = :me'}${given ? " AND w.given = :giver AND COALESCE(w.doer, '') <> :giver" : ''} AND (w.customer IS NULL OR ${workNotLeaving('w.customer')}) ORDER BY w.at DESC, w.id LIMIT ${WORK_BOARD_MOST}`;

async function workBoard(env, user, role, asked) {
  const can = roleCan(role), full = can.includes('ops'), total = can.includes('tasks-all');
  const person = asked.get('person') || 'me', given = asked.get('by') === 'me', kind = [...new Set((asked.get('kind') || '').split(',').filter(Boolean))], since = asked.get('done') || 'today';
  if (!['', 'me'].includes(asked.get('by') || '')) fail(422, 'Given by anyone or by me.');
  if (kind.some((one) => !Object.hasOwn(WORK_KINDS, one))) fail(422, 'Choose kinds from: ' + Object.keys(WORK_KINDS).join(', ') + '.');
  if (!Object.hasOwn(WORK_BOARD_DAYS, since)) fail(422, 'Choose today, 7 or 30 days.');
  const whom = person === 'me' ? user.email : ['all', 'none'].includes(person) ? person : cleanEmail(person);
  if (!total && (whom !== user.email || given)) fail(403, 'Your team role does not include this.');
  const team = await workTeam(env, can.includes('apply') || null);
  if (!['all', 'none'].includes(whom) && !team.people.has(whom)) fail(404, 'This person is not on the team.');
  const kinds = Object.keys(WORK_KINDS).filter((one) => can.includes(WORK_NEED[WORK_GROUPS[one]])), wanted = kinds.filter((one) => !kind.length || kind.includes(one));
  const from = dublinToUtc(crmNextDay(team.today, -WORK_BOARD_DAYS[since]), 0, 0).toISOString();
  const values = { ...workValues(team, ['all', 'none'].includes(whom) ? null : whom), giver: user.email, done_from: from, done_old: workDoneOld(from) };
  const { list } = readTogether(env.DB), ask = (sql) => list(...workQuery(sql, values));
  const [open, done] = await Promise.all([Promise.all(wanted.filter((one) => !given || WORK_GIVER[one]).map(async (one) => [one, await ask(workBoardOpen(one, whom, given, full))])),
    whom === 'none' ? [] : Promise.all(wanted.filter((one) => WORK_BOARD_DONE[one] && (!given || WORK_GIVER[one])).map(async (one) => [one, await ask(workBoardDone(one, whom, given))]))]);
  const columns = Object.fromEntries(['todo', 'doing', 'waiting', 'done'].map((name) => [name, { kinds: {}, items: [] }])); // kinds: how many of each, and how many of those are late
  let stopped = 0;
  for (const [one, rows] of open) for (const row of rows) {
    if (row.col === 'stopped') { stopped = row.n; continue; }
    const column = columns[row.col], { why: _, ...item } = workItem(one, { ...row, hot: row.heat }, team, null, full);
    if (row.nth === 1) column.kinds[one] = [row.n, row.late];
    item.person = workPerson(row.own, row.lead, one, team, row.step);
    if (row.step === 'waiting-customer' && !row.due) item.due = null;
    if (row.given) item.given = row.given;
    column.items.push(item);
  }
  for (const [one, rows] of done) for (const row of rows) {
    columns.done.kinds[one] = [row.n, 0];
    columns.done.items.push({ kind: one, id: row.id, customer: full && row.customer ? { id: row.customer, name: row.name } : null, title: one === 'service' ? DELIVERABLES.get(row.title) || row.title : row.title, at: row.at, doneBy: row.doer || null,
      ...Object.fromEntries(['given', 'who', 'role', 'version', 'due', 'own'].filter((key) => row[key]).map((key) => [key, row[key]])) });
  }
  const hot = { late: 0, today: 1, later: 2 }, order = (item) => [hot[item.when], item.due || (item.kind === 'task' ? '9' : item.since) || '9', item.since || '9', item.id].join(' ');
  for (const name of ['todo', 'doing', 'waiting']) columns[name].items.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  columns.done.items.sort((a, b) => (a.at === b.at ? a.id < b.id ? -1 : 1 : a.at < b.at ? 1 : -1));
  for (const column of Object.values(columns)) column.items = column.items.slice(0, WORK_BOARD_MOST);
  return json({ today: team.today, person: whom === user.email ? 'me' : whom, by: given ? 'me' : '', done: since, kinds, columns, stopped, people: total ? [...team.people.values()].map(({ email, role: its, away }) => ({ email, role: its, away })) : [] });
}

// ---------- The team ----------
// Customers with a paid service that still runs, by lead. A customer without one needs no lead.
const WORK_LED = `SELECT c.lead_email AS lead, COUNT(*) AS n FROM candidates c WHERE c.id IN (SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= :today) AND ${workNotLeaving('c.id')} GROUP BY c.lead_email`;
const WORK_GROUPS_SHOWN = 40; // customers in one column of the team view, the latest first
async function workColumns(env, team) {
  const values = workValues(team), { list } = readTogether(env.DB);
  const kinds = Object.keys(WORK_KINDS), ask = (sql) => list(...workQuery(sql, values));
  const [rows, done, led] = await Promise.all([Promise.all(kinds.map((kind) => ask(workCounted(kind)))), Promise.all(Object.entries(WORK_DONE).map(async ([kind, sql]) => [kind, await ask(sql)])), ask(WORK_LED)]);
  const column = () => ({ customers: 0, open: 0, late: 0, today: 0, stopped: 0, done: 0, rolesToday: 0, kinds: {}, groups: new Map(), now: {}, call: null });
  const columns = new Map([...team.people.keys(), null].map((email) => [email, column()]));
  kinds.forEach((kind, index) => {
    for (const row of rows[index]) {
      const person = workPerson(row.own, row.lead, kind, team, row.step), to = columns.get(person);
      to.open += row.open; to.late += row.late; to.today += row.soon; to.stopped += row.stopped;
      if (row.open) to.kinds[kind] = (to.kinds[kind] || 0) + row.open;
      if (row.late + row.soon) to.now[kind] = (to.now[kind] || 0) + row.late + row.soon;
      if (kind === 'call' && row.soon && !row.late) to.call = row.first;
      if (kind !== 'role' || !row.open) continue;
      to.rolesToday += row.late + row.soon;
      const group = to.groups.get(row.customer) || { customer: { id: row.customer, name: row.name }, roles: 0, late: 0, today: 0, why: person ? person === row.lead ? 'lead' : person === row.own ? 'own' : 'cover' : 'shared' };
      group.roles += row.open; group.late += row.late; group.today += row.soon;
      to.groups.set(row.customer, group);
    }
  });
  for (const [kind, people] of done) for (const { person, n } of people) if (columns.has(person)) { columns.get(person).done += n; if (kind === 'role') columns.get(person).rolesToday += n; }
  for (const { lead, n } of led) columns.get(columns.has(lead) ? lead : null).customers += n;
  return columns;
}
async function workTeamView(env) {
  const team = await workTeam(env, true), columns = await workColumns(env, team);
  const shown = ({ groups, now: _, call: __, ...rest }) => ({ ...rest, groups: [...groups.values()].sort((a, b) => b.late - a.late || b.today - a.today || b.roles - a.roles || (a.customer.id < b.customer.id ? -1 : 1)).slice(0, WORK_GROUPS_SHOWN), groupsMore: Math.max(0, groups.size - WORK_GROUPS_SHOWN) });
  const { done: ___, rolesToday: ____, ...none } = shown(columns.get(null));
  return json({ today: team.today, nextWorkday: workDue(team.today, 1, team.settings.daysOff), people: [...team.people.values()].map(({ email, role, away, next, limit }) => ({ email, role, away, next, limit, ...shown(columns.get(email)) })), none });
}

// ---------- The log ----------
// The texts of all lines about who does what. A customer's export carries them, so they name no teammate; the details say who. They are for
// the team only: a customer's page (live.mjs) and the tool (engine-link.mjs) ask for changes without them.
const WORK_GIVEN = { role: 'Roles given to a teammate', support: 'Customer message given to a teammate', website: 'Website message given to a teammate', call: 'Call given to a teammate', task: 'Task given to a teammate' };
const WORK_ACTIONS = [...Object.values(WORK_GIVEN), 'WhatsApp chat given to a teammate', 'Responsible teammate changed', 'Work of a teammate given on', 'Work settings of a teammate changed', 'Team work settings changed'];
const workActions = () => WORK_ACTIONS.map((action) => `'${action}'`).join(', ');
const workLog = (db, user, action, subject, at, more) => trackActivity(db, user.isAgent ? 'agent' : 'staff', user, action, subject, at, more);
// Many lines at once: ?1 the list as JSON, from, where and group say which rows. It stands directly before the change in the same batch and has
// the same conditions, so it names exactly what changes.
const workLogMany = (db, user, action, at, items, { subject, customer, details, from }) => stmt(db, `INSERT INTO staff_activity (actor_kind, actor_id, actor_email, action, occurred_at, subject_id, candidate_id, details)
  SELECT ?2, ?3, ?4, ?5, ?6, ${subject}, ${customer}, ${details} FROM json_each(?1) j ${from}`, items, user.isAgent ? 'agent' : 'staff', user.id, user.email, action, at);

const WORK_NEW_DAY = "(j.value->>'due' IS NOT j.value->>'had')"; // the day was changed with it
const WORK_DAY_SET = `CASE WHEN ${WORK_NEW_DAY} THEN j.value->>'due' END`;

// ---------- What happened with one piece of work ----------
// Out of the records and of the lines of the log about it. The index staff_activity_work (0054) has the same words, so the log is not read through.
const WORK_STORY_LINES = "('Updated task', 'Task moved to To do', 'Task moved to In progress', 'Task moved to Waiting', 'Task moved to Done', 'Task given to a teammate', 'Customer message given to a teammate', 'Website message given to a teammate', 'Call given to a teammate', 'WhatsApp chat given to a teammate', 'Took a WhatsApp chat', 'Handed a WhatsApp chat back to the assistant', 'Closed a WhatsApp chat', 'Reopened website message', 'Marked website message replied', 'Closed website message', 'Call outcome: Showed up', 'Call outcome: No-show', 'Call outcome: Cancelled')";
const WORK_STORY_NEED = { task: 'tasks', website: 'bookings', chat: 'bookings', support: 'ops', call: 'ops', draft: 'ops', service: 'ops' };
// What a line about giving says: to whom, or only the day. The numbers of the roles stand in the line of a customer.
function workGivenWords(details) {
  const one = (value) => [value].flat()[0] ?? null, to = one(details.to), from = one(details.from), day = details.day ? details.due ? 'due ' + timelineDay(details.due) : 'due on the usual day again' : '';
  return to === from && day ? 'Now ' + day : (to ? 'Given to ' + workName(to) : 'Given back') + (day ? ', ' + day : '');
}
const WORK_STORY_ABOUT = {
  task: `SELECT t.id, t.title, t.notes AS text, t.created_at AS came, t.created_by AS made, t.done_at AS done, t.done_by AS doer, t.assignee_email AS own FROM staff_tasks t WHERE t.id = ?1`,
  website: "SELECT e.id, e.customer_name AS title, e.message AS text, e.created_at AS came, '' AS made, e.replied_at AS done, e.replied_by AS doer FROM public_enquiries e WHERE e.id = ?1",
  support: `SELECT s.id, '' AS title, s.message AS text, s.created_at AS came, '' AS made, NULL AS done FROM support_messages s WHERE s.id = ?1 AND ${workNotLeaving('s.candidate_id')}`,
  call: `SELECT k.id, k.name AS title, NULL AS text, k.created_at AS came, '' AS made, k.done_at AS done, k.done_by AS doer, k.starts_at AS starts FROM intro_calls k WHERE k.id = ?1 AND (k.candidate_id IS NULL OR ${workNotLeaving('k.candidate_id')})`,
  chat: 'SELECT w.id, w.name AS title, w.handoff_reason AS text, COALESCE(w.handoff_at, w.created_at) AS came, w.handoff_at AS asked, NULL AS done FROM wa_chats w WHERE w.id = ?1',
  draft: `SELECT d.id, d.subject AS title, NULL AS text, d.created_at AS came, '' AS made, d.sent_at AS done, d.decided_by AS doer FROM mail_drafts d WHERE d.id = ?1 AND (d.candidate_id IS NULL OR ${workNotLeaving('d.candidate_id')})`,
  service: `SELECT ?1 AS id, v.service AS title, NULL AS text, v.updated_at AS came, v.updated_by AS made, NULL AS done FROM service_deliverables v WHERE v.candidate_id || ':' || v.service = ?1 AND v.candidate_id = substr(?1, 1, instr(?1, ':') - 1) AND ${workNotLeaving('v.candidate_id')}`,
};
const WORK_STORY_CAME = { task: 'Task made', website: 'Message came', support: 'Message from the customer', call: 'Call booked', chat: 'Waits for a person', draft: 'Email written', service: 'In progress' };
async function workStory(env, user, can, asked) {
  const kind = asked.get('kind'), id = asked.get('id');
  if (!Object.hasOwn(WORK_STORY_NEED, kind) || !workId(id)) fail(422, 'Choose a piece of work.');
  if (!can.includes(WORK_STORY_NEED[kind])) fail(403, 'Your team role does not include this.');
  const { one, list } = readTogether(env.DB);
  const [about, lines, said] = await Promise.all([one(WORK_STORY_ABOUT[kind], id), ['draft', 'service'].includes(kind) ? [] : list(`SELECT occurred_at AS at, action, actor_kind AS kind, actor_email AS who, details FROM staff_activity WHERE subject_id = ?1 AND action IN ${WORK_STORY_LINES} ORDER BY id DESC LIMIT 200`, id),
    kind === 'task' ? list('SELECT created_at AS at, author_email AS who, body FROM staff_task_comments WHERE task_id = ?1 ORDER BY created_at DESC, id LIMIT 200', id) : kind === 'support' ? list('SELECT created_at AS at, actor_email AS who, reply AS body FROM support_replies WHERE message_id = ?1 ORDER BY id DESC LIMIT 200', id) : []]);
  if (!about || (kind === 'task' && !can.includes('tasks-all') && about.own !== user.email)) fail(404, 'This was not found. It may have been deleted.');
  const entries = [], add = (at, title, { who = '', ...more } = {}) => at && entries.push({ at, day: todayInDublin(Date.parse(at)), timed: true, topic: '', kind: '', title, text: '', who: who && workName(who), ref: null, ...more });
  add(about.came, WORK_STORY_CAME[kind], { who: timelineWho(about.made), text: kind === 'service' ? DELIVERABLES.get(about.title) || about.title : timelineLine(about.text, 600) });
  for (const { at, who, body } of said) add(at, kind === 'task' ? 'Comment' : 'Answer', { who: timelineWho(who), text: body, kind: kind === 'task' ? '' : 'good' });
  let ended = false;
  for (const line of lines) {
    const details = jsonOr(line.details, null) || {}, more = { who: timelineActor(line) }, given = 'to' in details || details.day;
    if (line.action === 'Updated task') { const words = [given ? workGivenWords(details) : '', ...(details.changed || []).map((name) => WORK_STORY_CHANGED[name]).filter(Boolean)].filter(Boolean); if (words.length) add(line.at, words.join('. '), more); continue; }
    if (line.action.endsWith(' given to a teammate')) { add(line.at, workGivenWords(details), more); continue; }
    const over = /( to Done| replied|: Showed up|: No-show)$/.test(line.action);
    ended ||= over;
    add(line.at, details.dismissed ? 'Dismissed' : WORK_STORY_WORDS[line.action] || line.action.replace(/^Task moved/, 'Moved').replace('In progress', 'Doing').replace(/^Call outcome: /, ''), { ...more, kind: over && !details.dismissed ? 'good' : '', text: given ? workGivenWords(details) : '' });
  }
  if (about.done && !ended && kind !== 'support') add(about.done, kind === 'draft' ? 'Sent' : 'Done', { kind: 'good', who: about.doer ? timelineWho(about.doer) : kind === 'task' ? 'Software' : '' });
  if (about.starts) add(about.starts, about.starts > now() ? 'The call begins' : 'The call began', { next: about.starts > now(), late: false });
  return json({ entries: entries.sort((a, b) => (a.at < b.at ? -1 : Number(a.at > b.at))), before: null });
}
const WORK_STORY_CHANGED = { title: 'Title changed', notes: 'Notes changed', priority: 'Priority changed', checklist: 'Checklist changed', contactEmail: 'Person changed' };
const WORK_STORY_WORDS = { 'Task moved to Done': 'Done', 'Marked website message replied': 'Answered', 'Closed website message': 'Closed', 'Reopened website message': 'Opened again', 'Took a WhatsApp chat': 'Taken', 'Handed a WhatsApp chat back to the assistant': 'Given back to the assistant', 'Closed a WhatsApp chat': 'Closed' };

// ---------- Giving ----------
// Where the own person of an item stands. open: it can still be given; the plus signs let SQLite find each row by its key. done: said when it can not.
const WORK_GIVE = {
  role: { table: 'applydesk_queue', key: 'match_id', open: `+t.state IN ${WORK_OPEN}`, done: 'This role is no longer open.' },
  support: { table: 'support_messages', key: 'id', open: '+t.replied_at IS NULL AND t.reply IS NULL', done: 'This message is answered.' },
  website: { table: 'public_enquiries', key: 'id', open: "+t.workflow_status = 'new' AND +t.spam_status <> 'spam'", done: 'This message is answered or closed.' },
  call: { table: 'intro_calls', key: 'id', open: "+t.status = 'booked'", done: 'This call is over.' },
  task: { table: 'staff_tasks', key: 'id', open: "+t.status IN ('todo', 'doing', 'waiting')", done: 'This task is done.' },
};
// Whose work moves with a new lead or when somebody leaves: what is open, and a role that waits for the customer, because it comes back.
const workMoves = (kind) => kind === 'role' ? `+t.state IN (${QUEUE_OPEN.map((state) => `'${state}'`).join(', ')})` : WORK_GIVE[kind].open;
const WORK_DATED = ['role', 'task']; // the kinds with a due day of their own
const workLead = (kind) => kind === 'website' ? 'c.email = t.reply_email COLLATE NOCASE' : 'c.id = t.candidate_id';
// The items as they are now, by their ids.
function workNowSql(kind) {
  const { table, key, open } = WORK_GIVE[kind], role = kind === 'role';
  return `SELECT t.${key} AS id, t.assignee_email AS own, ${role ? 't.state' : 'NULL'} AS step, t.given_by AS given, ${WORK_DATED.includes(kind) ? 't.due_on' : 'NULL'} AS due, (${open}) AS open, c.id AS customer, c.lead_email AS lead, ${role ? `NOT (${workNotLeaving('t.candidate_id')})` : '0'} AS leaving, ${role ? WORK_OVER : '0'} AS over
    FROM json_each(?1) j CROSS JOIN ${table} t ON t.${key} = j.value LEFT JOIN candidates c ON ${workLead(kind)} ${role ? 'JOIN matches m ON m.id = t.match_id' : ''}`;
}
async function workNow(db, ids) {
  const { list } = readTogether(db);
  return new Map((await Promise.all([...ids].map(async ([kind, some]) => (await list(workNowSql(kind), JSON.stringify(some))).map((row) => [kind + ' ' + row.id, row])))).flat());
}
const workWith = (what, who) => who ? `This ${what} is with ${workName(who)} now.` : `Nobody has this ${what} as their own now.`;
// Why an item can not be given, or null. A role of a customer who is paused, has ended or is being deleted is nobody's to do.
function workRefusal(kind, row, was, team) {
  if (!row || row.leaving) return 'This was not found.';
  if (row.own !== was) return workWith('one', row.own);
  if (!row.open) return WORK_GIVE[kind].done;
  if (kind !== 'role') return null;
  const may = team.may.get(row.customer);
  return row.over ? 'This role is over.' : may?.ok ? null : may?.reason || BLOCK_SERVICE_OFF;
}

// A role that waits for a decision is given to nobody who only applies. An Undo does not take away the day a colleague chose since.
const workTooEarly = (item, row, team) => item.undo ? (item.due !== undefined && item.had !== undefined && item.had !== row.due ? 'A colleague chose another day a moment ago.' : null)
  : item.to !== row.own && row.step === 'ready-to-decide' && team.appliers.has(item.to) ? 'Somebody has to decide on this role first.' : null;

// Gives each item to somebody (to: null gives it back to the lead or the shared list) when it still has the own person the screen showed (was).
// Nobody is the own person of what is theirs as the lead, so all work of a lead moves with the customer. known: rows read a moment ago.
async function workGive(env, user, team, items, known = null) {
  const db = env.DB, at = now(), ids = (rows) => rows.reduce((map, { kind, id }) => map.set(kind, [...(map.get(kind) || []), id]), new Map());
  const rows = known || await workNow(db, ids(items)), refused = [], changed = [], undo = [], writes = [];
  const refuse = ({ kind, id }, row, why) => refused.push({ kind, id, now: row?.own ?? null, why });
  for (const item of items) {
    const row = rows.get(item.kind + ' ' + item.id), why = item.why || workRefusal(item.kind, row, item.was, team) || workTooEarly(item, row, team);
    if (why) { refuse(item, row, why); continue; }
    const own = item.to === row.lead && item.kind !== 'task' ? null : item.to, due = item.due === undefined ? row.due : item.due;
    if (own === row.own && due === row.due) changed.push({ kind: item.kind, id: item.id, own, person: workPerson(own, row.lead, item.kind, team, row.step), due });
    else writes.push({ item, row, due });
  }
  const statements = [], mine = [];
  for (const kind of Object.keys(WORK_GIVE)) {
    const some = writes.filter(({ item }) => item.kind === kind);
    if (!some.length) continue;
    const { table, key, open } = WORK_GIVE[kind], dated = WORK_DATED.includes(kind), role = kind === 'role', task = kind === 'task';
    const list = JSON.stringify(some.map(({ item, row, due }) => ({ id: item.id, was: row.own, to: item.to, had: row.due, due, by: item.to === null ? null : item.to === row.own ? row.given ?? null : item.by === undefined ? user.email : item.by })));
    const still = `t.${key} = j.value->>'id' AND ${open} AND t.assignee_email IS (j.value->>'was')${dated ? " AND t.due_on IS (j.value->>'had')" : ''}`;
    statements.push(workLogMany(db, user, WORK_GIVEN[kind], at, list, { subject: role ? 't.candidate_id' : 't.' + key, customer: kind === 'website' ? 'NULL' : 't.candidate_id',
      details: role ? `json_object('roles', COUNT(*), 'from', json(json_group_array(DISTINCT j.value->>'was')), 'to', json(json_group_array(DISTINCT j.value->>'to')), 'ids', json(json_group_array(j.value->>'id')), 'day', ${WORK_NEW_DAY}, 'due', ${WORK_DAY_SET})`
        : `json_object('from', j.value->>'was', 'to', j.value->>'to'${dated ? `, 'day', ${WORK_NEW_DAY}, 'due', ${WORK_DAY_SET}` : ''})`,
      // One line for each customer, person before and after, and day, with the numbers of its roles: at most 40, so that the line stays short enough.
      from: `CROSS JOIN ${table} t ON ${still}${role ? ` GROUP BY t.candidate_id, j.value->>'was', j.value->>'to', ${WORK_NEW_DAY}, ${WORK_DAY_SET}, j.key / 40` : ''}` }));
    mine.push([kind, statements.length]);
    statements.push(stmt(db, `UPDATE ${table} AS t SET assignee_email = ${task ? "j.value->>'to'" : `NULLIF(j.value->>'to', (SELECT c.lead_email FROM candidates c WHERE ${workLead(kind)}))`}${dated ? ", due_on = j.value->>'due'" : ''}, given_by = j.value->>'by'${task ? ', updated_at = ?2' : ''}
      FROM json_each(?1) j WHERE ${still} RETURNING ${key} AS id, assignee_email AS own`, ...task ? [list, at] : [list]));
    // As with one task (crmTaskMailJob): who is given a task by somebody else hears of it by email, when that is on in Settings.
    if (task && team.assignMail && crmMailBy(env) && !items.some((item) => item.undo)) {
      statements.push(stmt(db, `INSERT INTO crm_jobs (id, kind, topic, ref_id, recipient, dedupe, not_before, created_at)
        SELECT lower(hex(randomblob(16))), 'mail', 'task-assigned', t.id, t.assignee_email, 'task-assigned:' || t.id || ':' || t.assignee_email || ':' || ?2, ?2, ?2
        FROM json_each(?1) j CROSS JOIN staff_tasks t ON t.id = j.value->>'id' WHERE t.updated_at = ?2 AND t.assignee_email = j.value->>'to' AND t.assignee_email IS NOT (j.value->>'was') AND t.assignee_email <> ?3 ON CONFLICT(dedupe) DO NOTHING`, list, at, user.email));
    }
  }
  const answers = statements.length ? await batch(db, statements) : [], got = new Map(mine.flatMap(([kind, index]) => answers[index].results.map((row) => [kind + ' ' + row.id, row.own])));
  const missed = writes.filter(({ item }) => !got.has(item.kind + ' ' + item.id));
  for (const { item: { kind, id }, row, due } of writes) {
    if (!got.has(kind + ' ' + id)) continue;
    const own = got.get(kind + ' ' + id);
    changed.push({ kind, id, own, person: workPerson(own, row.lead, kind, team, row.step), due });
    undo.push({ kind, id, was: own, to: row.own, ...(due !== row.due ? { due: row.due, had: due } : {}), ...(row.given ? { by: row.given } : {}), undo: true });
  }
  // Somebody was a moment faster: what it is now.
  if (missed.length) {
    const later = await workNow(db, ids(missed.map(({ item }) => item)));
    for (const { item } of missed) { const row = later.get(item.kind + ' ' + item.id); refuse(item, row, workRefusal(item.kind, row, item.was, team) || 'This changed a moment ago. Try again.'); }
  }
  return { changed, refused, undo, found: items.some(({ kind, id }) => rows.has(kind + ' ' + id) && !rows.get(kind + ' ' + id).leaving) };
}

const WORK_BODY = 131072; // 500 roles are more than readJson allows when nothing is said
const workId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 80;
// Who gets it, or what is wrong with that person: they must be on the team and their role must allow this kind.
const workReceiver = (team, to, need) => !team.people.has(to) ? 'Choose somebody from the team.' : roleCan(team.people.get(to).role).includes(need) ? null : workName(to) + ' may not open this.';
async function workAssignRoute(request, env, user, can) {
  const { items } = await readJson(request, WORK_BODY), total = can.includes('tasks-all'), full = can.includes('ops');
  if (!Array.isArray(items) || !items.length || items.length > 500) fail(422, 'Choose 1 to 500 items.');
  if (items.some((item) => !item || typeof item !== 'object' || !Object.hasOwn(WORK_GIVE, item.kind) || !workId(item.id))) fail(422, 'Choose roles, messages, calls or tasks.');
  if (new Set(items.map(({ kind, id }) => kind + ' ' + id)).size !== items.length) fail(422, 'Send each item once.');
  const team = await workTeam(env, items.some(({ kind }) => kind === 'role') || null), clean = items.map(({ kind, id, was = null, to = null, due, had, undo, by }) => {
    if (was !== null && typeof was !== 'string') fail(422, 'Send who had the item when you saw it.');
    // Without the right to see everybody's work: take a website message for yourself or put your own back, and nothing else.
    if (!total && (kind !== 'website' || !can.includes('bookings') || (to !== null && to !== user.email) || (was !== null && was !== user.email))) fail(403, 'Your team role does not include this.');
    const item = { kind, id, was, to, undo: undo === true };
    // Undo: who gave it before stays who gave it.
    if (item.undo && team.people.has(by)) item.by = by;
    if (item.undo && had !== undefined) item.had = had;
    if (due !== undefined) {
      if (!WORK_DATED.includes(kind)) fail(422, 'Only a role or a task has a due day.');
      item.due = crmDay(due, 'Due day');
      if (item.due && item.due < team.today && !item.undo) fail(422, 'Choose a due day from today on.');
    }
    const wrong = to === null ? null : workReceiver(team, to, WORK_NEED[WORK_GROUPS[kind]]);
    if (wrong && !item.undo) fail(422, wrong);
    return wrong ? { ...item, why: wrong } : item;
  });
  const { found, ...answer } = await workGive(env, user, team, clean);
  if (!found) fail(404, 'This was not found. It may have been deleted.');
  // "bookings" learns nothing about leads: who a message went back to stays out.
  if (!full) answer.changed.forEach((item) => { item.person = item.own && team.does.desk.get(item.own); });
  return json(answer);
}

// ---------- The status of tasks ----------
// items: { id, was, to }. was: the version of the task the screen showed, so of two people only the first one moves it. One batch for all of them.
// Undo sends back who had finished it and when (doneAt, doneBy), so what was done stays with who did it.
// 'dismissed' closes a task that nobody has to do: it stands under Done without a person, so it counts for nobody, and its history says who dismissed it.
const WORK_DISMISSED = '{"dismissed":true}';
async function workStatusRoute(request, env, user, can) {
  const { items } = await readJson(request, WORK_BODY), db = env.DB, at = now();
  if (!Array.isArray(items) || !items.length || items.length > 500) fail(422, 'Choose 1 to 500 tasks.');
  if (items.some((item) => !item || typeof item !== 'object' || !workId(item.id) || typeof item.was !== 'string' || !(CRM_TASK_STATUS.has(item.to) || item.to === 'dismissed'))) fail(422, 'Choose tasks and one of the listed statuses.');
  if (new Set(items.map(({ id }) => id)).size !== items.length) fail(422, 'Send each task once.');
  const total = can.includes('tasks-all'), before = async (some) => new Map((await all(stmt(db, `SELECT t.id, t.status, t.updated_at AS version, t.assignee_email AS own, t.done_at AS doneAt, t.done_by AS doneBy
    FROM json_each(?1) j CROSS JOIN staff_tasks t ON t.id = j.value WHERE ?2 = 1 OR t.assignee_email = ?3`, JSON.stringify(some.map(({ id }) => id)), Number(total), user.email))).map((row) => [row.id, row]));
  const rows = await before(items), refused = [], changed = [], writes = [];
  const refuse = (id, row) => refused.push({ kind: 'task', id, now: row?.own ?? null, why: row ? 'A colleague changed this task a moment ago.' : 'This was not found.' });
  for (const { id, was, to: wanted, undo, doneAt, doneBy } of items) {
    const row = rows.get(id), dismissed = wanted === 'dismissed', to = dismissed ? 'done' : wanted;
    if (!row || row.version !== was) refuse(id, row);
    else if (row.status === to) changed.push({ kind: 'task', id, status: to, version: was, doneBy: row.doneBy });
    else writes.push({ id, was, to, dismissed, at: undo === true && /^\d{4}-\d\d-\d\dT[\d:.]{8,12}Z$/.test(doneAt) && doneAt <= at ? doneAt : at, by: undo === true && typeof doneBy === 'string' ? cleanEmail(doneBy) || null : dismissed ? null : user.email });
  }
  if (!rows.size) fail(404, 'This was not found. It may have been deleted.');
  const statements = [], mine = [], still = `t.id = j.value->>'id' AND t.updated_at = j.value->>'was' AND (${total ? '1' : 't.assignee_email = '}`;
  for (const [status, name, away = false] of [...CRM_TASK_STATUS, ['done', CRM_TASK_STATUS.get('done'), true]]) {
    const some = writes.filter(({ to, dismissed }) => to === status && dismissed === away);
    if (!some.length) continue;
    const list = JSON.stringify(some);
    statements.push(workLogMany(db, user, 'Task moved to ' + name, at, list, { subject: 't.id', customer: 't.candidate_id', details: away ? `'${WORK_DISMISSED}'` : 'NULL', from: `CROSS JOIN staff_tasks t ON ${still}${total ? '' : '?4'})` }));
    mine.push(statements.length);
    statements.push(stmt(db, `UPDATE staff_tasks AS t SET status = ?2, updated_at = ?3, done_at = ${status === 'done' ? "j.value->>'at'" : 'NULL'}, done_by = ${status === 'done' ? "j.value->>'by'" : 'NULL'}
      FROM json_each(?1) j WHERE ${still}${total ? '' : '?4'}) RETURNING id, status, done_by AS doneBy`, ...[list, status, at, ...(total ? [] : [user.email])]));
  }
  const answers = statements.length ? await batch(db, statements) : [], got = new Map(mine.flatMap((index) => answers[index].results.map((row) => [row.id, row])));
  for (const { id } of writes) if (got.has(id)) changed.push({ kind: 'task', ...got.get(id), version: at });
  const missed = writes.filter(({ id }) => !got.has(id)), later = missed.length ? await before(missed) : null;
  for (const { id } of missed) refuse(id, later.get(id));
  return json({ changed, refused, undo: [...got.keys()].map((id) => { const row = rows.get(id); return { id, was: at, to: row.status, undo: true, ...(row.doneAt ? { doneAt: row.doneAt, doneBy: row.doneBy } : {}) }; }) });
}

// ---------- Leads ----------
// items: { id, was, to, back }. back: roles, messages and calls that the first change took from their own person because it was the new lead.
const WORK_LED_KINDS = ['role', 'support', 'call'];
async function workGiveLeads(env, user, team, items) {
  const db = env.DB, at = now(), ask = async (some) => new Map((await all(stmt(db, `SELECT c.id, c.lead_email AS lead, NOT (${workNotLeaving('c.id')}) AS leaving FROM json_each(?1) j CROSS JOIN candidates c ON c.id = j.value`, JSON.stringify(some.map(({ id }) => id))))).map((row) => [row.id, row]));
  const rows = await ask(items), why = ({ was, why: wrong }, row) => wrong || (!row || row.leaving ? 'This customer was not found.' : row.lead !== was ? workWith('customer', row.lead) : null);
  const refused = [], refuse = (item, row, text) => refused.push({ id: item.id, now: row?.lead ?? null, why: text }), changed = [], writes = [];
  const done = ({ id, to }) => changed.push({ id, lead: to, person: to && team.does.ops.get(to) || null });
  for (const item of items) {
    const wrong = why(item, rows.get(item.id));
    if (wrong) refuse(item, rows.get(item.id), wrong); else if (item.to === item.was) done(item); else writes.push(item);
  }
  const undo = [];
  if (writes.length) {
    const list = JSON.stringify(writes.map(({ id, was, to }) => ({ id, was, to }))), still = "c.id = j.value->>'id' AND c.lead_email IS (j.value->>'was')";
    const back = JSON.stringify(writes.flatMap(({ id, was, to, back }) => (back || []).map((item) => ({ ...item, customer: id, own: was, lead: to }))));
    const [, saved, ...cleared] = await batch(db, [
      workLogMany(db, user, 'Responsible teammate changed', at, list, { subject: 'c.id', customer: 'c.id', details: "json_object('from', j.value->>'was', 'to', j.value->>'to')", from: 'CROSS JOIN candidates c ON ' + still }),
      stmt(db, `UPDATE candidates AS c SET lead_email = j.value->>'to' FROM json_each(?1) j WHERE ${still} RETURNING id`, list),
      ...WORK_LED_KINDS.map((kind) => stmt(db, `UPDATE ${WORK_GIVE[kind].table} AS t SET assignee_email = NULL WHERE t.candidate_id IN (SELECT value->>'id' FROM json_each(?1)) AND ${workMoves(kind).replaceAll('+', '')}
        AND t.assignee_email = (SELECT c.lead_email FROM candidates c WHERE c.id = t.candidate_id) RETURNING ${WORK_GIVE[kind].key} AS id, candidate_id AS customer`, list)),
      ...(back === '[]' ? [] : WORK_LED_KINDS.map((kind) => stmt(db, `UPDATE ${WORK_GIVE[kind].table} AS t SET assignee_email = j.value->>'own' FROM json_each(?1) j WHERE j.value->>'kind' = '${kind}' AND t.${WORK_GIVE[kind].key} = j.value->>'id' AND t.candidate_id = j.value->>'customer'
        AND ${workMoves(kind)} AND t.assignee_email IS NULL AND EXISTS (SELECT 1 FROM candidates c WHERE c.id = t.candidate_id AND c.lead_email IS (j.value->>'lead'))`, back))),
    ]);
    const got = new Set(saved.results.map(({ id }) => id)), missed = writes.filter(({ id }) => !got.has(id));
    const theirs = WORK_LED_KINDS.flatMap((kind, index) => cleared[index].results.map((row) => ({ kind, ...row })));
    for (const item of writes.filter(({ id }) => got.has(id))) {
      const own = theirs.filter(({ customer }) => customer === item.id).map(({ kind, id }) => ({ kind, id }));
      done(item); undo.push({ id: item.id, was: item.to, to: item.was, ...(own.length ? { back: own } : {}), undo: true });
    }
    if (missed.length) { const later = await ask(missed); for (const item of missed) refuse(item, later.get(item.id), why(item, later.get(item.id)) || 'This changed a moment ago. Try again.'); }
  }
  return { changed, refused, undo, found: items.some(({ id }) => rows.has(id) && !rows.get(id).leaving) };
}
async function workLeadsRoute(request, env, user) {
  const { customers, to: everybody = null } = await readJson(request, WORK_BODY);
  if (!Array.isArray(customers) || !customers.length || customers.length > 200) fail(422, 'Choose 1 to 200 customers.');
  if (customers.some((item) => !item || typeof item !== 'object' || !workId(item.id) || (item.back !== undefined && (!Array.isArray(item.back) || item.back.some((part) => !WORK_LED_KINDS.includes(part?.kind) || !workId(part.id)))))) fail(422, 'Choose customers from the list.');
  if (new Set(customers.map(({ id }) => id)).size !== customers.length) fail(422, 'Send each customer once.');
  const team = await workTeam(env), clean = customers.map(({ id, was = null, to = everybody, back, undo }) => {
    if (was !== null && typeof was !== 'string') fail(422, 'Send who was responsible when you saw it.');
    const wrong = to === null ? null : workReceiver(team, to, 'ops');
    if (wrong && undo !== true) fail(422, wrong);
    return { id, was, to, ...(undo === true ? { back } : {}), ...(wrong ? { why: wrong } : {}) };
  });
  const { found, ...answer } = await workGiveLeads(env, user, team, clean);
  return found ? json(answer) : fail(404, 'This customer was not found.');
}

// ---------- Sharing out ----------
// Works out who gets what and changes nothing. The same rows give the same answer.
// groups: [{ customer, items }], each a customer's roles, or a customer with the weight of its roles. people: [{ email, open, room }].
function workDivide(groups, people) {
  const by = (a, b) => a.open - b.open || (a.email < b.email ? -1 : 1), pairs = [], left = [];
  const give = (person, items, weight) => { for (const id of items) pairs.push([id, person.email]); person.gets += items.length; person.open += weight; person.room -= items.length; };
  for (const person of people) person.gets ??= 0;
  for (const { items, weight = items.length } of [...groups].sort((a, b) => (b.weight ?? b.items.length) - (a.weight ?? a.items.length) || (a.customer < b.customer ? -1 : 1))) {
    const whole = people.filter((person) => person.room >= items.length).sort(by)[0];
    if (whole) { give(whole, items, weight); continue; }
    // Nobody has room for all of them: one by one.
    for (const id of items) { const person = people.filter(({ room }) => room >= 1).sort(by)[0]; if (person) give(person, [id], 1); else left.push(id); }
  }
  return { pairs, left };
}
const workCountWord = (n, one, many) => n + ' ' + (n === 1 ? one : many);

async function workShareRoute(request, env, user) {
  const { preview = true, what, from, people: chosen, due, plan } = await readJson(request, WORK_BODY), roles = what === 'roles';
  if (!roles && what !== 'customers') fail(422, 'Choose roles or customers.');
  if (typeof preview !== 'boolean' || (!preview && typeof plan !== 'string')) fail(422, 'Look at the preview first.');
  const ids = Array.isArray(from) ? [...new Set(from)] : null, most = roles ? 500 : 200;
  if (ids ? !ids.length || ids.length > most || !ids.every(workId) : from !== 'shared' && cleanEmail(from) !== from) fail(422, 'Choose the shared list, a person or up to ' + most + ' ' + what + '.');
  if (!Array.isArray(chosen) || !chosen.length || chosen.length > 100 || new Set(chosen).size !== chosen.length) fail(422, 'Choose who gets the work.');
  const team = await workTeam(env, true), day = roles && due !== undefined && due !== null ? crmDay(due, 'Due day') || team.today : team.today;
  if (day < team.today) fail(422, 'Choose a due day from today on.');
  for (const email of chosen) { const wrong = workReceiver(team, email, roles ? 'apply' : 'ops'); if (wrong) fail(422, wrong); }
  if (roles && !ids && from !== 'shared' && !team.people.has(from)) fail(422, 'Choose somebody from the team.');

  // Everything is counted as it will be on that day.
  const then = workDays(day, team.settings.roleDays, team.settings.daysOff), usual = workValues(team, !ids && from !== 'shared' ? from : null);
  const values = { ...usual, today: day, role_soon: then.soon, role_late: then.late, ids: ids && JSON.stringify(ids), from, ops: JSON.stringify([...team.people.values()].filter(({ role }) => roleCan(role).includes('ops')).map(({ email }) => email)), service_day: team.today };
  const { list } = readTogether(env.DB), ask = (sql, with_ = values) => list(...workQuery(sql, with_)), { what: told, from: where, where: open } = WORK_KINDS.role;
  const pool = roles ? `SELECT id, customer, own, lead, step, given AS due, hot, taken, stopped FROM (SELECT ${told()}, q.due_on AS given, q.assignee_email AS own, c.id AS customer, c.lead_email AS lead FROM ${where(ids ? `SELECT value AS match_id FROM json_each(:ids)` : from === 'shared' ? null : WORK_MY_ROLES)}
      WHERE ${open}${ids ? '' : ' AND ' + (from === 'shared' ? workShared : workBelongs)('q.assignee_email', 'apply')}) ORDER BY hot DESC, COALESCE(due, since), id`
    : `SELECT c.id, c.lead_email AS lead, (SELECT COUNT(*) FROM applydesk_queue q WHERE q.candidate_id = c.id AND q.state IN ${WORK_OPEN}) AS weight FROM candidates c WHERE c.id IN (SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= :service_day)
      AND ${workNotLeaving('c.id')} AND ${ids ? `c.id ${workIn('ids')}` : from === 'shared' ? `(c.lead_email IS NULL OR c.lead_email NOT ${workIn('ops')})` : 'c.lead_email = :from'} ORDER BY weight DESC, c.id`;
  const [rows, counted, sent] = await Promise.all([ask(pool), ask(workCounted('role')), day === team.today ? ask(WORK_DONE.role, usual) : []]);

  const load = new Map(chosen.map((email) => [email, { email, open: 0, used: 0 }])), why = [], today = day === team.today;
  for (const row of counted) { const to = load.get(workPerson(row.own, row.lead, 'role', team, row.step)); if (to) { to.open += row.open; to.used += row.soon + (today ? row.late : 0); } }
  for (const { person, n } of sent) if (load.has(person)) load.get(person).used += n;
  const ready = [...load.values()].filter(({ email }) => {
    const person = team.people.get(email), away = [person.away, person.next].some((days) => days && days.from <= day && day <= days.until);
    if (away) why.push(workName(email) + ' is away ' + (today ? 'today' : 'that day'));
    return !away;
  });
  const taken = rows.filter((row) => row.taken && !row.stopped), stopped = rows.filter((row) => row.stopped), free = rows.filter((row) => !row.taken && !row.stopped), now_ = free.slice(0, most);
  // What is shared out again is not counted with who has it now.
  for (const row of now_) { const had = load.get(roles ? workPerson(row.own, row.lead, 'role', team, row.step) : row.lead); if (had) { had.open -= roles ? 1 : row.weight; if (roles) had.used -= row.hot === 1 || (today && row.hot === 2) ? 1 : 0; } }
  for (const person of ready) { person.limit = roles ? team.people.get(person.email).limit : null; person.room = person.limit ? Math.max(0, person.limit - person.used) : Infinity; }
  const groups = (some) => roles ? [...some.reduce((map, row) => map.set(row.customer, [...(map.get(row.customer) || []), row.id]), new Map())].map(([customer, items]) => ({ customer, items })) : some.map((row) => ({ customer: row.id, items: [row.id], weight: row.weight + 1 }));
  // Roles that wait for a decision come first, and only to who may decide.
  const decide = ready.filter(({ email }) => !team.appliers.has(email)), early = decide.length < ready.length ? now_.filter(({ step }) => step === 'ready-to-decide') : [];
  const first = workDivide(groups(early), decide), rest = workDivide(groups(now_.filter((row) => !early.includes(row))), ready), pairs = [...first.pairs, ...rest.pairs], left = [...first.left, ...rest.left];
  if (first.left.length && !decide.length) why.push(workCountWord(first.left.length, 'role waits', 'roles wait') + ' for a decision of an owner or an admin');
  if (left.length) for (const { email, limit, room } of ready) if (room < 1) why.push(workName(email) + ' reached ' + limit + ' for that day');
  if (free.length > most) why.push('At most ' + most + ' at a time');
  if (taken.length) why.push(workCountWord(taken.length, 'role is open with somebody now', 'roles are open with somebody now'));
  if (stopped.length) why.push(workCountWord(stopped.length, 'role waits or is over', 'roles wait or are over'));
  const made = (await serviceHex(new TextEncoder().encode([day, ...pairs.map((pair) => pair.join(' ')).sort()].join('\n')))).slice(0, 16);
  const look = { plan: made, people: ready.map(({ email, gets, open: count, limit }) => ({ email, gets, open: roles ? count : count - gets, limit })), left: left.length + taken.length + free.length - now_.length, why };
  if (preview) return json(look);
  if (made !== plan) return json({ error: 'Something changed since the preview. This is how it would be now.', ...look }, 409);
  if (!pairs.length) fail(422, 'There is nothing to share out.');
  const of = new Map(now_.map((row) => [row.id, row]));
  const answer = roles ? await workGive(env, user, team, pairs.map(([id, to]) => ({ kind: 'role', id, was: of.get(id).own, to, ...(due === undefined || due === null ? {} : { due: day }) })), new Map(now_.map((row) => ['role ' + row.id, { ...row, open: 1, leaving: 0, over: 0 }])))
    : await workGiveLeads(env, user, team, pairs.map(([id, to]) => ({ id, was: of.get(id).lead, to })));
  return json({ changed: answer.changed, refused: answer.refused, undo: answer.undo });
}

// ---------- When somebody leaves the team or may do less ----------
// The open work of `from` goes to `to`, in the batch that changes the access (updateStaffAccess, staff.mjs). lost: the rights this person had and has no
// more; what they still may do stays with them. leaves: they are off the team, so all of it goes. `to` gets what their own role allows.
// Returns { statements, given }: given reads the numbers out of the results of these statements.
function workHandOver(db, user, team, from, to, lost, leaves, at) {
  const goes = (right) => (leaves || lost.includes(right)) && roleCan(team.people.get(to).role).includes(right);
  const full = goes('ops'), chats = goes('bookings'), kinds = Object.keys(WORK_GIVE).filter((kind) => goes(WORK_NEED[WORK_GROUPS[kind]]));
  const names = { role: 'roles', support: 'messages', website: 'website', call: 'calls', task: 'tasks' }, pair = JSON.stringify([{ from, to }]), who = "json_extract(?1, '$[0].from')";
  const theirs = (kind) => `t.assignee_email = ${kind === null ? '?1' : who} AND `;
  const counts = [...(full ? [['customers', `SELECT COUNT(*) FROM candidates WHERE lead_email = ${who}`]] : []), ...kinds.map((kind) => [names[kind], `SELECT COUNT(*) FROM ${WORK_GIVE[kind].table} t WHERE ${theirs(kind)}${workMoves(kind).replaceAll('+', '')}`]),
    ...(chats ? [['chats', `SELECT COUNT(*) FROM wa_chats WHERE assigned_to = ${who} AND state IN ('waiting', 'human')`]] : [])];
  const moves = [...(full ? [['customers', stmt(db, 'UPDATE candidates SET lead_email = ?2 WHERE lead_email = ?1 RETURNING id', from, to)]] : []),
    ...kinds.map((kind) => [names[kind], stmt(db, `UPDATE ${WORK_GIVE[kind].table} AS t SET given_by = ?3, assignee_email = ${kind === 'task' ? '?2, updated_at = ?4' : `NULLIF(?2, (SELECT c.lead_email FROM candidates c WHERE ${workLead(kind)}))`}
      WHERE ${theirs(null)}${workMoves(kind).replaceAll('+', '')} RETURNING ${WORK_GIVE[kind].key}`, ...kind === 'task' ? [from, to, user.email, at] : [from, to, user.email])]),
    ...(chats ? [['chats', stmt(db, "UPDATE wa_chats SET assigned_to = ?2, given_by = ?4, updated_at = ?3, version = version + 1 WHERE assigned_to = ?1 AND state IN ('waiting', 'human') RETURNING id", from, to, at, user.email)]] : [])];
  return {
    statements: [
      workLogMany(db, user, 'Work of a teammate given on', at, pair, { subject: "j.value->>'from'", customer: 'NULL', details: `json_object('to', j.value->>'to', ${counts.map(([name]) => `'${name}', n.${name}`).join(', ')})`,
        from: `CROSS JOIN (SELECT ${counts.map(([name, sql]) => `(${sql}) AS ${name}`).join(', ')}) n WHERE ${counts.map(([name]) => 'n.' + name).join(' + ')} > 0` }),
      ...moves.map(([, move]) => move),
      // Nobody is the own person of what is theirs as the lead: also what the new lead had of these customers before.
      ...(full ? WORK_LED_KINDS.map((kind) => stmt(db, `UPDATE ${WORK_GIVE[kind].table} AS t SET assignee_email = NULL WHERE t.assignee_email = ?1 AND ${workMoves(kind).replaceAll('+', '')} AND EXISTS (SELECT 1 FROM candidates c WHERE c.id = t.candidate_id AND c.lead_email = ?1)`, to)) : []),
    ],
    given: (results) => Object.fromEntries(moves.map(([name], index) => [name, results[index + 1].results.length])),
  };
}

// ---------- Rows of other screens ----------
// The condition for a list with ?whose=mine, none or an email, and its one value: the same rule as workPerson. ?? stands for the place of the
// value. WORK_ROLE_ROWS: how rows of applydesk_queue q say it; the lists of Messages have their own (server/staff.mjs).
const WORK_ROLE_ROWS = { kind: 'role', own: 'q.assignee_email', lead: '(SELECT l.lead_email FROM candidates l WHERE l.id = q.candidate_id)' };
function workWhose(team, asked, user, { kind, own, lead } = WORK_ROLE_ROWS) {
  const email = asked === 'mine' ? user.email : asked;
  if (asked !== 'none' && !team.people.has(email)) fail(422, 'Choose somebody from the team.');
  const of = (group) => [...team.does[group]].filter(([, who]) => who), mine = (all) => all.filter(([, who]) => who === email), just = (all) => JSON.stringify(all.map(([one]) => one));
  const [does, leads] = [of(WORK_GROUPS[kind]), of('ops')], among = (list) => `IN (SELECT value FROM json_each(??, '$.${list}'))`;
  const who = kind === 'role' ? `CASE WHEN q.state = 'ready-to-decide' AND ${own} ${among('appliers')} THEN NULL ELSE ${own} END` : own; // as workOwn
  const free = `(${who} IS NULL OR ${who} NOT ${among('does')})`;
  return [asked === 'none' ? `${free} AND COALESCE(${lead}, '') NOT ${among('leads')}` : `(${who} ${among('mine')} OR (${free} AND ${lead} ${among('led')}))`,
    `{"does":${just(does)},"mine":${just(mine(does))},"leads":${just(leads)},"led":${just(mine(leads))},"appliers":${JSON.stringify([...team.appliers])}}`];
}
// Who can have a role.
const workRoleTeam = (team) => [...team.people.values()].filter(({ role }) => roleCan(role).includes('apply')).map(({ email }) => email);
// Who does each row of an answer today. The rows and the team are read at the same time. full: false for somebody who may not open customers,
// who gets no lead by name.
async function workNamed(env, answer, known = workTeam(env), { kind = 'role', rows = 'items', full = true } = {}) {
  const [shown, team] = await Promise.all([answer, known]);
  for (const item of shown?.[rows] || [shown]) {
    if (!item) continue;
    if (!full) delete item.lead;
    item.person = workPerson(item.own, item.lead, kind, team, item.state);
  }
  return shown;
}

// ---------- The emails ----------
const WORK_THINGS = [[['role'], 'role', 'roles'], [['support', 'website'], 'message', 'messages'], [['chat'], 'WhatsApp chat', 'WhatsApp chats'], [['call'], 'call', 'calls'], [['task'], 'task', 'tasks'], [['follow-up'], 'follow-up', 'follow-ups'], [['draft'], 'email to approve', 'emails to approve']];
function workMorningMail(env, { late, today, now: due, call }) {
  const total = late + today, things = WORK_THINGS.map(([kinds, one, many]) => [kinds.reduce((sum, kind) => sum + (due[kind] || 0), 0), one, many]).filter(([n]) => n)
    .map(([n, one, many]) => workCountWord(n, one, many) + (one === 'call' && n === 1 && call ? ' at ' + workClock(call) : '')).join(', ');
  const said = 'You have ' + workCountWord(total, 'thing', 'things') + ' for today: ' + things + '.' + (late ? ' ' + workCountWord(late, 'is late', 'are late') + '.' : '');
  return ['Your work today: ' + workCountWord(total, 'thing', 'things') + (late ? ', ' + late + ' late' : ''), said + '\n\nOpen My work: ' + automationOrigin(env) + '/staff#my-work\n\nThis email comes on working days when something is due. You can turn it off in My work.'];
}
const workClock = (at) => { const { hour, minute } = dublinParts(new Date(at)); return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0'); };
const WORK_MORNING = 'work-day:';
const WORK_MORNING_TRIES = 3; // the hour of the setting and the two after it
// Called by the hourly run (opsHourly, a quarter past). One email a day for each person who has something late or due today, is not away and has it on.
// The day is claimed for each person first ('work-day:<day>:<email>' holds the number of the try, then "sent"), so two runs send one.
async function workMorning(env, at) {
  const { hour } = dublinParts(new Date(at));
  if (hour < 8 || hour >= 10 + WORK_MORNING_TRIES) return 0;
  const team = await workTeam(env, true), { settings, today } = team, db = env.DB;
  if (hour < settings.mailHour || hour >= settings.mailHour + WORK_MORNING_TRIES || !workDay(today, settings.daysOff)) return 0;
  const people = [...team.people.values()].filter(({ mail, away }) => mail && !away);
  if (!people.length) return 0;
  const columns = await workColumns(env, team), key = (email) => WORK_MORNING + today + ':' + email;
  const to = people.map(({ email }) => email).filter((email) => columns.get(email).late + columns.get(email).today > 0);
  const claimed = new Set((await all(stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT value, '1', ?2 FROM json_each(?1) WHERE 1
    ON CONFLICT(key) DO UPDATE SET value = CAST(automation_state.value AS INTEGER) + 1, updated_at = excluded.updated_at
    WHERE automation_state.value IN ('1', '2') AND automation_state.updated_at < excluded.updated_at RETURNING key`, JSON.stringify(to.map(key)), at))).map((row) => row.key));
  const sent = [];
  for (const email of to.filter((one) => claimed.has(key(one)))) {
    let way = await applydeskTeamMail(env, email, ...workMorningMail(env, columns.get(email)), key(email));
    // As with the founders' digest: the company Gmail sends what Resend does not take, or all of it when Resend is not set. The address stands
    // on the job, so these emails do not use up the daily number of form alerts.
    if (way !== 'sent' && crmBridgeOn(env)) { await run(crmJob(db, { topic: 'form-alert', refId: today, recipient: email, dedupe: key(email), at })); way = 'sent'; }
    if (way !== 'failed') sent.push(key(email));
  }
  // The marks of earlier days go at the same time.
  if (sent.length) await batch(db, [stmt(db, `UPDATE automation_state SET value = 'sent', updated_at = ?2 WHERE key IN (SELECT value FROM json_each(?1))`, JSON.stringify(sent), at),
    stmt(db, 'DELETE FROM automation_state WHERE key > ?1 AND key < ?2', WORK_MORNING, WORK_MORNING + today)]);
  return sent.length;
}

// The Gmail bridge writes the email when it takes the job, from the work of that moment. site: one object for each round of the bridge, so all
// teammates of a round are counted once.
async function workRenderMorning(env, job, site) {
  site.work ||= workTeam(env, true).then(async (team) => ({ team, columns: await workColumns(env, team) }));
  const { team, columns } = await site.work, person = team.people.get(job.recipient), due = columns.get(job.recipient);
  const skip = job.refId !== team.today ? 'the day is over' : !person ? 'not on the team any more' : person.away ? 'away' : !person.mail ? 'the morning email is off' : !(due.late + due.today) ? 'nothing is due any more' : null;
  if (skip) return { skip };
  const [subject, text] = workMorningMail(env, due);
  return { payload: { to: [person.email], replyTo: site.email, subject: toolWords(subject), text: toolWords(text) } };
}

// "A role needs a person now", told to the person who has it, and to the owner of the queue when nobody has. At most one an hour for each person and
// three in one pass; the next pass comes five minutes later. Two marks for each person: when the last one went, and up to which role.
const WORK_DIGESTS = 3;
async function workNeedsDigest(env, at) {
  const db = env.DB, { list } = readTogether(db), dayAgo = applydeskHoursAgo(at, 24);
  const [marks, rows] = await Promise.all([list("SELECT key, value FROM automation_state WHERE key >= 'applydesk-digest-' AND key < 'applydesk-digest.'"),
    list(`SELECT q.match_id, q.candidate_id AS id, q.reason, q.needs_person_at AS arrived, q.assignee_email AS own, c.lead_email AS lead, m.company, m.role, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer
      FROM applydesk_queue q CROSS JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id ${CUSTOMER_NAME_JOINS}
      WHERE q.needs_person_at > ?1 AND q.state = 'needs-person' AND NOT ${WORK_OVER} AND ${workNotLeaving('q.candidate_id')} ORDER BY q.needs_person_at, q.match_id LIMIT 500`, dayAgo)]);
  if (!rows.length) return 0;
  const mark = new Map(marks.map((row) => [row.key, row.value])), team = await workTeam(env, [...new Set(rows.map(({ id }) => id))]);
  if (!team.settings.needsMail) return 0;
  const owner = await applydeskNotifyOwner(db, env), groups = new Map();
  for (const row of rows) {
    const person = workPerson(row.own, row.lead, 'role', team) || owner;
    if (!person || !team.may.get(row.id)?.ok || row.arrived <= (mark.get('applydesk-digest-seen:' + person) ?? mark.get('applydesk-digest-seen') ?? dayAgo)) continue;
    groups.set(person, [...(groups.get(person) || []), row]);
  }
  let told = 0;
  const due = [...groups].filter(([person]) => !(mark.get('applydesk-digest-at:' + person) > applydeskHoursAgo(at, APPLYDESK_DIGEST_HOURS)));
  for (const [person, theirs] of due.slice(0, WORK_DIGESTS)) {
    const some = theirs.slice(0, APPLYDESK_DIGEST_ITEMS), last = some.at(-1).arrived;
    if (await applydeskTeamMail(env, person, ...applydeskDigestMail(env, some), 'applydesk-digest:' + person + ':' + last) === 'failed') continue;
    await batch(db, [['at', at], ['seen', last]].map(([name, value]) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, 'applydesk-digest-' + name + ':' + person, value, at)));
    told += some.length;
  }
  return told;
}

// ---------- What one teammate set, and the values for everybody ----------

// Who may cover for somebody: everybody whose role allows the same work.
const workMayCover = (team, email) => [...team.people.values()].filter((person) => person.email !== email && WORK_RIGHTS.every((right) => !roleCan(team.people.get(email).role).includes(right) || roleCan(person.role).includes(right))).map((person) => person.email);
// Which of them are away now or later, so nobody is chosen who is not there.
const workCoverAway = (team, email) => Object.fromEntries(workMayCover(team, email).map((who) => [who, team.people.get(who).away || team.people.get(who).next]).filter(([, days]) => days).map(([who, { from, until }]) => [who, { from, until }]));
// Days that are over are not shown and not kept: with them in the boxes, somebody who enters only a new last day would be away from the old first one.
const workPersonView = (row, team, email, can) => ({ email, version: row?.version || 0, ...(row?.away_until >= team.today ? { awayFrom: row.away_from, awayUntil: row.away_until } : { awayFrom: null, awayUntil: null }), cover: row?.cover_email ?? null, limit: row?.daily_limit ?? null,
  mail: row && row.daily_mail !== null ? row.daily_mail === 1 : null, everybody: { limit: team.settings.roleLimit, mail: team.settings.mail, mailHour: team.settings.mailHour }, mayCover: workMayCover(team, email), coverAway: workCoverAway(team, email), mayLimit: can.includes('settings') });
const WORK_STALE = 'These settings changed since you opened them. The newer ones are shown now.';
async function workPersonRoute(request, env, user, can, email) {
  if (email && email !== user.email && !can.includes('settings')) fail(403, 'Only an owner opens the settings of a colleague.');
  const team = await workTeam(env), row = team.rows.get(email);
  if (!team.people.has(email)) fail(404, 'This person is not on the team.');
  if (request.method === 'GET') return json(workPersonView(row, team, email, can));
  if (request.method !== 'PATCH') fail(405, 'Use GET or PATCH for the settings of a teammate.');
  const { version, ...input } = await readJson(request, 2048), old = workPersonView(row, team, email, can), next = { ...old };
  if (!Number.isInteger(version)) fail(422, 'Send the version you last saw.');
  for (const [key, value] of Object.entries(input)) {
    if (key === 'awayFrom' || key === 'awayUntil') next[key] = crmDay(value, key === 'awayFrom' ? 'The first day away' : 'The last day away');
    else if (key === 'cover') next.cover = value ? cleanEmail(value) || '' : null;
    else if (key === 'limit') {
      if (!can.includes('settings')) fail(403, 'Only an owner changes how many roles a day.');
      if (value !== null && !WORK_CHOICES.roleLimit(value)) fail(422, 'Roles a day: as everybody, no limit, or 5 to 30.');
      next.limit = value;
    } else if (key === 'mail') {
      if (value !== null && typeof value !== 'boolean') fail(422, 'The morning email is on, off or as for everybody.');
      next.mail = value;
    } else fail(422, 'Choose a listed setting.');
  }
  const { awayFrom, awayUntil, cover } = next;
  if (!awayFrom !== !awayUntil) fail(422, 'Choose the first and the last day away.');
  if (awayFrom && awayFrom > awayUntil) fail(422, 'The last day away must be on or after the first.');
  if (awayFrom && ((awayFrom !== old.awayFrom && awayFrom < team.today) || (awayUntil !== old.awayUntil && awayUntil < team.today))) fail(422, 'Choose days from today on.');
  if (cover !== null && cover !== old.cover && !old.mayCover.includes(cover)) fail(422, cover === email ? 'Somebody else has to cover.' : 'Choose somebody from the team who may do the same work.');
  const changed = ['awayFrom', 'awayUntil', 'cover', 'limit', 'mail'].filter((key) => next[key] !== old[key]);
  const stale = (current) => json({ error: WORK_STALE, current: workPersonView(current, team, email, can) }, 409);
  if (version !== old.version) return stale(row);
  if (!changed.length) return json(old);
  const at = now(), db = env.DB;
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO staff_people (email, away_from, away_until, cover_email, daily_limit, daily_mail, updated_by, updated_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE ?9 = COALESCE((SELECT version FROM staff_people WHERE email = ?1), 0)
      ON CONFLICT(email) DO UPDATE SET away_from = excluded.away_from, away_until = excluded.away_until, cover_email = excluded.cover_email, daily_limit = excluded.daily_limit,
        daily_mail = excluded.daily_mail, version = version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at RETURNING *`,
    email, awayFrom, awayUntil, cover, next.limit, next.mail === null ? null : Number(next.mail), user.email, at, version),
    workLog(db, user, 'Work settings of a teammate changed', email, at, { details: { changed }, afterWrite: true }),
  ]);
  return saved.results?.length ? json(workPersonView(saved.results[0], team, email, can)) : stale(await stmt(db, 'SELECT * FROM staff_people WHERE email = ?1', email).first());
}

// The order in which a teammate has put the pages of their own menu (dist/staff-menu.js), or null for the standard one. It stands in the same row
// as the settings above, and is nobody else's: a save here leaves their version alone, so an open form of those settings is not out of date.
const MENU_PAGE = /^[a-z][a-z-]{0,29}$/;
async function workMenuRoute(request, env, user) {
  if (request.method !== 'PUT') fail(405, 'Use PUT to save the order of the menu.');
  const { pages, ...more } = await readJson(request, 2048);
  const listed = Array.isArray(pages) && pages.length > 0 && pages.length <= 40 && pages.every((page) => typeof page === 'string' && MENU_PAGE.test(page)) && new Set(pages).size === pages.length;
  if (Object.keys(more).length || !(pages === null || (listed && pages.join().length <= 400))) fail(422, 'Send the pages of the menu, each of them once.');
  await stmt(env.DB, `INSERT INTO staff_people (email, menu, version, updated_by, updated_at) VALUES (?1, ?2, 0, ?1, ?3)
    ON CONFLICT(email) DO UPDATE SET menu = excluded.menu`, user.email, pages && pages.join(), now()).run();
  return json({ menu: pages });
}
// The animal a teammate chose as their picture (dist/staff-animals.js). Everybody on the team sees it, and only the own one can be changed.
const WORK_ANIMALS = ['fox', 'cat', 'dog', 'panda', 'lion', 'tiger', 'bear', 'koala', 'owl', 'penguin', 'rabbit', 'frog'];
// They come with the log-in (account-auth.mjs), so the pages do not ask for them. Somebody who left the team is not among them.
const teamAnimals = async (env, user) => JSON.parse((await accountStanding.of(env, user)).animals || '{}');
async function workAnimalRoute(request, env, user) {
  if (request.method !== 'PUT') fail(405, 'Use PUT for your picture.');
  const { animal, ...more } = await readJson(request, 256);
  if (Object.keys(more).length || !(animal === null || WORK_ANIMALS.includes(animal))) fail(422, 'Choose one of the listed animals.');
  await stmt(env.DB, `INSERT INTO staff_people (email, animal, version, updated_by, updated_at) VALUES (?1, ?2, 0, ?1, ?3)
    ON CONFLICT(email) DO UPDATE SET animal = excluded.animal`, user.email, animal, now()).run();
  return json({ animal });
}
const workMenuOf = async (env, user) => (await accountStanding.of(env, user)).menu?.split(',') ?? null; // read with the log-in (account-auth.mjs)

const WORK_CHOICE_TEXTS = { roleDays: 'A role is due the same day or after 1, 2 or 3 working days.', messageDays: 'A message is due the same day or after 1 or 2 working days.', daysOff: 'Choose the days off, and leave at least one working day.',
  roleLimit: 'Roles a day: no limit, or 5 to 30.', mail: 'The morning email is on or off.', mailHour: 'The morning email goes at 8, 9 or 10 in the morning.', needsMail: 'The email for roles that need a person is on or off.' };
async function workSettingsRoute(request, env, user) {
  const db = env.DB;
  const read = async () => { const row = await stmt(db, "SELECT value, updated_at FROM crm_settings WHERE key = 'work'").first(); return { settings: workSettingsOf(row?.value), version: row?.updated_at || '' }; };
  if (request.method === 'GET') return json(await read());
  if (request.method !== 'PATCH') fail(405, 'Use GET or PATCH for these settings.');
  const { version, ...input } = await readJson(request, 2048), keys = Object.keys(input);
  if (typeof version !== 'string') fail(422, 'Send the version you last saw.');
  if (!keys.length) fail(422, 'Nothing to change.');
  for (const key of keys) if (!Object.hasOwn(WORK_CHOICES, key) || !WORK_CHOICES[key](input[key])) fail(422, Object.hasOwn(WORK_CHOICE_TEXTS, key) ? WORK_CHOICE_TEXTS[key] : 'Choose a listed setting.');
  if (input.daysOff) input.daysOff.sort((a, b) => a - b);
  const old = await read(), next = { ...old.settings, ...input }, at = now(), stale = (current) => json({ error: WORK_STALE, current }, 409);
  if (old.version !== version) return stale(old);
  if (JSON.stringify(next) === JSON.stringify(old.settings)) return json(old);
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO crm_settings (key, value, updated_by, updated_at) SELECT 'work', ?1, ?2, ?3 WHERE ?4 = COALESCE((SELECT updated_at FROM crm_settings WHERE key = 'work'), '')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at RETURNING updated_at`, JSON.stringify(next), user.email, at, version),
    workLog(db, user, 'Team work settings changed', 'work', at, { details: { changed: keys }, afterWrite: true }),
  ]);
  return saved.results?.length ? json({ settings: next, version: at }) : stale(await read());
}

// ---------- The routes ----------
async function workRoute(request, env, url, user) {
  if (url.pathname !== '/api/staff/work' && !url.pathname.startsWith('/api/staff/work/')) return null;
  const path = url.pathname.slice('/api/staff/work'.length), role = await operationsRole(env, user), can = roleCan(role), get = request.method === 'GET';
  const need = (right) => { if (!can.includes(right)) fail(403, 'Your team role does not include this.'); };
  if (path === '') { need('tasks'); return get ? workMine(env, user, role, url.searchParams) : fail(405, 'Use GET to read the work.'); }
  user.tracked = true; // A change here writes its own lines, and a request that changes nothing writes none.
  if (path === '/settings') { need(get ? 'tasks' : 'settings'); return workSettingsRoute(request, env, user); }
  if (path === '/menu') { need('tasks'); return workMenuRoute(request, env, user); }
  if (path === '/animal') { need('tasks'); return workAnimalRoute(request, env, user); }
  if (path.startsWith('/people/')) { need('tasks'); return workPersonRoute(request, env, user, can, cleanEmail(decodePath(path.slice(8)))); }
  const post = () => { if (request.method !== 'POST') fail(405, 'Use POST to give work.'); };
  if (path === '/assign') { need('tasks'); post(); return workAssignRoute(request, env, user, can); }
  if (path === '/status') { need('tasks'); post(); return workStatusRoute(request, env, user, can); }
  if (path === '/leads') { need('ops'); post(); return workLeadsRoute(request, env, user); }
  if (path === '/share') { need('tasks-all'); need('ops'); post(); return workShareRoute(request, env, user); }
  if (path === '/history') { need('tasks'); return get ? workStory(env, user, can, url.searchParams) : fail(405, 'Use GET to read what happened.'); }
  if (path === '/board') { need('tasks'); return get ? workBoard(env, user, role, url.searchParams) : fail(405, 'Use GET to read the board.'); }
  if (path === '/team') { need('tasks-all'); return get ? workTeamView(env) : fail(405, 'Use GET to read the work of the team.'); }
  fail(404, 'This page was not found.');
}
