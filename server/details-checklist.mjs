// The details checklist (Deepak, 13 Dec 2026: "a check list of information we need to ask customers, and it can be updated with new
// info"). One list of what Apply Desk needs from a customer, in seven groups, built from the saved service profile, the CV, the job
// mailbox, the team's standing OK and a few ticks. Each item is done, missing or out of date, with a plain reason.
// Routes:
//   GET  /api/me/details-checklist                                 the customer's own list
//   POST /api/me/details-checklist/tick                            body { item, done } the customer ticks "Indeed account on the job email" or "LinkedIn mail forwarded"
//   POST /api/me/applydesk/account-access                          body { allow } the consent to use their LinkedIn or Indeed account (gradharbour-account-access-v1)
//   GET  /api/staff/candidates/:id/details-checklist               'ops'  the same list for the customer file
//   POST /api/staff/candidates/:id/details-checklist/ask           'ops'  one email and one dashboard notice listing the open items, once a day
//   POST /api/staff/candidates/:id/details-checklist/tick          'ops'  body { item, done } the team ticks "Job email added to LinkedIn" after a test
// Response: { items: [{ key, label, group, status: 'done' | 'missing' | 'out-of-date', why, required }], complete, required, open, updatedAt, answers, accountAccess }.
// answers: the merged answers (customerKnownAnswers), in the application form's shape.
// complete: every required item is done. required: how many items are required. Ticks and the consent are rows in automation_state
// (details-tick:<candidate>:<item>, account-access:<candidate>), so no migration is needed; every change is audited.
const ACCOUNT_ACCESS_CONSENT = 'gradharbour-account-access-v1';
const ACCOUNT_ACCESS_TEXT = 'Team may sign in to my LinkedIn / Indeed to apply. LinkedIn and Indeed may ask for extra checks or restrict an account used from another device.';
const DETAILS_CV_DAYS = 180;
const DETAILS_VISA_DAYS = 30;
const DETAILS_JOB_DAYS = 120;
const DETAILS_STAFF_TICKS = new Map([['job-email-linkedin', 'job email added to LinkedIn']]);
const DETAILS_CUSTOMER_TICKS = new Map([['indeed-job-email', 'Indeed account on the job email'], ['linkedin-forwarded', 'LinkedIn mail forwarded to the job email']]);
const detailsTickKey = (candidateId, item) => 'details-tick:' + candidateId + ':' + item;
const accountAccessKey = (candidateId) => 'account-access:' + candidateId;

// True when the customer has given the consent to use their LinkedIn or Indeed account and not withdrawn it.
async function accountAccessGranted(db, candidateId) {
  return Boolean(await stmt(db, 'SELECT 1 AS yes FROM automation_state WHERE key = ?', accountAccessKey(candidateId)).first());
}

// Whole days from today (Dublin) to an ISO date: negative when it is in the past.
const detailsDaysUntil = (date) => Math.round((Date.parse(date.slice(0, 10) + 'T00:00:00Z') - Date.parse(todayInDublin() + 'T00:00:00Z')) / 86400000);
const detailsDaysSince = (iso) => Math.floor((Date.now() - Date.parse(iso)) / 86400000);

