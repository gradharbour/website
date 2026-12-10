// Keys for outside tools (spec 5.6): an owner makes a key in Operations > Settings > Automations, sees it once and copies
// it into a tool like Zapier or Make. GradHarbour keeps only its SHA-256. A key may read the step counts (steps:read) and
// add staff tasks (tasks:write); it can never delete, look up contacts or send mail.
const AUTOMATION_KEY = /^gau_[A-Za-z0-9_-]{43}$/;
const AUTOMATION_KEY_ID = /^k[0-9a-f]{20}$/;
const AUTOMATION_PERMISSIONS = ['steps:read', 'tasks:write'];
const AUTOMATION_KEY_TASKS_PER_HOUR = 60;
const AUTOMATION_KEY_BAD = 'Send a valid automation key.';
const AUTOMATION_KEY_DENIED = 'This key may not do that.';
const AUTOMATION_KEY_BUSY = 'Too many tasks from this key; try again later.';
const AUTOMATION_RECORD = /^[0-9a-f]{32}$/;
const AUTOMATION_DAY = /^\d{4}-\d{2}-\d{2}$/;

const automationKeyHash = async (key) => serviceHex(new TextEncoder().encode(key));
const automationKeyOut = (row) => ({ id: row.id, name: row.name, permissions: JSON.parse(row.permissions), createdBy: row.created_by,
  createdAt: row.created_at, lastSeenAt: row.last_seen_at, revokedAt: row.revoked_at });

async function automationKeyCreate(request, env, user) {
  const input = await readJson(request, 2048);
  const name = automationText(input.name, 1, 60);
  if (!name) fail(422, 'Name: 1 to 60 characters.');
  const permissions = Array.isArray(input.permissions) ? [...new Set(input.permissions)] : [];
  if (!permissions.length || permissions.some((permission) => !AUTOMATION_PERMISSIONS.includes(permission))) {
    fail(422, 'Permissions: choose steps:read, tasks:write or both.');
  }
  // The activity log names a key's writes by its name, so two working keys never share one.
  if (await stmt(env.DB, 'SELECT 1 AS found FROM automation_keys WHERE name = ? AND revoked_at IS NULL', name).first()) {
    fail(422, 'Name: another working key already has this name.');
  }
  const key = 'gau_' + jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const id = 'k' + [...crypto.getRandomValues(new Uint8Array(10))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const at = now();
  const ordered = AUTOMATION_PERMISSIONS.filter((permission) => permissions.includes(permission));
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO automation_keys (id, name, key_hash, permissions, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      id, name, await automationKeyHash(key), JSON.stringify(ordered), user.email, at),
    auditStaff(env.DB, user, 'Automation key created', id, at, true),
  ]);
  // The only time the key is ever sent.
  return json({ key, id, name, permissions: ordered }, 201);
}

async function automationKeyRevoke(env, user, id) {
  const at = now();
  const [revoked] = await batch(env.DB, [
    stmt(env.DB, 'UPDATE automation_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', at, id),
    auditStaff(env.DB, user, 'Automation key revoked', id, at, true),
  ]);
  if (!(revoked?.meta?.changes > 0)) fail(404, 'This key was not found or is already revoked.');
  return json({ ok: true });
}

// Owners only (staffNeed: 'automations'). Returns null for any other path.
async function automationKeysRoute(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/automation-keys') {
    if (method === 'GET') {
      const rows = await all(stmt(env.DB, 'SELECT * FROM automation_keys ORDER BY revoked_at IS NOT NULL, created_at DESC'));
      return json({ keys: rows.map(automationKeyOut), permissions: AUTOMATION_PERMISSIONS });
    }
    if (method === 'POST') return automationKeyCreate(request, env, user);
    fail(405, 'Use GET or POST for automation keys.');
  }
  const match = pathname.match(/^\/api\/staff\/automation-keys\/([^/]+)$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!AUTOMATION_KEY_ID.test(id)) fail(404, 'This key was not found or is already revoked.');
  if (method === 'DELETE') return automationKeyRevoke(env, user, id);
  fail(405, 'Use DELETE to revoke a key.');
}

async function automationKeyFromRequest(request, env) {
  const header = request.headers.get('Authorization') || '';
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!AUTOMATION_KEY.test(key)) fail(401, AUTOMATION_KEY_BAD);
  const row = await stmt(env.DB, 'SELECT * FROM automation_keys WHERE key_hash = ? AND revoked_at IS NULL', await automationKeyHash(key)).first();
  if (!row) fail(401, AUTOMATION_KEY_BAD);
  const at = now();
  if (!row.last_seen_at || Date.parse(at) - Date.parse(row.last_seen_at) > 60000) {
    await run(stmt(env.DB, 'UPDATE automation_keys SET last_seen_at = ? WHERE id = ?', at, row.id));
  }
  return { id: 'key:' + row.id, email: 'key:' + row.name, name: row.name, keyId: row.id, permissions: JSON.parse(row.permissions) };
}

