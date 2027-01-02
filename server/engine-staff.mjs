// Operations > Control: the team's side of the tool that finds roles and writes CVs (docs/AGENT-LINK.md "Control"). Rules:
//   - Owners and admins change a customer. Only owners change the values for everybody (staffNeed, staff.mjs).
//   - A version guards every change: whoever saves second gets 409 with who changed it, when, and the new values.
//   - A change for one customer and for a hundred goes the same way (engineApply). Everything is read once and written as sets in one batch.
//   - The team asks with orders. Only the kinds of engine-link.mjs exist: none can apply, log in, send an email or approve.
//   - Every change is one line in the activity log. The tool sees such lines through its beat (engineBeat) and reads that customer again.
//
// Routes:
//   GET    /api/staff/engine?customer=               every customer with a service or a switch, what the tool does now, what waits
//   GET    /api/staff/engine/runs?customer=&state=&before=   50 runs, newest first
//   GET    /api/staff/engine/runs/:id                one run: its steps, what waits, its order, its roles and CVs
//   GET, PUT /api/staff/engine/defaults              the values for everybody
//   POST   /api/staff/engine/bulk                    { preview?, customers: [{ id, version }], change }
//   POST   /api/staff/engine/orders                  { preview?, customers, kind, matchId?, link?, note?, takeBack? }
//   POST   /api/staff/engine/rewrite                 { preview?, customer, approved?, fresh? }: every waiting CV of a customer again
//   GET    /api/staff/engine/scores                  the links that were scored last (engine-papers.mjs)
//   DELETE /api/staff/engine/orders/:id
//   GET, PUT /api/staff/candidates/:id/engine        one customer's settings: { version, change }
//   GET, PUT /api/staff/candidates/:id/facts         the facts a CV may use: { version, text, confirm? }
// change is one of { running }, { pausedUntil: a day after today, YYYY-MM-DD }, { dailyCap }, { goal }, { settings: { key: value, or null to take the own value away } },
// { clear: 'all' or [keys] } and { copyFrom: customer id }. A version is the switch's, a dot, and that of the own settings: "4.3".
const ENGINE_LIST = 200;
const ENGINE_BULK = 100;
const ENGINE_RUN_STATES = ['working', 'done', 'failed', 'stopped'];
const ENGINE_CHANGE_KINDS = ['running', 'pausedUntil', 'dailyCap', 'goal', 'settings', 'clear', 'copyFrom'];
const engineClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ENGINE_PAUSE_DAYS = 364; // so a day without its year has one meaning
const ENGINE_WAKE_HOUR = 8; // Irish time, on the day somebody chose
const engineLongDay = (day) => new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' });
const engineDayName = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', day: 'numeric', month: 'short' });
// "at 14:02", and with the day when that was not today.
const engineWhen = (iso) => { const date = new Date(iso); return (accessIrishDay(iso) === todayInDublin() ? '' : 'on ' + engineDayName.format(date) + ' ') + 'at ' + engineClock.format(date); };
const engineChangedBy = (row) => row?.updatedBy ? 'Changed by ' + row.updatedBy + ' ' + engineWhen(row.updatedAt) + '.' : 'Somebody else changed this.';
const engineVersion = (row) => (row?.switchVersion ?? 0) + '.' + (row?.settingsVersion ?? 0);
const engineAskedVersion = (value) => {
  const parts = typeof value === 'string' ? /^(\d{1,9})\.(\d{1,9})$/.exec(value) : null;
  if (!parts) fail(422, 'Send the version you last saw, for example "4.3".');
  return { switchVersion: Number(parts[1]), settingsVersion: Number(parts[2]) };
};

// ---------- What is read about customers ----------
// One row for each customer `c`: the switch, the goal, the own settings and the state of the facts. check: a draft newer than the confirmed text.
const ENGINE_STAFF_ROW = `c.id, c.email, c.lead_email AS lead, COALESCE(${CUSTOMER_NAME}, c.email) AS name, a.version AS switchVersion, a.updated_by AS switchBy, a.updated_at AS switchAt, a.running, a.started_at AS startedAt, a.paused_until AS pausedUntil,
  COALESCE(a.daily_cap, ${AUTOPILOT_DEFAULT_CAP}) AS dailyCap, sp.weekly_goal AS goal, e.settings_json AS settingsJson, e.version AS settingsVersion, e.updated_by AS settingsBy, e.updated_at AS settingsAt,
  CASE WHEN f.draft_at IS NOT NULL AND (f.confirmed_at IS NULL OR f.draft_at > f.confirmed_at) AND f.draft_text IS NOT f.confirmed_text THEN 'check' WHEN f.confirmed_text IS NOT NULL THEN 'confirmed' ELSE 'none' END AS facts,
  EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting, ${mailboxStateSql('c')}
  FROM candidates c ${CUSTOMER_NAME_JOINS} LEFT JOIN applydesk_autopilot a ON a.candidate_id = c.id LEFT JOIN candidate_search_preferences sp ON sp.candidate_id = c.id
  LEFT JOIN engine_settings e ON e.candidate_id = c.id LEFT JOIN customer_facts f ON f.candidate_id = c.id`;
