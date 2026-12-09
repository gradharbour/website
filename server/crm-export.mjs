// Exports for the Operations CRM (docs/CRM.md). The server returns plain sheets as JSON: one sheet per form type, fixed
// labelled columns, one row per submission, dates as ISO text. Applications (with the CV each one used and its score)
// and service deliverables (with LinkedIn scores) have a sheet each. Operations turns them into an Excel file or a CSV in the
// browser (dist/staff-export.js), and the Gmail bridge can keep a Google Sheet up to date with the same sheets.
// Exports are for the owner only and each one is recorded in the activity log.

const CRM_LEAD_STATUS = new Map([['new', 'New'], ['contacted', 'Contacted'], ['call_booked', 'Call booked'], ['converted', 'Customer'], ['closed', 'Closed']]);
const CRM_ENQUIRY_STATUS = new Map([['new', 'New'], ['replied', 'Replied'], ['closed', 'Closed']]);
const CRM_SPAM_LABELS = new Map([['clean', 'Clean'], ['suspect', 'Possible spam'], ['spam', 'Spam']]);
const CRM_TASK_STATUS = new Map([['todo', 'To do'], ['doing', 'In progress'], ['waiting', 'Waiting'], ['done', 'Done']]);
const CRM_TASK_PRIORITY = new Map([['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']]);
const CRM_APPLICATION_STATUS = new Map([['submitted', 'Submitted'], ['interview', 'Interview'], ['offer', 'Offer'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrawn']]);
const CRM_ATS_KIND = new Map([['ats-hound', 'ATS Hound (out of 100)'], ['requirements', 'Requirements found (%)']]);
const CRM_DELIVERABLE_STATUS = new Map([['not_started', 'Not started'], ['in_progress', 'In progress'], ['delivered', 'Delivered']]);

const crmColumns = (spec) => spec.map(([label, type = 'text']) => ({ label, type }));
const crmCell = (value) => value == null ? '' : value;
const crmSource = (row) => row.source ? crmChannelLabel(row.source) : 'Not recorded';

async function crmExportSheets(db, { start = null, end = null, includeSpam = false } = {}) {
  const range = [start, start, end, end];
  const spam = includeSpam ? 1 : 0;
  const [messages, leads, calls, tasks, applications, deliverables] = await Promise.all([
    all(stmt(db, `SELECT ${CRM_ENQUIRY_FIELDS}, ${CRM_FORM_KIND} AS form FROM public_enquiries e
      WHERE (? IS NULL OR e.created_at >= ?) AND (? IS NULL OR e.created_at < ?) AND (? = 1 OR e.spam_status <> 'spam')
      AND ${CRM_FORM_KIND} IN ('message', 'session-request') ORDER BY e.created_at, e.id`, ...range, spam)),
    all(stmt(db, `SELECT l.id, l.enquiry_id AS enquiryId, l.source AS form, l.name, l.email, l.phone, l.country, l.visa_type AS visaType,
      l.permission_end AS permissionEnd, l.graduation_date AS graduationDate, l.target_role AS targetRole, l.blocker,
      l.recommended_service AS service, l.score, l.cv_score AS cvScore, l.status, l.marketing_opt_in AS marketingOptIn,
      l.utm_source AS utmSource, l.utm_medium AS utmMedium, l.utm_campaign AS utmCampaign, l.landing_page AS landingPage,
      l.quote_sent_at AS quoteSentAt, l.created_at AS createdAt, e.message, e.spam_status AS spamStatus, e.source, e.source_detail AS sourceDetail
      FROM funnel_leads l LEFT JOIN public_enquiries e ON e.id = l.enquiry_id
      WHERE (? IS NULL OR l.created_at >= ?) AND (? IS NULL OR l.created_at < ?) AND (? = 1 OR COALESCE(e.spam_status, 'clean') <> 'spam')
      ORDER BY l.created_at, l.id`, ...range, spam)),
    all(stmt(db, `SELECT c.id, c.kind, c.name, c.email, c.phone, c.starts_at AS startsAt, c.duration_min AS minutes, c.status,
      c.meet_url AS meetUrl, c.created_at AS createdAt, c.cancelled_at AS cancelledAt, c.moved_from AS movedFrom, e.message, e.source,
      f.score AS leadScore FROM intro_calls c LEFT JOIN public_enquiries e ON e.id = c.enquiry_id LEFT JOIN funnel_leads f ON f.id = c.lead_id
      WHERE (? IS NULL OR c.created_at >= ?) AND (? IS NULL OR c.created_at < ?) ORDER BY c.created_at, c.id`, ...range)),
    all(stmt(db, `SELECT t.id, t.title, t.notes, t.status, t.priority, t.assignee_email AS assignee, t.due_on AS dueOn, t.contact_email AS contact,
      t.created_by AS createdBy, t.created_at AS createdAt, t.done_at AS doneAt, p.name AS project,
      (SELECT COUNT(*) FROM json_each(t.checklist)) AS items, (SELECT COUNT(*) FROM json_each(t.checklist) WHERE json_extract(value, '$.done') = 1) AS itemsDone
      FROM staff_tasks t LEFT JOIN staff_projects p ON p.id = t.project_id
      WHERE (? IS NULL OR t.created_at >= ?) AND (? IS NULL OR t.created_at < ?) ORDER BY t.created_at, t.id`, ...range)),
    all(stmt(db, `SELECT a.id, a.created_at AS createdAt, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS submittedOn, a.status,
      a.follow_up_on AS followUpOn, a.evidence_url AS evidenceUrl, a.cover_letter AS coverLetter, m.company, m.role, m.url, c.email, p.name,
      v.filename AS cvFilename, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind, v.ats_missing_json AS atsMissing
      FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
      LEFT JOIN candidate_profiles p ON p.candidate_id = c.id LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id
      WHERE (? IS NULL OR a.created_at >= ?) AND (? IS NULL OR a.created_at < ?) ORDER BY a.created_at, a.id`, ...range)),
    all(stmt(db, `SELECT x.service, x.status, x.note, x.file_url AS fileUrl, x.score, x.score_before AS scoreBefore, x.updated_by AS updatedBy,
      x.updated_at AS updatedAt, c.email, p.name FROM service_deliverables x JOIN candidates c ON c.id = x.candidate_id
      LEFT JOIN candidate_profiles p ON p.candidate_id = c.id
      WHERE (? IS NULL OR x.updated_at >= ?) AND (? IS NULL OR x.updated_at < ?) ORDER BY x.updated_at, c.email, x.service`, ...range)),
  ]);
  const contact = messages.filter((row) => row.form === 'message').map((row) => ({ row, parts: contactParts(row.message, row.name) }));
  const sessions = messages.filter((row) => row.form === 'session-request').map((row) => ({ row, parts: contactParts(row.message, row.name) }));
  const fit = leads.filter((row) => row.form !== 'cv-check');
  const cv = leads.filter((row) => row.form === 'cv-check');
  const spamColumn = (row) => CRM_SPAM_LABELS.get(row.spamStatus) || 'Clean';
  return [
    { name: 'Contact messages', columns: crmColumns([['Received', 'datetime'], ['Name'], ['Email'], ['Enquiry'], ['Message'], ['Status'],
      ['Replied by'], ['Replied at', 'datetime'], ['Came from'], ['Source details'], ['Spam check'], ['Reference']]),
    rows: contact.map(({ row, parts }) => [row.createdAt, row.name, row.email, parts.enquiry || 'General', parts.text, CRM_ENQUIRY_STATUS.get(row.status) || row.status,
      row.repliedBy, row.repliedAt, crmSource(row), row.sourceDetail, spamColumn(row), row.id].map(crmCell)) },
    { name: 'Session requests', columns: crmColumns([['Received', 'datetime'], ['Name'], ['Email'], ['Topic'], ['Preferred time'], ['Message'],
      ['Status'], ['Came from'], ['Spam check'], ['Reference']]),
    rows: sessions.map(({ row, parts }) => [row.createdAt, row.name, row.email, parts.topic, parts.time, parts.text,
      CRM_ENQUIRY_STATUS.get(row.status) || row.status, crmSource(row), spamColumn(row), row.id].map(crmCell)) },
    { name: 'Fit checks', columns: crmColumns([['Received', 'datetime'], ['Name'], ['Email'], ['Phone'], ['Score', 'number'], ['Country'],
      ['Permission (self-declared)'], ['Permission ends', 'date'], ['Graduation', 'date'], ['Target role'], ['Biggest blocker'], ['Suggested service'],
      ['Lead status'], ['Quote sent', 'datetime'], ['Marketing emails'], ['Campaign source'], ['Campaign medium'], ['Campaign name'], ['Landing page'],
      ['Came from'], ['Spam check'], ['Reference']]),
    rows: fit.map((row) => [row.createdAt, row.name, row.email, row.phone, row.score, FUNNEL_COUNTRIES.get(row.country) || row.country, row.visaType,
      row.permissionEnd, row.graduationDate, row.targetRole, FUNNEL_BLOCKERS.get(row.blocker) || row.blocker, FUNNEL_SERVICES.get(row.service) || row.service,
      CRM_LEAD_STATUS.get(row.status) || row.status, row.quoteSentAt, row.marketingOptIn ? 'Yes' : 'No', row.utmSource, row.utmMedium, row.utmCampaign,
      row.landingPage, crmSource(row), spamColumn(row), row.id].map(crmCell)) },
    { name: 'CV checks', columns: crmColumns([['Received', 'datetime'], ['Name'], ['Email'], ['CV score', 'number'], ['Country'], ['Fixes to send'],
      ['Lead status'], ['Marketing emails'], ['Came from'], ['Spam check'], ['Reference']]),
    rows: cv.map((row) => [row.createdAt, row.name, row.email, row.cvScore, FUNNEL_COUNTRIES.get(row.country) || row.country, cvFixes(row.message).join('\n'),
      CRM_LEAD_STATUS.get(row.status) || row.status, row.marketingOptIn ? 'Yes' : 'No', crmSource(row), spamColumn(row), row.id].map(crmCell)) },
    ...[['Intro calls', 'intro'], ['1-on-1 sessions', 'session']].map(([name, kind]) => ({ name, columns: crmColumns([['Booked at', 'datetime'],
      ['Call time', 'datetime'], ['Length (minutes)', 'number'], ['Status'], ['Name'], ['Email'], ['Phone'], ['Google Meet'], ['Note'],
      ...(kind === 'intro' ? [['Fit check score', 'number'], ['Came from']] : []), ['Moved from', 'datetime'], ['Cancelled at', 'datetime'], ['Reference']]),
    rows: calls.filter((row) => row.kind === kind).map((row) => [row.createdAt, row.startsAt, row.minutes, INTRO_CALL_STATES.get(row.status) || row.status,
      row.name, row.email, row.phone, row.meetUrl, bookingNote(row.message), ...(kind === 'intro' ? [row.leadScore, crmSource(row)] : []),
      row.movedFrom, row.cancelledAt, row.id].map(crmCell)) })),
    { name: 'Tasks', columns: crmColumns([['Created', 'datetime'], ['Title'], ['Project'], ['Status'], ['Priority'], ['Assignee'], ['Due', 'date'],
      ['Done at', 'datetime'], ['Checklist done', 'number'], ['Checklist items', 'number'], ['Person'], ['Created by'], ['Notes'], ['Reference']]),
    rows: tasks.map((row) => [row.createdAt, row.title, row.project, CRM_TASK_STATUS.get(row.status) || row.status, CRM_TASK_PRIORITY.get(row.priority) || row.priority,
      row.assignee, row.dueOn, row.doneAt, row.itemsDone, row.items, row.contact, row.createdBy, row.notes, row.id].map(crmCell)) },
    { name: 'Applications', columns: crmColumns([['Recorded', 'datetime'], ['Submitted', 'date'], ['Customer'], ['Email'], ['Company'], ['Role'],
      ['Status'], ['CV used'], ['CV score', 'number'], ['Score type'], ['Missing keywords'], ['Cover letter'], ['Evidence link'], ['Follow-up', 'date'],
      ['Job link'], ['Reference']]),
    rows: applications.map((row) => [row.createdAt, row.submittedOn, row.name, row.email, row.company, row.role,
      CRM_APPLICATION_STATUS.get(row.status) || row.status, row.cvFilename, row.atsScore, CRM_ATS_KIND.get(row.atsKind) || '',
      [].concat(jsonOr(row.atsMissing, [])).join(', '), row.coverLetter === 1 ? 'Yes' : row.coverLetter === 0 ? 'No' : 'Not recorded',
      row.evidenceUrl, row.followUpOn, row.url, row.id].map(crmCell)) },
    { name: 'Service deliverables', columns: crmColumns([['Updated', 'datetime'], ['Customer'], ['Email'], ['Service'], ['Status'],
      ['Score before', 'number'], ['Score after', 'number'], ['Note'], ['File link'], ['Updated by']]),
    rows: deliverables.map((row) => [row.updatedAt, row.name, row.email, DELIVERABLES.get(row.service) || row.service,
      CRM_DELIVERABLE_STATUS.get(row.status) || row.status, row.scoreBefore, row.score, row.note, row.fileUrl, row.updatedBy].map(crmCell)) },
    ...await recExportSheets(db, { start, end }),
  ];
}

// GET /api/staff/crm/export?from=&to=&spam=include (owner only, see staffNeed).
async function crmExport(env, user, query) {
  const range = crmRange(query);
  const includeSpam = query.get('spam') === 'include';
  const sheets = await crmExportSheets(env.DB, { ...range, includeSpam });
  const rows = sheets.reduce((total, sheet) => total + sheet.rows.length, 0);
  const at = now();
  user.tracked = true;
  await run(trackActivity(env.DB, user.isAgent ? 'agent' : 'staff', user, 'Exported CRM data', 'export', at,
    { details: { rows, from: range.from, to: range.to, includeSpam } }));
  return json({ exportedAt: at, timeZone: 'Europe/Dublin', from: range.from, to: range.to, includeSpam, sheets });
}

// The Gmail bridge keeps a Google Sheet up to date when the owner turns it on: the last 365 days, spam left out.
async function crmBridgeSheet(env) {
  const sheet = await crmSetting(env.DB, 'sheet');
  if (!sheet.enabled) return json({ enabled: false, sheets: [] });
  const start = new Date(Date.now() - 365 * 86400000).toISOString();
  return json({ enabled: true, updatedAt: now(), timeZone: 'Europe/Dublin', sheets: await crmExportSheets(env.DB, { start }) });
}
