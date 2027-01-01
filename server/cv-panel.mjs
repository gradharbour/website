// The score of a tailored CV as the team reads it: the number, and its parts when the tool sent them (agentAtsReport, agents.mjs). An
// older CV has only the number, and then every part is null: a missing part is never shown as a bad one. For the team only.
function cvPanelScore(score, detailJson, missingJson = null) {
  const detail = jsonOr(detailJson, null), missing = jsonOr(missingJson, null);
  const part = (name) => detail?.[name] ?? null;
  return { score: score ?? null, goal: part('goal'), scorer: part('scorer'), rules: part('rules'), writer: part('writer'), keywords: part('keywords'), technical: part('technical'), title: part('title'), pages: part('pages'),
    matched: part('matched'), missing: Array.isArray(missing) ? missing : null, checks: part('checks') };
}

// The goal and the lowest ATS Hound score of a customer, from the settings for all (engineShared) and their own. The other scorer has fixed limits
// (dist/staff-scores.js).
function cvLimits(shared, ownText) {
  const settings = engineMerge(shared, engineParse(ownText));
  return { goal: settings['resume.limits.aim'], lowest: settings['resume.limits.ats'] };
}
// Those of many customers, as a map by id: one read in the batch of the caller (list of readTogether).
const cvLimitsFor = (list, ids) => engineSavedFor(list, ids, cvLimits);
// What the settings of many customers come to: read(shared, ownText) for each of them, in one read.
async function engineSavedFor(list, ids, read) {
  const rows = await list(`SELECT '' AS id, value AS saved FROM crm_settings WHERE key = 'engine' UNION ALL
    SELECT candidate_id, settings_json FROM engine_settings WHERE candidate_id IN (SELECT value FROM json_each(?1))`, JSON.stringify([...new Set(ids)]));
  const saved = new Map(rows.map((row) => [row.id, row.saved])), shared = engineShared(saved.get(''));
  return new Map([...new Set(ids)].map((id) => [id, read(shared, saved.get(id))]));
}

// ---------- One tailored CV and everything around it ----------
//   GET /api/staff/cvs/:id        the CV, its role, its score with the parts, the other versions and what stops a new one (dist/staff-cv-panel.js)
//   GET /api/staff/cvs/:id/word   its Word copy
//   GET /api/staff/cvs/:id/letter.docx, /letter.pdf   the cover letter as a file (cv-papers.mjs)
//   GET /api/staff/cvs/:id/words, POST .../edit       its words, and a new version with changed words (cv-papers.mjs)
//   GET /api/staff/cvs/:id/layout, POST .../layout, POST .../files/word|pdf|html|tex   its margins, font and the rest (cv-layout.mjs)
// Whoever may work on its role ('apply', staffNeed in staff.mjs and applyGate in apply-level.mjs). A CV of a customer whose data is being deleted is not there any more.
const CV_PANEL_PARTS = [['technical', 'Technical skills'], ['abilities', 'Abilities'], ['other', 'Other words']];
const CV_PANEL_KEPT = 'NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = v.candidate_id)';

// What the tool checked, in one list. The job title, the degree and the wording have a place of their own in the report and come first,
// unless the tool sent a check of the same name. A name nobody here knows is passed on as it came.
function cvPanelChecks(detail) {
  const sent = Array.isArray(detail?.checks) ? detail.checks : [];
  const own = detail ? [
    detail.title && { name: 'title', ok: detail.title.inCv, note: detail.title.detected },
    detail.degree && { name: 'degree', ok: detail.degree.ok, note: detail.degree.note },
    Number.isInteger(detail.humanize) && { name: 'wording', ok: !detail.humanize, note: detail.humanize ? detail.humanize + (detail.humanize === 1 ? ' phrase' : ' phrases') + ' to rewrite' : null }] : [];
  return [...own.filter((check) => check && !sent.some((item) => item.name === check.name)), ...sent];
}

