// Who does what (migration 0049, docs/OPERATIONS.md: Team work). Each customer has one lead. A piece of work may have a person of its own;
// without one it is the lead's, and without a lead it is on the shared list. This is worked out each time a screen asks and never copied, so
// new work is with the right person at once and all screens give the same answer. No customer ever sees a name from here.
//   GET /api/staff/work          my work. ?person=shared the shared list, ?person=<email> a colleague's (owners and admins),
//                                ?customers=a,b only these customers again (up to 20), ?kinds=website,call,chat,task only these kinds again
//   GET /api/staff/work/team     what everybody has, and what nobody has (owners and admins)
// A person with the role "bookings" gets website messages, WhatsApp chats and their own tasks, and nothing about a role, a customer or a lead.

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
const WORK_GROUPS = { role: 'ops', support: 'ops', call: 'ops', 'follow-up': 'ops', draft: 'ops', service: 'ops', website: 'desk', chat: 'desk', task: 'task' };
const WORK_NEED = { ops: 'ops', desk: 'bookings', task: 'tasks' };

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
    // A task may be read by its own person and by those who see every task, so only one of them can cover it.
    return [email, cover && !cover.away && roleCan(cover.role).includes(group === 'task' ? 'tasks-all' : need) ? cover.email : null];
  }))]));
  return { today, settings, people, does, assignMail: crmSettingOf('tasks', saved.get('tasks') ?? null).assignMail };
}
// The one place that says who has an item: its own person or who covers for them, else the lead of its customer or who covers for the lead,
// else nobody, which is the shared list. The queries below follow the same rule (workBelongs).
const workPerson = (own, lead, kind, team) => (own && team.does[WORK_GROUPS[kind]].get(own)) || (lead && team.does.ops.get(lead)) || null;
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
const WORK_OVER = "(m.decision = 'declined' OR m.withdrawn_at IS NOT NULL OR m.closed_at IS NOT NULL)";
const workHot = (since) => `(${since} < :message_soon) + (${since} < :message_late)`;

