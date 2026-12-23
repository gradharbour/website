const PROFILE_FIELDS = [
  ['name', 'Name', 120, true],
  ['location', 'Location', 160],
  ['educationLevel', 'Education', 160],
  ['targetRoles', 'Target roles', 400, true],
  ['skills', 'Skills', 1000],
  ['employmentPreferences', 'Employment preferences', 800],
];
const PROFILE_COLUMNS = `name, location, education_level AS educationLevel, target_roles AS targetRoles,
  skills, employment_preferences AS employmentPreferences, updated_at AS updatedAt`;
const MATCH_COLUMNS = `id, candidate_id AS candidateId, company, role, location, url, notes, decision, created_at AS createdAt,
  decided_at AS decidedAt, withdrawn_at AS withdrawnAt, review_cv_id AS reviewCvId, closed_at AS closedAt`;
// Which score a tailored CV carries (migration 0022). CVs stored before it have no kind: the engine's CVs (ids
// starting auto-) carry the share of the employer's requirements found, and agents' CVs the ATS Hound score.
const cvAtsKind = (v) => `COALESCE(${v}.ats_kind, CASE WHEN ${v}.ats_score IS NULL THEN NULL WHEN ${v}.id LIKE 'auto-%' THEN 'requirements' ELSE 'ats-hound' END)`;
const APPLICATION_COLUMNS = `a.id, a.match_id AS matchId, m.company, m.role, m.location, m.url,
  a.status, a.notes, a.evidence_url AS evidenceUrl, a.created_at AS createdAt, a.updated_at AS updatedAt,
  COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS submittedOn, a.follow_up_on AS followUpOn,
  a.cv_version_id AS cvVersionId, v.filename AS cvFilename, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind,
  a.cover_letter AS coverLetter,
  CASE WHEN EXISTS (SELECT 1 FROM automation_state sa WHERE sa.key = 'applydesk-self-applied:' || a.match_id) THEN 'customer' ELSE 'team' END AS appliedBy`;
// appliedBy: 'customer' when the person applied on their own and Apply Desk recorded it (agents.mjs, QA G14), else 'team'.
const APPLICATION_SOURCE = 'FROM applications a JOIN matches m ON a.match_id = m.id LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id';
const APPLICATION_STATUSES = new Set(['submitted', 'interview', 'offer', 'rejected', 'withdrawn']);

const getProfile = (db, id) => stmt(db, `SELECT ${PROFILE_COLUMNS} FROM candidate_profiles WHERE candidate_id = ?`, id).first();
const getMatch = (db, id) => stmt(db, `SELECT ${MATCH_COLUMNS} FROM matches WHERE id = ?`, id).first();
// customer: the customer's own list leaves out open roles the team has not prepared yet (no tailored CV, nothing decided or
// applied) and roles Apply Desk dropped as a duplicate (audit 17 Dec 2026): they showed as roles with no CV.
const listMatches = (db, id, { customer = false } = {}) => all(stmt(db, `SELECT ${MATCH_COLUMNS},
  (SELECT filename FROM application_cv_versions v WHERE v.id = matches.review_cv_id) AS reviewCvFilename,
  EXISTS(SELECT 1 FROM applications a WHERE a.match_id = matches.id) AS applicationRecorded
  FROM matches WHERE candidate_id = ?1 AND (?2 = 0 OR decision <> 'pending' OR closed_at IS NOT NULL OR EXISTS (SELECT 1 FROM applications a WHERE a.match_id = matches.id)
    OR (review_cv_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = matches.id AND q.state = 'closed' AND q.note LIKE 'Dropped:%')))
  ORDER BY (decision = 'pending') DESC, created_at DESC, id`, id, customer ? 1 : 0));
const getApplication = (db, id) => stmt(db, `SELECT ${APPLICATION_COLUMNS} ${APPLICATION_SOURCE} WHERE a.id = ?`, id).first();

const candidateExists = (db, id) => stmt(db, 'SELECT id FROM candidates WHERE id = ?', id).first();

