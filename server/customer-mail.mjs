// Customer email drafts that wait for a team member's approval (audit items 32-36, migration 0039).
// A new automated customer email may not go out on its own: each one is made here as a draft, and nothing is sent until a
// team member reads it and presses Send in Operations > Messages > Emails to approve. Drafts are made on the 5-minute
// automations tick, only for events of the last 2 days, so switching a source on later never floods the list.
//   Employer update            an interview invitation, offer, rejection or assessment recorded by the team (items 32-33)
//   Ending soon                a paid service ends in 7 days or less, with a renewal offer and, for Application Support,
//                              the refund window of /refunds (item 35)
//   Funnel (server/funnel-emails.mjs, item 36)  only while an owner has switched them on (off by default): fit check
//                              tips (marketing opt-in only), intro call follow-ups (marketing opt-in only) and the missed
//                              call email. The fit check result, call confirmations and reminders, the set-up reminder and
//                              the referral ask are not made here: other emails already cover them, or they wait for a
//                              founder decision (docs/FUNNEL.md).
// An application that was sent makes no draft since 30 December 2026: the customer sees it in the dashboard and in the weekly report. Drafts of
// before (kind 'application-sent') stay in the table and are in no list (mailDraftShown).
//   Support answer (support-drafts.mjs, item 92)  an AI draft answer to mail sent to support@, written only from the
//                              published knowledge library, while an owner has it on and ANTHROPIC_API_KEY is set. Its note
//                              says it is an AI draft. Sending one to a customer also adds it to their support thread.
//   Automation (automations.mjs, item 93)  a rule's "Customer email draft" action: a published library email template
//                              filled for the customer of the event. An automation never sends a customer email itself.
// Routes:
//   GET  /api/staff/mail-drafts                        -> { drafts (blocked: why it cannot be sent, or null; stopped), recent, funnel, senderReady }   (team: 'ops')
//   POST /api/staff/mail-drafts/:id {action, subject?, body?}   action 'send' or 'discard'          (team: 'ops')
//   PUT  /api/staff/mail-drafts/settings {funnel?, supportAi?}                                     (owners: 'settings')
//   GET  /api/unsubscribe?lead=&t=      public: a page with one Unsubscribe button (t is signed, crmSign)
//   POST /api/unsubscribe?lead=&t=      public: the button, or the mail app's one-click unsubscribe (RFC 8058): the
//                                       lead's email address gets no more tips and offers
//   the same with ?who=&from=&t=        in a marketing email (mailings.mjs): a contact, and the mailing the link stands in

const MAIL_DRAFT_DAYS = 2;
const MAIL_DRAFT_KEEP_DAYS = 90;
const MAIL_DRAFT_LIMIT = 10;
const MAIL_DRAFT_SWITCH = 'mail-drafts:funnel';
const MAIL_DRAFT_COLUMNS = `d.id, d.kind, d.marketing, d.candidate_id AS candidateId, d.lead_id AS leadId, d.to_email AS toEmail, d.subject, d.body,
  d.state, d.created_at AS createdAt, d.decided_by AS decidedBy, d.decided_at AS decidedAt, d.sent_at AS sentAt, d.last_error AS lastError, d.note`;
const mailDraftShown = "d.kind <> 'application-sent'";
const MAIL_DRAFT_LABELS = { 'employer-update': 'Employer update', 'ending-soon': 'Service ends soon',
  funnel: 'Fit check and intro call', 'support-answer': 'Support answer (AI draft)', automation: 'Automation' };
// The funnel emails a draft is made for, and how long after its event (hours; the template's own delayHours).
const MAIL_FUNNEL_FIT = ['fit-nurture-2-week', 'fit-nurture-3-timeline', 'fit-nurture-4-last'];
const MAIL_FUNNEL_CALL = ['post-call-1-recap', 'post-call-2-questions', 'post-call-3-close'];
const MAIL_OFFICIAL_INFO = 'https://www.irishimmigration.ie/';
const mailFirstTip = (blocker) => 'fit-nurture-1-' + blocker.replace(/_/g, '-');
// An email that names Ireland or an Irish office is not for a person who answered "I live outside Ireland" (FUNNEL_OUTSIDE, funnel.mjs).
// Read from the template's own words, so an email that is reworded later follows the rule too (QA 23 Dec 2026, I10).
const mailNamesIreland = (template) => /\b(Ireland|Irish)\b/.test(FUNNEL_EMAILS.find((item) => item.id === template).bodyText);

// Contacts marks the person of an address Do not contact, on the record itself or on the one it was merged into.
const mailNoContact = (email) => `EXISTS (SELECT 1 FROM crm_people q LEFT JOIN crm_people k ON k.id = q.merged_into
  WHERE q.email = lower(${email}) AND (q.do_not_contact = 1 OR k.do_not_contact = 1))`;
