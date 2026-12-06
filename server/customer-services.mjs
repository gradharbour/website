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
  const rows = await all(stmt(db, `SELECT service, status, note, file_url AS fileUrl, updated_at AS updatedAt
    FROM service_deliverables WHERE candidate_id = ?`, candidateId));
  const saved = new Map(rows.map((row) => [row.service, row]));
  return [...DELIVERABLES].map(([service, label]) => ({ service, label, status: 'not_started', note: '', fileUrl: null, updatedAt: null, ...saved.get(service) }));
}

async function saveDeliverable(request, db, user, candidateId) {
  const input = await readJson(request, 4096);
  const service = field(input.service, 'Service', 20, true);
  const status = field(input.status, 'Status', 20, true);
  if (!DELIVERABLES.has(service) || !DELIVERABLE_STATES.has(status)) fail(422, 'Choose a listed service and status.');
  const note = field(input.note, 'Note', 1000);
  const fileUrl = httpsUrl(input.fileUrl, 'File link') || null;
  if (!await candidateExists(db, candidateId)) fail(404, 'This customer was not found.');
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO service_deliverables (candidate_id, service, status, note, file_url, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(candidate_id, service) DO UPDATE SET status = excluded.status,
      note = excluded.note, file_url = excluded.file_url, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    candidateId, service, status, note, fileUrl, user.email, at),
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

// Progress timeline per shortlisted job, using the existing matches, decisions, delegated work, status events and tracked replies.
const PROGRESS_ORDER = ['shortlisted', 'approved', 'declined', 'submitted', 'reply', 'interview', 'offer', 'rejected', 'withdrawn'];

async function customerProgress(db, candidateId) {
  const rows = await all(stmt(db, `SELECT m.id, m.company, m.role, m.location, m.created_at AS shortlistedAt, m.decision, m.decided_at AS decidedAt,
      a.id AS applicationId, a.status, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS submittedOn, a.updated_at AS updatedAt,
      a.first_interview_at AS interviewAt, a.first_offer_at AS offerAt, d.state AS workState, d.delivery_day AS deliveryDay,
      v.ats_score AS atsScore, v.ats_missing_json AS atsMissing
    FROM matches m LEFT JOIN applications a ON a.match_id = m.id
    LEFT JOIN delegated_work d ON d.id = m.id AND d.candidate_id = m.candidate_id
    LEFT JOIN application_cv_versions v ON v.id = COALESCE(a.cv_version_id, m.review_cv_id, d.cv_id)
    WHERE m.candidate_id = ? ORDER BY m.created_at DESC, m.id LIMIT 100`, candidateId));
  const ids = rows.map((row) => row.id);
  const events = ids.length ? await all(stmt(db, `SELECT e.application_id AS id, e.status, e.occurred_at AS date FROM application_status_events e
    JOIN applications a ON a.id = e.application_id JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ? ORDER BY e.id`, candidateId)) : [];
  const replies = ids.length ? await all(stmt(db, `SELECT e.work_id AS id, e.category, e.received_at AS date FROM job_mail_events e
    JOIN delegated_work d ON d.id = e.work_id WHERE d.candidate_id = ? AND e.category NOT IN ('receipt', 'review') ORDER BY e.received_at`, candidateId)) : [];
  return rows.map((row) => {
    const timeline = [{ stage: 'shortlisted', date: row.shortlistedAt }];
    if (row.decision !== 'pending') timeline.push({ stage: row.decision === 'approved' ? 'approved' : 'declined', date: row.decidedAt });
    if (row.applicationId) timeline.push({ stage: 'submitted', date: row.submittedOn });
    else if (row.workState === 'emailed') timeline.push({ stage: 'submitted', date: row.deliveryDay, note: 'Application email sent, awaiting employer confirmation' });
    for (const reply of replies.filter((item) => item.id === row.id)) {
      timeline.push({ stage: reply.category === 'interview' ? 'interview' : 'reply', date: reply.date, note: reply.category.replaceAll('-', ' ') });
    }
    for (const event of events.filter((item) => item.id === row.applicationId && item.status !== 'submitted')) timeline.push({ stage: event.status, date: event.date });
    if (row.applicationId && row.status !== 'submitted' && !timeline.some((item) => item.stage === row.status)) {
      timeline.push({ stage: row.status, date: row.status === 'interview' ? row.interviewAt || row.updatedAt : row.status === 'offer' ? row.offerAt || row.updatedAt : row.updatedAt });
    }
    const stage = timeline.reduce((best, item) => PROGRESS_ORDER.indexOf(item.stage) > PROGRESS_ORDER.indexOf(best) ? item.stage : best, 'shortlisted');
    let missing = [];
    try { missing = row.atsMissing ? JSON.parse(row.atsMissing) : []; } catch { missing = []; }
    return { id: row.id, company: row.company, role: row.role, location: row.location, stage, atsScore: row.atsScore, atsMissing: missing, timeline };
  });
}

async function customerSessions(db, candidateId) {
  return all(stmt(db, `SELECT id, starts_at AS startsAt, duration_min AS durationMin, status FROM intro_calls
    WHERE candidate_id = ? AND kind = 'session' ORDER BY starts_at DESC LIMIT 20`, candidateId));
}

async function customerPermission(db, candidateId) {
  const saved = await stmt(db, `SELECT permission_type AS type, permission_end AS endDate FROM candidate_search_preferences WHERE candidate_id = ?`, candidateId).first();
  return { type: saved?.type || '', end: saved?.endDate || null, daysLeft: permissionDaysLeft(saved?.endDate, todayInDublin()) };
}

async function progressFor(db, candidateId) {
  const [applications, deliverables, sessions, permission] = await Promise.all([
    customerProgress(db, candidateId), listDeliverables(db, candidateId), customerSessions(db, candidateId), customerPermission(db, candidateId)]);
  return { permission, applications, deliverables, sessions };
}

// 1-on-1 sessions use the intro-call slot engine and the same one-booking-per-slot index.
async function bookSession(request, env, user) {
  const data = await readJson(request, 2048);
  const startsAt = field(data.startsAt, 'Session time', 30, true);
  const note = field(data.note, 'Note', 500);
  const config = await crmBookingConfig(env);
  if (!isBookableIntroCall(startsAt, new Date(), config)) fail(422, 'Pick one of the offered times (' + introCallHours(config) + ').');
  const at = now();
  if (await stmt(env.DB, "SELECT 1 FROM intro_calls WHERE candidate_id = ? AND kind = 'session' AND status = 'booked' AND starts_at > ?", user.id, at).first()) {
    fail(409, 'You already have a session booked. Reply to your confirmation email to move it.');
  }
  const start = Date.parse(startsAt);
  if (introCallOverlaps(await crmBusy(env, config, start, start + config.minutes * 60000), start, start + config.minutes * 60000)) {
    fail(409, 'That time has just been taken. Please pick another time.');
  }
  const profile = await getProfile(env.DB, user.id);
  const name = profile?.name || user.name || user.email;
  const callId = crypto.randomUUID();
  const enquiryId = crypto.randomUUID();
  const writes = [
    ensureCandidate(env.DB, user),
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name) VALUES (?, ?, ?, ?, ?)`, enquiryId, user.email,
      ['Customer 1-on-1 session booked: ' + introCallLabel(startsAt) + ', ' + config.minutes + ' minutes', 'Customer: ' + user.email, note ? 'Note: ' + note : ''].filter(Boolean).join('\n'), at, name),
    stmt(env.DB, `INSERT INTO intro_calls (id, enquiry_id, name, email, starts_at, duration_min, created_at, kind, candidate_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'session', ?)`, callId, enquiryId, name, user.email, startsAt, config.minutes, at, user.id),
  ];
  if (bookingMailAddress(env) && !crmBridgeOn(env)) writes.push(queueIntroCallEmail(env.DB, enquiryId, at, 'follow-up'));
  const alert = await crmAlertJob(env, 'session', enquiryId, at, 'clean');
  if (alert) writes.push(alert);
  writes.push(...await crmBookingJobs(env, callId, startsAt, at));
  try {
    await batch(env.DB, writes);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) fail(409, 'That time has just been taken. Please pick another time.');
    throw error;
  }
  return json({ booked: true, id: callId, startsAt, durationMin: config.minutes }, 201);
}

// Weekly summary: Monday 00:00 to Monday 00:00 UTC, matching the existing weekly report window.
async function weeklySummary(db, candidateId, today = todayInDublin()) {
  const day = new Date(today + 'T00:00:00Z');
  const start = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000).toISOString();
  const end = new Date(Date.parse(start) + 7 * 86400000).toISOString();
  const [counts, ats, pending, permission, deliverables, sessions] = await Promise.all([
    stmt(db, `SELECT
        (SELECT COUNT(*) FROM matches WHERE candidate_id = ?1 AND created_at >= ?2 AND created_at < ?3) AS shortlisted,
        (SELECT COUNT(*) FROM matches WHERE candidate_id = ?1 AND decision = 'approved' AND decided_at >= ?2 AND decided_at < ?3) AS approved,
        (SELECT COUNT(*) FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?1 AND a.created_at >= ?2 AND a.created_at < ?3)
          + (SELECT COUNT(*) FROM delegated_work WHERE candidate_id = ?1 AND state = 'emailed' AND delivery_day >= substr(?2, 1, 10) AND delivery_day < substr(?3, 1, 10)) AS submitted,
        (SELECT COUNT(*) FROM job_mail_events e JOIN delegated_work d ON d.id = e.work_id WHERE d.candidate_id = ?1 AND e.category NOT IN ('receipt', 'review') AND e.received_at >= ?2 AND e.received_at < ?3) AS replies,
        (SELECT COUNT(*) FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?1 AND a.first_interview_at >= ?2 AND a.first_interview_at < ?3) AS interviews,
        (SELECT COUNT(*) FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?1 AND a.first_offer_at >= ?2 AND a.first_offer_at < ?3) AS offers`,
    candidateId, start, end).first(),
    stmt(db, 'SELECT ROUND(AVG(ats_score)) AS average, COUNT(ats_score) AS total FROM application_cv_versions WHERE candidate_id = ? AND created_at >= ? AND created_at < ?', candidateId, start, end).first(),
    stmt(db, "SELECT COUNT(*) AS total FROM matches WHERE candidate_id = ? AND decision = 'pending'", candidateId).first(),
    customerPermission(db, candidateId),
    listDeliverables(db, candidateId),
    customerSessions(db, candidateId),
  ]);
  const nextSteps = [];
  if (pending.total) nextSteps.push('Review ' + pending.total + ' suggested job' + (pending.total === 1 ? '' : 's') + ' in your dashboard.');
  for (const item of deliverables.filter((entry) => entry.status === 'in_progress')) nextSteps.push('We are working on your ' + item.label + '.');
  const upcoming = sessions.find((item) => item.status === 'booked' && item.startsAt > now());
  if (upcoming) nextSteps.push('Your next session is ' + introCallLabel(upcoming.startsAt) + '.');
  else nextSteps.push('Book a 1-on-1 session from your dashboard if you would like to talk it through.');
  if (permission.daysLeft !== null && permission.daysLeft >= 0 && permission.daysLeft <= 90) {
    nextSteps.push('You told us your permission ends in ' + permission.daysLeft + ' days. Check your own position with the official source.');
  }
  return { weekStart: start.slice(0, 10), weekEnd: end.slice(0, 10), ...counts, atsAverage: ats.total ? ats.average : null, nextSteps };
}

function weeklyReportPage(summary, name) {
  const escape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const rows = [['Jobs shortlisted', summary.shortlisted], ['Jobs you approved', summary.approved], ['Applications submitted', summary.submitted],
    ['Employer replies', summary.replies], ['Interviews', summary.interviews], ['Offers', summary.offers],
    ['Average CV keyword match', summary.atsAverage === null ? 'No new tailored CVs' : summary.atsAverage + '%']];
  return new Response(`<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_FADE}
<meta name="robots" content="noindex"><title>Weekly summary | GradHarbour</title><script src="/theme.js"></script><link rel="stylesheet" href="/hirebridge.css"></head>
<body><main class="section shell"><h1>Your weekly summary</h1><p>${escape(name)} · ${escape(summary.weekStart)} to ${escape(summary.weekEnd)} (UTC)</p>
<table><tbody>${rows.map(([label, value]) => `<tr><th scope="row">${escape(label)}</th><td>${escape(value)}</td></tr>`).join('')}</tbody></table>
<h2>Next steps</h2><ul>${summary.nextSteps.map((step) => `<li>${escape(step)}</li>`).join('')}</ul>
<p>The keyword match counts how many of the employer's listed requirements appear in the tailored CV. It is a guide, not a prediction. We cannot promise interviews or offers.</p>
<p><a href="/dashboard">Back to my dashboard</a></p></main></body></html>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}

