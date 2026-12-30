import '../scripts/d1-limits.mjs';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { plainText } from '../dist/portal-shared.js';

// The site runs on Cloudflare's Free plan: 50 database calls per request or scheduled run (a db.batch() counts as one), and D1 refuses a
// LIKE pattern over 50 bytes. This check opens every staff page's data with many customers and fails on the call that would fail live.
const CUSTOMERS = 60;
const CALLS_ALLOWED = 50;
const ROUTE_BUDGET = 30; // leaves room for the pages to grow before they reach the limit

const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));

let calls = 0;
let asked = null; // the queries of one run, while a list is here
const used = () => { calls += 1; if (calls > CALLS_ALLOWED) throw new Error('Too many API requests by single Worker invocation.'); };
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  run_() {
    asked?.push(this);
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args), meta: {} };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  async first() { used(); return this.run_().results[0] || null; }
  async all() { used(); return this.run_(); }
  async run() { used(); return this.run_(); }
}
const DB = { prepare: (query) => new Statement(query), async batch(queries) {
  used();
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.run_()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com',
  GRADHARBOUR_RESEND_KEY: 're_test_' + 'x'.repeat(24), AUTOMATION_SIGNING_SECRET: 'a'.repeat(40), GRADHARBOUR_PORTAL_VAULT_KEY: 'v'.repeat(40) };
let mails = 0;
globalThis.fetch = async () => { mails += 1; return new Response('{"id":"mail-1"}', { status: 200, headers: { 'content-type': 'application/json' } }); };
const origin = 'https://gradharbour.example';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };
let ip = 1;
async function call(path, { method = 'GET', data } = {}, status = 200) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...owner, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, `${path}: ${response.status} after ${calls} database calls ${text.slice(0, 200)}`);
  try { return text ? JSON.parse(text) : null; } catch { return text; }
}
const put = (query, ...args) => sql.prepare(query).run(...args);
const iso = (daysAgo = 0) => new Date(Date.now() - daysAgo * 86400000).toISOString();
const day = (ahead = 0) => new Date(Date.now() + ahead * 86400000).toISOString().slice(0, 10);

// ---------- Many customers, each with a service, a consent, jobs in the Apply queue and applications ----------
await call('/api/staff/overview');
const LONG_NAME = 'Department of Enterprise, Trade and Employment Shared Services Dublin';
sql.exec('BEGIN');
for (let n = 0; n < CUSTOMERS; n++) {
  const id = 'c' + n;
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, `customer${n}@example.net`, iso(90 - n));
  put("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', 'MSc', 'Analyst', 'SQL', '', ?)", id, 'Customer ' + n, iso(1));
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, ?, ?, ?)", id, n === 1 ? 'withdrawn' : 'active', 'cv-' + id,
    JSON.stringify({ roles: 'Analyst', locations: 'Dublin', ...(n === 2 ? { visaExpiry: day(-3) } : {}) }), iso(20));
  put('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 600, ?)', id, 'cv-' + id, 'cv.pdf', iso(20));
  if (n !== 3) put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)", 's' + n, id, day(-10), day(30), iso(10), iso(10));
  put("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, team_decides, started_at, updated_by, updated_at) VALUES (?, ?, 12, 1, ?, 'owner@example.com', ?)", id, n === 4 ? 0 : 1, iso(9), iso(9));
  for (let j = 0; j < 3; j++) {
    const match = `${id}-m${j}`;
    put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, ?, ?, 'Analyst', 'Dublin', ?, '', ?, ?, ?)", match, id, 'Company ' + j, `https://jobs.example.com/${id}/${j}`, j ? 'approved' : 'pending', iso(3), j ? iso(2) : null);
    if (j < 2) put("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(match_id) DO UPDATE SET state = excluded.state, state_at = excluded.state_at", match, id, j ? 'ready-to-apply' : 'ready-to-decide', iso(0.1), iso(0.1));
    else put("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES (?, ?, 'submitted', '', '', ?, ?, ?)", id + '-a', match, iso(1), iso(1), day(-1));
  }
}
put("INSERT INTO engine_runs (id, candidate_id, agent, started_at, beat_at) VALUES ('r-limits-0000', 'c0', 'desk-older', ?, ?)", iso(0.01), iso(0.01));
put(`INSERT INTO job_finds (id, link, studio_id, title, company, url, title_words, more_words, status, fresh_on, sent_by, received_at, updated_at) VALUES (1, 'https://jobs.example.com/1', 'x:1', 'Analyst', 'Company 1', 'https://jobs.example.com/1', ' analyst ', '', 'open', ?, 'Scrape Studio', ?, ?)`, day(), iso(), iso());
put("INSERT INTO scrape_requests (id, kind, value, state, asked_by, asked_at, done_at) VALUES (1, 'search', 'Analyst', 'done', 'owner@example.com', ?, ?)", iso(), iso());
sql.exec('COMMIT');

// ---------- Every page's data answers inside the budget ----------
const measured = [];
const from = day(-30), to = day(14), today = day();
const READS = ['/api/session', '/api/staff/changes', '/api/staff/changes?since=1', '/api/changes', '/api/staff/candidates/c0/view/changes', '/api/staff/overview', '/api/staff/progress', '/api/staff/board', '/api/staff/board?customer=c0', '/api/staff/search?q=customer', '/api/staff/search?q=company&employer=1', '/api/staff/board?list=sent', `/api/staff/reporting?from=${from}&to=${today}`, '/api/staff/alerts', '/api/staff/application-service', '/api/staff/funnel', '/api/staff/leads',
  '/api/staff/activity', '/api/staff/candidates', '/api/staff/candidates?q=customer', '/api/staff/candidates/c0', '/api/staff/candidates/c0/file', '/api/staff/candidates/c0/timeline', '/api/staff/candidates/c0/timeline?topic=jobs', '/api/staff/roles/c0-m0', '/api/staff/roles/c0-m0/timeline', '/api/staff/candidates/c0/progress',
  '/api/staff/candidates/c0/services', '/api/staff/candidates/c0/application-service', '/api/staff/candidates/c0/autopilot', '/api/staff/candidates/c0/details-checklist', '/api/staff/candidates/c0/portal-accounts',
  '/api/staff/candidates/c0/connections', '/api/staff/candidates/c0/weekly', '/api/staff/matches?candidateId=c0', '/api/staff/applications?candidateId=c0', '/api/staff/service-access?view=all', '/api/staff/apply-queue',
  '/api/staff/apply-queue?limit=10', '/api/staff/apply-queue?state=ready-to-decide&limit=200&sort=cv', '/api/staff/apply-queue?search=customer&sort=fit', '/api/staff/apply-queue/count', '/api/staff/apply-queue/c0-m0',
  '/api/staff/apply-queue/results', '/api/staff/applydesk/settings', '/api/staff/hiring-contacts', '/api/staff/outreach', '/api/staff/outreach/numbers', '/api/staff/outreach/people', '/api/staff/outreach/mails?show=planned', '/api/staff/outreach/answers', '/api/staff/outreach/customers/c0', '/api/staff/crm/meta', '/api/staff/crm/people', '/api/staff/crm/companies',
  '/api/staff/crm/lists', '/api/staff/crm/imports', '/api/staff/crm/settings', '/api/staff/crm/templates', `/api/staff/crm/channels?from=${from}&to=${today}`, '/api/staff/crm/person?email=customer0@example.net',
  '/api/staff/crm/export', '/api/staff/crm/export?sheet=People', '/api/staff/contact', '/api/staff/support', '/api/staff/employer-inbox', '/api/staff/whatsapp', '/api/staff/mail-drafts', '/api/staff/tasks', `/api/staff/calendar?from=${today}&to=${to}`,
  '/api/staff/workflow', '/api/staff/workflow?customer=c0', '/api/staff/workflow/customers', '/api/staff/workflow/layout', '/api/staff/automations', '/api/staff/knowledge', '/api/staff/knowledge/export',
  '/api/staff/jobs-found', '/api/staff/jobs-found?job=1&customer=c0', '/api/staff/jobs-found/list', '/api/staff/jobs-found/marks?ids=1&customer=c0', '/api/staff/jobs-found/contacts', '/api/staff/scrapes/1', '/api/staff/job-fits?customer=c0', '/api/staff/scrapes', '/api/staff/access', '/api/staff/agents', '/api/staff/work', '/api/staff/work?person=shared', '/api/staff/work/team', '/api/staff/work/settings', '/api/staff/work/board', '/api/staff/work/board?person=all&done=30', '/api/staff/notices', '/api/staff/notices/news', '/api/staff/launch', '/api/staff/company',
  '/api/staff/engine', '/api/staff/engine?customer=c0', '/api/staff/engine/runs', '/api/staff/engine/runs?customer=c0&state=done', '/api/staff/engine/runs/r-limits-0000', '/api/staff/engine/defaults', '/api/staff/candidates/c0/engine', '/api/staff/candidates/c0/facts'];
