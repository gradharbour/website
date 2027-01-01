// Customer service tracking on top of the application service: CV keyword match per tailored CV,
// deliverables, self-declared permission dates, 1-on-1 sessions, progress timelines and the weekly summary.

// The matching rule: whole phrase, case-insensitive, NFKC-normalised. The result is for the team; no page or report of a customer has it.
function atsNormalize(value) {
  return String(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function atsTermsFor(job) {
  const seen = new Set();
  const terms = [];
  for (const raw of [job.role, ...(Array.isArray(job.required) ? job.required : [])]) {
    const term = String(raw ?? '').trim().replace(/^[-•]\s+/, '');
    const search = atsNormalize(term);
    if (!term || term.length > 80 || seen.has(search)) continue;
    seen.add(search);
    terms.push({ term, search });
    if (terms.length === 20) break;
  }
  return terms;
}

function atsScore(text, terms) {
  if (!terms.length) return null;
  const clean = atsNormalize(text);
  const missing = [];
  for (const { term, search } of terms) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp('(^|[^\\p{L}\\p{N}_])' + escaped + '(?=$|[^\\p{L}\\p{N}_+#])', 'u').test(clean)) missing.push(term);
  }
  return { score: Math.round((terms.length - missing.length) / terms.length * 100), missing };
}

// Deliverables the founders track per customer.
const DELIVERABLES = new Map([
  ['cv', 'CV Rewrite'], ['linkedin', 'LinkedIn Profile Optimisation'], ['cover-letter', 'Cover letter'], ['interview', 'Mock interview'],
]);
const DELIVERABLE_STATES = new Set(['not_started', 'in_progress', 'delivered']);

async function listDeliverables(db, candidateId) {
  const rows = await all(stmt(db, `SELECT service, status, note, file_url AS fileUrl, updated_at AS updatedAt,
      score, score_before AS scoreBefore, detail_json AS detail
    FROM service_deliverables WHERE candidate_id = ?`, candidateId));
  const saved = new Map(rows.map((row) => [row.service, { ...row, detail: jsonOr(row.detail, null) }]));
  return [...DELIVERABLES].map(([service, label]) => ({ service, label, status: 'not_started', note: '', fileUrl: null, updatedAt: null,
    score: null, scoreBefore: null, detail: null, ...saved.get(service) }));
}

// A stored JSON value, or the fallback when it is empty or unreadable.
function jsonOr(text, fallback) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

function deliverableScore(value, label) {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 0 || value > 100) fail(422, 'Send the ' + label + ' as a whole number from 0 to 100.');
  return value;
}

// The points of each part of a rubric, such as the 12 parts of the LinkedIn profile score.
function deliverableDetail(value) {
  if (value === undefined || value === null) return null;
  const parts = typeof value === 'object' && !Array.isArray(value) ? value.parts : null;
  if (!Array.isArray(parts) || !parts.length || parts.length > 20) fail(422, 'Send detail as {parts: [...]} with 1 to 20 parts.');
  const points = (number, max) => number === undefined || number === null || (Number.isInteger(number) && number >= 0 && number <= max);
  return JSON.stringify({ parts: parts.map((part) => {
    if (!part || typeof part !== 'object' || typeof part.id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(part.id)
      || !Number.isInteger(part.max) || part.max < 1 || part.max > 100 || !points(part.before, part.max) || !points(part.after, part.max)
      || (part.label !== undefined && (typeof part.label !== 'string' || part.label.length > 60))) {
      fail(422, 'Each part needs an id, a max from 1 to 100, and before and after points from 0 to that max.');
    }
    return { id: part.id, label: part.label?.trim() || part.id, max: part.max, before: part.before ?? null, after: part.after ?? null };
  }) });
}

// The team saves a status, note and file link; ApplyJet agents also send scores. A note or file link left out of the
// request keeps the saved one, and a score left out keeps the saved score.
async function saveDeliverable(request, db, user, candidateId) {
  const input = await readJson(request, 8192);
  const service = field(input.service, 'Service', 20, true);
  const status = field(input.status, 'Status', 20, true);
  if (!DELIVERABLES.has(service) || !DELIVERABLE_STATES.has(status)) fail(422, 'Choose a listed service and status.');
  const keepNote = input.note === undefined;
  const keepFile = input.fileUrl === undefined;
  const note = keepNote ? '' : field(input.note, 'Note', 1000);
  const fileUrl = keepFile ? null : httpsUrl(input.fileUrl, 'File link') || null;
  const score = deliverableScore(input.score, 'score');
  const scoreBefore = deliverableScore(input.scoreBefore, 'score before');
  const detail = deliverableDetail(input.detail);
  if (!await candidateExists(db, candidateId)) fail(404, 'This customer was not found.');
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO service_deliverables (candidate_id, service, status, note, file_url, updated_by, updated_at, score, score_before, detail_json)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(candidate_id, service) DO UPDATE SET status = excluded.status,
      note = CASE WHEN ?11 = 1 THEN service_deliverables.note ELSE excluded.note END,
      file_url = CASE WHEN ?12 = 1 THEN service_deliverables.file_url ELSE excluded.file_url END,
      score = COALESCE(excluded.score, service_deliverables.score),
      score_before = COALESCE(excluded.score_before, service_deliverables.score_before),
      detail_json = COALESCE(excluded.detail_json, service_deliverables.detail_json),
      updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    candidateId, service, status, note, fileUrl, user.email, at, score, scoreBefore, detail, keepNote ? 1 : 0, keepFile ? 1 : 0),
    auditStaff(db, user, 'Updated ' + DELIVERABLES.get(service) + ' to ' + status.replace('_', ' '), candidateId, at),
  ]);
  return json({ deliverables: await listDeliverables(db, candidateId) });
}

// Self-declared permission. Only date arithmetic; never a judgement about the permission.
function permissionDaysLeft(end, today) {
  if (!end) return null;
  return Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}

// The latest permission end date a customer can enter (QA, 17 Dec 2026: 2099 was accepted): 5 years from today. The server
// checks it and the form has it as its max.
const PERMISSION_END_MAX_YEARS = 5;
const PERMISSION_END_TOO_FAR = 'Enter an end date no more than ' + PERMISSION_END_MAX_YEARS + ' years from today.';
function permissionEndMax(today = todayInDublin()) {
  return (Number(today.slice(0, 4)) + PERMISSION_END_MAX_YEARS) + today.slice(4, 10).replace('-02-29', '-02-28');
}
function permissionEndCheck(end, today = todayInDublin()) {
  if (end && end > permissionEndMax(today)) fail(422, PERMISSION_END_TOO_FAR);
  return end;
}

// The right-to-work answer is asked in one place, the form (profile_json visaType and visaExpiry). This is the word for it in
// candidate_search_preferences, the copy that the lists, the reports and the agents read (detailsCopies, customer-dashboard.mjs).
const VISA_TO_PERMISSION = { 'stamp-1g': 'Stamp 1G', 'stamp-2': 'Stamp 2', 'stamp-4': 'Stamp 4', 'eu-eea-uk': 'Citizen or settled', citizen: 'Citizen or settled',
  'critical-skills': 'Stamp 1', 'general-employment': 'Stamp 1' };

