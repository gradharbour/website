// What happened with a customer or with one of their roles, for the team: one list out of the records themselves, not out of the log alone.
//   GET    /api/staff/candidates/:id/timeline   ?topic= &before=   the whole customer (only who may read the activity log, staffNeed)
//   GET    /api/staff/roles/:id                 why the role was chosen, where else it stands, whether its advert is kept, its offer, and its timeline
//   GET    /api/staff/roles/:id/timeline        ?before=           older entries of the role
//   GET    /api/staff/roles/:id/advert          the text of the advert. PUT { text }: a person pastes it, when no program can read the page (roleAdvertPaste)
//   POST   /api/staff/roles/:id/notes           { note }           a note of the team. DELETE .../notes/:noteId takes one away
// Everything by day, over all customers, is the activity log (staffActivity in staff.mjs), with the topics and words of this file.
//   PUT    /api/agent/roles/:id/advert          plain text: the tool keeps the advert it read (roleAdvertRoute). GET reads what is kept (roleAdvertRead)
// An answer holds { entries, before }: the entries as dist/timeline.js draws them, and from where the older ones go on (null: that was all).
// Each table gives its newest TIMELINE_ROWS rows in one batch. A table that has more says up to where it is complete, and the answer ends at
// the latest of these places, so no entry is missing between two others.
const TIMELINE_ROWS = 50;
const TIMELINE_TOPICS = { jobs: 'Jobs', cvs: 'CVs', applications: 'Applications', employer: 'Employer', messages: 'Messages', runs: 'Runs', service: 'Service', team: 'Team', account: 'Log-ins' };
// Which lines of the activity log belong to which topic, by their first words. All others are the team's.
// The tool is called ApplyJet. Older lines of the log say Apply Desk, so a start with its name stands in a list under both names.
const timelineNames = (starts) => starts.flatMap((start) => start.includes('ApplyJet') ? [start, start.replace('ApplyJet', 'Apply Desk')] : [start]);
const TIMELINE_LOG = Object.fromEntries(Object.entries({
  jobs: ['ApplyJet recorded that a job is closed', 'ApplyJet dropped a role', 'Jobs found', 'Role put back on the list', 'Roles evaluated', 'ApplyJet checked a posting'],
  cvs: ['CV uploaded', 'CV deleted', 'Tailored Word CV added', 'Cover letter added', 'Facts '],
  applications: ['Application updated', 'Applications from before', 'ApplyJet moved a role', 'ApplyJet took a role', 'ApplyJet released a role', 'ApplyJet recorded an application', 'ApplyJet started a cloud', 'ApplyJet continued a cloud', 'ApplyJet closed a',
    'ApplyJet submit', 'Portal ', 'Login collect link', 'Log-ins on career pages', 'ApplyJet signed in', 'ApplyJet made an account', 'ApplyJet was given', 'ApplyJet used an emailed', 'ApplyJet: a career page', 'Roles given'],
  employer: ['Employer update', 'Employer email', 'Outreach', 'ApplyJet found the portal'],
  messages: ['Support mail', 'Email ', 'Asked the customer', 'WhatsApp', 'Replied on WhatsApp', 'Weekly report', 'Monthly report', 'Service email', 'Application service email', 'Customer message given'],
  runs: ['ApplyJet started', 'ApplyJet paused', 'ApplyJet daily cap', 'Changed the engine settings', 'CV template', 'Took an order back'],
  service: ['Application service', 'Data deletion', 'Customer set-up', ...['Gave ', 'Changed ', 'Removed ', 'Updated '].flatMap((verb) => [...SERVICE_ACCESS.values(), ...DELIVERABLES.values()].map((name) => verb + name))],
  account: [...ACCOUNT_ACTIONS, 'Customer file opened', 'Customer dashboard viewed', 'CV downloaded', 'Base CV read'],
}).map(([topic, starts]) => [topic, timelineNames(starts)]));
// Lines that say again what a record says. "Application updated" and the decisions are read: they
// name who did it, and an update that changed something else than the status or the note is nowhere else.
const TIMELINE_AGAIN = timelineNames(['Match added', 'Application recorded', 'Past application imported', 'Application submitted by the engine', 'Application emailed to the employer', 'Employer update recorded', 'Support message sent', 'Support reply sent',
  'Tailored CV added', 'Asked the engine', 'Run summary', 'ApplyJet moved a role to Applied', 'Session booked', 'Created task', 'Task moved to', 'Automation: created task', 'ApplyJet: created', 'Hiring contact email sent by hand', 'Outreach email sent', 'Outreach answer read', 'Outreach answer decided', 'Job closed',
  'Role closed with its advert', 'Customer stopped the application', 'Application withdrawn', 'Note added to a role', 'Jobs found added', 'Advert kept', 'Advert pasted', 'ApplyJet read an advert', 'ApplyJet could not read an advert']);
// Who only looked: with the log-ins, and in no other list.
const TIMELINE_LOOKS = ['Customer file opened', 'Customer dashboard viewed', 'CV downloaded', 'Base CV read'];
const TIMELINE_ALERTS = new Set(['Wrong password entered', 'Sign-in paused after wrong passwords', 'Emailed code locked after wrong tries']);
const TIMELINE_DECIDED = timelineNames(['ApplyJet team ']);
const timelineDecided = (action) => TIMELINE_DECIDED.some((start) => action.startsWith(start));

const timelineWho = (name) => (!name ? '' : name.startsWith('agent:') || name === 'applydesk' ? 'Software' : name);
const timelineActor = ({ kind, who }) => ({ agent: 'Software', system: 'System', customer: 'Customer', visitor: 'Customer' }[kind] || timelineWho(who));
let timelineRegions = null;
const timelineCountry = (code) => (/^[A-Z]{2}$/.test(code || '') ? (timelineRegions ??= new Intl.DisplayNames(['en'], { type: 'region' })).of(code) : '');
const timelineDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-IE', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const timelineLine = (text, max = 300) => fileText(String(text ?? '').replace(/\s+/g, ' ').trim(), max);
// A record with only a day is kept at noon UTC (updateReceivedAt, customer-links.mjs), so its time of day says nothing.
const timelineTimed = (at) => at.length > 10 && !at.endsWith('T12:00:00.000Z');

