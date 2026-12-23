// The team takes every decision (Deepak, 23 Dec 2026: "no approval taken from customer"). A customer gives us their details and a CV;
// saving them turns Application Support on. No permission, consent or approval is asked for: not for a role, not for a tailored CV and
// not for a new CV. They can pause or stop applications, and start them again with one press.
// Minutes the customer's own "paused" or "stopped" email waits, so a quick off and on sends nothing (serviceAccount).
const SERVICE_OFF_MAIL_MINUTES = 10;
const SERVICE_LABELS = ['submitted', 'interview', 'rejected', 'offer', 'withdrawn'];
const serviceFuture = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
const serviceWords = (value) => [...new Set(String(value).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}+#]{2,}/gu) || [])];
const serviceList = (value, label, max) => field(value, label, max).split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
const serviceHex = async (value) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), (byte) => byte.toString(16).padStart(2, '0')).join('');

// Application answers (Task 16): what job portals ask besides the CV. They sit in the saved profile (profile_json).
// Visa fields are for portal questions only; they never reach a CV or a cover letter.
const SERVICE_VISA_TYPES = ['eu-eea-uk', 'stamp-4', 'stamp-1g', 'stamp-2', 'critical-skills', 'general-employment', 'other'];
const SERVICE_VISA_NO_EXPIRY = ['eu-eea-uk', 'stamp-4'];
const SERVICE_NOTICE = ['immediate', '1-week', '2-weeks', '1-month', '2-months', '3-months'];
const SERVICE_EDUCATION = ['secondary', 'certificate', 'bachelor', 'master', 'phd', 'other'];
const SERVICE_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'];

// An optional choice: empty is allowed, anything else must be one of the values.
function serviceChoice(value, allowed, label) {
  const text = field(value, label, 40);
  if (text && !allowed.includes(text)) fail(422, 'Choose a valid ' + label.toLowerCase() + '.');
  return text;
}

function serviceDate(value, label) {
  const text = field(value, label, 10);
  if (!text) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + 'T00:00:00Z') : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) fail(422, 'Enter a valid date for ' + label.toLowerCase() + '.');
  return text;
}

function serviceWhole(value, label, min, max) {
  if (value === '' || value == null) return null;
  const number = typeof value === 'number' ? value : /^\d{1,8}$/.test(String(value).trim()) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < min || number > max) fail(422, 'Enter ' + label.toLowerCase() + ' as a whole number from ' + min + ' to ' + max + '.');
  return number;
}

function serviceAnswersProfile(data, draft, minimumPay) {
  const phone = field(data.phone, 'Phone', 40);
  const digits = phone.replace(/\D/g, '').length;
  if (phone && (!/^\+?[\d\s().-]+$/.test(phone) || digits < 7 || digits > 20)) fail(422, 'Enter a phone number with 7 to 20 digits.');
  const visaType = serviceChoice(data.visaType, SERVICE_VISA_TYPES, 'Visa or residence status');
  // Stamp 4 and EU/EEA/UK have no end date: a leftover date from an earlier choice is dropped.
  const visaExpiry = SERVICE_VISA_NO_EXPIRY.includes(visaType) ? '' : permissionEndCheck(serviceDate(data.visaExpiry, 'Permission valid until'));
  if (!draft && visaType && !SERVICE_VISA_NO_EXPIRY.includes(visaType) && !visaExpiry) fail(422, 'Enter the date your permission is valid until.');
  const expectedPay = serviceWhole(data.expectedPay, 'Expected salary', 1, 10000000);
  if (expectedPay !== null && minimumPay !== null && expectedPay < minimumPay) fail(422, 'Expected salary cannot be lower than your minimum salary.');
  const languages = data.languages == null || data.languages === '' ? [] : data.languages;
  if (!Array.isArray(languages) || languages.length > 10) fail(422, 'List up to 10 languages.');
  const cleanLanguages = languages.map((entry) => {
    if (!entry || typeof entry !== 'object') fail(422, 'Each language needs a name and a level.');
    const language = field(entry.language, 'Language', 60, true);
    if (!SERVICE_LEVELS.includes(entry.level)) fail(422, 'Choose a level from A1 to C2, or native.');
    return { language, level: entry.level };
  });
  const diversity = data.diversity == null || data.diversity === '' ? 'prefer-not' : data.diversity;
  if (!['prefer-not', 'answer-own'].includes(diversity)) fail(422, 'Choose how to answer diversity questions.');
  return { phone, city: field(data.city, 'City or county', 80), visaType, visaExpiry, noticePeriod: serviceChoice(data.noticePeriod, SERVICE_NOTICE, 'Notice period'),
    startDate: serviceDate(data.startDate, 'Earliest start date'), expectedPay, currentTitle: field(data.currentTitle, 'Current job title', 120),
    currentEmployer: field(data.currentEmployer, 'Current employer', 120), educationLevel: serviceChoice(data.educationLevel, SERVICE_EDUCATION, 'Highest education'),
    educationSubject: field(data.educationSubject, 'Subject', 120), educationSchool: field(data.educationSchool, 'College or university', 160),
    educationYear: serviceWhole(data.educationYear, 'Year finished', 1960, 2035), languages: cleanLanguages,
    relocate: serviceChoice(data.relocate, ['yes', 'no'], 'Willing to relocate'), drivingLicence: serviceChoice(data.drivingLicence, ['yes', 'no'], 'Full driving licence'),
    portfolio: httpsUrl(data.portfolio, 'Portfolio or website'), diversity };
}

// The required application answers a profile still lacks, as customer labels. Apply Desk does not start until the list is empty.
function serviceAnswersMissing(profile) {
  const p = profile || {};
  const blank = (key) => p[key] == null || String(p[key]).trim() === '';
  const gaps = [['phone', 'Phone'], ['city', 'City or county'], ['visaType', 'Visa or residence status']].filter(([key]) => blank(key)).map(([, label]) => label);
  if (!blank('visaType') && !SERVICE_VISA_NO_EXPIRY.includes(p.visaType) && blank('visaExpiry')) gaps.push('Permission valid until');
  for (const [key, label] of [['noticePeriod', 'Notice period'], ['expectedPay', 'Expected salary'], ['educationLevel', 'Highest education'], ['educationSubject', 'Subject'],
    ['educationSchool', 'College or university'], ['educationYear', 'Year finished']]) if (blank(key)) gaps.push(label);
  return gaps;
}

// A save that omits the application answers (the staff set-up form) keeps what the customer already saved: omitted keys come from the previous profile.
const SERVICE_ANSWER_KEYS = ['phone', 'city', 'visaType', 'visaExpiry', 'noticePeriod', 'startDate', 'expectedPay', 'currentTitle', 'currentEmployer', 'educationLevel',
  'educationSubject', 'educationSchool', 'educationYear', 'languages', 'relocate', 'drivingLicence', 'portfolio', 'diversity'];
