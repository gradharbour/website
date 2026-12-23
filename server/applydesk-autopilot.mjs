// Apply Desk autopilot switch (spec 2026-12-13-apply-desk-autopilot-design.md): one row per customer in
// applydesk_autopilot says whether the autopilot runs for them and how many applications a day it may send. The team
// starts and pauses it from the customer file; nothing starts unless the customer is ready (a CV, the application
// service on with the customer's consents, a live paid service that covers applying, and target roles and locations).
// Routes (staff need 'ops': owners and admins):
//   GET /api/staff/candidates/:id/autopilot    -> { autopilot: autopilotState }
//   PUT /api/staff/candidates/:id/autopilot    body { action: 'start' | 'pause' | 'cap', version, dailyCap? } -> { autopilot }
//   GET|PUT /api/staff/applydesk/settings      owner, parallel (owners change them; 'ops' reads) -> { settings, version }
//   POST /api/staff/apply-queue/:matchId/decide body { decision: 'approve' | 'decline', reason? } -> { match, already? }; a decline needs a reason
//        (APPLYDESK_DECLINE_REASONS in applydesk-forms.mjs), kept on the match so the cloud run ranks similar roles lower (audit item 56)
//   GET  /api/staff/apply-queue/results          results by source and job-site system, recent roles (RESULTS_DAYS, applydesk-forms.mjs)
//   GET  /api/staff/apply-queue?state=          -> { items: [{ matchId, candidateId, customer, company, role, state, reason, route, note, cvId, waitedHours, takenBy }], counts }
//   POST /api/staff/apply-queue/:matchId/take    a take lasts 2 hours; one holder at a time -> { item }
//   POST /api/staff/apply-queue/:matchId/release the holder (or an owner) gives it back -> { item }
//   POST /api/staff/apply-queue/:matchId/code   the team member who holds the role (or an owner) reads a log-in code -> { code, from, receivedAt } (see "Log-in codes" at the end)
//   POST /api/me/applydesk/code                  body { matchId, code } the customer's one-time code for the team (kept 10 minutes in the cache, never in D1)
//   POST /api/staff/apply-queue/:matchId/move    body { to, reason?, note?, customerNote?, askCustomer? } the state moves in QUEUE_MOVES; moving needs your live take (owners and agents are exempt) -> { item }
//   POST /api/staff/apply-queue/:matchId/open   the team saw the posting still open (counts for 24 hours; a take needs it) -> { item }
//   GET  /api/staff/apply-queue/:matchId/pack    the holder of the take (or an owner) reads the apply pack, which also renews the take -> { pack }
// move to 'applied' also needs proof: { confirmation } (a number) or { screenSeen: true } (the mail tick then looks for the portal's email).
// note is for the team only; customerNote (up to 500 characters, only with askCustomer) is the one line the customer reads in the email.
// A role entering Needs a person makes one task and email for the owner; askCustomer (only with to: 'waiting-customer') emails the
// customer and puts a notice on their dashboard; applydeskReminders (run by the 5-minute automations tick) sends the time-limit reminders.
// The team always decides roles (approve or decline) in Ready to decide; the customer never does, and no consent or setting is needed for that.
// version is the row's version as last read (0 when the customer has no row yet); a stale version is refused.
// Every staff action (take, move, decide, Start) first asks applydeskEligible; the system and agents are not gated. Decline and Close stay
// open to the person who holds the role and to owners (mayClearBlocked).
const AUTOPILOT_STALE = 'Someone else changed Apply Desk for this customer. Reload to see it.';
const AUTOPILOT_DEFAULT_CAP = 12; // 10 to 15 a day is the target (master prompt, Phase 0). The column default in live migration 0032 stays 8, so inserts always pass this value.
const SETTINGS_STALE = 'Someone else changed the Apply Desk settings. Reload to see them.';

// Rows of the customers asked about, whose ids are bound as one JSON list (D1 allows 100 bound values in a query).
const CUSTOMERS_ASKED = 'candidate_id IN (SELECT value FROM json_each(?))';

// ---------- Eligibility gate (hardening G1, G13, G18) ----------
const BLOCK_PAUSED = 'Apply Desk is paused for this customer.';
const BLOCK_ENDED = 'This customer\'s service has ended.';
const BLOCK_WITHDREW = 'The customer withdrew permission to apply.';
const BLOCK_SERVICE_PAUSED = 'The customer\'s applications are paused.';
const BLOCK_NO_PERMISSION = 'The customer has not given permission to apply yet.';
const BLOCK_EXPIRED = 'The customer\'s permission to work has expired. Ask them to update it.';
const BLOCK_DELETING = 'This customer asked for their data to be deleted.';
const BLOCK_NOT_LIVE = 'The new public wording is not live yet.';

// The right-to-work date (profile_json.visaExpiry, an ISO date) is past when it is before today in Dublin. No date: not expired.
function applydeskVisaExpired(profileJson) {
  let profile = {};
  try { profile = JSON.parse(profileJson || '{}') || {}; } catch { profile = {}; }
  const value = typeof profile.visaExpiry === 'string' ? profile.visaExpiry.trim() : '';
  return /^\d{4}-\d{2}-\d{2}/.test(value) && value.slice(0, 10) < todayInDublin();
}

// May the team act for this customer now? { ok, reason }. The reasons are the exact texts the routes return in a 409, in this order:
// deletion, permission, service, right to work, paused.
// A job-board role (LinkedIn, Indeed, Glassdoor) needs no extra consent: the founder removed the account-access gate on 15 Dec 2026
// (spec 2026-12-15-apply-desk-connections-design.md); the team runs the customer's job accounts. Software still never applies there.
const applydeskEligible = async (db, candidateId) => (await applydeskEligibleFor(db, [candidateId])).get(candidateId);