// One week for the customer's weekly numbers: the report, its email and the dashboard's Week view all use it (QA, 17 Dec
// 2026: they counted over different windows). Monday 00:00 to the next Monday 00:00,
// Irish time. day: any date (YYYY-MM-DD) in the week.
function customerWeek(day) {
  const startDay = accessAddDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const endDay = accessAddDays(startDay, 7);
  return { startDay, endDay, start: dublinMidnight(startDay), end: dublinMidnight(endDay) };
}
// The week a weekly report is about: on a Monday the week that just ended, on any other day this week so far.
function customerReportWeek(today = todayInDublin()) {
  return customerWeek(new Date(today + 'T00:00:00Z').getUTCDay() === 1 ? accessAddDays(today, -7) : today);
}
// The dashboard's rule, shared: the earliest date an application reached a step or any later one. An interview or an
// offer also counts as an employer reply; a rejection is not a reply here.
const PROGRESS_REACH = ['shortlisted', 'approved', 'submitted', 'reply', 'interview', 'offer'];
function progressFirstReach(item, stage) {
  const index = PROGRESS_REACH.indexOf(stage);
  const dates = item.timeline.filter((step) => PROGRESS_REACH.indexOf(step.stage) >= index && step.date).map((step) => Date.parse(step.date)).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : null;
}
// What a message from an employer means, wherever it came in: an update that the team or ApplyJet recorded (application_updates) or a
// message the engine read in the mailbox (job_mail_events). A receipt is no answer, and 'review' is not sorted yet. Every other kind is a
// reply. The customer's page, the reports, the team's lists and the refund check all ask here (employerStep, or firstReachSql in a query),
// so an invitation counts as an interview also when nobody changed the status of the application.
const EMPLOYER_STEP = { received: 'submitted', receipt: 'submitted', review: 'submitted', interview: 'interview', 'interview-rescheduled': 'interview', offer: 'offer' };
const employerStep = (category) => EMPLOYER_STEP[category] || 'reply';
const progressFrom = (step) => PROGRESS_REACH.slice(PROGRESS_REACH.indexOf(step));
// The same rule in a query: the kinds in this column that mean one of these steps.
function employerSql(column, steps) {
  const kinds = (list) => list.map((kind) => `'${kind}'`).join(', ');
  const [inside, outside] = [true, false].map((wanted) => Object.keys(EMPLOYER_STEP).filter((kind) => steps.includes(EMPLOYER_STEP[kind]) === wanted));
  return steps.includes('reply') ? `${column} NOT IN (${kinds(outside)})` : `${column} IN (${kinds(inside)})`;
}
// The engine can misread a message. When the team put the status back below what it read, it was none, also when the application
// was refused or withdrawn after that, as in statusSteps. (An update that is wrong is deleted.) An invitation that was cancelled later was
// one: its date stays with the application. events: the status changes of the application.
const employerMisread = (step, row, date, events) => Boolean(row.applicationId) && !row[step + 'At'] && [{ status: row.status, date }, ...events]
  .some((event) => event.date >= date && STATUS_ORDER.indexOf(event.status) < STATUS_ORDER.indexOf(step));
// progressFirstReach in a query: when the application a first reached 'reply', 'interview' or 'offer', or a later step. A status from before
// the site kept these dates has the date of the last change. only: this step alone and with its own date, for a count that money hangs on.
function firstReachSql(step, { only = false } = {}) {
  const steps = only ? [step] : progressFrom(step);
  const marked = ['interview', 'offer'].filter((one) => steps.includes(one));
  const below = (one) => STATUS_ORDER.slice(0, STATUS_ORDER.indexOf(one)).map((status) => `'${status}'`).join(', ');
  const mail = steps.includes('reply') ? employerSql('e.category', steps)
    : marked.map((one) => `${employerSql('e.category', [one])} AND (a.first_${one}_at IS NOT NULL OR a.status NOT IN (${below(one)})
        AND NOT EXISTS (SELECT 1 FROM application_status_events s WHERE s.application_id = a.id AND s.status IN (${below(one)}) AND s.occurred_at >= e.received_at))`).join(' OR ');
  const date = (one) => (only ? `a.first_${one}_at` : `CASE WHEN a.status = '${one}' THEN COALESCE(a.first_${one}_at, a.updated_at) ELSE a.first_${one}_at END`);
  return `(SELECT MIN(x.at) FROM (${marked.map((one) => `SELECT ${date(one)} AS at UNION ALL `).join('')}
      SELECT u.received_at AS at FROM application_updates u WHERE u.application_id = a.id AND ${employerSql('u.category', steps)}
      UNION ALL SELECT e.received_at FROM job_mail_events e WHERE e.work_id = a.match_id AND (${mail})) x)`;
}
// When the employer of the application a first said no, in the same record: their message, or the day the team marked it.
const firstNoSql = () => `(SELECT MIN(x.at) FROM (SELECT u.received_at AS at FROM application_updates u WHERE u.application_id = a.id AND u.category = 'rejection'
      UNION ALL SELECT e.received_at FROM job_mail_events e WHERE e.work_id = a.match_id AND e.category = 'rejected' AND a.status = 'rejected'
      UNION ALL SELECT s.occurred_at FROM application_status_events s WHERE s.application_id = a.id AND s.status = 'rejected' AND a.status = 'rejected') x)`;
// How many days from the day it was sent until the first reply (firstReachSql), never below 0: a reply can carry only a day.
const replyDaysSql = (reply) => `MAX(0, julianday(${reply}) - julianday(${SENT_DAY}))`;
// A role still waiting for the team's decision (m: matches). One the Apply queue closed is not waiting for anybody, such as
// a duplicate it dropped: no screen offers a decision for it (QA 23 Dec 2026, F3). A role the customer stopped is declined, so withdrawn_at
// changes nothing here: with it the database finds these few roles in an index of their own (matches_waiting) and not among all roles.
const matchWaitingSql = (m) => `${m}.decision = 'pending' AND ${m}.withdrawn_at IS NULL AND ${m}.closed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = ${m}.id AND q.state = 'closed')`;

// The customer's name: their profile, or the name in the application form or its draft, which is where the team's own
// set-up keeps it until the customer confirms (QA 23 Dec 2026, B12). p, ap and d are the three tables of CUSTOMER_NAME_JOINS.
// Every list and email that names a customer uses it. A query without the candidates table (c) says where the customer's id is:
// customerNameJoins('m.candidate_id'). A name read this way is never written into the customer's own profile.
const CUSTOMER_NAME = "COALESCE(NULLIF(p.name, ''), NULLIF(json_extract(ap.profile_json, '$.name'), ''), NULLIF(json_extract(d.profile_json, '$.name'), ''))";
const CUSTOMER_NAME_JOINS = customerNameJoins('c.id');
function customerNameJoins(id) {
  return `LEFT JOIN candidate_profiles p ON p.candidate_id = ${id}
    LEFT JOIN application_permissions ap ON ap.candidate_id = ${id} LEFT JOIN onboarding_drafts d ON d.candidate_id = ${id}`;
}

// The day an application was sent, for "Applications sent" on Overview, the weekly goal and the customer's own numbers: not the
// day somebody typed it in (QA 23 Dec 2026, A7). Founder reporting counts "Applications recorded", by the day of the record.
const SENT_DAY = 'COALESCE(a.submitted_on, substr(a.created_at, 1, 10))';
// An employer answered this application: the customer's own rule (progressFirstReach). Never a receipt; an interview or an offer counts too.
const repliedSql = () => `(COALESCE(a.first_interview_at, a.first_offer_at) IS NOT NULL
          OR EXISTS (SELECT 1 FROM application_updates u WHERE u.application_id = a.id AND ${employerSql('u.category', progressFrom('reply'))})
          OR EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id = a.match_id AND ${employerSql('e.category', progressFrom('reply'))}))`;

// Progress timeline per shortlisted job, using the existing matches, decisions, delegated work, status events and tracked replies.
const PROGRESS_ORDER = ['shortlisted', 'approved', 'declined', 'closed', 'submitted', 'reply', 'interview', 'offer', 'rejected', 'withdrawn'];

