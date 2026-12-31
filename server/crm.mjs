// Operations CRM (docs/CRM.md): owner settings, the date filter, where each lead came from, spam and fake-email checks
// on website forms, new-form alerts, a person's history, and the job queue that the company Gmail bridge
// (docs/crm-bridge.gs) works through: emails, Google Calendar events with Meet links, busy times and the Google Sheet.

// Website forms by the type the Messages view shows (enquiryDetails in form-details.mjs returns the same keys).
const CRM_FORMS = new Map([
  ['message', 'Contact message'], ['session-request', 'Session request'], ['fit-check', 'Fit check'],
  ['cv-check', 'CV check'], ['intro-call', 'Intro call'], ['session', '1-on-1 session'],
]);
// The same type in SQL, for a public_enquiries row named e.
const CRM_FORM_KIND = `(CASE
  WHEN EXISTS (SELECT 1 FROM intro_calls k WHERE k.enquiry_id = e.id AND k.kind = 'session') THEN 'session'
  WHEN EXISTS (SELECT 1 FROM intro_calls k WHERE k.enquiry_id = e.id) THEN 'intro-call'
  WHEN EXISTS (SELECT 1 FROM funnel_leads k WHERE k.enquiry_id = e.id AND k.source = 'cv-check') THEN 'cv-check'
  WHEN EXISTS (SELECT 1 FROM funnel_leads k WHERE k.enquiry_id = e.id) THEN 'fit-check'
  WHEN e.message LIKE ('${FORM_SESSION_TITLE}' || char(10, 10) || '%') THEN 'session-request'
  ELSE 'message' END)`;
// One website message with its form's own answers, for a public_enquiries row named e (Messages, alerts, exports).
const CRM_ENQUIRY_FIELDS = `e.id, e.reply_email AS email, e.message, e.created_at AS createdAt, e.workflow_status AS status,
  e.replied_by AS repliedBy, e.replied_at AS repliedAt, e.customer_name AS name, e.spam_status AS spamStatus,
  e.spam_reasons AS spamReasons, e.source, e.source_detail AS sourceDetail, e.gmail_thread AS gmailThread,
  (SELECT json_object('source', l.source, 'phone', l.phone, 'country', l.country, 'visaType', l.visa_type, 'permissionEnd', l.permission_end,
    'graduationDate', l.graduation_date, 'targetRole', l.target_role, 'blocker', l.blocker, 'service', l.recommended_service, 'score', l.score,
    'cvScore', l.cv_score, 'marketingOptIn', l.marketing_opt_in, 'utmSource', l.utm_source, 'utmMedium', l.utm_medium, 'utmCampaign', l.utm_campaign)
    FROM funnel_leads l WHERE l.enquiry_id = e.id LIMIT 1) AS leadJson,
  (SELECT json_object('id', c.id, 'kind', c.kind, 'startsAt', c.starts_at, 'minutes', c.duration_min, 'status', c.status, 'phone', c.phone,
    'meetUrl', c.meet_url, 'leadScore', f.score, 'leadRole', f.target_role)
    FROM intro_calls c LEFT JOIN funnel_leads f ON f.id = ${FORM_BOOKING_FIT_CHECK} WHERE c.enquiry_id = e.id LIMIT 1) AS callJson`;

// ---------- Owner settings (Operations > Settings) ----------
const CRM_SETTING_KEYS = ['alerts', 'booking', 'support', 'tasks', 'channels', 'sheet', 'templates', 'spend'];
const CRM_DEFAULTS = {
  // New form alerts go to these people (empty: the owners) from the company Gmail.
  alerts: { enabled: true, recipients: [], forms: Object.fromEntries([...CRM_FORMS.keys()].map((form) => [form, true])), suspect: true, dailyCap: 40 },
  // When people can book a call. These defaults are the booking hours the site always had.
  booking: { ...INTRO_CALL_DEFAULTS, calendar: true, reminders: true, busy: true },
  // When a person answers messages (Irish time, one row per open day, 0 is Sunday; closed on Irish public holidays) and the
  // reply promise on the site. They fill {support_hours} and {reply_time} in the knowledge library.
  support: { hours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '10:00', end: '18:00' })), replyTime: 'within two working days' },
  tasks: { assignMail: false }, // what is due comes in the morning email (team-work.mjs)
  channels: { linkedin: '', facebook: '', instagram: '', youtube: '', x: '' },
  sheet: { enabled: false },
  // ApplyJet autopilot (applydesk-autopilot.mjs): who is the owner of the queue, whether the team may decide for customers who gave the
  // standing OK, and how many customers one cloud run works on at once (1 to 8). accountAccessLive: the new
  // wording for the customer's consent to use their LinkedIn or Indeed account is public (details-checklist.mjs).
  applydesk: { owner: null, accountAccessLive: false, parallel: 4 },
  // AI spend caps and the founder digest (founder-ops.mjs, audit items 89 and 90): the most WhatsApp AI answers and the most
  // customer runs the cloud run may start each Irish day (0 stops them), and whether the owners get the daily digest and the
  // Monday report by email.
  spend: { whatsappAi: 100, cloudRuns: 50, digest: true },
  // Reply templates for Gmail and WhatsApp (Operations > Settings). {first_name}, {name}, {email} (in an email only),
  // {booking_link}, {fit_check_link}, {site} and the social pages ({linkedin}, {facebook}, {instagram}, {youtube}, {x}) are
  // filled in when a teammate uses one.
  templates: { items: [
    { id: 'reply', name: 'Reply to a message', channel: 'email', subject: 'Your message to GradHarbour',
      body: 'Hi {first_name},\n\nThanks for getting in touch with GradHarbour.\n\n\n\nIf it helps to talk it through, you can book a short intro call here: {booking_link}\n\nBest wishes,\nGradHarbour' },
    { id: 'book-call', name: 'Invite to book a call', channel: 'email', subject: 'Pick a time to talk',
      body: 'Hi {first_name},\n\nThanks for your interest in GradHarbour. The easiest next step is a short intro call on Google Meet. Pick a time that suits you here: {booking_link}\n\nYou get a confirmation email as soon as you book.\n\nBest wishes,\nGradHarbour' },
    { id: 'fit-check', name: 'Fit check follow-up', channel: 'email', subject: 'Your GradHarbour fit check',
      body: 'Hi {first_name},\n\nThanks for doing the GradHarbour fit check. We would be glad to go through your results with you on a short call: {booking_link}\n\nBest wishes,\nGradHarbour' },
    { id: 'whatsapp-hello', name: 'WhatsApp hello', channel: 'whatsapp', subject: '',
      body: 'Hi {first_name}, this is GradHarbour. Thanks for getting in touch through our website. When suits you for a quick chat? You can also pick a call time here: {booking_link}' },
  ] },
};
// A WhatsApp template is filled for a chat, which is a name and a number. {email} left a gap in the message a teammate sends, so it is
// refused when the template is saved, here and in the knowledge library (QA 23 Dec 2026, E12).
const WHATSAPP_NO_EMAIL = 'A WhatsApp chat has no email address.';
const CRM_SOCIAL_NAMES = { linkedin: 'LinkedIn', facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', x: 'X' };
const CRM_SOCIAL_HOSTS = { linkedin: /(^|\.)linkedin\.com$/, facebook: /(^|\.)facebook\.com$/, instagram: /(^|\.)instagram\.com$/,
  youtube: /(^|\.)(youtube\.com|youtu\.be)$/, x: /(^|\.)(x\.com|twitter\.com)$/ };

async function crmSetting(db, key) {
  let value = null;
  try {
    value = (await stmt(db, 'SELECT value FROM crm_settings WHERE key = ?', key).first())?.value ?? null;
  } catch (error) {
    console.warn('CRM: settings not read', { key, error: error?.name || 'Error' });
  }
  return crmSettingOf(key, value);
}

// The saved text of a setting (null: never saved) over its defaults.
function crmSettingOf(key, value) {
  const base = CRM_DEFAULTS[key] || {};
  let saved = {};
  try {
    saved = value ? JSON.parse(value) : {};
  } catch (error) {
    console.warn('CRM: settings not read', { key, error: error?.name || 'Error' });
  }
  const merged = { ...base, ...(saved && typeof saved === 'object' ? saved : {}) };
  if (base.forms) merged.forms = { ...base.forms, ...(saved?.forms || {}) };
  return merged;
}

// Owners and active teammates: the only people alerts and tasks can go to.
async function crmTeam(env) {
  const rows = await all(stmt(env.DB, 'SELECT email, enabled, role, access FROM booking_access'));
  const off = new Set(rows.filter((row) => row.enabled !== 1).map((row) => row.email));
  const people = [...ownerEmails(env).map((email) => ({ email, role: 'owner' })),
    ...rows.filter((row) => row.enabled === 1 && staffLevel(row)).map((row) => ({ email: row.email, role: staffLevel(row) })),
    ...legacyBookingAccounts(env).filter((email) => !off.has(email)).map((email) => ({ email, role: 'bookings' }))];
  const seen = new Set();
  return people.filter((person) => {
    if (!person.email || seen.has(person.email) || isRetiredOperator(env, person.email)) return false;
    seen.add(person.email);
    return true;
  });
}

// The addresses whose accounts are not customers: the team's, and our own mailbox.
async function teamAccounts(env) {
  return new Set([...(await crmTeam(env)).map((person) => person.email), COMPANY_EMAIL_DEFAULT, cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL)].filter(Boolean));
}

