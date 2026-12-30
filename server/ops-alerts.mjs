// Alerts and the self-check (audit items 80 and 88; docs/OPERATIONS.md "Alerts, backups and retention").
// - Every scheduled job records its run in ops_runs (opsJob): the daily ones every time, the 5-minute automations tick only
//   when it fails. Server errors are counted per route in ops_error_counts and logged with a request id (opsLogError).
// - The hourly ops cron (15 * * * *, wrangler.jsonc) runs opsHourly: at 03:15 UTC retention, deletion reminders and then the
//   daily backup, and every hour the self-check. The whole run has 50 database calls (server/check-free-plan-limits.mjs keeps it
//   to 45, QA 23 Dec 2026), so each job reads and writes in batches. The backup goes last of the three: its size grows with the
//   data, and a backup that fails must not cost the clean-up or the reminders. The self-check turns what it finds into open alerts in ops_alerts and
//   resolves the ones that went away. Owners get one email listing the open alerts when any of them was not emailed in the
//   last 23 hours, so each problem is emailed at most once a day. Email goes through Resend (GRADHARBOUR_RESEND_KEY), else
//   the company Gmail bridge (GRADHARBOUR_BRIDGE_KEY), the same senders the site already uses for team email.
// - GET /api/health is public for an outside uptime monitor: no secrets, no personal data, 503 when the database does not
//   answer or the self-check stopped running.
// - GET /api/staff/alerts (owners) lists open and recently resolved alerts, the last run of each job and the backup state;
//   POST runs the self-check now, without email. Alerts name problems and counts only, never a customer.
const OPS_CRON = '15 * * * *';
const OPS_MAINTENANCE_HOUR = 3;
const OPS_EMAIL_EVERY_HOURS = 23;
const OPS_ERROR_ALERT = 5;
const OPS_SELF_CHECK_LATE_HOURS = 2.5;
const OPS_ALERT_MAIL = 'ops-alert:';
const AGENT_KEY_DAYS = 90;
const AGENT_KEY_WARN_DAYS = 14;
const AGENT_KEY_SINCE = '2026-12-17T00:00:00.000Z';
const OPS_JOBS = {
  backup: ['Daily backup', 30], retention: ['Retention clean-up', 30], 'deletion-reminders': ['Deletion reminders', 30],
  cleanup: ['Website records clean-up', 30], 'service-emails': ['Service emails', 30], weekly: ['Weekly reports', 8 * 24 + 6],
  monthly: ['Monthly reports', 32 * 24],
  'founder-digest': ['Founder digest', 30],
};
// Records that are not scheduled jobs of their own: the 5-minute tick (recorded only when it fails) and its steps that failed.
const OPS_LABELS = { automations: 'The 5-minute job', 'automation-steps': 'Steps of the 5-minute job', studio: 'Scrape Studio', accounts: 'Accounts that leave' };
const opsLabel = (job) => OPS_JOBS[job]?.[0] || OPS_LABELS[job] || job;
// QA 17 Dec 2026: the 5-minute job's heartbeat (automations.mjs) may be this old before a red alert; a step failing this
// often in 24 hours opens an amber one; a customer email due this many hours ago and still not sent opens an amber one; and
// the company Gmail bridge, when it is on, must have asked for work within this many hours.
const OPS_HEARTBEAT_MINUTES = 30;
const OPS_STEP_FAILS = 3;
const OPS_STEP_WAIT_HOURS = 3; // a step of the 5-minute job with no room to run for this long (AUTOMATION_STEPS, automations.mjs)
const OPS_MAIL_WAIT_HOURS = 6;
const OPS_BRIDGE_LATE_HOURS = 1;
// The newest docs/crm-bridge.gs (its VERSION): an older copy in the Apps Script project is an alert, so an owner pastes it.
const OPS_BRIDGE_VERSION = 2;

const opsHoursAgo = (at, hours) => new Date(Date.parse(at) - hours * 3600000).toISOString();

// What an error may say in a record or a log: its name only, for a message can hold personal details. One message says nothing of a
// person and all of the cause: a table or column the database does not have, so a Worker that went live before its migration is found at once.
const OPS_NO_SUCH = /no such (?:table|column): [\w.]{1,60}|has no column named \w{1,60}/;
const opsErrorWords = (error) => String(error?.message || '').match(OPS_NO_SUCH)?.[0] || String(error?.name || 'Error').slice(0, 60);

