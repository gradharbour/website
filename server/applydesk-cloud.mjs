// ApplyJet cloud browser (Task 20; Deepak, 13 Dec 2026: "make process where you dont need physical pc to apply and also if you need
// to apply where you take my approval for captcha or human verification"). A hosted browser session opens a Ready-to-apply role's job
// link, fills the whole form from the customer's details, uploads the tailored CV and the cover letter, and stops. What no saved answer covers is
// never guessed: it is asked on the Apply queue page (form-questions.mjs), and the form goes on with the answer. It never types a password into a
// company portal and never presses the final Submit: a person does, with "Approve and submit", and the approval is audited by name. A code that
// was emailed to the customer is typed only when an owner turned cloudCodes on (applydeskCloudCode), once a session.
//   POST /api/staff/apply-queue/:matchId/cloud/start     the person holding the role, or an owner, opens a session -> { session }
//   GET  /api/staff/apply-queue/:matchId/cloud           owner, admin or the holder: the session and its live-view link (not stored) -> { session, liveUrl }
//   POST /api/staff/apply-queue/:matchId/cloud/continue  "Done, continue": the person finished the step in the live view -> { session }
//   POST /api/staff/apply-queue/:matchId/cloud/approve   "Approve and submit": holder or owner; only a session on the review page -> { session }
//   POST /api/staff/apply-queue/:matchId/cloud/close     close and wipe -> { session }
// A sign-in, new account, one-time code or CAPTCHA anywhere on the page pauses the session: the role moves to Needs a person with the
// reason, and the owner (or the team member who took it) gets a staff task, an email and a WhatsApp message to the owner's own number.
// Alerts name the reason only: never a code or a password. Software never solves, skips or outsources a CAPTCHA.
// LinkedIn Easy Apply and Indeed Apply (route job-board, decided from the job link): the session only opens the page and pauses for a sign-in; the
// person reveals the customer's own password with the audited vault reveal and signs in inside the live view, then does every click. Each session has its own browser context (no shared cookies); sessions are
// closed and wiped after each role, after 15 minutes idle while software has it, and after 2 hours idle while a person has it (paused, manual,
// review; applydeskCloudSweep, on the 5-minute tick); only the confirmation
// screenshot is kept (file store applydesk-proof/<customer>/<role>). Off until an owner turns on cloudLive in the ApplyJet settings.
// The browser provider is a small object (env.APPLYDESK_BROWSER; see docs/APPLYDESK-CLOUD.md for the methods): open, look, fill, liveView,
// submit, close. Without one connected, start answers 503.
const CLOUD_IDLE_MS = 15 * 60000;
const CLOUD_HELD_IDLE_MS = 2 * 60 * 60000; // a person working in the live view (sign-in, by hand, review)
const CLOUD_HELD_STATES = ['paused', 'manual', 'review'];
const CLOUD_LIVE_STATES = "('opening', 'running', 'paused', 'review', 'manual', 'submitting')";
const CLOUD_NOT_LIVE = 'Cloud applying is not switched on.';
const CLOUD_NO_BROWSER = 'The cloud browser is not connected yet.';
const CLOUD_STILL = 'The page still needs a person. Finish the step in the live view, then tap Done, continue.';
const CLOUD_OLD_CV = 'The CV was replaced after this form was filled. Nothing was sent. Close the session and start again.';
const CLOUD_METHODS = ['open', 'look', 'fill', 'liveView', 'submit', 'close'];
const CHECK_LEFT = 'the form is filled in, its human check is left'; // the window on a computer says it too (windowSays)
const CLOUD_MANUAL_TEXT = 'apply by hand in the live view';
// Browser minutes per Dublin day (audit item 87). Cloudflare's Workers Free plan gives 10 browser minutes a day; a paid plan can set
// APPLYDESK_BROWSER_MINUTES higher. A session is counted from its start to its close (or to now while it is open). No new session starts
// with less than CLOUD_START_MINUTES left, and the 5-minute sweep closes open sessions once less than CLOUD_STOP_MINUTES is left.
const CLOUD_DAY_MINUTES = 10;
const CLOUD_START_MINUTES = 3;
const CLOUD_STOP_MINUTES = 1;
const CLOUD_MINUTES_UP = 'Today\'s cloud browser minutes are nearly used up. Apply by hand in a normal browser, or start the session tomorrow.';
const CLOUD_UNCONFIRMED = 'Submit was pressed but no confirmation was seen. Check the portal before trying again.';
function applydeskBrowser(env) {
  // A provider set by the checks, else Cloudflare Browser Run when the BROWSER binding is connected (applydesk-browser.mjs).
  const browser = env.APPLYDESK_BROWSER || applydeskCloudflareBrowser(env);
  return browser && CLOUD_METHODS.every((name) => typeof browser[name] === 'function') ? browser : null;
}

// answering: the AI has the questions of the form. asks: a person can answer some.
const CLOUD_ROW = `SELECT s.*, ${formAiOpen('s.match_id', 's.candidate_id')} AS answering, EXISTS (SELECT 1 FROM form_questions f WHERE f.match_id = s.match_id AND f.answered_at IS NULL) AS asks FROM applydesk_cloud_sessions s`;
const cloudView = (row) => row && ({ id: row.id, matchId: row.match_id, state: row.state, pauseReason: row.pause_reason, ...(row.state === 'paused' && row.asks ? row.answering ? { answering: true } : { asks: true } : {}), route: row.route, approvedBy: row.approved_by,
  approvedAt: row.approved_at, lastActivityAt: row.last_activity_at, createdAt: row.created_at, closedAt: row.closed_at, closedReason: row.closed_reason });
