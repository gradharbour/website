async function serviceGateway(env, action, payload) {
  if (action==='submit' && controlledPilotMode(env)) throw new Error('ATS submissions are disabled in the controlled pilot');
  const base = new URL(env.GRADHARBOUR_SERVICE_GATEWAY);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('Invalid gateway configuration');
  const response = await fetch(base.href.replace(/\/$/, '') + '/' + action, {
    method:'POST', redirect:'manual', signal:AbortSignal.timeout(12000), // Workers fetch has no 'error'; a 3xx is not ok
    headers:{ authorization:'Bearer ' + env.GRADHARBOUR_SERVICE_GATEWAY_KEY, 'content-type':'application/json' },
    body:JSON.stringify(payload),
  });
  if (!response.ok) throw new Error('Gateway request failed');
  const bytes = await readBody(response, 1024 * 1024);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function serviceVacancyKey(job) {
  return serviceHex(new TextEncoder().encode(JSON.stringify([job.employerKey,job.requisition])));
}

async function serviceDiscover(env) {
  const db = env.DB;
  const pilot=controlledPilot(env);
  const boards=publicJobBoards(env).filter(board=>board.token!==pilot?.board);
  const completed=new Set();
  const raw=[];
  let gatewayAvailable=false;
  const [partner,trial,...feeds]=await Promise.allSettled([
    jobGatewayReady(env) && !controlledPilotMode(env) ? serviceGateway(env,'vacancies',{country:'IE'}) : Promise.resolve(null),
    pilot ? controlledLookup(env,pilot) : Promise.resolve(null),
    ...boards.map(publicBoardVacancies),
  ]);
  if (partner.status==='fulfilled' && Array.isArray(partner.value?.vacancies) && partner.value.vacancies.length<=100) {
    gatewayAvailable=true;
    raw.push(...partner.value.vacancies.filter(item=>item && typeof item==='object').map(item=>({...item,publicBoard:'',pilotBoard:''})));
  }
  for(const [index,feed] of feeds.entries()) if(feed.status==='fulfilled') {
    completed.add(boards[index].token);
    raw.push(...feed.value.slice(0,40));
  }
  const controlledAvailable=Boolean(pilot && trial.status==='fulfilled');
  if(trial.status==='fulfilled' && trial.value) raw.push(trial.value);
  if (pilot && !gatewayAvailable && !completed.size && trial.status==='rejected') throw trial.reason;
  // The sources that did not answer this run, by name, for the engine status (Akshay's QA, 10 Dec 2026).
  const failedSources=[
    ...(jobGatewayReady(env) && !controlledPilotMode(env) && !gatewayAvailable ? ['Partner job feed'] : []),
    ...(pilot && trial.status==='rejected' ? ['Controlled pilot board'] : []),
    ...feeds.flatMap((feed,index)=>feed.status==='rejected' ? [boards[index].source] : []),
  ].slice(0,6);
  if(!gatewayAvailable && !completed.size && !controlledAvailable) {
    const error=new Error('No approved vacancy feed could be reached');
    error.sources=failedSources;
    throw error;
  }
  const accounts = await all(stmt(db, "SELECT p.*,u.email FROM application_permissions p JOIN candidates u ON u.id=p.candidate_id JOIN candidate_cvs c ON c.candidate_id=p.candidate_id AND c.id=p.cv_id WHERE mode='active' AND (? IS NULL OR u.email=?) ORDER BY p.candidate_id LIMIT 100",pilot?.candidate||null,pilot?.candidate||null));
  // Jobs the team or an agent already added for each person, by canonical link (agentUrlKey: tracking tags, www,
  // case and trailing slash ignored), so the engine never starts a second application for the same job.
  const added = new Map();
  for (const account of accounts) {
    const urls = await all(stmt(db, 'SELECT m.url FROM matches m WHERE m.candidate_id=? AND NOT EXISTS (SELECT 1 FROM delegated_work d WHERE d.id=m.id)', account.candidate_id));
    added.set(account.candidate_id, new Set(urls.map((match) => agentUrlKey(match.url)).filter(Boolean)));
  }
  const seen = new Map();
  const discoveryAt = now();
  for (const listing of raw.sort((a,b)=>Number(Boolean(a.publicBoard))-Number(Boolean(b.publicBoard)) || String(b.postedAt || '').localeCompare(String(a.postedAt || ''))).slice(0,100)) {
    const job = serviceVacancy(listing);
    if (!job) continue;
    const vacancy = await serviceVacancyKey(job);
    if (seen.has(vacancy)) {
      if (!job.active) seen.set(vacancy,job);
      continue;
    }
    seen.set(vacancy,job);
    for (const account of accounts) {
      if(job.pilotBoard && account.email!==pilot?.candidate) continue;
      const reason = serviceReason(job, JSON.parse(account.profile_json));
      const state = reason ? 'skipped' : 'matched';
      const previous = added.get(account.candidate_id).has(agentUrlKey(job.url));
      await run(stmt(db, "INSERT INTO delegated_work(id,candidate_id,vacancy_key,vacancy_json,state,reason,permission_revision,next_at) VALUES (?,?,?,?,?,?,?,?) " +
        "ON CONFLICT(candidate_id,vacancy_key) DO UPDATE SET vacancy_json=excluded.vacancy_json,state=excluded.state,reason=excluded.reason,permission_revision=excluded.permission_revision,next_at=excluded.next_at,cv_id=NULL,cv_hash=NULL,cover_text=NULL,cover_hash=NULL " +
        "WHERE delegated_work.state IN ('skipped','matched') AND NOT EXISTS (SELECT 1 FROM job_feedback f WHERE f.work_id=delegated_work.id AND f.value IN ('irrelevant','already_applied')) AND (delegated_work.permission_revision<>excluded.permission_revision OR delegated_work.vacancy_json<>excluded.vacancy_json OR (delegated_work.state='skipped' AND excluded.state='matched'))",
        crypto.randomUUID(), account.candidate_id, vacancy, JSON.stringify(job), previous ? 'skipped' : state,
        previous ? 'This vacancy is already in your GradHarbour history.' : reason || (job.publicBoard ? 'Role and location match. Review employer requirements before applying.' : 'Verified requirements and preferences match.'), account.revision, now()));
    }
  }
  const matched = await all(stmt(db,"SELECT id,vacancy_key,vacancy_json FROM delegated_work WHERE state='matched' AND next_at<?",discoveryAt));
  for (const row of matched) {
    const job=JSON.parse(row.vacancy_json);
    if ((job.pilotBoard ? controlledAvailable : job.publicBoard ? completed.has(job.publicBoard) : gatewayAvailable) && !seen.has(row.vacancy_key))
      await serviceSetState(db,row.id,'skipped','Vacancy is no longer listed by the provider.');
  }
  return {seen,gatewayAvailable,controlledAvailable,completed,failedSources,partial:feeds.some(feed=>feed.status==='rejected') || (pilot ? !controlledAvailable : jobGatewayReady(env) && !gatewayAvailable)};
}

async function serviceSetState(db, id, state, reason, actionUrl = null) {
  await run(stmt(db, 'UPDATE delegated_work SET state=?,reason=?,action_url=?,next_at=? WHERE id=?', state, reason, actionUrl, now(), id));
}

function serviceWait(db,id,minutes) {
  return run(stmt(db,'UPDATE delegated_work SET next_at=? WHERE id=?',serviceFuture(minutes),id));
}

async function serviceSaveDocument(env, row, job, profile) {
  const db = env.DB;
  const { pdf, docx, filename, docxFilename, cover, ats } = serviceDocument(job, profile, row.candidate_id);
  const hash = await serviceHex(pdf);
  const coverHash=cover ? await serviceHex(new TextEncoder().encode(cover)) : null;
  const cvId = 'auto-' + row.id + '-' + row.permission_revision + '-' + hash.slice(0,16);
  const date = now();
  // No Apply queue row for this role, unlike one a team member adds (addMatch): this engine sends the role itself, or asks the customer to,
  // without waiting for the team's decision. In Ready to decide a person would approve it and apply for the same job a second time.
  await batch(db, [
    stmt(db, 'INSERT OR IGNORE INTO matches(id,candidate_id,company,role,location,url,notes,created_at) VALUES (?,?,?,?,?,?,?,?)',
      row.id,row.candidate_id,job.company,job.role,job.location,job.url,'GradHarbour verified the match against your onboarding preferences.',date),
    stmt(db, 'INSERT OR IGNORE INTO cv_cleanup(id,candidate_id,created_at) VALUES (?,?,?)',cvId,row.candidate_id,date),
  ]);
  await env.BUCKET.put(cvKey(cvId),pdf,{ httpMetadata:{ contentType:PDF_TYPE } });
  await batch(db, [
    stmt(db, 'INSERT OR IGNORE INTO application_cv_versions(id,candidate_id,match_id,filename,bytes,created_at,ats_score,ats_missing_json,ats_kind,made_json) VALUES (?,?,?,?,?,?,?,?,?,?)',
      cvId,row.candidate_id,row.id,filename,pdf.byteLength,date,ats?.score ?? null,ats ? JSON.stringify(ats.missing) : null,ats ? 'requirements' : null,JSON.stringify({by:'site'})),
    stmt(db, 'UPDATE delegated_work SET cv_id=?,cv_hash=?,cover_text=?,cover_hash=? WHERE id=?',cvId,hash,cover,coverHash,row.id),
    stmt(db, 'DELETE FROM cv_cleanup WHERE id=?',cvId),
  ]);
  // The Word copy forms get (audit item 66), kept with the version like an ApplyJet upload.
  await env.BUCKET.put(cvDocxKey(cvId),docx,{ httpMetadata:{ contentType:DOCX_TYPE } });
  const traces=(await Promise.all([fileTraces(pdf,PDF_TYPE),fileTraces(docx,DOCX_TYPE)])).flat();
  await run(stmt(db, 'UPDATE application_cv_versions SET docx_key=?,docx_filename=?,docx_bytes=?,docx_sha256=?,files_checked=? WHERE id=? AND docx_sha256 IS NULL',
    cvDocxKey(cvId),docxFilename,docx.byteLength,await serviceHex(docx),traces.length ? 0 : 1,cvId));
  return { cvId, hash, filename, cover, coverHash, ats };
}

async function serviceRecordSubmission(db, row, result) {
  const confirmation = field(result.confirmation, 'Submission confirmation', 500, true);
  if (result.cvHash !== row.cv_hash || (row.cover_hash && result.coverHash !== row.cover_hash)) throw new Error('Submission files could not be verified');
  const evidence = result.evidenceUrl ? httpsUrl(result.evidenceUrl,'Confirmation link') : '';
  const date = now();
  const sentAt = row.sent_at || row.send_started_at || date;
  const companyRecruiter=result.recruiterVerified===true?cleanEmail(result.recruiterEmail):null;
  const reason=JSON.parse(row.vacancy_json).pilotBoard ? 'A simulated recruiter reply was verified.' : 'Provider confirmed receipt.';
  await batch(db, [
    stmt(db, "INSERT OR IGNORE INTO applications(id,match_id,status,notes,evidence_url,created_at,updated_at,cv_version_id,submitted_on) VALUES (?,?,'submitted',?,?,?,?,?,?)",
      row.id,row.id,reason,evidence,sentAt,date,row.cv_id,sentAt.slice(0,10)),
    systemActivity(db,ACTIVITY_ENGINE,'Application submitted by the engine',row.id,row.candidate_id,date),
    stmt(db, "UPDATE matches SET decision='approved',decided_at=?,review_cv_id=? WHERE id=?",date,row.cv_id,row.id),
    stmt(db, "UPDATE delegated_work SET state='submitted',confirmation=?,reason=?,next_at=?,sent_at=COALESCE(sent_at,?),confirmed_at=?,provider_recruiter=COALESCE(?,provider_recruiter) WHERE id=?",confirmation,reason,date,sentAt,date,companyRecruiter,row.id),
    stmt(db, "INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,work_id,next_at) VALUES (?,?,'application',?,?)",'application-'+row.id,row.candidate_id,row.id,date),
  ]);
}

async function serviceProcess(env, row, fresh) {
  const db = env.DB;
  const job = JSON.parse(row.vacancy_json);
  const pilot=controlledPilot(env);
  if (row.state === 'checking') {
    if (row.delivery_method==='gmail') return jobEmailLookup(env,row);
    const result = await serviceGateway(env,'lookup',{ idempotencyKey:row.id });
    if (result.state === 'submitted') return serviceRecordSubmission(db,row,result);
    if (result.state !== 'absent') throw new Error('Submission confirmation pending');
    if (row.cv_id && !await stmt(db, 'SELECT id FROM application_cv_versions WHERE id=?', row.cv_id).first()) throw new Error('The previous submission file is missing');
  }
  if (!fresh || (job.pilotBoard ? !fresh.controlledAvailable : job.publicBoard ? !fresh.completed.has(job.publicBoard) : !fresh.gatewayAvailable)) throw new Error('Current vacancy data is unavailable');
  const current=fresh.seen.get(row.vacancy_key);
  if (!current?.active) return serviceSetState(db,row.id,'skipped','Vacancy closed or is no longer listed.');
  if (serviceReviewKey(current)!==serviceReviewKey(job)) {
    await run(stmt(db,"UPDATE delegated_work SET state='matched',vacancy_json=?,reason='The vacancy changed and will be checked again.',cv_id=NULL,cv_hash=NULL,cover_text=NULL,cover_hash=NULL,next_at=? WHERE id=?",JSON.stringify(current),now(),row.id));
    return;
  }
  const account = await stmt(db, "SELECT p.*, c.email, (SELECT x.jobs_email FROM customer_addresses x WHERE x.candidate_id=c.id) AS jobs_email FROM application_permissions p JOIN candidates c ON c.id=p.candidate_id JOIN candidate_cvs v ON v.candidate_id=p.candidate_id AND v.id=p.cv_id WHERE p.candidate_id=? AND p.mode='active'",row.candidate_id).first();
  if (!account || account.revision !== row.permission_revision || isRetiredOperator(env, account.email)) {
    return serviceSetState(db,row.id,'matched','Applications are paused or stopped, or your details changed. This role is checked again.');
  }
  const match = await getMatch(db,row.id);
  // The customer reads this reason: the team decides the roles, the customer can only stop an application.
  if (match?.decision === 'declined') return serviceSetState(db,row.id,'skipped',match.withdrawnAt ? 'You stopped this application.' : 'Our team did not choose this role.');
  if (await getApplication(db,row.id)) return serviceSetState(db,row.id,'issue','A submission is already recorded. Check the existing application.');
  const p = JSON.parse(account.profile_json);
  const issue = serviceReason(job,p);
  if (issue) return serviceSetState(db,row.id,'skipped',issue);

  if (!row.cv_id) {
    const doc = await serviceSaveDocument(env,row,job,{...p,email:account.jobs_email || account.email});
    row.cv_id = doc.cvId;
    row.cv_hash = doc.hash;
    row.cover_text = doc.cover;
    row.cover_hash = doc.coverHash;
  }
  // A cover letter outside 220-300 words goes to the team to finish, never to an employer as it is (audit item 65).
  if (row.cover_text && serviceCoverProblems(row.cover_text).length) return serviceSetState(db,row.id,'issue',serviceCoverProblems(row.cover_text)[0]+' The team will finish it.');
  if (job.publicBoard || job.personalAction || (!job.email && !job.delegated)) {
    return serviceCustomerAction(db,row,job.personalAction || job.url,job.actionReason || 'Open the employer form and submit using the prepared documents.');
  }
  const unknown=(job.questions||[]).find(question=>!['name','email','workAuthorisation','sponsorship'].includes(question.key));
  if (unknown) return serviceCustomerAction(db,row,job.url,'Complete this required employer question: '+unknown.label);
  // Sending is paused (Operations switch) or not turned on for this site: the documents stay ready, and the row waits
  // its turn again later instead of being picked first on every run, which kept newer matches out of each batch of 8.
  // Akshay's QA, 10 Dec 2026.
  if (!(await jobSwitches(db)).submission) return serviceWait(db,row.id,15);
  if (job.pilotBoard ? !pilot || env.GRADHARBOUR_PILOT_DELIVERY_ENABLED!=='true' :
    controlledPilotMode(env) || env.GRADHARBOUR_SUBMISSIONS_ENABLED!=='true') return serviceWait(db,row.id,60);
  const mailbox=await jobMailboxAccess(env,row.candidate_id);
  if (!mailbox) {
    await run(stmt(db,"UPDATE delegated_work SET reason='Connect your job-search mailbox to continue. Your documents are ready.',next_at=? WHERE id=?",serviceFuture(15),row.id));
    return;
  }
  // Its mailbox is connected for reading alone: nothing is claimed that could never be sent.
  if (job.email && !mailbox.canSend) {
    await run(stmt(db,"UPDATE delegated_work SET reason='This employer takes applications by email, and we can not send from your mailbox.',next_at=? WHERE id=?",serviceFuture(24*60),row.id));
    return;
  }
  if(job.pilotBoard && !controlledSendAllowed(env,pilot,account.email,job,mailbox)) {
    await serviceSetState(db,row.id,'issue','This test account or mailbox does not match the authorised pilot pair.');
    return;
  }
  const today=jobDay();
  const cap=Number.isSafeInteger(p.dailyLimit) ? p.dailyLimit : 5;
  const total=await stmt(db,"SELECT COUNT(*) AS used FROM delegated_work WHERE candidate_id=? AND delivery_day=? AND id<>?",row.candidate_id,today,row.id).first();
  if (total.used>=cap) {
    await run(stmt(db,"UPDATE delegated_work SET reason='Daily application limit reached.',next_at=? WHERE id=?",serviceFuture(30),row.id));
    return;
  }
  const object = await env.BUCKET.get(cvKey(row.cv_id));
  if (!object) throw new Error('Tailored CV file is missing');
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (await serviceHex(bytes) !== row.cv_hash) throw new Error('Tailored CV file failed verification');
  const cv = await stmt(db,'SELECT filename FROM application_cv_versions WHERE id=?',row.cv_id).first();
  let validation;
  if(job.pilotBoard) {
    const vacancy=await controlledEmployerCheck(env,job);
    validation=vacancy ? {state:'open',vacancy} : {state:'closed'};
  } else validation=await serviceGateway(env,'vacancy-status',{employerKey:job.employerKey,requisition:job.requisition});
  if (validation.state==='closed') return serviceSetState(db,row.id,'skipped','The employer confirmed this vacancy is closed.');
  const latest=serviceVacancy(validation.vacancy);
  if (validation.state!=='open' || !latest?.active || await serviceVacancyKey(latest)!==row.vacancy_key ||
    serviceReviewKey(latest)!==serviceReviewKey(job)) throw new Error('Employer vacancy availability or submission requirements changed');
  if (row.cover_text && await serviceHex(new TextEncoder().encode(row.cover_text))!==row.cover_hash) throw new Error('Cover letter failed verification');
  const keys=pilotJobIdentity(job);
  if(await pilotAlreadySent(db,row,keys)) return serviceSetState(db,row.id,'skipped','Another listing already has an application or a send awaiting confirmation for this vacancy.');
  const conflicts=keys.map(()=>'?').join(',');
  const started=now();
  const reserve=keys.map(key=>stmt(db,"INSERT OR IGNORE INTO vacancy_send_claims(candidate_id,identity_key,work_id) SELECT candidate_id,?,id FROM delegated_work WHERE id=? AND state='checking' AND send_started_at=?",key,row.id,started));
  const [claimed] = await batch(db, [stmt(db, "UPDATE delegated_work SET state='checking',reason='Checking provider confirmation.',next_at=?,delivery_day=?,delivery_method=?,delivery_address=?,send_started_at=? WHERE id=? AND NOT EXISTS (SELECT 1 FROM vacancy_send_claims v WHERE v.candidate_id=delegated_work.candidate_id AND v.work_id<>delegated_work.id AND v.identity_key IN ("+conflicts+")) AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.id=delegated_work.id AND m.decision='declined') AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id=delegated_work.id) AND NOT EXISTS (SELECT 1 FROM job_feedback f WHERE f.work_id=delegated_work.id AND f.value IN ('irrelevant','already_applied')) AND EXISTS (SELECT 1 FROM job_mailboxes j WHERE j.candidate_id=delegated_work.candidate_id AND j.disconnected_at IS NULL AND j.connected_at=?) AND NOT EXISTS (SELECT 1 FROM service_control c WHERE c.key='integration:submission' AND c.value='paused') AND EXISTS (SELECT 1 FROM application_permissions p JOIN candidate_cvs c ON c.candidate_id=p.candidate_id AND c.id=p.cv_id WHERE p.candidate_id=? AND p.mode='active' AND p.revision=?) RETURNING id",
    serviceFuture(10),today,job.email?'gmail':'provider',mailbox.address,started,row.id,...keys,mailbox.connectedAt,row.candidate_id,row.permission_revision),...reserve]);
  if (!claimed.results.length) return serviceSetState(db,row.id,'matched','Applications were paused or stopped before this one was sent.');
  row.send_started_at=started;
  if (job.email) {
    const sent=await jobMailCall(env,row.candidate_id,mailbox,'messages/send',{method:'POST',
      headers:{'content-type':'application/json'},body:JSON.stringify({raw:jobApplicationMime(row,job,mailbox,p,cv,bytes)})},
      {job,customer:account.email});
    return jobEmailRecord(db,row,sent);
  }
  const result = await serviceGateway(env,'submit',{ idempotencyKey:row.id, employerKey:job.employerKey, requisition:job.requisition,
    jobUrl:job.url, reference:'GH-'+row.id, applicant:{name:p.name,email:mailbox.address,workAuthorisation:p.workRight,sponsorship:p.sponsorship,answers:p.answers},
    cv:{ name:cv.filename, mime:PDF_TYPE, base64:jobBase64(bytes),sha256:row.cv_hash }, cover:row.cover_text || null,coverHash:row.cover_hash });
  if (result.state === 'submitted') return serviceRecordSubmission(db,row,result);
  if (result.state === 'action') return serviceCustomerAction(db,row,httpsUrl(result.url,'Action link',true),field(result.reason,'Required action',300,true));
  if (result.state === 'declined') return serviceSetState(db,row.id,'issue','The submission channel declined the request.');
  throw new Error('Submission confirmation pending');
}

async function serviceCustomerAction(db,row,url,reason) {
  const date = now();
  await batch(db, [
    stmt(db,"UPDATE delegated_work SET state='action',reason=?,action_url=?,next_at=? WHERE id=?",reason,url,date,row.id),
    stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,work_id,next_at) VALUES (?,?,'action',?,?)",'action-'+row.id,row.candidate_id,row.id,date),
  ]);
}

