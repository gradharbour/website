import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Built-in automations (docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, 5.2-5.7): owners make rules that listen
// for one step event and run one action (a staff task, an email to the team or a signed webhook). Admins see rules and run
// tests; bookings teammates see nothing. Events carry ids and categories only, and no action may reach a customer.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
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
  first() { if (!inBatch) dbCalls += 1; return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    if (!inBatch) dbCalls += 1;
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
let dbCalls = 0;
let inBatch = false;
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  dbCalls += 1;
  inBatch = true;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
  finally { inBatch = false; }
} };
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const origin = 'https://gradharbour.example';
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const admin = as('mate', 'mate@example.com');
let ip = 0;
async function request(path, { method = 'GET', data, headers = owner } = {}) {
  return worker.fetch(new Request(origin + path, { method, body: data ? JSON.stringify(data) : undefined,
    headers: { origin, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1), ...(data ? { 'content-type': 'application/json' } : {}), ...headers } }), env);
}
async function call(path, options = {}, status = 200) {
  const response = await request(path, options);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
env.HIREBRIDGE_STAFF_EMAILS = 'bookings@example.com';
const bookingStaff = as('staff', 'bookings@example.com');
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });
const list = (headers = owner) => call('/api/staff/automations', { headers });
const create = (data, headers = owner, status = 201) => call('/api/staff/automations', { method: 'POST', data, headers }, status);
const change = (id, data, headers = owner, status = 200) => call('/api/staff/automations/' + id, { method: 'PUT', data, headers }, status);
async function refused(data, text) {
  const response = await request('/api/staff/automations', { method: 'POST', data });
  const body = await response.text();
  assert.equal(response.status, 422, body);
  assert.match(body, text);
}
const state = (key) => sql.prepare('SELECT value FROM automation_state WHERE key = ?').get(key)?.value;
const taskRule = { name: 'New enquiry task', step: 'enquiries', event: 'enquiry.created', action: 'task',
  config: { title: 'Reply to {event} {id}', assignee: 'owner@example.com', dueDays: 1 } };

// 1. An owner makes a rule: off, in test mode, version 1.
const first = (await create(taskRule)).rule;
assert.match(first.id, /^r[0-9a-f]{20}$/);
assert.deepEqual([first.version, first.test, first.enabled, first.step, first.event, first.action], [1, true, false, 'enquiries', 'enquiry.created', 'task']);
assert.equal(first.lastRun, null);

// 2. Who may do what: admins read, bookings teammates may not even read.
await create(taskRule, admin, 403);
await change(first.id, { ...taskRule, version: 1 }, admin, 403);
const seen = await list(admin);
assert.equal(seen.rules.length, 1);
for (const type of ['enquiry.created', 'scrape.finished', 'resume.created', 'step.stuck', 'mail.failed']) assert(type in seen.events, type + ' is offered');
assert.equal(seen.events['resume.created'].step, 'cv-tailoring');
assert.deepEqual(seen.team.slice().sort(), ['bookings@example.com', 'mate@example.com', 'owner@example.com'], 'the people a task or email may go to');
await call('/api/staff/automations', { headers: bookingStaff }, 403);

