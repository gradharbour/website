// Agent link (docs/AGENT-LINK.md). ApplyJet agents (Claude Code on a team machine) find jobs, tailor CVs, apply on
// employer portals and track outcomes for each person, and sync every step here. Rules that keep data clean:
//   - Each agent signs every call with its own key (Operations > Team > Agents, owner only). Only the key's SHA-256
//     is stored, and a revoked key stops at once.
//   - Every call names one person by candidate id AND email. Anything that is not that person's is refused (404).
//   - One agent per person per step at a time (agent_leases), so two agents never do the same work twice.
//   - Every record carries a 32-hex key. A repeated key returns the first result and changes nothing.
//   - Jobs are compared by canonical link within one person only, against their matches and the engine's work.
//   - An application must name the SHA-256 of the exact CV the team approved for that job.
//   - Each CV carries its ATS Hound score and, from migration 0022, the score's breakdown and missing keywords.
//   - ApplyJet's fit for a match is kept for the team only. The person sees the match notes, never the fit.
//   - Writes go through the staff functions, so the same checks apply and each one is in the activity log.
//   - Paused means paused: no new role, no CV and no find or tailor lease for a customer the team paused (agentAllowed).
// Beats, orders, evaluations and facts are in engine-link.mjs, the settings in engine-settings.mjs.
const AGENT_KEY = /^gha_[A-Za-z0-9_-]{43}$/;
const AGENT_NAME = /^[a-z][a-z0-9-]{1,39}$/;
const AGENT_RECORD_KEY = /^[0-9a-f]{32}$/;
// What a key opens (migration 0047). 'all': an agent that works for customers. 'scraper': Scrape Studio, which brings jobs and hiring
// contacts and never sees a customer (scrape-studio.mjs).
const AGENT_SCOPES = ['all', 'scraper'];
const AGENT_SHA256 = /^[0-9a-f]{64}$/;
// The answer repeats the schema that was sent, so an older tool sees no change.
const AGENT_SCHEMAS = ['gradharbour.applydesk.push.v2', 'gradharbour.applyjet.push.v3'];
const AGENT_STAGE_KIND = { find: 'match', tailor: 'cv', apply: 'application', track: 'status' };
const AGENT_KIND_STAGE = { match: 'find', cv: 'tailor', application: 'apply', status: 'track', close: 'track', email: 'track', deliverable: 'tailor' };
const AGENT_SYNC_KINDS = ['match', 'application', 'status', 'close', 'email', 'deliverable'];
// agent_records keeps the first four kinds; its kind list cannot change, so the later kinds have their own ledger.
// An employer email (kind email) is its own ledger: application_updates keeps its record key (migration 0024).
const AGENT_EXTRA_KINDS = new Set(['close', 'deliverable']);
const AGENT_SYNC_LIMIT = 50;
// Database calls one sync request may use (the Free plan's limit is 50), and the most one record can need. A record the call has no
// room left for is answered 'rejected' with 503 and is sent again (agentSync; QA 23 Dec 2026, D2).
const AGENT_SYNC_CALLS = 45;
const AGENT_RECORD_CALLS = 9;
// The ATS Hound score a tailored CV needs (apply-desk core.ATS_FLOOR). Only a past application's CV, sent before the person
// joined, may be lower: it is kept as it was sent and can never be used for a new application (audit 16 Dec 2026, item 47).
// 85 since 30 December 2026 (Deepak: "minimum while applying is 85+"); it was 60. A job whose advert the confirmed facts can't reach
// waits with the words a person may confirm (applyjet/gradharbour/truth.py, thin), and no CV gets words that nobody confirmed.
const AGENT_ATS_FLOOR = 85;
// An owner may give one customer a lower one (ENGINE_ATS_OWN, engine-settings.mjs; Akshay, 2 January 2027). As SQL: the lowest score of this customer, and whether a CV has it.
// A lowest score over 85 is a wish to the tool and stops no CV here.
const ATS_OWN = '$."resume.limits.ats"';
const atsFloor = (customer) => `COALESCE((SELECT lo.settings_json ->> '${ATS_OWN}' FROM engine_settings lo WHERE lo.candidate_id = ${customer} AND lo.settings_json ->> '${ATS_OWN}' IN (${ENGINE_ATS_OWN.join(', ')})), ${AGENT_ATS_FLOOR})`;
const atsEnough = (v) => `(${v}.ats_score >= ${AGENT_ATS_FLOOR} OR ${v}.ats_score >= ${atsFloor(v + '.candidate_id')})`; // whoever has 85 needs no look at the settings
// The same out of settings that are read already.
const atsFloorOf = (own) => (ENGINE_ATS_OWN.includes(own['resume.limits.ats']) ? own['resume.limits.ats'] : AGENT_ATS_FLOOR);
const AGENT_COVER_MAX = 6000;
// The paid services (server/service-access.mjs) that cover new work. Finding jobs is Job Search Support or Application Support;
// tailoring a CV for one job and applying are Application Support; each deliverable has its own services. When the
// last service that covers a piece of work expires, or an owner removes it in Operations, agents stop that work for the
// person. Outcomes (status, close, email) are still recorded, so nothing already sent is lost.
const AGENT_KIND_SERVICES = { match: ['application-support', 'job-search'], cv: ['application-support'], application: ['application-support'] };
const AGENT_DELIVERABLE_SERVICES = { ...SERVICE_WORK, 'cover-letter': ['application-support', ...SERVICE_WORK['cover-letter']] };
const AGENT_STAGE_SERVICES = { find: AGENT_KIND_SERVICES.match, apply: AGENT_KIND_SERVICES.application,
  tailor: [...new Set([...AGENT_KIND_SERVICES.cv, ...Object.values(AGENT_DELIVERABLE_SERVICES).flat()])] };
const AGENT_ANY_SERVICE = [...new Set(Object.values(AGENT_STAGE_SERVICES).flat())];
// Tracking parameters only. Parameters that can carry a job id (gh_jid, id, jobId, ref, ...) are always kept.
const AGENT_TRACKING = /^(utm_[a-z_]+|gh_src|lever-[a-z]+|source|src|trid|trk|trkinfo|trackingid|refid|fbclid|gclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi)$/i;

// Keys made before expiry started (AGENT_KEY_SINCE, ops-alerts.mjs) count from that day, so none stops on the day of release.
const agentKeyEnds = (createdAt) => new Date(Math.max(Date.parse(createdAt), Date.parse(AGENT_KEY_SINCE)) + AGENT_KEY_DAYS * 86400000).toISOString();

function agentNewKey() {
  return 'gha_' + jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function agentFromRequest(request, env) {
  const header = request.headers.get('Authorization') || '';
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!AGENT_KEY.test(key)) fail(401, 'Send a valid agent key.');
  const agent = await stmt(env.DB, `SELECT k.name, k.scope, k.last_seen_at AS lastSeenAt, k.created_at AS createdAt, k.key_hash AS keyHash, k.holder, k.label, k.system, k.works, a.enabled, a.role, a.access
    FROM agent_keys k LEFT JOIN booking_access a ON a.email = k.holder WHERE k.key_hash = ? AND k.revoked_at IS NULL`, await serviceHex(jobEncoder.encode(key))).first();
  if (!agent) fail(401, 'Send a valid agent key.');
  // The computer of a teammate (computers.mjs) works as long as that person is an owner or an admin, whatever else went wrong.
  if (agent.holder && !computerHolderMay(env, agent.holder, agent)) fail(401, 'The person of this computer is no longer on the team.');
  // A key works for AGENT_KEY_DAYS (ops-alerts.mjs) from when it was made; the owners get an alert 14 days before it ends.
  if (agentKeyEnds(agent.createdAt) <= now()) fail(401, 'This agent key has expired. An owner can make a new one in Operations > Team.');
  const at = now();
  if (!agent.lastSeenAt || Date.parse(at) - Date.parse(agent.lastSeenAt) > 60000) {
    await run(stmt(env.DB, 'UPDATE agent_keys SET last_seen_at = ? WHERE name = ?', at, agent.name));
  }
  return { id: 'agent:' + agent.name, email: 'agent:' + agent.name, name: agent.name, scope: agent.scope, isOwner: false, isAgent: true,
    keyHash: agent.keyHash, holder: agent.holder, label: agent.label, system: agent.system, works: agent.works, createdAt: agent.createdAt };
}

