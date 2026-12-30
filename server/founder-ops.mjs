// Founder ops (audit 16 Dec 2026, items 89, 90 and 94; docs/OPERATIONS.md "Founder digest, spend caps and refund checks").
// - AI spend caps (item 90): the most WhatsApp AI answers and the most customer runs the ApplyJet cloud run may start in
//   one Irish day. Owners set the first in Operations > Settings > AI spend caps and the second in Control > Defaults (crm_settings 'spend', defaults 100 and 50; 0
//   stops them). Each is counted in ops_usage when it is let through. Past the cap a WhatsApp message goes to a person
//   (handoff reason "Daily AI answer limit reached") and a new cloud run lease is refused (429) with the reason; the first
//   refusal of the day opens an amber alert, which the hourly self-check emails to the owners. Cloud browser minutes keep
//   their own day limit, APPLYDESK_BROWSER_MINUTES (applydesk-cloud.mjs); this file only reports them.
// - Founder digest (item 89): one email a day to the owners (GRADHARBOUR_OWNER_EMAIL) with what is red, what waits for a
//   person, what failed and yesterday's AI and cloud use, and on Mondays a second email, the weekly report (customers,
//   applications, replies, interviews, refund risk, recorded spend and cost per customer). It runs from the hourly ops
//   cron (15 * * * *) at the first run from 07:00 Irish time, once a day (automation_state 'founder-day:<day>'), so it adds
//   no cron. Resend first, else the company Gmail bridge, like the alert email. It names no customer. Owners can turn it off.
// - Refund checks (item 94): before the digest, each Application Support period that ended in the last 14 days is counted
//   once. With zero interview invitations from the jobs we applied to, one staff task "Refund check" goes to the first
//   owner, due on the last day the customer can ask. The task never moves money and never emails the customer: an owner
//   checks and decides by hand, as /refunds says.
const SPEND_MAX = { whatsappAi: 2000, cloudRuns: 500 };
const SPEND_KINDS = {
  'whatsapp-ai': { field: 'whatsappAi', words: 'WhatsApp AI answers', place: 'Operations > Settings > AI spend caps', what: 'message was handed to a person', whats: 'messages were handed to a person' },
  'cloud-run': { field: 'cloudRuns', words: 'Cloud runs', place: 'Operations > Control > Defaults', what: 'customer run was not started', whats: 'customer runs were not started' },
};
const SPEND_WA_REASON = 'Daily AI answer limit reached';
const FOUNDER_MAIL = 'founder-mail:';
const FOUNDER_HOUR = 7;
const REFUND_TITLE = 'Refund check';
const REFUND_SERVICE = 'application-support';
const REFUND_ASK_DAYS = 14;
const REFUND_PER_RUN = 20;
// The Interview Guarantee as /terms and /refunds state it (check-founder-ops.mjs compares the pages).
const REFUND_GUARANTEE = "We guarantee you'll receive at least one interview invitation during your agreed Application Support period from the jobs we apply to on your behalf. If you receive zero interview invitations during that period, we'll refund 100% of the amount you paid for Application Support.";
const founderHourOf = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', hour: '2-digit', hourCycle: 'h23', weekday: 'short' });

const founderDay = (at) => todayInDublin(Date.parse(at));
const founderDayStart = (day) => dublinToUtc(day, 0, 0).toISOString();

// ---------- Spend caps ----------

function spendCapText(kind, cap) {
  const { place } = SPEND_KINDS[kind];
  if (kind === 'cloud-run') {
    return cap > 0 ? 'Today\'s limit of ' + cap + ' cloud runs is reached, so no new customer run starts until tomorrow (Irish time). An owner can change it in ' + place + '.'
      : 'Cloud runs are switched off in ' + place + '.';
  }
  return cap > 0 ? 'Today\'s limit of ' + cap + ' WhatsApp AI answers is reached.' : 'WhatsApp AI answers are switched off in ' + place + '.';
}