function serviceKeepAnswers(data, ...previous) {
  const rows = previous.filter(Boolean).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  let kept = {};
  for (const row of rows) { try { kept = { ...JSON.parse(row.profile_json || '{}'), ...kept }; } catch { /* ignore */ } }
  const merged = { ...data };
  for (const key of SERVICE_ANSWER_KEYS) if (data[key] === undefined && kept[key] !== undefined) merged[key] = kept[key];
  return merged;
}

function serviceProfile(data,draft=false) {
  const values = {};
  for (const [key, label, max] of [
    ['name','Name',120], ['roles','Target roles',400], ['locations','Locations',400],
    ['workRight','Work authorisation',600], ['facts','Confirmed CV facts',12000],
    ['skills','Verified skills',1500], ['experience','Experience',500],
    ['exclusions','Excluded employers',1500], ['answers','Reusable answers',4000],
    ['industries','Industries',400], ['commute','Acceptable commute',300], ['availability','Availability',500],
    ['workModes','Work arrangements',100], ['seniority','Experience level',80], ['employmentTypes','Employment types',120],
    ['programmeTypes','Programme preferences',120],
  ]) values[key] = field(data[key], label, max, !draft && ['name','roles','locations','workRight','facts','experience'].includes(key));
  const salary = data.minimumPay === '' || data.minimumPay == null ? null : Number(data.minimumPay);
  if (salary !== null && (!Number.isSafeInteger(salary) || salary < 1 || salary > 10000000)) fail(422, 'Enter a valid minimum annual salary in euro.');
  if (!(draft?['','needs','no']:['needs','no']).includes(data.sponsorship) || !(draft?['','yes','no']:['yes','no']).includes(data.authorised) ||
      !['each','digest','none'].includes(data.mail)) fail(422, 'Choose work eligibility, sponsorship and email preferences.');
  if (!draft && (!serviceList(values.roles, 'Target roles', 400).length || !serviceList(values.locations, 'Locations', 400).length)) fail(422, 'Enter at least one role and location.');
  const dailyLimit = data.dailyLimit == null || data.dailyLimit === '' ? 5 : Number(data.dailyLimit);
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 20) fail(422, 'Choose a daily limit from 1 to 20.');
  const linkedin = httpsUrl(data.linkedin,'LinkedIn profile');
  if (linkedin && !['www.linkedin.com','linkedin.com'].includes(new URL(linkedin).hostname)) fail(422,'Enter your LinkedIn profile URL.');
  // jobWantedAt: when the roles and locations were last saved (the checklist asks again after 120 days).
  return { ...values, country: 'IE', minimumPay: salary, sponsorship: data.sponsorship, authorised: data.authorised, mail: data.mail,
    linkedin,dailyLimit,availabilityReplies:data.availabilityReplies === true, ...serviceAnswersProfile(data, draft, salary), jobWantedAt: draft ? '' : now() };

}

// What saved details still need before applications can start again, in the words of the form: the empty required answers by
// their labels, or what is wrong with an answer. Empty when they are complete.
const SERVICE_REQUIRED = [['name', 'Full name'], ['experience', 'Experience summary'], ['facts', 'Verified experience, education and achievements'],
  ['roles', 'Target roles'], ['locations', 'Preferred locations'], ['authorised', 'Authorised to work where you are applying'],
  ['workRight', 'Work authorisation details'], ['sponsorship', 'Sponsorship']];
function serviceDetailsGap(profile) {
  const p = profile || {};
  const empty = SERVICE_REQUIRED.filter(([key]) => !String(p[key] ?? '').trim()).map(([, label]) => label);
  if (empty.length) return 'Some details are missing: ' + empty.join(', ') + '. Fill them in and press "Save my details" first.';
  try { serviceProfile({ ...p, mail: p.mail || 'each' }); } catch (error) { return error.message + ' Then press "Save my details" first.'; }
  return '';
}

async function serviceDraft(request,env,user) {
  const db=env.DB;
  const cv=await getCv(db,user.id);
  if (request.method==='GET') {
    const row=await stmt(db,'SELECT cv_id,profile_json,updated_at FROM onboarding_drafts WHERE candidate_id=?',user.id).first();
    return json({draft:row?{cvId:row.cv_id,profile:JSON.parse(row.profile_json),updatedAt:row.updated_at}:null});
  }
  // The customer can throw a saved draft away (Profile, "Discard saved progress"). The saved details are not touched.
  if (request.method==='DELETE') {
    await run(stmt(db,'DELETE FROM onboarding_drafts WHERE candidate_id=?',user.id));
    return json({deleted:true});
  }
  if (request.method!=='PUT') fail(405,'Use PUT to save a draft.');
  if (await stmt(db,'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id=?',user.id).first()) fail(409,'This account has requested deletion.');
  const input=await readJson(request,30000);
  const {one}=readTogether(db);
  const [draft,permission]=await Promise.all(['onboarding_drafts','application_permissions'].map(table=>
    one(`SELECT profile_json,updated_at FROM ${table} WHERE candidate_id=?`,user.id)));
  const savedLinkedin=await linkedinInForm(db,user.id,input,draft,permission);
  const profile=serviceProfile(input,true);
  const at=now();
  const [,saved]=await batch(db,[ensureCandidate(db,user),
    stmt(db,"INSERT INTO onboarding_drafts VALUES (?,?,?,?) ON CONFLICT(candidate_id) DO UPDATE SET cv_id=excluded.cv_id,profile_json=excluded.profile_json,updated_at=excluded.updated_at WHERE onboarding_drafts.updated_at=? RETURNING updated_at",
      user.id,cv?.id||'',JSON.stringify(profile),at,input.previous||''),
    // The link typed here is the customer's link everywhere, as when the team fills the form in (customer-setup.mjs; QA 23 Dec 2026, B13).
    ...linkedinFromForm(db,user,user.id,'customer',profile,savedLinkedin,'onboarding_drafts',at)]);
  if (!saved.results.length) fail(409,'This draft changed in another tab. Reload and try again.');
  // linkedin: the link the form has now. It is not the one sent when a newer one was saved while the form was open (linkedinInForm).
  return json({updatedAt:at,linkedin:profile.linkedin});
}

