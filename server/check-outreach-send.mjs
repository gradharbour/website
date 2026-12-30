import assert from 'node:assert/strict';
import { DB, admin, allow, application, arrives, ask, at, awake, box, call, clean, clock, contact, count, customer, env, go, inside, insert, iso, job, list, minutes, one, origin, outside, owner, round, settings, sql, state, tell, write, day, stranger } from '../scripts/outreach-world.mjs';

// HR emails, second part: rounds, the statement that hands one email out, what the helper reports, what comes back, the link, and everything that must hold an email back
// (server/outreach.mjs, outreach-read.mjs). Synthetic people and companies only. No email leaves in this check: the Worker hands texts to a helper that is made up here.
const TUESDAY = '2027-01-12T10:00:00.000Z';
const fresh = async (change = {}, { open = true } = {}) => { clean(); go(TUESDAY); await settings(change); if (open) await allow(); };
const mailsOf = (id) => list('SELECT id, email, company, kind, state, why, step, subject, body FROM outreach_mails WHERE candidate_id = ? ORDER BY made_at, id', id);
// One customer, one application, one person: the smallest round that sends.
const small = async (id = 'eva', company = 'Acme', change = {}) => { customer(id, change); const match = application(id, company), who = contact(company); return { match, who }; };

// ---------- 1 The three locks, each alone ----------
await fresh({}, { open: false });
await small();
assert.equal((await ask('eva')).mail, undefined, 'after the migration nothing is handed out');
await allow();
let view = await round({}, { start: false });
assert.deepEqual([view.counts.planned, view.mails[0].kind, view.mails[0].email], [1, 'applied', 'nora@acme.ie'], view.mails[0].why);
assert.match(view.mails[0].body, /^Hello Nora,\n\nI applied for the Data Analyst job at Acme on 2 January\. I cut the weekly report from six hours to 2\. Are|^Hello Nora,/);
assert.equal((await ask('eva')).mail, undefined, 'lock 3: a round that nobody started sends nothing');
await call('/api/staff/outreach/rounds/' + view.id + '/start', { data: { plan: 'old' }, headers: admin }, 409);
await call('/api/staff/outreach/rounds/' + view.id + '/start', { data: { plan: view.plan }, headers: admin });
await call('/api/staff/outreach/stop-all', { method: 'POST', data: {}, headers: admin });
assert.equal((await ask('eva')).mail, undefined, 'lock 2: sending is off');
await settings({ rest: 60 });
assert.equal((await call('/api/staff/outreach')).state.on, false, 'settings saved after "Stop all" leave it stopped');
await allow();
assert.equal(await inside.next(env, { ...box('eva'), canSend: false }, at()), null, 'lock 1: a mailbox that is not connected');
assert.equal(await inside.next(env, box('eva', 'eva@gmail.com', 'liam@gmail.com'), at()), null, 'another Google account than the mailbox');
count.calls = 0;
const first = (await ask('eva')).mail;
assert.ok(count.calls <= 8, 'a question of a helper used ' + count.calls + ' calls');
assert.deepEqual([first.to, first.subject.length > 5, first.name, Date.parse(first.sendBefore) - clock.at], ['nora@acme.ie', true, 'Eva Walsh', 180000]);
assert.equal((await ask('eva')).mail, undefined, 'never a second one while the first is on its way');

// ---------- 2 Never twice ----------
await tell('eva', first);
assert.equal(state(first.id).state, 'sent');
await tell('eva', first); await tell('eva', first, 'never-began'); await tell('eva', first, 'refused');
assert.equal(state(first.id).state, 'sent', 'a report that comes twice, or a later "it never began", changes nothing');
let follow = one('SELECT id, not_before AS day, state FROM outreach_mails WHERE step = 2');
assert.deepEqual([follow.day, follow.state], ['2027-01-19T09:00:00.000Z', 'planned'], 'the follow-up after 7 days');
assert.equal(one("SELECT COUNT(*) AS n FROM outreach_mails WHERE step = 2").n, 1);
await fresh(); await small();
await round();
let mail = (await ask('eva')).mail;
await inside.report(env, box('liam'), { id: mail.id, act: mail.act, result: 'sent' }, at());
assert.equal(state(mail.id).state, 'sending', 'a report about the email of another customer is refused');
minutes(11);
let next = await ask('eva');
assert.deepEqual([next.mail, next.look.id, state(mail.id).state], [undefined, mail.id, 'unsure'], 'no report: the helper looks, nothing else leaves');
await tell('eva', mail, 'not-found');
assert.equal((await ask('eva')).mail, undefined, 'not found: never sent again by itself');
assert.match(state(mail.id).why, /Did it leave/);
await tell('eva', mail);
assert.equal(state(mail.id).state, 'sent', 'a late "sent" wins');
// It never began, or the helper woke too late: once more, and the rest of the person is given back. After three times a person looks.
await fresh(); await small(); await round();
const act = new Set();
for (let turn = 0; turn < 3; turn++) {
  mail = (await ask('eva')).mail; act.add(mail.act); await tell('eva', mail, turn % 2 ? 'never-began' : 'late');
  assert.equal(one('SELECT last_mail_at AS at FROM hiring_contacts').at, null, 'the rest is given back');
  minutes(21);
}
assert.deepEqual([act.size, state(mail.id).state, (await ask('eva')).mail], [3, 'held', undefined]);
// Two helpers in one mailbox, and by hand together with a helper.
await fresh(); await small(); await round(); awake();
let both = await Promise.all([inside.next(env, box('eva'), at()), inside.next(env, box('eva'), at())]);
assert.equal(both.filter((one) => one.mail).length, 1, 'two helpers in one mailbox');
await fresh(); await small(); view = await round(); awake();
let hand = await Promise.allSettled([inside.next(env, box('eva'), at()), call('/api/staff/outreach/mails/' + view.mails[0].id, { method: 'PATCH', data: { act: 'by-hand' }, headers: admin })]);
assert.equal(Number(Boolean(hand[0].value?.mail)) + Number(hand[1].status === 'fulfilled'), 1, 'by hand and by the helper');
await fresh(); await small(); view = await round();
await call('/api/staff/outreach/mails/' + view.mails[0].id, { method: 'PATCH', data: { act: 'by-hand' }, headers: admin });
assert.equal((await ask('eva')).mail, undefined, 'taken by hand: no mailbox gets it');
await call('/api/staff/outreach/mails/' + view.mails[0].id, { method: 'PATCH', data: { act: 'was-sent' }, headers: admin });
assert.deepEqual(await inside.counts(DB, {}).then((n) => [n.sent, n.byHand]), [0, 1], 'by hand has its own number');
// Google does not take it: a person looks. A limit stops the mailbox until a person lets it go on.
await fresh(); await small(); await round();
mail = (await ask('eva')).mail; await tell('eva', mail, 'refused', { error: 'Invalid address' });
assert.match(state(mail.id).why, /Invalid address/);
await fresh(); await small(); await round();
mail = (await ask('eva')).mail; await tell('eva', mail, 'limit'); minutes(30);
assert.equal((await ask('eva')).mail, undefined);
assert.ok(one("SELECT 1 AS yes FROM staff_tasks WHERE title = 'A job mailbox stopped sending'"));
await call('/api/staff/outreach/customers/eva/go-on', { method: 'POST', data: {}, headers: admin });
assert.ok((await ask('eva')).mail, 'it goes on after a person looked');