const cloudLive = (db, matchId) => stmt(db, `${CLOUD_ROW} WHERE s.match_id = ? AND s.state IN ${CLOUD_LIVE_STATES}`, matchId).first();
const cloudLatest = (db, matchId) => stmt(db, 'SELECT * FROM applydesk_cloud_sessions WHERE match_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', matchId).first();
const cloudOne = (db, id) => stmt(db, CLOUD_ROW + ' WHERE s.id = ?', id).first();

// Moves a session from one state to another only while it is in the state the caller read; false when someone else got there first.
async function cloudSet(db, id, from, to, at, extra = {}) {
  const row = await stmt(db, `UPDATE applydesk_cloud_sessions SET state = ?1, pause_reason = ?2, last_activity_at = ?3, updated_at = ?3,
    closed_at = CASE WHEN ?1 IN ('done', 'closed', 'failed') THEN ?3 ELSE closed_at END, closed_reason = COALESCE(?4, closed_reason), provider_session_id = COALESCE(?5, provider_session_id)
    WHERE id = ?6 AND state = ?7 RETURNING id`, to, extra.reason ?? null, at, extra.closedReason ?? null, extra.providerSessionId ?? null, id, from).first();
  return Boolean(row);
}

async function cloudWho(db, matchId) {
  return stmt(db, `SELECT COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer, m.company FROM matches m ${customerNameJoins('m.candidate_id')} WHERE m.id = ?`, matchId).first();
}

// The phone alert: a staff email to the person who took the role (else the owner) and a WhatsApp message to the owner's own number.
// kind 'needs' (reason) or 'ready'. The text names the customer, the employer and the reason; never a code, a password or a CV.
// WhatsApp carries no link in "Ready to submit"; the email does. Failed sends are logged (name only) and never undo the session.
async function applydeskCloudAlert(env, db, row, kind, reason, at, detail = null, words = null) {
  const who = await cloudWho(db, row.match_id);
  if (!who) return;
  const link = applydeskQueueLink(env, row.match_id);
  const text = kind === 'ready' ? `Ready to submit: ${who.customer} – ${who.company}`
    : `Needs you: ${who.customer} – ${who.company}: ${words || (reason === 'manual' ? CLOUD_MANUAL_TEXT : APPLYDESK_REASON_TEXT[reason] || 'a person is needed')}. Open: ${link}`;
  const queue = await stmt(db, 'SELECT taken_by, taken_at FROM applydesk_queue WHERE match_id = ?', row.match_id).first();
  const ownerEmail = await applydeskNotifyOwner(db, env);
  const to = queue && holds(queue) ? queue.taken_by : ownerEmail;
  try {
    await applydeskTeamMail(env, to, text.split(' Open:')[0], kind === 'ready' ? text + '\nCheck the filled page in the live view, then tap Approve and submit.\nOpen: ' + link : text + (detail ? '\n' + detail : ''), 'applydesk-cloud:' + row.id + ':' + kind + ':' + at);
  } catch (error) { console.error('ApplyJet cloud email failed:', error?.name || 'Error'); }
  await waOwnerTell(env, text);
  // On Telegram for every owner and admin who wants to hear of it, in fixed words and without the name of the customer (telegram.mjs).
  try {
    const form = { id: row.id, state: kind === 'ready' ? 'ready' : 'you' }, said = who.company + ': ' + (kind === 'ready' ? 'the form is ready to submit' : APPLYDESK_REASON_TEXT[reason] || 'the form needs a person') + '.';
    await tgTo(env, (await alertWants(env))(await opsPeople(env), [form]).map(([emails]) => [emails, said, [[who.company + ': open it', link]]]));
  } catch (error) { console.error('ApplyJet cloud Telegram failed:', error?.name || 'Error'); }
}

// WhatsApp to the owner's own number (the bell > Your alerts), once the company number is connected at Meta. True when Meta took it. Never throws.
async function waOwnerTell(env, text) {
  if (!waConnected(env)) return false;
  try {
    const number = (await applydeskSettings(env.DB)).ownerWhatsapp;
    if (!number) return false;
    const response = await fetch(WA_GRAPH + env.WHATSAPP_PHONE_NUMBER_ID + '/messages', { method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + env.WHATSAPP_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: number.slice(1), type: 'text',
        text: { preview_url: false, body: text } }) });
    if (!response.ok) console.error('ApplyJet cloud WhatsApp refused:', response.status);
    return response.ok;
  } catch (error) { console.error('ApplyJet cloud WhatsApp failed:', error?.name || 'Error'); return false; }
}

