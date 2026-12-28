// Orders that say more than a note, and answers that are more than a sentence (table engine_order_papers, docs/AGENT-LINK.md "Orders with papers").
//   GET  /api/agent/orders/:id?candidateId=   and the header X-Candidate-Email -> { order, ask }: what the order says (agentOrderAsk)
//   POST /api/agent/orders/:id/answer         { candidateId, email, kind, state, message?, answer? }: the end of the order (agentOrderAnswer)
//   POST /api/agent/orders/:id/go-on          { candidateId, email }: after the answers to a form, the form goes on (formAiGoOn, form-ai.mjs)
//   GET  /api/staff/engine/scores             the links that were scored last (engineScores)
// Only the key that holds an order reads or answers it, for its own customer and its own kind: the answer of another order is refused. An answer
// comes once. The same again says "duplicate", and one that comes after the team took the order back changes nothing.

// The link of an advert to score: https, on a public name. The tool looks at the address again before it goes there, and at every address on the way.
const ENGINE_LINK_NO = 'Paste the link to the advert as it stands in the browser, on a public page that begins with https://.';
function engineScoreLink(env, value) {
  const link = agentCleanUrl(httpsUrl(value, 'Link to the advert', true));
  if (!automationWebhookUrl(env, new URL(link).origin + '/')) fail(422, ENGINE_LINK_NO);
  return link;
}
const engineLinkMark = async (link) => 'link-' + (await serviceHex(new TextEncoder().encode(agentUrlKey(link)))).slice(0, 24);

// ---------- What an answer of each kind may hold ----------
const engineWords = (list, count, max) => [...new Set((Array.isArray(list) ? list : []).map((text) => engineLine(text, max)).filter(Boolean))].slice(0, count);
const enginePairs = (list, count, ...fields) => (Array.isArray(list) ? list : []).filter(engineObject).slice(0, count)
  .map((item) => Object.fromEntries(fields.map(([name, max]) => [name, engineLine(item[name], max)]))).filter((item) => item[fields[0][0]]);
const ENGINE_ANSWERS = {
  // The score of the customer's own CV against the advert: what fits, what their facts prove and the CV leaves out, and what is missing.
  score(answer, ask) {
    if (!Number.isInteger(answer.score) || answer.score < 0 || answer.score > 100) fail(422, 'Send the score as a whole number from 0 to 100.');
    if (answer.link !== ask?.link) fail(409, 'This answer is about another link.');
    return { score: answer.score, title: engineLine(answer.title, 160), company: engineLine(answer.company, 160), location: engineLine(answer.location, 160),
      titleFits: answer.titleFits === true, fits: engineWords(answer.fits, 40, 60), facts: engineWords(answer.facts, 20, 60), missing: engineWords(answer.missing, 20, 60) };
  },
  // What a changed CV did not pass: the lines that do not stand in the facts, and the other checks. Empty when it is there.
  edit: (answer) => ({ lines: enginePairs(answer.lines, 12, ['line', 400], ['why', 200]), checks: enginePairs(answer.checks, 8, ['name', 24], ['note', 200]) }),
  // The page to prepare an interview (interview-pages.mjs).
  prepare(answer) { const page = interviewPageOf(answer); interviewReady(page); return page; },
  // What a form asked: which questions have an answer, and from where (form-ai.mjs).
  answers: formAiAnswers,
};

async function engineHeldOrder(db, agent, id) {
  const row = /^\d{1,15}$/.test(id) ? await stmt(db, `SELECT o.id, o.kind, o.candidate_id AS candidateId, o.match_id AS matchId, o.note, o.state, o.taken_by AS takenBy, p.ask_json AS ask, p.answer_json AS answer,
      (SELECT v.id FROM application_cv_versions v WHERE v.match_id = o.match_id AND v.order_id = o.id ORDER BY v.created_at DESC LIMIT 1) AS made
    FROM engine_orders o LEFT JOIN engine_order_papers p ON p.order_id = o.id WHERE o.id = ?`, Number(id)).first() : null;
  return row?.takenBy === agent.name ? row : null;
}
const ENGINE_NOT_HELD = 'This order is not one this key holds for this customer.';

async function agentOrderAsk(request, env, url, agent, id) {
  const person = await agentPerson(env.DB, url.searchParams.get('candidateId'), request.headers.get('X-Candidate-Email'));
  const order = await engineHeldOrder(env.DB, agent, id);
  if (order?.candidateId !== person.candidateId || order.state !== 'taken') fail(404, ENGINE_NOT_HELD);
  agentAllowed(person, 'match', AGENT_ANY_SERVICE);
  if (order.kind === 'answers') return json({ order: { id: order.id, kind: order.kind, matchId: order.matchId, note: '' }, ask: await formAiPage(env.DB, order, jsonOr(order.ask, {}).ids || []) });
  return json({ order: { id: order.id, kind: order.kind, matchId: order.matchId, note: order.note || '', ...(order.kind === 'edit' ? { made: Boolean(order.made) } : {}) }, ask: jsonOr(order.ask, null) });
}

