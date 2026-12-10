// Operations > Workflow > Steps (docs/superpowers/specs/2026-12-10-workflow-tab-design.md). One light per major step of the
// GradHarbour process, from a website enquiry to an offer, plus outgoing mail and the knowledge library. Read-only, one
// D1 batch, counts and ages only: no name, email address or message text leaves this route.
//   rows     : everything the step's table holds (0 means there is nothing to measure yet: grey)
//   week     : new in the last 7 days
//   waiting  : items that need someone now, and oldestAt is when the oldest of them started waiting
//   errors   : failures in the last 24 hours (turns the step red at once)

// Hours a waiting item may sit before the step turns amber, then red. One line per step.
const WORKFLOW_AGES = {
  enquiries: { amber: 24, red: 48 },        // a website message should get a reply within two working days
  'fit-checks': { amber: 24, red: 72 },     // a new fit check gets a first follow-up within a day
  'intro-calls': { amber: 24, red: 72 },    // a call whose time has passed is marked done or no-show the same day
  'sign-ups': { amber: 72, red: 168 },      // a new account without a CV after three days needs a nudge
  'cv-uploads': { amber: 1, red: 24 },      // replaced or deleted CV files leave storage within 15 minutes
  'paid-services': { amber: 72, red: 168 }, // a paid service not delivered after three days
  'job-search': { amber: 168, red: 336 },   // the job search runs weekly; two missed weeks is red
  matches: { amber: 48, red: 120 },         // a role waiting for the customer's decision
  applications: { amber: 24, red: 72 },     // an approved role not yet applied to
  replies: { amber: 24, red: 48 },
  interviews: { amber: 24, red: 48 },
  support: { amber: 24, red: 48 },          // a customer question in the dashboard
  mail: { amber: 1, red: 6 },               // queued email should leave within minutes
  knowledge: { amber: 168, red: 720 },      // a library draft waiting for an owner to publish
};

const WORKFLOW_STEPS = [
  ['enquiries', 'Website enquiries', '#messages'],
  ['fit-checks', 'Fit checks', '#pipeline'],
  ['intro-calls', 'Intro calls', '#pipeline'],
  ['sign-ups', 'Sign-ups', '#customers'],
  ['cv-uploads', 'CV uploads', '#customers'],
  ['paid-services', 'Paid services', '#customers'],
  ['job-search', 'Job search runs', '#engine'],
  ['matches', 'Matches to review', '#today'],
  ['applications', 'Applications sent', '#engine'],
  ['replies', 'Employer replies', '#customers'],
  ['interviews', 'Interviews and offers', '#customers'],
  ['support', 'Support questions', '#messages'],
  ['mail', 'Outgoing mail', '#messages'],
  ['knowledge', 'Knowledge library', '#workflow-library'],
];

function workflowLight({ rows, waiting, oldestAt, errors }, ages, at) {
  if (errors > 0) return 'red';
  if (!rows) return 'grey';
  if (!waiting || !oldestAt) return 'green';
  const hours = (at - Date.parse(oldestAt)) / 3600000;
  if (hours > ages.red) return 'red';
  if (hours > ages.amber) return 'amber';
  return 'green';
}

