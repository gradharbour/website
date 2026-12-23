// Customer service tracking on top of the application service: CV keyword match per tailored CV,
// deliverables, self-declared permission dates, 1-on-1 sessions, progress timelines and the weekly summary.

// Same matching rule as dist/customer-cv-keywords.js: whole phrase, case-insensitive, NFKC-normalised.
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

// The team saves a status, note and file link; Apply Desk agents also send scores. A note or file link left out of the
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
const PERMISSION_TYPES = new Set(['', 'Stamp 2', 'Stamp 1G', 'Stamp 1', 'Stamp 4', 'Citizen or settled', 'Not sure']);

function permissionDaysLeft(end, today) {
  if (!end) return null;
  return Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}

// The latest permission end date a customer can enter (QA, 17 Dec 2026: 2099 was accepted): 5 years from today. Used by
// My services (permission dates) and the application form ("Permission valid until"), on the server and as the form's max.
const PERMISSION_END_MAX_YEARS = 5;
const PERMISSION_END_TOO_FAR = 'Enter an end date no more than ' + PERMISSION_END_MAX_YEARS + ' years from today.';
function permissionEndMax(today = todayInDublin()) {
  return (Number(today.slice(0, 4)) + PERMISSION_END_MAX_YEARS) + today.slice(4, 10).replace('-02-29', '-02-28');
}
function permissionEndCheck(end, today = todayInDublin()) {
  if (end && end > permissionEndMax(today)) fail(422, PERMISSION_END_TOO_FAR);
  return end;
}

// The permission answer is kept in two places: My services (candidate_search_preferences) and the application form
// (profile_json visaType and visaExpiry). A save in one updates the other, so the customer is never asked twice and
// the two never disagree (QA G17).
const PERMISSION_TO_VISA = { 'Stamp 1G': 'stamp-1g', 'Stamp 2': 'stamp-2', 'Stamp 4': 'stamp-4' };
const VISA_TO_PERMISSION = { 'stamp-1g': 'Stamp 1G', 'stamp-2': 'Stamp 2', 'stamp-4': 'Stamp 4', 'eu-eea-uk': 'Citizen or settled',
  'critical-skills': 'Stamp 1', 'general-employment': 'Stamp 1' };
const PERMISSION_NO_END = ['eu-eea-uk', 'stamp-4'];
// My services saved: the same answer in the confirmed application profile and the saved draft. A type the form cannot
// name ("Not sure", "Stamp 1") leaves the form's own visa type as it is.
async function permissionToProfileWrites(db, candidateId, type, end) {
  const writes = [];
  for (const table of ['application_permissions', 'onboarding_drafts']) {
    const row = await stmt(db, `SELECT profile_json FROM ${table} WHERE candidate_id = ?`, candidateId).first();
    if (!row) continue;
    let profile;
    try { profile = JSON.parse(row.profile_json || '{}') || {}; } catch { continue; }
    const visaType = PERMISSION_TO_VISA[type] || profile.visaType || '';
    const visaExpiry = PERMISSION_NO_END.includes(visaType) ? '' : end || '';
    if (profile.visaType === visaType && (profile.visaExpiry || '') === visaExpiry) continue;
    writes.push(stmt(db, `UPDATE ${table} SET profile_json = ? WHERE candidate_id = ? AND profile_json = ?`,
      JSON.stringify({ ...profile, visaType, visaExpiry }), candidateId, row.profile_json));
  }
  return writes;
}
// The application form confirmed: the same answer in My services. An "other" status keeps the type saved there.
function profileToPermissionWrite(db, candidateId, profile) {
  if (!profile?.visaType) return null;
  const type = VISA_TO_PERMISSION[profile.visaType] ?? null;
  const end = PERMISSION_NO_END.includes(profile.visaType) ? null : profile.visaExpiry || null;
  return stmt(db, `INSERT INTO candidate_search_preferences (candidate_id, permission_type, permission_end) VALUES (?1, COALESCE(?2, ''), ?3)
    ON CONFLICT(candidate_id) DO UPDATE SET permission_type = COALESCE(?2, candidate_search_preferences.permission_type), permission_end = ?3`,
  candidateId, type, end);
}

// One week for the customer's weekly numbers: the report page, the weekly email (and its summary) and the dashboard's
// Week view all use it (QA, 17 Dec 2026: they counted over different windows). Monday 00:00 to the next Monday 00:00,
// Irish time. day: any date (YYYY-MM-DD) in the week.
function customerWeek(day) {
  const startDay = accessAddDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const endDay = accessAddDays(startDay, 7);
  return { startDay, endDay, start: dublinMidnight(startDay), end: dublinMidnight(endDay) };
}
// The week a weekly email reports: on a Monday the week that just ended, on any other day this week so far.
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
// Applications sent, employer replies, interviews and offers in one week: one count per application, on the day it first
// reached that step. The same numbers as the dashboard's Week view, the report page and the weekly email.
async function customerWeekCounts(db, candidateId, week) {
  const rows = await customerProgress(db, candidateId);
  const [from, to] = [Date.parse(week.start), Date.parse(week.end)];
  const count = (stage) => rows.filter((row) => { const at = progressFirstReach(row, stage); return at !== null && at >= from && at < to; }).length;
  return { submitted: count('submitted'), replies: count('reply'), interviews: count('interview'), offers: count('offer') };
}