// ---------- 3 Two mailboxes at the same moment ----------
const race = async (prepare, change = {}) => { await fresh(change); await prepare(); awake(); return (await Promise.all(['eva', 'liam'].map((id) => inside.next(env, box(id), at())))).filter((one) => one.mail).length; };
// Planning would never give one person to two customers, so the second email is written into the table by hand here: the statement alone has to hold.
const twin = (id, from) => { const row = one('SELECT * FROM outreach_mails WHERE candidate_id = ?', from.of); insert('outreach_mails', { ...row, id: 'twin', token: 'tw'.repeat(12), candidate_id: id, round_id: from.round, ...from.more }); };
assert.equal(await race(async () => { customer('eva'); customer('liam'); application('eva', 'Acme'); const match = application('liam', 'Acme'); contact('Acme'); const a = await round({ customers: ['eva'] }), b = await round({ customers: ['liam'] }, { start: false }); write("UPDATE outreach_rounds SET state = 'running', started_at = ? WHERE id = ?", at(), b.id); twin('liam', { of: 'eva', round: b.id, more: { match_id: match } }); void a; }), 1, 'the same person');
assert.equal(await race(async () => { customer('eva'); customer('liam'); customer('mary'); application('eva', 'Acme'); const match = application('liam', 'Acme'), who = contact('Acme'), two = contact('Acme', { name: 'Tom Daly' }); contact('Acme', { name: 'Ann Fox', last_mail_at: iso(-3) }); await round({ customers: ['eva'] }); const b = await round({ customers: ['liam'] }, { start: false }); write("UPDATE outreach_rounds SET state = 'running', started_at = ? WHERE id = ?", at(), b.id); write('DELETE FROM outreach_mails WHERE candidate_id = ?', 'liam');
  const row = one("SELECT contact_id AS id FROM outreach_mails WHERE candidate_id = 'eva'"), other = row.id === who ? two : who; twin('liam', { of: 'eva', round: b.id, more: { match_id: match, contact_id: other, email: one('SELECT email FROM hiring_contacts WHERE id = ?', other).email } }); }), 1, 'the third person of one company');
await fresh({ perDay: 25 });
customer('eva'); customer('liam'); application('eva', 'Acme'); application('liam', 'Globex'); contact('Acme'); contact('Globex');
await round(); awake();
for (let i = 0; i < 24; i++) insert('outreach_mails', { id: 'old' + i, email: 'a' + i + '@b' + i + '.ie', company: 'B' + i, kind: 'open', step: 1, subject: 's', body: 'b', state: 'sent', taken_at: at(), sent_at: at(), made_at: at(), updated_at: at() });
assert.equal((await Promise.all(['eva', 'liam'].map((id) => inside.next(env, box(id), at())))).filter((one) => one.mail).length, 1, 'the last free place of the day');