// One row per shortlisted job. The team's view (staff) adds the CV file, the ATS breakdown, ApplyJet's fit, the cover letter, the
// evidence link, why a job closed, where it stands in the Apply queue, and what the edit form of an application needs (note, follow-up day,
// last change), so one answer fills the whole Jobs tab of the customer's window. The customer's own page (mine) has the roles of CUSTOMER_ROLES, each as customerRole
// leaves it, without any of that (customer-dashboard.mjs).
// Every number on the customer's page, week and weekly email is counted from these rows, so roles with an application come
// before the rest: past the limit only the oldest roles nobody applied to are left out (QA 23 Dec 2026: the newest 100
// roles were read, and an older interview went missing after a few weeks).
// moved: { startDay, endDay, start, end } reads only the roles where something happened in that time, each with its whole timeline: what a
// weekly or monthly report counts (customer-reports.mjs), however many roles the customer has.
const PROGRESS_LIMIT = 500;
// The CV of a role: the version stored with its application, and nothing when none is stored: a newer version or the customer's own file is
// not what the employer got. An email of the engine that the employer has not confirmed has its own CV, and before that it is the one in review.
const ROLE_CV = "CASE WHEN a.id IS NOT NULL THEN a.cv_version_id WHEN d.state = 'emailed' THEN d.cv_id ELSE COALESCE(m.review_cv_id, d.cv_id) END";
// The text of the cover letter that went with an application, or NULL when it is not known that one did. The engine's own letter went when
// the engine sent the application. The letter stored with the CV (v: ROLE_CV) went when the application says so, or when it was typed into
// the form of a session that was submitted, but never for a job the customer applied to alone.
const sentLetterSql = () => `CASE WHEN d.state IN ('emailed', 'submitted') AND d.cover_text > '' THEN d.cover_text
      WHEN ${mailSelfApplied('m.id')} THEN NULL
      WHEN a.cover_letter = 1 THEN COALESCE(v.cover_letter_text, d.cover_text)
      WHEN a.id IS NOT NULL AND a.cover_letter IS NULL AND EXISTS (SELECT 1 FROM applydesk_form_entries f JOIN applydesk_cloud_sessions s ON s.id = f.session_id
        WHERE f.match_id = m.id AND f.kind = 'cover-letter' AND s.state = 'done') THEN v.cover_letter_text END`;
// For the team: 1 sent, 0 not sent, NULL not known. What the application says, or else a letter that the customer's page shows as sent.
const letterSentSql = () => `COALESCE(a.cover_letter, (SELECT CASE WHEN ${sentLetterSql()} > '' THEN 1 END FROM (SELECT 1)
      LEFT JOIN delegated_work d ON d.id = m.id AND d.candidate_id = m.candidate_id))`;
const PROGRESS_MOVED = `AND (m.created_at >= ?2 AND m.created_at < ?3 OR ${SENT_DAY} >= ?4 AND ${SENT_DAY} < ?5 OR d.delivery_day >= ?4 AND d.delivery_day < ?5
      OR a.updated_at >= ?2 AND a.updated_at < ?3 OR a.first_interview_at >= ?2 AND a.first_interview_at < ?3 OR a.first_offer_at >= ?2 AND a.first_offer_at < ?3
      OR EXISTS (SELECT 1 FROM application_status_events x WHERE x.application_id = a.id AND x.occurred_at >= ?2 AND x.occurred_at < ?3)
      OR EXISTS (SELECT 1 FROM application_updates x WHERE x.application_id = a.id AND x.received_at >= ?2 AND x.received_at < ?3)
      OR EXISTS (SELECT 1 FROM job_mail_events x WHERE x.work_id = d.id AND x.received_at >= ?2 AND x.received_at < ?3))`;
