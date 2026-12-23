// The weekly and the monthly report (Deepak, 23 Dec 2026: every weekly and monthly report we send is in the customer's dashboard and is
// emailed too). One place for who gets one, what it says, the list, the page and "send now", so the email, the list, the page and the
// numbers on the dashboard are counted by one rule (progressFirstReach, customer-services.mjs).
//   GET  /api/me/reports                    this week and this month so far, then every report we made for the customer, newest first
//   GET  /api/report/weekly?week=<day>      the page for the week that holds that day (without it: this week so far)
//   GET  /api/report/monthly?month=YYYY-MM  the page for that month (without it: this month so far)
//   GET  /api/staff/candidates/:id/reports  the same list for the team, with why an email was not sent, and the sender
//   GET  /api/staff/candidates/:id/weekly and /monthly              the same pages
//   POST /api/staff/candidates/:id/weekly-email and /monthly-email  make the report now and send it
// A report is one service_mail row: kind 'weekly' (weekly-<customer>-<the day it was made>, with -team when the team sent it) or
// 'monthly' (monthly-<customer>-<YYYY-MM>). Its payload_json is what the email says (jobMailCopy, job-updates.mjs), so the list shows
// the numbers that were sent. The page counts again: an application somebody wrote down late is in it.
const REPORTS = { weekly: { name: 'weekly report', param: 'week' }, monthly: { name: 'monthly report', param: 'month' } };
// One run makes the reports of at most this many customers, because of the 10 ms of processor time a run gets on the Free plan; the
// hourly ops run makes the rest (customerWeeklyDue, customerMonthlyDue).
const REPORT_RUN = 20;
const REPORT_EMAIL_ROLES = 50; // an email lists this many applications and says how many more the dashboard has
const REPORT_EMAIL_ANSWERS = 20;
const REPORT_PAGE_ROLES = 20; // the page shows this many and folds the rest
const REPORT_FIRST_DAY = '2020-01-01';

// ---------- Periods ----------
// A calendar month as customerWeek gives a week: midnight Irish time to midnight Irish time. day: any date (YYYY-MM-DD) in it.
function customerMonth(day) {
  const startDay = day.slice(0, 7) + '-01';
  const endDay = accessAddDays(startDay, 32).slice(0, 7) + '-01';
  return { startDay, endDay, start: dublinMidnight(startDay), end: dublinMidnight(endDay) };
}
const reportPeriod = (kind, day) => (kind === 'monthly' ? customerMonth(day) : customerWeek(day));
const reportBefore = (kind, period) => reportPeriod(kind, accessAddDays(period.startDay, -1));
// What a report made today is about: the month, or on a Monday the week, that just ended; on any other day this week so far.
const reportLast = (kind, today) => (kind === 'monthly' ? reportBefore(kind, customerMonth(today)) : customerReportWeek(today));

// "28 December 2026 to 3 January 2027", "11 to 17 January 2027"; without the year "1 to 6 December". last is the last day in it.
function reportRange(first, last, year = true) {
  const [from, to] = [first, last].map((day) => accessDayWords(day).split(' '));
  const end = to.slice(0, year ? 3 : 2).join(' ');
  if (first === last) return end;
  return from.slice(0, year && from[2] !== to[2] ? 3 : from[1] !== to[1] || from[2] !== to[2] ? 2 : 1).join(' ') + ' to ' + end;
}
const reportMonthName = (period) => accessDayWords(period.startDay).split(' ')[1];
const reportLabel = (kind, period) => (kind === 'monthly' ? accessDayWords(period.startDay).split(' ').slice(1).join(' ')
  : reportRange(period.startDay, accessAddDays(period.endDay, -1)));
const reportHref = (kind, period, base = '/api/report/') => base + kind + '?' + REPORTS[kind].param + '='
  + (kind === 'monthly' ? period.startDay.slice(0, 7) : period.startDay);
// "in December"; "this week" while it lasts and "that week" after it.
const reportWhen = (kind, period, today) => (kind === 'monthly' ? 'in ' + reportMonthName(period) : period.endDay > today ? 'this week' : 'that week');

