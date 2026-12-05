function auditStaff(db, user, action, subjectId, at, afterWrite = false) {
  return stmt(db, `INSERT INTO staff_activity (actor_id, actor_email, action, subject_id, occurred_at)
    SELECT ?, ?, ?, ?, ? ${afterWrite ? 'WHERE changes() > 0' : ''}`, user.id, user.email, action, subjectId, at);
}

function legacyBookingAccounts(env) {
  return String(env.HIREBRIDGE_STAFF_EMAILS ?? '').split(',').map(cleanEmail).filter(Boolean);
}

async function operationsRole(env, user) {
  if (user.isOwner) return 'owner';
  if (isRetiredOperator(env, user.email)) return null;
  const restored = await stmt(env.DB, 'SELECT enabled FROM booking_access WHERE email = ?', user.email).first();
  const allowed = restored ? restored.enabled === 1 : legacyBookingAccounts(env).includes(user.email);
  return allowed ? 'bookings' : null;
}

async function listBookingAccess(env, owner) {
  const emails = new Map(legacyBookingAccounts(env).map((email) => [email, true]));
  const rows = await all(stmt(env.DB, 'SELECT email, enabled FROM booking_access'));
  for (const row of rows) emails.set(row.email, row.enabled === 1);
  emails.delete(owner.email);
  return json({ members: [...emails].filter(([email]) => !isRetiredOperator(env, email))
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([email, enabled]) => ({ email, enabled })) });
}

