// The talk between Operations and the tool that finds roles and writes CVs (docs/AGENT-LINK.md). The site cannot reach the tool's
// computer, so the tool always starts: it sends a beat, and the answer carries what the team wants. Rules:
//   - A beat overwrites one row for each run (engine_runs). It writes no line in the activity log.
//   - One working run for each customer. A run that no longer beats gives way after ENGINE_SILENT_MINUTES.
//   - An order (engine_orders) is taken for ENGINE_LEASE_MINUTES, and every beat of the key that holds it makes that longer. A lapsed one
//     goes back to waiting; after ENGINE_TRIES it fails, after ENGINE_ORDER_HOURS nobody takes it. The beat and the asking tidy up, so no
//     scheduled step is needed. No order can apply, log in, send an email or approve.
//   - An evaluation is stored in the role, for the team only. A draft of the facts waits for a person, and only the confirmed text leaves the server.
//   - Every call names a customer by id and email. Anything else is answered as unknown, whether the customer exists or not.
//
// Routes, agent key with scope "all" (agentRoute, agents.mjs):
//   POST /api/agent/beat               { schema, app?, nextRunAt?, since?, take?, runs?, orders? } -> { at, everySeconds, since, changed, stop, orders, runsLeftToday, fill? }
//   POST /api/agent/evals              { candidateId, email, runId?, evals } -> { results }
//   POST /api/agent/people/:id/facts   { text, cvId } and the header X-Candidate-Email -> { state, version }
// The settings and the runs' ends are in engine-settings.mjs and agents.mjs; the team's routes are in engine-staff.mjs.
const ENGINE_BEAT = 'gradharbour.applyjet.beat.v1';
const ENGINE_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const ENGINE_STEPS = ['find', 'shortlist', 'open-check', 'read', 'evaluate', 'write', 'build', 'check', 'letter', 'push'];
const ENGINE_WAITS = ['fact', 'form', 'cv', 'status', 'login', 'other']; // what a run waits for a person for
const ENGINE_ORDER_KINDS = { run: { label: 'Full run' }, find: { label: 'Look for jobs' }, cv: { label: 'Write the CV', role: true }, letter: { label: 'Write the letter', role: true },
  'open-check': { label: 'Look again whether the adverts are open' }, score: { label: 'Score a link', link: true }, edit: { label: 'Check the changed CV', role: true, paper: true },
  prepare: { label: 'Prepare the interview', role: true, paper: true, interview: true }, answers: { label: 'Answer a form', role: true, paper: true } };
const ENGINE_LEASE_MINUTES = 15;
const ENGINE_SILENT_MINUTES = 20;
const ENGINE_ORDER_HOURS = 24;
const ENGINE_TRIES = 3;
const ENGINE_TAKE = 5; // the most orders one key holds at a time
const ENGINE_BEAT_RUNS = 8; // as many as customers at once
const ENGINE_CHANGES = 200;
const ENGINE_EVALS = 20;
const ENGINE_FACTS_MAX = 60000;
// The last run of a customer (c.id) that looked for roles and ended well, through the index by customer, and no further back than three days.
const ENGINE_LOOKED = `(SELECT MAX(e.finished_at) FROM engine_runs e WHERE e.candidate_id = c.id AND e.started_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-3 days') AND e.state = 'done' AND instr(e.steps_json, '"step":"find"') > 0)`;
const engineLater = (at, minutes) => new Date(Date.parse(at) + minutes * 60000).toISOString();

// ---------- Is the tool still there? ----------
// Its last sign of life is the newest of: any call of a key that has sent a beat (only those have an app_version), the beat of a run at
// work, the end of a run, and the last Start of a customer. It is missed after ENGINE_LATE_HOURS without a sign. When it said when it
// starts again, that time and an hour count instead, so a night off is no alarm (ENGINE_AWAY_HOURS is the longest it may say).
// Only customers somebody may work for now count: with none, nobody waits and nothing is late.
const ENGINE_LATE_HOURS = 6;
const ENGINE_AWAY_HOURS = 24;
const ENGINE_STUCK_MINUTES = 60; // a run at work that was not heard of for this long
const engineLifeSql = () => `SELECT COUNT(*) AS running, MAX(a.updated_at) AS switched,
    MAX((SELECT MAX(r.finished_at) FROM applydesk_runs r WHERE r.candidate_id = a.candidate_id)) AS finished,
    MAX((SELECT e.beat_at FROM engine_runs e WHERE e.candidate_id = a.candidate_id AND e.state = 'working')) AS beat,
    SUM(EXISTS (SELECT 1 FROM engine_runs e WHERE e.candidate_id = a.candidate_id AND e.state = 'working' AND e.beat_at <= ?1)) AS stuck,
    (SELECT MAX(k.last_seen_at) FROM agent_keys k WHERE k.app_version IS NOT NULL AND k.revoked_at IS NULL) AS called,
    (SELECT MAX(k.next_run_at) FROM agent_keys k WHERE k.app_version IS NOT NULL AND k.revoked_at IS NULL) AS next,
    (SELECT COUNT(*) FROM agent_keys k WHERE k.scope = 'all' AND k.revoked_at IS NULL) AS keys
  FROM applydesk_autopilot a WHERE a.running = 1 AND ${applydeskActing('a.candidate_id')} AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = a.candidate_id)`;
