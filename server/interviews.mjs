// The interview of an application, said in one place. The customer's page, the calendar file, the emails and the reports ask here, so all of
// them name the same day, time and place. An interview is always part of a message from the employer:
//   application_updates.meeting_json   a message our team wrote down or the job tool sent (kind 'interview', or 'info' for a change of it)
//   job_mail_events.meeting_json       a message the older mailbox reader sorted (interview, interview-rescheduled, interview-cancelled)
// The messages are read from the oldest to the newest. The newest one that names a time says when it is, and the newest one about it says
// whether it still stands. A message without a time changes nothing, except after a cancellation or for a new time: then the old time is no
// longer true and there is none until a message names one.
//   PUT /api/staff/application-updates/:id/interview   body { interview: { state, day, time, minutes, timeZone, format, location, link, with } or null }
// The team writes or corrects the interview on the message that announced it. day, time and timeZone are what the employer wrote, so nobody
// counts hours; minutes is left out when the employer did not say how long it takes. { state: 'cancelled' } alone cancels the interview that
// an earlier message named. null takes it off this message. Whoever may write down a message may do this (staffNeed, staff.mjs). A message of
// the older mailbox reader is not changed: write down the employer's message again, with its interview (POST …/updates takes the same field).
const INTERVIEW_MAIL = { interview: 'confirmed', 'interview-rescheduled': 'moved', 'interview-cancelled': 'cancelled' };
const INTERVIEW_KINDS = ['interview', 'info']; // the kinds of a written-down message that can carry one
const INTERVIEW_MINUTES = 60; // the room a calendar entry takes when the employer did not say how long

// messages: { at, category, meeting (JSON text or null), mail: true for one of the mailbox reader }, the oldest first. On one day a message
// that somebody wrote down comes after the ones of the mailbox reader, because it has no time of day of its own.
function interviewFrom(messages) {
  const about = messages.map((item) => ({ ...item, said: jsonOr(item.meeting, null), place: todayInDublin(Date.parse(item.at)) + (item.mail ? 0 : 1) + item.at }))
    .filter((item) => (item.mail ? INTERVIEW_MAIL[item.category] : INTERVIEW_KINDS.includes(item.category) && (item.said || item.category === 'interview')))
    .sort((a, b) => (a.place < b.place ? -1 : Number(a.place > b.place)));
  let known = null;
  for (const { said, category, mail } of about) {
    const state = said?.state || (mail ? INTERVIEW_MAIL[category] : 'confirmed');
    if (said?.start) known = { ...said, state };
    else if (state === 'cancelled') known = known && { ...known, state };
    else if (state === 'moved' || known?.state === 'cancelled') known = null;
  }
  if (!known) return null;
  const { start, end, noEnd, timeZone, format = '', location = '', link = '', deadline = null, state } = known;
  return { start, end: noEnd ? null : end, timeZone, format, location, link, with: known.with || '', state, deadline };
}
// What the customer reads of it.
function interviewView(interview) {
  if (!interview) return null;
  const { start, end, timeZone, format, location, link, state } = interview;
  return { start, end, timeZone, format, location, link, with: interview.with, state };
}

// The interviews of these roles (matches.id, as a JSON list in one bound value): Map of role id -> what interviewFrom says. A message that the
// mailbox reader took for an invitation and the team put back is none (employerMisread, customer-services.mjs).
const interviewsOf = (db, roleIds) => interviewsBy((sql, ...values) => all(stmt(db, sql, ...values)), roleIds);
async function interviewsBy(read, roleIds) {
  if (!roleIds.length) return new Map();
  const ids = JSON.stringify(roleIds);
  const [messages, mail] = await Promise.all([read(`SELECT a.match_id AS id, u.received_at AS at, u.category, u.meeting_json AS meeting, 0 AS mail
      FROM application_updates u JOIN applications a ON a.id = u.application_id
      WHERE a.match_id IN (SELECT value FROM json_each(?1)) AND u.category IN ('interview', 'info') ORDER BY u.received_at, u.created_at`, ids),
    read(`SELECT e.work_id AS id, e.received_at AS at, e.category, e.meeting_json AS meeting, 1 AS mail FROM job_mail_events e LEFT JOIN applications a ON a.match_id = e.work_id
      WHERE e.work_id IN (SELECT value FROM json_each(?1)) AND (e.category = 'interview-cancelled' OR (e.category IN ('interview', 'interview-rescheduled')
        AND (a.id IS NULL OR a.first_interview_at IS NOT NULL OR (a.status <> 'submitted' AND NOT EXISTS (SELECT 1 FROM application_status_events s
          WHERE s.application_id = a.id AND s.status = 'submitted' AND s.occurred_at >= e.received_at)))))
      ORDER BY e.received_at, e.provider_id`, ids)]);
  const of = new Map(roleIds.map((id) => [id, []]));
  for (const message of [...mail, ...messages]) of.get(message.id)?.push(message);
  return new Map([...of].map(([id, list]) => [id, interviewFrom(list)]));
}

