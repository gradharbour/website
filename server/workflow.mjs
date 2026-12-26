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
  'cv-tailoring': { amber: 24, red: 48 },   // the resume creator tailors a CV for each new match within a day
  matches: { amber: 48, red: 120 },         // a role waiting for the team's decision
  applications: { amber: 24, red: 72 },     // an approved role not yet applied to
  replies: { amber: 24, red: 48 },
  interviews: { amber: 24, red: 48 },
  support: { amber: 24, red: 48 },          // a customer question in the dashboard
  mail: { amber: 1, red: 6 },               // queued email should leave within minutes
  knowledge: { amber: 168, red: 720 },      // a library draft waiting for an owner to publish
};

// Each step's name and the screen that holds its waiting items: a tab, or a section inside one (staff-views.js opens the tab).
const WORKFLOW_STEPS = [
  ['enquiries', 'Website enquiries', '#messages'],
  ['fit-checks', 'Fit checks', '#leads'],
  ['intro-calls', 'Intro calls', '#funnel'],
  ['sign-ups', 'Sign-ups', '#customers'],
  ['cv-uploads', 'CV uploads', '#customers'],
  ['paid-services', 'Paid services', '#customers'],
  ['job-search', 'Job scraper', '#control'],
  ['cv-tailoring', 'Resume creator', '#apply-queue'],
  ['matches', 'Matches to review', '#apply-queue'],
  ['applications', 'Applications sent', '#apply-queue'],
  ['replies', 'Employer replies', '#customers'],
  ['interviews', 'Interviews and offers', '#customers'],
  ['support', 'Support questions', '#messages'],
  ['mail', 'Outgoing mail', '#messages'],
  ['knowledge', 'Knowledge library', '#workflow-library'],
];

// Steps whose waiting items have no "done" mark in the data yet. Employer replies needing a manual match
// (job_mail_events category 'review') are never marked handled, so a count would stay red for ever: not measured.
const WORKFLOW_UNMEASURED = new Set(['replies']);

function workflowLight({ rows, waiting, oldestAt, errors }, ages, at) {
  if (errors > 0) return 'red';
  if (!rows || waiting === null) return 'grey';
  if (!waiting || !oldestAt) return 'green';
  const hours = (at - Date.parse(oldestAt)) / 3600000;
  if (hours > ages.red) return 'red';
  if (hours > ages.amber) return 'amber';
  return 'green';
}

// Each application's first interview and first offer, as the customer's page counts them (firstReachSql, customer-services.mjs): an
// employer's message counts also when nobody changed the status, and a status that the team put back does not.
const WORKFLOW_REACH_TABLES = ['applications', 'application_status_events', 'application_updates', 'job_mail_events'];
const workflowReachSql = (from) => `SELECT COUNT(at) AS rows, SUM(at >= ?2) AS week, 0 AS waiting, NULL AS oldestAt, MAX(at) AS lastAt, 0 AS errors
    FROM (SELECT ${firstReachSql('interview', { only: true })} AS at FROM ${from} UNION ALL SELECT ${firstReachSql('offer')} FROM ${from})`;

// The tables each step reads. A step whose table is missing (code deployed before its migration) is grey; the rest load.
const WORKFLOW_TABLES = {
  enquiries: ['public_enquiries'], 'fit-checks': ['funnel_leads'], 'intro-calls': ['intro_calls'],
  'sign-ups': ['candidates', 'candidate_cvs'], 'cv-uploads': ['candidate_cvs', 'cv_cleanup'],
  'paid-services': ['customer_services', 'service_deliverables'], 'job-search': ['service_control'], 'cv-tailoring': ['matches', 'application_cv_versions', 'applydesk_queue'],
  matches: ['matches', 'applydesk_queue'], applications: ['applications', 'matches', 'applydesk_queue'], replies: ['application_updates', 'job_mail_events'],
  interviews: WORKFLOW_REACH_TABLES, support: ['support_messages'], mail: ['crm_jobs', 'booking_mail', 'service_mail'],
  knowledge: ['kb_entries'],
};