// The same answer for many customers (the Apply queue) in one database call, however many there are: a Map of customer id to { ok, reason }.
async function applydeskEligibleFor(db, candidateIds) {
  const ids = [...new Set(candidateIds)];
  if (!ids.length) return new Map();
  const asked = JSON.stringify(ids);
  const { list } = readTogether(db);
  const [autos, permissions, services, deletions] = await Promise.all([
    list(`SELECT candidate_id AS id, running, started_at FROM applydesk_autopilot WHERE ${CUSTOMERS_ASKED}`, asked),
    list(`SELECT candidate_id AS id, mode, profile_json FROM application_permissions WHERE ${CUSTOMERS_ASKED}`, asked),
    list(`SELECT candidate_id AS id, service FROM customer_services WHERE ${CUSTOMERS_ASKED} AND removed_at IS NULL AND expires_on >= ?`, asked, todayInDublin()),
    list(`SELECT candidate_id AS id FROM service_deletion_requests WHERE ${CUSTOMERS_ASKED}`, asked),
  ]);
  const by = (rows) => new Map(rows.map((row) => [row.id, row]));
  const [autoBy, permissionBy] = [by(autos), by(permissions)];
  const deleting = new Set(deletions.map((row) => row.id));
  const covered = new Set(services.filter((live) => AGENT_STAGE_SERVICES.apply.includes(live.service)).map((live) => live.id));
  const reasonFor = (id) => {
    const permission = permissionBy.get(id);
    const row = autoBy.get(id);
    if (deleting.has(id)) return BLOCK_DELETING;
    // Never given, paused and withdrawn are three different things to put right, so each says which it is (QA 23 Dec 2026).
    if (!permission) return BLOCK_NO_PERMISSION;
    if (permission.mode !== 'active') return permission.mode === 'paused' ? BLOCK_SERVICE_PAUSED : BLOCK_WITHDREW;
    if (!covered.has(id)) return BLOCK_ENDED;
    if (applydeskVisaExpired(permission.profile_json)) return BLOCK_EXPIRED;
    if (row && row.running !== 1 && row.started_at) return BLOCK_PAUSED;
    return null;
  };
  return new Map(ids.map((id) => {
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

// The owner's Apply Desk settings (crm_settings 'applydesk'). parallel is how many customers one cloud run works on at once.
async function applydeskSettings(db) {
  const saved = await crmSetting(db, 'applydesk');
  const parallel = Number.isInteger(saved.parallel) && saved.parallel >= 1 && saved.parallel <= 8 ? saved.parallel : 4;
  return { owner: typeof saved.owner === 'string' && saved.owner ? saved.owner : null,
    accountAccessLive: saved.accountAccessLive === true, parallel, cloudLive: saved.cloudLive === true, ownerWhatsapp: typeof saved.ownerWhatsapp === 'string' && saved.ownerWhatsapp ? saved.ownerWhatsapp : null };
}

// What stops a customer starting, in plain words, and the state name. Shared by the one-customer view and the Customers list.
function autopilotAssess({ row, cv, permission, deletion, liveApply }) {
  const missing = [];
  let state = null;
  const block = (value, text) => { state ||= value; missing.push(text); };
  if (!cv) block('missing-cv', 'The customer\'s CV is not uploaded.');
  if (!permission || permission.mode !== 'active') block('needs-consent', 'The application service is not on, or the customer has not agreed to it.');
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

// state: ready | missing-cv | needs-consent | no-facts | running | paused | service-ended. missing lists, in plain words,
// what stops it from starting.
async function autopilotState(db, env, candidateId) {
  const [row, cv, permission, services, deletion, mailbox, settings, lastRun] = await Promise.all([
    stmt(db, 'SELECT * FROM applydesk_autopilot WHERE candidate_id = ?', candidateId).first(),
    getCv(db, candidateId),
    stmt(db, 'SELECT mode, profile_json FROM application_permissions WHERE candidate_id = ?', candidateId).first(),
    agentLiveServices(db, candidateId),
    stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', candidateId).first(),
    jobMailboxRow(db, candidateId),
    applydeskSettings(db),
    stmt(db, 'SELECT finished_at AS finishedAt, found, built, avg_ats AS avgAts FROM applydesk_runs WHERE candidate_id = ? ORDER BY finished_at DESC LIMIT 1', candidateId).first(),
  ]);
  const { state, missing } = autopilotAssess({ row, cv, permission, deletion, liveApply: services.some((live) => AGENT_STAGE_SERVICES.apply.includes(live.service)) });
  const visaExpired = Boolean(permission && applydeskVisaExpired(permission.profile_json));
  return { state, running: row?.running === 1, lastRun: lastRun || null, missing, visaExpired, dailyCap: row?.daily_cap ?? AUTOPILOT_DEFAULT_CAP, version: row?.version ?? 0,
    mailbox: Boolean(mailbox && !mailbox.disconnected_at), mailboxReconnect: Boolean(mailbox?.disconnected_at), mailboxAction: mailbox?.disconnected_at ? APPLYDESK_RECONNECT : null };
}

async function autopilotSave(request, env, user, id) {
  const db = env.DB;
  if (!await stmt(db, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
  const data = await readJson(request, 2000);
  if (!['start', 'pause', 'cap'].includes(data.action)) fail(422, 'Choose start, pause or cap.');
  if (!Number.isSafeInteger(data.version) || data.version < 0) fail(422, 'Send the version you last saw.');
  if (data.action === 'cap' && (!Number.isInteger(data.dailyCap) || data.dailyCap < 1 || data.dailyCap > 20)) fail(422, 'Choose a daily cap from 1 to 20.');
  const before = await autopilotState(db, env, id);
  if (data.version !== before.version) fail(409, AUTOPILOT_STALE);
  if (data.action === 'start' && before.visaExpired) fail(409, BLOCK_EXPIRED);
  if (data.action === 'start' && !['ready', 'paused'].includes(before.state)) {
    fail(409, before.state === 'running' ? 'Apply Desk is already running for this customer.' : 'Apply Desk cannot start yet: ' + before.missing.join(' '));
  }
  const at = now();
  const running = data.action === 'start' ? 1 : data.action === 'pause' ? 0 : (await stmt(db, 'SELECT running FROM applydesk_autopilot WHERE candidate_id = ?', id).first())?.running ?? 0;
  const cap = data.action === 'cap' ? data.dailyCap : before.dailyCap;
  const label = { start: 'Apply Desk started', pause: 'Apply Desk paused', cap: 'Apply Desk daily cap set to ' + cap }[data.action];
  user.tracked = true;
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(candidate_id) DO UPDATE SET running = excluded.running, daily_cap = excluded.daily_cap, started_at = COALESCE(applydesk_autopilot.started_at, excluded.started_at), version = applydesk_autopilot.version + 1,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at WHERE applydesk_autopilot.version = ? RETURNING version`,
      id, running, cap, data.action === 'start' ? at : null, user.email, at, data.version),
    auditStaff(db, user, label, id, at, true),
  ]);
  if (!saved.results?.length) fail(409, AUTOPILOT_STALE);
  if (data.action === 'start') await applydeskQueueWaiting(db, id, at);
  // The customer is told when Apply Desk is switched on or off (not for a cap change); a mail that fails is logged and never undoes it.
  // A pause is told only once it has lasted APPLYDESK_PAUSE_MAIL_MINUTES (the automations tick sends it, applydeskPauseMails), so
  // a short pause by the team sends no "paused" and "started" pair (audit 17 Dec 2026: two emails 5 seconds apart). A start
  // after such a short pause sends nothing either: the customer was never told of the pause.
  if (data.action === 'pause' && before.running) {
    await run(stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, APPLYDESK_PAUSE_MAIL + id, String(saved.results[0].version), at));
  }
  if (data.action === 'start' && !before.running) {
    const [untold] = await batch(db, [stmt(db, 'DELETE FROM automation_state WHERE key = ? RETURNING key', APPLYDESK_PAUSE_MAIL + id)]);
    const customer = untold.results?.length ? null : await stmt(db, 'SELECT email FROM candidates WHERE id = ?', id).first();
    if (customer) await applydeskCustomerMail(env, 'applydesk-switch:' + id + ':' + saved.results[0].version, customer.email, 'Application Support has started for you',
      'Application Support is now on for you. Our team looks for roles that fit and prepares your applications, and you can see them in your dashboard.\n\nIf a role is not for you, choose "Not for me" on your dashboard before it is applied.'
      + '\n\nYour dashboard: ' + automationOrigin(env) + '/dashboard' + customerSignOff());
  }
  return json({ autopilot: await autopilotState(db, env, id) });
}

// The "paused" email, from the automations tick, for a pause that has lasted APPLYDESK_PAUSE_MAIL_MINUTES and is still on.
const APPLYDESK_PAUSE_MAIL = 'applydesk-pause-mail:';
const APPLYDESK_PAUSE_MAIL_MINUTES = 10;
async function applydeskPauseMails(env, at = now(), { limit = 2 } = {}) {
  const db = env.DB;
  const rows = await all(stmt(db, `SELECT s.key, s.value, c.id, c.email FROM automation_state s
    JOIN candidates c ON c.id = substr(s.key, ${APPLYDESK_PAUSE_MAIL.length + 1}) JOIN applydesk_autopilot a ON a.candidate_id = c.id
    WHERE s.key >= ?1 AND s.key < ?2 AND s.updated_at <= ?3 AND a.running = 0 ORDER BY s.updated_at LIMIT ?4`,
  APPLYDESK_PAUSE_MAIL, APPLYDESK_PAUSE_MAIL.slice(0, -1) + ';', new Date(Date.parse(at) - APPLYDESK_PAUSE_MAIL_MINUTES * 60000).toISOString(), limit));
  let sent = 0;
  for (const row of rows) {
    const ok = await applydeskCustomerMail(env, 'applydesk-switch:' + row.id + ':' + row.value, row.email, 'Application Support is paused for you',
      'Application Support is paused for you. No new roles are prepared or applied for until it is switched on again. Applications already sent stay as they are.'
      + '\n\nYour dashboard: ' + automationOrigin(env) + '/dashboard' + customerSignOff());
    if (ok || await applydeskTried(db, 'applydesk-pause-mail-try:' + row.id, at)) await run(stmt(db, 'DELETE FROM automation_state WHERE key = ? AND value = ?', row.key, row.value));
    if (ok) sent += 1;
  }
  return sent;
}

// Matches synced while the autopilot was off never got a queue row (a re-sent record stops at the ledger): queue each pending, open match
// without an application now, on every start or resume. Same 90-day duplicate rule as an arriving match: a duplicate is closed, or only
// marked when a team member had added it by hand (addMatch); an existing row is never changed.
// Everything is read once, compared here and written together: three database calls however many roles wait. One role at a time took
// four calls each, so a dozen waiting roles went past the 50 a request may make and Start failed half way (QA 23 Dec 2026).
const APPLYDESK_WAITING_ROLES = 300;
async function applydeskQueueWaiting(db, candidateId, at) {
  const { list } = readTogether(db);
  const [waiting, before, chosen] = await Promise.all([
    list(`SELECT m.id, m.company, m.role, m.url FROM matches m WHERE m.candidate_id = ? AND m.decision = 'pending' AND m.closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = m.id)
      ORDER BY m.created_at, m.id LIMIT ${APPLYDESK_WAITING_ROLES}`, candidateId),
    applydeskJobsBefore(list, candidateId, '', at),
    list("SELECT subject_id AS id FROM staff_activity WHERE candidate_id = ? AND actor_kind = 'staff' AND action = 'Match added'", candidateId),
  ]);
  if (!waiting.length) return;
  const byHand = new Set(chosen.map((row) => row.id));
  const rows = waiting.map((job) => {
    const own = applydeskJobKeys(job);
    const duplicate = applydeskDuplicateIn(own, before);
    // A role queued here counts at once: a later twin in the same list is the duplicate.
    if (!duplicate) before.open.push(own);
    if (duplicate && !byHand.has(job.id)) return { id: job.id, state: 'closed', note: applydeskDuplicateNote(duplicate) };
    return { id: job.id, state: 'ready-to-decide', note: duplicate ? applydeskLooksDuplicate(duplicate) : null };
  });
  const [saved] = await batch(db, [stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at)
    SELECT json_extract(value, '$.id'), ?2, json_extract(value, '$.state'), json_extract(value, '$.note'), ?3, ?3
    FROM json_each(?1) WHERE true ON CONFLICT(match_id) DO NOTHING RETURNING match_id`, JSON.stringify(rows), candidateId, at)]);
  const added = new Set((saved.results || []).map((row) => row.match_id));
  const dropped = rows.filter((row) => row.state === 'closed' && added.has(row.id));
  if (dropped.length) await batch(db, dropped.map((row) => trackActivity(db, 'system', applydeskSystem(), 'Apply Desk dropped a role: duplicate', row.id, at, { candidateId })));
}

// The people who can own the Apply queue: a bookings-only person cannot open it, so their tasks and emails would reach nobody who can act.
const applydeskOwnerChoices = async (env) => (await crmTeam(env)).filter((person) => person.role !== 'bookings').map((person) => person.email);

// Owner-only Apply Desk settings, saved under crm_settings 'applydesk'. version is the row's updated_at ('' before the first save).
async function applydeskSettingsView(env) {
  const row = await stmt(env.DB, "SELECT updated_at AS updatedAt FROM crm_settings WHERE key = 'applydesk'").first();
  return json({ settings: await applydeskSettings(env.DB), version: row?.updatedAt ?? '', team: await applydeskOwnerChoices(env) });
}

// The settings as the audit keeps them: the switches and numbers, and only whether the owner's WhatsApp number is set (never the number).
const applydeskSettingsLog = (value) => ({ owner: value.owner, accountAccessLive: value.accountAccessLive, cloudLive: value.cloudLive, parallel: value.parallel, ownerWhatsapp: Boolean(value.ownerWhatsapp) });

async function applydeskSettingsSave(request, env, user) {
  const data = await readJson(request, 2000);
  if (data.owner !== null && typeof data.owner !== 'string') fail(422, 'Choose a team member as the Apply Desk owner, or none.');
  const owner = data.owner === null ? null : cleanEmail(data.owner);
  if (owner !== null && !(await applydeskOwnerChoices(env)).includes(owner)) fail(422, 'Choose an owner or an admin of the team as the Apply Desk owner.');
  if (!Number.isInteger(data.parallel) || data.parallel < 1 || data.parallel > 8) fail(422, 'Parallel customers must be a whole number from 1 to 8.');
  if (data.version !== undefined && typeof data.version !== 'string') fail(422, 'Send the version you last saw.');
  if (data.accountAccessLive !== undefined && typeof data.accountAccessLive !== 'boolean') fail(422, 'Account access must be on or off.');
  // Left out, the wording keeps its current state, so older clients cannot switch it off by accident.
  const accountAccessLive = data.accountAccessLive ?? (await applydeskSettings(env.DB)).accountAccessLive;
  // Cloud applying (applydesk-cloud.mjs): off until an owner switches it on; the owner's own WhatsApp number gets the phone alerts.
  if (data.cloudLive !== undefined && typeof data.cloudLive !== 'boolean') fail(422, 'Cloud applying must be on or off.');
  let ownerWhatsapp = (await applydeskSettings(env.DB)).ownerWhatsapp;
  if (data.ownerWhatsapp !== undefined) {
    ownerWhatsapp = data.ownerWhatsapp === null || data.ownerWhatsapp === '' ? null : waClean(data.ownerWhatsapp);
    if (data.ownerWhatsapp !== null && data.ownerWhatsapp !== '' && !ownerWhatsapp) fail(422, 'Enter the WhatsApp number with its country code.');
  }
  const before = await applydeskSettings(env.DB);
  const cloudLive = data.cloudLive ?? (await applydeskSettings(env.DB)).cloudLive;
  const value = { owner, accountAccessLive, parallel: data.parallel, cloudLive, ownerWhatsapp };
  const at = now();
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', ?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      WHERE ?4 IS NULL OR crm_settings.updated_at = ?4 RETURNING key`, JSON.stringify(value), user.email, at, data.version ?? null),
    trackActivity(env.DB, 'staff', user, 'Changed Apply Desk settings', 'applydesk', at, { afterWrite: true, details: { before: applydeskSettingsLog(before), after: applydeskSettingsLog(value) } }),
  ]);
  if (!saved.results?.length) fail(409, SETTINGS_STALE);
  return applydeskSettingsView(env);
}

// Saying no harms nobody: a role of a customer the team may not act for now (paused, no permission, service ended) can still be
// declined or closed by an owner or by the person who holds it, so it does not stay in the queue for ever. Anyone else gets the reason,
// and nobody touches a customer who is being deleted.
const mayClearBlocked = (user, row, reason) => reason !== BLOCK_DELETING && Boolean(user.isOwner || (row.taken_by === user.email && holds(row)));

// The team approves or declines a role in Ready to decide. The first decision wins (applyMatchDecision); the second person gets
// { already: true }. Approve needs a customer the team may act for now; for Decline see mayClearBlocked.
async function applydeskTeamDecide(request, env, user, matchId) {
  const db = env.DB;
  const data = await readJson(request, 2000);
  if (data.decision !== 'approve' && data.decision !== 'decline') fail(422, 'Choose approve or decline.');
  if (data.decision === 'decline' && (typeof data.reason !== 'string' || !Object.hasOwn(APPLYDESK_DECLINE_REASONS, data.reason))) fail(422, 'Say why: ' + Object.keys(APPLYDESK_DECLINE_REASONS).join(', ') + '.');
  const row = await stmt(db, `SELECT m.candidate_id AS candidateId, m.review_cv_id AS reviewCvId, q.reason, q.taken_by, q.taken_at
    FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE m.id = ?`, matchId).first();
  if (!row) fail(404, 'This role is not in the Apply queue.');
  const approve = data.decision === 'approve';
  const gate = user.isAgent ? { ok: true } : await applydeskEligible(db, row.candidateId);
  if (!gate.ok && (approve || !mayClearBlocked(user, row, gate.reason))) fail(409, gate.reason);
  if (approve && !row.reviewCvId) fail(409, 'This role has no tailored CV to review yet.');
  const { match, won } = await applyMatchDecision(db, row.candidateId, matchId, approve ? 'approved' : 'declined', approve ? row.reviewCvId : '', user.email,
    (at) => [auditStaff(db, user, 'Apply Desk team ' + (approve ? 'approved' : 'declined') + ' a role', row.candidateId, at, true),
      ...(gate.ok ? [] : [auditStaff(db, user, 'Apply Desk declined a role after the block: ' + gate.reason, row.candidateId, at, true)]),
      // The reason stays with the match for the team and the cloud run only; the customer's pages never show it. It is saved with the
      // decision, after the log rows (each needs the row before it), because a declined role is never asked for its reason again.
      ...(approve ? [] : [stmt(db, "UPDATE matches SET decline_reason = ? WHERE id = ? AND decision = 'declined' AND decided_at = ? AND decline_reason IS NULL", data.reason, matchId, at)])]);
  // A role that was blocked before its CV was replaced goes back to Needs a person: it needs a new task, the first one was finished.
  if (won && approve) {
    try {
      const blocked = await stmt(db, "SELECT * FROM applydesk_queue WHERE match_id = ? AND state = 'needs-person'", matchId).first();
      if (blocked) await applydeskNotifyNeedsPerson(db, env, blocked, true);
    } catch (error) { console.error('Apply Desk notification failed:', error?.name || 'Error'); } // the decision is saved
  }
  return won ? json({ match }) : json({ match, already: true });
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

const QUEUE_ITEM = `SELECT q.match_id AS matchId, q.candidate_id AS candidateId, COALESCE(${CUSTOMER_NAME}, c.email) AS customer, m.company, m.role, q.state, q.reason, q.route, m.url AS jobUrl, q.note,
    m.review_cv_id AS cvId, q.state_at AS stateAt, CASE WHEN q.taken_at > ?1 THEN q.taken_by END AS takenBy, o.updated_at AS openCheckedAt, o.value AS openCheckedBy,
    CASE WHEN EXISTS (SELECT 1 FROM automation_state sa WHERE sa.key = 'applydesk-self-applied:' || q.match_id) THEN 'customer' END AS appliedBy,
    CASE WHEN m.withdrawn_at IS NOT NULL THEN 'customer' WHEN m.decision = 'declined' THEN 'team' WHEN m.closed_at IS NOT NULL THEN 'employer' END AS stoppedBy
  FROM applydesk_queue q JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id ${CUSTOMER_NAME_JOINS}
  LEFT JOIN automation_state o ON o.key = 'applydesk-open:' || q.match_id
  WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id)`;

function queueItem(row) {
  const { stateAt, jobUrl, appliedBy, ...item } = row;
  if (applydeskIsBoard(item.route, jobUrl)) item.route = 'job-board';
  // appliedBy: 'customer' only on a role the person applied to on their own (agents.mjs, QA G14).
  if (appliedBy) item.appliedBy = appliedBy;
  const dropped = row.state === 'closed' && /^Dropped: duplicate\./.test(row.note || '') ? 'duplicate' : null;
  return { ...item, dropped, postingOpen: Boolean(row.openCheckedAt && row.openCheckedAt > openCutoff()), waitedHours: Math.max(0, Math.round((Date.now() - Date.parse(stateAt)) / 360000) / 10) };
}

// blocked: why the team cannot act on the item now (the same text a 409 would carry), or null; the page hides the buttons.
async function queueBlocked(db, items) {
  const eligible = await applydeskEligibleFor(db, items.map((item) => item.candidateId));
  // A role still open in the queue although it was stopped (rows from before QA 23 Dec 2026) says so; its holder or an owner can close it.
  return items.map(({ stoppedBy, ...item }) => ({ ...item, blocked: (QUEUE_OPEN.includes(item.state) && APPLYDESK_STOPPED[stoppedBy])
    || (eligible.get(item.candidateId)?.reason ?? null) }));
}

// At most 500 roles. Which ones, when there are more: open work first (a person needed, then the longest waiting), then the newest
// finished roles. By age alone, old closed roles took every place and new roles were counted but never listed (QA 23 Dec 2026).
async function applydeskQueueList(db, state) {
  if (state !== null && !QUEUE_STATES.includes(state)) fail(422, 'Choose a queue state: ' + QUEUE_STATES.join(', ') + '.');
  const [rows, counted] = await Promise.all([
    all(stmt(db, QUEUE_ITEM + ` AND q.match_id IN (SELECT l.match_id FROM applydesk_queue l WHERE (?2 IS NULL OR l.state = ?2)
        AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = l.candidate_id)
      ORDER BY CASE l.state WHEN 'needs-person' THEN 0 WHEN 'applied' THEN 2 WHEN 'reply' THEN 2 WHEN 'closed' THEN 3 ELSE 1 END,
        CASE WHEN l.state IN ('applied', 'reply', 'closed') THEN l.state_at END DESC, l.state_at, l.match_id LIMIT 500)
      ORDER BY CASE q.state WHEN 'needs-person' THEN 0 ELSE 1 END, q.state_at ASC, q.match_id`, takeCutoff(), state)),
    all(stmt(db, `SELECT q.state, COUNT(*) AS n FROM applydesk_queue q WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id) GROUP BY q.state`)),
  ]);
  const counts = Object.fromEntries(QUEUE_STATES.map((name) => [name, 0]));
  for (const row of counted) counts[row.state] = row.n;
  return { items: await queueBlocked(db, rows.map(queueItem)), counts };
}

async function applydeskQueueOne(db, matchId) {
  const row = await stmt(db, QUEUE_ITEM + ' AND q.match_id = ?2', takeCutoff(), matchId).first();
  return row ? (await queueBlocked(db, [queueItem(row)]))[0] : null;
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
// The "needs a person" task is done once its role has left that state, however it left: goes into the same batch, after the queue
// row's own statement. The role coming back later gets a new task with the new reason (applydeskNotifyNeedsPerson).
const applydeskTaskDone = (db, matchId, at) => stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1
  WHERE status <> 'done' AND id = (SELECT task_id FROM applydesk_queue WHERE match_id = ?2 AND state <> 'needs-person')`, at, matchId);
const NOT_DELETING = 'NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = applydesk_queue.candidate_id)';

async function applydeskTake(db, user, matchId) {
  const found = await queueRowLive(db, matchId);
  if (!found) fail(404, 'This role is not in the Apply queue.');
  if (QUEUE_OPEN.includes(found.state)) await applydeskRequireJobOpen(db, matchId);
  await applydeskRequireEligible(db, user, found.candidate_id);
  // The posting must have been seen open in the last 24 hours (by the last run or by a person); a holder taking again is not asked,
  // and nor is anyone for a role already applied: its posting is often gone by then, and an admin still has to follow it up or close it.
  if (!user.isAgent && !(found.taken_by === user.email && holds(found)) && QUEUE_OPEN.includes(found.state) && !(await applydeskPostingChecked(db, matchId))) fail(409, BLOCK_NOT_CHECKED);
  const at = now();
  const [taken] = await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET taken_by = ?1, taken_at = ?2 WHERE match_id = ?3 AND state <> 'closed' AND ${NOT_DELETING} AND (taken_by IS NULL OR taken_by = ?1 OR taken_at <= ?4)
      AND (state IN ('applied', 'reply') OR (${APPLYDESK_JOB_OPEN})) RETURNING match_id`, user.email, at, matchId, takeCutoff()),
    auditStaff(db, user, 'Apply Desk took a role', found.candidate_id, at, true),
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
    auditStaff(db, user, 'Apply Desk released a role', row.candidate_id, at, true),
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
// Moves are audited as 'Apply Desk moved a role to <state>' in the same batch. Once saved, entering needs-person makes the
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
  // Applied needs proof from a person: a confirmation number, or the confirmation screen ticked (the mail tick then looks for the portal's email).
  const proof = to === 'applied' && !user.isAgent ? applydeskProofOf(extra) : null;
  const at = now();
  const free = exempt(user) ? 1 : 0;
  const cutoff = takeCutoff();
  const label = 'Apply Desk moved a role to ' + QUEUE_LABELS[to];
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
        auditStaff(db, user, label, row.candidate_id, timestamp, true),
        ...(proof ? [stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM applications WHERE match_id = ?4 AND created_at = ?3)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, applydeskProofKey(matchId), proof.kind, timestamp, matchId)] : []),
        ...(afterBlock ? [auditStaff(db, user, 'Apply Desk recorded an application after the block: ' + afterBlock, row.candidate_id, timestamp, true)] : [])],
    });
  } else {
    const [moved] = await batch(db, [
      stmt(db, `UPDATE applydesk_queue SET state = ?1, reason = CASE WHEN ?1 = 'needs-person' THEN ?2 ELSE reason END, note = COALESCE(?3, note),
        taken_by = CASE WHEN ?1 = 'closed' THEN NULL ELSE taken_by END, taken_at = CASE WHEN ?1 = 'closed' THEN NULL ELSE taken_at END,
        state_at = ?4, updated_at = ?4 WHERE match_id = ?5 AND state = ?6 AND (?7 = 1 OR (taken_by = ?8 AND taken_at > ?9)) AND ${NOT_DELETING} RETURNING match_id`,
        to, reason, note, at, matchId, row.state, free, user.email, cutoff),
      auditStaff(db, user, label, row.candidate_id, at, true),
      ...(closedBlocked ? [auditStaff(db, user, 'Apply Desk closed a role after the block: ' + closedBlocked, row.candidate_id, at, true)] : []),
      // Closed by the team before anything was sent: the role is declined too, so the customer's list says so and no application can be
      // recorded for it. closed_at stays empty (that means the employer closed the job) and so does withdrawn_at (the customer stopped it).
      ...(to === 'closed' ? [stmt(db, `UPDATE matches SET decision = 'declined', decided_at = ?1 WHERE id = ?2 AND decision <> 'declined' AND closed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?2)
        AND EXISTS (SELECT 1 FROM applydesk_queue WHERE match_id = ?2 AND state = 'closed' AND state_at = ?1)`, at, matchId)] : []),
      applydeskTaskDone(db, matchId, at),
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
    console.error('Apply Desk notification failed:', error?.name || 'Error');
  }
  try { if (saved.state === 'needs-person') await applydeskAskCode(db, env, saved); }
  catch (error) { console.error('Apply Desk code request failed:', error?.name || 'Error'); }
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
    auditStaff(db, user, 'Apply Desk checked a posting is still open', row.candidate_id, at, true),
  ]);
  return applydeskQueueOne(db, matchId);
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

