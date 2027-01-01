const MAX_CV_BYTES = 5 * 1024 * 1024;
const CV_COLUMNS = 'id, filename, bytes, created_at AS createdAt';
const PDF_TYPE = 'application/pdf';
const pdfDecoder = new TextDecoder();
const PDF_TRAILING_WHITESPACE = new Set([0, 9, 10, 12, 13, 32]);

function getCv(db, candidateId) {
  return stmt(db, `SELECT ${CV_COLUMNS} FROM candidate_cvs WHERE candidate_id = ?`, candidateId).first();
}

function cvName(request) {
  let name = request.headers.get('X-Filename') || 'cv.pdf';
  try { name = decodeURIComponent(name); } catch { fail(422, 'The CV filename is invalid.'); }
  name = name.split(/[/\\]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const base = [...name.replace(/\.pdf$/i, '')].slice(0, 112).join('').trim();
  return (base || 'cv') + '.pdf';
}

function cvKey(id) {
  return 'candidate-cvs/' + id;
}

// The Word (.docx) copy of a tailored CV, kept apart from its PDF (founder rule, 15 Dec 2026: forms get the Word CV).
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_CV_DOCX_BYTES = 2 * 1024 * 1024;

function cvDocxKey(id) {
  return 'candidate-cv-docx/' + id;
}

// The file store key of the CV a form gets: the Word copy when the cloud input names it, else the PDF.
function cvFileKey(cv) {
  return cv.contentType === DOCX_TYPE ? cvDocxKey(cv.id) : cvKey(cv.id);
}

// A cheap .docx check without unzipping: a zip (local file header first) whose central directory lists word/document.xml.
function hasDocxStructure(data) {
  if (data.length < 22 || data[0] !== 0x50 || data[1] !== 0x4b || data[2] !== 3 || data[3] !== 4) return false;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = -1;
  for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 65535); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) return false;
  const count = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  let at = view.getUint32(end + 16, true);
  if (at + size > end) return false;
  const want = 'word/document.xml';
  for (let i = 0; i < count && at + 46 <= end; i += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) return false;
    const nameLength = view.getUint16(at + 28, true);
    const next = at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (next > end) return false;
    if (nameLength === want.length && String.fromCharCode(...data.subarray(at + 46, at + 46 + nameLength)) === want) return true;
    at = next;
  }
  return false;
}

function cvDocxName(request) {
  let name = request.headers.get('X-Filename') || 'cv.docx';
  try { name = decodeURIComponent(name); } catch { fail(422, 'The CV filename is invalid.'); }
  name = name.split(/[/\\]/).at(-1).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const base = [...name.replace(/\.docx$/i, '')].slice(0, 112).join('').trim();
  return (base || 'cv') + '.docx';
}

async function flushCvCleanup(env, candidateId = null) {
  if (!env.BUCKET) fail(503, 'CV storage is temporarily unavailable.');
  const pending = await all(stmt(env.DB, `SELECT q.id FROM cv_cleanup q
    WHERE (?1 IS NULL OR q.candidate_id = ?1) AND NOT EXISTS (SELECT 1 FROM candidate_cvs c WHERE c.id = q.id)
    AND NOT EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.id = q.id)
    AND (q.ready = 1 OR q.created_at < ?2) ORDER BY q.created_at LIMIT 25`,
    candidateId, new Date(Date.now() - 15 * 60000).toISOString()));
  let removed = 0;
  for (const { id } of pending) {
    try {
      await env.BUCKET.delete(cvKey(id));
      await run(stmt(env.DB, 'DELETE FROM cv_cleanup WHERE id = ?', id));
      removed += 1;
    } catch {
      // Retain this row to retry deletion without exposing the old CV.
    }
  }
  return { removed, retrying: pending.length - removed };
}

// How far the PDF check reads: one cross-reference section, and the earlier sections it points to.
const PDF_XREF_WINDOW = 1024 * 1024;
const PDF_XREF_HOPS = 8;

