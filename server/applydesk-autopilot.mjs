// ApplyJet autopilot switch (spec 2026-12-13-apply-desk-autopilot-design.md): one row per customer in
// applydesk_autopilot says whether the autopilot runs for them and how many applications a day it may send. The team
// starts and pauses it from the customer's window; nothing starts unless the customer is ready (a CV, the application
// service on, a live paid service that covers applying, and target roles and locations). The team takes every decision:
// no approval, consent or log-in code is ever asked from the customer (Deepak, 23 Dec 2026).
// Routes (staff need 'ops': owners and admins):
//   GET /api/staff/candidates/:id/autopilot    -> { autopilot: autopilotState }
//   PUT /api/staff/candidates/:id/autopilot    body { action: 'start' | 'pause' | 'cap', version, dailyCap? } -> { autopilot }
//   GET|PUT /api/staff/applydesk/settings      owner, parallel (owners change them; 'ops' reads) -> { settings, version }
//   PUT     /api/staff/applydesk/window        { customer, on }, owners only: may the ApplyJet window fill in the real forms of this customer?
//   PUT     /api/staff/applydesk/gpt           { customer, on }, owners only: may the confirmed facts of this customer also go to OpenAI?
//   POST /api/staff/apply-queue/:matchId/decide body { decision: 'approve' | 'decline', reason?, take? } -> { match, item, already? }; a decline needs a reason
//        (APPLYDESK_DECLINE_REASONS in applydesk-forms.mjs), kept on the match so the cloud run ranks similar roles lower (audit item 56).
//        take: true with an approve also takes the role, when its posting was seen open in the last 24 hours
//        An approve is refused for a CV under 85 and for one that says something else about the jobs than the confirmed facts (applydeskRequireScore)
//        cv, format?, mark?: the version that was read, and the look it was read in. Its files are made in that look first when they have another one (cv-formats.mjs)
//   POST /api/staff/apply-queue/decline         body { roles: [match ids, up to 100], reason } one no for many -> { declined: [ids], refused: [{ matchId, why }] }
//   GET  /api/staff/apply-queue/results          results by source and job-site system, recent roles (RESULTS_DAYS, applydesk-forms.mjs)
//   GET  /api/staff/apply-queue?state=&customer=&search=&sort=&from=&limit=  the first rows of every state, or the next ones of one state
//        -> { items: [{ matchId, candidateId, customer, company, role, state, reason, route, note, cvId, fitScore, atsScore, factsWrong, atsKind, atsLimits, waitedHours, takenBy, jobUrl?, advertClosedAt, own, lead, person, dueOn }], counts, hands, team, customers? };
//        jobUrl only while the role is still to do; counts follow the filter (finished roles up to 1001, QUEUE_COUNTED), hands (see below) does not; customers (for the filter) come without a state
//   GET  /api/staff/apply-queue/count           -> { hands }: the roles that wait for a person and nobody holds, the number in the menu
//   GET  /api/staff/apply-queue/:matchId        one row, as the list shows it -> { item }
//   POST /api/staff/apply-queue/:matchId/take    a take lasts 2 hours; one holder at a time -> { item }
//   POST /api/staff/apply-queue/:matchId/release the holder (or an owner) gives it back -> { item }
//   POST /api/staff/apply-queue/:matchId/code   the team member who holds the role (or an owner) reads a log-in code from the customer's job mailbox -> { code, from, receivedAt } (see "Log-in codes" at the end)
//   POST /api/staff/apply-queue/:matchId/move    body { to, reason?, note?, customerNote?, askCustomer? } the state moves in QUEUE_MOVES; moving needs your live take (owners and agents are exempt) -> { item }
//   POST /api/staff/apply-queue/:matchId/open   the team saw the posting still open (counts for 24 hours; a take needs it) -> { item }
//   POST /api/staff/apply-queue/:matchId/gone   the team saw that the job is closed: the role closes as the employer's doing, not as a no from the team -> { item }
//   GET  /api/staff/apply-queue/:matchId/pack    the holder of the take (or an owner) reads the apply pack, which also renews the take -> { pack }
// move to 'applied' also needs proof: { confirmation } (a number) or { screenSeen: true } (the mail tick then looks for the portal's email).
// note is for the team only; customerNote (up to 500 characters, only with askCustomer) is the one line the customer reads in the email.
// A role entering Needs a person makes one task and email for the owner; askCustomer (only with to: 'waiting-customer') emails the
// customer and puts a notice on their dashboard; applydeskReminders (run by the 5-minute automations tick) sends the time-limit reminders.
// The team always decides roles (approve or decline) in Ready to decide; the customer never does, and no consent or setting is needed for that.
// version is the row's version as last read (0 when the customer has no row yet); a stale version is refused.
// Every staff action (take, move, decide, Start) first asks applydeskEligible; the system and agents are not gated. Decline and Close stay
// open to the person who holds the role and to owners (mayClearBlocked).
const AUTOPILOT_STALE = 'Someone else changed ApplyJet for this customer. Reload to see it.';
const AUTOPILOT_DEFAULT_CAP = 12; // 10 to 15 a day is the target (master prompt, Phase 0). The column default in live migration 0032 stays 8, so inserts always pass this value.
const SETTINGS_STALE = 'Someone else changed the ApplyJet settings. Reload to see them.';

// Rows of the customers asked about, whose ids are bound as one JSON list (D1 allows 100 bound values in a query).
const CUSTOMERS_ASKED = 'candidate_id IN (SELECT value FROM json_each(?))';

// ---------- Eligibility gate (hardening G1, G13, G18) ----------
const BLOCK_PAUSED = 'ApplyJet is paused for this customer.';
const BLOCK_ENDED = 'This customer\'s service has ended.';
const BLOCK_SERVICE_STOPPED = 'Application Support is stopped for this customer.';
const BLOCK_SERVICE_PAUSED = 'The customer\'s applications are paused.';
const BLOCK_SERVICE_OFF = 'Application Support is not turned on for this customer yet.';
const BLOCK_EXPIRED = 'The customer\'s permission to work has expired. Ask them to update it.';
const BLOCK_DELETING = 'This customer asked for their data to be deleted.';

// The right-to-work date (profile_json.visaExpiry, an ISO date) is past when it is before today in Dublin. No date: not expired.
function applydeskVisaExpired(profileJson) {
  let profile = {};
  try { profile = JSON.parse(profileJson || '{}') || {}; } catch { profile = {}; }
  return applydeskDayPast(profile.visaExpiry);
}
function applydeskDayPast(day) {
  const value = typeof day === 'string' ? day.trim() : '';
  return /^\d{4}-\d{2}-\d{2}/.test(value) && value.slice(0, 10) < todayInDublin();
}

// May the team act for this customer now? { ok, reason }. The reasons are the exact texts the routes return in a 409, in this order:
// deletion, permission, service, right to work, paused.
// A job-board role (LinkedIn, Indeed, Glassdoor) needs no extra consent: the founder removed the account-access gate on 15 Dec 2026
// (spec 2026-12-15-apply-desk-connections-design.md); the team runs the customer's job accounts. Software still never applies there.
const applydeskEligible = async (db, candidateId, options) => (await applydeskEligibleFor(db, [candidateId], options)).get(candidateId);

// The same answer for many customers (the Apply queue) in one database call, however many there are: a Map of customer id to { ok, reason }.
// null: everybody who ever had the service on or asked to be deleted (team-work.mjs). Of the profile only the date is read, not the whole form.
// evenPaused: a pause is no reason. For the job mailbox, because employers go on writing to somebody who is paused (connect-link.mjs).
async function applydeskEligibleFor(db, candidateIds, { evenPaused = false } = {}) {
  if (candidateIds && !candidateIds.length) return new Map();
  const asked = candidateIds && JSON.stringify([...new Set(candidateIds)]);
  const which = asked ? 'candidate_id IN (SELECT value FROM json_each(?1))' : '?1 IS NULL';
  const { list } = readTogether(db);
  const [autos, permissions, services, deletions] = await Promise.all([
    list(`SELECT candidate_id AS id, running, started_at FROM applydesk_autopilot WHERE ${which}`, asked),
    list(`SELECT candidate_id AS id, mode, CASE WHEN json_valid(profile_json) THEN json_extract(profile_json, '$.visaExpiry') END AS visaExpiry FROM application_permissions WHERE ${which}`, asked),
    list(`SELECT candidate_id AS id, service FROM customer_services WHERE ${which} AND ${asked ? '+' : ''}removed_at IS NULL AND expires_on >= ?2`, asked, todayInDublin()),
    list(`SELECT candidate_id AS id FROM service_deletion_requests WHERE ${which}`, asked),
  ]);
  const by = (rows) => new Map(rows.map((row) => [row.id, row]));
  const [autoBy, permissionBy] = [by(autos), by(permissions)];
  const deleting = new Set(deletions.map((row) => row.id));
  const covered = new Set(services.filter((live) => AGENT_STAGE_SERVICES.apply.includes(live.service)).map((live) => live.id));
  const reasonFor = (id) => {
    const permission = permissionBy.get(id);
    const row = autoBy.get(id);
    if (deleting.has(id)) return BLOCK_DELETING;
    // Never turned on, paused and stopped are three different things to put right, so each says which it is (QA 23 Dec 2026).
    if (!permission) return BLOCK_SERVICE_OFF;
    if (permission.mode !== 'active' && !(evenPaused && permission.mode === 'paused')) return permission.mode === 'paused' ? BLOCK_SERVICE_PAUSED : BLOCK_SERVICE_STOPPED;
    if (!covered.has(id)) return BLOCK_ENDED;
    if (applydeskDayPast(permission.visaExpiry)) return BLOCK_EXPIRED;
    if (!evenPaused && row && row.running !== 1 && row.started_at) return BLOCK_PAUSED;
    return null;
  };
  return new Map([...(candidateIds ?? [...permissionBy.keys(), ...deleting])].map((id) => {
    const reason = reasonFor(id);
    return [id, { ok: !reason, reason }];
  }));
}

// Staff actions stop here with a 409 and the reason; the system and agents are not gated (the mail tick records replies on a paused customer).
async function applydeskRequireEligible(db, user, candidateId, options) {
  if (user.isAgent) return;
  const result = await applydeskEligible(db, candidateId, options);
  if (!result.ok) fail(409, result.reason);
}

// The owner's ApplyJet settings (crm_settings 'applydesk'). parallel is how many customers one cloud run works on at once.
async function applydeskSettings(db) {
  const saved = await crmSetting(db, 'applydesk');
  const parallel = Number.isInteger(saved.parallel) && saved.parallel >= 1 && saved.parallel <= 8 ? saved.parallel : 4;
  const people = (list) => (Array.isArray(list) ? list.filter((id) => typeof id === 'string') : []); // nobody, until an owner puts one on it (applydeskPutOn)
  return { owner: typeof saved.owner === 'string' && saved.owner ? saved.owner : null,
    accountAccessLive: saved.accountAccessLive === true, parallel, cloudLive: saved.cloudLive === true, cloudCodes: saved.cloudCodes === true, windowFor: people(saved.windowFor), gptFor: people(saved.gptFor), sendFor: people(saved.sendFor), aiFor: people(saved.aiFor), ownerWhatsapp: typeof saved.ownerWhatsapp === 'string' && saved.ownerWhatsapp ? saved.ownerWhatsapp : null };
}

// What stops a customer starting, in plain words, and the state name. Shared by the one-customer view and the Customers list.
function autopilotAssess({ row, cv, permission, deletion, liveApply }) {
  const missing = [];
  let state = null;
  const block = (value, text) => { state ||= value; missing.push(text); };
  if (!cv) block('missing-cv', 'The customer\'s CV is not uploaded.');
  if (permission?.mode !== 'active') block('service-off', !permission ? 'Application Support is not turned on yet.' : permission.mode === 'paused' ? 'Application Support is paused.' : 'Application Support is stopped.');
  if (deletion) block('service-ended', 'The customer asked for their data to be deleted.');
  if (!liveApply) block('service-ended', 'The customer has no live paid service that covers applying.');
  if (permission) {
    let profile = {};
    try { profile = JSON.parse(permission.profile_json || '{}'); } catch { profile = {}; }
    if (!String(profile.roles || '').trim() || !String(profile.locations || '').trim()) block('no-facts', 'Target roles or locations are missing from the customer\'s profile.');
    const gaps = serviceAnswersMissing(profile);
    if (gaps.length) block('no-facts', 'Application answers are missing from the customer\'s profile: ' + gaps.join(', ') + '.');
  }
  if (!state) state = row?.running === 1 ? 'running' : row?.started_at ? 'paused' : 'ready';
  return { state, missing };
}

// The Customers list: the same state for many customers in one database call. rows need id and services.
async function autopilotStatesFor(db, rows) {
  if (!rows.length) return new Map();
  const ids = JSON.stringify(rows.map((row) => row.id));
  const { list } = readTogether(db);
  const [autos, cvs, permissions, deletions] = await Promise.all([
    list(`SELECT candidate_id, running, started_at, version, daily_cap FROM applydesk_autopilot WHERE ${CUSTOMERS_ASKED}`, ids),
    list(`SELECT DISTINCT candidate_id FROM candidate_cvs WHERE ${CUSTOMERS_ASKED}`, ids),
    list(`SELECT candidate_id, mode, profile_json FROM application_permissions WHERE ${CUSTOMERS_ASKED}`, ids),
    list(`SELECT candidate_id FROM service_deletion_requests WHERE ${CUSTOMERS_ASKED}`, ids),
  ]);
  const by = (list) => new Map(list.map((item) => [item.candidate_id, item]));
  const [autoBy, cvBy, permissionBy, deletionBy] = [by(autos), by(cvs), by(permissions), by(deletions)];
  return new Map(rows.map((row) => {
    const auto = autoBy.get(row.id);
    const { state, missing } = autopilotAssess({ row: auto, cv: cvBy.get(row.id), permission: permissionBy.get(row.id), deletion: deletionBy.get(row.id),
      liveApply: (row.services || []).some((live) => AGENT_STAGE_SERVICES.apply.includes(live.service)) });
    return [row.id, { state, missing, running: auto?.running === 1, version: auto?.version ?? 0, dailyCap: auto?.daily_cap ?? AUTOPILOT_DEFAULT_CAP }];
  }));
}

// What went wrong in a run, as the run wrote it (up to 20 lines). For the team, in the customer's window.
function runProblems(saved) {
  try { return JSON.parse(saved || '[]').filter((line) => typeof line === 'string'); } catch { return []; }
}

// state: ready | missing-cv | service-off | no-facts | running | paused | service-ended. missing lists, in plain words,
// what stops it from starting.
async function autopilotState(db, env, candidateId, user = null) {
  const [row, cv, permission, services, deletion, mailbox, lastRun, desk] = await Promise.all([
    stmt(db, 'SELECT * FROM applydesk_autopilot WHERE candidate_id = ?', candidateId).first(),
    getCv(db, candidateId),
    stmt(db, 'SELECT mode, profile_json FROM application_permissions WHERE candidate_id = ?', candidateId).first(),
    agentLiveServices(db, candidateId),
    stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', candidateId).first(),
    jobAddressRow(db, candidateId),
    stmt(db, 'SELECT finished_at AS finishedAt, found, built, avg_ats AS avgAts, errors_json AS problems FROM applydesk_runs WHERE candidate_id = ? ORDER BY finished_at DESC LIMIT 1', candidateId).first(),
    applydeskSettings(db),
  ]);
  const { state, missing } = autopilotAssess({ row, cv, permission, deletion, liveApply: services.some((live) => AGENT_STAGE_SERVICES.apply.includes(live.service)) });
  const visaExpired = Boolean(permission && applydeskVisaExpired(permission.profile_json));
  return { state, running: row?.running === 1, lastRun: lastRun ? { ...lastRun, problems: runProblems(lastRun.problems) } : null, missing, visaExpired, dailyCap: row?.daily_cap ?? AUTOPILOT_DEFAULT_CAP, version: row?.version ?? 0, pausedUntil: row?.paused_until ?? null,
    computer: row?.computer ?? null, sending: env.GRADHARBOUR_SUBMISSIONS_ENABLED === 'true',
    forms: { on: desk.windowFor.includes(candidateId), mayChange: Boolean(user?.isOwner) }, // do forms begin by themselves after Approve (window-link.mjs)?
    mailbox: Boolean(mailbox?.heard), mailboxReconnect: Boolean(mailbox?.disconnected_at), mailboxAction: mailbox?.disconnected_at ? APPLYDESK_RECONNECT : null };
}

async function autopilotSave(request, env, user, id) {
  const db = env.DB;
  if (!await stmt(db, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
  const data = await readJson(request, 2000);
  if (!['start', 'pause', 'cap'].includes(data.action)) fail(422, 'Choose start, pause or cap.');
  if (!Number.isSafeInteger(data.version) || data.version < 0) fail(422, 'Send the version you last saw.');
  // The form of Start (dist/staff-start.js) sends the most CVs a day and the computer with it. A Start without them leaves both as they are.
  if ((data.action === 'cap' || data.dailyCap !== undefined) && (!Number.isInteger(data.dailyCap) || data.dailyCap < 1 || data.dailyCap > 20)) fail(422, 'Choose a daily cap from 1 to 20.');
  if (data.computer && (typeof data.computer !== 'string' || !await stmt(db, 'SELECT 1 AS yes FROM agent_keys WHERE name = ? AND holder IS NOT NULL AND revoked_at IS NULL', data.computer).first())) fail(422, 'This computer is not on the list any more. Choose another one.');
  const before = await autopilotState(db, env, id, user);
  if (data.version !== before.version) fail(409, AUTOPILOT_STALE);
  if (data.action === 'start' && before.visaExpired) fail(409, BLOCK_EXPIRED);
  if (data.action === 'start' && !['ready', 'paused'].includes(before.state)) {
    fail(409, before.state === 'running' ? 'ApplyJet is already running for this customer.' : 'ApplyJet cannot start yet: ' + before.missing.join(' '));
  }
  const at = now();
  const running = data.action === 'start' ? 1 : data.action === 'pause' ? 0 : (await stmt(db, 'SELECT running FROM applydesk_autopilot WHERE candidate_id = ?', id).first())?.running ?? 0;
  const cap = data.action === 'pause' ? before.dailyCap : data.dailyCap ?? before.dailyCap;
  const computer = data.action === 'pause' || data.computer === undefined ? before.computer : data.computer || null;
  const label = { start: 'ApplyJet started', pause: 'ApplyJet paused', cap: cap === before.dailyCap && computer !== before.computer ? 'ApplyJet computer chosen' : 'ApplyJet daily cap set to ' + cap }[data.action];
  user.tracked = true;
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, computer, started_at, version, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(candidate_id) DO UPDATE SET running = excluded.running, daily_cap = excluded.daily_cap, computer = excluded.computer, started_at = COALESCE(applydesk_autopilot.started_at, excluded.started_at), version = applydesk_autopilot.version + 1,
        paused_until = ${data.action === 'cap' ? 'applydesk_autopilot.paused_until' : 'NULL'}, updated_by = excluded.updated_by, updated_at = excluded.updated_at WHERE applydesk_autopilot.version = ? RETURNING version`,
      id, running, cap, computer, data.action === 'start' ? at : null, user.email, at, data.version),
    auditStaff(db, user, label, id, at, true),
    // The work begins with the next look of a computer, not with the next hour: the same order that "Run now" gives, once.
    ...(data.action === 'start' ? [engineTidyOrders(db, at), stmt(db, `INSERT INTO engine_orders (candidate_id, kind, match_id, note, asked_by, asked_at, expires_at) SELECT candidate_id, 'run', '', NULL, ?2, ?3, ?4 FROM applydesk_autopilot
      WHERE candidate_id = ?1 AND running = 1 AND version = ?5 AND updated_at = ?3 ON CONFLICT(candidate_id, kind, match_id) WHERE state IN ('waiting', 'taken') DO NOTHING`, id, user.email, at, engineLater(at, ENGINE_ORDER_HOURS * 60), data.version + 1)] : []),
  ]);
  if (!saved.results?.length) fail(409, AUTOPILOT_STALE);
  if (data.action === 'start') await applydeskQueueWaiting(db, [id], at);
  // The customer is told when ApplyJet is switched on or off (not for a cap change); a mail that fails is logged and never undoes it.
  // A pause is told only once it has lasted APPLYDESK_PAUSE_MAIL_MINUTES (the automations tick sends it, applydeskPauseMails), so
  // a short pause by the team sends no "paused" and "started" pair (audit 17 Dec 2026: two emails 5 seconds apart). A start
  // after such a short pause sends nothing either: the customer was never told of the pause. The same the other way round for a start of
  // many customers whose email still waits (applydeskSwitchMails).
  if (data.action === 'pause' && before.running) {
    await batch(db, applydeskSwitchMails(db, 'FROM applydesk_autopilot t WHERE t.candidate_id = ?1 AND t.updated_at = ?2 AND t.version = ?3', false, [id, at, saved.results[0].version]));
  }
  if (data.action === 'start' && !before.running) {
    const [untold] = await batch(db, [stmt(db, 'DELETE FROM automation_state WHERE key = ? RETURNING key', APPLYDESK_PAUSE_MAIL + id)]);
    const customer = untold.results?.length ? null : await stmt(db, 'SELECT email FROM candidates WHERE id = ?', id).first();
    if (customer) await applydeskSwitchMail(env, id, saved.results[0].version, customer.email, true);
  }
  return json({ autopilot: await autopilotState(db, env, id, user) });
}

const applydeskSwitchMail = (env, id, version, email, on) => applydeskCustomerMail(env, 'applydesk-switch:' + id + ':' + version, email, on ? 'Application Support has started for you' : 'Application Support is paused for you',
  (on ? 'Application Support is now on for you. Our team looks for roles that fit and prepares your applications, and you can see them in your dashboard.\n\nOur team decides which roles to apply for. You can stop a role there before it is applied.'
    : 'Application Support is paused for you. No new roles are prepared or applied for until it is switched on again. Applications already sent stay as they are.')
  + '\n\nYour dashboard: ' + automationOrigin(env) + '/dashboard' + customerSignOff());

// The emails that wait for the automations tick: "paused" for a pause that has lasted APPLYDESK_PAUSE_MAIL_MINUTES and is still on, and
// "started" when many customers were started together (engine-staff.mjs), because one request cannot send a hundred emails.
const APPLYDESK_PAUSE_MAIL = 'applydesk-pause-mail:';
const APPLYDESK_START_MAIL = 'applydesk-start-mail:';
const APPLYDESK_PAUSE_MAIL_MINUTES = 10;
// Notes the email of a switch, unless the opposite one was never sent: then the customer hears of neither. won: SQL from FROM to the end
// of its WHERE, with the switched rows of applydesk_autopilot as `t`. values are its own; ?2 is the time.
function applydeskSwitchMails(db, won, on, values) {
  const [mine, other] = on ? [APPLYDESK_START_MAIL, APPLYDESK_PAUSE_MAIL] : [APPLYDESK_PAUSE_MAIL, APPLYDESK_START_MAIL];
  return [stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT '${mine}' || t.candidate_id, CAST(t.version AS TEXT), ?2 ${won}
        AND NOT EXISTS (SELECT 1 FROM automation_state x WHERE x.key = '${other}' || t.candidate_id)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, ...values),
    stmt(db, `DELETE FROM automation_state WHERE key IN (SELECT '${other}' || t.candidate_id ${won})`, ...values)];
}

async function applydeskPauseMails(env, at = now(), { limit = 2 } = {}) {
  const db = env.DB;
  const waiting = (name, on) => `SELECT s.key, s.value, s.updated_at AS since, c.id, c.email, ${on} AS startedNow FROM automation_state s
    JOIN candidates c ON c.id = substr(s.key, ${name.length + 1}) JOIN applydesk_autopilot a ON a.candidate_id = c.id
    WHERE s.key >= '${name}' AND s.key < '${name.slice(0, -1)};' AND a.running = ${on}`;
  const rows = await all(stmt(db, `${waiting(APPLYDESK_PAUSE_MAIL, 0)} AND s.updated_at <= ?1 UNION ALL ${waiting(APPLYDESK_START_MAIL, 1)} ORDER BY since, key LIMIT ?2`,
    new Date(Date.parse(at) - APPLYDESK_PAUSE_MAIL_MINUTES * 60000).toISOString(), limit));
  let sent = 0;
  for (const row of rows) {
    const ok = await applydeskSwitchMail(env, row.id, row.value, row.email, row.startedNow === 1);
    if (ok || await applydeskTried(db, 'applydesk-pause-mail-try:' + row.id, at)) await run(stmt(db, 'DELETE FROM automation_state WHERE key = ? AND value = ?', row.key, row.value));
    if (ok) sent += 1;
  }
  return sent;
}

// Matches synced while the autopilot was off never got a queue row (a re-sent record stops at the ledger): queue each pending, open match
// without an application now, on every start or resume. Same 90-day duplicate rule as an arriving match: a duplicate is closed, or only
// marked when a team member had added it by hand (addMatch); an existing row is never changed.
// Everything is read once, compared here and written together: four database calls however many roles wait, for one customer or a hundred. One role at a time took
// four calls each, so a dozen waiting roles went past the 50 a request may make and Start failed half way (QA 23 Dec 2026).
const APPLYDESK_WAITING_ROLES = 300;
async function applydeskQueueWaiting(db, ids, at) {
  const waiting = Map.groupBy(await all(stmt(db, `SELECT * FROM (SELECT m.id, m.candidate_id AS customer, m.company, m.role, m.url, m.created_at, ROW_NUMBER() OVER (PARTITION BY m.candidate_id ORDER BY m.created_at, m.id) AS place
    FROM matches m WHERE m.candidate_id IN (SELECT value FROM json_each(?)) AND m.decision = 'pending' AND m.closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = m.id))
    WHERE place <= ${APPLYDESK_WAITING_ROLES} ORDER BY customer, place`, JSON.stringify(ids))), (job) => job.customer);
  if (!waiting.size) return;
  const { list } = readTogether(db);
  const [chosen, ...others] = await Promise.all([
    list(`SELECT subject_id AS id FROM staff_activity WHERE ${CUSTOMERS_ASKED} AND actor_kind = 'staff' AND action = 'Match added'`, JSON.stringify([...waiting.keys()])),
    ...[...waiting.keys()].map((id) => applydeskJobsBefore(list, id, '', at)),
  ]);
  const byHand = new Set(chosen.map((row) => row.id));
  const rows = [...waiting.values()].flatMap((jobs, index) => jobs.map((job) => {
    const before = others[index];
    const own = applydeskJobKeys(job);
    const duplicate = applydeskDuplicateIn(own, before);
    // A role queued here counts at once: a later twin in the same list is the duplicate.
    if (!duplicate) before.open.push(own);
    if (duplicate && !byHand.has(job.id)) return { id: job.id, customer: job.customer, state: 'closed', note: applydeskDuplicateNote(duplicate) };
    return { id: job.id, customer: job.customer, state: 'ready-to-decide', note: duplicate ? applydeskLooksDuplicate(duplicate) : null };
  }));
  const [saved] = await batch(db, [stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at)
    SELECT json_extract(value, '$.id'), json_extract(value, '$.customer'), json_extract(value, '$.state'), json_extract(value, '$.note'), ?2, ?2
    FROM json_each(?1) WHERE true ON CONFLICT(match_id) DO NOTHING RETURNING match_id`, JSON.stringify(rows), at)]);
  const added = new Set((saved.results || []).map((row) => row.match_id));
  const dropped = rows.filter((row) => row.state === 'closed' && added.has(row.id));
  if (dropped.length) await batch(db, dropped.map((row) => trackActivity(db, 'system', applydeskSystem(), 'ApplyJet dropped a role: duplicate', row.id, at, { candidateId: row.customer })));
}

