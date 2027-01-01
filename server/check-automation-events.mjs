import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// Automations, company audit 16 Dec 2026 item 93 (server/automations.mjs). Rules for the events that are about our own work (a step
// turns red, a deletion request nears its deadline, an email failed for good), and a rule can make a customer email draft from
// a published library email template. That action only makes a draft in Emails to approve: an automation never emails a
// customer. Every tick stays within the 50 calls of Workers Free. Synthetic people and addresses only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5;
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let dbCalls = 0;
let inBatch = false;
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
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  dbCalls += 1;
  inBatch = true;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
  finally { inBatch = false; }
} };
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30) };
const one = (query, ...args) => sql.prepare(query).get(...args);
const iso = (minutesAgo = 0) => new Date(Date.now() - minutesAgo * 60000).toISOString();

// Resend, faked; fetches are counted with the database calls.
const resent = [];
let fetches = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url !== 'https://api.resend.com/emails') return realFetch(input, init);
  fetches += 1;
  resent.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ id: 'r' + resent.length }), { status: 200 });
};
const take = () => resent.splice(0);

let ip = 10;
const as = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = as('owner', 'owner@example.com');
const admin = as('mate', 'mate@example.com');
async function call(path, { method = 'GET', data, headers = owner } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return text ? JSON.parse(text) : {};
}
const TICK_LIMIT = 50;
async function tick() {
  const waits = [];
  const before = dbCalls + fetches;
  await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
  const cost = dbCalls + fetches - before;
  assert(cost <= TICK_LIMIT, 'one tick made ' + cost + ' D1 calls and fetches; Workers Free allows ' + TICK_LIMIT);
  return cost;
}
const runsOf = (id) => sql.prepare('SELECT * FROM automation_runs WHERE rule_id = ? ORDER BY created_at').all(id);
// The rules this check works with: made like any other, and on at once.
const RULES = {
  'red-step-email': { name: 'Any step turns red: email the owner', step: 'all-steps', event: 'step.stuck', action: 'email',
    config: { to: ['owner@example.com'], subject: 'A workflow step turned red: {step}', text: 'The step "{step}" turned red on the Workflow map. Open the map to see what is waiting.' } },
  'deletion-email': { name: 'Deletion request near its deadline: email the owner', step: 'sign-ups', event: 'deletion.due', action: 'email',
    config: { to: ['owner@example.com'], subject: 'A deletion request has waited 21 days', text: 'Finish it in Operations > Control > Older engine > Needs attention.' } },
  'mail-failed-task': { name: 'An email failed for good: task for the owner', step: 'mail', event: 'mail.failed', action: 'task', config: { title: 'An email failed for good ({id})', dueDays: 0, assignee: 'owner@example.com' } },
};
const starter = (key, headers = owner, status = 201) => call('/api/staff/automations', { method: 'POST', data: { ...RULES[key], enabled: true }, headers }, status);

await call('/api/account', { method: 'POST', headers: owner });
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });
take();

// ---------- 1. Rules about our own work ----------
let seen = await call('/api/staff/automations', { headers: admin });
assert.ok('deletion.due' in seen.events && seen.events['deletion.due'].step === 'sign-ups');
await starter('red-step-email', admin, 403);
const red = (await starter('red-step-email')).rule;
assert.deepEqual([red.step, red.event, red.action, red.enabled, red.test], ['all-steps', 'step.stuck', 'email', true, true], 'on at once, in test mode like every new rule');
assert.deepEqual(red.config.to, ['owner@example.com']);