// A job link without tracking parameters (stored and shown), and its comparison key, which also ignores case, www.,
// parameter order and a trailing slash. Fragments are dropped unless they are app routes (#/ or #!).
const PLAIN_PATH = /^(?:\/(?!\.)[a-z0-9._~-]*)*$/i;
function agentTidyUrl(href) {
  const url = new URL(href);
  for (const name of [...url.searchParams.keys()]) if (AGENT_TRACKING.test(name)) url.searchParams.delete(name);
  if (!/^#[!/]/.test(url.hash)) url.hash = '';
  return url;
}
const agentCleanUrl = (href) => agentTidyUrl(href).href;

function agentUrlKey(href) {
  // The queue compares up to 1,600 adverts in one answer: a plain link without a query comes out the same without the parsing.
  const plain = PLAIN_LINK.exec(href), path = plain && href.slice(plain[0].length);
  if (plain && PLAIN_PATH.test(path)) return (plain[0].replace(/^(https?:\/\/)www\./i, '$1') + (path.replace(/\/+$/, '') || '/')).toLowerCase();
  let url;
  try { url = agentTidyUrl(href); } catch { return ''; }
  url.searchParams.sort();
  url.hostname = url.hostname.replace(/^www\./, '');
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href.toLowerCase();
}

// The team paused the daily work for customer `c`: it was started once and is off now. Never started is not paused.
const AGENT_PAUSED = 'EXISTS (SELECT 1 FROM applydesk_autopilot z WHERE z.candidate_id = c.id AND z.started_at IS NOT NULL AND z.running = 0)';

async function agentPerson(db, candidateId, email) {
  const id = typeof candidateId === 'string' ? candidateId.trim() : '';
  const address = cleanEmail(email);
  const person = id && id.length <= 200 && address ? await stmt(db, `SELECT c.id AS candidateId, c.email, c.created_at AS createdAt, ${CUSTOMER_NAME} AS name, s.mode, ${AGENT_PAUSED} AS paused,
      EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id) AS deleting
    FROM candidates c ${CUSTOMER_NAME_JOINS}
    LEFT JOIN application_permissions s ON s.candidate_id = c.id
    WHERE c.id = ? AND c.email = ? COLLATE NOCASE`, id, address).first() : null;
  if (!person) fail(404, 'No person with this candidate id and email.');
  person.joinedOn = accessIrishDay(person.createdAt);
  person.services = await agentLiveServices(db, person.candidateId);
  return person;
}

// The person's paid services that are live today (given, not removed, not past their expiry date), soonest end first.
async function agentLiveServices(db, candidateId) {
  const today = todayInDublin();
  const rows = await all(stmt(db, `SELECT service, purchased_on AS purchasedOn, expires_on AS expiresOn FROM customer_services
    WHERE candidate_id = ? AND removed_at IS NULL AND expires_on >= ? ORDER BY expires_on, service`, candidateId, today));
  return rows.map((row) => ({ service: row.service, label: SERVICE_ACCESS.get(row.service) || row.service, purchasedOn: row.purchasedOn,
    expiresOn: row.expiresOn, daysLeft: accessDayCount(today, row.expiresOn) }));
}

// New work (find, tailor, apply, deliverables) needs the person's application service on AND a live paid service that
// covers it. Outcomes of past applications, and jobs that closed, can still be recorded while either is off. Nothing
// happens for a person who stopped the service or asked for deletion. services: the paid services that cover this
// work; null skips that check (a deliverable of an unknown kind, which its own check then refuses). endedStatus: 409 when
// an agent asks to take a lease, 403 on a write (sync, CV): a run that held a lease when the service ended is stopped.
// The team's pause is always 409. It stops what is new (roles, CVs, deliverables, and with them the find and tailor
// leases). An application, a status, an email, a closed job and the end of a run report what already happened, so they still pass.
const AGENT_PAUSE_STOPS = ['match', 'cv', 'deliverable'];
function agentAllowed(person, kind, services = AGENT_KIND_SERVICES[kind] || null, endedStatus = 409) {
  if (person.deleting) fail(409, 'This person asked for their data to be deleted. Stop all work for them.');
  if (person.mode === 'withdrawn') fail(409, 'Application Support is stopped for this person. Stop all work for them.');
  if (['status', 'close', 'email'].includes(kind)) return;
  if (person.mode !== 'active') fail(409, 'This person’s application service is not on. Do no new work for them.');
  if (services && !person.services.some((live) => services.includes(live.service))) {
    fail(endedStatus, 'This person has no live paid service for this work (it ended, was removed or was never given): it needs '
      + services.map((service) => SERVICE_ACCESS.get(service) || service).join(' or ') + '. Do no new work for them.');
  }
  if (person.paused && AGENT_PAUSE_STOPS.includes(kind)) fail(409, 'The team paused the daily work for this person. Do no new work for them until it is started again.');
}

async function agentHoldsLease(db, agent, candidateId, stage) {
  const lease = await stmt(db, 'SELECT 1 AS held FROM agent_leases WHERE candidate_id = ? AND stage = ? AND agent = ? AND expires_at > ?',
    candidateId, stage, agent.name, now()).first();
  if (!lease) fail(409, `Take the ${stage} lease for this person first.`);
}

// A record may carry the ids it is about (matchId, cvId, applicationId). They must all be this person's: an id of
// another customer, or one that does not exist, is refused the same way (404) before anything is written.
async function agentOwnsIds(db, person, ids) {
  const { one } = readTogether(db);
  const checks = { matchId: 'SELECT 1 AS ok FROM matches WHERE id = ?1 AND candidate_id = ?2',
    cvId: `SELECT 1 AS ok FROM application_cv_versions WHERE id = ?1 AND candidate_id = ?2
      UNION ALL SELECT 1 FROM candidate_cvs WHERE id = ?1 AND candidate_id = ?2`,
    applicationId: 'SELECT 1 AS ok FROM applications a JOIN matches m ON m.id = a.match_id WHERE a.id = ?1 AND m.candidate_id = ?2' };
  const given = Object.entries(ids).filter(([, value]) => value !== undefined && value !== null);
  for (const [name, value] of given) if (typeof value !== 'string' || !value || value.length > 100) fail(422, 'Send ' + name + ' as text.');
  const owned = await Promise.all(given.map(([name, value]) => one(checks[name], value, person.candidateId)));
  given.forEach(([name], index) => { if (!owned[index]) fail(404, 'This ' + name.replace(/Id$/, '') + ' is not this person\'s.'); });
}

// A key is used once across both ledgers. agentUsedKeys: what each of these keys was used for, by key.
async function agentUsedKeys(db, keys) {
  const named = 'IN (SELECT value FROM json_each(?1))';
  const rows = await all(stmt(db, `SELECT key, candidate_id AS candidateId, kind, result_id AS resultId FROM agent_records WHERE key ${named}
    UNION ALL SELECT key, candidate_id, kind, result_id FROM agent_records_extra WHERE key ${named}
    UNION ALL SELECT record_key, candidate_id, 'email', id FROM application_updates WHERE record_key ${named}`, JSON.stringify(keys)));
  return new Map(rows.map((row) => [row.key, row]));
}

async function agentLedger(db, key, person, kind, used = null) {
  const prior = (used || await agentUsedKeys(db, [key])).get(key);
  if (prior && (prior.candidateId !== person.candidateId || prior.kind !== kind)) fail(409, 'This record key was already used for another record.');
  return prior?.resultId || null;
}

function agentRecord(db, key, person, kind, agent, resultId) {
  const ledger = AGENT_EXTRA_KINDS.has(kind) ? 'agent_records_extra' : 'agent_records';
  return stmt(db, `INSERT INTO ${ledger} (key, candidate_id, kind, agent, result_id, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO NOTHING`, key, person.candidateId, kind, agent.name, resultId, now());
}

// ApplyJet's fit for a match: a score from 0 to 100, its verdict and up to 10 short flags. Kept for the team only.
function agentFit(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) fail(422, 'Send fit as {score, verdict, flags}.');
  if (!Number.isInteger(value.score) || value.score < 0 || value.score > 100) fail(422, 'Send the fit score as a whole number from 0 to 100.');
  const verdict = value.verdict === undefined || value.verdict === null ? '' : value.verdict;
  const flags = value.flags === undefined || value.flags === null ? [] : value.flags;
  if (typeof verdict !== 'string' || verdict.length > 40) fail(422, 'Send the fit verdict as up to 40 characters.');
  if (!Array.isArray(flags) || flags.length > 10 || flags.some((flag) => typeof flag !== 'string' || !flag.trim() || flag.length > 160)) {
    fail(422, 'Send up to 10 fit flags of up to 160 characters each.');
  }
  return JSON.stringify({ score: value.score, verdict: verdict.trim(), flags: flags.map((flag) => flag.trim()) });
}

// The ATS Hound report for a tailored CV, sent as base64url JSON in X-ATS-Report. Its overall score must equal
// X-ATS-Score. Only the listed fields are kept, each checked; the missing keywords are stored apart, as the engine's are.
function agentAtsReport(header, score) {
  if (!header) return { detail: null, missing: null };
  const bad = () => fail(422, 'Send the ATS report as base64url JSON in X-ATS-Report, with the fields in docs/AGENT-LINK.md.');
  let report;
  try {
    if (header.length > 8000 || !/^[A-Za-z0-9_-]+$/.test(header)) throw new Error('format');
    const binary = atob(header.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(header.length / 4) * 4, '='));
    report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))));
  } catch { bad(); }
  if (!report || typeof report !== 'object' || Array.isArray(report)) bad();
  if (report.overall !== score) fail(422, 'The ATS report’s overall score must equal X-ATS-Score.');
  const given = (value) => value !== undefined && value !== null;
  const whole = (value, max) => { if (!given(value)) return null; if (!Number.isInteger(value) || value < 0 || value > max) bad(); return value; };
  const words = (value, max) => { if (!given(value) || value === '') return null; if (typeof value !== 'string' || value.length > max) bad(); return value.trim() || null; };
  const part = (value) => { if (!given(value)) return null; if (typeof value !== 'object' || Array.isArray(value)) bad(); return value; };
  const detail = {};
  for (const name of ['technical', 'abilities', 'other']) {
    const item = part(report[name]);
    if (item) detail[name] = { pct: whole(item.pct, 100), got: whole(item.got, 100000), total: whole(item.total, 100000) };
  }
  const title = part(report.title);
  if (title) detail.title = { detected: words(title.detected, 120), inCv: title.inCv === true };
  const degree = part(report.degree);
  if (degree) detail.degree = { ok: degree.ok === true, note: words(degree.note, 200) };
  const audit = part(report.audit);
  if (audit) detail.audit = { score: whole(audit.score, 100), verdict: words(audit.verdict, 40) };
  detail.pages = whole(report.pages, 50);
  detail.humanize = whole(report.humanize, 1000);
  // Who scored it, by which settings, the goal it was measured against, and what the tool checked before it sent the CV.
  const scorer = words(report.scorer, 40), rules = words(report.rules, 64), goal = whole(report.goal, 100), keywords = part(report.keywords);
  if (scorer) detail.scorer = scorer;
  // The numbers of the writer's rules it was written with (writer-rules.mjs), 0 is the standard.
  const writer = part(report.writer);
  if (writer) detail.writer = Object.fromEntries(['cv', 'words', 'letter'].filter((name) => given(writer[name])).map((name) => [name, whole(writer[name], 1000000)]));
  if (rules) detail.rules = rules;
  if (goal !== null) detail.goal = goal;
  if (keywords) detail.keywords = { found: whole(keywords.found, 1000), total: whole(keywords.total, 1000) };
  for (const [name, most] of [['missing', 40], ['matched', 40], ['checks', 20]]) if (given(report[name]) && (!Array.isArray(report[name]) || report[name].length > most)) bad();
  if (given(report.matched)) detail.matched = [...new Set(report.matched.map((term) => words(term, 40)).filter(Boolean))];
  if (given(report.checks)) detail.checks = report.checks.map((check) => { const item = part(check), name = item && words(item.name, 24); if (!name || typeof item.ok !== 'boolean') bad(); return { name, ok: item.ok, note: words(item.note, 80) }; });
  const missing = given(report.missing) ? [...new Set(report.missing.map((term) => words(term, 80)).filter(Boolean))].slice(0, 20) : null;
  return { detail: agentAtsDetail(detail), missing: missing && JSON.stringify(missing) };
}

// The report as it is kept: at most AGENT_DETAIL_MAX characters (the column's own limit). When it is longer, the notes of the checks that
// passed go first, then the matched words from the end. The tool shortens in the same order.
const AGENT_DETAIL_MAX = 4000;
function agentAtsDetail(detail) {
  for (const check of detail.checks || []) { if (JSON.stringify(detail).length <= AGENT_DETAIL_MAX) break; if (check.ok) check.note = null; }
  while (JSON.stringify(detail).length > AGENT_DETAIL_MAX && detail.matched?.length) detail.matched.pop();
  return JSON.stringify(detail);
}

// What a sync request reads once for all its records (the person, their lease, the engine's jobs): kept in its cache as a promise.
function agentOnce(cache, name, read) {
  if (!cache.has(name)) cache.set(name, read());
  return cache.get(name);
}

// The links of the jobs the application engine is working on for this person.
const agentEngineUrls = (db, candidateId, cache) => agentOnce(cache, 'engine:' + candidateId, async () => new Set((await all(stmt(db,
  `SELECT json_extract(vacancy_json, '$.url') AS url FROM delegated_work
    WHERE candidate_id = ? AND state IN ('checking', 'matched', 'submitted', 'emailed', 'action')`, candidateId)))
  .filter((row) => typeof row.url === 'string').map((row) => agentUrlKey(row.url))));

// The person's matches by link key, loaded once per request.
const agentMatchKeys = (db, candidateId, cache) => agentOnce(cache, 'matches:' + candidateId, async () => {
  const keys = new Map();
  for (const row of await all(stmt(db, 'SELECT id, url FROM matches WHERE candidate_id = ? ORDER BY created_at, id', candidateId))) {
    const key = agentUrlKey(row.url);
    if (!keys.has(key)) keys.set(key, row.id);
  }
  return keys;
});
const agentMatchId = async (db, candidateId, urlKey, cache) => (await agentMatchKeys(db, candidateId, cache)).get(urlKey) || null;

