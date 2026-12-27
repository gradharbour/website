function siteSettings(env) {
  const email = cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL);
  const controller = String(env.GRADHARBOUR_DATA_CONTROLLER ?? '').trim().slice(0, 160);
  const git = String(env.GRADHARBOUR_GITHUB_URL ?? '').trim();
  const githubUrl = /^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}(?:\/[a-z0-9_-][a-z0-9_.-]{0,99})?\/?$/i.test(git) ? git : null;
  const signupEnabled = Boolean(email && controller && env.GRADHARBOUR_EARLY_ACCESS === 'true'
    && typeof env.GRADHARBOUR_SIGNUP_KEY === 'string' && env.GRADHARBOUR_SIGNUP_KEY.length >= 32);
  const whatsappNumber = String(env.GRADHARBOUR_WHATSAPP_NUMBER ?? '').trim().replace(/[ ()-]/g, '');
  const whatsappUrl = /^\+?[1-9]\d{7,14}$/.test(whatsappNumber)
    ? 'https://wa.me/' + whatsappNumber.replace(/^\+/, '')
    : null;
  return { email, controller, githubUrl, signupEnabled, whatsappUrl };
}

async function earlyAccess(request, env) {
  if (request.method !== 'POST') fail(405, 'Use POST to sign up.');
  if (!siteSettings(env).signupEnabled) fail(404, 'Early access is currently closed.');
  if (request.headers.get('Origin') !== new URL(request.url).origin) fail(403, 'Open the signup form on GradHarbour.');
  const data = await readJson(request, 2048);
  if (data.website) return json({ saved: true });
  const email = cleanEmail(data.email);
  if (!email) fail(422, 'Enter a valid email address and try again.');
  if (data.consent !== true) fail(422, 'Choose whether to receive launch updates.');

  await limitPublicForm(request, env.DB, env.GRADHARBOUR_SIGNUP_KEY, 'signup');
  await run(stmt(env.DB, `INSERT INTO early_access_signups (email, created_at, consent_version)
    VALUES (?, ?, 'early-access-v2') ON CONFLICT(email) DO NOTHING`, email, now()));
  return json({ saved: true });
}

// The first four groups of an IPv6 address, written out in full ('2001:db8::1' -> '2001:db8:0:0').
function ipv6Prefix64(ip) {
  const [head, tail = ''] = ip.toLowerCase().split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = ip.includes('::') && tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':');
}

// Daily cron (wrangler.jsonc, 08:00 UTC), so old records go on time even when no form arrives. The periods are the ones
// in the privacy notice, "How long we keep it" (dist/privacy.html and dist/data-privacy.html): change them together.
// - Website messages: RETENTION_DAYS (facts.mjs).
// - Fit-check and CV-result leads: 12 months after their last update, unless the person became a customer.
// - Free call bookings: 12 months after the call, unless their lead became a customer or was updated in the last 12
//   months. Customers' sessions (candidate_id set) stay with the account, and go when it is deleted (ON DELETE CASCADE).
// - Rate-limit entries: everything before the current 15-minute window (limitPublicForm reads only that window).
const KEEP_LEADS_DAYS = 365;
async function publicCleanup(env) {
  const at = Date.now();
  const before = (days) => new Date(at - days * 86400000).toISOString();
  const leads = before(KEEP_LEADS_DAYS);
  const results = await batch(env.DB, [
    stmt(env.DB, 'DELETE FROM public_enquiries WHERE created_at < ?', before(RETENTION_DAYS)),
    stmt(env.DB, `DELETE FROM intro_calls WHERE starts_at < ? AND candidate_id IS NULL AND NOT EXISTS (SELECT 1 FROM funnel_leads l
      WHERE l.id = intro_calls.lead_id AND (l.status = 'converted' OR l.updated_at >= ?))`, leads, leads),
    stmt(env.DB, "DELETE FROM funnel_leads WHERE status <> 'converted' AND updated_at < ?", leads),
    stmt(env.DB, 'DELETE FROM signup_rate_limits WHERE window < ?', Math.floor(at / 900000)),
    stmt(env.DB, 'DELETE FROM inbound_mail WHERE candidate_id IS NULL AND received_at < ?', before(RETENTION_DAYS)),
  ]);
  const [messages, calls, oldLeads, rateLimits] = results.map((result) => result.meta?.changes ?? 0);
  console.log('Daily cleanup:', JSON.stringify({ messages, calls, leads: oldLeads, rateLimits }));
  return { messages, calls, leads: oldLeads, rateLimits };
}

