async function servicePrivateRoute(request, env, url, user) {
  const db = env.DB;
  const path = url.pathname;
  if (path === '/api/application-service/mailbox' || path.startsWith('/api/application-service/mailbox/')) return jobMailboxRoute(request,env,url,user);
  if (path.startsWith('/api/application-service/feedback/')) return jobFeedback(request,env,url,user);
  if (path === '/api/application-service/draft') return serviceDraft(request,env,user);
  if (path === '/api/application-service/linkedin-copy' && request.method==='GET') return serviceLinkedInCopy(env,user);
  if (path === '/api/application-service') return serviceAccount(request,env,user);
  if (path === '/api/application-service/export' && request.method === 'GET') {
    // Everything GradHarbour keeps about this person (their copy of their data). Sign-in secrets (password hash,
    // session and mailbox tokens) and staff-only notes are left out. Website forms are matched on the account email.
    const email = cleanEmail(user.email || '');
    const mine = (sql) => all(stmt(db, sql, user.id));
    const byEmail = (sql) => email ? all(stmt(db, sql, email)) : [];
    const [profile, cv, cvs, work, permission, permissionEvents, applications, support, supportReplies, searchPreferences, matches,
      decisionEvents, applicationUpdates, jobMail, feedback, availabilityReplies, mailbox, draft, deliverables, sessions, links, services,
      enquiries, leads, introCalls] = await Promise.all([
      getProfile(db,user.id),getCv(db,user.id),listTailoredCvs(db,user.id),
      all(stmt(db,'SELECT * FROM delegated_work WHERE candidate_id=?',user.id)),
      stmt(db,'SELECT * FROM application_permissions WHERE candidate_id=?',user.id).first(),
      all(stmt(db,'SELECT * FROM application_permission_events WHERE candidate_id=? ORDER BY revision',user.id)),
      all(stmt(db,'SELECT a.* FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?',user.id)),
      all(stmt(db,'SELECT id,message,created_at,reply,replied_at FROM support_messages WHERE candidate_id=?',user.id)),
      mine('SELECT r.message_id,r.reply,r.created_at FROM support_replies r JOIN support_messages s ON s.id=r.message_id WHERE s.candidate_id=? ORDER BY r.created_at'),
      stmt(db,'SELECT * FROM candidate_search_preferences WHERE candidate_id=?',user.id).first(),
      mine('SELECT id,company,role,location,url,notes,decision,created_at,decided_at FROM matches WHERE candidate_id=? ORDER BY created_at'),
      mine('SELECT match_id,decision,occurred_at FROM match_decision_events WHERE candidate_id=? ORDER BY occurred_at'),
      mine('SELECT application_id,source,category,sender,subject,received_at,added_by,created_at FROM application_updates WHERE candidate_id=? ORDER BY received_at'),
      mine('SELECT e.work_id,e.category,e.subject,e.received_at FROM job_mail_events e JOIN delegated_work d ON d.id=e.work_id WHERE d.candidate_id=? ORDER BY e.received_at'),
      mine('SELECT work_id,value,at FROM job_feedback WHERE candidate_id=?'),
      mine('SELECT work_id,address,reply_to,subject,availability,status,created_at FROM availability_replies WHERE candidate_id=?'),
      stmt(db,'SELECT address,connected_at,disconnected_at FROM job_mailboxes WHERE candidate_id=?',user.id).first(),
      stmt(db,'SELECT cv_id,profile_json,updated_at FROM onboarding_drafts WHERE candidate_id=?',user.id).first(),
      mine('SELECT service,status,note,file_url,updated_at FROM service_deliverables WHERE candidate_id=?'),
      mine("SELECT id,starts_at,duration_min,status,created_at FROM intro_calls WHERE candidate_id=? AND kind='session' ORDER BY starts_at"),
      stmt(db,'SELECT linkedin_url,updated_at FROM candidate_links WHERE candidate_id=?',user.id).first(),
      mine('SELECT service,purchased_on,expires_on,removed_at FROM customer_services WHERE candidate_id=? ORDER BY purchased_on'),
      byEmail('SELECT id,message,created_at FROM public_enquiries WHERE reply_email=? ORDER BY created_at'),
      byEmail(`SELECT id,name,email,phone,country,visa_type,permission_end,graduation_date,target_role,blocker,recommended_service,score,
        marketing_opt_in,status,created_at FROM funnel_leads WHERE email=? ORDER BY created_at`),
      byEmail("SELECT id,name,email,phone,starts_at,duration_min,status,created_at FROM intro_calls WHERE email=? AND kind<>'session' ORDER BY starts_at"),
    ]);
    return new Response(JSON.stringify({exportedAt:now(),account:{email,name:user.name||null},profile,searchPreferences,links,permission,
      permissionEvents,draft,cv,cvs,matches,decisionEvents,work,applications,applicationUpdates,jobMail,feedback,availabilityReplies,mailbox,
      services,deliverables,sessions,support,supportReplies,forms:{enquiries,leads,introCalls}},null,2),{headers:{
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
  const calendar=path.match(/^\/api\/application-service\/([^/]+)\/interview\.ics$/);
  if(calendar && request.method==='GET') return pilotCalendarRoute(env,user,decodePath(calendar[1]));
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

async function serviceOperations(env,user,role) {
  const db = env.DB;
  const pilot=controlledPilot(env);
  const pilotFounder=pilot && (await pilotNoticeFounders(env,pilot)).includes(user.email);
  const canReview=role==='owner' || role==='admin' || pilotFounder;
  const pilotCandidate=pilot?.candidate||null;
  const [customers,work,email,last,issues,deletions,mailboxes,interviews,applicationTiming] = await Promise.all([
    stmt(db,'SELECT COUNT(*) AS total FROM candidates').first(),
    all(stmt(db,'SELECT state, COUNT(*) AS total FROM delegated_work GROUP BY state')),
    stmt(db,'SELECT COUNT(sent_at) AS accepted, COUNT(*)-COUNT(sent_at) AS pending, COALESCE(SUM(CASE WHEN attempts>0 AND sent_at IS NULL THEN 1 ELSE 0 END),0) AS retrying FROM service_mail').first(),
    stmt(db,"SELECT value FROM service_control WHERE key='last_run'").first(),
    canReview ? all(stmt(db,`SELECT d.id,d.vacancy_json,d.state,c.email,d.delivery_method,d.attempts,
      CASE WHEN EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id=d.id AND e.category='review')
        THEN 'A recruiter message needs a manual match or review.' ELSE d.reason END AS reason
      FROM delegated_work d JOIN candidates c ON c.id=d.candidate_id WHERE (? IS NULL OR c.email=?) AND
      (d.state IN ('checking','issue','action') OR (d.attempts>0 AND d.state='matched')
       OR EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id=d.id AND e.category='review'))
      ORDER BY d.next_at LIMIT 30`,pilotCandidate,pilotCandidate)) : [],
    role === 'owner' ? all(stmt(db,'SELECT c.id,c.email,d.requested_at AS requestedAt FROM service_deletion_requests d JOIN candidates c ON c.id=d.candidate_id ORDER BY d.requested_at LIMIT 30')) : [],
    canReview ? all(stmt(db,`SELECT c.email,m.address,m.disconnected_at FROM job_mailboxes m
      JOIN candidates c ON c.id=m.candidate_id WHERE m.disconnected_at IS NOT NULL AND (? IS NULL OR c.email=?)
      ORDER BY m.disconnected_at DESC LIMIT 20`,pilotCandidate,pilotCandidate)) : [],
    canReview ? serviceInterviewQueue(db,pilot) : [],
    stmt(db,`WITH consent AS (
        SELECT candidate_id,MIN(occurred_at) AS first_at FROM application_permission_events WHERE mode='active' GROUP BY candidate_id
      ), sent AS (
        SELECT candidate_id,MIN(sent_at) AS first_at FROM delegated_work WHERE sent_at IS NOT NULL GROUP BY candidate_id
      ) SELECT COUNT(*) AS sampleSize,AVG((julianday(sent.first_at)-julianday(consent.first_at))*24) AS hours
      FROM sent JOIN consent USING(candidate_id) JOIN candidates c ON c.id=consent.candidate_id
      WHERE sent.first_at>=consent.first_at AND (? IS NULL OR c.email=?)`,pilotCandidate,pilotCandidate).first(),
  ]);
  return json({customers:customers.total,work,email,integrations:await jobSwitches(db),canToggle:role==='owner',mailboxAvailable:jobMailboxEnabled(env),
    unfinished:(await stmt(db,"SELECT COUNT(*) AS total FROM candidates c WHERE NOT EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id=c.id AND p.cv_id<>'')").first()).total,
    health:await pilotHealth(env),
    interviews,mailboxes,applicationTiming,
    sourceCapabilities:jobSourceStatus(env),
    sources:await all(stmt(db,"SELECT COALESCE(json_extract(d.vacancy_json,'$.source'),'Provider') AS name,COUNT(*) AS found,SUM(CASE WHEN d.state IN ('submitted','emailed') THEN 1 ELSE 0 END) AS applications,SUM(CASE WHEN a.first_interview_at IS NOT NULL THEN 1 ELSE 0 END) AS interviews FROM delegated_work d LEFT JOIN applications a ON a.id=d.id GROUP BY name ORDER BY found DESC")),
    connectedMailboxes:(await stmt(db,"SELECT COUNT(*) AS total FROM job_mailboxes WHERE disconnected_at IS NULL").first()).total,last:last?JSON.parse(last.value):null,
    pilot:Boolean(pilot),connected:Boolean(env.GRADHARBOUR_SERVICE_RUN_KEY && (pilot || jobGatewayReady(env))),
    deletions,issues:issues.map(row=>{
      const job=JSON.parse(row.vacancy_json);
      return {id:row.id,email:row.email,company:job.company,role:job.role,state:row.state,reason:row.reason,attempts:row.attempts,
        recovery:row.state==='checking' ? 'Check the original provider or Sent folder for a receipt before retrying.' :
          row.state==='action' ? 'Open the application and check the customer step.' :
          row.state==='matched' ? 'Check the vacancy source and the document preparation job.' : 'Review the recruiter message or provider result.'};
    })});
}

function serviceInterviewQueue(db,pilot) {
  return all(stmt(db,`WITH latest AS (
    SELECT c.email,d.id,d.vacancy_json,e.category,e.received_at,e.meeting_json,
      json_extract(e.meeting_json,'$.deadline') AS deadline,
      ROW_NUMBER() OVER (PARTITION BY d.id ORDER BY e.received_at DESC,
        CASE e.category WHEN 'interview-cancelled' THEN 3 WHEN 'interview-rescheduled' THEN 2 ELSE 1 END DESC,e.provider_id DESC) AS position
    FROM job_mail_events e JOIN delegated_work d ON d.id=e.work_id JOIN candidates c ON c.id=d.candidate_id
    JOIN applications a ON a.id=d.id
    WHERE a.status='interview' AND e.category IN ('interview','interview-rescheduled','interview-cancelled')
      AND (? IS NULL OR (c.email=? AND json_extract(d.vacancy_json,'$.pilotBoard')=?))
  ) SELECT email,id,vacancy_json,category,received_at,meeting_json,deadline
    FROM latest WHERE position=1 AND category<>'interview-cancelled'
    ORDER BY deadline IS NULL,deadline,received_at DESC,id LIMIT 25`,pilot?.candidate||null,pilot?.candidate||null,pilot?.board||null));
}

async function serviceRemoveFiles(env) {
  const db = env.DB;
  const files = await all(stmt(db,'SELECT file_id FROM service_file_deletions ORDER BY requested_at LIMIT 100'));
  for (const {file_id} of files) {
    try {
      await env.BUCKET.delete(cvKey(file_id));
      await env.BUCKET.delete(cvDocxKey(file_id));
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
  if (data.retryFiles === true) { user.tracked = true; return json({pendingFiles:await serviceRemoveFiles(env)}); } // A file retry is not a new deletion.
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
  // Contacts forgets them too. A hash of the email stops an import or the scraper feed adding them again (crm-records.mjs).
  const contactEmail = (await stmt(db,'SELECT lower(email) AS email FROM candidates WHERE id=?',id).first())?.email;
  // Confirmation screenshots from cloud sessions are personal data in the file store: remove them first, and stop (rows kept) if one cannot be removed.
  for (const {proof_key} of await all(stmt(db,'SELECT proof_key FROM applydesk_cloud_sessions WHERE candidate_id=? AND proof_key IS NOT NULL',id))) {
    try { await env.BUCKET.delete(proof_key); } catch { fail(502,'A confirmation screenshot could not be removed. Try again.'); }
  }
  const queries = [
    stmt(db,'DELETE FROM crm_activities WHERE person_id IN (SELECT id FROM crm_people WHERE candidate_id=?1 OR email=?2 OR merged_into IN (SELECT id FROM crm_people WHERE candidate_id=?1 OR email=?2))',id,contactEmail||''),
    stmt(db,'DELETE FROM crm_people WHERE merged_into IN (SELECT id FROM crm_people WHERE candidate_id=?1 OR email=?2)',id,contactEmail||''),
    stmt(db,'DELETE FROM crm_people WHERE candidate_id=?1 OR email=?2',id,contactEmail||''),
    ...(contactEmail ? [stmt(db,"INSERT OR IGNORE INTO crm_suppressions (email_hash,reason,created_by,created_at) VALUES (?,'erased',?,?)",await recHash(contactEmail),user.email,now())] : []),
    // Sign-in data goes too: Google sessions by account id, and the email account (password, codes, wrong-password count
    // and its sessions) by the customer's email, so a deleted customer can no longer sign in or show as having an account.
    stmt(db,'DELETE FROM account_sessions WHERE account_id=?1 OR email=(SELECT lower(email) FROM candidates WHERE id=?1)',id),
    stmt(db,'DELETE FROM account_passwords WHERE email=(SELECT lower(email) FROM candidates WHERE id=?)',id),
    stmt(db,'DELETE FROM account_password_failures WHERE email=(SELECT lower(email) FROM candidates WHERE id=?)',id),
    stmt(db,'DELETE FROM account_email_codes WHERE email=(SELECT lower(email) FROM candidates WHERE id=?)',id),
    // Older rows may carry the customer's name or email in the action text ("Signed in to LinkedIn for <name>"): take it out first.
    stmt(db,`UPDATE staff_activity SET action=replace(replace(CASE WHEN action LIKE 'Signed in to % for %' THEN substr(action,1,instr(action,' for ')-1) ELSE action END,
      COALESCE((SELECT email FROM candidates WHERE id=?1),''),'a deleted customer'),COALESCE((SELECT name FROM candidate_profiles WHERE candidate_id=?1),''),'a deleted customer')
      WHERE candidate_id=?1 OR subject_id=?1`,id),
    // The activity log keeps what happened and who on the team did it, without this person's identity.
    stmt(db,`UPDATE staff_activity SET actor_id=CASE WHEN actor_id=?1 THEN 'deleted-account' ELSE actor_id END,
      actor_email=CASE WHEN actor_id=?1 THEN 'deleted account' ELSE actor_email END,
      subject_id=CASE WHEN subject_id=?1 THEN 'deleted-account' ELSE subject_id END, candidate_id=NULL, details=NULL
      WHERE actor_id=?1 OR candidate_id=?1 OR subject_id=?1`,id),
    stmt(db,'INSERT OR IGNORE INTO service_file_deletions SELECT id,? FROM candidate_cvs WHERE candidate_id=? UNION SELECT id,? FROM application_cv_versions WHERE candidate_id=? UNION SELECT id,? FROM cv_cleanup WHERE candidate_id=?',now(),id,now(),id,now(),id),
    // Apply Desk's per-customer markers kept in automation_state: checklist ticks, the account-access consent, ask stamps and each role's open-check and proof.
    stmt(db,`DELETE FROM automation_state WHERE substr(key,1,length('details-tick:'||?1||':'))='details-tick:'||?1||':' OR key='account-access:'||?1
      OR substr(key,1,length('details-ask:'||?1||':'))='details-ask:'||?1||':'
      OR key IN ('applydesk-weekly:'||?1,'applydesk-mbox:'||?1,'applydesk-mail:'||?1,'applydesk-mail-cursor:'||?1,'applydesk-run-fail:'||?1)
      OR substr(key,1,length('applydesk-mbox-task:'||?1||':'))='applydesk-mbox-task:'||?1||':'
      OR substr(key,1,length('applydesk-mbox-try:'||?1||':'))='applydesk-mbox-try:'||?1||':'
      OR substr(key,1,length('applydesk-weekly-try:'||?1||':'))='applydesk-weekly-try:'||?1||':'
      OR key IN (SELECT 'applydesk-open:'||id FROM matches WHERE candidate_id=?1) OR key IN (SELECT 'applydesk-proof:'||id FROM matches WHERE candidate_id=?1)`,id),
    stmt(db,'DELETE FROM application_updates WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM application_status_events WHERE application_id IN (SELECT a.id FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?)',id),
    stmt(db,'DELETE FROM applications WHERE match_id IN (SELECT id FROM matches WHERE candidate_id=?)',id),
    stmt(db,'DELETE FROM match_decision_events WHERE candidate_id=?',id),
    stmt(db,'UPDATE matches SET review_cv_id=NULL WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM application_cv_versions WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM support_replies WHERE message_id IN (SELECT id FROM support_messages WHERE candidate_id=?)',id),
    stmt(db,'DELETE FROM early_access_signups WHERE email=(SELECT email FROM candidates WHERE id=?)',id),
  ];
  for (const table of ['applydesk_cloud_sessions','applydesk_collect_links','applydesk_portal_accounts','applydesk_queue','applydesk_runs','applydesk_autopilot','candidate_links','customer_services','agent_leases','agent_records','agent_records_extra','service_deliverables','job_mailbox_states','job_mailboxes','onboarding_drafts','job_feedback','availability_replies','service_mail','delegated_work','application_permission_events','application_permissions','service_deletion_requests','candidate_search_preferences','candidate_profiles','candidate_cvs','cv_cleanup','support_messages','matches','automation_runs','inbound_mail']) {
    queries.push(stmt(db,'DELETE FROM '+table+' WHERE candidate_id=?',id));
  }
  queries.push(stmt(db,'DELETE FROM candidates WHERE id=?',id));
  await batch(db,queries);
  return json({removed:true,pendingFiles:await serviceRemoveFiles(env)});
}