async function customerProgress(db, candidateId, { staff = false, mine = false, moved = null } = {}) {
  const rows = await all(stmt(db, `SELECT m.id, m.company, m.role, m.location, m.created_at AS shortlistedAt, m.decision, m.decided_at AS decidedAt,
      m.closed_at AS closedAt, m.closed_reason AS closedReason, m.withdrawn_at AS withdrawnAt, m.fit_json AS fit, m.url,
      a.id AS applicationId, a.status, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS submittedOn, a.updated_at AS updatedAt,
      a.first_interview_at AS interviewAt, a.first_offer_at AS offerAt, ${letterSentSql()} AS coverLetter, a.evidence_url AS evidenceUrl, a.notes, a.follow_up_on AS followUpOn, a.offer_terms AS offerTerms, a.offer_until AS offerUntil,
      d.state AS workState, d.delivery_day AS deliveryDay, ${sentLetterSql()} > '' AS hasCover,
      v.id AS cvVersionId, v.filename AS cvFilename, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind, v.ats_missing_json AS atsMissing,
      v.ats_detail_json AS atsDetail,
      CASE WHEN a.id IS NULL THEN NULL WHEN ${mailSelfApplied('m.id')} THEN 'customer' ELSE 'team' END AS appliedBy
      ${mine ? `, (SELECT p.version FROM interview_pages p WHERE ${INTERVIEW_SHOWN}) AS prepared` : ''}
      ${staff ? `, q.state AS queue, q.note AS queueNote, q.state_at AS queueAt, q.assignee_email AS own, ${boardRoleSql()}` : ''}
    FROM matches m ${staff ? 'LEFT JOIN applydesk_queue q ON q.match_id = m.id' : ''} LEFT JOIN applications a ON a.match_id = m.id
    LEFT JOIN delegated_work d ON d.id = m.id AND d.candidate_id = m.candidate_id
    LEFT JOIN application_cv_versions v ON v.id = ${ROLE_CV}
    WHERE m.candidate_id = ?1 ${moved ? PROGRESS_MOVED : mine ? CUSTOMER_ROLES : ''} ORDER BY (a.id IS NULL AND COALESCE(d.state, '') <> 'emailed'), m.created_at DESC, m.id LIMIT ${moved ? 2 * PROGRESS_LIMIT : PROGRESS_LIMIT}`,
  candidateId, ...(moved ? [moved.start, moved.end, moved.startDay, moved.endDay] : mine ? [serviceFuture(-CUSTOMER_ROLE_DAYS * 1440)] : [])));
  // Shown newest first, whether or not an application was made.
  const before = (a, b) => (a < b ? -1 : Number(a > b));
  rows.sort((a, b) => before(b.shortlistedAt, a.shortlistedAt) || before(a.id, b.id));
  const [events, replies, employer] = rows.length ? await Promise.all([
    all(stmt(db, `SELECT e.application_id AS id, e.status, e.occurred_at AS date FROM application_status_events e
      JOIN applications a ON a.id = e.application_id JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ? ORDER BY e.id`, candidateId)),
    all(stmt(db, `SELECT e.work_id AS id, e.category, e.received_at AS date, e.meeting_json AS meeting, e.subject FROM job_mail_events e
      JOIN delegated_work d ON d.id = e.work_id WHERE d.candidate_id = ? AND e.category NOT IN ('receipt', 'review') ORDER BY e.received_at`, candidateId)),
    updatesFor(db, candidateId)]) : [[], [], []];
  // Grouped once: with hundreds of roles, searching each whole list for every row costs too much time on the Free plan.
  const group = (list, key) => list.reduce((map, item) => { if (map.has(item[key])) map.get(item[key]).push(item); else map.set(item[key], [item]); return map; }, new Map());
  const [eventsOf, repliesOf, updatesOf] = [group(events, 'id'), group(replies, 'id'), group(employer, 'applicationId')];
  return rows.map((row) => {
    const timeline = [{ stage: 'shortlisted', date: row.shortlistedAt }];
    if (row.decision !== 'pending') timeline.push({ stage: row.decision === 'approved' ? 'approved' : 'declined', date: row.decidedAt });
    if (row.closedAt && !row.applicationId) timeline.push({ stage: 'closed', date: row.closedAt });
    if (row.applicationId) timeline.push({ stage: 'submitted', date: row.submittedOn });
    else if (row.workState === 'emailed') timeline.push({ stage: 'submitted', date: row.deliveryDay, note: 'Application email sent, awaiting employer confirmation' });
    const changes = eventsOf.get(row.applicationId) || [];
    const about = []; // the messages that can say something about an interview (interviews.mjs)
    let last = null; // the newest word of the employer: after a no there is no interview (EMPLOYER_REFUSED, interviews.mjs)
    for (const reply of repliesOf.get(row.id) || []) {
      const step = employerStep(reply.category);
      const misread = employerMisread(step, row, reply.date, changes);
      last = { at: reply.date, no: !misread && ['rejection', 'rejected'].includes(reply.category) };
      if (!misread) about.push({ at: reply.date, category: reply.category, meeting: reply.meeting, mail: true });
      // Taken back by the team: the customer reads "Employer replied", not "Offer". The team still sees what the engine read.
      timeline.push({ stage: misread ? 'reply' : step, date: reply.date, note: misread && !staff ? undefined : reply.category.replaceAll('-', ' '), ...(mine ? { kind: misread ? 'reply' : reply.category, subject: reply.subject } : {}) });
    }
    const updates = (row.applicationId && updatesOf.get(row.applicationId)) || [];
    for (const update of [...updates].reverse()) {
      timeline.push({ stage: employerStep(update.category), date: update.receivedAt, note: update.label, ...(mine ? { kind: update.category, sender: update.sender, subject: update.subject } : {}) });
      about.push({ at: update.receivedAt, category: update.category, meeting: update.meeting });
      if (!last || update.receivedAt >= last.at) last = { at: update.receivedAt, no: update.category === 'rejection' };
    }
    // A step that the team put back was a mistake, so the customer does not see it (statusSteps, tracking.mjs).
    const steps = row.applicationId ? statusSteps([{ status: 'submitted' }, ...changes], row.status, { interview: row.interviewAt, offer: row.offerAt }) : [];
    for (const step of steps) if (step.status !== 'submitted') timeline.push({ stage: step.status, date: step.date });
    if (row.applicationId && row.status !== 'submitted' && !timeline.some((item) => item.stage === row.status)) {
      timeline.push({ stage: row.status, date: row.status === 'interview' ? row.interviewAt || row.updatedAt : row.status === 'offer' ? row.offerAt || row.updatedAt : row.updatedAt });
    }
    const stage = timeline.reduce((best, item) => PROGRESS_ORDER.indexOf(item.stage) > PROGRESS_ORDER.indexOf(best) ? item.stage : best, 'shortlisted');
    const item = { id: row.id, company: row.company, role: row.role, location: row.location, stage, timeline };
    // appliedBy: 'customer' only when the person applied on their own and ApplyJet recorded it (QA G14).
    if (row.appliedBy === 'customer') item.appliedBy = 'customer';
    // Sent as an email, and the employer has not confirmed it yet.
    if (!row.applicationId && row.workState === 'emailed') item.unconfirmed = true;
    // The customer stopped this role: the stage stays 'declined', and the pages say who stopped it.
    if (row.withdrawnAt) item.stoppedByCustomer = true;
    const interview = about.length ? interviewView(interviewFrom(about)) : null;
    if (interview) item.interview = interview;
    if (mine) return customerRole(item, row);
    if (!staff) return item;
    // The Apply queue dropped it, such as a duplicate: it waits for nobody (matchWaitingSql).
    const dropped = stage === 'shortlisted' && row.queue === 'closed';
    if (dropped) { item.stage = 'closed'; timeline.push({ stage: 'closed', date: row.queueAt }); }
    const missing = jsonOr(row.atsMissing, []);
    return { ...item, atsScore: row.atsScore, atsKind: row.atsKind, atsMissing: Array.isArray(missing) ? missing : [], url: row.url, applicationId: row.applicationId, cvVersionId: row.cvVersionId, cvFilename: row.cvFilename,
      atsDetail: jsonOr(row.atsDetail, null), fit: jsonOr(row.fit, null), coverLetter: row.coverLetter, evidenceUrl: row.evidenceUrl || null,
      queue: row.queue, own: row.own, closedAt: row.closedAt || (dropped ? row.queueAt : null), closedReason: row.closedReason || (dropped ? row.queueNote : null), status: row.status || null, submittedOn: row.applicationId ? row.submittedOn : null,
      // The same as the numbers of the dashboard count (customer-board.mjs), so a number and the list it opens can not differ.
      sentOn: row.applicationId ? row.submittedOn : row.workState === 'emailed' ? row.deliveryDay : null, answered: Boolean(row.answered), refused: Boolean(row.refused), place: row.place, kind: row.kind,
      notes: row.notes || '', followUpOn: row.followUpOn || null, offerTerms: row.offerTerms || '', offerUntil: row.offerUntil || null,
      interviewOn: ['rejected', 'withdrawn'].includes(row.status) || last?.no ? null : interviewDay(interview), updatedAt: row.updatedAt || null,
      updates: updates.map(updateView).map(({ id, category, label, sender, subject, receivedAt, source, addedBy, interview }) => ({ id, category, label, sender, subject, receivedAt, source, addedBy, ...(interview ? { interview } : {}) })) };
  });
}

async function customerSessions(db, candidateId) {
  return all(stmt(db, `SELECT id, starts_at AS startsAt, duration_min AS durationMin, status FROM intro_calls
    WHERE candidate_id = ? AND kind = 'session' AND shelf IS NOT 'deleted' ORDER BY starts_at DESC LIMIT 20`, candidateId));
}

// The answer in candidate_search_preferences or, without one, the form's. A date from the form is used only when it
// belongs to the type shown. type and endDate: candidate_search_preferences; visaType and visaExpiry: the form.
function permissionAnswer({ type, endDate, visaType, visaExpiry }) {
  const formType = VISA_TO_PERMISSION[visaType];
  return { type: type || formType || '', end: endDate || (type && type !== formType ? null : visaExpiry || null) };
}

// The permission dates as the customer gave them (QA G17: never ask twice). max is the latest end date the form accepts.
async function customerPermission(db, candidateId) {
  const saved = await stmt(db, `SELECT s.permission_type AS type, s.permission_end AS endDate,
      json_extract(p.profile_json, '$.visaType') AS visaType, json_extract(p.profile_json, '$.visaExpiry') AS visaExpiry
    FROM candidates c LEFT JOIN candidate_search_preferences s ON s.candidate_id = c.id LEFT JOIN application_permissions p ON p.candidate_id = c.id
    WHERE c.id = ?`, candidateId).first();
  const { type, end } = permissionAnswer(saved || {});
  const today = todayInDublin();
  return { type, end, daysLeft: permissionDaysLeft(end, today), max: permissionEndMax(today) };
}

// One customer for the team. The customer's own page is customerHome (customer-dashboard.mjs).
async function progressFor(env, candidateId) {
  const db = env.DB, { one, list } = readTogether(db);
  const [applications, deliverables, sessions, permission, services, limits, who, team] = await Promise.all([
    customerProgress(db, candidateId, { staff: true }), listDeliverables(db, candidateId), customerSessions(db, candidateId), customerPermission(db, candidateId),
    serviceAccessFor(db, candidateId, { staff: true }), engineSavedFor(list, [candidateId], (shared, own) => ({ cvLimits: cvLimits(shared, own), cvFormats: cvFormatsOn(shared, engineParse(own)) })),
    one('SELECT lead_email AS lead FROM candidates WHERE id = ?', candidateId), workTeam(env)]);
  // Who does each role today (team-work.mjs).
  for (const role of applications) Object.assign(role, { lead: who?.lead ?? null, person: workPerson(role.own, who?.lead, 'role', team) });
  // week: this week as the dashboard's Week view counts it (customerWeek), Monday 00:00 Irish time to the next Monday.
  const { start, end } = customerWeek(todayInDublin());
  // cvLimits: the goal and the lowest ATS Hound score of this customer, for the scores of their CVs. cvFormats: more than one CV format is switched on, so their window knows how much room that card takes before
  // the formats themselves are there.
  return { permission, applications, deliverables, sessions, services, ...limits.get(candidateId), week: { start, end } };
}