const agentInternal = (data) => new Request('https://agent.internal/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

// Why a person must help with this job (the apply route cannot be finished by an agent), and the link to apply at.
const AGENT_NEEDS_PERSON = ['captcha', 'sign-in', 'account', 'code', 'unreadable'];
// needsNote: the same in one sentence. It is the note on the role in the Apply queue, for the team only.
function agentNeedsNote(record) {
  if (record.needsNote == null || record.needsPerson == null) return null;
  if (typeof record.needsNote !== 'string' || record.needsNote.length > 300) fail(422, 'needsNote is a text of up to 300 characters.');
  return record.needsNote.trim() || null;
}

// Customers whose autopilot runs get a row in the Apply queue, waiting for the decision. An existing row is never changed, except that
// an undecided one without a reason learns why a person is needed (the run read the advert only later).
// pendingOnly: only for a job that is still undecided, open and without an application (a re-sent record).
// A role at an employer the customer applied to in the last 90 days is dropped on arrival (closed, with the reason in its note) and the team sees why.
// Returns the statements: agentSyncRecord writes them together with the record's key.
async function agentQueueRow(db, agent, person, matchId, record, route, pendingOnly) {
  const at = now();
  const duplicate = await applydeskDuplicateOf(gatherReads(db), person.candidateId, matchId, at);
  const note = duplicate ? applydeskDuplicateNote(duplicate) : agentNeedsNote(record);
  return [stmt(db, `INSERT INTO applydesk_queue (match_id, candidate_id, state, reason, route, note, state_at, updated_at)
    SELECT ?1, ?2, ?7, ?3, ?4, ?8, ?5, ?5 WHERE EXISTS (SELECT 1 FROM applydesk_autopilot WHERE candidate_id = ?2 AND running = 1)
      AND (?6 = 0 OR EXISTS (SELECT 1 FROM matches m WHERE m.id = ?1 AND m.decision = 'pending' AND m.closed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = m.id)))
    ON CONFLICT(match_id) DO UPDATE SET reason = excluded.reason, note = COALESCE(applydesk_queue.note, excluded.note), updated_at = excluded.updated_at
      WHERE excluded.reason IS NOT NULL AND applydesk_queue.reason IS NULL AND applydesk_queue.state = 'ready-to-decide' RETURNING match_id`, matchId, person.candidateId, duplicate ? null : record.needsPerson ?? null, route || null, at, pendingOnly ? 1 : 0,
  duplicate ? 'closed' : 'ready-to-decide', note),
  ...(duplicate ? [trackActivity(db, 'agent', agent, 'ApplyJet dropped a role: duplicate', matchId, at, { candidateId: person.candidateId, afterWrite: true })] : [])];
}

async function agentSyncMatch(db, agent, person, record, url, urlKey, cache) {
  const fit = agentFit(record.fit);
  // Where the run found the job (Greenhouse, Workday, LinkedIn ...), for the results by source (audit item 56).
  const source = applydeskSourceName(record.source);
  const runId = engineRunId(record.runId);
  if (record.needsPerson != null && !AGENT_NEEDS_PERSON.includes(record.needsPerson)) fail(422, 'Choose needsPerson: ' + AGENT_NEEDS_PERSON.join(', ') + '.');
  agentNeedsNote(record);
  const asked = record.route == null ? '' : record.route === 'job-board' ? 'job-board' : httpsUrl(record.route, 'Route');
  // LinkedIn and Indeed roles are job-board roles, decided here from the job link (or the apply link); a client link cannot downgrade one.
  const route = applydeskIsBoard(url, asked) ? 'job-board' : asked;
  const existing = await agentMatchId(db, person.candidateId, urlKey, cache);
  if (existing) {
    // The queue row may be missing if an earlier try stopped after the match was saved: make it now, for a job still waiting.
    return { state: 'duplicate', id: existing, writes: await agentQueueRow(db, agent, person, existing, record, route, true) };
  }
  if ((await agentEngineUrls(db, person.candidateId, cache)).has(urlKey)) {
    fail(409, 'The application engine is already working on this job for this person.');
  }
  const saved = await addMatch(agentInternal({ candidateId: person.candidateId, company: record.company, role: record.role,
    location: record.location, url, notes: record.notes }), db, agent);
  const { match } = await saved.json();
  (await agentMatchKeys(db, person.candidateId, cache)).set(urlKey, match.id);
  const queued = await agentQueueRow(db, agent, person, match.id, record, route, false);
  return { state: 'created', id: match.id, writes: [
    ...(fit || source || runId ? [stmt(db, 'UPDATE matches SET fit_json = COALESCE(?1, fit_json), source = COALESCE(?2, source), run_id = COALESCE(?4, run_id) WHERE id = ?3', fit, source || null, match.id, runId)] : []), ...queued] };
}

// A calendar date for a past application, from 1 January 2020 to today (Irish date).
function agentPastDate(value, name) {
  if (typeof value !== 'string') fail(422, 'Send ' + name + ' as a date (YYYY-MM-DD).');
  calendarDate(value, 'Send ' + name + ' as a real date (YYYY-MM-DD).');
  if (value < '2020-01-01' || value > todayInDublin()) fail(422, 'Send ' + name + ' from 2020-01-01 to today.');
  return value;
}

// An application sent before the person joined GradHarbour: ApplyJet's own records, or a job hunt the team ran for
// them before their account existed. It needs the match first, and the CV that was sent with its ATS Hound score when
// ApplyJet kept it (then cvSha256 must name it). It must be dated on or before the day the person joined, so it can
// never stand in for the approval every later application needs. The job counts as approved on the day it was sent;
// status and statusOn are the latest known outcome and its date, so the person's timeline shows the real dates; the
// activity log marks it as imported.
async function agentSyncPastApplication(db, agent, person, record, urlKey, cache) {
  const matchId = await agentMatchId(db, person.candidateId, urlKey, cache);
  if (!matchId) fail(404, 'This person has no match for this job. Sync the match first.');
  const applied = (await all(stmt(db, 'SELECT a.id, m.url FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?',
    person.candidateId))).find((row) => agentUrlKey(row.url) === urlKey);
  if (applied) {
    await batch(db, agentQueueFollows(db, matchId, 'applied', null, now()));
    return { state: 'duplicate', id: applied.id };
  }
  const submittedOn = agentPastDate(record.submittedOn, 'submittedOn');
  if (submittedOn > person.joinedOn) {
    fail(422, 'A past application must be sent on or before ' + person.joinedOn + ', the day this person joined. Send a later one without past, after the team approves it, or with appliedBy: \'customer\' if the person applied on their own.');
  }
  const status = record.status ?? 'submitted';
  if (!APPLICATION_STATUSES.has(status)) fail(422, 'Choose a valid application status.');
  if (status === 'submitted' && record.statusOn != null) fail(422, 'Send statusOn only with a later status than submitted.');
  const statusOn = status === 'submitted' ? submittedOn : agentPastDate(record.statusOn, 'statusOn');
  if (statusOn < submittedOn) fail(422, 'statusOn cannot be before submittedOn.');
  const match = await getMatch(db, matchId);
  if (match.closedAt) fail(409, 'This job was closed. Nothing can be applied to it.');
  if (match.decision === 'declined') fail(409, 'The team declined this job.');
  const version = match.reviewCvId ? await stmt(db, 'SELECT id, sha256 FROM application_cv_versions WHERE id = ? AND match_id = ? AND candidate_id = ?',
    match.reviewCvId, match.id, person.candidateId).first() : null;
  const sha256 = record.cvSha256 == null ? '' : typeof record.cvSha256 === 'string' ? record.cvSha256.toLowerCase() : 'x';
  if (version) {
    if (!AGENT_SHA256.test(sha256)) fail(422, 'Send the SHA-256 of the CV uploaded for this job as cvSha256.');
    if (version.sha256 && version.sha256 !== sha256) fail(409, 'This CV is not the one uploaded for this job.');
  } else if (sha256) fail(409, 'This job has no CV uploaded. Upload the CV that was sent first, or leave cvSha256 out.');
  const notes = field(record.notes, 'Notes', 1000);
  const evidenceUrl = httpsUrl(record.evidenceUrl, 'Evidence URL');
  if (record.coverLetter != null && typeof record.coverLetter !== 'boolean') fail(422, 'Send coverLetter as true or false.');
  const coverLetter = typeof record.coverLetter === 'boolean' ? Number(record.coverLetter) : null;
  // Midday UTC is the same calendar day in Ireland all year.
  const sentAt = submittedOn + 'T12:00:00.000Z';
  const statusAt = statusOn + 'T12:00:00.000Z';
  const id = crypto.randomUUID();
  const at = now();
  const [, inserted] = await batch(db, [
    stmt(db, `UPDATE matches SET decision = 'approved', decided_at = ?1, created_at = min(created_at, ?1) WHERE id = ?2 AND decision = 'pending'
      AND closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?2)`, sentAt, matchId),
    stmt(db, `INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, cv_version_id, cover_letter)
      SELECT ?1, m.id, 'submitted', ?2, ?3, ?4, ?4, ?5, ?6, ?7 FROM matches m
      WHERE m.id = ?8 AND m.decision = 'approved' AND m.closed_at IS NULL AND COALESCE(m.review_cv_id, '') = COALESCE(?6, '')
        AND NOT EXISTS (SELECT 1 FROM applications a JOIN matches e ON e.id = a.match_id WHERE e.candidate_id = m.candidate_id AND e.url = m.url)
      ON CONFLICT(match_id) DO NOTHING RETURNING id`, id, notes, evidenceUrl, sentAt, submittedOn, version?.id ?? null, coverLetter, matchId),
    auditStaff(db, agent, 'Past application imported (sent ' + submittedOn + ')', id, at, true),
    // The status trigger (migration 0006) records the change with updated_at, which is the outcome's own date here.
    stmt(db, `UPDATE applications SET status = ?1, updated_at = ?2, first_interview_at = CASE WHEN ?1 = 'interview' THEN ?2 END,
      first_offer_at = CASE WHEN ?1 = 'offer' THEN ?2 END WHERE id = ?3 AND status = 'submitted' AND ?1 <> 'submitted'`, status, statusAt, id),
  ]);
  if (!inserted.results?.length) fail(409, 'This application could not be imported. Check the job and its CV, then send it again.');
  return { state: 'created', id, writes: agentQueueFollows(db, matchId, 'applied', null, at) };
}

// An application or a close sent over the agent link moves the job's ApplyJet queue row too (audit 17 Dec 2026), so
// the queue, the customer card and the customer file agree. A row already Applied, Reply or Closed stays as it is, and a
// job with an application is never closed here. Two statements for one batch: a role that leaves Needs a person here also
// finishes the task that asked for help (QA 23 Dec 2026: it stayed open on the Tasks board).
function agentQueueFollows(db, matchId, state, note, at) {
  return [stmt(db, `UPDATE applydesk_queue SET state = ?1, note = COALESCE(?2, note), taken_by = NULL, taken_at = NULL, state_at = ?3, updated_at = ?3
    WHERE match_id = ?4 AND state NOT IN ('applied', 'reply', 'closed')
      AND (?1 = 'applied') = EXISTS (SELECT 1 FROM applications WHERE match_id = ?4)`, state, note, at, matchId),
  applydeskTaskDone(db, matchId, at)];
}

// The person applied on their own (appliedBy: 'customer'), outside GradHarbour (QA G14, the Accenture case): the record says
// so, needs no team approval and no tailored CV, and is shown as "Applied by you" to the person and "Applied by the customer"
// to the team. The date is required (from 2020-01-01 to today). cvSha256 is optional: when sent it must be the CV uploaded for
// this job, else no CV is linked (the person may have used their own). A closed or declined job is refused. The role then
// counts as approved on the day it was sent, as for a past application, so nobody is asked to decide it again, and its
// queue row moves to Applied. The mark lives in automation_state ('applydesk-self-applied:' + match id): no migration.
const APPLIED_BY_CUSTOMER_KEY = 'applydesk-self-applied:';
async function agentSyncSelfApplication(db, agent, person, record, urlKey, cache) {
  const matchId = await agentMatchId(db, person.candidateId, urlKey, cache);
  if (!matchId) fail(404, 'This person has no match for this job. Sync the match first.');
  const applied = (await all(stmt(db, 'SELECT a.id, m.url FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?',
    person.candidateId))).find((row) => agentUrlKey(row.url) === urlKey);
  if (applied) {
    await batch(db, agentQueueFollows(db, matchId, 'applied', null, now()));
    return { state: 'duplicate', id: applied.id };
  }
  const submittedOn = agentPastDate(record.submittedOn, 'submittedOn');
  const match = await getMatch(db, matchId);
  if (match.closedAt) fail(409, 'This job was closed. Nothing can be applied to it.');
  if (match.decision === 'declined') fail(409, 'The team declined this job, so it cannot be recorded as applied.');
  const version = match.reviewCvId ? await stmt(db, 'SELECT id, sha256 FROM application_cv_versions WHERE id = ? AND match_id = ? AND candidate_id = ?',
    match.reviewCvId, match.id, person.candidateId).first() : null;
  const sha256 = record.cvSha256 == null ? '' : typeof record.cvSha256 === 'string' ? record.cvSha256.toLowerCase() : 'x';
  if (sha256 && !AGENT_SHA256.test(sha256)) fail(422, 'Send cvSha256 as the SHA-256 of the CV uploaded for this job, or leave it out.');
  if (sha256 && (!version || (version.sha256 && version.sha256 !== sha256))) fail(409, 'This CV is not the one uploaded for this job. Leave cvSha256 out if the person used their own CV.');
  const note = field(record.notes, 'Notes', 900);
  const notes = ['Applied by the customer on their own.', note].filter(Boolean).join(' ');
  const evidenceUrl = httpsUrl(record.evidenceUrl, 'Evidence URL');
  const cvId = sha256 ? version.id : null;
  const at = now();
  // Midday UTC is the same calendar day in Ireland all year; never later than now.
  const sentAt = [submittedOn + 'T12:00:00.000Z', at].sort()[0];
  const id = crypto.randomUUID();
  const [, inserted] = await batch(db, [
    stmt(db, `UPDATE matches SET decision = 'approved', decided_at = ?1 WHERE id = ?2 AND decision = 'pending'
      AND closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?2)`, sentAt, matchId),
    stmt(db, `INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, cv_version_id, cover_letter)
      SELECT ?1, m.id, 'submitted', ?2, ?3, ?4, ?4, ?5, ?6, NULL FROM matches m
      WHERE m.id = ?7 AND m.decision = 'approved' AND m.closed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM applications a JOIN matches e ON e.id = a.match_id WHERE e.candidate_id = m.candidate_id AND e.url = m.url)
      ON CONFLICT(match_id) DO NOTHING RETURNING id`, id, notes, evidenceUrl, sentAt, submittedOn, cvId, matchId),
    stmt(db, `INSERT INTO automation_state (key, value, updated_at) SELECT ?1, 'customer', ?2 WHERE EXISTS (SELECT 1 FROM applications WHERE id = ?3)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, APPLIED_BY_CUSTOMER_KEY + matchId, at, id),
    auditStaff(db, agent, 'Application recorded: the customer applied on their own (sent ' + submittedOn + ')', id, at, true),
  ]);
  if (!inserted.results?.length) fail(409, 'This application could not be recorded. Check the job, then send it again.');
  return { state: 'created', id, writes: agentQueueFollows(db, matchId, 'applied', 'Applied by the customer on their own.', at) };
}

async function agentSyncApplication(db, agent, person, record, urlKey, cache) {
  if (record.past != null && typeof record.past !== 'boolean') fail(422, 'Send past as true, or leave it out.');
  if (record.appliedBy != null && record.appliedBy !== 'customer') fail(422, "Send appliedBy as 'customer' when the person applied on their own, or leave it out.");
  if (record.appliedBy === 'customer' && record.past) fail(422, 'Send either past or appliedBy, not both.');
  if (record.appliedBy === 'customer') return agentSyncSelfApplication(db, agent, person, record, urlKey, cache);
  if (record.past) return agentSyncPastApplication(db, agent, person, record, urlKey, cache);
  const matchId = await agentMatchId(db, person.candidateId, urlKey, cache);
  if (!matchId) fail(404, 'This person has no match for this job. Sync the match first.');
  const applied = (await all(stmt(db, 'SELECT a.id, m.url FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?',
    person.candidateId))).find((row) => agentUrlKey(row.url) === urlKey);
  if (applied) {
    // A row the older code left in Ready to apply is put right when the application is sent again.
    return { state: 'duplicate', id: applied.id, writes: agentQueueFollows(db, matchId, 'applied', null, now()) };
  }
  const sha256 = typeof record.cvSha256 === 'string' ? record.cvSha256.toLowerCase() : '';
  if (!AGENT_SHA256.test(sha256)) fail(422, 'Send the SHA-256 of the CV used for this application as cvSha256.');
  const match = await getMatch(db, matchId);
  const version = match.reviewCvId ? await stmt(db, `SELECT id, sha256, ats_score AS atsScore, ats_kind AS atsKind, ${atsFloor('application_cv_versions.candidate_id')} AS floor FROM application_cv_versions
    WHERE id = ? AND match_id = ? AND candidate_id = ?`, match.reviewCvId, match.id, person.candidateId).first() : null;
  if (!version) fail(409, 'This job has no tailored CV for the team to check. Upload the CV first.');
  if (version.sha256 && version.sha256 !== sha256) fail(409, 'This CV is not the one the team approved for this job.');
  if (version.atsKind === 'ats-hound' && version.atsScore !== null && version.atsScore < version.floor) {
    fail(409, 'This CV scores ' + version.atsScore + ' on ATS Hound. A new application needs a CV with ' + version.floor + ' or more.');
  }
  if (match.closedAt) fail(409, 'This job was closed. Nothing can be applied to it.');
  if (match.decision !== 'approved') fail(409, "The team has not approved this job and CV yet. If the person applied on their own, send the application with appliedBy: 'customer'.");
  const saved = await recordApplication(agentInternal({ matchId: match.id, cvVersionId: version.id, submittedOn: record.submittedOn,
    evidenceUrl: record.evidenceUrl, notes: record.notes, followUpOn: record.followUpOn, coverLetter: record.coverLetter }), db, agent);
  const { application } = await saved.json(); // recordApplication moved the queue row and finished its task
  return { state: 'created', id: application.id };
}

// A job that closed before anyone applied. The person then sees it as closed, and nobody can approve, tailor or
// apply to it. The reason is for the team. An application already recorded keeps its job open: send a status.
async function agentSyncClose(db, agent, person, record, urlKey, cache) {
  const matchId = await agentMatchId(db, person.candidateId, urlKey, cache);
  if (!matchId) fail(404, 'This person has no match for this job. Sync the match first.');
  const reason = field(record.reason, 'Reason', 200);
  const at = now();
  const [closed] = await batch(db, [
    stmt(db, `UPDATE matches SET closed_at = ?1, closed_reason = ?2 WHERE id = ?3 AND closed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM applications WHERE match_id = ?3) RETURNING id`, at, reason || null, matchId),
    auditStaff(db, agent, 'Job closed', matchId, at, true),
    ...agentQueueFollows(db, matchId, 'closed', reason || 'Job closed', at),
  ]);
  if (closed.results?.length) return { state: 'updated', id: matchId };
  if ((await stmt(db, 'SELECT closed_at AS closedAt FROM matches WHERE id = ?', matchId).first())?.closedAt) return { state: 'duplicate', id: matchId };
  fail(409, 'This job already has an application. Send its outcome as a status instead.');
}

// A service deliverable, such as the LinkedIn profile rewrite with its score out of 100 before and after and the
// points of each part of the rubric. A note or file link left out keeps the one the team saved.
async function agentSyncDeliverable(db, agent, person, record) {
  // The LinkedIn deliverable can carry the person's profile link (profileUrl), checked before anything is saved.
  if (record.profileUrl !== undefined && record.service !== 'linkedin') fail(422, 'Send profileUrl only with the linkedin deliverable.');
  if (record.profileUrl !== undefined) linkedinProfileUrl(record.profileUrl);
  const body = { service: record.service, status: record.status, score: record.score, scoreBefore: record.scoreBefore, detail: record.detail };
  if (record.note !== undefined) body.note = record.note;
  if (record.fileUrl !== undefined) body.fileUrl = record.fileUrl;
  await saveDeliverable(agentInternal(body), db, agent, person.candidateId);
  if (record.profileUrl !== undefined) await saveLinkedin(db, agent, person.candidateId, record.profileUrl, 'agent:' + agent.name);
  return { state: 'updated', id: person.candidateId + ':' + record.service };
}

async function agentSyncStatus(db, agent, person, record, urlKey) {
  if (!APPLICATION_STATUSES.has(record.status)) fail(422, 'Choose a valid application status.');
  const rows = await all(stmt(db, `SELECT a.id, a.status, a.notes, a.updated_at AS updatedAt, m.url FROM applications a
    JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?`, person.candidateId));
  const application = rows.find((row) => agentUrlKey(row.url) === urlKey);
  if (!application) fail(404, 'This person has no application for this job. Sync the application first.');
  if (application.status === record.status) return { state: 'duplicate', id: application.id };
  // A status note is one more note on the role: the ones before it stay (role_notes), and this one stands with the application.
  const note = field(record.notes, 'Notes', 1000);
  await updateApplication(agentInternal({ status: record.status, note, followUpOn: record.followUpOn, previousUpdatedAt: application.updatedAt }),
    db, agent, application.id);
  return { state: 'updated', id: application.id };
}

// An email from the employer about an application, read in the person's job-search mailbox: its kind (received,
// assessment, interview, offer, rejection or info), sender, subject and the date it arrived. A stage change is a status.
async function agentSyncEmail(db, agent, person, record, urlKey) {
  const rows = await all(stmt(db, 'SELECT a.id, m.url FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?', person.candidateId));
  const application = rows.find((row) => agentUrlKey(row.url) === urlKey);
  if (!application) fail(404, 'This person has no application for this job. Sync the application first.');
  const id = await addApplicationUpdate(db, agent, { id: application.id, candidateId: person.candidateId },
    { category: record.category, from: record.from, subject: record.subject, receivedOn: record.receivedOn }, { source: 'email', key: record.key, meeting: engineMeeting(record.meeting) });
  return id ? { state: 'created', id } : { state: 'duplicate', id: application.id };
}

// Who a record is about, read once per request.
const agentRecordPerson = (db, record, cache) => agentOnce(cache, 'person:' + JSON.stringify([record.candidateId, record.email]),
  () => agentPerson(db, record.candidateId, record.email));
const agentRecordLease = (db, agent, candidateId, stage, cache) => agentOnce(cache, 'lease:' + stage + ':' + candidateId, () => agentHoldsLease(db, agent, candidateId, stage));

// Reads what the records of one sync request share before the first is handled: every person's reads go together (gatherReads), so
// a request about many customers costs the same few calls as one about one. An error here is met again, and answered, by its record.
async function agentSyncRead(db, agent, records, cache) {
  const reads = gatherReads(db);
  const valid = records.filter((record) => record && typeof record === 'object' && AGENT_SYNC_KINDS.includes(record.kind));
  const [used] = await Promise.all([
    agentUsedKeys(reads, valid.map((record) => record.key).filter((key) => typeof key === 'string' && AGENT_RECORD_KEY.test(key))),
    ...valid.map(async (record) => {
      try {
        const { candidateId } = await agentRecordPerson(reads, record, cache);
        await Promise.all([agentRecordLease(reads, agent, candidateId, AGENT_KIND_STAGE[record.kind], cache),
          agentMatchKeys(reads, candidateId, cache), ...(record.kind === 'match' ? [agentEngineUrls(reads, candidateId, cache)] : [])]);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
      }
    }),
  ]);
  return used;
}

// The jobs of this call that were applied for in the past or by the person, as 'candidate id' + link key. While the team has paused a
// person, such an application still comes in, and so does its role, but only together with it. The apply lease is then enough for both.
const agentPastJob = (record) => record.candidateId + ' ' + agentUrlKey(record.url);
const agentPastJobs = (records) => new Set(records.filter((record) => record?.kind === 'application' && (record.past === true || record.appliedBy === 'customer')).map(agentPastJob));

async function agentSyncRecord(db, agent, record, cache, used, pastJobs) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) fail(422, 'Each record must be an object.');
  if (typeof record.key !== 'string' || !AGENT_RECORD_KEY.test(record.key)) fail(422, 'Each record needs a 32-character lowercase hex key.');
  if (!AGENT_SYNC_KINDS.includes(record.kind)) fail(422, 'Record kind must be match, application, status, close, email or deliverable. Send CVs to /api/agent/cv.');
  const person = await agentRecordPerson(db, record, cache);
  await agentOwnsIds(db, person, { matchId: record.matchId, cvId: record.cvId, applicationId: record.applicationId });
  const previous = await agentLedger(db, record.key, person, record.kind, used);
  if (previous) return { state: 'duplicate', id: previous };
  const past = Boolean(person.paused) && record.kind === 'match' && pastJobs.has(agentPastJob(record));
  agentAllowed(past ? { ...person, paused: 0 } : person, record.kind, record.kind === 'deliverable'
    ? (Object.hasOwn(AGENT_DELIVERABLE_SERVICES, record.service) ? AGENT_DELIVERABLE_SERVICES[record.service] : null) : undefined, 403);
  await agentRecordLease(db, agent, person.candidateId, past ? 'apply' : AGENT_KIND_STAGE[record.kind], cache);
  let result;
  if (record.kind === 'deliverable') result = await agentSyncDeliverable(db, agent, person, record);
  else {
    // Every other kind is about one job advert of this person.
    const url = agentCleanUrl(httpsUrl(record.url, 'Job URL', true));
    const urlKey = agentUrlKey(url);
    result = record.kind === 'match' ? await agentSyncMatch(db, agent, person, record, url, urlKey, cache)
      : record.kind === 'application' ? await agentSyncApplication(db, agent, person, record, urlKey, cache)
        : record.kind === 'status' ? await agentSyncStatus(db, agent, person, record, urlKey)
          : record.kind === 'email' ? await agentSyncEmail(db, agent, person, record, urlKey)
            : await agentSyncClose(db, agent, person, record, urlKey, cache);
  }
  // The key is written in one batch with what follows from the record (writes), and noted for a second record with the same key.
  const { writes = [], ...answer } = result;
  if (record.kind !== 'email') await batch(db, [...writes, agentRecord(db, record.key, person, record.kind, agent, answer.id)]);
  if (record.kind !== 'email' || answer.state === 'created') used.set(record.key, { candidateId: person.candidateId, kind: record.kind, resultId: answer.id });
  return answer;
}

async function agentSync(request, env, agent) {
  const data = await readJson(request, 262144);
  if (!AGENT_SCHEMAS.includes(data.schema)) fail(422, 'Send schema ' + AGENT_SCHEMAS.join(' or ') + '.');
  if (!Array.isArray(data.records) || !data.records.length || data.records.length > AGENT_SYNC_LIMIT) {
    fail(422, `Send 1 to ${AGENT_SYNC_LIMIT} records.`);
  }
  const meter = automationMeter(env);
  meter.used = 2; // agentFromRequest: the key, and when it was last seen
  const db = meter.env.DB;
  const cache = new Map();
  const used = await agentSyncRead(db, agent, data.records, cache);
  const pastJobs = agentPastJobs(data.records);
  const results = [];
  for (const record of data.records) {
    const key = typeof record?.key === 'string' ? record.key.slice(0, 64) : null;
    const kind = typeof record?.kind === 'string' ? record.kind.slice(0, 20) : null;
    if (meter.used + AGENT_RECORD_CALLS > AGENT_SYNC_CALLS) {
      results.push({ key, kind, state: 'rejected', status: 503, error: 'This call is full. Send this record again with the same key.' });
      continue;
    }
    try {
      results.push({ key, kind, ...await agentSyncRecord(db, agent, record, cache, used, pastJobs) });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      results.push({ key, kind, state: 'rejected', status: error.status, error: error.message });
    }
  }
  return json({ schema: data.schema, results });
}

// The tailored CVs synced since ?1, which is the start of the Irish day. A CV the team asked for by itself (order_id) is not part of the
// daily work. One of many that were asked for in one step (bulk, engineRewrite) is.
const AGENT_BUILT = `FROM agent_records r LEFT JOIN application_cv_versions v ON v.id = r.result_id WHERE r.kind = 'cv' AND r.created_at >= ?1
  AND (v.order_id IS NULL OR EXISTS (SELECT 1 FROM engine_orders o WHERE o.id = v.order_id AND o.bulk = 1))`;

async function agentCv(request, env, agent) {
  const db = env.DB;
  const header = (name) => (request.headers.get(name) || '').trim();
  const key = header('X-Record-Key');
  if (!AGENT_RECORD_KEY.test(key)) fail(422, 'Send a 32-character lowercase hex X-Record-Key.');
  const person = await agentPerson(db, header('X-Candidate-Id'), header('X-Candidate-Email'));
  const previous = await agentLedger(db, key, person, 'cv');
  if (previous) return json({ state: 'duplicate', id: previous });
  await agentOwnsIds(db, person, { matchId: header('X-Match-Id') || undefined });
  agentAllowed(person, 'cv', undefined, 403);
  await agentHoldsLease(db, agent, person.candidateId, 'tailor');
  const sha256 = header('X-Content-SHA256').toLowerCase();
  if (!AGENT_SHA256.test(sha256)) fail(422, 'Send the CV’s SHA-256 in X-Content-SHA256.');
  const score = header('X-ATS-Score');
  if (!/^\d{1,3}$/.test(score) || Number(score) > 100) fail(422, 'Send the ATS Hound score (0 to 100) in X-ATS-Score.');
  const pastFlag = header('X-Past-Application').toLowerCase();
  if (pastFlag && pastFlag !== 'true') fail(422, 'Send X-Past-Application: true for the CV of a past application, or leave it out.');
  const past = pastFlag === 'true';
  const floor = past || Number(score) >= AGENT_ATS_FLOOR ? 0 : atsFloorOf(engineParse((await engineOwnRow(db, person.candidateId))?.settingsJson));
  if (Number(score) < floor) fail(422, 'This CV scores ' + score + ' on ATS Hound. A tailored CV needs ' + floor + ' or more.');
  const report = agentAtsReport(header('X-ATS-Report'), Number(score));
  const urlKey = agentUrlKey(agentCleanUrl(httpsUrl(header('X-Job-Url'), 'Job URL', true)));
  const matchId = await agentMatchId(db, person.candidateId, urlKey, new Map());
  if (!matchId) fail(404, 'This person has no match for this job. Sync the match first.');
  const runId = engineRunId(header('X-Run-Id'));
  const reads = gatherReads(db);
  const [decided, order, cap, built] = await Promise.all([
    stmt(reads, 'SELECT decision, review_cv_id AS newest, company FROM matches WHERE id = ?', matchId).first(),
    // The order this CV answers, when the team asked for it (engine-link.mjs).
    stmt(reads, "SELECT o.id, o.bulk, o.kind, p.ask_json ->> 'cvId' AS changes FROM engine_orders o LEFT JOIN engine_order_papers p ON p.order_id = o.id WHERE o.candidate_id = ?1 AND o.kind IN ('cv', 'edit') AND o.match_id = ?2 AND o.state = 'taken' AND o.taken_by = ?3", person.candidateId, matchId, agent.name).first(),
    stmt(reads, 'SELECT daily_cap AS dailyCap FROM applydesk_autopilot WHERE candidate_id = ?', person.candidateId).first(),
    stmt(reads, `SELECT COUNT(*) AS n ${AGENT_BUILT} AND r.candidate_id = ?2`, agentDayStart(), person.candidateId).first(),
    engineRunIsOurs(reads, agent, runId, person.candidateId),
  ]);
  // A role the team already approved keeps the CV it approved: a new one would put the decision back to pending (audit item 40).
  if (decided?.decision === 'approved') fail(409, 'The team already approved this role with its CV. Keep that CV; a new one would undo the decision.');
  // Words that a person changed belong to the version they saw. One that came in the meantime is not written over.
  if (order?.kind === 'edit' && decided?.newest !== order.changes) fail(409, 'A newer version of this CV came in the meantime, so the changed words were not used.');
  // The daily cap (ApplyJet > daily cap, else the default). A CV the team asked for by itself is always let through.
  if (!past && (!order || order.bulk)) {
    const dailyCap = cap?.dailyCap ?? AUTOPILOT_DEFAULT_CAP;
    if ((built?.n || 0) >= dailyCap) fail(429, 'This person\'s daily cap of ' + dailyCap + ' tailored CVs is reached for today. Try again tomorrow.');
  }
  // A first CV for one more role at an employer waits while enough are open there, unless a person asked for it. The lease above lets only one
  // computer at a time do this for a customer. The tool reads "for them": the CV waits there and is not given up (ABOUT_THEM in gradharbour.py).
  if (!past && !order && !decided?.newest) {
    const { list } = readTogether(db);
    const full = (await employerFull(list, [{ matchId, candidateId: person.candidateId, company: decided?.company }])).get(matchId);
    if (full) fail(409, full + ' for them. Please wait until one closes, or let the team ask for this CV.');
  }
  const saved = await saveTailoredCv(request, env, agent, matchId,
    { sha256, atsScore: Number(score), atsKind: 'ats-hound', atsDetail: report.detail, atsMissing: report.missing, runId, orderId: order?.id, past, edited: order?.kind === 'edit', name: person.name });
  const { cv } = await saved.json();
  await run(agentRecord(db, key, person, 'cv', agent, cv.id));
  return json({ state: 'created', id: cv.id, sha256, atsScore: Number(score), atsReport: Boolean(report.detail) }, 201);
}

// The Word copy of a tailored CV this agent uploaded for this person (founder rule: forms get the .docx). Same person,
// service and tailor-lease rules as the CV upload; the file checks and storage are in server/cvs.mjs.
async function agentCvDocx(request, env, agent, versionId) {
  const db = env.DB;
  const header = (name) => (request.headers.get(name) || '').trim();
  const person = await agentPerson(db, header('X-Candidate-Id'), header('X-Candidate-Email'));
  agentAllowed(person, 'cv', undefined, 403);
  await agentHoldsLease(db, agent, person.candidateId, 'tailor');
  const sha256 = header('X-Content-SHA256').toLowerCase();
  if (!AGENT_SHA256.test(sha256)) fail(422, 'Send the Word file’s SHA-256 in X-Content-SHA256.');
  const mine = await stmt(db, `SELECT 1 AS ok FROM application_cv_versions v JOIN agent_records r ON r.result_id = v.id AND r.kind = 'cv'
    AND r.candidate_id = v.candidate_id WHERE v.id = ? AND v.candidate_id = ? AND r.agent = ?`, versionId, person.candidateId, agent.name).first();
  if (!mine) fail(404, 'This CV was not found among the ones this agent uploaded for this person.');
  return saveTailoredCvDocx(request, env, agent, versionId, sha256, person.name);
}

// The cover letter's text for a tailored CV this agent uploaded for this person (audit item 42): the apply pack shows it and the
// cloud browser puts it in the form's cover letter box. Same person, service and tailor-lease rules as the CV. The same text again is
// a duplicate; a new text replaces it until the application is recorded, then it is locked like the CV.
async function agentCvCoverLetter(request, env, agent, versionId) {
  const db = env.DB;
  const data = await readJson(request, 32768);
  const person = await agentPerson(db, data.candidateId, data.email);
  agentAllowed(person, 'cv', undefined, 403);
  await agentHoldsLease(db, agent, person.candidateId, 'tailor');
  const version = await stmt(db, `SELECT v.id, v.cover_letter_text AS text, EXISTS (SELECT 1 FROM applications a WHERE a.match_id = v.match_id) AS locked
    FROM application_cv_versions v JOIN agent_records r ON r.result_id = v.id AND r.kind = 'cv' AND r.candidate_id = v.candidate_id
    WHERE v.id = ? AND v.candidate_id = ? AND r.agent = ?`, versionId, person.candidateId, agent.name).first();
  if (!version) fail(404, 'This CV was not found among the ones this agent uploaded for this person.');
  const text = typeof data.text === 'string' ? data.text.replace(/\r\n?/g, '\n').trim() : '';
  if (!text || text.length > AGENT_COVER_MAX) fail(422, 'Send the cover letter as text of up to ' + AGENT_COVER_MAX + ' characters.');
  if (version.text === text) return json({ state: 'duplicate', id: version.id });
  if (version.locked) fail(409, 'The application for this CV is recorded, so its cover letter is locked.');
  // The files of the older text go with it (cv-papers.mjs).
  const [saved] = await batch(db, [stmt(db, `UPDATE application_cv_versions SET cover_letter_text = ? WHERE id = ?
    AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = application_cv_versions.match_id) RETURNING id`, text, version.id),
  stmt(db, `UPDATE cv_papers SET ${LETTER_GONE} WHERE version_id = ?1 AND EXISTS (SELECT 1 FROM application_cv_versions v WHERE v.id = ?1 AND v.cover_letter_text = ?2 AND ${NOT_SENT})`, version.id, text)]);
  if (!saved.results?.length) fail(409, 'The application for this CV is recorded, so its cover letter is locked.');
  await run(auditStaff(db, agent, 'Cover letter added', version.id, now()));
  return json({ state: 'created', id: version.id }, 201);
}

// The base CV the customer uploaded, for the cloud run to build the truth record from. Only for a person on the roster
// whose autopilot runs; every other case (wrong email, another person, switch off, no CV) answers the same 404, so an
// agent learns nothing about who exists. Each read is in the activity log.
async function agentBaseCv(request, env, agent, candidateId) {
  const db = env.DB;
  const none = () => fail(404, 'No CV on file.');
  let person;
  try { person = await agentPerson(db, candidateId, request.headers.get('X-Candidate-Email')); } catch (error) {
    if (error instanceof ApiError && error.status === 404) none();
    throw error;
  }
  const running = await stmt(db, 'SELECT 1 AS running FROM applydesk_autopilot WHERE candidate_id = ? AND running = 1', person.candidateId).first();
  if (!running || person.deleting || person.mode !== 'active' || !person.services.some((live) => AGENT_ANY_SERVICE.includes(live.service))) none();
  const cv = await getCv(db, person.candidateId);
  if (!cv) none();
  let response;
  try { response = await downloadCv(env, person.candidateId, cv.id); } catch (error) {
    if (error instanceof ApiError && error.status === 404) none();
    throw error;
  }
  await run(trackActivity(db, 'agent', agent, 'Base CV read', cv.id, now(), { candidateId: person.candidateId }));
  response.headers.set('X-CV-Id', cv.id); // the draft of the facts says with it which CV it was made from
  return response;
}

// A run's summary for one customer: counts only, shown in the customer's window. With runId it also closes the run's row and its order
// (engine-link.mjs), and the same summary sent again changes nothing. email is checked when it is sent, and needed with runId.
const AGENT_DROPPED = ['fit', 'ats', 'closed', 'job-board', 'duplicate', 'language', 'right-to-work'];

async function agentRun(request, env, agent) {
  const db = env.DB;
  // Room for 100 job links in checkedOpenUrls.
  const data = await readJson(request, 262144);
  const given = (value) => value !== undefined && value !== null;
  const count = (value, label, max = 100000) => {
    if (!given(value)) return null;
    if (!Number.isInteger(value) || value < 0 || value > max) fail(422, 'Send ' + label + ' as a whole number from 0 to ' + max + '.');
    return value;
  };
  const time = (value, label) => {
    if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) fail(422, 'Send ' + label + ' as a date and time.');
    return new Date(value).toISOString();
  };
  const startedAt = time(data.startedAt, 'startedAt');
  const finishedAt = time(data.finishedAt, 'finishedAt');
  if (finishedAt < startedAt) fail(422, 'finishedAt cannot be before startedAt.');
  const found = count(data.found, 'found');
  const built = count(data.built, 'built');
  const avgAts = count(data.avgAts, 'avgAts', 100);
  let dropped = null;
  if (data.dropped !== undefined && data.dropped !== null) {
    if (typeof data.dropped !== 'object' || Array.isArray(data.dropped) || Object.keys(data.dropped).some((name) => !AGENT_DROPPED.includes(name))) {
      fail(422, 'Send dropped as {' + AGENT_DROPPED.join(', ') + '} counts.');
    }
    dropped = Object.fromEntries(Object.entries(data.dropped).map(([name, value]) => [name, count(value, 'dropped.' + name)]));
  }
  // The roles this run saw still open: a team member may take them for the next 24 hours (applydesk-autopilot.mjs).
  let checkedOpen = [];
  if (data.checkedOpen !== undefined && data.checkedOpen !== null) {
    if (!Array.isArray(data.checkedOpen) || data.checkedOpen.length > 100 || data.checkedOpen.some((item) => typeof item !== 'string' || !item || item.length > 100)) {
      fail(422, 'Send up to 100 match ids in checkedOpen.');
    }
    checkedOpen = [...new Set(data.checkedOpen)];
  }
  // The same, named by job link (QA G13): ApplyJet knows the links it opened, not always the match ids. Each link is
  // matched like a sync record (canonical link, this person's jobs only); a link with no match here is skipped.
  let checkedOpenUrls = [];
  if (data.checkedOpenUrls !== undefined && data.checkedOpenUrls !== null) {
    if (!Array.isArray(data.checkedOpenUrls) || data.checkedOpenUrls.length > 100
      || data.checkedOpenUrls.some((item) => typeof item !== 'string' || !/^https:\/\//i.test(item) || item.length > 2048 || !agentUrlKey(item))) {
      fail(422, 'Send up to 100 https job links in checkedOpenUrls.');
    }
    checkedOpenUrls = data.checkedOpenUrls;
  }
  let errors = null;
  if (data.errors !== undefined && data.errors !== null) {
    if (!Array.isArray(data.errors) || data.errors.length > 20 || data.errors.some((item) => typeof item !== 'string' || item.length > 200)) {
      fail(422, 'Send up to 20 errors of up to 200 characters each.');
    }
    errors = data.errors;
  }
  const runId = engineRunId(data.runId);
  const orderId = engineOrderId(data.orderId);
  if (data.state !== undefined && !['done', 'failed'].includes(data.state)) fail(422, "Send state as 'done' or 'failed'.");
  const candidateId = typeof data.candidateId === 'string' && data.candidateId.length <= 200 ? data.candidateId : '';
  const reads = gatherReads(db);
  const [person, begun, reported] = await Promise.all([stmt(reads, 'SELECT email FROM candidates WHERE id = ?', candidateId).first(),
    engineRunIsOurs(reads, agent, runId, candidateId),
    runId ? stmt(reads, 'SELECT id, candidate_id AS candidateId FROM applydesk_runs WHERE run_id = ?', runId).first() : null]);
  if (!person) fail(404, 'No person with this candidate id.');
  if ((runId || given(data.email)) && person.email.toLowerCase() !== cleanEmail(data.email)) fail(404, 'No person with this candidate id and email.');
  if (reported) {
    if (reported.candidateId !== candidateId) fail(409, 'This runId was already used for another run.');
    return json({ id: reported.id, state: 'duplicate' });
  }
  // What the run cost, when it knows (whole euro cents): recorded spend for the weekly report (founder-ops.mjs).
  const costCents = count(data.costCents, 'costCents');
  if (checkedOpenUrls.length) {
    const cache = new Map();
    for (const href of checkedOpenUrls) {
      const matchId = await agentMatchId(db, candidateId, agentUrlKey(href), cache);
      if (matchId) checkedOpen.push(matchId);
    }
    checkedOpen = [...new Set(checkedOpen)];
  }
  const id = crypto.randomUUID();
  const at = now();
  const [saved] = await batch(db, [
    stmt(db, `INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, found, dropped_json, built, avg_ats, errors_json, run_id)
      SELECT ?1, id, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11 FROM candidates WHERE id = ?2 ON CONFLICT(run_id) WHERE run_id IS NOT NULL DO NOTHING RETURNING id`, id, candidateId, agent.name, startedAt, finishedAt, found,
    dropped && JSON.stringify(dropped), built, avgAts, errors && JSON.stringify(errors), runId),
    trackActivity(db, 'agent', agent, 'Run summary', id, at, { candidateId, afterWrite: true }),
    ...(runId ? engineRunEnds(db, agent, { runId, candidateId, orderId: orderId ?? begun?.orderId ?? null, rev: engineRevText(data.settingsRev), failed: data.state === 'failed', reason: errors?.[0], startedAt, finishedAt }, at) : []),
    ...applydeskOpenStatements(db, candidateId, checkedOpen, agent.email, at),
  ]);
  if (!saved.results?.length) {
    // The same summary came twice in the same moment, and the first one counts. Or the customer was deleted just now.
    const first = runId && await stmt(db, 'SELECT id FROM applydesk_runs WHERE run_id = ?', runId).first();
    return first ? json({ id: first.id, state: 'duplicate' }) : fail(404, 'No person with this candidate id.');
  }
  await spendRecord(env, 'cloud-run', { costCents: costCents || 0 });
  return json({ id }, 201);
}

// Monday of this week in Dublin.
function agentWeekStart() {
  const date = new Date(todayInDublin() + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

// The first moment of today in Dublin, as a UTC time: tailored CVs synced from then on are "built today".
function agentDayStart() {
  const today = todayInDublin();
  const noon = Date.parse(today + 'T12:00:00Z');
  for (const hours of [0, 1]) {
    const start = new Date(Date.parse(today + 'T00:00:00Z') - hours * 3600000).toISOString();
    if (accessIrishDay(start) === today && accessIrishDay(new Date(Date.parse(start) - 1000).toISOString()) !== today) return start;
  }
  return new Date(noon - 12 * 3600000).toISOString();
}

// When a role last changed: found, decided, closed or taken back, moved in the queue, applied for, or an employer's answer. jobsRev is the
// newest of them, so the tool reads a customer's roles again only when one changed. The roster and the person's file use the same text.
const AGENT_ROLES = 'matches m LEFT JOIN applydesk_queue q ON q.match_id = m.id LEFT JOIN applications a ON a.match_id = m.id';
const AGENT_ROLE_CHANGED = `MAX(m.created_at, ${['m.decided_at', 'm.closed_at', 'm.withdrawn_at', 'q.updated_at', 'a.updated_at',
  '(SELECT MAX(u.created_at) FROM application_updates u WHERE u.application_id = a.id)'].map((time) => `COALESCE(${time}, '')`).join(', ')})`;

async function agentRoster(env, agent) {
  const db = gatherReads(env.DB); // every read below goes to the database in one call
  const weekStart = agentWeekStart();
  const at = now();
  const [people, roles, leases, autopilots, built, bulk, settings, services, shared, newest, version] = await Promise.all([
    all(stmt(db, `SELECT c.id AS candidateId, c.email, ${applicationEmailSql('c')} AS applicationEmail, ${CUSTOMER_NAME} AS name, sp.weekly_goal AS weeklyGoal, ${AGENT_PAUSED} AS paused, ${ENGINE_REV}, ${ENGINE_LOOKED} AS lookedAt
      FROM application_permissions s JOIN candidates c ON c.id = s.candidate_id
      ${CUSTOMER_NAME_JOINS}
      LEFT JOIN candidate_search_preferences sp ON sp.candidate_id = c.id
      WHERE s.mode = 'active' AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id)
      ORDER BY c.email`)),
    all(stmt(db, `SELECT m.candidate_id AS candidateId, COUNT(CASE WHEN COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) >= ?1 THEN 1 END) AS appliedThisWeek, MAX(${AGENT_ROLE_CHANGED}) AS jobsRev
      FROM application_permissions s JOIN ${AGENT_ROLES} WHERE s.mode = 'active' AND m.candidate_id = s.candidate_id GROUP BY m.candidate_id`, weekStart)),
    all(stmt(db, 'SELECT candidate_id AS candidateId, stage, agent, expires_at AS expiresAt FROM agent_leases WHERE expires_at > ? ORDER BY candidate_id, stage', at)),
    all(stmt(db, `SELECT candidate_id AS candidateId, running, daily_cap AS dailyCap, ${computerKept('p.candidate_id', '?1', '?2', '?3', true)} AS kept FROM applydesk_autopilot p`, agent.name, at, computerSince(at))),
    all(stmt(db, `SELECT r.candidate_id AS candidateId, COUNT(*) AS built ${AGENT_BUILT} GROUP BY r.candidate_id`, agentDayStart())),
    all(stmt(db, `SELECT c.id AS candidateId, (${ENGINE_BULK_OPEN}) AS n FROM candidates c WHERE c.id IN (SELECT candidate_id FROM engine_orders WHERE bulk = 1 AND state IN ('waiting', 'taken'))`)),
    applydeskSettings(db),
    liveAccessByCustomer(db, todayInDublin()),
    engineSharedRow(db),
    liveLastNumber(db),
    knowledgeVersion({ ...env, DB: db }),
  ]);
  const autopilot = new Map(autopilots.map((row) => [row.candidateId, row]));
  // Many CVs that were asked for in one step count from the moment they were asked for, so the run leaves room for them.
  const builtToday = new Map(built.map((row) => [row.candidateId, row.built]));
  for (const { candidateId, n } of bulk) builtToday.set(candidateId, (builtToday.get(candidateId) || 0) + n);
  const jobs = new Map(roles.map((row) => [row.candidateId, row]));
  // Only people with a live paid service are on the roster, each with their services and the day each one ends.
  // autopilot: the switch is on for this person; paused: it was on once and the team turned it off; dailyCap: the most
  // applications a day; builtToday: tailored CVs synced for them today, without those the team asked for one by one.
  // elsewhere: kept for another computer that is on, so this one begins nothing for them.
  // settingsRev, jobsRev: the tool reads the person's file again when one of them is not the one it has.
  // lookedAt: when a run of any computer that ended well looked for roles for them, so a fresh computer does not search again. null: not in the last days.
  // gpt: an owner allowed that this person's confirmed facts may also go to OpenAI (gptFor). It is only there when it is true, so an older tool never finds it.
  // ai: the same for every AI that is linked to a computer (aiFor).
  const working = people.map(({ candidateId, email, applicationEmail, name, weeklyGoal, paused, lookedAt, ...parts }) => {
    const live = services.get(candidateId) || [];
    return { candidateId, email, applicationEmail, name, weeklyGoal, appliedThisWeek: jobs.get(candidateId)?.appliedThisWeek || 0, services: live.filter((item) => AGENT_ANY_SERVICE.includes(item.service)),
      autopilot: autopilot.get(candidateId)?.running === 1, elsewhere: Boolean(autopilot.get(candidateId)?.kept), paused: paused === 1, dailyCap: autopilot.get(candidateId)?.dailyCap ?? AUTOPILOT_DEFAULT_CAP,
      builtToday: builtToday.get(candidateId) || 0, settingsRev: engineRev(parts, live, shared?.updatedAt), jobsRev: jobs.get(candidateId)?.jobsRev || null, lookedAt,
      ...(settings.gptFor.includes(candidateId) || settings.aiFor.includes(candidateId) ? { gpt: true } : {}), ...(settings.aiFor.includes(candidateId) ? { ai: true } : {}) };
  }).filter((person) => person.services.length);
  return json({ weekStart, parallel: settings.parallel, people: working, leases, knowledgeVersion: version,
    logId: newest, sameJob: engineTeamValues(engineShared(shared?.value)).sameJob });
}

// Everything an agent needs for one person, and nothing about anyone else. matches has the approvals.json shape.
// ?since=<jobsRev> leaves out the roles and applications that did not change since that answer. All the rest is always whole.
async function agentContext(request, env, candidateId, since = null) {
  const db = gatherReads(env.DB); // reads asked for together go as one call
  if (since !== null && engineTime(since) !== since) fail(422, 'Send since as the jobsRev of the last answer.');
  const person = await agentPerson(db, candidateId, request.headers.get('X-Candidate-Email'));
  // joinedOn: past applications (past: true) must be sent on or before it. services: the live paid services and their ends.
  const summary = { candidateId: person.candidateId, email: person.email, name: person.name || '', mode: person.mode || 'off', deleting: Boolean(person.deleting),
    joinedOn: person.joinedOn, services: person.services };
  if (person.deleting) return json({ person: summary, knowledgeVersion: await knowledgeVersion({ ...env, DB: db }) });
  const [version, roles, tools, parts, own, shared, facts, newest, profile, preferences, matches, versions, applications, deliverables, linkedin, updates, permission, declines, waits, rules, templates, adverts, tooOld, ordered] = await Promise.all([
    knowledgeVersion({ ...env, DB: db }),
    all(stmt(db, `SELECT m.id, q.state AS queue, ${AGENT_ROLE_CHANGED} AS changedAt FROM ${AGENT_ROLES} WHERE m.candidate_id = ?`, person.candidateId)),
    all(stmt(db, "SELECT result_id AS id FROM agent_records WHERE candidate_id = ? AND kind = 'match'", person.candidateId)),
    stmt(db, `SELECT ${ENGINE_REV}, ${applicationEmailSql('c')} AS applicationEmail FROM candidates c WHERE c.id = ?`, person.candidateId).first(),
    engineOwnRow(db, person.candidateId), engineSharedRow(db),
    stmt(db, `SELECT ${ENGINE_FACTS_SENT} FROM customer_facts WHERE candidate_id = ?`, person.candidateId).first(),
    liveLastNumber(db),
    getProfile(db, person.candidateId), getSearchPreferences(db, person.candidateId), listMatches(db, person.candidateId),
    // Through the person's own roles, which have an index. Asked for by person, the CVs of everybody are read.
    all(stmt(db, 'SELECT v.id, v.sha256, v.ats_score AS atsScore FROM matches m JOIN application_cv_versions v ON v.match_id = m.id WHERE m.candidate_id = ?', person.candidateId)),
    all(stmt(db, `SELECT ${APPLICATION_COLUMNS} ${APPLICATION_SOURCE} WHERE m.candidate_id = ? ORDER BY a.created_at DESC LIMIT 500`, person.candidateId)),
    listDeliverables(db, person.candidateId), linkedinFor(db, person.candidateId), updatesFor(db, person.candidateId),
    stmt(db, 'SELECT profile_json FROM application_permissions WHERE candidate_id = ?', person.candidateId).first(),
    all(stmt(db, "SELECT id, decline_reason AS reason FROM matches WHERE candidate_id = ? AND decision = 'declined' AND decline_reason IS NOT NULL", person.candidateId)),
    // The newest word about each role, out of the last runs that left something.
    all(stmt(db, `SELECT w.value ->> 'matchId' AS id, w.value ->> 'text' AS text, w.value ->> 'kind' AS kind, w.value ->> 'app' AS app, e.rev, MAX(e.at) AS at
      FROM (SELECT waits_json, settings_rev AS rev, started_at AS at FROM engine_runs WHERE candidate_id = ? AND state <> 'working' AND waits_json LIKE '%matchId%' ORDER BY started_at DESC LIMIT 60) e, json_each(e.waits_json) w
      WHERE w.value ->> 'kind' IN ('form', 'login', 'cv', 'fact') GROUP BY 1`, person.candidateId)),
    all(stmt(db, WRITER_RULES_SQL)), cvTemplatesOf(db, person.candidateId),
    all(stmt(db, `SELECT d.match_id AS id, d.read_at AS at, ${ADVERT_PASTED()} AS pasted FROM matches m JOIN role_adverts d ON d.match_id = m.id WHERE m.candidate_id = ?`, person.candidateId)),
    all(stmt(db, `SELECT q.match_id AS id FROM applydesk_queue q WHERE q.candidate_id = ?1 AND ${roleOut('?2')}`, person.candidateId, todayInDublin())),
    all(stmt(db, `SELECT q.match_id AS id FROM applydesk_queue q WHERE q.candidate_id = ? AND q.own_order IS NOT NULL AND q.state IN ('ready-to-decide', 'ready-to-apply') ORDER BY q.own_order, q.match_id LIMIT 500`, person.candidateId)),
  ]);
  // waitsFor: why the last run left a role without a CV to a person. A computer that keeps nothing reads it here, and does not begin the role again.
  // When no true CV was good enough, that lasts until the facts or the settings change, and all of it until a person pasted the advert. waitsApp: the version of the program that gave up.
  const settingsRev = engineRev(parts, person.services, shared?.updatedAt);
  const kept = new Map(adverts.map((row) => [row.id, row]));
  const stands = new Map(waits.filter((row) => (!['cv', 'fact'].includes(row.kind) || engineCvRev(row.rev) === engineCvRev(settingsRev)) && !(kept.get(row.id)?.pasted && kept.get(row.id).at > row.at)).map((row) => [row.id, { waitsFor: row.text, waitsApp: row.app }]));
  // declineReason: why the team declined a role (audit item 56), so the run ranks similar roles lower. Team-only: never on a customer page.
  const declined = new Map(declines.map((row) => [row.id, row.reason]));
  // form: the answers the customer gave on the service form (city, right to work, visa, sponsorship, phone, notice, pay, roles,
  // places, employers to leave out, their own saved answers). profile is the account profile, which has none of them (audit item 38).
  let form = {};
  try { const parsed = JSON.parse(permission?.profile_json || '{}'); form = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; } catch { form = {}; }
  const cvs = new Map(versions.map((version) => [version.id, version]));
  // Each application's employer updates, newest first, so the tracking step can skip emails it already sent.
  const byApplication = Map.groupBy(updates, (update) => update.applicationId);
  const role = new Map(roles.map((row) => [row.id, row]));
  const byTool = new Set(tools.map((row) => row.id));
  // A role that came in between these reads has no row here yet: it is sent, and the next jobsRev is newer.
  const fresh = (matchId) => since === null || !role.has(matchId) || role.get(matchId).changedAt >= since;
  return json({ knowledgeVersion: version, settingsRev, jobsRev: roles.map((row) => row.changedAt).sort().at(-1) || null, logId: newest,
    settings: engineMerge(engineShared(shared?.value), engineParse(own?.settingsJson), templates), writer: writerRulesOf(rules), facts: engineFactsView(facts),
    // applicationEmail: the address for the CV and the forms. email stays the one that names the person in every call.
    person: { ...summary, applicationEmail: parts?.applicationEmail || person.email, linkedin: linkedin.url }, profile: profile || null, form, preferences, deliverables,
    tooOld: tooOld.map((row) => row.id), // the roles that the job filter leaves out (roleOut): they get no CV unless a person asks
    order: ordered.map((row) => row.id), // the roles somebody of the team put first by hand, in that order (own_order)
    applications: applications.filter((application) => fresh(application.matchId)).map((application) => ({ ...application, updates: (byApplication.get(application.id) || [])
      .map(({ category, sender, subject, receivedAt, source }) => ({ category, sender, subject, receivedAt, source })) })),
    // queue: where the role stands in the team's queue, or null. addedBy: 'tool' for a role an agent brought, else 'team'.
    matches: matches.filter((match) => fresh(match.id)).map((match) => ({ ...match, reviewCvSha256: cvs.get(match.reviewCvId)?.sha256 || null, reviewCvAtsScore: cvs.get(match.reviewCvId)?.atsScore ?? null,
      queue: role.get(match.id)?.queue || null, addedBy: byTool.has(match.id) ? 'tool' : 'team', ...(!match.reviewCvId && stands.has(match.id) ? stands.get(match.id) : {}),
      // advertAt: the text of its advert is kept here (GET /api/agent/roles/:id/advert). advertBy 'team': a person pasted it, so it counts before the page.
      ...(kept.has(match.id) ? { advertAt: kept.get(match.id).at, advertBy: kept.get(match.id).pasted ? 'team' : 'tool' } : {}),
      ...(declined.has(match.id) ? { declineReason: declined.get(match.id) } : {}) })) });
}

async function agentLease(request, env, agent, release) {
  const db = env.DB;
  const data = await readJson(request, 2048);
  const kind = Object.hasOwn(AGENT_STAGE_KIND, data.stage) ? AGENT_STAGE_KIND[data.stage] : null;
  if (!kind) fail(422, 'Choose a stage: find, tailor, apply or track.');
  const person = await agentPerson(db, data.candidateId, data.email);
  if (release) {
    await run(stmt(db, 'DELETE FROM agent_leases WHERE candidate_id = ? AND stage = ? AND agent = ?', person.candidateId, data.stage, agent.name));
    return json({ released: true });
  }
  // Finished papers of a paused computer still arrive (sync, cv). It begins nothing new.
  // The same for a customer who is kept for another computer that is on, unless this one was given an order for them already.
  if (['find', 'tailor'].includes(data.stage)) {
    const { kept } = await stmt(db, `SELECT ${computerKept('?1', '?2', '?3', '?4', true)} AS kept`, person.candidateId, agent.name, now(), computerSince(now())).first(), paused = agent.works === 'paused';
    const held = (kept || paused) && await stmt(db, 'SELECT 1 AS yes FROM agent_leases WHERE candidate_id = ? AND stage = ? AND agent = ? AND expires_at > ?', person.candidateId, data.stage, agent.name, now()).first();
    if (paused && !held) fail(409, 'This computer is paused on the Team page.');
    if (kept && !held && !await stmt(db, "SELECT 1 AS yes FROM engine_orders WHERE candidate_id = ? AND state = 'taken' AND taken_by = ?", person.candidateId, agent.name).first()) fail(409, `This customer is kept for ${kept}, which is on.`);
  }
  agentAllowed(person, kind, AGENT_STAGE_SERVICES[data.stage]);
  const seconds = data.seconds ?? 900;
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 3600) fail(422, 'Hold a lease for 60 to 3600 seconds.');
  const at = now();
  const lease = await stmt(db, `INSERT INTO agent_leases (candidate_id, stage, agent, acquired_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)
    ON CONFLICT(candidate_id, stage) DO UPDATE SET agent = excluded.agent, expires_at = excluded.expires_at,
      acquired_at = CASE WHEN agent_leases.agent = excluded.agent AND agent_leases.expires_at > ?4 THEN agent_leases.acquired_at ELSE excluded.acquired_at END
    WHERE agent_leases.agent = excluded.agent OR agent_leases.expires_at <= ?4
    RETURNING candidate_id AS candidateId, stage, agent, acquired_at AS acquiredAt, expires_at AS expiresAt`,
  person.candidateId, data.stage, agent.name, at, new Date(Date.parse(at) + seconds * 1000).toISOString()).first();
  if (!lease) {
    const holder = await stmt(db, 'SELECT agent, expires_at AS expiresAt FROM agent_leases WHERE candidate_id = ? AND stage = ?', person.candidateId, data.stage).first();
    fail(409, `Agent ${holder?.agent || 'another agent'} holds the ${data.stage} step for this person until ${holder?.expiresAt || 'soon'}.`);
  }
  // A new find lease starts one customer run of the cloud run: counted against the owner's daily cap (founder-ops.mjs, audit
  // item 90). Past the cap the lease is given back and refused with the reason; a renewal is never counted.
  if (data.stage === 'find' && lease.acquiredAt === at) {
    const allowed = await spendReserve(env, 'cloud-run', at);
    if (!allowed.ok) {
      await run(stmt(db, 'DELETE FROM agent_leases WHERE candidate_id = ? AND stage = ? AND agent = ? AND acquired_at = ?', person.candidateId, data.stage, agent.name, at));
      fail(429, allowed.reason);
    }
  }
  return json({ lease });
}

async function agentRoute(request, env, url) {
  // A computer that is being added has no key yet, only the ticket of its line (computers.mjs).
  if (url.pathname.startsWith('/api/agent/join/')) return computerJoinRoute(request, env, url);
  const agent = await agentFromRequest(request, env);
  const { pathname } = url;
  const method = request.method;
  // Jobs from Scrape Studio and the team's requests to it (scrape-studio.mjs).
  const studioResponse = await scrapeStudioAgentRoute(request, env, url, agent);
  if (studioResponse) return studioResponse;
  // Hiring contacts, and the do-not-contact list back to their sender (applydesk-contacts.mjs).
  const contactsResponse = await hiringContactsAgentRoute(request, env, url, agent);
  if (contactsResponse) return contactsResponse;
  // Everything below is about customers. A Scrape Studio key stops here, whatever it asks for.
  if (agent.scope !== 'all') fail(403, 'This key is for Scrape Studio. It opens jobs, scrape requests and hiring contacts only.');
  const computerResponse = await computerAgentRoute(request, env, url, agent);
  if (computerResponse) return computerResponse;
  const windowResponse = await windowAgentRoute(request, env, url, agent); // the ApplyJet window on it (window-link.mjs)
  if (windowResponse) return windowResponse;
  const personResponse = await appPersonRoute(request, env, url, agent); // what the app on it does for its person (app-person.mjs)
  if (personResponse) return personResponse;
  const linkResponse = engineLinkRoute(request, env, url, agent);
  if (linkResponse) return linkResponse;
  const wishResponse = await wishAgentRoute(request, env, url, agent); // what somebody said to the app, for the AI on this computer (app-wishes.mjs)
  if (wishResponse) return wishResponse;
  const linkedinResponse = await linkedinAgentRoute(request, env, url, agent); // texts for a LinkedIn profile, notes for people there (linkedin.mjs)
  if (linkedinResponse) return linkedinResponse;
  if (pathname === '/api/agent/roster' && method === 'GET') return agentRoster(env, agent);
  if (pathname === '/api/agent/knowledge' && method === 'GET') return agentKnowledge(env);
  const person = pathname.match(/^\/api\/agent\/people\/([^/]+)$/);
  if (person && method === 'GET') return agentContext(request, env, decodePath(person[1]), url.searchParams.get('since'));
  const baseCv = pathname.match(/^\/api\/agent\/people\/([^/]+)\/cv$/);
  if (baseCv && method === 'GET') return agentBaseCv(request, env, agent, decodePath(baseCv[1]));
  // One customer's job accounts (applydesk-connections.mjs): looked up by that customer's id and email only, never a password.
  const linked = pathname.match(/^\/api\/agent\/people\/([^/]+)\/connections$/);
  if (linked && method === 'GET') return agentConnections(request, env, decodePath(linked[1]));
  if (pathname === '/api/agent/runs' && method === 'POST') return agentRun(request, env, agent);
  if (pathname === '/api/agent/leases' && method === 'POST') return agentLease(request, env, agent, false);
  if (pathname === '/api/agent/leases/release' && method === 'POST') return agentLease(request, env, agent, true);
  if (pathname === '/api/agent/sync' && method === 'POST') return agentSync(request, env, agent);
  if (pathname === '/api/agent/cv' && method === 'PUT') return agentCv(request, env, agent);
  const advert = pathname.match(/^\/api\/agent\/roles\/([^/]+)\/advert$/);
  if (advert && method === 'PUT') return roleAdvertRoute(request, env, agent, decodePath(advert[1])); // role-timeline.mjs
  if (advert && method === 'GET') return roleAdvertRead(request, env, url, decodePath(advert[1]));
  const cvDocx = pathname.match(/^\/api\/agent\/cv\/([^/]+)\/docx$/);
  if (cvDocx && method === 'POST') return agentCvDocx(request, env, agent, decodePath(cvDocx[1]));
  const cvCover = pathname.match(/^\/api\/agent\/cv\/([^/]+)\/cover-letter$/);
  if (cvCover && method === 'POST') return agentCvCoverLetter(request, env, agent, decodePath(cvCover[1]));
  const cvLetter = pathname.match(/^\/api\/agent\/cv\/([^/]+)\/letter$/);
  const cvWords = pathname.match(/^\/api\/agent\/cv\/([^/]+)\/words$/);
  if (cvWords && method === 'PUT') return agentCvWords(request, env, agent, decodePath(cvWords[1]));
  if (cvLetter && method === 'POST') return agentLetterFile(request, env, agent, decodePath(cvLetter[1]));
  fail(404, 'This agent route was not found.');
}

// Operations > Team > Agents. The owner creates and revokes keys; admins can see them.
async function staffAgentsRoute(request, env, url, user) {
  const db = env.DB;
  const method = request.method;
  if (url.pathname === '/api/staff/agents' && method === 'GET') {
    const at = now();
    const agents = await all(stmt(db, `SELECT k.name, k.scope, k.created_by AS createdBy, k.created_at AS createdAt, k.last_seen_at AS lastSeenAt,
        k.revoked_at AS revokedAt,
        (SELECT COUNT(*) FROM agent_records r WHERE r.agent = k.name AND r.created_at >= ?1)
          + (SELECT COUNT(*) FROM agent_records_extra r WHERE r.agent = k.name AND r.created_at >= ?1) AS recordsThisWeek,
        (SELECT COUNT(*) FROM agent_leases l WHERE l.agent = k.name AND l.expires_at > ?2) AS activeLeases
      FROM agent_keys k WHERE k.holder IS NULL ORDER BY k.revoked_at IS NOT NULL, k.name`, new Date(Date.parse(at) - 7 * 86400000).toISOString(), at));
    return json({ agents: agents.map((agent) => ({ ...agent, expiresAt: agentKeyEnds(agent.createdAt), expired: agentKeyEnds(agent.createdAt) <= at })) });
  }
  if (url.pathname === '/api/staff/agents' && method === 'POST') {
    const data = await readJson(request, 1024);
    const name = typeof data.name === 'string' ? data.name.trim().toLowerCase() : '';
    if (!AGENT_NAME.test(name)) fail(422, 'Name the agent with 2 to 40 lowercase letters, digits or dashes, starting with a letter.');
    const scope = data.scope ?? 'all';
    if (!AGENT_SCOPES.includes(scope)) fail(422, 'Choose what this key opens.');
    // Scrape Studio can make its key itself and show only the code of it, the SHA-256 that is kept here anyway. Then no key is handed over.
    // A code counts once: a key that was revoked does not come back with it, and a key that has ended does not start again.
    const code = data.code === undefined ? '' : String(data.code).trim().toLowerCase();
    if (code && (scope !== 'scraper' || !AGENT_SHA256.test(code))) fail(422, 'That is not the code of a Scrape Studio key: 64 letters and digits.');
    if (code && await stmt(db, 'SELECT 1 AS yes FROM agent_keys WHERE key_hash = ?', code).first()) fail(409, 'This code was used before. Let Scrape Studio make a new key and take the code of that one.');
    const key = code ? null : agentNewKey();
    const at = now();
    const [saved] = await batch(db, [
      stmt(db, `INSERT INTO agent_keys (name, key_hash, scope, created_by, created_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET key_hash = excluded.key_hash, scope = excluded.scope, created_by = excluded.created_by, created_at = excluded.created_at,
          revoked_at = NULL, last_seen_at = NULL
        WHERE agent_keys.revoked_at IS NOT NULL AND agent_keys.holder IS NULL RETURNING name`, name, code || await serviceHex(jobEncoder.encode(key)), scope, user.email, at),
      auditStaff(db, user, 'Agent key created', name, at, true),
    ]);
    if (!saved.results?.length) fail(409, 'This agent already has an active key. Revoke it first.');
    return json({ agent: { name, scope, createdAt: at, expiresAt: agentKeyEnds(at) }, ...(key ? { key } : {}) }, 201);
  }
  const one = url.pathname.match(/^\/api\/staff\/agents\/([^/]+)$/);
  if (one && method === 'DELETE') {
    const name = decodePath(one[1]);
    const at = now();
    const [revoked] = await batch(db, [
      stmt(db, 'UPDATE agent_keys SET revoked_at = ? WHERE name = ? AND holder IS NULL AND revoked_at IS NULL RETURNING name', at, name),
      auditStaff(db, user, 'Agent key revoked', name, at, true),
      stmt(db, 'DELETE FROM agent_leases WHERE agent = ? AND NOT EXISTS (SELECT 1 FROM agent_keys WHERE name = agent_leases.agent AND holder IS NOT NULL)', name),
    ]);
    if (!revoked.results?.length) fail(404, 'No agent with an active key has this name.');
    return json({ revoked: true });
  }
  fail(404, 'This page was not found.');
}

// One person, one email: a second sign-in method for the same verified email (platform or Google) opens the candidate
// record that already exists, so one person's data never splits across two ids.
async function canonicalUser(env, user) {
  if (!user) return user;
  const { canonicalId } = await accountStanding.of(env, user);
  return canonicalId ? accountStanding.move(user, { ...user, id: canonicalId }) : user;
}