// A role still waiting for the team's decision (m: matches). One the Apply queue closed is not waiting for anybody, such as
// a duplicate it dropped: no screen offers a decision for it (QA 23 Dec 2026, F3).
const matchWaitingSql = (m) => `${m}.decision = 'pending' AND ${m}.closed_at IS NULL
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

// The day an application was sent, for "Applications sent" on Today, the weekly goal and the customer's own numbers: not the
// day somebody typed it in (QA 23 Dec 2026, A7). Founder reporting counts "Applications recorded", by the day of the record.
const SENT_DAY = 'COALESCE(a.submitted_on, substr(a.created_at, 1, 10))';

// Progress timeline per shortlisted job, using the existing matches, decisions, delegated work, status events and tracked replies.
const PROGRESS_ORDER = ['shortlisted', 'approved', 'declined', 'closed', 'submitted', 'reply', 'interview', 'offer', 'rejected', 'withdrawn'];

// One row per shortlisted job. The team's view (staff) adds the CV file, the ATS breakdown, Apply Desk's fit, the
// cover letter, the evidence link and why a job closed; the customer's own view never has those.
// Every number on the customer's page, week and weekly email is counted from these rows, so roles with an application come
// before the rest: past the limit only the oldest roles nobody applied to are left out (QA 23 Dec 2026: the newest 100
// roles were read, and an older interview went missing after a few weeks).
const PROGRESS_LIMIT = 500;
async function customerProgress(db, candidateId, { staff = false } = {}) {
  const rows = await all(stmt(db, `SELECT m.id, m.company, m.role, m.location, m.created_at AS shortlistedAt, m.decision, m.decided_at AS decidedAt,
      m.closed_at AS closedAt, m.closed_reason AS closedReason, m.withdrawn_at AS withdrawnAt, m.fit_json AS fit, m.url,
      a.id AS applicationId, a.status, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS submittedOn, a.updated_at AS updatedAt,
      a.first_interview_at AS interviewAt, a.first_offer_at AS offerAt, a.cover_letter AS coverLetter, a.evidence_url AS evidenceUrl,
      d.state AS workState, d.delivery_day AS deliveryDay,
      v.id AS cvVersionId, v.filename AS cvFilename, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind, v.ats_missing_json AS atsMissing,
      v.ats_detail_json AS atsDetail,
      CASE WHEN a.id IS NULL THEN NULL WHEN EXISTS (SELECT 1 FROM automation_state sa WHERE sa.key = 'applydesk-self-applied:' || m.id) THEN 'customer' ELSE 'team' END AS appliedBy
    FROM matches m LEFT JOIN applications a ON a.match_id = m.id
    LEFT JOIN delegated_work d ON d.id = m.id AND d.candidate_id = m.candidate_id
    LEFT JOIN application_cv_versions v ON v.id = COALESCE(a.cv_version_id, m.review_cv_id, d.cv_id)
    WHERE m.candidate_id = ? ORDER BY (a.id IS NULL AND COALESCE(d.state, '') <> 'emailed'), m.created_at DESC, m.id LIMIT ${PROGRESS_LIMIT}`, candidateId));
  // Shown newest first, whether or not an application was made.
  const before = (a, b) => (a < b ? -1 : Number(a > b));
  rows.sort((a, b) => before(b.shortlistedAt, a.shortlistedAt) || before(a.id, b.id));
  const events = rows.length ? await all(stmt(db, `SELECT e.application_id AS id, e.status, e.occurred_at AS date FROM application_status_events e
    JOIN applications a ON a.id = e.application_id JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ? ORDER BY e.id`, candidateId)) : [];
  const replies = rows.length ? await all(stmt(db, `SELECT e.work_id AS id, e.category, e.received_at AS date FROM job_mail_events e
    JOIN delegated_work d ON d.id = e.work_id WHERE d.candidate_id = ? AND e.category NOT IN ('receipt', 'review') ORDER BY e.received_at`, candidateId)) : [];
  const employer = rows.length ? await updatesFor(db, candidateId) : [];
  // Grouped once: with hundreds of roles, searching each whole list for every row costs too much time on the Free plan.
  const group = (list, key) => list.reduce((map, item) => { if (map.has(item[key])) map.get(item[key]).push(item); else map.set(item[key], [item]); return map; }, new Map());
  const [eventsOf, repliesOf, updatesOf] = [group(events, 'id'), group(replies, 'id'), group(employer, 'applicationId')];
  return rows.map((row) => {
    const timeline = [{ stage: 'shortlisted', date: row.shortlistedAt }];
    if (row.decision !== 'pending') timeline.push({ stage: row.decision === 'approved' ? 'approved' : 'declined', date: row.decidedAt });
    if (row.closedAt && !row.applicationId) timeline.push({ stage: 'closed', date: row.closedAt });
    if (row.applicationId) timeline.push({ stage: 'submitted', date: row.submittedOn });
    else if (row.workState === 'emailed') timeline.push({ stage: 'submitted', date: row.deliveryDay, note: 'Application email sent, awaiting employer confirmation' });
    for (const reply of repliesOf.get(row.id) || []) {
      timeline.push({ stage: reply.category === 'interview' ? 'interview' : 'reply', date: reply.date, note: reply.category.replaceAll('-', ' ') });
    }
    const updates = (row.applicationId && updatesOf.get(row.applicationId)) || [];
    // "Application received" is a receipt, not a reply: it stays at submitted, as the engine's own receipts do (one reply rule, QA 17 Dec 2026).
    for (const update of [...updates].reverse()) timeline.push({ stage: update.category === 'received' ? 'submitted' : 'reply', date: update.receivedAt, note: update.label });
    // A step above the status now was a mistake the team put right, so the customer does not see it (statusSteps, tracking.mjs).
    const steps = row.applicationId ? statusSteps([{ status: 'submitted' }, ...eventsOf.get(row.applicationId) || []], row.status) : [];
    for (const step of steps) if (step.status !== 'submitted') timeline.push({ stage: step.status, date: step.date });
    if (row.applicationId && row.status !== 'submitted' && !timeline.some((item) => item.stage === row.status)) {
      timeline.push({ stage: row.status, date: row.status === 'interview' ? row.interviewAt || row.updatedAt : row.status === 'offer' ? row.offerAt || row.updatedAt : row.updatedAt });
    }
    const stage = timeline.reduce((best, item) => PROGRESS_ORDER.indexOf(item.stage) > PROGRESS_ORDER.indexOf(best) ? item.stage : best, 'shortlisted');
    const missing = jsonOr(row.atsMissing, []);
    const item = { id: row.id, company: row.company, role: row.role, location: row.location, stage, atsScore: row.atsScore,
      atsKind: row.atsKind, atsMissing: Array.isArray(missing) ? missing : [], timeline };
    // appliedBy: 'customer' only when the person applied on their own and Apply Desk recorded it (QA G14).
    if (row.appliedBy === 'customer') item.appliedBy = 'customer';
    // The customer stopped this role: the stage stays 'declined', and the pages say who stopped it.
    if (row.withdrawnAt) item.stoppedByCustomer = true;
    if (!staff) return item;
    return { ...item, url: row.url, applicationId: row.applicationId, cvVersionId: row.cvVersionId, cvFilename: row.cvFilename,
      atsDetail: jsonOr(row.atsDetail, null), fit: jsonOr(row.fit, null), coverLetter: row.coverLetter, evidenceUrl: row.evidenceUrl || null,
      closedAt: row.closedAt, closedReason: row.closedReason, status: row.status || null, submittedOn: row.applicationId ? row.submittedOn : null,
      updates: updates.map(({ id, category, label, sender, subject, receivedAt, source, addedBy }) => ({ id, category, label, sender, subject, receivedAt, source, addedBy })) };
  });
}

async function customerSessions(db, candidateId) {
  return all(stmt(db, `SELECT id, starts_at AS startsAt, duration_min AS durationMin, status FROM intro_calls
    WHERE candidate_id = ? AND kind = 'session' ORDER BY starts_at DESC LIMIT 20`, candidateId));
}

// The answer saved in My services or, without one, the application form's. A date from the form is used only when it
// belongs to the type shown. type and endDate: candidate_search_preferences; visaType and visaExpiry: the form.
function permissionAnswer({ type, endDate, visaType, visaExpiry }) {
  const formType = VISA_TO_PERMISSION[visaType];
  return { type: type || formType || '', end: endDate || (type && type !== formType ? null : visaExpiry || null) };
}

// The permission dates as the customer gave them in My services or, when they gave them only in the application form,
// from there (QA G17: never ask twice). max is the latest end date the form accepts.
async function customerPermission(db, candidateId) {
  const saved = await stmt(db, `SELECT s.permission_type AS type, s.permission_end AS endDate,
      json_extract(p.profile_json, '$.visaType') AS visaType, json_extract(p.profile_json, '$.visaExpiry') AS visaExpiry
    FROM candidates c LEFT JOIN candidate_search_preferences s ON s.candidate_id = c.id LEFT JOIN application_permissions p ON p.candidate_id = c.id
    WHERE c.id = ?`, candidateId).first();
  const { type, end } = permissionAnswer(saved || {});
  const today = todayInDublin();
  return { type, end, daysLeft: permissionDaysLeft(end, today), max: permissionEndMax(today) };
}

async function progressFor(db, candidateId, { staff = false } = {}) {
  const [applications, deliverables, sessions, permission, services] = await Promise.all([
    customerProgress(db, candidateId, { staff }), listDeliverables(db, candidateId), customerSessions(db, candidateId), customerPermission(db, candidateId),
    serviceAccessFor(db, candidateId, { staff })]);
  // week: this week as the dashboard's Week view counts it (customerWeek), Monday 00:00 Irish time to the next Monday.
  const { start, end } = customerWeek(todayInDublin());
  return { permission, applications, deliverables, sessions, services, week: { start, end } };
}

// 1-on-1 sessions use the intro-call slot engine and the same one-booking-per-slot index.
async function bookSession(request, env, user) {
  const data = await readJson(request, 2048);
  const startsAt = field(data.startsAt, 'Session time', 30, true);
  const note = field(data.note, 'Note', 500);
  const config = await crmBookingConfig(env);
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

// Weekly summary for one week (customerWeek: Monday 00:00 to Monday 00:00, Irish time), this week unless a week is given.
// Sent, replies, interviews and offers come from customerWeekCounts, the dashboard's own rule, so the report page, the
// weekly email and the dashboard's Week view show the same numbers (QA, 17 Dec 2026). The page shows Monday to Sunday.
async function weeklySummary(db, candidateId, today = todayInDublin(), week = customerWeek(today)) {
  const { start, end } = week;
  const [counts, ats, pending, permission, deliverables, sessions, reached] = await Promise.all([
    stmt(db, `SELECT
        (SELECT COUNT(*) FROM matches WHERE candidate_id = ?1 AND created_at >= ?2 AND created_at < ?3) AS shortlisted,
        (SELECT COUNT(*) FROM matches WHERE candidate_id = ?1 AND decision = 'approved' AND decided_at >= ?2 AND decided_at < ?3) AS approved`,
    candidateId, start, end).first(),
    // One average per kind of CV score: Apply Desk's ATS Hound score (out of 100) and the engine's requirements found (%).
    stmt(db, `SELECT ROUND(AVG(CASE WHEN kind = 'ats-hound' THEN score END)) AS atsAvg, ROUND(AVG(CASE WHEN kind = 'requirements' THEN score END)) AS matchAvg
      FROM (SELECT v.ats_score AS score, ${cvAtsKind('v')} AS kind FROM application_cv_versions v
        WHERE v.candidate_id = ? AND v.created_at >= ? AND v.created_at < ? AND v.ats_score IS NOT NULL)`, candidateId, start, end).first(),
    stmt(db, `SELECT COUNT(*) AS total FROM matches m WHERE m.candidate_id = ? AND ${matchWaitingSql('m')}`, candidateId).first(),
    customerPermission(db, candidateId),
    listDeliverables(db, candidateId),
    customerSessions(db, candidateId),
    customerWeekCounts(db, candidateId, week),
  ]);
  const nextSteps = [];
  if (pending.total) nextSteps.push('Our team is checking ' + pending.total + ' new job' + (pending.total === 1 ? '' : 's') + ' for you.');
  for (const item of deliverables.filter((entry) => entry.status === 'in_progress')) nextSteps.push('We are working on your ' + item.label + '.');
  const upcoming = sessions.find((item) => item.status === 'booked' && item.startsAt > now());
  if (upcoming) nextSteps.push('Your next session is ' + introCallLabel(upcoming.startsAt) + '.');
  else nextSteps.push('Book a 1-on-1 session from your dashboard if you would like to talk it through.');
  if (permission.daysLeft !== null && permission.daysLeft >= 0 && permission.daysLeft <= 90) {
    nextSteps.push('You told us your permission ends in ' + permission.daysLeft + ' days. Check your own position with the official source.');
  }
  return { weekStart: week.startDay, weekEnd: week.endDay, ...counts, ...reached, atsAverage: ats?.atsAvg ?? null, matchAverage: ats?.matchAvg ?? null, nextSteps };
}

function weeklyReportPage(summary, name) {
  const escape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const rows = [['Jobs shortlisted', summary.shortlisted], ['Jobs our team chose', summary.approved], ['Applications submitted', summary.submitted],
    ['Employer replies', summary.replies], ['Interviews', summary.interviews], ['Offers', summary.offers]];
  if (summary.atsAverage !== null) rows.push(['Average keyword match', summary.atsAverage + ' out of 100']);
  if (summary.matchAverage !== null) rows.push(['Average requirements found', summary.matchAverage + '%']);
  if (summary.atsAverage === null && summary.matchAverage === null) rows.push(['Average CV score', 'No new tailored CVs']);
  return new Response(`<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_FADE}