// The entries of one customer, or of one role of theirs. before: where the last answer ended. topic: one of TIMELINE_TOPICS, '' for all.
// The queries take ?1 the customer, ?2 the role or null, ?3 the place to go on from or null.
async function timelineEntries(base, { customer, role = null, before = null, topic = '' }) {
  const db = gatherReads(base);
  const ends = []; // up to where each table that has more is complete
  // tie: a column that says which of two rows of one moment is the newer one, such as two letters of one day.
  const read = async (of, sql, most = TIMELINE_ROWS) => {
    if (topic && !of.includes(topic)) return [];
    const rows = await all(stmt(db, `SELECT * FROM (${sql}) WHERE ?3 IS NULL OR at < ?3 ORDER BY at DESC${sql.includes(' AS tie') ? ', tie DESC' : ''} LIMIT ${most + 1}`, customer, role, before));
    if (rows.length <= most) return rows.reverse();
    // Rows of the same moment stay together, unless there are more of them than fit in one answer.
    const last = rows[most].at;
    ends.push(rows[0].at === last ? last : last + '~');
    return rows.reverse(); // the oldest first, also of two in one moment
  };
  const mine = 'm.candidate_id = ?1 AND (?2 IS NULL OR m.id = ?2)';
  // Many roles that came or were decided in one minute are one entry.
  const together = (at, columns, from, where) => `SELECT MAX(${at}) AS at, COUNT(DISTINCT m.id) AS n, MIN(m.id) AS role, MIN(m.role) AS title, MIN(m.company) AS company, ${columns} FROM ${from} WHERE ${mine} AND ${where} GROUP BY substr(${at}, 1, 16)`;
  const [found, decided, over, sent, steps, cvs, updates, mail, notes, runs, orders, contacts, outreach, messages, replies, calls, tasks, services, log] = await Promise.all([
    read(['jobs'], together('m.created_at', 'MIN(m.run_id) AS run', 'matches m', '1')),
    read(['jobs'], together('e.occurred_at', `e.decision, MIN(m.decline_reason) AS why${role ? `, MIN((SELECT s.actor_email FROM staff_activity s WHERE s.candidate_id = ?1 AND s.occurred_at = e.occurred_at AND (${TIMELINE_DECIDED.map((start) => `substr(s.action, 1, ${start.length}) = '${start}'`).join(' OR ')}))) AS who` : ''}`, 'match_decision_events e JOIN matches m ON m.id = e.match_id', '1') + ', e.decision'),
    read(['jobs'], together('m.closed_at', 'm.closed_reason AS why', 'matches m', 'm.closed_at IS NOT NULL') + ', m.closed_reason'),
    read(['applications'], `SELECT a.created_at AS at, m.id AS role, m.role AS title, m.company, a.submitted_on AS day, a.recorded_by AS who, a.evidence_url <> '' AS proof FROM matches m JOIN applications a ON a.match_id = m.id WHERE ${mine}`),
    read(['applications'], `SELECT s.occurred_at AS at, s.status, m.id AS role, m.role AS title, m.company FROM matches m JOIN applications a ON a.match_id = m.id JOIN application_status_events s ON s.application_id = a.id WHERE ${mine}`),
    read(['cvs'], `SELECT v.created_at AS at, v.id, v.filename, v.ats_score AS score, ${cvAtsKind('v')} AS kind, v.cover_letter_text > '' AS letter, v.run_id AS run, m.id AS role, m.role AS title, m.company
      FROM matches m JOIN application_cv_versions v ON v.match_id = m.id WHERE ${mine}`),
    read(['employer'], `SELECT u.received_at AS at, u.category, u.sender, u.subject, u.meeting_json AS meeting, u.added_by AS who, m.id AS role, m.role AS title, m.company, u.created_at AS tie
      FROM application_updates u JOIN applications a ON a.id = u.application_id JOIN matches m ON m.id = a.match_id WHERE u.candidate_id = ?1 AND ${mine}`),
    read(['employer'], `SELECT e.received_at AS at, e.category, e.subject, e.meeting_json AS meeting, m.id AS role, m.role AS title, m.company FROM matches m JOIN job_mail_events e ON e.work_id = m.id WHERE ${mine} AND e.category <> 'review'`),
    // A note that no row was made of yet stands only where it always stood. When it was written is not known.
    read(['team'], `SELECT n.created_at AS at, n.id, n.body, n.written_by AS who, m.id AS role, m.role AS title, m.company, n.rowid AS tie FROM role_notes n JOIN matches m ON m.id = n.match_id WHERE n.candidate_id = ?1 AND ${mine}
      UNION ALL SELECT a.created_at, 'application', a.notes, '', m.id, m.role, m.company, 0 FROM matches m JOIN applications a ON a.match_id = m.id WHERE ${mine} AND a.notes <> ''
        AND NOT EXISTS (SELECT 1 FROM role_notes n WHERE n.match_id = m.id AND n.body = a.notes)
      UNION ALL SELECT q.state_at, 'queue', q.note, '', m.id, m.role, m.company, 0 FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.candidate_id = ?1 AND ${mine} AND q.note <> ''
        AND NOT EXISTS (SELECT 1 FROM role_notes n WHERE n.match_id = m.id AND (substr(n.body, 1, 500) = q.note OR (n.kind = 'application' AND instr(n.body, q.note) > 0)))
        AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id AND instr(a.notes, q.note) > 0)`),
    read(['runs'], `SELECT r.started_at AS at, r.id, r.state, r.done, r.total, r.note FROM engine_runs r WHERE r.candidate_id = ?1 AND (?2 IS NULL OR r.id IN (SELECT run_id FROM matches WHERE id = ?2
        UNION SELECT run_id FROM application_cv_versions WHERE match_id = ?2 UNION SELECT run_id FROM engine_orders WHERE candidate_id = ?1 AND match_id = ?2))
      UNION ALL SELECT o.started_at, NULL, 'done', o.built, o.found, NULL FROM applydesk_runs o WHERE o.candidate_id = ?1 AND ?2 IS NULL AND o.run_id IS NULL`),
    read(['runs'], `SELECT o.asked_at AS at, o.kind, o.note, o.state, o.message, o.run_id AS run, o.asked_by AS who, m.id AS role, m.role AS title, m.company FROM engine_orders o LEFT JOIN matches m ON m.id = o.match_id
      WHERE o.candidate_id = ?1 AND (?2 IS NULL OR o.match_id = ?2)`),
    read(['employer'], `SELECT s.sent_at AS at, s.email, s.sent_by AS who, m.id AS role, m.role AS title, m.company FROM hiring_contact_sends s JOIN matches m ON m.id = s.match_id WHERE s.candidate_id = ?1 AND ${mine}`),
    read(['employer'], OUTREACH_TIMELINE),
    read(['messages'], 'SELECT s.created_at AS at, s.id, s.message AS text, s.match_id AS role FROM support_messages s WHERE s.candidate_id = ?1 AND (?2 IS NULL OR s.match_id = ?2) AND s.shelf IS NOT \'deleted\''),
    read(['messages'], `SELECT r.created_at AS at, s.id, r.reply AS text, r.actor_email AS who, s.match_id AS role FROM support_messages s JOIN support_replies r ON r.message_id = s.id WHERE s.candidate_id = ?1 AND (?2 IS NULL OR s.match_id = ?2) AND s.shelf IS NOT 'deleted'`),
    role ? [] : read(['messages'], 'SELECT i.starts_at AS at, i.kind, i.status, i.duration_min AS minutes, i.assignee_email AS who FROM intro_calls i WHERE i.candidate_id = ?1 AND ?2 IS NULL AND i.shelf IS NOT \'deleted\''),
    read(['team'], `SELECT t.created_at AS at, t.id, t.title, t.created_by AS who, 0 AS done FROM staff_tasks t WHERE t.candidate_id = ?1 AND (?2 IS NULL OR t.match_id = ?2) AND t.shelf IS NOT 'deleted'
      UNION ALL SELECT t.done_at, t.id, t.title, COALESCE(t.done_by, ''), CASE WHEN t.done_by IS NULL AND EXISTS (SELECT 1 FROM staff_activity x WHERE x.subject_id = t.id AND x.action IN ${WORK_STORY_LINES} AND x.occurred_at = t.done_at AND x.details = '${WORK_DISMISSED}') THEN 2 ELSE 1 END FROM staff_tasks t WHERE t.candidate_id = ?1 AND (?2 IS NULL OR t.match_id = ?2) AND t.shelf IS NOT 'deleted' AND t.done_at IS NOT NULL`),
    role ? [] : read(['service'], 'SELECT x.expires_on AS at, x.service FROM customer_services x WHERE x.candidate_id = ?1 AND ?2 IS NULL AND x.removed_at IS NULL'),
    timelineLog(db, { customer, role, before, topic }, ends),
  ]);

  const at = todayInDublin(), moment = now();
  const about = (row) => [row.title, row.company].filter(Boolean).join(' at ');
  const roleRef = (id) => (id ? '#customers?customer=' + encodeURIComponent(customer) + '&tab=jobs&job=' + encodeURIComponent(id) : null);
  const named = (words, row) => (role || !row.role ? words : words + ': ' + about(row));
  const entries = [];
  const add = (of, row, title, more = {}) => entries.push({ at: row.at, day: row.at.length > 10 ? todayInDublin(Date.parse(row.at)) : row.at, timed: timelineTimed(row.at), topic: TIMELINE_TOPICS[of], kind: '', title, text: '', who: '', ref: role ? null : roleRef(row.role), ...more });
  const many = (row, one, all) => (row.n > 1 ? row.n + ' roles ' + all : named(one, row));
  const jobsTab = '#customers?customer=' + encodeURIComponent(customer) + '&tab=jobs';

  // Who did it and what else happened at a moment, from the lines of the log that are not shown themselves.
  const byMoment = new Map();
  for (const line of log) if (timelineDecided(line.action) || line.action === 'Application updated') byMoment.set(line.at, timelineActor(line));
  const told = new Set();

  for (const row of found) add('jobs', row, many(row, 'Role found', 'found'), row.n > 1 ? { ref: jobsTab } : {});
  for (const row of decided) {
    const words = { approved: ['Approved', 'approved', 'good'], declined: ['Declined', 'declined', 'bad'], withdrawn: ['Stopped by the customer', 'stopped by the customer', 'bad'] }[row.decision] || [row.decision, row.decision, ''];
    told.add(row.at);
    add('jobs', row, many(row, words[0], words[1]), { kind: words[2], who: row.decision === 'withdrawn' ? '' : timelineWho(row.who) || byMoment.get(row.at) || '', text: row.decision === 'declined' && row.n === 1 ? APPLYDESK_DECLINE_REASONS[row.why] || '' : '', ...(row.n > 1 ? { ref: jobsTab } : {}) });
  }
  for (const row of over) add('jobs', row, many(row, 'Job closed', 'closed'), { kind: 'bad', text: row.why || '', ...(row.n > 1 ? { ref: jobsTab } : {}) });
  for (const row of sent) add('applications', row, named('Applied', row), { kind: 'good', who: timelineWho(row.who), text: row.day && row.day !== todayInDublin(Date.parse(row.at)) ? 'Sent on ' + timelineDay(row.day) + ', written down later.' : '' });
  for (const row of steps) {
    const words = { interview: ['Interview', 'good'], offer: ['Offer', 'good'], rejected: ['Rejected', 'bad'], withdrawn: ['Withdrawn', 'bad'], submitted: ['Put back to Submitted', ''] }[row.status] || [row.status, ''];
    told.add(row.at);
    add('applications', row, named(words[0], row), { kind: words[1], who: byMoment.get(row.at) || '' });
  }
  for (const row of cvs) add('cvs', row, named('CV written', row), { who: row.run ? 'Software' : '', text: [Number.isFinite(row.score) ? 'Score ' + row.score : '', row.letter ? 'With a letter' : '', row.filename].filter(Boolean).join(' · ') });
  const heard = (row, label, who) => {
    const said = jsonOr(row.meeting, null);
    const meeting = said?.start ? interviewWhen({ timeZone: 'Europe/Dublin', ...said }) : '';
    add('employer', row, named(label, row), { kind: { interview: 'good', offer: 'good', rejection: 'bad' }[row.category] || '', who, text: [meeting, timelineLine(row.subject)].filter(Boolean).join('. ') });
  };
  for (const row of updates) heard(row, updateLabel(row), row.sender || '');
  for (const row of mail) heard(row, 'Employer: ' + row.category.replaceAll('-', ' '), '');
  for (const row of notes) {
    told.add(row.at);
    add('team', row, named('Note', row), { who: timelineWho(row.who), text: row.body, note: { role: row.role, id: row.id } });
  }
  for (const row of runs) add('runs', row, { working: 'Run at work', done: 'Run finished', failed: 'Run failed', stopped: 'Run stopped' }[row.state] || 'Run', { kind: row.state === 'failed' ? 'bad' : '', who: 'Software', ref: row.id ? '#control?run=' + encodeURIComponent(row.id) : null,
    text: [row.total ? row.done + ' of ' + row.total : '', timelineLine(row.note)].filter(Boolean).join(' · ') });
  for (const row of orders) add('runs', row, named('Asked for: ' + (ENGINE_ORDER_KINDS[row.kind]?.label || row.kind).toLowerCase(), row), { who: timelineWho(row.who), kind: row.state === 'failed' ? 'bad' : '', ...(row.run ? { ref: '#control?run=' + encodeURIComponent(row.run) } : {}),
    text: [timelineLine(row.note), row.state === 'done' ? '' : timelineLine(row.message)].filter(Boolean).join('. ') });
  for (const row of contacts) add('employer', row, named('Email to an HR contact', row), { who: timelineWho(row.who), text: row.email, ref: '#hiring-contacts?role=' + encodeURIComponent(row.role) });
  for (const row of outreach) { const { title, ...more } = outreachEntry(row); add('employer', row, title, { ...more, who: timelineWho(row.who), ref: row.what === 'sent' ? '#hiring-contacts' + (row.role ? '?role=' + encodeURIComponent(row.role) : '') : '#hiring-contacts?answer=' + encodeURIComponent(row.id) }); }
  const messagesTab = '#customers?customer=' + encodeURIComponent(customer) + '&tab=messages';
  for (const row of messages) add('messages', row, 'Message from the customer', { text: row.text, ref: messagesTab });
  for (const row of replies) add('messages', row, 'Reply to the customer', { text: row.text, who: timelineWho(row.who), ref: messagesTab });
  const callName = (kind) => (kind === 'session' ? 'Session' : 'Call');
  for (const row of calls) if (row.at < moment) add('messages', row, callName(row.kind) + (row.status === 'cancelled' ? ' cancelled' : row.status === 'no_show' || row.status === 'no-show' ? ': the customer did not come' : ''), { who: timelineWho(row.who), text: row.minutes + ' minutes', kind: row.status === 'cancelled' ? 'bad' : '' });
  for (const row of tasks) add('team', row, (['Task made: ', 'Task done: ', 'Task dismissed: '][row.done]) + row.title, { who: timelineWho(row.who), kind: row.done === 1 ? 'good' : '', ref: '#tasks?task=' + encodeURIComponent(row.id) });
  for (const row of services) if (row.at < at) add('service', row, 'Service ended: ' + (SERVICE_ACCESS.get(row.service) || row.service), { kind: 'warn' });
  for (const line of log) {
    // Who decided, or what changed, stands with the record of that moment already.
    if ((timelineDecided(line.action) || line.action === 'Application updated') && told.has(line.at)) continue;
    const more = jsonOr(line.details, null) || {}; // from where somebody logged in, or why a role needs a person
    // Many roles given at once are one line, which names them by their numbers.
    const given = line.action === WORK_GIVEN.role ? workGivenWords(more) : '';
    add(line.topic, line, given ? !role && more.roles > 1 ? more.roles + ' roles: ' + given : named(given, line) : named(timelineWords(line.action), line), { who: timelineActor(line), kind: TIMELINE_ALERTS.has(line.action) ? 'bad' : '', text: line.topic === 'account' ? [more.device, timelineCountry(more.country)].filter(Boolean).join(', ') : (APPLYDESK_REASON_TEXT[more.reason] || '').replace(/^t/, 'T').replace('sign-in', 'log-in') });
  }

  // Everything up to the latest place where a table was cut off. The order of the answer: the oldest first, as timeline.js wants it.
  const cut = ends.sort().at(-1) || null;
  return { entries: entries.filter((entry) => !cut || entry.at >= cut).sort((a, b) => (a.at < b.at ? -1 : Number(a.at > b.at))), before: cut };
}