// Runs one scheduled job and records it. Never throws. detail: false keeps the job's result out of the record (results of
// older jobs may hold more than counts). label: the words of the log line when it fails ("<label> failed: <error name>").
async function opsJob(env, job, work, { recordOk = true, detail = true, label = OPS_JOBS[job]?.[0] || job } = {}) {
  const startedAt = now();
  let status = 'ok';
  let info = {};
  try {
    const result = await work();
    if (result?.status === 'skipped') status = 'skipped';
    if (detail) info = result && typeof result === 'object' && 'detail' in result ? result.detail : result ?? {};
  } catch (error) {
    status = 'failed';
    info = { error: opsErrorWords(error) };
    console.error(label + ' failed:', info.error);
  }
  if (status === 'ok' && !recordOk) return status;
  try {
    await run(stmt(env.DB, 'INSERT INTO ops_runs (id, job, status, started_at, finished_at, detail) VALUES (?, ?, ?, ?, ?, ?)',
      crypto.randomUUID(), job, status, startedAt, now(), JSON.stringify(info ?? {}).slice(0, 2000)));
  } catch (error) {
    console.error('Scheduled job not recorded:', JSON.stringify({ job, status, error: String(error?.name || 'Error').slice(0, 60) }));
  }
  return status;
}

// A route without ids: a path part with a digit, an @, a colon or over 40 characters becomes :id.
function opsRouteName(pathname) {
  return String(pathname || '/').split('/').map((part) => (/[\d@:%]/.test(part) || part.length > 40 ? ':id' : part)).join('/').slice(0, 120);
}

