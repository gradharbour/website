import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Built-in automations (docs/superpowers/specs/2026-12-10-workflow-canvas-design.md, 5.2-5.7): owners make rules that listen
// for one step event and run one action (a staff task, an email to the team or a signed webhook). Admins see rules and run
// tests; bookings teammates see nothing. Events carry ids and categories only, and no action may reach a customer.
const sql = new DatabaseSync(':memory:');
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
const env = { DB, GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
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
await call('/api/staff/automations', { headers: bookingStaff }, 403);

// 3. What a rule may not do.
await refused({ ...taskRule, name: '' }, /Name: 1 to 80 characters/);
await refused({ ...taskRule, event: 'nope' }, /Choose an event\./);
await refused({ ...taskRule, step: 'support' }, /This event belongs to Website enquiries\./);
await refused({ ...taskRule, filterField: 'message', filterValue: 'x' }, /Filter: choose a field this event has\./);
await refused({ ...taskRule, action: 'sms' }, /Choose an action: task, email or webhook\./);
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
