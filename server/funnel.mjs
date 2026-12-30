// Fit check leads and instant intro-call booking.
// Leads and bookings also create a Website message, so they follow the existing
// staff workflow (new, replied, closed) and the existing booking mail queue.

const FUNNEL_CONSENT_VERSION = 'fit-check-v1';
const FUNNEL_COUNTRIES = new Map([['IE', 'Ireland']]);
// The fit check is for people in every country. funnel_leads.country can hold only IE or UK, so a person outside Ireland is saved with IE
// and this visa answer: read the country with funnelCountryName, never from the column alone (QA 23 Dec 2026, I10).
const FUNNEL_OUTSIDE = 'I live outside Ireland';
const FUNNEL_VISAS = new Map([
  ['IE', ['Stamp 2', 'Stamp 1G', 'Stamp 1', 'Stamp 4', 'EU/Irish/UK citizen', FUNNEL_OUTSIDE, 'Not sure']],
]);
const funnelCountryName = (country, visaType) => (visaType === FUNNEL_OUTSIDE ? 'Outside Ireland' : FUNNEL_COUNTRIES.get(country) || country);
const FUNNEL_BLOCKERS = new Map([
  ['no_replies', 'I apply and hear nothing back'],
  ['sponsorship', 'I am not sure which employers can sponsor'],
  ['resume', 'My CV is not getting through'],
  ['no_time', 'No time to search and apply'],
  ['other', 'Something else'],
]);
// The fit check suggests Application Support or the LinkedIn profile. The other names stay for the leads that were given them.
const FUNNEL_SERVICES = new Map(['application-support', 'linkedin', 'cv', 'career-launch-package'].map((key) => [key, serviceNameFor(key)]));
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
  if (blocker === 'other' && grad !== null && grad > 6) return 'linkedin';
  return 'application-support';
}

// Intro-call slots: 30 minutes, Monday to Friday 10:00-18:00 Europe/Dublin, next 14 weekdays.
const INTRO_CALL_ZONE = 'Europe/Dublin';
const INTRO_CALL_MINUTES = 30;
const INTRO_CALL_WEEKDAYS = 14;
const INTRO_CALL_NOTICE_MINUTES = 120;
const INTRO_CALL_DAILY_CAP = 24;
// The booking hours when the owner has not changed them in Operations > Settings (crm.mjs keeps the owner's choice).
// days: 0 is Sunday. noticeHours: the least time between booking and the call. bookableDays: how many open days are offered.
// buffer: minutes kept free between calls, so slots start every (minutes + buffer) minutes.
const INTRO_CALL_DEFAULTS = Object.freeze({ days: Object.freeze([1, 2, 3, 4, 5]), start: '10:00', end: '18:00', minutes: INTRO_CALL_MINUTES,
  noticeHours: INTRO_CALL_NOTICE_MINUTES / 60, bookableDays: INTRO_CALL_WEEKDAYS, blocked: Object.freeze([]), dailyCap: INTRO_CALL_DAILY_CAP, buffer: 0 });
const INTRO_CALL_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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

const introCallClock = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));

// Busy times are [start, end] pairs in milliseconds: other bookings and, when the Gmail bridge sends them, the company
// calendar. A slot is offered only when it overlaps none of them.
function introCallOverlaps(busy, start, end) {
  return busy.some(([from, to]) => from < end && to > start);
}

