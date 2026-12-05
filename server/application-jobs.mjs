async function serviceGateway(env, action, payload) {
  const base = new URL(env.GRADHARBOUR_SERVICE_GATEWAY);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('Invalid gateway configuration');
  const response = await fetch(base.href.replace(/\/$/, '') + '/' + action, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{ authorization:'Bearer ' + env.GRADHARBOUR_SERVICE_GATEWAY_KEY, 'content-type':'application/json' },
    body:JSON.stringify(payload),
  });
  if (!response.ok) throw new Error('Gateway request failed');
  const bytes = await readBody(response, 1024 * 1024);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function serviceDiscover(env) {
  const db = env.DB;
  const result = await serviceGateway(env, 'vacancies', { country:'IE' });
  if (!Array.isArray(result.vacancies) || result.vacancies.length > 100) throw new Error('Invalid vacancy list');
  const accounts = await all(stmt(db, "SELECT p.* FROM application_permissions p JOIN candidate_cvs c ON c.candidate_id=p.candidate_id AND c.id=p.cv_id WHERE mode='active' ORDER BY p.candidate_id LIMIT 100"));
  const seen = new Set();
  const discoveryAt = now();
  for (const raw of result.vacancies.filter(item=>item && typeof item==='object').sort((a,b)=>String(b.postedAt || '').localeCompare(String(a.postedAt || '')))) {
    const job = serviceVacancy(raw);
    if (!job) continue;
    const vacancy = await serviceHex(new TextEncoder().encode(JSON.stringify([job.employerKey, job.requisition])));
    if (seen.has(vacancy)) continue;
    seen.add(vacancy);
    for (const account of accounts) {
      const reason = serviceReason(job, JSON.parse(account.profile_json));
      const state = reason ? 'skipped' : 'matched';
      const previous = await stmt(db, 'SELECT m.id FROM matches m WHERE m.candidate_id=? AND m.url=? AND NOT EXISTS (SELECT 1 FROM delegated_work d WHERE d.id=m.id) LIMIT 1', account.candidate_id, job.url).first();
      await run(stmt(db, "INSERT INTO delegated_work(id,candidate_id,vacancy_key,vacancy_json,state,reason,permission_revision,next_at) VALUES (?,?,?,?,?,?,?,?) " +
        "ON CONFLICT(candidate_id,vacancy_key) DO UPDATE SET vacancy_json=excluded.vacancy_json,state=excluded.state,reason=excluded.reason,permission_revision=excluded.permission_revision,next_at=excluded.next_at,cv_id=NULL,cv_hash=NULL,cover_text=NULL " +
        "WHERE delegated_work.state IN ('skipped','matched') AND NOT EXISTS (SELECT 1 FROM job_feedback f WHERE f.work_id=delegated_work.id AND f.value IN ('irrelevant','already_applied')) AND (delegated_work.permission_revision<>excluded.permission_revision OR delegated_work.vacancy_json<>excluded.vacancy_json OR (delegated_work.state='skipped' AND excluded.state='matched'))",
        crypto.randomUUID(), account.candidate_id, vacancy, JSON.stringify(job), previous ? 'skipped' : state,
        previous ? 'This vacancy is already in your GradHarbour history.' : reason || 'Verified requirements and preferences match.', account.revision, now()));
    }
  }
  const matched = await all(stmt(db,"SELECT id,vacancy_key FROM delegated_work WHERE state='matched' AND next_at<?",discoveryAt));
  for (const row of matched) if (!seen.has(row.vacancy_key)) await serviceSetState(db,row.id,'skipped','Vacancy is no longer listed by the provider.');
}

async function serviceSetState(db, id, state, reason, actionUrl = null) {
  await run(stmt(db, 'UPDATE delegated_work SET state=?,reason=?,action_url=?,next_at=? WHERE id=?', state, reason, actionUrl, now(), id));
}