function spendAlert(kind, cap, refused) {
  const { words, what, whats, place } = SPEND_KINDS[kind];
  return { key: 'spend:' + kind, level: 'amber', title: (words + ' stopped at today\'s limit of ' + cap).slice(0, 200),
    detail: (refused + ' ' + (refused === 1 ? what : whats) + ' today. Raise the limit in ' + place + ', or wait for tomorrow (Irish time).').slice(0, 1000) };
}

const spendAlertSql = `INSERT INTO ops_alerts (key, level, title, detail, first_at, last_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
  ON CONFLICT(key) DO UPDATE SET level = excluded.level, title = excluded.title, detail = excluded.detail, last_at = excluded.last_at,
    first_at = CASE WHEN ops_alerts.resolved_at IS NULL THEN ops_alerts.first_at ELSE excluded.first_at END, resolved_at = NULL`;

// Lets one more through when today's count is under the owner's cap: { ok, cap, used }. Past the cap it counts the refusal,
// opens the alert at once (the hourly self-check keeps it open for the day and emails it) and answers { ok: false, cap, reason }.
async function spendReserve(env, kind, at = now()) {
  const db = env.DB;
  const cap = (await crmSetting(db, 'spend'))[SPEND_KINDS[kind].field];
  const day = founderDay(at);
  const row = cap > 0 ? await stmt(db, `INSERT INTO ops_usage (day, kind, used, updated_at) VALUES (?1, ?2, 1, ?4)
    ON CONFLICT(day, kind) DO UPDATE SET used = used + 1, updated_at = excluded.updated_at WHERE ops_usage.used < ?3 RETURNING used`,
  day, kind, cap, at).first() : null;
  if (row) return { ok: true, cap, used: row.used };
  const [counted] = await batch(db, [stmt(db, `INSERT INTO ops_usage (day, kind, refused, updated_at) VALUES (?1, ?2, 1, ?3)
    ON CONFLICT(day, kind) DO UPDATE SET refused = refused + 1, updated_at = excluded.updated_at RETURNING refused`, day, kind, at)]);
  const alert = spendAlert(kind, cap, counted.results?.[0]?.refused || 1);
  await run(stmt(db, spendAlertSql, alert.key, alert.level, alert.title, alert.detail, at));
  return { ok: false, cap, reason: spendCapText(kind, cap) };
}

// Adds what a let-through use cost: tokens for an AI answer, the cost a cloud run reported. Never throws.
async function spendRecord(env, kind, { tokens = 0, costCents = 0 } = {}, at = now()) {
  if (!(tokens > 0) && !(costCents > 0)) return;
  try {
    await run(stmt(env.DB, `INSERT INTO ops_usage (day, kind, tokens, cost_cents, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT(day, kind) DO UPDATE SET tokens = tokens + excluded.tokens, cost_cents = cost_cents + excluded.cost_cents, updated_at = excluded.updated_at`,
    founderDay(at), kind, Math.max(0, Math.round(tokens || 0)), Math.max(0, Math.round(costCents || 0)), at));
  } catch (error) {
    console.error('Spend not recorded:', String(error?.name || 'Error').slice(0, 60));
  }
}

// For the self-check: today's refusals stay an alert until the Irish day ends.
async function spendProblems(env, at) {
  const [rows, limits] = await Promise.all([all(stmt(env.DB, 'SELECT kind, refused FROM ops_usage WHERE day = ? AND refused > 0', founderDay(at))),
    crmSetting(env.DB, 'spend')]);
  return rows.filter((row) => SPEND_KINDS[row.kind]).map((row) => spendAlert(row.kind, limits[SPEND_KINDS[row.kind].field], row.refused));
}

// Operations > Settings: today's use next to the caps, and the cloud browser minutes (their own limit).
async function spendToday(env) {
  const db = env.DB;
  const day = founderDay(now());
  const [rows, minutes] = await Promise.all([all(stmt(db, 'SELECT kind, used, refused, tokens, cost_cents AS costCents FROM ops_usage WHERE day = ?', day)),
    applydeskCloudMinutesUsed(db)]);
  const of = (kind) => { const row = rows.find((item) => item.kind === kind); return { used: row?.used || 0, refused: row?.refused || 0, tokens: row?.tokens || 0, costCents: row?.costCents || 0 }; };
  return { day, whatsappAi: of('whatsapp-ai'), cloudRuns: of('cloud-run'),
    browserMinutes: { used: Math.round(minutes * 10) / 10, cap: applydeskCloudMinutes(env) } };
}