// "ApplyJet moved a role to Needs a person" is "Moved to Needs a person" here, and nobody signs in: they log in.
function timelineWords(action) {
  const words = action.replace(/^Apply Desk(?= )/, 'ApplyJet').replace(/^Signed (?=in|out)/, 'Logged ').replace(/^Sign-in paused/, 'Log-in paused').replace(/^ApplyJet moved a role to /, 'Moved to ').replace(/^ApplyJet took a role$/, 'Taken').replace(/^ApplyJet released a role$/, 'Given back').replace(/^ApplyJet (?=[a-z])/, '');
  return words[0].toUpperCase() + words.slice(1);
}

// The topic of a line of the log, and the condition that finds the lines of one topic. list: the place of its words.
const timelineTopicOf = (action) => Object.keys(TIMELINE_LOG).find((name) => TIMELINE_LOG[name].some((start) => action.startsWith(start))) || (timelineDecided(action) ? 'jobs' : 'team');
const timelineStarts = (list) => `EXISTS (SELECT 1 FROM json_each(${list}) w WHERE substr(s.action, 1, length(w.value)) = w.value)`;
const timelineTopicSql = (topic, list) => ({ sql: (topic === 'team' ? 'NOT ' : '') + timelineStarts(list),
  words: JSON.stringify(topic === 'team' ? [...Object.values(TIMELINE_LOG).flat(), ...TIMELINE_DECIDED] : [...(TIMELINE_LOG[topic] || []), ...(topic === 'jobs' ? TIMELINE_DECIDED : [])]) });
