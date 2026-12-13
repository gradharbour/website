import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Apply Desk autopilot switch (spec 2026-12-13): per customer Start / Pause, a daily cap, and a plain state that says why
// it cannot start. Operations only (permission 'ops'). Synthetic people only.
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
const env = { DB, BUCKET: { put() {}, get() { return null; }, delete() {} }, MAIL: { async send() { return { messageId: 'm' }; } },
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
const profile = JSON.stringify({ name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin' });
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
assert.deepEqual([view.autopilot.state, view.autopilot.missing, view.autopilot.dailyCap, view.autopilot.version, view.autopilot.teamDecides, view.autopilot.mailbox],
  ['ready', [], 8, 0, false, false]);
await call('/api/staff/candidates/nobody/autopilot', { headers: admin }, 404);

// Start refused without a CV (409, message names the CV), nothing written.
const noCv = customer('c-nocv', { cv: false });
const refused = await put(noCv, { action: 'start', version: 0 }, admin, 409);
assert.match(refused.error ?? refused.message ?? JSON.stringify(refused), /CV/);
assert.equal((await call(noCv, { headers: admin })).autopilot.state, 'missing-cv');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_autopilot WHERE candidate_id = ?').get('c-nocv').n, 0);
assert.equal((await call(customer('c-consent', { mode: null }), { headers: admin })).autopilot.state, 'needs-consent');
assert.equal((await call(customer('c-facts', { facts: false }), { headers: admin })).autopilot.state, 'no-facts');

// Start refused without a live paid service.
const noService = customer('c-nosvc', { service: false });
await put(noService, { action: 'start', version: 0 }, admin, 409);
assert.equal((await call(noService, { headers: admin })).autopilot.state, 'service-ended');
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-nosvc', ?)").run(at);

// Start works when ready: running, version 1, one audit row.
const started = await put(ready, { action: 'start', version: 0 });
assert.deepEqual([started.autopilot.state, started.autopilot.version], ['running', 1]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Apply Desk started' AND subject_id = 'c-ready' AND actor_email = 'akshay@example.com'").get().n, 1);

// A stale version is refused with the exact message and changes nothing.
const stale = await put(ready, { action: 'pause', version: 0 }, admin, 409);
assert.equal(stale.error ?? stale.message, 'Someone else changed Apply Desk for this customer. Reload to see it.');
assert.equal((await call(ready, { headers: admin })).autopilot.state, 'running');

// Pause works.
const paused = await put(ready, { action: 'pause', version: 1 });
assert.deepEqual([paused.autopilot.state, paused.autopilot.version], ['paused', 2]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'Apply Desk paused' AND subject_id = 'c-ready'").get().n, 1);

// Cap must be 1 to 20.
for (const bad of [0, 21, 2.5, '8', null]) await put(ready, { action: 'cap', version: 2, dailyCap: bad }, admin, 422);
const capped = await put(ready, { action: 'cap', version: 2, dailyCap: 12 });
assert.deepEqual([capped.autopilot.dailyCap, capped.autopilot.version], [12, 3]);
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

// ---------- Task 3: settings, standing OK (team decides) and team approval ----------
const SETTINGS = '/api/staff/applydesk/settings';
await call(SETTINGS, { headers: bookings }, 403);
await call(SETTINGS, { headers: person('stranger') }, 403);
let settings = await call(SETTINGS, { headers: admin });
assert.deepEqual([settings.settings.owner, settings.settings.teamDecidesLive, settings.settings.parallel], [null, false, 4]);
await call(SETTINGS, { method: 'PUT', headers: admin, data: { owner: null, teamDecidesLive: false, parallel: 4 } }, 403);
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'nobody@example.com', teamDecidesLive: false, parallel: 4 } }, 422);
for (const bad of [0, 9, 2.5, '4']) await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: false, parallel: bad } }, 422);
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: 'yes', parallel: 4 } }, 422);

// team-on refused while the new wording is not live.
const tm = customer('c-team');
const notLive = await put(tm, { action: 'team-on', version: 0, channel: 'call', note: 'Agreed on the phone' }, admin, 409);
assert.equal(notLive.error ?? notLive.message, 'The new public wording is not live yet.');
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM applydesk_autopilot WHERE candidate_id = ?').get('c-team').n, 0);

