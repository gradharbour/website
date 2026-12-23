// Customer file (Operations > Customers): everything GradHarbour holds about one customer on one page, for owners and
// admins (the 'audit' permission). One read gathers the account and sign-in record, the profile, services, job work,
// emails, support, calls, what the person sent before they had an account, Apply Desk work and the activity counts; the
// timeline pages through every activity row filed under the customer. Secrets never leave the database: no password,
// session, code or mailbox token hash, and no IP address (none is stored).
//
// Account security events are logged here too (trackAccountEvent): an email account created, a password reset code sent
// to an existing account, a password changed or added with a code, a wrong password, a pause after wrong passwords and a
// code locked after wrong tries. Each sign-in row (trackSignIn) also keeps the country the hosting platform reports and
// the browser and system family, so a strange sign-in stands out.

const FILE_LIST = 50;
const FILE_TIMELINE = 50;
const FILE_OPENED = 'Customer file opened';
// Sign-in and account security rows, for the timeline's "Sign-in and security" filter.
const ACCOUNT_ACTIONS = ['Signed in', 'Signed out', 'Account opened', 'Account created with email and password',
  'Password reset code emailed', 'Password changed with emailed code', 'Password added with emailed code', 'Wrong password entered',
  'Sign-in paused after wrong passwords', 'Emailed code locked after wrong tries'];
const TIMELINE_GROUPS = new Map([
  ['all', ['1']],
  ['account', ['action IN (' + ACCOUNT_ACTIONS.map(() => '?').join(', ') + ')', ...ACCOUNT_ACTIONS]],
  ['customer', ["actor_kind = 'customer'"]],
  ['team', ["actor_kind = 'staff'"]],
  ['agent', ["actor_kind = 'agent'"]],
  ['system', ["actor_kind = 'system'"]],
  ['website', ["actor_kind = 'visitor'"]],
]);

// The browser and system family from a User-Agent ("Chrome on Windows", "Safari on iPhone"); '' when unknown.
function deviceLabel(agent) {
  const ua = String(agent || '').slice(0, 512);
  if (!ua) return '';
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, system].filter(Boolean).join(' on ');
}

// Where a sign-in or account step came from, coarse on purpose: the two-letter country and the device family.
function signInPlace(request) {
  if (!request?.headers) return {};
  const place = {};
  const country = String(request.cf?.country || request.headers.get('CF-IPCountry') || '').toUpperCase();
  if (/^[A-Z]{2}$/.test(country) && !['XX', 'T1'].includes(country)) place.country = country;
  const device = deviceLabel(request.headers.get('User-Agent'));
  if (device) place.device = device;
  return place;
}

// An account step before the person is signed in: the actor is the email that was typed (a website visitor) and the row
// is filed under the customer that email belongs to. signedIn: the step proved the person (the right emailed code), so the
// person is the actor (kind 'customer').
async function trackAccountEvent(env, request, email, action, { details = null, signedIn = false } = {}) {
  try {
    const person = await canonicalUser(env, await accountEmailIdentity(env, email));
    const who = signedIn ? person : { id: 'visitor', email };
    await run(trackActivity(env.DB, signedIn ? 'customer' : 'visitor', who, action, person.id, now(),
      { candidateId: person.id, details: { ...(details || {}), ...signInPlace(request) } }));
  } catch (error) {
    console.error('Activity log write failed:', error?.name || 'Error');
  }
}

function fileText(value, limit) {
  const text = String(value ?? '');
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
}