// The session found a human check: pause it, put the role in Needs a person with the reason, alert. note: what the person must do
// (the form questions no saved answer covers), kept on the queue row and in the staff task. words: what the alert says instead of the reason.
async function applydeskCloudPause(env, db, row, from, reason, at, note = null, words = null) {
  if (!await cloudSet(db, row.id, from, 'paused', at, { reason })) return;
  const queue = await stmt(db, 'SELECT state FROM applydesk_queue WHERE match_id = ?', row.match_id).first();
  const safe = reason === 'manual' ? 'unreadable' : reason;
  if (reason !== 'manual' && queue?.state === 'ready-to-apply') {
    try { await applydeskMove(db, env, applydeskSystem(), row.match_id, 'needs-person', { reason: safe, note: note || 'The cloud session paused for a person.' }); }
    catch (error) { console.error('ApplyJet cloud move failed:', error?.name || 'Error'); }
  }
  await applydeskCloudAlert(env, db, row, 'needs', reason, at, note, words);
}

// The ordinary fields from the details checklist (the same ones as the apply pack) and the tailored CV. Never a password or a code.
async function applydeskCloudInput(db, row) {
  const [match, version, permission, checklist] = await Promise.all([
    stmt(db, 'SELECT review_cv_id AS cvId, location, company FROM matches WHERE id = ?', row.match_id).first(),
    stmt(db, `SELECT v.id, v.filename, v.sha256, v.docx_key AS docxKey, v.docx_filename AS docxFilename, v.docx_sha256 AS docxSha256,
      v.docx_bytes AS docxBytes, v.cover_letter_text AS coverLetter, p.letter_docx_name AS letterDocx, p.letter_docx_bytes AS letterDocxBytes, p.letter_docx_sha256 AS letterDocxSha256,
      p.letter_pdf_name AS letterPdf, p.letter_pdf_bytes AS letterPdfBytes, p.letter_pdf_sha256 AS letterPdfSha256
      FROM application_cv_versions v JOIN matches m ON m.review_cv_id = v.id LEFT JOIN cv_papers p ON p.version_id = v.id WHERE m.id = ?`, row.match_id).first(),
    stmt(db, 'SELECT profile_json FROM application_permissions WHERE candidate_id = ?', row.candidate_id).first(),
    detailsChecklist(db, row.candidate_id),
  ]);
  let profile = {};
  try { profile = JSON.parse(permission?.profile_json || '{}') || {}; } catch { profile = {}; }
  const text = (value) => (Array.isArray(value) ? value.map((entry) => (entry && typeof entry === 'object' ? Object.values(entry).join(' ') : String(entry))).join(', ') : String(value));
  // The checklist's merged answers: a detail the customer gave in any dashboard form (QA G17), the confirmed profile first.
  // Permission and pay count for the country of this job alone (formAnswersAt).
  const everywhere = { ...profile, ...checklist.answers }, land = landOfRole({ location: match?.location }), known = formAnswersAt(everywhere, land);
  const bank = applydeskFormBank(everywhere, land), said = { 'notice-period': bank.notice, phone: bank.phone }; // "1 month", not the short form it is saved in
  const fields = checklist.items.filter((item) => item.status === 'done' && APPLYDESK_PACK_ANSWERS[item.key] && String(known[APPLYDESK_PACK_ANSWERS[item.key]] ?? '') !== '')
    .map((item) => ({ key: item.key, label: detailsLabelIn(item, known.country), value: said[item.key] || text(known[APPLYDESK_PACK_ANSWERS[item.key]]) }));
  // Name and email come from the customer's own record: the same ones the team uses on any application. The email is the one on the CV.
  const person = await stmt(db, `SELECT p.name, ${applicationEmailSql('c')} AS email FROM candidates c LEFT JOIN candidate_profiles p ON p.candidate_id = c.id WHERE c.id = ?`, row.candidate_id).first();
  fields.unshift(...applydeskFormNames(person?.name || profile.name));
  if (person?.email) fields.unshift({ key: 'email', label: 'Email', value: person.email });
  // Founder rule (15 Dec 2026): forms get the tailored Word CV when it has one the browser can carry, else the PDF as before.
  const word = version?.docxKey && version.docxBytes <= BROWSER_CV_MAX;
  const cv = !match?.cvId || !version ? null : word
    ? { id: version.id, filename: serviceShortFilename(version.docxFilename, match.company), sha256: version.docxSha256, contentType: DOCX_TYPE }
    : { id: version.id, filename: serviceShortFilename(version.filename, match.company), sha256: version.sha256 };
  // The letter as a file, for a form that asks for one: Word like the CV, else the PDF.
  const letterFile = (kind, name, bytes, sha256) => (name && bytes <= BROWSER_CV_MAX ? { id: version.id, fileKey: letterKey(version.id, kind), filename: name, sha256, contentType: LETTER_TYPES[kind] } : null);
  const letter = version && (letterFile('docx', version.letterDocx, version.letterDocxBytes, version.letterDocxSha256) || letterFile('pdf', version.letterPdf, version.letterPdfBytes, version.letterPdfSha256));
  // The cover letter the cloud run wrote for this CV (audit item 42): the browser puts it in an empty cover letter box, nowhere else.
  // bank: the customer's saved answers in the words forms use, for every other question (applydesk-forms.mjs). given: what people of the team
  // answered for this form and for the customer's forms (form-questions.mjs).
  return { fields, cv, letter: letter || null, coverLetter: version?.coverLetter || null, bank, given: await formQuestionsGiven(db, row) };
}

