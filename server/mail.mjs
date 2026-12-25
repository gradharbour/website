// A booking email goes within BOOKING_MAIL_DAYS of being queued, or not at all (the claim below). QA 17 Dec 2026 (H4, H5):
// one past that, or one about a call that was cancelled before it went, is closed by the 5-minute tick (bookingMailExpire):
// removed, with an activity row that gives the reason, and the owner gets one task for the late ones. The claim never hands
// out a "booked" email for a cancelled call.
const BOOKING_MAIL_DAYS = 2;
const BOOKING_MAIL_LATE = 'Booking emails were not sent in time';
const bookingMailCancelled = (mail) => `EXISTS (SELECT 1 FROM intro_calls ic WHERE ic.enquiry_id = ${mail}.enquiry_id AND ic.status = 'cancelled')`;

function bookingMailAddress(env) {
  return typeof env.GRADHARBOUR_BOOKING_MAIL_KEY === 'string' && env.GRADHARBOUR_BOOKING_MAIL_KEY.length >= 32
    ? cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL) : null;
}

function queueBookingEmail(db, enquiryId, createdAt) {
  return stmt(db, `INSERT INTO booking_mail (id, enquiry_id, kind, created_at)
    SELECT CASE kind WHEN 'staff' THEN ? ELSE ? END, ?, kind, ?
    FROM (SELECT 'staff' AS kind UNION ALL SELECT 'customer')
    WHERE (SELECT COUNT(*) FROM booking_mail WHERE kind = 'staff' AND created_at >= ?) < 30
    ON CONFLICT(enquiry_id, kind) DO NOTHING`, crypto.randomUUID(), crypto.randomUUID(),
    enquiryId, createdAt, createdAt.slice(0, 10));
}

function queueContactAcknowledgement(db,id,at) {
  return stmt(db,`INSERT INTO booking_mail(id,enquiry_id,kind,created_at,enquiry_kind)
    SELECT ?,?,'customer',?,'contact' WHERE (SELECT COUNT(*) FROM booking_mail WHERE enquiry_kind='contact' AND created_at>=?)<30
    ON CONFLICT(enquiry_id,kind) DO NOTHING`,crypto.randomUUID(),id,at,at.slice(0,10));
}
function queueIntroCallEmail(db,id,at,enquiryKind='intro-call') {
  // Same staff and customer pair and daily cap as session requests; the kind lets the mailer confirm the booked time.
  // enquiryKind is 'intro-call' for public intro calls or 'follow-up' for 1-on-1 sessions booked by signed-in customers.
  return stmt(db,`INSERT INTO booking_mail(id,enquiry_id,kind,created_at,enquiry_kind)
    SELECT CASE kind WHEN 'staff' THEN ? ELSE ? END,?,kind,?,'${enquiryKind==='follow-up'?'follow-up':'intro-call'}'
    FROM (SELECT 'staff' AS kind UNION ALL SELECT 'customer')
    WHERE (SELECT COUNT(*) FROM booking_mail WHERE kind='staff' AND created_at>=?)<30
    ON CONFLICT(enquiry_id,kind) DO NOTHING`,crypto.randomUUID(),crypto.randomUUID(),id,at,at.slice(0,10));
}