const heavy = [];
for (const path of READS) {
  try { await call(path); } catch (error) { heavy.push(error.message); continue; }
  if (calls > ROUTE_BUDGET) heavy.push(`${path}: ${calls} database calls, the budget is ${ROUTE_BUDGET}`);
}
assert.deepEqual(heavy, [], 'staff pages over the Free plan budget');

// Opening Operations as an owner: what the browser asks when My work opens, when the Overview opens first (its address was kept), and when
// Control does. Counted in a real browser, 25 December 2026: 20, 25 and 23 calls. A question that is added here, or that asks its lists one by
// one again, is seen.
{
  const ALWAYS = ['/api/session', '/api/staff/changes', '/api/staff/apply-queue/count', '/api/staff/contact?status=all&form=all&spam=hide', '/api/staff/tasks', '/api/staff/funnel', '/api/staff/progress'];
  const OPENING = { 'My work': ['/api/staff/work'], Overview: ['/api/staff/overview', '/api/staff/alerts', '/api/staff/application-service'], Control: ['/api/staff/engine', '/api/staff/application-service'] };
  put('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)', 'c9', iso(1)); // the owner also reads what goes with an account
  for (const [name, own] of Object.entries(OPENING)) {
    const each = [];
    for (const path of [...ALWAYS, ...own]) { await call(path); each.push(path + ' ' + calls); }
    const total = each.reduce((sum, line) => sum + Number(line.split(' ').at(-1)), 0);
    assert.ok(total <= 25, 'Opening Operations at ' + name + ' used ' + total + ' database calls, the budget is 25: ' + each.join(', '));
    // The team and who is away are read with the tasks, not after them: one call for the role, one for the rest.
    assert.ok(each.includes('/api/staff/tasks 2'), 'the tasks and the team are read together: ' + each.join(', '));
    measured.push('Opening Operations at ' + name + ' ' + total);
  }
  sql.exec("DELETE FROM service_deletion_requests WHERE candidate_id = 'c9'");
}

// The Apply queue still says why each customer is blocked, and only for that customer.
const queue = await call('/api/staff/apply-queue');
assert.equal(queue.items.length, CUSTOMERS * 2);
const blockedFor = (id) => [...new Set(queue.items.filter((item) => item.candidateId === id).map((item) => item.blocked))];
assert.deepEqual(blockedFor('c0'), [null]);
assert.deepEqual(blockedFor('c1'), ['Application Support is stopped for this customer.']);
assert.deepEqual(blockedFor('c2'), ['The customer\'s permission to work has expired. Ask them to update it.']);
assert.deepEqual(blockedFor('c3'), ['This customer\'s service has ended.']);
assert.deepEqual(blockedFor('c4'), ['ApplyJet is paused for this customer.']);
assert.equal(queue.items.filter((item) => item.blocked).length, 8);