// Irish public holidays as YYYY-MM-DD: New Year's Day, St Brigid's Day (the first Monday in February, or 1 February
// when that is a Friday), St Patrick's Day, Easter Monday, the first Mondays of May, June and August, the last Monday
// of October, Christmas Day and St Stephen's Day. When one of the fixed dates falls on a weekend, the next weekday that
// is not already a holiday is closed too, as banks do. Calls and 1-on-1 sessions are never offered on these days,
// whatever the booking settings say; the owner's own blocked dates (Operations > Settings) come on top.
const irishHolidayYears = new Map();
function irishPublicHolidays(year) {
  if (irishHolidayYears.has(year)) return irishHolidayYears.get(year);
  const iso = (month, day) => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  const weekday = (month, day) => new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const firstMonday = (month) => 1 + (8 - weekday(month, 1)) % 7;
  const lastMonday = (month) => { const last = new Date(Date.UTC(year, month, 0)).getUTCDate(); return last - (weekday(month, last) + 6) % 7; };
  // Easter Sunday (anonymous Gregorian algorithm); Easter Monday is the day after.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const easterMonth = Math.floor((h + l - 7 * m + 114) / 31), easterDay = (h + l - 7 * m + 114) % 31 + 1;
  const days = new Set([
    iso(2, weekday(2, 1) === 5 ? 1 : firstMonday(2)), iso(easterMonth, easterDay + 1),
    iso(5, firstMonday(5)), iso(6, firstMonday(6)), iso(8, firstMonday(8)), iso(10, lastMonday(10)),
  ]);
  for (const [month, day] of [[1, 1], [3, 17], [12, 25], [12, 26]]) {
    days.add(iso(month, day));
    if (weekday(month, day) % 6 !== 0) continue;
    let next = day + 1;
    while (weekday(month, next) % 6 === 0 || days.has(iso(month, next))) next++;
    days.add(iso(month, next));
  }
  irishHolidayYears.set(year, days);
  return days;
}

// A day with no calls: the owner's blocked dates and the Irish public holidays.
function introCallClosed(day, config) {
  return config.blocked.includes(day) || irishPublicHolidays(Number(day.slice(0, 4))).has(day);
}

function introCallSlotsForDay(day, config = INTRO_CALL_DEFAULTS) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return [];
  if (!config.days.includes(date.getUTCDay()) || introCallClosed(day, config)) return [];
  const slots = [];
  for (let minute = introCallClock(config.start); minute + config.minutes <= introCallClock(config.end); minute += config.minutes + (config.buffer || 0)) {
    slots.push(dublinToUtc(day, Math.floor(minute / 60), minute % 60));
  }
  return slots;
}

function introCallDays(at = new Date(), config = INTRO_CALL_DEFAULTS) {
  const days = [];
  const [y, m, d] = dublinDay(at).split('-').map(Number);
  for (let offset = 0; days.length < config.bookableDays && offset < 120; offset++) {
    const day = new Date(Date.UTC(y, m - 1, d + offset));
    const text = day.toISOString().slice(0, 10);
    if (config.days.includes(day.getUTCDay()) && !introCallClosed(text, config)) days.push(text);
  }
  return days;
}

function introCallOpenSlots(at = new Date(), taken = new Set(), config = INTRO_CALL_DEFAULTS, busy = []) {
  const earliest = at.getTime() + config.noticeHours * 3600000;
  return introCallDays(at, config).map((day) => ({
    date: day,
    slots: introCallSlotsForDay(day, config).filter((slot) => slot.getTime() >= earliest && !taken.has(slot.toISOString())
      && !introCallOverlaps(busy, slot.getTime(), slot.getTime() + config.minutes * 60000))
      .map((slot) => {
        const p = dublinParts(slot);
        return { startsAt: slot.toISOString(), time: String(p.hour).padStart(2, '0') + ':' + String(p.minute).padStart(2, '0') };
      }),
  }));
}

function isBookableIntroCall(startsAt, at = new Date(), config = INTRO_CALL_DEFAULTS, busy = []) {
  const slot = new Date(startsAt);
  if (Number.isNaN(slot.getTime()) || slot.toISOString() !== startsAt) return false;
  if (slot.getTime() < at.getTime() + config.noticeHours * 3600000) return false;
  const day = dublinDay(slot);
  return introCallDays(at, config).includes(day) && introCallSlotsForDay(day, config).some((item) => item.getTime() === slot.getTime())
    && !introCallOverlaps(busy, slot.getTime(), slot.getTime() + config.minutes * 60000);
}

