// Apply Desk autopilot switch (spec 2026-12-13-apply-desk-autopilot-design.md): one row per customer in
// applydesk_autopilot says whether the autopilot runs for them and how many applications a day it may send. The team
// starts and pauses it from the customer file; nothing starts unless the customer is ready (a CV, the application
// service on with the customer's consents, a live paid service that covers applying, and target roles and locations).
// Routes (staff need 'ops': owners and admins):
//   GET /api/staff/candidates/:id/autopilot    -> { autopilot: autopilotState }
//   PUT /api/staff/candidates/:id/autopilot    body { action: 'start' | 'pause' | 'cap', version, dailyCap? } -> { autopilot }
// version is the row's version as last read (0 when the customer has no row yet); a stale version is refused.
const AUTOPILOT_STALE = 'Someone else changed Apply Desk for this customer. Reload to see it.';
const AUTOPILOT_DEFAULT_CAP = 8;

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
  return { state, running: row?.running === 1, missing, teamDecides: row?.team_decides === 1, dailyCap: row?.daily_cap ?? AUTOPILOT_DEFAULT_CAP, version: row?.version ?? 0,
    mailbox: Boolean(mailbox && !mailbox.disconnected_at) };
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
  return json({ autopilot: await autopilotState(db, env, id) });
}

async function applydeskAutopilotRoute(request, env, url, user) {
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
