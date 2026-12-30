// on: the older engine can run at all (serviceTick, application-jobs.mjs). Switched off it has no run to miss, and the emails it would send wait for nobody:
// the customer emails have a sender and an alert of their own (ops-alerts.mjs). An email that was closed ("Not sent: too late.") waits for nothing.
async function pilotHealth(env) {
  const db=env.DB;
  const on=typeof env.GRADHARBOUR_SERVICE_RUN_KEY==='string' && env.GRADHARBOUR_SERVICE_RUN_KEY.length>=32;
  const [checkpoints,queue,uncertain,disconnected]=await Promise.all([
    all(stmt(db,"SELECT key,value FROM service_control WHERE key IN ('last_run','previous_run') ORDER BY key")),
    stmt(db,"SELECT MIN(next_at) AS oldest,COUNT(*) AS total FROM service_mail WHERE "+SERVICE_MAIL_OPEN+" AND (attempts>=3 OR next_at<?)",serviceFuture(-60)).first(),
    stmt(db,"SELECT COUNT(*) AS total FROM delegated_work WHERE state='checking' AND (attempts>=3 OR send_started_at<?)",serviceFuture(-30)).first(),
    stmt(db,"SELECT COUNT(*) AS total FROM job_mailboxes WHERE disconnected_at IS NOT NULL").first(),
  ]);
  const last=checkpoints[0]?JSON.parse(checkpoints[0].value):null;
  const issues=[];
  if (on && (!last || Date.parse(last.at)<Date.now()-45*60000)) issues.push('The job that runs every 5 minutes has not finished once in the last 45 minutes.');
  if (last && ['retry','partial'].includes(last.discovery)) {
    const names=Array.isArray(last.failedSources) ? last.failedSources.filter(name=>typeof name==='string').slice(0,6) : [];
    issues.push(names.length ? 'Vacancy source(s) that did not complete on the last run: '+names.join(', ')+'.' : 'A vacancy source did not complete on the last run.');
  }
  if (last?.outcomes==='retry') issues.push('Recruiter reply processing needs a retry.');
  if (on && queue.total) issues.push(queue.total+' message(s) overdue or repeatedly failing.');
  if (uncertain.total) issues.push(uncertain.total+' application attempt(s) need confirmation.');
  if (disconnected.total) issues.push(disconnected.total+' job-search mailbox(es) are disconnected.');
  return {on,lastRun:last?.at||null,recentRuns:checkpoints.map(row=>JSON.parse(row.value)),failedEmail:queue.total,oldestEmail:queue.oldest,uncertain:uncertain.total,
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
