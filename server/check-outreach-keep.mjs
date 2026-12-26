import assert from 'node:assert/strict';
import { allow, application, arrives, ask, at, call, clean, clock, contact, count, customer, day, env, go, insert, inside, iso, list, minutes, one, owner, round, settings, state, tell, write } from '../scripts/outreach-world.mjs';

// HR emails, third part (server/outreach-keep.mjs): the timeline, the line the customer reads, the download, the deletion of a customer, a person at an employer who is forgotten,
// how long everything stays, and the alerts. Synthetic people and companies only.
const TUESDAY = '2027-01-12T10:00:00.000Z';
const fresh = async () => { clean(); go(TUESDAY); await settings(); await allow(); };
const me = (id) => ({ headers: { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': id + '@gmail.com' } });
const reply = (got) => 'In-Reply-To: <' + got.id + '@mail.gmail.com>\r\n';
// Eva: one email to Acme that was answered, one to Bravo that waits. Liam: one to Acme's neighbour.
await fresh(); customer('eva'); customer('liam');
const acme = application('eva', 'Acme'); application('eva', 'Bravo'); application('liam', 'Carlow'); for (const name of ['Acme', 'Bravo', 'Carlow']) contact(name, { note: 'Met at a fair' });
await round(); write("UPDATE outreach_mails SET not_before = '2027-01-14T10:00:00.000Z' WHERE company = 'Bravo'"); const mail = (await ask('eva')).mail; await tell('eva', mail); const liams = (await ask('liam')).mail; await tell('liam', liams);
assert.equal(mail.to, 'nora@acme.ie');
minutes(60); await arrives('eva', { from: 'nora@acme.ie', text: 'Could we talk on Thursday?', headers: reply(mail) });

// ---------- 1 The timeline of the customer and of the role ----------
for (const path of ['/api/staff/candidates/eva/timeline?topic=employer', '/api/staff/candidates/eva/timeline', '/api/staff/roles/' + acme]) {
  const answer = await call(path), entries = (answer.entries || answer.timeline.entries).filter((entry) => /Nora Byrne|answered:|Outreach/.test(entry.title));
  assert.deepEqual(entries.filter((entry) => !/^Outreach round/.test(entry.title)).map((entry) => [entry.title, entry.kind]), [['Email to Nora Byrne, Acme', ''], ['They answered: interested', 'good']], path + ': each thing once, from the records');
}

// ---------- 2 What the customer reads ----------
const seen = async (id) => ({ page: (await call('/api/progress', me(id))).wroteTo, week: await call('/api/report/weekly?week=2027-01-11', me(id)) });
let eva = await seen('eva');
assert.deepEqual(eva.page, [{ company: 'Acme', role: 'Data Analyst', day: '2027-01-12' }]);
assert.match(eva.week, /We wrote to 1 employer for you/);
assert.doesNotMatch(eva.week + JSON.stringify(eva.page), /Nora|nora@|interested|ApplyJet|round|outreach/i, 'no person, no answer, no tool');
write('UPDATE outreach_mails SET by_hand = 1 WHERE id = ?', mail.id); eva = await seen('eva');
assert.equal(eva.page, undefined, 'an email sent by hand has no proof'); assert.doesNotMatch(eva.week, /We wrote to/, 'zero shows nothing');
write('UPDATE outreach_mails SET by_hand = 0 WHERE id = ?', mail.id);

// ---------- 3 The download ----------
const file = await call('/api/application-service/export', me('eva'));
assert.deepEqual(file.emailsToEmployers.map((row) => [row.company, row.email, row.byHand]), [['Acme', 'nora@acme.ie', 0]]);
assert.ok(file.emailsToEmployers[0].text.length > 40 && file.emailsToEmployers[0].sentAt);
assert.deepEqual(Object.keys(file.emailsToEmployersWords), ['bestResult', 'worksAt', 'neverWriteTo']);
assert.deepEqual([...new Set(file.activity.map((row) => row.action).filter((words) => words.startsWith('Outreach')))], ['Outreach email sent'], 'no rounds, no answers');

// ---------- 4 A customer is deleted ----------
const leave = (id, status = 200) => call('/api/staff/application-service/deletion', { data: { candidateId: id } }, status);
insert('service_deletion_requests', { candidate_id: 'eva', requested_at: at() });
write("UPDATE outreach_mails SET state = 'sending', taken_at = ?1 WHERE candidate_id = 'eva' AND company = 'Bravo' AND step = 1", at());
await leave('eva', 409); minutes(11);
count.calls = 0; await leave('eva');
assert.ok(count.calls <= 45, 'the deletion used ' + count.calls + ' calls');
const left = list('SELECT * FROM outreach_mails WHERE candidate_id IS NULL ORDER BY company');
assert.deepEqual(left.map((row) => [row.company, row.email, row.state, row.subject, row.body, row.match_id, row.gmail_id, row.answer, row.answer_text, Boolean(row.token), row.sent_at.slice(0, 10)]),
  ['Acme', 'Bravo'].map((name) => [name, 'nora@' + name.toLowerCase() + '.ie', 'sent', '', '', null, null, null, null, true, '2027-01-12']), 'of a sent email the row stays without the customer');
const choice = JSON.parse(one('SELECT choice_json AS j FROM outreach_rounds').j);
assert.deepEqual([choice.who, choice.done], [['liam'], 1]);
assert.equal(JSON.stringify(list('SELECT * FROM outreach_mails')).includes('Eva'), false);
assert.ok(one("SELECT last_mail_at AS d FROM hiring_contacts WHERE email = 'nora@acme.ie'").d, 'the 30 days of the person go on');

// ---------- 5 A person at an employer is forgotten ----------
insert('candidates', { id: 'nora', email: 'nora@carlow.ie', created_at: iso(-1) }); insert('service_deletion_requests', { candidate_id: 'nora', requested_at: at() }); await leave('nora');
assert.deepEqual(list("SELECT state, subject, body, token, why FROM outreach_mails WHERE company = 'Carlow' AND email LIKE 'deleted contact %' ORDER BY step").map((row) => [row.state, row.subject, row.body, row.token, row.why]),
  [['sent', '', '', null, null], ['stopped', '', '', null, 'They asked to be forgotten']]);
assert.equal(one("SELECT COUNT(*) AS n FROM hiring_contacts WHERE email = 'nora@carlow.ie'").n, 0);
assert.equal(one("SELECT COUNT(*) AS n FROM hiring_contact_optouts WHERE email = 'nora@carlow.ie'").n, 1);

// ---------- 6 How long it stays ----------
await fresh(); customer('eva'); customer('liam'); application('eva', 'Acme'); application('liam', 'Carlow'); contact('Acme'); contact('Carlow'); contact('Unread', { name: 'Ann Lee' }); contact('Desk', { name: '', title: null, kind: 'inbox', email: 'jobs@desk.ie' });
await round(); const sent = (await ask('eva')).mail; await tell('eva', sent);
write("UPDATE customer_services SET expires_on = ?1 WHERE candidate_id = 'liam'", day(-1));
const night = () => inside.retention(env, at());
await night();
assert.deepEqual(list("SELECT state, why FROM outreach_mails WHERE candidate_id = 'liam'").map((row) => [row.state, row.why]), [['stopped', 'The service has ended']]);
assert.equal(one('SELECT state FROM outreach_rounds').state, 'running', 'the second email still waits');
write("UPDATE outreach_mails SET state = 'stopped' WHERE step = 2"); await night();
assert.equal(one('SELECT state FROM outreach_rounds').state, 'done');
const people = () => list('SELECT company FROM hiring_contacts ORDER BY company').map((row) => row.company);
write('UPDATE hiring_contacts SET created_at = ?1, updated_at = ?1', at());
clock.at += 29 * 86400000; await night(); assert.deepEqual([people(), one('SELECT COUNT(*) AS n FROM outreach_mails').n], [['Acme', 'Carlow', 'Desk', 'Unread'], 3]);
clock.at += 2 * 86400000; await night();
assert.deepEqual([people(), list('SELECT state FROM outreach_mails').map((row) => row.state)], [['Acme', 'Desk'], ['sent']], 'named people without an email, and emails that never left, go after 30 days');
clock.at += 335 * 86400000; await night();
assert.deepEqual([people(), one('SELECT COUNT(*) AS n FROM outreach_mails').n, one('SELECT COUNT(*) AS n FROM outreach_rounds').n], [['Desk'], 0, 0], 'the rest after a year');

// Emails of a round that runs do not wait for ever: a named person goes after 30 days with the email that waits for them, a first email falls away 45 days after Start, a second one 10 days after its day.
await fresh(); customer('eva'); for (const name of ['Acme', 'Bravo', 'Carlow']) { application('eva', name); contact(name); }
await round(); write("UPDATE outreach_mails SET not_before = '2027-01-13T10:00:00.000Z' WHERE company <> 'Acme'"); const first = (await ask('eva')).mail; await tell('eva', first);
write("UPDATE hiring_contacts SET upload_id = 'list', created_at = ?1 WHERE last_mail_at IS NULL AND company = 'Bravo'", iso(-31)); write("UPDATE hiring_contacts SET created_at = ?1 WHERE company = 'Acme'", iso(-31)); await night();
const waits = () => list("SELECT company, step, state, why FROM outreach_mails WHERE state <> 'sent' ORDER BY company, step").map((row) => [row.company, row.step, row.state, row.why]);
assert.deepEqual([people(), waits().filter((row) => row[0] === 'Bravo')], [['Acme', 'Carlow'], [['Bravo', 1, 'stopped', 'The person is no longer in the contacts']]]);
write("UPDATE outreach_rounds SET started_at = ?1", iso(-46)); write("UPDATE outreach_mails SET not_before = ?1 WHERE step = 2", iso(-9)); await night();
assert.deepEqual(waits().filter((row) => row[0] !== 'Bravo'), [['Acme', 2, 'planned', null], ['Carlow', 1, 'stopped', 'Too late: it waited too long']]);
write("UPDATE outreach_mails SET not_before = ?1 WHERE step = 2", iso(-11)); await night();
assert.deepEqual([waits()[0], one('SELECT state FROM outreach_rounds').state], [['Acme', 2, 'stopped', 'Too late: it waited too long'], 'done'], 'and the round is over');

// ---------- 7 The alerts ----------
await fresh(); customer('eva');
const alerts = async () => (await inside.problems(env, at())).filter((row) => row.key.startsWith('outreach:')).map((row) => [row.key, row.level]);
assert.deepEqual(await alerts(), []);
insert('automation_state', { key: 'outreach-stop:eva', value: 'x', updated_at: at() });
for (let i = 0; i < 26; i++) insert('outreach_mails', { id: 'w' + i, email: 'a' + i + '@b' + i + '.ie', company: 'B' + i, kind: 'open', step: 1, subject: 's', body: 'b', state: i < 2 ? 'bounced' : 'sent', taken_at: iso(-2), sent_at: iso(-2), made_at: iso(-2), updated_at: iso(-2) });
insert('outreach_mails', { id: 'u', email: 'u@u.ie', company: 'U', kind: 'open', step: 1, subject: 's', body: 'b', state: 'unsure', taken_at: iso(-1.1), made_at: iso(-2), updated_at: iso(-2) });
assert.deepEqual(await alerts(), [['outreach:mailbox', 'amber'], ['outreach:unsure', 'amber'], ['outreach:bounced', 'red']]);
const bounced = async () => (await inside.problems(env, at())).find((row) => row.key === 'outreach:bounced').detail;
assert.match(await bounced(), /^An owner has allowed sending again\./);
write("UPDATE crm_settings SET value = '{\"on\":false}' WHERE key = 'outreach_switch'");
assert.match(await bounced(), /^Sending is stopped for everybody\./, 'the words follow the switch');
console.log('HR emails: timeline, the customer\'s line, download, deletion, times and alerts passed.');
