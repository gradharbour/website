import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// ApplyJet cloud browser (Task 20): a hosted browser session fills ordinary fields, pauses at any human check, and presses
// Submit only after a named person taps "Approve and submit". The browser itself is a stub here; synthetic people only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
const files = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
for (const name of files) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
assert.ok(files.includes('0034_applydesk_cloud.sql'), 'the new migration is 0034 (0032 is live)');
assert.ok((await readFile(new URL('meta/_journal.json', migrations), 'utf8')).includes('0034_applydesk_cloud'), '0034 is in the journal');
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
const stored = new Map();
const KEY = 'k'.repeat(40);
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', BUCKET: { put(key, value) { stored.set(key, value); }, get() { return null; }, delete(key) { stored.delete(key); } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_PORTAL_VAULT_KEY: KEY,
  GRADHARBOUR_RESEND_KEY: 're_' + 'a'.repeat(30), WHATSAPP_TOKEN: 'w'.repeat(30), WHATSAPP_PHONE_NUMBER_ID: '123456789' };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
const desk = person('desk');
let ip = 10;
async function call(path, { method = 'GET', data, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  const result = text ? JSON.parse(text) : null;
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.replace(/"password":"[^"]*"/, '"password":"..."'));
  return result;
}
for (const id of ['owner', 'akshay', 'desk']) await call('/api/account', { method: 'POST', headers: person(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'akshay@example.com', role: 'admin', enabled: true } });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'desk@example.com', role: 'bookings', enabled: true } });

// Outgoing calls: team email (Resend) and WhatsApp (Graph), kept apart.
const emails = [];
const whatsapps = [];
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url === 'https://api.resend.com/emails') { emails.push(JSON.parse(init.body)); return new Response('{"id":"e"}', { status: 200 }); }
  if (url.startsWith('https://graph.facebook.com/')) { whatsapps.push(JSON.parse(init.body)); return new Response('{"messages":[{"id":"wamid.x"}]}', { status: 200 }); }
  return new Response('{}', { status: 200 });
};

const at = new Date().toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const profile = JSON.stringify({ name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin', phone: '+353 85 000 0000', city: 'Dublin', visaType: 'eu-eea-uk',
  noticePeriod: '2-weeks', expectedPay: 42000, educationLevel: 'master', educationSubject: 'Data Analytics', educationSchool: 'University College Dublin', educationYear: 2026 });
function customer(id, name) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', at);
  sql.prepare("INSERT INTO candidate_profiles (candidate_id, name, location, education_level, target_roles, skills, employment_preferences, updated_at) VALUES (?, ?, 'Dublin', '', '', '', '', ?)").run(id, name, at);
  sql.prepare('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 10, ?)').run(id, 'cv-' + id, 'cv.pdf', at);
  sql.prepare('INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, ?, 1, ?, ?, ?)').run(id, 'active', 'cv-' + id, profile, at);
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, day(-1), day(30), at, at);
  sql.prepare("INSERT INTO job_mailboxes (candidate_id, address, encrypted_token, connected_at) VALUES (?, ?, 'x', ?)").run(id, id + '.jobs@mail.example', at);
}
function role(id, candidateId, company, url, { route = 'company-portal', taker = null } = {}) {
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, ?, ?, 'Analyst', 'Dublin', ?, '', ?)").run(id, candidateId, company, url, at);
  sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES (?, ?, ?, 'tailored.pdf', 10, ?)").run('v-' + id, candidateId, id, at);
  sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
  sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, route, taken_by, taken_at, state_at, updated_at) VALUES (?, ?, 'ready-to-apply', ?, ?, ?, ?, ?)")
    .run(id, candidateId, route, taker, taker ? at : null, at, at);
  sql.prepare("INSERT INTO automation_state (key, value, updated_at) VALUES (?, 'owner@example.com', ?)").run('applydesk-open:' + id, at);
}
const PW = 'Sup3r-Secret-pw-' + crypto.randomUUID();
const CODE = '48291650';

// The stub browser: a page the test controls. Calls are recorded; contexts are wiped on close.
const log = [];
let pageFlags = [];
let pageText = 'Apply for Analyst. Name, phone, CV upload.';
let atReview = true;
let pageHuman = false; // the form has a human check of its own, and nobody has done it yet
let filled = {}; // what the filler says of the form
let stands = []; // whose email address, phone and name stand in the page
let submitFails = false;
let noScreenshot = false;
let unconfirmed = false; // audit item 43: the browser saw no confirmation after Submit
const contexts = new Map();
const browser = {
  async open({ contextId, url, idleMs }) { const id = 'ps-' + crypto.randomUUID().slice(0, 8); contexts.set(id, { contextId, cookies: contextId }); log.push({ op: 'open', contextId, url, idleMs, id }); return { sessionId: id }; },
  async look(sessionId) { log.push({ op: 'look', sessionId }); return { text: pageText, flags: pageFlags, atReview, form: pageHuman, human: pageHuman }; },
  async fill(sessionId, input) { log.push({ op: 'fill', sessionId, input }); return filled; },
  async who() { return stands; },
  async liveView(sessionId) { log.push({ op: 'live', sessionId }); return 'https://live.browser.example/view/' + sessionId; },
  async submit(sessionId) { log.push({ op: 'submit', sessionId }); if (submitFails) throw new Error('portal down'); return { screenshot: noScreenshot ? null : new Uint8Array([137, 80, 78, 71]), confirmed: !unconfirmed }; },
  async close(sessionId) { log.push({ op: 'close', sessionId }); contexts.delete(sessionId); },
};
const ops = (name) => log.filter((entry) => entry.op === name);
const reset = () => { log.length = 0; emails.length = 0; whatsapps.length = 0; pageFlags = []; pageText = 'Apply for Analyst. Name, phone, CV upload.'; atReview = true; pageHuman = false; filled = {}; stands = []; submitFails = false; noScreenshot = false; unconfirmed = false; };

