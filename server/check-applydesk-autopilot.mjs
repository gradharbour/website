import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// ApplyJet autopilot switch (spec 2026-12-13): per customer Start / Pause, a daily cap, and a plain state that says why
// it cannot start. Operations only (permission 'ops'). Synthetic people only.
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
    if (this.args.length > 100) throw new Error('too many SQL variables (D1 allows 100 bound parameters)');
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
const mails = [];
let mailFail = false;
let mailFailTo = null;
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put() {}, get() { return null; }, delete() {} }, MAIL: { async send(message) { if (mailFail || (mailFailTo && message.to === mailFailTo)) throw new Error('mail down'); mails.push(message); return { messageId: 'm' }; } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com' };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
const bookings = person('desk');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const result = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(result));
  return result;
}
for (const id of ['owner', 'akshay', 'desk']) await call('/api/account', { method: 'POST', headers: person(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'akshay@example.com', role: 'admin', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });

const at = new Date().toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
// The application answers (Task 16) every customer needs before Start: phone, city, visa, notice, expected pay and education.
const profile = JSON.stringify({ name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin', phone: '+353 85 000 0000', city: 'Dublin', visaType: 'eu-eea-uk',
  noticePeriod: '2-weeks', expectedPay: 42000, educationLevel: 'master', educationSubject: 'Data Analytics', educationSchool: 'University College Dublin', educationYear: 2026 });
function customer(id, { cv = true, mode = 'active', service = true, facts = true } = {}) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', at);
  if (cv) sql.prepare('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 10, ?)').run(id, 'cv-' + id, 'cv.pdf', at);
  if (mode) sql.prepare('INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, ?, ?, ?)')
    .run(id, mode, cv ? 'cv-' + id : '', facts ? profile : JSON.stringify({ name: 'X', roles: '', locations: '' }), at);
  if (service) sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, day(-1), day(30), at, at);
  return `/api/staff/candidates/${id}/autopilot`;
}
const put = (path, data, headers = admin, status = 200) => call(path, { method: 'PUT', headers, data }, status);

// Permission: bookings staff and strangers cannot read or change it.
const ready = customer('c-ready');
await call(ready, { headers: bookings }, 403);
await call(ready, { headers: person('stranger') }, 403);
await put(ready, { action: 'start', version: 0 }, bookings, 403);

// States say what is missing.
let view = await call(ready, { headers: admin });
assert.deepEqual([view.autopilot.state, view.autopilot.missing, view.autopilot.dailyCap, view.autopilot.version, view.autopilot.mailbox],
  ['ready', [], 12, 0, false]); // default 12 a day (master prompt, Phase 0)
await call('/api/staff/candidates/nobody/autopilot', { headers: admin }, 404);

// Start refused without a CV (409, message names the CV), nothing written.
const noCv = customer('c-nocv', { cv: false });
const refused = await put(noCv, { action: 'start', version: 0 }, admin, 409);
assert.match(refused.error ?? refused.message ?? JSON.stringify(refused), /CV/);
assert.equal((await call(noCv, { headers: admin })).autopilot.state, 'missing-cv');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_autopilot WHERE candidate_id = ?').get('c-nocv').n, 0);
assert.equal((await call(customer('c-service-off', { mode: null }), { headers: admin })).autopilot.state, 'service-off');
assert.equal((await call(customer('c-facts', { facts: false }), { headers: admin })).autopilot.state, 'no-facts');

// Start refused without a live paid service.
const noService = customer('c-nosvc', { service: false });
await put(noService, { action: 'start', version: 0 }, admin, 409);
assert.equal((await call(noService, { headers: admin })).autopilot.state, 'service-ended');
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-nosvc', ?)").run(at);

// Start works when ready: running, version 1, one audit row.
const started = await put(ready, { action: 'start', version: 0 });
assert.deepEqual([started.autopilot.state, started.autopilot.version], ['running', 1]);
assert.equal(sql.prepare("SELECT daily_cap FROM applydesk_autopilot WHERE candidate_id = 'c-ready'").get().daily_cap, 12, 'a first start stores 12, not the column default 8');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet started' AND subject_id = 'c-ready' AND actor_email = 'akshay@example.com'").get().n, 1);

// A stale version is refused with the exact message and changes nothing.
const stale = await put(ready, { action: 'pause', version: 0 }, admin, 409);
assert.equal(stale.error ?? stale.message, 'Someone else changed ApplyJet for this customer. Reload to see it.');
assert.equal((await call(ready, { headers: admin })).autopilot.state, 'running');

// Pause works.
const paused = await put(ready, { action: 'pause', version: 1 });
assert.deepEqual([paused.autopilot.state, paused.autopilot.version], ['paused', 2]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet paused' AND subject_id = 'c-ready'").get().n, 1);

// Cap must be 1 to 20.
for (const bad of [0, 21, 2.5, '8', null]) await put(ready, { action: 'cap', version: 2, dailyCap: bad }, admin, 422);
const capped = await put(ready, { action: 'cap', version: 2, dailyCap: 15 });
assert.deepEqual([capped.autopilot.dailyCap, capped.autopilot.version], [15, 3]);
await put(ready, { action: 'dance', version: 3 }, admin, 422);

// The owner can too; a running customer whose paid service ends shows service-ended.
await put(ready, { action: 'start', version: 3 }, owner);
sql.prepare("UPDATE customer_services SET removed_by = 'owner@example.com', removed_at = ? WHERE candidate_id = 'c-ready'").run(at);
assert.equal((await call(ready, { headers: admin })).autopilot.state, 'service-ended');

// Mailbox flag follows a connected job mailbox.
sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES ('c-ready', 'riya@mail.example', 'x', ?)").run(at);
assert.equal((await call(ready, { headers: admin })).autopilot.mailbox, true);

// Fix round 1: cap leaves the stored switch alone, paused comes from started_at, running is exposed, deletion ends the service.
const blocked = customer('c-blocked');
assert.equal((await put(blocked, { action: 'start', version: 0 })).autopilot.running, true);
sql.prepare("DELETE FROM candidate_cvs WHERE candidate_id = 'c-blocked'").run();
const blockedView = (await call(blocked, { headers: admin })).autopilot;
assert.deepEqual([blockedView.state, blockedView.running], ['missing-cv', true]);
const blockedCap = await put(blocked, { action: 'cap', version: 1, dailyCap: 5 });
assert.deepEqual([blockedCap.autopilot.running, blockedCap.autopilot.dailyCap], [true, 5]);
assert.equal(sql.prepare("SELECT running FROM applydesk_autopilot WHERE candidate_id = 'c-blocked'").get().running, 1);
const capFirst = customer('c-capfirst');
const capOnly = await put(capFirst, { action: 'cap', version: 0, dailyCap: 4 });
assert.deepEqual([capOnly.autopilot.state, capOnly.autopilot.running], ['ready', false]);
assert.equal(sql.prepare("SELECT started_at FROM applydesk_autopilot WHERE candidate_id = 'c-capfirst'").get().started_at, null);
await put(capFirst, { action: 'start', version: 1 });
assert.notEqual(sql.prepare("SELECT started_at FROM applydesk_autopilot WHERE candidate_id = 'c-capfirst'").get().started_at, null);
assert.deepEqual(await put(capFirst, { action: 'pause', version: 2 }).then((r) => [r.autopilot.state, r.autopilot.running]), ['paused', false]);
sql.prepare("DELETE FROM staff_activity WHERE subject_id = 'c-capfirst'").run();
assert.equal((await call(capFirst, { headers: admin })).autopilot.state, 'paused');
const deleting = customer('c-deleting');
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-deleting', ?)").run(at);
const deletingView = (await call(deleting, { headers: admin })).autopilot;
assert.equal(deletingView.state, 'service-ended');
assert(deletingView.missing.some((text) => /deleted/.test(text)));
await put(deleting, { action: 'start', version: 0 }, admin, 409);

// Queue accepts the Reply state (a later task moves rows there).
sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('m1', 'c-ready', 'Acme', 'Analyst', 'Dublin', 'https://example.com/j', '', ?)").run(at);
sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES ('m1', 'c-ready', 'reply', ?, ?)").run(at, at);
assert.throws(() => sql.prepare("UPDATE applydesk_queue SET state = 'bogus' WHERE match_id = 'm1'").run());

// ---------- Task 3: settings and team approval (the team always decides roles) ----------
const SETTINGS = '/api/staff/applydesk/settings';
await call(SETTINGS, { headers: bookings }, 403);
await call(SETTINGS, { headers: person('stranger') }, 403);
let settings = await call(SETTINGS, { headers: admin });
assert.deepEqual([settings.settings.owner, 'teamDecidesLive' in settings.settings, settings.settings.parallel], [null, false, 4]);
await call(SETTINGS, { method: 'PUT', headers: admin, data: { owner: null, parallel: 4 } }, 403);
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'nobody@example.com', parallel: 4 } }, 422);
for (const bad of [0, 9, 2.5, '4']) await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, parallel: bad } }, 422);

// The standing-OK actions are gone: team-on and team-off are refused, and no setting gates the team.
const tm = customer('c-team');
await put(tm, { action: 'team-on', version: 0, channel: 'call', note: 'Agreed on the phone' }, admin, 422);
await put(tm, { action: 'team-off', version: 0 }, admin, 422);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_autopilot WHERE candidate_id = ?').get('c-team').n, 0);

// Owner sets the settings; the owner must be on the team. Admins get 403 above.
settings = await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'akshay@example.com', parallel: 6 } });
assert.deepEqual([settings.settings.owner, 'teamDecidesLive' in settings.settings, settings.settings.parallel], ['akshay@example.com', false, 6]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Changed ApplyJet settings%'").get().n, 1);
const view1 = await call(SETTINGS, { headers: admin });
const stale1 = await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, parallel: 6, version: 'old' } }, 409);
assert.match(stale1.error ?? stale1.message, /Reload/);
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'akshay@example.com', parallel: 6, version: view1.version } });

// Match fixtures: a role waiting in the queue, with or without a tailored CV.
let seq = 0;
function role(candidateId, { cv = true, closed = false, reason = null } = {}) {
  const id = 'tm' + (++seq);
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at, closed_at) VALUES (?, ?, 'Acme', 'Analyst', 'Dublin', ?, '', ?, ?)")
    .run(id, candidateId, 'https://example.com/' + id, at, closed ? at : null);
  if (cv) {
    sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES (?, ?, ?, 'tailored.pdf', 10, ?)").run('v-' + id, candidateId, id, at);
    sql.prepare('UPDATE matches SET review_cv_id = ? WHERE id = ?').run('v-' + id, id);
  }
  sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, reason, state_at, updated_at) VALUES (?, ?, 'ready-to-decide', ?, ?, ?)").run(id, candidateId, reason, at, at);
  return id;
}
const decide = (matchId, decision, headers = admin, status = 200) => call('/api/staff/apply-queue/' + matchId + '/decide', { method: 'POST', headers, data: { decision, ...(decision === 'decline' ? { reason: 'level' } : {}) } }, status);
// "Stop this application" on the customer's own dashboard.
const STOP = '/api/me/applications/stop';
const stop = (headers, matchId, status = 200) => call(STOP, { method: 'POST', headers, data: { matchId } }, status);
const events = (matchId) => sql.prepare('SELECT COUNT(*) AS n FROM match_decision_events WHERE match_id = ?').get(matchId).n;
const queueRow = (matchId) => sql.prepare('SELECT * FROM applydesk_queue WHERE match_id = ?').get(matchId);

const msg = (result) => result.error ?? result.message;
// The team decides with no consent, no customer confirmation and no setting; the confirm route is gone.
await call('/api/me/applydesk/confirm-team', { method: 'POST', headers: person('c-team'), data: {} }, 404);
const noOk = role('c-team');
await decide(noOk, 'approve', bookings, 403);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(noOk).decision, 'pending');
for (const path of ['/api/progress', '/api/me/details']) {
  assert.doesNotMatch(JSON.stringify(await call(path, { headers: person('c-team') })), /teamDecides|teamConfirm/i, path);
}
assert.equal('teamDecides' in (await call(tm, { headers: admin })).autopilot, false);

// Approve: needs a tailored CV, an open job; sets decision, decided_by and the queue state.
const noCvRole = role('c-team', { cv: false });
await decide(noCvRole, 'approve', admin, 409);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(noCvRole).decision, 'pending');
const closedRole = role('c-team', { closed: true });
await decide(closedRole, 'approve', admin, 409);
await decide(closedRole, 'decline', admin, 409);
await decide(noOk, 'maybe', admin, 422);
await decide('nope', 'approve', admin, 404);
const good = role('c-team');
const approved = await decide(good, 'approve');
assert.equal(approved.match.decision, 'approved');
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(good).decision, 'approved');
let q = queueRow(good);
assert.deepEqual([q.state, q.decided_by], ['ready-to-apply', 'akshay@example.com']);
assert.ok(q.decided_at && q.state_at);
assert.equal(events(good), 1);
const withReason = role('c-team', { reason: 'captcha' });
await decide(withReason, 'approve', owner);
assert.deepEqual([queueRow(withReason).state, queueRow(withReason).decided_by], ['needs-person', 'owner@example.com']);
const declinedRole = role('c-team', { cv: false });
await decide(declinedRole, 'decline');
assert.deepEqual([queueRow(declinedRole).state, sql.prepare('SELECT decision FROM matches WHERE id = ?').get(declinedRole).decision], ['closed', 'declined']);
// Deciding the same way again changes nothing and is not an error.
const again = await decide(good, 'approve');
assert.equal(again.already, true);
assert.equal(events(good), 1);
await decide(good, 'decline', admin, 409);

// The customer never decides: their own approve or decline is refused and changes nothing; the team's decision is the only one.
const own = role('c-team');
for (const decision of ['approved', 'declined']) {
  const refusedOwn = await call('/api/matches/' + own + '/decision', { method: 'POST', headers: person('c-team'), data: { decision, cvVersionId: 'v-' + own } }, 409);
  assert.equal(msg(refusedOwn), 'Our team decides on roles for you. You can only stop an application.');
}
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(own).decision, 'pending');
// A customer who never gave any OK is decided for the same way, and the team can approve straight away.
const solo = customer('c-solo');
const soloRole = role('c-solo');
await call('/api/matches/' + soloRole + '/decision', { method: 'POST', headers: person('c-solo'), data: { decision: 'approved', cvVersionId: 'v-' + soloRole } }, 409);
await decide(soloRole, 'approve');
assert.deepEqual([queueRow(soloRole).state, queueRow(soloRole).decided_by, events(soloRole)], ['ready-to-apply', 'akshay@example.com', 1]);
// The customer can still stop a role the team approved, before an application is recorded.
assert.deepEqual(await stop(person('c-solo'), soloRole), { stopped: true, matchId: soloRole });
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(soloRole).decision, 'declined');
// A paused customer, an ended service, an expired permit or deletion still block the team (eligibility is unchanged).
const pausedRole = role('c-solo');
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('c-solo', 0, 12, ?, 1, 'x', ?) ON CONFLICT(candidate_id) DO UPDATE SET running = 0, started_at = excluded.started_at").run(at, at);
assert.equal(msg(await decide(pausedRole, 'approve', admin, 409)), 'ApplyJet is paused for this customer.');
sql.prepare("UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = 'c-solo'").run();
await decide(pausedRole, 'decline');

// Back to no owner, as later checks expect.
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, parallel: 4 } });

// Fix round 1: one batch (decision + audit + queue), queue state guard.
// text: the whole action, or its start when it ends with % (not LIKE: D1 refuses a pattern over 50 bytes).
const audits = (subject, text) => sql.prepare('SELECT action FROM staff_activity WHERE subject_id = ?').all(subject)
  .filter(({ action }) => (text.endsWith('%') ? action.startsWith(text.slice(0, -1)) : action === text)).length;
const fx = customer('c-fix');
// The queue update only moves a row still waiting for the decision.
const applied = role('c-solo');
sql.prepare("UPDATE applydesk_queue SET state = 'applied' WHERE match_id = ?").run(applied);
await decide(applied, 'approve');
assert.equal(queueRow(applied).state, 'applied');
assert.equal(queueRow(applied).decided_by, null);
// Two staff approvers at once: one wins, one gets already, one decision event, one audit row.
const dup = role('c-solo');
const sends = ['192.0.2.210', '192.0.2.211'].map((addr, i) => worker.fetch(new Request(origin + '/api/staff/apply-queue/' + dup + '/decide', { method: 'POST',
  headers: { origin, ...(i ? owner : admin), 'content-type': 'application/json', 'CF-Connecting-IP': addr }, body: JSON.stringify({ decision: 'approve' }) }), env));
const dupResults = await Promise.all((await Promise.all(sends)).map(async (r) => [r.status, await r.json()]));
assert.deepEqual(dupResults.map(([status]) => status), [200, 200]);
assert.equal(dupResults.filter(([, body]) => body.already === true).length, 1);
assert.equal(events(dup), 1);
assert.equal(queueRow(dup).state, 'ready-to-apply');
// Each team decision writes exactly one audit row, in the same batch as the decision.
assert.equal(audits('c-team', 'ApplyJet team approved a role'), 2);

// ---------- Task 4: Apply queue API, take / release and state moves ----------
const QUEUE = '/api/staff/apply-queue';
await call('/api/account', { method: 'POST', headers: person('ben') });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'ben@example.com', role: 'admin', enabled: true } });
const ben = person('ben');
const q4 = customer('c-queue');
sql.prepare('UPDATE candidates SET email = ? WHERE id = ?').run('queue@example.com', 'c-queue');
sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('c-queue', 'Quinn Queue', 'Dublin', '', '', '', '', ?)").run(at);
// A role in a given queue state. approved matches have a tailored CV; ageHours moves state_at into the past.
function inState(state, { candidateId = 'c-queue', ageHours = 0, cv = true, reason = null, open = true } = {}) {
  const id = role(candidateId, { cv, reason });
  // Task 18: a role can be taken only when its posting was checked as open in the last 24 hours; most roles here are.
  if (open) sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES (?, 'check', ?)").run('applydesk-open:' + id, new Date().toISOString());
  if (state !== 'ready-to-decide') sql.prepare("UPDATE matches SET decision = 'approved', decided_at = ? WHERE id = ?").run(at, id);
  sql.prepare('UPDATE applydesk_queue SET state = ?, state_at = ? WHERE match_id = ?').run(state, new Date(Date.now() - ageHours * 3600000).toISOString(), id);
  return id;
}
// Task 18: Applied needs proof, so these older checks send a confirmation number unless a check names its own proof.
const move = (matchId, to, extra = {}, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/move', { method: 'POST', headers,
  data: { to, ...(to === 'applied' && !('confirmation' in extra) && !('screenSeen' in extra) ? { confirmation: 'REF-100200' } : {}), ...extra } }, status);
const take = (matchId, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/take', { method: 'POST', headers, data: {} }, status);
const release = (matchId, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/release', { method: 'POST', headers, data: {} }, status);

// Permission: ops only.
await call(QUEUE, { headers: bookings }, 403);
await call(QUEUE, { headers: person('stranger') }, 403);
await take(inState('ready-to-apply'), bookings, 403);
await move(inState('ready-to-apply'), 'closed', {}, bookings, 403);

// Take: one holder at a time, lasts 2 hours, release by the holder.
const t1 = inState('ready-to-apply');
const taken = await take(t1);
assert.equal(taken.item.takenBy, 'akshay@example.com');
assert.equal(msg(await take(t1, ben, 409)), 'akshay@example.com is working on this role.');
await take(t1); // the holder can take again
assert.equal(msg(await release(t1, ben, 409)), 'akshay@example.com is working on this role.');
sql.prepare("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?").run(new Date(Date.now() - 3 * 3600000).toISOString(), t1);
assert.equal((await call(QUEUE + '?state=ready-to-apply', { headers: ben })).items.find((i) => i.matchId === t1).takenBy, null);
assert.equal((await take(t1, ben)).item.takenBy, 'ben@example.com');
assert.equal((await release(t1, ben)).item.takenBy, null);
assert.deepEqual({ ...sql.prepare('SELECT taken_by, taken_at FROM applydesk_queue WHERE match_id = ?').get(t1) }, { taken_by: null, taken_at: null });
await take(t1);
assert.equal((await release(t1, owner)).item.takenBy, null); // the owner can release anyone's take
await take('nope', admin, 404);
await take(inState('closed'), admin, 409);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'ApplyJet took a role%' AND candidate_id = 'c-queue'").get().n >= 3, true);

// Moving needs the live take (the owner and agents are exempt); someone else's live take blocks you.
const m0 = inState('ready-to-apply');
assert.equal(msg(await move(m0, 'closed', {}, admin, 409)), 'Take this role before moving it.');
await take(m0, ben);
assert.equal(msg(await move(m0, 'closed', {}, admin, 409)), 'ben@example.com is working on this role.');
assert.equal(queueRow(m0).state, 'ready-to-apply');
sql.prepare("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?").run(new Date(Date.now() - 3 * 3600000).toISOString(), m0);
assert.equal(msg(await move(m0, 'closed', {}, ben, 409)), 'Take this role before moving it.'); // expired
assert.equal((await move(m0, 'closed', {}, owner)).item.state, 'closed');

// Every allowed move, in order of the spec table. Each writes the state, state_at, an audit row, and clears the take on applied or closed.
async function step(from, to, extra = {}, who = admin) {
  const id = inState(from, { reason: null });
  const email = who === admin ? 'akshay@example.com' : 'owner@example.com';
  if (who === admin) await take(id);
  sql.prepare('UPDATE applydesk_queue SET state_at = ? WHERE match_id = ?').run(new Date(Date.now() - 3600000).toISOString(), id);
  const before = queueRow(id);
  const result = await move(id, to, extra, who);
  const row = queueRow(id);
  assert.equal(result.item.state, to, from + ' to ' + to);
  assert.equal(row.state, to);
  assert.ok(row.state_at > before.state_at && row.updated_at >= row.state_at);
  if (to === 'applied' || to === 'closed') assert.deepEqual([row.taken_by, row.taken_at], [null, null], 'take cleared');
  else if (who === admin) assert.equal(row.taken_by, 'akshay@example.com');
  assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE subject_id = 'c-queue' AND actor_email = ? AND action = ?").get(email, 'ApplyJet moved a role to ' + QUEUE_LABEL[to]), 'audit ' + from + ' to ' + to);
  return { id, row };
}
const QUEUE_LABEL = { 'needs-person': 'Needs a person', 'waiting-customer': 'Waiting on customer', applied: 'Applied', reply: 'Reply', closed: 'Closed' };
const needs = await step('ready-to-apply', 'needs-person', { reason: 'captcha', note: 'Puzzle on the form' });
assert.deepEqual([needs.row.reason, needs.row.note], ['captcha', 'Puzzle on the form']);
const appliedFromReady = await step('ready-to-apply', 'applied');
await step('ready-to-apply', 'closed');
await step('needs-person', 'waiting-customer');
await step('needs-person', 'applied', {}, owner);
await step('needs-person', 'closed');
const back = await step('waiting-customer', 'needs-person', { reason: 'account' });
assert.equal(back.row.reason, 'account');
await step('waiting-customer', 'closed');
await step('applied', 'reply');
await step('applied', 'closed');
await step('reply', 'closed');

// Applied records the application through the existing path, once, in the same batch as the queue move.
const app = sql.prepare('SELECT a.status, a.cv_version_id AS cv, a.notes FROM applications a WHERE a.match_id = ?').get(appliedFromReady.id);
assert.deepEqual([app.status, app.cv], ['submitted', 'v-' + appliedFromReady.id]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Application recorded' AND candidate_id = 'c-queue'").get().n >= 2, true);
const withNotes = inState('ready-to-apply'); await take(withNotes);
await move(withNotes, 'applied', { note: 'Applied on the company site' });
assert.equal(sql.prepare('SELECT notes FROM applications WHERE match_id = ?').get(withNotes).notes, 'Confirmation number: REF-100200. Applied on the company site', 'the proof leads the application notes');

// Applied needs the approved role with its tailored CV; nothing moves when it cannot be recorded.
const noCvApplied = inState('ready-to-apply', { cv: false }); await take(noCvApplied);
await move(noCvApplied, 'applied', {}, admin, 409);
assert.equal(queueRow(noCvApplied).state, 'ready-to-apply');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applications WHERE match_id = ?').get(noCvApplied).n, 0);
const unapproved = inState('ready-to-apply'); await take(unapproved);
sql.prepare("UPDATE matches SET decision = 'pending' WHERE id = ?").run(unapproved);
await move(unapproved, 'applied', {}, admin, 409);
assert.equal(queueRow(unapproved).state, 'ready-to-apply');
const closedJob = inState('ready-to-apply'); await take(closedJob);
sql.prepare('UPDATE matches SET closed_at = ? WHERE id = ?').run(at, closedJob);
await move(closedJob, 'applied', {}, admin, 409);
assert.equal(queueRow(closedJob).state, 'ready-to-apply');

// Forbidden moves: 409 with the state labels, nothing changes. Forward only; ready-to-decide leaves through decide.
for (const [from, to, text] of [
  ['closed', 'needs-person', 'This role cannot move from Closed to Needs a person.'],
  ['ready-to-decide', 'applied', 'This role cannot move from Ready to decide to Applied.'],
  ['ready-to-decide', 'closed', 'This role cannot move from Ready to decide to Closed.'],
  ['waiting-customer', 'applied', 'This role cannot move from Waiting on customer to Applied.'],
  ['applied', 'needs-person', 'This role cannot move from Applied to Needs a person.'],
  ['ready-to-apply', 'waiting-customer', 'This role cannot move from Ready to apply to Waiting on customer.'],
  ['ready-to-apply', 'reply', 'This role cannot move from Ready to apply to Reply.'],
  ['reply', 'applied', 'This role cannot move from Reply to Applied.'],
  ['needs-person', 'needs-person', 'This role cannot move from Needs a person to Needs a person.'],
]) {
  const id = inState(from);
  assert.equal(msg(await move(id, to, to === 'needs-person' ? { reason: 'code' } : {}, owner, 409)), text);
  assert.equal(queueRow(id).state, from);
}
await move('nope', 'closed', {}, owner, 404);
// Bad input: 422.
const bad = inState('ready-to-apply'); await take(bad);
await move(bad, 'needs-person', {}, admin, 422);
for (const reason of ['robot', '', null, 5]) await move(bad, 'needs-person', { reason }, admin, 422);
await move(bad, 'needs-person', { reason: 'code', note: 'x'.repeat(501) }, admin, 422);
await move(bad, 'needs-person', { reason: 'code', note: 5 }, admin, 422);
await move(bad, 'ready-to-decide', {}, admin, 422);
await move(bad, 'dance', {}, admin, 422);
assert.equal(queueRow(bad).state, 'ready-to-apply');
for (const reason of ['captcha', 'sign-in', 'account', 'code', 'unreadable']) {
  const id = inState('ready-to-apply'); await take(id);
  assert.equal((await move(id, 'needs-person', { reason })).item.reason, reason);
}

// Queue list: Needs a person first, then the longest waiting, then what is finished, newest first; waitedHours; counts per state; takenBy
// only while live; deleting customers hidden.
sql.exec("DELETE FROM applydesk_queue");
const qa = inState('ready-to-apply', { ageHours: 30 });
const qb = inState('needs-person', { ageHours: 2, reason: 'captcha' });
const qc = inState('needs-person', { ageHours: 6, reason: 'sign-in' });
const qd = inState('ready-to-apply', { ageHours: 50 });
const qe = inState('closed', { ageHours: 100 });
await take(qb);
const listing = await call(QUEUE, { headers: admin });
assert.deepEqual(listing.items.map((i) => i.matchId), [qc, qb, qd, qa, qe]);
assert.deepEqual(listing.counts, { 'ready-to-decide': 0, 'ready-to-apply': 2, 'needs-person': 2, 'waiting-customer': 0, applied: 0, reply: 0, closed: 1 });
const first = listing.items[0];
assert.deepEqual([first.customer, first.company, first.role, first.state, first.reason, first.route, first.cvId, first.candidateId, first.takenBy],
  ['Quinn Queue', 'Acme', 'Analyst', 'needs-person', 'sign-in', null, 'v-' + qc, 'c-queue', null]);
assert.ok(Math.abs(first.waitedHours - 6) < 0.1, 'waitedHours ' + first.waitedHours);
assert.ok(Math.abs(listing.items[2].waitedHours - 50) < 0.1);
assert.equal(listing.items[1].takenBy, 'akshay@example.com');
const only = await call(QUEUE + '?state=ready-to-apply', { headers: admin });
assert.deepEqual(only.items.map((i) => i.matchId), [qd, qa]);
assert.equal(only.counts['needs-person'], 2);
await call(QUEUE + '?state=bogus', { headers: admin }, 422);
const gone = customer('c-gone');
const goneRole = inState('needs-person', { candidateId: 'c-gone' });
assert.equal((await call(QUEUE, { headers: admin })).counts['needs-person'], 3);
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-gone', ?)").run(at);
const hidden = await call(QUEUE, { headers: admin });
assert.equal(hidden.counts['needs-person'], 2);
assert.ok(!hidden.items.some((i) => i.matchId === goneRole));
// Without a profile the name is the one in the application form, where the team's own set-up keeps it (QA 23 Dec 2026, B12; it was
// the email address before). With no name anywhere the queue shows the email.
sql.prepare("DELETE FROM candidate_profiles WHERE candidate_id = 'c-queue'").run();
assert.equal((await call(QUEUE, { headers: admin })).items[0].customer, 'Riya Test');
const formName = (id, name) => sql.prepare("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.name', ?) WHERE candidate_id = ?").run(name, id);
formName('c-queue', '');
assert.equal((await call(QUEUE, { headers: admin })).items[0].customer, 'queue@example.com');
formName('c-queue', 'Riya Test');


// ---------- Task 5: notifications when a person is needed ----------
// The bundle keeps its functions private, so the check reads a copy of dist/server/index.js with one extra export line.
const bundle = new URL('../dist/server/index.js', import.meta.url);
const probe = new URL('../dist/server/_task5-probe.mjs', import.meta.url);
await writeFile(probe, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  "export const __probe = { taker: typeof applydeskTaker === 'function' ? applydeskTaker : null, reminders: typeof applydeskReminders === 'function' ? applydeskReminders : null, teamHours: typeof applydeskTeamHours === 'function' ? applydeskTeamHours : null };\nexport default createWorker("));
const { __probe: internals } = await import(probe.href);
await unlink(probe);
const fetched = [];
let resendStatus = 200;
globalThis.fetch = async (input, init = {}) => { const url = String(input?.url || input); fetched.push({ url, init }); return new Response('{"state":"accepted"}', { status: url === 'https://api.resend.com/emails' ? resendStatus : 200 }); };
env.GRADHARBOUR_ACCOUNT_ORIGIN = origin;
env.GRADHARBOUR_BRIDGE_KEY = 'b'.repeat(40);
env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30);
const teamMails = () => fetched.filter((item) => item.url === 'https://api.resend.com/emails').map((item) => JSON.parse(item.init.body));
const dublinToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date());
const tasksOf = (matchId) => sql.prepare("SELECT * FROM staff_tasks WHERE title LIKE 'ApplyJet: %' AND notes LIKE ? ORDER BY created_at, id").all('%match=' + matchId + '%');
const taskJobs = (taskId) => sql.prepare("SELECT * FROM crm_jobs WHERE topic = 'task-assigned' AND ref_id = ?").all(taskId);
const nameOf = (candidateId, name) => sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', '', '', '', '', ?)").run(candidateId, name, at);

// Carry-overs from the Task 4 review: take, release and move refuse a customer under deletion (404, like the list), and the
// take and release audit rows name the customer, not the role.
await take(goneRole, admin, 404);
await release(goneRole, admin, 404);
await move(goneRole, 'closed', {}, owner, 404);
assert.equal(queueRow(goneRole).state, 'needs-person');
const audited = inState('ready-to-apply', { candidateId: 'c-queue' });
await take(audited); await release(audited);
for (const action of ['ApplyJet took a role', 'ApplyJet released a role']) {
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM staff_activity WHERE action = ? AND subject_id = ?').get(action, 'c-queue').n >= 1, true, action + ' names the customer');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM staff_activity WHERE action = ? AND subject_id = ?').get(action, audited).n, 0, action + ' does not name the role');
}

// applydeskTaker: a live take by this person, an expired take, and someone else's take.
assert.equal(typeof internals.taker, 'function', 'applydeskTaker is reachable through the bundle copy');
customer('c-note');
nameOf('c-note', 'Nora Notify');
const holdRole = inState('ready-to-apply', { candidateId: 'c-note' });
sql.prepare("UPDATE applydesk_queue SET taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(new Date().toISOString(), holdRole);
assert.equal(await internals.taker(DB, 'akshay@example.com', 'c-solo'), false, 'a take on another customer does not count');
assert.equal(await internals.taker(DB, 'akshay@example.com', 'c-note'), true, 'live take');
assert.equal(await internals.taker(DB, 'ben@example.com', 'c-note'), false, 'someone else\'s take');
sql.prepare("UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?").run(new Date(Date.now() - 3 * 3600000).toISOString(), holdRole);
assert.equal(await internals.taker(DB, 'akshay@example.com', 'c-note'), false, 'expired take');
sql.prepare("UPDATE applydesk_queue SET taken_by = NULL, taken_at = NULL WHERE match_id = ?").run(holdRole);

// needs-person makes one task and one email: assigned to the owner, due today, never the customer's email or CV text.
const np = inState('ready-to-apply', { candidateId: 'c-note' });
await take(np);
await move(np, 'needs-person', { reason: 'sign-in' });
const [task1, ...extraTasks] = tasksOf(np);
assert.equal(extraTasks.length, 0);
assert.equal(task1.title, 'ApplyJet: Acme needs a person (sign-in)');
assert.deepEqual([task1.assignee_email, task1.status, task1.due_on], ['owner@example.com', 'todo', dublinToday]);
for (const part of ['Nora Notify', 'Acme', 'Analyst', 'the portal needs a sign-in', origin + '/staff#apply-queue?match=' + np]) assert.ok(task1.notes.includes(part), 'task notes name ' + part);
assert.ok(!/@|c-note/.test(task1.notes), 'no customer email in the task');
assert.equal(queueRow(np).task_id, task1.id);
assert.equal(taskJobs(task1.id).length, 0, 'no email per item: the team gets one digest an hour (Task 19)');

// Leaving Needs a person finishes the task (QA 23 Dec 2026, D8), so coming back makes one new task with the new reason: one open at a time.
await move(np, 'waiting-customer', {});
assert.equal(tasksOf(np)[0].status, 'done', 'the task is done once the role waits on the customer');
await move(np, 'needs-person', { reason: 'code' });
assert.equal(tasksOf(np).length, 2);
assert.equal(tasksOf(np).filter((task) => task.status !== 'done').length, 1, 'marked twice, still one open task');
const task2 = queueRow(np).task_id;
assert.notEqual(task2, task1.id);
assert.equal(taskJobs(task2).length, 0, 'and still no email per item');
// The owner setting decides who gets it.
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'akshay@example.com', parallel: 4 } });
const np2 = inState('ready-to-apply', { candidateId: 'c-note' });
await take(np2);
await move(np2, 'needs-person', { reason: 'account' });
assert.equal(tasksOf(np2)[0].assignee_email, 'akshay@example.com');
assert.equal(taskJobs(tasksOf(np2)[0].id).length, 0);
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, parallel: 4 } });