// ---------- 4 What can happen between planning and sending ----------
const stops = {
  pause: () => write("UPDATE applydesk_autopilot SET running = 0"), end: () => write("UPDATE customer_services SET expires_on = '2027-01-01'"), 'service off': () => write("UPDATE application_permissions SET mode = 'withdrawn'"), deletion: () => insert('service_deletion_requests', { candidate_id: 'eva', requested_at: at() }),
  'HR emails off': () => write("UPDATE applydesk_autopilot SET outreach_json = json_set(outreach_json, '$.on', json('false'))"), 'stop all': () => call('/api/staff/outreach/stop-all', { method: 'POST', data: {} }), 'stop of the round': () => call('/api/staff/outreach/rounds/' + one('SELECT id FROM outreach_rounds').id + '/stop', { method: 'POST', data: {} }),
  'the application was stopped': () => write('UPDATE matches SET withdrawn_at = ?', at()), 'an answer to the application': () => write("UPDATE applications SET status = 'interview'"), 'a new no': () => call('/api/staff/outreach/never', { data: { email: 'nora@acme.ie' }, headers: admin }), 'nobody at this company': () => call('/api/staff/hiring-contacts/do-not-contact', { data: { contactId: one('SELECT id FROM hiring_contacts').id, company: true }, headers: admin }),
  'the contact became a customer': () => insert('candidates', { id: 'nora', email: 'nora@acme.ie', created_at: at() }), 'the contact joined the team': () => call('/api/staff/access', { method: 'PUT', data: { email: 'nora@acme.ie', role: 'admin', enabled: true } }), 'the contact left the list': () => write('DELETE FROM hiring_contacts'), 'do not contact in Contacts': () => insert('crm_people', { id: 'p1', email: 'nora@acme.ie', source: 'manual', do_not_contact: 1, dnc_at: at(), created_by: 'owner@example.com', created_at: at(), updated_by: 'owner@example.com', updated_at: at() }),
  'they work there now': () => write("UPDATE applydesk_autopilot SET outreach_json = json_set(outreach_json, '$.employer', 'Acme Ireland')"), 'the yes for the mailbox is gone': () => write("UPDATE applydesk_autopilot SET outreach_json = json_set(outreach_json, '$.yesOn', NULL)"), 'the line behind the result is gone': () => write("UPDATE customer_facts SET confirmed_text = 'Something else.'"), 'the address changed': () => write("UPDATE hiring_contacts SET email = 'new@acme.ie'"),
};
const byHandToo = new Set(Object.keys(stops).filter((name) => name !== 'the yes for the mailbox is gone'));
for (const [name, stop] of Object.entries(stops)) {
  await fresh(); await small(); view = await round();
  await stop();
  if (byHandToo.has(name)) await call('/api/staff/outreach/mails/' + view.mails[0].id, { method: 'PATCH', data: { act: 'by-hand' }, headers: admin }, 409);
  assert.equal((await ask('eva')).mail, undefined, name + ': no first email');
  write("DELETE FROM booking_access WHERE email = 'nora@acme.ie'");
  // The same list for the follow-up.
  await fresh(); await small(); await round(); mail = (await ask('eva')).mail; await tell('eva', mail);
  go('2027-01-19T10:00:00.000Z');
  await stop();
  // A follow-up has no sentence about the result, so a line that is gone holds only the first email back.
  assert.equal(Boolean((await ask('eva')).mail), name === 'the line behind the result is gone', name + ': no follow-up');
  write("DELETE FROM booking_access WHERE email = 'nora@acme.ie'");
}
await fresh(); await small(); await round(); mail = (await ask('eva')).mail; await tell('eva', mail);
go('2027-01-18T10:00:00.000Z'); assert.equal((await ask('eva')).mail, undefined, 'not before its day');
go('2027-01-19T10:00:00.000Z'); next = (await ask('eva')).mail;
assert.deepEqual([next.thread, next.to, /I wrote on 12 January|My email of 12 January|I wrote to you on 12 January/.test(next.text)], ['t-' + mail.id.slice(0, 6), 'nora@acme.ie', true]);
assert.ok(next.text.includes('answer "no"'), 'the last lines stand under a follow-up too');
// A follow-up that waited more than 10 days falls away, and so does a first email 45 days after Start.
await fresh(); await small(); await round(); mail = (await ask('eva')).mail; await tell('eva', mail); go('2027-02-02T10:00:00.000Z');
assert.deepEqual([(await ask('eva')).mail, one('SELECT state FROM outreach_mails WHERE step = 2').state], [undefined, 'stopped']);
await fresh(); await small(); await round(); go('2027-03-02T10:00:00.000Z'); write("UPDATE applications SET submitted_on = '2027-02-10'");
assert.equal((await ask('eva')).mail, undefined, '45 days after Start');
// A closed job.
await fresh(); customer('eva'); job('eva', 'Globex'); contact('Globex', { invites: 1 });
view = await round();
assert.deepEqual([view.mails[0].kind, /https:\/\/www\.globex\.ie\/jobs/.test(view.mails[0].body)], ['role', true]);
write("UPDATE job_finds SET status = 'closed'");
assert.deepEqual([(await ask('eva')).mail, state(view.mails[0].id).why], [undefined, 'The job is closed']);
// An advert from more than 60 days ago gets no email, however lately the employer's list still showed it.
for (const [posted, kinds] of [['2026-11-01', []], ['2026-12-20', ['role']]]) {
  await fresh(); customer('eva'); job('eva', 'Globex'); contact('Globex', { invites: 1 });
  write('UPDATE job_finds SET fresh_on = ?', posted);
  assert.deepEqual((await round({}, { start: false })).mails.map((one) => one.kind), kinds, 'posted ' + posted);
}

// ---------- 5 Hours, limits and turns ----------
for (const [when, wanted] of [['2027-01-15T16:31:00.000Z', false], ['2027-01-16T10:00:00.000Z', false], ['2027-03-17T10:00:00.000Z', false], ['2027-01-15T16:20:00.000Z', true]]) { await fresh(); go(when); await small(); await round(); assert.equal(Boolean((await ask('eva')).mail), wanted, when); }
await fresh();
customer('eva', { since: 60 }); for (const name of ['Alpha', 'Bravo', 'Carlow', 'Delta', 'Echo', 'Foxford', 'Galway']) { application('eva', name); contact(name); }
await round({ per: 10 });
let sent = 0;
for (let step = 0; step < 300; step++) { next = await ask('eva'); if (next.mail) { sent++; await tell('eva', next.mail); } if (at() > '2027-01-12T18:00') break; minutes(5); }
assert.equal(sent, 5, 'five a day from one mailbox');
const times = list('SELECT taken_at AS at FROM outreach_mails WHERE taken_at IS NOT NULL ORDER BY taken_at').map((row) => Date.parse(row.at));
assert.ok(times.every((time, index) => !index || time - times[index - 1] >= 20 * 60000), 'at least 20 minutes apart');
await fresh({ perMailbox: 10 }); customer('eva'); for (let i = 0; i < 8; i++) { application('eva', 'Firm' + i); contact('Firm' + i); }
await round({ per: 10 });
for (sent = 0; at() < '2027-01-12T16:30'; minutes(20)) { next = await ask('eva'); if (next.mail) { sent++; await tell('eva', next.mail); } }
assert.equal(sent, 5, 'ten a day only after 28 days without a bounce');
await fresh(); await small('eva', 'Acme', { since: 20 }); await round(); assert.equal((await ask('eva')).mail, undefined, 'a mailbox of 20 days waits');
// 200 customers and 50 places a day: after four working days each has got one.
await fresh();
for (let i = 0; i < 200; i++) { customer('c' + i, { name: 'Customer ' + String.fromCharCode(65 + i % 26) + String.fromCharCode(97 + Math.floor(i / 26)) + 'x' }); for (const part of ['a', 'b']) { application('c' + i, 'Firm' + part + i); contact('Firm' + part + i); } }
const started = await round({ customers: 'all' });
assert.equal(started.counts.planned, 400);
const perDay = [];
for (const date of ['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']) {
  let took = 0; const asks = new Map();
  for (go(date + 'T09:00:00.000Z'); at() < date + 'T16:30'; minutes(15)) for (let i = 0; i < 200; i++) {
    if ((asks.get(i) || '') > at()) continue;
    awake(); next = await inside.next(env, box('c' + i), at()); asks.set(i, next.askAgainAt);
    if (next.mail) { took++; await tell('c' + i, next.mail); }
  }
  perDay.push(took);
}
assert.deepEqual(perDay, [50, 50, 50, 50]);
assert.equal(one('SELECT COUNT(DISTINCT candidate_id) AS n FROM outreach_mails WHERE taken_at IS NOT NULL').n, 200, 'everybody got a turn');