customer('c-a', 'Riya Test');
customer('c-b', 'Sam Other');
role('m1', 'c-a', 'Acme', 'https://careers.acme.example/jobs/1');
const start = (matchId, headers = owner, status = 200) => call('/api/staff/apply-queue/' + matchId + '/cloud/start', { method: 'POST', headers, data: {} }, status);
const view = (matchId, headers = owner, status = 200) => call('/api/staff/apply-queue/' + matchId + '/cloud', { headers }, status);
const proceed = (matchId, headers = owner, status = 200) => call('/api/staff/apply-queue/' + matchId + '/cloud/continue', { method: 'POST', headers, data: {} }, status);
const approve = (matchId, headers = owner, status = 200) => call('/api/staff/apply-queue/' + matchId + '/cloud/approve', { method: 'POST', headers, data: {} }, status);
const msg = (r) => r.error ?? r.message;
const queue = (id) => sql.prepare('SELECT * FROM applydesk_queue WHERE match_id = ?').get(id);
const session = (id) => sql.prepare('SELECT * FROM applydesk_cloud_sessions WHERE match_id = ? ORDER BY created_at DESC LIMIT 1').get(id);

// Switches: off by default, owner only; no provider connected is a plain 503.
const settings0 = await call('/api/staff/applydesk/settings', { headers: owner });
assert.equal(settings0.settings.cloudLive, false);
assert.equal(settings0.settings.ownerWhatsapp, null);
assert.equal(msg(await start('m1', owner, 409)), 'Cloud applying is not switched on.');
const saveSettings = (extra, headers = owner, status = 200) => call('/api/staff/applydesk/settings', { method: 'PUT', headers, data: { owner: null, teamDecidesLive: false, parallel: 4, ...extra } }, status);
await saveSettings({ cloudLive: true }, admin, 403);
await saveSettings({ cloudLive: 'yes' }, owner, 422);
await saveSettings({ ownerWhatsapp: 'not a number' }, owner, 422);
await saveSettings({ cloudLive: true, ownerWhatsapp: '085 123 4567' });
// Final review (Task 3 minor): who switched what on is provable: the audit row holds the before and after values.
const settingsAudit = sql.prepare("SELECT details FROM staff_activity WHERE action = 'Changed ApplyJet settings' ORDER BY id DESC LIMIT 1").get();
const settingsChange = JSON.parse(settingsAudit.details);
assert.deepEqual([settingsChange.before.cloudLive, settingsChange.after.cloudLive], [false, true], 'cloudLive before and after');
assert.deepEqual([settingsChange.before.ownerWhatsapp, settingsChange.after.ownerWhatsapp], [false, true], 'the number itself is not logged');
assert.deepEqual([(await call('/api/staff/applydesk/settings', { headers: owner })).settings.cloudLive, (await call('/api/staff/applydesk/settings', { headers: owner })).settings.ownerWhatsapp], [true, '+353851234567']);
assert.equal(msg(await start('m1', owner, 503)), 'The cloud browser is not connected yet.');
env.APPLYDESK_BROWSER = browser;
// Switching the settings again without the new fields keeps them.
await saveSettings({});
assert.equal((await call('/api/staff/applydesk/settings', { headers: owner })).settings.cloudLive, true);

// Who may start: the person holding the role or an owner; nobody else; not a closed role.
await start('m1', person('stranger'), 403);
await start('m1', desk, 409); // desk does not hold it
assert.equal(log.length, 0);
// Never with a CV under 85 on ATS Hound. Another score, or none, is for the person who starts it.
const scored = (score, kind) => sql.prepare("UPDATE application_cv_versions SET ats_score = ?, ats_kind = ? WHERE id = 'v-m1'").run(score, kind);
scored(84, 'ats-hound');
assert.equal(msg(await start('m1', owner, 409)), 'This CV scores 84 on ATS Hound. Nothing goes to an employer under 85. Ask for a better CV first.');
assert.equal(log.length, 0);
scored(null, null);