// Ask the customer: one email to the sign-in address (not the job mailbox) and a notice on their dashboard.
const askRole = inState('ready-to-apply', { candidateId: 'c-note' });
await take(askRole);
await move(askRole, 'needs-person', { reason: 'account' });
mails.length = 0;
await move(askRole, 'waiting-customer', { askCustomer: true, note: 'The portal needs an account in the job email.' });
assert.equal(queueRow(askRole).state, 'waiting-customer');
assert.equal(mails.length, 1);
assert.equal(mails[0].to, 'c-note@example.com');
assert.equal(mails[0].subject, 'Quick step needed for your Acme application');
assert.match(mails[0].text, /Acme/);
assert.match(mails[0].text, /dashboard/);
assert.match(mails[0].text, /do not send passwords or log-in codes/);
assert.doesNotMatch(mails[0].text, /one-time code|approv|permission/i);
const notice = sql.prepare("SELECT * FROM support_messages WHERE candidate_id = 'c-note'").all();
assert.equal(notice.length, 1, 'one dashboard notice');
assert.match(notice[0].reply, /Acme/);
assert.ok(sql.prepare('SELECT COUNT(*) AS n FROM support_replies WHERE message_id = ?').get(notice[0].id).n >= 1);
// Without askCustomer no email and no notice; askCustomer anywhere but waiting-customer is refused.
const quiet = inState('ready-to-apply', { candidateId: 'c-note' });
await take(quiet);
await move(quiet, 'needs-person', { reason: 'account' });
await move(quiet, 'waiting-customer', {});
assert.equal(mails.length, 1);
const refuse = inState('ready-to-apply', { candidateId: 'c-note' });
await take(refuse);
await move(refuse, 'needs-person', { reason: 'account', askCustomer: true }, admin, 422);
// The idempotency key is the role and the moment it went to the customer.
env.GRADHARBOUR_SERVICE_GATEWAY = 'https://gateway.example';
env.GRADHARBOUR_SERVICE_GATEWAY_KEY = 'g'.repeat(32);
const viaGateway = inState('ready-to-apply', { candidateId: 'c-note' });
await take(viaGateway);
await move(viaGateway, 'needs-person', { reason: 'sign-in' });
await move(viaGateway, 'waiting-customer', { askCustomer: true });
const gatewayCall = fetched.filter((item) => item.url === 'https://gateway.example/email').map((item) => JSON.parse(item.init.body));
assert.equal(gatewayCall.length, 1);
assert.equal(gatewayCall[0].idempotencyKey, 'applydesk-ask:' + viaGateway + ':' + queueRow(viaGateway).state_at);
delete env.GRADHARBOUR_SERVICE_GATEWAY;
// A customer email that fails does not undo the move; it is logged.
const logged = [];
const realError = console.error;
console.error = (...args) => { logged.push(args.join(' ')); };
mailFail = true;
const failing = inState('ready-to-apply', { candidateId: 'c-note' });
await take(failing);
await move(failing, 'needs-person', { reason: 'account' });
await move(failing, 'waiting-customer', { askCustomer: true });
mailFail = false;
console.error = realError;
assert.equal(queueRow(failing).state, 'waiting-customer');
assert.ok(logged.some((line) => /ApplyJet/.test(line)), 'the failed customer email is logged');

// Reminders (applydeskReminders(env, at)). The team gets ONE email for all roles that wait, every 4 hours in the support hours. Until 24 Dec
// 2026 it was one email for each role: 4 and 24 hours after it needed a person, and 24 hours after it was ready.
assert.equal(typeof internals.reminders, 'function', 'applydeskReminders exists');
sql.exec('DELETE FROM applydesk_queue');
fetched.length = 0; mails.length = 0;
const remind = () => internals.reminders(env, new Date().toISOString());
const stamp = (matchId) => Boolean(queueRow(matchId).reminded_at);
const clean = () => { fetched.length = 0; sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-remind%'"); };
// The support hours: Monday to Friday 10:00 to 18:00 in Ireland unless the team chose others, and never on a public holiday.
const weekdays = [1, 2, 3, 4, 5].map((day) => ({ day, start: '10:00', end: '18:00' }));
for (const [time, open, why] of [['2027-01-05T10:00:00.000Z', true, 'Tuesday 10:00'], ['2027-01-05T09:59:59.000Z', false, 'a second before'], ['2027-01-05T17:59:00.000Z', true, 'the last minute'],
  ['2027-01-05T18:00:00.000Z', false, 'the end'], ['2027-01-09T12:00:00.000Z', false, 'Saturday'], ['2027-01-01T12:00:00.000Z', false, 'New Year\'s Day, a Friday'],
  ['2027-07-06T09:00:00.000Z', true, '10:00 in Irish summer time'], ['2027-07-06T17:00:00.000Z', false, '18:00 in Irish summer time']]) assert.equal(internals.teamHours(weekdays, time), open, why);
// A working day at 11:00, 15:00 and 17:00, and the next one. Ages below are counted from it, so the real clock and the season change nothing.
const work = (time) => '2027-01-05T' + time + ':00.000Z';
const waitingSince = (matchId, iso) => sql.prepare('UPDATE applydesk_queue SET state_at = ? WHERE match_id = ?').run(iso, matchId);
const waitsSince = (state, iso, extra = {}) => { const id = inState(state, { candidateId: 'c-note', ...(state === 'needs-person' ? { reason: 'code' } : {}), ...extra }); waitingSince(id, iso); return id; };
const live = sql.prepare("UPDATE customer_services SET expires_on = '2099-06-01' WHERE candidate_id = ?"); // on whatever day this runs
live.run('c-note');
customer('c-owen'); nameOf('c-owen', 'Owen Other'); live.run('c-owen');
const young = waitsSince('needs-person', work('07:30'));
await internals.reminders(env, work('11:00'));
assert.equal(teamMails().length, 0, 'nothing before the oldest role has waited 4 hours');
waitsSince('ready-to-decide', work('06:00')); waitsSince('ready-to-decide', work('10:55')); waitsSince('ready-to-apply', work('08:00'), { candidateId: 'c-owen' });
const holding = waitsSince('ready-to-apply', work('05:00'));
sql.prepare("UPDATE applydesk_queue SET taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(work('10:30'), holding);
await Promise.all([internals.reminders(env, work('11:00')), internals.reminders(env, work('11:00'))]);
assert.equal(teamMails().length, 1, 'one email for all of them, also when the check runs twice at once');
const [letter] = teamMails();
assert.deepEqual(letter.to, ['owner@example.com'], 'to the owner of the queue');
assert.equal(letter.subject, 'Reminder: 4 roles wait for the team');
assert.match(letter.text, /^4 roles wait for the team, for 2 customers:\n\n- Nora Notify: 2 to decide, 1 needs a person \(oldest since 5 Jan, 06:00\)\n- Owen Other: 1 to apply for \(oldest since 5 Jan, 08:00\)\n/,
  'how many wait for whom; the role somebody is working on is not counted');
assert.ok(letter.text.includes('Open the Apply queue: ' + origin + '/staff#apply-queue\n'), 'and where to go');
assert.match(letter.text, /every 4 hours, in the support hours only/);
assert.ok(!/@/.test(letter.text), 'no customer email in the reminder');
assert.equal(stamp(young), true, 'the roles carry the mark that the Worker before this one looks at (below: going back)');
assert.equal(mails.length, 0, 'and no customer hears of it');
await internals.reminders(env, work('11:05')); await internals.reminders(env, work('14:55'));
assert.equal(teamMails().length, 1, 'never two within 4 hours');
await internals.reminders(env, work('15:00'));
assert.equal(teamMails().length, 2, 'the next one after 4 hours');
await internals.reminders(env, work('19:30')); await internals.reminders(env, '2027-01-06T09:00:00.000Z');
assert.equal(teamMails().length, 2, 'not at night');
await internals.reminders(env, '2027-01-06T10:00:00.000Z');
assert.equal(teamMails().length, 3, 'but when the team is back');
// The hours and the support hours are the team's settings.
const setting = (key, value) => sql.prepare("INSERT OR REPLACE INTO crm_settings (key, value, updated_by, updated_at) VALUES (?, ?, 'owner@example.com', ?)").run(key, JSON.stringify(value), at);
clean(); setting('engine', { customer: {}, team: { remindHours: 8 } });
await internals.reminders(env, work('11:00')); assert.equal(teamMails().length, 0, 'the oldest waits 5 hours: with 8 chosen nothing goes yet');
await internals.reminders(env, work('14:00')); assert.equal(teamMails().length, 1); assert.match(teamMails()[0].text, /every 8 hours/);
clean(); setting('engine', { customer: {}, team: { remindHours: 2 } }); setting('support', { hours: [{ day: 2, start: '12:00', end: '20:00' }], replyTime: 'soon' });
await internals.reminders(env, work('11:00')); assert.equal(teamMails().length, 0, 'the team starts at 12:00');
await internals.reminders(env, work('19:30')); assert.equal(teamMails().length, 1);
sql.exec("DELETE FROM crm_settings WHERE key IN ('engine', 'support')");
// Customers the team may not act for: paused in either place, stopped, ended, no permission to work. Their roles are neither named nor counted.
clean(); sql.exec('DELETE FROM applydesk_queue');
const blockedNote = { paused: () => sql.prepare("INSERT OR REPLACE INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('c-note', 0, 12, ?1, 2, 'x', ?1)").run(at),
  'service paused': () => sql.exec("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'c-note'"), stopped: () => sql.exec("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'c-note'"),
  ended: () => sql.exec("UPDATE customer_services SET purchased_on = '2026-01-01', expires_on = '2026-01-01' WHERE candidate_id = 'c-note'"),
  'permission to work ended': () => sql.exec("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.visaExpiry', '2026-01-01') WHERE candidate_id = 'c-note'") };
const free = () => { sql.exec("DELETE FROM applydesk_autopilot WHERE candidate_id = 'c-note'; UPDATE application_permissions SET mode = 'active', profile_json = json_remove(profile_json, '$.visaExpiry') WHERE candidate_id = 'c-note'"); live.run('c-note'); };
waitsSince('ready-to-decide', work('01:00')); waitsSince('needs-person', work('01:00'));
const asked = waitsSince('waiting-customer', '2027-01-04T10:00:00.000Z', { reason: 'account' });
for (const [why, block] of Object.entries(blockedNote)) {
  clean(); block();
  await internals.reminders(env, work('11:00'));
  assert.equal(teamMails().length, 0, why + ': no reminder');
  if (why !== 'permission to work ended') assert.deepEqual([mails.length, stamp(asked)], [0, false], why + ': nor is the customer asked again');
  free(); mails.length = 0; sql.prepare('UPDATE applydesk_queue SET reminded_at = NULL WHERE match_id = ?').run(asked);
}
const other = waitsSince('ready-to-apply', work('01:00'), { candidateId: 'c-owen' });
blockedNote.paused();
await internals.reminders(env, work('11:00'));
assert.equal(teamMails().length, 0, 'a look that found nothing to say is not done again in every check');
await internals.reminders(env, work('11:30'));
assert.match(teamMails()[0].text, /^1 role waits for the team, for 1 customer:\n\n- Owen Other: 1 to apply for \(/, 'the other customer\'s role is still named');
assert.ok(!teamMails()[0].text.includes('Nora'));
free(); clean(); mails.length = 0;
// More than 25 customers: the first 25 by name, the others as a number.
sql.exec('DELETE FROM applydesk_queue');
for (let i = 0; i < 27; i += 1) { const id = 'c-crowd' + String(i).padStart(2, '0'); customer(id); live.run(id); nameOf(id, 'Person ' + String(i).padStart(2, '0')); waitsSince('ready-to-decide', work('0' + (i < 10 ? 1 : 2) + ':' + String(i + 10)), { candidateId: id }); }
await internals.reminders(env, work('11:00'));
assert.match(teamMails()[0].text, /Person 24[^\n]*\n- 2 more customers: 2 roles\n/); assert.match(teamMails()[0].text, /^27 roles wait for the team, for 27 customers/);
clean(); mails.length = 0;
sql.exec('DELETE FROM applydesk_queue; PRAGMA foreign_keys=OFF');
for (const table of ['application_permissions', 'customer_services', 'candidate_cvs', 'candidate_profiles', 'application_cv_versions', 'match_decision_events', 'matches']) sql.exec(`DELETE FROM ${table} WHERE candidate_id LIKE 'c-crowd%'`);
sql.exec("DELETE FROM candidates WHERE id LIKE 'c-crowd%'; PRAGMA foreign_keys=ON");
// Going back to the Worker before this one (main 2396c5a, 24 Dec 2026). It wrote to the owner about each role whose reminded_at or escalated_at was
// older than its time in the state, up to 4 every 5 minutes. This is its own question, word for word from FROM on (without the joins for
// the customer's name). Whatever the step of today sent or did not send, that question must find nothing.
{
  const oldRule = (clock) => {
    const [h4, h24, h72, held] = [4, 24, 72, 2].map((hours) => new Date(Date.parse(clock) - hours * 3600000).toISOString());
    return DB.prepare(`SELECT q.match_id
      FROM applydesk_queue q LEFT JOIN automation_state tr ON tr.key = 'applydesk-try:' || q.match_id || ':' || q.state_at LEFT JOIN applications sent ON sent.match_id = q.match_id
      JOIN matches m ON m.id = q.match_id JOIN candidates c ON c.id = q.candidate_id
      WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id)
        AND ((sent.id IS NOT NULL AND q.state IN ('ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer')) OR (sent.id IS NULL AND m.decision <> 'declined' AND m.closed_at IS NULL AND (
        (q.state = 'needs-person' AND (NOT EXISTS (SELECT 1 FROM staff_tasks t WHERE t.id = q.task_id)
          OR (q.state_at <= ?1 AND (q.reminded_at IS NULL OR q.reminded_at < q.state_at) AND NOT (q.taken_by IS NOT NULL AND q.taken_at > ?4))
          OR (q.state_at <= ?2 AND (q.escalated_at IS NULL OR q.escalated_at < q.state_at))))
        OR (q.state = 'waiting-customer' AND ((COALESCE(q.reason, '') NOT IN ('code', 'captcha') AND q.state_at <= ?2 AND (q.reminded_at IS NULL OR q.reminded_at < q.state_at)) OR q.state_at <= ?3))
        OR (q.state IN ('ready-to-decide', 'ready-to-apply') AND q.state_at <= ?2 AND (q.reminded_at IS NULL OR q.reminded_at < q.state_at)))))
      ORDER BY tr.key IS NOT NULL, q.state_at, q.match_id LIMIT ?5`).bind(h4, h24, h72, held, 1000).all().results.map((row) => row.match_id);
  };
  const later = (clock, minutes) => new Date(Date.parse(clock) + minutes * 60000).toISOString();
  const MONTH = 30 * 24 * 60;
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  // The role that needs a person has its task, as it gets one when it comes there: the old question also finds a role without one, to make it.
  sql.prepare("INSERT INTO staff_tasks (id, title, created_by, created_at, updated_at) VALUES ('going-back', 'Needs a person', 'applydesk', ?1, ?1)").run(at);
  const threeWait = () => {
    sql.exec('DELETE FROM applydesk_queue'); clean();
    const roles = [waitsSince('ready-to-decide', work('01:00')), waitsSince('ready-to-apply', work('02:00')), waitsSince('needs-person', work('03:00'))];
    sql.prepare("UPDATE applydesk_queue SET task_id = 'going-back' WHERE match_id = ?").run(roles[2]);
    return roles;
  };
  // With an email and in every case without one: nobody gets it, mail is off or refused, a setting or the time of day holds it back, or the team may not act.
  const quietTimes = {
    'the reminder goes': [work('11:00'), 1], 'at night': [work('05:00'), 0], 'on a Saturday': ['2027-01-09T12:00:00.000Z', 0], 'on a public holiday': ['2027-03-17T12:00:00.000Z', 0],
    'nobody gets it': [work('11:00'), 0, () => { delete env.GRADHARBOUR_OWNER_EMAIL; }], 'mail is off': [work('11:00'), 0, () => { delete env.GRADHARBOUR_RESEND_KEY; }],
    'the mail is refused': [work('11:00'), 1, () => { resendStatus = 500; }], '24 hours are chosen': [work('11:00'), 0, () => setting('engine', { customer: {}, team: { remindHours: 24 } })],
    'the team answers on another day': [work('11:00'), 0, () => setting('support', { hours: [{ day: 4, start: '10:00', end: '18:00' }], replyTime: 'soon' })],
    ...Object.fromEntries(Object.entries(blockedNote).map(([why, block]) => ['the customer: ' + why, [work('11:00'), 0, block]])),
  };
  for (const [why, [clock, mailed, set]] of Object.entries(quietTimes)) {
    const roles = threeWait(); set?.();
    await internals.reminders(env, clock);
    assert.equal(teamMails().length, mailed, why);
    assert.deepEqual([1, MONTH].map((minutes) => oldRule(later(clock, minutes))), [[], []], why + ': the old Worker finds nothing to write about');
    sql.exec('UPDATE applydesk_queue SET reminded_at = NULL, escalated_at = NULL');
    assert.deepEqual(oldRule(later(clock, MONTH)).sort(), [...roles].sort(), why + ': without the marks it would write about each of them');
    env.GRADHARBOUR_OWNER_EMAIL = 'owner@example.com'; env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30); resendStatus = 200;
    sql.exec("DELETE FROM crm_settings WHERE key IN ('engine', 'support')"); free();
  }
  // Friday 16:00 to Saturday noon, a check every 5 minutes, a new role every 40: whenever somebody goes back, the first check of the old Worker 5 minutes later finds nothing.
  sql.exec('DELETE FROM applydesk_queue'); clean();
  const friday = '2027-01-08T16:00:00.000Z';
  for (let minutes = 0; minutes <= 20 * 60; minutes += 5) {
    if (minutes % 40 === 0) waitsSince(['needs-person', 'ready-to-decide', 'ready-to-apply'][(minutes / 40) % 3], later(friday, minutes - 3));
    await internals.reminders(env, later(friday, minutes));
    assert.deepEqual(oldRule(later(friday, minutes + 5)), [], minutes + ' minutes after Friday 16:00');
  }
  assert.equal(teamMails().length, 0, 'and nobody was written to in that time');
  // It costs one written row for each role and time in a state, and one for the time of the last look.
  threeWait();
  sql.exec("UPDATE applydesk_queue SET state = 'ready-to-apply', reason = NULL");
  const saturday = '2027-01-09T06:00:00.000Z';
  const written = async (minutes) => { const before = changes(); await internals.reminders(env, later(saturday, minutes)); return changes() - before; };
  assert.deepEqual([await written(0), await written(5), await written(175)], [4, 0, 0], 'three roles, then nothing for three hours');
  const lateRole = waitsSince('ready-to-decide', later(saturday, 176));
  assert.deepEqual([await written(180), await written(360)], [2, 1], 'then only the new one, and in a quiet time only the time of the look');
  // Roles that are over but still open here, and those of a customer being deleted, cost nothing: the old question passes over them too.
  const over = ["UPDATE matches SET decision = 'declined' WHERE id = ?", "UPDATE matches SET closed_at = '2027-01-09T00:00:00.000Z' WHERE id = ?",
    "INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) SELECT 'going-back', id, 'submitted', '', '', created_at, created_at FROM matches WHERE id = ?"]
    .map((query) => { const id = waitsSince('ready-to-decide', later(saturday, 361)); sql.prepare(query).run(id); return id; });
  over.push(waitsSince('ready-to-decide', later(saturday, 361), { candidateId: 'c-gone' }));
  assert.equal(await written(545), 1, 'only the time of the look');
  assert.ok(over.every((id) => !stamp(id) && !queueRow(id).escalated_at));
  sql.exec(`DELETE FROM applications WHERE id = 'going-back'; DELETE FROM applydesk_queue WHERE match_id IN ('${over.join("', '")}')`);
  // A role that comes to another state waits anew: the old mark is older than its time there.
  sql.prepare("UPDATE applydesk_queue SET state = 'needs-person', reason = 'code', state_at = ? WHERE match_id = ?").run(later(saturday, 600), lateRole);
  assert.ok(oldRule(later(saturday, MONTH)).includes(lateRole));
  await written(725);
  assert.deepEqual(oldRule(later(saturday, MONTH)), []);
  // A role that waits for the customer has no mark from this, also when it had one before: the customer still gets the one reminder.
  sql.prepare("UPDATE applydesk_queue SET state = 'waiting-customer', reason = 'account', state_at = ? WHERE match_id = ?").run(later(saturday, 800), lateRole);
  mails.length = 0;
  await written(905); assert.deepEqual([stamp(lateRole) && queueRow(lateRole).reminded_at < queueRow(lateRole).state_at, mails.length], [true, 0]);
  await written(800 + 24 * 60); assert.equal(mails.length, 1, 'after a day in which the customer did not answer');
  sql.exec('DELETE FROM applydesk_queue'); clean();
  assert.equal(await written(0), 0, 'nothing waits: nothing is written');
  clean(); mails.length = 0;
}
// Waiting on customer: a reminder to the customer after 24 hours, once; after 72 hours the role goes back to the team.
sql.exec('DELETE FROM applydesk_queue');
mails.length = 0; fetched.length = 0;
const wait25 = inState('waiting-customer', { candidateId: 'c-note', ageHours: 25, reason: 'account' });
const wait23 = inState('waiting-customer', { candidateId: 'c-note', ageHours: 23, reason: 'account' });
await remind();
assert.equal(mails.length, 1);
assert.equal(mails[0].to, 'c-note@example.com');
assert.match(mails[0].subject, /Acme/);
assert.equal(queueRow(wait25).state, 'waiting-customer');
await remind();
assert.equal(mails.length, 1, 'once');
const wait73 = inState('waiting-customer', { candidateId: 'c-note', ageHours: 73, reason: 'sign-in' });
mails.length = 0;
await remind();
assert.equal(queueRow(wait73).state, 'needs-person');
assert.equal(queueRow(wait73).reason, 'sign-in');
assert.equal(queueRow(wait73).note, 'No answer from the customer in 72 hours.');
assert.equal(mails.length, 0, '72 hours returns to the team without another customer email');
assert.equal(tasksOf(wait73).length, 1, 'back in Needs a person: the team has a task');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet moved a role to Needs a person' AND candidate_id = 'c-note' AND actor_email = 'applydesk@system'").get().n >= 1, true);
// A customer being deleted gets nothing.
sql.exec('DELETE FROM applydesk_queue');
const deletingRole = inState('needs-person', { candidateId: 'c-gone', ageHours: 30, reason: 'code' });
fetched.length = 0; mails.length = 0;
await remind(); await internals.reminders(env, work('11:00'));
assert.equal(teamMails().length + mails.length, 0, 'nothing goes out for a customer being deleted');
assert.equal(queueRow(deletingRole).task_id, null);
assert.equal(queueRow(deletingRole).reminded_at, null);
// Mail off: nothing throws.
sql.exec('DELETE FROM applydesk_queue');
const mute = inState('needs-person', { candidateId: 'c-note', ageHours: 5, reason: 'code' });
delete env.GRADHARBOUR_RESEND_KEY;
fetched.length = 0;
await remind();
assert.equal(teamMails().length, 0);
assert.equal(tasksOf(mute).length, 1, 'the missing task is made all the same');
env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30);

// Run problems: three failed runs in a row make one owner task; not repeated until a clean run happens.
customer('c-run');
nameOf('c-run', 'Rhea Runs');
let runSeq = 0;
const runAt = (hoursAgo, errors) => sql.prepare("INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, errors_json) VALUES (?, 'c-run', 'scout', ?, ?, ?)")
  .run('run' + (++runSeq), new Date(Date.now() - hoursAgo * 3600000 - 60000).toISOString(), new Date(Date.now() - hoursAgo * 3600000).toISOString(), errors);
const runTasks = () => sql.prepare("SELECT * FROM staff_tasks WHERE title = 'ApplyJet run failing for Rhea Runs'").all();
runAt(100, null); runAt(50, '["SECRET-ERR form missing"]'); runAt(40, '["SECRET-ERR form missing"]');
await remind();
assert.equal(runTasks().length, 0, 'a clean run among the latest three: no task');
runAt(30, '["SECRET-ERR no CV text"]');
setting('tasks', { assignMail: true }); // off as standard: what is due comes in the morning email
await remind();
assert.equal(runTasks().length, 1);
assert.equal(runTasks()[0].assignee_email, 'owner@example.com');
assert.ok(!/SECRET-ERR/.test(runTasks()[0].notes), 'error text stays out of the task');
assert.ok(runTasks()[0].notes.includes(origin + '/staff#customers?customer=c-run'), 'which opens the window that has it');
assert.equal(taskJobs(runTasks()[0].id).length, 1);
runAt(20, '["SECRET-ERR again"]');
await remind();
assert.equal(runTasks().length, 1, 'not repeated while the runs keep failing');
runAt(10, '[]'); // an empty list is a clean run
await remind();
runAt(5, '["SECRET-ERR"]'); runAt(4, '["SECRET-ERR"]');
await remind();
assert.equal(runTasks().length, 1, 'two failures after a clean run: nothing yet');
runAt(3, '["SECRET-ERR"]');
await remind();
assert.equal(runTasks().length, 2, 'three more failures after a clean run: a new task');
customer('c-run2');
for (const hours of [9, 8]) sql.prepare("INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, errors_json) VALUES (?, 'c-run2', 'scout', ?, ?, '[\"x\"]')").run('r2-' + hours, at, new Date(Date.now() - hours * 3600000).toISOString());
await remind();
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_tasks WHERE title LIKE 'ApplyJet run failing for %'").get().n, 2, 'two failed runs are not three');

// ---------- Task 5 fix round 1 ----------
// The internal note never reaches the customer; customerNote is the customer-facing field.
const noteRole = inState('ready-to-apply', { candidateId: 'c-note' });
await take(noteRole);
await move(noteRole, 'needs-person', { reason: 'account' });
mails.length = 0;
await move(noteRole, 'waiting-customer', { askCustomer: true, note: 'INTERNAL-SECRET pasted code 123456', customerNote: 'Please look in your inbox.' });
assert.equal(mails.length, 1);
assert.ok(!/INTERNAL-SECRET|123456/.test(mails[0].text), 'internal note not in the customer email');
assert.ok(mails[0].text.includes('Please look in your inbox.'), 'customerNote is in the customer email');
assert.ok(!/INTERNAL-SECRET|123456/.test(sql.prepare("SELECT reply FROM support_messages WHERE candidate_id = 'c-note' ORDER BY created_at DESC, id LIMIT 1").get().reply), 'nor in the dashboard notice');
assert.equal(queueRow(noteRole).note, 'INTERNAL-SECRET pasted code 123456');
const badNote = inState('ready-to-apply', { candidateId: 'c-note' });
await take(badNote);
await move(badNote, 'needs-person', { reason: 'account' });
await move(badNote, 'waiting-customer', { askCustomer: true, customerNote: 'x'.repeat(501) }, admin, 422);
await move(badNote, 'waiting-customer', { askCustomer: true, customerNote: 5 }, admin, 422);
// Final review (Task 5 minor): a code never goes into the customer's email text.
await move(badNote, 'waiting-customer', { askCustomer: true, customerNote: 'Your verification code is 482913, please use it' }, admin, 422);
assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(badNote).state, 'needs-person', 'a refused note moves nothing');

// A reminder to a customer that keeps failing does not block the others: failed ones go last, and after 3 tries one is given up with one task.
sql.exec('DELETE FROM applydesk_queue');
const failingTasks = () => sql.prepare("SELECT COUNT(*) AS n FROM staff_tasks WHERE title = 'ApplyJet reminders failing'").get().n;
const stuckA = inState('waiting-customer', { candidateId: 'c-note', ageHours: 40, reason: 'account' });
const stuckB = inState('waiting-customer', { candidateId: 'c-note', ageHours: 39, reason: 'account' });
const freshC = inState('waiting-customer', { candidateId: 'c-note', ageHours: 25, reason: 'account' });
const two = () => internals.reminders(env, new Date().toISOString(), { limit: 2 });
mailFail = true;
await two();
assert.deepEqual([stamp(stuckA), stamp(stuckB), stamp(freshC)], [false, false, false], 'a failed send is not stamped');
mailFail = false;
await two();
assert.deepEqual([stamp(freshC), stamp(stuckA)], [true, true], 'a role that has not failed goes before the ones that did');
sql.exec('DELETE FROM applydesk_queue');
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-try:%'");
const doomed = inState('waiting-customer', { candidateId: 'c-note', ageHours: 30, reason: 'account' });
const doomed2 = inState('waiting-customer', { candidateId: 'c-note', ageHours: 30, reason: 'account' });
mailFail = true;
for (let i = 0; i < 5; i += 1) await two();
mailFail = false; mails.length = 0;
assert.deepEqual([stamp(doomed), stamp(doomed2)], [true, true], 'given up after 3 tries');
assert.equal(failingTasks(), 1);
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'ApplyJet: reminder not sent%'").get().n >= 2, 'logged');
// The team's reminder: a send that fails is tried again by the next checks with the same key, so a mail that did go is not sent twice. After 3
// tries it is left out until the next time is due, and the open task is not made again.
sql.exec('DELETE FROM applydesk_queue');
clean();
const key = () => fetched.filter((item) => item.url === 'https://api.resend.com/emails').map((item) => item.init.headers['idempotency-key']);
waitsSince('ready-to-apply', work('01:00'));
resendStatus = 500;
for (const time of ['11:00', '11:05', '11:10', '11:15', '11:20']) await internals.reminders(env, work(time));
assert.deepEqual(key(), Array(3).fill('applydesk-remind:first'), 'three tries');
assert.equal(failingTasks(), 1, 'one task, not one more');
resendStatus = 200;
await internals.reminders(env, work('15:05')); assert.equal(key().length, 3);
await internals.reminders(env, work('15:10')); assert.equal(key().length, 4, '4 hours after the last try');
assert.equal(key()[3], 'applydesk-remind:' + work('11:10'), 'each reminder has its own key');
clean();
resendStatus = 500; await internals.reminders(env, work('11:00')); resendStatus = 200; await internals.reminders(env, work('11:05'));
assert.equal(key().length, 2, 'a failed one goes with the next check');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'applydesk-remind-try'").get().n, 0, 'and its count is forgotten');
clean();
delete env.GRADHARBOUR_RESEND_KEY;
const offLogs = () => sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'ApplyJet: reminder not sent (mail is off)%'").get().n;
const offBefore = offLogs();
await internals.reminders(env, work('11:00')); await internals.reminders(env, work('11:05'));
assert.equal(offLogs(), offBefore + 1, 'a reminder skipped because mail is off is logged, once');
env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30);
clean();