// Each kind of work: who its own person is, which rows are open, and how it is told. hot: 2 late, 1 today, 0 later. The plus signs and the
// CROSS JOINs keep SQLite from reading all old rows. of: its column with the customer, where that is not c.id. most: how many are sent; the counts are of all.
const WORK_KINDS = {
  role: { own: 'q.assignee_email', most: 300, order: "stopped, hot DESC, step <> 'needs-person', COALESCE(due, since)",
    what: () => `q.match_id AS id, m.role || ' at ' || m.company AS title, q.state AS step, q.reason, q.due_on AS due, q.state_at AS since,
      CASE WHEN q.taken_at > :cut THEN q.taken_by END AS taken, q.taken_at AS takenAt,
      CASE WHEN q.due_on IS NOT NULL THEN (q.due_on <= :today) + (q.due_on < :today) ELSE (q.state_at < :role_soon) + (q.state_at < :role_late) END AS hot,
      ${WORK_OVER} OR q.candidate_id NOT ${workIn('may')} AS stopped`,
    from: (rows) => `${rows ? `(${rows}) r CROSS JOIN applydesk_queue q ON q.match_id = r.match_id` : 'applydesk_queue q'} CROSS JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id`,
    where: `q.state IN ${WORK_OPEN} AND ${workNotLeaving('q.candidate_id')}` },
  support: { own: 's.assignee_email', of: 's.candidate_id', most: 100, what: () => `s.id, substr(s.message, 1, 140) AS title, s.created_at AS since, ${workHot('s.created_at')} AS hot`,
    from: () => 'support_messages s JOIN candidates c ON c.id = s.candidate_id', where: 's.replied_at IS NULL AND s.reply IS NULL' },
  website: { own: 'e.assignee_email', most: 100, what: () => `e.id, substr(e.message, 1, 140) AS title, e.customer_name AS who, e.created_at AS since, ${workHot('e.created_at')} AS hot`,
    from: () => 'public_enquiries e LEFT JOIN candidates c ON c.email = e.reply_email COLLATE NOCASE', where: "e.workflow_status = 'new' AND +e.spam_status <> 'spam'" },
  // The first condition is that of the index, the second says which ones. A call whose outcome nobody saved is late an hour after it began.
  call: { own: 'k.assignee_email', of: 'k.candidate_id', most: 50, what: () => 'k.id, k.kind AS step, k.name AS who, k.starts_at AS since, k.meet_url AS link, CASE WHEN k.starts_at < :call_late THEN 2 ELSE k.starts_at < :day_end END AS hot',
    from: () => 'intro_calls k LEFT JOIN candidates c ON c.id = k.candidate_id', where: "k.status IN ('booked', 'done') AND k.status = 'booked' AND k.starts_at >= :call_from AND k.starts_at < :call_until" },
  chat: { own: 'w.assigned_to', most: 50, what: () => 'w.id, w.handoff_reason AS title, w.name AS who, w.state AS step, w.last_in_at AS since, w.version, 1 AS hot',
    from: () => 'wa_chats w LEFT JOIN (SELECT NULL AS id, NULL AS lead_email) c', where: "w.state IN ('waiting', 'human')" },
  // A task the software made for a role that needs a person is left out: the role stands for it.
  task: { own: 't.assignee_email', of: 't.candidate_id', most: 200, what: () => `t.id, t.title, t.status AS step, t.priority, t.due_on AS due, t.created_at AS since, t.updated_at AS version, (COALESCE(t.due_on, '9') <= :today) + (COALESCE(t.due_on, '9') < :today) AS hot`,
    from: () => 'staff_tasks t LEFT JOIN candidates c ON c.id = t.candidate_id',
    where: "t.status IN ('todo', 'doing', 'waiting') AND t.id NOT IN (SELECT task_id FROM applydesk_queue WHERE state = 'needs-person' AND task_id IS NOT NULL)" },
  // The last three have no person of their own: they are the lead's.
  'follow-up': { own: 'NULL', of: 'm.candidate_id', most: 100, what: () => "a.id, m.role || ' at ' || m.company AS title, m.id AS role, a.follow_up_on AS due, a.follow_up_on AS since, 1 + (a.follow_up_on < :today) AS hot",
    from: (rows) => (rows ? 'matches m CROSS JOIN applications a ON a.match_id = m.id' : 'applications a CROSS JOIN matches m ON m.id = a.match_id') + ' CROSS JOIN candidates c ON c.id = m.candidate_id',
    where: `a.follow_up_on <= :today AND a.follow_up_on <> '' AND +a.status IN ('submitted', 'interview') AND ${workNotLeaving('m.candidate_id')}` },
  draft: { own: 'NULL', of: 'd.candidate_id', most: 50, what: () => `d.id, d.subject AS title, d.kind AS step, d.created_at AS since, ${workHot('d.created_at')} AS hot`,
    from: () => 'mail_drafts d LEFT JOIN candidates c ON c.id = d.candidate_id', where: `d.state = 'draft' AND ${workNotLeaving('d.candidate_id')}` },
  service: { own: 'NULL', most: 50, what: () => "x.candidate_id || ':' || x.service AS id, x.service AS step, x.updated_at AS since, 0 AS hot",
    from: () => 'candidates c CROSS JOIN service_deliverables x ON x.candidate_id = c.id', where: `x.status = 'in_progress' AND ${workNotLeaving('c.id')}` },
};
const WORK_NAMES = 'LEFT JOIN candidate_profiles p ON p.candidate_id = c.id';
// Which roles, by the shortest way to them: those of the people whose work this is, those of their customers, and those this person has open.
const WORK_MY_ROLES = `SELECT match_id FROM applydesk_queue WHERE assignee_email ${workIn('mine_ops')} AND state IN ${WORK_OPEN}
  UNION SELECT o.match_id FROM candidates l CROSS JOIN applydesk_queue o ON o.candidate_id = l.id AND o.state IN ${WORK_OPEN} WHERE l.lead_email ${workIn('mine_ops')} AND (o.assignee_email IS NULL OR o.assignee_email NOT ${workIn('does_ops')})
  UNION SELECT match_id FROM applydesk_queue WHERE taken_by = :me AND taken_at > :cut AND state IN ${WORK_OPEN}`;
const WORK_THEIR_ROLES = `SELECT match_id FROM applydesk_queue WHERE candidate_id ${workIn('customers')} AND state IN ${WORK_OPEN}`;

