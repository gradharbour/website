import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Synthetic checks for customer tracking (migration 0024): LinkedIn profile links, employer updates about applications,
// the weekly update email (send now, the mail sender, failures) and the Monday cron run. Fictional example.com people.
// "Send now" on a Monday reports the week that just ended, so the records made today would not be in it: a run that starts on a Sunday
// or Monday moves the clock forward to Tuesday, as check-application-service.mjs does.
const realDate = Date;
const irishWeekday = new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', weekday: 'short' }).format(new realDate());
const clockShift = ({ Sun: 2, Mon: 1 }[irishWeekday] || 0) * 86400000;
if (clockShift) globalThis.Date = class extends realDate {
  constructor(...args) { super(...(args.length ? args : [realDate.now() + clockShift])); }
  static now() { return realDate.now() + clockShift; }
};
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
  GRADHARBOUR_CONTACT_KEY: 'c'.repeat(32), GRADHARBOUR_BOOKING_MAIL_KEY: 'b'.repeat(32), GRADHARBOUR_PUBLIC_EMAIL: 'gradharbour@example.com',
  GRADHARBOUR_ACCOUNT_ORIGIN: 'https://gradharbour.example' };
const origin = 'https://gradharbour.example';
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const owner = person('owner');
const bookings = person('bookings');
const mate = person('mate');
const [alice, bob, carol, dan] = ['alice', 'bob', 'carol', 'dan'].map(person);
let ip = 10;
async function request(path, { method = 'GET', data, headers = {} } = {}, useEnv = env) {
  return worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), useEnv);
}
async function call(path, options = {}, status = 200, useEnv = env) {
  const response = await request(path, options, useEnv);
  const body = response.status === 204 ? null : await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}
const insert = (query, ...args) => sql.prepare(query).run(...args);
const at = new Date().toISOString();
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });

for (const headers of [alice, bob, dan]) await call('/api/account', { method: 'POST', headers });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'mate@example.com', role: 'admin', enabled: true } });
const permit = (id, mode, profile = {}) => insert(`INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at)
  VALUES (?, ?, 1, '', ?, ?)`, id, mode, JSON.stringify(profile), at);
permit('alice', 'active', { linkedin: 'linkedin.com/in/alice-given' });
permit('bob', 'active', {});
permit('dan', 'paused', {});
// The person's own page: what it shows under Details, and a save of some of the answers there.
const details = (headers, values, status) => call('/api/me/details', { headers, ...(values ? { method: 'PUT', data: { values } } : {}) }, status);
const ownLink = async (headers) => (await details(headers)).answers.linkedin;

// ---------- 1. LinkedIn links ----------
// Until someone saves a link, the one given with the application service shows, for the person as they typed it and for the team cleaned.
assert.equal(await ownLink(alice), 'linkedin.com/in/alice-given');
assert.deepEqual((await call('/api/staff/candidates/alice/linkedin', { headers: owner })).linkedin,
  { url: 'https://www.linkedin.com/in/alice-given', updatedAt: null, by: 'application-service' });
assert.equal((await call('/api/staff/progress', { headers: owner })).customers.find((row) => row.id === 'alice').linkedin, 'https://www.linkedin.com/in/alice-given');
// Only linkedin.com profile links (/in/<name>), with or without https:// or www, a country subdomain or a trailing slash.
for (const [input, saved] of [['linkedin.com/in/alice-1', 'https://www.linkedin.com/in/alice-1'], ['https://ie.linkedin.com/in/Alice_Smith/', 'https://www.linkedin.com/in/Alice_Smith'],
  ['http://www.linkedin.com/in/alice-2?trk=x#y', 'https://www.linkedin.com/in/alice-2']]) {
  assert.equal((await details(alice, { linkedin: input, linkedinWas: '' })).answers.linkedin, saved, input);
}
for (const bad of ['https://www.linkedin.com/company/acme', 'https://linkedin.com.evil.example/in/alice', 'https://evil.example/linkedin.com/in/alice',
  'javascript:alert(1)', 'ftp://linkedin.com/in/alice', 'https://u:p@linkedin.com/in/alice', 'https://linkedin.com:8443/in/alice',
  'https://www.linkedin.com/in/', 'https://www.linkedin.com/in/a', 'https://www.linkedin.com/in/alice/details', 'x'.repeat(301), 42]) {
  assert.match((await details(alice, { linkedin: bad, linkedinWas: '' }, 422)).error, /LinkedIn profile link/, String(bad));
}
const savedByAlice = (await call('/api/staff/candidates/alice/linkedin', { headers: owner })).linkedin;
assert.deepEqual([savedByAlice.url, savedByAlice.by], ['https://www.linkedin.com/in/alice-2', 'customer']);
// The team saves (owner and admins); the person then sees that link. Booking staff and other people cannot.
await call('/api/staff/candidates/alice/linkedin', { method: 'PUT', headers: mate, data: { url: 'linkedin.com/in/alice-team' } });
assert.equal(await ownLink(alice), 'https://www.linkedin.com/in/alice-team');
assert.equal(sql.prepare("SELECT updated_by AS by FROM candidate_links WHERE candidate_id = 'alice'").get().by, 'mate@example.com');
await call('/api/staff/candidates/alice/linkedin', { headers: bookings }, 403);
await call('/api/staff/candidates/alice/linkedin', { method: 'PUT', headers: bookings, data: { url: '' } }, 403);
await call('/api/staff/candidates/alice/linkedin', { headers: bob }, 403);
await call('/api/staff/candidates/nobody/linkedin', { headers: owner }, 404);
await call('/api/staff/candidates/alice/linkedin', { method: 'DELETE', headers: owner }, 405);
// Somebody without an account gets an empty page, and a look at it opens no account.
assert.deepEqual((await details(carol)).answers, {});
assert.deepEqual((await call('/api/progress', { headers: carol })).applications, []);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE id = 'carol'").get().n, 0);
await call('/api/me/details', {}, 401);
// An empty link removes it, and the application-form link does not come back.
assert.equal((await call('/api/staff/candidates/alice/linkedin', { method: 'PUT', headers: owner, data: { url: '' } })).linkedin.url, null);
assert.equal(await ownLink(alice), '');
assert.equal((await call('/api/staff/progress', { headers: owner })).customers.find((row) => row.id === 'alice').linkedin, null);
await call('/api/staff/candidates/alice/linkedin', { method: 'PUT', headers: owner, data: { url: 'linkedin.com/in/alice-final' } });
assert.equal((await call('/api/staff/candidates/alice', { headers: owner })).candidate.linkedin.url, 'https://www.linkedin.com/in/alice-final');
const linkLog = sql.prepare("SELECT action, actor_email AS actor FROM staff_activity WHERE action LIKE 'LinkedIn link%' AND candidate_id = 'alice' ORDER BY id").all().map((row) => row.action + ' by ' + row.actor);
assert.deepEqual(linkLog, [...Array(3).fill('LinkedIn link saved by alice@example.com'), 'LinkedIn link saved by mate@example.com', 'LinkedIn link removed by owner@example.com', 'LinkedIn link saved by owner@example.com']);
console.log('Passed LinkedIn links: application-form fallback, profile links only, customer and team saves, who saved it, roles, removal and the log.');

