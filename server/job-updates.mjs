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

// A stand-in for env.DB that sends the reads asked for at the same time as one batch, which counts as one call against the Free plan's
// 50 per run. readTogether (common.mjs) does that for reads written side by side; this one also works for functions that read one
// thing after another and take a plain db: run them together with Promise.all, for many customers at once, and their first reads go as
// one batch, their second reads as the next, and so on. It waits for a timer, not a microtask, so slower readers catch up first.
// A function that calls readTogether, batch() or gatherReads itself for its reads joins the same call. Reads only: a write belongs in a
// batch() of its own.
function gatherReads(db) {
  if (db.gathers) return db; // a second one inside the first would wait for its own timer, and send a call of its own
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
  return { gathers: true, prepare: (sql) => wrap(db.prepare(sql)), batch: (reads) => Promise.all(reads.map((read) => read.all())) };
}

// Who gets a weekly or monthly report (QA 23 Dec 2026, B14): not a customer whose paid service that covers applying had ended before the
// week or month it is about, so the last paid one is still reported. A customer with no service on record is not one whose service ended.
// candidate and from: SQL for the customer's id and the first day of that week or month.
const weeklyServed=(candidate,from)=>`(NOT EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id=${candidate})
  OR EXISTS (SELECT 1 FROM customer_services x WHERE x.candidate_id=${candidate} AND x.service IN ('${AGENT_STAGE_SERVICES.apply.join("','")}') AND x.removed_at IS NULL AND x.expires_on>=${from}))`;

// The daily and Monday work for customer emails: the set-up reminder (one day after the welcome, while there is no CV yet) and on Mondays the
// weekly report of every customer who gets one (reportsQueue, customer-reports.mjs). Returns { queued, more }: more is true while some
// customers still wait, and the Monday run is then recorded as not finished and carried on by the hourly ops run (customerWeeklyDue,
// customer-links.mjs) until everyone has theirs (QA 17 Dec 2026, H10).
async function jobScheduleCustomerUpdates(db,candidateEmail=null,options={}) {
  const at=now();
  const reminderCutoff=serviceFuture(-1440);
  await run(stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at) SELECT 'onboarding-'||c.id,c.id,'onboarding',? FROM candidates c JOIN service_mail w ON w.id='welcome-'||c.id WHERE (? IS NULL OR c.email=?) AND c.created_at<=? AND c.created_at>=? AND NOT EXISTS (SELECT 1 FROM application_permissions p WHERE p.candidate_id=c.id AND p.cv_id<>'') AND NOT EXISTS (SELECT 1 FROM service_deletion_requests d WHERE d.candidate_id=c.id) AND c.standing IS NOT 'churned' LIMIT 100",
    at,candidateEmail,candidateEmail,reminderCutoff,serviceFuture(-10080)));
  if (new Date(jobDay()+'T12:00:00Z').getUTCDay()!==1) return {queued:0,more:false};
  return reportsQueue(db,'weekly',{email:candidateEmail,...options});
}

// Where one application stands on the customer's page: '/dashboard' + customerRolePlace(id). Every email and report that speaks of an application
// links there. The log-in keeps the place (login.js), and an application that is gone shows the list and says so (customer-jobs.js).
const customerRolePlace = (id) => '#applications' + (id ? '?job=' + encodeURIComponent(id) : '');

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
  if (category==='interview-details') return ['Your interview: '+at,greeting+company+' has sent the details of your interview for the '+role+' role.'];
  if (category==='offer') return ['Job offer: '+at,greeting+'Congratulations. '+company+' has made you an offer for the '+role+' role. Read the offer carefully and take the time you need before you answer. If you would like to talk it through, reply to this email or book a session from your dashboard.'];
  if (category==='rejected'||category==='rejection') return ['Update on your '+role+' application',greeting+company+' has told us they are not moving forward with your application for the '+role+' role. We are sorry. This happens to almost everyone in a job search, and it does not change your plan: we keep applying for roles that fit you.'];
  const step={assessment:'an assessment',availability:'your availability',documents:'some documents'}[category]||'a next step';
  return ['Next step for your '+role+' application',greeting+company+' has asked for '+step+' for the '+role+' role. The details are below and in your job-search email.'];
}