// The role a line of the log is about, by what it names.
const TIMELINE_LOG_ROLE = `COALESCE(CASE WHEN json_valid(s.details) THEN COALESCE(json_extract(s.details, '$.role'), CASE WHEN json_array_length(s.details, '$.ids') = 1 THEN json_extract(s.details, '$.ids[0]') END) END,
      (SELECT id FROM matches WHERE id = s.subject_id), (SELECT match_id FROM applications WHERE id = s.subject_id), (SELECT match_id FROM application_cv_versions WHERE id = s.subject_id))`;

// The same, cheaper: a line that names neither the role nor its application or a CV is left out before its words are compared.
const TIMELINE_LOG_NAMES = `s.subject_id IN (SELECT ?2 UNION ALL SELECT id FROM applications WHERE match_id = ?2 UNION ALL SELECT id FROM application_cv_versions WHERE match_id = ?2) OR instr(s.details, ?2) > 0`;

// The lines of the log that no record says. More are read than shown, because the ones about a decision are used for their name only.
async function timelineLog(db, { customer, role, before, topic }, ends) {
  const most = 2 * TIMELINE_ROWS;
  const about = timelineTopicSql(topic, '?6');
  const rows = await all(stmt(db, `SELECT s.occurred_at AS at, s.action, s.actor_kind AS kind, s.actor_email AS who, s.details, m.id AS role, m.role AS title, m.company
    FROM staff_activity s LEFT JOIN matches m ON m.id = CASE WHEN ?2 IS NOT NULL AND s.action = '${WORK_GIVEN.role}' AND EXISTS (SELECT 1 FROM json_each(s.details, '$.ids') WHERE value = ?2) THEN ?2 ELSE ${TIMELINE_LOG_ROLE} END AND m.candidate_id = s.candidate_id
    WHERE s.candidate_id = ?1 AND (?2 IS NULL OR m.id = ?2 AND (${TIMELINE_LOG_NAMES})) AND (?3 IS NULL OR s.occurred_at < ?3) AND NOT ${timelineStarts('?4')}
      AND (?5 = '' OR ${about.sql})
    ORDER BY s.id DESC LIMIT ${most + 1}`, customer, role, before, JSON.stringify(topic === 'account' ? TIMELINE_AGAIN : [...TIMELINE_AGAIN, ...TIMELINE_LOOKS]), topic, about.words));
  if (rows.length > most) ends.push(rows[0].at === rows[most].at ? rows[most].at : rows[most].at + '~');
  return rows.reverse().map((row) => ({ ...row, topic: timelineTopicOf(row.action) }));
}

