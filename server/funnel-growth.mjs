// Funnel additions: CV checker leads, anonymous step counts, call outcomes and the founder funnel summary.
const FUNNEL_EVENTS = new Set(['quiz_start', 'quiz_complete', 'cv_check', 'book_view']);
const FUNNEL_EVENT_DAILY_CAP = 5000;
const CV_LEAD_CONSENT_VERSION = 'cv-check-v1';
const INTRO_CALL_STATES = new Map([['booked', 'Booked'], ['done', 'Showed up'], ['no_show', 'No-show'], ['cancelled', 'Cancelled']]);
const BOOKING_GRACE_MS = 60 * 60 * 1000;
const QUOTE_FOLLOW_UP_MS = 3 * 24 * 60 * 60 * 1000;

function sameOrigin(request, message) {
  if (request.method !== 'POST') fail(405, 'Use POST.');
  if (request.headers.get('Origin') !== new URL(request.url).origin) fail(403, message);
}

// Counts only: no name, email, address, cookie or device detail is stored.
async function recordFunnelEvent(request, env) {
  sameOrigin(request, 'Open GradHarbour to continue.');
  const data = await readJson(request, 256);
  const event = field(data.event, 'Event', 20, true);
  if (!FUNNEL_EVENTS.has(event)) fail(422, 'Unknown event.');
  await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'event:' + event);
  await run(stmt(env.DB, `INSERT INTO funnel_events (day, event, total) VALUES (?, ?, 1)
    ON CONFLICT(day, event) DO UPDATE SET total = total + 1 WHERE total < ?`, todayInDublin(), event, FUNNEL_EVENT_DAILY_CAP));
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

// The CV file never leaves the browser. Only the score and the generic fix list are sent, with the person's opt-in.
async function saveCvCheckLead(request, env) {
  sameOrigin(request, 'Open the CV check on GradHarbour.');
  const data = await readJson(request, 6144);
  if (data.website) {
    await crmCountBlocked(env.DB, 'bot');
    return json({ saved: true }, 201);
  }
  const name = field(data.name, 'Your name', 100, true);
  if (name.length < 2) fail(422, 'Enter your name.');
  const email = cleanEmail(field(data.email, 'Email address', 254, true));
  if (!email) fail(422, 'Enter a valid email address.');
  const country = field(data.country || 'IE', 'Country', 2, true);
  if (!FUNNEL_COUNTRIES.has(country)) fail(422, 'Reload the page and try again.');
  if (data.consent !== true) fail(422, 'Tick the box so we can email your results.');
  const cvScore = data.score;
  if (!Number.isSafeInteger(cvScore) || cvScore < 0 || cvScore > 100) fail(422, 'Check your CV first.');
  if (!Array.isArray(data.fixes) || data.fixes.length > 12) fail(422, 'Check your CV first.');
  const fixes = data.fixes.map((fix) => field(fix, 'Fix', 200, true));
  // QA 17 Dec 2026 (H8), as the fit check: the page sends one reference per submission and keeps it until the results are
  // saved. A retry after a lost answer, or a second click, gets the saved lead back: one lead, one enquiry, one results
  // email and one alert. Changed results make a new submission. The ids come from the reference (enquiryIdFor, public.mjs).
  const requestId = field(data.requestId, 'Submission reference', 32);
  if (requestId && !/^[0-9a-f]{32}$/.test(requestId)) fail(422, 'Reload the page and try again.');
  const answered = JSON.stringify([name, country, cvScore, fixes, data.marketingOptIn === true]);
  const leadId = requestId ? await enquiryIdFor(requestId, 'cv-check-lead', email, answered) : crypto.randomUUID();
  const enquiryId = requestId ? await enquiryIdFor(requestId, 'cv-check', email, answered) : crypto.randomUUID();
  if (requestId && await stmt(env.DB, 'SELECT 1 FROM funnel_leads WHERE id = ?', leadId).first()) return json({ saved: true, leadId }, 201);
  const screen = await crmScreen(env, { data, email, name });
  await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'cv-check');
  const at = now();
  // No country: the form does not ask for one, and the column holds IE for everybody (QA 23 Dec 2026, I10).
  const summary = ['CV check results requested (CV structure score ' + cvScore + ' of 100)', 'Name: ' + name,
    'Please email the score and this fix list:', ...fixes.map((fix) => '- ' + fix)].join('\n');
  const writes = [
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name, spam_status, spam_reasons, source, source_detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, enquiryId, email, summary, at, name, screen.spamStatus, screen.spamReasons, screen.source, screen.sourceDetail),
    stmt(env.DB, `INSERT INTO funnel_leads (id, enquiry_id, name, email, country, visa_type, target_role, blocker, recommended_service, score,
      consent_version, marketing_opt_in, landing_page, created_at, updated_at, source, cv_score)
      VALUES (?, ?, ?, ?, ?, '', '', 'resume', 'application-support', ?, ?, ?, '/', ?, ?, 'cv-check', ?) ON CONFLICT DO NOTHING`,
    leadId, enquiryId, name, email, country, scoreFunnelLead({ visaType: '', targetRole: '' }), CV_LEAD_CONSENT_VERSION,
    data.marketingOptIn === true ? 1 : 0, at, at, cvScore),
  ];
  const receipt = await formReceipt(env, enquiryId, email, at, screen.spamStatus);
  if (receipt) writes.push(receipt);
  const alert = await crmAlertJob(env, 'cv-check', enquiryId, at, screen.spamStatus);
  if (alert) writes.push(alert);
  await batch(env.DB, writes);
  return json({ saved: true, leadId }, 201);
}