// Any step that turns red: one email to the owner naming the step, once while it stays red.
sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name) VALUES ('e-old', 'old.enquiry@example.org', 'An old question', ?, 'Old Enquiry')").run(iso(72 * 60));
await tick();
let mail = take();
assert.equal(mail.length, 1, 'one email for the red step');
assert.deepEqual(mail[0].to, ['owner@example.com']);
assert.equal(mail[0].subject, '[Test] A workflow step turned red: Website enquiries');
assert.doesNotMatch(mail[0].text, /old\.enquiry@example\.org|An old question|Old Enquiry/, 'no personal data in the email');
await tick();
assert.equal(take().length, 0, 'still red: no second email');
// Rule checks still apply: "any step" is only for step.stuck.
const wrong = await worker.fetch(new Request(origin + '/api/staff/automations', { method: 'POST', headers: { origin, ...owner, 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Wrong', step: 'all-steps', event: 'enquiry.created', action: 'task', config: { title: 'x', assignee: 'owner@example.com' } }) }), env);
assert.equal(wrong.status, 422);

// A deletion request at day 21: one email to the owner (GDPR gives one month), naming no customer. Not before day 21.
const retention = await readFile(new URL('./retention.mjs', import.meta.url), 'utf8');
assert.match(retention, /deletionTaskDays: 21,/, 'the event day matches the owner task day');
const deletion = (await starter('deletion-email')).rule;
assert.deepEqual([deletion.step, deletion.event, deletion.enabled], ['sign-ups', 'deletion.due', true]);
sql.prepare("UPDATE automation_state SET value = ? WHERE key = 'cursor:deletion.due'").run(iso(60));
for (const [id, email, daysAgo] of [['c-del', 'leaving@example.com', 21.02], ['c-new', 'recent@example.com', 20]]) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, email, iso(60 * 24 * 30));
  sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run(id, iso(daysAgo * 24 * 60));
}
await tick();
mail = take().filter((item) => item.subject.includes('deletion'));
assert.equal(mail.length, 1, 'one email, for the request at day 21 only');
assert.equal(mail[0].subject, '[Test] A deletion request has waited 21 days');
assert.doesNotMatch(mail[0].text, /leaving@example\.com|c-del/);
assert.equal(runsOf(deletion.id).length, 1);
assert.match(runsOf(deletion.id)[0].event_id, /^deletion\.due:c-del@/);
await tick();
assert.equal(runsOf(deletion.id).length, 1, 'once per request');
// The email sends the owner to a place the menu has, the one retention.mjs names: "Application service > Deletion requests" never
// existed (QA 23 Dec 2026). A rule switched on before keeps the old place in its saved text; the email and the page show the right one.
const place = retention.match(/const DELETION_PLACE = '([^']+)';/)[1];
assert.ok(mail[0].text.includes('Finish it in ' + place + '.'), mail[0].text);
const oldText = 'A customer asked us to delete their account 21 days ago. GDPR gives one month. Finish it in Operations > Application service > Deletion requests.';
sql.prepare('UPDATE automation_rules SET config = ? WHERE id = ?').run(JSON.stringify({ ...deletion.config, text: oldText }), deletion.id);
seen = await call('/api/staff/automations');
assert.ok(seen.rules.find((rule) => rule.id === deletion.id).config.text.endsWith('Finish it in ' + place + '.'), 'the page shows the right place');
assert.equal((await call('/api/staff/automations/' + deletion.id + '/test', { method: 'POST', data: {} })).run.status, 'ok');
mail = take();
assert.equal(mail.length, 1);
assert.ok(mail[0].text.includes('Finish it in ' + place + '.'), mail[0].text);

// An email that failed for good: a task for the owner.
const failed = (await starter('mail-failed-task')).rule;
assert.equal(failed.action, 'task');
const test = await call('/api/staff/automations/' + failed.id + '/test', { method: 'POST', data: {}, headers: admin });
assert.equal(test.run.status, 'ok');
assert.equal(one("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = '[Test] An email failed for good (test)' AND assignee_email = 'owner@example.com'").n, 1);

// ---------- 2. Customer email drafts from approved templates ----------
const entry = sql.prepare(`INSERT INTO kb_entries (id, kind, topic, channel, subject, surfaces, title, answer, published, state, updated_by, updated_at)
  VALUES (?, 'template', 'greeting', ?, ?, ?, ?, ?, ?, ?, 'owner@example.com', ?)`);
const template = (id, { channel = 'email', subject = 'Welcome to GradHarbour', answer, state = 'published', title = 'Welcome' }) =>
  entry.run(id, channel, subject, JSON.stringify(['templates']), title, answer,
    state === 'draft' ? null : JSON.stringify({ kind: 'template', topic: 'greeting', channel, subject, surfaces: ['templates'], title, answer }), state, iso());
template('tpl-welcome', { answer: 'Hi {first_name},\n\nThanks for joining GradHarbour. Book your free intro call at {booking_link}.\n\nThe GradHarbour team' });
template('tpl-draft', { answer: 'Not published yet', state: 'draft' });
template('tpl-whatsapp', { channel: 'whatsapp', subject: '', answer: 'Hello on WhatsApp' });
template('tpl-linkedin', { title: 'Follow us', answer: 'Hi {first_name}, follow us at {linkedin}.' });
template('tpl-shout', { title: 'Shout', answer: 'Hi {first_name}, welcome aboard!' });
seen = await call('/api/staff/automations');
assert.deepEqual(seen.templates.map((item) => item.id).sort(), ['tpl-linkedin', 'tpl-shout', 'tpl-welcome'], 'only published email templates');
assert.ok(seen.customerEvents.includes('signup.created') && !seen.customerEvents.includes('enquiry.created'));
const draftRule = { name: 'Welcome draft', step: 'sign-ups', event: 'signup.created', action: 'customer-email', config: { template: 'tpl-welcome' } };
async function refused(data, text) {
  const response = await worker.fetch(new Request(origin + '/api/staff/automations', { method: 'POST', headers: { origin, ...owner, 'content-type': 'application/json' }, body: JSON.stringify(data) }), env);
  const body = await response.text();
  assert.equal(response.status, 422, body);
  assert.match(body, text);
}
await refused({ ...draftRule, step: 'enquiries', event: 'enquiry.created' }, /Customer email: choose an event about one customer\./);
for (const id of ['tpl-draft', 'tpl-whatsapp', 'nope', '']) await refused({ ...draftRule, config: { template: id } }, /Customer email: choose a published email template from the library\./);
await call('/api/staff/automations', { method: 'POST', data: draftRule, headers: admin }, 403);
let rule = (await call('/api/staff/automations', { method: 'POST', data: draftRule }, 201)).rule;
assert.deepEqual([rule.action, rule.config.audience, rule.config.template, rule.test], ['customer-email', 'customer', 'tpl-welcome', true]);
assert.equal(one('SELECT action FROM automation_rules WHERE id = ?', rule.id).action, 'email', 'stored as an email rule for the customer');

// Run test: a draft addressed to the owner, marked as a test. Nothing is sent.
let run = (await call('/api/staff/automations/' + rule.id + '/test', { method: 'POST', data: {}, headers: admin })).run;
assert.equal(run.status, 'ok', run.note);
let draft = one("SELECT * FROM mail_drafts WHERE kind = 'automation' ORDER BY created_at DESC LIMIT 1");
assert.equal(draft.to_email, 'owner@example.com');
assert.equal(draft.subject, '[Test] Welcome to GradHarbour');
assert.match(draft.note, /Made by the automation "Welcome draft" from the library template "Welcome", in test mode/);
assert.equal(take().length, 0, 'a draft is never sent by the automation');

// On, test mode off: a new sign-up gets a draft for them, filled from their profile and the live settings. Never sent.
rule = (await call('/api/staff/automations/' + rule.id, { method: 'PUT', data: { ...draftRule, version: rule.version, enabled: true, test: false } })).rule;
await new Promise((resolve) => setTimeout(resolve, 5));
sql.prepare("INSERT INTO candidates (id, email, created_at) VALUES ('c-sean', 'sean.new@example.com', ?)").run(iso());
sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('c-sean', 'Seán Murphy', 'Cork', '', '', '', '', ?)").run(iso());
await tick();
draft = one("SELECT * FROM mail_drafts WHERE kind = 'automation' AND candidate_id = 'c-sean'");
assert.ok(draft, 'a draft for the new customer');
assert.equal(draft.to_email, 'sean.new@example.com');
assert.equal(draft.state, 'draft');
assert.equal(draft.subject, 'Welcome to GradHarbour');
assert.equal(draft.body, 'Hi Seán,\n\nThanks for joining GradHarbour. Book your free intro call at ' + origin + '/book-call.\n\nThe GradHarbour team');
assert.equal(take().filter((item) => item.to[0] === 'sean.new@example.com').length, 0, 'the automation sent nothing to the customer');
await tick();
assert.equal(one("SELECT COUNT(*) AS n FROM mail_drafts WHERE candidate_id = 'c-sean' AND kind = 'automation'").n, 1, 'one draft per event');
// A team member approves it: only then is it sent.
await call('/api/staff/mail-drafts/' + draft.id, { method: 'POST', data: { action: 'send' } });
mail = take();
assert.equal(mail.length, 1);
assert.deepEqual(mail[0].to, ['sean.new@example.com']);

// A customer who asked for deletion, a template value that is not set, wording the email rules refuse: no draft, a plain note.
async function signup(id, templateId) {
  rule = (await call('/api/staff/automations/' + rule.id, { method: 'PUT', data: { ...draftRule, config: { template: templateId }, version: rule.version, enabled: true, test: false } })).rule;
  await new Promise((resolve) => setTimeout(resolve, 5));
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', iso());
  return id;
}
await signup('c-gone', 'tpl-welcome');
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-gone', ?)").run(iso());
await tick();
await signup('c-link', 'tpl-linkedin');
await tick();
await signup('c-shout', 'tpl-shout');
await tick();
const notes = Object.fromEntries(sql.prepare('SELECT candidate_id, status, note FROM automation_runs WHERE rule_id = ? AND candidate_id IN (\'c-gone\', \'c-link\', \'c-shout\')').all(rule.id)
  .map((row) => [row.candidate_id, row.status + ': ' + row.note]));
assert.deepEqual(notes, {
  'c-gone': 'failed: The account is churned or being deleted',
  'c-link': 'failed: The template has a placeholder with no value',
  'c-shout': 'failed: The template breaks the email rules: Take out the exclamation mark',
});
assert.equal(one("SELECT COUNT(*) AS n FROM mail_drafts WHERE candidate_id IN ('c-gone', 'c-link', 'c-shout')").n, 0);
// Somebody wrote to us and has left for now since: no draft for them either.
let answers = (await call('/api/staff/automations', { method: 'POST', data: { ...draftRule, name: 'Answer draft', step: 'support', event: 'support.created' } }, 201)).rule;
answers = (await call('/api/staff/automations/' + answers.id, { method: 'PUT', data: { ...draftRule, name: 'Answer draft', step: 'support', event: 'support.created', version: answers.version, enabled: true, test: false } })).rule;
await new Promise((resolve) => setTimeout(resolve, 5));
sql.prepare("INSERT INTO candidates (id, email, created_at, standing) VALUES ('c-left', 'c-left@example.com', '2026-01-02T10:00:00.000Z', 'churned')").run();
sql.prepare("INSERT INTO support_messages (id, candidate_id, message, created_at) VALUES ('m-left', 'c-left', 'Thank you.', ?)").run(iso());
await tick();
assert.deepEqual([one('SELECT note FROM automation_runs WHERE rule_id = ?', answers.id)?.note, one("SELECT COUNT(*) AS n FROM mail_drafts WHERE candidate_id = 'c-left'").n], ['The account is churned or being deleted', 0]);
await call('/api/staff/automations/' + answers.id, { method: 'PUT', data: { ...draftRule, name: 'Answer draft', step: 'support', event: 'support.created', version: answers.version, enabled: false, test: false } });

// A burst of sign-ups: every tick stays within 50 calls, and each one gets its draft within a few ticks.
rule = (await call('/api/staff/automations/' + rule.id, { method: 'PUT', data: { ...draftRule, version: rule.version, enabled: true, test: false } })).rule;
await new Promise((resolve) => setTimeout(resolve, 5));
for (let index = 0; index < 12; index++) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run('c-burst' + index, 'burst' + index + '@example.com', iso());
}
for (let index = 0; index < 8; index++) await tick();
assert.equal(one("SELECT COUNT(*) AS n FROM mail_drafts WHERE candidate_id LIKE 'c-burst%'").n, 12, 'every sign-up got its draft');
assert.equal(one("SELECT COUNT(*) AS n FROM automation_runs WHERE rule_id = ? AND candidate_id LIKE 'c-burst%' AND status <> 'ok'", rule.id).n, 0);
assert.equal(take().filter((item) => /burst/.test(item.to[0])).length, 0);

// The operating rule stays written down.
const operations = await readFile(new URL('../docs/OPERATIONS.md', import.meta.url), 'utf8');
assert.match(operations, /An automation never emails a customer/);
assert.match(operations, /Customer email draft/);

console.log('Passed automations (item 93): owner-only starter rules (any step turns red, deletion request at day 21, failed email task) on in test mode, once each; customer email drafts only from published library email templates, only for customer events, test drafts to the owner, never sent without a team member, refused for leaving customers, unset values and email rule breaks; every tick within 50 calls.');