function serviceWelcome(db,user) {
  return stmt(db, "INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at) VALUES (?,?,'welcome',?)",'welcome-'+user.id,user.id,now());
}

async function serviceDeliver(env, origin) {
  const db = env.DB;
  const rows = await all(stmt(db,"SELECT m.*,c.email,p.profile_json,w.vacancy_json,w.cv_id,w.reason,w.action_url,substr(a.created_at,1,10) AS application_day FROM service_mail m JOIN candidates c ON c.id=m.candidate_id LEFT JOIN application_permissions p ON p.candidate_id=c.id LEFT JOIN delegated_work w ON w.id=m.work_id LEFT JOIN applications a ON a.id=w.id WHERE m.sent_at IS NULL AND m.next_at<=? AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id=c.id) AND (m.kind<>'application' OR COALESCE(json_extract(p.profile_json,'$.mail'),'each')<>'digest' OR a.created_at<substr(?,1,10)) ORDER BY m.next_at LIMIT 40",now(),now()));
  const digestGroups = new Map();
  for (const row of rows) {
    const profile = JSON.parse(row.profile_json || '{}');
    const job = JSON.parse(row.vacancy_json || '{}');
    const role = job.role + ' at ' + job.company;
    const link = origin + '/dashboard' + customerRolePlace(row.work_id);
    let subject = 'Welcome to GradHarbour';
    let body = 'Welcome to GradHarbour. Open your dashboard to upload your CV and set up your applications.\n\n' + origin + '/dashboard#cv';
    if (row.kind === 'application') {
      if (profile.mail === 'digest') {
        const originalDay = row.application_day;
        if (originalDay < now().slice(0,10)) {
          const key = row.candidate_id + '-' + originalDay;
          if (!digestGroups.has(key)) digestGroups.set(key,[]);
          digestGroups.get(key).push(row);
        }
        continue;
      }
      subject = 'Application submitted: ' + role;
      body = 'The GradHarbour team submitted your application for ' + role + '.\n\nView your application: ' + link +
        '\nDownload the CV we sent (log in first): ' + origin + '/api/cv/' + encodeURIComponent(row.cv_id);
    }
    if (['application','sent-email'].includes(row.kind) && profile.mail==='none') {
      await run(stmt(db,'DELETE FROM service_mail WHERE id=?',row.id));
      continue;
    }
    const specialized=await serviceMailCopy(env,row,origin);
    if (row.kind==='connect' && !specialized) continue;
    if (specialized) [subject,body]=specialized;
    if (row.kind === 'action') {
      subject = 'An application needs your input: ' + role;
      body = 'Your application for ' + role + ' needs your input. ' + row.reason + '\n\nOpen the form: ' + row.action_url + '\n\nDownload your CV: ' + (row.cv_id ? origin + '/api/cv/' + encodeURIComponent(row.cv_id) : link) + '\n\nView your application: ' + link;
    }
    try {
      const company=cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL) || COMPANY_EMAIL_DEFAULT;
      const founders=row.kind==='interview-staff' ? (await pilotFounderRecipients(env,company)).slice(1) : [];
      const recipients=row.kind==='interview-staff' ? (founders.length===3 ? founders : [company]) : [row.email];
      for(const to of recipients) {
        const idempotencyKey=to===company || row.kind!=='interview-staff' ? row.id : row.id+'-'+await serviceHex(new TextEncoder().encode(to));
        const receipt=await serviceGateway(env,'email',{idempotencyKey,to,subject,body:body+'\n\nThanks,\nThe GradHarbour team'});
        if(receipt.state!=='accepted') throw new Error('Mail not accepted');
      }
      const sentAt=now();
      await batch(db,[stmt(db,'UPDATE service_mail SET sent_at=? WHERE id=?',sentAt,row.id),mailActivity(db,row,sentAt)]);
    } catch {
      await run(stmt(db,'UPDATE service_mail SET attempts=attempts+1,next_at=? WHERE id=?',serviceFuture(60),row.id));
    }
  }
  for (const [key,group] of digestGroups) {
    const lines = group.map(row => {
      const job = JSON.parse(row.vacancy_json);
      return job.role + ' at ' + job.company + '\nView it: ' + origin + '/dashboard' + customerRolePlace(row.work_id) + '\nCV: ' + origin + '/api/cv/' + encodeURIComponent(row.cv_id);
    });
    try {
      const receipt = await serviceGateway(env,'email',{idempotencyKey:'digest-'+key+'-'+group[0].id,to:group[0].email,
        subject:'Your GradHarbour application digest',body:'The GradHarbour team submitted these applications:\n\n'+lines.join('\n\n')+'\n\nAll your applications: '+origin+'/dashboard'+customerRolePlace()+'\n\nThanks,\nThe GradHarbour team'});
      if (receipt.state !== 'accepted') throw new Error('Mail not accepted');
      const sentAt=now();
      await batch(db,[...group.map(row=>stmt(db,'UPDATE service_mail SET sent_at=? WHERE id=?',sentAt,row.id)),
        systemActivity(db,ACTIVITY_MAILER,'Email sent: application digest',group[0].id,group[0].candidate_id,sentAt,{applications:group.length})]);
    } catch {
      await batch(db,group.map(row=>stmt(db,'UPDATE service_mail SET attempts=attempts+1,next_at=? WHERE id=?',serviceFuture(60),row.id)));
    }
  }
}

