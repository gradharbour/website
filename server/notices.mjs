// The bell of Operations: what somebody else did that this teammate wants to know (docs/OPERATIONS.md, Team work). The lines are written by
// triggers of migration 0054, in the same step as the change they tell: work given, taken away or with a new day, a comment, work that is done, a
// message or an interview of a customer whose lead this person is or covers for. They hold numbers of records only. The words are made here, when
// the list is read, so no name of a customer is kept twice. Never an email for a line of the bell.
//   GET /api/staff/notices             the newest 20, ?before= the older ones: { items: [{ id, at, kind, text, title, body, read, open }], more, fresh, alerts, writes }
//   POST /api/staff/notices/read       { ids: [...] }, or { all: <id of the newest line that was seen> }
//   GET /api/staff/notices/news        the news of the last 60 days with who has read it (owners and admins)
//   POST /api/staff/notices/news       { title, text, to }: to is one address, or empty for everybody
//   DELETE /api/staff/notices/news/:id the writer, or an owner, takes it back
const NOTICE_ROWS = 20;
const NOTICE_MOST = 100; // a bell shows 99 at most
const NOTICE_NEWS = 20;

// A line is shown only while its reader may open what it is about: a task that is deleted, or somebody else's when the role sees only its own,
// has none, nor has one record that was archived or deleted (data-page.mjs). Customers, messages and calls are for 'ops', website messages and chats for 'bookings'. Somebody with "Applications" gets a line about one
// role while they may work on it (apply-level.mjs), and hears of several, or of one that was taken, without which. The number on the bell counts with
// the same condition. scope: what applyScope says for such a person, or null. place: where its value stands in the question.
async function noticeSight(env, user) {
  const can = roleCan(await operationsRole(env, user));
  return { can, scope: applyOnly(can) ? applyScope(await workTeam(env), user.email) : null };
}
const noticeRole = ([text], place, which) => `EXISTS (SELECT 1 FROM applydesk_queue q WHERE ${which} AND ${QUEUE_SHOWN} AND ${text.replaceAll('??', '?' + place)})`;
const NOTICE_TABLES = { task: 'staff_tasks', support: 'support_messages', website: 'public_enquiries', call: 'intro_calls', chat: 'wa_chats' };
const noticeUsed = `(n.many > 1 OR CASE n.ref_kind ${Object.entries(NOTICE_TABLES).map(([kind, table]) => `WHEN '${kind}' THEN (SELECT shelf FROM ${table} WHERE id = n.ref_id)`).join(' ')} END IS NULL)`;
const noticeShown = ({ can, scope }, place) => `${noticeUsed} AND (n.kind <> 'comment' AND n.ref_kind <> 'task' OR n.many > 1 OR n.kind = 'taken' OR EXISTS (SELECT 1 FROM staff_tasks t WHERE t.id = n.ref_id${can.includes('tasks-all') ? '' : ' AND t.assignee_email = n.email'}))`
  + (can.includes('ops') ? '' : ` AND n.kind NOT IN ('message', 'interview') AND (n.ref_kind IN ('task', ${can.includes('bookings') ? "'website', 'chat', " : ''}'work', '')${scope ? ` OR (n.ref_kind = 'role' AND (n.many > 1 OR n.kind = 'taken' OR ${noticeRole(scope, place, 'q.match_id = n.ref_id')}))` : ''})`);
// Whether a line may name its customer, and its role: always for 'ops', else only of a role this person may work on.
const noticeNames = ({ can, scope }, place) => can.includes('ops') ? '1' : !scope ? '0' : `(n.ref_kind = 'role' AND ${noticeRole(scope, place, 'q.candidate_id = n.candidate_id AND (n.many > 1 OR q.match_id = n.ref_id)')})`;
const noticeCount = (sight) => `SELECT COUNT(*) AS n FROM (SELECT 1 FROM staff_notices n WHERE n.email = ?1 AND n.read_at IS NULL AND ${noticeShown(sight, 2)} LIMIT ${NOTICE_MOST})`;
const noticeCounted = (sight, user) => [noticeCount(sight), user.email, ...queueScope(sight.scope)]; // the question of the number, with its values

