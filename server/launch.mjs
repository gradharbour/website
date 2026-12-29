// Launch checklist and company details (Operations > Settings). Owner only ('settings' in staffNeed).
// - GET /api/staff/launch: what the website needs before launch, each item green or red. It says only whether a secret
//   or binding is set, never its value. The four engine switches are shown read-only: this page never turns them on.
//   Outside tasks (licence, prices, solicitor...) cannot be checked by the site, so the owner ticks them (PUT).
// - GET/PUT /api/staff/company: the legal name, CRO number, registered address and location shown in the public footer
//   and on Terms and Privacy (through /api/site-info). Saved under crm_settings 'company', with a version check.

const COMPANY_FIELDS = [['legalName', 'Company name', 160], ['croNumber', 'CRO number', 8],
  ['registeredAddress', 'Registered address', 200], ['location', 'Based in', 80]];
const COMPANY_STALE = 'Someone else changed the company details. Reload to see them.';

// Work the site cannot check. Ids are kept with each tick in crm_settings 'launch_outside'.
const LAUNCH_OUTSIDE = [
  ['solicitor', 'A solicitor has read the Terms, Privacy and Refunds pages'],
  ['licence', 'Checked with a solicitor whether an employment agency licence is needed, and have it if so'],
  ['prices', 'Prices and what each service includes are agreed by both founders'],
  ['payments', 'A way to take payment is chosen and set up'],
  ['google', 'Google sign-in is verified by Google (OAuth consent screen)'],
  ['support-mail', 'support@ mail reaches the team (MX records checked before Email Routing)'],
  ['job-mailbox', 'The job-search Gmail address is chosen'],
  ['submissions-ok', 'Both founders agreed in writing when real employer submissions may start'],
];

const launchSet = (value, min = 16) => typeof value === 'string' && value.trim().length >= min;

async function companyDetails(db) {
  let saved = {};
  try {
    const row = await stmt(db, "SELECT value FROM crm_settings WHERE key = 'company'").first();
    saved = row ? JSON.parse(row.value) : {};
  } catch (error) {
    console.warn('Company details not read', error?.name || 'Error');
  }
  return Object.fromEntries(COMPANY_FIELDS.map(([key]) => [key, typeof saved[key] === 'string' ? saved[key] : '']));
}

async function companyView(env) {
  const row = await stmt(env.DB, "SELECT updated_at AS updatedAt FROM crm_settings WHERE key = 'company'").first();
  return json({ company: await companyDetails(env.DB), version: row?.updatedAt ?? '' });
}

