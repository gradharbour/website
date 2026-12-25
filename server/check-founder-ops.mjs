import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Founder ops (audit 16 Dec 2026, section 8): item 90 the AI spend caps (WhatsApp AI answers and cloud runs per Irish day,
// owner-set, refused past the cap with a reason and an alert; cloud browser minutes keep APPLYDESK_BROWSER_MINUTES); item 89
// the founder digest once a day from the hourly ops cron (no new cron) and the Monday weekly report, to the owners only;
// item 94 Interview Guarantee refund checks (a staff task, never money, never an email to the customer). Synthetic data only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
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
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const SECRET = 's'.repeat(32);
const PHONE_ID = '1234567890';
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com, second.owner@example.com',
  GRADHARBOUR_RESEND_KEY: 're_' + 'k'.repeat(30), GRADHARBOUR_ACCOUNT_ORIGIN: origin, ANTHROPIC_API_KEY: 'a'.repeat(40),
  WHATSAPP_APP_SECRET: SECRET, WHATSAPP_VERIFY_TOKEN: 'v'.repeat(24), WHATSAPP_PHONE_NUMBER_ID: PHONE_ID, WHATSAPP_TOKEN: 't'.repeat(30) };
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
const rows = (query, ...args) => sql.prepare(query).all(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);
const stamp = new Date().toISOString();
const irishToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date());
sql.prepare("INSERT INTO booking_access (email, enabled, updated_at, role, granted_by) VALUES ('akshay@example.com', 1, ?, 'admin', 'owner@example.com')").run(stamp);

let ip = 10;
async function call(path, { method = 'GET', data, headers = {}, useEnv = env } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), useEnv);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  try { return JSON.parse(text); } catch { return text; }
}
let key;
async function agent(path, data, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify(data) }), env);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return JSON.parse(text);
}
// The 5-minute job is not run here: its heartbeat (automations.mjs) is stamped as if it had just run.
async function cron(at, useEnv = env, expression = '15 * * * *') {
  sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES ('tick_done', ?1, ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(new Date(at).toISOString());
  const waits = [];
  await worker.scheduled({ cron: expression, scheduledTime: at }, useEnv, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}

// Outside services are mocked: Resend (every email recorded), Anthropic (an answer naming a library entry) and Meta.
const sent = [];
const anthropic = [];
let resendStatus = 200;
let refuseSubject = null; // a pattern: Resend refuses only the emails whose subject matches it
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url === 'https://api.resend.com/emails') {
    sent.push({ headers: init.headers, body: JSON.parse(init.body) });
    const status = refuseSubject?.test(JSON.parse(init.body).subject) ? 500 : resendStatus;
    return new Response(status === 200 ? '{"id":"email-1"}' : '{"message":"refused"}', { status });
  }
  if (url.startsWith('https://api.anthropic.com/')) {
    anthropic.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ content: [{ text: '{"entry": "hours", "reply": "We answer on weekdays.", "handoff": false}' }],
      usage: { input_tokens: 300, output_tokens: 40 } }), { status: 200 });
  }
  if (url.startsWith('https://graph.facebook.com/')) return new Response(JSON.stringify({ messages: [{ id: 'wamid.out' }] }), { status: 200 });
  throw new Error('Unexpected fetch ' + url);
};
const quiet = [];
console.error = (...args) => quiet.push(args.join(' '));
console.warn = (...args) => quiet.push(args.join(' '));

// ---------- No new cron: the digest runs from the hourly ops cron ----------
const wrangler = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const crons = JSON.parse(wrangler.match(/"crons":\s*(\[[^\]]*\])/)[1]);
assert.deepEqual(crons, ['0 8 * * *', '0 7 * * *', '*/5 * * * *', '15 * * * *'], 'still the same 4 crons: the Workers Free account has 5 and uses all of them');

// ---------- Item 90: the caps are owner settings with safe defaults ----------
let settings = await call('/api/staff/crm/settings', { headers: owner });
assert.deepEqual(settings.settings.spend, { whatsappAi: 100, cloudRuns: 50, digest: true }, 'safe defaults before any save');
assert.equal(settings.spendToday.day, irishToday, 'counted per Irish day');
assert.deepEqual(settings.spendToday.browserMinutes, { used: 0, cap: 10, setting: 'APPLYDESK_BROWSER_MINUTES' }, 'browser minutes keep their own limit');
await call('/api/staff/crm/settings', { method: 'PUT', headers: admin, data: { key: 'spend', value: { whatsappAi: 5, cloudRuns: 5, digest: true } } }, 403);
for (const value of [{ whatsappAi: -1, cloudRuns: 5, digest: true }, { whatsappAi: 2001, cloudRuns: 5, digest: true }, { whatsappAi: 5, cloudRuns: 501, digest: true },
  { whatsappAi: 1.5, cloudRuns: 5, digest: true }, { whatsappAi: 5, cloudRuns: 5, digest: 'yes' }, { whatsappAi: 5, digest: true }]) {
  await call('/api/staff/crm/settings', { method: 'PUT', headers: owner, data: { key: 'spend', value } }, 422);
}
const saved = await call('/api/staff/crm/settings', { method: 'PUT', headers: owner, data: { key: 'spend', value: { whatsappAi: 2, cloudRuns: 2, digest: true, extra: 1 } } });
assert.deepEqual(saved.value, { whatsappAi: 2, cloudRuns: 2, digest: true }, 'only the listed values are kept');
assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Changed CRM settings: spend'").n, 1, 'the change is in the activity log');