// Logs a server error with the request id (Cloudflare's cf-ray, else a new one), method, route and the code location; never
// the error message (but see opsErrorWords), the address or any request data, which can hold personal details. Counts it for the self-check.
async function opsLogError(env, request, url, error) {
  const requestId = (request.headers.get('cf-ray') || '').slice(0, 80) || crypto.randomUUID();
  const route = opsRouteName(url.pathname);
  const at = String(error?.stack || '').split('\n').slice(1, 4)
    .map((line) => line.match(/at (?:async )?([\w$.]+) \(/)?.[1]).filter(Boolean);
  console.error('GradHarbour request failed:', JSON.stringify({ requestId, method: request.method, route, error: opsErrorWords(error), at }));
  try {
    const stamp = now();
    await run(stmt(env.DB, `INSERT INTO ops_error_counts (day, route, total, last_at, last_request_id) VALUES (?, ?, 1, ?, ?)
      ON CONFLICT(day, route) DO UPDATE SET total = total + 1, last_at = excluded.last_at, last_request_id = excluded.last_request_id`,
    stamp.slice(0, 10), route, stamp, requestId));
  } catch {
    // The database may be what failed; the log line above is enough.
  }
  return requestId;
}

function opsResendKey(env) {
  return typeof env.GRADHARBOUR_RESEND_KEY === 'string' && ACCOUNT_EMAIL_RESEND_KEY.test(env.GRADHARBOUR_RESEND_KEY) ? env.GRADHARBOUR_RESEND_KEY : null;
}

// What is wrong now. Each problem: { key, level: 'red' | 'amber', title, detail }. No customer is named.
async function opsProblems(env, at) {
  const db = gatherReads(env.DB); // all of these reads go as one call
  const problems = [];
  const add = (key, level, title, detail = '') => problems.push({ key, level, title: title.slice(0, 200), detail: detail.slice(0, 1000) });
  const day = (iso) => String(iso).slice(0, 10);
  const service = typeof env.GRADHARBOUR_SERVICE_RUN_KEY === 'string' && env.GRADHARBOUR_SERVICE_RUN_KEY;
  const [latest, automationFails, errors, deletions, keys, pendingFiles, mailFails, heartbeat, firstCheck, stepRuns, customerFails, waiting, bridge, stepWaits, studio, health, spend, life, computers, outreach] = await Promise.all([
    all(stmt(db, `SELECT r.job, r.status, r.started_at AS startedAt, r.detail FROM ops_runs r
      WHERE r.job NOT IN ('self-check', 'automations', 'automation-steps') AND r.started_at = (SELECT MAX(x.started_at) FROM ops_runs x WHERE x.job = r.job)`)),
    stmt(db, "SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'automations' AND status = 'failed' AND started_at >= ?", opsHoursAgo(at, 24)).first(),
    all(stmt(db, 'SELECT route, SUM(total) AS n FROM ops_error_counts WHERE last_at >= ? GROUP BY route ORDER BY n DESC', opsHoursAgo(at, 24))),
    // One that waits for an owner, and one that should have gone by itself (accounts.mjs).
    stmt(db, 'SELECT COUNT(*) AS n, MIN(requested_at) AS oldest FROM service_deletion_requests WHERE requested_at <= CASE WHEN goes_on IS NULL THEN ? ELSE ? END', opsHoursAgo(at, RETENTION.deletionAlertDays * 24), opsHoursAgo(at, ACCOUNT_LATE * 24)).first(),
    all(stmt(db, 'SELECT name, scope, created_at AS createdAt, holder FROM agent_keys WHERE revoked_at IS NULL')),
    stmt(db, 'SELECT COUNT(*) AS n FROM service_file_deletions WHERE requested_at < ?', opsHoursAgo(at, 24)).first(),
    stmt(db, 'SELECT COUNT(*) AS n FROM crm_jobs WHERE error IS NOT NULL AND done_at >= ?', opsHoursAgo(at, 24)).first(),
    stmt(db, 'SELECT updated_at AS at FROM automation_state WHERE key = ?', AUTOMATION_HEARTBEAT).first(),
    stmt(db, "SELECT MIN(started_at) AS at FROM ops_runs WHERE job = 'self-check'").first(),
    all(stmt(db, "SELECT detail FROM ops_runs WHERE job = 'automation-steps' AND started_at >= ? LIMIT 500", opsHoursAgo(at, 24))),
    // Customer emails a sender refused (customer-links.mjs and the ApplyJet customer emails), by their activity rows.
    stmt(db, `SELECT COUNT(*) AS n FROM staff_activity WHERE actor_kind = 'system' AND occurred_at >= ?
      AND (action LIKE 'Email not sent:%' OR action IN (?, ?))`, opsHoursAgo(at, 24), ...applydeskBothNames('ApplyJet: customer email not sent')).first(),
    // Customer emails that should have gone by now, by the sender's own rules (serviceMailDue): nothing goes to an account that is being
    // deleted, except the team's answer to a message that person wrote.
    stmt(db, `SELECT COUNT(*) AS n, MIN(next_at) AS oldest FROM service_mail WHERE kind IN (${CUSTOMER_MAIL_KINDS}) AND sent_at IS NULL
      AND attempts < ${SERVICE_MAIL_TRIES} AND next_at <= ?1 AND (bridge_error IS NULL OR substr(bridge_error, 1, ${SERVICE_MAIL_ENDED.length}) <> ?2)
      AND ${weeklyOnce('service_mail', '?3', '?4')} AND ${serviceMailKept('service_mail')}`,
    opsHoursAgo(at, OPS_MAIL_WAIT_HOURS), SERVICE_MAIL_ENDED, opsHoursAgo(at, 6 * 24), at).first(),
    stmt(db, "SELECT value FROM crm_settings WHERE key = 'bridge'").first(),
    stmt(db, 'SELECT value FROM automation_state WHERE key = ?', AUTOMATION_WAITING).first(),
    stmt(db, 'SELECT value FROM automation_state WHERE key = ?', JF_STATE).first(),
    service ? pilotHealth({ ...env, DB: db }) : null,
    spendProblems({ DB: db }, at),
    engineLife(db, at),
    all(stmt(db, 'SELECT id, holder, label FROM agent_invites WHERE used_at IS NOT NULL AND allowed IS NULL AND expires_at > ?', at)),
    outreachHealth(db, at),
  ]);
  for (const row of computers) add('computer:' + row.id, 'amber', workName(row.holder) + ' wants to add a computer: ' + row.label, 'Allow or refuse it in Operations > Team > Computers (' + automationOrigin(env) + '/staff#team).');
  const ran = new Set(latest.map((row) => row.job));
  for (const row of latest) {
    const [label, lateHours] = OPS_JOBS[row.job] || [opsLabel(row.job), 30];
    if (row.status === 'failed') {
      let reason = '';
      try { reason = JSON.parse(row.detail).error || ''; } catch { reason = ''; }
      // Reports are made for some customers at a time (REPORT_RUN): a run with more to do is carried on by the next hourly run.
      if (/NotFinished$/.test(reason) && row.startedAt >= opsHoursAgo(at, 2)) continue;
      add('job:' + row.job, 'red', label + ' failed', 'Last run ' + row.startedAt + (reason ? ' (' + reason + ')' : '') + (OPS_NO_SUCH.test(reason) ? '. A migration is missing: run the ones that are not in the database yet (drizzle/), before anything else.' : '. A developer finds the details in the Workers Logs of Cloudflare.'));
    }
    if (row.startedAt < opsHoursAgo(at, lateHours)) add('late:' + row.job, 'amber', label + ' has not run since ' + day(row.startedAt), 'Check the cron triggers in Cloudflare.');
  }
  if (!env.BACKUPS) add('backup:off', 'red', 'Daily backups are off', 'The BACKUPS bucket binding (gradharbour-backups) is missing. See docs/OPERATIONS.md, Alerts, backups and retention.');
  if (automationFails.n >= 3) add('job:automations', 'amber', 'Automations failed ' + automationFails.n + ' times in 24 hours', 'A developer finds the details in the Workers Logs of Cloudflare.');
  // A scheduled job that has never run, once it was due: the self-check has run longer than the job's own late limit.
  for (const [job, [label, lateHours]] of Object.entries(OPS_JOBS)) {
    if (!ran.has(job) && firstCheck?.at && firstCheck.at < opsHoursAgo(at, lateHours)) {
      add('never:' + job, 'amber', label + ' has never run', 'It was due by ' + day(opsHoursAgo(at, lateHours)) + '. Check the cron triggers in Cloudflare and Workers Logs.');
    }
  }
  // The 5-minute job's heartbeat (QA 17 Dec 2026, G15): stopped, or never finished since the self-check began.
  const heartbeatLate = opsHoursAgo(at, OPS_HEARTBEAT_MINUTES / 60);
  if (heartbeat?.at ? heartbeat.at < heartbeatLate : Boolean(firstCheck?.at && firstCheck.at < heartbeatLate)) {
    add('heartbeat:automations', 'red', 'The 5-minute job has ' + (heartbeat?.at ? 'not finished since ' + heartbeat.at.slice(0, 16).replace('T', ' ') + ' UTC' : 'never finished'),
      'Customer emails, ApplyJet reminders and automations wait until it runs again. Check the */5 cron trigger in Cloudflare and Workers Logs.');
  }
  let waitingSince = {};
  try { waitingSince = JSON.parse(stepWaits?.value || '{}'); } catch { waitingSince = {}; }
  const starved = Object.keys(AUTOMATION_STEPS).filter((name) => waitingSince[name] < automationMinute(opsHoursAgo(at, OPS_STEP_WAIT_HOURS)));
  if (starved.length && heartbeat?.at >= heartbeatLate) {
    add('starved:automation-steps', 'amber', 'Part of the 5-minute job has had no room to run for ' + OPS_STEP_WAIT_HOURS + ' hours',
      starved.map((name) => AUTOMATION_STEPS[name] + ' (waiting since ' + new Date(waitingSince[name] * 60000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC)').join(', ')
      + '. The job is too busy: turn off automations you do not need (Operations > Workflow), or ask for the job to be split.');
  }
  const steps = new Map();
  for (const row of stepRuns) {
    let names = [];
    try { names = JSON.parse(row.detail).steps || []; } catch { names = []; }
    for (const name of names) steps.set(name, (steps.get(name) || 0) + 1);
  }
  const failing = [...steps].filter(([, n]) => n >= OPS_STEP_FAILS).sort((a, b) => b[1] - a[1]);
  if (failing.length) {
    add('job:automation-steps', 'amber', 'Steps of the 5-minute job failed in 24 hours', failing.map(([name, n]) => name + ' (' + n + ')').join(', ')
      + '. The other steps kept running. A developer finds the details in the Workers Logs of Cloudflare.');
  }
  if (customerFails.n) add('mail:customer-failed', 'amber', customerFails.n + ' customer email' + (customerFails.n === 1 ? ' was' : 's were') + ' refused in 24 hours',
    'They are tried again. A customer\'s file shows each email under Emails, and the activity log has the reason. Check the email sender.');
  if (waiting.n) add('mail:customer-waiting', 'amber', waiting.n + ' customer email' + (waiting.n === 1 ? ' has' : 's have') + ' waited over ' + OPS_MAIL_WAIT_HOURS + ' hours',
    'The oldest was due on ' + waiting.oldest.slice(0, 16).replace('T', ' ') + ' UTC. Check the email sender' + (crmBridgeOn(env) ? ' and the company Gmail bridge (Operations > Settings)' : '') + '.');
  if (crmBridgeOn(env)) {
    let seen = {};
    try { seen = JSON.parse(bridge?.value || '{}'); } catch { seen = {}; }
    if (!seen.lastSeen || seen.lastSeen < opsHoursAgo(at, OPS_BRIDGE_LATE_HOURS)) {
      add('bridge:late', 'amber', 'The company Gmail bridge ' + (seen.lastSeen ? 'has not run since ' + seen.lastSeen.slice(0, 16).replace('T', ' ') + ' UTC' : 'has never run'),
        'Emails sent through the company Gmail wait until it runs. Open the Apps Script project in the company Google account and check its trigger and Executions (docs/CRM.md).');
    } else if (!(seen.version >= OPS_BRIDGE_VERSION)) {
      add('bridge:old', 'amber', 'The company Gmail bridge script is out of date',
        'Paste docs/crm-bridge.gs into the Apps Script project in the company Google account and save (docs/CRM.md, step 4). The new copy keeps each run short.');
    }
  }
  // The tool that finds roles and writes CVs, by its last sign of life (engine-link.mjs). One run that fell silent is told only while the
  // tool itself is there: else both would say the same.
  if (life.late) {
    add('tool:late', 'red', 'The tool that finds roles was last heard of on ' + life.last.slice(0, 16).replace('T', ' ') + ' UTC',
      life.running + ' customer' + (life.running === 1 ? ' waits' : 's wait') + ' for new roles and CVs. ' + life.help + ' Roles already found can still be decided and applied for.');
  } else if (life.stuck) {
    add('tool:stuck', 'amber', life.stuck + (life.stuck === 1 ? ' run of the tool stopped' : ' runs of the tool stopped') + ' in the middle',
      'Nothing was heard of ' + (life.stuck === 1 ? 'it' : 'them') + ' for over an hour, while the tool itself still answers. Open the tool and start the run for that customer again. The new run takes the place of the old one.');
  }
  const studioLate = jfProblem(studio?.value, keys, at);
  if (studioLate) add(...studioLate);
  for (const found of outreachProblems(outreach)) add(...found);
  const errorTotal = errors.reduce((sum, row) => sum + row.n, 0);
  if (errorTotal >= OPS_ERROR_ALERT) {
    add('errors', 'amber', errorTotal + ' server errors in the last 24 hours',
      'Most on: ' + errors.slice(0, 3).map((row) => row.route + ' (' + row.n + ')').join(', ') + '. Workers Logs have each request id.');
  }
  if (deletions.n) {
    add('deletion-overdue', 'red', deletions.n + ' deletion request' + (deletions.n === 1 ? ' is' : 's are') + ' ' + RETENTION.deletionAlertDays + ' or more days old',
      'GDPR gives one month. The oldest was made on ' + day(deletions.oldest) + '. Complete it in ' + DELETION_PLACE + ' (' + automationOrigin(env) + '/staff#service-operations).');
  }
  for (const key of keys) {
    const ends = agentKeyEnds(key.createdAt);
    if (ends > opsHoursAgo(at, -AGENT_KEY_WARN_DAYS * 24)) continue;
    if (key.holder) continue; // a teammate's computer renews its key by itself in the last 30 days (computers.mjs). One that was off all that time is added again
    add('agent-key:' + key.name, 'amber', 'Agent key "' + key.name + '" ' + (ends <= at ? 'has ended' : 'ends on ' + day(ends)),
      'Make a new key in Operations > Team > Keys for ApplyJet (revoke, then create) and give it to the agent.');
  }
  if (pendingFiles.n) add('files:pending', 'amber', pendingFiles.n + ' deleted CV file(s) are still in storage', 'Use "Retry file removal" in ' + DELETION_PLACE + ' (' + automationOrigin(env) + '/staff#service-operations).');
  if (mailFails.n) add('mail:failed', 'amber', mailFails.n + ' email' + (mailFails.n === 1 ? '' : 's') + ' about a form or a call failed in 24 hours', 'Operations > Settings > Form and booking emails lists them.');
  if (!opsResendKey(env) && !crmBridgeOn(env)) add('mail:none', 'amber', 'Alerts can not be emailed', 'Set GRADHARBOUR_RESEND_KEY or the Gmail bridge key.');
  if (health?.issues.length) add('service', 'amber', 'The application service needs attention', health.issues.join(' '));
  // AI spend caps reached today (founder-ops.mjs): open until the Irish day ends.
  for (const alert of spend) add(alert.key, alert.level, alert.title, alert.detail);
  return problems;
}

async function opsAlertState(env) {
  const db = env.DB;
  const since = opsHoursAgo(now(), 7 * 24);
  const [alerts, runs, files, errors, selfCheck, heartbeat, stepRuns] = await Promise.all([
    all(stmt(db, `SELECT key, level, title, detail, first_at AS firstAt, last_at AS lastAt, emailed_at AS emailedAt, resolved_at AS resolvedAt
      FROM ops_alerts WHERE resolved_at IS NULL OR resolved_at >= ? ORDER BY resolved_at IS NOT NULL, level = 'amber', first_at LIMIT 50`, since)),
    all(stmt(db, `SELECT r.job, r.status, r.started_at AS startedAt FROM ops_runs r
      WHERE r.job NOT IN ('self-check', 'automations', 'automation-steps', 'studio') AND r.started_at = (SELECT MAX(x.started_at) FROM ops_runs x WHERE x.job = r.job) ORDER BY r.job`)),
    stmt(db, 'SELECT COUNT(*) AS total, COUNT(gone_at) AS gone, MAX(copied_at) AS lastCopy FROM ops_backup_files').first(),
    all(stmt(db, 'SELECT day, SUM(total) AS total FROM ops_error_counts WHERE day >= ? GROUP BY day ORDER BY day DESC', since.slice(0, 10))),
    stmt(db, "SELECT MAX(started_at) AS at FROM ops_runs WHERE job = 'self-check'").first(),
    stmt(db, 'SELECT updated_at AS at FROM automation_state WHERE key = ?', AUTOMATION_HEARTBEAT).first(),
    all(stmt(db, "SELECT job, detail FROM ops_runs WHERE job IN ('automations', 'automation-steps', 'studio') AND status = 'failed' AND started_at >= ? LIMIT 500", opsHoursAgo(now(), 24))),
  ]);
  // The 5-minute job is written down only when something in it fails, so its line is made from its heartbeat and from what failed in the last 24 hours. An
  // old failure used to stand here for good.
  const failed = [...new Set(stepRuns.flatMap((row) => {
    if (row.job !== 'automation-steps') return [opsLabel(row.job)];
    try { return JSON.parse(row.detail).steps || []; } catch { return []; }
  }))];
  const often = heartbeat?.at ? [{ job: 'automations', label: opsLabel('automations'), startedAt: heartbeat.at, failed,
    status: heartbeat.at < opsHoursAgo(now(), OPS_HEARTBEAT_MINUTES / 60) ? 'failed' : failed.length ? 'part' : 'ok' }] : [];
  return { alerts, runs: [...often, ...runs.map((row) => ({ ...row, label: opsLabel(row.job) }))],
    backup: { bound: Boolean(env.BACKUPS), files: files.total, filesGone: files.gone, lastCopy: files.lastCopy, keepDays: BACKUP_KEEP_DAYS },
    errors, selfCheckAt: selfCheck?.at || null, mail: opsResendKey(env) ? 'resend' : crmBridgeOn(env) ? 'gmail' : 'none' };
}

// One email to the owners listing every open alert. Resend first; the company Gmail bridge when Resend is not set or refuses.
// Returns 'resend', 'gmail' or null (not sent).
async function opsSendAlerts(env, alerts, at) {
  const to = ownerEmails(env);
  if (!to.length || !alerts.length) return null;
  const { subject, text } = opsAlertMail(env, alerts);
  const key = opsResendKey(env);
  if (key) {
    try {
      const host = new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
      const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'gradharbour-site', 'idempotency-key': OPS_ALERT_MAIL + at },
        body: JSON.stringify({ from: 'GradHarbour <noreply@' + host + '>', to, subject, text }) });
      if (response.ok) return 'resend';
      console.warn('Alert email: Resend answered ' + response.status + '; trying the Gmail bridge');
    } catch (error) {
      console.warn('Alert email: Resend failed (' + String(error?.name || 'Error').slice(0, 40) + '); trying the Gmail bridge');
    }
  }
  if (!crmBridgeOn(env)) return null;
  await run(crmJob(env.DB, { topic: 'form-alert', refId: OPS_ALERT_MAIL + at, dedupe: OPS_ALERT_MAIL + at, at }));
  return 'gmail';
}