// The open items of one kind that a person has (or the shared list), the most urgent first, with the counts of all beside them. A role this
// person has open now although it is somebody else's stands in the list and in no count.
function workList(kind, { shared = false, customers = false } = {}) {
  const { own, of = 'c.id', most, what, from, where, order } = WORK_KINDS[kind], group = WORK_GROUPS[kind], role = kind === 'role';
  const place = (shared ? workShared : workBelongs)(own, group), only = customers ? ` AND ${of} ${workIn('customers')}` : '';
  const rows = !role ? customers : shared ? null : customers ? WORK_THEIR_ROLES : WORK_MY_ROLES;
  const inner = `SELECT ${what()}, ${own} AS own, ${workCustomer()}, ${role && !shared ? place : '1'} AS mine FROM ${from(rows)} ${WORK_NAMES}
    WHERE ${where}${role && !shared ? customers ? ` AND (${place} OR (q.taken_by = :me AND q.taken_at > :cut))` : '' : ' AND ' + place}${only}`;
  const open = role ? 'mine AND NOT stopped' : 'mine';
  return `WITH w AS MATERIALIZED (${inner}) SELECT *, SUM(${open}) OVER () AS allOpen, SUM((${open}) AND hot = 2) OVER () AS allLate, SUM((${open}) AND hot = 1) OVER () AS allSoon, ${role ? 'SUM(mine AND stopped) OVER ()' : '0'} AS allStopped
    FROM w ORDER BY ${order || 'hot DESC, since'}, id LIMIT ${most}`;
}
// The same rows, only counted, for everybody: by own person and lead, and roles by customer too. dueOn: also how many roles are due that day.
function workCounted(kind) {
  const { own, what, from, where } = WORK_KINDS[kind], role = kind === 'role';
  return `SELECT ${role ? 'customer, name,' : ''} own, lead, SUM(${role ? 'NOT stopped' : '1'}) AS open, SUM(${role ? 'NOT stopped AND ' : ''}hot = 2) AS late, SUM(${role ? 'NOT stopped AND ' : ''}hot = 1) AS soon, SUM(${role ? 'stopped' : '0'}) AS stopped
    FROM (SELECT ${what()}, ${own} AS own, ${role ? workCustomer() : 'c.lead_email AS lead'} FROM ${from(null)} ${role ? WORK_NAMES : ''} WHERE ${where}) GROUP BY ${role ? 'customer, ' : ''}own, lead`;
}
// What each person finished today.
const WORK_DONE = {
  role: 'SELECT recorded_by AS person, COUNT(*) AS n FROM applications WHERE created_at >= :day_start AND recorded_by IS NOT NULL GROUP BY +recorded_by',
  task: "SELECT assignee_email AS person, COUNT(*) AS n FROM staff_tasks WHERE done_at >= :day_start AND +status = 'done' AND assignee_email IS NOT NULL GROUP BY +assignee_email",
  support: 'SELECT actor_email AS person, COUNT(DISTINCT message_id) AS n FROM support_replies WHERE created_at >= :day_start AND actor_email IS NOT NULL GROUP BY +actor_email',
  website: 'SELECT replied_by AS person, COUNT(*) AS n FROM public_enquiries WHERE created_at >= :month_ago AND replied_at >= :day_start AND replied_by IS NOT NULL GROUP BY +replied_by',
};

// The values of all questions. me: whose list it is.
function workValues(team, me = null, customers = null) {
  const { today, settings } = team, at = Date.now(), before = (hours) => new Date(at - hours * 3600000).toISOString();
  const role = workDays(today, settings.roleDays, settings.daysOff), message = workDays(today, settings.messageDays, settings.daysOff);
  const lists = Object.entries(team.does).flatMap(([group, does]) => [['mine_' + group, JSON.stringify([...does].filter(([, who]) => who && who === me).map(([email]) => email))],
    ['does_' + group, JSON.stringify([...does].filter(([, who]) => who).map(([email]) => email))]]);
  return { ...Object.fromEntries(lists), me, today, cut: takeCutoff(), role_soon: role.soon, role_late: role.late, message_soon: message.soon, message_late: message.late,
    day_start: dublinToUtc(today, 0, 0).toISOString(), day_end: dublinToUtc(crmNextDay(today), 0, 0).toISOString(), month_ago: before(30 * 24), call_late: before(1), call_from: before(14 * 24), call_until: before(-7 * 24),
    customers: customers && JSON.stringify(customers), may: team.may && JSON.stringify([...team.may].filter(([, may]) => may.ok).map(([id]) => id)) };
}

