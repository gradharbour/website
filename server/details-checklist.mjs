// The details checklist (Deepak, 13 Dec 2026: "a check list of information we need to ask customers, and it can be updated with new
// info"). One list of what ApplyJet needs from a customer: every answer of the form (DETAILS_FORM), the CV, the job mailbox and a few
// ticks. It asks for details only, never for a consent or an approval (Deepak, 23 Dec 2026). Each item is done, missing or out of date, with
// a plain reason. The customer has the same list on their page, in GET /api/me/details (customer-dashboard.mjs).
// Routes:
//   GET  /api/staff/candidates/:id/details-checklist               'ops'  the list for the customer's window, and twins: other customers with the same phone number ([name])
//   POST /api/staff/candidates/:id/details-checklist/ask           'ops'  one email and one dashboard notice listing the open items, once a day
//   POST /api/staff/candidates/:id/details-checklist/tick          'ops'  body { item, done } the team ticks "Job email added to LinkedIn" after a test
// Response: { items: [{ key, label, group, status: 'done' | 'missing' | 'out-of-date', why, required }], complete, required, open, updatedAt, answers }.
// answers: the merged answers (customerKnownAnswers), in the application form's shape.
// complete: every required item is done. required: how many items are required. Ticks are rows in automation_state
// (details-tick:<candidate>:<item>), so no migration is needed; every change is audited.

// The form, in the order of the page: the answer's name in profile_json, its label, the part of the form it is asked in, and whether our
// team needs it before it can apply. The page has the same labels (check-customer-page.mjs compares them). The list has one item for each,
// under the same name in small letters: visaType is visa-type.
const DETAILS_FORM = [
  ['name', 'Full name', 'Contact', true], ['phone', 'Phone', 'Contact', true], ['city', 'City or county', 'Contact', true],
  ['lives', 'Country you live in', 'Contact'],
  ['linkedin', 'LinkedIn profile', 'Contact'], ['portfolio', 'Portfolio or website', 'Contact'],
  ['country', 'Country you look for work in', 'Right to work', true], ['visaType', 'Visa or residence status', 'Right to work', true], ['visaExpiry', 'Permission valid until', 'Right to work', true],
  ['authorised', 'Authorised to work where you apply', 'Right to work', true], ['sponsorship', 'Sponsorship', 'Right to work', true],
  ['workRight', 'Note on your right to work', 'Right to work', true], ['more', 'Other countries', 'Other countries'],
  ['roles', 'Target roles', 'Job wanted', true], ['locations', 'Locations', 'Job wanted', true], ['workModes', 'Work arrangements', 'Job wanted'],
  ['seniority', 'Experience level', 'Job wanted'], ['expectedPay', 'Expected salary (EUR per year)', 'Job wanted', true],
  ['minimumPay', 'Minimum salary (EUR per year)', 'Job wanted'], ['noticePeriod', 'Notice period', 'Job wanted', true],
  ['startDate', 'Earliest start date', 'Job wanted'], ['relocate', 'Willing to relocate', 'Job wanted'], ['exclusions', 'Employers to leave out', 'Job wanted'],
  ['experience', 'Experience summary', 'Experience and education', true], ['facts', 'CV text', 'Experience and education', true],
  ['skills', 'Skills', 'Experience and education'], ['currentTitle', 'Current job title', 'Experience and education'],
  ['currentEmployer', 'Current employer', 'Experience and education'], ['educationLevel', 'Highest education', 'Experience and education', true],
  ['educationSubject', 'Subject', 'Experience and education', true], ['educationSchool', 'College or university', 'Experience and education', true],
  ['educationYear', 'Year finished', 'Experience and education', true], ['languages', 'Languages and level', 'Experience and education'],
  ['drivingLicence', 'Full driving licence', 'More answers'], ['diversity', 'Diversity questions', 'More answers'],
  ['mail', 'Application emails', 'Emails'],
];
// What only the team writes down, for the application forms (staff-customer-setup.js).
const DETAILS_TEAM = ['industries', 'commute', 'employmentTypes', 'programmeTypes', 'availability', 'answers'];
const DETAILS_OPTIONAL_WHY = { currentTitle: 'Leave it blank if you are not working.', currentEmployer: 'Leave it blank if you are not working.', languages: 'English is assumed.' };