const NOTICE_WORDS = { role: 'role', support: 'message', website: 'website message', call: 'call', task: 'task', chat: 'WhatsApp chat', customer: 'customer' };
const noticeDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
// "5 roles of Mary Example", "the task “Call back”", "Data Analyst at Example Ltd for Mary Example".
function noticeAbout(row) {
  const { ref_kind: kind, many, customer } = row;
  if (many > 1) return many + ' ' + NOTICE_WORDS[kind] + 's' + (customer && kind !== 'customer' ? ' of ' + customer : '');
  if (kind === 'role') return row.role ? row.role + ' at ' + row.company + (customer ? ' for ' + customer : '') : 'a role' + (customer ? ' of ' + customer : '');
  if (kind === 'task') return row.task ? 'the task “' + row.task + '”' : 'a task';
  if (kind === 'call') return row.caller ? 'the call with ' + row.caller : 'a call';
  if (kind === 'website') return row.visitor ? 'the website message of ' + row.visitor : 'a website message';
  if (kind === 'chat') return row.chat ? 'the WhatsApp chat with ' + row.chat : 'a WhatsApp chat';
  return 'a message' + (customer ? ' of ' + customer : '');
}
function noticeText(row) {
  const who = row.by_email ? workName(row.by_email) : '', about = noticeAbout(row), due = row.due_on ? noticeDay(row.due_on) : '';
  if (row.kind === 'message') return (row.customer || 'A customer') + ' wrote a message';
  if (row.kind === 'comment') return who + ' wrote a comment on ' + about;
  if (row.kind === 'day') return due ? who + ' set ' + due + ' for ' + about : who + ' took the day off ' + about;
  if (row.kind === 'done') return (who ? who + (['support', 'website'].includes(row.ref_kind) ? ' answered ' : ' finished ') : 'Done: ') + about;
  if (row.kind === 'interview') return 'Interview ' + ({ moved: 'moved', cancelled: 'cancelled' }[row.ref_kind] || 'set') + ': ' + (row.role ? row.role + ' at ' + row.company : 'an application') + (row.customer ? ' for ' + row.customer : '') + (due && row.ref_kind !== 'cancelled' ? ', ' + due : '');
  if (row.ref_kind === 'work') return who + ' gave you the work of ' + workName(row.ref_id) + (row.many ? ', ' + row.many + (row.many === 1 ? ' piece' : ' pieces') : '');
  if (row.ref_kind === 'customer') return who + (row.kind === 'given' ? ' made you the lead of ' : ' gave another lead to ') + (row.many > 1 ? about : row.customer || 'a customer');
  return row.kind === 'given' ? who + ' gave you ' + about + (due ? ', due ' + due : '') : who + ' took ' + about + ' from you';
}
// What the page opens for a line: a record the way My work does it, a customer, or My work itself for several.
function noticeOpens(row) {
  if (row.kind === 'news') return null;
  if (row.kind === 'interview') return { kind: 'customer', id: row.candidate_id, job: row.match };
  if (row.ref_kind === 'customer') return row.many > 1 ? { kind: 'work' } : { kind: 'customer', id: row.candidate_id };
  // A role without its number: an older version of the site gave it (0054). Without names it is not this person's to open.
  if (row.many > 1 || row.ref_kind === 'work' || (row.kind === 'taken' && row.ref_kind === 'task') || (row.ref_kind === 'role' && !(row.match && row.named))) return { kind: 'work' };
  if (row.kind === 'done' && row.ref_kind === 'role') return { kind: 'customer', id: row.candidate_id, job: row.match };
  return { kind: row.ref_kind, id: row.ref_id, who: row.visitor || row.caller || '', customer: row.whose };
}
// Without the right to know whose it is, a line loses the names before its words are made.
// whose: the customer behind the line, only for somebody who may open customers.
const noticeSeen = ({ can }) => (row) => ({ ...row, whose: can.includes('ops') ? row.candidate_id : null, ...(row.named ? {} : { customer: null, role: null, company: null }) });

