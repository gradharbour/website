// Fit check leads and instant intro-call booking.
// Leads and bookings also create a Website message, so they follow the existing
// staff workflow (new, replied, closed) and the existing booking mail queue.

const FUNNEL_CONSENT_VERSION = 'fit-check-v1';
const FUNNEL_COUNTRIES = new Map([['IE', 'Ireland']]);
const FUNNEL_VISAS = new Map([
  ['IE', ['Stamp 2', 'Stamp 1G', 'Stamp 1', 'Stamp 4', 'EU/Irish/UK citizen', 'Not sure']],
]);
const FUNNEL_BLOCKERS = new Map([
  ['no_replies', 'I apply and hear nothing back'],
  ['sponsorship', 'I am not sure which employers can sponsor'],
  ['resume', 'My CV is not getting through'],
  ['no_time', 'No time to search and apply'],
  ['other', 'Something else'],
]);
const FUNNEL_SERVICES = new Map([
  ['cv', 'CV Rewrite'],
  ['linkedin', 'LinkedIn Profile Optimisation'],
  ['career-launch-package', 'Career Launch Package'],
  ['application-support', 'Application support'],
]);
const LEAD_STATES = new Map([
  ['new', 'Reopened fit check lead'],
  ['contacted', 'Marked fit check lead contacted'],
  ['call_booked', 'Marked fit check lead call booked'],
  ['converted', 'Marked fit check lead converted'],
  ['closed', 'Closed fit check lead'],
]);

const FUNNEL_MONTH_MS = 30.44 * 24 * 60 * 60 * 1000;
const FUNNEL_VAGUE_ROLES = ['any', 'anything', 'any job', 'any role', 'not sure', 'dont know', "don't know", 'open', 'n/a', 'na', 'none'];

// Lead score, 0-100. Higher means contact first. Weights are a first guess, not outcome data:
// permission (max 40), graduation timing (max 30), role clarity and contact detail (max 30).
function funnelVisaPoints(visaType) {
  const v = String(visaType ?? '').toLowerCase().trim();
  if (!v) return 5;
  if (v.includes('1g') || v.includes('graduate')) return 25;
  if (v.includes('stamp 2') || v.includes('student')) return 20;
  if (v.includes('skilled') || v.includes('stamp 1') || v.includes('permit') || v.includes('sponsor')) return 15;
  if (v.includes('citizen') || v.includes('stamp 4') || v.includes('settled') || v.includes('eu')) return 10;
  return 5;
}

function funnelMonths(date, at) {
  if (!date) return null;
  const time = new Date(date + 'T12:00:00Z').getTime();
  return Number.isNaN(time) ? null : (time - at.getTime()) / FUNNEL_MONTH_MS;
}

function scoreFunnelLead(input, at = new Date()) {
  const permission = funnelMonths(input.permissionEnd, at);
  const timeline = permission === null ? 5 : permission <= 0 ? 0 : permission < 3 ? 8 : permission <= 12 ? 15 : 10;
  const visa = Math.min(40, funnelVisaPoints(input.visaType) + timeline);
  const grad = funnelMonths(input.graduationDate, at);
  const graduation = grad === null ? 0
    : grad <= 0 && grad >= -12 ? 30
    : grad > 0 && grad <= 6 ? 25
    : grad < -12 && grad >= -24 ? 18
    : grad > 6 && grad <= 12 ? 12 : 5;
  const role = String(input.targetRole ?? '').trim();
  let clarity = 0;
  if (role && !FUNNEL_VAGUE_ROLES.includes(role.toLowerCase())) clarity += role.split(/\s+/).length >= 2 ? 22 : 15;
  else if (role) clarity += 3;
  if (String(input.phone ?? '').replace(/\D/g, '').length >= 7) clarity += 4;
  if (String(input.message ?? '').trim().length >= 30) clarity += 4;
  return Math.max(0, Math.min(100, visa + graduation + Math.min(30, clarity)));
}

// Suggests one of GradHarbour's own services from the blocker and dates. It never reads the permission type.
function recommendFunnelService(blocker, graduationDate, at = new Date()) {
  const grad = funnelMonths(graduationDate, at);
  if (blocker === 'resume') return 'cv';
  if (blocker === 'no_time') return 'application-support';
  if (blocker === 'other' && grad !== null && grad > 6) return 'linkedin';
  return 'career-launch-package';
}

// Intro-call slots: 30 minutes, Monday to Friday 10:00-18:00 Europe/Dublin, next 14 weekdays.
const INTRO_CALL_ZONE = 'Europe/Dublin';
const INTRO_CALL_MINUTES = 30;
const INTRO_CALL_FIRST_HOUR = 10;
const INTRO_CALL_END_HOUR = 18;
const INTRO_CALL_WEEKDAYS = 14;
const INTRO_CALL_NOTICE_MINUTES = 120;
const INTRO_CALL_DAILY_CAP = 24;
const dublinClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: INTRO_CALL_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function dublinParts(date) {
  const parts = {};
  for (const part of dublinClock.formatToParts(date)) if (part.type !== 'literal') parts[part.type] = Number(part.value);
  return parts;
}