// A portal confirmation email for an Applied role whose proof was only the screen: the proof is now confirmed (audited once).
async function applydeskProofFromMail(db, actor, app, at) {
  const saved = await stmt(db, "UPDATE automation_state SET value = 'mail', updated_at = ?1 WHERE key = ?2 AND value = 'screen' RETURNING key", at, applydeskProofKey(app.matchId)).first();
  if (saved) await run(auditStaff(db, actor, 'Apply Desk found the portal confirmation email', app.candidateId, at, true));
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
  const [match, version, permission, accounts, checklist] = await Promise.all([
    stmt(db, 'SELECT company, role, url, review_cv_id AS cvId FROM matches WHERE id = ?', matchId).first(),
    stmt(db, `SELECT v.id, v.filename, v.ats_score AS atsScore, v.sha256, v.ats_missing_json AS missing, v.cover_letter_text AS coverLetter
      FROM application_cv_versions v JOIN matches m ON m.review_cv_id = v.id WHERE m.id = ?`, matchId).first(),
    stmt(db, 'SELECT profile_json FROM application_permissions WHERE candidate_id = ?', row.candidate_id).first(),
    all(stmt(db, 'SELECT * FROM applydesk_portal_accounts WHERE candidate_id = ? ORDER BY host', row.candidate_id)),
    detailsChecklist(db, row.candidate_id),
  ]);
  let profile = {};
  try { profile = JSON.parse(permission?.profile_json || '{}') || {}; } catch { profile = {}; }
  const text = (value) => (Array.isArray(value) ? value.map((entry) => (entry && typeof entry === 'object' ? Object.values(entry).join(' ') : String(entry))).join(', ') : String(value));
  // The checklist's merged answers: a detail the customer gave in any dashboard form (QA G17), the confirmed profile first.
  const known = checklist.answers || profile;
  const answers = checklist.items.filter((item) => item.status === 'done' && APPLYDESK_PACK_ANSWERS[item.key] && String(known[APPLYDESK_PACK_ANSWERS[item.key]] ?? '') !== '')
    .map((item) => ({ key: item.key, label: item.label, group: item.group, value: text(known[APPLYDESK_PACK_ANSWERS[item.key]]) }));
  const jobHost = applydeskHostOf(match.url);
  let claims = [];
  try { const parsed = JSON.parse(version?.missing || '[]'); claims = Array.isArray(parsed) ? parsed.filter((term) => typeof term === 'string') : []; } catch { claims = []; }
  const holderNow = (await stmt(db, 'SELECT taken_by, taken_at FROM applydesk_queue WHERE match_id = ?', matchId).first()) || row;
  return { matchId, company: match.company, role: match.role, jobUrl: match.url, route: row.route, state: row.state,
    cv: version ? { id: version.id, filename: version.filename, atsScore: version.atsScore, sha256: version.sha256 } : null,
    // The cover letter the cloud run wrote for this CV (agents.mjs agentCvCoverLetter), or null.
    coverLetter: version?.coverLetter ?? null,
    answers, answersMissing: checklist.items.filter((item) => item.required && item.status !== 'done' && APPLYDESK_PACK_ANSWERS[item.key]).map((item) => item.label),
    // Terms the posting asks for that are not in the customer's confirmed facts: never claim them on the form.
    claims,
    // Only this customer's accounts, and only the one for this role's site (a Glassdoor role on glassdoor.ie gets the glassdoor.com account).
    accounts: accounts.filter((account) => jobHost === account.host || jobHost.endsWith('.' + account.host)
      || (connectionSiteOf(jobHost) !== 'other' && connectionSiteOf(jobHost) === connectionSiteOf(account.host))).map(vaultAccount),
    takenBy: holds(holderNow) ? holderNow.taken_by : null, takeExpiresAt: holds(holderNow) ? new Date(Date.parse(holderNow.taken_at) + TAKE_MS).toISOString() : null };
}

// ---------- No duplicates ----------
const APPLYDESK_DUPLICATE_DAYS = 90;
const APPLYDESK_COMPANY_NOISE = /\b(?:the|ltd|limited|plc|inc|incorporated|llc|llp|gmbh|corp|corporation|company|co|group|ireland|irl|dac|uc)\b/g;
const applydeskCompanyKey = (name) => String(name || '').toLowerCase().replace(/&/g, ' and ').replace(APPLYDESK_COMPANY_NOISE, ' ').replace(/[^a-z0-9]/g, '');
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
// What the customer is asked for, by reason (the customer only ever answers in their dashboard).
const APPLYDESK_ASK_TEXT = { code: 'the one-time code the employer\'s site sent to you', account: 'a confirmation of the details to use for a new account on the employer\'s site',
  'sign-in': 'a confirmation of how you log in to the employer\'s site' };
const APPLYDESK_FALLBACK_ASK = 'a detail the employer\'s site asked for';
const APPLYDESK_REMIND_HOURS = 4;
const APPLYDESK_ESCALATE_HOURS = 24;
const APPLYDESK_WAIT_BACK_HOURS = 72;
const APPLYDESK_TICK_ITEMS = 10; // most roles one 5-minute tick handles (fewer when the tick has used many of its 45 calls)
const APPLYDESK_RUN_FAILS = 3;
const applydeskQueueLink = (env, matchId) => automationOrigin(env) + '/staff#apply-queue?match=' + encodeURIComponent(matchId);
const applydeskHoursAgo = (at, hours) => new Date(Date.parse(at) - hours * 3600000).toISOString();

