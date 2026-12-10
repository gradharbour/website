// Built-in automations (Operations > Workflow canvas; docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, 5.2-5.7).
// A rule listens for one event at one step and runs one action: a staff task, an email to the team or a signed webhook.
// Owners make and change rules; admins see them and run tests. No action may reach a customer, and events carry ids and
// plain categories only (never names, emails, messages or CV text).

// Every event a rule can start from: its step on the canvas and the fields a filter may compare. step.stuck fits every
// step (step '*') and matches only its own step, so it has no filter.
const AUTOMATION_EVENTS = Object.freeze({
  'enquiry.created': { step: 'enquiries', fields: ['source'], label: 'New website enquiry' },
  'fitcheck.created': { step: 'fit-checks', fields: ['source', 'recommended_service'], label: 'New fit check' },
  'call.booked': { step: 'intro-calls', fields: ['kind'], label: 'Intro call booked' },
  'signup.created': { step: 'sign-ups', fields: [], label: 'New sign-up' },
  'service.granted': { step: 'paid-services', fields: ['service'], label: 'Paid service given' },
  'scrape.finished': { step: 'job-search', fields: ['result'], label: 'Job scraper finished' },
  'resume.created': { step: 'cv-tailoring', fields: [], label: 'Tailored resume created' },
  'match.approved': { step: 'matches', fields: [], label: 'Match approved' },
  'application.sent': { step: 'applications', fields: [], label: 'Application sent' },
  'reply.received': { step: 'replies', fields: [], label: 'Employer reply received' },
  'support.created': { step: 'support', fields: [], label: 'New support question' },
  'mail.failed': { step: 'mail', fields: [], label: 'Email failed for good' },
  'knowledge.published': { step: 'knowledge', fields: [], label: 'Library entry published' },
  'step.stuck': { step: '*', fields: [], label: 'Step turned red' },
});
const AUTOMATION_ACTIONS = ['task', 'email', 'webhook'];
const AUTOMATION_RULE_ID = /^r[0-9a-f]{20}$/;
const AUTOMATION_STALE = 'Someone else changed this automation. Reload to see it.';
const AUTOMATION_WEBHOOK_BAD = 'Webhook: use an https address on a public host.';
// Hosts a webhook may never reach: names that only resolve inside a network, and our own site.
const AUTOMATION_PRIVATE_TLDS = new Set(['localhost', 'local', 'internal', 'lan', 'home', 'test', 'invalid', 'onion', 'arpa', 'corp', 'intranet']);