// 1-on-1 sessions use the intro-call slot engine and the same one-booking-per-slot index.
async function bookSession(request, env, user) {
  const data = await readJson(request, 2048);
  const startsAt = field(data.startsAt, 'Session time', 30, true);
  const typed = field(data.note, 'Note', 500);
  const config = await crmBookingConfig(env);
  const about = await customerAbout(env.DB, user, data.matchId);
  const note = [about && 'About ' + about.name, typed].filter(Boolean).join('\n');
  if (!isBookableIntroCall(startsAt, new Date(), config)) fail(422, 'Pick one of the offered times (' + introCallHours(config) + ').');
  const at = now();
  // A retry after a lost response, or a double click, finds the session this customer already booked at this time.
  const sameSession = async () => {
    const row = await stmt(env.DB, `SELECT id FROM intro_calls WHERE candidate_id = ? AND kind = 'session' AND status = 'booked' AND starts_at = ?`,
      user.id, startsAt).first();
    return row ? crmBookedReply(env, config, row.id, { manage: false }) : null;
  };
  const earlier = await sameSession();
  if (earlier) return earlier;
  if (await stmt(env.DB, "SELECT 1 FROM intro_calls WHERE candidate_id = ? AND kind = 'session' AND status = 'booked' AND starts_at > ?", user.id, at).first()) {
    const same = await sameSession();
    if (same) return same;
    fail(409, 'You already have a session booked. To move it, reply to your confirmation email or contact us.');
  }
  const start = Date.parse(startsAt);
  if (introCallOverlaps(await crmBusy(env, config, start, start + config.minutes * 60000), start, start + config.minutes * 60000)) {
    fail(409, 'That time has just been taken. Please pick another time.');
  }
  const profile = await getProfile(env.DB, user.id);
  const name = profile?.name || user.name || user.email;
  const callId = crypto.randomUUID();
  const enquiryId = crypto.randomUUID();
  const promise = await crmBookingPromise(env, config);
  const writes = [
    ensureCandidate(env.DB, user),
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name) VALUES (?, ?, ?, ?, ?)`, enquiryId, user.email,
      ['Customer 1-on-1 session booked: ' + introCallLabel(startsAt) + ', ' + config.minutes + ' minutes', 'Customer: ' + user.email, note ? 'Note: ' + note : ''].filter(Boolean).join('\n'), at, name),
    stmt(env.DB, `INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, duration_min, created_at, kind, candidate_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'session', ?)`, callId, enquiryId, name, user.email, startsAt, config.minutes, at, user.id),
  ];
  const confirmation = await bookingConfirmationMail(env, enquiryId, at, 'follow-up');
  if (confirmation) writes.push(confirmation);
  const alert = await crmAlertJob(env, 'session', enquiryId, at, 'clean');
  if (alert) writes.push(alert);
  writes.push(...await crmBookingJobs(env, callId, startsAt, at));
  try {
    await batch(env.DB, writes);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) {
      const same = await sameSession();
      if (same) return same;
      fail(409, 'That time has just been taken. Please pick another time.');
    }
    throw error;
  }
  return json({ booked: true, id: callId, startsAt, durationMin: config.minutes, ...promise }, 201);
}

// Founder view across customers: who is behind and what needs doing today.
// team: emails of owners and teammates. Their own accounts (made at a Google sign-in) are marked team, so the Customers
// dashboard can leave them out of its counts.
// "This week" is customerWeek: from Monday 00:00 Irish time, the same week Overview's "Applications sent" counts (QA 17 Dec
// H15: Today counted the last 7 days and Customers counted from Monday, so the two showed different numbers).
// onPlan: a paying customer, not a teammate, with a live service (the Customers tab's "Paying customers"). Only they can
// be behind plan, so "Behind plan N of M" counts them alone (QA 17 Dec H15: new accounts with no service were counted).
// Up to 200 accounts, and the ones that need the team come first: a live service, a role waiting for a decision, then
// anyone with the application service (QA 23 Dec 2026, A4 and B6: 200 newer free accounts hid a paying customer).
// totalAccounts says how many there are, so the page can say when some are left out.
const FOUNDER_ACCOUNTS = 200;
// Active on Overview (the tile and its list): a role found in the last 30 days, Irish time.
const activeSince = (today) => dublinMidnight(accessAddDays(today, -29));
// What a row of the list is made from; customerRows adds the counts, scores, services and ApplyJet's state to it.
const customerRowQuery = (rest) => `SELECT c.id, c.email, c.lead_email AS lead, c.created_at AS joinedAt, ${CUSTOMER_NAME} AS name, s.weekly_goal AS weeklyGoal, s.permission_type AS type, s.permission_end AS endDate,
        json_extract(ap.profile_json, '$.visaType') AS visaType, json_extract(ap.profile_json, '$.visaExpiry') AS visaExpiry,
        ap.mode AS serviceMode, l.linkedin_url AS linkedinSaved, l.updated_at AS linkedinSavedAt, json_extract(ap.profile_json, '$.linkedin') AS linkedinGiven,
        x.candidate_id IS NOT NULL AS deleting
      FROM candidates c ${CUSTOMER_NAME_JOINS} LEFT JOIN candidate_search_preferences s ON s.candidate_id = c.id
      LEFT JOIN candidate_links l ON l.candidate_id = c.id LEFT JOIN service_deletion_requests x ON x.candidate_id = c.id ${rest}`;

async function customerRows(db, team, customers, today) {
  const { list } = readTogether(db);
  const week = customerWeek(today);
  // One grouped query per kind of record, all in one database call. The console asks again whenever something changed, and a query per customer
  // read the same tables again for each of them (QA 23 Dec 2026, H13).
  const ids = JSON.stringify(customers.map((row) => row.id));
  const ASKED = 'IN (SELECT value FROM json_each(?1))';
  // Most roles never become an application. For the list it is cheaper to start from the applications and the CVs, for a few customers from their roles.
  // The first date of an interview or an offer is worked out only for the applications that can have one (could).
  const outcome = (column) => employerSql(column, progressFrom('interview'));
  const could = `(a.status IN ('interview', 'offer') OR a.first_interview_at IS NOT NULL OR a.first_offer_at IS NOT NULL
      OR a.id IN (SELECT u.application_id FROM application_updates u WHERE u.candidate_id ${ASKED} AND ${outcome('u.category')})
      OR a.match_id IN (SELECT e.work_id FROM job_mail_events e WHERE ${outcome('e.category')}))`;
  const many = customers.length > 20;
  const sent = many ? 'applications a CROSS JOIN matches m ON m.id = a.match_id' : 'matches m CROSS JOIN applications a ON a.match_id = m.id';
  const papers = many ? `application_cv_versions v WHERE v.candidate_id ${ASKED}` : `matches m CROSS JOIN application_cv_versions v ON v.match_id = m.id WHERE m.candidate_id ${ASKED}`;
  const [access, roles, waiting, newest, emailed, updates, scores, open, sessions] = await Promise.all([
    liveAccessByCustomer(db, today),
    list(`SELECT m.candidate_id AS id, COUNT(*) AS appliedTotal, COUNT(CASE WHEN ${could} THEN ${firstReachSql('interview')} END) AS interviews,
        COUNT(CASE WHEN ${could} THEN ${firstReachSql('offer')} END) AS offers, MAX(a.updated_at) AS lastUpdate, COUNT(CASE WHEN ${SENT_DAY} >= ?2 THEN 1 END) AS appliedThisWeek
      FROM ${sent} WHERE m.candidate_id ${ASKED} GROUP BY m.candidate_id`, ids, week.startDay),
    // The + keeps the database on the index of the waiting roles: by customer it would read all their roles.
    // queued: in the Apply queue. The others were found for a customer whose applying was never started, and no page offers a decision for them.
    list(`SELECT +m.candidate_id AS id, COUNT(*) AS total, SUM(EXISTS (SELECT 1 FROM applydesk_queue w WHERE w.match_id = m.id)) AS queued FROM matches m WHERE ${matchWaitingSql('m')} AND +m.candidate_id ${ASKED} GROUP BY 1`, ids),
    list('SELECT value AS id, (SELECT MAX(m.created_at) FROM matches m WHERE m.candidate_id = value) AS at FROM json_each(?1)', ids),
    // Sent as an email and not confirmed by the employer yet: the list behind these numbers shows them as applied.
    list(`SELECT candidate_id AS id, COUNT(*) AS total, COUNT(CASE WHEN delivery_day >= ?2 THEN 1 END) AS week FROM delegated_work d WHERE candidate_id ${ASKED} AND state = 'emailed' AND NOT EXISTS (SELECT 1 FROM applications b WHERE b.match_id = d.id) GROUP BY candidate_id`, ids, week.startDay),
    list('SELECT value AS id, (SELECT MAX(u.received_at) FROM application_updates u WHERE u.candidate_id = value) AS lastUpdate FROM json_each(?1)', ids),
    list(`SELECT id, ROUND(AVG(CASE WHEN kind = 'ats-hound' THEN score END)) AS atsAverage, ROUND(AVG(CASE WHEN kind = 'requirements' THEN score END)) AS matchAverage
      FROM (SELECT v.candidate_id AS id, v.ats_score AS score, ${cvAtsKind('v')} AS kind FROM ${papers}) GROUP BY id`, ids),
    list(`SELECT candidate_id AS id, COUNT(*) AS total FROM service_deliverables WHERE candidate_id ${ASKED} AND status = 'in_progress' GROUP BY candidate_id`, ids),
    list(`SELECT candidate_id AS id, MIN(starts_at) AS startsAt FROM intro_calls WHERE candidate_id ${ASKED} AND status = 'booked' AND starts_at >= ?2 AND shelf IS NULL GROUP BY candidate_id`, ids, now()),
  ]);
  const by = (rows) => { const map = new Map(rows.map((row) => [row.id, row])); return (id) => map.get(id) || {}; };
  const [roleOf, waitingOf, newestOf, emailedOf, updateOf, scoreOf, openOf, sessionOf] = [roles, waiting, newest, emailed, updates, scores, open, sessions].map(by);
  const autopilot = await autopilotStatesFor(db, customers.map((row) => ({ id: row.id, services: access.get(row.id) || [] })));
  const active = activeSince(today);
  return customers.map(({ id, email, lead, joinedAt, name, weeklyGoal, serviceMode, linkedinSaved, linkedinSavedAt, linkedinGiven, deleting, ...given }) => {
    const [role, score] = [roleOf(id), scoreOf(id)];
    const permission = permissionAnswer(given);
    const row = { id, email, lead, joinedAt, name, weeklyGoal, permissionType: permission.type, permissionEnd: permission.end, serviceMode,
      appliedTotal: (role.appliedTotal || 0) + (emailedOf(id).total || 0), interviews: role.interviews || 0, offers: role.offers || 0,
      lastUpdate: [role.lastUpdate, updateOf(id).lastUpdate].filter(Boolean).sort().at(-1) || null,
      // Nobody decides roles for an account that is being deleted.
      deleting: Boolean(deleting), pendingReview: deleting ? 0 : waitingOf(id).queued || 0, foundBeforeStart: deleting ? 0 : (waitingOf(id).total || 0) - (waitingOf(id).queued || 0),
      appliedThisWeek: (role.appliedThisWeek || 0) + (emailedOf(id).week || 0),
      atsAverage: score.atsAverage ?? null, matchAverage: score.matchAverage ?? null,
      deliverablesOpen: openOf(id).total || 0, nextSession: sessionOf(id).startsAt || null, active: (newestOf(id).at || '') >= active,
      linkedin: linkedinSavedAt ? linkedinSaved || null : linkedinOrNull(linkedinGiven), services: access.get(id) || [] };
    const daysLeft = permissionDaysLeft(row.permissionEnd, today);
    const behind = [];
    if (row.weeklyGoal && row.appliedThisWeek < row.weeklyGoal) behind.push('Below weekly goal (' + row.appliedThisWeek + ' of ' + row.weeklyGoal + ')');
    if (row.pendingReview) behind.push(row.pendingReview + ' job' + (row.pendingReview === 1 ? '' : 's') + ' waiting for our team to decide');
    if (row.foundBeforeStart) behind.push(row.foundBeforeStart + ' found job' + (row.foundBeforeStart === 1 ? ' waits' : 's wait') + ' until applying is started');
    if (daysLeft !== null && daysLeft <= 60) behind.push((daysLeft < 0 ? 'Permission end date has passed' : daysLeft === 0 ? 'Permission ends today'
      : 'Permission ends in ' + daysLeft + ' day' + (daysLeft === 1 ? '' : 's')) + ' (self-declared)');
    const isTeam = team.has(row.email);
    return { ...row, daysLeft, behind, team: isTeam, onPlan: !isTeam && row.services.length > 0, autopilotState: autopilot.get(row.id) };
  });
}

// One customer, by id or email: the same row as in the list. The customer's window opens from any screen, also for somebody the
// list of 200 leaves out, and asks for its own row again after a change (staff-customer-window.js).
// reading: the emails of the team, still being read (crmTeam), so that read goes to the database with the first ones here.
async function founderCustomer(db, reading, customer) {
  const today = todayInDublin();
  const [team, found] = await Promise.all([reading, all(stmt(db, customerRowQuery('WHERE c.id = COALESCE((SELECT id FROM candidates WHERE id = ?1), (SELECT id FROM candidates WHERE email = ?1 COLLATE NOCASE))'), customer))]);
  if (!found.length) fail(404, 'This customer was not found.');
  return json({ today, customers: await customerRows(db, team, found, today) });
}

async function founderProgress(db, reading) {
  const today = todayInDublin();
  const { one, list } = readTogether(db);
  const dayStart = dublinToUtc(today, 0, 0).toISOString();
  const dayEnd = dublinToUtc(today, 23, 59).toISOString();
  const [team, customers, accounts, calls, followUps, deliverables, leads] = await Promise.all([
    reading,
    list(customerRowQuery(`WHERE ${accountShown('c.id')} ORDER BY c.id IN (SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= ?1) DESC,
        c.id IN (SELECT m.candidate_id FROM matches m WHERE ${matchWaitingSql('m')}) DESC,
        ap.candidate_id IS NOT NULL DESC, c.created_at DESC, c.id LIMIT ${FOUNDER_ACCOUNTS}`), today),
    one(`SELECT COUNT(*) AS total FROM candidates c WHERE ${accountShown('c.id')}`),
    list(`SELECT kind, name, email, starts_at AS startsAt FROM intro_calls WHERE status = 'booked' AND starts_at >= ? AND starts_at <= ? AND shelf IS NULL ORDER BY starts_at`, dayStart, dayEnd),
    // Due today or overdue, oldest first: the same rule as the "due" filter of the Pipeline.
    list(`SELECT c.email, m.role, m.company FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
      WHERE a.follow_up_on <= ? AND a.status IN ('submitted', 'interview') ORDER BY a.follow_up_on, a.id LIMIT 50`, today),
    list("SELECT c.email, x.service FROM service_deliverables x JOIN candidates c ON c.id = x.candidate_id WHERE x.status = 'in_progress' ORDER BY x.updated_at, c.email, x.service LIMIT 50"),
    // Without spam, as the leads board and the New leads tile count them.
    one(`SELECT COUNT(*) AS total FROM funnel_leads l WHERE l.status = 'new' AND l.shelf IS NULL
      AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam')`),
  ]);
  const rows = await customerRows(db, team, customers, today);
  const actions = [
    ...calls.map((call) => (call.kind === 'session' ? 'Session' : 'Intro call') + ' with ' + call.name + ' at ' + introCallLabel(call.startsAt)),
    ...followUps.map((item) => 'Follow up ' + item.role + ' at ' + item.company + ' for ' + item.email),
    ...deliverables.map((item) => 'Finish ' + DELIVERABLES.get(item.service) + ' for ' + item.email),
    // Paid services that end within a week, so the team can offer a renewal in time.
    ...rows.flatMap((row) => row.services.filter((item) => item.daysLeft <= 7).map((item) => item.label + ' for ' + row.email
      + (item.daysLeft === 0 ? ' ends today' : ' ends in ' + item.daysLeft + ' day' + (item.daysLeft === 1 ? '' : 's')))),
    ...(leads.total ? ['Contact ' + leads.total + ' new lead' + (leads.total === 1 ? '' : 's')] : []),
  ];
  const onPlan = rows.filter((row) => row.onPlan);
  return json({ today, weekStart: customerWeek(today).startDay, customers: rows, totalAccounts: accounts.total, onPlan: onPlan.length, behind: onPlan.filter((row) => row.behind.length).length, actions });
}

