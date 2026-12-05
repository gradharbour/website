const SERVICE_CONSENT = 'gradharbour-delegated-v1';
const SERVICE_LABELS = ['submitted', 'interview', 'rejected', 'offer', 'withdrawn'];
const serviceFuture = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
const serviceWords = (value) => [...new Set(String(value).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}+#]{2,}/gu) || [])];
const serviceList = (value, label, max) => field(value, label, max).split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
const serviceHex = async (value) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), (byte) => byte.toString(16).padStart(2, '0')).join('');

function serviceProfile(data) {
  const values = {};
  for (const [key, label, max] of [
    ['name','Name',120], ['roles','Target roles',400], ['locations','Locations',400],
    ['workRight','Work authorisation',600], ['facts','Confirmed CV facts',12000],
    ['skills','Verified skills',1500], ['experience','Experience',500],
    ['exclusions','Excluded employers',1500], ['answers','Reusable answers',4000],
    ['industries','Industries',400], ['commute','Acceptable commute',300], ['availability','Availability',500],
    ['workModes','Work arrangements',100], ['seniority','Experience level',80], ['employmentTypes','Employment types',120],
    ['programmeTypes','Programme preferences',120],
  ]) values[key] = field(data[key], label, max, ['name','roles','locations','workRight','facts','experience'].includes(key));
  const salary = data.minimumPay === '' || data.minimumPay == null ? null : Number(data.minimumPay);
  if (salary !== null && (!Number.isSafeInteger(salary) || salary < 1 || salary > 10000000)) fail(422, 'Enter a valid minimum annual salary in euro.');
  if (!['needs','no'].includes(data.sponsorship) || !['yes','no'].includes(data.authorised) ||
      !['each','digest','none'].includes(data.mail)) fail(422, 'Choose work eligibility, sponsorship and email preferences.');
  if (!serviceList(values.roles, 'Target roles', 400).length || !serviceList(values.locations, 'Locations', 400).length) fail(422, 'Enter at least one role and location.');
  const dailyLimit = data.dailyLimit == null || data.dailyLimit === '' ? 5 : Number(data.dailyLimit);
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 20) fail(422, 'Choose a daily limit from 1 to 20.');
  const linkedin = httpsUrl(data.linkedin,'LinkedIn profile');
  if (linkedin && !['www.linkedin.com','linkedin.com'].includes(new URL(linkedin).hostname)) fail(422,'Enter your LinkedIn profile URL.');
  return { ...values, country: 'IE', minimumPay: salary, sponsorship: data.sponsorship, authorised: data.authorised, mail: data.mail,
    linkedin,dailyLimit,availabilityReplies:data.availabilityReplies === true };

}

async function serviceAccount(request, env, user) {
  const db = env.DB;
  const previous = await stmt(db, 'SELECT * FROM application_permissions WHERE candidate_id = ?', user.id).first();
  const cv = await getCv(db, user.id);
  if (request.method === 'GET') {
    const work = await all(stmt(db, 'SELECT d.*,f.value AS feedback,a.status AS applicationStatus FROM delegated_work d LEFT JOIN job_feedback f ON f.work_id=d.id LEFT JOIN applications a ON a.id=d.id WHERE d.candidate_id = ? ORDER BY d.next_at DESC LIMIT 100', user.id));
    return json({
      permission: previous ? { mode: previous.mode, revision: previous.revision, cvId: previous.cv_id, profile: JSON.parse(previous.profile_json), updatedAt: previous.updated_at } : null,
      cv, connected: Boolean(env.GRADHARBOUR_SERVICE_GATEWAY && env.GRADHARBOUR_SERVICE_GATEWAY_KEY && env.GRADHARBOUR_SERVICE_RUN_KEY),
      deletion: Boolean(await stmt(db, 'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id = ?', user.id).first()),
      work: work.map(row => ({ id:row.id, ...JSON.parse(row.vacancy_json), state:row.state, reason:row.reason, actionUrl:row.action_url,
        confirmation:row.confirmation, cvId:row.cv_id, hasCover:Boolean(row.cover_text), updatedAt:row.next_at,
        feedback:row.feedback,applicationStatus:row.applicationStatus,deliveryMethod:row.delivery_method,deliveryThread:row.delivery_thread })),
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
  const [,_updated] = await batch(db, [
    ensureCandidate(db, user),
    stmt(db, "INSERT INTO application_permissions(candidate_id,mode,revision,cv_id,profile_json,updated_at) VALUES (?,?,1,?,?,?) " +
      "ON CONFLICT(candidate_id) DO UPDATE SET mode=excluded.mode,revision=application_permissions.revision+1,cv_id=excluded.cv_id,profile_json=excluded.profile_json,updated_at=excluded.updated_at WHERE application_permissions.revision=? RETURNING revision",
      user.id, data.mode, data.mode === 'active' ? cv.id : previous?.cv_id || '', JSON.stringify(profile), at, data.revision),
    stmt(db, 'INSERT OR IGNORE INTO application_permission_events SELECT candidate_id, revision, mode, updated_at FROM application_permissions WHERE candidate_id=? AND updated_at=?', user.id, at),
  ]);
  if (!_updated.results?.length) fail(409, 'Reload the page and try again.');
  return json({ mode: data.mode, revision: _updated.results[0].revision });
}

function serviceReason(job, p) {
  if (job.country !== p.country || !job.active) return 'Vacancy is closed or outside Ireland.';
  if (serviceList(p.exclusions, 'Excluded employers', 1500).some(name => name.toLowerCase() === job.company.toLowerCase())) return 'Employer is excluded.';
  if (!serviceList(p.locations, 'Locations', 400).some(part => part.toLowerCase() === 'anywhere in ireland' || job.location.toLowerCase().includes(part.toLowerCase()))) return 'Location is outside preferences.';
  const words = serviceWords(job.role);
  if (!serviceList(p.roles, 'Target roles', 400).some(part => serviceWords(part).length && serviceWords(part).every(word => words.includes(word)))) return 'Role is outside preferences.';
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
      requisition:field(raw.requisition,'Employer vacancy identifier',180,true).toLowerCase(),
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
      email:raw.employerAcceptsEmail === true ? cleanEmail(raw.email) || '' : '',

    };
  } catch { return null; }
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
  return { pdf:servicePdf(lines), cover };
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

