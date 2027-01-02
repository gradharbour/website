// The ApplyJet window on the computers of the team, linked to Operations (docs/APPLYJET-WINDOW.md, "The link to Operations"). The window tells how far
// each form is and what it asks; Operations shows it on every device, takes the answers and lets an owner or admin look at a form live. Rules:
//   - A real role goes to a window only if an owner switched the real forms of this very customer on (windowFor in the ApplyJet settings, empty by itself; changed
//     with PUT /api/staff/applydesk/window), and only to the computer of the person who has the role in hand. Its questions, its state and its note go the way every other form goes: form_questions and applydeskMove.
//   - A practice form is made up: it stands apart, says so, and is gone after a day.
//   - Nothing here presses Submit. "sent" means that a person pressed it on the computer and the employer's page said thank you.
//   - A live look is a line between two browsers, the computer's and the phone's. This server only brings the two addresses together, for a moment.
// The computer, with its key:
//   GET  /api/agent/window                          { live, people: [{ id, roles: [{ id, company, role, url, go }] }], next, reads }, the real roles that are ready, of the customers who are switched on.
//                                                   go: the window begins this form by itself (WINDOW_GO)
//                                                   next: [{ id, on, facts, decide, cv, ready, low, board }] for every customer on the computer's list, what still has to happen before a form can begin
//   POST /api/agent/window/roles/:matchId/open      takes the role and gives what goes into its form
//   POST /api/agent/window/roles/:matchId/send      may ApplyJet press Submit itself now? Yes once for a role, and only for a customer whom an owner switched it on for
//   GET  /api/agent/window/roles/:matchId/cv|letter the file
//   POST /api/agent/window/roles/:matchId/advert    { text } or { no: why }: what stood on the page of an advert that no program could read (windowReads, windowAdvert)
//   POST /api/agent/window/roles/:matchId/login, login/said, code   the log-in for the career page that asks for one, and the code it sends (window-login.mjs)
//   GET  /api/agent/window/writing[?person=id]      { template: { name, mine, style }, prompts: [{ id, label, text, number }] }: what the AI writes by for this
//                                                   customer, or for everybody. The window shows it. It is changed in Operations, never with a computer's key
//   GET  /api/agent/window/day                      { day, customers: [{ id, judged, written, good, approved, declined, sent, goal, cap, running, facts }] }: today for everybody on the roster (windowDay)
//   POST /api/agent/window/forms                    { forms: [what changed], looks: [{ id, answer or no }] } -> { answers, looks, refused }. A form of a real role may bring said:
//                                                   what its person answered there, [{ key, question, kind, options, keep, answer }], kept as if they had said it in Operations
// The team (owners and admins):
//   GET  /api/staff/window                          { forms, live }
//   GET  /api/staff/window/next                     { count, company, state } for the alert on the phone (dist/staff-worker.js)
//   POST /api/staff/window/forms/:id/answers        { answers: [{ key, answer, keep }] }, practice only: a real role is answered in the Apply queue
//   POST /api/staff/window/forms/:id/look           { offer } -> { id };  GET /api/staff/window/looks/:id -> { answer } or { no }
//   GET  /api/staff/window/line                     the servers that help two browsers to find each other
//   PUT  /api/staff/window/relay                    { id, token }: an owner puts in the key of Cloudflare's relay, for mobile data. DELETE takes it away
// Tables: window_forms, window_looks (0069).
const WINDOW_STATES = ['queue', 'work', 'ask', 'you', 'ready', 'paused', 'stop', 'sent'];
const WINDOW_WAITS = "('ask', 'you', 'ready')";
const WINDOW_REASONS = { captcha: 'captcha', 'sign-in': 'sign-in', account: 'account', code: 'code' }; // the rest is "unreadable"
const WINDOW_MOST = 60; // forms in one call
const WINDOW_ON_MS = 60000; // a window that is open calls every 5 to 20 seconds
const WINDOW_LOOK_MS = 60000;
const WINDOW_GRACE_MS = 20000; // who sits there answers at once: no alert
const WINDOW_QUIET_MS = 60000; // one alert a minute at most, however many forms wait
const WINDOW_MAIL_MS = 10 * 60000; // emails: one for all forms every ten minutes at most (and ALERT_MAILS a day for each person)
const WINDOW_PRACTICE_MAILS = 3; // a practice form sends an email only while its person had fewer alert emails than this today
const WINDOW_OFF = 'Real forms are not switched on for this customer.', WINDOW_ELSEWHERE = 'This form stands open on another computer.';
const windowFor = async (db) => (await applydeskSettings(db)).windowFor; // the customers whose real forms may be filled in
const windowBefore = (at, ms) => new Date(Date.parse(at) - ms).toISOString();

function windowAsks(list) {
  if (!Array.isArray(list) || list.length > FORM_ANSWERS_MOST) fail(422, 'Send asks as a list of up to ' + FORM_ANSWERS_MOST + ' questions.');
  return list.map((one) => {
    const options = one?.options ?? [];
    if (!engineObject(one) || typeof one.key !== 'string' || !one.key || one.key.length > 200 || typeof one.question !== 'string' || !one.question.trim() || !Object.hasOwn(FORM_CONTROLS, one.kind)
      || !Array.isArray(options) || options.length > 400 || options.some((text) => typeof text !== 'string' || text.length > 300)) fail(422, 'A question needs key, question, kind and options.');
    const missed = typeof one.missed === 'string' ? one.missed.trim().slice(0, 80) : '';
    return { key: one.key, question: one.question.trim().slice(0, 300), kind: one.kind, options, keep: one.keep === true, ...(missed ? { missed } : {}) };
  });
}
// What somebody at the computer answered there since the last call: the questions, each with its answer.
function windowSaid(list) {
  const asks = windowAsks(list);
  return asks.map((ask, n) => {
    const answer = typeof list[n].answer === 'string' ? list[n].answer.replaceAll('\r\n', '\n').trim() : '';
    if (!answer || answer.length > 4000) fail(422, 'An answer has up to 4,000 characters.');
    return { ...ask, answer };
  });
}
function windowForm(one) {
  if (!engineObject(one) || typeof one.form !== 'string' || !/^[\w.:-]{1,120}$/.test(one.form) || !WINDOW_STATES.includes(one.state)) fail(422, 'A form needs its name and one of the states ' + WINDOW_STATES.join(', ') + '.');
  return { form: one.form, practice: one.practice === true, person: engineLine(one.person, 120), company: engineLine(one.company, 160), role: engineLine(one.role, 160), state: one.state,
    reason: typeof one.reason === 'string' && /^[a-z-]{1,20}$/.test(one.reason) ? one.reason : null, note: engineLine(one.note, 300) || '', asks: one.state === 'ask' ? windowAsks(one.asks ?? []) : [], said: one.practice === true ? [] : windowSaid(one.said ?? []) };
}