function dublinOffsetMinutes(date) {
  const p = dublinParts(date);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

function dublinToUtc(day, hour, minute) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  return new Date(guess - dublinOffsetMinutes(new Date(guess)) * 60000);
}

function dublinDay(date) {
  const p = dublinParts(date);
  return p.year + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0');
}

function introCallSlotsForDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return [];
  if (date.getUTCDay() === 0 || date.getUTCDay() === 6) return [];
  const slots = [];
  for (let hour = INTRO_CALL_FIRST_HOUR; hour < INTRO_CALL_END_HOUR; hour++) {
    for (let minute = 0; minute < 60; minute += INTRO_CALL_MINUTES) slots.push(dublinToUtc(day, hour, minute));
  }
  return slots;
}

function introCallDays(at = new Date()) {
  const days = [];
  const [y, m, d] = dublinDay(at).split('-').map(Number);
  for (let offset = 0; days.length < INTRO_CALL_WEEKDAYS && offset < 30; offset++) {
    const day = new Date(Date.UTC(y, m - 1, d + offset));
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) days.push(day.toISOString().slice(0, 10));
  }
  return days;
}

function introCallOpenSlots(at = new Date(), taken = new Set()) {
  const earliest = at.getTime() + INTRO_CALL_NOTICE_MINUTES * 60000;
  return introCallDays(at).map((day) => ({
    date: day,
    slots: introCallSlotsForDay(day).filter((slot) => slot.getTime() >= earliest && !taken.has(slot.toISOString()))
      .map((slot) => {
        const p = dublinParts(slot);
        return { startsAt: slot.toISOString(), time: String(p.hour).padStart(2, '0') + ':' + String(p.minute).padStart(2, '0') };
      }),
  }));
}

function isBookableIntroCall(startsAt, at = new Date()) {
  const slot = new Date(startsAt);
  if (Number.isNaN(slot.getTime()) || slot.toISOString() !== startsAt) return false;
  if (slot.getTime() < at.getTime() + INTRO_CALL_NOTICE_MINUTES * 60000) return false;
  const day = dublinDay(slot);
  return introCallDays(at).includes(day) && introCallSlotsForDay(day).some((item) => item.getTime() === slot.getTime());
}

function introCallLabel(startsAt) {
  return new Intl.DateTimeFormat('en-IE', { timeZone: INTRO_CALL_ZONE, weekday: 'long', day: 'numeric', month: 'long',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(startsAt)) + ' (Irish time)';
}

function funnelDate(value, label) {
  const text = field(value, label, 10);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(text + 'T12:00:00Z').getTime())) fail(422, `Enter ${label.toLowerCase()} as a date.`);
  const year = Number(text.slice(0, 4));
  if (year < 1990 || year > 2045) fail(422, `Check ${label.toLowerCase()}.`);
  return text;
}

function funnelTracking(value, label) {
  const text = field(value, label, 120);
  return text || null;
}