// "Of the 6 roles applied for in December, 1 has a reply so far (17%) and 1 an interview (17%)." Used by the report's email and its page.
function reportShare(share) {
  if (!share?.applied) return '';
  const part=(count)=>count+(count===1?' has':' have');
  const percent=(count)=>' ('+Math.round(100*count/share.applied)+'%)';
  return 'Of the '+share.applied+' role'+(share.applied===1?'':'s')+' applied for '+share.when+', '+(share.replies
    ? part(share.replies)+' a reply so far'+percent(share.replies)+(share.interviews?' and '+share.interviews+' an interview'+percent(share.interviews):'')
    : 'none has a reply yet')+'. Many employers take weeks to answer, so this can still change.';
}

// The email of a weekly or monthly report. data is what reportPayload (customer-reports.mjs) saved, so this only puts it into words and needs
// nothing else. Rows saved before 23 Dec 2026 have other names for some parts (total, emailTotal, applydesk, summary) and still read well.
function reportMailCopy(kind,data,hi,origin) {
  const monthly=kind==='monthly';
  const name=monthly?'monthly report':'weekly report';
  const when=data.when||'that week';
  const counts=data.counts||{submitted:(data.total||0)+(data.emailTotal||0),interviews:data.summary?.interviews};
  const unconfirmed=data.unconfirmed??data.emailTotal??0;
  const share=data.share||(data.applydesk&&{applied:data.applydesk.applied30,replies:data.applydesk.replies30,interviews:data.applydesk.interviews30,when:'in the last 30 days'});
  const against=(key)=>data.before?' ('+data.before.name+': '+data.before[key]+')':'';
  const numbers=[['submitted','Applications sent'],['replies','Employer replies'],['interviews','Interviews'],['offers','Offers']].filter(([key])=>Number.isInteger(counts[key]));
  const list=(title,rows,more=0,what='')=>rows.length?[title+':\n'+[...rows,...(more?['and '+more+' more in your '+what]:[])].map(line=>'- '+line).join('\n')]:[];
  const status={emailed:'sent by email',reply:'employer replied',rejected:'unsuccessful'};
  const roles=(data.roles||[]).map(item=>item.role+' at '+item.company+(item.byYou?' · applied by you':'')+' · '+(status[item.status]||item.status));
  // An answer and an interview lead to their application. The applications sent do so on the report page: here they would be up to 50 addresses.
  const at=(words,id)=>words+(id?'\n  '+origin+'/dashboard'+customerRolePlace(id):'');
  const answers=(data.replies||[]).map(item=>at(item.role+' at '+item.company+' · '+item.category.replaceAll('-',' '),item.id));
  const next=(data.nextSteps||data.summary?.nextSteps||[]).map(item=>at(item.text||item,item.id));
  const quiet=!counts.submitted;
  const report=origin+'/api/report/'+kind+(monthly?'?month='+data.month.start.slice(0,7):data.week?'?week='+data.week.start:'');
  return ['Your GradHarbour '+name+(monthly?': '+data.label:''),hi.trimEnd()+'\n\nHere is your '+name+(data.label?', for '+data.label:'')+'.\n\n'+[
    ...(quiet?['No applications went out '+when+'.']:[]),
    ...(quiet&&!numbers.some(([key])=>counts[key])?[]:[numbers.filter(([key])=>!quiet||key!=='submitted').map(([key,label])=>label+': '+counts[key]+against(key)).join('\n')]),
    ...(unconfirmed?[unconfirmed+' of these applications went by email and '+(unconfirmed===1?'waits':'wait')+' for the employer to confirm '+(unconfirmed===1?'it':'them')+'.']:[]),
    ...(reportShare(share)?[reportShare(share)]:[]),
    ...list('Applications sent '+when,roles,data.moreRoles,'dashboard'),
    ...list('Answers from employers',answers,data.moreReplies,'dashboard'),
    ...(data.wroteTo?[outreachWroteWords(data.wroteTo)+'.']:[]),
    ...list('Finished for you '+when,data.finished||[]),
    ...list('What happens next',next),
    'Open this report (log in first): '+report+'\nAll your reports: '+origin+'/dashboard#reports'].join('\n\n')];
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
  if (row.kind==='leaving' || row.kind==='going') return accountMailCopy(row.kind,data,hi,origin);
  if (row.kind==='onboarding') return ['One step left: upload your CV',hi+'You opened your GradHarbour account but have not uploaded your CV yet. Upload it and save your job preferences in your dashboard, and our team can start.\n\n'+cvPage];
  // link and address: made when the email goes out (connectMailLink, connect-link.mjs).
  if (row.kind==='reconnect') return ['Reconnect your job email',hi+'We can no longer read your job-search email, so we cannot see replies from employers. Please reconnect it '+(row.link?'with this link':'in your dashboard, under Details')+'. It takes about a minute. Our team keeps preparing roles for you in the meantime.\n\n'
    +(row.link?row.link+'\n\nChoose '+row.address+' at Google, no other address. The link works for 7 days.':dashboard)];
  if (row.kind==='connect') return [data.again?'Reminder: connect your job email':'Connect your job email',hi+(data.again?'Your Gmail is not connected yet. This is a new link; the one before does not work any more.\n\n':'')+'We use '+row.address+' for your job applications. Connect this Gmail, and we see what employers answer you. It takes about a minute.\n\n'
    +row.link+'\n\nChoose '+row.address+' at Google, no other address. The link works for 7 days.'];
  if (row.kind==='sent-email') return ['Application sent: '+role,hi+'We sent your application for '+role+' from your job-search email. We will show any reply from the employer in your dashboard.\n\nView your application: '+origin+'/dashboard'+customerRolePlace(row.work_id)+'\nDownload the CV we sent (log in first): '+origin+'/api/cv/'+encodeURIComponent(row.cv_id)];
  if (row.kind==='weekly' || row.kind==='monthly') return reportMailCopy(row.kind,data,hi,origin);
  if (['recruiter','interview-staff'].includes(row.kind)) {
    const category=String(data.category).replaceAll('-',' ');
    if (row.kind==='interview-staff') return ['GradHarbour interview update: '+role,'There is an '+category+' update for '+row.email+' for '+role+'.\n\nReview in Operations: '+origin+'/staff#service-operations'];
    const [subject,opening]=employerUpdateCopy(String(data.category),job.role,job.company,hi);
    return [subject,opening+
      (data.meeting?'\n\n'+interviewLines(data.meeting):'')+
      (data.details?'\n\n'+data.details:'\n\nOpen the original message in your job-search mailbox for the full details.')+
      (data.link?'\n\nRecruiter link: '+data.link:'')+
      (data.meeting && pilotMeetingStates.includes(data.category)?'\n\nCalendar entry: '+origin+'/api/application-service/'+encodeURIComponent(row.work_id)+'/interview.ics':'')+
      (data.category==='interview'?'\n\nInterview preparation: '+origin+'/api/application-service/'+encodeURIComponent(row.work_id)+'/interview-prep':'')+'\n\nView your application: '+origin+'/dashboard'+customerRolePlace(row.work_id)];
  }
  return null;
}