// Browser minutes used today (Dublin day): each session from its start to its close, or to now while it is still open.
async function applydeskCloudMinutesUsed(db, at = now()) {
  const rows = await all(stmt(db, 'SELECT created_at AS createdAt, closed_at AS closedAt FROM applydesk_cloud_sessions WHERE created_at >= ?', agentDayStart()));
  const end = Date.parse(at);
  return rows.reduce((total, row) => total + Math.max(0, Math.min(end, Date.parse(row.closedAt || at)) - Date.parse(row.createdAt)), 0) / 60000;
}
function applydeskCloudMinutes(env) {
  const value = Number(env.APPLYDESK_BROWSER_MINUTES);
  return Number.isFinite(value) && value >= 1 && value <= 1440 ? value : CLOUD_DAY_MINUTES;
}

// A code that the employer's site emailed to the customer. Read from the customer's connected job mailbox and typed by software only when an
// owner turned cloudCodes on, once for a session, on the site of the role or a known application system, and only a code that came after the
// session began, from that site's own proven address (applydeskCodeFromMail). It is typed and forgotten: no table, no log, no message holds it.
// Never at a job board, and never where the page wants proof of a human. true: typed. false: a person does it, as before.
const CLOUD_CODE_WAITS = [1500, 2500, 4000, 5000];
async function applydeskCloudCode(env, db, browser, row, page) {
  if (row.route === 'job-board' || typeof browser.code !== 'function' || !(await applydeskSettings(db)).cloudCodes) return false;
  const session = await cloudOne(db, row.id);
  if (!session || session.code_tried_at) return false;
  const match = await stmt(db, 'SELECT url FROM matches WHERE id = ?', row.match_id).first(), portal = applydeskCodePortal(match?.url), host = applydeskHostOf(page?.url);
  if (!host || !applydeskCodeSender(host, portal)) return false;
  try {
    const account = await jobMailboxAccess(env, row.candidate_id), seen = new Set();
    if (!account) return false;
    for (const wait of CLOUD_CODE_WAITS) {
      await new Promise((done) => setTimeout(done, wait));
      const found = await applydeskCodeFromMail(env, row.candidate_id, portal, { since: Date.parse(session.created_at), account, seen });
      if (!found) continue;
      const at = now();
      // Written down before it is typed: a second try would be a person's. The host only, never the code.
      const [claimed] = await batch(db, [stmt(db, 'UPDATE applydesk_cloud_sessions SET code_tried_at = ?1, last_activity_at = ?1 WHERE id = ?2 AND code_tried_at IS NULL RETURNING id', at, row.id),
        trackActivity(db, 'system', applydeskSystem(), 'ApplyJet used an emailed code', row.match_id, at, { candidateId: row.candidate_id, afterWrite: true, details: { host } })]);
      return Boolean(claimed.results?.length) && await browser.code(session.provider_session_id, found.code) === true;
    }
  } catch (error) { console.error('ApplyJet emailed code failed:', error?.name || 'Error'); }
  return false;
}

// Runs the session from its current page: stops on a human check (paused), at the review page (review), or hands a job-board page to the person
// (sign-in pause first, then manual). first: the session was just opened.
async function applydeskCloudDrive(env, db, browser, row, from, first = false) {
  const at = now();
  const sessionId = row.provider_session_id;
  const stop = (page) => applydeskCloudCheck(page);
  if (row.route === 'job-board') {
    const reason = stop(await browser.look(sessionId));
    if (reason) return applydeskCloudPause(env, db, row, from, reason, at);
    // A new browser context is never signed in: the first time, the person signs in inside the live view (software never types a password).
    // After "Done, continue" the page is the person's to work by hand.
    if (first) return applydeskCloudPause(env, db, row, from, 'sign-in', at);
    if (await cloudSet(db, row.id, from, 'manual', at, { reason: 'manual' })) await applydeskCloudAlert(env, db, row, 'needs', 'manual', at);
    return;
  }
  // The page as it stands, and after an emailed code when it asks for one and may have it.
  const see = async () => { const page = await browser.look(sessionId); return stop(page) === 'code' && await applydeskCloudCode(env, db, browser, row, page) ? browser.look(sessionId) : page; };
  let page = await see();
  let reason = stop(page), note = null, words = null;
  // Twice at most: a code in the middle of a form, and the rest of the form after it.
  for (let turn = 0; turn < 2 && !reason; turn++) {
    const input = await applydeskCloudInput(db, row), filled = await browser.fill(sessionId, input);
    // What went into each field is kept for the audit trail (never a secret field). A failed save never stops the session.
    try { await applydeskFormSave(db, row, filled?.typed); } catch (error) { console.error('ApplyJet form entries not saved:', error?.name || 'Error'); }
    const before = await browser.look(sessionId), coded = stop(before) === 'code';
    page = coded ? await see() : before;
    reason = stop(page);
    if (coded && !reason && turn === 0) continue;
    if (reason) break;
    // A page that is signed in as somebody else fills in their details by itself. That form is never sent.
    const other = formStranger(await browser.who(sessionId), input.fields, [...input.given.own.values(), ...input.given.kept.values(), ...(Array.isArray(filled?.typed) ? filled.typed.map((one) => one.value) : [])]);
    if (other) {
      [reason, words] = ['unreadable', `another ${other.what} stands in this form`];
      note = `Another ${other.what} stands in this form: ${other.text}. It has to be ${other.right}. Put it right in the live view, then tap Done, continue.`.slice(0, 500);
      break;
    }
    // A required question that no saved answer covers is never guessed (audit item 45): the AI answers what the facts prove, a person the rest on
    // the Apply queue page, and the form goes on (form-ai.mjs, form-questions.mjs).
    const asks = Array.isArray(filled?.unanswered) ? filled.unanswered.filter((ask) => ask && typeof ask.key === 'string' && typeof ask.question === 'string') : [];
    const byHand = (Array.isArray(filled?.byHand) ? filled.byHand : []).filter((label) => typeof label === 'string' && label).map((label) => label.slice(0, 120)).join('; ');
    await formQuestionsSave(db, row, asks);
    // The AI of a team computer tries first (form-ai.mjs): the page waits for it, and nobody is told yet.
    if (asks.length && await formAiAsk(db, row, asks)) return void await cloudSet(db, row.id, from, 'paused', now(), { reason: 'unreadable' });
    if (asks.length) {
      reason = 'unreadable';
      ({ words, note } = formLeftWords(asks.map((ask) => ask.question)));
    } else if (byHand) {
      [reason, words] = ['unreadable', 'the form insists on something only a person can fill'];
      note = ('The form insists on this, and only a person can fill it, in the live view. It is not kept here: ' + byHand).slice(0, 500);
    } else if (page?.gone) [reason, words] = ['unreadable', "the employer's page says that the job is gone"];
    // Its own human check comes last, because a tick is good for about two minutes only.
    else if (page?.human === true) {
      reason = 'captcha';
      if (page.atReview === true) [words, note] = [CHECK_LEFT, 'The form is filled in. Only its human check is left: do it in the live view, then tap Done, continue.'];
    }
    else if (page?.atReview !== true) reason = 'unreadable';
    break;
  }
  if (reason) return applydeskCloudPause(env, db, row, from, reason, now(), note, words);
  const readyAt = now();
  if (await cloudSet(db, row.id, from, 'review', readyAt)) await applydeskCloudAlert(env, db, row, 'ready', null, readyAt);
}