// ---------- Item 90: WhatsApp AI answers stop at the cap and go to a person ----------
const published = { kind: 'faq', topic: 'booking', surfaces: ['bot'], bot_mode: 'answer', title: 'Hours', question: 'When do you answer?', answer: '', short: 'We answer on weekdays.', match: 'opening hours' };
sql.prepare(`INSERT INTO kb_entries (id, kind, topic, surfaces, bot_mode, title, answer, short, match, published, state, updated_by, updated_at)
  VALUES ('hours', 'faq', 'booking', '["bot"]', 'answer', 'Hours', '', 'We answer on weekdays.', 'opening hours', ?, 'published', 'owner@example.com', ?)`).run(JSON.stringify(published), stamp);
const view = await call('/api/staff/whatsapp', { headers: owner });
await call('/api/staff/whatsapp/settings', { method: 'PUT', headers: owner, data: { number: '', bot: true, ai: true, handoffTo: [], updatedAt: view.settings.updatedAt } });
let counter = 0;
async function whatsapp(from, body) {
  const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp',
    metadata: { phone_number_id: PHONE_ID }, contacts: [{ wa_id: from, profile: { name: 'Test Person' } }],
    messages: [{ from, id: 'wamid.in' + (++counter), timestamp: '1', type: 'text', text: { body } }] } }] }] });
  const response = await worker.fetch(new Request(origin + '/api/whatsapp/webhook', { method: 'POST', body: payload, headers: { 'content-type': 'application/json',
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', SECRET).update(payload).digest('hex'), 'CF-Connecting-IP': '203.0.113.' + (ip++ % 250 + 1) } }), env);
  assert.equal(response.status, 200);
}
const chat = (waId) => one('SELECT state, handoff_reason AS reason FROM wa_chats WHERE wa_id = ?', waId);
// A message the library words answer needs no AI and is not counted.
await whatsapp('353861000001', 'What are your opening hours?');
assert.equal(anthropic.length, 0);
assert.equal(one("SELECT COUNT(*) AS n FROM ops_usage WHERE kind = 'whatsapp-ai'").n, 0, 'library answers are free');
await whatsapp('353861000001', 'Do you work on Saturdays?');
await whatsapp('353861000002', 'Is anyone around at the weekend?');
assert.equal(anthropic.length, 2, 'two AI answers under the cap of 2');
let usage = one("SELECT used, refused, tokens FROM ops_usage WHERE kind = 'whatsapp-ai' AND day = ?", irishToday);
assert.deepEqual({ ...usage }, { used: 2, refused: 0, tokens: 680 }, 'counted per Irish day with the tokens Claude reported');
await whatsapp('353861000003', 'Can you help me on a Sunday?');
assert.equal(anthropic.length, 2, 'past the cap Claude is not asked');
assert.deepEqual({ ...chat('353861000003') }, { state: 'waiting', reason: 'Daily AI answer limit reached' }, 'the message goes to a person with the reason');
usage = one("SELECT used, refused FROM ops_usage WHERE kind = 'whatsapp-ai' AND day = ?", irishToday);
assert.deepEqual({ ...usage }, { used: 2, refused: 1 });
let alert = one("SELECT level, title, detail, resolved_at AS resolvedAt FROM ops_alerts WHERE key = 'spend:whatsapp-ai'");
assert.equal(alert.level, 'amber');
assert.equal(alert.title, "WhatsApp AI answers stopped at today's limit of 2");
assert.match(alert.detail, /^1 message was handed to a person today\. Raise the limit in Operations > Settings > AI spend caps/);
assert.equal(alert.resolvedAt, null, 'the alert is open at once');
// Owners see it in Operations > Overview > Alerts; the self-check keeps it open for the rest of the day.
assert((await call('/api/staff/alerts', { headers: owner })).alerts.some((item) => item.key === 'spend:whatsapp-ai'));
await call('/api/staff/alerts', { method: 'POST', headers: owner });
assert.equal(one("SELECT resolved_at AS r FROM ops_alerts WHERE key = 'spend:whatsapp-ai'").r, null, 'the self-check keeps today\'s cap alert open');
// 0 turns AI answers off: nothing is asked and the message goes to a person.
await call('/api/staff/crm/settings', { method: 'PUT', headers: owner, data: { key: 'spend', value: { whatsappAi: 0, cloudRuns: 2, digest: true } } });
await whatsapp('353861000004', 'Is the office open tomorrow?');
assert.equal(anthropic.length, 2);
assert.equal(chat('353861000004').reason, 'Daily AI answer limit reached');
console.log('PASS 90: WhatsApp AI answers stop at the owner\'s daily cap, go to a person and open an alert');

// ---------- Item 90: cloud runs (new find leases) stop at the cap ----------
for (const [id, name] of [['una', 'Una'], ['ruairi', 'Ruairi'], ['grainne', 'Grainne']]) {
  await call('/api/account', { method: 'POST', headers: person(id) });
  const values = { name, locations: 'Dublin', educationLevel: 'master', roles: 'Analyst', skills: 'SQL' };
  await call('/api/me/details', { method: 'PUT', headers: person(id), data: { values } });
  sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, 'cv', '{}', ?)").run(id, stamp);
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', '2025-01-01', '2099-12-31', 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, stamp, stamp);
}
key = (await call('/api/staff/agents', { method: 'POST', headers: owner, data: { name: 'cloud-1' } }, 201)).key;
const lease = (id, stage = 'find') => ({ candidateId: id, email: id + '@example.com', stage, seconds: 600 });
await agent('/api/agent/leases', lease('una'));
await agent('/api/agent/leases', lease('una', 'tailor'));
await agent('/api/agent/leases', lease('una'));
assert.equal(one("SELECT used FROM ops_usage WHERE kind = 'cloud-run' AND day = ?", irishToday).used, 1, 'a renewal and other stages are not counted');
await agent('/api/agent/leases', lease('ruairi'));
let refused = await agent('/api/agent/leases', lease('grainne'), 429);
assert.equal(refused.error, "Today's limit of 2 cloud runs is reached, so no new customer run starts until tomorrow (Irish time). An owner can change it in Operations > Control > Defaults.");
assert.equal(one("SELECT COUNT(*) AS n FROM agent_leases WHERE candidate_id = 'grainne'").n, 0, 'the refused lease is given back');
await agent('/api/agent/leases', lease('una'));
assert.equal(one("SELECT used, refused FROM ops_usage WHERE kind = 'cloud-run' AND day = ?", irishToday).refused, 1, 'a running customer keeps its lease');
assert.equal(one("SELECT title FROM ops_alerts WHERE key = 'spend:cloud-run' AND resolved_at IS NULL").title, "Cloud runs stopped at today's limit of 2");
await call('/api/staff/crm/settings', { method: 'PUT', headers: owner, data: { key: 'spend', value: { whatsappAi: 0, cloudRuns: 0, digest: true } } });
refused = await agent('/api/agent/leases', lease('grainne'), 429);
assert.equal(refused.error, 'Cloud runs are switched off in Operations > Control > Defaults.');
// A run summary may report its cost: recorded spend for the weekly report.
await agent('/api/agent/runs', { candidateId: 'una', startedAt: stamp, finishedAt: stamp, found: 3, built: 1, costCents: 125 }, 201);
await agent('/api/agent/runs', { candidateId: 'una', startedAt: stamp, finishedAt: stamp, costCents: -5 }, 422);
assert.equal(one("SELECT cost_cents AS c FROM ops_usage WHERE kind = 'cloud-run' AND day = ?", irishToday).c, 125);
settings = await call('/api/staff/crm/settings', { headers: owner });
assert.deepEqual(settings.spendToday.cloudRuns, { used: 2, refused: 2, tokens: 0, costCents: 125 });
assert.deepEqual(settings.spendToday.whatsappAi, { used: 2, refused: 2, tokens: 680, costCents: 0 });
console.log('PASS 90: cloud runs stop at the owner\'s daily cap with the reason; renewals are free; run cost is recorded');

// ---------- Item 94 data: Application Support periods around Monday 4 January 2027 ----------
// What was counted above under the real day goes to an earlier one: from 28 December 2026 to 4 January 2027 it would be in the week and the days below.
sql.prepare("UPDATE ops_usage SET day = '2026-12-01' WHERE day = ?").run(irishToday);
const MONDAY = Date.parse('2027-01-04T07:15:00Z');
const HOUR = 3600000;
const DAY = 24 * HOUR;
const customer = (id, name) => {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', '2026-09-01T10:00:00.000Z');
  sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', 'BSc', 'Analyst', 'SQL', '', ?)")
    .run(id, name, '2026-09-01T10:00:00.000Z');
};
const period = (id, candidate, from, to, removed = false) => sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at, removed_by, removed_at)
  VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?, ?, ?)`).run(id, candidate, from, to, stamp, stamp, removed ? 'owner@example.com' : null, removed ? stamp : null);
let jobs = 0;
const applied = (candidate, sentOn, { firstInterviewAt = null } = {}) => {
  const id = candidate + '-app-' + (++jobs);
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at) VALUES (?, ?, 'Example Ltd', 'Analyst', 'Dublin', ?, '', 'approved', ?)")
    .run(id, candidate, 'https://jobs.example.com/' + id, sentOn + 'T09:00:00.000Z');
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, first_interview_at) VALUES (?, ?, ?, '', '', ?, ?, ?, ?)")
    .run(id, id, firstInterviewAt ? 'interview' : 'submitted', sentOn + 'T09:00:00.000Z', sentOn + 'T09:00:00.000Z', sentOn, firstInterviewAt);
  return id;
};
const update = (candidate, application, category, receivedAt) => sql.prepare(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, sender, subject, received_at, added_by, created_at)
  VALUES (?, ?, ?, 'team', ?, 'Example Ltd', 'Your application', ?, 'owner@example.com', ?)`).run(crypto.randomUUID(), application, candidate, category, receivedAt, receivedAt);