// ---------- What comes next ----------
// The soonest first: interviews, the last day of an offer, follow-ups, booked calls, open tasks with a day, the end of a service and of the
// work permission. An interview is to come until it ends, or one hour after its start when nobody said how long it takes.
async function timelineAhead(base, { customer, role = null, topic = '' }) {
  const db = gatherReads(base);
  const today = todayInDublin(), at = now();
  const wants = (name) => !topic || topic === name;
  const [interviews, dates, calls, tasks, services, permission] = await Promise.all([
    wants('employer') ? interviewRoles(db, { customer, role }) : [],
    wants('applications') ? all(stmt(db, `SELECT m.id AS role, m.role AS title, m.company, a.status, a.follow_up_on AS follow, a.offer_until AS answer, a.offer_terms AS terms FROM matches m JOIN applications a ON a.match_id = m.id
      WHERE m.candidate_id = ?1 AND (?2 IS NULL OR m.id = ?2) AND (a.follow_up_on <> '' AND a.status IN ('submitted', 'interview') OR a.offer_until <> '' AND a.status = 'offer') LIMIT 50`, customer, role)) : [],
    wants('messages') && !role ? all(stmt(db, "SELECT starts_at AS at, kind, duration_min AS minutes, assignee_email AS who FROM intro_calls WHERE candidate_id = ?1 AND status = 'booked' AND starts_at >= ?2 AND shelf IS NULL ORDER BY starts_at LIMIT 10", customer, at)) : [],
    wants('team') ? all(stmt(db, `SELECT id, title, due_on AS at, assignee_email AS who FROM staff_tasks WHERE candidate_id = ?1 AND (?2 IS NULL OR match_id = ?2) AND shelf IS NULL AND status <> 'done' AND due_on <> '' AND (?3 = 'team' OR substr(id, 1, 6) <> 'offer-') ORDER BY due_on LIMIT 20`, customer, role, topic)) : [],
    wants('service') && !role ? all(stmt(db, 'SELECT service, expires_on AS at FROM customer_services WHERE candidate_id = ?1 AND removed_at IS NULL AND expires_on >= ?2 ORDER BY expires_on LIMIT 10', customer, today)) : [],
    wants('service') && !role ? customerPermission(db, customer) : null,
  ]);
  // The task to answer an offer is left out beside the offer itself, which stands on the same day.
  const roleRef = (id) => (role ? null : '#customers?customer=' + encodeURIComponent(customer) + '&tab=jobs&job=' + encodeURIComponent(id));
  const named = (words, row) => (role ? words : words + ': ' + [row.title, row.company].filter(Boolean).join(' at '));
  const day = (value, more) => ({ at: value, day: value, timed: false, next: true, late: value < today, kind: '', text: '', who: '', ref: null, ...more });
  return [
    ...interviews.filter(({ interview }) => interviewAhead(interview, at)).map((row) => ({ at: row.interview.start, day: todayInDublin(Date.parse(row.interview.start)), timed: true, next: true, late: false, kind: 'good', topic: TIMELINE_TOPICS.employer,
      title: named('Interview', { title: row.role, company: row.company }), text: [interviewWhen(row.interview), row.interview.format, row.interview.location, row.interview.with].filter(Boolean).join(' · '), who: '', ref: roleRef(row.matchId) })),
    ...dates.filter((row) => row.status === 'offer' && row.answer).map((row) => day(row.answer, { kind: 'warn', topic: TIMELINE_TOPICS.applications, title: named('Last day to answer the offer', row), text: row.terms || '', ref: roleRef(row.role) })),
    ...dates.filter((row) => row.status !== 'offer' && row.follow).map((row) => day(row.follow, { topic: TIMELINE_TOPICS.applications, title: named('Follow up', row), ref: roleRef(row.role) })),
    ...calls.map((row) => ({ at: row.at, day: todayInDublin(Date.parse(row.at)), timed: true, next: true, late: false, kind: '', topic: TIMELINE_TOPICS.messages, title: row.kind === 'session' ? 'Session' : 'Call', text: row.minutes + ' minutes', who: timelineWho(row.who), ref: null })),
    ...tasks.map((row) => day(row.at, { topic: TIMELINE_TOPICS.team, title: 'Task: ' + row.title, who: timelineWho(row.who), ref: '#tasks?task=' + encodeURIComponent(row.id) })),
    ...services.map((row) => day(row.at, { topic: TIMELINE_TOPICS.service, title: 'Service ends: ' + (SERVICE_ACCESS.get(row.service) || row.service) })),
    ...(permission?.end ? [day(permission.end, { kind: 'warn', topic: TIMELINE_TOPICS.service, title: permission.end < today ? 'Work permission ended' : 'Work permission ends' })] : []),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function timelineAsked(query) {
  const before = query.get('before'), topic = query.get('topic') || '';
  if (before !== null && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3}Z)?~?$/.test(before)) fail(422, 'Choose a valid page of the timeline.');
  if (topic && !Object.hasOwn(TIMELINE_TOPICS, topic)) fail(422, 'Choose a topic: ' + Object.keys(TIMELINE_TOPICS).join(', ') + '.');
  return { before, topic };
}
async function timelineOf(db, asked) {
  const [past, next] = await Promise.all([timelineEntries(db, asked), asked.before ? [] : timelineAhead(db, asked)]);
  return { entries: [...next, ...past.entries], before: past.before };
}