function opsAlertMail(env, alerts) {
  const red = alerts.filter((alert) => alert.level === 'red').length;
  const lines = ['GradHarbour found ' + alerts.length + ' problem' + (alerts.length === 1 ? '' : 's') + ' that need' + (alerts.length === 1 ? 's' : '') + ' a look:', ''];
  for (const alert of alerts) lines.push((alert.level === 'red' ? '[Red] ' : '[Amber] ') + alert.title, alert.detail ? '  ' + alert.detail : '', '  Since ' + alert.firstAt, '');
  lines.push('Open the alerts: ' + automationOrigin(env) + '/staff#today', '',
    'Each problem is emailed at most once a day while it lasts. This email names no customer.');
  return { subject: ('GradHarbour alert: ' + (red ? red + ' red, ' : '') + alerts.length + ' open').slice(0, 140), text: lines.filter((line, i, list) => line || list[i - 1]).join('\n') };
}

// The Gmail bridge writes the email when it claims the job (crmRenderJob in crm.mjs): the alerts open at that moment.
async function opsRenderAlertMail(env, job, site) {
  const open = await all(stmt(env.DB, `SELECT level, title, detail, first_at AS firstAt FROM ops_alerts WHERE resolved_at IS NULL
    ORDER BY level = 'amber', first_at LIMIT 30`));
  const to = ownerEmails(env);
  if (!open.length) return { skip: 'no open alerts' };
  if (!to.length) return { skip: 'no owner email' };
  return { payload: { to, replyTo: site.email, ...opsAlertMail(env, open) } };
}