const engineRowsOf = (db, ids) => all(stmt(db, `SELECT ${ENGINE_STAFF_ROW} WHERE c.id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids)));
// Who changed the switch or the settings last, whichever came later.
// A saved value that is no longer one of the choices: it counts as not saved, and the page still says what it was.
const engineOdd = (saved, entries, one) => Object.fromEntries(entries.filter((entry) => Object.hasOwn(saved, entry.key) && engineValue(entry, saved[entry.key], one) === undefined).map((entry) => [entry.key, saved[entry.key]]));
const engineLastChange = (row) => (row.settingsAt || '') > (row.switchAt || '') ? { updatedBy: row.settingsBy, updatedAt: row.settingsAt } : row.switchAt ? { updatedBy: row.switchBy, updatedAt: row.switchAt } : null;
const engineRunView = ({ stepsJson, waitsJson, problems, dropped, ...run }) => {
  return { ...run, silent: run.state === 'working' && run.beatAt <= engineLater(now(), -ENGINE_SILENT_MINUTES), waits: jsonOr(waitsJson, []).length, dropped: jsonOr(dropped, null), problems: runProblems(problems) };
};
const ENGINE_REPORT = 'r.found, r.built, r.avg_ats AS avgAts, r.dropped_json AS dropped, r.errors_json AS problems';
const ENGINE_RUN = `e.id, e.candidate_id AS customer, e.agent, e.order_id AS orderId, e.state, e.step, e.done, e.total, e.note, e.waits_json AS waitsJson, e.started_at AS startedAt, e.beat_at AS beatAt, e.finished_at AS finishedAt`;

// ---------- GET /api/staff/engine ----------
async function engineOverview(env, customer) {
  const db = gatherReads(env.DB); // reads asked for together go as one call
  const at = now(), today = todayInDublin();
  const [rows, services, shared, agents, spend, usage, newest, google, news, templates] = await Promise.all([
    customer ? engineRowsOf(db, [customer]) : all(stmt(db, `SELECT ${ENGINE_STAFF_ROW} WHERE c.id IN (SELECT candidate_id FROM applydesk_autopilot UNION SELECT candidate_id FROM customer_services WHERE removed_at IS NULL AND expires_on >= ?1)
      ORDER BY a.running IS NOT 1, name, c.id LIMIT ${ENGINE_LIST + 1}`, today)),
    liveAccessByCustomer(db, today), engineSharedRow(db),
    all(stmt(db, "SELECT name, last_seen_at AS lastSeenAt, app_version AS version, next_run_at AS nextRunAt FROM agent_keys WHERE scope = 'all' AND revoked_at IS NULL ORDER BY last_seen_at DESC, name")),
    crmSetting(db, 'spend'), stmt(db, "SELECT used FROM ops_usage WHERE day = ?1 AND kind = 'cloud-run'", founderDay(at)).first(), liveLastNumber(db),
    stmt(db, `SELECT ${connectUsedSql} AS used`).first(), engineNews(db), cvTemplatesOf(db),
  ]);
  if (customer && !rows.length) fail(404, 'No customer has this ID.');
  const people = rows.slice(0, ENGINE_LIST).filter((row) => customer || !row.deleting);
  const ids = JSON.stringify(people.map((row) => row.id));
  const [states, queue, week, today_, scores, reports, working, orders, more] = await Promise.all([
    autopilotStatesFor(db, people.map((row) => ({ id: row.id, services: services.get(row.id) }))),
    all(stmt(db, `SELECT candidate_id AS id, state, COUNT(*) AS n FROM applydesk_queue WHERE ${CUSTOMERS_ASKED} GROUP BY candidate_id, state`, ids)),
    all(stmt(db, `SELECT m.candidate_id AS id, COUNT(*) AS n FROM applications a ${customer ? '' : 'CROSS '}JOIN matches m ON m.id = a.match_id WHERE m.${CUSTOMERS_ASKED} AND COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) >= ? GROUP BY m.candidate_id`, ids, agentWeekStart())),
    all(stmt(db, `SELECT r.candidate_id AS id, COUNT(*) AS n ${AGENT_BUILT} GROUP BY r.candidate_id`, agentDayStart())),
    all(stmt(db, `SELECT candidate_id AS id, CAST(ROUND(AVG(ats_score)) AS INTEGER) AS score FROM application_cv_versions WHERE created_at >= ?1 AND ats_kind = 'ats-hound'${customer ? ' AND match_id IN (SELECT id FROM matches WHERE candidate_id = ?2)' : ''} GROUP BY candidate_id`, new Date(Date.parse(at) - 30 * 86400000).toISOString(), ...(customer ? [customer] : []))),
    all(stmt(db, `SELECT r.candidate_id AS customer, COALESCE(r.run_id, r.id) AS id, COALESCE(e.state, 'done') AS state, r.started_at AS startedAt, r.finished_at AS finishedAt, ${ENGINE_REPORT} FROM json_each(?1) j
      JOIN applydesk_runs r ON r.id = (SELECT x.id FROM applydesk_runs x WHERE x.candidate_id = j.value ORDER BY x.finished_at DESC LIMIT 1) LEFT JOIN engine_runs e ON e.id = r.run_id`, ids)),
    all(stmt(db, `SELECT ${ENGINE_RUN} FROM engine_runs e WHERE e.state = 'working'`)),
    all(stmt(db, "SELECT id, candidate_id AS customer, kind, match_id AS matchId, note, state, asked_by AS askedBy, asked_at AS askedAt, taken_by AS takenBy FROM engine_orders WHERE state IN ('waiting', 'taken') AND expires_at > ?1 ORDER BY id", at)),
    // The jobs that wait for a look, the day a permission to work ends, and the last day of the services, for "Service ended 20 Dec".
    all(stmt(db, `SELECT j.value AS id, ${fitWaiting('j.value')} AS jobs, (SELECT CASE WHEN json_valid(p.profile_json) THEN json_extract(p.profile_json, '$.visaExpiry') END FROM application_permissions p WHERE p.candidate_id = j.value) AS visa,
      (SELECT MAX(s.expires_on) FROM customer_services s WHERE s.candidate_id = j.value AND s.removed_at IS NULL) AS ends FROM json_each(?1) j`, ids)),
  ]);
  const by = (list, key = 'id') => new Map(list.map((row) => [row[key], row]));
  const [weekOf, todayOf, scoreOf, reportOf, workOf, moreOf] = [by(week), by(today_), by(scores), by(reports, 'customer'), by(working, 'customer'), by(more)];
  const queueOf = Map.groupBy(queue, (row) => row.id), ordersOf = Map.groupBy(orders, (order) => order.customer);
  const forAll = engineShared(shared?.value);
  const customers = people.map((row) => {
    const own = engineParse(row.settingsJson), merged = engineMerge(forAll, own), { state, missing } = states.get(row.id), about = moreOf.get(row.id);
    const counts = Object.fromEntries((queueOf.get(row.id) || []).map((item) => [item.state, item.n]));
    const running = workOf.get(row.id), report = reportOf.get(row.id);
    return { id: row.id, name: row.name, email: row.email, lead: row.lead, version: engineVersion(row), state, missing, running: row.running === 1, started: Boolean(row.startedAt), pausedUntil: row.pausedUntil, deleting: Boolean(row.deleting),
      now: running ? engineRunView(running) : null, lastRun: report ? engineRunView(report) : null, orders: ordersOf.get(row.id) || [],
      toDecide: counts['ready-to-decide'] || 0, toApply: counts['ready-to-apply'] || 0, needsPerson: counts['needs-person'] || 0, appliedThisWeek: weekOf.get(row.id)?.n || 0, goal: row.goal ?? null,
      builtToday: todayOf.get(row.id)?.n || 0, dailyCap: row.dailyCap, minFit: merged['schedule.min_fit'], jobs: { ...jobFitsPlan(merged, row.dailyCap), waiting: about.jobs }, ownSettings: Object.keys(own).filter((key) => ENGINE_BY_KEY.has(key)).length,
      cvScore: scoreOf.get(row.id)?.score ?? null, cvLimits: { goal: merged['resume.limits.aim'], lowest: merged['resume.limits.ats'] }, visaEnded: applydeskDayPast(about.visa), endedOn: about.ends && about.ends < today ? about.ends : null, facts: row.facts, mailbox: mailboxStateOf(row, at, jobMailboxEnabled(env)), changed: engineLastChange(row) };
  });
  return json({ at, logId: newest, catalogue: cvTemplateChoices(engineListed(news), templates), groups: ENGINE_GROUPS, customers, more: rows.length > ENGINE_LIST,
    tool: { agents, reads: agents.some((item) => item.version), runsToday: usage?.used || 0, runsMost: spend.cloudRuns, google: { ready: jobMailboxEnabled(env), used: google.used, most: CONNECT_MOST },
      news: { unknown: [...news.unknown].map(([key, tools]) => ({ label: ENGINE_BY_KEY.get(key).label, tools })), more: [...news.more.values()] } } });
}

// ---------- Runs ----------
async function engineRuns(env, query) {
  const customer = field(query.get('customer'), 'Customer', 200), state = query.get('state') || '';
  if (state && !ENGINE_RUN_STATES.includes(state)) fail(422, 'Choose a result: ' + ENGINE_RUN_STATES.join(', ') + '.');
  const [before = '', beforeId = ''] = field(query.get('before'), 'Page', 120).split('|');
  if (before && engineTime(before) !== before) fail(422, 'Choose a valid page.');
  const { list } = readTogether(env.DB);
  // Every condition that is not asked for stays out of the query itself, so the database takes the index that fits the rest.
  const page = "(?1 = '' OR (X.started_at, X.id) < (?1, ?2)) AND " + (customer ? 'X.candidate_id = ?3' : "?3 = ''"), order = 'ORDER BY X.started_at DESC, X.id DESC LIMIT 51';
  const name = `COALESCE(${CUSTOMER_NAME}, c.email) AS name`, joins = (table) => `JOIN candidates c ON c.id = ${table}.candidate_id ${CUSTOMER_NAME_JOINS}`;
  const [own, older] = await Promise.all([
    list(`SELECT ${ENGINE_RUN}, ${name}, ${ENGINE_REPORT} FROM engine_runs e ${joins('e')} LEFT JOIN applydesk_runs r ON r.run_id = e.id
      WHERE ${page.replaceAll('X.', 'e.')} AND ${state ? (customer ? '+' : '') + 'e.state = ?4' : "?4 = ''"} ${order.replaceAll('X.', 'e.')}`, before, beforeId, customer, state),
    // Reports of the older tool, which sends no beat. They are always finished.
    state && state !== 'done' ? [] : list(`SELECT r.id, r.candidate_id AS customer, r.agent, 'done' AS state, r.started_at AS startedAt, r.finished_at AS finishedAt, ${name}, ${ENGINE_REPORT} FROM applydesk_runs r ${joins('r')}
      WHERE r.run_id IS NULL AND ${page.replaceAll('X.', 'r.')} ${order.replaceAll('X.', 'r.')}`, before, beforeId, customer),
  ]);
  const place = (run) => run.startedAt + '|' + run.id;
  const rows = [...own, ...older].sort((a, b) => place(a) < place(b) ? 1 : -1);
  return json({ runs: rows.slice(0, 50).map(engineRunView), nextBefore: rows.length > 50 ? place(rows[49]) : null });
}

async function engineRunOne(env, id) {
  const db = env.DB;
  const run = await stmt(db, `SELECT ${ENGINE_RUN}, e.steps_json AS stepsJson, e.settings_rev AS settingsRev, COALESCE(${CUSTOMER_NAME}, c.email) AS name, ${ENGINE_REPORT}
    FROM engine_runs e JOIN candidates c ON c.id = e.candidate_id ${CUSTOMER_NAME_JOINS} LEFT JOIN applydesk_runs r ON r.run_id = e.id WHERE e.id = ?`, id).first();
  if (!run) {
    // A report of the older tool: the numbers and what went wrong. It kept no steps, roles or CVs.
    const older = await stmt(db, `SELECT r.id, r.candidate_id AS customer, r.agent, 'done' AS state, r.started_at AS startedAt, r.finished_at AS finishedAt, COALESCE(${CUSTOMER_NAME}, c.email) AS name, ${ENGINE_REPORT}
      FROM applydesk_runs r JOIN candidates c ON c.id = r.candidate_id ${CUSTOMER_NAME_JOINS} WHERE r.id = ? AND r.run_id IS NULL`, id).first();
    if (!older) fail(404, 'This run was not found.');
    return json({ run: { ...engineRunView(older), steps: [], waits: [] }, order: null, roles: [], cvs: [], older: true });
  }
  const { one, list } = readTogether(db);
  // Only what is this customer's, whatever a role or a CV says about its run.
  const [roles, cvs, order] = await Promise.all([
    list('SELECT id, company, role, location, url, decision, closed_at AS closedAt, fit_json AS fit FROM matches WHERE run_id = ?1 AND candidate_id = ?2 ORDER BY created_at, id LIMIT 200', id, run.customer),
    list(`SELECT v.id, v.match_id AS matchId, v.filename, v.created_at AS createdAt, v.ats_score AS atsScore, v.ats_detail_json AS detail, v.ats_missing_json AS missing, m.company, m.role FROM application_cv_versions v JOIN matches m ON m.id = v.match_id
      WHERE v.run_id = ?1 AND v.candidate_id = ?2 ORDER BY v.created_at, v.id LIMIT 200`, id, run.customer),
    run.orderId ? one('SELECT id, kind, match_id AS matchId, note, state, message, asked_by AS askedBy, asked_at AS askedAt FROM engine_orders WHERE id = ?1 AND candidate_id = ?2', run.orderId, run.customer) : null,
  ]);
  return json({ run: { ...engineRunView(run), steps: jsonOr(run.stepsJson, []), waits: jsonOr(run.waitsJson, []) }, order,
    roles: roles.map((role) => ({ ...role, fit: jsonOr(role.fit, null)?.score ?? null })), cvs: cvs.map(({ detail, missing, atsScore, ...cv }) => ({ ...cv, score: cvPanelScore(atsScore, detail, missing) })) });
}

// ---------- The values for everybody ----------
// A tool that reads these settings sends a beat, and a beat carries its version. The older one sends none and reads none of them.
const engineToolReads = async (db) => Boolean((await stmt(db, "SELECT EXISTS (SELECT 1 FROM agent_keys WHERE scope = 'all' AND revoked_at IS NULL AND app_version IS NOT NULL) AS reads").first())?.reads);
async function engineDefaults(env) {
  const db = gatherReads(env.DB);
  const [row, desk, spend, versions, own, agents, staff, news, templates] = await Promise.all([engineSharedRow(db), applydeskSettings(db), crmSetting(db, 'spend'),
    all(stmt(db, "SELECT key, updated_at AS version FROM crm_settings WHERE key IN ('applydesk', 'spend')")),
    all(stmt(db, `SELECT j.key, COUNT(*) AS n FROM engine_settings e, json_each(e.settings_json) j WHERE json_valid(e.settings_json) AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = e.candidate_id) GROUP BY j.key`)),
    engineToolReads(db), applydeskOwnerChoices(env), engineNews(db), cvTemplatesOf(db)]);
  const shared = engineShared(row?.value), saved = engineParse(row?.value), versionOf = (key) => versions.find((item) => item.key === key)?.version ?? '';
  return { catalogue: cvTemplateChoices(engineListed(news), templates, CV_PLACES.map((key) => shared.customer[key])), groups: ENGINE_GROUPS, customer: shared.customer, team: { ...engineTeamValues(shared), owner: desk.owner, parallel: desk.parallel, cloudRuns: spend.cloudRuns },
    odd: { ...engineOdd(engineParse(JSON.stringify(saved.customer ?? {})), engineCustomerKeys), ...engineOdd(engineParse(JSON.stringify(saved.team ?? {})), engineTeamKeys) },
    // own: how many customers have a value of their own. desk and spend: what the two other places need to be saved there (route in the list).
    own: Object.fromEntries(own.filter((item) => engineCustomerKeys.includes(ENGINE_BY_KEY.get(item.key))).map((item) => [item.key, item.n])), toolReads: agents,
    desk: { version: versionOf('applydesk'), team: staff, cloudLive: desk.cloudLive, cloudCodes: desk.cloudCodes, windowFor: desk.windowFor.length, accountAccessLive: desk.accountAccessLive }, spend: { version: versionOf('spend'), value: spend },
    version: row?.updatedAt ?? '', changed: row ? { updatedBy: row.updatedBy, updatedAt: row.updatedAt } : null };
}

async function engineDefaultsSave(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 20000);
  if (typeof data.version !== 'string') fail(422, 'Send the version you last saw.');
  const change = data.change;
  if (!engineObject(change) || !Object.keys(change).length || Object.keys(change).some((name) => !['customer', 'team'].includes(name))) fail(422, 'Send change as { customer, team }.');
  const row = await engineSharedRow(db);
  const stale = async () => json({ error: engineChangedBy(await engineSharedRow(db)), current: await engineDefaults(env) }, 409);
  if ((row?.updatedAt ?? '') !== data.version) return stale();
  const next = engineShared(row?.value), looks = CV_PLACES.map((key) => change.customer?.[key]).filter((look) => CV_TEMPLATE_ID.test(look)), held = CV_PLACES.map((key) => next.customer[key]);
  for (const look of looks) { const no = cvTemplateNo(await cvTemplateById(db, look), null, held.includes(look)); if (no) fail(422, no); }
  if (change.customer !== undefined) next.customer = engineChange(next.customer, change.customer, engineCustomerKeys);
  if (cvPlaceTwice(next, {}, change.customer)) fail(422, CV_PLACE_TWICE);
  if (change.team !== undefined) next.team = engineChange(next.team, change.team, engineTeamKeys);
  if (!engineScoresFit(next)) fail(422, ENGINE_GOAL_LOW);
  // The time is the version: two saves in one millisecond must not look alike.
  const at = [now(), row ? new Date(Date.parse(row.updatedAt) + 1).toISOString() : ''].sort().at(-1);
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO crm_settings (key, value, updated_by, updated_at) SELECT 'engine', ?1, ?2, ?3 WHERE ?4 = '' OR EXISTS (SELECT 1 FROM crm_settings WHERE key = 'engine')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at WHERE crm_settings.updated_at = ?4 RETURNING key`, JSON.stringify(next), user.email, at, data.version),
    trackActivity(db, 'staff', user, 'Changed the engine settings for everybody', 'engine', at, { afterWrite: true, details: { change: change.customer ? { ...change, customer: engineLogged(change.customer) } : change } }),
  ]);
  return saved.results?.length ? json(await engineDefaults(env)) : stale();
}

