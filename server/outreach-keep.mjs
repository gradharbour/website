// What happens to the emails to people who hire (0061) after they were sent: how long they stay, what a customer gets in the download, what goes when a customer is deleted or when a
// person at an employer asks to be forgotten, the entries of the timeline, the alerts, and the one line the customer reads. The files that do these things for the whole site
// (retention, application-admin, forget, role-timeline, ops-alerts, customer-reports, customer-dashboard) call these with one line each.

// ---------- How long ----------
// In days. The two privacy pages, docs/OPERATIONS.md and this list say the same.
const OUTREACH_KEEP = Object.freeze({ sent: 365, unsent: 30, rounds: 365, unwritten: 30, written: 365 });
// Every night, in the batch of retentionRun: first what is over is closed, then what is old goes.
function outreachNightly(db, at) {
  const before = (days) => retentionBefore(at, days), old = before(OUTREACH_KEEP.unsent);
  return [
    stmt(db, `UPDATE outreach_mails SET state = 'stopped', why = 'The service has ended', updated_at = ?1 WHERE state IN ('planned', 'held') AND NOT EXISTS (SELECT 1 FROM customer_services g WHERE g.candidate_id = outreach_mails.candidate_id
      AND +g.removed_at IS NULL AND +g.expires_on >= ?2)`, at, at.slice(0, 10)),
    // A named person of an upload to whom nobody wrote goes after 30 days, also when an email still waits for them. Who got an email goes a year after the last one. The list of people never to write to stays for ever.
    stmt(db, `DELETE FROM hiring_contacts WHERE upload_id IS NOT NULL AND full_name IS NOT NULL AND last_mail_at IS NULL AND created_at < ?1 AND NOT EXISTS (SELECT 1 FROM outreach_mails m WHERE m.email = hiring_contacts.email
      AND m.state IN ('sending', 'unsure'))`, before(OUTREACH_KEEP.unwritten)),
    stmt(db, 'DELETE FROM hiring_contacts WHERE last_mail_at < ?', before(OUTREACH_KEEP.written)),
    // An email whose person is gone, and one that waited too long, never leaves. Else its round would run for ever.
    stmt(db, `UPDATE outreach_mails SET state = 'stopped', why = CASE WHEN EXISTS (SELECT 1 FROM hiring_contacts h WHERE h.email = outreach_mails.email) THEN 'Too late: it waited too long' ELSE 'The person is no longer in the contacts' END, updated_at = ?1
      WHERE state IN ('planned', 'held') AND step IN (1, 2) AND (NOT EXISTS (SELECT 1 FROM hiring_contacts h WHERE h.email = outreach_mails.email) OR (step = 2 AND not_before < ?2)
        OR (step = 1 AND EXISTS (SELECT 1 FROM outreach_rounds r WHERE r.id = outreach_mails.round_id AND r.state = 'running' AND r.started_at < ?3)))`, at, before(OUTREACH_LATE_DAYS), before(OUTREACH_START_DAYS)),
    stmt(db, "UPDATE outreach_rounds SET state = 'done', stopped_at = ?1 WHERE state = 'running' AND NOT EXISTS (SELECT 1 FROM outreach_mails m WHERE m.round_id = outreach_rounds.id AND m.state IN ('planned', 'held', 'sending', 'unsure'))", at),
    // Never sent: 30 days after the round, or after it was written when it has none.
    stmt(db, `DELETE FROM outreach_mails WHERE taken_at IS NULL AND updated_at < ?1 AND (round_id IS NULL OR state = 'stopped' OR EXISTS (SELECT 1 FROM outreach_rounds r WHERE r.id = outreach_mails.round_id AND r.state <> 'running'
      AND COALESCE(r.stopped_at, r.made_at) < ?1))`, old),
    stmt(db, 'DELETE FROM outreach_mails WHERE taken_at < ?', before(OUTREACH_KEEP.sent)),
    stmt(db, `DELETE FROM outreach_rounds WHERE ((state = 'draft' AND made_at < ?1) OR made_at < ?2) AND NOT EXISTS (SELECT 1 FROM outreach_mails m WHERE m.round_id = outreach_rounds.id AND m.taken_at IS NOT NULL)`, old, before(OUTREACH_KEEP.rounds)),
  ];
}

