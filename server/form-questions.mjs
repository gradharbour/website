// The questions an employer's form asks and no saved answer covers (docs/AUTO-APPLY.md, step 3; Akshay, 28 Dec 2026: "only asks us when
// needed something when insufficient info to fill"). The cloud browser writes them down (formQuestionsSave), the AI answers what the customer's facts
// prove (form-ai.mjs), somebody of the team answers the rest with a tap in Operations, on an iPad as well (dist/staff-questions.js), and the form goes on by itself. An answer that is not about one
// employer is used for the customer's later forms too, so the same thing is asked once. Table: form_questions (0068).
//   GET  /api/staff/apply-queue/questions                 what is open, by customer, for the roles this person may work on -> { customers, count }
//   POST /api/staff/apply-queue/questions                 { answers: [{ id, answer, keep }] }, all of one customer -> { saved, left, goOn: [{ matchId, how }] }
//   GET  /api/staff/candidates/:id/form-answers           the answers used again -> { answers: [{ id, question, kind, options, answer, by, at }] }
//   PUT  /api/staff/candidates/:id/form-answers           { id, answer } changes one, { id, keep: false } takes it out of use -> the same list
// goOn: the roles whose form can go on now. how: continue (the browser is still open on the form), start (it has closed: open it again) or
// null (cloud applying is off: the role is back in Ready to apply). The page asks for that one role at a time.
// Never here: a password, a code, a number of somebody's papers. No application needs such a number: its box stays empty (applydesk-forms.mjs).
const FORM_CONTROLS = { choice: 'select', choices: 'checkboxes', tick: 'checkbox', consent: 'checkbox', text: 'text', long: 'text', number: 'number', date: 'date' };
const FORM_ANSWERS_MOST = 60;
// Open for a person: while the AI has the questions of a form, nobody is asked (form-ai.mjs).
const FORM_QUESTION_OPEN = `f.answered_at IS NULL AND q.state IN ('needs-person', 'waiting-customer', 'ready-to-apply') AND NOT ${formAiOpen('f.match_id', 'f.candidate_id')}`;
const formOptions = (row) => { try { const list = JSON.parse(row.options_json || '[]'); return Array.isArray(list) ? list.filter((one) => typeof one === 'string') : []; } catch { return []; } };
// Whether the form of this row can take the answer. Consent can only be given: whoever does not want to give it looks at the form.
function formAnswerFits(row, answer) {
  const kind = FORM_CONTROLS[row.kind];
  if (!kind || (row.kind === 'consent' && !/^yes$/i.test(answer))) return false;
  return formPutPerson({ kind, options: formOptions(row) }, answer) !== null;
}

// What the browser met on this role's form, instead of what it met before. A question it does not ask any more goes, as long as nobody answered it.
async function formQuestionsSave(db, row, asks, at = now()) {
  const list = JSON.stringify(asks.map((ask) => ({ id: crypto.randomUUID(), key: ask.key, question: ask.question, kind: ask.kind, options: ask.options, keep: ask.keep ? 1 : 0, missed: ask.missed || null })));
  await batch(db, [
    stmt(db, "DELETE FROM form_questions WHERE match_id = ?1 AND answered_at IS NULL AND ask_key NOT IN (SELECT j.value ->> 'key' FROM json_each(?2) j)", row.match_id, list),
    ...(asks.length ? [stmt(db, `INSERT INTO form_questions (id, candidate_id, match_id, ask_key, question, kind, options_json, keep, missed, asked_at)
      SELECT j.value ->> 'id', ?2, ?1, j.value ->> 'key', j.value ->> 'question', j.value ->> 'kind', j.value -> 'options', j.value ->> 'keep', j.value ->> 'missed', ?4 FROM json_each(?3) j WHERE true
      ON CONFLICT(match_id, ask_key) DO UPDATE SET question = excluded.question, kind = excluded.kind, options_json = excluded.options_json, keep = excluded.keep, missed = excluded.missed,
        asked_at = excluded.asked_at, answer = NULL, answered_by = NULL, answered_at = NULL`, row.match_id, row.candidate_id, list, at)] : []),
  ]);
}