// The customer applied on their own (kept by the agent sync), so "we sent your application" is not true.
const mailSelfApplied = (match) => `EXISTS (SELECT 1 FROM automation_state sa WHERE sa.key = 'applydesk-self-applied:' || ${match})`;
// A draft can wait for days (QA 23 Dec 2026, E4). These are no longer true, so they cannot be sent: an
// employer update that was removed (its key is 'update:' and its id, with ':' and a time behind it for an
// email about a change) or whose interview a newer message moved or cancelled, a service that no longer ends on that day (moved,
// removed, passed or bought again), and either of them for an account being deleted. An answer to a person's own message is
// never blocked: they may still need it while their account is deleted. today: an Irish day, "2026-12-23".
const mailOutOfDate = (today) => `CASE WHEN d.kind NOT IN ('employer-update', 'ending-soon') THEN 0
  WHEN EXISTS (SELECT 1 FROM service_deletion_requests r WHERE r.candidate_id = d.candidate_id) THEN 1
  WHEN substr(d.source_key, 1, 7) = 'update:' THEN NOT EXISTS (SELECT 1 FROM application_updates u WHERE u.id = substr(d.source_key, 8, instr(substr(d.source_key, 8) || ':', ':') - 1)
    AND NOT (u.category IN ('interview', 'info') AND EXISTS (SELECT 1 FROM application_updates n WHERE n.application_id = u.application_id AND n.id <> u.id AND n.meeting_json IS NOT NULL
      AND (n.received_at, n.created_at) > (u.received_at, u.created_at))))
  WHEN substr(d.source_key, 1, 7) = 'ending:' THEN NOT EXISTS (SELECT 1 FROM customer_services x WHERE 'ending:' || x.id || ':' || x.expires_on = d.source_key
    AND x.candidate_id = d.candidate_id AND x.removed_at IS NULL AND x.expires_on >= '${today}'
    AND NOT EXISTS (SELECT 1 FROM customer_services o WHERE o.candidate_id = x.candidate_id AND o.service = x.service AND o.removed_at IS NULL AND o.expires_on > x.expires_on))
  ELSE 0 END`;
// An AI answer to a support@ mail that a person answered by hand since then, or closed: a second answer would only confuse.
const mailAnswered = `(d.kind = 'support-answer' AND EXISTS (SELECT 1 FROM inbound_mail i LEFT JOIN support_messages s ON s.id = i.support_message_id
  LEFT JOIN public_enquiries e ON e.id = i.enquiry_id WHERE i.id = substr(d.source_key, 16) AND (s.reply IS NOT NULL OR e.workflow_status <> 'new')))`;
// What mailDraftBlocked needs, read with the draft (no extra query). mailDraftJoin goes with it.
const mailDraftChecks = () => `l.marketing_opt_in AS opt_in, ${mailOutOfDate(todayInDublin())} AS out_of_date, ${mailAnswered} AS answered, ${mailNoContact('d.to_email')} AS no_contact`;
const mailDraftJoin = 'LEFT JOIN funnel_leads l ON l.id = d.lead_id';
// Why this draft cannot be sent, in words for the team, or null. Do not contact stops tips, offers and the missed call email; a
// customer still gets the emails about their own applications and services.
function mailDraftBlocked(row) {
  if (row.out_of_date) return 'This is out of date. Discard it.';
  if (row.answered) return 'This message was already answered or closed. Discard it.';
  if (row.no_contact && (row.marketing === 1 || row.kind === 'intro-call-no-show')) return 'This person asked us not to contact them (Contacts), so this email cannot be sent. Discard it.';
  if (row.marketing === 1 && row.opt_in !== 1) return 'This person no longer wants tips and offers, so this email cannot be sent. Discard it.';
  return null;
}
// Drafts go out at once through serviceMailSend, which the company Gmail bridge cannot do: with that as the only sender none can be sent.
const mailDraftSender = (env) => { const sender = serviceMailSender(env); return sender === 'gmail' ? null : sender; };
// A send that stopped half way (the worker died) leaves the draft on 'sending'. After 10 minutes it can be sent again or
// discarded. The idempotency key stays 'draft-<id>', so for 24 hours Resend does not send a copy that did go again. After that,
// and with the other senders, a second copy can go, so the screen says that the email may already have gone.
const MAIL_DRAFT_STUCK_MINUTES = 10;
const MAIL_DRAFT_OPEN = "(shelf IS NULL AND (state IN ('draft', 'failed') OR (state = 'sending' AND decided_at < ?)))"; // shelf: not archived or deleted on the Database page
const mailDraftStuckBefore = (at) => new Date(Date.parse(at) - MAIL_DRAFT_STUCK_MINUTES * 60000).toISOString();

const mailFirstName = (name) => String(name || '').trim().split(/\s+/)[0].slice(0, 40);
const mailHoursAgo = (at, hours) => new Date(Date.parse(at) - hours * 3600000).toISOString();

