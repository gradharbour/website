import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// Customer emails (company audit 16 Dec 2026, items 25 and 31-37). Queued customer emails go out through the same
// sender as the log-in codes (Resend), every 5 minutes on the automations tick; each one sent or refused is logged; with
// no sender, or after the last try, the owner gets one task. New automated emails (application sent, employer updates,
// ends soon, funnel) are drafts that a team member approves; nothing is sent on its own. Synthetic people only.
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
const origin = 'https://gradharbour.example';
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const RESEND_KEY = 're_' + 'a'.repeat(30);

// Resend, faked: every email it is given, and addresses it refuses.
const resent = [];
const refuse = new Set();
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url !== 'https://api.resend.com/emails') return realFetch(input, init);
  const body = JSON.parse(init.body);
  if (refuse.has(body.to[0])) return new Response('{}', { status: 500 });
  resent.push({ ...body, key: init.headers['idempotency-key'], auth: init.headers.authorization });
  return new Response(JSON.stringify({ id: 'r' + resent.length }), { status: 200 });
};
const take = () => resent.splice(0);

const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const owner = person('owner');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text);
  return response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
}
const tick = async () => {
  const waits = [];
  await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
};
const tasks = (title) => sql.prepare('SELECT COUNT(*) AS n FROM staff_tasks WHERE title = ?').get(title).n;
const activity = (action) => sql.prepare('SELECT COUNT(*) AS n FROM staff_activity WHERE action = ?').get(action).n;
const iso = (hoursAgo) => new Date(Date.now() - hoursAgo * 3600000).toISOString();

// ---------- 1. No sender: nothing is lost, the owner gets one task (item 31) ----------
for (const id of ['owner', 'aoife']) await call('/api/account', { method: 'POST', headers: person(id) });
sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('aoife', 'Aoife Byrne', 'Dublin', '', '', '', '', ?)").run(iso(0));
await tick();
await tick();
assert.equal(resent.length, 0);
assert.equal(tasks('Customer emails are not being sent'), 1, 'one task, kept while it is open');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE kind = 'welcome' AND sent_at IS NULL").get().n, 2, 'the welcomes wait');

// ---------- 2. Resend: the welcome goes out on the tick, with the first name and one next step (items 31, 37) ----------
env.GRADHARBOUR_RESEND_KEY = RESEND_KEY;
await tick();
let mail = take();
assert.deepEqual(mail.map((item) => [item.to[0], item.subject]), [['aoife@example.com', 'Welcome to GradHarbour, Aoife']], 'no welcome to a team account');
assert.equal(mail[0].from, 'GradHarbour <noreply@gradharbour.example>');
assert.equal(mail[0].reply_to, 'gradharbour@example.com');
assert.equal(mail[0].auth, 'Bearer ' + RESEND_KEY);
assert.match(mail[0].text, /^Hi Aoife,\n\nWelcome to GradHarbour\. Your account is open\.\n\nYour next step: upload your CV in your dashboard\./);
assert.match(mail[0].text, /\n\nIf you have a question, reply to this email\. We reply within two working days\.\n\nThanks,\nThe GradHarbour team$/);
assert.equal(activity('Email sent: welcome'), 1, 'logged');
await tick();
assert.equal(take().length, 0, 'sent once');

// ---------- 3. A refused email is tried again, logged each time, then the owner is told ----------
await call('/api/account', { method: 'POST', headers: person('brid') });
refuse.add('brid@example.com');
for (let attempt = 1; attempt <= 6; attempt += 1) {
  sql.exec("UPDATE service_mail SET next_at = '" + iso(0.01) + "' WHERE candidate_id = 'brid' AND sent_at IS NULL");
  await tick();
}
assert.equal(take().length, 0);
assert.equal(sql.prepare("SELECT attempts FROM service_mail WHERE candidate_id = 'brid'").get().attempts, 5, 'five tries, then it stops');
assert.equal(activity('Email not sent: welcome'), 5);
const reason = JSON.parse(sql.prepare("SELECT details FROM staff_activity WHERE action = 'Email not sent: welcome' LIMIT 1").get().details);
assert.deepEqual(reason, { reason: 'resend 500', attempt: 1, sender: 'resend' });
assert.equal(tasks('Customer emails are failing'), 1);
refuse.clear();

