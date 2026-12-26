// Exports for the Operations CRM (docs/CRM.md). The server returns plain sheets as JSON: one sheet per form type, fixed
// labelled columns, one row per submission, dates as ISO text. Applications (with the CV each one used and its score)
// and service deliverables (with LinkedIn scores) have a sheet each. Operations turns them into an Excel file or a CSV in the
// browser (dist/staff-export.js), and the Gmail bridge can keep a Google Sheet up to date with the same sheets.
// Exports are for the owner only and each one is recorded in the activity log.
// Operations asks for one sheet at a time, in parts of 500 rows: everything in one answer took far more than the 10 ms of
// processor time the Free plan gives a request (QA 23 Dec 2026, H11). The Google Sheet copy still gets every sheet at once.

const CRM_LEAD_STATUS = new Map([['new', 'New'], ['contacted', 'Contacted'], ['call_booked', 'Call booked'], ['converted', 'Customer'], ['closed', 'Closed']]);
const CRM_ENQUIRY_STATUS = new Map([['new', 'New'], ['replied', 'Replied'], ['closed', 'Closed']]);
const CRM_SPAM_LABELS = new Map([['clean', 'Clean'], ['suspect', 'Possible spam'], ['spam', 'Spam']]);
const CRM_TASK_STATUS = new Map([['todo', 'To do'], ['doing', 'In progress'], ['waiting', 'Waiting'], ['done', 'Done']]);
const CRM_TASK_PRIORITY = new Map([['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']]);
const CRM_APPLICATION_STATUS = new Map([['submitted', 'Submitted'], ['interview', 'Interview'], ['offer', 'Offer'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrawn']]);
const CRM_ATS_KIND = new Map([['ats-hound', 'ATS Hound (out of 100)'], ['requirements', 'Requirements found (%)']]);
const CRM_DELIVERABLE_STATUS = new Map([['not_started', 'Not started'], ['in_progress', 'In progress'], ['delivered', 'Delivered']]);
const CRM_SEGMENTS = new Map([['customers', 'Customers'], ['past', 'Past customers'], ['leads', 'Leads'], ['prospects', 'Prospects'],
  ['employers', 'Employers and partners'], ['other', 'Other']]);

const crmColumns = (spec) => spec.map(([label, type = 'text']) => ({ label, type }));
const crmCell = (value) => value == null ? '' : value;
const crmSource = (row) => row.source ? crmChannelLabel(row.source) : 'Not recorded';

const CRM_EXPORT_PART = 500;
const crmSpamLabel = (row) => CRM_SPAM_LABELS.get(row.spamStatus) || 'Clean';

// Website messages, fit check leads and calls each fill two sheets: the same query with its own condition.
const crmMessageRead = (form) => ({ fields: CRM_ENQUIRY_FIELDS, from: 'public_enquiries e', only: `${CRM_FORM_KIND} = '${form}'`,
  at: 'e.created_at', id: 'e.id', spam: 'e.spam_status' });
const crmLeadRead = (only) => ({ fields: `l.id, l.enquiry_id AS enquiryId, l.source AS form, l.name, l.email, l.phone, l.country, l.visa_type AS visaType,
    l.permission_end AS permissionEnd, l.graduation_date AS graduationDate, l.target_role AS targetRole, l.blocker,
    l.recommended_service AS service, l.score, l.cv_score AS cvScore, l.status, l.marketing_opt_in AS marketingOptIn,
    l.utm_source AS utmSource, l.utm_medium AS utmMedium, l.utm_campaign AS utmCampaign, l.landing_page AS landingPage,
    l.quote_sent_at AS quoteSentAt, l.created_at AS createdAt, e.message, e.spam_status AS spamStatus, e.source, e.source_detail AS sourceDetail`,
  from: 'funnel_leads l LEFT JOIN public_enquiries e ON e.id = l.enquiry_id', only, at: 'l.created_at', id: 'l.id', spam: "COALESCE(e.spam_status, 'clean')" });
const crmCallSheet = (name, kind) => ({ name, read: { fields: `c.id, c.kind, c.name, c.email, c.phone, c.starts_at AS startsAt, c.duration_min AS minutes, c.status,
    c.meet_url AS meetUrl, c.created_at AS createdAt, c.cancelled_at AS cancelledAt, c.moved_from AS movedFrom, e.message, e.source, f.score AS leadScore`,
  from: 'intro_calls c LEFT JOIN public_enquiries e ON e.id = c.enquiry_id LEFT JOIN funnel_leads f ON f.id = c.lead_id',
  only: `c.kind = '${kind}'`, at: 'c.created_at', id: 'c.id' },
columns: [['Booked at', 'datetime'], ['Call time', 'datetime'], ['Length (minutes)', 'number'], ['Status'], ['Name'], ['Email'], ['Phone'], ['Google Meet'], ['Note'],
  ...(kind === 'intro' ? [['Fit check score', 'number'], ['Came from']] : []), ['Moved from', 'datetime'], ['Cancelled at', 'datetime'], ['Reference']],
row: (row) => [row.createdAt, row.startsAt, row.minutes, INTRO_CALL_STATES.get(row.status) || row.status, row.name, row.email, row.phone, row.meetUrl,
  bookingNote(row.message), ...(kind === 'intro' ? [row.leadScore, crmSource(row)] : []), row.movedFrom, row.cancelledAt, row.id] });

// The sheets in the order of the workbook. read: what to select, the time and the id that order the rows (and mark where a part
// ends), and the spam column when the sheet has one. row: the cells, in the order of the columns.
// The browser's list of names (SHEETS in dist/staff-settings.js) must match; check-crm.mjs compares them.
// A function, because other files of the Worker (crm-records.mjs) define what it uses.
const crmSheetList = () => [
  { name: 'Contact messages', read: crmMessageRead('message'),
    columns: [['Received', 'datetime'], ['Name'], ['Email'], ['Enquiry'], ['Message'], ['Status'],
      ['Replied by'], ['Replied at', 'datetime'], ['Came from'], ['Source details'], ['Spam check'], ['Reference']],
    row: (row) => {
      const parts = contactParts(row.message, row.name);
      return [row.createdAt, row.name, row.email, parts.enquiry || 'General', parts.text, CRM_ENQUIRY_STATUS.get(row.status) || row.status,
        row.repliedBy, row.repliedAt, crmSource(row), row.sourceDetail, crmSpamLabel(row), row.id];
    } },
  { name: 'Session requests', read: crmMessageRead('session-request'),
    columns: [['Received', 'datetime'], ['Name'], ['Email'], ['Topic'], ['Preferred time'], ['Message'],
      ['Status'], ['Came from'], ['Spam check'], ['Reference']],
    row: (row) => {
      const parts = contactParts(row.message, row.name);
      return [row.createdAt, row.name, row.email, parts.topic, parts.time, parts.text,
        CRM_ENQUIRY_STATUS.get(row.status) || row.status, crmSource(row), crmSpamLabel(row), row.id];
    } },
  { name: 'Fit checks', read: crmLeadRead("l.source IS NOT 'cv-check'"),
    columns: [['Received', 'datetime'], ['Name'], ['Email'], ['Phone'], ['Score', 'number'], ['Country'],
      ['Permission (self-declared)'], ['Permission ends', 'date'], ['Graduation', 'date'], ['Target role'], ['Biggest blocker'], ['Suggested service'],
      ['Lead status'], ['Quote sent', 'datetime'], ['Marketing emails'], ['Campaign source'], ['Campaign medium'], ['Campaign name'], ['Landing page'],
      ['Came from'], ['Spam check'], ['Reference']],
    row: (row) => [row.createdAt, row.name, row.email, row.phone, row.score, funnelCountryName(row.country, row.visaType), row.visaType,
      row.permissionEnd, row.graduationDate, row.targetRole, FUNNEL_BLOCKERS.get(row.blocker) || row.blocker, FUNNEL_SERVICES.get(row.service) || row.service,
      CRM_LEAD_STATUS.get(row.status) || row.status, row.quoteSentAt, row.marketingOptIn ? 'Yes' : 'No', row.utmSource, row.utmMedium, row.utmCampaign,
      row.landingPage, crmSource(row), crmSpamLabel(row), row.id] },
  // No country: the CV check does not ask for one, and the column says IE for everybody (QA 23 Dec 2026, I10).
  { name: 'CV checks', read: crmLeadRead("l.source = 'cv-check'"),
    columns: [['Received', 'datetime'], ['Name'], ['Email'], ['CV score', 'number'], ['Fixes to send'],
      ['Lead status'], ['Marketing emails'], ['Came from'], ['Spam check'], ['Reference']],
    row: (row) => [row.createdAt, row.name, row.email, row.cvScore, cvFixes(row.message).join('\n'),
      CRM_LEAD_STATUS.get(row.status) || row.status, row.marketingOptIn ? 'Yes' : 'No', crmSource(row), crmSpamLabel(row), row.id] },
  crmCallSheet('Intro calls', 'intro'),
  crmCallSheet('1-on-1 sessions', 'session'),
  { name: 'Tasks', read: { fields: `t.id, t.title, t.notes, t.status, t.priority, t.assignee_email AS assignee, t.due_on AS dueOn, t.contact_email AS contact,
      t.created_by AS createdBy, t.created_at AS createdAt, t.done_at AS doneAt, p.name AS project,
      (SELECT COUNT(*) FROM json_each(t.checklist)) AS items, (SELECT COUNT(*) FROM json_each(t.checklist) WHERE json_extract(value, '$.done') = 1) AS itemsDone`,
    from: 'staff_tasks t LEFT JOIN staff_projects p ON p.id = t.project_id', at: 't.created_at', id: 't.id' },
    columns: [['Created', 'datetime'], ['Title'], ['Project'], ['Status'], ['Priority'], ['Assignee'], ['Due', 'date'],
      ['Done at', 'datetime'], ['Checklist done', 'number'], ['Checklist items', 'number'], ['Person'], ['Created by'], ['Notes'], ['Reference']],
    row: (row) => [row.createdAt, row.title, row.project, CRM_TASK_STATUS.get(row.status) || row.status, CRM_TASK_PRIORITY.get(row.priority) || row.priority,
      row.assignee, row.dueOn, row.doneAt, row.itemsDone, row.items, row.contact, row.createdBy, row.notes, row.id] },
  { name: 'Applications', read: { fields: `a.id, a.created_at AS createdAt, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS submittedOn, a.status,
      a.follow_up_on AS followUpOn, a.evidence_url AS evidenceUrl, a.cover_letter AS coverLetter, m.company, m.role, m.url, c.email, ${CUSTOMER_NAME} AS name,
      v.filename AS cvFilename, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind, v.ats_missing_json AS atsMissing`,
    from: `applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id
      ${CUSTOMER_NAME_JOINS} LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id`, at: 'a.created_at', id: 'a.id' },
    columns: [['Recorded', 'datetime'], ['Submitted', 'date'], ['Customer'], ['Email'], ['Company'], ['Role'],
      ['Status'], ['CV used'], ['CV score', 'number'], ['Score type'], ['Missing keywords'], ['Cover letter'], ['Evidence link'], ['Follow-up', 'date'],
      ['Job link'], ['Reference']],
    row: (row) => [row.createdAt, row.submittedOn, row.name, row.email, row.company, row.role,
      CRM_APPLICATION_STATUS.get(row.status) || row.status, row.cvFilename, row.atsScore, CRM_ATS_KIND.get(row.atsKind) || '',
      [].concat(jsonOr(row.atsMissing, [])).join(', '), row.coverLetter === 1 ? 'Yes' : row.coverLetter === 0 ? 'No' : 'Not recorded',
      row.evidenceUrl, row.followUpOn, row.url, row.id] },
  { name: 'Service deliverables', read: { fields: `x.service, x.status, x.note, x.file_url AS fileUrl, x.score, x.score_before AS scoreBefore, x.updated_by AS updatedBy,
      x.updated_at AS updatedAt, c.email, ${CUSTOMER_NAME} AS name`,
    from: `service_deliverables x JOIN candidates c ON c.id = x.candidate_id
      ${CUSTOMER_NAME_JOINS}`, at: 'x.updated_at', id: "x.candidate_id || ' ' || x.service" },
    columns: [['Updated', 'datetime'], ['Customer'], ['Email'], ['Service'], ['Status'],
      ['Score before', 'number'], ['Score after', 'number'], ['Note'], ['File link'], ['Updated by']],
    row: (row) => [row.updatedAt, row.name, row.email, DELIVERABLES.get(row.service) || row.service,
      CRM_DELIVERABLE_STATUS.get(row.status) || row.status, row.scoreBefore, row.score, row.note, row.fileUrl, row.updatedBy] },
  // The templates of the CVs (cv-templates.mjs). One of a customer's own goes with the customer.
  { name: 'CV templates', read: { fields: `t.id, t.name, t.values_json AS valuesJson, t.created_by AS createdBy, t.created_at AS createdAt, t.updated_by AS updatedBy, t.updated_at AS updatedAt, t.archived_at AS archivedAt, c.email, ${CUSTOMER_NAME} AS customer`,
    from: `cv_templates t LEFT JOIN candidates c ON c.id = t.candidate_id ${CUSTOMER_NAME_JOINS}`, at: 't.created_at', id: 't.id' },
    columns: [['Added', 'datetime'], ['Template'], ['For'], ['Email'], ['Values'], ['Added by'], ['Changed', 'datetime'], ['Changed by'], ['Archived', 'datetime'], ['Reference']],
    row: (row) => [row.createdAt, row.name, row.email ? row.customer : 'Everybody', row.email, cvTemplateWords(jsonOr(row.valuesJson, {})), row.createdBy, row.updatedAt, row.updatedBy, row.archivedAt, row.id] },
  { name: 'People', read: { with: REC_PEOPLE, fields: REC_PERSON_FIELDS, from: 'people x LEFT JOIN crm_companies c ON c.id = x.company_id', at: 'x.created_at', id: 'x.id' },
    columns: [['Added', 'datetime'], ['Email'], ['First name'], ['Last name'], ['Segment'], ['Stage'], ['Type'],
      ['Lead status'], ['Company'], ['Job title'], ['Phone'], ['City'], ['LinkedIn'], ['Owner'], ['Source'], ['Source details'], ['Marketing consent'],
      ['Do not contact'], ['Email status'], ['Tags'], ['Last activity', 'datetime'], ['Reference']],
    row: (person) => {
      const row = recPersonOut(person);
      return [row.createdAt, row.email, row.firstName, row.lastName, CRM_SEGMENTS.get(row.segment), row.stageLabel, row.kind,
        row.leadStatus.replace('_', ' '), row.companyName, row.jobTitle, row.phone, row.city, row.linkedinUrl, row.owner, row.source, row.sourceDetail,
        row.consent.replace('_', ' '), row.dnc ? 'Yes' : 'No', row.emailStatus, row.tags.join(', '), row.lastActivityAt, row.id];
    } },
  { name: 'Companies', read: { fields: REC_COMPANY_FIELDS, from: 'crm_companies c', only: 'c.merged_into IS NULL', at: 'c.created_at', id: 'c.id' },
    columns: [['Added', 'datetime'], ['Name'], ['Domain'], ['Type'], ['Industry'], ['Size'], ['City'],
      ['LinkedIn'], ['People', 'number'], ['Open deals', 'number'], ['Open value (EUR)', 'number'], ['Owner'], ['Source'], ['Reference']],
    row: (row) => [row.createdAt, row.name, row.domain, row.kind, row.industry, row.size, row.city, row.linkedinUrl, row.people,
      row.openDeals, row.openCents / 100, row.owner, row.source, row.id] },
  { name: 'Deals', read: { fields: REC_DEAL_FIELDS, from: 'crm_deals d LEFT JOIN crm_people p ON p.id = d.person_id LEFT JOIN crm_companies c ON c.id = d.company_id',
    at: 'd.created_at', id: 'd.id' },
    columns: [['Opened', 'datetime'], ['Deal'], ['Stage'], ['Amount (EUR)', 'number'], ['Close date', 'date'],
      ['Service'], ['Person'], ['Person email'], ['Company'], ['Owner'], ['Closed', 'datetime'], ['Lost reason'], ['Reference']],
    row: (row) => [row.createdAt, row.name, row.stage, row.amountCents / 100, row.closeOn, SERVICE_ACCESS.get(row.service) || row.service,
      row.personName, row.personEmail, row.companyName, row.owner, row.closedAt, row.lostReason, row.id] },
];

// Every sheet in full, or one sheet from a place on: after is where the last part ended, and next where this one did (null at the end).
async function crmExportSheets(db, { start = null, end = null, includeSpam = false, sheet = null, after = null, part = 0 } = {}) {
  const wanted = crmSheetList().filter((item) => !sheet || item.name === sheet);
  const { list } = readTogether(db);
  const found = await Promise.all(wanted.map(({ read }) => list(`${read.with || ''} SELECT ${read.fields}, ${read.at} AS partAt, ${read.id} AS partId FROM ${read.from}
    WHERE ${read.only || '1'} AND (?2 IS NULL OR ${read.at} >= ?2) AND (?3 IS NULL OR ${read.at} < ?3)${read.spam ? ` AND (?4 = 1 OR ${read.spam} <> 'spam')` : ''}
      AND (?5 IS NULL OR ${read.at} > ?5 OR (${read.at} = ?5 AND ${read.id} > ?6))
    ORDER BY ${read.at}, ${read.id} LIMIT ?7`, todayInDublin(), start, end, includeSpam ? 1 : 0, after?.at ?? null, after?.id ?? null, part ? part + 1 : -1)));
  return wanted.map(({ name, columns, row }, index) => {
    const more = part > 0 && found[index].length > part;
    const rows = more ? found[index].slice(0, part) : found[index];
    return { name, columns: crmColumns(columns), rows: rows.map((item) => row(item).map(crmCell)), next: more ? rows.at(-1).partAt + '|' + rows.at(-1).partId : null };
  });
}

function crmExportAfter(value) {
  if (!value) return null;
  const cut = value.indexOf('|');
  if (cut < 1 || cut === value.length - 1 || value.length > 300) fail(422, 'Start this export again.');
  return { at: value.slice(0, cut), id: value.slice(cut + 1) };
}

// One activity row for one export, however many parts it takes: log is the row of the first part, and each later part adds its rows
// and its sheet to it. The row must be this person's own, from the last hour and for the same dates, or a new one is written, so no
// part ever leaves without being recorded.
async function crmExportLog(db, user, at, { rows, from, to, includeSpam }, sheet, log) {
  user.tracked = true;
  const id = /^\d{1,15}$/.test(log || '') ? Number(log) : null;
  if (id) {
    const added = await stmt(db, `UPDATE staff_activity SET details = json_set(CASE WHEN EXISTS (SELECT 1 FROM json_each(details, '$.sheets') WHERE value = ?3)
        THEN details ELSE json_insert(details, '$.sheets[#]', ?3) END, '$.rows', json_extract(details, '$.rows') + ?2)
      WHERE id = ?1 AND actor_id = ?4 AND action = 'Exported CRM data' AND occurred_at > ?5 AND json_type(details, '$.sheets') = 'array'
        AND json_extract(details, '$.from') IS ?6 AND json_extract(details, '$.to') IS ?7 AND json_extract(details, '$.includeSpam') = ?8 RETURNING id`,
    id, rows, sheet, user.id, new Date(Date.now() - 3600000).toISOString(), from, to, includeSpam ? 1 : 0).first();
    if (added) return id;
  }
  const [, last] = await batch(db, [
    trackActivity(db, user.isAgent ? 'agent' : 'staff', user, 'Exported CRM data', 'export', at,
      { details: { rows, from, to, includeSpam, ...(sheet ? { sheets: [sheet] } : {}) } }),
    stmt(db, 'SELECT MAX(id) AS id FROM staff_activity'),
  ]);
  return last.results[0].id;
}

// GET /api/staff/crm/export?from=&to=&spam=include (owner only, see staffNeed): every sheet in one answer.
// With sheet=<name>: up to 500 rows of that sheet, with next (send it back as after=) and log (send it back as log=).
async function crmExport(env, user, query) {
  const range = crmRange(query);
  const includeSpam = query.get('spam') === 'include';
  const sheet = query.get('sheet');
  if (sheet !== null && !crmSheetList().some((item) => item.name === sheet)) fail(422, 'Choose a listed sheet.');
  const found = await crmExportSheets(env.DB, { ...range, includeSpam, ...(sheet ? { sheet, after: crmExportAfter(query.get('after')), part: CRM_EXPORT_PART } : {}) });
  const rows = found.reduce((total, item) => total + item.rows.length, 0);
  const at = now();
  const log = await crmExportLog(env.DB, user, at, { rows, from: range.from, to: range.to, includeSpam }, sheet, query.get('log'));
  return json({ exportedAt: at, timeZone: 'Europe/Dublin', from: range.from, to: range.to, includeSpam,
    ...(sheet ? { next: found[0].next, log } : {}), sheets: found.map(({ next, ...item }) => item) });
}

// The Gmail bridge keeps a Google Sheet up to date when the owner turns it on: the last 365 days, spam left out.
async function crmBridgeSheet(env) {
  const sheet = await crmSetting(env.DB, 'sheet');
  if (!sheet.enabled) return json({ enabled: false, sheets: [] });
  const start = new Date(Date.now() - 365 * 86400000).toISOString();
  const sheets = await crmExportSheets(env.DB, { start });
  return json({ enabled: true, updatedAt: now(), timeZone: 'Europe/Dublin', sheets: sheets.map(({ next, ...item }) => item) });
}