// ?week=YYYY-MM-DD or ?month=YYYY-MM on a report page; without it, the week or month that is running. Nothing in the future.
function reportParam(kind, url, today = todayInDublin()) {
  const value = url.searchParams.get(REPORTS[kind].param);
  if (!value) return reportPeriod(kind, today);
  const day = kind === 'monthly' ? value + '-01' : value;
  const date = new Date(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day || day < REPORT_FIRST_DAY
    || reportPeriod(kind, day).startDay > today) fail(422, 'Choose a valid ' + REPORTS[kind].param + '.');
  return reportPeriod(kind, day);
}

// ---------- What a report says ----------
// When each role first reached a step, worked out once, so one read of a customer's roles answers for any week or month.
const REPORT_STEPS = [['submitted', 'submitted'], ['replies', 'reply'], ['interviews', 'interview'], ['offers', 'offer']];
const reportReach = (roles) => roles.map((role) => Object.fromEntries(REPORT_STEPS.map(([name, stage]) => [name, progressFirstReach(role, stage)])));
function reportCounts(reach, { start, end }) {
  const [from, to] = [Date.parse(start), Date.parse(end)];
  return Object.fromEntries(REPORT_STEPS.map(([name]) => [name, reach.filter((role) => role[name] !== null && role[name] >= from && role[name] < to).length]));
}

// An employer's answer in words, and which of two on one day says more. An automatic receipt is not an answer.
function reportAnswer(step) {
  if (!['reply', 'interview', 'offer', 'rejected'].includes(step.stage)) return null;
  const note = String(step.note || '').toLowerCase();
  if (step.stage === 'offer' || note === 'offer') return { rank: 4, words: 'offer' };
  if (step.stage === 'interview' || note.startsWith('interview')) return { rank: note ? 3.5 : 3, words: note || 'interview' };
  if (step.stage === 'rejected' || ['rejected', 'rejection', 'not progressing'].includes(note)) return { rank: 2, words: 'unsuccessful' };
  return { rank: 1, words: note || 'employer reply' };
}