// Why a new CV cannot be asked for, in the words the order itself would answer with (engineOrder, engine-staff.mjs), or null.
function cvPanelNo(row, person) {
  const why = engineStop(person);
  return why ? ENGINE_NO[why] : cvRoleNo(row);
}
// Why this role takes no new version of its CV now, whoever makes it, or null.
function cvRoleNo(row) {
  if (row.sent) return 'This role is already applied for. What was sent stays as it is.';
  if (row.closedAt || row.queue === 'closed') return 'This job is closed.';
  if (row.decision === 'declined') return 'The team declined this role.';
  return row.decision === 'approved' && holds(row) ? row.taken_by + ' is working on this role now.' : null;
}

async function cvPanel(env, id, some = false) {
  const { one, list } = readTogether(env.DB);
  const mine = '(SELECT candidate_id FROM application_cv_versions WHERE id = ?1)', role = '(SELECT match_id FROM application_cv_versions WHERE id = ?1)';
  const [row, versions, own, order, failed, person, contacts, shared, settings] = await Promise.all([
    one(`SELECT v.id, v.filename, v.created_at AS createdAt, v.bytes, v.docx_filename AS wordName, v.docx_bytes AS wordBytes, v.cover_letter_text AS letter, ${LETTER_FILES}, papers.gains_json AS gains, papers.weak_json AS weak, papers.source_text IS NOT NULL AS hasWords, m.review_cv_id = v.id AS newest, v.files_checked AS filesChecked, v.run_id AS runId, v.candidate_id AS candidateId,
        v.ats_score AS atsScore, v.facts_wrong AS wrong, ${cvAtsKind('v')} AS atsKind, v.ats_detail_json AS detail, v.made_json AS made, v.ats_missing_json AS missing, COALESCE(${CUSTOMER_NAME}, c.email) AS customerName,
        m.id AS matchId, m.company, m.role, m.url, m.decision, m.closed_at AS closedAt, q.state AS queue, q.taken_by, q.taken_at, EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AS sent
      FROM application_cv_versions v JOIN matches m ON m.id = v.match_id AND m.candidate_id = v.candidate_id JOIN candidates c ON c.id = v.candidate_id ${CUSTOMER_NAME_JOINS}
        LEFT JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN cv_papers papers ON papers.version_id = v.id WHERE v.id = ?1 AND ${CV_PANEL_KEPT}`, id),
    list(`SELECT v.id, v.created_at AS createdAt, v.ats_score AS value, ${cvAtsKind('v')} AS kind FROM application_cv_versions v WHERE v.match_id = ${role} AND v.candidate_id = ${mine} ORDER BY v.created_at DESC, v.id LIMIT 50`, id),
    one(`SELECT id FROM candidate_cvs WHERE candidate_id = ${mine}`, id),
    one(`SELECT id, kind, asked_by AS askedBy, asked_at AS askedAt, note, state FROM engine_orders WHERE kind IN ('cv', 'edit') AND match_id = ${role} AND candidate_id = ${mine} AND state IN ('waiting', 'taken') AND expires_at > ?2 ORDER BY id DESC`, id, now()),
    one(CV_NOT_KEPT, id, now()),
    one(enginePeopleSql('SELECT candidate_id FROM application_cv_versions WHERE id = ?2'), todayInDublin(), id),
    // The contacts that can be this employer's: hcRoleContacts then decides, as it does on the page of the HR contacts.
    list(`SELECT h.email, h.company, h.company_domain AS companyDomain, h.kind, h.job_function AS jobFunction, h.verification FROM matches m JOIN hiring_contacts h
      ON instr(lower(m.url), h.company_domain) > 0 OR substr(lower(h.company), 1, 2) = substr(lower(m.company), 1, 2) WHERE m.id = ${role} AND h.shelf IS NULL LIMIT 1000`, id),
    one("SELECT value FROM crm_settings WHERE key = 'engine'"),
    one(`SELECT settings_json AS settingsJson FROM engine_settings WHERE candidate_id = ${mine}`, id),
  ]);
  if (!row) fail(404, 'This CV was not found.');
  const parts = cvPanelScore(row.atsScore, row.detail, row.missing), detail = jsonOr(row.detail, null);
  // A customer with more than one format reads a CV that waits in each of them (cv-formats.mjs).
  const shown = !some && row.hasWords && cvWaits(row) ? await cvFormatsShown(env.DB, engineShared(shared?.value), [{ id: row.candidateId, settingsJson: settings?.settingsJson }], [{ cv: row.id, customer: row.candidateId }]) : null, formats = shown?.names.get(row.candidateId);
  const limits = row.atsKind === 'ats-hound' ? cvLimits(engineShared(shared?.value), settings?.settingsJson) : {};
  const answer = {
    cv: { id: row.id, filename: row.filename, createdAt: row.createdAt, bytes: row.bytes, word: row.wordName ? { filename: row.wordName, bytes: row.wordBytes } : null, letter: row.letter, letterFiles: letterFiles(row), runId: row.runId, rules: parts.rules, ...(row.wrong ? { wrong: row.wrong } : {}) },
    customer: { id: row.candidateId, name: row.customerName },
    role: { id: row.matchId, company: row.company, role: row.role, jobUrl: row.url, decision: row.decision, queue: row.queue },
    // The goal it was measured against when the tool said so, else the customer's of today. The other scorer has fixed limits (dist/staff-scores.js).
    score: { kind: row.atsKind, scorer: parts.scorer, value: parts.score, goal: parts.goal ?? limits.goal ?? null, lowest: limits.lowest ?? null,
      parts: CV_PANEL_PARTS.filter(([key]) => Number.isInteger(detail?.[key]?.pct)).map(([key, name]) => ({ name, ...detail[key] })),
      keywords: parts.keywords, matched: parts.matched, missing: parts.missing, checks: [...cvPanelChecks(detail).filter((check) => check.name !== 'traces'), ...(row.filesChecked ? [{ name: 'traces', ok: true, note: null }] : [])], audit: detail?.audit ?? null, pages: parts.pages, gains: jsonOr(row.gains, null), weak: jsonOr(row.weak, null) },
    // What it was made with (cv-templates.mjs), null for one from before it was written down.
    made: cvMadeView(row.made, parts.writer, !some),
    ...(formats ? { formats: { files: shown.lookOf(row.id) ?? '', list: formats } } : {}),
    versions, own: own?.id ?? null, contacts: hcRoleContacts(row, contacts).length,
    improve: { order: order && { ...order, said: 'Asked ' + engineWhen(order.askedAt) }, no: order ? null : cvPanelNo(row, enginePersonOf(person)), takeBack: row.decision === 'approved' },
    // Only the newest version is changed. older: one from before the words were kept.
    edit: { newest: Boolean(row.newest), older: !row.hasWords, failed: order ? null : cvNotKept(failed) },
  };
  return json(some ? applyCvPanel(answer) : answer);
}

