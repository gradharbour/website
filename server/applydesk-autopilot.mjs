// Apply Desk autopilot switch (spec 2026-12-13-apply-desk-autopilot-design.md): one row per customer in
// applydesk_autopilot says whether the autopilot runs for them and how many applications a day it may send. The team
// starts and pauses it from the customer file; nothing starts unless the customer is ready (a CV, the application
// service on with the customer's consents, a live paid service that covers applying, and target roles and locations).
// Routes (staff need 'ops': owners and admins):
//   GET /api/staff/candidates/:id/autopilot    -> { autopilot: autopilotState }
//   PUT /api/staff/candidates/:id/autopilot    body { action: 'start' | 'pause' | 'cap' | 'team-on' | 'team-off', version, dailyCap?, channel?, note? } -> { autopilot }
//   GET|PUT /api/staff/applydesk/settings      owner, team-decides switch, parallel (owners change them; 'ops' reads) -> { settings, version }
//   POST /api/staff/apply-queue/:matchId/decide body { decision: 'approve' | 'decline' } -> { match, already? }
// team-on is the customer's standing OK that the team approves or declines roles for them (consent gradharbour-team-decides-v1).
// version is the row's version as last read (0 when the customer has no row yet); a stale version is refused.
const AUTOPILOT_STALE = 'Someone else changed Apply Desk for this customer. Reload to see it.';
const AUTOPILOT_DEFAULT_CAP = 8;
const TEAM_CONSENT = 'gradharbour-team-decides-v1';
const TEAM_CHANNELS = ['form', 'email', 'call'];
const SETTINGS_STALE = 'Someone else changed the Apply Desk settings. Reload to see them.';

async function candidateTeamDecides(db, candidateId) {
  return Boolean(await stmt(db, 'SELECT 1 AS yes FROM applydesk_autopilot WHERE candidate_id = ? AND team_decides = 1', candidateId).first());
}

// The owner's Apply Desk settings (crm_settings 'applydesk'). parallel is how many customers one cloud run works on at once.
async function applydeskSettings(db) {
  const saved = await crmSetting(db, 'applydesk');
  const parallel = Number.isInteger(saved.parallel) && saved.parallel >= 1 && saved.parallel <= 8 ? saved.parallel : 4;
  return { owner: typeof saved.owner === 'string' && saved.owner ? saved.owner : null, teamDecidesLive: saved.teamDecidesLive === true, parallel };
}

// state: ready | missing-cv | needs-consent | no-facts | running | paused | service-ended. missing lists, in plain words,
// what stops it from starting.
async function autopilotState(db, env, candidateId) {
  const [row, cv, permission, services, deletion, mailbox] = await Promise.all([
    stmt(db, 'SELECT * FROM applydesk_autopilot WHERE candidate_id = ?', candidateId).first(),
    getCv(db, candidateId),
    stmt(db, 'SELECT mode, profile_json FROM application_permissions WHERE candidate_id = ?', candidateId).first(),
    agentLiveServices(db, candidateId),
    stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', candidateId).first(),
    jobMailboxRow(db, candidateId),
  ]);
  const missing = [];
  let state = null;
  const block = (value, text) => { state ||= value; missing.push(text); };
  if (!cv) block('missing-cv', 'The customer\'s CV is not uploaded.');
  if (!permission || permission.mode !== 'active') block('needs-consent', 'The application service is not on, or the customer has not agreed to it.');
  if (deletion) block('service-ended', 'The customer asked for their data to be deleted.');
  if (!services.some((live) => AGENT_STAGE_SERVICES.apply.includes(live.service))) block('service-ended', 'The customer has no live paid service that covers applying.');
  if (permission) {
    let profile = {};
    try { profile = JSON.parse(permission.profile_json || '{}'); } catch { profile = {}; }
    if (!String(profile.roles || '').trim() || !String(profile.locations || '').trim()) block('no-facts', 'Target roles or locations are missing from the customer\'s profile.');
  }
  if (!state) state = row?.running === 1 ? 'running' : row?.started_at ? 'paused' : 'ready';
  return { state, running: row?.running === 1, missing, teamDecides: row?.team_decides === 1,
    teamConsent: row?.team_decides === 1 ? { id: TEAM_CONSENT, at: row.team_consent_at, by: row.team_consent_by, channel: row.team_consent_channel, note: row.team_consent_note } : null, dailyCap: row?.daily_cap ?? AUTOPILOT_DEFAULT_CAP, version: row?.version ?? 0,
    mailbox: Boolean(mailbox && !mailbox.disconnected_at) };
}

