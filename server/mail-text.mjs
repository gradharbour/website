// The text of an employer's email, and the day and time in it. Nothing here is stored or sent: applydesk-autopilot.mjs reads the mail, mail-rules.mjs
// says what it means, employer-mail.mjs does what follows.
//   mailOpen(message)              Gmail's message with format=full: { body, calendar, calendarFile }. body: the plain text, or the HTML turned to text as
//                                  ApplyJet does it (words_of, tools/gmail_scan.py). calendar: the text of an invitation; calendarFile: the id of one to ask for.
//                                  links: true, the address of a link stands behind its words; page: true, the words of the HTML stand behind the plain ones where these have no link
//   mailCalendar(text, zone)       { start, end, noEnd, timeZone, location, link, cancelled } of the one meeting in a calendar file, or null
//   mailMeeting(text, from, zone)  the same from the words of the mail, and only when they name one day and one time, or null
//   mailLastDay(text, from)        the last day for a test or an answer ("by 12 January", "within 5 days"), or null
// A wrong day or time costs somebody an interview. So nothing is guessed: two days, two times, a weekday that does not fit, "05/01/2027", a zone with
// two meanings or no zone at a job abroad give null, and then a person writes it down.
const MAIL_PARTS = 100; // of one mail; what comes after that is not looked at
const MAIL_HTML = 200000; // letters of one part