// Everything one report says, for the email and the page. db may be a gatherReads, so many customers are read together. weekly: with the
// month week by week, which only the page shows.
async function customerReport(db, id, kind, period, { today = todayInDublin(), weekly = false } = {}) {
  const before = reportBefore(kind, period);
  // How many of the roles have an answer so far: a month's own roles; for a week the 30 days up to its end, as in one week few employers answer.
  const shareTo = kind === 'weekly' && period.endDay > today ? accessAddDays(today, 1) : period.endDay;
  const shareFrom = kind === 'weekly' ? accessAddDays(shareTo, -30) : period.startDay;
  const readFrom = shareFrom < before.startDay ? shareFrom : before.startDay;
  // Next steps are about now, so only the report that is running or the last one has them.
  const recent = period.endDay > today || period.startDay === reportLast(kind, today).startDay;
  const [customer, roles, scores, deliverables, waiting, permission, sessions] = await Promise.all([
    stmt(db, `SELECT c.email, c.created_at AS createdAt, ap.mode, ${CUSTOMER_NAME} AS name FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE c.id = ?`, id).first(),
    customerProgress(db, id, { moved: { startDay: readFrom, endDay: period.endDay, start: dublinMidnight(readFrom), end: period.end } }),
    // One average for each kind of CV score: the keyword match (ATS Hound, out of 100) and the engine's requirements found (%).
    stmt(db, `SELECT ROUND(AVG(CASE WHEN kind = 'ats-hound' THEN score END)) AS atsAverage, ROUND(AVG(CASE WHEN kind = 'requirements' THEN score END)) AS matchAverage
      FROM (SELECT v.ats_score AS score, ${cvAtsKind('v')} AS kind FROM application_cv_versions v
        WHERE v.candidate_id = ? AND v.created_at >= ? AND v.created_at < ? AND v.ats_score IS NOT NULL)`, id, period.start, period.end).first(),
    listDeliverables(db, id),
    ...(recent ? [stmt(db, `SELECT COUNT(*) AS total FROM matches m WHERE m.candidate_id = ? AND ${matchWaitingSql('m')}`, id).first(),
      customerPermission(db, id), customerSessions(db, id)] : []),
  ]);
  const reach = reportReach(roles);
  const [from, to] = [Date.parse(period.start), Date.parse(period.end)];
  const list = roles.map((role, index) => ({ role, at: reach[index].submitted })).filter(({ at }) => at !== null && at >= from && at < to)
    .sort((a, b) => b.at - a.at).map(({ role, at }) => ({ company: role.company, role: role.role, day: todayInDublin(at),
      status: role.unconfirmed && role.stage === 'submitted' ? 'emailed' : role.stage,
      ...(role.appliedBy === 'customer' ? { byYou: true } : {}), ...(role.atsKind === 'ats-hound' && Number.isInteger(role.atsScore) ? { ats: role.atsScore } : {}) }));
  // One line for a role and a day: an interview the employer wrote about and the team then set as the status is one answer.
  const answers = roles.flatMap((role) => {
    const days = new Map();
    for (const step of role.timeline) {
      const answer = reportAnswer(step);
      const time = answer ? Date.parse(step.date) : NaN;
      if (!(time >= from && time < to)) continue;
      const day = todayInDublin(time);
      if (!(days.get(day)?.rank >= answer.rank)) days.set(day, { ...answer, time });
    }
    return [...days].map(([day, { words, time }]) => ({ company: role.company, role: role.role, day, time, category: words }));
  }).sort((a, b) => b.time - a.time).map(({ time, ...answer }) => answer);
  const share = { applied: 0, replies: 0, interviews: 0, when: kind === 'weekly' ? 'in the 30 days to ' + reportRange(accessAddDays(shareTo, -1), accessAddDays(shareTo, -1), false) : reportWhen(kind, period, today) };
  const [shareStart, shareEnd] = [shareFrom, shareTo].map((day) => Date.parse(dublinMidnight(day)));
  for (const role of reach) if (role.submitted !== null && role.submitted >= shareStart && role.submitted < shareEnd) {
    share.applied += 1;
    if (role.replies !== null) share.replies += 1;
    if (role.interviews !== null) share.interviews += 1;
  }
  // For the page: a month week by week, cut at its two ends. The weeks that have not begun are left out.
  const weeks = [];
  for (let day = period.startDay; weekly && day < period.endDay && day <= today;) {
    const monday = customerWeek(day).endDay;
    const next = monday < period.endDay ? monday : period.endDay;
    weeks.push({ label: reportRange(day, accessAddDays(next, -1), false), ...reportCounts(reach, { start: dublinMidnight(day), end: dublinMidnight(next) }) });
    day = next;
  }
  const nextSteps = [];
  if (recent) {
    if (customer?.mode === 'paused') nextSteps.push('Your applications are paused. You can start them again in your dashboard.');
    else if (waiting.total) nextSteps.push('Our team is checking ' + waiting.total + ' new job' + (waiting.total === 1 ? '' : 's') + ' for you.');
    for (const item of deliverables) if (item.status === 'in_progress') nextSteps.push('We are working on your ' + item.label + '.');
    const upcoming = sessions.filter((item) => item.status === 'booked' && item.startsAt > now()).at(-1); // newest first, so the last one is the next one
    nextSteps.push(upcoming ? 'Your next session is ' + introCallLabel(upcoming.startsAt) + '.' : 'Book a 1-on-1 session from your dashboard if you would like to talk it through.');
    if (permission.daysLeft !== null && permission.daysLeft >= 0 && permission.daysLeft <= 90) {
      nextSteps.push('You told us your permission ends in ' + permission.daysLeft + ' days. Check your own position with the official source.');
    }
  }
  return { kind, period, today, label: reportLabel(kind, period), when: reportWhen(kind, period, today), name: customer?.name || customer?.email || '',
    joined: customer?.createdAt || null, counts: reportCounts(reach, period),
    // Nothing to compare the first week or month of a customer with.
    before: customer && customer.createdAt < before.end ? { ...reportCounts(reach, before), name: kind === 'monthly' ? reportMonthName(before) : null } : null,
    shortlisted: roles.filter(({ timeline: [found] }) => found.date >= period.start && found.date < period.end).length,
    roles: list, answers, share, weeks, finished: deliverables.filter((item) => item.status === 'delivered' && item.updatedAt >= period.start && item.updatedAt < period.end).map((item) => item.label),
    atsAverage: scores?.atsAverage ?? null, matchAverage: scores?.matchAverage ?? null, nextSteps };
}