// The name falls back to the permission profile when the account profile has none (customers set up through the service).
sql.prepare("UPDATE candidate_profiles SET name = '' WHERE candidate_id = 'c-a'").run();
// Happy path: opens the job link in a fresh context, fills ordinary fields and the CV, stops on the review page, never submits.
reset();
const s1 = await start('m1');
assert.equal(s1.session.state, 'review');
assert.equal(ops('open').length, 1);
assert.equal(ops('open')[0].url, 'https://careers.acme.example/jobs/1');
assert.equal(ops('open')[0].idleMs, 2 * 60 * 60000, 'the provider\'s own idle limit is the long one: a person works in the live view');
const fill1 = ops('fill')[0].input;
assert.ok(fill1.fields.some((f) => f.key === 'phone' && f.value === '+353 85 000 0000'), 'ordinary fields come from the details checklist');
assert.equal(fill1.cv.id, 'v-m1');
assert.deepEqual(fill1.cv, { id: 'v-m1', filename: 'tailored.pdf', sha256: null }, 'no Word copy: the PDF goes, exactly as before');
const given = Object.fromEntries(fill1.fields.map((f) => [f.key, f.value]));
assert.deepEqual([given['full-name'], given['first-name'], given['last-name'], given.email], ['Riya Test', 'Riya', 'Test', 'c-a@example.com'], 'name and email go to the form');
// The address they made for applications is the one in forms, from the next start on.
sql.prepare("INSERT INTO customer_addresses (candidate_id, jobs_email, jobs_at, jobs_by) VALUES ('c-a', 'riya.jobs@example.com', '2026-12-01T00:00:00.000Z', 'customer')").run();
assert.ok(!JSON.stringify(fill1).match(/password|passcode|code/i), 'no password or code is ever sent to the form');
assert.equal(ops('submit').length, 0, 'no submit before approval');
assert.equal(log.filter((entry) => entry.op === 'signIn').length, 0, 'software never signs in');
assert.equal(emails.length >= 1 && whatsapps.length, 1);
assert.equal(whatsapps[0].to, '353851234567', 'the owner\'s own number');
// The phone alert takes the same name as the form: the one in the application form when the account profile has none. It said
// "A customer" before, while the form was sent under their name (QA 23 Dec 2026, B12).
assert.equal(whatsapps[0].text.body, 'Ready to submit: Riya Test – Acme');
sql.prepare("UPDATE candidate_profiles SET name = 'Riya Test' WHERE candidate_id = 'c-a'").run();
assert.ok(emails.every((m) => !/\b\d{6,8}\b/.test(m.text)), 'no code in alerts');
const dbSession = session('m1');
assert.equal(dbSession.state, 'review');
assert.match(dbSession.context_id, /^gh-[0-9a-f-]{36}$/);
assert.equal(queue('m1').state, 'ready-to-apply');
await start('m1', owner, 409); // one live session per role

// Approve: only a named person who holds the role (or an owner); anyone else is refused and nothing is pressed.
await approve('m1', person('stranger'), 403);
await approve('m1', desk, 409);
await approve('m1', admin, 409); // an admin who does not hold it is refused too
assert.equal(ops('submit').length, 0);
sql.prepare("UPDATE applydesk_queue SET taken_by = 'desk@example.com', taken_at = ? WHERE match_id = 'm1'").run(new Date().toISOString());
const live = await view('m1', desk);
assert.equal(live.liveUrl, 'https://live.browser.example/view/' + dbSession.provider_session_id, 'the person holding the role sees the live view');
assert.ok((await view('m1', admin)).liveUrl, 'owners and admins may open it too');
await view('m1', person('stranger'), 403);
// A session may already be in review when either switch is turned off.
await approve('m1', desk, 409);
env.GRADHARBOUR_SUBMISSIONS_ENABLED = 'false';
await approve('m1', desk, 409);
assert.equal(ops('submit').length, 0);
assert.equal(session('m1').state, 'review');
// This env is private to the in-memory browser stub. No provider or network.
env.GRADHARBOUR_SUBMISSIONS_ENABLED = 'true';
await saveSettings({ cloudLive: false }, owner);
await approve('m1', desk, 409);
assert.equal(ops('submit').length, 0);
await saveSettings({ cloudLive: true }, owner);
const done = await approve('m1', desk);
assert.equal(ops('submit').length, 1);
assert.equal(done.session.state, 'done');
assert.equal(queue('m1').state, 'applied');
const approvedRow = session('m1');
assert.equal(approvedRow.approved_by, 'desk@example.com');
assert.ok(approvedRow.approved_at);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet approved the final submit' AND actor_email = 'desk@example.com'").get().n, 1, 'the approval is audited by name');
// The customer reads this note: no team member's email and no storage path in it (QA 23 Dec 2026, D10). The team still has both here.
const cloudNote = sql.prepare("SELECT notes FROM applications WHERE match_id = 'm1'").get().notes;
assert.equal(cloudNote, 'Confirmation screen seen. Confirmation screenshot saved');
assert.ok(!/@|applydesk-proof/.test(cloudNote + queue('m1').note), 'nothing internal in the note');
assert.ok(approvedRow.proof_key.startsWith('applydesk-proof/c-a/m1'));
assert.equal(stored.size, 1, 'only the confirmation screenshot is kept');
assert.match([...stored.keys()][0], /^applydesk-proof\/c-a\/m1/);
assert.equal(ops('close').length, 1, 'the session is closed and wiped after the role');
assert.equal(contexts.size, 0);
await approve('m1', desk, 409);
assert.equal(ops('submit').length, 1, 'a second tap never submits twice');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applications WHERE match_id = 'm1'").get().n, 1);

