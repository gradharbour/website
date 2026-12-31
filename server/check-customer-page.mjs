import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

// What the customer's dashboard gets from the server and may change (customer-dashboard.mjs). Deepak, 23 Dec 2026: "not all features
// will be provided to the customer dashboard, only which are important and mandatory; most access and features remain with our backend
// team only" and "no approval taken from customer".
// 1 GET /api/progress: the roles we applied for and the ones in preparation, and nothing of how the team works; 2 stopping a role;
// 3 GET and PUT /api/me/details: one form, saved part by part; 4 the addresses the old page used are gone; 5 the team sets the weekly goal;
// 6 the team sees the same page and changes nothing. Synthetic people only.
const sql = new DatabaseSync(':memory:');
sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/', import.meta.url);
for (const name of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name, migrations), 'utf8'));
let calls = 0; // database calls, as Cloudflare counts them: one batch is one call
class Statement {
  constructor(query, args = []) { this.query = query; this.args = args; }
  bind(...args) {
    const indexed = [];
    const query = this.query.replace(/\?(\d+)/g, (_, index) => { indexed.push(args[Number(index) - 1]); return '?'; });
    return new Statement(query, indexed.length ? indexed : args);
  }
  first() { calls += 1; return sql.prepare(this.query).get(...this.args) || null; }
  read() {
    const prepared = sql.prepare(this.query);
    if (prepared.columns().length) return { success: true, results: prepared.all(...this.args) };
    return { success: true, results: [], meta: prepared.run(...this.args) };
  }
  all() { calls += 1; return this.read(); }
  run() { return this.all(); }
}
const DB = { prepare: (query) => new Statement(query), batch(queries) {
  calls += 1;
  sql.exec('BEGIN');
  try { const result = queries.map((query) => query.read()); sql.exec('COMMIT'); return result; }
  catch (error) { sql.exec('ROLLBACK'); throw error; }
} };
const mails = [];
const files = new Map();
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', MAIL: { async send(message) { mails.push(message); return { messageId: 'm' }; } },
  BUCKET: { async put(key, value) { files.set(key, value); }, async get(key) { return files.has(key) ? { body: files.get(key), async arrayBuffer() { return files.get(key); } } : null; }, async delete(key) { files.delete(key); } },
  GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', GRADHARBOUR_RETIRED_OPERATOR_EMAILS: 'retired@example.com' };
const origin = 'https://gradharbour.example';
const person = (id, email = id + '@example.com') => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const owner = person('owner');
const admin = person('akshay');
let ip = 10;
async function call(path, { method = 'GET', data, body, headers = {} } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : body }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return text && /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
for (const id of ['owner', 'akshay']) await call('/api/account', { method: 'POST', headers: person(id) });
await call('/api/staff/access', { method: 'PUT', headers: owner, data: { email: 'akshay@example.com', role: 'admin', enabled: true } });

const DAY = 86400000;
const NOW = Date.now(); // one moment for all of them, so two things "2 days ago" happened together
const iso = (days) => new Date(NOW + days * DAY).toISOString();
const day = (days) => iso(days).slice(0, 10);
const msg = (result) => result.error ?? result.message;
const one = (query, ...args) => sql.prepare(query).get(...args);
const write = (query, ...args) => sql.prepare(query).run(...args);
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
function customer(id, { cv = false, service = true } = {}) {
  write('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', id, id + '@example.com', iso(-40));
  if (cv) write('INSERT INTO candidate_cvs (candidate_id, id, filename, bytes, created_at) VALUES (?, ?, ?, 10, ?)', id, 'cv-' + id, 'cv.pdf', iso(-40));
  if (service) write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
    VALUES (?, ?, 'application-support', ?, ?, 'TEAM-SERVICE-NOTE', 'owner@example.com', ?, 'owner@example.com', ?)`, 'svc-' + id, id, day(-20), day(30), iso(-20), iso(-20));
  return id;
}

// ---------- 1. Overview and Jobs: GET /api/progress ----------
customer('home', { cv: true });
write('INSERT INTO candidate_search_preferences (candidate_id, weekly_goal) VALUES (?, 12)', 'home');
write(`INSERT INTO service_deliverables (candidate_id, service, status, note, updated_by, updated_at, score, score_before, detail_json)
  VALUES ('home', 'linkedin', 'delivered', 'Your new headline is live.', 'akshay@example.com', ?, 82, 54, ?)`, iso(-3), JSON.stringify({ parts: [{ id: 'headline', label: 'Headline', max: 10, before: 4, after: 9 }] }));
// A role of this customer. cv: a tailored CV is ready; queue: its place in the Apply queue; sent: { status, days, … } adds the application.
function role(id, { who = 'home', decision = 'pending', cv = false, queue = null, note = null, sent = null, made = -9, closed = null, withdrawn = null, fields = {} } = {}) {
  write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, decided_at, created_at, closed_at, closed_reason, withdrawn_at, decline_reason)
    VALUES (?, ?, ?, ?, 'Dublin', ?, 'TEAM-NOTE about this role', ?, ?, ?, ?, ?, ?, ?)`, id, who, 'Company ' + id, 'Role ' + id, 'https://jobs.example.com/' + id,
  decision, decision === 'pending' ? null : iso(made + 1), iso(made), closed === null ? null : iso(closed), closed === null ? null : 'TEAM-REASON', withdrawn === null ? null : iso(withdrawn),
  decision === 'declined' && withdrawn === null ? 'level' : null);
  if (cv) {
    write(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at, ats_score, ats_kind, ats_missing_json, ats_detail_json)
      VALUES (?, ?, ?, 'TEAM-FILENAME.pdf', 10, ?, 88, 'ats-hound', '["TEAM-MISSING"]', '{"grade":"TEAM-GRADE"}')`, 'v-' + id, who, id, iso(made + 1));
    write('UPDATE matches SET review_cv_id = ? WHERE id = ?', 'v-' + id, id);
  }
  if (queue) write('INSERT INTO applydesk_queue (match_id, candidate_id, state, note, state_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, who, queue, note, iso(made + 1), iso(made + 1));
  if (sent) {
    write(`INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, cv_version_id, submitted_on, first_interview_at, follow_up_on, cover_letter)
      VALUES (?, ?, 'submitted', 'TEAM-NOTE on the application', ?, ?, ?, ?, ?, ?, ?, 1)`, sent.id || 'a-' + id, id, sent.proof || '', iso(sent.days), iso(sent.days),
    cv ? 'v-' + id : null, day(sent.days), sent.interview ? iso(sent.interview) : null, day(3));
    if (sent.status) write('UPDATE applications SET status = ?, updated_at = ? WHERE id = ?', sent.status, iso(sent.interview ?? sent.days + 1), sent.id || 'a-' + id);
  }
  return id;
}
function engine(id, state, { who = 'home', cover = null } = {}) {
  write(`INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at, cover_text, delivery_day, sent_at)
    VALUES (?, ?, ?, ?, ?, 'TEAM-REASON', 1, ?, ?, ?, ?)`, id, who, 'key-' + id, JSON.stringify({ company: 'Company ' + id, role: 'Role ' + id, url: 'https://jobs.example.com/' + id, required: ['SQL'] }), state, iso(1), cover, day(-5), iso(-5));
}
const mailEvent = (id, provider, category, days, meeting) => write(`INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject, meeting_json)
  VALUES (?, ?, ?, ?, 'Subject of the email', ?)`, id, provider, category, iso(days), meeting ? JSON.stringify(meeting) : null);
const meeting = { start: iso(4), end: iso(4.05), timeZone: 'Europe/Dublin', format: 'Video call', location: '', link: 'https://meet.example.com/x', deadline: null };

role('r-interview', { decision: 'approved', cv: true, queue: 'applied', sent: { days: -8, status: 'interview', proof: 'https://jobs.example.com/proof', interview: -2 } });
write(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, sender, subject, received_at, added_by, created_at)
  VALUES ('u-1', 'a-r-interview', 'home', 'email', 'received', 'jobs@company.example', 'We got your application', ?, 'agent:TEAM-AGENT', ?), ('u-2', 'a-r-interview', 'home', 'email', 'interview', 'jobs@company.example', 'Interview with us', ?, 'agent:TEAM-AGENT', ?)`, iso(-7), iso(-7), iso(-2), iso(-2));