// ---------- Searches take a long text (a pasted company or job title), and names with marks on their letters ----------
const company = await call('/api/staff/crm/companies', { method: 'POST', data: { name: LONG_NAME, kind: 'employer' } }, 201);
const companyId = company.company?.id || company.id;
await call('/api/staff/crm/people', { method: 'POST', data: { email: 'orla.long@example.net', firstName: 'Órla', lastName: 'Ní Bhriain', jobTitle: LONG_NAME, segment: 'employer', companyId } }, 201);
const find = (path, text) => call(path + (path.includes('?') ? '&' : '?') + 'q=' + encodeURIComponent(text));
assert.deepEqual((await find('/api/staff/crm/companies', LONG_NAME)).companies.map((row) => row.name), [LONG_NAME]);
assert.deepEqual((await find('/api/staff/crm/people', LONG_NAME)).people.map((row) => row.email), ['orla.long@example.net']);
put("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, candidate_id, occurred_at) VALUES ('T-long', 'staff', 'owner', 'owner@example.com', ?, 'c0', 'c0', ?)", 'Note: ' + LONG_NAME, iso());
assert.deepEqual((await find('/api/staff/activity', LONG_NAME)).activity.map((row) => row.trackingId), ['T-long']);
for (const text of ['Órla', 'órla', 'orla', 'NÍ BHRIAIN', 'ni bhriain']) {
  assert.deepEqual((await find('/api/staff/crm/people', text)).people.map((row) => row.email), ['orla.long@example.net'], 'people search: ' + text);
}
// A name is found as it is written, small, in capitals and as a Mac writes it (a letter and its mark apart), in any language.
// The most common marks may also be left out: see SEARCH_FOLDS in common.mjs.
for (const [email, firstName, lastName, typed] of [
  ['omer.kaya@example.net', 'Ömer', 'Kaya', ['Ömer Kaya', 'ömer kaya', 'omer kaya', 'ÖMER KAYA', 'O\u0308mer K']],
  ['lukasz.d@example.net', 'Łukasz', 'Dąbrowski', ['Łukasz', 'lukasz dabrowski', 'dąbrowski', 'DĄBROWSKI']],
  ['joao.s@example.net', 'João', 'Simões', ['João', 'joao simoes', 'simões', 'SIMÕES']],
  ['ipek.s@example.net', 'İpek', 'ŞAHİN', ['İpek', 'ipek', 'şahin', 'Sahin']],
  ['stefan.m@example.net', 'Ștefan', 'Munteanu', ['Ștefan', 'ștefan m', 'stefan m']],
  ['ivan.p@example.net', 'Иван', 'Петров', ['Иван', 'иван', 'ПЕТРОВ', 'иван петров']]]) {
  await call('/api/staff/crm/people', { method: 'POST', data: { email, firstName, lastName, segment: 'employer' } }, 201);
  for (const text of typed) assert.deepEqual((await find('/api/staff/crm/people', text)).people.map((row) => row.email), [email], 'people search: ' + text);
}
// The searches of companies, the activity log, tasks, website messages and customers know the same letters.
await call('/api/staff/crm/companies', { method: 'POST', data: { name: 'Škoda Süd', city: 'Köln', kind: 'employer' } }, 201);
for (const text of ['Škoda', 'skoda sud', 'SÜD', 'köln', 'koln']) assert.deepEqual((await find('/api/staff/crm/companies', text)).companies.map((row) => row.name), ['Škoda Süd'], 'company search: ' + text);
put("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, candidate_id, occurred_at) VALUES ('T-mark', 'staff', 'owner', 'owner@example.com', 'Note: Małgorzata', 'c0', 'c0', ?)", iso());
for (const text of ['Małgorzata', 'malgorzata', 'MAŁGORZATA', 't-mark']) assert.deepEqual((await find('/api/staff/activity', text)).activity.map((row) => row.trackingId), ['T-mark'], 'activity search: ' + text);
await call('/api/staff/tasks', { method: 'POST', data: { title: 'Call Órla about Łódź', notes: 'Her manager is Ömer.' } }, 201);
for (const text of ['Órla', 'orla', 'ŁÓDŹ', 'łódź', 'lodz', 'omer']) assert.deepEqual((await find('/api/staff/tasks', text)).tasks.map((row) => row.title), ['Call Órla about Łódź'], 'task search: ' + text);
put("INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name) VALUES ('00000000-0000-4000-8000-0000000000aa', 'cagla@example.net', 'I live in São Paulo.', ?, 'Çağla Demir')", iso());
for (const text of ['Çağla', 'cagla demir', 'ÇAĞLA', 'sao paulo']) assert.deepEqual((await find('/api/staff/contact', text)).enquiries.map((row) => row.id), ['00000000-0000-4000-8000-0000000000aa'], 'message search: ' + text);
put("UPDATE candidate_profiles SET name = 'Żaneta Woźniak' WHERE candidate_id = 'c2'");
for (const text of ['Żaneta', 'zaneta wozniak', 'woźniak', 'WOŹNIAK']) assert.deepEqual((await find('/api/staff/candidates', text)).candidates.map((row) => row.id), ['c2'], 'customer search: ' + text);
// A page that filters its own list has the same rule, from one place (plainText in portal-shared.js).
for (const [name, typed] of [['Ömer Kaya', 'omer'], ['Łódź', 'LODZ'], ['Иван', 'иван'], ['Groß', 'gross'], ['Søren', 'soren'], ['Işık', 'ISIK'], ['Zoë', 'Zoe\u0308'], [null, '']]) assert.ok(plainText(name).includes(plainText(typed)), name + ' is found by ' + typed);
const pages = new URL('../dist/', import.meta.url);
for (const file of (await readdir(pages)).filter((file) => /^(staff.*|customer-jobs)\.js$/.test(file))) {
  assert.ok(!/toLowerCase\(\)\.includes\(/.test(await readFile(new URL(file, pages), 'utf8')), file + ' compares a typed text without plainText');
}
// The counts above the messages follow the search. Nothing found is 0, and what waits is counted without it.
const [some, none] = [await find('/api/staff/contact', 'cagla'), await find('/api/staff/contact', 'nobody has this name')];
assert.deepEqual([some.total, some.spam, none.total, none.spam, none.enquiries], [1, 0, 0, 0, []]);
assert.ok(none.waiting >= 1 && none.waiting === some.waiting, 'messages that wait: ' + none.waiting);
// A % or _ is searched as itself.
assert.deepEqual((await find('/api/staff/crm/companies', '%')).companies, []);
assert.deepEqual((await find('/api/staff/activity', '100%')).activity, []);

// ---------- The 5-minute job ----------
const later = (minutes) => new Date(Date.now() + minutes * 60000);
async function tick() {
  calls = 0;
  const waits = [];
  await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: later(0).getTime() }, env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  assert.ok(calls <= CALLS_ALLOWED, 'the 5-minute job used ' + calls + ' database calls');
}
// A rule for every event there is: the job reads them in one call, so its own steps still have room (22 Dec 2026: with three
// automations on, the job emails were never read).
const state = (key) => sql.prepare('SELECT value FROM automation_state WHERE key = ?').get(key)?.value ?? null;
const steps = { 'step.stuck': 'all-steps', 'deletion.due': 'sign-ups', 'mail.failed': 'mail', 'enquiry.created': 'enquiries', 'fitcheck.created': 'fit-checks', 'call.booked': 'intro-calls', 'signup.created': 'sign-ups', 'service.granted': 'paid-services', 'scrape.finished': 'job-search',
  'resume.created': 'cv-tailoring', 'match.approved': 'matches', 'application.sent': 'applications', 'reply.received': 'replies', 'support.created': 'support', 'knowledge.published': 'knowledge' };