async function limitPublicForm(request, db, secret, form, limit = 5) {
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || ip.length > 64 || typeof secret !== 'string' || secret.length < 32) {
    fail(503, 'The form is temporarily unavailable. Please try again later.');
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  // IPv6 counts per /64: one home or phone usually holds a whole /64, so changing the last part does not reset the limit.
  // An IPv4 address (also written as ::ffff:1.2.3.4) counts on its own.
  const source = ip.includes('.') ? ip.slice(ip.lastIndexOf(':') + 1) : ip.includes(':') ? ipv6Prefix64(ip) : ip;
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(form + ':' + source));
  const bucket = Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const window = Math.floor(Date.now() / 900000);
  const [usage] = await batch(db, [
    stmt(db, `INSERT INTO signup_rate_limits (bucket, window, attempts) VALUES (?, ?, 1)
      ON CONFLICT(bucket, window) DO UPDATE SET attempts = attempts + 1
      WHERE attempts < ? RETURNING attempts`, bucket, window, limit),
    stmt(db, 'DELETE FROM signup_rate_limits WHERE window < ?', window - 1),
  ]);
  if (!usage.results?.length) fail(429, 'Too many attempts. Try again in a few minutes.');
}

const CONTACT_FORM_TYPE = 'application/x-www-form-urlencoded';
const CONTACT_SERVICES = new Map([
  ['pricing', 'Pricing and quotes'],
  ['job-search', 'Job Search Support'],
  ['application-support', 'Application Support'],
  ['cv', 'CV Rewrite'],
  ['linkedin', 'LinkedIn Profile Optimisation'],
  ['linkedin-posts', 'LinkedIn Daily Posts'],
  ['hr-outreach', 'HR Email Outreach'],
  ['career-launch-package', 'Career Launch Package'],
  ['interview', 'Interview preparation'],
  // Linked from the Refunds page (interview refund claims) and the privacy pages (copies and deletion of data).
  ['refund', 'Refund or cancellation'],
  ['data', 'Your data: copy or deletion'],
]);

function renderPublicEnquiryPage(html, topic) {
  const requestId = crypto.randomUUID().replace(/-/g, '');
  const form = html.replace('name="requestId" value=""', 'name="requestId" value="' + requestId + '"');
  if (!CONTACT_SERVICES.has(topic)) return form;
  return form.replace('<option value="' + topic + '">', '<option value="' + topic + '" selected>');
}