// A real calendar day (2026-02-30 is refused; an invalid Date would throw in toISOString).
const automationDayValid = (day) => {
  const time = AUTOMATION_DAY.test(day) ? Date.parse(day + 'T00:00:00Z') : NaN;
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
};

// A staff task from an outside tool. The record key makes a repeat safe: the same key answers 200 with the first task's id.
// 60 tasks an hour per key, counted from the activity log.
async function automationKeyTask(request, env, caller) {
  const input = await readJson(request, 8192);
  const title = automationText(input.title, 1, 160);
  if (!title) fail(422, 'Title: 1 to 160 characters.');
  const notes = input.notes == null || input.notes === '' ? null : automationText(input.notes, 1, 2000);
  if (input.notes != null && input.notes !== '' && !notes) fail(422, 'Notes: up to 2000 characters.');
  const assignee = cleanEmail(input.assignee);
  if (!assignee || !(await crmTeam(env)).some((person) => person.email === assignee)) fail(422, 'Assignee: a team member.');
  const dueOn = input.dueOn == null || input.dueOn === '' ? null : String(input.dueOn);
  if (dueOn !== null && !automationDayValid(dueOn)) fail(422, 'Due: a date as YYYY-MM-DD.');
  const recordKey = typeof input.recordKey === 'string' ? input.recordKey.toLowerCase() : '';
  if (!AUTOMATION_RECORD.test(recordKey)) fail(422, 'Send a recordKey of 32 hex characters.');
  const record = 'record:' + caller.keyId + ':' + recordKey;
  const known = async () => (await stmt(env.DB, 'SELECT value FROM automation_state WHERE key = ?', record).first())?.value;
  const earlier = await known();
  if (earlier) return json({ id: earlier });
  const at = now();
  const hourAgo = new Date(Date.parse(at) - 3600000).toISOString();
  const used = `(SELECT COUNT(*) FROM staff_activity WHERE actor_id = ?3 AND action = 'Automation: created task' AND occurred_at > ?4)`;
  const task = { id: crypto.randomUUID(), title, status: 'todo', priority: 'normal', assignee, dueOn };
  // The record and the task are written together, only while the key is under its hourly limit.
  const [claimed] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO automation_state (key, value, updated_at) SELECT ?1, ?2, ?5 WHERE ${used} < ?6
      ON CONFLICT(key) DO NOTHING`, record, task.id, caller.id, hourAgo, at, AUTOMATION_KEY_TASKS_PER_HOUR),
    stmt(env.DB, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
      checklist, position, created_by, created_at, updated_at, done_at)
      SELECT ?1, NULL, ?2, ?3, 'todo', 'normal', ?4, ?5, NULL, NULL, '[]', ?6, ?7, ?8, ?8, NULL
      WHERE (SELECT value FROM automation_state WHERE key = ?9) = ?1`,
    task.id, title, notes, assignee, dueOn, Date.now(), caller.email, at, record),
    trackActivity(env.DB, 'system', { id: caller.id, email: caller.email }, 'Automation: created task', task.id, at, { afterWrite: true }),
  ]);
  if (!(claimed?.meta?.changes > 0)) {
    const other = await known();
    if (other) return json({ id: other });
    fail(429, AUTOMATION_KEY_BUSY);
  }
  const mail = await crmTaskMailJob(env, task, { email: caller.email }, at);
  if (mail.length) await batch(env.DB, mail);
  return json({ id: task.id }, 201);
}

async function automationApiRoute(request, env, url) {
  const caller = await automationKeyFromRequest(request, env);
  const { pathname } = url;
  const method = request.method;
  const allowed = (permission) => { if (!caller.permissions.includes(permission)) fail(403, AUTOMATION_KEY_DENIED); };
  if (pathname === '/api/automation/steps') {
    if (method !== 'GET') fail(405, 'Use GET for steps.');
    allowed('steps:read');
    return json(await workflowStepData(env));
  }
  if (pathname === '/api/automation/tasks') {
    if (method !== 'POST') fail(405, 'Use POST to add a task.');
    allowed('tasks:write');
    return automationKeyTask(request, env, caller);
  }
  fail(404, 'This page was not found.');
}