// One answer, asked once (QA G17, 17 Dec 2026): the same detail is asked in Profile (About you, Search preferences, LinkedIn),
// in My services (permission dates) and in the application form. The checklist and the form prefill read all of them, so a
// detail saved in any one of them counts as answered. Order: the confirmed application profile, then the saved draft, then
// the other forms. Values come back in the application form's own shape (profile_json keys).
const KNOWN_VISA_FROM_PERMISSION = { 'Stamp 1G': 'stamp-1g', 'Stamp 2': 'stamp-2', 'Stamp 4': 'stamp-4' };
const KNOWN_EDUCATION_FROM_PROFILE = { "Master's": 'master', "Bachelor's": 'bachelor', Doctorate: 'phd', Diploma: 'certificate', Other: 'other' };
const KNOWN_SENIORITY_FROM_PREFERENCES = { entry: 'Entry or graduate', mid: 'Mid-level', senior: 'Senior', lead: 'Lead or manager' };
async function customerKnownAnswers(db, candidateId, confirmed = undefined) {
  const [permission, draft, other] = await Promise.all([
    confirmed === undefined ? stmt(db, 'SELECT profile_json FROM application_permissions WHERE candidate_id = ?', candidateId).first() : { profile_json: confirmed },
    stmt(db, 'SELECT profile_json FROM onboarding_drafts WHERE candidate_id = ?', candidateId).first(),
    stmt(db, `SELECT p.name, p.location, p.education_level AS educationLevel, p.target_roles AS targetRoles, p.skills,
        s.seniority, s.minimum_annual_pay AS minimumAnnualPay, s.currency, s.permission_type AS permissionType, s.permission_end AS permissionEnd,
        l.linkedin_url AS linkedin
      FROM candidates c LEFT JOIN candidate_profiles p ON p.candidate_id = c.id LEFT JOIN candidate_search_preferences s ON s.candidate_id = c.id
      LEFT JOIN candidate_links l ON l.candidate_id = c.id WHERE c.id = ?`, candidateId).first(),
  ]);
  const parse = (value) => { try { return JSON.parse(value || '{}') || {}; } catch { return {}; } };
  const p = typeof permission?.profile_json === 'string' ? parse(permission.profile_json) : {};
  const d = parse(draft?.profile_json);
  const o = other || {};
  const blank = (value) => value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);
  const known = { ...d };
  for (const [key, value] of Object.entries(p)) if (!blank(value) || blank(known[key])) known[key] = value;
  const fill = (key, value) => { if (blank(known[key]) && !blank(value)) known[key] = typeof value === 'string' ? value.trim() : value; };
  fill('name', o.name);
  fill('roles', o.targetRoles);
  fill('locations', o.location);
  fill('skills', o.skills);
  fill('linkedin', o.linkedin);
  fill('seniority', KNOWN_SENIORITY_FROM_PREFERENCES[o.seniority]);
  if (o.currency === 'EUR') fill('minimumPay', o.minimumAnnualPay);
  fill('visaType', KNOWN_VISA_FROM_PERMISSION[o.permissionType]);
  if (!SERVICE_VISA_NO_EXPIRY.includes(known.visaType)) fill('visaExpiry', o.permissionEnd);
  fill('educationLevel', KNOWN_EDUCATION_FROM_PROFILE[o.educationLevel]);
  return known;
}