// "Monday to Friday, 10:00 to 18:00 Irish time" for the booking page and its messages.
function introCallHours(config = INTRO_CALL_DEFAULTS) {
  const days = [...config.days].sort((a, b) => a - b);
  const run = days.length > 2 && days.every((day, i) => i === 0 || day === days[i - 1] + 1);
  const names = days.map((day) => INTRO_CALL_DAY_NAMES[day]);
  const when = days.length === 7 ? 'Every day' : run ? names[0] + ' to ' + names.at(-1)
    : names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0];
  return when + ', ' + config.start + ' to ' + config.end + ' Irish time';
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
  const data = await readJson(request, 6144);
  if (data.website) {
    await crmCountBlocked(env.DB, 'bot');
    return json({ saved: true, leadId: null }, 201);
  }
  const name = field(data.name, 'Your name', 100, true);
  if (name.length < 2) fail(422, 'Enter your name.');
  const email = cleanEmail(field(data.email, 'Email address', 254, true));
  if (!email) fail(422, 'Enter a valid email address.');
  const phone = field(data.phone, 'Phone number', 30);
  if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) fail(422, 'Enter a valid phone number or leave it blank.');
  const country = field(data.country || 'IE', 'Country', 2, true);
  if (!FUNNEL_COUNTRIES.has(country)) fail(422, 'Reload the page and try again.');
  const visaType = field(data.visaType, 'Visa or permission', 40, true);
  if (!FUNNEL_VISAS.get(country).includes(visaType)) fail(422, 'Choose a listed visa or permission option.');
  // Someone outside Ireland has no Irish permission: a date typed before they changed their answer is not kept.
  const permissionEnd = visaType === FUNNEL_OUTSIDE ? null : funnelDate(data.permissionEnd, 'Permission end date');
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

  // The page sends one submission reference per fit check and keeps it until the answers are saved. A retry after a
  // lost response, or a second click, gets the saved result back: one lead, one enquiry, one receipt and one alert.
  // Changed answers make a new submission. The ids come from the reference and the answers (enquiryIdFor, public.mjs).
  const requestId = field(data.requestId, 'Submission reference', 32);
  if (requestId && !/^[0-9a-f]{32}$/.test(requestId)) fail(422, 'Reload the page and try again.');
  const answered = JSON.stringify([name, phone, country, visaType, permissionEnd, graduationDate, targetRole, blocker]);
  const leadId = requestId ? await enquiryIdFor(requestId, 'fit-check-lead', email, answered) : crypto.randomUUID();
  const enquiryId = requestId ? await enquiryIdFor(requestId, 'fit-check', email, answered) : crypto.randomUUID();
  if (requestId) {
    const saved = await stmt(env.DB, 'SELECT id, score, recommended_service AS service FROM funnel_leads WHERE id = ?', leadId).first();
    if (saved) return json({ saved: true, leadId: saved.id, score: saved.score, recommendedService: saved.service }, 201);
  }
  const screen = await crmScreen(env, { data, email, name, text: targetRole });
  await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'fit-check');
  const score = scoreFunnelLead({ visaType, permissionEnd, graduationDate, targetRole, phone });
  const service = recommendFunnelService(blocker, graduationDate);
  const createdAt = now();
  const summary = [
    'Fit check lead (score ' + score + ')',
    'Name: ' + name,
    'Country: ' + funnelCountryName(country, visaType),
    'Permission (self-declared): ' + visaType,
    visaType === FUNNEL_OUTSIDE ? '' : 'Permission ends: ' + (permissionEnd || 'not given'),
    'Graduation: ' + (graduationDate || 'not given'),
    'Target role: ' + targetRole,
    'Biggest blocker: ' + FUNNEL_BLOCKERS.get(blocker),
    'Suggested service: ' + FUNNEL_SERVICES.get(service),
    phone ? 'Phone: ' + phone : '',
    utm[0] ? 'Source: ' + utm.filter(Boolean).join(' / ') : '',
  ].filter(Boolean).join('\n');
  const writes = [
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name, spam_status, spam_reasons, source, source_detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, enquiryId, email, summary, createdAt, name, screen.spamStatus, screen.spamReasons,
    screen.source, screen.sourceDetail),
    stmt(env.DB, `INSERT INTO funnel_leads (id, enquiry_id, name, email, phone, country, visa_type, permission_end,
      graduation_date, target_role, blocker, recommended_service, score, consent_version, marketing_opt_in,
      utm_source, utm_medium, utm_campaign, landing_page, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    leadId, enquiryId, name, email, phone || null, country, visaType, permissionEnd, graduationDate, targetRole, blocker,
    service, score, FUNNEL_CONSENT_VERSION, data.marketingOptIn === true ? 1 : 0, ...utm, landingPage, createdAt, createdAt),
  ];
  const receipt = await formReceipt(env, enquiryId, email, createdAt, screen.spamStatus);
  if (receipt) writes.push(receipt);
  const alert = await crmAlertJob(env, 'fit-check', enquiryId, createdAt, screen.spamStatus);
  if (alert) writes.push(alert);
  await batch(env.DB, writes);
  return json({ saved: true, leadId, score, recommendedService: service }, 201);
}

// Online booking pauses after dailyCap calls booked in the last 24 hours. A cancelled call does not count, so booking and
// cancelling cannot pause it for everyone (QA 17 Dec 2026, H6).
async function introCallCapReached(env, config) {
  const recent = await stmt(env.DB, "SELECT COUNT(*) AS n FROM intro_calls WHERE created_at >= ? AND status <> 'cancelled'",
    new Date(Date.now() - 86400000).toISOString()).first();
  return recent.n >= config.dailyCap;
}

async function introCallSlots(request, env) {
  if (request.method !== 'GET') fail(405, 'Use GET to see open times.');
  const at = new Date();
  const config = await crmBookingConfig(env);
  // While online booking is paused the page offers no times and says so (paused: true), instead of a time that is refused.
  if (await introCallCapReached(env, config)) {
    return json({ timeZone: INTRO_CALL_ZONE, durationMin: config.minutes, hours: introCallHours(config), ...await crmBookingPromise(env, config),
      paused: true, days: [] });
  }
  const days = introCallDays(at, config);
  const busy = days.length ? await crmBusy(env, config, at.getTime(), dublinToUtc(crmNextDay(days.at(-1)), 0, 0).getTime()) : [];
  return json({ timeZone: INTRO_CALL_ZONE, durationMin: config.minutes, hours: introCallHours(config), ...await crmBookingPromise(env, config),
    days: introCallOpenSlots(at, new Set(), config, busy) });
}

async function bookIntroCall(request, env) {
  if (request.method !== 'POST') fail(405, 'Use POST to book a call.');
  if (request.headers.get('Origin') !== new URL(request.url).origin) fail(403, 'Open the booking page on GradHarbour.');
  const data = await readJson(request, 4096);
  if (data.website) {
    await crmCountBlocked(env.DB, 'bot');
    return json({ booked: true, startsAt: String(data.startsAt ?? ''), durationMin: INTRO_CALL_MINUTES }, 201);
  }
  const name = field(data.name, 'Your name', 100, true);
  if (name.length < 2) fail(422, 'Enter your name.');
  const email = cleanEmail(field(data.email, 'Email address', 254, true));
  if (!email) fail(422, 'Enter a valid email address.');
  const startsAt = field(data.startsAt, 'Call time', 30, true);
  const note = field(data.note, 'Note', 500);
  const leadInput = field(data.leadId, 'Fit check reference', 36);
  const phone = field(data.phone, 'Phone or WhatsApp number', 30);
  if (phone && !/^\+?[0-9 ()-]{7,30}$/.test(phone)) fail(422, 'Enter a valid phone number or leave it blank.');
  const config = await crmBookingConfig(env);
  // One reference per booking attempt, kept by the page until the booking is confirmed. A retry after a lost response
  // or a double click gets the booking back (with its private link) instead of "already booked" or "time taken".
  const requestId = field(data.requestId, 'Booking reference', 32);
  if (requestId && !/^[0-9a-f]{32}$/.test(requestId)) fail(422, 'Reload the page and try again.');
  const callId = requestId ? await enquiryIdFor(requestId, 'intro-call', email, startsAt) : crypto.randomUUID();
  const enquiryId = requestId ? await enquiryIdFor(requestId, 'intro-call-enquiry', email, startsAt) : crypto.randomUUID();
  if (requestId) {
    const earlier = await crmBookedReply(env, config, callId);
    if (earlier) return earlier;
  }
  if (!isBookableIntroCall(startsAt, new Date(), config)) fail(422, 'Pick one of the offered times (' + introCallHours(config) + ').');
  if (data.consent !== true) fail(422, 'Tick the box so we can contact you about your call.');
  // Spam is refused here, because a booking takes a real place in the calendar (crm.mjs).
  const screen = await crmScreen(env, { data, email, name, text: note });
  if (screen.spamStatus === 'spam') {
    await crmCountBlocked(env.DB, 'bot');
    fail(422, 'We could not book this call online. Please email ' + crmSite(env).email + ' and we will find a time.');
  }

  await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'intro-call');
  const at = now();
  if (await stmt(env.DB, "SELECT 1 FROM intro_calls WHERE email = ? AND status = 'booked' AND starts_at > ?", email, at).first()) {
    // The other copy of this same booking may have just been saved.
    const same = requestId ? await crmBookedReply(env, config, callId) : null;
    if (same) return same;
    fail(409, 'You already have an intro call booked. Use the private link from your booking to move or cancel it, or contact us.');
  }
  if (await introCallCapReached(env, config)) fail(429, 'Online booking is paused for now. Please email us and we will find a time.');
  const start = Date.parse(startsAt);
  if (introCallOverlaps(await crmBusy(env, config, start, start + config.minutes * 60000), start, start + config.minutes * 60000)) {
    fail(409, 'That time has just been taken. Please pick another time.');
  }
  // The fit check this booking came from. Without that reference: the person's newest fit check, else their newest CV check.
  const lead = (leadInput ? await stmt(env.DB, 'SELECT id FROM funnel_leads WHERE id = ? AND email = ?', leadInput, email).first() : null)
    || await stmt(env.DB, "SELECT id FROM funnel_leads WHERE email = ? ORDER BY source = 'fit-check' DESC, created_at DESC LIMIT 1", email).first();

  const promise = await crmBookingPromise(env, config);
  const message = ['Intro call booked: ' + introCallLabel(startsAt) + ', ' + config.minutes + ' minutes', 'Name: ' + name,
    lead ? 'Fit check lead: ' + lead.id : 'No fit check on file', note ? 'Note: ' + note : ''].filter(Boolean).join('\n');
  const writes = [
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name, spam_status, spam_reasons, source, source_detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, enquiryId, email, message, at, name, screen.spamStatus, screen.spamReasons, screen.source, screen.sourceDetail),
    stmt(env.DB, `INSERT INTO intro_calls (id, enquiry_id, lead_id, name, email, starts_at, duration_min, created_at, phone)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, callId, enquiryId, lead?.id ?? null, name, email, startsAt, config.minutes, at, phone || null),
  ];
  if (lead) {
    writes.push(stmt(env.DB, `UPDATE funnel_leads SET status = 'call_booked', updated_at = ?
      WHERE id = ? AND status IN ('new', 'contacted')`, at, lead.id));
  }
  const confirmation = await bookingConfirmationMail(env, enquiryId, at, 'intro-call');
  if (confirmation) writes.push(confirmation);
  const alert = await crmAlertJob(env, 'intro-call', enquiryId, at, screen.spamStatus);
  if (alert) writes.push(alert);
  writes.push(...await crmBookingJobs(env, callId, startsAt, at));
  try {
    await batch(env.DB, writes);
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) {
      // Two copies of one booking at the same moment: the first saved it, so answer with that booking.
      const same = requestId ? await crmBookedReply(env, config, callId) : null;
      if (same) return same;
      fail(409, 'That time has just been taken. Please pick another time.');
    }
    throw error;
  }
  const manage = await crmManageUrl(env, { id: callId, createdAt: at }, crmSite(env));
  return json({ booked: true, id: callId, reference: enquiryId, startsAt, durationMin: config.minutes, ...promise,
    ...(manage ? { manage } : {}) }, 201);
}