async function serviceUpdateOutcomes(env) {
  const db = env.DB;
  const rows = await all(stmt(db,"SELECT id,confirmation FROM delegated_work WHERE state='submitted' AND COALESCE(delivery_method,'provider')='provider' AND next_at<=? ORDER BY next_at LIMIT 8",now()));
  if (!rows.length) return;
  const result = await serviceGateway(env,'outcomes',{submissions:rows.map(row=>({idempotencyKey:row.id,confirmation:row.confirmation}))});
  if (!Array.isArray(result.updates)) throw new Error('Invalid outcome response');
  const updates = new Map(result.updates.map(item=>[item.idempotencyKey,item]));
  for (const row of rows) {
    const item = updates.get(row.id);
    const changes = [stmt(db,'UPDATE delegated_work SET next_at=? WHERE id=?',serviceFuture(15),row.id)];
    if (item?.confirmation === row.confirmation && [...SERVICE_LABELS,...pilotMeetingStates,'assessment','availability','documents'].includes(item.status) && item.status !== 'submitted') {
      const at = now();
      const tracked=await stmt(db,'SELECT * FROM delegated_work WHERE id=?',row.id).first();
      if (tracked && item.status!=='withdrawn') {
        const details=typeof item.details==='string' ? item.details.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,800) : '';
        const eventId=typeof item.eventId==='string' ? item.eventId.slice(0,180) : 'provider-'+item.status;
        await jobEvent(db,tracked,{id:eventId,category:item.status,subject:'Verified provider update',date:at,details,meeting:pilotMeeting(item.meeting)});
      }

      if(item.status==='withdrawn') changes.push(stmt(db,"UPDATE applications SET status='withdrawn',updated_at=? WHERE id=? AND status<>'withdrawn'",at,row.id),
        systemActivity(db,ACTIVITY_ENGINE,'Application withdrawn (provider update)',row.id,null,at));
    }
    await batch(db,changes);
  }
}

