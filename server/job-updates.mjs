const jobIrelandDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Dublin',year:'numeric',month:'2-digit',day:'2-digit'});
const jobIntegrations = ['discovery','submission','replies','notifications'];
function jobDay() { return jobIrelandDate.format(new Date()); }
async function jobSwitches(db) {
  const rows=await all(stmt(db,"SELECT key,value FROM service_control WHERE key LIKE 'integration:%'"));
  const off=new Set(rows.filter(row=>row.value==='paused').map(row=>row.key.slice(12)));
  return Object.fromEntries(jobIntegrations.map(key=>[key,!off.has(key)]));
}
async function jobToggle(request,env,user) {
  if (!user.isOwner) fail(403,'Primary owner access is required.');
  if (request.method !== 'POST') fail(405,'Use POST to change an integration setting.');
  const data=await readJson(request);
  if (!jobIntegrations.includes(data.integration) || typeof data.enabled!=='boolean') fail(422,'Choose an integration and a setting.');
  await batch(env.DB,[
    stmt(env.DB,"INSERT INTO service_control(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      'integration:'+data.integration,data.enabled?'enabled':'paused'),
    auditStaff(env.DB,user,data.enabled?'Resumed integration':'Paused integration',data.integration,now()),
  ]);
  return json({integrations:await jobSwitches(env.DB)});
}

async function jobFeedback(request,env,url,user) {
  if (request.method !== 'POST') fail(405,'Use POST to save feedback.');
  const id=decodePath(url.pathname.split('/').at(-1));
  const {value}=await readJson(request,1024);
  if (!['useful','irrelevant','already_applied'].includes(value)) fail(422,'Choose a vacancy response.');
  const row=await stmt(env.DB,'SELECT state FROM delegated_work WHERE id=? AND candidate_id=?',id,user.id).first();
  if (!row) fail(404,'Vacancy not found.');
  if (['already_applied','irrelevant'].includes(value) && ['checking','submitted','emailed'].includes(row.state)) fail(409,'This vacancy has an application in progress or already recorded.');
  // One batch: the answer is never saved without the vacancy being skipped.
  await batch(env.DB,[stmt(env.DB,"INSERT INTO job_feedback VALUES (?,?,?,?) ON CONFLICT(work_id) DO UPDATE SET value=excluded.value,at=excluded.at",id,user.id,value,now()),
    ...(value==='useful'?[]:[stmt(env.DB,"UPDATE delegated_work SET state='skipped',reason=? WHERE id=? AND candidate_id=? AND state NOT IN ('checking','submitted','emailed')",
      value==='already_applied'?'You already applied for this vacancy.':'You marked this vacancy as irrelevant.',id,user.id)])]);
  return json({saved:true});
}

// A stand-in for env.DB that sends the reads asked for at the same time as one batch, which counts as one call against the Free plan's
// 50 per run. readTogether (common.mjs) does that for reads written side by side; this one also works for functions that read one
// thing after another and take a plain db: run them together with Promise.all, for many customers at once, and their first reads go as
// one batch, their second reads as the next, and so on. It waits for a timer, not a microtask, so slower readers catch up first.
// A function that calls readTogether or batch() for its reads joins the same call. Reads only: a write belongs in a batch() of its own.
function gatherReads(db) {
  let waiting = [];
  const send = async () => {
    const reads = waiting;
    waiting = [];
    try {
      const results = await batch(db, reads.map((read) => read.query));
      reads.forEach((read, index) => read.resolve(read.pick(results[index])));
    } catch (error) {
      reads.forEach((read) => read.reject(error));
    }
  };
  const ask = (query, pick) => new Promise((resolve, reject) => {
    if (!waiting.length) setTimeout(send, 0);
    waiting.push({ query, pick, resolve, reject });
  });
  const wrap = (query) => ({
    bind: (...values) => wrap(query.bind(...values)),
    all: () => ask(query, (result) => result),
    first: () => ask(query, (result) => result.results?.[0] || null),
  });
  return { prepare: (sql) => wrap(db.prepare(sql)), batch: (reads) => Promise.all(reads.map((read) => read.all())) };
}

// Who gets a weekly update (QA 23 Dec 2026, B14): not a customer whose paid service that covers applying had ended before the week it
// reports on, so the last paid week is still reported. A customer with no service on record is not one whose service ended.
// candidate and from: SQL for the customer's id and the first day of that week.
const weeklyServed=(candidate,from)=>`(NOT EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id=${candidate})
  OR EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id=${candidate} AND x.service IN ('${AGENT_STAGE_SERVICES.apply.join("','")}') AND x.removed_at IS NULL AND x.expires_on>=${from}))`;

// QA 17 Dec 2026 (H10): one run queues the weekly update of at most JOB_WEEKLY_RUN customers who do not have this Monday's yet.
// Their weeks are read together (gatherReads) and queued in one batch, so a run needs about ten database calls however many
// customers it takes; one call per read stopped the Monday run after two customers (QA 23 Dec 2026, H2). It returns { queued, more }:
// more is true while some active customers still wait, and the Monday run is then recorded as not finished and carried on by the
// hourly ops run (customerWeeklyDue, customer-links.mjs) until every customer has their update.
const JOB_WEEKLY_RUN=60;
async function jobScheduleCustomerUpdates(db,candidateEmail=null,withSummary=false,{limit=JOB_WEEKLY_RUN}={}) {
  const at=now();
  const reminderCutoff=serviceFuture(-1440);
  await run(stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at) SELECT 'onboarding-'||c.id,c.id,'onboarding',? FROM candidates c JOIN service_mail w ON w.id='welcome-'||c.id WHERE (? IS NULL OR c.email=?) AND c.created_at<=? AND c.created_at>=? AND NOT EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id=c.id AND p.cv_id<>'') AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id=c.id) LIMIT 100",
    at,candidateEmail,candidateEmail,reminderCutoff,serviceFuture(-10080)));
  const today=jobDay();
  if (new Date(today+'T12:00:00Z').getUTCDay()!==1) return {queued:0,more:false};
  const cutoff=new Date(Date.parse(today+'T00:00:00Z')-7*86400000).toISOString();
  const accounts=await all(stmt(db,"SELECT p.candidate_id FROM application_permissions p JOIN candidates c ON p.candidate_id=c.id WHERE p.mode='active' AND (? IS NULL OR c.email=?) AND NOT EXISTS (SELECT 1 FROM service_mail s WHERE s.id='weekly-'||p.candidate_id||'-'||?) AND "+weeklyServed('p.candidate_id','?')+" ORDER BY p.candidate_id LIMIT ?",
    candidateEmail,candidateEmail,today,customerReportWeek(today).startDay,limit+1));
  const reads=gatherReads(db);
  let failed=null;
  const rows=await Promise.all(accounts.slice(0,limit).map(async ({candidate_id:id})=>{
    // One customer's records that can not be read never hold back the others; the run then ends as failed and is tried again.
    try { return [id,JSON.stringify(await weeklySnapshot(reads,id,cutoff,today,withSummary))]; }
    catch (error) { failed||=error; return null; }
  }));
  const queued=rows.filter(Boolean);
  if (queued.length) await batch(db,queued.map(([id,snapshot])=>
    stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at,payload_json) VALUES (?,?,'weekly',?,?)",'weekly-'+id+'-'+today,id,at,snapshot)));
  if (failed) throw failed;
  return {queued:queued.length,more:accounts.length>limit};
}