// { running, last, late, stuck }: customers who wait for the tool, its last sign of life, whether it is missed, and the runs that fell silent.
async function engineLife(db, at) {
  const row = await stmt(db, engineLifeSql(), engineLater(at, -ENGINE_STUCK_MINUTES)).first();
  if (!row?.running) return { running: 0, last: null, late: false, stuck: 0 };
  const last = [row.switched, row.finished, row.beat, row.called].filter(Boolean).sort().pop();
  const away = engineLater(last, ENGINE_AWAY_HOURS * 60);
  const due = row.next > last ? engineLater(row.next < away ? row.next : away, 60) : engineLater(last, ENGINE_LATE_HOURS * 60);
  return { running: row.running, last, late: due <= at, stuck: row.stuck, help: row.keys ? 'Check that the computer it runs on is on and online, open the tool there and start it again.' : 'No computer has a working key for it. Add one on the page Team, under Computers.' };
}

// ---------- Checks of what the tool sends ----------
const engineObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
// One line of text, cut to size and without half an emoji: a tool cannot count characters, and half a note is better than a run nobody sees.
function engineLine(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).replace(/\p{Cs}/gu, '') : '';
}
const engineCount = (value) => Number.isInteger(value) && value >= 0 && value <= 100000 ? value : null;
const engineTime = (value) => {
  const time = typeof value === 'string' && value.length <= 40 ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const engineRunId = (value) => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !ENGINE_RUN_ID.test(value)) fail(422, 'Send runId as 8 to 64 letters, digits, dots, dashes and underscores.');
  return value;
};
const engineOrderId = (value) => {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || value < 1) fail(422, 'Send orderId as the number of the order.');
  return value;
};
const engineRevText = (value) => typeof value === 'string' && value.length <= 64 ? value : null;
// JSON of a list that fits the column: the oldest (or last) entries go first.
function engineFit(items, max, from = 'start') {
  const list = [...items];
  while (JSON.stringify(list).length > max) { if (from === 'start') list.shift(); else list.pop(); }
  return JSON.stringify(list);
}

function engineBeatRun(run, at) {
  if (!engineObject(run)) fail(422, 'Each run must be an object.');
  const id = engineRunId(run.runId);
  if (!id) fail(422, 'Each run needs its runId.');
  if (typeof run.candidateId !== 'string' || !run.candidateId || run.candidateId.length > 200) fail(422, 'Each run names its customer with candidateId and email.');
  const step = run.step === undefined || run.step === null ? '' : run.step;
  if (step !== '' && !ENGINE_STEPS.includes(step)) fail(422, 'Choose a step: ' + ENGINE_STEPS.join(', ') + '.');
  for (const name of ['steps', 'waits']) if (run[name] !== undefined && run[name] !== null && (!Array.isArray(run[name]) || run[name].some((item) => !engineObject(item)))) fail(422, 'Send ' + name + ' as a list of objects.');
  const steps = (run.steps || []).filter((item) => ENGINE_STEPS.includes(item.step)).slice(-40)
    .map((item) => ({ step: item.step, at: engineTime(item.at), seconds: engineCount(item.seconds), count: engineCount(item.count) }));
  const waits = (run.waits || []).slice(0, 20).map((item) => ({ kind: ENGINE_WAITS.includes(item.kind) ? item.kind : 'other', matchId: engineLine(item.matchId, 100), text: engineLine(item.text, 200), ...(engineLine(item.app, 40) ? { app: engineLine(item.app, 40) } : {}) })).filter((item) => item.text);
  return { id, candidateId: run.candidateId, email: cleanEmail(run.email), orderId: engineOrderId(run.orderId), step, done: engineCount(run.done) ?? 0, total: engineCount(run.total),
    note: engineLine(run.note, 200) || null, steps: engineFit(steps, 8000), waits: engineFit(waits, 6000, 'end'), rev: engineRevText(run.settingsRev),
    // A clock that runs ahead does not put a run in the future.
    startedAt: [engineTime(run.startedAt) || at, at].sort()[0] };
}

// ---------- Customers, many in one read ----------
// The same facts agentPerson gives (agents.mjs), so agentAllowed answers the same. asked: SQL for the ids. Its numbered values start at ?2.
// The + keeps the database from the index by end date, which would read everybody's services again for each customer.
const enginePeopleSql = (asked) => `SELECT c.id AS candidateId, c.email, c.created_at AS createdAt, s.mode, ${AGENT_PAUSED} AS paused,
    EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting,
    (SELECT json_group_array(json_object('service', v.service, 'expiresOn', v.expires_on)) FROM customer_services v
      WHERE v.candidate_id = c.id AND +v.removed_at IS NULL AND +v.expires_on >= ?1) AS servicesJson
  FROM candidates c LEFT JOIN application_permissions s ON s.candidate_id = c.id WHERE c.id IN (${asked})`;
const enginePersonOf = ({ servicesJson, ...row }) => ({ ...row, services: jsonOr(servicesJson, []) });
const engineSamePerson = (person, email) => Boolean(person && email && person.email.toLowerCase() === email);

// Why the tool must stop working for this customer, in one word, or null. The same order as agentAllowed.
function engineStop(person) {
  if (person.deleting) return 'deleting';
  if (person.mode === 'withdrawn') return 'stopped';
  if (person.mode !== 'active') return person.mode === 'paused' ? 'paused' : 'off';
  if (!person.services.some((live) => AGENT_ANY_SERVICE.includes(live.service))) return 'ended';
  return person.paused ? 'paused' : null;
}

