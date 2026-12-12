async function pilotHealth(env) {
  const db=env.DB;
  const [checkpoints,queue,uncertain,disconnected]=await Promise.all([
    all(stmt(db,"SELECT key,value FROM service_control WHERE key IN ('last_run','previous_run') ORDER BY key")),
    stmt(db,"SELECT MIN(next_at) AS oldest,COUNT(*) AS total FROM service_mail WHERE sent_at IS NULL AND (attempts>=3 OR next_at<?)",serviceFuture(-60)).first(),
    stmt(db,"SELECT COUNT(*) AS total FROM delegated_work WHERE state='checking' AND (attempts>=3 OR send_started_at<?)",serviceFuture(-30)).first(),
    stmt(db,"SELECT COUNT(*) AS total FROM job_mailboxes WHERE disconnected_at IS NOT NULL").first(),
  ]);
  const last=checkpoints[0]?JSON.parse(checkpoints[0].value):null;
  const issues=[];
  if (!last || Date.parse(last.at)<Date.now()-45*60000) issues.push('No successful worker checkpoint in the last 45 minutes.');
  if (last && ['retry','partial'].includes(last.discovery)) {
    const names=Array.isArray(last.failedSources) ? last.failedSources.filter(name=>typeof name==='string').slice(0,6) : [];
    issues.push(names.length ? 'Vacancy source(s) that did not complete on the last run: '+names.join(', ')+'.' : 'A vacancy source did not complete on the last run.');
  }
  if (last?.outcomes==='retry') issues.push('Recruiter reply processing needs a retry.');
  if (queue.total) issues.push(queue.total+' message(s) overdue or repeatedly failing.');
  if (uncertain.total) issues.push(uncertain.total+' application attempt(s) need confirmation.');
  if (disconnected.total) issues.push(disconnected.total+' job-search mailbox(es) are disconnected.');
  return {lastRun:last?.at||null,recentRuns:checkpoints.map(row=>JSON.parse(row.value)),failedEmail:queue.total,oldestEmail:queue.oldest,uncertain:uncertain.total,
    disconnected:disconnected.total,issues};
}

async function pilotHealthRoute(request,env) {
  const key=env.GRADHARBOUR_HEALTH_KEY;
  if (typeof key!=='string' || key.length<32) fail(503,'External monitoring is waiting for setup.');
  if (request.method!=='GET') fail(405,'Use GET to check worker health.');
  const received=request.headers.get('authorization') || '';
  const [given,expected]=await Promise.all([received,'Bearer '+key].map(value=>serviceHex(new TextEncoder().encode(value))));
  let different=0;
  for(let i=0;i<given.length;i++) different|=given.charCodeAt(i)^expected.charCodeAt(i);
  if(different) fail(401,'Monitoring authorisation is required.');
  const health=await pilotHealth(env);
  return json({healthy:!health.issues.length,...health},health.issues.length?503:200);
}

const pilotMeetingStates=['interview','interview-rescheduled','interview-cancelled'];
function pilotMeeting(input) {
  if (!input || typeof input!=='object') return null;
  try {
    const parse=value=>{
      if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) return null;
      return new Date(value).toISOString();
    };
    const start=parse(input.start);
    const end=parse(input.end);
    if (!start || !end || end<=start || Date.parse(end)-Date.parse(start)>12*3600000 || typeof input.timeZone!=='string' || input.timeZone.length>80) return null;
    const timeZone=new Intl.DateTimeFormat('en-IE',{timeZone:input.timeZone}).resolvedOptions().timeZone;
    const format=field(input.format,'Meeting format',100).replace(/[\r\n]/g,' ');
    const location=field(input.location,'Meeting location',250).replace(/[\r\n]/g,' ');
    const link=input.link?httpsUrl(input.link,'Meeting link',true):'';
    return {start,end,timeZone,format,location,link,deadline:parse(input.deadline)};
  } catch { return null; }
}