// The customer's window, tab Timeline.
async function customerTimeline(env, id, query) {
  const db = gatherReads(env.DB);
  const asked = timelineAsked(query);
  const [person, page] = await Promise.all([stmt(db, 'SELECT id FROM candidates WHERE id = ?', id).first(), timelineOf(db, { customer: id, ...asked })]);
  if (!person) fail(404, 'This customer was not found.');
  return json({ ...page, topics: Object.entries(TIMELINE_TOPICS) });
}

// ---------- One role ----------
const ROLE_GONE = 'This role is not here any more. It was deleted.';
// Why the role was chosen, as the tool weighed it: for the team only, and only with one opened role.
function roleWhy(evalText, fitText) {
  const seen = jsonOr(evalText, null), fit = jsonOr(fitText, null);
  if (!seen && !fit) return null;
  const list = (value) => (Array.isArray(value) ? value : []);
  return { score: fit?.score ?? null, verdict: fit?.verdict || '', flags: list(fit?.flags), sure: seen?.confidence || '', real: seen?.real || '', missing: list(seen?.gaps), first: list(seen?.lead),
    reasons: list(seen?.rows).filter((row) => row?.need).map(({ need, weight = null, fit: how = '', proof = '' }) => ({ need, weight, fit: how, proof })), at: seen?.at || null };
}