// The self-check: open, update and resolve alerts, record the check, and email the owners when an open alert was not
// emailed in the last 23 hours. email: false for the staff "Check now" button.
async function opsSelfCheck(env, at = now(), { email = true } = {}) {
  const db = env.DB;
  const problems = await opsProblems(env, at);
  await batch(db, [
    ...problems.map((problem) => stmt(db, `INSERT INTO ops_alerts (key, level, title, detail, first_at, last_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
      ON CONFLICT(key) DO UPDATE SET level = excluded.level, title = excluded.title, detail = excluded.detail, last_at = excluded.last_at,
        first_at = CASE WHEN ops_alerts.resolved_at IS NULL THEN ops_alerts.first_at ELSE excluded.first_at END, resolved_at = NULL`,
    problem.key, problem.level, problem.title, problem.detail, at)),
    stmt(db, 'UPDATE ops_alerts SET resolved_at = ? WHERE resolved_at IS NULL AND key NOT IN (SELECT value FROM json_each(?))', at, JSON.stringify(problems.map((p) => p.key))),
    stmt(db, "INSERT INTO ops_runs (id, job, status, started_at, finished_at, detail) VALUES (?, 'self-check', 'ok', ?, ?, ?)",
      crypto.randomUUID(), at, now(), JSON.stringify({ open: problems.length })),
  ]);
  if (!email || !problems.length) return { open: problems.length, emailed: null };
  const open = await all(stmt(db, `SELECT key, level, title, detail, first_at AS firstAt, emailed_at AS emailedAt FROM ops_alerts
    WHERE resolved_at IS NULL ORDER BY level = 'amber', first_at`));
  if (!open.some((alert) => !alert.emailedAt || alert.emailedAt < opsHoursAgo(at, OPS_EMAIL_EVERY_HOURS))) return { open: open.length, emailed: null };
  const sender = await opsSendAlerts(env, open, at);
  if (sender) await run(stmt(db, 'UPDATE ops_alerts SET emailed_at = ? WHERE resolved_at IS NULL', at));
  return { open: open.length, emailed: sender };
}

