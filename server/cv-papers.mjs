// What stands beside a tailored CV (table cv_papers): the cover letter as a Word file and as a PDF, the words of the CV line by line, what
// would raise its score, and its weak lines. For the team only.
//   PUT  /api/agent/cv/:id/words               { candidateId, email, source, gains, weak } (agentCvWords)
//   POST /api/agent/cv/:id/letter              the file, with the headers of the Word copy of a CV. Its Content-Type says which of the two it is
//   GET  /api/staff/cvs/:id/letter.docx|.pdf   the download (cvPanelRoute, cv-panel.mjs)
//   GET  /api/staff/cvs/:id/words              the lines of the CV for the page, and what was typed the last time when it did not pass
//   POST /api/staff/cvs/:id/edit               { lines: [{ n, text }], takeBack? }: an order "edit" for a version with exactly these words
// The text of the letter comes first (agentCvCoverLetter, agents.mjs). A new text takes the old files away, so that a file never says something
// else than the text beside it. Once the application is recorded nothing changes any more.
const LETTER_TYPES = { docx: DOCX_TYPE, pdf: PDF_TYPE };
const letterKey = (id, kind) => 'candidate-letters/' + id + '.' + kind;
const letterKeys = (id) => Object.keys(LETTER_TYPES).map((kind) => letterKey(id, kind));
const LETTER_GONE = Object.keys(LETTER_TYPES).map((kind) => `letter_${kind}_name = NULL, letter_${kind}_bytes = NULL, letter_${kind}_sha256 = NULL`).join(', ');
const NOT_SENT = 'NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = v.match_id)';

// A CV version that this agent uploaded for this person, with everything the routes here ask about it. The person, the service and the
// tailor lease are checked as for the CV itself.
async function cvOfAgent(db, agent, versionId, candidateId, email) {
  const person = await agentPerson(db, candidateId, email);
  agentAllowed(person, 'cv', undefined, 403);
  const reads = gatherReads(db);
  const [version] = await Promise.all([stmt(reads, `SELECT v.id, v.cover_letter_text AS letter, v.files_checked AS checked, p.letter_docx_sha256 AS docx, p.letter_pdf_sha256 AS pdf, NOT ${NOT_SENT} AS locked
      FROM application_cv_versions v JOIN agent_records r ON r.result_id = v.id AND r.kind = 'cv' AND r.candidate_id = v.candidate_id LEFT JOIN cv_papers p ON p.version_id = v.id
      WHERE v.id = ? AND v.candidate_id = ? AND r.agent = ?`, versionId, person.candidateId, agent.name).first(), agentHoldsLease(reads, agent, person.candidateId, 'tailor')]);
  if (!version) fail(404, 'This CV was not found among the ones this agent uploaded for this person.');
  return { ...version, person: person.name };
}

async function agentLetterFile(request, env, agent, versionId) {
  const db = env.DB;
  const header = (name) => (request.headers.get(name) || '').trim();
  const kind = Object.keys(LETTER_TYPES).find((name) => LETTER_TYPES[name] === contentType(request));
  if (!kind) fail(415, 'Send the cover letter as a Word (.docx) or a PDF file.');
  const sha256 = header('X-Content-SHA256').toLowerCase();
  if (!AGENT_SHA256.test(sha256)) fail(422, 'Send the file’s SHA-256 in X-Content-SHA256.');
  const version = await cvOfAgent(db, agent, versionId, header('X-Candidate-Id'), header('X-Candidate-Email'));
  if (!version.letter) fail(409, 'Send the text of the cover letter first.');
  if (version[kind] === sha256) return json({ state: 'duplicate', id: version.id });
  if (version.locked) fail(409, 'The application for this CV is recorded, so its cover letter is locked.');
  if (!env.BUCKET) fail(503, 'CV storage is temporarily unavailable.');
  const data = await readBody(request, MAX_CV_DOCX_BYTES);
  if (kind === 'docx' ? !hasDocxStructure(data) : pdfDecoder.decode(data.subarray(0, 5)) !== '%PDF-') fail(422, 'The cover letter is not a complete file.');
  if (await serviceHex(data) !== sha256) fail(422, 'The file does not match the SHA-256 that was sent with it.');
  if (version.checked) await refuseTraces(data, LETTER_TYPES[kind], version.person);
  const name = kind === 'docx' ? cvDocxName(request) : cvName(request), at = now();
  await env.BUCKET.put(letterKey(version.id, kind), data, { httpMetadata: { contentType: LETTER_TYPES[kind] } });
  const [saved] = await batch(db, [stmt(db, `INSERT INTO cv_papers (version_id, candidate_id, letter_${kind}_name, letter_${kind}_bytes, letter_${kind}_sha256, updated_at)
      SELECT v.id, v.candidate_id, ?2, ?3, ?4, ?5 FROM application_cv_versions v WHERE v.id = ?1 AND v.cover_letter_text = ?6 AND ${NOT_SENT}
      ON CONFLICT(version_id) DO UPDATE SET letter_${kind}_name = excluded.letter_${kind}_name, letter_${kind}_bytes = excluded.letter_${kind}_bytes, letter_${kind}_sha256 = excluded.letter_${kind}_sha256, updated_at = excluded.updated_at
      RETURNING version_id`, version.id, name, data.byteLength, sha256, at, version.letter),
  auditStaff(db, agent, 'Cover letter file added', version.id, at, true)]);
  if (!saved.results?.length) fail(409, 'The cover letter changed before its file could be attached. Try again.');
  return json({ state: 'created', id: version.id, sha256, filename: name }, 201);
}