async function bookingMailRoute(request, env, url) {
  const staffEmail = bookingMailAddress(env);
  if (!staffEmail) fail(404, 'Booking email is not connected.');
  if (request.method !== 'POST') fail(405, 'Use POST for booking email delivery.');
  const supplied = request.headers.get('Authorization') ?? '';
  const expected = 'Bearer ' + env.GRADHARBOUR_BOOKING_MAIL_KEY;
  if (supplied.length !== expected.length) fail(401, 'Booking email authorisation is required.');
  const bytes = new TextEncoder();
  const [a, b] = await Promise.all([supplied, expected].map((value) => crypto.subtle.digest('SHA-256', bytes.encode(value))));
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  if (difference) fail(401, 'Booking email authorisation is required.');
  const data = await readJson(request, 1024);
  if (url.pathname.includes('/pilot-')) return pilotNoticeRoute(env,url,data);
  if (url.pathname.endsWith('/sent')) {
    const id = field(data.id, 'Mail ID', 36, true);
    const lease = field(data.lease, 'Lease ID', 36, true);
    const threadId=typeof data.threadId==='string' && /^[a-z0-9]{6,120}$/i.test(data.threadId) ? data.threadId : null;
    const result = await stmt(env.DB, `UPDATE booking_mail SET sent_at = COALESCE(sent_at, ?), thread_id=COALESCE(thread_id,?)
      WHERE id = ? AND lease_id = ? RETURNING id`, now(),threadId,id,lease).first();
    if (!result) fail(409, 'This delivery lease has expired.');
    return json({ saved: true });
  }
  const lease = crypto.randomUUID();
  const leaseUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const [, selected] = await batch(env.DB, [
    stmt(env.DB, `UPDATE booking_mail SET lease_id = ?, lease_until = ?
      WHERE id IN (SELECT id FROM booking_mail WHERE sent_at IS NULL AND (enquiry_kind='session' OR ?=2)
        AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-${BOOKING_MAIL_DAYS} days')
        AND NOT ${bookingMailCancelled('booking_mail')}
        AND (lease_until IS NULL OR lease_until < ?)
        ORDER BY created_at, id LIMIT 4)`, lease, leaseUntil, data.version===2?2:1, now()),
    stmt(env.DB, `SELECT mail.id, mail.enquiry_id AS enquiryId, mail.kind, mail.enquiry_kind AS enquiryKind, enquiry.reply_email AS replyEmail,enquiry.customer_name AS customerName,
      (SELECT ic.starts_at FROM intro_calls ic WHERE ic.enquiry_id = enquiry.id) AS startsAt,
      (SELECT ic.duration_min FROM intro_calls ic WHERE ic.enquiry_id = enquiry.id) AS durationMin,
      (SELECT fl.cv_score FROM funnel_leads fl WHERE fl.enquiry_id = enquiry.id AND fl.source = 'cv-check') AS cvScore, enquiry.message
      FROM booking_mail mail JOIN public_enquiries enquiry ON enquiry.id = mail.enquiry_id
      WHERE mail.lease_id = ?
      ORDER BY mail.created_at, mail.enquiry_id, CASE mail.kind WHEN 'staff' THEN 0 ELSE 1 END`, lease),
  ]);
  const copies=data.version===2 && selected.results.some(row=>row.kind==='staff') ? (await pilotFounderRecipients(env,staffEmail,'GRADHARBOUR_BOOKING_RECIPIENTS')).slice(1) : [];
  return json({ lease, messages: selected.results.map((row) => ({
    id: row.id, reference: row.enquiryId, kind: row.kind, enquiryKind:row.enquiryKind,
    name:row.kind==='customer' && /^[\p{L} .'-]{2,70}$/u.test(row.customerName||'') ? row.customerName.split(/\s+/)[0] : '',
    to: row.kind === 'staff' ? staffEmail : row.replyEmail,
    copies:row.kind==='staff'?copies:[],
    ...(row.startsAt ? { startsAt: row.startsAt, durationMin: row.durationMin || 30 } : {}),
    ...(row.kind === 'customer' && row.enquiryKind === 'contact' ? cvCheckResults(row.cvScore, row.message) : {}),
  })) });
}

// Closes the booking emails that can no longer go (QA 17 Dec 2026, H4 and H5): queued over BOOKING_MAIL_DAYS ago, or about a
// call that was cancelled. booking_mail has no column for a reason, so each one is removed and its activity row keeps the
// reason ("Booking email closed unsent"); the enquiry itself stays in Operations. The owner gets one task while any went
// unsent for being late (usually the booking mailbox script stopped). One query when there is nothing to close.
async function bookingMailExpire(env, at = now(), { limit = 20 } = {}) {
  const db = env.DB;
  const rows = await all(stmt(db, `SELECT m.id, m.enquiry_id AS enquiryId, m.kind, m.enquiry_kind AS enquiryKind, ${bookingMailCancelled('m')} AS cancelled
    FROM booking_mail m WHERE m.sent_at IS NULL AND (m.lease_until IS NULL OR m.lease_until < ?1)
      AND (m.created_at < ?2 OR ${bookingMailCancelled('m')}) ORDER BY m.created_at, m.id LIMIT ?3`,
  at, new Date(Date.parse(at) - BOOKING_MAIL_DAYS * 86400000).toISOString(), limit));
  if (!rows.length) return { closed: 0, late: 0 };
  const late = rows.filter((row) => !row.cancelled).length;
  await batch(db, rows.flatMap((row) => [
    stmt(db, 'DELETE FROM booking_mail WHERE id = ? AND sent_at IS NULL', row.id),
    systemActivity(db, ACTIVITY_MAILER, 'Booking email closed unsent', row.enquiryId, null, at, { kind: row.kind, enquiry: row.enquiryKind,
      reason: row.cancelled ? 'Not sent: not needed, the call was cancelled.' : 'Not sent: too late. A booking email goes within ' + BOOKING_MAIL_DAYS + ' days or not at all.' }),
  ]));
  if (late) {
    await serviceMailProblem(env, BOOKING_MAIL_LATE, late + ' booking email' + (late === 1 ? '' : 's') + ' (a booking confirmation, a session request or an'
      + ' enquiry receipt) passed the time to send and will not be sent. The enquiries are still in Operations: answer those people by hand.'
      + ' This usually means the booking mailbox script stopped: check it (docs/booking-mail.gs) and Operations > Overview > Alerts, then close this task.');
  }
  return { closed: rows.length, late };
}

// Every fix sentence the public CV check can show: dist/cv-score.js, plus the one preview.js shows when nothing is
// left to fix. The results email repeats only these, so the CV check form cannot put other text into an email sent
// from the company mailbox. Keep this list in step with dist/cv-score.js; server/check-funnel-growth.mjs compares them.
const CV_CHECK_FIXES = [
  /^Add your email address at the top\.$/,
  /^Add a phone number with its country code\.$/,
  /^Add your LinkedIn profile link\.$/,
  /^Your CV is short \(\d{1,6} words\)\. Add results to each job\.$/,
  /^Your CV is long \(\d{1,6} words\)\. Cut it to two pages\.$/,
  /^Add a clear "(?:Experience|Education)" heading\.$/,
  /^Add a "Skills" section with the tools you use\.$/,
  /^Add a short professional summary near the top\.$/,
  /^Only \d{1,6} of \d{1,6} lines show a number\. Add results: %, €, counts\.$/,
  /^Start each bullet with an action verb such as Led, Built or Cut\.$/,
  /^Give start and end dates for every job and course\.$/,
  /^Replace phrases like "team player" with proof of what you did\.$/,
  /^Review your CV against the requirements of the specific role\.$/,
];

// A CV check request (a funnel lead from the CV check) gives the mailer its score and fix list, read back from the
// request message that saveCvCheckLead wrote. With no known fix sentence the mailer sends the plain acknowledgement.
function cvCheckResults(score, message) {
  if (!Number.isInteger(score) || score < 0 || score > 100) return {};
  const lines = String(message ?? '').split('\n');
  const list = lines.indexOf('Please email the score and this fix list:');
  const fixes = list < 0 ? [] : lines.slice(list + 1).filter((line) => line.startsWith('- ')).map((line) => line.slice(2))
    .filter((fix) => CV_CHECK_FIXES.some((pattern) => pattern.test(fix)));
  return fixes.length ? { results: { score, fixes: [...new Set(fixes)].slice(0, 12) } } : {};
}