async function detailsChecklist(db, candidateId) {
  const [permission, cv, mailbox, settings, access, ticks] = await Promise.all([
    stmt(db, 'SELECT mode, profile_json, updated_at FROM application_permissions WHERE candidate_id = ?', candidateId).first(),
    getCv(db, candidateId),
    jobMailboxRow(db, candidateId),
    applydeskSettings(db),
    accountAccessGranted(db, candidateId),
    // A plain prefix match (live 17 Dec 2026: the LIKE ... ESCAPE form failed on D1 on every load, so the checklist answered 503).
    all(stmt(db, 'SELECT key FROM automation_state WHERE substr(key, 1, length(?1)) = ?1', 'details-tick:' + candidateId + ':')),
  ]);
  // Every answer the customer gave, wherever they gave it (customerKnownAnswers).
  const p = await customerKnownAnswers(db, candidateId, permission?.profile_json ?? null);
  const ticked = new Set(ticks.map((row) => row.key.slice(detailsTickKey(candidateId, '').length)));
  const text = (key) => String(p[key] ?? '').trim();
  const items = [];
  // status: done | missing | out-of-date. Required items count towards `complete`.
  const add = (group, key, label, status, why, required) => items.push({ key, label, group, status, why: status === 'done' ? '' : why, required: Boolean(required) });
  const answered = (group, key, label, value, required, why = 'Not answered yet.') => add(group, key, label, value ? 'done' : 'missing', required ? why : 'Optional. ' + why, required);
  const hasPermission = Boolean(permission);
  const visaType = text('visaType');
  const visaNeedsDate = Boolean(visaType) && !SERVICE_VISA_NO_EXPIRY.includes(visaType);

  answered('Contact', 'phone', 'Phone', text('phone'), true);
  answered('Contact', 'city', 'City or county', text('city'), true);
  add('Contact', 'job-email', 'Job email connected', mailbox && !mailbox.disconnected_at ? 'done' : 'missing', 'Connect a separate job-search Gmail in Profile.', false);
  // The LinkedIn and Indeed items show only while their public wording is live (or the customer already gave it).
  if (settings.accountAccessLive || access) add('Contact', 'job-email-linkedin', 'Job email added to LinkedIn', ticked.has('job-email-linkedin') ? 'done' : 'missing', 'Our team ticks this after a test sign-in.', access);

  answered('Right to work', 'visa-type', 'Visa or residence status', visaType, true);
  if (!SERVICE_VISA_NO_EXPIRY.includes(visaType)) {
    const expiry = text('visaExpiry');
    const days = expiry ? detailsDaysUntil(expiry) : null;
    if (!expiry) add('Right to work', 'visa-expiry', 'Permission valid until', 'missing', 'Not answered yet.', visaNeedsDate);
    else if (days < 0) add('Right to work', 'visa-expiry', 'Permission valid until', 'out-of-date', 'This date is in the past. Enter your new permission date.', true);
    else if (days <= DETAILS_VISA_DAYS) add('Right to work', 'visa-expiry', 'Permission valid until', 'out-of-date', 'This ends within ' + DETAILS_VISA_DAYS + ' days (in ' + days + '). Update it when you have your new date.', true);
    else add('Right to work', 'visa-expiry', 'Permission valid until', 'done', '', true);
  }
  answered('Right to work', 'sponsorship', 'Sponsorship', ['needs', 'no'].includes(p.sponsorship), true);

  const jobAge = hasPermission ? detailsDaysSince(text('jobWantedAt') || permission.updated_at) : 0;
  for (const [key, label] of [['roles', 'Target roles'], ['locations', 'Locations']]) {
    if (text(key) && jobAge >= DETAILS_JOB_DAYS) add('Job wanted', key, label, 'out-of-date', 'Not confirmed for over ' + DETAILS_JOB_DAYS + ' days. Check it is still what you want and save.', true);
    else answered('Job wanted', key, label, text(key), true);
  }
  answered('Job wanted', 'work-modes', 'Work arrangements', text('workModes'), false);
  answered('Job wanted', 'seniority', 'Experience level', text('seniority'), false);
  answered('Job wanted', 'minimum-pay', 'Minimum salary', Number.isSafeInteger(p.minimumPay), false);
  answered('Job wanted', 'expected-pay', 'Expected salary (EUR per year)', Number.isSafeInteger(p.expectedPay), true);
  answered('Job wanted', 'notice-period', 'Notice period', text('noticePeriod'), true);
  const start = text('startDate');
  if (start && start < todayInDublin()) add('Job wanted', 'start-date', 'Earliest start date', 'out-of-date', 'This date is in the past. Enter a new one or clear it.', false);
  else answered('Job wanted', 'start-date', 'Earliest start date', start, false);
  answered('Job wanted', 'exclusions', 'Excluded employers', text('exclusions'), false);

  if (!cv) add('Background', 'cv', 'CV uploaded', 'missing', 'Upload your CV.', true);
  else if (detailsDaysSince(cv.createdAt) >= DETAILS_CV_DAYS) add('Background', 'cv', 'CV uploaded', 'out-of-date', 'Your CV is over ' + DETAILS_CV_DAYS + ' days old. Upload a fresh one if anything changed.', true);
  else add('Background', 'cv', 'CV uploaded', 'done', '', true);
  answered('Background', 'experience', 'Experience summary', text('experience'), true);
  answered('Background', 'facts', 'Confirmed CV facts', text('facts'), true);
  answered('Background', 'skills', 'Verified skills', text('skills'), false);
  answered('Background', 'education-level', 'Highest education', text('educationLevel'), true);
  answered('Background', 'education-subject', 'Subject', text('educationSubject'), true);
  answered('Background', 'education-school', 'College or university', text('educationSchool'), true);
  answered('Background', 'education-year', 'Year finished', Number.isSafeInteger(p.educationYear), true);
  answered('Background', 'current-title', 'Current job title', text('currentTitle'), false, 'Leave it blank if you are not working.');
  answered('Background', 'current-employer', 'Current employer', text('currentEmployer'), false, 'Leave it blank if you are not working.');
  answered('Background', 'languages', 'Languages and level', Array.isArray(p.languages) && p.languages.length, false, 'English is assumed.');

  answered('Links', 'linkedin', 'LinkedIn profile', text('linkedin'), false);
  answered('Links', 'portfolio', 'Portfolio or website', text('portfolio'), false);
  if (settings.accountAccessLive || access) add('Links', 'indeed-job-email', 'Indeed account on the job email', ticked.has('indeed-job-email') ? 'done' : 'missing', 'Tick this when your Indeed account uses your job email.', access);
  if (settings.accountAccessLive || access) add('Links', 'linkedin-forwarded', 'LinkedIn mail forwarded to the job email', ticked.has('linkedin-forwarded') ? 'done' : 'missing', 'Optional. Forward your LinkedIn mail to your job email.', false);

  answered('Extras', 'relocate', 'Willing to relocate', text('relocate'), false);
  answered('Extras', 'driving-licence', 'Full driving licence', text('drivingLicence'), false);
  // The form's default is prefer-not-to-say, so an older profile without the key counts as that answer.
  add('Extras', 'diversity', 'Diversity questions', 'done', '', false);

  const active = permission?.mode === 'active';
  const consent = (key, label) => add('Consents', key, label, active ? 'done' : 'missing', 'Confirm your profile and permission in Profile.', true);
  consent('consent-facts', 'I confirmed my CV facts are accurate');
  consent('consent-apply', 'GradHarbour may submit eligible applications for me');
  consent('consent-tailor', 'GradHarbour may tailor my documents from my facts');
  // Hidden until the new public wording is live, unless the customer already gave it.
  if (settings.accountAccessLive || access) add('Consents', 'account-access', 'Team may sign in to my LinkedIn / Indeed to apply', access ? 'done' : 'missing', 'Optional. Tick it in Profile if you want us to use your own accounts.', false);

  const open = items.filter((entry) => entry.required && entry.status !== 'done').length;
  // answers: the merged answers behind the list, so the application form can prefill what was already given elsewhere.
  const { jobWantedAt: _jobWantedAt, country: _country, ...answers } = p;
  return { items, complete: open === 0, required: items.filter((entry) => entry.required).length, open, updatedAt: permission?.updated_at ?? null, answers,
    accountAccess: { id: ACCOUNT_ACCESS_CONSENT, live: settings.accountAccessLive, granted: access, text: ACCOUNT_ACCESS_TEXT } };
}