// ---------- Task 6: email tracking and the follow-up ----------
const probe6 = new URL('../dist/server/_task6-probe.mjs', import.meta.url);
await writeFile(probe6, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  "export const __probe = { mailTick: typeof applydeskMailTick === 'function' ? applydeskMailTick : null, encrypt: jobEncrypt, mailCalls: typeof APPLYDESK_MAIL_CALLS === 'number' ? APPLYDESK_MAIL_CALLS : null, followCalls: typeof APPLYDESK_FOLLOW_CALLS === 'number' ? APPLYDESK_FOLLOW_CALLS : null, tickCalls: AUTOMATION_TICK_CALLS, followItems: APPLYDESK_FOLLOW_ITEMS };\nexport default createWorker("));
const { __probe: mailProbe } = await import(probe6.href);
await unlink(probe6);
assert.equal(typeof mailProbe.mailTick, 'function', 'applydeskMailTick exists');
Object.assign(env, { GRADHARBOUR_GOOGLE_CLIENT_ID: 'client-id', GRADHARBOUR_GOOGLE_CLIENT_SECRET: 'client-secret', GRADHARBOUR_JOB_MAILBOX_KEY: 'k'.repeat(40) });
const inbox = new Map(); // candidate id -> Gmail messages (made-up)
let gmailCalls = 0;
const plainFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url === 'https://oauth2.googleapis.com/token') { gmailCalls += 1; return Response.json({ access_token: 'access-' + new URLSearchParams(init.body).get('refresh_token').slice(8) }); }
  if (url.startsWith('https://gmail.googleapis.com/')) {
    gmailCalls += 1;
    const owner = init.headers.authorization.slice('Bearer access-'.length);
    const list = inbox.get(owner) || [];
    const path = new URL(url).pathname.split('/').pop();
    if (new URL(url).pathname.includes('/threads/')) return Response.json({ messages: list.filter((m) => m.threadId === path) });
    if (path === 'messages') {
      const query = new URL(url).searchParams;
      const q = (query.get('q') || '').toLowerCase();
      const clause = /\(\(((?:"[^"]+"(?: or )?)+)\)\s*\{([^}]*)\}\)/g;
      const phrases = [...q.matchAll(clause)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((n) => ({ phrase: n[1], hosts: [...m[2].matchAll(/from:(\S+)/g)].map((h) => h[1]) })));
      const subjectWords = /subject:\(([^)]*)\)/.exec(q) ? [...(/subject:\(([^)]*)\)/.exec(q)[1]).matchAll(/"([^"]+)"|([a-z-]+)/g)].map((w) => w[1] || w[2]).filter((w) => w !== 'or') : [];
      const terms = [...q.replace(clause, '').matchAll(/from:([^\s)}]+)/g)].map((m) => m[1]);
      const hits = list.filter((m) => {
        const from = m.payload.headers[0].value.toLowerCase();
        const text = from + ' ' + m.payload.headers[1].value.toLowerCase() + ' ' + String(m.snippet || '').toLowerCase();
        if (subjectWords.length && !subjectWords.some((word) => m.payload.headers[1].value.toLowerCase().includes(word))) return false;
        return (!terms.length && !phrases.length) || terms.some((term) => from.includes(term)) || phrases.some((p) => text.includes(p.phrase) && p.hosts.some((host) => from.includes(host)));
      }).sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
      const size = Number(query.get('maxResults') || 10);
      const start = Number(query.get('pageToken') || 0);
      const page = hits.slice(start, start + size);
      return Response.json({ messages: page.map((m) => ({ id: m.id, threadId: m.threadId })), ...(start + size < hits.length ? { nextPageToken: String(start + size) } : {}) });
    }
    const mail = list.find((m) => m.id === path);
    if (!mail) return Response.json({}, { status: 404 });
    const full = new URL(url).searchParams.get('format') === 'full';
    // The text stands in the mail itself; a preview is only its first words.
    return Response.json(full ? { ...mail, payload: { mimeType: 'text/plain', body: { data: Buffer.from(mail.body ?? mail.snippet ?? '').toString('base64url') }, ...mail.payload } } : { ...mail, body: undefined, payload: { headers: mail.payload.headers } });
  }
  return plainFetch(input, init);
};
const gmailFetch = globalThis.fetch; // the Gmail mock, put back for Task 14
async function connect(candidateId) {
  const address = candidateId + '.jobs@example.com';
  sql.prepare('INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES (?, ?, ?, ?)')
    .run(candidateId, address, await mailProbe.encrypt(env, candidateId, address, 'refresh-' + candidateId), at);
}
const mailIn = (candidateId, id, from, subject, { verified = true, minutesAgo = 30, snippet = '' } = {}) => {
  const domain = from.split('@')[1];
  const message = { id, threadId: 't-' + id, internalDate: String(Date.now() - minutesAgo * 60000), labelIds: ['INBOX'], snippet, payload: { headers: [
    { name: 'From', value: 'Recruiter <' + from + '>' }, { name: 'Subject', value: subject },
    { name: 'Authentication-Results', value: verified ? 'mx.google.com; dmarc=pass header.from=' + domain : 'mx.google.com; dmarc=fail header.from=' + domain }] } };
  inbox.set(candidateId, [...(inbox.get(candidateId) || []), message]);
};
let appSeq = 0;
// An applied role with a recorded application created ageHours ago, at a company with its own site.
function appliedRole(candidateId, { company = 'Acme', host = 'careers.acme.example', ageHours = 3 } = {}) {
  const matchId = inState('ready-to-apply', { candidateId });
  const created = new Date(Date.now() - ageHours * 3600000).toISOString();
  sql.prepare('UPDATE matches SET company = ?, url = ? WHERE id = ?').run(company, 'https://' + host + '/jobs/' + matchId, matchId);
  const applicationId = 'app-t6-' + (++appSeq);
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id) VALUES (?, ?, 'submitted', '', 'https://example.com/proof', ?, ?, ?)")
    .run(applicationId, matchId, created, created, 'v-' + matchId);
  sql.prepare("UPDATE applydesk_queue SET state = 'applied', state_at = ? WHERE match_id = ?").run(created, matchId);
  return { matchId, applicationId };
}
const waiting = (candidateId) => sql.prepare("SELECT * FROM employer_mails WHERE candidate_id = ? AND state = 'ask' ORDER BY received_at").all(candidateId);
const updatesOf = (applicationId) => sql.prepare('SELECT * FROM application_updates WHERE application_id = ? ORDER BY created_at').all(applicationId);
const later = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
const taskTitles = (like) => sql.prepare('SELECT title, due_on FROM staff_tasks WHERE title LIKE ? ORDER BY title').all(like);
sql.exec('DELETE FROM staff_tasks');
sql.exec('DELETE FROM job_mailboxes');

// An interview reply moves the role to Reply, records one email update, and makes one task due in 4 hours. Fully audited.
customer('c-mail');
await connect('c-mail');
const ivRole = appliedRole('c-mail');
mailIn('c-mail', 'm-interview', 'hr@acme.example', 'Invitation to interview - Analyst');
mailIn('c-mail', 'm-spoof', 'hr@acme.example', 'Documents requested', { verified: false });
mailIn('c-mail', 'm-other', 'jobs@elsewhere.example', 'Invitation to interview - Someone');
const firstTick = await mailProbe.mailTick(env, later(0));
assert.equal(firstTick.read, 1, 'one mailbox read');
assert.equal(queueRow(ivRole.matchId).state, 'reply', 'interview reply -> Reply');
const ivUpdates = updatesOf(ivRole.applicationId);
assert.deepEqual(ivUpdates.map((u) => [u.source, u.category, u.sender]), [['email', 'interview', 'hr@acme.example']], 'one email update; unverified and other-employer mail ignored');
// The email names no day, so the task asks for it (until December: "Reply needed" for every answer, whatever it was).
const replyTasks = taskTitles('Write down when:%');
assert.deepEqual(replyTasks.map((t) => t.title), ['Write down when: interview at Acme']);
assert.equal(replyTasks[0].due_on, dublinToday, 'due today');
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Employer update recorded:%' AND subject_id = ?").get(ivRole.applicationId).n >= 1, 'update audited');
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet moved a role to Reply'").get().n >= 1, 'move audited');
// Reading the same mail again (an hour later) adds nothing.
await mailProbe.mailTick(env, later(61));
assert.equal(updatesOf(ivRole.applicationId).length, 1, 'same message is recorded once');
assert.equal(taskTitles('Write down when:%').length, 1, 'one task');

// An information request (documents) also moves to Reply; a receipt only records.
customer('c-info');
await connect('c-info');
const infoRole = appliedRole('c-info', { company: 'Globex', host: 'globex.example' });
const rec = appliedRole('c-info', { company: 'Initech', host: 'initech.example' });
// Two words in a subject are no request that a machine may act on any more; the mail says what it wants.
mailIn('c-info', 'm-docs', 'talent@globex.example', 'Documents requested', { snippet: 'Please provide a copy of your degree and two references.' });
mailIn('c-info', 'm-receipt', 'no-reply@initech.example', 'Application received');
await mailProbe.mailTick(env, later(0));
assert.equal(queueRow(infoRole.matchId).state, 'reply');
assert.equal(updatesOf(infoRole.applicationId)[0].category, 'info');
assert.deepEqual([queueRow(rec.matchId).state, updatesOf(rec.applicationId)[0].category], ['applied', 'received'], 'a receipt is recorded but the role stays Applied');
assert.deepEqual(taskTitles('Answer needed:%').map((t) => t.title), ['Answer needed: Globex']);

// A mailbox is read once per 60 minutes.
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at'");
gmailCalls = 0;
const t0 = later(0);
await mailProbe.mailTick(env, t0);
assert.ok(gmailCalls > 0, 'the first tick reads');
gmailCalls = 0;
await mailProbe.mailTick(env, later(10));
await mailProbe.mailTick(env, later(59));
assert.equal(gmailCalls, 0, 'mail tick runs once per 60 min: no read inside the hour');
await mailProbe.mailTick(env, later(61));
assert.ok(gmailCalls > 0, 'read again after the hour');

// A customer with no mailbox is skipped without error; a disconnected one too.
customer('c-nobox');
const nb = appliedRole('c-nobox', { host: 'nobox.example' });
mailIn('c-nobox', 'm-nb', 'hr@nobox.example', 'Invitation to interview');
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
gmailCalls = 0;
await mailProbe.mailTick(env, later(0));
assert.equal(queueRow(nb.matchId).state, 'applied', 'no mailbox -> untouched');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'applydesk-mail:c-nobox'").get().n, 0, 'no mailbox -> not even stamped');
customer('c-t6off');
await connect('c-t6off');
sql.prepare("UPDATE job_mailboxes SET disconnected_at = ?, encrypted_token = '' WHERE candidate_id = 'c-t6off'").run(at);
await mailProbe.mailTick(env, later(0));
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'applydesk-mail:c-t6off'").get().n, 0, 'disconnected -> skipped');
// A mailbox that fails is stamped and does not stop the others.
customer('c-bad');
await connect('c-bad');
sql.prepare("UPDATE job_mailboxes SET encrypted_token = 'broken' WHERE candidate_id = 'c-bad'").run();
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
const errors = console.error; console.error = () => {};
await mailProbe.mailTick(env, later(0));
console.error = errors;
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'applydesk-mail:c-bad'").get().n, 1, 'a failing mailbox is stamped (no retry for an hour)');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'applydesk-mail:c-mail'").get().n, 1, 'the others still ran');

// At most 25 mailboxes a tick, oldest read first; the rest follow on the next tick.
const tick25 = later(0);
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
for (let i = 0; i < 30; i += 1) { customer('c-many' + i); await connect('c-many' + i); }
sql.exec("DELETE FROM job_mailboxes WHERE candidate_id NOT LIKE 'c-many%'");
// c-many29 was read longest ago, c-many0 most recently (all long ago enough to be due).
for (let i = 0; i < 30; i += 1) sql.prepare('INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?)').run('applydesk-mail:c-many' + i, new Date(Date.UTC(2020, 0, 1, 0, 0, 30 - i)).toISOString(), at);
const stamped = () => sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'applydesk-mail:c-many%' AND value >= ?").get(tick25).n;
const big = await mailProbe.mailTick(env, tick25);
assert.equal(big.read, 25, 'at most 25 mailboxes per tick');
const stampOf = (id) => sql.prepare('SELECT value FROM automation_state WHERE key = ?').get('applydesk-mail:' + id).value;
assert.equal(stampOf('c-many29') >= tick25, true, 'the oldest-read mailbox went first');
assert.equal(stampOf('c-many0') < tick25, true, 'the most recently read one waited for the next tick');
const restTick = await mailProbe.mailTick(env, tick25);
assert.equal(stamped(), 30, 'every mailbox read within two ticks');
assert.equal(restTick.read, 5, 'the five left over are read on the next tick');
// A tick given a smaller limit (a busy tick) reads fewer.
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
assert.equal((await mailProbe.mailTick(env, later(0), { limit: 2 })).read, 2);
assert.equal((await mailProbe.mailTick(env, later(0), { limit: 0 })).read, 0);

// Follow-up: one task at 7 days with no update, never twice, none at 6 days or after a reply.
customer('c-follow');
const six = appliedRole('c-follow', { company: 'Sixco', ageHours: 6 * 24 });
const seven = appliedRole('c-follow', { company: 'Sevenco', ageHours: 7 * 24 + 1 });
const replied = appliedRole('c-follow', { company: 'Repco', ageHours: 9 * 24 });
sql.prepare("INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at) VALUES ('u-rep', ?, 'c-follow', 'team', 'received', ?, 'x', ?)").run(replied.applicationId, at, at);
sql.exec("DELETE FROM automation_state WHERE key = 'applydesk_mail_at'");
await mailProbe.mailTick(env, later(0));
assert.deepEqual(taskTitles('Follow up:%').map((t) => t.title), ['Follow up: Sevenco'], 'follow-up once at 7 days');
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key = ?").get('applydesk-follow:' + seven.applicationId).n === 1, 'dedupe key');
sql.exec("DELETE FROM automation_state WHERE key = 'applydesk_mail_at'");
await mailProbe.mailTick(env, later(0));
sql.exec("UPDATE staff_tasks SET status = 'done' WHERE title = 'Follow up: Sevenco'");
sql.exec("DELETE FROM automation_state WHERE key = 'applydesk_mail_at'");
await mailProbe.mailTick(env, later(0));
assert.equal(taskTitles('Follow up:%').length, 1, 'not again, even after the task is done');
assert.equal(taskTitles('Follow up:%')[0].due_on, dublinToday);
// The hourly gate also covers follow-ups.
sql.exec('DELETE FROM staff_tasks');
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-follow:%'");
await mailProbe.mailTick(env, later(10));
assert.equal(taskTitles('Follow up:%').length, 0, 'inside the hour nothing runs');

sql.exec("DELETE FROM job_mailboxes; DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
// Fix round 1 -------------------------------------------------------------------------------------------------
// A reply is not lost when the task or the owner is missing on the first try: the next hour finishes the Reply and the task.
customer('c-retry');
await connect('c-retry');
const retryRole = appliedRole('c-retry', { company: 'Retryco', host: 'retryco.example' });
mailIn('c-retry', 'm-retry', 'hr@retryco.example', 'Invitation to interview');
sql.exec("CREATE TRIGGER t6_fail BEFORE INSERT ON staff_tasks BEGIN SELECT RAISE(ABORT, 'tasks down'); END");
console.error = () => {};
await mailProbe.mailTick(env, later(0));
console.error = errors;
sql.exec('DROP TRIGGER t6_fail');
// Everything an email does is one batch now: without the task there is no half of it either.
assert.equal(updatesOf(retryRole.applicationId).length, 0, 'nothing was half done');
assert.equal(queueRow(retryRole.matchId).state, 'applied');
await mailProbe.mailTick(env, later(61));
console.error = errors;
assert.equal(queueRow(retryRole.matchId).state, 'reply');
assert.equal(taskTitles('Write down when: interview at Retryco').length, 1, 'the next hour makes the task');
assert.equal(updatesOf(retryRole.applicationId).length, 1, 'still one update');
await mailProbe.mailTick(env, later(122));
assert.equal(taskTitles('Write down when: interview at Retryco').length, 1, 'and only one');
// No owner: nothing waits for one.
customer('c-noowner');
await connect('c-noowner');
const noOwnerRole = appliedRole('c-noowner', { company: 'Ownerless', host: 'ownerless.example' });
mailIn('c-noowner', 'm-noowner', 'hr@ownerless.example', 'Invitation to interview');
const ownerEmail = env.GRADHARBOUR_OWNER_EMAIL;
delete env.GRADHARBOUR_OWNER_EMAIL;
await mailProbe.mailTick(env, later(200));
env.GRADHARBOUR_OWNER_EMAIL = ownerEmail;
// It used to wait for an owner and the role with it. Now the task is there for the team, and nobody has it yet.
assert.equal(queueRow(noOwnerRole.matchId).state, 'reply');
assert.deepEqual(sql.prepare("SELECT assignee_email AS who FROM staff_tasks WHERE title = 'Write down when: interview at Ownerless'").all().map((t) => t.who), [null]);

// An employer on a job-board host and eight newer unrelated mails: the reply is still found (from: filter keeps the company name).
customer('c-board');
await connect('c-board');
const board = appliedRole('c-board', { company: 'Acme', host: 'boards.greenhouse.io', ageHours: 20 });
mailIn('c-board', 'm-board', 'jobs@acme.example', 'Application received', { minutesAgo: 600 });
for (let i = 0; i < 8; i += 1) mailIn('c-board', 'm-noise' + i, 'news' + i + '@spam.example', 'Newsletter ' + i, { minutesAgo: 5 + i });
await mailProbe.mailTick(env, later(0));
assert.deepEqual(updatesOf(board.applicationId).map((u) => u.category), ['received'], 'older employer reply found among newer noise');

// Customers never mix: two customers applied at the same employer, mail only in A's inbox.
customer('c-twinA');
customer('c-twinB');
await connect('c-twinA');
await connect('c-twinB');
const twinA = appliedRole('c-twinA', { company: 'Twinco', host: 'twinco.example' });
const twinB = appliedRole('c-twinB', { company: 'Twinco', host: 'twinco.example' });
mailIn('c-twinA', 'm-twin', 'hr@twinco.example', 'Invitation to interview');
await mailProbe.mailTick(env, later(0));
assert.equal(updatesOf(twinA.applicationId).length, 1);
assert.equal(updatesOf(twinB.applicationId).length, 0, 'the other customer is untouched');
assert.equal(queueRow(twinB.matchId).state, 'applied');
assert.equal(sql.prepare("SELECT candidate_id FROM application_updates WHERE application_id = ?").get(twinA.applicationId).candidate_id, 'c-twinA');

// Budget: 10 due follow-ups and 3 due mailboxes with mail, counted in D1 calls plus Gmail calls, stay inside the tick's cap.
sql.exec("DELETE FROM job_mailboxes; DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at' OR key LIKE 'applydesk-follow:%'");
sql.exec("DELETE FROM applydesk_queue WHERE state = 'applied'");
inbox.clear();
const budBoxes = Math.floor((mailProbe.tickCalls - 20) / mailProbe.mailCalls) + 1; // more mailboxes than one tick has room for
for (let i = 0; i < budBoxes; i += 1) {
  customer('c-bud' + i);
  await connect('c-bud' + i);
  const role6 = appliedRole('c-bud' + i, { company: 'Budco' + i, host: 'budco' + i + '.example' });
  mailIn('c-bud' + i, 'm-bud' + i, 'hr@budco' + i + '.example', 'Invitation to interview');
}
customer('c-budf');
for (let i = 0; i < mailProbe.followItems; i += 1) appliedRole('c-budf', { company: 'Oldco' + i, host: 'oldco' + i + '.example', ageHours: 9 * 24 });
const meter6 = { used: 0 };
const countStmt = (st) => ({ _st: st, bind: (...a) => countStmt(st.bind(...a)), first: () => { meter6.used += 1; return st.first(); }, all: () => { meter6.used += 1; return st.all(); }, run: () => { meter6.used += 1; return st.run(); } });
const env6 = { ...env, DB: { prepare: (q) => countStmt(DB.prepare(q)), batch: (list) => { meter6.used += 1; return DB.batch(list.map((item) => item._st || item)); } } };
const cap6 = mailProbe.tickCalls - 20;
let budget = await mailProbe.mailTick(env6, later(0), { meter: meter6, cap: cap6 });
// Every second run does the follow-ups first, so one of two runs that follow each other reads a mailbox.
if (!budget.read) { assert.ok(budget.followUps >= 1); assert.ok(meter6.used <= cap6); meter6.used = 0; budget = await mailProbe.mailTick(env6, later(5), { meter: meter6, cap: cap6 }); }
assert.ok(budget.read >= 1, 'it read at least one mailbox');
assert.ok(meter6.used > 0, 'calls were counted (D1 and Gmail)');
assert.ok(meter6.used <= mailProbe.tickCalls - 4, 'inside the tick budget: ' + meter6.used);
const followDone = taskTitles('Follow up: Oldco%').length;
assert.ok(followDone <= Math.floor(cap6 / mailProbe.followCalls), 'follow-ups limited by what is left');
// Whatever the tick had no room for is done by the next ones.
for (let i = 1; i <= 12; i += 1) { meter6.used = 0; await mailProbe.mailTick(env6, later(61 * i), { meter: meter6, cap: cap6 }); assert.ok(meter6.used <= mailProbe.tickCalls - 4); }
assert.equal(taskTitles('Follow up: Oldco%').length, mailProbe.followItems, 'every follow-up made, once each');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM application_updates WHERE candidate_id LIKE 'c-bud%' AND candidate_id <> 'c-budf'").get().n, budBoxes, 'every mailbox read');

// Application-system mail (Workday, Greenhouse...) is matched by the company name in the From name, subject or preview.
sql.exec("DELETE FROM job_mailboxes; DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
inbox.clear();
customer('c-ats');
await connect('c-ats');
const atsAcme = appliedRole('c-ats', { company: 'Acme', host: 'acme.wd3.myworkdayjobs.com' });
const atsOther = appliedRole('c-ats', { company: 'Zenith Labs', host: 'zenith.example' });
mailIn('c-ats', 'm-wd', 'donotreply@myworkday.com', 'Update on your application', { snippet: 'Acme would like to invite you to interview for the Analyst role.' });
mailIn('c-ats', 'm-wd-other', 'donotreply@myworkday.com', 'Update on your application', { snippet: 'Globex would like to invite you to interview.' });
mailIn('c-ats', 'm-wd-reject', 'jobs@greenhouse-mail.io', 'Your application to Zenith Labs', { snippet: 'Unfortunately we are not moving forward with your application.' });
await mailProbe.mailTick(env, later(0));
assert.deepEqual(updatesOf(atsAcme.applicationId).map((u) => u.category), ['interview'], 'Workday mail naming Acme -> Acme role');
assert.equal(queueRow(atsAcme.matchId).state, 'reply', 'and the Reply move');
assert.equal(taskTitles('Write down when: interview at Acme').length, 1);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM application_updates WHERE sender = 'donotreply@myworkday.com'").get().n, 1, 'Workday mail naming another company records nothing');
assert.deepEqual(updatesOf(atsOther.applicationId).map((u) => u.category), ['rejection'], 'a rejection is recorded as an update');
// Audit 16 Dec 2026, item 49: a rejection closes the role for the team (no Reply task).
assert.equal(queueRow(atsOther.matchId).state, 'closed', 'and closes the role');
assert.match(sql.prepare('SELECT note FROM applydesk_queue WHERE match_id = ?').get(atsOther.matchId).note || '', /^Employer email: no \(/);
assert.equal(taskTitles('%Zenith%').length, 0);
assert.equal(sql.prepare('SELECT status FROM applications WHERE id = ?').get(atsOther.applicationId).status, 'rejected', 'and the application says so too, so every number counts it');

// The whole mail counts, not its preview: the answer may stand far below the first words. A mail too large to take over waits for a person.
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
inbox.clear();
const deepRole = appliedRole('c-ats', { company: 'Deepco', host: 'deepco.example' });
const hugeRole = appliedRole('c-ats', { company: 'Hugeco', host: 'hugeco.example' });
mailIn('c-ats', 'm-deep', 'talent@deepco.example', 'Your application', { snippet: 'Thank you for applying to Deepco.' });
inbox.get('c-ats').at(-1).body = 'Thank you for applying to Deepco. ' + 'We read every application with care. '.repeat(40) + 'Unfortunately, you have not been selected for this role.';
mailIn('c-ats', 'm-huge', 'talent@hugeco.example', 'Your application', { snippet: 'We would like to invite you to an interview.' });
inbox.get('c-ats').at(-1).body = 'x'.repeat(1100000);
await mailProbe.mailTick(env, later(0));
assert.deepEqual([updatesOf(deepRole.applicationId), updatesOf(hugeRole.applicationId)].map((list) => list.map((u) => u.category)), [['rejection'], []]);
assert.deepEqual(waiting('c-ats').filter((mail) => mail.why === 'long').map((mail) => [mail.application_id, mail.answer]), [[hugeRole.applicationId, null]], 'nobody read all of it, so a person does');

// Item 41: every open role is matched, not only the newest 20. 24 newer roles, then mail from the oldest (5 days old).
// Same customer as above (the staff list check later counts customers).
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
inbox.clear();
const oldest = appliedRole('c-ats', { company: 'Oldest Firm', host: 'oldest-firm.example', ageHours: 120 });
for (let i = 0; i < 24; i += 1) appliedRole('c-ats', { company: 'Newer' + i, host: 'newer' + i + '.example', ageHours: 1 + i / 10 });
mailIn('c-ats', 'm-oldest', 'hr@oldest-firm.example', 'Next steps for your application', { snippet: 'We would like to set up a phone screen.' });
await mailProbe.mailTick(env, later(0));
assert.deepEqual(updatesOf(oldest.applicationId).map((u) => u.category), ['interview'], 'mail for a role older than the newest 20 is matched');
assert.equal(queueRow(oldest.matchId).state, 'reply');
assert.equal(taskTitles('Write down when: interview at Oldest Firm').length, 1);

// Item 49: phone screens and calendar invites are interviews; offers and online tests make a Reply task.
// Same customer as above (the staff list check later counts customers).
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
inbox.clear();
const phoneRole = appliedRole('c-ats', { company: 'Phoneco', host: 'phoneco.example' });
const calRole = appliedRole('c-ats', { company: 'Calco', host: 'calco.example' });
const offerRole = appliedRole('c-ats', { company: 'Offerco', host: 'offerco.example' });
const testRole = appliedRole('c-ats', { company: 'Testco', host: 'testco.example' });
mailIn('c-ats', 'm-phone', 'talent@phoneco.example', 'Your application', { snippet: 'Are you free for a quick phone screen this week?' });
mailIn('c-ats', 'm-cal', 'talent@calco.example', 'Invitation: Interview with the team @ Tue 3 Mar 2027 15:00 - 15:30 (GMT)');
mailIn('c-ats', 'm-offer', 'talent@offerco.example', 'Your offer from Offerco', { snippet: 'We are delighted to offer you the position.' });
mailIn('c-ats', 'm-test', 'talent@testco.example', 'Online assessment', { snippet: 'Please complete the online test within 5 days.' });
await mailProbe.mailTick(env, later(0));
for (const [role, name] of [[phoneRole, 'Phoneco'], [calRole, 'Calco'], [offerRole, 'Offerco'], [testRole, 'Testco']]) {
  assert.equal(queueRow(role.matchId).state, 'reply', name + ' moves to Reply');
  assert.equal(taskTitles('%' + name + '%').length, 1, name + ' makes one task');
}
assert.deepEqual(updatesOf(phoneRole.applicationId).map((u) => u.category), ['interview']);
assert.deepEqual(updatesOf(calRole.applicationId).map((u) => u.category), ['interview']);

// Round 2 ------------------------------------------------------------------------------------------------------
// The service's own sends (delegated_work) are read inside the budget too: 8 due rows do not push the tick past its cap.
sql.exec("DELETE FROM job_mailboxes; DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at'");
inbox.clear();
customer('c-deleg');
await connect('c-deleg');
// Real rows: a thread with the employer's reply and a search hit in another thread, both answering "GH-<id>".
for (let i = 0; i < 8; i += 1) {
  sql.prepare("INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, delivery_thread, delivery_address, delivery_method, sent_at) VALUES (?, 'c-deleg', ?, ?, 'emailed', '', 1, ?, ?, 'c-deleg.jobs@example.com', 'gmail', '2020-01-01T00:00:00.000Z')")
    .run('dw-' + i, 'vk-' + i, JSON.stringify({ role: 'Analyst', company: 'Delco' + i, recruiter: 'r' + i + '@delco' + i + '.example', email: 'r' + i + '@delco' + i + '.example' }), at, 'thread-' + i);
  mailIn('c-deleg', 'm-th' + i, 'r' + i + '@delco' + i + '.example', 'Re: Application for Analyst | GH-dw-' + i, { minutesAgo: 20 });
  inbox.get('c-deleg').at(-1).threadId = 'thread-' + i;
  mailIn('c-deleg', 'm-hit' + i, 'r' + i + '@delco' + i + '.example', 'Invitation to interview | GH-dw-' + i, { minutesAgo: 10 });
}
const unread = () => sql.prepare('SELECT COUNT(*) AS n FROM delegated_work WHERE reply_next_at IS NULL').get().n;
meter6.used = 0;
await mailProbe.mailTick(env6, later(0), { meter: meter6, cap: cap6 });
assert.ok(meter6.used <= cap6, 'rows of delegated_work stay inside the cap: ' + meter6.used + ' > ' + cap6);
// Every second run does the follow-ups first (see above); when this one was such a run, the run 5 minutes later must read rows.
if (unread() === 8) { meter6.used = 0; await mailProbe.mailTick(env6, later(5), { meter: meter6, cap: cap6 }); assert.ok(meter6.used <= cap6, 'the run after it stays inside the cap: ' + meter6.used); }
assert.ok(unread() > 0 && unread() < 8, 'some rows waited for a later tick: ' + unread() + ' unread');
for (let i = 1; i <= 12 && unread() > 0; i += 1) { meter6.used = 0; await mailProbe.mailTick(env6, later(61 * i), { meter: meter6, cap: cap6 }); assert.ok(meter6.used <= cap6, 'cap on tick ' + i + ': ' + meter6.used); }
assert.equal(unread(), 0, 'every row read on a later tick');

// A customer with more Applied roles than fit one Gmail query term list: the 15th employer's reply is still found.
sql.exec("DELETE FROM job_mailboxes; DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
inbox.clear();
customer('c-fifteen');
await connect('c-fifteen');
const fifteen = [];
for (let i = 0; i < 15; i += 1) fifteen.push(appliedRole('c-fifteen', { company: 'Fifteen' + String.fromCharCode(97 + i) + 'corp', host: 'fifteen' + String.fromCharCode(97 + i) + '.example', ageHours: 3 + i }));
mailIn('c-fifteen', 'm-fifteen', 'hr@fifteeno.example', 'Application received');
await mailProbe.mailTick(env, later(0));
assert.deepEqual(updatesOf(fifteen[14].applicationId).map((u) => u.category), ['received'], 'the 15th role is searched too');

// A look-alike sender (acme.evil.example) never counts as Acme: the company name must be the sender's own registrable name.
sql.exec("DELETE FROM job_mailboxes; DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%'");
inbox.clear();
customer('c-evil');
await connect('c-evil');
const evil = appliedRole('c-evil', { company: 'Acme', host: 'boards.greenhouse.io' });
mailIn('c-evil', 'm-evil', 'jobs@acme.evil.example', 'Invitation to interview');
mailIn('c-evil', 'm-evil-ok', 'jobs@acme.ie', 'Application received');
await mailProbe.mailTick(env, later(0));
assert.deepEqual(updatesOf(evil.applicationId).map((u) => [u.sender, u.category]), [['jobs@acme.ie', 'received']], 'acme.ie is Acme, acme.evil.example is not');

// A busy inbox: 12 employer mails since the last read are all recorded over successive ticks (paging, a read point, no repeats).
sql.exec("DELETE FROM job_mailboxes; DELETE FROM automation_state WHERE key LIKE 'applydesk-mail%'");
inbox.clear();
customer('c-busy');
await connect('c-busy');
const busyRole = appliedRole('c-busy', { company: 'Busyco', host: 'busyco.example', ageHours: 30 });
for (let i = 0; i < 12; i += 1) mailIn('c-busy', 'm-busy' + i, 'hr@busyco.example', 'Update number ' + i, { minutesAgo: 10 + i });
// An email without an answer in it no longer changes the application: it waits for a person, once each.
for (let i = 1; i <= 30 && waiting('c-busy').length < 12; i += 1) {
  meter6.used = 0;
  await mailProbe.mailTick(env6, later(61 * i), { meter: meter6, cap: cap6 });
  assert.ok(meter6.used <= cap6, 'busy inbox tick ' + i + ' within the cap: ' + meter6.used);
}
assert.equal(new Set(waiting('c-busy').map((mail) => mail.subject)).size, 12, 'all 12 employer mails recorded, each once');
assert.deepEqual([updatesOf(busyRole.applicationId).length, queueRow(busyRole.matchId).state], [0, 'applied']);
// New mail after that is picked up with the read point (nothing repeats).
mailIn('c-busy', 'm-busy-new', 'hr@busyco.example', 'Update number 99', { minutesAgo: 1 });
// Two runs, because every second one does the follow-ups first.
for (const minutes of [61 * 40, 61 * 40 + 5]) { meter6.used = 0; await mailProbe.mailTick(env6, later(minutes), { meter: meter6, cap: cap6 }); }
assert.equal(waiting('c-busy').length, 13);

// The 5-minute tick runs it inside its call budget, and logs when it has no room.
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at'");
// The team was reminded just now. Its email has checks of its own above; on a working day it would take the room of the mail here.
sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES ('applydesk-remind-at', ?1, ?1)").run(new Date().toISOString());
const waits = [];
await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => waits.push(promise) });
await Promise.all(waits);
assert.ok(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'applydesk-mail:%'").get().n > 0, 'the automation tick runs the mail tick');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'applydesk-mail:%'").get().n < 25, true, 'the tick stops at its call budget, not at 25 mailboxes');
globalThis.fetch = plainFetch;

// ---------- Task 17: eligibility gate on every team action ----------
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, parallel: 4 } });
const REASON = { paused: 'ApplyJet is paused for this customer.', ended: 'This customer\'s service has ended.', withdrawn: 'Application Support is stopped for this customer.',
  expired: 'The customer\'s permission to work has expired. Ask them to update it.' };
const gateProfile = (extra = {}) => JSON.stringify({ ...JSON.parse(profile), ...extra });
const blockers = {
  paused: (id) => sql.prepare('UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = ?').run(id),
  ended: (id) => sql.prepare("UPDATE customer_services SET removed_by = 'owner@example.com', removed_at = ? WHERE candidate_id = ?").run(at, id),
  withdrawn: (id) => sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = ?").run(id),
  expired: (id) => sql.prepare('UPDATE application_permissions SET profile_json = ? WHERE candidate_id = ?').run(gateProfile({ visaExpiry: day(-2) }), id),
};
const appCount = (matchId) => sql.prepare('SELECT COUNT(*) AS n FROM applications WHERE match_id = ?').get(matchId).n;
for (const [name, block] of Object.entries(blockers)) {
  const reason = REASON[name];
  const id = 'c-g-' + name;
  customer(id);
  sql.prepare(`INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, team_decides, team_consent_at, team_confirmed_at, started_at, version, updated_by, updated_at)
    VALUES (?, 1, 8, 1, ?, ?, ?, 1, 'owner@example.com', ?)`).run(id, at, at, at, at);
  const held = inState('ready-to-apply', { candidateId: id });
  const free = inState('ready-to-apply', { candidateId: id });
  const toDecide = inState('ready-to-decide', { candidateId: id });
  const waiting = inState('waiting-customer', { candidateId: id, ageHours: 73, reason: 'sign-in' });
  // Eligible: take and the queue list show nothing blocked.
  await take(held);
  assert.ok((await call(QUEUE, { headers: admin })).items.filter((item) => item.candidateId === id).every((item) => item.blocked === null), name + ': nothing blocked yet');
  block(id);
  // The queue list says why, so the page can hide the buttons.
  const listed = (await call(QUEUE, { headers: admin })).items.filter((item) => item.candidateId === id);
  assert.equal(listed.length, 4);
  assert.ok(listed.every((item) => item.blocked === reason), name + ': list rows carry the reason');
  // Take, move (the holder and an owner), decide and Mark applied by anyone but the holder: 409 with the exact reason, nothing changes.
  assert.equal(msg(await take(free, admin, 409)), reason, name + ' take');
  assert.equal(queueRow(free).taken_by, null);
  assert.equal(msg(await take(free, owner, 409)), reason);
  assert.equal(msg(await move(held, 'needs-person', { reason: 'captcha' }, admin, 409)), reason, name + ' move');
  assert.equal(msg(await move(held, 'needs-person', { reason: 'captcha' }, owner, 409)), reason, name + ' owner move (an owner may only close, see Task 18)');
  assert.equal(queueRow(held).state, 'ready-to-apply');
  assert.equal(msg(await decide(toDecide, 'approve', admin, 409)), reason, name + ' decide');
  assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(toDecide).decision, 'pending');
  assert.equal(msg(await move(held, 'applied', {}, ben, 409)), reason, name + ' applied by someone else');
  assert.equal(msg(await move(held, 'applied', {}, owner, 409)), reason, name + ' applied by the owner, who holds no take');
  assert.equal(appCount(held), 0);
  // The system is not gated: the 72-hour return to the team still happens on a blocked customer.
  await internals.reminders(env, new Date().toISOString());
  assert.equal(queueRow(waiting).state, 'needs-person', name + ': system move not gated');
  // Release is not gated either (a holder can always give a role back); then the holder is the one exception: Mark applied.
  const done = await move(held, 'applied', {}, admin);
  assert.equal(done.item.state, 'applied', name + ': the holder records what already happened');
  assert.equal(appCount(held), 1);
  assert.equal(audits(id, 'ApplyJet recorded an application after the block: ' + reason), 1, name + ': audited as after the block');
  assert.equal(audits(id, 'ApplyJet moved a role to Applied'), 1);
}
// Unblocked again, the same actions work (nothing is stuck): a paused customer restarted.
sql.prepare('UPDATE applydesk_autopilot SET running = 1 WHERE candidate_id = ?').run('c-g-paused');
const afterPause = inState('ready-to-apply', { candidateId: 'c-g-paused' });
await take(afterPause);
assert.equal(audits('c-g-paused', 'ApplyJet recorded an application after the block%'), 1, 'only the one after-block audit');
// A holder whose take ran out gets the 409 like anyone else.
const lapsed = inState('ready-to-apply', { candidateId: 'c-g-paused' });
await take(lapsed, ben);
sql.prepare('UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?').run(new Date(Date.now() - 3 * 3600000).toISOString(), lapsed);
blockers.paused('c-g-paused');
assert.equal(msg(await move(lapsed, 'applied', {}, ben, 409)), REASON.paused);
// A customer without a CV, a service ended or a deleted account is hidden from the list; deletion stays a 404 on take.

