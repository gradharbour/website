// Scrape Studio and Operations (docs/SCRAPE-STUDIO.md). Scrape Studio is the team's own scraper. It runs on a team computer and
// nobody can call it, so it brings its jobs here, takes the team's requests along, and says when one is done. Rules:
//   - Its key (Operations > Team > Agents, scope "scraper") opens jobs, requests and hiring contacts. Never a customer.
//   - A job is a line in a list. It becomes a customer's role only when a team member or an agent puts it on their list.
//   - Nothing about a customer goes back: an answer has counts, refused jobs and waiting requests, nothing else.
//   - One advert, one row, compared by its link without tracking (agentUrlKey). No advert text is kept.
//   - LinkedIn, Indeed and Glassdoor adverts are marked "by hand": software never applies there.
//
// Routes, agent key:
//   POST /api/agent/jobs           { event: 'jobs', jobs, gone, read_since?, open?, full?, end? } or { event: 'ping' } -> { ok, counts, rejected, asks, full? }
//   GET  /api/agent/jobs           ?status=open|closed|dropped|all &since= &after= &limit= -> { jobs, next }
//   GET  /api/agent/scrapes        -> { asks } the requests nobody has taken yet
//   POST /api/agent/scrapes/:id    { state: 'taken' | 'done' | 'failed', message?, found? } -> { ask }
// Routes, team ('ops'):
//   GET    /api/staff/jobs-found             ?q= &place= &status= &customer= &offset= -> { jobs, total, counts, studio, asks, customers?, customer? }
//   GET    /api/staff/jobs-found/contacts    ?q= &site= &offset= -> { contacts, total }
//   POST   /api/staff/scrapes                { kind, value?, place? } -> { ask }
//   DELETE /api/staff/scrapes/:id            -> { ask } cancelled
// Reading and checking 50 jobs takes about 2 of the Free plan's 10 ms of processor time.
const JF_POST_JOBS = 50;
const JF_POST_BYTES = 131072;
const JF_READ_MAX = 300;
const JF_PAGE = 25;
const JF_ASKS_WAITING = 20;
const JF_ASKS_SHOWN = 10;
const JF_STATE = 'scrape-studio';
const JF_LATE_DAYS = 3;
const JF_STATUSES = ['open', 'closed', 'dropped'];
const JF_KINDS = ['project', 'employer', 'search', 'contacts'];
const JF_ROLES = 8;
const JF_ROLE_WORDS = 6;