function automationId() {
  return 'r' + [...crypto.getRandomValues(new Uint8Array(10))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function automationStepLabel(id) {
  return WORKFLOW_STEPS.find(([step]) => step === id)?.[1] || id;
}

function automationOwnHosts(env) {
  const hosts = ['gradharbour.com'];
  for (const value of [env.GRADHARBOUR_ACCOUNT_ORIGIN, env.GRADHARBOUR_SITE_ORIGIN]) {
    try { if (value) hosts.push(new URL(value).hostname.toLowerCase()); } catch { /* not a URL: nothing to add */ }
  }
  return hosts;
}

// An https address on a named public host, default port, no user name or password. Returns the clean address or null.
function automationWebhookUrl(env, value) {
  if (typeof value !== 'string' || value.length > 500) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  if (AUTOMATION_PRIVATE_TLDS.has(host.split('.').at(-1))) return null;
  if (automationOwnHosts(env).some((own) => host === own || host.endsWith('.' + own))) return null;
  url.hash = '';
  return url.href;
}

function automationText(value, min, max) {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max ? value.trim() : null;
}

// Checks a rule from the staff page and returns its clean fields. Any problem answers 422 with one plain sentence.
async function automationRuleInput(env, input) {
  const name = automationText(input.name, 1, 80);
  if (!name) fail(422, 'Name: 1 to 80 characters.');
  const event = AUTOMATION_EVENTS[input.event] ? input.event : null;
  if (!event) fail(422, 'Choose an event.');
  const spec = AUTOMATION_EVENTS[event];
  const step = typeof input.step === 'string' ? input.step : '';
  if (spec.step === '*') {
    if (!WORKFLOW_STEPS.some(([id]) => id === step)) fail(422, 'Choose a step.');
  } else if (step !== spec.step) fail(422, `This event belongs to ${automationStepLabel(spec.step)}.`);
  const hasFilter = input.filterField != null && input.filterField !== '' || input.filterValue != null && input.filterValue !== '';
  const filterField = hasFilter ? input.filterField : null;
  const filterValue = hasFilter ? automationText(input.filterValue, 1, 80) : null;
  if (hasFilter && (!spec.fields.includes(filterField) || !filterValue)) fail(422, 'Filter: choose a field this event has.');
  const action = AUTOMATION_ACTIONS.includes(input.action) ? input.action : null;
  if (!action) fail(422, 'Choose an action: task, email or webhook.');
  const config = input.config && typeof input.config === 'object' && !Array.isArray(input.config) ? input.config : {};
  let clean;
  if (action === 'task') {
    const title = automationText(config.title, 1, 160);
    const fills = title ? [...title.matchAll(/\{([^}]*)\}/g)].map((match) => match[1]) : [];
    if (!title || fills.some((fill) => !['event', 'step', 'id'].includes(fill))) {
      fail(422, 'Task: a title of 1 to 160 characters; only {event}, {step} and {id} may be filled in.');
    }
    const assignee = cleanEmail(config.assignee);
    if (!assignee || !(await crmTeam(env)).some((person) => person.email === assignee)) fail(422, 'Task: assign it to a team member.');
    const dueDays = config.dueDays == null ? 1 : config.dueDays;
    if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 30) fail(422, 'Task: due in 0 to 30 days.');
    clean = { title, assignee, dueDays };
  } else if (action === 'email') {
    const team = new Set((await crmTeam(env)).map((person) => person.email));
    const to = Array.isArray(config.to) ? [...new Set(config.to.map(cleanEmail))] : [];
    if (!to.length || to.length > 5 || to.some((email) => !email || !team.has(email))) fail(422, 'Email: 1 to 5 team members.');
    const subject = automationText(config.subject, 1, 120);
    const text = automationText(config.text, 1, 1000);
    if (!subject || !text) fail(422, 'Email: a subject (1 to 120) and text (1 to 1000).');
    clean = { to, subject, text };
  } else {
    const url = automationWebhookUrl(env, config.url);
    if (!url) fail(422, AUTOMATION_WEBHOOK_BAD);
    clean = { url };
  }
  return { name, step, event, filterField, filterValue, action, config: clean };
}

function automationRuleOut(row) {
  let lastRun = null;
  try { lastRun = row.last_run ? JSON.parse(row.last_run) : null; } catch { lastRun = null; }
  return {
    id: row.id, name: row.name, step: row.step, event: row.event, filterField: row.filter_field, filterValue: row.filter_value,
    action: row.action, config: JSON.parse(row.config), enabled: row.enabled === 1, test: row.test === 1, version: row.version,
    createdBy: row.created_by, createdAt: row.created_at, updatedBy: row.updated_by, updatedAt: row.updated_at, lastRun,
  };
}

const AUTOMATION_RULE_SQL = `SELECT r.*, (SELECT json_object('status', u.status, 'at', COALESCE(u.done_at, u.created_at), 'note', u.note)
    FROM automation_runs u WHERE u.rule_id = r.id ORDER BY u.created_at DESC LIMIT 1) AS last_run
  FROM automation_rules r`;

async function automationRule(env, id) {
  const row = await stmt(env.DB, `${AUTOMATION_RULE_SQL} WHERE r.id = ?`, id).first();
  return row ? automationRuleOut(row) : null;
}

// Turning a rule on starts its event's cursor now when no other enabled rule listens for that event, so events from
// while nobody listened are never replayed. Runs only when the save it follows went through (the version matches).
function automationCursorStart(db, event, id, version, at) {
  return stmt(db, `INSERT INTO automation_state (key, value, updated_at)
    SELECT 'cursor:' || ?1, ?2, ?2
    WHERE EXISTS (SELECT 1 FROM automation_rules WHERE id = ?3 AND version = ?4 AND enabled = 1)
      AND NOT EXISTS (SELECT 1 FROM automation_rules WHERE event = ?1 AND enabled = 1 AND id <> ?3)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, event, at, id, version);
}

async function automationCreate(request, env, user) {
  const input = await readJson(request, 8192);
  const rule = await automationRuleInput(env, input);
  const enabled = input.enabled === true ? 1 : 0;
  const id = automationId();
  const at = now();
  // A new rule always starts in test mode: it shows what it would do until an owner turns test mode off.
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO automation_rules (id, name, step, event, filter_field, filter_value, action, config, enabled, test, version,
        created_by, created_at, updated_by, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, 1, ?10, ?11, ?10, ?11)`,
    id, rule.name, rule.step, rule.event, rule.filterField, rule.filterValue, rule.action, JSON.stringify(rule.config), enabled, user.email, at),
    auditStaff(env.DB, user, 'Automation rule created', id, at, true),
    ...(enabled ? [automationCursorStart(env.DB, rule.event, id, 1, at)] : []),
  ]);
  return json({ rule: await automationRule(env, id) }, 201);
}

