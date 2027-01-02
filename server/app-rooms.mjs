// The rooms of the ApplyJet app (dist/staff-app-rooms.js; docs/APPLYJET-APP.md, "Rooms"): the way of every job of every customer, from found to sent, and the rules of the doors
// between the rooms. "a page where jobs been scraped with respective customer and resumes are being prepared with respective jd and high ats, where i can setup how many needs to
// apply, daily goal, and moved to next room to apply jobs, and then if human verification needed we get notified" (Deepak, 31 December 2026).
//   GET /api/staff/app/rooms[?customer=]   { mark, at, day, floor, goals, customer, customers: [{ id, name, on, paused, goal, sent, line, pass, jobs, real, facts, now }], rooms: { found, cv, apply, you, sent: { count, cards } } }
//       &mark=     the mark of the answer the page has: { same, mark, now } while nothing happened since, which costs a few rows. The page asks every few seconds, all day
//       &words=1   { words: { role: { kind, text } } } too: why a role has no CV yet, as the last run said. It reads much more, so the page asks for it now and then only
//   PUT /api/staff/app/rooms               { customers: [ids], goal?, pass?: 'auto' | 'person', jobs?: 'add' | 'suggest', and the job filter, days?: how old a job may be, fit?: the lowest fit, only?, never?: words of a title } -> { changed, refused, passed }
//                                          { again: role } -> { id }: "Fill in again", its form begins anew on the next computer that is free
// Owners and admins (staffNeed: 'ops'). The rooms, by where a role stands:
//   found   suggested jobs (job_fits), and roles on the list that wait for their CV         cv      the CV is being written, or it is there and waits at the door
//   apply   approved: its form waits for its turn or is being filled in                     you     a person is needed: a human check, a question, Submit, or a job site such as LinkedIn
//   sent    today's applications
// The doors: found -> cv is the setting "Jobs found" (gh.jobs), cv -> apply is "CV to form" (gh.pass). By itself goes only a CV of 85 or more on ATS Hound, of a customer who is
// switched on, whose jobs are those of the confirmed facts, and only as many as the goal of the day still needs. Of a customer with more than one CV format only number 1 goes (cv-formats.mjs). Submit is always a person's. Every card carries the ids of its own customer, role and CV, read in one question.
const ROOM_NAMES = ['found', 'cv', 'apply', 'you', 'sent'], ROOM_CARDS = 40, ROOM_EACH = 8, ROOM_ONE = 80; // the most cards of a room, of each customer in it, and in the view of one customer
const ROOM_READ = 12, ROOM_ROWS = 1200, ROOM_SUGGESTED = 5, ROOM_NEW_MINUTES = 5; // read for each customer and part; at the latest after so many minutes everything is read again
const ROOM_BEST = 50, ROOM_PASS_MOST = 100, ROOM_GOALS = ENGINE_DAY_GOALS.filter((goal) => goal <= 20); // the door: the best CVs it looks at for each customer, and the most that go in one call
const ROOM_FROM = (at) => new Date(Date.parse(at) - 3 * 86400000).toISOString(); // an application may be written down a day or two after it was sent; and see roomWay
// Whose jobs stand here: a live service that covers applying, and no wish to be deleted. ?1 is today.
const ROOM_PEOPLE = `SELECT s.candidate_id FROM customer_services s WHERE s.service IN ('${AGENT_STAGE_SERVICES.apply.join("', '")}') AND s.removed_at IS NULL AND s.expires_on >= ?1
  AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = s.candidate_id)`;
const ROOM_OPEN = `${APP_OPEN} AND m.decision <> 'declined' AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = q.match_id)`;
const ROOM_CV = 'application_cv_versions v ON v.id = m.review_cv_id AND v.candidate_id = q.candidate_id AND v.match_id = q.match_id'; // its own CV, never one of another role or customer
const ROOM_GOOD = `COALESCE(${cvAtsKind('v')} = 'ats-hound' AND ${atsEnough('v')} AND v.facts_wrong IS NULL, 0)`;
const ROOM_HAND = `(COALESCE(q.route, '') = 'job-board' OR ${BOARD_LINKS})`; // a person applies there
const roomForm = (when) => `EXISTS (SELECT 1 FROM window_forms w WHERE w.match_id = q.match_id AND w.practice = 0 AND ${when})`;
const ROOM_STOPPED = roomForm("w.state IN ('paused', 'stop', 'sent')"); // as in WINDOW_GO (window-link.mjs): such a form does not begin again by itself
// Why a good CV does not go by itself: somebody has the role in hand, it needs a person, it looks like a role we had before, a new version of it is ordered, or nobody can say that its jobs are those of the
// facts: nobody confirmed any, or it is older than they are and its words are not kept (cvFactsMark). cutoff: a take older than this is over.
const roomWaits = (cutoff) => `CASE WHEN q.taken_by IS NOT NULL AND q.taken_at > ${cutoff} THEN 'held' WHEN q.reason IS NOT NULL THEN 'person' WHEN q.note LIKE 'Looks like a duplicate%' THEN 'twice'
  WHEN EXISTS (SELECT 1 FROM engine_orders n WHERE n.candidate_id = q.candidate_id AND n.kind IN ('cv', 'edit') AND n.match_id = q.match_id AND n.state IN ('waiting', 'taken')) THEN 'new'
  WHEN NOT EXISTS (SELECT 1 FROM customer_facts f WHERE f.candidate_id = q.candidate_id AND f.confirmed_text IS NOT NULL AND (f.confirmed_at <= v.created_at OR EXISTS (SELECT 1 FROM cv_papers p WHERE p.version_id = v.id AND p.source_text IS NOT NULL))) THEN 'facts' END`;