// Whether the form asks this: the end date only for a status that has one, the note only for "Other", which says nothing by itself.
function detailsAsked(key, profile) {
  if (key === 'visaExpiry') return Boolean(profile.visaType) && !SERVICE_VISA_NO_EXPIRY.includes(profile.visaType);
  if (key === 'more') return Boolean(profile.more?.length);
  return key !== 'workRight' || profile.visaType === 'other';
}
function detailsGiven(key, profile) {
  const value = profile[key];
  if (key === 'sponsorship') return ['needs', 'no'].includes(value);
  if (key === 'authorised') return ['yes', 'no'].includes(value);
  if (['expectedPay', 'minimumPay', 'educationYear'].includes(key)) return Number.isSafeInteger(value);
  if (key === 'languages' || key === 'more') return Array.isArray(value) && value.length > 0;
  if (key === 'country') return true; // Ireland, until somebody chooses another one
  // The form's default is prefer-not-to-say, so an older form without the answer counts as that one.
  if (key === 'diversity') return true;
  return /[^\s,;]/.test(String(value ?? '')); // a list of only commas names no role
}
// Pay is in the money of the country it is for: "Expected salary (GBP per year)".
const detailsLabel = (label, country) => label.replace('EUR', landMoney(country || 'IE') || 'EUR');
const detailsKey = (key) => key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
// The label of an answer that goes into a form in this country: the pay stands in the money of that country, as its amount does.
const detailsLabelIn = (item, country) => detailsLabel(DETAILS_FORM.find(([key]) => detailsKey(key) === item.key)?.[1] || item.label, country);
// What a further country still needs before a form there can be filled in without a person.
function detailsLandGaps(row) {
  const dated = row.visaType && !SERVICE_VISA_NO_EXPIRY.includes(row.visaType);
  return [['authorised', 'authorised to work there'], ['visaType', 'visa or residence status'], ['visaExpiry', 'permission valid until', !dated], ['sponsorship', 'sponsorship'], ['expectedPay', 'expected salary']]
    .filter(([key, , no]) => !no && (row[key] == null || row[key] === '')).map(([, words]) => words);
}
// The answers our team needs that are not there yet, as rows of DETAILS_FORM.
function detailsMissing(profile) {
  return DETAILS_FORM.filter(([key, , , needed]) => needed && detailsAsked(key, profile) && !detailsGiven(key, profile));
}

const DETAILS_CV_DAYS = 180;
const DETAILS_VISA_DAYS = 30;
const DETAILS_JOB_DAYS = 120;
const DETAILS_STAFF_TICKS = new Map([['job-email-linkedin', 'job email added to LinkedIn']]);
const DETAILS_CUSTOMER_TICKS = new Map([['indeed-job-email', 'Indeed account on the job email'], ['linkedin-forwarded', 'LinkedIn mail forwarded to the job email']]);
const detailsTickKey = (candidateId, item) => 'details-tick:' + candidateId + ':' + item;

// Whole days from today (Dublin) to an ISO date: negative when it is in the past.
const detailsDaysUntil = (date) => Math.round((Date.parse(date.slice(0, 10) + 'T00:00:00Z') - Date.parse(todayInDublin() + 'T00:00:00Z')) / 86400000);
const detailsDaysSince = (iso) => Math.floor((Date.now() - Date.parse(iso)) / 86400000);

// One answer, asked once (QA G17, 17 Dec 2026). There is one form now, but until 23 Dec 2026 a customer could also give a detail in the
// account's profile or the search preferences, so those still count. Order: the saved form, then its draft, then the older records.
// Values come back in the form's own shape (profile_json keys).
const KNOWN_VISA_FROM_PERMISSION = { 'Stamp 1G': 'stamp-1g', 'Stamp 2': 'stamp-2', 'Stamp 4': 'stamp-4' };
const KNOWN_EDUCATION_FROM_PROFILE = { "Master's": 'master', "Bachelor's": 'bachelor', Doctorate: 'phd', Diploma: 'certificate', Other: 'other' };
// The level in the one word that the job search reads. Until 23 Dec 2026 the form took free text ("Entry", "Mid-level").
const DETAILS_LEVELS = [['entry', /entry|graduate|junior|intern|trainee/i], ['lead', /lead|manager|director|head|principal/i], ['senior', /senior/i], ['mid', /mid/i]];
const detailsLevel = (text) => DETAILS_LEVELS.find(([, words]) => words.test(text))?.[0] ?? text;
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
  fill('seniority', o.seniority);
  if (!blank(known.seniority)) known.seniority = detailsLevel(known.seniority);
  if (o.currency && o.currency === landMoney(known.country || 'IE')) fill('minimumPay', o.minimumAnnualPay);
  fill('visaType', KNOWN_VISA_FROM_PERMISSION[o.permissionType]);
  if (!SERVICE_VISA_NO_EXPIRY.includes(known.visaType)) fill('visaExpiry', o.permissionEnd);
  fill('educationLevel', KNOWN_EDUCATION_FROM_PROFILE[o.educationLevel]);
  return known;
}

// Other customers with this phone number. A number belongs to one person: the team looks whose it is before a form gets it. The customer's own page never says this.
async function detailsTwins(db, candidateId, phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length < 7) return [];
  return (await all(stmt(db, `SELECT COALESCE(${CUSTOMER_NAME}, c.email) AS name FROM application_permissions a JOIN candidates c ON c.id = a.candidate_id ${CUSTOMER_NAME_JOINS} WHERE a.candidate_id <> ?1
    AND ${recLastDigits("a.profile_json ->> 'phone'")} = ?2 ORDER BY 1 LIMIT 3`, candidateId, digits.slice(-9)))).map((row) => row.name);
}