async function serviceTick(request,env,url) {
  const pilot=controlledPilot(env);
  const secret = env.GRADHARBOUR_SERVICE_RUN_KEY;
  if (controlledPilotMode(env) && !pilot) fail(503,'The controlled pilot settings are incomplete.');
  if (!secret || secret.length < 32 || (!pilot && !jobGatewayReady(env) && !publicJobBoards(env).length)) fail(503,'Application processing is waiting for a provider connection.');
  if (request.method !== 'POST') fail(405,'Use POST to start processing.');
  const supplied = request.headers.get('authorization') || '';
  const [actual,expected] = await Promise.all([supplied,'Bearer '+secret].map(value=>serviceHex(new TextEncoder().encode(value))));
  let mismatch = 0;
  for (let i=0;i<actual.length;i++) mismatch |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  if (mismatch) fail(401,'Processing authorisation is required.');
  const db = env.DB;
  const lease = serviceFuture(12) + '/' + crypto.randomUUID();
  const [claimed] = await batch(db,[stmt(db,"INSERT INTO service_control(key,value) VALUES ('lease',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE substr(service_control.value,1,24)<? RETURNING key",lease,now())]);
  if (!claimed.results.length) return json({busy:true},202);
  let discovery='completed';
  let discoveryFailure;
  let failedSources=[];
  let fresh=null;
  try {
    const switches=await jobSwitches(db);
    if (!switches.discovery) discovery='paused';
    // The old second engine is retired (company audit 16 Dec 2026, item 55): ApplyJet finds and applies now. It finds no new jobs and
    // starts no new work unless GRADHARBOUR_OLD_ENGINE is 'on'. Work already sent (checking) is still confirmed, and replies and
    // customer updates for it still run, so nothing in flight is lost.
    else if (env.GRADHARBOUR_OLD_ENGINE !== 'on') discovery='retired';
    else {
      try { fresh=await serviceDiscover(env); }
      catch (error) {
        discovery='retry';
        failedSources=Array.isArray(error?.sources) ? error.sources : [];
        if (pilot) {
          const code = error?.code;
          discoveryFailure = /^feed-(?:timeout|transport|response|format|http-[1-5][0-9]{2})$/.test(code) ? code :
            /D1_ERROR|SQLITE_/.test(error?.message) ? 'discovery-database' : 'discovery-processing';
        }
      }
    }
    const rows = await all(stmt(db,"SELECT w.* FROM delegated_work w LEFT JOIN application_permissions p ON p.candidate_id=w.candidate_id LEFT JOIN candidate_cvs c ON c.candidate_id=w.candidate_id AND c.id=p.cv_id JOIN candidates u ON u.id=w.candidate_id WHERE (? IS NULL OR u.email=?) AND w.next_at<=? AND (w.state='checking' OR (w.state='matched' AND ?='completed' AND p.mode='active' AND c.id IS NOT NULL AND p.revision=w.permission_revision)) ORDER BY (w.state='checking') DESC,       COALESCE((SELECT SUM(CASE f.value WHEN 'useful' THEN 1 WHEN 'irrelevant' THEN -1 ELSE 0 END)         FROM job_feedback f JOIN delegated_work earlier ON earlier.id=f.work_id         WHERE f.candidate_id=w.candidate_id AND earlier.id<>w.id AND lower(json_extract(earlier.vacancy_json,'$.role'))=lower(json_extract(w.vacancy_json,'$.role'))),0) DESC,       json_extract(w.vacancy_json,'$.postedAt') DESC,w.next_at LIMIT 8",pilot?.candidate||null,pilot?.candidate||null,now(),discovery));
    for (const row of rows) {
      try { await serviceProcess(env,row,fresh); }
      catch {
        await run(stmt(db,"UPDATE delegated_work SET attempts=attempts+1,next_at=?,reason=CASE WHEN state='checking' THEN 'Waiting for provider confirmation. No repeat submission until checked.' ELSE 'Document preparation needs a retry.' END WHERE id=?",
          serviceFuture(Math.min(360, 10 * 2 ** Math.min(row.attempts,5))),row.id));
      }
    }
    let outcomes='completed';
    if (switches.replies) {
      if(!pilot && jobGatewayReady(env)) { try { await serviceUpdateOutcomes(env); } catch { outcomes='retry'; } }
      try { await jobReadReplies(env,pilot?.candidate); if(!pilot) await pilotAvailabilityReplies(env); } catch { outcomes='retry'; }
    } else outcomes='paused';
    if (switches.notifications && (jobGatewayReady(env) || pilot?.companyMail)) {
      await jobScheduleCustomerUpdates(db,pilot?.candidate);
      if(!pilot) await serviceDeliver(env,url.origin);
    }
    const discoveryResult=fresh?.partial?'partial':discovery;
    if (fresh?.failedSources) failedSources=fresh.failedSources;
    if (pilot?.companyMail) await pilotSourceIncident(env,pilot,discoveryResult,outcomes);
    await serviceRemoveFiles(env);
    await batch(db,[
      stmt(db,"INSERT INTO service_control(key,value) SELECT 'previous_run',value FROM service_control WHERE key='last_run' ON CONFLICT(key) DO UPDATE SET value=excluded.value"),
      stmt(db,"INSERT INTO service_control(key,value) VALUES ('last_run',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",JSON.stringify({
        at:now(),discovery:discoveryResult,discoveryFailure,failedSources:failedSources.length?failedSources:undefined,outcomes,trigger:request.headers.get('x-gradharbour-trigger')==='scheduled'?'scheduled':'manual',
      })),
    ]);
    return json({processed:rows.length,discovery});
  } finally {
    await run(stmt(db,"DELETE FROM service_control WHERE key='lease' AND value=?",lease));
  }
}