async function mailFunnelOn(db) {
  const row = await stmt(db, 'SELECT value FROM service_control WHERE key = ?', MAIL_DRAFT_SWITCH).first();
  return row?.value === 'on';
}

// One draft row. INSERT OR IGNORE on source_key: the same event never makes a second draft.
function mailDraftInsert(db, at, { sourceKey, kind, marketing = 0, candidateId = null, leadId = null, to, subject, body, note = null }) {
  return stmt(db, `INSERT OR IGNORE INTO mail_drafts (id, source_key, kind, marketing, candidate_id, lead_id, to_email, subject, body, created_at, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, crypto.randomUUID(), sourceKey, kind, marketing, candidateId, leadId, to,
  String(subject).slice(0, 180), String(body).slice(0, 12000), at, note ? String(note).slice(0, 300) : null);
}

// The ending-soon email (no "in 5 days": the draft can wait a while before it is sent): the end date, a renewal offer and, for Application Support, the refund window of /refunds.
function mailEndingSoonCopy(row, origin) {
  const label = SERVICE_ACCESS.get(row.service) || row.service;
  const refund = row.service === 'application-support' ? '\n\nIf you have had no interview invitation by the end of your Application Support period, '
    + 'you can ask for a refund within 14 days after it ends. How to ask: ' + origin + '/refunds#interview-refund' : '';
  return ['Your ' + label + ' ends on ' + accessDayWords(row.expires_on), mailGreeting(row) + 'Your ' + label + ' ends on '
    + accessDayWords(row.expires_on) + '. Access runs to the end of that day.\n\n'
    + 'Would you like to keep it going? Reply to this email and we will send you a renewal quote.' + refund
    + '\n\nSee your services: ' + origin + '/dashboard#services' + customerSignOff()];
}

// The drafts about messages from employers. rows: MAIL_UPDATE_ROWS; key: the name of the draft, one for each message. An interview is said as
// interviews.mjs knows it, with every message about it, so the email names the time the customer's page names. An interview that was written
// down after its time gets none.
const MAIL_UPDATE_ROWS = `SELECT u.id, u.category, u.meeting_json AS meeting, m.id AS roleId, c.id AS candidate_id, c.email, ${CUSTOMER_NAME} AS name, m.company, m.role FROM application_updates u
      JOIN applications a ON a.id = u.application_id JOIN matches m ON m.id = a.match_id JOIN candidates c ON c.id = u.candidate_id ${CUSTOMER_NAME_JOINS}
      WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests r WHERE r.candidate_id = c.id)
        AND COALESCE(json_extract(u.meeting_json, '$.start') > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1)`;
const MAIL_INTERVIEW = { moved: 'interview-rescheduled', cancelled: 'interview-cancelled' };
async function mailUpdateDrafts(db, at, origin, rows, key = (row) => 'update:' + row.id) {
  const about = rows.filter((row) => INTERVIEW_KINDS.includes(row.category));
  const interviews = await interviewsOf(gatherReads(db), [...new Set(about.map((row) => row.roleId))]);
  return rows.map((row) => {
    const said = about.includes(row) ? jsonOr(row.meeting, null) : null;
    const interview = about.includes(row) ? interviews.get(row.roleId) : null;
    const kind = MAIL_INTERVIEW[said?.state] || (row.category === 'info' ? 'interview-details' : row.category);
    const [subject, opening] = employerUpdateCopy(kind, row.role, row.company, mailGreeting(row));
    const time = interview && interview.state !== 'cancelled' && kind !== 'interview-cancelled'
      ? '\n\n' + interviewLines(interview) + '\n\nAdd it to your calendar (log in first): ' + origin + '/api/application-service/' + encodeURIComponent(row.roleId) + '/interview.ics' : '';
    return mailDraftInsert(db, at, { sourceKey: key(row), kind: 'employer-update', candidateId: row.candidate_id, to: row.email, subject,
      body: opening.replace(' The details are below and in your job-search email.', ' Our team will be in touch about it.') + time
        + (/^interview(?!-cancelled)/.test(kind) ? '\n\nOur team will help you prepare. Book a 1-on-1 in your dashboard.' : '')
        + '\n\nView your application: ' + origin + '/dashboard' + customerRolePlace(row.roleId) + customerSignOff() });
  });
}
// The interview of a message changed (staffInterviewRoute). An email that waits for a teammate is written again with the new words. One that
// was sent, or that a teammate threw away, is followed by a new one for them to look at.
async function mailUpdateAgain(env, updateId) {
  const db = env.DB;
  const key = 'update:' + updateId;
  const [row, past] = await Promise.all([stmt(db, MAIL_UPDATE_ROWS + ' AND u.id = ?', updateId).first(),
    stmt(db, "SELECT COUNT(*) AS total FROM mail_drafts WHERE (source_key = ?1 OR substr(source_key, 1, length(?1) + 1) = ?1 || ':') AND state IN ('sending', 'sent', 'discarded')", key).first()]);
  if (!row || (past.total && !row.meeting) || (row.category === 'info' && !row.meeting)) return run(mailUpdateDrop(db, updateId));
  await batch(db, [mailUpdateDrop(db, updateId), ...await mailUpdateDrafts(db, now(), automationOrigin(env), [row], () => (past.total ? key + ':' + now() : key))]);
}
const mailUpdateDrop = (db, updateId) => stmt(db, "DELETE FROM mail_drafts WHERE (source_key = ?1 OR substr(source_key, 1, length(?1) + 1) = ?1 || ':') AND state IN ('draft', 'failed')", 'update:' + updateId);

// The customer drafts of one tick: employer updates and services that end soon.
async function mailCustomerDrafts(env, at, limit) {
  const db = env.DB;
  const origin = automationOrigin(env);
  const since = mailHoursAgo(at, MAIL_DRAFT_DAYS * 24);
  const live = `AND NOT EXISTS (SELECT 1 FROM service_deletion_requests r WHERE r.candidate_id = c.id)`;
  const queries = [];
  const updates = await all(stmt(db, `${MAIL_UPDATE_ROWS} AND u.created_at >= ? AND (u.category IN ('interview', 'offer', 'rejection', 'assessment') OR (u.category = 'info' AND u.meeting_json IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM mail_drafts d WHERE d.source_key = 'update:' || u.id) ORDER BY u.created_at LIMIT ?`, since, limit));
  if (updates.length) queries.push(...await mailUpdateDrafts(db, at, origin, updates));
  const today = todayInDublin();
  for (const row of await all(stmt(db, `SELECT x.id, x.service, x.expires_on, c.id AS candidate_id, c.email, ${CUSTOMER_NAME} AS name FROM customer_services x
      JOIN candidates c ON c.id = x.candidate_id ${CUSTOMER_NAME_JOINS}
    WHERE x.removed_at IS NULL AND x.expires_on > ? AND x.expires_on <= ? ${live}
      AND NOT EXISTS (SELECT 1 FROM customer_services o WHERE o.candidate_id = x.candidate_id AND o.service = x.service AND o.removed_at IS NULL AND o.expires_on > x.expires_on)
      AND NOT EXISTS (SELECT 1 FROM mail_drafts d WHERE d.source_key = 'ending:' || x.id || ':' || x.expires_on) ORDER BY x.expires_on LIMIT ?`,
  today, accessAddDays(today, 7), limit))) {
    const [subject, body] = mailEndingSoonCopy(row, origin);
    queries.push(mailDraftInsert(db, at, { sourceKey: 'ending:' + row.id + ':' + row.expires_on, kind: 'ending-soon', candidateId: row.candidate_id,
      to: row.email, subject, body }));
  }
  if (queries.length) await batch(db, queries);
  return queries.length;
}

// The funnel drafts of one tick, while an owner has them switched on. Marketing emails need the person's opt-in, the
// company's postal address and the signing key for the unsubscribe link; a missing one makes no draft and one owner task.
async function mailFunnelDrafts(env, at, limit) {
  const db = env.DB;
  if (!await mailFunnelOn(db)) return 0;
  const origin = automationOrigin(env);
  const address = (await companyDetails(db)).registeredAddress?.trim();
  if (!address || !await crmSign(env, 'unsubscribe:check')) {
    await serviceMailProblem(env, 'Funnel emails need the company address', 'Funnel email drafts are switched on, but '
      + (address ? 'GRADHARBOUR_CONTACT_KEY (it signs the unsubscribe links) is not set.' : 'the registered postal address is empty in Operations > Settings > Company.')
      + ' No funnel drafts are made until it is set. Then close this task.');
    return 0;
  }
  const base = { bookUrl: origin + '/book-call', servicesUrl: origin + '/services', fitCheckUrl: origin + '/fit-check', refundsUrl: origin + '/refunds#interview-refund',
    irishImmigrationUrl: MAIL_OFFICIAL_INFO, postalAddress: address };
  const made = [];
  const add = async (template, sourceKey, row, extra = {}) => {
    const marketing = FUNNEL_EMAILS.find((item) => item.id === template)?.kind === 'marketing';
    const vars = { ...base, firstName: mailFirstName(row.name) || 'there', ...extra };
    if (row.lead_id) vars.unsubscribeUrl = await mailUnsubscribeUrl(env, row.lead_id);
    try {
      const email = renderFunnelEmail(template, vars);
      made.push(mailDraftInsert(db, at, { sourceKey, kind: template, marketing: marketing ? 1 : 0, leadId: row.lead_id || null, to: row.email,
        subject: email.subject, body: email.text }));
    } catch (error) {
      console.error('Funnel draft not made (' + template + '):', error?.message || 'Error');
    }
  };
  // Fit check tips: the first one fits the person's main blocker. A booked call or a closed lead stops the series. One series
  // per person (QA 17 Dec 2026, H2): a later fit check from an address that already has one running gets no second series.
  // None for a form held as spam or a person marked Do not contact (QA 23 Dec 2026).
  const fitWindow = (hours) => [mailHoursAgo(at, hours + MAIL_DRAFT_DAYS * 24), mailHoursAgo(at, hours)];
  for (const template of ['fit-nurture-1', ...MAIL_FUNNEL_FIT]) {
    const hours = template === 'fit-nurture-1' ? 24 : FUNNEL_EMAILS.find((item) => item.id === template).delayHours;
    // The blockers for which this tip names Ireland: not for people who live outside it.
    const irish = [...FUNNEL_BLOCKERS.keys()].filter((blocker) => mailNamesIreland(template === 'fit-nurture-1' ? mailFirstTip(blocker) : template));
    for (const row of await all(stmt(db, `SELECT l.id AS lead_id, l.name, l.email, l.blocker FROM funnel_leads l
      WHERE l.shelf IS NULL AND l.source = 'fit-check' AND l.marketing_opt_in = 1 AND l.status IN ('new', 'contacted') AND l.country = 'IE'
        AND l.created_at >= ? AND l.created_at <= ? AND NOT EXISTS (SELECT 1 FROM mail_drafts d WHERE d.source_key = ? || l.id)
        AND (l.visa_type <> ? OR l.blocker NOT IN (SELECT value FROM json_each(?)))
        AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam') AND NOT ${mailNoContact('l.email')}
        AND NOT EXISTS (SELECT 1 FROM funnel_leads o WHERE lower(o.email) = lower(l.email) AND o.id <> l.id AND o.source = 'fit-check'
          AND o.marketing_opt_in = 1 AND o.status IN ('new', 'contacted') AND (o.created_at < l.created_at OR (o.created_at = l.created_at AND o.id < l.id)))
      ORDER BY l.created_at LIMIT ?`,
    ...fitWindow(hours), template + ':', FUNNEL_OUTSIDE, JSON.stringify(irish), limit))) {
      await add(template === 'fit-nurture-1' ? mailFirstTip(row.blocker) : template, template + ':' + row.lead_id, row);
    }
  }
  // After an intro call that took place, while the person is not yet a customer.
  for (const template of MAIL_FUNNEL_CALL) {
    const hours = FUNNEL_EMAILS.find((item) => item.id === template).delayHours;
    for (const row of await all(stmt(db, `SELECT c.id, c.lead_id, c.name, c.email, l.recommended_service FROM intro_calls c JOIN funnel_leads l ON l.id = c.lead_id
      WHERE c.shelf IS NULL AND l.shelf IS NULL AND c.status = 'done' AND c.kind = 'intro' AND l.marketing_opt_in = 1 AND l.status <> 'converted' AND l.country = 'IE'
        AND c.starts_at >= ? AND c.starts_at <= ? AND NOT EXISTS (SELECT 1 FROM candidates x WHERE lower(x.email) = lower(c.email)) AND NOT ${mailNoContact('c.email')}
        AND NOT EXISTS (SELECT 1 FROM mail_drafts d WHERE d.source_key = ? || c.id) AND (l.visa_type <> ? OR ? = 0) ORDER BY c.starts_at LIMIT ?`,
    ...fitWindow(hours), template + ':', FUNNEL_OUTSIDE, Number(mailNamesIreland(template)), limit))) {
      await add(template, template + ':' + row.id, row, { serviceName: FUNNEL_SERVICES.get(row.recommended_service) || 'Application Support' });
    }
  }
  // A missed intro call: a service email (no opt-in needed), an hour after the booked time. It keeps its lead, so erasing the
  // person removes the draft too (QA 23 Dec 2026, C4).
  for (const row of await all(stmt(db, `SELECT c.id, c.lead_id, c.name, c.email, c.starts_at FROM intro_calls c
    WHERE c.shelf IS NULL AND c.status = 'no_show' AND c.kind = 'intro' AND c.starts_at >= ? AND c.starts_at <= ? AND NOT ${mailNoContact('c.email')}
      AND NOT EXISTS (SELECT 1 FROM mail_drafts d WHERE d.source_key = 'intro-call-no-show:' || c.id) ORDER BY c.starts_at LIMIT ?`,
  ...fitWindow(1), limit))) {
    await add('intro-call-no-show', 'intro-call-no-show:' + row.id, row, { callTime: introCallLabel(row.starts_at) });
  }
  if (made.length) await batch(db, made);
  return made.length;
}

// The 5-minute tick: make the new drafts, and forget decided drafts after MAIL_DRAFT_KEEP_DAYS. Each step is one query when it has
// nothing to do.
async function mailDraftsTick(env, at = now(), { limit = MAIL_DRAFT_LIMIT } = {}) {
  const made = await mailCustomerDrafts(env, at, limit) + await mailFunnelDrafts(env, at, limit);
  await run(stmt(env.DB, "DELETE FROM mail_drafts WHERE state IN ('sent', 'discarded') AND COALESCE(sent_at, decided_at, created_at) < ?",
    mailHoursAgo(at, MAIL_DRAFT_KEEP_DAYS * 24)));
  return { made };
}

// blocked: why it cannot be sent (or null). stopped: a send that stopped half way, so it may already have gone.
const mailDraftOut = ({ opt_in, out_of_date, answered, no_contact, ...row }, stuckBefore = '') => ({ ...row, marketing: row.marketing === 1, label: MAIL_DRAFT_LABELS[row.kind] || MAIL_DRAFT_LABELS.funnel,
  blocked: ['sent', 'discarded'].includes(row.state) ? null : mailDraftBlocked({ ...row, opt_in, out_of_date, answered, no_contact }),
  stopped: row.state === 'sending' && row.decidedAt < stuckBefore });

async function mailDraftsList(env) {
  const db = env.DB;
  const [open, recent] = await Promise.all([
    all(stmt(db, `SELECT ${MAIL_DRAFT_COLUMNS}, (SELECT c.lead_email FROM candidates c WHERE c.id = d.candidate_id) AS lead, ${mailDraftChecks()} FROM mail_drafts d ${mailDraftJoin} WHERE d.shelf IS NULL AND d.state IN ('draft', 'sending', 'failed') AND ${mailDraftShown} ORDER BY d.created_at DESC LIMIT 100`)),
    all(stmt(db, `SELECT ${MAIL_DRAFT_COLUMNS} FROM mail_drafts d WHERE d.shelf IS NULL AND d.state IN ('sent', 'discarded') ORDER BY COALESCE(d.sent_at, d.decided_at) DESC LIMIT 20`)),
  ]);
  return json(await workNamed(env, { drafts: open.map((row) => mailDraftOut(row, mailDraftStuckBefore(now()))), recent: recent.map((row) => mailDraftOut(row)), funnel: await mailFunnelOn(db), supportAi: await supportAiOn(db),
    aiReady: waAiReady(env), senderReady: Boolean(mailDraftSender(env)) }, workTeam(env), { kind: 'draft', rows: 'drafts' }));
}

// Send or discard one draft. A send claims the draft first (state 'sending'), so two clicks send one email. The team
// member may correct the subject and text; the email copy rules still apply.
async function mailDraftDecide(request, env, user, id) {
  const db = env.DB;
  const data = await readJson(request, 16384);
  const row = await stmt(db, `SELECT d.*, ${mailDraftChecks()} FROM mail_drafts d ${mailDraftJoin} WHERE d.id = ?`, id).first();
  if (!row) fail(404, 'This draft was not found.');
  const at = now();
  const stuckBefore = mailDraftStuckBefore(at);
  if (data.action === 'discard') {
    const [result] = await batch(db, [
      stmt(db, "UPDATE mail_drafts SET state = 'discarded', decided_by = ?, decided_at = ? WHERE id = ? AND " + MAIL_DRAFT_OPEN, user.email, at, id, stuckBefore),
      trackActivity(db, 'staff', user, 'Email draft discarded: ' + row.kind, id, at, { candidateId: row.candidate_id, afterWrite: true }),
    ]);
    if (!result.meta?.changes) fail(409, 'This draft was already sent or discarded. Reload the list.');
    return json({ state: 'discarded' });
  }
  if (data.action !== 'send') fail(422, 'Choose Send or Discard.');
  if (!['draft', 'failed'].includes(row.state) && !(row.state === 'sending' && row.decided_at < stuckBefore)) fail(409, 'This draft was already sent or discarded. Reload the list.');
  if (!mailDraftSender(env)) fail(409, 'No email sender is set up, so nothing can be sent. Set GRADHARBOUR_RESEND_KEY first (docs/HOSTING.md).');
  const blocked = mailDraftBlocked(row);
  if (blocked) fail(409, blocked);
  const subject = data.subject === undefined ? row.subject : field(data.subject, 'Subject', 180, true);
  const body = data.body === undefined ? row.body : field(data.body, 'Email text', 12000, true);
  const problems = copyProblems(subject + '\n' + body, 'email');
  if (problems.length) fail(422, problems.join(' '));
  const [claim] = await batch(db, [stmt(db, `UPDATE mail_drafts SET state = 'sending', subject = ?, body = ?, decided_by = ?, decided_at = ?
    WHERE id = ? AND ${MAIL_DRAFT_OPEN}`, subject, body, user.email, at, id, stuckBefore)]);
  if (!claim.meta?.changes) fail(409, 'This draft was already sent or discarded. Reload the list.');
  // A marketing email carries List-Unsubscribe and List-Unsubscribe-Post (RFC 8058), so mail apps show their own one-click
  // unsubscribe; it posts to the same signed link (mailUnsubscribe).
  const headers = row.marketing === 1 && row.lead_id ? await mailUnsubscribeHeaders(env, row.lead_id) : null;
  try {
    await serviceMailSend(env, { idempotencyKey: 'draft-' + id, to: row.to_email, subject, body, headers });
  } catch (error) {
    const reason = String(error?.code || error?.name || 'Error').slice(0, 60);
    await batch(db, [stmt(db, "UPDATE mail_drafts SET state = 'failed', last_error = ? WHERE id = ?", reason, id),
      trackActivity(db, 'staff', user, 'Email draft not sent: ' + row.kind, id, now(), { candidateId: row.candidate_id, details: { reason } })]);
    fail(502, 'The email was not sent (' + reason + '). Try again later.');
  }
  const sentAt = now();
  await batch(db, [stmt(db, "UPDATE mail_drafts SET state = 'sent', sent_at = ?, last_error = NULL WHERE id = ?", sentAt, id),
    trackActivity(db, 'staff', user, 'Email draft approved and sent: ' + row.kind, id, sentAt, { candidateId: row.candidate_id }),
    ...supportAnswerThread(db, row, body, user, sentAt)]);
  return json({ state: 'sent', sentAt });
}

async function mailDraftsRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/mail-drafts/settings') {
    if (method === 'GET') return json({ funnel: await mailFunnelOn(env.DB), supportAi: await supportAiOn(env.DB), aiReady: waAiReady(env) });
    if (method !== 'PUT') fail(405, 'Use GET or PUT for the email draft settings.');
    const data = await readJson(request, 256);
    const switches = [['funnel', MAIL_DRAFT_SWITCH, 'Funnel email drafts'], ['supportAi', SUPPORT_AI_SWITCH, 'AI draft answers to support@ mail']]
      .filter(([name]) => data[name] !== undefined);
    if (!switches.length || (data.funnel !== undefined && typeof data.funnel !== 'boolean')) fail(422, 'Choose on or off for the funnel email drafts.');
    if (data.supportAi !== undefined && typeof data.supportAi !== 'boolean') fail(422, 'Choose on or off for the AI draft answers.');
    const at = now();
    await batch(env.DB, switches.flatMap(([name, key, label]) => [
      stmt(env.DB, 'INSERT INTO service_control (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, data[name] ? 'on' : 'off'),
      trackActivity(env.DB, 'staff', user, label + ' turned ' + (data[name] ? 'on' : 'off'), key, at),
    ]));
    return json({ funnel: await mailFunnelOn(env.DB), supportAi: await supportAiOn(env.DB) });
  }
  if (pathname === '/api/staff/mail-drafts') {
    if (method !== 'GET') fail(405, 'Use GET for the email drafts.');
    return mailDraftsList(env);
  }
  const one = pathname.match(/^\/api\/staff\/mail-drafts\/([^/]+)$/);
  if (!one) return null;
  if (method !== 'POST') fail(405, 'Use POST to send or discard a draft.');
  return mailDraftDecide(request, env, user, decodePath(one[1]));
}

// The signed unsubscribe link of a lead's marketing emails, and the headers that point mail apps at it.
async function mailUnsubscribeUrl(env, lead) {
  return automationOrigin(env) + '/api/unsubscribe?lead=' + encodeURIComponent(lead) + '&t=' + await crmSign(env, 'unsubscribe:' + lead);
}
async function mailUnsubscribeHeaders(env, lead) {
  return { 'List-Unsubscribe': '<' + await mailUnsubscribeUrl(env, lead) + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}

// The small page behind a link in an email: a title, a sentence and mostly one button. The key in its address goes to no other site. With 'no-referrer' a browser
// would send the form with "Origin: null", and checkOrigin (common.mjs) refuses that: the button would do nothing.
// Its few lines of style are allowed by their hash, only here: the policy of the other pages (security.mjs) stays as it is. check-job-mailbox-page opens the page.
const MAIL_LINK_POLICY = "default-src 'none'; style-src 'sha256-FTYrqXWxnzXwoYy7N1jmNLtLTNp8t03vPILtNX7/WqA='; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
function mailLinkPage(request, status, title, lines) {
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin', 'x-robots-tag': 'noindex', 'content-security-policy': MAIL_LINK_POLICY };
  return new Response(request.method === 'HEAD' ? null : '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><title>' + title + ' | GradHarbour</title>'
    + '<style>body{font:17px/1.5 system-ui,sans-serif;max-width:34rem;margin:12vh auto;padding:0 1.25rem;color:#1c1c1e}'
    + 'button{font:inherit;padding:.6rem 1.2rem;border:0;border-radius:10px;background:#0a66c2;color:#fff;cursor:pointer}</style></head><body>'
    + '<h1>' + title + '</h1>' + lines.join('') + '</body></html>\n', { status, headers });
}

// Did the person of this address agree to tips and offers? Contacts knows it, and a form that came a moment ago (recSync).
const mailTipsAgreed = (email) => `(EXISTS (SELECT 1 FROM crm_people o JOIN crm_people k ON k.id = COALESCE(o.merged_into, o.id) WHERE o.email = lower(${email}) AND k.consent = 'opt_in')
  OR EXISTS (SELECT 1 FROM funnel_leads f WHERE lower(f.email) = lower(${email}) AND f.marketing_opt_in = 1))`;

// No more tips and offers to this address: the tick on every fit check made with it, the drafts that wait, the consent on its Contacts record (QA 23 Dec 2026, C5) and what was answered in the
// dashboard, so nobody uses it for another mailing. by and note: why, as the draft and Contacts say it.
function mailTipsEnd(db, email, by, note, at) {
  const address = String(email || '').toLowerCase();
  return [stmt(db, 'UPDATE funnel_leads SET marketing_opt_in = 0, updated_at = ?2 WHERE marketing_opt_in = 1 AND lower(email) = ?1', address, at),
    stmt(db, "UPDATE mail_drafts SET state = 'discarded', decided_by = ?3, decided_at = ?2 WHERE marketing = 1 AND state IN ('draft', 'failed') AND (lower(to_email) = ?1 OR lead_id IN (SELECT id FROM funnel_leads WHERE lower(email) = ?1))", address, at, by),
    stmt(db, `UPDATE crm_people SET consent = 'none', consent_at = NULL, consent_note = ?3, updated_at = ?2 WHERE consent = 'opt_in'
      AND id IN (SELECT COALESCE(merged_into, id) FROM crm_people WHERE email = ?1)`, address, at, note),
    stmt(db, "UPDATE candidates SET tips = 'no', tips_at = ?2 WHERE email = ?1 COLLATE NOCASE AND tips = 'yes'", address, at)];
}

// The unsubscribe link of a marketing email: no log-in, the signed link is the key. QA 17 Dec 2026 (H9): opening the link
// (GET or HEAD) only shows a page with one button, because mail scanners open every link in an email. The button posts to
// the same link, and so does a mail app's one-click unsubscribe (RFC 8058, no Origin). The post stops tips and offers for
// the email address of the lead or the contact (mailTipsEnd). A repeat changes nothing and logs nothing more. Emails about a booking or an account still come.
async function mailUnsubscribe(request, env, url) {
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) fail(405, 'Use GET or POST.');
  const [lead, who, from, token] = ['lead', 'who', 'from', 't'].map((name) => String(url.searchParams.get(name) || '').slice(0, 80));
  const expected = who ? await crmSign(env, 'unsubscribe:person:' + who + ':' + from) : lead ? await crmSign(env, 'unsubscribe:' + lead) : null;
  const page = (status, title, ...lines) => mailLinkPage(request, status, title, lines);
  if (!expected || token !== expected) {
    return page(400, 'Link not valid', '<p>This unsubscribe link is not valid. Reply to any GradHarbour email and we will take you off the list.</p>');
  }
  if (request.method !== 'POST') {
    const action = '/api/unsubscribe?' + (who ? 'who=' + encodeURIComponent(who) + '&amp;from=' + encodeURIComponent(from) : 'lead=' + encodeURIComponent(lead)) + '&amp;t=' + token;
    return page(200, 'Unsubscribe from tips and offers', '<p>Press the button to stop GradHarbour tips and offers to your email address.'
      + ' Emails about a booking or an account you have with us still come.</p>',
    '<form method="post" action="' + action + '"><button type="submit">Unsubscribe</button></form>');
  }
  const db = env.DB, at = now();
  const known = await stmt(db, `SELECT x.email, ${mailTipsAgreed('x.email')} AS agreed, (SELECT id FROM candidates WHERE email = x.email COLLATE NOCASE) AS account FROM ${who ? 'crm_people' : 'funnel_leads'} x WHERE x.id = ?`, who || lead).first();
  if (known?.agreed) await batch(db, [...mailTipsEnd(db, known.email, 'unsubscribe link', 'Unsubscribed by link', at),
    trackActivity(db, 'system', ACTIVITY_MAILER, 'Unsubscribed from tips and offers', who || lead, at, { candidateId: known.account }),
    // Counted once for the mailing whose link it was (mailings.mjs).
    stmt(db, 'UPDATE mailing_sends SET left_at = ?3 WHERE mailing_id = ?1 AND person_id = ?2 AND left_at IS NULL', from, who, at), stmt(db, 'UPDATE mailings SET unsubscribed = unsubscribed + 1 WHERE id = ? AND changes() > 0', from)]);
  return page(200, 'You are unsubscribed', '<p>GradHarbour will send you no more tips or offers. Emails about a booking or an account you have with us still come.</p>');
}