async function noticeList(env, user, sight, asked) {
  const { can } = sight;
  const before = asked.get('before');
  if (before !== null && !/^\d{1,15}$/.test(before)) fail(422, 'Send before as the number of the last line.');
  const { one, list } = readTogether(env.DB);
  const [rows, fresh, alerts] = await Promise.all([
    list(`SELECT n.*, ${CUSTOMER_NAME} AS customer, t.title AS task, m.id AS match, m.role, m.company, e.customer_name AS visitor, k.name AS caller, w.name AS chat, x.title AS headline, x.body AS words
      FROM (SELECT n.id, n.kind, n.ref_kind, n.ref_id, n.candidate_id, n.many, n.due_on, n.by_email, n.created_at, n.read_at, ${noticeNames(sight, 3)} AS named FROM staff_notices n
        WHERE n.email = ?1 AND n.id < ?2 AND ${noticeShown(sight, 3)} ORDER BY n.id DESC LIMIT ${NOTICE_ROWS + 1}) n
      ${customerNameJoins('n.candidate_id')}
      LEFT JOIN staff_tasks t ON n.ref_kind = 'task' AND t.id = n.ref_id
      LEFT JOIN applications a ON n.kind = 'interview' AND a.id = n.ref_id
      LEFT JOIN matches m ON m.id = CASE WHEN n.kind = 'interview' THEN a.match_id WHEN n.ref_kind = 'role' THEN n.ref_id END
      LEFT JOIN public_enquiries e ON n.ref_kind = 'website' AND e.id = n.ref_id
      LEFT JOIN intro_calls k ON n.ref_kind = 'call' AND k.id = n.ref_id
      LEFT JOIN wa_chats w ON n.ref_kind = 'chat' AND w.id = n.ref_id
      LEFT JOIN staff_notices x ON n.kind = 'news' AND x.id = CAST(n.ref_id AS INTEGER)
      ORDER BY n.id DESC`, user.email, before === null ? Number.MAX_SAFE_INTEGER : Number(before), ...queueScope(sight.scope)),
    one(...noticeCounted(sight, user)),
    before === null && can.includes('settings') ? one('SELECT COUNT(*) AS n FROM ops_alerts WHERE resolved_at IS NULL') : null,
  ]);
  const shown = rows.slice(0, NOTICE_ROWS).map(noticeSeen(sight));
  return json({ items: shown.map((row) => ({ id: row.id, at: row.created_at, kind: row.kind, read: Boolean(row.read_at), ...(row.kind === 'news' ? { text: row.headline || '', body: row.words || '', by: row.by_email } : { text: noticeText(row), open: noticeOpens(row) }) })),
    more: rows.length > NOTICE_ROWS ? shown.at(-1).id : null, fresh: fresh.n, alerts: alerts?.n || 0, writes: can.includes('tasks-all') });
}
async function noticeRead(request, env, user, sight) {
  const { ids = null, all: until = null } = await readJson(request, 8192), at = now();
  if (until !== null ? !Number.isSafeInteger(until) : !Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some((id) => !Number.isSafeInteger(id))) fail(422, 'Say which lines were read.');
  const [, count] = await batch(env.DB, [
    // Only what this person was shown: a role that waits for a decision again comes back as new.
    until !== null ? stmt(env.DB, `UPDATE staff_notices AS n SET read_at = ?1 WHERE n.email = ?2 AND n.read_at IS NULL AND n.id <= ?3 AND ${noticeShown(sight, 4)}`, at, user.email, until, ...queueScope(sight.scope))
      : stmt(env.DB, 'UPDATE staff_notices SET read_at = ?1 WHERE email = ?2 AND read_at IS NULL AND id IN (SELECT value FROM json_each(?3))', at, user.email, JSON.stringify(ids)),
    stmt(env.DB, ...noticeCounted(sight, user)),
  ]);
  return json({ fresh: count.results[0].n });
}