// The part of a report its email needs, saved with the row (payload_json).
function reportPayload(report) {
  const { kind, period, label, when, counts, before, share, finished, nextSteps } = report;
  return { [REPORTS[kind].param]: { start: period.startDay, end: period.endDay }, label, when, counts, ...(kind === 'monthly' && before ? { before } : {}),
    unconfirmed: report.roles.filter((role) => role.status === 'emailed').length, share,
    roles: report.roles.slice(0, REPORT_EMAIL_ROLES).map(({ day, ...role }) => role), moreRoles: Math.max(0, report.roles.length - REPORT_EMAIL_ROLES),
    replies: report.answers.slice(0, REPORT_EMAIL_ANSWERS).map(({ day, ...answer }) => answer), moreReplies: Math.max(0, report.answers.length - REPORT_EMAIL_ANSWERS),
    finished, nextSteps };
}

// ---------- Who gets one ----------
// Why a customer gets no report for a period, or NULL. Everyone whose service is on gets one, also when nothing was sent. A paused
// customer, or one with no service on record, gets one when something was sent in the period; one who stopped the service gets none.
// c: candidates, ap: application_permissions; ?1: the end of the period, ?2 and ?3: its first day and the day after its last.
const reportRefusal = () => `CASE WHEN c.created_at >= ?1 THEN 'joined'
  WHEN EXISTS (SELECT 1 FROM service_deletion_requests x WHERE x.candidate_id = c.id) THEN 'deleting'
  WHEN NOT ${weeklyServed('c.id', '?2')} THEN 'ended'
  WHEN ap.mode = 'active' THEN NULL
  WHEN ap.mode = 'withdrawn' THEN 'off'
  WHEN NOT EXISTS (SELECT 1 FROM matches m LEFT JOIN applications a ON a.match_id = m.id LEFT JOIN delegated_work d ON d.id = m.id AND d.candidate_id = m.candidate_id
    WHERE m.candidate_id = c.id AND CASE WHEN a.id IS NOT NULL THEN ${SENT_DAY} WHEN d.state = 'emailed' THEN d.delivery_day END >= ?2
      AND CASE WHEN a.id IS NOT NULL THEN ${SENT_DAY} WHEN d.state = 'emailed' THEN d.delivery_day END < ?3) THEN CASE WHEN ap.mode = 'paused' THEN 'quiet' ELSE 'off' END END`;
const REPORT_REFUSED = {
  joined: (kind, label) => 'This customer joined after ' + label + '.',
  deleting: () => 'This customer asked for their account to be deleted, so no report goes out.',
  ended: () => 'This customer’s paid service has ended.',
  off: (kind) => 'This customer’s Application Support is not on, so they get no ' + REPORTS[kind].name + '.',
  quiet: (kind, label, when) => 'Their Application Support is paused and nothing was sent ' + (kind === 'monthly' ? 'in ' + label : when) + ', so there is no report.',
};
const reportKey = (kind, id, period, today) => kind + '-' + id + '-' + (kind === 'monthly' ? period.startDay.slice(0, 7) : today);

// Makes the reports of a period for the customers who do not have theirs yet, at most limit of them: their weeks or months are read
// together (gatherReads) and saved in one batch, so a run needs about ten database calls however many customers it takes. Returns
// { queued, more }; more is true while some still wait. email: only this customer (the pilot).
async function reportsQueue(db, kind, { email = null, limit = REPORT_RUN } = {}) {
  const at = now();
  const today = todayInDublin();
  const period = reportLast(kind, today);
  const [head, tail] = reportKey(kind, '\n', period, today).split('\n');
  const waiting = await all(stmt(db, `SELECT id FROM (SELECT c.id, ${reportRefusal()} AS refusal FROM candidates c LEFT JOIN application_permissions ap ON ap.candidate_id = c.id
      WHERE (?4 IS NULL OR c.email = ?4) AND NOT EXISTS (SELECT 1 FROM service_mail s WHERE s.id = ?5 || c.id || ?6))
    WHERE refusal IS NULL ORDER BY id LIMIT ?7`, period.end, period.startDay, period.endDay, email, head, tail, limit + 1));
  const reads = gatherReads(db);
  let failed = null;
  const rows = await Promise.all(waiting.slice(0, limit).map(async ({ id }) => {
    // One customer's records that can not be read never hold back the others; the run then ends as failed and is tried again.
    try { return [id, JSON.stringify(reportPayload(await customerReport(reads, id, kind, period, { today })))]; }
    catch (error) { failed ||= error; return null; }
  }));
  const ready = rows.filter(Boolean);
  if (ready.length) await batch(db, ready.map(([id, payload]) => stmt(db, 'INSERT OR IGNORE INTO service_mail (id, candidate_id, kind, next_at, payload_json) VALUES (?, ?, ?, ?, ?)',
    head + id + tail, id, kind, at, payload)));
  if (failed) throw failed;
  return { queued: ready.length, more: waiting.length > limit };
}