// One SELECT per step, each answering rows, week, waiting, oldestAt, lastAt, errors (?1 now, ?2 a week ago, ?3 a day ago).
const WORKFLOW_SQL = {
  enquiries: `SELECT COUNT(*) AS rows, SUM(created_at >= ?2) AS week,
    SUM(workflow_status = 'new' AND spam_status <> 'spam') AS waiting,
    MIN(CASE WHEN workflow_status = 'new' AND spam_status <> 'spam' THEN created_at END) AS oldestAt,
    MAX(created_at) AS lastAt, 0 AS errors FROM public_enquiries`,
  'fit-checks': `SELECT COUNT(*) AS rows, SUM(created_at >= ?2) AS week, SUM(status = 'new') AS waiting,
    MIN(CASE WHEN status = 'new' THEN created_at END) AS oldestAt, MAX(created_at) AS lastAt, 0 AS errors
    FROM funnel_leads`,
  'intro-calls': `SELECT COUNT(*) AS rows, SUM(created_at >= ?2) AS week, SUM(status = 'booked' AND starts_at < ?1) AS waiting,
    MIN(CASE WHEN status = 'booked' AND starts_at < ?1 THEN starts_at END) AS oldestAt, MAX(created_at) AS lastAt, 0 AS errors
    FROM intro_calls`,
  'sign-ups': `SELECT COUNT(*) AS rows, SUM(c.created_at >= ?2) AS week, SUM(v.id IS NULL) AS waiting,
    MIN(CASE WHEN v.id IS NULL THEN c.created_at END) AS oldestAt, MAX(c.created_at) AS lastAt, 0 AS errors
    FROM candidates c LEFT JOIN candidate_cvs v ON v.candidate_id = c.id`,
  'cv-uploads': `SELECT (SELECT COUNT(*) FROM candidate_cvs) + (SELECT COUNT(*) FROM cv_cleanup) AS rows,
    (SELECT COUNT(*) FROM candidate_cvs WHERE created_at >= ?2) AS week, (SELECT COUNT(*) FROM cv_cleanup) AS waiting,
    (SELECT MIN(created_at) FROM cv_cleanup) AS oldestAt, (SELECT MAX(created_at) FROM candidate_cvs) AS lastAt, 0 AS errors
   `,
  'paid-services': `SELECT (SELECT COUNT(*) FROM customer_services) + (SELECT COUNT(*) FROM service_deliverables) AS rows,
    (SELECT COUNT(*) FROM customer_services WHERE granted_at >= ?2) AS week,
    (SELECT COUNT(*) FROM service_deliverables WHERE status <> 'delivered') AS waiting,
    (SELECT MIN(updated_at) FROM service_deliverables WHERE status <> 'delivered') AS oldestAt,
    (SELECT MAX(updated_at) FROM service_deliverables) AS lastAt, 0 AS errors`,
  'job-search': `SELECT key, value FROM service_control WHERE key IN ('last_run', 'previous_run')`,
  matches: `SELECT COUNT(*) AS rows, SUM(created_at >= ?2) AS week,
    SUM(decision IS NULL AND withdrawn_at IS NULL AND closed_at IS NULL) AS waiting,
    MIN(CASE WHEN decision IS NULL AND withdrawn_at IS NULL AND closed_at IS NULL THEN created_at END) AS oldestAt,
    MAX(created_at) AS lastAt, 0 AS errors FROM matches`,
  applications: `SELECT (SELECT COUNT(*) FROM applications) AS rows, (SELECT COUNT(*) FROM applications WHERE created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM matches m WHERE m.decision = 'approved' AND m.withdrawn_at IS NULL AND m.closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)) AS waiting,
    (SELECT MIN(m.decided_at) FROM matches m WHERE m.decision = 'approved' AND m.withdrawn_at IS NULL AND m.closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)) AS oldestAt,
    (SELECT MAX(created_at) FROM applications) AS lastAt, 0 AS errors`,
  replies: `SELECT (SELECT COUNT(*) FROM application_updates) + (SELECT COUNT(*) FROM job_mail_events) AS rows,
    (SELECT COUNT(*) FROM application_updates WHERE received_at >= ?2) + (SELECT COUNT(*) FROM job_mail_events WHERE received_at >= ?2) AS week,
    0 AS waiting, NULL AS oldestAt,
    MAX(COALESCE((SELECT MAX(received_at) FROM application_updates), ''), COALESCE((SELECT MAX(received_at) FROM job_mail_events), '')) AS lastAt,
    0 AS errors`,
  interviews: `SELECT COUNT(*) AS rows, SUM(occurred_at >= ?2) AS week, 0 AS waiting, NULL AS oldestAt, MAX(occurred_at) AS lastAt,
    0 AS errors FROM application_status_events WHERE status IN ('interview', 'offer')`,
  support: `SELECT COUNT(*) AS rows, SUM(created_at >= ?2) AS week, SUM(reply IS NULL) AS waiting,
    MIN(CASE WHEN reply IS NULL THEN created_at END) AS oldestAt, MAX(created_at) AS lastAt, 0 AS errors
    FROM support_messages`,
  mail: `SELECT (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail') + (SELECT COUNT(*) FROM booking_mail) AS rows,
    (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail' AND created_at >= ?2) + (SELECT COUNT(*) FROM booking_mail WHERE created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail' AND done_at IS NULL) + (SELECT COUNT(*) FROM booking_mail WHERE sent_at IS NULL) AS waiting,
    MIN(COALESCE((SELECT MIN(created_at) FROM crm_jobs WHERE kind = 'mail' AND done_at IS NULL), ?1),
      COALESCE((SELECT MIN(created_at) FROM booking_mail WHERE sent_at IS NULL), ?1)) AS oldestAt,
    MAX(COALESCE((SELECT MAX(done_at) FROM crm_jobs WHERE kind = 'mail'), ''), COALESCE((SELECT MAX(sent_at) FROM booking_mail), '')) AS lastAt,
    (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail' AND done_at IS NULL AND error IS NOT NULL
      AND COALESCE(lease_until, not_before, created_at) >= ?3) AS errors`,
  knowledge: `SELECT COUNT(*) AS rows, SUM(updated_at >= ?2) AS week, SUM(state = 'draft' OR has_changes = 1) AS waiting,
    MIN(CASE WHEN state = 'draft' OR has_changes = 1 THEN updated_at END) AS oldestAt, MAX(published_at) AS lastAt, 0 AS errors
    FROM kb_entries`,
};