// One link everywhere (QA 23 Dec 2026, B13): the application form, its draft and so the contact line of a tailored CV follow
// a link saved by the team or the person. The form's revision and date stay, so a form open in another tab still saves.
{
  const forms = () => ['application_permissions', 'onboarding_drafts'].map((table) => { const row = sql.prepare(`SELECT profile_json, updated_at FROM ${table} WHERE candidate_id = 'bob'`).get();
    return [JSON.parse(row.profile_json), row.updated_at]; });
  sql.prepare("UPDATE application_permissions SET profile_json = ? WHERE candidate_id = 'bob'").run(JSON.stringify({ name: 'Bob', linkedin: 'https://www.linkedin.com/in/old-one', roles: 'Sales' }));
  insert("INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES ('bob', '', ?, ?)", JSON.stringify({ name: 'Bob' }), at);
  await call('/api/staff/candidates/bob/linkedin', { method: 'PUT', headers: owner, data: { url: 'linkedin.com/in/new-one' } });
  const link = 'https://www.linkedin.com/in/new-one';
  assert.deepEqual(forms(), [[{ name: 'Bob', linkedin: link, roles: 'Sales' }, at], [{ name: 'Bob', linkedin: link }, at]]);
  assert.equal(sql.prepare("SELECT revision FROM application_permissions WHERE candidate_id = 'bob'").get().revision, 1);
  await details(bob, { linkedin: '', linkedinWas: link });
  assert.deepEqual(forms().map(([profile]) => profile.linkedin), ['', ''], 'a removed link is removed there too');
  assert.equal(JSON.parse(sql.prepare("SELECT profile_json FROM application_permissions WHERE candidate_id = 'alice'").get().profile_json).linkedin, 'https://www.linkedin.com/in/alice-final');
  sql.exec("DELETE FROM onboarding_drafts WHERE candidate_id = 'bob'; UPDATE application_permissions SET profile_json = '{}' WHERE candidate_id = 'bob'; DELETE FROM candidate_links WHERE candidate_id = 'bob'");
}

// The roles in preparation on the person's page (QA 23 Dec 2026, F-extra): not a role without a prepared CV, and not one the
// Apply queue dropped as a duplicate.
{
  const found = async () => (await call('/api/progress', { headers: bob })).applications.map((item) => [item.id, item.stage]);
  const waiting = (id, prepared, note = null) => {
    insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at)
      VALUES (?, 'bob', 'Synthetic Media', 'Waiting Role', 'Dublin', 'https://jobs.example.com/w', '', 'pending', ?)`, id, at);
    if (!prepared) return;
    insert("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES (?, 'bob', ?, 'w.pdf', 10, ?)", 'cv-' + id, id, at);
    insert('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'cv-' + id, id);
    if (note) insert("INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at) VALUES (?, 'bob', 'closed', ?, ?, ?)", id, note, at, at);
  };
  waiting('w-no-cv', false); waiting('w-ready', true); waiting('w-dropped', true, 'Dropped: duplicate. Already applied.');
  assert.deepEqual(await found(), [['w-ready', 'shortlisted']]);
  sql.exec("DELETE FROM applydesk_queue; UPDATE matches SET review_cv_id = NULL WHERE id LIKE 'w-%'; DELETE FROM application_cv_versions WHERE id LIKE 'cv-w-%'; DELETE FROM matches WHERE id LIKE 'w-%'");
}

// ---------- 2. Employer updates ----------
insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at)
  VALUES ('m-a', 'alice', 'Synthetic Bank', 'Data Analyst', 'Dublin', 'https://jobs.example.com/a', '', 'approved', ?, ?),
         ('m-b', 'bob', 'Synthetic Media', 'Sales Rep', 'Dublin', 'https://jobs.example.com/b', '', 'approved', ?, ?)`, at, at, at, at);