async function jobRoutineSupport(db,id,message) {
  const clean=message.trim().toLowerCase().replace(/[?.!]$/,'');
  if (/^(hi[ ,]+)?(?:how many (?:applications|jobs) (?:have you submitted|have you applied for)|what is my application count)$/.test(clean)) {
    const confirmed=await stmt(db,'SELECT COUNT(*) AS n FROM applications a JOIN matches m ON m.id=a.match_id WHERE m.candidate_id=?',id).first();
    const sent=await stmt(db,"SELECT COUNT(*) AS n FROM delegated_work WHERE candidate_id=? AND state='emailed'",id).first();
    return 'Your dashboard records '+confirmed.n+' confirmed applications and '+sent.n+' application emails awaiting an employer response. You can open Jobs to see the details.\n\nThe GradHarbour team';
  }
  if (/^(hi[ ,]+)?(?:how do i pause (?:my )?applications|are my applications paused)$/.test(clean)) {
    const saved=await stmt(db,'SELECT mode FROM application_permissions WHERE candidate_id=?',id).first();
    const state={active:'on',paused:'paused',withdrawn:'stopped'}[saved?.mode] || 'not on yet';
    return 'Your applications are '+state+'. In your dashboard, under Details, choose Pause applications for a break or Stop applications to end them. You can start again there at any time.\n\nThe GradHarbour team';
  }
  return null;
}