// ---------- The parts ----------
function mailBytes(data, letters) {
  const text = String(data || '').slice(0, Math.ceil(letters * 4 / 3 / 4) * 4).replaceAll('-', '+').replaceAll('_', '/').replace(/[^A-Za-z0-9+/]/g, '');
  const binary = atob(text.slice(0, text.length - (text.length % 4 === 1 ? 1 : 0))), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
// Gmail gives most text as UTF-8, whatever the header says. When it is not, the header is right.
function mailDecoded(part, letters) {
  const bytes = mailBytes(part.body.data, letters);
  const charset = /charset="?([\w.:-]+)/i.exec((part.headers || []).find((item) => String(item?.name).toLowerCase() === 'content-type')?.value || '')?.[1];
  // A cut in the middle of a letter is no reason to doubt it.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes.length > 4 ? bytes.subarray(0, bytes.length - mailTornBytes(bytes)) : bytes); } catch { /* the header, then */ }
  try { return new TextDecoder(charset || 'windows-1252').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}
const mailFile = (data) => new TextDecoder().decode(mailBytes(data, 60000)); // a calendar file that Gmail gives on its own
function mailTornBytes(bytes) {
  for (let back = 1; back <= 3; back++) {
    const byte = bytes[bytes.length - back];
    if (byte >= 0xc0) return (byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2) > back ? back : 0;
    if (byte < 0x80) return 0;
  }
  return 0;
}
const MAIL_ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e', sbquo: '\u201a', ndash: '\u2013', mdash: '\u2014',
  hellip: '\u2026', bull: '\u2022', middot: '\u00b7', euro: '\u20ac', pound: '\u00a3', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', zwnj: '\u200c', zwj: '\u200d', shy: '\u00ad', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009',
  auml: '\u00e4', ouml: '\u00f6', uuml: '\u00fc', Auml: '\u00c4', Ouml: '\u00d6', Uuml: '\u00dc', szlig: '\u00df', aacute: '\u00e1', eacute: '\u00e9', iacute: '\u00ed', oacute: '\u00f3', uacute: '\u00fa', Aacute: '\u00c1', Eacute: '\u00c9',
  Iacute: '\u00cd', Oacute: '\u00d3', Uacute: '\u00da', agrave: '\u00e0', egrave: '\u00e8', acirc: '\u00e2', ecirc: '\u00ea', ocirc: '\u00f4', ccedil: '\u00e7', ntilde: '\u00f1' };
const mailUnescaped = (text) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));?/gi, (all, number, hex, name) => {
  if (name) return MAIL_ENTITY[name] ?? all;
  const code = number ? Number(number) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
});
// What stands between a mark and its end, taken out in one pass: a mail of thousands of open marks must not cost seconds.
function mailWithoutBlocks(page) {
  const open = /<(?:!--|(style|script|head)\b)/gi, never = {};
  let text = '', from = 0;
  for (let hit = open.exec(page); hit; hit = open.exec(page)) {
    const kind = (hit[1] || '--').toLowerCase(), close = new RegExp(hit[1] ? `</${kind}>` : '-->', 'gi');
    if (never[kind]) continue;
    close.lastIndex = open.lastIndex;
    if (!close.exec(page)) { never[kind] = true; continue; }
    text += page.slice(from, hit.index) + ' ';
    open.lastIndex = from = close.lastIndex;
  }
  return text + page.slice(from);
}
// The end of a paragraph stays an empty line: it ends a sentence too.
function mailUntagged(page) {
  const text = mailWithoutBlocks(page).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(?:p|div|li|tr|td|table|h\d)\s*>/gi, '\n\n'), end = text.lastIndexOf('>') + 1;
  return mailUnescaped(text.slice(0, end).replace(/<[^>]+>/g, ' ') + text.slice(end));
}
// The address of a link stands behind its words, for somebody who reads the whole email. The rules read it without: there an address is only noise.
const mailWithLinks = (page) => page.split(/<a(?=\s)/i).map((part, index) => {
  if (!index) return part;
  const end = part.indexOf('>'), close = part.search(/<\/a\s*>/i), link = end > 0 && end < 5000 ? /\bhref\s*=\s*["']?(https?:\/\/[^"'\s>]{1,2000})/i.exec(part.slice(0, end))?.[1] : null;
  return '<a' + (link && close > end ? part.slice(0, close) + ' ' + link + ' ' + part.slice(close) : part);
}).join('');
function mailOpen(message, { links = false, page: linked = false } = {}) {
  const parts = [], walk = (part, deep) => {
    if (!part || typeof part !== 'object' || parts.length >= MAIL_PARTS || deep > 12) return;
    parts.push(part);
    // An email that is attached to this one is somebody else's words.
    if (Array.isArray(part.parts) && String(part.mimeType || '').toLowerCase() !== 'message/rfc822') for (const inner of part.parts) walk(inner, deep + 1);
  };
  walk(message?.payload, 0);
  const type = (part) => String(part.mimeType || '').toLowerCase(), has = (part) => typeof part.body?.data === 'string' && part.body.data;
  const [plain, page] = ['text/plain', 'text/html'].map((kind) => parts.find((part) => type(part) === kind && has(part) && !part.filename));
  const isCalendar = (part) => type(part) === 'text/calendar' || type(part) === 'application/ics' || /\.ics$/i.test(part.filename || '');
  let body = plain ? mailDecoded(plain, 4 * MAIL_LETTERS) : '';
  // "Your mail program can not show this message" and nothing else stands in some text parts.
  if (page && (body.trim().length < 60 || (linked && !/https:\/\//i.test(body)))) { const html = mailDecoded(page, MAIL_HTML), text = mailUntagged(links ? mailWithLinks(html) : html); if (body.trim().length >= 60) body += '\n\n' + text; else if (text.trim().length > body.trim().length) body = text; }
  const calendar = parts.find((part) => isCalendar(part) && has(part));
  const file = !calendar && parts.find((part) => isCalendar(part) && /^[\w-]{3,2000}$/.test(part.body?.attachmentId || '') && Number(part.body.size) < 100000);
  // Long runs of spaces and empty lines, as the HTML of newsletters has them, say nothing and take the rules a hundred times as long.
  body = body.replace(/[\u034f \t\u00a0\u200b-\u200d\u2007\u00ad]{3,}/g, '  ').replace(/\n[ \t]*\n\s+/g, '\n\n');
  return { body: body.slice(0, 2 * MAIL_LETTERS), calendar: calendar ? mailDecoded(calendar, 60000) : '', calendarFile: file ? file.body.attachmentId : null };
}

// ---------- Days and times ----------
const MAIL_MONTHS = { jan: 1, januar: 1, january: 1, feb: 2, februar: 2, february: 2, mar: 3, march: 3, 'm\u00e4rz': 3, marz: 3, apr: 4, april: 4, may: 5, mai: 5, jun: 6, june: 6, juni: 6, jul: 7, july: 7, juli: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, okt: 10, oktober: 10, nov: 11, november: 11, dec: 12, december: 12, dez: 12, dezember: 12 };
const MAIL_MONTH = '(' + Object.keys(MAIL_MONTHS).sort((a, b) => b.length - a.length).join('|') + ')';
const MAIL_WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, son: 0, die: 2, mit: 3, don: 4, fre: 5, sam: 6 };
const MAIL_WEEKDAY = /\b(mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b|\b(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\b/gi;
const mailWeekday = (word) => (/^mon/i.test(word) ? 1 : MAIL_WEEKDAYS[word.slice(0, 3).toLowerCase()]);
const MAIL_DAY = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s+(?:of\\s+)?${MAIL_MONTH}\\b\\.?(?:,?\\s+(20\\d\\d)\\b)?|\\b${MAIL_MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,?\\s+(20\\d\\d)\\b)?|\\b(20\\d\\d)-(\\d\\d)-(\\d\\d)\\b`, 'gi');
const MAIL_NUMBER_DAY = /\b\d{1,2}[/.-]\d{1,2}[/.-](?:20)?\d\d\b/;
const MAIL_CLOCK = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:([ap])\.?m\b\.?|uhr\b)?|\b(1[0-2]|[1-9])\s*([ap])\.?m\b\.?|\b([01]?\d|2[0-3])\s*uhr\b|\b(noon|midday)\b/gi;
// The short names only in capital letters: "et", "ist" and "est" are words too.
const MAIL_ZONES = [[/\b(?:irish|dublin) (?:standard |local )?time\b/i, 'Europe/Dublin'], [/\b(?:uk|british|london) (?:standard |summer |local )?time\b/i, 'Europe/London'], [/\bBST\b/, 'Europe/London'],
  [/\b(?:GMT|UTC)\b(?!\s*[+-])/, 'UTC'], [/\bcentral european (?:summer |standard )?time\b|\bberlin time\b/i, 'Europe/Berlin'], [/\b(?:CET|CEST|MEZ|MESZ)\b/, 'Europe/Berlin'],
  [/\beastern (?:standard |daylight )?time\b|\bnew york time\b/i, 'America/New_York'], [/\b(?:ET|EST|EDT)\b/, 'America/New_York'], [/\bpacific (?:standard |daylight )?time\b/i, 'America/Los_Angeles'], [/\b(?:PT|PST|PDT)\b/, 'America/Los_Angeles'],
  [/\bindian? (?:standard )?time\b/i, 'Asia/Kolkata']];
const MAIL_ZONE_DOUBT = /\b(?:IST|CST|CDT|MST|MDT|AEST|AEDT|SGT|HKT|JST)\b|\b(?:GMT|UTC)\s*[+-]\s*\d|[+-]\d\d:\d\d\b|\b[Tt]ime ?zone\b/;
const MAIL_LAST = /(?:\bby\b|\bbefore\b|\buntil\b|\btill\b|\bbis(?: zum)?\b|\bno later than\b|\bdeadline(?: is)?\b|\bdue(?: on| by)?\b|\bexpires?(?: on)?\b|\bcloses?(?: on)?\b)[\s:,]*(?:the\s+)?(?:end of\s+)?(?:(?:on|midnight on|close of business on|\d{1,2}[:.]\d\d\s*(?:[ap]m)?(?: on)?|\d{1,2}\s*[ap]m(?: on)?)\s+)?(?:(?:mon|tues?|wednes|thurs?|fri|satur|sun)(?:day)?,?\s+)?(?:the\s+)?$/i;

// Every day the text names: { day, at, end, last }. last: how many letters before it say that it ends a time to answer ("by Friday "), -1 when none do. from: the moment the mail came; a day without a year is the next one.
function mailDays(text, from) {
  const days = [], came = new Date(from);
  for (const hit of text.matchAll(MAIL_DAY)) {
    const date = Number(hit[1] || hit[5] || hit[9]), month = hit[8] ? Number(hit[8]) : MAIL_MONTHS[(hit[2] || hit[4]).toLowerCase()];
    let year = Number(hit[3] || hit[6] || hit[7] || came.getUTCFullYear());
    const make = () => new Date(Date.UTC(year, month - 1, date, 12));
    if (!(hit[3] || hit[6] || hit[7]) && make().getTime() < came.getTime() - 2 * 86400000) year += 1;
    const day = make();
    if (day.getUTCMonth() !== month - 1 || day.getUTCDate() !== date) continue;
    days.push({ day: day.toISOString().slice(0, 10), at: hit.index, end: hit.index + hit[0].length, last: MAIL_LAST.exec(text.slice(Math.max(0, hit.index - 70), hit.index))?.[0].length ?? -1 });
  }
  return days;
}
function mailClocks(text) {
  const clocks = [];
  for (const hit of text.matchAll(MAIL_CLOCK)) {
    let [hour, minute, half] = hit[7] ? [12, 0, ''] : hit[1] ? [Number(hit[1]), Number(hit[2]), (hit[3] || '').toLowerCase()] : hit[4] ? [Number(hit[4]), 0, hit[5].toLowerCase()] : [Number(hit[6]), 0, ''];
    // "10.30" is a price or a number as often as a time.
    if (hit[1] && hit[0].includes('.') && !half && !/uhr/i.test(hit[0]) && !/\b(?:at|from|um|to|until)\s+$/i.test(text.slice(0, hit.index).slice(-8))) continue;
    if (half && hour > 12) continue;
    if (half === 'p' && hour < 12) hour += 12;
    if (half === 'a' && hour === 12) hour = 0;
    clocks.push({ time: String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0'), minutes: hour * 60 + minute, half, at: hit.index, end: hit.index + hit[0].length });
  }
  return clocks;
}
// The zone the words name, the one of the job when they name none, null when that is not clear.
function mailZone(text, usual) {
  const named = [...new Set(MAIL_ZONES.filter(([words]) => words.test(text)).map(([, zone]) => zone))];
  if (MAIL_ZONE_DOUBT.test(text) || named.length > 1) return null;
  return named[0] || usual || null;
}
const MAIL_MEETING_HOST = /(?:^|\.)(?:zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|webex\.com|whereby\.com|gotomeeting\.com|bluejeans\.com)$/i;
function mailMeetingLink(text) {
  for (const [found] of String(text || '').matchAll(/https:\/\/[^\s<>"')\]]{4,900}/g)) {
    try { const url = new URL(found.replace(/[.,;]+$/, '')); if (MAIL_MEETING_HOST.test(url.hostname) && url.href.length <= 900) return url.href; } catch { /* no address */ }
  }
  return '';
}
function mailMeeting(text, from, usual = null) {
  // "Please answer by Friday 8 January, 17:00" says nothing about the meeting.
  let own = text.replace(/https?:\/\/\S+/g, ' ');
  for (const { at, end, last } of mailDays(own, from).reverse()) if (last >= 0) own = own.slice(0, at - last) + ' ' + own.slice(end).replace(/^,?\s*(?:at\s+)?\d{1,2}(?:[:.]\d\d)?\s*(?:[ap]\.?m\.?)?(?=\W|$)/i, ' ');
  // "2 to 3 pm", "2 or 3 pm", "14 bis 15 Uhr": the first number is a time as well.
  own = own.replace(/\b(\d{1,2})(?:[.:](\d\d))?(\s*(?:-|\u2013|\u2014|\/|to|until|till|bis|and|or|und|oder)\s*)(?=\d{1,2}(?:[:.]\d\d)?\s*(?:[ap]\.?m\b|uhr\b))/gi, (_, hour, minute, link) => hour + ':' + (minute || '00') + link);
  const days = mailDays(own, from), clocks = mailClocks(own);
  if (MAIL_NUMBER_DAY.test(own) || new Set(days.map(({ day }) => day)).size !== 1 || !clocks.length) return null;
  const { day } = days[0], weekday = new Date(day + 'T12:00:00Z').getUTCDay();
  if ([...own.matchAll(MAIL_WEEKDAY)].some(([word]) => mailWeekday(word) !== weekday) || /\btomorrow\b|\bmorgen\b(?! ?s)/i.test(own)) return null;
  const times = [...new Map(clocks.map((clock) => [clock.time, clock])).values()];
  let [first, last] = times;
  if (times.length > 2 || (last && !/^\s*(?:-|\u2013|\u2014|to|until|till|bis|and ends at)\s*$/i.test(own.slice(first.end, last.at)))) return null;
  // "2 to 3pm", "10:30 - 11:15 am"
  if (last && !first.half && last.half === 'p' && first.minutes < 720 && first.minutes + 720 < last.minutes) first = { ...first, minutes: first.minutes + 720, time: String(Math.floor(first.minutes / 60) + 12).padStart(2, '0') + first.time.slice(2) };
  const minutes = last ? last.minutes - first.minutes : null, timeZone = mailZone(own, usual);
  if (!timeZone || (last && (minutes < 5 || minutes > 720))) return null;
  // Nobody meets at 3 in the night: "at 3" was written without "pm".
  if (first.minutes < 420 && !first.half) return null;
  const start = interviewMoment(day, first.time, timeZone);
  if (!start || start.getTime() <= from) return null;
  return { start: start.toISOString(), end: new Date(start.getTime() + (minutes || INTERVIEW_MINUTES) * 60000).toISOString(), noEnd: !last, timeZone, location: '', link: mailMeetingLink(text), cancelled: false };
}
function mailLastDay(text, from) {
  const own = text.replace(/https?:\/\/\S+/g, ' '), days = new Set(mailDays(own, from).filter((item) => item.last >= 0).map(({ day }) => day));
  const spans = [...own.matchAll(/\b(?:within|in the next|expires? in|valid for|have)\s+(?:the next\s+)?(\d{1,3}|two|three|four|five|seven|ten)\s+(?:(?:working|business|calendar)\s+)?(hour|day|week)s?\b/gi)];
  const number = (word) => ({ two: 2, three: 3, four: 4, five: 5, seven: 7, ten: 10 })[word.toLowerCase()] ?? Number(word);
  for (const [, count, unit] of spans) days.add(todayInDublin(from + number(count) * { hour: 1, day: 24, week: 168 }[unit.toLowerCase()] * 3600000));
  const [day] = days;
  return days.size === 1 && day >= todayInDublin(from) && Date.parse(day) - from < 120 * 86400000 ? day : null;
}

// ---------- A calendar file ----------
// The zones of Outlook have names of their own.
const MAIL_OUTLOOK_ZONES = { 'GMT Standard Time': 'Europe/London', 'Greenwich Standard Time': 'UTC', UTC: 'UTC', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw', 'E. Europe Standard Time': 'Europe/Chisinau', 'FLE Standard Time': 'Europe/Kiev', 'GTB Standard Time': 'Europe/Bucharest', 'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles', 'India Standard Time': 'Asia/Kolkata', 'Singapore Standard Time': 'Asia/Singapore',
  'Arabian Standard Time': 'Asia/Dubai', 'AUS Eastern Standard Time': 'Australia/Sydney', 'New Zealand Standard Time': 'Pacific/Auckland' };
function mailCalendar(file, usual = null) {
  const lines = String(file || '').slice(0, 60000).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n').slice(0, 1500), events = [];
  let event = null, inner = 0, method = '';
  for (const line of lines) {
    const cut = /^([A-Z-]+)((?:;[^:;="]+=(?:"[^"]*"|[^:;"]*))*):([\s\S]*)$/i.exec(line);
    if (!cut) continue;
    const [name, value] = [cut[1].toUpperCase(), cut[3].trim()];
    if (name === 'METHOD') method = value.toUpperCase();
    else if (name === 'BEGIN' && value.toUpperCase() === 'VEVENT') event = {};
    else if (name === 'END' && value.toUpperCase() === 'VEVENT') { if (event) events.push(event); event = null; inner = 0; }
    else if (event && name === 'BEGIN') inner += 1; // an alarm has a time and words of its own
    else if (event && name === 'END') inner -= 1;
    else if (event && !inner && !(name in event)) event[name] = { value, zone: /;TZID="?([^";:]+)/i.exec(cut[2])?.[1] };
  }
  const moment = (field) => {
    const hit = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)\d\d(Z?)$/.exec(field?.value || '');
    if (!hit) return null;
    if (hit[6]) { const date = new Date(`${hit[1]}-${hit[2]}-${hit[3]}T${hit[4]}:${hit[5]}:00Z`); return Number.isNaN(date.getTime()) ? null : { date, zone: null }; }
    let zone = field.zone ? MAIL_OUTLOOK_ZONES[field.zone] || field.zone.replace(/^\/[^/]+\/(?:[^/]+\/)?(?=[A-Z])/, '') : usual;
    try { zone = zone && new Intl.DateTimeFormat('en-IE', { timeZone: zone }).resolvedOptions().timeZone; } catch { zone = null; }
    if (!zone) return null;
    try { const date = interviewMoment(`${hit[1]}-${hit[2]}-${hit[3]}`, hit[4] + ':' + hit[5], zone); return date && { date, zone }; } catch { return null; }
  };
  const starts = new Set(events.map((item) => item.DTSTART?.value));
  if (!events.length || starts.size !== 1 || events[0].RRULE) return null;
  const [one] = events, start = moment(one.DTSTART), end = moment(one.DTEND);
  if (!start) return null;
  const plain = (field) => (field?.value || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim();
  const place = plain(one.LOCATION).slice(0, 250), minutes = end ? (end.date - start.date) / 60000 : 0, link = mailMeetingLink([place, plain(one.DESCRIPTION), plain(one['X-GOOGLE-CONFERENCE'])].join(' '));
  return { start: start.date.toISOString(), end: new Date(start.date.getTime() + (minutes >= 5 && minutes <= 720 ? minutes : INTERVIEW_MINUTES) * 60000).toISOString(), noEnd: !(minutes >= 5 && minutes <= 720),
    timeZone: start.zone || usual || 'UTC', location: /^https?:/i.test(place) ? '' : place, link, cancelled: method === 'CANCEL' || /^cancell?ed$/i.test(one.STATUS?.value || ''), title: plain(one.SUMMARY).slice(0, 200) };
}