// 3. What a rule may not do.
await refused({ ...taskRule, name: '' }, /Name: 1 to 80 characters/);
await refused({ ...taskRule, event: 'nope' }, /Choose an event\./);
await refused({ ...taskRule, step: 'support' }, /This event belongs to Website enquiries\./);
await refused({ ...taskRule, filterField: 'message', filterValue: 'x' }, /Filter: choose a field this event has\./);
// A filter on a field with a fixed list takes only a value that can occur, and the answer names them (QA 23 Dec 2026, F8).
const filtered = (step, event, filterField, filterValue) => ({ ...taskRule, step, event, filterField, filterValue });
await refused(filtered('paid-services', 'service.granted', 'service', 'LinkedIn Profile'), /Filter: service must be one of .*\blinkedin\b/);
await refused(filtered('job-search', 'scrape.finished', 'result', 'broken'), /Filter: result must be one of ok, failed\./);
await refused(filtered('applications', 'applydesk.needs_person', 'reason', 'Captcha'), /Filter: reason must be one of captcha, sign-in, account, code, unreadable\./);
assert.deepEqual(Object.keys(seen.filterValues).sort(), ['applydesk.needs_person', 'fitcheck.created', 'scrape.finished', 'service.granted']);
assert(seen.filterValues['service.granted'].service.some((item) => item.value === 'linkedin' && item.label), 'the page gets the values to offer');
const openFilter = (await create(filtered('enquiries', 'enquiry.created', 'source', 'any words'))).rule;
await call('/api/staff/automations/' + openFilter.id, { method: 'DELETE' });
// Employer replies and Interviews and offers never turn red, so step.stuck is refused there (F7).
for (const step of ['replies', 'interviews']) await refused({ ...taskRule, step, event: 'step.stuck' }, /never turns Stuck/);
assert.deepEqual(seen.neverRed, ['replies', 'interviews']);
const rulePage = await readFile(new URL('../dist/staff-automations.js', import.meta.url), 'utf8');
// The page offers a list too for a field the server has no fixed list for: every code the server can write there, and only those.
const { FILTER_VALUES } = await import('../dist/staff-lists.js');
const codes = (type, field) => FILTER_VALUES[type][field].map(([value]) => value).sort();
const source = (name) => readFile(new URL(name, import.meta.url), 'utf8');
const mapOf = async (file, name) => [...new Function('return ' + (await source(file)).match(new RegExp('const ' + name + ' = (new Map\\(\\[[\\s\\S]*?\\]\\));'))[1])().keys()].sort();
const allowed = (table, column) => [...sql.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(table).sql.match(new RegExp(column + '[^,]*? IN \\(([^)]*)\\)'))[1].matchAll(/'([^']+)'/g)].map(([, value]) => value).sort();
assert.deepEqual(codes('enquiry.created', 'source'), await mapOf('crm.mjs', 'CRM_CHANNELS'));
assert.deepEqual(seen.filterValues['fitcheck.created'].recommended_service.map((item) => item.label), ['Application Support', 'LinkedIn Profile Optimisation', 'CV Rewrite (no longer offered)', 'Career Launch Package (no longer offered)']);
assert.deepEqual(codes('fitcheck.created', 'source'), allowed('funnel_leads', 'source'));
assert.deepEqual(codes('call.booked', 'kind'), allowed('intro_calls', 'kind'));
const chats = await source('whatsapp.mjs');
assert.deepEqual(codes('whatsapp.handoff', 'reason'), [...[...chats.matchAll(/waHandoff\(env, chat, '([^']+)', text\)/g)].map(([, text]) => text), (await source('founder-ops.mjs')).match(/SPEND_WA_REASON = '([^']+)'/)[1]].sort());
for (const [type, fields] of Object.entries(FILTER_VALUES)) for (const name of Object.keys(fields)) assert(seen.events[type]?.fields.includes(name) && !seen.filterValues[type]?.[name], type + ' ' + name);
for (const words of ['data.neverRed', 'data.filterValues', 'No events at this step yet.']) assert(rulePage.includes(words), 'the page uses ' + words);
await refused({ ...taskRule, name: 'a\u0007b' }, /Name: 1 to 80 characters/);
await refused({ ...taskRule, action: 'sms' }, /Choose an action: task, email, webhook or customer email draft\./);
await refused({ ...taskRule, config: { title: 'Hi {name}', assignee: 'owner@example.com' } }, /Task: a title of 1 to 160 characters; only \{event\}, \{step\} and \{id\} may be filled in\./);
await refused({ ...taskRule, config: { title: 'Hi', assignee: 'stranger@example.com' } }, /Task: assign it to a team member\./);
const emailRule = { name: 'Tell the team', step: 'support', event: 'support.created', action: 'email', config: { to: ['mate@example.com'], subject: 'New question', text: 'Open {step}' } };
await refused({ ...emailRule, config: { ...emailRule.config, to: ['stranger@example.com'] } }, /Email: 1 to 5 team members\./);
await refused({ ...emailRule, config: { ...emailRule.config, to: [] } }, /Email: 1 to 5 team members\./);
await refused({ ...emailRule, config: { ...emailRule.config, subject: '' } }, /Email: a subject \(1 to 120\) and text \(1 to 1000\)\./);
assert.equal((await create(emailRule)).rule.action, 'email');
const hook = (url) => ({ name: 'Zap', step: 'matches', event: 'match.approved', action: 'webhook', config: { url } });
for (const url of ['http://x.example/hook', 'https://10.0.0.1/hook', 'https://[::1]/hook', 'https://localhost/hook', 'https://box.local/hook', 'https://gradharbour.example/hook', 'https://user:pw@hooks.example/x', 'not a url']) {
  await refused(hook(url), /Webhook: use an https address on a public host\./);
}
const webhook = (await create(hook('https://hooks.slack.com/services/x'))).rule;
assert.equal(webhook.config.url, 'https://hooks.slack.com/services/x');
assert.equal((await create({ name: 'Stuck scraper', step: 'job-search', event: 'step.stuck', action: 'task', config: { title: '{step} is stuck', assignee: 'mate@example.com' } })).rule.event, 'step.stuck', 'step.stuck fits any step');
assert.equal((await create({ name: 'Failed scrape', step: 'job-search', event: 'scrape.finished', filterField: 'result', filterValue: 'failed', action: 'task', config: { title: 'Scraper failed', assignee: 'owner@example.com' } })).rule.filterValue, 'failed');

// 4. Saves name the version they started from; a stale one is refused.
const turnedOn = (await change(first.id, { ...taskRule, version: 1, enabled: true })).rule;
assert.deepEqual([turnedOn.version, turnedOn.enabled], [2, true]);
const stale = await request('/api/staff/automations/' + first.id, { method: 'PUT', data: { ...taskRule, version: 1, name: 'Old' } });
assert.equal(stale.status, 409);
assert.match(await stale.text(), /Someone else changed this automation\. Reload to see it\./);
await change('rmissing00000000000000', { ...taskRule, version: 1 }, owner, 404);

// A rule saved before those two checks can still be turned off, but not left on with a filter that never matches.
const oldId = 'r' + '1'.repeat(20);
sql.prepare(`INSERT INTO automation_rules (id, name, step, event, filter_field, filter_value, action, config, enabled, test, version, created_by, created_at, updated_by, updated_at)
  VALUES (?, 'Old', 'paid-services', 'service.granted', 'service', 'LinkedIn Profile', 'task', ?, 1, 1, 1, 'owner@example.com', '2026-12-01T08:00:00.000Z', 'owner@example.com', '2026-12-01T08:00:00.000Z')`)
  .run(oldId, JSON.stringify(taskRule.config));
const oldRule = filtered('paid-services', 'service.granted', 'service', 'LinkedIn Profile');
assert.match(JSON.stringify(await change(oldId, { ...oldRule, version: 1, enabled: true }, owner, 422)), /Filter: service must be one of/);
assert.equal((await change(oldId, { ...oldRule, version: 1, enabled: false })).rule.enabled, false);
sql.prepare("UPDATE automation_rules SET step = 'interviews', event = 'step.stuck', filter_field = NULL, filter_value = NULL, enabled = 1 WHERE id = ?").run(oldId);
assert.equal((await change(oldId, { ...taskRule, step: 'interviews', event: 'step.stuck', version: 2, enabled: false })).rule.enabled, false);
assert.match(JSON.stringify(await change(oldId, { ...taskRule, step: 'replies', event: 'step.stuck', version: 3 }, owner, 422)), /never turns Stuck/);
await call('/api/staff/automations/' + oldId, { method: 'DELETE' });

// 5. Turning a rule on starts its event cursor now: nothing older is replayed.
const cursor = state('cursor:enquiry.created');
assert(cursor && Date.now() - Date.parse(cursor) < 60000, 'cursor starts now');
assert.equal(state('cursor:support.created'), undefined, 'a rule that is off starts no cursor');

// 6. Deleting a rule fails its queued runs; deleting a customer deletes their runs.
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c1', 'c1@example.com', ?)").run(new Date().toISOString());
const queue = sql.prepare("INSERT INTO automation_runs (id, rule_id, event_id, event_json, candidate_id, next_at, created_at) VALUES (?, ?, ?, '{}', ?, ?, ?)");
queue.run('u1', webhook.id, 'match.approved:m1', 'c1', new Date().toISOString(), new Date().toISOString());
queue.run('u2', first.id, 'enquiry.created:e1', null, new Date().toISOString(), new Date().toISOString());
await call('/api/staff/automations/' + webhook.id, { method: 'DELETE' });
await call('/api/staff/automations/' + webhook.id, { method: 'DELETE', headers: admin }, 403);
assert.deepEqual({ ...sql.prepare("SELECT status, note FROM automation_runs WHERE id = 'u1'").get() }, { status: 'failed', note: 'Rule deleted' });
assert.equal((await list()).rules.some((rule) => rule.id === webhook.id), false);
sql.prepare("DELETE FROM candidates WHERE id = 'c1'").run();
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE id = 'u1'").get().n, 0, 'a deleted customer takes their runs');
assert.match(await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8'), /'automation_runs'/, 'customer deletion clears runs explicitly too');

// 7. Every rule change is in the activity log, by rule id.
for (const action of ['Automation rule created', 'Automation rule changed', 'Automation rule deleted']) {
  assert(sql.prepare('SELECT COUNT(*) AS n FROM staff_activity WHERE action = ?').get(action).n >= 1, action);
}
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Automation rule%' AND subject_id = ?").get(first.id).n, 2);
console.log('Passed: automation rules (owners only, test mode first, staff-only email, public https webhooks, stale save refused, no backfill, delete, activity).');

// Part 2: the engine, driven the way production drives it (the 5-minute cron) with fetch stubbed per address.
const { createHmac } = await import('node:crypto');
const calls = [];
const answers = new Map();
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  calls.push({ url, init });
  return (answers.get(url) || (() => new Response('{}', { status: 200 })))(init);
};
const sent = (url) => calls.filter((item) => item.url === url);
// Workers Free allows 50 subrequests (D1 calls and fetches) per invocation: every tick must stay within them.
const TICK_LIMIT = 50;
let lastTickCost = 0;
async function tick(cron = '*/5 * * * *', limit = TICK_LIMIT) {
  const waits = [];
  const [d1Before, fetchBefore] = [dbCalls, calls.length];
  await worker.scheduled({ cron }, env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  lastTickCost = dbCalls - d1Before + calls.length - fetchBefore;
  assert(lastTickCost <= limit, 'one tick made ' + lastTickCost + ' D1 calls and fetches; Workers Free allows ' + limit);
}
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const later = () => new Promise((resolve) => setTimeout(resolve, 5));
const runsOf = (ruleId) => sql.prepare('SELECT * FROM automation_runs WHERE rule_id = ? ORDER BY created_at, id').all(ruleId);
const enquiry = sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name) VALUES (?, 'secret.person@example.com', 'Secret message text', ?, 'Secret Name')");
const body = (rule) => ({ name: rule.name, step: rule.step, event: rule.event, filterField: rule.filterField, filterValue: rule.filterValue, action: rule.action, config: rule.config });
const edit = async (rule, patch) => (await change(rule.id, { ...body(rule), version: rule.version, ...patch })).rule;
sql.exec('DELETE FROM automation_rules; DELETE FROM automation_runs; DELETE FROM automation_state;');
env.AUTOMATION_SIGNING_SECRET = 's'.repeat(40);

// A. A new enquiry runs an enabled test-mode task rule once: "[Test] ..." for the owner. Older enquiries are never replayed.
enquiry.run('e-old', minutesAgo(60));
let taskR = (await create({ ...taskRule, config: { title: 'Reply to {event} {id}', assignee: 'mate@example.com', dueDays: 2 }, enabled: true })).rule;
await later();
enquiry.run('e-new', new Date().toISOString());
await tick();
let made = sql.prepare("SELECT title, assignee_email AS assignee, due_on AS due FROM staff_tasks WHERE created_by = 'automation'").all();
assert.deepEqual(made.map((task) => [task.title, task.assignee]), [['[Test] Reply to enquiry.created e-new', 'owner@example.com']]);
assert.deepEqual(runsOf(taskR.id).map((run) => [run.event_id, run.status]), [['enquiry.created:e-new', 'ok']], 'the older enquiry is not replayed');
assert(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Automation: created task'").get().n === 1);
taskR = await edit(taskR, { test: false });
await later();
enquiry.run('e-live', new Date().toISOString());
await tick();
made = sql.prepare("SELECT title, assignee_email AS assignee, due_on AS due FROM staff_tasks WHERE created_by = 'automation' ORDER BY created_at DESC LIMIT 1").get();
assert.deepEqual([made.title, made.assignee], ['Reply to enquiry.created e-live', 'mate@example.com'], 'test mode off: the real assignee');
assert.equal(made.due, new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
taskR = await edit(taskR, { enabled: false });

// B. A webhook gets ids only, signed with AUTOMATION_SIGNING_SECRET, never following a redirect.
const hookUrl = 'https://hooks.example.org/gradharbour';
let hookR = (await create({ name: 'Zap', step: 'enquiries', event: 'enquiry.created', action: 'webhook', config: { url: hookUrl }, enabled: true })).rule;
await later();
enquiry.run('e-hook', new Date().toISOString());
await tick();
assert.equal(sent(hookUrl).length, 1);
const delivery = sent(hookUrl)[0].init;
const raw = delivery.body;
const headers = new Headers(delivery.headers);
assert.doesNotMatch(raw, /secret|reply_email|message|customer_name/i, 'no personal data in a webhook');
assert.equal(headers.get('x-gradharbour-signature'), 'sha256=' + createHmac('sha256', env.AUTOMATION_SIGNING_SECRET).update(raw).digest('hex'));
assert.equal(headers.get('x-gradharbour-event'), 'enquiry.created');
assert.equal(headers.get('x-gradharbour-delivery'), runsOf(hookR.id)[0].id);
assert.equal(delivery.redirect, 'manual');
const payload = JSON.parse(raw);
assert.deepEqual([payload.id, payload.type, payload.step, payload.test, payload.data.id], ['enquiry.created:e-hook', 'enquiry.created', 'enquiries', true, 'e-hook']);

// C. A redirect is a failed attempt: retried after 5 minutes, then 15, 60 and 360, and failed after the fifth.
answers.set(hookUrl, () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example.org/' } }));
await later();
enquiry.run('e-302', new Date().toISOString());
await tick();
let redirected = runsOf(hookR.id).find((run) => run.event_id === 'enquiry.created:e-302');
assert.deepEqual([redirected.status, redirected.attempts], ['queued', 1]);
assert(Math.abs(Date.parse(redirected.next_at) - Date.now() - 5 * 60000) < 20000, 'next try in 5 minutes');
assert.match(redirected.note, /302/);
for (let attempt = 2; attempt <= 5; attempt += 1) {
  sql.prepare('UPDATE automation_runs SET next_at = ? WHERE id = ?').run(minutesAgo(1), redirected.id);
  await tick();
}
redirected = runsOf(hookR.id).find((run) => run.event_id === 'enquiry.created:e-302');
assert.deepEqual([redirected.status, redirected.attempts], ['failed', 5]);
assert(redirected.done_at);
answers.delete(hookUrl);

// D. A run uses the rule as it is when it runs; a run whose rule is gone fails "Rule deleted".
const queueRun = sql.prepare("INSERT INTO automation_runs (id, rule_id, event_id, event_json, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?)");
const madeUp = (id) => JSON.stringify({ id, type: 'enquiry.created', at: new Date().toISOString(), step: 'enquiries', test: false, data: { id: 'x' } });
queueRun.run('q-edit', hookR.id, 'enquiry.created:q-edit', madeUp('enquiry.created:q-edit'), minutesAgo(1), minutesAgo(1));
const hookUrl2 = 'https://hooks.example.org/edited';
hookR = await edit(hookR, { config: { url: hookUrl2 } });
await tick();
assert.equal(sent(hookUrl2).length, 1, 'the edited address is used');
queueRun.run('q-gone', 'rgone0000000000000000', 'enquiry.created:q-gone', madeUp('enquiry.created:q-gone'), minutesAgo(1), minutesAgo(1));
await tick();
assert.deepEqual({ ...sql.prepare("SELECT status, note FROM automation_runs WHERE id = 'q-gone'").get() }, { status: 'failed', note: 'Rule deleted' });

// E. Two ticks at once never run one action twice.
answers.set(hookUrl2, () => new Promise((resolve) => setTimeout(() => resolve(new Response('{}', { status: 200 })), 150)));
queueRun.run('q-race', hookR.id, 'enquiry.created:q-race', madeUp('enquiry.created:q-race'), minutesAgo(1), minutesAgo(1));
const before = sent(hookUrl2).length;
// Two overlapping ticks share the counters, so each one's count includes the other's calls: check them as a pair.
await Promise.all([tick(undefined, 2 * TICK_LIMIT), tick(undefined, 2 * TICK_LIMIT)]);
assert.equal(sent(hookUrl2).length - before, 1, 'one delivery for two overlapping ticks');
answers.delete(hookUrl2);

// F. A burst is spread over ticks within the per-invocation limit: each event runs once, none is lost.
await later();
const burstAt = Date.now();
for (let i = 0; i < 60; i += 1) enquiry.run('b' + String(i).padStart(2, '0'), new Date(burstAt + i).toISOString());
const done = () => sql.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE rule_id = ? AND event_id LIKE 'enquiry.created:b%' AND status = 'ok'").get(hookR.id).n;
const burstSent = sent(hookUrl2).length;
let burstTicks = 0;
for (let last = -1; done() < 60 && burstTicks < 20; burstTicks += 1) {
  await tick();
  assert(done() > last, 'every tick makes progress');
  last = done();
}
assert.equal(done(), 60, 'all 60 ran');
assert(burstTicks >= 2 && burstTicks <= 10, 'spread over ' + burstTicks + ' ticks');
assert.equal(sent(hookUrl2).length - burstSent, 60, 'each event delivered once');
assert.equal(sql.prepare("SELECT COUNT(DISTINCT event_id) AS n FROM automation_runs WHERE event_id LIKE 'enquiry.created:b%'").get().n, 60);
hookR = await edit(hookR, { enabled: false });

// QA 23 Dec 2026 (F10): 150 enquiries with exactly the same time (only a bulk write makes that) never block the ones after them. The
// first 100 run, the rest of that one moment is left out and written to the log.
const sameR = (await create({ name: 'Same time', step: 'enquiries', event: 'enquiry.created', action: 'task', config: { title: 'Same {id}', assignee: 'owner@example.com' }, enabled: true })).rule;
await later();
const sameAt = new Date().toISOString();
for (let i = 0; i < 150; i += 1) enquiry.run('same' + String(i).padStart(3, '0'), sameAt);
const realError = console.error;
const logged = [];
console.error = (...words) => logged.push(words.join(' '));
await tick();
await later();
enquiry.run('after-same', new Date().toISOString());
for (let i = 0; i < 20; i += 1) await tick();
console.error = realError;
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE rule_id = ? AND event_id = 'enquiry.created:after-same'").get(sameR.id).n, 1, 'the later enquiry still runs');
assert(logged.some((line) => /enquiry\.created/.test(line)), 'the log names the event');
await edit(sameR, { enabled: false });
sql.exec("DELETE FROM public_enquiries WHERE id LIKE 'same%'");

// F2. Every event type with a rule at once: the scan also stays within the limit, and every type is read within a few ticks.
const everyType = [];
for (const [event, spec] of Object.entries((await list()).events)) {
  everyType.push((await create({ name: 'Every ' + event, step: spec.step === '*' ? 'enquiries' : spec.step, event, action: 'task', config: { title: 'Every {id}', assignee: 'owner@example.com' }, enabled: true })).rule);
}
for (let i = 0; i < 6; i += 1) await tick();
const unread = Object.keys((await list()).events).filter((event) => event !== 'step.stuck'
  && !sql.prepare('SELECT 1 FROM automation_state WHERE key = ?').get('cursor:' + event));
assert.deepEqual(unread, [], 'every event type got its cursor');
// With every cursor set, a scan reads only some types a tick; the types read last still come round within a few ticks.
await later();
const lateAt = new Date().toISOString();
sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, dedupe, not_before, created_at, attempts, error, done_at) VALUES ('j-every', 'mail', 'form-alert', 'x', 'd-every', ?1, ?1, 5, 'bridge answered 500', ?1)").run(lateAt);
const asked = sql.prepare("INSERT INTO scrape_requests (id, kind, value, state, asked_by, asked_at, done_at) VALUES (?, ?, 'x', ?, 'owner@example.com', ?, ?)");
asked.run(901, 'search', 'done', lateAt, lateAt);
asked.run(902, 'employer', 'failed', lateAt, lateAt);
asked.run(903, 'search', 'waiting', lateAt, null);
for (let i = 0; i < 6; i += 1) await tick();
const ranFor = (event, id) => sql.prepare('SELECT COUNT(*) AS n FROM automation_runs WHERE rule_id = ? AND event_id = ?').get(everyType.find((rule) => rule.event === event).id, event + ':' + id).n;
assert.equal(ranFor('mail.failed', 'j-every'), 1, 'a type read late in the order is still read');
assert.deepEqual([901, 902, 903].map((id) => ranFor('scrape.finished', id + '@' + lateAt)), [1, 1, 0], 'a request to Scrape Studio that ended is an event, one that waits is none');
{
  // The same request, done again on its next day, is a new event.
  const again = new Date(Date.parse(lateAt) + 1).toISOString();
  sql.prepare('UPDATE scrape_requests SET done_at = ? WHERE id = 901').run(again);
  for (let i = 0; i < 6; i += 1) await tick();
  assert.equal(ranFor('scrape.finished', '901@' + again), 1);
}
for (const rule of everyType) await edit(rule, { enabled: false });

// G. Email goes through Resend to team members only; without Resend the run fails.
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c-s', 'customer.s@example.com', ?)").run(minutesAgo(10));
const support = sql.prepare("INSERT INTO support_messages (id, candidate_id, message, created_at) VALUES (?, 'c-s', 'Private question', ?)");
let mailR = (await create({ ...emailRule, enabled: true })).rule;
await later();
support.run('s1', new Date().toISOString());
await tick();
assert.deepEqual([runsOf(mailR.id)[0].status, runsOf(mailR.id)[0].note], ['failed', 'Email needs Resend']);
assert.equal(runsOf(mailR.id)[0].candidate_id, 'c-s', 'the run keeps the customer id so deleting them deletes it');
env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30);
mailR = await edit(mailR, { test: false });
await later();
support.run('s2', new Date().toISOString());
await tick();
const mail = sent('https://api.resend.com/emails');
assert.equal(mail.length, 1);
const letter = JSON.parse(mail[0].init.body);
assert.deepEqual(letter.to, ['mate@example.com']);
assert.match(letter.from, /^GradHarbour <noreply@/);
assert.doesNotMatch(mail[0].init.body, /Private question|customer\.s@example\.com/);
// G2. At most 50 automation emails a UTC day (one sent above + 48 here + one more = 50), so automations never use up the Resend quota that sign-in codes need.
const dayFill = sql.prepare("INSERT INTO automation_runs (id, rule_id, event_id, event_json, status, attempts, next_at, note, created_at, done_at) VALUES (?, 'rfill', ?, '{}', 'ok', 1, ?, 'Email sent to 1 person', ?, ?)");
const nowIso = new Date().toISOString();
for (let i = 0; i < 48; i += 1) dayFill.run('fill-' + i, 'fill:' + i, nowIso, nowIso, nowIso);
await later();
support.run('s3', new Date().toISOString());
await tick();
assert.equal(sent('https://api.resend.com/emails').length, 2, 'the 50th email of the day still goes');
await later();
support.run('s4', new Date().toISOString());
await tick();
assert.equal(sent('https://api.resend.com/emails').length, 2, 'the 51st is not sent');
const capped = runsOf(mailR.id).find((run) => run.event_id.endsWith(':s4'));
assert.deepEqual([capped.status, capped.note], ['failed', 'Daily limit of 50 automation emails reached']);
sql.prepare("DELETE FROM automation_runs WHERE rule_id = 'rfill'").run();
mailR = await edit(mailR, { enabled: false });

// H. step.stuck fires once when a step turns red, not on every scan while it stays red.
const stuckR = (await create({ name: 'Enquiries stuck', step: 'enquiries', event: 'step.stuck', action: 'task', config: { title: '{step} is stuck', assignee: 'owner@example.com' }, enabled: true })).rule;
enquiry.run('e-stuck', minutesAgo(72 * 60));
// The lights are looked at once an hour (24 Dec 2026): before that they were read on every check. The next look starts when the stamp is an hour old.
const nextLook = () => sql.prepare("UPDATE automation_state SET value = ? WHERE key = 'stuck_at'").run(minutesAgo(61));
nextLook(); // an earlier rule of this check already looked
await tick();
assert.equal(runsOf(stuckR.id).length, 1);
assert.match(runsOf(stuckR.id)[0].event_id, /^step\.stuck:enquiries:/);
sql.prepare("UPDATE automation_state SET value = 'green' WHERE key = 'light:enquiries'").run();
await tick();
assert.equal(runsOf(stuckR.id).length, 1, 'no second look within the hour');
sql.prepare("UPDATE automation_state SET value = 'red' WHERE key = 'light:enquiries'").run();
nextLook();
await tick();
assert.equal(runsOf(stuckR.id).length, 1, 'still red: no second event');
assert(sql.prepare("SELECT value FROM automation_state WHERE key = 'stuck_at'").get().value > minutesAgo(2), 'and it did look');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = '[Test] Website enquiries is stuck'").get().n, 1);

// I. mail.failed counts final failures only.
const failedR = (await create({ name: 'Mail failed', step: 'mail', event: 'mail.failed', action: 'task', config: { title: 'Mail {id} failed', assignee: 'owner@example.com' }, enabled: true })).rule;
await later();
const job = sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, dedupe, not_before, created_at, attempts, error, done_at) VALUES (?, 'mail', 'form-alert', 'e-new', ?, ?, ?, 2, 'bridge answered 500', ?)");
job.run('j-retry', 'd-retry', new Date().toISOString(), new Date().toISOString(), null);
job.run('j-final', 'd-final', new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
// A customer email counts from its last try on (SERVICE_MAIL_TRIES, customer-links.mjs), not from the first refusal.
assert.match(await readFile(new URL('./customer-links.mjs', import.meta.url), 'utf8'), /const SERVICE_MAIL_TRIES = 5;/, 'the number written into the event');
const refusedMail = sql.prepare("INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, details) VALUES (?, 'system', 'mailer', 'mailer', 'Email not sent: weekly', ?, ?, ?)");
for (const [mailId, attempt] of [['m-once', 1], ['m-last', 5]]) {
  const when = new Date().toISOString();
  refusedMail.run('T' + when.slice(2, 10).replaceAll('-', '') + '-' + mailId, mailId, when, JSON.stringify({ reason: 'refused', attempt, sender: 'resend' }));
}
await tick();
assert.deepEqual(runsOf(failedR.id).map((run) => run.event_id).sort(), ['mail.failed:j-final', 'mail.failed:m-last']);

// J. "Run test" queues and runs one made-up test event at once; admins may run it.
const testHook = 'https://hooks.example.org/test';
const tested = (await create({ name: 'Test me', step: 'matches', event: 'match.approved', action: 'webhook', config: { url: testHook } })).rule;
const trial = await call('/api/staff/automations/' + tested.id + '/test', { method: 'POST', data: {}, headers: admin });
assert.equal(trial.run.status, 'ok');
assert.match(trial.run.eventId, /^test:/);
assert.equal(JSON.parse(sent(testHook)[0].init.body).test, true);
assert.equal((await call('/api/staff/automations/' + tested.id + '/runs', { headers: admin })).runs.length, 1);

// K. The 5-minute cron never starts the weekly run; the weekly cron never runs automations.
sql.prepare("INSERT INTO service_control (key, value) VALUES ('last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ at: '2026-12-01T08:00:00.000Z' }));
await tick();
assert.equal(JSON.parse(sql.prepare("SELECT value FROM service_control WHERE key = 'last_run'").get().value).at, '2026-12-01T08:00:00.000Z');

// L. Runs older than 90 days are cleared once a day.
queueRun.run('q-old', stuckR.id, 'step.stuck:old', madeUp('step.stuck:old'), minutesAgo(91 * 1440), minutesAgo(91 * 1440));
sql.prepare("UPDATE automation_runs SET status = 'ok', done_at = created_at WHERE id = 'q-old'").run();
sql.prepare("UPDATE automation_state SET value = '2000-01-01' WHERE key = 'cleanup_day'").run();
await tick();
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE id = 'q-old'").get().n, 0);
// M. An application recorded hours after it was sent (the engine dates it by when it was sent) still fires application.sent.
const appR = (await create({ name: 'Sent', step: 'applications', event: 'application.sent', action: 'task', config: { title: 'Sent {id}', assignee: 'owner@example.com' }, enabled: true })).rule;
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c-a', 'customer.a@example.com', ?)").run(minutesAgo(600));
const match = sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, 'c-a', 'Co', 'Role', 'Dublin', 'https://jobs.example.org/1', '', 'approved', ?, ?)");
const applicationRow = sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES (?, ?, 'submitted', '', '', ?, ?)");
// Every way of recording an application writes the row and its activity in one batch (staff.mjs, application-jobs.mjs).
const recorded = sql.prepare("INSERT INTO staff_activity (actor_id, actor_email, action, subject_id, candidate_id, occurred_at) VALUES ('s', 'owner@example.com', 'Application recorded', ?, 'c-a', ?)");
const application = { run(id, matchId, sentAt, recordedAt) { applicationRow.run(id, matchId, sentAt, recordedAt); recorded.run(id, recordedAt); } };
match.run('m-old', minutesAgo(500), minutesAgo(500));
application.run('a-old', 'm-old', minutesAgo(400), minutesAgo(400));
await tick();
await later();
match.run('m-new', minutesAgo(30), minutesAgo(30));
application.run('a-new', 'm-new', new Date().toISOString(), new Date().toISOString());
await tick();
await later();
match.run('m-late', minutesAgo(300), minutesAgo(300));
application.run('a-late', 'm-late', minutesAgo(180), new Date().toISOString());
await tick();
assert.deepEqual(runsOf(appR.id).map((run) => run.event_id).sort(), ['application.sent:a-late', 'application.sent:a-new'], 'the late-recorded application fires');
// A later change of an application is not a new application: not of one recorded before the rule, nor of one that already ran (F1).
await later();
sql.prepare("UPDATE applications SET status = 'rejected', updated_at = ? WHERE id IN ('a-old', 'a-new')").run(new Date().toISOString());
await tick();
assert.deepEqual(runsOf(appR.id).map((run) => run.event_id).sort(), ['application.sent:a-late', 'application.sent:a-new'],
  'an old application edited after the rule was turned on makes no run');
// The read runs every five minutes: it goes through the activity since the cursor's day, never through every application or a customer's
// whole activity log (D1 Free allows 5 million rows a day for the whole site).
const askedFor = [];
const prepare = DB.prepare;
DB.prepare = (query) => { askedFor.push(query); return prepare(query); };
await tick();
DB.prepare = prepare;
const sentQuery = askedFor.find((query) => query.includes('Application submitted by the engine'));
const sentPlan = sql.prepare('EXPLAIN QUERY PLAN ' + sentQuery.replaceAll('?1', "'2026-12-23T08:00:00.000Z'")).all().map((row) => row.detail).join('; ');
assert.match(sentPlan, /SEARCH s USING INDEX staff_activity_tracking \(tracking_id>\?\)/, sentPlan);
assert.doesNotMatch(sentPlan, /SCAN/, sentPlan);
await edit(appR, { enabled: false });

// N. A task rule whose assignee has left the team fails and makes no task.
let leftR = (await create({ name: 'Left', step: 'support', event: 'support.created', action: 'task', config: { title: 'Q {id}', assignee: 'mate@example.com' }, enabled: true })).rule;
leftR = await edit(leftR, { test: false });
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: false } });
await tick();
await later();
support.run('s-left', new Date().toISOString());
// The team's own notices on a customer's dashboard are no questions, under the old and the new name of the tool.
for (const [id, text] of [['s-notice-old', 'Apply Desk: we need a document'], ['s-notice-new', 'ApplyJet: we need a document']]) {
  support.run(id, new Date().toISOString());
  sql.prepare('UPDATE support_messages SET message = ? WHERE id = ?').run(text, id);
}
await tick();
assert.deepEqual(runsOf(leftR.id).map((run) => [run.status, run.note]), [['failed', 'Assignee is no longer on the team']]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_tasks WHERE assignee_email = 'mate@example.com' AND title = 'Q s-left'").get().n, 0);
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });
await edit(leftR, { enabled: false });