for (const [index, [event, step]] of Object.entries(steps).entries()) {
  put(`INSERT INTO automation_rules (id, name, step, event, action, config, enabled, test, version, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'task', '{"title":"Look at {id}","dueDays":1,"assignee":"owner@example.com"}', 1, 1, 1, 'owner@example.com', ?, 'owner@example.com', ?)`, 'r' + String(index).padStart(20, '0'), 'Rule ' + event, step, event, iso(), iso());
}
await tick(); // the first tick only starts each event's cursor
sql.exec("DELETE FROM automation_state WHERE key = 'applydesk_mail_at'");
await tick();
assert.ok(state('applydesk_mail_at'), 'the job-email step has room with every automation on');
// The steps as the job itself names them: a step that has no words in AUTOMATION_STEPS never becomes an alert when it waits (two had none until 30 Dec 2026).
const source = await readFile(new URL('./automations.mjs', import.meta.url), 'utf8');
const NAMES = [...source.matchAll(/await step\('([a-z-]+)'/g), ...source.match(/for \(const \[name, label, work\] of [\s\S]*?\) \{/)[0].matchAll(/\['([a-z]+)', '/g)].map(([, name]) => name);
assert.ok(NAMES.length >= 16, NAMES.join());
const words = new Function(source.match(/^const AUTOMATION_STEPS = \{[\s\S]*?\};$/m)[0] + ' return AUTOMATION_STEPS;')();
assert.deepEqual(Object.keys(words).sort(), [...NAMES].sort());
const waiting = () => JSON.parse(state('tick_waiting'));
assert.ok(!('mail' in waiting()));
// Every step waiting at once still fits the 400 characters that table takes.
const minute = (time) => Math.floor(Date.parse(time) / 60000);
assert.ok(JSON.stringify(Object.fromEntries(NAMES.map((name) => [name, minute(iso())]))).length <= 400);

// An event is still picked up once, and its cursor moves on.
put("INSERT INTO candidates (id, email, created_at) VALUES ('new-1', 'new.one@example.net', ?)", new Date(Date.now() + 1000).toISOString());
const signups = () => sql.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE event_id = 'signup.created:new-1'").get().n;
await tick();
await tick();
assert.equal(signups(), 1, 'one run for one sign-up');

// The job runs 288 times a day, so no query of an ordinary run may go through a table that grows with the work: D1 gives 5 million rows a
// day, and until 24 Dec 2026 one run read about 330,000 at 20,000 roles. The database's own plan says SCAN for that. What is due once an
// hour (follow-ups, the lights of the steps) may.
const GROWING = ['matches', 'applications', 'applydesk_queue', 'applydesk_runs', 'engine_runs', 'engine_orders', 'staff_activity', 'staff_tasks', 'application_cv_versions', 'application_updates', 'application_status_events',
  'automation_state', 'automation_runs', 'support_messages', 'agent_records', 'service_mail', 'job_finds', 'job_fits'];
const scans = (statements) => [...new Set(statements.flatMap(({ query, args }) => {
  const names = new Map([...query.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)].flatMap(([, table, alias]) => [[table, table], [alias, table]]));
  return sql.prepare('EXPLAIN QUERY PLAN ' + query).all(...args).map((row) => row.detail.match(/^SCAN (\w+)/)?.[1]).filter((name) => GROWING.includes(names.get(name)))
    .map((name) => names.get(name) + ' in: ' + query.replace(/\s+/g, ' ').slice(0, 90));
}))];
asked = [];
await tick();
const ordinary = asked;
asked = null;
assert.ok(ordinary.length > 25, 'the queries of the run were seen: ' + ordinary.length);
assert.equal(scans([new Statement('SELECT q.state FROM applydesk_queue q')]).length, 1, 'a read from end to end is found');
assert.deepEqual(scans(ordinary), [], 'whole tables read by an ordinary run');

// A step that gets no room for 3 hours opens one alert that names it, and closes when it runs again.
const alerts = async () => (await call('/api/staff/alerts', { method: 'POST' })).alerts.filter((alert) => !alert.resolvedAt).map((alert) => alert.key);
const STARVED = 'starved:automation-steps';
const starvedFor = (steps) => sql.prepare("UPDATE automation_state SET value = ? WHERE key = 'tick_waiting'").run(JSON.stringify(steps));
assert.ok(!(await alerts()).includes(STARVED));
starvedFor({ mail: minute(iso(0.1)), retired: minute(iso(30)) });
assert.ok(!(await alerts()).includes(STARVED), 'a wait of 2.4 hours is not an alert, nor is a step that no longer exists');
starvedFor({ mail: minute(iso(0.2)) });
assert.ok((await alerts()).includes(STARVED));
assert.match(sql.prepare('SELECT detail FROM ops_alerts WHERE key = ?').get(STARVED).detail, /^Job emails and follow-ups \(waiting since \d{4}-\d\d-\d\d \d\d:\d\d UTC\)/);
// A tick with no room for the step keeps the time its wait began; a tick that runs it ends the wait and the alert.
sql.exec("UPDATE automation_rules SET enabled = 0");
await tick();
assert.ok(!('mail' in waiting()), 'the step ran');
assert.ok(!(await alerts()).includes(STARVED), 'closed once the step ran');
// ---------- The scheduled runs: 03:15, the weekly and monthly reports and 07:00 (QA 23 Dec 2026, A1, H1, H2, H12) ----------
// Every run is one request to the database limit, with its emails on top. A run keeps to RUN_BUDGET, so it has room for a busier day.
const RUN_BUDGET = 45;
const QUIET_BACKUP = 35;
const RealDate = Date;
const at = (time) => {
  const fixed = RealDate.parse(time);
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  };
  return fixed;
};
function store() {
  const objects = new Map();
  let version = 0;
  const bucket = { objects, failPut: false, failGet: null,
    async put(key, value, options = {}) {
      if (bucket.failPut) throw new Error('R2 put failed');
      objects.set(key, { bytes: new Uint8Array(value), etag: 'e' + (++version), httpMetadata: options.httpMetadata || {} });
    },
    async get(key) {
      if (bucket.failGet === key) throw new Error('R2 get failed');
      const object = objects.get(key);
      return object ? { httpMetadata: object.httpMetadata, arrayBuffer: async () => object.bytes.slice().buffer } : null;
    },
    async delete(key) { objects.delete(key); },
    async list({ prefix = '' } = {}) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      return { objects: keys.map((key) => ({ key, etag: objects.get(key).etag, size: objects.get(key).bytes.length })), truncated: false };
    } };
  return bucket;
}
const BUCKET = store();
const BACKUPS = store();
for (let n = 0; n < 60; n++) await BUCKET.put('cv/c' + n + '/one.pdf', new Uint8Array([1, 2, n]));
const nightly = { ...env, BUCKET, BACKUPS, GRADHARBOUR_SERVICE_RUN_KEY: 'r'.repeat(40), GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40) };
async function runs(cron, time, useEnv = nightly) {
  calls = 0;
  mails = 0;
  const waits = [];
  const errors = [];
  const [log, error] = [console.log, console.error];
  console.log = () => {};
  console.error = (...line) => errors.push(line.join(' '));
  try {
    await worker.scheduled({ cron, scheduledTime: at(time) }, useEnv, { waitUntil: (promise) => waits.push(promise) });
    await Promise.all(waits);
  } finally { [console.log, console.error] = [log, error]; }
  return { calls, mails, errors };
}
const inBudget = (label, run, budget = RUN_BUDGET) => { measured.push(label + ': ' + run.calls + (run.mails ? ' and ' + run.mails + ' emails' : '')); assert.ok(run.calls + run.mails <= budget,
  label + ' used ' + run.calls + ' database calls and sent ' + run.mails + ' emails; the budget is ' + budget + '. ' + run.errors.join(' | ')); };
const lastRun = (job) => sql.prepare('SELECT status, detail FROM ops_runs WHERE job = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(job);
const openAlert = (key) => sql.prepare('SELECT title, detail FROM ops_alerts WHERE key = ? AND resolved_at IS NULL').get(key);
const count = (query, ...args) => sql.prepare(query).get(...args).n;

// 2027-01-05 is a Tuesday. The first night copies every file; there are also old screenshots, unused job-site logins and deletion
// requests to work through, and one table over a page long.
const old = '2025-06-01T00:00:00.000Z';
sql.exec('BEGIN');
for (let n = 0; n < 1300; n++) put("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, candidate_id, occurred_at) VALUES (?, 'staff', 'owner', 'owner@example.com', 'Note', 'c0', 'c0', '2026-12-30T00:00:00.000Z')", 'T-page-' + n);
for (let n = 0; n < 30; n++) {
  put("INSERT INTO applydesk_cloud_sessions (id, match_id, candidate_id, context_id, state, started_by, proof_key, created_at, updated_at, last_activity_at, closed_at) VALUES (?, ?, ?, ?, 'done', 'owner@example.com', ?, ?, ?, ?, ?)", 'cs' + n, `c${n}-m2`, 'c' + n, 'ctx' + n, 'proof/' + n, old, old, old, old);
  await BUCKET.put('proof/' + n, new Uint8Array([9]));
}
for (let n = 40; n < 55; n++) {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', 'free' + n, `free${n}@example.net`, old);
  put("INSERT INTO applydesk_portal_accounts (id, candidate_id, host, login_email, secret_enc, created_by, created_at, updated_by, updated_at) VALUES (?, ?, 'jobs.example.com', 'x@example.net', 'enc', 'owner@example.com', ?, 'owner@example.com', ?)", 'pa' + n, 'free' + n, old, old);
}
for (let n = 30; n < 45; n++) put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, '2026-12-13T00:00:00.000Z')", 'c' + n);
sql.exec('COMMIT');
const first = await runs('15 * * * *', '2027-01-05T03:15:00Z');
inBudget('The first 03:15 run', first);
for (const job of ['backup', 'retention', 'deletion-reminders', 'self-check']) assert.equal(lastRun(job)?.status, 'ok', job + ' on the first night: ' + first.errors.join(' | '));
const backed = JSON.parse(lastRun('backup').detail);
assert.equal(backed.files.copied, 60, 'every file copied, after the clean-up removed the old screenshots');
assert.equal(count('SELECT COUNT(*) AS n FROM ops_backup_files WHERE gone_at IS NULL'), 60);
assert.ok(backed.database.rows > 1300, 'a table over a page long is read to its end');
assert.deepEqual([JSON.parse(lastRun('retention').detail).proofs, JSON.parse(lastRun('retention').detail).logins, JSON.parse(lastRun('deletion-reminders').detail).tasks], [30, 15, 15]);
assert.equal(count("SELECT COUNT(*) AS n FROM applydesk_cloud_sessions WHERE proof_key IS NOT NULL"), 0);
assert.equal(count("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Portal password deleted (no paid service)'"), 15);
assert.equal(count("SELECT COUNT(*) AS n FROM staff_tasks WHERE title LIKE 'Deletion request waiting%'"), 15);
// A quiet night: nothing new to copy.
const quiet = await runs('15 * * * *', '2027-01-06T03:15:00Z');
inBudget('A quiet 03:15 run', quiet, QUIET_BACKUP);
assert.equal(lastRun('backup').status, 'ok');
// Files that changed, went and came back are all written down in the same few calls.
for (let n = 0; n < 40; n++) BUCKET.objects.delete('cv/c' + n + '/one.pdf');
for (let n = 40; n < 50; n++) await BUCKET.put('cv/c' + n + '/one.pdf', new Uint8Array([7, n]));
inBudget('A 03:15 run after many files changed', await runs('15 * * * *', '2027-01-07T03:15:00Z'), QUIET_BACKUP);
assert.deepEqual((({ copied, gone }) => ({ copied, gone }))(JSON.parse(lastRun('backup').detail).files), { copied: 10, gone: 40 });
for (let n = 0; n < 10; n++) await BUCKET.put('cv/c' + n + '/one.pdf', new Uint8Array([8, n]));
await runs('15 * * * *', '2027-01-08T03:15:00Z');
assert.equal(count('SELECT COUNT(*) AS n FROM ops_backup_files WHERE gone_at IS NOT NULL'), 30);
inBudget('A 03:15 run that removes old copies', await runs('15 * * * *', '2027-02-10T03:15:00Z'), QUIET_BACKUP);
assert.equal(count('SELECT COUNT(*) AS n FROM ops_backup_files WHERE gone_at IS NOT NULL'), 0, 'the 30-day copies are removed');
assert.equal([...BACKUPS.objects.keys()].filter((key) => key.startsWith('files/')).length, 30);

// A backup that fails never stops the other jobs, and its own failure is written down and alerted in the same hour.
BACKUPS.failPut = true;
await BUCKET.put('cv/c55/two.pdf', new Uint8Array([5]));
put("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c46', '2027-01-15T00:00:00.000Z')");
const failing = await runs('15 * * * *', '2027-02-11T03:15:00Z');
inBudget('A 03:15 run with a failing backup', failing);
assert.deepEqual(['backup', 'retention', 'deletion-reminders', 'self-check'].map((job) => lastRun(job).status), ['failed', 'ok', 'ok', 'ok']);
assert.equal(openAlert('job:backup')?.title, 'Daily backup failed');
assert.equal(count("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'deletion-task:c46'"), 1);
BACKUPS.failPut = false;
// One file that cannot be read does not lose the note of the files that were copied, nor stop the ones after it.
BUCKET.failGet = 'cv/c56/two.pdf';
for (const n of [56, 57]) await BUCKET.put(`cv/c${n}/two.pdf`, new Uint8Array([n]));
await runs('15 * * * *', '2027-02-12T03:15:00Z');
assert.equal(lastRun('backup').status, 'failed');
assert.deepEqual(sql.prepare("SELECT key FROM ops_backup_files WHERE key LIKE '%two.pdf' ORDER BY key").all().map((row) => row.key), ['cv/c55/two.pdf', 'cv/c57/two.pdf']);
BUCKET.failGet = null;
// A database that would need more calls than the run has: the backup stops with a name that says so, and the other jobs still run.
sql.exec('CREATE TABLE qa_big (n INTEGER)');
sql.exec('WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM t WHERE n < 260000) INSERT INTO qa_big SELECT n FROM t');
const big = await runs('15 * * * *', '2027-02-13T03:15:00Z');
inBudget('A 03:15 run with too much to back up', big);
assert.deepEqual([lastRun('backup').status, JSON.parse(lastRun('backup').detail).error, lastRun('self-check').status], ['failed', 'BackupTooLarge', 'ok']);
assert.match(openAlert('job:backup').detail, /BackupTooLarge/);
assert.ok(BACKUPS.objects.has('files/cv/c56/two.pdf'), 'the files are copied even when the database export stops');
sql.exec('DROP TABLE qa_big');
sql.exec("DELETE FROM service_deletion_requests");

// The Monday run (2027-03-01) reads the weeks of 20 customers together and sends a few emails itself. The hourly run makes the next 20
// reports until every customer has theirs, and the 5-minute job sends the rest.
const RUN = 20;
const queued = (kind, day) => count("SELECT COUNT(*) AS n FROM service_mail WHERE kind = ? AND id LIKE '%-' || ?", kind, day);
const wentOut = () => count("SELECT COUNT(*) AS n FROM service_mail WHERE kind = 'weekly' AND sent_at IS NOT NULL");
const runsOf = (job, since) => sql.prepare('SELECT status FROM ops_runs WHERE job = ? AND started_at >= ? ORDER BY started_at, rowid').all(job, since).map((row) => row.status);
sql.exec("UPDATE customer_services SET expires_on = '2027-12-31'");
sql.exec("UPDATE service_mail SET sent_at = next_at WHERE sent_at IS NULL");
const active = count("SELECT COUNT(*) AS n FROM application_permissions WHERE mode = 'active'");
assert.equal(active, CUSTOMERS - 1);
const monday = await runs('0 8 * * *', '2027-03-01T08:00:00Z');
inBudget('The Monday 08:00 run', monday);
assert.deepEqual([lastRun('weekly').status, JSON.parse(lastRun('weekly').detail).error, queued('weekly', '2027-03-01')], ['failed', 'WeeklyNotFinished', RUN], monday.errors.join(' | '));
assert.ok(wentOut() > 0 && wentOut() === monday.mails);
inBudget('The 08:15 run that carries on with the weekly reports', await runs('15 * * * *', '2027-03-01T08:15:00Z'));
assert.equal(openAlert('job:weekly'), undefined, 'a run that carries on is no fault');
await runs('15 * * * *', '2027-03-01T09:15:00Z');
assert.deepEqual([runsOf('weekly', '2027-03-01'), queued('weekly', '2027-03-01')], [['failed', 'failed', 'ok'], active], 'every active customer has a report');
const before = wentOut();
inBudget('A 5-minute run with weekly reports waiting', await runs('*/5 * * * *', '2027-03-01T09:20:00Z'), CALLS_ALLOWED);
assert.ok(wentOut() > before, 'the 5-minute job goes on sending');
// This Monday is the 1st as well: the monthly reports begin once every weekly one is made, and go on in the same way.
assert.equal(queued('monthly', '2027-02'), 0);
for (const hour of [10, 11, 12]) inBudget('The ' + hour + ':15 run with monthly reports', await runs('15 * * * *', '2027-03-01T' + hour + ':15:00Z'));
assert.deepEqual([runsOf('monthly', '2027-03-01'), queued('monthly', '2027-02')], [['failed', 'failed', 'ok'], active]);
await runs('15 * * * *', '2027-03-01T13:15:00Z');
assert.deepEqual([runsOf('weekly', '2027-03-01').length, runsOf('monthly', '2027-03-01').length], [3, 3], 'nothing to carry on');

// Twice as many customers: a run costs the same number of calls, and the day is finished an hour at a time.
sql.exec('BEGIN');
for (let n = 0; n < CUSTOMERS; n++) {
  put('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', 'd' + n, `second${n}@example.net`, old);
  put("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, ?, '{}', ?)", 'd' + n, 'cv-d' + n, old);
}
sql.exec('COMMIT');
inBudget('A Monday run with 119 customers', await runs('0 8 * * *', '2027-03-08T08:00:00Z'));
assert.equal(queued('weekly', '2027-03-08'), RUN);
for (const hour of ['08', '09', '10', '11', '12']) await runs('15 * * * *', '2027-03-08T' + hour + ':15:00Z');
assert.deepEqual([runsOf('weekly', '2027-03-08'), queued('weekly', '2027-03-08')], [['failed', 'failed', 'failed', 'failed', 'failed', 'ok'], CUSTOMERS * 2 - 1]);
// A Monday run that never happened is picked up by the hourly one.
inBudget('The hourly run after a Monday run that never ran', await runs('15 * * * *', '2027-03-15T08:15:00Z'));
assert.equal(queued('weekly', '2027-03-15'), RUN);
await runs('15 * * * *', '2027-03-22T07:15:00Z');
assert.equal(queued('weekly', '2027-03-22'), 0, 'not before 08:00 UTC');
// In summer the Irish Monday starts at 23:00 UTC on Sunday: nobody gets a weekly report at midnight.
await runs('15 * * * *', '2027-06-06T23:15:00Z');
assert.equal(queued('weekly', '2027-06-07'), 0, 'not on Sunday night');

// 07:00: many service emails due at once. The run sends some, the 5-minute job the rest; a refusing sender costs no more.
sql.exec("UPDATE service_mail SET sent_at = next_at WHERE sent_at IS NULL");
const dueEmails = (time, attempts = 0) => { for (let n = 0; n < 40; n++) put("INSERT INTO service_mail (id, candidate_id, kind, next_at, attempts, payload_json) VALUES (?, ?, 'access', ?, ?, ?)",
  'access-' + time + n, 'd' + n, time, attempts, JSON.stringify({ event: 'given', service: 'application-support', purchasedOn: '2027-03-01', expiresOn: '2027-04-01' })); };
dueEmails('2027-03-30T06:00:00.000Z');
const seven = await runs('0 7 * * *', '2027-03-30T07:00:00Z');
inBudget('The 07:00 run', seven);
assert.equal(lastRun('service-emails').status, 'ok');
assert.ok(seven.mails >= 10, 'it sent ' + seven.mails);
sql.exec("UPDATE service_mail SET sent_at = next_at WHERE sent_at IS NULL");
dueEmails('2027-03-31T06:00:00.000Z', 4);
const answer = globalThis.fetch;
globalThis.fetch = async () => { mails += 1; return new Response('{"message":"no"}', { status: 422 }); };
const tasks = () => count("SELECT COUNT(*) AS n FROM staff_tasks WHERE title LIKE '%email%' AND status <> 'done'");
const tasksBefore = tasks();
const refused = await runs('0 7 * * *', '2027-03-31T07:00:00Z', { ...nightly, GRADHARBOUR_BRIDGE_KEY: undefined });
inBudget('The 07:00 run with a sender that refuses', refused);
assert.equal(tasks(), tasksBefore + 1, 'one task for the owner, not one for each email');
globalThis.fetch = answer;
globalThis.Date = RealDate;

// ---------- The agent link: one full batch of ApplyJet, and the 50 records an older copy of it sends (D2) ----------
const SYNC_LIMIT = Number((await readFile(new URL('../applyjet/tools/gradharbour.py', import.meta.url), 'utf8')).match(/^FEW, EVALS = (\d+), /m)[1]);
const { key: agentKey } = await call('/api/staff/agents', { method: 'POST', data: { name: 'desk-limits' } }, 201);
async function agent(path, data, headers = {}) {
  calls = 0;
  const response = await worker.fetch(new Request(origin + path, { method: data ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + agentKey, ...(data ? { 'content-type': 'application/json' } : {}), ...headers },
    body: data ? JSON.stringify(data) : undefined }), env);
  const body = await response.json();
  assert.equal(response.status, 200, path + ' after ' + calls + ' database calls: ' + JSON.stringify(body).slice(0, 300));
  return body;
}
const sync = async (label, records) => {
  const { results } = await agent('/api/agent/sync', { schema: 'gradharbour.applydesk.push.v2', records });
  inBudget(label, { calls, mails: 0, errors: [] });
  assert.deepEqual(results.map((row) => row.key), records.map((row) => row.key), 'one result for each record, in order');
  return results;
};
const who = (n) => ({ candidateId: 'c' + n, email: `customer${n}@example.net` });
for (const n of [0, 5, 6, 7, 8, 9, 10, 11]) for (const stage of ['find', 'apply', 'track']) await agent('/api/agent/leases', { ...who(n), stage });
let keys = 0;
const record = (n, kind, url, more = {}) => ({ key: (++keys).toString(16).padStart(32, '0'), kind, ...who(n), url, ...more });
const newRole = (n, i) => record(n, 'match', `https://boards.example.com/${n}/${i}`, { company: 'Fresh ' + n + ' ' + i, role: 'Role ' + i, location: 'Dublin', source: 'Greenhouse', route: 'https://apply.example.com/' + i,
  fit: { score: 80, verdict: 'Good fit', flags: ['SQL'] }, notes: 'Found today', matchId: 'c' + n + '-m0', cvId: 'cv-c' + n });