// Niamh: an interview invitation in her period from a job we applied to: no refund check.
customer('niamh', 'Niamh Testperson');
period('as-niamh', 'niamh', '2026-10-01', '2027-01-02');
update('niamh', applied('niamh', '2026-10-05'), 'interview', '2026-12-10T10:00:00.000Z');
// Ciaran: only a rejection and an online test in his period, and an invitation on a job sent before it started: refund check.
customer('ciaran', 'Ciaran Testperson');
period('as-ciaran', 'ciaran', '2026-10-01', '2027-01-03');
const ciaranJob = applied('ciaran', '2026-10-06');
update('ciaran', ciaranJob, 'rejection', '2026-11-01T10:00:00.000Z');
update('ciaran', ciaranJob, 'assessment', '2026-10-20T10:00:00.000Z');
update('ciaran', applied('ciaran', '2026-09-20'), 'interview', '2026-10-10T10:00:00.000Z');
// Liam: the invitation came the day after his period ended: refund check.
customer('liam', 'Liam Testperson');
period('as-liam', 'liam', '2026-10-01', '2027-01-01');
update('liam', applied('liam', '2026-10-07'), 'interview', '2027-01-02T10:00:00.000Z');
// Maeve: no email update, but a team member marked an application interview in her period: no refund check.
customer('maeve', 'Maeve Testperson');
period('as-maeve', 'maeve', '2026-10-01', '2026-12-31');
applied('maeve', '2026-10-08', { firstInterviewAt: '2026-12-15T12:00:00.000Z' });
// Orla's period ended 34 days ago (past the 14 days to ask), Sean's was removed: no refund check for either.
customer('orla', 'Orla Testperson');
period('as-orla', 'orla', '2026-09-01', '2026-12-01');
customer('sean', 'Sean Testperson');
period('as-sean', 'sean', '2026-10-01', '2027-01-03', true);
// Fionn and Aoibhe have live periods ending within 14 days: Aoibhe has no interview yet (refund risk), Fionn has one.
customer('aoibhe', 'Aoibhe Testperson');
period('as-aoibhe', 'aoibhe', '2026-10-15', '2027-01-10');
applied('aoibhe', '2026-12-29');
customer('fionn', 'Fionn Testperson');
period('as-fionn', 'fionn', '2026-10-15', '2027-01-12');
update('fionn', applied('fionn', '2026-12-30'), 'interview', '2027-01-02T09:00:00.000Z');
// The week before Monday: replies and use the weekly report counts.
const aoibheJob = applied('aoibhe', '2026-12-30');
update('aoibhe', aoibheJob, 'received', '2026-12-30T12:00:00.000Z');
update('fionn', applied('fionn', '2026-12-31'), 'rejection', '2027-01-01T12:00:00.000Z');
// More messages about Fionn's interview are not more interviews; and a team member marked one of Grainne's without a message.
for (const hour of ['09', '11']) update('fionn', one("SELECT application_id AS id FROM application_updates WHERE candidate_id = 'fionn' AND category = 'interview'").id, 'interview', '2027-01-03T' + hour + ':00:00.000Z');
applied('grainne', '2026-12-20', { firstInterviewAt: '2026-12-30T12:00:00.000Z' });
sql.prepare("INSERT INTO ops_usage (day, kind, used, refused, tokens, cost_cents, updated_at) VALUES ('2027-01-03', 'whatsapp-ai', 12, 2, 8400, 0, ?), ('2027-01-03', 'cloud-run', 20, 0, 0, 150, ?), ('2027-01-02', 'cloud-run', 10, 0, 0, 50, ?)")
  .run(stamp, stamp, stamp);