async function cvPanelWord(env, user, id) {
  const cv = await stmt(env.DB, `SELECT v.docx_filename AS filename, v.docx_bytes AS bytes FROM application_cv_versions v WHERE v.id = ? AND v.docx_key IS NOT NULL AND ${CV_PANEL_KEPT}`, id).first();
  const file = cv && await env.BUCKET?.get(cvDocxKey(id));
  if (!file) fail(404, 'This CV has no Word copy.');
  await run(auditStaff(env.DB, user, 'CV downloaded', id, now()));
  return cvAnswer(file.body, cv, DOCX_TYPE);
}

// null: no such page.
async function cvPanelRoute(request, env, url, user) {
  const found = url.pathname.match(/^\/api\/staff\/cvs\/([^/]+)(?:\/(word|words|edit|layout|files\/(?:word|pdf|html|tex)|letter\.docx|letter\.pdf))?$/);
  if (!found) return null;
  const methods = found[2] === 'layout' ? ['GET', 'POST'] : found[2] === 'edit' || found[2]?.startsWith('files/') ? ['POST'] : ['GET'];
  if (!methods.includes(request.method)) fail(405, 'Use ' + methods.join(' or ') + ' here.');
  const id = decodePath(found[1]), drawn = cvLayoutRoute(request, env, url, user, id, found[2]);
  if (drawn) return drawn;
  if (!found[2]) return cvPanel(env, id, applyOnly(roleCan(await operationsRole(env, user))));
  if (found[2] === 'words') return cvWords(env, id);
  if (found[2] === 'edit') return cvEdit(request, env, user, id);
  return found[2] === 'word' ? cvPanelWord(env, user, id) : staffLetterFile(env, user, id, found[2].split('.')[1]);
}