// The people who can own the Apply queue: only owners and admins can act on every role, so tasks and emails about any of them go to one of those.
const applydeskOwnerChoices = async (env) => (await crmTeam(env)).filter((person) => roleCan(person.role).includes('ops')).map((person) => person.email);

// Owner-only ApplyJet settings, saved under crm_settings 'applydesk'. version is the row's updated_at ('' before the first save).
async function applydeskSettingsView(env) {
  const row = await stmt(env.DB, "SELECT updated_at AS updatedAt FROM crm_settings WHERE key = 'applydesk'").first();
  return json({ settings: await applydeskSettings(env.DB), version: row?.updatedAt ?? '', team: await applydeskOwnerChoices(env) });
}

// The settings as the audit keeps them: the switches and numbers, and only whether the owner's WhatsApp number is set (never the number).
const applydeskSettingsLog = (value) => ({ owner: value.owner, accountAccessLive: value.accountAccessLive, cloudLive: value.cloudLive, cloudCodes: value.cloudCodes, parallel: value.parallel, ownerWhatsapp: Boolean(value.ownerWhatsapp) });

async function applydeskSettingsSave(request, env, user) {
  const data = await readJson(request, 2000);
  if (data.owner !== null && typeof data.owner !== 'string') fail(422, 'Choose a team member as the ApplyJet owner, or none.');
  const owner = data.owner === null ? null : cleanEmail(data.owner);
  if (owner !== null && !(await applydeskOwnerChoices(env)).includes(owner)) fail(422, 'Choose an owner or an admin of the team as the ApplyJet owner.');
  if (!Number.isInteger(data.parallel) || data.parallel < 1 || data.parallel > 8) fail(422, 'Parallel customers must be a whole number from 1 to 8.');
  if (data.version !== undefined && typeof data.version !== 'string') fail(422, 'Send the version you last saw.');
  if (data.accountAccessLive !== undefined && typeof data.accountAccessLive !== 'boolean') fail(422, 'Account access must be on or off.');
  // Left out, the wording keeps its current state, so older clients cannot switch it off by accident.
  const accountAccessLive = data.accountAccessLive ?? (await applydeskSettings(env.DB)).accountAccessLive;
  // Cloud applying (applydesk-cloud.mjs): off until an owner switches it on; the owner's own WhatsApp number gets the phone alerts.
  if (data.cloudLive !== undefined && typeof data.cloudLive !== 'boolean') fail(422, 'Cloud applying must be on or off.');
  // Codes that a job site emails to the customer, typed by the cloud browser (applydeskCloudCode): off until an owner switches it on.
  if (data.cloudCodes !== undefined && typeof data.cloudCodes !== 'boolean') fail(422, 'Emailed codes must be on or off.');
  if (data.windowLive !== undefined) fail(422, 'Real forms are switched on for one customer at a time, in the settings of that customer.');
  let ownerWhatsapp = (await applydeskSettings(env.DB)).ownerWhatsapp;
  if (data.ownerWhatsapp !== undefined) {
    ownerWhatsapp = data.ownerWhatsapp === null || data.ownerWhatsapp === '' ? null : waClean(data.ownerWhatsapp);
    if (data.ownerWhatsapp !== null && data.ownerWhatsapp !== '' && !ownerWhatsapp) fail(422, 'Enter the WhatsApp number with its country code.');
  }
  const before = await applydeskSettings(env.DB);
  const cloudLive = data.cloudLive ?? before.cloudLive, cloudCodes = data.cloudCodes ?? before.cloudCodes;
  const value = { owner, accountAccessLive, parallel: data.parallel, cloudLive, cloudCodes, ownerWhatsapp };
  const at = now();
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', ?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = json_set(excluded.value, '$.windowFor', json(COALESCE(crm_settings.value -> '$.windowFor', '[]')), '$.gptFor', json(COALESCE(crm_settings.value -> '$.gptFor', '[]')), '$.sendFor', json(COALESCE(crm_settings.value -> '$.sendFor', '[]')), '$.aiFor', json(COALESCE(crm_settings.value -> '$.aiFor', '[]'))), updated_by = excluded.updated_by, updated_at = excluded.updated_at
      WHERE ?4 IS NULL OR crm_settings.updated_at = ?4 RETURNING key`, JSON.stringify(value), user.email, at, data.version ?? null),
    trackActivity(env.DB, 'staff', user, 'Changed ApplyJet settings', 'applydesk', at, { afterWrite: true, details: { before: applydeskSettingsLog(before), after: applydeskSettingsLog(value) } }),
  ]);
  if (!saved.results?.length) fail(409, SETTINGS_STALE);
  return applydeskSettingsView(env);
}

// Four lists of customers, with nobody on them until an owner puts one there. windowFor: whose real forms the ApplyJet window on the team's computers may fill in
// (window-link.mjs). gptFor: whose confirmed facts may also go to OpenAI (agentRoster tells the computers). sendFor: for whom the window also presses Submit (windowSend).
// aiFor: whose facts every linked AI may read, also OpenAI, xAI and Google. Only this changes a list, in the database itself, so that
// no other save brings back a customer who was just taken off.
const APPLYDESK_LISTS = { window: { list: '$.windowFor', log: 'ApplyJet window: switched real forms ' }, gpt: { list: '$.gptFor', log: 'Changed the engine settings: GPT (OpenAI) ' },
  send: { list: '$.sendFor', log: 'ApplyJet window: switched sending by itself ' }, ai: { list: '$.aiFor', log: 'Changed the engine settings: every linked AI ' } };
async function applydeskPutOn(request, env, user, { list, log }) {
  const db = env.DB, { customer, on } = await readJson(request, 2000), at = now();
  if (typeof customer !== 'string' || !customer || typeof on !== 'boolean') fail(422, 'Send customer, and on as true or false.');
  const found = await stmt(db, 'SELECT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting FROM candidates c WHERE c.id = ?', customer).first();
  if (!found) fail(404, 'No customer has this ID.');
  if (on && found.deleting) fail(409, BLOCK_DELETING);
  await batch(db, [
    stmt(db, `INSERT INTO crm_settings (key, value, updated_by, updated_at) SELECT 'applydesk', json_set('{}', '${list}', json_array(?1)), ?2, ?3 WHERE ?4 OR EXISTS (SELECT 1 FROM crm_settings WHERE key = 'applydesk')
      ON CONFLICT(key) DO UPDATE SET updated_by = excluded.updated_by, updated_at = excluded.updated_at, value = json_set(crm_settings.value, '${list}',
        json((SELECT json_group_array(value) FROM (SELECT value FROM json_each(crm_settings.value, '${list}') WHERE value <> ?1 UNION ALL SELECT ?1 WHERE ?4))))
      WHERE ?4 <> EXISTS (SELECT 1 FROM json_each(crm_settings.value, '${list}') WHERE value = ?1)`, customer, user.email, at, Number(on)),
    trackActivity(db, 'staff', user, log + (on ? 'on' : 'off'), customer, at, { afterWrite: true, candidateId: customer })]);
  return json({ customer, on });
}

// Saying no harms nobody: a role of a customer the team may not act for now (paused, no permission, service ended) can still be
// declined or closed by an owner or by the person who holds it, so it does not stay in the queue for ever. Anyone else gets the reason,
// and nobody touches a customer who is being deleted.
const mayClearBlocked = (user, row, reason) => reason !== BLOCK_DELETING && Boolean(user.isOwner || (row.taken_by === user.email && holds(row)));

// The team approves or declines a role in Ready to decide. The first decision wins (applyMatchDecision); the second person gets
// { already: true }. Approve needs a customer the team may act for now; for Decline see mayClearBlocked. take: true is "Approve and take": it
// asks what a take asks (nobody else holds the role, its posting was seen open), before anything is approved, and saves both together.
async function applydeskTeamDecide(request, env, user, matchId) {
  const db = env.DB;
  const data = await readJson(request, 2000);
  if (data.decision !== 'approve' && data.decision !== 'decline') fail(422, 'Choose approve or decline.');
  if (data.decision === 'decline' && (typeof data.reason !== 'string' || !Object.hasOwn(APPLYDESK_DECLINE_REASONS, data.reason))) fail(422, 'Say why: ' + Object.keys(APPLYDESK_DECLINE_REASONS).join(', ') + '.');
  const row = await stmt(db, `SELECT m.candidate_id AS candidateId, m.review_cv_id AS reviewCvId, m.decision, m.closed_at AS closedAt, v.made_json AS made, q.reason, q.taken_by, q.taken_at
    FROM matches m JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.id = ?`, matchId).first();
  if (!row) fail(404, 'This role is not in the Apply queue.');
  const approve = data.decision === 'approve';
  const gate = user.isAgent ? { ok: true } : await applydeskEligible(db, row.candidateId);
  if (!gate.ok && (approve || !mayClearBlocked(user, row, gate.reason))) fail(409, gate.reason);
  if (approve && !row.reviewCvId) fail(409, 'This role has no tailored CV to review yet.');
  if (approve) await applydeskRequireScore(db, matchId);
  const take = approve && data.take === true;
  if (take) {
    if (holds(row) && row.taken_by !== user.email) fail(409, row.taken_by + ' is working on this role.');
    await applydeskRequireJobOpen(db, matchId);
    const seen = await applydeskQueueOne(db, matchId);
    if (!seen?.postingOpen || seen.advertClosedAt) fail(409, BLOCK_NOT_CHECKED);
  }
  const format = approve ? await cvFormatAsked(env, row, data) : null; // the look it was read in, when its files have another one
  const written = (at) => [auditStaff(db, user, 'ApplyJet team ' + (approve ? 'approved' : 'declined') + ' a role', row.candidateId, at, true),
      ...(gate.ok ? [] : [auditStaff(db, user, 'ApplyJet declined a role after the block: ' + gate.reason, row.candidateId, at, true, { role: matchId })]),
      ...(take ? [stmt(db, `UPDATE applydesk_queue SET taken_by = ?1, taken_at = ?2 WHERE match_id = ?3 AND ${NOT_DELETING} AND (taken_by IS NULL OR taken_by = ?1 OR taken_at <= ?4)
        AND ${APPLYDESK_JOB_OPEN} AND EXISTS (SELECT 1 FROM matches WHERE id = ?3 AND decision = 'approved' AND decided_at = ?2)`, user.email, at, matchId, takeCutoff()),
      auditStaff(db, user, 'ApplyJet took a role', row.candidateId, at, true, { role: matchId })] : []),
      // The reason stays with the match for the team and the cloud run only; the customer's pages never show it. It is saved with the
      // decision, after the log rows (each needs the row before it), because a declined role is never asked for its reason again.
      ...(approve ? [] : [stmt(db, "UPDATE matches SET decline_reason = ? WHERE id = ? AND decision = 'declined' AND decided_at = ? AND decline_reason IS NULL", data.reason, matchId, at)])];
  const { match, won, later } = format ? await cvFormatApprove(request, env, user, matchId, row, format, written)
    : await applyMatchDecision(db, row.candidateId, matchId, approve ? 'approved' : 'declined', approve ? row.reviewCvId : '', user.email, written);
  if (later) return json({ error: later, code: 'later' }, 409);
  // A role that was blocked before its CV was replaced goes back to Needs a person: it needs a new task, the first one was finished.
  if (won && approve) {
    try {
      const blocked = await stmt(db, "SELECT * FROM applydesk_queue WHERE match_id = ? AND state = 'needs-person'", matchId).first();
      if (blocked) await applydeskNotifyNeedsPerson(db, env, blocked, true);
    } catch (error) { console.error('ApplyJet notification failed:', error?.name || 'Error'); } // the decision is saved
  }
  return json({ match, item: await workNamed(env, applydeskQueueOne(db, matchId)), ...(won ? {} : { already: true }) });
}

// One no for many roles, with one reason. Every role is asked the same as when it is declined alone; those that cannot be declined now stay as they
// are and come back with the reason. A role that somebody else holds is left to them, also when they took it while this ran: the write asks again.
// All are read together and written together, however many.
const DECLINE_MOST = 100;
async function applydeskDeclineMany(request, db, user) {
  const { roles, reason } = await readJson(request, 12000);
  if (!Array.isArray(roles) || !roles.length || roles.length > DECLINE_MOST || roles.some((id) => typeof id !== 'string' || !id)) fail(422, 'Choose 1 to ' + DECLINE_MOST + ' roles.');
  if (typeof reason !== 'string' || !Object.hasOwn(APPLYDESK_DECLINE_REASONS, reason)) fail(422, 'Say why: ' + Object.keys(APPLYDESK_DECLINE_REASONS).join(', ') + '.');
  const ids = [...new Set(roles)];
  const read = async (wanted) => new Map((await all(stmt(db, `SELECT q.match_id AS id, q.candidate_id AS candidateId, q.state, q.taken_by, q.taken_at,
      CASE WHEN m.withdrawn_at IS NOT NULL THEN 'customer' WHEN m.decision = 'declined' THEN 'team' WHEN m.closed_at IS NOT NULL THEN 'employer' END AS stoppedBy
    FROM json_each(?1) asked JOIN applydesk_queue q ON q.match_id = asked.value JOIN matches m ON m.id = q.match_id WHERE ${QUEUE_SHOWN}`, JSON.stringify(wanted)))).map((row) => [row.id, row]));
  const rows = await read(ids);
  const eligible = await applydeskEligibleFor(db, [...rows.values()].map((row) => row.candidateId));
  const refusal = (row) => {
    if (!row) return 'This role is not in the Apply queue.';
    if (row.state !== 'ready-to-decide') return 'This role is already ' + QUEUE_LABELS[row.state] + '.';
    if (row.stoppedBy) return APPLYDESK_STOPPED[row.stoppedBy];
    if (holds(row) && row.taken_by !== user.email) return row.taken_by + ' is working on this role.';
    const gate = eligible.get(row.candidateId);
    return gate.ok || user.isAgent || mayClearBlocked(user, row, gate.reason) ? null : gate.reason;
  };
  const whyNot = new Map(ids.map((id) => [id, refusal(rows.get(id))]));
  const good = ids.filter((id) => !whyNot.get(id));
  if (good.length) {
    const at = now();
    // Each role's line in the log, and a second one when its customer was blocked, as for one role. Only what this request declined is written.
    const lines = good.flatMap((id) => {
      const { candidateId } = rows.get(id);
      const gate = eligible.get(candidateId);
      return [['ApplyJet team declined a role', id], ...(gate.ok ? [] : [['ApplyJet declined a role after the block: ' + gate.reason, id]])]
        .map(([action, role]) => ({ track: trackingId(at), action, role, customer: candidateId }));
    });
    const mine = "m.decision = 'declined' AND m.decided_at = ?2";
    user.tracked = true;
    const [saved] = await batch(db, [
      stmt(db, `UPDATE matches SET decision = 'declined', decided_at = ?2, decline_reason = COALESCE(decline_reason, ?3) WHERE id IN (SELECT value FROM json_each(?1)) AND decision = 'pending' AND closed_at IS NULL
        AND EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = matches.id AND q.state = 'ready-to-decide' AND (q.taken_by IS NULL OR q.taken_by = ?4 OR q.taken_at <= ?5) AND ${QUEUE_SHOWN})
        RETURNING id`, JSON.stringify(good), at, reason, user.email, takeCutoff()),
      stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
        SELECT l.value ->> 'track', ?3, ?4, ?5, l.value ->> 'action', l.value ->> 'role', ?2, l.value ->> 'customer', ?6 FROM json_each(?1) l JOIN matches m ON m.id = l.value ->> 'role' WHERE ${mine}`,
      JSON.stringify(lines), at, user.isAgent ? 'agent' : 'staff', user.id, user.email, user.computer ? JSON.stringify({ computer: user.computer }) : null),
      stmt(db, `UPDATE applydesk_queue SET state = 'closed', decided_by = ?3, decided_at = ?2, state_at = ?2, updated_at = ?2 WHERE match_id IN (SELECT value FROM json_each(?1)) AND state = 'ready-to-decide'
        AND EXISTS (SELECT 1 FROM matches m WHERE m.id = applydesk_queue.match_id AND ${mine})`, JSON.stringify(good), at, user.email),
    ]);
    const done = new Set((saved.results || []).map((row) => row.id));
    const missed = good.filter((id) => !done.has(id));
    if (missed.length) {
      const today = await read(missed);
      for (const id of missed) whyNot.set(id, refusal(today.get(id)) ?? 'This role changed a moment ago. Try again.');
    }
  }
  return json({ declined: ids.filter((id) => !whyNot.get(id)), refused: ids.filter((id) => whyNot.get(id)).map((id) => ({ matchId: id, why: whyNot.get(id) })) });
}

// ---------- Apply queue: list, take / release, state moves (spec: "The process, step by step") ----------
const QUEUE_STATES = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply', 'closed'];
const QUEUE_LABELS = { 'ready-to-decide': 'Ready to decide', 'ready-to-apply': 'Ready to apply', 'needs-person': 'Needs a person', 'waiting-customer': 'Waiting on customer', applied: 'Applied', reply: 'Reply', closed: 'Closed' };
// Forward only, except Waiting on customer, which returns to Needs a person when the customer answers. Ready to decide is left through
// the decide route; only a role nobody can approve any more is closed from there (moveRefusal).
const QUEUE_MOVES = { 'ready-to-apply': ['needs-person', 'applied', 'closed'], 'needs-person': ['waiting-customer', 'applied', 'closed'],
  'waiting-customer': ['needs-person', 'closed'], applied: ['reply', 'closed'], reply: ['closed'], 'ready-to-decide': [], closed: [] };