sql.prepare("INSERT INTO applydesk_cloud_sessions (id, match_id, candidate_id, route, context_id, state, started_by, last_activity_at, created_at, updated_at, closed_at) VALUES ('s1', ?, 'aoibhe', 'portal', 'gh-1', 'closed', 'owner@example.com', ?, ?, ?, ?)")
  .run(aoibheJob, '2027-01-03T10:00:00.000Z', '2027-01-03T10:00:00.000Z', '2027-01-03T10:04:30.000Z', '2027-01-03T10:04:30.000Z');
sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, 'aoibhe', 'ready-to-decide', ?, ?)").run(aoibheJob, stamp, stamp);
// QA 23 Dec 2026 (I6): what customers stopped since the digest a day ago. Niamh stopped a role and paused (one customer), Ciaran only
// stopped a role and Liam stopped his applications: three customers. Not counted: the team paused Maeve, Orla only saved her form while
// paused, Sean paused two days ago and only saved his details since, Grainne stopped a role two days ago, and Aoibhe turned her service on.
{
  const recent = '2027-01-03T20:00:00.000Z', older = '2027-01-02T06:00:00.000Z';
  const mode = (id, revision, name, at) => sql.prepare('INSERT INTO application_permission_events (candidate_id, revision, mode, occurred_at) VALUES (?, ?, ?, ?)').run(id, revision, name, at);
  const stopped = sql.prepare(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at,
    decided_at, withdrawn_at)
    VALUES (?1, ?2, 'Example Ltd', 'Analyst', 'Dublin', 'https://jobs.example.com/' || ?1, '', 'declined', ?3, ?4, ?4)`);
  for (const [id, at] of [['niamh', recent], ['ciaran', recent], ['grainne', older]]) stopped.run('stopped-' + id, id, older, at);
  for (const id of ['niamh', 'liam', 'maeve', 'sean']) mode(id, 1, 'active', older);
  mode('niamh', 2, 'paused', recent);
  mode('liam', 2, 'withdrawn', recent);
  mode('maeve', 2, 'paused', recent);
  sql.prepare(`INSERT INTO customer_setups (id, candidate_id, revision, action, channel, note, staff_email, created_at)
    VALUES ('team-pause', 'maeve', 2, 'paused', 'phone', '', 'owner@example.com', ?)`).run(recent);
  mode('orla', 1, 'paused', recent);
  mode('sean', 2, 'paused', older);
  mode('sean', 3, 'paused', recent);
  mode('aoibhe', 1, 'active', recent);
}
// QA 23 Dec 2026 (A6): Una asked for deletion, so her role is in no count of the Apply queue, as in Operations.
sql.prepare(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at)
  VALUES ('leaving-1', 'una', 'Example Ltd', 'Analyst', 'Dublin', 'https://jobs.example.com/leaving-1', '', 'pending', ?)`).run(stamp);
sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES ('leaving-1', 'una', 'ready-to-decide', ?, ?)").run(stamp, stamp);
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('una', '2027-01-03T18:00:00.000Z')").run();
const names = ['Niamh', 'Ciaran', 'Liam', 'Maeve', 'Orla', 'Sean', 'Aoibhe', 'Fionn', 'Una', 'Ruairi', 'Grainne', 'Testperson', '@example.com>'];
const customerEmail = (text) => /(niamh|ciaran|liam|maeve|orla|sean|aoibhe|fionn|una|ruairi|grainne)@example\.com/.test(text);

// ---------- Item 89: the digest runs once a day from 07:00 Irish time on the hourly cron ----------
await call('/api/staff/crm/settings', { method: 'PUT', headers: owner, data: { key: 'spend', value: { whatsappAi: 100, cloudRuns: 50, digest: true } } });
const founderMails = () => sent.filter((mail) => /^GradHarbour (digest|weekly report)/.test(mail.body.subject));
// The other scheduled jobs ran and the sign-up welcomes went: the digest below shows only the problems this check makes.
for (const job of ['backup', 'retention', 'deletion-reminders', 'cleanup', 'service-emails', 'weekly', 'monthly', 'founder-digest']) {
  sql.prepare("INSERT INTO ops_runs (id, job, status, started_at, finished_at, detail) VALUES (?1, ?2, ?3, ?4, ?4, '{}')").run('seed-' + job, job, job === 'founder-digest' ? 'skipped' : 'ok', new Date(MONDAY - 2 * HOUR).toISOString());
}
sql.prepare('UPDATE service_mail SET sent_at = ? WHERE sent_at IS NULL').run(new Date(MONDAY - 2 * HOUR).toISOString());
await cron(MONDAY - HOUR);
assert.equal(founderMails().length, 0, 'not before 07:00 Irish time');
assert.equal(one("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = 'Refund check'").n, 0, 'refund checks wait for the founder run');
await cron(MONDAY);
let mails = founderMails();
assert.equal(mails.length, 2, 'Monday: the digest and the weekly report');
const [digest, weekly] = mails;
for (const mail of mails) {
  assert.deepEqual(mail.body.to, ['owner@example.com', 'second.owner@example.com'], 'to the owners only');
  assert.equal(mail.body.from, 'GradHarbour <noreply@gradharbour.example>');
  for (const name of names) assert(!mail.body.text.includes(name), 'names no customer: ' + name);
  assert(!customerEmail(mail.body.text));
}
assert.equal(digest.headers['idempotency-key'], 'founder-mail:day:2027-01-04');
assert.equal(digest.body.subject, 'GradHarbour digest 2027-01-04: 1 red, 1 open alert');
const text = digest.body.text;
for (const line of ['Red and amber', 'Waiting for a person', '- Apply queue: 1 to decide, 0 to apply, 0 need a person, 0 waiting on the customer',
  '- WhatsApp chats waiting for a person: 2', '- Refund checks open: 2', '- Deletion requests: 1',
  '- Customers who stopped a role, or paused or stopped their applications, in the last 24 hours: 3', 'Failures in the last 24 hours', 'AI and cloud use on 2027-01-03',
  '- WhatsApp AI answers: 12 of 100, 2 stopped by the limit, 8,400 tokens', '- Cloud runs: 20 customer runs of 50, recorded cost €1.50',
  '- Cloud browser minutes: 4.5 of 10', 'Open Operations: https://gradharbour.example/staff#today', 'This email names no customer.']) {
  assert(text.includes(line), 'the digest has: ' + line + '\n' + text);
}
assert.match(text, /- \[Red\] Daily backups are off \(since \d{4}-\d{2}-\d{2}\)/, 'what is red or amber is listed');
assert(!text.includes('WhatsApp AI answers stopped'), 'a cap alert ends with its Irish day');
assert.equal(weekly.headers['idempotency-key'], 'founder-mail:week:2027-01-04');
assert.equal(weekly.body.subject, 'GradHarbour weekly report 2026-12-28 to 2027-01-03');
for (const line of ['- With a live paid service today: 5', '- Revenue: not recorded on the site yet (payments are not connected).',
  '- Applications sent: 4', '- Employer replies: 4 (reply rate 100%)', '- Interviews: 3 (interview rate 75%)', '- Offers: 0', '- Answers that were a no: ',
  '- Application Support periods ending in the next 14 days with no interview invitation yet: 1 of 2', '- Refund checks open: 2',
  '- Cloud runs: 30 customer runs', '- Recorded spend: €2.00', '- Cost per customer: €0.40']) {
  assert(weekly.body.text.includes(line), 'the weekly report has: ' + line + '\n' + weekly.body.text);
}
// Once a day: later hours the same Irish day send nothing more.
await cron(MONDAY + HOUR);
await cron(MONDAY + 5 * HOUR);
assert.equal(founderMails().length, 2, 'one digest a day');
assert.equal(one("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'founder-digest' AND status = 'ok'").n, 1, 'the run is recorded');
// Tuesday: the digest only.
await cron(MONDAY + DAY);
mails = founderMails();
assert.equal(mails.length, 3);
assert.match(mails[2].body.subject, /^GradHarbour digest 2027-01-05/);
assert(mails[2].body.text.includes('- Customers who stopped a role, or paused or stopped their applications, in the last 24 hours: 0'), 'each change is counted in one digest only');
sql.prepare("DELETE FROM service_deletion_requests WHERE candidate_id = 'una'").run();
sql.prepare("DELETE FROM ops_runs WHERE id LIKE 'seed-%'").run();
console.log('PASS 89: one digest a day from the hourly cron at 07:00 Irish time, the weekly report on Mondays, to the owners, naming no customer');