// Human checks pause the session and move the role to Needs a person with the reason; alerts name the reason and carry no code or password.
const checks = [['captcha', ['captcha'], 'Please wait', 'the portal shows a CAPTCHA'], ['captcha', [], 'Verify you are human to continue', 'the portal shows a CAPTCHA'],
  ['sign-in', ['password-field'], 'Sign in to continue', 'the portal needs a sign-in'], ['account', [], 'Create an account to apply', 'the portal needs a new account'],
  ['code', ['code-field'], 'Enter the verification code we sent', 'the portal needs a one-time code']];
let n = 2;
for (const [reason, flags, text, words] of checks) {
  const id = 'm' + n++;
  const company = 'Beta' + id;
  role(id, 'c-a', company, 'https://jobs.' + id + '.example/apply');
  reset(); pageFlags = flags; pageText = text; atReview = false;
  const paused = await start(id);
  assert.equal(paused.session.state, 'paused', reason);
  assert.equal(paused.session.pauseReason, reason);
  assert.equal(queue(id).state, 'needs-person');
  assert.equal(queue(id).reason, reason);
  assert.equal(whatsapps.length, 1);
  assert.equal(whatsapps[0].text.body, `Needs you: Riya Test – ${company}: ${words}. Open: https://gradharbour.com/staff#apply-queue?match=${id}`);
  assert.equal(ops('submit').length, 0);
  await approve(id, owner, 409); // never approvable while paused
  assert.equal(ops('submit').length, 0);
  assert.ok(emails.some((m) => m.subject.startsWith('Needs you')), 'email alert');
  assert.ok(!whatsapps.concat(emails).some((m) => JSON.stringify(m).includes(PW) || JSON.stringify(m).includes(CODE)));
}
// Continue while the check is still on the page stays paused; once the person cleared it the session goes on to the review page.
const cid = 'm' + (n - 1);
reset(); pageFlags = ['code-field']; pageText = 'Enter the verification code'; atReview = false;
assert.equal(msg(await proceed(cid, owner, 409)), 'The page still needs a person. Finish the step in the live view, then tap Done, continue.');
pageFlags = []; pageText = 'Review your application'; atReview = true;
// With no name on record at all the alert says "A customer".
const named = (name) => { sql.prepare("UPDATE candidate_profiles SET name = ? WHERE candidate_id = 'c-a'").run(name);
  sql.prepare("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.name', ?) WHERE candidate_id = 'c-a'").run(name); };
named('');
const again = await proceed(cid);
assert.equal(again.session.state, 'review');
assert.equal(ops('submit').length, 0);
assert.equal(whatsapps.at(-1).text.body, `Ready to submit: A customer – Beta${cid}`);
named('Riya Test');
assert.equal((await approve(cid)).session.state, 'done');
assert.equal(ops('submit').length, 1);

// A failed submit is not retried and is never recorded as applied.
role('m20', 'c-a', 'Gamma', 'https://jobs.gamma.example/apply');
reset(); await start('m20'); submitFails = true;
await approve('m20', owner, 409);
assert.equal(ops('submit').length, 1);
assert.notEqual(queue('m20').state, 'applied');
assert.equal(session('m20').state, 'failed');
assert.equal(queue('m20').state, 'needs-person');
// Audit item 43: Submit pressed but no confirmation seen (validation errors, same form): never Applied; the screenshot is kept for the team.
role('m21', 'c-a', 'Gamma Two', 'https://jobs.gamma2.example/apply');
reset(); await start('m21'); unconfirmed = true;
assert.equal(msg(await approve('m21', owner, 409)), 'Submit was pressed but no confirmation was seen. Check the portal before trying again.');
assert.equal(ops('submit').length, 1, 'pressed once, never retried');
assert.equal(session('m21').state, 'failed');
assert.equal(session('m21').closed_reason, 'submit unconfirmed');
assert.match(session('m21').proof_key, /^applydesk-proof\/c-a\/m21-.+-unconfirmed\.png$/);
assert.ok(stored.has(session('m21').proof_key), 'the screenshot of what the page showed is kept');
assert.equal(queue('m21').state, 'needs-person');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applications WHERE match_id = 'm21'").get().n, 0, 'no application is recorded');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action = 'ApplyJet submit not confirmed'").get().n, 1);
await approve('m21', owner, 409);
assert.equal(ops('submit').length, 1, 'a failed session is not approvable again');
stored.delete(session('m21').proof_key);
// Audit item 42: the tailored CV's cover letter goes to the browser with the fill.
role('m22', 'c-a', 'Kappa', 'https://jobs.kappa.example/apply');
sql.prepare("UPDATE application_cv_versions SET cover_letter_text = 'Dear team, I would like to apply for the Analyst role.' WHERE id = 'v-m22'").run();
reset(); await start('m22');
assert.equal(ops('fill')[0].input.coverLetter, 'Dear team, I would like to apply for the Analyst role.');
assert.equal(ops('fill')[0].input.fields.find((field) => field.key === 'email').value, 'riya.jobs@example.com');
await call('/api/staff/apply-queue/m22/cloud/close', { method: 'POST', headers: owner, data: {} });
role('m23', 'c-a', 'Kappa Two', 'https://jobs.kappa2.example/apply');
reset(); await start('m23');
assert.equal(ops('fill')[0].input.coverLetter, null, 'no cover letter: none sent');
await call('/api/staff/apply-queue/m23/cloud/close', { method: 'POST', headers: owner, data: {} });