// The monthly run: from 09:00 UTC on the 1st, once a month, by the hourly ops run (opsHourly). A run that failed, or could not make
// every report, is tried again each hour. The first two weeks only: after that last month is old news.
const MONTHLY_HOUR = 9; // UTC, after the weekly run when the 1st is a Monday
const MONTHLY_LAST_DAY = 14;
async function customerMonthlyDue(env, at) {
  const today = jobDay();
  // Irish and UTC day the same: in summer the Irish 1st starts at 23:00 UTC the day before.
  if (Number(today.slice(8)) > MONTHLY_LAST_DAY || at.slice(0, 10) !== today || new Date(at).getUTCHours() < MONTHLY_HOUR) return false;
  return !await stmt(env.DB, "SELECT 1 FROM ops_runs WHERE job = 'monthly' AND status = 'ok' AND started_at >= ? LIMIT 1", customerMonth(today).start).first();
}
async function customerMonthlyRun(env) {
  const { queued, more } = await reportsQueue(env.DB, 'monthly');
  if (more) throw Object.assign(new Error('Monthly reports not all made'), { name: 'MonthlyNotFinished' });
  return { queued };
}

// What "send now" would send this customer: the period, its row in service_mail, and when that went out already or why they get none.
// A month's report goes once, and a weekly report sent in the last 6 days counts as sent (audit 17 Dec 2026).
async function reportNext(db, id, kind, today) {
  const period = reportLast(kind, today);
  const label = reportLabel(kind, period);
  const key = reportKey(kind, id, period, today) + (kind === 'weekly' ? '-team' : '');
  const { refusal, sentAt } = await stmt(db, `SELECT ${reportRefusal()} AS refusal, (SELECT MAX(s.sent_at) FROM service_mail s
      WHERE s.candidate_id = c.id AND s.kind = ?5 AND (s.id = ?6 OR (s.kind = 'weekly' AND s.sent_at > ?7))) AS sentAt
    FROM candidates c LEFT JOIN application_permissions ap ON ap.candidate_id = c.id WHERE c.id = ?4`, period.end, period.startDay, period.endDay, id, kind, key, weeklyGap()).first();
  return { period, label, key, sentAt, refused: refusal ? REPORT_REFUSED[refusal](kind, label, reportWhen(kind, period, today)) : null };
}

// ---------- The list ----------
// What became of a report's email. The customer sees that a report is ready; the team also sees why its email did not go.
function reportState(row, staff) {
  if (row.sentAt) return { state: 'emailed', at: row.sentAt };
  const ended = String(row.error || '').startsWith(SERVICE_MAIL_ENDED) ? row.error : row.attempts >= SERVICE_MAIL_TRIES ? SERVICE_MAIL_ENDED + 'refused ' + SERVICE_MAIL_TRIES + ' times.' : null;
  if (ended) return staff ? { state: 'not-sent', at: row.queuedAt, note: ended } : { state: 'ready', at: row.queuedAt };
  return { state: 'waiting', at: row.queuedAt, ...(staff && row.attempts ? { note: 'Tried ' + row.attempts + ' time' + (row.attempts === 1 ? '' : 's') + (row.error ? ': ' + row.error : '.') } : {}) };
}