// What is on its way to an employer, for each customer: approved, with a CV that may go. A role whose form begins by itself counts until it is sent. One that a person has to do (a job site, a question,
// a form that was stopped) counts for three days after it was approved: else one that everybody forgot would hold a place for ever. The page and the door count with this.
const roomWay = (who, from) => `SELECT q.candidate_id AS customer, COUNT(*) AS n FROM applydesk_queue q JOIN matches m ON m.id = q.match_id AND m.candidate_id = q.candidate_id JOIN ${ROOM_CV}
  WHERE q.candidate_id IN (${who}) AND q.state IN ('ready-to-apply', 'needs-person', 'waiting-customer') AND ${ROOM_OPEN} AND NOT ${cvTooLow('v')}
    AND ((q.state = 'ready-to-apply' AND ${ROOM_GOOD} AND NOT ${ROOM_HAND} AND NOT ${ROOM_STOPPED}) OR COALESCE(q.decided_at, q.state_at) >= ${from}) GROUP BY q.candidate_id`;
const roomSent = (from, day) => `applications a JOIN matches m ON m.id = a.match_id WHERE a.created_at >= ${from} AND COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) = ${day}`;
const roomGoal = (row, forAll) => boardDayGoal({ live: true, running: row.running === 1, cap: row.dailyCap }, row.goal || 0, forAll, engineParse(row.settingsJson)).goalDay || row.dailyCap;

// What tells that something happened, in a few rows: the newest line of the log, the newest role of every open state, the newest CV. With the runs and the open forms it makes the mark.
const ROOM_NEWS = `SELECT (${LIVE_LAST}) AS log, (SELECT MAX(created_at) FROM application_cv_versions) AS cv, ${QUEUE_OPEN.map((state, n) => `(SELECT MAX(state_at) FROM applydesk_queue WHERE state = '${state}') AS s${n}`).join(', ')}`;
async function roomNews(db, at, day, only) {
  const [news, runs, forms] = await Promise.all([stmt(db, ROOM_NEWS).first(), all(stmt(db, APP_RUNS + ' ORDER BY e.candidate_id, e.started_at', engineLater(at, -ENGINE_SILENT_MINUTES))),
    // A role may stand open on two computers: the one that works on it counts, so it comes last.
    all(stmt(db, `SELECT w.match_id AS id, w.id AS form, w.agent, CASE WHEN w.state = 'ask' AND NOT EXISTS (SELECT 1 FROM form_questions f WHERE f.match_id = w.match_id AND f.answered_at IS NULL) THEN 'answered' ELSE w.state END AS state, w.reason, w.note, w.state_at AS at,
        COALESCE(w.told_at, w.mailed_at) AS told FROM window_forms w WHERE w.practice = 0 AND w.state <> 'sent' AND w.seen_at > ?1
      ORDER BY w.state IN ('queue', 'paused', 'stop') DESC, w.state_at, w.id`, windowBefore(at, WINDOW_ON_MS)))]);
  const seen = [only, day, Math.floor(Date.parse(at) / 60000 / ROOM_NEW_MINUTES), news, runs.map((run) => [run.id, run.note, run.computer]), forms];
  return { runs, forms, mark: (await serviceHex(jobEncoder.encode(JSON.stringify(seen)))).slice(0, 16) };
}

// Where a role stands, and what kind of card it is there (the words of the kinds: SAYS in dist/staff-app-rooms.js).
function roomOf(row, form, run, real) {
  if (form) return [['queue', 'work', 'paused', 'answered'].includes(form.state) ? 'apply' : 'you', form.state]; // answered: its questions have their answers, and it goes on by itself
  if (row.state === 'needs-person') return ['you', 'person'];
  if (row.state === 'waiting-customer') return ['you', 'customer'];
  if (row.state === 'ready-to-decide') {
    if (run) return ['cv', 'now'];
    if (!row.cv) return row.reason ? ['you', 'person'] : ['found', 'next'];
    return row.good ? row.over ? ['you', 'over'] : ['cv', 'good'] : ['cv', row.low ? 'low' : 'read'];
  }
  // Approved. A form begins by itself only on an employer's own page, with a CV of 85 or more, and not after somebody stopped it.
  if (row.hand) return ['you', 'hand'];
  if (!row.cv) return ['cv', 'cv'];
  if (row.low) return ['cv', 'low'];
  return row.stopped || !row.good ? ['you', 'stopped'] : ['apply', real ? 'turn' : 'off'];
}
const ROOM_FIRST = { now: 0, good: 1, next: 0, work: 0, answered: 0, queue: 1, paused: 1, turn: 2, off: 3, ready: 0, you: 0, ask: 0, stop: 1, person: 1, over: 2, stopped: 2, customer: 3, hand: 3 }, ROOM_LAST = 2;

// What a computer has in hand keeps its place at the top, whatever somebody puts first: 0. Everything else may be put in an order: 1.
const roomBusy = (room, card) => (card.kind === 'now' || (room === 'apply' && card.form) ? 0 : 1);