async function serviceSaveDocument(env, row, job, profile) {
  const db = env.DB;
  const { pdf, cover } = serviceDocument(job, profile);
  const hash = await serviceHex(pdf);
  const cvId = 'auto-' + row.id + '-' + row.permission_revision + '-' + hash.slice(0,16);
  const filename = 'GradHarbour-' + job.role.replace(/[^a-zA-Z0-9 -]/g,'').trim().slice(0,70) + '.pdf';
  const date = now();
  await batch(db, [
    stmt(db, 'INSERT OR IGNORE INTO matches(id,candidate_id,company,role,location,url,notes,created_at) VALUES (?,?,?,?,?,?,?,?)',
      row.id,row.candidate_id,job.company,job.role,job.location,job.url,'GradHarbour verified the match against your onboarding preferences.',date),
    stmt(db, 'INSERT OR IGNORE INTO cv_cleanup(id,candidate_id,created_at) VALUES (?,?,?)',cvId,row.candidate_id,date),
  ]);
  await env.BUCKET.put(cvKey(cvId),pdf,{ httpMetadata:{ contentType:PDF_TYPE } });
  await batch(db, [
    stmt(db, 'INSERT OR IGNORE INTO application_cv_versions(id,candidate_id,match_id,filename,bytes,created_at) VALUES (?,?,?,?,?,?)',
      cvId,row.candidate_id,row.id,filename,pdf.byteLength,date),
    stmt(db, 'UPDATE delegated_work SET cv_id=?,cv_hash=?,cover_text=? WHERE id=?',cvId,hash,cover,row.id),
    stmt(db, 'DELETE FROM cv_cleanup WHERE id=?',cvId),
  ]);
  return { cvId, hash, filename, cover };
}

async function serviceRecordSubmission(db, row, result) {
  const confirmation = field(result.confirmation, 'Submission confirmation', 500, true);
  if (result.cvHash !== row.cv_hash) throw new Error('Submission file could not be verified');
  const evidence = result.evidenceUrl ? httpsUrl(result.evidenceUrl,'Confirmation link') : '';
  const date = now();
  await batch(db, [
    stmt(db, "INSERT OR IGNORE INTO applications(id,match_id,status,notes,evidence_url,created_at,updated_at,cv_version_id,submitted_on) VALUES (?,?,'submitted',?,?,?,?,?,?)",
      row.id,row.id,'Provider confirmed receipt.',evidence,date,date,row.cv_id,date.slice(0,10)),
    stmt(db, "UPDATE matches SET decision='approved',decided_at=?,review_cv_id=? WHERE id=?",date,row.cv_id,row.id),
    stmt(db, "UPDATE delegated_work SET state='submitted',confirmation=?,reason='Provider confirmed receipt.',next_at=? WHERE id=?",confirmation,date,row.id),
    stmt(db, "INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,work_id,next_at) VALUES (?,?,'application',?,?)",'application-'+row.id,row.candidate_id,row.id,date),
  ]);
}