function hasPdfStructure(data) {
  const header = /%PDF-\d\.\d(?=[\x00\t\n\f\r ])/.exec(String.fromCharCode(...data.subarray(0, 1032)));
  if (!header || header.index >= 1024) return false;

  // Validate the final cross-reference pointer in the same bytes saved to storage.
  // Either a classic table or a PDF 1.5+ cross-reference stream can end the file.
  let end = data.length;
  while (end && PDF_TRAILING_WHITESPACE.has(data[end - 1])) end -= 1;
  const tailStart = Math.max(0, end - 4096);
  const trailer = /(?:^|[\r\n])startxref[\x00\t\n\f\r ]+(\d+)[\x00\t\n\f\r ]+%%EOF$/.exec(
    String.fromCharCode(...data.subarray(tailStart, end)));
  if (!trailer) return false;
  const trailerStart = tailStart + trailer.index;
  const xref = Number(trailer[1]);
  if (!Number.isSafeInteger(xref) || xref < 1 || xref >= trailerStart) return false;

  // Offsets count from the file start, or from the %PDF header when bytes come before it.
  return [...new Set([0, header.index])].some((shift) => pdfXrefChain(data, xref + shift, shift, trailerStart));
}

// Word saves PDFs with a final update whose table lists no objects ("xref 0 0") and points back with /Prev (and
// /XRefStm) to the full table. So when the last section lists nothing, follow those links, a few steps at most and
// never in a loop. Every section reached must be whole, and one of them must list objects.
function pdfXrefChain(data, first, shift, end) {
  const seen = new Set();
  const pending = [first];
  for (let hops = 0; pending.length && hops < PDF_XREF_HOPS; hops += 1) {
    const offset = pending.shift();
    if (!Number.isSafeInteger(offset) || offset < 1 || offset >= end) return false;
    if (seen.has(offset)) continue;
    seen.add(offset);
    const section = pdfXrefSection(data, offset, end);
    if (!section) return false;
    if (section.entries > 0) return true;
    for (const link of [section.prev, section.stream]) if (link !== null) pending.push(link + shift);
  }
  return false;
}

// One cross-reference section: a classic table (every subsection with exactly the rows it declares) and its trailer,
// or a cross-reference stream object. Returns how many objects it lists and the earlier sections it points to.
function pdfXrefSection(data, offset, end) {
  const section = pdfDecoder.decode(data.subarray(offset, Math.min(end, offset + PDF_XREF_WINDOW)));
  const table = /^[\x00\t\n\f\r ]*xref(?=[\x00\t\n\f\r ])/.exec(section);
  if (table) {
    const subsection = /[\x00\t\n\f\r ]+(\d+)[\x00\t\n\f\r ]+(\d+)(?=[\x00\t\n\f\r ])/y;
    const row = /[\x00\t\n\f\r ]+\d{10}[\x00\t\n\f\r ]+\d{5}[\x00\t\n\f\r ]+[nf](?=[\x00\t\n\f\r ])/y;
    let at = table[0].length;
    let entries = 0;
    for (;;) {
      subsection.lastIndex = at;
      const found = subsection.exec(section);
      if (!found) break;
      at = subsection.lastIndex;
      const count = Number(found[2]);
      for (let n = 0; n < count; n += 1) {
        row.lastIndex = at;
        if (!row.exec(section)) return null;
        at = row.lastIndex;
      }
      entries += count;
    }
    const trailer = /[\x00\t\n\f\r ]*trailer[\x00\t\n\f\r ]*<</y;
    trailer.lastIndex = at;
    if (!trailer.exec(section)) return null;
    return { entries, ...pdfXrefLinks(section.slice(trailer.lastIndex)) };
  }

  const object = /^[\x00\t\n\f\r ]*\d+[\x00\t\n\f\r ]+\d+[\x00\t\n\f\r ]+obj[\x00\t\n\f\r ]*<</.exec(section);
  if (!object) return null;
  const stream = />>[\x00\t\n\f\r ]*stream(?:\r\n|\n|\r)/.exec(section);
  if (!stream || stream.index < object[0].length) return null;
  const dictionary = section.slice(object[0].length, stream.index);
  if (!/\/Type[\x00\t\n\f\r ]*\/XRef\b/.test(dictionary)
    || !/\bendstream[\x00\t\n\f\r ]+endobj\b/.test(section.slice(stream.index))) return null;
  return { entries: 1, prev: null, stream: null };
}

// /Prev and /XRefStm from a trailer dictionary (the text just after its opening "<<").
function pdfXrefLinks(text) {
  let depth = 1;
  let at = 0;
  while (depth && at < text.length && at < 65536) {
    if (text.startsWith('<<', at)) { depth += 1; at += 2; }
    else if (text.startsWith('>>', at)) { depth -= 1; at += 2; }
    else at += 1;
  }
  const dictionary = text.slice(0, at);
  const link = (key) => {
    const found = new RegExp('/' + key + '[\\x00\\t\\n\\f\\r ]+(\\d+)(?![\\d.])').exec(dictionary);
    return found ? Number(found[1]) : null;
  };
  return { prev: link('Prev'), stream: link('XRefStm') };
}