// The newest word of the employer on the application a is a no, also when nobody has changed its status yet. The customer's page says the same
// (refused, dist/customer-job.js); customerProgress has the rule in code. A no that the mailbox reader took from an email sets the status itself.
const EMPLOYER_REFUSED = `COALESCE((SELECT y.category FROM (SELECT category, received_at AS at, 1 AS place FROM application_updates WHERE application_id = a.id
        UNION ALL SELECT category, received_at, 0 FROM job_mail_events WHERE work_id = a.match_id AND category NOT IN ('receipt', 'review')) y
        ORDER BY y.at DESC, y.place DESC LIMIT 1), '') = 'rejection'`;

// The interviews that stand, for the lists of the team (operations-views.mjs, application-admin.mjs): what the customer's page says of them, so
// a cancelled one is none, and neither is one of a role whose employer said no after it. range: { start, end } keeps the ones that start in that
// time. Without it the roles that wait for a time are in it too (interview: null). pilot: only the roles of the controlled pilot.
// customer, role: only theirs.
// Rows: { id (applications.id), matchId, candidateId, email, customer, company, role, board, interview }.
async function interviewRoles(base, { range = null, pilot = null, customer = null, role = null } = {}) {
  const db = gatherReads(base);
  const about = (table, cause) => `SELECT ${cause} AS matchId FROM ${table} WHERE x.meeting_json IS NOT NULL
      AND (?1 IS NULL OR (julianday(json_extract(x.meeting_json, '$.start')) >= julianday(?1) AND julianday(json_extract(x.meeting_json, '$.start')) < julianday(?2)))`;
  const rows = await all(stmt(db, `SELECT a.id, m.id AS matchId, m.candidate_id AS candidateId, c.email, m.company, m.role, COALESCE(${CUSTOMER_NAME}, c.email) AS customer,
      json_extract(dw.vacancy_json, '$.pilotBoard') AS board
    FROM (${about('application_updates x JOIN applications b ON b.id = x.application_id', 'b.match_id')} UNION ${about('job_mail_events x', 'x.work_id')}
      ${range ? '' : "UNION SELECT match_id FROM applications WHERE status = 'interview'"}) w
    JOIN matches m ON m.id = w.matchId JOIN applications a ON a.match_id = m.id JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS}
    LEFT JOIN delegated_work dw ON dw.id = m.id
    WHERE a.status NOT IN ('rejected', 'withdrawn') AND (?5 IS NULL OR m.candidate_id = ?5) AND (?6 IS NULL OR m.id = ?6) AND (?3 IS NULL OR (c.email = ?3 AND json_extract(dw.vacancy_json, '$.pilotBoard') = ?4))
      AND NOT ${EMPLOYER_REFUSED}
    ORDER BY a.updated_at DESC, a.id LIMIT 500`, range?.start || null, range?.end || null, pilot?.candidate || null, pilot?.board || null, customer, role));
  const found = await interviewsOf(db, rows.map((row) => row.matchId));
  return rows.map((row) => ({ ...row, interview: found.get(row.matchId) })).filter(({ interview }) => {
    if (!interview) return !range;
    const start = Date.parse(interview.start);
    return interview.state !== 'cancelled' && (!range || (start >= Date.parse(range.start) && start < Date.parse(range.end)));
  });
}

