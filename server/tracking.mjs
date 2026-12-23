const TRACKER_PAGE_SIZE = 25;
const SUBMISSION_DAY = 'COALESCE(a.submitted_on, substr(a.created_at, 1, 10))';
const ACTIVE_FOLLOW_UP = "a.follow_up_on IS NOT NULL AND a.status IN ('submitted', 'interview', 'offer')";
const TRACKER_SEARCH_COLUMNS = "(m.company || ' ' || m.role || ' ' || m.location)";
const TRACKER_COMPANY_SQL = "trim(m.company, ' ' || char(9, 10, 11, 12, 13))";

function trackerSearchText(value) {
  return value.normalize('NFKC').trim().toLowerCase().replaceAll('ς', 'σ').replaceAll('ß', 'ss').normalize('NFKC');
}

async function applicationPage(db, candidateId, params, { team = false } = {}) {
  const keyword = trackerSearchText(field(params.get('q'), 'Application search', 160));
  const company = trackerSearchText(field(params.get('company'), 'Company filter', 160));
  const applicationId = field(params.get('application'), 'Application filter', 200);
  const status = params.get('status') || '';
  if (status && !APPLICATION_STATUSES.has(status)) fail(422, 'Choose a valid application status.');
  const followUpFilter = params.get('followups');
  if (followUpFilter !== null && followUpFilter !== '1') fail(422, 'Choose a valid follow-up filter.');
  const followUpsOnly = followUpFilter === '1';
  let before = params.get('before');
  let after = params.get('after');
  let on = params.get('on');
  if ((before !== null || after !== null || on !== null) && (!before || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before) ||
      !field(after, 'Application page', 200) || followUpsOnly !== (on !== null))) fail(422, 'Choose a valid application page.');
  if (on !== null) calendarDate(on, 'Choose a valid application page.');

  // SQL narrows ASCII matches and retains multibyte values for Unicode-aware comparison in JavaScript.
  const scanSize = keyword || company ? 100 : TRACKER_PAGE_SIZE + 1;
  const page = [];
  while (page.length <= TRACKER_PAGE_SIZE) {
    const rows = await all(stmt(db, 'SELECT ' + APPLICATION_COLUMNS + ' ' + APPLICATION_SOURCE +
      " WHERE m.candidate_id = ?1 AND (?2 = '' OR a.status = ?2)" +
      " AND (?3 = '' OR instr(lower(" + TRACKER_SEARCH_COLUMNS + "), ?3) > 0" +
      ' OR length(CAST(' + TRACKER_SEARCH_COLUMNS + ' AS BLOB)) <> length(' + TRACKER_SEARCH_COLUMNS + '))' +
      " AND (?6 = '' OR lower(" + TRACKER_COMPANY_SQL + ') = ?6 OR length(CAST(m.company AS BLOB)) <> length(m.company))' +
      " AND (?7 = '' OR a.id = ?7) AND (?8 = 0 OR (" + ACTIVE_FOLLOW_UP + '))' +
      ' AND (?4 IS NULL OR ((?8 = 0 OR a.follow_up_on = ?9) AND (a.created_at < ?4 OR (a.created_at = ?4 AND a.id > ?5)))' +
      ' OR (?8 = 1 AND a.follow_up_on > ?9))' +
      ' ORDER BY ' + (followUpsOnly ? 'a.follow_up_on, ' : '') + 'a.created_at DESC, a.id LIMIT ?10',
      candidateId, status, keyword, before, after, company, applicationId, Number(followUpsOnly), on, scanSize));
    for (const row of rows) {
      if (company && trackerSearchText(row.company) !== company) continue;
      if (keyword && !trackerSearchText([row.company, row.role, row.location].join(' ')).includes(keyword)) continue;
      page.push(row);
      if (page.length > TRACKER_PAGE_SIZE) break;
    }
    if (rows.length < scanSize) break;
    const tail = rows.at(-1);
    before = tail.createdAt;
    after = tail.id;
    on = followUpsOnly ? tail.followUpOn : null;
  }

  const applications = page.slice(0, TRACKER_PAGE_SIZE);
  // Whether a cover letter went is team-only detail (docs/AGENT-LINK.md, rule 11): the person's own tracker leaves it out.
  if (!team) for (const row of applications) delete row.coverLetter;
  // The newest employer update of each application (an email Apply Desk read, or one the team recorded).
  const latest = await latestUpdates(db, candidateId, applications.map((row) => row.id));
  for (const row of applications) {
    const update = latest.get(row.id);
    row.latestUpdate = update ? { category: update.category, label: update.label, sender: update.sender, subject: update.subject,
      receivedAt: update.receivedAt, source: update.source } : null;
  }
  const last = applications.at(-1);
  const next = page.length > TRACKER_PAGE_SIZE ? { before: last.createdAt, after: last.id } : null;
  if (next && followUpsOnly) next.on = last.followUpOn;
  return json({ applications, next });
}