insert(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_missing_json, ats_kind)
  VALUES ('cv-a', 'alice', 'm-a', 'alice-bank.pdf', 10, ?, 87, '["dbt"]', 'ats-hound')`, at);
insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id, submitted_on)
  VALUES ('a-a', 'm-a', 'submitted', '', '', ?, ?, 'cv-a', ?), ('a-b', 'm-b', 'submitted', '', '', ?, ?, NULL, ?)`, at, at, today, at, at, today);
const add = (id, data, headers = owner, status = 201) => call(`/api/staff/applications/${id}/updates`, { method: 'POST', headers, data }, status);
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const received = (await add('a-a', { category: 'received', from: 'noreply@bank.example.com', subject: 'Thanks for applying', receivedOn: yesterday })).update;
assert.deepEqual([received.label, received.source, received.receivedAt], ['Application received', 'team', yesterday + 'T12:00:00.000Z']);
const invite = (await add('a-a', { category: 'interview', sender: 'talent@bank.example.com', subject: 'Interview <b>invite</b>', receivedAt: at }, mate)).update;
assert.equal(invite.addedBy, 'mate@example.com');
for (const [data, why] of [[{ category: 'hired', receivedOn: today }, 'category'], [{ category: 'info' }, 'date'], [{ category: 'info', receivedOn: 'soon' }, 'date'],
  [{ category: 'info', receivedOn: '2099-01-01' }, 'future'], [{ category: 'info', receivedOn: '2019-12-31' }, 'old'], [{ category: 'info', receivedOn: today, subject: 's'.repeat(201) }, 'subject'],
  [{ category: 'info', receivedOn: today, from: { a: 1 } }, 'sender']]) await add('a-a', data, owner, 422);
await add('missing', { category: 'info', receivedOn: today }, owner, 404);
await add('a-a', { category: 'info', receivedOn: today }, bookings, 403);
await add('a-a', { category: 'info', receivedOn: today }, alice, 403);
// The person sees every one among the dated steps of the job, with who sent it and its subject: found and sent first, then what came back, in
// the order of its dates. Nobody sees another person's.
const [aliceRow, ...others] = (await call('/api/progress', { headers: alice })).applications;
assert.deepEqual([aliceRow.id, others], ['m-a', []]);
assert.deepEqual(aliceRow.timeline, [{ stage: 'shortlisted', date: at }, { stage: 'submitted', date: today },
  { stage: 'submitted', date: yesterday + 'T12:00:00.000Z', note: 'Application received', kind: 'received', sender: 'noreply@bank.example.com', subject: 'Thanks for applying' },
  { stage: 'interview', date: at, note: 'Interview invitation', kind: 'interview', sender: 'talent@bank.example.com', subject: 'Interview <b>invite</b>' }]);
const bobRows = (await call('/api/progress', { headers: bob })).applications;
assert.deepEqual(bobRows.map((row) => [row.id, row.timeline.filter((step) => step.kind)]), [['m-b', []]]);
await call('/api/staff/candidates/alice/progress', { headers: bob }, 403);
// The team has each one with its sender and subject, and the score of the CV that was sent.
const team = (await call('/api/staff/candidates/alice/progress', { headers: owner })).applications.find((row) => row.applicationId === 'a-a');
assert.deepEqual(team.updates.map((row) => row.category), ['interview', 'received']);
assert.deepEqual(team.updates[1], { id: received.id, category: 'received', label: 'Application received', sender: 'noreply@bank.example.com',
  subject: 'Thanks for applying', receivedAt: yesterday + 'T12:00:00.000Z', source: 'team', addedBy: 'owner@example.com' });
assert.deepEqual([team.status, team.submittedOn], ['submitted', today]);
assert(team.timeline.some((step) => step.stage === 'interview' && step.note === 'Interview invitation'));
assert.deepEqual([team.cvVersionId, team.atsScore, team.atsKind, team.atsMissing], ['cv-a', 87, 'ats-hound', ['dbt']]);
const progressRow = (await call('/api/staff/progress', { headers: owner })).customers.find((row) => row.id === 'alice');
assert.deepEqual([progressRow.serviceMode, progressRow.appliedTotal, progressRow.interviews, progressRow.offers, progressRow.lastUpdate], ['active', 1, 1, 0, at], 'an invitation counts, also when nobody changed the status');
// Only owners delete, and the log keeps who did each.
await call(`/api/staff/application-updates/${received.id}`, { method: 'DELETE', headers: mate }, 403);
await call(`/api/staff/application-updates/${received.id}`, { method: 'DELETE', headers: owner }, 204);
await call(`/api/staff/application-updates/${received.id}`, { method: 'DELETE', headers: owner }, 404);
assert.deepEqual((await call('/api/staff/candidates/alice/progress', { headers: owner })).applications.find((row) => row.applicationId === 'a-a').updates.map((row) => row.category), ['interview']);
assert.deepEqual(sql.prepare("SELECT action, actor_email AS actor FROM staff_activity WHERE action LIKE 'Employer update%' AND candidate_id = 'alice' ORDER BY id").all().map((row) => row.action + ' by ' + row.actor),
  ['Employer update recorded: application received by owner@example.com', 'Employer update recorded: interview invitation by mate@example.com', 'Employer update deleted by owner@example.com']);
console.log('Passed employer updates: team adds (owner and admins), checked kind, date and lengths, the person\'s own page, '
  + 'the team panel, owner-only delete and the log.');