async function updateProfile(request, db, user) {
  const data = await readJson(request);
  const values = PROFILE_FIELDS.map(([key, label, limit, required]) => field(data[key], label, limit, required));
  const updatedAt = now();
  await batch(db, [ensureCandidate(db, user), stmt(db, `INSERT INTO candidate_profiles
    (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(candidate_id) DO UPDATE SET name = excluded.name, location = excluded.location,
      education_level = excluded.education_level, target_roles = excluded.target_roles, skills = excluded.skills,
      employment_preferences = excluded.employment_preferences, updated_at = excluded.updated_at`,
    user.id, ...values, updatedAt)]);
  return json({ profile: await getProfile(db, user.id) });
}

async function decideMatch(request, db, user, matchId, retired) {
  const data = await readJson(request);
  const { decision } = data;
  if (retired && decision !== 'withdraw') fail(403, 'Contact GradHarbour for help with this account.');
  if (decision === 'withdraw') {
    const at = now();
    // The Apply queue row closes in the same batch (QA 23 Dec 2026: it stayed on Ready to apply and the team could still apply).
    // It asks only that the role is stopped, so pressing Stop again also closes a row that was left open before this.
    const [stopped] = await batch(db, [
      stmt(db, `UPDATE matches SET decision = 'declined', decided_at = ?, withdrawn_at = ?
        WHERE id = ? AND candidate_id = ? AND decision = 'approved'
        AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?)
        RETURNING ${MATCH_COLUMNS}`, at, at, matchId, user.id, matchId),
      trackActivity(db, 'customer', user, 'Customer stopped the application', matchId, at, { candidateId: user.id, afterWrite: true }),
      stmt(db, `UPDATE applydesk_queue SET state = 'closed', taken_by = NULL, taken_at = NULL, note = ?1, state_at = ?2, updated_at = ?2
        WHERE match_id = ?3 AND state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer')
          AND EXISTS (SELECT 1 FROM matches WHERE id = ?3 AND candidate_id = ?4 AND withdrawn_at IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?3)`, APPLYDESK_STOPPED_NOTE, at, matchId, user.id),
      stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1 WHERE status <> 'done'
        AND id = (SELECT task_id FROM applydesk_queue WHERE match_id = ?2 AND candidate_id = ?3 AND state = 'closed')`, at, matchId, user.id),
    ]);
    const match = stopped.results?.[0];
    if (match) return json({ match });
    const saved = await stmt(db, `SELECT ${MATCH_COLUMNS} FROM matches WHERE id = ? AND candidate_id = ?`, matchId, user.id).first();
    if (!saved) fail(404, 'This match was not found.');
    if (saved.withdrawnAt) return json({ match: saved });
    fail(409, 'You can stop an application only while our team is preparing it.');
  }
  if (decision !== 'approved' && decision !== 'declined') fail(422, 'Our team decides on roles for you. You can only stop an application.');
  // The team decides every role (Apply Desk > Ready to decide); the customer's own approve or decline is refused. Stopping an application stays.
  fail(409, 'Our team decides on roles for you.');
}

// The one rule for approving or declining a role (the Apply Desk team, applydeskTeamDecide): the CV version must be the one
// under review, the job must still be open, and only the first decision counts. won is false when the same decision
// was already recorded (nothing changed); a different earlier decision, a stale CV or a closed job fail.
// audit: (at) -> the audit statements, each written only when the one before it was, and after them anything else to save with the decision.
async function applyMatchDecision(db, candidateId, matchId, decision, versionId, decidedBy, audit = null) {
  const at = now();
  // One batch: the decision, its audit rows (only if the decision was won) and the queue row move together.
  const [updated] = await batch(db, [
    stmt(db, `UPDATE matches SET decision = ?, decided_at = ?
      WHERE id = ? AND candidate_id = ? AND decision = 'pending' AND closed_at IS NULL
        AND (? = 'declined' OR COALESCE(review_cv_id, '') = ?) RETURNING ${MATCH_COLUMNS}`,
      decision, at, matchId, candidateId, decision, versionId),
    ...(audit ? audit(at) : []),
    stmt(db, `UPDATE applydesk_queue SET state = CASE WHEN ?1 = 'declined' THEN 'closed' WHEN reason IS NOT NULL THEN 'needs-person' ELSE 'ready-to-apply' END,
        decided_by = ?2, decided_at = ?3, state_at = ?3, updated_at = ?3
      WHERE match_id = ?4 AND state = 'ready-to-decide'
        AND EXISTS (SELECT 1 FROM matches WHERE id = ?4 AND decision = ?1 AND decided_at = ?3)`, decision, decidedBy, at, matchId),
  ]);
  const match = updated.results?.[0];
  if (match) return { match, won: true };

  const saved = await stmt(db, `SELECT ${MATCH_COLUMNS} FROM matches WHERE id = ? AND candidate_id = ?`,
    matchId, candidateId).first();
  if (!saved) fail(404, 'This match was not found.');
  if (saved.closedAt && saved.decision === 'pending') fail(409, 'This job closed before we applied, so there is nothing to decide.');
  if (decision === 'approved' && (saved.reviewCvId || '') !== versionId) fail(409, 'The tailored CV changed. Reload and review the current version.');
  if (saved.decision !== decision) fail(409, 'A decision has already been recorded for this match.');
  return { match: saved, won: false };
}

const dublinDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' });

const dublinOffset = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', timeZoneName: 'shortOffset' });

// Kept once worked out: a report run asks for the same few days for every customer, and the answer for a day never changes.
const dublinMidnights = new Map();
function dublinMidnight(day) {
  if (!dublinMidnights.has(day)) {
    if (dublinMidnights.size >= 200) dublinMidnights.clear();
    dublinMidnights.set(day, dublinMidnightOf(day));
  }
  return dublinMidnights.get(day);
}
function dublinMidnightOf(day) {
  const instant = new Date(day + 'T00:00:00.000Z');
  const gmt = dublinOffset.formatToParts(instant).find(({ type }) => type === 'timeZoneName').value;
  if (gmt === 'GMT') return instant.toISOString();
  const [hours, minutes = 0, seconds = 0] = gmt.slice(4).split(':').map(Number);
  const sign = gmt[3] === '-' ? -1 : 1;
  const offsetMs = sign * (hours * 3600 + minutes * 60 + seconds) * 1000;
  return new Date(instant.valueOf() - offsetMs).toISOString();
}

// The Irish day only changes on a whole UTC hour, so each hour is worked out once: a report run asks for the day of thousands of dates.
const dublinDays = new Map();
function todayInDublin(ms = Date.now()) {
  const hour = Math.floor(ms / 3600000);
  if (!dublinDays.has(hour)) {
    if (dublinDays.size >= 2000) dublinDays.clear();
    const parts = Object.fromEntries(dublinDate.formatToParts(new Date(ms)).map(({ type, value }) => [type, value]));
    dublinDays.set(hour, parts.year + '-' + parts.month + '-' + parts.day);
  }
  return dublinDays.get(hour);
}

function calendarDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(422, label);
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) fail(422, label);
  return date;
}

async function weeklyReport(db, candidateId, params) {
  const today = todayInDublin();
  const starts = calendarDate(params.get('week') || today, 'Choose a valid report date.');
  starts.setUTCDate(starts.getUTCDate() - (starts.getUTCDay() + 6) % 7);
  const weekStart = starts.toISOString().slice(0, 10);
  const weekEnd = new Date(starts.valueOf() + 7 * 86_400_000).toISOString().slice(0, 10);
  const submittedDate = 'COALESCE(a.submitted_on, substr(a.created_at, 1, 10))';
  if (![weekStart, weekEnd].every(day => /^\d{4}-\d{2}-\d{2}$/.test(day))) fail(422, 'Choose a valid report date.');
  const firstInstant = dublinMidnight(weekStart);
  const nextInstant = dublinMidnight(weekEnd);
  const [counts, submissions] = await Promise.all([
    stmt(db, `WITH known_decisions AS (
      SELECT match_id, decision FROM match_decision_events
        WHERE candidate_id = ?1 AND occurred_at >= ?2 AND occurred_at < ?3
      UNION
      SELECT m.id, CASE WHEN m.withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE m.decision END
        FROM matches m WHERE m.candidate_id = ?1 AND m.decision IN ('approved', 'declined')
        AND COALESCE(m.withdrawn_at, m.decided_at) >= ?2 AND COALESCE(m.withdrawn_at, m.decided_at) < ?3
        AND NOT EXISTS (SELECT 1 FROM match_decision_events e WHERE e.match_id = m.id)
    ) SELECT
      (SELECT count(*) FROM matches WHERE candidate_id = ?1 AND created_at >= ?2 AND created_at < ?3) AS matched,
      (SELECT count(*) FROM known_decisions WHERE decision = 'approved') AS approved,
      (SELECT count(*) FROM known_decisions WHERE decision = 'declined') AS declined,
      (SELECT count(*) FROM known_decisions WHERE decision = 'withdrawn') AS withdrawn,
      (SELECT count(*) FROM applications a JOIN matches m ON a.match_id = m.id WHERE m.candidate_id = ?1) AS total,
      (SELECT count(*) FROM applications a JOIN matches m ON a.match_id = m.id WHERE m.candidate_id = ?1 AND a.status = 'interview') AS atInterview,
      (SELECT count(*) FROM applications a JOIN matches m ON a.match_id = m.id WHERE m.candidate_id = ?1 AND ${submittedDate} = ?4) AS today`,
      candidateId, firstInstant, nextInstant, today).first(),
    all(stmt(db, `SELECT ${submittedDate} AS day, count(*) AS submitted
      FROM applications a JOIN matches m ON a.match_id = m.id WHERE m.candidate_id = ?
      AND ${submittedDate} >= ? AND ${submittedDate} < ? GROUP BY day`, candidateId, weekStart, weekEnd)),
  ]);
  const totalsByDay = new Map(submissions.map(({ day, submitted }) => [day, submitted]));
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(starts.valueOf() + index * 86_400_000).toISOString().slice(0, 10);
    return { date, submitted: totalsByDay.get(date) || 0 };
  });
  const submitted = days.reduce((sum, day) => sum + day.submitted, 0);
  return json({ report: { weekStart, weekEnd, currentDate: today, counts: { ...counts, submitted }, days } });
}

// A help message from the dashboard. Two routine questions get an automatic answer (jobRoutineSupport); anything else,
// refund requests included, goes to the team: it waits in the Operations support inbox and, when form alerts are on,
// the team gets an email (crmSupportAlertJob). The answer says which happened, so the customer knows a person will reply.
async function saveSupport(request, db, user, env = null) {
  const data = await readJson(request);
  const message = field(data.message, 'Message', 2000, true);
  if (applydeskLooksLikeCode(message)) fail(422, APPLYDESK_NO_CODES_IN_MESSAGES);
  const id=crypto.randomUUID();
  const at=now();
  const reply=await jobRoutineSupport(db,user.id,message);
  const writes=[ensureCandidate(db,user),stmt(db,'INSERT INTO support_messages(id,candidate_id,message,created_at,reply,replied_at) VALUES (?,?,?,?,?,?)',
    id,user.id,message,at,reply,reply?at:null)];
  if (reply) writes.push(stmt(db,'INSERT INTO support_replies(message_id,reply,created_at) VALUES (?,?,?)',id,reply,at));
  const alert = !reply && env ? await crmSupportAlertJob(env, id, at) : null;
  if (alert) writes.push(alert);
  await batch(db,writes);
  return json({ saved: true, answered: Boolean(reply), toTeam: !reply, refund: !reply && SUPPORT_REFUND_PATTERN.test(message) }, 201);
}