// One SELECT per step, each answering rows, week, waiting, oldestAt, lastAt, errors (?1 now, ?2 a week ago, ?3 a day ago).
// A booking email past its 2 days (BOOKING_MAIL_DAYS, mail.mjs) will never go: the 5-minute tick closes it, and until then it
// is not counted as waiting (QA 17 Dec 2026, H4).
// (Written out here, not BOOKING_MAIL_DAYS, because check-workflow.mjs loads this file on its own.)
const WORKFLOW_BOOKING_MAIL_LIVE = "created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '-2 days')";
// A role whose Apply queue row is closed waits for nobody (QA 23 Dec 2026, F2 and F3): the team closed it, or ApplyJet dropped it as
// a duplicate. Its match keeps its decision, so the three steps below leave it out here. m is the match.
const WORKFLOW_ROLE_OPEN = `m.withdrawn_at IS NULL AND m.closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = m.id AND q.state = 'closed')`;
// The same for a role our team has to decide: it is in the Apply queue. One that was found before applying was started is in no queue, and nobody can decide it there.
const WORKFLOW_ROLE_QUEUED = `m.withdrawn_at IS NULL AND m.closed_at IS NULL
      AND EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = m.id AND q.state <> 'closed')`;
// A customer service email that failed: refused 5 times (SERVICE_MAIL_TRIES, customer-links.mjs), which leaves no bridge error, or
// refused by the Gmail bridge. One the site closed itself says "Not sent: " and is no failure (QA 23 Dec 2026, F4).
const WORKFLOW_SERVICE_MAIL_FAILED = `sent_at IS NULL AND COALESCE(bridge_error, '') NOT LIKE 'Not sent: %'
      AND (attempts >= 5 OR bridge_error IS NOT NULL)`;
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
  // A paid package waits from the day it was granted until every part of it is delivered. Ongoing services
  // (application-support, job-search) have no deliverable; the job-search and application steps measure them.
  'paid-services': `WITH parts(service, deliverable) AS (VALUES ('cv-rewrite', 'cv'), ('linkedin', 'linkedin'),
      ('interview-prep', 'interview'), ('career-launch', 'cv'), ('career-launch', 'linkedin'), ('career-launch', 'cover-letter'),
      ('career-launch', 'interview')),
    open AS (SELECT g.granted_at FROM customer_services g WHERE g.removed_at IS NULL AND g.expires_on >= substr(?1, 1, 10)
      AND EXISTS (SELECT 1 FROM parts p WHERE p.service = g.service AND NOT EXISTS (SELECT 1 FROM service_deliverables d
        WHERE d.candidate_id = g.candidate_id AND d.service = p.deliverable AND d.status = 'delivered')))
    SELECT (SELECT COUNT(*) FROM customer_services) + (SELECT COUNT(*) FROM service_deliverables) AS rows,
    (SELECT COUNT(*) FROM customer_services WHERE granted_at >= ?2) AS week,
    (SELECT COUNT(*) FROM open) AS waiting, (SELECT MIN(granted_at) FROM open) AS oldestAt,
    MAX(COALESCE((SELECT MAX(updated_at) FROM service_deliverables), ''), COALESCE((SELECT MAX(granted_at) FROM customer_services), '')) AS lastAt,
    0 AS errors`,
  'job-search': `SELECT key, value FROM service_control WHERE key IN ('last_run', 'previous_run')`,
  // Resume creator: one tailored CV per match. Waiting: an open match still pending with no tailored CV yet.
  'cv-tailoring': `SELECT (SELECT COUNT(*) FROM application_cv_versions) + (SELECT COUNT(*) FROM matches) AS rows,
    (SELECT COUNT(*) FROM application_cv_versions WHERE created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM matches m WHERE m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED}
      AND NOT EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.match_id = m.id)) AS waiting,
    (SELECT MIN(m.created_at) FROM matches m WHERE m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED}
      AND NOT EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.match_id = m.id)) AS oldestAt,
    (SELECT MAX(created_at) FROM application_cv_versions) AS lastAt, 0 AS errors`,
  matches: `SELECT COUNT(*) AS rows, SUM(m.created_at >= ?2) AS week,
    SUM(m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED}) AS waiting,
    MIN(CASE WHEN m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED} THEN m.created_at END) AS oldestAt,
    MAX(m.created_at) AS lastAt, 0 AS errors FROM matches m`,
  applications: `SELECT (SELECT COUNT(*) FROM applications) AS rows, (SELECT COUNT(*) FROM applications WHERE created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM matches m WHERE m.decision = 'approved' AND ${WORKFLOW_ROLE_OPEN}
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)) AS waiting,
    (SELECT MIN(m.decided_at) FROM matches m WHERE m.decision = 'approved' AND ${WORKFLOW_ROLE_OPEN}
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)) AS oldestAt,
    (SELECT MAX(created_at) FROM applications) AS lastAt, 0 AS errors`,
  replies: `SELECT (SELECT COUNT(*) FROM application_updates) + (SELECT COUNT(*) FROM job_mail_events) AS rows,
    (SELECT COUNT(*) FROM application_updates WHERE received_at >= ?2) + (SELECT COUNT(*) FROM job_mail_events WHERE received_at >= ?2) AS week,
    NULL AS waiting, NULL AS oldestAt,
    MAX(COALESCE((SELECT MAX(received_at) FROM application_updates), ''), COALESCE((SELECT MAX(received_at) FROM job_mail_events), '')) AS lastAt,
    0 AS errors`,
  interviews: workflowReachSql('applications a'),
  support: `SELECT COUNT(*) AS rows, SUM(created_at >= ?2) AS week, SUM(reply IS NULL) AS waiting,
    MIN(CASE WHEN reply IS NULL THEN created_at END) AS oldestAt, MAX(created_at) AS lastAt, 0 AS errors
    FROM support_messages`,
  // Customer service emails count only as errors here: an unsent one may wait on purpose (one weekly email a week, a deleted account).
  // Each failed try moves next_at on, so next_at tells which ones failed in the last day. A crm job is an error while it is retried
  // and for a day after it gave up.
  mail: `SELECT (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail') + (SELECT COUNT(*) FROM booking_mail) + (SELECT COUNT(*) FROM service_mail) AS rows,
    (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail' AND created_at >= ?2) + (SELECT COUNT(*) FROM booking_mail WHERE created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail' AND done_at IS NULL) + (SELECT COUNT(*) FROM booking_mail WHERE sent_at IS NULL AND ${WORKFLOW_BOOKING_MAIL_LIVE}) AS waiting,
    MIN(COALESCE((SELECT MIN(created_at) FROM crm_jobs WHERE kind = 'mail' AND done_at IS NULL), ?1),
      COALESCE((SELECT MIN(created_at) FROM booking_mail WHERE sent_at IS NULL AND ${WORKFLOW_BOOKING_MAIL_LIVE}), ?1)) AS oldestAt,
    MAX(COALESCE((SELECT MAX(done_at) FROM crm_jobs WHERE kind = 'mail'), ''), COALESCE((SELECT MAX(sent_at) FROM booking_mail), '')) AS lastAt,
    (SELECT COUNT(*) FROM crm_jobs WHERE kind = 'mail' AND error IS NOT NULL AND ((done_at IS NULL
      AND COALESCE(lease_until, not_before, created_at) >= ?3) OR done_at >= ?3))
      + (SELECT COUNT(*) FROM service_mail WHERE ${WORKFLOW_SERVICE_MAIL_FAILED} AND next_at >= ?3) AS errors`,
  knowledge: `SELECT COUNT(*) AS rows, SUM(updated_at >= ?2) AS week, SUM(state = 'draft' OR has_changes = 1) AS waiting,
    MIN(CASE WHEN state = 'draft' OR has_changes = 1 THEN updated_at END) AS oldestAt, MAX(published_at) AS lastAt, 0 AS errors
    FROM kb_entries`,
};