async function customerReports(env, id, { staff = false } = {}) {
  const today = todayInDublin();
  const [week, month] = [customerWeek(today), customerMonth(today)];
  const [first, last] = [week.startDay < month.startDay ? week : month, week.endDay > month.endDay ? week : month];
  const db = gatherReads(env.DB);
  const [rows, roles, ...next] = await Promise.all([
    all(stmt(db, `SELECT id, kind, next_at AS queuedAt, sent_at AS sentAt, attempts, bridge_error AS error, json_extract(payload_json, '$.counts') AS counts,
        COALESCE(json_extract(payload_json, '$.total'), 0) + COALESCE(json_extract(payload_json, '$.emailTotal'), 0) AS total,
        COALESCE(json_extract(payload_json, '$.month.start'), json_extract(payload_json, '$.week.start')) AS startDay
      FROM service_mail WHERE candidate_id = ? AND kind IN ('weekly', 'monthly') ORDER BY next_at DESC, id DESC LIMIT 1000`, id)),
    customerProgress(db, id, { moved: { startDay: first.startDay, start: first.start, endDay: last.endDay, end: last.end } }),
    ...(staff ? Object.keys(REPORTS).map((kind) => reportNext(db, id, kind, today)) : []),
  ]);
  const base = staff ? '/api/staff/candidates/' + encodeURIComponent(id) + '/' : undefined;
  const item = (kind, period, counts) => ({ kind, label: reportLabel(kind, period), from: period.startDay, to: accessAddDays(period.endDay, -1), counts, href: reportHref(kind, period, base) });
  // Two emails about one week (the team's "send now" and the Monday run) are one report: the one that went out last, or else the newest.
  const made = new Map();
  for (const row of rows) {
    // A row from before 17 Dec 2026 has no week: it is the one that customerReportWeek gives for the day in its id.
    const day = row.startDay || customerReportWeek(row.id.match(/(\d{4}-\d{2}-\d{2})(?:-team)?$/)?.[1] || todayInDublin(Date.parse(row.queuedAt))).startDay;
    const key = row.kind + day;
    const known = made.get(key)?.row;
    if (!known || (row.sentAt && (!known.sentAt || known.sentAt < row.sentAt))) made.set(key, { row, period: reportPeriod(row.kind, day) });
  }
  const reach = reportReach(roles);
  return { current: { week: item('weekly', week, reportCounts(reach, week)), month: item('monthly', month, reportCounts(reach, month)) },
    reports: [...made.values()].sort((a, b) => b.period.end.localeCompare(a.period.end) || a.row.kind.localeCompare(b.row.kind))
      .map(({ row, period }) => ({ ...item(row.kind, period, jsonOr(row.counts, { submitted: row.total, replies: null, interviews: null, offers: null })), ...reportState(row, staff) })),
    ...(staff ? { mail: { ready: serviceMailReady(env), sender: serviceMailSender(env) },
      send: Object.fromEntries(Object.keys(REPORTS).map((kind, index) => [kind, { label: next[index].label, ...(next[index].refused ? { refused: next[index].refused } : next[index].sentAt ? { sentAt: next[index].sentAt } : {}) }])) } : {}) };
}