// May this person act on the role's session: the holder of a live take or an owner (agents and the system never approve).
async function cloudPerson(env, user, matchId, { admin = false } = {}) {
  const db = env.DB;
  const row = await queueRowLive(db, matchId);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (user.isAgent) fail(403, 'Only a named person can do this.');
  const holder = row.taken_by === user.email && holds(row);
  if (!holder && !user.isOwner && !(admin && await operationsRole(env, user) === 'admin')) fail(holder ? 403 : 409, holds(row) ? row.taken_by + ' is working on this role.' : 'Take this role first.');
  return { row, holder };
}

async function applydeskCloudStart(env, user, matchId) {
  const db = env.DB;
  const found = await queueRowLive(db, matchId);
  if (!found) fail(404, 'This role is not in the Apply queue.');
  if (!(await applydeskSettings(db)).cloudLive) fail(409, CLOUD_NOT_LIVE);
  const browser = applydeskBrowser(env);
  if (!browser) fail(503, CLOUD_NO_BROWSER);
  const holder = found.taken_by === user.email && holds(found);
  if (!user.isOwner && !holder) fail(409, holds(found) ? found.taken_by + ' is working on this role.' : 'Take this role first.');
  if (found.state !== 'ready-to-apply') fail(409, 'Only a role in Ready to apply can start a cloud session.');
  await applydeskRequireJobOpen(db, matchId);
  await applydeskRequireEligible(db, user, found.candidate_id);
  await applydeskRequireScore(db, matchId);
  if (!await applydeskPostingChecked(db, matchId)) fail(409, BLOCK_NOT_CHECKED);
  if (applydeskCloudMinutes(env) - await applydeskCloudMinutesUsed(db) < CLOUD_START_MINUTES) fail(409, CLOUD_MINUTES_UP);
  const match = await stmt(db, 'SELECT url FROM matches WHERE id = ?', matchId).first();
  const id = crypto.randomUUID();
  const at = now();
  // A new browser context for every session, so no cookies are shared with any other customer or role.
  const contextId = 'gh-' + crypto.randomUUID();
  const claimed = await batch(db, [stmt(db, `INSERT INTO applydesk_cloud_sessions (id, match_id, candidate_id, route, context_id, state, started_by, last_activity_at, created_at, updated_at)
    SELECT ?1, ?2, ?3, ?4, ?5, 'opening', ?6, ?7, ?7, ?7 WHERE NOT EXISTS (SELECT 1 FROM applydesk_cloud_sessions WHERE match_id = ?2 AND state IN ${CLOUD_LIVE_STATES})
    AND EXISTS (SELECT 1 FROM applydesk_queue WHERE match_id = ?2 AND state = 'ready-to-apply' AND ${APPLYDESK_JOB_OPEN}) RETURNING id`, id, matchId, found.candidate_id, found.route ?? null, contextId, user.email, at),
  auditStaff(db, user, 'ApplyJet started a cloud session', found.candidate_id, at, true, { role: matchId })]);
  if (!claimed[0].results?.length) fail(409, 'A cloud session is already open for this role.');
  let opened;
  try { opened = await browser.open({ contextId, url: match.url, idleMs: CLOUD_HELD_IDLE_MS }); }
  catch (error) {
    console.error('ApplyJet cloud open failed:', error?.name || 'Error');
    await cloudSet(db, id, 'opening', 'failed', now(), { closedReason: 'could not open' });
    fail(502, 'The cloud browser could not open the page. Try again, or apply by hand.');
  }
  if (!await cloudSet(db, id, 'opening', 'running', now(), { providerSessionId: String(opened.sessionId) })) {
    try { await browser.close(String(opened.sessionId)); } catch { /* the provider's own timeout wipes it */ }
    fail(409, 'This session changed. Reload.');
  }
  await applydeskCloudOn(env, db, browser, id, true);
  return json({ session: cloudView(await cloudOne(db, id)) });
}
// A session that runs: fills its page and the next ones. Whatever goes wrong there is for a person.
async function applydeskCloudOn(env, db, browser, id, first = false) {
  const row = await cloudOne(db, id);
  try { await applydeskCloudDrive(env, db, browser, row, 'running', first); }
  catch (error) {
    console.error('ApplyJet cloud run failed:', error?.name || 'Error');
    await applydeskCloudPause(env, db, row, 'running', 'unreadable', now());
  }
}