async function readCvUpload(request, env) {
  if (contentType(request) !== PDF_TYPE) fail(415, 'Upload a PDF CV.');
  if (!env.BUCKET) fail(503, 'CV storage is temporarily unavailable.');
  const data = await readBody(request, MAX_CV_BYTES);
  if (!hasPdfStructure(data)) fail(422, 'Choose a complete PDF CV.');
  return { data, cv: { id: crypto.randomUUID(), filename: cvName(request), bytes: data.byteLength, createdAt: now() } };
}

async function saveCv(request, env, user) {
  const { data, cv } = await readCvUpload(request, env);

  // Register the new object before writing it so crashes and storage or DB
  // outages cannot leave untracked copies. Until the swap commits the upload
  // is reserved and ignored by cleanup.
  await batch(env.DB, [ensureCandidate(env.DB, user), stmt(env.DB,
    'INSERT INTO cv_cleanup (id, candidate_id, created_at) VALUES (?, ?, ?)', cv.id, user.id, cv.createdAt)]);
  await env.BUCKET.put(cvKey(cv.id), data, { httpMetadata: { contentType: PDF_TYPE } });
  await batch(env.DB, [
      stmt(env.DB, `INSERT INTO cv_cleanup (id, candidate_id, created_at, ready)
        SELECT id, candidate_id, ?, 1 FROM candidate_cvs WHERE candidate_id = ?
        ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at, ready = excluded.ready`, now(), user.id),
      stmt(env.DB, `INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(candidate_id) DO UPDATE SET id = excluded.id, filename = excluded.filename,
          bytes = excluded.bytes, created_at = excluded.created_at`,
        user.id, cv.id, cv.filename, cv.bytes, cv.createdAt),
      // Application Support uses the new CV at once: nobody confirms it (Deepak, 23 Dec 2026). A row without a CV has never been on.
      stmt(env.DB, "UPDATE application_permissions SET cv_id = ? WHERE candidate_id = ? AND cv_id <> ''", cv.id, user.id),
      stmt(env.DB, 'DELETE FROM cv_cleanup WHERE id = ?', cv.id),
  ]);
  try { await flushCvCleanup(env, user.id); } catch { /* The cleanup ledger already exists. */ }
  return json({ cv }, 201);
}

// Each tailored CV with its score and the kind of score (ATS Hound out of 100, or the engine's keyword match in %), and
// the advert keywords it lacks. The score's breakdown stays with the team (docs/AGENT-LINK.md, rule 11).
// A CV version and its application belong to the same role, so both are found through the role (matches and applications have an
// index for that): searching applications by CV version read every application of every customer (QA 23 Dec 2026).
async function listTailoredCvs(db, candidateId) {
  const rows = await all(stmt(db, `SELECT v.id, v.filename, v.created_at AS createdAt, m.role, m.company, a.status,
      v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind, v.ats_missing_json AS atsMissing,
      CASE WHEN a.id IS NULL THEN 0 ELSE 1 END AS submitted,
      ${firstReachSql('interview')} IS NOT NULL AS interviewed, ${firstReachSql('offer')} IS NOT NULL AS offered
    FROM application_cv_versions v JOIN matches m ON m.id = v.match_id
    LEFT JOIN applications a ON a.match_id = v.match_id AND a.cv_version_id = v.id
    WHERE m.candidate_id = ?1 AND v.candidate_id = ?1 ORDER BY offered DESC, interviewed DESC, v.created_at DESC, v.id`, candidateId));
  return rows.map(({ atsMissing, ...row }) => {
    const missing = jsonOr(atsMissing, []);
    return { ...row, atsMissing: Array.isArray(missing) ? missing.filter((item) => typeof item === 'string').slice(0, 20) : [] };
  });
}