<meta name="robots" content="noindex"><title>Weekly summary | GradHarbour</title><script src="/theme.js"></script><link rel="stylesheet" href="/hirebridge.css"></head>
<body><main class="section shell"><h1>Your weekly summary</h1><p>${escape(name)} · ${escape(accessDayWords(summary.weekStart))} to ${escape(accessDayWords(accessAddDays(summary.weekEnd, -1)))}</p>
<table><tbody>${rows.map(([label, value]) => `<tr><th scope="row">${escape(label)}</th><td>${escape(value)}</td></tr>`).join('')}</tbody></table>
<h2>Next steps</h2><ul>${summary.nextSteps.map((step) => `<li>${escape(step)}</li>`).join('')}</ul>
<p>The keyword match counts how many of the job advert's keywords each tailored CV uses, out of 100. Requirements found is the share of the employer's listed requirements that appear in the tailored CV. Both are a guide, not a prediction. Employers' own systems do not score CVs this way, and employers make every hiring decision.</p>
<p><a href="/dashboard">Back to my dashboard</a></p></main></body></html>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}

// Founder view across customers: who is behind and what needs doing today.
// team: emails of owners and teammates. Their own accounts (made at a Google sign-in) are marked team, so the Customers
// dashboard can leave them out of its counts.
// "This week" is customerWeek: from Monday 00:00 Irish time, the same week Today's "Applications sent" counts (QA 17 Dec
// H15: Today counted the last 7 days and Customers counted from Monday, so the two showed different numbers).
// onPlan: a paying customer, not a teammate, with a live service (the Customers tab's "Paying customers"). Only they can
// be behind plan, so "Behind plan N of M" counts them alone (QA 17 Dec H15: new accounts with no service were counted).
// Up to 200 accounts, and the ones that need the team come first: a live service, a role waiting for a decision, then
// anyone with the application service (QA 23 Dec 2026, A4 and B6: 200 newer free accounts hid a paying customer).
// totalAccounts says how many there are, so the page can say when some are left out.
const FOUNDER_ACCOUNTS = 200;
// Active on Today (the tile and its list): a role found in the last 30 days, Irish time.
const activeSince = (today) => dublinMidnight(accessAddDays(today, -29));
async function founderProgress(db, team = new Set()) {
  const today = todayInDublin();
  const week = customerWeek(today);
  const { one, list } = readTogether(db);
  const dayStart = dublinToUtc(today, 0, 0).toISOString();
  const dayEnd = dublinToUtc(today, 23, 59).toISOString();
  const [customers, accounts, calls, followUps, deliverables, leads] = await Promise.all([
    list(`SELECT c.id, c.email, c.created_at AS joinedAt, ${CUSTOMER_NAME} AS name, s.weekly_goal AS weeklyGoal, s.permission_type AS type, s.permission_end AS endDate,
        json_extract(ap.profile_json, '$.visaType') AS visaType, json_extract(ap.profile_json, '$.visaExpiry') AS visaExpiry,
        ap.mode AS serviceMode, l.linkedin_url AS linkedinSaved, l.updated_at AS linkedinSavedAt, json_extract(ap.profile_json, '$.linkedin') AS linkedinGiven,
        x.candidate_id IS NOT NULL AS deleting
      FROM candidates c ${CUSTOMER_NAME_JOINS} LEFT JOIN candidate_search_preferences s ON s.candidate_id = c.id
      LEFT JOIN candidate_links l ON l.candidate_id = c.id LEFT JOIN service_deletion_requests x ON x.candidate_id = c.id
      ORDER BY c.id IN (SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= ?1) DESC,
        c.id IN (SELECT m.candidate_id FROM matches m WHERE ${matchWaitingSql('m')}) DESC,
        ap.candidate_id IS NOT NULL DESC, c.created_at DESC, c.id LIMIT ${FOUNDER_ACCOUNTS}`, today),
    one('SELECT COUNT(*) AS total FROM candidates'),
    list(`SELECT kind, name, email, starts_at AS startsAt FROM intro_calls WHERE status = 'booked' AND starts_at >= ? AND starts_at <= ? ORDER BY starts_at`, dayStart, dayEnd),
    // Due today or overdue, oldest first: the same rule as the "due" filter on Today.
    list(`SELECT c.email, m.role, m.company FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
      WHERE a.follow_up_on <= ? AND a.status IN ('submitted', 'interview') ORDER BY a.follow_up_on, a.id LIMIT 50`, today),
    list("SELECT c.email, x.service FROM service_deliverables x JOIN candidates c ON c.id = x.candidate_id WHERE x.status = 'in_progress' ORDER BY x.updated_at, c.email, x.service LIMIT 50"),
    // Without spam, as the leads board and the New leads tile count them.
    one(`SELECT COUNT(*) AS total FROM funnel_leads l WHERE l.status = 'new'
      AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam')`),
  ]);
  // One grouped query per kind of record, all in one database call. The console asks every minute, and a query per customer
  // read the same tables again for each of them (QA 23 Dec 2026, H13).
  const ids = JSON.stringify(customers.map((row) => row.id));
  const ASKED = 'IN (SELECT value FROM json_each(?1))';
  const [access, roles, emailed, updates, scores, open, sessions] = await Promise.all([
    liveAccessByCustomer(db, today),
    list(`SELECT m.candidate_id AS id, COUNT(a.id) AS appliedTotal, COUNT(CASE WHEN a.status = 'interview' THEN 1 END) AS interviews,
        COUNT(CASE WHEN a.status = 'offer' THEN 1 END) AS offers, MAX(a.updated_at) AS lastUpdate, COUNT(CASE WHEN ${SENT_DAY} >= ?2 THEN 1 END) AS appliedThisWeek,
        COUNT(CASE WHEN ${matchWaitingSql('m')} THEN 1 END) AS pendingReview, MAX(m.created_at) AS newestRole
      FROM matches m LEFT JOIN applications a ON a.match_id = m.id WHERE m.candidate_id ${ASKED} GROUP BY m.candidate_id`, ids, week.startDay),
    list(`SELECT candidate_id AS id, COUNT(*) AS total FROM delegated_work WHERE candidate_id ${ASKED} AND state = 'emailed' AND delivery_day >= ?2 GROUP BY candidate_id`, ids, week.startDay),
    list(`SELECT candidate_id AS id, MAX(received_at) AS lastUpdate FROM application_updates WHERE candidate_id ${ASKED} GROUP BY candidate_id`, ids),
    list(`SELECT id, ROUND(AVG(CASE WHEN kind = 'ats-hound' THEN score END)) AS atsAverage, ROUND(AVG(CASE WHEN kind = 'requirements' THEN score END)) AS matchAverage
      FROM (SELECT v.candidate_id AS id, v.ats_score AS score, ${cvAtsKind('v')} AS kind FROM application_cv_versions v WHERE v.candidate_id ${ASKED}) GROUP BY id`, ids),
    list(`SELECT candidate_id AS id, COUNT(*) AS total FROM service_deliverables WHERE candidate_id ${ASKED} AND status = 'in_progress' GROUP BY candidate_id`, ids),
    list(`SELECT candidate_id AS id, MIN(starts_at) AS startsAt FROM intro_calls WHERE candidate_id ${ASKED} AND status = 'booked' AND starts_at >= ?2 GROUP BY candidate_id`, ids, now()),
  ]);
  const by = (rows) => { const map = new Map(rows.map((row) => [row.id, row])); return (id) => map.get(id) || {}; };
  const [roleOf, emailedOf, updateOf, scoreOf, openOf, sessionOf] = [roles, emailed, updates, scores, open, sessions].map(by);
  const autopilot = await autopilotStatesFor(db, customers.map((row) => ({ id: row.id, services: access.get(row.id) || [] })));
  const active = activeSince(today);
  const rows = customers.map(({ id, email, joinedAt, name, weeklyGoal, serviceMode, linkedinSaved, linkedinSavedAt, linkedinGiven, deleting, ...given }) => {
    const [role, score] = [roleOf(id), scoreOf(id)];
    const permission = permissionAnswer(given);
    const row = { id, email, joinedAt, name, weeklyGoal, permissionType: permission.type, permissionEnd: permission.end, serviceMode,
      appliedTotal: role.appliedTotal || 0, interviews: role.interviews || 0, offers: role.offers || 0,
      lastUpdate: [role.lastUpdate, updateOf(id).lastUpdate].filter(Boolean).sort().at(-1) || null,
      // Nobody decides roles for an account that is being deleted.
      pendingReview: deleting ? 0 : role.pendingReview || 0,
      appliedThisWeek: (role.appliedThisWeek || 0) + (emailedOf(id).total || 0),
      atsAverage: score.atsAverage ?? null, matchAverage: score.matchAverage ?? null,
      deliverablesOpen: openOf(id).total || 0, nextSession: sessionOf(id).startsAt || null, active: (role.newestRole || '') >= active,
      linkedin: linkedinSavedAt ? linkedinSaved || null : linkedinOrNull(linkedinGiven), services: access.get(id) || [] };
    const daysLeft = permissionDaysLeft(row.permissionEnd, today);
    const behind = [];
    if (row.weeklyGoal && row.appliedThisWeek < row.weeklyGoal) behind.push('Below weekly goal (' + row.appliedThisWeek + ' of ' + row.weeklyGoal + ')');
    if (row.pendingReview) behind.push(row.pendingReview + ' job' + (row.pendingReview === 1 ? '' : 's') + ' waiting for our team to decide');
    if (daysLeft !== null && daysLeft <= 60) behind.push((daysLeft < 0 ? 'Permission end date has passed' : daysLeft === 0 ? 'Permission ends today'
      : 'Permission ends in ' + daysLeft + ' day' + (daysLeft === 1 ? '' : 's')) + ' (self-declared)');
    const isTeam = team.has(row.email);
    return { ...row, daysLeft, behind, team: isTeam, onPlan: !isTeam && row.services.length > 0, autopilotState: autopilot.get(row.id) };
  });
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
  return json({ today, weekStart: week.startDay, customers: rows, totalAccounts: accounts.total, onPlan: onPlan.length, behind: onPlan.filter((row) => row.behind.length).length, actions });
}

