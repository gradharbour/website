// Proof of sending and answer memory (job engine v2, P2; migration 0045).
//   Proof: an application counts as sent with proof only when the employer's side confirmed receipt (a thank-you page, the
//   confirmation email in the customer's job mailbox, or a status on the employer's system) and the proof is kept: a screenshot of
//   the confirmation, or the email itself. Until then the role shows as "Submitted, not confirmed". Each applied role has one
//   applydesk_proofs row with the fingerprints of the exact CV and letter sent (the files themselves are the application's CV
//   version), next to what the cloud browser typed (applydesk_form_entries). Screenshots live in the file store under
//   applydesk-proof/<customer>/; all of it is deleted with the customer.
//     GET  /api/staff/apply-queue/:id/proof              -> { proof, entries, cv }
//     POST /api/staff/apply-queue/:id/proof              { receipt, receiptText?, screenshot? (base64 PNG/JPEG) } named people only, audited
//     GET  /api/staff/apply-queue/:id/proof/screenshot   -> the confirmation screenshot
//   Answer memory: per customer, the exact text of a form question and the answer a team member approved. The cloud browser reuses
//   it only on an exact match (applydeskFormPlan). A required question nothing answers stops the form (Needs a person) and is kept
//   here as waiting for the team. Software never approves an answer.
//     GET  /api/staff/apply-queue/answers?state=waiting|approved   -> { answers }
//     POST /api/staff/apply-queue/answers/:id   { action: approve|retire, answer?, version } named people only, audited
const PROOF_RECEIPTS = { 'thank-you': 'Thank-you page', email: 'Confirmation email', 'ats-status': 'Status on the employer\'s system' };
const PROOF_SHOT_BYTES = 1500000;
const ANSWER_STATES = ['waiting', 'approved', 'retired'];

// 'sent' (Sent with proof) or 'unconfirmed' (Submitted, not confirmed) for an applied role. confirmedAt is set once, when the proof
// first became complete (a receipt with its screenshot, or the email), so the yearly screenshot clean-up does not undo it.
// legacy: the older proof key's value ('mail': the portal's email was found before this table existed).
function applydeskProofState(confirmedAt, legacy = null) {
  return confirmedAt || legacy === 'mail' ? 'sent' : 'unconfirmed';
}

// Creates or completes the proof row of an applied role. Never removes a receipt or a screenshot already kept; an email receipt
// replaces a thank-you receipt only when no screenshot backs it. The CV and letter fingerprints are taken once, at the first write.
async function applydeskProofSave(db, { matchId, receipt = null, receiptText = null, screenshotKey = null, by, at = now() }) {
  const app = await stmt(db, `SELECT m.candidate_id AS candidateId, v.id AS versionId, v.sha256, v.docx_sha256 AS docxSha256, v.cover_letter_text AS letter
    FROM matches m LEFT JOIN applications a ON a.match_id = m.id LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id WHERE m.id = ?`, matchId).first();
  if (!app) return false;
  const letter = app.letter ? await serviceHex(jobEncoder.encode(app.letter)) : null;
  const text = typeof receiptText === 'string' && receiptText.trim() ? receiptText.trim().slice(0, 300) : null;
  await run(stmt(db, `INSERT INTO applydesk_proofs (match_id, candidate_id, receipt, receipt_text, screenshot_key, cv_version_id, cv_sha256, docx_sha256, letter_sha256,
      confirmed_by, confirmed_at, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, CASE WHEN ?3 = 'email' OR (?3 IS NOT NULL AND ?5 IS NOT NULL) THEN ?10 END,
      CASE WHEN ?3 = 'email' OR (?3 IS NOT NULL AND ?5 IS NOT NULL) THEN ?11 END, ?11, ?11)
    ON CONFLICT(match_id) DO UPDATE SET
      receipt = CASE WHEN excluded.receipt IS NULL THEN receipt WHEN receipt IS NULL OR (excluded.receipt = 'email' AND screenshot_key IS NULL) OR excluded.screenshot_key IS NOT NULL
        THEN excluded.receipt ELSE receipt END,
      receipt_text = CASE WHEN excluded.receipt IS NULL THEN receipt_text WHEN receipt IS NULL OR (excluded.receipt = 'email' AND screenshot_key IS NULL) OR excluded.screenshot_key IS NOT NULL
        THEN COALESCE(excluded.receipt_text, receipt_text) ELSE receipt_text END,
      screenshot_key = COALESCE(excluded.screenshot_key, screenshot_key),
      confirmed_by = CASE WHEN confirmed_at IS NOT NULL THEN confirmed_by WHEN excluded.receipt = 'email'
        OR (COALESCE(excluded.receipt, receipt) IS NOT NULL AND COALESCE(excluded.screenshot_key, screenshot_key) IS NOT NULL) THEN ?10 END,
      confirmed_at = CASE WHEN confirmed_at IS NOT NULL THEN confirmed_at WHEN excluded.receipt = 'email'
        OR (COALESCE(excluded.receipt, receipt) IS NOT NULL AND COALESCE(excluded.screenshot_key, screenshot_key) IS NOT NULL) THEN ?11 END,
      updated_at = excluded.updated_at`,
  matchId, app.candidateId, receipt, text, screenshotKey, app.versionId || null, app.sha256 || null, app.docxSha256 || null, letter, String(by || 'system').slice(0, 200), at));
  return true;
}