async function serviceLinkedInCopy(env,user) {
  const saved=await stmt(env.DB,'SELECT profile_json FROM application_permissions WHERE candidate_id=?',user.id).first();
  // The button sits inside the Profile tab's steps, so the messages name the step to finish (QA 17 Dec H14).
  if (!saved) fail(409,'Finish these steps and press "Save my details" first. The LinkedIn draft uses your saved details.');
  const profile=JSON.parse(saved.profile_json);
  const role=serviceList(profile.roles,'Target roles',400)[0];
  if (!role || !profile.experience) fail(409,'Add a target role and your experience summary in these steps, then press "Save my details".');
  const skills=serviceList(profile.skills,'Verified skills',1500).slice(0,3).join(' · ');
  const headline=['Seeking '+role+' opportunities',skills].filter(Boolean).join(' | ').slice(0,220);
  return json({headline,about:[profile.experience,'I’m looking for '+role.toLowerCase()+' opportunities where I can build on this experience.'].join('\n\n'),
    // Review and paste only: GradHarbour never signs in to LinkedIn, posts, messages or applies there (Akshay's QA, 10 Dec 2026).
    steps:'Review both drafts and change anything that is not right. Then open your own LinkedIn profile and paste the headline into your profile introduction and the About text into the About section. GradHarbour never signs in to your LinkedIn and never posts, messages or applies there for you.'});
}