// ---------- Orders ----------
// Puts right what time has done to the open orders. The name of the key stays on an order that goes back to waiting, so that an answer
// that comes too late still counts when nobody else took it.
const engineTidyOrders = (db, at) => stmt(db, `UPDATE engine_orders SET
    state = CASE WHEN state = 'taken' AND tries >= ${ENGINE_TRIES} THEN 'failed' WHEN expires_at <= ?1 THEN 'expired' ELSE 'waiting' END,
    message = CASE WHEN state = 'taken' AND tries >= ${ENGINE_TRIES} THEN 'Taken ${ENGINE_TRIES} times and never finished.' WHEN expires_at <= ?1 THEN CASE kind WHEN 'answers' THEN 'No computer was free in time, so a person was asked.' ELSE 'Nobody took it within ${ENGINE_ORDER_HOURS} hours.' END END,
    done_at = CASE WHEN (state = 'taken' AND tries >= ${ENGINE_TRIES}) OR expires_at <= ?1 THEN ?1 END, lease_until = NULL
  WHERE (state = 'waiting' AND expires_at <= ?1) OR (state = 'taken' AND lease_until <= ?1)`, at);
// "score", "edit" and "prepare" end with their answer (agentOrderAnswer, engine-papers.mjs). A tool that says "done" without one is older than these
// orders and did something else, so the team hears that and not a "done" with nothing in it. state, message: SQL for what the tool said.
const ENGINE_ANSWERED = Object.keys(ENGINE_ORDER_KINDS).filter((kind) => ENGINE_ORDER_KINDS[kind].link || ENGINE_ORDER_KINDS[kind].paper).map((kind) => `'${kind}'`).join(', ');
const engineEnded = (state, message) => `state = CASE WHEN ${state} = 'done' AND engine_orders.kind IN (${ENGINE_ANSWERED}) THEN 'failed' ELSE ${state} END,
    message = CASE WHEN ${state} = 'done' AND engine_orders.kind IN (${ENGINE_ANSWERED}) THEN 'ApplyJet on that computer is older and does not know this order. Update it there and ask again.' ELSE ${message} END`;
// An order the tool says it finished. Also one that lapsed or ran out in the meantime, as long as this key was the last to hold it.
const engineEndOrders = (db, agent, ends, at) => stmt(db, `UPDATE engine_orders SET ${engineEnded("e.value ->> 'state'", "e.value ->> 'message'")}, run_id = COALESCE(e.value ->> 'runId', run_id), done_at = ?3, lease_until = NULL
  FROM json_each(?1) e WHERE engine_orders.id = e.value ->> 'id' AND engine_orders.taken_by = ?2 AND engine_orders.state NOT IN ('done', 'cancelled')`, JSON.stringify(ends), agent.name, at);

function engineBeatOrder(order) {
  if (!engineObject(order) || !['done', 'failed'].includes(order.state)) fail(422, 'Send each order as { id, state: "done" or "failed", message }.');
  const id = engineOrderId(order.id);
  if (!id) fail(422, 'Each order needs its id.');
  return { id, state: order.state, message: engineLine(order.message, 300) || null, runId: engineRunId(order.runId) };
}

