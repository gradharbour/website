// The activity log is written for the team and names its tools; how we work is ours, so the customer's copy says it without them.
const ourTools = (text) => String(text ?? '').replace(/\b(?:Apply ?Desk|ApplyJet)\b(?: autopilot)?/gi, 'Job applications').replace(/\bautopilot\b/gi, 'job applications');

async function servicePrivateRoute(request, env, url, user) {
  const db = env.DB;
  const path = url.pathname;
  if (path === '/api/application-service/mailbox' || path.startsWith('/api/application-service/mailbox/')) return jobMailboxRoute(request,env,url,user);
  if (path === '/api/application-service') return serviceAccount(request,env,user);
  if (path === '/api/application-service/export' && request.method === 'GET') {
    // Everything GradHarbour keeps about this person (their copy of their data). Sign-in secrets (password hash,
    // session and mailbox tokens) are left out. The team's notes on their roles and applications are in it. Website forms are matched on the account email.
    // No setting of the tool and no draft of the facts is in it. The scores and the daily limit that were in it before the link with the tool stay
    // in it: an evaluation of a person is their data, so only a founder can decide to take one out (24 Dec 2026).
    const email = cleanEmail(user.email || '');
    // All reads below go to the database in one call (gatherReads). One call each made 41, close to the 50 the Free plan allows (QA 23 Dec 2026, H13).
    const reads = gatherReads(db);
    const mine = (sql) => all(stmt(reads, sql, user.id));
    const byEmail = (sql) => email ? all(stmt(reads, sql, email)) : [];
    // Both: rows linked to the account (?1) or carrying the account email (?2).
    const both = (sql) => all(stmt(reads, sql, user.id, email || ''));
    const [profile, cv, cvs, work, permission, permissionEvents, applications, support, supportReplies, searchPreferences, matches,
      decisionEvents, applicationUpdates, jobMail, feedback, availabilityReplies, mailbox, draft, deliverables, sessions, links, services,
      enquiries, leads, introCalls, jobAccounts, collectLinks, roleSteps, applicationSupport, applicationSessions, workRuns, setups, inboundMail,
      contactRecord, activity, checklist, statusEvents, emails, formEntries, formAnswers, applicationNotes, facts, employerEmails, addresses, interviewPages, emailsToEmployers, employerWords, connectEmail, marketingEmails, tipsAndOffers, newJobAccounts, linkedinWork, linkedinRequests] = await Promise.all([
      getProfile(reads,user.id),getCv(reads,user.id),listTailoredCvs(reads,user.id),
      all(stmt(reads,'SELECT * FROM delegated_work WHERE candidate_id=?',user.id)),
      stmt(reads,'SELECT * FROM application_permissions WHERE candidate_id=?',user.id).first(),
      all(stmt(reads,'SELECT * FROM application_permission_events WHERE candidate_id=? ORDER BY revision',user.id)),
      all(stmt(reads,'SELECT a.* FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?',user.id)),
      all(stmt(reads,'SELECT id,match_id,message,created_at,reply,replied_at FROM support_messages WHERE candidate_id=?',user.id)),
      mine('SELECT r.message_id,r.reply,r.created_at FROM support_replies r JOIN support_messages s ON s.id=r.message_id WHERE s.candidate_id=? ORDER BY r.created_at'),
      stmt(reads,'SELECT * FROM candidate_search_preferences WHERE candidate_id=?',user.id).first(),
      mine('SELECT id,company,role,location,url,notes,decision,created_at,decided_at FROM matches WHERE candidate_id=? ORDER BY created_at'),
      mine('SELECT match_id,decision,occurred_at FROM match_decision_events WHERE candidate_id=? ORDER BY occurred_at'),
      mine('SELECT application_id,source,category,sender,subject,received_at,meeting_json,created_at FROM application_updates WHERE candidate_id=? ORDER BY received_at'),
      mine('SELECT e.work_id,e.category,e.subject,e.received_at FROM job_mail_events e JOIN delegated_work d ON d.id=e.work_id WHERE d.candidate_id=? ORDER BY e.received_at'),
      mine('SELECT work_id,value,at FROM job_feedback WHERE candidate_id=?'),
      mine('SELECT work_id,address,reply_to,subject,availability,status,created_at FROM availability_replies WHERE candidate_id=?'),
      stmt(reads,'SELECT address,connected_at,disconnected_at FROM job_mailboxes WHERE candidate_id=?',user.id).first(),
      stmt(reads,'SELECT cv_id,profile_json,updated_at FROM onboarding_drafts WHERE candidate_id=?',user.id).first(),
      mine('SELECT service,status,note,file_url,updated_at FROM service_deliverables WHERE candidate_id=?'),
      mine("SELECT id,starts_at,duration_min,status,created_at FROM intro_calls WHERE candidate_id=? AND kind='session' ORDER BY starts_at"),
      stmt(reads,'SELECT linkedin_url,updated_at FROM candidate_links WHERE candidate_id=?',user.id).first(),
      mine('SELECT service,purchased_on,expires_on,removed_at FROM customer_services WHERE candidate_id=? ORDER BY purchased_on'),
      byEmail('SELECT id,message,created_at FROM public_enquiries WHERE lower(reply_email)=? ORDER BY created_at'),
      byEmail(`SELECT id,name,email,phone,country,visa_type,permission_end,graduation_date,target_role,blocker,recommended_service,score,
        marketing_opt_in,status,created_at FROM funnel_leads WHERE lower(email)=? ORDER BY created_at`),
      byEmail("SELECT id,name,email,phone,starts_at,duration_min,status,created_at FROM intro_calls WHERE lower(email)=? AND kind<>'session' ORDER BY starts_at"),
      // Our work for them (audit item 83): job-site logins without the sealed password, collect links without their token, the step of
      // each role without the team's notes, application sessions (whether a confirmation screenshot is kept), work runs and setups.
      mine(`SELECT site,host,login_email AS loginEmail,status,attention_reason AS attentionReason,created_at AS createdAt,updated_at AS updatedAt,
        received_at AS receivedAt,last_revealed_at AS lastViewedByTeam,made_at AS madeForYouAt,used_at AS lastSignedInForYouAt FROM applydesk_portal_accounts WHERE candidate_id=? ORDER BY created_at`),
      mine('SELECT site,host,created_at AS createdAt,expires_at AS expiresAt,used_at AS usedAt,revoked_at AS revokedAt FROM applydesk_collect_links WHERE candidate_id=? ORDER BY created_at'),
      mine(`SELECT q.match_id AS matchId,m.company,m.role,q.state,q.reason,q.route,q.decided_at AS decidedAt,q.state_at AS stateAt
        FROM applydesk_queue q LEFT JOIN matches m ON m.id=q.match_id WHERE q.candidate_id=? ORDER BY q.state_at`),
      stmt(reads,`SELECT running,daily_cap AS dailyCap,team_decides AS teamDecides,team_consent_at AS teamConsentAt,team_consent_channel AS teamConsentChannel,
        team_confirmed_at AS teamConfirmedAt,started_at AS startedAt,paused_until AS pausedUntil,updated_at AS updatedAt FROM applydesk_autopilot WHERE candidate_id=?`,user.id).first(),
      mine(`SELECT match_id AS matchId,route,state,pause_reason AS pauseReason,approved_at AS approvedAt,closed_reason AS closedReason,created_at AS createdAt,
        closed_at AS closedAt,proof_key IS NOT NULL AS proofScreenshot FROM applydesk_cloud_sessions WHERE candidate_id=? ORDER BY created_at`),
      mine('SELECT started_at AS startedAt,finished_at AS finishedAt,found,built,avg_ats AS avgAts FROM applydesk_runs WHERE candidate_id=? ORDER BY started_at'),
      mine('SELECT action,channel,created_at AS createdAt FROM customer_setups WHERE candidate_id=? ORDER BY created_at'),
      // WhatsApp chats with the company number, matched on the phone numbers they gave us.
      both('SELECT subject,body,status,received_at AS receivedAt FROM inbound_mail WHERE candidate_id=?1 OR lower(from_address)=?2 ORDER BY received_at'),
      both(`SELECT first_name AS firstName,last_name AS lastName,email,phone,job_title AS jobTitle,linkedin_url AS linkedinUrl,city,lifecycle,
        lead_status AS leadStatus,consent,consent_at AS consentAt,do_not_contact AS doNotContact,source,created_at AS createdAt
        FROM crm_people WHERE candidate_id=?1 OR lower(email)=?2`),
      // What the team did on the account (the log names no team member here).
      // Not what the team asked the tool for, that it weighed roles or drafted facts, what it did with a job that was only suggested, who read which employer's email, and no change of its settings: how we work with it is ours.
      mine(`SELECT action,actor_kind AS by,occurred_at AS occurredAt FROM staff_activity WHERE (candidate_id=?1 OR subject_id=?1) AND action NOT LIKE 'Asked the engine:%'
        AND action NOT LIKE 'Changed the engine settings%' AND action NOT LIKE 'CV template%' AND action NOT LIKE 'Employer email%' AND action NOT LIKE 'Job mailbox: %' AND action NOT LIKE 'Log-ins on career pages%' AND action NOT LIKE 'ApplyJet was given %' AND ${OUTREACH_LOG_OURS} AND ${LINKEDIN_LOG_OURS} AND action NOT IN ('Took an order back from the engine','Roles evaluated','Facts drafted','Jobs found skipped','Jobs found suggested again','Link scored for a customer','Link could not be scored','Changed CV checked','Changed CV not kept','Interview page written','Interview page not written','Interview page saved','ApplyJet: the questions of a form were looked at','ApplyJet: the questions of a form were not answered')
        ORDER BY occurred_at LIMIT 5000`),
      mine(`SELECT key,value,updated_at AS updatedAt FROM automation_state WHERE substr(key,1,length('details-tick:'||?1||':'))='details-tick:'||?1||':'
        OR key='account-access:'||?1`),
      mine('SELECT e.application_id AS applicationId,e.status,e.occurred_at AS occurredAt FROM application_status_events e JOIN applications a ON a.id=e.application_id JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=? ORDER BY e.occurred_at'),
      mine('SELECT kind,next_at AS queuedFor,sent_at AS sentAt FROM service_mail WHERE candidate_id=? ORDER BY next_at'),
      mine('SELECT match_id AS matchId,step,field,kind,value,created_at AS createdAt FROM applydesk_form_entries WHERE candidate_id=? ORDER BY created_at,step'),
      // What the team answered on employers' forms where their saved details did not say it.
      mine('SELECT match_id AS matchId,question,answer,answered_at AS answeredAt FROM form_questions WHERE candidate_id=? AND answered_at IS NOT NULL ORDER BY answered_at,question'),
      // The team's notes on their applications, without who wrote them. Those on a step of the Apply queue stay with the team, as before.
      mine("SELECT match_id AS matchId,body AS note,created_at AS createdAt FROM role_notes WHERE candidate_id=? AND kind='application' ORDER BY created_at,rowid"),
      // The facts a CV may use, once somebody of the team confirmed them. A draft is a list of what to ask.
      stmt(reads,'SELECT confirmed_text AS confirmed,confirmed_at AS confirmedAt FROM customer_facts WHERE candidate_id=? AND confirmed_text IS NOT NULL',user.id).first(),
      // What we kept of the emails that employers wrote to them: the sentences, not what the team made of them.
      mine('SELECT sender,subject,received_at AS receivedAt,said FROM employer_mails WHERE candidate_id=? ORDER BY received_at'),
      // Their two addresses beside the one of the account.
      stmt(reads,'SELECT jobs_email AS emailForApplications,jobs_at AS emailForApplicationsSince,personal_email AS personalEmail,personal_at AS personalEmailSince,personal_proven_at AS personalEmailConfirmedAt FROM customer_addresses WHERE candidate_id=?',user.id).first(),
      // The pages to prepare an interview that they can read. A page the team has not shown is a draft.
      mine(`SELECT p.match_id AS matchId,p.page_json AS page,p.shown_at AS shownAt FROM matches m JOIN applications a ON a.match_id=m.id JOIN interview_pages p ON ${INTERVIEW_SHOWN} WHERE m.candidate_id=?`),
      // Emails we sent to employers for them, and what they told us for those.
      all(outreachDownload(reads,user.id)),outreachDownloadWords(reads,user.id).first(),
      // Our last email with the button that connects their Gmail.
      stmt(reads,'SELECT asked_at AS askedAt,opened_at AS openedAt,used_at AS connectedAt,ended_at AS endedAt FROM connect_links WHERE candidate_id=?',user.id).first(),
      // Emails with tips and offers that went to them, and what they answered when we asked whether we may send them.
      byEmail('SELECT g.subject,g.body,s.sent_at AS sentAt,s.left_at AS unsubscribedAt FROM mailing_sends s JOIN mailings g ON g.id=s.mailing_id WHERE s.email=? AND s.sent_at IS NOT NULL ORDER BY s.sent_at'),
      stmt(reads,'SELECT tips AS answer,tips_at AS answeredAt FROM candidates WHERE id=? AND tips IS NOT NULL',user.id).first(),
      // What is decided about accounts that are made for them on career pages. The password is sealed, and stays out of this file as those of the accounts do.
      stmt(reads,`SELECT signs_in AS madeAutomatically,accepts_terms AS siteTermsAccepted,CASE new_password WHEN 'own' THEN 'a strong one for each site' ELSE 'the same one for all sites' END AS password,
        updated_at AS updatedAt FROM customer_vaults WHERE candidate_id=?`,user.id).first(),
      // LinkedIn: the page of theirs that we worked with, the new texts, and whom a request went to in their name (linkedin.mjs).
      ...linkedinDownload(reads,user.id).map(all),
    ]);
    return new Response(JSON.stringify({exportedAt:now(),account:{email,name:user.name||null},addresses,profile,searchPreferences,links,permission,
      permissionEvents,draft,cv,cvs:cvs.map(row=>({...row,atsKind:row.atsKind==='ats-hound' ? 'cv-check' : row.atsKind})),matches,decisionEvents,work,
      // Who of the team recorded an application or an employer's update or followed one up, and the team's words about an offer, stay with the team. So does the name of the tool that scored a CV.
      applications:applications.map(({recorded_by,followed_up_by,offer_terms,offer_until,...row})=>row),statusEvents,
      applicationUpdates:applicationUpdates.map(({meeting_json,added_by,...row})=>({...row,meeting:meeting_json ? JSON.parse(meeting_json) : null})),jobMail,employerEmails,feedback,availabilityReplies,mailbox,connectEmail,
      services,deliverables,sessions,support,supportReplies,emails,forms:{enquiries,leads,introCalls},jobAccounts,newJobAccounts,collectLinks,roleSteps,applicationSupport,
      applicationSessions:applicationSessions.map(row=>({...row,proofScreenshot:Boolean(row.proofScreenshot)})),formEntries,formAnswers,applicationNotes,workRuns,setups,checklist,inboundMail,facts,interviewPages:interviewPages.map(row=>({...row,page:JSON.parse(row.page)})),emailsToEmployers,emailsToEmployersWords:outreachOwnWords(employerWords),marketingEmails,tipsAndOffers,linkedin:linkedinOwnCopy(linkedinWork,linkedinRequests),
      contactRecord,activity:activity.map(row=>({...row,action:ourTools(row.action),by:row.by==='agent'?'system':row.by}))},null,2),{headers:{
      'content-type':'application/json','content-disposition':'attachment; filename="GradHarbour-account.json"','cache-control':'private, no-store',
    }});
  }
  if (path === '/api/application-service/deletion' && request.method === 'POST') return accountDeletion(request,env,user,url.origin);
  const calendar=path.match(/^\/api\/application-service\/([^/]+)\/interview\.ics$/);
  if(calendar && request.method==='GET') return interviewCalendarRoute(env,user,decodePath(calendar[1]));
  const prep = path.match(/^\/api\/application-service\/([^/]+)\/interview-prep$/);
  if (prep && request.method==='GET') {
    // The page our team wrote and shows (interview-pages.mjs) comes before the general one.
    const shown=await interviewPageText(db,user,decodePath(prep[1]));
    if (shown) return new Response(shown,{headers:{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="GradHarbour-interview-prep.txt"','cache-control':'private, no-store'}});
    const row=await stmt(db,"SELECT d.vacancy_json,a.cv_version_id FROM delegated_work d JOIN applications a ON a.id=d.id WHERE d.id=? AND d.candidate_id=? AND a.first_interview_at IS NOT NULL",decodePath(prep[1]),user.id).first();
    if (!row) fail(404,'Interview preparation is not available.');
    const job=JSON.parse(row.vacancy_json);
    const prompts=(job.required || []).map(requirement=>'- Prepare an example from your CV that shows '+requirement+'. Include what you did and the result.');
    const body=[job.role+' at '+job.company,'Role listing: '+job.url,
       ...(row.cv_version_id ? ['CV sent for this role: '+url.origin+'/api/cv/'+encodeURIComponent(row.cv_version_id),'Review the exact CV before the interview.'] : []),
       'Prepare examples that explain your contribution, what you learned, and any results you can verify.',...prompts,
       'Confirm the format and time in the original recruiter message. Prepare questions about the role and the team.','','The GradHarbour team'].join('\n');
    return new Response(body,{headers:{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="GradHarbour-interview-prep.txt"','cache-control':'private, no-store'}});
  }
  const cover = path.match(/^\/api\/application-service\/([^/]+)\/cover$/);
  if (cover && request.method === 'GET') {
    const row = await stmt(db,`SELECT ${sentLetterSql()} AS text FROM matches m LEFT JOIN applications a ON a.match_id=m.id LEFT JOIN delegated_work d ON d.id=m.id AND d.candidate_id=m.candidate_id
      LEFT JOIN application_cv_versions v ON v.id=${ROLE_CV} WHERE m.id=? AND m.candidate_id=?`,decodePath(cover[1]),user.id).first();
    if (!row?.text) fail(404,'Cover letter not found.');
    return new Response(row.text,{headers:{'content-type':'text/plain; charset=utf-8','content-disposition':'attachment; filename="GradHarbour-cover-letter.txt"','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
  }
  fail(404,'This page was not found.');
}

// The worker gives it a database that sends its reads together (READ_TOGETHER, worker.mjs): one call each made 21.
async function serviceOperations(env,user,role) {
  const db=env.DB;
  const pilot=controlledPilot(env);
  const pilotFounder=pilot && (await pilotNoticeFounders(env,pilot)).includes(user.email);
  const canReview=role==='owner' || role==='admin' || pilotFounder;
  const pilotCandidate=pilot?.candidate||null;
  const [email,issues,deletions,mailboxes,interviews,files,integrations,unfinished,health,ours] = await Promise.all([
    stmt(db,`SELECT COUNT(sent_at) AS accepted, COALESCE(SUM(${SERVICE_MAIL_OPEN}),0) AS pending, COALESCE(SUM(attempts>0 AND ${SERVICE_MAIL_OPEN}),0) AS retrying FROM service_mail`).first(),
    canReview ? all(stmt(db,`SELECT d.id,d.vacancy_json,d.state,c.email,d.delivery_method,d.attempts,
      CASE WHEN EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id=d.id AND e.category='review')
        THEN 'A recruiter message needs a manual match or review.' ELSE d.reason END AS reason
      FROM delegated_work d JOIN candidates c ON c.id=d.candidate_id WHERE (? IS NULL OR c.email=?) AND
      (d.state IN ('checking','issue','action') OR (d.attempts>0 AND d.state='matched')
       OR EXISTS (SELECT 1 FROM job_mail_events e WHERE e.work_id=d.id AND e.category='review'))
      ORDER BY d.next_at LIMIT 30`,pilotCandidate,pilotCandidate)) : [],
    // An account that goes by itself needs nobody, unless it should be gone by now (accounts.mjs).
    role === 'owner' ? all(stmt(db,'SELECT c.id,c.email,d.requested_at AS requestedAt FROM service_deletion_requests d JOIN candidates c ON c.id=d.candidate_id WHERE d.goes_on IS NULL OR d.requested_at<? ORDER BY d.requested_at LIMIT 30',retentionBefore(now(),ACCOUNT_LATE))) : [],
    canReview ? all(stmt(db,`SELECT c.email,m.address,m.disconnected_at FROM job_mailboxes m
      JOIN candidates c ON c.id=m.candidate_id WHERE m.disconnected_at IS NOT NULL AND (? IS NULL OR c.email=?)
      ORDER BY m.disconnected_at DESC LIMIT 20`,pilotCandidate,pilotCandidate)) : [],
    canReview ? serviceInterviewQueue(db,pilot) : [],
    stmt(db,FILES_WAITING).first(),
    jobSwitches(db),
    stmt(db,`SELECT COUNT(*) AS total FROM candidates c WHERE NOT EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id=c.id AND p.cv_id<>'') AND ${accountShown('c.id')}`).first(),
    pilotHealth(env),
    role==='owner' ? forgetOurs(env) : null,
  ]);
  // The other addresses that go with an account (merged in Contacts, or the job mailbox they connected): the owner reads them before the deletion.
  await Promise.all(deletions.map(async request=>{
    const {emails,goes}=await forgetContacts(db,request.id,request.email.toLowerCase(),ours);
    request.also=emails.filter(email=>email!==request.email.toLowerCase()).map(email=>({email,name:goes.find(row=>row.email===email)?.name||''}));
  }));
  return json({email,integrations,canToggle:role==='owner',
    unfinished:unfinished.total,
    health,
    interviews,mailboxes,
    pilot:Boolean(pilot),connected:Boolean(env.GRADHARBOUR_SERVICE_RUN_KEY && (pilot || jobGatewayReady(env))),
    // Files of deleted accounts that storage has not removed yet: the owner's "Retry file removal" button shows while there are any (G4).
    pendingFiles:files.pending,
    deletions,issues:issues.map(row=>{
      const job=JSON.parse(row.vacancy_json);
      return {id:row.id,email:row.email,company:job.company,role:job.role,state:row.state,reason:row.reason,attempts:row.attempts,
        recovery:row.state==='checking' ? 'Check the original provider or Sent folder for a receipt before retrying.' :
          row.state==='action' ? 'Open the application and check the customer step.' :
          row.state==='matched' ? 'Check the vacancy source and the document preparation job.' : 'Review the recruiter message or provider result.'};
    })});
}

// The invitations that are open: what everybody else reads of them (interviewRoles, interviews.mjs), without the ones that are over.
async function serviceInterviewQueue(db,pilot) {
  const due=({deadline})=>Date.parse(deadline)||Infinity;
  return (await interviewRoles(db,{pilot})).filter(({interview})=>!interview||interviewAhead(interview))
    .map(({matchId,candidateId,email,company,role,board,interview})=>({id:matchId,candidateId,email,company,role,simulated:Boolean(board),startsAt:interview?.start||null,timeZone:interview?.timeZone||null,deadline:interview?.deadline||null}))
    .sort((a,b)=>due(a)-due(b)||(Date.parse(a.startsAt)||Infinity)-(Date.parse(b.startsAt)||Infinity)||0).slice(0,25);
}

// Removes the waiting files of deleted accounts from storage, up to 100 a run, and returns how many still wait. A file leaves the ledger
// only once storage has removed it. All the finished ones leave in one call, so a run makes three database calls however many files there
// are: one call each took the deletion of a customer with 60 CVs past the Free plan's 50 calls (QA 23 Dec 2026, G1 and H6).
const FILES_WAITING='SELECT COUNT(*) AS pending FROM service_file_deletions';
async function serviceRemoveFiles(env) {
  const db = env.DB;
  const removed = [];
  const files = await all(stmt(db,'SELECT file_id FROM service_file_deletions ORDER BY requested_at LIMIT 100'));
  for (const {file_id} of files) {
    try {
      await env.BUCKET.delete(cvKey(file_id));
      await env.BUCKET.delete(cvDocxKey(file_id));
      for (const key of letterKeys(file_id)) await env.BUCKET.delete(key);
      removed.push(file_id);
    } catch { /* The outstanding object stays in the deletion ledger. */ }
  }
  if (removed.length) await run(stmt(db,'DELETE FROM service_file_deletions WHERE file_id IN (SELECT value FROM json_each(?))',JSON.stringify(removed)));
  return (await stmt(db,FILES_WAITING).first()).pending;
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
  return serviceDeleteAccount(env,user,id);
}

// A customer with everything of theirs, for a request of theirs (above) and for "Delete" on the Database page (dpLeave, data-page.mjs). Both stand in
// service_deletion_requests first: from then on nothing is sent for them any more.
async function serviceDeleteAccount(env,user,id) {
  const db = env.DB;
  const inFlight = await stmt(db,"SELECT id FROM delegated_work WHERE candidate_id=? AND state='checking' LIMIT 1",id).first();
  const lease = await stmt(db,"SELECT key FROM service_control WHERE key='lease' AND substr(value,1,24)>?",now()).first();
  if (inFlight || lease) fail(409,'Wait for active work and uncertain submissions to finish before deleting.');
  await outreachMayDelete(db,id);
  // Audit item 83: what they sent before they were a customer (website messages, fit checks, call bookings, mail to support@,
  // WhatsApp chats) goes too, found by every address and phone number of theirs (forget.mjs). Read before anything is removed.
  const ours = await forgetOurs(env);
  const contacts = await forgetContacts(db,id,(await stmt(db,'SELECT lower(email) AS email FROM candidates WHERE id=?',id).first())?.email||'',ours);
  const gone = {account:id,emails:contacts.emails,outside:contacts.emails.filter(email=>!ours.has(email)),people:contacts.goes.map(row=>row.id)};
  const calendar = await forgetCalls(db,gone);
  const mailbox = await jobMailboxRow(db,id);
  if (mailbox && !mailbox.disconnected_at) {
    try { await jobGoogleRevoke(await jobDecrypt(env,mailbox)); } catch { /* Local deletion also removes the stored grant. */ }
  }
  // Confirmation screenshots from cloud sessions are personal data in the file store: remove them first, and stop (rows kept) if one cannot be removed.
  for (const {proof_key} of await all(stmt(db,'SELECT proof_key FROM applydesk_cloud_sessions WHERE candidate_id=? AND proof_key IS NOT NULL',id))) {
    try { await env.BUCKET.delete(proof_key); } catch { fail(502,'A confirmation screenshot could not be removed. Try again.'); }
  }
  const chats = await forgetChats(db,gone);
  const texts = await forgetTexts(db,gone);
  const people = JSON.stringify(gone.people);
  const elsewhere = forgetElsewhere(db,gone,user);
  const queries = [
    ...elsewhere,
    ...outreachForgetCustomer(db,id,now()),
    // The lists of customers whose real forms the ApplyJet window fills in, for whom it presses Submit, and whose facts may also go to another AI (applydeskPutOn).
    stmt(db,`UPDATE crm_settings SET value=json_replace(value,${['$.windowFor','$.gptFor','$.sendFor','$.aiFor'].map(list=>`'${list}',json((SELECT json_group_array(j.value) FROM json_each(crm_settings.value,'${list}') j WHERE j.value<>?1))`).join()}) WHERE key='applydesk' AND instr(value,?1)>0`,id),
    ...forgetChatRows(db,chats.ids),
    ...texts.queries,
    ...contacts.apart.map(row=>stmt(db,'UPDATE crm_people SET merged_into=NULL,candidate_id=? WHERE id=?',row.account,row.id)),
    stmt(db,'DELETE FROM crm_activities WHERE person_id IN (SELECT value FROM json_each(?))',people),
    stmt(db,'DELETE FROM crm_people WHERE id IN (SELECT value FROM json_each(?))',people),
    // Contacts forgets them too. A hash of each email stops an import or the scraper feed adding them again (crm-records.mjs).
    stmt(db,"INSERT OR IGNORE INTO crm_suppressions (email_hash,reason,created_by,created_at) SELECT value,'erased',?,? FROM json_each(?)",user.email,now(),JSON.stringify(await Promise.all(gone.emails.map(recHash)))),
    // Older rows may carry the customer's name or email in the action text ("Signed in to LinkedIn for <name>"): take it out first. The name
    // only as a word of its own: for a customer called Mat, "Match added" became "a deleted customerch added" (QA 23 Dec 2026).
    stmt(db,`UPDATE staff_activity SET action=trim(replace(replace(' '||CASE WHEN action LIKE 'Signed in to % for %' THEN substr(action,1,instr(action,' for ')-1) ELSE action END||' ',
      COALESCE((SELECT email FROM candidates WHERE id=?1),''),'a deleted customer'),COALESCE(' '||(SELECT NULLIF(trim(name),'') FROM candidate_profiles WHERE candidate_id=?1)||' ',''),' a deleted customer '))
      WHERE candidate_id=?1 OR subject_id=?1`,id),
    // The activity log keeps what happened and who on the team did it, without this person's identity and the numbers of their roles and CVs.
    // A teammate may have a customer account too: what they did for others is the team's record.
    stmt(db,`UPDATE staff_activity SET actor_id=CASE WHEN actor_id=?1 AND actor_kind IN ('customer','visitor') THEN 'deleted-account' ELSE actor_id END,
      actor_email=CASE WHEN actor_id=?1 AND actor_kind IN ('customer','visitor') THEN 'deleted account' ELSE actor_email END,
      subject_id=CASE WHEN subject_id=?1 OR subject_id IN (SELECT id FROM matches WHERE candidate_id=?1 UNION SELECT id FROM application_cv_versions WHERE candidate_id=?1
        UNION SELECT a.id FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?1) THEN 'deleted-account' ELSE subject_id END, candidate_id=NULL, details=NULL
      WHERE (actor_id=?1 AND actor_kind IN ('customer','visitor')) OR candidate_id=?1 OR subject_id=?1`,id),
    stmt(db,'INSERT OR IGNORE INTO service_file_deletions SELECT id,? FROM candidate_cvs WHERE candidate_id=? UNION SELECT id,? FROM application_cv_versions WHERE candidate_id=? UNION SELECT id,? FROM cv_cleanup WHERE candidate_id=?',now(),id,now(),id,now(),id),
    // Their markers in automation_state. A key is a name, a colon and what it is about: the customer, or one of their roles, applications,
    // paid services or application sessions, with a time or an item behind it in some. By that rule, so a new marker needs no line here.
    stmt(db,`WITH ids AS (SELECT id FROM matches WHERE candidate_id=?1 UNION SELECT a.id FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?1
        UNION SELECT id FROM customer_services WHERE candidate_id=?1 UNION SELECT id FROM applydesk_cloud_sessions WHERE candidate_id=?1),
      marks AS (SELECT key,substr(key,instr(key,':')+1)||':' AS about FROM automation_state WHERE instr(key,':')>0)
      DELETE FROM automation_state WHERE key IN (SELECT key FROM marks WHERE substr(about,1,length(?1)+1)=?1||':' OR substr(about,1,instr(about,':')-1) IN (SELECT id FROM ids))`,id),
    // The team's tasks stay, without the links to the customer and the role. Older notes held the account's number.
    stmt(db,`UPDATE staff_tasks SET notes=replace(notes,'customer ID '||?1||')','customer ID deleted)'),candidate_id=NULL,match_id=NULL
      WHERE candidate_id=?1 OR match_id IN (SELECT id FROM matches WHERE candidate_id=?1) OR instr(notes,'customer ID '||?1||')')>0`,id),
    stmt(db,'DELETE FROM application_updates WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM application_status_events WHERE application_id IN (SELECT a.id FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?)',id),
    stmt(db,'DELETE FROM applications WHERE match_id IN (SELECT id FROM matches WHERE candidate_id=?)',id),
    stmt(db,'DELETE FROM match_decision_events WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM role_adverts WHERE match_id IN (SELECT id FROM matches WHERE candidate_id=?)',id),
    stmt(db,'UPDATE matches SET review_cv_id=NULL WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM application_cv_versions WHERE candidate_id=?',id),
    stmt(db,'DELETE FROM support_replies WHERE message_id IN (SELECT id FROM support_messages WHERE candidate_id=?)',id),
    // What somebody says to the app lives for a minute. A sentence about several customers names them, and has no customer of its own.
    stmt(db,'DELETE FROM app_wishes WHERE candidate_id=? OR candidate_id IS NULL',id),
  ];
  for (const table of ['staff_notices','linkedin_people','linkedin_work','role_notes','employer_mails','connect_links','job_inbox_ids','job_inboxes','customer_addresses','job_fits','interview_pages','cv_papers','cv_templates','engine_order_papers','engine_orders','engine_runs','engine_settings','customer_facts','mail_drafts','recruiter_message_claims','vacancy_send_claims','customer_setups','hiring_contact_sends','window_forms','form_questions','applydesk_form_entries','applydesk_cloud_sessions','applydesk_collect_links','applydesk_portal_accounts','customer_vaults','applydesk_queue','applydesk_runs','applydesk_autopilot','candidate_links','customer_services','agent_leases','agent_records','agent_records_extra','service_deliverables','job_mailbox_states','job_mailboxes','onboarding_drafts','job_feedback','availability_replies','service_mail','delegated_work','application_permission_events','application_permissions','service_deletion_requests','candidate_search_preferences','candidate_profiles','candidate_cvs','cv_cleanup','support_messages','matches','automation_runs','inbound_mail']) {
    queries.push(stmt(db,'DELETE FROM '+table+' WHERE candidate_id=?',id));
  }
  queries.push(stmt(db,'DELETE FROM candidates WHERE id=?',id));
  queries.push(stmt(db,FILES_WAITING));
  // From here the account is gone: a database error while its files are removed is not an error of the deletion. The answer then says how
  // many files wait, and the owner's "Retry file removal" (dist/application-operations.js) takes them.
  const done = await batch(db,queries);
  let pendingFiles = done.at(-1).results[0].pending;
  try { pendingFiles = await serviceRemoveFiles(env); } catch { console.error('CV files of a deleted account are waiting for removal.'); }
  // What stays because it may be somebody else's is said to the owner, who can look at it.
  return json({removed:true,pendingFiles,stays:forgetStays(chats,calendar,texts,done[elsewhere.length-1]),textsLeft:texts.left});
}