// A tick on one of the items kept in automation_state. Idempotent: ticking twice is one row and one audit entry.
async function detailsTick(request, env, user, candidateId, staff) {
  const db = env.DB;
  const data = await readJson(request, 500);
  const allowed = staff ? DETAILS_STAFF_TICKS : DETAILS_CUSTOMER_TICKS;
  if (!allowed.has(data.item)) fail(422, 'Choose one of: ' + [...allowed.keys()].join(', ') + '.');
  if (typeof data.done !== 'boolean') fail(422, 'Say whether it is done.');
  const key = detailsTickKey(candidateId, data.item);
  const at = now();
  const label = allowed.get(data.item);
  const audit = (action) => staff ? auditStaff(db, user, action, candidateId, at, true) : trackActivity(db, 'customer', user, action, candidateId, at, { candidateId, afterWrite: true });
  user.tracked = true;
  await batch(db, data.done
    ? [stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO NOTHING RETURNING key', key, JSON.stringify({ at, by: user.email }), at),
      audit((staff ? 'Marked ' : 'Customer marked ') + label)]
    : [stmt(db, 'DELETE FROM automation_state WHERE key = ?', key), audit((staff ? 'Cleared ' : 'Customer cleared ') + label)]);
  return json({ checklist: await detailsChecklist(db, candidateId) });
}