role('r-emailed', { decision: 'approved', cv: false });
engine('r-emailed', 'emailed', { cover: 'Dear team, …' });
role('r-engine', { decision: 'approved', cv: true, sent: { id: 'r-engine', days: -6, status: 'interview', interview: -1 } });
engine('r-engine', 'submitted', { cover: 'Dear team, …' });
mailEvent('r-engine', 'p1', 'interview', -3, meeting);
mailEvent('r-engine', 'p2', 'interview-cancelled', -1, null);
role('r-self', { decision: 'approved', sent: { days: -4 } });
write("INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk-self-applied:r-self', '1', ?)", iso(-4));
role('r-rejected', { decision: 'approved', cv: true, sent: { days: -30, status: 'rejected' }, made: -32 });
role('r-ready', { cv: true, queue: 'ready-to-decide' });
role('r-approved', { decision: 'approved', cv: true, queue: 'ready-to-apply' });
role('r-stopped', { decision: 'declined', cv: true, queue: 'closed', withdrawn: -2 });
role('r-closed', { decision: 'approved', cv: true, closed: -3 });
const hidden = [role('h-no-cv', { queue: 'ready-to-decide' }), role('h-declined', { decision: 'declined', cv: true }), role('h-duplicate', { cv: true, queue: 'closed', note: 'Dropped: duplicate' }),
  role('h-closed-long-ago', { decision: 'approved', cv: true, closed: -20, made: -30 }), role('h-closed-no-cv', { closed: -3 }), role('h-stopped-long-ago', { decision: 'declined', cv: true, withdrawn: -20, made: -30 })];

calls = 0;
const home = await call('/api/progress', { headers: person('home') });
assert.ok(calls <= 14, 'the page is read in a few database calls: ' + calls);
assert.deepEqual(Object.keys(home).sort(), ['applications', 'deliverables', 'goal', 'permission', 'services', 'sessions', 'week']);
// The work on a CV or LinkedIn profile shows when it is begun or when a service of now includes it. Not four lines "Not started" for everybody.
assert.deepEqual(home.deliverables.map((item) => item.service), ['linkedin'], 'Application Support alone includes no separate CV, letter or interview work');
const roles = new Map(home.applications.map((item) => [item.id, item]));
assert.deepEqual([...roles.keys()].sort(), ['r-approved', 'r-closed', 'r-emailed', 'r-engine', 'r-interview', 'r-ready', 'r-rejected', 'r-self', 'r-stopped']);
for (const id of hidden) assert.ok(!roles.has(id), id + ' stays with the team');
const stages = Object.fromEntries([...roles].map(([id, item]) => [id, item.stage]));
assert.deepEqual(stages, { 'r-approved': 'approved', 'r-closed': 'closed', 'r-emailed': 'submitted', 'r-engine': 'interview', 'r-interview': 'interview',
  'r-ready': 'shortlisted', 'r-rejected': 'rejected', 'r-self': 'submitted', 'r-stopped': 'declined' });
const BASE = ['company', 'id', 'location', 'role', 'stage', 'timeline', 'url'];
const extra = (id) => Object.keys(roles.get(id)).filter((key) => !BASE.includes(key)).sort();
for (const item of home.applications) for (const key of BASE) assert.ok(key in item, item.id + ' has ' + key);
assert.deepEqual(extra('r-interview'), ['cvId', 'proofUrl']);
assert.deepEqual(extra('r-emailed'), ['cover', 'unconfirmed']);
assert.deepEqual(extra('r-engine'), ['cover', 'cvId', 'interview', 'prep']);
assert.deepEqual(extra('r-self'), ['appliedBy']);
assert.deepEqual([extra('r-ready'), extra('r-approved'), extra('r-closed')], [[], [], []], 'a role in preparation shows the job only: the CV stays with the team until it is sent');
assert.deepEqual(extra('r-stopped'), ['stoppedByCustomer']);
assert.equal(roles.get('r-interview').cvId, 'v-r-interview');
// Every message of the employer is a step with its kind, who sent it and its subject, and nothing else of it.
{
  const told = roles.get('r-interview').timeline.filter((step) => step.kind);
  assert.deepEqual(told.at(-1), { stage: 'interview', date: told.at(-1).date, note: 'Interview invitation', kind: 'interview', sender: 'jobs@company.example', subject: 'Interview with us' });
  const step = Object.keys(Object.assign({}, ...home.applications.flatMap((item) => item.timeline))).sort();
  assert.deepEqual(step.filter((key) => !['date', 'kind', 'note', 'sender', 'stage', 'subject'].includes(key)), [], 'a step holds nothing more');
}
assert.deepEqual(roles.get('r-engine').interview, { start: meeting.start, end: meeting.end, timeZone: 'Europe/Dublin', format: 'Video call', location: '', link: 'https://meet.example.com/x', with: '', state: 'cancelled', cancelled: true },
  'the time comes from the newest email that has one, and the newest email says whether it is still on');
