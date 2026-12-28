// What a form asks and no saved answer says is answered by the AI of a team computer first, from the customer's confirmed facts, and a person is
// asked only for what is left (docs/AUTO-APPLY.md, step 3; Akshay, 28 Dec 2026: "make sure most of decisions are made by ai not to bother
// teamates a lot"). It goes like this:
//   1. The cloud browser writes the open questions down and waits on the page (applydeskCloudDrive). Is there something for the AI and a computer that
//      is on, an order of the kind "answers" is made (formAiAsk). Nobody is told yet.
//   2. The computer takes it with its next beat, before its other work (engineBeat), and reads the questions with the facts (formAiPage).
//   3. It sends only answers that it can prove (applyjet/gradharbour/form_answers.py). They are saved like a person's, answered_by "AI" (formAiSaved).
//   4. It says "go on" (POST /api/agent/orders/:id/go-on, formAiGoOn): with every answer there the browser fills the rest of the form, else a person is
//      asked for what is left. When the computer never comes back, the 5-minute check does that (formAiLate).
// The AI never gives consent and never says anything about permission to work, health, pay, dates, addresses or what somebody is willing to do: that is a
// person's to say (formForAi). It never presses Submit: the form stops at its last page, where a person reads what the AI wrote (formAiSaid).
const FORM_AI = 'AI'; // answered_by
// Short, because the open page counts as browser time (CLOUD_DAY_MINUTES). A computer calls every 1 to 2 minutes.
const FORM_AI_MINUTES = 6; // how long a computer has to take the order
const FORM_AI_HELD_MINUTES = 15; // a computer that took it and does not end it
const FORM_AI_AFTER_MINUTES = 3; // an order that ended without its "go on"
const FORM_AI_OPTIONS = 60;
// The rules of applydesk-forms.mjs whose answer may stand in the confirmed facts. What the others ask is known from the customer, or from nobody.
const FORM_AI_RULES = ['education-held', 'education-level', 'school', 'study-subject', 'study-year', 'language', 'driving-licence'];
const FORM_AI_NEVER = new RegExp([
  String.raw`\bvisas?\b|\bpermit\b|\bstamp\b|sponsor|immigra|nationalit|citizen|passport`, // permission
  String.raw`convict|criminal|offen[cs]e|vetting|background check|disciplin|dismiss|conflict of interest|non.?compete`,
  String.raw`(?:your|state of|physical|mental) health|health condition|medical condition|illness|pregnan|reasonable adjustment|accommodations?\b`,
  String.raw`salary|\bpay\b|compensation|remuneration|\bbonus\b|(?:day|daily|hourly) rate|wage`,
  String.raw`\baddress\b|post(?:al)? ?code|\bzip\b|eircode|\bcounty\b|mobile number|(?:phone|\be-?mail)(?!s? (?:marketing|campaigns?|newsletters?|automation|outreach|support|sales|etiquette)\b)`, // "email marketing" is a skill
  String.raw`relative|related to (?:any|some|an? (?:employee|current|member|director))|know any(?:one|body)|family member|friend|referr|referee|references?\b|emergency contact|next of kin|marital|children|your age\b|how old`,
  String.raw`relocat|notice period|start date|when (?:can|could|would) you|availab|commut|willing|prepared to|happy to|open to|working hours|how many hours|which days|\bweekends?\b|\bevenings?\b|night shifts?|shift (?:work|pattern)`,
  String.raw`(?:able|like|want) to (?:work|travel|commute|attend|start|lift|provide)\b(?! (?:here|for|at|with))`,
  String.raw`\breceive\b|subscri|(?:may|can|could|should) we\b|(?:contact|call|reach|send|text) you\b|(?:want|like) (?:our |any )?(?:e-?mail|newsletters?|updates)|keep (?:me|you) (?:informed|updated|posted)`, // what somebody wants to get
  String.raw`signature|initials|passcode|password|verification code`].join('|'), 'i');

// May the AI try this question? ask: { key, question, kind, options }, as formAsk makes it (applydesk-forms.mjs).
function formForAi({ key, question, kind, options = [] }) {
  if (!['choice', 'choices', 'tick', 'text', 'long', 'number'].includes(kind) || options.length > FORM_AI_OPTIONS) return false;
  if (!key.startsWith('w:') && !FORM_AI_RULES.includes(key.split(':')[0])) return false;
  if ([FORM_AI_NEVER, FORM_RIGHT, FORM_DIVERSITY, FORM_PRIVATE, FORM_CONSENT].some((never) => never.test(question))) return false;
  return kind !== 'tick' || /\bi (?:have|hold|can|speak)\b|\bi am (?:a |an )/i.test(question); // any other box states something for the person themself
}

