// Booking side of the Operations CRM (docs/CRM.md): the owner's booking hours, busy times, and the guest's private link
// to move or cancel a call. The link is signed (HMAC with GRADHARBOUR_CONTACT_KEY, see crmManageUrl in crm.mjs), so
// nothing secret is stored and the same link keeps working after a move.

// The booking hours from Operations > Settings, or the site's usual hours.
async function crmBookingConfig(env) {
  return crmSetting(env.DB, 'booking');
}

// What the booking page may promise about emails. confirmation: 'email' when something sends a confirmation (crmMailBy, or the
// older booking mail), else 'none'. meet: that confirmation will carry a Google Meet link, because the
// bridge is on, Calendar is on in the booking settings, and the bridge said at its last check-in that it can use Calendar.
// changes: 'email' when a move or cancel made with the private link is emailed too (the older booking mail does not).
// queued: for a booking already made, whether booking mail queued its confirmation (null: a new booking now).
async function crmBookingPromise(env, config, queued = null) {
  const bridge = crmBridgeOn(env), mail = Boolean(crmMailBy(env));
  const seen = bridge ? await crmSetting(env.DB, 'bridge') : {};
  // Booking mail sends at most 30 confirmation pairs a day (queueIntroCallEmail). Past that nothing is sent, so the
  // page must not promise an email.
  const mailed = !mail && bookingMailAddress(env) && (queued ?? await bookingMailOpen(env.DB));
  return { confirmation: mail || mailed ? 'email' : 'none', meet: bridge && config.calendar === true && seen.calendar === true,
    changes: mail ? 'email' : 'none' };
}

async function bookingMailOpen(db) {
  const row = await stmt(db, "SELECT COUNT(*) AS n FROM booking_mail WHERE kind = 'staff' AND created_at >= ?", now().slice(0, 10)).first();
  return (row?.n ?? 0) < 30;
}

// When nothing sends crm_jobs, a booking's confirmation pair goes through booking mail; a pair held back by the daily limit is
// counted for Operations.
async function bookingConfirmationMail(env, enquiryId, at, kind) {
  if (!bookingMailAddress(env) || crmMailBy(env)) return null;
  await crmCountCapped(env.DB, 'receipt_capped', `SELECT COUNT(*) AS n FROM booking_mail WHERE kind = 'staff' AND created_at >= ?
    AND enquiry_id <> ?`, [at.slice(0, 10), enquiryId], 30);
  return queueIntroCallEmail(env.DB, enquiryId, at, kind);
}

// A booking already saved under this id, answered as when it was made (with the private move-or-cancel link). For a
// retry after a lost response or a double click, so the person gets their booking back instead of an error.
async function crmBookedReply(env, config, callId, extra = {}) {
  const call = await stmt(env.DB, `SELECT id, enquiry_id AS reference, starts_at AS startsAt, duration_min AS minutes, created_at AS createdAt
    FROM intro_calls WHERE id = ? AND status = 'booked'`, callId).first();
  if (!call) return null;
  const queued = Boolean(await stmt(env.DB, "SELECT 1 FROM booking_mail WHERE enquiry_id = ? AND kind = 'customer'", call.reference).first());
  const manage = extra.manage === false ? null : await crmManageUrl(env, { id: call.id, createdAt: call.createdAt }, crmSite(env));
  return json({ booked: true, id: call.id, ...(extra.manage === false ? {} : { reference: call.reference }), startsAt: call.startsAt,
    durationMin: call.minutes, ...await crmBookingPromise(env, config, queued), ...(manage ? { manage } : {}) }, 201);
}

// Busy times between two moments: other booked calls (with their own length) and, when the Gmail bridge sent them in the
// last two hours and the owner left "Busy times" on, the company calendar. exceptId leaves out the call being moved.
async function crmBusy(env, config, fromMs, toMs, exceptId = '') {
  const rows = await all(stmt(env.DB, `SELECT starts_at AS startsAt, duration_min AS minutes FROM intro_calls
    WHERE status IN ('booked', 'done') AND starts_at >= ? AND starts_at < ? AND id <> ?`,
  new Date(fromMs - 3 * 3600000).toISOString(), new Date(toMs).toISOString(), exceptId));
  // The owner's break between calls (Settings) keeps a gap around every busy time.
  const pad = (config.buffer || 0) * 60000;
  const busy = rows.map((row) => [Date.parse(row.startsAt) - pad, Date.parse(row.startsAt) + row.minutes * 60000 + pad]);
  if (config.busy) {
    try {
      const saved = await stmt(env.DB, "SELECT value FROM crm_settings WHERE key = 'calendar_busy'").first();
      const value = saved ? JSON.parse(saved.value) : null;
      if (value && Date.now() - Date.parse(value.updatedAt) < 2 * 3600000) {
        for (const [start, end] of value.busy || []) busy.push([Date.parse(start) - pad, Date.parse(end) + pad]);
      }
    } catch (error) {
      console.warn('CRM: calendar busy times not read', error?.name || 'Error');
    }
  }
  return busy;
}

// A cancelled call: cancel its calendar event (Google tells the guest) and email the guest a link to book again.
function crmCancelJobs(env, callId, at) {
  if (!crmMailBy(env)) return [];
  return [
    ...(crmBridgeOn(env) ? [crmJob(env.DB, { kind: 'calendar', topic: 'calendar-cancel', refId: callId, dedupe: 'calendar-cancel:' + callId, at })] : []),
    crmJob(env.DB, { topic: 'booking-cancelled', refId: callId, dedupe: 'booking-cancelled:' + callId, at }),
  ];
}