// What a weekly update says: confirmed applications, application emails awaiting confirmation, employer replies (the
// engine's mailbox and the employer updates Apply Desk or the team recorded) and, with the summary, interviews, the
// average CV scores and next steps. Used by the Monday run and by Operations' "Send weekly update now".
// The week is customerReportWeek (customer-services.mjs): on a Monday the week that just ended, on any other day this week so
// far, Monday 00:00 to Monday 00:00 Irish time. The summary, the report link and the counts use that same week, and counts
// is customerWeekCounts, the dashboard's own rule (QA, 17 Dec 2026). cutoff is no longer read; callers still pass it.
async function weeklySnapshot(db,id,cutoff,today,withSummary=false) {
  const week=customerReportWeek(today);
  const day=`COALESCE(a.submitted_on,substr(a.created_at,1,10))`;
  const [records,emails,replies,updates,skip,counts,summary,desk]=await Promise.all([
  // Each role with the ATS Hound score of the CV used (the engine's keyword match is a percentage and is left out here).
  all(stmt(db,`SELECT m.company,m.role,a.status,CASE WHEN ${cvAtsKind('v')}='ats-hound' THEN v.ats_score END AS ats,EXISTS (SELECT 1 FROM automation_state sa WHERE sa.key='applydesk-self-applied:'||a.match_id) AS byYou FROM applications a JOIN matches m ON m.id=a.match_id LEFT JOIN application_cv_versions v ON v.id=a.cv_version_id WHERE m.candidate_id=? AND ${day}>=? AND ${day}<? ORDER BY a.created_at DESC`,id,week.startDay,week.endDay)),
  all(stmt(db,"SELECT vacancy_json FROM delegated_work WHERE candidate_id=? AND state='emailed' AND delivery_day>=? AND delivery_day<? ORDER BY delivery_day DESC",id,week.startDay,week.endDay)),
  all(stmt(db,"SELECT d.vacancy_json,e.category,e.received_at FROM job_mail_events e JOIN delegated_work d ON d.id=e.work_id WHERE d.candidate_id=? AND e.received_at>=? AND e.received_at<? AND category NOT IN ('receipt','review') ORDER BY e.received_at DESC LIMIT 10",id,week.start,week.end)),
  all(stmt(db,"SELECT m.company,m.role,u.category FROM application_updates u JOIN applications a ON a.id=u.application_id JOIN matches m ON m.id=a.match_id WHERE u.candidate_id=? AND u.received_at>=? AND u.received_at<? AND u.category<>'received' ORDER BY u.received_at DESC LIMIT 10",id,week.start,week.end)),
  stmt(db,"SELECT reason,COUNT(*) AS total FROM delegated_work WHERE candidate_id=? AND state='skipped' AND next_at>=? AND next_at<? GROUP BY reason ORDER BY total DESC LIMIT 1",id,week.start,week.end).first(),
  customerWeekCounts(db,id,week),
  // The summary adds interviews, the average CV scores and next steps. The background worker's Monday run adds it only
  // when GRADHARBOUR_WEEKLY_SUMMARY_ENABLED is 'true'; the site's own Monday run and Operations always add it.
  withSummary?weeklySummary(db,id,today,week):null,
  stmt(db,'SELECT running FROM applydesk_autopilot WHERE candidate_id=?',id).first(),
  ]);
  const snapshot={total:records.length,emailTotal:emails.length,roles:records.slice(0,50).map(({byYou,...item})=>byYou?{...item,byYou:true}:item),week:{start:week.startDay,end:week.endDay},counts,
    replies:[...replies.map(row=>({ ...JSON.parse(row.vacancy_json),category:row.category })),
      ...updates.map(row=>({ company:row.company,role:row.role,category:(UPDATE_CATEGORIES.get(row.category)||'employer update').toLowerCase() }))],reason:skip?.reason || ''};
  if (summary) snapshot.summary=summary;
  // One Monday email (audit item 25): a customer whose Application Support runs on Apply Desk gets its counts here too,
  // and no separate Apply Desk email (applydeskWeeklyDigests skips customers whose application service is on).
  // Its "this week" lines are the same week's counts as the rest of the email, and its 30-day lines follow the same rule.
  if (desk?.running===1) snapshot.applydesk={applied7:counts.submitted,replies7:counts.replies,interviews7:counts.interviews,...await weeklyMonth(db,id,today)};
  return snapshot;
}