async function agentOrderAnswer(request, env, agent, id) {
  const db = env.DB, data = await readJson(request, 65536);
  const person = await agentPerson(db, data.candidateId, data.email);
  const order = await engineHeldOrder(db, agent, id);
  if (order?.candidateId !== person.candidateId || order.kind !== data.kind || !Object.hasOwn(ENGINE_ANSWERS, order.kind)) fail(404, ENGINE_NOT_HELD);
  if (!['done', 'failed'].includes(data.state)) fail(422, 'Send state as done or failed.');
  const message = engineLine(data.message, 300) || null, ask = jsonOr(order.ask, null);
  if (data.state === 'failed' && !message) fail(422, 'Say in message why it could not be done.');
  if (data.answer !== undefined && data.answer !== null && !engineObject(data.answer)) fail(422, 'Send answer as an object.');
  const answer = data.state === 'done' || data.answer && order.kind !== 'prepare' ? JSON.stringify(ENGINE_ANSWERS[order.kind](data.answer || {}, ask)) : null;
  if (order.state === data.state && order.answer === answer) return json({ state: 'duplicate', id: order.id });
  if (order.state !== 'taken') fail(409, 'This order has already ended.');
  if (order.kind === 'edit' && data.state === 'done' && !order.made) fail(409, 'Send the new version of the CV first.');
  agentAllowed(person, 'match', AGENT_ANY_SERVICE);
  const late = order.kind === 'prepare' && data.state === 'done' ? await interviewPageLate(db, order, ask?.version) : null;
  const state = late ? 'failed' : data.state;
  const label = { score: ['Link scored for a customer', 'Link could not be scored'], edit: ['Changed CV checked', 'Changed CV not kept'], prepare: ['Interview page written', 'Interview page not written'], answers: ['ApplyJet: the questions of a form were looked at', 'ApplyJet: the questions of a form were not answered'] }[order.kind][state === 'done' ? 0 : 1];
  const at = now(), form = order.kind === 'answers' && state === 'done' ? await formAiSaved(db, order, data.answer, agent, at) : [];
  const [ended] = await batch(db, [stmt(db, `UPDATE engine_orders SET state = ?1, message = ?2, done_at = ?3, lease_until = NULL WHERE id = ?4 AND taken_by = ?5 AND state = 'taken' RETURNING id`, state, late || message, at, order.id, agent.name),
    trackActivity(db, 'agent', agent, label, order.matchId || person.candidateId, at, { candidateId: person.candidateId, afterWrite: true }),
    // Right behind the end of the order: an order that somebody took back keeps no answer.
    stmt(db, `INSERT INTO engine_order_papers (order_id, candidate_id, answer_json) SELECT id, candidate_id, ?2 FROM engine_orders WHERE id = ?1 AND taken_by = ?3 AND state = ?4 AND done_at = ?5
      ON CONFLICT(order_id) DO UPDATE SET answer_json = excluded.answer_json`, order.id, answer, agent.name, state, at),
    ...form,
    ...(order.kind === 'prepare' && state === 'done' ? [interviewPageWritten(db, order, jsonOr(answer, null), ask.version, agent, at)] : []),
    // Only words of the CV were changed. A tool that has the letter no more leaves the new version without one: then it keeps the text it had.
    ...(order.kind === 'edit' && order.made ? [stmt(db, `UPDATE application_cv_versions SET cover_letter_text = (SELECT cover_letter_text FROM application_cv_versions WHERE id = ?2 AND match_id = ?3)
      WHERE id = ?1 AND match_id = ?3 AND cover_letter_text IS NULL`, order.made, ask?.cvId ?? '', order.matchId)] : [])]);
  if (!ended.results?.length) fail(409, 'This order has already ended.');
  return json({ state: 'saved', id: order.id }, 201);
}

// ---------- The links that were scored last ----------
async function engineScores(env) {
  const rows = await all(stmt(env.DB, `SELECT o.id, o.candidate_id AS customer, COALESCE(${CUSTOMER_NAME}, c.email) AS name, CASE WHEN o.state IN ('waiting', 'taken') AND o.expires_at <= ?1 THEN 'expired' ELSE o.state END AS state,
      o.message, o.asked_by AS askedBy, o.asked_at AS askedAt, papers.ask_json AS ask, papers.answer_json AS answer,
      (SELECT m.id FROM matches m WHERE m.candidate_id = o.candidate_id AND m.url = papers.ask_json ->> 'link') AS matchId
    FROM engine_orders o JOIN engine_order_papers papers ON papers.order_id = o.id JOIN candidates c ON c.id = o.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE o.kind = 'score' AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = o.candidate_id) ORDER BY o.id DESC LIMIT 10`, now()));
  return json({ scores: rows.map(({ ask, answer, ...row }) => ({ ...row, link: jsonOr(ask, {}).link || '', answer: jsonOr(answer, null) })) });
}