// ---------- Settings that only one side knows ----------
// The tool says with the first and the last beat of a run which settings of our list it does not know (it is older than the website), and which it has that are
// not in our list (it is newer). Nothing stops for it: Control shows the plain name and "new". One small row for each key in automation_state.
const ENGINE_NEWS = 'engine-settings:';
function engineBeatNews(value) {
  if (value === undefined || value === null) return undefined; // an older tool, or a beat in the middle of a run
  const key = (name) => typeof name === 'string' && /^[a-z]\w{0,20}(?:\.[\w-]{1,24}){1,4}$/.test(name);
  if (!engineObject(value) || !Array.isArray(value.unknown) || !Array.isArray(value.more)) fail(422, 'Send settings as { unknown, more }.');
  const news = { unknown: [], more: [] }, fits = () => JSON.stringify(news).length <= 400;
  for (const name of value.unknown.slice(0, 20)) if (key(name)) { news.unknown.push(name); if (!fits()) news.unknown.pop(); }
  for (const one of value.more.slice(0, 20)) if (key(one?.key)) { news.more.push([one.key, engineLine(one.name, 40) || one.key]); if (!fits()) news.more.pop(); }
  return news.unknown.length || news.more.length ? JSON.stringify(news) : '';
}
const engineNewsSaved = (db, agent, news, at) => stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE automation_state.value <> excluded.value`, ENGINE_NEWS + agent.name, news, at);
// { unknown: Map of a key to the tools that do not know it, more: Map of a key to its name }. What only the website reads is no news, nor what is in our list by now.
async function engineNews(db) {
  const rows = await all(stmt(db, `SELECT k.name, s.value FROM automation_state s JOIN agent_keys k ON k.name = substr(s.key, ${ENGINE_NEWS.length + 1}) AND k.scope = 'all' AND k.revoked_at IS NULL
    WHERE s.key > '${ENGINE_NEWS}' AND s.key < '${ENGINE_NEWS}~' AND s.value <> '' ORDER BY k.name LIMIT 50`));
  const unknown = new Map(), more = new Map();
  for (const { name, value } of rows) {
    const said = jsonOr(value, {});
    for (const key of said.unknown || []) if (ENGINE_BY_KEY.has(key) && ENGINE_BY_KEY.get(key).by !== 'server') unknown.set(key, [...(unknown.get(key) || []), name]);
    for (const [key, label] of said.more || []) if (!ENGINE_BY_KEY.has(key)) more.set(key, label);
  }
  return { unknown, more };
}
// Our list with the tools that do not know a setting yet beside it.
const engineListed = (news, list = ENGINE_SETTABLE) => (news.unknown.size ? list.map((entry) => (news.unknown.has(entry.key) ? { ...entry, unknownTo: news.unknown.get(entry.key) } : entry)) : list);

// ---------- POST /api/agent/beat ----------
// Two calls besides the key: one batch reads what is known now, one puts everything in place and reads back what holds.
async function engineBeat(request, env, agent) {
  const db = env.DB;
  const data = await readJson(request, 262144);
  if (data.schema !== ENGINE_BEAT) fail(422, 'Send schema ' + ENGINE_BEAT + '.');
  const at = now();
  for (const [name, most] of [['runs', ENGINE_BEAT_RUNS], ['orders', 50]]) if (data[name] !== undefined && data[name] !== null && (!Array.isArray(data[name]) || data[name].length > most)) fail(422, 'Send up to ' + most + ' ' + name + '.');
  const sent = (data.runs || []).map((run) => engineBeatRun(run, at));
  if (new Set(sent.map((run) => run.id)).size !== sent.length || new Set(sent.map((run) => run.candidateId)).size !== sent.length) fail(422, 'Send each run and each customer once.');
  const ends = (data.orders || []).map(engineBeatOrder);
  const app = engineLine(data.app, 60) || null;
  const nextRunAt = data.nextRunAt === undefined || data.nextRunAt === null ? null : engineTime(data.nextRunAt);
  if (data.nextRunAt && !nextRunAt) fail(422, 'Send nextRunAt as a date and time.');
  const since = data.since === undefined || data.since === null ? null : data.since;
  // The questions of a form that waits with its page open (form-ai.mjs) go only to a tool that says it can answer them: forms "too" beside other orders, "only" in
  // the middle of its work for somebody.
  const forms = ['too', 'only'].includes(data.forms) ? data.forms : null;
  if (since !== null && (!Number.isSafeInteger(since) || since < 0)) fail(422, 'Send since as the number of the last answer.');
  let take = data.take ?? ENGINE_TAKE;
  if (!Number.isInteger(take) || take < 0 || take > ENGINE_TAKE) fail(422, 'Send take as a whole number from 0 to ' + ENGINE_TAKE + '.');

  const problem = computerProblem(data.problem, at), news = engineBeatNews(data.settings);
  // First the door from the CV to the form (app-rooms.mjs): what goes on by itself is there when this computer hears of forms below. It never costs the sign of life.
  if (agent.works !== 'paused') await roomsPass(env, at).catch((error) => console.error('CVs did not go on by themselves:', error?.name || 'Error'));

  const { one, list } = readTogether(db);
  const [newest, lines, people, waiting, working, spend, usage, fill, linkedin] = await Promise.all([
    one(LIVE_LAST),
    // One more than the most, so that "too many" can be told from "just enough". The lines this key wrote are no news to it. In the order of
    // the table's own id: a plain "id" would be the customer here, and the whole log would be read for it on every beat. Who of the team does
    // what (team-work.mjs) is no news either, else one share-out would make the tool read every customer again.
    since === null ? [] : list(`SELECT candidate_id AS id, actor_email AS who, subject_id AS subject FROM staff_activity WHERE id > ?1 AND action NOT IN (${workActions()}) ORDER BY staff_activity.id LIMIT ` + (ENGINE_CHANGES + 1), since),
    list(enginePeopleSql(`SELECT value FROM json_each(?2) UNION SELECT candidate_id FROM engine_orders WHERE state IN ('waiting', 'taken')`), todayInDublin(), JSON.stringify(sent.map((run) => run.candidateId))),
    list(`SELECT o.id, o.kind, o.candidate_id AS candidateId, ${computerKept('o.candidate_id', '?2', '?1', '?3')} AS kept FROM engine_orders o WHERE o.state = 'waiting' OR (o.state = 'taken' AND o.lease_until <= ?1) ORDER BY o.kind <> 'answers', o.bulk, o.id LIMIT 200`, at, agent.name, computerSince(at)),
    list("SELECT id, candidate_id AS candidateId, agent, beat_at AS beatAt FROM engine_runs WHERE state = 'working'"),
    one("SELECT value FROM crm_settings WHERE key = 'spend'"),
    one("SELECT used FROM ops_usage WHERE day = ?1 AND kind = 'cloud-run'", founderDay(at)),
    // Forms that begin by themselves need no Claude, so only a computer that somebody paused hears of none (window-link.mjs).
    forms === 'only' || agent.works === 'paused' || data.problem?.code === 'other' ? null : one(...windowFill(agent, at)),
    // Texts for a LinkedIn profile or notes for people there (linkedin.mjs): only for a computer that can work now.
    forms === 'only' || agent.works === 'paused' || computerStopped(problem, at) ? null : one(...linkedinWaiting(agent, at)),
  ]);
  const byId = new Map(people.map((row) => [row.candidateId, enginePersonOf(row)]));
  const silent = engineLater(at, -ENGINE_SILENT_MINUTES);

  const stop = [];
  const known = sent.filter((run) => {
    const person = byId.get(run.candidateId);
    if (!engineSamePerson(person, run.email)) { stop.push({ candidateId: run.candidateId, why: 'unknown' }); return false; }
    run.why = engineStop(person);
    if (run.why) stop.push({ candidateId: run.candidateId, why: run.why });
    return true;
  });
  // A new run starts only for a customer the tool may work for. A run that is already there goes on beating until it ends.
  const rows = JSON.stringify(known.map((run) => ({ ...run, may: run.why ? 0 : 1 })));
  // Nobody works for these customers now: their orders are neither given nor kept.
  const barred = new Set(people.filter((row) => engineStop(byId.get(row.candidateId))).map((row) => row.candidateId));
  // Orders this key may take: the customer may be worked for, no other key is at work for them, and they are not kept for another computer that is on.
  const busy = new Set(working.filter((run) => run.agent !== agent.name && run.beatAt > silent).map((run) => run.candidateId));
  // The questions of a form need no run and no files, so any computer may answer them.
  const open = waiting.filter((order) => byId.has(order.candidateId) && !barred.has(order.candidateId)
    && (order.kind === 'answers' ? forms : forms !== 'only' && !order.kept && !busy.has(order.candidateId))).map((order) => order.id);

  // A computer that is paused, or that says something stops it, gets no order. The ones it holds go back at once (computers.mjs).
  const idle = agent.works === 'paused' || computerStopped(problem, at);
  if (idle) take = 0;
  const results = await batch(db, [
    ...(ends.length ? [engineEndOrders(db, agent, ends, at)] : []),
    ...(idle ? [computerGivesBack(db, agent.name)] : []),
    engineTidyOrders(db, at),
    stmt(db, "UPDATE engine_orders SET lease_until = ?1 WHERE state = 'taken' AND taken_by = ?2 AND candidate_id NOT IN (SELECT value FROM json_each(?3))", engineLater(at, ENGINE_LEASE_MINUTES), agent.name, JSON.stringify([...barred])),
    ...(open.length && take ? [stmt(db, `UPDATE engine_orders SET state = 'taken', taken_by = ?2, taken_at = ?3, lease_until = ?4, tries = tries + 1, message = NULL WHERE state = 'waiting' AND id IN (
        SELECT o.id FROM engine_orders o WHERE o.state = 'waiting' AND o.id IN (SELECT value FROM json_each(?1))
        ORDER BY o.kind <> 'answers', o.bulk, o.id LIMIT max(0, ?5 - (SELECT COUNT(*) FROM engine_orders h WHERE h.state = 'taken' AND h.taken_by = ?2${forms === 'only' ? " AND h.kind = 'answers'" : ''})))`, JSON.stringify(open), agent.name, at, engineLater(at, ENGINE_LEASE_MINUTES), take)] : []),
    ...(known.length ? [
      // A new run takes the place of an older one of the same key, and of any that has been silent. A late beat of an older run does not.
      stmt(db, `UPDATE engine_runs SET state = 'stopped', finished_at = ?2 WHERE state = 'working' AND EXISTS (SELECT 1 FROM json_each(?1) r WHERE r.value ->> 'candidateId' = engine_runs.candidate_id
          AND r.value ->> 'may' = 1 AND r.value ->> 'id' <> engine_runs.id AND NOT EXISTS (SELECT 1 FROM engine_runs k WHERE k.id = r.value ->> 'id')
          AND (engine_runs.beat_at <= ?4 OR (engine_runs.agent = ?3 AND engine_runs.started_at < r.value ->> 'startedAt')))`, rows, at, agent.name, silent),
      stmt(db, `INSERT INTO engine_runs (id, candidate_id, agent, order_id, step, done, total, note, steps_json, waits_json, settings_rev, started_at, beat_at)
        SELECT r.value ->> 'id', c.id, ?2, r.value ->> 'orderId', r.value ->> 'step', r.value ->> 'done', r.value ->> 'total', r.value ->> 'note', r.value ->> 'steps', r.value ->> 'waits', r.value ->> 'rev',
          r.value ->> 'startedAt', ?3 FROM json_each(?1) r JOIN candidates c ON c.id = r.value ->> 'candidateId'
        WHERE EXISTS (SELECT 1 FROM engine_runs k WHERE k.id = r.value ->> 'id' AND k.state = 'working') OR (r.value ->> 'may' = 1
          AND NOT EXISTS (SELECT 1 FROM engine_runs k WHERE k.id = r.value ->> 'id' OR (k.candidate_id = c.id AND k.state = 'working')))
        ON CONFLICT(id) DO UPDATE SET order_id = COALESCE(excluded.order_id, engine_runs.order_id), step = excluded.step, done = excluded.done, total = excluded.total, note = excluded.note, steps_json = excluded.steps_json,
          waits_json = excluded.waits_json, settings_rev = excluded.settings_rev, beat_at = excluded.beat_at
        WHERE engine_runs.state = 'working' AND engine_runs.agent = excluded.agent AND engine_runs.candidate_id = excluded.candidate_id`, rows, agent.name, at)] : []),
    ...(app || nextRunAt ? [stmt(db, 'UPDATE agent_keys SET app_version = COALESCE(?2, app_version), next_run_at = ?3 WHERE name = ?1 AND (app_version IS NOT COALESCE(?2, app_version) OR next_run_at IS NOT ?3)', agent.name, app, nextRunAt)] : []),
    ...(news === undefined ? [] : [engineNewsSaved(db, agent, news, at)]),
    // Only when it changes: the same problem with every beat is one write. undefined (an older tool) changes nothing.
    ...(problem === undefined ? [] : [stmt(db, `UPDATE agent_keys SET problem_json = ?2 WHERE name = ?1 AND (problem_json IS NULL) + (?2 IS NULL) <> 2 AND (problem_json IS NULL OR ?2 IS NULL OR problem_json ->> 'code' IS NOT ?2 ->> 'code'
      OR problem_json ->> 'text' IS NOT ?2 ->> 'text' OR problem_json ->> 'until' IS NOT ?2 ->> 'until')`, agent.name, problem && JSON.stringify(problem))]),
    stmt(db, `SELECT id, candidate_id AS candidateId, kind, match_id AS matchId, note, lease_until AS leaseUntil FROM engine_orders WHERE state = 'taken' AND taken_by = ? ORDER BY id`, agent.name),
    stmt(db, "SELECT id, candidate_id AS candidateId, agent FROM engine_runs WHERE state = 'working'"),
  ]);
  const [holds, alive] = results.slice(-2).map((result) => result.results || []);
  const held = holds.filter((order) => !barred.has(order.candidateId) && (forms || order.kind !== 'answers'));
  for (const { candidateId } of holds) if (barred.has(candidateId) && !stop.some((item) => item.candidateId === candidateId)) stop.push({ candidateId, why: engineStop(byId.get(candidateId)) });
  const mine = new Set(alive.filter((run) => run.agent === agent.name).map((run) => run.candidateId + ' ' + run.id));
  const taken = new Set(alive.map((run) => run.candidateId));
  // busy: another run is at work for this customer. over: this run was already closed. Both are told once, beside no other reason.
  for (const run of known) if (!run.why && !mine.has(run.candidateId + ' ' + run.id)) stop.push({ candidateId: run.candidateId, why: taken.has(run.candidateId) ? 'busy' : 'over' });
  const cap = crmSettingOf('spend', spend?.value ?? null).cloudRuns;
  const last = newest?.id || 0;
  // null: read everything again. Also when the values for everybody changed, because that touches every customer.
  const all = since === null || since > last || lines.length > ENGINE_CHANGES || lines.some((line) => !line.id && line.subject === 'engine');
  return json({ at, everySeconds: held.length || known.some((run) => mine.has(run.candidateId + ' ' + run.id)) ? 60 : 120, since: last,
    changed: all ? null : [...new Set(lines.filter((line) => line.id && line.who !== agent.email).map((line) => line.id))],
    stop, orders: held.map((order) => ({ ...order, note: order.note || '', ...(order.kind === 'answers' ? { email: byId.get(order.candidateId)?.email } : {}) })), runsLeftToday: Math.max(0, cap - (usage?.used || 0)),
    works: agent.works, app: computerApp(), ...(fill?.since ? { fill: fill.since } : {}), ...(linkedin ? { linkedin: true } : {}) });
}

// ---------- The end of a run (POST /api/agent/runs, agentRun in agents.mjs) ----------
// The statements that close the run's row, or make it when no beat ever came, and end its order. They go in one batch with the report.
// A computer that was switched off in the middle says so when it is on again (leftovers in pc.py). The order was not done then, so it waits again, for any computer.
const ENGINE_BROKE_OFF = 'The computer was switched off in between.';
function engineRunEnds(db, agent, { runId, candidateId, orderId, rev, failed, reason, startedAt, finishedAt }, at) {
  return [stmt(db, `INSERT INTO engine_runs (id, candidate_id, agent, order_id, state, settings_rev, started_at, beat_at, finished_at) SELECT ?1, id, ?3, ?4, ?5, ?6, ?7, ?9, ?8 FROM candidates WHERE id = ?2
      ON CONFLICT(id) DO UPDATE SET state = excluded.state, order_id = COALESCE(excluded.order_id, engine_runs.order_id), settings_rev = COALESCE(excluded.settings_rev, engine_runs.settings_rev),
        beat_at = excluded.beat_at, finished_at = excluded.finished_at
      WHERE engine_runs.candidate_id = excluded.candidate_id AND engine_runs.agent = excluded.agent`, runId, candidateId, agent.name, orderId, failed ? 'failed' : 'done', rev, startedAt, finishedAt, at),
  ...(orderId && failed && reason === ENGINE_BROKE_OFF ? [stmt(db, `UPDATE engine_orders SET state = CASE WHEN tries >= ${ENGINE_TRIES} THEN 'failed' ELSE 'waiting' END, message = CASE WHEN tries >= ${ENGINE_TRIES} THEN ?2 END,
      done_at = CASE WHEN tries >= ${ENGINE_TRIES} THEN ?3 END, run_id = ?1, lease_until = NULL WHERE id = ?4 AND candidate_id = ?5 AND taken_by = ?6 AND state IN ('taken', 'waiting')`, runId, reason, at, orderId, candidateId, agent.name)]
  : orderId ? [stmt(db, `UPDATE engine_orders SET ${engineEnded('?1', 'COALESCE(?2, message)')}, run_id = ?3, done_at = ?4, lease_until = NULL
      WHERE id = ?5 AND candidate_id = ?6 AND taken_by = ?7 AND state NOT IN ('done', 'cancelled')`, failed ? 'failed' : 'done', engineLine(reason, 300) || null, runId, at, orderId, candidateId, agent.name)] : [])];
}

// A run id belongs to one customer and one key. An id nobody knows yet is fine: its beat may have been lost.
async function engineRunIsOurs(db, agent, runId, candidateId) {
  const row = runId ? await stmt(db, 'SELECT candidate_id AS candidateId, agent, order_id AS orderId FROM engine_runs WHERE id = ?', runId).first() : null;
  if (row && (row.candidateId !== candidateId || row.agent !== agent.name)) fail(409, 'This runId was already used for another run.');
  return row;
}

// ---------- POST /api/agent/evals ----------
function engineEval(item, runId, at) {
  const words = (value, count, max) => (Array.isArray(value) ? value : []).map((text) => engineLine(text, max)).filter(Boolean).slice(0, count);
  const detail = { confidence: engineLine(item.confidence, 20), real: engineLine(item.real, 200), gaps: words(item.gaps, 5, 120), lead: words(item.lead, 3, 200),
    rows: (Array.isArray(item.rows) ? item.rows : []).filter(engineObject).slice(0, 12).map((row) => ({ need: engineLine(row.need, 120), weight: Number.isInteger(row.weight) && row.weight >= 0 && row.weight <= 10 ? row.weight : null,
      fit: engineLine(row.fit, 20), proof: engineLine(row.proof, 200) })).filter((row) => row.need), at, ...(runId ? { runId } : {}) };
  while (detail.rows.length && JSON.stringify(detail).length > 4000) detail.rows.pop();
  return { fit: agentFit({ score: item.score, verdict: item.verdict, flags: item.flags }), detail: JSON.stringify(detail) };
}

async function engineEvals(request, env, agent) {
  const db = env.DB;
  const data = await readJson(request, 262144);
  const runId = engineRunId(data.runId);
  if (!Array.isArray(data.evals) || !data.evals.length || data.evals.length > ENGINE_EVALS) fail(422, 'Send 1 to ' + ENGINE_EVALS + ' evaluations.');
  const id = typeof data.candidateId === 'string' && data.candidateId.length <= 200 ? data.candidateId.trim() : '';
  const reads = gatherReads(db);
  const [row, , roles] = await Promise.all([stmt(reads, enginePeopleSql('?2'), todayInDublin(), id).first(), engineRunIsOurs(reads, agent, runId, id),
    all(stmt(reads, 'SELECT id, decision, closed_at AS closedAt FROM matches WHERE candidate_id = ?1 AND id IN (SELECT value FROM json_each(?2))', id,
      JSON.stringify(data.evals.map((item) => item?.matchId).filter((value) => typeof value === 'string'))))]);
  const person = row && enginePersonOf(row);
  if (!engineSamePerson(person, cleanEmail(data.email))) fail(404, 'No person with this candidate id and email.');
  agentAllowed(person, 'match', undefined, 409);
  const byId = new Map(roles.map((role) => [role.id, role]));
  const at = now();
  const good = [];
  const results = data.evals.map((item) => {
    const matchId = typeof item?.matchId === 'string' ? item.matchId.slice(0, 100) : null;
    const role = byId.get(matchId);
    if (!role) return { matchId, state: 'ignored', why: 'This role is not one of this customer\'s.' };
    if (role.decision !== 'pending') return { matchId, state: 'ignored', why: 'The team already decided this role.' };
    if (role.closedAt) return { matchId, state: 'ignored', why: 'This job is closed.' };
    if (good.some((other) => other.id === matchId)) return { matchId, state: 'ignored', why: 'This role is in the list twice.' };
    try { good.push({ id: matchId, ...engineEval(item, runId, at) }); return { matchId, state: 'saved' }; } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return { matchId, state: 'rejected', why: error.message };
    }
  });
  if (good.length) {
    // Decided or closed in the same moment: the role stays as the team left it.
    const [saved] = await batch(db, [stmt(db, `UPDATE matches SET fit_json = e.value ->> 'fit', eval_json = e.value ->> 'detail' FROM json_each(?1) e
        WHERE matches.id = e.value ->> 'id' AND matches.candidate_id = ?2 AND matches.decision = 'pending' AND matches.closed_at IS NULL RETURNING matches.id`, JSON.stringify(good), id),
      trackActivity(db, 'agent', agent, 'Roles evaluated', id, at, { candidateId: id, details: { roles: good.length }, afterWrite: true })]);
    const kept = new Set((saved.results || []).map((item) => item.id));
    for (const result of results) if (result.state === 'saved' && !kept.has(result.matchId)) Object.assign(result, { state: 'ignored', why: 'The team already decided this role.' });
  }
  return json({ results });
}

// ---------- POST /api/agent/people/:id/facts ----------
// The first draft waits for a person, and no CV is written before that. So whoever is responsible for the customer gets it as a task (My work), once.
// engineFactsSave (engine-staff.mjs) ends the task and asks a computer to go on.
const ENGINE_FACTS_TASK = 'Confirm the facts from the CV';
const ENGINE_FACTS_NOTE = 'No CV is written before that. Open the customer, then Details and "Facts for the CV". Read them beside the CV, put right what is wrong and press Confirm. The work goes on by itself then.';
const engineFactsTask = (db, candidateId, owner, id, at) => stmt(db, `INSERT INTO staff_tasks (id, title, notes, status, priority, assignee_email, due_on, checklist, position, created_by, created_at, updated_at, candidate_id)
  SELECT ?2, '${ENGINE_FACTS_TASK}', '${ENGINE_FACTS_NOTE}', 'todo', 'high', CASE WHEN c.lead_email IS NULL THEN ?3 END, ?4, '[]', ?5, 'applydesk', ?6, ?6, c.id FROM candidates c JOIN customer_facts f ON f.candidate_id = c.id
  WHERE c.id = ?1 AND f.confirmed_text IS NULL AND (c.lead_email IS NOT NULL OR ?3 IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM staff_tasks t WHERE t.candidate_id = c.id AND t.title = '${ENGINE_FACTS_TASK}' AND t.created_by = 'applydesk' AND t.status <> 'done')`, candidateId, id, owner, todayInDublin(Date.parse(at)), Date.parse(at), at);
const engineFactsText = (value) => typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';

async function engineFacts(request, env, agent, candidateId) {
  const db = env.DB;
  const data = await readJson(request, 262144);
  const text = engineFactsText(data.text);
  if (!text || text.length > ENGINE_FACTS_MAX) fail(422, 'Send the facts as text of up to ' + ENGINE_FACTS_MAX + ' characters.');
  if (data.cvId !== undefined && data.cvId !== null && typeof data.cvId !== 'string') fail(422, 'Send cvId as the id of the customer\'s own CV.');
  const { one } = readTogether(db);
  const [row, cv, saved] = await Promise.all([one(enginePeopleSql('?2'), todayInDublin(), candidateId), one('SELECT id FROM candidate_cvs WHERE candidate_id = ?', candidateId),
    one('SELECT draft_text AS draft, draft_cv_id AS cvId, version FROM customer_facts WHERE candidate_id = ?', candidateId)]);
  const person = row && enginePersonOf(row);
  if (!engineSamePerson(person, cleanEmail(request.headers.get('X-Candidate-Email')))) fail(404, 'No person with this candidate id and email.');
  agentAllowed(person, 'cv', AGENT_ANY_SERVICE);
  if (data.cvId && data.cvId !== cv?.id) fail(409, 'The customer has another CV now. Read it and send the facts again.');
  const cvId = data.cvId || null;
  if (saved && saved.draft === text && saved.cvId === cvId) return json({ state: 'duplicate', version: saved.version });
  const at = now(), taskId = crypto.randomUUID(), owner = await applydeskNotifyOwner(db, env);
  const [written] = await batch(db, [stmt(db, `INSERT INTO customer_facts (candidate_id, draft_text, draft_cv_id, draft_at, updated_at) SELECT id, ?2, ?3, ?4, ?4 FROM candidates WHERE id = ?1
      ON CONFLICT(candidate_id) DO UPDATE SET draft_text = excluded.draft_text, draft_cv_id = excluded.draft_cv_id, draft_at = excluded.draft_at, version = customer_facts.version + 1, updated_at = excluded.updated_at
      RETURNING version`, candidateId, text, cvId, at),
    trackActivity(db, 'agent', agent, 'Facts drafted', candidateId, at, { candidateId, afterWrite: true }),
    engineFactsTask(db, candidateId, owner, taskId, at),
    trackActivity(db, 'system', applydeskSystem(), 'ApplyJet: created a task', taskId, at, { candidateId, afterWrite: true })]);
  if (!written.results?.length) fail(404, 'No person with this candidate id and email.'); // deleted just now
  return json({ state: 'created', version: written.results[0].version }, 201);
}

// ---------- What a customer's file adds for the tool ----------
// The draft stays here: only whether there is one is read. Each job leaves in the one form that the checks on the computer read (fact-jobs.mjs), also in facts that were confirmed before
// the website wrote them so.
const ENGINE_FACTS_SENT = 'version, confirmed_text, confirmed_cv_id, draft_cv_id, draft_text IS NOT NULL AS draft_text';
const engineFactsView = (row) => ({ state: row?.confirmed_text ? 'confirmed' : row?.draft_text ? 'draft' : 'none', version: row?.version ?? 0, text: factJobs(row?.confirmed_text).text,
  cvId: row?.confirmed_cv_id || null, draftCvId: row?.draft_cv_id || null });

// The interview an employer's message announces, with the keys job_mail_events.meeting_json uses (pilotMeeting), plus with (whom) and state.
const ENGINE_MEETING_STATES = ['confirmed', 'moved', 'cancelled'];
function engineMeeting(value) {
  if (value === undefined || value === null) return null;
  const meeting = pilotMeeting(value);
  if (!meeting) fail(422, 'Send meeting with start and end (date, time and offset, at most 12 hours apart), timeZone, and if known format, location, an https link and deadline.');
  const state = value.state ?? 'confirmed';
  if (!ENGINE_MEETING_STATES.includes(state)) fail(422, 'Choose the state of the meeting: ' + ENGINE_MEETING_STATES.join(', ') + '.');
  const text = (link) => JSON.stringify({ ...meeting, link, with: engineLine(value.with, 200), state });
  // The column takes 2,000 characters. The interview without its link is better than no interview.
  const fits = [text(meeting.link), text('')].find((item) => item.length <= 2000);
  return fits ?? fail(422, 'The meeting is too long to keep. Send a shorter format and location.');
}

function engineLinkRoute(request, env, url, agent) {
  const paper = url.pathname.match(/^\/api\/agent\/orders\/([^/]+)(\/answer)?$/);
  if (paper && request.method === (paper[2] ? 'POST' : 'GET')) return paper[2] ? agentOrderAnswer(request, env, agent, decodePath(paper[1])) : agentOrderAsk(request, env, url, agent, decodePath(paper[1]));
  if (request.method !== 'POST') return null;
  const goOn = url.pathname.match(/^\/api\/agent\/orders\/([^/]+)\/go-on$/);
  if (goOn) return formAiGoOn(request, env, agent, decodePath(goOn[1]));
  if (url.pathname === '/api/agent/beat') return engineBeat(request, env, agent);
  if (url.pathname === '/api/agent/evals') return engineEvals(request, env, agent);
  const facts = url.pathname.match(/^\/api\/agent\/people\/([^/]+)\/facts$/);
  return facts ? engineFacts(request, env, agent, decodePath(facts[1])) : null;
}