async function appRooms(env, url) {
  const db = gatherReads(env.DB), at = now(), day = todayInDublin(Date.parse(at)), only = field(url.searchParams.get('customer'), 'Customer', 200) || '', mark = url.searchParams.get('mark'), words = url.searchParams.get('words') === '1';
  if (mark && !words) {
    const news = await roomNews(db, at, day, only);
    if (news.mark === mark) return json({ same: true, mark, now: Object.fromEntries(news.runs.map(({ id, step, done, total }) => [id, { step, done, total }])) });
  }
  const from = ROOM_FROM(at), read = only ? ROOM_ONE : ROOM_READ;
  const [news, rows, shared, desk, open, line, sent, suggested, orders, lands] = await Promise.all([roomNews(db, at, day, only),
    all(stmt(db, `SELECT ${ENGINE_STAFF_ROW} WHERE c.id IN (${ROOM_PEOPLE}) ORDER BY a.running IS NOT 1, name, c.id LIMIT ${APP_CUSTOMERS}`, day)), engineSharedRow(db), applydeskSettings(db),
    // Every open role is counted by its customer and its part of the way (many), and the first ones of each are read (n): first what a computer has in hand, then the best CV or the best fit.
    all(stmt(db, `SELECT r.*, CASE WHEN r.state = 'ready-to-decide' THEN d.ats_missing_json END AS missing, CASE WHEN json_valid(d.ats_detail_json) THEN json_array_length(d.ats_detail_json, '$.matched') END AS matched, o.updated_at AS openCheckedAt
      FROM (SELECT p.*, ROW_NUMBER() OVER (PARTITION BY p.customer, p.part ORDER BY p.live DESC, p.running DESC, ${ownOrder('p')}, CASE WHEN p.part IN ('found', 'cv') THEN -COALESCE(p.score, p.fit, 0) END, p.at, p.id) AS n, COUNT(*) OVER (PARTITION BY p.customer, p.part) AS many
        FROM (SELECT x.*, CASE WHEN x.live THEN 'apply' WHEN x.old AND NOT x.running THEN 'old' WHEN x.state = 'ready-to-decide' THEN CASE WHEN x.cv IS NOT NULL THEN 'cv' WHEN x.reason IS NOT NULL THEN 'you' ELSE 'found' END WHEN x.state <> 'ready-to-apply' OR x.board THEN 'you'
              WHEN x.cv IS NULL OR x.low THEN 'cv' WHEN x.stopped OR NOT x.good THEN 'you' ELSE 'apply' END AS part
          FROM (SELECT q.match_id AS id, q.candidate_id AS customer, q.state, q.reason, q.note, q.state_at AS at, q.own_order, q.route, m.company, m.role, m.location AS place, m.url, CASE WHEN json_valid(m.fit_json) THEN m.fit_json ->> 'score' END AS fit,
              v.id AS cv, v.created_at AS cvAt, CASE WHEN ${cvAtsKind('v')} = 'ats-hound' THEN v.ats_score END AS score, ${ROOM_GOOD} AS good, ${cvTooLow('v')} AS low, v.facts_wrong AS wrong, ${ROOM_HAND} AS board, ${roomWaits('?4')} AS waits, ${ROOM_STOPPED} AS stopped,
              ${roomForm("w.state <> 'sent' AND w.seen_at > ?5")} AS live, EXISTS (SELECT 1 FROM engine_runs e WHERE e.candidate_id = q.candidate_id AND e.state = 'working' AND e.note = m.company || ', ' || m.role) AS running, ${roleOut('?1')} AS old
            FROM applydesk_queue q JOIN matches m ON m.id = q.match_id AND m.candidate_id = q.candidate_id LEFT JOIN ${ROOM_CV}
            WHERE q.state IN ('${QUEUE_OPEN.join("', '")}') AND q.candidate_id IN (${ROOM_PEOPLE}) AND (?2 = '' OR q.candidate_id = ?2) AND ${ROOM_OPEN}) x) p) r
      LEFT JOIN application_cv_versions d ON d.id = r.cv LEFT JOIN automation_state o ON o.key = 'applydesk-open:' || r.id WHERE r.n <= ?3 ORDER BY r.n, r.customer, r.part LIMIT ${ROOM_ROWS}`, day, only, read, takeCutoff(), windowBefore(at, WINDOW_ON_MS))),
    all(stmt(db, roomWay(ROOM_PEOPLE, '?2'), day, from)),
    all(stmt(db, `SELECT * FROM (SELECT m.id, m.candidate_id AS customer, m.company, m.role, m.location AS place, m.url, a.created_at AS at, v.id AS cv, CASE WHEN ${cvAtsKind('v')} = 'ats-hound' THEN v.ats_score END AS score,
        ROW_NUMBER() OVER (PARTITION BY m.candidate_id ORDER BY a.created_at DESC, m.id) AS n, COUNT(*) OVER (PARTITION BY m.candidate_id) AS many
      FROM applications a JOIN matches m ON m.id = a.match_id LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id AND v.candidate_id = m.candidate_id AND v.match_id = m.id
      WHERE a.created_at >= ?1 AND COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) = ?2) WHERE n <= ?3 ORDER BY at DESC, id LIMIT ${ROOM_ROWS}`, from, day, read)),
    // The best of each customer only, by the index: hundreds may be suggested.
    all(stmt(db, `SELECT f.candidate_id AS customer, f.job_id AS job, f.own_order, f.score AS fit, f.created_at AS at, j.title AS role, j.company, j.place, j.url FROM candidates c CROSS JOIN job_fits f ON f.candidate_id = c.id AND f.job_id IN (SELECT x.job_id FROM job_fits x WHERE x.candidate_id = c.id AND x.state = 'suggested' ORDER BY ${ownOrder('x')}, x.score DESC LIMIT ${ROOM_SUGGESTED})
      JOIN job_finds j ON j.id = f.job_id WHERE c.id IN (${ROOM_PEOPLE}) AND (?2 = '' OR c.id = ?2) AND f.state = 'suggested' AND j.status = 'open' AND j.shelf IS NULL ORDER BY ${ownOrder('f')}, f.score DESC, f.job_id LIMIT ${ROOM_ROWS}`, day, only)),
    all(stmt(db, "SELECT match_id AS id FROM engine_orders WHERE kind = 'cv' AND state IN ('waiting', 'taken') AND expires_at > ?1", at)),
    // Where each of them looks for work, in the words of their form.
    all(stmt(db, `SELECT a.candidate_id AS id, CASE WHEN json_valid(a.profile_json) THEN a.profile_json ->> 'locations' END AS places, CASE WHEN json_valid(a.profile_json) THEN json_array_length(a.profile_json, '$.more') END AS more FROM application_permissions a WHERE a.candidate_id IN (${ROOM_PEOPLE})`, day)),
  ]);
  const landOf = new Map(lands.map((row) => [row.id, row]));
  const forAll = engineShared(shared?.value), known = new Set(rows.map((row) => row.id)), mine = open.filter((row) => known.has(row.customer)), { list } = readTogether(env.DB);
  // Two questions about the roles just read: did Scrape Studio see the advert of a finished CV closed, and why has a role no CV yet. "2 are open at this employer" goes through all roles of a customer, so only when one is chosen.
  const good = mine.filter((row) => row.state === 'ready-to-decide' && row.good).map((row) => ({ matchId: row.id, jobUrl: row.url, openCheckedAt: row.openCheckedAt }));
  const none = words ? mine.filter((row) => row.state === 'ready-to-decide' && !row.cv && row.part !== 'old').map((row) => ({ matchId: row.id, candidateId: row.customer, company: row.company })) : [];
  const [over, left, full, formats] = await Promise.all([queueAdvertsClosed(list, good), queueLeft(list, none), only ? employerFull(list, none) : new Map(), cvFormatsShown(env.DB, forAll, rows, mine)]);

  const runOf = new Map(news.runs.map((run) => [run.id, run])), formOf = new Map(news.forms.map((form) => [form.id, form])), asked = new Set(orders.map((order) => order.id)), told = new Map();
  const rooms = Object.fromEntries(ROOM_NAMES.map((room) => [room, { count: 0, cards: [] }]));
  const put = (room, kind, { id, customer, company, role, place, at: since, fit = null, cv = null, score = null, note = null, reason = null, own_order: own = null }, more = {}) => rooms[room].cards.push({ id, customer, kind, company, role, place, at: since, fit, cv, score, note, reason, own, ...more });
  const oldOf = new Map(); // roles that the job filter leaves out are counted and stand in no room
  for (const { part, n, many, url: link, route, missing, matched, cvAt, state, waits, old, ...row } of mine) {
    if (part === 'old') { if (n === 1) oldOf.set(row.customer, many); continue; }
    const form = formOf.get(row.id), run = runOf.get(row.customer), hand = applydeskIsBoard(route, link), short = missing ? jsonOr(missing, []) : [];
    // The words a run says about the role in hand are exactly the employer and the job (run.py: "{company}, {role}").
    const inHand = run?.note && state === 'ready-to-decide' && !told.has(row.customer) && run.note === engineLine(row.company + ', ' + row.role, 200) ? run : null;
    const [room, kind] = roomOf({ ...row, state, hand, over: over.has(row.id) }, form, inHand, desk.windowFor.includes(row.customer));
    if (inHand && kind === 'now') told.set(row.customer, row.id);
    // Counted by the database, and put right for what only the open forms and the runs know.
    if (n === 1) rooms[part].count += many;
    rooms[part].count -= 1;
    rooms[room].count += 1;
    put(room, kind, { ...row, at: form?.at || (room === 'cv' && cvAt) || row.at, ...(form ? { reason: form.reason, note: form.note } : {}) }, { matched: matched || 0, missing: short.length ? short.slice(0, 4) : undefined, lacks: short.length || undefined, wrong: row.wrong || undefined, hand: hand || undefined, url: link,
      look: formats.lookOf(row.cv), waits: kind === 'good' ? waits || (formats.held(row.customer, row.cv) ? 'format' : undefined) : undefined, approved: state !== 'ready-to-decide' || undefined, asked: asked.has(row.id) || undefined,
      ...(form ? { form: { form: form.form, agent: form.agent, state: form.state }, told: form.told || undefined } : {}), ...(kind === 'now' ? { now: { step: run.step, done: run.done, total: run.total, since: run.since } } : {}) });
  }
  for (const { job, url: advert, ...row } of suggested) if (known.has(row.customer)) { rooms.found.count += 1; put('found', 'suggested', { ...row, id: 'job:' + job + ':' + row.customer }, { job, url: advert }); }
  for (const row of sent) if (known.has(row.customer) && (!only || row.customer === only)) { if (row.n === 1) rooms.sent.count += row.many; put('sent', 'sent', row, { url: row.url }); }
  for (const name of ROOM_NAMES) {
    const room = rooms[name], best = ['found', 'cv'].includes(name), taken = new Map();
    // What is happening now stands first; then what somebody put in an order by hand; then the best CV or fit, or whoever waits longest. The same news always comes in the same order.
    if (name !== 'sent') room.cards.sort((a, b) => roomBusy(name, a) - roomBusy(name, b) || (a.own === null) - (b.own === null) || a.own - b.own || (ROOM_FIRST[a.kind] ?? ROOM_LAST) - (ROOM_FIRST[b.kind] ?? ROOM_LAST) || (best ? (b.score ?? b.fit ?? 0) - (a.score ?? a.fit ?? 0) : 0) || (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
    // Nobody fills a room alone: the first card of everybody, then the second, up to a few of each. All of them when one customer is chosen.
    room.cards = room.cards.map((card, place) => ({ card, place, turn: taken.set(card.customer, (taken.get(card.customer) || 0) + 1).get(card.customer) })).filter(({ turn }) => turn <= (only ? ROOM_ONE : ROOM_EACH))
      .sort((a, b) => a.turn - b.turn || a.place - b.place).slice(0, only ? ROOM_ONE : ROOM_CARDS).sort((a, b) => a.place - b.place).map(({ card }) => card);
  }
  const lineOf = new Map(line.map((row) => [row.customer, row.n])), sentOf = new Map(sent.map((row) => [row.customer, row.many]));
  return json({ mark: news.mark, at, day, floor: AGENT_ATS_FLOOR, goals: ROOM_GOALS, customer: only || null, rooms, words: words ? Object.fromEntries([...left].filter(([, one]) => one.kind !== 'asked').concat([...full].map(([id, text]) => [id, { kind: 'full', text }]))) : undefined,
    customers: rows.map((row) => {
      const mine = engineParse(row.settingsJson), own = engineMerge(forAll, mine), run = runOf.get(row.id);
      return { id: row.id, name: row.name, floor: atsFloorOf(mine), on: row.running === 1, paused: row.pausedUntil && row.pausedUntil > day ? row.pausedUntil : null, goal: roomGoal(row, forAll), sent: sentOf.get(row.id) || 0, line: lineOf.get(row.id) || 0,
        pass: own['gh.pass'], jobs: own['gh.jobs'], ...engineFilter(own), old: oldOf.get(row.id) || 0, places: landOf.get(row.id)?.places || '', more: landOf.get(row.id)?.more || 0, real: desk.windowFor.includes(row.id), facts: row.facts, now: run ? { step: run.step, done: run.done, total: run.total, note: run.note, role: told.get(row.id) || null, computer: run.computer, since: run.since } : null };
    }) });
}

// ---------- The door from the CV to the form ----------
// For every customer whose CVs go on by themselves: the best ones, until what is sent today and what is on its way make the goal of the day. Asked at every sign of life of a computer
// (engineBeat, 1,440 times a day) and after a rule was changed. So it begins with the customers whose door is open and what they still need; mostly that is nothing, and no role is read.
// The last question and the answer are one: how many of a customer are on their way is counted again in the statement that approves, so two calls at the same moment never go over the goal.
async function roomsPass(env, at = now()) {
  const db = gatherReads(env.DB), { list } = readTogether(db), day = todayInDublin(Date.parse(at)), from = ROOM_FROM(at), cutoff = takeCutoff();
  const door = `applydesk_autopilot a LEFT JOIN engine_settings e ON e.candidate_id = a.candidate_id LEFT JOIN crm_settings g ON g.key = 'engine' LEFT JOIN candidate_search_preferences sp ON sp.candidate_id = a.candidate_id
    WHERE a.running = 1 AND (a.paused_until IS NULL OR a.paused_until <= ?1) AND COALESCE(e.settings_json ->> '$."gh.pass"', g.value ->> '$.customer."gh.pass"') = 'auto'`;
  const way = (who) => `SELECT customer, SUM(n) AS n FROM (${roomWay(who, '?2')} UNION ALL SELECT m.candidate_id AS customer, COUNT(*) AS n FROM ${roomSent('?2', '?1')} GROUP BY m.candidate_id) GROUP BY customer`;
  const [people, ways, shared] = await Promise.all([list(`SELECT a.candidate_id AS id, a.running, a.daily_cap AS dailyCap, sp.weekly_goal AS goal, e.settings_json AS settingsJson FROM ${door}`, day), list(way(`SELECT a.candidate_id FROM ${door}`), day, from), engineSharedRow(db)]);
  const wayOf = new Map(ways.map((row) => [row.customer, row.n])), forAll = engineShared(shared?.value), goalOf = new Map(people.map((row) => [row.id, roomGoal(row, forAll)]).filter(([id, goal]) => goal > (wayOf.get(id) || 0)));
  if (!goalOf.size) return [];
  // With more than one CV format only number 1 goes by itself. A CV in another one stays for a person, who reads it and takes the format they like.
  const firsts = await cvFirstLooks(env.DB, forAll, people.filter((row) => goalOf.has(row.id))), open = JSON.stringify([...goalOf.keys()].map((id) => ({ id, look: firsts.get(id) })));
  // A role that somebody holds, that looks like a duplicate or that has a reason why a person is needed stays for a person. One on a job site goes last: there a person applies.
  const free = `q.state = 'ready-to-decide' AND m.decision = 'pending' AND ${ROOM_GOOD} AND ${roomWaits('?2')} IS NULL AND ${ROOM_OPEN} AND NOT ${roleOut('?3')}`; // nor one that the job filter leaves out
  const [best, may] = await Promise.all([list(`SELECT * FROM (SELECT q.match_id AS matchId, q.candidate_id AS customer, v.id AS cv, m.url AS jobUrl, o.updated_at AS openCheckedAt, ROW_NUMBER() OVER (PARTITION BY q.candidate_id ORDER BY ${ROOM_HAND}, ${ownOrder('q')}, v.ats_score DESC, q.state_at, q.match_id) AS n
      FROM json_each(?1) w CROSS JOIN applydesk_queue q ON q.candidate_id = w.value ->> 'id' JOIN matches m ON m.id = q.match_id AND m.candidate_id = q.candidate_id JOIN ${ROOM_CV} LEFT JOIN automation_state o ON o.key = 'applydesk-open:' || q.match_id
      WHERE ${free} AND (w.value ->> 'look' IS NULL OR ${cvLookSql('v')} IN ('', w.value ->> 'look'))) WHERE n <= ${ROOM_BEST} ORDER BY n, customer`, open, cutoff, day), applydeskEligibleFor(db, [...goalOf.keys()])]);
  if (!best.length) return [];
  const closed = await queueAdvertsClosed(list, best), asked = [];
  for (const { matchId, customer, cv } of best) {
    const goal = goalOf.get(customer);
    if (asked.length < ROOM_PASS_MOST && may.get(customer)?.ok && !closed.has(matchId) && asked.filter((one) => one.customer === customer).length + (wayOf.get(customer) || 0) < goal) asked.push({ id: matchId, customer, goal, cv: firsts.has(customer) ? cv : undefined, track: trackingId(at) }); // cv: the version that was looked at, when its format counts
  }
  if (!asked.length) return [];
  const roles = JSON.stringify(asked), system = applydeskSystem(), won = "m.decision = 'approved' AND m.decided_at = ?2";
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `UPDATE matches SET decision = 'approved', decided_at = ?4 WHERE decision = 'pending' AND closed_at IS NULL AND id IN (SELECT g.id FROM (SELECT q.match_id AS id, q.candidate_id AS customer, w.value ->> 'goal' AS goal, ROW_NUMBER() OVER (PARTITION BY q.candidate_id ORDER BY w.key) AS n
        FROM json_each(?3) w CROSS JOIN applydesk_queue q ON q.match_id = w.value ->> 'id' JOIN matches m ON m.id = q.match_id AND m.candidate_id = q.candidate_id JOIN ${ROOM_CV} WHERE ${free.replaceAll('?2', '?5').replaceAll('?3', '?1')} AND v.id = COALESCE(w.value ->> 'cv', v.id)) g
      LEFT JOIN (${way("SELECT value ->> 'customer' FROM json_each(?3)")}) l ON l.customer = g.customer WHERE g.n + COALESCE(l.n, 0) <= g.goal) RETURNING id, candidate_id AS customer`, day, from, roles, at, cutoff),
    stmt(env.DB, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
      SELECT w.value ->> 'track', 'agent', ?3, ?4, 'ApplyJet team rule approved a role', q.candidate_id, ?2, q.candidate_id, json_object('role', q.match_id) FROM json_each(?1) w JOIN applydesk_queue q ON q.match_id = w.value ->> 'id' AND q.state = 'ready-to-decide' JOIN matches m ON m.id = q.match_id WHERE ${won}`, roles, at, system.id, system.email),
    stmt(env.DB, `UPDATE applydesk_queue SET state = 'ready-to-apply', decided_by = ?3, decided_at = ?2, state_at = ?2, updated_at = ?2 WHERE state = 'ready-to-decide' AND match_id IN (SELECT value ->> 'id' FROM json_each(?1))
      AND EXISTS (SELECT 1 FROM matches m WHERE m.id = applydesk_queue.match_id AND ${won})`, roles, at, system.email),
  ]);
  return saved.results || [];
}

// ---------- The rules of the doors ----------
async function roomsSet(request, env, user) {
  const { customers, goal, pass, jobs, days, fit, only, never, again, order, best } = await readJson(request, 40000);
  if (order !== undefined || best !== undefined) return roomsOrder(env, user, order, best);
  if (again !== undefined) return roomsAgain(env, user, again);
  if (!Array.isArray(customers) || !customers.length || customers.length > APP_CUSTOMERS || customers.some((id) => typeof id !== 'string' || !id)) fail(422, 'Choose 1 to ' + APP_CUSTOMERS + ' customers.');
  if (goal !== undefined && !ROOM_GOALS.includes(goal)) fail(422, 'Choose a goal: ' + ROOM_GOALS.join(', ') + '.');
  if (pass !== undefined && !['auto', 'person'].includes(pass)) fail(422, 'Choose auto or person.');
  if (jobs !== undefined && !['add', 'suggest'].includes(jobs)) fail(422, 'Choose add or suggest.');
  if (days !== undefined && !ENGINE_JOB_DAYS.includes(days)) fail(422, 'Choose how old a job may be: ' + ENGINE_JOB_DAYS.join(', ') + ' days.');
  const filter = Object.entries({ 'gh.job_days': days, 'schedule.min_fit': fit, 'gh.title_only': only, 'gh.title_never': never }).filter(([, value]) => value !== undefined);
  for (const [key, value] of filter) if (engineValue(ENGINE_BY_KEY.get(key), value) === undefined) fail(422, engineRefusal(ENGINE_BY_KEY.get(key)));
  const settings = { ...Object.fromEntries(filter), ...(goal === undefined ? {} : { 'gh.day_goal': goal }), ...(pass === undefined ? {} : { 'gh.pass': pass }), ...(jobs === undefined ? {} : { 'gh.jobs': jobs }) };
  if (!Object.keys(settings).length) fail(422, 'Nothing to change.');
  const ids = [...new Set(customers)], rows = await engineRowsOf(env.DB, ids), byId = new Map(rows.map((row) => [row.id, row]));
  const asked = (wanted) => wanted.map((id) => ({ id, settingsVersion: byId.get(id)?.settingsVersion ?? 0, switchVersion: byId.get(id)?.switchVersion ?? 0 }));
  const done = await engineApply(env, user, asked(ids), { kind: 'settings', value: settings });
  // As many CVs a day as applications, at least: else the goal could never be reached.
  const small = goal === undefined ? [] : rows.filter((row) => !row.deleting && row.dailyCap < goal).map((row) => row.id), more = small.length ? await engineApply(env, user, asked(small), { kind: 'dailyCap', value: goal }) : { refused: [] };
  // What was suggested and is outside the filter now goes at once. The next look at the jobs found (jobsFillTick) fills the place, and brings back what fits again.
  if (filter.length) await stmt(env.DB, `DELETE FROM job_fits WHERE state = 'suggested' AND candidate_id IN (SELECT value FROM json_each(?1)) AND (score < ${engineMinFit('job_fits.candidate_id')}
    OR EXISTS (SELECT 1 FROM job_finds j WHERE j.id = job_fits.job_id AND (j.fresh_on < date(?2, '-' || ${engineJobDays('job_fits.candidate_id')} || ' days') OR ${engineTitleOut('j.title', 'job_fits.candidate_id')})))`, JSON.stringify(ids), todayInDublin()).run();
  // The filter moves no CV that is written.
  const passed = goal === undefined && pass === undefined && jobs === undefined ? [] : await roomsPass(env);
  return json({ changed: done.changed, refused: [...done.refused, ...more.refused].filter((one) => one.code !== 'same'), passed: passed.length });
}

// An order of the team's own. order: the cards of a room from the top down to the last one that has a place by hand; they become 1, 2, 3, and what had a place further down stays behind them.
// best: the cards that go back to "the best first", and with them every other one of the same customers in the same room that the page does not show. A card is a role, or "job:<number>:<customer>".
const ROOM_ORDER_MOST = 400;
async function roomsOrder(env, user, order, best) {
  const db = env.DB, ids = order ?? best, at = now();
  if (order !== undefined && best !== undefined) fail(422, 'Send order or best.');
  if (!Array.isArray(ids) || !ids.length || ids.length > ROOM_ORDER_MOST || ids.some((id) => typeof id !== 'string' || !id || id.length > 300)) fail(422, 'Choose 1 to ' + ROOM_ORDER_MOST + ' cards.');
  const cards = [...new Set(ids)].map((id, n) => { const job = /^job:(\d+):(.+)$/.exec(id); return job ? { n: n + 1, job: Number(job[1]), customer: job[2] } : { n: n + 1, id }; }), list = JSON.stringify(cards);
  // Both kinds in one list, each with its customer, its room and its place now. Only what is open.
  const all_ = `SELECT q.match_id AS id, NULL AS job, q.candidate_id AS customer, q.own_order AS own, CASE q.state WHEN 'ready-to-decide' THEN CASE WHEN m.review_cv_id IS NULL THEN 'found' ELSE 'cv' END ELSE q.state END AS room
      FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE q.state IN ('${QUEUE_OPEN.join("', '")}')`;
  const known = await all(stmt(db, `SELECT w.value ->> 'n' AS n, k.customer, k.room FROM json_each(?1) w JOIN (${all_}) k ON k.id = w.value ->> 'id'
    UNION ALL SELECT w.value ->> 'n', f.candidate_id, 'found' FROM json_each(?1) w JOIN job_fits f ON f.candidate_id = w.value ->> 'customer' AND f.job_id = w.value ->> 'job' WHERE f.state = 'suggested'`, list));
  if (!known.length) fail(409, 'These cards changed a moment ago. Look at them again.');
  const people = [...new Set(known.map((one) => one.customer))], who = JSON.stringify(people), rooms = JSON.stringify([...new Map(known.map(({ customer, room }) => [customer + ' ' + room, { customer, room }])).values()]);
  const gone = await all(stmt(db, `SELECT d.candidate_id AS id FROM service_deletion_requests d WHERE d.candidate_id IN (SELECT value FROM json_each(?1))`, who));
  if (gone.length) fail(409, 'This customer asked us to delete their data.');
  const done = people.map((id) => auditStaff(db, user, order ? 'ApplyJet queue put in order' : 'ApplyJet queue back to the best first', id, at, false, { cards: known.filter((one) => one.customer === id).length }));
  if (best) await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET own_order = NULL WHERE own_order IS NOT NULL AND match_id IN (SELECT k.id FROM (${all_}) k JOIN json_each(?1) w ON w.value ->> 'customer' = k.customer AND w.value ->> 'room' = k.room)`, rooms),
    stmt(db, `UPDATE job_fits SET own_order = NULL WHERE own_order IS NOT NULL AND candidate_id IN (SELECT w.value ->> 'customer' FROM json_each(?1) w WHERE w.value ->> 'room' = 'found')`, rooms), ...done]);
  else await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET own_order = COALESCE((SELECT w.value ->> 'n' FROM json_each(?1) w WHERE w.value ->> 'id' = applydesk_queue.match_id), own_order + ?3)
      WHERE candidate_id IN (SELECT value FROM json_each(?2)) AND (own_order IS NOT NULL OR match_id IN (SELECT w.value ->> 'id' FROM json_each(?1) w))`, list, who, cards.length),
    stmt(db, `UPDATE job_fits SET own_order = COALESCE((SELECT w.value ->> 'n' FROM json_each(?1) w WHERE w.value ->> 'job' = job_fits.job_id AND w.value ->> 'customer' = job_fits.candidate_id), own_order + ?3)
      WHERE state = 'suggested' AND candidate_id IN (SELECT value FROM json_each(?2)) AND (own_order IS NOT NULL OR EXISTS (SELECT 1 FROM json_each(?1) w WHERE w.value ->> 'job' = job_fits.job_id AND w.value ->> 'customer' = job_fits.candidate_id))`, list, who, cards.length), ...done]);
  return json({ cards: known.length, customers: people.length });
}

// "Fill in again": a role that waits for a person, or whose form was stopped, goes back into the line. The next computer that has room begins its form anew (WINDOW_GO, window-link.mjs).
async function roomsAgain(env, user, id) {
  const db = env.DB;
  if (typeof id !== 'string' || !id || id.length > 200) fail(422, 'Choose a role.');
  const row = await queueRowLive(db, id);
  if (!row) fail(404, 'This role is not in the Apply queue.');
  if (row.state === 'ready-to-decide') fail(409, 'This role is not approved yet.');
  if (!['ready-to-apply', 'needs-person'].includes(row.state)) fail(409, 'This role is already ' + QUEUE_LABELS[row.state] + '.');
  await applydeskRequireJobOpen(db, id);
  await applydeskRequireEligible(db, user, row.candidate_id);
  await applydeskRequireScore(db, id);
  if (row.route === 'job-board') fail(409, 'On this job site a person applies by hand.');
  if (!(await windowFor(db)).includes(row.candidate_id)) fail(409, WINDOW_OFF);
  const at = now(), since = windowBefore(at, WINDOW_ON_MS), live = roomForm("w.state <> 'sent' AND w.seen_at > ?2");
  const it = await stmt(db, `SELECT ${ROOM_GOOD} AS good, ${atsFloor('q.candidate_id')} AS floor, ${ROOM_STOPPED} AS stopped, ${live} AS live, EXISTS (SELECT 1 FROM window_forms w JOIN agent_keys k ON k.name = w.agent WHERE w.match_id = q.match_id AND k.holder = q.taken_by) AS byComputer
    FROM applydesk_queue q JOIN matches m ON m.id = q.match_id LEFT JOIN ${ROOM_CV} WHERE q.match_id = ?1`, id, since).first();
  if (it?.live) fail(409, 'Its form is open on a computer now.');
  if (!it?.good) fail(409, 'Its CV has no score of ' + (it?.floor ?? AGENT_ATS_FLOOR) + ' or more on ATS Hound, so no form begins by itself.');
  if (row.state === 'ready-to-apply' && !it.stopped) fail(409, 'This role stands in line already.');
  // A computer that has no form of it open any more holds nothing. A person does.
  if (holds(row) && !it.byComputer && row.taken_by !== user.email && !exempt(user)) fail(409, row.taken_by + ' is working on this role.');
  const [moved] = await batch(db, [
    stmt(db, `UPDATE applydesk_queue SET state = 'ready-to-apply', reason = NULL, note = NULL, taken_by = NULL, taken_at = NULL, state_at = ?3, updated_at = ?3 WHERE match_id = ?1 AND state = ?4 AND state_at = ?5 AND ${NOT_DELETING} AND ${APPLYDESK_JOB_OPEN}
      AND NOT ${live.replace('q.match_id', '?1')} RETURNING match_id`, id, since, at, row.state, row.state_at),
    auditStaff(db, user, 'ApplyJet moved a role to Ready to apply', row.candidate_id, at, true, { role: id }),
    // That Submit was pressed by itself stays known: in the form that is filled in anew a person presses it (windowSend).
    stmt(db, "UPDATE window_forms SET state = 'queue', reason = NULL, note = '' WHERE match_id = ?1 AND practice = 0 AND pressed_at IS NOT NULL AND EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = ?1 AND q.state = 'ready-to-apply' AND q.state_at = ?2)", id, at),
    stmt(db, `DELETE FROM window_forms WHERE match_id = ?1 AND practice = 0 AND pressed_at IS NULL AND seen_at <= ?2 AND EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id = ?1 AND q.state = 'ready-to-apply' AND q.state_at = ?3)`, id, since, at),
    applydeskTaskDone(db, id, at),
  ]);
  if (!moved.results?.length) fail(409, 'This role changed a moment ago. Look at it again.');
  return json({ id });
}

async function appRoomsRoute(request, env, url, user) {
  if (url.pathname !== '/api/staff/app/rooms') return null;
  if (request.method === 'GET') return appRooms(env, url);
  if (request.method === 'PUT') return roomsSet(request, env, user);
  fail(405, 'Use GET or PUT.');
}