// A real role: the computer's person has it in hand and an owner switched this customer on. free: nobody has it in hand yet, and that is fine too.
async function windowRole(env, agent, matchId, chosen, free = false) {
  const db = env.DB, row = await queueRowLive(db, matchId);
  if (!row || row.route === 'job-board') fail(404, 'This role is not for the window.');
  if (!(chosen ?? await windowFor(db)).includes(row.candidate_id)) fail(409, WINDOW_OFF);
  if (row.taken_by !== agent.holder && !(free && !holds(row))) fail(409, 'Somebody else has this role now.');
  return row;
}
// "Start all" puts the roles of a customer in a row, and the window tells of all of them. It takes a role when its turn comes (windowOpen), so these states are also told of a role that nobody has.
const WINDOW_EARLY = ['queue', 'work', 'paused', 'stop'];
// What happened at a real form goes into the Apply queue, as with the cloud browser.
async function windowRoleSaid(env, agent, one, at, before, chosen) {
  // Somebody pressed Submit in a form that this computer had: that is so, whatever an owner switched off meanwhile and whoever has the role now. Unsaid, it would be sent twice.
  const db = env.DB, gone = one.state === 'sent' && before && before.state !== 'queue' ? await queueRowLive(db, one.form) : null;
  const row = gone || await windowRole(env, agent, one.form, chosen, WINDOW_EARLY.includes(one.state)), system = applydeskSystem();
  if (one.said.length && row.taken_by === agent.holder) await formAnswersSaid(db, { id: 'agent:' + agent.name, email: agent.holder }, row, one.said, at);
  let asks = one.asks;
  // The same questions told again, after a lost answer of the server: what somebody answered meanwhile stays.
  if (one.state === 'ask' && !(before?.state === 'ask' && JSON.stringify(jsonOr(before.asks, [])) === JSON.stringify(one.asks))) {
    const given = await formQuestionsGiven(db, row);
    await formQuestionsSave(db, row, one.asks, at);
    const known = await formQuestionsKnown(db, row, one.asks, given);
    asks = asks.filter(({ key }) => !known.includes(key));
  }
  // All filled in: what was asked and typed into the page itself is asked nobody any more, and the role waits for Submit alone.
  if (one.state === 'ready' && before && before.state !== 'ready') await formQuestionsDone(db, row, at);
  if (one.state === 'you' || (one.state === 'ask' && asks.length)) {
    const note = (one.state === 'ask' ? formLeftWords(asks.map(({ question }) => question)).note : 'On the computer of ' + agent.holder + ': ' + one.note).slice(0, 500), reason = WINDOW_REASONS[one.reason] || 'unreadable';
    if (row.state === 'ready-to-apply') await applydeskMove(db, env, system, row.match_id, 'needs-person', { reason, note });
    // It waited for a person already and waits for something else now: the words change, without a second email and task.
    else if (row.state === 'needs-person' && (row.reason !== reason || row.note !== note)) await run(stmt(db, "UPDATE applydesk_queue SET reason = ?2, note = ?3, updated_at = ?4 WHERE match_id = ?1 AND state = 'needs-person'", row.match_id, reason, note, at));
  }
  // The customer reads this note, so it names nobody of the team.
  if (one.state === 'sent' && ['ready-to-apply', 'needs-person'].includes(row.state)) await applydeskMove(db, env, system, row.match_id, 'applied', { note: 'The employer’s page confirmed it' });
  return row;
}

async function windowTold(request, env, agent) {
  const db = env.DB, data = await readJson(request, 400000), at = now();
  const { forms: sent = [], looks = [] } = data;
  if (!Array.isArray(sent) || sent.length > WINDOW_MOST || !Array.isArray(looks) || looks.length > 5) fail(422, 'Send forms and looks as lists.');
  const refused = [], rows = [], forms = sent.map(windowForm), chosen = await windowFor(db), customers = JSON.stringify(chosen);
  const before = new Map(forms.some((one) => !one.practice) ? (await all(stmt(db, 'SELECT form, state, asks_json AS asks FROM window_forms WHERE agent = ?', agent.name))).map((one) => [one.form, one]) : []);
  for (const one of forms) {
    let role = null;
    if (!one.practice) {
      // One form that is not this computer's any more does not stop the news of the others.
      try { role = await windowRoleSaid(env, agent, one, at, before.get(one.form), chosen); } catch (error) { if (!(error?.status < 500)) throw error; refused.push({ form: one.form, why: error.message }); continue; }
    }
    rows.push({ id: crypto.randomUUID(), ...one, practice: one.practice ? 1 : 0, ...(role ? { person: null, company: null, role: null, candidate: role.candidate_id, match: role.match_id } : { candidate: null, match: null }) });
  }
  const answers = looks.filter((one) => engineObject(one) && typeof one.id === 'string' && (typeof one.answer === 'string' ? one.answer.startsWith('v=0') && one.answer.length <= 20000 : typeof one.no === 'string'));
  const [, , , , , mine, asked, off] = (await batch(db, [
    // What was answered stays only while the form asks for the same things.
    stmt(db, `INSERT INTO window_forms (id, agent, form, practice, candidate_id, match_id, person, company, role, state, reason, note, asks_json, state_at, seen_at)
      SELECT j.value ->> 'id', ?1, j.value ->> 'form', j.value ->> 'practice', j.value ->> 'candidate', j.value ->> 'match', j.value ->> 'person', j.value ->> 'company', j.value ->> 'role', j.value ->> 'state', j.value ->> 'reason',
        j.value ->> 'note', j.value -> 'asks', ?2, ?2 FROM json_each(?3) j WHERE true
      ON CONFLICT(agent, form) DO UPDATE SET state = excluded.state, reason = excluded.reason, note = excluded.note, asks_json = excluded.asks_json, seen_at = excluded.seen_at,
        answers_json = CASE WHEN excluded.state = 'ask' AND excluded.asks_json = window_forms.asks_json THEN window_forms.answers_json END,
        told_at = CASE WHEN excluded.state = window_forms.state AND excluded.note = window_forms.note THEN window_forms.told_at END,
        state_at = CASE WHEN excluded.state = window_forms.state AND excluded.note = window_forms.note THEN window_forms.state_at ELSE excluded.state_at END`, agent.name, at, JSON.stringify(rows)),
    stmt(db, `UPDATE window_looks SET answer = j.value ->> 'answer', refused = substr(j.value ->> 'no', 1, 200) FROM json_each(?2) j
      WHERE window_looks.id = j.value ->> 'id' AND window_looks.answer IS NULL AND EXISTS (SELECT 1 FROM window_forms f WHERE f.id = window_looks.form_id AND f.agent = ?1)`, agent.name, JSON.stringify(answers)),
    // The window is open: once every 20 seconds is enough to know.
    stmt(db, 'UPDATE window_forms SET seen_at = ?2 WHERE agent = ?1 AND seen_at < ?3 AND seen_at > ?4', agent.name, at, windowBefore(at, 20000), windowBefore(at, 12 * 3600000)),
    // A form that stands open there stays in the hand of this person: a take ends after two hours, a day at the computer does not.
    stmt(db, `UPDATE applydesk_queue SET taken_at = ?2 WHERE taken_by = ?3 AND taken_at < ?4 AND state <> 'closed' AND match_id IN (SELECT match_id FROM window_forms WHERE agent = ?1 AND match_id IS NOT NULL
      AND state IN ('queue', 'work', 'ask', 'you', 'ready') AND seen_at > ?5)`, agent.name, at, agent.holder, windowBefore(at, 30 * 60000), windowBefore(at, WINDOW_ON_MS)),
    stmt(db, 'DELETE FROM window_looks WHERE asked_at < ?', windowBefore(at, WINDOW_LOOK_MS)),
    stmt(db, `SELECT form, match_id AS matchId, asks_json AS asks, answers_json AS answers FROM window_forms WHERE agent = ?1 AND state = 'ask' AND (practice = 1 OR candidate_id IN (SELECT value FROM json_each(?2))) AND (answers_json IS NOT NULL OR (match_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM form_questions q WHERE q.match_id = window_forms.match_id AND q.answered_at IS NULL)))`, agent.name, customers),
    stmt(db, `SELECT l.id, l.offer, l.asked_by AS by, f.form FROM window_looks l JOIN window_forms f ON f.id = l.form_id WHERE f.agent = ?1 AND l.answer IS NULL AND l.refused IS NULL AND l.asked_at > ?2 AND (f.practice = 1 OR f.candidate_id IN (SELECT value FROM json_each(?3)))`, agent.name, windowBefore(at, WINDOW_LOOK_MS), customers),
    // A form that is open there though its customer was switched off meanwhile: the window stops it, whether it had something new to say or not (link.js). Said
    // once: from then on it stands here as stopped, for Operations too.
    stmt(db, `UPDATE window_forms SET state = 'stop', reason = NULL, note = ?4, asks_json = '[]', answers_json = NULL, state_at = ?5 WHERE agent = ?1 AND practice = 0 AND state NOT IN ('sent', 'stop') AND seen_at > ?2
      AND candidate_id NOT IN (SELECT value FROM json_each(?3)) RETURNING form`, agent.name, windowBefore(at, WINDOW_ON_MS), customers, WINDOW_OFF, at),
  ])).map((result) => result.results || []);
  const given = [];
  for (const row of mine) {
    if (!row.matchId) { given.push({ form: row.form, answers: jsonOr(row.answers, []) }); continue; }
    const keys = new Set(jsonOr(row.asks, []).map(({ key }) => key));
    const said = await all(stmt(db, 'SELECT ask_key AS key, answer, keep FROM form_questions WHERE match_id = ? AND answered_at IS NOT NULL', row.matchId));
    given.push({ form: row.form, answers: said.filter(({ key }) => keys.has(key)).map((one) => ({ ...one, keep: Boolean(one.keep) })) });
  }
  for (const { form } of off) if (!refused.some((one) => one.form === form)) refused.push({ form, why: WINDOW_OFF });
  await windowAlert(env, agent, at);
  // live: with nobody switched on, the window stops all its real forms by itself (link.js).
  return json({ live: chosen.length > 0, answers: given, looks: asked.length ? asked.map((one) => ({ ...one, by: one.by.split('@')[0] })) : [], refused, ...(asked.length ? { line: await windowLine(env) } : {}) });
}