// The engine keeps only its last two runs (application-jobs.mjs). Overdue after a week counts as one waiting item; a
// discovery failure in the last day counts as an error.
function workflowJobSearch(rows, week, day, at) {
  const runs = Object.fromEntries(rows.map(({ key, value }) => {
    try { return [key, JSON.parse(value)]; } catch { return [key, null]; }
  }));
  const last = runs.last_run;
  if (!last?.at) return { rows: 0, week: 0, waiting: 0, oldestAt: null, lastAt: null, errors: 0 };
  const overdue = at - Date.parse(last.at) > 7 * 86400000;
  return {
    rows: [last, runs.previous_run].filter((run) => run?.at).length,
    week: [last, runs.previous_run].filter((run) => run?.at && run.at >= week).length,
    waiting: overdue ? 1 : 0,
    oldestAt: overdue ? last.at : null,
    lastAt: last.at,
    errors: last.discoveryFailure && last.at >= day ? 1 : 0,
  };
}

async function workflowSteps(env) {
  const atMs = Date.now();
  const at = new Date(atMs).toISOString();
  const week = new Date(atMs - 7 * 86400000).toISOString();
  const day = new Date(atMs - 86400000).toISOString();
  const today = at.slice(0, 10);
  const ids = WORKFLOW_STEPS.map(([id]) => id);
  const held = await stmt(env.DB, "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'mail_held_counts'").first();
  const results = await batch(env.DB, [
    // Each query binds only up to the highest ?N it uses (a D1 query refuses extra values).
    ...ids.map((id) => stmt(env.DB, WORKFLOW_SQL[id], ...[at, week, day].slice(0, Math.max(0, ...[...WORKFLOW_SQL[id].matchAll(/\?(\d)/g)].map((m) => Number(m[1])))))),
    ...(held ? [stmt(env.DB, 'SELECT COALESCE(SUM(total), 0) AS held FROM mail_held_counts WHERE day = ?', today)] : []),
  ]);
  const heldToday = held ? Number(results.at(-1).results?.[0]?.held || 0) : 0;
  const steps = WORKFLOW_STEPS.map(([id, name, opens], index) => {
    const found = results[index].results || [];
    const raw = id === 'job-search' ? workflowJobSearch(found, week, day, atMs) : found[0] || {};
    const counts = {
      rows: Number(raw.rows || 0), week: Number(raw.week || 0), waiting: Number(raw.waiting || 0),
      oldestAt: Number(raw.waiting || 0) ? raw.oldestAt || null : null, lastAt: raw.lastAt || null,
      errors: Number(raw.errors || 0) + (id === 'mail' ? heldToday : 0),
    };
    return { id, name, ...counts, light: workflowLight(counts, WORKFLOW_AGES[id], atMs), opens };
  }).map(({ rows, ...step }) => step);
  return json({ at, steps });
}
