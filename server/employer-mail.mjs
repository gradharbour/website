// What follows from an employer's email. applydesk-autopilot.mjs reads the mailbox, mail-rules.mjs says what an email means, mail-text.mjs finds the day in it.
// Here a clear answer from the employer acts by itself, once, and everything else waits for the person who has the customer: "What does this email say?".
//   no         the role is closed and the customer reads that it was not this one     interview  "Interview", with day, time and place when the email names them
//   test       a task with its last day                                               offer      the offer, and a task for the lead
//   needs      a task for today: the employer wants papers or an answer               receipt    the application is proven, nothing else
//   nothing    the email changes nothing
// It acts by itself only when the sender is proven and is the employer or a known application system, one application fits, the words are clear
// and the role still waits for this. A wrong no is the worst that can happen here, so a doubt never closes a role.
// One row of employer_mails for each email about an application (migration 0060): who, subject, day and the sentences that decided, never the email. A press of a
// person does the same as the rules (employerMailActs). "This was wrong" puts the role back where it was, and the same email never acts by itself again.
//   GET  /api/staff/employer-emails            the emails that wait for a person, then the newest others. ?customer= only of one customer, ?role= of one role
//   GET  /api/staff/employer-emails?box=       the job inbox: all of them or one kind (EMPLOYER_MAIL_BOXES), newest first, 40 at once; first: those that need an answer, or all when none does. &find= words, &customer=, &before= the next page
//   POST /api/staff/employer-emails/read       reads the mailboxes now that were not read in the last minutes, at most two in one press
//   GET  /api/staff/employer-emails/:id        one of them
//   GET  /api/staff/employer-emails/:id/whole  the whole email, out of the customer's Gmail in the moment somebody opens it. Nothing of it is kept here
//   POST /api/staff/employer-emails/:id        { act, answer, application, interview } or { act, undo: true }. act: as it was read, so nobody changes what changed meanwhile
//   POST /api/staff/employer-emails/undo       { update }: the same from the application, by the update that the email made. Also of an email from before this list existed
const EMPLOYER_MAIL_DAYS = 14; // an older invitation, test, offer or request is not work any more without a person looking at it
const EMPLOYER_MAIL_SAID = 500;
// category: how the message is written down on the application. from: where the application may stand for it; also: and for a person's answer. queue: where the role goes.
const EMPLOYER_MAIL_ANSWERS = {
  no: { name: 'no', category: 'rejection', status: 'rejected', from: ['submitted', 'interview'], also: ['offer'], queue: 'closed' },
  interview: { name: 'interview', category: 'interview', status: 'interview', from: ['submitted'], also: ['rejected'], queue: 'reply' },
  test: { name: 'test', category: 'assessment', from: [], also: [], queue: 'reply' },
  offer: { name: 'offer', category: 'offer', status: 'offer', from: ['submitted', 'interview'], also: ['rejected'], queue: 'reply' },
  needs: { name: 'needs something', category: 'info', from: [], also: [], queue: 'reply' },
  receipt: { name: 'application received', category: 'received', from: [], also: [] },
  nothing: { name: 'nothing', from: [], also: [] },
};
const EMPLOYER_MAIL_LABELS = { rejection: 'no', interview: 'interview', assessment: 'test', offer: 'offer', action: 'needs', acknowledgement: 'receipt' };
// Why a person reads it (why): unclear, which, address, sender, spam, program, long, old, over or moved. The words stand in dist/staff-mail.js.
// The interview does not stay where it was: it gets another time, or it is off.
const EMPLOYER_MAIL_SHIFT = /\b(?:re-?schedul\w*|new (?:time|date|slot)|mov(?:e|ed|ing) (?:your|the|our) (?:interview|call|meeting)|(?:interview|call|meeting) (?:has been|was|is|will be) moved|verschoben|verschieben)\b/i;
const EMPLOYER_MAIL_OFF = /\b(?:postpon\w*|cancel\w*|called off|put (?:off|back)|(?:can ?not|can't|can no longer|unable to) (?:make|attend|hold|keep|do)|no longer (?:able|available|possible|take place)|(?:another|a different) (?:time|date|day|slot)|abgesagt)\b/i;
const EMPLOYER_MAIL_MOVED = new RegExp(EMPLOYER_MAIL_SHIFT.source + '|' + EMPLOYER_MAIL_OFF.source, 'i');
// "If you need to reschedule", "To cancel, click here" stand under most invitations and move nothing.
const EMPLOYER_MAIL_CHOICE = /\b(?:if|in case|should you|you can|you may|feel free|unless|would you like|you (?:need|want|wish))\b|^\W*(?:to|need to|want to)\b/i;
const mailSaysMoved = (text, words) => text.replaceAll('\u2019', "'").split(/(?<=[.!?])\s+|\n+/).some((line) => [...line.matchAll(new RegExp(words.source, 'gi'))].some((hit) => {
  const before = line.slice(0, hit.index);
  return !EMPLOYER_MAIL_CHOICE.test(before) && !(/^(?:re-?schedule|cancel)$/i.test(hit[0]) && /^\W*$/.test(before));
}));
// Whoever writes to somebody on LinkedIn is in one of these emails with words and a name of his own: it proves LinkedIn, not the employer.
const EMPLOYER_MAIL_MEMBER = /^(?:messag|inmail|hit-reply|invitation|member)/;

// ---------- Deciding ----------
// Google checked that the address is not made up: DMARC, or a signature of the same domain when the employer has no DMARC.
function mailSenderProven(message, sender) {
  if (jobVerifiedSender(message, sender)) return true;
  const auth = jobSenderChecks(message).toLowerCase(), base = applydeskRegistrable(sender.split('@')[1]);
  return Boolean(base) && !/\bdmarc=fail\b/.test(auth)
    && [...auth.matchAll(/\bdkim=pass\b[^;]*?\bheader\.[id]=@?([a-z0-9.-]+)/g)].some(([, domain]) => applydeskRegistrable(domain) === base);
}
// The country of a job, for an email that names an hour and no time zone. Another country: a person looks.
const mailJobZone = (app) => (/\b(?:ireland|dublin|cork|galway|limerick|waterford|kilkenny|sligo|athlone|drogheda|dundalk)\b/i.test(app.location || '') && !/\bnorthern ireland\b/i.test(app.location) ? 'Europe/Dublin'
  : /\b(?:united kingdom|uk|great britain|england|scotland|wales|northern ireland|london|belfast|manchester|birmingham|edinburgh|glasgow|leeds|bristol)\b/i.test(app.location || '') ? 'Europe/London' : null);
// The sentences for the team: the ones that decided, or the first that say something (the subject stands beside them). Codes are hidden, and of a link only its site stays.
function mailSentencesFor(read, subject) {
  const plain = (text) => text.replace(/\s+/g, ' ').trim().toLowerCase(), said = read.said.filter((line) => plain(line) !== plain(subject));
  const lines = said.length ? said : read.own.split(/(?<=[.!?])\s+|\n+/).map((line) => line.trim()).filter((line) => line.length > 24 && !/^(?:dear|hi|hello|hey|good (?:morning|afternoon|day))\b/i.test(line));
  return mailHideCodes([...new Set(lines.map((line) => line.replace(/\s+/g, ' ').trim()))].slice(0, 2).join(' … ').replace(/https?:\/\/([^\s/?#]+)[^\s]*/gi, '$1')).slice(0, EMPLOYER_MAIL_SAID);
}
// What to do with one email. mail: { sender, author, subject, body, calendar, millis, proven, spam, tooLarge, robot }, apps: the customer's applications by id.
// Null: it is about none of them, or nothing to keep. choices: every application it can be about, app first, so a person can say that it was another one. Else { app, choices, label, answer, why, said, invitation, lastDay }; answer without why acts by itself.
function employerMailDecide(mail, apps, at) {
  const domain = mail.sender.split('@')[1], sent = [...apps.values()].filter((app) => app.since <= mail.millis);
  const roles = Object.fromEntries(sent.map((app) => [app.id, { company: app.company, role: app.role, status: app.status === 'submitted' ? 'applied' : app.status, date: app.sentOn }]));
  const read = mailSecondLook(mailRead({ sender: mail.author, subject: mail.subject, body: mail.body }, roles, sent.filter((app) => applydeskIsEmployer(app, domain)).map((app) => app.id)), mail.subject);
  if (!read.at.length || read.label === 'other') return null;
  const app = read.role ? apps.get(read.role) : null, known = applydeskRegistrable(domain) !== 'gradharbour.com' && (applydeskIsAts(domain) || APPLYDESK_SHARED_HOSTS.has(applydeskRegistrable(domain)))
    && !(applydeskRegistrable(domain) === 'linkedin.com' && EMPLOYER_MAIL_MEMBER.test(mail.sender));
  // The employer of the application itself: another one we wrote to, such as an agency, can name it as well.
  const own = (app ? [app] : read.at.map((id) => apps.get(id))).some((item) => applydeskIsEmployer(item, domain)), trusted = mail.proven && !mail.spam && (known || own);
  let answer = EMPLOYER_MAIL_LABELS[read.label] || null;
  // Somebody who is away answers by himself; a receipt comes that way too. What reads like a real answer is not thrown away: a person looks.
  if (mail.robot && !['receipt', 'no', 'interview', 'test', 'offer'].includes(answer)) return null;
  // Not from the employer: only what looks like an answer is worth a person's time. From the employer's own address, all but a receipt is.
  if (!trusted && (answer === 'receipt' || (!answer && !own))) return null;
  if (app?.status === 'withdrawn') return null;
  if (app?.status === 'rejected' && (['no', 'receipt'].includes(answer) || (!answer && read.signs === MAIL_WORDS.NOTHING))) return null;
  const invitation = mail.calendar && mailCalendar(mail.calendar, app && mailJobZone(app)), older = Boolean(app?.answeredAt && mail.millis < Date.parse(app.answeredAt));
  // The calendar takes the interview back that it brought.
  const calledOff = Boolean(invitation?.cancelled && app?.meeting?.start === invitation.start);
  if (calledOff || (!answer && invitation && !invitation.cancelled && /\binterview\b/i.test(invitation.title + ' ' + mail.subject))) answer = 'interview';
  // The day in an email that takes an interview away or moves it can be the old one. It counts only when it is another day than the one we know.
  const text = mail.subject + '\n' + read.own, dated = invitation?.start && (!invitation.cancelled || calledOff) ? invitation : null, off = invitation?.cancelled || mailSaysMoved(text, EMPLOYER_MAIL_OFF), moves = off || mailSaysMoved(text, EMPLOYER_MAIL_SHIFT);
  const words = answer === 'interview' && !dated && app && !off ? mailMeeting(text, mail.millis, mailJobZone(app)) : null, meeting = answer !== 'interview' ? null : dated || (words && moves && (!app.meeting?.start || app.meeting.start === words.start) ? null : words);
  const why = mailToProgram(text) ? 'program' : mail.tooLarge ? 'long' : mail.spam ? 'spam' : !mail.proven ? 'sender' : !trusted ? 'address' : !app ? 'which'
    : !answer || (mail.robot && answer !== 'receipt') || (!dated && mailInDoubt(read)) || (answer === 'no' && !mailSureNo(read)) || (answer === 'offer' && !/(?:^|; )offer:/.test(read.signs)) ? 'unclear'
      : answer === 'receipt' || older ? ''
        : app.status === 'rejected' || (answer === 'no' && app.status === 'offer') ? 'over'
          : answer === 'interview' && !meeting && moves ? 'moved'
            : answer !== 'no' && Date.parse(at) - mail.millis > EMPLOYER_MAIL_DAYS * 86400000 ? 'old' : '';
  return { app, choices: [...new Set([...(app ? [app.id] : []), ...read.at])].slice(0, 40), label: read.label, answer, why, older: older && !why, said: mailSentencesFor(read, mail.subject),
    meeting: meeting && employerMailMeeting(meeting, app?.meeting, calledOff), lastDay: ['test', 'needs', 'offer'].includes(answer) ? mailLastDay(text, mail.millis) : null };
}
// The interview as application_updates keeps it. What the message before said about the place stays when the new one only names the time.
function employerMailMeeting({ start, end, noEnd, timeZone, location, link }, known, calledOff) {
  const same = known?.start === start;
  return { start, end, ...(noEnd ? { noEnd: true } : {}), timeZone, format: known?.format || '', location: location || (same && known.location) || '', link: link || (same && known.link) || '', deadline: null, with: known?.with || '',
    state: calledOff ? 'cancelled' : known?.start && !same ? 'moved' : 'confirmed' };
}

// ---------- Doing ----------
// The time the employer wrote, for a task: "Tuesday 5 January 2027, 14:00 (Irish time)".
const employerMailTasks = {
  interview: (company, { meeting }) => (!meeting?.start ? ['Write down when: interview at ' + company, 'The email names no day and time that is sure. Look into the mailbox, agree on a time, then write it on the role.']
    : meeting.state === 'cancelled' ? ['Interview cancelled: ' + company, 'It was on ' + interviewWhen(meeting) + '. Look whether they name a new time.']
      : ['Interview at ' + company + ': ' + interviewWhen(meeting), 'Confirm it to the employer when they ask for that, and help the customer to prepare.']),
  test: (company, { lastDay }) => ['Test to do: ' + company, lastDay ? 'The last day for it is ' + lastDay + '.' : 'The email names no last day. Look into the mailbox today.'],
  offer: (company) => ['Offer from ' + company, 'Tell the customer today and talk about the answer with them.'],
  needs: (company) => ['Answer needed: ' + company, 'The employer asks for papers or for an answer. Look into the mailbox today.'],
};
const employerMailLink = (env, id) => automationOrigin(env) + '/staff#messages?email=' + id;
// A task that belongs to the lead of the customer, else to the owner of the queue. Its id says which email made it.
function employerMailTask(values, { id, title, notes, due, when }) {
  return workQuery(`INSERT OR IGNORE INTO staff_tasks (id, project_id, title, notes, status, priority, assignee_email, due_on, contact_email, enquiry_id, checklist, position, created_by, created_at, updated_at, done_at, candidate_id, match_id)
    SELECT :task, NULL, :title, :notes, 'todo', 'high', CASE WHEN EXISTS (SELECT 1 FROM candidates WHERE id = :customer AND lead_email IS NOT NULL) THEN NULL ELSE :owner END, :due, NULL, NULL, '[]', :place, 'applydesk', :at, :at, NULL, :customer,
      (SELECT match_id FROM applications WHERE id = :app) WHERE ${when}`, { ...values, task: id, title: title.slice(0, 160), notes: notes.slice(0, 2000), due, place: Date.parse(values.at) });
}
// Everything that one answer does, as one batch: all of it or nothing. The first statement that says 'done' wins; the others ask whether it was this one (mine).
//   mail: the row. app: { id, company, role, customer }. before: what act was. by: { user, person }. older: the role has a newer answer, so this one is only written down.
async function employerMailActs(env, mail, app, answer, { at, before, by, owner, meeting = null, lastDay = null, older = false }) {
  const db = env.DB, kind = EMPLOYER_MAIL_ANSWERS[answer], act = crypto.randomUUID(), person = by.person, user = by.user, moves = Boolean(kind.queue) && !older;
  const task = moves && employerMailTasks[answer]?.(app.company, { meeting, lastDay }), taskId = task && 'mail-' + mail.id + '-' + act.slice(0, 8);
  const values = { id: mail.id, act, before, answer, app: app?.id ?? null, at, by: person ? user.email : 'agent:applydesk', update: kind.category ? crypto.randomUUID() : null, task: taskId || null, customer: mail.candidateId, owner,
    meeting: meeting && answer === 'interview' ? JSON.stringify(meeting) : null, lastDay, status: moves ? kind.status ?? null : null, froms: JSON.stringify(person ? [...kind.from, ...kind.also] : kind.from),
    queue: moves ? kind.queue : null, sender: mail.sender, subject: mail.subject, received: mail.receivedAt, category: kind.category ?? null, proof: null, key: null, role: app?.roleId ?? null,
    title: task ? task[0].slice(0, 160) : null, note: ('Employer email: ' + kind.name + (mail.subject ? ' (' + mail.subject + ')' : '')).slice(0, 500), dayOf: mail.receivedAt.slice(0, 10) };
  if (app) Object.assign(values, { proof: applydeskProofKey(app.roleId), key: (await serviceHex(jobEncoder.encode(app.id + ':' + mail.messageId))).slice(0, 32) });
  const mine = 'EXISTS (SELECT 1 FROM employer_mails x WHERE x.id = :id AND x.act = :act)', run = (sql) => workQuery(sql, values);
  const log = (action, subject, details = null) => trackActivity(db, person ? 'staff' : 'system', person ? user : applydeskSystem(), action, subject, at, { candidateId: mail.candidateId, afterWrite: true, details });
  const follow = `date(:dayOf, '+' || ${engineFollowDays(':customer')} || ' days')`;
  // The changes in one place, so taking it back knows each of them.
  const claim = run(`UPDATE employer_mails SET state = 'done', answer = :answer, application_id = COALESCE(:app, application_id), act = :act, decided_by = :by, decided_at = :at, update_id = :update, task_id = :task,
      meeting_json = COALESCE(:meeting, meeting_json), last_day = COALESCE(:lastDay, last_day), before_json = ${older || !app || answer === 'nothing' ? 'NULL' : `(SELECT json_object('status', a.status, 'interviewAt', a.first_interview_at, 'offerAt', a.first_offer_at, 'follow', a.follow_up_on,
        'queue', q.state, 'note', q.note, 'stateAt', q.state_at, 'proof', (SELECT value FROM automation_state WHERE key = :proof)) FROM applications a LEFT JOIN applydesk_queue q ON q.match_id = a.match_id WHERE a.id = :app)`}
    WHERE id = :id AND state IN ('ask', 'undone') AND act IS :before AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = employer_mails.candidate_id)
      ${app ? `AND EXISTS (SELECT 1 FROM applications a JOIN matches m ON m.id = a.match_id WHERE a.id = :app AND m.candidate_id = employer_mails.candidate_id
        ${person || older || !kind.status ? '' : "AND (a.status IN (SELECT value FROM json_each(:froms)) OR a.status = :status)"})` : ''} RETURNING id`);
  const statements = [claim];
  if (kind.category) {
    statements.push(run(`INSERT INTO application_updates (id, application_id, candidate_id, source, category, sender, subject, received_at, record_key, added_by, created_at, meeting_json)
        SELECT :update, :app, :customer, 'email', :category, :sender, :subject, :received, :key, :by, :at, :meeting WHERE ${mine}
          ${answer === 'receipt' ? "AND NOT EXISTS (SELECT 1 FROM application_updates u WHERE u.application_id = :app AND u.category = 'received' AND u.source = 'email')" : ''} ON CONFLICT(record_key) DO NOTHING`),
      log('Employer update recorded: ' + UPDATE_CATEGORIES.get(kind.category).toLowerCase(), app.id));
  }
  if (older && ['interview', 'offer'].includes(answer)) statements.push(run(`UPDATE applications SET first_${answer}_at = :received WHERE id = :app AND first_${answer}_at IS NULL AND ${mine}`));
  if (moves || (answer === 'receipt' && !older)) statements.push(run(`UPDATE applications SET status = CASE WHEN :status IS NOT NULL AND status IN (SELECT value FROM json_each(:froms)) THEN :status ELSE status END, updated_at = :at,
      first_interview_at = CASE WHEN :status = 'interview' AND status IN (SELECT value FROM json_each(:froms)) THEN COALESCE(first_interview_at, :at) ELSE first_interview_at END,
      first_offer_at = CASE WHEN :status = 'offer' AND status IN (SELECT value FROM json_each(:froms)) THEN COALESCE(first_offer_at, :at) ELSE first_offer_at END,
      follow_up_on = ${answer === 'receipt' ? follow : 'NULL'}
    WHERE id = :app${answer === 'receipt' ? ` AND follow_up_on < ${follow}` : ''} AND ${mine}`));
  if (moves) {
    statements.push(run(`UPDATE applydesk_queue SET state = :queue, note = :note, state_at = :at, updated_at = :at${answer === 'no' ? ', taken_by = NULL, taken_at = NULL' : ''}
        WHERE match_id = :role AND state IN ('applied'${answer === 'no' ? ", 'reply'" : person ? ", 'closed'" : ''}) AND ${mine}`), log('ApplyJet moved a role to ' + QUEUE_LABELS[kind.queue], mail.candidateId),
      // The follow-up is no longer needed, after a no neither is what the emails before it asked for, and an interview with another day ends the task about the day before.
      run(`UPDATE staff_tasks SET status = 'done', done_at = :at, updated_at = :at WHERE status <> 'done' AND match_id = :role AND (substr(title, 1, 11) = 'Follow up: '${answer === 'no' ? " OR id IN (SELECT task_id FROM employer_mails WHERE application_id = :app)"
        : meeting && answer === 'interview' ? " OR (id IN (SELECT task_id FROM employer_mails WHERE application_id = :app) AND title <> :title AND (substr(title, 1, 13) = 'Interview at ' OR substr(title, 1, 16) = 'Write down when:'))" : ''}) AND ${mine}`));
  }
  if (answer === 'receipt') statements.push(run(`UPDATE automation_state SET value = 'mail', updated_at = :at WHERE key = :proof AND value = 'screen' AND ${mine}`), log('ApplyJet found the portal confirmation email', mail.candidateId));
  statements.push(run(`UPDATE staff_tasks SET status = 'done', done_at = :at, updated_at = :at WHERE id = 'mail-' || :id AND status <> 'done' AND ${mine}`));
  if (task) {
    const [title, notes] = task;
    statements.push(...await employerMailTaskJobs(env, values, { id: taskId, title, due: answer === 'test' && lastDay >= todayInDublin(Date.parse(at)) ? lastDay : todayInDublin(Date.parse(at)),
      notes: `${notes}\nCustomer: ${app.customer}. Role: ${app.role} at ${app.company}.\nThe email: ${employerMailLink(env, mail.id)}`,
      // Two invitations to one interview are one piece of work.
      when: mine + " AND NOT EXISTS (SELECT 1 FROM staff_tasks t WHERE t.match_id = :role AND t.title = :title AND t.status <> 'done')" }));
  }
  // The row is written once more, because a line of the log goes with the statement before it.
  if (person) statements.push(run(`UPDATE employer_mails SET act = act WHERE id = :id AND act = :act`), log('Employer email answered: ' + kind.name, app?.id ?? mail.candidateId));
  return { statements: statements.map((item) => (Array.isArray(item) ? stmt(db, ...item) : item)), act };
}
async function employerMailTaskJobs(env, values, task) {
  const system = applydeskSystem(), own = { id: task.id, title: task.title, status: 'todo', assignee: values.owner };
  return [employerMailTask(values, task), trackActivity(env.DB, 'system', system, 'ApplyJet: created a task', task.id, values.at, { candidateId: values.customer, afterWrite: true }), ...(await crmTaskMailJob(env, own, system, values.at))];
}
// The question for the person who has the customer. Made once: the task has the id of the email.
async function employerMailAsks(env, mail, app, { at, owner }) {
  const company = app?.company || mail.company, values = { id: mail.id, app: app?.id ?? null, at, owner, customer: mail.candidateId };
  return (await employerMailTaskJobs(env, values, { id: 'mail-' + mail.id, title: 'Read this email: what does it say? (' + company + ')', due: todayInDublin(Date.parse(at)),
    notes: `An employer's email that is not clear. Nothing changed because of it. Read its sentences and press what it says: ${employerMailLink(env, mail.id)}`,
    when: "EXISTS (SELECT 1 FROM employer_mails x WHERE x.id = :id AND x.state = 'ask')" })).concat([trackActivity(env.DB, 'system', applydeskSystem(), 'Employer email waits for a person', app?.id ?? mail.candidateId, at, { candidateId: mail.candidateId, afterWrite: true })])
    .map((item) => (Array.isArray(item) ? stmt(env.DB, ...item) : item));
}

// One email out of a mailbox. seen: the statement that marks it as read. quiet: this mailbox gave the team enough tasks for a day, so an email that is not clear
// only stands in the list. Returns the answer it acted on, 'ask', or null when it is about no application.
async function employerMailTake(env, candidateId, mail, apps, { at, owner, seen, quiet = false }) {
  const db = env.DB, found = employerMailDecide(mail, apps, at);
  if (!found) { await run(seen); return null; }
  const { app, answer, why } = found, id = (await serviceHex(jobEncoder.encode(candidateId + ':' + (mail.rfcId || mail.id)))).slice(0, 32);
  const row = { id, candidateId, messageId: mail.id, sender: mail.sender, subject: mail.subject, receivedAt: new Date(mail.millis).toISOString(), company: (app || apps.get(found.choices[0])).company };
  const insert = stmt(db, `INSERT OR IGNORE INTO employer_mails (id, candidate_id, message_id, application_id, choices_json, sender, subject, received_at, said, label, why, meeting_json, last_day, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14 WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = ?2)`,
  id, candidateId, mail.id, app?.id ?? null, JSON.stringify(found.choices), mail.sender, mail.subject, row.receivedAt, found.said, found.label, why, found.meeting ? JSON.stringify(found.meeting) : null, found.lastDay, at);
  // Another copy of an email that is here already changes nothing: its row has an answer, or waits for one.
  if (answer && !why) {
    const { statements } = await employerMailActs(env, row, app, answer, { at, before: null, by: { user: applydeskSystem(), person: false }, owner, meeting: found.meeting, lastDay: found.lastDay, older: found.older });
    const results = await batch(db, [insert, ...statements, stmt(db, 'SELECT state, answer FROM employer_mails WHERE id = ?', id), seen]);
    if (results[1].results?.length) {
      // The next email of this run sees the role as it is now.
      const kind = EMPLOYER_MAIL_ANSWERS[answer];
      if (!found.older && kind.queue) Object.assign(app, { answeredAt: row.receivedAt, status: kind.status || app.status, meeting: found.meeting || app.meeting });
      return answer;
    }
    if (results.at(-2).results?.[0]?.state !== 'ask') return null;
    // Somebody changed the application in this moment.
    await batch(db, [stmt(db, "UPDATE employer_mails SET why = 'over' WHERE id = ? AND why = ''", id), ...await employerMailAsks(env, row, app, { at, owner })]);
    return 'ask';
  }
  await batch(db, [insert, ...(quiet ? [] : await employerMailAsks(env, row, app, { at, owner })), seen]);
  return 'ask';
}

// ---------- Taking it back ----------
// Only what is still as the email left it goes back: what a person changed since stays. Returns the statements.
function employerMailUndo(env, row, user, at) {
  const db = env.DB, kind = EMPLOYER_MAIL_ANSWERS[row.answer], before = jsonOr(row.before, null), act = crypto.randomUUID();
  const values = { id: row.id, was: row.act, act, by: user.email, at, app: row.applicationId, update: row.updateId, key: 'update:' + row.updateId, task: row.taskId, then: row.decidedAt, received: row.receivedAt, role: row.roleId, status: kind.status ?? null, queue: kind.queue ?? null,
    status0: before?.status ?? null, interview0: before?.interviewAt ?? null, offer0: before?.offerAt ?? null, follow0: before?.follow ?? null, queue0: before?.queue ?? null, note0: before?.note ?? null, stateAt0: before?.stateAt ?? null, proof: applydeskProofKey(row.roleId) };
  const mine = 'EXISTS (SELECT 1 FROM employer_mails x WHERE x.id = :id AND x.act = :act)', run = (sql) => stmt(db, ...workQuery(sql, values));
  const log = (action, subject) => trackActivity(db, 'staff', user, action, subject, at, { candidateId: row.candidateId, afterWrite: true });
  return [run(`UPDATE employer_mails SET state = 'undone', act = :act, decided_by = :by, decided_at = :at, update_id = NULL, task_id = NULL WHERE id = :id AND state = 'done' AND act IS :was
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = employer_mails.candidate_id) RETURNING id`), log('Employer email taken back: ' + kind.name, row.applicationId || row.candidateId),
  ...(row.updateId ? [run(`DELETE FROM application_updates WHERE id = :update AND ${mine}`), run(`DELETE FROM mail_drafts WHERE (source_key = :key OR substr(source_key, 1, length(:key) + 1) = :key || ':') AND state IN ('draft', 'failed') AND ${mine}`)] : []),
  ...(before ? [run(`UPDATE applications SET updated_at = :at, status = CASE WHEN status = :status THEN :status0 ELSE status END, first_interview_at = CASE WHEN first_interview_at = :then THEN :interview0 ELSE first_interview_at END,
      first_offer_at = CASE WHEN first_offer_at = :then THEN :offer0 ELSE first_offer_at END, follow_up_on = CASE WHEN ${kind.queue ? 'follow_up_on IS NULL' : ':follow0 IS NOT NULL AND updated_at = :then'} THEN :follow0 ELSE follow_up_on END WHERE id = :app AND ${mine}`),
    ...(before.queue && kind.queue ? [run(`UPDATE applydesk_queue SET state = :queue0, note = :note0, state_at = :stateAt0, updated_at = :at WHERE match_id = :role AND state = :queue AND state_at = :then AND ${mine}`),
      log('ApplyJet moved a role to ' + QUEUE_LABELS[before.queue], row.candidateId)] : []),
    ...(before.proof === 'screen' ? [run(`UPDATE automation_state SET value = 'screen', updated_at = :at WHERE key = :proof AND value = 'mail' AND ${mine}`)] : [])] : []),
  // It was only written down beside a newer answer.
  ...(!before && ['interview', 'offer'].includes(row.answer) ? [run(`UPDATE applications SET first_${row.answer}_at = NULL WHERE id = :app AND first_${row.answer}_at = :received AND ${mine}`)] : []),
  // What it asked for is no work any more, and the tasks it finished are open again.
  run(`UPDATE staff_tasks SET status = CASE WHEN id = :task THEN 'done' ELSE 'todo' END, done_at = CASE WHEN id = :task THEN :at ELSE NULL END, updated_at = :at
    WHERE ((id = :task AND status <> 'done') OR (match_id = :role AND status = 'done' AND done_at = :then AND id <> 'mail-' || :id)) AND ${mine}`)];
}

// ---------- The team ----------
const EMPLOYER_MAIL_ROWS = `SELECT e.id, e.candidate_id AS candidateId, e.message_id AS messageId, e.application_id AS applicationId, e.choices_json AS choices, e.sender, e.subject, e.received_at AS receivedAt, e.said, e.label, e.why, e.state, e.answer, e.act,
    e.decided_by AS decidedBy, e.decided_at AS decidedAt, e.update_id AS updateId, e.task_id AS taskId, e.meeting_json AS meeting, e.last_day AS lastDay, e.before_json AS before, u.id AS written, u.meeting_json AS writtenMeeting, a.match_id AS roleId, m.company, m.role, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer,
    (SELECT 1 FROM mail_drafts d WHERE e.update_id IS NOT NULL AND (d.source_key = 'update:' || e.update_id OR substr(d.source_key, 1, length(e.update_id) + 8) = 'update:' || e.update_id || ':') AND d.state IN ('sending', 'sent') LIMIT 1) AS told,
    CASE WHEN e.message_id NOT LIKE 'cf-%' THEN (SELECT g.address FROM job_mailboxes g WHERE g.candidate_id = e.candidate_id AND g.disconnected_at IS NULL AND g.encrypted_token <> '') END AS gmail
  FROM employer_mails e JOIN candidates c ON c.id = e.candidate_id LEFT JOIN applications a ON a.id = e.application_id LEFT JOIN matches m ON m.id = a.match_id
    LEFT JOIN application_updates u ON u.id = e.update_id ${CUSTOMER_NAME_JOINS}`;
const EMPLOYER_MAIL_LIST = 60; // of each kind
// The mailbox at Gmail itself, or one email in it. It opens only where somebody is signed in to that Gmail; everybody else reads the email here.
const gmailPage = (address, id = '') => 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(address) + '#' + (id ? 'all/' + encodeURIComponent(id) : 'inbox');
// jobs: the applications that each email can be about, asked once for the whole list. interview: the one the email names. update: the message on the
// application that came of it, with its interview as it is now, for the form that corrects it (staffInterviewRoute, interviews.mjs).
async function employerMailViews(db, rows) {
  const ids = [...new Set(rows.flatMap((row) => jsonOr(row.choices, [])))];
  const jobs = new Map(ids.length ? (await all(stmt(db, `SELECT a.id, m.company, m.role, a.status, COALESCE(a.submitted_on, substr(a.created_at, 1, 10)) AS sentOn FROM applications a JOIN matches m ON m.id = a.match_id
    WHERE a.id IN (SELECT value FROM json_each(?1))`, JSON.stringify(ids)))).map((job) => [job.id, job]) : []);
  return rows.map(({ choices, before, updateId, taskId, messageId, meeting, told, written, writtenMeeting, gmail, ...row }) => {
    const mayBe = jsonOr(choices, []).map((id) => jobs.get(id)).filter(Boolean);
    return { ...row, company: row.company || mayBe[0]?.company || '', role: row.role || '', jobs: mayBe, interview: meeting ? interviewForm(meeting) : null, noted: row.state === 'done' && !before && row.answer !== 'nothing', update: written ? { id: written, interview: writtenMeeting ? interviewForm(writtenMeeting) : null } : null, told: Boolean(told), whole: Boolean(gmail), gmail: gmail ? gmailPage(gmail, messageId) : null, byItself: row.decidedBy === 'agent:applydesk' };
  });
}
async function employerMailOne(db, id) {
  const row = /^[0-9a-f]{32}$/.test(id) ? await stmt(db, EMPLOYER_MAIL_ROWS + ' WHERE e.id = ?', id).first() : null;
  if (!row) fail(404, 'This email was not found.');
  return row;
}
const employerMailAnswer = async (db, id) => json({ email: (await employerMailViews(db, [await employerMailOne(db, id)]))[0] });
async function employerMailRequireStays(db, candidateId) {
  if (await stmt(db, 'SELECT 1 AS yes FROM service_deletion_requests WHERE candidate_id = ?', candidateId).first()) fail(409, 'This customer asked us to delete their data, so nothing changes any more.');
}

// ---------- The job inbox ----------
const EMPLOYER_MAIL_BOXES = { all: "e.state IN ('ask', 'done', 'undone')", ask: "e.state = 'ask'", ...Object.fromEntries(['interview', 'test', 'offer', 'needs', 'no'].map((answer) => [answer, `e.state = 'done' AND e.answer = '${answer}'`])) };
EMPLOYER_MAIL_BOXES.first = `(${EMPLOYER_MAIL_BOXES.ask} OR (e.state IN ('done', 'undone') AND NOT EXISTS (SELECT 1 FROM employer_mails w WHERE w.state = 'ask' AND w.shelf IS NULL)))`;
const EMPLOYER_MAIL_PAGE = 40;
const EMPLOYER_MAIL_READ_CALLS = 38; // of the 50 of one request: the log-in and the rights take a few
async function employerMailBox(db, asked) {
  const box = field(asked.get('box'), 'Box', 20, true), customer = field(asked.get('customer'), 'Customer', 200) || null, before = asked.get('before') || '';
  if (!Object.hasOwn(EMPLOYER_MAIL_BOXES, box)) fail(422, 'Choose which emails to show.');
  if (before && !/^\d{4}-\d\d-\d\dT[\d:.]+Z\|[0-9a-f]{32}$/.test(before)) fail(422, 'Send before as the last answer gave it.');
  // Each word has to stand somewhere in the customer, the job, the sender or the subject.
  const words = field(asked.get('find'), 'Search', 100).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6), [at, id] = before.split('|'), { list, one } = readTogether(db);
  const [rows, count, who] = await Promise.all([list(`${EMPLOYER_MAIL_ROWS} WHERE e.shelf IS NULL AND ${EMPLOYER_MAIL_BOXES[box]} AND (?1 IS NULL OR e.candidate_id = ?1) AND (?2 = '' OR (e.received_at, e.id) < (?2, ?3))
      ${words.map((_, index) => `AND instr(lower(COALESCE(${CUSTOMER_NAME}, '') || ' ' || COALESCE(m.company, '') || ' ' || COALESCE(m.role, '') || ' ' || e.sender || ' ' || e.subject), ?${index + 4}) > 0`).join(' ')}
      ORDER BY e.received_at DESC, e.id DESC LIMIT ${EMPLOYER_MAIL_PAGE + 1}`, customer, at, id || '', ...words),
    one("SELECT COUNT(*) AS n FROM employer_mails WHERE state = 'ask' AND shelf IS NULL"), one(`SELECT COALESCE(${CUSTOMER_NAME}, 'A customer') AS name, (SELECT g.address FROM job_mailboxes g WHERE g.candidate_id = c.id AND g.disconnected_at IS NULL AND g.encrypted_token <> '') AS gmail FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE c.id = ?1`, customer)]);
  const page = rows.slice(0, EMPLOYER_MAIL_PAGE), last = page.at(-1);
  return json({ emails: await employerMailViews(db, page), next: rows.length > EMPLOYER_MAIL_PAGE ? last.receivedAt + '|' + last.id : null, count: count?.n || 0, box: box !== 'first' ? box : count?.n ? 'ask' : 'all', customer: who?.name || null, gmail: who?.gmail ? gmailPage(who.gmail) : null });
}

// The whole email for a teammate who opens it. It is asked for at Gmail each time and never written down here; the log says who opened it, and nothing of what it says. Log-in codes are
// hidden: they have a way of their own. The links can only be pressed when Gmail proved who sent it, else only their site stays.
const EMPLOYER_MAIL_WHOLE = 30000; // letters
async function employerMailWhole(env, user, row, at) {
  if (row.messageId.startsWith('cf-')) fail(409, 'This email came by forwarding. We keep only these sentences of it.');
  await employerMailRequireStays(env.DB, row.candidateId);
  let message = null;
  try {
    const account = await jobMailboxAccess(env, row.candidateId);
    message = account && await applydeskWholeMail(env, row.candidateId, account, row.messageId, false);
  } catch (error) {
    if (error?.status === 404) fail(404, 'This email is not in the Gmail any more. Somebody deleted it there.');
    console.error('Whole email not read:', error?.oauthCode || error?.name || 'Error');
    fail(503, 'Gmail did not answer. Try again in a minute.');
  }
  if (!message) fail(409, 'This Gmail is not connected any more, so only these sentences are left.');
  if (message.id !== row.messageId) fail(503, 'Gmail did not answer. Try again in a minute.');
  const { body } = mailOpen(message, { links: true }), sure = mailSenderProven(message, row.sender) && !(message.labelIds || []).includes('SPAM') && row.why !== 'program', files = [];
  (function walk(part, deep) {
    if (!part || deep > 12 || files.length >= 20) return;
    if (part.filename) files.push(String(part.filename).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120));
    for (const inner of Array.isArray(part.parts) ? part.parts : []) walk(inner, deep + 1);
  })(message.payload, 0);
  const text = mailHideCodes(sure ? body : body.replace(/https?:\/\/([^\s/?#]+)[^\s]*/gi, '$1')).replace(/(\S)\[code hidden\]/g, '$1 [code hidden]').replace(/[^\S\n]{2,}/g, ' ').trim();
  user.tracked = true;
  await run(trackActivity(env.DB, 'staff', user, 'Employer email opened', row.applicationId || row.candidateId, at, { candidateId: row.candidateId }));
  return json({ whole: { from: jobHeader(message, 'From').trim().slice(0, 300) || row.sender, text: text.slice(0, EMPLOYER_MAIL_WHOLE), cut: Boolean(message.tooLarge) || text.length > EMPLOYER_MAIL_WHOLE, links: sure, files } });
}

async function employerMailRoute(request, env, url, user) {
  const [, , , place, id, more, rest] = url.pathname.split('/');
  if (place !== 'employer-emails' || rest !== undefined || (more !== undefined && more !== 'whole')) return null;
  const db = env.DB;
  if (more) {
    if (request.method !== 'GET') fail(405, 'Use GET to read the whole email.');
    return employerMailWhole(env, user, await employerMailOne(db, id), now());
  }
  if (!id && request.method === 'GET' && url.searchParams.has('box')) return employerMailBox(db, url.searchParams);
  // "Refresh" of the job inbox. The same reading as in the 5-minute job, in the budget of one request, and nothing of the follow-ups.
  if (id === 'read' && request.method === 'POST') {
    const meter = automationMeter(env), { read } = await applydeskMailTick(meter.env, now(), { meter, cap: EMPLOYER_MAIL_READ_CALLS, limit: 2, minutes: APPLYDESK_MAIL_SOON, follow: false });
    return json({ read });
  }
  if (!id && request.method === 'GET') {
    const customer = field(url.searchParams.get('customer'), 'Customer', 200) || null, role = field(url.searchParams.get('role'), 'Role', 200) || null;
    const { list, one } = readTogether(db), mine = 'e.shelf IS NULL AND (?1 IS NULL OR e.candidate_id = ?1) AND (?2 IS NULL OR a.match_id = ?2)';
    const [waiting, others, count] = await Promise.all([list(`${EMPLOYER_MAIL_ROWS} WHERE e.state = 'ask' AND ${mine} ORDER BY e.received_at DESC LIMIT ${EMPLOYER_MAIL_LIST}`, customer, role),
      list(`${EMPLOYER_MAIL_ROWS} WHERE e.state IN ('done', 'undone') AND ${mine} ORDER BY e.received_at DESC LIMIT ${EMPLOYER_MAIL_LIST}`, customer, role),
      one(`SELECT COUNT(*) AS n FROM employer_mails e LEFT JOIN applications a ON a.id = e.application_id WHERE e.state = 'ask' AND ${mine}`, customer, role)]);
    const views = await employerMailViews(db, [...waiting, ...others]);
    return json({ waiting: views.slice(0, waiting.length), others: views.slice(waiting.length), count: count?.n || 0 });
  }
  if (id && id !== 'undo' && request.method === 'GET') return employerMailAnswer(db, id);
  if (!id || request.method !== 'POST') fail(405, 'Use GET to read employers’ emails and POST to say what one of them means.');
  const data = await readJson(request, 8192), at = now();
  if (id === 'undo') return employerMailUndoUpdate(env, user, field(data.update, 'Update', 100, true), at);
  const row = await employerMailOne(db, id);
  await employerMailRequireStays(db, row.candidateId);
  if ((data.act ?? null) !== row.act) fail(409, 'Somebody else answered this email. Look at it again.');
  if (data.undo === true) return employerMailBack(env, user, row, at);
  const answer = field(data.answer, 'Answer', 20, true);
  if (!Object.hasOwn(EMPLOYER_MAIL_ANSWERS, answer)) fail(422, 'Choose what the email says.');
  if (row.state === 'done') fail(409, 'This email has its answer. Take it back first.');
  const choices = jsonOr(row.choices, []), chosen = field(data.application, 'Application', 200) || row.applicationId || (choices.length === 1 ? choices[0] : null);
  if (!chosen && answer !== 'nothing') fail(422, 'Choose which application the email is about.');
  if (chosen && chosen !== row.applicationId && !choices.includes(chosen)) fail(422, 'Choose one of the applications the email can be about.');
  const app = chosen && answer !== 'nothing' ? await stmt(db, `SELECT a.id, a.match_id AS roleId, a.status, m.company, m.role, COALESCE(${CUSTOMER_NAME}, 'A customer') AS customer FROM applications a JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE a.id = ?1 AND m.candidate_id = ?2`, chosen, row.candidateId).first() : null;
  if (chosen && answer !== 'nothing' && !app) fail(404, 'This application was not found.');
  // The day in the email is a proposal: the person saw it in the boxes and sends it back, changed or not.
  const meeting = answer === 'interview' && data.interview ? JSON.parse(interviewText(data.interview)) : null;
  const lastDay = data.lastDay ? field(data.lastDay, 'Last day', 10) : null;
  if (lastDay) followUpDay(lastDay);
  const { statements } = await employerMailActs(env, row, app, answer, { at, before: row.act, by: { user, person: true }, owner: await applydeskNotifyOwner(db, env), meeting, lastDay });
  const [done] = await batch(db, statements);
  if (!done.results?.length) fail(409, 'Somebody else answered this email. Look at it again.');
  return employerMailAnswer(db, id);
}
// "This was wrong", in the box and on the application.
async function employerMailBack(env, user, row, at) {
  const db = env.DB;
  if (row.state !== 'done') fail(409, 'There is nothing to take back.');
  if (row.before && EMPLOYER_MAIL_ANSWERS[row.answer].queue && await stmt(db, `SELECT 1 AS yes FROM employer_mails WHERE application_id = ?1 AND id <> ?2 AND state = 'done' AND before_json IS NOT NULL
    AND answer NOT IN ('receipt', 'nothing') AND (decided_at > ?3 OR (decided_at = ?3 AND received_at > ?4)) LIMIT 1`, row.applicationId, row.id, row.decidedAt, row.receivedAt).first()) fail(409, 'A newer email changed this role after this one. Take that one back first.');
  const [done] = await batch(db, employerMailUndo(env, row, user, at));
  if (!done.results?.length) fail(409, 'Somebody else answered this email. Look at it again.');
  return employerMailAnswer(db, row.id);
}
// From the application, where the update is what the person sees. One that an email made before this list existed: it goes, and a role that the email closed or
// moved waits for the employer again.
async function employerMailUndoUpdate(env, user, updateId, at) {
  const db = env.DB;
  const row = await stmt(db, `SELECT u.id, u.candidate_id AS candidateId, u.application_id AS applicationId, u.source, a.match_id AS roleId, e.id AS email FROM application_updates u JOIN applications a ON a.id = u.application_id
    LEFT JOIN employer_mails e ON e.update_id = u.id WHERE u.id = ?`, updateId).first();
  if (!row) fail(404, 'This update was not found.');
  if (row.email) return employerMailBack(env, user, await employerMailOne(db, row.email), at);
  if (row.source !== 'email') fail(409, 'A person wrote this update down. The owner can delete it.');
  await employerMailRequireStays(db, row.candidateId);
  const [gone] = await batch(db, [stmt(db, 'DELETE FROM application_updates WHERE id = ? RETURNING id', updateId),
    trackActivity(db, 'staff', user, 'Employer email taken back: an older one', row.applicationId, at, { candidateId: row.candidateId, afterWrite: true }),
    // Only while no other answer stands on the application, and not a role that a person closed.
    stmt(db, `UPDATE applydesk_queue SET state = 'applied', note = NULL, state_at = ?1, updated_at = ?1 WHERE match_id = ?2 AND state IN ('closed', 'reply') AND substr(COALESCE(note, ''), 1, 14) = 'Employer mail:'
      AND EXISTS (SELECT 1 FROM applications WHERE id = ?3 AND status = 'submitted') AND NOT EXISTS (SELECT 1 FROM application_updates WHERE application_id = ?3 AND category <> 'received')`, at, row.roleId, row.applicationId),
    trackActivity(db, 'staff', user, 'ApplyJet moved a role to ' + QUEUE_LABELS.applied, row.candidateId, at, { candidateId: row.candidateId, afterWrite: true }),
    mailUpdateDrop(db, updateId)]);
  if (!gone.results?.length) fail(409, 'Somebody else took this update back.');
  return json({ undone: true });
}
