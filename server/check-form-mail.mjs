import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// The emails about website forms and calls without the company Gmail bridge (docs/CRM.md): the alert to the team, the visitor's receipt,
// a booking's confirmation, reminder, new time and cancellation. They wait in crm_jobs and the 5-minute job sends them through Resend.
// Until 30 Dec 2026 they were queued only while the bridge was on, so on a site without it nobody ever got one.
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
    if (prepared.columns().length) { const results = prepared.all(...this.args); return { success: true, results, meta: { changes: results.length } }; }
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  run() { return this.all(); }
}
let calls = 0;
const counted = (statement) => ({ statement, bind: (...args) => counted(statement.bind(...args)), first: () => { calls += 1; return statement.first(); },
  all: () => { calls += 1; return statement.all(); }, run: () => { calls += 1; return statement.run(); } });
const DB = { prepare: (query) => counted(new Statement(query)), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.statement.all()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const RESEND = 're_' + 'k'.repeat(30);
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com,second@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32),
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com', GRADHARBOUR_RESEND_KEY: RESEND };
const origin = 'https://gradharbour.example';
const owner = { 'oai-authenticated-user-id': 'owner', 'oai-authenticated-user-email': 'owner@example.com' };

// Resend, as it answers this check: accepted, or with what "refuse" says.
const sent = [];
let refuse = null;
globalThis.fetch = async (url, options = {}) => {
  assert.equal(String(url), 'https://api.resend.com/emails', 'no other address is called: ' + url);
  assert.equal(options.headers.authorization, 'Bearer ' + RESEND);
  assert.equal(options.redirect, 'manual');
  const mail = { ...JSON.parse(options.body), key: options.headers['idempotency-key'] };
  const answer = refuse?.(mail);
  if (answer === 'lost') { sent.push(mail); throw new TypeError('network'); }
  if (answer) return Response.json({ name: answer.name }, { status: answer.status });
  sent.push(mail);
  return Response.json({ id: 'mail-' + sent.length });
};
let ip = 1;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '198.51.100.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const body = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(body));
  return body;
}
// One run of the 5-minute job: the emails it sent.
async function tick() {
  const before = sent.length, waits = [], warn = console.warn;
  calls = 0;
  console.warn = () => {};
  try {
    await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => waits.push(promise) });
    await Promise.all(waits);
  } finally { console.warn = warn; }
  assert.ok(calls <= 45, 'the 5-minute job used ' + calls + ' database calls');
  return sent.slice(before);
}
const jobs = (where = '1') => sql.prepare(`SELECT id, kind, topic, ref_id AS refId, dedupe, not_before AS notBefore, attempts, done_at AS doneAt, error, lease_id AS lease FROM crm_jobs WHERE ${where} ORDER BY created_at, id`).all();
const due = () => sql.exec("UPDATE crm_jobs SET not_before = '" + new Date(Date.now() - 1000).toISOString() + "' WHERE done_at IS NULL");
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
let person = 0;
async function contact(fields = {}) {
  person += 1;
  const email = 'visitor' + person + '@example.net';
  await call('/api/contact', { method: 'POST', data: { name: 'Vera Visitor', email, message: 'Hello, I would like help with my CV, question ' + person + '.', elapsedMs: 30000, ...fields } }, 201);
  return email;
}