async function updateBookingAccess(request, env, owner) {
  const input = await readJson(request, 1024);
  const email = cleanEmail(input.email);
  if (!email || typeof input.enabled !== 'boolean') fail(422, 'Enter a valid email address and choose an access action.');
  if (email === owner.email || isRetiredOperator(env, email)) {
    fail(422, 'Access for this account is managed through the site settings.');
  }
  const db = env.DB;
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO booking_access (email, enabled, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at
      WHERE booking_access.enabled <> excluded.enabled`, email, input.enabled ? 1 : 0, at),
    auditStaff(db, owner, input.enabled ? 'Granted booking access' : 'Revoked booking access', email, at, true),
  ]);
  return json({ saved: true });
}

const ENQUIRY_STATES = new Map([
  ['new', 'Reopened website message'],
  ['replied', 'Marked website message replied'],
  ['closed', 'Closed website message'],
]);
const ENQUIRY_PAGE_SIZE = 50;

async function listEnquiries(db, query) {
  const state = query.get('status') || 'all';
  const afterDate = query.get('before');
  const afterId = query.get('after');
  if (state !== 'all' && !ENQUIRY_STATES.has(state)) fail(422, 'Choose a valid enquiry status.');
  if ((afterDate !== null || afterId !== null) &&
      (!afterDate || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(afterDate) ||
       !afterId || !/^[0-9a-f-]{36}$/i.test(afterId))) fail(422, 'Choose a valid message page.');
  const rows = await all(stmt(db, `SELECT id, reply_email AS email, message, created_at AS createdAt, workflow_status AS status, replied_by AS repliedBy, replied_at AS repliedAt,
    (SELECT thread_id FROM booking_mail b WHERE b.enquiry_id=public_enquiries.id AND b.kind='customer') AS replyThread
    FROM public_enquiries WHERE (? = 'all' OR workflow_status = ?)
    AND (? IS NULL OR created_at < ? OR (created_at = ? AND id > ?))
    ORDER BY created_at DESC, id LIMIT ?`, state, state, afterDate, afterDate, afterDate, afterId, ENQUIRY_PAGE_SIZE + 1));
  const enquiries = rows.slice(0, ENQUIRY_PAGE_SIZE);
  const last = enquiries.at(-1);
  return json({ enquiries, next: rows.length > ENQUIRY_PAGE_SIZE ? { before: last.createdAt, after: last.id } : null });
}

async function changeEnquiryState(request, db, user, id) {
  const { status, previousStatus } = await readJson(request, 1024);
  if (!ENQUIRY_STATES.has(status) || !ENQUIRY_STATES.has(previousStatus)) fail(422, 'Choose a valid enquiry status.');
  const [, , current] = await batch(db, [
    stmt(db, `UPDATE public_enquiries SET workflow_status = ?,
      replied_by=CASE WHEN ?='replied' THEN ? ELSE replied_by END,
      replied_at=CASE WHEN ?='replied' THEN ? ELSE replied_at END
      WHERE id = ? AND workflow_status = ? AND workflow_status <> ?`, status,status,user.email,status,now(),id,previousStatus,status),
    auditStaff(db, user, ENQUIRY_STATES.get(status), id, now(), true),
    stmt(db, 'SELECT workflow_status AS status FROM public_enquiries WHERE id = ?', id),
  ]);
  const saved = current.results?.[0];
  if (!saved) fail(404, 'This website message was removed.');
  if (saved.status !== status) fail(409, 'Another staff member updated this message. Refresh messages and try again.');
  return json(saved);
}

const STAFF_CANDIDATE_QUERY = `SELECT c.id AS candidateId, c.email, p.name, p.location,
  p.education_level AS educationLevel, p.target_roles AS targetRoles, p.skills,
  p.employment_preferences AS employmentPreferences, p.updated_at AS updatedAt,
  v.id AS cvId, v.filename AS cvFilename, v.bytes AS cvBytes, v.created_at AS cvCreatedAt
  FROM candidates c LEFT JOIN candidate_profiles p ON p.candidate_id = c.id
  LEFT JOIN candidate_cvs v ON v.candidate_id = c.id`;

function staffCandidateRecord({ candidateId, email, cvId, cvFilename, cvBytes, cvCreatedAt, ...profile }) {
  return {
    id: candidateId, email, profile: profile.updatedAt ? profile : null,
    cv: cvId ? { id: cvId, filename: cvFilename, bytes: cvBytes, createdAt: cvCreatedAt } : null,
  };
}

async function staffCandidates(db, query) {
  const keyword = field(query.get('q'), 'Candidate search', 160).toLowerCase();
  const offset = Number(query.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) fail(422, 'Choose a valid candidate page.');
  const size = 50;
  const rows = await all(stmt(db, `${STAFF_CANDIDATE_QUERY}
    WHERE instr(lower(c.email), ?1) > 0 OR instr(lower(coalesce(p.name, '')), ?1) > 0
    ORDER BY c.created_at DESC, c.id LIMIT ?2 OFFSET ?3`, keyword, size + 1, offset));
  return json({ candidates: rows.slice(0, size).map(staffCandidateRecord), nextOffset: rows.length > size ? offset + size : null });
}

async function staffCandidate(db, id) {
  const candidate = await stmt(db, STAFF_CANDIDATE_QUERY + ' WHERE c.id = ?', id).first();
  if (!candidate) fail(404, 'This candidate was not found.');
  const preferences = await getSearchPreferences(db, id);
  return json({ candidate: { ...staffCandidateRecord(candidate), preferences } });
}

async function addMatch(request, db, user) {
  const data = await readJson(request);
  const candidateId = field(data.candidateId, 'Candidate', 200, true);
  const company = field(data.company, 'Company', 160, true);
  const role = field(data.role, 'Role', 160, true);
  const location = field(data.location, 'Location', 160, true);
  const url = httpsUrl(data.url, 'Vacancy URL', true);
  const notes = field(data.notes, 'Notes', 1000);
  if (!await candidateExists(db, candidateId)) fail(404, 'This candidate was not found.');
  const id = crypto.randomUUID();
  const at = now();
  const [inserted] = await batch(db, [
    stmt(db, `INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
      WHERE NOT EXISTS (SELECT 1 FROM matches WHERE candidate_id = ?2 AND url = ?6)
      RETURNING id`, id, candidateId, company, role, location, url, notes, at),
    auditStaff(db, user, 'Match added', id, at, true),
  ]);
  if (!inserted.results?.length) fail(409, 'This job advert is already on this candidate’s shortlist. Find the existing match below.');
  return json({ match: await getMatch(db, id) }, 201);
}

async function recordApplication(request, db, user) {
  const data = await readJson(request);
  const matchId = field(data.matchId, 'Match', 200, true);
  const notes = field(data.notes, 'Notes', 1000);
  const evidenceUrl = httpsUrl(data.evidenceUrl, 'Evidence URL');
  const cvVersionId = field(data.cvVersionId, 'Approved CV version', 36);
  const today = todayInDublin();
  const submittedOn = field(data.submittedOn ?? today, 'Submission date', 10, true);
  calendarDate(submittedOn, 'Choose a valid submission date.');
  if (submittedOn > today) fail(422, 'Choose a submission date up to today.');
  const followUpOn = field(data.followUpOn, 'Follow-up date', 10);
  if (followUpOn) calendarDate(followUpOn, 'Choose a valid follow-up date.');
  const id = crypto.randomUUID();
  const timestamp = now();
  const [inserted] = await batch(db, [
    stmt(db, `INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, cv_version_id, follow_up_on)
      SELECT ?, m.id, 'submitted', ?, ?, ?, ?, ?, v.id, ? FROM matches m
      LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id AND v.match_id = m.id AND v.candidate_id = m.candidate_id
      WHERE m.id = ? AND m.decision = 'approved' AND COALESCE(m.review_cv_id, '') = ?
        AND (m.review_cv_id IS NULL OR v.id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM applications a JOIN matches existing ON existing.id = a.match_id
          WHERE existing.candidate_id = m.candidate_id AND existing.url = m.url)
      ON CONFLICT(match_id) DO NOTHING RETURNING id`, id, notes, evidenceUrl, timestamp, timestamp, submittedOn, followUpOn || null, matchId, cvVersionId),
    auditStaff(db, user, 'Application recorded', id, timestamp, true),
  ]);
  if (inserted.results?.length) return json({ application: await getApplication(db, id) }, 201);

  const match = await getMatch(db, matchId);
  if (!match) fail(404, 'This match was not found.');
  if (match.decision !== 'approved') fail(409, 'The candidate must approve this match before an application can be recorded.');
  if ((match.reviewCvId || '') !== cvVersionId) fail(409, 'Choose the exact CV approved for this job.');
  fail(409, 'An application is already recorded for this job advert. Find it in the candidate’s applications.');
}

async function updateApplication(request, db, user, id) {
  const data = await readJson(request);
  if (!APPLICATION_STATUSES.has(data.status)) fail(422, 'Choose a valid application status.');
  const notes = 'notes' in data ? field(data.notes, 'Notes', 1000) : null;
  const evidenceUrl = 'evidenceUrl' in data ? httpsUrl(data.evidenceUrl, 'Evidence URL') : null;
  const followUpOn = data.followUpOn === undefined ? null : field(data.followUpOn, 'Follow-up date', 10);
  if (followUpOn) calendarDate(followUpOn, 'Choose a valid follow-up date.');
  const previous = field(data.previousUpdatedAt, 'Previous update', 24, true);
  const previousTime = Date.parse(previous);
  if (!Number.isFinite(previousTime) || new Date(previousTime).toISOString() !== previous) {
    fail(422, 'Select Refresh candidate to get the current application before updating it.');
  }
  // Each save advances the comparison token, including writes in the same millisecond.
  const at = new Date(Math.max(Date.now(), previousTime + 1)).toISOString();
  const [updated, , current] = await batch(db, [
    stmt(db, `UPDATE applications SET status = ?1, notes = coalesce(?2, notes),
      evidence_url = coalesce(?3, evidence_url), updated_at = ?4,
      follow_up_on = CASE WHEN ?6 IS NULL THEN follow_up_on ELSE nullif(?6, '') END,
      first_interview_at = CASE WHEN ?1 = 'interview' THEN coalesce(first_interview_at, ?4) ELSE first_interview_at END,
      first_offer_at = CASE WHEN ?1 = 'offer' THEN coalesce(first_offer_at, ?4) ELSE first_offer_at END
      WHERE id = ?5 AND updated_at = ?7 RETURNING id`, data.status, notes, evidenceUrl, at, id, followUpOn, previous),
    auditStaff(db, user, 'Application updated', id, at, true),
    stmt(db, `SELECT ${APPLICATION_COLUMNS} ${APPLICATION_SOURCE} WHERE a.id = ?`, id),
  ]);
  const application = current.results?.[0];
  if (!application) fail(404, 'This application was not found.');
  if (!updated.results?.length) fail(409, 'This application changed. Select Refresh candidate before trying again.');
  return json({ application });
}

const STAFF_SUPPORT_PAGE_SIZE = 50;

async function staffSupport(db, query) {
  const before = query.get('before');
  const after = query.get('after');
  if ((before !== null || after !== null) && (!before || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before) ||
      !after || after.length > 200)) fail(422, 'Choose a valid support message page.');
  const rows = await all(stmt(db, `SELECT s.id, s.candidate_id AS candidateId, c.email, s.message,
      s.created_at AS createdAt, s.reply, s.replied_at AS repliedAt
    FROM support_messages s JOIN candidates c ON c.id = s.candidate_id
    WHERE (?1 IS NULL OR s.created_at < ?1 OR (s.created_at = ?1 AND s.id > ?2))
    ORDER BY s.created_at DESC, s.id LIMIT ?3`, before, after, STAFF_SUPPORT_PAGE_SIZE + 1));
  const messages = rows.slice(0, STAFF_SUPPORT_PAGE_SIZE).map(message=>{
    if(message.reply) return message;
    const complaint=/\b(?:refund|complaint|charged|chargeback|cancel my plan)\b/i.test(message.message);
    return {...message,reviewKind:complaint?'Complaint or billing decision':'Needs a founder reply',
      suggestedReply:complaint
        ? 'Thanks for telling us what happened. The GradHarbour team will review your request and follow up here with the next step.'
        : 'Thanks for getting in touch. The GradHarbour team will look into your request and follow up here.'};
  });
  const last = messages.at(-1);
  return json({ messages, next: rows.length > STAFF_SUPPORT_PAGE_SIZE ? { before: last.createdAt, after: last.id } : null });
}

async function staffSupportReplies(db, id, query) {
  const before = query.get('before');
  const cursor = before === null ? null : Number(before);
  if (before !== null && (!Number.isSafeInteger(cursor) || cursor < 1)) fail(422, 'Choose a valid support reply page.');
  const rows = await all(stmt(db, `SELECT id, reply, created_at AS createdAt, actor_email AS actorEmail
    FROM support_replies WHERE message_id = ?1 AND (?2 IS NULL OR id < ?2)
    ORDER BY id DESC LIMIT ?3`, id, cursor, STAFF_SUPPORT_PAGE_SIZE + 1));
  if (!rows.length && before === null) {
    const message = await stmt(db, `SELECT reply, COALESCE(replied_at, created_at) AS createdAt
      FROM support_messages WHERE id = ?`, id).first();
    if (!message) fail(404, 'This support message was not found.');
    return json({ replies: message.reply ? [message] : [], next: null });
  }
  const replies = rows.slice(0, STAFF_SUPPORT_PAGE_SIZE);
  return json({ replies, next: rows.length > STAFF_SUPPORT_PAGE_SIZE ? replies.at(-1).id : null });
}

async function replySupport(request, db, user, id) {
  const data = await readJson(request);
  const reply = field(data.reply, 'Reply', 2000, true);
  const at = now();
  const [, , , , saved] = await batch(db, [
    stmt(db, `INSERT INTO support_replies (message_id, reply, created_at)
      SELECT id, reply, COALESCE(replied_at, created_at) FROM support_messages
      WHERE id = ? AND reply IS NOT NULL AND reply <> ?
        AND NOT EXISTS (SELECT 1 FROM support_replies WHERE message_id = ?)`, id, reply, id),
    stmt(db, `UPDATE support_messages SET reply = ?, replied_at = ? WHERE id = ?
      AND (reply IS NULL OR reply <> ?)`, reply, at, id, reply),
    auditStaff(db, user, 'Support reply sent', id, at, true),
    stmt(db, `INSERT INTO support_replies (message_id, reply, created_at, actor_email)
      SELECT id, ?, ?, ? FROM support_messages WHERE id = ? AND changes() > 0`, reply, at, user.email, id),
    stmt(db, `SELECT s.id, s.candidate_id AS candidateId, s.message, s.created_at AS createdAt,
      s.reply, s.replied_at AS repliedAt, c.email FROM support_messages s
      JOIN candidates c ON c.id = s.candidate_id WHERE s.id = ?`, id),
  ]);
  const message = saved.results?.[0];
  if (!message) fail(404, 'This support message was not found.');
  return json({ message });
}

async function staffRoute(request, env, url, user) {
  const { DB } = env;
  const { pathname, searchParams } = url;
  const method = request.method;
  if (pathname === '/api/staff/access') {
    if (method === 'GET') return listBookingAccess(env, user);
    if (method === 'PUT') return updateBookingAccess(request, env, user);
    fail(405, 'Use GET or PUT to manage booking access.');
  }
  if (pathname === '/api/staff/candidates' && method === 'GET') return staffCandidates(DB, searchParams);
  const funnelResponse = await staffFunnelRoute(request, env, url, user);
  if (funnelResponse) return funnelResponse;
  const servicesResponse = await staffServicesRoute(request, env, url, user);
  if (servicesResponse) return servicesResponse;
  const candidate = pathname.match(/^\/api\/staff\/candidates\/([^/]+)$/);
  if (candidate && method === 'GET') return staffCandidate(DB, decodePath(candidate[1]));
  if (pathname === '/api/staff/contact' && method === 'GET') return listEnquiries(DB, searchParams);
  const enquiry = pathname.match(/^\/api\/staff\/contact\/([^/]+)$/);
  if (enquiry && method === 'PATCH') return changeEnquiryState(request, DB, user, decodePath(enquiry[1]));
  if (enquiry && method === 'DELETE') {
    const id = decodePath(enquiry[1]);
    await batch(DB, [
      stmt(DB, 'DELETE FROM public_enquiries WHERE id = ?', id),
      auditStaff(DB, user, 'Deleted website message', id, now(), true),
    ]);
    return new Response(null, { status: 204 });
  }
  // Fit check leads: reached only by the primary owner (see the owner check in worker.mjs).
  if (pathname === '/api/staff/leads' && method === 'GET') return staffLeads(DB, searchParams);
  const lead = pathname.match(/^\/api\/staff\/leads\/([^/]+)$/);
  if (lead && method === 'PATCH') return changeLeadStatus(request, DB, user, decodePath(lead[1]));
  if (pathname === '/api/staff/cv-cleanup' && method === 'POST') return json(await flushCvCleanup(env));
  if (pathname === '/api/staff/support' && method === 'GET') return staffSupport(DB, searchParams);
  if (pathname === '/api/staff/activity' && method === 'GET') {
    return json({ activity: await all(stmt(DB, `SELECT actor_email AS actorEmail, action,
      subject_id AS subjectId, occurred_at AS occurredAt FROM staff_activity ORDER BY id DESC LIMIT 50`)) });
  }
  if (pathname === '/api/staff/matches' && method === 'POST') return addMatch(request, DB, user);
  if (pathname === '/api/staff/applications' && method === 'POST') return recordApplication(request, DB, user);
  const tailored = pathname.match(/^\/api\/staff\/matches\/([^/]+)\/cv$/);
  if (tailored && method === 'POST') return saveTailoredCv(request, env, user, decodePath(tailored[1]));

  const cv = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/cv\/([^/]+)$/);
  if (cv && method === 'GET') {
    const cvId = decodePath(cv[2]);
    const file = await downloadCv(env, decodePath(cv[1]), cvId);
    await run(auditStaff(DB, user, 'CV downloaded', cvId, now()));
    return file;
  }

  const support = pathname.match(/^\/api\/staff\/support\/([^/]+)$/);
  if (support && method === 'PATCH') return replySupport(request, DB, user, decodePath(support[1]));
  if (support && method === 'GET') return staffSupportReplies(DB, decodePath(support[1]), searchParams);

  const app = pathname.match(/^\/api\/staff\/applications\/([^/]+)$/);
  if (app && method === 'PATCH') return updateApplication(request, DB, user, decodePath(app[1]));

  if (method === 'GET' && (pathname === '/api/staff/matches' || pathname === '/api/staff/applications')) {
    const candidateId = field(searchParams.get('candidateId'), 'Candidate', 200, true);
    if (!await candidateExists(DB, candidateId)) fail(404, 'This candidate was not found.');
    return pathname.endsWith('/matches')
      ? json({ matches: await listMatches(DB, candidateId) })
      : applicationPage(DB, candidateId, searchParams);
  }
  fail(404, 'This page was not found.');
}