// ---------- "Send now" ----------
// The team sends one customer their report: last month's, or the week the Monday run would report (this week so far between Mondays).
// Made again from the records as they are now and sent at once when a sender is set up. Never twice (reportNext).
async function staffSendReport(env, user, id, kind, origin) {
  const db = env.DB;
  const today = todayInDublin();
  const { period, key, refused, sentAt } = await reportNext(db, id, kind, today);
  if (refused) fail(409, refused);
  const answer = async (state, already) => json({ state, ...(already ? { sentAt: already } : {}), ...await customerReports(env, id, { staff: true }) });
  if (sentAt) return answer('already-sent', sentAt);
  const payload = JSON.stringify(reportPayload(await customerReport(gatherReads(db), id, kind, period, { today })));
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO service_mail (id, candidate_id, kind, next_at, payload_json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, next_at = excluded.next_at, attempts = 0, bridge_error = NULL WHERE service_mail.sent_at IS NULL`,
    key, id, kind, at, payload),
    trackActivity(db, 'staff', user, (kind === 'monthly' ? 'Monthly' : 'Weekly') + ' report queued', key, at, { candidateId: id }),
  ]);
  const result = await deliverWeekly(env, origin, key);
  // Nothing sent and nothing refused: another press or the 5-minute job had it first.
  return answer(!result.ready ? 'queued' : result.sent ? 'sent' : result.handed ? 'handed' : result.failed ? 'failed' : (await reportNext(db, id, kind, today)).sentAt ? 'sent' : 'queued');
}

// ---------- The page ----------
const REPORT_STATUS = { submitted: ['Submitted', ''], emailed: ['Sent by email', ''], reply: ['Employer replied', 'good'], interview: ['Interview', 'good'], offer: ['Offer', 'good'],
  rejected: ['Unsuccessful', ''], withdrawn: ['Withdrawn', ''] };
const reportEscape = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const reportCapital = (words) => words.slice(0, 1).toUpperCase() + words.slice(1);

// "4 more than in November", "Same as the week before"; nothing without a period to compare with.
function reportChange(value, before, name) {
  if (before === undefined) return '';
  const what = name ? 'in ' + name : 'the week before';
  const words = value === before ? 'Same as ' + what : Math.abs(value - before) + (value > before ? ' more' : ' fewer') + ' than ' + what;
  return `<span class="r-change${value > before ? ' r-up' : ''}">${reportEscape(words)}</span>`;
}

// back: where "All reports" leads: the customer's own dashboard, or the team's read-only look at it.
function reportPage(report, back) {
  const { kind, period, today, counts, before } = report;
  const escape = reportEscape;
  const current = period.endDay > today;
  const section = (title, body, note = '') => `<section class="r-card"><h2>${escape(title)}</h2>${note}${body}</section>`;
  const tiles = [['Applications sent', 'submitted'], ['Employer replies', 'replies'], ['Interviews', 'interviews'], ['Offers', 'offers']]
    .map(([label, key]) => `<li class="r-tile"><span class="r-label">${label}</span> <strong>${counts[key]}</strong> ${reportChange(counts[key], before?.[key], before?.name)}</li>`).join(' ');
  const facts = [...(report.shortlisted ? [['Jobs shortlisted', report.shortlisted]] : []), ...(report.atsAverage === null ? [] : [['Average keyword match', report.atsAverage + ' out of 100']]),
    ...(report.matchAverage === null ? [] : [['Average requirements found', report.matchAverage + '%']])];
  const share = reportShare(report.share);
  const most = Math.max(1, ...report.weeks.map((week) => week.submitted));
  // A month without a single application or answer needs no table of zeros.
  const weeks = report.weeks.length > 1 && report.weeks.some((week) => week.submitted || week.replies) ? section('Week by week', `<table class="r-weeks"><thead><tr><th scope="col">Week</th><th scope="col">Sent</th><th scope="col">Replies</th></tr></thead><tbody>${
    report.weeks.map((week) => `<tr><th scope="row">${escape(week.label)}</th> <td><div class="r-week"><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width="${
      Math.round(100 * week.submitted / most)}" height="8" rx="2"></rect></svg><span>${week.submitted}</span></div></td> <td>${week.replies}</td></tr>`).join(' ')}</tbody></table>`) : '';
  const day = (value) => `<time datetime="${value}">${escape(reportRange(value, value, false))}</time>`;
  const row = (item, status, tone, extra = '') => `<li>${day(item.day)} <span class="r-role"><strong>${escape(item.role)}</strong> <span>${escape(item.company)}</span></span> ${extra}<span class="r-tag${
    tone ? ' r-' + tone : ''}">${escape(status)}</span></li>`;
  const list = (rows) => `<ul class="r-list">${rows.slice(0, REPORT_PAGE_ROLES).join(' ')}</ul>${rows.length > REPORT_PAGE_ROLES
    ? `<details class="r-more"><summary>Show ${rows.length - REPORT_PAGE_ROLES} more</summary><ul class="r-list">${rows.slice(REPORT_PAGE_ROLES).join(' ')}</ul></details>` : ''}`;
  const roles = report.roles.map((item) => row(item, ...(REPORT_STATUS[item.status] || REPORT_STATUS.submitted), item.byYou ? '<span class="r-tag">Applied by you</span> ' : ''));
  const answers = report.answers.map((item) => row(item, reportCapital(item.category), /^(interview(?! cancelled)|offer)/.test(item.category) ? 'good' : ''));
  const bullets = (items) => `<ul class="r-points">${items.map((item) => `<li>${escape(item)}</li>`).join(' ')}</ul>`;
  const steps = [];
  const [earlier, later] = [reportBefore(kind, period), reportPeriod(kind, period.endDay)];
  const short = (other) => (kind === 'monthly' ? reportMonthName(other) : reportRange(other.startDay, accessAddDays(other.endDay, -1), false));
  const step = (other, rel, words) => `<a rel="${rel}" href="${escape(reportHref(kind, other, '').slice(kind.length))}">${words}</a>`;
  if (report.joined && report.joined < earlier.end) steps.push(step(earlier, 'prev', '<span aria-hidden="true">‹</span> ' + escape(short(earlier))));
  if (later.startDay <= today) steps.push(step(later, 'next', escape(short(later)) + ' <span aria-hidden="true">›</span>'));
  return new Response(`<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_FADE}
<meta name="robots" content="noindex"><meta name="theme-color" content="#f2f2f7"><title>Your ${REPORTS[kind].name} | GradHarbour</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<script src="/theme.js"></script><link rel="stylesheet" href="/report.css"></head>
<body><header class="r-bar"><a href="${escape(back)}"><span aria-hidden="true">‹</span> All reports</a> <a class="r-brand" href="/">GradHarbour</a></header>
<main><div class="r-head"><div><h1>Your ${REPORTS[kind].name}</h1> <p class="r-when">${escape(report.label)}${current ? ' so far' : ''}</p> <p class="r-who">${escape(report.name)}</p></div>
${steps.length ? `<nav aria-label="Other reports">${steps.join(' ')}</nav>` : ''}</div>
<ul class="r-tiles">${tiles}</ul>
${facts.length || share ? `<div class="r-card">${facts.length ? `<dl class="r-facts">${facts.map(([label, value]) => `<div><dt>${label}</dt> <dd>${escape(value)}</dd></div>`).join(' ')}</dl>` : ''}${share ? `<p>${escape(share)}</p>` : ''}</div>` : ''}
${weeks}
${roles.length ? section('Applications sent ' + report.when, list(roles)) : `<section class="r-card"><h2>Applications sent ${escape(report.when)}</h2><p>No applications went out ${escape(report.when)}.</p></section>`}
${answers.length ? section('Answers from employers', list(answers)) : ''}
${report.finished.length ? section('Finished for you ' + report.when, bullets(report.finished)) : ''}
${report.nextSteps.length ? section('What happens next', bullets(report.nextSteps)) : ''}
<details class="r-card r-more"><summary>How we count</summary><p>An application counts on the day it was sent, and a reply, an interview or an offer on the day we heard. An automatic “we received your application” is not a reply. These numbers are up to date, so they can be a little higher than in the email we sent you.</p>${
  report.atsAverage === null ? '' : '<p>The keyword match counts how many of the job advert’s keywords your tailored CV uses, out of 100.</p>'}${
  report.matchAverage === null ? '' : '<p>Requirements found is the share of the employer’s listed requirements that your tailored CV has.</p>'}${
  report.atsAverage === null && report.matchAverage === null ? '' : '<p>Both are a guide, not a prediction. Employers’ own systems do not score CVs this way, and employers make every hiring decision.</p>'}</details>
</main></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}

// ---------- Routes ----------
async function customerReportsRoute(request, env, url, user) {
  const kind = url.pathname.match(/^\/api\/report\/(weekly|monthly)$/)?.[1];
  if (!kind && url.pathname !== '/api/me/reports') return null;
  if (request.method !== 'GET') fail(405, 'Use GET to read your reports.');
  if (!kind) return json(await customerReports(env, user.id));
  // user.look: the team's read-only look at this customer's dashboard (customer-view.mjs).
  return reportPage(await customerReport(gatherReads(env.DB), user.id, kind, reportParam(kind, url), { weekly: kind === 'monthly' }), (user.look || '/dashboard') + '#reports');
}

async function staffReportsRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(reports|weekly|monthly|weekly-email|monthly-email)$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  const [kind, email] = match[2].split('-');
  if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
  if (email) {
    if (request.method !== 'POST') fail(405, 'Use POST to send a report.');
    return staffSendReport(env, user, id, kind, url.origin);
  }
  if (request.method !== 'GET') fail(405, 'Use GET to read reports.');
  if (kind === 'reports') return json(await customerReports(env, id, { staff: true }));
  return reportPage(await customerReport(gatherReads(env.DB), id, kind, reportParam(kind, url), { weekly: kind === 'monthly' }), customerLook(id) + '#reports');
}