// ---------- In words ----------
// Still to come: until it ends, or an hour after its start when nobody said how long it takes.
const interviewAhead = (interview, at = now()) => Boolean(interview?.start) && interview.state !== 'cancelled'
  && (interview.end ? Date.parse(interview.end) : Date.parse(interview.start) + INTERVIEW_MINUTES * 60000) > Date.parse(at);
// The Irish day of an interview that is still to come, or null.
const interviewDay = (interview) => (interviewAhead(interview) ? todayInDublin(Date.parse(interview.start)) : null);
// The two days a card or a row says of a role: of the interview to come (interviewOn) and the last one to answer an offer (offerUntil). Map of
// role id -> both, only for the roles that have one. read: the list of readTogether, so it goes in the same call as what else is asked for.
async function roleDays(read, roleIds) {
  if (!roleIds.length) return new Map();
  const [rows, interviews] = await Promise.all([read(`SELECT a.match_id AS id, a.status, CASE WHEN a.status = 'offer' THEN nullif(a.offer_until, '') END AS offerUntil, ${EMPLOYER_REFUSED} AS refused FROM applications a
    WHERE a.match_id IN (SELECT value FROM json_each(?)) AND a.status IN ('submitted', 'interview', 'offer')`, JSON.stringify(roleIds)), interviewsBy(read, roleIds)]);
  return new Map(rows.map((row) => [row.id, { interviewOn: row.refused ? null : interviewDay(interviews.get(row.id)), offerUntil: row.offerUntil }]).filter(([, days]) => days.interviewOn || days.offerUntil));
}
const interviewZone = (zone) => (zone === 'Europe/Dublin' ? 'Irish time' : zone === 'UTC' ? 'UTC' : zone.split('/').at(-1).replaceAll('_', ' ') + ' time');
// "Tuesday 5 January 2027, 14:00 (Irish time)": in the zone the employer used, as the customer's page says it.
// To make the two formats takes far more time than to use them, so they are kept by zone: a timeline can name a hundred interviews.
const interviewFormats = new Map();
function interviewWhen({ start, timeZone }) {
  if (!interviewFormats.has(timeZone)) interviewFormats.set(timeZone, [{ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }]
    .map((options) => new Intl.DateTimeFormat('en-IE', { timeZone, ...options })));
  const [day, time] = interviewFormats.get(timeZone).map((format) => format.format(new Date(start)));
  return day.replace(',', '') + ', ' + time + ' (' + interviewZone(timeZone) + ')';
}