// Start: refused when the right to work has passed, with the exact text; a date today or later, or none, starts.
const visa = customer('c-visa');
sql.prepare('UPDATE application_permissions SET profile_json = ? WHERE candidate_id = ?').run(gateProfile({ visaExpiry: day(-2) }), 'c-visa');
assert.equal(msg(await put(visa, { action: 'start', version: 0 }, admin, 409)), REASON.expired);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_autopilot WHERE candidate_id = ?').get('c-visa').n, 0, 'nothing written');
assert.equal((await call(visa, { headers: admin })).autopilot.visaExpired, true);
sql.prepare('UPDATE application_permissions SET profile_json = ? WHERE candidate_id = ?').run(gateProfile({ visaExpiry: 'not a date' }), 'c-visa');
assert.equal((await put(visa, { action: 'start', version: 0 })).autopilot.state, 'running', 'an unreadable date is not an expiry');
await put(visa, { action: 'pause', version: 1 });
sql.prepare('UPDATE application_permissions SET profile_json = ? WHERE candidate_id = ?').run(gateProfile({ visaExpiry: dublinToday }), 'c-visa');
assert.equal((await put(visa, { action: 'start', version: 2 })).autopilot.state, 'running', 'expires today: still valid today');
await put(visa, { action: 'pause', version: 3 });
sql.prepare('UPDATE application_permissions SET profile_json = ? WHERE candidate_id = ?').run(gateProfile({ visaExpiry: day(-2) }), 'c-visa');
assert.equal(msg(await put(visa, { action: 'start', version: 4 }, admin, 409)), REASON.expired, 'restart refused too');
assert.equal((await put(visa, { action: 'cap', version: 4, dailyCap: 6 })).autopilot.dailyCap, 6, 'a cap change is not a start');

// No standing OK: the team decides straight away, and the customer never does.
const so = customer('c-standing');
const soRole = role('c-standing');
await call('/api/matches/' + soRole + '/decision', { method: 'POST', headers: person('c-standing'), data: { decision: 'approved', cvVersionId: 'v-' + soRole } }, 409);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(soRole).decision, 'pending');
assert.equal((await decide(soRole, 'approve')).match.decision, 'approved');

// ---------- Task 14: log-in codes for the team member, read from the job mailbox only ----------
// Deepak, 23 Dec 2026: "dont keep this login code". A customer is never asked for a code: no box, no route, no email. The code
// comes from the customer's connected job mailbox, or the role is closed.
// Random ids and times in milliseconds have six digits in a row too, and now and then the very six of a code below. They are taken out before
// looking, so a row that only holds one of those is not read as a kept code.
const RANDOM_IDS = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\bT\d{6}-[0-9A-Z]{8}\b|\b[0-9a-f]{32}\b|\b1\d{12}\b/g;
const holds = (value, needle) => JSON.stringify(value, (key, item) => (typeof item === 'bigint' ? String(item) : item))
  .replace(RANDOM_IDS, ' ').includes(needle);
// The first table (if any) in the whole database whose rows contain the text.
function inDatabase(needle) {
  for (const { name } of sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    if (sql.prepare('SELECT * FROM "' + name + '"').all().some((row) => holds(row, needle))) return name;
  }
  return null;
}
sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES ('kept-code', 'Your code is 739415.', ?)").run(at);
assert.equal(inDatabase('739415'), 'automation_state', 'a code that is kept is found');
sql.prepare("DELETE FROM automation_state WHERE key = 'kept-code'").run();
globalThis.fetch = gmailFetch;
const codeRoute = (matchId) => QUEUE + '/' + matchId + '/code';
const seeCode = (matchId, headers = admin, status = 200) => call(codeRoute(matchId), { method: 'POST', headers, data: {} }, status);
// A role that needs a person for a code, held by the team member unless takenBy is null.
function codeRole(candidateId, { host = 'www.linkedin.com', reason = 'code', state = 'needs-person', takenBy = 'akshay@example.com', company = 'Acme' } = {}) {
  const id = inState(state, { candidateId, reason });
  sql.prepare('UPDATE matches SET url = ?, company = ? WHERE id = ?').run('https://' + host + '/jobs/' + id, company, id);
  if (takenBy) sql.prepare('UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = ?').run(takenBy, new Date().toISOString(), id);
  return id;
}
const auditCount = (action, subject) => sql.prepare('SELECT COUNT(*) AS n FROM staff_activity WHERE action = ? AND subject_id = ?').get(action, subject).n;
const NO_CODE = 'No code yet. Try again in a minute.';
const NO_JOB_MAIL = 'The customer\'s job email is not connected, so there is no code to read. Connect it, or close this role.';
const ASK_NO_CODE = 'We never ask a customer for a log-in code. Read it from their job email, or close this role.';
sql.exec('DELETE FROM job_mailboxes');
inbox.clear();

// Nobody asks the customer. The old route is gone, the dashboard's answer names no role that needs a code, and a role that needs a
// code or an account sends no email: on LinkedIn, on an ordinary portal, with and without a job mailbox.
customer('c-ask');
customer('c-ask-gm');
await connect('c-ask-gm');
mails.length = 0;
for (const [candidateId, url] of [['c-ask', 'https://www.linkedin.com/jobs/view/1'], ['c-ask', 'https://careers.initech.example/job/1'],
  ['c-ask-gm', 'https://ie.indeed.com/viewjob?jk=1'], ['c-ask-gm', 'https://careers.initech.example/job/2']]) {
  for (const reason of ['code', 'account']) {
    const id = inState('ready-to-apply', { candidateId });
    sql.prepare('UPDATE matches SET url = ?, company = ? WHERE id = ?').run(url, 'Initech', id);
    await take(id);
    await move(id, 'needs-person', { reason });
    assert.equal(queueRow(id).state, 'needs-person');
    if (reason !== 'code') continue;
    for (const ask of [{}, { askCustomer: true }]) assert.equal(msg(await move(id, 'waiting-customer', ask, admin, 409)), ASK_NO_CODE);
    assert.equal(queueRow(id).state, 'needs-person', 'the role stays with the team');
    await call('/api/me/applydesk/code', { method: 'POST', headers: person(candidateId), data: { matchId: id, code: '739415' } }, 404);
  }
}
assert.equal(mails.length, 0, 'no email asks a customer for a code');
const askHome = await call('/api/progress', { headers: person('c-ask') });
assert.equal(askHome.applications.length, 4, 'the customer sees the four roles');
assert.doesNotMatch(JSON.stringify(askHome), /code|account/i, 'the dashboard answer names no code request');
assert.equal(inDatabase('739415'), null, 'a code sent to the old route is not kept');

// Reading the customer's job mailbox: only the last 30 minutes, a verified sender from the portal or a known system.
customer('c-gm');
await connect('c-gm');
const gmRole = codeRole('c-gm', { host: 'careers.acme.example', takenBy: 'akshay@example.com' });
// No mail: 404 with the message, and the 404 is not an audit row.
assert.equal(msg(await seeCode(gmRole, admin, 404)), NO_CODE);
assert.equal(auditCount('Portal code viewed', 'c-gm'), 0, 'nothing viewed, nothing audited');
mailIn('c-gm', 'g-spoof', 'jobs@acme.example', 'Your verification code', { verified: false, snippet: 'Your verification code is 999111' });
mailIn('c-gm', 'g-other', 'noreply@unrelated.example', 'Your verification code', { snippet: 'Your verification code is 888222' });
mailIn('c-gm', 'g-old', 'jobs@acme.example', 'Your verification code', { minutesAgo: 40, snippet: 'Your verification code is 777333' });
mailIn('c-gm', 'g-nocode', 'jobs@acme.example', 'Welcome to Acme careers', { snippet: 'Thanks for joining. Order 5551234 is ready.' });
assert.equal(msg(await seeCode(gmRole, admin, 404)), NO_CODE, 'unverified, wrong sender, too old and codeless mail are all ignored');
mailIn('c-gm', 'g-ok', 'no-reply@acme.example', 'Your verification code', { minutesAgo: 5, snippet: 'Use the code 482913 to verify your email.' });
// Others cannot see it: a team member who does not hold the role, bookings staff, a stranger, the customer.
for (const other of [ben, bookings, person('stranger'), person('c-gm')]) await seeCode(gmRole, other, 403);
assert.equal(auditCount('Portal code viewed', 'c-gm'), 0, 'a refused view is no view');
gmailCalls = 0;
const fromMail = await seeCode(gmRole);
assert.equal(fromMail.code, '482913');
assert.equal(fromMail.from, 'acme.example', 'from names the sender domain');
assert.ok(Math.abs(Date.parse(fromMail.receivedAt) - (Date.now() - 5 * 60000)) < 5000, 'receivedAt is when the mail arrived');
assert.ok(gmailCalls <= 8, 'a code read is a handful of Gmail calls: ' + gmailCalls);
assert.equal(auditCount('Portal code viewed', 'c-gm'), 1, 'view audited, host only');
assert.equal((await seeCode(gmRole, owner)).code, '482913', 'an owner sees it too');
assert.equal(inDatabase('482913'), null, 'a code read from mail is not stored');
const hostAudit = sql.prepare("SELECT * FROM staff_activity WHERE action = 'Portal code viewed' AND subject_id = 'c-gm'").get();
assert.ok(!JSON.stringify(hostAudit).includes('482913'), 'audit has no code');
assert.ok(JSON.stringify(hostAudit).includes('acme.example'), 'audit names the host');
// Responses are never cached by browsers.
const noStoreStaff = await worker.fetch(new Request(origin + codeRoute(gmRole), { method: 'POST', headers: { origin, ...admin, 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.80' }, body: '{}' }), env);
assert.equal(noStoreStaff.headers.get('cache-control'), 'no-store');
// A known application system works for any portal; the newest valid mail wins; a code in the subject works; letters and digits.
mailIn('c-gm', 'g-wd', 'no-reply@wd5.myworkday.com', 'One-time passcode', { minutesAgo: 2, snippet: 'Your one-time passcode is K7M2Q9X4. It expires soon.' });
assert.equal((await seeCode(gmRole)).code, 'K7M2Q9X4', 'a Workday sender is on the known list; letters and digits; newest first');
mailIn('c-gm', 'g-subject', 'no-reply@greenhouse-mail.io', 'Security code: 246810', { minutesAgo: 1, snippet: 'Confirm your account.' });
assert.equal((await seeCode(gmRole)).code, '246810', 'greenhouse-mail.io; code in the subject');
mailIn('c-gm', 'g-lever', 'no-reply@hire.lever.co', 'Verification', { minutesAgo: 0.5, snippet: 'Your verification code is 135790' });
assert.equal((await seeCode(gmRole)).code, '135790', 'hire.lever.co');
// Lookalike domains do not count; a plain number is not a code.
sql.exec('DELETE FROM job_mailboxes');
inbox.clear();
await connect('c-gm');
mailIn('c-gm', 'g-evil', 'jobs@acme.example.evil.com', 'Your verification code', { snippet: 'Your verification code is 112233' });
mailIn('c-gm', 'g-evil2', 'jobs@notmyworkday.com', 'Your verification code', { snippet: 'Your verification code is 445566' });
mailIn('c-gm', 'g-bare', 'jobs@acme.example', 'Your application', { snippet: 'We received your application on 2026 and will reply in 5 days.' });
assert.equal(msg(await seeCode(gmRole, admin, 404)), NO_CODE, 'lookalike senders and unrelated numbers are ignored');
// LinkedIn mail (the customer made the job Gmail the primary address) is read, and the audit names the member.
const linGm = codeRole('c-gm', { host: 'www.linkedin.com' });
mailIn('c-gm', 'g-li', 'security-noreply@linkedin.com', 'Your security verification code', { minutesAgo: 1, snippet: 'Your verification code is 606060.' });
assert.equal((await seeCode(linGm)).code, '606060', 'LinkedIn is on the known list');
assert.equal(auditCount('LinkedIn code shown to akshay@example.com', 'c-gm'), 1);
assert.ok(!sql.prepare("SELECT group_concat(action) AS a FROM staff_activity WHERE subject_id = 'c-gm'").get().a.includes('606060'));
// Wrong state, a role nobody or somebody else holds, an expired take.
assert.match(msg(await seeCode(codeRole('c-gm', { reason: 'captcha' }), admin, 409)), /code|account/i);
await seeCode(codeRole('c-gm', { state: 'ready-to-apply', reason: null }), admin, 409);
await seeCode(codeRole('c-gm', { takenBy: null }), admin, 403);
const expiredTake = codeRole('c-gm');
sql.prepare('UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?').run(new Date(Date.now() - 3 * 3600000).toISOString(), expiredTake);
await seeCode(expiredTake, admin, 403);
// The portal may send its code while the role waits for the details of a new account (QA 23 Dec 2026, D4); for any other reason it cannot be read.
assert.equal((await seeCode(codeRole('c-gm', { host: 'www.linkedin.com', state: 'waiting-customer', reason: 'account' }))).code, '606060');
await seeCode(codeRole('c-gm', { state: 'waiting-customer', reason: 'sign-in' }), admin, 409);
await seeCode('no-such-role', admin, 404);
await call(codeRoute(gmRole), { headers: admin }, 405);
// No job mailbox, or one that was disconnected: the team is told so, and nothing is asked from the customer.
customer('c-code');
assert.equal(msg(await seeCode(codeRole('c-code', { host: 'careers.acme.example' }), admin, 409)), NO_JOB_MAIL, 'no mailbox');
await connect('c-code');
sql.prepare("UPDATE job_mailboxes SET disconnected_at = ? WHERE candidate_id = 'c-code'").run(at);
assert.equal(msg(await seeCode(codeRole('c-code', { host: 'careers.acme.example' }), admin, 409)), NO_JOB_MAIL, 'a disconnected mailbox');
const pausedBlock = codeRole('c-code', { host: 'careers.acme.example' });
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, started_at, updated_by, updated_at) VALUES ('c-code', 0, ?1, 'x', ?1)").run(at);
assert.equal(msg(await seeCode(pausedBlock, admin, 409)), REASON.paused, 'a paused customer: the gate text');
sql.prepare("DELETE FROM applydesk_autopilot WHERE candidate_id = 'c-code'").run();

// ---- Task 14 fix round 1 ----
// Sender scope: LinkedIn mail does not answer a Workday role; Google account mail does not answer a Google-hosted role.
customer('c-scope');
await connect('c-scope');
const wdRole = codeRole('c-scope', { host: 'acme.wd3.myworkdayjobs.com' });
mailIn('c-scope', 's-li', 'security-noreply@linkedin.com', 'Your security verification code', { minutesAgo: 1, snippet: 'Your verification code is 313131.' });
mailIn('c-scope', 's-indeed', 'noreply@indeed.com', 'Your verification code', { minutesAgo: 1, snippet: 'Your verification code is 424242.' });
assert.equal(msg(await seeCode(wdRole, admin, 404)), NO_CODE, 'LinkedIn and Indeed mail are not shown for a Workday role');
const googleRole = codeRole('c-scope', { host: 'sites.google.com' });
mailIn('c-scope', 's-google', 'no-reply@accounts.google.com', 'Your Google verification code', { minutesAgo: 1, snippet: 'Your verification code is 535353.' });
assert.equal(msg(await seeCode(googleRole, admin, 404)), NO_CODE, 'a role on sites.google.com never surfaces accounts.google.com codes');
for (const host of ['careers.google.com', 'docs.google.com', 'login.microsoftonline.com', 'foo.github.io']) {
  assert.equal(msg(await seeCode(codeRole('c-scope', { host }), admin, 404)), NO_CODE, host);
}
const liScope = codeRole('c-scope', { host: 'www.linkedin.com' });
assert.equal((await seeCode(liScope)).code, '313131', 'a LinkedIn role gets the LinkedIn code');
assert.equal(auditCount('LinkedIn code shown to akshay@example.com', 'c-scope'), 1, 'the audit label follows the sender');
const indeedScope = codeRole('c-scope', { host: 'uk.indeed.com' });
assert.equal((await seeCode(indeedScope)).code, '424242', 'an Indeed role gets the Indeed code');
assert.equal(auditCount('LinkedIn code shown to akshay@example.com', 'c-scope'), 1, 'an Indeed code is not labelled LinkedIn');
assert.equal(auditCount('Portal code viewed', 'c-scope'), 1);
// A Workday code still shows for a Workday role.
mailIn('c-scope', 's-wd', 'no-reply@acme.wd3.myworkdayjobs.com', 'Your verification code', { minutesAgo: 0.2, snippet: 'Your verification code is 646464.' });
assert.equal((await seeCode(wdRole)).code, '646464');

// Busy inbox: five newer LinkedIn notifications do not push the portal's code out of the 5 results (the query asks for code mail).
customer('c-crowd');
await connect('c-crowd');
const crowdedRole = codeRole('c-crowd', { host: 'www.linkedin.com' });
mailIn('c-crowd', 'b-code', 'security-noreply@linkedin.com', 'Your security verification code', { minutesAgo: 10, snippet: 'Your verification code is 757575.' });
for (let i = 0; i < 6; i += 1) mailIn('c-crowd', 'b-note' + i, 'jobs-noreply@linkedin.com', 'New jobs for you ' + i, { minutesAgo: 1 + i * 0.1, snippet: 'Jobs you might like.' });
assert.equal((await seeCode(crowdedRole)).code, '757575', 'the code is found among newer notifications');
// Years are not codes.
mailIn('c-gm', 'g-year', 'no-reply@greenhouse-mail.io', 'Verification', { minutesAgo: 0.1, snippet: 'Your verification code is 2026 and then 112358.' });
assert.equal((await seeCode(codeRole('c-gm', { host: 'careers.acme.example' }))).code, '112358', 'a year is skipped');
// No code, ever, in any row, email or outgoing call after all of this.
for (const secret of ['482913', 'K7M2Q9X4', '246810', '135790', '606060', '313131', '424242', '646464', '757575', '112358']) {
  assert.equal(inDatabase(secret), null, 'D1 never holds ' + secret);
  assert.ok(!holds(mails, secret) && !holds(fetched, secret), 'no email or call carries ' + secret);
}

// ---------- Task 18: apply pack, proof and no duplicates ----------
const T18_OPEN = 'Check the posting is still open first.';
const T18_PROOF = 'Add the confirmation number or tick that you saw the confirmation screen.';
const openKey = (matchId) => 'applydesk-open:' + matchId;
const proofKey = (matchId) => 'applydesk-proof:' + matchId;
const stateKey = (key) => sql.prepare('SELECT value, updated_at FROM automation_state WHERE key = ?').get(key) ?? null;
customer('c-t18');
await put('/api/staff/candidates/c-t18/autopilot', { action: 'start', version: 0 });
sql.prepare("UPDATE application_permissions SET profile_json = ? WHERE candidate_id = 'c-t18'").run(gateProfile({ visaType: 'stamp-4', sponsorship: 'no', city: 'Cork' }));

// Before a take the posting must have been seen open in the last 24 hours; the Still open button records who checked.
const unchecked = inState('ready-to-apply', { candidateId: 'c-t18', open: false });
assert.equal(msg(await take(unchecked, admin, 409)), T18_OPEN);
assert.equal(msg(await take(unchecked, owner, 409)), T18_OPEN, 'the owner is not exempt');
assert.equal(queueRow(unchecked).taken_by, null);
await call(QUEUE + '/' + unchecked + '/open', { method: 'POST', headers: bookings, data: {} }, 403);
await call(QUEUE + '/nope/open', { method: 'POST', headers: admin, data: {} }, 404);
const checked = await call(QUEUE + '/' + unchecked + '/open', { method: 'POST', headers: admin, data: {} });
assert.deepEqual([checked.item.postingOpen, checked.item.openCheckedBy], [true, 'akshay@example.com']);
assert.equal(stateKey(openKey(unchecked)).value, 'akshay@example.com');
assert.equal(auditCount('ApplyJet checked a posting is still open', 'c-t18'), 1);
assert.equal((await take(unchecked)).item.takenBy, 'akshay@example.com');
sql.prepare('UPDATE automation_state SET updated_at = ? WHERE key = ?').run(new Date(Date.now() - 25 * 3600000).toISOString(), openKey(unchecked));
assert.equal(msg(await take(inState('ready-to-apply', { candidateId: 'c-t18', open: false }), admin, 409)), T18_OPEN);
const stale25 = inState('ready-to-apply', { candidateId: 'c-t18' });
sql.prepare('UPDATE automation_state SET updated_at = ? WHERE key = ?').run(new Date(Date.now() - 25 * 3600000).toISOString(), openKey(stale25));
assert.equal(msg(await take(stale25, admin, 409)), T18_OPEN, 'a check older than 24 hours does not count');
assert.equal((await call(QUEUE + '?state=ready-to-apply', { headers: admin })).items.find((i) => i.matchId === stale25).postingOpen, false);
// The last agent run records the roles it saw open, only the customer's own.
const agentKey = 'gha_' + 'T'.repeat(43);
sql.prepare("INSERT INTO agent_keys (name, key_hash, created_by, created_at) VALUES ('desk-t18', ?, 'owner@example.com', ?)").run((await import('node:crypto')).createHash('sha256').update(agentKey).digest('hex'), at);
const agentCall = (path, data, status = 200) => call(path, { method: 'POST', headers: { authorization: 'Bearer ' + agentKey }, data }, status);
const runBody = (extra) => ({ candidateId: 'c-t18', startedAt: at, finishedAt: at, found: 1, built: 1, ...extra });
const otherRole = inState('ready-to-apply', { candidateId: 'c-queue', open: false });
await agentCall('/api/agent/runs', runBody({ checkedOpen: [stale25, otherRole] }), 201);
assert.equal(stateKey(openKey(stale25)).value, 'agent:desk-t18');
assert.equal(stateKey(openKey(otherRole)), null, 'another customer\'s role is not marked');
assert.equal((await take(stale25)).item.postingOpen, true);
await agentCall('/api/agent/runs', runBody({ checkedOpen: 'x' }), 422);
// QA G13: the run names the postings it opened by job link (ApplyJet knows links, not always match ids). The link is matched like
// a sync record (tracking bits, www and a trailing slash ignored), only among the customer's own jobs; an unknown link is skipped.
const byLink = inState('ready-to-apply', { candidateId: 'c-t18', open: false });
sql.prepare("UPDATE matches SET url = 'https://careers.example.com/jobs/g13-open' WHERE id = ?").run(byLink);
const otherByLink = inState('ready-to-apply', { candidateId: 'c-queue', open: false });
sql.prepare("UPDATE matches SET url = 'https://careers.example.com/jobs/g13-other' WHERE id = ?").run(otherByLink);
assert.equal(msg(await take(byLink, admin, 409)), T18_OPEN);
for (const bad of ['x', ['http://careers.example.com/jobs/g13-open'], [7], Array.from({ length: 101 }, (_, n) => 'https://careers.example.com/jobs/' + n)]) {
  await agentCall('/api/agent/runs', runBody({ checkedOpenUrls: bad }), 422);
}
assert.equal(stateKey(openKey(byLink)), null, 'a refused summary marks nothing');
await agentCall('/api/agent/runs', runBody({ checkedOpenUrls: ['https://www.careers.example.com/jobs/g13-open/?utm_source=x', 'https://careers.example.com/jobs/g13-other',
  'https://careers.example.com/jobs/not-a-match'] }), 201);
assert.equal(stateKey(openKey(byLink)).value, 'agent:desk-t18');
assert.equal(stateKey(openKey(otherByLink)), null, 'another customer\'s job link is not marked');
assert.equal((await call(QUEUE + '?state=ready-to-apply', { headers: admin })).items.find((i) => i.matchId === byLink).postingOpen, true);
assert.equal((await take(byLink)).item.takenBy, 'akshay@example.com');
await call(QUEUE + '/' + byLink + '/release', { method: 'POST', headers: admin, data: {} });
// QA minor (staff console): "Mark applied" on a job link already applied to under another of the customer's roles says so, with the
// role, company and date, instead of "This role changed while you were moving it". Nothing new is recorded.
const firstLink = inState('ready-to-apply', { candidateId: 'c-t18' });
const secondLink = inState('ready-to-apply', { candidateId: 'c-t18' });
sql.prepare("UPDATE matches SET company = 'Link Co', role = 'Data Analyst', url = 'https://careers.example.com/jobs/same-link' WHERE id = ?").run(firstLink);
sql.prepare("UPDATE matches SET company = 'Link Co', role = 'Graduate Analyst', url = 'https://careers.example.com/jobs/same-link' WHERE id = ?").run(secondLink);
await take(firstLink);
await move(firstLink, 'applied');
const sentOn = sql.prepare('SELECT COALESCE(submitted_on, substr(created_at, 1, 10)) AS d FROM applications WHERE match_id = ?').get(firstLink).d;
await take(secondLink);
const twiceLink = msg(await move(secondLink, 'applied', {}, admin, 409));
assert.equal(twiceLink, 'This job link was already applied to under another role (Data Analyst at Link Co) on ' + sentOn + '. Nothing new was recorded. Close this role instead.');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applications WHERE match_id = ?').get(secondLink).n, 0);
assert.equal(queueRow(secondLink).state, 'ready-to-apply');
await move(secondLink, 'closed');
await agentCall('/api/agent/runs', runBody({ dropped: { 'right-to-work': 2, duplicate: 1 } }), 201);

// The apply pack: the taker or an owner reads it; every read renews the take.
const packOf = (matchId, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/pack', { headers }, status);
const packRole = inState('ready-to-apply', { candidateId: 'c-t18' });
sql.prepare("UPDATE matches SET company = 'Pack Co', role = 'Analyst', url = 'https://careers.pack.example/jobs/7?id=9' WHERE id = ?").run(packRole);
sql.prepare("UPDATE application_cv_versions SET ats_score = 91, sha256 = ?, ats_missing_json = ? WHERE match_id = ?").run('a'.repeat(64), JSON.stringify(['Kubernetes', 'SQL Server']), packRole);
sql.prepare("INSERT INTO applydesk_portal_accounts (id, candidate_id, host, login_email, secret_enc, created_by, created_at, updated_by, updated_at) VALUES ('pa-1', 'c-t18', 'careers.pack.example', 'riya@mail.example', 'SEALED-NOT-A-PASSWORD', 'o', ?, 'o', ?), ('pa-2', 'c-t18', 'other.example', 'x@mail.example', 'SEALED2', 'o', ?, 'o', ?)").run(at, at, at, at);
await packOf(packRole, bookings, 403);
assert.equal(msg(await packOf(packRole, admin, 409)), 'Take this role first.');
await take(packRole);
assert.equal(msg(await packOf(packRole, ben, 409)), 'akshay@example.com is working on this role.');
const pack = (await packOf(packRole)).pack;
assert.deepEqual([pack.company, pack.role, pack.jobUrl], ['Pack Co', 'Analyst', 'https://careers.pack.example/jobs/7?id=9']);
assert.deepEqual([pack.cv.id, pack.cv.filename, pack.cv.atsScore, pack.cv.sha256], ['v-' + packRole, 'tailored.pdf', 91, 'a'.repeat(64)]);
assert.ok('coverLetter' in pack, 'the cover letter slot is in the pack');
assert.deepEqual(pack.claims, ['Kubernetes', 'SQL Server'], 'terms the posting wants that are not in the customer\'s facts');
const answerOf = (key) => pack.answers.find((a) => a.key === key);
assert.deepEqual([answerOf('phone').value, answerOf('city').value, answerOf('visa-type').value, answerOf('notice-period').value], ['+353 85 000 0000', 'Cork', 'stamp-4', '2-weeks']);
// The address for the form: the one they made for applications, else the one of the account.
const accountEmail = sql.prepare("SELECT email FROM candidates WHERE id = 'c-t18'").get().email;
assert.equal(answerOf('email')?.value, accountEmail);
sql.prepare("INSERT INTO customer_addresses (candidate_id, jobs_email, jobs_at, jobs_by) VALUES ('c-t18', 'riya.jobs@mail.example', ?, 'customer')").run(new Date().toISOString());
assert.equal((await packOf(packRole)).pack.answers.find((a) => a.key === 'email').value, 'riya.jobs@mail.example');
sql.prepare("DELETE FROM customer_addresses WHERE candidate_id = 'c-t18'").run();
assert.ok(!pack.answers.some((a) => a.key === 'minimum-pay'), 'only answered items are listed');
assert.ok(Array.isArray(pack.answersMissing));
assert.deepEqual(pack.accounts.map((a) => [a.host, a.loginEmail]), [['careers.pack.example', 'riya@mail.example']], 'the account row for this portal only');
assert.ok(!JSON.stringify(pack).includes('SEALED') && !/password|secret/i.test(JSON.stringify(pack)), 'no password, not even sealed');
assert.deepEqual([pack.takenBy, pack.matchId], ['akshay@example.com', packRole]);
// Reading the pack extends the take; an owner may read without a take and changes nothing.
sql.prepare('UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?').run(new Date(Date.now() - 110 * 60000).toISOString(), packRole);
await packOf(packRole);
assert.ok(Date.now() - Date.parse(queueRow(packRole).taken_at) < 60000, 'the take was renewed');
sql.prepare('UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?').run(new Date(Date.now() - 110 * 60000).toISOString(), packRole);
const ownerPack = await packOf(packRole, owner);
assert.equal(ownerPack.pack.matchId, packRole);
assert.ok(Date.now() - Date.parse(queueRow(packRole).taken_at) > 100 * 60000, 'an owner\'s read does not renew someone else\'s take');
sql.prepare('UPDATE applydesk_queue SET taken_at = ? WHERE match_id = ?').run(new Date(Date.now() - 3 * 3600000).toISOString(), packRole);
assert.equal(msg(await packOf(packRole, admin, 409)), 'Take this role first.', 'a lapsed take cannot read the pack');
await packOf('nope', owner, 404);

// No duplicates: the same employer (normalised name or its own domain) applied for in the last 90 days is Dropped.
const dupCustomer = customer('c-dup');
await put(dupCustomer, { action: 'start', version: 0 });
sql.prepare("UPDATE candidates SET email = 'c-dup@example.com' WHERE id = 'c-dup'").run();
sql.prepare("INSERT INTO agent_leases (candidate_id, stage, agent, acquired_at, expires_at) VALUES ('c-dup', 'find', 'desk-t18', ?, ?)").run(at, new Date(Date.now() + 3600000).toISOString());
const prior = appliedRole('c-dup', { company: 'Acme Ireland Ltd', host: 'careers.acme-dup.example', ageHours: 24 * 10 });
let hexSeq = 0;
const syncRole = async (candidate, company, url, role = 'Analyst') => {
  const key = (++hexSeq).toString(16).padStart(32, '0');
  const result = await agentCall('/api/agent/sync', { schema: 'gradharbour.applydesk.push.v2', records: [{ key, kind: 'match', candidateId: candidate, email: candidate + '@example.com', company, role, location: 'Dublin', url }] });
  assert.equal(result.results[0].state, 'created', JSON.stringify(result));
  return result.results[0].id;
};
const dropped1 = await syncRole('c-dup', 'ACME, Limited', 'https://jobs.elsewhere-dup.example/a1');
assert.equal(queueRow(dropped1).state, 'closed', 'same company by normalised name');
assert.match(queueRow(dropped1).note, /^Dropped: duplicate\. Already applied to Acme Ireland Ltd on \d{4}-\d{2}-\d{2}\./);
assert.equal(queueRow(dropped1).reason, null);
const dropped2 = await syncRole('c-dup', 'Totally Different Name', 'https://careers.acme-dup.example/jobs/55');
assert.equal(queueRow(dropped2).state, 'closed', 'same employer domain');
const listed = (await call(QUEUE + '?state=closed', { headers: admin })).items.find((i) => i.matchId === dropped2);
assert.deepEqual([listed.dropped, /duplicate/.test(listed.note)], ['duplicate', true], 'the team sees why');
assert.equal(auditCount('ApplyJet dropped a role: duplicate', dropped2), 1);
// Audit 16 Dec 2026, item 54: only the same employer AND the same role is a duplicate.
const priorRole = sql.prepare('SELECT role FROM matches WHERE id = ?').get(prior.matchId).role;
const otherTitle = await syncRole('c-dup', 'Acme Ireland Ltd', 'https://careers.acme-dup.example/jobs/56', priorRole === 'Account Executive' ? 'Data Engineer' : 'Account Executive');
assert.equal(queueRow(otherTitle).state, 'ready-to-decide', 'same employer, different role is not a duplicate');
sql.prepare("UPDATE matches SET role = 'SDR' WHERE id = ?").run(prior.matchId);
const synonym = await syncRole('c-dup', 'Acme Ireland Ltd', 'https://careers.acme-dup.example/jobs/57', 'Sales Development Representative');
assert.equal(queueRow(synonym).state, 'closed', 'SDR and Sales Development Representative are the same role');
sql.prepare('UPDATE matches SET role = ? WHERE id = ?').run(priorRole, prior.matchId);
const fresh = await syncRole('c-dup', 'Brand New Employer', 'https://careers.brandnew-dup.example/jobs/1');
assert.equal(queueRow(fresh).state, 'ready-to-decide', 'a different employer is not a duplicate');
const viaBoard = await syncRole('c-dup', 'Another Firm', 'https://www.linkedin.com/jobs/view/123');
assert.equal(queueRow(viaBoard).state, 'ready-to-decide', 'a job board domain does not identify an employer');
const oldApp = appliedRole('c-dup', { company: 'Oldco', host: 'careers.oldco-dup.example', ageHours: 24 * 100 });
assert.equal(queueRow(await syncRole('c-dup', 'Oldco', 'https://careers.oldco-dup.example/jobs/2')).state, 'ready-to-decide', 'an application over 90 days old does not count');
await put('/api/staff/candidates/c-t18/autopilot', { action: 'pause', version: 1 });
sql.prepare("INSERT INTO agent_leases (candidate_id, stage, agent, acquired_at, expires_at) VALUES ('c-t18', 'find', 'desk-t18', ?, ?)").run(at, new Date(Date.now() + 3600000).toISOString());
await put('/api/staff/candidates/c-t18/autopilot', { action: 'start', version: 2 });
// c-t18 has open Acme / Analyst rows of its own (an open twin is a duplicate too), so this uses a title only c-dup applied for.
sql.prepare("UPDATE matches SET role = 'Sales Development Representative' WHERE id = ?").run(prior.matchId);
assert.equal(queueRow(await syncRole('c-t18', 'Acme Ireland', 'https://careers.acme-dup.example/jobs/77', 'Sales Development Representative')).state, 'ready-to-decide', 'another customer\'s application is not this customer\'s duplicate');
sql.prepare('UPDATE matches SET role = ? WHERE id = ?').run(priorRole, prior.matchId);
// The same URL is still deduped by the sync itself.
const sameUrl = await agentCall('/api/agent/sync', { schema: 'gradharbour.applydesk.push.v2', records: [{ key: 'f'.repeat(32), kind: 'match', candidateId: 'c-dup', email: 'c-dup@example.com', company: 'Brand New Employer', role: 'Analyst', location: 'Dublin', url: 'https://careers.brandnew-dup.example/jobs/1' }] });
assert.equal(sameUrl.results[0].state, 'duplicate');

// Marking a role applied needs proof: a confirmation number, or the confirmation screen ticked (then the portal's email is looked for).
const proofMove = (matchId, extra, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/move', { method: 'POST', headers, data: { to: 'applied', ...extra } }, status);
const proofRole = inState('ready-to-apply', { candidateId: 'c-t18' });
await take(proofRole);
for (const bad of [{}, { confirmation: '' }, { confirmation: '   ' }, { confirmation: 12345 }, { confirmation: 'x'.repeat(81) }, { screenSeen: false }, { screenSeen: 'yes' }, { confirmation: 'no', screenSeen: false }]) {
  assert.equal(msg(await proofMove(proofRole, bad, admin, 422)), T18_PROOF, JSON.stringify(bad));
}
assert.equal(queueRow(proofRole).state, 'ready-to-apply');
assert.equal(appCount(proofRole), 0);
await proofMove(proofRole, { confirmation: '  REF-778899  ', note: 'sent from the portal' });
assert.equal(queueRow(proofRole).state, 'applied');
assert.equal(stateKey(proofKey(proofRole)).value, 'number');
assert.match(sql.prepare('SELECT notes FROM applications WHERE match_id = ?').get(proofRole).notes, /^Confirmation number: REF-778899/);
assert.match(sql.prepare('SELECT notes FROM applications WHERE match_id = ?').get(proofRole).notes, /sent from the portal/);
const screenRole = inState('ready-to-apply', { candidateId: 'c-t18' });
await take(screenRole);
await proofMove(screenRole, { screenSeen: true });
assert.equal(stateKey(proofKey(screenRole)).value, 'screen');
assert.match(sql.prepare('SELECT notes FROM applications WHERE match_id = ?').get(screenRole).notes, /Confirmation screen seen/);
// The mail tick finds the portal's confirmation email later and upgrades the proof.
customer('c-proof');
await connect('c-proof');
const mailRole = appliedRole('c-proof', { company: 'Proofco', host: 'careers.proofco.example' });
sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, 'screen', ?)").run(proofKey(mailRole.matchId), at);
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at'");
mailIn('c-proof', 'p-receipt', 'no-reply@proofco.example', 'Application received');
await mailProbe.mailTick(env, later(0));
assert.equal(stateKey(proofKey(mailRole.matchId)).value, 'mail', 'the confirmation email was found');
assert.equal(auditCount('ApplyJet found the portal confirmation email', 'c-proof'), 1);
// A role the system or an agent moves is not held to the proof rule (replies are recorded on their own).

// Owner cleanup: a blocked customer's role can still be closed by an owner, audited; nobody else can.
customer('c-blocked18');
await put('/api/staff/candidates/c-blocked18/autopilot', { action: 'start', version: 0 });
const cleanup = inState('needs-person', { candidateId: 'c-blocked18', reason: 'code' });
sql.prepare("UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'c-blocked18'").run();
const REASON_STOPPED = 'Application Support is stopped for this customer.';
assert.equal(msg(await move(cleanup, 'closed', {}, admin, 409)), REASON_STOPPED, 'an admin is still blocked');
assert.equal(msg(await move(cleanup, 'applied', {}, owner, 409)), REASON_STOPPED, 'the owner cannot apply for a blocked customer');
assert.equal(queueRow(cleanup).state, 'needs-person');
assert.equal((await move(cleanup, 'closed', {}, owner)).item.state, 'closed');
assert.equal(auditCount('ApplyJet closed a role after the block: ' + REASON_STOPPED, 'c-blocked18'), 1);
assert.equal(auditCount('ApplyJet moved a role to Closed', 'c-blocked18'), 1);

// Deleting a customer's data also removes their checklist ticks, an old account-access consent, ask stamps and this task's keys.
customer('c-erase');
const eraseRole = inState('ready-to-apply', { candidateId: 'c-erase' });
const eraseKeys = ['details-tick:c-erase:indeed-job-email', 'account-access:c-erase', 'details-ask:c-erase:2026-12-13', openKey(eraseRole), proofKey(eraseRole)];
for (const key of [...eraseKeys, 'details-tick:c-erase-other:x']) sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES (?, '1', ?)").run(key, at);
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-erase', ?)").run(at);
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'c-erase' } });
for (const key of eraseKeys) assert.equal(stateKey(key), null, key + ' removed');
assert.notEqual(stateKey('details-tick:c-erase-other:x'), null, 'another customer\'s key stays');

// Final review C1: the job-board route comes from the role's link on real data (the stored route is empty or a link), with no 'job-board'
// value written by hand. No consent is asked for (founder, 15 and 23 Dec 2026; ApplyJet Connections spec): take, the list
// and Applied work on a LinkedIn, Indeed or Glassdoor role without it.
customer('c-board18');
for (const [index, url] of ['https://www.linkedin.com/jobs/view/77', 'https://ie.indeed.com/viewjob?jk=77', 'https://uk.linkedin.com/jobs/view/78', 'https://www.glassdoor.ie/job-listing/79'].entries()) {
  const boardRole = inState('ready-to-apply', { candidateId: 'c-board18' });
  sql.prepare('UPDATE matches SET url = ? WHERE id = ?').run(url, boardRole);
  if (index === 1) sql.prepare("UPDATE applydesk_queue SET route = 'https://apply.example.com/x' WHERE match_id = ?").run(boardRole);
  assert.equal((await take(boardRole, admin)).item.takenBy, 'akshay@example.com', url);
  assert.equal((await call(QUEUE + '/' + boardRole, { headers: admin })).item.blocked, null, url);
  assert.equal((await call(QUEUE + '/' + boardRole, { headers: admin })).item.route, 'job-board');
  await move(boardRole, 'applied', { confirmation: 'JB-' + index + '-1234' }, admin);
  assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(boardRole).state, 'applied', url);
}