// The rows of the pipeline on Today. pick chooses the applications by id first, so the names, CVs and phone numbers are
// looked up only for the ones shown. The addresses in funnel_leads are saved in small letters (cleanEmail), so the lead
// is found through its index: lower() around the column read every lead for every application (QA 23 Dec 2026, H4).
async function pipelineRows(read, pick, ...params) {
  const rows = await read(`SELECT a.id, a.status, a.submitted_on AS submittedOn, a.follow_up_on AS followUpOn, a.updated_at AS updatedAt,
      a.notes, a.cv_version_id AS cvVersionId, v.filename AS cvFilename, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind,
      v.ats_missing_json AS atsMissing, a.cover_letter AS coverLetter, a.evidence_url AS evidenceUrl, m.url,
      m.company, m.role, c.id AS candidateId, c.email, ${CUSTOMER_NAME} AS name,
      (SELECT l.phone FROM funnel_leads l WHERE l.email = lower(c.email) AND l.phone IS NOT NULL AND l.phone <> ''
        ORDER BY l.created_at DESC LIMIT 1) AS phone
    FROM (${pick}) chosen JOIN applications a ON a.id = chosen.id JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
      ${CUSTOMER_NAME_JOINS} LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id
    ORDER BY a.updated_at DESC, a.id`, ...params);
  return rows.map(({ atsMissing, ...row }) => ({ ...row, atsMissing: jsonOr(atsMissing, []) }));
}