// Owner sets the settings; the owner must be on the team. Admins get 403 above.
settings = await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'akshay@example.com', teamDecidesLive: true, parallel: 6 } });
assert.deepEqual([settings.settings.owner, settings.settings.teamDecidesLive, settings.settings.parallel], ['akshay@example.com', true, 6]);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Changed Apply Desk settings%'").get().n, 1);
const view1 = await call(SETTINGS, { headers: admin });
const stale1 = await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: true, parallel: 6, version: 'old' } }, 409);
assert.match(stale1.error ?? stale1.message, /Reload/);
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: 'akshay@example.com', teamDecidesLive: true, parallel: 6, version: view1.version } });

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
const decide = (matchId, decision, headers = admin, status = 200) => call('/api/staff/apply-queue/' + matchId + '/decide', { method: 'POST', headers, data: { decision } }, status);
const events = (matchId) => sql.prepare('SELECT COUNT(*) AS n FROM match_decision_events WHERE match_id = ?').get(matchId).n;
const queueRow = (matchId) => sql.prepare('SELECT * FROM applydesk_queue WHERE match_id = ?').get(matchId);

// Without the standing OK the team cannot decide.
const noOk = role('c-team');
const noConsent = await decide(noOk, 'approve', admin, 409);
assert.match(noConsent.error ?? noConsent.message, /agreed/);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(noOk).decision, 'pending');
await decide(noOk, 'approve', bookings, 403);

// team-on needs a channel and a note, and the right version.
for (const bad of [{ channel: 'sms', note: 'x' }, { channel: 'call', note: '' }, { channel: 'call', note: '   ' }, { channel: 'call', note: 'x'.repeat(501) }, { channel: 'call' }, { note: 'x' }]) {
  await put(tm, { action: 'team-on', version: 0, ...bad }, admin, 422);
}
await put(tm, { action: 'team-on', version: 5, channel: 'call', note: 'Agreed on the phone' }, admin, 409);
const on = await put(tm, { action: 'team-on', version: 0, channel: 'call', note: 'Agreed on the phone' });
assert.equal(on.autopilot.teamDecides, true);
const stored = sql.prepare('SELECT team_decides, team_consent_at, team_consent_by, team_consent_channel, team_consent_note, running FROM applydesk_autopilot WHERE candidate_id = ?').get('c-team');
assert.deepEqual([stored.team_decides, stored.team_consent_by, stored.team_consent_channel, stored.team_consent_note, stored.running], [1, 'akshay@example.com', 'call', 'Agreed on the phone', 0]);
assert.ok(stored.team_consent_at);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE '%gradharbour-team-decides-v1%' AND subject_id = 'c-team'").get().n, 1);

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

// One decider: with the standing OK the customer's own dashboard hides Approve and the server refuses their decision.
const own = role('c-team');
const mine = await call('/api/matches', { headers: person('c-team') });
assert.equal(mine.teamDecides, true);
const refusedOwn = await call('/api/matches/' + own + '/decision', { method: 'POST', headers: person('c-team'), data: { decision: 'approved', cvVersionId: 'v-' + own } }, 409);
assert.equal(refusedOwn.error ?? refusedOwn.message, 'Our team is deciding on roles for you.');
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(own).decision, 'pending');

// A customer without the standing OK still decides for themselves.
const solo = customer('c-solo');
const soloRole = role('c-solo');
assert.equal((await call('/api/matches', { headers: person('c-solo') })).teamDecides, false);
await call('/api/matches/' + soloRole + '/decision', { method: 'POST', headers: person('c-solo'), data: { decision: 'approved', cvVersionId: 'v-' + soloRole } });
assert.equal(events(soloRole), 1);
// Team approval of the same role later: 409 without the standing OK.
await decide(soloRole, 'approve', admin, 409);