// The rows of the Pipeline. pick chooses the applications by id first, so the names, CVs and phone numbers are
// looked up only for the ones shown. The addresses in funnel_leads are saved in small letters (cleanEmail), so the lead
// is found through its index: lower() around the column read every lead for every application (QA 23 Dec 2026, H4).
async function pipelineRows(read, pick, ...params) {
  const rows = await read(`SELECT a.id, a.match_id AS matchId, a.status, a.submitted_on AS submittedOn, a.follow_up_on AS followUpOn, a.updated_at AS updatedAt,
      a.notes, a.cv_version_id AS cvVersionId, v.filename AS cvFilename, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind,
      v.ats_missing_json AS atsMissing, json_extract(v.ats_detail_json, '$.goal') AS measuredGoal, ${letterSentSql()} AS coverLetter, a.evidence_url AS evidenceUrl, m.url,
      m.company, m.role, ${SENT_DAY} AS sentOn, m.source, ${repliedSql()} AS replied, c.id AS candidateId, c.email, ${CUSTOMER_NAME} AS name,
      (SELECT l.phone FROM funnel_leads l WHERE l.email = lower(c.email) AND l.phone IS NOT NULL AND l.phone <> ''
        ORDER BY l.created_at DESC LIMIT 1) AS phone
    FROM (${pick}) chosen JOIN applications a ON a.id = chosen.id JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
      ${CUSTOMER_NAME_JOINS} LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id
    ORDER BY a.updated_at DESC, a.id`, ...params);
  // atsLimits: what an ATS Hound score is judged by, as in the customer's list of CVs (cvChip in dist/staff-customer-kit.js): the goal it was
  // measured against, else the customer's own of today, and the customer's lowest score.
  const scored = rows.filter((row) => row.atsKind === 'ats-hound').map((row) => row.candidateId);
  const [limits, days] = await Promise.all([scored.length ? cvLimitsFor(read, scored) : new Map(), roleDays(read, rows.filter((row) => !['rejected', 'withdrawn'].includes(row.status)).map((row) => row.matchId))]);
  return rows.map(({ atsMissing, measuredGoal, matchId, ...row }) => {
    const own = row.atsKind === 'ats-hound' ? limits.get(row.candidateId) : null;
    return { ...row, ...days.get(matchId), atsMissing: jsonOr(atsMissing, []), atsLimits: own ? { goal: measuredGoal ?? own.goal, lowest: own.lowest } : null };
  });
}