// ---------- Refund checks (Interview Guarantee) ----------

// Interview invitations per Application Support period: invitations received during the period (Irish days) on applications we
// sent on or after its start, one for each application. What an invitation is comes from the rule the customer's own page has
// (firstReachSql): a message from the employer, or a team member who marked the application as interview. As /refunds says, a job the
// customer applied to alone is not counted, and an offer without an invitation is not one: then an owner decides.
async function refundInterviews(db, periods) {
  if (!periods.length) return new Map();
  const ids = JSON.stringify([...new Set(periods.map((period) => period.candidateId))]);
  const rows = await all(stmt(db, `SELECT m.candidate_id AS candidateId, ${SENT_DAY} AS sentOn, ${firstReachSql('interview', { only: true })} AS at
    FROM applications a JOIN matches m ON m.id = a.match_id
    WHERE m.candidate_id IN (SELECT value FROM json_each(?1)) AND NOT ${mailSelfApplied('a.match_id')}`, ids));
  const counts = new Map();
  for (const period of periods) {
    counts.set(period.id, rows.filter((row) => {
      if (row.candidateId !== period.candidateId || !row.at || row.sentOn < period.startOn) return false;
      const day = accessIrishDay(row.at);
      return day >= period.startOn && day <= period.endOn;
    }).length);
  }
  return counts;
}

function refundNotes(period) {
  const lastAsk = accessAddDays(period.endOn, REFUND_ASK_DAYS);
  return ['Application Support period ' + period.startOn + ' to ' + period.endOn + ' ended with zero interview invitations counted from the jobs we applied to.', '',
    'Our Interview Guarantee (/terms and /refunds): "' + REFUND_GUARANTEE + '"', '',
    'The customer asks within ' + REFUND_ASK_DAYS + ' days after the period ends (by ' + lastAsk + '). We reply within 5 working days with our decision.', '',
    'Before you decide: check the jobs we applied to and the employer replies in the window of the customer, and any invitation the customer told us about. '
      + 'An online test on its own, an automatic reply or a request for more information does not count. Jobs the customer applied to themselves are not counted.', '',
    'Approve or decline as an owner and write the decision in a comment. This task does not move money and does not email the customer. '
      + 'If they qualify, an owner refunds the full Application Support fee by hand to the card or account they paid with, within 14 days of our reply.'].join('\n');
}