// ---------- Task 19: watchdog, mailbox health, digests and honest numbers ----------
const probe19 = new URL('../dist/server/_task19-probe.mjs', import.meta.url);
await writeFile(probe19, (await readFile(bundle, 'utf8')).replace('export default createWorker(',
  "const __fn = (name) => ({ applydeskWatchdog: typeof applydeskWatchdog === 'function' ? applydeskWatchdog : null, applydeskMailboxHealth: typeof applydeskMailboxHealth === 'function' ? applydeskMailboxHealth : null, workNeedsDigest: typeof workNeedsDigest === 'function' ? workNeedsDigest : null, applydeskReminders, automationTick }[name]);\n"
  + "export const __probe = { watchdog: __fn('applydeskWatchdog'), health: __fn('applydeskMailboxHealth'), digest: __fn('workNeedsDigest'), reminders: __fn('applydeskReminders'), tick: __fn('automationTick') };\nexport default createWorker("));
const { __probe: t19 } = await import(probe19.href);
await unlink(probe19);
for (const name of ['watchdog', 'health', 'digest']) assert.equal(typeof t19[name], 'function', 'Task 19 ' + name + ' exists');

const t19Resend = [];
let t19TokenFail = false;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url === 'https://api.resend.com/emails') { t19Resend.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); }
  if (t19TokenFail && url === 'https://oauth2.googleapis.com/token') return Response.json({ error: 'invalid_grant' }, { status: 400 });
  return gmailFetch(input, init);
};
env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30);
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, parallel: 4 } });
sql.exec("UPDATE applydesk_queue SET state = 'closed'");
sql.exec('DELETE FROM staff_tasks');
sql.exec('DELETE FROM applydesk_runs');
sql.exec('DELETE FROM job_mailboxes');
sql.exec("UPDATE applydesk_autopilot SET running = 0");
const t19Tasks = (like) => sql.prepare("SELECT * FROM staff_tasks WHERE title LIKE ? ORDER BY created_at, id").all(like);
const t19Min = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
const t19Start = async (id) => { const path = customer(id); await put(path, { action: 'start', version: 0 }); return path; };

// Watchdog: no sign of the tool for 6 hours while a customer is running makes one owner task, one open at a time.
const WATCH = 'ApplyJet cloud run has stopped';
await t19Start('c-w19');
await t19.watchdog(env, t19Min(60));
assert.equal(t19Tasks(WATCH).length, 0, 'a run is not overdue after 1 hour');
await t19.watchdog(env, t19Min(7 * 60));
assert.equal(t19Tasks(WATCH).length, 1, 'nothing for 6 hours: one task');
assert.equal(t19Tasks(WATCH)[0].assignee_email, 'owner@example.com');
await t19.watchdog(env, t19Min(8 * 60));
assert.equal(t19Tasks(WATCH).length, 1, 'one open at a time');
sql.prepare("UPDATE staff_tasks SET status = 'done', done_at = ? WHERE title = ?").run(at, WATCH);
sql.prepare("INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, found, built, errors_json) VALUES ('run-w19', 'c-w19', 'a', ?, ?, 1, 1, '[]')").run(t19Min(8 * 60 - 5), t19Min(8 * 60));
await t19.watchdog(env, t19Min(8 * 60 + 30));
assert.equal(t19Tasks(WATCH).length, 1, 'a fresh run summary keeps the watchdog quiet');
await t19.watchdog(env, t19Min(8 * 60 + 361));
assert.equal(t19Tasks(WATCH).length, 2, 'silent for 6 hours again: a new task once the old one is done');
sql.prepare("UPDATE staff_tasks SET status = 'done' WHERE title <> ?").run(WATCH);
// A sign of life is more than a finished run (24 Dec 2026): a long run that beats, and any call of a key that has sent a beat.
const t19Quiet = async (minutes, why) => { await t19.watchdog(env, t19Min(minutes)); assert.equal(t19Tasks(WATCH).length, 2, why); };
sql.prepare("INSERT INTO engine_runs (id, candidate_id, agent, started_at, beat_at) VALUES ('run-w19-long', 'c-w19', 'tool', ?, ?)").run(t19Min(8 * 60), t19Min(20 * 60));
await t19Quiet(25 * 60, 'a run that still beats is a sign of life');
assert.deepEqual(t19Tasks(WATCH).map((task) => task.status), ['done', 'done'], 'the tool is back: its task closes itself, or the next stop would make none');
sql.exec("DELETE FROM engine_runs WHERE id = 'run-w19-long'");
sql.prepare("INSERT INTO agent_keys (name, scope, key_hash, created_by, created_at, last_seen_at) VALUES ('tool-w19', 'all', ?, 'owner@example.com', ?, ?)").run('w'.repeat(64), t19Min(0), t19Min(20 * 60));
sql.prepare("UPDATE agent_keys SET app_version = '1.0', next_run_at = ? WHERE name = 'tool-w19'").run(t19Min(32 * 60));
await t19Quiet(25 * 60, 'nor is a tool that called 5 hours ago missed');
await t19Quiet(32 * 60 + 50, 'it said when it starts again: a night off is no alarm');
sql.prepare("UPDATE agent_keys SET revoked_at = ? WHERE name = 'tool-w19'").run(t19Min(0));
await t19.watchdog(env, t19Min(21 * 60));
assert.equal(t19Tasks(WATCH).length, 3, 'a key that was taken away counts no more');
sql.exec("UPDATE agent_keys SET revoked_at = NULL WHERE name = 'tool-w19'");
// A task under the old name of the tool, as the live list may still hold one, is the same task.
sql.prepare("UPDATE staff_tasks SET title = 'Apply Desk cloud run has stopped' WHERE title = ? AND status <> 'done'").run(WATCH);
await t19Quiet(33 * 60 + 1, 'both spellings of the name count as the open task');
sql.exec("DELETE FROM staff_tasks WHERE title = 'Apply Desk cloud run has stopped'");
await t19.watchdog(env, t19Min(33 * 60 + 1));
assert.equal(t19Tasks(WATCH).length, 3, 'an hour after the time it gave, it is missed');
assert.match(t19Tasks(WATCH).at(-1).notes, /last heard of on \d{4}-\d\d-\d\d \d\d:\d\d UTC, and 1 customer waits for it\. Check that the computer/);
sql.exec("DELETE FROM staff_tasks WHERE title LIKE 'ApplyJet cloud%' AND status <> 'done'");
sql.prepare("UPDATE agent_keys SET next_run_at = ? WHERE name = 'tool-w19'").run(t19Min(900 * 60));
await t19Quiet(44 * 60, 'a far date holds for a day at most');
await t19.watchdog(env, t19Min(45 * 60 + 1));
assert.equal(t19Tasks(WATCH).length, 3, 'and then it is missed all the same');
sql.exec("DELETE FROM agent_keys WHERE name = 'tool-w19'");
sql.exec("DELETE FROM staff_tasks WHERE title LIKE 'ApplyJet cloud%' AND status <> 'done'");
// Nobody may work for a customer whose permission or service has ended: they wait for nothing.
sql.exec("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'c-w19'");
await t19Quiet(30 * 60, 'a stopped customer keeps nobody waiting');
sql.exec("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'c-w19'");
sql.exec("UPDATE staff_tasks SET status = 'done'");
sql.exec("UPDATE applydesk_autopilot SET running = 0");
await t19.watchdog(env, t19Min(40 * 60));
assert.equal(t19Tasks(WATCH).length, 2, 'nobody running: nothing to watch');
// The 5-minute tick runs it.
sql.exec("UPDATE applydesk_autopilot SET running = 1, updated_at = '2020-01-01T00:00:00.000Z' WHERE candidate_id = 'c-w19'");
sql.exec("UPDATE applydesk_runs SET finished_at = '2020-01-01T00:00:00.000Z'");
await t19.tick(env);
assert.equal(t19Tasks(WATCH).filter((task) => task.status !== 'done').length, 1, 'the automations tick runs the watchdog');
sql.exec("UPDATE staff_tasks SET status = 'done'");
sql.exec("UPDATE applydesk_autopilot SET running = 0");

// Mailbox health: a read that fails with an auth error marks the mailbox disconnected; the control says "Reconnect job email";
// the customer gets an email asking to reconnect (at once, after 3 days and after 10 days) and the owner one task.
const mbPath = await t19Start('c-mb19');
await connect('c-mb19');
appliedRole('c-mb19', { company: 'Mailco', host: 'careers.mailco.example' });
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-mail:%' OR key = 'applydesk_mail_at'");
assert.equal((await call(mbPath, { headers: admin })).autopilot.mailboxReconnect, false);
t19TokenFail = true;
await mailProbe.mailTick(env, t19Min(0));
t19TokenFail = false;
assert.ok(sql.prepare("SELECT disconnected_at FROM job_mailboxes WHERE candidate_id = 'c-mb19'").get().disconnected_at, 'an auth error marks it disconnected');
const mbState = (await call(mbPath, { headers: admin })).autopilot;
assert.deepEqual([mbState.mailbox, mbState.mailboxReconnect, mbState.mailboxAction], [false, true, 'Reconnect job email']);
mails.length = 0;
await t19.health(env, t19Min(1));
const mbTitle = (id) => 'ApplyJet: reconnect job email for ' + id;
assert.equal(t19Tasks('ApplyJet: reconnect job email%').length, 1, 'one owner task');
assert.equal(t19Tasks('ApplyJet: reconnect job email%')[0].assignee_email, 'owner@example.com');
// The customer's existing reconnect notice (service_mail) counts as the first email: no second one right away.
assert.equal(mails.filter((letter) => letter.to === 'c-mb19@example.com').length, 0);
// A mailbox disconnected with no notice yet: one email, then not again for 24 hours.
await connect('c-mb19b').catch(() => {});
customer('c-mb19b');
await put('/api/staff/candidates/c-mb19b/autopilot', { action: 'start', version: 0 });
await connect('c-mb19b');
sql.prepare("UPDATE job_mailboxes SET disconnected_at = ?, encrypted_token = '' WHERE candidate_id = 'c-mb19b'").run(t19Min(0));
mails.length = 0;
await t19.health(env, t19Min(2));
const mbMails = () => mails.filter((letter) => letter.to === 'c-mb19b@example.com');
assert.equal(mbMails().length, 1, 'one email asking to reconnect');
assert.match(mbMails()[0].subject, /Reconnect your job email/);
assert.ok(!/refresh|token|c-mb19b\.jobs/.test(mbMails()[0].text), 'no secrets in it');
await t19.health(env, t19Min(120));
assert.equal(mbMails().length, 1, 'once per 24 hours');
await t19.health(env, t19Min(25 * 60));
assert.equal(mbMails().length, 1, 'not every day (QA 30 Dec 2026)');
assert.equal(t19Tasks('ApplyJet: reconnect job email%').length, 2, 'the owner task is made once for each disconnect');
const mbDay = 24 * 60;
await t19.health(env, t19Min(3 * mbDay + 5));
assert.equal(mbMails().length, 2, 'a reminder after 3 days');
await t19.health(env, t19Min(6 * mbDay));
assert.equal(mbMails().length, 2);
await t19.health(env, t19Min(10 * mbDay + 5));
assert.equal(mbMails().length, 3, 'the last one after 10 days');
for (const days of [12, 14, 20, 45]) await t19.health(env, t19Min(days * mbDay));
assert.equal(mbMails().length, 3, 'then no more: the task of the team stays');
assert.equal(t19Tasks('ApplyJet: reconnect job email%').length, 2);
// It stops again later: that is a new disconnect with its own emails.
sql.prepare("UPDATE job_mailboxes SET connected_at = ?, disconnected_at = ? WHERE candidate_id = 'c-mb19b'").run(t19Min(46 * mbDay), t19Min(47 * mbDay));
await t19.health(env, t19Min(47 * mbDay + 5));
assert.equal(mbMails().length, 4, 'a new disconnect is told again');
// A paused customer is not chased.
sql.exec("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'c-mb19b'");
await t19.health(env, t19Min(51 * mbDay));
assert.equal(mbMails().length, 4);
// One customer whose mail keeps failing must not block the next customer (limit 1 per tick).
for (const id of ['c-mbx19', 'c-mby19']) {
  customer(id);
  await put('/api/staff/candidates/' + id + '/autopilot', { action: 'start', version: 0 });
  await connect(id);
}
sql.prepare("UPDATE job_mailboxes SET disconnected_at = ?, encrypted_token = '' WHERE candidate_id = 'c-mbx19'").run(t19Min(70 * 60));
sql.prepare("UPDATE job_mailboxes SET disconnected_at = ?, encrypted_token = '' WHERE candidate_id = 'c-mby19'").run(t19Min(70 * 60 + 1));
mails.length = 0;
mailFailTo = 'c-mbx19@example.com';
for (let i = 0; i < 6; i += 1) { try { await t19.health(env, t19Min(71 * 60 + i), { limit: 1 }); } catch {} }
mailFailTo = null;
assert.equal(mails.filter((letter) => letter.to === 'c-mby19@example.com').length, 1, 'a failing first mailbox customer does not block the next');
assert.equal(mails.filter((letter) => letter.to === 'c-mbx19@example.com').length, 0);
sql.exec('DELETE FROM job_mailboxes');

// Needs a person: the task per item stays; the team gets one digest an hour, with code items flagged live.
const dg = customer('c-dg19');
sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('c-dg19', 'Dana Digest', 'Dublin', '', '', '', '', ?)").run(at);
await put(dg, { action: 'start', version: 0 });
const t19Np = async (reason, company) => {
  const id = inState('ready-to-apply', { candidateId: 'c-dg19' });
  sql.prepare('UPDATE matches SET company = ? WHERE id = ?').run(company, id);
  await take(id);
  await move(id, 'needs-person', { reason });
  return id;
};
sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-digest-%'");
t19Resend.length = 0;
const dgA = await t19Np('captcha', 'Alphaco');
const dgB = await t19Np('code', 'Betaco');
const dgC = await t19Np('sign-in', 'Gammaco');
assert.equal([dgA, dgB, dgC].filter((id) => tasksOf(id).length === 1).length, 3, 'a task for each item stays');
assert.equal(t19Resend.length, 0, 'no email per item');
await t19.digest(env, t19Min(1));
assert.equal(t19Resend.length, 1, 'one digest');
assert.deepEqual(t19Resend[0].to, ['owner@example.com']);
for (const part of ['Alphaco', 'Betaco', 'Gammaco', 'Dana Digest']) assert.ok(t19Resend[0].text.includes(part), 'the digest lists ' + part);
assert.match(t19Resend[0].text, /Betaco[^\n]*Live: open it now/, 'code items are flagged');
assert.equal((t19Resend[0].text.match(/Live: open it now/g) || []).length, 1, 'only the code item');
assert.ok(!/@(?!example\.com)|c-dg19@/.test(t19Resend[0].text.replace(/\S*owner@example\.com\S*/g, '')), 'no customer email in it');
await t19.digest(env, t19Min(5));
assert.equal(t19Resend.length, 1, 'nothing new: no email');
const dgD = await t19Np('unreadable', 'Deltaco');
await t19.digest(env, t19Min(30));
assert.equal(t19Resend.length, 1, 'new items wait for the hourly digest');
await t19.digest(env, t19Min(62));
assert.equal(t19Resend.length, 2);
assert.ok(t19Resend[1].text.includes('Deltaco') && !t19Resend[1].text.includes('Alphaco'), 'only the new items');
await t19.digest(env, t19Min(130));
assert.equal(t19Resend.length, 2, 'then quiet');
// A role that was left waiting for a code before 23 Dec 2026: no reminder to the customer, and the team has it back after 72 hours.
const t19Wait = (reason, hours) => { const id = inState('waiting-customer', { candidateId: 'c-dg19', ageHours: hours, reason }); return id; };
const waitCode = t19Wait('code', 80);
const waitCaptcha = t19Wait('captcha', 80);
mails.length = 0;
await t19.reminders(env, t19Min(0));
assert.equal(queueRow(waitCode).state, 'needs-person', 'a code item goes back to the team after 72 hours');
assert.equal(queueRow(waitCaptcha).state, 'needs-person', 'as every other reason');
assert.equal(mails.filter((letter) => /Reminder: quick step/.test(letter.subject)).length, 0, 'and the customer is not reminded about a code or a CAPTCHA');

// A code in a customer's message is never saved into support messages.
const supportCount = () => sql.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE candidate_id = 'c-dg19'").get().n;
const dgPerson = person('c-dg19');
const before19 = supportCount();
for (const text of ['My LinkedIn code is 482913', 'verification code: 4829', 'otp 91ab27', '482913', 'here you go 482 913, the passcode']) {
  const refusedCode = await call('/api/support', { method: 'POST', headers: dgPerson, data: { message: text } }, 422);
  assert.match(msg(refusedCode), /never need one from you/, text);
  assert.ok(!JSON.stringify(refusedCode).includes('482'), 'the code is not echoed');
}
assert.equal(supportCount(), before19, 'nothing saved');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE message LIKE '%482913%' OR message LIKE '%91ab27%'").get().n, 0);
await call('/api/support', { method: 'POST', headers: dgPerson, data: { message: 'Hello, I had 2 interviews in 2026 and my phone is on.' } }, 201);
await call('/api/support', { method: 'POST', headers: dgPerson, data: { message: 'Can you send my CV again? Thanks' } }, 201);
assert.equal(supportCount(), before19 + 2, 'ordinary messages are saved');

// One Monday email: ApplyJet used to send a customer whose service is paused a second one, "Your GradHarbour week". The weekly report
// goes to them too now (check-customer-reports.mjs), so no part of ApplyJet writes a weekly email.
assert.doesNotMatch(await readFile(new URL('./applydesk-autopilot.mjs', import.meta.url), 'utf8'), /Your GradHarbour week|applydeskWeekly/);

// Started / paused notices when ApplyJet is switched on or off.
customer('c-sw19');
const swPath = '/api/staff/candidates/c-sw19/autopilot';
const swMails = () => mails.filter((letter) => letter.to === 'c-sw19@example.com');
mails.length = 0;
await put(swPath, { action: 'start', version: 0 });
assert.equal(swMails().length, 1);
assert.equal(swMails()[0].subject, 'Application Support has started for you');
await put(swPath, { action: 'cap', version: 1, dailyCap: 5 });
assert.equal(swMails().length, 1, 'a cap change is not announced');
// Audit 17 Dec 2026: a pause is told only after it has lasted 10 minutes, so a short pause by the team sends no
// "paused" and "started" pair (a customer got both 5 seconds apart).
await put(swPath, { action: 'pause', version: 2, });
assert.equal(swMails().length, 1, 'the pause is not told at once');
await t19.tick(env);
assert.equal(swMails().length, 1, 'nor on the next tick inside 10 minutes');
await put(swPath, { action: 'start', version: 3 });
assert.equal(swMails().length, 1, 'a start after a short pause sends nothing: the customer never heard of the pause');
await put(swPath, { action: 'pause', version: 4 });
sql.prepare("UPDATE automation_state SET updated_at = ? WHERE key = 'applydesk-pause-mail:c-sw19'").run(new Date(Date.now() - 11 * 60000).toISOString());
await t19.tick(env);
assert.equal(swMails().length, 2, 'a pause of 10 minutes or more is told once');
assert.equal(swMails()[1].subject, 'Application Support is paused for you');
await t19.tick(env);
assert.equal(swMails().length, 2, 'and only once');
await put(swPath, { action: 'start', version: 1 }, admin, 409);
assert.equal(swMails().length, 2, 'a refused change sends nothing');
await put(swPath, { action: 'start', version: 5 });
assert.equal(swMails().length, 3, 'a start after a pause the customer was told of is told');
assert.equal(swMails()[2].subject, 'Application Support has started for you');
// Many customers started together (Control, engine-staff.mjs): the emails go out with the scheduled job, a few each time, each once.
const many19 = ['c-together1', 'c-together2', 'c-together3'];
for (const id of many19) customer(id);
const manyMails = () => mails.filter((letter) => many19.some((id) => letter.to === id + '@example.com')).map((letter) => letter.to + ' ' + letter.subject).sort();
// Whoever is started and has no connected mailbox gets the email with the button for their Gmail as well (connect-self.mjs), in the same way.
const started19 = (id) => [id + '@example.com Application Support has started for you', id + '@example.com Connect your job email'];
await call('/api/staff/engine/bulk', { method: 'POST', headers: admin, data: { customers: many19.map((id) => ({ id, version: '0.0' })), change: { running: true } } });
assert.deepEqual(manyMails(), [], 'the request itself sends nothing');
for (let index = 0; index < 4 && manyMails().length < 6; index += 1) await t19.tick(env);
assert.deepEqual(manyMails(), many19.flatMap(started19));
await t19.tick(env);
assert.equal(manyMails().length, 6, 'and only once');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'applydesk-start-mail:%'").get().n, 0);

// A customer can stop a role before it is applied: "Stop this application" closes it.
customer('c-nf19');
customer('c-nf19b');
// A role as it is on the customer's own page.
const theirRole = async (candidateId, matchId) => {
  const { applications } = await call('/api/progress', { headers: person(candidateId) });
  return applications.find((item) => item.id === matchId);
};
const nfReady = inState('ready-to-apply', { candidateId: 'c-nf19' });
sql.prepare("UPDATE applydesk_queue SET taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(new Date().toISOString(), nfReady);
assert.equal((await theirRole('c-nf19', nfReady)).stage, 'approved', 'the page shows it in preparation, so it can be stopped');
await stop(person('c-nf19b'), nfReady, 404);
assert.equal(queueRow(nfReady).state, 'ready-to-apply', 'another customer cannot stop it');
await stop(person('c-nf19'), nfReady);
assert.equal(queueRow(nfReady).state, 'closed');
assert.equal(queueRow(nfReady).taken_by, null, 'the hold is released');
assert.equal(auditCount('Customer stopped the application', nfReady), 1);
const nfStopped = await theirRole('c-nf19', nfReady);
assert.deepEqual([nfStopped.stage, nfStopped.stoppedByCustomer], ['declined', true], 'the page says who stopped it');
await stop(person('c-nf19'), nfReady);
assert.equal(auditCount('Customer stopped the application', nfReady), 1, 'pressing again is no error and no second stop');
const nfDecide = inState('ready-to-decide', { candidateId: 'c-nf19' });
assert.equal((await theirRole('c-nf19', nfDecide)).stage, 'shortlisted');
await stop(person('c-nf19'), nfDecide);
assert.equal(queueRow(nfDecide).state, 'closed', 'a role still to decide can be stopped too');
for (const state of ['needs-person', 'waiting-customer']) {
  const roleId = inState(state, { candidateId: 'c-nf19', reason: 'captcha' });
  await stop(person('c-nf19'), roleId);
  assert.equal(queueRow(roleId).state, 'closed', state + ' can be stopped');
}
const nfApplied = appliedRole('c-nf19').matchId;
assert.match(msg(await stop(person('c-nf19'), nfApplied, 409)), /already applied/i);
assert.equal(queueRow(nfApplied).state, 'applied');
await stop(person('c-nf19'), 'nope', 404);
await call(STOP, { method: 'GET', headers: person('c-nf19') }, 405);

// Customer data deletion also removes this task's markers.
customer('c-er19');
const erKeys = ['applydesk-weekly:c-er19', 'applydesk-mbox:c-er19', 'applydesk-mail:c-er19', 'applydesk-mail-cursor:c-er19', 'applydesk-run-fail:c-er19'];
for (const key of [...erKeys, 'applydesk-weekly:c-er19-other']) sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES (?, '1', ?)").run(key, at);
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-er19', ?)").run(at);
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'c-er19' } });
for (const key of erKeys) assert.equal(stateKey(key), null, key + ' removed');
assert.notEqual(stateKey('applydesk-weekly:c-er19-other'), null);
delete env.GRADHARBOUR_RESEND_KEY;

// Task 7: the Customers list carries each customer's ApplyJet state (same words as the per-customer view), one query set for all rows.
{
  const list = (await call('/api/staff/progress', { headers: owner })).customers;
  for (const id of ['c-ready', 'c-nocv', 'c-service-off', 'c-facts', 'c-nosvc', 'c-blocked']) {
    const row = list.find((item) => item.id === id);
    if (!row) continue;
    const one = (await call(`/api/staff/candidates/${id}/autopilot`, { headers: owner })).autopilot;
    assert.deepEqual(row.autopilotState && { state: row.autopilotState.state, missing: row.autopilotState.missing, version: row.autopilotState.version, running: row.autopilotState.running },
      { state: one.state, missing: one.missing, version: one.version, running: one.running }, id + ' list state matches the customer state');
  }
  assert.equal(list.find((item) => item.id === 'c-nocv').autopilotState.state, 'missing-cv');
  assert.equal(list.find((item) => item.id === 'c-facts').autopilotState.state, 'no-facts');
  // The customer's window shows the latest run: when, roles found, CVs built, average ATS and what went wrong in it.
  assert.equal((await call('/api/staff/candidates/c-facts/autopilot', { headers: owner })).autopilot.lastRun, null);
  sql.prepare("INSERT INTO applydesk_runs (id, candidate_id, agent, started_at, finished_at, found, built, avg_ats) VALUES ('run-old', 'c-facts', 'a', ?, '2026-01-01T00:00:00.000Z', 9, 9, 50), ('run-new', 'c-facts', 'a', ?, ?, 7, 5, 88)").run(at, at, at);
  assert.deepEqual((await call('/api/staff/candidates/c-facts/autopilot', { headers: owner })).autopilot.lastRun, { finishedAt: at, found: 7, built: 5, avgAts: 88, problems: [] });
  for (const [saved, problems] of [['["The job page did not load.","No tailored CV for Acme."]', ['The job page did not load.', 'No tailored CV for Acme.']], ['[]', []], ['broken', []]]) {
    sql.prepare("UPDATE applydesk_runs SET errors_json = ? WHERE id = 'run-new'").run(saved);
    assert.deepEqual((await call('/api/staff/candidates/c-facts/autopilot', { headers: owner })).autopilot.lastRun.problems, problems, saved);
  }
}