async function applydeskProofView(env, matchId) {
  const db = env.DB;
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  const [proof, entries, cv, legacy] = await Promise.all([
    stmt(db, `SELECT receipt, receipt_text AS receiptText, screenshot_key IS NOT NULL AS hasScreenshot, cv_version_id AS cvVersionId, cv_sha256 AS cvSha256,
      docx_sha256 AS docxSha256, letter_sha256 AS letterSha256, confirmed_by AS confirmedBy, confirmed_at AS confirmedAt, updated_at AS updatedAt
      FROM applydesk_proofs WHERE match_id = ?`, matchId).first(),
    all(stmt(db, 'SELECT step, field, kind, value, created_at AS createdAt FROM applydesk_form_entries WHERE match_id = ? ORDER BY created_at, step LIMIT 200', matchId)),
    stmt(db, `SELECT v.id, v.filename, v.sha256, v.docx_filename AS docxFilename, v.docx_sha256 AS docxSha256, v.cover_letter_text IS NOT NULL AS letter
      FROM applications a JOIN application_cv_versions v ON v.id = a.cv_version_id WHERE a.match_id = ?`, matchId).first(),
    stmt(db, 'SELECT value FROM automation_state WHERE key = ?', 'applydesk-proof:' + matchId).first(),
  ]);
  const state = ['applied', 'reply'].includes(row.state) ? applydeskProofState(proof?.confirmedAt, legacy?.value) : null;
  return json({ state, proof: proof ? { ...proof, hasScreenshot: Boolean(proof.hasScreenshot), receiptLabel: PROOF_RECEIPTS[proof.receipt] || null,
    // The CV or letter changed after sending: the kept fingerprints no longer match the version.
    changedSince: Boolean(cv && proof.cvSha256 && cv.sha256 !== proof.cvSha256) } : null,
  entries, cv: cv ? { ...cv, letter: Boolean(cv.letter) } : null });
}

function proofImage(base64) {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(PROOF_SHOT_BYTES * 4 / 3) + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) fail(422, 'Add the screenshot as a PNG or JPEG under 1.5 MB.');
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!png && !jpeg) fail(422, 'Add the screenshot as a PNG or JPEG under 1.5 MB.');
  return { bytes, type: png ? 'image/png' : 'image/jpeg' };
}

