// The one screen of the ApplyJet app (dist/staff-app.js; docs/APPLYJET-APP.md): every customer with the five services, in one answer. The app asks for it again and again, on the
// computers and on the phones, so it is counted in one go and holds no long texts.
//   GET /api/staff/app[?part=now]               { at, day, news, me, computers, real, customers: [{ id, name, email, jobs, cv, linkedin, hr, people }], turn: [what waits for a person], days: [the last 14 days] }
//                                               part=now: today alone, without what was before it (days; week and score stand empty): a small part of the rows
//   GET /api/staff/app/pulse[?since=]           { id, moved, runs, computers, forms, wishes }: what the app asks every few seconds (appPulse)
//   GET /api/staff/app/list?what=&customer=     the roles behind one number of today (APP_LISTS), up to 100
// Owners and admins (staffNeed: 'ops'). What a press does goes to the addresses that Operations uses too: nothing is decided here.
const APP_CUSTOMERS = 200, APP_TURN = 80, APP_DAYS = 14, APP_ROLES = 100;
const APP_LISTS = {
  written: `v.created_at >= ?1 AND ${cvWritten('v')}`, good: `v.created_at >= ?1 AND ${cvWritten('v')} AND ${cvAtsKind('v')} = 'ats-hound' AND v.ats_score >= ${AGENT_ATS_FLOOR}`,
  decide: `q.state = 'ready-to-decide' AND m.review_cv_id IS NOT NULL AND NOT ${cvTooLow('v')}`, fill: "q.state = 'ready-to-apply'", person: "q.state = 'needs-person'",
  sent: 'EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id AND COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) = ?2)',
  cvs: "v.created_at >= date(?2, '-30 days') AND ?1 <> ''", // every version, of roles that are over as well
};
const APP_OPEN = `m.closed_at IS NULL AND m.withdrawn_at IS NULL AND ${QUEUE_SHOWN}`;
const APP_FORM_WAITS = { ask: 'ask', you: 'person', stop: 'person', ready: 'submit' }; // what "Your turn" calls a form that waits on a computer
const appSum = (when) => `COALESCE(SUM(CASE WHEN ${when} THEN 1 ELSE 0 END), 0)`;
// What the computers do just now, and which ones are there.
const APP_RUNS = "SELECT e.candidate_id AS id, e.step, e.done, e.total, e.note, COALESCE(k.label, e.agent) AS computer, e.started_at AS since FROM engine_runs e LEFT JOIN agent_keys k ON k.name = e.agent WHERE e.state = 'working' AND e.beat_at > ?1";
const APP_COMPUTERS = "SELECT name, COALESCE(label, name) AS label, holder, works, last_seen_at AS seen, next_run_at AS next, problem_json AS problem FROM agent_keys WHERE scope = 'all' AND holder IS NOT NULL AND revoked_at IS NULL ORDER BY last_seen_at DESC, name";
// stops: it may be on and still write no CV, in the words of its own window. rests: that ends by itself, an AI at its limit (until: when). Else somebody has to do something there.
const appComputers = (rows, at) => rows.map(({ problem, ...tool }) => {
  const wrong = jsonOr(problem, null);
  return { ...tool, on: Date.parse(at) - Date.parse(tool.seen || 0) < COMPUTER_ON_MINUTES * 60000, stops: computerStopped(wrong, at) ? { text: computerSentence(wrong), rests: COMPUTER_LIMITS.includes(wrong.code), until: wrong.until } : null };
});