async function serviceProcess(env, row) {
  const db = env.DB;
  const job = JSON.parse(row.vacancy_json);
  if (row.state === 'checking') {
    if (row.delivery_method==='gmail') return jobEmailLookup(env,row);
    const result = await serviceGateway(env,'lookup',{ idempotencyKey:row.id });
    if (result.state === 'submitted') return serviceRecordSubmission(db,row,result);
    if (result.state !== 'absent') throw new Error('Submission confirmation pending');
    if (row.cv_id && !await stmt(db, 'SELECT id FROM application_cv_versions WHERE id=?', row.cv_id).first()) throw new Error('The previous submission file is missing');
  }
  const account = await stmt(db, "SELECT p.*, c.email FROM application_permissions p JOIN candidates c ON c.id=p.candidate_id JOIN candidate_cvs v ON v.candidate_id=p.candidate_id AND v.id=p.cv_id WHERE p.candidate_id=? AND p.mode='active'",row.candidate_id).first();
  if (!account || account.revision !== row.permission_revision || isRetiredOperator(env, account.email)) {
    return serviceSetState(db,row.id,'matched','Application permission is paused or needs reconfirmation.');
  }
  const match = await getMatch(db,row.id);
  if (match?.decision === 'declined') return serviceSetState(db,row.id,'skipped','You declined or withdrew this vacancy.');
  if (await getApplication(db,row.id)) return serviceSetState(db,row.id,'issue','A submission is already recorded. Check the existing application.');
  const p = JSON.parse(account.profile_json);
  const issue = serviceReason(job,p);
  if (issue) return serviceSetState(db,row.id,'skipped',issue);

  if (!row.cv_id) {
    const doc = await serviceSaveDocument(env,row,job,p);
    row.cv_id = doc.cvId;
    row.cv_hash = doc.hash;
    row.cover_text = doc.cover;
  }
  if (job.personalAction || (!job.email && !job.delegated)) {
    return serviceCustomerAction(db,row,job.personalAction || job.url,job.actionReason || 'Open the employer form and submit using the prepared documents.');
  }
  if (!(await jobSwitches(db)).submission) return;
  const mailbox=await jobMailboxAccess(env,row.candidate_id);
  if (!mailbox) {
    await run(stmt(db,"UPDATE delegated_work SET reason='Connect your job-search mailbox to continue. Your documents are ready.',next_at=? WHERE id=?",serviceFuture(15),row.id));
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
  let binary = '';
  for (let offset=0; offset<bytes.length; offset+=8192) binary += String.fromCharCode(...bytes.slice(offset,offset+8192));
  const [claimed] = await batch(db, [stmt(db, "UPDATE delegated_work SET state='checking',reason='Checking provider confirmation.',next_at=?,delivery_day=?,delivery_method=?,delivery_address=? WHERE id=? AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.id=delegated_work.id AND m.decision='declined') AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.match_id=delegated_work.id) AND NOT EXISTS (SELECT 1 FROM job_feedback f WHERE f.work_id=delegated_work.id AND f.value IN ('irrelevant','already_applied')) AND EXISTS (SELECT 1 FROM job_mailboxes j WHERE j.candidate_id=delegated_work.candidate_id AND j.disconnected_at IS NULL AND j.connected_at=?) AND NOT EXISTS (SELECT 1 FROM service_control c WHERE c.key='integration:submission' AND c.value='paused') AND EXISTS (SELECT 1 FROM application_permissions p JOIN candidate_cvs c ON c.candidate_id=p.candidate_id AND c.id=p.cv_id WHERE p.candidate_id=? AND p.mode='active' AND p.revision=?) RETURNING id",
    serviceFuture(10),today,job.email?'gmail':'provider',mailbox.address,row.id,mailbox.connectedAt,row.candidate_id,row.permission_revision)]);
  if (!claimed.results.length) return serviceSetState(db,row.id,'matched','Application permission or approval changed before submission.');
  if (job.email) {
    const sent=await jobMailCall(env,row.candidate_id,mailbox,'messages/send',{method:'POST',
      headers:{'content-type':'application/json'},body:JSON.stringify({raw:jobApplicationMime(row,job,mailbox,p,cv,bytes)})});
    return jobEmailRecord(db,row,sent);
  }
  const result = await serviceGateway(env,'submit',{ idempotencyKey:row.id, employerKey:job.employerKey, requisition:job.requisition,
    jobUrl:job.url, applicant:{name:p.name,email:mailbox.address,workAuthorisation:p.workRight,sponsorship:p.sponsorship,answers:p.answers},
    cv:{ name:cv.filename, mime:PDF_TYPE, base64:btoa(binary),sha256:row.cv_hash }, cover:row.cover_text || null });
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
    const link = origin + '/dashboard.html#applications';
    let subject = 'Welcome to GradHarbour';
    let body = 'Welcome to GradHarbour. Open your dashboard to upload your CV and set up your applications.\n\n' + origin + '/dashboard.html';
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
        '\nDownload the CV we sent (sign-in required): ' + origin + '/api/cv/' + encodeURIComponent(row.cv_id);
    }
    if (['application','sent-email'].includes(row.kind) && profile.mail==='none') {
      await run(stmt(db,'DELETE FROM service_mail WHERE id=?',row.id));
      continue;
    }
    const specialized=jobMailCopy(row,origin);
    if (specialized) [subject,body]=specialized;
    if (row.kind === 'action') {
      subject = 'An application needs your input: ' + role;
      body = 'Your application for ' + role + ' needs your input. ' + row.reason + '\n\nOpen the form: ' + row.action_url + '\n\nDownload your CV: ' + (row.cv_id ? origin + '/api/cv/' + encodeURIComponent(row.cv_id) : link) + '\n\nApplication dashboard: ' + link;
    }
    try {
      const receipt = await serviceGateway(env,'email',{idempotencyKey:row.id,to:row.kind==='interview-staff' ? cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL) || 'gradharbour@gmail.com' : row.email,subject,body:body+'\n\nThanks,\nThe GradHarbour team'});
      if (receipt.state !== 'accepted') throw new Error('Mail not accepted');
      await run(stmt(db,'UPDATE service_mail SET sent_at=? WHERE id=?',now(),row.id));
    } catch {
      await run(stmt(db,'UPDATE service_mail SET attempts=attempts+1,next_at=? WHERE id=?',serviceFuture(60),row.id));
    }
  }
  for (const [key,group] of digestGroups) {
    const lines = group.map(row => {
      const job = JSON.parse(row.vacancy_json);
      return job.role + ' at ' + job.company + '\nCV: ' + origin + '/api/cv/' + encodeURIComponent(row.cv_id);
    });
    try {
      const receipt = await serviceGateway(env,'email',{idempotencyKey:'digest-'+key+'-'+group[0].id,to:group[0].email,
        subject:'Your GradHarbour application digest',body:'The GradHarbour team submitted these applications:\n\n'+lines.join('\n\n')+'\n\nView your applications: '+origin+'/dashboard.html#applications\n\nThanks,\nThe GradHarbour team'});
      if (receipt.state !== 'accepted') throw new Error('Mail not accepted');
      await batch(db,group.map(row=>stmt(db,'UPDATE service_mail SET sent_at=? WHERE id=?',now(),row.id)));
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
    const changes = [stmt(db,'UPDATE delegated_work SET next_at=? WHERE id=?',serviceFuture(1440),row.id)];
    if (item?.confirmation === row.confirmation && SERVICE_LABELS.includes(item.status) && item.status !== 'submitted') {
      const at = now();
      const tracked=await stmt(db,'SELECT * FROM delegated_work WHERE id=?',row.id).first();
      if (tracked && ['interview','rejected','offer'].includes(item.status)) {
        const details=typeof item.details==='string' ? item.details.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,800) : '';
        const eventId=typeof item.eventId==='string' ? item.eventId.slice(0,180) : 'provider-'+item.status;
        await jobEvent(db,tracked,{id:eventId,category:item.status,subject:'Verified provider update',date:at,details});
      }

      changes.push(stmt(db,"UPDATE applications SET status=?,updated_at=?,first_interview_at=CASE WHEN ?='interview' THEN COALESCE(first_interview_at,?) ELSE first_interview_at END,first_offer_at=CASE WHEN ?='offer' THEN COALESCE(first_offer_at,?) ELSE first_offer_at END WHERE id=? AND status<>? AND status<>'withdrawn'",item.status,at,item.status,at,item.status,at,row.id,item.status));
    }
    await batch(db,changes);
  }
}