// Founder view across customers: who is behind and what needs doing today.
async function founderProgress(db) {
  const today = todayInDublin();
  const weekStart = new Date(Date.parse(today + 'T00:00:00Z') - ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) * 86400000).toISOString();
  const customers = await all(stmt(db, `SELECT c.id, c.email, p.name, s.weekly_goal AS weeklyGoal, s.permission_type AS permissionType, s.permission_end AS permissionEnd,
      (SELECT COUNT(*) FROM matches m WHERE m.candidate_id = c.id AND m.decision = 'pending') AS pendingReview,
      (SELECT COUNT(*) FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = c.id AND a.created_at >= ?1)
        + (SELECT COUNT(*) FROM delegated_work d WHERE d.candidate_id = c.id AND d.state = 'emailed' AND d.delivery_day >= substr(?1, 1, 10)) AS appliedThisWeek,
      (SELECT ROUND(AVG(v.ats_score)) FROM application_cv_versions v WHERE v.candidate_id = c.id) AS atsAverage,
      (SELECT COUNT(*) FROM service_deliverables x WHERE x.candidate_id = c.id AND x.status = 'in_progress') AS deliverablesOpen,
      (SELECT MIN(starts_at) FROM intro_calls i WHERE i.candidate_id = c.id AND i.status = 'booked' AND i.starts_at >= ?2) AS nextSession
    FROM candidates c LEFT JOIN candidate_profiles p ON p.candidate_id = c.id LEFT JOIN candidate_search_preferences s ON s.candidate_id = c.id
    ORDER BY c.created_at DESC LIMIT 200`, weekStart, now()));
  const rows = customers.map((row) => {
    const daysLeft = permissionDaysLeft(row.permissionEnd, today);
    const behind = [];
    if (row.weeklyGoal && row.appliedThisWeek < row.weeklyGoal) behind.push('Below weekly goal (' + row.appliedThisWeek + ' of ' + row.weeklyGoal + ')');
    if (row.pendingReview) behind.push(row.pendingReview + ' job' + (row.pendingReview === 1 ? '' : 's') + ' waiting for the customer');
    if (daysLeft !== null && daysLeft <= 60) behind.push('Permission ends in ' + daysLeft + ' days (self-declared)');
    return { ...row, daysLeft, behind };
  });
  const dayStart = dublinToUtc(today, 0, 0).toISOString();
  const dayEnd = dublinToUtc(today, 23, 59).toISOString();
  const [calls, followUps, deliverables, leads] = await Promise.all([
    all(stmt(db, `SELECT kind, name, email, starts_at AS startsAt FROM intro_calls WHERE status = 'booked' AND starts_at >= ? AND starts_at <= ? ORDER BY starts_at`, dayStart, dayEnd)),
    all(stmt(db, `SELECT c.email, m.role, m.company FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
      WHERE a.follow_up_on = ? AND a.status IN ('submitted', 'interview', 'offer') LIMIT 50`, today)),
    all(stmt(db, `SELECT c.email, x.service FROM service_deliverables x JOIN candidates c ON c.id = x.candidate_id WHERE x.status = 'in_progress' LIMIT 50`)),
    stmt(db, "SELECT COUNT(*) AS total FROM funnel_leads WHERE status = 'new'").first(),
  ]);
  const actions = [
    ...calls.map((call) => (call.kind === 'session' ? 'Session' : 'Intro call') + ' with ' + call.name + ' at ' + introCallLabel(call.startsAt)),
    ...followUps.map((item) => 'Follow up ' + item.role + ' at ' + item.company + ' for ' + item.email),
    ...deliverables.map((item) => 'Finish ' + DELIVERABLES.get(item.service) + ' for ' + item.email),
    ...(leads.total ? ['Contact ' + leads.total + ' new fit check lead' + (leads.total === 1 ? '' : 's')] : []),
  ];
  return json({ today, customers: rows, behind: rows.filter((row) => row.behind.length).length, actions });
}