// With the company Gmail bridge set up too, Resend tries 3 times and the bridge takes the last 2 (never both at once).
env.GRADHARBOUR_BRIDGE_KEY = 'k'.repeat(40);
await call('/api/account', { method: 'POST', headers: person('cara') });
refuse.add('cara@example.com');
for (let attempt = 1; attempt <= 4; attempt += 1) {
  sql.exec("UPDATE service_mail SET next_at = '" + iso(0.01) + "' WHERE candidate_id = 'cara' AND sent_at IS NULL");
  await tick();
}
assert.equal(sql.prepare("SELECT attempts FROM service_mail WHERE candidate_id = 'cara'").get().attempts, 3, 'Resend stops after 3');
const claim = await call('/api/bridge/claim', { method: 'POST', data: { quota: 100, calendar: false }, headers: { Authorization: 'Bearer ' + env.GRADHARBOUR_BRIDGE_KEY } });
assert.deepEqual(claim.jobs.filter((job) => job.subject.startsWith('Welcome')).map((job) => job.to), [['cara@example.com']]);
// A refusal reported by the bridge is logged like the others, so the self-check counts it (QA 17 Dec 2026).
const caraFails = activity('Email not sent: welcome');
await call('/api/bridge/done', { method: 'POST', data: { id: claim.jobs.find((job) => job.subject.startsWith('Welcome')).id, lease: claim.lease, ok: false, error: 'Gmail said no' },
  headers: { Authorization: 'Bearer ' + env.GRADHARBOUR_BRIDGE_KEY } });
assert.equal(activity('Email not sent: welcome'), caraFails + 1, 'a bridge refusal is logged');
delete env.GRADHARBOUR_BRIDGE_KEY;
refuse.clear();