async function autopilotSave(request, env, user, id) {
  const db = env.DB;
  if (!await stmt(db, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
  const data = await readJson(request, 2000);
  if (!['start', 'pause', 'cap', 'team-on', 'team-off'].includes(data.action)) fail(422, 'Choose start, pause, cap, team-on or team-off.');
  if (!Number.isSafeInteger(data.version) || data.version < 0) fail(422, 'Send the version you last saw.');
  if (data.action === 'cap' && (!Number.isInteger(data.dailyCap) || data.dailyCap < 1 || data.dailyCap > 20)) fail(422, 'Choose a daily cap from 1 to 20.');
  let channel = null;
  let note = null;
  if (data.action === 'team-on') {
    if (!TEAM_CHANNELS.includes(data.channel)) fail(422, 'Say how the customer agreed: form, email or call.');
    note = typeof data.note === 'string' ? data.note.trim() : '';
    if (!note || note.length > 500) fail(422, 'Add a note of 1 to 500 characters about how the customer agreed.');
    channel = data.channel;
  }
  const before = await autopilotState(db, env, id);
  if (data.version !== before.version) fail(409, AUTOPILOT_STALE);
  if (data.action === 'team-on' && !(await applydeskSettings(db)).teamDecidesLive) fail(409, 'The new public wording is not live yet.');
  if (data.action === 'team-off' && !before.teamDecides) fail(409, 'The team is not deciding roles for this customer.');
  if (data.action === 'team-on' && before.teamDecides) fail(409, 'The team already decides roles for this customer.');
  if (data.action === 'start' && !['ready', 'paused'].includes(before.state)) {
    fail(409, before.state === 'running' ? 'Apply Desk is already running for this customer.' : 'Apply Desk cannot start yet: ' + before.missing.join(' '));
  }
  const at = now();
  if (data.action === 'team-on' || data.action === 'team-off') {
    const on = data.action === 'team-on';
    user.tracked = true;
    const [saved] = await batch(db, [
      stmt(db, `INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, team_decides, team_consent_at, team_consent_by, team_consent_channel, team_consent_note, version, updated_by, updated_at)
        VALUES (?1, 0, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?5, ?4)
        ON CONFLICT(candidate_id) DO UPDATE SET team_decides = excluded.team_decides, version = applydesk_autopilot.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at,
          team_consent_at = CASE WHEN ?3 = 1 THEN excluded.team_consent_at ELSE applydesk_autopilot.team_consent_at END,
          team_consent_by = CASE WHEN ?3 = 1 THEN excluded.team_consent_by ELSE applydesk_autopilot.team_consent_by END,
          team_consent_channel = CASE WHEN ?3 = 1 THEN excluded.team_consent_channel ELSE applydesk_autopilot.team_consent_channel END,
          team_consent_note = CASE WHEN ?3 = 1 THEN excluded.team_consent_note ELSE applydesk_autopilot.team_consent_note END
        WHERE applydesk_autopilot.version = ?8 RETURNING version`,
        id, before.dailyCap, on ? 1 : 0, at, user.email, on ? channel : null, on ? note : null, data.version),
      auditStaff(db, user, on ? 'Apply Desk team decides on (' + TEAM_CONSENT + ', ' + channel + ')' : 'Apply Desk team decides off', id, at, true),
    ]);
    if (!saved.results?.length) fail(409, AUTOPILOT_STALE);
    return json({ autopilot: await autopilotState(db, env, id) });
  }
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
  return json({ autopilot: await autopilotState(db, env, id) });
}

// Owner-only Apply Desk settings, saved under crm_settings 'applydesk'. version is the row's updated_at ('' before the first save).
async function applydeskSettingsView(env) {
  const row = await stmt(env.DB, "SELECT updated_at AS updatedAt FROM crm_settings WHERE key = 'applydesk'").first();
  return json({ settings: await applydeskSettings(env.DB), version: row?.updatedAt ?? '', team: (await crmTeam(env)).map((person) => person.email) });
}

async function applydeskSettingsSave(request, env, user) {
  const data = await readJson(request, 2000);
  if (data.owner !== null && typeof data.owner !== 'string') fail(422, 'Choose a team member as the Apply Desk owner, or none.');
  const owner = data.owner === null ? null : cleanEmail(data.owner);
  if (owner !== null && !(await crmTeam(env)).some((person) => person.email === owner)) fail(422, 'Choose a current team member as the Apply Desk owner.');
  if (typeof data.teamDecidesLive !== 'boolean') fail(422, 'Team decides must be on or off.');
  if (!Number.isInteger(data.parallel) || data.parallel < 1 || data.parallel > 8) fail(422, 'Parallel customers must be a whole number from 1 to 8.');
  if (data.version !== undefined && typeof data.version !== 'string') fail(422, 'Send the version you last saw.');
  const value = { owner, teamDecidesLive: data.teamDecidesLive, parallel: data.parallel };
  const at = now();
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('applydesk', ?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      WHERE ?4 IS NULL OR crm_settings.updated_at = ?4 RETURNING key`, JSON.stringify(value), user.email, at, data.version ?? null),
    auditStaff(env.DB, user, 'Changed Apply Desk settings', 'applydesk', at, true),
  ]);
  if (!saved.results?.length) fail(409, SETTINGS_STALE);
  return applydeskSettingsView(env);
}

// The team approves or declines a queued role for a customer who gave the standing OK. Same rule as the customer's own
// decision (applyMatchDecision): the first decision wins, the second approver gets { already: true }.
async function applydeskTeamDecide(request, env, user, matchId) {
  const db = env.DB;
  const data = await readJson(request, 2000);
  if (data.decision !== 'approve' && data.decision !== 'decline') fail(422, 'Choose approve or decline.');
  const row = await stmt(db, `SELECT m.candidate_id AS candidateId, m.review_cv_id AS reviewCvId, q.reason, COALESCE(a.team_decides, 0) AS teamDecides
    FROM matches m JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN applydesk_autopilot a ON a.candidate_id = m.candidate_id WHERE m.id = ?`, matchId).first();
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (row.teamDecides !== 1) fail(409, 'This customer has not agreed to the team deciding roles for them.');
  const approve = data.decision === 'approve';
  if (approve && !row.reviewCvId) fail(409, 'This role has no tailored CV to review yet.');
  const { match, won } = await applyMatchDecision(db, row.candidateId, matchId, approve ? 'approved' : 'declined', approve ? row.reviewCvId : '');
  if (!won) return json({ match, already: true });
  const at = now();
  await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET state = ?, decided_by = ?, decided_at = ?, state_at = ?, updated_at = ? WHERE match_id = ?`,
      approve ? (row.reason ? 'needs-person' : 'ready-to-apply') : 'closed', user.email, at, at, at, matchId),
    auditStaff(db, user, 'Apply Desk team ' + (approve ? 'approved' : 'declined') + ' a role', row.candidateId, at, true),
  ]);
  return json({ match });
}

async function applydeskAutopilotRoute(request, env, url, user) {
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