function fileDetails(text) {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

async function staffCustomerFile(env, user, id) {
  const db = env.DB;
  const person = await stmt(db, `SELECT c.id, c.email, c.created_at AS joinedAt, ${CUSTOMER_NAME} AS name, p.location, p.education_level AS educationLevel,
      p.target_roles AS targetRoles, p.skills, p.employment_preferences AS employmentPreferences, p.updated_at AS profileUpdatedAt
    FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE c.id = ?`, id).first();
  if (!person) fail(404, 'This customer was not found.');
  const email = person.email;
  const at = now();
  const monthAgo = new Date(Date.parse(at) - 30 * 86400000).toISOString();
  const { one, list } = readTogether(db);
  const [password, failures, sessions, codes, methods, lastSignIn, lastSeen, signIns, service, permissionEvents, draft, deletion,
    mailbox, paid, deliverables, matches, applications, cvs, cvVersions, mail, updates, support, calls, leads, enquiries,
    signup, tasks, agentRecords, leases, kinds, accountEvents, preferences, linkedin, jobs, resumes, answers] = await Promise.all([
    one('SELECT created_at AS setAt, updated_at AS changedAt FROM account_passwords WHERE email = ? COLLATE NOCASE', email),
    one('SELECT failures, paused_until AS pausedUntil, updated_at AS updatedAt FROM account_password_failures WHERE email = ? COLLATE NOCASE', email),
    list('SELECT account_id AS accountId, expires_at AS expiresAt FROM account_sessions WHERE email = ? COLLATE NOCASE AND expires_at > ? ORDER BY expires_at DESC LIMIT 20', email, at),
    list('SELECT purpose, created_at AS sentAt, expires_at AS expiresAt, tries FROM account_email_codes WHERE email = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT 10', email),
    list(`SELECT DISTINCT json_extract(details, '$.method') AS method FROM staff_activity WHERE candidate_id = ? AND action = 'Signed in'
      AND actor_kind = 'customer'`, id),
    one(`SELECT occurred_at AS at, details FROM staff_activity WHERE candidate_id = ? AND action = 'Signed in' AND actor_kind = 'customer'
      ORDER BY id DESC LIMIT 1`, id),
    one("SELECT occurred_at AS at, action FROM staff_activity WHERE candidate_id = ? AND actor_kind = 'customer' ORDER BY id DESC LIMIT 1", id),
    one(`SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = ? AND action = 'Signed in' AND actor_kind = 'customer' AND occurred_at > ?`, id, monthAgo),
    one('SELECT mode, revision, updated_at AS updatedAt FROM application_permissions WHERE candidate_id = ?', id),
    list('SELECT mode, revision, occurred_at AS at FROM application_permission_events WHERE candidate_id = ? ORDER BY revision DESC LIMIT 20', id),
    one('SELECT updated_at AS updatedAt FROM onboarding_drafts WHERE candidate_id = ?', id),
    one('SELECT requested_at AS requestedAt FROM service_deletion_requests WHERE candidate_id = ?', id),
    one('SELECT address, connected_at AS connectedAt, disconnected_at AS disconnectedAt FROM job_mailboxes WHERE candidate_id = ?', id),
    serviceAccessFor(db, id, { staff: true }),
    list(`SELECT service, status, score, score_before AS scoreBefore, updated_by AS updatedBy, updated_at AS updatedAt
      FROM service_deliverables WHERE candidate_id = ? ORDER BY updated_at DESC`, id),
    one(`SELECT COUNT(*) AS total, COALESCE(SUM(${matchWaitingSql('m')}), 0) AS pending,
        COALESCE(SUM(m.decision = 'approved'), 0) AS approved, COALESCE(SUM(m.decision = 'declined'), 0) AS declined,
        COALESCE(SUM(m.closed_at IS NOT NULL), 0) AS closed FROM matches m WHERE m.candidate_id = ?`, id),
    list(`SELECT a.status, COUNT(*) AS n FROM applications a JOIN matches m ON m.id = a.match_id WHERE m.candidate_id = ?
      GROUP BY a.status ORDER BY n DESC`, id),
    list('SELECT id, filename, bytes, created_at AS createdAt FROM candidate_cvs WHERE candidate_id = ? ORDER BY created_at DESC LIMIT ?', id, FILE_LIST),
    one(`SELECT COUNT(*) AS total, ROUND(AVG(ats_score)) AS averageAts, MAX(ats_score) AS bestAts, MAX(created_at) AS latestAt
      FROM application_cv_versions WHERE candidate_id = ?`, id),
    // ended: why an unsent email will not go (QA 17 Dec 2026, G10): closed past its time (serviceMailExpire) or out of tries.
    list(`SELECT kind, sent_at AS sentAt, next_at AS queuedFor, attempts, CASE WHEN sent_at IS NOT NULL THEN NULL
        WHEN substr(bridge_error, 1, ${SERVICE_MAIL_ENDED.length}) = '${SERVICE_MAIL_ENDED}' THEN bridge_error
        WHEN attempts >= ${SERVICE_MAIL_TRIES} THEN 'Not sent: refused ${SERVICE_MAIL_TRIES} times.' END AS ended FROM service_mail WHERE candidate_id = ?
      ORDER BY COALESCE(sent_at, next_at) DESC LIMIT ?`, id, FILE_LIST),
    list(`SELECT category, sender, subject, received_at AS receivedAt FROM application_updates WHERE candidate_id = ?
      ORDER BY received_at DESC LIMIT ?`, id, FILE_LIST),
    list(`SELECT s.message, s.created_at AS sentAt, s.replied_at AS repliedAt,
        (SELECT COUNT(*) FROM support_replies r WHERE r.message_id = s.id) AS replies
      FROM support_messages s WHERE s.candidate_id = ? ORDER BY s.created_at DESC LIMIT ?`, id, FILE_LIST),
    list(`SELECT kind, starts_at AS startsAt, duration_min AS minutes, status, cancelled_at AS cancelledAt, created_at AS bookedAt, phone
      FROM intro_calls WHERE candidate_id = ? OR email = ? COLLATE NOCASE ORDER BY starts_at DESC LIMIT ?`, id, email, FILE_LIST),
    list(`SELECT source, status, score, cv_score AS cvScore, recommended_service AS recommendedService, target_role AS targetRole,
        utm_source AS utmSource, utm_campaign AS utmCampaign, landing_page AS landingPage, marketing_opt_in AS marketingOptIn,
        quote_sent_at AS quoteSentAt, created_at AS createdAt, phone
      FROM funnel_leads WHERE email = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT 20`, email),
    list(`SELECT source, workflow_status AS status, message, created_at AS sentAt, replied_at AS repliedAt
      FROM public_enquiries WHERE reply_email = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT 20`, email),
    one('SELECT created_at AS at FROM early_access_signups WHERE email = ? COLLATE NOCASE', email),
    list(`SELECT title, status, priority, assignee_email AS assignee, due_on AS dueOn, done_at AS doneAt
      FROM staff_tasks WHERE contact_email = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT 20`, email),
    list('SELECT kind, COUNT(*) AS n, MAX(created_at) AS latestAt FROM agent_records WHERE candidate_id = ? GROUP BY kind ORDER BY n DESC', id),
    list('SELECT stage, agent, expires_at AS expiresAt FROM agent_leases WHERE candidate_id = ? AND expires_at > ?', id, at),
    list('SELECT actor_kind AS kind, COUNT(*) AS n FROM staff_activity WHERE candidate_id = ? GROUP BY actor_kind', id),
    one('SELECT COUNT(*) AS n FROM staff_activity WHERE candidate_id = ? AND action IN (' + ACCOUNT_ACTIONS.map(() => '?').join(', ') + ')',
      id, ...ACCOUNT_ACTIONS),
    getSearchPreferences(db, id),
    linkedinFor(db, id),
    customerProgress(db, id, { staff: true }),
    // From the customer's roles to their CVs, so the indexes on the role are used. A CV belongs to one role, and an
    // application uses a CV of its own role, so looking at that role's application is enough (QA 23 Dec 2026, H10).
    list(`SELECT v.id, v.filename, v.bytes, v.created_at AS createdAt, v.ats_score AS atsScore, ${cvAtsKind('v')} AS atsKind,
        v.ats_missing_json AS atsMissing, v.ats_detail_json AS atsDetail, v.sha256, m.company, m.role, m.url,
        EXISTS (SELECT 1 FROM applications a WHERE a.match_id = v.match_id AND a.cv_version_id = v.id) AS sent, (m.review_cv_id = v.id) AS current
      FROM matches m JOIN application_cv_versions v ON v.match_id = m.id WHERE m.candidate_id = ? AND v.candidate_id = ? ORDER BY v.created_at DESC LIMIT 200`, id, id),
    one('SELECT profile_json AS profile FROM application_permissions WHERE candidate_id = ? UNION ALL SELECT profile_json FROM onboarding_drafts WHERE candidate_id = ? LIMIT 1', id, id),
  ]);

  // How the person signs in: Google when their account began with Google or they signed in with it; email and password
  // when an email account exists.
  const signInMethods = new Set(methods.map((row) => row.method).filter(Boolean));
  if (!id.startsWith('email:')) signInMethods.add('google');
  signInMethods.delete('email');
  if (password) signInMethods.add('password');
  const sessionMinutes = ACCOUNT_SESSION_MINUTES * 60000;
  const counts = Object.fromEntries(kinds.map((row) => [row.kind, row.n]));
  // The phone (WhatsApp) number the person last gave, on a booking or a website form; none is asked for elsewhere.
  const phones = [...calls.map((row) => ({ phone: row.phone, at: row.bookedAt, from: 'booking' })),
    ...leads.map((row) => ({ phone: row.phone, at: row.createdAt, from: row.source === 'cv-check' ? 'CV check' : 'fit check' }))]
    .filter((row) => row.phone && String(row.phone).trim()).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const file = {
    customer: { id, email, name: person.name || null, joinedAt: person.joinedAt, lastSeenAt: lastSeen?.at || null,
      lastSeenAction: lastSeen?.action || null, phone: phones[0]?.phone.trim() || null, phoneFrom: phones[0]?.from || null },
    profile: { location: person.location, educationLevel: person.educationLevel, targetRoles: person.targetRoles, skills: person.skills,
      employmentPreferences: person.employmentPreferences, updatedAt: person.profileUpdatedAt, preferences: preferences || null,
      answers: answers ? serviceAnswers(jsonOr(answers.profile, {})) : [] },
    linkedin: { url: linkedin?.url || null, updatedAt: linkedin?.updatedAt || null, by: linkedin?.by || null,
      review: deliverables.filter((row) => row.service === 'linkedin').map((row) => ({ status: row.status, score: row.score, scoreBefore: row.scoreBefore,
        updatedAt: row.updatedAt, updatedBy: row.updatedBy }))[0] || null },
    resumes: {
      uploaded: cvs,
      tailored: resumes.map(({ atsMissing, atsDetail, sent, current, ...row }) => {
        const missing = jsonOr(atsMissing, []);
        return { ...row, atsMissing: Array.isArray(missing) ? missing : [], atsDetail: jsonOr(atsDetail, null), sent: Boolean(sent), current: Boolean(current) };
      }),
    },
    jobs,
    account: {
      methods: ['google', 'password', 'platform'].filter((method) => signInMethods.has(method)),
      password: password ? { setAt: password.setAt, changedAt: password.changedAt } : null,
      wrongPasswords: failures && (failures.failures > 0 || (failures.pausedUntil && failures.pausedUntil > at))
        ? { count: failures.failures, pausedUntil: failures.pausedUntil > at ? failures.pausedUntil : null, lastAt: failures.updatedAt } : null,
      // A sign-in to an email account, by password or by an emailed code, is an email-and-password account sign-in.
      sessions: sessions.map((row) => ({ method: row.accountId.startsWith('email:') ? 'password' : 'google',
        startedAt: new Date(Date.parse(row.expiresAt) - sessionMinutes).toISOString(), expiresAt: row.expiresAt })),
      codes: codes.map((row) => ({ purpose: row.purpose === 'reset' ? 'reset' : 'create', sentAt: row.sentAt, expiresAt: row.expiresAt,
        wrongTries: row.tries, live: row.expiresAt > at && row.tries < ACCOUNT_EMAIL_TRIES })),
      lastSignIn: lastSignIn ? { at: lastSignIn.at, ...(fileDetails(lastSignIn.details) || {}) } : null,
      signIns30Days: signIns?.n || 0,
      events: accountEvents?.n || 0,
    },
    service: {
      mode: service?.mode || null, revision: service?.revision ?? null, updatedAt: service?.updatedAt || null,
      draftUpdatedAt: draft?.updatedAt || null, deletionRequestedAt: deletion?.requestedAt || null,
      history: permissionEvents,
      mailbox: mailbox ? { address: mailbox.address, connectedAt: mailbox.connectedAt, disconnectedAt: mailbox.disconnectedAt } : null,
      paid, deliverables: deliverables.map((row) => ({ ...row, label: DELIVERABLES.get(row.service) || row.service })),
    },
    work: {
      matches: { total: matches?.total || 0, pending: matches?.pending || 0, approved: matches?.approved || 0,
        declined: matches?.declined || 0, closed: matches?.closed || 0 },
      applications: { total: applications.reduce((sum, row) => sum + row.n, 0), byStatus: applications },
      cvVersions: { total: cvVersions?.total || 0, averageAts: cvVersions?.averageAts ?? null, bestAts: cvVersions?.bestAts ?? null,
        latestAt: cvVersions?.latestAt || null },
      agents: { records: agentRecords, leases },
    },
    mail: { sent: mail.filter((row) => row.sentAt).length, ended: mail.filter((row) => row.ended).length, items: mail, employerUpdates: updates },
    support: support.map((row) => ({ ...row, message: fileText(row.message, 300) })),
    calls,
    before: { leads, enquiries: enquiries.map((row) => ({ ...row, message: fileText(row.message, 300) })), earlyAccessAt: signup?.at || null },
    tasks,
    activity: { total: Object.values(counts).reduce((sum, n) => sum + n, 0), byKind: counts, account: accountEvents?.n || 0 },
  };

  // Who opened which customer's file is on record too, once an hour per teammate and customer.
  try {
    await run(stmt(db, `INSERT INTO staff_activity (tracking_id, actor_kind, actor_id, actor_email, action, subject_id, occurred_at, candidate_id, details)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL WHERE NOT EXISTS (SELECT 1 FROM staff_activity WHERE candidate_id = ? AND actor_id = ? AND action = ? AND occurred_at > ?)`,
      trackingId(at), user.isAgent ? 'agent' : 'staff', user.id, user.email, FILE_OPENED, id, at, id,
      id, user.id, FILE_OPENED, new Date(Date.parse(at) - 3600000).toISOString()));
  } catch (error) {
    console.error('Activity log write failed:', error?.name || 'Error');
  }
  return json({ file });
}

// The customer's timeline, newest first, 50 at a time: everything they did, the team and agents did for them, the
// system sent them, and every sign-in and account step. group narrows it; before pages back.
async function staffCustomerTimeline(db, id, searchParams) {
  if (!await stmt(db, 'SELECT 1 AS found FROM candidates WHERE id = ?', id).first()) fail(404, 'This customer was not found.');
  const group = searchParams.get('group') || 'all';
  if (!TIMELINE_GROUPS.has(group)) fail(422, 'Choose a timeline filter.');
  const [condition, ...groupArgs] = TIMELINE_GROUPS.get(group);
  const beforeText = searchParams.get('before');
  const before = beforeText == null || beforeText === '' ? null : Number(beforeText);
  if (before !== null && (!Number.isSafeInteger(before) || before < 1)) fail(422, 'Use the Load older button to page back.');
  const rows = await all(stmt(db, `SELECT id, tracking_id AS trackingId, actor_kind AS kind, actor_email AS actorEmail, action, subject_id AS subjectId,
      occurred_at AS occurredAt, details FROM staff_activity
    WHERE candidate_id = ? AND ${condition}${before === null ? '' : ' AND id < ?'} ORDER BY id DESC LIMIT ?`,
  id, ...groupArgs, ...(before === null ? [] : [before]), FILE_TIMELINE + 1));
  const events = rows.slice(0, FILE_TIMELINE).map(({ details, ...row }) => ({ ...row, details: fileDetails(details) }));
  return json({ events, nextBefore: rows.length > FILE_TIMELINE ? events.at(-1).id : null });
}

async function staffCustomerFileRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/(file|timeline)$/);
  if (!match) return null;
  if (request.method !== 'GET') fail(405, 'Use GET to read a customer file.');
  const id = decodePath(match[1]);
  return match[2] === 'file' ? staffCustomerFile(env, user, id) : staffCustomerTimeline(env.DB, id, url.searchParams);
}