async function applydeskCloudContinue(env, user, matchId) {
  const db = env.DB;
  const { row: queue } = await cloudPerson(env, user, matchId);
  await applydeskRequireEligible(db, user, queue.candidate_id);
  const browser = applydeskBrowser(env);
  if (!browser) fail(503, CLOUD_NO_BROWSER);
  const session = await cloudLive(db, matchId);
  if (!session || session.state !== 'paused') fail(409, 'There is no paused session for this role.');
  // The check at the end of a form that is filled in has to be done. One in front of the form is over when the form is there, whatever stands at its end.
  const page = await browser.look(session.provider_session_id), check = applydeskCloudCheck(page, session.pause_reason === 'captcha' && page?.atReview === true);
  // The page still wants a code: it may have come by now (applydeskCloudCode, in the run below). Anything else is still for the person.
  if (check && !(check === 'code' && !session.code_tried_at && session.route !== 'job-board' && (await applydeskSettings(db)).cloudCodes)) {
    await stmt(db, 'UPDATE applydesk_cloud_sessions SET last_activity_at = ? WHERE id = ?', now(), session.id).run();
    fail(409, CLOUD_STILL);
  }
  if (!await cloudSet(db, session.id, 'paused', 'running', now())) fail(409, 'This session changed. Reload.');
  await run(auditStaff(db, user, 'ApplyJet continued a cloud session', queue.candidate_id, now(), false, { role: matchId }));
  await applydeskCloudOn(env, db, browser, session.id);
  return json({ session: cloudView(await cloudOne(db, session.id)) });
}