const QUEUE_OPEN = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer']; // still to do: nothing sent yet
const QUEUE_REASONS = ['captcha', 'sign-in', 'account', 'code', 'unreadable'];
// Reasons a customer is never asked about, and what the team member who tries reads (applydeskMove, applydeskReminders).
const NEVER_ASK_CUSTOMER = {
  code: 'We never ask a customer for a log-in code. Read it from their job email, or close this role.',
  captcha: 'A customer cannot solve a CAPTCHA for us. Open the portal and do it by hand, or close this role.',
};
const TAKE_MS = 2 * 3600000;
const takeCutoff = () => new Date(Date.now() - TAKE_MS).toISOString();
const OPEN_MS = 24 * 3600000;
const openCutoff = () => new Date(Date.now() - OPEN_MS).toISOString();
const BLOCK_NOT_CHECKED = 'Check the posting is still open first.';
const PROOF_NEEDED = 'Add the confirmation number or tick that you saw the confirmation screen.';
const applydeskOpenKey = (matchId) => 'applydesk-open:' + matchId;
const applydeskProofKey = (matchId) => 'applydesk-proof:' + matchId;

// True while this staff member holds a live take on any queue item of the customer (later tasks use it to allow work on that customer).
async function applydeskTaker(db, staffEmail, candidateId) {
  return Boolean(await stmt(db, 'SELECT 1 AS yes FROM applydesk_queue WHERE candidate_id = ? AND taken_by = ? AND taken_at > ? LIMIT 1', candidateId, staffEmail, takeCutoff()).first());
}

// A role that nobody decided and that the job filter of its customer leaves out. It is kept, it stands behind the others, and it goes nowhere by itself. Too old (gh.job_days): it came on the list, and its CV was
// written, before the days that count. Without a CV: its fit is under the lowest one. And by the words of its title, unless a person once asked for its CV. What waits for an order is never left out.
// Only the age counts for a role whose page no program can read, and for an approved one that is stuck: without a CV, or with one that is too low to go out (cvTooLow). An approved one with a good CV goes on.
// q: the row of the queue, day: SQL of today.
const roleOrdered = (states) => `EXISTS (SELECT 1 FROM engine_orders n WHERE n.candidate_id = q.candidate_id AND n.kind IN ('cv', 'edit') AND n.match_id = q.match_id${states})`;
const roleOut = (day) => `(q.state IN ('ready-to-decide', 'ready-to-apply') AND NOT ${roleOrdered(" AND n.state IN ('waiting', 'taken')")} AND EXISTS (SELECT 1 FROM matches o LEFT JOIN application_cv_versions ov ON ov.id = o.review_cv_id WHERE o.id = q.match_id
  AND (q.state = 'ready-to-decide' OR ov.id IS NULL OR ${cvTooLow('ov')})
  AND (max(o.created_at, COALESCE(ov.created_at, '')) < date(${day}, '-' || ${engineJobDays('q.candidate_id')} || ' days')
    OR (q.state = 'ready-to-decide' AND q.reason IS NULL AND (${engineTitleOut('o.role', 'q.candidate_id')} OR (o.review_cv_id IS NULL AND CASE WHEN json_valid(o.fit_json) THEN o.fit_json ->> 'score' END < ${engineMinFit('q.candidate_id')})) AND NOT ${roleOrdered('')}))))`;
// The order somebody of the team gave the roles of a customer by hand goes before every other one. a: the alias of the row that has the place.
const ownOrder = (a) => `${a}.own_order IS NULL, ${a}.own_order`;
const QUEUE_SHOWN = 'NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id)'; // nobody works for a customer who is being deleted
// The row of a role. fitScore: how well it fits the customer's wishes (the run's own number); atsScore: the score of the CV under review, with the
// scorer it comes from. own: its own person, lead: the lead of its customer, dueOn: the day it should be finished; who does it today is worked
// out from these (person, workNamed in team-work.mjs). Both scores are null when nobody gave one. atsGoal: the goal this CV was measured against, when the tool said it (queueShown).
// fills: a computer of the team begins its form by itself, now or once it is approved: 'on' when one is there, 'off' when none is on (WINDOW_FILLS in window-link.mjs).
const QUEUE_ITEM = () => `SELECT q.match_id AS matchId, q.candidate_id AS candidateId, COALESCE(${CUSTOMER_NAME}, c.email) AS customer, m.company, m.role, q.state, q.reason, q.route, m.url AS jobUrl, q.note,
    m.review_cv_id AS cvId, CASE WHEN json_valid(m.fit_json) THEN m.fit_json ->> 'score' END AS fitScore, v.ats_score AS atsScore, v.facts_wrong AS factsWrong, ${cvAtsKind('v')} AS atsKind, CASE WHEN json_valid(v.ats_detail_json) THEN v.ats_detail_json ->> 'goal' END AS atsGoal, q.state_at AS stateAt, CASE WHEN q.taken_at > ?1 THEN q.taken_by END AS takenBy, q.assignee_email AS own, c.lead_email AS lead, q.due_on AS dueOn, o.updated_at AS openCheckedAt, o.value AS openCheckedBy,
    CASE WHEN EXISTS (SELECT 1 FROM automation_state sa WHERE sa.key = 'applydesk-self-applied:' || q.match_id) THEN 'customer' END AS appliedBy,
    CASE WHEN q.state IN ('needs-person', 'waiting-customer') THEN (SELECT COUNT(*) FROM form_questions fq WHERE fq.match_id = q.match_id AND fq.answered_at IS NULL) END AS questions,
    CASE WHEN q.state = 'ready-to-apply' AND ${formAiOpen('q.match_id', 'q.candidate_id')} THEN 1 END AS answering,
    ${WINDOW_FILLS('?1')} AS fills,
    CASE WHEN m.withdrawn_at IS NOT NULL THEN 'customer' WHEN m.decision = 'declined' THEN 'team' WHEN m.closed_at IS NOT NULL THEN 'employer' END AS stoppedBy
  FROM applydesk_queue q JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id ${CUSTOMER_NAME_JOINS}
  LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id
  LEFT JOIN automation_state o ON o.key = 'applydesk-open:' || q.match_id
  WHERE ${QUEUE_SHOWN}`;

// seen: the time a look at the advert counts from, worked out once for a whole list.
// The row itself is filled in, never copied: copying 1,600 rows field by field took longer than all the rest. A field set to undefined is not sent.
function queueItem(item, seen = openCutoff()) {
  const { state, jobUrl, stateAt } = item;
  if (applydeskIsBoard(item.route, jobUrl)) item.route = 'job-board';
  if (!item.fills || item.route === 'job-board') item.fills = undefined;
  // The posting, while the role is still to do: a person looks at it before anything is decided or sent.
  item.jobUrl = jobUrl && QUEUE_OPEN.includes(state) ? jobUrl : undefined;
  // appliedBy: 'customer' only on a role the person applied to on their own (agents.mjs, QA G14).
  item.appliedBy ||= undefined;
  item.dropped = state === 'closed' && /^Dropped: duplicate\./.test(item.note || '') ? 'duplicate' : null;
  item.postingOpen = Boolean(item.openCheckedAt && item.openCheckedAt > seen);
  item.waitedHours = Math.max(0, Math.round((Date.now() - Date.parse(stateAt)) / 360000) / 10);
  item.stateAt = undefined;
  return item;
}

// When Scrape Studio saw the adverts of these roles closed (docs/SCRAPE-STUDIO.md): match id -> time. Only 'closed' counts; 'dropped' is
// about its own list. Somebody who saw the posting open after that knows better. The row says so and a person looks: nothing closes by
// itself. Adverts are found by their address as it is compared (agentUrlKey, unique in job_finds), all in one call.
async function queueAdvertsClosed(list, items) {
  const links = new Map(items.filter((item) => item.jobUrl).map((item) => [item.matchId, agentUrlKey(item.jobUrl)]));
  if (!links.size) return new Map();
  const closed = new Map((await list(`SELECT f.link, f.closed_at AS closedAt FROM json_each(?1) asked CROSS JOIN job_finds f ON f.link = asked.value
    WHERE f.status = 'closed'`, JSON.stringify([...new Set(links.values())]))).map((row) => [row.link, row.closedAt]));
  return new Map(items.map((item) => [item.matchId, closed.get(links.get(item.matchId))]).filter(([, at], i) => at && !(items[i].openCheckedAt >= at)));
}

// Why a role has no CV yet, as the last run that looked at it said (engine_runs.waits_json): form or login (no program can read the page of its advert), cv (no version
// passed our checks) or fact (the confirmed facts are too thin). What was said before somebody confirmed other facts, or pasted the advert, is over. asked: a person asked for
// this CV, and a computer of the team has it before it. Answer: Map matchId -> { kind, text }.
const QUEUE_LEFT_DAYS = 30;
async function queueLeft(list, roles) {
  if (!roles.length) return new Map();
  const people = JSON.stringify([...new Set(roles.map((role) => role.candidateId))]), at = now(), here = new Set(roles.map((role) => role.matchId));
  const [said, asked] = await Promise.all([
    list(`SELECT w.value ->> 'matchId' AS id, w.value ->> 'kind' AS kind, w.value ->> 'text' AS text, MAX(e.started_at) AS at
      FROM json_each(?1) who CROSS JOIN engine_runs e ON e.candidate_id = who.value AND e.started_at > ?2 JOIN json_each(e.waits_json) w
      LEFT JOIN customer_facts f ON f.candidate_id = e.candidate_id LEFT JOIN role_adverts d ON d.match_id = w.value ->> 'matchId' AND ${ADVERT_PASTED()}
      WHERE e.state <> 'working' AND e.waits_json LIKE '%matchId%' AND w.value ->> 'kind' IN ('form', 'login', 'cv', 'fact') AND COALESCE(d.read_at, '') < e.started_at
        AND (w.value ->> 'kind' IN ('form', 'login') OR COALESCE(f.confirmed_at, '') < e.started_at) GROUP BY 1`, people, engineLater(at, -QUEUE_LEFT_DAYS * 1440)),
    list(`SELECT o.match_id AS id FROM engine_orders o WHERE o.candidate_id IN (SELECT value FROM json_each(?1)) AND o.kind = 'cv' AND o.state IN ('waiting', 'taken') AND o.expires_at > ?2`, people, at)]);
  return new Map([...said.map(({ id, kind, text }) => [id, { kind, text }]), ...asked.map(({ id }) => [id, { kind: 'asked', text: '' }])].filter(([id]) => here.has(id)));
}

// blocked: why the team cannot act on the item now (the same text a 409 would carry), or null; the page hides the buttons.
// others: customers whose answer the caller needs as well, so all are asked about in one call. eligible holds every answer.
// atsLimits: the goal and the lowest score an ATS Hound score is judged by here, the same as in the panel of the CV (cvPanel, cv-panel.mjs).
async function queueShown(db, items, others = []) {
  const { list } = readTogether(db), scored = items.filter((item) => item.atsKind === 'ats-hound').map((item) => item.candidateId);
  const noCv = items.filter((item) => item.state === 'ready-to-decide' && !item.cvId);
  const [eligible, adverts, limits, full, days, left, facts] = await Promise.all([applydeskEligibleFor(db, [...items.map((item) => item.candidateId), ...others]), queueAdvertsClosed(list, items), scored.length ? cvLimitsFor(list, scored) : null,
    employerFull(list, noCv),
    roleDays(list, items.filter((item) => ['applied', 'reply'].includes(item.state)).map((item) => item.matchId)), queueLeft(list, noCv),
    noCv.length ? list('SELECT candidate_id AS id FROM customer_facts WHERE candidate_id IN (SELECT value FROM json_each(?1)) AND draft_text IS NOT NULL AND confirmed_text IS NULL', JSON.stringify([...new Set(noCv.map((item) => item.candidateId))])) : []]);
  const unread = new Set(facts.map((row) => row.id));
  // A role still open in the queue although it was stopped (rows from before QA 23 Dec 2026) says so; its holder or an owner can close it.
  for (const item of items) {
    const own = item.atsKind === 'ats-hound' && limits.get(item.candidateId);
    item.advertClosedAt = adverts.get(item.matchId) ?? null;
    Object.assign(item, days.get(item.matchId));
    // Why its CV is not written yet: too many open at this employer, nobody has confirmed the facts, or what the last run said about it.
    item.left = left.get(item.matchId);
    item.employerFull = full.get(item.matchId);
    item.factsWait = (item.state === 'ready-to-decide' && !item.cvId && unread.has(item.candidateId)) || undefined;
    item.atsLimits = own ? { goal: item.atsGoal ?? own.goal, lowest: own.lowest } : null;
    item.blocked = (QUEUE_OPEN.includes(item.state) && APPLYDESK_STOPPED[item.stoppedBy]) || (eligible.get(item.candidateId)?.reason ?? null);
    item.stoppedBy = item.atsGoal = undefined;
  }
  return { eligible, items };
}

// The queue as the page reads it: the first rows of every state in one call, or the next ones of one state. With 2,000 roles waiting nobody
// reads them all, so the filter, the order and the search are done here. Work to do comes with the longest waiting first or as it is asked for,
// finished roles always with the newest first (QA 23 and 24 Dec 2026). Customers nobody may work for now stand last in every order, and with the longest waiting
// first a role that has its CV stands before one that has none, because nothing is approved without it (Akshay, 29 Dec 2026).
// The two scorers of a CV are never compared: ATS Hound first, then the share
// of the advert's words. Finished roles only ever become more, so they are never all read (an index holds them in order) and they are counted up to
// QUEUE_COUNTED: 1001 means more than 1,000. The roles still to do, and a search, are read whole.
const QUEUE_ROWS = 200; // the most rows of a state in one answer, and what comes when the caller does not say
const QUEUE_COUNTED = 1000;
const QUEUE_SORTS = { wait: '', fit: 'fitScore IS NULL, fitScore DESC,', cv: "atsScore IS NULL, atsKind <> 'ats-hound', atsScore DESC," };
const QUEUE_PAUSED = `q.candidate_id IN (SELECT candidate_id FROM applydesk_autopilot WHERE running <> 1 AND started_at IS NOT NULL UNION ALL SELECT candidate_id FROM application_permissions WHERE mode <> 'active')`;
const queueOrder = (state, sort) => (!QUEUE_OPEN.includes(state) ? 'q.state_at DESC' : QUEUE_PAUSED + ', ' + (sort === 'wait' ? (state === 'ready-to-decide' ? 'm.review_cv_id IS NULL, ' : '') + ownOrder('q') + ',' : QUEUE_SORTS[sort]) + ' q.state_at');
const QUEUE_READ_ORDER = ['needs-person', ...QUEUE_STATES.filter((state) => state !== 'needs-person')]; // a person needed: before all the rest

// The roles still to do, for each customer and state: how many there are (n), and how many of them wait for a person while nobody holds them and
// nothing stops them (hands). A customer who cannot be worked for now counts for nothing in hands, as needsHands in dist/staff-apply-queue-rules.js has it.
// within: only these roles, as a condition that begins with AND (applyScope, apply-level.mjs).
const queueTodo = (within = '') => `SELECT q.candidate_id AS id, q.state, COUNT(*) AS n, SUM(q.state <> 'waiting-customer' AND (q.taken_by IS NULL OR q.taken_at <= ?1)
    AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.decision <> 'declined') AS hands
  FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer') AND ${QUEUE_SHOWN}${within} GROUP BY q.candidate_id, q.state`;
const waitingFor = (todo) => todo.filter((row) => row.hands).map((row) => row.id);
const handsOf = (todo, eligible) => todo.reduce((sum, row) => sum + (row.hands && eligible.get(row.id)?.ok ? row.hands : 0), 0);
const queueWithin = (scope, place) => (scope ? ' AND ' + scope[0].replaceAll('??', '?' + place) : '');
const queueScope = (scope) => (scope ? [scope[1]] : []);
async function applydeskQueueHands(db, scope = null) {
  const todo = await all(stmt(db, queueTodo(queueWithin(scope, 2)), takeCutoff(), ...queueScope(scope)));
  return handsOf(todo, await applydeskEligibleFor(db, waitingFor(todo)));
}

// whose: only the roles of one person, or those nobody has (workWhose, team-work.mjs). scope: only the roles this reader may work on, in every number
// and name of the answer (applyScope, apply-level.mjs).
async function applydeskQueueList(db, asked, whose = null, scope = null) {
  const wish = (name) => asked.get(name) || null;
  const number = (name, usual, least, most) => {
    const value = Number(wish(name) ?? usual);
    return Number.isInteger(value) && value >= least && value <= most ? value : fail(422, 'Choose ' + name + ' from ' + least + ' to ' + most + '.');
  };
  const [state, customer, sort] = [wish('state'), wish('customer'), wish('sort') ?? 'wait'];
  if (state !== null && !QUEUE_STATES.includes(state)) fail(422, 'Choose a queue state: ' + QUEUE_STATES.join(', ') + '.');
  if (!Object.hasOwn(QUEUE_SORTS, sort)) fail(422, 'Choose an order: ' + Object.keys(QUEUE_SORTS).join(', ') + '.');
  const limit = number('limit', QUEUE_ROWS, 1, QUEUE_ROWS);
  const from = number('from', 0, 0, 1000000);
  // The search is its own question: its condition cannot stand inside another one (searchIn in common.mjs).
  const search = searchWays((wish('search') || '').trim().slice(0, 120));
  const found = search && JSON.stringify((await all(stmt(db, `SELECT q.match_id AS id FROM applydesk_queue q JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE ${QUEUE_SHOWN} AND ${searchIn(`concat_ws(' ', COALESCE(${CUSTOMER_NAME}, c.email), m.company, m.role, CASE WHEN q.taken_at > ?2 THEN q.taken_by END)`, '?1')}`, search, takeCutoff()))).map((row) => row.id));
  // old=0: without the roles that the job filter leaves out. old=1: only those.
  const old = wish('old');
  if (old !== null && !['0', '1'].includes(old)) fail(422, 'Send old as 0 or 1.');
  const narrow = [old && [(old === '1' ? '' : 'NOT ') + roleOut('??'), todayInDublin()], customer && ['q.candidate_id = ??', customer], found && ['q.match_id IN (SELECT value FROM json_each(??))', found], whose, scope].filter(Boolean);
  const only = (first) => narrow.map(([text], i) => ' AND ' + text.replaceAll('??', '?' + (first + i))).join('');
  const values = narrow.map(([, value]) => value);

  const { list } = readTogether(db);
  const [todo, asks, counted, customers, ...rows] = await Promise.all([
    list(queueTodo(queueWithin(scope, 2)), takeCutoff(), ...queueScope(scope)),
    state ? null : list(`SELECT 1 AS n FROM form_questions f JOIN applydesk_queue q ON q.match_id = f.match_id WHERE ${FORM_QUESTION_OPEN} AND ${QUEUE_SHOWN}${queueWithin(scope, 1)} LIMIT 1`, ...queueScope(scope)),
    values.length ? list(`SELECT q.state, COUNT(*) AS n FROM applydesk_queue q WHERE ${QUEUE_SHOWN}${only(1)} GROUP BY q.state`, ...values)
      : Promise.all(QUEUE_STATES.filter((name) => !QUEUE_OPEN.includes(name)).map(async (name) => ({ state: name,
        n: (await list(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM applydesk_queue q WHERE q.state = ?1 AND ${QUEUE_SHOWN} LIMIT ?2)`, name, QUEUE_COUNTED + 1))[0].n }))),
    state ? null : list(`SELECT c.id, COALESCE(${CUSTOMER_NAME}, c.email) AS name FROM candidates c ${CUSTOMER_NAME_JOINS}
      WHERE EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.candidate_id = c.id${queueWithin(scope, 1)}) AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id)`, ...queueScope(scope)),
    ...(state ? [state] : QUEUE_READ_ORDER).map((name) => list(`${QUEUE_ITEM()} AND q.state = ?2${only(5)}
      ORDER BY ${queueOrder(name, sort)}, q.match_id LIMIT ?3 OFFSET ?4`, takeCutoff(), name, limit, from, ...values)),
  ]);
  const counts = Object.fromEntries(QUEUE_STATES.map((name) => [name, 0])), open = new Map(), seen = openCutoff();
  for (const row of values.length ? counted : [...todo, ...counted]) counts[row.state] += row.n;
  for (const row of todo) open.set(row.id, (open.get(row.id) || 0) + row.n);
  const { items, eligible } = await queueShown(db, rows.flat().map((row) => queueItem(row, seen)), waitingFor(todo));
  // questions: some form asks for answers (server/form-questions.mjs), so the page reads them too.
  return { items, counts, hands: handsOf(todo, eligible), ...(asks?.length ? { questions: true } : {}), ...(customers ? { customers: customers.map((one) => ({ ...one, open: open.get(one.id) || 0 })).sort((a, b) => a.name.localeCompare(b.name, 'en')) } : {}) };
}

async function applydeskQueueOne(db, matchId) {
  const row = await stmt(db, QUEUE_ITEM() + ' AND q.match_id = ?2', takeCutoff(), matchId).first();
  return row ? (await queueShown(db, [queueItem(row)])).items[0] : null;
}

const holds = (row) => Boolean(row.taken_by && row.taken_at > takeCutoff());
const exempt = (user) => Boolean(user.isOwner || user.isAgent);

// A queue row for a customer who is not being deleted (the list hides those too); null otherwise, so take, release and move answer 404.
// The row's route is job-board when the role's own link is on LinkedIn or Indeed, whatever an older row or a client stored (applydeskIsBoard).
// stopped: 1 when the customer stopped the role, the team declined it or its job closed, whatever state its row is still in.
async function queueRowLive(db, matchId) {
  const row = await stmt(db, `SELECT q.*, m.url AS job_url, (m.decision = 'declined' OR m.closed_at IS NOT NULL) AS stopped FROM applydesk_queue q LEFT JOIN matches m ON m.id = q.match_id WHERE q.match_id = ? AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id)`, matchId).first();
  if (!row) return null;
  const { job_url: jobUrl, ...rest } = row;
  return applydeskIsBoard(rest.route, jobUrl) ? { ...rest, route: 'job-board' } : rest;
}
// A role is worked on (taken, started in the cloud) only while its job is open, nobody stopped it and it has no application,
// whatever its queue row says (audit 17 Dec 2026: rows left on Ready to apply after an application could be applied to a second
// time; QA 23 Dec 2026: so could a role the customer had stopped). A role still waiting for the decision may be taken.
const APPLYDESK_STOPPED = { customer: 'The customer stopped this application.', team: 'The team declined this role.', employer: 'This job was closed.' };
const APPLYDESK_JOB_OPEN = `EXISTS (SELECT 1 FROM matches m WHERE m.id = applydesk_queue.match_id AND m.closed_at IS NULL AND m.decision <> 'declined')
  AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = applydesk_queue.match_id)`;
async function applydeskRequireJobOpen(db, matchId) {
  const job = await stmt(db, `SELECT m.closed_at AS closedAt, m.decision, m.withdrawn_at AS withdrawnAt, EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AS applied
    FROM matches m WHERE m.id = ?`, matchId).first();
  if (job?.applied) fail(409, 'This role already has an application recorded.');
  if (job?.closedAt) fail(409, APPLYDESK_STOPPED.employer);
  if (job?.withdrawnAt) fail(409, APPLYDESK_STOPPED.customer);
  if (job?.decision === 'declined') fail(409, APPLYDESK_STOPPED.team);
}
// "minimum is of while applying job is 85+" (Deepak, 30 December 2026). Only ATS Hound's score says that; a CV without it, such as one a person uploaded, is for a person to judge. One that says something
// else about the jobs than the confirmed facts goes to nobody either, whatever it scores (cvFactsMark, cv-papers.mjs).
const cvTooLow = (v) => `(${v}.facts_wrong IS NOT NULL OR (COALESCE(${cvAtsKind(v)}, '') = 'ats-hound' AND NOT ${atsEnough(v)}))`;
async function applydeskRequireScore(db, matchId) {
  const cv = await stmt(db, `SELECT v.ats_score AS score, v.facts_wrong AS wrong, ${atsFloor('v.candidate_id')} AS floor FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE m.id = ? AND ${cvTooLow('v')}`, matchId).first();
  if (cv?.wrong) fail(409, cv.wrong + ' Ask for a new CV first.');
  if (cv) fail(409, 'This CV scores ' + cv.score + ' on ATS Hound. Nothing goes to an employer under ' + cv.floor + '. Ask for a better CV first.');
}
// The "needs a person" task is done once its role has left that state, however it left: goes into the same batch, after the queue
// row's own statement. The role coming back later gets a new task with the new reason (applydeskNotifyNeedsPerson).
const applydeskTaskDone = (db, matchId, at) => stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1
  WHERE status <> 'done' AND id = (SELECT task_id FROM applydesk_queue WHERE match_id = ?2 AND state <> 'needs-person')`, at, matchId);
const NOT_DELETING = 'NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = applydesk_queue.candidate_id)';

// looks: whoever takes it opens the employer's page at once and sees whether the posting is open (windowOpen).
async function applydeskTake(db, user, matchId, looks = false) {
  const found = await queueRowLive(db, matchId);
  if (!found) fail(404, 'This role is not in the Apply queue.');
  if (QUEUE_OPEN.includes(found.state)) await applydeskRequireJobOpen(db, matchId);
  await applydeskRequireEligible(db, user, found.candidate_id);
  // The posting must have been seen open in the last 24 hours (by the last run or by a person); a holder taking again is not asked,
  // and nor is anyone for a role already applied: its posting is often gone by then, and an admin still has to follow it up or close it.
  if (!looks && !user.isAgent && !(found.taken_by === user.email && holds(found)) && QUEUE_OPEN.includes(found.state) && !(await applydeskPostingChecked(db, matchId))) fail(409, BLOCK_NOT_CHECKED);
  const at = now();
  const [taken] = await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET taken_by = ?1, taken_at = ?2 WHERE match_id = ?3 AND state <> 'closed' AND ${NOT_DELETING} AND (taken_by IS NULL OR taken_by = ?1 OR taken_at <= ?4)
      AND (state IN ('applied', 'reply') OR (${APPLYDESK_JOB_OPEN})) RETURNING match_id`, user.email, at, matchId, takeCutoff()),
    auditStaff(db, user, 'ApplyJet took a role', found.candidate_id, at, true, { role: matchId }),
  ]);
  if (!taken.results?.length) {
    const row = await queueRowLive(db, matchId);
    if (!row) fail(404, 'This role is not in the Apply queue.');
    if (row.state === 'closed') fail(409, 'This role is closed.');
    fail(409, row.taken_by + ' is working on this role.');
  }
  return applydeskQueueOne(db, matchId);
}

async function applydeskRelease(db, user, matchId) {
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (holds(row) && row.taken_by !== user.email && !exempt(user)) fail(409, row.taken_by + ' is working on this role.');
  const at = now();
  await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL, updated_at = ?1 WHERE match_id = ?2 AND taken_by IS NOT NULL AND ${NOT_DELETING}`, at, matchId),
    auditStaff(db, user, 'ApplyJet released a role', row.candidate_id, at, true, { role: matchId }),
  ]);
  return applydeskQueueOne(db, matchId);
}