// GET /api/staff/overview?customer=<id>: one customer's applications, newest first, for the pipeline's customer filter.
// The full overview holds 200 applications of everybody, so an older customer could have none there (QA 23 Dec 2026, H7).
async function founderCustomerPipeline(db, candidateId) {
  if (!await candidateExists(db, candidateId)) fail(404, 'This customer was not found.');
  const { one, list } = readTogether(db);
  const [pipeline, counted] = await Promise.all([
    pipelineRows(list, `SELECT a.id FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?
      ORDER BY a.updated_at DESC, a.id LIMIT 500`, candidateId),
    one('SELECT COUNT(*) AS total FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?', candidateId),
  ]);
  return json({ pipeline, pipelineTotal: counted.total });
}

// Founder command centre: totals, the application pipeline across customers, this week's bookings and the weekly mail run.
// Read-only and reached only through the primary-owner check in worker.mjs.
async function founderOverview(db) {
  const today = todayInDublin();
  const day = Date.parse(today + 'T00:00:00Z');
  // Each window starts at Irish midnight, as the Operations date filters do (in Irish summer time, 23:00 UTC the day before).
  const sinceDay = (days) => new Date(day - days * 86400000).toISOString().slice(0, 10);
  const since = (days) => dublinToUtc(sinceDay(days), 0, 0).toISOString();
  // The bookings card draws today and the six days after it: the list ends at Irish midnight after the last one (QA 23 Dec 2026, A13).
  const weekEnd = since(-7);
  // "This week" is customerWeek, from Monday 00:00 Irish time, as the Customers tab counts it (founderProgress).
  const week = customerWeek(today);
  const [applied, outcomes, customers, leads, calls, pipeline, bookings, weekly] = await Promise.all([
    // replies: of the applications sent in the last 30 days, the ones that got a reply, so the rate next to it never passes 100%. A
    // reply that comes now to an older application is not in it (QA 23 Dec 2026). It is the customer's own rule (progressFirstReach):
    // a message in the engine's mailbox or one that Apply Desk read or the team recorded, but never a receipt; an interview or an
    // offer counts too; and one application counts once.
    stmt(db, `SELECT COUNT(CASE WHEN day >= ?1 THEN 1 END) AS today, COUNT(CASE WHEN day >= ?2 THEN 1 END) AS week, COUNT(CASE WHEN day >= ?3 THEN 1 END) AS month,
        COUNT(CASE WHEN day >= ?3 AND (outcome OR EXISTS (SELECT 1 FROM application_updates u WHERE u.application_id = application AND u.category <> 'received')
          OR EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id = role AND e.category NOT IN ('receipt', 'review'))) THEN 1 END) AS replies
      FROM (SELECT a.id AS application, a.match_id AS role, ${SENT_DAY} AS day, COALESCE(a.first_interview_at, a.first_offer_at) IS NOT NULL AS outcome FROM applications a
        UNION ALL SELECT NULL, id, delivery_day, 0 FROM delegated_work WHERE state = 'emailed')`,
    today, week.startDay, sinceDay(29)).first(),
    stmt(db, `SELECT COUNT(*) AS total, SUM(CASE WHEN first_interview_at >= ?1 THEN 1 ELSE 0 END) AS interviews,
        SUM(CASE WHEN first_offer_at >= ?1 THEN 1 ELSE 0 END) AS offers FROM applications`, since(29)).first(),
    stmt(db, 'SELECT COUNT(DISTINCT candidate_id) AS total FROM matches WHERE created_at >= ?', activeSince(today)).first(),
    // New leads leave out spam, as the leads board does (staffLeads in funnel.mjs).
    stmt(db, `SELECT COUNT(*) AS total FROM funnel_leads l WHERE l.created_at >= ?
      AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam')`, since(6)).first(),
    stmt(db, "SELECT COUNT(*) AS total FROM intro_calls WHERE status = 'booked' AND starts_at >= ? AND starts_at < ?",
      dublinToUtc(today, 0, 0).toISOString(), dublinToUtc(today, 23, 59).toISOString()).first(),
    // 200 applications: every follow-up that is due, the newest interviews and offers, then the newest of the rest. By last
    // change alone, the ones that needed work were the first to drop out (QA 23 Dec 2026, A3, B7 and H7).
    pipelineRows((query, ...params) => all(stmt(db, query, ...params)), `SELECT a.id FROM applications a
      ORDER BY COALESCE(a.follow_up_on <= ? AND a.status IN ('submitted', 'interview'), 0) DESC,
        a.id IN (SELECT id FROM applications WHERE status IN ('interview', 'offer') ORDER BY updated_at DESC, id LIMIT 100) DESC,
        a.updated_at DESC, a.id LIMIT 200`, today),
    all(stmt(db, `SELECT c.id, c.kind, c.name, c.email, c.starts_at AS startsAt, c.status, c.duration_min AS durationMin, c.created_at AS createdAt,
        l.score AS leadScore, l.target_role AS leadRole, l.phone, e.message
        FROM intro_calls c LEFT JOIN funnel_leads l ON l.id = ${FORM_BOOKING_FIT_CHECK} LEFT JOIN public_enquiries e ON e.id = c.enquiry_id
        WHERE c.starts_at >= ? AND c.starts_at < ? ORDER BY c.starts_at LIMIT 100`, dublinToUtc(today, 0, 0).toISOString(), weekEnd)),
    stmt(db, "SELECT MAX(sent_at) AS lastSent, SUM(CASE WHEN sent_at IS NULL THEN 1 ELSE 0 END) AS pending FROM service_mail WHERE kind LIKE 'week%'").first(),
  ]);
  const [month, replies] = [applied?.month || 0, applied?.replies || 0];
  return json({
    today,
    weekStart: week.startDay,
    totals: {
      activeCustomers: customers?.total || 0,
      applicationsToday: applied?.today || 0,
      applicationsWeek: applied?.week || 0,
      applicationsMonth: month,
      replies,
      replyRate: month ? Math.round((replies / month) * 100) : null,
      interviews: outcomes?.interviews || 0,
      offers: outcomes?.offers || 0,
      newLeads: leads?.total || 0,
      callsToday: calls?.total || 0,
    },
    pipeline,
    // Every application there is, so the page can say when the list above is only part of them.
    pipelineTotal: outcomes?.total || 0,
    bookings: bookings.map(({ message, ...booking }) => ({ ...booking, note: bookingNote(message) })),
    weekly: { lastSent: weekly?.lastSent || null, pending: weekly?.pending || 0 },
  });
}