// Who gets the notifications: the Apply Desk owner setting, else the first site owner. Null when neither exists.
async function applydeskNotifyOwner(db, env) {
  return (await applydeskSettings(db)).owner || ownerEmails(env)[0] || null;
}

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
  const task = { id: taskId, title: ('Apply Desk: ' + info.company + ' needs a person (' + (row.reason || 'other') + ')').slice(0, 160), status: 'todo', assignee: owner };
  const notes = `${info.customer} needs a person for the ${info.role} role at ${info.company}.\nWhy: ${APPLYDESK_REASON_TEXT[row.reason] || row.reason}.${row.note ? '\nNote: ' + row.note : ''}\nOpen it in the Apply queue: ${applydeskQueueLink(env, row.match_id)}`;
  await batch(db, [
    stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
      checklist, position, created_by, created_at, updated_at, done_at) VALUES (?1, NULL, ?2, ?3, 'todo', 'high', ?4, ?5, NULL, NULL, '[]', ?6, 'applydesk', ?7, ?7, NULL)`,
    taskId, task.title, notes.slice(0, 2000), owner, todayInDublin(), Date.now(), at),
    trackActivity(db, 'system', actor, 'Apply Desk: created a needs-a-person task', taskId, at, { candidateId: row.candidate_id }),
  ]); // no email per item: the team gets one digest an hour (applydeskNeedsDigest)
  return taskId;
}

// A plain customer email: the sign-in address on the account (never the job mailbox), through the customer mail sender.
// Returns false (and logs) when it did not go; it never throws.
async function applydeskCustomerMail(env, key, to, subject, body) {
  try {
    await serviceMailSend(env, { idempotencyKey: key, to, subject, body });
    return true;
  } catch (error) {
    console.error('Apply Desk customer email failed:', error?.name || 'Error');
    return false;
  }
}

function applydeskAskBody(env, info, reason, note, reminder) {
  const need = APPLYDESK_ASK_TEXT[reason] || APPLYDESK_FALLBACK_ASK;
  return (reminder ? 'A reminder: your ' : 'Your ') + `application for the ${info.role} role at ${info.company} is waiting for one quick thing from you: ${need}.\n\n`
    + (note ? `A note from our team: ${note}\n\n` : '')
    + `Please answer in your GradHarbour dashboard: ${automationOrigin(env)}/dashboard\n\n`
    + 'Please do not send it by email, WhatsApp or chat. Your dashboard is the safe place for it.' + customerSignOff();
}

// "Ask the customer": one email to the customer's sign-in address naming the employer and what is needed, and one notice in
// their dashboard messages from the team. A failed email is logged and does not undo the move (the notice still goes up).
async function applydeskAskCustomer(db, env, row, user, note) {
  const info = await stmt(db, `SELECT c.email, m.company, m.role FROM matches m JOIN candidates c ON c.id = m.candidate_id WHERE m.id = ?`, row.match_id).first();
  if (!info) return;
  const body = applydeskAskBody(env, info, row.reason, note, false);
  const at = now();
  if (!await applydeskCustomerMail(env, 'applydesk-ask:' + row.match_id + ':' + row.state_at, info.email, 'Quick step needed for your ' + info.company + ' application', body)) {
    await applydeskLog(db, 'Apply Desk: customer email not sent', row, at);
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
async function applydeskTeamMail(env, to, subject, text, idempotencyKey) {
  const key = typeof env.GRADHARBOUR_RESEND_KEY === 'string' && ACCOUNT_EMAIL_RESEND_KEY.test(env.GRADHARBOUR_RESEND_KEY) ? env.GRADHARBOUR_RESEND_KEY : null;
  if (!key || !to) return 'off';
  try {
    const host = new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
    const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'gradharbour-site', 'idempotency-key': idempotencyKey },
      body: JSON.stringify({ from: 'GradHarbour <noreply@' + host + '>', to: [to], subject: subject.slice(0, 140), text }) });
    return response.ok ? 'sent' : 'failed';
  } catch (error) {
    console.error('Apply Desk team email failed:', error?.name || 'Error');
    return 'failed';
  }
}

// The time limits of the process table, run by the 5-minute automations tick (at: the tick's clock; limit: most roles handled).
// Each reminder fires once per time in the state: reminded_at / escalated_at older than state_at mean "not yet".
//   Needs a person  4 h, not held -> reminder to the owner; 24 h -> the owner again (one email saying 24 h if the 4 h one was missed)
//   Waiting on customer  24 h -> one reminder to the customer; 72 h -> back to Needs a person
//   Ready to decide / Ready to apply  24 h -> one reminder to the owner
// Then three failed runs in a row for a customer make one owner task. Customers being deleted get nothing, and nor does a role that is
// over (the customer stopped it, the team declined it or its job closed) but still open in the queue: rows from before the queue
// followed those (QA 23 Dec 2026). They are left where they are, to be closed by hand.
async function applydeskReminders(env, at = now(), { limit = 25 } = {}) {
  const db = env.DB;
  const [h4, h24, h72, held] = [applydeskHoursAgo(at, APPLYDESK_REMIND_HOURS), applydeskHoursAgo(at, APPLYDESK_ESCALATE_HOURS), applydeskHoursAgo(at, APPLYDESK_WAIT_BACK_HOURS), applydeskHoursAgo(at, 2)];
  const rows = await all(stmt(db, `SELECT q.match_id, q.candidate_id, q.state, q.reason, q.state_at, q.task_id, q.reminded_at, q.escalated_at, q.taken_by, q.taken_at,
      m.company, m.role, c.email AS customerEmail, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer,
      EXISTS (SELECT 1 FROM staff_tasks t WHERE t.id = q.task_id) AS hasTask, tr.key AS tryKey
    FROM applydesk_queue q LEFT JOIN automation_state tr ON tr.key = 'applydesk-try:' || q.match_id || ':' || q.state_at JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id) AND m.decision <> 'declined' AND m.closed_at IS NULL AND (
      (q.state = 'needs-person' AND (NOT EXISTS (SELECT 1 FROM staff_tasks t WHERE t.id = q.task_id)
        OR (q.state_at <= ?1 AND (q.reminded_at IS NULL OR q.reminded_at < q.state_at) AND NOT (q.taken_by IS NOT NULL AND q.taken_at > ?4))
        OR (q.state_at <= ?2 AND (q.escalated_at IS NULL OR q.escalated_at < q.state_at))))
      OR (q.state = 'waiting-customer' AND COALESCE(q.reason, '') <> 'code' AND ((q.state_at <= ?2 AND (q.reminded_at IS NULL OR q.reminded_at < q.state_at)) OR q.state_at <= ?3))
      OR (q.state IN ('ready-to-decide', 'ready-to-apply') AND q.state_at <= ?2 AND (q.reminded_at IS NULL OR q.reminded_at < q.state_at)))
    ORDER BY tr.key IS NOT NULL, q.state_at, q.match_id LIMIT ?5`, h4, h24, h72, held, limit));
  const owner = rows.length ? await applydeskNotifyOwner(db, env) : null;
  for (const row of rows) {
    try { await applydeskRemindOne(env, db, row, owner, at, { h4, h24, h72, held }); }
    catch (error) { console.error('Apply Desk reminder failed:', error?.name || 'Error'); }
  }
  await applydeskRunProblems(env, db, at);
}

// Writes the stamp only while the role is still in the state it was read in.
const applydeskStamp = (db, row, at, escalated) => stmt(db, `UPDATE applydesk_queue SET reminded_at = ?1, escalated_at = CASE WHEN ?2 = 1 THEN ?1 ELSE escalated_at END WHERE match_id = ?3 AND state_at = ?4`,
  at, escalated ? 1 : 0, row.match_id, row.state_at).run();
const APPLYDESK_TRIES = 3;

// An open task for the owner, made once: nothing new while one with this title is not done.
// dedupe: false when the caller keeps its own key (the follow-up and reply tasks); dueOn: a Dublin date, today by default.
async function applydeskOwnerTask(env, db, at, title, notes, { dueOn = todayInDublin(), dedupe = true } = {}) {
  const owner = await applydeskNotifyOwner(db, env);
  if (!owner || (dedupe && await stmt(db, "SELECT 1 AS yes FROM staff_tasks WHERE title = ? AND status <> 'done' LIMIT 1", title).first())) return;
  const actor = applydeskSystem();
  const task = { id: crypto.randomUUID(), title, status: 'todo', assignee: owner };
  await batch(db, [
    stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
      checklist, position, created_by, created_at, updated_at, done_at) VALUES (?1, NULL, ?2, ?3, 'todo', 'high', ?4, ?5, NULL, NULL, '[]', ?6, 'applydesk', ?7, ?7, NULL)`,
    task.id, title, notes, owner, dueOn, Date.now(), at),
    trackActivity(db, 'system', actor, 'Apply Desk: created a task', task.id, at),
    ...(await crmTaskMailJob(env, task, actor, at)),
  ]);
}

const applydeskLog = (db, action, row, at) => trackActivity(db, 'system', applydeskSystem(), action, row.match_id, at, { candidateId: row.candidate_id }).run();

// A reminder that did not go: counted per role and state; after 3 tries it is given up (stamped, logged, one task for the owner
// however many roles fail), so a stuck mail never keeps the same roles at the front of the pass.
async function applydeskReminderFailed(env, db, row, at, escalated) {
  const key = 'applydesk-try:' + row.match_id + ':' + row.state_at;
  const tried = await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, '1', ?2)
    ON CONFLICT(key) DO UPDATE SET value = CAST(automation_state.value AS INTEGER) + 1, updated_at = excluded.updated_at RETURNING value`, key, at).first();
  if (Number(tried?.value) < APPLYDESK_TRIES) return;
  await applydeskStamp(db, row, at, escalated);
  await stmt(db, 'DELETE FROM automation_state WHERE key = ?', key).run();
  await applydeskLog(db, 'Apply Desk: reminder not sent (gave up after ' + APPLYDESK_TRIES + ' tries)', row, at);
  await applydeskOwnerTask(env, db, at, 'Apply Desk reminders failing', 'Apply Desk reminders could not be sent after ' + APPLYDESK_TRIES + ' tries each. Check that email sending works, then open the Apply queue: ' + automationOrigin(env) + '/staff#apply-queue');
}

async function applydeskReminderDone(db, row, at, escalated) {
  await applydeskStamp(db, row, at, escalated);
  if (row.tryKey) await stmt(db, 'DELETE FROM automation_state WHERE key = ?', row.tryKey).run();
}

async function applydeskRemindOne(env, db, row, owner, at, cut) {
  const who = `${row.customer}, ${row.role} at ${row.company}`;
  const link = applydeskQueueLink(env, row.match_id);
  const team = async (kind, subject, text, escalated) => {
    const result = await applydeskTeamMail(env, owner, subject, text + '\n\nOpen it in the Apply queue: ' + link, 'applydesk-remind:' + row.match_id + ':' + row.state_at + ':' + kind);
    if (result === 'failed') return applydeskReminderFailed(env, db, row, at, escalated);
    if (result === 'off') await applydeskLog(db, 'Apply Desk: reminder not sent (mail is off)', row, at);
    await applydeskReminderDone(db, row, at, escalated);
  };
  if (row.state === 'needs-person') {
    if (!row.hasTask) await applydeskNotifyNeedsPerson(db, env, row, false);
    const stamped = (value) => Boolean(value) && value >= row.state_at;
    const escalate = row.state_at <= cut.h24 && !stamped(row.escalated_at);
    const remind = row.state_at <= cut.h4 && !stamped(row.reminded_at) && !(row.taken_by && row.taken_at > cut.held);
    if (escalate) await team('escalation', 'Still waiting after 24 hours: ' + row.company + ' needs a person', `${who} has needed a person for 24 hours and nobody has finished it.`, true);
    else if (remind) await team('reminder', 'Reminder: ' + row.company + ' still needs a person', `${who} has needed a person for 4 hours and nobody has taken it.`, false);
  } else if (row.state === 'waiting-customer') {
    if (row.state_at <= cut.h72) {
      await applydeskMove(db, env, applydeskSystem(), row.match_id, 'needs-person', { reason: row.reason || 'code', note: 'No answer from the customer in ' + APPLYDESK_WAIT_BACK_HOURS + ' hours.' });
    } else if (!serviceMailReady(env)) {
      await applydeskLog(db, 'Apply Desk: reminder not sent (mail is off)', row, at);
      await applydeskReminderDone(db, row, at, false);
    } else if (await applydeskCustomerMail(env, 'applydesk-ask-reminder:' + row.match_id + ':' + row.state_at, row.customerEmail,
      'Reminder: quick step needed for your ' + row.company + ' application', applydeskAskBody(env, row, row.reason, null, true))) {
      await applydeskReminderDone(db, row, at, false);
    } else await applydeskReminderFailed(env, db, row, at, false);
  } else if (row.state === 'ready-to-decide') {
    await team('decide', 'Reminder: a ' + row.company + ' role is waiting for a decision', `${who} has been waiting for an approve or decline for 24 hours.`, false);
  } else {
    await team('ready', 'Reminder: a ' + row.company + ' role is ready to apply', `${who} has been ready to apply for 24 hours.`, false);
  }
}

// Three failed runs in a row for one customer (the latest three runs all reported errors) make one task for the owner, not
// repeated until a clean run is seen (the marker in automation_state is removed then). The task names the customer and says how
// many runs failed; the errors themselves stay in the run summaries.
async function applydeskRunProblems(env, db, at) {
  const rows = await all(stmt(db, `SELECT r.candidate_id AS candidateId, r.n, r.bad, r.lastBad, s.key AS marker, COALESCE(${CUSTOMER_NAME}, r.candidate_id) AS customer FROM (
      SELECT candidate_id, COUNT(*) AS n, SUM(bad) AS bad, MAX(CASE WHEN rn = 1 THEN bad END) AS lastBad FROM (
        SELECT candidate_id, bad, ROW_NUMBER() OVER (PARTITION BY candidate_id ORDER BY finished_at DESC, id DESC) AS rn FROM (
          SELECT candidate_id, id, finished_at, (errors_json IS NOT NULL AND errors_json NOT IN ('', '[]', 'null')) AS bad FROM applydesk_runs WHERE finished_at >= ?1)) WHERE rn <= ?2
      GROUP BY candidate_id) r
    LEFT JOIN automation_state s ON s.key = 'applydesk-run-fail:' || r.candidate_id ${customerNameJoins('r.candidate_id')}
    WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = r.candidate_id)
      AND ((r.n = ?2 AND r.bad = ?2 AND s.key IS NULL) OR (r.lastBad = 0 AND s.key IS NOT NULL)) LIMIT 5`, applydeskHoursAgo(at, 24 * 30), APPLYDESK_RUN_FAILS));
  for (const row of rows) {
    const key = 'applydesk-run-fail:' + row.candidateId;
    if (row.marker) { await stmt(db, 'DELETE FROM automation_state WHERE key = ?', key).run(); continue; }
    const owner = await applydeskNotifyOwner(db, env);
    if (!owner) continue;
    const marked = await stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(key) DO NOTHING RETURNING key', key, at).first();
    if (!marked) continue;
    const actor = applydeskSystem();
    const task = { id: crypto.randomUUID(), title: ('Apply Desk run failing for ' + row.customer).slice(0, 160), status: 'todo', assignee: owner };
    const notes = `The last ${APPLYDESK_RUN_FAILS} Apply Desk runs for this customer all reported problems (customer ID ${row.candidateId}). Look at the run summaries in the customer file and fix what is stopping it.`;
    await batch(db, [
      stmt(db, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
        checklist, position, created_by, created_at, updated_at, done_at) VALUES (?1, NULL, ?2, ?3, 'todo', 'high', ?4, ?5, NULL, NULL, '[]', ?6, 'applydesk', ?7, ?7, NULL)`,
      task.id, task.title, notes, owner, todayInDublin(), Date.now(), at),
      trackActivity(db, 'system', actor, 'Apply Desk: created a run-problem task', task.id, at, { candidateId: row.candidateId }),
      ...(await crmTaskMailJob(env, task, actor, at)),
    ]);
  }
}