// The customer's consent to use their LinkedIn or Indeed account. Giving it needs the new wording to be live; withdrawing is always one click.
async function detailsAccountAccess(request, env, user) {
  const db = env.DB;
  const data = await readJson(request, 300);
  if (typeof data.allow !== 'boolean') fail(422, 'Say whether you allow it.');
  const at = now();
  user.tracked = true;
  if (data.allow) {
    if (!(await applydeskSettings(db)).accountAccessLive) fail(409, BLOCK_NOT_LIVE);
    await batch(db, [
      stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO NOTHING RETURNING key', accountAccessKey(user.id), JSON.stringify({ consent: ACCOUNT_ACCESS_CONSENT, at }), at),
      trackActivity(db, 'customer', user, 'Customer allowed the team to use their LinkedIn or Indeed account (' + ACCOUNT_ACCESS_CONSENT + ')', user.id, at, { candidateId: user.id, afterWrite: true }),
    ]);
  } else {
    await batch(db, [
      stmt(db, 'DELETE FROM automation_state WHERE key = ?', accountAccessKey(user.id)),
      trackActivity(db, 'customer', user, 'Customer withdrew the team\'s use of their LinkedIn or Indeed account (' + ACCOUNT_ACCESS_CONSENT + ')', user.id, at, { candidateId: user.id, afterWrite: true }),
    ]);
  }
  return json({ checklist: await detailsChecklist(db, user.id) });
}

// "Ask the customer to update": one email naming only the open items (required and missing, or out of date) and one notice on their
// dashboard. The key is per customer per day, so a second press the same day sends nothing.
async function detailsAsk(env, user, candidateId) {
  const db = env.DB;
  const info = await stmt(db, 'SELECT c.email FROM candidates c WHERE c.id = ? AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id = c.id)', candidateId).first();
  if (!info) fail(404, 'No customer has this ID.');
  const open = (await detailsChecklist(db, candidateId)).items.filter((entry) => !DETAILS_STAFF_TICKS.has(entry.key) && (entry.status === 'out-of-date' || (entry.required && entry.status === 'missing')));
  if (!open.length) fail(409, 'Nothing is missing or out of date.');
  const at = now();
  const key = 'details-ask:' + candidateId + ':' + todayInDublin();
  if (!await stmt(db, 'INSERT INTO automation_state (key, value, updated_at) VALUES (?1, ?2, ?2) ON CONFLICT(key) DO NOTHING RETURNING key', key, at).first()) return json({ sent: false, already: true });
  const lines = open.map((entry) => '- ' + entry.label + (entry.status === 'out-of-date' ? ' (' + entry.why + ')' : ''));
  const body = 'To keep your applications going we need a few details from you:\n\n' + lines.join('\n') + `\n\nPlease update them in your GradHarbour dashboard, Profile: ${automationOrigin(env)}/dashboard#profile`
    + customerSignOff();
  try {
    await serviceMailSend(env, { idempotencyKey: key, to: info.email, subject: 'A few details we need for your applications', body });
  } catch (error) {
    console.error('Details email failed:', error?.name || 'Error');
    await stmt(db, 'DELETE FROM automation_state WHERE key = ?', key).run();
    fail(502, 'The email could not be sent. Try again in a few minutes.');
  }
  const id = crypto.randomUUID();
  await batch(db, [
    stmt(db, 'INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) VALUES (?, ?, ?, ?, ?, ?)', id, candidateId, 'Please update your details for Apply Desk', at, body, at),
    stmt(db, 'INSERT INTO support_replies (message_id, reply, created_at, actor_email) VALUES (?, ?, ?, ?)', id, body, at, user.email),
    auditStaff(db, user, 'Asked the customer to update their details (' + open.length + ' items)', candidateId, at),
  ]);
  return json({ sent: true, items: open.map((entry) => entry.key) });
}

async function detailsStaffRoute(request, env, url, user) {
  const match = url.pathname.match(/^\/api\/staff\/candidates\/([^/]+)\/details-checklist(?:\/(ask|tick))?$/);
  if (!match) return null;
  const id = decodePath(match[1]);
  if (!await stmt(env.DB, 'SELECT id FROM candidates WHERE id = ?', id).first()) fail(404, 'No customer has this ID.');
  if (!match[2]) {
    if (request.method !== 'GET') fail(405, 'Use GET to read the details checklist.');
    return json(await detailsChecklist(env.DB, id));
  }
  if (request.method !== 'POST') fail(405, 'Use POST for this action.');
  return match[2] === 'ask' ? detailsAsk(env, user, id) : detailsTick(request, env, user, id, true);
}