// The hourly ops cron. scheduledTime: the cron's own time (ms), so a late run still counts as its hour.
async function opsHourly(env, scheduledTime) {
  const at = new Date(Number.isFinite(scheduledTime) ? scheduledTime : Date.now()).toISOString();
  if (new Date(at).getUTCHours() === OPS_MAINTENANCE_HOUR) {
    await opsJob(env, 'retention', () => retentionRun(env, at));
    await opsJob(env, 'deletion-reminders', () => deletionReminders(env, at));
    await opsJob(env, 'backup', () => backupRun(env, at));
  }
  // A Monday weekly run that could not make every report, failed or never ran is carried on here each hour until it is done
  // (QA 17 Dec 2026, H10; customer-links.mjs). The monthly reports are made here on the 1st (customer-reports.mjs), never in the same
  // hour as the weekly ones: both read every customer.
  try {
    if (await customerWeeklyDue(env, at)) await opsJob(env, 'weekly', () => customerScheduled(env, { send: 0 }), { detail: false, label: 'Weekly run' });
    else if (await customerMonthlyDue(env, at)) await opsJob(env, 'monthly', () => customerMonthlyRun(env), { label: 'Monthly report run' });
  } catch (error) {
    console.error('Report run check failed:', JSON.stringify({ error: String(error?.name || 'Error').slice(0, 60) }));
  }
  try {
    await opsSelfCheck(env, at);
  } catch (error) {
    console.error('Self-check failed:', JSON.stringify({ error: String(error?.name || 'Error').slice(0, 60) }));
  }
  // From 07:00 Irish time, once a day: refund checks, the founder digest and on Mondays the weekly report (founder-ops.mjs).
  try {
    await founderHourly(env, at);
  } catch (error) {
    console.error('Founder run failed:', JSON.stringify({ error: String(error?.name || 'Error').slice(0, 60) }));
  }
  // The rest of a marketing email, a lot an hour in the daytime (mailings.mjs).
  await opsJob(env, 'mailings', () => mailingsHourly(env, at), { recordOk: false, label: 'Marketing emails' });
  // What each teammate has to do today, on working days (team-work.mjs).
  try {
    await workMorning(env, at);
  } catch (error) {
    console.error('Morning emails failed:', JSON.stringify({ error: String(error?.name || 'Error').slice(0, 60) }));
  }
}