async function applydeskAutopilotRoute(request, env, url, user) {
  if (url.pathname === '/api/staff/apply-queue') {
    if (request.method !== 'GET') fail(405, 'Use GET to read the Apply queue.');
    return json(await applydeskQueueList(env.DB, url.searchParams.get('state')));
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
  const queueAction = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/(take|release|move|open)$/);
  if (queueAction) {
    if (request.method !== 'POST') fail(405, 'Use POST for this Apply queue action.');
    const matchId = decodePath(queueAction[1]);
    if (queueAction[2] === 'take') return json({ item: await applydeskTake(env.DB, user, matchId) });
    if (queueAction[2] === 'open') return json({ item: await applydeskStillOpen(env.DB, user, matchId) });
    if (queueAction[2] === 'release') return json({ item: await applydeskRelease(env.DB, user, matchId) });
    const data = await readJson(request, 2000);
    await applydeskMove(env.DB, env, user, matchId, data.to, { reason: data.reason, note: data.note, customerNote: data.customerNote, askCustomer: data.askCustomer === true,
      confirmation: data.confirmation, screenSeen: data.screenSeen });
    return json({ item: await applydeskQueueOne(env.DB, matchId) });
  }
  if (url.pathname === '/api/staff/applydesk/settings') {
    if (request.method === 'GET') return applydeskSettingsView(env);
    if (request.method === 'PUT') return applydeskSettingsSave(request, env, user);
    fail(405, 'Use GET or PUT for the Apply Desk settings.');
  }
  const decide = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/decide$/);
  if (decide) {
    if (request.method !== 'POST') fail(405, 'Use POST to decide a role.');
    return applydeskTeamDecide(request, env, user, decodePath(decide[1]));
  }
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/autopilot$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (request.method === 'GET') {
    if (!await stmt(env.DB, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
    return json({ autopilot: await autopilotState(env.DB, env, id) });
  }
  if (request.method === 'PUT') return autopilotSave(request, env, user, id);
  fail(405, 'Use GET or PUT for the Apply Desk autopilot.');
}

// ---------- Email tracking and the 7-day follow-up (spec: "Email tracking") ----------
// applydeskMailTick runs on every 5-minute automations tick, with no cron of its own. Each customer's connected mailbox is read
// at most once an hour (automation_state key applydesk-mail:<candidate>, stamped before the read so a broken mailbox is not
// retried for an hour); a tick reads at most `limit` mailboxes, the longest-unread first, so every mailbox is read about hourly.
// A customer with no connected mailbox is skipped. Per mailbox it (1) runs jobReadReplies for the service's own sends and
// (2) looks for mail about the customer's Applied roles: from the employer's own domain, or from a known application system
// (Workday, Greenhouse...) that names the company. Only mail whose sender passes DMARC for its own domain counts. It records
// one email update per message (addApplicationUpdate, record key from application and message). An interview or information
// request also moves the role to Reply and makes one owner task, due in 4 hours; that step is driven by "a reply-kind message
// matched and no applydesk-reply key yet", so a failed move or task (or no owner) is finished by a later hour.
// The global key applydesk_mail_at is the last completed hourly follow-up run: an Applied role 7 days old with no update gets
// one "Follow up: <company>" task (key applydesk-follow:<application>, never made twice).
// Budget: with a meter, D1 calls (counted by the metered env) and Gmail calls (counted here) stay under cap; a mailbox is started
// only with APPLYDESK_MAIL_CALLS left, a message with APPLYDESK_MAIL_MESSAGE_CALLS, a follow-up with APPLYDESK_FOLLOW_CALLS.
const APPLYDESK_MAIL_MINUTES = 60;
const APPLYDESK_MAIL_BOXES = 25;
const APPLYDESK_MAIL_CALLS = 15; // a mailbox: stamp, replies read, applications, token, list, a message or two
const APPLYDESK_REPLY_ROW_CALLS = 12; // worst case of one delegated_work row in jobReadReplies: token, thread, search, a few messages, D1 writes
const APPLYDESK_MAIL_MESSAGE_CALLS = 12; // a message: fetch, update, Reply move, task, seen marker
const APPLYDESK_MAIL_PAGE = 10; // Gmail results per page
const APPLYDESK_FOLLOW_CALLS = 6; // a follow-up task: owner, key, task batch, task email job
const APPLYDESK_MAIL_MESSAGES = 5;
const APPLYDESK_FOLLOW_DAYS = 7;
const APPLYDESK_FOLLOW_ITEMS = 10;
const APPLYDESK_REPLY_DUE_HOURS = 4;
const APPLYDESK_REPLY_KINDS = new Set(['interview', 'interview-rescheduled', 'availability', 'documents', 'assessment', 'offer']);
const APPLYDESK_MAIL_APPS = 20; // Applied roles per Gmail search (the query stays short); every open role is searched, in groups
const APPLYDESK_UPDATE_KIND = { receipt: 'received', interview: 'interview', 'interview-rescheduled': 'interview', assessment: 'assessment', offer: 'offer', rejected: 'rejection' };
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
// The company's name as whole words in the text (case-insensitive).
function applydeskNamed(app, text) {
  const name = String(app.company || '').trim();
  if (name.length < 3) return false;
  return new RegExp('(?<![a-z0-9])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + '(?![a-z0-9])', 'i').test(text);
}
// What the mail is: the subject first (jobReplyType), then the subject and preview text together: a rejection, an offer, an online test
// or assessment, a clear interview step (phone screen, call, calendar invitation), a receipt, then the weaker "next steps" (audit item 49).
// A receipt that only mentions next steps stays a receipt. A rejection closes the role; an offer or an assessment makes the owner task.
const APPLYDESK_MAIL_REJECTED = /\b(unfortunately|regret to inform|not (be )?(moving|progressing)|unsuccessful|not been selected|not selected|decided to (move|proceed) forward with other|will not be (moving|proceeding|taking))\b/;
const APPLYDESK_MAIL_OFFER = /\b(pleased|delighted|happy|excited) to (offer|extend an offer)|offer of employment|job offer|offer letter|formal offer|verbal offer\b/;
const APPLYDESK_MAIL_ASSESSMENT = /\b(online (test|assessment)|assessment (invitation|link|centre|center)|complete (the|an|our|a) (short |online |technical )?(assessment|test|exercise|challenge|task)|coding (challenge|test|exercise)|take[- ]home|hackerrank|codility|testgorilla|hirevue|psychometric|aptitude test|case study (exercise|task))\b/;
const APPLYDESK_MAIL_INTERVIEW = /\b(invite you to (an? )?(interview|call|chat|phone screen|video call)|invitation to (an? )?(interview|call)|schedule (an? |your |a time for (an? )?)?(interview|call|chat|phone screen)|interview (invitation|confirmed|slot)|phone (screen|screening|interview)|screening call|video (call|interview)|book (a|an|your) (time|slot|call|interview)|calendly\.com|(arrange|set up|organise|organize) (a|an) (short |quick |brief )?(call|chat|interview|conversation)|would (like|love) to (speak|chat|talk|meet) with you)\b/;
const APPLYDESK_MAIL_RECEIPT = /\b(application (has been |was )?received|thank you for (applying|your application)|successfully (submitted|received)|we have received your application)\b/;
function applydeskMailKind(subject, snippet) {
  const kind = jobReplyType(subject);
  if (kind !== 'review') return kind;
  const title = String(subject || '').toLowerCase();
  const text = title + ' \n ' + String(snippet || '').toLowerCase();
  if (APPLYDESK_MAIL_REJECTED.test(text)) return 'rejected';
  if (APPLYDESK_MAIL_OFFER.test(text)) return 'offer';
  if (APPLYDESK_MAIL_ASSESSMENT.test(text)) return 'assessment';
  // A calendar invitation ("Invitation: <event> @ <time>") is a meeting the employer set up.
  if (/^invitation: .+ @ /.test(title) || APPLYDESK_MAIL_INTERVIEW.test(text)) return 'interview';
  if (APPLYDESK_MAIL_RECEIPT.test(text)) return 'receipt';
  if (/\b(documents? (is |are )?(requested|required)|please (provide|send|upload|share) (us )?(your |the |some )?(documents?|additional information|references|proof)|your availability)\b/.test(text)) return 'documents';
  if (/\bnext (steps?|stage|round)\b/.test(text)) return 'interview';
  return 'review';
}

// One owner task, made once per key: the key is claimed first and given back if the task could not be made.
async function applydeskKeyedTask(env, db, at, key, title, notes, dueOn) {
  if (!await applydeskNotifyOwner(db, env)) return false;
  const claimed = await stmt(db, 'INSERT OR IGNORE INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) RETURNING key', key, at).first();
  if (!claimed) return false;
  try {
    await applydeskOwnerTask(env, db, at, title.slice(0, 160), notes.slice(0, 2000), { dueOn, dedupe: false });
    return true;
  } catch (error) {
    await stmt(db, 'DELETE FROM automation_state WHERE key = ?', key).run();
    throw error;
  }
}

// A reply-kind message matched an application with no Reply task yet: move an Applied role to Reply and make the one owner task.
// due_on is a date: the Dublin day 4 hours from now. Nothing is claimed when there is no owner (logged; the next hour tries again).
async function applydeskReplyReceived(env, db, app, kind, at) {
  if (await stmt(db, 'SELECT 1 AS yes FROM automation_state WHERE key = ?', 'applydesk-reply:' + app.id).first()) return;
  if (!await applydeskNotifyOwner(db, env)) {
    await applydeskLog(db, 'Apply Desk: reply task not made (no owner set)', { match_id: app.matchId, candidate_id: app.candidateId }, at);
    throw new Error('No owner for the reply task');
  }
  if (app.state === 'applied') {
    try { await applydeskMove(db, env, applydeskSystem(), app.matchId, 'reply', { note: 'Employer mail: ' + kind }); }
    catch (error) { if (error?.status !== 409) throw error; }
  }
  await applydeskKeyedTask(env, db, at, 'applydesk-reply:' + app.id, 'Reply needed: ' + app.company,
    `${app.customer} has an employer reply (${kind}) for the ${app.role} role at ${app.company}.\nOpen it in the Apply queue: ${applydeskQueueLink(env, app.matchId)}`,
    todayInDublin(Date.parse(at) + APPLYDESK_REPLY_DUE_HOURS * 3600000));
}

// Gmail search words for the Applied roles: each employer's domain and name, and the company name together with any known
// application system. Hosts that identify no employer are left out one by one, not the whole filter.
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
  if (names.size) terms.add('((' + [...names].join(' OR ') + ') {' + APPLYDESK_ATS_HOSTS.map((host) => 'from:' + host).join(' ') + '})');
  return '-in:sent after:' + after + (terms.size ? ' (' + [...terms].join(' OR ') + ')' : '');
}

// Mail about this customer's Applied (or just Replied) roles, recorded on the right application. room(): calls left under the cap.
// Searches from the mailbox's read point (automation_state applydesk-mail-cursor:<candidate>, one hour of overlap) and pages through
// every result; a message is looked at once (applydesk-seen marker). The read point moves only when every page was done and no message failed: false is
// returned when the budget cut it short, and the next tick carries on. Every open role is searched (audit item 41: not only the newest 20),
// in groups of APPLYDESK_MAIL_APPS so each Gmail query stays short; a message is matched against all of them.
async function applydeskReadApplied(env, db, candidateId, at, room) {
  if (room() < APPLYDESK_MAIL_MESSAGE_CALLS) return false;
  const apps = await all(stmt(db, `SELECT a.id, a.created_at AS createdAt, m.id AS matchId, m.candidate_id AS candidateId, m.company, m.role, m.url, q.state,
      COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer
    FROM applications a JOIN matches m ON m.id = a.match_id JOIN applydesk_queue q ON q.match_id = m.id
    ${customerNameJoins('m.candidate_id')}
    WHERE m.candidate_id = ? AND (q.state = 'applied' OR (q.state = 'reply'
      AND NOT EXISTS (SELECT 1 FROM automation_state s WHERE s.key = 'applydesk-reply:' || a.id)))
    ORDER BY a.created_at DESC LIMIT 500`, candidateId));
  if (!apps.length) return true;
  const cursorKey = 'applydesk-mail-cursor:' + candidateId;
  const cursor = await stmt(db, 'SELECT value FROM automation_state WHERE key = ?', cursorKey).first();
  const oldest = Math.min(...apps.map((app) => Date.parse(app.createdAt)));
  const since = Math.max(oldest, Date.now() - 30 * 86400000, cursor ? Date.parse(cursor.value) - 3600000 : 0);
  const account = await jobMailboxAccess(env, candidateId);
  if (!account) return true;
  const actor = { ...applydeskSystem(), name: 'applydesk' };
  let failed = false;
  for (let group = 0; group < apps.length; group += APPLYDESK_MAIL_APPS) {
    const query = applydeskMailQuery(apps.slice(group, group + APPLYDESK_MAIL_APPS), Math.floor(since / 1000));
    let pageToken = null;
    do {
      if (room() < APPLYDESK_MAIL_MESSAGE_CALLS) return false;
      const params = new URLSearchParams({ q: query, maxResults: String(APPLYDESK_MAIL_PAGE) });
      if (pageToken) params.set('pageToken', pageToken);
      const found = await jobMailCall(env, candidateId, account, 'messages?' + params);
      const stubs = (found.messages || []).filter((stub) => /^[\w-]{3,200}$/.test(stub.id || ''));
      const seenKeys = await Promise.all(stubs.map(async (stub) => 'applydesk-seen:' + (await serviceHex(jobEncoder.encode(candidateId + ':' + stub.id))).slice(0, 32)));
      const seen = new Set(seenKeys.length ? (await all(stmt(db, `SELECT key FROM automation_state WHERE key IN (${seenKeys.map(() => '?').join(',')})`, ...seenKeys))).map((row) => row.key) : []);
      for (const [index, stub] of stubs.entries()) {
        if (seen.has(seenKeys[index])) continue;
        if (room() < APPLYDESK_MAIL_MESSAGE_CALLS) return false;
        try {
          await applydeskReadMessage(env, db, candidateId, account, apps, stub, actor, at);
          await stmt(db, 'INSERT OR IGNORE INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2)', seenKeys[index], at).run();
        } catch (error) { failed = true; console.error('Apply Desk mail message failed:', error?.name || 'Error'); }
      }
      pageToken = found.nextPageToken || null;
    } while (pageToken);
  }
  // A message that failed holds the read point back: the next hour looks at it again (the ones done are marked seen).
  if (!failed) {
    await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, cursorKey, at).run();
  }
  return true;
}

