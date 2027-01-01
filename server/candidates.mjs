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
// appliedBy: 'customer' when the person applied on their own and ApplyJet recorded it (agents.mjs, QA G14), else 'team'.
const APPLICATION_SOURCE = 'FROM applications a JOIN matches m ON a.match_id = m.id LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id';
const APPLICATION_STATUSES = new Set(['submitted', 'interview', 'offer', 'rejected', 'withdrawn']);

const getProfile = (db, id) => stmt(db, `SELECT ${PROFILE_COLUMNS} FROM candidate_profiles WHERE candidate_id = ?`, id).first();
const getMatch = (db, id) => stmt(db, `SELECT ${MATCH_COLUMNS} FROM matches WHERE id = ?`, id).first();
const listMatches = (db, id) => all(stmt(db, `SELECT ${MATCH_COLUMNS},
  (SELECT filename FROM application_cv_versions v WHERE v.id = matches.review_cv_id) AS reviewCvFilename,
  EXISTS(SELECT 1 FROM applications a WHERE a.match_id = matches.id) AS applicationRecorded
  FROM matches WHERE candidate_id = ? ORDER BY (decision = 'pending') DESC, created_at DESC, id`, id));
const getApplication = (db, id) => stmt(db, `SELECT ${APPLICATION_COLUMNS} ${APPLICATION_SOURCE} WHERE a.id = ?`, id).first();

const candidateExists = (db, id) => stmt(db, 'SELECT id FROM candidates WHERE id = ?', id).first();

// What a decision writes, for one batch: the decision, its audit rows (only if the decision was won) and the queue row move together. An approval may come in with a new version (cvFormatApprove).
const matchDecisionWrites = (db, { candidateId, matchId, decision, versionId, decidedBy, at }, audit = null) => [
  stmt(db, `UPDATE matches SET decision = ?, decided_at = ?
    WHERE id = ? AND candidate_id = ? AND decision = 'pending' AND closed_at IS NULL
      AND (? = 'declined' OR COALESCE(review_cv_id, '') = ?) RETURNING ${MATCH_COLUMNS}`,
    decision, at, matchId, candidateId, decision, versionId),
  ...(audit ? audit(at) : []),
  stmt(db, `UPDATE applydesk_queue SET state = CASE WHEN ?1 = 'declined' THEN 'closed' WHEN reason IS NOT NULL THEN 'needs-person' ELSE 'ready-to-apply' END,
      decided_by = ?2, decided_at = ?3, state_at = ?3, updated_at = ?3
    WHERE match_id = ?4 AND state = 'ready-to-decide'
      AND EXISTS (SELECT 1 FROM matches WHERE id = ?4 AND decision = ?1 AND decided_at = ?3)`, decision, decidedBy, at, matchId),
];
// The one rule for approving or declining a role (the ApplyJet team, applydeskTeamDecide): the CV version must be the one
// under review, the job must still be open, and only the first decision counts. won is false when the same decision
// was already recorded (nothing changed); a different earlier decision, a stale CV or a closed job fail.
// audit: (at) -> the audit statements, each written only when the one before it was, and after them anything else to save with the decision.
async function applyMatchDecision(db, candidateId, matchId, decision, versionId, decidedBy, audit = null) {
  const [updated] = await batch(db, matchDecisionWrites(db, { candidateId, matchId, decision, versionId, decidedBy, at: now() }, audit));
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

// A help message from the dashboard. Two routine questions get an automatic answer (jobRoutineSupport); anything else,
// refund requests included, goes to the team: it waits in the Operations support inbox and, when form alerts are on,
// the team gets an email (crmSupportAlertJob). The answer says which happened, so the customer knows a person will reply.
async function saveSupport(request, db, user, env = null) {
  const data = await readJson(request);
  const message = field(data.message, 'Message', 2000, true);
  if (applydeskLooksLikeCode(message)) fail(422, APPLYDESK_NO_CODES_IN_MESSAGES);
  const about=await customerAbout(db,user,data.matchId);
  const id=crypto.randomUUID();
  const at=now();
  const reply=await jobRoutineSupport(db,user.id,message);
  const writes=[ensureCandidate(db,user),stmt(db,'INSERT INTO support_messages(id,candidate_id,message,created_at,reply,replied_at,match_id) VALUES (?,?,?,?,?,?,?)',
    id,user.id,about?'About '+about.name+'\n'+message:message,at,reply,reply?at:null,about?.id??null)];
  if (reply) writes.push(stmt(db,'INSERT INTO support_replies(message_id,reply,created_at) VALUES (?,?,?)',id,reply,at));
  const alert = !reply && env ? await crmSupportAlertJob(env, id, at) : null;
  if (alert) writes.push(alert);
  await batch(db,writes);
  return json({ saved: true, answered: Boolean(reply), toTeam: !reply, refund: !reply && SUPPORT_REFUND_PATTERN.test(message) }, 201);
}