// Founder command centre: totals, the application pipeline across customers, this week's bookings and the weekly mail run.
// Read-only and reached only through the primary-owner check in worker.mjs.
async function founderOverview(db) {
  const today = todayInDublin();
  const day = Date.parse(today + 'T00:00:00Z');
  // Each window starts at Irish midnight, as the Operations date filters do (in Irish summer time, 23:00 UTC the day before).
  const sinceDay = (days) => new Date(day - days * 86400000).toISOString().slice(0, 10);
  const since = (days) => dublinToUtc(sinceDay(days), 0, 0).toISOString();
  const weekEnd = new Date(day + 8 * 86400000).toISOString();
  const [applied, outcomes, replies, customers, leads, calls, pipeline, bookings, weekly] = await Promise.all([
    stmt(db, `SELECT
        (SELECT COUNT(*) FROM applications WHERE created_at >= ?1) + (SELECT COUNT(*) FROM delegated_work WHERE state = 'emailed' AND delivery_day >= ?4) AS today,
        (SELECT COUNT(*) FROM applications WHERE created_at >= ?2) + (SELECT COUNT(*) FROM delegated_work WHERE state = 'emailed' AND delivery_day >= ?5) AS week,
        (SELECT COUNT(*) FROM applications WHERE created_at >= ?3) + (SELECT COUNT(*) FROM delegated_work WHERE state = 'emailed' AND delivery_day >= ?6) AS month`,
      since(0), since(6), since(29), sinceDay(0), sinceDay(6), sinceDay(29)).first(),
    stmt(db, `SELECT SUM(CASE WHEN first_interview_at >= ?1 THEN 1 ELSE 0 END) AS interviews,
        SUM(CASE WHEN first_offer_at >= ?1 THEN 1 ELSE 0 END) AS offers FROM applications`, since(29)).first(),
    stmt(db, "SELECT COUNT(DISTINCT work_id) AS total FROM job_mail_events WHERE category = 'recruiter-reply' AND received_at >= ?", since(29)).first(),
    stmt(db, 'SELECT COUNT(DISTINCT candidate_id) AS total FROM matches WHERE created_at >= ?', since(29)).first(),
    // New leads leave out spam, as the leads board does (staffLeads in funnel.mjs).
    stmt(db, `SELECT COUNT(*) AS total FROM funnel_leads l WHERE l.created_at >= ?
      AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam')`, since(6)).first(),
    stmt(db, "SELECT COUNT(*) AS total FROM intro_calls WHERE status = 'booked' AND starts_at >= ? AND starts_at < ?",
      dublinToUtc(today, 0, 0).toISOString(), dublinToUtc(today, 23, 59).toISOString()).first(),
    all(stmt(db, `SELECT a.id, a.status, a.submitted_on AS submittedOn, a.follow_up_on AS followUpOn, a.updated_at AS updatedAt,
        a.notes, a.cv_version_id AS cvVersionId, m.company, m.role, c.id AS candidateId, c.email, p.name,
        (SELECT l.phone FROM funnel_leads l WHERE lower(l.email) = lower(c.email) AND l.phone IS NOT NULL AND l.phone <> ''
          ORDER BY l.created_at DESC LIMIT 1) AS phone
        FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
        LEFT JOIN candidate_profiles p ON p.candidate_id = c.id ORDER BY a.updated_at DESC LIMIT 200`)),
    all(stmt(db, `SELECT c.id, c.kind, c.name, c.email, c.starts_at AS startsAt, c.status, c.duration_min AS durationMin, c.created_at AS createdAt,
        l.score AS leadScore, l.target_role AS leadRole, l.phone, e.message
        FROM intro_calls c LEFT JOIN funnel_leads l ON l.id = ${FORM_BOOKING_FIT_CHECK} LEFT JOIN public_enquiries e ON e.id = c.enquiry_id
        WHERE c.starts_at >= ? AND c.starts_at < ? ORDER BY c.starts_at LIMIT 100`, dublinToUtc(today, 0, 0).toISOString(), weekEnd)),
    stmt(db, "SELECT MAX(sent_at) AS lastSent, SUM(CASE WHEN sent_at IS NULL THEN 1 ELSE 0 END) AS pending FROM service_mail WHERE kind LIKE 'week%'").first(),
  ]);
  const month = applied?.month || 0;
  return json({
    today,
    totals: {
      activeCustomers: customers?.total || 0,
      applicationsToday: applied?.today || 0,
      applicationsWeek: applied?.week || 0,
      applicationsMonth: month,
      replies: replies?.total || 0,
      replyRate: month ? Math.round(((replies?.total || 0) / month) * 100) : null,
      interviews: outcomes?.interviews || 0,
      offers: outcomes?.offers || 0,
      newLeads: leads?.total || 0,
      callsToday: calls?.total || 0,
    },
    pipeline,
    bookings: bookings.map(({ message, ...booking }) => ({ ...booking, note: bookingNote(message) })),
    weekly: { lastSent: weekly?.lastSent || null, pending: weekly?.pending || 0 },
  });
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
    return weeklyReportPage(await weeklySummary(env.DB, user.id), profile?.name || user.email);
  }
  return null;
}

async function staffServicesRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/progress' && method === 'GET') return founderProgress(env.DB);
  if (pathname === '/api/staff/overview' && method === 'GET') return founderOverview(env.DB);
  const match = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(progress|deliverables|weekly)$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
  if (match[2] === 'progress' && method === 'GET') return json(await progressFor(env.DB, id));
  if (match[2] === 'deliverables' && method === 'PUT') return saveDeliverable(request, env.DB, user, id);
  if (match[2] === 'weekly' && method === 'GET') {
    const profile = await getProfile(env.DB, id);
    const account = await stmt(env.DB, 'SELECT email FROM candidates WHERE id = ?', id).first();
    return weeklyReportPage(await weeklySummary(env.DB, id), profile?.name || account.email);
  }
  return null;
}