// Settings as the activity log keeps them: that there is a note for the writer, not what it says. The log stays when a customer is deleted,
// and a note may name anybody.
const engineLogged = (values) => values['gh.note'] ? { ...values, 'gh.note': 'written' } : values;

// ---------- One change, for one customer or for many ----------
// What was asked, checked. Settings are checked against the list here once; what depends on the customer comes in engineApply. one: the settings of one customer, by their own page.
function engineAskedChange(change, one = false) {
  const kinds = engineObject(change) ? Object.keys(change) : [];
  if (kinds.length !== 1 || !ENGINE_CHANGE_KINDS.includes(kinds[0])) fail(422, 'Send change with one of: ' + ENGINE_CHANGE_KINDS.join(', ') + '.');
  const [kind] = kinds, value = change[kind];
  if (kind === 'running' && typeof value !== 'boolean') fail(422, 'Send running as true or false.');
  if (kind === 'pausedUntil') {
    const today = todayInDublin(), day = crmDay(value, 'The day');
    if (!day || day <= today) fail(422, 'Choose a day after today.');
    if (day > crmNextDay(today, ENGINE_PAUSE_DAYS)) fail(422, 'Choose a day within the next year.');
  }
  if (kind === 'dailyCap' && (!Number.isInteger(value) || value < 1 || value > 20)) fail(422, 'Choose 1 to 20 CVs a day.');
  if (kind === 'goal' && value !== null && (!Number.isInteger(value) || value < 1 || value > 250)) fail(422, 'Set a weekly goal from 1 to 250, or none.');
  if (kind === 'settings') engineChange({}, value, engineCustomerKeys, one);
  if (kind === 'clear' && value !== 'all' && (!Array.isArray(value) || !value.length)) fail(422, "Send clear as 'all' or as a list of settings.");
  if (kind === 'clear' && value !== 'all') engineChange({}, Object.fromEntries(value.map((key) => [String(key), null])), engineCustomerKeys);
  if (kind === 'copyFrom' && (typeof value !== 'string' || !value || value.length > 200)) fail(422, 'Choose the customer to copy from.');
  return { kind, value, one };
}