// O. A task made for a failed email queues no assignment email, so a broken mail bridge cannot feed itself.
env.GRADHARBOUR_BRIDGE_KEY = 'b'.repeat(40);
let loopR = await edit(failedR, { config: { title: 'Mail {id} failed', assignee: 'mate@example.com' }, test: false });
await tick();
await later();
const loopAt = new Date().toISOString();
job.run('j-loop', 'd-loop', loopAt, loopAt, loopAt);
await tick();
const loopTask = sql.prepare("SELECT id FROM staff_tasks WHERE title = 'Mail j-loop failed'").get();
assert(loopTask, 'the task is made');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM crm_jobs WHERE topic = 'task-assigned' AND ref_id = ?").get(loopTask.id).n, 0);
loopR = await edit(loopR, { enabled: false });
delete env.GRADHARBOUR_BRIDGE_KEY;
// P. ApplyJet needs a person: an event with a reason filter, and the reminders run by the same 5-minute tick.
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c-ap', 'ap.customer@example.com', ?)").run(minutesAgo(10));
let apSeq = 0;
function apRole(state, reason, ageHours = 0) {
  const id = 'ap' + (++apSeq);
  const when = new Date(Date.now() - ageHours * 3600000).toISOString();
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, 'c-ap', 'Acme', 'Analyst', 'Dublin', ?, '', ?)").run(id, 'https://example.com/' + id, when);
  sql.prepare('INSERT INTO applydesk_queue (match_id, candidate_id, state, reason, state_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'c-ap', state, reason, when, when);
  return id;
}
const needsEvent = (await list()).events['applydesk.needs_person'];
assert.deepEqual(needsEvent, { step: 'applications', fields: ['reason'], label: 'ApplyJet needs a person' });
let apRule = (await create({ name: 'Captcha watch', step: 'applications', event: 'applydesk.needs_person', filterField: 'reason', filterValue: 'captcha', action: 'task',
  config: { title: 'Captcha {id}', assignee: 'owner@example.com' }, enabled: true, test: false })).rule;