async function changeIntroCall(request, env, user, id) {
  const db = env.DB;
  const { status } = await readJson(request, 512);
  if (!INTRO_CALL_STATES.has(status) || status === 'booked') fail(422, 'Choose showed up, no-show or cancelled.');
  const at = now();
  const call = await stmt(db, 'SELECT starts_at AS startsAt, lead_id AS leadId, status FROM intro_calls WHERE id = ?', id).first();
  if (!call) fail(404, 'This call was not found.');
  if (status !== 'cancelled' && call.startsAt > at) fail(409, 'You can record the outcome after the call starts.');
  // QA 17 Dec 2026 (H7): a cancelled call is never a no-show (that would queue a "missed call" email to someone who
  // cancelled). It can still be marked as showed up, when its time is free: another call may have taken that time.
  if (call.status === 'cancelled' && status === 'no_show') fail(409, 'This call was cancelled, so it cannot be a no-show.');
  const taken = 'Another call holds this time, so this cancelled call cannot be marked as showed up.';
  if (call.status === 'cancelled' && status === 'done'
    && await stmt(db, "SELECT 1 FROM intro_calls WHERE starts_at = ? AND id <> ? AND status IN ('booked', 'done')", call.startsAt, id).first()) fail(409, taken);
  const cancelling = status === 'cancelled' && call.status === 'booked';
  try {
    await batch(db, [
      stmt(db, `UPDATE intro_calls SET status = ?, cancelled_at = CASE WHEN ? THEN ? ELSE cancelled_at END,
        cancelled_by = CASE WHEN ? THEN ? ELSE cancelled_by END, done_at = ?, done_by = ? WHERE id = ?`, status, cancelling ? 1 : 0, at, cancelling ? 1 : 0, user.email, ...(status === 'cancelled' ? [null, null] : [at, user.email]), id),
      auditStaff(db, user, 'Call outcome: ' + INTRO_CALL_STATES.get(status), id, at),
      ...(cancelling ? [crmLeadAfterCancel(db, id, at), ...crmCancelJobs(env, id, at)] : []),
    ]);
  } catch (error) {
    // The same time booked again between the check above and this write (one call per time, drizzle/0014).
    if (/UNIQUE constraint failed/i.test(String(error?.message || ''))) fail(409, taken);
    throw error;
  }
  return json({ id, status });
}

async function markQuoteSent(db, user, id) {
  const at = now();
  const [, , saved] = await batch(db, [
    stmt(db, "UPDATE funnel_leads SET quote_sent_at = ?, status = CASE status WHEN 'new' THEN 'contacted' ELSE status END, updated_at = ? WHERE id = ?", at, at, id),
    auditStaff(db, user, 'Quote sent', id, at, true),
    stmt(db, 'SELECT quote_sent_at AS quoteSentAt, status FROM funnel_leads WHERE id = ?', id),
  ]);
  if (!saved.results?.[0]) fail(404, 'This lead was removed.');
  return json(saved.results[0]);
}

// A lead whose form is marked spam counts nowhere here, as on the leads board, which hides it (QA 23 Dec 2026). Nor does one that was deleted.
const FUNNEL_NOT_SPAM = "l.shelf IS NOT 'deleted' AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam')";