function crmCleanSetting(key, value, team) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(422, 'Send the settings as an object.');
  const on = (input, label) => {
    if (typeof input !== 'boolean') fail(422, `${label} must be on or off.`);
    return input;
  };
  const whole = (input, label, min, max) => {
    if (!Number.isSafeInteger(input) || input < min || input > max) fail(422, `${label} must be a whole number from ${min} to ${max}.`);
    return input;
  };
  const clock = (input, label) => {
    if (typeof input !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input)) fail(422, `${label} must be a time like 09:30.`);
    return input;
  };
  if (key === 'alerts') {
    const allowed = new Set(team.map((person) => person.email));
    if (!Array.isArray(value.recipients) || value.recipients.length > 10) fail(422, 'Choose up to 10 people for alerts.');
    const recipients = [...new Set(value.recipients.map((email) => cleanEmail(email)))];
    if (recipients.some((email) => !email || !allowed.has(email))) fail(422, 'Alerts can go only to owners and team members.');
    const forms = {};
    for (const [form, label] of CRM_FORMS) forms[form] = on(value.forms?.[form] ?? true, label + ' alerts');
    return { enabled: on(value.enabled, 'Alerts'), recipients, forms, suspect: on(value.suspect, 'Alerts for possible spam'),
      dailyCap: whole(value.dailyCap, 'Daily alert limit', 1, 80) };
  }
  if (key === 'booking') {
    const days = value.days;
    if (!Array.isArray(days) || !days.length || days.some((day) => !Number.isSafeInteger(day) || day < 0 || day > 6) || new Set(days).size !== days.length) {
      fail(422, 'Choose the days people can book.');
    }
    const start = clock(value.start, 'First call time');
    const end = clock(value.end, 'End of the last call');
    if (![15, 20, 30, 45, 60].includes(value.minutes)) fail(422, 'Choose a call length of 15, 20, 30, 45 or 60 minutes.');
    const buffer = value.buffer ?? 0;
    if (![0, 5, 10, 15, 30].includes(buffer)) fail(422, 'Choose a break of 0, 5, 10, 15 or 30 minutes between calls.');
    if (introCallClock(start) < 360 || introCallClock(end) > 1320) fail(422, 'Calls can be booked between 06:00 and 22:00.');
    // An end before the start says so (QA 17 Dec H14), rather than that the day is too short.
    if (introCallClock(end) <= introCallClock(start)) fail(422, 'The last call must end after the first call starts.');
    if (introCallClock(end) - introCallClock(start) < value.minutes) fail(422, 'The day must be long enough for at least one call.');
    if (!Array.isArray(value.blocked) || value.blocked.length > 120) fail(422, 'List up to 120 blocked dates.');
    const blocked = [...new Set(value.blocked.map((day) => crmDay(day, 'Blocked date')))].sort();
    return { days: [...days].sort((a, b) => a - b), start, end, minutes: value.minutes, buffer, noticeHours: whole(value.noticeHours, 'Notice', 0, 168),
      bookableDays: whole(value.bookableDays, 'Bookable days', 1, 60), blocked, dailyCap: whole(value.dailyCap, 'Most new bookings in 24 hours', 1, 200),
      calendar: on(value.calendar, 'Google Calendar events'), reminders: on(value.reminders, 'Reminder emails'), busy: on(value.busy, 'Busy times') };
  }
  if (key === 'spend') {
    return { whatsappAi: whole(value.whatsappAi, 'WhatsApp AI answers a day', 0, SPEND_MAX.whatsappAi),
      cloudRuns: whole(value.cloudRuns, 'Cloud runs a day', 0, SPEND_MAX.cloudRuns), digest: on(value.digest, 'The daily digest email') };
  }
  if (key === 'support') {
    if (!Array.isArray(value.hours) || !value.hours.length || value.hours.length > 7) fail(422, 'Choose the days the team answers messages.');
    const hours = value.hours.map((row) => {
      const day = whole(row?.day, 'Day', 0, 6);
      const start = clock(row.start, 'Start of support hours');
      const end = clock(row.end, 'End of support hours');
      if (introCallClock(end) <= introCallClock(start)) fail(422, 'Support hours must end after they start.');
      return { day, start, end };
    }).sort((a, b) => (a.day + 6) % 7 - (b.day + 6) % 7);
    if (new Set(hours.map((row) => row.day)).size !== hours.length) fail(422, 'List each day once.');
    // Customers read this in the middle of a sentence ("We reply by email within one working day"), so it is plain words.
    const replyTime = field(value.replyTime, 'Reply time', 60, true);
    if (!/^[\p{L}\d][\p{L}\d ,'-]*$/u.test(replyTime) || copyProblems(replyTime, 'whatsapp').length) fail(422, 'Write the reply time in plain words, like "within one working day".');
    return { hours, replyTime };
  }
  if (key === 'tasks') return { assignMail: on(value.assignMail, 'Task emails') };
  if (key === 'sheet') return { enabled: on(value.enabled, 'Google Sheet') };
  if (key === 'channels') {
    const links = {};
    for (const [channel, host] of Object.entries(CRM_SOCIAL_HOSTS)) {
      const link = httpsUrl(value[channel] ?? '', CRM_SOCIAL_NAMES[channel] + ' link');
      if (link && !host.test(new URL(link).hostname)) fail(422, `Use a ${CRM_SOCIAL_NAMES[channel]} address for the ${CRM_SOCIAL_NAMES[channel]} link.`);
      links[channel] = link;
    }
    return links;
  }
  if (key === 'templates') {
    if (!Array.isArray(value.items) || value.items.length > 20) fail(422, 'Keep up to 20 reply templates.');
    const seen = new Set();
    const items = value.items.map((item) => {
      if (!item || typeof item !== 'object') fail(422, 'Each template needs a name and text.');
      if (!['email', 'whatsapp'].includes(item.channel)) fail(422, 'Choose email or WhatsApp for each template.');
      const id = typeof item.id === 'string' && /^[a-z0-9-]{1,40}$/.test(item.id) && !seen.has(item.id) ? item.id : crypto.randomUUID();
      seen.add(id);
      const clean = { id, name: field(item.name, 'Template name', 60, true), channel: item.channel,
        subject: item.channel === 'email' ? field(item.subject, 'Email subject', 150) : '', body: field(item.body, 'Template text', 2000, true) };
      if (clean.channel === 'whatsapp' && clean.body.includes('{email}')) fail(422, WHATSAPP_NO_EMAIL + ' Take {email} out of "' + clean.name + '".');
      return clean;
    });
    if (JSON.stringify(items).length > 19000) fail(422, 'The templates are too long all together. Shorten some of them.');
    return { items };
  }
  fail(422, 'Choose a listed setting.');
}

async function crmSettingsView(env) {
  const db = env.DB;
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const [team, stored, jobs, problems] = await Promise.all([
    crmTeam(env),
    // Each value with its version, in one read, so a save can never carry a newer version than the value on the screen.
    all(stmt(db, 'SELECT key, value, updated_at AS updatedAt FROM crm_settings WHERE key IN (SELECT value FROM json_each(?))',
      JSON.stringify([...CRM_SETTING_KEYS, 'bridge', 'calendar_busy']))),
    stmt(db, `SELECT SUM(done_at IS NULL) AS waiting, SUM(done_at IS NOT NULL AND error IS NOT NULL AND done_at >= ?) AS failed,
      SUM(done_at IS NOT NULL AND error IS NULL AND done_at >= ?) AS done FROM crm_jobs`,
    new Date(Date.now() - 7 * 86400000).toISOString(), new Date(Date.now() - 7 * 86400000).toISOString()).first(),
    // The latest emails and calendar events that failed, were skipped or are being retried, so staff can see what did not go.
    all(stmt(db, `SELECT topic, dedupe, error, COALESCE(done_at, created_at) AS at, done_at IS NULL AS retrying FROM crm_jobs
      WHERE error IS NOT NULL AND created_at >= ? ORDER BY COALESCE(done_at, created_at) DESC, id LIMIT 8`, weekAgo)),
  ]);
  const settings = {};
  const versions = {};
  const rowOf = (key) => stored.find((row) => row.key === key);
  for (const key of CRM_SETTING_KEYS) {
    settings[key] = crmSettingOf(key, rowOf(key)?.value);
    versions[key] = rowOf(key)?.updatedAt || '';
  }
  const read = (key) => {
    try {
      return JSON.parse(rowOf(key)?.value || 'null');
    } catch {
      return null;
    }
  };
  const bridge = read('bridge');
  const busy = read('calendar_busy');
  return json({
    settings, versions, team, forms: [...CRM_FORMS], owners: ownerEmails(env), spendToday: await spendToday(env), mail: crmMailBy(env),
    bridge: { connected: crmBridgeOn(env), lastSeen: bridge?.lastSeen || null, quota: bridge?.quota ?? null, calendar: bridge?.calendar ?? null,
      busyUpdatedAt: busy?.updatedAt || null, busyCount: busy?.busy?.length || 0 },
    jobs: { waiting: jobs?.waiting || 0, failed: jobs?.failed || 0, done: jobs?.done || 0 },
    problems: problems.map((row) => ({ what: crmJobLabel(row.topic, row.dedupe), at: row.at, error: row.error, retrying: row.retrying === 1 })),
  });
}

// What a queued email or calendar event is, in words for Settings. No names or addresses.
function crmJobLabel(topic, dedupe = '') {
  if (dedupe.startsWith(CRM_RECEIPT)) return 'Customer receipt';
  if (dedupe.startsWith(CRM_SUPPORT_ALERT)) return 'Help message alert';
  if (dedupe.startsWith(WA_HANDOFF_ALERT)) return 'WhatsApp handoff alert';
  if (dedupe.startsWith(OPS_ALERT_MAIL)) return 'Site alert';
  if (dedupe.startsWith(FOUNDER_MAIL)) return 'Founder digest';
  if (dedupe.startsWith(WORK_MORNING)) return 'Morning email';
  if (topic.startsWith('calendar-')) return 'Calendar event';
  return { 'form-alert': 'New form alert', 'booking-confirmation': 'Booking confirmation', 'booking-reminder': 'Booking reminder',
    'booking-moved': 'Booking moved email', 'booking-cancelled': 'Booking cancelled email', 'task-assigned': 'Task email' }[topic] || 'Email';
}

async function crmSaveSettings(request, env, user) {
  const input = await readJson(request, 24576);
  if (!CRM_SETTING_KEYS.includes(input.key)) fail(422, 'Choose a listed setting.');
  const value = crmCleanSetting(input.key, input.value, input.key === 'alerts' ? await crmTeam(env) : []);
  // The version the screen loaded, as companySave checks it: two owners saving at once must not undo each other (QA 23 Dec 2026, G2).
  // Left out, the value is saved whatever is there.
  if (input.version !== undefined && typeof input.version !== 'string') fail(422, 'Send the version you last saw.');
  const at = now();
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      WHERE ?5 IS NULL OR crm_settings.updated_at = ?5 RETURNING key`, input.key, JSON.stringify(value), user.email, at, input.version ?? null),
    auditStaff(env.DB, user, 'Changed CRM settings: ' + input.key, input.key, at, true),
  ]);
  if (!saved.results?.length) fail(409, 'Someone else changed this setting. Reload it to see their version.');
  return json({ saved: true, key: input.key, value, version: at });
}

// ---------- Dates (Irish time) ----------

function crmDay(value, label) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(422, `${label} must be a date.`);
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) fail(422, `${label} must be a real date.`);
  // A real date outside the years the CRM keeps names the range (QA 17 Dec H14: 1999-01-01 said "must be a real date").
  if (y < 2020 || y > 2100) fail(422, `${label} must be between 2020 and 2100.`);
  return value;
}

function crmNextDay(day, offset = 1) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10);
}

// ?from=YYYY-MM-DD&to=YYYY-MM-DD as whole Irish days. start and end are UTC bounds: start inclusive, end exclusive.
function crmRange(query) {
  const from = crmDay(query.get('from'), 'Start date');
  const to = crmDay(query.get('to'), 'End date');
  if (from && to && from > to) fail(422, 'The start date must be on or before the end date.');
  return { from, to, start: from ? dublinToUtc(from, 0, 0).toISOString() : null, end: to ? dublinToUtc(crmNextDay(to), 0, 0).toISOString() : null };
}

// ---------- Where the person came from ----------
const CRM_CHANNELS = new Map([
  ['linkedin', 'LinkedIn'], ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['x', 'X'],
  ['whatsapp', 'WhatsApp'], ['tiktok', 'TikTok'], ['reddit', 'Reddit'], ['search', 'Search engine'], ['email', 'Email'],
  ['ads', 'Paid ads'], ['referral', 'Other website'], ['direct', 'Direct or unknown'],
]);
const CRM_CHANNEL_RULES = [
  ['linkedin', /linkedin|^lnkd\.in$/], ['facebook', /facebook|^fb$|(^|\.)fb\.(com|me)$/], ['instagram', /instagram|^ig$/],
  ['youtube', /youtube|youtu\.be/], ['x', /^x$|twitter|^t\.co$|(^|\.)x\.com$/], ['whatsapp', /whatsapp|^wa\.me$/],
  ['tiktok', /tiktok/], ['reddit', /reddit/],
];

function crmChannelLabel(source) {
  return CRM_CHANNELS.get(source) || 'Not recorded';
}

// The campaign tags and referring site the browser kept from the first page of the visit (site-v3.js). Anything odd is
// dropped instead of failing the form: this is for counting leads by channel, not for checking people.
function crmSourceOf(data) {
  const text = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
  const tags = [text(data.utmSource, 120), text(data.utmMedium, 120), text(data.utmCampaign, 120)];
  const [tag, medium] = tags.map((value) => value.toLowerCase());
  const raw = text(data.referrer, 253).toLowerCase();
  const host = /^[a-z0-9.-]+$/.test(raw) ? raw.replace(/^www\./, '').replace(/^(l|lm|m)\.(facebook|instagram)\.com$/, '$2.com') : '';
  const page = text(data.landingPage, 300).split('?')[0];
  const landing = /^\/[A-Za-z0-9/_.-]*$/.test(page) ? page : '';
  let source = CRM_CHANNEL_RULES.find(([, rule]) => rule.test(tag))?.[0] || CRM_CHANNEL_RULES.find(([, rule]) => rule.test(host))?.[0];
  if (!source && /^(e-?mail|newsletter|mail)$/.test(medium)) source = 'email';
  if (!source && /^(cpc|ppc|paid|paid[_-]?social|display|ads?)$/.test(medium)) source = 'ads';
  if (!source && /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave|startpage|qwant)\.[a-z.]+$/.test(host)) source = 'search';
  if (!source && (host && !/(^|\.)gradharbour\.com$/.test(host) || tag)) source = 'referral';
  const detail = [tags.filter(Boolean).join(' / '), host && 'from ' + host, landing && 'landing ' + landing].filter(Boolean).join(' · ');
  return { source: source || 'direct', sourceDetail: detail.slice(0, 300) || null };
}

// ---------- Fake, throwaway and misspelled email addresses ----------
const CRM_TYPO_DOMAINS = new Map(Object.entries({
  'gmial.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gmaill.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.comm': 'gmail.com',
  'gmali.com': 'gmail.com', 'gmaul.com': 'gmail.com', 'gmeil.com': 'gmail.com', 'gimail.com': 'gmail.com', 'gmil.com': 'gmail.com',
  'gmail.cpm': 'gmail.com', 'gmail.vom': 'gmail.com', 'gmailcom.com': 'gmail.com', 'googlemail.con': 'googlemail.com',
  'hotmial.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.co': 'hotmail.com',
  'hotmail.con': 'hotmail.com', 'homail.com': 'hotmail.com', 'hotmil.com': 'hotmail.com', 'hotmaill.com': 'hotmail.com',
  'hormail.com': 'hotmail.com', 'hotnail.com': 'hotmail.com', 'hotmail.cm': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outlook.co': 'outlook.com', 'outlook.con': 'outlook.com',
  'outllook.com': 'outlook.com', 'otlook.com': 'outlook.com', 'outlookk.com': 'outlook.com', 'outlok.ie': 'outlook.ie',
  'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'yhaoo.com': 'yahoo.com',
  'yaoo.com': 'yahoo.com', 'yahho.com': 'yahoo.com', 'yahoo.cm': 'yahoo.com', 'yaho.ie': 'yahoo.ie',
  'iclod.com': 'icloud.com', 'icloud.co': 'icloud.com', 'icoud.com': 'icloud.com', 'icluod.com': 'icloud.com', 'icloud.con': 'icloud.com',
  'protonmial.com': 'protonmail.com', 'protonmail.con': 'protonmail.com', 'live.con': 'live.com', 'msn.con': 'msn.com', 'aol.con': 'aol.com',
  'eircom.com': 'eircom.net',
}));
// Well-known throwaway inbox services (their subdomains count too).
const CRM_DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'mailinator.net', 'mailinator2.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz',
  'guerrillamail.de', 'guerrillamailblock.com', 'grr.la', 'sharklasers.com', 'pokemail.net', 'spam4.me', '10minutemail.com', '10minutemail.net',
  '20minutemail.com', 'temp-mail.org', 'temp-mail.io', 'tempmail.com', 'tempmailo.com', 'tempail.com', 'tempr.email', 'tmpmail.org', 'tmpmail.net',
  'yopmail.com', 'yopmail.net', 'yopmail.fr', 'trashmail.com', 'trash-mail.com', 'getnada.com', 'nada.email', 'dispostable.com',
  'throwawaymail.com', 'maildrop.cc', 'mohmal.com', 'emailondeck.com', 'fakeinbox.com', 'mintemail.com', 'discard.email', 'mailnesia.com',
  'mytemp.email', 'spamgourmet.com', 'burnermail.io', 'mailcatch.com', 'inboxkitten.com', 'mail.tm', 'moakt.com', 'emailfake.com',
  'minuteinbox.com', 'mailpoof.com', 'harakirimail.com', 'jetable.org', 'wegwerfmail.de', 'einrot.com', 'spambog.com', 'fakemail.net',
  'mvrht.com', 'byom.de', 'mailforspam.com', 'tempinbox.com', 'mailtemp.net', 'emltmp.com', 'dropmail.me', '1secmail.com', '1secmail.net',
  'mailsac.com', 'tempmailaddress.com', 'mail-temp.com', 'luxusmail.org', 'tempemail.co', 'disposablemail.com', 'anonbox.net',
]);
// Large mailbox providers: their mail servers are known, so they skip the DNS look-up.
const CRM_MAIL_PROVIDERS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.ie', 'hotmail.com', 'hotmail.co.uk', 'hotmail.ie', 'live.com', 'live.ie',
  'live.co.uk', 'msn.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.ie', 'ymail.com', 'rocketmail.com', 'icloud.com', 'me.com', 'mac.com',
  'proton.me', 'protonmail.com', 'pm.me', 'aol.com', 'gmx.com', 'gmx.net', 'zoho.com', 'eircom.net',
]);
const crmListed = (list, domain) => [...list].some((item) => domain === item || domain.endsWith('.' + item));
const CRM_DNS_CACHE = new Map();

async function crmDnsQuery(env, name, type) {
  if (typeof env.CRM_DNS === 'function') return env.CRM_DNS(name, type); // Tests only: the worker's own settings are text.
  const response = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type,
    { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error('DNS lookup failed');
  return response.json();
}

// true: the domain takes email. false: it does not exist, or it says it takes no email. null: the look-up failed, so the
// form goes through (a slow or broken DNS service never blocks a real person).
async function crmMailDomainOk(env, domain) {
  const cached = CRM_DNS_CACHE.get(domain);
  if (cached && cached.until > Date.now()) return cached.ok;
  let ok = null;
  try {
    const mx = await crmDnsQuery(env, domain, 'MX');
    if (mx?.Status === 3) ok = false;
    else if (mx?.Status === 0) {
      const records = (mx.Answer || []).filter((answer) => answer.type === 15).map((answer) => String(answer.data).trim());
      if (records.length) ok = !records.every((record) => /^0\s+\.?$/.test(record));
      else {
        // No MX record: email goes to the domain's own address, if it has one (RFC 5321).
        const v4 = await crmDnsQuery(env, domain, 'A');
        const v6 = v4?.Status === 0 && (v4.Answer || []).some((answer) => answer.type === 1) ? v4 : await crmDnsQuery(env, domain, 'AAAA');
        const found = [v4, v6].some((reply) => reply?.Status === 0 && (reply.Answer || []).some((answer) => answer.type === 1 || answer.type === 28));
        ok = found ? true : [v4, v6].every((reply) => reply?.Status === 0 || reply?.Status === 3) ? false : null;
      }
    }
  } catch {
    ok = null;
  }
  if (ok !== null) {
    if (CRM_DNS_CACHE.size >= 500) CRM_DNS_CACHE.clear();
    CRM_DNS_CACHE.set(domain, { ok, until: Date.now() + 6 * 3600000 });
  }
  return ok;
}

async function crmCheckEmail(env, email) {
  const [local, domain] = email.split('@');
  const typo = CRM_TYPO_DOMAINS.get(domain);
  if (typo) return { name: 'typo_email', message: `Check your email address. Did you mean ${local}@${typo}?` };
  if (crmListed(CRM_DISPOSABLE_DOMAINS, domain)) {
    return { name: 'disposable_email', message: 'Please use an email address you check often. We can not reply to throwaway addresses.' };
  }
  if (env.GRADHARBOUR_EMAIL_DNS_CHECK === 'on' && !crmListed(CRM_MAIL_PROVIDERS, domain) && await crmMailDomainOk(env, domain) === false) {
    return { name: 'fake_email', message: 'This email address can not receive email. Check it and try again.' };
  }
  return null;
}

// ---------- Spam and bot checks ----------
const CRM_SPAM_WORDS = [
  ['SEO offer', /\bseo\s+(?:services?|agency|package|expert)|\bbacklinks?\b/i], ['casino', /\bcasino\b|\bbetting\s+site/i],
  ['pills', /\bviagra\b|\bcialis\b/i], ['crypto', /\bcrypto(?:currency)?\b|\bbitcoin\b|\bforex\b/i],
  ['adult content', /\bporn|\bescorts?\b|\bsexy\s+(?:girls|singles)|\bdating\s+site/i], ['guest post', /\bguest\s+posts?\b/i],
  ['Google ranking', /first\s+page\s+(?:of|on)\s+google|rank(?:ing)?\s+(?:your\s+)?(?:website|site)\b/i],
  ['traffic offer', /increase\s+(?:your\s+)?(?:website\s+)?traffic|more\s+traffic\s+to\s+your/i],
  ['web design offer', /web\s*(?:site)?\s*design\s+(?:services|company|agency)|redesign\s+your\s+website/i],
  ['loan offer', /\bloan\s+offer|\bpayday\s+loans?|\bquick\s+loans?\b/i], ['lead offer', /lead\s+generation\s+services|buy\s+(?:followers|likes|reviews)/i],
  ['earnings promise', /\$\s?\d[\d,]*\s*(?:per|a|\/)\s*(?:day|week)|earn\s+money\s+from\s+home/i],
  ['mass mail', /\bunsubscribe\b|\bclick\s+here\b|\bdear\s+(?:sir|madam|website\s+owner)/i],
];
const CRM_SHORT_LINKS = /\b(?:bit\.ly|tinyurl\.com|t\.ly|goo\.gl|cutt\.ly|rb\.gy|is\.gd|ow\.ly|shorturl\.at|tiny\.cc|s\.id)\//i;

async function crmSign(env, text) {
  const secret = env.GRADHARBOUR_CONTACT_KEY;
  if (typeof secret !== 'string' || secret.length < 32) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)));
  return Array.from(mac.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Contact and session request pages carry a signed opening time, so the server knows how long the form took.
async function crmStampForm(env, html) {
  if (!html.includes('name="formStarted" value=""')) return html;
  const at = String(Date.now());
  const mac = await crmSign(env, 'form:' + at);
  return mac ? html.replace('name="formStarted" value=""', 'name="formStarted" value="' + at + '.' + mac + '"') : html;
}

// Milliseconds from opening the form to sending it: the signed page time, else the browser's own count. null: unknown.
async function crmElapsed(env, data) {
  const stamp = /^(\d{13})\.([0-9a-f]{32})$/.exec(typeof data.formStarted === 'string' ? data.formStarted : '');
  if (stamp && await crmSign(env, 'form:' + stamp[1]) === stamp[2]) return Date.now() - Number(stamp[1]);
  return Number.isSafeInteger(data.elapsedMs) && data.elapsedMs >= 0 && data.elapsedMs < 7 * 86400000 ? data.elapsedMs : null;
}

function crmCountStatement(db, name) {
  return stmt(db, `INSERT INTO crm_daily_counts (day, name, total) VALUES (?, ?, 1)
    ON CONFLICT(day, name) DO UPDATE SET total = total + 1 WHERE total < 1000000`, todayInDublin(), name);
}

// Blocked submissions are not saved; only the day's count goes up. A failed count never breaks the form.
async function crmCountBlocked(db, name) {
  try {
    await run(crmCountStatement(db, name));
  } catch (error) {
    console.warn('CRM: blocked count not saved', error?.name || 'Error');
  }
}

// Every website form calls this once, after its own field checks and before it saves anything. A misspelled, throwaway or
// non-existent email address is refused with a message the person can act on. Everything else is saved with a result:
// clean, suspect (saved and alerted, marked for a check) or spam (saved in the Spam view, never alerted or emailed).
// Names, languages and countries are never part of the check.
async function crmScreen(env, { data, email, name = '', text = '' }) {
  const problem = await crmCheckEmail(env, email);
  if (problem) {
    await crmCountBlocked(env.DB, problem.name);
    fail(422, problem.message);
  }
  let score = 0;
  const reasons = [];
  const add = (points, reason) => {
    score += points;
    reasons.push(reason);
  };
  const elapsed = await crmElapsed(env, data);
  if (elapsed === null) add(2, 'sent without opening the form');
  else if (elapsed < 2000) add(5, 'sent within 2 seconds of opening the form');
  else if (elapsed < 4000) add(2, 'sent within 4 seconds of opening the form');
  const words = String(text || '');
  const links = (words.match(/https?:\/\/|www\./gi) || []).length;
  if (links >= 3) add(4, links + ' links');
  else if (links) add(1, links === 1 ? 'a link' : '2 links');
  if (CRM_SHORT_LINKS.test(words)) add(3, 'a shortened link');
  const hits = CRM_SPAM_WORDS.filter(([, rule]) => rule.test(words)).map(([label]) => label);
  if (hits.length) add(Math.min(6, hits.length * 2), 'spam words (' + hits.join(', ') + ')');
  if (/https?:|www\.|\.(com|net|ru|xyz|top)\b/i.test(name)) add(3, 'a link in the name');
  if (words.trim().length >= 20) {
    const repeated = await stmt(env.DB, 'SELECT COUNT(*) AS n FROM public_enquiries WHERE created_at >= ? AND instr(message, ?) > 0',
      new Date(Date.now() - 86400000).toISOString(), words.trim().slice(0, 200)).first();
    if (repeated?.n) add(3, 'the same text was sent in the last day');
  }
  const found = crmSourceOf(data);
  // Last non-direct visit, as Google Analytics counts it: someone who comes back by typing the address, or from a link
  // in our own email, keeps the channel of their latest earlier form (a fit check from LinkedIn, then a booked call).
  if (found.source === 'direct' && email) {
    const earlier = await stmt(env.DB, `SELECT source FROM public_enquiries WHERE reply_email = ? AND spam_status <> 'spam'
      AND source IS NOT NULL AND source NOT IN ('direct', 'unknown') ORDER BY created_at DESC LIMIT 1`, email).first();
    if (earlier) {
      found.source = earlier.source;
      found.sourceDetail = [found.sourceDetail, 'came back directly; channel of their earlier form'].filter(Boolean).join(' · ').slice(0, 300);
    }
  }
  return { spamStatus: score >= 5 ? 'spam' : score >= 2 ? 'suspect' : 'clean', spamReasons: reasons.join('; ').slice(0, 500) || null, ...found };
}

// ---------- Emails about forms and calls, and the calendar jobs ----------
function crmBridgeOn(env) {
  return typeof env.GRADHARBOUR_BRIDGE_KEY === 'string' && env.GRADHARBOUR_BRIDGE_KEY.length >= 32;
}

// Who sends the emails waiting in crm_jobs: the company Gmail through its bridge when that is set up, else Resend from the 5-minute job
// (crmMailTick). null: nobody, so none is queued. Calendar jobs need the bridge.
function crmMailBy(env) {
  return crmBridgeOn(env) ? 'gmail' : serviceMailResendKey(env) ? 'resend' : null;
}

// One job. dedupe makes it happen once; cap (with capSince) stops a flood of the same topic in one Irish day.
function crmJob(db, { kind = 'mail', topic, refId, recipient = null, dedupe, notBefore = null, at, cap = 0, capSince = null }) {
  return stmt(db, `INSERT INTO crm_jobs (id, kind, topic, ref_id, recipient, dedupe, not_before, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? = 0 OR (SELECT COUNT(*) FROM crm_jobs WHERE topic = ? AND recipient IS NULL AND created_at >= ?) < ?
    ON CONFLICT(dedupe) DO NOTHING`, crypto.randomUUID(), kind, topic, refId, recipient, dedupe, notBefore || at, at,
  cap, topic, capSince || at, cap);
}

// The alert for a new form, or null when alerts are off for it. Spam never alerts.
async function crmAlertJob(env, form, enquiryId, at, spamStatus) {
  if (spamStatus === 'spam' || !crmMailBy(env)) return null;
  const alerts = await crmSetting(env.DB, 'alerts');
  if (!alerts.enabled || alerts.forms?.[form] === false || (spamStatus === 'suspect' && !alerts.suspect)) return null;
  const capSince = dublinToUtc(todayInDublin(), 0, 0).toISOString();
  await crmCountCapped(env.DB, 'alert_capped', `SELECT COUNT(*) AS n FROM crm_jobs WHERE topic = 'form-alert' AND recipient IS NULL
    AND created_at >= ? AND dedupe <> ?`, [capSince, 'form-alert:' + enquiryId], alerts.dailyCap);
  return crmJob(env.DB, { topic: 'form-alert', refId: enquiryId, dedupe: 'form-alert:' + enquiryId, at, cap: alerts.dailyCap, capSince });
}

// Emails held back, by kind: a customer receipt or a team alert over its daily limit, or a sign-in code Resend refused.
const CRM_HELD_MAIL = new Set(['receipt_capped', 'alert_capped', 'code_mail_resend_failed']);

// Count a held-back email for today, so Operations shows it (Messages, "not emailed"). A failed count never breaks a form.
async function crmCountHeld(db, name) {
  if (!CRM_HELD_MAIL.has(name)) throw new Error('Unknown held mail kind');
  try {
    await run(stmt(db, `INSERT INTO mail_held_counts (day, name, total) VALUES (?, ?, 1)
      ON CONFLICT(day, name) DO UPDATE SET total = total + 1 WHERE total < 1000000`, todayInDublin(), name));
  } catch (error) {
    console.warn('CRM: held mail count not saved', error?.name || 'Error');
  }
}

// A daily cap stops an email: count it, so Operations shows how many were held back.
async function crmCountCapped(db, name, countSql, args, cap) {
  try {
    const row = await stmt(db, countSql, ...args).first();
    if ((row?.n ?? 0) >= cap) await crmCountHeld(db, name);
  } catch (error) {
    console.warn('CRM: cap check failed', error?.name || 'Error');
  }
}

// Customer receipts and help-message alerts ride on the 'form-alert' topic: the topic list of crm_jobs is fixed by its
// CHECK constraint and migrations only add (AGENTS.md). The dedupe prefix tells them apart. A receipt carries the
// customer's address in recipient, is never skipped for a low Gmail quota and goes out before team alerts.
const CRM_RECEIPT = 'form-receipt:';
const CRM_SUPPORT_ALERT = 'support-alert:';

// The "we have your message" email for a website form (contact, session request, fit check, CV check results):
// through crm_jobs when something sends those (crmMailBy), otherwise through booking mail when that is set. Spam gets none.
// One per form: both queues are keyed on the enquiry id, so a retried or repeated post adds nothing.
async function formReceipt(env, enquiryId, email, at, spamStatus) {
  if (spamStatus === 'spam' || !email) return null;
  if (crmMailBy(env)) return crmJob(env.DB, { topic: 'form-alert', refId: enquiryId, recipient: email, dedupe: CRM_RECEIPT + enquiryId, at });
  if (!bookingMailAddress(env)) return null;
  await crmCountCapped(env.DB, 'receipt_capped', `SELECT COUNT(*) AS n FROM booking_mail WHERE enquiry_kind = 'contact' AND created_at >= ?
    AND enquiry_id <> ?`, [at.slice(0, 10), enquiryId], 30);
  return queueContactAcknowledgement(env.DB, enquiryId, at);
}

// When nothing sends crm_jobs, a session request is emailed through booking mail as a pair (the team's copy and the customer's),
// at most 30 pairs a day. A pair held back by that limit is counted, so Operations sees it.
async function sessionRequestMail(env, enquiryId, at) {
  await crmCountCapped(env.DB, 'receipt_capped', `SELECT COUNT(*) AS n FROM booking_mail WHERE kind = 'staff' AND created_at >= ?
    AND enquiry_id <> ?`, [at.slice(0, 10), enquiryId], 30);
  return queueBookingEmail(env.DB, enquiryId, at);
}

// A signed-in customer's help message that got no automatic answer: one alert to the team (the same people as form
// alerts), "[Refund]" first in the subject when it asks for a refund or raises a billing complaint.
async function crmSupportAlertJob(env, messageId, at) {
  if (!crmMailBy(env)) return null;
  const alerts = await crmSetting(env.DB, 'alerts');
  if (!alerts.enabled || alerts.forms?.support === false) return null;
  return crmJob(env.DB, { topic: 'form-alert', refId: messageId, dedupe: CRM_SUPPORT_ALERT + messageId, at });
}

// Calendar event, confirmation and reminder for a new booking (intro call or 1-on-1 session).
async function crmBookingJobs(env, callId, startsAt, at) {
  if (!crmMailBy(env)) return [];
  const booking = await crmSetting(env.DB, 'booking');
  const db = env.DB;
  const jobs = [];
  if (booking.calendar && crmBridgeOn(env)) jobs.push(crmJob(db, { kind: 'calendar', topic: 'calendar-create', refId: callId, dedupe: 'calendar-create:' + callId, at }));
  jobs.push(crmJob(db, { topic: 'booking-confirmation', refId: callId, dedupe: 'booking-confirmation:' + callId, at }));
  jobs.push(...crmReminderJob(db, booking, callId, startsAt, at));
  return jobs;
}

// The reminder goes 24 hours before the call, only for calls booked more than 26 hours ahead.
function crmReminderJob(db, booking, callId, startsAt, at) {
  const remindAt = Date.parse(startsAt) - 86400000;
  if (!booking.reminders || remindAt < Date.parse(at) + 2 * 3600000) return [];
  return [crmJob(db, { topic: 'booking-reminder', refId: callId, dedupe: 'booking-reminder:' + callId + ':' + startsAt,
    notBefore: new Date(remindAt).toISOString(), at })];
}

// An email nobody sent within 2 days is no use any more, one tried 5 times has failed, and what is over goes after 30 days.
const CRM_MAIL_TRIES = 5;
const crmMailTooOld = () => new Date(Date.now() - 2 * 86400000).toISOString();
const crmJobsTidy = (db, at) => [
  stmt(db, `UPDATE crm_jobs SET done_at = ?, error = 'Not sent within 2 days', lease_id = NULL, lease_until = NULL
    WHERE done_at IS NULL AND kind = 'mail' AND not_before < ?`, at, crmMailTooOld()),
  stmt(db, `UPDATE crm_jobs SET done_at = ?, error = COALESCE(error, 'Stopped after ${CRM_MAIL_TRIES} tries'), lease_id = NULL, lease_until = NULL
    WHERE done_at IS NULL AND attempts >= ${CRM_MAIL_TRIES} AND (lease_until IS NULL OR lease_until < ?)`, at, at),
  stmt(db, 'DELETE FROM crm_jobs WHERE done_at IS NOT NULL AND done_at < ?', new Date(Date.now() - 30 * 86400000).toISOString()),
];
const CRM_MAIL_ORDER = `CASE WHEN j.topic LIKE 'booking-%' THEN 0 WHEN j.dedupe LIKE '${CRM_RECEIPT}%' THEN 1 ELSE 2 END, j.not_before, j.created_at, j.id`;

// The emails of crm_jobs without the bridge: a step of the 5-minute job. Each is written from the record as it is now, as for the bridge. Resend's free
// plan sends 100 a day and the log-in codes need it too, so at most CRM_MAIL_DAY a day (UTC) go this way; the rest wait for the next day. An email
// about a booking always goes. One call when there is nothing to send, else up to CRM_MAIL_CALLS for each.
const CRM_MAIL_DAY = 40;
const CRM_MAIL_CALLS = 6;
async function crmMailTick(env, at, { limit }) {
  if (crmMailBy(env) !== 'resend') return 0;
  const db = env.DB;
  const lease = crypto.randomUUID();
  const rows = await all(stmt(db, `UPDATE crm_jobs SET lease_id = ?1, lease_until = ?2, attempts = attempts + 1
    WHERE id IN (SELECT j.id FROM crm_jobs j WHERE j.kind = 'mail' AND j.done_at IS NULL AND j.not_before <= ?3 AND j.not_before >= ?4 AND j.attempts < ${CRM_MAIL_TRIES}
      AND (j.lease_until IS NULL OR j.lease_until < ?3)
      AND (j.topic LIKE 'booking-%' OR (SELECT COUNT(*) FROM crm_jobs d WHERE d.done_at >= ?5 AND d.kind = 'mail' AND d.error IS NULL) < ${CRM_MAIL_DAY})
      ORDER BY ${CRM_MAIL_ORDER} LIMIT ?6)
    RETURNING id, kind, topic, ref_id AS refId, recipient, dedupe, attempts`, lease, new Date(Date.now() + 10 * 60000).toISOString(), at, crmMailTooOld(), at.slice(0, 10), limit));
  const site = crmSite(env);
  let sent = 0;
  for (const job of rows) {
    let result = 'Sent through Resend', failed = null;
    try {
      const { skip, payload } = await crmRenderJob(env, job, site);
      if (skip) result = 'Nothing to send: ' + skip;
      else { await crmMailSend(env, job, payload); sent += 1; }
    } catch (error) {
      failed = { why: String(error?.code || error?.name || 'Error').slice(0, 200), minutes: job.attempts * (error?.full ? 180 : 5) };
      console.warn('CRM: ' + crmJobLabel(job.topic, job.dedupe) + ' not sent: ' + failed.why);
    }
    await run(failed
      ? stmt(db, `UPDATE crm_jobs SET error = ?, lease_id = NULL, lease_until = NULL, not_before = ?, done_at = CASE WHEN attempts >= ${CRM_MAIL_TRIES} THEN ? END
        WHERE id = ? AND lease_id = ?`, failed.why, new Date(Date.now() + failed.minutes * 60000).toISOString(), at, job.id, lease)
      : stmt(db, 'UPDATE crm_jobs SET done_at = ?, result = ?, error = NULL, lease_id = NULL, lease_until = NULL WHERE id = ? AND lease_id = ?', at, result, job.id, lease));
  }
  return sent;
}

// From noreply@ the site's domain, as the log-in codes; replies go where the email says. The key makes a retry after a lost answer safe: when that try
// was taken, Resend refuses the second one (its calendar file has a new time stamp), and that counts as sent.
async function crmMailSend(env, job, { to, replyTo, subject, text, ics = null, icsName = null }) {
  const host = new URL(automationOrigin(env)).hostname.replace(/^www\./, '');
  const response = await fetch(ACCOUNT_EMAIL_RESEND, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { authorization: 'Bearer ' + serviceMailResendKey(env), 'content-type': 'application/json', 'user-agent': 'gradharbour-site', 'idempotency-key': job.dedupe.slice(0, 256) },
    body: JSON.stringify({ from: 'GradHarbour <noreply@' + host + '>', to, reply_to: replyTo, subject, text,
      ...(ics ? { attachments: [{ filename: icsName, content: jobBase64(new TextEncoder().encode(ics)) }] } : {}) }) });
  if (response.ok) return;
  const name = String((await response.json().catch(() => null))?.name || '').replace(/[^a-z_]/g, '').slice(0, 60);
  if (response.status === 409 && name === 'invalid_idempotent_request') return;
  throw Object.assign(new Error('Mail refused'), { code: 'Resend answered ' + response.status + (name ? ' (' + name + ')' : ''), full: name.endsWith('quota_exceeded') });
}

// ---------- Website message actions ----------
async function crmMarkSpam(request, env, user, id) {
  const { spam } = await readJson(request, 256);
  if (typeof spam !== 'boolean') fail(422, 'Choose spam or not spam.');
  const db = env.DB;
  const status = spam ? 'spam' : 'clean';
  const at = now();
  const before = await stmt(db, `SELECT spam_status AS spamStatus, spam_reasons AS reasons, workflow_status AS workflow, source, reply_email AS email,
    created_at AS createdAt FROM public_enquiries WHERE id = ?`, id).first();
  // The filter held this message back, so the person never got the "we have your message" email. They get it now, unless
  // someone answered already, staff had marked it by hand (its receipt went out when it came), it is over two days old, or it
  // came as an email to support (support-drafts.mjs answers those). One per message: the queue is keyed on its id.
  const held = !spam && before?.spamStatus === 'spam' && before.workflow === 'new' && before.source !== 'email'
    && !String(before.reasons || '').startsWith('Marked spam by') && Date.parse(at) - Date.parse(before.createdAt) < 2 * 86400000;
  const receipt = held ? await formReceipt(env, id, before.email, at, 'clean') : null;
  const [, , current] = await batch(db, [
    stmt(db, 'UPDATE public_enquiries SET spam_status = ?, spam_reasons = ? WHERE id = ? AND spam_status <> ?',
      status, (spam ? 'Marked spam by ' : 'Marked not spam by ') + user.email, id, status),
    auditStaff(db, user, spam ? 'Marked website message as spam' : 'Marked website message as not spam', id, at, true),
    stmt(db, 'SELECT spam_status AS spamStatus, spam_reasons AS spamReasons FROM public_enquiries WHERE id = ?', id),
    ...(receipt ? [receipt] : []),
  ]);
  const saved = current.results?.[0];
  if (!saved) fail(404, 'This website message was removed.');
  return json({ id, ...saved });
}

// A phone number as a WhatsApp chat link. Irish mobiles may be written 08x xxx xxxx; others need their country code: 06 12 34 56 78 is one in France. The
// "(0)" in +353 (0)87 is only for calls inside the country, so it goes when the country code is there.
function crmWhatsApp(phone) {
  let number = String(phone || '').trim();
  if (/^(\+|00)/.test(number)) number = number.replace(/\(\s*0\s*\)/, '');
  number = number.replace(/[\s().-]/g, '');
  if (number.startsWith('00')) number = '+' + number.slice(2);
  if (/^08[35679]\d{7}$/.test(number)) number = '+353' + number.slice(1);
  return /^\+[1-9]\d{7,14}$/.test(number) ? 'https://wa.me/' + number.slice(1) : null;
}

// Reply templates (Settings, with the published library templates on top: knowledgeTemplates) and the links they use, for
// everyone who answers website messages. Live values are already filled in; the browser adds the person's name. mail says whether
// booking emails are sent (a cancelled call emails the guest only then), so the screens promise no email that never goes.
async function crmTemplates(env) {
  const { values } = await knowledgeLive(env);
  return json({ templates: await knowledgeTemplates(env, values), mailbox: values.company_email, mail: Boolean(crmMailBy(env)),
    links: Object.fromEntries(['booking_link', 'fit_check_link', 'site', ...Object.keys(CRM_SOCIAL_HOSTS)].map((key) => [key, values[key] || ''])) });
}

// Everything on record for one email address, newest first: forms, bookings, fit and CV checks, and tasks.
async function crmPerson(env, user, query) {
  const email = cleanEmail(query.get('email'));
  if (!email) fail(422, 'Choose a person with an email address.');
  return json(await crmPersonData(env, user, email));
}

// The same for the Contacts timeline (crm-records.mjs), which merges it with notes, deals and paid services. dnc says staff
// marked this person "Do not contact" in Contacts (a merged email reads the person it was merged into): the sheet then offers
// no email, WhatsApp or template (QA 23 Dec 2026).
async function crmPersonData(env, user, email) {
  const db = env.DB;
  const can = roleCan(await operationsRole(env, user));
  const { one, list } = readTogether(db);
  const [messages, calls, leads, tasks, contact] = await Promise.all([
    list(`SELECT e.id, e.created_at AS at, e.workflow_status AS status, e.spam_status AS spamStatus, e.customer_name AS name,
      e.source, e.replied_by AS repliedBy, e.gmail_thread AS gmailThread, ${CRM_FORM_KIND} AS form
      FROM public_enquiries e WHERE e.reply_email = ? AND e.shelf IS NOT 'deleted' ORDER BY e.created_at DESC LIMIT 100`, email),
    list(`SELECT id, kind, name, starts_at AS startsAt, duration_min AS minutes, status, phone, meet_url AS meetUrl, created_at AS at,
      enquiry_id AS enquiryId FROM intro_calls WHERE email = ? AND shelf IS NOT 'deleted' ORDER BY starts_at DESC LIMIT 50`, email),
    can.includes('ops') ? list(`SELECT id, source, name, score, cv_score AS cvScore, status, target_role AS targetRole, phone, created_at AS at,
      enquiry_id AS enquiryId FROM funnel_leads WHERE email = ? AND shelf IS NOT 'deleted' ORDER BY created_at DESC LIMIT 50`, email) : [],
    can.includes('tasks') ? list(`SELECT id, title, status, priority, due_on AS dueOn, assignee_email AS assignee, ${crmTaskLead()} AS lead, created_at AS at
      FROM staff_tasks WHERE contact_email = ? AND (? = 1 OR assignee_email = ?) AND shelf IS NOT 'deleted' ORDER BY created_at DESC LIMIT 50`,
    email, can.includes('tasks-all') ? 1 : 0, user.email) : [],
    one(`SELECT t.do_not_contact AS dnc, t.dnc_reason AS reason FROM crm_people p JOIN crm_people t ON t.id = COALESCE(p.merged_into, p.id)
      WHERE p.email = ?`, email),
  ]);
  // Where a form came from and who replied ("Direct or unknown" says nothing, so it is left out).
  const formDetail = (row) => [row.source && row.source !== 'direct' && 'From ' + crmChannelLabel(row.source), row.repliedBy && 'Replied by ' + row.repliedBy];
  // A fit check, CV check or booking is also a website message (enquiry_id links them), so each form shows once: the lead
  // or call carries its message's status, source and Gmail thread.
  const formsById = new Map(messages.map((row) => [row.id, row]));
  const joined = new Set();
  const withMessage = (row, item, detail) => {
    const message = row.enquiryId ? formsById.get(row.enquiryId) : null;
    if (!message) return { ...item, detail: detail.join(' · ') };
    joined.add(message.id);
    return { ...item, message: { id: message.id, status: message.spamStatus === 'spam' ? 'spam' : message.status }, gmailThread: message.gmailThread,
      detail: [...detail, ...formDetail(message)].filter(Boolean).join(' · ') };
  };
  const callItems = calls.map((row) => withMessage(row, { at: row.startsAt, type: 'call', id: row.id,
    title: row.kind === 'session' ? '1-on-1 session' : 'Intro call', status: row.status, meetUrl: row.meetUrl },
  [introCallLabel(row.startsAt) + ', ' + row.minutes + ' minutes']));
  const leadItems = leads.map((row) => withMessage(row, { at: row.at, type: 'lead', id: row.id, title: row.source === 'cv-check' ? 'CV check' : 'Fit check',
    status: row.status }, [row.source === 'cv-check' ? 'CV score ' + row.cvScore + ' of 100' : 'Score ' + row.score + ' of 100' + (row.targetRole ? ' · ' + row.targetRole : '')]));
  const items = [
    ...messages.filter((row) => !joined.has(row.id)).map((row) => ({ at: row.at, type: 'message', id: row.id, title: CRM_FORMS.get(row.form) || 'Message',
      status: row.spamStatus === 'spam' ? 'spam' : row.status, gmailThread: row.gmailThread, detail: formDetail(row).filter(Boolean).join(' · ') })),
    ...callItems,
    ...leadItems,
    ...tasks.map((row) => ({ at: row.at, type: 'task', id: row.id, title: row.title, status: row.status,
      detail: [row.assignee ? 'For ' + row.assignee : row.lead && 'For ' + row.lead + ' (lead)', row.dueOn && 'due ' + formDate(row.dueOn)].filter(Boolean).join(', ') })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const phone = [...calls, ...leads].find((row) => row.phone)?.phone || null;
  return { email, name: [...messages, ...calls, ...leads].find((row) => row.name)?.name || null, phone, whatsapp: crmWhatsApp(phone),
    dnc: contact?.dnc === 1, dncReason: contact?.dnc === 1 ? contact.reason : '', items };
}

// Leads by channel for Growth: website forms (not spam) in the chosen dates.
async function crmChannels(env, query) {
  const range = crmRange(query);
  const rows = await all(stmt(env.DB, `SELECT COALESCE(e.source, 'unknown') AS source, COUNT(*) AS total,
    SUM(${CRM_FORM_KIND} IN ('intro-call', 'session')) AS calls, SUM(${CRM_FORM_KIND} = 'fit-check') AS fitChecks
    FROM public_enquiries e WHERE e.spam_status <> 'spam' AND e.shelf IS NOT 'deleted' AND (? IS NULL OR e.created_at >= ?) AND (? IS NULL OR e.created_at < ?)
    GROUP BY 1 ORDER BY total DESC, source`, range.start, range.start, range.end, range.end));
  // Old forms carry names that are no channel of the list: all of them are one line.
  const byName = new Map();
  for (const row of rows) {
    const label = crmChannelLabel(row.source), one = byName.get(label);
    if (one) for (const count of ['total', 'calls', 'fitChecks']) one[count] += row[count];
    else byName.set(label, { ...row, label });
  }
  return json({ channels: [...byName.values()].sort((a, b) => b.total - a.total), from: range.from, to: range.to });
}

// ---------- The company Gmail bridge (docs/crm-bridge.gs) ----------
async function crmSameSecret(supplied, expected) {
  if (supplied.length !== expected.length) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([supplied, expected].map((value) => crypto.subtle.digest('SHA-256', encoder.encode(value))));
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

async function crmBridgeRoute(request, env, url) {
  if (!crmBridgeOn(env)) fail(404, 'The Gmail bridge is not connected.');
  if (request.method !== 'POST') fail(405, 'Use POST.');
  if (!await crmSameSecret(request.headers.get('Authorization') ?? '', 'Bearer ' + env.GRADHARBOUR_BRIDGE_KEY)) fail(401, 'Bridge authorisation is required.');
  const data = await readJson(request, 65536);
  if (url.pathname === '/api/bridge/claim') return crmBridgeClaim(env, data);
  if (url.pathname === '/api/bridge/done') return crmBridgeDone(env, data);
  if (url.pathname === '/api/bridge/busy') return crmBridgeBusy(env, data);
  if (url.pathname === '/api/bridge/sheet') return crmBridgeSheet(env, data);
  if (url.pathname === '/api/bridge/replies') return crmBridgeReplies(env, data);
  fail(404, 'This page was not found.');
}

function crmSite(env) {
  let origin = 'https://gradharbour.com';
  try {
    const home = new URL(env.GRADHARBOUR_ACCOUNT_ORIGIN || '');
    if (home.protocol === 'https:') origin = home.origin;
  } catch {
    // The live address is the default.
  }
  return { origin, email: siteSettings(env).email || COMPANY_EMAIL_DEFAULT };
}

// The bridge asks for work every few minutes. It reports Gmail's remaining daily sending quota, so emails stop before
// Gmail's limit, and whether it can use Google Calendar. Each job is leased for 10 minutes and written from the current
// record, so a moved or cancelled call never gets an out-of-date email.
async function crmBridgeClaim(env, data) {
  const db = env.DB;
  const at = now();
  const quota = Number.isSafeInteger(data.quota) && data.quota >= 0 ? Math.min(data.quota, 2000) : 20;
  const calendar = data.calendar === true;
  const lease = crypto.randomUUID();
  const leaseUntil = new Date(Date.now() + 10 * 60000).toISOString();
  // Emails a run may send: within Gmail's daily quota, 6 at most. When the company Gmail also sends customer emails (weekly
  // updates, service emails), up to 2 of them are kept for those (QA 17 Dec 2026, G11): they came only after every team
  // email, so a steady stream of team email could hold a Monday weekly update for days. Kept only while some wait.
  const cap = Math.max(0, Math.min(6, quota - 5));
  const mode = serviceMailBridge(env);
  const room = mode ? Math.min(2, Math.floor(cap / 2)) : 0;
  const waiting = room ? (await stmt(db, `SELECT COUNT(*) AS n FROM (SELECT 1 FROM service_mail WHERE kind IN (${CUSTOMER_MAIL_KINDS}) AND sent_at IS NULL
      AND attempts < ${SERVICE_MAIL_TRIES} AND attempts >= ${mode === 'fallback' ? SERVICE_MAIL_RESEND_TRIES : 0} AND next_at <= ?1 AND next_at >= ?2
      AND (bridge_until IS NULL OR bridge_until < ?1) AND (bridge_error IS NULL OR substr(bridge_error, 1, ${SERVICE_MAIL_ENDED.length}) <> ?3) LIMIT 2)`,
  at, new Date(Date.parse(at) - SERVICE_MAIL_DAYS * 86400000).toISOString(), SERVICE_MAIL_ENDED).first())?.n || 0 : 0;
  const keep = Math.min(room, waiting);
  const statements = [
    stmt(db, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('bridge', ?, 'bridge', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    JSON.stringify({ lastSeen: at, quota, calendar, version: Number.isSafeInteger(data.version) ? data.version : 1 }), at),
    ...crmJobsTidy(db, at),
  ];
  if (!calendar) {
    statements.push(stmt(db, `UPDATE crm_jobs SET done_at = ?, result = 'Google Calendar is off in the bridge', lease_id = NULL, lease_until = NULL
      WHERE done_at IS NULL AND kind = 'calendar'`, at));
  }
  if (quota < 15) {
    statements.push(stmt(db, `UPDATE crm_jobs SET done_at = ?, error = 'Skipped: the Gmail daily limit was nearly reached', lease_id = NULL
      WHERE done_at IS NULL AND topic IN ('form-alert', 'task-assigned') AND (topic = 'task-assigned' OR recipient IS NULL OR dedupe LIKE '${WORK_MORNING}%') AND (lease_until IS NULL OR lease_until < ?)`, at, at));
  }
  if (calendar) {
    statements.push(stmt(db, `UPDATE crm_jobs SET lease_id = ?, lease_until = ?, attempts = attempts + 1
      WHERE id IN (SELECT j.id FROM crm_jobs j WHERE j.kind = 'calendar' AND j.done_at IS NULL AND j.not_before <= ? AND j.attempts < 5
        AND (j.lease_until IS NULL OR j.lease_until < ?)
        AND (j.topic = 'calendar-create' OR NOT EXISTS (SELECT 1 FROM crm_jobs c WHERE c.ref_id = j.ref_id AND c.topic = 'calendar-create' AND c.done_at IS NULL))
        ORDER BY j.not_before, j.created_at, j.id LIMIT 4)`, lease, leaseUntil, at, at));
  }
  // Booking emails wait (at most 15 minutes) for the calendar work queued before them, so they can carry the Meet link.
  statements.push(stmt(db, `UPDATE crm_jobs SET lease_id = ?, lease_until = ?, attempts = attempts + 1
    WHERE id IN (SELECT j.id FROM crm_jobs j WHERE j.kind = 'mail' AND j.done_at IS NULL AND j.not_before <= ? AND j.attempts < 5
      AND (j.lease_until IS NULL OR j.lease_until < ?)
      AND (j.topic NOT LIKE 'booking-%' OR NOT EXISTS (SELECT 1 FROM crm_jobs c WHERE c.ref_id = j.ref_id AND c.kind = 'calendar'
        AND c.done_at IS NULL AND c.created_at <= j.created_at AND c.created_at > ?))
      ORDER BY ${CRM_MAIL_ORDER} LIMIT ?)`,
  lease, leaseUntil, at, at, new Date(Date.now() - 15 * 60000).toISOString(), cap - keep));
  statements.push(stmt(db, `SELECT id, kind, topic, ref_id AS refId, recipient, dedupe, attempts FROM crm_jobs WHERE lease_id = ?
    ORDER BY kind, not_before, created_at, id`, lease));
  const results = await batch(db, statements);
  const site = crmSite(env);
  const jobs = [];
  const skipped = [];
  for (const job of results.at(-1).results) {
    const rendered = await crmRenderJob(env, job, site);
    if (rendered.skip) skipped.push(stmt(db, `UPDATE crm_jobs SET done_at = ?, result = ?, lease_id = NULL, lease_until = NULL
      WHERE id = ? AND lease_id = ?`, at, 'Nothing to send: ' + rendered.skip, job.id, lease));
    else jobs.push({ id: job.id, kind: job.kind, topic: job.topic, ...rendered.payload });
  }
  if (skipped.length) await batch(db, skipped);
  // Weekly updates to customers, when the company Gmail is their sender: after the team's emails, within the same limit.
  const mailed = jobs.filter((job) => job.kind === 'mail').length;
  jobs.push(...await crmBridgeWeekly(env, lease, leaseUntil, at, Math.max(0, cap - mailed), site));
  const sheet = await crmSetting(db, 'sheet');
  // Open website messages from the last 14 days: the bridge looks for the team's replies to these people in Gmail.
  const open = await all(stmt(db, `SELECT reply_email AS email, MIN(created_at) AS since FROM public_enquiries
    WHERE workflow_status = 'new' AND spam_status <> 'spam' AND shelf IS NULL AND reply_email IS NOT NULL AND created_at >= ?
    GROUP BY reply_email ORDER BY since DESC, reply_email LIMIT 500`, new Date(Date.now() - 14 * 86400000).toISOString()));
  return json({ lease, jobs, sheet: sheet.enabled === true, watch: crmWatchList(open) });
}

// The script looks up at most 25 people, once every 15 minutes. The newest 15 are always on the list and the older ones take
// turns in the other 10 places, a new group every 15 minutes, so the person who waited longest is not left out (QA 23 Dec 2026,
// E9). Each round starts three groups later: a script that always comes 5 minutes late would otherwise skip the same group every time.
function crmWatchList(open) {
  const rest = open.slice(15);
  if (rest.length <= 10) return open;
  const groups = Math.ceil(rest.length / 10);
  const turn = Math.floor(Date.now() / 900000);
  const from = (turn + 3 * Math.floor(turn / groups)) % groups * 10;
  return [...open.slice(0, 15), ...rest.slice(from, from + 10)];
}

async function crmBridgeDone(env, data) {
  const db = env.DB;
  const id = field(data.id, 'Job', 36, true);
  const lease = field(data.lease, 'Lease', 36, true);
  const at = now();
  if (id.startsWith('w-')) return crmWeeklyDone(env, id.slice(2), lease, data, at);
  if (data.ok === true) {
    const eventId = typeof data.eventId === 'string' && /^[A-Za-z0-9_@.-]{5,200}$/.test(data.eventId) ? data.eventId : null;
    const meetUrl = typeof data.meetUrl === 'string' && /^https:\/\/meet\.google\.com\/[a-z0-9-]{3,60}$/i.test(data.meetUrl) ? data.meetUrl : null;
    const [saved] = await batch(db, [
      stmt(db, `UPDATE crm_jobs SET done_at = ?, result = ?, error = NULL, lease_id = NULL, lease_until = NULL
        WHERE id = ? AND lease_id = ? AND done_at IS NULL RETURNING id`, at, JSON.stringify({ eventId, meetUrl }), id, lease),
      stmt(db, `UPDATE intro_calls SET calendar_event_id = ?, meet_url = COALESCE(?, meet_url)
        WHERE ? IS NOT NULL AND id = (SELECT ref_id FROM crm_jobs WHERE id = ? AND done_at = ? AND topic = 'calendar-create')`,
      eventId, meetUrl, eventId, id, at),
      // Taken out of the calendar: the call has no event there any more (a deletion reads that, server/forget.mjs).
      stmt(db, `UPDATE intro_calls SET calendar_event_id = NULL
        WHERE id = (SELECT ref_id FROM crm_jobs WHERE id = ? AND done_at = ? AND topic = 'calendar-cancel')`, id, at),
    ]);
    if (!saved.results?.length) fail(409, 'This job lease has expired.');
    return json({ saved: true });
  }
  const error = (typeof data.error === 'string' && data.error.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 500)) || 'The bridge could not finish this job.';
  const saved = await stmt(db, `UPDATE crm_jobs SET error = ?, lease_id = NULL, lease_until = NULL,
    not_before = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || (attempts * 5) || ' minutes'),
    done_at = CASE WHEN attempts >= 5 THEN ? END
    WHERE id = ? AND lease_id = ? AND done_at IS NULL RETURNING id`, error, at, id, lease).first();
  if (!saved) fail(409, 'This job lease has expired.');
  return json({ saved: true, retry: true });
}

// Busy times from the company Google Calendar (at most 300 intervals in the next 120 days). Booking skips these times.
async function crmBridgeBusy(env, data) {
  if (!Array.isArray(data.busy) || data.busy.length > 2000) fail(422, 'Send the busy times as a list.');
  const nowMs = Date.now();
  const busy = [];
  for (const item of data.busy) {
    const start = Date.parse(item?.start);
    const end = Date.parse(item?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end < nowMs || start > nowMs + 120 * 86400000) continue;
    busy.push([new Date(start).toISOString(), new Date(end).toISOString()]);
  }
  busy.sort((a, b) => a[0].localeCompare(b[0]));
  busy.length = Math.min(busy.length, 300);
  const at = now();
  await run(stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('calendar_busy', ?, 'bridge', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  JSON.stringify({ updatedAt: at, busy }), at));
  return json({ saved: true, busy: busy.length });
}

// Replies the team sent from the company Gmail to people with open website messages (the watch list in each claim).
// The bridge leaves out its own automatic emails (Gmail label gh-automated), so only a person's reply marks a message
// Replied. The newest thread is kept for an Open in Gmail link.
async function crmBridgeReplies(env, data) {
  if (!Array.isArray(data.replies) || data.replies.length > 50) fail(422, 'Send the replies as a list.');
  const db = env.DB;
  const updates = [];
  for (const item of data.replies) {
    const email = cleanEmail(item?.email);
    const sentMs = Date.parse(item?.sentAt);
    const thread = typeof item?.threadId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(item.threadId) ? item.threadId : null;
    if (!email || !Number.isFinite(sentMs) || sentMs > Date.now() + 300000) continue;
    const sent = new Date(sentMs).toISOString();
    updates.push(stmt(db, `UPDATE public_enquiries SET workflow_status = 'replied', replied_by = 'Gmail', replied_at = ?, gmail_thread = COALESCE(?, gmail_thread)
      WHERE reply_email = ? AND workflow_status = 'new' AND spam_status <> 'spam' AND created_at <= ? RETURNING id`, sent, thread, email, sent));
  }
  if (!updates.length) return json({ updated: 0 });
  const ids = (await batch(db, updates)).flatMap((result) => result.results || []).map((row) => row.id);
  if (ids.length) {
    const at = now();
    const actor = { id: 'gmail-bridge', email: crmSite(env).email };
    await batch(db, ids.map((id) => trackActivity(db, 'system', actor, 'Marked website message replied from Gmail', id, at)));
  }
  return json({ updated: ids.length });
}

// ---------- Emails and calendar events, written when they are sent (by the bridge or crmMailTick) ----------
async function crmRenderJob(env, job, site) {
  if (job.topic === 'form-alert' && job.dedupe?.startsWith(CRM_RECEIPT)) return crmRenderReceipt(env, job, site);
  if (job.topic === 'form-alert' && job.dedupe?.startsWith(CRM_SUPPORT_ALERT)) return crmRenderSupportAlert(env, job, site);
  if (job.topic === 'form-alert' && job.dedupe?.startsWith(WA_HANDOFF_ALERT)) return waRenderHandoff(env, job, site);
  if (job.topic === 'form-alert' && job.dedupe?.startsWith(OPS_ALERT_MAIL)) return opsRenderAlertMail(env, job, site);
  if (job.topic === 'form-alert' && job.dedupe?.startsWith(FOUNDER_MAIL)) return founderRenderMail(env, job, site);
  if (job.topic === 'form-alert' && job.dedupe?.startsWith(WORK_MORNING)) return workRenderMorning(env, job, site);
  if (job.topic === 'form-alert') return crmRenderAlert(env, job, site);
  if (job.topic.startsWith('booking-')) return crmRenderBookingMail(env, job, site);
  if (job.topic.startsWith('calendar-')) return crmRenderCalendar(env, job, site);
  if (job.topic === 'task-assigned') return crmRenderTaskMail(env, job, site);
  return { skip: 'unknown job' };
}

async function crmAlertRecipients(env, alerts) {
  const team = new Set((await crmTeam(env)).map((person) => person.email));
  const chosen = (alerts.recipients || []).filter((email) => team.has(email));
  return chosen.length ? chosen : ownerEmails(env);
}

async function crmRenderAlert(env, job, site) {
  const row = await stmt(env.DB, `SELECT ${CRM_ENQUIRY_FIELDS} FROM public_enquiries e WHERE e.id = ?`, job.refId).first();
  if (!row) return { skip: 'the message was removed' };
  if (row.spamStatus === 'spam') return { skip: 'the message is spam' };
  const alerts = await crmSetting(env.DB, 'alerts');
  if (!alerts.enabled) return { skip: 'alerts are off' };
  const to = await crmAlertRecipients(env, alerts);
  if (!to.length) return { skip: 'no one to alert' };
  const details = enquiryDetails(row);
  const label = CRM_FORMS.get(details.type) || details.title;
  // "Fit check" reads "fit check" mid-sentence; "CV check" and "1-on-1 session" keep their capitals.
  const named = /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
  const lines = ['New ' + named + ' on GradHarbour', '', 'Received: ' + introCallLabel(row.createdAt)];
  for (const [name, value] of details.fields || []) lines.push(name + ': ' + value);
  if (details.list?.length) lines.push('', ...details.list.map((item) => '- ' + item));
  if (details.text) lines.push('', 'Message:', details.text);
  lines.push('', 'Came from: ' + crmChannelLabel(row.source) + (row.sourceDetail ? ' (' + row.sourceDetail + ')' : ''));
  if (row.spamStatus === 'suspect') lines.push('Spam check: possible spam (' + (row.spamReasons || 'see Operations') + ')');
  lines.push('', 'Open in Operations: ' + site.origin + '/staff#messages', 'Reference: ' + row.id, '',
    'You get this email because new form alerts are on in Operations > Settings.');
  const subject = (row.spamStatus === 'suspect' ? '[Check] ' : '') + 'New ' + named + ': ' + (row.name || row.email || 'website visitor');
  return { payload: { to, replyTo: row.email || site.email, subject: subject.slice(0, 180), text: lines.join('\n') } };
}

// The customer's copy: what we received and when we reply. The reference matches the one in the team's alert.
async function crmRenderReceipt(env, job, site) {
  const row = await stmt(env.DB, `SELECT ${CRM_ENQUIRY_FIELDS} FROM public_enquiries e WHERE e.id = ?`, job.refId).first();
  if (!row) return { skip: 'the message was removed' };
  if (row.spamStatus === 'spam') return { skip: 'the message is spam' };
  const to = cleanEmail(row.email || '');
  if (!to || to !== job.recipient) return { skip: 'no reply address' };
  const details = enquiryDetails(row);
  const lead = row.leadJson ? JSON.parse(row.leadJson) : null;
  const first = String(row.name || '').trim().split(/\s+/)[0];
  const lines = [first ? 'Hi ' + first + ',' : 'Hi,', ''];
  let subject;
  const enquiry = (details.fields || []).find(([name]) => name === 'Enquiry')?.[1] || '';
  const results = details.type === 'cv-check' ? cvCheckResults(lead?.cvScore, row.message).results : null;
  if (results) {
    subject = 'Your GradHarbour CV check results';
    lines.push('Thanks for using the GradHarbour CV check. Your CV structure score is ' + results.score + ' out of 100.', '',
      'Your top fixes, biggest first:', ...results.fixes.map((fix, index) => (index + 1) + '. ' + fix), '',
      'When you have made the changes, check your CV again: ' + site.origin + '/#cv',
      'To see which GradHarbour service suits you, start the fit check: ' + site.origin + '/fit-check');
  } else if (details.type === 'fit-check') {
    subject = 'Your GradHarbour fit check';
    lines.push('Thanks for taking the GradHarbour fit check. Based on your answers, the service that fits best is '
      + (FUNNEL_SERVICES.get(lead?.service) || 'Application Support') + '.', '',
      'The next step is a free intro call. Book a time that suits you: ' + site.origin + '/book-call');
  } else if (details.type === 'session-request') {
    subject = 'We received your GradHarbour session request';
    lines.push('Thanks for requesting a session with GradHarbour. We will email you within two working days to arrange a time.');
  } else {
    subject = 'We received your GradHarbour enquiry';
    lines.push(enquiry === 'Refund or cancellation'
      ? 'Thanks for your message. Our team checks your request and the jobs we applied to for you, and replies within 5 working days.'
      : 'Thanks for contacting GradHarbour. We will reply by email within two working days.');
  }
  lines.push('', 'You can reply to this email to add anything.', '', 'Thanks,', 'The GradHarbour team', '',
    'Request reference: ' + row.id.slice(0, 8).toUpperCase());
  return { payload: { to: [to], replyTo: site.email, subject, text: lines.join('\n') } };
}

async function crmRenderSupportAlert(env, job, site) {
  const row = await stmt(env.DB, `SELECT s.id, s.message, s.created_at AS createdAt, s.reply, c.email,
    EXISTS (SELECT 1 FROM inbound_mail i WHERE i.candidate_id = s.candidate_id AND i.support_message_id = s.id) AS byEmail FROM support_messages s
    JOIN candidates c ON c.id = s.candidate_id WHERE s.id = ?`, job.refId).first();
  if (!row) return { skip: 'the message was removed' };
  if (row.reply) return { skip: 'already answered' };
  const alerts = await crmSetting(env.DB, 'alerts');
  if (!alerts.enabled) return { skip: 'alerts are off' };
  const to = await crmAlertRecipients(env, alerts);
  if (!to.length) return { skip: 'no one to alert' };
  const refund = SUPPORT_REFUND_PATTERN.test(row.message);
  const lines = [row.byEmail ? 'A customer sent an email to support@.' : 'A customer asked for help in their dashboard.', '', 'Received: ' + introCallLabel(row.createdAt), 'Customer: ' + row.email,
    ...(refund ? ['Looks like: a refund request or billing complaint. A founder decides; do not promise an outcome in the first reply.'] : []),
    '', 'Message:', row.message, '', 'Answer in Operations: ' + site.origin + '/staff#inbox', 'Reference: ' + row.id, '',
    'You get this email because new form alerts are on in Operations > Settings.'];
  const subject = (refund ? '[Refund] ' : '') + 'Customer help message: ' + row.email;
  return { payload: { to, replyTo: site.email, subject: subject.slice(0, 180), text: lines.join('\n') } };
}

const CRM_CALL_FIELDS = `id, name, email, starts_at AS startsAt, duration_min AS minutes, status, kind, meet_url AS meetUrl,
  calendar_event_id AS calendarEventId, created_at AS createdAt, moved_from AS movedFrom`;

async function crmManageUrl(env, call, site) {
  const mac = await crmSign(env, 'manage:' + call.id + ':' + call.createdAt);
  return mac ? site.origin + '/book-call?manage=' + call.id + '.' + mac : null;
}

function crmIcs(call, site, title, description, cancelled = false) {
  const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const text = (value) => String(value).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const end = new Date(Date.parse(call.startsAt) + call.minutes * 60000).toISOString();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GradHarbour//Operations//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    'UID:' + call.id + '@gradharbour.com', 'DTSTAMP:' + stamp(new Date().toISOString()), 'DTSTART:' + stamp(call.startsAt), 'DTEND:' + stamp(end),
    'SEQUENCE:' + Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 1000), 'SUMMARY:' + text(title), 'DESCRIPTION:' + text(description),
    ...(call.meetUrl ? ['LOCATION:' + text(call.meetUrl), 'URL:' + call.meetUrl] : []),
    'ORGANIZER;CN=GradHarbour:mailto:' + site.email, 'STATUS:' + (cancelled ? 'CANCELLED' : 'CONFIRMED'), 'END:VEVENT', 'END:VCALENDAR'];
  // Lines longer than 74 characters continue on the next line after one space (RFC 5545).
  return lines.map((line) => line.length <= 74 ? line : line.match(/.{1,73}/g).join('\r\n ')).join('\r\n') + '\r\n';
}

async function crmRenderBookingMail(env, job, site) {
  const call = await stmt(env.DB, `SELECT ${CRM_CALL_FIELDS} FROM intro_calls WHERE id = ?`, job.refId).first();
  if (!call) return { skip: 'the booking was removed' };
  const cancelled = job.topic === 'booking-cancelled';
  if (!cancelled && call.status !== 'booked') return { skip: 'the call is no longer booked' };
  if (cancelled && call.status !== 'cancelled') return { skip: 'the call was not cancelled' };
  if (job.topic === 'booking-reminder' && (job.dedupe !== 'booking-reminder:' + call.id + ':' + call.startsAt || Date.parse(call.startsAt) <= Date.now())) {
    return { skip: 'the call moved or has started' };
  }
  if (job.topic === 'booking-moved' && job.dedupe !== 'booking-moved:' + call.id + ':' + call.startsAt) return { skip: 'the call moved again' };
  const kind = call.kind === 'session' ? '1-on-1 session' : 'intro call';
  const first = /^[\p{L} .'-]{2,70}$/u.test(call.name || '') ? call.name.trim().split(/\s+/)[0] : '';
  const when = introCallLabel(call.startsAt);
  const manage = await crmManageUrl(env, call, site);
  const where = call.meetUrl ? 'Google Meet: ' + call.meetUrl : 'Online. We will email you the Google Meet link before the call.';
  const lines = ['Hi' + (first ? ' ' + first : '') + ','];
  let subject;
  if (job.topic === 'booking-confirmation') {
    subject = 'Your GradHarbour ' + kind + ' is booked';
    lines.push('', 'Your ' + call.minutes + '-minute ' + kind + ' with GradHarbour is booked.');
  } else if (job.topic === 'booking-reminder') {
    subject = 'Reminder: your GradHarbour ' + kind + ' is tomorrow';
    lines.push('', 'This is a reminder of your ' + kind + ' with GradHarbour.');
  } else if (job.topic === 'booking-moved') {
    subject = 'Your GradHarbour ' + kind + ' has a new time';
    lines.push('', 'Your ' + kind + ' with GradHarbour has moved to a new time.');
  } else {
    subject = 'Your GradHarbour ' + kind + ' is cancelled';
    lines.push('', 'Your ' + kind + ' on ' + when + ' is cancelled.', '', 'Book a new time any day: ' + site.origin + '/book-call',
      '', 'GradHarbour', site.origin);
    return { payload: { to: [call.email], replyTo: site.email, subject, text: lines.join('\n') } };
  }
  lines.push('', 'When: ' + when, 'Where: ' + where);
  if (manage) lines.push('', 'Need to move or cancel it? Use this private link: ' + manage);
  lines.push('', 'Questions? Reply to this email.', '', 'GradHarbour', site.origin);
  const title = 'GradHarbour ' + kind;
  // Without a Google Calendar invite (Calendar off or not working), the email carries its own calendar file.
  const ics = call.calendarEventId ? null : crmIcs(call, site, title, [where, manage ? 'Move or cancel: ' + manage : ''].filter(Boolean).join('\n'));
  return { payload: { to: [call.email], replyTo: site.email, subject, text: lines.join('\n'), ...(ics ? { ics, icsName: 'gradharbour-call.ics' } : {}) } };
}

async function crmRenderCalendar(env, job, site) {
  const call = await stmt(env.DB, `SELECT ${CRM_CALL_FIELDS} FROM intro_calls WHERE id = ?`, job.refId).first();
  if (!call) return { skip: 'the booking was removed' };
  const end = new Date(Date.parse(call.startsAt) + call.minutes * 60000).toISOString();
  if (job.topic === 'calendar-create') {
    if (call.status !== 'booked') return { skip: 'the call is no longer booked' };
    if (call.calendarEventId) return { skip: 'the event already exists' };
    const manage = await crmManageUrl(env, call, site);
    const kind = call.kind === 'session' ? '1-on-1 session' : 'intro call';
    return { payload: { callId: call.id, summary: 'GradHarbour ' + kind + ' (' + (call.name || call.email) + ')', start: call.startsAt, end,
      timeZone: 'Europe/Dublin', guest: { email: call.email, name: call.name || '' },
      description: ['Your ' + call.minutes + '-minute ' + kind + ' with GradHarbour. Join with the Google Meet link in this invite.',
        manage ? 'Move or cancel: ' + manage : '', 'Booked on ' + site.origin].filter(Boolean).join('\n\n') } };
  }
  if (!call.calendarEventId) return { skip: 'there is no calendar event' };
  if (job.topic === 'calendar-move') {
    if (call.status !== 'booked') return { skip: 'the call is no longer booked' };
    return { payload: { eventId: call.calendarEventId, start: call.startsAt, end, timeZone: 'Europe/Dublin' } };
  }
  if (call.status !== 'cancelled') return { skip: 'the call was not cancelled' };
  return { payload: { eventId: call.calendarEventId } };
}

// ---------- Operations routes (the role check is in worker.mjs, see staffNeed in staff.mjs) ----------
async function crmStaffRoute(request, env, url, user) {
  const { pathname, searchParams } = url;
  const method = request.method;
  if (pathname === '/api/staff/crm/settings') {
    if (method === 'GET') return crmSettingsView(env);
    if (method === 'PUT') return crmSaveSettings(request, env, user);
    fail(405, 'Use GET or PUT for settings.');
  }
  if (pathname === '/api/staff/crm/person' && method === 'GET') return crmPerson(env, user, searchParams);
  if (pathname === '/api/staff/crm/templates' && method === 'GET') return crmTemplates(env);
  if (pathname === '/api/staff/crm/channels' && method === 'GET') return crmChannels(env, searchParams);
  if (pathname === '/api/staff/crm/export' && method === 'GET') return crmExport(env, user, searchParams);
  const spam = pathname.match(/^\/api\/staff\/contact\/([^/]+)\/spam$/);
  if (spam && method === 'PATCH') return crmMarkSpam(request, env, user, decodePath(spam[1]));
  if (/^\/api\/staff\/(tasks|projects)(\/|$)/.test(pathname)) return crmTasksRoute(request, env, url, user);
  // The contacts database: people, companies, lists and imports (crm-records.mjs).
  if (pathname.startsWith('/api/staff/crm/')) return recRoute(request, env, url, user);
  return null;
}