// ---------- A customer: the download, and the deletion ----------
// Who got their data from us is theirs to know. Who answered, our rounds and the settings of the team are not in it.
const outreachDownload = (reads, id) => stmt(reads, `SELECT company, email, subject, body AS text, sent_at AS sentAt, by_hand AS byHand FROM outreach_mails WHERE candidate_id = ? AND state IN ('sent', 'bounced') AND step > 0 ORDER BY sent_at`, id);
const outreachDownloadWords = (reads, id) => stmt(reads, 'SELECT outreach_json AS own FROM applydesk_autopilot WHERE candidate_id = ?', id);
function outreachOwnWords(row) {
  const own = jsonOr(row?.own, null);
  return own ? { bestResult: own.result || null, worksAt: own.employer === 'none' ? 'no job now' : own.employer || null, neverWriteTo: outreachList(own.leaveOut) } : null;
}
// Lines of the log about rounds, uploads and answers say how the team works. That an email was sent stays in the download.
const OUTREACH_LOG_OURS = "NOT (substr(action, 1, 9) = 'Outreach ' AND action <> 'Outreach email sent')";
// An email that a mailbox took a moment ago is not certain yet.
async function outreachMayDelete(db, id, at = now()) {
  if (await stmt(db, "SELECT 1 AS n FROM outreach_mails WHERE candidate_id = ?1 AND state = 'sending' AND by_hand = 0 AND taken_at > ?2 LIMIT 1", id, new Date(Date.parse(at) - 600000).toISOString()).first()) {
    fail(409, 'An email to an employer left for this customer a moment ago. Try again in 10 minutes.');
  }
}
// Of a sent email the row stays without the customer: address, company, day and the number of its link, for the limits and so that the link still says no. All the rest goes.
const outreachForgetCustomer = (db, id, at) => [
  stmt(db, 'DELETE FROM outreach_mails WHERE candidate_id = ? AND (taken_at IS NULL OR step = 0)', id),
  stmt(db, `UPDATE outreach_mails SET candidate_id = NULL, subject = '', body = '', reason = NULL, why = NULL, match_id = NULL, job_id = NULL, cv_id = NULL, act = NULL, gmail_id = NULL, thread_id = NULL, rfc_id = NULL,
    answer = NULL, answer_text = NULL, answer_from = NULL, answer_at = NULL, state = CASE state WHEN 'bounced' THEN 'bounced' ELSE 'sent' END, sent_at = COALESCE(sent_at, taken_at), updated_at = ?2 WHERE candidate_id = ?1`, id, at),
  // The rounds hold the numbers of the customers they are for, and the names of those who were left out.
  stmt(db, `UPDATE outreach_rounds SET choice_json = json_set(choice_json, '$.who', json((SELECT json_group_array(value) FROM json_each(choice_json, '$.who') WHERE value <> ?1)),
    '$.left', json((SELECT json_group_array(json(value)) FROM json_each(choice_json, '$.left') WHERE json_extract(value, '$.id') <> ?1)),
    '$.asked', json(CASE WHEN json_type(choice_json, '$.asked') = 'array' THEN (SELECT json_group_array(value) FROM json_each(choice_json, '$.asked') WHERE value <> ?1) ELSE 'null' END),
    '$.done', json_extract(choice_json, '$.done') - (SELECT COUNT(*) FROM json_each(choice_json, '$.who') WHERE value = ?1 AND key < json_extract(choice_json, '$.done')))
    WHERE instr(choice_json, ?1) > 0`, id),
];

// ---------- A person at an employer who asks to be forgotten ----------
// list: "(SELECT value FROM json_each(?1))", away: their addresses. The row of an email stays without the address and the text, and what waits is stopped.
const outreachForgetPerson = (db, list, away, at) => [
  stmt(db, `UPDATE outreach_mails SET state = CASE WHEN state IN ('planned', 'held') THEN 'stopped' ELSE state END, why = CASE WHEN state IN ('planned', 'held') THEN 'They asked to be forgotten' ELSE why END,
    email = 'deleted contact ' || id, contact_id = NULL, subject = '', body = '', token = NULL, answer_text = NULL, answer_from = NULL, updated_at = ?2 WHERE lower(email) IN ${list}`, away, at),
  stmt(db, `UPDATE outreach_mails SET answer_text = NULL, answer_from = NULL WHERE answer_from IS NOT NULL AND lower(substr(answer_from || ' ', 1, instr(answer_from || ' ', ' ') - 1)) IN ${list}`, away),
  stmt(db, `UPDATE hiring_contacts SET first_name = NULL, note = NULL WHERE lower(email) IN ${list}`, away),
];