// ---------- 6 Who gets whom ----------
await fresh();
customer('eva', { employer: 'Acme Ltd', exclusions: 'Globex' }); customer('liam', { employer: '' }); customer('mary', { mailbox: false, employer: 'No job now' });
write("UPDATE applydesk_autopilot SET outreach_json = json_set(outreach_json, '$.employer', 'none') WHERE candidate_id = 'mary'");
for (const name of ['Acme', 'Acme Ireland', 'Globex', 'Initech']) { application('eva', name); contact(name); }
application('mary', 'Hooli'); contact('Hooli');
view = await round({}, { start: false });
assert.deepEqual(view.mails.map((one) => [one.customer, one.company]).sort(), [['eva', 'Initech'], ['mary', 'Hooli']], 'the present employer and excluded companies get nothing');
assert.match(view.left.find((one) => one.id === 'liam').why, /Works now at/, 'empty is never "none"');
assert.equal(view.waiting, 1, 'a customer without a mailbox is planned and waits');
// What HR outreach says of a customer who connected Gmail with the button (read only, so nothing can leave there), and of one who is paused.
const told = async (id) => (await call('/api/staff/outreach')).customers.find((one) => one.id === id).waits;
assert.equal(await told('mary'), 'No job mailbox is connected');
insert('job_mailboxes', { candidate_id: 'mary', address: 'mary@gmail.com', encrypted_token: 'x', connected_at: at(), can_send: 0 });
assert.equal(await told('mary'), 'The job mailbox is connected for reading only. To send, it needs the forwarding as well');
write("UPDATE job_mailboxes SET disconnected_at = ? WHERE candidate_id = 'mary'", at());
assert.equal(await told('mary'), 'No job mailbox is connected', 'a connection that ended is none');
write('DELETE FROM job_mailboxes');
assert.equal(await told('eva'), '');
write("UPDATE applydesk_autopilot SET running = 0 WHERE candidate_id = 'eva'");
assert.equal(await told('eva'), 'ApplyJet is not running for this customer', 'a paused customer sends nothing, and the page says so');
// The same name on another website is only a guess: it waits for a tick.
await fresh(); customer('eva'); application('eva', 'Delta', { host: 'boards.greenhouse.io' }); contact('Delta');
view = await round({}, { start: false });
assert.deepEqual([view.counts.planned, view.counts.held, view.mails[0].why], [0, 1, 'Same name, look']);
await call('/api/staff/outreach/mails/' + view.mails[0].id, { method: 'PATCH', data: { act: 'by-hand' }, headers: admin }, 409);
await call('/api/staff/outreach/mails/' + view.mails[0].id, { method: 'PATCH', data: { act: 'tick', version: view.mails[0].version }, headers: admin });
view = await call('/api/staff/outreach/rounds/' + view.id); assert.equal(view.counts.planned, 1);
// "Known" and "Everybody who hires".
await fresh(); customer('eva'); contact('Umbrella', { field: 'data' }); contact('Stark', { name: '', title: null, kind: 'inbox', email: 'jobs@stark.ie', invites: 1 });
view = await round({}, { start: false });
assert.deepEqual(view.mails.map((one) => [one.company, one.kind, one.cv]), [['Stark', 'open', 1]], 'known only: the address asks for applications, and gets the CV');
await settings({ everybody: true });
assert.equal((await round({}, { start: false })).mails.length, 2);
// The text of one email changed by a person is checked, and the last lines stay.
const [open] = view.mails;
await call('/api/staff/outreach/mails/' + open.id, { method: 'PATCH', data: { act: 'text', version: open.version, subject: 'data work', body: 'Hello,\n\nI saved 99 hours.' }, headers: admin }, 422);
const changed = (await call('/api/staff/outreach/mails/' + open.id, { method: 'PATCH', data: { act: 'text', version: open.version, subject: 'data work', body: 'Hello,\n\nIs there work in data?\n\nEva Walsh' }, headers: admin })).mail;
assert.ok(changed.body.startsWith('Hello,\n\nIs there work in data?') && changed.body.includes('answer "no" and you will not'), 'the last lines stand under it');
// The CV goes out only for an email that this mailbox is sending in this moment.
write("UPDATE outreach_rounds SET state = 'stopped'"); await fresh(); customer('eva'); contact('Stark', { name: '', title: null, kind: 'inbox', email: 'jobs@stark.ie', invites: 1 }); await round();
const key = 'a'.repeat(40), bearer = { Authorization: 'Bearer ' + key }; write("UPDATE job_inboxes SET helper_key_hash = ?", await inside.hash('key:' + key));
mail = (await ask('eva')).mail;
assert.equal(mail.cv, origin + '/api/mailbox/cv/' + mail.id);
assert.equal(await call('/api/mailbox/cv/' + mail.id, { headers: bearer }), 'PDF of eva');
await call('/api/mailbox/cv/' + mail.id, { headers: { Authorization: 'Bearer ' + 'b'.repeat(40) } }, 410);
await tell('eva', mail); await call('/api/mailbox/cv/' + mail.id, { headers: bearer }, 404);

