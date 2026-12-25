import assert from 'node:assert/strict';
import { admin, bookings, call, contact, count, customer, day, inside, iso, list, one, stranger, write, clean, settings, at } from '../scripts/outreach-world.mjs';

// HR emails, first part: the texts and their check, the upload, and what an answer means (server/outreach-texts.mjs, outreach-people.mjs, outreach-read.mjs). The sending has
// its own check (check-outreach-send.mjs). Synthetic people, companies and answers only.

// ---------- 1 The texts ----------
const firm = { name: 'Quay Ltd', legal: '', address: '1 Quay Street, Dublin 1' }, link = 'https://gradharbour.example/w/abc';
const last = inside.last({ firm, sourceUrl: 'https://www.acme.ie/careers', sourceOn: '2027-01-05', link });
assert.equal(last, `\n\n--\nQuay Ltd, 1 Quay Street, Dublin 1, helps me with my applications and holds your work contact. We have it from the careers page of acme.ie (5 January 2027). About your data, or no more emails: ${link} Or answer "no" and you will not get another one.`);
const fields = { first: 'Nora', role: 'Data Analyst', company: 'Acme', day: '3 January', advert: 'https://acme.ie/jobs/1', field: 'data', place: 'Dublin', result: 'I cut a weekly report from 6 hours to 2.', name: 'Eva Walsh', mailbox: 'eva@gmail.com', subject: 'my Data Analyst application' };
const facts = { step: 1, last, lines: [fields.result, fields.role, fields.company, fields.day], names: ['Acme', 'Data Analyst'], mailbox: 'eva@gmail.com', links: [fields.advert, link], others: inside.names(['Liam Murphy', 'Nora Quinn']) };
for (const [kind, all] of Object.entries(inside.wordings)) {
  assert.equal(all.length, 3, kind);
  for (const wording of all) for (const some of [fields, { ...fields, result: '', first: '', place: '' }]) {
    const text = inside.fill(kind === 'follow' ? { ...wording, subject: 'my {role} application' } : wording, some), body = text.body + last;
    assert.deepEqual(inside.check({ subject: text.subject, body }, { ...facts, step: kind === 'follow' ? 2 : 1 }), [], kind + ': ' + text.subject + '\n' + text.body);
    assert.doesNotMatch(text.body, /\{|undefined| {2}/);
  }
}
const good = inside.fill(inside.wordings.applied[0], fields), wrongs = (body, more = {}, subject = good.subject) => inside.check({ subject, body: body + last }, { ...facts, ...more });
assert.match(good.body, /^Hello Nora,\n\nI applied for the Data Analyst job at Acme on 3 January\. I cut a weekly report from 6 hours to 2\. Are you/);
for (const [body, why] of [[good.body + ' I saved 40 hours.', /number 40/], [good.body + ' Liam Murphy says hello.', /another customer/], [good.body + ' Write to boss@other.ie.', /address/], [good.body + ' My visa is fine.', /visa/], [good.body + ' I have Stamp 1G.', /visa|number/], [good.body + ' See https://evil.example/x', /link/],
  [good.body + ' It is attached.', /attached/], [good.body + ' Great \u2014 really.', /dash/], [good.body + ' [name]', /bracket/], [good.body + ' I am passionate about data.', /passionate/], [good.body + ' word'.repeat(120), /120 words/], [good.body + ' Hello!', /xclamation/]]) assert.match(wrongs(body).join(' | '), why, body.slice(-40));
for (const words of ['ApplyJet sent this for me.', 'Our AI wrote this.', 'This is an automated email.', 'Our software applies for me.', 'This message was written by a bot.', 'The Apply Desk picked your job.']) assert.match(wrongs(good.body + ' ' + words).join(), /tools/, words);
for (const words of ['I automated a weekly report.', 'I built an automated email system.', 'I build software for a bank.', 'I work with AI and with the tools of the team.', 'My system sent alerts to the team.']) assert.deepEqual(wrongs(good.body + ' ' + words), [], words);
assert.match(inside.check({ subject: good.subject, body: good.body + last.replace('no more emails', 'more emails') }, facts).join(), /last lines/);
assert.match(wrongs(good.body, {}, 'x'.repeat(61)).join(), /60 letters/);
assert.deepEqual(wrongs(good.body.replaceAll('Acme', 'Dynamic Robust'), { names: ['Dynamic Robust', 'Data Analyst'], lines: [fields.result, 'Dynamic Robust', '3 January'] }), [], 'the words of a company name are theirs');
assert.deepEqual(wrongs(good.body + ' Nora, are you there?'), [], 'a first name alone names nobody');
assert.deepEqual([['Nora', ''], ['', 'Nora Byrne'], ['', 'HR Team'], ['', 'Dr Byrne'], ['', 'Byrne, Nora'], ['', 'nora'], ['HR', ''], ['', 'Nora']].map((one) => inside.firstName(...one)), ['Nora', 'Nora', '', '', '', '', '', '']);
assert.equal(inside.role('Data Analyst (Hybrid) - Dublin | 2027'), 'Data Analyst');
// Two customers at one company never get the same wording.
const first = inside.wordingOf({}, 'open', 'eva').index;
assert.notEqual(inside.wordingOf({}, 'open', 'eva', [first]).index, first);
assert.equal(new Set([0, 1, 2].reduce((taken) => [...taken, inside.wordingOf({}, 'open', 'eva', taken).index], [])).size, 3);

// ---------- 2 Hours ----------
const hours = (iso_, mornings = false) => inside.open(new Date(iso_).toISOString(), { mornings });
assert.deepEqual(['2027-01-15T16:29:00Z', '2027-01-15T16:31:00Z', '2027-01-16T10:00:00Z', '2027-01-12T08:59:00Z', '2027-01-12T09:00:00Z', '2027-03-17T10:00:00Z', '2027-12-27T10:00:00Z'].map((one) => hours(one)), [true, false, false, false, true, false, false], 'Friday 16:31, Saturday, early, St Patrick, the day after a Christmas weekend');
assert.deepEqual(['2027-03-26T08:30:00Z', '2027-03-30T08:30:00Z', '2027-03-30T15:31:00Z'].map((one) => hours(one)), [false, true, false], 'the clock changes on 28 March: nine o\'clock is 08:00 UTC then');
assert.equal(hours('2027-01-12T12:30:00Z', true), false, 'mornings only');
assert.equal(inside.opening('2027-01-15T17:00:00.000Z'), '2027-01-18T09:00:00.000Z', 'from Friday evening to Monday');
assert.equal(inside.opening('2027-03-10T10:00:00.000Z', 7), '2027-03-18T09:00:00.000Z', 'seven days later is a public holiday');
assert.equal(inside.opening('2027-03-26T10:00:00.000Z', 3), '2027-03-30T08:00:00.000Z', 'Easter Monday, and summer time');

// ---------- 3 What an answer means ----------
const ours = good.body + last, read = (body, more = {}) => inside.read({ subject: 'Re: ' + good.subject, body, ours, ourSubject: good.subject, sender: 'Nora Byrne <nora@acme.ie>', ...more }, '2027-01-12T10:00:00.000Z');
const quoted = [(text) => text, (text) => text + '\n\nOn Tue, 12 Jan 2027 at 10:00, Eva Walsh <eva@gmail.com> wrote:\n\n' + ours.split('\n').map((line) => '> ' + line).join('\n'), (text) => text + '\n\n' + ours, (text) => text + '\n\n-----Original Message-----\nFrom: Eva Walsh\nSent: 12 January\nSubject: ' + good.subject + '\n\n' + ours,
  (text) => text + '\n\n' + ours.replace(/"/g, '\u201d').replace(/ (\w+ \w+ \w+) /g, ' $1\n> ')];
const answers = {
  stop: ['No', 'no.', 'No thanks', 'No thank you.', 'NO!', 'Hi Eva, no thanks.', 'Hello,\n\nNo.', 'Nope', 'No, sorry.', 'Not interested.', 'We are not interested, thanks', 'Please remove me from your list.', 'Remove us please', 'Unsubscribe', 'unsubscribe me', 'STOP', 'Please stop.', 'Stop emailing me', 'Please do not contact me again.', "Don't email me again",
    'Where did you get my address?', 'How did you get my email?', 'Hi, where did you find our details?', 'Take me off this list', 'I would like to opt out', 'Delete my data please.', 'Under GDPR I ask you to erase my details.', 'This is spam.', 'I do not wish to receive these emails', 'Please leave me alone', 'No more emails please.',
    'No. Thanks for asking though', 'Thanks, but no thanks', 'Who gave you my address?', 'We do not want to be contacted by third parties', 'Kindly stop sending these.', 'I got this unsolicited email. Remove our company.', 'Good luck with it, but please never contact me again', 'Thank you, no.', 'Nah',
    'No - thank you', 'No, please.', 'Please refrain from emailing this address.', 'I object to this use of my address.', 'I would prefer not to be contacted.', 'I would rather you did not email me.', 'I never gave you my consent.', 'You have no permission to write to me.', 'We no longer wish to get these.', 'No emails please.', 'Not for us, thanks', 'Nein danke', 'Non merci', 'No gracias', 'Go away.', 'Enough!', 'Please delete.', 'We do not want this.',
    'Who is GradHarbour and why do they have my details?', 'Why are you contacting me?', 'Do not call me.'],
  notnow: ['We are not hiring at the moment.', 'The position has been filled.', 'We will keep your details on file.', 'No agencies please.', 'We have no open positions right now.', 'Unfortunately there are no vacancies', 'We are not recruiting this quarter, thank you for writing', 'We do not work with agencies', 'There is a hiring freeze until summer'],
  somebody: ['I am not the right person, sorry.', 'Please write to Mary in HR.', 'Please contact our HR team', 'Please apply on our careers page.', 'I have forwarded this to my colleague Tom', 'You have the wrong person.', 'Best to email hr@acme.ie'],
  interested: ['Yes, please send your CV.', 'No problem, send it', 'No worries, call me tomorrow at 14:00', 'Are you available on Thursday?', 'Can we talk on 14 January at 10:00?', 'Happy to have a chat.', "Let's arrange a call", 'What salary are you looking for?', 'We would like to invite you to an interview.', 'Sounds good, send me your CV please', 'I am very interested, tell me more?', "Don't stop now, send me your portfolio"],
  unclear: ['Thank you for your message.', 'Received.', 'Ok', 'Noted with thanks'],
  left: ['Nora no longer works here.', 'She has left the company.'],
};
let read_ = 0;
for (const [want, texts] of Object.entries(answers)) for (const text of texts) for (const [index, quote] of quoted.entries()) { const got = read(quote(text)); read_++; assert.equal(got.answer, want, 'quoted way ' + index + ': ' + text + ' -> ' + JSON.stringify(got)); }
assert.ok(Object.values(answers).flat().length >= 73 && read_ > 350);
assert.equal(read('', {}).answer, 'unclear', 'an empty answer asks a person');
for (const quote of quoted.slice(1)) assert.equal(read(quote('')).answer, 'unclear', 'our own sentence about "no" is not theirs');
assert.equal(read('', { subject: 'No thanks' }).answer, 'stop', 'the subject alone can say it');
// Many write below our text, and some write "Hi Eva" above it.
const above = quoted[1]('').trim();
for (const text of [above + '\n\nNo thanks', 'Hi Eva,\n\n' + above + '\n\nPlease remove me from your list.\nNora', quoted[3]('').trim() + '\n\nNot interested.']) assert.equal(read(text).answer, 'stop', 'below: ' + text.slice(-40));
assert.deepEqual([read(above + '\n\nYes, call me tomorrow').answer, /call me/.test(read(above + '\n\nYes, call me tomorrow').text)], ['unclear', true], 'anything else below asks a person, who can read it');
// What stands under every email of a company is not their answer.
const footer = '\n\nNora Byrne\nHR Manager\n\nThis email and any attachments are confidential and intended for the addressee only. If you have received it in error please delete the email and tell us. We do not accept any liability. Read our data protection notice at acme.ie/gdpr.';
assert.deepEqual([read('Yes, please send your CV.' + footer).answer, read('We are not hiring.\n\nSee our GDPR statement at acme.ie.').answer, read('No thanks.' + footer).answer, read('Please ask our data protection officer.').answer], ['interested', 'notnow', 'stop', 'stop']);
assert.deepEqual([read('Please do not contact us again.').company, read('Please do not contact me again.').company, read('Remove our company from your list').company], [true, false, true]);
assert.deepEqual([read('Where did you get my address?').data, read('No thanks').data], [true, false]);
for (const more of [{ auto: true }, { subject: 'Automatic reply: ' + good.subject }, { subject: 'Out of office Re: ' + good.subject }]) assert.deepEqual([read('I am away until 20 January 2027. For urgent matters write to Tom. You can unsubscribe here.', more)].map((one) => [one.answer, one.day]), [['away', '2027-01-20']]);
assert.equal(read('Nora is no longer with Acme. Please write to Tom.', { auto: true }).answer, 'left');
assert.ok(!read('Your code is 123456. ' + 'x'.repeat(3000)).text.includes('123456') && read('y'.repeat(3000)).text.length <= 700);

// ---------- 4 The upload ----------
const row = (email, more = {}) => ({ email, company: 'Acme Ltd', title: 'HR Manager', name: 'Nora Byrne', website: '', ...more }), boxes = { country: 'Ireland', sourceUrl: 'https://www.acme.ie/team', sourceOn: '2027-01-05' };
const pile = (value, own = boxes) => { const got = inside.person(value, own); return [got.pile, got.why]; };
assert.deepEqual(inside.person(row('Nora Byrne <Nora@Acme.ie>'), boxes).contact, { email: 'nora@acme.ie', fullName: 'Nora Byrne', firstName: null, title: 'HR Manager', company: 'Acme Ltd', companyDomain: 'acme.ie', companyKey: 'acme', kind: 'hr', jobFunction: null, verification: 'unknown', source: 'Upload', country: 'IE', tag: null, note: null, sourceUrl: 'https://www.acme.ie/team', sourceOn: '2027-01-05', invites: 0, mailState: '' });
for (const [value, want, why, own] of [[row(''), 'refused', /No email/], [row('a@acme.ie; b@acme.ie'), 'refused', /Two addresses/], [row('nora@gmail.com'), 'refused', /private/i], [row('noreply@acme.ie'), 'refused', /desk/], [row('support@acme.ie'), 'refused', /desk/], [row('privacy@acme.ie'), 'refused', /desk/], [row('nora@acme.ie', { website: 'https://other.ie' }), 'refused', /website of the company/],
  [row('nora@acme.ie', { company: '' }), 'refused', /no name/], [row('nora@acme.de', { country: '' }), 'refused', /only Ireland/], [row('nora@acme.com', { country: 'Germany' }), 'refused', /only Ireland/i], [row('nora@acme.com', { country: '' }), 'parked', /country/, {}], [row('nora@acme.ie'), 'parked', /Missing: source link, source day/, {}], [row('nora@acme.ie', { title: '' }), 'parked', /job title is missing/],
  [row('nora@acme.ie', { title: 'Barista' }), 'parked', /nothing to do/], [row('nora@smallprovider.ie', { company: 'Byrne Consulting' }), 'parked', /guessed/], [row('nora@norabyrne.ie', { website: 'norabyrne.ie', company: 'Nora Byrne' }), 'parked', /own name/], [row('jobs@acme.ie', { title: '', name: '' }), 'new', /^$/], [row('sean@acme.ie', { title: 'Head of Sales' }), 'new', /^$/]]) {
  const got = pile(value, own); assert.equal(got[0], want, JSON.stringify(value) + got); assert.match(got[1], why); }
assert.equal(inside.person(row('jobs@acme.ie', { title: '', name: '' }), boxes).contact.invites, 1, 'an inbox for jobs with a source asks for applications');
const nasty = inside.person(row('\u03bd\u03cc\u03c1\u03b1 <nora@acme.ie>', { name: '=HYPERLINK("x")\r\nBcc: all@acme.ie', company: 'Acme\r\nLtd', title: 'HR\u0000 Manager' }), boxes);
assert.ok(!/[\r\n\u0000]/.test(JSON.stringify(Object.values(nasty.contact || {}))), 'a line break becomes a space');

await settings();
customer('eva');
const send = (rows, more = {}, headers = admin) => call('/api/staff/outreach/uploads', { data: { upload: 'list a', kind: 'people', boxes, rows, preview: false, ...more }, headers });
const fifty = Array.from({ length: 50 }, (_, index) => row('person' + index + '@acme' + index + '.ie', { company: 'Acme' + index, name: 'Zo\u00eb \u039d\u03af\u03ba\u03bf\u03c2' }));
assert.deepEqual((await send(fifty, { preview: true })).rows.map((one) => one.pile), fifty.map(() => 'new'));
assert.equal(one('SELECT COUNT(*) AS n FROM hiring_contacts').n, 0, 'a look saves nothing');
count.calls = 0;
await send(fifty);
assert.ok(count.calls <= 12, 'one part of an upload used ' + count.calls + ' calls');
assert.deepEqual((await send(fifty)).rows.map((one) => one.pile), fifty.map(() => 'here'), 'a part that comes twice changes nothing');
assert.equal(one('SELECT COUNT(*) AS n FROM hiring_contacts').n, 50);
await call('/api/staff/outreach/uploads', { data: { upload: 'x', rows: [...fifty, fifty[0]] }, headers: admin }, 422);
// Never overwritten, only filled; a customer, somebody on a list and one of us are refused.
write("UPDATE hiring_contacts SET title = NULL WHERE email = 'person0@acme0.ie'");
await send([{ ...fifty[0], title: 'Talent Lead', name: 'Other Name' }], { upload: 'list b' });
assert.deepEqual(one("SELECT title, full_name AS name, upload_id AS upload FROM hiring_contacts WHERE email = 'person0@acme0.ie'"), { title: 'Talent Lead', name: 'Zo\u00eb \u039d\u03af\u03ba\u03bf\u03c2', upload: 'list a' });
write("INSERT INTO hiring_contact_optouts (email, source, reason, recorded_by, recorded_at) VALUES ('no@acme.ie', 'gradharbour', NULL, 'x', ?), ('*@wholefirm.ie', 'gradharbour', NULL, 'x', ?)", iso(-1), iso(-1));
write("INSERT INTO customer_addresses (candidate_id, jobs_email) VALUES ('eva', 'eva@walsh.ie')");
assert.deepEqual((await send([row('no@acme.ie'), row('any@wholefirm.ie', { company: 'Wholefirm' }), row('eva@walsh.ie', { company: 'Walsh' }), row('x@acme.ie'), row('x@acme.ie')], { upload: 'list c' })).rows.map((one) => one.pile), ['refused', 'refused', 'refused', 'new', 'refused']);
// Undo leaves whom somebody wrote to.
write("UPDATE hiring_contacts SET last_mail_at = ? WHERE email = 'person1@acme1.ie'", iso(-1));
assert.deepEqual(await call('/api/staff/outreach/uploads/undo', { data: { upload: 'list a' }, headers: admin }).then(({ gone, stay }) => [gone, stay]), [49, 1]);
// 600 "never" rows, each with its own time, so the Ops Console loses none when it reads page by page.
for (let part = 0; part < 12; part++) await call('/api/staff/outreach/uploads', { data: { upload: 'never', kind: 'never', preview: false, rows: Array.from({ length: 50 }, (_, index) => (part + index ? { email: 'n' + (part * 50 + index) + '@x.ie' } : { website: 'https://www.stopfirm.ie' })) }, headers: admin });
assert.equal(one("SELECT COUNT(DISTINCT recorded_at) AS n FROM hiring_contact_optouts WHERE reason = 'List: never'").n, 600);
await call('/api/staff/outreach/uploads/undo', { data: { upload: 'never', kind: 'never' }, headers: admin }, 403);
assert.equal((await call('/api/staff/outreach/uploads/undo', { data: { upload: 'never', kind: 'never' } })).gone, 600);
await call('/api/staff/outreach/never', { method: 'DELETE', data: { email: 'no@acme.ie', reason: 'by mistake' }, headers: admin }, 403);
// The list: what is missing, filled for many at once.
contact('Oldfirm', { country: null, source_url: null, source_on: null });
const missing = await call('/api/staff/outreach/people?show=missing', { headers: admin });
assert.deepEqual(missing.people.map((one) => [one.company, one.missing]), [['Oldfirm', 'Missing: country, source link, source day']]);
await call('/api/staff/outreach/people', { method: 'PATCH', data: { ids: [missing.people[0].id], country: 'France' }, headers: admin }, 422);
assert.equal((await call('/api/staff/outreach/people', { method: 'PATCH', data: { ids: [missing.people[0].id], country: 'Ireland', sourceUrl: 'https://oldfirm.ie/team', sourceOn: day(-2) }, headers: admin })).changed, 1);
assert.equal((await call('/api/staff/outreach/people?q=oldfirm&show=ready', { headers: admin })).count, 1);
// Who may: bookings and a stranger get nothing, an admin not the owner's part.
for (const [path, method] of [['', 'GET'], ['/people', 'GET'], ['/answers', 'GET'], ['/rounds', 'POST'], ['/uploads', 'POST'], ['/never', 'POST'], ['/stop-all', 'POST'], ['/settings', 'PUT'], ['/allow', 'POST'], ['/test', 'POST'], ['/customers/eva', 'GET'], ['/numbers', 'GET']]) {
  for (const headers of [bookings, stranger]) await call('/api/staff/outreach' + path, { method, headers, ...(method === 'GET' ? {} : { data: {} }) }, 403);
  if (['/settings', '/allow', '/test'].includes(path)) await call('/api/staff/outreach' + path, { method, headers: admin, data: {} }, 403);
}
assert.ok(list("SELECT action, details FROM staff_activity WHERE action LIKE 'Outreach%'").every((one) => !/@/.test(one.details || '')), 'no address in the log');
clean();
assert.ok(at());
console.log('HR emails: texts, hours, ' + read_ + ' readings of answers, upload, lists and rights passed.');