// The lines of an email about it.
function interviewLines(interview) {
  if (!interview?.start) return '';
  const { start, end, timeZone, format, location, link, deadline } = interview;
  const words = (moment) => interviewWhen({ start: moment, timeZone });
  const [from, until] = [words(start), end && !interview.noEnd ? words(end) : null];
  const clock = (text) => text.match(/, (\d\d:\d\d) /)[1];
  return ['Interview: ' + (until ? from.replace(' (', ' to ' + (until.split(',')[0] === from.split(',')[0] ? clock(until) : until.replace(/ \(.*$/, '')) + ' (') : from),
    format && 'Format: ' + format, location && 'Place: ' + location, link && 'Link: ' + link, interview.with && 'With: ' + interview.with, deadline && 'Reply by: ' + words(deadline)].filter(Boolean).join('\n');
}

// One entry for a calendar, at most 75 bytes a line as calendars want it. A calendar takes a newer file for the same entry only when its SEQUENCE
// is not lower than before, so that number is the time the file was made (as crmIcs, crm.mjs): it also goes up when a message was deleted.
function interviewCalendar(role, interview) {
  const clean = (value) => String(value).replaceAll('\\', '\\\\').replace(/\r?\n/g, '\\n').replaceAll(';', '\\;').replaceAll(',', '\\,');
  const date = (value) => new Date(value).toISOString().replaceAll(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const cancelled = interview.state === 'cancelled';
  const made = new Date();
  const end = interview.end || new Date(Date.parse(interview.start) + INTERVIEW_MINUTES * 60000);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GradHarbour//Interview//EN', 'METHOD:' + (cancelled ? 'CANCEL' : 'PUBLISH'), 'BEGIN:VEVENT', 'UID:' + role.id + '@gradharbour',
    'DTSTAMP:' + date(made), 'SEQUENCE:' + Math.floor((made - Date.UTC(2026, 0, 1)) / 1000), 'DTSTART:' + date(interview.start), 'DTEND:' + date(end), 'SUMMARY:' + clean('Interview for ' + role.role + ' at ' + role.company),
    'DESCRIPTION:' + clean(interviewLines(interview)), 'STATUS:' + (cancelled ? 'CANCELLED' : 'CONFIRMED'), ...(interview.location || interview.link ? ['LOCATION:' + clean(interview.location || interview.link)] : []),
    'END:VEVENT', 'END:VCALENDAR', ''];
  const encoder = new TextEncoder();
  return lines.map((line) => {
    const parts = [];
    let part = '';
    for (const letter of line) {
      if (encoder.encode(part + letter).length > 75) { parts.push(part); part = ' '; }
      part += letter;
    }
    return [...parts, part].join('\r\n');
  }).join('\r\n');
}

// The calendar file of a role, for its customer only.
async function interviewCalendarRoute(env, user, roleId) {
  const role = await stmt(env.DB, 'SELECT id, company, role FROM matches WHERE id = ? AND candidate_id = ?', roleId, user.id).first();
  if (!role) fail(404, 'Interview calendar entry not found.');
  const interview = (await interviewsOf(gatherReads(env.DB), [role.id])).get(role.id);
  if (!interview) fail(404, 'Interview time has not been confirmed.');
  return new Response(interviewCalendar(role, interview), {
    headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="GradHarbour-interview.ics"', 'cache-control': 'private, no-store' },
  });
}

// ---------- The team writes it ----------
// The moment a clock in this zone shows this day and time. Null when it never does: the hour that is left out when summer time starts.
function interviewMoment(day, time, timeZone) {
  const wall = (date) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
      .formatToParts(new Date(date)).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
  const wanted = Date.parse(day + 'T' + time + ':00Z');
  let moment = wanted - (wall(wanted) - wanted);
  moment -= wall(moment) - wanted;
  return wall(moment) === wanted ? new Date(moment) : null;
}

// One interview as the team sends it, as the JSON text of meeting_json. before: what the message said until now.
function interviewText(input, before = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(422, 'Send the interview with its day, time and time zone.');
  const state = input.state ?? 'confirmed';
  if (!ENGINE_MEETING_STATES.includes(state)) fail(422, 'Choose whether the interview is confirmed, moved or cancelled.');
  const { day = '', time = '' } = input;
  if (state === 'cancelled' && !day && !time) return JSON.stringify(before?.start ? { ...before, state } : { state });
  const date = /^\d{4}-\d\d-\d\d$/.test(day) ? new Date(day + 'T12:00:00Z') : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day || Math.abs(date.getTime() - Date.now()) > 2 * 366 * 86400000) fail(422, 'Enter the day of the interview.');
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(422, 'Enter the time of the interview, such as 14:30.');
  const zone = field(input.timeZone, 'Time zone', 80) || 'Europe/Dublin';
  let timeZone;
  try { timeZone = new Intl.DateTimeFormat('en-IE', { timeZone: zone }).resolvedOptions().timeZone; } catch { fail(422, 'Choose a time zone from the list, such as Europe/Dublin.'); }
  const start = interviewMoment(day, time, timeZone);
  if (!start) fail(422, 'The clocks change at that time, so it does not exist on this day. Check the time.');
  const noEnd = input.minutes === undefined || input.minutes === null || input.minutes === '';
  const minutes = noEnd ? INTERVIEW_MINUTES : Number(input.minutes);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) fail(422, 'Enter how long the interview takes, from 5 to 720 minutes, or leave it empty.');
  const line = (value, label, max) => field(value, label, max).replace(/\s+/g, ' ');
  const text = JSON.stringify({ start: start.toISOString(), end: new Date(start.getTime() + minutes * 60000).toISOString(), ...(noEnd ? { noEnd: true } : {}), timeZone,
    format: line(input.format, 'Format', 100), location: line(input.location, 'Place', 250), link: httpsUrl(input.link, 'Link'), deadline: before?.deadline || null,
    with: line(input.with, 'With whom', 200), state });
  if (text.length > 1950) fail(422, 'This link is too long to keep. Send the short link of the meeting.');
  return text;
}
// The interview of a message as the team's form shows it, or null.
function interviewForm(text) {
  const meeting = jsonOr(text, null);
  if (!meeting) return null;
  const { start, end, noEnd, timeZone, format = '', location = '', link = '', state = 'confirmed' } = meeting;
  if (!start) return { state };
  const [day, time] = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(start)).split(' ');
  return { state, day, time, minutes: noEnd || !end ? null : Math.round((Date.parse(end) - Date.parse(start)) / 60000), timeZone, format, location, link, with: meeting.with || '' };
}