// customers: [{ id, switchVersion, settingsVersion }]. Answers { changed: [ids], refused: [{ id, code, why }] } and with preview writes
// nothing. A refusal is for one customer and never stops the others. most: how many are changed, in the order they were asked for.
// actor: who the log says did it, 'staff' or 'system' (engineAutoStart). A pause without a day takes away the day of a pause that has one.
async function engineApply(env, user, customers, { kind, value, one }, { preview = false, most = customers.length, actor = 'staff' } = {}) {
  const db = env.DB, reads = gatherReads(db), at = now();
  const ids = customers.map((item) => item.id);
  const [rows, services, shared] = await Promise.all([engineRowsOf(reads, kind === 'copyFrom' ? [...ids, value] : ids), kind === 'running' && value ? liveAccessByCustomer(reads, todayInDublin()) : new Map(), engineSharedRow(reads)]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const forAll = engineShared(shared?.value);
  const source = kind === 'copyFrom' ? byId.get(value) : null;
  if (kind === 'copyFrom' && !source) fail(404, 'The customer to copy from was not found.');
  // The note for the writer is about one person, so it is never copied. Nor is a lowest score under the one for everybody: engineValue does not know it here.
  const looks = kind === 'settings' ? [...new Set(CV_PLACES.map((key) => value[key]))].filter((look) => CV_TEMPLATE_ID.test(look)) : [], found = await Promise.all(looks.map((look) => cvTemplateById(reads, look)));
  const copied = source && Object.fromEntries(Object.entries(engineParse(source.settingsJson)).filter(([key, item]) => key !== 'gh.note' && engineCustomerKeys.includes(ENGINE_BY_KEY.get(key)) && engineValue(ENGINE_BY_KEY.get(key), item) !== undefined));
  // Nor is a template that is only for the other customer.
  for (const key of CV_PLACES) if (copied && CV_TEMPLATE_ID.test(copied[key]) && (await cvTemplateById(reads, copied[key]))?.customer !== null) delete copied[key];
  const starting = kind === 'running' && value ? rows.map((row) => ({ id: row.id, services: services.get(row.id) })) : [];
  const [states, may] = starting.length ? await Promise.all([autopilotStatesFor(reads, starting), applydeskEligibleFor(reads, starting.map((row) => row.id))]) : [];

  const refused = [], good = [];
  for (const asked of customers) {
    const row = byId.get(asked.id);
    const no = (code, why) => { refused.push({ id: asked.id, code, why }); };
    if (!row) { no('unknown', 'No customer has this ID.'); continue; }
    if (row.deleting) { no('deleting', BLOCK_DELETING); continue; }
    const onSwitch = ['running', 'pausedUntil', 'dailyCap'].includes(kind);
    const expected = onSwitch ? asked.switchVersion : asked.settingsVersion;
    if (expected !== ((onSwitch ? row.switchVersion : row.settingsVersion) ?? 0)) {
      no('changed', engineChangedBy(onSwitch ? { updatedBy: row.switchBy, updatedAt: row.switchAt } : { updatedBy: row.settingsBy, updatedAt: row.settingsAt }));
      continue;
    }
    const old = engineParse(row.settingsJson);
    let next = old;
    if (kind === 'running') {
      if ((row.running === 1) === value && (value || !row.pausedUntil)) { no('same', value ? 'Already running.' : 'Not running.'); continue; }
      if (value) {
        // A pause is no obstacle to starting. Everything else that stops the team from acting for this customer is.
        const { state, missing } = states.get(asked.id), { reason } = may.get(asked.id);
        if (reason === BLOCK_EXPIRED) { no('visa', reason); continue; }
        if (!['ready', 'paused'].includes(state)) { no(state, missing.join(' ')); continue; }
      }
    } else if (kind === 'pausedUntil') {
      if (!row.startedAt) { no('not-started', 'Not started yet, so there is nothing to pause.'); continue; }
      if (row.running !== 1 && row.pausedUntil === value) { no('same', 'Paused until that day already.'); continue; }
    } else if (kind === 'dailyCap' ? row.switchVersion !== null && row.dailyCap === value : kind === 'goal' && (row.goal ?? null) === value) { no('same', 'Nothing to change.'); continue; }
    else if (kind !== 'dailyCap' && kind !== 'goal') {
      if (kind === 'copyFrom') next = { ...copied, ...(Object.hasOwn(old, 'gh.note') ? { 'gh.note': old['gh.note'] } : {}) };
      else next = kind === 'settings' ? engineChange(old, value, engineCustomerKeys, one) : value === 'all' ? {} : Object.fromEntries(Object.entries(old).filter(([key]) => !value.includes(key)));
      // Only when this change moves one of the two scores. When everybody's lowest score went over this customer's goal, the tool gets the goal
      // lifted to it (engineMerge), and every other setting can still be changed.
      const scored = ['resume.limits.ats', 'resume.limits.aim'].some((key) => next[key] !== old[key]);
      if (scored && !engineScoresFit(forAll, next)) { no('scores', ENGINE_GOAL_LOW); continue; }
      const keys = (item) => JSON.stringify(Object.keys(item).sort().map((key) => [key, item[key]]));
      if (keys(next) === keys(old)) { no('same', 'Nothing to change.'); continue; }
      // An archived template that this customer has already may change its place.
      const wrong = looks.map((look, index) => cvTemplateNo(found[index], asked.id, CV_PLACES.some((key) => (old[key] ?? forAll.customer[key]) === look))).find(Boolean) || (kind === 'settings' && cvPlaceTwice(forAll, next, value) && CV_PLACE_TWICE);
      if (wrong) { no('template', wrong); continue; }
    }
    if (good.length < most) good.push({ id: asked.id, expected, json: JSON.stringify(next), tracking: trackingId(at), wasRunning: row.running === 1, before: kind === 'running' ? null : kind === 'pausedUntil' ? row.pausedUntil : kind === 'dailyCap' ? row.dailyCap : kind === 'goal' ? row.goal ?? null : engineLogged(old) });
  }
  if (preview || !good.length) return { changed: good.map((item) => item.id), refused };

  const sent = JSON.stringify(good);
  const switching = kind === 'running' || kind === 'pausedUntil', onSwitch = switching || kind === 'dailyCap';
  const table = onSwitch ? 'applydesk_autopilot' : 'engine_settings';
  // Won: this customer's row carries exactly the version this change makes. Everything that follows from the change is written only for those.
  const won = `FROM json_each(?1) r JOIN ${table} t ON t.candidate_id = r.value ->> 'id' WHERE t.version = (r.value ->> 'expected') + 1 AND t.updated_at = ?2 AND t.updated_by = ?3`;
  const label = { running: value ? 'ApplyJet started' : 'ApplyJet paused', pausedUntil: kind === 'pausedUntil' && 'ApplyJet paused until ' + engineLongDay(value), dailyCap: 'ApplyJet daily cap set to ' + value, goal: value ? 'Set the weekly goal to ' + value + ' applications' : 'Removed the weekly goal',
    settings: 'Changed the engine settings', clear: 'Changed the engine settings to the shared values', copyFrom: 'Changed the engine settings to those of another customer' }[kind];
  // The log says what was copied, not from whom.
  const change = kind === 'copyFrom' ? { settings: copied } : { [kind]: kind === 'settings' ? engineLogged(value) : value };
  const line = `json_object('before', json_extract(r.value, '$.before'), 'change', json(?6)${user.computer ? ", 'computer', ?8" : ''})`; // which computer it was, as in trackActivity
  const [saved] = await batch(db, [
    onSwitch ? stmt(db, `INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, paused_until, version, updated_by, updated_at)
        SELECT c.id, ?4, ?5, ?6, ?7, (r.value ->> 'expected') + 1, ?3, ?2 FROM json_each(?1) r JOIN candidates c ON c.id = r.value ->> 'id'
        WHERE r.value ->> 'expected' = 0 OR EXISTS (SELECT 1 FROM applydesk_autopilot x WHERE x.candidate_id = c.id)
        ON CONFLICT(candidate_id) DO UPDATE SET ${switching ? 'running = excluded.running, paused_until = excluded.paused_until, started_at = COALESCE(applydesk_autopilot.started_at, excluded.started_at)' : 'daily_cap = excluded.daily_cap'},
          version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at WHERE applydesk_autopilot.version = excluded.version - 1 RETURNING candidate_id AS id, version`,
      sent, at, user.email, kind === 'running' && value ? 1 : 0, kind === 'dailyCap' ? value : AUTOPILOT_DEFAULT_CAP, kind === 'running' && value ? at : null, kind === 'pausedUntil' ? value : null)
      : stmt(db, `INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at)
        SELECT c.id, r.value ->> 'json', (r.value ->> 'expected') + 1, ?3, ?2 FROM json_each(?1) r JOIN candidates c ON c.id = r.value ->> 'id'
        WHERE r.value ->> 'expected' = 0 OR EXISTS (SELECT 1 FROM engine_settings x WHERE x.candidate_id = c.id)
        ON CONFLICT(candidate_id) DO UPDATE SET settings_json = excluded.settings_json, version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at
        WHERE engine_settings.version = excluded.version - 1 RETURNING candidate_id AS id, version`, sent, at, user.email),
    ...(kind === 'goal' ? [stmt(db, `INSERT INTO candidate_search_preferences (candidate_id, weekly_goal) SELECT t.candidate_id, ?4 ${won}
      ON CONFLICT(candidate_id) DO UPDATE SET weekly_goal = excluded.weekly_goal`, sent, at, user.email, value)] : []),
    // Only who was running hears of a pause: another day, or no day any more, is no news for the customer.
    ...(switching ? applydeskSwitchMails(db, kind === 'running' && value ? won : won + " AND r.value ->> 'wasRunning' = 1", kind === 'running' && value, [sent, at, user.email]) : []),
    stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
      SELECT r.value ->> 'tracking', ?7, ?4, ?3, ?5, t.candidate_id, ?2, t.candidate_id, CASE WHEN json_type(r.value, '$.before') = 'null' THEN NULL WHEN length(${line}) > 4000 THEN '{"truncated":true}' ELSE ${line} END ${won}`,
    sent, at, user.email, user.id, label, JSON.stringify(change), actor, ...(user.computer ? [user.computer] : [])),
  ]);
  const changed = new Set((saved.results || []).map((row) => row.id));
  for (const item of good) if (!changed.has(item.id)) refused.push({ id: item.id, code: 'changed', why: 'Somebody else changed this just now.' });
  if (kind === 'running' && value && changed.size) await applydeskQueueWaiting(db, [...changed], at);
  return { changed: [...changed], refused };
}

// ---------- Customers who start by themselves ----------
// A step of the 5-minute job (automations.mjs) with two kinds of customers, one start a check. It presses the same Start as Control, for one customer a time and the newest service first, so whatever stops the button stops it too: an
// expired permission to work, an ended service, a missing CV, missing facts, a deletion.
// 1. Who was paused until a day (paused_until), from 08:00 in Dublin on that day, whatever the switch below says: a person chose the day. Who
//    cannot start then loses the day and stays paused, with a line in the log, so nobody starts weeks later by surprise.
// 2. Ready customers nobody ever started, when an owner turned on "Start ready customers by themselves" (team.autoStart). One the team paused
//    without a day stays paused. Nobody of these starts outside the support hours or on an Irish public holiday (applydeskTeamHours, as for the reminder), because
// the customer gets an email with the start. With nobody to start it asks one question for both, so the hours come with the customers; a
// start takes at most 8. Returns the customer started, or null.
const ENGINE_START_LOOK = 100;
async function engineAutoStart(env, at = now()) {
  const live = `FROM customer_services s WHERE s.candidate_id = p.candidate_id AND +s.removed_at IS NULL AND +s.expires_on >= ?1 AND s.service IN ('${AGENT_STAGE_SERVICES.apply.join("', '")}')`;
  const today = todayInDublin(Date.parse(at)), due = Date.parse(at) >= dublinToUtc(today, ENGINE_WAKE_HOUR, 0).valueOf() ? today : crmNextDay(today, -1);
  const found = await all(stmt(env.DB, `SELECT * FROM (SELECT a.candidate_id AS id, a.version AS switchVersion, NULL AS support, 1 AS due FROM applydesk_autopilot a
      WHERE a.paused_until <= ?2 AND a.running = 0 ORDER BY a.paused_until, a.candidate_id LIMIT ${ENGINE_START_LOOK})
    UNION ALL SELECT * FROM (SELECT p.candidate_id AS id, COALESCE(a.version, 0) AS switchVersion, (SELECT value FROM crm_settings WHERE key = 'support') AS support, 0 AS due
    FROM crm_settings g CROSS JOIN application_permissions p LEFT JOIN applydesk_autopilot a ON a.candidate_id = p.candidate_id
    WHERE g.key = 'engine' AND json_extract(g.value, '$.team.autoStart') = 1
      AND p.mode = 'active' AND a.started_at IS NULL AND COALESCE(a.running, 0) = 0 AND EXISTS (SELECT 1 ${live}) AND EXISTS (SELECT 1 FROM candidate_cvs v WHERE v.candidate_id = p.candidate_id)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = p.candidate_id)
    ORDER BY (SELECT MAX(s.granted_at) ${live}) DESC, p.candidate_id LIMIT ${ENGINE_START_LOOK})`, today, due));
  const paused = found.filter((row) => row.due);
  if (paused.length) {
    const { changed, refused } = await engineApply(env, applydeskSystem(), paused, { kind: 'running', value: true }, { most: 1, actor: 'system' });
    if (changed.length) return changed[0];
    await engineStayPaused(env, refused.filter((row) => row.code !== 'changed').map((row) => ({ ...row, version: paused.find((item) => item.id === row.id).switchVersion, tracking: trackingId(at) })), at);
    return null;
  }
  const waiting = found;
  if (!waiting.length || !applydeskTeamHours(crmSettingOf('support', waiting[0].support).hours, at)) return null;
  const { changed } = await engineApply(env, applydeskSystem(), waiting, { kind: 'running', value: true }, { most: 1, actor: 'system' });
  return changed[0] ?? null;
}

// The day has come and they cannot start: the day goes, the log says why, and the lead gets a task (without a lead, the owner of the queue), because
// somebody counted on that day. Nobody is asked to start a customer whose account is being deleted.
async function engineStayPaused(env, list, at) {
  if (!list.length) return;
  const db = env.DB, sent = JSON.stringify(list), { id, email } = applydeskSystem(), owner = await applydeskNotifyOwner(db, env);
  await batch(db, [
    stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
      SELECT r.value ->> 'tracking', 'system', ?3, ?4, 'ApplyJet paused, not started again on the chosen day', a.candidate_id, ?2, a.candidate_id, json_object('why', r.value ->> 'why')
      FROM json_each(?1) r JOIN applydesk_autopilot a ON a.candidate_id = r.value ->> 'id' AND a.version = r.value ->> 'version' AND a.paused_until IS NOT NULL AND a.running = 0`, sent, at, id, email),
    stmt(db, `INSERT INTO staff_tasks (id, title, notes, status, priority, assignee_email, due_on, checklist, position, created_by, created_at, updated_at, candidate_id)
      SELECT 'not-started-' || (r.value ->> 'tracking'), 'ApplyJet did not start again', 'The pause ended today, but ApplyJet could not start for this customer. ' || rtrim(r.value ->> 'why', '. ') || '. When this is put right, press Start in Control.',
        'todo', 'high', CASE WHEN c.lead_email IS NULL THEN ?3 END, ?4, '[]', ?5, 'applydesk', ?2, ?2, c.id
      FROM json_each(?1) r JOIN applydesk_autopilot a ON a.candidate_id = r.value ->> 'id' AND a.version = r.value ->> 'version' AND a.paused_until IS NOT NULL AND a.running = 0 JOIN candidates c ON c.id = a.candidate_id
      WHERE r.value ->> 'code' <> 'deleting' AND (c.lead_email IS NOT NULL OR ?3 IS NOT NULL)`, sent, at, owner, todayInDublin(Date.parse(at)), Date.parse(at)),
    stmt(db, `UPDATE applydesk_autopilot SET paused_until = NULL, version = version + 1, updated_at = ?2, updated_by = ?3 WHERE running = 0 AND EXISTS (SELECT 1 FROM json_each(?1) r WHERE r.value ->> 'id' = candidate_id AND r.value ->> 'version' = version)`, sent, at, email),
  ]);
}

