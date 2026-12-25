// The text of an employer's email and the day in it (mail-text.mjs): parts, letters, calendar files, clock changes and time zones. Nothing is guessed: where a day,
// a time or a zone is not clear the answer is null, and a person writes it down.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const names = 'mailOpen, mailCalendar, mailMeeting, mailLastDay, mailUntagged';
const load = async () => import('data:text/javascript,' + encodeURIComponent([...await Promise.all(['mail-words', 'mail-rules', 'mail-text'].map((name) => readFile(new URL('./' + name + '.mjs', import.meta.url), 'utf8'))),
  cut(await readFile(new URL('./interviews.mjs', import.meta.url), 'utf8'), 'function interviewMoment', '\n}\n'), 'const INTERVIEW_MINUTES = 60;',
  cut(await readFile(new URL('./candidates.mjs', import.meta.url), 'utf8'), 'const dublinDate', '\n}\n', 'function todayInDublin'), `export { ${names} };`].join('\n')));
function cut(text, from, to, over = from) { const lines = text.replaceAll('\r\n', '\n'), at = lines.indexOf(from); assert.ok(at >= 0, from); return lines.slice(at, lines.indexOf(to, lines.indexOf(over)) + to.length); }
const { mailOpen, mailCalendar, mailMeeting, mailLastDay } = await load();

const b64 = (text, code = 'utf8') => Buffer.from(text, code).toString('base64url');
const part = (mimeType, text, more = {}) => ({ mimeType, filename: '', body: { data: typeof text === 'string' ? b64(text) : Buffer.from(text).toString('base64url') }, ...more });
const open = (payload) => mailOpen({ payload });
// An email that somebody attached to this one has words of its own, and they are not what this one says.
assert.match(open({ mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/html', filename: '', body: { data: Buffer.from('<p>Here is the email that I told you about on the phone this morning. Kind regards, Aoife</p>').toString('base64url') } },
  { mimeType: 'message/rfc822', filename: 'old.eml', body: { attachmentId: 'x' }, parts: [{ mimeType: 'text/plain', filename: '', body: { data: Buffer.from('Unfortunately you have not been selected for this role, and we wish you the best of luck.').toString('base64url') } }] }] }).body, /^\s*Here is the email/);

// ---------- Parts ----------
assert.equal(open(part('text/plain', 'Hello Aoife')).body, 'Hello Aoife');
assert.equal(open({ mimeType: 'multipart/alternative', parts: [part('text/plain', 'The plain words of this email are long enough to be the ones that count here.'), part('text/html', '<p>Other</p>')] }).body.startsWith('The plain words'), true);
assert.match(open({ mimeType: 'multipart/alternative', parts: [part('text/plain', 'See the HTML version.'), part('text/html', '<html><head><title>x</title></head><style>p{color:red}</style><p>Unfortunately you were not selected for the role we talked about.</p><p>Bye</p></html>')] }).body, /Unfortunately you were not selected for the role we talked about\.\s*\n\n\s*Bye/);
assert.equal(open(part('text/html', 'A&amp;B &#8364;5 &#x1F600; &uuml;ber &unknown; &#0; <b>x</b><br>y')).body.replace(/ +/g, ' '), 'A&B €5 😀 über &unknown; \ufffd x \ny');
assert.equal(open(part('text/plain', Buffer.from('M\u00fcller', 'latin1'), { headers: [{ name: 'Content-Type', value: 'text/plain; charset=ISO-8859-1' }] })).body, 'Müller');
assert.equal(open(part('text/plain', 'Здравствуйте', { headers: [{ name: 'Content-Type', value: 'text/plain; charset="no-such"' }] })).body, 'Здравствуйте');
for (const payload of [undefined, null, {}, { parts: 'x' }, { mimeType: 'text/plain' }, { mimeType: 'text/plain', body: {} }, { mimeType: 'text/plain', body: { data: '%%%' } }, { mimeType: 'text/plain', body: { data: 'A' } }]) assert.equal(typeof open(payload).body, 'string');
const deep = part('text/plain', 'too deep'); let nest = deep; for (let i = 0; i < 400; i += 1) nest = { mimeType: 'multipart/mixed', parts: [nest] };
assert.equal(open(nest).body, '');
assert.equal(open({ mimeType: 'multipart/mixed', parts: Array.from({ length: 500 }, (_, i) => part('image/png', 'x', { filename: i + '.png' })) }).body, '');
assert.equal(open({ mimeType: 'multipart/mixed', parts: [part('text/plain', 'the CV', { filename: 'cv.txt' }), part('text/plain', 'the mail')] }).body, 'the mail', 'a text file that came with it is not the mail');
{ const at = performance.now(), big = open(part('text/plain', 'Unfortunately 😀 ü '.repeat(300000))); assert.ok(big.body.length <= 40000 && !big.body.includes('\ufffd')); open(part('text/html', '<div>'.repeat(200000))); open(part('text/html', '<'.repeat(400000))); open(part('text/html', '<style>'.repeat(60000))); open(part('text/html', '<!--'.repeat(80000))); assert.ok(performance.now() - at < 3000, 'a mail of megabytes: ' + (performance.now() - at)); }