async function serviceAccount(request, env, user) {
  const db = env.DB;
  const previous = await stmt(db, 'SELECT * FROM application_permissions WHERE candidate_id = ?', user.id).first();
  const cv = await getCv(db, user.id);
  if (request.method === 'GET') {
    const work = await all(stmt(db, 'SELECT d.*,f.value AS feedback,a.status AS applicationStatus FROM delegated_work d LEFT JOIN job_feedback f ON f.work_id=d.id LEFT JOIN applications a ON a.id=d.id WHERE d.candidate_id = ? ORDER BY d.next_at DESC LIMIT 100', user.id));
    const last=await stmt(db,"SELECT value FROM service_control WHERE key='last_run'").first();
    const run=last?JSON.parse(last.value):null;
    const interviews=await all(stmt(db,"SELECT e.work_id,e.category,e.received_at,e.meeting_json,e.source_thread FROM job_mail_events e JOIN delegated_work d ON d.id=e.work_id WHERE d.candidate_id=? AND e.category IN ('interview','interview-rescheduled','interview-cancelled') ORDER BY e.received_at DESC LIMIT 100",user.id));
    const interviewByWork=new Map();
    for(const event of interviews) if(!interviewByWork.has(event.work_id)) interviewByWork.set(event.work_id,event);
    const pilot=controlledPilot(env);
    const pilotMember=pilot?.candidate===user.email;
    return json({pilotMember,runnerRecent:Boolean(run?.at && Date.parse(run.at)>Date.now()-60*60000),discovery:run?.discovery || null,
      permission: previous ? { mode: previous.mode, revision: previous.revision, cvId: previous.cv_id, profile: JSON.parse(previous.profile_json), updatedAt: previous.updated_at,
        setBy: await setupSetBy(db, user.id, previous.revision) } : null,
      cv, submissionsEnabled:controlledPilotMode(env)?pilotMember && env.GRADHARBOUR_PILOT_DELIVERY_ENABLED==='true':env.GRADHARBOUR_SUBMISSIONS_ENABLED==='true', connected: controlledPilotMode(env) ? pilotMember : Boolean(env.GRADHARBOUR_SERVICE_GATEWAY && env.GRADHARBOUR_SERVICE_GATEWAY_KEY && env.GRADHARBOUR_SERVICE_RUN_KEY),
      deletion: Boolean(await stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', user.id).first()),
      work: work.map(row => ({ id:row.id, ...JSON.parse(row.vacancy_json), state:row.state, reason:row.reason, actionUrl:row.action_url,
        confirmation:row.confirmation, cvId:row.cv_id, hasCover:Boolean(row.cover_text), sentAt:row.sent_at || null,confirmedAt:row.confirmed_at || null,
        feedback:row.feedback,applicationStatus:row.applicationStatus,deliveryMethod:row.delivery_method,deliveryThread:row.delivery_thread,interview:interviewByWork.get(row.id)||null })),
    });
  }
  if (request.method !== 'PUT') fail(405, 'Use PUT to save your details or your application setting.');
  const data = await readJson(request, 30000);
  if (!['paused','withdrawn','active'].includes(data.mode)) fail(422, 'Choose an application setting.');
  if (!Number.isSafeInteger(data.revision) || data.revision !== (previous?.revision || 0)) fail(409, 'Reload the page and try again.');
  if (await stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', user.id).first()) fail(409, 'This account has requested deletion.');
  // Start again after a pause or a stop: the saved details still stand, so one press is enough, also with a newer CV.
  const resume = data.mode === 'active' && data.resume === true;
  if (resume) {
    if (!previous) fail(409, 'Save your details first, and our team can start.');
    if (!cv) fail(409, 'Upload your CV first. Our team needs it for your applications.');
    const gap = serviceDetailsGap(jsonOr(previous.profile_json, {}));
    if (gap) fail(409, gap);
  } else if (data.mode === 'active' && !cv) fail(422, 'Upload your CV first. Our team needs it for your applications.');
  // Details saved while the service is paused or stopped are kept, and the service stays as it is: only "Resume applications" or
  // "Start again" turns it on. The first save turns it on.
  const details = data.mode === 'active' && !resume;
  if (details && ['paused', 'withdrawn'].includes(previous?.mode)) data.mode = previous.mode;
  const savedLinkedin = details ? await linkedinInForm(db, user.id, data,
    await stmt(db, 'SELECT profile_json FROM onboarding_drafts WHERE candidate_id = ?', user.id).first(), previous) : '';
  const profile = details ? serviceProfile(data) : JSON.parse(previous?.profile_json || '{}');
  const at = now();
  // The customer's email when the service goes on, is paused or is stopped (service-access.mjs). A first save while
  // paused, or a save that keeps the mode, is not a change.
  const modeChanged = previous ? previous.mode !== data.mode : data.mode === 'active';
  const modeNotice = modeChanged ? 'mode-' + user.id + '-' + data.mode + '-' + at : null;
  // QA 17 Dec 2026 (G12, as the Apply Desk pause): the "paused" or "stopped" email waits SERVICE_OFF_MAIL_MINUTES, and the
  // 5-minute tick sends it then. Switching back on in that time drops it and sends no "started" email either: the customer
  // was never told it was off. A later switch-off replaces an earlier one that has not gone yet.
  const off = data.mode !== 'active';
  const sendAt = off ? new Date(Date.parse(at) + SERVICE_OFF_MAIL_MINUTES * 60000).toISOString() : at;
  const saved = (alias) => `EXISTS (SELECT 1 FROM application_permissions WHERE candidate_id = ${alias} AND updated_at = ? AND mode = ?)`;
  const untold = `SELECT 1 FROM service_mail u WHERE u.candidate_id = ? AND u.kind = 'service-mode' AND u.sent_at IS NULL AND u.next_at > ?
    AND json_extract(u.payload_json, '$.mode') IN ('paused', 'withdrawn')`;
  const [,_updated] = await batch(db, [
    ensureCandidate(db, user),
    stmt(db, "INSERT INTO application_permissions(candidate_id,mode,revision,cv_id,profile_json,updated_at) VALUES (?,?,1,?,?,?) " +
      "ON CONFLICT(candidate_id) DO UPDATE SET mode=excluded.mode,revision=application_permissions.revision+1,cv_id=excluded.cv_id,profile_json=excluded.profile_json,updated_at=excluded.updated_at WHERE application_permissions.revision=? RETURNING revision",
      user.id, data.mode, cv?.id || previous?.cv_id || '', JSON.stringify(profile), at, data.revision),
    stmt(db, 'INSERT OR IGNORE INTO application_permission_events SELECT candidate_id, revision, mode, updated_at FROM application_permissions WHERE candidate_id=? AND updated_at=?', user.id, at),
    ...(modeNotice ? [stmt(db, `INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at,payload_json) SELECT ?,?,'service-mode',?,?
      WHERE ${saved('?')} ${off ? '' : `AND NOT EXISTS (${untold})`}`,
      modeNotice, user.id, sendAt, JSON.stringify({ mode: data.mode }), user.id, at, data.mode, ...(off ? [] : [user.id, at])),
    stmt(db, `DELETE FROM service_mail WHERE id <> ? AND EXISTS (${untold} AND u.id = service_mail.id) AND ${saved('?')}`,
      modeNotice, user.id, at, user.id, at, data.mode)] : []),
    // The right-to-work answer given here shows in My services too (customer-services.mjs).
    ...(details ? [profileToPermissionWrite(db, user.id, profile),
      ...linkedinFromForm(db, user, user.id, 'customer', profile, savedLinkedin, 'application_permissions', at)].filter(Boolean) : []),
  ]);
  if (!_updated.results?.length) fail(409, 'Reload the page and try again.');
  if (!off) await accessSendNow(env, new URL(request.url).origin, modeNotice);
  if (details) await run(stmt(db,'DELETE FROM onboarding_drafts WHERE candidate_id=? AND updated_at<=?',user.id,at)); // a resume sends no form, so the saved progress stays
  return json({ mode: data.mode, revision: _updated.results[0].revision, ...(details ? { linkedin: profile.linkedin } : {}) });
}

function serviceReason(job, p) {
  if (job.country !== p.country || !job.active) return 'Vacancy is closed or outside the chosen country.';
  if (serviceList(p.exclusions, 'Excluded employers', 1500).some(name => name.toLowerCase() === job.company.toLowerCase())) return 'Employer is excluded.';
  if (!serviceList(p.locations, 'Locations', 400).some(part => ['anywhere', 'anywhere in ireland'].includes(part.toLowerCase()) || job.location.toLowerCase().includes(part.toLowerCase()))) return 'Location is outside preferences.';
  const words = serviceWords(job.role);
  if (!serviceList(p.roles, 'Target roles', 400).some(part => serviceWords(part).length && serviceWords(part).every(word => words.includes(word)))) return 'Role is outside preferences.';
  if (job.publicBoard) return '';
  if (p.authorised === 'no' && p.sponsorship !== 'needs') return 'Work authorisation is unresolved.';
  if (p.sponsorship === 'needs' && job.sponsors !== true) return 'Sponsorship is unconfirmed or unavailable.';
  if (p.minimumPay !== null && (job.currency !== 'EUR' || !Number.isSafeInteger(job.minimumPay) || job.minimumPay < p.minimumPay)) return 'Published salary does not meet the minimum or is unconfirmed.';
  if (!Array.isArray(job.required) || job.required.some(skill => typeof skill !== 'string' || !skill.trim() ||
    !(' ' + serviceWords(p.skills + ' ' + p.facts + ' ' + p.experience).join(' ') + ' ').includes(' ' + serviceWords(skill).join(' ') + ' '))) return 'A required qualification could not be verified.';
  for (const [value,actual,label] of [[p.industries,job.industry,'industry'],[p.workModes,job.workMode,'work arrangement'],
    [p.seniority,job.seniority,'experience level'],[p.employmentTypes,job.employmentType,'employment type'],[p.programmeTypes,job.programmeType,'programme type']]) {
    if (value && !serviceList(value,label,500).some(choice=>choice.toLowerCase()===actual?.toLowerCase())) return 'Preferred '+label+' is not verified for this vacancy.';
  }

  return '';
}

function serviceVacancy(raw) {
  if (!raw || typeof raw !== 'object') return null;
  try {
    return {
      employerKey:field(raw.employerKey,'Employer identifier',180,true).toLowerCase(),
      requisition:field(raw.canonicalRequisition || raw.requisition,'Employer vacancy identifier',180,true).toLowerCase(),
      aliases:Array.isArray(raw.aliases) && raw.aliases.length<=8 ? raw.aliases.map(alias=>({
        employerKey:field(alias?.employerKey,'Alias employer',180,true).toLowerCase(),
        requisition:field(alias?.requisition,'Alias vacancy',180,true).toLowerCase(),
      })) : [],
      recruiter:raw.recruiterVerified===true ? cleanEmail(raw.recruiterEmail) || '' : '',
      country:field(raw.country,'Country',2,true), company:field(raw.company,'Company',160,true),
      role:field(raw.role,'Role',150,true), location:field(raw.location,'Location',180,true),
      url:httpsUrl(raw.url,'Vacancy URL',true), active:raw.active === true,
      delegated:raw.delegated === true, sponsors:raw.sponsors === true,
      currency:raw.currency === 'EUR' ? 'EUR' : '', minimumPay:Number.isSafeInteger(raw.minimumPay) ? raw.minimumPay : null,
      required:Array.isArray(raw.required) && raw.required.length <= 30 ? raw.required.map(v => field(v,'Requirement',120,true)) : null,
      cover:raw.cover === true, personalAction: raw.personalAction ? httpsUrl(raw.personalAction,'Action link',true) : '',
      actionReason:field(raw.actionReason,'Customer action',300),
      source:field(raw.source,'Job source',100) || 'Provider',
      postedAt:typeof raw.postedAt === 'string' && !Number.isNaN(Date.parse(raw.postedAt)) ? new Date(raw.postedAt).toISOString() : '',
      industry:field(raw.industry,'Industry',100), workMode:field(raw.workMode,'Work arrangement',80),
      seniority:field(raw.seniority,'Experience level',80), employmentType:field(raw.employmentType,'Employment type',80),
      programmeType:field(raw.programmeType,'Programme type',80),
      email:raw.pilotBoard && raw.pilotInbox===CONTROLLED_PILOT_INBOX ? CONTROLLED_PILOT_INBOX : raw.employerAcceptsEmail === true ? cleanEmail(raw.email) || '' : '',
      pilotBoard:typeof raw.pilotBoard==='string' && /^[a-z0-9_-]{1,60}$/.test(raw.pilotBoard) ? raw.pilotBoard : '',
      publicBoard:typeof raw.publicBoard==='string' && /^[a-z0-9_-]{1,60}$/.test(raw.publicBoard) ? raw.publicBoard : '',
      questions:Array.isArray(raw.questions) && raw.questions.length<=30 ?
        raw.questions.map(q=>({key:field(q.key,'Question key',80,true),label:field(q.label,'Question label',180,true)})) : [{key:'unknown',label:'Review required questions in the employer form'}],

    };
  } catch { return null; }
}

function serviceReviewKey(job) {
  const {employerKey,requisition,country,company,role,location,url,active,delegated,sponsors,currency,minimumPay,required,cover,personalAction,actionReason,industry,workMode,seniority,employmentType,programmeType,email,questions,aliases,recruiter,pilotBoard}=job;
  return JSON.stringify([employerKey,requisition,country,company,role,location,url,active,delegated,sponsors,currency,minimumPay,required,cover,personalAction,actionReason,industry,workMode,seniority,employmentType,programmeType,email,questions||[],aliases||[],recruiter||'',pilotBoard||'']);
}

// The website-built CV (audit items 57, 58, 70): a one-column Irish CV that an ATS can read. It has the person's name,
// a contact line (city, phone, email, LinkedIn), then Profile, Key Skills, Experience and Education. Every line comes
// from the customer's own saved profile and confirmed facts, never from the advert. Lines with a date of birth, marital
// status, nationality, visa or similar details are left out, and there is never a photo. The Word (.docx) copy is the file
// forms get; the PDF has the same text. Both use real text bullets ("•"). The layout follows the job: graduate CVs put
// Education first, senior CVs put Experience first, tech CVs call the skills "Technical Skills" and show more of them.
const SERVICE_CV_PRIVATE = /\b(?:date of birth|d\.o\.b|dob|marital status|married|nationality|citizenship|religion|gender|ppsn?|pps number|visa|stamp\s*\d|work permit|right to work)\b|\bborn (?:on|in)\b|^\W*(?:(?:status\s*:\s*)?single|age\s*:.*|photo\s*:.*)\W*$/i;
const SERVICE_CV_DEGREE = /\b(?:BSc|BA|BEng|BComm|BCom|BBS|BBA|BSocSc|BEd|LLB|MSc|MA|MEng|MBA|MPhil|PhD|HDip|H\.Dip|Bachelor|Master|Doctorate|Degree|Diploma|Level [5-9]|Leaving Cert(?:ificate)?)\b/i;
const SERVICE_EDUCATION_LABEL = { secondary: 'Secondary school', certificate: 'Certificate', bachelor: "Bachelor's degree", master: "Master's degree", phd: 'PhD', other: '' };
const SERVICE_CV_ORDER = { standard: ['profile', 'skills', 'experience', 'education'], tech: ['profile', 'skills', 'experience', 'education'],
  graduate: ['profile', 'education', 'skills', 'experience'], senior: ['profile', 'experience', 'skills', 'education'] };

function serviceCvTemplate(job, p) {
  const role = String(job.role || '');
  if (/\b(?:senior|lead|principal|head|manager|director|vp)\b/i.test(role) || /^(?:senior|lead|manager|director|executive)/i.test(String(p.seniority || ''))) return 'senior';
  const year = Number(p.educationYear);
  if (!p.currentTitle && (/\b(?:entry|graduate|intern|internship|junior|trainee)\b/i.test(String(p.seniority || '') + ' ' + role)
    || (Number.isInteger(year) && year >= new Date().getUTCFullYear() - 2))) return 'graduate';
  if (/\b(?:developer|engineer|engineering|software|data|devops|cloud|qa|test|tester|analyst|security|it|machine learning|ai)\b/i.test(role)) return 'tech';
  return 'standard';
}

// The CV as sections of plain lines: { kind: 'text' | 'role' | 'bullet', text }. Bullets keep the customer's words and
// are ordered by how many of the job's words they share (a stable sort, so equal ones keep their order).
function serviceCvContent(job, p) {
  const relevance = new Set(serviceWords(job.role + ' ' + (job.required || []).join(' ')));
  const fit = (line) => serviceWords(line).filter((word) => relevance.has(word)).length;
  const byFit = (items) => items.map((text, index) => ({ text, index, score: fit(text) })).sort((a, b) => b.score - a.score || a.index - b.index).map((item) => item.text);
  const clean = (line) => String(line ?? '').normalize('NFC').replace(/^[\s\-–—•*·▪●◦]+/u, '').replace(/\s+/g, ' ').trim();
  const template = serviceCvTemplate(job, p);
  const facts = String(p.facts || '').split('\n').map(clean).filter((line) => line && !SERVICE_CV_PRIVATE.test(line));
  const skills = [];
  const addSkills = (text) => { for (const skill of String(text).split(/[,;]/).map(clean)) if (skill && skill.length <= 60 && !skills.some((s) => s.toLowerCase() === skill.toLowerCase())) skills.push(skill); };
  addSkills(p.skills || '');
  const education = [];
  const school = clean(p.educationSchool).toLowerCase();
  const structured = [[SERVICE_EDUCATION_LABEL[p.educationLevel] || '', clean(p.educationSubject)].filter(Boolean).join(' in '), clean(p.educationSchool),
    p.educationYear ? String(p.educationYear) : ''].filter(Boolean).join(' | ');
  if (structured) education.push(structured);
  const roles = [];
  const header = [clean(p.currentTitle), clean(p.currentEmployer)].filter(Boolean).join(' | ');
  let role = header ? { title: header, bullets: [] } : null;
  if (role) roles.push(role);
  const loose = [];
  for (const raw of facts) {
    const labelled = raw.match(/^(skills|key skills|education|titles?)\s*:\s*(.*)$/i);
    if (labelled && /skills/i.test(labelled[1])) { addSkills(labelled[2]); continue; }
    if (labelled && /titles?/i.test(labelled[1])) continue;
    const line = labelled ? clean(labelled[2]) : raw;
    if (!line) continue;
    if (labelled || (SERVICE_CV_DEGREE.test(line) && (line.includes('|') || line.length <= 140))) {
      const low = line.toLowerCase();
      if (!education.some((item) => item.toLowerCase() === low) && !(structured && school && low.includes(school))) education.push(line);
      continue;
    }
    const colon = line.indexOf(': ');
    const head = colon > 0 ? line.slice(0, colon) : line;
    if (head.includes(' | ') && head.length <= 160) {
      const same = roles.find((item) => item.title.toLowerCase() === clean(head).toLowerCase());
      role = same || { title: clean(head), bullets: [] };
      if (!same) roles.push(role);
      if (colon > 0) role.bullets.push(...line.slice(colon + 2).split(/;\s+/).map(clean).filter(Boolean).map((text) => text[0].toUpperCase() + text.slice(1)));
      continue;
    }
    (role ? role.bullets : loose).push(line);
  }
  const experience = [];
  if (loose.length) experience.push(...byFit(loose).map((text) => ({ kind: 'bullet', text })));
  for (const item of roles) experience.push({ kind: 'role', text: item.title }, ...byFit(item.bullets).map((text) => ({ kind: 'bullet', text })));
  const shown = byFit(skills).slice(0, template === 'tech' ? 12 : 8);
  const sections = {
    profile: { title: 'Profile', items: clean(p.experience) ? [{ kind: 'text', text: clean(p.experience) }] : [] },
    skills: { title: template === 'tech' ? 'Technical Skills' : 'Key Skills', items: shown.length ? [{ kind: 'text', text: shown.join(', ') }] : [] },
    experience: { title: 'Experience', items: experience },
    education: { title: 'Education', items: education.map((text) => ({ kind: 'text', text })) },
  };
  const linkedin = clean(p.linkedin).replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
  return {
    template, name: clean(p.name), headline: clean(p.currentTitle),
    contact: [clean(p.city), clean(p.phone), clean(p.email), linkedin].filter(Boolean).join(' | '),
    sections: SERVICE_CV_ORDER[template].map((key) => sections[key]).filter((section) => section.items.length),
  };
}

// The plain text of the CV, in reading order: what the keyword match reads and what a parser should get back.
function serviceCvText(cv) {
  return [cv.name, cv.headline, cv.contact, ...cv.sections.flatMap((section) => [section.title.toUpperCase(),
    ...section.items.map((item) => (item.kind === 'bullet' ? '• ' : '') + item.text)])].filter(Boolean).join('\n');
}

// "Firstname-Lastname-CV-Company.docx": letters (accents kept) and digits, joined by hyphens.
function serviceCvFilename(name, company, extension) {
  const part = (value, max) => [...String(value || '').normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')].slice(0, max).join('').replace(/-+$/, '');
  return [part(name, 80) || 'Candidate', 'CV', part(company, 60)].filter(Boolean).join('-') + '.' + extension;
}

// Three looks for the website CV (job engine v2, P3), so our customers' CVs do not all look alike: font, where the name
// sits, and the line under (classic), none (modern) or over (serif) each heading. Every look is one column, black text,
// real text bullets. The look comes from a hash of the customer id, so one customer keeps the same look on every CV.
const SERVICE_CV_LAYOUTS = {
  classic: { font: 'Calibri', align: 'center', name: 32, rule: 'bottom', pdfName: 16, pdfCenter: true },
  modern: { font: 'Arial', align: 'left', name: 36, rule: '', pdfName: 18, pdfCenter: false },
  serif: { font: 'Cambria', align: 'center', name: 34, rule: 'top', pdfName: 17, pdfCenter: true },
};

function serviceCvLayout(seed) {
  if (seed === undefined || seed === null || seed === '') return 'classic';
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(String(seed))) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return Object.keys(SERVICE_CV_LAYOUTS).sort()[hash % 3];
}

function serviceDocument(job, profile, layoutSeed) {
  const cv = { ...serviceCvContent(job, profile), layout: serviceCvLayout(layoutSeed) };
  const text = serviceCvText(cv);
  const facts = String(profile.facts || '').split('\n').map((line) => line.trim().replace(/^[-•*]\s*/, '')).filter((line) => line && !SERVICE_CV_PRIVATE.test(line));
  const relevance = new Set(serviceWords(job.role + ' ' + (job.required || []).join(' ')));
  // The letter uses the customer's own facts, the ones closest to the job first, up to the 300-word limit.
  const fitOf = (line) => serviceWords(line).filter((word) => relevance.has(word)).length;
  const ordered = facts.map((line, index) => ({ line, index })).sort((a, b) => fitOf(b.line) - fitOf(a.line) || a.index - b.index).map((item) => item.line)
    .filter((line) => !SERVICE_CV_DEGREE.test(line) || line.length > 140);
  const head = ['Dear Hiring Team,', '', 'I am applying for the ' + job.role + ' position at ' + job.company + '.', '', profile.experience];
  const tail = ['', 'Thank you for considering my application.', '', 'Kind regards,', profile.name];
  const body = [];
  for (const line of ordered) if (serviceCoverWords([...head, ...body, line, ...tail].join(' ')) <= 300) body.push(line);
  const cover = job.cover ? [...head, ...body, ...tail].join('\n') : '';
  // Keyword match of the tailored CV against the employer's listed requirements, stored with the CV version.
  return { pdf: servicePdf(cv), docx: serviceDocx(cv), text, template: cv.template, layout: cv.layout,
    filename: serviceCvFilename(profile.name, job.company, 'pdf'), docxFilename: serviceCvFilename(profile.name, job.company, 'docx'),
    cover, coverProblems: cover ? serviceCoverProblems(cover) : [], ats: atsScore(text, atsTermsFor(job)) };
}

// A cover letter is checked before anyone sees it (audit item 65): 220 to 300 words. A short engine letter is kept for
// the team to finish by hand, never sent as it is.
function serviceCoverWords(text) {
  return (String(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
}

function serviceCoverProblems(text) {
  const words = serviceCoverWords(text);
  return words < 220 || words > 300 ? ['The cover letter has ' + words + ' words. It needs 220 to 300.'] : [];
}

// ---- Word (.docx): a small, fixed set of parts in a stored (uncompressed) zip. Same input, same bytes.
const SERVICE_CRC = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
function serviceCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = SERVICE_CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function serviceZip(files) {
  const encoder = new TextEncoder();
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name);
    const data = typeof content === 'string' ? encoder.encode(content) : content;
    const crc = serviceCrc32(data);
    const head = new Uint8Array(30 + nameBytes.length);
    const h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true);
    h.setUint32(22, data.length, true); h.setUint16(26, nameBytes.length, true); h.setUint16(28, 0, true); head.set(nameBytes, 30);
    const entry = new Uint8Array(46 + nameBytes.length);
    const c = new DataView(entry.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, nameBytes.length, true); c.setUint32(42, offset, true); entry.set(nameBytes, 46);
    local.push(head, data);
    central.push(entry);
    offset += head.length + data.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const part of [...local, ...central, end]) { out.set(part, at); at += part.length; }
  return out;
}

function serviceXml(value) {
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// The Word file carries only a title ("Resume - Name") and the customer as author: no app.xml, no program name, no dates.
function serviceDocx(cv) {
  const look = SERVICE_CV_LAYOUTS[cv.layout] || SERVICE_CV_LAYOUTS.classic;
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const run = (text, props = '') => `<w:r>${props ? '<w:rPr>' + props + '</w:rPr>' : ''}<w:t xml:space="preserve">${serviceXml(text)}</w:t></w:r>`;
  const para = (text, { style = '', props = '', center = false, keep = false, list = false } = {}) => '<w:p><w:pPr>' + (style ? `<w:pStyle w:val="${style}"/>` : '')
    + (keep ? '<w:keepNext/>' : '') + (list ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : '') + (center ? '<w:jc w:val="center"/>' : '') + '</w:pPr>' + run(text, props) + '</w:p>';
  const center = look.align === 'center';
  const body = [para(cv.name, { props: '<w:b/><w:sz w:val="' + look.name + '"/>', center })];
  if (cv.headline) body.push(para(cv.headline, { props: '<w:sz w:val="22"/>', center }));
  if (cv.contact) body.push(para(cv.contact, { props: '<w:sz w:val="19"/>', center }));
  for (const section of cv.sections) {
    body.push(para(section.title.toUpperCase(), { style: 'Heading1', keep: true }));
    for (const item of section.items) {
      body.push(item.kind === 'bullet' ? para(item.text, { style: 'ListBullet', list: true }) : item.kind === 'role' ? para(item.text, { props: '<w:b/>', keep: true }) : para(item.text));
    }
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body.join('')}`
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="1021" w:bottom="850" w:left="1021" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${look.font}" w:hAnsi="${look.font}" w:eastAsia="${look.font}" w:cs="${look.font}"/>`
    + '<w:color w:val="000000"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-IE"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="40" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    + '<w:pPr><w:keepNext/>' + (look.rule ? '<w:pBdr><w:' + look.rule + ' w:val="single" w:sz="6" w:space="1" w:color="000000"/></w:pBdr>' : '')
    + '<w:spacing w:before="' + (look.rule ? 200 : 240) + '" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr>'
    + '<w:rPr><w:b/><w:color w:val="000000"/><w:sz w:val="23"/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:ind w:left="360" w:hanging="270"/></w:pPr></w:style></w:styles>';
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>`
    + '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="270"/></w:pPr>'
    + '<w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
  const core = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
    + 'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + serviceXml('Resume - ' + cv.name) + '</dc:title><dc:creator>' + serviceXml(cv.name) + '</dc:creator></cp:coreProperties>';
  return serviceZip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      + '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
      + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>'],
    ['word/document.xml', document], ['word/styles.xml', styles], ['word/numbering.xml', numbering], ['docProps/core.xml', core],
  ]);
}

// ---- PDF: Helvetica (WinAnsi) for Latin-1 text; any other letter (Łukasz, Nguyễn, Ştefan) goes through a second font
// with its own glyph names and a ToUnicode map, so the name shows and copies out exactly. A character no font can carry
// (outside the Basic Multilingual Plane, or past 223 different extra letters) becomes its closest plain letter, never a crash.
const SERVICE_WINANSI = '€\u0000‚ƒ„…†‡ˆ‰Š‹Œ\u0000Ž\u0000\u0000‘’“”•–—˜™š›œ\u0000žŸ';
// Helvetica widths (1/1000 em) for codes 32-126, for line wrapping and the extra font's widths.
const SERVICE_HELVETICA = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,
  1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,
  333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const SERVICE_GLYPHS = Object.fromEntries('Ł Lslash ł lslash Ś Sacute ś sacute Ź Zacute ź zacute Ż Zdotaccent ż zdotaccent Ą Aogonek ą aogonek Ę Eogonek ę eogonek Ć Cacute ć cacute Ń Nacute ń nacute Č Ccaron č ccaron Ř Rcaron ř rcaron Ě Ecaron ě ecaron Ů Uring ů uring Ď Dcaron ď dcaron Ť Tcaron ť tcaron Ň Ncaron ň ncaron Ő Ohungarumlaut ő ohungarumlaut Ű Uhungarumlaut ű uhungarumlaut Ğ Gbreve ğ gbreve İ Idotaccent ı dotlessi Ş Scedilla ş scedilla Ă Abreve ă abreve Ș Scommaaccent ș scommaaccent Ț Tcommaaccent ț tcommaaccent Ā Amacron ā amacron Ē Emacron ē emacron Ī Imacron ī imacron Ū Umacron ū umacron Ė Edotaccent ė edotaccent Į Iogonek į iogonek Ų Uogonek ų uogonek Ļ Lcommaaccent ļ lcommaaccent Ņ Ncommaaccent ņ ncommaaccent Ķ Kcommaaccent ķ kcommaaccent Ģ Gcommaaccent ģ gcommaaccent Đ Dcroat đ dcroat'
  .split(' ').reduce((pairs, value, index, all) => (index % 2 ? pairs : [...pairs, [value, all[index + 1]]]), []));

function serviceWinAnsi(char) {
  const point = char.codePointAt(0);
  if (point >= 32 && point <= 126) return point;
  if (point >= 160 && point <= 255) return point;
  const index = SERVICE_WINANSI.indexOf(char);
  return index >= 0 && char !== '\u0000' ? 128 + index : 0;
}

function serviceCharWidth(char, bold) {
  const point = char.codePointAt(0);
  const base = point >= 32 && point <= 126 ? SERVICE_HELVETICA[point - 32]
    : (() => { const plain = char.normalize('NFD').replace(/\p{M}/gu, '').slice(0, 1); const p = plain.codePointAt(0) || 0; return p >= 32 && p <= 126 ? SERVICE_HELVETICA[p - 32] : 556; })();
  return Math.round(base * (bold ? 1.06 : 1));
}

function servicePdf(cv) {
  const look = SERVICE_CV_LAYOUTS[cv.layout] || SERVICE_CV_LAYOUTS.classic;
  const extra = [];
  // A character the fonts can carry: [font kind, code]. Kind 0 is Helvetica WinAnsi, kind 1 the extra font.
  const encode = (char) => {
    const code = serviceWinAnsi(char);
    if (code) return [0, code];
    const point = char.codePointAt(0);
    if (point > 0xffff || /[\p{C}]/u.test(char)) return null;
    let index = extra.indexOf(char);
    if (index < 0 && extra.length < 223) { extra.push(char); index = extra.length - 1; }
    return index >= 0 ? [1, 33 + index] : null;
  };
  const fallback = (char) => {
    const plain = char.normalize('NFD');
    for (let cut = plain.length; cut > 0; cut -= 1) {
      const candidate = plain.slice(0, cut).normalize('NFC');
      if ([...candidate].length === 1 && serviceWinAnsi(candidate)) return candidate;
    }
    return '?';
  };
  const chars = (text) => Array.from(String(text), (char) => (encode(char) ? char : fallback(char)));
  const width = (text, size, bold) => chars(text).reduce((sum, char) => sum + serviceCharWidth(char, bold), 0) / 1000 * size;
  const wrap = (text, size, bold, limit) => {
    const words = String(text).split(' ');
    const lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? line + ' ' + word : word;
      if (line && width(next, size, bold) > limit) { lines.push(line); line = word; } else line = next;
      while (width(line, size, bold) > limit && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && width(line.slice(0, cut), size, bold) > limit) cut -= 1;
        lines.push(line.slice(0, cut)); line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
    return lines;
  };
  // Layout: A4, 50 pt margins. Each drawn line: { x, size, bold, text } at a y the page loop works out.
  const left = 50;
  const right = 545;
  const rows = [];
  const add = (text, { size = 10, bold = false, indent = 0, center = false, gap = 0, rule = false, bullet = false } = {}) => {
    wrap(text, size, bold, right - left - indent).forEach((line, index) => {
      const x = center ? Math.max(left, (left + right - width(line, size, bold)) / 2) : left + indent;
      rows.push({ x, size, bold, text: line, gap: index ? 0 : gap, lead: size * 1.35, bullet: bullet && !index });
    });
    if (rule) rows[rows.length - (rule === 'top' ? wrap(text, size, bold, right - left - indent).length : 1)].rule = rule;
  };
  add(cv.name, { size: look.pdfName, bold: true, center: look.pdfCenter });
  if (cv.headline) add(cv.headline, { size: 11, center: look.pdfCenter, gap: 1 });
  if (cv.contact) add(cv.contact, { size: 9.5, center: look.pdfCenter, gap: 1 });
  for (const section of cv.sections) {
    add(section.title.toUpperCase(), { size: look.rule ? 11.5 : 12, bold: true, gap: look.rule === 'top' ? 14 : 10, rule: look.rule });
    for (const item of section.items) {
      if (item.kind === 'bullet') add(item.text, { indent: 12, bullet: true, gap: 1 });
      else if (item.kind === 'role') add(item.text, { bold: true, gap: 5 });
      else add(item.text, { gap: 2 });
    }
  }
  const show = (text, bold, size) => {
    let out = '';
    let kind = -1;
    let run = '';
    const flush = () => { if (run) out += `/F${kind ? (bold ? 4 : 3) : (bold ? 2 : 1)} ${size} Tf (${run}) Tj `; run = ''; };
    for (const char of chars(text)) {
      const [font, code] = encode(char);
      if (font !== kind) { flush(); kind = font; }
      const plain = String.fromCharCode(code);
      run += code >= 32 && code <= 126 && !'\\()'.includes(plain) ? plain : '\\' + code.toString(8).padStart(3, '0');
    }
    flush();
    return out;
  };
  const pages = [];
  let stream = '';
  let y = 792;
  for (const row of rows) {
    const drop = row.gap + row.lead;
    if (y - drop < 50 && stream) { pages.push(stream); stream = ''; y = 792; }
    y -= drop;
    if (row.bullet) stream += `BT /F1 ${row.size} Tf 1 0 0 1 ${left + 2} ${y.toFixed(2)} Tm (\\225) Tj ET\n`;
    stream += `BT 1 0 0 1 ${row.x.toFixed(2)} ${y.toFixed(2)} Tm ${show(row.text, row.bold, row.size)}ET\n`;
    if (row.rule === 'top') stream += `0.6 w ${left} ${(y + row.size + 3).toFixed(2)} m ${right} ${(y + row.size + 3).toFixed(2)} l S\n`;
    else if (row.rule) { stream += `0.6 w ${left} ${(y - 4).toFixed(2)} m ${right} ${(y - 4).toFixed(2)} l S\n`; y -= 4; }
  }
  pages.push(stream);
  const ext = (bold) => {
    const map = extra.map((char, index) => '<' + (33 + index).toString(16).padStart(2, '0') + '> <' + char.codePointAt(0).toString(16).padStart(4, '0') + '>');
    const blocks = [];
    for (let at = 0; at < map.length; at += 100) blocks.push(Math.min(100, map.length - at) + ' beginbfchar\n' + map.slice(at, at + 100).join('\n') + '\nendbfchar');
    const cmap = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def '
      + '/CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n' + blocks.join('\n')
      + '\nendcmap CMapName currentdict /CMap defineresource pop end end\n';
    const names = extra.map((char) => '/' + (SERVICE_GLYPHS[char] || 'uni' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')));
    return { font: `<< /Type /Font /Subtype /Type1 /BaseFont /${bold ? 'Helvetica-Bold' : 'Helvetica'} /FirstChar 33 /LastChar ${32 + extra.length} `
      + `/Widths [${extra.map((char) => serviceCharWidth(char, bold)).join(' ')}] /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding `
      + `/Differences [33 ${names.join(' ')}] >> /ToUnicode TOUNICODE >>`, cmap };
  };
  // Objects: 1 catalog, 2 pages, 3-4 Helvetica and Helvetica-Bold, then (when needed) 5-8 the extra fonts and their maps.
  const objects = ['<< /Type /Catalog /Pages 2 0 R /Lang (en-IE) >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  let fonts = '/F1 3 0 R /F2 4 0 R';
  if (extra.length) {
    for (const bold of [false, true]) {
      const { font, cmap } = ext(bold);
      objects.push(font.replace('TOUNICODE', (objects.length + 2) + ' 0 R'));
      objects.push('<< /Length ' + new TextEncoder().encode(cmap).length + ' >>\nstream\n' + cmap + 'endstream');
    }
    fonts += ' /F3 5 0 R /F4 7 0 R';
  }
  const kids = [];
  for (const content of pages) {
    const page = objects.length + 1;
    kids.push(page + ' 0 R');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << ' + fonts + ' >> >> /Contents ' + (page + 1) + ' 0 R >>');
    objects.push('<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream');
  }
  objects[1] = '<< /Type /Pages /Count ' + kids.length + ' /Kids [' + kids.join(' ') + '] >>';
  // Document information: only the title and the customer as author (UTF-16 so any name is exact). No Producer,
  // Creator, dates or XMP: nothing names the program that drew the file.
  const utf16 = (value) => '<FEFF' + Array.from(String(value), (char) => { const point = char.codePointAt(0); const units = point > 0xffff
    ? [0xd800 + ((point - 0x10000) >> 10), 0xdc00 + ((point - 0x10000) & 0x3ff)] : [point]; return units.map((unit) => unit.toString(16).toUpperCase().padStart(4, '0')).join(''); }).join('') + '>';
  objects.push('<< /Title ' + utf16('Resume - ' + cv.name) + ' /Author ' + utf16(cv.name) + ' >>');
  const info = objects.length;
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((value, i) => { offsets.push(pdf.length); pdf += (i + 1) + ' 0 obj\n' + value + '\nendobj\n'; });
  const xref = pdf.length;
  pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
    + 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new TextEncoder().encode(pdf);
}