// A cancelled call puts its lead back to Contacted, so the leads board never shows "Call booked" with no call. The lead
// stays where it is when staff already moved it on, or when it still has another booked call. Run it after the cancel.
function crmLeadAfterCancel(db, callId, at) {
  return stmt(db, `UPDATE funnel_leads SET status = 'contacted', updated_at = ? WHERE id = (SELECT lead_id FROM intro_calls WHERE id = ?)
    AND status = 'call_booked' AND NOT EXISTS (SELECT 1 FROM intro_calls c WHERE c.lead_id = funnel_leads.id AND c.status = 'booked')`, at, callId);
}

// A moved call: move the calendar event, email the new time, and set a new reminder.
async function crmMoveJobs(env, callId, startsAt, at) {
  if (!crmMailBy(env)) return [];
  const booking = await crmBookingConfig(env);
  return [
    ...(crmBridgeOn(env) ? [crmJob(env.DB, { kind: 'calendar', topic: 'calendar-move', refId: callId, dedupe: 'calendar-move:' + callId + ':' + startsAt, at })] : []),
    crmJob(env.DB, { topic: 'booking-moved', refId: callId, dedupe: 'booking-moved:' + callId + ':' + startsAt, at }),
    ...crmReminderJob(env.DB, booking, callId, startsAt, at),
  ];
}

const CRM_LINK_PROBLEM = 'This link is not valid. Use the link in your latest GradHarbour email.';

async function crmManagedCall(env, token) {
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{32})$/.exec(typeof token === 'string' ? token : '');
  if (!match) fail(404, CRM_LINK_PROBLEM);
  const call = await stmt(env.DB, `SELECT ${CRM_CALL_FIELDS} FROM intro_calls WHERE id = ?`, match[1]).first();
  const expected = call ? await crmSign(env, 'manage:' + call.id + ':' + call.createdAt) : null;
  if (!expected || !await crmSameSecret(match[2], expected)) fail(404, CRM_LINK_PROBLEM);
  return call;
}

// GET /api/intro-call/manage?token=...: the call and, while it can still change, the open times to move it to.
// POST /api/intro-call/manage { token, action: 'cancel' | 'move', startsAt }.
async function crmManageRoute(request, env, url) {
  if (request.method === 'GET') {
    const call = await crmManagedCall(env, url.searchParams.get('token'));
    const config = await crmBookingConfig(env);
    const open = call.status === 'booked' && Date.parse(call.startsAt) > Date.now();
    const at = new Date();
    const days = open ? introCallDays(at, config) : [];
    const busy = days.length ? await crmBusy(env, config, at.getTime(), dublinToUtc(crmNextDay(days.at(-1)), 0, 0).getTime(), call.id) : [];
    return json({
      call: { status: call.status, kind: call.kind, startsAt: call.startsAt, minutes: call.minutes, label: introCallLabel(call.startsAt),
        meetUrl: call.meetUrl, canChange: open },
      timeZone: INTRO_CALL_ZONE, durationMin: config.minutes, hours: introCallHours(config), ...await crmBookingPromise(env, config),
      days: open ? introCallOpenSlots(at, new Set([call.startsAt]), config, busy) : [],
    });
  }
  if (request.method !== 'POST') fail(405, 'Use GET or POST.');
  const data = await readJson(request, 1024);
  const call = await crmManagedCall(env, data.token);
  if (call.status !== 'booked') fail(409, call.status === 'cancelled' ? 'This call is already cancelled.' : 'This call has already taken place.');
  if (Date.parse(call.startsAt) <= Date.now()) fail(409, 'This call has already started. Reply to your confirmation email if you need help.');
  const db = env.DB;
  const at = now();
  if (data.action === 'cancel') {
    const [, , current] = await batch(db, [
      stmt(db, "UPDATE intro_calls SET status = 'cancelled', cancelled_at = ?, cancelled_by = 'guest' WHERE id = ? AND status = 'booked'", at, call.id),
      crmLeadAfterCancel(db, call.id, at),
      stmt(db, 'SELECT status FROM intro_calls WHERE id = ?', call.id),
      ...crmCancelJobs(env, call.id, at),
    ]);
    if (current.results?.[0]?.status !== 'cancelled') fail(409, 'This call changed a moment ago. Reload the page.');
    return json({ cancelled: true });
  }
  if (data.action !== 'move') fail(422, 'Choose move or cancel.');
  const startsAt = field(data.startsAt, 'New time', 30, true);
  if (startsAt === call.startsAt) fail(422, 'Pick a different time.');
  const config = await crmBookingConfig(env);
  if (!isBookableIntroCall(startsAt, new Date(), config)) fail(422, 'Pick one of the offered times (' + introCallHours(config) + ').');
  const start = Date.parse(startsAt);
  const end = start + call.minutes * 60000;
  if (introCallOverlaps(await crmBusy(env, config, start, end, call.id), start, end)) fail(409, 'That time has just been taken. Please pick another time.');
  let current;
  try {
    [, current] = await batch(db, [
      stmt(db, "UPDATE intro_calls SET starts_at = ?, moved_from = ? WHERE id = ? AND status = 'booked' AND starts_at = ?", startsAt, call.startsAt, call.id, call.startsAt),
      stmt(db, 'SELECT starts_at AS startsAt FROM intro_calls WHERE id = ?', call.id),
      ...await crmMoveJobs(env, call.id, startsAt, at),
    ]);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) fail(409, 'That time has just been taken. Please pick another time.');
    throw error;
  }
  if (current.results?.[0]?.startsAt !== startsAt) fail(409, 'This call changed a moment ago. Reload the page.');
  return json({ moved: true, startsAt, label: introCallLabel(startsAt) });
}