// Application Support periods that ended in the last 14 days, each checked once (automation_state 'refund-check:<service id>').
async function refundChecks(env, at = now()) {
  const db = env.DB;
  const owner = ownerEmails(env)[0];
  if (!owner) return { checked: 0, tasks: 0, skipped: 'no owner email' };
  const today = founderDay(at);
  const periods = await all(stmt(db, `SELECT s.id, s.candidate_id AS candidateId, s.purchased_on AS startOn, s.expires_on AS endOn, c.email
    FROM customer_services s JOIN candidates c ON c.id = s.candidate_id
    WHERE s.service = ?1 AND s.removed_at IS NULL AND s.expires_on < ?2 AND s.expires_on >= ?3
      AND NOT EXISTS (SELECT 1 FROM automation_state a WHERE a.key = 'refund-check:' || s.id)
    ORDER BY s.expires_on, s.id LIMIT ?4`, REFUND_SERVICE, today, accessAddDays(today, -REFUND_ASK_DAYS), REFUND_PER_RUN));
  if (!periods.length) return { checked: 0, tasks: 0 };
  const counts = await refundInterviews(db, periods);
  const statements = [];
  let tasks = 0;
  periods.forEach((period, index) => {
    const interviews = counts.get(period.id) || 0;
    const key = 'refund-check:' + period.id;
    if (!interviews) {
      tasks += 1;
      const checklist = JSON.stringify([{ text: 'Checked the jobs we applied to and the employer replies', done: false },
        { text: 'Checked for an invitation the customer told us about', done: false }, { text: 'Owner decision written in a comment', done: false }]);
      statements.push(stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
        checklist, position, created_by, created_at, updated_at, done_at) SELECT ?1, NULL, ?2, ?3, 'todo', 'high', ?4, ?5, ?6, NULL, ?7, ?8, 'automation', ?9, ?9, NULL
        WHERE NOT EXISTS (SELECT 1 FROM automation_state WHERE key = ?10)`,
      crypto.randomUUID(), REFUND_TITLE, refundNotes(period), owner, accessAddDays(period.endOn, REFUND_ASK_DAYS), period.email, checklist, Date.now() + index, at, key));
    }
    statements.push(stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING',
      key, interviews ? 'interviews:' + interviews : 'task', at));
  });
  await batch(db, statements);
  return { checked: periods.length, tasks };
}

// ---------- Founder digest and weekly report ----------

const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) + '%' : 'no applications yet');
const euro = (cents) => '€' + (cents / 100).toFixed(2);
const thousands = (value) => Number(value || 0).toLocaleString('en-IE');

// Browser minutes used between two times: each session from its start to its close (or to the end).
function founderMinutes(rows, from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  return rows.reduce((total, row) => total + Math.max(0, Math.min(end, Date.parse(row.closedAt || to)) - Math.max(start, Date.parse(row.createdAt))), 0) / 60000;
}

// Customers who stopped something themselves since a time: stopped a role, or paused or stopped
// their applications. Nothing else told the team (QA 23 Dec 2026, I6). Not counted: a change the team made for a customer
// (customer_setups has that revision), and a form first saved while paused, which stops nothing.
const FOUNDER_STOPPED = `SELECT COUNT(*) AS n FROM (
  SELECT candidate_id FROM matches WHERE withdrawn_at >= ?1
  UNION SELECT e.candidate_id FROM application_permission_events e WHERE e.occurred_at >= ?1 AND e.mode IN ('paused', 'withdrawn')
    AND e.mode <> (SELECT p.mode FROM application_permission_events p WHERE p.candidate_id = e.candidate_id AND p.revision < e.revision ORDER BY p.revision DESC LIMIT 1)
    AND NOT EXISTS (SELECT 1 FROM customer_setups s WHERE s.candidate_id = e.candidate_id AND s.revision = e.revision))`;

async function founderDigestData(env, at) {
  const db = env.DB;
  const today = founderDay(at);
  const yesterday = accessAddDays(today, -1);
  const since = new Date(Date.parse(at) - 86400000).toISOString();
  const [alerts, queue, waiting, failedRuns, mailFails, errors, autoFails, usage, sessions, stopped] = (await batch(db, [
    stmt(db, `SELECT level, title, first_at AS firstAt FROM ops_alerts WHERE resolved_at IS NULL ORDER BY level = 'amber', first_at LIMIT 20`),
    // Without the customers who asked for deletion, so the numbers match the Apply queue in Operations (QA 23 Dec 2026, A6).
    stmt(db, `SELECT state, COUNT(*) AS n FROM applydesk_queue WHERE state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer')
      AND ${NOT_DELETING} GROUP BY state`),
    stmt(db, `SELECT (SELECT COUNT(*) FROM wa_chats WHERE state = 'waiting' AND shelf IS NULL) AS whatsapp,
      (SELECT COUNT(*) FROM public_enquiries WHERE workflow_status = 'new' AND spam_status <> 'spam' AND shelf IS NULL) AS website,
      (SELECT COUNT(*) FROM support_messages m WHERE m.shelf IS NULL AND NOT EXISTS (SELECT 1 FROM support_replies r WHERE r.message_id = m.id)) AS help,
      (SELECT COUNT(*) FROM staff_tasks WHERE status <> 'done' AND shelf IS NULL) AS tasks,
      (SELECT COUNT(*) FROM staff_tasks WHERE status <> 'done' AND due_on < ?1 AND shelf IS NULL) AS overdue,
      (SELECT COUNT(*) FROM staff_tasks WHERE status <> 'done' AND title = ?2 AND shelf IS NULL) AS refunds,
      (SELECT COUNT(*) FROM service_deletion_requests WHERE goes_on IS NULL) AS deletions`, today, REFUND_TITLE),
    stmt(db, `SELECT job, COUNT(*) AS n FROM ops_runs WHERE status = 'failed' AND started_at >= ? GROUP BY job ORDER BY job`, since),
    stmt(db, 'SELECT COUNT(*) AS n FROM crm_jobs WHERE error IS NOT NULL AND done_at >= ?', since),
    stmt(db, 'SELECT COALESCE(SUM(total), 0) AS n FROM ops_error_counts WHERE last_at >= ?', since),
    stmt(db, "SELECT COUNT(*) AS n FROM automation_runs WHERE status = 'failed' AND done_at >= ?", since),
    stmt(db, 'SELECT kind, used, refused, tokens, cost_cents AS costCents FROM ops_usage WHERE day = ?', yesterday),
    stmt(db, 'SELECT created_at AS createdAt, closed_at AS closedAt FROM applydesk_cloud_sessions WHERE created_at < ?1 AND COALESCE(closed_at, ?2) >= ?3',
      founderDayStart(today), at, founderDayStart(yesterday)),
    stmt(db, FOUNDER_STOPPED, since),
  ])).map((result) => result.results || []);
  const of = (kind) => usage.find((row) => row.kind === kind) || { used: 0, refused: 0, tokens: 0, costCents: 0 };
  const states = Object.fromEntries(queue.map((row) => [row.state, row.n]));
  return { today, yesterday, alerts, states, waiting: waiting[0] || {}, failedRuns, mailFails: mailFails[0]?.n || 0, errors: errors[0]?.n || 0,
    autoFails: autoFails[0]?.n || 0, stopped: stopped[0]?.n || 0, whatsapp: of('whatsapp-ai'), cloud: of('cloud-run'), limits: await crmSetting(db, 'spend'),
    minutes: Math.round(founderMinutes(sessions, founderDayStart(yesterday), founderDayStart(today)) * 10) / 10, minuteCap: applydeskCloudMinutes(env) };
}

function founderDigestMail(env, data) {
  const red = data.alerts.filter((alert) => alert.level === 'red').length;
  const lines = ['GradHarbour daily digest for ' + data.today + ' (Irish time).', '', 'Red and amber'];
  if (!data.alerts.length) lines.push('- Nothing is red or amber.');
  for (const alert of data.alerts) lines.push('- ' + (alert.level === 'red' ? '[Red] ' : '[Amber] ') + alert.title + ' (since ' + alert.firstAt.slice(0, 10) + ')');
  const w = data.waiting;
  const s = data.states;
  lines.push('', 'Waiting for a person',
    '- Apply queue: ' + (s['ready-to-decide'] || 0) + ' to decide, ' + (s['ready-to-apply'] || 0) + ' to apply, ' + (s['needs-person'] || 0) + ' need a person, '
      + (s['waiting-customer'] || 0) + ' waiting on the customer',
    '- WhatsApp chats waiting for a person: ' + (w.whatsapp || 0),
    '- Website messages not answered: ' + (w.website || 0),
    '- Help messages from customers with no reply: ' + (w.help || 0),
    '- Open tasks: ' + (w.tasks || 0) + ' (' + (w.overdue || 0) + ' overdue)',
    '- Refund checks open: ' + (w.refunds || 0),
    '- Deletion requests: ' + (w.deletions || 0),
    '- Customers who stopped a role, or paused or stopped their applications, in the last 24 hours: ' + data.stopped,
    '', 'Failures in the last 24 hours',
    '- Scheduled jobs: ' + (data.failedRuns.length ? data.failedRuns.map((row) => opsLabel(row.job) + ' (' + row.n + ')').join(', ') : 'none failed'),
    '- Emails about forms and calls that failed: ' + data.mailFails,
    '- Automation runs that failed: ' + data.autoFails,
    '- Server errors: ' + data.errors,
    '', 'AI and cloud use on ' + data.yesterday,
    '- WhatsApp AI answers: ' + data.whatsapp.used + ' of ' + data.limits.whatsappAi + (data.whatsapp.refused ? ', ' + data.whatsapp.refused + ' stopped by the limit' : '')
      + ', ' + thousands(data.whatsapp.tokens) + ' tokens',
    '- Cloud runs: ' + data.cloud.used + ' customer runs of ' + data.limits.cloudRuns + (data.cloud.refused ? ', ' + data.cloud.refused + ' stopped by the limit' : '')
      + (data.cloud.costCents ? ', recorded cost ' + euro(data.cloud.costCents) : ''),
    '- Cloud browser minutes: ' + data.minutes + ' of ' + data.minuteCap,
    '', 'Open Operations: ' + automationOrigin(env) + '/staff#today', 'Change the limits or turn this email off: ' + automationOrigin(env) + '/staff#settings', '',
    'This email names no customer.');
  return { subject: ('GradHarbour digest ' + data.today + ': ' + (red ? red + ' red, ' : '') + data.alerts.length + ' open alert' + (data.alerts.length === 1 ? '' : 's')).slice(0, 140),
    text: lines.join('\n') };
}

// The week before this Monday (Irish days): monday is today's date on a Monday.
async function founderWeekData(env, at) {
  const db = env.DB;
  const today = founderDay(at);
  const from = accessAddDays(today, -7);
  const to = accessAddDays(today, -1);
  const start = founderDayStart(from);
  const end = founderDayStart(today);
  const [counts, answers, usage, ending] = (await batch(db, [
    stmt(db, `SELECT (SELECT COUNT(DISTINCT candidate_id) FROM customer_services WHERE removed_at IS NULL AND purchased_on <= ?1 AND expires_on >= ?1) AS customers,
      (SELECT COUNT(*) FROM customer_services WHERE removed_at IS NULL AND purchased_on BETWEEN ?2 AND ?3) AS started,
      (SELECT COUNT(*) FROM applications a WHERE ${SENT_DAY} BETWEEN ?2 AND ?3) AS applications,
      (SELECT COUNT(*) FROM staff_tasks WHERE status <> 'done' AND title = ?4 AND shelf IS NULL) AS refundChecks`, today, from, to, REFUND_TITLE),
    // Applications that got their first reply, interview, offer or no this week, not messages: two about one interview are one interview. The rule is that of the
    // customer's page, their reports and Overview. Only the refund check below asks for the invitation itself.
    stmt(db, `SELECT ${['reply', 'interview', 'offer'].map((step) => `COUNT(CASE WHEN ${step} >= ?1 AND ${step} < ?2 THEN 1 END) AS ${step}`).join(', ')}, COUNT(CASE WHEN no >= ?1 AND no < ?2 THEN 1 END) AS noes, ROUND(AVG(CASE WHEN reply >= ?1 AND reply < ?2 THEN days END)) AS days
      FROM (SELECT *, MAX(0, julianday(reply) - julianday(sent)) AS days FROM (SELECT ${SENT_DAY} AS sent, ${firstReachSql('reply')} AS reply, ${firstReachSql('interview')} AS interview, ${firstReachSql('offer')} AS offer, ${firstNoSql()} AS no FROM applications a))`, start, end),
    stmt(db, `SELECT kind, SUM(used) AS used, SUM(refused) AS refused, SUM(tokens) AS tokens, SUM(cost_cents) AS costCents FROM ops_usage
      WHERE day BETWEEN ? AND ? GROUP BY kind`, from, to),
    // Live Application Support periods that end in the next 14 days: refund risk when they have no interview yet.
    stmt(db, `SELECT s.id, s.candidate_id AS candidateId, s.purchased_on AS startOn, s.expires_on AS endOn FROM customer_services s
      WHERE s.service = ?1 AND s.removed_at IS NULL AND s.expires_on >= ?2 AND s.expires_on <= ?3 AND s.purchased_on <= ?2 LIMIT 200`,
    REFUND_SERVICE, today, accessAddDays(today, REFUND_ASK_DAYS)),
  ])).map((result) => result.results || []);
  const interviews = await refundInterviews(db, ending);
  const of = (kind) => usage.find((row) => row.kind === kind) || { used: 0, refused: 0, tokens: 0, costCents: 0 };
  return { from, to, ...counts[0], replies: answers[0].reply, interviews: answers[0].interview, offers: answers[0].offer, noes: answers[0].noes, replyDays: answers[0].days, atRisk: ending.filter((period) => !interviews.get(period.id)).length, ending: ending.length,
    whatsapp: of('whatsapp-ai'), cloud: of('cloud-run') };
}

function founderWeekMail(env, data) {
  const cost = (data.whatsapp.costCents || 0) + (data.cloud.costCents || 0);
  const lines = ['GradHarbour weekly report for ' + data.from + ' to ' + data.to + ' (Irish time).', '',
    'Customers',
    '- With a live paid service today: ' + (data.customers || 0),
    '- Paid services started this week: ' + (data.started || 0),
    '- Revenue: not recorded on the site yet (payments are not connected).',
    '', 'Results',
    '- Applications sent: ' + (data.applications || 0),
    '- Employer replies: ' + (data.replies || 0) + ' (reply rate ' + pct(data.replies || 0, data.applications || 0) + ')',
    '- Days from sending until the first reply, on average: ' + (data.replyDays ?? 'no reply this week'),
    '- Interviews: ' + (data.interviews || 0) + ' (interview rate ' + pct(data.interviews || 0, data.applications || 0) + ')',
    '- Offers: ' + (data.offers || 0),
    '- Answers that were a no: ' + (data.noes || 0),
    '', 'Refund risk (Interview Guarantee)',
    '- Application Support periods ending in the next ' + REFUND_ASK_DAYS + ' days with no interview invitation yet: ' + data.atRisk + ' of ' + data.ending,
    '- Refund checks open: ' + (data.refundChecks || 0),
    '', 'AI and cloud spend',
    '- WhatsApp AI answers: ' + (data.whatsapp.used || 0) + ', ' + thousands(data.whatsapp.tokens) + ' tokens' + (data.whatsapp.refused ? ', ' + data.whatsapp.refused + ' stopped by the limit' : ''),
    '- Cloud runs: ' + (data.cloud.used || 0) + ' customer runs' + (data.cloud.refused ? ', ' + data.cloud.refused + ' stopped by the limit' : ''),
    '- Recorded spend: ' + (cost ? euro(cost) : 'none recorded this week'),
    '- Cost per customer: ' + (cost && data.customers ? euro(Math.round(cost / data.customers)) : 'not enough recorded spend yet'),
    '', 'Rates count this week\'s replies and interviews against this week\'s applications. Spend counts only what the cloud run reported.',
    'Open Operations: ' + automationOrigin(env) + '/staff#today', '', 'This email names no customer.'];
  return { subject: ('GradHarbour weekly report ' + data.from + ' to ' + data.to).slice(0, 140), text: lines.join('\n') };
}

// One email to the owners. Resend first; the company Gmail bridge when Resend is not set or refuses. 'resend', 'gmail' or null.
async function founderSend(env, kind, day, mail, at) {
  const to = ownerEmails(env);
  if (!to.length) return null;
  const tag = kind + ':' + day;
  const key = opsResendKey(env);
  if (key) {
    try {
      const host = new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
      const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'gradharbour-site', 'idempotency-key': FOUNDER_MAIL + tag },
        body: JSON.stringify({ from: 'GradHarbour <noreply@' + host + '>', to, subject: mail.subject, text: mail.text }) });
      if (response.ok) return 'resend';
      console.warn('Founder ' + kind + ': Resend answered ' + response.status + '; trying the Gmail bridge');
    } catch (error) {
      console.warn('Founder ' + kind + ': Resend failed (' + String(error?.name || 'Error').slice(0, 40) + '); trying the Gmail bridge');
    }
  }
  if (!crmBridgeOn(env)) return null;
  await run(crmJob(env.DB, { topic: 'form-alert', refId: tag, dedupe: FOUNDER_MAIL + tag, at }));
  return 'gmail';
}

// The Gmail bridge writes the email when it claims the job (crmRenderJob in crm.mjs), from the state at that moment.
async function founderRenderMail(env, job, site) {
  const to = ownerEmails(env);
  if (!to.length) return { skip: 'no owner email' };
  if (!(await crmSetting(env.DB, 'spend')).digest) return { skip: 'the digest is off' };
  const at = now();
  const mail = String(job.refId).startsWith('week:') ? founderWeekMail(env, await founderWeekData(env, at)) : founderDigestMail(env, await founderDigestData(env, at));
  return { payload: { to, replyTo: site.email, ...mail } };
}

// The day's founder run: refund checks, then the digest, and on Mondays the weekly report. Once per Irish day.
async function founderDaily(env, at = now()) {
  const refunds = await refundChecks(env, at);
  const settings = await crmSetting(env.DB, 'spend');
  if (!settings.digest) return { status: 'skipped', detail: { refunds, digest: 'off' } };
  // No owner email or no sender: the self-check already shows "Alerts can not be emailed".
  if (!ownerEmails(env).length || (!opsResendKey(env) && !crmBridgeOn(env))) return { status: 'skipped', detail: { refunds, digest: 'no sender' } };
  const day = founderDay(at);
  // QA 17 Dec 2026 (H12): on a Monday a weekly report that was not sent fails the run too, so it is an alert and the next
  // hour tries again (founderHourly). Each email sent is noted for the day ('founder-sent:<kind>:<day>'), so a retry sends
  // only the one that did not go (a changed digest under the same Resend key would be refused).
  const sentKey = (kind) => 'founder-sent:' + kind + ':' + day;
  const before = new Map((await all(stmt(env.DB, 'SELECT key, value FROM automation_state WHERE key IN (?, ?)', sentKey('day'), sentKey('week'))))
    .map((row) => [row.key, row.value]));
  const send = async (kind, mail) => {
    if (before.has(sentKey(kind))) return before.get(sentKey(kind));
    const sender = await founderSend(env, kind, day, await mail(), at);
    if (sender) await run(stmt(env.DB, 'INSERT OR IGNORE INTO automation_state (key, value, updated_at) VALUES (?, ?, ?)', sentKey(kind), sender, at));
    return sender;
  };
  const digest = await send('day', async () => founderDigestMail(env, await founderDigestData(env, at)));
  const monday = founderHourOf.formatToParts(new Date(at)).find((part) => part.type === 'weekday')?.value === 'Mon';
  const weekly = monday ? await send('week', async () => founderWeekMail(env, await founderWeekData(env, at))) : null;
  if (!digest) throw new Error('Founder digest not sent');
  if (monday && !weekly) throw new Error('Founder weekly report not sent');
  return { detail: { refunds, digest, weekly } };
}

// Called by the hourly ops cron: the first run from 07:00 Irish time claims the day and does the founder run. A run that
// fails is tried again on the next hours, FOUNDER_TRIES runs a day in all (QA 17 Dec 2026). The day's key holds 'try:<n>'
// while a run works and 'failed:<n>' after one failed. A retry never sends an email twice: Resend keeps each email's
// idempotency key and the Gmail bridge its dedupe key (founderSend), and the refund checks count each period once.
const FOUNDER_TRIES = 3;
async function founderHourly(env, at) {
  const hour = Number(founderHourOf.formatToParts(new Date(at)).find((part) => part.type === 'hour')?.value);
  if (!(hour >= FOUNDER_HOUR)) return;
  const key = 'founder-day:' + founderDay(at);
  const claimed = await stmt(env.DB, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, 'try:1', ?2)
    ON CONFLICT(key) DO UPDATE SET value = 'try:' || (CAST(substr(automation_state.value, 8) AS INTEGER) + 1), updated_at = excluded.updated_at
    WHERE automation_state.value LIKE 'failed:%' AND CAST(substr(automation_state.value, 8) AS INTEGER) < ?3 RETURNING value`, key, at, FOUNDER_TRIES).first();
  if (!claimed) return;
  const status = await opsJob(env, 'founder-digest', () => founderDaily(env, at));
  if (status === 'failed') {
    await run(stmt(env.DB, "UPDATE automation_state SET value = 'failed:' || substr(value, 5), updated_at = ? WHERE key = ? AND value = ?", at, key, claimed.value));
  }
}