// Why a move cannot happen for the queue row as it is now: throws the plain 404 / 409. blocked: its customer cannot be applied for now.
function moveRefusal(row, to, user, blocked = false) {
  if (!row) fail(404, 'This role is not in the Apply queue.');
  // Nobody can approve this role any more (its customer is blocked, or it was stopped already), so it may be closed from Ready to decide.
  const over = to === 'closed' && row.state === 'ready-to-decide' && (blocked || row.stopped);
  if (!over && !QUEUE_MOVES[row.state].includes(to)) fail(409, 'This role cannot move from ' + QUEUE_LABELS[row.state] + ' to ' + QUEUE_LABELS[to] + '.');
  if (!exempt(user) && !(row.taken_by === user.email && holds(row))) {
    fail(409, holds(row) ? row.taken_by + ' is working on this role.' : 'Take this role before moving it.');
  }
}

// The one way a role changes state (the routes and the later agent and reminder tasks all use it). extra: { reason, note }.
// Moves are audited as 'ApplyJet moved a role to <state>' in the same batch. Once saved, entering needs-person makes the
// owner's task and email, and extra.askCustomer (to waiting-customer) emails the customer; neither can undo the move.
async function applydeskMove(db, env, user, matchId, to, extra = {}) {
  if (!QUEUE_STATES.includes(to) || to === 'ready-to-decide' || to === 'ready-to-apply') fail(422, 'Choose needs-person, waiting-customer, applied, reply or closed.');
  const reason = extra.reason ?? null;
  if (to === 'needs-person' && !QUEUE_REASONS.includes(reason)) fail(422, 'Say why a person is needed: ' + QUEUE_REASONS.join(', ') + '.');
  if (extra.note != null && (typeof extra.note !== 'string' || extra.note.length > 500)) fail(422, 'Keep the note to 500 characters.');
  const note = typeof extra.note === 'string' && extra.note.trim() ? extra.note.trim() : null;
  if (extra.customerNote != null && (typeof extra.customerNote !== 'string' || extra.customerNote.length > 500)) fail(422, 'Keep the note for the customer to 500 characters.');
  if (typeof extra.customerNote === 'string' && applydeskLooksLikeCode(extra.customerNote)) fail(422, 'Do not put a log-in code in the note for the customer: codes are never sent in emails.');
  if (extra.askCustomer && to !== 'waiting-customer') fail(422, 'Ask the customer only when moving a role to waiting on customer.');
  const row = await queueRowLive(db, matchId);
  // The eligibility gate comes first so the person sees the real reason. One exception: whoever holds the live take may still record
  // Applied (the submission may already have happened), and that write is audited as recorded after the block.
  // The holder and an owner may also close a blocked customer's role (mayClearBlocked); that is audited with the reason.
  let afterBlock = null;
  let closedBlocked = null;
  if (row && !user.isAgent) {
    const gate = await applydeskEligible(db, row.candidate_id);
    if (!gate.ok) {
      if (to === 'applied' && row.taken_by === user.email && holds(row)) afterBlock = gate.reason;
      else if (to === 'closed' && mayClearBlocked(user, row, gate.reason)) closedBlocked = gate.reason;
      else fail(409, gate.reason);
    }
  }
  moveRefusal(row, to, user, Boolean(closedBlocked));
  // No step forward for a role that is over, from a page that was open before it was stopped: it would make a task for the team, or
  // email the customer about an application they stopped (QA 23 Dec 2026).
  if (row.stopped && (to === 'needs-person' || to === 'waiting-customer')) await applydeskRequireJobOpen(db, matchId);
  if (to === 'waiting-customer' && Object.hasOwn(NEVER_ASK_CUSTOMER, row.reason ?? '')) fail(409, NEVER_ASK_CUSTOMER[row.reason]);
  // Applied needs proof from a person: a confirmation number, or the confirmation screen ticked (the mail tick then looks for the portal's email).
  const proof = to === 'applied' && !user.isAgent ? applydeskProofOf(extra) : null;
  const at = now();
  const free = exempt(user) ? 1 : 0;
  const cutoff = takeCutoff();
  const label = 'ApplyJet moved a role to ' + QUEUE_LABELS[to];
  if (to === 'applied') {
    // The application goes through the staff application record path, which inserts it only while the queue row is still as
    // read (same state, same take); the queue move and its audit run in that same batch.
    const match = await stmt(db, 'SELECT review_cv_id AS reviewCvId FROM matches WHERE id = ?', matchId).first();
    if (!match?.reviewCvId) fail(409, 'This role has no tailored CV, so no application can be recorded.');
    const recordNote = proof ? [proof.text, note].filter(Boolean).join('. ').slice(0, 1000) : note ?? '';
    await recordApplication(agentInternal({ matchId, cvVersionId: match.reviewCvId, notes: recordNote }), db, user, {
      guard: ['EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = m.id AND q.state = ? AND (? = 1 OR (q.taken_by = ? AND q.taken_at > ?)))', row.state, free, user.email, cutoff],
      after: (timestamp) => [stmt(db, `UPDATE applydesk_queue SET state = 'applied', note = COALESCE(?1, note), taken_by = NULL, taken_at = NULL, state_at = ?2, updated_at = ?2
        WHERE match_id = ?3 AND state = ?4 AND EXISTS (SELECT 1 FROM applications WHERE match_id = ?3 AND created_at = ?2)`, note, timestamp, matchId, row.state),
        auditStaff(db, user, label, row.candidate_id, timestamp, true, { role: matchId }),
        ...(proof ? [stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM applications WHERE match_id = ?4 AND created_at = ?3)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, applydeskProofKey(matchId), proof.kind, timestamp, matchId)] : []),
        ...(afterBlock ? [auditStaff(db, user, 'ApplyJet recorded an application after the block: ' + afterBlock, row.candidate_id, timestamp, true, { role: matchId })] : [])],
    });
  } else {
    const [moved] = await batch(db, [
      stmt(db, `UPDATE applydesk_queue SET state = ?1, reason = CASE WHEN ?1 = 'needs-person' THEN ?2 ELSE reason END, note = COALESCE(?3, note),
        taken_by = CASE WHEN ?1 = 'closed' THEN NULL ELSE taken_by END, taken_at = CASE WHEN ?1 = 'closed' THEN NULL ELSE taken_at END,
        state_at = ?4, updated_at = ?4 WHERE match_id = ?5 AND state = ?6 AND (?7 = 1 OR (taken_by = ?8 AND taken_at > ?9)) AND ${NOT_DELETING} RETURNING match_id`,
        to, reason, note, at, matchId, row.state, free, user.email, cutoff),
      auditStaff(db, user, label, row.candidate_id, at, true, { role: matchId, ...(reason ? { reason } : {}) }),
      ...(closedBlocked ? [auditStaff(db, user, 'ApplyJet closed a role after the block: ' + closedBlocked, row.candidate_id, at, true, { role: matchId })] : []),
      // Closed by the team before anything was sent: the role is declined too, so the customer's list says so and no application can be
      // recorded for it. closed_at stays empty (that means the employer closed the job) and so does withdrawn_at (the customer stopped it).
      ...(to === 'closed' ? [stmt(db, `UPDATE matches SET decision = 'declined', decided_at = ?1 WHERE id = ?2 AND decision <> 'declined' AND closed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?2)
        AND EXISTS (SELECT 1 FROM applydesk_queue WHERE match_id = ?2 AND state = 'closed' AND state_at = ?1)`, at, matchId)] : []),
      applydeskTaskDone(db, matchId, at),
      ...(note ? [roleNoteKept(db, 'queue', 'm.id = ?5 AND q.state_at = ?4 AND q.note = ?2', note, user, at, matchId)] : []),
    ]);
    if (!moved.results?.length) {
      moveRefusal(await queueRowLive(db, matchId), to, user, Boolean(closedBlocked));
      fail(409, 'This role changed while you were moving it. Reload and try again.');
    }
  }
  const saved = await stmt(db, 'SELECT * FROM applydesk_queue WHERE match_id = ?', matchId).first();
  try {
    if (saved.state === 'needs-person') {
      await applydeskNotifyNeedsPerson(db, env, saved, true);
    } else if (saved.state === 'waiting-customer' && extra.askCustomer) await applydeskAskCustomer(db, env, saved, user, typeof extra.customerNote === 'string' && extra.customerNote.trim() ? extra.customerNote.trim() : null);
  } catch (error) {
    // The move is saved; a role still missing its task gets one from the next reminder pass.
    console.error('ApplyJet notification failed:', error?.name || 'Error');
  }
  return saved;
}

// ---------- Apply pack, proof and no duplicates (hardening G6, G8, G16) ----------
// The key says the posting was seen open: updated_at is when, value is who ('agent:<name>' for a run, else the team member).
async function applydeskPostingChecked(db, matchId) {
  const row = await stmt(db, 'SELECT updated_at FROM automation_state WHERE key = ?', applydeskOpenKey(matchId)).first();
  return Boolean(row && row.updated_at > openCutoff());
}

// Statements that record a run's "still open" roles, only the customer's own (agents.mjs, run summary).
function applydeskOpenStatements(db, candidateId, matchIds, by, at) {
  return matchIds.map((id) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT 'applydesk-open:' || m.id, ?3, ?4 FROM matches m WHERE m.id = ?1 AND m.candidate_id = ?2
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, id, candidateId, by, at));
}

async function applydeskStillOpen(db, user, matchId) {
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  await applydeskRequireEligible(db, user, row.candidate_id);
  if (!QUEUE_OPEN.includes(row.state)) fail(409, 'This role is already ' + QUEUE_LABELS[row.state] + '.');
  await applydeskRequireJobOpen(db, matchId);
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, applydeskOpenKey(matchId), user.email, at),
    auditStaff(db, user, 'ApplyJet checked a posting is still open', row.candidate_id, at, true, { role: matchId }),
  ]);
  return applydeskQueueOne(db, matchId);
}

// The person looked and the job is gone. The role closes as the employer's doing (closed_at), so the customer reads that the employer
// closed the job, not that the team said no, and the runs do not rank similar roles lower for it. It sends nothing, so it needs no take;
// a role somebody else works on is left to them.
async function applydeskJobGone(db, user, matchId) {
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (!QUEUE_OPEN.includes(row.state)) fail(409, 'This role is already ' + QUEUE_LABELS[row.state] + '.');
  if (holds(row) && row.taken_by !== user.email && !exempt(user)) fail(409, row.taken_by + ' is working on this role.');
  await applydeskRequireJobOpen(db, matchId);
  const gate = await applydeskEligible(db, row.candidate_id);
  if (!gate.ok && !mayClearBlocked(user, row, gate.reason)) fail(409, gate.reason);
  const at = now();
  const reason = ('The job was closed: ' + user.email + ' looked at the posting.').slice(0, 200);
  const [closed] = await batch(db, [
    stmt(db, `UPDATE matches SET closed_at = ?1, closed_reason = ?2 WHERE id = ?3 AND closed_at IS NULL AND decision <> 'declined'
      AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?3) RETURNING id`, at, reason, matchId),
    auditStaff(db, user, 'ApplyJet recorded that a job is closed', row.candidate_id, at, true, { role: matchId }),
    ...agentQueueFollows(db, matchId, 'closed', reason, at),
  ]);
  if (!closed.results?.length) fail(409, 'This role changed while you were closing it. Reload and try again.');
  return applydeskQueueOne(db, matchId);
}

// "Skip" on a card: the team does not want this job, and says no more than that. So nothing that looks like it counts for less later, which is what a reason does (fitDeclined). It is over for good: a role that nobody
// decided is declined, and an approved one is taken back before anything was sent. Not while a computer has its form open, and not while somebody else has it in hand.
async function applydeskSkip(db, user, matchId) {
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (!QUEUE_OPEN.includes(row.state)) fail(409, 'This role is already ' + QUEUE_LABELS[row.state] + '.');
  if (holds(row) && row.taken_by !== user.email && !exempt(user)) fail(409, row.taken_by + ' is working on this role.');
  const gate = await applydeskEligible(db, row.candidate_id);
  if (!gate.ok && !mayClearBlocked(user, row, gate.reason)) fail(409, gate.reason);
  const at = now(), open = "EXISTS (SELECT 1 FROM window_forms w WHERE w.match_id = ?2 AND w.practice = 0 AND w.state NOT IN ('sent', 'stop') AND w.seen_at > ?3)", since = windowBefore(at, WINDOW_ON_MS);
  const [skipped] = await batch(db, [
    stmt(db, `UPDATE matches SET decision = 'declined', decided_at = ?1 WHERE id = ?2 AND decision <> 'declined' AND closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?2) AND NOT ${open}
      AND EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = ?2 AND q.state = ?4 AND q.state_at = ?5 AND ${NOT_DELETING.replaceAll('applydesk_queue', 'q')}) RETURNING id`, at, matchId, since, row.state, row.state_at),
    auditStaff(db, user, 'ApplyJet skipped a role', row.candidate_id, at, true, { role: matchId }),
    stmt(db, `UPDATE applydesk_queue SET state = 'closed', note = 'Skipped by the team.', taken_by = NULL, taken_at = NULL, state_at = ?1, updated_at = ?1 WHERE match_id = ?2 AND state = ?3
      AND EXISTS (SELECT 1 FROM matches WHERE id = ?2 AND decision = 'declined' AND decided_at = ?1)`, at, matchId, row.state),
    applydeskTaskDone(db, matchId, at),
  ]);
  if (!skipped.results?.length) {
    if (await stmt(db, `SELECT 1 AS yes WHERE ${open.replace('?2', '?1').replace('?3', '?2')}`, matchId, since).first()) fail(409, 'Its form is open on a computer now. Stop it there first.');
    fail(409, 'This role changed while you were skipping it. Look at it again.');
  }
  return { id: matchId };
}

// Proof for Applied: a confirmation number (3 to 80 plain characters), or the confirmation screen ticked.
function applydeskProofOf(extra) {
  const number = typeof extra.confirmation === 'string' ? extra.confirmation.trim() : '';
  if (number) {
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._\/#-]{2,79}$/.test(number)) fail(422, PROOF_NEEDED);
    return { kind: 'number', text: 'Confirmation number: ' + number };
  }
  if (extra.screenSeen === true) return { kind: 'screen', text: 'Confirmation screen seen' };
  fail(422, PROOF_NEEDED);
}

// The checklist item that holds each portal answer, and the profile key it is read from.
const APPLYDESK_PACK_ANSWERS = { phone: 'phone', city: 'city', 'visa-type': 'visaType', 'visa-expiry': 'visaExpiry', sponsorship: 'sponsorship', roles: 'roles', locations: 'locations',
  'work-modes': 'workModes', seniority: 'seniority', 'minimum-pay': 'minimumPay', 'expected-pay': 'expectedPay', 'notice-period': 'noticePeriod', 'start-date': 'startDate',
  experience: 'experience', 'education-level': 'educationLevel', 'education-subject': 'educationSubject', 'education-school': 'educationSchool', 'education-year': 'educationYear',
  'current-title': 'currentTitle', 'current-employer': 'currentEmployer', languages: 'languages', linkedin: 'linkedin', portfolio: 'portfolio', relocate: 'relocate',
  'driving-licence': 'drivingLicence' };

const applydeskHostOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