// ---------- Item 94: refund checks ----------
const tasks = rows("SELECT title, notes, status, priority, assignee_email AS assignee, due_on AS dueOn, contact_email AS contact, created_by AS createdBy, checklist FROM staff_tasks WHERE title = 'Refund check' ORDER BY contact_email");
assert.deepEqual(tasks.map((task) => task.contact), ['ciaran@example.com', 'liam@example.com'], 'zero invitations in the period: Ciaran and Liam only');
for (const task of tasks) {
  assert.equal(task.assignee, 'owner@example.com', 'for an owner to decide');
  assert.equal(task.status, 'todo');
  assert.equal(task.priority, 'high');
  assert.equal(task.createdBy, 'automation');
  assert.match(task.notes, /does not move money and does not email the customer/);
  assert.equal(JSON.parse(task.checklist).length, 3);
}
assert.equal(tasks[0].dueOn, '2027-01-17', 'due on the last day Ciaran can ask (14 days after his period)');
assert.match(tasks[0].notes, /^Application Support period 2026-10-01 to 2027-01-03 ended with zero interview invitations/);
// The guarantee in the task is word for word the one on /terms and /refunds.
const guarantee = tasks[0].notes.match(/Our Interview Guarantee \(\/terms and \/refunds\): "([^"]+)"/)[1];
const pageText = async (name) => (await readFile(new URL('../dist/' + name, import.meta.url), 'utf8')).replace(/<[^>]+>/g, ' ').replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, ' ');
for (const page of ['terms.html', 'refunds.html']) assert((await pageText(page)).includes(guarantee), 'the task quotes the guarantee on ' + page);
for (const words of ['within 14 days after the period ends', 'within 5 working days', 'An online test on its own, an automatic reply or a request for more information does not count',
  'Jobs the customer applied to themselves are not counted', 'to the card or account they paid with, within 14 days of our reply']) {
  assert(tasks[0].notes.includes(words), 'the task follows /refunds: ' + words);
}
// Each period is checked once: later days add no task; no customer was emailed and no money moved.
await cron(MONDAY + 2 * DAY);
assert.equal(one("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = 'Refund check'").n, 2, 'one task per period');
assert.deepEqual(rows("SELECT key, value FROM automation_state WHERE key LIKE 'refund-check:%' ORDER BY key").map((row) => [row.key, row.value]),
  [['refund-check:as-ciaran', 'task'], ['refund-check:as-liam', 'task'], ['refund-check:as-maeve', 'interviews:1'], ['refund-check:as-niamh', 'interviews:1']]);
assert(sent.every((mail) => mail.body.to.every((to) => /^(second\.)?owner@example\.com$/.test(to))), 'no email to a customer');
assert.equal(one("SELECT COUNT(*) AS n FROM crm_jobs WHERE recipient IS NOT NULL").n, 0);
assert.equal(one("SELECT COUNT(*) AS n FROM service_mail WHERE kind <> 'welcome' OR candidate_id NOT IN ('una', 'ruairi', 'grainne')").n, 0, 'nothing queued for a customer (only the sign-up welcomes of the lease test)');
console.log('PASS 94: a period that ends with zero interview invitations opens one owner task "Refund check"; no money, no customer email');