// ---------- 4. One Monday email (item 25): a row an older release queued, with the Apply Desk counts of the last 30 days ----------
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probe = new URL('../dist/server/_customer-mail-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  'export const __probe = { jobMailCopy, mailDraftsTick };\nexport default createWorker('));
const { __probe: internals } = await import(probe.href);
await unlink(probe);
const weekly = internals.jobMailCopy({ kind: 'weekly', name: 'Aoife Byrne', payload_json: JSON.stringify({ total: 2, emailTotal: 0, roles: [], replies: [],
  applydesk: { applied7: 3, replies7: 1, interviews7: 1, applied30: 8, replies30: 3, interviews30: 1 } }) }, origin);
assert.equal(weekly[0], 'Your GradHarbour weekly report');
assert.match(weekly[1], /^Hi Aoife,\n\nHere is your weekly report\.\n\nApplications sent: 2\n/);
assert.match(weekly[1], /Of the 8 roles applied for in the last 30 days, 3 have a reply so far \(38%\) and 1 an interview \(13%\)\./);
assert.doesNotMatch(weekly[1], /Apply Desk|ApplyJet/);

// ---------- 5. Drafts: made on the tick, never sent until a team member presses Send (items 32-35) ----------
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m-1', 'aoife', 'Acme', 'Data Analyst', 'Dublin', 'https://example.com/1', '', ?)").run(iso(1));
sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('a-1', 'm-1', 'submitted', '', '', ?, ?)").run(iso(1), iso(1));
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m-old', 'aoife', 'Oldco', 'Analyst', 'Dublin', 'https://example.com/2', '', ?)").run(iso(100));
sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('a-old', 'm-old', 'submitted', '', '', ?, ?)").run(iso(100), iso(100));
// E3 (QA 23 Dec 2026): a role the customer applied to on their own (applydesk-self-applied, kept by the agent sync) is not "we sent".
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m-own', 'aoife', 'Ownco', 'Analyst', 'Dublin', 'https://example.com/3', '', ?)").run(iso(1));
sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('a-own', 'm-own', 'submitted', '', '', ?, ?)").run(iso(1), iso(1));
sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk-self-applied:m-own', 'customer', ?)").run(iso(1));
const update = (id, category) => sql.prepare(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at)
  VALUES (?, 'a-1', 'aoife', 'team', ?, ?, 'owner@example.com', ?)`).run(id, category, iso(0.5), iso(0.5));
update('u-1', 'interview'); update('u-2', 'offer'); update('u-3', 'rejection'); update('u-4', 'received');
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
  VALUES ('svc-1', 'aoife', 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run(day(-60), day(5), iso(1), iso(1));
take();
await tick();
await tick();
assert.equal(take().length, 0, 'drafts are never sent on their own');
const drafts = () => sql.prepare('SELECT * FROM mail_drafts ORDER BY kind, subject').all();
assert.deepEqual(drafts().map((row) => [row.kind, row.subject, row.state]), [
  ['employer-update', 'Interview invitation: Data Analyst at Acme', 'draft'],
  ['employer-update', 'Job offer: Data Analyst at Acme', 'draft'],
  ['employer-update', 'Update on your Data Analyst application', 'draft'],
  ['ending-soon', 'Your Application Support ends on ' + new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(day(5) + 'T00:00:00Z')), 'draft'],
], 'one draft per event; old events, plain receipts and an application that was sent make none');
const draftOf = (kind, start = '') => drafts().find((row) => row.kind === kind && row.subject.startsWith(start));
assert.match(draftOf('employer-update', 'Update on').body, /^Hi Aoife,\n\nAcme has told us they are not moving forward/);
assert.match(draftOf('employer-update', 'Update on').body, /We are sorry\./);
assert.match(draftOf('employer-update', 'Job offer').body, /Congratulations\./);
// Interview notes exist only for some roles, so the email promises what every customer has: a 1-on-1.
assert.match(draftOf('employer-update', 'Interview invitation').body, /\n\nOur team will help you prepare\. Book a 1-on-1 in your dashboard\.\n\n/);
// Each of them opens the application it speaks about, not only the page.
const applicationPlace = (row) => row.body.match(/https:\/\/gradharbour\.example\/dashboard#applications\?job=(\S+)\n/)?.[1];
for (const row of drafts().filter((one) => one.kind === 'employer-update')) {
  const role = sql.prepare('SELECT role, company FROM matches WHERE id = ?').get(decodeURIComponent(applicationPlace(row)));
  assert.ok(row.subject.includes(role.role), row.subject + ' leads to ' + role.role);
}
assert.match(draftOf('ending-soon').body, /Reply to this email and we will send you a renewal quote\./);
assert.doesNotMatch(draftOf('ending-soon').body, /, in \d+ days?/, 'the draft can wait, so it counts no days');
assert.match(draftOf('ending-soon').body, /ask for a refund within 14 days after it ends\. How to ask: https:\/\/gradharbour\.example\/refunds#interview-refund/);
for (const row of drafts()) {
  assert.doesNotMatch(row.subject + row.body, /!|€|£|\$|guarantee|Apply Desk|ApplyJet|sign in/i, row.kind + ' follows the email copy rules');
  assert.match(row.body, /Thanks,\nThe GradHarbour team$/);
}

// The team list; a customer cannot see it.
await call('/api/staff/mail-drafts', { headers: person('aoife') }, 403);
let list = await call('/api/staff/mail-drafts', { headers: owner });
assert.equal(list.drafts.length, 4);
assert.equal(list.funnel, false);
assert.equal(list.senderReady, true);
const sentDraft = list.drafts.find((row) => row.subject.startsWith('Update on'));
assert.equal(sentDraft.label, 'Employer update');
// A draft of before for an application that was sent stays in the table and is in no list.
sql.prepare("INSERT INTO mail_drafts (id, source_key, kind, candidate_id, to_email, subject, body, state, created_at) VALUES ('before', 'app-sent:a-1', 'application-sent', 'aoife', 'aoife@example.com', 'S', 'B', 'draft', ?)").run(iso(1));
assert.equal((await call('/api/staff/mail-drafts', { headers: owner })).drafts.length, 4);
assert.equal((await call('/api/staff/work?person=shared', { headers: owner })).items.filter((item) => item.kind === 'draft' && item.id === 'before').length, 0);
sql.exec("DELETE FROM mail_drafts WHERE id = 'before'");

// E4 (QA 23 Dec 2026): a draft that is no longer true is marked in the list and cannot be sent; Discard still works.
{
  const post = (draft, action, status) => call('/api/staff/mail-drafts/' + draft.id, { method: 'POST', headers: owner, data: { action } }, status);
  const find = (prefix) => sql.prepare('SELECT id FROM mail_drafts WHERE substr(source_key, 1, ?) = ?').get(prefix.length, prefix);
  const marked = async (draft) => (await call('/api/staff/mail-drafts', { headers: owner })).drafts.find((row) => row.id === draft.id).blocked;
  const stale = 'This is out of date. Discard it.';
  const outdated = async (draft, spoil, restore, name) => {
    assert.equal(await marked(draft), null, name + ' can be sent at first');
    sql.exec(spoil);
    assert.equal(await marked(draft), stale, name);
    assert.equal((await post(draft, 'send', 409)).error, stale, name);
    sql.exec(restore);
    assert.equal(await marked(draft), null, name + ' again');
  };
  const endKey = find('ending:svc-1:');
  await outdated(find('update:u-1'), "UPDATE application_updates SET id = 'u-gone' WHERE id = 'u-1'", "UPDATE application_updates SET id = 'u-1' WHERE id = 'u-gone'", 'update removed');
  await outdated(endKey, "UPDATE customer_services SET expires_on = '" + day(95) + "' WHERE id = 'svc-1'", "UPDATE customer_services SET expires_on = '" + day(5) + "' WHERE id = 'svc-1'", 'end date moved');
  const endsOn = (date) => `UPDATE customer_services SET expires_on = '${date}' WHERE id = 'svc-1'; UPDATE mail_drafts SET source_key = 'ending:svc-1:${date}' WHERE id = '${endKey.id}'`;
  await outdated(endKey, endsOn(day(-2)), endsOn(day(5)), 'end date passed');
  await outdated(endKey, "UPDATE customer_services SET removed_at = '" + iso(0) + "', removed_by = 'x' WHERE id = 'svc-1'", "UPDATE customer_services SET removed_at = NULL, removed_by = NULL WHERE id = 'svc-1'", 'service removed');
  await outdated(endKey, `INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES ('svc-2', 'aoife', 'application-support', '${day(0)}', '${day(60)}', 'o', '${iso(0)}', 'o', '${iso(0)}')`, "DELETE FROM customer_services WHERE id = 'svc-2'", 'bought again');
  for (const draft of [endKey, find('update:u-1')]) {
    await outdated(draft, "INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', '" + iso(0) + "')", 'DELETE FROM service_deletion_requests', 'account being deleted');
  }
  // An answer to their own message may still go while the account is being deleted, and an old one can always be discarded.
  sql.prepare("INSERT INTO mail_drafts (id, source_key, kind, candidate_id, to_email, subject, body, state, created_at) VALUES ('ans-1', 'support-answer:x', 'support-answer', 'aoife', 'aoife@example.com', 'Re: Help', 'Hello.', 'draft', ?)").run(iso(0));
  sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('aoife', ?)").run(iso(0));
  assert.equal(await marked({ id: 'ans-1' }), null);
  await post({ id: 'ans-1' }, 'send', 200);
  assert.equal(take().length, 1);
  const spare = sql.prepare("INSERT INTO mail_drafts (id, source_key, kind, candidate_id, to_email, subject, body, state, created_at, decided_at) VALUES (?, ?, 'employer-update', 'aoife', 'aoife@example.com', 'S', 'B', ?, ?, ?)");
  spare.run('old-1', 'update:gone', 'draft', iso(0), null);
  await post({ id: 'old-1' }, 'send', 409);
  await post({ id: 'old-1' }, 'discard', 200);
  sql.exec('DELETE FROM service_deletion_requests');
  // E14: a send that stopped half way (the worker died) can be tried again or discarded after 10 minutes, not before.
  spare.run('half-1', 'half:1', 'sending', iso(1), iso(5 / 60));
  spare.run('half-2', 'half:2', 'sending', iso(1), iso(1));
  sql.exec("UPDATE mail_drafts SET kind = 'automation' WHERE id IN ('half-1', 'half-2')");
  const half = async (id) => (await call('/api/staff/mail-drafts', { headers: owner })).drafts.find((row) => row.id === id).stopped;
  assert.deepEqual([await half('half-1'), await half('half-2')], [false, true]);
  await post({ id: 'half-1' }, 'send', 409);
  await post({ id: 'half-1' }, 'discard', 409);
  await post({ id: 'half-2' }, 'send', 200);
  assert.equal(take()[0].key, 'draft-half-2', 'with the same key, so the sender drops a second copy');
  sql.exec("UPDATE mail_drafts SET decided_at = '" + iso(1) + "' WHERE id = 'half-1'");
  await post({ id: 'half-1' }, 'discard', 200);
  sql.exec("DELETE FROM mail_drafts WHERE id IN ('ans-1', 'old-1', 'half-1', 'half-2')");
  sql.exec("DELETE FROM staff_activity WHERE action LIKE 'Email draft approved and sent:%'");
}

// Send, with a corrected subject; a second click sends nothing more. The copy rules hold for edits.
await call('/api/staff/mail-drafts/' + sentDraft.id, { method: 'POST', headers: owner, data: { action: 'send', subject: 'Sent today!' } }, 422);
assert.equal(resent.length, 0);
const sentNow = await call('/api/staff/mail-drafts/' + sentDraft.id, { method: 'POST', headers: owner, data: { action: 'send', subject: 'Update on your Data Analyst application today' } });
assert.equal(sentNow.state, 'sent');
mail = take();
assert.deepEqual(mail.map((item) => [item.to[0], item.subject, item.key]), [['aoife@example.com', 'Update on your Data Analyst application today', 'draft-' + sentDraft.id]]);
await call('/api/staff/mail-drafts/' + sentDraft.id, { method: 'POST', headers: owner, data: { action: 'send' } }, 409);
assert.equal(take().length, 0);
assert.equal(activity('Email draft approved and sent: employer-update'), 1);

// Discard; a refused send stays as failed with the reason, and can be sent again.
const offer = list.drafts.find((row) => row.subject.startsWith('Job offer'));
await call('/api/staff/mail-drafts/' + offer.id, { method: 'POST', headers: owner, data: { action: 'discard' } });
await call('/api/staff/mail-drafts/' + offer.id, { method: 'POST', headers: owner, data: { action: 'send' } }, 409);
const interview = list.drafts.find((row) => row.subject.startsWith('Interview'));
refuse.add('aoife@example.com');
await call('/api/staff/mail-drafts/' + interview.id, { method: 'POST', headers: owner, data: { action: 'send' } }, 502);
assert.deepEqual({ ...sql.prepare('SELECT state, last_error FROM mail_drafts WHERE id = ?').get(interview.id) }, { state: 'failed', last_error: 'resend 500' });
refuse.clear();
await call('/api/staff/mail-drafts/' + interview.id, { method: 'POST', headers: owner, data: { action: 'send' } });
assert.equal(take().length, 1);
// No sender: Send is refused and the draft waits.
delete env.GRADHARBOUR_RESEND_KEY;
const ending = list.drafts.find((row) => row.kind === 'ending-soon');
await call('/api/staff/mail-drafts/' + ending.id, { method: 'POST', headers: owner, data: { action: 'send' } }, 409);
assert.equal(sql.prepare('SELECT state FROM mail_drafts WHERE id = ?').get(ending.id).state, 'draft');
// E8 (QA 23 Dec 2026): the company Gmail bridge cannot send a draft, so with that as the only sender the screen says so at once.
env.GRADHARBOUR_BRIDGE_KEY = 'k'.repeat(40);
assert.equal((await call('/api/staff/mail-drafts', { headers: owner })).senderReady, false);
assert.match((await call('/api/staff/mail-drafts/' + ending.id, { method: 'POST', headers: owner, data: { action: 'send' } }, 409)).error, /No email sender is set up/);
assert.equal(sql.prepare('SELECT state FROM mail_drafts WHERE id = ?').get(ending.id).state, 'draft');
delete env.GRADHARBOUR_BRIDGE_KEY;
env.GRADHARBOUR_RESEND_KEY = RESEND_KEY;

// ---------- 6. Funnel drafts (item 36): off by default, owners switch them on, opt-in only, no older UK leads ----------
const lead = (id, { optIn = 1, hours = 25, blocker = 'resume', country = 'IE' } = {}) => sql.prepare(`INSERT INTO funnel_leads (id, name, email, country, visa_type, target_role,
  blocker, recommended_service, score, consent_version, marketing_opt_in, created_at, updated_at)
  VALUES (?, 'Niamh Lead', ?, ?, 'Stamp 1G', 'Analyst', ?, 'cv', 60, 'v1', ?, ?, ?)`).run(id, id + '@example.com', country, blocker, optIn, iso(hours), iso(hours));
// A lead whose form is held as spam, and people the team marked Do not contact in Contacts (one of them merged into another
// record), get no tips (QA 23 Dec 2026, C1 and C-extra).
const contact = sql.prepare(`INSERT INTO crm_people (id, email, first_name, source, consent, consent_at, consent_note, do_not_contact, dnc_at, merged_into, created_by, created_at, updated_by, updated_at)
  VALUES (?, ?, 'Niamh', 'website', ?, ?, '', ?, ?, ?, 'o', '2026', 'o', '2026')`);
lead('lead-spam'); lead('lead-dnc'); lead('lead-merged');
sql.prepare("INSERT INTO public_enquiries (id, reply_email, message, created_at, spam_status) VALUES ('enq-spam', 'lead-spam@example.com', 'x', ?, 'spam')").run(iso(25));
sql.exec("UPDATE funnel_leads SET enquiry_id = 'enq-spam' WHERE id = 'lead-spam'");
contact.run('p-dnc', 'lead-dnc@example.com', 'none', null, 1, iso(1), null);
contact.run('p-main', 'main@example.com', 'none', null, 1, iso(1), null);
contact.run('p-merged', 'lead-merged@example.com', 'none', null, 0, null, 'p-main');
lead('lead-yes'); lead('lead-no', { optIn: 0 }); lead('lead-uk', { country: 'UK' }); lead('lead-old', { hours: 24 * 5 });
await tick();
assert.equal(drafts().filter((row) => row.lead_id).length, 0, 'off by default');
await call('/api/staff/mail-drafts/settings', { method: 'PUT', headers: owner, data: { funnel: 'yes' } }, 422);
await call('/api/staff/mail-drafts/settings', { method: 'PUT', headers: owner, data: { funnel: true } });
await tick();
assert.equal(tasks('Funnel emails need the company address'), 1, 'no postal address: no drafts, one task');
assert.equal(drafts().filter((row) => row.lead_id).length, 0);
sql.prepare("INSERT INTO crm_settings (key, value, updated_at, updated_by) VALUES ('company', ?, ?, 'owner@example.com')")
  .run(JSON.stringify({ legalName: 'GradHarbour Ltd', croNumber: '', registeredAddress: '1 Example Street, Dublin', location: 'Dublin' }), iso(0));
await tick();
const funnel = drafts().filter((row) => row.lead_id);
assert.deepEqual(funnel.map((row) => [row.kind, row.to_email, row.marketing, row.state]), [['fit-nurture-1-resume', 'lead-yes@example.com', 1, 'draft']]);
assert.match(funnel[0].body, /^Hi Niamh,/);
assert.match(funnel[0].body, /1 Example Street, Dublin/);
const unsubscribe = funnel[0].body.match(/https:\/\/gradharbour\.example\/api\/unsubscribe\?lead=lead-yes&t=[0-9a-f]{32}/)?.[0];
assert.ok(unsubscribe, 'a signed unsubscribe link');
assert.equal(take().length, 0);

// C1: marked Do not contact after the draft was made: Send is refused, also for the missed call email; a customer's own emails still go.
{
  const post = (id, status) => call('/api/staff/mail-drafts/' + id, { method: 'POST', headers: owner, data: { action: 'send' } }, status);
  contact.run('p-yes', 'lead-yes@example.com', 'opt_in', iso(25), 1, iso(0), null);
  assert.match((await post(funnel[0].id, 409)).error, /asked us not to contact them/);
  const listed = (await call('/api/staff/mail-drafts', { headers: owner })).drafts.find((row) => row.id === funnel[0].id);
  assert.match(listed.blocked, /asked us not to contact them/);
  const extra = sql.prepare("INSERT INTO mail_drafts (id, source_key, kind, to_email, subject, body, state, created_at) VALUES (?, ?, ?, 'Lead-Yes@example.com', 'S', 'B', 'draft', ?)");
  extra.run('x-noshow', 'x:1', 'intro-call-no-show', iso(0));
  extra.run('x-service', 'x:2', 'automation', iso(0));
  await post('x-noshow', 409);
  await post('x-service', 200);
  assert.equal(take().length, 1);
  sql.exec("DELETE FROM mail_drafts WHERE id IN ('x-noshow', 'x-service'); UPDATE crm_people SET do_not_contact = 0, dnc_at = NULL WHERE id = 'p-yes'");
  sql.exec("DELETE FROM staff_activity WHERE action = 'Email draft approved and sent: automation'");
}

// C4: the missed call draft keeps its lead, so erasing the person removes it with the lead. It is a service email: no unsubscribe headers.
lead('lead-late', { optIn: 0 }); lead('lead-late-dnc', { optIn: 0 });
contact.run('p-late', 'lead-late-dnc@example.com', 'none', null, 1, iso(1), null);
const missed = sql.prepare(`INSERT INTO intro_calls (id, lead_id, name, email, starts_at, duration_min, status, kind, created_at) VALUES (?, ?, 'Niamh Lead', ?, ?, 30, 'no_show', 'intro', ?)`);
missed.run('call-late', 'lead-late', 'lead-late@example.com', iso(3), iso(48));
missed.run('call-dnc', 'lead-late-dnc', 'lead-late-dnc@example.com', iso(4), iso(48));
// After a call that took place, a person marked Do not contact gets no recap either.
lead('lead-done'); lead('lead-done-dnc');
contact.run('p-done', 'lead-done-dnc@example.com', 'opt_in', iso(1), 1, iso(1), null);
missed.run('call-done', 'lead-done', 'lead-done@example.com', iso(5), iso(48));
missed.run('call-done-dnc', 'lead-done-dnc', 'lead-done-dnc@example.com', iso(6), iso(48));
sql.exec("UPDATE intro_calls SET status = 'done' WHERE id IN ('call-done', 'call-done-dnc')");
await tick();
assert.deepEqual(drafts().filter((row) => row.kind.startsWith('post-call-')).map((row) => row.to_email), ['lead-done@example.com']);
const noShow = drafts().filter((row) => row.kind === 'intro-call-no-show');
assert.deepEqual(noShow.map((row) => [row.to_email, row.lead_id, row.marketing]), [['lead-late@example.com', 'lead-late', 0]]);
assert.equal(noShow[0].subject, 'We missed you at your intro call');
assert.match(noShow[0].body, /for your intro call on [A-Z]/);
await call('/api/staff/mail-drafts/' + noShow[0].id, { method: 'POST', headers: owner, data: { action: 'send' } });
assert.equal(take()[0].headers, undefined);
sql.exec("UPDATE mail_drafts SET state = 'draft' WHERE kind = 'intro-call-no-show'; DELETE FROM intro_calls WHERE id LIKE 'call-%'; DELETE FROM funnel_leads WHERE id IN ('lead-late', 'lead-late-dnc', 'lead-done', 'lead-done-dnc')");
assert.equal(drafts().filter((row) => row.kind === 'intro-call-no-show').length, 0, 'gone with the lead');

// QA 23 Dec 2026 (I10): a tip that names Ireland or an Irish office is not drafted for a person who answered "I live outside Ireland".
// The other tips are true for everybody, so those still come. The rule is in the query: ten people who are left out do not take the
// places of the ones behind them.
{
  const abroad = (id, options) => { lead(id, options); sql.prepare("UPDATE funnel_leads SET visa_type = 'I live outside Ireland' WHERE id = ?").run(id); };
  for (let index = 0; index < 10; index++) abroad('abroad-sponsor-' + index, { blocker: 'sponsorship', hours: 40 });
  lead('home-sponsor', { blocker: 'sponsorship' });
  abroad('abroad-cv');
  abroad('abroad-week', { hours: 73 });
  abroad('abroad-dates', { hours: 169 });
  lead('home-dates', { hours: 169 });
  await tick();
  assert.deepEqual(drafts().filter((row) => /^(abroad|home)-/.test(row.lead_id)).map((row) => row.lead_id + ' ' + row.kind).sort(),
    ['abroad-cv fit-nurture-1-resume', 'abroad-week fit-nurture-2-week', 'home-dates fit-nurture-3-timeline', 'home-sponsor fit-nurture-1-sponsorship']);
  for (const row of drafts().filter((item) => String(item.lead_id).startsWith('abroad-'))) assert.doesNotMatch(row.subject + row.body.replaceAll('1 Example Street, Dublin', ''), /Ireland|Irish/, row.kind);
  sql.exec("DELETE FROM funnel_leads WHERE id LIKE 'abroad-%' OR id LIKE 'home-%'");
}

// QA 17 Dec 2026 (H2): a second fit check from the same address does not start a second tip series.
lead('lead-dup');
sql.prepare("UPDATE funnel_leads SET email = 'Lead-Yes@Example.com' WHERE id = 'lead-dup'").run();
await tick();
assert.equal(drafts().filter((row) => row.lead_id).length, 1, 'one tip series per person');
// A marketing email carries the List-Unsubscribe headers (RFC 8058 one-click), so mail apps show their own unsubscribe button.
take();
await call('/api/staff/mail-drafts/' + funnel[0].id, { method: 'POST', headers: owner, data: { action: 'send' } });
const tip = take();
assert.equal(tip.length, 1);
assert.deepEqual(tip[0].headers, { 'List-Unsubscribe': '<' + unsubscribe + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
assert.equal(take().length, 0);
const nextTip = sql.prepare("INSERT INTO mail_drafts (id, source_key, kind, marketing, lead_id, to_email, subject, body, state, created_at) VALUES (?, ?, 'fit-nurture-2-week', 1, ?, ?, 'Tip', 'Tip text', 'draft', ?)");
nextTip.run('draft-dup', 'fit-nurture-2-week:lead-dup', 'lead-dup', 'Lead-Yes@Example.com', iso(0));

// ---------- 7. Unsubscribe: a wrong link changes nothing; the right one stops tips and offers ----------
await call('/api/unsubscribe?lead=lead-yes&t=' + '0'.repeat(32), {}, 400);
assert.equal(sql.prepare("SELECT marketing_opt_in AS n FROM funnel_leads WHERE id = 'lead-yes'").get().n, 1);
// H9: opening the link (a person, or a mail scanner that opens every link) only shows a page with one button.
const page = await call(unsubscribe.slice(origin.length));
assert.match(page, /<form method="post" action="\/api\/unsubscribe\?lead=lead-yes&amp;t=[0-9a-f]{32}">/);
assert.match(page, /<button type="submit">Unsubscribe<\/button>/);
await call(unsubscribe.slice(origin.length), { method: 'HEAD' });
assert.equal(sql.prepare("SELECT marketing_opt_in AS n FROM funnel_leads WHERE id = 'lead-yes'").get().n, 1, 'opening the link changes nothing');
// Pressing the button (a form post from the page) unsubscribes the whole address: every fit check with that email.
const done = await call(unsubscribe.slice(origin.length), { method: 'POST' });
assert.match(done, /<h1>You are unsubscribed<\/h1>/);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM funnel_leads WHERE lower(email) = 'lead-yes@example.com' AND marketing_opt_in = 1").get().n, 0, 'every record of that address');
assert.equal(sql.prepare("SELECT state FROM mail_drafts WHERE id = 'draft-dup'").get().state, 'discarded', 'and its waiting tips');
assert.equal(activity('Unsubscribed from tips and offers'), 1);
// C5: Contacts says so too, so nobody uses the address for another mailing.
const consent = (id) => ({ ...sql.prepare('SELECT consent, consent_at, consent_note FROM crm_people WHERE id = ?').get(id) });
assert.deepEqual(consent('p-yes'), { consent: 'none', consent_at: null, consent_note: 'Unsubscribed by link' });
sql.exec("UPDATE crm_people SET consent = 'customer', consent_note = 'kept' WHERE id = 'p-yes'");
// A repeat (a second press, or the mail app's one-click post with no Origin) changes nothing and logs nothing more.
const oneClick = await worker.fetch(new Request(unsubscribe, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '192.0.2.250' },
  body: 'List-Unsubscribe=One-Click' }), env);
assert.equal(oneClick.status, 200);
assert.equal(consent('p-yes').consent_note, 'kept', 'only an opt-in is changed');
assert.equal(activity('Unsubscribed from tips and offers'), 1);
// The mail app's one-click post (no Origin, no page) unsubscribes a new address at once.
lead('lead-click');
sql.prepare("UPDATE funnel_leads SET email = 'click@example.com' WHERE id = 'lead-click'").run();
contact.run('p-kept', 'kept@example.com', 'opt_in', iso(1), 0, null, null);
contact.run('p-click', 'click@example.com', 'opt_in', iso(1), 0, null, 'p-kept');
const clickToken = createHmac('sha256', env.GRADHARBOUR_CONTACT_KEY).update('unsubscribe:lead-click').digest('hex').slice(0, 32);
const oneClickNew = await worker.fetch(new Request(origin + '/api/unsubscribe?lead=lead-click&t=' + clickToken, { method: 'POST', body: 'List-Unsubscribe=One-Click',
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '192.0.2.251' } }), env);
assert.equal(oneClickNew.status, 200);
assert.equal(sql.prepare("SELECT marketing_opt_in AS n FROM funnel_leads WHERE id = 'lead-click'").get().n, 0);
assert.equal(activity('Unsubscribed from tips and offers'), 2);
assert.equal(consent('p-kept').consent, 'none', 'a merged record changes the one it was merged into');

// ---------- 8. Deleting an account removes its drafts ----------
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM mail_drafts WHERE candidate_id = 'aoife'").get().n > 0);
const adminSource = await readFile(new URL('./application-admin.mjs', import.meta.url), 'utf8');
assert.match(adminSource, /'mail_drafts'/, 'the account deletion list has mail_drafts');

// ---------- 9. A set-up reminder goes only while it is fresh (2 days) and only to a person who still has no CV ----------
// (release of #101: Resend becomes the sender, so reminders queued days earlier must not go out late or to someone who has
// since uploaded a CV).
for (const id of ['dara', 'eoin', 'fion']) await call('/api/account', { method: 'POST', headers: person(id) });
await tick();
take();
sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('fion', 'paused', 1, 'cv-fion', '{}', ?)").run(iso(1));
const remind = sql.prepare("INSERT INTO service_mail (id, candidate_id, kind, next_at) VALUES (?, ?, 'onboarding', ?)");
remind.run('onb-dara', 'dara', iso(1));
remind.run('onb-eoin', 'eoin', iso(60));
remind.run('onb-fion', 'fion', iso(1));
await tick();
await tick();
const reminders = take().filter((item) => item.subject === 'One step left: upload your CV').map((item) => item.to[0]);
assert.deepEqual(reminders, ['dara@example.com'], 'a fresh reminder to a person with no CV goes; a stale one and one to a person with a CV do not');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE id IN ('onb-eoin', 'onb-fion') AND sent_at IS NULL AND attempts = 0").get().n, 2, 'left untouched');

// ---------- QA 17 Dec 2026 (G10): an email that can no longer go ends as "Not sent" with its reason, never queued for ever ----------
const ended = (id) => sql.prepare('SELECT sent_at AS sentAt, bridge_error AS reason FROM service_mail WHERE id = ?').get(id);
assert.equal(ended('onb-eoin').reason, 'Not sent: too late. A welcome or set-up reminder goes within 2 days or not at all.');
assert.equal(ended('onb-fion').reason, 'Not sent: not needed, the customer has uploaded a CV.');
assert.equal(activity('Email closed unsent: onboarding'), 2);
assert.equal(tasks('Customer emails were not sent in time'), 1, 'the owner is told once (a late one, not the one no longer needed)');
// An access email past 8 days, a welcome past 2 days and a team member's old welcome.
const old = sql.prepare('INSERT INTO service_mail (id, candidate_id, kind, next_at, payload_json) VALUES (?, ?, ?, ?, ?)');
old.run('acc-dara-old', 'dara', 'access', iso(9 * 24), JSON.stringify({ event: 'given', service: 'cv-rewrite', purchasedOn: '2026-12-01', expiresOn: '2027-01-01' }));
old.run('acc-dara-new', 'dara', 'access', iso(7 * 24), JSON.stringify({ event: 'given', service: 'cv-rewrite', purchasedOn: '2026-12-01', expiresOn: '2027-01-01' }));
old.run('wel-dara-old', 'dara', 'welcome', iso(3 * 24), null);
old.run('wel-owner-old', 'owner', 'welcome', iso(3 * 24), null);
await tick();
assert.equal(ended('acc-dara-old').reason, 'Not sent: too late. This email goes within 8 days or not at all.');
assert.equal(ended('wel-dara-old').reason, 'Not sent: too late. A welcome or set-up reminder goes within 2 days or not at all.');
assert.equal(ended('wel-owner-old'), undefined, 'a team member\'s welcome is removed');
assert.ok(ended('acc-dara-new').sentAt && !ended('acc-dara-new').reason, 'an access email within 8 days still goes');
assert.equal(take().filter((item) => item.to[0] === 'dara@example.com').length, 1, 'only that one');
await tick();
assert.equal(activity('Email closed unsent: access') + activity('Email closed unsent: welcome'), 2, 'each one closed once');
assert.equal(tasks('Customer emails were not sent in time'), 1, 'one task while it is open');
// The customer's file shows them as not sent, with the reason, and counts them apart from the waiting ones.
const dara = await call('/api/staff/candidates/dara/file', { headers: owner });
const shown = dara.file.mail.items.filter((item) => item.ended).map((item) => [item.kind, item.ended]);
assert.deepEqual(shown.sort(), [['access', ended('acc-dara-old').reason], ['welcome', ended('wel-dara-old').reason]].sort());
assert.equal(dara.file.mail.ended, 2);

console.log('Passed customer email checks: Resend sender, retries and owner tasks, one Monday email, drafts approved by the team, funnel switch, unsubscribe.');