// Review fix: D1 allows 100 bound parameters per query; the list with more than 100 customers must still work.
{
  for (let i = 0; i < 150; i++) customer('c-wide' + i, { cv: false, mode: null, service: false });
  const list = (await call('/api/staff/progress', { headers: owner })).customers;
  assert.ok(list.filter((item) => item.id.startsWith('c-wide')).length >= 100, 'more than 100 customers listed');
  assert.ok(list.filter((item) => item.id.startsWith('c-wide')).every((item) => item.autopilotState), 'every row has a state');
  // The page script is plain UTF-8 (a stray Latin-1 byte shows as a replacement character).
  const bytes = await readFile(new URL('../dist/staff-customers.js', import.meta.url));
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'dist/staff-customers.js is valid UTF-8');
}

// Review fix r1: a running customer can always be paused, even when a blocker (missing CV, service not turned on, service ended) wins the state.
{
  // One rule for the card's "More" and the window's Overview (dist/staff-customer-kit.js), run here as the pages do.
  const kit = await readFile(new URL('../dist/staff-customer-kit.js', import.meta.url), 'utf8');
  const rule = (name) => new RegExp('export const ' + name + ' = ([\\s\\S]+?);\\r?\\n').exec(kit)[1];
  const { step, shown } = new Function('applying', 'return { step: ' + rule('engineStep') + ', shown: ' + rule('engineShown') + ' }')((row) => row.services.includes('application-support'));
  for (const state of ['missing-cv', 'service-off', 'service-ended', 'no-facts', 'running', 'paused', 'ready']) assert.deepEqual([step({ running: true, state }).action, step({ running: true, state }).can], ['pause', true], 'pause while running, whatever the state word: ' + state);
  assert.deepEqual(['ready', 'paused', 'missing-cv', 'service-off', 'service-ended', 'no-facts'].map((state) => [step({ running: false, state }).action, step({ running: false, state }).can]), [['start', true], ['start', true], ['start', false], ['start', false], ['start', false], ['start', false]]);
  // The one status of a customer. "Applications are off" is a switch, not a missing detail.
  const [names, status] = [/const ENGINE = [\s\S]+?\};/, /function applyStatus[\s\S]+?\r?\n\}/].map((part) => part.exec(kit)[0]);
  const applyStatus = new Function('paying', 'applying', names + ' ' + status + ' return applyStatus;')(() => true, () => true);
  assert.deepEqual(['service-off', 'no-facts', 'missing-cv', 'paused', 'ready'].map((state) => applyStatus({ behind: [], autopilotState: { state } })[0]),
    ['Applications are off', 'Details missing', 'CV missing', 'Paused by us', 'Ready to start']);
  const row = (autopilotState, services = [], more = {}) => shown({ autopilotState, services, team: false, deleting: false, ...more });
  assert.deepEqual([row({ running: true }), row({ state: 'service-ended' }), row({ state: 'ready' }), row({ state: 'ready' }, ['application-support'])], [true, true, false, true], 'the control also shows for running or ended-service customers');
  assert.deepEqual([row({ running: true }, [], { team: true }), row({ running: true }, [], { deleting: true })], [false, false], 'never for a team account or one that is being deleted');
}