async function engineBulk(request, env, user) {
  const data = await readJson(request, 65536);
  if (data.preview !== undefined && typeof data.preview !== 'boolean') fail(422, 'Send preview as true or false.');
  if (!Array.isArray(data.customers) || !data.customers.length || data.customers.length > ENGINE_BULK) fail(422, 'Choose 1 to ' + ENGINE_BULK + ' customers.');
  const customers = data.customers.map((item) => {
    if (typeof item?.id !== 'string' || !item.id || item.id.length > 200) fail(422, 'Send each customer with id and version.');
    return { id: item.id, ...engineAskedVersion(item.version) };
  });
  if (new Set(customers.map((item) => item.id)).size !== customers.length) fail(422, 'Send each customer once.');
  user.tracked = true; // engineApply writes one line for each customer it changed. A look beforehand and a refusal change nothing.
  const { changed, refused } = await engineApply(env, user, customers, engineAskedChange(data.change), { preview: data.preview === true });
  return json({ preview: data.preview === true, changed: changed.length, customers: changed, refused });
}

// ---------- One customer's settings ----------
async function engineCustomer(env, user, id) {
  const db = gatherReads(env.DB);
  const [[row], services, shared, parts, may, desk] = await Promise.all([engineRowsOf(db, [id]), agentLiveServices(db, id), engineSharedRow(db), stmt(db, `SELECT ${ENGINE_REV} FROM candidates c WHERE c.id = ?`, id).first(), applydeskEligibleFor(db, [id]), applydeskSettings(db)]);
  if (!row) fail(404, 'No customer has this ID.');
  const settingsRev = engineRev(parts, services, shared?.updatedAt);
  // since: when the tool first began a run with exactly this.
  const [states, used, toolReads, news, templates] = await Promise.all([autopilotStatesFor(db, [{ id, services }]), stmt(db, 'SELECT MIN(started_at) AS since FROM engine_runs WHERE candidate_id = ? AND settings_rev = ?', id, settingsRev).first(), engineToolReads(db), engineNews(db), cvTemplatesOf(db, id)]);
  const { state, missing } = states.get(id);
  const saved = engineParse(row.settingsJson), forAll = engineShared(shared?.value), own = engineChangeless(saved), chosen = engineTemplate(forAll, own, templates);
  return { customer: { id, name: row.name, email: row.email }, catalogue: cvTemplateChoices(engineListed(news), templates, CV_PLACES.flatMap((key) => [own[key], forAll.customer[key]])).filter((entry) => entry.who === 'ops').map((entry) => engineLowerShown(entry, own[entry.key], user.isOwner)), groups: ENGINE_GROUPS.filter((group) => group.id !== 'team'), version: engineVersion(row),
    state, missing: may.get(id).reason === BLOCK_EXPIRED ? [...missing, BLOCK_EXPIRED] : missing, visaEnded: may.get(id).reason === BLOCK_EXPIRED, deleting: Boolean(row.deleting), running: row.running === 1, started: Boolean(row.startedAt), pausedUntil: row.pausedUntil, dailyCap: row.dailyCap, goal: row.goal ?? null,
    template: chosen.template ? { id: chosen.id, name: chosen.template.name, values: chosen.template.values } : null, // one of ours: what it says counts before the values for everybody
    own, odd: engineOdd(saved, engineCustomerKeys, true), shared: forAll.customer, settings: { ...engineMerge(forAll, own, templates), ...Object.fromEntries(CV_PLACES.map((key) => [key, key === 'resume.template' ? chosen.id : cvPlaceSaid(forAll, own, key)])) }, settingsRev, toolReads, usedSince: used?.since ?? null, facts: row.facts, changed: engineLastChange(row),
    realForms: { on: desk.windowFor.includes(id), mayChange: Boolean(user.isOwner) } }; // may the ApplyJet window fill in the real forms of this customer (applydeskPutOn)?
}
// The lower choices of a setting (ENGINE_ATS_OWN) stand on the page of one customer: all of them for an owner, and for an admin the one that counts now.
const engineLowerShown = (entry, now_, isOwner) => (entry.lower ? { ...entry, choices: [...engineChoices(entry.lower.filter((value) => isOwner || value === now_)), ...entry.choices] } : entry);
// The own values that still fit the list, as the merge sees them.
const engineChangeless = (saved) => Object.fromEntries(engineCustomerKeys.filter((entry) => Object.hasOwn(saved, entry.key) && engineValue(entry, saved[entry.key], true) !== undefined).map((entry) => [entry.key, saved[entry.key]]));

async function engineCustomerSave(request, env, user, id) {
  const data = await readJson(request, 20000);
  user.tracked = true;
  const asked = engineAskedChange(data.change, true);
  if (asked.kind === 'settings' && !user.isOwner && ENGINE_ATS_OWN.includes(asked.value['resume.limits.ats'])) fail(403, 'Only an owner sets a lowest ATS score under ' + ENGINE_ATS_LOWEST + '.');
  const { refused: [no] } = await engineApply(env, user, [{ id, ...engineAskedVersion(data.version) }], asked);
  if (no && no.code !== 'same') {
    if (no.code === 'unknown') fail(404, no.why);
    if (no.code === 'scores') fail(422, no.why);
    return json({ error: no.why, code: no.code, current: await engineCustomer(env, user, id) }, 409);
  }
  return json(await engineCustomer(env, user, id));
}