async function applydeskProofAdd(request, env, user, matchId) {
  if (user.isAgent) fail(403, 'Only a named person can add proof.');
  const db = env.DB;
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (!['applied', 'reply'].includes(row.state)) fail(409, 'Add proof once the role is recorded as applied.');
  const data = await readJson(request, 2200000);
  if (!PROOF_RECEIPTS[data.receipt]) fail(422, 'Say what confirmed it: thank-you, email or ats-status.');
  if (data.receiptText != null && (typeof data.receiptText !== 'string' || data.receiptText.length > 300)) fail(422, 'Keep the confirmation text to 300 characters.');
  if (typeof data.receiptText === 'string' && applydeskLooksLikeCode(data.receiptText)) fail(422, 'Do not put a log-in code here.');
  // A thank-you page or a status needs its screenshot; an email is its own proof (it is in the job mailbox).
  if (data.receipt !== 'email' && data.screenshot == null) fail(422, 'Add a screenshot of the confirmation.');
  const at = now();
  let key = null;
  if (data.screenshot != null) {
    const image = proofImage(data.screenshot);
    key = 'applydesk-proof/' + row.candidate_id + '/' + matchId + '-manual-' + crypto.randomUUID().slice(0, 8) + (image.type === 'image/jpeg' ? '.jpg' : '.png');
    try { await env.BUCKET.put(key, image.bytes, { httpMetadata: { contentType: image.type } }); } catch { fail(502, 'The screenshot could not be saved. Try again.'); }
  }
  await applydeskProofSave(db, { matchId, receipt: data.receipt, receiptText: data.receiptText, screenshotKey: key, by: user.email, at });
  await run(auditStaff(db, user, 'Apply Desk added proof of sending: ' + data.receipt, row.candidate_id, at));
  return applydeskProofView(env, matchId);
}

async function applydeskProofShot(env, matchId) {
  const row = await stmt(env.DB, 'SELECT screenshot_key AS key FROM applydesk_proofs WHERE match_id = ?', matchId).first();
  if (!row?.key) fail(404, 'No confirmation screenshot is kept for this role.');
  const object = await env.BUCKET.get(row.key);
  if (!object) fail(404, 'No confirmation screenshot is kept for this role.');
  return new Response(object.body, { headers: { 'content-type': row.key.endsWith('.jpg') ? 'image/jpeg' : 'image/png', 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'content-disposition': 'inline; filename="confirmation' + (row.key.endsWith('.jpg') ? '.jpg' : '.png') + '"' } });
}

// ---------- Answer memory ----------
async function applydeskMemory(db, candidateId) {
  return all(stmt(db, "SELECT question, answer FROM applydesk_answers WHERE candidate_id = ? AND state = 'approved' AND answer IS NOT NULL ORDER BY updated_at DESC LIMIT 500", candidateId));
}

// The required questions the browser could not answer: kept as waiting for the team (once per question), audited as the system.
async function applydeskSaveAsks(db, row, asks, at = now()) {
  const list = (Array.isArray(asks) ? asks : []).filter((a) => a && typeof a.question === 'string' && a.question.trim() && a.question.length <= 200
    && ['text', 'select', 'radio', 'checkbox', 'checkboxes', 'combobox'].includes(a.kind)).slice(0, 20);
  if (!list.length) return 0;
  const results = await batch(db, list.map((a) => stmt(db, `INSERT INTO applydesk_answers (id, candidate_id, question, kind, options_json, state, asked_match_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, ?) ON CONFLICT(candidate_id, question) DO NOTHING RETURNING id`, crypto.randomUUID(), row.candidate_id, a.question.trim(), a.kind,
  Array.isArray(a.options) && a.options.length ? JSON.stringify(a.options.filter((o) => typeof o === 'string').map((o) => o.slice(0, 200)).slice(0, 50)).slice(0, 4000) : null,
  row.match_id, at, at)));
  const added = results.filter((r) => r.results?.length).length;
  if (added) await run(auditStaff(db, applydeskSystem(), 'Apply Desk kept ' + added + ' form question' + (added === 1 ? '' : 's') + ' for the team to answer', row.candidate_id, at));
  return added;
}

async function applydeskAnswerList(db, state) {
  const wanted = ANSWER_STATES.includes(state) ? state : 'waiting';
  const rows = await all(stmt(db, `SELECT a.id, a.candidate_id AS candidateId, COALESCE(NULLIF(p.name, ''), c.email) AS customer, a.question, a.kind, a.options_json AS optionsJson,
      a.answer, a.state, a.asked_match_id AS matchId, m.company, m.role, a.approved_by AS approvedBy, a.approved_at AS approvedAt, a.version, a.updated_at AS updatedAt
    FROM applydesk_answers a JOIN candidates c ON c.id = a.candidate_id LEFT JOIN candidate_profiles p ON p.candidate_id = a.candidate_id LEFT JOIN matches m ON m.id = a.asked_match_id
    WHERE a.state = ? AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = a.candidate_id) ORDER BY a.updated_at DESC LIMIT 200`, wanted));
  return { state: wanted, answers: rows.map(({ optionsJson, ...row }) => { let options = []; try { options = JSON.parse(optionsJson || '[]'); } catch { options = []; } return { ...row, options }; }) };
}