// Public, for an outside uptime monitor (docs/OPERATIONS.md). Only states, never data.
async function opsHealthRoute(request, env) {
  if (!['GET', 'HEAD'].includes(request.method)) fail(405, 'Use GET to check health.');
  let database = 'ok';
  let selfCheck = 'pending';
  const lateBefore = Date.now() - OPS_SELF_CHECK_LATE_HOURS * 3600000;
  try {
    const last = await stmt(env.DB, "SELECT MAX(started_at) AS at FROM ops_runs WHERE job = 'self-check'").first();
    if (last?.at) selfCheck = Date.parse(last.at) >= lateBefore ? 'ok' : 'late';
    else {
      // QA 17 Dec 2026 (H11): no self-check has ever run. That is "pending" only for the first hours after the monitor first
      // saw the site (a new deploy or database); after that the hourly cron never ran, so it is "late" and 503. The first
      // answer notes the time once (one small write, only while no self-check has run).
      const first = await stmt(env.DB, `INSERT INTO automation_state (key, value, updated_at) VALUES ('ops-health-first-seen', ?1, ?1)
        ON CONFLICT(key) DO UPDATE SET updated_at = automation_state.updated_at RETURNING value`, now()).first();
      if (first?.value && Date.parse(first.value) < lateBefore) selfCheck = 'late';
    }
  } catch {
    database = 'down';
    selfCheck = 'unknown';
  }
  const ok = database === 'ok' && selfCheck !== 'late';
  return json({ status: ok ? 'ok' : 'down', database, selfCheck, checkedAt: now() }, ok ? 200 : 503);
}

// Operations > Overview > Alerts (owners: staffNeed gives 'settings').
async function opsAlertsRoute(request, env, url) {
  if (url.pathname !== '/api/staff/alerts') return null;
  if (request.method === 'POST') await opsSelfCheck(env, now(), { email: false });
  else if (request.method !== 'GET') fail(405, 'Use GET to read alerts, or POST to check now.');
  return json(await opsAlertState(env));
}
