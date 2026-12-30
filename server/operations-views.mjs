// Read-only operations views. staffNeed keeps every route here behind the existing ops permission.
function opsDateRange(query, maxDays) {
  const from = crmDay(query.get('from'), 'start date');
  const to = crmDay(query.get('to'), 'end date');
  if (!from || !to || to < from || Date.parse(to) - Date.parse(from) >= maxDays * 86400000) {
    fail(422, 'Choose a date range of up to ' + maxDays + ' days.');
  }
  return { from, to, start: dublinToUtc(from, 0, 0).toISOString(),
    end: dublinToUtc(crmNextDay(to), 0, 0).toISOString() };
}

async function opsAppointments(db, range, pilot, includeFollowUps = false) {
  const [bookings, interviews, followUps, offers] = await Promise.all([
    all(stmt(db, `SELECT id, kind, name, starts_at AS startsAt, duration_min AS durationMin, enquiry_id AS enquiryId
      FROM intro_calls WHERE status = 'booked' AND starts_at >= ?1 AND starts_at < ?2 AND shelf IS NULL
      ORDER BY starts_at, id`, range.start, range.end)),
    // The same day and time as the customer's page and window name (interviews.mjs), also when a teammate wrote it down.
    interviewRoles(db, { range, pilot }).then((roles) => roles.map(({ id, candidateId, company, role, customer, interview }) =>
      ({ id, candidateId, startsAt: interview.start, endsAt: interview.end, company, role, customer })).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))),
    includeFollowUps ? all(stmt(db, `SELECT a.id,m.candidate_id AS candidateId,a.follow_up_on AS dueOn,m.company,m.role,
      COALESCE(${CUSTOMER_NAME}, c.email) AS customer
      FROM applications a JOIN matches m ON m.id=a.match_id JOIN candidates c ON c.id=m.candidate_id
      ${CUSTOMER_NAME_JOINS}
      WHERE a.status IN ('submitted','interview') AND a.follow_up_on>=?1 AND a.follow_up_on<=?2
      ORDER BY a.follow_up_on,a.id`, range.from, range.to)) : [],
    // The last day to answer an offer. Its task ('offer-' and this id) stands on the same day, so the calendar shows one of the two.
    includeFollowUps ? all(stmt(db, `SELECT a.id, m.candidate_id AS candidateId, a.offer_until AS dueOn, m.company, m.role, COALESCE(${CUSTOMER_NAME}, c.email) AS customer
      FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS}
      WHERE a.status = 'offer' AND a.offer_until >= ?1 AND a.offer_until <= ?2 ORDER BY a.offer_until, a.id`, range.from, range.to)) : [],
  ]);
  return { bookings, interviews, followUps, offers };
}

// Counts per Irish day. rows: { hour, total } with hour as 2026-06-19T23 (UTC), oldest first. Irish time differs from UTC by
// whole hours, so each hour belongs to one Irish day. days: { day, start, end }, oldest first.
function opsHoursToDays(rows, days) {
  const totals = new Map();
  let index = 0;
  for (const row of rows) {
    const start = row.hour + ':00:00.000Z';
    while (index < days.length && days[index].end <= start) index++;
    if (index < days.length) totals.set(days[index].day, (totals.get(days[index].day) || 0) + row.total);
  }
  return totals;
}