// Of the roles applied for in the last 30 days, how many have a reply and how many an interview, by the dashboard's own rule
// (progressFirstReach), so every role counts whether or not it came through the Apply queue, and a stage the team set counts like an
// employer's email (QA 23 Dec 2026, E5: the email said 3 roles this week and 0 of 2 in 30 days).
async function weeklyMonth(db,id,today) {
  const from=Date.parse(accessAddDays(today,-30)+'T00:00:00Z');
  const roles=(await customerProgress(db,id)).filter(item=>progressFirstReach(item,'submitted')>=from);
  const reached=stage=>roles.filter(item=>progressFirstReach(item,stage)!==null).length;
  return {applied30:roles.length,replies30:reached('reply'),interviews30:reached('interview')};
}

// "Hi Aoife," from the name on the profile, or "Hi," when there is none.
function mailGreeting(row) {
  const first=String(row?.name||'').trim().split(/\s+/)[0]||'';
  return 'Hi'+(first?' '+first.slice(0,40):'')+',\n\n';
}

// Warm, separate emails for an employer's interview invitation, offer, rejection or other next step (audit item 33).
function employerUpdateCopy(category,role,company,greeting) {
  const at=role+' at '+company;
  if (category==='interview') return ['Interview invitation: '+at,greeting+'Good news: '+company+' has invited you to an interview for the '+role+' role. Well done.'];
  if (category==='interview-rescheduled') return ['Interview time changed: '+at,greeting+company+' has changed the time of your interview for the '+role+' role. Please check the new time below.'];
  if (category==='interview-cancelled') return ['Interview cancelled: '+at,greeting+company+' has cancelled your interview for the '+role+' role. We know that is disappointing. We keep applying for roles that fit you.'];
  if (category==='offer') return ['Job offer: '+at,greeting+'Congratulations. '+company+' has made you an offer for the '+role+' role. Read the offer carefully and take the time you need before you answer. If you would like to talk it through, reply to this email or book a session from your dashboard.'];
  if (category==='rejected'||category==='rejection') return ['Update on your '+role+' application',greeting+company+' has told us they are not moving forward with your application for the '+role+' role. We are sorry. This happens to almost everyone in a job search, and it does not change your plan: we keep applying for roles that fit you.'];
  const step={assessment:'an assessment',availability:'your availability',documents:'some documents'}[category]||'a next step';
  return ['Next step for your '+role+' application',greeting+company+' has asked for '+step+' for the '+role+' role. The details are below and in your job-search email.'];
}