// A form asks what somebody answered on another form of this customer while this one was on its way: it has that answer too. Not a second time for the same form:
// if the answer did not help there, or its list does not know it, a person looks at it. -> how many of its questions have their answer now
async function formQuestionsKnown(db, row, asks, { own, kept }) {
  const known = asks.filter((ask) => ask.keep && !own.has(ask.key) && kept.has(ask.key) && ask.missed !== formSearch(kept.get(ask.key)) && formAnswerFits({ kind: ask.kind, options_json: JSON.stringify(ask.options) }, kept.get(ask.key))).map(({ key }) => key);
  if (known.length) await run(stmt(db, `UPDATE form_questions SET answer = k.answer, answered_by = k.answered_by, answered_at = k.answered_at FROM (SELECT ask_key, answer, answered_by, answered_at, MAX(answered_at) FROM form_questions
      WHERE candidate_id = ?2 AND match_id <> ?1 AND keep = 1 AND answered_at IS NOT NULL AND ask_key IN (SELECT value FROM json_each(?3)) GROUP BY ask_key) k
    WHERE form_questions.match_id = ?1 AND form_questions.ask_key = k.ask_key AND form_questions.answered_at IS NULL`, row.match_id, row.candidate_id, JSON.stringify(known)));
  return known;
}

// The whole form is filled in at a computer: what is still open here was typed into the page itself, so nobody is asked any more. The role waits for Submit alone.
const formQuestionsDone = (db, row, at) => batch(db, [
  stmt(db, 'DELETE FROM form_questions WHERE match_id = ? AND answered_at IS NULL', row.match_id),
  stmt(db, `UPDATE applydesk_queue SET state = 'ready-to-apply', reason = NULL, note = 'The form is filled in. Read it, then press Submit.', state_at = ?2, updated_at = ?2 WHERE match_id = ?1 AND state = 'needs-person' AND ${NOT_DELETING} AND ${APPLYDESK_JOB_OPEN}`, row.match_id, at),
  stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?2, updated_at = ?2 WHERE status <> 'done' AND id IN (SELECT task_id FROM applydesk_queue WHERE match_id = ?1 AND state = 'ready-to-apply')`, row.match_id, at),
]);

// What people answered, for the form of this role: { own, kept, company } as applydeskFormPlan reads it.
async function formQuestionsGiven(db, row) {
  const [rows, job] = await Promise.all([
    all(stmt(db, `SELECT ask_key AS key, answer, match_id = ?1 AS own, keep FROM form_questions WHERE candidate_id = ?2 AND answered_at IS NOT NULL AND (match_id = ?1 OR keep = 1) ORDER BY answered_at, rowid`, row.match_id, row.candidate_id)),
    stmt(db, 'SELECT company FROM matches WHERE id = ?', row.match_id).first()]);
  const only = (of) => new Map(rows.filter((one) => one[of]).map((one) => [one.key, one.answer]));
  return { own: only('own'), kept: only('keep'), company: job?.company || '' };
}

async function formQuestionsList(env, user) {
  const db = env.DB, scope = await applyScopeOf(env, user), cut = takeCutoff();
  const rows = await all(stmt(db, `SELECT f.id, f.ask_key AS key, f.question, f.kind, f.options_json, f.keep, f.missed, f.asked_at AS askedAt, f.candidate_id AS customerId, COALESCE(${CUSTOMER_NAME}, c.email) AS customer,
      f.match_id AS matchId, m.company, m.role, q.state, CASE WHEN q.taken_at > ?1 THEN q.taken_by END AS takenBy
    FROM form_questions f JOIN applydesk_queue q ON q.match_id = f.match_id JOIN matches m ON m.id = f.match_id JOIN candidates c ON c.id = f.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE ${FORM_QUESTION_OPEN} AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.decision <> 'declined' AND ${QUEUE_SHOWN}${queueWithin(scope, 2)}
    ORDER BY f.asked_at, f.rowid LIMIT 400`, cut, ...queueScope(scope)));
  const eligible = await applydeskEligibleFor(db, [...new Set(rows.map((row) => row.customerId))]);
  const customers = new Map();
  for (const row of rows) {
    // Somebody else works on this role, or nobody may work for this customer now.
    if ((row.takenBy && row.takenBy !== user.email && !user.isOwner) || !eligible.get(row.customerId)?.ok) continue;
    if (!customers.has(row.customerId)) customers.set(row.customerId, { id: row.customerId, name: row.customer, questions: [] });
    const { questions } = customers.get(row.customerId), role = { matchId: row.matchId, role: row.role, company: row.company };
    // The same thing on several forms is asked once; what is about one employer stands by itself.
    const same = row.keep && questions.find((one) => one.keep && one.key === row.key && one.kind === row.kind);
    if (same) { same.roles.push(role); same.missed ||= row.missed || undefined; continue; }
    questions.push({ id: row.id, key: row.key, question: row.question, kind: row.kind, options: formOptions(row), keep: Boolean(row.keep), missed: row.missed || undefined, askedAt: row.askedAt, roles: [role] });
  }
  const list = [...customers.values()];
  return { customers: list, count: list.reduce((sum, one) => sum + one.questions.length, 0) };
}

async function formQuestionsAnswer(request, env, user) {
  if (user.isAgent) fail(403, 'Only a named person can do this.');
  const db = env.DB, data = await readJson(request, 100000), given = data.answers;
  if (!Array.isArray(given) || !given.length || given.length > FORM_ANSWERS_MOST) fail(422, 'Send 1 to ' + FORM_ANSWERS_MOST + ' answers.');
  for (const one of given) if (typeof one?.id !== 'string' || typeof one.answer !== 'string' || !one.answer.trim() || one.answer.length > 4000 || (one.keep !== undefined && typeof one.keep !== 'boolean')) fail(422, 'Write an answer of up to 4,000 characters for each question.');
  const asked = new Map(given.map((one) => [one.id, one]));
  const scope = await applyScopeOf(env, user), at = now(), cut = takeCutoff();
  const rows = await all(stmt(db, `SELECT f.*, q.taken_by AS takenBy, q.taken_at AS takenAt FROM form_questions f JOIN applydesk_queue q ON q.match_id = f.match_id
    WHERE f.id IN (SELECT value FROM json_each(?1)) AND ${FORM_QUESTION_OPEN} AND ${QUEUE_SHOWN}${queueWithin(scope, 2)}`, JSON.stringify([...asked.keys()]), ...queueScope(scope)));
  if (!rows.length) fail(409, 'These questions are not open any more. Reload the page.');
  const customer = rows[0].candidate_id;
  if (rows.some((row) => row.candidate_id !== customer)) fail(422, 'Answer the questions of one customer at a time.');
  await applydeskRequireEligible(db, user, customer);
  const held = rows.find((row) => row.takenBy && row.takenAt > cut && row.takenBy !== user.email);
  if (held && !user.isOwner) fail(409, held.takenBy + ' is working on this role.');
  const answers = new Map(); // the row's id -> { id, answer, keep }
  for (const row of rows) {
    const { answer, keep } = asked.get(row.id), text = answer.replaceAll('\r\n', '\n').trim();
    if (!formAnswerFits(row, text)) fail(422, (row.kind === 'date' ? 'Choose a day from today on: ' : row.kind === 'number' ? 'Write a number: ' : 'Choose one of the answers of the form: ') + row.question);
    answers.set(row.id, { id: row.id, answer: text, keep: row.keep && keep !== false ? 1 : 0, key: row.ask_key });
  }
  const { saved, matches, back } = await formAnswersPut(db, user, customer, rows, answers, at, cut);
  // Which forms can go on: every answer is there.
  const [forms, settings] = await Promise.all([
    all(stmt(db, `SELECT q.match_id AS matchId, q.taken_by AS takenBy, (SELECT COUNT(*) FROM form_questions f WHERE f.match_id = q.match_id AND f.answered_at IS NULL) AS left,
        EXISTS (SELECT 1 FROM applydesk_cloud_sessions s WHERE s.match_id = q.match_id AND s.state = 'paused') AS paused
      FROM applydesk_queue q WHERE q.match_id IN (SELECT value FROM json_each(?1)) ORDER BY q.state_at, q.match_id`, JSON.stringify(matches))), applydeskSettings(db)]);
  // Somebody who only applies can not drive the cloud browser (staff.mjs): for them the role is simply ready to apply.
  const mine = (form) => !scope && (user.isOwner || form.takenBy === user.email);
  const goOn = forms.filter((form) => !form.left && (form.paused || back.has(form.matchId))).map((form) => ({ matchId: form.matchId, how: !settings.cloudLive || !mine(form) ? null : form.paused ? 'continue' : 'start' }));
  return json({ saved, left: forms.reduce((sum, form) => sum + form.left, 0), goOn });
}

// Saves what somebody answered: rows are the questions, answers has { id, answer, keep, key } for each of them.
async function formAnswersPut(db, user, customer, rows, answers, at, cut) {
  // The same question on this customer's other forms has its answer too, where that form offers it.
  const again = new Map([...answers.values()].filter((one) => one.keep).map((one) => [one.key, one.answer]));
  if (again.size) {
    const others = await all(stmt(db, 'SELECT * FROM form_questions WHERE candidate_id = ?1 AND answered_at IS NULL AND keep = 1 AND ask_key IN (SELECT value FROM json_each(?2))', customer, JSON.stringify([...again.keys()])));
    for (const row of others) if (!answers.has(row.id) && formAnswerFits(row, again.get(row.ask_key))) answers.set(row.id, { id: row.id, answer: again.get(row.ask_key), keep: 1 });
  }
  const list = JSON.stringify([...answers.values()].map(({ id, answer, keep }) => ({ id, answer, keep }))), changed = "(SELECT f.match_id FROM form_questions f JOIN json_each(?1) j ON f.id = j.value ->> 'id')";
  const [saved, , ready] = await batch(db, [
    stmt(db, `UPDATE form_questions SET answer = j.value ->> 'answer', keep = j.value ->> 'keep', answered_by = ?2, answered_at = ?3 FROM json_each(?1) j
      WHERE form_questions.id = j.value ->> 'id' AND form_questions.answered_at IS NULL RETURNING form_questions.match_id AS matchId`, list, user.email, at),
    // The questions and their number, never what was answered.
    auditStaff(db, user, 'ApplyJet: answered the questions of a form', customer, at, true, { questions: rows.map((row) => row.question).slice(0, 20), roles: [...new Set(rows.map((row) => row.match_id))] }),
    // Nothing left to ask here: the role is ready to be applied for again. Whoever answered has it, unless somebody holds it.
    stmt(db, `UPDATE applydesk_queue SET state = 'ready-to-apply', reason = NULL, note = 'The questions of the form are answered.', state_at = ?2, updated_at = ?2,
        taken_at = CASE WHEN taken_by IS NOT NULL AND taken_at > ?4 THEN taken_at ELSE ?2 END, taken_by = CASE WHEN taken_by IS NOT NULL AND taken_at > ?4 THEN taken_by ELSE ?3 END
      WHERE match_id IN ${changed} AND state IN ('needs-person', 'waiting-customer') AND reason = 'unreadable' AND ${NOT_DELETING} AND ${APPLYDESK_JOB_OPEN}
        AND NOT EXISTS (SELECT 1 FROM form_questions o WHERE o.match_id = applydesk_queue.match_id AND o.answered_at IS NULL) RETURNING match_id AS matchId`, list, at, user.email, cut),
    stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?2, updated_at = ?2 WHERE status <> 'done' AND id IN (SELECT task_id FROM applydesk_queue WHERE state = 'ready-to-apply' AND state_at = ?2 AND match_id IN ${changed})`, list, at),
  ]);
  return { saved: answers.size, matches: [...new Set((saved.results || []).map((row) => row.matchId))], back: new Set((ready.results || []).map((row) => row.matchId)) };
}
// What somebody answered in the ApplyJet window (window-link.mjs), as if they had said it in Operations. Often the question never came this far: they sat there and answered at once.
async function formAnswersSaid(db, user, row, said, at) {
  const good = said.filter((one) => !FORM_PRIVATE.test(one.question) && formAnswerFits({ kind: one.kind, options_json: JSON.stringify(one.options) }, one.answer));
  if (!good.length) return;
  await run(stmt(db, `INSERT INTO form_questions (id, candidate_id, match_id, ask_key, question, kind, options_json, keep, asked_at)
    SELECT j.value ->> 'id', ?2, ?1, j.value ->> 'key', j.value ->> 'question', j.value ->> 'kind', j.value -> 'options', j.value ->> 'keep', ?4 FROM json_each(?3) j WHERE true
    ON CONFLICT(match_id, ask_key) DO UPDATE SET answer = NULL, answered_by = NULL, answered_at = NULL`, row.match_id, row.candidate_id, JSON.stringify(good.map((one) => ({ ...one, id: crypto.randomUUID(), keep: one.keep ? 1 : 0 }))), at));
  const by = new Map(good.map((one) => [one.key, one]));
  const rows = (await all(stmt(db, 'SELECT * FROM form_questions WHERE match_id = ? AND answered_at IS NULL', row.match_id))).filter((one) => by.has(one.ask_key));
  await formAnswersPut(db, user, row.candidate_id, rows, new Map(rows.map((one) => [one.id, { id: one.id, answer: by.get(one.ask_key).answer, keep: one.keep && by.get(one.ask_key).keep ? 1 : 0, key: one.ask_key }])), at, takeCutoff());
}