// One message: verified sender, the role it is about, recorded once; a reply-kind message also moves the role and makes the task.
// Throws when a step fails (the message is then looked at again next time).
async function applydeskReadMessage(env, db, candidateId, account, apps, stub, actor, at) {
  const message = await jobMailCall(env, candidateId, account, 'messages/' + encodeURIComponent(stub.id) + '?' + jobMessageMetadata());
  if (message.id !== stub.id || message.labelIds?.some((label) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label))) return;
  if (/^auto-replied/i.test(jobHeader(message, 'Auto-Submitted'))) return;
  const author = jobHeader(message, 'From').trim();
  const sender = cleanEmail(author.includes('<') ? /<([^<>]+)>$/.exec(author)?.[1] : author);
  const millis = Number(message.internalDate);
  if (!sender || !jobVerifiedSender(message, sender) || !Number.isSafeInteger(millis) || millis > Date.now() + 60000) return;
  const domain = sender.split('@')[1];
  const subject = jobHeader(message, 'Subject').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200);
  const snippet = String(message.snippet || '').slice(0, 500);
  const named = `${author.split('<')[0]} ${subject} ${snippet}`;
  const app = apps.find((item) => Date.parse(item.createdAt) <= millis
    && (applydeskIsAts(domain) ? applydeskNamed(item, named) : applydeskIsEmployer(item, domain)));
  if (!app) return;
  const kind = applydeskMailKind(subject, snippet);
  const key = (await serviceHex(jobEncoder.encode(app.id + ':' + message.id))).slice(0, 32);
  await addApplicationUpdate(db, actor, { id: app.id, candidateId }, { category: APPLYDESK_UPDATE_KIND[kind] || 'info', from: sender, subject,
    receivedAt: new Date(millis).toISOString() }, { source: 'email', key });
  if (APPLYDESK_REPLY_KINDS.has(kind)) await applydeskReplyReceived(env, db, app, kind, at);
  if (kind === 'receipt') await applydeskProofFromMail(db, actor, app, at);
  // The employer said no: the role is closed for the team (the update above is what the customer sees). Never reopened by software.
  if (kind === 'rejected' && ['applied', 'reply'].includes(app.state)) {
    try { await applydeskMove(db, env, applydeskSystem(), app.matchId, 'closed', { note: 'Employer mail: rejection (' + subject.slice(0, 120) + ')' }); }
    catch (error) { if (error?.status !== 409) throw error; }
  }
}

// An Applied role 7 days old with no recorded update gets one owner task, "Follow up: <company>", once ever. Only while the
// application still waits for an answer: one the team marked as rejected, interview, offer or withdrawn is not chased.
// Returns { made, more }: tasks made, and whether the limit cut the list short.
async function applydeskFollowUps(env, db, at, limit = APPLYDESK_FOLLOW_ITEMS) {
  const rows = await all(stmt(db, `SELECT a.id, m.id AS matchId, m.company, m.role, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer
    FROM applications a JOIN matches m ON m.id = a.match_id JOIN applydesk_queue q ON q.match_id = m.id
    ${customerNameJoins('m.candidate_id')}
    WHERE q.state = 'applied' AND a.status = 'submitted' AND a.created_at <= ?1 AND NOT EXISTS (SELECT 1 FROM application_updates u WHERE u.application_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM automation_state s WHERE s.key = 'applydesk-follow:' || a.id)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = m.candidate_id)
    ORDER BY a.created_at, a.id LIMIT ?2`, applydeskHoursAgo(at, APPLYDESK_FOLLOW_DAYS * 24), limit));
  let made = 0;
  for (const row of rows) {
    try {
      if (await applydeskKeyedTask(env, db, at, 'applydesk-follow:' + row.id, 'Follow up: ' + row.company,
        `${row.customer} applied for the ${row.role} role at ${row.company} ${APPLYDESK_FOLLOW_DAYS} days ago and the employer has not replied.\nOpen it in the Apply queue: ${applydeskQueueLink(env, row.matchId)}`, todayInDublin())) made += 1;
    } catch (error) { console.error('Apply Desk follow-up failed:', error?.name || 'Error'); }
  }
  return { made, more: rows.length >= limit && made > 0 };
}

// Returns { read, followUps }: mailboxes read this tick and follow-up tasks made. meter ({ used }) and cap: the call budget (see above).
async function applydeskMailTick(env, at = now(), { limit = APPLYDESK_MAIL_BOXES, meter = null, cap = Infinity } = {}) {
  const db = env.DB;
  const result = { read: 0, followUps: 0 };
  const room = () => (meter ? cap - meter.used : Infinity);
  const before = applydeskHoursAgo(at, APPLYDESK_MAIL_MINUTES / 60);
  // Gmail calls are not D1 calls: they count on the same meter through the env's mailMeter (see jobGoogleJson).
  const menv = meter ? Object.create(env, { mailMeter: { value: meter } }) : env;
  try {
    if (jobMailboxEnabled(env) && limit > 0) {
      const boxes = await all(stmt(db, `SELECT b.candidate_id AS candidateId, c.email, s.value AS previous FROM job_mailboxes b JOIN candidates c ON c.id = b.candidate_id
        LEFT JOIN automation_state s ON s.key = 'applydesk-mail:' || b.candidate_id
        WHERE b.disconnected_at IS NULL AND b.encrypted_token <> '' AND (s.value IS NULL OR s.value <= ?1)
          AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = b.candidate_id)
        ORDER BY s.value IS NOT NULL, s.value, b.candidate_id LIMIT ?2`, before, Math.min(limit, APPLYDESK_MAIL_BOXES)));
      for (const box of boxes) {
        if (room() < APPLYDESK_MAIL_CALLS) break;
        await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, 'applydesk-mail:' + box.candidateId, at).run();
        result.read += 1;
        // The service's own sends first, row by row while a row's worst case still fits; then the Applied roles. Work the budget cut
        // short leaves the mailbox due again (the previous stamp is put back) so the next tick carries on.
        let complete = true;
        if (!meter || room() >= APPLYDESK_REPLY_ROW_CALLS + 2) {
          try { if (await jobReadReplies(menv, box.email, 8, meter ? { room, row: APPLYDESK_REPLY_ROW_CALLS } : null)) complete = false; }
          catch (error) { console.error('Apply Desk mailbox read failed:', error?.name || 'Error'); }
        } else complete = false;
        try { if (!await applydeskReadApplied(menv, db, box.candidateId, at, room)) complete = false; }
        catch (error) { console.error('Apply Desk mail tracking failed:', error?.name || 'Error'); }
        if (!complete) {
          if (box.previous) await stmt(db, 'UPDATE automation_state SET value = ?1, updated_at = ?1 WHERE key = ?2', box.previous, 'applydesk-mail:' + box.candidateId).run();
          else await stmt(db, 'DELETE FROM automation_state WHERE key = ?', 'applydesk-mail:' + box.candidateId).run();
        }
      }
    }
    const stamp = await stmt(db, "SELECT value FROM automation_state WHERE key = 'applydesk_mail_at'").first();
    const items = Math.min(APPLYDESK_FOLLOW_ITEMS, Math.floor((room() - 1) / APPLYDESK_FOLLOW_CALLS));
    if ((!stamp || stamp.value <= before) && items >= 1) {
      const done = await applydeskFollowUps(env, db, at, items);
      result.followUps = done.made;
      // Not stamped while the limit cut the list short: the next tick carries on instead of waiting an hour.
      if (!done.more) {
        await stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk_mail_at', ?1, ?1)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, at).run();
      }
    }
  } finally { /* nothing to undo: the meter rides on env */ }
  return result;
}

// ---------- Log-in codes for the team member ----------
// A portal (or LinkedIn) sends a one-time code to the customer. The team member who holds the role gets it one of two ways:
//   1. The customer types it into their dashboard (POST /api/me/applydesk/code). It is kept only in the Cloudflare Cache API
//      (wrangler.jsonc has no KV binding) under a synthetic URL for the role, for 10 minutes, and given out once. Never D1, a log,
//      an email, a support message or the audit.
//   2. The code arrived in the customer's connected job mailbox: the last 30 minutes of mail from a sender that passes DMARC and is
//      the portal's own domain or a known application system. It is read on request and not stored.
// Only the team member holding a live take on the role, or an owner, can read it; each read is audited without the code
// ("Portal code viewed", or "LinkedIn code shown to <member>" for LinkedIn). When the job mailbox cannot get a portal's codes
// (LinkedIn, or no mailbox), the customer gets one email, with no code in it, asking them to use the dashboard.
const APPLYDESK_CODE_MINUTES = 10;
const APPLYDESK_CODE_MAIL_MINUTES = 30;
const APPLYDESK_CODE_MAIL_RESULTS = 5;
const APPLYDESK_CODE_HOSTS = [...APPLYDESK_ATS_HOSTS, 'hire.lever.co']; // known application systems, for any portal
// LinkedIn and Indeed are trusted only for a role on that site. General-purpose hosts never count as a portal: their sign-in mail
// (accounts.google.com...) is for the account, not the employer.
const APPLYDESK_CODE_SITES = ['linkedin.com', 'indeed.com'];
const APPLYDESK_CODE_GENERAL = ['google.com', 'googleusercontent.com', 'microsoft.com', 'microsoftonline.com', 'live.com', 'office.com', 'outlook.com', 'apple.com',
  'icloud.com', 'github.io', 'github.com', 'gmail.com', 'yahoo.com', 'amazon.com', 'amazonaws.com', 'cloudfront.net', 'facebook.com', 'wordpress.com', 'wixsite.com', 'notion.site'];
const APPLYDESK_CODE_FORMAT = /^[A-Za-z0-9]{4,10}$/;
const APPLYDESK_NO_CODE = 'No code yet. Try again in a minute.';