// ---------- One job ----------
function jfText(value, max) {
  if (typeof value !== 'string') return null;
  const clean = (/[\u0000-\u001f\u007f]|\s\s/.test(value) ? value.slice(0, max * 4).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ') : value).trim();
  return clean.length <= max ? clean || null : clean.slice(0, max).replace(/[\ud800-\udbff]$/, '').trimEnd() || null;
}

// A link a person can open safely: https, a real host, no name or password in it. Without tracking parameters.
function jfLink(value) {
  if (typeof value !== 'string' || value.length > 2000) return '';
  let url;
  try { url = new URL(value.trim()); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return '';
  const clean = agentCleanUrl(url.href);
  return clean.length > 2000 ? '' : clean;
}

function jfDay(value) {
  const text = typeof value === 'string' ? value.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(text + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : null;
}

function jfTime(value) {
  const time = typeof value === 'string' && value.length <= 40 ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

// Text as it is searched: small letters, no accents, single spaces around every word. C++, C# and R&D keep their signs.
function jfWords(...texts) {
  const text = texts.filter(Boolean).join(' ').toLowerCase();
  // Most texts are plain English: the short way saves half the processor time of a run (job-fits.mjs).
  const words = (/^[\x20-\x7e]*$/.test(text) ? text.replace(/[^a-z0-9+#&]+/g, ' ')
    : text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}+#&]+/gu, ' ')).trim();
  return words ? ' ' + words + ' ' : ' ';
}

// One record of a post checked. Returns { ok: true, row } or { ok: false, id, reason }. Pure: no database.
function jfCheckJob(record, today) {
  const id = jfText(record?.id, 120);
  if (!id) return { ok: false, id: null, reason: 'no-id' };
  const no = (reason) => ({ ok: false, id, reason });
  // Scrape Studio says "true" only when it has seen the job on the employer's own site and open.
  if (record.verdict != null && record.verdict !== 'true') return no('not-checked');
  const title = jfText(record.title, 160);
  if (!title) return no('no-title');
  const company = jfText(record.company, 160);
  if (!company) return no('no-company');
  const url = jfLink(record.url);
  if (!url) return no('no-link');
  const domain = hcDomain(record.domain);
  const site = domain && !hcWebmail(domain) && !HC_JOB_HOST.test(domain) ? hcSite(domain) : hcRoleDomain(url);
  const postedOn = jfDay(record.posted);
  const fresh = postedOn || jfDay(record.first_seen) || today;
  return { ok: true, row: { link: agentUrlKey(url), id, title, company, site: site || null, place: jfText(record.place, 160), mode: jfText(record.mode, 40),
    type: jfText(record.type, 40), pay: jfText(record.pay, 120), department: jfText(record.department, 120), url, applyUrl: jfLink(record.apply_url) || null,
    postedOn, validUntil: jfDay(record.until), foundOn: jfText(record.found_on, 60), system: jfText(record.system, 40), agency: record.agency === true ? 1 : 0,
    freshOn: fresh > today ? today : fresh, checkedAt: jfTime(record.checked_at) } };
}

// ---------- Jobs in ----------
const JF_FIELDS = [['title', 'title'], ['company', 'company'], ['company_site', 'site'], ['place', 'place'], ['mode', 'mode'], ['type', 'type'], ['pay', 'pay'],
  ['department', 'department'], ['url', 'url'], ['apply_url', 'applyUrl'], ['posted_on', 'postedOn'], ['valid_until', 'validUntil'], ['system', 'system'], ['agency', 'agency']];
// Kept too, but a change in them alone is no news.
const JF_MORE = [['studio_id', 'id'], ['found_on', 'foundOn'], ['fresh_on', 'freshOn'], ['checked_at', 'checkedAt'], ['title_words', 'titleWords'], ['more_words', 'moreWords']];
const JF_COLUMNS = [...JF_FIELDS, ...JF_MORE];
// The whole post is one statement over one JSON list, so fifty jobs cost one database call.
const JF_UPSERT = `INSERT INTO job_finds (link, ${JF_COLUMNS.map(([column]) => column).join(', ')}, sent_by, received_at, updated_at)
  SELECT json_extract(value, '$.link'), ${JF_COLUMNS.map(([, key]) => `json_extract(value, '$.${key}')`).join(', ')}, ?2, ?3, ?3 FROM json_each(?1) WHERE true
  ON CONFLICT(link) DO UPDATE SET ${JF_COLUMNS.map(([column]) => `${column} = excluded.${column}`).join(', ')}, status = 'open', closed_at = NULL, closed_reason = NULL,
    sent_by = excluded.sent_by, updated_at = excluded.updated_at
  WHERE job_finds.status <> 'open' OR (${JF_FIELDS.map(([column]) => 'job_finds.' + column).join(', ')}) IS NOT (${JF_FIELDS.map(([column]) => 'excluded.' + column).join(', ')})
  RETURNING received_at = ?3 AS created`;
const JF_GONE = `UPDATE job_finds SET status = g.how, closed_at = ?2, closed_reason = g.reason, updated_at = ?2
  FROM (SELECT json_extract(value, '$.link') AS link, json_extract(value, '$.how') AS how, json_extract(value, '$.reason') AS reason FROM json_each(?1)) AS g
  WHERE job_finds.link = g.link AND job_finds.status = 'open' RETURNING job_finds.status AS status`;
// The whole list ("full": when it was started). Its jobs get that time, so that what is not in it can go once all of it is here: when as many
// jobs carry the time as the list has. A job that came or changed after the start stays, and so does all of a list that was started later.
const JF_LISTED = "UPDATE job_finds SET listed_at = max(COALESCE(listed_at, ''), ?2) WHERE link IN (SELECT json_extract(value, '$.link') FROM json_each(?1))";
const JF_HERE = "SELECT COUNT(*) AS n FROM job_finds WHERE status = 'open' AND listed_at = ?1";
const JF_MISSING = `UPDATE job_finds SET status = 'dropped', closed_at = ?2, closed_reason = 'It is not in the whole list of Scrape Studio any more.', updated_at = ?2
  WHERE status = 'open' AND COALESCE(listed_at, '') < ?1 AND updated_at < ?1 AND (${JF_HERE}) >= ?3 RETURNING status`;
const JF_ASKS_OPEN = `SELECT id, kind, value, place, asked_at AS askedAt FROM scrape_requests WHERE state = 'waiting' ORDER BY id LIMIT ${JF_ASKS_WAITING}`;

async function jfReceive(request, env, agent) {
  const db = env.DB;
  let data;
  try {
    data = await readJson(request, JF_POST_BYTES);
  } catch (error) {
    if (error?.status === 413) fail(413, `This post is too large. Send at most ${JF_POST_JOBS} jobs, without the text of the adverts.`);
    throw error;
  }
  if (data.event === 'ping') return json({ ok: true, asks: await all(stmt(db, JF_ASKS_OPEN)) });
  if (data.event !== 'jobs') fail(422, 'Send the event "jobs" or "ping".');
  const jobs = data.jobs ?? [];
  const gone = data.gone ?? [];
  if (!Array.isArray(jobs) || !Array.isArray(gone)) fail(422, 'jobs and gone must be lists.');
  if (jobs.length > JF_POST_JOBS || gone.length > JF_POST_JOBS) fail(413, `Send at most ${JF_POST_JOBS} jobs at a time.`);
  const at = now();
  const full = data.full == null ? null : jfTime(data.full);
  if (data.full != null && (!full || Date.parse(full) > Date.parse(at) + 3600000)) fail(422, 'full must be the time this list was started. Check the clock of the computer.');
  const end = Boolean(full) && data.end === true;
  if (end && !(Number.isInteger(data.open) && data.open > 0)) fail(422, 'Say in open how many jobs the whole list has, without the refused ones.');
  const today = todayInDublin();
  const rejected = [];
  const rows = new Map();
  for (const record of jobs) {
    const check = jfCheckJob(record, today);
    if (!check.ok) rejected.push({ id: check.id, reason: check.reason });
    else if (rows.has(check.row.link)) rejected.push({ id: check.row.id, reason: 'duplicate' });
    else rows.set(check.row.link, { ...check.row, titleWords: jfWords(check.row.title), moreWords: jfWords(check.row.company, check.row.department, check.row.place) });
  }
  const shut = [];
  for (const record of gone) {
    const url = jfLink(record?.url);
    if (!url) rejected.push({ id: jfText(record?.id, 120), reason: 'no-link' });
    else shut.push({ link: agentUrlKey(url), how: record.how === 'dropped' ? 'dropped' : 'closed', reason: jfText(record.reason, 200) });
  }
  // When it was last here, since when every source was read, and how many open jobs it says should be here.
  const readSince = jfTime(data.read_since);
  const state = JSON.stringify({ at, agent: agent.name, ...(readSince ? { readSince } : {}), ...(Number.isInteger(data.open) && data.open >= 0 ? { open: data.open } : {}) });
  const list = JSON.stringify([...rows.values()]);
  const results = await batch(db, [
    stmt(db, JF_UPSERT, list, agent.name, at),
    stmt(db, JF_GONE, JSON.stringify(shut), at),
    stmt(db, `INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = json_patch(automation_state.value, excluded.value), updated_at = excluded.updated_at`, JF_STATE, state, at),
    stmt(db, JF_ASKS_OPEN),
    ...(full ? [stmt(db, JF_LISTED, list, full), stmt(db, JF_HERE, full)] : []),
    ...(end ? [stmt(db, JF_MISSING, full, at, data.open)] : []),
  ]);
  const written = results[0].results || [];
  const ended = [...(results[1].results || []), ...(end ? results[6].results || [] : [])];
  const created = written.filter((row) => row.created).length;
  const counts = { created, updated: written.length - created, unchanged: rows.size - written.length, closed: ended.filter((row) => row.status === 'closed').length,
    dropped: ended.filter((row) => row.status === 'dropped').length, rejected: rejected.length };
  // One entry for a post that brought news, with numbers only. Sending the same post again changes nothing and logs nothing.
  if (written.length || ended.length) await run(trackActivity(db, 'agent', agent, 'Jobs received from Scrape Studio', agent.name, at, { details: counts }));
  return json({ ok: true, counts, rejected, asks: results[3].results || [], ...(full ? { full: { here: results[5].results[0].n } } : {}) });
}

// ---------- Jobs out, for the agents that prepare applications ----------
const JF_SELECT = `j.id, j.title, j.company, j.company_site AS companySite, j.place, j.mode, j.type, j.pay, j.department, j.url, j.apply_url AS applyUrl,
  j.posted_on AS postedOn, j.valid_until AS validUntil, j.found_on AS foundOn, j.system, j.agency, j.fresh_on AS freshOn, j.checked_at AS checkedAt, j.status, j.closed_reason AS closedReason,
  j.updated_at AS updatedAt`;
const jfView = (row) => ({ ...row, agency: Boolean(row.agency), byHand: applydeskIsBoard(row.url, row.applyUrl) });

async function jfAgentJobs(env, url) {
  const ask = url.searchParams;
  const status = ask.get('status') || 'open';
  if (status !== 'all' && !JF_STATUSES.includes(status)) fail(422, 'status must be open, closed, dropped or all.');
  const since = ask.get('since') ? jfTime(ask.get('since')) : '';
  if (since === null) fail(422, 'since must be a date and time, for example 2026-12-23T00:00:00Z.');
  const after = Number(ask.get('after') || 0);
  const limit = Math.min(Number(ask.get('limit') || JF_READ_MAX), JF_READ_MAX);
  if (!Number.isInteger(after) || after < 0 || !Number.isInteger(limit) || limit < 1) fail(422, 'after and limit must be whole numbers.');
  const rows = await all(stmt(env.DB, `SELECT ${JF_SELECT} FROM job_finds j WHERE (j.updated_at, j.id) > (?1, ?2) AND (?3 = 'all' OR j.status = ?3)
    ORDER BY j.updated_at, j.id LIMIT ?4`, since, after, status, limit));
  const last = rows.at(-1);
  return json({ jobs: rows.map(jfView), next: rows.length === limit ? { since: last.updatedAt, after: last.id } : null });
}

// ---------- Requests ----------
const JF_ASK_SELECT = `id, kind, value, place, state, message, found, asked_at AS askedAt, taken_at AS takenAt, done_at AS doneAt`;

async function jfAgentTells(request, env, agent, id) {
  const db = env.DB;
  const data = await readJson(request, 4096);
  if (!['taken', 'done', 'failed'].includes(data.state)) fail(422, 'state must be taken, done or failed.');
  const over = data.state !== 'taken';
  const found = Number.isInteger(data.found) && data.found >= 0 ? data.found : null;
  const at = now();
  const [saved, stands] = await batch(db, [
    stmt(db, `UPDATE scrape_requests SET state = ?2, message = COALESCE(?3, message), found = COALESCE(?4, found), taken_at = COALESCE(taken_at, ?5), done_at = ?6
      WHERE id = ?1 AND state IN ('waiting', 'taken') RETURNING ${JF_ASK_SELECT}`, id, data.state, jfText(data.message, 300), found, at, over ? at : null),
    stmt(db, 'SELECT state FROM scrape_requests WHERE id = ?', id),
  ]);
  const ask = saved.results?.[0];
  if (!ask) {
    const state = stands.results?.[0]?.state;
    if (!state) fail(404, 'No request with this number.');
    fail(409, state === 'cancelled' ? 'This request was cancelled.' : 'This request is over already.');
  }
  if (over) await run(trackActivity(db, 'agent', agent, 'Scrape Studio answered a request', String(id), at, { details: { state: ask.state, kind: ask.kind, found: ask.found } }));
  return json({ ask });
}

// What the team typed, for each kind of request. It leaves this system, so a customer's details never go in: an email address is refused.
function jfAskFrom(data) {
  if (!JF_KINDS.includes(data.kind)) fail(422, 'Choose what Scrape Studio should look for.');
  const typed = field(data.value, 'What to look for', 200).replace(/\s+/g, ' ');
  const place = field(data.place, 'Place', 80).replace(/\s+/g, ' ');
  if (data.kind === 'project') return { kind: 'project', value: '', place: '' };
  if (data.kind === 'employer') {
    const domain = hcDomain(typed);
    const value = /^https:/i.test(typed) ? jfLink(typed) : domain && !hcWebmail(domain) ? domain : '';
    if (!value) fail(422, 'Enter the address of the employer’s careers page, or their website.');
    if (applydeskIsBoard(value.startsWith('https:') ? value : 'https://' + value)) fail(422, 'Scrape Studio does not read LinkedIn, Indeed or Glassdoor. Enter the employer’s own careers page.');
    return { kind: 'employer', value, place: '' };
  }
  if (data.kind === 'contacts') {
    const domain = hcSite(hcDomain(typed));
    if (!domain || hcWebmail(domain) || HC_JOB_HOST.test(domain)) fail(422, 'Enter the employer’s own website, for example their .com or .ie address.');
    return { kind: 'contacts', value: domain, place: '' };
  }
  if (typed.length < 2) fail(422, 'Enter a job title.');
  if (/@/.test(typed + place)) fail(422, 'Enter only a job title and a place. Never a customer’s name or email address.');
  return { kind: 'search', value: typed, place };
}

async function jfStaffAsk(request, env, user) {
  const db = env.DB;
  const ask = jfAskFrom(await readJson(request, 4096));
  const at = now();
  const [made, , same, waiting] = await batch(db, [
    stmt(db, `INSERT INTO scrape_requests (kind, value, place, asked_by, asked_at) SELECT ?1, ?2, ?3, ?4, ?5
      WHERE NOT EXISTS (SELECT 1 FROM scrape_requests WHERE kind = ?1 AND value = ?2 AND place = ?3 AND state IN ('waiting', 'taken'))
        AND (SELECT COUNT(*) FROM scrape_requests WHERE state = 'waiting') < ${JF_ASKS_WAITING} RETURNING ${JF_ASK_SELECT}, asked_by AS askedBy`,
    ask.kind, ask.value, ask.place, user.email, at),
    trackActivity(db, 'staff', user, 'Asked Scrape Studio', ask.kind, at, { details: ask, afterWrite: true }),
    stmt(db, `SELECT ${JF_ASK_SELECT}, asked_by AS askedBy FROM scrape_requests WHERE kind = ?1 AND value = ?2 AND place = ?3 AND state IN ('waiting', 'taken')`, ask.kind, ask.value, ask.place),
    stmt(db, "SELECT COUNT(*) AS n FROM scrape_requests WHERE state = 'waiting'"),
  ]);
  if (made.results?.length) return json({ ask: made.results[0] }, 201);
  if (same.results?.length) return json({ ask: same.results[0] });
  fail(409, `${waiting.results[0].n} requests are waiting already. Scrape Studio takes them when it next runs. Cancel one, or try again later.`);
}

async function jfStaffCancel(env, user, id) {
  const db = env.DB;
  const at = now();
  const [saved, , stands] = await batch(db, [
    stmt(db, `UPDATE scrape_requests SET state = 'cancelled', done_at = ?2 WHERE id = ?1 AND state IN ('waiting', 'taken') RETURNING ${JF_ASK_SELECT}, asked_by AS askedBy`, id, at),
    trackActivity(db, 'staff', user, 'Cancelled a Scrape Studio request', String(id), at, { afterWrite: true }),
    stmt(db, 'SELECT state FROM scrape_requests WHERE id = ?', id),
  ]);
  if (saved.results?.length) return json({ ask: saved.results[0] });
  if (!stands.results?.length) fail(404, 'This request was not found.');
  fail(409, 'This request is over already.');
}

// ---------- The team's list ----------
// A customer's target roles as they typed them, and the words each one needs in a job's title.
const jfRoles = (text) => String(text || '').split(/[,;|\n]+/).map((role) => role.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, JF_ROLES);
const JF_JOINING = new Set(['of', 'and', 'the', 'for', 'in', 'to', 'a', 'an', 'or', 'with', 'at', 'on', 'role', 'roles', 'job', 'jobs', '&']);
function jfRoleWords(text) {
  const roles = String(text || '').split(/[,;|/()\n]+|\s-\s/).map((role) => [...new Set(jfWords(role).trim().split(' '))].filter((word) => word && !JF_JOINING.has(word)).slice(0, JF_ROLE_WORDS));
  return roles.filter((words) => words.length).slice(0, JF_ROLES);
}
// A word is looked for at the start of a word. A short one (SDR, UX, PR) must be the whole word: PR is not "Production".
const jfNeedle = (word) => ' ' + word + (word.length < 4 ? ' ' : '');
// Where a customer lives, as a place to search in: "Dublin 8, Ireland" is Dublin.
const jfTown = (location) => String(location || '').split(/[,(/]/)[0].replace(/\s+\d+\w?$/, '').trim().slice(0, 80);

const jfOffset = (params) => {
  const offset = Number(params.get('offset') || 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) fail(422, 'offset must be a whole number.');
  return offset;
};

async function jfStaffList(env, url) {
  const db = env.DB;
  const ask = url.searchParams;
  const status = ask.get('status') || 'open';
  if (!JF_STATUSES.includes(status)) fail(422, 'Choose open, closed or dropped jobs.');
  const offset = jfOffset(ask);
  const params = [];
  const value = (one) => '?' + params.push(one); // its numbered place
  const where = [`j.status = ${value(status)}`];
  const customerId = field(ask.get('customer'), 'Customer', 200);
  let customer = null;
  if (customerId) {
    const row = await stmt(db, `SELECT c.id, c.email, p.name, p.location, p.target_roles AS targetRoles FROM candidates c
      LEFT JOIN candidate_profiles p ON p.candidate_id = c.id WHERE c.id = ?`, customerId).first();
    if (!row) fail(404, 'This customer was not found.');
    customer = { id: row.id, name: row.name || row.email, roles: jfRoles(row.targetRoles), place: jfTown(row.location) };
    const roles = jfRoleWords(row.targetRoles);
    // Without a target role nothing can be compared, so nothing is offered: the page asks for one.
    where.push(roles.length ? '(' + roles.map((words) => '(' + words.map((word) => `instr(j.title_words, ${value(jfNeedle(word))}) > 0`).join(' AND ') + ')').join(' OR ') + ')' : '0');
    where.push(`NOT EXISTS (SELECT 1 FROM matches m WHERE m.url = j.url AND m.candidate_id = ${value(row.id)})`);
  }
  for (const word of jfWords(field(ask.get('q'), 'Search', 100)).trim().split(' ').filter(Boolean).slice(0, 6)) {
    const start = value(' ' + word);
    where.push(`(instr(j.title_words, ${start}) > 0 OR instr(j.more_words, ${start}) > 0)`);
  }
  const place = field(ask.get('place'), 'Place', 80);
  if (place) where.push(`(lower(COALESCE(j.mode, '')) = 'remote' OR ${searchIn('j.place', value(searchWays(place)))})`);
  const { one, list } = readTogether(db);
  const filter = where.join(' AND ');
  const at = now();
  const [jobs, total, counts, state, key, asks, customers] = await Promise.all([
    list(`SELECT ${JF_SELECT}, j.closed_at AS closedAt, j.received_at AS receivedAt,
        (SELECT COUNT(*) FROM hiring_contacts h WHERE h.company_domain = j.company_site) AS contacts,
        (SELECT COUNT(*) FROM matches m WHERE m.url = j.url) AS onLists
      FROM job_finds j WHERE ${filter} ORDER BY j.fresh_on DESC, j.id DESC LIMIT ${JF_PAGE} OFFSET ?${params.length + 1}`, ...params, offset),
    one(`SELECT COUNT(*) AS n FROM job_finds j WHERE ${filter}`, ...params),
    one(`SELECT COALESCE(SUM(status = 'open'), 0) AS open, COALESCE(SUM(status = 'open' AND received_at >= ?1), 0) AS newToday,
        COALESCE(SUM(status = 'closed' AND closed_at >= ?2), 0) AS closedWeek FROM job_finds`, agentDayStart(), new Date(Date.parse(at) - 7 * 86400000).toISOString()),
    one('SELECT value FROM automation_state WHERE key = ?', JF_STATE),
    one("SELECT COUNT(*) AS n FROM agent_keys WHERE scope = 'scraper' AND revoked_at IS NULL"),
    list(`SELECT ${JF_ASK_SELECT}, asked_by AS askedBy FROM scrape_requests ORDER BY id DESC LIMIT ${JF_ASKS_SHOWN}`),
    // Whom new roles may be found for today: the service is on, a paid one covers finding jobs, and they are not leaving.
    offset ? null : list(`SELECT c.id, COALESCE(NULLIF(trim(p.name), ''), c.email) AS name FROM application_permissions s JOIN candidates c ON c.id = s.candidate_id
      LEFT JOIN candidate_profiles p ON p.candidate_id = c.id WHERE s.mode = 'active' AND EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id = c.id
        AND x.removed_at IS NULL AND x.expires_on >= ? AND x.service IN ('${AGENT_KIND_SERVICES.match.join("', '")}'))
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) ORDER BY name COLLATE NOCASE LIMIT 500`, todayInDublin()),
  ]);
  const studio = jfState(state?.value);
  return json({ jobs: jobs.map(jfView), total: total.n, counts, studio: { at: studio.at || null, readSince: studio.readSince || null, open: studio.open ?? null, key: key.n > 0 }, asks,
    ...(customers ? { customers } : {}), ...(customer ? { customer } : {}) });
}

function jfState(value) {
  try { return JSON.parse(value || '{}') || {}; } catch { return {}; }
}

// Every hiring contact, not only those of roles already sent (applydesk-contacts.mjs has those, with the drafts). People before inboxes.
async function jfStaffContacts(env, url) {
  const ask = url.searchParams;
  const offset = jfOffset(ask);
  const params = [];
  const value = (one) => '?' + params.push(one);
  const where = ['1'];
  const typed = ask.get('site') ? hcSite(hcDomain(ask.get('site'))) : '';
  if (ask.get('site') && !typed) fail(422, 'Enter the employer’s website.');
  if (typed) where.push(`company_domain = ${value(typed)}`);
  for (const word of field(ask.get('q'), 'Search', 100).split(/\s+/).filter(Boolean).slice(0, 6)) {
    where.push(searchIn("concat_ws(' ', full_name, title, company, email)", value(searchWays(word))));
  }
  const { one, list } = readTogether(env.DB);
  const [contacts, total] = await Promise.all([
    list(`SELECT id, email, full_name AS fullName, title, company, company_domain AS companyDomain, kind, verification, source, updated_at AS updatedAt FROM hiring_contacts
      WHERE ${where.join(' AND ')} ORDER BY CASE kind WHEN 'hr' THEN 0 WHEN 'talent' THEN 0 WHEN 'hiring-manager' THEN 1 WHEN 'other' THEN 2 ELSE 3 END,
        CASE verification WHEN 'printed' THEN 0 WHEN 'vendor' THEN 1 WHEN 'pattern' THEN 2 ELSE 3 END, company, email LIMIT ${JF_PAGE} OFFSET ?${params.length + 1}`, ...params, offset),
    one(`SELECT COUNT(*) AS n FROM hiring_contacts WHERE ${where.join(' AND ')}`, ...params),
  ]);
  return json({ contacts: contacts.map((contact) => ({ ...contact, kindLabel: HC_KINDS[contact.kind], verificationLabel: HC_VERIFICATION[contact.verification] })), total: total.n });
}

// The line for the owners when it stops coming (opsProblems). No key: it is switched off, not late.
function jfProblem(value, keys, at) {
  const live = keys.filter((key) => key.scope === 'scraper' && agentKeyEnds(key.createdAt) > at);
  if (!live.length) return null;
  const seen = jfState(value).at || live.map((key) => key.createdAt).sort()[0];
  if (seen >= new Date(Date.parse(at) - JF_LATE_DAYS * 86400000).toISOString()) return null;
  return ['scrape-studio:late', 'amber', 'Scrape Studio has not sent anything since ' + seen.slice(0, 10),
    'The list under Jobs found is getting old. Open Scrape Studio on the team computer and check its GradHarbour connection (docs/SCRAPE-STUDIO.md).'];
}

const jfNumber = (text) => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : fail(404, 'No request with this number.'));

// Called from agentRoute (agents.mjs) after the key is checked. null when the path is not ours.
async function scrapeStudioAgentRoute(request, env, url, agent) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/agent/jobs') {
    if (method === 'POST') return jfReceive(request, env, agent);
    if (method === 'GET') return jfAgentJobs(env, url);
    fail(405, 'Use POST to send jobs, or GET to read them.');
  }
  if (pathname === '/api/agent/scrapes') {
    if (method !== 'GET') fail(405, 'Use GET to read the requests.');
    return json({ asks: await all(stmt(env.DB, JF_ASKS_OPEN)) });
  }
  const one = pathname.match(/^\/api\/agent\/scrapes\/([^/]+)$/);
  if (one) {
    if (method !== 'POST') fail(405, 'Use POST to say how a request went.');
    return jfAgentTells(request, env, agent, jfNumber(one[1]));
  }
  return null;
}

// Called from staffRoute (staff.mjs). The role check ('ops') has already happened. null when the path is not ours.
async function scrapeStudioStaffRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/jobs-found' && method === 'GET') return jfStaffList(env, url);
  if (pathname === '/api/staff/jobs-found/contacts' && method === 'GET') return jfStaffContacts(env, url);
  if (pathname === '/api/staff/scrapes' && method === 'POST') return jfStaffAsk(request, env, user);
  const one = pathname.match(/^\/api\/staff\/scrapes\/([^/]+)$/);
  if (one && method === 'DELETE') return jfStaffCancel(env, user, jfNumber(one[1]));
  return null;
}
