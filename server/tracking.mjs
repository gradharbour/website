const TRACKER_PAGE_SIZE = 25;
const ACTIVE_FOLLOW_UP = "a.follow_up_on IS NOT NULL AND a.status IN ('submitted', 'interview', 'offer')";
const TRACKER_SEARCH_COLUMNS = "(m.company || ' ' || m.role || ' ' || m.location)";
const TRACKER_COMPANY_SQL = "trim(m.company, ' ' || char(9, 10, 11, 12, 13))";

function trackerSearchText(value) {
  return value.normalize('NFKC').trim().toLowerCase().replaceAll('ς', 'σ').replaceAll('ß', 'ss').normalize('NFKC');
}

// One customer's applications for the team, 25 at a time.
async function applicationPage(db, candidateId, params) {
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

// The status steps a customer may see. A step above the status now, or above one that came after it, is left out: the team picked
// a wrong status and put it right (QA 23 Dec 2026: a wrong "Offer" stayed on the customer's page). The same status twice in a row is then one step.
// reached: the dates of the first interview and offer. A step whose date stayed was real: the employer cancelled that interview.
const STATUS_ORDER = ['submitted', 'interview', 'offer', 'rejected', 'withdrawn'];
function statusSteps(events, status, reached) {
  const above = (event, later) => STATUS_ORDER.indexOf(event.status) > STATUS_ORDER.indexOf(later);
  return events.filter((event, index) => (reached[event.status] && event.date >= reached[event.status])
    || (!above(event, status) && !events.slice(index + 1).some((later) => above(event, later.status))))
    .filter((event, index, kept) => event.status !== kept[index - 1]?.status);
}