// "Approve and submit": the only way a cloud session presses Submit. The approval (who, when) is written in the same batch that moves the
// session to submitting, so a second tap or a second person changes nothing. A failed submit is never retried and never recorded as applied.
async function applydeskCloudApprove(env, user, matchId) {
  const db = env.DB;
  const { row: queue } = await cloudPerson(env, user, matchId);
  await applydeskRequireEligible(db, user, queue.candidate_id);
  // A review can outlive either switch. Fail closed before touching the provider or recording approval.
  if (env.GRADHARBOUR_SUBMISSIONS_ENABLED !== 'true') fail(409, 'Employer submissions are disabled. Nothing was sent.');
  if (!(await applydeskSettings(db)).cloudLive) fail(409, CLOUD_NOT_LIVE);
  const browser = applydeskBrowser(env);
  if (!browser) fail(503, CLOUD_NO_BROWSER);
  const session = await cloudLive(db, matchId);
  if (!session || session.state !== 'review') fail(409, 'The form is not ready to submit. Finish the steps first.');
  if (session.route === 'job-board') fail(409, 'LinkedIn, Indeed and Glassdoor applications are sent by hand.');
  if (!['ready-to-apply', 'needs-person'].includes(queue.state)) fail(409, 'This role is no longer open to apply. Nothing was sent.');
  await applydeskRequireJobOpen(db, matchId);
  // Approved again after the form was filled: the CV was replaced in between, and the form still holds the old one.
  if (await stmt(db, 'SELECT 1 AS yes FROM matches WHERE id = ? AND decided_at > ?', matchId, session.updated_at).first()) fail(409, CLOUD_OLD_CV);
  // The person may have kept working in the live view since the alert: look again, and submit only a clean review page.
  let page;
  try { page = await browser.look(session.provider_session_id); } catch { page = null; }
  const blocked = page ? (applydeskCloudCheck(page, true) || (page.atReview === true ? null : 'unreadable')) : 'unreadable';
  if (blocked) {
    await applydeskCloudPause(env, db, session, 'review', blocked, now());
    fail(409, CLOUD_STILL);
  }
  const at = now();
  const [moved] = await batch(db, [stmt(db, `UPDATE applydesk_cloud_sessions SET state = 'submitting', approved_by = ?1, approved_at = ?2, last_activity_at = ?2, updated_at = ?2
    WHERE id = ?3 AND state = 'review' AND EXISTS (SELECT 1 FROM applydesk_queue WHERE match_id = ?4 AND state IN ('ready-to-apply', 'needs-person') AND ${APPLYDESK_JOB_OPEN}) RETURNING id`, user.email, at, session.id, matchId), auditStaff(db, user, 'ApplyJet approved the final submit', queue.candidate_id, at, true)]);
  if (!moved.results?.length) fail(409, 'The form is not ready to submit. Finish the steps first.');
  let shot;
  try { shot = await browser.submit(session.provider_session_id); }
  catch (error) {
    console.error('ApplyJet cloud submit failed:', error?.name || 'Error');
    await cloudSet(db, session.id, 'submitting', 'failed', now(), { closedReason: 'submit failed' });
    try { await browser.close(session.provider_session_id); } catch { /* the sweep and the provider's own timeout wipe it */ }
    const current = await stmt(db, 'SELECT state FROM applydesk_queue WHERE match_id = ?', matchId).first();
    if (current?.state === 'ready-to-apply') {
      try { await applydeskMove(db, env, applydeskSystem(), matchId, 'needs-person', { reason: 'unreadable', note: 'The submit did not finish. Check the portal before trying again.' }); }
      catch (moveError) { console.error('ApplyJet cloud move failed:', moveError?.name || 'Error'); }
    }
    fail(409, 'The submit did not finish. Check the portal before trying again.');
  }
  const proofType = shot?.contentType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  // Only a confirmation the browser saw (thank-you text, a confirmation address, or the form gone with no errors) counts as sent
  // (audit item 43). Anything else: the screenshot is kept for the team, the session fails and the role needs a person. Never Applied.
  const confirmed = shot?.confirmed === true;
  const proofKey = 'applydesk-proof/' + queue.candidate_id + '/' + matchId + '-' + session.id + (confirmed ? '' : '-unconfirmed') + (proofType === 'image/jpeg' ? '.jpg' : '.png');
  let proofSaved = false;
  try { if (shot?.screenshot) { await env.BUCKET.put(proofKey, shot.screenshot, { httpMetadata: { contentType: proofType } }); proofSaved = true; } }
  catch (error) { console.error('ApplyJet cloud proof not saved:', error?.name || 'Error'); }
  try { await browser.close(session.provider_session_id); } catch (error) { console.error('ApplyJet cloud close failed:', error?.name || 'Error'); }
  if (!confirmed) {
    await stmt(db, 'UPDATE applydesk_cloud_sessions SET proof_key = ?, state = ?, closed_at = ?, closed_reason = ?, updated_at = ? WHERE id = ? AND state = ?',
      proofSaved ? proofKey : null, 'failed', now(), 'submit unconfirmed', now(), session.id, 'submitting').run();
    await run(auditStaff(db, user, 'ApplyJet submit not confirmed', queue.candidate_id, now(), false, { role: matchId }));
    const current = await stmt(db, 'SELECT state FROM applydesk_queue WHERE match_id = ?', matchId).first();
    if (current?.state === 'ready-to-apply') {
      try { await applydeskMove(db, env, applydeskSystem(), matchId, 'needs-person', { reason: 'unreadable', note: CLOUD_UNCONFIRMED + (proofSaved ? ' Screenshot: ' + proofKey : '') }); }
      catch (moveError) { console.error('ApplyJet cloud move failed:', moveError?.name || 'Error'); }
    }
    fail(409, CLOUD_UNCONFIRMED);
  }
  const saved = Boolean(shot?.screenshot) && proofSaved;
  await stmt(db, 'UPDATE applydesk_cloud_sessions SET proof_key = ?, state = ?, closed_at = ?, closed_reason = ?, updated_at = ? WHERE id = ?', saved ? proofKey : null, 'done', now(), 'submitted', now(), session.id).run();
  try {
    // Applied needs proof: the saved confirmation screenshot. No screenshot, no Applied: the team records it by hand. The customer reads
    // this note, so it names no team member and no storage path: those stay in the session row (approved_by, proof_key) and the activity log.
    if (!saved) throw new Error('no confirmation screenshot');
    await applydeskMove(db, env, user, matchId, 'applied', { screenSeen: true, note: 'Confirmation screenshot saved' });
  } catch (error) {
    // The portal has the application; the role still needs recording. Say so for the team.
    console.error('ApplyJet cloud record failed:', error?.name || 'Error', error?.message);
    await run(auditStaff(db, user, 'ApplyJet submitted in the cloud but could not record Applied', queue.candidate_id, now(), false, { role: matchId }));
  }
  return json({ session: cloudView(await cloudOne(db, session.id)) });
}

async function applydeskCloudClose(env, user, matchId) {
  const db = env.DB;
  const { row: queue } = await cloudPerson(env, user, matchId, { admin: true });
  const session = await cloudLive(db, matchId);
  if (!session) fail(409, 'There is no open session for this role.');
  if (session.state === 'submitting') fail(409, 'The submit is in progress.');
  const browser = applydeskBrowser(env);
  if (browser && session.provider_session_id) { try { await browser.close(session.provider_session_id); } catch (error) { console.error('ApplyJet cloud close failed:', error?.name || 'Error'); } }
  await cloudSet(db, session.id, session.state, 'closed', now(), { closedReason: 'closed by ' + user.email });
  await run(auditStaff(db, user, 'ApplyJet closed a cloud session', queue.candidate_id, now(), false, { role: matchId }));
  return json({ session: cloudView(await cloudOne(db, session.id)) });
}