// Job boards (final review C1, C2): the route comes from the role's link, not from a stored value. The session pauses for sign-in; the
// person signs in inside the live view (the vault reveal is theirs); software never signs in and never touches the vault.
role('m30', 'c-a', 'LinkedIn Co', 'https://www.linkedin.com/jobs/view/1', { route: null });
role('m31', 'c-b', 'Other Co', 'https://ie.indeed.com/viewjob?jk=2', { route: 'https://apply.example.com/x' });
await call('/api/staff/candidates/c-a/portal-accounts', { method: 'PUT', headers: owner, data: { host: 'linkedin.com', loginEmail: 'c-a.jobs@mail.example', password: PW } });
reset(); pageText = 'Your feed'; atReview = false;
const j1 = await start('m30');
assert.equal(j1.session.state, 'paused');
assert.equal(j1.session.pauseReason, 'sign-in');
assert.equal(session('m30').route, 'job-board', 'the session route is decided from the job link');
assert.equal(queue('m30').state, 'needs-person');
assert.equal(queue('m30').reason, 'sign-in');
assert.equal(log.filter((entry) => entry.op === 'signIn').length, 0, 'no software sign-in');
assert.equal(sql.prepare('SELECT last_revealed_at FROM applydesk_portal_accounts WHERE candidate_id = ?').get('c-a').last_revealed_at, null, 'software never opens the vault');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE '%password viewed%'").get().n, 0);
assert.equal(ops('fill').length, 0, 'job boards: the person does every click');
const j2 = await start('m31');
assert.equal(j2.session.pauseReason, 'sign-in');
assert.equal(session('m31').route, 'job-board', 'a client-sent apply link cannot make a board role an ordinary portal');
// The person signs in in the live view, then taps Done, continue: the role is worked by hand from there.
await proceed('m30');
assert.equal(session('m30').state, 'manual');
assert.equal(ops('fill').length, 0);
await approve('m30', owner, 409);
// Even a session found in review is never approvable for a job board.
sql.prepare("UPDATE applydesk_cloud_sessions SET state = 'review' WHERE match_id = 'm30'").run();
env.GRADHARBOUR_SUBMISSIONS_ENABLED = 'true';
assert.match(msg(await approve('m30', owner, 409)), /sent by hand/);
sql.prepare("UPDATE applydesk_cloud_sessions SET state = 'manual' WHERE match_id = 'm30'").run();
assert.equal(ops('submit').length, 0);
// The account-access consent gate was removed (founder, 15 Dec 2026; ApplyJet Connections spec): a job-board session starts without it and
// is still by hand only. Glassdoor is a job board too: its session pauses for sign-in and is never approvable.
customer('c-e', 'Eve NoConsent');
role('m32', 'c-e', 'Li Co', 'https://uk.linkedin.com/jobs/view/32', { route: null });
assert.equal((await start('m32')).session.pauseReason, 'sign-in', 'no consent needed to open a job-board session');
assert.equal(session('m32').route, 'job-board');
role('m33', 'c-e', 'Glass Co', 'https://www.glassdoor.ie/job-listing/33', { route: 'https://apply.example.com/g' });
assert.equal((await start('m33')).session.pauseReason, 'sign-in');
assert.equal(session('m33').route, 'job-board', 'Glassdoor is decided as a job board from its link');
sql.prepare("UPDATE applydesk_cloud_sessions SET state = 'review' WHERE match_id = 'm33'").run();
assert.match(msg(await approve('m33', owner, 409)), /sent by hand/);
sql.prepare("UPDATE applydesk_cloud_sessions SET state = 'manual' WHERE match_id = 'm33'").run();
assert.equal(ops('submit').length, 0, 'software never submits on Glassdoor');
assert.notEqual(session('m30').context_id, session('m31').context_id);
assert.notEqual(session('m30').provider_session_id, session('m31').provider_session_id);
assert.ok(!whatsapps.concat(emails).some((m) => JSON.stringify(m).includes(PW)));
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM applydesk_cloud_sessions').all()).includes(PW));
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM staff_activity').all()).includes(PW));
// A provider without a signIn method is complete.
assert.equal(typeof browser.signIn, 'undefined');