const states = (results) => [...new Set(results.map((row) => row.state))];
const fresh = Array.from({ length: SYNC_LIMIT }, (_, i) => newRole(0, i));
assert.deepEqual(states(await sync('A full batch of new roles', fresh)), ['created']);
assert.equal(count("SELECT COUNT(*) AS n FROM matches m JOIN applydesk_queue q ON q.match_id = m.id JOIN agent_records r ON r.result_id = m.id WHERE m.url LIKE 'https://boards.example.com/0/%' AND m.fit_json LIKE '%Good fit%' AND m.source = 'Greenhouse' AND q.state = 'ready-to-decide'"), SYNC_LIMIT);
assert.deepEqual(states(await sync('The same batch sent again', fresh)), ['duplicate']);
assert.deepEqual(states(await sync('A full batch for different customers', [5, 6, 7, 8, 9, 10, 11].slice(0, SYNC_LIMIT).map((n) => newRole(n, 1)))), ['created']);
const lastWeek = day(-3);
const applied = await sync('A full batch of applications', Array.from({ length: SYNC_LIMIT }, (_, i) => record(0, 'application', `https://boards.example.com/0/${i}`, { appliedBy: 'customer', submittedOn: lastWeek, matchId: 'c0-m0' })));
assert.deepEqual(states(applied), ['created']);
assert.equal(count("SELECT COUNT(*) AS n FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE m.url LIKE 'https://boards.example.com/0/%' AND q.state = 'applied'"), SYNC_LIMIT);
assert.deepEqual(states(await sync('A full batch of outcomes', Array.from({ length: SYNC_LIMIT }, (_, i) => record(0, 'status', `https://boards.example.com/0/${i}`, { status: 'interview', notes: 'Called' })))), ['updated']);
// 50 at once: what has no room is refused as "send it again", never lost and never an error for the whole call.
let left = Array.from({ length: 50 }, (_, i) => newRole(5, 100 + i));
let rounds = 0;
while (left.length) {
  rounds += 1;
  assert.ok(rounds < 20, 'each call saves some records');
  const results = await sync('50 records at once', left);
  assert.ok(results.every((row) => row.state === 'created' || (row.state === 'rejected' && row.status === 503)), JSON.stringify(results.find((row) => row.state === 'rejected' && row.status !== 503)));
  left = left.filter((_, i) => results[i].state !== 'created');
}
assert.equal(count("SELECT COUNT(*) AS n FROM matches WHERE url LIKE 'https://boards.example.com/5/1__'"), 50);