// ---------- 3. Weekly report email ----------
// The reports themselves (who gets one, what they say, the list, the page): check-customer-reports.mjs. Here: how a weekly one is sent.
const sent = [];
const failFor = new Set();
const MAIL = { async send(message) { if (failFor.has(message.to)) throw Object.assign(new Error('rejected'), { code: 'E_DELIVERY_FAILED' }); sent.push(message); return { messageId: 'm-' + sent.length }; } };
const mailEnv = { ...env, MAIL, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example' };
const weeklyOf = (answer) => answer.reports.filter((item) => item.kind === 'weekly').map(({ state, note }) => [state, note]);
const reportsOf = (id, useEnv) => call('/api/staff/candidates/' + id + '/reports', { headers: owner }, 200, useEnv);
// No sender: the report is queued, and Operations says so.
const queued = await call('/api/staff/candidates/alice/weekly-email', { method: 'POST', headers: owner, data: {} });
assert.deepEqual([queued.state, queued.mail.ready, weeklyOf(queued)], ['queued', false, [['waiting', undefined]]]);
const key = 'weekly-alice-' + today + '-team';
const snapshot = JSON.parse(sql.prepare('SELECT payload_json AS p FROM service_mail WHERE id = ?').get(key).p);
assert.deepEqual(snapshot.roles, [{ company: 'Synthetic Bank', role: 'Data Analyst', status: 'interview' }], 'without the score of the CV, which is for the team');
assert.deepEqual(snapshot.replies.map((item) => item.category), ['interview invitation']);
// A sender with only one of its two settings is not a sender.
for (const half of [{ MAIL }, { GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example' }]) assert.deepEqual((await reportsOf('alice', { ...env, ...half })).mail, { ready: false, sender: null });
// With the sender: the same day's report goes out once, from GradHarbour, with replies to the public address.
const out = await call('/api/staff/candidates/alice/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv);
assert.deepEqual([out.state, out.mail.ready, weeklyOf(out), sent.length], ['sent', true, [['emailed', undefined]], 1]);
assert.deepEqual({ to: sent[0].to, from: sent[0].from, subject: sent[0].subject, replyTo: sent[0].replyTo },
  { to: 'alice@example.com', from: { email: 'updates@gradharbour.example', name: 'GradHarbour' }, subject: 'Your GradHarbour weekly report', replyTo: 'gradharbour@example.com' });
assert.match(sent[0].text, /Data Analyst at Synthetic Bank · interview$/m);
assert.match(sent[0].text, /Data Analyst at Synthetic Bank · interview invitation/);
assert.doesNotMatch(sent[0].text, /ATS|keyword|out of 100/i);
assert.match(sent[0].text, /Thanks,\nThe GradHarbour team$/);
assert.doesNotMatch(sent[0].text, /<b>|guarantee|automated/i);
assert.equal((await call('/api/staff/candidates/alice/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv)).state, 'already-sent');
assert.equal(sent.length, 1);
assert(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Weekly report queued' AND candidate_id = 'alice'").get().n >= 2);
// A refused message is counted and tried again; the service off means no weekly report at all.
failFor.add('bob@example.com');
const refused = await call('/api/staff/candidates/bob/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv);
assert.equal(refused.state, 'failed');
assert.match(weeklyOf(refused)[0].join(': '), /^waiting: Tried 1 time/, 'the team sees that it did not go yet');
assert.equal(sql.prepare("SELECT attempts FROM service_mail WHERE id = ?").get('weekly-bob-' + today + '-team').attempts, 1);
failFor.clear();
assert.equal((await call('/api/staff/candidates/bob/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv)).state, 'sent');
assert.match((await call('/api/staff/candidates/dan/weekly-email', { method: 'POST', headers: owner, data: {} }, 409, mailEnv)).error, /is paused and nothing was sent this week/);
await call('/api/staff/candidates/alice/weekly-email', { method: 'POST', headers: bookings, data: {} }, 403, mailEnv);
await call('/api/staff/candidates/nobody/weekly-email', { method: 'POST', headers: owner, data: {} }, 404, mailEnv);
await call('/api/staff/candidates/alice/weekly-email', { method: 'PUT', headers: owner, data: {} }, 405, mailEnv);
// Audit 17 Dec 2026: one weekly report a week. A customer got three in 15 hours: a Monday update that waited, a team
// "send now" from the next day, and another "send now". Now a "send now" within 6 days of the last one sent is
// refused as already sent, and when two wait for one customer only the newest goes; the older one is left.
const daysAgo = (n) => new Date(Date.now() - n * 86400000);
sql.prepare('UPDATE service_mail SET id = ?, sent_at = ? WHERE id = ?').run('weekly-bob-' + daysAgo(2).toISOString().slice(0, 10) + '-team', daysAgo(2).toISOString(), 'weekly-bob-' + today + '-team');
const tooSoon = await call('/api/staff/candidates/bob/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv);
assert.equal(tooSoon.state, 'already-sent', 'a weekly update went 2 days ago');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE id = ?").get('weekly-bob-' + today + '-team').n, 0, 'nothing new is queued');
const sentBefore = sent.length;
for (const [n, id] of [[4, 'weekly-dan-' + daysAgo(4).toISOString().slice(0, 10)], [3, 'weekly-dan-' + daysAgo(3).toISOString().slice(0, 10) + '-team']]) {
  sql.prepare("INSERT INTO service_mail (id, candidate_id, kind, next_at, payload_json) VALUES (?, 'dan', 'weekly', ?, ?)").run(id, daysAgo(n).toISOString(), JSON.stringify({ total: n, emailTotal: 0, roles: [], replies: [] }));
}
{
  const waits = [];
  await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.now() }, mailEnv, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}
assert.deepEqual(sent.slice(sentBefore).filter((m) => m.to === 'dan@example.com' && m.subject === 'Your GradHarbour weekly report').map((m) => /Applications sent: (\d+)/.exec(m.text)?.[1]), ['3'], 'only the newest waiting report is sent');
// Every counted application is listed, not the first 8 (the email said 10 confirmed and listed 8).
await call('/api/account', { method: 'POST', headers: person('finn') });
permit('finn', 'active', {});
for (let i = 0; i < 11; i++) {
  insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, 'finn', ?, ?, 'Dublin', ?, '', 'approved', ?, ?)`,
    'm-finn-' + i, 'Co ' + i, 'Role ' + i, 'https://jobs.example.com/finn/' + i, at, at);
  insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES (?, ?, 'submitted', '', '', ?, ?, ?)`,
    'a-finn-' + i, 'm-finn-' + i, at, at, today);
}
assert.equal((await call('/api/staff/candidates/finn/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv)).state, 'sent');
const finnMail = sent.filter((m) => m.to === 'finn@example.com').at(-1);
assert.match(finnMail.text, /\nApplications sent: 11\n/);
for (let i = 0; i < 11; i++) assert.match(finnMail.text, new RegExp('Role ' + i + ' at Co ' + i + ' '), 'role ' + i + ' is listed');
// Out of the Monday run below: stopped, as a paused customer still gets a report for a week with applications in it.
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'finn'").run();
// QA 23 Dec 2026 (E5): the 30-day lines follow the same rule as the week's lines. Hugo's three roles are not in the Apply queue; one has
// an interview the team set by hand (no employer email), one was applied for 40 days ago and has a reply this week.
await call('/api/account', { method: 'POST', headers: person('hugo') });
permit('hugo', 'active', {});
insert("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, team_decides, started_at, updated_by, updated_at) VALUES ('hugo', 1, 12, 1, ?, 'owner@example.com', ?)", at, at);
for (const [n, days, status] of [[0, 0, 'submitted'], [1, 10, 'interview'], [2, 40, 'submitted']]) {
  const applied = daysAgo(days).toISOString();
  insert(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, 'hugo', ?, 'Analyst', 'Dublin', ?, '', 'approved', ?, ?)`,
    'm-hugo-' + n, 'Firm ' + n, 'https://jobs.example.com/hugo/' + n, applied, applied);
  insert(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on, first_interview_at) VALUES (?, ?, ?, '', '', ?, ?, ?, ?)`,
    'a-hugo-' + n, 'm-hugo-' + n, status, applied, applied, applied.slice(0, 10), status === 'interview' ? at : null);
}
insert("INSERT INTO application_updates (id, application_id, candidate_id, category, sender, subject, received_at, source, added_by, created_at) VALUES ('u-hugo', 'a-hugo-2', 'hugo', 'rejection', '', '', ?, 'team', 'owner@example.com', ?)", at, at);
assert.equal((await call('/api/staff/candidates/hugo/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv)).state, 'sent');
const hugoMail = sent.filter((m) => m.to === 'hugo@example.com').at(-1).text;
assert.match(hugoMail, /\nApplications sent: 1\nEmployer replies: 2\nInterviews: 1\n/);
assert.match(hugoMail, /Of the 2 roles applied for in the 30 days to \d+ \w+, 1 has a reply so far \(50%\) and 1 an interview \(50%\)\./);
assert.match(hugoMail, /\nAnswers from employers:\n(?:- .*\n {2}https:.*\n)*- Analyst at Firm 2 · unsuccessful\n {2}https:\/\/\S+\/dashboard#applications\?job=\S+\n/, 'an answer this week to an application of 40 days ago');
// QA 23 Dec 2026 (B14): no weekly report once the paid service that covers applying has ended. The last paid week is still reported,
// and a customer with no service on record is not one whose service ended (everyone above).
const service = (id, name, expires, removed = null) => insert(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at, removed_at, removed_by)
  VALUES (?, ?, ?, '2026-01-01', ?, 'owner@example.com', ?, 'owner@example.com', ?, ?, ?)`, 'svc-' + id + '-' + name + '-' + expires, id, name, expires, at, at, removed, removed && 'owner@example.com');
const endedBefore = daysAgo(20).toISOString().slice(0, 10);
service('hugo', 'application-support', endedBefore);
service('hugo', 'cv-rewrite', '2030-01-01');
service('hugo', 'application-support', '2030-01-02', at);
sql.prepare("DELETE FROM service_mail WHERE candidate_id = 'hugo'").run();
assert.equal((await call('/api/staff/candidates/hugo/weekly-email', { method: 'POST', headers: owner, data: {} }, 409, mailEnv)).error, 'This customer’s paid service has ended.');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE candidate_id = 'hugo'").get().n, 0);
sql.prepare("UPDATE customer_services SET expires_on = ? WHERE id = ?").run(today, 'svc-hugo-application-support-' + endedBefore);
assert.equal((await call('/api/staff/candidates/hugo/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, mailEnv)).state, 'sent');
sql.prepare("DELETE FROM service_mail WHERE candidate_id = 'hugo'").run();
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'hugo'").run(); // back for one Monday below
// Audit 17 Dec 2026: two sends at the same moment (two presses of "send now" and the 5-minute tick) send one
// email. Each email is claimed before it is sent; only the claim's winner sends it.
await call('/api/account', { method: 'POST', headers: person('gail') });
permit('gail', 'active', {});
const slowSent = [];
const slowEnv = { ...mailEnv, MAIL: { async send(message) { await new Promise((resolve) => setTimeout(resolve, 150)); slowSent.push(message); return { messageId: 's' + slowSent.length }; } } };
{
  const waits = [];
  await Promise.all([
    call('/api/staff/candidates/gail/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, slowEnv),
    call('/api/staff/candidates/gail/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, slowEnv),
    worker.scheduled({ cron: '*/5 * * * *', scheduledTime: Date.now() }, slowEnv, { waitUntil: (promise) => waits.push(promise) }),
  ]);
  await Promise.all(waits);
}
assert.equal(slowSent.filter((m) => m.to === 'gail@example.com' && m.subject === 'Your GradHarbour weekly report').length, 1, 'one weekly email for two presses and a tick at once');
assert.ok(sql.prepare("SELECT sent_at FROM service_mail WHERE id = ?").get('weekly-gail-' + today + '-team').sent_at, 'and it is marked sent');
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'gail'").run(); // out of the Monday run below
sql.prepare("DELETE FROM service_mail WHERE candidate_id = 'dan' AND kind = 'weekly'").run();
console.log('Passed weekly email: queued without a sender, both sender settings needed, sent once a day from GradHarbour with scores and employer updates, failures retried, service off refused, roles.');

// ---------- 3b. Weekly email through the company Gmail bridge ----------
// With no Cloudflare sender but the Operations bridge on, the report is handed to the company Gmail, which sends it on
// its next run; the row is marked sent only when the bridge reports back.
const bridgeEnv = { ...env, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40) };
const bridge = (path, data, status = 200) => call('/api/bridge/' + path, { method: 'POST', data, headers: { Authorization: 'Bearer ' + 'k'.repeat(40) } }, status, bridgeEnv);
const erin = person('erin');
await call('/api/account', { method: 'POST', headers: erin });
permit('erin', 'active', {});
const erinKey = 'weekly-erin-' + today + '-team';
assert.deepEqual([(await reportsOf('erin', bridgeEnv)).mail.sender, (await reportsOf('erin', mailEnv)).mail.sender], ['gmail', 'cloudflare']);
const handed = await call('/api/staff/candidates/erin/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, bridgeEnv);
assert.deepEqual([handed.state, handed.mail, weeklyOf(handed)], ['handed', { ready: true, sender: 'gmail' }, [['waiting', undefined]]]);
assert.equal(sql.prepare('SELECT sent_at FROM service_mail WHERE id = ?').get(erinKey).sent_at, null);
assert.equal((await call('/api/staff/candidates/erin/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, bridgeEnv)).state, 'handed');
// Without the bridge key the bridge gets nothing; with it, the report comes after the team's emails, written from the saved week.
await call('/api/bridge/claim', { method: 'POST', data: {}, headers: { Authorization: 'Bearer ' + 'k'.repeat(40) } }, 404);
let claim = await bridge('claim', { quota: 50 });
let job = claim.jobs.find((item) => item.topic === 'weekly-update');
assert.match(job.id, /^w-[0-9a-f]{32}$/);
const firstId = job.id;
assert.deepEqual({ kind: job.kind, to: job.to, subject: job.subject, replyTo: job.replyTo }, { kind: 'mail', to: ['erin@example.com'], subject: 'Your GradHarbour weekly report', replyTo: 'gradharbour@example.com' });
assert.match(job.text, /\n\nThanks,\nThe GradHarbour team$/);
// Leased for 10 minutes: a second claim does not get it.
assert.equal((await bridge('claim', { quota: 50 })).jobs.filter((item) => item.topic === 'weekly-update').length, 0);
// A failed send is kept with its reason and tried again later under the same job id; a low Gmail quota holds it.
assert.deepEqual(await bridge('done', { id: job.id, lease: claim.lease, ok: false, error: 'Service invoked too many times' }), { saved: true, retry: true });
await bridge('done', { id: job.id, lease: claim.lease, ok: true }, 409);
assert.deepEqual(weeklyOf(await reportsOf('erin', bridgeEnv)), [['waiting', 'Tried 1 time: Service invoked too many times']]);
sql.prepare('UPDATE service_mail SET next_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), erinKey);
assert.equal((await bridge('claim', { quota: 5 })).jobs.length, 0);
claim = await bridge('claim', { quota: 50 });
job = claim.jobs.find((item) => item.topic === 'weekly-update');
assert.equal(job.id, firstId);
assert.deepEqual(await bridge('done', { id: job.id, lease: claim.lease, ok: true }), { saved: true });
await bridge('done', { id: job.id, lease: claim.lease, ok: true }, 409);
await bridge('done', { id: 'w-' + '0'.repeat(32), lease: claim.lease, ok: true }, 409);
const erinSent = sql.prepare('SELECT sent_at FROM service_mail WHERE id = ?').get(erinKey).sent_at;
assert.ok(erinSent);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Weekly report sent' AND candidate_id = 'erin'").get().n, 1);
assert.deepEqual((await reportsOf('erin', bridgeEnv)).reports.map(({ state, at, note }) => [state, at, note]), [['emailed', erinSent, undefined]]);
assert.equal((await call('/api/staff/candidates/erin/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, bridgeEnv)).state, 'already-sent');
assert.equal((await bridge('claim', { quota: 50 })).jobs.length, 0);
// A Cloudflare sender, when set, goes first: nothing more is handed to the bridge.
sql.prepare("DELETE FROM service_mail WHERE id = ?").run(erinKey);
sent.length = 0;
assert.equal((await call('/api/staff/candidates/erin/weekly-email', { method: 'POST', headers: owner, data: {} }, 200, { ...mailEnv, GRADHARBOUR_BRIDGE_KEY: 'k'.repeat(40) })).state, 'sent');
assert.deepEqual(sent.map((message) => message.to), ['erin@example.com']);
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'erin'").run();
console.log('Passed weekly email through the company Gmail bridge: leased after the team\'s emails, written from the saved week, one job id across tries, held on a low quota, errors shown, marked sent with the log, and Cloudflare first when set.');

// ---------- 4. The Monday run (cron) ----------
// On a Monday the run makes one report per customer whose service is on and sends it; a second run sends nothing more.
// That Monday is a fixed day, and somebody who joined after the week it reports gets no report for it: everyone here joined in November.
sql.exec("UPDATE candidates SET created_at = '2026-11-01T00:00:00.000Z'");
const RealDate = Date;
const monday = RealDate.parse('2026-12-14T08:00:00Z');
const waits = [];
const ctx = { waitUntil: (promise) => waits.push(promise) };
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [monday])); }
  static now() { return monday; }
};
try {
  sent.length = 0;
  await worker.scheduled({ cron: '0 8 * * *', scheduledTime: monday }, mailEnv, ctx);
  await Promise.all(waits.splice(0));
  assert.deepEqual(sent.map((message) => message.to).sort(), ['alice@example.com', 'bob@example.com']);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE id LIKE 'weekly-%-2026-12-14' AND sent_at IS NOT NULL").get().n, 2);
  await worker.scheduled({ cron: '0 8 * * *', scheduledTime: monday }, mailEnv, ctx);
  await Promise.all(waits.splice(0));
  assert.equal(sent.length, 2);
  // Without a sender the run still queues, and nothing is lost: the rows wait.
  sql.prepare("DELETE FROM service_mail WHERE id LIKE 'weekly-%-2026-12-14'").run();
  await worker.scheduled({ cron: '0 8 * * *', scheduledTime: monday }, env, ctx);
  await Promise.all(waits.splice(0));
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE id LIKE 'weekly-%-2026-12-14' AND sent_at IS NULL").get().n, 2);
  // With only the company Gmail bridge, the same run leaves them for the bridge, which sends both on its next run.
  await worker.scheduled({ cron: '0 8 * * *', scheduledTime: monday }, bridgeEnv, ctx);
  await Promise.all(waits.splice(0));
  const mondayClaim = await bridge('claim', { quota: 50 });
  const weekly = mondayClaim.jobs.filter((item) => item.topic === 'weekly-update');
  assert.deepEqual(weekly.map((item) => item.to[0]).sort(), ['alice@example.com', 'bob@example.com']);
  for (const item of weekly) await bridge('done', { id: item.id, lease: mondayClaim.lease, ok: true });
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE id LIKE 'weekly-%-2026-12-14' AND sent_at IS NOT NULL").get().n, 2);
  // QA 17 Dec 2026 (H10): more active customers than one run takes. The Monday run queues the first ones and is recorded as
  // not finished; the hourly ops run carries on until every customer has an update, then records the weekly run as done.
  const many = Array.from({ length: 110 }, (_, index) => 'zz-many-' + String(index).padStart(3, '0'));
  for (const id of many) {
    sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', '2026-11-01T00:00:00.000Z');
    sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, ?, '{}', ?)")
      .run(id, 'cv-' + id, '2026-11-01T00:00:00.000Z');
  }
  const queuedMany = () => sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE id LIKE 'weekly-zz-many-%-2026-12-14'").get().n;
  const weeklyRuns = () => sql.prepare("SELECT status FROM ops_runs WHERE job = 'weekly' ORDER BY started_at, rowid").all().map((row) => row.status);
  const runsBefore = weeklyRuns().length;
  await worker.scheduled({ cron: '0 8 * * *', scheduledTime: monday }, env, ctx);
  await Promise.all(waits.splice(0));
  assert.equal(queuedMany(), 20, 'one run takes a part');
  assert.deepEqual(weeklyRuns().slice(runsBefore), ['failed'], 'a part is recorded as not done');
  const hourly = async (ms) => {
    await worker.scheduled({ cron: '15 * * * *', scheduledTime: ms }, env, ctx);
    await Promise.all(waits.splice(0));
  };
  const parts = ['failed', 'failed', 'failed', 'failed', 'failed', 'ok'];
  for (let hour = 1; hour < parts.length; hour += 1) await hourly(monday + (15 + hour * 60) * 60000);
  assert.equal(queuedMany(), many.length, 'every customer gets the report');
  assert.deepEqual(weeklyRuns().slice(runsBefore), parts, 'and the run is recorded as done');
  await hourly(monday + 435 * 60000);
  assert.deepEqual(weeklyRuns().slice(runsBefore), parts, 'nothing more to do');
  sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id LIKE 'zz-many-%'").run();
  // QA 23 Dec 2026 (B14): the week reported on 14 December is 7 to 13 December. A service that ended on the 6th gets no update, one
  // that ended on the 7th does.
  sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'hugo'").run();
  const hugoQueued = () => sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE id = 'weekly-hugo-2026-12-14'").get().n;
  for (const [ends, updates] of [['2026-12-06', 0], ['2026-12-07', 1]]) {
    sql.prepare("UPDATE customer_services SET expires_on = ? WHERE candidate_id = 'hugo' AND service = 'application-support' AND removed_at IS NULL").run(ends);
    await worker.scheduled({ cron: '0 8 * * *', scheduledTime: monday }, env, ctx);
    await Promise.all(waits.splice(0));
    assert.equal(hugoQueued(), updates, 'service ended ' + ends);
  }
  sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'hugo'").run();
} finally {
  globalThis.Date = RealDate;
}

// ---------- 5. The daily cleanup (the same cron, every day) ----------
// Old website messages, leads, call bookings and rate-limit entries go on the privacy notice's schedule even when no form
// arrives. Customers' leads and calls stay, and so do calls of a lead updated in the last 12 months. A weekday run sends
// no weekly update.
const tuesday = RealDate.parse('2026-12-15T08:00:00Z');
const day = 86400000;
const stamp = (ms) => new RealDate(ms).toISOString();
const addEnquiry = (id, ageDays) => sql.prepare('INSERT INTO public_enquiries (id, reply_email, message, created_at) VALUES (?, ?, ?, ?)')
  .run(id, id + '@example.com', 'Synthetic message', stamp(tuesday - ageDays * day));
const addLead = (id, ageDays, status, enquiryId = null) => sql.prepare(`INSERT INTO funnel_leads (id, enquiry_id, name, email, country,
  visa_type, target_role, blocker, recommended_service, score, consent_version, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, 'IE', 'Stamp 2', 'Data Analyst', 'no_replies', 'cv', 50, 'fit-check-v1', ?, ?, ?)`)
  .run(id, enquiryId, 'Synthetic ' + id, id + '@example.com', status, stamp(tuesday - (ageDays + 5) * day), stamp(tuesday - ageDays * day));
const addCall = (id, ageDays, leadId = null) => sql.prepare('INSERT INTO intro_calls (id, lead_id, name, email, starts_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
  .run(id, leadId, 'Synthetic ' + id, id + '@example.com', stamp(tuesday - ageDays * day), stamp(tuesday - (ageDays + 2) * day));
addEnquiry('enq-old', 91);
addEnquiry('enq-new', 89);
addLead('lead-old', 366, 'contacted', 'enq-old');
addLead('lead-old-customer', 400, 'converted');
addLead('lead-recent', 200, 'new', 'enq-new');
addLead('lead-closed-364', 364, 'closed');
addCall('call-old', 370);
addCall('call-of-old-lead', 380, 'lead-old');
addCall('call-of-customer', 420, 'lead-old-customer');
addCall('call-of-recent-lead', 381, 'lead-recent');
sql.prepare("INSERT INTO intro_calls (id, name, email, starts_at, created_at, kind, candidate_id) SELECT 'call-session', 'Synthetic session', 'session@example.com', ?, ?, 'session', id FROM candidates ORDER BY id LIMIT 1")
  .run(stamp(tuesday - 500 * day), stamp(tuesday - 502 * day));
addCall('call-new', 30);
const windowNow = Math.floor(tuesday / 900000);
sql.prepare('INSERT INTO signup_rate_limits (bucket, window, attempts) VALUES (?, ?, 1), (?, ?, 1), (?, ?, 1)')
  .run('a'.repeat(64), windowNow - 96, 'b'.repeat(64), windowNow - 1, 'c'.repeat(64), windowNow);
const left = (table, prefix) => sql.prepare(`SELECT id FROM ${table} WHERE id LIKE ? ORDER BY id`).all(prefix + '%').map((row) => row.id);
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [tuesday])); }
  static now() { return tuesday; }
};
try {
  sent.length = 0;
  const weeklyRows = () => sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE kind = 'weekly'").get().n;
  const weeklyBefore = weeklyRows();
  for (let run = 0; run < 2; run++) {
    await worker.scheduled({ cron: '0 8 * * *', scheduledTime: tuesday }, mailEnv, ctx);
    await Promise.all(waits.splice(0));
    assert.deepEqual(left('public_enquiries', 'enq-'), ['enq-new']);
    assert.deepEqual(left('funnel_leads', 'lead-'), ['lead-closed-364', 'lead-old-customer', 'lead-recent']);
    assert.deepEqual(left('intro_calls', 'call-'), ['call-new', 'call-of-customer', 'call-of-recent-lead', 'call-session']);
    assert.deepEqual(sql.prepare("SELECT bucket FROM signup_rate_limits WHERE bucket IN (?, ?, ?)").all('a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64))
      .map((row) => row.bucket[0]), ['c']);
    assert.equal(sql.prepare("SELECT enquiry_id FROM funnel_leads WHERE id = 'lead-recent'").get().enquiry_id, 'enq-new');
    assert.equal(sent.length, 0, 'no weekly update on a Tuesday');
    assert.equal(weeklyRows(), weeklyBefore);
  }
  // A cleanup error is logged and does not stop the Monday updates.
  const broken = { ...mailEnv, DB: { ...mailEnv.DB, batch: () => { throw new Error('Synthetic cleanup failure'); } } };
  const errors = [];
  const realError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await worker.scheduled({ cron: '0 8 * * *', scheduledTime: tuesday }, broken, ctx);
    await Promise.all(waits.splice(0));
  } finally {
    console.error = realError;
  }
  assert.deepEqual(errors, ['Daily cleanup failed: Error']);
} finally {
  globalThis.Date = RealDate;
}
console.log('Passed the daily cleanup: website messages after 90 days, leads and free call bookings after 12 months unless the person became a customer, customer sessions kept, stale rate-limit entries, twice with the same result, no weekly update on a weekday, and a failed cleanup logged.');
const config = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
// 08:00 daily is the cleanup plus, on Mondays, the weekly run; 07:00 daily the service emails
// (server/check-service-emails.mjs); the 5-minute cron the automations tick (server/automations.mjs), which never starts
// the weekly run; 15 minutes past every hour the ops self-check, with the backup and retention at 03:15 (server/ops-alerts.mjs).
assert.match(config, /"triggers": \{ "crons": \["0 8 \* \* \*", "0 7 \* \* \*", "\*\/5 \* \* \* \*", "15 \* \* \* \*"\] \}/);
console.log('Passed the Monday run: one update per active customer, sent once, queued when no sender is set up, sent by the company Gmail bridge when it is the sender, and the cron trigger in wrangler.jsonc.');