// One small question instead of all the numbers, again and again. moved: something that a screen shows was changed after the line "since" of the activity log (live.mjs), so the app reads
// its numbers again. What a computer does just now, and whether it is on, goes straight onto the screen. forms is another word as soon as a form on a computer is another one.
// wishes: how many wait for a computer (app-wishes.mjs). The program of a computer sees that number go by, and looks at once.
async function appPulse(env, url) {
  const asked = url.searchParams.get('since') || '';
  if (!/^\d{0,15}$/.test(asked)) fail(422, 'Send since as the number of the last answer.');
  const since = asked ? Number(asked) : null, at = now(), { one, list } = readTogether(env.DB);
  const [last, lines, runs, tools, forms] = await Promise.all([
    one(LIVE_LAST), since === null ? [] : list('SELECT action FROM staff_activity WHERE id > ?1 ORDER BY id LIMIT ' + (LIVE_LINES + 1), since), list(APP_RUNS, engineLater(at, -ENGINE_SILENT_MINUTES)), list(APP_COMPUTERS),
    one('SELECT COUNT(*) AS n, MAX(state_at) AS at, SUM(answers_json IS NOT NULL) AS answered, (SELECT COUNT(*) FROM app_wishes WHERE taken_by IS NULL AND answer_json IS NULL AND asked_at > ?2) AS wishes FROM window_forms WHERE seen_at > ?1',
      windowBefore(at, WINDOW_ON_MS), engineLater(at, -WISH_MINUTES)),
  ]);
  const id = last?.id || 0;
  return json({ id, moved: since !== null && (since > id || lines.length > LIVE_LINES || lines.some(({ action }) => liveArea(action).area)), runs, computers: appComputers(tools, at), forms: [forms.n, forms.at, forms.answered].join(' '), wishes: forms.wishes });
}

