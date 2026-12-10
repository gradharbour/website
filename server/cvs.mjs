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
      stmt(env.DB, 'DELETE FROM cv_cleanup WHERE id = ?', cv.id),
  ]);
  try { await flushCvCleanup(env, user.id); } catch { /* The cleanup ledger already exists. */ }
  return json({ cv }, 201);
}

// Each tailored CV with its score and the kind of score (ATS Hound out of 100, or the engine's keyword match in %), and
// the advert keywords it lacks. The score's breakdown stays with the team (docs/AGENT-LINK.md, rule 11).
async function listTailoredCvs(db, candidateId) {
  const rows = await all(stmt(db, `SELECT v.id, v.filename, v.created_at AS createdAt, m.role, m.company, a.status,
      v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind, v.ats_missing_json AS atsMissing,
      CASE WHEN a.id IS NULL THEN 0 ELSE 1 END AS submitted,
      CASE WHEN a.first_interview_at IS NOT NULL OR a.status = 'interview' THEN 1 ELSE 0 END AS interviewed,
      CASE WHEN a.first_offer_at IS NOT NULL OR a.status = 'offer' THEN 1 ELSE 0 END AS offered
    FROM application_cv_versions v JOIN matches m ON m.id = v.match_id
    LEFT JOIN applications a ON a.cv_version_id = v.id
    WHERE v.candidate_id = ? ORDER BY offered DESC, interviewed DESC, v.created_at DESC, v.id`, candidateId));
  return rows.map(({ atsMissing, ...row }) => {
    const missing = jsonOr(atsMissing, []);
    return { ...row, atsMissing: Array.isArray(missing) ? missing.filter((item) => typeof item === 'string').slice(0, 20) : [] };
  });
}

// Every tailored CV is stored with the SHA-256 of its exact file, so an application can prove which file it used.
// Agents also send the hash they computed (checked here), the CV's ATS Hound score, its breakdown and missing keywords.
async function saveTailoredCv(request, env, user, matchId, proof = {}) {
  const db = env.DB;
  const match = await getMatch(db, matchId);
  if (!match) fail(404, 'This job match was not found.');
  if (match.decision === 'declined' || match.closedAt) fail(409, 'This job match is closed.');
  if (await stmt(db, 'SELECT id FROM applications WHERE match_id = ?', matchId).first()) fail(409, 'The submitted CV is already locked.');
  const { data, cv } = await readCvUpload(request, env);
  const sha256 = await serviceHex(data);
  if (proof.sha256 && proof.sha256 !== sha256) fail(422, 'The CV file does not match the SHA-256 that was sent with it.');
  await run(stmt(db, 'INSERT INTO cv_cleanup (id, candidate_id, created_at) VALUES (?, ?, ?)', cv.id, match.candidateId, cv.createdAt));
  await env.BUCKET.put(cvKey(cv.id), data, { httpMetadata: { contentType: PDF_TYPE } });
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, sha256, ats_score,
        ats_kind, ats_detail_json, ats_missing_json)
      SELECT ?, candidate_id, id, ?, ?, ?, ?, ?, ?, ?, ? FROM matches WHERE id = ? AND decision <> 'declined' AND closed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?) RETURNING id`,
      cv.id, cv.filename, cv.bytes, cv.createdAt, sha256, proof.atsScore ?? null, proof.atsScore === undefined ? null : proof.atsKind ?? null,
      proof.atsDetail ?? null, proof.atsMissing ?? null, matchId, matchId),
    auditStaff(db, user, 'Tailored CV added', cv.id, cv.createdAt, true),
    stmt(db, `UPDATE matches SET review_cv_id = ?, decision = CASE WHEN decision = 'approved' THEN 'pending' ELSE decision END,
      decided_at = CASE WHEN decision = 'approved' THEN NULL ELSE decided_at END
      WHERE id = ? AND EXISTS (SELECT 1 FROM application_cv_versions WHERE id = ?)`, cv.id, matchId, cv.id),
    stmt(db, `DELETE FROM cv_cleanup WHERE id = ? AND EXISTS (SELECT 1 FROM application_cv_versions WHERE id = ?)`, cv.id, cv.id),
  ]);
  if (!saved.results?.length) {
    await run(stmt(db, 'UPDATE cv_cleanup SET ready = 1 WHERE id = ?', cv.id));
    try { await flushCvCleanup(env, match.candidateId); } catch { /* Retry from the cleanup ledger. */ }
    fail(409, 'The job match changed before this CV could be attached. Refresh the shortlist.');
  }
  return json({ cv }, 201);
}

async function downloadCv(env, candidateId, id) {
  const cv = await stmt(env.DB, `SELECT ${CV_COLUMNS} FROM candidate_cvs WHERE candidate_id = ?1 AND id = ?2
    UNION ALL SELECT ${CV_COLUMNS} FROM application_cv_versions WHERE candidate_id = ?1 AND id = ?2 LIMIT 1`,
    candidateId, id).first();
  if (!cv) fail(404, 'This CV was not found.');
  if (!env.BUCKET) fail(503, 'CV storage is temporarily unavailable.');
  const object = await env.BUCKET.get(cvKey(cv.id));
  if (!object) fail(404, 'This CV was not found.');
  const safeName = cv.filename.replace(/[^a-zA-Z0-9_. -]/g, '_');
  const utf8 = encodeURIComponent(cv.filename).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
  return new Response(object.body, {
    headers: {
      'Content-Type': PDF_TYPE,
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