// Task 8: the Apply queue view. Every Ready to decide role carries Approve and Decline: the team always decides, so the list has no per-customer flag.
{
  customer('c-t8team');
  sql.prepare(`INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at)
    VALUES ('c-t8team', 1, 8, ?, 1, 'owner@example.com', ?)`).run(at, at);
  const teamRole = inState('ready-to-decide', { candidateId: 'c-t8team' });
  const ownRole = inState('ready-to-decide', { candidateId: 'c-queue' });
  const items = (await call(QUEUE, { headers: admin })).items;
  for (const id of [teamRole, ownRole]) assert.equal('teamDecides' in items.find((item) => item.matchId === id), false, 'no per-customer decides flag');
  const page = await readFile(new URL('../dist/staff-apply-queue.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../dist/staff.html', import.meta.url), 'utf8');
  const entry = await readFile(new URL('../dist/staff.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../dist/staff-premium.css', import.meta.url), 'utf8');
  assert.match(html, /href="#apply-queue"[^>]*>[\s\S]*?Apply queue/, 'the Apply queue tab');
  assert.match(html, /id="apply-queue"/, 'the Apply queue view');
  assert.match(entry, /import '\/staff-apply-queue\.js'/, 'staff.js loads the view');
  assert.match(css, /\.s-count\.is-red/, 'red count style');
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(page)));
  assert.match(page, /import \{ cvPanel, shownFormat \} from '\/staff-cv-panel\.js'/, 'a CV opens with its score (cvView until part 6)');
  assert.match(page, /\/api\/staff\/apply-queue/, 'reads the queue');
  for (const verb of ['take', 'release', 'open', 'move', 'decide']) assert.match(page, new RegExp("act\\(item, '" + verb + "'"), 'calls ' + verb);
  for (const label of ['Approve', 'Decline', 'Take', 'Open portal', 'Mark needs a person', 'Ask the customer', 'Mark applied', 'Close']) assert.ok(page.includes("'" + label + "'"), 'button ' + label);
  assert.match(page, /rel[:=]\s*'noopener/, 'the portal opens with rel=noopener');
  assert.match(page, /target: '_blank'/, 'the portal opens in a new tab');
  assert.match(page, /customerNote/, 'Ask the customer sends customerNote');
  assert.match(page, /askCustomer: true/, 'Ask the customer asks the server to email');
  assert.doesNotMatch(page, /\bnote: customer/, 'the internal note is not the customer note');
  assert.match(page, /item\.blocked/, 'blocked customers get no buttons');
  assert.doesNotMatch(page, /teamDecides|The customer decides/, 'Approve and Decline for every Ready to decide role, no customer-decides text');
  // The words are shared with My work, so they stand in the file with the rules.
  const words = await readFile(new URL('../dist/staff-apply-queue-rules.js', import.meta.url), 'utf8');
  for (const reason of ['captcha', 'sign-in', 'account', 'code', 'unreadable']) assert.match(words, new RegExp("[ {,]'?" + reason + "'?: '"), 'reason ' + reason);
  assert.doesNotMatch(page, /placeholder/, 'form boxes carry a label only');
  assert.match(page, /confirmation/, 'Mark applied sends proof');
  assert.match(page, /screenSeen/, 'Mark applied can tick the confirmation screen');
  assert.match(page, /#apply-queue\?match=/, 'the owner email link (#apply-queue?match=) opens that role');

  // Behaviour, not source text: the page's rules module is plain JS, so run it. A regression of #62 (owner Close on blocked rows) fails here.
  const rules = await import('../dist/staff-apply-queue-rules.js');
  assert.match(page, /from '\/staff-apply-queue-rules\.js'/, 'the page uses the rules module');
  // The queue opens on the first state with something this person can work on.
  const opens = (items, counts = {}, states = ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer']) => rules.firstState(items.map(([state, takenBy = null, blocked = null]) => ({ state, takenBy, blocked })), counts, 'me@x', states);
  assert.equal(opens([['ready-to-decide'], ['ready-to-apply'], ['needs-person']]), 'needs-person');
  assert.equal(opens([['needs-person', 'other@x'], ['needs-person', null, 'Paused'], ['ready-to-apply']], { 'needs-person': 2 }), 'ready-to-apply', 'a colleague has one, the other can not be done');
  assert.equal(opens([['needs-person', 'me@x'], ['ready-to-apply']]), 'needs-person', 'my own counts');
  assert.equal(opens([['ready-to-decide'], ['waiting-customer']]), 'ready-to-decide');
  assert.equal(opens([['ready-to-decide'], ['ready-to-apply', 'other@x']], { 'ready-to-apply': 1 }, ['needs-person', 'ready-to-apply', 'waiting-customer']), 'ready-to-apply', 'never a state this person has not');
  assert.equal(opens([]), 'needs-person');
  // Ready to decide too (second round, 23 Dec 2026): nobody can approve such a role, so without Close it stayed there for ever.
  for (const state of ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'reply']) {
    assert.equal(rules.canCloseBlocked({ state, blocked: 'Service paused' }, true), true, 'its holder or an owner can Close a blocked ' + state + ' row');
    assert.equal(rules.canCloseBlocked({ state, blocked: 'Service paused' }, false), false, 'other staff cannot Close a blocked ' + state + ' row');
  }
  assert.equal(rules.canCloseBlocked({ state: 'closed', blocked: 'Service paused' }, true), false, 'no Close for a closed row');
  // The server lets the person who holds the role record an application that was sent just before the block (applydeskMove).
  for (const state of ['ready-to-apply', 'needs-person']) assert.equal(rules.recordsBlocked({ state, blocked: 'Service paused' }, true), true, state);
  assert.deepEqual([rules.recordsBlocked({ state: 'needs-person', blocked: 'Service paused' }, false), rules.recordsBlocked({ state: 'ready-to-decide', blocked: 'Service paused' }, true),
    rules.recordsBlocked({ state: 'needs-person', blocked: null }, true)], [false, false, false]);
  // A role that is over takes no application any more: the server refuses it (recordApplication), so the page offers Close alone.
  const over = [...(await readFile(new URL('./applydesk-autopilot.mjs', import.meta.url), 'utf8')).match(/^const APPLYDESK_STOPPED = \{(.*)\};$/m)[1].matchAll(/: '([^']+)'/g)].map(([, text]) => text);
  assert.ok(over.length >= 2, over.join(' | '));
  for (const blocked of over) assert.deepEqual([rules.recordsBlocked({ state: 'needs-person', blocked }, true), rules.canCloseBlocked({ state: 'needs-person', blocked }, true)], [false, true], blocked);
  // What the team reads after adding a role by hand (Customers): where it waits, and what the queue already knows about it.
  assert.equal(rules.addedText({ state: 'ready-to-decide', note: null }), 'Job match added. It waits in the Apply queue, under Ready to decide.');
  assert.equal(rules.addedText({ state: 'ready-to-decide', note: 'Looks like a duplicate: the same role at Openco is already in the queue.' }),
    'Job match added. It waits in the Apply queue, under Ready to decide. Looks like a duplicate: the same role at Openco is already in the queue.');
  assert.equal(rules.addedText({ state: 'closed', note: 'Dropped: duplicate.' }), 'Job match added. Dropped: duplicate.');
  assert.match(await readFile(new URL('../dist/staff-customer-jobs.js', import.meta.url), 'utf8'), /addedText\(/, "the customer's window uses it");
  // The apply pack holds the saved ids; the page says them in the words of the customer's own form (dashboard.html).
  const own = await readFile(new URL('../dist/dashboard.html', import.meta.url), 'utf8');
  for (const [key, name] of [['visa-type', 'visaType'], ['notice-period', 'noticePeriod'], ['education-level', 'educationLevel'], ['relocate', 'relocate'], ['driving-licence', 'drivingLicence']]) {
    const lists = [...own.matchAll(new RegExp('<select name="' + name + '"[^>]*>(.*?)</select>', 'gs'))].map(([, options]) => [...options.matchAll(/<option value="([^"]+)">([^<]*)/g)]);
    const options = lists.sort((a, b) => b.length - a.length)[0];
    assert.ok(options?.length >= 2, name + ' is on the form');
    for (const [, value, label] of options) assert.equal(rules.answerText({ key, value }), label, key + ' ' + value);
  }
  assert.deepEqual([rules.answerText({ key: 'sponsorship', value: 'needs' }), rules.answerText({ key: 'sponsorship', value: 'no' })], ['Needs sponsorship', 'Does not need sponsorship']);
  assert.equal(rules.answerText({ key: 'city', value: 'no' }), 'no', 'words the customer typed stay as they are');
  const waiting = { state: 'needs-person', blocked: null, takenBy: null };
  assert.equal(rules.needsHands(waiting), true, 'a free role needing a person counts');
  assert.equal(rules.needsHands({ ...waiting, blocked: 'Service paused' }), false, 'a blocked role does not count');
  assert.equal(rules.needsHands({ ...waiting, takenBy: 'a@example.com' }), false, 'a held role does not count');
  assert.equal(rules.needsHands({ state: 'ready-to-decide' }), true, 'a role waiting for a decision counts');
  assert.equal(rules.needsHands({ state: 'applied' }), false, 'applied does not count');
  // Continue only on paused (QA 23 Dec 2026, D9): the server refuses it for a by-hand session, so 'manual' offers Close alone.
  // Cloud controls (#63): which buttons a row offers per session state and identity. The server rechecks every call.
  const act = (state, who, extra = {}) => rules.cloudControls({ item: { state: 'needs-person', ...extra.item }, session: state ? { state, ...extra.session } : null, holder: who === 'holder', owner: who === 'owner' });
  const expected = { none: ['start'], opening: ['close'], running: ['close'], paused: ['continue', 'close'], manual: ['close'], review: ['approve', 'close'], submitting: [], closed: ['start'], done: ['start'], failed: ['start'] };
  for (const who of ['holder', 'owner']) for (const [state, buttons] of Object.entries(expected)) {
    const ready = { item: { state: 'ready-to-apply' }, session: state === 'none' ? null : { state } };
    const got = rules.cloudControls({ item: ready.item, session: ready.session, holder: who === 'holder', owner: who === 'owner' });
    assert.deepEqual(got, buttons, who + ' sees ' + buttons.join('+') + ' for ' + state);
  }
  for (const state of Object.keys(expected)) assert.deepEqual(rules.cloudControls({ item: { state: 'ready-to-apply' }, session: state === 'none' ? null : { state }, holder: false, owner: false }), [], 'other staff see no cloud buttons for ' + state);
  assert.deepEqual(act('none', 'holder'), [], 'Start only for a ready-to-apply role');
  assert.deepEqual(rules.cloudControls({ item: { state: 'ready-to-apply', blocked: 'Service paused' }, session: null, holder: true, owner: true }), [], 'a blocked role offers nothing');
  for (const who of ['holder', 'owner']) for (const state of Object.keys(expected)) assert.equal(act(state, who).includes('approve'), state === 'review', 'Approve only on review (' + who + ', ' + state + ')');
  assert.equal(act('review', 'holder', { session: { route: 'job-board' } }).includes('approve'), false, 'no Approve for a by-hand job-board session');
  assert.equal(rules.showLiveView({ state: 'paused' }, true), true, 'live view link while paused');
  assert.equal(rules.showLiveView({ state: 'closed' }, true), false, 'no live view link for a closed session');
  assert.equal(rules.showLiveView({ state: 'paused' }, false), false, 'no live view link for other staff');
  assert.match(page, /noopener noreferrer/, 'the live view opens with rel=noopener noreferrer');
  for (const label of ['Start in the cloud', 'Open live view', 'Done, continue', 'Approve and submit']) assert.ok(page.includes("'" + label + "'"), 'button ' + label);
  assert.doesNotMatch(page, /console\.|localStorage|sessionStorage|data-live|dataset/, 'the live view link is never logged or stored');
  // The red count uses the shared danger token, not a hard-coded colour.
  assert.match(css, /\.s-count\.is-red \{[^}]*var\(--d-bad\)/, 'red count uses --d-bad');
  assert.doesNotMatch(css, /\.s-count\.is-red[^}]*#[0-9a-f]{3,6}\b/i, 'no hard-coded colour on the red count');
}

// A match synced while the autopilot was off gets its queue row when the autopilot starts (and again on a resume), never twice.
{
  const late = customer('c-prestart');
  const lateMatch = (id, company, extra = {}) => sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at, closed_at, decision) VALUES (?, 'c-prestart', ?, 'Analyst', 'Dublin', ?, '', ?, ?, ?)")
    .run(id, company, 'https://' + id + '.test/job', at, extra.closed ? at : null, extra.decision || 'pending');
  lateMatch('lm-pending', 'Kaseya Test');
  lateMatch('lm-closed', 'Closed Co', { closed: true });
  lateMatch('lm-approved', 'Decided Co', { decision: 'approved' });
  lateMatch('lm-applied', 'Applied Co');
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('la-1', 'lm-applied', 'submitted', '', 'https://example.com/proof', ?, ?)").run(at, at);
  lateMatch('lm-dup-old', 'Repeat Co', { decision: 'approved' });
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('la-2', 'lm-dup-old', 'submitted', '', 'https://example.com/proof', ?, ?)").run(at, at);
  lateMatch('lm-dup-new', 'Repeat Co');
  const lateQueue = (id) => sql.prepare('SELECT state, note FROM applydesk_queue WHERE match_id = ?').get(id);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_queue WHERE candidate_id = 'c-prestart'").get().n, 0, 'nothing is queued while the autopilot is off');
  await put(late, { action: 'start', version: 0 });
  assert.equal(lateQueue('lm-pending').state, 'ready-to-decide', 'a pending match gets a queue row at start');
  for (const id of ['lm-closed', 'lm-approved', 'lm-applied', 'lm-dup-old']) assert.equal(lateQueue(id), undefined, id + ' gets no queue row');
  assert.equal(lateQueue('lm-dup-new').state, 'closed', 'a duplicate employer is closed');
  assert.match(lateQueue('lm-dup-new').note, /^Dropped: duplicate\. Already applied to Repeat Co on /);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_queue WHERE candidate_id = 'c-prestart'").get().n, 2);
  // Pause, add a match, resume: the new match is queued, the existing rows stay as they are.
  sql.prepare("UPDATE applydesk_queue SET note = 'kept' WHERE match_id = 'lm-pending'").run();
  await put(late, { action: 'pause', version: 1 });
  lateMatch('lm-resume', 'Resume Co');
  await put(late, { action: 'start', version: 2 });
  assert.equal(lateQueue('lm-resume').state, 'ready-to-decide', 'a resume queues the match synced while paused');
  assert.equal(lateQueue('lm-pending').note, 'kept', 'an existing row is never changed');
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_queue WHERE candidate_id = 'c-prestart'").get().n, 3, 'no duplicate rows');
}

// Audit 17 Dec 2026: an application or a close sent over the agent link moves the queue row too, so the queue, the
// customer card and the customer file agree. Before, the row stayed Ready to apply after the agent recorded the application.
{
  for (const stage of ['apply', 'track']) sql.prepare("INSERT OR REPLACE INTO agent_leases (candidate_id, stage, agent, acquired_at, expires_at) VALUES ('c-dup', ?, 'desk-t18', ?, ?)")
    .run(stage, at, new Date(Date.now() + 3600000).toISOString());
  const linkRecord = (record) => agentCall('/api/agent/sync', { schema: 'gradharbour.applydesk.push.v2',
    records: [{ key: (++hexSeq).toString(16).padStart(32, '0'), candidateId: 'c-dup', email: 'c-dup@example.com', ...record }] });
  const shaOf = 'b'.repeat(64);
  const appliedByAgent = inState('ready-to-apply', { candidateId: 'c-dup' });
  sql.prepare('UPDATE application_cv_versions SET sha256 = ? WHERE id = ?').run(shaOf, 'v-' + appliedByAgent);
  sql.prepare("UPDATE applydesk_queue SET taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(at, appliedByAgent);
  const sent = await linkRecord({ kind: 'application', url: 'https://example.com/' + appliedByAgent, cvSha256: shaOf });
  assert.equal(sent.results[0].state, 'created', JSON.stringify(sent));
  assert.deepEqual([queueRow(appliedByAgent).state, queueRow(appliedByAgent).taken_by], ['applied', null], 'an agent application moves the row to Applied');
  // A row left behind by the old code is put right when the application is sent again.
  const stuck = inState('ready-to-apply', { candidateId: 'c-dup' });
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id) VALUES ('app-stuck', ?, 'submitted', '', '', ?, ?, ?)")
    .run(stuck, at, at, 'v-' + stuck);
  const again = await linkRecord({ kind: 'application', url: 'https://example.com/' + stuck, cvSha256: shaOf });
  assert.equal(again.results[0].state, 'duplicate');
  assert.equal(queueRow(stuck).state, 'applied', 'a re-sent application repairs a row stuck in Ready to apply');
  // A close: the row is closed with the reason in its note.
  const closedByAgent = inState('ready-to-decide', { candidateId: 'c-dup' });
  const closed = await linkRecord({ kind: 'close', url: 'https://example.com/' + closedByAgent, reason: 'Posting closed' });
  assert.equal(closed.results[0].state, 'updated', JSON.stringify(closed));
  assert.deepEqual([queueRow(closedByAgent).state, queueRow(closedByAgent).note], ['closed', 'Posting closed'], 'an agent close closes the row');
  // The same job found on two sites (LinkedIn and Workday, "Twin Co Ltd" and "Twin Co") is one role: the second is dropped
  // while the first is still open. Before, both were queued and both could be approved and applied (Rippling, &Open).
  const dupState = (await call('/api/staff/candidates/c-dup/autopilot', { headers: admin })).autopilot;
  if (!dupState.running) await put('/api/staff/candidates/c-dup/autopilot', { action: 'start', version: dupState.version });
  const twinA = await syncRole('c-dup', 'Twin Co Ltd', 'https://www.linkedin.com/jobs/view/9001', 'Account Manager');
  const twinB = await syncRole('c-dup', 'Twin Co', 'https://twinco.wd3.myworkdayjobs.com/en-US/careers/job/Dublin/Account-Manager_R1', 'Account Manager');
  assert.equal(queueRow(twinA).state, 'ready-to-decide');
  assert.equal(queueRow(twinB).state, 'closed', 'the twin of an open role is dropped');
  assert.equal(queueRow(twinB).note, 'Dropped: duplicate. The same role at Twin Co Ltd is already in the queue.');
  assert.equal(queueRow(await syncRole('c-dup', 'Twin Co', 'https://twinco.wd3.myworkdayjobs.com/en-US/careers/job/Dublin/Analyst_R2', 'Data Analyst')).state, 'ready-to-decide', 'another role at the same employer is not a twin');
  // A twin of a role that was closed (or declined) is a new chance, not a duplicate.
  sql.prepare("UPDATE applydesk_queue SET state = 'closed' WHERE match_id = ?").run(twinA);
  assert.equal(queueRow(await syncRole('c-dup', 'Twin Co', 'https://careers.twinco.example/jobs/am', 'Account Manager')).state, 'ready-to-decide', 'a twin of a closed role is queued');
  // A role with an application, or whose job was closed, cannot be taken even if its row still says Ready to apply.
  const takenTwice = inState('ready-to-apply', { candidateId: 'c-dup' });
  sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('app-twice', ?, 'submitted', '', '', ?, ?)").run(takenTwice, at, at);
  assert.equal(msg(await take(takenTwice, admin, 409)), 'This role already has an application recorded.');
  const takenClosed = inState('ready-to-apply', { candidateId: 'c-dup' });
  sql.prepare('UPDATE matches SET closed_at = ? WHERE id = ?').run(at, takenClosed);
  assert.equal(msg(await take(takenClosed, admin, 409)), 'This job was closed.');
  // A past application imported over the link moves its row out of Ready to decide too (it could never leave it).
  const pastRole = role('c-dup', { cv: false });
  const dublinToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date());
  const past = await linkRecord({ kind: 'application', past: true, url: 'https://example.com/' + pastRole, submittedOn: dublinToday });
  assert.equal(past.results[0].state, 'created', JSON.stringify(past));
  assert.equal(queueRow(pastRole).state, 'applied', 'an imported past application moves the row to Applied');
  // The customer's own page leaves out roles not prepared yet (no tailored CV) and roles dropped as a duplicate; the team sees all.
  const noCv = role('c-dup', { cv: false });
  const withCv = inState('ready-to-decide', { candidateId: 'c-dup' });
  const droppedWithCv = inState('ready-to-decide', { candidateId: 'c-dup' });
  sql.prepare("UPDATE applydesk_queue SET state = 'closed', note = 'Dropped: duplicate. Already applied to Acme on 2026-12-01.' WHERE match_id = ?").run(droppedWithCv);
  const seen = (await call('/api/progress', { headers: person('c-dup') })).applications.map((item) => item.id);
  for (const hidden of [noCv, droppedWithCv, dropped1]) assert.ok(!seen.includes(hidden), hidden + ' is not shown to the customer');
  for (const shown of [withCv, appliedByAgent, stuck]) assert.ok(seen.includes(shown), shown + ' is shown to the customer');
  const team = (await call('/api/staff/matches?candidateId=c-dup', { headers: admin })).matches.map((m) => m.id);
  for (const id of [noCv, droppedWithCv]) assert.ok(team.includes(id), 'the team still sees ' + id);
}

// ---------- QA 23 Dec 2026: the queue follows every way a role can start, stop or move ----------
{
  const failed = [];
  const qa = async (name, test) => { try { await test(); } catch (error) { failed.push(name + ': ' + (error.message || error).split('\n').slice(0, 6).join(' ')); } };
  const matchRow = (id) => sql.prepare('SELECT * FROM matches WHERE id = ?').get(id);
  const taskRow = (id) => sql.prepare('SELECT status, done_at FROM staff_tasks WHERE id = ?').get(id);
  const running = (id, on = 1) => sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES (?, ?, 12, ?, 1, 'x', ?)").run(id, on, at, at);
  const addByHand = (candidateId, company, url, { headers = admin, status = 201, role: title = 'Analyst' } = {}) => call('/api/staff/matches', { method: 'POST', headers,
    data: { candidateId, company, role: title, location: 'Dublin', url, notes: '' } }, status);
  const PDF = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n';
  const uploadCv = async (matchId, label = '') => {
    const response = await worker.fetch(new Request(origin + '/api/staff/matches/' + matchId + '/cv', { method: 'POST', body: PDF.replace('/Size 2', '/Size 2 /Label (' + label + ')'),
      headers: { origin, ...admin, 'content-type': 'application/pdf', 'x-filename': 'new.pdf', 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1) } }), env);
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    return body.cv.id;
  };
  const patchApp = (id, status, headers = admin, extra = {}, expect = 200) => call('/api/staff/applications/' + id, { method: 'PATCH', headers,
    data: { status, previousUpdatedAt: sql.prepare('SELECT updated_at AS u FROM applications WHERE id = ?').get(id).u, ...extra } }, expect);
  // Database calls of one request: a batch counts as one, as on D1.
  const countCalls = async (work) => {
    const real = { first: Statement.prototype.first, all: Statement.prototype.all, run: Statement.prototype.run, batch: DB.batch };
    let calls = 0; let inside = false;
    const count = (fn) => function counted(...args) { if (inside) return fn.apply(this, args); calls += 1; inside = true; try { return fn.apply(this, args); } finally { inside = false; } };
    for (const name of ['first', 'all', 'run']) Statement.prototype[name] = count(real[name]);
    DB.batch = count(real.batch);
    try { await work(); } finally { for (const name of ['first', 'all', 'run']) Statement.prototype[name] = real[name]; DB.batch = real.batch; }
    return calls;
  };

  // A2, B2: a role a team member adds by hand is in the queue at once, whether or not ApplyJet runs, so it can be decided and recorded.
  await qa('A2 a hand-added role can be decided', async () => {
    customer('c-hand');
    customer('c-handrun'); running('c-handrun');
    for (const id of ['c-hand', 'c-handrun']) {
      const added = await addByHand(id, 'Handco', 'https://jobs.handco.example/' + id);
      assert.deepEqual(added.queue, { state: 'ready-to-decide', note: null }, id + ' answer says where the role went');
      const matchId = added.match.id;
      assert.equal(queueRow(matchId)?.state, 'ready-to-decide', id + ' is in the queue');
      assert.ok((await call(QUEUE + '?state=ready-to-decide', { headers: admin })).items.some((item) => item.matchId === matchId));
      const cvId = await uploadCv(matchId);
      await decide(matchId, 'approve');
      assert.equal(queueRow(matchId).state, 'ready-to-apply');
      await call('/api/staff/applications', { method: 'POST', headers: admin, data: { matchId, cvVersionId: cvId } }, 201);
      assert.equal(queueRow(matchId).state, 'applied');
    }
  });
  await qa('A2 the same advert twice, a bookings person, and a paused customer', async () => {
    assert.equal((await addByHand('c-hand', 'Handco', 'https://jobs.handco.example/c-hand', { status: 409 })).queue, undefined);
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_queue WHERE candidate_id = 'c-hand'").get().n, 1);
    await addByHand('c-hand', 'Otherco', 'https://jobs.otherco.example/1', { headers: bookings, status: 403 });
    customer('c-handpause'); running('c-handpause', 0);
    const id = (await addByHand('c-handpause', 'Pauseco', 'https://jobs.pauseco.example/1')).match.id;
    const item = (await call(QUEUE + '/' + id, { headers: admin })).item;
    assert.equal(item?.blocked, REASON.paused, 'in the queue, and it says why it cannot be decided yet');
  });
  // Second round: a person chose this role, so the rule never closes it. It waits for the decision and the note says what it looks like.
  await qa('A2 the 90-day duplicate rule on a role added by hand', async () => {
    const again = await addByHand('c-hand', 'Handco Ltd', 'https://jobs.handco.example/second');
    const id = again.match.id;
    assert.match(again.queue.note || '', /^Looks like a duplicate: already applied to Handco on \d{4}-\d{2}-\d{2}\.$/);
    assert.deepEqual([again.queue.state, queueRow(id)?.state, queueRow(id)?.note], ['ready-to-decide', 'ready-to-decide', again.queue.note]);
    assert.equal(auditCount('ApplyJet dropped a role: duplicate', id), 0, 'nothing was dropped');
    assert.equal(sql.prepare("SELECT actor_email AS who FROM staff_activity WHERE action = 'Match added' AND subject_id = ?").get(id).who, 'akshay@example.com');
    const open = await addByHand('c-hand', 'Openco', 'https://jobs.openco.example/1');
    const twin = await addByHand('c-hand', 'Openco Limited', 'https://boards.elsewhere.example/2');
    assert.deepEqual([open.queue, twin.queue], [{ state: 'ready-to-decide', note: null }, { state: 'ready-to-decide', note: 'Looks like a duplicate: the same role at Openco is already in the queue.' }]);
    const item = (await call(QUEUE + '?state=ready-to-decide', { headers: admin })).items.find((entry) => entry.matchId === twin.match.id);
    assert.deepEqual([item?.note, item?.dropped], [twin.queue.note, null], 'the queue shows it with the note, not as dropped');
    await uploadCv(twin.match.id, 'twin');
    assert.equal((await theirRole('c-hand', twin.match.id))?.stage, 'shortlisted', 'the customer sees it like any other role');
    await decide(twin.match.id, 'approve');
    assert.equal(queueRow(twin.match.id).state, 'ready-to-apply', 'and it can be approved');
  });
  await qa('A2 a role added by hand that has no queue row yet keeps its place at Start', async () => {
    const url = customer('c-handold');
    const [first, second] = [await addByHand('c-handold', 'Repeatco', 'https://jobs.repeatco.example/1'), await addByHand('c-handold', 'Repeatco Ltd', 'https://jobs.repeatco.example/2')].map((added) => added.match.id);
    sql.prepare('UPDATE matches SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), first); // on a fast PC both were added in one millisecond
    sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES ('c-handold-found', 'c-handold', 'Repeatco', 'Analyst', 'Dublin', 'https://boards.elsewhere.example/9', '', ?)").run(new Date(Date.now() + 1000).toISOString());
    sql.prepare("DELETE FROM applydesk_queue WHERE candidate_id = 'c-handold'").run(); // roles added before QA 23 Dec 2026 had none
    await put(url, { action: 'start', version: 0 });
    assert.deepEqual([first, second, 'c-handold-found'].map((id) => [queueRow(id)?.state, queueRow(id)?.note]), [['ready-to-decide', null],
      ['ready-to-decide', 'Looks like a duplicate: the same role at Repeatco is already in the queue.'],
      ['closed', 'Dropped: duplicate. The same role at Repeatco is already in the queue.']], 'only a role nobody chose is closed');
    assert.deepEqual([first, second, 'c-handold-found'].map((id) => auditCount('ApplyJet dropped a role: duplicate', id)), [0, 0, 1]);
  });
  await qa('A2 an agent match keeps its reason and route', async () => {
    const agentMatch = async (url, extra) => (await agentCall('/api/agent/sync', { schema: 'gradharbour.applydesk.push.v2', records: [{ key: (++hexSeq).toString(16).padStart(32, '0'), kind: 'match',
      candidateId: 'c-dup', email: 'c-dup@example.com', company: 'Keepco', role: 'Archivist', location: 'Dublin', url, ...extra }] })).results[0];
    const kept = await agentMatch('https://jobs.keepco.example/1', { needsPerson: 'captcha', route: 'https://apply.keepco.example/1' });
    assert.deepEqual([queueRow(kept.id).state, queueRow(kept.id).reason, queueRow(kept.id).route], ['ready-to-decide', 'captcha', 'https://apply.keepco.example/1']);
    customer('c-agoff');
    for (const stage of ['find']) sql.prepare("INSERT OR REPLACE INTO agent_leases (candidate_id, stage, agent, acquired_at, expires_at) VALUES ('c-agoff', ?, 'desk-t18', ?, ?)").run(stage, at, new Date(Date.now() + 3600000).toISOString());
    const off = await agentCall('/api/agent/sync', { schema: 'gradharbour.applydesk.push.v2', records: [{ key: (++hexSeq).toString(16).padStart(32, '0'), kind: 'match',
      candidateId: 'c-agoff', email: 'c-agoff@example.com', company: 'Offco', role: 'Analyst', location: 'Dublin', url: 'https://jobs.offco.example/1' }] });
    assert.equal(off.results[0].state, 'created', JSON.stringify(off));
    assert.equal(queueRow(off.results[0].id), undefined, 'an agent match still waits for Start');
  });

  // B4: Start costs the same however many roles wait, and finds the same duplicates.
  await qa('B4 Start stays under the call limit', async () => {
    const costs = [];
    for (const waiting of [0, 40, 200]) {
      const id = 'c-many-w' + waiting;
      const url = customer(id);
      const add = (key, company, extra = {}) => sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at, decision) VALUES (?, ?, ?, ?, 'Dublin', ?, '', ?, ?)")
        .run(id + key, id, company, extra.role || 'Analyst', 'https://' + (extra.host || 'h' + key + '.example') + '/job/' + key, new Date(Date.now() - 86400000 + Number(key.replace(/\D/g, '') || 0)).toISOString(), extra.decision || 'pending');
      if (waiting) {
        add('-old', 'Seen Before Ltd', { decision: 'approved' });
        sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES (?, ?, 'submitted', '', '', ?, ?)").run('a-' + id, id + '-old', at, at);
        for (let i = 0; i < waiting - 3; i += 1) add('-' + i, 'Firm ' + String.fromCharCode(97 + i % 26) + String.fromCharCode(97 + Math.floor(i / 26)) + 'x');
        add('-9001', 'Seen Before'); // applied before
        add('-9002', 'Twinned Ireland'); add('-9003', 'Twinned Ltd'); // twins inside the same batch
      }
      costs.push(await countCalls(() => put(url, { action: 'start', version: 0 })));
      if (!waiting) continue;
      const states = sql.prepare('SELECT state, COUNT(*) AS n FROM applydesk_queue WHERE candidate_id = ? GROUP BY state').all(id);
      assert.deepEqual(Object.fromEntries(states.map((row) => [row.state, row.n])), { closed: 2, 'ready-to-decide': waiting - 2 }, waiting + ' waiting roles');
      assert.match(queueRow(id + '-9001').note, /^Dropped: duplicate\. Already applied to Seen Before Ltd on /);
      assert.equal(queueRow(id + '-9003').note, 'Dropped: duplicate. The same role at Twinned Ireland is already in the queue.');
      assert.equal(auditCount('ApplyJet dropped a role: duplicate', id + '-9003'), 1);
    }
    assert.ok(costs.every((n) => n <= 30), 'database calls for 0, 40 and 200 waiting roles: ' + costs.join(', '));
  });

  // D1, I1: "Stop this application" closes the queue row at once, and nobody can take a stopped role or open its pack.
  await qa('D1 a stopped application leaves the queue', async () => {
    customer('c-stopapp');
    for (const state of ['ready-to-apply', 'needs-person', 'waiting-customer']) {
      const id = inState(state, { candidateId: 'c-stopapp', reason: state === 'ready-to-apply' ? null : 'captcha' });
      sql.prepare("UPDATE applydesk_queue SET taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(new Date().toISOString(), id);
      await stop(person('c-stopapp'), id);
      const row = queueRow(id);
      assert.deepEqual([row.state, row.taken_by, row.taken_at, row.note], ['closed', null, null, 'The customer stopped this application'], state);
      assert.equal(matchRow(id).decision, 'declined');
      assert.ok(matchRow(id).withdrawn_at);
      assert.equal(matchRow(id).closed_at, null, 'never the employer closed the job');
      assert.equal(auditCount('Customer stopped the application', id), 1);
      assert.equal(auditCount('Match declined', id), 0, 'one line in the activity log, not two');
      await stop(person('c-stopapp'), id);
      assert.equal(auditCount('Customer stopped the application', id), 1, 'again changes nothing');
    }
    const other = inState('ready-to-apply', { candidateId: 'c-stopapp' });
    await stop(person('c-hand'), other, 404);
    assert.equal(queueRow(other).state, 'ready-to-apply', 'another customer cannot stop it');
    const sent = appliedRole('c-stopapp').matchId;
    await stop(person('c-stopapp'), sent, 409);
    assert.equal(queueRow(sent).state, 'applied', 'an application that was sent stays');
  });
  await qa('D1 rows stuck before the fix', async () => {
    const why = 'The customer stopped this application.';
    const id = inState('ready-to-apply', { candidateId: 'c-stopapp' });
    const held = inState('needs-person', { candidateId: 'c-stopapp', reason: 'code' });
    for (const one of [id, held]) sql.prepare("UPDATE matches SET decision = 'declined', decided_at = ?, withdrawn_at = ? WHERE id = ?").run(at, at, one);
    sql.prepare("UPDATE applydesk_queue SET taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(new Date().toISOString(), held);
    assert.equal(msg(await call(QUEUE + '/' + id + '/open', { method: 'POST', headers: admin, data: {} }, 409)), why);
    assert.equal(msg(await take(id, admin, 409)), why);
    assert.equal(msg(await call(QUEUE + '/' + held + '/pack', { headers: admin }, 409)), why);
    const items = (await call(QUEUE, { headers: admin })).items;
    assert.deepEqual([id, held].map((one) => items.find((item) => item.matchId === one).blocked), [why, why], 'the list says so');
    for (const one of [id, held]) {
      const { stage, stoppedByCustomer } = await theirRole('c-stopapp', one);
      assert.deepEqual([stage, stoppedByCustomer], ['declined', true], 'the customer sees it as stopped, with nothing left to stop');
    }
    await move(id, 'closed', {}, owner);
    assert.equal(queueRow(id).state, 'closed', 'an owner can clear it');
    const team = inState('ready-to-apply', { candidateId: 'c-stopapp' });
    sql.prepare("UPDATE matches SET decision = 'declined' WHERE id = ?").run(team);
    assert.equal(msg(await take(team, admin, 409)), 'The team declined this role.');
  });

  // D6, I2: a stop by the customer and a close by the team reach the customer's list and stop any later application.
  await qa('D6 a stop in the Apply queue stops the role itself', async () => {
    customer('c-notme');
    const id = inState('ready-to-apply', { candidateId: 'c-notme' });
    await stop(person('c-notme'), id);
    assert.deepEqual([queueRow(id).state, queueRow(id).note], ['closed', 'The customer stopped this application']);
    assert.equal(matchRow(id).decision, 'declined');
    assert.ok(matchRow(id).withdrawn_at && matchRow(id).decided_at === matchRow(id).withdrawn_at);
    assert.equal(matchRow(id).closed_at, null);
    await call('/api/staff/applications', { method: 'POST', headers: admin, data: { matchId: id, cvVersionId: 'v-' + id } }, 409);
    const pending = inState('needs-person', { candidateId: 'c-notme', reason: 'captcha' });
    sql.prepare("UPDATE matches SET decision = 'pending', decided_at = NULL WHERE id = ?").run(pending);
    await stop(person('c-notme'), pending);
    assert.equal(matchRow(pending).decision, 'declined', 'also a role whose CV was replaced');
    const deciding = inState('ready-to-decide', { candidateId: 'c-notme' });
    await stop(person('c-notme'), deciding);
    assert.deepEqual([queueRow(deciding).state, matchRow(deciding).decision], ['closed', 'declined'], 'also a role the team has not decided on yet');
    assert.ok(matchRow(deciding).withdrawn_at);
  });
  await qa('D6 a close by the team', async () => {
    const id = inState('ready-to-apply', { candidateId: 'c-notme' });
    await move(id, 'closed', {}, owner);
    const row = matchRow(id);
    assert.deepEqual([row.decision, row.withdrawn_at, row.closed_at], ['declined', null, null]);
    assert.equal(row.decided_at, queueRow(id).state_at);
    const seen = (await call('/api/staff/matches?candidateId=c-notme', { headers: admin })).matches.find((item) => item.id === id);
    assert.deepEqual([seen.decision, seen.withdrawnAt, seen.closedAt], ['declined', null, null]);
    assert.equal(await theirRole('c-notme', id), undefined, 'the customer page does not call it stopped by the customer: the role is gone');
    const sent = appliedRole('c-notme').matchId;
    await move(sent, 'closed', {}, owner);
    assert.equal(matchRow(sent).decision, 'approved', 'closing a role that was applied for changes nothing for the customer');
    const gone = inState('ready-to-apply', { candidateId: 'c-notme' });
    sql.prepare('UPDATE matches SET closed_at = ? WHERE id = ?').run(at, gone);
    await move(gone, 'closed', {}, owner);
    assert.equal(matchRow(gone).decision, 'approved', 'a job the employer closed keeps its own reason');
  });

  // D7: the queue follows an application and an outcome saved on the customer record.
  await qa('D7 the queue follows the customer record', async () => {
    customer('c-follow7');
    const id = inState('ready-to-apply', { candidateId: 'c-follow7' });
    const saved = await call('/api/staff/applications', { method: 'POST', headers: admin, data: { matchId: id, cvVersionId: 'v-' + id } }, 201);
    assert.deepEqual([queueRow(id).state, queueRow(id).taken_by], ['applied', null]);
    const appId = saved.application.id;
    await patchApp(appId, 'submitted', admin, { notes: 'x' });
    assert.equal(queueRow(id).state, 'applied', 'a note moves nothing');
    await patchApp(appId, 'interview');
    assert.equal(queueRow(id).state, 'reply');
    // The wrong status put right: the queue goes back with it.
    await patchApp(appId, 'submitted');
    assert.equal(queueRow(id).state, 'applied', 'a corrected status takes the queue back');
    for (const status of ['offer', 'rejected']) {
      const one = appliedRole('c-follow7');
      await patchApp(one.applicationId, status);
      assert.equal(queueRow(one.matchId).state, 'reply', status);
    }
    const quiet = appliedRole('c-follow7');
    await patchApp(quiet.applicationId, 'withdrawn');
    assert.equal(queueRow(quiet.matchId).state, 'applied');
    // An employer's real mail keeps the role in Reply, whatever is corrected later.
    const mailed = appliedRole('c-follow7');
    sql.prepare("UPDATE applydesk_queue SET state = 'reply' WHERE match_id = ?").run(mailed.matchId);
    sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, ?, ?)").run('applydesk-reply:' + mailed.applicationId, at, at);
    await patchApp(mailed.applicationId, 'interview');
    await patchApp(mailed.applicationId, 'submitted');
    assert.equal(queueRow(mailed.matchId).state, 'reply');
    // A stale save changes neither.
    await call('/api/staff/applications/' + quiet.applicationId, { method: 'PATCH', headers: admin, data: { status: 'interview', previousUpdatedAt: '2026-01-01T00:00:00.000Z' } }, 409);
    assert.equal(queueRow(quiet.matchId).state, 'applied');
    // A role closed in the queue stays closed.
    const done = appliedRole('c-follow7');
    sql.prepare("UPDATE applydesk_queue SET state = 'closed' WHERE match_id = ?").run(done.matchId);
    await patchApp(done.applicationId, 'interview');
    assert.equal(queueRow(done.matchId).state, 'closed');
  });
  // B5 (the half in updateApplication): a corrected status takes its first date with it.
  await qa('B5 a corrected status clears its date', async () => {
    const dates = (id) => { const row = sql.prepare('SELECT first_interview_at AS i, first_offer_at AS o FROM applications WHERE id = ?').get(id); return [Boolean(row.i), Boolean(row.o)]; };
    const one = appliedRole('c-follow7').applicationId;
    await patchApp(one, 'offer'); assert.deepEqual(dates(one), [false, true]);
    await patchApp(one, 'submitted'); assert.deepEqual(dates(one), [false, false]);
    await patchApp(one, 'interview'); await patchApp(one, 'offer'); assert.deepEqual(dates(one), [true, true]);
    await patchApp(one, 'rejected'); assert.deepEqual(dates(one), [true, true], 'a no after an offer keeps both');
    await patchApp(one, 'interview'); assert.deepEqual(dates(one), [true, false]);
    await patchApp(one, 'withdrawn'); assert.deepEqual(dates(one), [true, false]);
  });
  await qa('follow-up dates from 2020 to 2100', async () => {
    const one = appliedRole('c-follow7').applicationId;
    for (const followUpOn of ['1900-01-01', '9999-12-31', '2019-12-31', '2101-01-01']) {
      assert.equal(msg(await patchApp(one, 'submitted', admin, { followUpOn }, 422)), 'Choose a follow-up date from 2020 to 2100.', followUpOn);
    }
    assert.equal(msg(await patchApp(one, 'submitted', admin, { followUpOn: '2026-02-31' }, 422)), 'Choose a valid follow-up date.');
    await patchApp(one, 'submitted', admin, { followUpOn: '2027-01-05' });
    await patchApp(one, 'submitted', admin, { followUpOn: '' });
    const id = inState('ready-to-apply', { candidateId: 'c-follow7' });
    await call('/api/staff/applications', { method: 'POST', headers: admin, data: { matchId: id, cvVersionId: 'v-' + id, followUpOn: '1900-01-01' } }, 422);
  });

  // Saved without a follow-up date, an application gets the one of the customer's setting; the reminder task comes on that date (24 Dec 2026).
  await qa('the follow-up date follows the setting of the customer', async () => {
    const set = (value) => sql.prepare("INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('engine', ?1, 'x', ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ customer: { 'gh.follow_days': value } }), at);
    const own = (id, value) => sql.prepare('INSERT INTO engine_settings (candidate_id, settings_json, version, updated_by, updated_at) VALUES (?1, ?2, 1, ?3, ?4) ON CONFLICT(candidate_id) DO UPDATE SET settings_json = excluded.settings_json').run(id, JSON.stringify({ 'gh.follow_days': value }), 'x', at);
    const day = (add) => new Date(Date.parse(dublinToday + 'T12:00:00Z') + add * 86400000).toISOString().slice(0, 10);
    customer('c-days');
    const save = async (more = {}) => {
      const id = inState('ready-to-apply', { candidateId: 'c-days' });
      const { application } = await call('/api/staff/applications', { method: 'POST', headers: admin, data: { matchId: id, cvVersionId: 'v-' + id, ...more } }, 201);
      return application.followUpOn;
    };
    assert.equal(await save(), day(7), 'the standard');
    assert.equal(await save({ followUpOn: '' }), day(7), 'an empty box is no date');
    set(10);
    assert.equal(await save(), day(10), 'for everybody');
    own('c-days', 5);
    assert.equal(await save(), day(5), 'the own value goes first');
    assert.equal(await save({ submittedOn: day(-3) }), day(2), 'counted from the day it was sent');
    assert.equal(await save({ submittedOn: day(-5) }), day(0), 'today is not past');
    assert.equal(await save({ submittedOn: day(-6) }), null, 'a day that has passed is not filled in');
    assert.equal(await save({ followUpOn: day(1) }), day(1), 'a date somebody chose stays');
    own('c-days', 'never');
    assert.equal(await save(), null, 'never');
    assert.equal(await save({ followUpOn: day(1) }), day(1), 'also under never');
    // Through the queue, where most applications are saved.
    own('c-days', 14);
    const moved = inState('ready-to-apply', { candidateId: 'c-days' });
    await call(QUEUE + '/' + moved + '/take', { method: 'POST', headers: admin, data: {} });
    await call(QUEUE + '/' + moved + '/move', { method: 'POST', headers: admin, data: { to: 'applied', confirmation: 'ABC-123' } });
    assert.equal(sql.prepare('SELECT follow_up_on AS day FROM applications WHERE match_id = ?').get(moved)?.day, day(14));

    // The task: the setting's days after the application.
    sql.exec("DELETE FROM staff_tasks WHERE title LIKE 'Follow up: Days%'");
    const followed = () => taskTitles('Follow up: Days%').map((task) => task.title.replace('Follow up: Days ', ''));
    const chase = async () => { sql.exec("DELETE FROM automation_state WHERE key = 'applydesk_mail_at'"); await mailProbe.mailTick(env, later(0)); return followed(); };
    const role = (id, name, ageDays, on = null) => { const made = appliedRole(id, { company: 'Days ' + name, ageHours: ageDays * 24 + 1 }); sql.prepare('UPDATE applications SET follow_up_on = ? WHERE id = ?').run(on, made.applicationId); };
    for (const [id, value] of [['c-days5', 5], ['c-days14', 14], ['c-daysno', 'never'], ['c-days0', null]]) { customer(id); if (value) own(id, value); }
    role('c-days5', 'five', 5); role('c-days5', 'four', 4); role('c-days14', 'thirteen', 13); role('c-daysno', 'never', 30); role('c-days0', 'nine', 9);
    role('c-days5', 'later', 9, day(1)); role('c-daysno', 'chosen', 2, day(0)); role('c-days5', 'old', 91);
    assert.deepEqual(await chase(), ['five'], 'everybody has 10 days here, so nine days are too few; one with a day of its own stands in My work and gets no task (24 Dec 2026)');
    set(7);
    assert.deepEqual(await chase(), ['five', 'nine']);
    assert.match(sql.prepare("SELECT notes FROM staff_tasks WHERE title = 'Follow up: Days nine'").get().notes, / 9 days ago and the employer has not replied/);
    sql.exec("DELETE FROM crm_settings WHERE key = 'engine'");
    sql.exec("DELETE FROM engine_settings WHERE candidate_id LIKE 'c-days%'");
  });

  // D8: the "needs a person" task is done when the role leaves that state, whichever way it leaves.
  await qa('D8 the task closes with the state', async () => {
    customer('c-task8');
    const needing = async (reason = 'sign-in') => {
      const id = inState('ready-to-apply', { candidateId: 'c-task8' });
      await move(id, 'needs-person', { reason }, owner);
      assert.equal(taskRow(queueRow(id).task_id).status, 'todo');
      return { id, task: queueRow(id).task_id };
    };
    const ends = {
      applied: ({ id }) => move(id, 'applied', {}, owner),
      closed: ({ id }) => move(id, 'closed', {}, owner),
      'waiting on the customer': ({ id }) => move(id, 'waiting-customer', {}, owner),
      'stopped by the customer': ({ id }) => stop(person('c-task8'), id),
      'recorded on the customer record': ({ id }) => call('/api/staff/applications', { method: 'POST', headers: admin, data: { matchId: id, cvVersionId: 'v-' + id } }, 201),
      'given a new CV': ({ id }) => uploadCv(id, 'task'),
    };
    for (const [name, end] of Object.entries(ends)) {
      const one = await needing();
      await end(one);
      assert.equal(taskRow(one.task).status, 'done', name);
      assert.ok(taskRow(one.task).done_at, name);
    }
    // A move that is refused leaves the task open; coming back makes a new task with the new reason.
    const still = await needing();
    sql.prepare('UPDATE matches SET review_cv_id = NULL WHERE id = ?').run(still.id);
    await move(still.id, 'applied', {}, owner, 409);
    assert.equal(taskRow(still.task).status, 'todo');
    await move(still.id, 'waiting-customer', {}, owner);
    await move(still.id, 'needs-person', { reason: 'account' }, owner);
    const next = queueRow(still.id).task_id;
    assert.notEqual(next, still.task);
    assert.match(sql.prepare('SELECT title FROM staff_tasks WHERE id = ?').get(next).title, /\(account\)$/);
  });

  // I4: a new CV on an approved role takes it back to Ready to decide.
  await qa('I4 a replaced CV goes back to the decision', async () => {
    customer('c-newcv');
    for (const [state, reason, after] of [['ready-to-apply', null, 'ready-to-apply'], ['needs-person', 'captcha', 'needs-person'], ['waiting-customer', 'sign-in', 'needs-person']]) {
      const id = inState(state, { candidateId: 'c-newcv', reason });
      sql.prepare("UPDATE applydesk_queue SET taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(new Date().toISOString(), id);
      const cvId = await uploadCv(id, state);
      assert.equal(matchRow(id).decision, 'pending');
      assert.deepEqual([queueRow(id).state, queueRow(id).taken_by, queueRow(id).reason], ['ready-to-decide', null, reason], state);
      await decide(id, 'approve');
      assert.deepEqual([queueRow(id).state, matchRow(id).review_cv_id], [after, cvId]);
      // Back in Needs a person: somebody is told again. The first task was finished when the role left that state.
      if (after === 'needs-person') assert.equal(taskRow(queueRow(id).task_id)?.status, 'todo', 'a new task after ' + state);
    }
    // The same through the page's own moves: the old task is done, the new one is open, and there is never more than one open.
    const blocked = inState('ready-to-apply', { candidateId: 'c-newcv' });
    await take(blocked);
    await move(blocked, 'needs-person', { reason: 'captcha' });
    const firstTask = queueRow(blocked).task_id;
    await uploadCv(blocked, 'blocked');
    assert.equal(taskRow(firstTask).status, 'done');
    await decide(blocked, 'approve');
    assert.equal(queueRow(blocked).state, 'needs-person');
    assert.notEqual(queueRow(blocked).task_id, firstTask);
    assert.equal(taskRow(queueRow(blocked).task_id).status, 'todo');
    const first = role('c-newcv', { cv: false });
    await uploadCv(first, 'first');
    assert.equal(queueRow(first).state, 'ready-to-decide');
    const sent = appliedRole('c-newcv').matchId;
    const refused = await worker.fetch(new Request(origin + '/api/staff/matches/' + sent + '/cv', { method: 'POST', body: PDF, headers: { origin, ...admin, 'content-type': 'application/pdf', 'x-filename': 'n.pdf', 'CF-Connecting-IP': '192.0.2.9' } }), env);
    assert.equal(refused.status, 409);
    assert.equal(queueRow(sent).state, 'applied');
  });

  // D4, then Deepak on 23 Dec 2026: no code is asked from the customer, so a role that waits for one never goes to the customer. The
  // person who holds it reads the code from the job mailbox, also while the customer is asked for the details of a new account.
  await qa('D4 a role that needs a code stays with the team', async () => {
    customer('c-code4');
    await connect('c-code4');
    const id = inState('ready-to-apply', { candidateId: 'c-code4' });
    await take(id);
    await move(id, 'needs-person', { reason: 'code' });
    assert.equal(msg(await move(id, 'waiting-customer', { askCustomer: true }, admin, 409)), ASK_NO_CODE);
    mailIn('c-code4', 'd4-code', 'no-reply@greenhouse-mail.io', 'Your verification code', { minutesAgo: 1, snippet: 'Your verification code is 806040.' });
    const usualFetch = globalThis.fetch;
    globalThis.fetch = gmailFetch;
    try {
      assert.equal((await seeCode(id)).code, '806040');
      const account = codeRole('c-code4', { state: 'waiting-customer', reason: 'account', host: 'careers.acme.example' });
      assert.equal((await seeCode(account)).code, '806040');
    } finally { globalThis.fetch = usualFetch; }
  });

  // D5, H3: finished roles never push open ones out of the list, and the newest finished ones are kept.
  await qa('D5 open work is always listed', async () => {
    customer('c-pile');
    const add = sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, 'c-pile', 'Pile', 'Analyst', 'Dublin', ?, '', ?)");
    const queueUp = sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, state_at, updated_at) VALUES (?, 'c-pile', ?, ?, ?)");
    sql.exec('BEGIN');
    for (let i = 0; i < 660; i += 1) {
      const when = new Date(Date.now() - (800 - i) * 86400000).toISOString();
      add.run('pile-' + i, 'https://pile.example/' + i, when);
      queueUp.run('pile-' + i, ['closed', 'applied', 'reply'][i % 3], when, when);
    }
    sql.exec('COMMIT');
    const { items, counts } = await call(QUEUE, { headers: admin });
    // Until part 6 the answer was 500 roles in all; now every state has its own 200, so none of them can take the place of another.
    assert.equal(counts.closed > 200 && items.filter((item) => item.state === 'closed').length, 200);
    for (const state of ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer']) {
      assert.equal(items.filter((item) => item.state === state).length, Math.min(200, counts[state]), state + ': the list holds what the chip counts');
    }
    const finished = items.filter((item) => item.matchId.startsWith('pile-')).map((item) => Number(item.matchId.slice(5)));
    assert.ok(finished.includes(659) && !finished.includes(0), 'the newest finished roles are kept');
    const waits = (states) => items.filter((item) => states.includes(item.state)).map((item) => item.waitedHours);
    for (const state of ['ready-to-decide', 'ready-to-apply', 'waiting-customer']) {
      const open = waits([state]);
      assert.deepEqual(open, [...open].sort((a, b) => b - a), state + ': the longest waiting first');
    }
    // The page shows the first rows of a state and folds the rest, so what was finished last must not be at the end (24 Dec 2026).
    for (const state of ['applied', 'reply', 'closed']) {
      const over = waits([state]);
      assert.deepEqual(over, [...over].sort((a, b) => a - b), state + ': the newest first');
    }
    const closed = await call(QUEUE + '?state=closed', { headers: admin });
    assert.ok(closed.items.every((item) => item.state === 'closed'));
    assert.deepEqual(closed.items.map((item) => item.matchId).filter((id) => id.startsWith('pile-')).slice(0, 2), ['pile-657', 'pile-654'], 'also when one state is read on its own');
    sql.exec("DELETE FROM applydesk_queue WHERE candidate_id = 'c-pile'; DELETE FROM matches WHERE candidate_id = 'c-pile'");
  });

  // D12: the owner of the queue must be able to open it.
  await qa('D12 a bookings-only person cannot own the queue', async () => {
    const before = await call(SETTINGS, { headers: owner });
    assert.ok(!before.team.includes('desk@example.com') && before.team.includes('akshay@example.com') && before.team.includes('owner@example.com'), before.team.join(' '));
    assert.match(msg(await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'desk@example.com', parallel: 4 } }, 422)), /owner or an admin/);
    assert.equal((await call(SETTINGS, { headers: owner })).settings.owner, before.settings.owner);
  });

  // D-extra: no follow-up task for an application that already has its answer.
  await qa('D-extra follow-ups only while nothing is known', async () => {
    sql.exec("DELETE FROM automation_state WHERE key = 'applydesk_mail_at'");
    customer('c-chase');
    const roles = {};
    for (const status of ['submitted', 'rejected', 'offer', 'interview', 'withdrawn']) {
      roles[status] = appliedRole('c-chase', { company: 'Chase ' + status, ageHours: 9 * 24 });
      sql.prepare('UPDATE applications SET status = ? WHERE id = ?').run(status, roles[status].applicationId);
    }
    await mailProbe.mailTick(env, new Date(Date.now() + 86400000).toISOString());
    assert.deepEqual(taskTitles('Follow up: Chase%').map((task) => task.title), ['Follow up: Chase submitted']);
  });

  // I5: the team reads the true reason a customer is blocked.
  await qa('I5 paused, stopped and never turned on are three reasons', async () => {
    const why = async (id, mode) => { customer(id, { mode }); const one = inState('ready-to-apply', { candidateId: id });
      const text = (await call(QUEUE + '/' + one, { headers: admin })).item.blocked;
      assert.equal(msg(await take(one, admin, 409)), text); return text; };
    assert.equal(await why('c-why-paused', 'paused'), 'The customer\'s applications are paused.');
    assert.equal(await why('c-why-withdrawn', 'withdrawn'), 'Application Support is stopped for this customer.');
    assert.equal(await why('c-why-none', null), 'Application Support is not turned on for this customer yet.');
  });

  // An admin can take, move and close a role in Applied or Reply (the posting is long gone, so it is not asked).
  await qa('Applied and Reply can be worked on by an admin', async () => {
    customer('c-after');
    const one = appliedRole('c-after').matchId;
    sql.prepare('DELETE FROM automation_state WHERE key = ?').run('applydesk-open:' + one);
    assert.equal((await take(one)).item.takenBy, 'akshay@example.com');
    await move(one, 'reply');
    await release(one);
    await take(one);
    await move(one, 'closed');
    assert.equal(queueRow(one).state, 'closed');
    const early = inState('ready-to-apply', { candidateId: 'c-after', open: false });
    assert.equal(msg(await take(early, admin, 409)), 'Check the posting is still open first.', 'before applying it is still asked');
  });

  // The job is gone: until now a person who looked and saw that could only say "it is open", or decline the role as if the team had chosen so.
  const jobGone = (id, who = admin, status = 200) => call(QUEUE + '/' + id + '/gone', { method: 'POST', headers: who, data: {} }, status);
  await qa('a job that is gone closes the role as the employer\'s doing', async () => {
    customer('c-nojob');
    for (const state of ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer']) {
      const id = inState(state, { candidateId: 'c-nojob', open: false, reason: state === 'needs-person' ? 'unreadable' : null });
      const decision = matchRow(id).decision;
      const { item } = await jobGone(id);
      assert.deepEqual([item.state, item.note, item.takenBy], ['closed', 'The job was closed: akshay@example.com looked at the posting.', null], state);
      const kept = matchRow(id);
      assert.deepEqual([kept.decision, Boolean(kept.closed_at), kept.withdrawn_at], [decision, true, null], state + ': not declined, not stopped by the customer');
      assert.match(kept.closed_reason, /looked at the posting/);
      assert.equal(msg(await jobGone(id, admin, 409)), 'This role is already Closed.');
    }
    assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE subject_id = 'c-nojob' AND actor_email = 'akshay@example.com' AND action = 'ApplyJet recorded that a job is closed'").get());
    await jobGone('nope', admin, 404);
    // The task of a role that needed a person is done with it.
    const needing = inState('ready-to-apply', { candidateId: 'c-nojob' });
    await take(needing); await move(needing, 'needs-person', { reason: 'unreadable' });
    const task = queueRow(needing).task_id;
    assert.equal(taskRow(task).status, 'todo');
    await jobGone(needing);
    assert.equal(taskRow(task).status, 'done');
    // Not under somebody else's hands, not after it was applied for, not by a bookings-only person.
    const held = inState('ready-to-apply', { candidateId: 'c-nojob' });
    await take(held, ben);
    assert.equal(msg(await jobGone(held, admin, 409)), 'ben@example.com is working on this role.');
    await jobGone(held, ben);
    const sent = appliedRole('c-nojob').matchId;
    assert.equal(msg(await jobGone(sent, admin, 409)), 'This role is already Applied.');
    assert.equal(matchRow(sent).closed_at, null);
    await jobGone(sent, bookings, 403);
    // A customer who cannot be applied for now: like Close, for the person who holds the role and for an owner.
    const paused = inState('ready-to-apply', { candidateId: 'c-nojob' });
    sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'c-nojob'").run();
    assert.match(msg(await jobGone(paused, admin, 409)), /paused/);
    assert.equal(matchRow(paused).closed_at, null);
    await jobGone(paused, owner);
    assert.ok(matchRow(paused).closed_at);
  });

  // Scrape Studio reads the employers' own sites (docs/SCRAPE-STUDIO.md): a role still to do whose advert it saw closed says so.
  await qa('a role whose advert is closed is flagged, until somebody sees it open', async () => {
    customer('c-advert');
    const hour = (n) => new Date(Date.now() - n * 3600000).toISOString();
    const advert = (id, link, status, closedAt) => {
      sql.prepare('UPDATE matches SET url = ? WHERE id = ?').run(link + '?utm_source=feed', id);
      sql.prepare(`INSERT INTO job_finds (link, studio_id, title, company, url, fresh_on, title_words, more_words, status, closed_at, sent_by, received_at, updated_at)
        VALUES (?1, ?1, 'Analyst', 'Acme', ?1, '2026-12-01', ' analyst ', ' acme ', ?2, ?3, 'studio', ?4, ?4)`).run(link, status, closedAt, hour(99));
    };
    const flagged = async (id) => (await call(QUEUE + '/' + id, { headers: admin })).item.advertClosedAt;
    const roles = Object.fromEntries(['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer', 'applied', 'closed'].map((state) => [state, inState(state, { candidateId: 'c-advert', open: false })]));
    for (const [state, id] of Object.entries(roles)) advert(id, 'https://jobs.advert.example/' + state, 'closed', hour(5));
    for (const state of ['ready-to-decide', 'ready-to-apply', 'needs-person', 'waiting-customer']) assert.equal(await flagged(roles[state]), sql.prepare('SELECT closed_at FROM job_finds WHERE link LIKE ?').get('%/' + state).closed_at, state);
    for (const state of ['applied', 'closed']) assert.equal(await flagged(roles[state]), null, state + ': nothing left to do');
    // An advert that is open, or that Scrape Studio only left out of its own list, says nothing about the job.
    for (const status of ['open', 'dropped']) { const id = inState('ready-to-apply', { candidateId: 'c-advert', open: false }); advert(id, 'https://jobs.advert.example/is-' + status, status, status === 'open' ? null : hour(5)); assert.equal(await flagged(id), null, status); }
    // Seen open before the advert closed: still flagged. Seen open after it: the person knows better.
    const id = roles['ready-to-apply'];
    sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES (?, 'check', ?)").run('applydesk-open:' + id, hour(9));
    assert.ok(await flagged(id));
    const { item } = await call(QUEUE + '/' + id + '/open', { method: 'POST', headers: admin, data: {} });
    assert.equal(item.advertClosedAt, null);
    assert.equal(await flagged(id), null);
    // The list has the link to the posting for a role still to do, so that the person can look at it.
    const listed = (await call(QUEUE, { headers: admin })).items;
    assert.equal(listed.find((one) => one.matchId === id).jobUrl, 'https://jobs.advert.example/ready-to-apply?utm_source=feed');
    assert.ok(!('jobUrl' in listed.find((one) => one.matchId === roles.closed)));
    const { item: shut } = await jobGone(roles['needs-person']);
    assert.deepEqual([shut.state, shut.advertClosedAt], ['closed', null]);
    sql.exec("DELETE FROM job_finds");
  });

  // H10: the CVs of a customer (their copy of their data has the list) are found through their own roles, never by reading every application there is.
  await qa('H10 the CV list reads no whole table', async () => {
    const one = appliedRole('c-after').matchId;
    const other = inState('ready-to-apply', { candidateId: 'c-after' });
    const real = DB.prepare; const asked = [];
    DB.prepare = (query) => { if (query.includes('FROM application_cv_versions v JOIN matches m')) asked.push(query); return real(query); };
    let versions;
    try { versions = (await call('/api/application-service/export', { headers: person('c-after') })).cvs; } finally { DB.prepare = real; }
    assert.equal(asked.length, 1);
    const plan = sql.prepare('EXPLAIN QUERY PLAN ' + asked[0].replace(/\?1/g, "'c-after'").replace(/\?/g, "'c-after'")).all().map((step) => step.detail);
    assert.ok(!plan.some((step) => /^SCAN [avm]\b/.test(step)), plan.join(' | '));
    const by = (id) => versions.find((version) => version.id === 'v-' + id);
    assert.deepEqual([by(one).submitted, by(one).status, by(other).submitted, by(other).status], [1, 'submitted', 0, null]);
    assert.equal(versions.length, sql.prepare("SELECT COUNT(*) AS n FROM application_cv_versions WHERE candidate_id = 'c-after'").get().n);
  });

  // The customer's own route: only stopping is possible, and the text says so.
  await qa('I11 the customer route has no approve wording', async () => {
    const id = role('c-hand');
    for (const decision of ['maybe', 'approved', 'declined']) {
      const answer = msg(await call('/api/matches/' + id + '/decision', { method: 'POST', headers: person('c-hand'), data: { decision } }, 409));
      assert.equal(answer, 'Our team decides on roles for you. You can only stop an application.');
    }
    assert.equal(matchRow(id).decision, 'pending');
  });

  // Second round: saying no harms nobody. A role of a customer who cannot be applied for now is declined or closed by the person who
  // holds it or an owner, so it does not stay in Ready to decide for ever. Approve stays refused, and anyone else reads the reason.
  const heldBy = (id, email, hoursAgo = 0) => sql.prepare('UPDATE applydesk_queue SET taken_by = ?, taken_at = ? WHERE match_id = ?').run(email, new Date(Date.now() - hoursAgo * 3600000).toISOString(), id);
  const kept = (id) => [queueRow(id).state, matchRow(id).decision, matchRow(id).withdrawn_at, matchRow(id).closed_at];
  const blocks = { ...blockers, never: (id) => sql.prepare('DELETE FROM application_permissions WHERE candidate_id = ?').run(id),
    'service-paused': (id) => sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = ?").run(id) };
  for (const [name, block] of Object.entries(blocks)) {
    await qa('a blocked customer (' + name + '): no may still be said', async () => {
      const id = 'c-no-' + name;
      customer(id); running(id);
      const [declineHeld, declineOwner, closeHeld, closeOwner, late, free] = Array.from({ length: 6 }, () => inState('ready-to-decide', { candidateId: id }));
      const work = inState('ready-to-apply', { candidateId: id });
      for (const one of [declineHeld, closeHeld, work]) heldBy(one, 'akshay@example.com');
      heldBy(late, 'akshay@example.com', 3);
      block(id);
      const why = (await call(QUEUE + '/' + free, { headers: admin })).item.blocked;
      assert.ok(why && why === (REASON[name] || why), 'the queue says why'); // the words of the other two are checked in I5
      for (const who of [admin, owner]) assert.equal(msg(await decide(declineHeld, 'approve', who, 409)), why, 'approve stays refused');
      assert.equal(msg(await decide(declineHeld, 'decline', ben, 409)), why, 'not by somebody who does not hold it');
      assert.equal(msg(await decide(free, 'decline', admin, 409)), why, 'nor a role nobody holds');
      assert.equal(msg(await move(closeHeld, 'closed', {}, ben, 409)), why);
      assert.equal(msg(await move(late, 'closed', {}, admin, 409)), why, 'a take that ran out counts for nothing');
      assert.equal(msg(await decide(late, 'decline', admin, 409)), why);
      assert.deepEqual([kept(declineHeld), kept(free), kept(late)], Array(3).fill(['ready-to-decide', 'pending', null, null]), 'a refusal changes nothing');
      await decide(declineHeld, 'decline');
      await decide(declineOwner, 'decline', owner);
      await move(closeHeld, 'closed');
      await move(closeOwner, 'closed', {}, owner);
      await move(work, 'closed');
      for (const one of [declineHeld, declineOwner, closeHeld, closeOwner, work]) assert.deepEqual(kept(one), ['closed', 'declined', null, null]);
      assert.deepEqual([matchRow(declineHeld).decline_reason, queueRow(declineHeld).decided_by], ['level', 'akshay@example.com'], 'the reason and the person are kept');
      assert.equal(auditCount('ApplyJet team declined a role', id), 2);
      assert.equal(auditCount('ApplyJet declined a role after the block: ' + why, id), 2, 'the log says it was after the block');
      assert.equal(auditCount('ApplyJet closed a role after the block: ' + why, id), 3);
    });
  }
  await qa('no is refused while the customer is being deleted, and Ready to decide of any other customer is left by a decision', async () => {
    customer('c-no-delete');
    const one = inState('ready-to-decide', { candidateId: 'c-no-delete' });
    heldBy(one, 'akshay@example.com');
    sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-no-delete', ?)").run(at);
    for (const who of [admin, owner]) {
      assert.equal(msg(await decide(one, 'decline', who, 409)), 'This customer asked for their data to be deleted.');
      await move(one, 'closed', {}, who, 404);
    }
    assert.equal(kept(one)[0], 'ready-to-decide');
    sql.prepare("DELETE FROM service_deletion_requests WHERE candidate_id = 'c-no-delete'").run();
    assert.equal(msg(await move(one, 'closed', {}, owner, 409)), 'This role cannot move from Ready to decide to Closed.', 'a reason is still asked for: Decline');
  });

  // A recorded application ends its role, also where the queue row did not follow: ten rows of 17 Dec 2026 stood under Ready to apply for a
  // week, and the team was reminded about each of them (24 Dec 2026).
  // The team's reminder at a time the team works, with email on.
  const atWork = async () => {
    sql.exec("DELETE FROM automation_state WHERE key = 'applydesk-remind-at'"); t19Resend.length = 0;
    env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30);
    try { await internals.reminders(env, work('11:00'), { limit: 200 }); } finally { delete env.GRADHARBOUR_RESEND_KEY; }
  };
  await qa('a role whose application is recorded moves to Applied by itself', async () => {
    customer('c-done');
    const sent = '2026-12-17T13:18:00.000Z';
    const done = (state, status, reason = null) => {
      const id = inState(state, { candidateId: 'c-done', ageHours: 30, reason });
      sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES (?, ?, ?, '', '', ?, ?)").run('app-' + id, id, status, sent, sent);
      return id;
    };
    const [toApply, toDecide, waiting] = [done('ready-to-apply', 'submitted'), done('ready-to-decide', 'submitted'), done('waiting-customer', 'withdrawn', 'sign-in')];
    const advertGone = done('ready-to-apply', 'submitted');
    sql.prepare('UPDATE matches SET closed_at = ? WHERE id = ?').run(at, advertGone);
    // In somebody's hands, with the task that asked for help still open; the employer has answered.
    const answered = done('needs-person', 'interview', 'sign-in');
    sql.prepare("INSERT INTO staff_tasks (id, title, created_by, created_at, updated_at) VALUES ('done-task', 'Needs a person', 'applydesk', ?, ?)").run(at, at);
    sql.prepare("UPDATE applydesk_queue SET task_id = 'done-task', taken_by = 'akshay@example.com', taken_at = ? WHERE match_id = ?").run(new Date().toISOString(), answered);
    const open = inState('ready-to-apply', { candidateId: 'c-done', ageHours: 30 });
    const all = [toApply, toDecide, waiting, advertGone, answered];
    const seen = () => all.map((id) => { const row = queueRow(id); return [row.state, row.state_at, row.taken_by, row.reminded_at]; });
    const logged = () => sql.prepare("SELECT subject_id AS id FROM staff_activity WHERE instr(action, 'the application was already recorded') > 0").all().map((row) => row.id).filter((id) => all.includes(id)).sort();
    live.run('c-done'); nameOf('c-done', 'Dana Done'); waitingSince(open, '2026-01-05T09:00:00.000Z');
    await atWork();
    assert.match(t19Resend[0].text, /\n- Dana Done: 1 to apply for \(/, 'the reminder counts only the role without an application');
    // The rows follow in the hourly part of the check; until 24 Dec 2026 every check read all applications for it.
    const hourly = () => { sql.exec("DELETE FROM automation_state WHERE key = 'applydesk_mail_at'"); return mailProbe.mailTick(env, new Date().toISOString(), { limit: 0 }); };
    await hourly();
    assert.deepEqual(seen(), [...Array(4).fill(['applied', sent, null, null]), ['reply', sent, null, null]], 'under Applied on the day it was sent, and nobody is reminded');
    assert.equal(sql.prepare("SELECT status FROM staff_tasks WHERE id = 'done-task'").get().status, 'done', 'its task is finished with it');
    assert.deepEqual(logged(), [...all].sort(), 'one line in the activity log for each');
    assert.equal(queueRow(open).state, 'ready-to-apply');
    const { counts } = await call('/api/staff/apply-queue', { headers: owner });
    assert.equal(counts['ready-to-apply'], sql.prepare(`SELECT COUNT(*) AS n FROM applydesk_queue q WHERE state = 'ready-to-apply' AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id = q.match_id)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = q.candidate_id)`).get().n, 'the number counts work that is still to do');
    await hourly();
    assert.equal(logged().length, all.length, 'once');
  });

  // Second round: a role that was stopped before its queue row followed is over. No reminder, no task and no move back to the team;
  // whoever still holds it or an owner clears it away.
  await qa('a stopped role still open in the queue is left alone and can be cleared', async () => {
    customer('c-oldstop');
    const since = new Date(Date.now() - 1).toISOString();
    const reasons = { 'needs-person': 'captcha', 'waiting-customer': 'sign-in' };
    const waiting = (state, ageHours) => inState(state, { candidateId: 'c-oldstop', ageHours, reason: reasons[state] ?? null });
    const stopped = (state, ageHours, by = 'customer') => { const id = waiting(state, ageHours);
      sql.prepare("UPDATE matches SET decision = 'declined', decided_at = ?1, withdrawn_at = CASE WHEN ?2 = 'customer' THEN ?1 END WHERE id = ?3").run(at, by, id); return id; };
    const ids = [stopped('ready-to-decide', 30), stopped('ready-to-apply', 30), stopped('needs-person', 30), stopped('waiting-customer', 30), stopped('waiting-customer', 80), stopped('needs-person', 30, 'team')];
    const gone = [waiting('waiting-customer', 80), waiting('ready-to-decide', 30)]; // the employer closed these two jobs
    for (const id of gone) sql.prepare('UPDATE matches SET closed_at = ? WHERE id = ?').run(at, id);
    const alive = [waiting('ready-to-decide', 30), waiting('waiting-customer', 80)];
    nameOf('c-oldstop', 'Olaf Oldstop'); live.run('c-oldstop'); for (const id of [...ids, ...gone, alive[0]]) waitingSince(id, '2026-01-04T09:00:00.000Z');
    waitingSince(alive[1], '2027-01-02T03:00:00.000Z'); // 80 hours before the working day of this check, not before today
    const rows = () => [...ids, ...gone].map((id) => ({ ...queueRow(id) }));
    const before = rows();
    await atWork();
    assert.deepEqual(rows(), before, 'nothing is stamped, moved or given a task');
    for (const id of [...ids, ...gone]) assert.equal(tasksOf(id).length, 0, 'no task');
    assert.match(t19Resend[0].text, /\n- Olaf Oldstop: 1 to decide, 1 needs a person \(/, 'only the roles that are still alive are named');
    assert.equal(queueRow(alive[1]).state, 'needs-person', 'and still comes back to the team');
    // The hourly email about roles that need a person names only the one that is still alive.
    for (const id of ids) sql.prepare("UPDATE matches SET company = 'Stoppedco' WHERE id = ?").run(id);
    sql.prepare("UPDATE matches SET company = 'Liveco' WHERE id = ?").run(alive[1]);
    for (const id of [ids[2], ids[5]]) sql.prepare('UPDATE applydesk_queue SET needs_person_at = ? WHERE match_id = ?').run(new Date().toISOString(), id);
    sql.exec("DELETE FROM automation_state WHERE key LIKE 'applydesk-digest-%'");
    sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES ('applydesk-digest-seen', ?1, ?1)").run(since);
    t19Resend.length = 0;
    env.GRADHARBOUR_RESEND_KEY = 're_' + 'a'.repeat(30);
    try { await t19.digest(env, new Date().toISOString()); } finally { delete env.GRADHARBOUR_RESEND_KEY; }
    assert.deepEqual([t19Resend.length, /Liveco/.test(t19Resend[0]?.text), /Stoppedco/.test(t19Resend[0]?.text)], [1, true, false], 'the hourly email leaves the stopped ones out');
    assert.equal(msg(await move(ids[1], 'closed', {}, admin, 409)), 'Take this role before moving it.', 'not by somebody who does not hold it');
    // No step forward either, from a page that was open before: no task for the team, and no email to a customer about a role they stopped.
    t19Resend.length = 0;
    assert.equal(msg(await move(ids[1], 'needs-person', { reason: 'captcha' }, owner, 409)), 'The customer stopped this application.');
    assert.equal(msg(await move(ids[2], 'waiting-customer', { askCustomer: true }, owner, 409)), 'The customer stopped this application.');
    assert.equal(msg(await move(ids[5], 'waiting-customer', { askCustomer: true }, owner, 409)), 'The team declined this role.');
    assert.equal(msg(await move(gone[0], 'needs-person', { reason: 'sign-in' }, owner, 409)), 'This job was closed.');
    assert.deepEqual([[ids[1], ids[2], ids[5], gone[0]].map((id) => queueRow(id).state), t19Resend.length], [['ready-to-apply', 'needs-person', 'needs-person', 'waiting-customer'], 0]);
    for (const id of [...ids, ...gone]) assert.equal(tasksOf(id).length, 0, 'still no task');
    for (const id of [ids[0], ids[2], ids[3]]) { heldBy(id, 'akshay@example.com'); await move(id, 'closed'); }
    for (const id of [ids[1], ids[4], ids[5], stopped('ready-to-decide', 1)]) await move(id, 'closed', {}, owner);
    for (const id of ids) assert.deepEqual([queueRow(id).state, matchRow(id).decision, matchRow(id).decided_at], ['closed', 'declined', at], 'closed, and the day it was stopped is kept');
    assert.ok(matchRow(ids[0]).withdrawn_at && !matchRow(ids[5]).withdrawn_at, 'who stopped it is kept too');
    // Nobody can approve or decline a role whose job closed, so it is cleared the same way and the list says why.
    const why = (id) => call(QUEUE + '/' + id, { headers: owner }).then(({ item }) => item.blocked);
    for (const id of gone) {
      assert.equal(await why(id), 'This job was closed.');
      const { decision } = matchRow(id);
      await move(id, 'closed', {}, owner);
      assert.deepEqual([queueRow(id).state, matchRow(id).decision, matchRow(id).closed_at], ['closed', decision, at], 'the job stays closed by the employer, not declined by us');
    }
  });
  assert.deepEqual(failed, [], failed.join('\n'));
}

// ---------- The queue for 200 customers (part 6, 25 Dec 2026): a filter, an order, both scores, a few rows at a time, one No for many ----------
{
  const failed = [];
  const qa = async (name, test) => { try { await test(); } catch (error) { failed.push(name + ': ' + String(error.message || error).split('\n').slice(0, 7).join(' ')); } };
  sql.exec("DELETE FROM applydesk_queue");
  const read = async (query = '') => call(QUEUE + (query ? '?' + query : ''), { headers: admin });
  const ids = (answer, state = 'ready-to-decide') => answer.items.filter((item) => item.state === state).map((item) => item.matchId);
  const score = (id, fit, cv, kind = 'ats-hound') => {
    sql.prepare('UPDATE matches SET fit_json = ? WHERE id = ?').run(fit === null ? null : JSON.stringify({ score: fit, verdict: 'Good', flags: [] }), id);
    sql.prepare('UPDATE application_cv_versions SET ats_score = ?, ats_kind = ? WHERE id = ?').run(cv, cv === null ? null : kind, 'v-' + id);
  };
  customer('c-ann'); customer('c-bo');
  sql.prepare("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.name', CASE candidate_id WHEN 'c-ann' THEN 'Órla Ann' ELSE 'Bo Brook' END) WHERE candidate_id IN ('c-ann', 'c-bo')").run();
  const [one, two, three, four] = [[1, 'c-ann'], [9, 'c-bo'], [5, 'c-ann'], [3, 'c-bo']].map(([ageHours, candidateId]) => inState('ready-to-decide', { ageHours, candidateId }));
  score(one, 91, 70); score(two, 40, 88); score(three, null, 99, 'requirements'); score(four, 77, null);
  const held = inState('needs-person', { candidateId: 'c-ann', reason: 'sign-in' });
  const free = inState('ready-to-apply', { candidateId: 'c-bo' });
  await take(held, ben);

  await qa('both scores stand in the row, and a role without one says nothing', async () => {
    const by = new Map((await read()).items.map((item) => [item.matchId, item]));
    assert.deepEqual([by.get(one).fitScore, by.get(one).atsScore, by.get(one).atsKind], [91, 70, 'ats-hound']);
    assert.deepEqual([by.get(three).fitScore, by.get(three).atsScore, by.get(three).atsKind], [null, 99, 'requirements']);
    assert.deepEqual([by.get(four).fitScore, by.get(four).atsScore, by.get(four).atsKind], [77, null, null], 'never a zero');
    sql.prepare("UPDATE matches SET fit_json = 'not json' WHERE id = ?").run(four);
    assert.equal((await read()).items.find((item) => item.matchId === four).fitScore, null, 'a broken answer of a run does not stop the queue');
    score(four, 77, null);
  });
  await qa('longest waiting, fit or CV score', async () => {
    assert.deepEqual(ids(await read()), [two, three, four, one], 'the longest waiting first');
    assert.deepEqual(ids(await read('sort=fit')), [one, four, two, three], 'without a fit: last');
    // The two scorers are never compared with each other: a share of the advert's words is no ATS Hound score.
    assert.deepEqual(ids(await read('sort=cv')), [two, one, three, four]);
    await call(QUEUE + '?sort=luck', { headers: admin }, 422);
  });
  // Akshay, 29 Dec 2026: the page opened with 61 roles of a paused customer that nobody can press anything on, and the 18 to decide lay far below.
  await qa('what can be decided now stands first, and a customer nobody may work for last', async () => {
    sql.prepare('UPDATE matches SET review_cv_id = NULL WHERE id = ?').run(three);
    assert.deepEqual(ids(await read()), [two, four, one, three], 'nothing is approved without its CV');
    assert.deepEqual(ids(await read('sort=fit')), [one, four, two, three], 'somebody who asks for the best fit gets it');
    sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('c-bo', 0, 4, ?, 1, 'x', ?)").run(at, at);
    for (const by of ['the tool is paused', 'the service is paused']) {
      assert.deepEqual(ids(await read()), [one, three, two, four], by);
      assert.deepEqual(ids(await read('sort=fit')), [one, three, four, two], by + ', in every order');
      assert.deepEqual(ids(await read('state=ready-to-decide&limit=2')), [one, three], by + ': the first page');
      assert.deepEqual(ids(await read('state=ready-to-decide&limit=2&from=2')), [two, four], by + ': the next page');
      sql.prepare("DELETE FROM applydesk_autopilot WHERE candidate_id = 'c-bo'").run();
      sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'c-bo'").run();
    }
    sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'c-bo'").run();
    assert.deepEqual(ids(await read()), [two, four, one, three]);
  });
  await qa('a role says when its CV waits for the facts', async () => {
    const waits = async () => (await read()).items.filter((item) => item.factsWait).map((item) => item.matchId);
    assert.deepEqual(await waits(), [], 'no draft of the facts yet');
    sql.prepare("INSERT INTO customer_facts (candidate_id, draft_text, draft_at, updated_at) VALUES ('c-ann', '# Ann', ?, ?)").run(at, at);
    assert.deepEqual(await waits(), [three], 'not the one that has its CV');
    sql.prepare("UPDATE customer_facts SET confirmed_text = draft_text, confirmed_at = draft_at WHERE candidate_id = 'c-ann'").run();
    assert.deepEqual(await waits(), [], 'confirmed once: CVs are written from that');
    sql.prepare("DELETE FROM customer_facts WHERE candidate_id = 'c-ann'").run();
    sql.prepare("UPDATE matches SET review_cv_id = 'v-' || id WHERE id = ?").run(three);
  });
  await qa('a role without a CV says what the last run said about it', async () => {
    const minutes = (n) => new Date(Date.now() + n * 60000).toISOString(), left = async () => (await read()).items.find((item) => item.matchId === three).left;
    const ran = (id, minute, kind, text, state = 'done') => sql.prepare("INSERT INTO engine_runs (id, candidate_id, agent, state, waits_json, started_at, beat_at) VALUES (?, 'c-ann', 'desk-1', ?, ?, ?, ?)")
      .run('left-run-' + id, state, JSON.stringify([{ kind, matchId: three, text }, { kind: 'cv', matchId: one, text: 'It has its CV' }]), minutes(minute), minutes(minute));
    ran(1, -90, 'form', 'unreadable: a program can\'t read it');
    assert.equal(await left(), undefined, 'it has its CV');
    sql.prepare('UPDATE matches SET review_cv_id = NULL WHERE id = ?').run(three);
    assert.deepEqual(await left(), { kind: 'form', text: 'unreadable: a program can\'t read it' });
    ran(2, -60, 'fact', 'The facts are too thin for this advert: it can reach 69 on ATS Hound'); ran(3, -2, 'cv', 'Not said yet', 'working'); ran(4, -60 * 24 * 40, 'login', 'Long ago');
    assert.equal((await left()).kind, 'fact', 'the newest run that is over');
    assert.deepEqual((await read()).items.filter((item) => item.left).map((item) => item.matchId), [three]);
    sql.prepare("INSERT INTO customer_facts (candidate_id, confirmed_text, confirmed_at, updated_at) VALUES ('c-ann', '# Ann', ?, ?)").run(minutes(-30), minutes(-30));
    assert.equal((await left()).kind, 'form', 'other facts since then: what was said about them is over, the page is as unreadable as before');
    sql.prepare("INSERT INTO role_adverts (match_id, body, agent, read_at) VALUES (?, 'You bring Excel', 'ben@example.com', ?)").run(three, minutes(-20));
    assert.equal(await left(), undefined, 'a person pasted the advert');
    sql.prepare("INSERT INTO engine_orders (candidate_id, kind, match_id, asked_by, asked_at, expires_at) VALUES ('c-ann', 'cv', ?, 'ben@example.com', ?, ?)").run(three, minutes(-1), minutes(60));
    assert.deepEqual(await left(), { kind: 'asked', text: '' });
    sql.exec("DELETE FROM engine_orders; DELETE FROM role_adverts; DELETE FROM engine_runs WHERE id LIKE 'left-run-%'; DELETE FROM customer_facts WHERE candidate_id = 'c-ann'");
    sql.prepare("UPDATE matches SET review_cv_id = 'v-' || id WHERE id = ?").run(three);
  });
  await qa('one customer: their roles, and the numbers of them', async () => {
    const all = await read();
    assert.deepEqual(all.customers.map(({ id, name, open }) => [id, name, open]), [['c-bo', 'Bo Brook', 3], ['c-ann', 'Órla Ann', 3]]);
    const mine = await read('customer=c-ann');
    assert.deepEqual([ids(mine), mine.counts['ready-to-decide'], mine.counts['needs-person'], mine.counts['ready-to-apply']], [[three, one], 2, 1, 0]);
    assert.equal(mine.hands, 5, 'the number in the menu is of all customers');
    assert.deepEqual((await read('customer=nobody')).items, []);
  });
  await qa('the search is done by the server, with or without the marks on the letters', async () => {
    for (const typed of ['orla', 'Órla', 'ORLA ANN']) assert.deepEqual(ids(await read('search=' + encodeURIComponent(typed))), [three, one], typed);
    sql.prepare("UPDATE matches SET company = 'Zebra Shipping' WHERE id = ?").run(two);
    const found = await read('search=zebra');
    assert.deepEqual([found.items.map((item) => item.matchId), found.counts['ready-to-decide'], found.counts['needs-person']], [[two], 1, 0]);
    assert.deepEqual((await read('search=ben%40example')).items.map((item) => item.matchId), [held], 'the person who holds it');
    assert.deepEqual((await read('search=zebra&customer=c-ann')).items, []);
    assert.deepEqual((await read('search=nothing-like-this')).counts['ready-to-decide'], 0);
  });
  await qa('a few rows of every state, and then the next ones', async () => {
    const start = await read('limit=2');
    assert.deepEqual([ids(start), ids(start, 'needs-person'), start.counts['ready-to-decide']], [[two, three], [held], 4]);
    const next = await read('state=ready-to-decide&limit=2&from=2');
    assert.deepEqual([ids(next), next.customers], [[four, one], undefined], 'the list of customers comes with the first rows alone');
    for (const wrong of ['limit=0', 'limit=201', 'limit=x', 'from=-1']) await call(QUEUE + '?' + wrong, { headers: admin }, 422);
  });
  await qa('the number in the menu is counted: work that nobody holds and nothing stops', async () => {
    const hands = async () => (await call(QUEUE + '/count', { headers: admin })).hands;
    assert.equal(await hands(), 5);
    assert.equal((await read()).hands, 5);
    await take(free);
    assert.equal(await hands(), 4, 'a held role waits for nobody');
    sql.prepare("UPDATE matches SET closed_at = ? WHERE id = ?").run(at, one);
    assert.equal(await hands(), 3, 'nor does one whose job closed');
    sql.prepare("UPDATE matches SET closed_at = NULL WHERE id = ?").run(one);
    sql.prepare("UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'c-bo'").run();
    assert.equal(await hands(), 2, 'nor those of a customer who is paused');
    sql.prepare("UPDATE application_permissions SET mode = 'active' WHERE candidate_id = 'c-bo'").run();
    await release(free);
    await call(QUEUE + '/count', { headers: bookings }, 403);
  });
  await qa('one role by its id, as the list shows it', async () => {
    const { item } = await call(QUEUE + '/' + held, { headers: admin });
    assert.deepEqual(item, (await read()).items.find((entry) => entry.matchId === held));
    await call(QUEUE + '/nobody', { headers: admin }, 404);
    await call(QUEUE + '/' + held, { headers: bookings }, 403);
  });

  // ---------- One No for many ----------
  const declineMany = (roles, reason = 'level', headers = admin, status = 200) => call(QUEUE + '/decline', { method: 'POST', headers, data: { roles, reason } }, status);
  const decisionOf = (id) => sql.prepare('SELECT m.decision, m.decline_reason AS reason, m.decided_at IS NOT NULL AS decided, q.state, q.decided_by AS by FROM matches m JOIN applydesk_queue q ON q.match_id = m.id WHERE m.id = ?').get(id);
  await qa('many roles are declined at once with one reason, each with its own line in the log', async () => {
    const roles = [inState('ready-to-decide', { candidateId: 'c-ann' }), inState('ready-to-decide', { candidateId: 'c-bo', cv: false })];
    assert.deepEqual(await declineMany(roles, 'location'), { declined: roles, refused: [] });
    for (const id of roles) assert.deepEqual({ ...decisionOf(id) }, { decision: 'declined', reason: 'location', decided: 1, state: 'closed', by: 'akshay@example.com' });
    const lines = sql.prepare("SELECT subject_id AS id, candidate_id AS who, actor_email AS actor, tracking_id AS track FROM staff_activity WHERE action = 'ApplyJet team declined a role' AND subject_id IN (?, ?) ORDER BY candidate_id").all(...roles);
    assert.deepEqual(lines.map((line) => [line.id, line.who, line.actor]), [[roles[0], 'c-ann', 'akshay@example.com'], [roles[1], 'c-bo', 'akshay@example.com']]);
    assert.equal(new Set(lines.map((line) => line.track)).size, 2);
  });
  await qa('what cannot be declined stays, and says why', async () => {
    const good = inState('ready-to-decide', { candidateId: 'c-ann' });
    const mates = inState('ready-to-decide', { candidateId: 'c-ann' }); await take(mates, ben);
    const own = inState('ready-to-decide', { candidateId: 'c-ann' }); await take(own);
    const gone = inState('ready-to-decide', { candidateId: 'c-ann' }); sql.prepare('UPDATE matches SET closed_at = ? WHERE id = ?').run(at, gone);
    const answer = await declineMany([good, mates, own, held, gone, 'nobody', good]);
    assert.deepEqual(answer.declined, [good, own]);
    assert.deepEqual(answer.refused.map(({ matchId, why }) => [matchId, why]), [[mates, 'ben@example.com is working on this role.'], [held, 'This role is already Needs a person.'],
      [gone, 'This job was closed.'], ['nobody', 'This role is not in the Apply queue.']]);
    assert.equal(decisionOf(mates).decision, 'pending');
    assert.equal(decisionOf(held).decision, 'approved');
  });
  await qa('what somebody else did to a role between the read and the write stays, and the answer says what it was', async () => {
    const meantime = async (change) => {
      const id = inState('ready-to-decide', { candidateId: 'c-ann' }), usual = DB.batch;
      DB.batch = (queries) => { DB.batch = usual; sql.prepare(change).run(id); return usual(queries); };
      const answer = await declineMany([id]);
      DB.batch = usual;
      return [answer.declined, answer.refused[0]?.why, decisionOf(id).decision, decisionOf(id).state];
    };
    assert.deepEqual(await meantime(`UPDATE applydesk_queue SET taken_by = 'ben@example.com', taken_at = '${new Date().toISOString()}' WHERE match_id = ?`), [[], 'ben@example.com is working on this role.', 'pending', 'ready-to-decide']);
    assert.deepEqual(await meantime("UPDATE applydesk_queue SET state = 'needs-person' WHERE match_id = ?"), [[], 'This role is already Needs a person.', 'pending', 'needs-person']);
    assert.deepEqual(await meantime(`UPDATE matches SET closed_at = '${at}' WHERE id = ?`), [[], 'This job was closed.', 'pending', 'ready-to-decide']);
    assert.deepEqual(await meantime(`UPDATE matches SET decision = 'declined', decided_at = '${at}' WHERE id = ?`), [[], 'The team declined this role.', 'declined', 'ready-to-decide']);
  });
  await qa('nobody declines for a customer who is paused, stopped, over or being deleted', async () => {
    const why = { paused: 'The customer\'s applications are paused.', stopped: 'Application Support is stopped for this customer.', over: 'This customer\'s service has ended.',
      desk: 'ApplyJet is paused for this customer.', deleting: 'This role is not in the Apply queue.' };
    const roles = Object.fromEntries(Object.keys(why).map((name) => { customer('c-off-' + name); return [name, inState('ready-to-decide', { candidateId: 'c-off-' + name })]; }));
    sql.exec(`UPDATE application_permissions SET mode = 'paused' WHERE candidate_id = 'c-off-paused'; UPDATE application_permissions SET mode = 'withdrawn' WHERE candidate_id = 'c-off-stopped';
      UPDATE customer_services SET expires_on = '${day(-1)}' WHERE candidate_id = 'c-off-over'; INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-off-deleting', '${at}');
      INSERT INTO applydesk_autopilot (candidate_id, running, daily_cap, started_at, version, updated_by, updated_at) VALUES ('c-off-desk', 0, 8, '${at}', 1, 'owner@example.com', '${at}')`);
    const names = Object.keys(why);
    const { declined, refused } = await declineMany(names.map((name) => roles[name]));
    assert.deepEqual(declined, []);
    assert.deepEqual(refused.map((one) => one.why), names.map((name) => why[name]));
    // The same words for the one role that is approved and taken.
    for (const name of names) await call(QUEUE + '/' + roles[name] + '/decide', { method: 'POST', headers: admin, data: { decision: 'approve', take: true } }, 409);
    for (const name of names) assert.equal(decisionOf(roles[name]).decision, 'pending', name);
    // An owner may still clear them away, as with one role (mayClearBlocked), but nobody touches a customer who is being deleted.
    const cleared = await declineMany(names.map((name) => roles[name]), 'other', owner);
    assert.deepEqual([cleared.declined, cleared.refused.map((one) => one.why)], [names.slice(0, 4).map((name) => roles[name]), [why.deleting]]);
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE subject_id = ? AND action = 'ApplyJet declined a role after the block: ' || ?").get(roles.paused, why.paused).n, 1);
  });
  await qa('a list that is no list, and too many, are refused', async () => {
    const id = inState('ready-to-decide', { candidateId: 'c-ann' });
    for (const roles of [undefined, [], 'all', [5], Array.from({ length: 101 }, (_, i) => 'r' + i)]) await declineMany(roles, 'level', admin, 422);
    await declineMany([id], 'because', admin, 422);
    await declineMany([id], 'level', bookings, 403);
    await call(QUEUE + '/decline', { headers: admin }, 405);
    assert.equal(decisionOf(id).decision, 'pending');
  });

  // ---------- Approve and take ----------
  const approveTake = (id, headers = admin, status = 200) => call(QUEUE + '/' + id + '/decide', { method: 'POST', headers, data: { decision: 'approve', take: true } }, status);
  await qa('approve and take: one step, when the advert was seen open in the last 24 hours', async () => {
    const id = inState('ready-to-decide', { candidateId: 'c-ann' });
    const { item, match } = await approveTake(id);
    assert.deepEqual([match.decision, item.state, item.takenBy], ['approved', 'ready-to-apply', 'akshay@example.com']);
    assert.deepEqual(sql.prepare("SELECT action FROM staff_activity WHERE candidate_id = 'c-ann' ORDER BY rowid DESC LIMIT 2").all().map((line) => line.action).reverse(), ['ApplyJet team approved a role', 'ApplyJet took a role']);
    const old = inState('ready-to-decide', { candidateId: 'c-ann', open: false });
    assert.equal(msg(await approveTake(old, admin, 409)), 'Check the posting is still open first.');
    assert.equal(decisionOf(old).decision, 'pending', 'and nothing was approved');
    const mates = inState('ready-to-decide', { candidateId: 'c-ann' }); await take(mates, ben);
    assert.equal(msg(await approveTake(mates, admin, 409)), 'ben@example.com is working on this role.');
    assert.equal(decisionOf(mates).decision, 'pending');
    const bare = inState('ready-to-decide', { candidateId: 'c-ann', cv: false });
    assert.equal(msg(await approveTake(bare, admin, 409)), 'This role has no tailored CV to review yet.');
    // A role that is applied for already is not worked on again: the same answer as Take gives.
    const sent = inState('ready-to-decide', { candidateId: 'c-ann' });
    sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('sent-before', ?, 'submitted', '', '', ?, ?)").run(sent, at, at);
    assert.equal(msg(await approveTake(sent, admin, 409)), 'This role already has an application recorded.');
    assert.equal(decisionOf(sent).decision, 'pending');
  });
  await qa('every decision answers with the row as it is now', async () => {
    const [yes, no] = [inState('ready-to-decide', { candidateId: 'c-ann' }), inState('ready-to-decide', { candidateId: 'c-ann' })];
    const said = await decide(yes, 'approve');
    assert.deepEqual([said.item.state, said.item.takenBy], ['ready-to-apply', null]);
    assert.equal((await decide(no, 'decline')).item.state, 'closed');
    const again = await decide(yes, 'approve', ben);
    assert.deepEqual([again.already, again.item.state], [true, 'ready-to-apply']);
    // The second person to approve does not take the role away from the first.
    assert.equal((await approveTake(yes, ben)).item.takenBy, null);
  });
  assert.deepEqual(failed, [], failed.join('\n'));
}

console.log('ApplyJet autopilot checks passed.');