// Everything the team member needs to apply for one role, and nothing secret: a password is never in the pack (the reveal stays in the vault).
// The holder's read renews the take so it cannot lapse in the middle of applying.
async function applydeskPack(db, user, matchId) {
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  await applydeskRequireEligible(db, user, row.candidate_id);
  const holder = row.taken_by === user.email && holds(row);
  if (!holder && !user.isOwner) fail(409, holds(row) ? row.taken_by + ' is working on this role.' : 'Take this role first.');
  if (QUEUE_OPEN.includes(row.state)) await applydeskRequireJobOpen(db, matchId);
  if (holder) {
    const renewed = await stmt(db, `UPDATE applydesk_queue SET taken_at = ?1 WHERE match_id = ?2 AND taken_by = ?3 AND taken_at > ?4 AND ${NOT_DELETING} RETURNING match_id`,
      now(), matchId, user.email, takeCutoff()).first();
    if (!renewed) fail(409, 'Take this role first.');
  }
  const [match, version, permission, accounts, checklist, person] = await Promise.all([
    stmt(db, 'SELECT company, role, url, location, review_cv_id AS cvId FROM matches WHERE id = ?', matchId).first(),
    stmt(db, `SELECT v.id, v.filename, v.ats_score AS atsScore, v.sha256, v.ats_missing_json AS missing, v.cover_letter_text AS coverLetter, ${LETTER_FILES}
      FROM application_cv_versions v JOIN matches m ON m.review_cv_id = v.id LEFT JOIN cv_papers papers ON papers.version_id = v.id WHERE m.id = ?`, matchId).first(),
    stmt(db, 'SELECT profile_json FROM application_permissions WHERE candidate_id = ?', row.candidate_id).first(),
    all(stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? ORDER BY host', row.candidate_id)),
    detailsChecklist(db, row.candidate_id),
    stmt(db, `SELECT ${applicationEmailSql('c')} AS email FROM candidates c WHERE c.id = ?`, row.candidate_id).first(),
  ]);
  let profile = {};
  try { profile = JSON.parse(permission?.profile_json || '{}') || {}; } catch { profile = {}; }
  const text = (value) => (Array.isArray(value) ? value.map((entry) => (entry && typeof entry === 'object' ? Object.values(entry).join(' ') : String(entry))).join(', ') : String(value));
  // The checklist's merged answers: a detail the customer gave in any dashboard form (QA G17), the saved application details first.
  const everywhere = checklist.answers || profile, land = landOfRole({ location: match.location }), known = formAnswersAt(everywhere, land), permit = applydeskFormBank(everywhere, land).permit;
  const answers = checklist.items.filter((item) => item.status === 'done' && APPLYDESK_PACK_ANSWERS[item.key] && String(known[APPLYDESK_PACK_ANSWERS[item.key]] ?? '') !== '')
    .map((item) => ({ key: item.key, label: detailsLabelIn(item, known.country), group: item.group, value: (item.key === 'visa-type' && permit) || text(known[APPLYDESK_PACK_ANSWERS[item.key]]) }));
  // The address on the CV: the one they made for applications, else the one of their account.
  if (person?.email) answers.unshift({ key: 'email', group: 'Contact', value: person.email, label: 'Email' });
  let claims = [];
  try { const parsed = JSON.parse(version?.missing || '[]'); claims = Array.isArray(parsed) ? parsed.filter((term) => typeof term === 'string') : []; } catch { claims = []; }
  const holderNow = (await stmt(db, 'SELECT taken_by, taken_at FROM applydesk_queue WHERE match_id = ?', matchId).first()) || row;
  return { matchId, company: match.company, role: match.role, jobUrl: match.url, route: row.route, state: row.state,
    cv: version ? { id: version.id, filename: version.filename, atsScore: version.atsScore, sha256: version.sha256 } : null,
    // The cover letter the cloud run wrote for this CV (agents.mjs agentCvCoverLetter), or null.
    coverLetter: version?.coverLetter ?? null, coverLetterFiles: letterFiles(version),
    answers, answersMissing: checklist.items.filter((item) => item.required && item.status !== 'done' && APPLYDESK_PACK_ANSWERS[item.key]).map((item) => item.label),
    // Terms the posting asks for that are not in the customer's confirmed facts: never claim them on the form.
    claims,
    // Only this customer's accounts, and only the one for this role's site (a Glassdoor role on glassdoor.ie gets the glassdoor.com account).
    accounts: accounts.filter((account) => applySiteFits(match, account.host)).map(vaultAccount),
    takenBy: holds(holderNow) ? holderNow.taken_by : null, takeExpiresAt: holds(holderNow) ? new Date(Date.parse(holderNow.taken_at) + TAKE_MS).toISOString() : null };
}

// ---------- No duplicates ----------
const APPLYDESK_DUPLICATE_DAYS = 90;
const APPLYDESK_COMPANY_NOISE = /\b(?:the|ltd|limited|plc|inc|incorporated|llc|llp|gmbh|corp|corporation|company|co|group|ireland|irl|dac|uc)\b/g;
const applydeskCompanyKey = (name) => String(name || '').toLowerCase().replace(/&/g, ' and ').replace(APPLYDESK_COMPANY_NOISE, ' ').replace(/[^a-z0-9]/g, '');
// "At one employer at most" (gh.at_employer): how many roles of a customer are open at the employer of each of these roles. Open is one that was
// applied for and is not over, or one whose CV waits for a decision or to be sent. Closed in the queue is over too: its application
// keeps the last status. An application without an answer holds its place for 90 days: most employers never say no. Counted fresh each time, so a role comes by itself when one closes. An employer without a name is never compared. Answer: match id -> "2 are open at this employer", only for a role that has to wait.
async function employerFull(list, roles) {
  const ids = [...new Set(roles.map((role) => role.candidateId))];
  if (!ids.length) return new Map();
  const since = new Date(Date.now() - APPLYDESK_DUPLICATE_DAYS * 86400000).toISOString().slice(0, 10);
  const [most, rows] = await Promise.all([engineSavedFor(list, ids, (shared, own) => engineMerge(shared, engineParse(own))['gh.at_employer']),
    list(`SELECT m.candidate_id AS candidateId, m.id, m.company FROM matches m LEFT JOIN applications a ON a.match_id = m.id LEFT JOIN applydesk_queue q ON q.match_id = m.id
      WHERE m.candidate_id IN (SELECT value FROM json_each(?1)) AND COALESCE(q.state, '') <> 'closed' AND CASE WHEN a.id IS NULL
        THEN m.review_cv_id IS NOT NULL AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.decision <> 'declined' ELSE a.status IN ('interview', 'offer') OR (a.status = 'submitted' AND COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) >= ?2) END`, JSON.stringify(ids), since)]);
  // The answer can hold 200 roles of 200 customers with thousands of open ones: each name is worked out once, and only the asked employers are kept.
  const keys = new Map(), key = (name) => { if (!keys.has(name)) keys.set(name, applydeskCompanyKey(name)); return keys.get(name); };
  const at = (row) => row.candidateId + ' ' + key(row.company), open = new Map(roles.map((role) => [at(role), []]));
  for (const row of rows) open.get(at(row))?.push(row.id);
  return new Map(roles.flatMap((role) => {
    const n = (key(role.company) ? open.get(at(role)) : []).filter((id) => id !== role.matchId).length;
    return n >= most.get(role.candidateId) ? [[role.matchId, n + (n === 1 ? ' is' : ' are') + ' open at this employer']] : [];
  }));
}
// A job title's comparison key: the same short forms as apply-desk fit.py (SDR is Sales Development Representative, Sr is Senior),
// each word once, plurals folded. Two titles with the same key are the same job.
const APPLYDESK_ROLE_PHRASES = [[/\b(?:sales|business) development (?:representative|rep|associate|executive)s?\b|\b[sb]drs?\b/g, ' sdr '],
  [/\baccount executives?\b|\baes?\b/g, ' ae '], [/\bcustomer success managers?\b|\bcsms?\b/g, ' csm '],
  [/\bsoftware (?:engineer|developer)s?\b|\bswes?\b/g, ' swe ']];
const APPLYDESK_ROLE_WORDS = { rep: 'representative', exec: 'executive', mgr: 'manager', sr: 'senior', snr: 'senior', jr: 'junior', jnr: 'junior',
  assoc: 'associate', coord: 'coordinator', admin: 'administrator', dev: 'engineer', developer: 'engineer', and: '', the: '', of: '', a: '' };
function applydeskRoleKey(role) {
  let text = ' ' + String(role || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ') + ' ';
  for (const [phrase, short] of APPLYDESK_ROLE_PHRASES) text = text.replace(phrase, short);
  const words = text.split(' ').filter(Boolean).map((word) => APPLYDESK_ROLE_WORDS[word] ?? word)
    .map((word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word)).filter(Boolean);
  return [...new Set(words)].join(' ');
}

// What two jobs are compared by. company and appliedOn are kept for the note. The title key is the slow one, so it is worked out only
// when it is asked for: most jobs already differ by the employer, and a start can compare hundreds of roles in one request.
function applydeskJobKeys(job) {
  let title;
  return { company: job.company, appliedOn: job.appliedOn ?? null, name: applydeskCompanyKey(job.company),
    domain: applydeskBaseDomain(applydeskHostOf(job.url)), get title() { return title ??= applydeskRoleKey(job.role); } };
}

// The customer's jobs a new role is compared with: { applied, open }. list: the reader of readTogether, so the reads share one
// database call with the caller's own. skipId: the role itself when it is saved already, else ''.
async function applydeskJobsBefore(list, candidateId, skipId, at) {
  const since = new Date(Date.parse(at) - APPLYDESK_DUPLICATE_DAYS * 86400000).toISOString().slice(0, 10);
  const [applied, open] = await Promise.all([
    list(`SELECT m.company, m.role, m.url, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS appliedOn FROM applications a JOIN matches m ON m.id = a.match_id
      WHERE m.candidate_id = ?1 AND m.id <> ?2 AND COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) >= ?3 ORDER BY appliedOn DESC LIMIT 300`, candidateId, skipId, since),
    // The same job found on another site (audit 17 Dec 2026): an open, not declined role of this customer still in the queue.
    list(`SELECT m.company, m.role, m.url FROM matches m JOIN applydesk_queue q ON q.match_id = m.id
      WHERE m.candidate_id = ?1 AND m.id <> ?2 AND m.closed_at IS NULL AND m.decision <> 'declined' AND q.state <> 'closed'
        AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) ORDER BY m.created_at LIMIT 300`, candidateId, skipId),
  ]);
  return { applied: applied.map(applydeskJobKeys), open: open.map(applydeskJobKeys) };
}

// The customer's application in the last 90 days to the same job: the same employer (the same name once suffixes like Ltd and Ireland
// are ignored, or the same employer domain; job boards and application systems identify no employer) AND the same job title (audit
// item 54: another job at that employer is not a duplicate). own: the new role's applydeskJobKeys. { company, on } or null.
function applydeskDuplicateIn(own, { applied, open }) {
  const sameTitle = (other) => own.title && other.title === own.title;
  const sameName = (other) => own.name.length >= 3 && other.name === own.name;
  const found = applied.find((other) => (sameName(other) || (own.domain && other.domain === own.domain)) && sameTitle(other));
  if (found) return { company: found.company, on: found.appliedOn };
  // A role still in the queue is a twin only by the employer's name: two employers' jobs can share one host (an agency's site).
  const twin = open.find((other) => sameName(other) && sameTitle(other));
  return twin ? { company: twin.company, on: null } : null;
}

// The same answer for one role that is saved already.
async function applydeskDuplicateOf(db, candidateId, matchId, at = now()) {
  const { one, list } = readTogether(db);
  const [match, before] = await Promise.all([
    one('SELECT company, role, url FROM matches WHERE id = ? AND candidate_id = ?', matchId, candidateId),
    applydeskJobsBefore(list, candidateId, matchId, at),
  ]);
  return match ? applydeskDuplicateIn(applydeskJobKeys(match), before) : null;
}
// The queue note for a dropped duplicate: applied before (on a date) or the same role already in the queue (on null).
const applydeskDuplicateNote = (duplicate) => (duplicate.on
  ? 'Dropped: duplicate. Already applied to ' + duplicate.company + ' on ' + duplicate.on + '.'
  : 'Dropped: duplicate. The same role at ' + duplicate.company + ' is already in the queue.').slice(0, 500);
// The same for a role a team member added by hand: it is not dropped, because a person chose it. The note tells whoever decides.
const applydeskLooksDuplicate = (duplicate) => (duplicate.on
  ? 'Looks like a duplicate: already applied to ' + duplicate.company + ' on ' + duplicate.on + '.'
  : 'Looks like a duplicate: the same role at ' + duplicate.company + ' is already in the queue.').slice(0, 500);

// ---------- Notifications when a person is needed (spec: "Notifications when a person is needed") ----------
// The team's own actor for what the system does (the 72-hour move back, tasks it makes); exempt from the take rule like an agent.
const applydeskSystem = () => ({ id: 'applydesk-system', email: 'applydesk@system', isAgent: true });
const APPLYDESK_REASON_TEXT = { captcha: 'the portal shows a CAPTCHA', 'sign-in': 'the portal needs a sign-in', account: 'the portal needs a new account',
  code: 'the portal needs a one-time code', unreadable: 'the run could not read the page' };
// What the customer is asked for, by reason: a detail only they know, never an approval, a log-in code or a CAPTCHA (applydeskMove
// refuses those two: NEVER_ASK_CUSTOMER). They answer in their dashboard, under Support.
const APPLYDESK_ASK_TEXT = { account: 'the details to use for a new account on the employer\'s site', 'sign-in': 'how you log in to the employer\'s site' };
const APPLYDESK_FALLBACK_ASK = 'a detail the employer\'s site asked for';
const APPLYDESK_ASK_AGAIN_HOURS = 24;
const APPLYDESK_WAIT_BACK_HOURS = 72;
const APPLYDESK_REMIND_CUSTOMERS = 25; // most customers one reminder names; the others are counted
const APPLYDESK_TICK_ITEMS = 10; // most roles one 5-minute tick handles (fewer when the tick has used many of its 45 calls)
const APPLYDESK_RUN_FAILS = 3;
const applydeskQueueLink = (env, matchId) => automationOrigin(env) + '/staff#apply-queue?match=' + encodeURIComponent(matchId);
const applydeskHoursAgo = (at, hours) => new Date(Date.parse(at) - hours * 3600000).toISOString();

// Who gets the notifications: the ApplyJet owner setting, else the first site owner. Null when neither exists.
async function applydeskNotifyOwner(db, env) {
  return (await applydeskSettings(db)).owner || ownerEmails(env)[0] || null;
}

// Who has a task the software makes: the lead of the customer it is about (no own person, so it moves with the customer, team-work.mjs),
// else the owner of the queue. ?4 the owner, ?8 the customer or null.
const APPLYDESK_TASK_OWN = 'CASE WHEN EXISTS (SELECT 1 FROM candidates WHERE id = ?8 AND lead_email IS NOT NULL) THEN NULL ELSE ?4 END';

// One task for the owner when a role needs a person, due today, with the customer, role, reason and the queue link; never the
// customer's email or CV text. The queue row's task_id is claimed first, so a role marked twice (or by two requests at once)
// makes one task: entering again with the task still open makes nothing new. entry: a move into Needs a person (a task that
// was finished counts as gone); otherwise (the reminder pass) only a role whose task is missing gets one.
async function applydeskNotifyNeedsPerson(db, env, row, entry) {
  const owner = await applydeskNotifyOwner(db, env);
  if (!owner) return null;
  const taskId = crypto.randomUUID();
  // The repair pass claims only the task_id it read (null or a task that is gone), so two passes at once make one task.
  const claimed = entry
    ? await stmt(db, `UPDATE applydesk_queue SET task_id = ?1 WHERE match_id = ?2 AND state = 'needs-person'
      AND (task_id IS NULL OR task_id NOT IN (SELECT id FROM staff_tasks WHERE status <> 'done')) RETURNING match_id`, taskId, row.match_id).first()
    : await stmt(db, `UPDATE applydesk_queue SET task_id = ?1 WHERE match_id = ?2 AND state = 'needs-person' AND task_id IS ?3
      AND (task_id IS NULL OR NOT EXISTS (SELECT 1 FROM staff_tasks WHERE id = task_id)) RETURNING match_id`, taskId, row.match_id, row.task_id ?? null).first();
  if (!claimed) return null;
  const info = await stmt(db, `SELECT m.company, m.role, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer FROM matches m
    ${customerNameJoins('m.candidate_id')} WHERE m.id = ?`, row.match_id).first();
  const at = now();
  const actor = applydeskSystem();
  const task = { id: taskId, title: ('ApplyJet: ' + info.company + ' needs a person (' + (row.reason || 'other') + ')').slice(0, 160), status: 'todo', assignee: owner };
  const notes = `${info.customer} needs a person for the ${info.role} role at ${info.company}.\nWhy: ${APPLYDESK_REASON_TEXT[row.reason] || row.reason}.${row.note ? '\nNote: ' + row.note : ''}\nOpen it in the Apply queue: ${applydeskQueueLink(env, row.match_id)}`;
  await batch(db, [
    stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
      checklist, position, created_by, created_at, updated_at, done_at, candidate_id, match_id) VALUES (?1, NULL, ?2, ?3, 'todo', 'high', ${APPLYDESK_TASK_OWN}, ?5, NULL, NULL, '[]', ?6, 'applydesk', ?7, ?7, NULL, ?8, ?9)`,
    taskId, task.title, notes.slice(0, 2000), owner, todayInDublin(), Date.now(), at, row.candidate_id ?? null, row.match_id),
    trackActivity(db, 'system', actor, 'ApplyJet: created a needs-a-person task', taskId, at, { candidateId: row.candidate_id }),
  ]); // no email per item: the team gets one digest an hour (workNeedsDigest)
  return taskId;
}

// A plain customer email: the sign-in address on the account (never the job mailbox), through the customer mail sender.
// Returns false (and logs) when it did not go; it never throws.
async function applydeskCustomerMail(env, key, to, subject, body) {
  try {
    await serviceMailSend(env, { idempotencyKey: key, to, subject, body });
    return true;
  } catch (error) {
    console.error('ApplyJet customer email failed:', error?.name || 'Error');
    return false;
  }
}

function applydeskAskBody(env, info, reason, note, reminder) {
  const need = APPLYDESK_ASK_TEXT[reason] || APPLYDESK_FALLBACK_ASK;
  return (reminder ? 'A reminder: your ' : 'Your ') + `application for the ${info.role} role at ${info.company} is waiting for one quick thing from you: ${need}.\n\n`
    + (note ? `A note from our team: ${note}\n\n` : '')
    + `Please answer in your GradHarbour dashboard, under Support: ${automationOrigin(env)}/dashboard#support\n\n`
    + 'Please do not send passwords or log-in codes in a message. If we need a log-in, we send you a private link for it.' + customerSignOff();
}

// "Ask the customer": one email to the customer's sign-in address naming the employer and what is needed, and one notice in
// their dashboard messages from the team. A failed email is logged and does not undo the move (the notice still goes up).
async function applydeskAskCustomer(db, env, row, user, note) {
  const info = await stmt(db, `SELECT c.email, m.company, m.role FROM matches m JOIN candidates c ON c.id = m.candidate_id WHERE m.id = ?`, row.match_id).first();
  if (!info) return;
  const body = applydeskAskBody(env, info, row.reason, note, false);
  const at = now();
  if (!await applydeskCustomerMail(env, 'applydesk-ask:' + row.match_id + ':' + row.state_at, info.email, 'Quick step needed for your ' + info.company + ' application', body)) {
    await applydeskLog(db, 'ApplyJet: customer email not sent', row, at);
  }
  const id = crypto.randomUUID();
  await batch(db, [
    stmt(db, 'INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, row.candidate_id, ('A quick step is needed for your ' + info.company + ' application').slice(0, 2000), at, body, at),
    stmt(db, 'INSERT INTO support_replies (message_id, reply, created_at, actor_email) VALUES (?, ?, ?, ?)', id, body, at, user.email),
  ]);
}

// An email to a team member through Resend, like the automation email action. 'sent', 'off' (no Resend key: nothing to retry)
// or 'failed' (tried again on the next tick). Never throws.
async function applydeskTeamMail(env, to, subject, text, idempotencyKey, html = null) {
  const key = typeof env.GRADHARBOUR_RESEND_KEY === 'string' && ACCOUNT_EMAIL_RESEND_KEY.test(env.GRADHARBOUR_RESEND_KEY) ? env.GRADHARBOUR_RESEND_KEY : null;
  if (!key || !to) return 'off';
  try {
    const host = new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
    const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'gradharbour-site', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ from: 'GradHarbour <noreply@' + host + '>', to: [to], subject: subject.slice(0, 140), text, ...(html ? { html } : {}) }) });
    return response.ok ? 'sent' : 'failed';
  } catch (error) {
    console.error('ApplyJet team email failed:', error?.name || 'Error');
    return 'failed';
  }
}

// May the team act for this customer now, as a condition on a query: the same rules as applydeskEligibleFor, but for the expired
// permission to work, which stops an application and not a question. customer: the column that holds the customer. The condition
// for customers being deleted is the query's own.
// The plus signs keep the database on this customer's own services: without them it looks through every live service (24 Dec 2026).
const applydeskActing = (customer) => `EXISTS (SELECT 1 FROM application_permissions g WHERE g.candidate_id = ${customer} AND g.mode = 'active')
      AND NOT EXISTS (SELECT 1 FROM applydesk_autopilot g WHERE g.candidate_id = ${customer} AND g.running <> 1 AND g.started_at IS NOT NULL)
      AND EXISTS (SELECT 1 FROM customer_services g WHERE g.candidate_id = ${customer} AND +g.removed_at IS NULL AND +g.expires_on >= '${todayInDublin()}'
        AND g.service IN ('${AGENT_STAGE_SERVICES.apply.join("', '")}'))`;

// The time limits of the process table, run by the 5-minute automations tick (at: the tick's clock; limit: most roles handled).
//   Waiting for the team  one email for all roles together, every few hours (applydeskTeamReminder)
//   Waiting on customer  24 h -> one reminder to the customer (none about a log-in code or a CAPTCHA, none while their service is paused,
//                        stopped or over); 72 h -> back to Needs a person
//   Needs a person       a role whose task is missing gets one
// Every 3 hours the waiting roles get the marks that an older Worker looks at (applydeskMarkWaiting).
// Then three failed runs in a row for a customer make one owner task. Customers being deleted get nothing, and nor does a role that is
// over (the customer stopped it, the team declined it or its job closed) but still open in the queue: rows from before the queue
// followed those (QA 23 Dec 2026). They are left where they are, to be closed by hand.
// These come first in the 5-minute job and one role takes up to 8 calls. When the steps behind them have waited 10 minutes, every second run
// leaves the roles for the next one, so that a morning with 200 of them does not hold back the job emails.
async function applydeskReminders(env, at = now(), { limit = 25 } = {}) {
  const db = env.DB;
  const [h24, h72] = [applydeskHoursAgo(at, APPLYDESK_ASK_AGAIN_HOURS), applydeskHoursAgo(at, APPLYDESK_WAIT_BACK_HOURS)];
  const { list } = readTogether(db);
  const [rows, marks, settings, [oldest], failing] = await Promise.all([
    list(`SELECT q.match_id, q.candidate_id, q.state, q.reason, q.note, q.state_at, q.task_id,
      m.company, m.role, c.email AS customerEmail, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer, tr.key AS tryKey
    FROM applydesk_queue q LEFT JOIN automation_state tr ON tr.key = 'applydesk-try:' || q.match_id || ':' || q.state_at
    JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE q.state IN ('needs-person', 'waiting-customer') AND (
      (q.state = 'needs-person' AND NOT EXISTS (SELECT 1 FROM staff_tasks t WHERE t.id = q.task_id))
      OR (q.state = 'waiting-customer' AND (q.state_at <= ?2 OR (COALESCE(q.reason, '') NOT IN ('code', 'captcha') AND q.state_at <= ?1
        AND (q.reminded_at IS NULL OR q.reminded_at < q.state_at) AND ${applydeskActing('q.candidate_id')}))))
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id)
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = q.match_id) AND m.decision <> 'declined' AND m.closed_at IS NULL
    ORDER BY tr.key IS NOT NULL, q.state_at, q.match_id LIMIT ?3`, h24, h72, limit),
    list('SELECT key, value FROM automation_state WHERE key IN (?, ?, ?, ?)', APPLYDESK_REMINDED, APPLYDESK_REMIND_LOOK, APPLYDESK_MARKED, AUTOMATION_WAITING),
    list("SELECT key, value FROM crm_settings WHERE key IN ('engine', 'support')"),
    // One look at the index for each state, however many roles there are.
    list(`SELECT MIN(since) AS since FROM (SELECT (SELECT MIN(q.state_at) FROM applydesk_queue q WHERE q.state = value) AS since FROM json_each(?))`, JSON.stringify(APPLYDESK_TEAM_STATES)),
    applydeskRunsFailing(list, at),
  ]);
  const [saved, mark] = [settings, marks].map((list) => new Map(list.map((row) => [row.key, row.value])));
  if (oldest?.since && !(mark.get(APPLYDESK_MARKED) > applydeskHoursAgo(at, APPLYDESK_MARK_HOURS))) await applydeskMarkWaiting(db, at);
  const late = automationMinute(at) - 10, behind = kbParse(mark.get(AUTOMATION_WAITING), null) || {};
  const makeRoom = Math.floor(Date.parse(at) / 300000) % 2 === 0 && ['mail', 'mailboxes', 'needs', 'cloud', 'watchdog', 'purge'].some((name) => behind[name] <= late);
  for (const row of makeRoom ? [] : rows) {
    try { await applydeskRemindOne(env, db, row, at, h72); }
    catch (error) { console.error('ApplyJet reminder failed:', error?.name || 'Error'); }
  }
  const sent = mark.get(APPLYDESK_REMINDED);
  const hours = engineTeamValues(engineShared(saved.get('engine'))).remindHours;
  const cutoff = applydeskHoursAgo(at, hours);
  if (oldest?.since <= cutoff && !(sent > cutoff) && !(mark.get(APPLYDESK_REMIND_LOOK) > applydeskHoursAgo(at, 0.5))
    && applydeskTeamHours(crmSettingOf('support', saved.get('support') ?? null).hours, at)) {
    await applydeskTeamReminder(env, db, at, { hours, cutoff, before: sent ?? '' });
  }
  await applydeskRunProblems(env, db, failing, at);
}

