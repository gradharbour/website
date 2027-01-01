import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// Service emails (Deepak, 10 Dec 2026: "the customer must get email of every service activated or deactivated").
// The customer gets one email when an owner gives, renews, changes, ends or removes a paid service, when a service
// expires (the daily run), and when they turn their own application service on, pause it or stop it. The team
// note never reaches the customer, an email is never sent twice, and a staff change never fails because of email.
// Synthetic people only.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com',
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com' };
const sent = [];
const failFor = new Set();
const MAIL = { async send(message) { if (failFor.has(message.to)) throw Object.assign(new Error('rejected'), { code: 'E_DELIVERY_FAILED' }); sent.push(message); return { messageId: 'm-' + sent.length }; } };
const mailEnv = { ...env, MAIL, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example' };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const owner = person('owner');
const admin = { 'oai-authenticated-user-id': 'mate', 'oai-authenticated-user-email': 'mate@example.com' };
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200, useEnv = mailEnv) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), useEnv);
  const body = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(body));
  return body;
}
const irishDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' });
const todayParts = Object.fromEntries(irishDay.formatToParts(new Date()).map(({ type, value }) => [type, value]));
const today = todayParts.year + '-' + todayParts.month + '-' + todayParts.day;
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const words = (date) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(date + 'T00:00:00Z'));
const services = (candidate, grant = '') => `/api/staff/candidates/${candidate}/services` + (grant ? '/' + grant : '');
const grantId = (candidate, service) => sql.prepare('SELECT id FROM customer_services WHERE candidate_id = ? AND service = ? ORDER BY granted_at DESC LIMIT 1').get(candidate, service).id;
const mails = (candidate) => sql.prepare("SELECT id, kind, sent_at AS sentAt FROM service_mail WHERE candidate_id = ? AND kind IN ('access', 'service-mode') ORDER BY next_at, id")
  .all(candidate).map((row) => ({ ...row }));