// Where a code lives: the KV namespace APPLYDESK_CODES when it is bound (shared by every Cloudflare location, 10-minute expirationTtl),
// otherwise the Cache API of the location that served the request (a code sent from one location may then not be found from another).
const applydeskCodeName = (matchId) => 'applydesk-code:' + matchId;
const applydeskCodeUrl = (matchId) => new Request('https://applydesk-codes.gradharbour.invalid/' + encodeURIComponent(matchId));
function applydeskCodeCache() {
  const cache = globalThis.caches?.default;
  if (!cache) fail(503, 'Log-in codes are not available right now. Ask the customer to read it out to a team member another way.');
  return cache;
}
async function applydeskCodePut(env, matchId, value) {
  if (env.APPLYDESK_CODES) return env.APPLYDESK_CODES.put(applydeskCodeName(matchId), value, { expirationTtl: APPLYDESK_CODE_MINUTES * 60 });
  return applydeskCodeCache().put(applydeskCodeUrl(matchId), new Response(value, { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=' + APPLYDESK_CODE_MINUTES * 60 } }));
}
async function applydeskCodeGet(env, matchId) {
  if (env.APPLYDESK_CODES) return env.APPLYDESK_CODES.get(applydeskCodeName(matchId));
  const hit = await applydeskCodeCache().match(applydeskCodeUrl(matchId));
  return hit ? hit.text() : null;
}
async function applydeskCodeDelete(env, matchId) {
  if (env.APPLYDESK_CODES) return env.APPLYDESK_CODES.delete(applydeskCodeName(matchId));
  return applydeskCodeCache().delete(applydeskCodeUrl(matchId));
}

// The portal whose own mail may carry the code: the role's registrable domain, unless it is a general-purpose host.
function applydeskCodePortal(url) {
  const host = applydeskPortalHost(url);
  return host && !APPLYDESK_CODE_GENERAL.includes(host) ? host : null;
}

// The portal's registrable domain from a match URL (careers.acme.ie -> acme.ie), or null.
function applydeskPortalHost(url) {
  try { return applydeskRegistrable(new URL(url).hostname); } catch { return null; }
}

// The code the customer sent, if it is still fresh (never older than 10 minutes, whatever the cache kept). { code, receivedAt } or null.
async function applydeskCodePeek(env, matchId) {
  const raw = await applydeskCodeGet(env, matchId);
  if (!raw) return null;
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  const sent = Date.parse(value?.receivedAt);
  if (typeof value?.code !== 'string' || !APPLYDESK_CODE_FORMAT.test(value.code) || !Number.isFinite(sent)
    || Date.now() - sent > APPLYDESK_CODE_MINUTES * 60000 || sent > Date.now() + 60000) return null;
  return { code: value.code, receivedAt: new Date(sent).toISOString() };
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

// The newest fresh code in the customer's job mailbox, or null. A handful of Gmail calls: one list (5 results) and the messages.
async function applydeskCodeFromMail(env, candidateId, portal) {
  const account = await jobMailboxAccess(env, candidateId);
  if (!account) return null;
  const since = Date.now() - APPLYDESK_CODE_MAIL_MINUTES * 60000;
  const hosts = [...new Set([portal, ...APPLYDESK_CODE_HOSTS].filter(Boolean))];
  const params = new URLSearchParams({ q: '-in:sent after:' + Math.floor(since / 1000) + ' subject:(code OR verification OR passcode OR "one-time") {' + hosts.map((host) => 'from:' + host).join(' ') + '}',
    maxResults: String(APPLYDESK_CODE_MAIL_RESULTS) });
  const found = await jobMailCall(env, candidateId, account, 'messages?' + params);
  const messages = [];
  for (const stub of (found.messages || []).slice(0, APPLYDESK_CODE_MAIL_RESULTS)) {
    if (!/^[\w-]{3,200}$/.test(stub.id || '')) continue;
    const message = await jobMailCall(env, candidateId, account, 'messages/' + encodeURIComponent(stub.id) + '?' + jobMessageMetadata());
    if (message.id !== stub.id || message.labelIds?.some((label) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label))) continue;
    const author = jobHeader(message, 'From').trim();
    const sender = cleanEmail(author.includes('<') ? /<([^<>]+)>$/.exec(author)?.[1] : author);
    const millis = Number(message.internalDate);
    if (!sender || !jobVerifiedSender(message, sender) || !Number.isSafeInteger(millis) || millis < since || millis > Date.now() + 60000) continue;
    const domain = sender.split('@')[1];
    if (!applydeskCodeSender(domain, portal)) continue;
    const code = applydeskExtractCode(jobHeader(message, 'Subject'), message.snippet || '');
    if (code) messages.push({ code, from: domain, receivedAt: new Date(millis).toISOString(), millis });
  }
  const best = messages.sort((a, b) => b.millis - a.millis)[0];
  return best ? { code: best.code, from: best.from, receivedAt: best.receivedAt } : null;
}

// The states in which a log-in code can be asked for, sent and read: also while the role waits on the customer, because "Ask the
// customer" moves it there and the code is exactly what they were asked for (QA 23 Dec 2026).
const APPLYDESK_CODE_STATES = ['needs-person', 'waiting-customer'];
const applydeskWantsCode = (row) => APPLYDESK_CODE_STATES.includes(row.state) && ['code', 'account'].includes(row.reason);

// The team member's read. Order: the role and who is asking, its state, the customer's gate, then the dashboard code, then the mailbox.
async function applydeskCodeView(env, user, matchId) {
  const db = env.DB;
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (!(user.isOwner || (!user.isAgent && row.taken_by === user.email && holds(row)))) fail(403, 'Only the team member working on this role, or an owner, can see its log-in code.');
  if (!applydeskWantsCode(row)) fail(409, 'A log-in code can be read only while the role needs a code or a new account.');
  await applydeskRequireEligible(db, user, row.candidate_id);
  const match = await stmt(db, 'SELECT url FROM matches WHERE id = ?', matchId).first();
  const portal = applydeskCodePortal(match?.url);
  let found = await applydeskCodePeek(env, matchId);
  if (found) found = { code: found.code, from: 'customer dashboard', receivedAt: found.receivedAt };
  else {
    try { found = await applydeskCodeFromMail(env, row.candidate_id, portal); }
    catch (error) {
      console.error('Apply Desk code read failed:', error?.name || 'Error');
      fail(502, 'The mailbox could not be read. Try again in a minute.');
    }
  }
  if (!found) fail(404, APPLYDESK_NO_CODE);
  const at = now();
  const linkedin = found.from === 'customer dashboard' ? applydeskPortalHost(match?.url) === 'linkedin.com' : /(^|\.)linkedin\.com$/.test(found.from);
  const action = linkedin ? 'LinkedIn code shown to ' + user.email : 'Portal code viewed';
  // Audited first: when the audit cannot be written the code is not given out and a dashboard code is still there for the next try.
  await batch(db, [trackActivity(db, 'staff', user, action, row.candidate_id, at, { details: { host: applydeskPortalHost(match?.url) } })]);
  // "Seen once" is not atomic: two reads at the same instant could both get it (only one person holds the role, so one reader).
  if (found.from === 'customer dashboard') await applydeskCodeDelete(env, matchId);
  return json(found);
}

// The customer's box on their dashboard. Only for their own role that needs a code or account (applydeskWantsCode), and only while a team
// member holds it (so the code goes to someone who is waiting for it).
async function applydeskCodeSend(request, env, user, retired) {
  if (retired) fail(403, 'Contact GradHarbour for help with this account.');
  const db = env.DB;
  const data = await readJson(request, 500);
  const code = typeof data.code === 'string' ? data.code.trim() : '';
  if (!APPLYDESK_CODE_FORMAT.test(code)) fail(422, 'Type the code exactly as it was sent: 4 to 10 letters or numbers.');
  if (typeof data.matchId !== 'string' || !data.matchId || data.matchId.length > 200) fail(422, 'Choose the role this code is for.');
  const row = await queueRowLive(db, data.matchId);
  if (!row || row.candidate_id !== user.id) fail(404, 'This role is not in your list.');
  const gate = await applydeskEligible(db, user.id);
  if (!gate.ok) fail(409, gate.reason);
  if (!applydeskWantsCode(row)) fail(409, 'Our team is not asking for a log-in code for this role.');
  if (!holds(row)) fail(409, 'Our team member is not ready for your code yet. Try again in a few minutes.');
  const at = now();
  await applydeskCodePut(env, row.match_id, JSON.stringify({ code, receivedAt: at }));
  try { await batch(db, [trackActivity(db, 'customer', user, 'Customer sent a log-in code', user.id, at, { candidateId: user.id, details: { matchId: row.match_id } })]); }
  catch (error) { await applydeskCodeDelete(env, row.match_id); throw error; }
  return json({ sent: true, minutes: APPLYDESK_CODE_MINUTES });
}

// Roles that need a code or a new account: the card on the customer's dashboard (the email goes only where the job mailbox cannot help).
// A role the customer stopped is never asked about.
async function applydeskCodeRequests(db, candidateId) {
  return all(stmt(db, `SELECT q.match_id AS matchId, m.company, m.role FROM applydesk_queue q JOIN matches m ON m.id = q.match_id
    WHERE q.candidate_id = ? AND q.state IN ('needs-person', 'waiting-customer') AND q.reason IN ('code', 'account') AND m.decision <> 'declined'
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id) ORDER BY q.state_at DESC LIMIT 10`, candidateId));
}

// A role entered Needs a person for a code and the job mailbox cannot get that portal's codes (LinkedIn, or no mailbox): one email to the
// customer's sign-in address with no code in it, once for each time the role enters the state. Returns true when it was claimed.
async function applydeskAskCode(db, env, row) {
  if (row.state !== 'needs-person' || !['code', 'account'].includes(row.reason)) return false;
  const info = await stmt(db, `SELECT c.email, m.company, m.url FROM matches m JOIN candidates c ON c.id = m.candidate_id WHERE m.id = ?`, row.match_id).first();
  if (!info) return false;
  if (!APPLYDESK_CODE_SITES.includes(applydeskPortalHost(info.url))
    && await stmt(db, "SELECT 1 AS yes FROM job_mailboxes WHERE candidate_id = ? AND disconnected_at IS NULL AND encrypted_token <> ''", row.candidate_id).first()) return false;
  const at = now();
  if (!await stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(key) DO NOTHING RETURNING key',
    'applydesk-code-ask:' + row.match_id + ':' + row.state_at, at).first()) return false;
  const body = `Open your GradHarbour dashboard to send our team a log-in code for ${info.company}.\n\n${automationOrigin(env)}/dashboard\n\n`
    + 'Please do not send the code by email, WhatsApp or chat. The box on your dashboard is the safe place for it. It is kept for 10 minutes and only the team member working on your application (or a GradHarbour owner) can see it.' + customerSignOff();
  if (!await applydeskCustomerMail(env, 'applydesk-code:' + row.match_id + ':' + row.state_at, info.email, 'Log-in code needed for your ' + info.company + ' application', body)) {
    await applydeskLog(db, 'Apply Desk: customer email not sent', row, at);
  }
  return true;
}

// ---------- Health, digests and honest numbers (hardening G5, G7, G10, G11, G20) ----------
// All of it rides on the 5-minute automations tick (automations.mjs) and keeps its state in automation_state:
//   watchdog       no cloud run summary for 6 hours while a customer is running: one owner task, one open at a time.
//   mailbox health a disconnected job mailbox (an auth error on read marks it): the control shows "Reconnect job email", the customer
//                  gets an email at most every 24 hours (applydesk-mbox:<customer>), the owner one task for each disconnect.
//   needs digest   one team email an hour listing the new Needs a person items (the per-item staff tasks stay, without their own email);
//                  a code item says "Live: call the customer now" and has no 24 h / 72 h Waiting on customer timers.
//   weekly digest  Monday from 09:00 Dublin time, once a week (applydesk-weekly:<customer>): roles applied, replies, interviews, with counts.
//   Not for me     the customer closes a role that is not applied yet (POST /api/me/applydesk/stop).
const APPLYDESK_WATCH_HOURS = 6;
const APPLYDESK_WATCH_TITLE = 'Apply Desk cloud run has stopped';
const APPLYDESK_MBOX_HOURS = 24;
const APPLYDESK_DIGEST_HOURS = 1;
const APPLYDESK_DIGEST_ITEMS = 25;
const APPLYDESK_RECONNECT = 'Reconnect job email';

async function applydeskWatchdog(env, at = now()) {
  const db = env.DB;
  const state = await stmt(db, `SELECT COUNT(*) AS running, MAX(a.updated_at) AS switched, (SELECT MAX(finished_at) FROM applydesk_runs) AS lastRun
    FROM applydesk_autopilot a WHERE a.running = 1 AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = a.candidate_id)`).first();
  if (!state?.running) return false;
  const newest = [state.switched, state.lastRun].filter(Boolean).sort().pop();
  if (newest > applydeskHoursAgo(at, APPLYDESK_WATCH_HOURS)) return false;
  await applydeskOwnerTask(env, db, at, APPLYDESK_WATCH_TITLE, `No Apply Desk run summary has arrived for ${APPLYDESK_WATCH_HOURS} hours while ${state.running} customer${state.running === 1 ? ' is' : 's are'} running. `
    + 'Check that the cloud run is working and restart it. Then close this task. Roles still wait in the Apply queue: ' + automationOrigin(env) + '/staff#apply-queue');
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

// Customers whose Apply Desk is running and whose job mailbox is disconnected. Returns how many were handled.
async function applydeskMailboxHealth(env, at = now(), { limit = 3 } = {}) {
  const db = env.DB;
  const rows = await all(stmt(db, `SELECT b.candidate_id AS candidateId, b.connected_at AS connectedAt, b.disconnected_at AS disconnectedAt, c.email, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer,
      s.value AS mailed, EXISTS (SELECT 1 FROM service_mail m WHERE m.id = 'reconnect-' || b.candidate_id || '-' || b.connected_at) AS noticed
    FROM job_mailboxes b JOIN applydesk_autopilot a ON a.candidate_id = b.candidate_id AND a.running = 1 JOIN candidates c ON c.id = b.candidate_id
    ${CUSTOMER_NAME_JOINS} LEFT JOIN automation_state s ON s.key = 'applydesk-mbox:' || b.candidate_id
    WHERE b.disconnected_at IS NOT NULL AND (s.value IS NULL OR s.value <= ?1)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = b.candidate_id)
    ORDER BY b.disconnected_at, b.candidate_id LIMIT ?2`, applydeskHoursAgo(at, APPLYDESK_MBOX_HOURS), limit));
  for (const row of rows) {
    try {
      await applydeskKeyedTask(env, db, at, 'applydesk-mbox-task:' + row.candidateId + ':' + row.disconnectedAt, ('Apply Desk: reconnect job email for ' + row.customer).slice(0, 160),
        `The job email of ${row.customer} (customer ID ${row.candidateId}) is disconnected, so Apply Desk cannot read employer replies. Ask them to reconnect it in their profile.`, todayInDublin());
      // The first email of a disconnect is the one the mailbox code already queued (service_mail 'reconnect'); later ones come from here.
      const send = !(row.noticed && !row.mailed);
      if (send && !await applydeskCustomerMail(env, 'applydesk-mbox:' + row.candidateId + ':' + at, row.email, 'Reconnect your job email',
        'We can no longer read your job email, so we cannot see replies from employers.\n\nPlease reconnect it in your GradHarbour dashboard (Profile): ' + automationOrigin(env) + '/dashboard#profile'
        + '\n\nIt takes about a minute. We never ask for your password.' + customerSignOff())) {
        if (await applydeskTried(db, 'applydesk-mbox-try:' + row.candidateId + ':' + row.disconnectedAt, at)) await applydeskStampState(db, 'applydesk-mbox:' + row.candidateId, at, at);
        continue;
      }
      await applydeskStampState(db, 'applydesk-mbox:' + row.candidateId, at, at);
    } catch (error) { console.error('Apply Desk mailbox health failed:', error?.name || 'Error');
      if (await applydeskTried(db, 'applydesk-mbox-try:' + row.candidateId + ':' + row.disconnectedAt, at).catch(() => false)) await applydeskStampState(db, 'applydesk-mbox:' + row.candidateId, at, at).catch(() => {});
    }
  }
  return rows.length;
}

// One email an hour to the owner listing the Needs a person items that arrived since the last one. The tasks are made as each item
// arrives (applydeskNotifyNeedsPerson); this is the only team email for them. A role that was stopped needs nobody (applydeskReminders).
// Returns the number of items listed.
async function applydeskNeedsDigest(env, at = now()) {
  const db = env.DB;
  const sent = await stmt(db, "SELECT value FROM automation_state WHERE key = 'applydesk-digest-at'").first();
  if (sent && sent.value > applydeskHoursAgo(at, APPLYDESK_DIGEST_HOURS)) return 0;
  const seen = await stmt(db, "SELECT value FROM automation_state WHERE key = 'applydesk-digest-seen'").first();
  const rows = await all(stmt(db, `SELECT q.match_id, q.reason, q.needs_person_at AS arrived, m.company, m.role, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer
    FROM applydesk_queue q JOIN matches m ON m.id = q.match_id ${customerNameJoins('q.candidate_id')}
    WHERE q.state = 'needs-person' AND q.needs_person_at > ?1 AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id)
      AND m.decision <> 'declined' AND m.closed_at IS NULL
    ORDER BY q.needs_person_at, q.match_id LIMIT ?2`, seen?.value ?? applydeskHoursAgo(at, 24), APPLYDESK_DIGEST_ITEMS));
  if (!rows.length) return 0;
  const owner = await applydeskNotifyOwner(db, env);
  if (!owner) return 0;
  const lines = rows.map((row) => `- ${row.company}: ${row.role} for ${row.customer} (${APPLYDESK_REASON_TEXT[row.reason] || row.reason})`
    + (row.reason === 'code' ? ' - Live: call the customer now' : ''));
  const last = rows[rows.length - 1].arrived;
  const text = `${rows.length} new ${rows.length === 1 ? 'item needs' : 'items need'} a person:\n\n${lines.join('\n')}\n\n`
    + (rows.length >= APPLYDESK_DIGEST_ITEMS ? 'There may be more: the rest come in the next digest.\n\n' : '') + 'Open the Apply queue: ' + automationOrigin(env) + '/staff#apply-queue';
  const result = await applydeskTeamMail(env, owner, `Apply Desk: ${rows.length} ${rows.length === 1 ? 'item needs' : 'items need'} a person`, text, 'applydesk-digest:' + last);
  if (result === 'failed') return 0;
  await batch(db, ['applydesk-digest-at', 'applydesk-digest-seen'].map((key) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, key, key === 'applydesk-digest-at' ? at : last, at)));
  return rows.length;
}

// ---- The customer's weekly email (Monday from 09:00 Dublin, once a week) ----
const applydeskClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', weekday: 'short', hour: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
function applydeskDublinNow(at) {
  const parts = Object.fromEntries(applydeskClock.formatToParts(new Date(at)).map(({ type, value }) => [type, value]));
  return { weekday: parts.weekday, hour: Number(parts.hour), date: parts.year + '-' + parts.month + '-' + parts.day };
}
const applydeskPercent = (part, whole) => (whole ? ' (' + Math.round(100 * part / whole) + '%)' : '');

async function applydeskWeeklyFigures(db, candidateId, at) {
  const [week, month] = [applydeskHoursAgo(at, 7 * 24), applydeskHoursAgo(at, 30 * 24)];
  const roles = `FROM applications a JOIN matches m ON m.id = a.match_id JOIN applydesk_queue q ON q.match_id = m.id WHERE m.candidate_id = ?1`;
  const reply = (category, since) => `EXISTS (SELECT 1 FROM application_updates u WHERE u.application_id = a.id AND ${category} AND u.received_at > ${since} AND u.received_at <= ?2)`;
  const [rates, recent] = await Promise.all([
    stmt(db, `SELECT COUNT(*) AS applied30, COALESCE(SUM(a.created_at > ?4), 0) AS applied7, COALESCE(SUM(${reply("u.category <> 'received'", '?3')}), 0) AS replies30,
      COALESCE(SUM(${reply("u.category = 'interview'", '?3')}), 0) AS interviews30 ${roles} AND a.created_at > ?3 AND a.created_at <= ?2`, candidateId, at, month, week).first(),
    stmt(db, `SELECT COALESCE(SUM(${reply("u.category <> 'received'", '?3')}), 0) AS replies7, COALESCE(SUM(${reply("u.category = 'interview'", '?3')}), 0) AS interviews7 ${roles}`, candidateId, at, week).first(),
  ]);
  return { ...rates, ...recent };
}

async function applydeskWeeklyDigests(env, at = now(), { limit = 2 } = {}) {
  const clock = applydeskDublinNow(at);
  if (clock.weekday !== 'Mon' || clock.hour < 9) return 0;
  const db = env.DB;
  const rows = await all(stmt(db, `SELECT a.candidate_id AS candidateId, c.email, COALESCE(${CUSTOMER_NAME}, '') AS name FROM applydesk_autopilot a JOIN candidates c ON c.id = a.candidate_id
    ${CUSTOMER_NAME_JOINS} LEFT JOIN automation_state s ON s.key = 'applydesk-weekly:' || a.candidate_id
    WHERE a.running = 1 AND (s.value IS NULL OR s.value <> ?1) AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = a.candidate_id)
      -- One Monday email: a customer whose application service is on gets these counts in the weekly update (weeklySnapshot).
      AND NOT EXISTS (SELECT 1 FROM application_permissions ap WHERE ap.candidate_id = a.candidate_id AND ap.mode = 'active')
    ORDER BY a.candidate_id LIMIT ?2`, clock.date, limit));
  let sent = 0;
  // After APPLYDESK_TRIES failed sends the week is closed for that customer, and the owner gets the task the other customer
  // emails use (serviceMailProblem; QA 17 Dec 2026, H13), so a lost weekly email is never only a log line.
  const giveUp = async (row, reason) => {
    await applydeskStampState(db, 'applydesk-weekly:' + row.candidateId, clock.date, at);
    await serviceMailProblem(env, SERVICE_MAIL_FAILING, 'The Apply Desk weekly email to a customer (customer ID ' + row.candidateId + ') for ' + clock.date
      + ' was not sent after ' + APPLYDESK_TRIES + ' tries and will not be tried again this week. The last answer was: ' + reason
      + '. Check the sender (Operations > Settings) and Operations > Today > Alerts, then close this task.');
  };
  for (const row of rows) {
    try {
      const f = await applydeskWeeklyFigures(db, row.candidateId, at);
      const text = `Hello${row.name ? ' ' + row.name.split(/\s+/)[0] : ''},\n\nHere is your Application Support week.\n\n`
        + `Roles applied this week: ${f.applied7}\nReplies this week: ${f.replies7}\nInterviews this week: ${f.interviews7}\n\n`
        + `Replies (last 30 days): ${f.replies30} of ${f.applied30} roles${applydeskPercent(f.replies30, f.applied30)}\n`
        + `Interviews (last 30 days): ${f.interviews30} of ${f.applied30} roles${applydeskPercent(f.interviews30, f.applied30)}\n\n`
        + 'These are real counts of roles we applied for. A reply is any message from the employer after the automatic receipt. '
        + 'Many employers take weeks to answer, so the numbers can change.\n\n'
        + 'See your roles in your dashboard: ' + automationOrigin(env) + '/dashboard\nYou can stop any role that has not been applied for yet with "Not for me" there.' + customerSignOff();
      if (!await applydeskCustomerMail(env, 'applydesk-weekly:' + row.candidateId + ':' + clock.date, row.email, 'Your GradHarbour week', text)) {
        if (await applydeskTried(db, 'applydesk-weekly-try:' + row.candidateId + ':' + clock.date, at)) await giveUp(row, 'the sender refused it');
        continue;
      }
      await applydeskStampState(db, 'applydesk-weekly:' + row.candidateId, clock.date, at);
      sent += 1;
    } catch (error) { console.error('Apply Desk weekly email failed:', error?.name || 'Error');
      if (await applydeskTried(db, 'applydesk-weekly-try:' + row.candidateId + ':' + clock.date, at).catch(() => false)) {
        await giveUp(row, String(error?.name || 'Error').slice(0, 60)).catch(() => {});
      }
    }
  }
  return sent;
}

// ---- "Not for me": the customer closes a role before it is applied ----
const APPLYDESK_STOPPED_NOTE = 'The customer stopped this application'; // the queue note, whichever of the two buttons was used
const APPLYDESK_STOPPABLE = ['ready-to-apply', 'needs-person', 'waiting-customer'];
async function applydeskStoppable(db, candidateId) {
  return (await all(stmt(db, `SELECT match_id FROM applydesk_queue WHERE candidate_id = ? AND state IN ('ready-to-apply', 'needs-person', 'waiting-customer')
    AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.id = applydesk_queue.match_id AND m.decision = 'declined') AND ${NOT_DELETING} ORDER BY state_at DESC LIMIT 200`, candidateId))).map((row) => row.match_id);
}

async function applydeskCustomerStop(request, env, user, retired) {
  if (retired) fail(403, 'Contact GradHarbour for help with this account.');
  const db = env.DB;
  const data = await readJson(request, 500);
  if (typeof data.matchId !== 'string' || !data.matchId || data.matchId.length > 200) fail(422, 'Choose the role to stop.');
  const row = await queueRowLive(db, data.matchId);
  if (!row || row.candidate_id !== user.id) fail(404, 'This role is not in your list.');
  if (row.state === 'ready-to-decide') fail(409, 'Our team is still checking this role. Contact us to stop it.');
  if (row.state === 'closed') fail(409, 'This role is already closed.');
  if (!APPLYDESK_STOPPABLE.includes(row.state)) fail(409, 'This role is already applied, so it cannot be stopped here.');
  const at = now();
  const [moved] = await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET state = 'closed', taken_by = NULL, taken_at = NULL, note = ?4, state_at = ?1, updated_at = ?1
      WHERE match_id = ?2 AND state = ?3 AND ${NOT_DELETING} RETURNING match_id`, at, row.match_id, row.state, APPLYDESK_STOPPED_NOTE),
    trackActivity(db, 'customer', user, 'Customer said not for me', row.match_id, at, { candidateId: user.id, afterWrite: true }),
    // The role itself is stopped too, exactly as with "Stop this application" (decideMatch), so both buttons read the same everywhere.
    stmt(db, `UPDATE matches SET decision = 'declined', decided_at = ?1, withdrawn_at = ?1 WHERE id = ?2 AND decision IN ('approved', 'pending')
      AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?2)
      AND EXISTS (SELECT 1 FROM applydesk_queue WHERE match_id = ?2 AND state = 'closed' AND state_at = ?1)`, at, row.match_id),
    applydeskTaskDone(db, row.match_id, at),
  ]);
  if (!moved.results?.length) fail(409, 'This role changed while you were closing it. Reload and try again.');
  try { await applydeskCodeDelete(env, row.match_id); } catch { /* an open code request expires on its own */ }
  return json({ closed: true, matchId: row.match_id });
}

// ---- Codes never go into messages ----
// A log-in code belongs in the dashboard box only (kept 10 minutes, never in D1). A support message that looks like one is refused, not saved; an inbound email from a customer (server/support-inbox.mjs) is kept as rejected with no body.
const APPLYDESK_CODE_WORDS = /\b(?:code|otp|passcode|pin|2fa|verification|one[- ]time)\b/i;
const APPLYDESK_CODE_TOKEN = /(?<![\w-])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{4,10}(?![\w-])|(?<!\d)\d{3}[ -]\d{3}(?!\d)/g;
const applydeskYear = (value) => /^(?:19|20)\d\d$/.test(value);
function applydeskLooksLikeCode(text) {
  const value = String(text || '');
  const tokens = [...value.matchAll(APPLYDESK_CODE_TOKEN)].map((found) => found[0]).filter((token) => !applydeskYear(token));
  return (tokens.length > 0 && APPLYDESK_CODE_WORDS.test(value)) || /^\s*(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{4,10}\s*$/.test(value) && !applydeskYear(value.trim());
}
const APPLYDESK_NO_CODES_IN_MESSAGES = 'Please do not send log-in codes in messages. Use the code box on your dashboard instead: it keeps the code for 10 minutes and only our team member working on your application can see it. Your message was not saved.';