async function saveFunnelLead(request, env) {
  if (request.method !== 'POST') fail(405, 'Use POST to send your answers.');
  if (request.headers.get('Origin') !== new URL(request.url).origin) fail(403, 'Open the fit check on GradHarbour.');
  const data = await readJson(request, 4096);
  if (data.website) return json({ saved: true, leadId: null }, 201);
  const name = field(data.name, 'Your name', 100, true);
  if (name.length < 2) fail(422, 'Enter your name.');
  const email = cleanEmail(field(data.email, 'Email address', 254, true));
  if (!email) fail(422, 'Enter a valid email address.');
  const phone = field(data.phone, 'Phone number', 30);
  if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) fail(422, 'Enter a valid phone number or leave it blank.');
  const country = field(data.country || 'IE', 'Country', 2, true);
  if (!FUNNEL_COUNTRIES.has(country)) fail(422, 'Choose Ireland.');
  const visaType = field(data.visaType, 'Visa or permission', 40, true);
  if (!FUNNEL_VISAS.get(country).includes(visaType)) fail(422, 'Choose a listed visa or permission option.');
  const permissionEnd = funnelDate(data.permissionEnd, 'Permission end date');
  const graduationDate = funnelDate(data.graduationDate, 'Graduation date');
  const targetRole = field(data.targetRole, 'Target role', 120, true);
  if (targetRole.length < 2) fail(422, 'Enter the job title you want most.');
  const blocker = field(data.blocker, 'Biggest blocker', 20, true);
  if (!FUNNEL_BLOCKERS.has(blocker)) fail(422, 'Choose your biggest blocker.');
  if (data.consent !== true) fail(422, 'Tick the box so we can contact you about your result.');
  const landing = field(data.landingPage, 'Landing page', 300);
  const landingPage = /^\/[A-Za-z0-9/_.?=&%-]*$/.test(landing) ? landing : null;
  const utm = [funnelTracking(data.utmSource, 'Campaign source'), funnelTracking(data.utmMedium, 'Campaign medium'),
    funnelTracking(data.utmCampaign, 'Campaign name')];

  await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'fit-check');
  const score = scoreFunnelLead({ visaType, permissionEnd, graduationDate, targetRole, phone });
  const service = recommendFunnelService(blocker, graduationDate);
  const leadId = crypto.randomUUID();
  const enquiryId = crypto.randomUUID();
  const createdAt = now();
  const summary = [
    'Fit check lead (score ' + score + ')',
    'Name: ' + name,
    'Country: ' + FUNNEL_COUNTRIES.get(country),
    'Permission (self-declared): ' + visaType,
    'Permission ends: ' + (permissionEnd || 'not given'),
    'Graduation: ' + (graduationDate || 'not given'),
    'Target role: ' + targetRole,
    'Biggest blocker: ' + FUNNEL_BLOCKERS.get(blocker),
    'Suggested service: ' + FUNNEL_SERVICES.get(service),
    phone ? 'Phone: ' + phone : '',
    utm[0] ? 'Source: ' + utm.filter(Boolean).join(' / ') : '',
  ].filter(Boolean).join('\n');
  const writes = [
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name)
      VALUES (?, ?, ?, ?, ?)`, enquiryId, email, summary, createdAt, name),
    stmt(env.DB, `INSERT INTO funnel_leads (id, enquiry_id, name, email, phone, country, visa_type, permission_end,
      graduation_date, target_role, blocker, recommended_service, score, consent_version, marketing_opt_in,
      utm_source, utm_medium, utm_campaign, landing_page, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    leadId, enquiryId, name, email, phone || null, country, visaType, permissionEnd, graduationDate, targetRole, blocker,
    service, score, FUNNEL_CONSENT_VERSION, data.marketingOptIn === true ? 1 : 0, ...utm, landingPage, createdAt, createdAt),
  ];
  if (bookingMailAddress(env)) writes.push(queueContactAcknowledgement(env.DB, enquiryId, createdAt));
  await batch(env.DB, writes);
  return json({ saved: true, leadId, score, recommendedService: service }, 201);
}

async function introCallSlots(request, env) {
  if (request.method !== 'GET') fail(405, 'Use GET to see open times.');
  const at = new Date();
  const days = introCallDays(at);
  const rows = await all(stmt(env.DB, `SELECT starts_at AS startsAt FROM intro_calls
    WHERE status IN ('booked', 'done') AND starts_at >= ? AND starts_at < ?`,
  dublinToUtc(days[0], 0, 0).toISOString(), dublinToUtc(days.at(-1), 23, 59).toISOString()));
  return json({ timeZone: INTRO_CALL_ZONE, durationMin: INTRO_CALL_MINUTES,
    days: introCallOpenSlots(at, new Set(rows.map((row) => row.startsAt))) });
}

