import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

// Task 16: application answers on the customer form (phone, city, visa, notice, pay, education ...) and the per-customer
// details checklist (customer and staff views, Ask the customer to update, account-access consent, LinkedIn items).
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
const mails = [];
const codeMailBox = []; // the 'Sign-in code needed' emails (Task 14) are kept apart so the older counts of customer emails stay as they were
let mailFail = false;
const env = { DB, BUCKET: { put() {}, get() { return null; }, delete() {} }, MAIL: { async send(message) { if (mailFail) throw new Error('mail down'); (/^Sign-in code needed/.test(message.subject) ? codeMailBox : mails).push(message); return { messageId: 'm' }; } },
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
const msg = (result) => result.error ?? result.message;
const SERVICE = '/api/application-service';
function customer(id, { permission = false } = {}) {
  sql.prepare('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)').run(id, id + '@example.com', at);
  sql.prepare('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 10, ?)').run(id, 'cv-' + id, 'cv.pdf', at);
  sql.prepare(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'owner@example.com', ?, 'owner@example.com', ?)`).run('svc-' + id, id, day(-1), day(30), at, at);
  if (permission) sql.prepare("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES (?, 'active', 1, ?, ?, ?)")
    .run(id, 'cv-' + id, JSON.stringify({ name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin' }), at);
  return id;
}
const base = { name: 'Riya Test', roles: 'Data Analyst', locations: 'Dublin', workRight: 'Stamp 1G until 2027', facts: 'MSc Data Analytics, 2026',
  experience: 'Two years of analytics work', skills: 'SQL, Python', sponsorship: 'no', authorised: 'yes', mail: 'each' };
const answers = { phone: '+353 85 000 0000', city: 'Dublin', visaType: 'stamp-1g', visaExpiry: day(200), noticePeriod: '2-weeks', startDate: '',
  expectedPay: '42000', minimumPay: '35000', currentTitle: '', currentEmployer: '', educationLevel: 'master', educationSubject: 'Data Analytics',
  educationSchool: 'University College Dublin', educationYear: '2026', languages: [{ language: 'English', level: 'native' }], relocate: 'no', drivingLicence: 'yes',
  portfolio: 'https://example.com/riya', diversity: 'prefer-not' };
const revision = (id) => sql.prepare('SELECT revision FROM application_permissions WHERE candidate_id = ?').get(id)?.revision ?? 0;
const stored = (id) => JSON.parse(sql.prepare('SELECT profile_json FROM application_permissions WHERE candidate_id = ?').get(id).profile_json);
const save = (id, extra = {}, status = 200, remove = []) => {
  const data = { ...base, ...answers, ...extra, revision: revision(id), cvId: 'cv-' + id, mode: 'active', consent: 'gradharbour-delegated-v1', confirmed: true, apply: true, tailor: true };
  for (const key of remove) delete data[key];
  return call(SERVICE, { method: 'PUT', headers: person(id), data }, status);
};
const mine = (id) => call('/api/me/details-checklist', { headers: person(id) });
const item = (list, key) => list.items.find((entry) => entry.key === key);

// ---------- 1. Every new field is validated (422) ----------
const v = customer('c-val');
for (const [label, bad] of [['bad visa type', { visaType: 'tourist' }], ['expiry missing for stamp-1g', { visaType: 'stamp-1g', visaExpiry: '' }],
  ['expiry missing for critical skills', { visaType: 'critical-skills', visaExpiry: '' }], ['bad expiry date', { visaExpiry: '31/12/2027' }],
  ['expected pay below minimum', { expectedPay: '30000', minimumPay: '35000' }], ['expected pay zero', { expectedPay: '0' }], ['expected pay too big', { expectedPay: '10000001' }],
  ['bad phone letters', { phone: 'call me' }], ['phone too short', { phone: '12345' }], ['phone too long', { phone: '+' + '1'.repeat(21) }],
  ['year before 1960', { educationYear: '1959' }], ['year after 2035', { educationYear: '2036' }], ['bad education level', { educationLevel: 'kindergarten' }],
  ['bad notice period', { noticePeriod: 'tomorrow' }], ['bad start date', { startDate: 'soon' }], ['bad relocate', { relocate: 'maybe' }],
  ['bad driving licence', { drivingLicence: 'maybe' }], ['http portfolio', { portfolio: 'http://example.com' }], ['bad diversity', { diversity: 'tell-all' }],
  ['bad language level', { languages: [{ language: 'French', level: 'D9' }] }], ['too many languages', { languages: Array.from({ length: 11 }, (_, i) => ({ language: 'L' + i, level: 'B1' })) }],
  ['language without a name', { languages: [{ language: '', level: 'B1' }] }], ['city too long', { city: 'x'.repeat(81) }]]) {
  await save('c-val', bad, 422);
}
assert.equal(revision('c-val'), 0, 'nothing was saved by a bad answer');
// Stamp 4 and EU/EEA/UK need no end date.
await save('c-val', { visaType: 'stamp-4', visaExpiry: '' });
assert.equal(stored('c-val').visaType, 'stamp-4');
await save('c-val', { visaType: 'eu-eea-uk', visaExpiry: '' });

// ---------- 2. The saved service profile carries every field, visaExpiry included ----------
const riya = customer('c-riya');
await save('c-riya');
const profile = stored('c-riya');
for (const key of ['phone', 'city', 'visaType', 'visaExpiry', 'noticePeriod', 'startDate', 'expectedPay', 'currentTitle', 'currentEmployer', 'educationLevel',
  'educationSubject', 'educationSchool', 'educationYear', 'languages', 'relocate', 'drivingLicence', 'portfolio', 'diversity']) assert.ok(key in profile, key + ' is in profile_json');
assert.deepEqual([profile.visaType, profile.visaExpiry, profile.expectedPay, profile.educationYear, profile.portfolio], ['stamp-1g', day(200), 42000, 2026, 'https://example.com/riya']);
assert.deepEqual(profile.languages, [{ language: 'English', level: 'native' }]);
// The draft carries them too, before the customer confirms.
const draftUser = customer('c-draft');
await call(SERVICE + '/draft', { method: 'PUT', headers: person('c-draft'), data: { ...base, ...answers, previous: '' } });
assert.equal(JSON.parse(sql.prepare('SELECT profile_json FROM onboarding_drafts WHERE candidate_id = ?').get('c-draft').profile_json).phone, '+353 85 000 0000');

// ---------- 3. The details checklist ----------
let list = await mine('c-riya');
assert.deepEqual([...new Set(list.items.map((entry) => entry.group))], ['Contact', 'Right to work', 'Job wanted', 'Background', 'Links', 'Extras', 'Consents']);
for (const entry of list.items) assert.deepEqual(Object.keys(entry).filter((k) => ['key', 'label', 'group', 'status', 'why'].includes(k)).sort(), ['group', 'key', 'label', 'status', 'why']);
assert.equal(item(list, 'phone').status, 'done');
assert.equal(item(list, 'visa-type').status, 'done');
assert.equal(item(list, 'start-date').status, 'missing', 'an optional answer left blank is missing');
assert.equal(item(list, 'current-title').status, 'missing');
assert.equal(item(list, 'job-email').status, 'missing');
assert.equal(list.complete, true, 'every required answer is in and fresh');
assert.ok(list.required > 10);
assert.ok(list.updatedAt);
// Missing: a customer who has not answered anything new.
customer('c-bare', { permission: true });
const bare = await mine('c-bare');
for (const key of ['phone', 'city', 'visa-type', 'notice-period', 'expected-pay', 'education-level', 'education-subject', 'education-school', 'education-year']) assert.equal(item(bare, key).status, 'missing', key);
assert.equal(item(bare, 'roles').status, 'done');
assert.equal(bare.complete, false);
// Update an answer: the item turns done and the revision goes up by one.
const beforeRevision = revision('c-bare');
await save('c-bare', { ...answers });
assert.equal(revision('c-bare'), beforeRevision + 1);
assert.equal(item(await mine('c-bare'), 'phone').status, 'done');
// Only this customer's own list; strangers get nothing.
await call('/api/me/details-checklist', {}, 401);
await call('/api/me/details-checklist', { method: 'POST', headers: person('c-bare'), data: {} }, 405);

// Out of date rules.
await save('c-riya', { visaExpiry: day(20) });
let stale = await mine('c-riya');
assert.equal(item(stale, 'visa-expiry').status, 'out-of-date');
assert.match(item(stale, 'visa-expiry').why, /30 days/);
await save('c-riya', { visaExpiry: day(-2) });
assert.equal(item(await mine('c-riya'), 'visa-expiry').status, 'out-of-date');
await save('c-riya', { visaExpiry: day(200), startDate: day(-3) });
stale = await mine('c-riya');
assert.equal(item(stale, 'visa-expiry').status, 'done');
assert.equal(item(stale, 'start-date').status, 'out-of-date');
assert.match(item(stale, 'start-date').why, /past/);
sql.prepare("UPDATE candidate_cvs SET created_at = ? WHERE candidate_id = 'c-riya'").run(new Date(Date.now() - 200 * 86400000).toISOString());
stale = await mine('c-riya');
assert.equal(item(stale, 'cv').status, 'out-of-date');
assert.match(item(stale, 'cv').why, /180 days/);
sql.prepare("UPDATE candidate_cvs SET created_at = ? WHERE candidate_id = 'c-riya'").run(at);
assert.equal(item(await mine('c-riya'), 'cv').status, 'done');
sql.prepare("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.jobWantedAt', ?) WHERE candidate_id = 'c-riya'").run(new Date(Date.now() - 130 * 86400000).toISOString());
stale = await mine('c-riya');
assert.deepEqual([item(stale, 'roles').status, item(stale, 'locations').status], ['out-of-date', 'out-of-date']);
assert.match(item(stale, 'roles').why, /120 days/);
await save('c-riya', { startDate: '' });
assert.equal(item(await mine('c-riya'), 'roles').status, 'done', 'saving the form again confirms them');

// The staff view is the same list; bookings staff cannot read it.
const STAFF = '/api/staff/candidates/c-riya/details-checklist';
await call(STAFF, { headers: bookings }, 403);
await call(STAFF, { headers: person('stranger') }, 403);
await call('/api/staff/candidates/nobody/details-checklist', { headers: admin }, 404);
const staffList = await call(STAFF, { headers: admin });
assert.deepEqual(staffList.items.map((entry) => [entry.key, entry.status]), (await mine('c-riya')).items.map((entry) => [entry.key, entry.status]));

// ---------- 4. Ask the customer to update ----------
const ask = (id = 'c-bare', headers = admin, status = 200) => call('/api/staff/candidates/' + id + '/details-checklist/ask', { method: 'POST', headers, data: {} }, status);
sql.prepare("UPDATE application_permissions SET profile_json = json_remove(profile_json, '$.phone', '$.educationYear') WHERE candidate_id = 'c-bare'").run();
mails.length = 0;
await ask('c-bare', bookings, 403);
const asked = await ask();
assert.equal(asked.sent, true);
assert.equal(mails.length, 1);
assert.equal(mails[0].to, 'c-bare@example.com');
assert.match(mails[0].text, /Phone/);
assert.match(mails[0].text, /Year finished/);
assert.doesNotMatch(mails[0].text, /City or county/, 'only the open items are listed');
assert.doesNotMatch(mails[0].text, /Job email added to LinkedIn/, 'staff-only items are not in the customer email');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE candidate_id = 'c-bare' AND message LIKE '%update%'").get().n, 1, 'a dashboard notice');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Asked the customer to update%' AND subject_id = 'c-bare'").get().n, 1);
const again = await ask();
assert.equal(again.already, true);
assert.equal(mails.length, 1, 'once a day');
// Nothing open: nothing to ask.
sql.prepare("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.phone', '+353850000000', '$.educationYear', 2026) WHERE candidate_id = 'c-bare'").run();
sql.prepare("DELETE FROM automation_state WHERE key LIKE 'details-ask:%'").run();
assert.equal(msg(await ask('c-riya', admin, 409)), 'Nothing is missing or out of date.');
assert.equal(mails.length, 1);

// ---------- 5. Required answers gate Start; the permission end date does too ----------
const AUTOPILOT = (id) => '/api/staff/candidates/' + id + '/autopilot';
customer('c-gate', { permission: true });
let view = await call(AUTOPILOT('c-gate'), { headers: admin });
assert.equal(view.autopilot.state, 'no-facts');
assert.ok(view.autopilot.missing.some((text) => /Application answers/.test(text)));
const refused = await call(AUTOPILOT('c-gate'), { method: 'PUT', headers: admin, data: { action: 'start', version: 0 } }, 409);
assert.match(msg(refused), /Application answers/);
await save('c-gate');
view = await call(AUTOPILOT('c-gate'), { headers: admin });
assert.deepEqual([view.autopilot.state, view.autopilot.missing], ['ready', []]);
// The expiry saved on the form is what the Task 17 gate reads from application_permissions.profile_json.
await save('c-gate', { visaExpiry: day(-1) });
assert.equal(stored('c-gate').visaExpiry, day(-1));
const expired = await call(AUTOPILOT('c-gate'), { method: 'PUT', headers: admin, data: { action: 'start', version: 0 } }, 409);
assert.match(msg(expired), /permission to work has expired/);
await save('c-gate', { visaExpiry: day(300) });
assert.equal((await call(AUTOPILOT('c-gate'), { method: 'PUT', headers: admin, data: { action: 'start', version: 0 } })).autopilot.state, 'running');

// ---------- 6. Consent to use the customer's LinkedIn or Indeed account ----------
const ACCESS = '/api/me/applydesk/account-access';
const SETTINGS = '/api/staff/applydesk/settings';
let settings = await call(SETTINGS, { headers: admin });
assert.equal(settings.settings.accountAccessLive, false);
list = await mine('c-gate');
assert.equal(list.accountAccess.live, false);
assert.equal(item(list, 'account-access'), undefined, 'hidden while the wording is not live');
// Final review I1: no wording about the team signing in or deciding shows while both switches are off.
for (const key of ['job-email-linkedin', 'indeed-job-email', 'linkedin-forwarded', 'team-decides']) assert.equal(item(list, key), undefined, key + ' is hidden while its switch is off');
assert.ok(!JSON.stringify(list.items).match(/sign in|sign-in|team decides|approve roles/i), 'no account-access or team-decides wording');
assert.equal(msg(await call(ACCESS, { method: 'POST', headers: person('c-gate'), data: { allow: true } }, 409)), 'The new public wording is not live yet.');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM automation_state WHERE key LIKE 'account-access:%'").get().n, 0);
// A role on a job board is blocked for take and move without the consent, whether or not the wording is live.
let seq = 0;
function boardRole(candidateId, state = 'ready-to-apply') {
  const id = 'jb' + (++seq);
  sql.prepare("INSERT INTO matches (id, candidate_id, company, role, location, url, notes, created_at) VALUES (?, ?, 'Acme', 'Analyst', 'Dublin', ?, '', ?)").run(id, candidateId, 'https://example.com/' + id, at);
  sql.prepare("INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES (?, ?, ?, 'tailored.pdf', 10, ?)").run('v-' + id, candidateId, id, at);
  sql.prepare("UPDATE matches SET review_cv_id = ?, decision = 'approved' WHERE id = ?").run('v-' + id, id);
  sql.prepare("INSERT INTO applydesk_queue (match_id, candidate_id, state, route, state_at, updated_at) VALUES (?, ?, ?, 'job-board', ?, ?)").run(id, candidateId, state, at, at);
  sql.prepare("INSERT OR REPLACE INTO automation_state (key, value, updated_at) VALUES (?, 'check', ?)").run('applydesk-open:' + id, at); // Task 18: the posting was checked open
  return id;
}
const NO_ACCESS = 'The customer has not allowed the team to use their LinkedIn or Indeed account.';
const board = boardRole('c-gate');
assert.equal(msg(await call('/api/staff/apply-queue/' + board + '/take', { method: 'POST', headers: admin, data: {} }, 409)), NO_ACCESS);
assert.equal((await call('/api/staff/apply-queue', { headers: admin })).items.find((entry) => entry.matchId === board).blocked, NO_ACCESS);
await call('/api/staff/apply-queue/' + board + '/move', { method: 'POST', headers: admin, data: { to: 'applied' } }, 409);
// The owner makes the wording live (admins cannot); the checkbox appears and the consent can be given.
await call(SETTINGS, { method: 'PUT', headers: admin, data: { owner: null, teamDecidesLive: false, parallel: 4, accountAccessLive: true } }, 403);
const version = (await call(SETTINGS, { headers: owner })).version;
settings = await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: false, parallel: 4, accountAccessLive: true, version } });
assert.equal(settings.settings.accountAccessLive, true);
{ const change = JSON.parse(sql.prepare("SELECT details FROM staff_activity WHERE action = 'Changed Apply Desk settings' ORDER BY id DESC LIMIT 1").get().details);
  assert.deepEqual([change.before.accountAccessLive, change.after.accountAccessLive], [false, true], 'accountAccessLive before and after are audited'); }
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: false, parallel: 4, accountAccessLive: 'yes' } }, 422);
list = await mine('c-gate');
assert.deepEqual([list.accountAccess.live, list.accountAccess.granted], [true, false]);
assert.equal(item(list, 'account-access').status, 'missing');
assert.match(list.accountAccess.text, /extra checks/);
await call(ACCESS, { headers: person('c-gate') }, 405);
await call(ACCESS, { method: 'POST', headers: person('c-gate'), data: { allow: 'yes' } }, 422);
await call(ACCESS, { method: 'POST', headers: person('c-gate'), data: { allow: true } });
assert.equal(item(await mine('c-gate'), 'account-access').status, 'done');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE '%gradharbour-account-access-v1%' AND subject_id = 'c-gate'").get().n, 1, 'audited');
await call(ACCESS, { method: 'POST', headers: person('c-gate'), data: { allow: true } });
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE '%gradharbour-account-access-v1%' AND subject_id = 'c-gate'").get().n, 1, 'giving it twice is one record');
const taken = await call('/api/staff/apply-queue/' + board + '/take', { method: 'POST', headers: admin, data: {} });
assert.equal(taken.item.takenBy, 'akshay@example.com');
// One click withdraws it, audited; the next action on a job-board role is refused again.
await call(ACCESS, { method: 'POST', headers: person('c-gate'), data: { allow: false } });
assert.equal(item(await mine('c-gate'), 'account-access').status, 'missing');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Customer withdrew%account-access%' AND subject_id = 'c-gate'").get().n, 1);
assert.equal(msg(await call('/api/staff/apply-queue/' + board + '/move', { method: 'POST', headers: admin, data: { to: 'applied' } }, 409)), NO_ACCESS);
// Roles on other routes are not affected.
sql.prepare("UPDATE applydesk_queue SET route = 'https://example.com/apply' WHERE match_id = ?").run(board);
await call('/api/staff/apply-queue/' + board + '/move', { method: 'POST', headers: admin, data: { to: 'applied', confirmation: 'REF-555666' } });

// ---------- 7. LinkedIn and Indeed items ----------
const TICK = '/api/staff/candidates/c-riya/details-checklist/tick';
await call(TICK, { method: 'POST', headers: bookings, data: { item: 'job-email-linkedin', done: true } }, 403);
await call(TICK, { method: 'POST', headers: person('c-riya'), data: { item: 'job-email-linkedin', done: true } }, 403);
await call(TICK, { method: 'POST', headers: admin, data: { item: 'phone', done: true } }, 422);
assert.equal(item(await mine('c-riya'), 'job-email-linkedin').status, 'missing');
await call(TICK, { method: 'POST', headers: admin, data: { item: 'job-email-linkedin', done: true } });
list = await mine('c-riya');
assert.equal(item(list, 'job-email-linkedin').status, 'done');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Marked%job email added to LinkedIn%' AND subject_id = 'c-riya' AND actor_email = 'akshay@example.com'").get().n, 1);
await call(TICK, { method: 'POST', headers: admin, data: { item: 'job-email-linkedin', done: false } });
assert.equal(item(await mine('c-riya'), 'job-email-linkedin').status, 'missing');
// The customer ticks the Indeed one and the forwarding one; the customer cannot tick the staff one.
const ME_TICK = '/api/me/details-checklist/tick';
await call(ME_TICK, { method: 'POST', headers: person('c-riya'), data: { item: 'job-email-linkedin', done: true } }, 422);
await call(ME_TICK, { method: 'POST', headers: person('c-riya'), data: { item: 'indeed-job-email', done: true } });
list = await mine('c-riya');
assert.equal(item(list, 'indeed-job-email').status, 'done');
assert.equal(item(list, 'linkedin-forwarded').status, 'missing');
const completeBefore = list.complete;
await call(ME_TICK, { method: 'POST', headers: person('c-riya'), data: { item: 'linkedin-forwarded', done: true } });
assert.equal(item(await mine('c-riya'), 'linkedin-forwarded').status, 'done');
await call(ME_TICK, { method: 'POST', headers: person('c-riya'), data: { item: 'linkedin-forwarded', done: false } });
assert.equal((await mine('c-riya')).complete, completeBefore, 'the forwarding item never blocks');
assert.equal(item(await mine('c-riya'), 'linkedin-forwarded').status, 'missing');

// ---------- 8. The team-decides item is done only once the customer has confirmed ----------
customer('c-team', { permission: true });
await save('c-team');
assert.equal(item(await mine('c-team'), 'team-decides'), undefined, 'hidden while teamDecidesLive is off');
const settingsNow = await call(SETTINGS, { headers: owner });
await call(SETTINGS, { method: 'PUT', headers: owner, data: { owner: null, teamDecidesLive: true, parallel: 4, accountAccessLive: true, version: settingsNow.version } });
await call(AUTOPILOT('c-team'), { method: 'PUT', headers: admin, data: { action: 'team-on', version: 0, channel: 'call', note: 'Agreed on the phone' } });
list = await mine('c-team');
assert.equal(item(list, 'team-decides').status, 'missing');
assert.match(item(list, 'team-decides').why, /confirm/i);
await call('/api/me/applydesk/confirm-team', { method: 'POST', headers: person('c-team'), data: {} });
assert.equal(item(await mine('c-team'), 'team-decides').status, 'done');

// ---------- 9. Staff form labels ----------
const file = await call('/api/staff/candidates/c-riya/application-service', { headers: admin });
assert.equal(file.permission.profile.phone, '+353 85 000 0000');
const shown = Object.fromEntries((await call('/api/staff/candidates/c-riya', { headers: admin })).candidate.service.answers);
assert.deepEqual([shown['Phone'], shown['Visa or residence status'], shown['Notice period'], shown['Expected salary (EUR per year)'], shown['Highest education'],
  shown['Languages and level'], shown['Willing to relocate']], ['+353 85 000 0000', 'Stamp 1G', '2 weeks', '€42,000', 'Master\'s degree', 'English (native)', 'No']);
assert.equal(shown['Diversity questions'], undefined, 'the default answer is not listed');

// ---------- 10. Review fixes: staff setup keeps the customer's answers; closing a job-board role needs no consent; stale expiry ignored ----------
const STAFF_SETUP = '/api/staff/candidates/c-riya/application-service';
const staffBase = { channel: 'whatsapp-call', note: '', ...base, mail: 'each' };
await call(STAFF_SETUP, { method: 'PUT', headers: admin, data: { mode: 'draft', previous: '', ...staffBase } });
const keptDraft = JSON.parse(sql.prepare('SELECT profile_json FROM onboarding_drafts WHERE candidate_id = ?').get('c-riya').profile_json);
assert.deepEqual([keptDraft.phone, keptDraft.visaType, keptDraft.visaExpiry, keptDraft.expectedPay], ['+353 85 000 0000', 'stamp-1g', day(200), 42000], 'staff draft keeps the answers');
const jobWanted = stored('c-riya').jobWantedAt;
await call(STAFF_SETUP, { method: 'PUT', headers: admin, data: { mode: 'active', revision: revision('c-riya'), cvId: 'cv-c-riya', consent: 'gradharbour-delegated-v1', confirmed: true, apply: true, tailor: true, ...staffBase } });
const keptActive = stored('c-riya');
assert.deepEqual([keptActive.phone, keptActive.visaType, keptActive.visaExpiry, keptActive.educationYear, keptActive.languages.length], ['+353 85 000 0000', 'stamp-1g', day(200), 2026, 1], 'staff turn-on keeps the answers');
assert.ok(jobWanted);
// Consent withdrawn: staff can still close or hand back a job-board role (only take and applied need it).
const stuck = boardRole('c-gate');
sql.prepare("UPDATE applydesk_queue SET state = 'needs-person', reason = 'sign-in' WHERE match_id = ?").run(stuck);
sql.prepare("UPDATE applydesk_queue SET route = 'job-board' WHERE match_id = ?").run(stuck);
await call('/api/staff/apply-queue/' + stuck + '/move', { method: 'POST', headers: admin, data: { to: 'applied' } }, 409);
await call('/api/staff/apply-queue/' + stuck + '/move', { method: 'POST', headers: owner, data: { to: 'closed' } });
assert.equal(sql.prepare('SELECT state FROM applydesk_queue WHERE match_id = ?').get(stuck).state, 'closed', 'closed without consent');
// A stale permission date is not kept for Stamp 4 / EU.
const staleOne = customer('c-stale');
await save('c-stale', { visaType: 'stamp-4', visaExpiry: day(-30) });
assert.equal(stored('c-stale').visaExpiry, '', 'expiry ignored for stamp 4');
console.log('application answers ok');