// Every tailored CV is stored with the SHA-256 of its exact file, so an application can prove which file it used.
// Agents also send the hash they computed (checked here), the CV's ATS Hound score, its breakdown and missing keywords, and the run
// and the order it was written for.
async function saveTailoredCv(request, env, user, matchId, proof = {}) {
  const db = env.DB;
  const match = await getMatch(db, matchId);
  if (!match) fail(404, 'This job match was not found.');
  if (match.decision === 'declined' || match.closedAt) fail(409, 'This job match is closed.');
  if (await stmt(db, 'SELECT id FROM applications WHERE match_id = ?', matchId).first()) fail(409, 'The submitted CV is already locked.');
  const { data, cv } = await readCvUpload(request, env);
  const sha256 = await serviceHex(data);
  if (proof.sha256 && proof.sha256 !== sha256) fail(422, 'The CV file does not match the SHA-256 that was sent with it.');
  // A file of the tool that says what made it is refused. What an employer got before the customer joined stays as it was, and a person may upload what
  // they have: such a CV is not marked as checked, and then its other files are kept as they come too.
  if (user.isAgent && !proof.past) await refuseTraces(data, PDF_TYPE, proof.name);
  const clean = user.isAgent ? !proof.past : data.length <= 2 * 1024 * 1024 && !(await fileTraces(data, PDF_TYPE)).length; // a larger one costs more than a request has
  await keepTailoredCv(env, user, match, { data, cv, sha256, clean, proof, made: await cvMadeWith(db, user, match.candidateId, proof) });
  return json({ cv }, 201);
}

// Keeps a new version of the CV of a role, and brings the role back to the team's decision. The caller looked whether it may come and what is in the file.
// from: the version it was made from, which must still be the newest one. more(id, at): what is written with it in the same step (cv-layout.mjs).
// pending: only while the role waits for the team's decision, which then comes with it (cv-formats.mjs).
async function keepTailoredCv(env, user, match, { data, cv, sha256, clean, proof = {}, made, from = null, pending = false, more = () => [] }) {
  const db = env.DB, matchId = match.id;
  await run(stmt(db, 'INSERT INTO cv_cleanup (id, candidate_id, created_at) VALUES (?, ?, ?)', cv.id, match.candidateId, cv.createdAt));
  await env.BUCKET.put(cvKey(cv.id), data, { httpMetadata: { contentType: PDF_TYPE } });
  const at = now();
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, sha256, ats_score,
        ats_kind, ats_detail_json, ats_missing_json, run_id, order_id, made_json)
      SELECT ?, candidate_id, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM matches WHERE id = ? AND decision <> 'declined' AND closed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?) AND review_cv_id IS COALESCE(?, review_cv_id)
        ${pending ? "AND decision = 'pending' AND EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = matches.id AND q.state = 'ready-to-decide')" : ''} RETURNING id`,
      cv.id, cv.filename, cv.bytes, cv.createdAt, sha256, proof.atsScore ?? null, proof.atsScore === undefined ? null : proof.atsKind ?? null,
      proof.atsDetail ?? null, proof.atsMissing ?? null, proof.runId ?? null, proof.orderId ?? null, made, matchId, matchId, from),
    auditStaff(db, user, 'Tailored CV added', cv.id, cv.createdAt, true),
    stmt(db, `UPDATE matches SET review_cv_id = ?, decision = CASE WHEN decision = 'approved' THEN 'pending' ELSE decision END,
      decided_at = CASE WHEN decision = 'approved' THEN NULL ELSE decided_at END
      WHERE id = ? AND EXISTS (SELECT 1 FROM application_cv_versions WHERE id = ?)`, cv.id, matchId, cv.id),
    stmt(db, `DELETE FROM cv_cleanup WHERE id = ? AND EXISTS (SELECT 1 FROM application_cv_versions WHERE id = ?)`, cv.id, cv.id),
    // A new CV takes back the approval above, so the role returns to Ready to decide for the team to look at the new file. Left where
    // it was, nobody could approve it there and nobody could record the application (QA 23 Dec 2026).
    stmt(db, `UPDATE applydesk_queue SET state = 'ready-to-decide', taken_by = NULL, taken_at = NULL, state_at = ?1, updated_at = ?1
      WHERE match_id = ?2 AND state IN ('ready-to-apply', 'needs-person', 'waiting-customer')
        AND EXISTS (SELECT 1 FROM matches WHERE id = ?2 AND decision = 'pending' AND review_cv_id = ?3)`, at, matchId, cv.id),
    // A role without a place in the queue (it came while the engine was off) gets one when a person puts a CV on it, as a role added by
    // hand does: the team decides only there.
    ...(user.isAgent ? [] : [stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at)
      SELECT id, candidate_id, 'ready-to-decide', ?1, ?1 FROM matches WHERE id = ?2 AND decision = 'pending' AND review_cv_id = ?3
      ON CONFLICT(match_id) DO NOTHING`, at, matchId, cv.id)]),
    applydeskTaskDone(db, matchId, at),
    ...(clean ? [stmt(db, 'UPDATE application_cv_versions SET files_checked = 1 WHERE id = ?', cv.id)] : []),
    ...more(cv.id, at),
  ]);
  if (!saved.results?.length) {
    await run(stmt(db, 'UPDATE cv_cleanup SET ready = 1 WHERE id = ?', cv.id));
    try { await flushCvCleanup(env, match.candidateId); } catch { /* Retry from the cleanup ledger. */ }
    fail(409, 'The job match changed before this CV could be attached. Refresh the shortlist.');
  }
}