// ---------- The tool's own calls and Control (docs/AGENT-LINK.md): their budgets are part of the contract, with every customer in one call ----------
const within = (label, most) => { measured.push(label + ' ' + calls); assert.ok(calls <= most, label + ' used ' + calls + ' database calls, the budget is ' + most); };
{
  const everybody = Array.from({ length: CUSTOMERS }, (_, n) => 'c' + n);
  // Everybody ready, not started yet, and with a role that came before the start.
  for (const id of everybody) put("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES (?, ?, 'Waiting Ltd', 'Role before the start', 'Dublin', ?, '', 'pending', ?)", id + '-early', id, 'https://early.example.com/' + id, iso(1));
  sql.exec(`UPDATE application_permissions SET mode = 'active', profile_json = '{"roles":"Analyst","locations":"Dublin","phone":"1","city":"Dublin","visaType":"citizen","noticePeriod":"None","expectedPay":"1","educationLevel":"master","educationSubject":"Data","educationSchool":"UCD","educationYear":"2024"}'`);
  put("INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at) VALUES ('s3', 'c3', 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)", day(-10), day(30), iso(10), iso(10));
  sql.exec("DELETE FROM applydesk_autopilot; DELETE FROM engine_runs");
  const bulk = async (label, change, version, more = {}) => {
    const answer = await call('/api/staff/engine/bulk', { method: 'POST', data: { customers: everybody.map((id) => ({ id, version })), change, ...more } });
    within(label, 8);
    assert.equal(answer.changed, CUSTOMERS, label + ': ' + JSON.stringify(answer.refused.slice(0, 3)));
  };
  await bulk('A look before a start of ' + CUSTOMERS, { running: true }, '0.0', { preview: true });
  await bulk('A start of ' + CUSTOMERS, { running: true }, '0.0');
  assert.equal(count("SELECT COUNT(*) AS n FROM applydesk_queue WHERE match_id LIKE '%-early' AND state = 'ready-to-decide'"), CUSTOMERS, 'each role that waited is in the queue');
  await bulk('A change of settings for ' + CUSTOMERS, { settings: { 'schedule.min_fit': 80 } }, '1.0');
  await bulk('A goal for ' + CUSTOMERS, { goal: 20 }, '1.1');
  await call('/api/staff/engine');
  within('Control with ' + CUSTOMERS + ' customers', 7);
  asked = [];
  const orders = await call('/api/staff/engine/orders', { method: 'POST', data: { customers: everybody, kind: 'run' } }, 201);
  assert.ok(asked.length < 15, 'orders for ' + CUSTOMERS + ' are ' + asked.length + ' statements: written as sets, for the 10 ms a request has');
  asked = null;
  assert.equal(count("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Asked the engine: Full run'"), CUSTOMERS, 'each with a line of its own');
  within('Orders for ' + CUSTOMERS, 5);
  assert.equal(orders.asked.length, CUSTOMERS);
  const runs = Array.from({ length: 8 }, (_, n) => ({ runId: 'r-limits-' + n, ...who(n), startedAt: iso(0.01), step: 'find', done: 1, total: 9 }));
  asked = [];
  const beat = await agent('/api/agent/beat', { schema: 'gradharbour.applyjet.beat.v1', app: 'limits', since: 1, runs });
  within('A beat with 8 runs', 6);
  const beats = asked;
  asked = null;
  // It comes 1,440 times a day, so the same rule. Reading the newest number of the log and the runs at work (an index of their own) is one
  // row or a few. A customer's services are read by the customer: by their end date it would be everybody's services for each customer.
  assert.ok(beats.length > 10, 'the queries of the beat were seen: ' + beats.length);
  const small = (query, step) => query === 'SELECT MAX(id) AS id FROM staff_activity' || /INDEX engine_runs_working/.test(step);
  assert.deepEqual(beats.flatMap(({ query, args }) => sql.prepare('EXPLAIN QUERY PLAN ' + query).all(...args).map((row) => row.detail)
    .filter((step) => (new RegExp('^SCAN (' + GROWING.join('|') + ')').test(step) || /customer_services_expiry/.test(step)) && !small(query, step))), [], 'too many rows read by a beat');
  assert.deepEqual([beat.stop, beat.orders.length], [[], 5]);
  // The tool reads the file of each customer again whenever something about them changed: only that customer's rows.
  asked = [];
  await agent('/api/agent/people/c5', null, { 'X-Candidate-Email': who(5).email });
  const reads = asked;
  asked = null;
  assert.ok(reads.length > 5, 'the queries of the file were seen: ' + reads.length);
  assert.deepEqual(scans(reads).filter((text) => !text.includes('MAX(id)')), [], "whole tables read for one customer's file");
  await agent('/api/agent/evals', { ...who(5), evals: sql.prepare("SELECT id FROM matches WHERE url LIKE 'https://boards.example.com/5/1__' LIMIT 20").all().map(({ id }) => ({ matchId: id, score: 80, verdict: 'Apply' })) });
  within('20 evaluations', 4);
  await call('/api/staff/engine/runs/r-limits-1');
  within('One run', 4);
  // Control reads a customer again after each change of them, and its list of runs whenever a run begins or ends. Reports are kept for good, so
  // neither may go through what everybody has: only this customer's rows, or an index that has the runs in the order of the list.
  for (const [path, none] of [['?customer=c5', /^SCAN|cv_created/], ['/runs', /^SCAN \w+$|B-TREE FOR ORDER/], ['/runs?customer=c5', /^SCAN|_started|_older/], ['/runs?state=failed', /^SCAN|_started/], ['/runs?state=failed&customer=c5', /^SCAN|_started|_state/]]) {
    asked = [];
    await call('/api/staff/engine' + path);
    const queries = asked;
    asked = null;
    assert.deepEqual(queries.flatMap(({ query, args }) => {
      const names = new Map([...query.matchAll(/\b(?:FROM|JOIN)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)].flatMap(([, table, alias]) => [[table, table], [alias, table]]));
      return sql.prepare('EXPLAIN QUERY PLAN ' + query).all(...args).map((row) => row.detail)
        .filter((step) => none.test(step) && (/TEMP/.test(step) || GROWING.includes(names.get(step.split(' ')[1]))) && !/engine_runs_working|^SCAN staff_activity$/.test(step)).map((step) => step + ' in: ' + query.replace(/\s+/g, ' ').slice(0, 90));
    }), [], 'whole tables read by ' + path);
  }
}