async function bookIntroCall(request, env) {
  if (request.method !== 'POST') fail(405, 'Use POST to book a call.');
  if (request.headers.get('Origin') !== new URL(request.url).origin) fail(403, 'Open the booking page on GradHarbour.');
  const data = await readJson(request, 2048);
  if (data.website) return json({ booked: true, startsAt: String(data.startsAt ?? ''), durationMin: INTRO_CALL_MINUTES }, 201);
  const name = field(data.name, 'Your name', 100, true);
  if (name.length < 2) fail(422, 'Enter your name.');
  const email = cleanEmail(field(data.email, 'Email address', 254, true));
  if (!email) fail(422, 'Enter a valid email address.');
  const startsAt = field(data.startsAt, 'Call time', 30, true);
  const note = field(data.note, 'Note', 500);
  const leadInput = field(data.leadId, 'Fit check reference', 36);
  if (!isBookableIntroCall(startsAt)) fail(422, 'Pick one of the offered times (Monday to Friday, 10:00 to 18:00 Irish time).');
  if (data.consent !== true) fail(422, 'Tick the box so we can contact you about your call.');

  await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'intro-call');
  const at = now();
  if (await stmt(env.DB, "SELECT 1 FROM intro_calls WHERE email = ? AND status = 'booked' AND starts_at > ?", email, at).first()) {
    fail(409, 'You already have an intro call booked. Reply to your confirmation email to move it.');
  }
  const recent = await stmt(env.DB, 'SELECT COUNT(*) AS n FROM intro_calls WHERE created_at >= ?',
    new Date(Date.now() - 86400000).toISOString()).first();
  if (recent.n >= INTRO_CALL_DAILY_CAP) fail(429, 'Online booking is paused for today. Please email us and we will find a time.');
  // The fit check this booking came from. Without that reference: the person's newest fit check, else their newest CV check.
  const lead = (leadInput ? await stmt(env.DB, 'SELECT id FROM funnel_leads WHERE id = ? AND email = ?', leadInput, email).first() : null)
    || await stmt(env.DB, "SELECT id FROM funnel_leads WHERE email = ? ORDER BY source = 'fit-check' DESC, created_at DESC LIMIT 1", email).first();

  const callId = crypto.randomUUID();
  const enquiryId = crypto.randomUUID();
  const message = ['Intro call booked: ' + introCallLabel(startsAt) + ', 30 minutes', 'Name: ' + name,
    lead ? 'Fit check lead: ' + lead.id : 'No fit check on file', note ? 'Note: ' + note : ''].filter(Boolean).join('\n');
  const writes = [
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name)
      VALUES (?, ?, ?, ?, ?)`, enquiryId, email, message, at, name),
    stmt(env.DB, `INSERT INTO intro_calls (id, enquiry_id, lead_id, name, email, starts_at, duration_min, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, callId, enquiryId, lead?.id ?? null, name, email, startsAt, INTRO_CALL_MINUTES, at),
  ];
  if (lead) {
    writes.push(stmt(env.DB, `UPDATE funnel_leads SET status = 'call_booked', updated_at = ?
      WHERE id = ? AND status IN ('new', 'contacted')`, at, lead.id));
  }
  if (bookingMailAddress(env)) writes.push(queueIntroCallEmail(env.DB, enquiryId, at));
  try {
    await batch(env.DB, writes);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) fail(409, 'That time has just been taken. Please pick another time.');
    throw error;
  }
  return json({ booked: true, id: callId, reference: enquiryId, startsAt, durationMin: INTRO_CALL_MINUTES }, 201);
}

async function staffLeads(db, query) {
  const offset = Number(query.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) fail(422, 'Choose a valid lead page.');
  const size = 50;
  const rows = await all(stmt(db, `SELECT l.id, l.name, l.email, l.phone, l.country, l.visa_type AS visaType,
      l.permission_end AS permissionEnd, l.graduation_date AS graduationDate, l.target_role AS targetRole,
      l.blocker, l.recommended_service AS recommendedService, l.score, l.marketing_opt_in AS marketingOptIn,
      l.utm_source AS utmSource, l.utm_medium AS utmMedium, l.utm_campaign AS utmCampaign, l.landing_page AS landingPage,
      l.status, l.created_at AS createdAt, l.source, l.cv_score AS cvScore, l.quote_sent_at AS quoteSentAt,
      (SELECT starts_at FROM intro_calls c WHERE c.lead_id = l.id AND c.status = 'booked' ORDER BY starts_at LIMIT 1) AS callAt,
      (SELECT id || ' ' || status || ' ' || starts_at FROM intro_calls c WHERE c.lead_id = l.id ORDER BY starts_at DESC LIMIT 1) AS lastCall,
      (SELECT message FROM public_enquiries e WHERE e.id = l.enquiry_id AND l.source = 'cv-check') AS message
    FROM funnel_leads l ORDER BY l.created_at DESC, l.id LIMIT ? OFFSET ?`, size + 1, offset));
  // A CV check lead also gets the fix list the person asked us to email.
  const leads = rows.slice(0, size).map(({ message, ...lead }) => (lead.source === 'cv-check' ? { ...lead, fixes: cvFixes(message) } : lead));
  return json({ leads, nextOffset: rows.length > size ? offset + size : null });
}

async function changeLeadStatus(request, db, user, id) {
  const { status, previousStatus } = await readJson(request, 1024);
  if (!LEAD_STATES.has(status) || !LEAD_STATES.has(previousStatus)) fail(422, 'Choose a valid lead status.');
  const at = now();
  const [, , current] = await batch(db, [
    stmt(db, 'UPDATE funnel_leads SET status = ?, updated_at = ? WHERE id = ? AND status = ? AND status <> ?',
      status, at, id, previousStatus, status),
    auditStaff(db, user, LEAD_STATES.get(status), id, at, true),
    stmt(db, 'SELECT status FROM funnel_leads WHERE id = ?', id),
  ]);
  const saved = current.results?.[0];
  if (!saved) fail(404, 'This lead was removed.');
  if (saved.status !== status) fail(409, 'Another founder updated this lead. Refresh and try again.');
  return json(saved);
}
