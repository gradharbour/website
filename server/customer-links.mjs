// LinkedIn profile links, employer updates about applications and the weekly update email (migration 0024).
// - A person's LinkedIn link is saved by the person (Details), the team (Operations) or an ApplyJet agent (with the
//   LinkedIn deliverable). Until someone saves one, the link the person gave with their application service is shown.
// - Employer updates are emails about an application: an ApplyJet agent reads them in the person's job-search
//   mailbox (record kind "email", docs/AGENT-LINK.md) or the team records them. The person sees each one, dated, under
//   the application. A change of stage is sent apart as a status, so the stage history keeps one source.
// - Customer email goes through the service gateway when one is set, else Cloudflare Email Sending (binding MAIL) from
//   GRADHARBOUR_MAIL_FROM, else Resend from noreply@ the site's domain (GRADHARBOUR_RESEND_KEY, the sender the log-in codes
//   use), else the company Gmail through the Operations bridge. With Resend and the bridge both set, an email Resend
//   refused 3 times goes to the company Gmail for its last 2 tries. With none, emails wait in the queue, Operations says
//   why and the owner gets one task. Every email sent or refused is a row in the activity log.

const LINKEDIN_HOST = /^([a-z]{2,3}\.)?linkedin\.com$/;
const LINKEDIN_HINT = 'Enter a LinkedIn profile link, such as https://www.linkedin.com/in/your-name.';
const UPDATE_CATEGORIES = new Map([['received', 'Application received'], ['assessment', 'Assessment'], ['interview', 'Interview invitation'],
  ['offer', 'Offer'], ['rejection', 'Not progressing'], ['info', 'Employer update']]);
const UPDATE_COLUMNS = `u.id, u.application_id AS applicationId, u.source, u.category, u.sender, u.subject, u.received_at AS receivedAt,
  u.added_by AS addedBy, u.created_at AS createdAt, u.meeting_json AS meeting`;

// A profile link on linkedin.com (or a country subdomain), as https://www.linkedin.com/in/<name>. Company pages, posts
// and other sites are refused. An empty value removes the link.
function linkedinProfileUrl(value) {
  let input = field(value, 'LinkedIn profile link', 300);
  if (!input) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(input)) input = 'https://' + input;
  let url;
  try { url = new URL(input); } catch { fail(422, LINKEDIN_HINT); }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '');
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || !LINKEDIN_HOST.test(host)
    || !/^\/in\/[A-Za-z0-9%_.-]{2,100}$/.test(path)) fail(422, LINKEDIN_HINT);
  return 'https://www.linkedin.com' + path;
}

function linkedinOrNull(value) {
  try { return linkedinProfileUrl(typeof value === 'string' ? value : ''); } catch { return null; }
}

// The saved link, else the one given with the application service. `by` says who saved it: the person, the team
// (a team member's email for Operations, "team" for the person's own view) or an agent.
async function linkedinFor(db, candidateId) {
  const row = await stmt(db, `SELECT l.linkedin_url AS url, l.updated_at AS updatedAt, l.updated_by AS updatedBy, p.profile_json AS profile
    FROM candidates c LEFT JOIN candidate_links l ON l.candidate_id = c.id LEFT JOIN application_permissions p ON p.candidate_id = c.id
    WHERE c.id = ?`, candidateId).first();
  if (!row) return { url: null, updatedAt: null, by: null };
  if (row.updatedAt) return { url: row.url || null, updatedAt: row.updatedAt, by: row.updatedBy };
  const given = linkedinOrNull(jsonOr(row.profile, {})?.linkedin);
  return { url: given, updatedAt: null, by: given ? 'application-service' : null };
}

// The application form and its draft hold the link too, and the contact line of a tailored CV is made from the form, so a
// save writes all three (QA 23 Dec 2026, B13: the form and new CVs kept the old link). The form's revision and date stay as
// they are, so a form that is open in another tab can still be saved.
async function saveLinkedin(db, actor, candidateId, value, by) {
  const url = linkedinProfileUrl(value);
  const at = now();
  await batch(db, linkedinWrites(db, actor, candidateId, url, by, at));
  return { url, updatedAt: at, by };
}