async function roleTimelineRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/roles\/([^/]+)(?:\/(timeline|advert|notes)(?:\/([^/]+))?)?$/);
  if (!match) return null;
  const id = decodePath(match[1]), what = match[2] || '', noteId = match[3] ? decodePath(match[3]) : '';
  const role = await stmt(env.DB, `SELECT m.id, m.candidate_id AS customer, m.role, m.company, m.eval_json AS seen, m.fit_json AS fit, a.id AS application, a.status, a.offer_terms AS terms, a.offer_until AS until, d.read_at AS readAt, length(d.body) AS size, m.run_id AS run, m.withdrawn_at AS withdrawn,
      EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = m.id) AS queued, (SELECT f.job_id FROM job_fits f WHERE f.candidate_id = m.candidate_id AND f.match_id = m.id) AS find,
      EXISTS (SELECT 1 FROM service_deletion_requests x WHERE x.candidate_id = m.candidate_id) AS leaving
    FROM matches m LEFT JOIN applications a ON a.match_id = m.id LEFT JOIN role_adverts d ON d.match_id = m.id WHERE m.id = ?`, id).first();
  if (!role) fail(404, ROLE_GONE);
  if (what === 'notes') {
    if (request.method === 'POST' && !noteId) return roleNoteAdd(request, env, user, role);
    if (request.method === 'DELETE' && noteId) return roleNoteRemove(env, user, role, noteId);
    fail(405, 'Use POST to add a note and DELETE to take one away.');
  }
  if (what === 'advert' && request.method === 'PUT') return roleAdvertPaste(request, env, user, role);
  if (request.method !== 'GET' || noteId) fail(405, 'Use GET to read this role.');
  const some = applyOnly(roleCan(await operationsRole(env, user))); // "Applications": what is about applying, and no way to other pages
  if (what === 'advert') {
    const row = await stmt(env.DB, 'SELECT body, read_at AS readAt FROM role_adverts WHERE match_id = ?', id).first();
    if (!row) fail(404, 'The text of this advert was not kept.');
    return json(row);
  }
  const page = await timelineOf(env.DB, { customer: role.customer, role: id, ...timelineAsked(url.searchParams) });
  if (what === 'timeline') return json(some ? applyEntries(page) : page);
  // Where else this role stands. Its CVs, tasks, messages and interview are in the list itself.
  const links = [role.run && ['Run that found it', '#control?run=' + encodeURIComponent(role.run)], role.queued && ['Apply queue', '#apply-queue?match=' + encodeURIComponent(id)],
    ['submitted', 'interview'].includes(role.status) && !role.withdrawn && ['Hiring contacts', '#hiring-contacts?role=' + encodeURIComponent(id)], role.find && ['Jobs found', '#jobs-found?job=' + role.find]]
    .filter(Boolean).map(([text, ref]) => ({ text, ref }));
  const answer = { links, role: { id, customerId: role.customer, role: role.role, company: role.company }, why: roleWhy(role.seen, role.fit), advert: role.readAt ? { readAt: role.readAt, size: role.size } : null,
    offer: role.status === 'offer' ? { terms: role.terms || '', until: role.until || '' } : null, ...page };
  return json(some ? applyRoleStory(answer) : answer);
}

// ---------- Notes ----------
// Every note stays (role_notes). The newest one also stands where it always stood: with the application, or in the Apply queue while there is no
// application. A note that is written over is kept by the triggers of migration 0053, whoever writes over it.
const roleNoteWriter = (user) => (user.isAgent ? 'agent:' + (user.name || 'system') : user.email);
// For the batch that saves the note itself. where: SQL on a (applications), q (applydesk_queue), m (matches).
const roleNoteKept = (db, kind, where, body, user, at, ...params) => stmt(db, `INSERT INTO role_notes (id, match_id, candidate_id, kind, body, written_by, created_at)
  SELECT ?1, m.id, m.candidate_id, '${kind}', ?2, ?3, ?4 FROM matches m ${kind === 'queue' ? 'JOIN applydesk_queue q ON q.match_id = m.id' : 'JOIN applications a ON a.match_id = m.id'} WHERE ${where} RETURNING id`,
crypto.randomUUID(), body, roleNoteWriter(user), at, ...params);

async function roleNoteAdd(request, env, user, role) {
  const db = env.DB;
  const { note } = await readJson(request, 8192);
  const body = field(note, 'Note', 1000, true);
  if (role.leaving) fail(409, 'This customer asked us to delete their data. Nothing can be written any more.');
  const at = now(), kind = role.application ? 'application' : 'queue';
  // The moment of the application does not change: an open form about it stays good, and it did not move.
  const [, , saved] = await batch(db, [
    stmt(db, 'UPDATE applications SET notes = ?1 WHERE match_id = ?2', body, role.id),
    stmt(db, 'UPDATE applydesk_queue SET note = substr(?1, 1, 500) WHERE match_id = ?2 AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?2)', body, role.id),
    stmt(db, `INSERT INTO role_notes (id, match_id, candidate_id, kind, body, written_by, created_at) SELECT ?1, id, candidate_id, CASE WHEN EXISTS (SELECT 1 FROM applications WHERE match_id = ?5) THEN 'application' ELSE 'queue' END, ?2, ?3, ?4
      FROM matches WHERE id = ?5 RETURNING id, kind`, crypto.randomUUID(), body, roleNoteWriter(user), at, role.id),
    trackActivity(db, 'staff', user, 'Note added to a role', role.id, at, { candidateId: role.customer, details: { role: role.id }, afterWrite: true }),
  ]);
  const row = saved.results?.[0];
  if (!row) fail(404, ROLE_GONE);
  return json({ note: { id: row.id, kind: row.kind || kind, body, who: user.email, at } }, 201);
}

// The newest note that is left takes the place of the one that is gone. 'application' and 'queue' name a note that no row was made of yet.
async function roleNoteRemove(env, user, role, noteId) {
  const db = env.DB, at = now();
  const older = noteId === 'application' || noteId === 'queue';
  const note = older ? await stmt(db, noteId === 'queue' ? 'SELECT note AS body FROM applydesk_queue WHERE match_id = ?' : 'SELECT notes AS body FROM applications WHERE match_id = ?', role.id).first()
    : await stmt(db, 'SELECT body FROM role_notes WHERE id = ? AND match_id = ?', noteId, role.id).first();
  if (!note?.body) fail(404, 'This note was taken away already.');
  const left = `(SELECT body FROM role_notes WHERE match_id = ?1 AND kind = '#' AND id <> ?3 AND NOT (?4 AND body = ?2 AND written_by = '') ORDER BY created_at DESC, rowid DESC LIMIT 1)`;
  await batch(db, [
    stmt(db, `UPDATE applications SET notes = COALESCE(${left.replace('#', 'application')}, '') WHERE match_id = ?1 AND notes = ?2`, role.id, note.body, noteId, Number(older)),
    stmt(db, `UPDATE applydesk_queue SET note = ${left.replace('#', 'queue')} WHERE match_id = ?1 AND note = substr(?2, 1, 500)`, role.id, note.body, noteId, Number(older)),
    // Taken out of its place a note without a row got one from the trigger.
    stmt(db, "DELETE FROM role_notes WHERE match_id = ?1 AND (id = ?3 OR (?4 AND body = ?2 AND written_by = ''))", role.id, note.body, noteId, Number(older)),
    trackActivity(db, 'staff', user, 'Note taken off a role', role.id, at, { candidateId: role.customer, details: { role: role.id } }),
  ]);
  return new Response(null, { status: 204 });
}