// ---------- Results by source and system: the database counts ----------
// Every role of 90 days came to the Worker to be counted there: 22 ms of its own time at 20,000 roles, the plan allows 10.
{
  const roles = count('SELECT COUNT(*) AS n FROM matches');
  asked = [];
  const { bySource, bySystem } = await call('/api/staff/apply-queue/results');
  const answers = asked.reduce((sum, statement) => sum + sql.prepare(statement.query).all(...statement.args).length, 0);
  asked = null;
  const all = (rows) => rows.reduce((sum, row) => sum + row.found, 0);
  assert.ok(roles > 200 && all(bySource) > 200 && all(bySource) === all(bySystem), 'every role is counted once in each table: ' + [roles, all(bySource), all(bySystem)]);
  assert.ok(answers < 60, answers + ' rows came to the Worker for the results of ' + roles + ' roles');
}

// ---------- A morning with many roles that wait on a customer for 3 days ----------
// They come before the job emails in the 5-minute job. Until 26 Dec 2026 they took its room every time, for as long as there were any: 200 of
// them kept the job emails, the mailbox check and the clean-up of sessions from running for more than five hours.
{
  sql.exec("UPDATE applydesk_queue SET state = 'closed'");
  const many = sql.prepare(`SELECT q.match_id AS id FROM applydesk_queue q JOIN matches m ON m.id = q.match_id WHERE m.closed_at IS NULL AND m.decision <> 'declined' AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = q.match_id) LIMIT 60`).all();
  assert.equal(many.length, 60);
  const start = RealDate.now() + 40 * 60000, time = (minute) => new RealDate(start + minute * 60000).toISOString();
  for (const { id } of many) put("UPDATE applydesk_queue SET state = 'waiting-customer', reason = 'account', state_at = ?, reminded_at = ?, task_id = NULL WHERE match_id = ?", time(-80 * 60), time(-50 * 60), id);
  sql.exec("DELETE FROM automation_state WHERE key IN ('tick_waiting', 'applydesk_mail_at')");
  const left = () => count("SELECT COUNT(*) AS n FROM applydesk_queue WHERE state = 'waiting-customer'"), longest = {};
  let before = left();
  for (let minute = 0; minute < 60; minute += 5) {
    const run = await runs('*/5 * * * *', time(minute));
    assert.ok(run.calls <= CALLS_ALLOWED, 'the 5-minute job used ' + run.calls);
    for (const [name, since] of Object.entries(waiting())) longest[name] = Math.max(longest[name] || 0, RealDate.parse(time(minute)) / 60000 - since);
  }
  globalThis.Date = RealDate;
  assert.ok(before - left() >= 12, 'the roles are still worked on: ' + (before - left()));
  for (const name of ['mail', 'mailboxes', 'cloud']) assert.ok(!(longest[name] > 30), name + ' waited ' + longest[name] + ' minutes behind the roles');
}