async function companySave(request, env, user) {
  const data = await readJson(request, 2000);
  const company = {};
  for (const [key, label, max] of COMPANY_FIELDS) {
    // Left out is not the same as cleared: an empty text clears a detail, a missing one is refused (QA 23 Dec 2026, G9).
    if (!Object.hasOwn(data, key)) fail(422, label + ' is missing.');
    const value = field(data[key], label, max);
    if (/[\r\n]/.test(value)) fail(422, label + ' must be on one line.');
    company[key] = value;
  }
  if (company.croNumber && !/^\d{1,8}$/.test(company.croNumber)) fail(422, 'The CRO number is digits only.');
  if (data.version !== undefined && typeof data.version !== 'string') fail(422, 'Send the version you last saw.');
  const at = now();
  const [saved] = await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('company', ?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      WHERE ?4 IS NULL OR crm_settings.updated_at = ?4 RETURNING key`, JSON.stringify(company), user.email, at, data.version ?? null),
    trackActivity(env.DB, 'staff', user, 'Changed company details', 'company', at, { afterWrite: true }),
  ]);
  if (!saved.results?.length) fail(409, COMPANY_STALE);
  return companyView(env);
}

async function launchOutside(db) {
  let saved = {};
  try {
    const row = await stmt(db, "SELECT value FROM crm_settings WHERE key = 'launch_outside'").first();
    saved = row ? JSON.parse(row.value) : {};
  } catch (error) {
    console.warn('Launch ticks not read', error?.name || 'Error');
  }
  return LAUNCH_OUTSIDE.map(([id, label]) => {
    const tick = saved[id];
    const done = Boolean(tick && typeof tick.at === 'string');
    return { id, label, done, doneBy: done ? tick.by : null, doneAt: done ? tick.at : null };
  });
}

async function launchView(env) {
  const db = env.DB;
  const [company, published, team, desk, outside] = await Promise.all([
    companyDetails(db),
    stmt(db, "SELECT COUNT(*) AS total FROM kb_entries WHERE state = 'published'").first(),
    crmTeam(env),
    applydeskSettings(db),
    launchOutside(db),
  ]);
  const site = siteSettings(env);
  const item = (group, id, label, ok, detail, required = true) => ({ group, id, label, ok: Boolean(ok), detail, required });
  const items = [
    item('website', 'sign-in', 'Google sign-in', env.GRADHARBOUR_ACCOUNT_SIGN_IN === 'google'
      && launchSet(env.GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID, 4) && launchSet(env.GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET, 8),
      'GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID and _SECRET in the host\'s secret settings'),
    item('website', 'owner', 'Owner account', ownerEmails(env).length > 0, 'GRADHARBOUR_OWNER_EMAIL'),
    item('website', 'passwords', 'Email and password sign-in', launchSet(env.GRADHARBOUR_PASSWORD_KEY)
      && launchSet(env.GRADHARBOUR_LOGIN_MAIL_KEY) && launchSet(env.GRADHARBOUR_LOGIN_MAIL_URL, 8),
      'GRADHARBOUR_PASSWORD_KEY, GRADHARBOUR_LOGIN_MAIL_KEY and GRADHARBOUR_LOGIN_MAIL_URL'),
    item('website', 'mail', 'Customer emails', launchSet(env.GRADHARBOUR_RESEND_KEY), 'GRADHARBOUR_RESEND_KEY'),
    item('website', 'contact', 'Contact and booking forms', launchSet(env.GRADHARBOUR_CONTACT_KEY), 'GRADHARBOUR_CONTACT_KEY'),
    item('website', 'booking-mail', 'Booking emails', launchSet(env.GRADHARBOUR_BOOKING_MAIL_KEY), 'GRADHARBOUR_BOOKING_MAIL_KEY'),
    item('website', 'bridge', 'Company Gmail bridge', launchSet(env.GRADHARBOUR_BRIDGE_KEY), 'GRADHARBOUR_BRIDGE_KEY (docs/CRM.md)'),
    item('website', 'storage', 'CV storage', Boolean(env.BUCKET), 'R2 binding BUCKET'),
    item('website', 'vault', 'Portal accounts vault', launchSet(env.GRADHARBOUR_PORTAL_VAULT_KEY), 'GRADHARBOUR_PORTAL_VAULT_KEY'),
    item('website', 'signing', 'Automation webhooks signed', launchSet(env.AUTOMATION_SIGNING_SECRET), 'AUTOMATION_SIGNING_SECRET'),
    item('website', 'whatsapp', 'WhatsApp connected', waConnected(env) && waWebhookReady(env),
      'WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN'),
    item('website', 'ai', 'AI drafts for WhatsApp replies', launchSet(env.ANTHROPIC_API_KEY), 'ANTHROPIC_API_KEY (optional)', false),
    item('website', 'feed', 'People feed from the scraper', launchSet(env.GRADHARBOUR_FEED_KEY, 32), 'GRADHARBOUR_FEED_KEY (optional)', false),
    item('business', 'company', 'Company details on the site', COMPANY_FIELDS.every(([key]) => company[key]),
      'Fill them in below: they show in the footer and on Terms and Privacy'),
    item('business', 'public-email', 'Public email address', Boolean(site.email), 'GRADHARBOUR_PUBLIC_EMAIL'),
    item('business', 'knowledge', 'Knowledge library published', (published?.total ?? 0) > 0,
      (published?.total ?? 0) + ' entries published (Workflow > Knowledge library)'),
    item('business', 'team', 'Team members added', team.length > 1, team.length + ' people with access (Team)', false),
  ];
  const switches = [
    { id: 'submissions', label: 'Real employer submissions', on: env.GRADHARBOUR_SUBMISSIONS_ENABLED === 'true' },
    { id: 'cloudLive', label: 'Cloud applying', on: desk.cloudLive },
    { id: 'cloudCodes', label: 'Emailed codes typed by the cloud browser', on: desk.cloudCodes },
    { id: 'windowLive', label: 'Real customers in the ApplyJet window', on: desk.windowFor.length > 0 },
    { id: 'accountAccessLive', label: 'Account access wording', on: desk.accountAccessLive },
  ];
  const required = items.filter((entry) => entry.required);
  const ok = items.filter((entry) => entry.ok).length;
  return json({ ready: required.every((entry) => entry.ok) && outside.every((entry) => entry.done),
    counts: { ok, todo: items.length - ok }, items, switches, outside });
}

async function launchTick(request, env, user) {
  const data = await readJson(request, 500);
  if (!LAUNCH_OUTSIDE.some(([id]) => id === data.id)) fail(422, 'Choose a task from the list.');
  if (typeof data.done !== 'boolean') fail(422, 'Done must be on or off.');
  let saved = {};
  try {
    const row = await stmt(env.DB, "SELECT value FROM crm_settings WHERE key = 'launch_outside'").first();
    saved = row ? JSON.parse(row.value) : {};
  } catch { saved = {}; }
  const at = now();
  if (data.done) saved[data.id] = { by: user.email, at };
  else delete saved[data.id];
  await batch(env.DB, [
    stmt(env.DB, `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ('launch_outside', ?1, ?2, ?3)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    JSON.stringify(saved), user.email, at),
    trackActivity(env.DB, 'staff', user, data.done ? 'Ticked a launch task' : 'Unticked a launch task', data.id, at, { afterWrite: true }),
  ]);
  return launchView(env);
}

async function launchRoute(request, env, url, user) {
  const { pathname } = url;
  if (pathname === '/api/staff/launch') {
    if (request.method === 'GET') return launchView(env);
    if (request.method === 'PUT') return launchTick(request, env, user);
    fail(405, 'Use GET or PUT for the launch checklist.');
  }
  if (pathname === '/api/staff/company') {
    if (request.method === 'GET') return companyView(env);
    if (request.method === 'PUT') return companySave(request, env, user);
    fail(405, 'Use GET or PUT for the company details.');
  }
  return null;
}