// ---------- One reminder for all roles that wait for the team ----------
// Every few hours (Control: "Remind the team after", team.remindHours, 4 as standard) while the oldest role has waited that long, in the
// team's support hours (Settings > Support) and never on an Irish public holiday. It names how many roles wait for each customer. Roles of customers
// the team may not act for now, and a role somebody has taken in the last 2 hours, are not counted. The time of the last one is claimed
// first, in one statement, so two checks at once send one email.
const APPLYDESK_REMINDED = 'applydesk-remind-at';
// The last look that found nothing to say (every old role belongs to a paused customer, or somebody works on it): looked at again after half an hour.
const APPLYDESK_REMIND_LOOK = 'applydesk-remind-look';
const APPLYDESK_TEAM_STATES = ['ready-to-decide', 'ready-to-apply', 'needs-person'];

// Going back to the Worker of 2396c5a (24 Dec 2026) or an older one needs no work by hand. Those write an email about each role whose
// reminded_at or escalated_at is older than its time in the state, up to 4 every 5 minutes. So the roles they would write about still get
// both, whether or not a reminder goes, and they find nothing. Their first email comes after 4 hours, so a look every 3 hours is in time. It
// costs one written row for each role and time in a state. In these states nothing here reads the two. This can go when nobody goes back that far.
const APPLYDESK_MARKED = 'applydesk-remind-marked';
const APPLYDESK_MARK_HOURS = 3;
const applydeskMarkWaiting = (db, at) => batch(db, [
  stmt(db, `UPDATE applydesk_queue SET reminded_at = ?1, escalated_at = ?1 WHERE state IN (SELECT value FROM json_each(?2))
      AND (COALESCE(reminded_at, '') < state_at OR COALESCE(escalated_at, '') < state_at)
      AND EXISTS (SELECT 1 FROM matches m WHERE m.id = applydesk_queue.match_id AND m.decision <> 'declined' AND m.closed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = applydesk_queue.match_id)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = applydesk_queue.candidate_id)`, at, JSON.stringify(APPLYDESK_TEAM_STATES)),
  automationStateSet(db, APPLYDESK_MARKED, at, at),
]);

// Is this a time the team answers? hours: the support hours of the settings (Irish time).
function applydeskTeamHours(hours, at) {
  const time = dublinParts(new Date(at));
  if (irishPublicHolidays(time.year).has(dublinDay(new Date(at)))) return false;
  const day = new Date(Date.UTC(time.year, time.month - 1, time.day)).getUTCDay();
  const minute = time.hour * 60 + time.minute;
  return hours.some((row) => row.day === day && introCallClock(row.start) <= minute && minute < introCallClock(row.end));
}

async function applydeskTeamReminder(env, db, at, { hours, cutoff, before }) {
  // Only the roles nobody has: the others stand in somebody's My work and in their morning email (team-work.mjs).
  const does = [...(await workTeam(env)).does.ops].filter(([, who]) => who).map(([email]) => email);
  const waiting = await all(stmt(db, `SELECT q.candidate_id AS id, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer, SUM(q.state = 'ready-to-decide') AS decide,
      SUM(q.state = 'ready-to-apply') AS apply, SUM(q.state = 'needs-person') AS person, MIN(q.state_at) AS since
    FROM applydesk_queue q JOIN matches m ON m.id = q.match_id ${customerNameJoins('q.candidate_id')}
    WHERE q.state IN (SELECT value FROM json_each(?2)) AND NOT (q.taken_by IS NOT NULL AND q.taken_at > ?1) AND m.decision <> 'declined' AND m.closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = q.match_id) AND (q.assignee_email IS NULL OR q.assignee_email NOT IN (SELECT value FROM json_each(?3)))
      AND (?3 = '[]' OR NOT EXISTS (SELECT 1 FROM candidates l WHERE l.id = q.candidate_id AND l.lead_email IN (SELECT value FROM json_each(?3))))
    GROUP BY q.candidate_id ORDER BY since, q.candidate_id`, applydeskHoursAgo(at, 2), JSON.stringify(APPLYDESK_TEAM_STATES), JSON.stringify(does)));
  const may = await applydeskEligibleFor(db, waiting.map((row) => row.id));
  const people = waiting.filter((row) => may.get(row.id).ok);
  if (!people.length || people[0].since > cutoff) { await applydeskStampState(db, APPLYDESK_REMIND_LOOK, at, at); return; }
  const owner = await applydeskNotifyOwner(db, env);
  if (!owner) return;
  const claimed = await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(key) DO UPDATE
    SET value = excluded.value, updated_at = excluded.updated_at WHERE automation_state.value <= ?3 RETURNING key`, APPLYDESK_REMINDED, at, cutoff).first();
  if (!claimed) return;
  const count = (row) => row.decide + row.apply + row.person;
  const total = people.reduce((sum, row) => sum + count(row), 0);
  const roles = total + (total === 1 ? ' role waits' : ' roles wait');
  const line = (row) => '- ' + row.customer + ': ' + [row.decide && row.decide + ' to decide', row.apply && row.apply + ' to apply for',
    row.person && row.person + (row.person === 1 ? ' needs a person' : ' need a person')].filter(Boolean).join(', ')
    + ' (oldest since ' + engineDayName.format(new Date(row.since)) + ', ' + engineClock.format(new Date(row.since)) + ')';
  const more = people.slice(APPLYDESK_REMIND_CUSTOMERS);
  const text = `${roles} for the team, for ${people.length} ${people.length === 1 ? 'customer' : 'customers'}:\n\n${people.slice(0, APPLYDESK_REMIND_CUSTOMERS).map(line).join('\n')}`
    + (more.length ? `\n- ${more.length} more ${more.length === 1 ? 'customer' : 'customers'}: ${more.reduce((sum, row) => sum + count(row), 0)} roles` : '')
    + '\n\nOpen the Apply queue: ' + automationOrigin(env) + '/staff#apply-queue\n\n'
    + `While roles wait, a reminder comes every ${hours} hours, in the support hours only.`;
  const result = await applydeskTeamMail(env, owner, `Reminder: ${roles} for the team`, text, 'applydesk-remind:' + (before || 'first'));
  const log = (action) => trackActivity(db, 'system', applydeskSystem(), action, 'applydesk', at).run();
  if (result === 'sent') { await stmt(db, "DELETE FROM automation_state WHERE key = 'applydesk-remind-try'").run(); return; }
  if (result === 'off') { await log('ApplyJet: reminder not sent (mail is off)'); return; }
  // Not sent: the next check tries again, three times. Then this one is left out and one task tells the owner.
  if (!await applydeskTried(db, 'applydesk-remind-try', at)) {
    await stmt(db, 'UPDATE automation_state SET value = ?1 WHERE key = ?2 AND value = ?3', before, APPLYDESK_REMINDED, at).run();
    return;
  }
  await log('ApplyJet: reminder not sent (gave up after ' + APPLYDESK_TRIES + ' tries)');
  await applydeskRemindersFailing(env, db, at);
}

// Writes the stamp only while the role is still in the state it was read in.
const applydeskStamp = (db, row, at) => stmt(db, 'UPDATE applydesk_queue SET reminded_at = ? WHERE match_id = ? AND state_at = ?', at, row.match_id, row.state_at).run();
const APPLYDESK_TRIES = 3;

// A stored text that begins with the name of the tool, in the old and the new spelling. The name changed, and rows from before keep
// the old one: whatever compares such a text asks for both (also ops-alerts.mjs and the support.created source in automations.mjs).
const applydeskBothNames = (text) => ['Apply Desk', 'ApplyJet'].map((name) => text.replace(/^(?:Apply Desk|ApplyJet)/, name));

// An open task for the owner, made once: nothing new while one with this title is not done.
// dedupe: false when the caller keeps its own key (the follow-up and reply tasks); dueOn: a Dublin date, today by default. customer and role: what
// it is about. An email about it goes only when the task has a person of its own (crmTaskMailJob).
async function applydeskOwnerTask(env, db, at, title, notes, { dueOn = todayInDublin(), dedupe = true, customer = null, role = null } = {}) {
  const owner = await applydeskNotifyOwner(db, env);
  if (!owner || (dedupe && await stmt(db, "SELECT 1 AS yes FROM staff_tasks WHERE title IN (?, ?) AND status <> 'done' LIMIT 1", ...applydeskBothNames(title)).first())) return;
  const actor = applydeskSystem();
  const task = { id: crypto.randomUUID(), title, status: 'todo', assignee: owner };
  await batch(db, [
    stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
      checklist, position, created_by, created_at, updated_at, done_at, candidate_id, match_id) VALUES (?1, NULL, ?2, ?3, 'todo', 'high', ${APPLYDESK_TASK_OWN}, ?5, NULL, NULL, '[]', ?6, 'applydesk', ?7, ?7, NULL, ?8, ?9)`,
    task.id, title, notes, owner, dueOn, Date.now(), at, customer, role),
    trackActivity(db, 'system', actor, 'ApplyJet: created a task', task.id, at),
    ...(await crmTaskMailJob(env, task, actor, at)),
  ]);
}

const applydeskLog = (db, action, row, at) => trackActivity(db, 'system', applydeskSystem(), action, row.match_id, at, { candidateId: row.candidate_id }).run();

const applydeskRemindersFailing = (env, db, at) => applydeskOwnerTask(env, db, at, 'ApplyJet reminders failing', 'ApplyJet reminders could not be sent after ' + APPLYDESK_TRIES
  + ' tries each. Check that email sending works, then open the Apply queue: ' + automationOrigin(env) + '/staff#apply-queue');

// A reminder to a customer that did not go: counted per role and state; after 3 tries it is given up (stamped, logged, one task for the
// owner however many roles fail), so a stuck mail never keeps the same roles at the front of the pass.
async function applydeskReminderFailed(env, db, row, at) {
  if (!await applydeskTried(db, 'applydesk-try:' + row.match_id + ':' + row.state_at, at)) return;
  await applydeskStamp(db, row, at);
  await applydeskLog(db, 'ApplyJet: reminder not sent (gave up after ' + APPLYDESK_TRIES + ' tries)', row, at);
  await applydeskRemindersFailing(env, db, at);
}

async function applydeskReminderDone(db, row, at) {
  await applydeskStamp(db, row, at);
  if (row.tryKey) await stmt(db, 'DELETE FROM automation_state WHERE key = ?', row.tryKey).run();
}

// A role whose application is recorded is no work any more: the row follows it, as it does when one is recorded now, under Applied (or Reply)
// since the day it was sent. Ten rows of 17 Dec 2026 did not follow theirs and were counted as work to do. Runs hourly (applydeskMailTick).
// Returns how many moved.
async function applydeskFollowSent(db, at, limit) {
  const rows = await all(stmt(db, `SELECT q.match_id, q.candidate_id, q.state, a.status AS sentStatus, a.created_at AS sentAt FROM applydesk_queue q JOIN applications a ON a.match_id = q.match_id
    WHERE q.state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer')
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id) ORDER BY q.state_at, q.match_id LIMIT ?`, limit));
  for (const row of rows) {
    const state = ['interview', 'offer', 'rejected'].includes(row.sentStatus) ? 'reply' : 'applied';
    await batch(db, [
      stmt(db, 'UPDATE applydesk_queue SET state = ?1, taken_by = NULL, taken_at = NULL, state_at = ?2, updated_at = ?3 WHERE match_id = ?4 AND state = ?5', state, row.sentAt, at, row.match_id, row.state),
      trackActivity(db, 'system', applydeskSystem(), 'ApplyJet: moved to ' + QUEUE_LABELS[state] + ', the application was already recorded', row.match_id, at, { candidateId: row.candidate_id, afterWrite: true }),
      applydeskTaskDone(db, row.match_id, at),
    ]);
  }
  return rows.length;
}

async function applydeskRemindOne(env, db, row, at, h72) {
  if (row.state === 'needs-person') { await applydeskNotifyNeedsPerson(db, env, row, false); return; }
  if (row.state_at <= h72) {
    await applydeskMove(db, env, applydeskSystem(), row.match_id, 'needs-person', { reason: row.reason || 'unreadable', note: 'No answer from the customer in ' + APPLYDESK_WAIT_BACK_HOURS + ' hours.' });
  } else if (!serviceMailReady(env)) {
    await applydeskLog(db, 'ApplyJet: reminder not sent (mail is off)', row, at);
    await applydeskReminderDone(db, row, at);
  } else if (await applydeskCustomerMail(env, 'applydesk-ask-reminder:' + row.match_id + ':' + row.state_at, row.customerEmail,
    'Reminder: quick step needed for your ' + row.company + ' application', applydeskAskBody(env, row, row.reason, null, true))) {
    await applydeskReminderDone(db, row, at);
  } else await applydeskReminderFailed(env, db, row, at);
}

// Three failed runs in a row for one customer (the latest three runs all reported errors) make one task for the owner, not
// repeated until a clean run is seen (the marker in automation_state is removed then). The task names the customer and says how
// many runs failed; the errors themselves stay in the run summaries.
// The latest runs of each customer through their index: a read of every run of 30 days would grow with each run (24 Dec 2026).
// bad is one letter for each run, the newest first: y when it reported errors, n when not. list: the reader of readTogether, so this
// question goes with the others of the step.
const applydeskRunsFailing = (list, at) => list(`SELECT r.candidate_id AS candidateId, s.key AS marker, COALESCE(${CUSTOMER_NAME}, r.candidate_id) AS customer FROM (
      SELECT p.candidate_id, (SELECT group_concat(bad, '') FROM (SELECT CASE WHEN errors_json IS NOT NULL AND errors_json NOT IN ('', '[]', 'null') THEN 'y' ELSE 'n' END AS bad
        FROM applydesk_runs WHERE candidate_id = p.candidate_id AND finished_at >= ?1 ORDER BY finished_at DESC, id DESC LIMIT ?2)) AS bad FROM application_permissions p) r
    LEFT JOIN automation_state s ON s.key = 'applydesk-run-fail:' || r.candidate_id ${customerNameJoins('r.candidate_id')}
    WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = r.candidate_id)
      AND CASE WHEN s.key IS NULL THEN r.bad = ?3 ELSE r.bad LIKE 'n%' END LIMIT 5`, applydeskHoursAgo(at, 24 * 30), APPLYDESK_RUN_FAILS, 'y'.repeat(APPLYDESK_RUN_FAILS));