// ---------- My work, a colleague's, and the shared list ----------
// A row as the screens get it. For somebody who may not open customers nothing says whose customer it is about.
function workItem(kind, row, team, me, full) {
  const { settings, does } = team, first = row.own && does[WORK_GROUPS[kind]].get(row.own), person = workPerson(row.own, row.lead, kind, team);
  const days = { role: settings.roleDays, support: settings.messageDays, website: settings.messageDays, draft: settings.messageDays }[kind];
  const came = row.since && row.since.length > 10 ? todayInDublin(Date.parse(row.since)) : row.since;
  const item = { kind, id: row.id, customer: full && row.customer ? { id: row.customer, name: row.name } : null, title: kind === 'service' ? DELIVERABLES.get(row.step) || row.step : row.title,
    due: row.due ?? (days === undefined ? kind === 'call' ? came : null : workDue(came, days, settings.daysOff)), when: ['later', 'today', 'late'][row.hot], since: row.since, own: row.own ?? null,
    why: !person ? 'shared' : person !== me ? 'held' : first ? first === row.own ? 'own' : 'cover' : person === row.lead ? 'lead' : 'cover' };
  if (full) item.lead = row.lead ?? null;
  // Why nobody has it. Without the right to open customers a lead is not named.
  if (!person) item.nobody = workNobody(row.own, full ? row.lead : null, team);
  if (row.taken) item.held = { by: row.taken, until: new Date(Date.parse(row.takenAt) + TAKE_MS).toISOString() };
  for (const key of ['step', 'reason', 'who', 'link', 'version', 'priority', 'role']) if (row[key] !== undefined && row[key] !== null) item[key] = row[key];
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
  const can = roleCan(role), full = can.includes('ops');
  const ids = [...new Set((asked.get('customers') || '').split(',').filter(Boolean))], again = [...new Set((asked.get('kinds') || '').split(',').filter(Boolean))];
  if (ids.length > 20) fail(422, 'Ask for up to 20 customers at a time.');
  if (again.some((kind) => !WORK_AGAIN_KINDS.includes(kind))) fail(422, 'Choose kinds from: ' + WORK_AGAIN_KINDS.join(', ') + '.');
  if (ids.length && again.length) fail(422, 'Ask for customers or for kinds, not for both.');
  if (ids.length && !full) fail(403, 'Your team role does not include this.');
  const shared = asked.get('person') === 'shared', me = shared ? null : asked.get('person') ? cleanEmail(asked.get('person')) : user.email;
  if (!shared && me !== user.email && !can.includes('tasks-all')) fail(403, 'Your team role does not include this.');
  const team = await workTeam(env, ids.length ? ids : !again.length && full);
  const person = team.people.get(me);
  if (!shared && !person) fail(404, 'This person is not on the team.');
  // The shared list holds what the reader may do, a person's list what that person may do.
  const may = roleCan(shared ? role : person.role);
  const kinds = Object.keys(WORK_KINDS).filter((kind) => may.includes(shared && kind === 'task' ? 'tasks-all' : WORK_NEED[WORK_GROUPS[kind]]) && (!again.length || again.includes(kind)) && !(ids.length && kind === 'chat'));
  const values = workValues(team, me, ids.length ? ids : null), { list } = readTogether(env.DB), part = ids.length || again.length;
  const [rows, done] = await Promise.all([Promise.all(kinds.map((kind) => list(...workQuery(workList(kind, { shared, customers: Boolean(ids.length) }), values)))),
    shared || part ? [] : Promise.all(Object.entries(WORK_DONE).map(async ([kind, sql]) => [kind, (await list(...workQuery(sql, values))).find((row) => row.person === me)?.n || 0]))]);
  const counts = { late: 0, today: 0, open: 0, stopped: 0, ...(shared || part ? {} : { done: done.reduce((sum, [, n]) => sum + n, 0) }), kinds: {} };
  const items = [], more = [];
  kinds.forEach((kind, index) => {
    const [first] = rows[index];
    if (!first) return;
    counts.late += first.allLate; counts.today += first.allSoon; counts.open += first.allOpen; counts.stopped += first.allStopped;
    if (first.allOpen) counts.kinds[kind] = first.allOpen;
    const shown = rows[index].filter((row) => !row.stopped);
    if (shown.filter((row) => row.mine).length < first.allOpen) more.push(kind);
    items.push(...shown.map((row) => workItem(kind, row, team, me, full && may.includes('ops'))));
  });
  const answer = { today: team.today, counts, more, items: workOrder(items) };
  if (shared || part) return json({ ...answer, person: me ?? 'shared' });
  const roles = rows[kinds.indexOf('role')]?.[0];
  return json({ ...answer, person: me, me: { email: me, away: person.away, next: person.next, covers: [...new Set(Object.values(team.does).flatMap((does) => [...does].filter(([email, who]) => who === me && email !== me).map(([email]) => email)))],
    ...(may.includes('ops') ? { limit: person.limit, rolesToday: done.find(([kind]) => kind === 'role')[1] + (roles ? roles.allLate + roles.allSoon : 0) } : {}) } });
}