// Forms that wait for a person longer than a moment: an alert on the phones and on Telegram, WhatsApp to the owner, and an email. For practice only the person of this
// computer hears of it, so that they can try the whole way; for a real role every owner and admin, each of what they want to hear of (alertWants). The link opens the live
// view of the form, after the log-in. mailed_at stays when a form goes on to its next step: whoever does that step from the email is there already.
// Fixed words: Telegram and WhatsApp can read what is sent there, and a note may hold something from the form. The email has the note as well.
const WINDOW_SAYS = { ask: 'the form has a question', ready: 'the form is ready to submit', captcha: 'the page asks whether you are human', 'sign-in': 'the page asks for a log-in', account: 'the page asks for an account', code: 'the page asks for a code' };
const windowSays = (one) => (one.state === 'ready' && one.reason === 'captcha' ? CHECK_LEFT : WINDOW_SAYS[one.state] || WINDOW_SAYS[one.reason] || 'the form needs a person');
const windowLiveLink = (env, one) => automationOrigin(env) + '/staff/app#form/' + one.id; // the ApplyJet app; the link of before, /staff#apply-queue?live=<id>, still opens it in Operations
async function windowAlert(env, agent, at) {
  const db = env.DB, waits = `state IN ${WINDOW_WAITS} AND state_at <= ?3`, back = 'RETURNING id, match_id AS matchId, company, role, state, reason, note, state_at AS since';
  const [told, mail] = (await batch(db, [
    stmt(db, `UPDATE window_forms SET told_at = ?2 WHERE agent = ?1 AND ${waits} AND told_at IS NULL AND NOT EXISTS (SELECT 1 FROM window_forms o WHERE o.agent = ?1 AND o.told_at > ?4) ${back}`,
      agent.name, at, windowBefore(at, WINDOW_GRACE_MS), windowBefore(at, WINDOW_QUIET_MS)),
    stmt(db, `UPDATE window_forms SET mailed_at = ?2 WHERE agent = ?1 AND ${waits} AND COALESCE(mailed_at, '') < state_at
      AND NOT EXISTS (SELECT 1 FROM window_forms o WHERE o.practice = window_forms.practice AND (o.practice = 0 OR o.agent = ?1) AND o.mailed_at > ?4) ${back}`,
      agent.name, at, windowBefore(at, WINDOW_GRACE_MS), windowBefore(at, WINDOW_MAIL_MS)),
  ])).map((result) => result.results || []);
  if (!told.length && !mail.length) return;
  try {
    const roles = [...new Set([...told, ...mail].map((one) => one.matchId).filter(Boolean))], real = told.filter((one) => one.matchId);
    const [names, people, wants] = await Promise.all([roles.length ? all(stmt(db, `SELECT m.id, m.company, m.role, COALESCE(${CUSTOMER_NAME}, c.email) AS customer FROM matches m JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS} WHERE m.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(roles))) : [], opsPeople(env), alertWants(env)]);
    const role = (one) => names.find((row) => row.id === one.matchId), company = (one) => role(one)?.company || one.company;
    const words = (forms) => forms.slice(0, 5).map((one) => company(one) + ': ' + windowSays(one) + '.').join('\n') + (forms.length > 5 ? '\nAnd ' + (forms.length - 5) + ' more.' : '');
    const own = people.filter((one) => one === agent.holder), practice = (one) => !one.matchId;
    const letters = [...wants(people, real), ...wants(own, told.filter(practice))]
      .map(([emails, forms]) => [emails, words(forms), forms.slice(0, 5).map((one) => [company(one) + (one.state === 'ask' ? ': answer' : ': see it live'), windowLiveLink(env, one)])]);
    const work = [pushTo(env, [...new Set(letters.flatMap(([emails]) => emails))]), tgTo(env, letters), windowMail(env, wants(people, mail.filter((one) => !practice(one))), role, at), windowMail(env, wants(own, mail.filter(practice)), role, at, true), real.length ? waOwnerTell(env, words(real) + '\n' + windowLiveLink(env, real[0])) : null];
    for (const done of await Promise.allSettled(work)) if (done.status === 'rejected') console.error('Window alert failed:', done.reason?.name || 'Error');
  } catch (error) { console.error('Window alert failed:', error?.name || 'Error'); }
}
// The email names the customer: it goes to the team alone. letters: [[emails, forms]], role(form) has the names.
async function windowMail(env, letters, role, at, practice = false) {
  if (!letters.length) return;
  const may = await alertMailTo(env, letters.flatMap(([emails]) => emails), at, practice ? WINDOW_PRACTICE_MAILS : ALERT_MAILS), who = (one) => (practice ? 'Practice, ' + one.company : role(one).customer + ', ' + role(one).company);
  await Promise.all(may.map(({ email, mails }) => {
    const [, forms] = letters.find(([emails]) => emails.includes(email)), about = (one) => who(one) + ': ' + windowSays(one);
    return alertMail(env, email, forms.length === 1 ? about(forms[0]) : (practice ? 'Practice: ' : '') + forms.length + ' forms wait for a person',
      forms.map((one) => ({ title: about(one) + '.', text: [practice ? one.role : role(one).role, one.note.toLowerCase().replace(/\.$/, '') === windowSays(one) ? '' : one.note].filter(Boolean).join('\n'), words: one.state === 'ask' ? 'Answer it' : 'See it live and do it there', url: windowLiveLink(env, one) })),
      ['The button asks for your log-in, then it opens the form. The computer has to stay on.', ...(practice ? ['This is practice: the employer is made up, and nothing is sent to anybody. You get at most ' + WINDOW_PRACTICE_MAILS + ' of these emails a day.'] : mails >= ALERT_MAILS ? ['This is the last of these emails today. Alerts on your phone and on Telegram go on.'] : []),
        'You get these emails as an owner or admin. Choose what you hear of, or switch them off, in Operations: the bell, then Your alerts.'], 'window:' + forms[0].id + ':' + forms[0].since + ':' + email);
  }));
}

// ---------- The real roles for a window ----------
// What comes first, for whoever has no form there yet: is the customer switched on, are the facts confirmed, how many roles are to be decided (decide), how many of
// those have no CV yet (write; the CV comes before Approve), approved without a CV (cv), ready, ready with a CV that scores too low to be sent (low), and how many of all of
// these are on a job site, where a person applies by hand (board). A job site is known by its link too, as in applydeskIsBoard. Numbers, never a role, for the same customers as agentRoster.
const BOARD_LINKS = "(m.url LIKE '%linkedin.%' OR m.url LIKE '%indeed.%' OR m.url LIKE '%glassdoor.%')";
const windowNext = async (db, chosen) => (await all(stmt(db, `SELECT p.candidate_id AS id, CASE WHEN f.confirmed_text IS NOT NULL THEN 'confirmed' WHEN f.draft_text IS NOT NULL THEN 'check' ELSE 'none' END AS facts,
    COUNT(CASE WHEN q.state = 'ready-to-decide' THEN 1 END) AS decide, COUNT(CASE WHEN q.state = 'ready-to-decide' AND m.review_cv_id IS NULL THEN 1 END) AS write,
    COUNT(CASE WHEN q.state = 'ready-to-apply' AND m.review_cv_id IS NULL THEN 1 END) AS cv, COUNT(CASE WHEN q.state = 'ready-to-apply' AND m.review_cv_id IS NOT NULL THEN 1 END) AS ready,
    COUNT(CASE WHEN q.state = 'ready-to-apply' AND ${cvTooLow('v')} THEN 1 END) AS low,
    json_group_array(CASE WHEN q.state IN ('ready-to-decide', 'ready-to-apply') THEN CASE WHEN q.route = 'job-board' THEN 'job-board' WHEN ${BOARD_LINKS} THEN m.url END END) AS links
  FROM application_permissions p LEFT JOIN customer_facts f ON f.candidate_id = p.candidate_id
  LEFT JOIN (applydesk_queue q JOIN matches m ON m.id = q.match_id AND m.closed_at IS NULL AND m.withdrawn_at IS NULL LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id) ON q.candidate_id = p.candidate_id
  WHERE p.mode = 'active' AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = p.candidate_id) GROUP BY p.candidate_id ORDER BY p.candidate_id`)))
  .map(({ id, links, ...row }) => ({ id, on: chosen.includes(id), ...row, board: JSON.parse(links).filter((link) => link && applydeskIsBoard(link)).length }));

// ---------- The numbers of one day ----------
// What was done on one Irish day for every customer on the roster, in its order (agentRoster): numbers, never a role. Each is counted where it is written down, and from the
// midnight of that day on through an index (the + keeps the runs on theirs), because the app asks all day long.
//   judged    adverts the tool weighed: the steps "evaluate" of its runs. A run keeps its last 40 steps, so a very long one says a little less
//   written   roles that got their CV that day, good: those of them with 85 or more on ATS Hound. A role with three versions counts once, with the CV it has now
//   approved, declined   what a person of the team decided that day and nobody took back
//   sent      applications that went out that day, as the dashboard of a customer counts them (boardSent)
//   goal      how many should go out in a day (boardDayGoal), cap: the most CVs in a day, running: is applying on, facts: confirmed, check (a draft waits for a person) or none
const WINDOW_RUN_HOURS = 12; // a run that began before midnight still counts with what it did after it
async function windowDay(db, day) {
  const reads = gatherReads(db), from = dublinMidnight(day), to = dublinMidnight(accessAddDays(day, 1)), count = (sql, ...values) => all(stmt(reads, sql, ...values)).then((rows) => new Map(rows.map((row) => [row.id, row])));
  const [people, shared, judged, written, approved, declined, sent] = await Promise.all([
    all(stmt(reads, `SELECT c.id, COALESCE(a.running, 0) AS running, COALESCE(a.daily_cap, ${AUTOPILOT_DEFAULT_CAP}) AS cap, w.weekly_goal AS week, e.settings_json ->> '$."gh.day_goal"' AS own,
        CASE WHEN f.confirmed_text IS NOT NULL THEN 'confirmed' WHEN f.draft_text IS NOT NULL THEN 'check' ELSE 'none' END AS facts
      FROM application_permissions p JOIN candidates c ON c.id = p.candidate_id LEFT JOIN applydesk_autopilot a ON a.candidate_id = c.id LEFT JOIN candidate_search_preferences w ON w.candidate_id = c.id
      LEFT JOIN engine_settings e ON e.candidate_id = c.id LEFT JOIN customer_facts f ON f.candidate_id = c.id
      WHERE p.mode = 'active' AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id)
        AND EXISTS (SELECT 1 FROM customer_services y WHERE y.candidate_id = c.id AND y.removed_at IS NULL AND y.expires_on >= ?1 AND y.service IN (SELECT value FROM json_each(?2))) ORDER BY c.email`, day, JSON.stringify(AGENT_ANY_SERVICE))),
    engineSharedRow(reads),
    count(`SELECT r.candidate_id AS id, SUM(s.value ->> 'count') AS n FROM engine_runs r, json_each(r.steps_json) s WHERE r.started_at >= ?1 AND r.started_at < ?3 AND s.value ->> 'step' = 'evaluate'
      AND COALESCE(s.value ->> 'at', r.started_at) >= ?2 AND COALESCE(s.value ->> 'at', r.started_at) < ?3 GROUP BY +r.candidate_id`, engineLater(from, -WINDOW_RUN_HOURS * 60), from, to),
    count(`SELECT m.candidate_id AS id, COUNT(*) AS n, COUNT(CASE WHEN ${cvAtsKind('v')} = 'ats-hound' AND v.ats_score >= ${AGENT_ATS_FLOOR} THEN 1 END) AS good
      FROM application_cv_versions v JOIN matches m ON m.id = v.match_id AND m.review_cv_id = v.id WHERE v.created_at >= ?1 AND v.created_at < ?2 GROUP BY m.candidate_id`, from, to),
    // The team decided when the queue and the role have the same moment: a role that came in approved, or that was closed by itself, has none in the queue.
    count(`SELECT m.candidate_id AS id, COUNT(*) AS n FROM matches m JOIN applydesk_queue q ON q.match_id = m.id AND q.decided_at = m.decided_at
      WHERE m.decision = 'approved' AND m.decided_at >= ?1 AND m.decided_at < ?2 GROUP BY m.candidate_id`, from, to),
    count(`SELECT q.candidate_id AS id, COUNT(*) AS n FROM applydesk_queue q JOIN matches m ON m.id = q.match_id AND m.decided_at = q.decided_at
      WHERE q.state = 'closed' AND q.state_at >= ?1 AND q.state_at < ?2 AND m.decision = 'declined' GROUP BY q.candidate_id`, from, to),
    count(`SELECT id, COUNT(*) AS n FROM (SELECT m.candidate_id AS id FROM applications a JOIN matches m ON m.id = a.match_id WHERE a.created_at >= ?1 AND ${SENT_DAY} = ?2
      UNION ALL SELECT d.candidate_id FROM delegated_work d WHERE d.state = 'emailed' AND d.delivery_day = ?2 AND NOT EXISTS (SELECT 1 FROM applications b WHERE b.match_id = d.id)) GROUP BY id`, from, day),
  ]);
  const forAll = engineShared(shared?.value), n = (rows, id) => rows.get(id)?.n || 0;
  return { day, customers: people.map(({ id, cap, week, own, facts, ...row }) => {
    const running = row.running === 1;
    return { id, judged: n(judged, id), written: n(written, id), good: written.get(id)?.good || 0, approved: n(approved, id), declined: n(declined, id), sent: n(sent, id),
      goal: boardDayGoal({ live: true, running, cap }, week || 0, forAll, { 'gh.day_goal': own }).goalDay, cap, running, facts };
  }) };
}

// ---------- After Approve a form begins by itself ----------
// No form begins with a CV under 85 (cvTooLow), and none that stands open on another computer, though its take is over or that computer belongs to the same person. One that
// only waits for its turn there (queue) is free: whose turn comes first has it (windowOpen).
const windowElsewhere = (agent, since) => `EXISTS (SELECT 1 FROM window_forms o WHERE o.match_id = q.match_id AND o.agent <> ${agent} AND o.state NOT IN ('queue', 'paused', 'stop', 'sent') AND o.seen_at > ${since})`;
// By itself only: a role that is ready, whose CV is known to score enough. Not one that a person stopped or where something went wrong, not one whose questions wait for an
// answer (it is in "needs-person" then), and not one that the cloud browser has in hand.
const WINDOW_CHOSEN = "SELECT j.value FROM crm_settings z, json_each(z.value, '$.windowFor') j WHERE z.key = 'applydesk'";
const WINDOW_GO = (states = "'ready-to-apply'") => `(q.state IN (${states}) AND ${cvAtsKind('v')} = 'ats-hound' AND v.ats_score >= ${AGENT_ATS_FLOOR} AND v.facts_wrong IS NULL
  AND NOT EXISTS (SELECT 1 FROM window_forms w WHERE w.match_id = q.match_id AND w.state IN ('paused', 'stop', 'sent')) AND NOT EXISTS (SELECT 1 FROM applydesk_cloud_sessions s WHERE s.match_id = q.match_id AND s.state IN ${CLOUD_LIVE_STATES}))`;
// The roles this computer may have: 1 its person, 2 its name, 3 a take older than this is over, 4 a window seen after this is open.
const windowRoles = () => `FROM applydesk_queue q JOIN matches m ON m.id = q.match_id JOIN application_cv_versions v ON v.id = m.review_cv_id
    WHERE q.candidate_id IN (${WINDOW_CHOSEN}) AND q.state IN ('ready-to-apply', 'needs-person') AND (q.state = 'ready-to-apply' OR q.taken_by = ?1)
      AND (q.taken_by IS NULL OR q.taken_by = ?1 OR q.taken_at <= ?3) AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.decision <> 'declined' AND ${QUEUE_SHOWN}
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = q.match_id) AND NOT ${cvTooLow('v')} AND NOT ${windowElsewhere('?2', '?4')}`;
const windowMine = (agent, at) => [agent.holder, agent.name, takeCutoff(), windowBefore(at, WINDOW_ON_MS)];
// For the program that runs all day (engineBeat): when the newest role came that begins by itself on this computer, or whose advert its browser has to read. It opens the window then. Nobody who is paused.
const windowFill = (agent, at) => [`SELECT MAX(since) AS since FROM (SELECT MAX(q.state_at) AS since ${windowRoles()} AND ${WINDOW_GO()} AND q.route IS NOT 'job-board' AND NOT ${BOARD_LINKS}
      AND EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id = q.candidate_id AND p.mode = 'active') AND NOT EXISTS (SELECT 1 FROM applydesk_autopilot r WHERE r.candidate_id = q.candidate_id AND r.running = 0)
    UNION ALL SELECT MAX(q.state_at) FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE ${windowReadable('?1', '?3')})`, ...windowMine(agent, at)];
// For the Apply queue (QUEUE_ITEM): does the form of this role begin by itself, or will it once the role is approved? "on": a computer of the team is there, "off": none is on.
// before: SQL for the time before which a take is over. A role that somebody took is theirs.
const WINDOW_FILLS = (before) => `CASE WHEN q.candidate_id IN (${WINDOW_CHOSEN}) AND NOT COALESCE(q.taken_at > ${before}, 0) AND ${WINDOW_GO("'ready-to-decide', 'ready-to-apply'")} THEN CASE WHEN EXISTS (SELECT 1 FROM agent_keys k
      WHERE k.holder IS NOT NULL AND k.revoked_at IS NULL AND k.works <> 'paused' AND k.last_seen_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${COMPUTER_ON_MINUTES} minutes')) THEN 'on' ELSE 'off' END END`;

// ---------- Adverts that no program can read ----------
// Some pages answer only a real browser. The window opens such a page in the customer's own browser, as a person would, and sends the text that stands there (windowAdvert): it counts as if
// somebody had pasted it, so the next run writes the CV from it. Each page once: what was there instead of an advert stands in the note with this start, and then it is a person's.
const WINDOW_READ = 'In the browser: ', WINDOW_READS = 40;
const windowReadable = (holder, cutoff) => `q.candidate_id IN (${WINDOW_CHOSEN}) AND q.state = 'ready-to-decide' AND q.reason = 'unreadable' AND COALESCE(q.note, '') NOT LIKE '${WINDOW_READ}%' AND q.route IS NOT 'job-board' AND NOT ${BOARD_LINKS}
    AND (q.taken_by IS NULL OR q.taken_by = ${holder} OR q.taken_at <= ${cutoff}) AND m.review_cv_id IS NULL AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.decision <> 'declined' AND ${QUEUE_SHOWN}
    AND NOT EXISTS (SELECT 1 FROM role_adverts d WHERE d.match_id = q.match_id AND ${ADVERT_PASTED()}) AND NOT EXISTS (SELECT 1 FROM applydesk_autopilot r WHERE r.candidate_id = q.candidate_id AND r.running = 0)`;
const windowReads = (db, agent) => all(stmt(db, `SELECT q.match_id AS id, q.candidate_id AS person, m.company, m.role, m.url FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE ${windowReadable('?1', '?2')}
    ORDER BY ${ownOrder('q')}, q.state_at DESC, q.match_id LIMIT ${WINDOW_READS}`, agent.holder, takeCutoff()));
async function windowAdvert(request, env, agent, matchId) {
  const db = env.DB, { text, no } = await readJson(request, ADVERT_MOST * 4), at = now();
  const role = await stmt(db, `SELECT m.id, q.candidate_id AS customer FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.match_id = ?3 AND ${windowReadable('?1', '?2')}`, agent.holder, takeCutoff(), matchId).first();
  if (!role) fail(409, 'Nobody waits for this advert any more.');
  const more = { candidateId: role.customer, details: { role: role.id }, afterWrite: true };
  if (typeof text === 'string') return advertGiven(db, text, role, ADVERT_BROWSER + agent.name, (when) => trackActivity(db, 'agent', agent, 'ApplyJet read an advert', role.id, when, more));
  const why = engineLine(no, 200);
  if (!why) fail(422, 'Send the text of the advert, or why there is none.');
  await batch(db, [stmt(db, "UPDATE applydesk_queue SET note = ?2, updated_at = ?3 WHERE match_id = ?1 AND state = 'ready-to-decide' AND reason = 'unreadable'", role.id, WINDOW_READ + why, at), trackActivity(db, 'agent', agent, 'ApplyJet could not read an advert', role.id, at, more)]);
  return json({ kept: true });
}

async function windowWork(env, agent) {
  const db = env.DB;
  const chosen = await windowFor(db), next = await windowNext(db, chosen);
  if (!chosen.length) return json({ live: false, people: [], next });
  const rows = await all(stmt(db, `SELECT q.match_id AS id, q.candidate_id AS person, q.route, m.company, m.role, m.url, ${WINDOW_GO()} AS go ${windowRoles()} ORDER BY ${ownOrder('q')}, q.state_at, q.match_id LIMIT 300`, ...windowMine(agent, now())));
  const reads = await windowReads(db, agent);
  const eligible = await applydeskEligibleFor(db, [...new Set([...rows, ...reads].map((row) => row.person))]), people = new Map();
  for (const { person, route, go, ...role } of rows) {
    if (!eligible.get(person)?.ok || applydeskIsBoard(route, role.url)) continue;
    if (!people.has(person)) people.set(person, { id: person, roles: [] });
    people.get(person).roles.push({ ...role, ...(go ? { go: true } : {}) });
  }
  return json({ live: true, people: [...people.values()], next, reads: reads.filter((row) => eligible.get(row.person)?.ok && !applydeskIsBoard(null, row.url)) });
}
async function windowOpen(env, agent, matchId) {
  const db = env.DB;
  const user = { id: 'agent:' + agent.name, email: agent.holder };
  const found = await queueRowLive(db, matchId);
  if (!found || found.route === 'job-board') fail(404, 'This role is not for the window.');
  if (!(await windowFor(db)).includes(found.candidate_id)) fail(409, WINDOW_OFF);
  await applydeskRequireEligible(db, user, found.candidate_id);
  await applydeskRequireScore(db, matchId);
  // Its turn has come here: from now on it counts as open on this computer. Whoever is first has it; for everybody else nothing is taken and nothing is written down.
  const at = now(), gone = () => run(stmt(db, 'DELETE FROM window_forms WHERE agent = ?1 AND form = ?2', agent.name, matchId));
  if (!await stmt(db, `INSERT INTO window_forms (id, agent, form, practice, candidate_id, match_id, state, note, asks_json, state_at, seen_at)
      SELECT ?1, ?2, q.match_id, 0, q.candidate_id, q.match_id, 'work', '', '[]', ?4, ?4 FROM applydesk_queue q WHERE q.match_id = ?3 AND NOT ${windowElsewhere('?2', '?5')}
      ON CONFLICT(agent, form) DO UPDATE SET state = 'work', reason = NULL, note = '', asks_json = '[]', answers_json = NULL, told_at = NULL, state_at = excluded.state_at, seen_at = excluded.seen_at RETURNING id`,
  crypto.randomUUID(), agent.name, matchId, at, windowBefore(at, WINDOW_ON_MS)).first()) { await gone(); fail(409, WINDOW_ELSEWHERE); }
  // Nobody has to look at the posting first: the window opens the employer's own page, and a page without a form stops there.
  try { await applydeskTake(db, user, matchId, true); } catch (error) { await gone(); throw error; }
  const [input, { sendFor }] = await Promise.all([applydeskCloudInput(db, found), applydeskSettings(db)]);
  if (!input.cv) fail(409, 'This role has no tailored CV yet.');
  // What the AI may answer from: the same page that the computers read for the cloud browser (form-ai.mjs).
  const { questions, ...facts } = await formAiPage(db, { matchId, candidateId: found.candidate_id }, []);
  const file = (one) => one && { name: one.filename, type: one.contentType || 'application/pdf' };
  // whose: the program on the computer holds it against the form that it has open (desk.py), so that nothing of one customer ever goes into the form of another.
  return json({ whose: { customer: found.candidate_id, role: matchId }, fields: input.fields, bank: input.bank, letter: input.coverLetter, files: { cv: file(input.cv), letter: file(input.letter) }, facts, ...(sendFor.includes(found.candidate_id) ? { sends: true } : {}),
    given: { own: [...input.given.own], kept: [...input.given.kept] } });
}
// ApplyJet is about to press Submit itself. Everything is looked at once more in this moment: an owner has it switched on for this customer, this computer has the role, its CV has 85 or more,
// and nobody sent it. It gets its yes once for a role, also after a fall or on another computer: what was pressed without a thank-you of the employer is for a person to look at.
const WINDOW_PRESSED = 'Submit was pressed for this job before. Look whether the employer has it before you press it again.';
async function windowSend(env, agent, matchId) {
  const db = env.DB, row = await windowRole(env, agent, matchId), user = { id: 'agent:' + agent.name, email: agent.holder };
  if (!(await applydeskSettings(db)).sendFor.includes(row.candidate_id)) fail(409, 'For this customer a person presses Submit.');
  if (!['ready-to-apply', 'needs-person'].includes(row.state)) fail(409, 'This role is already ' + QUEUE_LABELS[row.state] + '.');
  await applydeskRequireEligible(db, user, row.candidate_id);
  await applydeskRequireJobOpen(db, matchId);
  await applydeskRequireScore(db, matchId);
  // A CV without this score waits for a person, as at the door of the rooms.
  if (!(await stmt(db, `SELECT ${ROOM_GOOD} AS good FROM applydesk_queue q JOIN matches m ON m.id = q.match_id LEFT JOIN ${ROOM_CV} WHERE q.match_id = ?`, matchId).first())?.good) fail(409, 'Its CV has no score of ' + AGENT_ATS_FLOOR + ' or more on ATS Hound, so a person presses Submit.');
  const at = now();
  const [pressed] = await batch(db, [
    stmt(db, `UPDATE window_forms SET pressed_at = ?3 WHERE agent = ?1 AND form = ?2 AND practice = 0 AND NOT EXISTS (SELECT 1 FROM window_forms o WHERE o.match_id = ?2 AND o.pressed_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = ?2) RETURNING id`, agent.name, matchId, at),
    auditStaff(db, user, 'ApplyJet pressed Submit by itself', row.candidate_id, at, true, { role: matchId })]);
  if (!pressed.results?.length) fail(409, WINDOW_PRESSED);
  return json({ press: true });
}
async function windowFile(env, agent, matchId, kind) {
  const row = await windowRole(env, agent, matchId), input = await applydeskCloudInput(env.DB, row), file = kind === 'cv' ? input.cv : input.letter;
  const bytes = file && await applydeskFileBytes(env, file);
  if (!bytes) fail(404, 'This role has no such file.');
  return new Response(bytes, { headers: { 'Content-Type': file.contentType || 'application/pdf', 'Cache-Control': 'no-store' } });
}

// What the AI writes by: the CV template that counts for this customer, how it is written, and the five prompts as an owner published them.
async function windowWriting(db, id) {
  const { one, list } = readTogether(db);
  const [person, shared, own, templates, prompts] = await Promise.all([
    id === null ? {} : one(`SELECT c.id FROM candidates c JOIN application_permissions p ON p.candidate_id = c.id WHERE c.id = ? AND p.mode = 'active' AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id)`, id),
    one("SELECT value FROM crm_settings WHERE key = 'engine'"), one('SELECT settings_json AS json FROM engine_settings WHERE candidate_id = ?', id), list(CV_TEMPLATES_OF, id), writerRulesView(db)]);
  if (!person) fail(404, 'This customer is not on the list any more.');
  const chosen = engineTemplate(engineShared(shared?.value), engineParse(own?.json), templates.map(cvTemplateRow));
  return json({ template: { name: chosen.template?.name ?? cvLookName(chosen.id), mine: chosen.mine, style: chosen.template?.values['gh.style'] || '' },
    prompts: prompts.kinds.map(({ id: kind, label, text, number, standard }) => ({ id: kind, label, text, number: standard ? 0 : number })) });
}

async function windowAgentRoute(request, env, url, agent) {
  const { pathname } = url, method = request.method;
  if (pathname !== '/api/agent/window' && !pathname.startsWith('/api/agent/window/')) return null;
  if (!agent.holder) fail(403, 'Only the key of a teammate’s computer does this.');
  if (pathname === '/api/agent/window' && method === 'GET') return windowWork(env, agent);
  if (pathname === '/api/agent/window/day' && method === 'GET') return json(await windowDay(env.DB, todayInDublin()));
  if (pathname === '/api/agent/window/writing' && method === 'GET') return windowWriting(env.DB, url.searchParams.get('person'));
  if (pathname === '/api/agent/window/forms' && method === 'POST') return windowTold(request, env, agent);
  const role = pathname.match(/^\/api\/agent\/window\/roles\/([^/]+)\/(open|send|advert|cv|letter)$/);
  if (role?.[2] === 'open' && method === 'POST') return windowOpen(env, agent, decodePath(role[1]));
  if (role?.[2] === 'send' && method === 'POST') return windowSend(env, agent, decodePath(role[1]));
  if (role?.[2] === 'advert' && method === 'POST') return windowAdvert(request, env, agent, decodePath(role[1]));
  if (role && !['open', 'send', 'advert'].includes(role[2]) && method === 'GET') return windowFile(env, agent, decodePath(role[1]), role[2]);
  return windowLoginRoute(request, env, url, agent); // log-ins and codes for career pages
}

// ---------- Operations ----------
// The browsers find each other over a public helper of Cloudflare. With a TURN key of Cloudflare, its relay, the line also stands where a phone network lets nothing in.
const RELAY_KEY = 'live-relay';
// The key of the relay: from the site's settings, else the one that an owner put in under "Your alerts" (kept encrypted).
async function windowRelay(env) {
  if (env.GRADHARBOUR_TURN_KEY_ID && env.GRADHARBOUR_TURN_TOKEN) return { id: env.GRADHARBOUR_TURN_KEY_ID, token: env.GRADHARBOUR_TURN_TOKEN, fixed: true };
  const kept = await sealedRead(env, RELAY_KEY);
  return kept && { id: kept.name, token: kept.secret };
}
// Its addresses, with a log-in that is good for an hour: { line }, or { status } of the refusal.
async function relayAsk({ id, token }) {
  try {
    const answer = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, { method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 3600 }) });
    const { iceServers } = await answer.json().catch(() => ({}));
    if (answer.ok && Array.isArray(iceServers) && iceServers.length) return { line: iceServers };
    console.error('TURN refused:', answer.status);
    return { status: answer.status };
  } catch (error) { console.error('TURN failed:', error?.name || 'Error'); return { status: 0 }; }
}
async function windowLine(env) {
  const relay = await windowRelay(env);
  return (relay && (await relayAsk(relay)).line) || [{ urls: ['stun:stun.cloudflare.com:3478'] }];
}
// PUT { id, token }: an owner puts the key of the relay in, and it is tried at once. DELETE takes it away.
async function windowRelayRoute(request, env, user, at) {
  const db = env.DB;
  if (!user.isOwner) fail(403, 'Only an owner can change the relay.');
  if (request.method === 'DELETE') {
    await batch(db, [stmt(db, 'DELETE FROM automation_state WHERE key = ?', RELAY_KEY), auditStaff(db, user, 'ApplyJet: took the relay of the live view away', null, at, true)]);
    return json({ relay: null });
  }
  const data = await readJson(request, 1000), [id, token] = [data.id, data.token].map((one) => (typeof one === 'string' ? one.trim() : ''));
  if (!/^[0-9a-f]{32}$/i.test(id)) fail(422, 'This is not the ID of a TURN key: it has 32 letters and numbers.');
  if (!/^[\w.~+/=-]{40,200}$/.test(token)) fail(422, 'This is not the token of a TURN key. Cloudflare shows it once, when the key is made.');
  const { line, status } = await relayAsk({ id, token });
  if (!line) fail(422, [400, 401, 403, 404].includes(status) ? 'Cloudflare does not know this key. Copy both again.' : 'Cloudflare did not answer. Try again in a moment.');
  await batch(db, [await sealedKeep(env, RELAY_KEY, id, token, at), auditStaff(db, user, 'ApplyJet: put the relay of the live view in', null, at, true)]);
  return json({ relay: 'here' });
}