function pilotMeetingText(meeting) {
  if (!meeting) return '';
  const render=value=>new Intl.DateTimeFormat('en-IE',{dateStyle:'full',timeStyle:'short',timeZone:meeting.timeZone}).format(new Date(value));
  return ['Interview: '+render(meeting.start)+' to '+render(meeting.end)+' ('+meeting.timeZone+')',
    meeting.format?'Format: '+meeting.format:'', meeting.location?'Location: '+meeting.location:'',
    meeting.link?'Meeting: '+meeting.link:'',meeting.deadline?'Reply by: '+render(meeting.deadline):''].filter(Boolean).join('\n');
}

function pilotCalendar(row,meeting,event) {
  const clean=value=>String(value).replaceAll('\\','\\\\').replace(/\r?\n/g,'\\n').replaceAll(';','\\;').replaceAll(',','\\,');
  const date=value=>new Date(value).toISOString().replaceAll(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  const job=JSON.parse(row.vacancy_json);
  const title='Interview for '+job.role+' at '+job.company;
  const cancelled=event.category==='interview-cancelled';
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//GradHarbour//Interview//EN','METHOD:'+ (cancelled?'CANCEL':'PUBLISH'),
    'BEGIN:VEVENT','UID:'+row.id+'@gradharbour','DTSTAMP:'+date(event.received_at),
    'SEQUENCE:'+event.sequence,'DTSTART:'+date(meeting.start),'DTEND:'+date(meeting.end),'SUMMARY:'+clean(title),
    'DESCRIPTION:'+clean(pilotMeetingText(meeting)),'STATUS:'+(cancelled?'CANCELLED':'CONFIRMED'),
    ...(meeting.location?['LOCATION:'+clean(meeting.location)]:[]),'END:VEVENT','END:VCALENDAR',''];
  return lines.map(line=>{
    let part='';
    const fragments=[];
    const encoder=new TextEncoder();
    for(const char of line){
      if(encoder.encode(part+char).length>75){fragments.push(part);part=' ';}
      part+=char;
    }
    fragments.push(part);
    return fragments.join('\r\n');
  }).join('\r\n');
}

async function pilotInterviewEvents(db,workId) {
  const events=await all(stmt(db,"SELECT provider_id,category,received_at,meeting_json FROM job_mail_events WHERE work_id=? AND category IN ('interview','interview-rescheduled','interview-cancelled') ORDER BY received_at DESC,provider_id DESC",workId));
  return {latest:events[0]||null,meeting:events.find(event=>event.meeting_json)?.meeting_json||null,sequence:events.length-1};
}

async function pilotCalendarRoute(env,user,id) {
  const row=await stmt(env.DB,'SELECT id,vacancy_json FROM delegated_work WHERE id=? AND candidate_id=?',id,user.id).first();
  if (!row) fail(404,'Interview calendar entry not found.');
  const events=await pilotInterviewEvents(env.DB,id);
  if (!events.latest || !events.meeting) fail(404,'Interview time has not been confirmed.');
  return new Response(pilotCalendar(row,JSON.parse(events.meeting),{...events.latest,sequence:events.sequence}),{
    headers:{'content-type':'text/calendar; charset=utf-8','content-disposition':'attachment; filename="GradHarbour-interview.ics"','cache-control':'private, no-store'},
  });
}


async function pilotFounderRecipients(env,company,setting='GRADHARBOUR_INTERVIEW_RECIPIENTS') {
  const preferred=String(env[setting]||'').split(',').map(cleanEmail).filter(Boolean).slice(0,3);
  const candidates=[...new Set(preferred)].filter(email=>email!==company);
  const verified=[];
  for(const email of candidates) {
    if(isRetiredOperator(env,email)) continue;
    if(isOwnerEmail(env,email)) {verified.push(email);continue;}
    const grant=await stmt(env.DB,'SELECT enabled FROM booking_access WHERE email=?',email).first();
    if(grant ? grant.enabled===1 : legacyBookingAccounts(env).includes(email)) verified.push(email);
  }
  return [company,...verified];
}