async function staffLeads(db, query) {
  const offset = Number(query.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) fail(422, 'Choose a valid lead page.');
  const size = 50;
  const range = crmRange(query);
  const rows = await all(stmt(db, `SELECT l.id, l.name, l.email, l.phone, l.country, l.visa_type AS visaType,
      l.permission_end AS permissionEnd, l.graduation_date AS graduationDate, l.target_role AS targetRole,
      l.blocker, l.recommended_service AS recommendedService, l.score, l.marketing_opt_in AS marketingOptIn,
      l.utm_source AS utmSource, l.utm_medium AS utmMedium, l.utm_campaign AS utmCampaign, l.landing_page AS landingPage,
      l.status, l.created_at AS createdAt, l.source, l.cv_score AS cvScore, l.quote_sent_at AS quoteSentAt,
      (SELECT starts_at FROM intro_calls c WHERE c.lead_id = l.id AND c.status = 'booked' AND c.shelf IS NULL ORDER BY starts_at LIMIT 1) AS callAt,
      (SELECT id || ' ' || status || ' ' || starts_at FROM intro_calls c WHERE c.lead_id = l.id AND c.shelf IS NULL ORDER BY starts_at DESC LIMIT 1) AS lastCall,
      (SELECT message FROM public_enquiries e WHERE e.id = l.enquiry_id AND l.source = 'cv-check') AS message,
      (SELECT json_object('id', t.id, 'title', t.title, 'dueOn', t.due_on, 'assignee', COALESCE(t.assignee_email, ${crmTaskLead('t.')})) FROM staff_tasks t
        WHERE t.contact_email = l.email AND t.status <> 'done' AND t.shelf IS NULL ORDER BY t.due_on IS NULL, t.due_on, t.created_at LIMIT 1) AS nextTask
    FROM funnel_leads l WHERE l.shelf IS NULL AND NOT EXISTS (SELECT 1 FROM public_enquiries s WHERE s.id = l.enquiry_id AND s.spam_status = 'spam')
      AND (? IS NULL OR l.created_at >= ?) AND (? IS NULL OR l.created_at < ?)
    ORDER BY l.created_at DESC, l.id LIMIT ? OFFSET ?`, range.start, range.start, range.end, range.end, size + 1, offset));
  // A CV check lead also gets the fix list the person asked us to email.
  // nextTask: the lead's next open task. Every live lead should have a next step (Operations > Pipeline).
  const leads = rows.slice(0, size).map(({ message, nextTask, ...lead }) => ({ ...lead, suggestedService: FUNNEL_SERVICES.get(lead.recommendedService) || null, nextTask: nextTask ? JSON.parse(nextTask) : null,
    ...(lead.source === 'cv-check' ? { fixes: cvFixes(message) } : {}) }));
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
  if (saved.status !== status) fail(409, 'Someone else changed this lead a moment ago. The board now shows where it is.');
  return json(saved);
}
