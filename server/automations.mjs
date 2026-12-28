// Built-in automations (Operations > Workflow canvas; docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, 5.2-5.7).
// A rule listens for one event at one step and runs one action: a staff task, an email to the team, a signed webhook or a
// customer email draft. Owners make and change rules; admins see them and run tests. No action may reach a customer on its
// own: the customer email draft action only makes a draft from a published library email template, which waits in
// Operations > Messages > Emails to approve until a team member sends it (company audit item 93). Events carry ids and
// plain categories only (never names, emails, messages or CV text). Owners can also switch on ready-made starter rules.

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
  'whatsapp.handoff': { step: 'enquiries', fields: ['reason'], label: 'WhatsApp chat needs a person' },
  'applydesk.needs_person': { step: 'applications', fields: ['reason'], label: 'ApplyJet needs a person' },
  'mail.failed': { step: 'mail', fields: [], label: 'Email failed for good' },
  'knowledge.published': { step: 'knowledge', fields: [], label: 'Library entry published' },
  // Day 21 of a customer's deletion request (RETENTION.deletionTaskDays, retention.mjs); GDPR gives one month.
  'deletion.due': { step: 'sign-ups', fields: [], label: 'Deletion request waiting 21 days' },
  'step.stuck': { step: '*', fields: [], label: 'Step turned red' },
});
// Steps whose light can never be red: the Workflow map counts nothing waiting and no errors for them (WORKFLOW_SQL, workflow.mjs), so
// step.stuck would never fire there (QA 23 Dec 2026, F7).
const AUTOMATION_NEVER_RED = ['replies', 'interviews'];
// The values a filter can meet, for the fields with a fixed list: a mistyped value used to be saved and the rule then never ran (QA 23 Dec
// 2026, F8). Sources, kinds and WhatsApp reasons have no fixed list and take any text. A function, because the lists live in modules
// that come later in the bundle.
const automationFilterValues = () => ({
  'service.granted': { service: SERVICE_CATALOGUE.map((item) => ({ value: item.id, label: serviceChoiceName(item) })) },
  'fitcheck.created': { recommended_service: [...FUNNEL_SERVICES].map(([value, name]) => ({ value, label: serviceChoiceName({ name, onSale: serviceOnSale(value) }) })) },
  'scrape.finished': { result: [{ value: 'ok', label: 'Finished' }, { value: 'failed', label: 'Failed' }] },
  'applydesk.needs_person': { reason: QUEUE_REASONS.map((value) => ({ value, label: APPLYDESK_REASON_TEXT[value] || value })) },
});
// Stored actions (the CHECK of automation_rules.action). A customer email draft is stored as an 'email' rule whose config has
// audience 'customer'; the API and the page call it 'customer-email'.
const AUTOMATION_ACTIONS = ['task', 'email', 'webhook'];
// step.stuck on this step value fires for every step that turns red.
const AUTOMATION_ALL_STEPS = 'all-steps';
// The events a customer email draft may follow: each one is about one customer (the run keeps their id).
const AUTOMATION_CUSTOMER_EVENTS = ['signup.created', 'service.granted', 'resume.created', 'match.approved', 'application.sent', 'reply.received', 'support.created'];
// Ready-made rules an owner switches on in one press (Operations > Workflow > Starter automations). Each starts in test mode
// like every new rule; their emails and tasks go to the first owner either way. The place in the deletion email is DELETION_PLACE
// (retention.mjs), written out because that module comes later in the bundle; check-automation-starters.mjs checks they agree.
const AUTOMATION_STARTERS = Object.freeze([
  { key: 'red-step-email', name: 'Any step turns red: email the owner', step: AUTOMATION_ALL_STEPS, event: 'step.stuck', action: 'email',
    config: { subject: 'A workflow step turned red: {step}', text: 'The step "{step}" turned red on the Workflow map: something has waited too long or failed. Open the map to see what is waiting.' } },
  { key: 'deletion-email', name: 'Deletion request near its deadline: email the owner', step: 'sign-ups', event: 'deletion.due', action: 'email',
    config: { subject: 'A deletion request has waited 21 days', text: 'A customer asked us to delete their account 21 days ago. GDPR gives one month. Finish it in Operations > Control > Older engine > Needs attention.' } },
  { key: 'mail-failed-task', name: 'An email failed for good: task for the owner', step: 'mail', event: 'mail.failed', action: 'task',
    config: { title: 'An email failed for good ({id})', dueDays: 0 } },
]);
const AUTOMATION_RULE_ID = /^r[0-9a-f]{20}$/;
const AUTOMATION_STALE = 'Someone else changed this automation. Reload to see it.';
const AUTOMATION_WEBHOOK_BAD = 'Webhook: use an https address on a public host.';
// Hosts a webhook may never reach: names that only resolve inside a network, and our own site.
const AUTOMATION_PRIVATE_TLDS = new Set(['localhost', 'local', 'internal', 'lan', 'home', 'test', 'invalid', 'onion', 'arpa', 'corp', 'intranet']);