async function applydeskRunProblems(env, db, rows, at) {
  for (const row of rows) {
    const key = 'applydesk-run-fail:' + row.candidateId;
    if (row.marker) { await stmt(db, 'DELETE FROM automation_state WHERE key = ?', key).run(); continue; }
    const owner = await applydeskNotifyOwner(db, env);
    if (!owner) continue;
    const marked = await stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(key) DO NOTHING RETURNING key', key, at).first();
    if (!marked) continue;
    const actor = applydeskSystem();
    const task = { id: crypto.randomUUID(), title: ('ApplyJet run failing for ' + row.customer).slice(0, 160), status: 'todo', assignee: owner };
    const notes = `The last ${APPLYDESK_RUN_FAILS} ApplyJet runs for this customer all reported problems (customer ID ${row.candidateId}). What went wrong is in the customer's window, under Applying for them: ${automationOrigin(env)}/staff#customers?customer=${encodeURIComponent(row.candidateId)}`;
    await batch(db, [
      stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
        checklist, position, created_by, created_at, updated_at, done_at, candidate_id, match_id) VALUES (?1, NULL, ?2, ?3, 'todo', 'high', ${APPLYDESK_TASK_OWN}, ?5, NULL, NULL, '[]', ?6, 'applydesk', ?7, ?7, NULL, ?8, ?9)`,
      task.id, task.title, notes, owner, todayInDublin(), Date.now(), at, row.candidateId, null),
      trackActivity(db, 'system', actor, 'ApplyJet: created a run-problem task', task.id, at, { candidateId: row.candidateId }),
      ...(await crmTaskMailJob(env, task, actor, at)),
    ]);
  }
}

async function applydeskAutopilotRoute(request, env, url, user) {
  // Somebody with "Applications" gets their own part of the queue, and no lead by name.
  const named = async (answer) => workNamed(env, answer, undefined, { full: !applyOnly(roleCan(await operationsRole(env, user))) });
  if (url.pathname === '/api/staff/apply-queue') {
    if (request.method !== 'GET') fail(405, 'Use GET to read the Apply queue.');
    const some = applyOnly(roleCan(await operationsRole(env, user))), asked = url.searchParams.get('whose'), team = asked || some ? await workTeam(env) : workTeam(env);
    const answer = await workNamed(env, applydeskQueueList(env.DB, url.searchParams, asked && workWhose(team, asked, user), some ? applyScope(team, user.email) : null), team, { full: !some });
    return json({ ...answer, team: some ? [] : workRoleTeam(await team) }); // for the filter "Whose"
  }
  if (url.pathname === '/api/staff/apply-queue/count') {
    if (request.method !== 'GET') fail(405, 'Use GET to read the number.');
    return json({ hands: await applydeskQueueHands(env.DB, await applyScopeOf(env, user)) });
  }
  if (url.pathname === '/api/staff/apply-queue/decline') {
    if (request.method !== 'POST') fail(405, 'Use POST to decline roles.');
    return applydeskDeclineMany(request, env.DB, user);
  }
  if (url.pathname === '/api/staff/apply-queue/results') {
    if (request.method !== 'GET') fail(405, 'Use GET to read the results.');
    return applydeskResults(env, user);
  }
  const packView = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/pack$/);
  if (packView) {
    if (request.method !== 'GET') fail(405, 'Use GET to read the apply pack.');
    return json({ pack: await applydeskPack(env.DB, user, decodePath(packView[1])) });
  }
  const codeView = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/code$/);
  if (codeView) {
    if (request.method !== 'POST') fail(405, 'Use POST to read a log-in code.');
    return applydeskCodeView(env, user, decodePath(codeView[1]));
  }
  const queueAction = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/(take|release|move|open|gone|skip)$/);
  if (queueAction) {
    if (request.method !== 'POST') fail(405, 'Use POST for this Apply queue action.');
    const matchId = decodePath(queueAction[1]);
    if (queueAction[2] === 'take') return json({ item: await named(applydeskTake(env.DB, user, matchId)) });
    if (queueAction[2] === 'open') return json({ item: await named(applydeskStillOpen(env.DB, user, matchId)) });
    if (queueAction[2] === 'gone') return json({ item: await workNamed(env, applydeskJobGone(env.DB, user, matchId)) });
    if (queueAction[2] === 'skip') {
      if (applyOnly(roleCan(await operationsRole(env, user)))) fail(403, 'Only an owner or an admin skips a role.');
      return json(await applydeskSkip(env.DB, user, matchId));
    }
    if (queueAction[2] === 'release') return json({ item: await named(applydeskRelease(env.DB, user, matchId)) });
    const data = await readJson(request, 2000);
    if (['reply', 'closed'].includes(data.to) && applyOnly(roleCan(await operationsRole(env, user)))) fail(403, 'Only an owner or an admin closes a role or records a reply. Write a note on the role and release it.');
    await applydeskMove(env.DB, env, user, matchId, data.to, { reason: data.reason, note: data.note, customerNote: data.customerNote, askCustomer: data.askCustomer === true,
      confirmation: data.confirmation, screenSeen: data.screenSeen });
    return json({ item: await named(applydeskQueueOne(env.DB, matchId)) });
  }
  if (url.pathname === '/api/staff/applydesk/settings') {
    if (request.method === 'GET') return applydeskSettingsView(env);
    if (request.method === 'PUT') return applydeskSettingsSave(request, env, user);
    fail(405, 'Use GET or PUT for the ApplyJet settings.');
  }
  if (/^\/api\/staff\/applydesk\/(?:window|gpt|send|ai)$/.test(url.pathname)) {
    if (request.method !== 'PUT') fail(405, 'Use PUT to switch this for a customer.');
    return applydeskPutOn(request, env, user, APPLYDESK_LISTS[url.pathname.slice('/api/staff/applydesk/'.length)]);
  }
  const decide = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/decide$/);
  if (decide) {
    if (request.method !== 'POST') fail(405, 'Use POST to decide a role.');
    return applydeskTeamDecide(request, env, user, decodePath(decide[1]));
  }
  const one = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)$/);
  if (one) {
    if (request.method !== 'GET') fail(405, 'Use GET to read a role.');
    return json({ item: await named(applydeskQueueOne(env.DB, decodePath(one[1]))) ?? fail(404, 'This role is not in the Apply queue.') });
  }
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/autopilot$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (request.method === 'GET') {
    if (!await stmt(env.DB, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
    return json({ autopilot: await autopilotState(env.DB, env, id, user) });
  }
  if (request.method === 'PUT') return autopilotSave(request, env, user, id);
  fail(405, 'Use GET or PUT for the ApplyJet autopilot.');
}

// ---------- Email tracking and the follow-up (spec: "Email tracking") ----------
// applydeskMailTick runs on every 5-minute automations tick, with no cron of its own. Each customer's connected mailbox is read
// at most once an hour (automation_state key applydesk-mail:<candidate>, stamped before the read so a broken mailbox is not
// retried for an hour); a tick reads at most `limit` mailboxes, the longest-unread first, so every mailbox is read about hourly.
// A customer with no connected mailbox is skipped. Per mailbox it (1) runs jobReadReplies for the service's own sends and
// (2) looks for mail about the customer's applications (applydeskMailQuery), reads each message once and whole, and hands it to
// employer-mail.mjs: that decides what it says, moves the role once, or asks the person who has the customer.
// The global key applydesk_mail_at is the last completed hourly follow-up run: an Applied role whose follow-up day has come with no update gets
// one "Follow up: <company>" task (key applydesk-follow:<application>, never made twice for one silence), and a mailbox that nobody could read for a day
// gets one task for the lead (key applydesk-unread:<candidate>).
// Budget: with a meter, D1 calls (counted by the metered env) and Gmail calls (counted here) stay under cap; a mailbox is started
// only with APPLYDESK_MAIL_CALLS left, a message with APPLYDESK_MAIL_MESSAGE_CALLS, a follow-up with APPLYDESK_FOLLOW_CALLS.
const APPLYDESK_MAIL_MINUTES = 60;
const APPLYDESK_MAIL_SOON = 4; // minutes: so old a reading is done again by every second run of the 5-minute job, and by somebody who presses Refresh in the job inbox
const APPLYDESK_MAIL_BOXES = 25;
const APPLYDESK_MAIL_CALLS = 15; // a mailbox: stamp, replies read, applications, token, list, a message or two
const APPLYDESK_REPLY_ROW_CALLS = 14; // what one delegated_work row needs to come at least one message further in jobReadReplies: token, thread, what is known, a message
const APPLYDESK_MAIL_MESSAGE_CALLS = 9; // a message: marker, fetch, a calendar file, what follows from it as one batch, the task's email
const APPLYDESK_MAIL_FULL = 3; // whole emails read in one run, all mailboxes together: one takes about a millisecond of the ten, a long one more
const APPLYDESK_MAIL_FULL_LETTERS = 25000; // and after so many letters no further one
const APPLYDESK_MAIL_TRIES = 3; // an email that failed so often is not opened again: a person gets its first words
const APPLYDESK_MAIL_ENDED_DAYS = 30; // so long after the answer an email about the application is still looked for
const APPLYDESK_MAIL_PAGE = 500; // Gmail results per page, its most: a run has to get past the ones it has read, and each page takes two calls
const APPLYDESK_FOLLOW_CALLS = 6; // a follow-up task: the key of the one before, owner, key, task batch, task email job
const APPLYDESK_FOLLOW_WINDOW = 90; // days: an older application is not chased any more, and need not be looked at every hour
const APPLYDESK_FOLLOW_LATE = 7; // days
const APPLYDESK_FOLLOW_ITEMS = 10;
const APPLYDESK_MAIL_APPS = 20; // Applied roles per Gmail search (the query stays short); every open role is searched, in groups
// Application systems send for many employers: their domain never identifies one, the company name in the mail does.
const APPLYDESK_ATS_HOSTS = ['myworkday.com', 'myworkdayjobs.com', 'workday.com', 'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'ashbyhq.com',
  'smartrecruiters.com', 'successfactors.com', 'taleo.net', 'icims.com'];
// Job boards and other hosts that never identify an employer either.
const APPLYDESK_SHARED_HOSTS = new Set([...APPLYDESK_ATS_HOSTS, 'workable.com', 'bamboohr.com', 'recruitee.com', 'teamtailor.com', 'jobvite.com',
  'linkedin.com', 'indeed.com', 'irishjobs.ie', 'jobs.ie', 'glassdoor.com', 'gradharbour.com']);

// The registrable domain (acme.ie, acme.co.uk), whatever site it is.
function applydeskRegistrable(host) {
  const parts = String(host || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (parts.length < 2) return null;
  const tail = parts.slice(-2).join('.');
  return parts.length >= 3 && /^(co|com|org|ac|gov|net)\.[a-z]{2}$/.test(tail) ? parts.slice(-3).join('.') : tail;
}
function applydeskBaseDomain(host) {
  const base = applydeskRegistrable(host);
  return base && !APPLYDESK_SHARED_HOSTS.has(base) ? base : null;
}
function applydeskEmployerDomain(app) {
  try { return applydeskBaseDomain(new URL(app.url).hostname); } catch { return null; }
}
const applydeskCompanySlug = (app) => String(app.company || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// The sender's domain is the employer's own site, or has the company's name as a label (jobs@acme.ie for Acme).
function applydeskIsEmployer(app, senderDomain) {
  const base = applydeskEmployerDomain(app);
  if (base && (senderDomain === base || senderDomain.endsWith('.' + base))) return true;
  const name = applydeskCompanySlug(app);
  // The company name must be the sender's own registrable name (acme.ie), not any label of someone else's domain (acme.evil.com).
  return name.length >= 4 && applydeskRegistrable(senderDomain)?.split('.')[0] === name;
}
const applydeskIsAts = (domain) => APPLYDESK_ATS_HOSTS.some((host) => domain === host || domain.endsWith('.' + host));
// One owner task, made once per key: the key is claimed first and given back if the task could not be made.
async function applydeskKeyedTask(env, db, at, key, title, notes, dueOn, about) {
  if (!await applydeskNotifyOwner(db, env)) return false;
  const claimed = await stmt(db, 'INSERT OR IGNORE INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) RETURNING key', key, at).first();
  if (!claimed) return false;
  try {
    await applydeskOwnerTask(env, db, at, title.slice(0, 160), notes.slice(0, 2000), { dueOn, dedupe: false, ...about });
    return true;
  } catch (error) {
    await stmt(db, 'DELETE FROM automation_state WHERE key = ?', key).run();
    throw error;
  }
}

// Gmail search words for the Applied roles: each employer's domain and name, and the company name together with any known application system, or
// with a word about applying: a recruiter, another address of the employer and an email that somebody passed on come that way. Newsletters are
// left out of that last part. Spam is searched as well (includeSpamTrash). Hosts that identify no employer are left out one by one, not the whole filter.
const APPLYDESK_MAIL_ABOUT = '({application applied interview candidate vacancy} -category:promotions -category:social -category:forums)';
function applydeskMailQuery(apps, after) {
  const terms = new Set();
  const names = new Set();
  for (const app of apps) {
    const domain = applydeskEmployerDomain(app);
    const slug = applydeskCompanySlug(app);
    if (domain) terms.add('from:' + domain);
    if (slug.length >= 4) terms.add('from:' + slug);
    if (String(app.company || '').trim().length >= 3) names.add('"' + String(app.company).trim().replace(/["\\]/g, '') + '"');
  }
  if (names.size) terms.add('((' + [...names].join(' OR ') + ') ({' + APPLYDESK_ATS_HOSTS.map((host) => 'from:' + host).join(' ') + '} OR ' + APPLYDESK_MAIL_ABOUT + '))');
  return '-in:sent -in:trash after:' + after + (terms.size ? ' (' + [...terms].join(' OR ') + ')' : '');
}

// The applications that an email can be about: the ones that wait, and the ones that ended in the last 30 days, by id. Then the interviews of those that have one.
const applydeskMailApps = (db, candidateId, at) => stmt(db, `SELECT a.id, a.status, a.created_at AS createdAt, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS sentOn, m.id AS roleId, m.company, m.role, m.url, m.location, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer,
      (SELECT MAX(e.received_at) FROM employer_mails e WHERE e.application_id = a.id AND e.state = 'done' AND e.answer NOT IN ('receipt', 'nothing')) AS answeredAt
    FROM applications a JOIN matches m ON m.id = a.match_id LEFT JOIN applydesk_queue q ON q.match_id = m.id
    ${customerNameJoins('m.candidate_id')}
    WHERE m.candidate_id = ?1 AND ((a.status IN ('submitted', 'interview', 'offer') AND COALESCE(q.state, 'applied') <> 'closed') OR a.updated_at >= ?2)
    ORDER BY a.status IN ('submitted', 'interview') DESC, a.created_at DESC LIMIT 500`, candidateId, applydeskHoursAgo(at, APPLYDESK_MAIL_ENDED_DAYS * 24));
const applydeskMailAppsOf = (rows) => new Map(rows.map((app) => [app.id, { ...app, since: Math.min(Date.parse(app.createdAt), Date.parse(app.sentOn)) }]));
async function applydeskMailMeetings(db, apps) {
  const about = [...apps.values()].filter((app) => ['interview', 'offer'].includes(app.status));
  const interviews = await interviewsOf(gatherReads(db), about.map((app) => app.roleId));
  for (const app of about) app.meeting = interviews.get(app.roleId);
}

// Mail about this customer's applications: the ones that wait, and the ones that ended in the last 30 days. room(): calls left under the cap. load: what this run may still
// read, all mailboxes together. Searches from the mailbox's read point (automation_state applydesk-mail-cursor:<candidate>, one hour of overlap), a few applications in each
// search, and pages through every result; a message is looked at once (applydesk-seen marker: the time it was done, or try:<n> while it is not). When the budget cuts it short,
// false is returned and the next tick carries on after the applications that are done (applydesk-mail-pass:<candidate>: { at, after, failed }): a customer with a hundred
// applications needs more searches than one run has. The read point moves to the time the first of these runs began, and only when no message failed.
async function applydeskReadApplied(env, db, candidateId, at, room, load) {
  if (room() < APPLYDESK_MAIL_MESSAGE_CALLS) return false;
  const cursorKey = 'applydesk-mail-cursor:' + candidateId, passKey = 'applydesk-mail-pass:' + candidateId;
  const [sent, points] = await batch(db, [applydeskMailApps(db, candidateId, at), stmt(db, 'SELECT key, value FROM automation_state WHERE key IN (?, ?)', cursorKey, passKey)]);
  const apps = applydeskMailAppsOf(sent.results);
  if (!apps.size) return true;
  const kept = Object.fromEntries(points.results.map((row) => [row.key, row.value]));
  const cursor = kept[cursorKey] ? Date.parse(kept[cursorKey]) : 0, pass = { at, after: '', failed: false, ...jsonOr(kept[passKey], {}) };
  // An application that somebody wrote down after it was sent: its employer can have answered before the read point.
  const list = [...apps.values()], from = Math.min(...list.map((app) => (Date.parse(app.createdAt) > cursor ? app.since : Math.max(app.since, cursor - 3600000))));
  const since = Math.max(from, Date.now() - 30 * 86400000);
  const account = await jobMailboxAccess(env, candidateId);
  if (!account) return true;
  const later = async () => {
    await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, passKey, JSON.stringify(pass), at).run();
    return false;
  };
  const searches = list.filter((app) => app.id > pass.after).sort((a, b) => (a.id < b.id ? -1 : 1));
  let interviews = false;
  while (searches.length) {
    const group = searches.splice(0, APPLYDESK_MAIL_APPS), query = applydeskMailQuery(group, Math.floor(since / 1000));
    let pageToken = null;
    do {
      if (room() < APPLYDESK_MAIL_MESSAGE_CALLS) return later();
      const params = new URLSearchParams({ q: query, includeSpamTrash: 'true', maxResults: String(APPLYDESK_MAIL_PAGE) });
      if (pageToken) params.set('pageToken', pageToken);
      const found = await jobMailCall(env, candidateId, account, 'messages?' + params);
      // The oldest first, as the employer wrote them.
      const stubs = (found.messages || []).filter((stub) => /^[\w-]{3,200}$/.test(stub.id || '')).reverse();
      const seenKeys = await Promise.all(stubs.map(async (stub) => 'applydesk-seen:' + (await serviceHex(jobEncoder.encode(candidateId + ':' + stub.id))).slice(0, 32)));
      // An answer to an application that we sent by email ourselves is read by jobReadReplies: it is claimed there.
      const seen = new Map(stubs.length ? (await all(stmt(db, `SELECT key, value FROM automation_state WHERE key IN (SELECT value FROM json_each(?1))
        UNION ALL SELECT message_id, 'claimed' FROM recruiter_message_claims WHERE candidate_id = ?3 AND message_id IN (SELECT value FROM json_each(?2))`, JSON.stringify(seenKeys), JSON.stringify(stubs.map((stub) => stub.id)), candidateId))).map((row) => [row.key, row.value]) : []);
      for (const [index, stub] of stubs.entries()) {
        const mark = seen.get(seenKeys[index]), tries = Number(/^try:(\d+)$/.exec(mark || '')?.[1] || 0);
        if (seen.has(stub.id) || (mark && !tries)) continue;
        if (room() < APPLYDESK_MAIL_MESSAGE_CALLS || load.mails <= 0 || load.letters <= 0) return later();
        const marks = (value) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, seenKeys[index], value, at);
        try {
          // Marked before it is opened: an email that is too much for one run would stop every run after it as well.
          await marks('try:' + (tries + 1)).run();
          if (!interviews) { await applydeskMailMeetings(db, apps); interviews = true; }
          const mail = await applydeskReadMessage(env, candidateId, account, stub.id, tries >= APPLYDESK_MAIL_TRIES);
          load.mails -= 1; load.letters -= mail?.body.length || 0;
          if (mail) await employerMailTake(env, candidateId, mail, apps, { at, owner: load.owner ??= await applydeskNotifyOwner(db, env), seen: marks(at) });
          else await marks(at).run();
        } catch (error) {
          console.error('ApplyJet mail message failed:', error?.name || 'Error');
          if (tries >= 2 * APPLYDESK_MAIL_TRIES) await marks(at).run(); else pass.failed = true;
        }
      }
      pageToken = found.nextPageToken || null;
    } while (pageToken);
    pass.after = group.at(-1).id;
  }
  // A message that failed holds the read point back: the next hour looks at it again (the ones done are marked seen). When the whole mailbox was read,
  // what the lead was told about it (applydeskUnread) is over.
  if (pass.failed) await stmt(db, 'DELETE FROM automation_state WHERE key = ?', passKey).run();
  else {
    await batch(db, [stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, cursorKey, pass.at), stmt(db, 'DELETE FROM automation_state WHERE key = ?', passKey),
      stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1 WHERE candidate_id = ?2 AND status <> 'done' AND substr(title, 1, ${APPLYDESK_UNREAD.length}) = '${APPLYDESK_UNREAD}'
        AND EXISTS (SELECT 1 FROM automation_state WHERE key = 'applydesk-unread:' || ?2)`, at, candidateId),
      stmt(db, "DELETE FROM automation_state WHERE key = 'applydesk-unread:' || ?", candidateId)]);
  }
  return true;
}

// A mailbox that was not read to its end for a day, whatever the reason, while an application waits for an answer: the lead of the customer learns it
// once, until it is read again. One that is disconnected has a task of its own while ApplyJet runs for the customer (applydeskMailboxHealth). Returns how many.
const APPLYDESK_UNREAD = 'Employer emails not read: ';
async function applydeskUnread(env, db, at, limit) {
  const rows = await all(stmt(db, `SELECT b.candidate_id AS candidateId, b.disconnected_at IS NOT NULL AS gone, s.value AS cursor, COALESCE(s.value, b.connected_at) AS last, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer
    FROM job_mailboxes b ${customerNameJoins('b.candidate_id')} LEFT JOIN automation_state s ON s.key = 'applydesk-mail-cursor:' || b.candidate_id
    WHERE COALESCE(s.value, b.connected_at) <= ?1
      AND (b.disconnected_at IS NULL OR NOT (EXISTS (SELECT 1 FROM applydesk_autopilot r WHERE r.candidate_id = b.candidate_id AND r.running = 1) OR ${CONNECT_TEAM_ENDED('b')}
        OR EXISTS (SELECT 1 FROM automation_state k WHERE k.key = 'applydesk-mbox-task:' || b.candidate_id || ':' || b.disconnected_at)))
      AND EXISTS (SELECT 1 FROM applications a JOIN matches m ON m.id = a.match_id LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = b.candidate_id
        AND a.status IN ('submitted', 'interview', 'offer') AND COALESCE(q.state, 'applied') <> 'closed' AND a.created_at <= ?1 AND a.created_at >= ?3)
      AND NOT EXISTS (SELECT 1 FROM automation_state t WHERE t.key = 'applydesk-unread:' || b.candidate_id)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = b.candidate_id)
    ORDER BY last LIMIT ?2`, applydeskHoursAgo(at, 24), limit, applydeskHoursAgo(at, APPLYDESK_FOLLOW_WINDOW * 24)));
  for (const row of rows) {
    try {
      await applydeskKeyedTask(env, db, at, 'applydesk-unread:' + row.candidateId, APPLYDESK_UNREAD + row.customer,
        `The job email of ${row.customer} was ${row.cursor ? 'last read to its end' : 'connected'} on ${formDate(todayInDublin(Date.parse(row.last)))}${row.cursor ? '' : ' and never read to its end'}, so an answer of an employer can wait there. ${row.gone ? 'It is disconnected: ask them to connect it again in their dashboard, under Details.'
          : 'It is connected, but Gmail does not let us read it. It is tried again every hour. Look into the mailbox today.'}\nThis task closes by itself when the mailbox was read.`, todayInDublin(Date.parse(at)), { customer: row.candidateId });
    } catch (error) { console.error('ApplyJet unread mailbox task failed:', error?.name || 'Error'); }
  }
  return rows.length;
}

// The whole mail. One of more than a megabyte (pictures inside it) is not taken over the line, and one that failed before is not opened again: then its first words, and tooLarge.
async function applydeskWholeMail(env, candidateId, account, id, careful) {
  const path = 'messages/' + encodeURIComponent(id) + '?';
  if (!careful) {
    try { return await jobMailCall(env, candidateId, account, path + 'format=full'); }
    catch (error) { if (error?.oauthCode !== 'invalid-response' || error.status !== 200) throw error; }
  }
  const message = await jobMailCall(env, candidateId, account, path + jobMessageMetadata());
  return { ...message, tooLarge: true, payload: { ...message.payload, mimeType: 'text/plain', parts: undefined, body: { data: jobBase64Url(jobEncoder.encode(mailUnescaped(String(message.snippet || '')))) } } };
}

// One message as employerMailTake wants it, or null when nobody has to know what it says: our own, a draft, a sender without an address.
async function applydeskReadMessage(env, candidateId, account, id, careful) {
  const message = await applydeskWholeMail(env, candidateId, account, id, careful), labels = message.labelIds || [];
  if (message.id !== id) throw new Error('Another message came back');
  if (labels.some((label) => ['SENT', 'DRAFT', 'TRASH'].includes(label))) return null;
  const author = jobHeader(message, 'From').trim().slice(0, 500), sender = cleanEmail(author.includes('<') ? /<([^<>]+)>$/.exec(author)?.[1] : author), millis = Number(message.internalDate);
  if (!sender || sender.length > 200 || !Number.isSafeInteger(millis) || millis > Date.now() + 60000) return null;
  const { body, calendar, calendarFile } = mailOpen(message);
  const file = calendarFile ? await jobMailCall(env, candidateId, account, 'messages/' + encodeURIComponent(id) + '/attachments/' + encodeURIComponent(calendarFile)) : null;
  return { id, rfcId: jobHeader(message, 'Message-ID').trim().slice(0, 500), sender, author, subject: jobHeader(message, 'Subject').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200), body, calendar: calendar || (file && mailFile(file.data)) || '', millis,
    proven: mailSenderProven(message, sender), spam: labels.includes('SPAM'), tooLarge: Boolean(message.tooLarge), robot: /^auto-replied/i.test(jobHeader(message, 'Auto-Submitted')) };
}

// An Applied role gets one owner task, "Follow up: <company>", when nobody heard from the employer for the customer's number of days (gh.follow_days,
// 7 as standard; "Never" makes none): since it was recorded, or since the last word of the employer, such as a receipt. A new word begins a new silence,
// and that one can have its own task; a silence that is over for more than APPLYDESK_FOLLOW_LATE days is let go. Only while the application still waits
// for an answer: one that has an interview, a test, an offer or a no is not chased, nor one with an email that waits for a person to read it. An
// application that has a follow-up day gets no task: the follow-up itself stands in My work (team-work.mjs).
// Returns { made, more }: tasks made, and whether the limit cut the list short.
async function applydeskFollowUps(env, db, at, limit = APPLYDESK_FOLLOW_ITEMS) {
  const rows = await all(stmt(db, `SELECT * FROM (SELECT a.id, a.created_at AS createdAt, a.submitted_on AS submittedOn, m.id AS matchId, m.candidate_id AS candidateId, m.company, m.role, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer,
      (SELECT MAX(u.received_at) FROM application_updates u WHERE u.application_id = a.id) AS word, ${engineFollowDays('m.candidate_id')} AS days, s.value AS told
    FROM applications a JOIN matches m ON m.id = a.match_id JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN automation_state s ON s.key = 'applydesk-follow:' || a.id
    ${customerNameJoins('m.candidate_id')}
    WHERE q.state = 'applied' AND a.status = 'submitted' AND a.created_at >= ?1 AND a.created_at <= ?3 AND a.follow_up_on IS NULL
      AND NOT EXISTS (SELECT 1 FROM application_updates u WHERE u.application_id = a.id AND u.category IN ('interview', 'offer', 'rejection', 'assessment'))
      AND NOT EXISTS (SELECT 1 FROM employer_mails e WHERE e.candidate_id = m.candidate_id AND e.state = 'ask' AND (e.application_id = a.id OR (e.application_id IS NULL AND instr(e.choices_json, '"' || a.id || '"') > 0)))
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = m.candidate_id))
    WHERE datetime(MAX(createdAt, COALESCE(word, '')), '+' || days || ' days') <= datetime(?3) AND (told IS NULL OR told < word)
      AND (word IS NULL OR datetime(word, '+' || days || ' days', '+${APPLYDESK_FOLLOW_LATE} days') >= datetime(?3))
    ORDER BY createdAt, id LIMIT ?2`, applydeskHoursAgo(at, APPLYDESK_FOLLOW_WINDOW * 24), limit, at));
  let made = 0;
  for (const row of rows) {
    try {
      const since = (from) => { const days = Math.floor((Date.parse(at) - Date.parse(from)) / 86400000); return days + ` day${days === 1 ? '' : 's'} ago`; };
      // The task about the silence before this one.
      if (row.told) await stmt(db, 'DELETE FROM automation_state WHERE key = ? AND value = ?', 'applydesk-follow:' + row.id, row.told).run();
      if (await applydeskKeyedTask(env, db, at, 'applydesk-follow:' + row.id, 'Follow up: ' + row.company,
        `${row.customer} applied for the ${row.role} role at ${row.company} ${since(row.submittedOn || row.createdAt)} and the employer has not replied${row.word ? '. Their last word was ' + since(row.word) : ''}.\nOpen it in the Apply queue: ${applydeskQueueLink(env, row.matchId)}`, todayInDublin(), { customer: row.candidateId, role: row.matchId })) made += 1;
    } catch (error) { console.error('ApplyJet follow-up failed:', error?.name || 'Error'); }
  }
  return { made, more: rows.length >= limit && made > 0 };
}

