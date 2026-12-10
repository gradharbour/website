// LinkedIn profile links, employer updates about applications and the weekly update email (migration 0024).
// - A person's LinkedIn link is saved by the person (Profile), the team (Operations) or an Apply Desk agent (with the
//   LinkedIn deliverable). Until someone saves one, the link the person gave with their application service is shown.
// - Employer updates are emails about an application: an Apply Desk agent reads them in the person's job-search
//   mailbox (record kind "email", docs/AGENT-LINK.md) or the team records them. The person sees each one, dated, under
//   the application. A change of stage is sent apart as a status, so the stage history keeps one source.
// - Customer email goes through the service gateway when one is set, else Cloudflare Email Sending (binding MAIL) from
//   GRADHARBOUR_MAIL_FROM, else the company Gmail through the Operations bridge. With none, weekly updates wait in the
//   queue and Operations says why.

const LINKEDIN_HOST = /^([a-z]{2,3}\.)?linkedin\.com$/;
const LINKEDIN_HINT = 'Enter a LinkedIn profile link, such as https://www.linkedin.com/in/your-name.';
const UPDATE_CATEGORIES = new Map([['received', 'Application received'], ['assessment', 'Assessment'], ['interview', 'Interview invitation'],
  ['offer', 'Offer'], ['rejection', 'Not progressing'], ['info', 'Employer update']]);
const UPDATE_COLUMNS = `u.id, u.application_id AS applicationId, u.source, u.category, u.sender, u.subject, u.received_at AS receivedAt,
  u.added_by AS addedBy, u.created_at AS createdAt`;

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

function linkedinForCustomer(link) {
  return { url: link.url, updatedAt: link.updatedAt, by: !link.by ? null : ['customer', 'application-service'].includes(link.by) ? 'you' : 'team' };
}