async function windowForms(env, user) {
  const db = env.DB, at = now();
  const [rows, settings] = await Promise.all([all(stmt(db, `SELECT w.id, w.form, w.practice, w.candidate_id AS customerId, w.match_id AS matchId, COALESCE(${CUSTOMER_NAME}, c.email, w.person) AS person, COALESCE(m.company, w.company) AS company,
      COALESCE(m.role, w.role) AS role, w.state, w.reason, w.note, w.asks_json, w.answers_json IS NOT NULL AS answered, w.state_at AS since, w.seen_at AS seenAt, k.label AS computer, k.holder
    FROM window_forms w JOIN agent_keys k ON k.name = w.agent AND k.revoked_at IS NULL LEFT JOIN candidates c ON c.id = w.candidate_id ${CUSTOMER_NAME_JOINS} LEFT JOIN matches m ON m.id = w.match_id
    WHERE w.seen_at > ?1 AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = w.candidate_id)
    ORDER BY w.state IN ${WINDOW_WAITS} DESC, w.state_at, w.rowid LIMIT 200`, windowBefore(at, 24 * 3600000))), applydeskSettings(db)]);
  return { live: settings.windowFor.length > 0, forms: rows.map(({ asks_json: asks, seenAt, holder, ...row }) => {
    const on = seenAt > windowBefore(at, WINDOW_ON_MS); // when it was last seen counts only once it is closed: else the list would read differently every time
    return { ...row, practice: Boolean(row.practice), answered: Boolean(row.answered), asks: jsonOr(asks, []), on, ...(on ? {} : { seenAt }), mine: holder === user.email, holder };
  }) };
}