// Idle (final review I3): a running session untouched for 15 minutes is closed and wiped by the 5-minute tick; one a person holds (paused,
// manual, review) is left alone for 2 hours, so sign-in and by-hand work in the live view is not wiped.
reset();
sql.prepare("UPDATE applydesk_cloud_sessions SET last_activity_at = ? WHERE match_id IN ('m30', 'm31')").run(new Date(Date.now() - 16 * 60000).toISOString());
const tick = async () => { let ticking = null; await worker.scheduled(fiveMinutes(), env, { waitUntil(promise) { ticking = promise; } }); await ticking; };
await tick();
assert.deepEqual([session('m30').state, session('m31').state], ['manual', 'paused'], 'a person-held session survives 16 minutes');
assert.equal(ops('close').length, 0);
sql.prepare("UPDATE applydesk_cloud_sessions SET state = 'running' WHERE match_id = 'm31'").run();
await tick();
assert.equal(session('m31').closed_reason, 'idle', 'a session nobody is working on is closed after 15 minutes');
sql.prepare("UPDATE applydesk_cloud_sessions SET last_activity_at = ? WHERE match_id = 'm30'").run(new Date(Date.now() - 3 * 3600000).toISOString());
await tick();
assert.equal(session('m30').state, 'closed');
assert.equal(session('m30').closed_reason, 'idle');
assert.equal(ops('close').length, 2);
assert.ok(!contexts.has(session('m30').provider_session_id) && !contexts.has(session('m31').provider_session_id), 'idle contexts are wiped');
await approve('m30', owner, 409);

// Closing by hand wipes too, and a closed role cannot start a session.
role('m40', 'c-a', 'Delta', 'https://jobs.delta.example/apply');
reset(); await start('m40');
await call('/api/staff/apply-queue/m40/cloud/close', { method: 'POST', headers: owner, data: {} });
assert.equal(session('m40').state, 'closed');
assert.ok(!contexts.has(session('m40').provider_session_id));
sql.prepare("UPDATE applydesk_queue SET state = 'closed' WHERE match_id = 'm40'").run();
await start('m40', owner, 409);
// Customers being deleted get nothing.
role('m41', 'c-b', 'Eps', 'https://jobs.eps.example/apply');
sql.prepare("INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES ('c-b', ?)").run(at);
await start('m41', owner, 404);

// ---- Task 20 review fixes ----
// Approve re-checks the live page: a CAPTCHA, a sign-in or a different page after the review alert is never submitted.
role('m50', 'c-a', 'Zeta', 'https://jobs.zeta.example/apply');
reset(); await start('m50');
pageFlags = ['captcha']; pageText = 'Verify you are human'; atReview = true;
await approve('m50', owner, 409);
assert.equal(ops('submit').length, 0, 'a human check on the page blocks the submit');
assert.equal(session('m50').state, 'paused');
assert.equal(queue('m50').state, 'needs-person');
role('m51', 'c-a', 'Eta', 'https://jobs.eta.example/apply');
reset(); await start('m51');
pageText = 'Somewhere else'; atReview = false;
await approve('m51', owner, 409);
assert.equal(ops('submit').length, 0, 'a page that is no longer the review page blocks the submit');
assert.equal(session('m51').state, 'paused');
// A form with a human check of its own is filled in first (31 December 2026: it never was). The check is a person's, and only after it the form is ready to submit.
role('m-check', 'c-a', 'Iota', 'https://jobs.iota.example/apply');
reset(); pageHuman = true; await start('m-check');
const STILL = 'The page still needs a person. Finish the step in the live view, then tap Done, continue.';
assert.deepEqual([session('m-check').state, session('m-check').pause_reason, ops('fill').length], ['paused', 'captcha', 1], 'filled in, and then it waits for a person');
assert.equal(queue('m-check').note, 'The form is filled in. Only its human check is left: do it in the live view, then tap Done, continue.');
assert.ok(emails.some((mail) => /Iota: the form is filled in, its human check is left\.$/.test(mail.subject)), JSON.stringify(emails.map((mail) => mail.subject)));
assert.equal(msg(await proceed('m-check', owner, 409)), STILL, 'as long as nobody has done it');
pageHuman = false; await proceed('m-check');
assert.equal(session('m-check').state, 'review');
pageHuman = true; // the tick of such a check is good for about two minutes
assert.equal(msg(await approve('m-check', owner, 409)), STILL);
assert.deepEqual([session('m-check').state, session('m-check').pause_reason, ops('submit').length], ['paused', 'captcha', 0], 'a tick that ran out is done once more, and nothing is sent without it');
// Its questions come first: they are answered and filled in, whatever stands at the end of the form.
role('m-check-asks', 'c-a', 'Kappa', 'https://jobs.kappa.example/apply');
reset(); pageHuman = true; filled = { unanswered: [{ key: 'w:car', question: 'Do you have your own car?', kind: 'choice', options: ['Yes', 'No'] }] }; await start('m-check-asks');
assert.deepEqual([session('m-check-asks').state, session('m-check-asks').pause_reason], ['paused', 'unreadable']);
filled = {}; await proceed('m-check-asks');
assert.deepEqual([session('m-check-asks').state, session('m-check-asks').pause_reason, ops('fill').length], ['paused', 'captcha', 2], 'the answers go in before anybody does the check');
// A page that is signed in as somebody else fills in their details by itself: nothing goes on before they are put right (Deepak, 31 December 2026: "make sure data should not get mixed up").
role('m-other', 'c-a', 'Omicron', 'https://jobs.omicron.example/apply');
reset(); stands = [{ kind: 'name', text: 'Sam Other' }]; filled = { unanswered: [{ key: 'w:car', question: 'Do you have your own car?', kind: 'choice', options: ['Yes', 'No'] }] }; await start('m-other');
assert.deepEqual([session('m-other').state, session('m-other').pause_reason, ops('submit').length], ['paused', 'unreadable', 0]);
assert.match(session('m-other').note || queue('m-other').note || '', /Another name stands in this form: Sam Other\. It has to be Riya Test\./);
stands = [{ kind: 'name', text: 'Riya Test' }]; filled = {}; await proceed('m-other'); assert.equal(session('m-other').state, 'review');
// The live-view page does not keep a session alive.
role('m52', 'c-a', 'Theta', 'https://jobs.theta.example/apply');
reset(); await start('m52');
const stale = new Date(Date.now() - 10 * 60000).toISOString();
sql.prepare("UPDATE applydesk_cloud_sessions SET last_activity_at = ? WHERE match_id = 'm52'").run(stale);
await view('m52');
assert.equal(session('m52').last_activity_at, stale, 'viewing does not refresh the idle clock');
// Only the holder or an owner starts a session; an agent without the role is refused.
role('m53', 'c-a', 'Iota', 'https://jobs.iota.example/apply');
reset();
await start('m53', person('stranger'), 403);
// Applied is recorded with the saved screenshot as proof; with no screenshot it is not recorded as applied.
role('m55', 'c-a', 'Lambda', 'https://jobs.lambda.example/apply');
reset(); await start('m55'); noScreenshot = true;
await approve('m55');
assert.notEqual(queue('m55').state, 'applied', 'no proof saved: not recorded as applied');
assert.ok(sql.prepare("SELECT 1 FROM staff_activity WHERE action = 'ApplyJet submitted in the cloud but could not record Applied'").get());
role('m56', 'c-a', 'Mu', 'https://jobs.mu.example/apply');
reset(); await start('m56'); await approve('m56');
assert.equal(queue('m56').state, 'applied');
assert.ok(!/Cloud session/.test(JSON.stringify(sql.prepare("SELECT * FROM applications WHERE match_id = 'm56'").all())), 'no made-up confirmation number');
// A role the team closed while its session waits in review is never submitted.
role('m57', 'c-a', 'Xi', 'https://jobs.xi.example/apply');
reset(); await start('m57');
sql.prepare("UPDATE applydesk_queue SET state = 'closed' WHERE match_id = 'm57'").run();
await approve('m57', owner, 409);
assert.equal(ops('submit').length, 0, 'a closed role is not submitted');
assert.equal(session('m57').state, 'review');
// Founder rule (15 Dec 2026): forms get the Word CV. A tailored CV with a Word copy sends the .docx with its own type; a copy
// over the browser's 700 KB limit falls back to the PDF, as a CV with no Word copy does (m1 above).
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const withWord = (id, bytes) => sql.prepare('UPDATE application_cv_versions SET docx_key = ?, docx_filename = ?, docx_sha256 = ?, docx_bytes = ? WHERE id = ?')
  .run('candidate-cv-docx/' + id, 'Riya_Test_CV.docx', 'd'.repeat(64), bytes, id);