function jobMailCopy(row,origin) {
  if (row.kind==='access' || row.kind==='service-mode' || row.kind==='account-setup') return serviceNoticeCopy(row,origin);
  const job=JSON.parse(row.vacancy_json || '{}');
  const data=JSON.parse(row.payload_json || '{}');
  const role=job.role+' at '+job.company;
  // Each link opens the view that holds what the email is about (QA, 17 Dec 2026: CV links opened Profile).
  const dashboard=origin+'/dashboard#profile';
  const cvPage=origin+'/dashboard#cv';
  const hi=mailGreeting(row);
  // The welcome (audit item 37): the first name and one next step.
  if (row.kind==='welcome') return ['Welcome to GradHarbour'+(row.name?', '+String(row.name).trim().split(/\s+/)[0].slice(0,40):''),hi+'Welcome to GradHarbour. Your account is open.\n\n'
    +'Your next step: upload your CV in your dashboard. Our team needs it before we can start.\n\n'+cvPage];
  if (row.kind==='onboarding') return ['One step left: upload your CV',hi+'You opened your GradHarbour account but have not uploaded your CV yet. Upload it and save your job preferences in your dashboard, and our team can start.\n\n'+cvPage];
  if (row.kind==='reconnect') return ['Reconnect your job email',hi+'We can no longer read your job-search email, so we cannot see replies from employers. Please reconnect it in your dashboard, under Profile. It takes about a minute, and we never ask for your password. Our team keeps preparing roles for you in the meantime.\n\n'+dashboard];
  if (row.kind==='sent-email') return ['Application sent: '+role,hi+'We sent your application for '+role+' from your job-search email. We will show any reply from the employer in your dashboard.\n\nDownload the CV we sent (log in first): '+origin+'/api/cv/'+encodeURIComponent(row.cv_id)];
  if (row.kind==='weekly') {
    const headline=(data.total || data.emailTotal ? 'Confirmed applications: '+data.total+'. Application emails awaiting employer confirmation: '+data.emailTotal+'.' :
      'There were no confirmed applications or pending application emails this week.'+(data.reason?' '+data.reason:''))
      +(data.counts?' Employer replies this week: '+data.counts.replies+'.':'');
    const desk=data.applydesk;
    const percent=(part,whole)=>whole?' ('+Math.round(100*part/whole)+'%)':'';
    const deskLines=desk ? ['Roles applied this week: '+desk.applied7+'\nReplies this week: '+desk.replies7+'\nInterviews this week: '+desk.interviews7
      +'\nReplies in the last 30 days: '+desk.replies30+' of '+desk.applied30+' roles'+percent(desk.replies30,desk.applied30)
      +'\nInterviews in the last 30 days: '+desk.interviews30+' of '+desk.applied30+' roles'+percent(desk.interviews30,desk.applied30),
      'These are real counts. The 30-day lines cover the roles we applied for in the last 30 days, so a reply to an older role is not in them. Many employers take weeks to answer, so the numbers can change. You can stop any role we have not applied for yet in your dashboard.'] : [];
    // A role the person applied to on their own (QA G14) says so, so it is not read as the team's work.
    const roles=(data.roles || []).map(item=>item.role+' at '+item.company+(item.byYou?' · applied by you':'')+' · '+item.status+(Number.isInteger(item.ats)?' · CV keyword match '+item.ats+' out of 100':''));
    const replies=(data.replies || []).map(item=>item.role+' at '+item.company+' · '+item.category.replaceAll('-',' '));
    // One average per kind of CV score. A summary queued before scores had a kind has no matchAverage: its one average is a keyword match.
    const scores=!data.summary ? '' : data.summary.matchAverage===undefined ? 'Average requirements found: '+(data.summary.atsAverage===null?'no new tailored CVs':data.summary.atsAverage+'%') :
      [data.summary.atsAverage===null?'':'Average keyword match: '+data.summary.atsAverage+' out of 100',data.summary.matchAverage===null?'':'Average requirements found: '+data.summary.matchAverage+'%'].filter(Boolean).join('. ') || 'No new tailored CVs';
    const summary=data.summary ? [
      'Interviews this week: '+data.summary.interviews+'. '+scores+'.',
      'Next steps:\n'+data.summary.nextSteps.map(step=>'- '+step).join('\n'),
      'Full summary (log in first): '+origin+'/api/report/weekly'+(data.week?'?week='+data.week.start:'')] : [];
    return ['Your GradHarbour weekly update',hi.trimEnd()+'\n\nHere is your week with GradHarbour.\n\n'+[headline,...deskLines,...roles,...replies,...summary,'View your dashboard: '+origin+'/dashboard#overview'].join('\n\n')];
  }
  if (['recruiter','interview-staff'].includes(row.kind)) {
    const category=String(data.category).replaceAll('-',' ');
    if (row.kind==='interview-staff') return ['GradHarbour interview update: '+role,'There is an '+category+' update for '+row.email+' for '+role+'.\n\nReview in Operations: '+origin+'/staff#service-operations'];
    const [subject,opening]=employerUpdateCopy(String(data.category),job.role,job.company,hi);
    return [subject,opening+
      (data.meeting?'\n\n'+pilotMeetingText(data.meeting):'')+
      (data.details?'\n\n'+data.details:'\n\nOpen the original message in your job-search mailbox for the full details.')+
      (data.link?'\n\nRecruiter link: '+data.link:'')+
      (data.meeting && pilotMeetingStates.includes(data.category)?'\n\nCalendar entry: '+origin+'/api/application-service/'+encodeURIComponent(row.work_id)+'/interview.ics':'')+
      (data.category==='interview'?'\n\nInterview preparation: '+origin+'/api/application-service/'+encodeURIComponent(row.work_id)+'/interview-prep':'')+'\n\nView your dashboard: '+origin+'/dashboard#applications'];
  }
  return null;
}