// The same three steps for their light alone (step.stuck, automations.mjs): what waits and since when, and only whether the step has
// any rows. A light needs no totals, and counting every role and every CV read each of those tables from end to end.
const WORKFLOW_LIGHT_SQL = {
  'cv-tailoring': `SELECT EXISTS (SELECT 1 FROM matches) OR EXISTS (SELECT 1 FROM application_cv_versions) AS rows, COUNT(*) AS waiting, MIN(m.created_at) AS oldestAt, 0 AS errors
    FROM matches m WHERE m.decision = 'pending' AND NOT EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.match_id = m.id) AND ${WORKFLOW_ROLE_QUEUED}`,
  matches: `SELECT EXISTS (SELECT 1 FROM matches) AS rows, COUNT(*) AS waiting, MIN(m.created_at) AS oldestAt, 0 AS errors
    FROM matches m WHERE m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED}`,
  applications: `SELECT EXISTS (SELECT 1 FROM applications) AS rows, COUNT(*) AS waiting, MIN(m.decided_at) AS oldestAt, 0 AS errors
    FROM matches m WHERE m.decision = 'approved' AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AND ${WORKFLOW_ROLE_OPEN}`,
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

// One customer's workflow (the switcher above the canvas). Leads and the library are team-wide, so they have no
// customer query. Each query has ?4 = the customer's id; the job scraper step counts the jobs found for them and waits
// when an ongoing search (application-support or job-search) has no search settings, because it cannot start without them. The
// settings are the customer's application profile, which both job searches read, or the older search preferences (QA 23 Dec 2026, F6).
const WORKFLOW_CUSTOMER_TABLES = {
  'sign-ups': ['candidates', 'candidate_cvs'], 'cv-uploads': ['candidate_cvs', 'cv_cleanup'],
  'paid-services': ['customer_services', 'service_deliverables'],
  'job-search': ['matches', 'customer_services', 'candidate_search_preferences', 'application_permissions'],
  'cv-tailoring': ['matches', 'application_cv_versions', 'applydesk_queue'],
  matches: ['matches', 'applydesk_queue'], applications: ['applications', 'matches', 'applydesk_queue'], replies: ['application_updates'],
  interviews: [...WORKFLOW_REACH_TABLES, 'matches'], support: ['support_messages'], mail: ['service_mail'],
};
const WORKFLOW_SEARCH_OPEN = `SELECT granted_at FROM customer_services WHERE candidate_id = ?4 AND removed_at IS NULL
  AND expires_on >= substr(?1, 1, 10) AND service IN ('application-support', 'job-search')
  AND NOT EXISTS (SELECT 1 FROM candidate_search_preferences WHERE candidate_id = ?4)
  AND NOT EXISTS (SELECT 1 FROM application_permissions WHERE candidate_id = ?4 AND profile_json NOT IN ('', '{}'))`;
const WORKFLOW_CUSTOMER_SQL = {
  'sign-ups': `SELECT 1 AS rows, c.created_at >= ?2 AS week, NOT EXISTS (SELECT 1 FROM candidate_cvs v WHERE v.candidate_id = c.id) AS waiting,
    c.created_at AS oldestAt, c.created_at AS lastAt, 0 AS errors FROM candidates c WHERE c.id = ?4`,
  'cv-uploads': `SELECT (SELECT COUNT(*) FROM candidate_cvs WHERE candidate_id = ?4) + (SELECT COUNT(*) FROM cv_cleanup WHERE candidate_id = ?4) AS rows,
    (SELECT COUNT(*) FROM candidate_cvs WHERE candidate_id = ?4 AND created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM cv_cleanup WHERE candidate_id = ?4) AS waiting, (SELECT MIN(created_at) FROM cv_cleanup WHERE candidate_id = ?4) AS oldestAt,
    (SELECT MAX(created_at) FROM candidate_cvs WHERE candidate_id = ?4) AS lastAt, 0 AS errors`,
  'paid-services': `WITH parts(service, deliverable) AS (VALUES ('cv-rewrite', 'cv'), ('linkedin', 'linkedin'),
      ('interview-prep', 'interview'), ('career-launch', 'cv'), ('career-launch', 'linkedin'), ('career-launch', 'cover-letter'),
      ('career-launch', 'interview')),
    open AS (SELECT g.granted_at FROM customer_services g WHERE g.candidate_id = ?4 AND g.removed_at IS NULL AND g.expires_on >= substr(?1, 1, 10)
      AND EXISTS (SELECT 1 FROM parts p WHERE p.service = g.service AND NOT EXISTS (SELECT 1 FROM service_deliverables d
        WHERE d.candidate_id = g.candidate_id AND d.service = p.deliverable AND d.status = 'delivered')))
    SELECT (SELECT COUNT(*) FROM customer_services WHERE candidate_id = ?4) + (SELECT COUNT(*) FROM service_deliverables WHERE candidate_id = ?4) AS rows,
    (SELECT COUNT(*) FROM customer_services WHERE candidate_id = ?4 AND granted_at >= ?2) AS week,
    (SELECT COUNT(*) FROM open) AS waiting, (SELECT MIN(granted_at) FROM open) AS oldestAt,
    MAX(COALESCE((SELECT MAX(updated_at) FROM service_deliverables WHERE candidate_id = ?4), ''),
      COALESCE((SELECT MAX(granted_at) FROM customer_services WHERE candidate_id = ?4), '')) AS lastAt, 0 AS errors`,
  'job-search': `SELECT (SELECT COUNT(*) FROM matches WHERE candidate_id = ?4) + (SELECT COUNT(*) FROM (${WORKFLOW_SEARCH_OPEN})) AS rows,
    (SELECT COUNT(*) FROM matches WHERE candidate_id = ?4 AND created_at >= ?2) AS week,
    (SELECT COUNT(*) > 0 FROM (${WORKFLOW_SEARCH_OPEN})) AS waiting, (SELECT MIN(granted_at) FROM (${WORKFLOW_SEARCH_OPEN})) AS oldestAt,
    (SELECT MAX(created_at) FROM matches WHERE candidate_id = ?4) AS lastAt, 0 AS errors`,
  'cv-tailoring': `SELECT (SELECT COUNT(*) FROM application_cv_versions WHERE candidate_id = ?4) + (SELECT COUNT(*) FROM matches WHERE candidate_id = ?4) AS rows,
    (SELECT COUNT(*) FROM application_cv_versions WHERE candidate_id = ?4 AND created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM matches m WHERE m.candidate_id = ?4 AND m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED}
      AND NOT EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.match_id = m.id)) AS waiting,
    (SELECT MIN(m.created_at) FROM matches m WHERE m.candidate_id = ?4 AND m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED}
      AND NOT EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.match_id = m.id)) AS oldestAt,
    (SELECT MAX(created_at) FROM application_cv_versions WHERE candidate_id = ?4) AS lastAt, 0 AS errors`,
  matches: `SELECT COUNT(*) AS rows, SUM(m.created_at >= ?2) AS week,
    SUM(m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED}) AS waiting,
    MIN(CASE WHEN m.decision = 'pending' AND ${WORKFLOW_ROLE_QUEUED} THEN m.created_at END) AS oldestAt,
    MAX(m.created_at) AS lastAt, 0 AS errors FROM matches m WHERE m.candidate_id = ?4`,
  applications: `SELECT (SELECT COUNT(*) FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?4) AS rows,
    (SELECT COUNT(*) FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?4 AND a.created_at >= ?2) AS week,
    (SELECT COUNT(*) FROM matches m WHERE m.candidate_id = ?4 AND m.decision = 'approved' AND ${WORKFLOW_ROLE_OPEN}
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)) AS waiting,
    (SELECT MIN(m.decided_at) FROM matches m WHERE m.candidate_id = ?4 AND m.decision = 'approved' AND ${WORKFLOW_ROLE_OPEN}
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)) AS oldestAt,
    (SELECT MAX(a.created_at) FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?4) AS lastAt, 0 AS errors`,
  replies: `SELECT COUNT(*) AS rows, SUM(received_at >= ?2) AS week, NULL AS waiting, NULL AS oldestAt, MAX(received_at) AS lastAt,
    0 AS errors FROM application_updates WHERE candidate_id = ?4`,
  interviews: workflowReachSql('applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?4'),
  support: `SELECT COUNT(*) AS rows, SUM(created_at >= ?2) AS week, SUM(reply IS NULL) AS waiting,
    MIN(CASE WHEN reply IS NULL THEN created_at END) AS oldestAt, MAX(created_at) AS lastAt, 0 AS errors
    FROM support_messages WHERE candidate_id = ?4`,
  // A customer's service emails: waiting once due and unsent. One the site closed itself ("Not sent: ") waits for nothing.
  mail: `SELECT COUNT(*) AS rows, SUM(sent_at >= ?2) AS week,
    SUM(sent_at IS NULL AND next_at <= ?1 AND COALESCE(bridge_error, '') NOT LIKE 'Not sent: %') AS waiting,
    MIN(CASE WHEN sent_at IS NULL AND next_at <= ?1 AND COALESCE(bridge_error, '') NOT LIKE 'Not sent: %' THEN next_at END) AS oldestAt,
    MAX(sent_at) AS lastAt, SUM(${WORKFLOW_SERVICE_MAIL_FAILED}) AS errors FROM service_mail WHERE candidate_id = ?4`,
};

// A customer's journey, in order. Their stage now is the furthest journey step they reached (sign-ups for a new
// account). Earlier steps with something waiting are held up. Each journey step is marked now, waiting, done (reached,
// nothing waiting) or not-yet. Support and mail are not journey steps.
const WORKFLOW_JOURNEY = ['sign-ups', 'cv-uploads', 'paid-services', 'job-search', 'cv-tailoring', 'matches', 'applications', 'replies', 'interviews'];

function workflowStage(steps) {
  const journey = WORKFLOW_JOURNEY.map((id) => steps.find((step) => step.id === id));
  const reached = journey.map((step) => step.rows > 0);
  const held = (step) => step.waiting > 0 || step.errors > 0;
  const nowAt = Math.max(0, reached.lastIndexOf(true));
  journey.forEach((step, index) => {
    step.progress = index === nowAt ? 'now' : held(step) ? 'waiting' : reached[index] ? 'done' : 'not-yet';
  });
  return { now: journey[nowAt].id, next: journey[nowAt + 1]?.id || null, waiting: held(journey[nowAt]),
    heldUp: journey.filter((step) => step.progress === 'waiting').map((step) => step.id) };
}

// Customers with a live paid service, newest grant first, for the switcher. Staff already see customers by name.
async function workflowCustomers(env) {
  const rows = await all(stmt(env.DB, `SELECT c.id, COALESCE(NULLIF(trim(${CUSTOMER_NAME}), ''), c.email) AS label,
      group_concat(DISTINCT g.service) AS services, MAX(g.granted_at) AS grantedAt
    FROM customer_services g JOIN candidates c ON c.id = g.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE g.removed_at IS NULL AND g.expires_on >= ? GROUP BY c.id ORDER BY grantedAt DESC, c.id LIMIT 500`, now().slice(0, 10)));
  return json({ customers: rows.map(({ id, label, services }) => ({ id, label, services: String(services || '').split(',').filter(Boolean) })) });
}

// The step counts behind the Workflow tab, for the team or one customer. Automations read them too (step.stuck), with lightOnly: the
// steps in without are left out, and the numbers a light does not need are not counted.
async function workflowStepData(env, customer = null, { lightOnly = false, without = [] } = {}) {
  const atMs = Date.now();
  const at = new Date(atMs).toISOString();
  const week = new Date(atMs - 7 * 86400000).toISOString();
  const day = new Date(atMs - 86400000).toISOString();
  const today = at.slice(0, 10);
  if (customer !== null && !(typeof customer === 'string' && customer.length <= 200
    && await stmt(env.DB, 'SELECT 1 AS found FROM candidates WHERE id = ?', customer).first())) fail(404, 'This customer was not found.');
  const sqlFor = customer ? WORKFLOW_CUSTOMER_SQL : lightOnly ? { ...WORKFLOW_SQL, ...WORKFLOW_LIGHT_SQL } : WORKFLOW_SQL;
  const tablesFor = customer ? WORKFLOW_CUSTOMER_TABLES : WORKFLOW_TABLES;
  const listed = WORKFLOW_STEPS.filter(([id]) => !without.includes(id));
  const ids = listed.map(([id]) => id).filter((id) => sqlFor[id]);
  const tables = new Set((await all(stmt(env.DB, "SELECT name FROM sqlite_master WHERE type = 'table'"))).map((row) => row.name));
  const held = !customer && tables.has('mail_held_counts');
  const ready = ids.filter((id) => tablesFor[id].every((name) => tables.has(name)));
  const queries = [
    // Each query binds only up to the highest ?N it uses (a D1 query refuses extra values).
    ...ready.map((id) => stmt(env.DB, sqlFor[id], ...[at, week, day, customer].slice(0, Math.max(0, ...[...sqlFor[id].matchAll(/\?(\d)/g)].map((m) => Number(m[1])))))),
    ...(held ? [stmt(env.DB, 'SELECT COALESCE(SUM(total), 0) AS held FROM mail_held_counts WHERE day = ?', today)] : []),
  ];
  const found = queries.length ? await batch(env.DB, queries) : [];
  const heldToday = held ? Number(found.at(-1).results?.[0]?.held || 0) : 0;
  const rowsFor = Object.fromEntries(ready.map((id, index) => [id, found[index].results || []]));
  const full = listed.map(([id, name, opens]) => {
    if (customer && !WORKFLOW_CUSTOMER_SQL[id]) {
      return { id, name, team: true, rows: 0, week: 0, waiting: null, oldestAt: null, lastAt: null, errors: 0, light: 'grey', opens };
    }
    const rowsFound = rowsFor[id] || [];
    const raw = id === 'job-search' && !customer ? workflowJobSearch(rowsFound, week, day, atMs) : rowsFound[0] || {};
    const counts = {
      rows: Number(raw.rows || 0), week: Number(raw.week || 0),
      waiting: WORKFLOW_UNMEASURED.has(id) ? null : Number(raw.waiting || 0),
      oldestAt: !WORKFLOW_UNMEASURED.has(id) && Number(raw.waiting || 0) ? raw.oldestAt || null : null, lastAt: raw.lastAt || null,
      errors: Number(raw.errors || 0) + (id === 'mail' ? heldToday : 0),
    };
    return { id, name, ...counts, light: workflowLight(counts, WORKFLOW_AGES[id], atMs), opens };
  });
  const stage = customer ? workflowStage(full) : null;
  const steps = full.map(({ rows, ...step }) => step);
  return { at, customer, ...(stage ? { stage } : {}), steps };
}

async function workflowSteps(env, customer = null) {
  return json(await workflowStepData(env, customer));
}

// Canvas layout (docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, 5.1): one shared team layout in crm_settings
// key workflow_canvas, stored as {version, nodes}. A save names the version it started from, so a stale save is refused
// instead of overwriting a teammate's arrangement. Positions only: no names, counts or customer data.
const WORKFLOW_LAYOUT_ID = /^(?:[a-z][a-z-]{1,19}|rule:[a-z0-9]{1,40})$/;
const WORKFLOW_LAYOUT_BAD = 'Layout: up to 200 positions, each a known node with x and y between -5000 and 5000.';
const workflowLayoutPoint = (at) => Boolean(at) && typeof at === 'object' && !Array.isArray(at) && Object.keys(at).length === 2
  && ['x', 'y'].every((key) => typeof at[key] === 'number' && Number.isFinite(at[key]) && Math.abs(at[key]) <= 5000);

async function workflowLayout(env) {
  const row = await stmt(env.DB, "SELECT value, updated_by AS updatedBy, updated_at AS updatedAt FROM crm_settings WHERE key = 'workflow_canvas'").first();
  let saved = {};
  try { saved = row ? JSON.parse(row.value) : {}; } catch { saved = {}; }
  const nodes = saved && saved.nodes && typeof saved.nodes === 'object' && !Array.isArray(saved.nodes) ? saved.nodes : {};
  return json({ version: Number(saved?.version) || 0, nodes, updatedBy: row?.updatedBy || null, updatedAt: row?.updatedAt || null });
}

async function workflowSaveLayout(request, env, user) {
  const input = await readJson(request, 24576);
  if (!Number.isInteger(input.version) || input.version < 0) fail(422, 'Layout: send the version you started from.');
  const nodes = input.nodes;
  if (!nodes || typeof nodes !== 'object' || Array.isArray(nodes)) fail(422, WORKFLOW_LAYOUT_BAD);
  const entries = Object.entries(nodes);
  if (entries.length > 200 || entries.some(([id, at]) => !WORKFLOW_LAYOUT_ID.test(id) || !workflowLayoutPoint(at))) fail(422, WORKFLOW_LAYOUT_BAD);
  const clean = Object.fromEntries(entries.map(([id, at]) => [id, { x: Math.round(at.x), y: Math.round(at.y) }]));
  const at = now();
  // Insert only when starting from version 0 or when the row exists; update only when the stored version still matches.
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at)
      SELECT 'workflow_canvas', ?1, ?2, ?3 WHERE ?4 = 0 OR EXISTS (SELECT 1 FROM crm_settings WHERE key = 'workflow_canvas')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
        WHERE json_extract(crm_settings.value, '$.version') = ?4`,
    JSON.stringify({ version: input.version + 1, nodes: clean }), user.email, at, input.version),
    auditStaff(env.DB, user, 'Saved workflow layout', 'workflow_canvas', at, true),
  ]);
  if (!(saved?.meta?.changes > 0)) fail(409, 'Someone else saved the layout. Reload to see it.');
  return json({ version: input.version + 1, nodes: clean, updatedBy: user.email, updatedAt: at });
}