// form: { table, link } of the form that is saved at this moment (at) in the same batch (customer-setup.mjs). When that form is refused,
// because it changed in another tab, the link stays as it is too. The table must hold this very link: two tabs can save in the same
// millisecond, and then the moment alone does not say whose form it is.
function linkedinWrites(db, actor, candidateId, url, by, at, form = null) {
  return [
    stmt(db, `INSERT INTO candidate_links (candidate_id, linkedin_url, updated_at, updated_by) SELECT ?1, ?2, ?3, ?4
      WHERE ${form ? `EXISTS (SELECT 1 FROM ${form.table} WHERE candidate_id = ?1 AND updated_at = ?3 AND json_extract(profile_json, '$.linkedin') = ?5)` : '1'}
      ON CONFLICT(candidate_id) DO UPDATE SET linkedin_url = excluded.linkedin_url, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    candidateId, url, at, by, ...(form ? [form.link] : [])),
    trackActivity(db, actor.isAgent ? 'agent' : by === 'customer' ? 'customer' : 'staff', actor, url ? 'LinkedIn link saved' : 'LinkedIn link removed',
      candidateId, at, { candidateId, afterWrite: true }),
    ...['application_permissions', 'onboarding_drafts'].map((table) => stmt(db, `UPDATE ${table} SET profile_json = json_set(profile_json, '$.linkedin', ?1)
      WHERE candidate_id = ?2 AND json_valid(profile_json)
        AND EXISTS (SELECT 1 FROM candidate_links WHERE candidate_id = ?2 AND updated_at = ?3 AND COALESCE(linkedin_url, '') = ?1)`,
    url || '', candidateId, at)),
  ];
}

// ---------- Employer updates ----------
function updateCategory(value) {
  if (!UPDATE_CATEGORIES.has(value)) fail(422, 'Choose the kind of update: received, assessment, interview, offer, rejection or info.');
  return value;
}

// The day (YYYY-MM-DD, kept as noon UTC) or the time the email arrived. Not in the future and not before 2020.
function updateReceivedAt(value) {
  const text = field(value, 'Date received', 40, true);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + 'T12:00:00Z') : new Date(text);
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 86400000 || date.getUTCFullYear() < 2020) {
    fail(422, 'Send the date the email arrived, such as 2026-12-09.');
  }
  return date.toISOString();
}

// meeting: the interview the message announces (interviews.mjs). A change of it has its own name, and the team's form gets it as interview.
const UPDATE_INTERVIEW = { moved: 'Interview time changed', cancelled: 'Interview cancelled' };
function updateLabel({ category, meeting }) {
  return UPDATE_INTERVIEW[jsonOr(meeting, null)?.state] || UPDATE_CATEGORIES.get(category) || 'Employer update';
}
function updateView({ meeting, ...row }) {
  const interview = interviewForm(meeting);
  return { ...row, label: updateLabel({ ...row, meeting }), ...(interview ? { interview } : {}) };
}

// Saves one update. A record key already used returns null (the agent's sync answers "duplicate").
// meeting: the interview it announces, as JSON (engineMeeting, engine-link.mjs).
async function addApplicationUpdate(db, actor, application, data, { source, key = null, meeting = null }) {
  const category = updateCategory(data.category);
  const sender = field(data.from ?? data.sender, 'Sender', 200) || null;
  const subject = field(data.subject, 'Subject', 200) || null;
  const receivedAt = updateReceivedAt(data.receivedOn ?? data.receivedAt);
  const id = crypto.randomUUID();
  const at = now(), answer = ['interview', 'offer', 'rejection', 'assessment'].includes(category);
  // The day to follow up follows the employer: an answer ends it, any other word of them moves it on. Only when the update is new.
  const follow = `date(?1, '+' || ${engineFollowDays('?2')} || ' days')`;
  const [inserted] = await batch(db, [
    stmt(db, `INSERT INTO application_updates (id, application_id, candidate_id, source, category, sender, subject, received_at, record_key, added_by, created_at, meeting_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(record_key) DO NOTHING RETURNING id`,
    id, application.id, application.candidateId, source, category, sender, subject, receivedAt, key, actor.isAgent ? 'agent:' + actor.name : actor.email, at, meeting),
    trackActivity(db, actor.isAgent ? 'agent' : 'staff', actor, 'Employer update recorded: ' + UPDATE_CATEGORIES.get(category).toLowerCase(),
      application.id, at, { candidateId: application.candidateId, afterWrite: true }),
    answer ? stmt(db, 'UPDATE applications SET follow_up_on = NULL WHERE id = ?1 AND EXISTS (SELECT 1 FROM application_updates WHERE id = ?2)', application.id, id)
      : stmt(db, `UPDATE applications SET follow_up_on = ${follow} WHERE id = ?3 AND follow_up_on < ${follow} AND EXISTS (SELECT 1 FROM application_updates WHERE id = ?4)`, receivedAt, application.candidateId, application.id, id),
  ]);
  return inserted.results?.length ? id : null;
}

async function updatesFor(db, candidateId, applicationIds = null) {
  if (applicationIds && !applicationIds.length) return [];
  // 500 at most. Interviews and answers stay in before receipts, so an interview to come does not go missing behind hundreds of newer receipts.
  const rows = await all(stmt(db, `SELECT * FROM (SELECT ${UPDATE_COLUMNS} FROM application_updates u WHERE u.candidate_id = ?
      ORDER BY u.meeting_json IS NULL, u.category = 'received', u.received_at DESC LIMIT 500)
    ORDER BY receivedAt DESC, createdAt DESC`, candidateId));
  const wanted = applicationIds ? new Set(applicationIds) : null;
  return rows.filter((row) => !wanted || wanted.has(row.applicationId)).map((row) => ({ ...row, label: updateLabel(row) }));
}

// The newest update of each application, for the trackers.
async function latestUpdates(db, candidateId, applicationIds) {
  const latest = new Map();
  for (const row of await updatesFor(db, candidateId, applicationIds)) if (!latest.has(row.applicationId)) latest.set(row.applicationId, row);
  return latest;
}

async function staffAddUpdate(request, db, user, applicationId) {
  const data = await readJson(request, 4096);
  const application = await stmt(db, `SELECT a.id, m.candidate_id AS candidateId FROM applications a JOIN matches m ON m.id = a.match_id
    WHERE a.id = ?`, applicationId).first();
  if (!application) fail(404, 'This application was not found.');
  // The interview it announces can come with it (interviews.mjs).
  const meeting = data.interview ? interviewText(data.interview) : null;
  if (meeting && !INTERVIEW_KINDS.includes(data.category)) fail(422, 'Only an interview invitation or an employer update can have an interview.');
  const id = await addApplicationUpdate(db, user, application, data, { source: 'team', meeting });
  const [update] = await all(stmt(db, `SELECT ${UPDATE_COLUMNS} FROM application_updates u WHERE u.id = ?`, id));
  return json({ update: updateView(update) }, 201);
}

async function staffDeleteUpdate(db, user, id) {
  const row = await stmt(db, 'SELECT candidate_id AS candidateId, application_id AS applicationId FROM application_updates WHERE id = ?', id).first();
  if (!row) fail(404, 'This update was not found.');
  const at = now();
  await batch(db, [
    stmt(db, 'DELETE FROM application_updates WHERE id = ?', id),
    trackActivity(db, 'staff', user, 'Employer update deleted', row.applicationId, at, { candidateId: row.candidateId, afterWrite: true }),
    mailUpdateDrop(db, id), // the email about it that still waited for a teammate goes with it
  ]);
  return new Response(null, { status: 204 });
}

// ---------- Customer email: the weekly and monthly report, service emails, welcome and reconnect ----------
// Who sends customer email: the application gateway, Cloudflare Email Sending (the MAIL binding with
// GRADHARBOUR_MAIL_FROM), Resend (GRADHARBOUR_RESEND_KEY, as for log-in codes), or else the company Gmail through the
// Operations bridge (docs/CRM.md). Null when none is set up.
const SERVICE_MAIL_TRIES = 5;
const SERVICE_MAIL_RESEND_TRIES = 3;
const SERVICE_MAIL_NO_SENDER = 'Customer emails are not being sent';
const SERVICE_MAIL_FAILING = 'Customer emails are failing';
function serviceMailResendKey(env) {
  return typeof env.GRADHARBOUR_RESEND_KEY === 'string' && ACCOUNT_EMAIL_RESEND_KEY.test(env.GRADHARBOUR_RESEND_KEY) ? env.GRADHARBOUR_RESEND_KEY : null;
}

function serviceMailSender(env) {
  if (env.GRADHARBOUR_SERVICE_GATEWAY) return 'gateway';
  if (env.MAIL && cleanEmail(env.GRADHARBOUR_MAIL_FROM)) return 'cloudflare';
  if (serviceMailResendKey(env)) return 'resend';
  if (crmBridgeOn(env)) return 'gmail';
  return null;
}

// What the company Gmail bridge takes: every customer email ('all', it is the only sender), only the ones Resend refused
// 3 times ('fallback'), or none.
function serviceMailBridge(env) {
  const sender = serviceMailSender(env);
  if (sender === 'gmail') return 'all';
  if (sender === 'resend' && crmBridgeOn(env)) return 'fallback';
  return null;
}

function serviceMailReady(env) {
  return Boolean(serviceMailSender(env));
}

// The one sign-off of every customer email (audit item 30). The reply promise is read from its home, the support
// settings default (crm.mjs), when the email is built, so emails and contact receipts promise the same reply time.
function customerSignOff() {
  return '\n\nIf you have a question, reply to this email. We reply ' + CRM_DEFAULTS.support.replyTime + '.\n\nThanks,\nThe GradHarbour team';
}
// The customer emails this sender handles: the weekly and monthly report (customer-reports.mjs), the service emails (service-access.mjs), the
// team's account set-up email (customer-setup.mjs), the welcome, the set-up reminder, the two emails about the job mailbox (connect-link.mjs) and the two about an account that
// will be deleted (accounts.mjs).
const CUSTOMER_MAIL_KINDS = "'weekly', 'monthly', 'access', 'service-mode', 'account-setup', 'welcome', 'onboarding', 'reconnect', 'connect', 'leaving', 'going'";
// A welcome and a set-up reminder are sent within 2 days of being queued, or not at all: a late welcome is no welcome. A set-up
// reminder also goes only while the person still has no CV, checked when it is sent, not only when it was queued.
const WELCOME_MAIL_DAYS = 2;
// Every other customer email goes within 8 days or not at all: a late weekly report is a stale week, and a service email
// (kind 'access') older than that only repeats what the dashboard has shown for a week.
const SERVICE_MAIL_DAYS = 8;
// QA 17 Dec 2026 (G10): an email past its window, or a set-up reminder no longer needed, ends as "Not sent" with this
// reason in bridge_error (serviceMailExpire), so Operations shows it as closed, not as queued for ever.
const SERVICE_MAIL_ENDED = 'Not sent: ';
const SERVICE_MAIL_OPEN = `sent_at IS NULL AND (bridge_error IS NULL OR substr(bridge_error, 1, ${SERVICE_MAIL_ENDED.length}) <> '${SERVICE_MAIL_ENDED}')`;
const SERVICE_MAIL_LATE = 'Customer emails were not sent in time';

// The team's answer to a customer who wrote to support@ (supportReplyMail, support-drafts.mjs) goes back to the address they
// wrote from, which can be their job mailbox. Every other customer email goes to the log-in email.
function serviceMailTo(row) {
  return (row.id.startsWith('support-reply-') && cleanEmail(JSON.parse(row.payload_json || '{}').to)) || row.email;
}
// No email goes to an account that is being deleted, except the one that says so, and an answer a team member wrote to that person's own message. A churned one gets no welcome and no reminder.
const serviceMailKept = (alias) => `(substr(${alias}.id, 1, 14) = 'support-reply-' OR ${alias}.kind IN ('leaving', 'going')
  OR NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = ${alias}.candidate_id)
    AND NOT (${alias}.kind IN ('welcome', 'onboarding') AND EXISTS (SELECT 1 FROM candidates off WHERE off.id = ${alias}.candidate_id AND off.standing = 'churned')))`;

// Replies go to the public email (the company Gmail until it is set), never to noreply@.
function serviceMailReplyTo(env) {
  return cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL) || COMPANY_EMAIL_DEFAULT;
}

// The words of one queued email: [subject, text, button]. The two emails about the job mailbox carry a link that is made now and stands nowhere else, so it is read
// here. null: a connect email whose link is over, or whose customer nobody may work for now. It is closed and does not go.
async function serviceMailCopy(env, row, origin) {
  if (!['connect', 'reconnect'].includes(row.kind)) return jobMailCopy(row, origin);
  const made = await connectMailLink(env, row, origin);
  if (made) return [...jobMailCopy({ ...row, ...made }, origin), made.link ? { link: made.link, text: 'Connect my Gmail' } : null];
  await run(stmt(env.DB, 'UPDATE service_mail SET attempts = ?2, bridge_error = ?3, bridge_lease = NULL, bridge_until = NULL WHERE id = ?1 AND sent_at IS NULL', row.id, SERVICE_MAIL_TRIES, SERVICE_MAIL_ENDED + 'its link has ended.'));
  return null;
}
// The same text as a page of HTML with one button in the place of the link. Only for the two emails above. A table and no styles: every mail program shows that as a button.
const serviceMailHtml = (text, button) => '<div><font face="Segoe UI, Helvetica, Arial, sans-serif">' + outsideWords(text).split('\n\n').map((part) => (part === button.link
  ? '<table role="presentation" cellspacing="0" cellpadding="14" border="0"><tr><td bgcolor="#0a66c2"><a href="' + outreachHtml(button.link) + '"><font color="#ffffff"><b>' + outreachHtml(button.text) + '</b></font></a></td></tr></table>'
  : '<p>' + outreachHtml(part).replaceAll('\n', '<br>') + '</p>')).join('') + '</font></div>';

// html: the same email with a button. Cloudflare and Resend take it; with the others the text goes alone, and it has the link.
// headers: extra email headers (List-Unsubscribe on marketing drafts, customer-mail.mjs). Only Resend is given them; with the
// other senders the email goes without, and its body still has the unsubscribe link.
// cc: a second address that gets a copy (reportCopy, job-inbox.mjs).
async function serviceMailSend(env, { idempotencyKey, to, cc = null, subject: title, body: text, html = null, headers = null }) {
  const sender = serviceMailSender(env);
  const subject = outsideWords(title);
  const body = outsideWords(text);
  if (sender === 'gateway') {
    const receipt = await serviceGateway(env, 'email', { idempotencyKey, to, ...(cc ? { cc } : {}), subject, body });
    if (receipt.state !== 'accepted') throw new Error('Mail not accepted');
    return;
  }
  if (sender === 'cloudflare') {
    const message = { to, ...(cc ? { cc } : {}), from: { email: cleanEmail(env.GRADHARBOUR_MAIL_FROM), name: 'GradHarbour' }, subject, text: body, ...(html ? { html } : {}), replyTo: serviceMailReplyTo(env) };
    await env.MAIL.send(message);
    return;
  }
  if (sender === 'resend') {
    // From noreply@ the site's domain, as the log-in codes. Workers fetch takes only redirect 'follow' or 'manual', so a
    // redirect comes back as a 3xx answer and counts as a refusal. The idempotency key makes a retry after a lost answer safe.
    const host = new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
    const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + serviceMailResendKey(env), 'content-type': 'application/json', 'user-agent': 'gradharbour-site',
        'idempotency-key': String(idempotencyKey).slice(0, 256) },
      body: JSON.stringify({ from: 'GradHarbour <noreply@' + host + '>', to: [to], ...(cc ? { cc: [cc] } : {}), reply_to: serviceMailReplyTo(env), subject: String(subject).slice(0, 180), text: body, ...(html ? { html } : {}),
        ...(headers ? { headers } : {}) }) });
    if (!response.ok) throw Object.assign(new Error('Resend answered ' + response.status), { code: 'resend ' + response.status });
    return;
  }
  throw Object.assign(new Error('No mail sender is set up'), { code: 'no sender' });
}

// One owner task for a mail problem, kept while it is open (applydeskOwnerTask makes it once per title). Never throws.
async function serviceMailProblem(env, title, notes) {
  try { await applydeskOwnerTask(env, env.DB, now(), title, notes); }
  catch (error) { console.error('Mail problem task not made:', error?.name || 'Error'); }
}

// One weekly report a week (audit 17 Dec 2026): a weekly report waits while a newer one for the same customer waits too
// (keys sort by day, and a team "send now" after that day's run), and is not sent within 6 days of the last one sent.
// alias: the service_mail row being sent; gap and at: SQL for the time 6 days ago and now.
const weeklyOnce = (alias, gap, at) => `(${alias}.kind <> 'weekly' OR NOT EXISTS (SELECT 1 FROM service_mail w WHERE w.candidate_id = ${alias}.candidate_id
  AND w.kind = 'weekly' AND w.id <> ${alias}.id AND ((w.sent_at IS NULL AND w.id > ${alias}.id) OR (w.sent_at > ${gap} AND w.sent_at <= ${at}))))`;
const weeklyGap = () => new Date(Date.now() - 6 * 86400000).toISOString();

// The customer emails waiting to go: from the last 8 days (older ones are left: a stale week is no news), a welcome or
// set-up reminder only from the last 2 (a reminder only while there is still no CV), never to an account being deleted. maxAttempts: the tries this sender may use.
function serviceMailDue(db, onlyId, maxAttempts, limit) {
  const at = now();
  return all(stmt(db, `SELECT m.*, c.email, ${CUSTOMER_NAME} AS name, ${REPORT_COPY} FROM service_mail m JOIN candidates c ON c.id = m.candidate_id
    ${CUSTOMER_NAME_JOINS} ${reportCopyJoin('m')}
    WHERE m.kind IN (${CUSTOMER_MAIL_KINDS}) AND m.sent_at IS NULL AND m.attempts < ?5 AND m.next_at >= ?1 AND m.next_at <= ?2 AND (?3 IS NULL OR m.id = ?3)
      AND (m.kind NOT IN ('welcome', 'onboarding') OR m.next_at >= ?4) AND (m.bridge_until IS NULL OR m.bridge_until < ?2)
      AND (m.kind <> 'onboarding' OR NOT EXISTS (SELECT 1 FROM application_permissions ap WHERE ap.candidate_id = m.candidate_id AND ap.cv_id <> ''))
      AND ${weeklyOnce('m', '?7', '?8')}
      AND ${serviceMailKept('m')} ORDER BY m.next_at LIMIT ?6`,
  new Date(Date.now() - 8 * 86400000).toISOString(), at, onlyId, new Date(Date.now() - WELCOME_MAIL_DAYS * 86400000).toISOString(), maxAttempts, limit, weeklyGap(), at));
}

// Sends queued customer emails. One row at a time; a failure tries again on the next run (every 5 minutes, on the
// automations tick), up to five times. An email costs two database calls and the send, so a run that has other work passes a
// lower limit (the 5-minute tick 4, the 07:00 run MAIL_RUN, the Monday run MAIL_MONDAY). Each email sent or refused is logged (the reason, never the address). With no
// sender, or when an email has used all its tries, the owner gets one task. Team members get no welcome email.
const MAIL_RUN = 12;
const MAIL_MONDAY = 8;
async function deliverWeekly(env, origin, onlyId = null, { limit = 50 } = {}) {
  const db = env.DB;
  const sender = serviceMailSender(env);
  if (!sender) {
    const waiting = await stmt(db, `SELECT COUNT(*) AS n FROM service_mail WHERE kind IN (${CUSTOMER_MAIL_KINDS}) AND sent_at IS NULL AND attempts < ?
      AND next_at <= ? AND next_at >= ?`, SERVICE_MAIL_TRIES, now(), new Date(Date.now() - 8 * 86400000).toISOString()).first();
    if (waiting?.n) await serviceMailProblem(env, SERVICE_MAIL_NO_SENDER, waiting.n + ' customer email' + (waiting.n === 1 ? ' is' : 's are')
      + ' waiting because no email sender is set up. Set GRADHARBOUR_RESEND_KEY (the sender of the log-in codes) or another sender in docs/HOSTING.md, then close this task.');
    return { sent: 0, failed: 0, ready: false, waiting: waiting?.n || 0 };
  }
  // The company Gmail picks these up on its next run, every few minutes (crmBridgeWeekly).
  if (sender === 'gmail') return { sent: 0, failed: 0, handed: (await serviceMailDue(db, onlyId, SERVICE_MAIL_TRIES, limit)).length, ready: true, sender };
  const tries = serviceMailBridge(env) === 'fallback' ? SERVICE_MAIL_RESEND_TRIES : SERVICE_MAIL_TRIES;
  const rows = await serviceMailDue(db, onlyId, tries, limit);
  const team = rows.some((row) => row.kind === 'welcome') ? await teamAccounts(env) : new Set();
  let sent = 0;
  let failed = 0;
  let givenUp = null;
  for (const row of rows) {
    if (row.kind === 'welcome' && team.has(row.email)) {
      await run(stmt(db, 'DELETE FROM service_mail WHERE id = ? AND sent_at IS NULL', row.id));
      continue;
    }
    // Claim the email first (audit 17 Dec 2026): a button press, the 5-minute tick and the daily runs can pick the same row
    // at once, and only the one that wins the claim sends it. The claim lapses after 10 minutes if this run dies mid-send.
    const claimAt = now();
    const claimed = await stmt(db, `UPDATE service_mail SET bridge_until = ?1 WHERE id = ?2 AND sent_at IS NULL AND (bridge_until IS NULL OR bridge_until < ?3) RETURNING id`,
      new Date(Date.parse(claimAt) + 10 * 60000).toISOString(), row.id, claimAt).first();
    if (!claimed) continue;
    const words = await serviceMailCopy(env, row, origin);
    if (!words) continue;
    const [subject, body, button] = words;
    try {
      const copy = await reportCopy(env, row);
      // Without its copy it is another mail: the sender (Resend) refuses the same key with another content.
      await serviceMailSend(env, { idempotencyKey: row.copyTo && !copy ? row.id + '-alone' : row.id, to: serviceMailTo(row), cc: copy?.cc, subject, body: body + (copy?.line || '') + customerSignOff(), html: button && serviceMailHtml(body + customerSignOff(), button) });
      const at = now();
      await batch(db, [stmt(db, 'UPDATE service_mail SET sent_at = ? WHERE id = ? AND sent_at IS NULL', at, row.id), mailActivity(db, row, at)]);
      sent += 1;
    } catch (error) {
      const reason = String(error?.code || error?.name || 'Error').slice(0, 60);
      console.error('Customer email not sent (' + row.kind + '):', reason);
      const at = now();
      await batch(db, [stmt(db, 'UPDATE service_mail SET attempts = attempts + 1, next_at = ?, bridge_until = NULL WHERE id = ?', serviceFuture(5 * (row.attempts + 1)), row.id),
        systemActivity(db, ACTIVITY_MAILER, 'Email not sent: ' + String(row.kind).replace(/-/g, ' '), row.id, row.candidate_id, at, { reason, attempt: row.attempts + 1, sender })]);
      if (row.attempts + 1 >= SERVICE_MAIL_TRIES) givenUp ||= { row, reason };
      failed += 1;
    }
  }
  // Once a run, however many emails were given up: the owner has one open task about it at a time anyway.
  if (givenUp) await serviceMailProblem(env, SERVICE_MAIL_FAILING, 'A customer email (' + givenUp.row.kind + ', customer ID ' + givenUp.row.candidate_id
    + ') was refused ' + SERVICE_MAIL_TRIES + ' times and will not be tried again. The last answer was: ' + givenUp.reason + '. Check the sender, then close this task.');
  return { sent, failed, ready: true, sender };
}

// The company Gmail bridge (docs/CRM.md) sends customer emails when no other sender is set up. Each claim leases a few due
// emails for 10 minutes, after the team's own emails and within Gmail's daily limit, and writes each email from what was
// saved with it. The job id stays the same across tries, so the bridge never sends one twice.
// With Resend as the sender, the bridge takes only the emails Resend refused 3 times, for their last 2 tries.
async function crmBridgeWeekly(env, lease, leaseUntil, at, limit, site) {
  const mode = serviceMailBridge(env);
  if (limit <= 0 || !mode) return [];
  const db = env.DB;
  const [, leased] = await batch(db, [
    stmt(db, `UPDATE service_mail SET bridge_job = COALESCE(bridge_job, lower(hex(randomblob(16)))), bridge_lease = ?, bridge_until = ?,
        attempts = attempts + 1
      WHERE id IN (SELECT id FROM service_mail WHERE kind IN (${CUSTOMER_MAIL_KINDS}) AND sent_at IS NULL AND attempts < 5 AND attempts >= ${mode === 'fallback' ? SERVICE_MAIL_RESEND_TRIES : 0}
        AND next_at <= ? AND next_at >= ? AND (kind NOT IN ('welcome', 'onboarding') OR next_at >= '${new Date(Date.now() - WELCOME_MAIL_DAYS * 86400000).toISOString()}')
        AND (kind <> 'onboarding' OR NOT EXISTS (SELECT 1 FROM application_permissions ap WHERE ap.candidate_id = service_mail.candidate_id AND ap.cv_id <> ''))
        AND (bridge_until IS NULL OR bridge_until < ?) AND ${weeklyOnce('service_mail', `'${weeklyGap()}'`, `'${at}'`)}
        AND ${serviceMailKept('service_mail')} ORDER BY next_at LIMIT ?)`,
    lease, leaseUntil, at, new Date(Date.now() - 8 * 86400000).toISOString(), at, limit),
    stmt(db, `SELECT m.*, c.email, ${CUSTOMER_NAME} AS name, ${REPORT_COPY} FROM service_mail m JOIN candidates c ON c.id = m.candidate_id ${CUSTOMER_NAME_JOINS} ${reportCopyJoin('m')}
      WHERE m.bridge_lease = ? ORDER BY m.next_at`, lease),
  ]);
  return (await Promise.all(leased.results.map(async (row) => {
    const words = await serviceMailCopy(env, row, site.origin);
    if (!words) return null;
    const [subject, body] = words, copy = await reportCopy(env, row);
    return { id: 'w-' + row.bridge_job, kind: 'mail', topic: row.kind === 'weekly' ? 'weekly-update' : 'service-update', to: [serviceMailTo(row), ...(copy ? [copy.cc] : [])], replyTo: site.email,
      subject: subject.slice(0, 180), text: body + (copy?.line || '') + customerSignOff() };
  }))).filter(Boolean);
}

// The bridge's answer about one customer email: sent (marked and logged), or an error (tried again later, five tries in all).
async function crmWeeklyDone(env, job, lease, data, at) {
  const db = env.DB;
  if (data.ok === true) {
    const row = await stmt(db, `UPDATE service_mail SET sent_at = ?, bridge_lease = NULL, bridge_until = NULL, bridge_error = NULL
      WHERE bridge_job = ? AND bridge_lease = ? AND sent_at IS NULL RETURNING id, candidate_id, kind`, at, job, lease).first();
    if (!row) fail(409, 'This job lease has expired.');
    await run(mailActivity(db, row, at));
    return json({ saved: true });
  }
  const error = (typeof data.error === 'string' && data.error.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300)) || 'The bridge could not send it.';
  const row = await stmt(db, `UPDATE service_mail SET bridge_error = ?, bridge_lease = NULL, bridge_until = NULL,
      next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || (attempts * 5) || ' minutes')
    WHERE bridge_job = ? AND bridge_lease = ? AND sent_at IS NULL RETURNING id, candidate_id, kind, attempts`, error, job, lease).first();
  if (!row) fail(409, 'This job lease has expired.');
  // Logged like a refusal by the other senders, so the self-check counts it (the reason stays in bridge_error, not here).
  await run(systemActivity(db, ACTIVITY_MAILER, 'Email not sent: ' + String(row.kind).replace(/-/g, ' '), row.id, row.candidate_id, at,
    { reason: 'gmail bridge', attempt: row.attempts, sender: 'gmail' }));
  return json({ saved: true, retry: row.attempts < 5 });
}

// Closes the customer emails that can no longer go (QA 17 Dec 2026, G10): past their window (a welcome or set-up reminder
// after 2 days, any other after 8), or a set-up reminder once the customer has a CV. Each one gets its reason (shown as
// "Not sent" in the customer's file) and an activity row, a team member's welcome is removed, and the owner gets one task
// while any went unsent for being late (usually the sender was down). One query when there is nothing to close.
async function serviceMailExpire(env, at = now(), { limit = 20 } = {}) {
  const db = env.DB;
  const hasCv = `EXISTS (SELECT 1 FROM application_permissions ap WHERE ap.candidate_id = m.candidate_id AND ap.cv_id <> '')`;
  const rows = await all(stmt(db, `SELECT m.id, m.candidate_id, m.kind, c.email, (m.kind = 'onboarding' AND ${hasCv}) AS hasCv
    FROM service_mail m JOIN candidates c ON c.id = m.candidate_id
    WHERE m.kind IN (${CUSTOMER_MAIL_KINDS}) AND m.sent_at IS NULL AND (m.bridge_error IS NULL OR substr(m.bridge_error, 1, ${SERVICE_MAIL_ENDED.length}) <> ?1)
      AND (m.bridge_until IS NULL OR m.bridge_until < ?2)
      AND (m.next_at < ?3 OR (m.kind IN ('welcome', 'onboarding') AND m.next_at < ?4) OR (m.kind = 'onboarding' AND ${hasCv}))
    ORDER BY m.next_at LIMIT ?5`, SERVICE_MAIL_ENDED, at, new Date(Date.parse(at) - SERVICE_MAIL_DAYS * 86400000).toISOString(),
  new Date(Date.parse(at) - WELCOME_MAIL_DAYS * 86400000).toISOString(), limit));
  if (!rows.length) return { closed: 0, late: 0 };
  const team = rows.some((row) => row.kind === 'welcome') ? await teamAccounts(env) : new Set();
  const writes = [];
  const late = [];
  for (const row of rows) {
    if (row.kind === 'welcome' && team.has(row.email)) {
      writes.push(stmt(db, 'DELETE FROM service_mail WHERE id = ? AND sent_at IS NULL', row.id));
      continue;
    }
    const reason = row.hasCv ? 'not needed, the customer has uploaded a CV.'
      : 'too late. ' + (['welcome', 'onboarding'].includes(row.kind) ? 'A welcome or set-up reminder goes within ' + WELCOME_MAIL_DAYS : 'This email goes within ' + SERVICE_MAIL_DAYS)
        + ' days or not at all.';
    if (!row.hasCv) late.push(row.kind);
    writes.push(stmt(db, 'UPDATE service_mail SET bridge_error = ?, bridge_lease = NULL, bridge_until = NULL WHERE id = ? AND sent_at IS NULL',
      SERVICE_MAIL_ENDED + reason, row.id),
    systemActivity(db, ACTIVITY_MAILER, 'Email closed unsent: ' + String(row.kind).replace(/-/g, ' '), row.id, row.candidate_id, at, { reason: row.hasCv ? 'not needed' : 'too late' }));
  }
  await batch(db, writes);
  if (late.length) {
    const kinds = [...new Set(late)].map((kind) => kind.replace(/-/g, ' ')).join(', ');
    await serviceMailProblem(env, SERVICE_MAIL_LATE, late.length + ' customer email' + (late.length === 1 ? '' : 's') + ' (' + kinds + ') passed the time to send'
      + ' and will not be sent. Each one shows "Not sent" in the customer\'s file, under Emails. This usually means the email sender was down:'
      + ' check the sender (Operations > Settings, Gmail bridge) and Operations > Overview > Alerts, then close this task.');
  }
  return { closed: rows.length, late: late.length };
}

// The 5-minute automations tick (automations.mjs): close the customer and booking emails that can no longer go, then send a
// few queued ones (welcome, set-up reminder, reconnect, service emails and retries). Three queries when there is nothing to do.
async function customerMailTick(env, at = now(), { limit = 4 } = {}) {
  await serviceMailExpire(env, at);
  await bookingMailExpire(env, at);
  return deliverWeekly(env, automationOrigin(env), null, { limit });
}

// Monday 08:00 UTC (wrangler.jsonc triggers): make every customer's weekly report and send the first few. A run that
// could not make them all (QA 17 Dec 2026, H10: one run takes REPORT_RUN) throws, so opsJob records the weekly run
// as failed; the hourly ops run then carries on (customerWeeklyDue) and records it as done once every customer has one.
// What is queued and not sent here goes on the 5-minute tick. The hourly run passes send: 0, as it has its own work to do in the
// same 50 database calls (QA 23 Dec 2026, H2).
async function customerScheduled(env, { send = MAIL_MONDAY } = {}) {
  const origin = String(env.GRADHARBOUR_ACCOUNT_ORIGIN || 'https://gradharbour.com').replace(/\/$/, '');
  const queued = await jobScheduleCustomerUpdates(env.DB);
  const result = send ? await deliverWeekly(env, origin, null, { limit: send }) : null;
  console.log('Weekly reports:', JSON.stringify({ ...result, queued: queued?.queued ?? 0, more: Boolean(queued?.more) }));
  if (queued?.more) throw Object.assign(new Error('Weekly reports not all made'), { name: 'WeeklyNotFinished' });
}

// The hourly ops run (opsHourly) runs customerScheduled again on a Monday whose weekly run is not finished: the last 'weekly'
// record of the day failed, or there is none by 08:15 UTC (the run never started, or was stopped before it could be recorded;
// QA 23 Dec 2026, H2). Monday by Irish and by UTC time: in summer the Irish Monday starts at 23:00 UTC on Sunday, before the weekly
// run is due. Nothing is recorded when there is nothing to carry on.
const WEEKLY_HOUR = 8; // UTC, the Monday cron in wrangler.jsonc
async function customerWeeklyDue(env, at) {
  const today = jobDay();
  const time = new Date(at);
  if (new Date(today + 'T12:00:00Z').getUTCDay() !== 1 || time.getUTCDay() !== 1 || time.getUTCHours() < WEEKLY_HOUR) return false;
  const last = await stmt(env.DB, "SELECT status FROM ops_runs WHERE job = 'weekly' AND started_at >= ? ORDER BY started_at DESC, rowid DESC LIMIT 1",
    new Date(Date.parse(at) - 20 * 3600000).toISOString()).first();
  return last?.status !== 'ok';
}

// ---------- Routes ----------
async function staffLinksRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname.startsWith('/api/staff/mail-drafts')) return mailDraftsRoute(request, env, url, user);
  const person = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/linkedin$/);
  if (person) {
    const id = decodePath(person[1]);
    if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
    if (method === 'GET') return json({ linkedin: await linkedinFor(env.DB, id) });
    if (method === 'PUT') return json({ linkedin: await saveLinkedin(env.DB, user, id, (await readJson(request, 2048)).url, user.email) });
    fail(405, 'Use GET or PUT for the LinkedIn link.');
  }
  const updates = pathname.match(/^\/api\/staff\/applications\/([^/]+)\/updates$/);
  if (updates && method === 'POST') return staffAddUpdate(request, env.DB, user, decodePath(updates[1]));
  const update = pathname.match(/^\/api\/staff\/application-updates\/([^/]+)$/);
  if (update && method === 'DELETE') return staffDeleteUpdate(env.DB, user, decodePath(update[1]));
  const interview = pathname.match(/^\/api\/staff\/application-updates\/([^/]+)\/interview$/);
  if (interview) return staffInterviewRoute(request, env, user, decodePath(interview[1]));
  return null;
}