// Whether the AI has the questions of a role, in SQL. match, customer: SQL for the two. While it does, nobody of the team is asked. An order
// whose time is over does not count, also when no computer is there to end it. A function, because modules
// before this one use it while they load.
function formAiOpen(match, customer) {
  return `EXISTS (SELECT 1 FROM engine_orders ai WHERE ai.candidate_id = ${customer} AND ai.kind = 'answers' AND ai.match_id = ${match} AND ai.state IN ('waiting', 'taken')
    AND COALESCE(ai.lease_until, ai.expires_at) > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;
}

// Asks a computer for the answers. true: it is asked (or was already), so the page waits for it. false: a person is asked at once, because there is nothing
// the AI may say, no computer with today's program is on, the facts are not confirmed, or the AI had these questions before.
async function formAiAsk(db, session, asks, at = now()) {
  if (!AGENT_APP || !asks.some(formForAi)) return false;
  const [free, people, rows] = (await batch(db, [
    stmt(db, `SELECT 1 AS yes FROM agent_keys k WHERE k.holder IS NOT NULL AND k.revoked_at IS NULL AND k.works <> 'paused' AND k.app_version = ?1 AND k.last_seen_at > ?2 AND ${computerFree('?3')}
      AND EXISTS (SELECT 1 FROM customer_facts f WHERE f.candidate_id = ?4 AND f.confirmed_text IS NOT NULL) LIMIT 1`, AGENT_APP.version, computerSince(at), at, session.candidate_id),
    stmt(db, enginePeopleSql('?2'), todayInDublin(), session.candidate_id),
    stmt(db, `SELECT f.id, f.ask_key AS key, f.question, f.kind, f.options_json, ${formAiOpen('?1', '?2')} AS asked FROM form_questions f WHERE f.match_id = ?1 AND f.answered_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM engine_orders o JOIN engine_order_papers p ON p.order_id = o.id, json_each(p.ask_json, '$.ids') j
        WHERE o.candidate_id = ?2 AND o.kind = 'answers' AND o.match_id = ?1 AND o.state IN ('done', 'failed') AND j.value = f.id)`, session.match_id, session.candidate_id),
  ])).map((result) => result.results || []);
  if (rows[0]?.asked) return true;
  const ids = rows.filter((row) => formForAi({ ...row, options: formOptions(row) })).map((row) => row.id).slice(0, FORM_ANSWERS_MOST);
  if (!free.length || !ids.length || !people.length || engineStop(enginePersonOf(people[0]))) return false;
  const [made] = await batch(db, [
    stmt(db, `INSERT INTO engine_orders (candidate_id, kind, match_id, asked_by, asked_at, expires_at) VALUES (?1, 'answers', ?2, ?3, ?4, ?5)
      ON CONFLICT(candidate_id, kind, match_id) WHERE state IN ('waiting', 'taken') DO NOTHING RETURNING id`, session.candidate_id, session.match_id, session.started_by, at, engineLater(at, FORM_AI_MINUTES)),
    stmt(db, `INSERT INTO engine_order_papers (order_id, candidate_id, ask_json) SELECT id, candidate_id, ?3 FROM engine_orders WHERE candidate_id = ?1 AND kind = 'answers' AND match_id = ?2 AND state = 'waiting'
      ON CONFLICT(order_id) DO NOTHING`, session.candidate_id, session.match_id, JSON.stringify({ ids })),
  ]);
  return Boolean(made.results?.length);
}

// What the computer reads: the questions that are still open, and what the answers may come from. Put together when it asks, so nothing of it is kept twice.
async function formAiPage(db, order, ids) {
  const [[role], questions, before] = (await batch(db, [
    stmt(db, `SELECT m.role, m.company, substr(a.body, 1, 20000) AS advert, f.confirmed_text AS facts FROM matches m LEFT JOIN role_adverts a ON a.match_id = m.id LEFT JOIN customer_facts f ON f.candidate_id = m.candidate_id
      WHERE m.id = ?1 AND m.candidate_id = ?2`, order.matchId, order.candidateId),
    stmt(db, 'SELECT id, question, kind, options_json FROM form_questions WHERE match_id = ?1 AND answered_at IS NULL AND id IN (SELECT value FROM json_each(?2)) ORDER BY asked_at, rowid', order.matchId, JSON.stringify(ids)),
    // What people of the team said for this customer's forms, the newest answer to each question. Not what the AI said itself.
    stmt(db, `SELECT question, answer, kind FROM form_questions f WHERE candidate_id = ?1 AND keep = 1 AND answered_at IS NOT NULL AND answered_by <> '${FORM_AI}' AND length(answer) <= 400 ORDER BY answered_at DESC LIMIT 40`, order.candidateId),
  ])).map((result) => result.results || []);
  const { education, school, subject, year, languages } = applydeskFormBank((await detailsChecklist(db, order.candidateId)).answers);
  const saved = [['Highest education', education], ['School or university', school], ['Field of study', subject], ['Year of the degree', year],
    ['Languages', languages.map((one) => (one?.language ? one.language + (one.level ? ' (' + one.level + ')' : '') : '')).filter(Boolean).join(', ')]].filter(([, answer]) => answer);
  const told = before.filter(({ question, kind }) => formForAi({ key: 'w:', question, kind: kind === 'date' ? 'date' : 'text' }));
  return { role: role?.role || '', company: role?.company || '', advert: role?.advert || '', facts: role?.facts || '',
    known: [...saved.map(([question, answer]) => ({ question, answer: String(answer) })), ...told.map(({ question, answer }) => ({ question, answer }))],
    questions: questions.map((row) => ({ id: row.id, question: row.question, kind: row.kind, options: formOptions(row) })) };
}

// The answers as they came: only to questions of this order. The words themselves stand in form_questions, the proof stays with the order.
function formAiAnswers(answer, ask) {
  const ids = new Set(ask?.ids || []), list = Array.isArray(answer.answers) ? answer.answers.filter(engineObject) : null;
  if (!list || list.length > FORM_ANSWERS_MOST || new Set(list.map((one) => one.id)).size !== list.length) fail(422, 'Send answers as a list of { id, answer, proof }, each question once.');
  for (const one of list) if (!ids.has(one.id) || typeof one.answer !== 'string' || !one.answer.trim() || one.answer.length > 4000) fail(422, 'Each answer needs the id of a question of this order and a text of up to 4,000 characters.');
  return { answers: list.map((one) => ({ id: one.id, proof: engineLine(one.proof, 160) })) };
}
// The statements that save them, for the batch that ends the order: each one looks whether the order is this key's and ended just now. An answer that the
// form does not take is left out, and the question stays open.
async function formAiSaved(db, order, answer, agent, at) {
  const said = new Map((answer?.answers || []).map((one) => [one.id, one.answer.replaceAll('\r\n', '\n').trim()]));
  if (!said.size) return [];
  const rows = await all(stmt(db, 'SELECT id, kind, options_json, question, ask_key AS key FROM form_questions WHERE match_id = ?1 AND answered_at IS NULL AND id IN (SELECT value FROM json_each(?2))', order.matchId, JSON.stringify([...said.keys()])));
  const list = JSON.stringify(rows.filter((row) => formForAi({ ...row, options: formOptions(row) }) && formAnswerFits(row, said.get(row.id))).map(({ id }) => ({ id, answer: said.get(id) })));
  const ended = 'EXISTS (SELECT 1 FROM engine_orders o WHERE o.id = ?2 AND o.taken_by = ?3 AND o.state = \'done\' AND o.done_at = ?4)';
  return [
    stmt(db, `UPDATE form_questions SET answer = j.value ->> 'answer', answered_by = '${FORM_AI}', answered_at = ?4 FROM json_each(?1) j WHERE form_questions.id = j.value ->> 'id' AND form_questions.answered_at IS NULL AND ${ended}`, list, order.id, agent.name, at),
    // The browser had closed in the meantime and the role waited for a person: with every answer there it is ready again.
    stmt(db, `UPDATE applydesk_queue SET state = 'ready-to-apply', reason = NULL, note = 'The questions of the form are answered.', state_at = ?4, updated_at = ?4 WHERE match_id = ?1 AND state = 'needs-person' AND reason = 'unreadable'
      AND ${NOT_DELETING} AND ${APPLYDESK_JOB_OPEN} AND EXISTS (SELECT 1 FROM form_questions f WHERE f.match_id = ?1 AND f.answered_at = ?4) AND NOT EXISTS (SELECT 1 FROM form_questions f WHERE f.match_id = ?1 AND f.answered_at IS NULL) AND ${ended}`,
    order.matchId, order.id, agent.name, at),
  ];
}

// What a person is told about the questions that are left: { words, note } for the alert, the queue and the task.
function formLeftWords(questions) {
  return { words: questions.length + (questions.length === 1 ? ' question to answer' : ' questions to answer'),
    note: ('Answer in Operations, on the Apply queue page (no saved answer, so nothing was guessed): ' + questions.map((question) => question.trim().slice(0, 120)).join('; ')).slice(0, 500) };
}
// The AI is done, or never came: a person is asked for what is left. An order that is still open ends, so that its questions are shown.
async function formAiHand(env, db, session, at = now()) {
  const [, left] = await batch(db, [
    stmt(db, "UPDATE engine_orders SET state = 'cancelled', message = 'A person was asked instead.', done_at = ?3, lease_until = NULL WHERE candidate_id = ?1 AND kind = 'answers' AND match_id = ?2 AND state IN ('waiting', 'taken')", session.candidate_id, session.match_id, at),
    stmt(db, 'SELECT question FROM form_questions WHERE match_id = ? AND answered_at IS NULL ORDER BY asked_at, rowid', session.match_id)]);
  const questions = (left.results || []).map((row) => row.question);
  const { words, note } = questions.length ? formLeftWords(questions) : { words: 'the form waits to go on', note: 'The questions of the form are answered. Tap Done, continue, and the form goes on.' };
  await applydeskCloudPause(env, db, session, 'paused', 'unreadable', at, note, words);
}

// POST /api/agent/orders/:id/go-on, right after the answer, from the key that gave it: the form goes on by itself, or a person is asked. A call of its
// own, because filling a form takes as many steps as one call may have.
async function formAiGoOn(request, env, agent, id) {
  const db = env.DB, data = await readJson(request, 1024);
  const person = await agentPerson(db, data.candidateId, data.email), order = await engineHeldOrder(db, agent, id);
  if (order?.candidateId !== person.candidateId || order.kind !== 'answers' || !['done', 'failed'].includes(order.state)) fail(404, ENGINE_NOT_HELD);
  const session = await cloudLive(db, order.matchId);
  const [queue, settings, eligible] = await Promise.all([
    stmt(db, 'SELECT state, (SELECT COUNT(*) FROM form_questions f WHERE f.match_id = q.match_id AND f.answered_at IS NULL) AS left FROM applydesk_queue q WHERE q.match_id = ?', order.matchId).first(),
    applydeskSettings(db), applydeskEligible(db, person.candidateId)]);
  // Closed in the meantime, or a person has it already: nothing to do.
  if (session?.state !== 'paused' || session.pause_reason !== 'unreadable' || queue?.state !== 'ready-to-apply') return json({ state: 'none' });
  const browser = applydeskBrowser(env);
  if (queue.left || !browser || !settings.cloudLive || !eligible.ok) { await formAiHand(env, db, session); return json({ state: 'asked' }); }
  if (!await cloudSet(db, session.id, 'paused', 'running', now())) return json({ state: 'none' });
  await run(trackActivity(db, 'system', applydeskSystem(), 'ApplyJet continued a cloud session', order.matchId, now(), { candidateId: person.candidateId }));
  await applydeskCloudOn(env, db, browser, session.id);
  return json({ state: (await cloudOne(db, session.id)).state });
}

// The 5-minute check: a page that waits for a computer which did not take the order in time, went away with it, or never said "go on". One at a time.
// The queue has not changed since the page began to wait: nobody of the team has it in hand.
async function formAiLate(env, at = now()) {
  const same = "o.candidate_id = s.candidate_id AND o.kind = 'answers' AND o.match_id = s.match_id AND o.asked_at >= s.created_at";
  const session = await stmt(env.DB, `SELECT s.* FROM applydesk_cloud_sessions s JOIN applydesk_queue q ON q.match_id = s.match_id
    WHERE s.state = 'paused' AND s.pause_reason = 'unreadable' AND q.state = 'ready-to-apply' AND q.state_at <= s.last_activity_at AND EXISTS (SELECT 1 FROM engine_orders o WHERE ${same})
      AND NOT EXISTS (SELECT 1 FROM engine_orders o WHERE ${same} AND ((o.state = 'waiting' AND o.expires_at > ?1) OR (o.state = 'taken' AND o.lease_until > ?1 AND o.asked_at > ?2) OR (o.state IN ('done', 'failed') AND o.done_at > ?3)))
    ORDER BY s.last_activity_at LIMIT 1`, at, engineLater(at, -FORM_AI_HELD_MINUTES), engineLater(at, -FORM_AI_AFTER_MINUTES)).first();
  if (session) await formAiHand(env, env.DB, session, at);
}

// What the AI wrote into this form, for the person who reads the page before it is sent: [{ question, answer, proof }].
const formAiSaid = (db, session) => all(stmt(db, `SELECT f.question, f.answer, (SELECT j.value ->> 'proof' FROM engine_orders o JOIN engine_order_papers p ON p.order_id = o.id, json_each(p.answer_json, '$.answers') j
    WHERE o.candidate_id = f.candidate_id AND o.kind = 'answers' AND o.match_id = f.match_id AND j.value ->> 'id' = f.id ORDER BY o.id DESC LIMIT 1) AS proof
  FROM form_questions f WHERE f.match_id = ? AND f.answered_by = '${FORM_AI}' AND f.answered_at IS NOT NULL ORDER BY f.asked_at, f.rowid`, session.match_id));