async function applydeskAnswerDecide(request, env, user, id) {
  if (user.isAgent) fail(403, 'Only a named person can approve an answer.');
  const db = env.DB;
  const data = await readJson(request, 4000);
  const row = await stmt(db, 'SELECT * FROM applydesk_answers WHERE id = ?', id).first();
  if (!row) fail(404, 'This question is not kept any more.');
  if (!Number.isInteger(data.version) || data.version !== row.version) fail(409, 'Someone changed this answer. Reload and try again.');
  const at = now();
  if (data.action === 'retire') {
    const [moved] = await batch(db, [stmt(db, "UPDATE applydesk_answers SET state = 'retired', version = version + 1, updated_at = ? WHERE id = ? AND version = ? RETURNING id", at, id, row.version),
      auditStaff(db, user, 'Apply Desk retired a form answer', row.candidate_id, at, true)]);
    if (!moved.results?.length) fail(409, 'Someone changed this answer. Reload and try again.');
    return json({ ok: true });
  }
  if (data.action !== 'approve') fail(422, 'Choose approve or retire.');
  const answer = typeof data.answer === 'string' ? data.answer.trim() : '';
  if (!answer || answer.length > 500) fail(422, 'Write the answer (up to 500 characters).');
  if (applydeskLooksLikeCode(answer)) fail(422, 'Do not save a log-in code as an answer.');
  let options = [];
  try { options = JSON.parse(row.options_json || '[]'); } catch { options = []; }
  // A choice is one of the form's own options, word for word; a single box is Yes or No. Nothing else.
  if (['select', 'radio', 'checkboxes'].includes(row.kind) && options.length && !options.includes(answer)) fail(422, 'Pick one of the form\'s own options.');
  if (row.kind === 'checkbox' && !['Yes', 'No'].includes(answer)) fail(422, 'Answer Yes or No for a single box.');
  const [moved] = await batch(db, [stmt(db, `UPDATE applydesk_answers SET answer = ?, state = 'approved', approved_by = ?, approved_at = ?, version = version + 1, updated_at = ?
    WHERE id = ? AND version = ? RETURNING id`, answer, user.email, at, at, id, row.version), auditStaff(db, user, 'Apply Desk approved a form answer', row.candidate_id, at, true)]);
  if (!moved.results?.length) fail(409, 'Someone changed this answer. Reload and try again.');
  return json({ ok: true });
}

// Routes under /api/staff/apply-queue handled here; null when the path is not one of them.
async function applydeskProofRoute(request, env, url, user) {
  if (url.pathname === '/api/staff/apply-queue/answers') {
    if (request.method !== 'GET') fail(405, 'Use GET to read the form answers.');
    return json(await applydeskAnswerList(env.DB, url.searchParams.get('state')));
  }
  const answer = url.pathname.match(/^\/api\/staff\/apply-queue\/answers\/([^/]+)$/);
  if (answer) {
    if (request.method !== 'POST') fail(405, 'Use POST to approve or retire an answer.');
    return applydeskAnswerDecide(request, env, user, decodePath(answer[1]));
  }
  const shot = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/proof\/screenshot$/);
  if (shot) {
    if (request.method !== 'GET') fail(405, 'Use GET to read the screenshot.');
    return applydeskProofShot(env, decodePath(shot[1]));
  }
  const proof = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/proof$/);
  if (proof) {
    if (request.method === 'GET') return applydeskProofView(env, decodePath(proof[1]));
    if (request.method === 'POST') return applydeskProofAdd(request, env, user, decodePath(proof[1]));
    fail(405, 'Use GET or POST for the proof.');
  }
  return null;
}