// Attaches the Word copy of a tailored CV version (the caller checked who may). The same file again is a duplicate; a
// different file, or any file once the job's application is recorded (the CV is locked), is refused.
async function saveTailoredCvDocx(request, env, user, versionId, sha256, name = '') {
  const db = env.DB;
  if (contentType(request) !== DOCX_TYPE) fail(415, 'Upload a Word (.docx) CV.');
  if (!env.BUCKET) fail(503, 'CV storage is temporarily unavailable.');
  const data = await readBody(request, MAX_CV_DOCX_BYTES);
  if (!hasDocxStructure(data)) fail(422, 'Choose a complete Word (.docx) CV.');
  if (await serviceHex(data) !== sha256) fail(422, 'The Word file does not match the SHA-256 that was sent with it.');
  const version = await stmt(db, `SELECT v.docx_sha256 AS docxSha256, v.docx_filename AS docxFilename, v.files_checked AS checked,
      EXISTS (SELECT 1 FROM applications a WHERE a.match_id = v.match_id) AS locked FROM application_cv_versions v WHERE v.id = ?`, versionId).first();
  if (!version) fail(404, 'This CV was not found.');
  if (version.docxSha256 === sha256) return json({ state: 'duplicate', id: versionId, sha256, filename: version.docxFilename });
  if (version.docxSha256) fail(409, 'This CV already has a different Word copy. Upload a new tailored CV instead.');
  if (version.locked) fail(409, 'The submitted CV is already locked.');
  if (version.checked) await refuseTraces(data, DOCX_TYPE, name);
  const filename = cvDocxName(request);
  const key = cvDocxKey(versionId);
  await env.BUCKET.put(key, data, { httpMetadata: { contentType: DOCX_TYPE } });
  const saved = await stmt(db, `UPDATE application_cv_versions SET docx_key = ?, docx_filename = ?, docx_bytes = ?, docx_sha256 = ?
      WHERE id = ? AND docx_sha256 IS NULL AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = application_cv_versions.match_id)
      RETURNING id`, key, filename, data.byteLength, sha256, versionId).first();
  if (!saved) fail(409, 'The CV changed before its Word copy could be attached. Try again.');
  await run(auditStaff(db, user, 'Tailored Word CV added', versionId, now(), true));
  return json({ state: 'created', id: versionId, sha256, filename }, 201);
}

async function downloadCv(env, candidateId, id) {
  const cv = await stmt(env.DB, `SELECT ${CV_COLUMNS} FROM candidate_cvs WHERE candidate_id = ?1 AND id = ?2
    UNION ALL SELECT ${CV_COLUMNS} FROM application_cv_versions WHERE candidate_id = ?1 AND id = ?2 LIMIT 1`,
    candidateId, id).first();
  if (!cv) fail(404, 'This CV was not found.');
  if (!env.BUCKET) fail(503, 'CV storage is temporarily unavailable.');
  const object = await env.BUCKET.get(cvKey(cv.id));
  if (!object) fail(404, 'This CV was not found.');
  return cvAnswer(object.body, cv, PDF_TYPE);
}

// A stored file as a download with its own name.
function cvAnswer(body, cv, type) {
  const safeName = cv.filename.replace(/[^a-zA-Z0-9_. -]/g, '_');
  const utf8 = encodeURIComponent(cv.filename).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
  return new Response(body, {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${utf8}`,
      'Content-Length': String(cv.bytes),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}

async function deleteCv(env, candidateId, id) {
  const [, deleted] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO cv_cleanup (id, candidate_id, created_at, ready)
      SELECT id, candidate_id, ?, 1 FROM candidate_cvs WHERE candidate_id = ? AND id = ?
      ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at, ready = excluded.ready`, now(), candidateId, id),
    stmt(env.DB, 'DELETE FROM candidate_cvs WHERE candidate_id = ? AND id = ? RETURNING id', candidateId, id),
  ]);
  if (!deleted.results?.length) fail(404, 'This CV was not found.');
  try { await flushCvCleanup(env, candidateId); } catch { /* The cleanup ledger already exists. */ }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