const MAILBOX_SILENT_HOUR = '07'; // UTC, so that the task is there when the day begins in Ireland
// Returns { read, followUps }: mailboxes read this tick and follow-up tasks made. meter ({ used }) and cap: the call budget (see above).
// minutes: how old the last reading has to be. follow: false reads mailboxes and nothing else.
async function applydeskMailTick(env, at = now(), { limit = APPLYDESK_MAIL_BOXES, meter = null, cap = Infinity, minutes = APPLYDESK_MAIL_MINUTES, follow: mayFollow = true } = {}) {
  const db = env.DB;
  const result = { read: 0, followUps: 0 };
  const room = () => (meter ? cap - meter.used : Infinity);
  // Without a meter there is no processor time to save either (the checks).
  const load = meter ? { mails: APPLYDESK_MAIL_FULL, letters: APPLYDESK_MAIL_FULL_LETTERS } : { mails: Infinity, letters: Infinity };
  const before = applydeskHoursAgo(at, APPLYDESK_MAIL_MINUTES / 60), due = applydeskHoursAgo(at, minutes / 60);
  // Gmail calls are not D1 calls: they count on the same meter through the env's mailMeter (see jobGoogleJson).
  const menv = meter ? Object.create(env, { mailMeter: { value: meter } }) : env;
  const items = () => Math.min(APPLYDESK_FOLLOW_ITEMS, Math.floor((room() - 1) / APPLYDESK_FOLLOW_CALLS));
  const follow = async () => {
    if (items() < 1) return;
    const moves = Math.min(APPLYDESK_FOLLOW_ITEMS, room() - 1);
    const moved = await applydeskFollowSent(db, at, moves);
    const done = moved === moves || items() < 1 ? { made: 0, more: true } : await applydeskFollowUps(env, db, at, items());
    result.followUps = done.made;
    if (!done.more) {
      const told = items();
      if (told < 1 || await applydeskUnread(env, db, at, told) === told) done.more = true;
      // Silence is counted in days, so once a day is enough: in every run its call would be missing where the mailboxes are read.
      else if (at.slice(11, 13) === MAILBOX_SILENT_HOUR && (items() < 1 || await mailboxSilent(env, db, at, items()) >= APPLYDESK_FOLLOW_ITEMS)) done.more = true;
    }
    // Not stamped while the limit cut the list short: the next run carries on instead of waiting an hour.
    if (!done.more) {
      await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk_mail_at', ?1, ?1)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, at).run();
    }
  };
  try {
    const stamp = await stmt(db, "SELECT value FROM automation_state WHERE key = 'applydesk_mail_at'").first(), followDue = mayFollow && (!stamp || stamp.value <= before);
    // While the hourly follow-ups are due, they go first in every second run: many mailboxes, or a very full one, must not keep them waiting for ever, nor they the mailboxes.
    const followFirst = followDue && Math.floor(Date.parse(at) / 300000) % 2 === 1;
    if (followFirst) await follow();
    if (jobMailboxEnabled(env) && limit > 0) {
      const boxes = await all(stmt(db, `SELECT b.candidate_id AS candidateId, c.email FROM job_mailboxes b JOIN candidates c ON c.id = b.candidate_id
        LEFT JOIN automation_state s ON s.key = 'applydesk-mail:' || b.candidate_id
        WHERE b.disconnected_at IS NULL AND b.encrypted_token <> '' AND (s.value IS NULL OR s.value <= ?1)
          AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = b.candidate_id)
        ORDER BY s.value IS NOT NULL, s.value, b.candidate_id LIMIT ?2`, due, Math.min(limit, APPLYDESK_MAIL_BOXES)));
      for (const box of boxes) {
        // One that could open nothing is not started: it keeps its place at the front of the next run.
        if (room() < APPLYDESK_MAIL_CALLS || load.mails <= 0 || load.letters <= 0) break;
        // Taken for this run. The 5-minute job and somebody who presses Refresh can come at the same moment: one of them reads it.
        const mine = await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE automation_state.value <= ?3 RETURNING key`, 'applydesk-mail:' + box.candidateId, at, due).first();
        if (!mine) continue;
        result.read += 1;
        // The service's own sends first, row by row while a row's worst case still fits; then the Applied roles. Work the budget cut short leaves
        // the mailbox due again, behind the ones that wait longer: hundreds of new emails in one mailbox do not keep the others from being read.
        let complete = true;
        try { if (await jobReadReplies(menv, box.email, 8, meter ? { room, row: APPLYDESK_REPLY_ROW_CALLS } : null)) complete = false; }
        catch (error) { console.error('ApplyJet mailbox read failed:', error?.name || 'Error'); }
        try { if (!await applydeskReadApplied(menv, db, box.candidateId, at, room, load)) complete = false; }
        catch (error) { console.error('ApplyJet mail tracking failed:', error?.name || 'Error'); }
        if (!complete) await stmt(db, 'UPDATE automation_state SET value = ?1, updated_at = ?1 WHERE key = ?2', before, 'applydesk-mail:' + box.candidateId).run();
      }
    }
    if (followDue && !followFirst) await follow();
  } finally { /* nothing to undo: the meter rides on env */ }
  return result;
}

// ---------- Log-in codes for the team member ----------
// A portal (or LinkedIn) sends a one-time code to the customer's job mailbox. The team member who holds the role reads it from there:
// the last 30 minutes of mail from a sender that passes DMARC and is the portal's own domain or a known application system. It is read
// on request and not stored. The customer is never asked for a code (Deepak, 23 Dec 2026: "dont keep this login code"): with no
// connected job mailbox there is no code to read, and the answer says so.
// Only the team member holding a live take on the role, or an owner, can read it; each read is audited without the code
// ("Portal code viewed", or "LinkedIn code shown to <member>" for LinkedIn).
const APPLYDESK_CODE_MAIL_MINUTES = 30;
const APPLYDESK_CODE_MAIL_RESULTS = 5;
const APPLYDESK_CODE_HOSTS = [...APPLYDESK_ATS_HOSTS, 'hire.lever.co']; // known application systems, for any portal
// LinkedIn and Indeed are trusted only for a role on that site. General-purpose hosts never count as a portal: their sign-in mail
// (accounts.google.com...) is for the account, not the employer.
const APPLYDESK_CODE_GENERAL = ['google.com', 'googleusercontent.com', 'microsoft.com', 'microsoftonline.com', 'live.com', 'office.com', 'outlook.com', 'apple.com',
  'icloud.com', 'github.io', 'github.com', 'gmail.com', 'yahoo.com', 'amazon.com', 'amazonaws.com', 'cloudfront.net', 'facebook.com', 'wordpress.com', 'wixsite.com', 'notion.site'];
const APPLYDESK_NO_CODE = 'No code yet. Try again in a minute.';

// The portal whose own mail may carry the code: the role's registrable domain, unless it is a general-purpose host.
function applydeskCodePortal(url) {
  const host = applydeskPortalHost(url);
  return host && !APPLYDESK_CODE_GENERAL.includes(host) ? host : null;
}

// The portal's registrable domain from a match URL (careers.acme.ie -> acme.ie), or null.
function applydeskPortalHost(url) {
  try { return applydeskRegistrable(new URL(url).hostname); } catch { return null; }
}

// A code in the text: 4 to 8 digits, or 6 to 10 letters and digits with at least one digit, shortly after "code",
// "verification", "one-time" or "passcode".
function applydeskExtractCode(...parts) {
  const text = parts.join(' ').replace(/[\u0000-\u001f\u007f]/g, ' ');
  for (const keyword of text.matchAll(/(?:verification|one[- ]time|pass-?code|security code|\bcode\b)/gi)) {
    const after = text.slice(keyword.index + keyword[0].length, keyword.index + keyword[0].length + 60);
    for (const [token] of after.matchAll(/(?<![A-Za-z0-9])[A-Za-z0-9]{4,10}(?![A-Za-z0-9])/g)) {
      if (/^(19|20)\d{2}$/.test(token)) continue;
      if (/^\d{4,8}$/.test(token) || (token.length >= 6 && /\d/.test(token))) return token;
    }
  }
  return null;
}

// Is this mail's sender the portal's own domain or a known application system? Subdomains count; look-alikes do not.
function applydeskCodeSender(domain, portal) {
  const within = (host) => domain === host || domain.endsWith('.' + host);
  return Boolean(portal && within(portal)) || APPLYDESK_CODE_HOSTS.some(within);
}

// The fresh emails of senders that are proven (DMARC) and trusted, newest first: their headers and first words, and nothing else of them. One list and the
// messages. seen: the emails looked at before, which are not opened twice.
async function applydeskProvenMails(env, candidateId, account, { query, most, since, trusted, seen = new Set() }) {
  const found = await jobMailCall(env, candidateId, account, 'messages?' + new URLSearchParams({ q: '-in:sent after:' + Math.floor(since / 1000) + query, maxResults: String(most) }));
  const mails = [];
  for (const stub of (found.messages || []).slice(0, most)) {
    if (!/^[\w-]{3,200}$/.test(stub.id || '') || seen.has(stub.id)) continue;
    const message = await jobMailCall(env, candidateId, account, 'messages/' + encodeURIComponent(stub.id) + '?' + jobMessageMetadata());
    seen.add(stub.id);
    if (message.id !== stub.id || message.labelIds?.some((label) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label))) continue;
    const author = jobHeader(message, 'From').trim();
    const sender = cleanEmail(author.includes('<') ? /<([^<>]+)>$/.exec(author)?.[1] : author);
    const millis = Number(message.internalDate);
    if (!sender || !jobVerifiedSender(message, sender) || !Number.isSafeInteger(millis) || millis < since || millis > Date.now() + 60000) continue;
    const domain = sender.split('@')[1];
    if (trusted(domain)) mails.push({ message, domain, millis });
  }
  return mails.sort((a, b) => b.millis - a.millis);
}
// The newest fresh code in the customer's job mailbox, or null. A handful of Gmail calls: one list (5 results) and the messages. For somebody who
// looks again and again (applydeskCloudCode): the account they have already, and seen.
async function applydeskCodeFromMail(env, candidateId, portal, { since = Date.now() - APPLYDESK_CODE_MAIL_MINUTES * 60000, account = null, seen = new Set() } = {}) {
  account ||= await jobMailboxAccess(env, candidateId);
  if (!account) return null;
  const hosts = [...new Set([portal, ...APPLYDESK_CODE_HOSTS].filter(Boolean))];
  const mails = await applydeskProvenMails(env, candidateId, account, { query: ' subject:(code OR verification OR passcode OR "one-time") {' + hosts.map((host) => 'from:' + host).join(' ') + '}', most: APPLYDESK_CODE_MAIL_RESULTS, since, seen,
    trusted: (domain) => applydeskCodeSender(domain, portal) });
  for (const { message, domain, millis } of mails) {
    const code = applydeskExtractCode(jobHeader(message, 'Subject'), message.snippet || '');
    if (code) return { code, from: domain, receivedAt: new Date(millis).toISOString() };
  }
  return null;
}

// The states in which a log-in code can be read: also while the role waits on the customer for the details of a new account, because
// the portal may send its code in that time.
const APPLYDESK_CODE_STATES = ['needs-person', 'waiting-customer'];
const applydeskWantsCode = (row) => APPLYDESK_CODE_STATES.includes(row.state) && ['code', 'account'].includes(row.reason);

// The team member's read. Order: the role and who is asking, its state, the customer's gate, the job mailbox, then the mail in it.
async function applydeskCodeView(env, user, matchId) {
  const db = env.DB;
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (!(user.isOwner || (!user.isAgent && row.taken_by === user.email && holds(row)))) fail(403, 'Only the team member working on this role, or an owner, can see its log-in code.');
  if (!applydeskWantsCode(row)) fail(409, 'A log-in code can be read only while the role needs a code or a new account.');
  await applydeskRequireEligible(db, user, row.candidate_id);
  const mailbox = await jobMailboxRow(db, row.candidate_id);
  if (!mailbox || mailbox.disconnected_at) fail(409, 'The customer\'s job email is not connected, so there is no code to read. Connect it, or close this role.');
  const match = await stmt(db, 'SELECT url FROM matches WHERE id = ?', matchId).first();
  let found = null;
  try { found = await applydeskCodeFromMail(env, row.candidate_id, applydeskCodePortal(match?.url)); }
  catch (error) {
    console.error('ApplyJet code read failed:', error?.name || 'Error');
    fail(502, 'The mailbox could not be read. Try again in a minute.');
  }
  if (!found) fail(404, APPLYDESK_NO_CODE);
  const action = /(^|\.)linkedin\.com$/.test(found.from) ? 'LinkedIn code shown to ' + user.email : 'Portal code viewed';
  // Audited first: when the audit cannot be written the code is not given out.
  await batch(db, [trackActivity(db, 'staff', user, action, row.candidate_id, now(), { details: { host: applydeskPortalHost(match?.url) } })]);
  return json(found);
}

// ---------- Health and the team's digest (hardening G5, G7, G10, G20) ----------
// All of it rides on the 5-minute automations tick (automations.mjs) and keeps its state in automation_state:
//   watchdog       no sign of the tool while a customer is running (engineLife, engine-link.mjs): one owner task, one open at a time.
//   mailbox health a disconnected job mailbox (an auth error on read marks it): the control shows "Reconnect job email", the customer
//                  gets an email at once, after 3 days and after 10 days, and then no more (applydesk-mbox:<customer> is the time of the last one,
//                  never two in 24 hours), the owner one task for each disconnect. It was one every day without an end (QA 30 Dec 2026).
//   needs digest   one team email an hour listing the new Needs a person items (the per-item staff tasks stay, without their own email);
//                  a code item says "Live: open it now", because a code runs out in minutes.
//   Stopped role   the customer stops a role that is not applied yet (POST /api/me/applications/stop).
const APPLYDESK_WATCH_TITLE = 'ApplyJet cloud run has stopped';
const APPLYDESK_MBOX_HOURS = 24;
const APPLYDESK_MBOX_REMIND = [3, 10]; // days after the disconnect
const APPLYDESK_DIGEST_HOURS = 1;
const APPLYDESK_DIGEST_ITEMS = 25;
const APPLYDESK_RECONNECT = 'Reconnect job email';

async function applydeskWatchdog(env, at = now()) {
  const db = env.DB;
  const life = await engineLife(db, at);
  // Heard of again: the task is over. Left open, it would keep the next stop without one.
  if (!life.late) { if (life.running) await stmt(db, "UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1 WHERE status IN ('todo', 'doing', 'waiting') AND title IN (?2, ?3) AND created_by = 'applydesk'", at, ...applydeskBothNames(APPLYDESK_WATCH_TITLE)).run(); return false; }
  await applydeskOwnerTask(env, db, at, APPLYDESK_WATCH_TITLE, `The tool that finds roles and writes CVs was last heard of on ${life.last.slice(0, 16).replace('T', ' ')} UTC, and ${life.running} customer${life.running === 1 ? ' waits' : 's wait'} for it. `
    + life.help + ' This task closes itself when the tool is heard of again. Roles already found still wait in the Apply queue: ' + automationOrigin(env) + '/staff#apply-queue');
  return true;
}

// A customer email that did not go is counted per customer and period; after 3 tries the period is stamped as done, so one
// customer whose mail keeps failing never holds the front of the list (one customer is handled per tick).
async function applydeskTried(db, key, at) {
  const tried = await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, '1', ?2)
    ON CONFLICT(key) DO UPDATE SET value = CAST(automation_state.value AS INTEGER) + 1, updated_at = excluded.updated_at RETURNING value`, key, at).first();
  if (Number(tried?.value) < APPLYDESK_TRIES) return false;
  await stmt(db, 'DELETE FROM automation_state WHERE key = ?', key).run();
  return true;
}
const applydeskStampState = (db, key, value, at) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, key, value, at).run();

const APPLYDESK_RECONNECT_TASK = 'ApplyJet: reconnect job email for ';
// The one task for the lead about a mailbox that does not reach us any more: one for each time it stopped, whoever sees it first.
const applydeskReconnectTask = (env, db, at, row) => applydeskKeyedTask(env, db, at, 'applydesk-mbox-task:' + row.candidateId + ':' + row.disconnectedAt, (APPLYDESK_RECONNECT_TASK + row.customer).slice(0, 160),
  `The job email of ${row.customer} (customer ID ${row.candidateId}) is disconnected, so ApplyJet cannot read employer replies. An email asks them to connect it again. When it does not help: Customers, Account, "Job mailbox", "Send again". This task closes by itself when a Gmail is connected.`, todayInDublin(), { customer: row.candidateId });

// Customers whose ApplyJet is running and whose job mailbox is disconnected. Returns how many were handled.
async function applydeskMailboxHealth(env, at = now(), { limit = 3 } = {}) {
  const db = env.DB;
  const rows = await all(stmt(db, `SELECT b.candidate_id AS candidateId, b.connected_at AS connectedAt, b.disconnected_at AS disconnectedAt, c.email, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer,
      s.value AS mailed, EXISTS (SELECT 1 FROM service_mail m WHERE m.id = 'reconnect-' || b.candidate_id || '-' || b.connected_at) AS noticed
    FROM job_mailboxes b JOIN applydesk_autopilot a ON a.candidate_id = b.candidate_id AND a.running = 1 JOIN candidates c ON c.id = b.candidate_id
    ${CUSTOMER_NAME_JOINS} LEFT JOIN automation_state s ON s.key = 'applydesk-mbox:' || b.candidate_id
    WHERE b.disconnected_at IS NOT NULL AND (s.value IS NULL OR s.value <= ?1) AND NOT ${CONNECT_TEAM_ENDED('b')}
      AND NOT (COALESCE(s.value, '') >= b.disconnected_at AND ${CONNECT_OWN_ENDED('b')})
      AND (s.value IS NULL OR s.value < b.disconnected_at OR ${APPLYDESK_MBOX_REMIND.map((days) => { const due = `strftime('%Y-%m-%dT%H:%M:%fZ', b.disconnected_at, '+${days} days')`; return `(s.value < ${due} AND ${due} <= ?3)`; }).join(' OR ')})
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = b.candidate_id)
    ORDER BY b.disconnected_at, b.candidate_id LIMIT ?2`, applydeskHoursAgo(at, APPLYDESK_MBOX_HOURS), limit, at));
  for (const row of rows) {
    try {
      await applydeskReconnectTask(env, db, at, row);
      // The first email of a disconnect is the one the mailbox code already queued (service_mail 'reconnect'); later ones come from here.
      const send = !(row.noticed && !row.mailed), link = send ? await connectAgainLink(env, row.candidateId, 'reconnect-' + row.candidateId + '-' + at, at) : '';
      if (send && !await applydeskCustomerMail(env, 'applydesk-mbox:' + row.candidateId + ':' + at, row.email, 'Reconnect your job email',
        'We can no longer read your job email, so we cannot see replies from employers.\n\nPlease reconnect it ' + (link ? 'with this link: ' + link : 'in your GradHarbour dashboard, under Details: ' + automationOrigin(env) + '/dashboard#profile')
        + '\n\nIt takes about a minute.' + customerSignOff())) {
        if (await applydeskTried(db, 'applydesk-mbox-try:' + row.candidateId + ':' + row.disconnectedAt, at)) await applydeskStampState(db, 'applydesk-mbox:' + row.candidateId, at, at);
        continue;
      }
      await applydeskStampState(db, 'applydesk-mbox:' + row.candidateId, at, at);
    } catch (error) { console.error('ApplyJet mailbox health failed:', error?.name || 'Error');
      if (await applydeskTried(db, 'applydesk-mbox-try:' + row.candidateId + ':' + row.disconnectedAt, at).catch(() => false)) await applydeskStampState(db, 'applydesk-mbox:' + row.candidateId, at, at).catch(() => {});
    }
  }
  return rows.length;
}

// The email that lists the Needs a person items that arrived since the last one: to the person who has each role, at most one an hour
// (workNeedsDigest, team-work.mjs). The tasks are made as each item arrives (applydeskNotifyNeedsPerson); this is the only team email for them.
function applydeskDigestMail(env, rows) {
  const lines = rows.map((row) => `- ${row.company}: ${row.role} for ${row.customer} (${APPLYDESK_REASON_TEXT[row.reason] || row.reason})`
    + (row.reason === 'code' ? ' - Live: open it now, the code runs out in minutes' : ''));
  return [`ApplyJet: ${rows.length} ${rows.length === 1 ? 'item needs' : 'items need'} a person`, `${rows.length} new ${rows.length === 1 ? 'item needs' : 'items need'} a person:\n\n${lines.join('\n')}\n\n`
    + (rows.length >= APPLYDESK_DIGEST_ITEMS ? 'There may be more: the rest come in the next digest.\n\n' : '') + 'Open the Apply queue: ' + automationOrigin(env) + '/staff#apply-queue'];
}

// ---- Codes never go into messages ----
// The team never needs a code from the customer. A support message that looks like one is refused, not saved; an inbound email from a customer (server/support-inbox.mjs) is kept as rejected with no body.
const APPLYDESK_CODE_WORDS = /\b(?:code|otp|passcode|pin|2fa|verification|one[- ]time)\b/i;
const APPLYDESK_CODE_TOKEN = /(?<![\w-])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{4,10}(?![\w-])|(?<!\d)\d{3}[ -]\d{3}(?!\d)/g;
const applydeskYear = (value) => /^(?:19|20)\d\d$/.test(value);
function applydeskLooksLikeCode(text) {
  const value = String(text || '');
  const tokens = [...value.matchAll(APPLYDESK_CODE_TOKEN)].map((found) => found[0]).filter((token) => !applydeskYear(token));
  return (tokens.length > 0 && APPLYDESK_CODE_WORDS.test(value)) || /^\s*(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{4,10}\s*$/.test(value) && !applydeskYear(value.trim());
}
const APPLYDESK_NO_CODES_IN_MESSAGES = 'Please do not send log-in codes in messages. We never need one from you. Your message was not saved.';