// ---------- A customer's facts ----------
// What a person has to settle first: a line that says "to be confirmed", and what the program could not read out of the CV (facts_draft in applyjet/tools/gradharbour.py):
// a job without its title and dates, or a CV without text.
const ENGINE_OPEN_FACT = /to be confirmed|^\W*missing: one line for each job|no text could be read/i;
// The program marks every part of its draft and says so in a paragraph at the top. Whoever reads the draft and presses Confirm confirms all parts, so nobody has to
// take the marks out by hand. A mark on a line of its own stays: that one is a real question.
const engineFactsRead = (text) => (text || '').split('\n').filter((line) => !/^\*\*DRAFT, to be confirmed\.\*\*/.test(line)).map((line) => line.replace(/^(## .*\S) \(to be confirmed\)\s*$/, '$1')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
const engineOpenFacts = (text) => (text || '').split('\n').filter((line) => ENGINE_OPEN_FACT.test(line)).map((line) => line.trim().slice(0, 200)).slice(0, 50);
// Skills that open adverts ask for and that no fact of the customer proves, as the program wrote them when the facts could not reach the lowest score (thin in
// applyjet/gradharbour/truth.py): [{ word, roles }], the ones that most roles wait for first. A person says which of them are true. text: what is confirmed by now.
const FACTS_ASKED = 'Confirm what is true: ', FACTS_WORDS = 24;
const factsSay = (text, word) => new RegExp('(?<![\\p{L}\\p{N}])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'iu').test(text);
function engineFactsAsked(rows, text) {
  const words = new Map();
  for (const { said } of rows) for (const word of (said.split(FACTS_ASKED)[1] || '').split(', ').map((one) => one.trim()).filter((one) => one && one.length <= 60)) {
    const key = word.toLowerCase();
    words.set(key, { word: words.get(key)?.word || word, roles: (words.get(key)?.roles || 0) + 1 });
  }
  return [...words.values()].filter(({ word }) => !factsSay(text, word)).sort((a, b) => b.roles - a.roles || (a.word < b.word ? -1 : 1)).slice(0, FACTS_WORDS);
}

async function engineFactsPage(env, id) {
  const { one, list } = readTogether(env.DB);
  const [person, row, cv, thin] = await Promise.all([one('SELECT id, EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = candidates.id) AS deleting FROM candidates WHERE id = ?', id), one('SELECT * FROM customer_facts WHERE candidate_id = ?', id),
    one('SELECT id, filename, created_at AS createdAt FROM candidate_cvs WHERE candidate_id = ?', id),
    // The newest word about each role that still waits without a CV, out of the last runs that said so.
    list(`SELECT w.value ->> 'text' AS said, MAX(e.at) AS at FROM (SELECT waits_json, started_at AS at FROM engine_runs WHERE candidate_id = ? AND state <> 'working' AND waits_json LIKE '%${FACTS_ASKED.trim()}%' ORDER BY started_at DESC LIMIT 30) e,
      json_each(e.waits_json) w JOIN matches m ON m.id = w.value ->> 'matchId' AND m.closed_at IS NULL AND m.withdrawn_at IS NULL AND m.review_cv_id IS NULL AND m.decision <> 'declined'
      WHERE w.value ->> 'kind' = 'fact' GROUP BY m.id`, id)]);
  if (!person) fail(404, 'No customer has this ID.');
  const drafted = factJobs(engineFactsRead(row?.draft_text)).text, newer = Boolean(row?.draft_at && (!row.confirmed_at || row.draft_at > row.confirmed_at) && row.draft_text !== row.confirmed_text);
  const confirmed = factJobs(row?.confirmed_text), shown = newer ? factJobs(drafted) : confirmed; // jobs: as they are read, ask: what a person has to write in another way first
  return { deleting: Boolean(person.deleting), view: { state: newer ? 'check' : row?.confirmed_text ? 'confirmed' : 'none', version: row?.version ?? 0, cv, open: engineOpenFacts(newer ? drafted : row?.confirmed_text), asked: engineFactsAsked(thin, (newer ? drafted : row?.confirmed_text) || ''),
    jobs: shown.jobs, ask: factJobsSay(shown), draft: row?.draft_text ? { text: drafted, cvId: row.draft_cv_id, at: row.draft_at } : null,
    confirmed: row?.confirmed_text ? { text: confirmed.text, cvId: row.confirmed_cv_id, by: row.confirmed_by, at: row.confirmed_at } : null } };
}

// Confirmed: the task about it is done (engineFactsTask, engine-link.mjs). waited: a draft was there and nothing was confirmed yet, or roles waited for a skill that is confirmed now, so the work had stopped to
// wait for it. The next free computer is asked to go on at once then and not with its next hour: the same order that "Run now" gives. Only when this save won.
function engineFactsGoOn(db, id, user, at, waited) {
  const mine = 'EXISTS (SELECT 1 FROM customer_facts f WHERE f.candidate_id = ?1 AND f.confirmed_at = ?2 AND f.confirmed_by = ?3)';
  return [
    stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?2, done_by = ?3, updated_at = ?2 WHERE candidate_id = ?1 AND title = '${ENGINE_FACTS_TASK}' AND created_by = 'applydesk' AND status <> 'done' AND ${mine}`, id, at, user.email),
    ...(waited ? [engineTidyOrders(db, at), stmt(db, `INSERT INTO engine_orders (candidate_id, kind, match_id, note, asked_by, asked_at, expires_at) SELECT candidate_id, 'run', '', NULL, ?3, ?2, ?4 FROM applydesk_autopilot
      WHERE candidate_id = ?1 AND running = 1 AND ${mine} ON CONFLICT(candidate_id, kind, match_id) WHERE state IN ('waiting', 'taken') DO NOTHING`, id, at, user.email, engineLater(at, ENGINE_ORDER_HOURS * 60))] : []),
  ];
}

// Without confirm the text is kept as the draft. With confirm it becomes the only text a CV may use, and the tool's draft stays beside it. Each job in it gets the one form that the
// checks read (fact-jobs.mjs); facts with a job that cannot be read are not confirmed, for the computers would write CV after CV and refuse them all.
async function engineFactsSave(request, env, user, id) {
  const db = env.DB;
  const data = await readJson(request, 262144);
  const read = factJobs(engineFactsRead(engineFactsText(data.text))), { text } = read;
  if (!text || text.length > ENGINE_FACTS_MAX) fail(422, 'Write the facts, up to ' + ENGINE_FACTS_MAX + ' characters.');
  if (!Number.isSafeInteger(data.version) || data.version < 0) fail(422, 'Send the version you last saw.');
  if (data.confirm !== undefined && typeof data.confirm !== 'boolean') fail(422, 'Send confirm as true or false.');
  const open = engineOpenFacts(text);
  if (data.confirm && open.length) fail(422, 'Clear this line first: "' + open[0] + '".' + (open.length > 1 ? ' ' + (open.length - 1) + ' more wait as well.' : ''));
  if (data.confirm && read.unread.length) fail(422, factJobsSay(read));
  const { deleting, view } = await engineFactsPage(env, id);
  if (deleting) fail(409, BLOCK_DELETING);
  const stale = async () => json({ error: 'The facts changed in the meantime. Look at the new text first.', current: (await engineFactsPage(env, id)).view }, 409);
  if (view.version !== data.version) return stale();
  // helps: it says now what a role waited for. Both ways the work can go on at once.
  const at = now(), helps = view.asked.some(({ word }) => factsSay(text, word)), waited = Boolean(data.confirm && (helps || !view.confirmed && view.draft));
  const [saved] = await batch(db, [
    data.confirm ? stmt(db, `INSERT INTO customer_facts (candidate_id, confirmed_text, confirmed_cv_id, confirmed_by, confirmed_at, version, updated_at) SELECT c.id, ?2, ?3, ?4, ?5, 1, ?5 FROM candidates c WHERE c.id = ?1 AND (?6 = 0 OR EXISTS (SELECT 1 FROM customer_facts f WHERE f.candidate_id = c.id))
        ON CONFLICT(candidate_id) DO UPDATE SET confirmed_text = excluded.confirmed_text, confirmed_cv_id = excluded.confirmed_cv_id, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, version = customer_facts.version + 1,
          updated_at = excluded.updated_at WHERE customer_facts.version = ?6 RETURNING version`, id, text, view.cv?.id ?? null, user.email, at, data.version)
      : stmt(db, `INSERT INTO customer_facts (candidate_id, draft_text, draft_cv_id, draft_at, version, updated_at) SELECT c.id, ?2, ?3, ?4, 1, ?4 FROM candidates c WHERE c.id = ?1 AND (?5 = 0 OR EXISTS (SELECT 1 FROM customer_facts f WHERE f.candidate_id = c.id))
        ON CONFLICT(candidate_id) DO UPDATE SET draft_text = excluded.draft_text, draft_at = excluded.draft_at, version = customer_facts.version + 1, updated_at = excluded.updated_at
        WHERE customer_facts.version = ?5 RETURNING version`, id, text, view.cv?.id ?? null, at, data.version),
    trackActivity(db, 'staff', user, data.confirm ? 'Facts confirmed' : 'Facts changed', id, at, { candidateId: id, afterWrite: true }),
    ...(data.confirm ? engineFactsGoOn(db, id, user, at, waited) : []),
  ]);
  if (!saved.results?.length) return stale();
  // cvsWrong: how many waiting CVs say something else about the jobs now (cvFactsMark). goesOn: a computer was asked to go on with this customer.
  const cvsWrong = data.confirm ? await cvFactsMark(db, id) : undefined;
  return json({ ...(await engineFactsPage(env, id)).view, cvsWrong, ...(waited ? { goesOn: Boolean(await stmt(db, "SELECT 1 AS yes FROM engine_orders WHERE candidate_id = ? AND kind = 'run' AND state IN ('waiting', 'taken')", id).first()) } : {}) });
}

// ---------- Orders ----------
const ENGINE_NO = { deleting: BLOCK_DELETING, stopped: BLOCK_SERVICE_STOPPED, paused: BLOCK_PAUSED, off: BLOCK_SERVICE_OFF, ended: BLOCK_ENDED };
// given, paper: an order from the window of a CV (cv-papers.mjs), which says more than the page Control can.
async function engineOrder(request, env, user, given = null, paper = null) {
  const db = env.DB;
  const data = given || await readJson(request, 65536);
  const kind = Object.hasOwn(ENGINE_ORDER_KINDS, data.kind) ? ENGINE_ORDER_KINDS[data.kind] : null;
  if (!kind) fail(422, 'Choose what to ask for: ' + Object.keys(ENGINE_ORDER_KINDS).join(', ') + '.');
  if (!Array.isArray(data.customers) || !data.customers.length || data.customers.length > ENGINE_BULK || data.customers.some((id) => typeof id !== 'string' || !id || id.length > 200)) fail(422, 'Choose 1 to ' + ENGINE_BULK + ' customers.');
  if (kind.paper && !paper) fail(422, '"' + kind.label + '" is asked for in the window of the role.');
  const ids = [...new Set(data.customers)];
  const link = kind.link ? engineScoreLink(env, data.link) : null;
  const matchId = link ? await engineLinkMark(link) : field(data.matchId, 'Role', 100);
  if (kind.role || link ? !matchId || ids.length !== 1 : matchId) fail(422, link ? 'Choose one customer.' : kind.role ? '"' + kind.label + '" needs one customer and one role.' : '"' + kind.label + '" is for a customer, not for one role.');
  const ask = link || paper ? JSON.stringify(paper || { link }) : null;
  const writes = ['cv', 'edit'].includes(data.kind); // both bring a new version, so only one of them is open for a role
  const note = field(data.note, 'Note', 500) || null;
  if (data.takeBack !== undefined && typeof data.takeBack !== 'boolean') fail(422, 'Send takeBack as true or false.');
  if (data.preview !== undefined && typeof data.preview !== 'boolean') fail(422, 'Send preview as true or false.');
  const at = now(), asked = JSON.stringify(ids);
  const [, open, people, started, [role]] = (await batch(db, [engineTidyOrders(db, at),
    stmt(db, `SELECT id, candidate_id AS customer, asked_at AS askedAt FROM engine_orders WHERE state IN ('waiting', 'taken') AND kind IN (SELECT value FROM json_each(?2)) AND match_id = ?3 AND candidate_id IN (SELECT value FROM json_each(?1))`, asked, JSON.stringify(writes ? ['cv', 'edit'] : [data.kind]), matchId),
    stmt(db, enginePeopleSql('SELECT value FROM json_each(?2)'), todayInDublin(), asked),
    stmt(db, `SELECT candidate_id AS id FROM applydesk_autopilot WHERE ${CUSTOMERS_ASKED} AND running = 1`, asked),
    stmt(db, `SELECT m.id, m.decision, m.closed_at AS closedAt, q.state, q.taken_by, q.taken_at, EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AS sent, (SELECT a.status FROM applications a WHERE a.match_id = m.id) AS status
      FROM matches m LEFT JOIN applydesk_queue q ON q.match_id = m.id WHERE m.id = ?1 AND m.candidate_id = ?2`, matchId, ids[0])])).map((result) => result.results || []);
  const byId = new Map(people.map((row) => [row.candidateId, enginePersonOf(row)]));
  const running = new Set(started.map((row) => row.id)), openBy = new Map(open.map((row) => [row.customer, row]));
  const refused = [];
  const already = (order) => ({ customer: order.customer, code: 'open', orderId: order.id, why: 'Already asked ' + engineWhen(order.askedAt) + '.' });
  const good = ids.filter((id) => {
    const no = (code, why) => { refused.push({ customer: id, code, why }); return false; };
    const person = byId.get(id);
    if (!person) return no('unknown', 'No customer has this ID.');
    const why = engineStop(person);
    if (why) return no(why, ENGINE_NO[why]);
    if (openBy.has(id)) { refused.push(already(openBy.get(id))); return false; }
    // Looking for roles is the daily work, which Start begins. A CV or a letter for one role can be asked for at any time.
    if (!kind.role) return running.has(id) || no('not-started', 'Press Start for this customer first.');
    if (!role) return no('unknown-role', 'This role is not one of this customer\'s.');
    if (kind.interview) return role.status === 'interview' || no('no-interview', INTERVIEW_OVER);
    if (role.sent) return no('sent', 'This role is already applied for. What was sent stays as it is.');
    if (role.closedAt || role.state === 'closed') return no('closed', 'This job is closed.');
    if (role.decision === 'declined') return no('declined', 'The team declined this role.');
    if (writes && role.decision === 'approved') {
      if (holds(role)) return no('taken', role.taken_by + ' is working on this role now.');
      if (!data.takeBack) return no('approved', 'This role is approved. A new CV takes the approval back, and the team decides again.');
    }
    return true;
  });
  user.tracked = true; // each order writes its own line, a look beforehand and a refusal none
  if (data.preview) return json({ preview: true, asked: good.map((customer) => ({ customer })), refused });
  const takeBack = writes && good.length && role.decision === 'approved';
  const mine = 'EXISTS (SELECT 1 FROM engine_orders o WHERE o.candidate_id = ?2 AND o.kind IN (\'cv\', \'edit\') AND o.match_id = ?1 AND o.asked_at = ?3 AND o.asked_by = ?4)';
  const [saved] = good.length ? await batch(db, [
    stmt(db, `INSERT INTO engine_orders (candidate_id, kind, match_id, note, asked_by, asked_at, expires_at) SELECT c.id, ?2, ?3, ?4, ?5, ?6, ?7 FROM json_each(?1) j JOIN candidates c ON c.id = j.value
      WHERE ?2 NOT IN ('cv', 'edit') OR NOT EXISTS (SELECT 1 FROM engine_orders o WHERE o.candidate_id = c.id AND o.kind IN ('cv', 'edit') AND o.match_id = ?3 AND o.state IN ('waiting', 'taken'))
      ON CONFLICT(candidate_id, kind, match_id) WHERE state IN ('waiting', 'taken') DO NOTHING RETURNING id, candidate_id AS customer`, JSON.stringify(good), data.kind, matchId, note, user.email, at, engineLater(at, ENGINE_ORDER_HOURS * 60)),
    // As a new CV does (saveTailoredCv): the approval goes, and the role is back in Ready to decide, also when it had no place in the queue.
    ...(ask ? [stmt(db, `INSERT INTO engine_order_papers (order_id, candidate_id, ask_json) SELECT o.id, o.candidate_id, ?6 FROM engine_orders o WHERE o.candidate_id = ?1 AND o.kind = ?2 AND o.match_id = ?3 AND o.state = 'waiting'
        AND o.asked_at = ?4 AND o.asked_by = ?5 ON CONFLICT(order_id) DO NOTHING`, good[0], data.kind, matchId, at, user.email, ask)] : []),
    ...(takeBack ? [
      stmt(db, `UPDATE matches SET decision = 'pending', decided_at = NULL WHERE id = ?1 AND candidate_id = ?2 AND decision = 'approved' AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?1) AND ${mine}`, matchId, good[0], at, user.email),
      stmt(db, `UPDATE applydesk_queue SET state = 'ready-to-decide', taken_by = NULL, taken_at = NULL, state_at = ?3, updated_at = ?3 WHERE match_id = ?1 AND candidate_id = ?2 AND state IN ('ready-to-apply', 'needs-person', 'waiting-customer')
        AND EXISTS (SELECT 1 FROM matches WHERE id = ?1 AND decision = 'pending') AND ${mine}`, matchId, good[0], at, user.email),
      stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) SELECT id, candidate_id, 'ready-to-decide', ?3, ?3 FROM matches WHERE id = ?1 AND candidate_id = ?2 AND decision = 'pending' AND ${mine}
        ON CONFLICT(match_id) DO NOTHING`, matchId, good[0], at, user.email),
      applydeskTaskDone(db, matchId, at)] : []),
    stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
      SELECT j.value ->> 'tracking', 'staff', ?2, ?3, ?4, CASE ?8 WHEN '' THEN o.candidate_id ELSE ?8 END, ?5, o.candidate_id, ?6 FROM json_each(?1) j
        JOIN engine_orders o INDEXED BY engine_orders_open ON o.candidate_id = j.value ->> 'id' AND o.kind = ?7 AND o.match_id = ?8 AND o.state IN ('waiting', 'taken') AND o.asked_at = ?5 AND o.asked_by = ?3`,
    JSON.stringify(good.map((id) => ({ id, tracking: trackingId(at) }))), user.id, user.email, 'Asked the engine: ' + kind.label + (takeBack ? ', approval taken back' : ''), at, JSON.stringify({ kind: data.kind, note: Boolean(note), computer: user.computer }), data.kind, matchId),
  ]) : [{ results: [] }];
  const made = new Set(saved.results.map((row) => row.customer));
  // Pressed twice in the same moment, or "Edit" and "Improve CV": one was let through, and the other hears about it.
  for (const id of good) if (!made.has(id)) refused.push(already({ customer: id, id: null, askedAt: at }));
  return json({ asked: saved.results, refused }, saved.results.length ? 201 : 200);
}

// Every waiting CV of one customer again, after a change of their facts or settings. A CV waits as long as nothing was sent and the job is open.
// Left out, with how many: those a person works on, those somebody asked for already, those a person uploaded, and, unless the team ticks them,
// the approved ones (their approval goes back) and those written after the last change. The oldest CV comes first. All of it counts in the limit
// of the day (bulk = 1, AGENT_BUILT): only as many are asked for as there is room today, and the rest another day.
const ENGINE_BULK_OPEN = `SELECT COUNT(*) FROM engine_orders o WHERE o.candidate_id = c.id AND o.bulk = 1 AND o.state IN ('waiting', 'taken')
  AND NOT EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.match_id = o.match_id AND v.order_id = o.id)`;
async function engineRewrite(request, env, user) {
  const db = env.DB, data = await readJson(request, 2048), id = field(data.customer, 'Customer', 200, true);
  for (const name of ['preview', 'approved', 'fresh']) if (data[name] !== undefined && typeof data[name] !== 'boolean') fail(422, 'Send ' + name + ' as true or false.');
  const at = now();
  const [, [person], roles, [day]] = (await batch(db, [engineTidyOrders(db, at), stmt(db, enginePeopleSql('?2'), todayInDublin(), id),
    stmt(db, `SELECT m.id, m.decision, q.taken_by, q.taken_at, v.created_at AS writtenAt, v.ats_kind AS kind,
        EXISTS (SELECT 1 FROM engine_orders o WHERE o.candidate_id = m.candidate_id AND o.match_id = m.id AND o.kind IN ('cv', 'edit') AND o.state IN ('waiting', 'taken')) AS asked
      FROM matches m JOIN application_cv_versions v ON v.id = m.review_cv_id LEFT JOIN applydesk_queue q ON q.match_id = m.id
      WHERE m.candidate_id = ?1 AND m.decision <> 'declined' AND m.closed_at IS NULL AND COALESCE(q.state, '') NOT IN ('applied', 'reply', 'closed') AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)
      ORDER BY v.created_at, m.id LIMIT 500`, id),
    stmt(db, `SELECT COALESCE((SELECT daily_cap FROM applydesk_autopilot WHERE candidate_id = c.id), ${AUTOPILOT_DEFAULT_CAP}) AS dailyCap, (SELECT COUNT(*) ${AGENT_BUILT} AND r.candidate_id = c.id) AS built, (${ENGINE_BULK_OPEN}) AS open,
        MAX(COALESCE((SELECT confirmed_at FROM customer_facts WHERE candidate_id = c.id), ''), COALESCE((SELECT updated_at FROM engine_settings WHERE candidate_id = c.id), ''), COALESCE((SELECT updated_at FROM crm_settings WHERE key = 'engine'), '')) AS changedAt
      FROM candidates c WHERE c.id = ?2`, agentDayStart(), id)])).map((result) => result.results || []);
  if (!person) fail(404, 'No customer has this ID.');
  const stop = engineStop(enginePersonOf(person));
  if (stop) fail(409, ENGINE_NO[stop]);
  const left = { taken: 0, asked: 0, hand: 0, approved: 0, fresh: 0 }, skip = (why) => { left[why] += 1; return false; };
  const waiting = roles.filter((role) => (holds(role) ? skip('taken') : role.asked ? skip('asked') : role.kind !== 'ats-hound' ? skip('hand')
    : role.decision === 'approved' && !data.approved ? skip('approved') : day.changedAt && role.writtenAt > day.changedAt && !data.fresh ? skip('fresh') : true));
  const room = Math.max(0, day.dailyCap - day.built - day.open), chosen = waiting.slice(0, Math.min(room, ENGINE_BULK));
  const answer = { waiting: waiting.length, now: chosen.length, dailyCap: day.dailyCap, room, left };
  user.tracked = true; // each order writes its own line, a look beforehand none
  if (data.preview || !chosen.length) return json({ preview: data.preview === true, ...answer, asked: 0 });
  const mine = "SELECT match_id FROM engine_orders WHERE candidate_id = ?1 AND kind = 'cv' AND bulk = 1 AND asked_at = ?2 AND asked_by = ?3", back = chosen.some((role) => role.decision === 'approved');
  // Everything is looked at once more while it is written: a role that somebody took, sent or decided in the meantime stays as it is, and of two
  // who press in the same moment only one asks.
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO engine_orders (candidate_id, kind, match_id, asked_by, asked_at, expires_at, bulk) SELECT m.candidate_id, 'cv', m.id, ?3, ?2, ?5, 1 FROM json_each(?4) j JOIN matches m ON m.id = j.value ->> 'id' AND m.candidate_id = ?1
        LEFT JOIN applydesk_queue q ON q.match_id = m.id
      WHERE m.decision = j.value ->> 'decision' AND m.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id) AND NOT (q.taken_by IS NOT NULL AND q.taken_at > ?6)
        AND NOT EXISTS (SELECT 1 FROM engine_orders e WHERE e.candidate_id = ?1 AND e.kind = 'edit' AND e.match_id = m.id AND e.state IN ('waiting', 'taken'))
        AND (SELECT (${ENGINE_BULK_OPEN}) FROM candidates c WHERE c.id = ?1) = ?7 AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = ?1)
      ON CONFLICT(candidate_id, kind, match_id) WHERE state IN ('waiting', 'taken') DO NOTHING RETURNING id`, id, at, user.email, JSON.stringify(chosen.map(({ id: match, decision }) => ({ id: match, decision }))), engineLater(at, ENGINE_ORDER_HOURS * 60), takeCutoff(), day.open),
    // As with one CV (engineOrder): the approval goes, and the role is back in Ready to decide.
    ...(back ? [
      stmt(db, `UPDATE matches SET decision = 'pending', decided_at = NULL WHERE candidate_id = ?1 AND decision = 'approved' AND id IN (${mine})`, id, at, user.email),
      stmt(db, `UPDATE applydesk_queue SET state = 'ready-to-decide', taken_by = NULL, taken_at = NULL, state_at = ?2, updated_at = ?2 WHERE candidate_id = ?1 AND state IN ('ready-to-apply', 'needs-person', 'waiting-customer') AND match_id IN (${mine})
        AND EXISTS (SELECT 1 FROM matches m WHERE m.id = match_id AND m.decision = 'pending')`, id, at, user.email),
      stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) SELECT id, candidate_id, 'ready-to-decide', ?2, ?2 FROM matches WHERE candidate_id = ?1 AND decision = 'pending' AND id IN (${mine}) ON CONFLICT(match_id) DO NOTHING`, id, at, user.email),
      stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?2, updated_at = ?2 WHERE status <> 'done' AND id IN (SELECT task_id FROM applydesk_queue WHERE state <> 'needs-person' AND match_id IN (${mine}))`, id, at, user.email)] : []),
    stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
      SELECT j.value ->> 'tracking', 'staff', ?4, ?3, 'Asked the engine: Write the CV, with all waiting ones', o.match_id, ?2, ?1, ?6 FROM json_each(?5) j
        JOIN engine_orders o ON o.candidate_id = ?1 AND o.kind = 'cv' AND o.bulk = 1 AND o.match_id = j.value ->> 'id' AND o.asked_at = ?2 AND o.asked_by = ?3`,
    id, at, user.email, user.id, JSON.stringify(chosen.map((role) => ({ id: role.id, tracking: trackingId(at) }))), JSON.stringify({ kind: 'cv', bulk: true })),
  ]);
  if (!saved.results.length) fail(409, 'These CVs changed in the meantime. Look again how many wait.');
  return json({ preview: false, ...answer, now: saved.results.length, asked: saved.results.length }, 201);
}

async function engineOrderCancel(env, user, id) {
  const db = env.DB, at = now();
  const row = /^\d{1,15}$/.test(id) ? await stmt(db, 'SELECT state, candidate_id AS customer FROM engine_orders WHERE id = ?', Number(id)).first() : null;
  if (!row) fail(404, 'This order was not found.');
  const [cancelled] = await batch(db, [stmt(db, "UPDATE engine_orders SET state = 'cancelled', done_at = ?1, lease_until = NULL WHERE id = ?2 AND state IN ('waiting', 'taken') RETURNING id", at, Number(id)),
    trackActivity(db, 'staff', user, 'Took an order back from the engine', id, at, { candidateId: row.customer, afterWrite: true })]);
  if (!cancelled.results?.length && row.state !== 'cancelled') fail(409, 'This order has already ended.');
  return json({ cancelled: true });
}

// ---------- The routes ----------
async function engineStaffRoute(request, env, url, user) {
  const { pathname, searchParams } = url, { method } = request;
  const only = (...methods) => { if (!methods.includes(method)) fail(405, 'Use ' + methods.join(' or ') + ' here.'); };
  const one = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(engine|facts)$/);
  if (one) {
    only('GET', 'PUT');
    const id = decodePath(one[1]);
    if (one[2] === 'engine') return method === 'GET' ? json(await engineCustomer(env, user, id)) : engineCustomerSave(request, env, user, id);
    return method === 'GET' ? json((await engineFactsPage(env, id)).view) : engineFactsSave(request, env, user, id);
  }
  if (pathname !== '/api/staff/engine' && !pathname.startsWith('/api/staff/engine/')) return null;
  const part = pathname.slice('/api/staff/engine'.length);
  if (part === '') { only('GET'); return engineOverview(env, field(searchParams.get('customer'), 'Customer', 200)); }
  if (part === '/defaults') { only('GET', 'PUT'); return method === 'GET' ? json(await engineDefaults(env)) : engineDefaultsSave(request, env, user); }
  if (part === '/runs') { only('GET'); return engineRuns(env, searchParams); }
  if (part === '/bulk') { only('POST'); return engineBulk(request, env, user); }
  if (part === '/orders') { only('POST'); return engineOrder(request, env, user); }
  if (part === '/rewrite') { only('POST'); return engineRewrite(request, env, user); }
  if (part === '/scores') { only('GET'); return engineScores(env); }
  const run = part.match(/^\/runs\/([^/]+)$/);
  if (run) { only('GET'); return engineRunOne(env, decodePath(run[1])); }
  const order = part.match(/^\/orders\/([^/]+)$/);
  if (order) { only('DELETE'); return engineOrderCancel(env, user, decodePath(order[1])); }
  return null;
}