role('m58', 'c-a', 'Omicron', 'https://jobs.omicron.example/apply');
withWord('v-m58', 12000);
reset(); await start('m58');
assert.deepEqual(ops('fill')[0].input.cv, { id: 'v-m58', filename: 'Riya_Test_CV.docx', sha256: 'd'.repeat(64), contentType: DOCX_TYPE }, 'the Word CV is preferred');
role('m59', 'c-a', 'Pi', 'https://jobs.pi.example/apply');
withWord('v-m59', 800 * 1024);
reset(); await start('m59');
assert.deepEqual(ops('fill')[0].input.cv, { id: 'v-m59', filename: 'tailored.pdf', sha256: null }, 'a Word copy too big for the browser falls back to the PDF');
// Customer deletion removes cloud sessions and their proof screenshots (the foreign keys would otherwise block it).
customer('c-d', 'Dee Gone');
// A form ready to submit for a role the customer stopped (a row from before QA 23 Dec 2026, D1): nothing is sent.
role('q23stop', 'c-d', 'Nuw', 'https://jobs.nuw.example/apply');
reset(); await start('q23stop');
sql.prepare("UPDATE matches SET decision = 'declined', withdrawn_at = ? WHERE id = 'q23stop'").run(new Date().toISOString());
assert.equal((await approve('q23stop', undefined, 409)).error, 'The customer stopped this application.');
assert.equal(ops('submit').length, 0, 'nothing was submitted');
assert.equal(session('q23stop').approved_by, null);
await call('/api/staff/apply-queue/q23stop/cloud/close', { method: 'POST', headers: owner, data: {} });
// The CV was replaced and approved again while the filled form waited: that form still holds the old CV, so it is never submitted.
role('q23cv', 'c-d', 'Nux', 'https://jobs.nux.example/apply');
reset(); await start('q23cv');
assert.equal(session('q23cv').state, 'review');
sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES ('v-q23cv-2', 'c-d', 'q23cv', 'second.pdf', 10, ?)").run(new Date(Date.now() + 1000).toISOString());
sql.prepare("UPDATE matches SET review_cv_id = 'v-q23cv-2', decided_at = ? WHERE id = 'q23cv'").run(new Date(Date.now() + 2000).toISOString());
assert.match((await approve('q23cv', undefined, 409)).error, /^The CV was replaced after this form was filled/);
assert.equal(ops('submit').length, 0, 'the old CV is not sent');
assert.equal(session('q23cv').approved_by, null);
await call('/api/staff/apply-queue/q23cv/cloud/close', { method: 'POST', headers: owner, data: {} });
role('m60', 'c-d', 'Nu', 'https://jobs.nu.example/apply');
reset(); await start('m60'); await approve('m60');
const proof60 = session('m60').proof_key;
withWord('v-m60', 10);
stored.set('candidate-cv-docx/v-m60', new Uint8Array([80, 75, 3, 4]));
assert.ok(proof60 && stored.has(proof60));
// Final review I4: rows an older build wrote with the customer's name or email in the action text are cleaned on deletion too.
for (const text of ['Signed in to LinkedIn for Dee Gone', 'Portal viewed for c-d@example.com']) {
  sql.prepare("INSERT INTO staff_activity (actor_id, actor_email, action, subject_id, occurred_at, candidate_id) VALUES ('system', 'system', ?, 'c-d', ?, 'c-d')").run(text, at);
}
sql.prepare('INSERT INTO service_deletion_requests (candidate_id, requested_at) VALUES (?, ?)').run('c-d', at);
await call('/api/staff/application-service/deletion', { method: 'POST', headers: owner, data: { candidateId: 'c-d' } });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_cloud_sessions WHERE candidate_id = 'c-d'").get().n, 0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE id = 'c-d'").get().n, 0);
assert.ok(!stored.has(proof60), 'the proof screenshot is deleted with the customer');
assert.ok(!stored.has('candidate-cv-docx/v-m60'), 'the Word CV is deleted with the customer');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE '%c-d@example.com%' OR action LIKE '%Dee Gone%' OR details LIKE '%c-d@example.com%'").get().n, 0, 'no customer name or email is left in the audit text');


