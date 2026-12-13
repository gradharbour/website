const SERVICE_CONSENT = 'gradharbour-delegated-v1';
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
  const visaExpiry = SERVICE_VISA_NO_EXPIRY.includes(visaType) ? '' : serviceDate(data.visaExpiry, 'Permission valid until');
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
  // jobWantedAt: when the customer last confirmed their roles and locations (the checklist asks again after 120 days).
  return { ...values, country: 'IE', minimumPay: salary, sponsorship: data.sponsorship, authorised: data.authorised, mail: data.mail,
    linkedin,dailyLimit,availabilityReplies:data.availabilityReplies === true, ...serviceAnswersProfile(data, draft, salary), jobWantedAt: draft ? '' : now() };

}

async function serviceDraft(request,env,user) {
  const db=env.DB;
  const cv=await getCv(db,user.id);
  if (request.method==='GET') {
    const row=await stmt(db,'SELECT cv_id,profile_json,updated_at FROM onboarding_drafts WHERE candidate_id=?',user.id).first();
    return json({draft:row?{cvId:row.cv_id,profile:JSON.parse(row.profile_json),updatedAt:row.updated_at}:null});
  }
  // The customer can throw a saved draft away (Profile, "Discard saved progress"). The confirmed permission is not touched.
  if (request.method==='DELETE') {
    await run(stmt(db,'DELETE FROM onboarding_drafts WHERE candidate_id=?',user.id));
    return json({deleted:true});
  }
  if (request.method!=='PUT') fail(405,'Use PUT to save a draft.');
  if (await stmt(db,'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id=?',user.id).first()) fail(409,'This account has requested deletion.');
  const input=await readJson(request,30000);
  const profile=serviceProfile(input,true);
  const at=now();
  const [,saved]=await batch(db,[ensureCandidate(db,user),
    stmt(db,"INSERT INTO onboarding_drafts VALUES (?,?,?,?) ON CONFLICT(candidate_id) DO UPDATE SET cv_id=excluded.cv_id,profile_json=excluded.profile_json,updated_at=excluded.updated_at WHERE onboarding_drafts.updated_at=? RETURNING updated_at",
      user.id,cv?.id||'',JSON.stringify(profile),at,input.previous||'')]);
  if (!saved.results.length) fail(409,'This draft changed in another tab. Reload and try again.');
  return json({updatedAt:at});
}