async function appBoard(env, user, past) {
  const db = gatherReads(env.DB), at = now(), day = todayInDublin(Date.parse(at)), from = dublinMidnight(day), week = new Date(Date.parse(at) - 7 * 86400000).toISOString(), month = new Date(Date.parse(at) - 30 * 86400000).toISOString();
  const first = past ? accessAddDays(day, 1 - APP_DAYS) : day, before = past ? new Date(Date.parse(first + 'T00:00:00Z') - 14 * 86400000).toISOString() : from; // an application may be written down days after it was sent, and never before
  const [rows, services, shared, desk, last, roles, cvs, sent, fits, runs, orders, reports, linkedin, mails, boxes, tools, turn, answers, forms, outreach] = await Promise.all([
    all(stmt(db, `SELECT f.confirmed_text IS NOT NULL AS known, ${ENGINE_STAFF_ROW} WHERE c.id IN (SELECT candidate_id FROM applydesk_autopilot UNION SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= ?1) ORDER BY a.running IS NOT 1, name, c.id LIMIT ${APP_CUSTOMERS}`, day)),
    liveAccessByCustomer(db, day), engineSharedRow(db), applydeskSettings(db), stmt(db, LIVE_LAST).first(),
    all(stmt(db, `SELECT q.candidate_id AS id, ${appSum(`q.state = 'ready-to-decide' AND m.review_cv_id IS NOT NULL AND NOT ${cvTooLow('v')} AND NOT ${roleOut('?1')}`)} AS decide, ${appSum(`q.state = 'ready-to-decide' AND (m.review_cv_id IS NULL OR ${cvTooLow('v')}) AND NOT ${roleOut('?1')}`)} AS write, ${appSum(roleOut('?1'))} AS old,
        ${appSum(`q.state = 'ready-to-apply' AND NOT ${roleOut('?1')}`)} AS fill, ${appSum("q.state = 'needs-person'")} AS person FROM applydesk_queue q JOIN matches m ON m.id = q.match_id LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id
      WHERE q.state IN ('ready-to-decide', 'ready-to-apply', 'needs-person') AND ${APP_OPEN} GROUP BY q.candidate_id`, day)),
    all(stmt(db, `SELECT candidate_id AS id, ${appSum('created_at >= ?1')} AS today, ${appSum(`created_at >= ?1 AND ${cvAtsKind('v')} = 'ats-hound' AND ats_score >= ${AGENT_ATS_FLOOR}`)} AS good, ${appSum('created_at >= ?2')} AS week,
        CAST(ROUND(AVG(CASE WHEN ${cvAtsKind('v')} = 'ats-hound' THEN ats_score END)) AS INTEGER) AS score FROM application_cv_versions v WHERE created_at >= ?3 AND ${cvWritten('v')} GROUP BY candidate_id`, from, week, past ? month : from)),
    all(stmt(db, `SELECT m.candidate_id AS id, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS day, COUNT(*) AS n FROM applications a CROSS JOIN matches m ON m.id = a.match_id WHERE a.created_at >= ?1 GROUP BY 1, 2 HAVING day >= ?2`, before, first)),
    all(stmt(db, `SELECT candidate_id AS id, ${appSum('created_at >= ?1')} AS found, ${appSum("state <> 'suggested' AND updated_at >= ?1")} AS judged FROM job_fits WHERE updated_at >= ?1 GROUP BY +candidate_id`, from)), // "+": else the whole table is read, in the order of the customers
    all(stmt(db, APP_RUNS, engineLater(at, -ENGINE_SILENT_MINUTES))),
    all(stmt(db, "SELECT candidate_id AS id, kind, state FROM engine_orders WHERE state IN ('waiting', 'taken') AND expires_at > ?1", at)),
    all(stmt(db, 'SELECT a.candidate_id AS id, (SELECT MAX(r.finished_at) FROM applydesk_runs r WHERE r.candidate_id = a.candidate_id) AS at FROM applydesk_autopilot a')),
    linkedinBoard(db, at),
    // Each part by its own index: the table holds every email that ever went out.
    all(stmt(db, `SELECT id, SUM(today) AS today, SUM(week) AS week, SUM(planned) AS planned, SUM(answers) AS answers FROM (
        SELECT m.candidate_id AS id, m.sent_at >= ?1 AS today, 1 AS week, 0 AS planned, 0 AS answers FROM outreach_mails m WHERE m.sent_at >= ?2 AND ${OUTREACH_LEFT}
        UNION ALL SELECT m.candidate_id, 0, 0, 1, 0 FROM outreach_mails m WHERE m.candidate_id IN (SELECT candidate_id FROM customer_services WHERE service = 'hr-outreach') AND m.state IN ('planned', 'held')
        UNION ALL SELECT m.candidate_id, 0, 0, 0, 1 FROM outreach_mails m WHERE m.answer IS NOT NULL AND ${OUTREACH_WAITS}) WHERE id IS NOT NULL GROUP BY id`, from, week)),
    all(stmt(db, OUTREACH_CUSTOMER_SQL + ` WHERE c.id IN (SELECT candidate_id FROM customer_services WHERE service = 'hr-outreach' AND removed_at IS NULL AND expires_on >= ?1) LIMIT ${APP_CUSTOMERS}`, day)),
    all(stmt(db, APP_COMPUTERS)),
    // What waits for a person: first what stops a form, then the best CVs. One role stands here once.
    all(stmt(db, `SELECT q.match_id AS id, q.candidate_id AS customer, q.state, q.reason, q.note, q.state_at AS at, q.own_order AS own, m.company, m.role, m.review_cv_id AS cv, v.ats_score AS score, ${cvTooLow('v')} AS low FROM applydesk_queue q JOIN matches m ON m.id = q.match_id
        LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id WHERE (q.state = 'needs-person' OR (q.state = 'ready-to-decide' AND m.review_cv_id IS NOT NULL AND NOT ${cvTooLow('v')} AND NOT ${roleOut('?1')})) AND ${APP_OPEN}
      ORDER BY q.state <> 'needs-person', ${ownOrder('q')}, v.ats_score DESC, q.state_at LIMIT ${APP_TURN}`, day)),
    all(stmt(db, `SELECT m.id, m.candidate_id AS customer, m.company, m.answer, m.answer_at AS at, substr(m.answer_text, 1, 200) AS text FROM outreach_mails m WHERE m.candidate_id IS NOT NULL AND ${OUTREACH_WAITS} ORDER BY m.answer_at LIMIT 20`)),
    all(stmt(db, `SELECT w.match_id AS id, w.state, w.agent, w.id AS form, w.reason, w.note, w.state_at AS at FROM window_forms w WHERE w.practice = 0 AND w.state IN ('ask', 'you', 'ready', 'stop', 'work') AND w.seen_at > ?1`, windowBefore(at, WINDOW_ON_MS))),
    all(stmt(db, OUTREACH_SETTINGS_SQL)),
  ]);
  const by = (list) => new Map(list.map((row) => [row.id, row])), people = rows.filter((row) => !row.deleting), known = new Set(people.map((row) => row.id));
  const [roleOf, cvOf, fitOf, runOf, reportOf, linkedinOf, mailOf, boxOf] = [roles, cvs, fits, runs, reports, linkedin, mails, boxes].map(by), forAll = engineShared(shared?.value), sending = outreachSettingsOf(outreach);
  const formats = await cvFormatsShown(env.DB, forAll, people, turn); // of customers with more than one CV format (cv-formats.mjs)
  const sentOf = Map.groupBy(sent, (row) => row.id), orderOf = Map.groupBy(orders, (row) => row.id), monday = accessAddDays(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const customers = people.map((row) => {
    const has = new Set((services.get(row.id) || []).map(({ service }) => service)), own = engineParse(row.settingsJson), mine = sentOf.get(row.id) || [], add = (test) => mine.filter(test).reduce((sum, one) => sum + one.n, 0);
    const role = roleOf.get(row.id), cv = cvOf.get(row.id), run = runOf.get(row.id), mail = mailOf.get(row.id), box = boxOf.get(row.id);
    const hr = has.has('hr-outreach'), waits = box ? outreachCustomer(box, at) : null;
    return { id: row.id, name: row.name, email: row.email, version: engineVersion(row), any: has.size > 0,
      jobs: { has: AGENT_STAGE_SERVICES.apply.some((service) => has.has(service)), on: row.running === 1, paused: row.pausedUntil && row.pausedUntil > day ? row.pausedUntil : null, real: desk.windowFor.includes(row.id), cap: row.dailyCap,
        goal: boardDayGoal({ live: true, running: row.running === 1, cap: row.dailyCap }, row.goal || 0, forAll, own).goalDay || row.dailyCap, sent: add((one) => one.day === day), week: past ? add((one) => one.day >= monday) : null,
        found: fitOf.get(row.id)?.found || 0, judged: fitOf.get(row.id)?.judged || 0, decide: role?.decide || 0, write: role?.write || 0, old: role?.old || 0, ...engineFilter(engineMerge(forAll, own)), fill: role?.fill || 0, person: role?.person || 0,
        now: run ? { step: run.step, done: run.done, total: run.total, note: run.note, computer: run.computer, since: run.since } : null, asked: (orderOf.get(row.id) || []).some((order) => order.kind === 'run'), last: reportOf.get(row.id)?.at || null },
      cv: { facts: row.facts, known: row.known === 1, today: cv?.today || 0, good: cv?.good || 0, week: past ? cv?.week || 0 : null, score: past ? cv?.score ?? null : null, formats: formats.names.get(row.id) },
      linkedin: linkedinOf.get(row.id)?.linkedin || { has: false }, people: linkedinOf.get(row.id)?.people || { has: false },
      hr: { has: hr, on: Boolean(waits?.on), why: !hr ? '' : waits ? (!waits.on ? 'Switched off' : waits.waits || (sending.on ? '' : OUTREACH_OFF)) : 'No job mailbox is connected', today: mail?.today || 0, week: mail?.week || 0, planned: mail?.planned || 0, answers: mail?.answers || 0 } };
  });
  const formOf = by(forms.filter((form) => form.id));
  const waiting = [
    ...turn.filter((row) => known.has(row.customer)).map(({ low, ...row }) => { const form = formOf.get(row.id) || null; return { ...row, look: formats.lookOf(row.cv), kind: row.state !== 'needs-person' ? 'decide' : form?.state === 'ask' ? 'ask' : 'person', form }; }),
    // A form on a computer that asks something, shows a human check, stopped, or stands filled in: its role itself waits for nothing.
    ...forms.filter((form) => APP_FORM_WAITS[form.state] && form.id && !turn.some((row) => row.id === form.id)).map((form) => ({ kind: APP_FORM_WAITS[form.state], id: form.id, reason: form.reason, note: form.note, at: form.at, form })),
    ...customers.filter((one) => one.cv.facts === 'check' && one.jobs.has).map((one) => ({ kind: 'facts', id: 'facts:' + one.id, customer: one.id })),
    ...answers.filter((row) => known.has(row.customer)).map((row) => ({ ...row, kind: 'answer' })),
    ...customers.filter((one) => one.linkedin.next).map((one) => ({ kind: 'linkedin', id: 'linkedin:' + one.id, customer: one.id, title: one.linkedin.next })),
    ...customers.filter((one) => one.people.ready).map((one) => ({ kind: 'people', id: 'people:' + one.id, customer: one.id, count: one.people.ready })),
  ];
  // Whose form it is, in one more question and only when there is one.
  const alone = waiting.filter((one) => one.form && !one.customer);
  if (alone.length) for (const row of await all(stmt(env.DB, 'SELECT m.id, m.candidate_id AS customer, m.company, m.role, m.review_cv_id AS cv FROM matches m WHERE m.id IN (SELECT value FROM json_each(?))', JSON.stringify(alone.map((one) => one.id))))) Object.assign(alone.find((one) => one.id === row.id), row);
  const daily = Map.groupBy(sent.filter((row) => known.has(row.id)), (row) => row.day);
  return json({ at, day, news: last?.id || 0, me: { email: user.email, name: user.name || '', owner: Boolean(user.isOwner) }, real: desk.windowFor, gpt: desk.gptFor, send: desk.sendFor, ai: desk.aiFor, floor: AGENT_ATS_FLOOR, sending: sending.on,
    computers: appComputers(tools, at), customers, turn: waiting.filter((one) => known.has(one.customer)),
    days: !past ? undefined : Array.from({ length: APP_DAYS }, (_, index) => { const one = accessAddDays(first, index); return { day: one, sent: (daily.get(one) || []).reduce((sum, row) => sum + row.n, 0), by: Object.fromEntries((daily.get(one) || []).map((row) => [row.id, row.n])) }; }) });
}

async function appList(env, url) {
  const what = url.searchParams.get('what') || '', customer = field(url.searchParams.get('customer'), 'Customer', 200), day = todayInDublin();
  if (!Object.hasOwn(APP_LISTS, what)) fail(422, 'Choose a list: ' + Object.keys(APP_LISTS).join(', ') + '.');
  if (what === 'cvs' && !customer) fail(422, 'Choose a customer.');
  const all_ = ['sent', 'cvs', 'written', 'good'].includes(what), cv = ['written', 'good', 'cvs'].includes(what) ? 'JOIN application_cv_versions v ON v.match_id = m.id' : 'LEFT JOIN application_cv_versions v ON v.id = m.review_cv_id';
  const rows = await all(stmt(env.DB, `SELECT m.id, m.candidate_id AS customer, COALESCE(${CUSTOMER_NAME}, c.email) AS name, m.company, m.role, q.state, v.id AS cv, v.ats_score AS score, v.created_at AS at FROM matches m JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS}
    ${all_ ? 'LEFT JOIN' : 'JOIN'} applydesk_queue q ON q.match_id = m.id ${cv} WHERE ${APP_LISTS[what]} ${all_ ? '' : 'AND ' + APP_OPEN} AND (?1 <> '' AND ?2 <> '') AND (?3 = '' OR m.candidate_id = ?3) ORDER BY ${what === 'cvs' ? 'v.created_at DESC' : 'v.ats_score DESC'}, m.created_at DESC LIMIT ${APP_ROLES}`,
  dublinMidnight(day), day, customer)), { lookOf } = await cvFormatsListed(env.DB, rows);
  return json({ what, roles: rows.map((row) => ({ ...row, look: lookOf(row.cv) })) });
}

async function appBoardRoute(request, env, url, user) {
  const [, what] = url.pathname.match(/^\/api\/staff\/app(\/list|\/pulse|)$/) || [];
  if (what === undefined) return null;
  if (request.method !== 'GET') fail(405, 'Use GET.');
  return what === '/list' ? appList(env, url) : what === '/pulse' ? appPulse(env, url) : appBoard(env, user, url.searchParams.get('part') !== 'now');
}