// GET /api/staff/overview?customer=<id>&sent=<day>..<day>&reply=yes|no&source=<name or none>: the applications that fit, newest change first, for
// the filters of the Pipeline and for a bar of a graph (staff-charts.js), and how many there are in all. The full overview holds 200
// applications of everybody, so an older customer could have none there (QA 23 Dec 2026, H7).
const PIPELINE_ASKED = ['customer', 'sent', 'reply', 'source'];
async function founderPipeline(db, asked) {
  const [customer, sent, reply, source] = PIPELINE_ASKED.map((key) => asked.get(key) || '');
  const days = sent ? sent.split('..').map((day) => crmDay(day, 'day')) : [];
  if (sent && (days.length !== 2 || !days[0] || !days[1] || days[1] < days[0])) fail(422, 'Choose the days as from..to.');
  if (!['', 'yes', 'no'].includes(reply)) fail(422, 'Send reply as yes or no.');
  if (source.length > 60) fail(422, 'Choose a source from the list.');
  if (customer && !await candidateExists(db, customer)) fail(404, 'This customer was not found.');
  const { one, list } = readTogether(db);
  const values = [], bound = (value) => '?' + values.push(value);
  const from = `FROM applications a JOIN matches m ON m.id = a.match_id WHERE ${[customer && `m.candidate_id = ${bound(customer)}`,
    sent && `${SENT_DAY} BETWEEN ${bound(days[0])} AND ${bound(days[1])}`, source && (source === 'none' ? 'm.source IS NULL' : `m.source = ${bound(source)}`),
    reply && (reply === 'yes' ? '' : 'NOT ') + repliedSql()].filter(Boolean).join(' AND ')}`;
  const [pipeline, counted] = await Promise.all([
    pipelineRows(list, `SELECT a.id ${from} ORDER BY a.updated_at DESC, a.id LIMIT 500`, ...values),
    one(`SELECT COUNT(*) AS total ${from}`, ...values),
  ]);
  return json({ pipeline, pipelineTotal: counted.total });
}

// The weeks of the graph on the Overview, from Monday, the oldest first: how many applications were sent in each, and how many of those were
// answered since. A week with nothing has a 0. The days are those of the Pipeline (SENT_DAY), so a bar opens exactly what it counts.
const GRAPH_WEEKS = 8;
const graphWeeksSql = () => `SELECT date(${SENT_DAY}, '-6 days', 'weekday 1') AS monday, COUNT(*) AS sent, COUNT(CASE WHEN ${repliedSql()} THEN 1 END) AS answered
      FROM applications a WHERE ${SENT_DAY} >= ? AND ${SENT_DAY} < ? GROUP BY monday`;
const graphWeeks = (rows, monday) => Array.from({ length: GRAPH_WEEKS }, (_, index) => {
  const day = crmNextDay(monday, 7 * (index + 1 - GRAPH_WEEKS)), { sent = 0, answered = 0 } = rows.find((row) => row.monday === day) || {};
  return { from: day, to: crmNextDay(day, 6), sent, answered };
});

