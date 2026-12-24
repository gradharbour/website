// The activity log is written for the team and names its tools; how we work is ours, so the customer's copy says it without them.
const ourTools = (text) => String(text ?? '').replace(/\b(?:Apply ?Desk|ApplyJet)\b(?: autopilot)?/gi, 'Job applications').replace(/\bautopilot\b/gi, 'job applications');

async function servicePrivateRoute(request, env, url, user) {
  const db = env.DB;
  const path = url.pathname;
  if (path === '/api/application-service/mailbox' || path.startsWith('/api/application-service/mailbox/')) return jobMailboxRoute(request,env,url,user);
  if (path === '/api/application-service') return serviceAccount(request,env,user);
  if (path === '/api/application-service/export' && request.method === 'GET') {
    // Everything GradHarbour keeps about this person (their copy of their data). Sign-in secrets (password hash,
    // session and mailbox tokens) and staff-only notes are left out. Website forms are matched on the account email.
    const email = cleanEmail(user.email || '');
    // All reads below go to the database in one call (gatherReads). One call each made 41, close to the 50 the Free plan allows (QA 23 Dec 2026, H13).
    const reads = gatherReads(db);
    const mine = (sql) => all(stmt(reads, sql, user.id));
    const byEmail = (sql) => email ? all(stmt(reads, sql, email)) : [];
    // Both: rows linked to the account (?1) or carrying the account email (?2).
    const both = (sql) => all(stmt(reads, sql, user.id, email || ''));
    const waIds = await serviceWhatsAppIds(db, user.id, email ? [email] : []);
    const [profile, cv, cvs, work, permission, permissionEvents, applications, support, supportReplies, searchPreferences, matches,
      decisionEvents, applicationUpdates, jobMail, feedback, availabilityReplies, mailbox, draft, deliverables, sessions, links, services,
      enquiries, leads, introCalls, jobAccounts, collectLinks, roleSteps, workSettings, applicationSessions, workRuns, setups, waChats, waMessages, inboundMail,
      contactRecord, activity, checklist, statusEvents, emails, formEntries] = await Promise.all([
      getProfile(reads,user.id),getCv(reads,user.id),listTailoredCvs(reads,user.id),
      all(stmt(reads,'SELECT * FROM delegated_work WHERE candidate_id=?',user.id)),
      stmt(reads,'SELECT * FROM application_permissions WHERE candidate_id=?',user.id).first(),
      all(stmt(reads,'SELECT * FROM application_permission_events WHERE candidate_id=? ORDER BY revision',user.id)),
      all(stmt(reads,'SELECT a.* FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?',user.id)),
      all(stmt(reads,'SELECT id,message,created_at,reply,replied_at FROM support_messages WHERE candidate_id=?',user.id)),
      mine('SELECT r.message_id,r.reply,r.created_at FROM support_replies r JOIN support_messages s ON s.id=r.message_id WHERE s.candidate_id=? ORDER BY r.created_at'),
      stmt(reads,'SELECT * FROM candidate_search_preferences WHERE candidate_id=?',user.id).first(),
      mine('SELECT id,company,role,location,url,notes,decision,created_at,decided_at FROM matches WHERE candidate_id=? ORDER BY created_at'),
      mine('SELECT match_id,decision,occurred_at FROM match_decision_events WHERE candidate_id=? ORDER BY occurred_at'),
      mine('SELECT application_id,source,category,sender,subject,received_at,added_by,created_at FROM application_updates WHERE candidate_id=? ORDER BY received_at'),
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
        received_at AS receivedAt,last_revealed_at AS lastViewedByTeam FROM applydesk_portal_accounts WHERE candidate_id=? ORDER BY created_at`),
      mine('SELECT site,host,created_at AS createdAt,expires_at AS expiresAt,used_at AS usedAt,revoked_at AS revokedAt FROM applydesk_collect_links WHERE candidate_id=? ORDER BY created_at'),
      mine(`SELECT q.match_id AS matchId,m.company,m.role,q.state,q.reason,q.route,q.decided_at AS decidedAt,q.state_at AS stateAt
        FROM applydesk_queue q LEFT JOIN matches m ON m.id=q.match_id WHERE q.candidate_id=? ORDER BY q.state_at`),
      stmt(reads,`SELECT running,daily_cap AS dailyCap,team_decides AS teamDecides,team_consent_at AS teamConsentAt,team_consent_channel AS teamConsentChannel,
        team_confirmed_at AS teamConfirmedAt,started_at AS startedAt,updated_at AS updatedAt FROM applydesk_autopilot WHERE candidate_id=?`,user.id).first(),
      mine(`SELECT match_id AS matchId,route,state,pause_reason AS pauseReason,approved_at AS approvedAt,closed_reason AS closedReason,created_at AS createdAt,
        closed_at AS closedAt,proof_key IS NOT NULL AS proofScreenshot FROM applydesk_cloud_sessions WHERE candidate_id=? ORDER BY created_at`),
      mine('SELECT started_at AS startedAt,finished_at AS finishedAt,found,built,avg_ats AS avgAts FROM applydesk_runs WHERE candidate_id=? ORDER BY started_at'),
      mine('SELECT action,channel,created_at AS createdAt FROM customer_setups WHERE candidate_id=? ORDER BY created_at'),
      // WhatsApp chats with the company number, matched on the phone numbers they gave us.
      waIds.length ? all(stmt(reads,`SELECT id,wa_id AS number,name,state,opted_out AS optedOut,created_at AS createdAt FROM wa_chats WHERE wa_id IN (${waIds.map(()=>'?').join(',')})`,...waIds)) : [],
      waIds.length ? all(stmt(reads,`SELECT w.chat_id AS chatId,w.direction,w.body,w.created_at AS createdAt FROM wa_messages w JOIN wa_chats c ON c.id=w.chat_id
        WHERE c.wa_id IN (${waIds.map(()=>'?').join(',')}) ORDER BY w.created_at`,...waIds)) : [],
      both('SELECT subject,body,status,received_at AS receivedAt FROM inbound_mail WHERE candidate_id=?1 OR lower(from_address)=?2 ORDER BY received_at'),
      both(`SELECT first_name AS firstName,last_name AS lastName,email,phone,job_title AS jobTitle,linkedin_url AS linkedinUrl,city,lifecycle,
        lead_status AS leadStatus,consent,consent_at AS consentAt,do_not_contact AS doNotContact,source,created_at AS createdAt
        FROM crm_people WHERE candidate_id=?1 OR lower(email)=?2`),
      // What the team did on the account (the log names no team member here).
      mine('SELECT action,actor_kind AS by,occurred_at AS occurredAt FROM staff_activity WHERE candidate_id=?1 OR subject_id=?1 ORDER BY occurred_at LIMIT 5000'),
      mine(`SELECT key,value,updated_at AS updatedAt FROM automation_state WHERE substr(key,1,length('details-tick:'||?1||':'))='details-tick:'||?1||':'
        OR key='account-access:'||?1`),
      mine('SELECT e.application_id AS applicationId,e.status,e.occurred_at AS occurredAt FROM application_status_events e JOIN applications a ON a.id=e.application_id JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=? ORDER BY e.occurred_at'),
      mine('SELECT kind,next_at AS queuedFor,sent_at AS sentAt FROM service_mail WHERE candidate_id=? ORDER BY next_at'),
      mine('SELECT match_id AS matchId,step,field,kind,value,created_at AS createdAt FROM applydesk_form_entries WHERE candidate_id=? ORDER BY created_at,step'),
    ]);
    const whatsapp=waChats.map(chat=>({...chat,messages:waMessages.filter(message=>message.chatId===chat.id).map(({chatId,...message})=>message)}));
    return new Response(JSON.stringify({exportedAt:now(),account:{email,name:user.name||null},profile,searchPreferences,links,permission,
      permissionEvents,draft,cv,cvs,matches,decisionEvents,work,applications,statusEvents,applicationUpdates,jobMail,feedback,availabilityReplies,mailbox,
      services,deliverables,sessions,support,supportReplies,emails,forms:{enquiries,leads,introCalls},jobAccounts,collectLinks,roleSteps,workSettings,
      applicationSessions:applicationSessions.map(row=>({...row,proofScreenshot:Boolean(row.proofScreenshot)})),formEntries,workRuns,setups,checklist,whatsapp,inboundMail,
      contactRecord,activity:activity.map(row=>({...row,action:ourTools(row.action),by:row.by==='agent'?'system':row.by}))},null,2),{headers:{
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
  const [customers,work,email,last,issues,deletions,mailboxes,interviews,applicationTiming,files] = await Promise.all([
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
    stmt(db,FILES_WAITING).first(),
  ]);
  return json({customers:customers.total,work,email,integrations:await jobSwitches(db),canToggle:role==='owner',mailboxAvailable:jobMailboxEnabled(env),
    unfinished:(await stmt(db,"SELECT COUNT(*) AS total FROM candidates c WHERE NOT EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id=c.id AND p.cv_id<>'')").first()).total,
    health:await pilotHealth(env),
    interviews,mailboxes,applicationTiming,
    sourceCapabilities:jobSourceStatus(env),
    sources:await all(stmt(db,"SELECT COALESCE(json_extract(d.vacancy_json,'$.source'),'Provider') AS name,COUNT(*) AS found,SUM(CASE WHEN d.state IN ('submitted','emailed') THEN 1 ELSE 0 END) AS applications,SUM(CASE WHEN a.first_interview_at IS NOT NULL THEN 1 ELSE 0 END) AS interviews FROM delegated_work d LEFT JOIN applications a ON a.id=d.id GROUP BY name ORDER BY found DESC")),
    connectedMailboxes:(await stmt(db,"SELECT COUNT(*) AS total FROM job_mailboxes WHERE disconnected_at IS NULL").first()).total,last:last?JSON.parse(last.value):null,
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
      removed.push(file_id);
    } catch { /* The outstanding object stays in the deletion ledger. */ }
  }
  if (removed.length) await run(stmt(db,'DELETE FROM service_file_deletions WHERE file_id IN (SELECT value FROM json_each(?))',JSON.stringify(removed)));
  return (await stmt(db,FILES_WAITING).first()).pending;
}

const THEIR_EMAILS = '(SELECT value FROM json_each(?2))'; // the addresses of one person: a JSON list, in small letters

// The WhatsApp numbers (wa_chats.wa_id: country code and number, digits only) of the phones a person gave us: on a fit
// check, a call booking or their Contacts record, matched by account or email. An Irish number written 08x becomes 3538x.
async function serviceWhatsAppIds(db,id,emails) {
  const phones=await all(stmt(db,`SELECT phone FROM funnel_leads WHERE lower(email) IN ${THEIR_EMAILS} UNION SELECT phone FROM intro_calls WHERE candidate_id=?1 OR lower(email) IN ${THEIR_EMAILS}
    UNION SELECT phone FROM crm_people WHERE candidate_id=?1 OR lower(email) IN ${THEIR_EMAILS}`,id,JSON.stringify(emails)));
  const ids=new Set();
  for (const {phone} of phones) {
    if (typeof phone!=='string') continue;
    let digits=phone.replace(/\D/g,'');
    if (!phone.trim().startsWith('+')) digits=digits.startsWith('00') ? digits.slice(2) : digits.startsWith('0') ? '353'+digits.slice(1) : digits;
    if (/^[1-9]\d{7,14}$/.test(digits)) ids.add(digits);
  }
  return [...ids].slice(0,20);
}

// What the team wrote stays when a customer is deleted (it is the team's work), without the person: table, column, most letters it takes.
const TEAM_TEXTS = [['staff_tasks','title',160],['staff_tasks','notes',4000],['staff_tasks','checklist',8000],['staff_task_comments','body',2000],
  ['staff_projects','name',80],['staff_projects','description',2000],['crm_deals','name',160],['crm_deals','lost_reason',200],
  ['crm_activities','subject',200],['crm_activities','body',4000]];

// Every address a customer used, the one of the account first: also those of contacts the team merged into theirs (Contacts), because what
// they sent from there is theirs too (24 Dec 2026). An address with an account of its own belongs to somebody the team keeps.
async function serviceAddresses(db,id,email) {
  const merged = await all(stmt(db,`SELECT DISTINCT lower(m.email) AS email FROM crm_people m WHERE m.merged_into IN (SELECT id FROM crm_people WHERE candidate_id=?1 OR email=?2)
    AND NOT EXISTS (SELECT 1 FROM candidates c WHERE lower(c.email)=lower(m.email) AND c.id<>?1)`,id,email));
  return [...new Set([email,...merged.map(row=>row.email)])].filter(Boolean);
}

// The updates that take a customer's email and names out of those texts. Read first and changed here, because SQL also replaces inside other
// words: with a customer called Ana, "Analyst" became "a deleted customerlyst" in every task. The new words are longer than a short name, so
// a text is cut at the limit of its column: one full title stopped the whole deletion (QA 23 Dec 2026).
// contacts: the records in Contacts that are erased, for a person without an account (recErase). Somebody the team keeps can have the same
// name, such as a customer whose old address is erased: those texts may be about them, so then only the email goes.
async function serviceForgetInTexts(db,id,emails,contacts=null) {
  const instead = contacts ? 'a deleted contact' : 'a deleted customer';
  const own = contacts ? `AND NOT EXISTS (SELECT 1 FROM crm_people o WHERE o.id NOT IN (SELECT value FROM json_each(?3)) AND lower(trim(o.first_name||' '||o.last_name))=lower(trim(n.name)))
      AND NOT EXISTS (SELECT 1 FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE lower(trim(${CUSTOMER_NAME}))=lower(trim(n.name)))` : '';
  // Every name they are known by, the longest first, so no part of a name is left behind: the one in their profile, in the application form
  // or in its draft (CUSTOMER_NAME), and the one in Contacts or on a website form, which "Follow up with", "Reply to" and "Next step with"
  // write into a task. Anybody can type any word as a name on a website form, so there only a first and a last name count.
  const names = (await all(stmt(db,`SELECT DISTINCT trim(n.name) AS name FROM (SELECT name FROM candidate_profiles WHERE candidate_id=?1
    UNION ALL SELECT json_extract(profile_json,'$.name') FROM application_permissions WHERE candidate_id=?1
    UNION ALL SELECT json_extract(profile_json,'$.name') FROM onboarding_drafts WHERE candidate_id=?1
    UNION ALL SELECT name FROM (SELECT first_name||' '||last_name AS name FROM crm_people WHERE candidate_id=?1 OR lower(email) IN ${THEIR_EMAILS}
      UNION ALL SELECT customer_name FROM public_enquiries WHERE lower(reply_email) IN ${THEIR_EMAILS} UNION ALL SELECT name FROM funnel_leads WHERE lower(email) IN ${THEIR_EMAILS}
      UNION ALL SELECT name FROM intro_calls WHERE candidate_id=?1 OR lower(email) IN ${THEIR_EMAILS}) WHERE instr(trim(name),' ')>0) n
    WHERE length(trim(n.name))>=3 ${own} ORDER BY length(trim(n.name)) DESC LIMIT 20`,id,JSON.stringify(emails),...(contacts ? [contacts] : [])))).map(row=>row.name);
  const literal = text => text.replace(/[.*+?^${}()|[\]\\/]/g,'\\$&');
  const whole = (list,flags) => list.length ? [new RegExp('(?<!\\p{Script=Latin})(?:'+list.map(literal).join('|')+')(?!\\p{Script=Latin})',flags)] : [];
  // Their email and a full name in any case; one word only as it is written ("Mark", not "mark"). joana@example.com is not ana@example.com.
  const theirs = [...emails.map(email=>new RegExp('(?<!\\w[.%+-]?)'+literal(email)+'(?!\\w)','gi')),
    ...whole(names.filter(name=>name.includes(' ')),'giu'),...whole(names.filter(name=>!name.includes(' ')),'gu')];
  const without = text => theirs.reduce((left,known)=>left.replace(known,instead),text);
  const steps = text => [200,100].map(most=>JSON.stringify(JSON.parse(text).map(step=>({...step,text:without(String(step.text)).slice(0,most)})))).find(list=>list.length<=8000);
  const written = JSON.stringify([...new Set([...emails,...names].flatMap(text=>[text,JSON.stringify(text).slice(1,-1)]))]); // a checklist is JSON: Pat \"Paddy\" Byrne
  const found = await batch(db,TEAM_TEXTS.map(([table,column])=>stmt(db,`SELECT id,${column} AS text FROM ${table}
    WHERE EXISTS (SELECT 1 FROM json_each(?) WHERE instr(lower(${column}),lower(value))>0)`,written)));
  return TEAM_TEXTS.map(([table,column,most],index)=>{
    const changed = found[index].results.flatMap(({id,text})=>{
      const left = column==='checklist' ? steps(text) : without(text);
      return left===text ? [] : [{id,text:left.slice(0,most)}];
    });
    return stmt(db,`UPDATE ${table} SET ${column}=(SELECT json_extract(value,'$.text') FROM json_each(?1) WHERE json_extract(value,'$.id')=${table}.id)
      WHERE ${table}.id IN (SELECT json_extract(value,'$.id') FROM json_each(?1))`,JSON.stringify(changed));
  });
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
  // Audit item 83: what they sent before they were a customer (website messages, fit checks, call bookings, mail to support@,
  // WhatsApp chats) goes too, matched on the account email (any case) and the phone numbers they gave. Read before anything is removed.
  const addresses = contactEmail ? await serviceAddresses(db,id,contactEmail) : [];
  const emails = JSON.stringify(addresses);
  const waIds = await serviceWhatsAppIds(db,id,addresses);
  const forms = `SELECT id FROM public_enquiries WHERE lower(reply_email) IN ${THEIR_EMAILS} UNION SELECT id FROM intro_calls WHERE candidate_id=?1 OR lower(email) IN ${THEIR_EMAILS}
    UNION SELECT id FROM funnel_leads WHERE lower(email) IN ${THEIR_EMAILS}`;
  const queries = [
    ...(waIds.length ? [
      stmt(db,`DELETE FROM wa_messages WHERE chat_id IN (SELECT id FROM wa_chats WHERE wa_id IN (${waIds.map(()=>'?').join(',')}))`,...waIds),
      stmt(db,`DELETE FROM wa_chats WHERE wa_id IN (${waIds.map(()=>'?').join(',')})`,...waIds),
    ] : []),
    ...(addresses.length ? [
      // Queued emails and calendar events to them or about their forms, and pilot notices to them.
      stmt(db,`DELETE FROM crm_jobs WHERE lower(recipient) IN ${THEIR_EMAILS} OR ref_id IN (${forms})`,id,emails),
      stmt(db,'DELETE FROM pilot_notice_deliveries WHERE lower(recipient) IN (SELECT value FROM json_each(?))',emails),
      stmt(db,'DELETE FROM booking_mail WHERE enquiry_id IN (SELECT id FROM public_enquiries WHERE lower(reply_email) IN (SELECT value FROM json_each(?)))',emails),
      stmt(db,`DELETE FROM inbound_mail WHERE lower(from_address) IN ${THEIR_EMAILS} OR enquiry_id IN (SELECT id FROM public_enquiries WHERE lower(reply_email) IN ${THEIR_EMAILS})
        OR candidate_id=?1`,id,emails),
      stmt(db,`DELETE FROM intro_calls WHERE candidate_id=?1 OR lower(email) IN ${THEIR_EMAILS}`,id,emails),
      stmt(db,'DELETE FROM funnel_leads WHERE lower(email) IN (SELECT value FROM json_each(?))',emails),
      stmt(db,'DELETE FROM public_enquiries WHERE lower(reply_email) IN (SELECT value FROM json_each(?))',emails),
      stmt(db,'DELETE FROM early_access_signups WHERE lower(email) IN (SELECT value FROM json_each(?))',emails),
      stmt(db,'UPDATE staff_tasks SET contact_email=NULL WHERE lower(contact_email) IN (SELECT value FROM json_each(?))',emails),
      ...await serviceForgetInTexts(db,id,addresses),
    ] : []),
    stmt(db,'DELETE FROM crm_activities WHERE person_id IN (SELECT id FROM crm_people WHERE candidate_id=?1 OR email=?2 OR merged_into IN (SELECT id FROM crm_people WHERE candidate_id=?1 OR email=?2))',id,contactEmail||''),
    stmt(db,'DELETE FROM crm_people WHERE merged_into IN (SELECT id FROM crm_people WHERE candidate_id=?1 OR email=?2)',id,contactEmail||''),
    stmt(db,'DELETE FROM crm_people WHERE candidate_id=?1 OR email=?2',id,contactEmail||''),
    stmt(db,"INSERT OR IGNORE INTO crm_suppressions (email_hash,reason,created_by,created_at) SELECT value,'erased',?,? FROM json_each(?)",user.email,now(),JSON.stringify(await Promise.all(addresses.map(recHash)))),
    // Sign-in data goes too: Google sessions by account id, and the email account (password, codes, wrong-password count
    // and its sessions) by the customer's email, so a deleted customer can no longer sign in or show as having an account.
    stmt(db,'DELETE FROM account_sessions WHERE account_id=?1 OR email=(SELECT lower(email) FROM candidates WHERE id=?1)',id),
    stmt(db,'DELETE FROM account_passwords WHERE email=(SELECT lower(email) FROM candidates WHERE id=?)',id),
    stmt(db,'DELETE FROM account_password_failures WHERE email=(SELECT lower(email) FROM candidates WHERE id=?)',id),
    stmt(db,'DELETE FROM account_email_codes WHERE email=(SELECT lower(email) FROM candidates WHERE id=?)',id),
    // Older rows may carry the customer's name or email in the action text ("Signed in to LinkedIn for <name>"): take it out first. The name
    // only as a word of its own: for a customer called Mat, "Match added" became "a deleted customerch added" (QA 23 Dec 2026).
    stmt(db,`UPDATE staff_activity SET action=trim(replace(replace(' '||CASE WHEN action LIKE 'Signed in to % for %' THEN substr(action,1,instr(action,' for ')-1) ELSE action END||' ',
      COALESCE((SELECT email FROM candidates WHERE id=?1),''),'a deleted customer'),COALESCE(' '||(SELECT NULLIF(trim(name),'') FROM candidate_profiles WHERE candidate_id=?1)||' ',''),' a deleted customer '))
      WHERE candidate_id=?1 OR subject_id=?1`,id),
    // The activity log keeps what happened and who on the team did it, without this person's identity.
    stmt(db,`UPDATE staff_activity SET actor_id=CASE WHEN actor_id=?1 THEN 'deleted-account' ELSE actor_id END,
      actor_email=CASE WHEN actor_id=?1 THEN 'deleted account' ELSE actor_email END,
      subject_id=CASE WHEN subject_id=?1 THEN 'deleted-account' ELSE subject_id END, candidate_id=NULL, details=NULL
      WHERE actor_id=?1 OR candidate_id=?1 OR subject_id=?1`,id),
    stmt(db,'INSERT OR IGNORE INTO service_file_deletions SELECT id,? FROM candidate_cvs WHERE candidate_id=? UNION SELECT id,? FROM application_cv_versions WHERE candidate_id=? UNION SELECT id,? FROM cv_cleanup WHERE candidate_id=?',now(),id,now(),id,now(),id),
    // Apply Desk's per-customer markers kept in automation_state: checklist ticks, the account-access consent some gave before 23 Dec 2026, ask stamps and each role's open-check and proof.
    stmt(db,`DELETE FROM automation_state WHERE substr(key,1,length('details-tick:'||?1||':'))='details-tick:'||?1||':' OR key='account-access:'||?1
      OR substr(key,1,length('details-ask:'||?1||':'))='details-ask:'||?1||':'
      OR key IN ('deletion-task:'||?1,'applydesk-weekly:'||?1,'applydesk-pause-mail:'||?1,'applydesk-mbox:'||?1,'applydesk-mail:'||?1,'applydesk-mail-cursor:'||?1,'applydesk-run-fail:'||?1)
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
  ];
  for (const table of ['mail_drafts','recruiter_message_claims','vacancy_send_claims','customer_setups','hiring_contact_sends','applydesk_form_entries','applydesk_cloud_sessions','applydesk_collect_links','applydesk_portal_accounts','applydesk_queue','applydesk_runs','applydesk_autopilot','candidate_links','customer_services','agent_leases','agent_records','agent_records_extra','service_deliverables','job_mailbox_states','job_mailboxes','onboarding_drafts','job_feedback','availability_replies','service_mail','delegated_work','application_permission_events','application_permissions','service_deletion_requests','candidate_search_preferences','candidate_profiles','candidate_cvs','cv_cleanup','support_messages','matches','automation_runs','inbound_mail']) {
    queries.push(stmt(db,'DELETE FROM '+table+' WHERE candidate_id=?',id));
  }
  queries.push(stmt(db,'DELETE FROM candidates WHERE id=?',id));
  queries.push(stmt(db,FILES_WAITING));
  // From here the account is gone: a database error while its files are removed is not an error of the deletion. The answer then says how
  // many files wait, and the owner's "Retry file removal" (dist/application-operations.js) takes them.
  let pendingFiles = (await batch(db,queries)).at(-1).results[0].pending;
  try { pendingFiles = await serviceRemoveFiles(env); } catch { console.error('CV files of a deleted account are waiting for removal.'); }
  return json({removed:true,pendingFiles});
}