// ---------- gatherReads: functions that read together themselves (readTogether, batch) join the same call ----------
const { gatherReads, readTogether, batch, stmt } = new Function((await readFile(new URL('./common.mjs', import.meta.url), 'utf8'))
  + (await readFile(new URL('./job-updates.mjs', import.meta.url), 'utf8')).match(/^function gatherReads[\s\S]*?^}$/m)[0] + '\nreturn { gatherReads, readTogether, batch, stmt };')();
calls = 0;
const shared = gatherReads(DB);
const { one, list } = readTogether(shared);
const readBoth = await Promise.all([one('SELECT COUNT(*) AS n FROM candidates'), list('SELECT id FROM candidates WHERE id IN (?, ?) ORDER BY id', 'c0', 'c1'),
  batch(shared, [stmt(shared, 'SELECT id FROM candidates WHERE id = ?', 'c2')]), stmt(shared, 'SELECT id FROM candidates WHERE id = ?', 'c3').first(),
  stmt(gatherReads(shared), 'SELECT id FROM candidates WHERE id = ?', 'c4').first()]);
assert.deepEqual([readBoth[0].n > 0, readBoth[1].map((row) => row.id), readBoth[2][0].results[0].id, readBoth[3].id, readBoth[4].id], [true, ['c0', 'c1'], 'c2', 'c3', 'c4']);
assert.equal(calls, 1, 'one database call for all of them');

console.log('Database calls: ' + measured.join('; ') + '.');
console.log('Free plan check passed: every staff read within ' + ROUTE_BUDGET + ' database calls for ' + CUSTOMERS + ' customers, long searches answered, and the 5-minute job had room for its steps.');