const take = () => sent.splice(0).map((message) => ({ to: message.to, subject: message.subject, text: message.text }));
const daily = async (useEnv = mailEnv) => {
  const waits = [];
  await worker.scheduled({ cron: '0 7 * * *', scheduledTime: Date.now() }, useEnv, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
};

for (const id of ['owner', 'alice', 'bob', 'carol', 'dan']) await call('/api/account', { method: 'POST', headers: person(id) });
// Each new customer account gets one welcome email (audit item 37); a team account gets none. Sent here so the
// counts below are of service emails only.
await daily();
assert.deepEqual(take().map((item) => item.to + ' ' + item.subject).sort(), ['alice', 'bob', 'carol', 'dan'].map((id) => id + '@example.com Welcome to GradHarbour'));

// ---------- 1. Give, change, renew, end and remove ----------
// Given today: one email with the service and its dates in words, a link to My services, never the team note.
await call(services('alice'), { method: 'POST', headers: owner, data: { service: 'application-support', purchasedOn: today, expiresOn: day(30), note: 'Paid by bank transfer, ref 4471' } }, 201);
let mail = take();
assert.equal(mail.length, 1);
assert.deepEqual([mail[0].to, mail[0].subject], ['alice@example.com', 'Thank you for choosing GradHarbour: Application Support']);
assert.match(mail[0].text, new RegExp('Thank you for choosing GradHarbour\\. Application Support is now on for your account, from ' + words(today) + ' to ' + words(day(30)) + '\\.'));
// Audit item 34: what happens next, and who contacts the customer and when.
assert.match(mail[0].text, /What happens next:\n1\. Upload your CV/);
assert.match(mail[0].text, /A member of our team emails you within two working days to agree the next steps\./);
assert.match(mail[0].text, /https:\/\/gradharbour\.example\/dashboard#services/);
assert.match(mail[0].text, /\n\nThanks,\nThe GradHarbour team$/);
assert.doesNotMatch(mail[0].text, /bank transfer|4471|owner@example\.com/);
const aliceGrant = grantId('alice', 'application-support');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Service email sent' AND candidate_id = 'alice'").get().n, 1);

// The note alone changes nothing the customer sees: no email. New dates: one email with the new end date.
await call(services('alice', aliceGrant), { method: 'PATCH', headers: owner, data: { purchasedOn: today, expiresOn: day(30), note: 'Second note' } });
assert.equal(take().length, 0);
await call(services('alice', aliceGrant), { method: 'PATCH', headers: owner, data: { purchasedOn: today, expiresOn: day(90) } });
mail = take();
assert.deepEqual(mail.map((item) => item.subject), ['Your GradHarbour service dates changed: Application Support']);
assert.match(mail[0].text, new RegExp('Application Support now runs from ' + words(today) + ' to ' + words(day(90)) + '\\.'));

// Moved into the past: it ends, one email. The daily run then sends nothing more for it.
await call(services('alice', aliceGrant), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-20), expiresOn: day(-1) } });
mail = take();
assert.deepEqual(mail.map((item) => item.subject), ['Your GradHarbour service has ended: Application Support']);
assert.match(mail[0].text, new RegExp('Application Support ended on ' + words(day(-1)) + '\\.'));
// Audit item 35: the refund window of /refunds, without the word the email copy rule keeps for the legal pages.
assert.match(mail[0].text, /ask for a refund within 14 days after it ended\. How to ask: https:\/\/gradharbour\.example\/refunds#interview-refund/);
assert.doesNotMatch(mail[0].text, /guarantee/i);
await daily();
assert.equal(take().length, 0);

// Renewed (an ended purchase moved forward): it is on again.
await call(services('alice', aliceGrant), { method: 'PATCH', headers: owner, data: { purchasedOn: day(-20), expiresOn: day(60) } });
mail = take();
assert.deepEqual(mail.map((item) => item.subject), ['Your GradHarbour service is on again: Application Support']);
assert.match(mail[0].text, new RegExp('runs from ' + words(day(-20)) + ' to ' + words(day(60)) + '\\.'));

// Removed: one email; removing twice is refused and sends nothing.
await call(services('alice', aliceGrant), { method: 'DELETE', headers: owner });
mail = take();
assert.deepEqual(mail.map((item) => item.subject), ['Your GradHarbour service has ended: Application Support']);
assert.match(mail[0].text, /Application Support was turned off for your GradHarbour account today\./);
await call(services('alice', aliceGrant), { method: 'DELETE', headers: owner }, 409);
assert.equal(take().length, 0);

// A past purchase recorded after it ended is history: no email. Admins cannot give a service, so nothing is sent.
await call(services('alice'), { method: 'POST', headers: owner, data: { service: 'cv-rewrite', purchasedOn: day(-90), expiresOn: day(-60) } }, 201);
await call(services('alice'), { method: 'POST', headers: admin, data: { service: 'linkedin', purchasedOn: today, expiresOn: day(30) } }, 403);
assert.equal(take().length, 0);
assert.equal(mails('alice').length, 5);
assert(mails('alice').every((row) => row.sentAt));

// ---------- 2. Expiry, from the daily run ----------
// Ended yesterday: one email, once. Ended 10 days ago (before this feature could have told them): none. Ended but
// already given again: none.
await call(services('bob'), { method: 'POST', headers: owner, data: { service: 'job-search', purchasedOn: today, expiresOn: day(5) } }, 201);
await call(services('bob'), { method: 'POST', headers: owner, data: { service: 'interview-prep', purchasedOn: today, expiresOn: day(5) } }, 201);
await call(services('bob'), { method: 'POST', headers: owner, data: { service: 'linkedin', purchasedOn: today, expiresOn: day(5) } }, 201);
assert.equal(take().length, 3);
sql.prepare("UPDATE customer_services SET purchased_on = ?, expires_on = ? WHERE candidate_id = 'bob' AND service = 'job-search'").run(day(-30), day(-1));
sql.prepare("UPDATE customer_services SET purchased_on = ?, expires_on = ? WHERE candidate_id = 'bob' AND service = 'interview-prep'").run(day(-40), day(-10));
sql.prepare("UPDATE customer_services SET purchased_on = ?, expires_on = ? WHERE candidate_id = 'bob' AND service = 'linkedin'").run(day(-30), day(-1));
await call(services('bob'), { method: 'POST', headers: owner, data: { service: 'linkedin', purchasedOn: today, expiresOn: day(30) } }, 201);
assert.deepEqual(take().map((item) => item.subject), ['Thank you for choosing GradHarbour: LinkedIn Profile Optimisation']);
await daily();
mail = take();
assert.deepEqual(mail.map((item) => [item.to, item.subject]), [['bob@example.com', 'Your GradHarbour service has ended: Job Search Support']]);
assert.match(mail[0].text, new RegExp('Job Search Support ended on ' + words(day(-1)) + '\\. To keep it going, reply to this email\\.'));
await daily();
assert.equal(take().length, 0);

// ---------- 3. No sender, a refusing sender, and the company Gmail ----------
// No sender: the change still saves and the email waits in the queue; it goes once a sender is set up.
await call(services('carol'), { method: 'POST', headers: owner, data: { service: 'career-launch', purchasedOn: today, expiresOn: day(30) } }, 201, env);
assert.deepEqual(mails('carol').map((row) => [row.kind, row.sentAt]), [['access', null]]);
await daily();
assert.deepEqual(take().map((item) => item.subject), ['Thank you for choosing GradHarbour: Career Launch Package']);
// A refusing sender: the change still saves; the email is tried again on the next run.
failFor.add('carol@example.com');
await call(services('carol', grantId('carol', 'career-launch')), { method: 'DELETE', headers: owner });
assert.equal(sql.prepare("SELECT attempts FROM service_mail WHERE candidate_id = 'carol' AND kind = 'access' AND sent_at IS NULL").get().attempts, 1);
failFor.clear();
sql.prepare("UPDATE service_mail SET next_at = ? WHERE candidate_id = 'carol' AND kind = 'access' AND sent_at IS NULL").run(new Date(Date.now() - 1000).toISOString());
await daily();
assert.deepEqual(take().map((item) => item.subject), ['Your GradHarbour service has ended: Career Launch Package']);
// The company Gmail bridge: handed over as a service update, sent once, marked when the bridge reports back.
const bridgeEnv = { ...env, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40) };
const bridge = (path, data, status = 200) => call('/api/bridge/' + path, { method: 'POST', data, headers: { Authorization: 'Bearer ' + 'k'.repeat(40) } }, status, bridgeEnv);
await call(services('dan'), { method: 'POST', headers: owner, data: { service: 'cv-rewrite', purchasedOn: today, expiresOn: day(30) } }, 201, bridgeEnv);
const claim = await bridge('claim', { quota: 50 });
const job = claim.jobs.find((item) => item.topic === 'service-update');
assert.deepEqual({ kind: job.kind, to: job.to, subject: job.subject, replyTo: job.replyTo },
  { kind: 'mail', to: ['dan@example.com'], subject: 'Thank you for choosing GradHarbour: CV Rewrite', replyTo: 'gradharbour@example.com' });
