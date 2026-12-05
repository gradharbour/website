async function servicePrivateRoute(request, env, url, user) {
  const db = env.DB;
  const path = url.pathname;
  if (path === '/api/application-service/mailbox' || path.startsWith('/api/application-service/mailbox/')) return jobMailboxRoute(request,env,url,user);
  if (path.startsWith('/api/application-service/feedback/')) return jobFeedback(request,env,url,user);
  if (path === '/api/application-service') return serviceAccount(request,env,user);
  if (path === '/api/application-service/export' && request.method === 'GET') {
    const [profile, cv, cvs, work, permission, permissionEvents, applications, support] = await Promise.all([
      getProfile(db,user.id),getCv(db,user.id),listTailoredCvs(db,user.id),
      all(stmt(db,'SELECT * FROM delegated_work WHERE candidate_id=?',user.id)),
      stmt(db,'SELECT * FROM application_permissions WHERE candidate_id=?',user.id).first(),
      all(stmt(db,'SELECT * FROM application_permission_events WHERE candidate_id=? ORDER BY revision',user.id)),
      all(stmt(db,'SELECT a.* FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?',user.id)),
      all(stmt(db,'SELECT id,message,created_at,reply,replied_at FROM support_messages WHERE candidate_id=?',user.id)),
    ]);
    return new Response(JSON.stringify({profile,permission,permissionEvents,cv,cvs,work,applications,support},null,2),{headers:{
      'content-type':'application/json','content-disposition':'attachment; filename="GradHarbour-account.json"','cache-control':'private, no-store',
    }});
  }
  if (path === '/api/application-service/deletion' && request.method === 'POST') {
    const data = await readJson(request);
    if (data.confirm !== true) fail(422,'Confirm that you want to request deletion.');
    const at = now();
    await batch(db,[
      ensureCandidate(db,user),
      stmt(db,"UPDATE application_permissions SET mode='withdrawn',revision=revision+1,updated_at=? WHERE candidate_id=? AND mode<>'withdrawn'",at,user.id),
      stmt(db,'INSERT OR IGNORE INTO application_permission_events SELECT candidate_id, revision, mode, updated_at FROM application_permissions WHERE candidate_id=? AND updated_at=?',user.id,at),
      stmt(db,'INSERT OR IGNORE INTO service_deletion_requests(candidate_id,requested_at) VALUES (?,?)',user.id,at),
    ]);
    return json({requested:true},202);
  }
  const prep = path.match(/^\/api\/application-service\/([^/]+)\/interview-prep$/);
  if (prep && request.method==='GET') {
    const row=await stmt(db,"SELECT d.vacancy_json,d.cv_id FROM delegated_work d JOIN applications a ON a.id=d.id WHERE d.id=? AND d.candidate_id=? AND a.first_interview_at IS NOT NULL",decodePath(prep[1]),user.id).first();
    if (!row) fail(404,'Interview preparation is not available.');
    const job=JSON.parse(row.vacancy_json);
    const cv=url.origin+'/api/cv/'+encodeURIComponent(row.cv_id);
    const prompts=(job.required || []).map(requirement=>'- Prepare an example from your CV that shows '+requirement+'. Include what you did and the result.');
    const body=[job.role+' at '+job.company,'Role listing: '+job.url,'CV sent for this role: '+cv,
       'Review the exact CV before the interview. Prepare examples that explain your contribution, what you learned, and any results you can verify.',...prompts,
       'Confirm the format and time in the original recruiter message. Prepare questions about the role and the team.','','The GradHarbour team'].join('\n');
    return new Response(body,{headers:{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="GradHarbour-interview-prep.txt"','cache-control':'private, no-store'}});
  }
  const cover = path.match(/^\/api\/application-service\/([^/]+)\/cover$/);
  if (cover && request.method === 'GET') {
    const row = await stmt(db,'SELECT cover_text FROM delegated_work WHERE id=? AND candidate_id=?',decodePath(cover[1]),user.id).first();
    if (!row?.cover_text) fail(404,'Cover letter not found.');
    return new Response(row.cover_text,{headers:{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="GradHarbour-cover-letter.txt"','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
  }
  fail(404,'This page was not found.');
}

async function serviceOperations(env,role) {
  const db = env.DB;
  const [customers,work,email,last,issues,deletions] = await Promise.all([
    stmt(db,'SELECT COUNT(*) AS total FROM candidates').first(),
    all(stmt(db,'SELECT state, COUNT(*) AS total FROM delegated_work GROUP BY state')),
    stmt(db,'SELECT COUNT(sent_at) AS accepted, COUNT(*)-COUNT(sent_at) AS pending, SUM(CASE WHEN attempts>0 AND sent_at IS NULL THEN 1 ELSE 0 END) AS retrying FROM service_mail').first(),
    stmt(db,"SELECT value FROM service_control WHERE key='last_run'").first(),
    all(stmt(db,"SELECT id,vacancy_json,state,CASE WHEN EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id=delegated_work.id AND e.category='review') THEN 'A recruiter message needs a manual match or review.' ELSE reason END AS reason FROM delegated_work WHERE state IN ('checking','issue','action') OR (attempts>0 AND state='matched') OR EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id=delegated_work.id AND e.category='review') ORDER BY next_at LIMIT 30")),
    role === 'owner' ? all(stmt(db,'SELECT c.id,c.email,d.requested_at AS requestedAt FROM service_deletion_requests d JOIN candidates c ON c.id=d.candidate_id ORDER BY d.requested_at LIMIT 30')) : [],
  ]);
  return json({customers:customers.total,work,email,integrations:await jobSwitches(db),canToggle:role==='owner',mailboxAvailable:jobMailboxEnabled(env),
    unfinished:(await stmt(db,"SELECT COUNT(*) AS total FROM candidates c WHERE NOT EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id=c.id AND p.cv_id<>'')").first()).total,
    sources:await all(stmt(db,"SELECT COALESCE(json_extract(d.vacancy_json,'$.source'),'Provider') AS name,COUNT(*) AS found,SUM(CASE WHEN d.state IN ('submitted','emailed') THEN 1 ELSE 0 END) AS applications,SUM(CASE WHEN a.first_interview_at IS NOT NULL THEN 1 ELSE 0 END) AS interviews FROM delegated_work d LEFT JOIN applications a ON a.id=d.id GROUP BY name ORDER BY found DESC")),
    connectedMailboxes:(await stmt(db,"SELECT COUNT(*) AS total FROM job_mailboxes WHERE disconnected_at IS NULL").first()).total,last:last?JSON.parse(last.value):null,
    connected:Boolean(env.GRADHARBOUR_SERVICE_GATEWAY && env.GRADHARBOUR_SERVICE_GATEWAY_KEY && env.GRADHARBOUR_SERVICE_RUN_KEY),
    deletions,issues:issues.map(row=>{const job=JSON.parse(row.vacancy_json);return {company:job.company,role:job.role,state:row.state,reason:row.reason};})});
}


async function serviceRemoveFiles(env) {
  const db = env.DB;
  const files = await all(stmt(db,'SELECT file_id FROM service_file_deletions ORDER BY requested_at LIMIT 100'));
  for (const {file_id} of files) {
    try {
      await env.BUCKET.delete(cvKey(file_id));
      await run(stmt(db,'DELETE FROM service_file_deletions WHERE file_id=?',file_id));
    } catch { /* The outstanding object stays in the deletion ledger. */ }
  }
  return (await stmt(db,'SELECT COUNT(*) AS pending FROM service_file_deletions').first()).pending;
}

async function serviceApproveDeletion(request,env,user) {
  if (!user.isOwner) fail(403,'Primary owner access is required.');
  if (request.method !== 'POST') fail(405,'Use POST to complete deletion.');
  const db = env.DB;
  const data = await readJson(request);
  if (data.retryFiles === true) return json({pendingFiles:await serviceRemoveFiles(env)});
  const id = field(data.candidateId,'Account identifier',200,true);
  const requested = await stmt(db,'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id=?',id).first();
  if (!requested) fail(404,'Deletion request not found.');
  const inFlight = await stmt(db,"SELECT id FROM delegated_work WHERE candidate_id=? AND state='checking' LIMIT 1",id).first();
  const lease = await stmt(db,"SELECT key FROM service_control WHERE key='lease' AND substr(value,1,24)>?",now()).first();
  if (inFlight || lease) fail(409,'Wait for active work and uncertain submissions to finish before deleting.');
  const mailbox = await jobMailboxRow(db,id);
  if (mailbox && !mailbox.disconnected_at) {
    try { await jobGoogleRevoke(await jobDecrypt(env,mailbox)); } catch { /* Local deletion also removes the stored grant. */ }
  }
  const queries = [
    stmt(db,'INSERT OR IGNORE INTO service_file_deletions SELECT id,? FROM candidate_cvs WHERE candidate_id=? UNION SELECT id,? FROM application_cv_versions WHERE candidate_id=? UNION SELECT id,? FROM cv_cleanup WHERE candidate_id=?',now(),id,now(),id,now(),id),
    stmt(db,'DELETE FROM application_status_events WHERE application_id IN (SELECT a.id FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?)',id),
    stmt(db,'DELETE FROM applications WHERE match_id IN (SELECT id FROM matches WHERE candidate_id=?)',id),
    stmt(db,'DELETE FROM match_decision_events WHERE candidate_id=?',id),
    stmt(db,'UPDATE matches SET review_cv_id=NULL WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM application_cv_versions WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM support_replies WHERE message_id IN (SELECT id FROM support_messages WHERE candidate_id=?)',id),
    stmt(db,'DELETE FROM early_access_signups WHERE email=(SELECT email FROM candidates WHERE id=?)',id),
  ];
  for (const table of ['job_mailbox_states','job_mailboxes','job_feedback','service_mail','delegated_work','application_permission_events','application_permissions','service_deletion_requests','candidate_search_preferences','candidate_profiles','candidate_cvs','cv_cleanup','support_messages','matches']) {
    queries.push(stmt(db,'DELETE FROM '+table+' WHERE candidate_id=?',id));
  }
  queries.push(stmt(db,'DELETE FROM candidates WHERE id=?',id));
  await batch(db,queries);
  return json({removed:true,pendingFiles:await serviceRemoveFiles(env)});
}