async function serviceLinkedInCopy(env,user) {
  const [cv,saved]=await Promise.all([getCv(env.DB,user.id),
    stmt(env.DB,'SELECT cv_id,profile_json FROM application_permissions WHERE candidate_id=?',user.id).first()]);
  if (!cv || !saved || saved.cv_id!==cv.id) fail(409,'Confirm the details from your current CV in Profile first.');
  const profile=JSON.parse(saved.profile_json);
  const role=serviceList(profile.roles,'Target roles',400)[0];
  if (!role || !profile.experience) fail(409,'Confirm a target role and your experience in Profile first.');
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
  if (request.method !== 'PUT') fail(405, 'Use PUT to save application permission.');
  const data = await readJson(request, 30000);
  if (!['paused','withdrawn','active'].includes(data.mode)) fail(422, 'Choose an application setting.');
  if (!Number.isSafeInteger(data.revision) || data.revision !== (previous?.revision || 0)) fail(409, 'Reload the page and try again.');
  if (await stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', user.id).first()) fail(409, 'This account has requested deletion.');
  if (data.mode === 'active' && (!cv || data.cvId !== cv.id || data.consent !== SERVICE_CONSENT ||
    data.confirmed !== true || data.apply !== true || data.tailor !== true)) fail(422, 'Upload your CV, confirm your facts and grant both permissions.');
  const profile = data.mode === 'active' ? serviceProfile(data) : JSON.parse(previous?.profile_json || '{}');
  const at = now();
  // The customer's email when the service goes on, is paused or is withdrawn (service-access.mjs). A first save while
  // paused, or a save that keeps the mode, is not a change.
  const modeChanged = previous ? previous.mode !== data.mode : data.mode === 'active';
  const modeNotice = modeChanged ? 'mode-' + user.id + '-' + data.mode + '-' + at : null;
  const [,_updated] = await batch(db, [
    ensureCandidate(db, user),
    stmt(db, "INSERT INTO application_permissions(candidate_id,mode,revision,cv_id,profile_json,updated_at) VALUES (?,?,1,?,?,?) " +
      "ON CONFLICT(candidate_id) DO UPDATE SET mode=excluded.mode,revision=application_permissions.revision+1,cv_id=excluded.cv_id,profile_json=excluded.profile_json,updated_at=excluded.updated_at WHERE application_permissions.revision=? RETURNING revision",
      user.id, data.mode, data.mode === 'active' ? cv.id : previous?.cv_id || '', JSON.stringify(profile), at, data.revision),
    stmt(db, 'INSERT OR IGNORE INTO application_permission_events SELECT candidate_id, revision, mode, updated_at FROM application_permissions WHERE candidate_id=? AND updated_at=?', user.id, at),
    ...(modeNotice ? [stmt(db, `INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at,payload_json) SELECT ?,?,'service-mode',?,?
      WHERE EXISTS (SELECT 1 FROM application_permissions WHERE candidate_id=? AND updated_at=? AND mode=?)`,
      modeNotice, user.id, at, JSON.stringify({ mode: data.mode }), user.id, at, data.mode)] : []),
  ]);
  if (!_updated.results?.length) fail(409, 'Reload the page and try again.');
  await accessSendNow(env, new URL(request.url).origin, modeNotice);
  if (data.mode==='active') await run(stmt(db,'DELETE FROM onboarding_drafts WHERE candidate_id=? AND updated_at<=?',user.id,at));
  return json({ mode: data.mode, revision: _updated.results[0].revision });
}

function serviceReason(job, p) {
  if (job.country !== p.country || !job.active) return 'Vacancy is closed or outside Ireland.';
  if (serviceList(p.exclusions, 'Excluded employers', 1500).some(name => name.toLowerCase() === job.company.toLowerCase())) return 'Employer is excluded.';
  if (!serviceList(p.locations, 'Locations', 400).some(part => part.toLowerCase() === 'anywhere in ireland' || job.location.toLowerCase().includes(part.toLowerCase()))) return 'Location is outside preferences.';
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

function serviceDocument(job, profile) {
  const relevance = new Set(serviceWords(job.role + ' ' + (job.required || []).join(' ')));
  const facts = profile.facts.split('\n').map(line => line.trim()).filter(Boolean);
  const score = (line) => serviceWords(line).filter(word => relevance.has(word)).length;
  const relevant = facts.filter(line => score(line) > 0);
  const skills = serviceList(profile.skills, 'Skills', 1500).sort((a,b) => score(b)-score(a));
  const lines = [profile.name, '', 'TARGET ROLE', job.role, '', 'PROFILE', profile.experience,
    ...(relevant.length ? ['', 'RELEVANT HIGHLIGHTS', ...relevant.slice(0, 4)] : []),
    ...(skills.length ? ['', 'SKILLS', skills.join(', ')] : []), '', 'VERIFIED EXPERIENCE AND EDUCATION', ...facts];
  const cover = job.cover ? ['Dear Hiring Team,', '', 'I am applying for the ' + job.role + ' position at ' + job.company + '.',
    '', profile.experience, ...relevant.slice(0, 3), '', 'Thank you for considering my application.', '', 'Kind regards,', profile.name].join('\n') : '';
  // Keyword match of the tailored CV against the employer's listed requirements, stored with the CV version.
  return { pdf:servicePdf(lines), cover, ats:atsScore(lines.join('\n'), atsTermsFor(job)) };
}

function servicePdf(lines) {
  const wrapped = lines.flatMap(line => {
    const parts = [];
    let remaining = line;
    while (remaining.length > 85) {
      const space = remaining.lastIndexOf(' ', 85);
      const n = space > 0 ? space : 85;
      parts.push(remaining.slice(0, n));
      remaining = remaining.slice(n).trimStart();
    }
    return [...parts, remaining];
  });
  const special = '€\u0000‚ƒ„…†‡ˆ‰Š‹Œ\u0000Ž\u0000\u0000‘’“”•–—˜™š›œ\u0000žŸ';
  const literal = (line) => Array.from(line, char => {
    const point = char.codePointAt(0);
    if (point >= 32 && point <= 126) return '\\()'.includes(char) ? '\\' + char : char;
    const mapped = point >= 160 && point <= 255 ? point : special.indexOf(char) >= 0 ? 128 + special.indexOf(char) : 0;
    if (!mapped) throw new Error('CV contains characters that require a document renderer with wider font support.');
    return '\\' + mapped.toString(8).padStart(3, '0');
  }).join('');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  const pages = [];
  for (let index = 0; index < wrapped.length; index += 48) {
    const page = objects.length + 1;
    pages.push(page + ' 0 R');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (page + 1) + ' 0 R >>');
    const stream = 'BT /F1 10 Tf 14 TL 44 790 Td ' + wrapped.slice(index, index + 48).map(line => '(' + literal(line) + ') Tj T*').join('\n') + ' ET\n';
    objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  }
  objects[1] = '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.join(' ') + '] >>';
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((value,i) => { offsets.push(pdf.length); pdf += (i+1) + ' 0 obj\n' + value + '\nendobj\n'; });
  const xref = pdf.length;
  pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(offset => String(offset).padStart(10,'0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new TextEncoder().encode(pdf);
}