// The status steps a customer may see. Steps above the status now are left out: the team picked a wrong status and put it
// right (QA 23 Dec 2026: a wrong "Offer" stayed on the customer's page). The same status twice in a row is then one step.
const STATUS_ORDER = ['submitted', 'interview', 'offer', 'rejected', 'withdrawn'];
function statusSteps(events, status) {
  const highest = STATUS_ORDER.indexOf(status);
  return events.filter((event) => STATUS_ORDER.indexOf(event.status) <= highest)
    .filter((event, index, kept) => event.status !== kept[index - 1]?.status);
}

async function applicationHistory(db, candidateId, id) {
  const application = await stmt(db, 'SELECT ' + APPLICATION_COLUMNS + ' ' + APPLICATION_SOURCE +
    ' WHERE a.id = ? AND m.candidate_id = ?', id, candidateId).first();
  if (!application) fail(404, 'This application was not found.');
  const updates = await all(stmt(db, 'SELECT status, occurred_at AS date FROM application_status_events ' +
    'WHERE application_id = ? ORDER BY id', id));
  const history = statusSteps([{ status: 'submitted', date: application.submittedOn }, ...updates], application.status);
  if (!updates.length && application.status !== 'submitted') {
    history.push({ status: application.status, date: application.updatedAt });
  }
  // Employer emails sit in the same list by date: { update: { category, label, sender, subject }, date }.
  const emails = (await updatesFor(db, candidateId, [id])).map((update) => ({ date: update.receivedAt,
    update: { category: update.category, label: update.label, sender: update.sender, subject: update.subject, source: update.source } }));
  history.push(...emails);
  history.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return json({ history });
}

async function candidateOverview(db, candidateId) {
  const today = todayInDublin();
  const date = calendarDate(today, 'Could not load the current date.');
  const start = new Date(date.valueOf() - 13 * 86_400_000).toISOString().slice(0, 10);
  const candidateApplications = ' FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?1 ';
  const [stages, activity, companies, followUps, queue] = await batch(db, [
    stmt(db, 'SELECT a.status, count(*) AS total' + candidateApplications + 'GROUP BY a.status', candidateId),
    stmt(db, 'SELECT ' + SUBMISSION_DAY + ' AS day, count(*) AS total' + candidateApplications +
      'AND ' + SUBMISSION_DAY + ' BETWEEN ?2 AND ?3 GROUP BY day', candidateId, start, today),
    stmt(db, 'SELECT m.company, count(*) AS total' + candidateApplications + 'GROUP BY m.company ORDER BY m.company', candidateId),
    stmt(db, 'SELECT a.id, m.role, m.company, a.follow_up_on AS followUpOn, count(*) OVER () AS total' +
      candidateApplications + 'AND ' + ACTIVE_FOLLOW_UP + ' ORDER BY a.follow_up_on, a.created_at DESC, a.id LIMIT 8', candidateId),
    // "New roles found": the waiting roles the customer's own list shows, by the same rule (listMatches in candidates.mjs).
    stmt(db, `SELECT count(*) AS total FROM matches WHERE candidate_id = ?1 AND decision = 'pending' AND closed_at IS NULL AND review_cv_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = matches.id AND q.state = 'closed' AND q.note LIKE 'Dropped:%')`, candidateId),
  ]);
  const dailyTotals = new Map(activity.results.map((entry) => [entry.day, entry.total]));
  const days = Array.from({ length: 14 }, (_, index) => {
    const day = new Date(date.valueOf() - (13 - index) * 86_400_000).toISOString().slice(0, 10);
    return { day, total: dailyTotals.get(day) || 0 };
  });
  const groupedCompanies = new Map();
  for (const { company, total } of companies.results) {
    const key = trackerSearchText(company);
    const previous = groupedCompanies.get(key);
    groupedCompanies.set(key, { company: previous?.company ?? company, total: (previous?.total || 0) + total });
  }
  const rankedCompanies = Array.from(groupedCompanies.values())
    .sort((a, b) => b.total - a.total || a.company.localeCompare(b.company, 'en-IE'));
  return json({
    today, days, stages: stages.results,
    companies: rankedCompanies.slice(0, 6), companyTotal: rankedCompanies.length,
    followUps: followUps.results.map(({ total, ...entry }) => entry), followUpTotal: followUps.results[0]?.total || 0,
    readyToReview: queue.results[0].total,
  });
}