// ---------- News for the team ----------
async function noticeNews(env, user, can) {
  const rows = await all(stmt(env.DB, `SELECT x.id, x.title, x.body, x.by_email AS writer, x.created_at AS at, (SELECT json_group_array(json_object('email', n.email, 'read', n.read_at)) FROM staff_notices n WHERE n.kind = 'news' AND n.ref_id = CAST(x.id AS TEXT) AND n.created_at = x.created_at AND n.email <> '') AS readers
    FROM staff_notices x WHERE x.email = '' ORDER BY x.id DESC LIMIT ${NOTICE_NEWS}`));
  return json({ items: rows.map(({ readers, body, writer, ...row }) => ({ ...row, text: body, by: writer, mine: writer === user.email || can.includes('team'), readers: JSON.parse(readers).sort((a, b) => (a.email < b.email ? -1 : 1)) })) });
}
async function noticeWrite(request, env, user) {
  const input = await readJson(request, 4096), title = field(input.title, 'Title', 80, true), text = field(input.text, 'Text', 500), to = input.to ? cleanEmail(input.to) : '';
  const team = (await crmTeam(env)).map(({ email }) => email).filter((email) => email !== user.email);
  if (to && !team.includes(to)) fail(422, 'Choose somebody else from the team.');
  if (!team.length) fail(422, 'Nobody else is on the team.');
  const at = now(), db = env.DB;
  await batch(db, [
    stmt(db, "INSERT INTO staff_notices (email, kind, by_email, created_at, title, body) VALUES ('', 'news', ?1, ?2, ?3, ?4)", user.email, at, title, text || ''),
    stmt(db, `INSERT INTO staff_notices (email, kind, ref_id, by_email, created_at) SELECT j.value, 'news', (SELECT CAST(MAX(id) AS TEXT) FROM staff_notices WHERE email = '' AND by_email = ?2 AND created_at = ?3), ?2, ?3 FROM json_each(?1) j`,
      JSON.stringify(to ? [to] : team), user.email, at),
    auditStaff(db, user, 'News for the team written', to || 'team', at),
  ]);
  return json({ saved: true, readers: to ? 1 : team.length }, 201);
}
async function noticeTakeBack(env, user, can, id) {
  const at = now(), db = env.DB, whose = `SELECT id FROM staff_notices WHERE id = ?1 AND email = ''${can.includes('team') ? '' : ' AND by_email = ?2'}`, values = can.includes('team') ? [id] : [id, user.email];
  const [found] = await batch(db, [
    stmt(db, whose, ...values),
    stmt(db, `DELETE FROM staff_notices WHERE kind = 'news' AND email <> '' AND ref_id = (SELECT CAST(id AS TEXT) FROM (${whose}))`, ...values),
    stmt(db, `DELETE FROM staff_notices WHERE id IN (${whose})`, ...values),
    auditStaff(db, user, 'News for the team taken back', String(id), at, true),
  ]);
  if (!found.results.length) fail(404, 'This news was taken back already, or somebody else wrote it.');
  return new Response(null, { status: 204 });
}

async function noticesRoute(request, env, url, user) {
  const path = url.pathname, base = '/api/staff/notices';
  if (path !== base && !path.startsWith(base + '/')) return null;
  const sight = await noticeSight(env, user), { can } = sight, { method } = request;
  if (path === base) return method === 'GET' ? noticeList(env, user, sight, url.searchParams) : fail(405, 'Use GET to read the bell.');
  if (path === base + '/read') return method === 'POST' ? noticeRead(request, env, user, sight) : fail(405, 'Use POST to say what was read.');
  const news = path.match(/^\/api\/staff\/notices\/news(?:\/(\d{1,15}))?$/);
  if (!news) fail(404, 'This page was not found.');
  if (!can.includes('tasks-all')) fail(403, 'Your team role does not include this.');
  if (news[1]) return method === 'DELETE' ? noticeTakeBack(env, user, can, Number(news[1])) : fail(405, 'Use DELETE to take the news back.');
  return method === 'GET' ? noticeNews(env, user, can) : method === 'POST' ? noticeWrite(request, env, user) : fail(405, 'Use GET or POST for the news.');
}