async function saveLinkedin(db, actor, candidateId, value, by) {
  const url = linkedinProfileUrl(value);
  const at = now();
  await batch(db, [
    stmt(db, `INSERT INTO candidate_links (candidate_id, linkedin_url, updated_at, updated_by) VALUES (?, ?, ?, ?)
      ON CONFLICT(candidate_id) DO UPDATE SET linkedin_url = excluded.linkedin_url, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    candidateId, url, at, by),
    trackActivity(db, actor.isAgent ? 'agent' : by === 'customer' ? 'customer' : 'staff', actor, url ? 'LinkedIn link saved' : 'LinkedIn link removed',
      candidateId, at, { candidateId }),
  ]);
  return { url, updatedAt: at, by };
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

function updateView(row) {
  return { ...row, label: UPDATE_CATEGORIES.get(row.category) || 'Employer update' };
}

// Saves one update. A record key already used returns null (the agent's sync answers "duplicate").
async function addApplicationUpdate(db, actor, application, data, { source, key = null }) {
  const category = updateCategory(data.category);
  const sender = field(data.from ?? data.sender, 'Sender', 200) || null;
  const subject = field(data.subject, 'Subject', 200) || null;
  const receivedAt = updateReceivedAt(data.receivedOn ?? data.receivedAt);
  const id = crypto.randomUUID();
  const at = now();
  const [inserted] = await batch(db, [
    stmt(db, `INSERT INTO application_updates (id, application_id, candidate_id, source, category, sender, subject, received_at, record_key, added_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(record_key) DO NOTHING RETURNING id`,
    id, application.id, application.candidateId, source, category, sender, subject, receivedAt, key, actor.isAgent ? 'agent:' + actor.name : actor.email, at),
    trackActivity(db, actor.isAgent ? 'agent' : 'staff', actor, 'Employer update recorded: ' + UPDATE_CATEGORIES.get(category).toLowerCase(),
      application.id, at, { candidateId: application.candidateId, afterWrite: true }),
  ]);
  return inserted.results?.length ? id : null;
}

async function updatesFor(db, candidateId, applicationIds = null) {
  if (applicationIds && !applicationIds.length) return [];
  const rows = await all(stmt(db, `SELECT ${UPDATE_COLUMNS} FROM application_updates u WHERE u.candidate_id = ?
    ORDER BY u.received_at DESC, u.created_at DESC LIMIT 500`, candidateId));
  const wanted = applicationIds ? new Set(applicationIds) : null;
  return rows.filter((row) => !wanted || wanted.has(row.applicationId)).map(updateView);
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
  const id = await addApplicationUpdate(db, user, application, data, { source: 'team' });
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
  ]);
  return new Response(null, { status: 204 });
}

// ---------- Weekly update email ----------
// Who sends the weekly update: the application gateway, Cloudflare Email Sending (the MAIL binding with
// GRADHARBOUR_MAIL_FROM), or else the company Gmail through the Operations bridge (docs/CRM.md). Null when none is set up.
function serviceMailSender(env) {
  if (env.GRADHARBOUR_SERVICE_GATEWAY) return 'gateway';
  if (env.MAIL && cleanEmail(env.GRADHARBOUR_MAIL_FROM)) return 'cloudflare';
  if (crmBridgeOn(env)) return 'gmail';
  return null;
}

function serviceMailReady(env) {
  return Boolean(serviceMailSender(env));
}

const WEEKLY_SIGN_OFF = '\n\nThanks,\nThe GradHarbour team';
// The customer emails this sender handles: the weekly update and the service emails (service-access.mjs).
const CUSTOMER_MAIL_KINDS = "'weekly', 'access', 'service-mode', 'account-setup'";

async function serviceMailSend(env, { idempotencyKey, to, subject, body }) {
  if (env.GRADHARBOUR_SERVICE_GATEWAY) {
    const receipt = await serviceGateway(env, 'email', { idempotencyKey, to, subject, body });
    if (receipt.state !== 'accepted') throw new Error('Mail not accepted');
    return;
  }
  const from = cleanEmail(env.GRADHARBOUR_MAIL_FROM);
  if (!env.MAIL || !from) throw new Error('No mail sender is set up');
  const message = { to, from: { email: from, name: 'GradHarbour' }, subject, text: body };
  const replyTo = cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL);
  if (replyTo) message.replyTo = replyTo;
  await env.MAIL.send(message);
}

// Sends queued weekly updates and service emails from the last 8 days (older ones are left: a stale week is no update).
// One row at a time; a failure tries again on the next run, up to five times. Nothing goes to an account being deleted.
async function deliverWeekly(env, origin, onlyId = null) {
  const db = env.DB;
  const sender = serviceMailSender(env);
  if (!sender) return { sent: 0, failed: 0, ready: false };
  const rows = await all(stmt(db, `SELECT m.*, c.email FROM service_mail m JOIN candidates c ON c.id = m.candidate_id
    WHERE m.kind IN (${CUSTOMER_MAIL_KINDS}) AND m.sent_at IS NULL AND m.attempts < 5 AND m.next_at >= ?1 AND m.next_at <= ?2 AND (?3 IS NULL OR m.id = ?3)
      AND (m.bridge_until IS NULL OR m.bridge_until < ?2)
      AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = m.candidate_id) ORDER BY m.next_at LIMIT 50`, new Date(Date.now() - 8 * 86400000).toISOString(), now(), onlyId));
  // The company Gmail picks these up on its next run, every few minutes (crmBridgeWeekly).
  if (sender === 'gmail') return { sent: 0, failed: 0, handed: rows.length, ready: true, sender };
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const [subject, body] = jobMailCopy(row, origin);
    try {
      await serviceMailSend(env, { idempotencyKey: row.id, to: row.email, subject, body: body + WEEKLY_SIGN_OFF });
      const at = now();
      await batch(db, [stmt(db, 'UPDATE service_mail SET sent_at = ? WHERE id = ? AND sent_at IS NULL', at, row.id), mailActivity(db, row, at)]);
      sent += 1;
    } catch (error) {
      console.error('Customer email not sent (' + row.kind + '):', error?.code || error?.name || 'Error');
      await run(stmt(db, 'UPDATE service_mail SET attempts = attempts + 1, next_at = ? WHERE id = ?', serviceFuture(60), row.id));
      failed += 1;
    }
  }
  return { sent, failed, ready: true, sender };
}

// The company Gmail bridge (docs/CRM.md) sends weekly updates when no other sender is set up. Each claim leases a few due
// updates for 10 minutes, after the team's own emails and within Gmail's daily limit, and writes each email from its
// saved week. The job id stays the same across tries, so the bridge never sends one twice.
async function crmBridgeWeekly(env, lease, leaseUntil, at, limit, site) {
  if (limit <= 0 || serviceMailSender(env) !== 'gmail') return [];
  const db = env.DB;
  const [, leased] = await batch(db, [
    stmt(db, `UPDATE service_mail SET bridge_job = COALESCE(bridge_job, lower(hex(randomblob(16)))), bridge_lease = ?, bridge_until = ?,
        attempts = attempts + 1
      WHERE id IN (SELECT id FROM service_mail WHERE kind IN (${CUSTOMER_MAIL_KINDS}) AND sent_at IS NULL AND attempts < 5 AND next_at <= ? AND next_at >= ?
        AND (bridge_until IS NULL OR bridge_until < ?)
        AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = service_mail.candidate_id) ORDER BY next_at LIMIT ?)`,
    lease, leaseUntil, at, new Date(Date.now() - 8 * 86400000).toISOString(), at, limit),
    stmt(db, `SELECT m.*, c.email FROM service_mail m JOIN candidates c ON c.id = m.candidate_id WHERE m.bridge_lease = ? ORDER BY m.next_at`, lease),
  ]);
  return leased.results.map((row) => {
    const [subject, body] = jobMailCopy(row, site.origin);
    return { id: 'w-' + row.bridge_job, kind: 'mail', topic: row.kind === 'weekly' ? 'weekly-update' : 'service-update', to: [row.email], replyTo: site.email,
      subject: subject.slice(0, 180), text: body + WEEKLY_SIGN_OFF };
  });
}

// The bridge's report on one weekly update: sent (marked and logged), or an error (tried again later, five tries in all).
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
    WHERE bridge_job = ? AND bridge_lease = ? AND sent_at IS NULL RETURNING attempts`, error, job, lease).first();
  if (!row) fail(409, 'This job lease has expired.');
  return json({ saved: true, retry: row.attempts < 5 });
}

// Operations: the last weekly updates for one person, who sends them, and whether email can go out. gmailError is the
// last error the company Gmail bridge reported for an update it has not sent yet.
async function weeklyMailState(env, candidateId) {
  const rows = await all(stmt(env.DB, `SELECT id, next_at AS queuedAt, sent_at AS sentAt, attempts,
      CASE WHEN sent_at IS NULL THEN bridge_error END AS gmailError
    FROM service_mail WHERE candidate_id = ? AND kind = 'weekly' ORDER BY next_at DESC LIMIT 5`, candidateId));
  return { ready: serviceMailReady(env), sender: serviceMailSender(env), recent: rows };
}

// "Send weekly update now": this week so far, for one person, queued under its own key (one per day) and sent at once
// when a sender is set up. Needs the person's application service on, as the Monday run does.
async function staffSendWeekly(env, user, candidateId, origin) {
  const db = env.DB;
  const service = await stmt(db, 'SELECT mode FROM application_permissions WHERE candidate_id = ?', candidateId).first();
  if (service?.mode !== 'active') fail(409, 'This customer’s application service is not on, so they get no weekly update.');
  const today = todayInDublin();
  const key = 'weekly-' + candidateId + '-' + today + '-team';
  const at = now();
  const snapshot = await weeklySnapshot(db, candidateId, new Date(Date.parse(today + 'T00:00:00Z') - 7 * 86400000).toISOString(), today, true);
  await batch(db, [
    stmt(db, `INSERT INTO service_mail(id, candidate_id, kind, next_at, payload_json) VALUES (?, ?, 'weekly', ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, next_at = excluded.next_at, attempts = 0 WHERE service_mail.sent_at IS NULL`,
    key, candidateId, at, JSON.stringify(snapshot)),
    trackActivity(db, 'staff', user, 'Weekly update queued', key, at, { candidateId }),
  ]);
  const sentBefore = await stmt(db, 'SELECT sent_at AS sentAt FROM service_mail WHERE id = ?', key).first();
  if (sentBefore?.sentAt) return json({ state: 'already-sent', sentAt: sentBefore.sentAt, ...await weeklyMailState(env, candidateId) });
  const result = await deliverWeekly(env, origin, key);
  const state = !result.ready ? 'queued' : result.sent ? 'sent' : result.handed ? 'handed' : 'failed';
  return json({ state, ...await weeklyMailState(env, candidateId) });
}

// Monday 08:00 UTC (wrangler.jsonc triggers): queue each active customer's weekly update and send what is queued.
async function customerScheduled(env) {
  const origin = String(env.GRADHARBOUR_ACCOUNT_ORIGIN || 'https://gradharbour.com').replace(/\/$/, '');
  await jobScheduleCustomerUpdates(env.DB, null, true);
  const result = await deliverWeekly(env, origin);
  console.log('Weekly updates:', JSON.stringify(result));
}

// ---------- Routes ----------
async function customerLinksRoute(request, env, url, user) {
  if (url.pathname !== '/api/linkedin') return null;
  if (!await candidateExists(env.DB, user.id)) fail(409, 'Open your dashboard once to create your account first.');
  if (request.method === 'GET') return json({ linkedin: linkedinForCustomer(await linkedinFor(env.DB, user.id)) });
  if (request.method === 'PUT') {
    const data = await readJson(request, 2048);
    return json({ linkedin: linkedinForCustomer(await saveLinkedin(env.DB, user, user.id, data.url, 'customer')) });
  }
  fail(405, 'Use GET or PUT for your LinkedIn link.');
}

async function staffLinksRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  const person = pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(linkedin|weekly-email)$/);
  if (person) {
    const id = decodePath(person[1]);
    if (!await candidateExists(env.DB, id)) fail(404, 'This customer was not found.');
    if (person[2] === 'linkedin') {
      if (method === 'GET') return json({ linkedin: await linkedinFor(env.DB, id) });
      if (method === 'PUT') return json({ linkedin: await saveLinkedin(env.DB, user, id, (await readJson(request, 2048)).url, user.email) });
      fail(405, 'Use GET or PUT for the LinkedIn link.');
    }
    if (method === 'GET') return json(await weeklyMailState(env, id));
    if (method === 'POST') return staffSendWeekly(env, user, id, url.origin);
    fail(405, 'Use GET or POST for the weekly update.');
  }
  const updates = pathname.match(/^\/api\/staff\/applications\/([^/]+)\/updates$/);
  if (updates && method === 'POST') return staffAddUpdate(request, env.DB, user, decodePath(updates[1]));
  const update = pathname.match(/^\/api\/staff\/application-updates\/([^/]+)$/);
  if (update && method === 'DELETE') return staffDeleteUpdate(env.DB, user, decodePath(update[1]));
  return null;
}