// 1. A message on the website: the owners get the alert, the visitor the receipt. Both once.
await tick();
assert.deepEqual(sent, []);
const visitor = await contact();
let mails = await tick();
assert.equal(mails.length, 2, 'one alert and one receipt');
const receipt = mails.find((mail) => mail.to.includes(visitor)), alert = mails.find((mail) => mail !== receipt);
assert.deepEqual([alert.to, alert.reply_to, alert.from], [['owner@example.com', 'second@example.com'], visitor, 'GradHarbour <noreply@gradharbour.com>']);
assert.match(alert.subject, /^New .*: Vera Visitor$/);
assert.match(alert.text, /question 1\.[\s\S]*Open in Operations: https:\/\/gradharbour\.com\/staff#messages/);
assert.deepEqual([receipt.to, receipt.reply_to, receipt.subject], [[visitor], 'gradharbour@example.com', 'We received your GradHarbour enquiry']);
assert.match(receipt.text, /^Hi Vera,/);
assert.equal(new Set(mails.map((mail) => mail.key)).size, 2);
assert.ok(mails.every((mail) => /^form-(alert|receipt):[0-9a-f-]{32,36}$/.test(mail.key)), 'the key that keeps a retry from sending twice');
assert.deepEqual(jobs('done_at IS NULL OR error IS NOT NULL OR lease_id IS NOT NULL'), []);
assert.deepEqual(await tick(), [], 'nothing is sent twice');

// 2. A booked call: a confirmation with a calendar file, no Google Calendar event, and a reminder a day before.
const slots = await call('/api/intro-call/slots');
assert.deepEqual([slots.confirmation, slots.meet, slots.changes], ['email', false, 'email'], 'the page promises what is sent');
const [first, second] = slots.days.at(-1).slots.map((slot) => slot.startsAt);
const book = (startsAt, email) => call('/api/intro-call', { method: 'POST', data: { name: 'Gus Guest', email, consent: true, elapsedMs: 30000, startsAt } }, 201);
const booked = await book(first, 'guest@example.net');
assert.deepEqual(jobs(`ref_id = '${booked.id}'`).map((job) => job.topic).sort(), ['booking-confirmation', 'booking-reminder'], 'no calendar job without the bridge');
mails = await tick();
const confirmation = mails.find((mail) => mail.to.includes('guest@example.net') && /is booked$/.test(mail.subject));
assert.match(confirmation.text, /Where: Online\. We will email you the Google Meet link before the call\.[\s\S]*https:\/\/gradharbour\.com\/book-call\?manage=/);
assert.equal(confirmation.attachments.length, 1);
assert.equal(confirmation.attachments[0].filename, 'gradharbour-call.ics');
const ics = Buffer.from(confirmation.attachments[0].content, 'base64').toString('utf8');
assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.includes('DTSTART:' + first.replace(/[-:]/g, '').replace(/\.\d{3}/, '')));
assert.ok(!mails.some((mail) => /^Reminder/.test(mail.subject)), 'the reminder waits');
sql.prepare('UPDATE intro_calls SET starts_at = ? WHERE id = ?').run(new Date(Date.now() + 23.9 * 3600000).toISOString(), booked.id);
sql.prepare("UPDATE crm_jobs SET not_before = ?, dedupe = 'booking-reminder:' || ref_id || ':' || (SELECT starts_at FROM intro_calls WHERE id = ref_id) WHERE topic = 'booking-reminder'").run(ago(0.01));
assert.deepEqual((await tick()).map((mail) => [mail.to[0], mail.subject]), [['guest@example.net', 'Reminder: your GradHarbour intro call is tomorrow']]);

// The guest moves the call with the private link, then cancels it: an email for each.
const other = await book(second, 'mover@example.net');
await tick(); await tick();
const token = new URL(other.manage).searchParams.get('manage');
await call('/api/intro-call/manage', { method: 'POST', data: { token, action: 'move', startsAt: slots.days.at(-2).slots[0].startsAt } });
assert.deepEqual((await tick()).map((mail) => mail.subject), ['Your GradHarbour intro call has a new time']);
await call('/api/intro-call/manage', { method: 'POST', data: { token, action: 'cancel' } });
assert.deepEqual((await tick()).map((mail) => mail.subject), ['Your GradHarbour intro call is cancelled']);
sql.exec("DELETE FROM crm_jobs");

// 3. A refusal is tried again later, five times in all; then it counts as failed, for the alert in Operations.
const waitMinutes = (job) => Math.round((Date.parse(job.notBefore) - Date.now()) / 60000);
await contact();
sql.exec("DELETE FROM crm_jobs WHERE dedupe LIKE 'form-alert:%'");
refuse = () => ({ status: 500, name: 'application_error' });
for (let attempt = 1; attempt <= 5; attempt += 1) {
  assert.deepEqual(await tick(), []);
  const [job] = jobs();
  assert.deepEqual([job.attempts, job.error, job.lease, Boolean(job.doneAt)], [attempt, 'Resend answered 500 (application_error)', null, attempt === 5]);
  if (attempt < 5) { assert.equal(waitMinutes(job), attempt * 5); assert.deepEqual(await tick(), [], 'not before its time'); assert.equal(jobs()[0].attempts, attempt); }
  due();
}
refuse = null;
assert.deepEqual(await tick(), [], 'a failed email is not taken again');
const settings = await call('/api/staff/crm/settings', { headers: owner });
assert.deepEqual([settings.mail, settings.bridge.connected, settings.jobs.failed], ['resend', false, 1]);
assert.deepEqual(settings.problems.map(({ what, retrying }) => [what, retrying]), [['Customer receipt', false]]);
const alerts = (await call('/api/staff/alerts', { method: 'POST', headers: owner })).alerts;
assert.equal(alerts.find((item) => item.key === 'mail:failed')?.title, '1 email about a form or a call failed in 24 hours');
// The day's Resend emails are used up: hours, not minutes, until the next try.
sql.exec('DELETE FROM crm_jobs');
await contact();
refuse = () => ({ status: 429, name: 'daily_quota_exceeded' });
await tick();
assert.ok(jobs().every((job) => waitMinutes(job) === 180));
// A lost answer: the second try has the same key, and Resend says that it has that email already.
sql.exec('DELETE FROM crm_jobs');
await contact();
sql.exec("DELETE FROM crm_jobs WHERE dedupe LIKE 'form-alert:%'");
refuse = () => 'lost';
const [lost] = await tick();
assert.equal(jobs()[0].doneAt, null);
due();
refuse = (mail) => (mail.key === lost.key ? { status: 409, name: 'invalid_idempotent_request' } : null);
assert.deepEqual(await tick(), []);
assert.deepEqual([Boolean(jobs()[0].doneAt), jobs()[0].error], [true, null]);
refuse = null;