// Founder command centre: totals, the application pipeline across customers, this week's bookings and the weekly mail run.
// Read-only and reached only through the primary-owner check in worker.mjs. All its reads go in one call.
async function founderOverview(db) {
  const { one, list } = readTogether(db);
  const today = todayInDublin();
  const day = Date.parse(today + 'T00:00:00Z');
  // Each window starts at Irish midnight, as the Operations date filters do (in Irish summer time, 23:00 UTC the day before).
  const sinceDay = (days) => new Date(day - days * 86400000).toISOString().slice(0, 10);
  const since = (days) => dublinToUtc(sinceDay(days), 0, 0).toISOString();
  // The bookings card draws today and the six days after it: the list ends at Irish midnight after the last one (QA 23 Dec 2026, A13).
  const weekEnd = since(-7);
  // "This week" is customerWeek, from Monday 00:00 Irish time, as the Customers tab counts it (founderProgress).
  const week = customerWeek(today);
  // What came in on or after a day, and could make an application's first interview or offer one of the last 30 days: only for these the first
  // date is worked out. An update can carry a day that is a little ahead of the time it was written down (updateReceivedAt), so two days more.
  const could = `(a.status IN ('interview', 'offer') OR a.first_interview_at IS NOT NULL OR a.first_offer_at IS NOT NULL
      OR a.id IN (SELECT u.application_id FROM application_updates u WHERE u.created_at >= ?5 AND ${employerSql('u.category', progressFrom('interview'))})
      OR a.match_id IN (SELECT e.work_id FROM job_mail_events e WHERE ${employerSql('e.category', progressFrom('interview'))} AND e.received_at >= ?4))`;
  const [own, engine, customers, leads, calls, pipeline, bookings, weekly, weeks] = await Promise.all([
    // replies: of the applications sent in the last 30 days, the ones that got a reply, so the rate next to it never passes 100%. A
    // reply that comes now to an older application is not in it (QA 23 Dec 2026). It is the customer's own rule (progressFirstReach):
    // a message in the engine's mailbox or one that ApplyJet read or the team recorded, but never a receipt; an interview or an
    // offer counts too; and one application counts once.
    // Everything about the applications is counted on one way through them (own), and what the engine sent by email in engine.
    one(`SELECT COUNT(*) AS total, COUNT(CASE WHEN ${SENT_DAY} >= ?1 THEN 1 END) AS today, COUNT(CASE WHEN ${SENT_DAY} >= ?2 THEN 1 END) AS week, COUNT(CASE WHEN ${SENT_DAY} >= ?3 THEN 1 END) AS month,
        COUNT(CASE WHEN ${SENT_DAY} >= ?3 AND ${repliedSql()} THEN 1 END) AS replies,
        COUNT(CASE WHEN ${could} AND ${firstReachSql('interview')} >= ?4 THEN 1 END) AS interviews, COUNT(CASE WHEN ${could} AND ${firstReachSql('offer')} >= ?4 THEN 1 END) AS offers,
        COUNT(CASE WHEN ${SENT_DAY} >= ?3 THEN ${firstNoSql()} END) AS noes, ROUND(AVG(CASE WHEN ${SENT_DAY} >= ?3 THEN ${replyDaysSql(firstReachSql('reply'))} END)) AS replyDays
      FROM applications a`, today, week.startDay, sinceDay(29), since(29), since(31)),
    one(`SELECT COUNT(CASE WHEN d.delivery_day >= ?1 THEN 1 END) AS today, COUNT(CASE WHEN d.delivery_day >= ?2 THEN 1 END) AS week, COUNT(CASE WHEN d.delivery_day >= ?3 THEN 1 END) AS month,
        COUNT(CASE WHEN d.delivery_day >= ?3 AND EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id = d.id AND ${employerSql('e.category', progressFrom('reply'))}) THEN 1 END) AS replies
      FROM delegated_work d WHERE d.state = 'emailed'`, today, week.startDay, sinceDay(29)),
    one('SELECT COUNT(*) AS total FROM candidates c WHERE EXISTS (SELECT 1 FROM matches m WHERE m.candidate_id = c.id AND m.created_at >= ?)', activeSince(today)),
    // New leads leave out spam, as the leads board does (staffLeads in funnel.mjs).
    one(`SELECT COUNT(*) AS total FROM funnel_leads l WHERE l.created_at >= ? AND l.shelf IS NULL
      AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam')`, since(6)),
    one("SELECT COUNT(*) AS total FROM intro_calls WHERE status = 'booked' AND starts_at >= ? AND starts_at < ? AND shelf IS NULL",
      dublinToUtc(today, 0, 0).toISOString(), dublinToUtc(today, 23, 59).toISOString()),
    // 200 applications: every follow-up that is due, the newest interviews and offers, then the newest of the rest. By last
    // change alone, the ones that needed work were the first to drop out (QA 23 Dec 2026, A3, B7 and H7).
    pipelineRows(list, `SELECT a.id FROM applications a
      ORDER BY COALESCE(a.follow_up_on <= ? AND a.status IN ('submitted', 'interview'), 0) DESC,
        a.status IN ('interview', 'offer') AND a.updated_at >= COALESCE((SELECT updated_at FROM applications WHERE status IN ('interview', 'offer') ORDER BY updated_at DESC LIMIT 1 OFFSET 99), '') DESC,
        a.updated_at DESC, a.id LIMIT 200`, today),
    list(`SELECT c.id, c.kind, c.name, c.email, c.starts_at AS startsAt, c.status, c.duration_min AS durationMin, c.created_at AS createdAt,
        l.score AS leadScore, l.target_role AS leadRole, l.phone, e.message
        FROM intro_calls c LEFT JOIN funnel_leads l ON l.id = ${FORM_BOOKING_FIT_CHECK} LEFT JOIN public_enquiries e ON e.id = c.enquiry_id
        WHERE c.starts_at >= ? AND c.starts_at < ? AND c.shelf IS NULL ORDER BY c.starts_at LIMIT 100`, dublinToUtc(today, 0, 0).toISOString(), weekEnd),
    one(`SELECT MAX(sent_at) AS lastSent, SUM(${SERVICE_MAIL_OPEN}) AS pending FROM service_mail WHERE kind LIKE 'week%'`),
    list(graphWeeksSql(), crmNextDay(week.startDay, 7 - 7 * GRAPH_WEEKS), crmNextDay(week.startDay, 7)),
  ]);
  const applied = (key) => (own?.[key] || 0) + (engine?.[key] || 0);
  const [month, replies] = [applied('month'), applied('replies')];
  return json({
    today,
    weekStart: week.startDay,
    totals: {
      activeCustomers: customers?.total || 0,
      applicationsToday: applied('today'),
      applicationsWeek: applied('week'),
      applicationsMonth: month,
      replies,
      replyRate: month ? Math.round((replies / month) * 100) : null,
      interviews: own?.interviews || 0,
      offers: own?.offers || 0,
      // Of the applications sent in the last 30 days, as the reply rate.
      noes: own?.noes || 0,
      replyDays: own?.replyDays ?? null,
      newLeads: leads?.total || 0,
      callsToday: calls?.total || 0,
    },
    weeks: graphWeeks(weeks, week.startDay),
    pipeline,
    // Every application there is, so the page can say when the list above is only part of them.
    pipelineTotal: own?.total || 0,
    bookings: bookings.map(({ message, ...booking }) => ({ ...booking, note: bookingNote(message) })),
    weekly: { lastSent: weekly?.lastSent || null, pending: weekly?.pending || 0 },
  });
}

async function customerServicesRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/sessions/slots' && method === 'GET') return introCallSlots(request, env);
  if (pathname === '/api/sessions' && method === 'POST') return bookSession(request, env, user);
  return null;
}

async function staffServicesRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/progress' && method === 'GET') {
    const reading = teamAccounts(env);
    const customer = url.searchParams.get('customer');
    return customer ? founderCustomer(env.DB, reading, field(customer, 'Customer', 320)) : founderProgress(env.DB, reading);
  }
  if (pathname === '/api/staff/overview' && method === 'GET') {
    return PIPELINE_ASKED.some((key) => url.searchParams.get(key)) ? founderPipeline(env.DB, url.searchParams) : founderOverview(env.DB);
  }
  const match = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(progress|deliverables)$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
  if (match[2] === 'progress' && method === 'GET') return json(await progressFor(env, id));
  if (match[2] === 'deliverables' && method === 'PUT') return saveDeliverable(request, env.DB, user, id);
  return null;
}