async function applydeskCloudView(env, user, matchId) {
  const db = env.DB;
  await cloudPerson(env, user, matchId, { admin: true });
  const live = await cloudLive(db, matchId);
  if (!live) return json({ session: cloudView(await cloudLatest(db, matchId)), liveUrl: null });
  let liveUrl = null;
  const browser = applydeskBrowser(env);
  if (browser && live.provider_session_id && ['paused', 'review', 'manual', 'running'].includes(live.state)) {
    try { liveUrl = await browser.liveView(live.provider_session_id); } catch (error) { console.error('ApplyJet live view failed:', error?.name || 'Error'); }
  }
  // What the AI wrote into the form: whoever approves it reads that first.
  const said = ['paused', 'review'].includes(live.state) ? await formAiSaid(db, live) : [];
  return json({ session: cloudView(live), liveUrl, ...(said.length ? { said } : {}) });
}

// The 5-minute tick: sessions untouched for 15 minutes (2 hours while a person has them) are closed and wiped. Nothing is kept but a confirmation screenshot.
async function applydeskCloudSweep(env, at = now(), { limit = 2 } = {}) {
  const db = env.DB;
  const cutoff = new Date(Date.parse(at) - CLOUD_IDLE_MS).toISOString();
  const heldCutoff = new Date(Date.parse(at) - CLOUD_HELD_IDLE_MS).toISOString();
  const held = CLOUD_HELD_STATES.map((name) => "'" + name + "'").join(', ');
  const idle = await all(stmt(db, `SELECT * FROM applydesk_cloud_sessions WHERE state IN ${CLOUD_LIVE_STATES}
    AND last_activity_at <= CASE WHEN state IN (${held}) THEN ?2 ELSE ?1 END ORDER BY last_activity_at LIMIT ?3`, cutoff, heldCutoff, limit));
  const browser = applydeskBrowser(env);
  for (const session of idle) {
    const failedSubmit = session.state === 'submitting';
    if (!await cloudSet(db, session.id, session.state, failedSubmit ? 'failed' : 'closed', at, { closedReason: failedSubmit ? 'submit unfinished' : 'idle' })) continue;
    if (browser && session.provider_session_id) { try { await browser.close(session.provider_session_id); } catch (error) { console.error('ApplyJet cloud close failed:', error?.name || 'Error'); } }
    await run(trackActivity(db, 'system', applydeskSystem(), failedSubmit ? 'ApplyJet: a cloud submit did not finish' : 'ApplyJet closed an idle cloud session', session.match_id, at, { candidateId: session.candidate_id }));
  }
  // Near the day's browser minutes (audit item 87): every open session but a submit in progress is closed and wiped, and its role
  // waits in Needs a person, so one session can never use the whole day's minutes. `limit` a tick, like the idle close (tick budget).
  if (applydeskCloudMinutes(env) - await applydeskCloudMinutesUsed(db, at) >= CLOUD_STOP_MINUTES) return;
  const open = await all(stmt(db, `SELECT * FROM applydesk_cloud_sessions WHERE state IN ${CLOUD_LIVE_STATES} AND state <> 'submitting' ORDER BY created_at LIMIT ?`, limit));
  for (const session of open) {
    if (!await cloudSet(db, session.id, session.state, 'closed', at, { closedReason: 'minutes cap' })) continue;
    if (browser && session.provider_session_id) { try { await browser.close(session.provider_session_id); } catch (error) { console.error('ApplyJet cloud close failed:', error?.name || 'Error'); } }
    await run(trackActivity(db, 'system', applydeskSystem(), 'ApplyJet closed a cloud session: the day\'s browser minutes are used up', session.match_id, at, { candidateId: session.candidate_id }));
    const queue = await stmt(db, 'SELECT state FROM applydesk_queue WHERE match_id = ?', session.match_id).first();
    if (queue?.state === 'ready-to-apply') {
      try { await applydeskMove(db, env, applydeskSystem(), session.match_id, 'needs-person', { reason: 'unreadable', note: 'The cloud browser minutes for today ran out. Apply by hand.' }); }
      catch (error) { console.error('ApplyJet cloud move failed:', error?.name || 'Error'); }
    }
  }
}

async function applydeskCloudRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/apply-queue\/([^/]+)\/cloud(?:\/(start|continue|approve|close))?$/);
  if (!match) return null;
  const matchId = decodePath(match[1]);
  if (!match[2]) {
    if (request.method !== 'GET') fail(405, 'Use GET to see the cloud session.');
    return applydeskCloudView(env, user, matchId);
  }
  if (request.method !== 'POST') fail(405, 'Use POST for this cloud session action.');
  if (match[2] === 'start') return applydeskCloudStart(env, user, matchId);
  if (match[2] === 'continue') return applydeskCloudContinue(env, user, matchId);
  if (match[2] === 'approve') return applydeskCloudApprove(env, user, matchId);
  return applydeskCloudClose(env, user, matchId);
}