async function detailsChecklist(db, candidateId) {
  const [permission, cv, mailbox, settings, ticks] = await Promise.all([
    stmt(db, 'SELECT mode, profile_json, updated_at FROM application_permissions WHERE candidate_id = ?', candidateId).first(),
    getCv(db, candidateId),
    jobAddressRow(db, candidateId),
    applydeskSettings(db),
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

  // Answers that were right once and may not be any more.
  const late = {};
  const until = text('visaExpiry') ? detailsDaysUntil(text('visaExpiry')) : null;
  if (until !== null && until < 0) late.visaExpiry = 'This date is in the past. Enter your new permission date.';
  else if (until !== null && until <= DETAILS_VISA_DAYS) late.visaExpiry = 'This ends within ' + DETAILS_VISA_DAYS + ' days (in ' + until + '). Update it when you have your new date.';
  if (permission && detailsDaysSince(text('jobWantedAt') || permission.updated_at) >= DETAILS_JOB_DAYS) {
    late.roles = late.locations = 'Not updated for over ' + DETAILS_JOB_DAYS + ' days. Check it is still what you want and save.';
  }
  // A town of another country says nobody whether they may work there: that country gets its own answers.
  const [away] = fitAbroad(p)?.away || [];
  if (away) late.locations = `${away.name} is in ${landWords(away.land)}. Add that country under Other countries.`;
  if (text('startDate') && text('startDate') < todayInDublin()) late.startDate = 'This date is in the past. Enter a new one or clear it.';
  for (const [key, label, group, needed] of DETAILS_FORM) {
    // A date without a status is shown too: it was given in an older form.
    if (key === 'mail' || !(detailsAsked(key, p) || (key === 'visaExpiry' && until !== null && !text('visaType')))) continue;
    const why = DETAILS_OPTIONAL_WHY[key] || 'Not answered yet.';
    const given = detailsGiven(key, p);
    add(group, detailsKey(key), detailsLabel(label, p.country), !given ? 'missing' : late[key] ? 'out-of-date' : 'done',
      given ? late[key] : needed ? why : 'Optional. ' + why, needed);
  }

  // One line for each further country. What is missing there stops nobody at home: a form in that country asks a person.
  for (const row of p.more || []) {
    const gaps = detailsLandGaps(row), left = row.visaExpiry ? detailsDaysUntil(row.visaExpiry) : null, old = left !== null && left < 0;
    add('Other countries', 'country-' + row.country.toLowerCase(), landName(row.country), gaps.length ? 'missing' : old ? 'out-of-date' : 'done', gaps.length ? 'Not answered yet: ' + gaps.join(', ') + '.' : 'The permission date is in the past. Enter the new one.', false);
  }
  if (!cv) add('CV', 'cv', 'CV uploaded', 'missing', 'Upload your CV.', true);
  else if (detailsDaysSince(cv.createdAt) >= DETAILS_CV_DAYS) add('CV', 'cv', 'CV uploaded', 'out-of-date', 'Your CV is over ' + DETAILS_CV_DAYS + ' days old. Upload a fresh one if anything changed.', true);
  else add('CV', 'cv', 'CV uploaded', 'done', '', true);

  add('Job email', 'application-email', 'Email for applications', mailbox?.jobsEmail ? 'done' : 'missing', 'Optional. A new address that you use only for applications. Our team reads the answers of employers there.', false);
  add('Job email', 'job-email', 'Job email connected', mailbox?.heard ? 'done' : 'missing', 'Our team connects it with you, once you have given the address.', false);
  // The LinkedIn and Indeed items show only while the owner has them on (Settings, accountAccessLive). They are never required.
  if (settings.accountAccessLive) {
    const tick = (item, label, why) => add('Job email', item, label, ticked.has(item) ? 'done' : 'missing', why, false);
    tick('job-email-linkedin', 'Job email added to LinkedIn', 'Our team ticks this after a test log-in.');
    tick('indeed-job-email', 'Indeed account on the job email', 'Optional. Tick this when your Indeed account uses your job email.');
    tick('linkedin-forwarded', 'LinkedIn mail forwarded to the job email', 'Optional. Forward your LinkedIn mail to your job email.');
  }

  const open = items.filter((entry) => entry.required && entry.status !== 'done').length;
  // answers: the merged answers behind the list, so the form is filled with what was already given.
  const { jobWantedAt: _jobWantedAt, ...answers } = p;
  return { items, complete: open === 0, required: items.filter((entry) => entry.required).length, open, updatedAt: permission?.updated_at ?? null, answers };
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
  const body = 'To keep your applications going we need a few details from you:\n\n' + lines.join('\n') + `\n\nPlease update them in your GradHarbour dashboard, under Details: ${automationOrigin(env)}/dashboard#profile`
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
    stmt(db, 'INSERT INTO support_messages (id, candidate_id, message, created_at, reply, replied_at) VALUES (?, ?, ?, ?, ?, ?)', id, candidateId, 'Please update your details', at, body, at),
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
    const list = await detailsChecklist(env.DB, id);
    return json({ ...list, twins: await detailsTwins(env.DB, id, list.answers.phone) });
  }
  if (request.method !== 'POST') fail(405, 'Use POST for this action.');
  return match[2] === 'ask' ? detailsAsk(env, user, id) : detailsTick(request, env, user, id, true);
}