async function automationChange(request, env, user, id) {
  const input = await readJson(request, 8192);
  if (!Number.isInteger(input.version) || input.version < 1) fail(422, 'Send the version you started from.');
  const before = await stmt(env.DB, 'SELECT event, enabled, test FROM automation_rules WHERE id = ?', id).first();
  if (!before) fail(404, 'This automation was not found.');
  const rule = await automationRuleInput(env, input);
  const enabled = typeof input.enabled === 'boolean' ? Number(input.enabled) : before.enabled;
  const test = typeof input.test === 'boolean' ? Number(input.test) : before.test;
  const at = now();
  const startsListening = enabled === 1 && !(before.enabled === 1 && before.event === rule.event);
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `UPDATE automation_rules SET name = ?1, step = ?2, event = ?3, filter_field = ?4, filter_value = ?5, action = ?6, config = ?7,
        enabled = ?8, test = ?9, version = version + 1, updated_by = ?10, updated_at = ?11 WHERE id = ?12 AND version = ?13`,
    rule.name, rule.step, rule.event, rule.filterField, rule.filterValue, rule.action, JSON.stringify(rule.config), enabled, test, user.email, at,
    id, input.version),
    auditStaff(env.DB, user, 'Automation rule changed', id, at, true),
    ...(startsListening ? [automationCursorStart(env.DB, rule.event, id, input.version + 1, at)] : []),
  ]);
  if (!(saved?.meta?.changes > 0)) fail(409, AUTOMATION_STALE);
  return json({ rule: await automationRule(env, id) });
}

// Deleting a rule fails its queued runs, so nothing it planned still happens.
async function automationDelete(env, user, id) {
  const at = now();
  const [, removed] = await batch(env.DB, [
    stmt(env.DB, "UPDATE automation_runs SET status = 'failed', note = 'Rule deleted', done_at = ?1, lease_until = NULL WHERE rule_id = ?2 AND status = 'queued'", at, id),
    stmt(env.DB, 'DELETE FROM automation_rules WHERE id = ?', id),
    auditStaff(env.DB, user, 'Automation rule deleted', id, at, true),
  ]);
  if (!(removed?.meta?.changes > 0)) fail(404, 'This automation was not found.');
  return json({ ok: true });
}

async function automationRuns(env, id) {
  if (!(await stmt(env.DB, 'SELECT 1 AS found FROM automation_rules WHERE id = ?', id).first())) fail(404, 'This automation was not found.');
  const rows = await all(stmt(env.DB, `SELECT id, event_id AS eventId, event_json AS event, status, attempts, note, test, created_at AS createdAt,
      done_at AS doneAt FROM automation_runs WHERE rule_id = ? ORDER BY created_at DESC, id DESC LIMIT 20`, id));
  return json({ runs: rows.map((row) => ({ ...row, event: JSON.parse(row.event), test: row.test === 1 })) });
}

async function automationsRoute(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/automations') {
    if (method === 'GET') {
      const rows = await all(stmt(env.DB, `${AUTOMATION_RULE_SQL} ORDER BY r.created_at, r.id`));
      return json({ rules: rows.map(automationRuleOut), events: AUTOMATION_EVENTS, steps: WORKFLOW_STEPS.map(([id]) => id) });
    }
    if (method === 'POST') return automationCreate(request, env, user);
    fail(405, 'Use GET or POST for automations.');
  }
  const match = pathname.match(/^\/api\/staff\/automations\/([^/]+)(?:\/(runs|test))?$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!AUTOMATION_RULE_ID.test(id)) fail(404, 'This automation was not found.');
  if (match[2] === 'runs') {
    if (method === 'GET') return automationRuns(env, id);
    fail(405, 'Use GET for runs.');
  }
  if (match[2] === 'test') fail(405, 'Tests are not available yet.');
  if (method === 'PUT') return automationChange(request, env, user, id);
  if (method === 'DELETE') return automationDelete(env, user, id);
  fail(405, 'Use PUT or DELETE for an automation.');
}