// The words of a CV, and what its scorer says about them. The same words again change nothing, and once the application is recorded nothing does.
const CV_WORDS_MAX = 30000;
const CV_GAINS = ['skill', 'ability', 'word', 'title', 'degree'];
async function agentCvWords(request, env, agent, versionId) {
  const db = env.DB;
  const data = await readJson(request, 131072);
  const source = engineFactsText(data.source) || null;
  if (source && source.length > CV_WORDS_MAX) fail(422, 'Send the words of the CV in up to ' + CV_WORDS_MAX + ' characters.');
  const items = (list, most) => (Array.isArray(list) ? list : []).filter(engineObject).slice(0, most);
  const gains = items(data.gains, 5).map((item) => ({ what: engineLine(item.what, 80), points: Number.isFinite(item.points) ? Math.round(item.points * 10) / 10 : 0, kind: CV_GAINS.includes(item.kind) ? item.kind : 'word' }))
    .filter((item) => item.what && item.points > 0 && item.points <= 100);
  const weak = items(data.weak, 12).map((item) => ({ line: engineLine(item.line, 400), tip: engineLine(item.tip, 200) })).filter((item) => item.line && item.tip);
  const version = await cvOfAgent(db, agent, versionId, data.candidateId, data.email);
  const saved = await stmt(db, `INSERT INTO cv_papers (version_id, candidate_id, source_text, gains_json, weak_json, updated_at)
      SELECT v.id, v.candidate_id, ?2, ?3, ?4, ?5 FROM application_cv_versions v WHERE v.id = ?1 AND ${NOT_SENT}
      ON CONFLICT(version_id) DO UPDATE SET source_text = COALESCE(excluded.source_text, cv_papers.source_text), gains_json = excluded.gains_json, weak_json = excluded.weak_json, updated_at = excluded.updated_at
      RETURNING version_id`, version.id, source, JSON.stringify(gains), engineFit(weak, 8000, 'end'), now()).first();
  if (!saved) fail(409, 'The application for this CV is recorded, so nothing about it changes.');
  if (source) await cvFactsMark(db, data.candidateId, version.id); // it may have been begun with the facts of before
  return json({ state: 'saved', id: version.id });
}

// A CV that says something else about the jobs than the confirmed facts goes to nobody (cvTooLow, applydesk-autopilot.mjs). Compared when facts are confirmed (engineFactsSave): every CV of this customer that
// waits and whose words are kept; and when the words of one come (versionId). Facts that are put right take the marks away again. -> how many of them have one now
const CV_FACTS_MOST = 200;
async function cvFactsMark(db, candidateId, versionId = '') {
  const { one, list } = readTogether(db), waits = "v.id = m.review_cv_id AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.decision <> 'declined'";
  const [facts, rows] = await Promise.all([one('SELECT confirmed_text AS text FROM customer_facts WHERE candidate_id = ?', candidateId), list(`SELECT v.id, v.facts_wrong AS said, p.source_text AS source FROM matches m JOIN application_cv_versions v ON v.match_id = m.id AND v.candidate_id = m.candidate_id
    JOIN cv_papers p ON p.version_id = v.id WHERE m.candidate_id = ?1 AND ${versionId ? 'v.id = ?2' : waits} AND p.source_text IS NOT NULL AND ${NOT_SENT} ORDER BY m.created_at DESC LIMIT ${CV_FACTS_MOST}`, candidateId, ...(versionId ? [versionId] : []))]);
  const { jobs } = factJobs(facts?.text), looked = rows.map(({ id, said, source }) => ({ id, said, wrong: factsAgainst(source, jobs) || null })), changed = looked.filter(({ said, wrong }) => said !== wrong);
  if (changed.length) await stmt(db, `UPDATE application_cv_versions SET facts_wrong = (SELECT w.value ->> 'wrong' FROM json_each(?1) w WHERE w.value ->> 'id' = application_cv_versions.id) WHERE id IN (SELECT value ->> 'id' FROM json_each(?1))`, JSON.stringify(changed)).run();
  return looked.filter(({ wrong }) => wrong).length;
}