// ---------- The timeline of a customer and of a role ----------
// ?1 the customer, ?2 the role or null (timelineEntries).
const OUTREACH_TIMELINE = `SELECT o.sent_at AS at, o.id, 'sent' AS what, COALESCE(h.full_name, o.email) AS person, o.company, o.match_id AS role, o.by_hand AS byHand, CASE WHEN o.by_hand = 1 THEN o.changed_by END AS who
      FROM outreach_mails o LEFT JOIN hiring_contacts h ON h.email = o.email WHERE o.candidate_id = ?1 AND (?2 IS NULL OR o.match_id = ?2) AND o.step > 0 AND o.state IN ('sent', 'bounced') AND o.sent_at IS NOT NULL
    UNION ALL SELECT o.answer_at, o.id, o.answer, COALESCE(h.full_name, o.email), o.company, o.match_id, 0, o.answered_by
      FROM outreach_mails o LEFT JOIN hiring_contacts h ON h.email = o.email WHERE o.candidate_id = ?1 AND (?2 IS NULL OR o.match_id = ?2) AND o.step > 0 AND o.answer IS NOT NULL AND o.answer_at IS NOT NULL`;
const outreachEntry = (row) => (row.what === 'sent' ? { title: 'Email to ' + [row.person, row.company].filter(Boolean).join(', '), text: row.byHand ? 'Sent by hand' : '', kind: '' }
  : { title: 'They answered: ' + (OUTREACH_ANSWERS[row.what] || row.what).toLowerCase(), text: [row.person, row.company].filter(Boolean).join(', '), kind: { interested: 'good', stop: 'bad' }[row.what] || '' });

// ---------- Alerts ----------
const outreachHealth = (db, at) => stmt(db, `SELECT (SELECT COUNT(*) FROM automation_state WHERE substr(key, 1, 14) = 'outreach-stop:') AS stopped,
  (SELECT COUNT(*) FROM outreach_mails WHERE (state = 'unsure' OR (state = 'sending' AND by_hand = 1)) AND taken_at < ?1) AS unsure,
  (SELECT COUNT(*) FROM outreach_mails WHERE step IN (1, 2) AND taken_at >= ?2 AND state IN ('sent', 'bounced')) AS out,
  (SELECT COUNT(*) FROM outreach_mails WHERE step IN (1, 2) AND taken_at >= ?2 AND state = 'bounced') AS back,
  (SELECT value FROM crm_settings WHERE key = 'outreach_switch') AS switch`, opsHoursAgo(at, 24), opsHoursAgo(at, 7 * 24)).first();
function outreachProblems(health) {
  const found = [], n = (count, one, more) => count + ' ' + (count === 1 ? one : more);
  if (health.stopped) found.push(['outreach:mailbox', 'amber', n(health.stopped, 'job mailbox', 'job mailboxes') + ' stopped sending HR emails', 'Control > HR outreach names the customers and the reasons. Look into the mailbox, then press "Send again" in the customer\'s window.']);
  if (health.unsure) found.push(['outreach:unsure', 'amber', n(health.unsure, 'HR email is', 'HR emails are') + ' not certain for more than a day', 'Nobody knows if they were sent. Look into the mailbox and say it in Hiring contacts, or in the customer\'s window.']);
  if (health.out >= 25 && health.back / health.out > 0.04) found.push(['outreach:bounced', 'red', health.back + ' of ' + health.out + ' HR emails of the last 7 days came back',
    jsonOr(health.switch, {})?.on === true ? 'An owner has allowed sending again. Look at the list these people came from before the next round.' : 'Sending is stopped for everybody. Look at the list these people came from before an owner allows it again.']);
  return found;
}

// ---------- What the customer reads ----------
// The employers we wrote to for them, one line for each company: name, job and first day. Only emails that Gmail confirmed: none that was sent by hand, none that came back.
// No person, no answer and no tool.
const outreachWrote = async (db, id, from = null, to = null) => (await all(stmt(db, `SELECT o.company, MIN(o.sent_at) AS at, (SELECT m.role FROM matches m WHERE m.id = o.match_id) AS role FROM outreach_mails o
  WHERE o.candidate_id = ?1 AND o.step IN (1, 2) AND o.state = 'sent' AND o.by_hand = 0 AND o.gmail_id IS NOT NULL AND (?2 IS NULL OR o.sent_at >= ?2) AND (?3 IS NULL OR o.sent_at < ?3)
  GROUP BY COALESCE(o.company_key, lower(o.company)) ORDER BY at DESC LIMIT 300`, id, from, to))).map((row) => ({ company: row.company, ...(row.role ? { role: row.role } : {}), day: todayInDublin(Date.parse(row.at)) }));
const outreachWroteWords = (n) => 'We wrote to ' + n + (n === 1 ? ' employer' : ' employers') + ' for you';
