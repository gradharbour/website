// Test server: runs GradHarbour's REAL worker code on this computer (127.0.0.1), with made-up people, a database and files
// that live in memory only. tests/test_gradharbour.py starts it; nothing here ever reaches gradharbour.com.
//
//   GRADHARBOUR_CODE=<a copy of the website repo, built once with: node server/build.mjs>  node tests/gradharbour/server.mjs
//
// Needs Node 22 or later. The first line on stdout is {"url", "key", "control"}: the address, an agent key made for this run, and
// the password for POST /__test. That route takes {"do": <one of OPS below>, ...} and changes the made-up world the way
// GradHarbour's website, its team or a bad day would. Where a real route exists it is used, so its rules apply here too.
// Without the website's code the tests use tests/gradharbour/standin.py, which answers the same routes and the same OPS.
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const code = process.env.GRADHARBOUR_CODE || '';
const built = join(code, 'dist', 'server', 'index.js');
if (!code || !existsSync(built) || !existsSync(join(code, 'drizzle'))) {
  console.error(`Set GRADHARBOUR_CODE to a copy of the GradHarbour repo and build it once there: node server/build.mjs (no ${built})`);
  process.exit(1);
}

// The database and the file store the worker gets on Cloudflare (D1 and R2), in memory: as in the website's own server/check-agent-link.mjs.
const sql = new DatabaseSync(':memory:');
if (sql.limits) sql.limits.compoundSelect = 5; // D1 allows at most 5 parts in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
for (const name of readdirSync(join(code, 'drizzle')).filter((file) => file.endsWith('.sql')).sort()) sql.exec(readFileSync(join(code, 'drizzle', name), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, n) => { indexed.push(args[Number(n) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  sql.exec('BEGIN');
  try { const results = queries.map((query) => query.all()); sql.exec('COMMIT'); return results; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const files = new Map();
const BUCKET = {
  put(key, bytes) { files.set(key, new Uint8Array(bytes)); },
  get(key) { const bytes = files.get(key); return bytes ? { body: bytes, arrayBuffer: async () => bytes.slice().buffer } : null; },
  delete(key) { files.delete(key); },
};
const env = { DB, BUCKET, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: '',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
globalThis.fetch = async () => { throw new Error('The test server has no network.'); }; // the worker may not reach anything
const { default: worker } = await import(pathToFileURL(built).href);

const ORIGIN = 'https://gradharbour.example';
const now = () => new Date().toISOString();
const rows = (query, ...args) => sql.prepare(query).all(...args);
const as = (id, email) => ({ origin: ORIGIN, 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
let visitors = 0;
async function site(method, path, who, data) { // one call to the website as a signed-in person; an error answer stops the test
  const response = await worker.fetch(new Request(ORIGIN + path, { method, body: data && JSON.stringify(data),
    headers: { ...who, 'CF-Connecting-IP': '192.0.2.' + (visitors++ % 250 + 1), ...(data && { 'content-type': 'application/json' }) } }), env);
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : {};
}

const faults = [];
const OPS = {
  // A customer: account, profile, preferences, the service form, paid services ({service: last day}), ApplyJet switch and daily cap.
  async person({ id, name, email, mode = 'active', services = { 'application-support': '2099-12-31' }, autopilot = true, dailyCap = 12, joinedOn, profile, preferences, form }) {
    const who = as(id, email);
    await site('POST', '/api/account', who, {});
    // The website fills these two records from the customer's own form (detailsCopies in server/customer-dashboard.mjs) and has no route
    // for them alone since 23 Dec 2026. The team's older customers have more in them than the form asks, so they are written here.
    if (name) {
      const has = { targetRoles: 'Analyst', location: 'Dublin', educationLevel: '', skills: '', employmentPreferences: '', ...profile };
      sql.prepare(`INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, name, has.location, has.educationLevel, has.targetRoles, has.skills, has.employmentPreferences, now());
    }
    if (preferences) {
      const wish = { roleFamily: '', seniority: '', minimumAnnualPay: null, currency: '', keywords: '', weeklyGoal: null, permissionType: '', permissionEnd: null, ...preferences };
      sql.prepare(`INSERT INTO candidate_search_preferences (candidate_id, role_family, seniority, minimum_annual_pay, currency, keywords, weekly_goal, permission_type, permission_end)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, wish.roleFamily, wish.seniority, wish.minimumAnnualPay, wish.currency, wish.keywords, wish.weeklyGoal, wish.permissionType, wish.permissionEnd);
    }
    if (joinedOn) sql.prepare('UPDATE candidates SET created_at = ? WHERE id = ?').run(joinedOn + 'T12:00:00.000Z', id);
    sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, 'cv', ?, ?)")
      .run(id, mode, JSON.stringify(form || {}), now());
    sql.prepare(`INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, updated_by, updated_at) VALUES (?, ?, ?, ?, 'test', ?)`)
      .run(id, autopilot ? 1 : 0, dailyCap, autopilot ? now() : null, now());
    for (const [service, expiresOn] of Object.entries(services)) await OPS.service({ id, service, expiresOn });
  },
  // Give a paid service, or change its last day (a day in the past ends it).
  async service({ id, service, expiresOn }) {
    const path = `/api/staff/candidates/${encodeURIComponent(id)}/services`;
    const [had] = rows('SELECT id FROM customer_services WHERE candidate_id = ? AND service = ? AND removed_at IS NULL', id, service);
    if (had) return void sql.prepare('UPDATE customer_services SET purchased_on = min(purchased_on, ?1), expires_on = ?1 WHERE id = ?2').run(expiresOn, had.id);
    if (expiresOn > '2028') return void sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
      VALUES (?, ?, ?, '2025-01-01', ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run(id + ':' + service, id, service, expiresOn, now(), now());
    await site('POST', path, owner, { service, purchasedOn: '2026-01-01', expiresOn, note: '' });
  },
  async cv({ id, email, base64 }) { // their own CV (POST /api/cv)
    const body = Buffer.from(base64, 'base64');
    const reply = await worker.fetch(new Request(ORIGIN + '/api/cv', { method: 'POST', headers: { ...as(id, email), 'content-type': 'application/pdf', 'x-filename': 'cv.pdf' }, body }), env);
    if (!reply.ok) throw new Error(await reply.text());
  },
  form({ id, form }) { sql.prepare('UPDATE application_permissions SET profile_json = ? WHERE candidate_id = ?').run(JSON.stringify(form), id); }, // changed by the customer
  // The customer takes back the approval of a role (POST /api/matches/:id/decision).
  async withdraw({ id, email, match }) { await site('POST', `/api/matches/${match}/decision`, as(id, email), { decision: 'withdraw' }); },
  mode({ id, mode }) { sql.prepare('UPDATE application_permissions SET mode = ? WHERE candidate_id = ?').run(mode, id); },
  deletion({ id }) { sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run(id, now()); },
  // The team's button Start or Pause ApplyJet for one customer.
  desk({ id, on }) { sql.prepare('UPDATE applydesk_autopilot SET running = ?, version = version + 1 WHERE candidate_id = ?').run(on ? 1 : 0, id); },
  cap({ id, dailyCap }) { sql.prepare('UPDATE applydesk_autopilot SET daily_cap = ?, version = version + 1 WHERE candidate_id = ?').run(dailyCap, id); },
  // Operations > Control, with the real routes: the list of all settings, one customer's settings ({ key: value }), the facts, and orders.
  async catalogue() { return (await site('GET', '/api/staff/engine/defaults', owner)).catalogue; },
  async settings({ id, settings }) {
    const path = `/api/staff/candidates/${encodeURIComponent(id)}/engine`;
    const { version } = await site('GET', path, owner);
    return site('PUT', path, owner, { version, change: { settings } });
  },
  async facts({ id, text, confirm = true }) { // confirm: what a named person of the team does after they read it
    const path = `/api/staff/candidates/${encodeURIComponent(id)}/facts`;
    const { version } = await site('GET', path, owner);
    return site('PUT', path, owner, { version, text, confirm });
  },
  // Facts that somebody confirmed before the website wrote each job in the one form that the checks read.
  oldFacts({ id, text }) { sql.prepare("UPDATE customer_facts SET confirmed_text = ?1, version = version + 1, confirmed_at = ?2, updated_at = ?2 WHERE candidate_id = ?3").run(text, now(), id); },
  async readFacts({ id }) { return site('GET', `/api/staff/candidates/${encodeURIComponent(id)}/facts`, owner); },
  async order(order) { return site('POST', '/api/staff/engine/orders', owner, order); },
  // The advert of a role that no program can read, pasted by a person of the team.
  async paste({ match, text }) { return site('PUT', `/api/staff/roles/${match}/advert`, owner, { text }); },
  // Words of a CV that somebody of the team changed in its window: { cv, lines: [{ n, text }], takeBack }.
  async edit({ cv, ...data }) { return site('POST', `/api/staff/cvs/${cv}/edit`, owner, data); },
  async window({ cv }) { return { ...await site('GET', `/api/staff/cvs/${cv}`, owner), words: (await site('GET', `/api/staff/cvs/${cv}/words`, owner)).lines }; },
  // The page to prepare an interview: { match, page } saves it, { match, ask: true } asks the tool for it, { match } reads it.
  async interviewPage({ match, ask, page, version, shown }) {
    return site(ask ? 'POST' : page ? 'PUT' : 'GET', `/api/staff/roles/${match}/interview-page`, owner, page && { page, version, shown });
  },
  // A form that waits for the AI (server/form-ai.mjs): what the cloud browser writes when it meets questions. The answers come back with { match }.
  form_asks({ id, match, questions }) {
    if (!questions) return { questions: rows('SELECT id, question, answer, answered_by AS by FROM form_questions WHERE match_id = ? ORDER BY rowid', match) };
    sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, ?, 'Acme Foods', 'Marketing Executive', 'Cork', ?, '', ?)").run(match, id, 'https://careers.acme.example/' + match, now());
    sql.prepare("INSERT INTO role_adverts (match_id, body, agent, read_at) VALUES (?, 'You write our newsletter.', 'test', ?)").run(match, now());
    for (const [n, { question, kind, options = [] }] of questions.entries()) sql.prepare('INSERT INTO form_questions (id, candidate_id, match_id, ask_key, question, kind, options_json, keep, asked_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)')
      .run(match + '-q' + (n + 1), id, match, 'w:' + question.toLowerCase(), question, kind, JSON.stringify(options), now());
    const [{ order }] = rows("INSERT INTO engine_orders (candidate_id, kind, match_id, asked_by, asked_at, expires_at) VALUES (?, 'answers', ?, 'owner@example.com', ?, ?) RETURNING id AS 'order'", id, match, now(), new Date(Date.now() + 360000).toISOString());
    sql.prepare('INSERT INTO engine_order_papers (order_id, candidate_id, ask_json) VALUES (?, ?, ?)').run(order, id, JSON.stringify({ ids: questions.map((_, n) => match + '-q' + (n + 1)) }));
  },
  // A wish on the website (server/app-wishes.mjs), as the browser of the owner sends it, and with { id } as it looks for the answer. wishes: what is kept of them.
  async wish({ id, ...ask }) { return id ? site('GET', '/api/staff/app/wish/' + id + '?wait=0', owner) : site('POST', '/api/staff/app/wish', owner, ask); },
  wishes() { return rows('SELECT * FROM app_wishes'); },
  // LinkedIn for a customer (server/linkedin.mjs), as a person of the team uses it: the path behind /api/staff/linkedin/.
  async linkedin({ method, path, data }) { return site(method, '/api/staff/linkedin/' + path, owner, data); },
  async orderBack({ id }) { await site('DELETE', '/api/staff/engine/orders/' + id, owner); },
  // Operations > Control > CV and prompts: a draft, and the owner publishes it (number: an earlier version again, 0 is the standard).
  async rules({ kind, text, number }) {
    const version = async () => (await site('GET', '/api/staff/writer-rules', owner)).kinds.find((one) => one.id === kind).version;
    if (number !== undefined) return site('POST', `/api/staff/writer-rules/${kind}/again`, owner, { version: await version(), number });
    await site('PUT', '/api/staff/writer-rules/' + kind, owner, { version: await version(), text });
    return site('POST', `/api/staff/writer-rules/${kind}/publish`, owner, { version: await version(), note: 'A test' });
  },
  async runs({ limit }) { await site('PUT', '/api/staff/crm/settings', owner, { key: 'spend', value: { whatsappAi: 0, cloudRuns: limit, digest: false } }); },
  async agent({ name }) { return { key: (await site('POST', '/api/staff/agents', owner, { name })).key }; },
  // Operations > Team > Computers (tests/test_gradharbour_pc.py): the line of a teammate, the list, an owner's yes, a change, taking away.
  async line({ person = 'owner' } = {}) {
    const who = as(person, person + '@example.com');
    if (person !== 'owner') await site('PUT', '/api/staff/access', owner, { email: person + '@example.com', role: 'admin', enabled: true });
    return { ticket: (await site('POST', '/api/staff/computers/invites', who, { system: 'windows' })).line.match(/join\/([^/]+)\//)[1] };
  },
  async computers() { return site('GET', '/api/staff/computers', owner); },
  async allow({ allow = true } = {}) { for (const row of (await OPS.computers()).requests) await site('POST', '/api/staff/computers/requests/' + row.id, owner, { allow }); },
  async computer({ name, ...change }) { await site('PATCH', '/api/staff/computers/' + name, owner, change); },
  async takeAway({ name }) { await site('DELETE', '/api/staff/computers/' + name, owner); },
  // Nothing was heard of a run and its steps for longer than they are kept.
  lapse() { sql.exec("UPDATE agent_leases SET expires_at = '2020-01-01T00:00:00.000Z'; UPDATE engine_runs SET beat_at = '2020-01-01T00:00:00.000Z' WHERE state = 'working'"); },
  async revoke({ name }) { await site('DELETE', '/api/staff/agents/' + name, owner); },
  // The GradHarbour team in Operations: approve or decline a role, record an application they sent by hand, change a stage, note an employer email.
  async decide({ match, decision, reason }) { await site('POST', `/api/staff/apply-queue/${match}/decide`, owner, { decision, reason }); },
  async apply({ match, submittedOn }) {
    const [{ cv }] = rows('SELECT review_cv_id AS cv FROM matches WHERE id = ?', match);
    return (await site('POST', '/api/staff/applications', owner, { matchId: match, cvVersionId: cv, submittedOn, notes: '' })).application;
  },
  async status({ application, status }) {
    const [{ at }] = rows('SELECT updated_at AS at FROM applications WHERE id = ?', application);
    await site('PATCH', '/api/staff/applications/' + application, owner, { status, previousUpdatedAt: at });
  },
  async update({ application, category, from, subject, receivedOn }) {
    await site('POST', `/api/staff/applications/${application}/updates`, owner, { category, from, subject, receivedOn });
  },
  // The page Jobs found: the check that runs every 5 minutes compares what came with every customer, and the team puts a job on a list.
  async check() {
    sql.prepare('UPDATE job_finds SET updated_at = ?').run(new Date(Date.now() - 120000).toISOString()); // a job is looked at when it is a minute old
    const jobs = [];
    // At the start of these ten minutes: in the quiet hours of the night every second run is for accounts that leave (server/accounts.mjs).
    await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Math.floor(Date.now() / 600000) * 600000 }, env, { waitUntil: (promise) => jobs.push(promise) });
    await Promise.allSettled(jobs);
    return rows('SELECT f.candidate_id AS who, j.company, f.state FROM job_fits f JOIN job_finds j ON j.id = f.job_id ORDER BY f.candidate_id, j.company');
  },
  async addFound({ id, company }) {
    const [{ job }] = rows('SELECT id AS job FROM job_finds WHERE company = ?', company);
    return site('POST', '/api/staff/job-fits', owner, { customer: id, action: 'add', jobs: [job] });
  },
  // A bad day: the next `times` calls to a path that starts with `path` (after letting `after` through) answer `status`, or are
  // done but their answer is lost (lose: true).
  fault({ path = '/api/agent/', times = 1, after = 0, status = 500, error = 'Something went wrong.', lose = false, headers = {} }) {
    faults.push({ path, times, after, status, error, lose, headers });
  },
  noFaults() { faults.length = 0; },
  // Everything kept about each person, for the tests to compare.
  state() {
    const people = Object.fromEntries(rows('SELECT id, email FROM candidates').map(({ id, email }) => [id, { email, matches: [], cvs: [], applications: [], updates: [], runs: [], working: [], deliverables: [] }]));
    for (const row of rows(`SELECT id, candidate_id AS who, company, role, location, url, notes, source, decision, decline_reason AS declineReason, run_id AS runId,
      closed_at AS closedAt, closed_reason AS closedReason, fit_json AS fit, eval_json AS eval FROM matches ORDER BY created_at, id`)) people[row.who].matches.push({ ...row, fit: JSON.parse(row.fit || 'null'), eval: JSON.parse(row.eval || 'null') });
    for (const row of rows(`SELECT v.id, v.candidate_id AS who, match_id AS matchId, filename, sha256, ats_score AS ats, ats_detail_json AS detail, ats_missing_json AS missing, run_id AS runId,
      docx_sha256 AS docx, cover_letter_text AS letter, letter_docx_sha256 AS letterDocx, letter_pdf_sha256 AS letterPdf, source_text AS source, gains_json AS gains, weak_json AS weak
      FROM application_cv_versions v LEFT JOIN cv_papers p ON p.version_id = v.id ORDER BY created_at, v.id`)) people[row.who].cvs.push({ ...row, stored: files.has('candidate-cvs/' + row.id) });
    for (const row of rows(`SELECT a.id, m.candidate_id AS who, a.match_id AS matchId, m.url, a.status, a.submitted_on AS submittedOn, a.notes, a.evidence_url AS evidenceUrl,
      a.follow_up_on AS followUpOn, a.cover_letter AS coverLetter, v.sha256 AS cvSha256 FROM applications a JOIN matches m ON m.id = a.match_id
      LEFT JOIN application_cv_versions v ON v.id = a.cv_version_id ORDER BY a.created_at, a.id`)) people[row.who].applications.push(row);
    for (const row of rows('SELECT application_id AS applicationId, candidate_id AS who, category, sender, subject, received_at AS receivedAt, meeting_json AS meeting FROM application_updates')) people[row.who].updates.push(row);
    for (const row of rows('SELECT candidate_id AS who, agent, found, built, dropped_json AS dropped, avg_ats AS avgAts, errors_json AS errors, run_id AS runId FROM applydesk_runs')) people[row.who].runs.push(row);
    for (const row of rows(`SELECT id, candidate_id AS who, agent, state, step, done, total, note, steps_json AS steps, waits_json AS waits, order_id AS orderId, settings_rev AS rev
      FROM engine_runs ORDER BY started_at, id`)) people[row.who].working.push({ ...row, steps: JSON.parse(row.steps), waits: JSON.parse(row.waits) });
    for (const row of rows('SELECT * FROM service_deliverables')) people[row.candidate_id].deliverables.push(row);
    const queue = Object.fromEntries(rows('SELECT match_id AS id, state, reason, route, note FROM applydesk_queue').map(({ id, ...row }) => [id, row]));
    return { people, queue, orders: rows('SELECT id, o.candidate_id AS who, kind, state, message, run_id AS runId, answer_json AS answer FROM engine_orders o LEFT JOIN engine_order_papers p ON p.order_id = o.id ORDER BY id').map((row) => ({ ...row, answer: JSON.parse(row.answer || 'null') })), leases: rows('SELECT candidate_id AS who, stage, agent FROM agent_leases WHERE expires_at > ?', now()) };
  },
  // What the customer's own pages get, to prove that nothing internal is in it.
  async view({ id, email }) { return { progress: await site('GET', '/api/progress', as(id, email)), details: await site('GET', '/api/me/details', as(id, email)) }; },
};

const control = randomBytes(16).toString('hex');
const { key } = await OPS.agent({ name: 'applyjet' });

const server = createServer(async (request, response) => {
  const answer = (status, body, headers = {}) => { response.writeHead(status, headers); response.end(body); };
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  try {
    if (request.url === '/__test') {
      if (request.headers['x-control'] !== control) return answer(403, '{}');
      const { do: name, ...given } = JSON.parse(body);
      if (!Object.hasOwn(OPS, name)) throw new Error('no such op: ' + name);
      return answer(200, JSON.stringify(await OPS[name](given) ?? {}), { 'content-type': 'application/json' });
    }
    const fault = faults.find((item) => item.times > 0 && request.url.startsWith(item.path) && item.after-- <= 0);
    if (fault) fault.times -= 1;
    if (fault && !fault.lose) return answer(fault.status, JSON.stringify({ error: fault.error }), { 'content-type': 'application/json', ...fault.headers });
    const headers = Object.entries(request.headers).filter(([name]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(name));
    const reply = await worker.fetch(new Request(ORIGIN + request.url, { method: request.method,
      headers: [...headers, ['CF-Connecting-IP', '192.0.2.9']], body: body.length ? body : undefined }), env);
    const bytes = Buffer.from(await reply.arrayBuffer());
    if (fault) return response.destroy(); // done, but the answer never arrives
    answer(reply.status, bytes, Object.fromEntries(reply.headers));
  } catch (error) {
    answer(599, JSON.stringify({ error: 'test server: ' + error.message }), { 'content-type': 'application/json' });
  }
});
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port, key, control })));