// ---------- The answers used again, in the customer's window ----------
async function formAnswersView(db, candidateId) {
  const rows = await all(stmt(db, `SELECT id, ask_key, question, kind, options_json, answer, answered_by AS by, answered_at AS at FROM form_questions f WHERE candidate_id = ?1 AND keep = 1 AND answered_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM form_questions n WHERE n.candidate_id = f.candidate_id AND n.ask_key = f.ask_key AND n.keep = 1 AND (n.answered_at > f.answered_at OR (n.answered_at = f.answered_at AND n.rowid > f.rowid))) ORDER BY question`, candidateId));
  return { answers: rows.map((row) => ({ id: row.id, question: row.question, kind: row.kind, options: formOptions(row), answer: row.answer, by: row.by, at: row.at })) };
}
async function formAnswersSave(request, env, user, candidateId) {
  const db = env.DB, data = await readJson(request, 20000), row = typeof data.id === 'string' && await stmt(db, 'SELECT * FROM form_questions WHERE id = ? AND candidate_id = ? AND keep = 1 AND answered_at IS NOT NULL', data.id, candidateId).first();
  if (!row) fail(404, 'This answer is not in use any more. Reload the page.');
  await applydeskRequireEligible(db, user, candidateId);
  const at = now();
  if (data.keep === false) {
    // Every row with this key, or the one before it would count again.
    await batch(db, [stmt(db, 'UPDATE form_questions SET keep = 0 WHERE candidate_id = ? AND ask_key = ? AND answered_at IS NOT NULL', candidateId, row.ask_key),
      auditStaff(db, user, 'ApplyJet: an answer is not used again', candidateId, at, true, { question: row.question })]);
  } else {
    const answer = typeof data.answer === 'string' ? data.answer.replaceAll('\r\n', '\n').trim() : '';
    if (!answer || answer.length > 4000 || !formAnswerFits(row, answer)) fail(422, 'Choose one of the answers, or write one.');
    await batch(db, [stmt(db, 'UPDATE form_questions SET answer = ?, answered_by = ?, answered_at = ? WHERE id = ?', answer, user.email, at, row.id),
      auditStaff(db, user, 'ApplyJet: changed an answer that is used again', candidateId, at, true, { question: row.question })]);
  }
  return json(await formAnswersView(db, candidateId));
}

async function formQuestionsRoute(request, env, url, user) {
  if (url.pathname === '/api/staff/apply-queue/questions') {
    if (request.method === 'GET') return json(await formQuestionsList(env, user));
    if (request.method === 'POST') return formQuestionsAnswer(request, env, user);
    fail(405, 'Use GET to read the questions and POST to answer them.');
  }
  const customer = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/form-answers$/);
  if (!customer) return null;
  const id = decodePath(customer[1]);
  if (!await stmt(env.DB, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
  if (request.method === 'GET') return json(await formAnswersView(env.DB, id));
  if (request.method === 'PUT') return formAnswersSave(request, env, user, id);
  fail(405, 'Use GET or PUT for the answers used again.');
}