// followUps: people to contact today. A missed call is no longer one after a later call was booked or took place. A missed
// intro call also ends when the lead became a customer, or was closed after that call was booked; a customer's missed
// 1-on-1 session stays.
async function founderFunnel(db, at = new Date()) {
  const { one, list } = readTogether(db);
  const since = new Date(at.getTime() - 30 * 86400000).toISOString();
  const sinceDay = since.slice(0, 10);
  const [events, counts, sources, followUps, calls] = await Promise.all([
    list('SELECT event, SUM(total) AS total FROM funnel_events WHERE day >= ? GROUP BY event', sinceDay),
    one(`SELECT
        (SELECT COUNT(*) FROM funnel_leads l WHERE l.created_at >= ?1 AND l.source = 'fit-check' AND ${FUNNEL_NOT_SPAM}) AS quizLeads,
        (SELECT COUNT(*) FROM funnel_leads l WHERE l.created_at >= ?1 AND ${FUNNEL_NOT_SPAM}) AS leads,
        (SELECT COUNT(*) FROM intro_calls WHERE created_at >= ?1 AND kind = 'intro' AND shelf IS NOT 'deleted') AS callsBooked,
        (SELECT COUNT(*) FROM intro_calls WHERE created_at >= ?1 AND kind = 'intro' AND status = 'done' AND shelf IS NOT 'deleted') AS showedUp,
        (SELECT COUNT(*) FROM funnel_leads l WHERE l.created_at >= ?1 AND l.status = 'converted' AND ${FUNNEL_NOT_SPAM}) AS customers`, since),
    list(`SELECT COALESCE(NULLIF(l.utm_source, ''), 'Direct or unknown') AS source, COUNT(*) AS leads,
        SUM(CASE WHEN l.status = 'converted' THEN 1 ELSE 0 END) AS customers
      FROM funnel_leads l WHERE l.created_at >= ? AND ${FUNNEL_NOT_SPAM} GROUP BY 1 ORDER BY leads DESC LIMIT 20`, since),
    list(`SELECT 'Booking not completed' AS reason, l.id, l.name, l.email, l.created_at AS since FROM funnel_leads l
        WHERE l.shelf IS NULL AND l.source = 'fit-check' AND l.status = 'new' AND l.created_at <= ?2 AND l.created_at >= ?1 AND ${FUNNEL_NOT_SPAM}
          AND NOT EXISTS (SELECT 1 FROM intro_calls c WHERE c.lead_id = l.id OR c.email = l.email)
      UNION ALL SELECT 'No-show', c.lead_id, c.name, c.email, c.starts_at FROM intro_calls c
        WHERE c.shelf IS NULL AND c.status = 'no_show' AND c.starts_at >= ?1
          AND NOT EXISTS (SELECT 1 FROM intro_calls n WHERE n.email = c.email AND n.status IN ('booked', 'done') AND n.starts_at > c.starts_at)
          AND NOT (c.kind = 'intro' AND EXISTS (SELECT 1 FROM funnel_leads l WHERE l.email = c.email
            AND (l.status = 'converted' OR (l.status = 'closed' AND l.updated_at >= c.created_at))))
      UNION ALL SELECT 'Quote sent over 3 days ago', l.id, l.name, l.email, l.quote_sent_at FROM funnel_leads l
        WHERE l.shelf IS NULL AND l.quote_sent_at IS NOT NULL AND l.quote_sent_at <= ?3 AND l.status NOT IN ('converted', 'closed') AND ${FUNNEL_NOT_SPAM}
      ORDER BY 5 LIMIT 100`, since, new Date(at.getTime() - BOOKING_GRACE_MS).toISOString(), new Date(at.getTime() - QUOTE_FOLLOW_UP_MS).toISOString()),
    list(`SELECT id, kind, name, email, starts_at AS startsAt FROM intro_calls WHERE status = 'booked' AND starts_at <= ? AND starts_at >= ? AND shelf IS NULL
      ORDER BY starts_at DESC LIMIT 50`, at.toISOString(), since),
  ]);
  const event = (name) => Number(events.find((row) => row.event === name)?.total || 0);
  return json({
    since: sinceDay,
    steps: [
      { key: 'quiz_start', label: 'Started the fit check', total: event('quiz_start') },
      { key: 'quiz_complete', label: 'Finished the fit check', total: Math.max(event('quiz_complete'), counts.quizLeads) },
      { key: 'leads', label: 'Leads (fit check and CV check)', total: counts.leads },
      { key: 'calls', label: 'Intro calls booked', total: counts.callsBooked },
      { key: 'showed', label: 'Showed up', total: counts.showedUp },
      { key: 'customers', label: 'Became customers', total: counts.customers },
    ],
    cvChecks: event('cv_check'),
    bookingViews: event('book_view'),
    sources,
    followUps,
    callsAwaitingOutcome: calls,
  });
}

async function staffFunnelRoute(request, env, url, user) {
  const { pathname } = url;
  const method = request.method;
  if (pathname === '/api/staff/funnel' && method === 'GET') return founderFunnel(env.DB);
  const call = pathname.match(/^\/api\/staff\/intro-calls\/([^/]+)$/);
  if (call && method === 'PATCH') return changeIntroCall(request, env, user, decodePath(call[1]));
  const quote = pathname.match(/^\/api\/staff\/leads\/([^/]+)\/quote$/);
  if (quote && method === 'POST') return markQuoteSent(env.DB, user, decodePath(quote[1]));
  return null;
}