// Race: the customer decided first, then the OK was given; the team's approve is a quiet no-op, one event, no 500.
const raceRole = role('c-solo');
await call('/api/matches/' + raceRole + '/decision', { method: 'POST', headers: person('c-solo'), data: { decision: 'approved', cvVersionId: 'v-' + raceRole } });
await put(solo, { action: 'team-on', version: 0, channel: 'email', note: 'Replied yes by email' });
const lost = await decide(raceRole, 'approve');
assert.equal(lost.already, true);
assert.equal(events(raceRole), 1);
assert.equal(queueRow(raceRole).decided_by, 'customer');
// Both at once: exactly one decision event, no 500 for either.
const both = role('c-solo');
const [teamTry, customerTry] = await Promise.all([
  worker.fetch(new Request(origin + '/api/staff/apply-queue/' + both + '/decide', { method: 'POST', headers: { origin, ...admin, 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.200' }, body: JSON.stringify({ decision: 'approve' }) }), env),
  worker.fetch(new Request(origin + '/api/matches/' + both + '/decision', { method: 'POST', headers: { origin, ...person('c-solo'), 'content-type': 'application/json', 'CF-Connecting-IP': '192.0.2.201' }, body: JSON.stringify({ decision: 'approved', cvVersionId: 'v-' + both }) }), env),
]);
assert.ok(teamTry.status < 500 && customerTry.status < 500, 'no 500: ' + teamTry.status + ' ' + customerTry.status);
assert.equal(events(both), 1);

// team-off then team approve: refused; the customer decides again.
const offRole = role('c-team');
const off = await put(tm, { action: 'team-off', version: 1 });
assert.equal(off.autopilot.teamDecides, false);
await put(tm, { action: 'team-off', version: 1 }, admin, 409);
await decide(offRole, 'approve', admin, 409);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id = ?').get(offRole).decision, 'pending');
assert.equal(sql.prepare('SELECT team_consent_channel FROM applydesk_autopilot WHERE candidate_id = ?').get('c-team').team_consent_channel, 'call');
await call('/api/matches/' + offRole + '/decision', { method: 'POST', headers: person('c-team'), data: { decision: 'declined', cvVersionId: '' } });

// The wording going off again stops new team-on, not an existing OK.
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: false, parallel: 4 } });
await put(customer('c-late'), { action: 'team-on', version: 0, channel: 'form', note: 'Ticked on the form' }, admin, 409);

// Fix round 1: one batch (decision + audit + queue), consent required, queue state guard, customer decisions move the queue.
const audits = (subject, like) => sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE subject_id = ? AND action LIKE ?").get(subject, like).n;
const fx = customer('c-fix');
const fxApprove = role('c-fix', { reason: 'captcha' });
await call('/api/matches/' + fxApprove + '/decision', { method: 'POST', headers: person('c-fix'), data: { decision: 'approved', cvVersionId: 'v-' + fxApprove } });
assert.deepEqual([queueRow(fxApprove).state, queueRow(fxApprove).decided_by], ['needs-person', 'customer']);
const fxPlain = role('c-fix');
await call('/api/matches/' + fxPlain + '/decision', { method: 'POST', headers: person('c-fix'), data: { decision: 'approved', cvVersionId: 'v-' + fxPlain } });
assert.deepEqual([queueRow(fxPlain).state, queueRow(fxPlain).decided_by], ['ready-to-apply', 'customer']);
const fxDecline = role('c-fix');
await call('/api/matches/' + fxDecline + '/decision', { method: 'POST', headers: person('c-fix'), data: { decision: 'declined', cvVersionId: '' } });
assert.deepEqual([queueRow(fxDecline).state, queueRow(fxDecline).decided_by], ['closed', 'customer']);
// A team_decides row without consent neither lets the team decide nor locks the customer out.
sql.prepare('UPDATE applydesk_autopilot SET team_decides = 1 WHERE candidate_id = ?').run('c-fix');
sql.prepare("INSERT INTO applydesk_autopilot (candidate_id, team_decides, updated_by, updated_at) VALUES ('c-fix', 1, 'x', ?) ON CONFLICT(candidate_id) DO UPDATE SET team_decides = 1").run(at);
const noConsentRole = role('c-fix');
assert.equal((await call('/api/matches', { headers: person('c-fix') })).teamDecides, false);
await decide(noConsentRole, 'approve', admin, 409);
await call('/api/matches/' + noConsentRole + '/decision', { method: 'POST', headers: person('c-fix'), data: { decision: 'approved', cvVersionId: 'v-' + noConsentRole } });
assert.equal(queueRow(noConsentRole).decided_by, 'customer');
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
assert.equal(audits('c-team', 'Apply Desk team approved a role'), 2);

// ---------- Task 4: Apply queue API, take / release and state moves ----------
const QUEUE = '/api/staff/apply-queue';
await call('/api/account', { method: 'POST', headers: person('ben') });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'ben@example.com', role: 'admin', enabled: true } });
const ben = person('ben');
const q4 = customer('c-queue');
sql.prepare('UPDATE candidates SET email = ? WHERE id = ?').run('queue@example.com', 'c-queue');
sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES ('c-queue', 'Quinn Queue', 'Dublin', '', '', '', '', ?)").run(at);
// A role in a given queue state. approved matches have a tailored CV; ageHours moves state_at into the past.
function inState(state, { candidateId = 'c-queue', ageHours = 0, cv = true, reason = null } = {}) {
  const id = role(candidateId, { cv, reason });
  if (state !== 'ready-to-decide') sql.prepare("UPDATE matches SET decision = 'approved', decided_at = ? WHERE id = ?").run(at, id);
  sql.prepare('UPDATE applydesk_queue SET state = ?, state_at = ? WHERE match_id = ?').run(state, new Date(Date.now() - ageHours * 3600000).toISOString(), id);
  return id;
}
const move = (matchId, to, extra = {}, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/move', { method: 'POST', headers, data: { to, ...extra } }, status);
const take = (matchId, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/take', { method: 'POST', headers, data: {} }, status);
const release = (matchId, headers = admin, status = 200) => call(QUEUE + '/' + matchId + '/release', { method: 'POST', headers, data: {} }, status);
const msg = (result) => result.error ?? result.message;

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
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Apply Desk took a role%' AND candidate_id = 'c-queue'").get().n >= 3, true);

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
  assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE subject_id = 'c-queue' AND actor_email = ? AND action = ?").get(email, 'Apply Desk moved a role to ' + QUEUE_LABEL[to]), 'audit ' + from + ' to ' + to);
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
assert.equal(sql.prepare('SELECT notes FROM applications WHERE match_id = ?').get(withNotes).notes, 'Applied on the company site');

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

// Queue list: Needs a person first, then oldest first; waitedHours; counts per state; takenBy only while live; deleting customers hidden.
sql.exec("DELETE FROM applydesk_queue");
const qa = inState('ready-to-apply', { ageHours: 30 });
const qb = inState('needs-person', { ageHours: 2, reason: 'captcha' });
const qc = inState('needs-person', { ageHours: 6, reason: 'sign-in' });
const qd = inState('ready-to-apply', { ageHours: 50 });
const qe = inState('closed', { ageHours: 100 });
await take(qb);
const listing = await call(QUEUE, { headers: admin });
assert.deepEqual(listing.items.map((i) => i.matchId), [qc, qb, qe, qd, qa]);
assert.deepEqual(listing.counts, { 'ready-to-decide': 0, 'ready-to-apply': 2, 'needs-person': 2, 'waiting-customer': 0, applied: 0, reply: 0, closed: 1 });
const first = listing.items[0];
assert.deepEqual([first.customer, first.company, first.role, first.state, first.reason, first.route, first.cvId, first.candidateId, first.takenBy],
  ['Quinn Queue', 'Acme', 'Analyst', 'needs-person', 'sign-in', null, 'v-' + qc, 'c-queue', null]);
assert.ok(Math.abs(first.waitedHours - 6) < 0.1, 'waitedHours ' + first.waitedHours);
assert.ok(Math.abs(listing.items[3].waitedHours - 50) < 0.1);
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
// A customer with no profile name shows their email.
sql.prepare("DELETE FROM candidate_profiles WHERE candidate_id = 'c-queue'").run();
assert.equal((await call(QUEUE, { headers: admin })).items[0].customer, 'queue@example.com');

console.log('Apply Desk autopilot checks passed.');