// ---------- The words of a CV, changed on the page ----------
// The lines of a CV as the builder reads them (md2docx_v7.py). Headings, job titles, employers and dates stay as the facts have them. Of a line of
// skills the name of the group stays. n is the number of the line in the text.
const CV_LINE_MAX = 1000;
const CV_NO_WORDS = 'The words of this version were not kept. Ask for a new CV with "Improve CV", and change that one.';
const cvBare = (text) => text.replaceAll('**', '').replace(/^(?:#+\s*|[-*•|]\s+)+/, '').trim();
function cvLines(source) {
  const out = [];
  let part = '', last = '';
  source.split('\n').forEach((raw, n) => {
    const line = raw.trimEnd(), head = /^## (.+)$/.exec(line);
    if (head) { part = head[1].trim(); last = ''; return; }
    if (!line || !part) return;
    last = /^(?:\*\*.+\*\*|#{3,}\s.+)$/.test(line) ? 'title' : last === 'title' && line.split('|').length > 2 ? 'place' : 'words';
    const [start, , group] = last === 'words' ? /^(\s*[-*•]\s+)?(?:\*\*([^*]+):\*\*\s*)?/.exec(line) : [''];
    out.push({ n, part, kind: last, group: group || '', start, text: cvBare(line.slice(start.length)) });
  });
  return out;
}
// The text with the changed lines. An empty line is left out. added: new lines, each behind a line of the CV and with the sign that stands before that one. No line becomes another kind of line.
const CV_LINES_NEW = 20;
function cvChanged(source, changes, added = []) {
  const lines = new Map(cvLines(source).filter((line) => line.kind === 'words').map((line) => [line.n, line])), text = source.split('\n'), kept = [];
  if (!Array.isArray(changes) || changes.length > lines.size) fail(422, 'Send the changed lines of this CV.');
  for (const change of changes) {
    const line = lines.get(change?.n);
    if (!line || typeof change.text !== 'string') fail(422, 'This line can not be changed here.');
    const now = cvBare(engineLine(change.text, CV_LINE_MAX + 1));
    if (now.length > CV_LINE_MAX) fail(422, 'Use up to ' + CV_LINE_MAX + ' characters in a line.');
    if (now.split('|').length > Math.max(line.text.split('|').length, 1)) fail(422, 'Leave out the sign | in "' + now.slice(0, 60) + '".');
    if (now === line.text) continue;
    text[line.n] = now ? line.start + now : null;
    kept.push({ n: line.n, text: now });
  }
  if (!Array.isArray(added) || added.length > CV_LINES_NEW) fail(422, 'Add up to ' + CV_LINES_NEW + ' lines at once.');
  const extra = [];
  for (const one of added) {
    const line = lines.get(one?.after);
    if (!line || typeof one.text !== 'string') fail(422, 'A new line stands behind a line of this CV.');
    const now = cvBare(engineLine(one.text, CV_LINE_MAX + 1));
    if (now.length > CV_LINE_MAX) fail(422, 'Use up to ' + CV_LINE_MAX + ' characters in a line.');
    if (now.includes('|')) fail(422, 'Leave out the sign | in "' + now.slice(0, 60) + '".');
    if (now) extra.push({ after: line.n, text: now, line: (/^\s*[-*•]\s+/.exec(line.start)?.[0] || '') + now });
  }
  if (!kept.length && !extra.length) fail(422, 'Nothing was changed.');
  const all = text.flatMap((line, n) => [line, ...extra.filter(({ after }) => after === n).map((one) => one.line)]);
  return { text: all.filter((line) => line !== null).join('\n'), lines: kept, added: extra.map(({ after, text: words }) => ({ after, text: words })) };
}
const CV_WORDS_OF = `SELECT v.candidate_id AS candidateId, v.match_id AS matchId, p.source_text AS source, m.review_cv_id AS newest FROM application_cv_versions v JOIN matches m ON m.id = v.match_id
  LEFT JOIN cv_papers p ON p.version_id = v.id WHERE v.id = ?1`;
// The last order "edit" about this version, when it did not pass or nobody took it: its reason and what was typed.
const CV_NOT_KEPT = `SELECT o.id, o.kind, o.message, o.asked_by AS askedBy, o.asked_at AS askedAt, CASE WHEN o.state IN ('waiting', 'taken') THEN 'expired' ELSE o.state END AS state, p.ask_json AS ask, p.answer_json AS answer
  FROM engine_orders o JOIN engine_order_papers p ON p.order_id = o.id WHERE o.id = (SELECT MAX(e.id) FROM engine_orders e JOIN application_cv_versions v ON v.match_id = e.match_id AND v.candidate_id = e.candidate_id WHERE v.id = ?1 AND e.kind = 'edit')
    AND p.ask_json ->> 'cvId' = ?1 AND (o.state IN ('failed', 'expired') OR o.state IN ('waiting', 'taken') AND o.expires_at <= ?2)`;
function cvNotKept(row) {
  if (!row) return null;
  const { lines = [], checks = [] } = jsonOr(row.answer, null) || {};
  return { message: row.message || (row.state === 'expired' ? 'Nobody took this order within a day.' : ''), askedBy: row.askedBy, said: engineWhen(row.askedAt), lines, checks };
}

async function cvWords(env, id) {
  const { one } = readTogether(env.DB);
  const [row, failed] = await Promise.all([one(CV_WORDS_OF + ' AND ' + CV_PANEL_KEPT, id), one(CV_NOT_KEPT, id, now())]);
  if (!row) fail(404, 'This CV was not found.');
  if (!row.source) fail(409, CV_NO_WORDS);
  return json({ lines: cvLines(row.source).map(({ start, ...line }) => (/^\s*[-*•]\s/.test(start) ? { ...line, bullet: true } : line)), tried: jsonOr(failed?.ask, {}).lines || [], triedNew: jsonOr(failed?.ask, {}).added || [], most: CV_LINE_MAX });
}

async function cvEdit(request, env, user, id) {
  const data = await readJson(request, 131072);
  const row = await stmt(env.DB, CV_WORDS_OF + ' AND ' + CV_PANEL_KEPT, id).first();
  if (!row) fail(404, 'This CV was not found.');
  if (row.newest !== id) fail(409, 'There is a newer version of this CV. Open it and change that one.');
  if (!row.source) fail(409, CV_NO_WORDS);
  const { text, lines, added } = cvChanged(row.source, data.lines ?? [], data.added), paper = { cvId: id, text, lines, ...(added.length ? { added } : {}) };
  if (JSON.stringify(paper).length > 60000) fail(422, 'These are too many words for one CV.');
  return engineOrder(null, env, user, { kind: 'edit', customers: [row.candidateId], matchId: row.matchId, takeBack: data.takeBack }, paper);
}

// The names of the two files of a letter, null for the one that is not there.
const letterFiles = (row) => (row?.letterWord || row?.letterPdf ? { word: row.letterWord || null, pdf: row.letterPdf || null } : null);
const LETTER_FILES = 'papers.letter_docx_name AS letterWord, papers.letter_pdf_name AS letterPdf';

async function staffLetterFile(env, user, id, kind) {
  const row = await stmt(env.DB, `SELECT p.letter_${kind}_name AS filename, p.letter_${kind}_bytes AS bytes FROM cv_papers p JOIN application_cv_versions v ON v.id = p.version_id
    WHERE p.version_id = ? AND p.letter_${kind}_sha256 IS NOT NULL AND ${CV_PANEL_KEPT}`, id).first();
  const file = row && await env.BUCKET?.get(letterKey(id, kind));
  if (!file) fail(404, 'This cover letter has no such file.');
  await run(auditStaff(env.DB, user, 'Cover letter downloaded', id, now()));
  return cvAnswer(file.body, row, LETTER_TYPES[kind]);
}