await tick();
await later();
const apCaptcha = apRole('needs-person', 'captcha');
const apCode = apRole('needs-person', 'code');
const apWaiting = apRole('ready-to-apply', null);
await tick();
assert.deepEqual(runsOf(apRule.id).map((run) => run.status), ['ok'], 'only the captcha item starts the rule');
assert.match(runsOf(apRule.id)[0].event_id, new RegExp('^applydesk\\.needs_person:' + apCaptcha + '@'));
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_tasks WHERE title LIKE '%Captcha ap%'").get().n, 1);
await tick();
assert.equal(runsOf(apRule.id).length, 1, 'read once');
// Moving to needs-person later is a new event (the trigger stamps needs_person_at).
await later();
sql.prepare("UPDATE applydesk_queue SET state = 'needs-person', reason = 'captcha', state_at = ? WHERE match_id = ?").run(new Date().toISOString(), apWaiting);
await tick();
assert.equal(runsOf(apRule.id).length, 2, 'entering needs-person later fires too');
apRule = await edit(apRule, { enabled: false });
// The tick runs the reminders: a customer who has not answered for a day is asked once more, once, within the tick's call limit. (The team's own
// reminder comes in the support hours only, so check-applydesk-autopilot.mjs proves it with a clock of its own.)
const apDay = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('c-ap', 'active', 1, '', '{}', ?)").run(minutesAgo(10));
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES ('svc-ap', 'c-ap', 'application-support', ?1, ?2, 'o', ?3, 'o', ?3)`).run(apDay(-1), apDay(30), minutesAgo(10));
sql.exec('DELETE FROM applydesk_queue');
apRole('waiting-customer', 'account', 25);
const apMailBefore = sent('https://api.resend.com/emails').length;
await tick();
await tick();
const apMail = sent('https://api.resend.com/emails').slice(apMailBefore).map((item) => JSON.parse(item.init.body)).filter((letter) => /Acme/.test(letter.subject));
assert.equal(apMail.length, 1, 'the tick sends the reminder once');
assert.deepEqual(apMail[0].to, ['ap.customer@example.com']);
sql.exec('DELETE FROM applydesk_queue');

// Q. A busy tick (a rule on every event type) still runs the ApplyJet reminders, within the call limit.
let busy = [];
for (const rule of (await list()).rules.filter((item) => item.name.startsWith('Every '))) busy.push(await edit(rule, { enabled: true }));
apRole('waiting-customer', 'account', 26);
const busyBefore = sent('https://api.resend.com/emails').length;
for (let i = 0; i < 3; i += 1) await tick();
assert.equal(sent('https://api.resend.com/emails').slice(busyBefore).map((item) => JSON.parse(item.init.body)).filter((letter) => /Acme/.test(letter.subject)).length, 1, 'reminders run on a busy tick');
for (const rule of busy) await edit(rule, { enabled: false });
sql.exec('DELETE FROM applydesk_queue');

// QA 17 Dec 2026 (G15): a step that fails does not stop the others and is recorded (job 'automation-steps', step names only), and
// every tick that finishes stamps the heartbeat the self-check watches.
const realPrepare = DB.prepare;
DB.prepare = (query) => { if (/FROM service_mail m JOIN candidates c/.test(query)) throw new Error('customer mail broke'); return realPrepare(query); };
const quietError = console.error;
console.error = () => {};
const stepsBefore = sql.prepare("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'automation-steps'").get().n;
const beforeTick = new Date().toISOString();
await tick();
console.error = quietError;
DB.prepare = realPrepare;
const stepRows = sql.prepare("SELECT status, detail FROM ops_runs WHERE job = 'automation-steps' ORDER BY started_at").all();
assert.equal(stepRows.length, stepsBefore + 1, 'one record for the tick');
assert.deepEqual([stepRows.at(-1).status, JSON.parse(stepRows.at(-1).detail)], ['failed', { steps: ['Customer email step'] }]);
const beat = sql.prepare("SELECT updated_at AS at FROM automation_state WHERE key = 'tick_done'").get();
assert(beat && beat.at >= beforeTick.slice(0, 16), 'the tick finished and stamped its heartbeat');
await tick();
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM ops_runs WHERE job = 'automation-steps'").get().n, stepsBefore + 1, 'a clean tick records nothing');

console.log('Passed: automation engine (no backfill, test mode, signed webhooks without personal data, redirects retried then failed, rule as it is now, overlapping ticks, bursts within 50 calls a tick, every event type read, staff-only Resend email, step.stuck once, final mail failures only, run test, cron split, 90-day clean-up, late-recorded applications, assignee left, no mail loop).');

// Part 3: keys for outside tools (spec 5.6). Owners make keys; a key is shown once and stored as SHA-256 only.
const { createHash } = await import('node:crypto');
const outside = (path, key, { method = 'GET', data } = {}) => worker.fetch(new Request(origin + path, { method, body: data ? JSON.stringify(data) : undefined,
  headers: { 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1), ...(key ? { authorization: 'Bearer ' + key } : {}), ...(data ? { 'content-type': 'application/json' } : {}) } }), env);
async function outsideCall(path, key, options = {}, status = 200) {
  const response = await outside(path, key, options);
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const makeKey = (data, headers = owner, status = 201) => call('/api/staff/automation-keys', { method: 'POST', data, headers }, status);
await makeKey({ name: 'Zapier', permissions: ['steps:read'] }, admin, 403);
await call('/api/staff/automation-keys', { headers: admin }, 403);
await makeKey({ name: 'Zapier', permissions: ['delete:all'] }, owner, 422);
await makeKey({ name: '', permissions: ['steps:read'] }, owner, 422);
for (const name of ['\u0000a', 'a\u0007b']) await makeKey({ name, permissions: ['steps:read'] }, owner, 422); // not a 503 (QA 23 Dec 2026, G8)
const full = await makeKey({ name: 'Zapier', permissions: ['steps:read', 'tasks:write'] });
assert.match(full.key, /^gau_[A-Za-z0-9_-]{43}$/);
assert.deepEqual([full.name, full.permissions], ['Zapier', ['steps:read', 'tasks:write']]);
await makeKey({ name: 'Zapier', permissions: ['steps:read'] }, owner, 422);
const stored = sql.prepare('SELECT key_hash FROM automation_keys WHERE id = ?').get(full.id).key_hash;
assert.notEqual(stored, full.key);
assert.equal(stored, createHash('sha256').update(full.key).digest('hex'));
const keyList = await call('/api/staff/automation-keys');
assert.equal(keyList.keys.length, 1);
assert(!JSON.stringify(keyList).includes(full.key) && !JSON.stringify(keyList).includes(stored), 'the list shows neither the key nor its hash');
const readOnly = await makeKey({ name: 'Dashboard', permissions: ['steps:read'] });
const writeOnly = await makeKey({ name: 'Form tool', permissions: ['tasks:write'] });

// Who may call: no key or a wrong key 401, a key without the permission 403.
for (const key of [null, 'gau_' + 'x'.repeat(43), 'gha_' + 'x'.repeat(43), 'nonsense']) {
  const response = await outside('/api/automation/steps', key);
  assert.equal(response.status, 401);
  assert.match(await response.text(), /Send a valid automation key\./);
}
const counts = await outsideCall('/api/automation/steps', full.key);
assert.equal(counts.steps.length, 15);
assert.equal(counts.steps.find((step) => step.id === 'enquiries').light, 'red');
await outsideCall('/api/automation/steps', readOnly.key);
await outsideCall('/api/automation/steps', writeOnly.key, {}, 403);
const task = (n, extra = {}) => ({ title: 'Follow up form ' + n, assignee: 'mate@example.com', recordKey: n.toString(16).padStart(32, '0'), ...extra });
assert.match(JSON.stringify(await outsideCall('/api/automation/tasks', readOnly.key, { method: 'POST', data: task(1) }, 403)), /This key may not do that\./);
await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { assignee: 'stranger@example.com' }) }, 422);
await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { recordKey: 'short' }) }, 422);
await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { title: '' }) }, 422);
await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { title: '\u0000a' }) }, 422);
await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { notes: 'a\u0000' }) }, 422);
await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { dueOn: '2026-13-40' }) }, 422);
await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { dueOn: '2026-02-30' }) }, 422);
await outsideCall('/api/automation/steps', full.key, { method: 'POST', data: {} }, 405);

// A record key makes a repeat safe: one task, the same id.
const made1 = await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1, { notes: 'From the form tool', dueOn: '2026-12-24' }) }, 201);
const again = await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(1) }, 200);
assert.equal(again.id, made1.id);
const keyTask = sql.prepare('SELECT title, assignee_email AS assignee, due_on AS due, created_by AS by FROM staff_tasks WHERE id = ?').get(made1.id);
assert.deepEqual({ ...keyTask }, { title: 'Follow up form 1', assignee: 'mate@example.com', due: '2026-12-24', by: 'key:Zapier' });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = 'Follow up form 1'").get().n, 1);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Automation: created task' AND actor_email = 'key:Zapier'").get().n, 1);

// 60 tasks an hour per key; the 61st waits. Another key has its own 60.
for (let n = 2; n <= 60; n += 1) await outsideCall('/api/automation/tasks', full.key, { method: 'POST', data: task(n) }, 201);
const tooMany = await outside('/api/automation/tasks', full.key, { method: 'POST', data: task(61) });
assert.equal(tooMany.status, 429);
assert.match(await tooMany.text(), /Too many tasks from this key; try again later\./);
await outsideCall('/api/automation/tasks', writeOnly.key, { method: 'POST', data: task(62) }, 201);

// Revoking a key stops it at once.
await call('/api/staff/automation-keys/' + full.id, { method: 'DELETE', headers: admin }, 403);
await call('/api/staff/automation-keys/' + full.id, { method: 'DELETE' });
await outsideCall('/api/automation/steps', full.key, {}, 401);
assert((await call('/api/staff/automation-keys')).keys.find((key) => key.id === full.id).revokedAt);
for (const action of ['Automation key created', 'Automation key revoked']) assert(sql.prepare('SELECT COUNT(*) AS n FROM staff_activity WHERE action = ?').get(action).n >= 1, action);
console.log('Passed: automation keys (owner only, shown once and stored hashed, 401 and 403, staff-only assignee, safe repeats, 60 tasks an hour, revoke).');