// ---------- The text of the advert ----------
// The tool sends the text it read once, when it has written the CV, so an interview can be prepared after the advert has closed. It is kept and
// shown as text only, to the team only. The same text again changes nothing; a new one takes the place of the old one.
const ADVERT_MOST = 60000;
const ADVERT_LEAST = 60; // words, as LEAST in applyjet/gradharbour/run.py: with fewer it is not the whole advert
const advertText = (text) => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const ADVERT_KEPT = `INSERT INTO role_adverts (match_id, body, agent, read_at) SELECT id, ?2, ?3, ?4 FROM matches WHERE id = ?1
      ON CONFLICT(match_id) DO UPDATE SET body = excluded.body, agent = excluded.agent, read_at = excluded.read_at`;
// A text whose agent is an email address was pasted by that person, and one with this start was read in the browser of a computer, as a person sees the page
// (window-link.mjs): the tool then takes it before the page (agentContext, advertBy).
const ADVERT_BROWSER = 'browser:';
function ADVERT_PASTED() { return "(instr(d.agent, '@') > 0 OR d.agent LIKE 'browser:%')"; }

// Some pages let no program read them, and nothing goes around that. A person opens the page, copies the advert and pastes it here. The role is no longer
// "Page unreadable", and the tool hears of the change with the next look at the customer's list.
async function roleAdvertPaste(request, env, user, role) {
  const db = env.DB, { text } = await readJson(request, ADVERT_MOST * 4);
  return advertGiven(db, text, role, user.email, (at) => trackActivity(db, 'staff', user, 'Advert pasted', role.id, at, { candidateId: role.customer, details: { role: role.id }, afterWrite: true }));
}
// by: who gave the text, as it is kept. line: the line of the log for it.
async function advertGiven(db, text, role, by, line) {
  if (typeof text !== 'string') fail(422, 'Send the text of the advert.');
  const body = advertText(text), words = body.split(/\s+/).filter(Boolean).length;
  if (words < ADVERT_LEAST) fail(422, 'This is not the whole advert: it has only ' + words + (words === 1 ? ' word.' : ' words.') + ' Copy all of it.');
  if (body.length > ADVERT_MOST) fail(422, 'This is longer than one advert. Paste only the advert of this role.');
  if (role.leaving) fail(409, 'This customer asked us to delete their data. Nothing can be written any more.');
  if (role.application) fail(409, 'This role is already applied for. What was sent stays as it is.');
  const at = now();
  await batch(db, [stmt(db, ADVERT_KEPT, role.id, body, by, at),
    stmt(db, `UPDATE applydesk_queue SET reason = CASE WHEN state = 'ready-to-decide' AND reason = 'unreadable' THEN NULL ELSE reason END, note = CASE WHEN state = 'ready-to-decide' AND reason = 'unreadable' THEN NULL ELSE note END,
      updated_at = ?2 WHERE match_id = ?1`, role.id, at), line(at)]);
  return json({ advert: { readAt: at, size: body.length } }, 201);
}

async function roleAdvertRead(request, env, url, roleId) {
  const person = await agentPerson(env.DB, url.searchParams.get('candidateId'), request.headers.get('X-Candidate-Email'));
  agentAllowed(person, 'match', undefined, 403);
  const row = await stmt(env.DB, 'SELECT d.body AS text, d.read_at AS readAt FROM matches m JOIN role_adverts d ON d.match_id = m.id WHERE m.id = ?1 AND m.candidate_id = ?2', roleId, person.candidateId).first();
  return json(row || fail(404, 'No advert is kept for this role of this person.'));
}

async function roleAdvertRoute(request, env, agent, roleId) {
  const db = env.DB;
  if (contentType(request) !== 'text/plain') fail(415, 'Send the text of the advert as text/plain.');
  let body;
  try { body = new TextDecoder('utf-8', { fatal: true }).decode(await readBody(request, ADVERT_MOST * 4)); }
  catch (error) { if (error instanceof ApiError) throw error; fail(422, 'Send the text of the advert in UTF-8.'); }
  body = advertText(body);
  if (!body || body.length > ADVERT_MOST) fail(422, 'Send the text of the advert, up to ' + ADVERT_MOST + ' characters.');
  const person = await agentPerson(db, request.headers.get('X-Candidate-Id'), request.headers.get('X-Candidate-Email'));
  agentAllowed(person, 'match', undefined, 403);
  const role = await stmt(db, 'SELECT m.id, d.body = ?3 AS same FROM matches m LEFT JOIN role_adverts d ON d.match_id = m.id WHERE m.id = ?1 AND m.candidate_id = ?2', roleId, person.candidateId, body).first();
  if (!role) fail(404, 'This role is not one of this person.');
  if (role.same) return json({ state: 'duplicate', id: role.id });
  const at = now();
  await batch(db, [stmt(db, ADVERT_KEPT, role.id, body, agent.name, at),
    trackActivity(db, 'agent', agent, 'Advert kept', role.id, at, { candidateId: person.candidateId, afterWrite: true })]);
  return json({ state: 'created', id: role.id }, 201);
}