assert.equal(roles.get('r-self').appliedBy, 'customer');
for (const item of home.applications) assert.ok(!item.timeline.some((step) => step.stage === 'approved'), 'the decision of the team is no step of the customer');
assert.deepEqual(roles.get('r-interview').timeline.map((step) => step.stage), ['shortlisted', 'submitted', 'submitted', 'interview', 'interview'], 'an invitation is the interview step, whoever wrote it down');
assert.deepEqual([home.goal, home.permission], [12, { end: null, daysLeft: null }]);
assert.ok(Date.parse(home.week.start) < Date.now() && Date.parse(home.week.end) > Date.now());
assert.deepEqual(home.services.map((item) => [item.service, item.state, item.daysLeft > 25]), [['application-support', 'active', true]]);
const linkedin = home.deliverables.find((item) => item.service === 'linkedin');
assert.deepEqual([linkedin.status, linkedin.score, linkedin.scoreBefore, linkedin.note], ['delivered', 82, 54, 'Your new headline is live.']);
assert.ok(!('detail' in linkedin), 'the points of each part stay with the team');
assert.doesNotMatch(JSON.stringify(home), /TEAM-|ats|score":88|fit|followUp|notes|filename|missing|declineReason/i, 'nothing of how the team works is in the answer');
// The team's own answer still has all of it.
const team = await call('/api/staff/candidates/home/progress', { headers: admin });
assert.equal(team.applications.length, 15);
assert.deepEqual([team.applications.find((item) => item.id === 'r-interview').atsScore, team.applications.find((item) => item.id === 'r-interview').notes], [88, 'TEAM-NOTE on the application']);
// Nobody else's roles, and an account with nothing gets an empty page.
customer('empty', { service: false });
const nothing = await call('/api/progress', { headers: person('empty') });
assert.deepEqual([nothing.applications, nothing.sessions, nothing.services, nothing.goal], [[], [], [], null]);
console.log('Passed Overview and Jobs: 9 of 15 roles, and no score, note, file name or reason of the team.');

// ---------- 1b. What the page says about an answer, a letter and a CV is what is stored about the application ----------
{
  customer('proof', { cv: true });
  customer('other');
  const mine = (id, fields = {}) => role(id, { who: 'proof', decision: 'approved', cv: true, sent: { days: -8 }, ...fields });
  const update = (id, category, days = -2) => write(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at)
    VALUES (?, ?, 'proof', 'email', ?, ?, 'agent:x', ?)`, 'up-' + id + category, 'a-' + id, category, iso(days), iso(days));
  const letter = (id, text, flag) => { write('UPDATE application_cv_versions SET cover_letter_text = ? WHERE id = ?', text, 'v-' + id); write('UPDATE applications SET cover_letter = ? WHERE match_id = ?', flag, id); };
  const formLetter = (id, state) => {
    write(`INSERT INTO applydesk_cloud_sessions (id, match_id, candidate_id, context_id, state, started_by, last_activity_at, created_at, updated_at) VALUES (?, ?, 'proof', ?, ?, 'owner@example.com', ?, ?, ?)`,
      's-' + id, id, 'context-' + id, state, iso(-8), iso(-8), iso(-8));
    write("INSERT INTO applydesk_form_entries (id, session_id, match_id, candidate_id, step, field, kind, value, created_at) VALUES (?, ?, ?, 'proof', 0, 'Cover letter', 'cover-letter', 'Dear', ?)", 'e-' + id, 's-' + id, id, iso(-8));
  };
  // Nobody changed the status of these: only the message of the employer is on record.
  for (const [id, category] of [['p-interview', 'interview'], ['p-offer', 'offer'], ['p-assessment', 'assessment'], ['p-refused', 'rejection'], ['p-received', 'received']]) update(mine(id), category);
  // The engine read an offer in the mailbox, and the team put the status back: it was no offer.
  mine('p-mistake', { sent: { days: -8, id: 'p-mistake' } });
  engine('p-mistake', 'submitted', { who: 'proof' });
  mailEvent('p-mistake', 'p9', 'offer', -3);
  // The same with an interview and an offer, and later the employer said no: what the team took back does not come back.
  for (const kind of ['interview', 'offer']) {
    const id = mine('p-mistake-' + kind, { sent: { days: -8, id: 'p-mistake-' + kind } });
    engine(id, 'submitted', { who: 'proof' });
    mailEvent(id, 'p-' + kind, kind, -4);
    for (const [status, days] of [[kind, -3.9], ['submitted', -3], ['rejected', -1]]) write('UPDATE applications SET status = ?, updated_at = ? WHERE id = ?', status, iso(days), id);
  }
  // An interview the team noted, which the employer cancelled, and then a no: there was one, its date stays.
  mine('p-cancelled', { sent: { days: -8, id: 'p-cancelled', interview: -5, status: 'interview' } });
  for (const [status, days] of [['submitted', -3], ['rejected', -1]]) write("UPDATE applications SET status = ?, updated_at = ? WHERE id = 'p-cancelled'", status, iso(days));
  // Letters: ticked as sent; ticked as not sent; unknown; typed into a form that was sent, and into one that was not.
  for (const id of ['l-sent', 'l-not', 'l-unknown', 'l-form', 'l-open']) mine(id);
  letter('l-sent', 'Dear team of l-sent', 1); letter('l-not', 'Dear nobody', 0); letter('l-unknown', 'Dear maybe', null); letter('l-form', 'Dear form', null); letter('l-open', 'Dear open form', null);
  formLetter('l-form', 'done'); formLetter('l-open', 'closed');
  // The engine wrote a letter, and the team then sent the application by hand without one.
  mine('l-engine'); engine('l-engine', 'action', { who: 'proof', cover: 'Dear engine' }); letter('l-engine', null, 0);
  // CVs: a newer one was made after the application; the application has none stored, with a tailored one waiting beside it.
  mine('c-newer');
  write(`INSERT INTO application_cv_versions (id, candidate_id, match_id, filename, bytes, created_at) VALUES ('v-newer', 'proof', 'c-newer', 'n.pdf', 10, ?)`, iso(-1));
  write("UPDATE matches SET review_cv_id = 'v-newer' WHERE id = 'c-newer'");
  mine('c-none');
  write("UPDATE applications SET cv_version_id = NULL WHERE match_id = 'c-none'");
  mine('c-self');
  write("INSERT INTO automation_state (key, value, updated_at) VALUES ('applydesk-self-applied:c-self', '1', ?)", iso(-4));
  letter('c-self', 'Dear self', null); formLetter('c-self', 'done');

  const list = async (headers) => new Map((await call('/api/progress', { headers })).applications.map((item) => [item.id, item]));
  const page = await list(person('proof'));
  const says = (id) => [page.get(id).stage, page.get(id).timeline.at(-1).stage];
  assert.deepEqual(['p-interview', 'p-offer', 'p-assessment', 'p-refused', 'p-received', 'p-mistake'].map(says),
    [['interview', 'interview'], ['offer', 'offer'], ['reply', 'reply'], ['reply', 'reply'], ['submitted', 'submitted'], ['reply', 'reply']]);
  assert.deepEqual(page.get('p-cancelled').timeline.map((step) => step.stage), ['shortlisted', 'submitted', 'interview', 'rejected']);
  for (const kind of ['interview', 'offer']) assert.deepEqual(page.get('p-mistake-' + kind).timeline.map((step) => step.stage), ['shortlisted', 'submitted', 'reply', 'rejected'], 'a wrong ' + kind + ' that the team took back, before a no');
  // The history says "Employer replied" then, not "Offer": the words of a step come from its note (stepText, dist/customer-job.js).
  for (const id of ['p-mistake', 'p-mistake-interview', 'p-mistake-offer']) assert.deepEqual(page.get(id).timeline.filter((step) => step.stage === 'reply').map((step) => step.note), [undefined], 'the wrong word is not told: ' + id);
  assert.deepEqual([...page.values()].filter((item) => item.cover).map((item) => item.id).sort(), ['l-form', 'l-sent'], 'a letter shows only when it is known that it was sent');
  for (const id of page.keys()) {
    const text = await call('/api/application-service/' + id + '/cover', { headers: person('proof') }, page.get(id).cover ? 200 : 404);
    if (page.get(id).cover) assert.equal(text, { 'l-form': 'Dear form', 'l-sent': 'Dear team of l-sent' }[id], 'the page and the file follow one rule');
    await call('/api/application-service/' + id + '/cover', { headers: person('other') }, 404);
  }
  assert.deepEqual(['c-newer', 'c-none', 'c-self'].map((id) => page.get(id).cvId), ['v-c-newer', undefined, 'v-c-self'], 'the CV stored with the application, or none at all');
  const seen = new Map((await call('/api/staff/candidates/proof/progress', { headers: admin })).applications.map((item) => [item.id, item]));
  assert.deepEqual(['c-newer', 'c-none'].map((id) => seen.get(id).cvVersionId), ['v-c-newer', null], 'the team sees the same');
  // The team never reads "not recorded" about a letter that the customer's page shows as sent: in the window and in the Pipeline.
  const pipeline = new Map((await call('/api/staff/overview?customer=proof', { headers: owner })).pipeline.map((item) => [item.id, item]));
  for (const [id, flag] of [['l-sent', 1], ['l-form', 1], ['l-not', 0], ['l-unknown', null], ['l-open', null], ['l-engine', 0], ['c-self', null]]) {
    assert.deepEqual([seen.get(id).coverLetter, pipeline.get('a-' + id).coverLetter], [flag, flag], 'the letter of ' + id);
  }
  // The interview notes name the CV of the application too, or none.
  mine('i-notes', { sent: { days: -8, id: 'i-notes', interview: -1, status: 'interview' } });
  engine('i-notes', 'submitted', { who: 'proof' });
  const notes = () => call('/api/application-service/i-notes/interview-prep', { headers: person('proof') });
  assert.match(await notes(), /CV sent for this role: https:\/\/gradharbour\.example\/api\/cv\/v-i-notes\n/);
  write("UPDATE applications SET cv_version_id = NULL WHERE id = 'i-notes'");
  assert.doesNotMatch(await notes(), /CV sent for this role|api\/cv/);
}
console.log('Passed the proof behind a role: an interview or offer from an employer is that step, and only a letter and a CV that were sent show.');

// ---------- 2. "Stop this application" ----------
const STOP = '/api/me/applications/stop';
const stop = (id, who = 'home', status = 200) => call(STOP, { method: 'POST', headers: person(who), data: { matchId: id } }, status);
const stoppedTimes = (id) => one("SELECT COUNT(*) AS n FROM staff_activity WHERE subject_id = ? AND action = 'Customer stopped the application'", id).n;
const place = (id) => one('SELECT decision, withdrawn_at, (SELECT state FROM applydesk_queue q WHERE q.match_id = m.id) AS state, (SELECT note FROM applydesk_queue q WHERE q.match_id = m.id) AS note FROM matches m WHERE id = ?', id);
write("INSERT INTO staff_tasks (id, title, status, created_by, created_at, updated_at) VALUES ('t-1', 'Finish the form', 'todo', 'system', ?, ?)", iso(-1), iso(-1));
write("UPDATE applydesk_queue SET state = 'needs-person', reason = 'captcha', task_id = 't-1' WHERE match_id = 'r-approved'");
for (const id of ['r-ready', 'r-approved']) {
  assert.deepEqual(await stop(id), { stopped: true, matchId: id });
  const row = place(id);
  assert.deepEqual([row.decision, row.state, row.note], ['declined', 'closed', 'The customer stopped this application']);
  assert.ok(row.withdrawn_at);
  assert.deepEqual(await stop(id), { stopped: true, matchId: id }, 'pressing again is no error');
  assert.equal(stoppedTimes(id), 1, 'and is not a second stop');
}
assert.equal(one("SELECT status FROM staff_tasks WHERE id = 't-1'").status, 'done', 'nobody works on it any more');
assert.equal((await call('/api/progress', { headers: person('home') })).applications.find((item) => item.id === 'r-ready').stoppedByCustomer, true);
for (const id of ['r-interview', 'r-emailed', 'r-engine']) assert.match(msg(await stop(id, 'home', 409)), /already applied/i, id + ' was sent');
assert.equal(place('r-emailed').decision, 'approved', 'a role that was emailed to the employer is not marked as stopped');
// It is on its way: the email to the employer went out, and the confirmation is not there yet.
role('r-checking', { decision: 'approved', cv: true });
engine('r-checking', 'checking');
assert.match(msg(await stop('r-checking', 'home', 409)), /already applied/i);
assert.deepEqual([place('r-checking').decision, place('r-checking').withdrawn_at], ['approved', null]);
assert.match(msg(await stop('r-closed', 'home', 409)), /already closed/i);
assert.match(msg(await stop('r-interview', 'empty', 404)), /not in your list/i);
await stop('nothing', 'home', 404);
await call(STOP, { method: 'POST', headers: person('home'), data: {} }, 422);
await call(STOP, { headers: person('home') }, 405);
// The two addresses of the page from before: a page that is still open can stop a role, and decides nothing.
role('s-1', { cv: true, queue: 'ready-to-decide' });
role('s-2', { decision: 'approved', cv: true, queue: 'waiting-customer' });
await call('/api/matches/s-1/decision', { method: 'POST', headers: person('home'), data: { decision: 'withdraw' } });
await call('/api/me/applydesk/stop', { method: 'POST', headers: person('home'), data: { matchId: 's-2' } });
assert.deepEqual([place('s-1').state, place('s-2').state], ['closed', 'closed']);
role('s-3', { cv: true, queue: 'ready-to-decide' });
for (const decision of ['approved', 'declined']) {
  assert.match(msg(await call('/api/matches/s-3/decision', { method: 'POST', headers: person('home'), data: { decision, cvVersionId: 'v-s-3' } }, 409)), /our team decides/i);
}
assert.equal(place('s-3').decision, 'pending');
// A closed team account may still stop its own role, and change nothing else.
write('INSERT INTO candidates (id, email, created_at) VALUES (?, ?, ?)', 'retired', 'retired@example.com', iso(-40));
role('s-4', { who: 'retired', cv: true, queue: 'ready-to-decide' });
await stop('s-4', 'retired');
assert.equal(place('s-4').state, 'closed');
await call('/api/me/details', { method: 'PUT', headers: person('retired'), data: { values: { city: 'Cork' } } }, 403);
console.log('Passed stopping a role: before it is sent, once, by its own customer.');

// ---------- 3. Details: one form, saved part by part ----------
const DETAILS = '/api/me/details';
const get = (id) => call(DETAILS, { headers: person(id) });
const put = (id, values, status = 200) => call(DETAILS, { method: 'PUT', headers: person(id), data: { values } }, status);
const permission = (id) => one('SELECT * FROM application_permissions WHERE candidate_id = ?', id);
const profile = (id, table = 'application_permissions') => JSON.parse(one(`SELECT profile_json FROM ${table} WHERE candidate_id = ?`, id)?.profile_json || 'null');
const FORM = ['name', 'phone', 'city', 'lives', 'linkedin', 'portfolio', 'country', 'more', 'visaType', 'visaExpiry', 'authorised', 'sponsorship', 'workRight', 'roles', 'locations', 'workModes', 'seniority',
  'expectedPay', 'minimumPay', 'noticePeriod', 'startDate', 'relocate', 'exclusions', 'experience', 'facts', 'skills', 'currentTitle', 'currentEmployer', 'educationLevel',
  'educationSubject', 'educationSchool', 'educationYear', 'languages', 'drivingLicence', 'diversity', 'mail'];
const contact = { name: 'Riya Test', phone: '+353 85 000 0000', city: 'Dublin', linkedin: '', portfolio: '' };
const rights = { visaType: 'stamp-1g', visaExpiry: day(200), authorised: 'yes', sponsorship: 'no', workRight: '' };
const job = { roles: 'Data Analyst, BI Analyst', locations: 'Dublin, Cork', workModes: 'Remote, Hybrid', seniority: 'entry', expectedPay: 42000, minimumPay: 38000, noticePeriod: '2-weeks',
  startDate: '', relocate: 'yes', exclusions: '' };
const background = { experience: 'Two years of analytics work.', facts: 'Analyst at Example Ltd, 2024 to 2026', skills: 'SQL, Python', currentTitle: 'Analyst', currentEmployer: 'Example Ltd',
  educationLevel: 'master', educationSubject: 'Data Analytics', educationSchool: 'University College Dublin', educationYear: 2026, languages: [{ language: 'Hindi', level: 'native' }] };

customer('new1');
const fresh = await get('new1');
assert.deepEqual(Object.keys(fresh).sort(), ['answers', 'complete', 'cv', 'deletion', 'goesOn', 'items', 'mailbox', 'open', 'served', 'service', 'tips', 'visaMax']);
assert.deepEqual([fresh.cv, fresh.complete, fresh.deletion, fresh.service], [null, false, false, { mode: null, revision: 0, updatedAt: null, setBy: null }]);
assert.deepEqual(fresh.mailbox, { available: false, address: null, connected: false });
assert.match(fresh.visaMax, /^20\d\d-\d\d-\d\d$/);
assert.deepEqual([...new Set(fresh.items.map((item) => item.group))], ['Contact', 'Right to work', 'Job wanted', 'Experience and education', 'More answers', 'CV', 'Job email']);
assert.deepEqual(fresh.items.filter((item) => item.required && item.status === 'missing').map((item) => item.key), ['name', 'phone', 'city', 'visa-type', 'authorised', 'sponsorship', 'roles', 'locations',
  'expected-pay', 'notice-period', 'experience', 'facts', 'education-level', 'education-subject', 'education-school', 'education-year', 'cv'], 'what is needed, in the order of the page');
// Part by part: nothing is on before everything is there.
const first = await put('new1', contact);
assert.deepEqual([first.answers.name, first.answers.phone, first.service.mode], ['Riya Test', '+353 85 000 0000', null]);
assert.deepEqual(first, await get('new1'), 'the answer to a save is the page as it is now');
assert.deepEqual(Object.keys(first.answers).filter((key) => !FORM.includes(key)), [], 'only the answers of the form');
assert.equal(first.items.find((item) => item.key === 'phone').status, 'done');
assert.equal(permission('new1'), undefined);
const second = await put('new1', rights);
assert.equal(second.answers.workRight, '', 'the note stays empty: we fill it from the status');
assert.match(profile('new1', 'onboarding_drafts').workRight, /^Stamp 1G, valid until \d{1,2} \w+ 20\d\d$/, 'the form of an employer still gets a full sentence');
await put('new1', job);
const third = await put('new1', { ...background, mail: 'digest' });
assert.deepEqual([third.service.mode, third.open, third.items.filter((item) => item.required && item.status !== 'done').map((item) => item.key)], [null, 1, ['cv']], 'only the CV is missing');
assert.equal(mails.length, 0, 'and nothing was sent');
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const upload = (id, name = 'cv.pdf') => call('/api/cv', { method: 'POST', headers: { ...person(id), 'content-type': 'application/pdf', 'x-filename': name }, body: pdf }, 201);
await upload('new1');
const on = await get('new1');
assert.deepEqual([on.service.mode, on.complete, on.cv.filename], ['active', true, 'cv.pdf'], 'the last missing piece turns applications on, whichever piece it is');
assert.equal(permission('new1').cv_id, on.cv.id);
assert.equal(one('SELECT COUNT(*) AS n FROM onboarding_drafts WHERE candidate_id = ?', 'new1').n, 0);
assert.ok(Date.now() - Date.parse(profile('new1').jobWantedAt) < 60000);
assert.deepEqual(mails.map((mail) => [mail.to, mail.subject]), [['new1@example.com', 'Your GradHarbour Application Support is on']], 'the customer is told once');
assert.equal(profile('new1').mail, 'digest');
// The other way round: the CV is there first, and the last details turn it on. One call can also carry the whole form.
customer('new2', { cv: true });
await put('new2', { ...contact, ...rights, ...job });
assert.equal((await get('new2')).service.mode, null);
assert.equal((await put('new2', background)).service.mode, 'active');
customer('new3', { cv: true });
assert.equal((await put('new3', { ...contact, ...rights, ...job, ...background })).service.mode, 'active');
// Our team brings the last piece: the same, and the log says who did it.
const whole = { ...contact, ...rights, ...job, ...background };
const log = (id, action) => sql.prepare('SELECT actor_kind AS kind, actor_email AS who, details FROM staff_activity WHERE candidate_id = ? AND action = ? ORDER BY id').all(id, action).map((row) => ({ ...row }));
customer('new4');
await put('new4', whole);
await call('/api/staff/candidates/new4/cv?channel=email', { method: 'POST', headers: { ...admin, 'content-type': 'application/pdf', 'x-filename': 'cv.pdf' }, body: pdf }, 201);
assert.equal((await get('new4')).service.mode, 'active');
assert.deepEqual(log('new4', 'Application service turned on').map((row) => [row.kind, row.who]), [['staff', 'akshay@example.com']]);
// The CV is saved even when the start fails, and "Start" on the page does it then. It is for this case only: with gaps there is nothing to start.
customer('new5');
await put('new5', whole);
const { batch: works } = DB;
DB.batch = (queries) => { if (queries.some(({ query }) => /INSERT INTO application_permissions/.test(query))) throw new Error('D1_ERROR'); return works(queries); };
const { error: quiet } = console;
console.error = () => {};
await upload('new5');
console.error = quiet;
DB.batch = works;
const waits = await get('new5');
assert.deepEqual([waits.complete, waits.open, waits.service.mode, waits.cv.filename], [true, 0, null, 'cv.pdf']);
const START = { method: 'PUT', data: { mode: 'active', resume: true, revision: 0 } };
assert.deepEqual(await call('/api/application-service', { ...START, headers: person('new5') }), { mode: 'active', revision: 1 });
assert.equal((await get('new5')).service.mode, 'active');
customer('new6', { cv: true });
await put('new6', contact);
assert.match(msg(await call('/api/application-service', { ...START, headers: person('new6') }, 409)), /Save your details first/);
// Without the service there is nothing to announce: the details are ready for the day it starts.
customer('new7', { cv: true, service: false });
mails.length = 0;
assert.equal((await put('new7', whole)).service.mode, 'active');
assert.deepEqual([mails.length, one("SELECT COUNT(*) AS n FROM service_mail WHERE candidate_id = 'new7'").n], [0, 0]);
// The log names the answers that were saved, never what they say.
assert.deepEqual(log('new1', 'Details saved').map((row) => JSON.parse(row.details).answers.length), [5, 5, 10, 11]);
assert.doesNotMatch(JSON.stringify(log('new1', 'Details saved')), /Riya|Dublin|353|Stamp|Example/);
assert.deepEqual([log('new1', 'Application service turned on').length, log('new1', 'CV uploaded').length], [1, 1]);

// What is on stays on, and a pause stays a pause: only the button starts applications again.
const SERVICE = '/api/application-service';
const mode = (id, data, status = 200) => call(SERVICE, { method: 'PUT', headers: person(id), data: { revision: permission(id)?.revision ?? 0, ...data } }, status);
const before = permission('new2').revision;
await put('new2', { city: 'Cork' });
assert.deepEqual([permission('new2').mode, permission('new2').revision, profile('new2').city, profile('new2').phone], ['active', before + 1, 'Cork', contact.phone]);
assert.equal(one('SELECT COUNT(*) AS n FROM application_permission_events WHERE candidate_id = ? AND revision = ?', 'new2', before + 1).n, 1);
for (const off of ['paused', 'withdrawn']) {
  assert.equal((await mode('new2', { mode: off })).mode, off);
  mails.length = 0;
  assert.equal((await put('new2', { city: 'Galway' })).service.mode, off, 'saving details does not start a ' + off + ' service');
  assert.deepEqual([mails.length, one("SELECT COUNT(*) AS n FROM service_mail WHERE candidate_id = 'new2' AND kind = 'service-mode' AND json_extract(payload_json, '$.mode') = 'active' AND sent_at IS NULL").n], [0, 0]);
  assert.match(msg(await mode('new2', { mode: 'active' }, 409)), /reload/i, 'the form of the old page starts nothing');
  assert.equal((await mode('new2', { mode: 'active', resume: true })).mode, 'active');
}
assert.match(msg(await mode('new2', { mode: 'paused', revision: 1 }, 409)), /reload/i);
await mode('new2', { mode: 'on' }, 422);
customer('off', { cv: true });
for (const data of [{ mode: 'paused' }, { mode: 'withdrawn' }, { mode: 'active', resume: true }]) await mode('off', data, 409);
assert.equal(permission('off'), undefined, 'there is nothing to pause or to start before the details are in');
await put('off', { ...contact, ...rights, ...job });
write("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('off', 'paused', 1, 'cv-off', ?, ?)", JSON.stringify({ name: 'Riya Test' }), iso(-1));
assert.match(msg(await mode('off', { mode: 'active', resume: true }, 409)), /under Details/, 'the gap is named with the name of the page');

// Every answer is checked, and an answer that is needed is not saved empty.
const kept = JSON.stringify(profile('new2'));
for (const [values, words] of [[{ phone: '12' }, /7 to 20 digits/], [{ phone: '' }, /Fill in: Phone\./], [{ name: ' ', city: '' }, /Fill in: Full name, City or county\./],
  [{ roles: ' , ; ' }, /Fill in: Target roles\./], [{ expectedPay: '' }, /Fill in: Expected salary/], [{ expectedPay: 30000 }, /cannot be lower/], [{ minimumPay: 99000 }, /cannot be lower/],
  [{ visaType: 'stamp-2', visaExpiry: '' }, /Fill in: Permission valid until\./], [{ visaExpiry: '2099-01-01' }, /no more than 5 years/], [{ visaType: 'green-card' }, /valid/], [{ authorised: '' }, /Fill in: /],
  [{ portfolio: 'ftp://x' }, /./], [{ linkedin: 'https://example.com/in/riya', linkedinWas: '' }, /LinkedIn/], [{ educationYear: 1800 }, /./], [{ languages: [{ language: 'Hindi', level: 'fluent' }] }, /A1 to C2/],
  [{ mail: 'sometimes' }, /./], [{ facts: 'x'.repeat(12001) }, /./]]) assert.match(msg(await put('new2', values, 422)), words, JSON.stringify(values).slice(0, 80));
for (const data of [{}, { values: null }, { values: [] }, { values: {} }, { values: { mode: 'active', dailyLimit: 20, consent: true } }]) await call(DETAILS, { method: 'PUT', headers: person('new2'), data }, 422);
assert.equal(JSON.stringify(profile('new2')), kept, 'nothing of a refused save is kept');
await call(DETAILS, { method: 'POST', headers: person('new2'), data: { values: { city: 'Cork' } } }, 405);

// Right to work: a citizen needs no date, an own note stays, and the sentence we wrote follows the status.
const citizen = await put('new2', { visaType: 'citizen', visaExpiry: day(100), workRight: '' });
assert.deepEqual([citizen.answers.visaType, citizen.answers.visaExpiry, citizen.answers.workRight, profile('new2').workRight], ['citizen', '', '', 'Citizen or permanent resident where I want to work']);
const own = await put('new2', { workRight: 'I can also work in the UK.' });
assert.deepEqual([own.answers.workRight, profile('new2').workRight], ['I can also work in the UK.', 'I can also work in the UK.']);
assert.equal((await put('new2', { visaType: 'stamp-4' })).answers.workRight, 'I can also work in the UK.', 'an own note is not replaced');
assert.equal((await put('new2', { workRight: '' })).answers.workRight, '');
assert.equal(profile('new2').workRight, 'Stamp 4');

// Answers the form no longer asks are kept: the team still uses them.
write("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.answers', 'Own car: yes', '$.industries', 'Finance', '$.dailyLimit', 7) WHERE candidate_id = 'new2'");
await put('new2', contact);
assert.deepEqual([profile('new2').answers, profile('new2').industries, profile('new2').dailyLimit], ['Own car: yes', 'Finance', 7]);
assert.doesNotMatch(JSON.stringify(await get('new2')), /Own car|dailyLimit|industries/);

// LinkedIn: country links are fine, the newest link wins, and the customer can take it away.
const link = (id) => one('SELECT linkedin_url AS url, updated_by AS by FROM candidate_links WHERE candidate_id = ?', id);
assert.equal((await put('new2', { linkedin: 'ie.linkedin.com/in/riya-test/', linkedinWas: '' })).answers.linkedin, 'https://www.linkedin.com/in/riya-test');
assert.deepEqual({ ...link('new2') }, { url: 'https://www.linkedin.com/in/riya-test', by: 'customer' });
await call('/api/staff/candidates/new2/linkedin', { method: 'PUT', headers: admin, data: { url: 'https://www.linkedin.com/in/riya-new' } });
assert.equal((await put('new2', { ...contact, linkedin: 'https://www.linkedin.com/in/riya-test', linkedinWas: 'https://www.linkedin.com/in/riya-test' })).answers.linkedin,
  'https://www.linkedin.com/in/riya-new', 'a form that was open while the team saved a newer link does not bring the old one back');
assert.equal(link('new2').by, 'akshay@example.com');
assert.equal((await put('new2', { linkedin: '', linkedinWas: 'https://www.linkedin.com/in/riya-new' })).answers.linkedin, '');
assert.equal(link('new2').url, null);

// Two parts saved at the same moment: both are kept. The customer's own progress of the team's form gets the same answers.
await Promise.all([put('new2', { city: 'Limerick' }), put('new2', { skills: 'SQL, Tableau' }), put('new2', { experience: 'Three years.' })]);
assert.deepEqual([profile('new2').city, profile('new2').skills, profile('new2').experience], ['Limerick', 'SQL, Tableau', 'Three years.']);
write("INSERT INTO onboarding_drafts (candidate_id, cv_id, profile_json, updated_at) VALUES ('new2', '', ?, ?)", JSON.stringify({ name: 'Riya Old', city: 'Cork', mail: 'each' }), iso(-1));
await put('new2', { city: 'Sligo' });
assert.deepEqual([profile('new2', 'onboarding_drafts').city, profile('new2', 'onboarding_drafts').name], ['Sligo', 'Riya Old']);
assert.equal((await get('new2')).answers.name, 'Riya Test');

// The same answers where the team, the agents and the lists read them.
write("UPDATE candidate_profiles SET employment_preferences = 'Full time' WHERE candidate_id = 'new2'");
await put('new2', { name: 'Riya Test-Kaur', ...job, educationLevel: 'bachelor' });
const account = one('SELECT * FROM candidate_profiles WHERE candidate_id = ?', 'new2');
assert.deepEqual([account.name, account.location, account.target_roles, account.skills, account.education_level, account.employment_preferences],
  ['Riya Test-Kaur', 'Dublin, Cork', 'Data Analyst, BI Analyst', 'SQL, Tableau', "Bachelor's", 'Full time']);
const wishes = () => ({ ...one('SELECT seniority, minimum_annual_pay AS pay, currency, permission_type AS type, permission_end AS until FROM candidate_search_preferences WHERE candidate_id = ?', 'new2') });
assert.deepEqual(wishes(), { seniority: 'entry', pay: 38000, currency: 'EUR', type: 'Stamp 4', until: null });
await put('new2', { ...rights, minimumPay: '' });
assert.deepEqual(wishes(), { seniority: 'entry', pay: null, currency: '', type: 'Stamp 1G', until: rights.visaExpiry });
assert.equal((await call('/api/staff/progress?customer=new2', { headers: admin })).customers[0].name, 'Riya Test-Kaur');
// Roles that were not looked at for four months: saving them again, even unchanged, says they are still right.
write("UPDATE application_permissions SET profile_json = json_set(profile_json, '$.jobWantedAt', ?) WHERE candidate_id = 'new2'", iso(-130));
assert.equal((await get('new2')).items.find((item) => item.key === 'roles').status, 'out-of-date');
assert.equal((await put('new2', { phone: '+353 85 111 1111' })).items.find((item) => item.key === 'roles').status, 'out-of-date', 'another part says nothing about the roles');
assert.equal((await put('new2', job)).items.find((item) => item.key === 'roles').status, 'done');

// Ticks, a deletion request, and another person's details.
await call('/api/me/details/tick', { method: 'POST', headers: person('new2'), data: { item: 'job-email-linkedin', done: true } }, 422);
assert.deepEqual(await call('/api/me/details/tick', { method: 'POST', headers: person('new2'), data: { item: 'linkedin-forwarded', done: true } }), await get('new2'));
assert.equal(one("SELECT COUNT(*) AS n FROM automation_state WHERE key = 'details-tick:new2:linkedin-forwarded'").n, 1);
await call('/api/application-service/deletion', { method: 'POST', headers: person('new3'), data: { confirm: true } }, 202);
assert.equal((await get('new3')).deletion, true);
assert.match(msg(await put('new3', { city: 'Cork' }, 409)), /being deleted/);
assert.equal((await get('empty')).answers.name ?? '', '', 'an account sees its own details only');
await call(DETAILS, {}, 401);
// The form on the page: the same answers in the same parts under the same names as the server's list, and what is needed there is needed here.
const html = await read('dist/dashboard.html');
const { DETAILS_FORM: LIST } = runInNewContext(`${(await read('server/details-checklist.mjs')).match(/^const DETAILS_FORM = \[[\s\S]*?^\];/m)[0]};({ DETAILS_FORM })`, {});
const shown = new Map();
for (const [, group, form] of html.matchAll(/<details class="cp-fold"[^>]* data-group="([^"]+)">([\s\S]*?)<\/form>/g)) {
  for (const [, label, small, control] of form.matchAll(/<label(?: class="[^"]*")?>([^<]+)(<small>optional<\/small>)?<((?:input|select|textarea) [^>]*)>/g)) {
    shown.set(control.match(/name="([^"]+)"/)[1], [label.trim(), group, control.includes(' required'), Boolean(small)]);
  }
}
for (const [key, label, group, needed] of LIST) if (!['languages', 'more', 'mail'].includes(key)) { // languages and further countries have rows of their own
  const field = shown.get(key);
  assert.ok(field, key + ' is on the page');
  assert.deepEqual([field[0], field[1]], [label, group], key);
  // The end date and the note depend on the status: the page asks for them when the status does.
  if (!['visaExpiry', 'workRight'].includes(key)) assert.deepEqual([field[2], field[3]], [Boolean(needed), !needed], key + ': needed or optional');
}
assert.equal(shown.size, LIST.length - 3, 'and nothing else is asked');
console.log('Passed Details: saved part by part, checked, kept, and on as soon as everything is there.');

// ---------- 4. What the old page used is gone ----------
const GONE = ['/api/overview', '/api/report', '/api/cv-versions', '/api/matches', '/api/applications', '/api/applications/a-1/history', '/api/profile', '/api/search-preferences', '/api/linkedin', '/api/services',
  '/api/deliverables', '/api/sessions', '/api/cv', '/api/me/job-accounts', '/api/me/details-checklist', '/api/application-service', '/api/application-service/draft', '/api/application-service/linkedin-copy'];
for (const path of GONE) assert.match(msg(await call(path, { headers: person('home') }, 410)), /reload this page/i, path);
for (const [path, method] of [['/api/profile', 'PUT'], ['/api/search-preferences', 'PUT'], ['/api/linkedin', 'PUT'], ['/api/application-service/draft', 'PUT'], ['/api/application-service/draft', 'DELETE'],
  ['/api/me/details-checklist/tick', 'POST'], ['/api/application-service/feedback/r-interview', 'POST']]) {
  assert.match(msg(await call(path, { method, headers: person('home'), data: { name: 'x', url: '' } }, 410)), /reload this page/i, method + ' ' + path);
}
await call('/api/nothing-here', { headers: person('home') }, 404);
// The parts of the page that stay: reports, papers of an application, messages, slots, the export.
for (const path of ['/api/me/reports', '/api/support', '/api/sessions/slots', '/api/application-service/export', '/api/application-service/r-engine/cover', '/api/application-service/r-engine/interview-prep',
  '/api/application-service/r-engine/interview.ics', '/api/application-service/mailbox']) await call(path, { headers: person('home') });
console.log('Passed the old addresses: ' + (GONE.length + 7) + ' tell an open page to reload.');

// ---------- 5. The team sets the weekly goal ----------
const goal = (weeklyGoal, status = 200, who = admin) => call('/api/staff/candidates/home/weekly-goal', { method: 'PUT', headers: who, data: { weeklyGoal } }, status);
assert.deepEqual(await goal(25), { weeklyGoal: 25 });
assert.equal((await call('/api/progress', { headers: person('home') })).goal, 25);
assert.equal((await call('/api/staff/progress?customer=home', { headers: admin })).customers[0].weeklyGoal, 25);
assert.deepEqual(await goal(null), { weeklyGoal: null });
for (const wrong of [0, 251, 2.5, '12', undefined]) await goal(wrong, 422);
await goal(10, 403, person('home'));
await call('/api/staff/candidates/nobody/weekly-goal', { method: 'PUT', headers: admin, data: { weeklyGoal: 5 } }, 404);
assert.equal(one("SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = 'home' AND action LIKE '%eekly goal%'").n, 2, 'both changes are on the timeline');
console.log('Passed the weekly goal: set by the team, shown to the customer.');

// ---------- 6. The team sees the same page and changes nothing ----------
const look = (id, path) => '/api/staff/candidates/' + id + '/view/' + path;
assert.deepEqual(await call(look('new2', 'me/details'), { headers: admin }), await get('new2'));
assert.deepEqual((await call(look('home', 'progress'), { headers: admin })).applications, (await call('/api/progress', { headers: person('home') })).applications);
await call(look('new2', 'me/details'), { method: 'PUT', headers: admin, data: { values: { city: 'Cork' } } }, 405);
await call(look('new2', 'me/applications/stop'), { method: 'POST', headers: admin, data: { matchId: 'x' } }, 405);
for (const path of ['profile', 'matches', 'applications', 'cv', 'application-service', 'application-service/export', 'search-preferences', 'me/details/tick']) await call(look('new2', path), { headers: admin }, 404);
for (const path of ['me/reports', 'support', 'sessions/slots', 'application-service/r-engine/cover']) await call(look('home', path), { headers: admin });
console.log('Passed the team view: the same two answers, read only.');