// The check counts what the customer's own page shows as an interview (firstReachSql), and stays as strict as /refunds.
{
  const engineRead = (id, category, at) => {
    sql.prepare(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at)
      SELECT m.id, m.candidate_id, m.id, '{}', 'submitted', '', 1, ?2 FROM matches m WHERE m.id = ?1`).run(id, at);
    sql.prepare("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject) VALUES (?, 'mail', ?, ?, 'Your application')").run(id, category, at);
  };
  const ended = (id, name) => { customer(id, name); period('as-' + id, id, '2026-10-01', '2027-01-06'); return applied(id, '2026-10-20'); };
  // The invitation came in the period and the mailbox was read after it: it counts by the day it came.
  const nora = ended('nora', 'Nora Testperson');
  engineRead(nora, 'interview', '2027-01-05T10:00:00.000Z');
  sql.prepare("UPDATE applications SET status = 'interview', first_interview_at = '2027-01-07T06:00:00.000Z', updated_at = '2027-01-07T06:00:00.000Z' WHERE id = ?").run(nora);
  // The same message, and the team put the status back: no invitation.
  engineRead(ended('tadhg', 'Tadhg Testperson'), 'interview', '2027-01-05T10:00:00.000Z');
  // The same, and later the employer said no or the job was withdrawn: what the team took back stays taken back.
  const status = (id, value, at, reached) => sql.prepare('UPDATE applications SET status = ?2, updated_at = ?3, first_interview_at = ?4 WHERE id = ?1').run(id, value, at, reached);
  for (const [id, name, end] of [['sile', 'Sile Testperson', 'rejected'], ['conor', 'Conor Testperson', 'withdrawn']]) {
    const misread = ended(id, name);
    engineRead(misread, 'interview', '2027-01-04T10:00:00.000Z');
    status(misread, 'interview', '2027-01-04T10:05:00.000Z', '2027-01-04T10:05:00.000Z');
    status(misread, 'submitted', '2027-01-04T12:00:00.000Z', null);
    status(misread, end, '2027-01-05T12:00:00.000Z', null);
  }
  // An invitation that came after the customer had stopped is one: nobody took it back.
  const late = ended('blathnaid', 'Blathnaid Testperson');
  status(late, 'withdrawn', '2027-01-03T10:00:00.000Z', null);
  engineRead(late, 'interview', '2027-01-04T10:00:00.000Z');
  // An offer with no invitation on record is for a person to judge, not for this count.
  update('dara', ended('dara', 'Dara Testperson'), 'offer', '2026-12-10T10:00:00.000Z');
  // The only invitation is for a job the customer applied to alone: /refunds says those are not counted.
  const own = ended('eoin', 'Eoin Testperson');
  update('eoin', own, 'interview', '2026-12-10T10:00:00.000Z');
  sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, '1', ?)").run('applydesk-self-applied:' + own, stamp);
  // Marked as interview before the site kept the date of it: the last change is not that date, so a person looks.
  sql.prepare("UPDATE applications SET status = 'interview', updated_at = '2026-12-10T10:00:00.000Z' WHERE id = ?").run(ended('aine', 'Aine Testperson'));
  await cron(MONDAY + 3 * DAY);
  assert.deepEqual(rows("SELECT key, value FROM automation_state WHERE key IN ('refund-check:as-aine', 'refund-check:as-nora', 'refund-check:as-tadhg', 'refund-check:as-dara', 'refund-check:as-eoin', 'refund-check:as-sile', 'refund-check:as-conor', 'refund-check:as-blathnaid') ORDER BY key").map((row) => [row.key.slice(16), row.value]),
    [['aine', 'task'], ['blathnaid', 'interviews:1'], ['conor', 'task'], ['dara', 'task'], ['eoin', 'task'], ['nora', 'interviews:1'], ['sile', 'task'], ['tadhg', 'task']]);
}
console.log('PASS 94: an invitation counts by the day it came; one the team took back, an offer alone and a job the customer applied to alone do not');

// ---------- Failure paths ----------
// The digest can be turned off: refund checks still run, nothing is emailed, the run is recorded as skipped.
await call('/api/staff/crm/settings', { method: 'PUT', headers: owner, data: { key: 'spend', value: { whatsappAi: 100, cloudRuns: 50, digest: false } } });
const before = founderMails().length;
await cron(MONDAY + 4 * DAY);
assert.equal(founderMails().length, before, 'off: no digest');
assert.equal(rows("SELECT status FROM ops_runs WHERE job = 'founder-digest' ORDER BY started_at DESC LIMIT 1")[0].status, 'skipped');
await call('/api/staff/crm/settings', { method: 'PUT', headers: owner, data: { key: 'spend', value: { whatsappAi: 100, cloudRuns: 50, digest: true } } });
// Summer time: 07:15 Irish is 06:15 UTC, and 23:15 UTC is already the next Irish day at 00:15, too early.
const SUMMER = Date.parse('2027-07-05T06:15:00Z');
await cron(SUMMER - DAY + 17 * HOUR);
assert.equal(founderMails().length, before, '00:15 Irish time is too early');
await cron(SUMMER);
assert(founderMails().some((mail) => mail.body.subject.startsWith('GradHarbour digest 2027-07-05: ')), '07:15 Irish time in summer');
// Resend refuses: the digest goes through the company Gmail bridge, which writes it when it claims the job.
resendStatus = 500;
const bridged = { ...env, GRADHARBOUR_BRIDGE_KEY: 'b'.repeat(40) };
await cron(SUMMER + DAY, bridged);
assert.deepEqual(rows("SELECT topic, dedupe FROM crm_jobs WHERE dedupe LIKE 'founder-mail:%'").map((row) => ({ ...row })), [{ topic: 'form-alert', dedupe: 'founder-mail:day:2027-07-06' }]);
sql.prepare("UPDATE crm_jobs SET not_before = ?, created_at = ? WHERE dedupe LIKE 'founder-mail:%'").run(new Date(Date.now() - 60000).toISOString(), new Date(Date.now() - 60000).toISOString());
const claimed = await worker.fetch(new Request(origin + '/api/bridge/claim', { method: 'POST', body: JSON.stringify({ quota: 100, version: 1 }),
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + 'b'.repeat(40) } }), bridged);
assert.equal(claimed.status, 200);
const bridgeMail = (await claimed.json()).jobs.find((item) => item.subject?.startsWith('GradHarbour digest'));
assert(bridgeMail, 'the bridge gets the digest');
assert.deepEqual(bridgeMail.to, ['owner@example.com', 'second.owner@example.com']);
assert(!customerEmail(bridgeMail.text) && !names.some((name) => bridgeMail.text.includes(name)));
// No sender at all: skipped, never failed; the self-check already says alerts can not be emailed.
resendStatus = 200;
await cron(SUMMER + 2 * DAY, { ...env, GRADHARBOUR_RESEND_KEY: undefined });
assert.equal(rows("SELECT status, detail FROM ops_runs WHERE job = 'founder-digest' ORDER BY started_at DESC LIMIT 1")[0].status, 'skipped');
// A failure is recorded and becomes an alert (Founder digest failed); it is tried again on the next hour (QA 17 Dec 2026).
const broken = { ...env, DB: { prepare(query) { if (/FROM applydesk_queue WHERE state IN/.test(query)) throw new Error('digest broke'); return DB.prepare(query); }, batch: DB.batch } };
const runsBefore = one("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'founder-digest'").n;
await cron(SUMMER + 3 * DAY, broken);
assert.equal(rows("SELECT status FROM ops_runs WHERE job = 'founder-digest' ORDER BY started_at DESC LIMIT 1")[0].status, 'failed');
await cron(SUMMER + 3 * DAY + HOUR, env);
assert(rows("SELECT key FROM ops_alerts WHERE resolved_at IS NULL").some((row) => row.key === 'job:founder-digest'), 'a failed digest is an alert');
assert.equal(one("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'founder-digest'").n, runsBefore + 2, 'tried again the next hour');
assert.equal(rows("SELECT status FROM ops_runs WHERE job = 'founder-digest' ORDER BY started_at DESC LIMIT 1")[0].status, 'ok', 'and sent');
assert.equal(founderMails().filter((mail) => mail.headers['idempotency-key'] === 'founder-mail:day:2027-07-08').length, 1, 'one digest that day');
await cron(SUMMER + 3 * DAY + 2 * HOUR, env);
assert.equal(one("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'founder-digest'").n, runsBefore + 2, 'a day that worked is not run again');
assert(!rows("SELECT key FROM ops_alerts WHERE resolved_at IS NULL").some((row) => row.key === 'job:founder-digest'), 'the alert closes');
// A digest that keeps failing is tried 3 times that day, then left to the alert.
for (let hour = 0; hour < 5; hour += 1) await cron(SUMMER + 4 * DAY + hour * HOUR, broken);
assert.equal(one("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'founder-digest'").n, runsBefore + 5, 'three tries a day');
assert(rows("SELECT key FROM ops_alerts WHERE resolved_at IS NULL").some((row) => row.key === 'job:founder-digest'), 'still an alert');
// QA 17 Dec 2026 (H12): on a Monday, a weekly report that was not sent fails the run as well, so it is an alert and is
// tried again on the next hour (the digest is not sent twice: each email keeps its idempotency key).
const latestFounder = () => rows("SELECT status FROM ops_runs WHERE job = 'founder-digest' ORDER BY started_at DESC LIMIT 1")[0].status;
const weekKey = (key) => founderMails().filter((mail) => mail.headers['idempotency-key'] === key).length;
refuseSubject = /^GradHarbour weekly report/;
await cron(SUMMER + 7 * DAY, env);
assert.equal(latestFounder(), 'failed', 'a Monday without its weekly report is not a good run');
refuseSubject = null;
await cron(SUMMER + 7 * DAY + HOUR, env);
assert(rows("SELECT key FROM ops_alerts WHERE resolved_at IS NULL").some((row) => row.key === 'job:founder-digest'), 'the failed run is an alert');
assert.equal(latestFounder(), 'ok', 'tried again and sent');
assert.equal(weekKey('founder-mail:week:2027-07-12'), 2, 'the weekly report: refused once, then sent');
assert.equal(weekKey('founder-mail:day:2027-07-12'), 1, 'the digest that went is not sent again');
console.log('PASS 89 failure paths: off switch, summer time, Gmail bridge fallback, no sender, a failed run alerts');