async function staffWindowRoute(request, env, url, user) {
  const { pathname } = url, method = request.method, db = env.DB, at = now();
  if (pathname === '/api/staff/window' && method === 'GET') return json(await windowForms(env, user));
  if (pathname === '/api/staff/window/line' && method === 'GET') return json({ line: await windowLine(env) });
  if (pathname === '/api/staff/window/relay' && ['PUT', 'DELETE'].includes(method)) return windowRelayRoute(request, env, user, at);
  if (pathname === '/api/staff/window/next' && method === 'GET') {
    const [{ forms }, heard] = await Promise.all([windowForms(env, user), alertHeard(env, user.email)]);
    const waits = forms.filter((one) => one.on && alertsOf(one).some((about) => heard[about]) && !one.answered && (!one.practice || one.mine));
    return json({ count: waits.length, id: waits[0]?.id ?? null, company: waits[0]?.company ?? null, state: waits[0]?.state ?? null, reason: waits[0]?.reason ?? null });
  }
  const looked = pathname.match(/^\/api\/staff\/window\/looks\/([0-9a-f-]{36})$/);
  if (looked && method === 'GET') {
    // Read once, then gone.
    const row = await stmt(db, 'DELETE FROM window_looks WHERE id = ? AND asked_by = ? AND (answer IS NOT NULL OR refused IS NOT NULL) RETURNING answer, refused', looked[1], user.email).first();
    return json(row ? (row.answer ? { answer: row.answer } : { no: row.refused }) : {});
  }
  const one = pathname.match(/^\/api\/staff\/window\/forms\/([0-9a-f-]{36})\/(answers|look)$/);
  if (!one || method !== 'POST') return null;
  if (user.isAgent) fail(403, 'Only a named person can do this.');
  const row = await stmt(db, `SELECT w.*, k.holder FROM window_forms w JOIN agent_keys k ON k.name = w.agent AND k.revoked_at IS NULL WHERE w.id = ? AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = w.candidate_id)`, one[1]).first();
  if (!row) fail(404, 'This form is not on a computer any more. Reload the page.');
  if (row.seen_at < windowBefore(at, WINDOW_ON_MS)) fail(409, 'The window on that computer is closed.');
  const data = await readJson(request, 100000);
  if (one[2] === 'look') {
    if (typeof data.offer !== 'string' || !data.offer.startsWith('v=0') || data.offer.length > 20000) fail(422, 'This browser cannot open a live look.');
    if (row.candidate_id) {
      if (!(await windowFor(db)).includes(row.candidate_id)) fail(409, WINDOW_OFF);
      await applydeskRequireEligible(db, user, row.candidate_id);
    }
    if (['queue', 'sent'].includes(row.state)) fail(409, 'This form has no page open just now.');
    const id = crypto.randomUUID();
    await batch(db, [
      stmt(db, 'DELETE FROM window_looks WHERE form_id = ? AND asked_by = ?', row.id, user.email),
      stmt(db, 'INSERT INTO window_looks (id, form_id, asked_by, asked_at, offer) VALUES (?, ?, ?, ?, ?)', id, row.id, user.email, at, data.offer),
      auditStaff(db, user, 'ApplyJet: opened a form on a computer live', row.match_id || row.form, at, true, { computer: row.agent, practice: Boolean(row.practice) })]);
    return json({ id }, 201);
  }
  if (row.match_id) fail(409, 'Answer the questions of a real role in the Apply queue.');
  if (row.state !== 'ask') fail(409, 'This form asks nothing any more.');
  const asks = new Map(jsonOr(row.asks_json, []).map((ask) => [ask.key, ask])), given = Array.isArray(data.answers) ? data.answers : [];
  if (given.length !== asks.size || new Set(given.map((answer) => answer?.key)).size !== asks.size) fail(422, 'Answer every question of the form.');
  const answers = given.map((answer) => {
    const ask = asks.get(answer?.key), text = typeof answer?.answer === 'string' ? answer.answer.replaceAll('\r\n', '\n').trim() : '';
    if (!ask || !text || text.length > 4000 || !formAnswerFits({ kind: ask.kind, options_json: JSON.stringify(ask.options) }, text)) fail(422, 'Choose one of the answers of the form: ' + (ask?.question || 'an unknown question'));
    return { key: ask.key, answer: text, keep: ask.keep && answer.keep !== false };
  });
  const [saved] = await batch(db, [
    stmt(db, "UPDATE window_forms SET answers_json = ?1 WHERE id = ?2 AND state = 'ask' AND asks_json = ?3 RETURNING id", JSON.stringify(answers), row.id, row.asks_json),
    auditStaff(db, user, 'ApplyJet: answered the questions of a practice form', row.form, at, true, { computer: row.agent, questions: answers.length })]);
  if (!saved.results?.length) fail(409, 'This form changed. Reload the page.');
  return json({ saved: answers.length });
}

// Once a day (publicCleanup): practice after a day, a real form a week after its window was last open. What happened with the role stands in the Apply queue.
const windowCleanup = (db, at) => [
  stmt(db, 'DELETE FROM window_forms WHERE seen_at < ?1 AND (practice = 1 OR seen_at < ?2) AND (pressed_at IS NULL OR seen_at < ?3)', windowBefore(at, 24 * 3600000), windowBefore(at, 7 * 24 * 3600000), windowBefore(at, 90 * 24 * 3600000)), // that Submit was pressed stays known for longer
  stmt(db, 'DELETE FROM window_looks WHERE asked_at < ?', windowBefore(at, WINDOW_LOOK_MS)),
];