async function enquiryIdFor(requestId, booking, email, message) {
  if (!requestId) return crypto.randomUUID();
  const data = new TextEncoder().encode(JSON.stringify([requestId, booking, email, message]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  // Keep the existing 36-character reference format used by staff pagination.
  const key = Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [key.slice(0, 8), key.slice(8, 12), key.slice(12, 16), key.slice(16, 20), key.slice(20)].join('-');
}

function isNativeContactPost(request) {
  return request.method === 'POST' && contentType(request) === CONTACT_FORM_TYPE;
}

function contactFormPage(env, status, message, booking = false) {
  const address = siteSettings(env).email || COMPANY_EMAIL_DEFAULT;
  const title = booking
    ? (status === 201 ? 'Session request sent' : 'Session request could not be sent')
    : (status === 201 ? 'Message sent' : 'Message could not be sent');
  const returnPath = booking ? '/book' : '/contact';
  const returnLabel = booking ? 'Return to booking' : 'Return to Contact';
  const text = message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return new Response(`<!doctype html><html lang="en-IE">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${PAGE_FADE}
<meta name="robots" content="noindex"><title>${title} | GradHarbour</title>
<script src="/theme.js"></script><link rel="stylesheet" href="/hirebridge.css"></head>
<body><main class="section shell"><div class="contact-panel"><div>
<h1>${title}</h1><p>${text}</p></div>
<a class="button secondary" href="${ returnPath }">${ returnLabel }</a>
<a href="mailto:${encodeURIComponent(address).replace(/%40/i, '@')}">Email GradHarbour</a>
</div></main></body></html>`, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

async function publicContact(request, env, booking = false) {
  if (request.method !== 'POST') fail(405, 'Use POST to send a message.');
  if (request.headers.get('Origin') !== new URL(request.url).origin) fail(403, 'Open the form on GradHarbour.');
  const native = isNativeContactPost(request);
  const data = native
    ? Object.fromEntries(new URLSearchParams(new TextDecoder().decode(await readBody(request, 24576))))
    : await readJson(request, 8192);
  const successMessage = booking
    ? 'Session request received. We aim to reply by email within two working days to arrange a time.'
    : 'Message received. We aim to reply by email within two working days.';
  const confirmation = () => native
    ? contactFormPage(env, 201, successMessage, booking)
    : json({ saved: true }, 201);
  if (data.website) {
    await crmCountBlocked(env.DB, 'bot');
    return confirmation();
  }
  const message = field(data.message, 'Message', 1500, true);
  if (message.length < 10) fail(422, 'Please enter at least 10 characters.');
  const service = booking ? 'session' : (field(data.service, 'Enquiry type', 40) || 'general');
  const serviceLabel = booking ? 'Career session request' : CONTACT_SERVICES.get(service);
  if (service !== 'general' && !serviceLabel) fail(422, 'Choose a listed enquiry type.');
  const enteredEmail = field(data.email, 'Reply email', 254, true);
  const email = cleanEmail(enteredEmail);
  if (!email) fail(422, 'Enter a valid reply email.');
  const topic = booking ? field(data.service, 'Session topic', 40) : '';
  const topicLabel = topic && CONTACT_SERVICES.get(topic);
  if (topic && !topicLabel) fail(422, 'Choose a listed session topic.');
  const name = field(data.name, 'Your name', 100, booking);
  const availability = booking ? field(data.availability, 'Preferred time', 120) : '';
  const inboxFields = [serviceLabel];
  if (name) inboxFields.push('Name: ' + name);
  if (availability) inboxFields.push('Preferred time: ' + availability);
  if (topicLabel) inboxFields.push('Topic: ' + topicLabel);
  const inboxMessage = inboxFields.filter(Boolean).concat(message).join('\n\n');
  const requestId = field(data.requestId, 'Submission reference', 32);
  if (requestId && !/^[0-9a-f]{32}$/.test(requestId)) fail(422, 'Reload the form and try again.');
  const enquiryId = await enquiryIdFor(requestId, booking, email, inboxMessage);
  if (requestId && await stmt(env.DB, 'SELECT id FROM public_enquiries WHERE id = ?', enquiryId).first()) {
    return confirmation();
  }
  // Spam, fake-email and bot checks, and where the person came from (crm.mjs).
  const screen = await crmScreen(env, { data, email, name, text: [message, availability].join('\n') });
  await limitPublicForm(request, env.DB, env.GRADHARBOUR_CONTACT_KEY, 'contact');
  const createdAt = now();
  const writes = [
    stmt(env.DB, `INSERT INTO public_enquiries (id, reply_email, message, created_at, customer_name, spam_status, spam_reasons, source, source_detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`, enquiryId, email, inboxMessage, createdAt, name || null,
    screen.spamStatus, screen.spamReasons, screen.source, screen.sourceDetail),
    stmt(env.DB, 'DELETE FROM public_enquiries WHERE created_at < ?', new Date(Date.now() - RETENTION_DAYS * 86400000).toISOString()),
  ];
  // The customer's receipt (formReceipt, crm.mjs). Without the bridge, a session request keeps the booking-mail pair
  // (the team's copy and the customer's), as before.
  const receipt = booking && !crmBridgeOn(env)
    ? (bookingMailAddress(env) && screen.spamStatus !== 'spam' ? await sessionRequestMail(env, enquiryId, createdAt) : null)
    : await formReceipt(env, enquiryId, email, createdAt, screen.spamStatus);
  if (receipt) writes.push(receipt);
  const alert = await crmAlertJob(env, booking ? 'session-request' : 'message', enquiryId, createdAt, screen.spamStatus);
  if (alert) writes.push(alert);
  await batch(env.DB, writes);
  return confirmation();
}