// ?week=YYYY-MM-DD on the report page: the week holding that date (the weekly email links to the week it reports).
function reportWeekParam(url) {
  const day = url.searchParams.get('week');
  if (!day) return customerWeek(todayInDublin());
  const date = new Date(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) fail(422, 'Choose a valid week.');
  return customerWeek(day);
}

async function customerServicesRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/progress' && method === 'GET') return json(await progressFor(env.DB, user.id));
  if (pathname === '/api/deliverables' && method === 'GET') return json({ deliverables: await listDeliverables(env.DB, user.id) });
  if (pathname === '/api/sessions/slots' && method === 'GET') return introCallSlots(request, env);
  if (pathname === '/api/sessions' && method === 'GET') return json({ sessions: await customerSessions(env.DB, user.id) });
  if (pathname === '/api/sessions' && method === 'POST') return bookSession(request, env, user);
  if (pathname === '/api/report/weekly' && method === 'GET') {
    const profile = await getProfile(env.DB, user.id);
    return weeklyReportPage(await weeklySummary(env.DB, user.id, todayInDublin(), reportWeekParam(url)), profile?.name || user.email);
  }
  return null;
}

async function staffServicesRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/progress' && method === 'GET') return founderProgress(env.DB, new Set((await crmTeam(env)).map((person) => person.email)));
  if (pathname === '/api/staff/overview' && method === 'GET') {
    const customer = url.searchParams.get('customer');
    return customer ? founderCustomerPipeline(env.DB, customer) : founderOverview(env.DB);
  }
  const match = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(progress|deliverables|weekly)$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
  if (match[2] === 'progress' && method === 'GET') return json(await progressFor(env.DB, id, { staff: true }));
  if (match[2] === 'deliverables' && method === 'PUT') return saveDeliverable(request, env.DB, user, id);
  if (match[2] === 'weekly' && method === 'GET') {
    const profile = await getProfile(env.DB, id);
    const account = await stmt(env.DB, 'SELECT email FROM candidates WHERE id = ?', id).first();
    return weeklyReportPage(await weeklySummary(env.DB, id, todayInDublin(), reportWeekParam(url)), profile?.name || account.email);
  }
  return null;
}