assert.equal(claim.jobs.filter((item) => item.topic === 'weekly-update').length, 0);
await bridge('done', { id: job.id, lease: claim.lease, ok: true });
assert(mails('dan').every((row) => row.sentAt));
assert.equal((await bridge('claim', { quota: 50 })).jobs.filter((item) => item.topic === 'service-update').length, 0);
console.log('Passed paid-service emails: given, dates changed, ended, renewed, removed and expired, once each, never the team note, past records and note-only changes silent, no sender queued, failures retried, company Gmail.');

// ---------- 4. The customer's own application service ----------
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('dan', 'cv-dan', 'cv.pdf', 1000, ?)").run(new Date().toISOString());
const dan = person('dan');
const profile = { name: 'Dan Example', phone: '+353 85 000 0000', city: 'Dublin', visaType: 'stamp-4', authorised: 'yes', sponsorship: 'no',
  roles: 'QA Analyst', locations: 'Dublin', expectedPay: 40000, noticePeriod: '1-month', facts: 'Built Python test suites.', skills: 'Python',
  experience: 'Testing graduate.', educationLevel: 'master', educationSubject: 'Computing', educationSchool: 'University College Dublin',
  educationYear: 2025, mail: 'none' };
const revision = () => sql.prepare("SELECT revision FROM application_permissions WHERE candidate_id = 'dan'").get()?.revision || 0;
// The two things a customer can do: save the details, and press a button of the setting (pause, stop, or start again after one of them).
const details = (id, values) => call('/api/me/details', { method: 'PUT', headers: person(id), data: { values } });
const setting = (data, status = 200) => call('/api/application-service', { method: 'PUT', headers: dan, data: { revision: revision(), ...data } }, status);
const startAgain = { mode: 'active', resume: true };
// The emails are about Application Support, so Dan and Bob have it. Carol, further down, does not.
for (const id of ['dan', 'bob']) {
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`)
    .run('grant-' + id, id, day(-1), day(30), new Date().toISOString(), new Date().toISOString());
}
const untold = () => sql.prepare(`SELECT json_extract(payload_json, '$.mode') AS mode, next_at AS nextAt FROM service_mail
  WHERE candidate_id = 'dan' AND kind = 'service-mode' AND sent_at IS NULL`).all().map((row) => ({ ...row }));
take();
// Before the details are in there is nothing to pause: refused, and no email. A pause that the team saves for a customer who was never on
// is not a change of service either: no email.
await setting({ mode: 'paused' }, 409);
await call('/api/staff/candidates/dan/application-service', { method: 'PUT', headers: owner, data: { mode: 'paused', revision: 0, channel: 'whatsapp' } });
assert.deepEqual([take(), untold()], [[], []]);
// Details saved while it is paused do not start it (23 Dec 2026): one press does, and that press sends the email.
const paused = await details('dan', profile);
assert.deepEqual([paused.service.mode, paused.complete, paused.answers.mail], ['paused', true, 'none']);
assert.deepEqual([take(), untold()], [[], []]);
await setting(startAgain);
mail = take();
assert.deepEqual(mail.map((item) => [item.to, item.subject]), [['dan@example.com', 'Your GradHarbour Application Support is on']]);
assert.match(mail[0].text, /GradHarbour Application Support is on for your account\./);
// A new customer needs no press: the save that completes the details turns it on, and that sends the same email.
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('bob', 'cv-bob', 'cv.pdf', 1000, ?)")
  .run(new Date().toISOString());
assert.equal((await details('bob', { ...profile, name: 'Bob Example' })).service.mode, 'active');
assert.deepEqual(take(), [{ ...mail[0], to: 'bob@example.com' }]);
// Without Application Support the same save turns the setting on too, so the team can begin the day the service starts. No email says so yet.
sql.prepare("INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES ('carol', 'cv-carol', 'cv.pdf', 1000, ?)")
  .run(new Date().toISOString());
assert.equal((await details('carol', { ...profile, name: 'Carol Example' })).service.mode, 'active');
assert.deepEqual(take(), []);
// Saving the details again while on, or the same press again, sends nothing; pausing and stopping each send one, even with email set to none.
assert.equal((await details('dan', { ...profile, city: 'Cork' })).service.mode, 'active');
assert.equal((await setting(startAgain)).mode, 'active');
assert.deepEqual([take(), untold()], [[], []]);
// QA 17 Dec 2026 (G12): an "off" email waits 10 minutes and goes on the 5-minute tick; a later switch-off replaces one not sent yet.
const tick = async () => {
  const waits = [];
  await worker.scheduled(fiveMinutes(), mailEnv, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
};
const tenMinutesOn = () => sql.prepare("UPDATE service_mail SET next_at = ? WHERE candidate_id = 'dan' AND sent_at IS NULL").run(new Date(Date.now() - 1000).toISOString());
await setting({ mode: 'paused' });
await tick();
assert.equal(take().length, 0, 'the paused email waits 10 minutes');
let waiting = untold();
assert.equal(waiting.length, 1);
assert.ok(Date.parse(waiting[0].nextAt) > Date.now() + 9 * 60000, 'queued for 10 minutes on');
await setting({ mode: 'withdrawn' });
assert.deepEqual(untold().map((row) => row.mode), ['withdrawn'], 'the stop replaces the untold pause');
tenMinutesOn();
await tick();
mail = take();
assert.deepEqual(mail.map((item) => item.subject), ['Your GradHarbour Application Support is off']);
assert.match(mail[0].text, /You stopped GradHarbour Application Support\. We send no more applications for you\./);
// On again with one press: the customer was told it was off, so the "on" email goes at once.
await setting(startAgain);
assert.deepEqual(take().map((item) => item.subject), ['Your GradHarbour Application Support is on']);
// A quick off and on (within 10 minutes) sends nothing at all.
await setting({ mode: 'paused' });
await setting(startAgain);
assert.equal(take().length, 0, 'no "on" email after an untold pause');
assert.equal(untold().length, 0, 'the untold pause is dropped');
tenMinutesOn();
await tick();
assert.equal(take().length, 0, 'and nothing later');
// A pause that lasts 10 minutes is told, and then the "on" email goes too.
await setting({ mode: 'paused' });
tenMinutesOn();
await tick();
mail = take();
assert.deepEqual(mail.map((item) => item.subject), ['Your GradHarbour Application Support is paused']);
assert.match(mail[0].text, /No new applications go out while it is paused\./);
await setting(startAgain);
assert.deepEqual(take().map((item) => item.subject), ['Your GradHarbour Application Support is on']);
// A stale revision is refused and sends nothing.
await setting({ mode: 'paused', revision: 0 }, 409);
assert.equal(untold().length, 0, 'a refused save queues nothing');
assert.equal(take().length, 0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Application service email sent' AND candidate_id = 'dan'").get().n, 5);
console.log('Passed application service emails: on, paused and stopped once each, on with the first complete details, off emails after 10 minutes, '
  + 'a quick off and on silent, nothing for a first save while paused, a repeat save, a stale revision or a customer without the service.');