// Audit item 87: browser minutes are counted per day. No session starts with less than 3 minutes left; the 5-minute tick closes
// open sessions (never a submit in progress) once less than 1 minute is left, and their ready roles wait in Needs a person.
role('m70', 'c-a', 'Rho', 'https://jobs.rho.example/apply');
env.APPLYDESK_BROWSER_MINUTES = '2';
reset();
assert.equal(msg(await start('m70', owner, 409)), "Today's cloud browser minutes are nearly used up. Apply by hand in a normal browser, or start the session tomorrow.");
assert.equal(ops('open').length, 0, 'no browser opened');
env.APPLYDESK_BROWSER_MINUTES = '600';
await start('m70');
assert.equal(session('m70').state, 'review');
const openBefore = sql.prepare("SELECT COUNT(*) AS n FROM applydesk_cloud_sessions WHERE state IN ('running', 'paused', 'manual', 'review')").get().n;
assert.ok(openBefore >= 2, 'several sessions are open');
sql.prepare("UPDATE applydesk_cloud_sessions SET last_activity_at = ? WHERE state IN ('running', 'paused', 'manual', 'review')").run(new Date().toISOString());
await tick();
assert.equal(session('m70').state, 'review', 'with minutes left the tick leaves sessions alone');
env.APPLYDESK_BROWSER_MINUTES = '1';
await tick();
for (let i = 0; i < 12 && session('m70').state !== 'closed'; i += 1) await tick(); // a few sessions a tick (tick budget)
assert.equal(session('m70').state, 'closed');
assert.equal(session('m70').closed_reason, 'minutes cap');
assert.equal(queue('m70').state, 'needs-person', 'the ready role waits for a person');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_cloud_sessions WHERE state IN ('running', 'paused', 'manual', 'review')").get().n, 0, 'every open session is closed');
assert.ok(!contexts.has(session('m70').provider_session_id), 'and wiped');
delete env.APPLYDESK_BROWSER_MINUTES;

// Audit 17 Dec 2026: a role that already has an application, or whose job was closed, never starts a cloud session,
// even when its queue row still says Ready to apply, so nothing is sent to the employer twice.
role('m-dbl-app', 'c-a', 'Twice Co', 'https://careers.twice.example/jobs/1');
sql.prepare("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at) VALUES ('a-dbl', 'm-dbl-app', 'submitted', '', '', ?, ?)").run(at, at);
assert.equal(msg(await start('m-dbl-app', owner, 409)), 'This role already has an application recorded.');
role('m-dbl-closed', 'c-a', 'Gone Co', 'https://careers.gone.example/jobs/1');
sql.prepare("UPDATE matches SET closed_at = ? WHERE id = 'm-dbl-closed'").run(at);
assert.equal(msg(await start('m-dbl-closed', owner, 409)), 'This job was closed.');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applydesk_cloud_sessions WHERE match_id IN ('m-dbl-app', 'm-dbl-closed')").get().n, 0);

console.log('ApplyJet cloud checks passed');