async function opsReport(db, range, pilot) {
  const days = [];
  for (let day = range.from; day <= range.to; day = crmNextDay(day)) {
    days.push({ day, start: dublinToUtc(day, 0, 0).toISOString(), end: dublinToUtc(crmNextDay(day), 0, 0).toISOString() });
  }
  // One pass over each table for the whole range, by hour; one query per day read every application again for each day
  // (QA 23 Dec 2026, H8). Leads have an index on the date, so they stay a count per day.
  const { list } = readTogether(db);
  const perHour = (table, column) => list(`SELECT substr(${column}, 1, 13) AS hour, COUNT(*) AS total FROM ${table}
    WHERE ${column} >= ? AND ${column} < ? GROUP BY hour ORDER BY hour`, range.start, range.end);
  // By the day an employer's message came, as on the customer's page (customer-services.mjs).
  const perHourReached = (step) => perHour(`(SELECT ${firstReachSql(step)} AS reached FROM applications a)`, 'reached');
  const [applications, interviews, offers, accounts, support, employerUpdates, leads, cohort, snapshot, appointments, sources] = await Promise.all([
    perHour('applications', 'created_at'), perHourReached('interview'), perHourReached('offer'),
    perHour(`(SELECT c.created_at FROM candidates c WHERE ${accountThere('c.id')})`, 'created_at'), perHour("(SELECT created_at FROM support_messages WHERE shelf IS NOT 'deleted')", 'created_at'), perHour('application_updates', 'received_at'),
    list(`SELECT json_extract(value,'$.day') AS day, (SELECT COUNT(*) FROM funnel_leads l WHERE l.shelf IS NOT 'deleted' AND l.created_at>=json_extract(value,'$.start')
        AND l.created_at<json_extract(value,'$.end') AND NOT EXISTS (
        SELECT 1 FROM public_enquiries e WHERE e.id=l.enquiry_id AND e.spam_status='spam')) AS total FROM json_each(?)`, JSON.stringify(days)),
    stmt(db, `SELECT COUNT(*) AS applications,
      COUNT(${firstReachSql('interview')}) AS interviews
      FROM applications a WHERE created_at>=?1 AND created_at<?2`, range.start, range.end).first(),
    stmt(db, `SELECT (SELECT COUNT(*) FROM candidates c WHERE ${accountShown('c.id')}) AS customers,
      (SELECT COUNT(*) FROM candidates c WHERE ${accountShown('c.id')} AND (NOT EXISTS (SELECT 1 FROM candidate_profiles p WHERE p.candidate_id=c.id)
        OR NOT EXISTS (SELECT 1 FROM candidate_cvs v WHERE v.candidate_id=c.id))) AS needsSetup,
      (SELECT COUNT(*) FROM staff_tasks WHERE status<>'done' AND shelf IS NULL) AS openTasks,
      (SELECT COUNT(*) FROM staff_tasks WHERE status<>'done' AND due_on<?1 AND shelf IS NULL) AS overdueTasks,
      (SELECT COUNT(*) FROM support_messages WHERE reply IS NULL AND shelf IS NULL) AS supportWaiting,
      (SELECT COUNT(*) FROM public_enquiries WHERE workflow_status='new' AND spam_status<>'spam' AND shelf IS NULL) AS websiteWaiting,
      (SELECT COUNT(DISTINCT candidate_id) FROM matches WHERE created_at>=?2) AS activeCustomers`,
    todayInDublin(), dublinToUtc(crmNextDay(todayInDublin(), -29), 0, 0).toISOString()).first(),
    opsAppointments(db, range, pilot),
    // Where the jobs we applied for were found, and how many of those applications were answered: the days and the rule of the Pipeline, so a
    // bar of the graph opens exactly what it counts.
    list(`SELECT m.source AS name, COUNT(*) AS sent, COUNT(CASE WHEN ${repliedSql()} THEN 1 END) AS answered FROM applications a JOIN matches m ON m.id = a.match_id
      WHERE ${SENT_DAY} BETWEEN ? AND ? GROUP BY m.source ORDER BY sent DESC, name`, range.from, range.to),
  ]);
  const counts = Object.entries({ applications, interviews, offers, accounts, support, employerUpdates }).map(([kind, rows]) => [kind, opsHoursToDays(rows, days)]);
  counts.push(['leads', new Map(leads.map((row) => [row.day, row.total]))]);
  const daily = days.map(({ day }) => ({ day, ...Object.fromEntries(counts.map(([kind, totals]) => [kind, totals.get(day) || 0])) }));
  return json({ from: range.from, to: range.to, daily, cohort, snapshot, sources,
    bookingCount: appointments.bookings.length, scheduledInterviews: appointments.interviews.length });
}

async function opsEmployerInbox(db, query, pilot) {
  const before = query.get('before');
  const after = query.get('after');
  if ((before !== null || after !== null) && (!before || !Number.isFinite(Date.parse(before)) || !after || after.length > 512)) {
    fail(422, 'Choose a valid employer update page.');
  }
  const rows = await all(stmt(db, `WITH updates AS (
    SELECT 'update:'||u.id AS id,u.application_id AS applicationId,u.category,u.received_at AS createdAt,u.subject,u.sender
    FROM application_updates u
    UNION ALL
    SELECT 'mail:'||e.work_id||':'||e.provider_id,e.work_id,e.category,e.received_at,e.subject,NULL
    FROM job_mail_events e JOIN delegated_work d ON d.id=e.work_id JOIN candidates c ON c.id=d.candidate_id
    WHERE e.category IN ('recruiter-reply','interview','interview-rescheduled','interview-cancelled','assessment','offer','rejection')
      AND (?3 IS NULL OR (c.email=?3 AND json_extract(d.vacancy_json,'$.pilotBoard')=?4))
  )
  SELECT u.*,m.company,m.role,COALESCE(${CUSTOMER_NAME},c.email) AS customer
  FROM updates u JOIN applications a ON a.id=u.applicationId JOIN matches m ON m.id=a.match_id
  JOIN candidates c ON c.id=m.candidate_id ${CUSTOMER_NAME_JOINS}
  WHERE (?1 IS NULL OR u.createdAt<?1 OR (u.createdAt=?1 AND u.id>?2))
  ORDER BY u.createdAt DESC,u.id LIMIT 26`, before, after, pilot?.candidate || null, pilot?.board || null));
  const updates = rows.slice(0, 25);
  const last = updates.at(-1);
  return json({ updates, next: rows.length > 25 ? { before: last.createdAt, after: last.id } : null });
}