// ---------- 7 What comes back ----------
const sentOne = async (id = 'eva', company = 'Acme') => { await round({ customers: [id] }); const got = (await ask(id)).mail; await tell(id, got); return got; };
const begin = async () => { await fresh(); await small(); return sentOne(); };
const reply = (got) => 'In-Reply-To: <' + got.id + '@mail.gmail.com>\r\n';
// A no by email counts for another customer, another mailbox and the next upload.
mail = await begin(); minutes(60);
assert.equal(await arrives('eva', { from: 'Nora Byrne <nora@acme.ie>', text: 'No thanks\n\n' + mail.text, headers: reply(mail) }), 'outreach');
assert.deepEqual([state(mail.id).answer, one('SELECT state FROM outreach_mails WHERE step = 2').state, one('SELECT COUNT(*) AS n FROM hiring_contacts').n], ['stop', 'stopped', 0]);
assert.deepEqual((await call('/api/staff/outreach/uploads', { data: { upload: 'next', kind: 'people', preview: false, boxes: { country: 'Ireland', sourceUrl: 'https://acme.ie/x', sourceOn: day(-1) }, rows: [{ email: 'nora@acme.ie', company: 'Acme', title: 'HR Manager' }] }, headers: admin })).rows[0].pile, 'refused');
await call('/api/staff/outreach/answers/' + mail.id, { data: { act: 'mean', answer: 'interested' }, headers: admin }, 409);
// Another person of the same company says no: both addresses stop. "Our company": all of it.
mail = await begin(); contact('Acme', { name: 'Tom Daly' });
await arrives('eva', { from: 'Tom Daly <tom@acme.ie>', subject: 'your email', text: 'Please do not contact anyone at our company again.', headers: '' });
assert.deepEqual(list("SELECT email FROM hiring_contact_optouts ORDER BY email").map((row) => row.email), ['*@acme.ie', 'nora@acme.ie', 'tom@acme.ie']);
// A question about the data makes a task for an owner.
mail = await begin(); await arrives('eva', { from: 'nora@acme.ie', text: 'Where did you get my address?', headers: reply(mail) });
assert.equal(one("SELECT assignee_email AS who FROM staff_tasks WHERE title LIKE 'A question about personal data%'").who, 'owner@example.com');
// A stranger in the name of the contact: a no counts, everything else is only shown.
mail = await begin(); await arrives('eva', { from: 'nora@acme.ie', text: 'Yes, please send your CV.', headers: reply(mail), proven: false });
assert.equal(state(mail.id).answer, 'unclear'); assert.match(one('SELECT answer_from AS f FROM outreach_mails WHERE id = ?', mail.id).f, /not proven/);
await arrives('eva', { from: 'nora@acme.ie', text: 'No.', headers: reply(mail), proven: false }); assert.equal(state(mail.id).answer, 'stop');
await arrives('eva', { from: 'nora@acme.ie', text: 'Yes, send your CV', headers: reply(mail) }); assert.equal(state(mail.id).answer, 'stop', 'nothing replaces a stop');
// Interested: a task for today, no follow-up, and the answer of a person goes into the same conversation, once.
mail = await begin(); await arrives('eva', { from: 'nora@acme.ie', text: 'Could we talk on Thursday?', headers: reply(mail), messageId: 'same@acme.ie' });
assert.equal(await arrives('eva', { from: 'nora@acme.ie', text: 'Could we talk on Thursday?', headers: reply(mail), messageId: 'same@acme.ie' }), 'known', 'the same mail twice');
assert.deepEqual(one("SELECT title, status, due_on AS due, candidate_id AS customer FROM staff_tasks WHERE id = ?", 'outreach-' + mail.id), { title: 'Interested: Acme', status: 'todo', due: '2027-01-12', customer: 'eva' });
assert.equal(one('SELECT state FROM outreach_mails WHERE step = 2').state, 'stopped');
for (let press = 0; press < 2; press++) await call('/api/staff/outreach/answers/' + mail.id, { data: { act: 'send', id: 'press-0001', text: 'Hello Nora,\n\nThursday at 14:00 suits me.\n\nEva Walsh' }, headers: admin });
minutes(5); next = (await ask('eva')).mail;
assert.deepEqual([next.to, next.thread, next.text.includes('holds your work contact')], ['nora@acme.ie', 't-' + mail.id.slice(0, 6), false]);
await tell('eva', next); minutes(5); assert.equal((await ask('eva')).mail, undefined, 'two presses send one');
assert.equal(one('SELECT status FROM staff_tasks WHERE id = ?', 'outreach-' + mail.id).status, 'done');
// Out of office: the follow-up waits until two working days after the day it names; the first Monday of February is a holiday. Not now: the person rests. Left: never again.
mail = await begin(); await arrives('eva', { from: 'nora@acme.ie', subject: 'Automatic reply: x', text: 'I am away until 29 January 2027.', headers: reply(mail) + 'Auto-Submitted: auto-replied\r\n' });
assert.deepEqual([state(mail.id).answer, one('SELECT not_before AS d, state FROM outreach_mails WHERE step = 2')], ['away', { d: '2027-02-03T09:00:00.000Z', state: 'planned' }]);
await arrives('eva', { from: 'nora@acme.ie', text: 'We are not hiring at the moment.', headers: reply(mail) });
assert.deepEqual([state(mail.id).answer, one('SELECT rest_until AS d FROM hiring_contacts').d.slice(0, 10), one('SELECT state FROM outreach_mails WHERE step = 2').state], ['notnow', '2027-07-11', 'stopped']);
mail = await begin(); await arrives('eva', { from: 'nora@acme.ie', text: 'Nora no longer works here.', headers: reply(mail) + 'Auto-Submitted: auto-replied\r\n' }); assert.equal(one('SELECT mail_state AS s FROM hiring_contacts').s, 'left');
// Bounces: 5.x marks the address, 4.x is only late, a block stops the mailbox, two in a day too.
const bounce = (code, to = 'nora@acme.ie', words = 'Address not found') => ({ from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', subject: 'Delivery Status Notification', text: words + '\n\nFinal-Recipient: rfc822; ' + to + '\nStatus: ' + code + '\n', headers: '' });
mail = await begin(); await arrives('eva', bounce('4.4.1')); assert.equal(state(mail.id).state, 'sent');
await arrives('eva', bounce('5.1.1')); assert.deepEqual([state(mail.id).state, one('SELECT mail_state AS s FROM hiring_contacts').s, one('SELECT state FROM outreach_mails WHERE step = 2').state], ['bounced', 'bounced', 'stopped']);
await tell('eva', mail); assert.equal(state(mail.id).state, 'bounced');
mail = await begin(); await arrives('eva', bounce('5.7.1', 'nora@acme.ie', 'Message blocked')); assert.ok(one("SELECT value FROM automation_state WHERE key = 'outreach-stop:eva'"));
// A mail from their company while the customer has an application there is read as before, and a stranger's mail too.
mail = await begin(); assert.notEqual(await arrives('eva', { from: 'Careers <careers@acme.ie>', subject: 'Your application', text: 'Thank you for applying for the Data Analyst role. We will be in touch.' }), 'outreach');
assert.notEqual(await arrives('eva', { from: 'someone@elsewhere.ie', subject: 'Hello', text: 'No thanks' }), 'outreach');
// More than 4 in 100 of a week came back: everything stops.
mail = await begin(); for (let i = 0; i < 30; i++) insert('outreach_mails', { id: 'w' + i, email: 'a' + i + '@b' + i + '.ie', company: 'B' + i, kind: 'open', step: 1, subject: 's', body: 'b', state: i ? 'sent' : 'bounced', taken_at: iso(-1), sent_at: iso(-1), made_at: at(), updated_at: iso(-1) });
await arrives('eva', bounce('5.1.1')); assert.equal((await call('/api/staff/outreach')).state.on, false);

// ---------- 8 The link ----------
mail = await begin(); const path = new URL(/https:\/\/\S+\/w\/\S+/.exec(mail.text)[0]).pathname, page = await call(path, { headers: stranger });
assert.match(page, /GradHarbour, 1 Quay Street/); assert.match(page, /acme\.ie\/careers/); assert.match(page, /No more emails to me/); assert.doesNotMatch(page, /<script|ApplyJet|Eva|Walsh|\bAI\b|software/i);
await call(path, { method: 'HEAD', headers: stranger });
assert.equal(one('SELECT COUNT(*) AS n FROM hiring_contact_optouts').n, 0, 'opening it changes nothing');
write("UPDATE outreach_mails SET candidate_id = NULL, subject = '', body = ''"); // the customer was deleted
assert.match(await call(path, { method: 'POST', headers: { plain: '1' }, raw: '', type: 'application/x-www-form-urlencoded' }), /You will get no more emails/);
assert.deepEqual([one('SELECT email FROM hiring_contact_optouts').email, state(mail.id).answer], ['nora@acme.ie', 'stop']);
assert.match(await call('/w/' + 'z'.repeat(32), { headers: stranger }, 404), /We hold nothing/);
for (let i = 0; i < 9; i++) await call(path, { method: 'POST', raw: '', type: 'application/x-www-form-urlencoded', from: '203.0.113.9' }); await call(path, { method: 'POST', raw: '', type: 'application/x-www-form-urlencoded', from: '203.0.113.9' }); await call(path, { method: 'POST', raw: '', type: 'application/x-www-form-urlencoded', from: '203.0.113.9' }, 429);

// ---------- 9 The owner's test ----------
await fresh({}, { open: false }); customer('eva', { since: 1 });
await call('/api/staff/outreach/test', { data: { customer: 'eva' } });
mail = (await ask('eva')).mail;
assert.deepEqual([mail.to, mail.subject], ['owner@example.com', 'test of the job mailbox'], 'before "Allow sending", and only to the owner');
await tell('eva', mail); await arrives('eva', { from: 'owner@example.com', text: 'no', headers: reply(mail) });
assert.deepEqual([state(mail.id).answer, one('SELECT COUNT(*) AS n FROM hiring_contact_optouts').n, Object.values(await inside.counts(DB, {})).reduce((sum, n) => sum + n, 0)], ['stop', 0, 0], 'it counts in no number and puts nobody on a list');
await call('/api/staff/outreach/allow', { data: { privacy: true, test: true } }, 422);

// ---------- 10 Numbers, and what a customer's card keeps ----------
await fresh(); customer('eva'); customer('liam'); for (const [id, name] of [['eva', 'Alpha'], ['eva', 'Bravo'], ['liam', 'Carlow']]) { application(id, name); contact(name); }
view = await round();
for (const id of ['eva', 'liam']) { mail = (await ask(id)).mail; await tell(id, mail); }
await arrives('liam', { from: 'nora@carlow.ie', text: 'Please send your CV', headers: reply(mail) });
view = await call('/api/staff/outreach/rounds/' + view.id);
for (const [show, n] of Object.entries(view.counts)) for (const customer_ of ['', 'eva', 'liam']) {
  const rows = (await call('/api/staff/outreach/mails?show=' + show + '&round=' + view.id + '&customer=' + customer_)).mails.length;
  assert.equal(rows, customer_ ? (await inside.counts(DB, { round: view.id, customer: customer_ }))[show] : n, show + ' ' + customer_);
}
assert.deepEqual([view.counts.sent, view.counts.answered, view.counts.interested], [2, 1, 1]);
let card = await call('/api/staff/outreach/customers/eva', { headers: admin });
assert.equal(card.lines.length, 1);
const save = (more, status = 200) => call('/api/staff/outreach/customers/eva', { method: 'PUT', headers: admin, data: { on: true, yesOn: day(-5), result: '', from: '', employer: 'Harbour Cafe', leaveOut: 'Umbrella', version: card.version, ...more } }, status);
await save({ result: 'I saved 40 hours.', from: card.lines[0] }, 422); await save({ result: 'Saved 2 hours.', from: card.lines[0] }, 422); await save({ result: 'I cut it to 2 hours.', from: 'invented line 2' }, 422);
card = await save({ result: 'I cut a weekly report from 6 hours to 2.', from: card.lines[0] }); assert.equal(card.resultLost, false);
card.version--; await save({}, 409);

// ---------- 11 The helper in the mailbox, with a made-up Gmail ----------
{
  const { createContext, runInContext } = await import('node:vm'), { readFileSync } = await import('node:fs');
  const messages = [], threads = new Map(), kept = new Map(), me = 'eva@gmail.com';
  const message = (one) => ({ isDraft: () => false, getFrom: () => 'Eva Walsh <' + one.from + '>', getTo: () => one.to, getSubject: () => one.subject, getDate: () => new Date(one.at), getId: () => one.id, getHeader: () => '<' + one.id + '@x>',
    createDraftReply: () => draft({ to: one.from, subject: 'Re: ' + one.subject, thread: one.thread }), createDraftReplyAll: () => draft({ to: one.from === me ? one.to : one.from, subject: 'Re: ' + one.subject, thread: one.thread }) });
  const add = (one) => { const full = { id: 'g' + messages.length, at: clock.at, ...one }; messages.push(full); threads.set(full.thread, [...(threads.get(full.thread) || []), full]); return full; };
  const draft = (one) => ({ getMessage: () => ({ getTo: () => one.to }), deleteDraft() {}, send: () => add({ from: me, ...one }) });
  const thread = (id) => ({ getId: () => id, getMessages: () => (threads.get(id) || []).map(message), getMessageCount: () => (threads.get(id) || []).length });
  const box_ = createContext({ Date: class extends Date { constructor(...args) { super(...(args.length ? args : [clock.at])); } static now() { return clock.at; } }, MailApp: { getRemainingDailyQuota: () => 100 }, Session: { getEffectiveUser: () => ({ getEmail: () => me }) },
    GmailApp: { getThreadById: thread, createDraft: (to, subject) => draft({ to, subject, thread: 'new' + messages.length }), search: () => [...threads.keys()].map(thread) } });
  runInContext(readFileSync(new URL('../scripts/job-mailbox.gs.txt', import.meta.url), 'utf8') + '\nthis.send = send;', box_);
  const store = { getProperty: (key) => kept.get(key) ?? null, setProperty: (key, value) => kept.set(key, value) }, hand = (id, more = {}) => box_.send(store, { id, act: 'a' + id, to: 'nora@acme.ie', subject: 'data work', text: 'x', since: at(), sendBefore: iso(1), ...more });
  const first = hand('m1'); assert.deepEqual([first.result, messages.length], ['sent', 1]);
  assert.equal(hand('m1').result, 'sent'); assert.equal(messages.length, 1, 'the same email handed out twice leaves once');
  minutes(7 * 1440);
  const second = hand('m2', { thread: first.threadId, follow: true });
  assert.deepEqual([second.result, messages.length, messages[1].to, second.gmailId === first.gmailId], ['sent', 2, 'nora@acme.ie', false], 'the second email goes to the person, not to the customer, and is not taken for the first');
  add({ from: 'nora@acme.ie', to: me, subject: 'Re: data work', thread: first.threadId });
  assert.deepEqual([hand('m3', { thread: first.threadId, follow: true }).result, messages.length], ['answered', 3], 'they answered a minute ago');
  assert.deepEqual([hand('m4', { thread: first.threadId }).result, messages.at(-1).to], ['sent', 'nora@acme.ie'], 'our own answer still goes');
  assert.deepEqual([hand('m5', { thread: first.threadId, to: 'other@acme.ie' }).result, messages.length], ['refused', 4]);
}

// ---------- 12 Found in the review ----------
// The helper keeps a report that did not get through and tells it later. It counts too when a person, or an earlier report, said meanwhile that the email never left.
for (const how of ['person', 'late']) {
  await fresh(); await small(); await round(); mail = (await ask('eva')).mail;
  if (how === 'late') await tell('eva', mail, 'late');
  else { minutes(11); await ask('eva'); await tell('eva', mail, 'not-found'); await call('/api/staff/outreach/mails/' + mail.id, { method: 'PATCH', data: { act: 'not-sent' }, headers: admin }); }
  minutes(30); await tell('eva', mail);
  assert.deepEqual([state(mail.id).state, Boolean(state(mail.id).taken), Boolean(one('SELECT last_mail_at AS d FROM hiring_contacts').d), (await ask('eva')).mail], ['sent', true, true, undefined], how + ': a late "sent" wins, and nothing leaves twice');
}
// Undoing a list of "never" takes back only what nobody else asked for: not a person who said no themselves, and not an address that stands in a second list.
await fresh(); await small(); mail = await sentOne();
const never = (upload, emails) => call('/api/staff/outreach/uploads', { data: { upload, kind: 'never', preview: false, rows: emails.map((email) => ({ email })) }, headers: admin });
await never('first', ['nora@acme.ie', 'tom@acme.ie', 'ann@acme.ie', 'joe@acme.ie']); await never('second', ['tom@acme.ie']);
await call(new URL(/https:\/\/\S+\/w\/\S+/.exec(mail.text)[0]).pathname, { method: 'POST', raw: '', type: 'application/x-www-form-urlencoded', headers: { plain: '1' } });
await call('/api/staff/outreach/never', { data: { email: 'joe@acme.ie' }, headers: admin });
await call('/api/staff/outreach/uploads/undo', { data: { upload: 'first', kind: 'never' } });
assert.deepEqual(list('SELECT email FROM hiring_contact_optouts ORDER BY email').map((row) => row.email), ['joe@acme.ie', 'nora@acme.ie', 'tom@acme.ie']);
// An email that may not go now (its person rests, or somebody wrote there a week ago) steps aside until the next working day: the ones behind it go. A second email in the same place ends.
await fresh(); customer('eva'); for (const name of ['Alpha', 'Bravo', 'Carlow']) { application('eva', name); contact(name); }
await round(); write("UPDATE hiring_contacts SET rest_until = ? WHERE company IN (SELECT company FROM outreach_mails ORDER BY made_at, id LIMIT 2)", iso(3));
assert.equal((await ask('eva')).mail, undefined); minutes(20); mail = (await ask('eva')).mail; assert.ok(mail, 'the third email is not held up by two that wait'); await tell('eva', mail);
assert.deepEqual(list("SELECT state, not_before AS d FROM outreach_mails WHERE step = 1 AND state <> 'sent'").map((row) => [row.state, row.d]), [['planned', '2027-01-13T09:00:00.000Z'], ['planned', '2027-01-13T09:00:00.000Z']]);
go('2027-01-18T10:00:00.000Z'); assert.ok((await ask('eva')).mail, 'they go when the rest is over');
await fresh(); await small(); mail = await sentOne(); go('2027-01-19T10:00:00.000Z'); write('UPDATE hiring_contacts SET rest_until = ?', iso(100));
assert.deepEqual([(await ask('eva')).mail, one('SELECT state FROM outreach_mails WHERE step = 2').state], [undefined, 'stopped']);
// Mailboxes that cannot send (no written yes, stopped, HR emails off) do not hold the places of the others.
await fresh({ perDay: 25 }); customer('eva'); for (const name of ['Alpha', 'Bravo']) { application('eva', name); contact(name); }
for (let i = 0; i < 27; i++) { const id = 'z' + i; customer(id, { name: 'Zed ' + String.fromCharCode(65 + i % 26) + 'ox' + i, out: i % 3 ? { yesOn: null } : { on: true } }); application(id, 'Firmz' + i); contact('Firmz' + i); if (i % 3 === 0) insert('automation_state', { key: 'outreach-stop:' + id, value: 'x', updated_at: at() }); }
await round(); mail = (await ask('eva')).mail; await tell('eva', mail); minutes(20); assert.ok((await ask('eva')).mail, 'the second place of the day');
// The code of a bounce is the status, not a piece of an IP address in front of it, and "your email was read" is no bounce.
mail = await begin(); await arrives('eva', bounce('5.1.1', 'nora@acme.ie', 'Address not found\nReporting-MTA: dns; [10.2.15.7]\nReceived: from [192.2.16.4]')); assert.equal(state(mail.id).state, 'bounced');
mail = await begin(); await arrives('eva', { from: 'nora@acme.ie', subject: 'Read: hello', type: 'multipart/report; report-type=disposition-notification; boundary=b', headers: reply(mail), text: '--b\nContent-Type: text/plain\n\nYour message was read.\n\n--b\nContent-Type: message/disposition-notification\n\nFinal-Recipient: rfc822;nora@acme.ie\nDisposition: manual-action/MDN-sent-manually; displayed\n\n--b--\n' });
assert.deepEqual([state(mail.id).state, state(mail.id).answer, one('SELECT state FROM outreach_mails WHERE step = 2').state], ['sent', null, 'planned']);
// The same person with a plus in the address is the same person: such an address is never written to, and a no counts for the plain one too.
await fresh();
const people = async (rows, status) => (await call('/api/staff/outreach/uploads', { data: { upload: 'plus', kind: 'people', preview: false, boxes: { country: 'Ireland', sourceUrl: 'https://acme.ie/x', sourceOn: day(-1) }, rows: rows.map((email) => ({ email, company: 'Acme', title: 'HR Manager' })) }, headers: admin }, status)).rows.map((row) => row.pile);
await call('/api/staff/outreach/never', { data: { email: 'tom+jobs@acme.ie' }, headers: admin });
assert.deepEqual(await people(['nora+jobs@acme.ie', 'tom@acme.ie', 'ann@acme.ie']), ['refused', 'refused', 'new']);
write("UPDATE hiring_contacts SET email = 'ann+x@acme.ie'"); assert.equal((await call('/api/staff/outreach/people?show=ready')).count, 0);
// "Ireland" for many at once does not count for a website that ends in another country's letters.
await fresh(); { const ids = [contact('Acme', { country: null }), contact('Firma', { country: null })]; write("UPDATE hiring_contacts SET email = 'nora@firma.de', company_domain = 'firma.de' WHERE company = 'Firma'");
  const filled = await call('/api/staff/outreach/people', { method: 'PATCH', data: { ids, country: 'Ireland', tag: 'spring' }, headers: admin });
  assert.deepEqual([filled.changed, filled.abroad, list('SELECT country, tag FROM hiring_contacts ORDER BY company').map((row) => [row.country, row.tag])], [2, 1, [['IE', 'spring'], [null, 'spring']]]); }
// Two people change one text at the same moment: the second one hears it, and the first text stays.
mail = await begin(); minutes(1); { const row = one('SELECT id, updated_at AS version, body FROM outreach_mails WHERE step = 2'), own = row.body.slice(0, row.body.lastIndexOf('\n\n--\n')), change = (words) => ({ method: 'PATCH', data: { act: 'text', version: row.version, subject: 'A question', body: own + words }, headers: admin });
  const both = await Promise.all([' Thank you.', ' Many thanks.'].map((words) => call('/api/staff/outreach/mails/' + row.id, change(words)).then(() => true, () => false)));
  assert.equal(both.filter(Boolean).length, 1, 'one of the two hears that it changed'); }
// ---------- Nothing left the Worker by itself ----------
assert.deepEqual(outside, []);
assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all().map((row) => row.table), []);
void owner;
console.log('HR emails: locks, hand-out, races, stops, hours, turns, answers, link, test and numbers passed.');