// ---------- The team ----------
// Customers with a paid service that still runs, by lead. A customer without one needs no lead.
const WORK_LED = `SELECT c.lead_email AS lead, COUNT(*) AS n FROM candidates c WHERE c.id IN (SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= :today) AND ${workNotLeaving('c.id')} GROUP BY c.lead_email`;
const WORK_GROUPS_SHOWN = 40; // customers in one column of the team view, the latest first
async function workTeamView(env) {
  const team = await workTeam(env, true), values = workValues(team), { list } = readTogether(env.DB);
  const kinds = Object.keys(WORK_KINDS), ask = (sql) => list(...workQuery(sql, values));
  const [rows, done, led] = await Promise.all([Promise.all(kinds.map((kind) => ask(workCounted(kind)))), Promise.all(Object.entries(WORK_DONE).map(async ([kind, sql]) => [kind, await ask(sql)])), ask(WORK_LED)]);
  const column = () => ({ customers: 0, open: 0, late: 0, today: 0, stopped: 0, done: 0, rolesToday: 0, kinds: {}, groups: new Map() });
  const columns = new Map([...team.people.keys(), null].map((email) => [email, column()]));
  kinds.forEach((kind, index) => {
    for (const row of rows[index]) {
      const person = workPerson(row.own, row.lead, kind, team), to = columns.get(person);
      to.open += row.open; to.late += row.late; to.today += row.soon; to.stopped += row.stopped;
      if (row.open) to.kinds[kind] = (to.kinds[kind] || 0) + row.open;
      if (kind !== 'role' || !row.open) continue;
      to.rolesToday += row.late + row.soon;
      const group = to.groups.get(row.customer) || { customer: { id: row.customer, name: row.name }, roles: 0, late: 0, today: 0, why: person ? person === row.lead ? 'lead' : person === row.own ? 'own' : 'cover' : 'shared' };
      group.roles += row.open; group.late += row.late; group.today += row.soon;
      to.groups.set(row.customer, group);
    }
  });
  for (const [kind, people] of done) for (const { person, n } of people) if (columns.has(person)) { columns.get(person).done += n; if (kind === 'role') columns.get(person).rolesToday += n; }
  for (const { lead, n } of led) columns.get(columns.has(lead) ? lead : null).customers += n;
  const shown = ({ groups, ...rest }) => ({ ...rest, groups: [...groups.values()].sort((a, b) => b.late - a.late || b.today - a.today || b.roles - a.roles || (a.customer.id < b.customer.id ? -1 : 1)).slice(0, WORK_GROUPS_SHOWN), groupsMore: Math.max(0, groups.size - WORK_GROUPS_SHOWN) });
  const { done: _, rolesToday: __, ...none } = shown(columns.get(null));
  return json({ today: team.today, people: [...team.people.values()].map(({ email, role, away, next, limit }) => ({ email, role, away, next, limit, ...shown(columns.get(email)) })), none });
}

// ---------- The routes ----------
async function workRoute(request, env, url, user) {
  if (url.pathname !== '/api/staff/work' && !url.pathname.startsWith('/api/staff/work/')) return null;
  const path = url.pathname.slice('/api/staff/work'.length), role = await operationsRole(env, user), can = roleCan(role), get = request.method === 'GET';
  const need = (right) => { if (!can.includes(right)) fail(403, 'Your team role does not include this.'); };
  if (path === '') { need('tasks'); return get ? workMine(env, user, role, url.searchParams) : fail(405, 'Use GET to read the work.'); }
  if (path === '/team') { need('tasks-all'); return get ? workTeamView(env) : fail(405, 'Use GET to read the work of the team.'); }
  fail(404, 'This page was not found.');
}

// What waits for the team, counted from rows that are read already, so it costs no call. customers: as engineOverview (engine-staff.mjs)
// gives them. Each customer is in one of running, paused, ready and blocked. Running means that work is done for them: a missing answer does
// not stop that, a service that is off or has ended does. needsPerson is a count of roles, like toDecide.
function teamWorkTotals(customers) {
  const count = (test) => customers.filter(test).length, sum = (name) => customers.reduce((total, row) => total + row[name], 0);
  const place = (row) => row.running && !['service-off', 'service-ended'].includes(row.state) ? 'running' : ['paused', 'ready'].includes(row.state) ? row.state : 'blocked';
  const at = (name) => count((row) => place(row) === name);
  return { running: at('running'), paused: at('paused'), ready: at('ready'), blocked: at('blocked'),
    toDecide: sum('toDecide'), toApply: sum('toApply'), needsPerson: sum('needsPerson'), failed: count((row) => row.lastRun?.state === 'failed' && !row.now), silent: count((row) => row.now?.silent), factsToCheck: count((row) => row.facts === 'check') };
}