// 4. What is no longer true or too late does not go: a message that turned out to be spam, one that waited more than 2 days.
sql.exec('DELETE FROM crm_jobs');
await contact(); await contact();
sql.exec("UPDATE public_enquiries SET spam_status = 'spam' WHERE reply_email = 'visitor" + (person - 1) + "@example.net'");
sql.exec("UPDATE crm_jobs SET not_before = '" + ago(2.1) + "' WHERE ref_id = (SELECT id FROM public_enquiries WHERE reply_email = 'visitor" + person + "@example.net')");
assert.deepEqual(await tick(), []);
assert.equal(jobs('done_at IS NOT NULL AND error IS NULL').length, 2, 'the spam ones are closed');
// Once a day the late ones are closed and what is over for 30 days goes.
sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, dedupe, not_before, created_at, done_at) VALUES ('old', 'mail', 'form-alert', 'x', 'form-alert:old', ?1, ?1, ?1)").run(ago(31));
sql.exec("UPDATE automation_state SET value = '2020-01-01' WHERE key = 'cleanup_day'");
await tick();
assert.equal(jobs("error = 'Not sent within 2 days'").length, 2);
assert.deepEqual(jobs("id = 'old'"), []);

// 5. A flood of forms leaves room for log-in codes: 40 of these emails a day; a booking still gets its confirmation.
sql.exec('DELETE FROM crm_jobs');
const done = sql.prepare("INSERT INTO crm_jobs (id, kind, topic, ref_id, dedupe, not_before, created_at, done_at) VALUES (?1, 'mail', 'form-alert', 'x', 'form-alert:' || ?1, ?2, ?2, ?3)");
for (let i = 0; i < 40; i += 1) done.run('done-' + i, ago(1.5), new Date().toISOString());
await contact();
await book(slots.days.at(-3).slots[0].startsAt, 'late@example.net');
assert.deepEqual((await tick()).map((mail) => mail.to[0]), ['late@example.net']);
sql.prepare("UPDATE crm_jobs SET done_at = ? WHERE id LIKE 'done-%'").run(ago(1.5));
const freed = [...await tick(), ...await tick()];
assert.equal(freed.length, 3, 'the alert and receipt of the form, the alert of the booking');

// 6. With the bridge on, the company Gmail sends them and this job leaves them alone. With no sender at all nothing is queued.
sql.exec('DELETE FROM crm_jobs');
env.GRADHARBOUR_BRIDGE_KEY = 'b'.repeat(40);
await contact();
assert.deepEqual(await tick(), []);
assert.equal(jobs('done_at IS NULL').length, 2);
assert.equal((await call('/api/staff/crm/settings', { headers: owner })).mail, 'gmail');
delete env.GRADHARBOUR_BRIDGE_KEY;
sql.exec('DELETE FROM crm_jobs');
delete env.GRADHARBOUR_RESEND_KEY;
await contact();
assert.deepEqual(jobs(), []);
const none = await call('/api/intro-call/slots');
assert.deepEqual([none.confirmation, none.changes], ['none', 'none']);
assert.equal((await call('/api/staff/crm/settings', { headers: owner })).mail, null);

console.log('Passed: form alerts, receipts and booking emails go through Resend without the company Gmail bridge, once each, within the day\'s room, tried again when refused.');
