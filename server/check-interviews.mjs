import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';
import { fiveMinutes } from '../scripts/five-minutes.mjs';

// The interview of an application is said in one place (interviews.mjs): the customer's page, the calendar file, the emails and the reports name
// the same day, time and place. 1 what the messages of an employer say together; 2 the team writes and corrects it; 3 who may; 4 the calendar
// file; 5 the emails; 6 the report. Synthetic people only.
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
const env = { DB, GRADHARBOUR_ACCOUNT_SIGN_IN: 'headers', GRADHARBOUR_OWNER_EMAIL: 'owner@example.com', HIREBRIDGE_STAFF_EMAILS: 'bookings@example.com', GRADHARBOUR_ACCOUNT_ORIGIN: origin,
  MAIL: { async send() { return { messageId: 'm' }; } }, GRADHARBOUR_MAIL_FROM: 'updates@gradharbour.example' };
const person = (id) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@example.com' });
const [owner, mate, bookings, alice, bob] = ['owner', 'mate', 'bookings', 'alice', 'bob'].map(person);
let ip = 10;
async function call(path, { method = 'GET', data, headers = owner } = {}, status = 200) {
  const response = await worker.fetch(new Request(origin + path, { method, headers: { origin, ...headers, 'CF-Connecting-IP': '192.0.2.' + (ip++ % 250 + 1),
    ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined }), env);
  const text = await response.text();
  assert.equal(response.status, status, method + ' ' + path + ' ' + text.slice(0, 400));
  return /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text;
}
const write = (query, ...args) => sql.prepare(query).run(...args);
const one = (query, ...args) => sql.prepare(query).get(...args);
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString();
const day = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Europe/Dublin' });
for (const headers of [alice, bob]) await call('/api/account', { method: 'POST', headers });
await call('/api/staff/access', { method: 'PUT', data: { email: 'mate@example.com', role: 'admin', enabled: true } });
write("INSERT INTO application_permissions (candidate_id, mode, revision, cv_id, profile_json, updated_at) VALUES ('alice', 'active', 1, '', '{}', ?)", iso(-20));
write(`INSERT INTO customer_services (id, candidate_id, service, purchased_on, expires_on, note, granted_by, granted_at, updated_by, updated_at)
  VALUES ('s-1', 'alice', 'application-support', ?, ?, '', 'owner@example.com', ?, 'owner@example.com', ?)`, day(-20), day(30), iso(-20), iso(-20));
function role(id) {
  write(`INSERT INTO matches (id, candidate_id, company, role, location, url, notes, decision, created_at, decided_at) VALUES (?, 'alice', ?, 'Analyst', 'Berlin', ?, '', 'approved', ?, ?)`,
    id, 'Company ' + id, 'https://jobs.example.com/' + id, iso(-9), iso(-9));
  write("INSERT INTO applications (id, match_id, status, notes, evidence_url, created_at, updated_at, submitted_on) VALUES (?, ?, 'submitted', '', '', ?, ?, ?)", 'a-' + id, id, iso(-8), iso(-8), day(-8));
}
const page = async (id) => (await call('/api/progress', { headers: alice })).applications.find((item) => item.id === id);
const note = async (id, data, status = 201) => (await call('/api/staff/applications/a-' + id + '/updates', { method: 'POST', data }, status)).update;
const put = (id, interview, status = 200, headers = owner) => call('/api/staff/application-updates/' + id + '/interview', { method: 'PUT', headers, data: { interview } }, status);
const INTERVIEW = ['start', 'end', 'timeZone', 'format', 'location', 'link', 'with', 'state'];
// The day and time in Berlin for a moment, as somebody would type it.
const typed = { state: 'confirmed', day: day(6), time: '14:30', minutes: 45, timeZone: 'Europe/Berlin', format: 'Video call', location: '', link: 'https://meet.example.com/a', with: 'Ms Example, Head of Data' };

// ---------- 1. and 2. What the messages say, and the team that writes it ----------
role('r1');
const invite = await note('r1', { category: 'interview', sender: 'hr@company.example', subject: 'Interview with us', receivedOn: day(-3) });
assert.ok(!('interview' in invite), 'no time yet');
assert.equal((await page('r1')).interview, undefined, 'no time is no interview on the page, and none is made up');
assert.equal((await page('r1')).stage, 'interview');
const saved = await put(invite.id, typed);
assert.deepEqual(saved.update.interview, typed, 'the form gets back what was typed');
assert.deepEqual(Object.keys(saved.interview), INTERVIEW);
const shown = (await page('r1')).interview;
assert.deepEqual(shown, saved.interview, 'the page says what the team saved');
const berlin = (moment) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(new Date(moment));
assert.deepEqual([berlin(shown.start), Date.parse(shown.end) - Date.parse(shown.start)], [day(6) + ' 14:30', 45 * 60000], 'half past two in Berlin, whatever the clock here says');
// A second message of the employer moves it: the newest message that names a time counts, and it has a name of its own.
const moved = await note('r1', { category: 'info', subject: 'New time', receivedOn: day(-2), interview: { ...typed, state: 'moved', day: day(8), minutes: '' } });
assert.equal(moved.label, 'Interview time changed');
assert.deepEqual([moved.interview.minutes, moved.interview.day], [null, day(8)]);
let now = (await page('r1')).interview;
assert.deepEqual([berlin(now.start), now.end, now.state], [day(8) + ' 14:30', null, 'moved'], 'how long it takes is not known, so it is not said');
// Cancelled by a message without a time: the time that was known stays, and it no longer stands.
const off = await note('r1', { category: 'info', subject: 'Cancelled', receivedOn: day(-1), interview: { state: 'cancelled' } });
now = (await page('r1')).interview;
assert.deepEqual([berlin(now.start), now.state], [day(8) + ' 14:30', 'cancelled']);
// A new invitation without a time: the old one is over, and the new one has none yet.
const again = await note('r1', { category: 'interview', subject: 'Let us try again', receivedOn: day(0) });
assert.equal((await page('r1')).interview, undefined);
await put(again.id, { ...typed, day: day(12) });
assert.deepEqual([(await page('r1')).interview.state, berlin((await page('r1')).interview.start)], ['confirmed', day(12) + ' 14:30']);
// Taken off the messages again, one by one: what the others say comes back.
await put(again.id, null);
assert.equal((await page('r1')).interview, undefined);
await call('/api/staff/application-updates/' + again.id, { method: 'DELETE' }, 204);
await call('/api/staff/application-updates/' + off.id, { method: 'DELETE' }, 204);
assert.equal((await page('r1')).interview.state, 'moved');
// The team's own page of the customer has the interview, and each message with what the form needs.
const team = (await call('/api/staff/candidates/alice/progress')).applications.find((item) => item.id === 'r1');
assert.deepEqual(team.interview, (await page('r1')).interview);
assert.deepEqual(team.updates.map((item) => item.interview?.day), [day(8), day(6)]);
// The older mailbox reader: its messages are read by the same rule, and one that somebody wrote down the same day comes after them.
role('r2');
write("INSERT INTO delegated_work (id, candidate_id, vacancy_key, vacancy_json, state, reason, permission_revision, next_at) VALUES ('r2', 'alice', 'k', '{}', 'submitted', '', 1, ?)", iso(1));
const old = { start: iso(4), end: iso(4.02), timeZone: 'Europe/Dublin', format: 'Phone', location: '', link: '', deadline: null };
const mail = (id, category, days, meeting) => write("INSERT INTO job_mail_events (work_id, provider_id, category, received_at, subject, meeting_json) VALUES ('r2', ?, ?, ?, 'Interview', ?)", id, category, iso(days), meeting && JSON.stringify(meeting));
mail('p1', 'interview', -2, old);
// The team put the status back: what the reader took for an invitation was none, on the page and in the calendar.
assert.equal((await page('r2')).interview, undefined);
await call('/api/application-service/r2/interview.ics', { headers: alice }, 404);
write("UPDATE applications SET status = 'interview', first_interview_at = ? WHERE id = 'a-r2'", iso(-2));
assert.match(await call('/api/application-service/r2/interview.ics', { headers: alice }), /DTSTART:/);
assert.deepEqual([(await page('r2')).interview.start, (await page('r2')).interview.state], [old.start, 'confirmed']);
mail('p2', 'interview-cancelled', -1, null);
assert.deepEqual([(await page('r2')).interview.start, (await page('r2')).interview.state, (await page('r2')).interview.cancelled], [old.start, 'cancelled', true]);
await note('r2', { category: 'interview', receivedOn: day(-1), interview: { ...typed, day: day(9) } });
assert.equal(berlin((await page('r2')).interview.start), day(9) + ' 14:30');

// Every wrong answer is said in words, and nothing is saved.
const kept = one('SELECT meeting_json AS text FROM application_updates WHERE id = ?', invite.id).text;
for (const [bad, words] of [[{ ...typed, day: '' }, /day of the interview/], [{ ...typed, day: '2026-02-30' }, /day of the interview/], [{ ...typed, day: '2099-01-05' }, /day of the interview/], [{ ...typed, time: '25:00' }, /such as 14:30/],
  [{ ...typed, timeZone: 'Mars/Base' }, /time zone/], [{ ...typed, minutes: 2 }, /5 to 720/], [{ ...typed, minutes: 'an hour' }, /5 to 720/], [{ ...typed, link: 'http://meet.example.com' }, /HTTPS/],
  [{ ...typed, state: 'maybe' }, /confirmed, moved or cancelled/], [{ ...typed, with: 'x'.repeat(201) }, /200 characters/], ['tomorrow', /day, time and time zone/], [{ state: 'moved' }, /day of the interview/]]) {
  assert.match((await put(invite.id, bad, 422)).error, words, JSON.stringify(bad).slice(0, 80));
}
await call('/api/staff/application-updates/' + invite.id + '/interview', { method: 'PUT', data: {} }, 422);
await call('/api/staff/application-updates/nobody/interview', { method: 'PUT', data: { interview: null } }, 404);
await call('/api/staff/application-updates/' + invite.id + '/interview', {}, 405);
assert.equal(one('SELECT meeting_json AS text FROM application_updates WHERE id = ?', invite.id).text, kept);
const refusal = await note('r1', { category: 'rejection', receivedOn: day(-4) });
await put(refusal.id, typed, 422);
await note('r1', { category: 'offer', receivedOn: day(-4), interview: typed }, 422);
await call('/api/staff/application-updates/' + refusal.id, { method: 'DELETE' }, 204);
// The hour that does not exist when the clocks go forward.
const spring = (() => { for (let n = 1; n < 400; n += 1) { const date = new Date(Date.now() + n * 86400000); if (date.getUTCMonth() === 2 && date.getUTCDay() === 0 && date.getUTCDate() > 24) return date.toISOString().slice(0, 10); } return null; })();
assert.match((await put(invite.id, { ...typed, day: spring, time: '01:30', timeZone: 'Europe/Dublin' }, 422)).error, /clocks change/);
// A customer with many applications: hundreds of newer receipts do not push an interview off the page. The calendar file never lost it.
role('r6');
await note('r6', { category: 'interview', receivedOn: day(-6), interview: typed });
const receipts = sql.prepare(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, received_at, added_by, created_at) VALUES (?, 'a-r2', 'alice', 'team', 'received', ?, 'owner@example.com', ?)`);
for (let n = 0; n < 600; n += 1) receipts.run('receipt-' + n, iso(0), iso(0));
assert.equal((await page('r6')).interview?.start, saved.interview.start);
write("DELETE FROM application_updates WHERE id LIKE 'receipt-%'");
console.log('Passed the interview: the newest message that names a time, moved, cancelled and called off, written and corrected by the team, wrong answers in words.');

// ---------- 3. Who may, and what the log keeps ----------
await put(invite.id, { ...typed, time: '15:00' }, 200, mate);
await put(invite.id, typed, 403, bookings);
await put(invite.id, typed, 403, alice);
const log = sql.prepare("SELECT action, actor_email AS who, candidate_id AS customer, details FROM staff_activity WHERE action LIKE 'Employer update interview%' ORDER BY id").all();
assert.deepEqual([log[0].action, log[0].who, log[0].customer, JSON.parse(log[0].details).state], ['Employer update interview saved', 'owner@example.com', 'alice', 'confirmed']);
assert.ok(log.some((row) => row.action === 'Employer update interview removed') && log.at(-1).who === 'mate@example.com');
const count = () => one("SELECT COUNT(*) AS n FROM staff_activity WHERE action LIKE 'Employer update interview%'").n;
const before = count();
await put(invite.id, { ...typed, time: '15:00' }, 200, mate);
assert.equal(count(), before, 'the same interview again is no change');
// Two people have the form open. The second one to save is told, and nothing of the first one is lost.
{
  const stands = () => JSON.parse(one('SELECT meeting_json AS text FROM application_updates WHERE id = ?', invite.id).text).start;
  const form = async (data, status, headers) => call('/api/staff/application-updates/' + invite.id + '/interview', { method: 'PUT', headers, data }, status);
  const was = (await put(invite.id, { ...typed, time: '15:00' })).update.interview;
  await form({ interview: { ...typed, time: '16:00' }, was }, 200, mate);
  const kept = stands();
  assert.match((await form({ interview: { ...typed, time: '17:00' }, was }, 409, owner)).error, /^A teammate just changed this interview/);
  await form({ interview: null, was }, 409, owner);
  assert.equal(stands(), kept);
  await form({ interview: { ...typed, time: '15:00' }, was: { ...was, time: '16:00' } }, 200, owner);
}
const news = async () => (await call('/api/changes', { headers: alice })).id;
const number = await news();
await put(invite.id, { ...typed, time: '15:15' });
assert.notEqual(await news(), number, 'the open page of the customer hears of it');
console.log('Passed the rights and the log: owner and admins write it, and each change is a line that moves the customer’s page.');

// ---------- 4. The calendar file ----------
const file = await call('/api/application-service/r1/interview.ics', { headers: alice });
assert.match(file, /^DTSTART:\d{8}T\d{6}Z\r?$/m);
assert.equal(file.match(/DTSTART:(\S+)/)[1], (await page('r1')).interview.start.replaceAll(/[-:]/g, '').replace('.000Z', 'Z'));
const text = (ics) => ics.replaceAll('\r\n ', '');
assert.match(text(file), /SUMMARY:Interview for Analyst at Company r1/);
assert.match(text(file), /With: Ms Example\\, Head of Data/);
assert.match(text(file), /LOCATION:https:\/\/meet\.example\.com\/a/);
const sequence = (ics) => Number(ics.match(/SEQUENCE:(\d+)/)[1]);
await put(moved.id, { ...typed, state: 'moved', day: day(9) });
const corrected = await call('/api/application-service/r1/interview.ics', { headers: alice });
assert.ok(sequence(corrected) >= sequence(file) && corrected.match(/DTSTART:(\S+)/)[1] > file.match(/DTSTART:(\S+)/)[1] && corrected.match(/UID:.*/)[0] === file.match(/UID:.*/)[0],
  'a calendar takes the corrected time in place of the old one');
// DTSTAMP is the moment the file was made, as the standard asks. A message that was deleted and written again gives a newer entry, not an older one.
assert.ok(Math.abs(Date.parse(file.match(/DTSTAMP:(\S+)/)[1].replace(/^(....)(..)(..)T(..)(..)(..)Z$/, '$1-$2-$3T$4:$5:$6Z')) - Date.now()) < 60000);
role('r7');
const wrong = await note('r7', { category: 'interview', receivedOn: day(-1), interview: typed });
await put(wrong.id, { ...typed, time: '15:00' });
const older = sequence(await call('/api/application-service/r7/interview.ics', { headers: alice }));
await call('/api/staff/application-updates/' + wrong.id, { method: 'DELETE' }, 204);
await note('r7', { category: 'interview', receivedOn: day(-1), interview: { ...typed, time: '16:00' } });
assert.ok(sequence(await call('/api/application-service/r7/interview.ics', { headers: alice })) >= older, 'a calendar leaves an entry with a lower number out');
await put(moved.id, { ...typed, state: 'cancelled', day: '', time: '' });
assert.match(await call('/api/application-service/r1/interview.ics', { headers: alice }), /METHOD:CANCEL[\s\S]+STATUS:CANCELLED/);
await call('/api/application-service/r1/interview.ics', { headers: bob }, 404);
role('r3');
await note('r3', { category: 'interview', receivedOn: day(-1) });
await call('/api/application-service/r3/interview.ics', { headers: alice }, 404);
console.log('Passed the calendar file: the same time as the page, corrected in place, cancelled, and for its customer only.');

// ---------- 5. The emails ----------
async function tick() {
  const waits = [];
  await worker.scheduled(fiveMinutes(), env, { waitUntil: (promise) => waits.push(promise) });
  await Promise.all(waits);
}
const drafts = (id) => sql.prepare("SELECT id, state, subject, body FROM mail_drafts WHERE source_key LIKE 'update:' || ? || '%' ORDER BY created_at, rowid").all(id);
role('r4');
const first = await note('r4', { category: 'interview', receivedOn: day(-1), interview: typed });
await tick();
const spoken = new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Berlin', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(saved.interview.start)).replace(',', '');
assert.deepEqual([drafts(first.id).length, drafts(first.id)[0].subject], [1, 'Interview invitation: Analyst at Company r4']);
assert.ok(drafts(first.id)[0].body.includes('Interview: ' + spoken + ', 14:30 to 15:15 (Berlin time)\nFormat: Video call\nLink: https://meet.example.com/a\nWith: Ms Example, Head of Data'), drafts(first.id)[0].body);
// Corrected before anybody sent it: the same email with the new time, not two.
await put(first.id, { ...typed, time: '16:00' });
assert.equal(drafts(first.id).length, 1);
assert.match(drafts(first.id)[0].body, /16:00 to 16:45/);
// Sent, and then the employer moves it on the same message: another email waits, about the change.
write("UPDATE mail_drafts SET state = 'sent', sent_at = ? WHERE id = ?", iso(0), drafts(first.id)[0].id);
await put(first.id, { ...typed, state: 'moved', time: '17:00' });
assert.deepEqual(drafts(first.id).map((row) => [row.state, row.subject]), [['sent', 'Interview invitation: Analyst at Company r4'], ['draft', 'Interview time changed: Analyst at Company r4']]);
// Both can be sent: the second one is about a message that is still there.
const waiting = async () => (await call('/api/staff/mail-drafts')).drafts;
assert.equal((await waiting()).find((row) => row.id === drafts(first.id)[1].id).blocked, null);
await put(first.id, { state: 'cancelled' });
assert.deepEqual(drafts(first.id).map((row) => row.subject), ['Interview invitation: Analyst at Company r4', 'Interview cancelled: Analyst at Company r4']);
assert.doesNotMatch(drafts(first.id)[1].body, /17:00|calendar|help you prepare/);
await tick();
assert.equal(drafts(first.id).length, 2, 'the run every five minutes adds nothing to it');
// A message that was wrong takes its waiting email with it.
await call('/api/staff/application-updates/' + first.id, { method: 'DELETE' }, 204);
assert.deepEqual(drafts(first.id).map((row) => row.state), ['sent']);
// The employer moves it in another message before anybody sent the first email. That one names a time that is over, so it cannot be sent.
role('r8');
const early = await note('r8', { category: 'interview', receivedOn: day(-1), interview: typed });
await tick();
const newer = await note('r8', { category: 'info', receivedOn: day(0), interview: { ...typed, state: 'moved', time: '18:00' } });
await tick();
assert.deepEqual((await waiting()).filter((row) => / r8$/.test(row.subject)).map((row) => [row.subject, row.blocked, row.body.match(/, (\d\d:\d\d) to/)[1]]),
  [['Interview time changed: Analyst at Company r8', null, '18:00'], ['Interview invitation: Analyst at Company r8', 'This is out of date. Discard it.', '14:30']]);
await call('/api/staff/mail-drafts/' + drafts(early.id)[0].id, { method: 'POST', data: { action: 'send' } }, 409);
await call('/api/staff/mail-drafts/' + drafts(newer.id)[0].id, { method: 'POST', data: { action: 'send' } });
// Written down after it took place: no email congratulates on it or offers it for the calendar.
role('r9');
const past = await note('r9', { category: 'interview', receivedOn: day(-20) });
write('UPDATE application_updates SET created_at = ? WHERE id = ?', iso(-20), past.id);
await put(past.id, { ...typed, day: day(-10) });
assert.deepEqual(drafts(past.id), []);
console.log('Passed the emails: the time of the page, written again when it is corrected, and a new one after a change.');

// ---------- 6. The report ----------
role('r5');
await note('r5', { category: 'interview', receivedOn: day(-1), interview: { ...typed, timeZone: 'Europe/Dublin' } });
const report = await call('/api/report/weekly', { headers: alice });
assert.match(report, new RegExp('Your interview for Analyst at Company r5 is on [A-Z][a-z]+ \\d+ [A-Z][a-z]+ \\d{4}, 14:30 \\(Irish time\\)'));
assert.doesNotMatch(report, /Company r1 is on/, 'a cancelled interview is no next step');
console.log('Passed the report: the interviews to come are among the next steps.');

// ---------- 7. The lists of the team ----------
// The calendar, the report on the interviews of a time and the queue of open invitations name the day and time of the customer's page, also when a
// teammate wrote it down and the status of the application was never changed (25 Dec 2026: they read the older mailbox reader only).
role('r10');
const lists = async (from = day(0), to = day(30)) => {
  const [calendar, report, queue] = [await call('/api/staff/calendar?from=' + from + '&to=' + to), await call('/api/staff/reporting?from=' + from + '&to=' + to), await call('/api/staff/application-service')];
  const start = (rows) => rows.find((row) => row.company === 'Company r10')?.startsAt;
  assert.equal(report.scheduledInterviews, calendar.interviews.length);
  return [start(calendar.interviews), start(queue.interviews)];
};
const typed10 = { ...typed, timeZone: 'America/New_York' };
const told = await note('r10', { category: 'interview', receivedOn: day(-1), interview: typed10 });
const its = async () => (await page('r10')).interview?.start;
assert.deepEqual(await lists(), [await its(), await its()]);
assert.deepEqual((await call('/api/staff/calendar?from=' + day(0) + '&to=' + day(30))).interviews.filter((row) => row.company === 'Company r10').map((row) => [row.id, row.candidateId, row.role]), [['a-r10', 'alice', 'Analyst']]);
// Corrected: everywhere at once, and the old day is empty.
await put(told.id, { ...typed10, day: day(9) });
assert.deepEqual(await lists(), [await its(), await its()]);
assert.equal((await lists(day(5), day(7)))[0], undefined);
// Cancelled, or refused after it: gone from both.
await put(told.id, { state: 'cancelled' });
assert.deepEqual(await lists(), [undefined, undefined]);
await put(told.id, typed10);
const no = await note('r10', { category: 'rejection', receivedOn: day(0) });
assert.deepEqual(await lists(), [undefined, undefined]);
await call('/api/staff/application-updates/' + no.id, { method: 'DELETE' }, 204);
// Over: still in the calendar of its day, no longer an open invitation.
await put(told.id, { ...typed10, day: day(-3) });
assert.deepEqual(await lists(day(-5), day(0)), [await its(), undefined]);
console.log('Passed the lists of the team: calendar, reporting and open invitations say what the customer reads.');