{ const at = performance.now(); for (const text of [' '.repeat(300000), '\n'.repeat(100000), ' \n \u00a0'.repeat(30000), '\u200b \u200c\u00ad'.repeat(30000)]) assert.ok(open(part('text/plain', text)).body.length < 60000 && open(part('text/plain', 'a' + text + 'b')).body.length < 10); assert.ok(performance.now() - at < 1500, 'runs of spaces and empty lines are cut short'); }
assert.equal(open(part('text/plain', 'One\n \n\n\n  two\n three    four')).body, 'One\n\ntwo\n three  four');

// ---------- Calendar files ----------
const ics = (lines, method = 'REQUEST') => ['BEGIN:VCALENDAR', 'METHOD:' + method, 'BEGIN:VTIMEZONE', 'TZID:Europe/Dublin', 'BEGIN:STANDARD', 'DTSTART:19701025T020000', 'END:STANDARD', 'END:VTIMEZONE', 'BEGIN:VEVENT', ...lines, 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'DESCRIPTION:Reminder', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const winter = mailCalendar(ics(['SUMMARY:Interview\\, Acme', 'DTSTART;TZID=Europe/Dublin:20270105T140000', 'DTEND;TZID=Europe/Dublin:20270105T144500', 'LOCATION:1 Main Street\\, Dub', ' lin', 'DESCRIPTION:Join https://acme.zoom.us/j/123?pwd=x']));
assert.deepEqual([winter.start, winter.end, winter.timeZone, winter.location, winter.link, winter.cancelled, winter.title], ['2027-01-05T14:00:00.000Z', '2027-01-05T14:45:00.000Z', 'Europe/Dublin', '1 Main Street, Dublin', 'https://acme.zoom.us/j/123?pwd=x', false, 'Interview, Acme']);
assert.equal(mailCalendar(ics(['DTSTART;TZID=Europe/Dublin:20270705T140000'])).start, '2027-07-05T13:00:00.000Z', 'summer time');
assert.equal(mailCalendar(ics(['DTSTART:20270105T140000Z']), 'Europe/Dublin').timeZone, 'Europe/Dublin');
assert.equal(mailCalendar(ics(['DTSTART;TZID=Eastern Standard Time:20270105T090000'])).start, '2027-01-05T14:00:00.000Z', 'the names of Outlook');
assert.equal(mailCalendar(ics(['DTSTART;TZID="India Standard Time":20270105T093000'])).start, '2027-01-05T04:00:00.000Z');
assert.equal(mailCalendar(ics(['DTSTART:20270105T140000Z'], 'CANCEL')).cancelled, true);
for (const [why, lines] of Object.entries({ 'a whole day': ['DTSTART;VALUE=DATE:20270105'], 'no zone': ['DTSTART:20270105T140000'], 'an unknown zone': ['DTSTART;TZID=Moon/Base:20270105T140000'], 'the hour that does not exist': ['DTSTART;TZID=Europe/Dublin:20270328T013000'],
  'every week': ['DTSTART:20270105T140000Z', 'RRULE:FREQ=WEEKLY'], 'no day': ['SUMMARY:x'], 'month 13': ['DTSTART:20271305T140000Z'], 'nonsense': ['DTSTART:soon'] })) assert.equal(mailCalendar(ics(lines)), null, why);
assert.equal(mailCalendar(ics(['DTSTART:20270105T140000Z', 'END:VEVENT', 'BEGIN:VEVENT', 'DTSTART:20270106T140000Z'])), null, 'two meetings');
for (const text of ['', null, 'x', 'BEGIN:VEVENT', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART', ':'.repeat(50000), ('A;B=' + '"'.repeat(20000)), 'BEGIN:VEVENT\n'.repeat(9000)]) assert.equal(mailCalendar(text), null);

// ---------- Days in the words ----------
const came = Date.parse('2026-12-20T10:00:00Z'), home = 'Europe/Dublin';
const start = (text, zone = home, from = came) => mailMeeting(text, from, zone)?.start ?? null;
for (const [text, wanted] of Object.entries({
  'We would like to meet you on Tuesday 5 January 2027 at 14:00.': '2027-01-05T14:00:00.000Z', 'Tuesday, January 5th at 2pm': '2027-01-05T14:00:00.000Z', 'Date: 5 Jan 2027\nTime: 2.30 pm': '2027-01-05T14:30:00.000Z',
  '2027-01-05, 14:00 to 14:45': '2027-01-05T14:00:00.000Z', '5 January, 2 to 3 pm': '2027-01-05T14:00:00.000Z', '5 January between 2 and 3 pm': null, '5. Januar, 14 bis 15 Uhr': '2027-01-05T14:00:00.000Z', '5 January, 11 - 1 pm': '2027-01-05T11:00:00.000Z', '5 January, 2:00 - 3:00 pm': '2027-01-05T14:00:00.000Z', '5 January at 9am - 10am': '2027-01-05T09:00:00.000Z', 'Dienstag, 5. Januar 2027 um 14 Uhr': '2027-01-05T14:00:00.000Z',
  'On 6 July 2027 at 10:00': '2027-07-06T09:00:00.000Z', '5 January at 10:00 CET': '2027-01-05T09:00:00.000Z', '5 January at 10:00 (UK time)': '2027-01-05T10:00:00.000Z', '5 January at 10:00 EST': '2027-01-05T15:00:00.000Z',
  'Your interview is on 5 January at 14:00. Please answer by Monday 4 January, 17:00.': '2027-01-05T14:00:00.000Z', '5 January at noon': '2027-01-05T12:00:00.000Z', 'We meet on 5 January at 14:00, so 5 January 14:00 it is.': '2027-01-05T14:00:00.000Z' })) assert.equal(start(text), wanted, text);
for (const text of ['Are you free on Tuesday 5 January at 14:00 or Wednesday 6 January at 10:00?', '5 January at 10:00, 11:00 or 12:00', '5 January at 2 or 3 pm', '5 January at 2.30 or 3 pm', '5 January, 2, 3 or 4 pm', 'Wednesday 5 January 2027 at 14:00', '05/01/2027 at 14:00', '01/05/2027 2pm', 'Tuesday at 14:00', 'Tomorrow at 14:00', '5 January',
  'at 14:00', '5 January at 10:00 IST', '5 January at 10:00 GMT+2', '5 January at 3:00', '30 February at 14:00', '28 March 2027 at 01:30 am', 'Please answer by 5 January, 14:00', '1 December 2026 at 14:00', '5 January, 14:00 for 3.50 euro and 12.30', '5 January at 10:00 CET, 9:00 Irish time', '']) {
  if (text === '5 January, 14:00 for 3.50 euro and 12.30') { assert.equal(start(text), '2027-01-05T14:00:00.000Z', 'a price is no time'); continue; }
  assert.equal(start(text), null, 'not clear: ' + text);
}
assert.equal(start('5 January at 10:00', null), null, 'no zone, and the job is not in Ireland or the United Kingdom');
assert.equal(mailMeeting('5 January at 10:00, https://teams.microsoft.com/l/meetup-join/19%3ameeting', came, home).link, 'https://teams.microsoft.com/l/meetup-join/19%3ameeting');
assert.equal(mailMeeting('5 January at 10:00, https://zoom.us.evil.example/j/1 http://zoom.us/j/1', came, home).link, '');
assert.deepEqual([mailMeeting('5 January, 14:00 to 14:45', came, home).end, mailMeeting('5 January, 14:00 to 14:45', came, home).noEnd, mailMeeting('5 January, 14:00', came, home).noEnd], ['2027-01-05T14:45:00.000Z', false, true]);
for (const [text, wanted] of Object.entries({ 'Please finish the test by 12 January.': '2027-01-12', 'The deadline is Friday, 8 January 2027': '2027-01-08', 'Complete it within 5 days.': '2026-12-25', 'You have 72 hours.': '2026-12-23', 'The link expires in 7 days': '2026-12-27', 'no later than 5pm on 8 January': '2027-01-08',
  'The test is on 12 January.': null, 'by 8 January or before 12 January': null, 'Please do it soon.': null, 'by 1 December 2026': null, 'within 900 days': null })) assert.equal(mailLastDay(text, came), wanted, text);
{ const at = performance.now(); for (const text of ['5 '.repeat(9000), 'by '.repeat(6000), '5 January '.repeat(2000), '14:00 '.repeat(3000), 'within the next '.repeat(1500), '2027-01-'.repeat(2500)]) { mailMeeting(text, came, home); mailLastDay(text, came); } assert.ok(performance.now() - at < 2500, 'slow: ' + (performance.now() - at)); }
console.log('Mail text: parts, letters, calendar files, zones, clock changes and unclear days passed');