// An email about the message says the interview as it is now (mailUpdateAgain, customer-mail.mjs).
async function staffInterviewRoute(request, env, user, updateId) {
  if (request.method !== 'PUT') fail(405, 'Use PUT to write the interview of a message.');
  const db = env.DB;
  const data = await readJson(request, 8192);
  if (!('interview' in data)) fail(422, 'Send the interview, or null to take it off this message.');
  const row = await stmt(db, `SELECT u.id, u.application_id AS applicationId, u.candidate_id AS candidateId, u.category, u.meeting_json AS meeting, a.match_id AS roleId
    FROM application_updates u JOIN applications a ON a.id = u.application_id WHERE u.id = ?`, updateId).first();
  if (!row) fail(404, 'This message was not found.');
  if (data.interview !== null && !INTERVIEW_KINDS.includes(row.category)) fail(422, 'Only an interview invitation or an employer update can have an interview. Write down the employer’s message as one of them.');
  const before = jsonOr(row.meeting, null);
  const wanted = data.interview === null ? null : JSON.parse(interviewText(data.interview, before));
  const plain = (meeting) => JSON.stringify(interviewForm(meeting && JSON.stringify(meeting)));
  if (plain(before) !== plain(wanted)) {
    // was: the interview as the form was opened with. A form that stood open while a teammate saved does not write over their words.
    const parts = (form) => JSON.stringify(Object.entries(form || {}).sort());
    if ('was' in data && parts(data.was) !== parts(JSON.parse(plain(before)))) fail(409, 'A teammate just changed this interview. Load it again and check it.');
    const at = now();
    const [saved] = await batch(db, [
      // Only over what was read here: two people who correct it at once do not lose each other's words.
      stmt(db, 'UPDATE application_updates SET meeting_json = ?1 WHERE id = ?2 AND meeting_json IS ?3 RETURNING id', wanted && JSON.stringify(wanted), row.id, row.meeting),
      trackActivity(db, user.isAgent ? 'agent' : 'staff', user, wanted ? 'Employer update interview saved' : 'Employer update interview removed', row.applicationId, at,
        { candidateId: row.candidateId, afterWrite: true, details: { state: wanted?.state || null, start: wanted?.start || null, before: before?.start || null } }),
      // An invitation that named no day made a task to write it down (employer-mail.mjs): that is done now.
      ...(wanted?.start ? [stmt(db, `UPDATE staff_tasks SET status = 'done', done_at = ?1, updated_at = ?1 WHERE status <> 'done' AND substr(title, 1, 16) = 'Write down when:'
        AND id = (SELECT task_id FROM employer_mails WHERE update_id = ?2) AND EXISTS (SELECT 1 FROM application_updates WHERE id = ?2 AND meeting_json = ?3)`, at, row.id, JSON.stringify(wanted))] : []),
    ]);
    if (!saved.results?.length) fail(409, 'A teammate just changed this interview. Load it again and check it.');
    try { await mailUpdateAgain(env, row.id); } catch (error) { console.error('The email about an interview was not written again:', error?.name || 'Error'); }
  }
  const update = await stmt(db, `SELECT ${UPDATE_COLUMNS} FROM application_updates u WHERE u.id = ?`, row.id).first();
  return json({ update: updateView(update), interview: interviewView((await interviewsOf(gatherReads(db), [row.roleId])).get(row.roleId)) });
}