async function jobRoutineSupport(db,id,message) {
  const clean=message.trim().toLowerCase().replace(/[?.!]$/,'');
  if (/^(hi[ ,]+)?(?:how many (?:applications|jobs) (?:have you submitted|have you applied for)|what is my application count)$/.test(clean)) {
    const confirmed=await stmt(db,'SELECT COUNT(*) AS n FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?',id).first();
    const sent=await stmt(db,"SELECT COUNT(*) AS n FROM delegated_work WHERE candidate_id=? AND state='emailed'",id).first();
    return 'Your dashboard records '+confirmed.n+' confirmed applications and '+sent.n+' application emails awaiting an employer response. You can open Applications to see the details.\n\nThe GradHarbour team';
  }
  if (/^(hi[ ,]+)?(?:how do i pause (?:my )?applications|are my applications paused)$/.test(clean)) {
    const saved=await stmt(db,'SELECT mode FROM application_permissions WHERE candidate_id=?',id).first();
    const state={active:'on',paused:'paused',withdrawn:'stopped'}[saved?.mode] || 'not on yet';
    return 'Your applications are '+state+'. In your dashboard, under Profile, choose Pause applications for a break or Stop applications to end them. You can start again there at any time.\n\nThe GradHarbour team';
  }
  return null;
}