function automationId() {
  return 'r' + [...crypto.getRandomValues(new Uint8Array(10))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function automationStepLabel(id) {
  if (id === AUTOMATION_ALL_STEPS) return 'Any step';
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

// Trimmed text of min to max characters, or null. Control characters are refused like in field() (common.mjs; tab and new line may stay):
// a NUL character made the save itself fail with a 503 (QA 23 Dec 2026, G8).
function automationText(value, min, max) {
  if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value.trim())) return null;
  return value.trim().length >= min && value.trim().length <= max ? value.trim() : null;
}

// Checks a rule from the staff page and returns its clean fields. Any problem answers 422 with one plain sentence. kept is the filter
// value of a rule that is being saved switched off: it may stay as it was, so an old rule can always be turned off.
async function automationRuleInput(env, input, kept = null) {
  const name = automationText(input.name, 1, 80);
  if (!name) fail(422, 'Name: 1 to 80 characters.');
  const event = AUTOMATION_EVENTS[input.event] ? input.event : null;
  if (!event) fail(422, 'Choose an event.');
  const spec = AUTOMATION_EVENTS[event];
  const step = typeof input.step === 'string' ? input.step : '';
  if (spec.step === '*') {
    if (step !== AUTOMATION_ALL_STEPS && !WORKFLOW_STEPS.some(([id]) => id === step)) fail(422, 'Choose a step.');
  } else if (step !== spec.step) fail(422, `This event belongs to ${automationStepLabel(spec.step)}.`);
  const hasFilter = input.filterField != null && input.filterField !== '' || input.filterValue != null && input.filterValue !== '';
  const filterField = hasFilter ? input.filterField : null;
  const filterValue = hasFilter ? automationText(input.filterValue, 1, 80) : null;
  if (hasFilter && (!spec.fields.includes(filterField) || !filterValue)) fail(422, 'Filter: choose a field this event has.');
  const values = hasFilter ? automationFilterValues()[event]?.[filterField] : null;
  if (values && filterValue !== kept && !values.some((item) => item.value === filterValue)) {
    fail(422, `Filter: ${filterField} must be one of ${values.map((item) => item.value).join(', ')}.`);
  }
  const action = AUTOMATION_ACTIONS.includes(input.action) || input.action === 'customer-email' ? input.action : null;
  if (!action) fail(422, 'Choose an action: task, email, webhook or customer email draft.');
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
  } else if (action === 'customer-email') {
    if (!AUTOMATION_CUSTOMER_EVENTS.includes(event)) fail(422, 'Customer email: choose an event about one customer.');
    const template = typeof config.template === 'string' ? config.template.slice(0, 80) : '';
    if (!(await automationTemplates(env)).some((item) => item.id === template)) fail(422, 'Customer email: choose a published email template from the library.');
    return { name, step, event, filterField, filterValue, action: 'email', config: { audience: 'customer', template } };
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

// The published library email templates a customer email draft may use: [{ id, title }].
async function automationTemplates(env) {
  const rows = await all(stmt(env.DB, "SELECT id, published FROM kb_entries WHERE state = 'published' AND published IS NOT NULL ORDER BY sort, id"));
  return rows.map((row) => ({ id: row.id, entry: kbParse(row.published, {}) }))
    .filter(({ entry }) => entry.kind === 'template' && entry.channel === 'email' && !(entry.surfaces || []).includes('bot-system'))
    .map(({ id, entry }) => ({ id, title: String(entry.title || id) }));
}

// The place the deletion starter named until 23 Dec 2026: the menu never had it. A rule switched on before that keeps it in its saved
// text, so it is put right wherever a rule is read (the page, the email and a test run).
const AUTOMATION_OLD_PLACE = 'Operations > Application service > Deletion requests';

function automationRuleOut(row) {
  let lastRun = null;
  try { lastRun = row.last_run ? JSON.parse(row.last_run) : null; } catch { lastRun = null; }
  const config = JSON.parse(row.config);
  if (typeof config.text === 'string') config.text = config.text.replaceAll(AUTOMATION_OLD_PLACE, DELETION_PLACE);
  return {
    id: row.id, name: row.name, step: row.step, event: row.event, filterField: row.filter_field, filterValue: row.filter_value,
    action: row.action === 'email' && config.audience === 'customer' ? 'customer-email' : row.action, config, enabled: row.enabled === 1, test: row.test === 1, version: row.version,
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

function automationCanBeStuck(rule) {
  if (rule.event === 'step.stuck' && AUTOMATION_NEVER_RED.includes(rule.step)) fail(422, `${automationStepLabel(rule.step)} never turns Stuck: choose another event.`);
}

async function automationCreate(request, env, user) {
  const input = await readJson(request, 8192);
  const rule = await automationRuleInput(env, input);
  automationCanBeStuck(rule);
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
  const before = await stmt(env.DB, 'SELECT step, event, filter_value, enabled, test FROM automation_rules WHERE id = ?', id).first();
  if (!before) fail(404, 'This automation was not found.');
  const rule = await automationRuleInput(env, input, input.enabled === false ? before.filter_value : null);
  // A rule saved with step.stuck before that check may still be changed or turned off.
  if (rule.event !== before.event || rule.step !== before.step) automationCanBeStuck(rule);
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

// The engine (spec 5.4-5.6). Every 5 minutes automationTick reads new rows for each event an enabled rule listens for,
// queues one run per matching rule and runs what is due. Runs use the rule as it is when they run.
const AUTOMATION_BACKOFF_MINUTES = [5, 15, 60, 360];
const AUTOMATION_ATTEMPTS = 5;
const AUTOMATION_PER_TICK = 25;
const AUTOMATION_LEASE_MS = 120000;
const AUTOMATION_KEEP_DAYS = 90;
const AUTOMATION_ACTOR = Object.freeze({ id: 'automation', email: 'automation' });
// Workers Free allows 50 subrequests (D1 calls and fetches) per invocation; a batch counts once. A tick counts its own and starts
// no more work than fits in 45: the scan reads every event type in one batch, and each run is budgeted at its worst case (a task:
// team read, settings read, write batch, result write). What does not fit waits for the next tick.
const AUTOMATION_TICK_CALLS = 45;
const AUTOMATION_RUN_CALLS = 4;
// The steps of a tick that need room in the budget, with the words the self-check uses. A step the tick had no room for is noted with
// the minute its wait began, in one JSON object in automation_state 'tick_waiting' (that table takes 400 characters a value); running
// takes it out again. A step that waits OPS_STEP_WAIT_HOURS opens an alert (ops-alerts.mjs; found 22 Dec 2026: the job emails were
// never read once three automations were on, and nobody was told).
const AUTOMATION_WAITING = 'tick_waiting';
const AUTOMATION_STEPS = { mail: 'Job emails and follow-ups', purge: 'Portal password clean-up', watchdog: 'ApplyJet watchdog', mailboxes: 'Job mailbox check',
  needs: 'Needs a person digest', cloud: 'Cloud session clean-up', forms: 'Forms that wait for the AI', start: 'Ready customers start by themselves', 'customer-mail': 'Customer emails', pause: 'ApplyJet start and pause emails',
  drafts: 'Email drafts', support: 'Support AI drafts', 'jobs-fill': 'Jobs found for customers' };

// Wraps env.DB for one tick so every D1 call (a batch counts once) adds to meter.used; fetches are added by the runner.
function automationMeter(env) {
  const meter = { used: 0 };
  const real = new WeakMap();
  const wrap = (statement) => {
    const proxy = new Proxy(statement, {
      get(target, name) {
        if (name === 'bind') return (...args) => wrap(target.bind(...args));
        if (name === 'first' || name === 'all' || name === 'run' || name === 'raw') return (...args) => { meter.used += 1; return target[name](...args); };
        const value = Reflect.get(target, name);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    real.set(proxy, statement);
    return proxy;
  };
  const db = env.DB;
  meter.env = Object.create(env, { DB: { value: {
    prepare: (query) => wrap(db.prepare(query)),
    batch: (list) => { meter.used += 1; return db.batch(list.map((item) => real.get(item) || item)); },
  } } });
  return meter;
}

// Where each event comes from: the tables it needs and one query returning id, ts (the time it happened), candidate and the
// filter fields, oldest first, from the cursor (?1). Ids and categories only: never names, emails, messages or files.
const AUTOMATION_SOURCES = {
  'enquiry.created': [['public_enquiries'], `SELECT id, created_at AS ts, NULL AS candidate, source FROM public_enquiries
    WHERE created_at >= ?1 AND spam_status <> 'spam' ORDER BY created_at, id LIMIT 100`],
  'fitcheck.created': [['funnel_leads'], `SELECT id, created_at AS ts, NULL AS candidate, source, recommended_service FROM funnel_leads
    WHERE created_at >= ?1 ORDER BY created_at, id LIMIT 100`],
  // A moved call keeps its booking: only new bookings count.
  'call.booked': [['intro_calls'], `SELECT id, created_at AS ts, candidate_id AS candidate, kind FROM intro_calls
    WHERE created_at >= ?1 AND moved_from IS NULL ORDER BY created_at, id LIMIT 100`],
  'signup.created': [['candidates'], `SELECT id, created_at AS ts, id AS candidate FROM candidates
    WHERE created_at >= ?1 ORDER BY created_at, id LIMIT 100`],
  'service.granted': [['customer_services'], `SELECT id, granted_at AS ts, candidate_id AS candidate, service FROM customer_services
    WHERE granted_at >= ?1 AND removed_at IS NULL ORDER BY granted_at, id LIMIT 100`],
  'resume.created': [['application_cv_versions'], `SELECT id, created_at AS ts, candidate_id AS candidate FROM application_cv_versions
    WHERE created_at >= ?1 ORDER BY created_at, id LIMIT 100`],
  // A role the customer applied to alone is kept as approved, so nobody is asked to decide it (agents.mjs), but the team approved nothing:
  // a draft would tell the customer about their own application as our work (QA 23 Dec 2026, E3).
  'match.approved': [['matches'], `SELECT id, decided_at AS ts, candidate_id AS candidate FROM matches
    WHERE decision = 'approved' AND decided_at >= ?1 AND NOT ${mailSelfApplied('matches.id')} ORDER BY decided_at, id LIMIT 100`],
  // The time is that of the activity written in one batch with a new application: the engine dates the application itself by when it
  // was sent, often hours earlier, and updated_at also moves on every later change, so an old application marked rejected used to
  // tell the customer "we applied for you" (QA 23 Dec 2026, F1). Imported past applications and ones a customer recorded have
  // another activity: we did not send those. A tracking number starts with the day of its activity (trackingId, common.mjs), so its
  // index reads only the activity since the cursor's day; from the applications it would read a customer's whole log for each one
  // changed since the cursor. CROSS JOIN keeps that order.
  'application.sent': [['applications', 'matches', 'staff_activity'], `SELECT a.id, MIN(s.occurred_at) AS ts, m.candidate_id AS candidate
    FROM staff_activity s CROSS JOIN applications a ON a.id = s.subject_id CROSS JOIN matches m ON m.id = a.match_id
    WHERE s.tracking_id >= 'T' || substr(replace(?1, '-', ''), 3, 6) AND s.occurred_at >= ?1
      AND s.action IN ('Application recorded', 'Application submitted by the engine')
    GROUP BY a.id ORDER BY ts, a.id LIMIT 100`],
  'reply.received': [['application_updates'], `SELECT id, created_at AS ts, candidate_id AS candidate FROM application_updates
    WHERE created_at >= ?1 ORDER BY created_at, id LIMIT 100`],
  // Not the notices ApplyJet puts on a customer's dashboard (applydeskAskCustomer): those come from the team. Both spellings of its name (applydeskBothNames).
  'support.created': [['support_messages'], `SELECT id, created_at AS ts, candidate_id AS candidate FROM support_messages
    WHERE created_at >= ?1 AND message NOT LIKE 'Apply Desk:%' AND message NOT LIKE 'ApplyJet:%' ORDER BY created_at, id LIMIT 100`],
  // A WhatsApp chat handed to the team (whatsapp.mjs). A chat handed over again later is a new event.
  'whatsapp.handoff': [['wa_chats'], `SELECT id || '@' || handoff_at AS id, handoff_at AS ts, NULL AS candidate, handoff_reason AS reason FROM wa_chats
    WHERE handoff_at >= ?1 ORDER BY handoff_at, id LIMIT 100`],
  // A role entering Needs a person (needs_person_at is stamped by a trigger, whichever code moved it); entering again is a new event.
  'applydesk.needs_person': [['applydesk_queue'], `SELECT match_id || '@' || needs_person_at AS id, needs_person_at AS ts, candidate_id AS candidate, reason FROM applydesk_queue
    WHERE needs_person_at >= ?1 ORDER BY needs_person_at, match_id LIMIT 100`],
  // Final failures only: a job still being retried has no done_at.
  'mail.failed': [['crm_jobs'], `SELECT id, done_at AS ts, NULL AS candidate, topic FROM crm_jobs
    WHERE done_at >= ?1 AND error IS NOT NULL ORDER BY done_at, id LIMIT 100`],
  'knowledge.published': [['kb_versions'], `SELECT entry_id || ':' || version AS id, at AS ts, NULL AS candidate FROM kb_versions
    WHERE action = 'publish' AND at >= ?1 ORDER BY at, entry_id LIMIT 100`],
  // Day 21 of a deletion request (21 = RETENTION.deletionTaskDays; RETENTION is defined later in the bundle, so the number is
  // written here and check-automation-starters.mjs checks they agree). Only days that have come: the cursor never runs ahead.
  'deletion.due': [['service_deletion_requests'], `SELECT candidate_id || '@' || requested_at AS id, strftime('%Y-%m-%dT%H:%M:%fZ', requested_at, '+21 days') AS ts,
      candidate_id AS candidate FROM service_deletion_requests
    WHERE strftime('%Y-%m-%dT%H:%M:%fZ', requested_at, '+21 days') >= ?1 AND strftime('%Y-%m-%dT%H:%M:%fZ', requested_at, '+21 days') <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    ORDER BY ts, candidate_id LIMIT 100`],
  // The job scraper keeps only its latest run, in service_control last_run.
  'scrape.finished': [['service_control'], "SELECT value FROM service_control WHERE key = 'last_run'"],
};

const automationOrigin = (env) => {
  try { return new URL(env.GRADHARBOUR_ACCOUNT_ORIGIN || 'https://gradharbour.com').origin; } catch { return 'https://gradharbour.com'; }
};
const automationLink = (env) => automationOrigin(env) + '/staff#workflow';
const automationLater = (at, ms) => new Date(Date.parse(at) + ms).toISOString();

function automationEvent(env, type, step, row, at) {
  const data = { id: String(row.id) };
  for (const field of AUTOMATION_EVENTS[type].fields) data[field] = row[field] ?? null;
  return { id: type + ':' + row.id, type, at: row.ts || at, step, test: false, data, link: automationLink(env), candidate: row.candidate || null };
}

const automationStateSet = (db, key, value, at, onlyLater = false) => stmt(db, `INSERT INTO automation_state (key, value, updated_at)
  VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  ${onlyLater ? 'WHERE excluded.value > automation_state.value' : ''}`, key, value, at);

// One event type's rows since its cursor. read is readTogether's list, so the types asked about together are one database call.
async function automationSourceRows(read, type, cursor) {
  const [, query] = AUTOMATION_SOURCES[type];
  if (type !== 'scrape.finished') return read(query, cursor);
  const [row] = await read(query);
  let last = null;
  try { last = row ? JSON.parse(row.value) : null; } catch { last = null; }
  if (!last?.at || last.at < cursor) return [];
  return [{ id: last.at, ts: last.at, candidate: null, result: last.discoveryFailure ? 'failed' : 'ok' }];
}

// step.stuck: a step whose light turned red since the last look. The light of every step is kept (state: the scan's own read of
// automation_state), so a step that stays red fires once. It looks once an hour (stuck_at): a step turns red after hours or days, and
// failed mail has its own event (mail.failed), so a look every few minutes only cost the database.
const AUTOMATION_STUCK_MS = 3600000;
async function automationStuck(env, at, writes, state) {
  if (state.get('stuck_at') > automationLater(at, -AUTOMATION_STUCK_MS)) return [];
  writes.push(automationStateSet(env.DB, 'stuck_at', at, at));
  const { steps } = await workflowStepData(env, null, { lightOnly: true, without: AUTOMATION_NEVER_RED });
  const kept = new Map([...state].filter(([key]) => key.startsWith('light:')).map(([key, value]) => [key.slice(6), value]));
  const events = [];
  for (const step of steps) {
    if (kept.get(step.id) === step.light) continue;
    if (step.light === 'red') {
      events.push({ id: `step.stuck:${step.id}:${at}`, type: 'step.stuck', at, step: step.id, test: false,
        data: { id: step.id, waiting: step.waiting, errors: step.errors }, link: automationLink(env), candidate: null });
    }
    writes.push(automationStateSet(env.DB, 'light:' + step.id, step.light, at));
  }
  return events;
}

const automationMatches = (rule, event) => rule.event === event.type
  && (rule.step === event.step || (rule.step === AUTOMATION_ALL_STEPS && AUTOMATION_EVENTS[rule.event]?.step === '*'))
  && (!rule.filterField || String(event.data[rule.filterField] ?? '') === rule.filterValue);

// A run made with a lease (Run test) is claimed at once, so its first attempt is already counted.
function automationQueue(db, rule, event, at, extra = {}) {
  const { candidate, ...stored } = event;
  return stmt(db, `INSERT INTO automation_runs (id, rule_id, event_id, event_json, candidate_id, status, attempts, next_at, lease_until, test, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, 'queued', CASE WHEN ?7 IS NULL THEN 0 ELSE 1 END, ?6, ?7, ?8, ?6
    WHERE ?5 IS NULL OR EXISTS (SELECT 1 FROM candidates WHERE id = ?5)
    ON CONFLICT(rule_id, event_id) DO NOTHING`,
  extra.runId || crypto.randomUUID(), rule.id, event.id, JSON.stringify(stored), candidate, at, extra.leaseUntil || null, rule.test ? 1 : 0);
}

// Queues one run per new event and matching enabled rule, then moves each cursor to the newest event seen. Two scans at
// once queue nothing twice (one run per rule and event) and never move a cursor back. Every event type is read in one database
// call. A scan that finds a lot (100 events) stops there and starts from the next type in the next tick (scan_next).
async function automationScan(env, at) {
  const { list } = readTogether(env.DB);
  const [ruleRows, tableRows, stateRows] = await Promise.all([
    list('SELECT * FROM automation_rules WHERE enabled = 1'),
    list("SELECT name FROM sqlite_master WHERE type = 'table'"),
    // Ranges, not LIKE: LIKE reads every key of the table (';' is the character after ':').
    list("SELECT key, value FROM automation_state WHERE (key >= 'cursor:' AND key < 'cursor;') OR (key >= 'light:' AND key < 'light;') OR key IN ('scan_next', 'stuck_at')"),
  ]);
  if (!ruleRows.length) return 0;
  const rules = ruleRows.map(automationRuleOut);
  const tables = new Set(tableRows.map((row) => row.name));
  const state = new Map(stateRows.map((row) => [row.key, row.value]));
  const writes = [];
  const events = [];
  const listened = new Set(rules.map((rule) => rule.event));
  const types = Object.keys(AUTOMATION_EVENTS).filter((type) => listened.has(type));
  const ready = (type) => type !== 'step.stuck' && AUTOMATION_SOURCES[type][0].every((name) => tables.has(name));
  const found = new Map(await Promise.all(types.filter((type) => ready(type) && state.get('cursor:' + type))
    .map(async (type) => [type, await automationSourceRows(list, type, state.get('cursor:' + type))])));
  // Start where the last scan stopped, so every type gets its turn however busy the others are.
  const first = Math.max(0, types.indexOf(state.get('scan_next')));
  let read = 0;
  for (const type of [...types.slice(first), ...types.slice(0, first)]) {
    if (read && events.length >= 100) break;
    read += 1;
    if (type === 'step.stuck') { events.push(...await automationStuck(env, at, writes, state)); continue; }
    if (!ready(type)) continue;
    const key = 'cursor:' + type;
    const cursor = state.get(key);
    if (!cursor) { writes.push(automationStateSet(env.DB, key, at, at, true)); continue; }
    const rows = found.get(type);
    events.push(...rows.map((row) => automationEvent(env, type, AUTOMATION_EVENTS[type].step, row, at)));
    const newest = rows.reduce((latest, row) => (row.ts > latest ? row.ts : latest), cursor);
    if (newest > cursor) writes.push(automationStateSet(env.DB, key, newest, at, true));
    // 100 or more rows with exactly one time (only a bulk write makes that) fill every read: step over that moment, or nothing after it
    // is ever read. Events of it past the first 100 are left out (QA 23 Dec 2026, F10).
    else if (rows.length >= 100) {
      console.error('Automation events left out:', type, 'has 100 or more events at', newest);
      writes.push(automationStateSet(env.DB, key, automationLater(newest, 1), at, true));
    }
  }
  writes.push(automationStateSet(env.DB, 'scan_next', types[(first + read) % types.length], at));
  const queued = events.flatMap((event) => rules.filter((rule) => automationMatches(rule, event)).map((rule) => automationQueue(env.DB, rule, event, at)));
  let count = 0;
  const statements = [...queued, ...writes];
  for (let start = 0; start < statements.length; start += 50) {
    const results = await batch(env.DB, statements.slice(start, start + 50));
    count += results.slice(0, Math.max(0, queued.length - start)).reduce((sum, result) => sum + (result?.meta?.changes || 0), 0);
  }
  return count;
}

const automationFill = (text, event) => String(text).replace(/\{(event|step|id)\}/g, (_, name) => (name === 'event' ? event.type
  : name === 'step' ? automationStepLabel(event.step) : String(event.data?.id ?? '')));

async function automationTask(env, rule, event, at) {
  const assignee = event.test ? ownerEmails(env)[0] : rule.config.assignee;
  if (!assignee) return { ok: false, final: true, note: 'Task needs an owner email (GRADHARBOUR_OWNER_EMAIL).' };
  if (!(await crmTeam(env)).some((person) => person.email === assignee)) return { ok: false, final: true, note: 'Assignee is no longer on the team' };
  const dueDays = Number.isInteger(rule.config.dueDays) ? rule.config.dueDays : 1;
  const task = { id: crypto.randomUUID(), title: ((event.test ? '[Test] ' : '') + automationFill(rule.config.title, event)).slice(0, 200),
    status: 'todo', priority: 'normal', assignee, dueOn: automationLater(at, dueDays * 86400000).slice(0, 10) };
  const notes = `Made by the automation "${rule.name}" (${event.type}, ${event.data?.id ?? ''}). Open the Workflow tab: ${event.link}`;
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id,
      checklist, position, created_by, created_at, updated_at, done_at) VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, '[]', ?8, 'automation', ?9, ?9, NULL)`,
    task.id, task.title, notes.slice(0, 2000), task.status, task.priority, task.assignee, task.dueOn, Date.now(), at),
    trackActivity(env.DB, 'system', { ...AUTOMATION_ACTOR }, 'Automation: created task', task.id, at),
    // An email about a failed email would fail too while mail is down, and fire mail.failed again.
    ...(event.type === 'mail.failed' ? [] : await crmTaskMailJob(env, task, AUTOMATION_ACTOR, at)),
  ]);
  return { ok: true, note: 'Task created' + (event.test ? ' for the owner (test mode)' : '') };
}

// At most this many automation emails a UTC day: the Resend free plan sends 100 a day, and sign-in codes and customer mail
// need the rest. Counted from today's sent runs (their note is written only by automationEmail below).
const AUTOMATION_EMAILS_PER_DAY = 50;

// Email goes to team members only (staff list checked again now), through Resend, from noreply@ the site's domain.
async function automationEmail(env, rule, event) {
  const key = typeof env.GRADHARBOUR_RESEND_KEY === 'string' && ACCOUNT_EMAIL_RESEND_KEY.test(env.GRADHARBOUR_RESEND_KEY) ? env.GRADHARBOUR_RESEND_KEY : null;
  if (!key) return { ok: false, final: true, note: 'Email needs Resend' };
  const dayStart = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
  const today = await stmt(env.DB, `SELECT COUNT(*) AS n FROM automation_runs WHERE status = 'ok' AND done_at >= ?1
    AND note LIKE 'Email sent to %'`, dayStart).first();
  if ((today?.n || 0) >= AUTOMATION_EMAILS_PER_DAY) return { ok: false, final: true, note: 'Daily limit of ' + AUTOMATION_EMAILS_PER_DAY + ' automation emails reached' };
  const team = new Set((await crmTeam(env)).map((person) => person.email));
  const to = event.test ? ownerEmails(env).slice(0, 1) : rule.config.to.filter((email) => team.has(email));
  if (!to.length) return { ok: false, final: true, note: 'No team member to email' };
  const host = new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
  const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'gradharbour-site' },
    body: JSON.stringify({ from: 'GradHarbour <noreply@' + host + '>', to,
      subject: ((event.test ? '[Test] ' : '') + automationFill(rule.config.subject, event)).slice(0, 140),
      text: automationFill(rule.config.text, event) + '\n\nOpen the Workflow tab: ' + event.link + '\n\nSent by the GradHarbour automation "' + rule.name + '".' }) });
  return response.ok ? { ok: true, note: 'Email sent to ' + to.length + (to.length === 1 ? ' person' : ' people') } : { ok: false, note: 'Resend answered ' + response.status };
}

// A customer email draft: the rule's published library email template, filled for the customer of the event, saved in
// Operations > Messages > Emails to approve (mail_drafts, kind 'automation'). It never sends anything. In test mode the draft
// is addressed to the first owner, so even a sent test reaches only the owner. A template with a placeholder that has no
// value, or wording the email rules refuse, makes no draft.
async function automationCustomerDraft(env, rule, event, candidateId) {
  const row = await stmt(env.DB, "SELECT published FROM kb_entries WHERE id = ? AND state = 'published'", rule.config.template).first();
  const entry = kbParse(row?.published, null);
  if (!entry || entry.kind !== 'template' || entry.channel !== 'email') return { ok: false, final: true, note: 'The email template is not published' };
  let person;
  if (event.test) {
    const owner = ownerEmails(env)[0];
    if (!owner) return { ok: false, final: true, note: 'A test needs an owner email (GRADHARBOUR_OWNER_EMAIL).' };
    person = { email: owner, name: '' };
  } else {
    if (!candidateId) return { ok: false, final: true, note: 'This event has no customer' };
    person = await stmt(env.DB, `SELECT c.email, ${CUSTOMER_NAME} AS name, EXISTS (SELECT 1 FROM service_deletion_requests r WHERE r.candidate_id = c.id) AS leaving
      FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE c.id = ?`, candidateId).first();
    if (!person?.email) return { ok: false, final: true, note: 'The customer was not found' };
    if (person.leaving) return { ok: false, final: true, note: 'The customer asked for their account to be deleted' };
  }
  const text = String(entry.subject || '') + '\n' + String(entry.answer || '');
  const live = /\{(?!(?:first_name|name|email)\})[a-z_]+\}/.test(text) ? (await knowledgeLive(env)).values : {};
  const values = { ...live, first_name: supportFirstName(person.name) || 'there', name: String(person.name || '').trim().slice(0, 100) || 'there', email: person.email };
  const subject = knowledgeFill(entry.subject, values);
  const body = knowledgeFill(entry.answer, values);
  if (!subject?.trim() || !body?.trim()) return { ok: false, final: true, note: 'The template has a placeholder with no value' };
  const problems = copyProblems(subject + '\n' + body, 'email');
  if (problems.length) return { ok: false, final: true, note: ('The template breaks the email rules: ' + problems.join(' ')).slice(0, 300) };
  const [saved] = await batch(env.DB, [mailDraftInsert(env.DB, now(), { sourceKey: 'auto:' + rule.id + ':' + event.id, kind: 'automation',
    candidateId: event.test ? null : candidateId, to: person.email, subject: (event.test ? '[Test] ' : '') + subject, body,
    note: 'Made by the automation "' + rule.name + '" from the library template "' + String(entry.title || rule.config.template) + '"'
      + (event.test ? ', in test mode, so it is addressed to the owner.' : '.') })]);
  return { ok: true, note: saved?.meta?.changes > 0 ? 'Draft made in Emails to approve' + (event.test ? ' (to the owner, test mode)' : '') : 'The draft was already made' };
}

const automationHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

// A webhook gets the event (ids only) signed with AUTOMATION_SIGNING_SECRET, follows no redirect and waits 10 seconds.
async function automationWebhook(env, rule, event, deliveryId) {
  const secret = env.AUTOMATION_SIGNING_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) return { ok: false, final: true, note: 'Webhook needs AUTOMATION_SIGNING_SECRET' };
  const url = automationWebhookUrl(env, rule.config.url);
  if (!url) return { ok: false, final: true, note: AUTOMATION_WEBHOOK_BAD };
  const body = JSON.stringify(event);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = automationHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  let response;
  try {
    response = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), body,
      headers: { 'content-type': 'application/json', 'user-agent': 'gradharbour-automations', 'x-gradharbour-event': event.type,
        'x-gradharbour-delivery': deliveryId, 'x-gradharbour-signature': 'sha256=' + signature } });
  } catch (error) {
    return { ok: false, note: error?.name === 'TimeoutError' ? 'Webhook did not answer in 10 seconds' : 'Webhook could not be reached' };
  }
  return { ok: response.status >= 200 && response.status < 300, note: 'Webhook answered ' + response.status };
}

// Runs one claimed run (its attempt already counted by the claim) with its rule as it is now (row; null when deleted). A
// failure is tried again after 5, 15, 60 and 360 minutes and fails for good after the fifth attempt; a missing setting fails
// at once. A test run gets one attempt. Counting the attempt at the claim means a tick that stops after the action but
// before this write repeats the action at most until the fifth attempt, never forever.
async function automationRunOne(env, run, row, at, meter = { used: 0 }) {
  // (A customer email draft fetches nothing: its database calls are on the meter already.)
  let event = null;
  try { event = JSON.parse(run.event_json); } catch { event = null; }
  const trial = String(run.event_id).startsWith('test:');
  let result;
  if (!row) result = { ok: false, final: true, note: 'Rule deleted' };
  else if (!event) result = { ok: false, final: true, note: 'Event could not be read' };
  else if (row.enabled !== 1 && !trial) result = { ok: false, final: true, note: 'Rule turned off' };
  const rule = row ? automationRuleOut(row) : null;
  const sent = event && rule ? { ...event, test: event.test === true || rule.test } : event;
  if (!result) {
    if (rule.action === 'email' || rule.action === 'webhook') meter.used += 1;
    try {
      result = rule.action === 'task' ? await automationTask(env, rule, sent, at)
        : rule.action === 'customer-email' ? await automationCustomerDraft(env, rule, sent, run.candidate_id)
          : rule.action === 'email' ? await automationEmail(env, rule, sent) : await automationWebhook(env, rule, sent, run.id);
    } catch (error) {
      result = { ok: false, note: 'The action stopped: ' + String(error?.name || 'Error').slice(0, 60) };
    }
  }
  const attempts = Math.max(1, run.attempts);
  const done = result.ok || result.final || trial || attempts >= AUTOMATION_ATTEMPTS;
  const status = result.ok ? 'ok' : done ? 'failed' : 'queued';
  const nextAt = done ? run.next_at : automationLater(at, AUTOMATION_BACKOFF_MINUTES[attempts - 1] * 60000);
  await stmt(env.DB, `UPDATE automation_runs SET status = ?1, attempts = ?2, next_at = ?3, note = ?4, test = ?5, done_at = ?6, lease_until = NULL
    WHERE id = ?7`, status, attempts, nextAt, String(result.note || '').slice(0, 300), sent?.test ? 1 : run.test, done ? at : null, run.id).run();
  return status;
}

// Claims as many due runs as the tick's budget allows (at most 25) in one statement, which also counts their attempt: a
// claim another tick holds (its lease is live) is skipped, so no action runs twice. Then loads their rules in one read.
async function automationRunDue(env, at, meter = { used: 0 }) {
  const room = Math.min(AUTOMATION_PER_TICK, Math.floor((AUTOMATION_TICK_CALLS - meter.used - 4) / AUTOMATION_RUN_CALLS));
  if (room < 1) return 0;
  const claimAt = now();
  const claimed = (await all(stmt(env.DB, `UPDATE automation_runs SET lease_until = ?1, attempts = attempts + 1
    WHERE id IN (SELECT id FROM automation_runs WHERE status = 'queued' AND next_at <= ?2 AND (lease_until IS NULL OR lease_until < ?3)
      ORDER BY next_at, created_at, id LIMIT ?4)
    AND status = 'queued' AND (lease_until IS NULL OR lease_until < ?3) RETURNING *`,
  automationLater(claimAt, AUTOMATION_LEASE_MS), at, claimAt, room)))
    .sort((a, b) => (a.next_at + a.created_at + a.id < b.next_at + b.created_at + b.id ? -1 : 1));
  if (!claimed.length) return 0;
  const rules = new Map((await all(stmt(env.DB, 'SELECT * FROM automation_rules WHERE id IN (SELECT value FROM json_each(?1))',
    JSON.stringify([...new Set(claimed.map((run) => run.rule_id))])))).map((row) => [row.id, row]));
  for (const run of claimed) {
    const row = rules.get(run.rule_id) || null;
    // A customer email draft takes up to 9 calls (the library's live values among them), more than a run's budget: one that
    // no longer fits gives its claim back (its attempt uncounted) and runs on the next tick.
    if (row?.action === 'email' && kbParse(row.config, {}).audience === 'customer' && AUTOMATION_TICK_CALLS - meter.used < 10) {
      await stmt(env.DB, 'UPDATE automation_runs SET lease_until = NULL, attempts = attempts - 1 WHERE id = ? AND attempts > 0', run.id).run();
      continue;
    }
    await automationRunOne(env, run, row, claimAt, meter);
  }
  return claimed.length;
}

// The 5-minute cron, within the Free plan's 50 calls (automationMeter). Once a day it also clears finished runs older than
// 90 days. Each step keeps its own errors, so one broken step never stops the others; the steps that failed are recorded as
// one ops_runs row (job 'automation-steps', their names only), which the self-check turns into an alert (ops-alerts.mjs).
// A tick that finishes stamps automation_state 'tick_done' (AUTOMATION_HEARTBEAT): with no stamp for OPS_HEARTBEAT_MINUTES the
// self-check raises a red alert, so a stopped job is seen (QA 17 Dec 2026, G15).
const AUTOMATION_HEARTBEAT = 'tick_done';
async function automationTick(env) {
  const at = now();
  const meter = automationMeter(env);
  const failed = [];
  const stepFailed = (label, error) => {
    failed.push(label);
    console.error(label + ' failed:', error?.name || 'Error');
  };
  // Each step with a place in the budget: run it when there is room, else note that it waits (AUTOMATION_WAITING).
  const waiting = {};
  const ran = {};
  const step = async (name, room, label, work) => {
    if (!room) {
      waiting[name] = at.slice(0, 16);
      console.error(label + ' skipped: no room left in this tick (' + meter.used + ' calls used)');
      return;
    }
    ran[name] = null;
    try { await work(); } catch (error) { stepFailed(label, error); }
  };
  try { await automationScan(meter.env, at); } catch (error) { stepFailed('Automation scan', error); }
  // ApplyJet reminders and run-problem tasks ride on this tick (no cron of their own). They run before the rule runs, so a busy
  // tick never starves them; how many roles they handle depends on the calls left (1 to 10, about 8 calls each at worst).
  const reminderRoles = Math.min(APPLYDESK_TICK_ITEMS, Math.max(1, Math.floor((AUTOMATION_TICK_CALLS - meter.used - 12) / 8)));
  try { await applydeskReminders(meter.env, at, { limit: reminderRoles }); } catch (error) { stepFailed('ApplyJet reminders', error); }
  // Email tracking and follow-ups: D1 and Gmail calls are counted on the meter and stop at the cap, so rule runs keep 20 calls.
  const mailCap = AUTOMATION_TICK_CALLS - 20;
  // Every second run reads the mailbox that waited longest, also when it is not an hour old: one connected Gmail is read every 10 minutes, six of them once an hour. The runs
  // between them have their room for everything else, as before.
  const soon = Math.floor(Date.parse(at) / 300000) % 2 === 0;
  await step('mail', mailCap - meter.used >= APPLYDESK_MAIL_CALLS, 'ApplyJet mail tick', () => applydeskMailTick(meter.env, at, { meter, cap: mailCap, ...(soon ? { minutes: APPLYDESK_MAIL_SOON } : {}) }));
  // Portal passwords of customers whose service ended over 30 days ago (applydesk-vault.mjs): a few per tick, after the mail tick, from
  // calls the rule runs do not need (1 read and 1 delete batch a row).
  const purgeRoom = mailCap - meter.used;
  await step('purge', purgeRoom >= 2, 'Portal vault purge', () => applydeskVaultPurge(meter.env, at, { limit: Math.min(3, purgeRoom - 1) }));
  // Rows still sealed with the old vault key are sealed again with the current one, from what is left (1 read and 1 write a row).
  const resealRoom = mailCap - meter.used;
  if (resealRoom >= 2) {
    try { await applydeskVaultReseal(meter.env, { limit: Math.min(3, resealRoom - 1) }); } catch (error) { stepFailed('Portal vault re-seal', error); }
  }
  // ApplyJet health and digests, from the calls left (each step is one query when it has nothing to do).
  for (const [name, label, work] of [['watchdog', 'watchdog', () => applydeskWatchdog(meter.env, at)], ['mailboxes', 'mailbox health', () => applydeskMailboxHealth(meter.env, at, { limit: 1 })],
    ['needs', 'needs digest', () => workNeedsDigest(meter.env, at)], ['cloud', 'cloud sessions', () => applydeskCloudSweep(meter.env, at, { limit: 2 })]]) {
    await step(name, mailCap - meter.used >= 3, 'ApplyJet ' + label, work);
  }
  await automationRunDue(meter.env, at, meter);
  // Customer emails (customer-links.mjs), then new drafts for a team member to approve (customer-mail.mjs), from the calls the
  // rule runs left. They come last so they never slow ApplyJet or the rules. An email takes up to 4 D1 calls and its Resend fetch (5 in all; the fetch
  // is not on the meter), the drafts step up to 12 (one batch per kind of draft), and 3 calls stay free for the clean-up below.
  // A busy tick leaves them to the next one, and the 07:00 run (accessScheduled) sends every queued customer email once a day.
  const left = () => AUTOMATION_TICK_CALLS - 3 - meter.used;
  // A form whose questions no computer answered in time: a person is asked (form-ai.mjs). One query when there is none, else up to 12 calls. First,
  // because its page is open and waits.
  await step('forms', left() >= 12, 'ApplyJet forms that wait', () => formAiLate(meter.env, at));
  // Who was paused until today starts again, or a ready customer starts by itself in the support hours when an owner turned that on: one a
  // check (engineAutoStart, engine-staff.mjs), at most 8 calls. Before the emails, so the email about the start can go in the same run.
  await step('start', left() >= 8, 'Start of ready customers', () => engineAutoStart(meter.env, at));
  // The email that asks a customer for their Gmail (connect-self.mjs). Before the emails as well, so it goes in the same run.
  await step('connect', left() >= CONNECT_SELF_CALLS, 'Connect emails by themselves', () => connectSelf(meter.env, at));
  await step('customer-mail', left() >= 7, 'Customer email step', () => customerMailTick(meter.env, at, { limit: Math.min(4, Math.floor((left() - 3) / 5)) }));
  // The ApplyJet "paused" email after a pause of 10 minutes, and "started" when many were started together (applydesk-autopilot.mjs): one
  // query when there is none, then up to 5 calls for each email.
  await step('pause', left() >= 6, 'ApplyJet start and pause emails', () => applydeskPauseMails(meter.env, at, { limit: Math.min(4, Math.floor((left() - 1) / 5)) }));
  // The person of a computer that is not connected any more, or that needs them (computers.mjs).
  await step('pc', left() >= 5, 'Email about a computer', () => computerMails(meter.env, at));
  await step('drafts', left() >= 12, 'Email drafts step', () => mailDraftsTick(meter.env, at));
  // AI draft answers to support@ mail (support-drafts.mjs): one mail a tick, up to 10 calls with its model fetch. Without the
  // model key it makes no call; with the key but the owner's switch off, one.
  await step('support', left() >= 10, 'Support AI drafts step', () => supportDraftsTick(meter.env, at, { meter }));
  // Jobs found that suit a customer are suggested to the team (jobsFillTick, job-fits.mjs): one call that reads four rows when nothing is new,
  // else up to 8. Last, so that it never takes the room of a step before it.
  await step('jobs-fill', left() >= 8, 'Jobs found for customers', () => jobsFillTick(meter.env, at));
  // One call: the clean-up day, the heartbeat, the steps still waiting for room and, when a step failed, its record.
  const [day] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO automation_state (key, value, updated_at) VALUES ('cleanup_day', ?1, ?2)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE automation_state.value <> excluded.value`,
    at.slice(0, 10), at),
    stmt(env.DB, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, AUTOMATION_HEARTBEAT, at),
    // A step already waiting keeps the time its wait began; a step that ran (null) is taken out.
    stmt(env.DB, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, json_patch(?2, ?3), ?4)
      ON CONFLICT(key) DO UPDATE SET value = json_patch(json_patch(?2, automation_state.value), ?3), updated_at = excluded.updated_at`,
    AUTOMATION_WAITING, JSON.stringify(waiting), JSON.stringify(ran), at),
    ...(failed.length ? [stmt(env.DB, "INSERT INTO ops_runs (id, job, status, started_at, finished_at, detail) VALUES (?, 'automation-steps', 'failed', ?, ?, ?)",
      crypto.randomUUID(), at, now(), JSON.stringify({ steps: failed }).slice(0, 2000))] : []),
  ]);
  if (day?.meta?.changes > 0) {
    await stmt(env.DB, "DELETE FROM automation_runs WHERE status <> 'queued' AND COALESCE(done_at, created_at) < ?",
      automationLater(at, -AUTOMATION_KEEP_DAYS * 86400000)).run();
    // The "asked about once" marks of AI support drafts (support-drafts.mjs) are needed only while a mail is new.
    await stmt(env.DB, "DELETE FROM automation_state WHERE key >= 'support-ai:' AND key < 'support-ai;' AND updated_at < ?",
      automationLater(at, -SUPPORT_AI_KEEP_DAYS * 86400000)).run();
  }
}

const automationRunOut = (row) => ({ id: row.id, eventId: row.event_id, event: JSON.parse(row.event_json), status: row.status, attempts: row.attempts,
  note: row.note, test: row.test === 1, createdAt: row.created_at, doneAt: row.done_at });

// "Run test": one made-up event for the rule, test mode on, run at once whether the rule is on or off.
async function automationTest(env, user, id) {
  const row = await stmt(env.DB, 'SELECT * FROM automation_rules WHERE id = ?', id).first();
  if (!row) fail(404, 'This automation was not found.');
  const rule = automationRuleOut(row);
  const at = now();
  const data = { id: 'test', ...(rule.filterField ? { [rule.filterField]: rule.filterValue } : {}) };
  const event = { id: 'test:' + crypto.randomUUID(), type: rule.event, at, step: rule.step, test: true, data, link: automationLink(env), candidate: null };
  const runId = crypto.randomUUID();
  await batch(env.DB, [
    automationQueue(env.DB, { ...rule, test: true }, event, at, { runId, leaseUntil: automationLater(at, AUTOMATION_LEASE_MS) }),
    auditStaff(env.DB, user, 'Automation test run', id, at),
  ]);
  const run = await stmt(env.DB, 'SELECT * FROM automation_runs WHERE id = ?', runId).first();
  await automationRunOne(env, run, await stmt(env.DB, 'SELECT * FROM automation_rules WHERE id = ?', id).first(), at);
  return json({ run: automationRunOut(await stmt(env.DB, 'SELECT * FROM automation_runs WHERE id = ?', runId).first()) });
}

// Switch on one starter rule: made like any new rule (checked by automationRuleInput, test mode on) and on at once, with
// its email or task for the first owner. A starter already added (a rule with its name) is not made twice.
async function automationStarter(request, env, user) {
  const { key } = await readJson(request, 256);
  const starter = AUTOMATION_STARTERS.find((item) => item.key === key);
  if (!starter) fail(404, 'This starter automation was not found.');
  if (await stmt(env.DB, 'SELECT 1 AS found FROM automation_rules WHERE name = ?', starter.name).first()) fail(409, 'This starter automation is already added.');
  const owner = ownerEmails(env)[0];
  if (!owner) fail(409, 'Set an owner email (GRADHARBOUR_OWNER_EMAIL) first: starter automations email the owner.');
  const config = starter.action === 'task' ? { ...starter.config, assignee: owner } : { ...starter.config, to: [owner] };
  const rule = await automationRuleInput(env, { name: starter.name, step: starter.step, event: starter.event, action: starter.action, config });
  const id = automationId();
  const at = now();
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO automation_rules (id, name, step, event, filter_field, filter_value, action, config, enabled, test, version,
        created_by, created_at, updated_by, updated_at) SELECT ?1, ?2, ?3, ?4, NULL, NULL, ?5, ?6, 1, 1, 1, ?7, ?8, ?7, ?8
      WHERE NOT EXISTS (SELECT 1 FROM automation_rules WHERE name = ?2)`,
    id, rule.name, rule.step, rule.event, rule.action, JSON.stringify(rule.config), user.email, at),
    auditStaff(env.DB, user, 'Starter automation switched on: ' + starter.key, id, at, true),
    automationCursorStart(env.DB, rule.event, id, 1, at),
  ]);
  const made = await automationRule(env, id);
  if (!made) fail(409, 'This starter automation is already added.');
  return json({ rule: made }, 201);
}

async function automationsRoute(request, env, user, url) {
  const { pathname } = url;
  const method = request.method;
  if (pathname.startsWith('/api/staff/automation-keys')) return automationKeysRoute(request, env, user, url);
  if (pathname === '/api/staff/automations') {
    if (method === 'GET') {
      const rows = await all(stmt(env.DB, `${AUTOMATION_RULE_SQL} ORDER BY r.created_at, r.id`));
      const rules = rows.map(automationRuleOut);
      // team: who a task or email may go to (the same list the server checks on save). templates: what a customer email draft
      // may use. starters: the ready-made rules, and whether one with that name is already there.
      return json({ rules, events: AUTOMATION_EVENTS, steps: WORKFLOW_STEPS.map(([id]) => id),
        team: (await crmTeam(env)).map((person) => person.email), templates: await automationTemplates(env),
        customerEvents: AUTOMATION_CUSTOMER_EVENTS, allSteps: AUTOMATION_ALL_STEPS,
        // filterValues: what a filter field with a fixed list may be ({ event: { field: [{ value, label }] } }). neverRed: no step.stuck there.
        filterValues: automationFilterValues(), neverRed: AUTOMATION_NEVER_RED,
        starters: AUTOMATION_STARTERS.map(({ key, name, step, event, action }) => ({ key, name, step, event, action,
          added: rules.some((rule) => rule.name === name) })) });
    }
    if (method === 'POST') return automationCreate(request, env, user);
    fail(405, 'Use GET or POST for automations.');
  }
  if (pathname === '/api/staff/automations/starters') {
    if (method === 'POST') return automationStarter(request, env, user);
    fail(405, 'Use POST to switch on a starter automation.');
  }
  const match = pathname.match(/^\/api\/staff\/automations\/([^/]+)(?:\/(runs|test))?$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!AUTOMATION_RULE_ID.test(id)) fail(404, 'This automation was not found.');
  if (match[2] === 'runs') {
    if (method === 'GET') return automationRuns(env, id);
    fail(405, 'Use GET for runs.');
  }
  if (match[2] === 'test') {
    if (method === 'POST') return automationTest(env, user, id);
    fail(405, 'Use POST to run a test.');
  }
  if (method === 'PUT') return automationChange(request, env, user, id);
  if (method === 'DELETE') return automationDelete(env, user, id);
  fail(405, 'Use PUT or DELETE for an automation.');
}