async function serviceTick(request,env,url) {
  const secret = env.GRADHARBOUR_SERVICE_RUN_KEY;
  if (!secret || secret.length < 32 || !env.GRADHARBOUR_SERVICE_GATEWAY || !env.GRADHARBOUR_SERVICE_GATEWAY_KEY) fail(503,'Application processing is waiting for a provider connection.');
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
  try {
    const switches=await jobSwitches(db);
    if (!switches.discovery) discovery='paused';
    else { try { await serviceDiscover(env); } catch { discovery='retry'; } }
    const rows = await all(stmt(db,"SELECT w.* FROM delegated_work w LEFT JOIN application_permissions p ON p.candidate_id=w.candidate_id LEFT JOIN candidate_cvs c ON c.candidate_id=w.candidate_id AND c.id=p.cv_id WHERE w.next_at<=? AND (w.state='checking' OR (w.state='matched' AND ?='completed' AND p.mode='active' AND c.id IS NOT NULL AND p.revision=w.permission_revision)) ORDER BY (w.state='checking') DESC, json_extract(w.vacancy_json,'$.postedAt') DESC,w.next_at LIMIT 8",now(),discovery));
    for (const row of rows) {
      try { await serviceProcess(env,row); }
      catch {
        await run(stmt(db,"UPDATE delegated_work SET attempts=attempts+1,next_at=?,reason=CASE WHEN state='checking' THEN 'Waiting for provider confirmation. No repeat submission until checked.' ELSE 'Document preparation needs a retry.' END WHERE id=?",
          serviceFuture(Math.min(360, 10 * 2 ** Math.min(row.attempts,5))),row.id));
      }
    }
    let outcomes='completed';
    if (switches.replies) {
      try { await serviceUpdateOutcomes(env); await jobReadReplies(env); } catch { outcomes='retry'; }
    } else outcomes='paused';
    if (switches.notifications) { await jobScheduleCustomerUpdates(db); await serviceDeliver(env,url.origin); }
    await serviceRemoveFiles(env);
    await run(stmt(db,"INSERT INTO service_control(key,value) VALUES ('last_run',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",JSON.stringify({at:now(),discovery,outcomes})));
    return json({processed:rows.length,discovery});
  } finally {
    await run(stmt(db,"DELETE FROM service_control WHERE key='lease' AND value=?",lease));
  }
}

