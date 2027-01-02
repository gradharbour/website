import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';
import { pilotScheduledRun } from '../operations/pilot-scheduler.mjs';

// The weekly update email goes out on Mondays (Irish date, job-updates.mjs), so the counts below would change with the
// day this check runs. A run that starts on a Sunday or Monday moves the clock forward to Tuesday, far enough that a
// run crossing midnight stays off Monday too. The weekly update section further down sets a Monday itself. Never move
// the clock back: the server also compares stored times with SQLite's own clock ('now', mail.mjs and public.mjs).
const realDate=Date;
const irishWeekday=new Intl.DateTimeFormat('en-IE',{timeZone:'Europe/Dublin',weekday:'short'}).format(new realDate());
const clockShift=({Sun:2,Mon:1}[irishWeekday]||0)*86400000;
if (clockShift) globalThis.Date=class extends realDate {
  constructor(...args) { super(...(args.length?args:[realDate.now()+clockShift])); }
  static now() { return realDate.now()+clockShift; }
};

const sql = new DatabaseSync(':memory:');
// The team decides roles now (a customer's own approve or decline is refused), so setup that needs an approved or declined role writes it directly.
const decideRole = (id, decision) => sql.prepare('UPDATE matches SET decision = ?, decided_at = ? WHERE id = ? AND decision = \'pending\'').run(decision, new Date().toISOString(), id);

sql.limits.compoundSelect = 5; // Cloudflare D1 allows at most 5 terms in a compound SELECT
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/',import.meta.url);
for (const name of (await readdir(migrations)).filter(name=>name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name,migrations),'utf8'));
let beforeWorkSelection=null;
let otherTab=null; // what a second tab saves in the middle of a save of the details
// Database calls of one request, counted as Cloudflare counts them (one batch is one call); past callLimit every call fails as it does there.
let dbCalls=0,callLimit=Infinity;
const dbCall=()=>{ if (++dbCalls>callLimit) throw new Error('Too many API requests by single worker invocation.'); };
class Statement {
  constructor(query,args=[]) { this.query=query; this.args=args; }
  bind(...args) {
    const indexed=[];
    const query=this.query.replace(/\?(\d+)/g,(_,index)=>{indexed.push(args[Number(index)-1]);return '?';});
    return new Statement(query,indexed.length ? indexed : args);
  }
  first() { dbCall(); return sql.prepare(this.query).get(...this.args) || null; }
  all() { dbCall(); return this.answer(); }
  answer() {
    if (beforeWorkSelection && this.query.includes('ORDER BY (w.state=')) {
      beforeWorkSelection();
      beforeWorkSelection=null;
    }
    if (otherTab && this.query.startsWith('INSERT INTO onboarding_drafts')) otherTab();
    const prepared=sql.prepare(this.query);
    if (prepared.columns().length) return {success:true,results:prepared.all(...this.args)};
    return {success:true,results:[],meta:prepared.run(...this.args)};
  }
  run() { return this.all(); }
}
const DB={ prepare:query=>new Statement(query),batch(queries) {
  dbCall();
  sql.exec('BEGIN');
  try { const result=queries.map(query=>query.answer());sql.exec('COMMIT');return result; }
  catch (error) { sql.exec('ROLLBACK');throw error; }
}};
const files=new Map();
let stuckFile='none'; // a file whose removal from storage fails
const BUCKET={ put(key,bytes) {files.set(key,new Uint8Array(bytes));},get(key) {
  const bytes=files.get(key);
  return bytes ? {body:bytes,arrayBuffer:async()=>bytes.slice().buffer} : null;
},delete(key) { if (key.includes(stuckFile)) throw new Error('Storage is not available.'); files.delete(key);} };
const env={DB,GRADHARBOUR_ACCOUNT_SIGN_IN:'headers',BUCKET,GRADHARBOUR_OLD_ENGINE:'on',GRADHARBOUR_SERVICE_GATEWAY:'https://mock.invalid',GRADHARBOUR_SERVICE_GATEWAY_KEY:'mock-key',
  GRADHARBOUR_SERVICE_RUN_KEY:'t'.repeat(32),GRADHARBOUR_SUBMISSIONS_ENABLED:'true',GRADHARBOUR_OWNER_EMAIL:'owner@example.com',
  GRADHARBOUR_GOOGLE_CLIENT_ID:'test-client',GRADHARBOUR_GOOGLE_CLIENT_SECRET:'test-secret',GRADHARBOUR_JOB_MAILBOX_KEY:'v'.repeat(32)};
const job={employerKey:'employer-1',requisition:'job-1',company:'Example Employer',role:'QA Analyst',location:'Dublin',country:'IE',
  url:'https://jobs.example.com/job-1',active:true,delegated:true,sponsors:true,required:['Python'],questions:[],cover:true};
let vacancies=[job,{...job,url:'https://jobboard.example.com/copy'},{...job,requisition:'job-2',sponsors:false,role:'Director'}];
let submitted=0;
let failAfterSend=false;
let failBeforeReceipt=false;
let statusClosed='';
let employerUpdate=null;
let payload;
const receipts=new Map();
const mail=new Map();
let mailCalls=0; // how many emails were handed over: more than mail holds when one went twice
const booked=[];
let outboundGmail;
let emailSends=0;
let emailFail='';
let emailedMessageId='';
let newThreadWork='';
const foundMessages=new Map();
const sentQueries=[];

let availabilitySent=0;
let availabilityIncoming=0; // how often the employer asked for free times
let gmailReply=false;
let pilotFeedFailed=false;
let extraPilotJob=false;
let testGmailProfile='jobsearch@example.com';
globalThis.fetch=async (url,options)=>{
  const parsedUrl=new URL(url);
  if(parsedUrl.hostname==='boards-api.greenhouse.io') {
    assert.equal(options.method,undefined);
    assert.equal(parsedUrl.pathname,'/v1/boards/ireland-pilot/jobs');
    if (pilotFeedFailed) return Response.json({}, {status:503});
    return Response.json({jobs:[
      {id:123,title:'QA Analyst',location:{name:'Dublin, Ireland'},updated_at:'2026-01-01T10:00:00Z'},
      {id:124,title:'QA Analyst',location:{name:'London, UK'},updated_at:'2026-01-01T10:00:00Z'},
      ...(extraPilotJob?[{id:125,title:'QA Analyst',location:{name:'Dublin, Ireland'},updated_at:'2026-01-02T10:00:00Z'}]:[]),
    ]});
  }
  if(parsedUrl.hostname==='oauth2.googleapis.com') {
    if(parsedUrl.pathname==='/revoke') return Response.json({});
    const form=new URLSearchParams(options.body);
    assert(form.get('code_verifier') || form.get('refresh_token'));
    return Response.json({access_token:'access-token',refresh_token:'refresh-token',scope:'https://www.googleapis.com/auth/gmail.readonly'});
  }
  if(parsedUrl.hostname==='gmail.googleapis.com') {
    assert.equal(options.headers.authorization,'Bearer access-token');
    if(parsedUrl.pathname.endsWith('/profile')) return Response.json({emailAddress:testGmailProfile});
    if(parsedUrl.pathname.endsWith('/messages/send') && JSON.parse(options.body).threadId) {
      const body=JSON.parse(options.body);
      assert.equal(body.threadId,'thread-123');
      assert.match(Buffer.from(body.raw,'base64url').toString(),/In-Reply-To: <availability@example.org>/);
      availabilitySent++;
      return Response.json({id:'available-1',threadId:body.threadId});
    }
    if(parsedUrl.pathname.endsWith('/messages/send')) {
      emailSends++;
      const message=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
      if(emailFail==='uncertain') throw Error('Gmail connection interrupted before any acceptance evidence');
      outboundGmail=message;
      emailedMessageId=/^Message-ID: (<[^>]+>)/m.exec(message)[1];
      assert.match(outboundGmail,/From: jobsearch@example.com/);
      assert.equal(/^To: (.+)\r$/m.exec(outboundGmail)[1],env.GRADHARBOUR_MODE==='pilot'?'gradharbour@gmail.com':'careers@example.org');
      assert.match(outboundGmail,/Content-Type: application\/pdf/);
      if(emailFail==='accepted') throw Error('Gmail accepted the message but the HTTP response timed out');
      return Response.json({id:'sent-1',threadId:'thread-123'});
    }
    // A thread comes without the text of its messages; each one is read whole on its own.
    const threadMessages=gmailReply?[{
      id:'reply-1',internalDate:String(Date.now()),labelIds:['INBOX'],payload:{headers:[{name:'From',value:'Recruiter <careers@example.org>'},{name:'Subject',value:'Interview invitation'},{name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=example.org'}]}
    },...Array.from({length:availabilityIncoming},(_,index)=>({id:'availability-'+(index+1),internalDate:String(Date.now()),labelIds:['INBOX'],payload:{headers:[
      {name:'From',value:'Recruiter <careers@example.org>'},{name:'Subject',value:'Your availability'},
      {name:'Message-ID',value:'<availability@example.org>'},{name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=example.org'}]}}))]:[];
    if(parsedUrl.pathname.endsWith('/threads/thread-123')) return Response.json({messages:threadMessages});
    if(parsedUrl.pathname.endsWith('/messages')) {
      const query=parsedUrl.searchParams.get('q');
      if(query.startsWith('in:sent ')) {
        sentQueries.push(query);
        return Response.json({messages:emailedMessageId && query.endsWith(emailedMessageId)?[{id:'sent-1',threadId:'thread-123'}]:[]});
      }
      if(newThreadWork && query.includes('GH-'+newThreadWork)) return Response.json({messages:[...foundMessages.values()].map(({id,threadId})=>({id,threadId}))});
      return Response.json({messages:[]});
    }
    const match=parsedUrl.pathname.match(/\/messages\/([a-z0-9-]+)$/);
    if(match && foundMessages.has(match[1])) return Response.json(foundMessages.get(match[1]));
    const threadMessage=match && threadMessages.find(({id})=>id===match[1]);
    if(threadMessage) return Response.json({...threadMessage,threadId:'thread-123'});
    throw Error('Unexpected Gmail route');
  }
  assert.equal(parsedUrl.hostname,'mock.invalid');
  const data=JSON.parse(options.body);
  switch(new URL(url).pathname) {
    case '/vacancies': return Response.json({vacancies});
    case '/vacancy-status': {
      const vacancy=vacancies.find(v=>v.employerKey===data.employerKey && v.requisition===data.requisition);
      return Response.json(vacancy?.active && data.requisition!==statusClosed ? {state:'open',vacancy} : {state:'closed'});
    }
    case '/submit': {
      submitted++;
      payload=data;
      assert.equal(data.applicant.email,'jobsearch@example.com');
      assert(!receipts.has(data.idempotencyKey),'duplicate submission');
      const bytes=Buffer.from(data.cv.base64,'base64');
      assert.equal(createHash('sha256').update(bytes).digest('hex'),data.cv.sha256);
      const receipt={state:'submitted',confirmation:'receipt-'+submitted,cvHash:data.cv.sha256,coverHash:data.coverHash};
      if(failBeforeReceipt) throw Error('Simulated transient error before employer receipt');
      receipts.set(data.idempotencyKey,receipt);
      if(failAfterSend) throw Error('Simulated network timeout after acceptance');
      return Response.json(receipt);
    }
    case '/lookup': return Response.json(receipts.get(data.idempotencyKey) || {state:'absent'});
    case '/outcomes': return Response.json({updates:data.submissions.map(row=>({...row,status:'interview',...(employerUpdate||{})}))});
    case '/email': mailCalls++; mail.set(data.idempotencyKey,data); return Response.json({state:'accepted'});
    default: throw Error('Unexpected mock channel');
  }
};
const origin='https://gradharbour.example';
const user={'oai-authenticated-user-id':'candidate','oai-authenticated-user-email':'candidate@example.com'};
const owner={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.com'};
async function request(path,{method='GET',data,headers=user,secret,body}={}) {
  return worker.fetch(new Request(origin+path,{method,headers:{...headers,...(data?{'content-type':'application/json'}:{}),
    ...(secret?{authorization:'Bearer '+secret}:{}),origin},body:body || (data?JSON.stringify(data):undefined)}),env);
}
async function jsonCall(path,opt,status=200) {
  const response=await request(path,opt);
  const body=await response.json();
  assert.equal(response.status,status,JSON.stringify(body));
  return body;
}
const post={method:'POST'};
const tick=()=>jsonCall('/api/background/application-service',{...post,headers:{},secret:env.GRADHARBOUR_SERVICE_RUN_KEY});
// The customer's page: their details with the setting of the service, and the roles.
const details=(headers=user)=>jsonCall('/api/me/details',{headers});
const saveDetails=(values,status=200)=>jsonCall('/api/me/details',{method:'PUT',data:{values}},status);
const customerRole=async id=>(await jsonCall('/api/progress')).applications.find(item=>item.id===id);
// The engine's own rows, from the database: the customer's page does not have the vacancies it skipped, its reasons and its receipts.
function engineWork() {
  const rows=sql.prepare(`SELECT d.*,f.value AS feedback,a.status AS applicationStatus FROM delegated_work d
    LEFT JOIN job_feedback f ON f.work_id=d.id LEFT JOIN applications a ON a.id=d.id WHERE d.candidate_id='candidate' ORDER BY d.next_at DESC`).all();
  const interview=sql.prepare(`SELECT category,received_at,meeting_json,source_thread FROM job_mail_events WHERE work_id=?
    AND category IN ('interview','interview-rescheduled','interview-cancelled') ORDER BY received_at DESC LIMIT 1`);
  return rows.map(row=>({id:row.id,...JSON.parse(row.vacancy_json),state:row.state,reason:row.reason,actionUrl:row.action_url,
    confirmation:row.confirmation,cvId:row.cv_id,hasCover:Boolean(row.cover_text),feedback:row.feedback,applicationStatus:row.applicationStatus,
    deliveryMethod:row.delivery_method,interview:interview.get(row.id)||null}));
}
// The page asks for this every time it opens. The welcome email goes once (below).
for (let visit=0;visit<2;visit++) await jsonCall('/api/account',post);
// Details are saved part by part. They stay with their own customer, and nothing is on before everything is there.
assert.equal((await saveDetails({name:'Candidate Draft'})).answers.name,'Candidate Draft');
const stranger=await details(owner);
assert.deepEqual([stranger.answers,stranger.service.mode],[{},null]);
// A save never writes over what another tab saved after it was read. One that meets such a change every time is refused, and says so.
let tabSaves=0;
otherTab=()=>{
  tabSaves++;
  sql.prepare("UPDATE onboarding_drafts SET profile_json=json_set(profile_json,'$.city',?) WHERE candidate_id='candidate'").run('Cork '+tabSaves);
};
assert.equal((await saveDetails({name:'Late Save'},409)).error,'Your details changed in another tab. Reload this page and try again.');
otherTab=null;
const partly=await saveDetails({roles:'QA Analyst'});
assert.deepEqual([partly.answers.name,partly.answers.city,partly.answers.roles,partly.service.mode],['Candidate Draft','Cork '+tabSaves,'QA Analyst',null]);

const tinyPdf=Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const {cv}=await jsonCall('/api/cv',{...post,headers:{...user,'content-type':'application/pdf'},body:tinyPdf},201);
// Akshay's QA, 9 Dec 2026: a CV that is not a PDF, is over 5 MB or is a broken PDF is refused, with a plain message,
// and nothing is stored. The CV already saved stays.
{
  const stored=files.size;
  const rows=sql.prepare('SELECT id FROM candidate_cvs ORDER BY id').all().map(row=>row.id);
  const reserved=sql.prepare('SELECT COUNT(*) AS n FROM cv_cleanup').get().n;
  const upload=async(type,body,status,message)=>{
    const response=await request('/api/cv',{...post,headers:{...user,'content-type':type},body});
    const text=await response.text();
    assert.equal(response.status,status,text);
    assert.match(text,message);
  };
  await upload('application/vnd.openxmlformats-officedocument.wordprocessingml.document',Buffer.from('PK Word CV'),415,/Upload a PDF CV/);
  await upload('image/png',tinyPdf,415,/Upload a PDF CV/);
  await upload('application/pdf',Buffer.concat([tinyPdf,Buffer.alloc(5*1024*1024)]),413,/too large/);
  await upload('application/pdf',Buffer.from('%PDF-1.4 cut short'),422,/complete PDF/);
  assert.equal(files.size,stored);
  assert.deepEqual(sql.prepare('SELECT id FROM candidate_cvs ORDER BY id').all().map(row=>row.id),rows);
  assert(rows.includes(cv.id));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM cv_cleanup').get().n,reserved);
}
// The whole form of the customer.
const profile={phone:'+353 85 000 0000',city:'Dublin',visaType:'stamp-4',expectedPay:40000,noticePeriod:'2-weeks',
  educationLevel:'master',educationSubject:'Computing',educationSchool:'Example University',educationYear:2020,
  name:'Test Candidate',roles:'QA Analyst',locations:'Dublin',workRight:'Authorized',facts:'Built Python test suites for a student records system in a college project team of four, covering the login, search, enrolment and payment pages, and ran them on every change so that broken pages were found and fixed before each weekly release reached the staff and students who used the system every day of the term, and wrote a short guide so the next team could run the same tests.\nWrote Python scripts that loaded sample data into a test database, checked the results of more than one hundred search queries against expected answers, and reported any differences in a short daily summary that the lecturer and the other three students read before deciding which faults to fix first in the next working session, which saved the group about two hours each week.\nTested a small Python web shop for a local charity as a volunteer, writing clear bug reports with steps, screenshots and expected results, retesting each fix once the developer had finished it, and keeping a simple spreadsheet of open and closed issues so the charity always knew what was still left to do before the shop opened to the public in the spring.\nMSc in computing.',
  skills:'Python',experience:'Testing graduate.',sponsorship:'no',authorised:'yes',mail:'each'};
await saveDetails({...profile,roles:''},422);
assert.equal((await details()).service.mode,null);
const turnedOn=(await saveDetails(profile)).service;
assert.deepEqual([turnedOn.mode,turnedOn.revision],['active',1]);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM onboarding_drafts').get().n,0,'the saved progress went into the form');
// Only the team's form has a daily limit and an availability to share with recruiters. The engine keeps to both (below).
const teamSave=data=>jsonCall('/api/staff/candidates/candidate/application-service',{method:'PUT',headers:owner,data:{...profile,
  availability:'Tuesday from 14:00 Dublin time.',availabilityReplies:true,channel:'phone',mode:'active',...data}});
assert.equal((await teamSave({revision:1})).revision,2);
// Akshay's QA, 10 Dec 2026: the page says that we never sign in, post, message or apply on LinkedIn.
assert.match(await readFile(new URL('../dist/dashboard.html',import.meta.url),'utf8'),/We never log in to your LinkedIn, and never post, message or apply there for you\./);
await tick();
assert.equal(submitted,0);
const first=engineWork();
assert(first.some(item=>item.cvId && item.reason.includes('mailbox')));
// The engine's CV has a Word copy named after the person, which forms get (audit items 57 and 66).
const firstCv=sql.prepare('SELECT filename,docx_filename AS docx,docx_key AS docxKey FROM application_cv_versions WHERE id=?').get(first.find(item=>item.cvId).cvId);
assert.match(firstCv.filename,/^Test-Candidate-[A-Z0-9]+\.pdf$/);
assert.match(firstCv.docx,/^Test-Candidate-[A-Z0-9]+\.docx$/);
assert.equal(firstCv.docxKey,'candidate-cv-docx/'+first.find(item=>item.cvId).cvId);
// The one Gmail a customer may connect is the one they apply with.
sql.exec("INSERT INTO customer_addresses (candidate_id,jobs_email) VALUES ('candidate','jobsearch@example.com')");
const auth=await jsonCall('/api/application-service/mailbox/connect',post);
const google=new URL(auth.url);
assert.equal(google.origin,'https://accounts.google.com');
assert.equal(google.searchParams.get('code_challenge_method'),'S256');
const callback='/api/application-service/mailbox/callback?code=test-code&state='+google.searchParams.get('state');
const returned=await request(callback);
assert.equal(returned.status,303);
assert.match(returned.headers.get('location'),/mailbox=connected/);
assert.match((await request(callback)).headers.get('location'),/mailbox=expired/);
assert.equal((await jsonCall('/api/application-service/mailbox')).mailbox.address,'jobsearch@example.com');
// A mailbox is connected for reading alone now. What is sent from it below is sent as from one that was connected before.
const older=()=>sql.exec('UPDATE job_mailboxes SET can_send=1');
assert.equal(sql.prepare('SELECT can_send AS send FROM job_mailboxes').get().send,0);
older();
assert(!sql.prepare("SELECT encrypted_token FROM job_mailboxes").get().encrypted_token.includes('refresh-token'));
// Real employer submissions stay off unless GRADHARBOUR_SUBMISSIONS_ENABLED is exactly 'true'. The live setting in
// wrangler.jsonc is 'true' since Deepak's written OK in chat on 15 Dec 2026 (cloud applying with Approve and submit);
// it must stay one of the two exact words. This check sets each value itself to test the sending path with a mock provider.
assert.match(await readFile(new URL('../wrangler.jsonc',import.meta.url),'utf8'),/"GRADHARBOUR_SUBMISSIONS_ENABLED": "(?:true|false)"/);
for (const value of ['false','','TRUE',undefined]) {
  env.GRADHARBOUR_SUBMISSIONS_ENABLED=value;
  sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='matched'");
  await tick();
  assert.equal(submitted,0,'sent with GRADHARBOUR_SUBMISSIONS_ENABLED='+value);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM delegated_work WHERE state='submitted'").get().n,0);
  // Akshay's QA, 10 Dec 2026: a row that waits only because sending is off goes to the back of the queue, so it is
  // not picked first on every run ahead of newer matches.
  assert(sql.prepare("SELECT MIN(next_at) AS n FROM delegated_work WHERE state='matched'").get().n>new Date().toISOString(),'waiting rows move back');
}
// The same when sending is paused from Operations (integration switch), with sending otherwise on.
env.GRADHARBOUR_SUBMISSIONS_ENABLED='true';
sql.exec("INSERT INTO service_control(key,value) VALUES ('integration:submission','paused')");
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='matched'");
await tick();
assert.equal(submitted,0,'nothing is sent while Operations has sending paused');
assert(sql.prepare("SELECT MIN(next_at) AS n FROM delegated_work WHERE state='matched'").get().n>new Date().toISOString(),'paused rows move back');
sql.exec("DELETE FROM service_control WHERE key='integration:submission'");
env.GRADHARBOUR_SUBMISSIONS_ENABLED='true';
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='matched'");
// The engine sends its roles without the team's decision, so they get no row in the Apply queue: in Ready to decide a person would
// approve the role and apply for the same job a second time.
const engineRoles=(state)=>sql.prepare(`SELECT m.decision,EXISTS (SELECT 1 FROM applydesk_queue q WHERE q.match_id=m.id) AS queued,
  EXISTS (SELECT 1 FROM applications a WHERE a.match_id=m.id) AS applied FROM matches m JOIN delegated_work w ON w.id=m.id WHERE w.state=?`).all(state).map(role=>({...role}));
assert.deepEqual(engineRoles('matched'),[{decision:'pending',queued:0,applied:0}],'ready to send, nobody decided it');
await tick();
assert.equal(submitted,1);
assert.deepEqual(engineRoles('submitted'),[{decision:'approved',queued:0,applied:1}],'sent all the same');
const result=engineWork();
assert.equal(result.length,2);
const successful=result.find(row=>row.state==='submitted');
assert.equal(successful.confirmation,'receipt-1');
assert(successful.hasCover);
// The customer has it on their page, with the CV and the letter that were sent.
const sentRole=await customerRole(successful.id);
assert.deepEqual([sentRole.stage,sentRole.cvId,sentRole.cover],['interview',successful.cvId,true]);
const downloaded=await request('/api/cv/'+successful.cvId);
assert.equal(downloaded.status,200);
assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),Buffer.from(payload.cv.base64,'base64'));
assert.equal((await request('/api/cv/'+successful.cvId,{headers:owner})).status,404);
assert.equal((await request('/api/application-service/'+successful.id+'/cover')).status,200);
assert.equal((await request('/api/application-service/'+successful.id+'/cover',{headers:owner})).status,404);
// Four emails. None says that Application Support is on: this customer has no such service yet (it is given further down).
assert.equal((await jsonCall('/api/staff/application-service',{headers:owner})).email.accepted,4);
// An email that was closed ("Not sent: too late.") waits for nothing. And an engine that is switched off has no run to miss: Overview said "The older engine
// needs attention" for weeks, about 16 closed emails and an engine nobody runs (QA 30 Dec 2026).
{
  const read=async key=>{ const kept=env.GRADHARBOUR_SERVICE_RUN_KEY; if (key) env.GRADHARBOUR_SERVICE_RUN_KEY=key; else delete env.GRADHARBOUR_SERVICE_RUN_KEY;
    try { return await jsonCall('/api/staff/application-service',{headers:owner}); } finally { env.GRADHARBOUR_SERVICE_RUN_KEY=kept; } };
  const now0=await read(env.GRADHARBOUR_SERVICE_RUN_KEY), old=new Date(Date.now()-20*86400000).toISOString();
  const letter=(id,kind,error,attempts)=>sql.prepare('INSERT INTO service_mail (id,candidate_id,kind,next_at,attempts,bridge_error) VALUES (?,?,?,?,?,?)').run(id,'candidate',kind,old,attempts,error);
  letter('qa-closed','access','Not sent: too late. This email goes within 8 days or not at all.',0);
  letter('qa-ended','connect','Not sent: its link has ended.',5);
  const closed=await read(env.GRADHARBOUR_SERVICE_RUN_KEY);
  assert.deepEqual([closed.email,closed.health.failedEmail,closed.health.issues],[now0.email,now0.health.failedEmail,now0.health.issues],'closed emails are counted nowhere');
  letter('qa-late','application',null,0);
  const late=await read(env.GRADHARBOUR_SERVICE_RUN_KEY);
  assert.equal(late.health.failedEmail,now0.health.failedEmail+1);
  assert.equal(late.health.on,true);
  assert(late.health.issues.some(issue=>/message\(s\) overdue/.test(issue)));
  const runs0=sql.prepare("SELECT key,value FROM service_control WHERE key IN ('last_run','previous_run')").all();
  sql.prepare("DELETE FROM service_control WHERE key IN ('last_run','previous_run')").run();
  const off=await read('');
  assert.deepEqual([off.health.on,off.health.issues,off.connected],[false,[],false],'switched off: nothing to alarm about');
  assert.match((await read(env.GRADHARBOUR_SERVICE_RUN_KEY)).health.issues[0],/^The job that runs every 5 minutes/,'switched on and it does not run: that is an alarm');
  for (const {key,value} of runs0) sql.prepare('INSERT INTO service_control(key,value) VALUES (?,?)').run(key,value);
  sql.prepare("DELETE FROM service_mail WHERE id LIKE 'qa-%'").run();
}
assert.equal([...mail.values()].filter(entry=>entry.subject==='Welcome to GradHarbour').length,1);
assert.equal([...mail.values()].filter(entry=>entry.subject==='Your GradHarbour Application Support is on').length,0);
assert([...mail.values()].some(entry=>entry.subject.includes('QA Analyst') && entry.body.includes(successful.cvId) && entry.body.includes('View your application: '+origin+'/dashboard#applications?job='+successful.id)));
assert.equal(sql.prepare('SELECT status FROM applications').get().status,'interview');
assert.equal((await request('/api/background/health',{headers:{}})).status,503);
env.GRADHARBOUR_HEALTH_KEY='h'.repeat(32);
assert.equal((await request('/api/background/health',{headers:{}})).status,401);
assert.equal((await request('/api/background/health',{headers:{},secret:env.GRADHARBOUR_HEALTH_KEY})).status,200);
const meeting={start:'2027-01-05T14:00:00Z',end:'2027-01-05T14:30:00Z',timeZone:'Europe/Dublin',format:'Video',link:'https://example.org/interview',deadline:'2027-01-04T17:00:00Z'};
employerUpdate={status:'interview-rescheduled',eventId:'time-change',meeting};
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='submitted'");
await tick();
const calendar=await request('/api/application-service/'+successful.id+'/interview.ics');
assert.equal(calendar.status,200);
const appointment=await calendar.text();
assert.match(appointment,/DTSTART:20270105T140000Z/);
assert(Number(appointment.match(/SEQUENCE:(\d+)/)[1])>1,'newer than an entry of the page from before 25 Dec 2026, which counted the messages');
assert.equal((await request('/api/application-service/'+successful.id+'/interview.ics',{headers:owner})).status,404);
assert([...mail.values()].some(entry=>entry.body.includes('14:00 to 14:30 (Irish time)') && entry.body.includes('Reply by:')));
employerUpdate={status:'interview-cancelled',eventId:'time-cancel'};
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='submitted'");
await tick();
assert.match(await (await request('/api/application-service/'+successful.id+'/interview.ics')).text(),/STATUS:CANCELLED/);
employerUpdate=null;
const backupDir=await mkdtemp(join(tmpdir(),'gradharbour-restore-'));
try {
  const snapshot=join(backupDir,'pilot.sqlite');
  await backup(sql,snapshot);
  const restored=new DatabaseSync(snapshot);
  try {
    assert.equal(restored.prepare('SELECT cv_version_id FROM applications WHERE id=?').get(successful.id).cv_version_id,successful.cvId);
    const copiedFiles=new Map([...files].map(([key,bytes])=>[key,Buffer.from(bytes)]));
    assert.deepEqual(copiedFiles.get('candidate-cvs/'+successful.cvId),Buffer.from(payload.cv.base64,'base64'));
    assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally { restored.close(); }
} finally { await rm(backupDir,{recursive:true,force:true}); }


await tick();
assert.equal(submitted,1);
await jsonCall('/api/application-service',{method:'PUT',data:{mode:'paused',revision:2}});
vacancies=[...vacancies,{...job,requisition:'job-3',url:'https://jobs.example.com/job-3'}];
await tick();
assert.equal(submitted,1);
await jsonCall('/api/application-service',{method:'PUT',data:{mode:'active',resume:true,revision:3}});
failAfterSend=true;
await tick();
assert.equal(submitted,2);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applications").get().n,1);
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='checking'");
await tick();
assert.equal(submitted,2);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM applications").get().n,2);
vacancies.push({...job,requisition:'job-4',url:'https://jobs.example.com/job-4',personalAction:'https://jobs.example.com/job-4/action',actionReason:'Confirm your personal declaration.'});
await tick();
assert.equal(submitted,2);
assert([...mail.values()].some(entry=>entry.body.includes('Confirm your personal declaration.')));
const emailJob={...job,requisition:'job-5',url:'https://jobs.example.com/job-5',employerAcceptsEmail:true,email:'careers@example.org'};
vacancies.push(emailJob);
emailFail='accepted';
await tick();
assert.equal(emailSends,1);
assert.equal(engineWork().find(row=>row.requisition===emailJob.requisition).state,'checking');
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='checking'");
emailFail='';
await tick();
assert.equal(emailSends,1,'Positive Sent receipt is reconciled without resending');
assert.equal(submitted,2);
assert(outboundGmail);
let emailed=engineWork().find(row=>row.deliveryMethod==='gmail');
assert.equal(emailed.state,'emailed');
assert.equal(emailed.confirmation,null);
let emailedRole=await customerRole(emailed.id);
assert.deepEqual([emailedRole.stage,emailedRole.unconfirmed],['submitted',true],'sent, and the employer has not confirmed it yet');
const deliveredFile=await request('/api/cv/'+emailed.cvId);
const sentPDF=outboundGmail.split('Content-Type: application/pdf')[1].split('\r\n\r\n')[1].split('\r\n--GradHarbour-')[0].replace(/\r\n/g,'');
assert.deepEqual(Buffer.from(await deliveredFile.arrayBuffer()),Buffer.from(sentPDF,'base64'));
gmailReply=true;
availabilityIncoming=1;
env.GRADHARBOUR_AVAILABILITY_REPLIES_ENABLED='true';
sql.exec("UPDATE delegated_work SET reply_next_at='2000-01-01' WHERE delivery_method='gmail'");
await tick();
emailed=engineWork().find(row=>row.deliveryMethod==='gmail');
assert.equal(emailed.confirmation,'Employer email reply-1');
assert.equal(emailed.applicationStatus,'interview');
emailedRole=await customerRole(emailed.id);
assert.deepEqual([emailedRole.stage,emailedRole.unconfirmed],['interview',undefined]);
assert.equal(availabilitySent,1);
sql.exec("UPDATE delegated_work SET reply_next_at='2000-01-01' WHERE delivery_method='gmail'");
await tick();
assert.equal(availabilitySent,1);
assert.equal(sql.prepare("SELECT status FROM availability_replies").get().status,'sent');
assert.match(await (await request('/api/application-service/'+emailed.id+'/interview-prep')).text(),new RegExp(emailed.cvId));
assert.equal((await request('/api/application-service/'+emailed.id+'/interview-prep',{headers:owner})).status,404);
await jsonCall('/api/support',{...post,data:{message:'How many applications have you submitted?'}},201);
assert.match(sql.prepare('SELECT reply FROM support_messages').get().reply,/3 confirmed applications/);
await jsonCall('/api/support',{...post,data:{message:'I need a refund.'}},201);
assert.equal(sql.prepare("SELECT reply FROM support_messages WHERE message='I need a refund.'").get().reply,null);
assert([...mail.values()].some(entry=>entry.to==='candidate@example.com' && entry.subject.startsWith('Interview invitation: ')));
assert([...mail.values()].some(entry=>entry.to==='gradharbour@gmail.com' && entry.subject.startsWith('GradHarbour interview update')));
env.GRADHARBOUR_INTERVIEW_RECIPIENTS='owner@example.com, founder-two@example.com, founder-three@example.com';
env.HIREBRIDGE_STAFF_EMAILS='founder-two@example.com, founder-three@example.com';
newThreadWork=emailed.id;
for(const [id,subject] of [['no-reference','Interview invitation'],['wrong-reference','Interview invitation | GH-'+emailed.id+'-extra'],['verified-new-thread','Interview rescheduled | GH-'+emailed.id]]) {
  foundMessages.set(id,{id,threadId:'thread-'+id,internalDate:String(Date.now()),labelIds:['INBOX'],payload:{headers:[
    {name:'From',value:'Recruiter <careers@example.org>'},{name:'Subject',value:subject},
    {name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=example.org'}]}});
}
const interviewCount=()=>[...mail.values()].filter(x=>x.subject.startsWith('GradHarbour interview update') && x.body.includes('interview rescheduled') && x.body.includes('QA Analyst'));
const existingNotifications=interviewCount().length;
for(let pass=0;pass<2;pass++) {
  sql.exec("UPDATE delegated_work SET reply_next_at='2000-01-01' WHERE delivery_method='gmail'");
  await tick();
}
const newEvents=sql.prepare("SELECT provider_id,source_thread FROM job_mail_events WHERE provider_id IN ('no-reference','wrong-reference','verified-new-thread')").all();
assert.equal(newEvents.length,1);
assert.equal(newEvents[0].source_thread,'thread-verified-new-thread');
assert.equal(interviewCount().length-existingNotifications,3);
assert.equal([...mail.values()].filter(x=>x.subject.startsWith('Interview time changed: ') && x.body.includes('changed the time of your interview') && x.to==='candidate@example.com'
  && /\nView your application: \S+\/dashboard#applications\?job=[\w-]+\n/.test(x.body)).length,2);
newThreadWork='';
// Without the team's tick the employer's next question about free times is read, and gets no answer by itself.
await teamSave({revision:4,dailyLimit:3,availabilityReplies:false});
availabilityIncoming=2;
sql.exec("UPDATE delegated_work SET reply_next_at='2000-01-01' WHERE delivery_method='gmail'");
vacancies.push({...job,requisition:'daily-cap',url:'https://jobs.example.com/cap'});
await tick();
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM job_mail_events WHERE category='availability'").get().n,2);
assert.equal(availabilitySent,1);
const capped=engineWork().find(row=>row.requisition==='daily-cap');
assert.match(capped.reason,/Daily application limit/);
// The team decides the roles: a role the team declined never tells the customer "you declined it", one they stopped does (QA 23 Dec 2026).
const cappedRow=sql.prepare('SELECT state,reason,next_at FROM delegated_work WHERE id=?').get(capped.id);
for (const [stoppedAt,reason] of [[null,'Our team did not choose this role.'],[new Date().toISOString(),'You stopped this application.']]) {
  sql.prepare("UPDATE matches SET decision='declined',decided_at=?,withdrawn_at=? WHERE id=?").run(new Date().toISOString(),stoppedAt,capped.id);
  sql.prepare("UPDATE delegated_work SET state='matched',next_at='2000-01-01' WHERE id=?").run(capped.id);
  await tick();
  const shown=engineWork().find(row=>row.id===capped.id);
  assert.deepEqual([shown.state,shown.reason],['skipped',reason]);
}
sql.prepare("UPDATE matches SET decision='pending',decided_at=NULL,withdrawn_at=NULL WHERE id=?").run(capped.id);
sql.prepare('UPDATE delegated_work SET state=?,reason=?,next_at=? WHERE id=?').run(cappedRow.state,cappedRow.reason,cappedRow.next_at,capped.id);
// Only the customer of a role can stop it.
await jsonCall('/api/me/applications/stop',{...post,headers:owner,data:{matchId:capped.id}},404);
assert.equal(sql.prepare('SELECT decision FROM matches WHERE id=?').get(capped.id).decision,'pending');
// A customer who said "I already applied" about a vacancy: the answer is kept, and the engine does not take the vacancy up again (below).
sql.prepare("INSERT INTO job_feedback (work_id,candidate_id,value,at) VALUES (?,'candidate','already_applied',?)").run(capped.id,new Date().toISOString());
sql.prepare("UPDATE delegated_work SET state='skipped',reason='You already applied for this vacancy.' WHERE id=?").run(capped.id);
assert.equal(engineWork().find(row=>row.id===capped.id).feedback,'already_applied');
await jsonCall('/api/staff/application-service/integrations',{...post,headers:owner,data:{integration:'submission',enabled:false}});
assert.equal((await jsonCall('/api/staff/application-service',{headers:owner})).integrations.submission,false);
// Agent link: an Apply Desk agent's work for this person (match, tailored CV with its ATS score, application) lands in
// the same records, so the person's weekly update counts it, and deletion later removes it with everything else.
const agentKey=(await jsonCall('/api/staff/agents',{...post,headers:owner,data:{name:'desk-1'}},201)).key;
const agentPost=(path,data,status=200)=>jsonCall(path,{...post,headers:{},secret:agentKey,data},status);
const agentPerson={candidateId:'candidate',email:'candidate@example.com'};
// Agents work only while a paid service covers the work (docs/AGENT-LINK.md, rule 8): no service, no lease.
assert.match((await agentPost('/api/agent/leases',{...agentPerson,stage:'find'},409)).error,/no live paid service/);
const irishToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Dublin'}).format(new Date());
await jsonCall('/api/staff/candidates/candidate/services',{...post,headers:owner,data:{service:'application-support',purchasedOn:irishToday,expiresOn:'2099-12-31'}},422);
await jsonCall('/api/staff/candidates/candidate/services',{...post,headers:owner,data:{service:'application-support',purchasedOn:irishToday,
  expiresOn:new Date(Date.parse(irishToday+'T00:00:00Z')+90*86400000).toISOString().slice(0,10)}},201);
for (const stage of ['find','tailor','apply']) await agentPost('/api/agent/leases',{...agentPerson,stage});
const agentJob='https://careers.example.com/jobs/agent-42?utm_source=board';
const agentKeyHex=index=>index.toString(16).padStart(32,'0');
const agentMatch=(await agentPost('/api/agent/sync',{schema:'gradharbour.applydesk.push.v2',records:[{key:agentKeyHex(1),kind:'match',...agentPerson,
  company:'Agent Employer',role:'Agent Analyst',location:'Dublin',url:agentJob}]})).results[0];
assert.equal(agentMatch.state,'created');
const agentSha=createHash('sha256').update(tinyPdf).digest('hex');
const agentCv=await jsonCall('/api/agent/cv',{method:'PUT',headers:{'content-type':'application/pdf','x-record-key':agentKeyHex(2),'x-candidate-id':'candidate',
  'x-candidate-email':'candidate@example.com','x-job-url':'https://careers.example.com/jobs/agent-42','x-content-sha256':agentSha,'x-ats-score':'86','x-filename':'agent-cv.pdf'},
  secret:agentKey,body:tinyPdf},201);
decideRole(agentMatch.id, 'approved');
const agentApplied=(await agentPost('/api/agent/sync',{schema:'gradharbour.applydesk.push.v2',records:[{key:agentKeyHex(3),kind:'application',...agentPerson,
  url:'https://careers.example.com/jobs/agent-42/',cvSha256:agentSha}]})).results[0];
assert.equal(agentApplied.state,'created',JSON.stringify(agentApplied));
assert.equal(sql.prepare('SELECT ats_score AS score FROM application_cv_versions WHERE id=?').get(agentCv.id).score,86);
const RealDate=Date;
const day=new RealDate();
day.setUTCDate(day.getUTCDate()+((8-day.getUTCDay())%7));
day.setUTCHours(13,0,0,0);
globalThis.Date=class extends RealDate {
  constructor(...args) { super(...(args.length?args:[day.getTime()])); }
  static now() { return day.getTime(); }
};
try { await tick(); await tick(); }
finally { globalThis.Date=RealDate; }
const weekly=[...mail.values()].filter(entry=>entry.subject==='Your GradHarbour weekly report');
assert.equal(weekly.length,1);
assert.match(weekly[0].body,/\nApplications sent: 4\n/);
assert.match(weekly[0].body,/Agent Analyst at Agent Employer · submitted/);
// The activity log has one system row per engine submission, emailed application, employer update and sent email.
const systemRows=sql.prepare("SELECT action,candidate_id AS candidateId,tracking_id AS trackingId FROM staff_activity WHERE actor_kind='system' ORDER BY id").all();
const systemCount=(action)=>systemRows.filter(row=>row.action===action && row.candidateId==='candidate').length;
assert.equal(systemCount('Application submitted by the engine'),sql.prepare("SELECT COUNT(*) AS n FROM applications a JOIN delegated_work d ON d.id=a.id WHERE d.candidate_id='candidate'").get().n);
assert.ok(systemCount('Application submitted by the engine')>0);
assert.equal(systemCount('Application emailed to the employer'),sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE kind='sent-email' AND candidate_id='candidate'").get().n);
assert.ok(systemRows.some(row=>row.action.startsWith('Employer update: ') && row.candidateId==='candidate'));
assert.equal(systemCount('Weekly report sent'),1);
assert.equal(systemCount('Email sent: welcome'),1);
assert.ok(systemRows.every(row=>/^T\d{6}-[0-9A-HJKMNP-TV-Z]{8}$/.test(row.trackingId)));
await jsonCall('/api/staff/application-service/integrations',{...post,headers:owner,data:{integration:'submission',enabled:true}});
assert.equal((await jsonCall('/api/application-service/mailbox/disconnect',post)).providerRevoked,true);
vacancies.push({...job,requisition:'job-6',url:'https://jobs.example.com/job-6'});
await tick();
assert.equal(submitted,2);
const secondAuth=await jsonCall('/api/application-service/mailbox/connect',post);
const secondState=new URL(secondAuth.url).searchParams.get('state');
assert.match((await request('/api/application-service/mailbox/callback?code=test-code&state='+secondState)).headers.get('location'),/mailbox=connected/);
older();
await teamSave({revision:(await details()).service.revision,dailyLimit:20});
vacancies=vacancies.filter(job=>job.requisition!=='job-6');
vacancies.push({...job,requisition:'stale-retry',url:'https://jobs.example.com/stale-retry'});
failAfterSend=false;
failBeforeReceipt=true;
await tick();
assert.equal(submitted,3);
failBeforeReceipt=false;
vacancies=vacancies.map(v=>v.requisition==='stale-retry'?{...v,active:false}:v);
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='checking'");
await tick();
assert.equal(submitted,3,'negative lookup must not resend a now-closed vacancy');
assert.equal(engineWork().find(row=>row.requisition==='stale-retry').state,'skipped');
vacancies.push({...job,requisition:'closed-at-send',url:'https://jobs.example.com/closed-at-send'});
statusClosed='closed-at-send';
await tick();
assert.equal(submitted,3);
assert.match(engineWork().find(row=>row.requisition==='closed-at-send').reason,/employer confirmed/);
// The public board is discover-only, even if an authorised provider is unavailable.
env.GRADHARBOUR_GREENHOUSE_BOARDS=JSON.stringify([{token:'ireland-pilot',employer:'Pilot Public Board',employerKey:'public-employer'}]);
// When the customer saves their details, the daily limit of the team stays, and the engine checks the vacancies again. The one the
// customer said they had applied for stays out.
const {revision:latest}=(await details()).service;
assert.equal((await saveDetails(profile)).service.revision,latest+1);
assert.equal(JSON.parse(sql.prepare("SELECT profile_json FROM application_permissions WHERE candidate_id='candidate'").get().profile_json).dailyLimit,20);
await tick();
const answered=engineWork().find(row=>row.id===capped.id);
assert.deepEqual([answered.state,answered.reason],['skipped','You already applied for this vacancy.']);
vacancies.push({...job,requisition:'different-ats-source-id',url:'https://jobs.other.example.com/board-copy',aliases:[{employerKey:job.employerKey,requisition:job.requisition}]});
vacancies.push({...emailJob,requisition:'email-board-alias',employerKey:'another-aggregator-key',url:emailJob.url+'?utm_source=aggregator'});
await tick();
assert.equal(submitted,3);
assert.equal(emailSends,1,'a second source listing cannot send another copy through Gmail');
assert.equal(engineWork().filter(row=>['different-ats-source-id','email-board-alias'].includes(row.requisition) && row.state==='skipped').length,2);
vacancies.push({...emailJob,requisition:'email-closed-after-timeout',url:'https://jobs.example.com/email-closed-after-timeout'});
emailFail='uncertain';
await tick();
assert.equal(emailSends,2);
emailFail='';
vacancies=vacancies.map(v=>v.requisition==='email-closed-after-timeout'?{...v,active:false}:v);
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='checking'");
await tick();
assert.equal(emailSends,2,'a Gmail timeout followed by a closed vacancy never resends');
const uncertain=engineWork().find(row=>row.requisition==='email-closed-after-timeout');
assert.equal(uncertain.state,'checking');
assert(sentQueries.length>=2);
sql.prepare("UPDATE delegated_work SET state='issue' WHERE id=?").run(uncertain.id); // Resolve only the synthetic row to exercise deletion below.
const publicRecords=engineWork().filter(row=>row.publicBoard);
assert.equal(publicRecords.length,1);
assert.equal(publicRecords[0].state,'action');
assert.equal(publicRecords[0].deliveryMethod,null);
assert.match(publicRecords[0].actionUrl,/greenhouse/);
assert(publicRecords[0].cvId);
// Akshay's QA, 10 Dec 2026: two runs never overlap. While another run holds the lease, a second run answers 202 busy
// and changes nothing; a lease left by a run that died expires after 12 minutes and the next run takes over.
const runs=()=>sql.prepare("SELECT value FROM service_control WHERE key='last_run'").get().value;
const beforeBusy=runs();
sql.prepare("INSERT INTO service_control(key,value) VALUES ('lease',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(new Date(Date.now()+10*60000).toISOString()+'/other-run');
assert.deepEqual(await jsonCall('/api/background/application-service',{...post,headers:{},secret:env.GRADHARBOUR_SERVICE_RUN_KEY},202),{busy:true});
assert.equal(runs(),beforeBusy,'a busy run records nothing');
assert.equal(sql.prepare("SELECT value FROM service_control WHERE key='lease'").get().value.endsWith('/other-run'),true,'the other run keeps its lease');
sql.prepare("UPDATE service_control SET value=? WHERE key='lease'").run(new Date(Date.now()-60000).toISOString()+'/dead-run');
await tick();
assert.notEqual(runs(),beforeBusy,'an expired lease is taken over');
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_control WHERE key='lease'").get().n,0,'the lease is released after the run');
// A source that fails is named in the last run and in the engine health, not only "a source did not complete".
pilotFeedFailed=true;
await tick();
const failedRun=JSON.parse(runs());
assert.equal(failedRun.discovery,'partial');
assert.deepEqual(failedRun.failedSources,['Greenhouse · Pilot Public Board']);
const failedHealth=await (await request('/api/background/health',{headers:{},secret:env.GRADHARBOUR_HEALTH_KEY})).json();
assert(failedHealth.issues.includes('Vacancy source(s) that did not complete on the last run: Greenhouse · Pilot Public Board.'),JSON.stringify(failedHealth.issues));
pilotFeedFailed=false;
await tick();
assert.equal(JSON.parse(runs()).failedSources,undefined,'a clean run clears the names');
// A missed run shows: when the last run is more than 45 minutes old, the engine health says so, and the next run clears it.
const missed=JSON.parse(runs());
sql.prepare("UPDATE service_control SET value=? WHERE key='last_run'").run(JSON.stringify({...missed,at:new Date(Date.now()-2*3600000).toISOString()}));
const missedHealth=await (await request('/api/background/health',{headers:{},secret:env.GRADHARBOUR_HEALTH_KEY})).json();
assert(missedHealth.issues.includes('The job that runs every 5 minutes has not finished once in the last 45 minutes.'));
await tick();
const caughtUp=await (await request('/api/background/health',{headers:{},secret:env.GRADHARBOUR_HEALTH_KEY})).json();
assert(!caughtUp.issues.includes('The job that runs every 5 minutes has not finished once in the last 45 minutes.'));

await jsonCall('/api/application-service/deletion',{...post,data:{confirm:true}},202);
const leaving=await details();
assert.deepEqual([leaving.service.mode,leaving.deletion],['withdrawn',true]);
const exported=await request('/api/application-service/export');
assert.equal(exported.status,200);
const exportText=await exported.text();
const exportData=JSON.parse(exportText);
// The copy covers every kind of record kept about the person, and never a sign-in secret or mailbox token.
for (const key of ['account','profile','searchPreferences','permission','permissionEvents','cv','cvs','matches','decisionEvents','work',
  'applications','applicationUpdates','jobMail','feedback','availabilityReplies','mailbox','services','deliverables','sessions','support',
  'supportReplies','forms']) assert(key in exportData,'export has '+key);
assert(exportData.matches.length>0 && exportData.work.length>0 && exportData.applications.length>0);
assert.doesNotMatch(exportText,/encrypted_token|password_hash|token_hash|verifier/);
await jsonCall('/api/staff/application-service/deletion',{...post,data:{candidateId:'candidate'}},403);
// The customer also made an email account (password, a pending code, a wrong-password count, an email session) and has a
// Google session. Deletion removes them all, so the person cannot sign in or show as having an account. Others stay.
{
  const at=new Date().toISOString(), later=new Date(Date.now()+3600000).toISOString();
  for (const email of ['candidate@example.com','other.person@example.com']) {
    sql.prepare('INSERT INTO account_passwords (email,name,password_hash,created_at,updated_at) VALUES (?,?,?,?,?)').run(email,'Test','pbkdf2-sha256$20000$x$y',at,at);
    sql.prepare('INSERT INTO account_password_failures (email,failures,paused_until,updated_at) VALUES (?,1,NULL,?)').run(email,at);
    sql.prepare('INSERT INTO account_email_codes (token_hash,email,code_hash,tries,created_at,expires_at,purpose,name,password_hash) VALUES (?,?,?,0,?,?,?,?,?)').run('t-'+email,email,'c',at,later,'reset',null,'h');
    sql.prepare('INSERT INTO account_sessions VALUES (?,?,?,?,?)').run('s-'+email,'email:'+email,email,'Test',later);
  }
  sql.prepare('INSERT INTO account_sessions VALUES (?,?,?,?,?)').run('s-google','candidate','candidate@example.com','Test',later);
}
assert.deepEqual(await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{candidateId:'candidate'}}),{removed:true,pendingFiles:0,stays:[],textsLeft:0});
assert.equal(files.size,0);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM candidates').get().n,0);
for (const table of ['account_passwords','account_password_failures','account_email_codes','account_sessions']) {
  assert.deepEqual(sql.prepare('SELECT email FROM '+table).all().map(row=>row.email),['other.person@example.com'],table+' keeps only the other person');
}
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM agent_records WHERE candidate_id='candidate'").get().n,0);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM staff_activity WHERE actor_id='candidate' OR candidate_id='candidate' OR actor_email='candidate@example.com'").get().n,0);
// A customer with 60 tailored CVs (QA 23 Dec 2026, G1 and H6): the export and the deletion stay far below the Free plan's 50 database
// calls, and a file that storage would not remove is reported as waiting, stays in the ledger and goes with the owner's retry (G4).
{
  const big={'oai-authenticated-user-id':'big','oai-authenticated-user-email':'big@example.com'};
  await jsonCall('/api/account',{...post,headers:big});
  const at=new Date().toISOString();
  for (let n=0;n<60;n++) {
    sql.prepare("INSERT INTO matches (id,candidate_id,company,role,location,url,notes,decision,created_at) VALUES (?,'big',?,'Analyst','Dublin',?,'','pending',?)").run('big-m-'+n,'Employer '+n,'https://jobs.example.com/big-'+n,at);
    sql.prepare("INSERT INTO application_cv_versions (id,candidate_id,match_id,filename,bytes,created_at) VALUES (?,'big',?,'cv.pdf',10,?)").run('big-cv-'+n,'big-m-'+n,at);
    files.set('candidate-cvs/big-cv-'+n,new Uint8Array([1]));
    files.set('candidate-cv-docx/big-cv-'+n,new Uint8Array([1]));
  }
  sql.prepare("INSERT INTO intro_calls (id,name,email,phone,starts_at,created_at) VALUES ('big-call','Big','big@example.com','+353 87 123 4567',?,?)").run(at,at);
  sql.prepare("INSERT INTO wa_chats (id,wa_id,name,created_at,updated_at) VALUES ('big-chat','353871234567','Big',?,?)").run(at,at);
  sql.prepare("INSERT INTO wa_messages (id,chat_id,direction,author,body,created_at) VALUES ('big-wa','big-chat','in','customer','Hello from Big',?)").run(at);
  dbCalls=0;
  const copy=JSON.parse(await (await request('/api/application-service/export',{headers:big})).text());
  assert(dbCalls<=10,'the export made '+dbCalls+' database calls');
  assert.equal(copy.matches.length,60);
  assert.equal(copy.cvs.length,60);
  assert(!JSON.stringify(copy).includes('Hello from Big'),'no WhatsApp messages: a number alone does not say whose chat it is');
  assert.deepEqual(copy.formEntries,[]);
  assert.deepEqual(copy.formAnswers,[]);
  await jsonCall('/api/application-service/deletion',{...post,headers:big,data:{confirm:true}},202);
  stuckFile='big-cv-7'; // the PDF and the Word copy of one CV
  dbCalls=0;callLimit=45;
  assert.deepEqual(await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{candidateId:'big'}}),{removed:true,pendingFiles:1,stays:['name'],textsLeft:0});
  callLimit=Infinity;
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM candidates WHERE id='big'").get().n,0);
  assert.deepEqual(sql.prepare('SELECT file_id FROM service_file_deletions').all().map(row=>row.file_id),['big-cv-7']);
  assert.deepEqual([...files.keys()].filter(key=>key.includes('big-cv-')).sort(),['candidate-cv-docx/big-cv-7','candidate-cvs/big-cv-7']);
  assert.equal((await jsonCall('/api/staff/application-service',{headers:owner})).pendingFiles,1);
  assert.deepEqual(await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{retryFiles:true}}),{pendingFiles:1});
  stuckFile='none';
  assert.deepEqual(await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{retryFiles:true}}),{pendingFiles:0});
  assert.equal((await jsonCall('/api/staff/application-service',{headers:owner})).pendingFiles,0);
  assert(![...files.keys()].some(key=>key.includes('big-cv-')));
  // The account is gone once its batch has run, so a database that fails while the files are removed must not answer with an error:
  // the owner would delete again and read "Deletion request not found".
  await jsonCall('/api/account',{...post,headers:big});
  sql.prepare("INSERT INTO cv_cleanup (id,candidate_id,created_at) VALUES ('big-old','big',?)").run(at);
  await jsonCall('/api/application-service/deletion',{...post,headers:big,data:{confirm:true}},202);
  const prepare=DB.prepare;
  DB.prepare=query=>{ if (query.startsWith('SELECT file_id FROM service_file_deletions')) throw new Error('Database is not available.'); return prepare(query); };
  assert.deepEqual(await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{candidateId:'big'}}),{removed:true,pendingFiles:1,stays:[],textsLeft:0});
  DB.prepare=prepare;
  assert.deepEqual(await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{retryFiles:true}}),{pendingFiles:0});
}
// Nothing of a deleted customer stays, looked up in the database itself: every table that has a column for a customer, a role, an
// application or an address must be filled below, so a new table without its line here fails, and so does one that the deletion forgets.
// A second customer with the same rows keeps all of theirs.
{
  const at=new Date().toISOString(),later=new Date(Date.now()+86400000).toISOString(),day=at.slice(0,10);
  const tables=sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>row.name);
  const columns=Object.fromEntries(tables.map(table=>[table,sql.prepare('SELECT name,type,"notnull" AS needed,dflt_value AS standard,pk FROM pragma_table_info(?)').all(table)]));
  // One row: what is given, and something for every other column that needs a value.
  const put=(table,row)=>{
    const full={...Object.fromEntries(columns[table].filter(column=>column.needed&&column.standard===null&&!(column.type==='INTEGER'&&column.pk&&columns[table].filter(({pk})=>pk).length===1))
      .map(({name,type})=>[name,type==='INTEGER'?1:/_(at|on)$/.test(name)?at:name.endsWith('_json')?'{}':table+' '+name])),...row};
    const names=Object.keys(full);
    try { sql.prepare(`INSERT INTO ${table} (${names.join(',')}) VALUES (${names.map(()=>'?')})`).run(...Object.values(full)); }
    catch (error) { throw new Error(table+': '+error.message); }
  };
  // team: the number of the team's own records about them, which stay without the person.
  const people={gone:{tag:'91c7e2',team:'team-1',name:'Zenobia Quillfeather',phone:'+353 86 555 0101',digits:'353865550101'},
    kept:{tag:'44b0d8',team:'team-2',name:'Barnaby Thistlewood',phone:'+353 86 555 0202',digits:'353865550202'}};
  const stateKeys=[...new Set((await Promise.all((await readdir(new URL('./',import.meta.url))).filter(name=>name.endsWith('.mjs')&&!name.startsWith('check-'))
    .map(name=>readFile(new URL('./'+name,import.meta.url),'utf8')))).join('\n').match(/(?<=['`])[a-z]+(?:-[a-z]+)+:(?=['`]|\$\{)/g))];
  assert(stateKeys.includes('applydesk-follow:')&&stateKeys.includes('details-tick:')&&stateKeys.length>20,'the keys of automation_state are found in the source');
  if (!sql.prepare("SELECT 1 FROM agent_keys WHERE name='test-desk'").get()) put('agent_keys',{name:'test-desk',key_hash:'0'.repeat(64)});
  // A job found that suits both of them.
  put('job_finds',{id:9001,link:'https://jobs.example.com/found',url:'https://jobs.example.com/found'});
  const finds=9001;
  for (const person of Object.values(people)) {
    const {tag,name,team}=person;
    const c=person.id='acct-'+tag,m=person.match='match-'+tag,a=person.application='appl-'+tag,email=person.email='person.'+tag+'@example.com';
    const cv='cv-'+tag,tailored='tcv-'+tag,session='sess-'+tag,note='Ask '+name+' about it',profile=JSON.stringify({name,email});
    put('candidates',{id:c,email});
    put('candidate_profiles',{candidate_id:c,name});
    put('candidate_cvs',{candidate_id:c,id:cv,filename:name+'.pdf'});
    put('candidate_links',{candidate_id:c});
    put('candidate_search_preferences',{candidate_id:c});
    put('cv_cleanup',{id:'old-'+tag,candidate_id:c});
    put('onboarding_drafts',{candidate_id:c,cv_id:cv,profile_json:profile});
    put('application_permissions',{candidate_id:c,mode:'paused',cv_id:cv,profile_json:profile});
    put('application_permission_events',{candidate_id:c,mode:'paused'});
    const service=person.service='serv-'+tag;
    put('customer_services',{id:service,candidate_id:c,service:'application-support',purchased_on:day,expires_on:day});
    put('customer_setups',{id:'setup-'+tag,candidate_id:c,action:'active',channel:'whatsapp'});
    put('service_deliverables',{candidate_id:c,service:'cv'});
    put('matches',{id:m,candidate_id:c,url:'https://jobs.example.com/'+tag,fit_json:'{"score":74}',eval_json:'{"score":4,"verdict":"Skip"}',decline_reason:'level'});
    put('match_decision_events',{match_id:m,candidate_id:c,decision:'approved'});
    put('application_cv_versions',{id:tailored,candidate_id:c,match_id:m,ats_score:71,ats_kind:'ats-hound',ats_missing_json:'["Kubernetes"]',ats_detail_json:'{"overall":71}'});
    sql.prepare('UPDATE matches SET review_cv_id=? WHERE id=?').run(tailored,m);
    put('applications',{id:a,match_id:m,status:'submitted',followed_up_by:'teammate@example.com',recorded_by:'teammate@example.com'});
    put('application_status_events',{application_id:a,status:'submitted'});
    put('application_updates',{id:'upd-'+tag,application_id:a,candidate_id:c,added_by:'agent:desk-of-the-team',source:'team',category:'interview',
      meeting_json:JSON.stringify({start:later,with:'Interviewer of '+tag,state:'confirmed'})});
    put('role_notes',{id:'note-'+tag,match_id:m,candidate_id:c,kind:'application',body:'They rang about '+name,written_by:'mate@example.com',created_at:at});
    put('staff_notices',{email:'mate@example.com',kind:'message',ref_kind:'support',ref_id:'question-'+tag,candidate_id:c});
    put('role_adverts',{match_id:m,body:'The advert for '+name,read_at:at});
    put('customer_addresses',{candidate_id:c,jobs_email:'apply-'+tag+'@mail.example',jobs_at:at,jobs_by:'customer',personal_email:'home-'+tag+'@mail.example',personal_at:at,personal_by:'customer'});
    put('job_inboxes',{candidate_id:c,secret_hash:'hash-'+tag,made_at:at,made_by:'owner@example.com',proven_from:'apply-'+tag+'@mail.example',proven_at:at});
    put('job_inbox_ids',{id:tag.padStart(32,'1'),candidate_id:c,heard_at:at});
    put('connect_links',{candidate_id:c,token_hash:tag.padStart(64,'1'),mail_id:'connect-'+tag,asked_at:at,asked_by:'owner@example.com'});
    put('employer_mails',{id:tag.padStart(32,'0'),candidate_id:c,message_id:'gmail-'+tag,application_id:a,choices_json:JSON.stringify([a]),sender:'hr@employer.example',subject:'Answer for '+name,said:'Dear '+name+', we decided',
      label:'unclear',why:'unclear',before_json:'{"status":"submitted"}',update_id:'upd-'+tag,task_id:'mail-task',decided_by:'owner@example.com'});
    put('applydesk_autopilot',{candidate_id:c,running:1,daily_cap:17,team_decides:1,team_consent_at:at,team_consent_channel:'email',team_confirmed_at:at,started_at:at});
    put('applydesk_queue',{match_id:m,candidate_id:c,state:'reply'});
    put('applydesk_runs',{id:'report-'+tag,candidate_id:c,found:3,built:2,avg_ats:72});
    put('applydesk_portal_accounts',{id:'login-'+tag,candidate_id:c,login_email:email});
    put('customer_vaults',{candidate_id:c,signs_in:1,new_password:'own',updated_by:'owner@example.com',updated_at:at});
    put('applydesk_collect_links',{id:'link-'+tag,candidate_id:c,site:'other',account_id:'login-'+tag,token_hash:'hash-'+tag});
    put('applydesk_cloud_sessions',{id:session,match_id:m,candidate_id:c,context_id:'context-'+tag,state:'closed'});
    put('applydesk_form_entries',{id:'entry-'+tag,session_id:session,match_id:m,candidate_id:c,kind:'text'});
    put('form_questions',{id:'question-'+tag,candidate_id:c,match_id:m,ask_key:'country',question:'Which country does '+name+' live in?',kind:'text',keep:1,answer:'Ireland',answered_by:'owner@example.com',answered_at:at});
    put('window_forms',{id:'window-'+tag,agent:'test-computer',form:m,candidate_id:c,match_id:m,state:'ask',note:'One question about '+name,asks_json:'[{"question":"Where does '+name+' live?"}]',state_at:at,seen_at:at});
    put('window_looks',{id:'look-'+tag,form_id:'window-'+tag,asked_by:'owner@example.com',asked_at:at,offer:'v=0'});
    put('agent_leases',{candidate_id:c,stage:'find',agent:'test-desk'});
    put('agent_records',{key:tag.padStart(32,'0'),candidate_id:c,kind:'match'});
    put('agent_records_extra',{key:tag.padStart(32,'0'),candidate_id:c,kind:'close'});
    put('engine_settings',{candidate_id:c,settings_json:JSON.stringify({'schedule.min_fit':80,'gh.follow_days':'never','gh.note':note})});
    put('cv_templates',{id:'own-'+crypto.randomUUID(),candidate_id:c,name:'Look of '+name,values_json:JSON.stringify({'resume.sections.summary.l':'About '+name})});
    put('engine_orders',{candidate_id:c,kind:'cv',match_id:m,note,message:name});
    put('engine_order_papers',{order_id:sql.prepare('SELECT max(id) AS id FROM engine_orders').get().id,candidate_id:c,ask_json:'{"url":"https://jobs.example.com/found"}',answer_json:'{"score":71}'});
    put('cv_papers',{version_id:tailored,candidate_id:c,letter_docx_name:name+'.docx',source_text:name,gains_json:'[{"what":"Kubernetes","points":4}]'});
    put('interview_pages',{match_id:m,candidate_id:c,page_json:JSON.stringify({questions:'Draft: why '+name}),written_at:at});
    put('engine_runs',{id:'run-'+tag+'-0001',candidate_id:c,note:name});
    put('app_wishes',{id:crypto.randomUUID(),candidate_id:c,asked_by:'owner@example.com',ask_json:JSON.stringify({what:'text',text:'I am '+name}),answer_json:JSON.stringify({state:'done',text:'I, '+name})});
    put('job_fits',{candidate_id:c,job_id:finds,score:81,why_json:'["Title fits"]',state:'added',match_id:m,batch_id:'batch-'+tag,changed_by:'owner@example.com'});
    put('customer_facts',{candidate_id:c,draft_text:'Draft: '+name,confirmed_text:name+' led a team of five.',confirmed_at:at});
    const work='work-'+tag;
    put('delegated_work',{id:work,candidate_id:c,vacancy_key:'vac-'+tag,state:'issue',delivery_address:'delivery.'+tag+'@example.com'});
    put('job_mail_events',{work_id:work,provider_id:'provider-'+tag});
    put('job_feedback',{work_id:work,candidate_id:c,value:'useful'});
    put('availability_replies',{work_id:work,candidate_id:c,address:'hr@employer.example',status:'sent'});
    put('recruiter_message_claims',{candidate_id:c,message_id:'claim-'+tag,work_id:work});
    put('vacancy_send_claims',{candidate_id:c,identity_key:'identity-'+tag,work_id:work});
    put('service_mail',{id:'mail-'+tag,candidate_id:c,work_id:work,kind:'weekly'});
    put('job_mailboxes',{candidate_id:c,address:'jobs.'+tag+'@example.com'});
    put('job_mailbox_states',{candidate_id:c});
    put('support_messages',{id:'question-'+tag,candidate_id:c,message:note,match_id:m});
    put('support_replies',{message_id:'question-'+tag});
    put('hiring_contact_sends',{id:'sent-'+tag,email:'hr@employer.example',match_id:m,candidate_id:c});
    put('outreach_mails',{id:team+'-mail',email:'hr@employer.example',company:'Employer',candidate_id:c,match_id:m,step:1,state:'sent',subject:'About the role',body:'Hello, this is '+name,taken_at:at,sent_at:at,answer:'interested',answer_text:'Dear '+name,answer_from:email});
    put('linkedin_work',{candidate_id:c,pasted:name+'\nAbout\nSupport at Employer',pasted_at:at,texts_json:JSON.stringify([{id:'about',title:'About',text:'I am '+name}]),problems_json:JSON.stringify([{id:'about',text:'Not proven: '+name}]),asked:'write',asked_at:at});
    put('linkedin_people',{id:team+'-linkedin',candidate_id:c,match_id:m,name:'Hiring Person',company:'Employer',url:'https://www.linkedin.com/in/hiring-'+tag,note:'Hello, this is '+name,state:'sent',sent_on:at.slice(0,10)});
    put('automation_runs',{id:'auto-'+tag,event_id:'support:question-'+tag,candidate_id:c,event_json:JSON.stringify({candidateId:c,name})});
    put('mail_drafts',{id:'draft-'+tag,source_key:'draft:'+c,kind:'reply',candidate_id:c,to_email:email});
    // What they sent without an account, and what the team wrote about them.
    const form='form-'+tag,lead='lead-'+tag;
    put('public_enquiries',{id:form,reply_email:email,customer_name:name,message:note});
    put('booking_mail',{enquiry_id:form,kind:'customer'});
    put('funnel_leads',{id:lead,name,email,phone:person.phone,enquiry_id:form,country:'IE',blocker:'other',score:73});
    put('early_access_signups',{email});
    put('inbound_mail',{id:'mail-'+tag,from_address:email,candidate_id:c,enquiry_id:form});
    put('intro_calls',{id:'call-'+tag,name,email,phone:person.phone,candidate_id:c,lead_id:lead,enquiry_id:form,starts_at:person===people.gone?'2026-01-01T10:00:00.000Z':'2026-01-02T10:00:00.000Z'});
    put('crm_jobs',{id:'job-'+tag,kind:'mail',topic:'booking-reminder',ref_id:'call-'+tag,recipient:email,dedupe:'ending:'+tag});
    put('pilot_notice_deliveries',{id:'notice-'+tag,mail_id:'mail-'+tag,recipient:email});
    put('crm_people',{id:'contact-'+tag,email,first_name:name.split(' ')[0],last_name:name.split(' ')[1],phone:person.phone,source:'manual',candidate_id:c});
    put('mailings',{id:team,subject:'Three tips',audience:'[]',state:'done'});
    put('mailing_sends',{id:team,mailing_id:team,person_id:'contact-'+tag,email});
    put('crm_activities',{id:'act-'+tag,person_id:'contact-'+tag,kind:'note',body:note});
    put('crm_deals',{id:team,name:'Deal with '+name,person_id:'contact-'+tag});
    put('wa_chats',{id:'chat-'+tag,wa_id:person.digits,name});
    put('wa_messages',{id:'wa-'+tag,chat_id:'chat-'+tag,direction:'in',author:'customer',body:note});
    put('account_sessions',{token_hash:'s-'+tag,account_id:c,email,name});
    put('account_passwords',{email,name});
    put('account_password_failures',{email});
    put('account_email_codes',{token_hash:'t-'+tag,email,purpose:'reset'});
    // Tasks of the team: one with their address, and one that only the link to the customer says is about them.
    put('staff_tasks',{id:team,title:'Call back',notes:note,contact_email:email});
    put('staff_tasks',{id:team+'-role',title:'Reply needed: Employer',notes:`${name.toLowerCase()} got an answer (customer ID ${c}).`,candidate_id:c,match_id:m});
    put('staff_task_comments',{id:team,task_id:team,body:note});
    put('staff_activity',{actor_id:c,actor_email:email,actor_kind:'customer',action:'Signed in',subject_id:c,candidate_id:c});
    for (const action of ['Match added','Apply Desk daily cap set to 17','ApplyJet daily cap set to 17','Changed the engine settings','Changed the engine settings to the shared values',
      'Changed the engine settings to those of another customer','Asked the engine: CV','Took an order back from the engine','Roles evaluated','Facts drafted','Facts confirmed','Employer email waits for a person','Employer email taken back: no']) {
      put('staff_activity',{actor_id:'staff',actor_email:'owner@example.com',actor_kind:'staff',action,subject_id:m,candidate_id:c});
    }
    for (const prefix of stateKeys) for (const about of [c,m,a,service,session]) for (const more of ['',':'+at]) {
      sql.prepare("INSERT INTO automation_state (key,value,updated_at) VALUES (?,'1',?)").run(prefix+about+more,at);
    }
  }
  const {gone,kept}=people;
  // An order and the notes for the writer of another customer may name this one: the text stays, without the person.
  put('engine_orders',{candidate_id:kept.id,kind:'letter',note:'As for Zenobia Quillfeather, person.91c7e2@example.com',message:'Like Zenobia Quillfeather'});
  put('staff_notices',{email:'',kind:'news',ref_kind:'',title:'Call Zenobia Quillfeather',body:'person.91c7e2@example.com waits'});
  // A sentence that somebody said to the app about several customers has no customer of its own, and names this one.
  put('app_wishes',{id:crypto.randomUUID(),ask_json:JSON.stringify({what:'do',wish:'Ten for Zenobia Quillfeather',world:{customers:[{id:gone.id,name:gone.name}]}})});
  sql.prepare("UPDATE engine_settings SET settings_json=json_set(settings_json,'$.\"gh.note\"','Not like Zenobia Quillfeather: \"short\"') WHERE candidate_id=?").run(kept.id);
  // Both have their real forms filled in in the ApplyJet window: the list keeps the other one.
  sql.prepare("INSERT OR REPLACE INTO crm_settings (key,value,updated_by,updated_at) VALUES ('applydesk',?,'owner@example.com',?)").run(JSON.stringify({parallel:4,windowFor:[gone.id,kept.id],gptFor:[gone.id]}),at);
  // Where a value of theirs stands: table.column of each hit.
  const traces=({tag,name,phone,digits})=>tables.flatMap(table=>{
    const words=[tag,name,phone,digits].map(word=>word.toLowerCase());
    return columns[table].flatMap(({name:column})=>sql.prepare(`SELECT "${column}" AS value FROM ${table}`).all()
      .filter(({value})=>words.some(word=>String(value??'').toLowerCase().includes(word))).map(()=>table+'.'+column));
  });
  // Whose column it is when it is not the customer's.
  const notTheirs=['booking_access.email','staff_people.email','staff_notices.email','staff_alerts.email','push_devices.email','hiring_contacts.email','hiring_contact_optouts.email','hiring_contact_sends.email','outreach_mails.email','availability_replies.address'];
  const holds=tables.flatMap(table=>columns[table].map(column=>table+'.'+column.name))
    .filter(place=>/\.(candidate_id|match_id|application_id|work_id|account_id|email|recipient|address|phone|wa_id|reply_email|to_email|from_address|contact_email|login_email)$/.test(place)&&!notTheirs.includes(place));
  put('service_deletion_requests',{candidate_id:gone.id});
  const before=traces(gone),keptBefore=traces(kept);
  assert.deepEqual(holds.filter(place=>!before.includes(place)),[],'a table that can hold a customer has a line above');
  // Their own copy first. It has the confirmed facts, and no setting of the tool, no draft of the facts, no note for the writer and no order, in no
  // part of the file and under no name. The scores and the daily limit that were in it before are in it: an evaluation of a person is their data, so
  // only a founder can decide to take one out (24 Dec 2026).
  const headers={'oai-authenticated-user-id':gone.id,'oai-authenticated-user-email':gone.email};
  const text=await (await request('/api/application-service/export',{headers})).text(),copy=JSON.parse(text);
  assert.deepEqual(copy.facts,{confirmed:'Zenobia Quillfeather led a team of five.',confirmedAt:at});
  const keysOf=value=>value&&typeof value==='object' ? Object.entries(value).flatMap(([key,inner])=>[...(Array.isArray(value)?[]:[key]),...keysOf(inner)]) : [];
  assert.deepEqual([...new Set(keysOf(copy))].filter(key=>/score|ats|fit|cap$|limit|settings|rule|missing|eval|verdict|draft_|^draftAt$/i.test(key)).sort(),
    ['atsKind','atsMissing','atsScore','avgAts','dailyCap','score'],'these were in it before, and no other joined them');
  assert.deepEqual([copy.cvs.map(cv=>[cv.id,cv.atsScore,cv.atsMissing]),copy.workRuns.map(run=>[run.found,run.built,run.avgAts]),copy.forms.leads.map(lead=>lead.score)],
    [[['tcv-91c7e2',71,['Kubernetes']]],[[3,2,72]],[73]]);
  // Who of the team wrote something down (a private address), and the name of the tool that scored a CV, are not about the customer.
  assert.deepEqual([[...new Set(keysOf(copy))].filter(key=>/(?:_by|[a-z]By)$/.test(key)),copy.cvs[0].atsKind],[[],'cv-check']);
  assert.doesNotMatch(text,/Lowest fit|Follow up after|Draft: Zenobia|overall|Title fits|jobs\.example\.com\/found/,'no setting, no draft, no job that was only suggested to the team, and not how a score came about');
  assert.deepEqual(copy.activity.map(row=>row.action).sort(),['Facts confirmed','Job applications daily cap set to 17','Job applications daily cap set to 17','Match added','Signed in'],
    'the log has the daily limit, as before, and no line about the tool');
  // Who of the team followed up, and that a computer of ours filed an answer, stay with the team.
  assert.doesNotMatch(text,/teammate@example\.com|desk-of-the-team|added_by|followed_up_by|recorded_by/);
  // Since when we work for them, and what they allowed.
  const {updatedAt,...service}=copy.applicationSupport;
  assert.deepEqual(service,{running:1,dailyCap:17,teamDecides:1,teamConsentAt:at,teamConsentChannel:'email',teamConfirmedAt:at,startedAt:at,pausedUntil:null});
  assert.deepEqual([copy.applicationUpdates[0].meeting.with,copy.support[0].match_id],['Interviewer of 91c7e2',gone.match]);
  // The sentences of an employer's email are about them; what the team made of it is not in their copy.
  assert.deepEqual(copy.employerEmails.map(({receivedAt,...row})=>row),[{sender:'hr@employer.example',subject:'Answer for Zenobia Quillfeather',said:'Dear Zenobia Quillfeather, we decided'}]);
  assert.equal(copy.support[0].message,'Ask Zenobia Quillfeather about it');
  assert.equal(text.split('Ask Zenobia Quillfeather about it').length-1,2,'only in the question and on the form they sent themselves');
  assert.doesNotMatch(text,/44b0d8|Thistlewood|ApplyJet|Apply Desk|Scrape Studio|gh\.|run-91c7e2/);
  dbCalls=0;callLimit=45;
  const answer=await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{candidateId:gone.id}});
  callLimit=Infinity;
  assert.deepEqual(answer,{removed:true,pendingFiles:0,stays:[],textsLeft:0});
  assert.deepEqual(traces(gone),[],'nothing of the deleted customer stays in any table');
  assert.deepEqual(traces(kept),keptBefore,'the other customer keeps everything');
  assert.deepEqual(JSON.parse(sql.prepare("SELECT value FROM crm_settings WHERE key='applydesk'").get().value),{parallel:4,windowFor:[kept.id],gptFor:[]});
  assert.deepEqual({...sql.prepare("SELECT note,message FROM engine_orders WHERE candidate_id=? AND kind='letter'").get(kept.id)},{note:'As for a deleted customer, a deleted customer',message:'Like a deleted customer'});
  const settings=sql.prepare('SELECT settings_json,version FROM engine_settings WHERE candidate_id=?').get(kept.id);
  assert.deepEqual([JSON.parse(settings.settings_json),settings.version],[{'schedule.min_fit':80,'gh.follow_days':'never','gh.note':'Not like a deleted customer: "short"'},2],'the tool sees a new version');
  assert.deepEqual({...sql.prepare("SELECT notes,candidate_id,match_id,contact_email FROM staff_tasks WHERE id='team-1-role'").get()},
    {notes:'a deleted customer got an answer (customer ID deleted).',candidate_id:null,match_id:null,contact_email:null});
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  // The rest of this file starts without them.
  put('service_deletion_requests',{candidate_id:kept.id});
  assert.equal((await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{candidateId:kept.id}})).removed,true);
  assert.deepEqual(traces(kept),[]);
  for (const table of ['staff_task_comments','staff_tasks','crm_deals']) sql.exec(`DELETE FROM ${table} WHERE id LIKE 'team-_%'`);
}
// The "Needs attention" list of the older engine (Operations > Control), run from the page's own script with a small stand-in for the page (G4 and I14). It is read when the
// tab opens; an owner sees the health issues in the card above it, not a second time here; each question names what it is about (QA 23 Dec 2026).
{
  const element=tag=>({tag,children:[],listeners:{},hidden:false,textContent:'',append(...rows) {this.children.push(...rows);},replaceChildren(...rows) {this.children=rows;},
    addEventListener(name,action) {this.listeners[name]=action;}});
  const parts={}, sent=[], asked=[], opened=[], keyboard=[];
  const byId=id=>parts[id]||=element('div');
  const words=item=>[item.textContent,...item.children.map(words)].join(' ').trim();
  const model=(pendingFiles,canToggle)=>({pendingFiles,canToggle,interviews:[],integrations:{discovery:true,replies:false},email:{},
    health:{issues:['A health issue']},issues:[],mailboxes:[],deletions:canToggle?[{id:'c1',email:'someone@example.com',requestedAt:'2026-12-01T09:00:00.000Z',also:[]}]:[]});
  let answer=model(3,true), left=1, stayed={}, yes=true, reads=0, broken=false, open=null, ready=null;
  // The words about what stays are shared with Contacts, so they are read from the kit itself.
  const kit=(await readFile(new URL('../dist/staff-crm-kit.js',import.meta.url),'utf8')).replace(/\r/g,'');
  const whatStays=runInNewContext(kit.match(/export const whatStays = ([\s\S]+?);\n/)[1]);
  const context={byId,window:{confirm:question=>{ asked.push(question); return yes; }},Intl,Date,JSON,String,Object,
    whenStaffReady:start=>{ ready=start; },whenViewOpens:(part,load)=>{ open=load; },firstLoad:path=>context.api(path),whatStays,
    // Where the keyboard goes after a press (QA 23 Dec 2026): the rows are drawn again, so it goes to the message.
    refocus:(control,message,failed)=>keyboard.push([control.textContent,message===byId('service-operations-feedback') && !message.hidden && failed]),
    openCustomer:detail=>opened.push(detail),chip:text=>Object.assign(element('span'),{textContent:text}),
    when:value=>value,dateLabel:value=>new Date(value).toISOString().slice(0,10),
    node:(tag,text,className)=>Object.assign(element(tag),{textContent:text??'',className}),
    tell:(target,text,error=false)=>Object.assign(target,{textContent:text,hidden:false,error}),
    showList:(target,rows,empty)=>target.replaceChildren(...(rows.length?rows:[Object.assign(element('li'),{textContent:empty})])),
    api:async (path,options)=>{ if (!options) { if (broken) throw new Error('No answer.'); reads++; return answer; } sent.push([path,options.data]); if (left instanceof Error) throw left; answer={...model(left,true),connected:true}; return {pendingFiles:left,...stayed}; }};
  const script=(await readFile(new URL('../dist/application-operations.js',import.meta.url),'utf8')).replace(/^import .*$/gm,'');
  runInNewContext(script,context);
  const settle=()=>new Promise(resolve=>setTimeout(resolve,5));
  const rows=()=>byId('service-operations-issues').children;
  const parts2=item=>[item,...item.children.flatMap(parts2)];
  const press=(label,list=rows())=>list.flatMap(parts2).find(child=>child.textContent===label && child.listeners.click);
  const retry=()=>rows().flatMap(row=>row.children).find(child=>child.textContent==='Retry file removal');
  await settle();
  assert.equal(reads,0,'nothing is asked before Control opens');
  ready({can:new Set(['ops','settings'])});
  // Nothing could be read yet: the headings say so, they do not stand over nothing (QA 23 Dec 2026).
  const summary=()=>byId('older-engine-summary').textContent;
  byId('service-operations').hidden=true;broken=true;
  open();await settle();
  assert.deepEqual([byId('service-operations').hidden,...rows().map(words),summary()],[false,'Not loaded.','Not loaded.']);
  broken=false;
  open();await settle();
  assert.equal(reads,1);
  assert.notEqual(summary(),'Not loaded.');
  // A later read that fails leaves what was read before.
  broken=true;const listed=rows().map(words);
  open();await settle();
  assert.deepEqual([rows().map(words),byId('service-operations-feedback').textContent],[listed,'No answer.']);
  broken=false;
  assert.deepEqual(rows().map(words).map(text=>text.split(' ')[0]),['3','Data'],'the Engine health card on the same tab already lists the health issues');
  assert.equal(byId('older-engine-summary').textContent,'Off · 2 things need attention','the folded row says that something waits');
  assert.equal(byId('older-engine-fold').open,false);
  // The Bookings role has no Engine health card, so the list keeps them for it, and no other row in Control, so this one is open.
  ready({can:new Set(['bookings'])});
  assert.equal(byId('older-engine-fold').open,true);
  open();await settle();
  // Deletion work comes first: the list folds after five rows, and this work has a legal deadline.
  assert.deepEqual(rows().map(words).map(text=>text.split(' ')[0]),['3','Data','A']);
  assert.match(words(rows()[0]),/^3 CV files of deleted customers are still in storage\./);
  // A deletion request says when it was asked for and the last day the law allows, and its customer can be opened first.
  const request=()=>words(rows()[1]).replace(/\s+/g,' ');
  assert.match(request(),/^Data deletion requested · someone@example\.com · 2026-12-01, due by 2027-01-01/);
  // Their window is asked for as the rest of Operations asks: the customer's id where the server gives it, else the email alone, never
  // the email in the place of the id. A job, or an interview, opens on Jobs applied.
  const asks=email=>{ opened.length=0; press(email,[...rows(),...byId('service-interviews').children]).listeners.click(); return JSON.parse(JSON.stringify(opened)); };
  assert.deepEqual(asks('someone@example.com'),[{id:'c1',email:'someone@example.com'}]);
  answer.issues=[{id:'w1',email:'work@example.com',company:'Openco',role:'Analyst',state:'checking',reason:'No receipt yet.',recovery:'Check it.'}];
  answer.mailboxes=[{address:'box@example.com',email:'mail@example.com'}];
  answer.interviews=[{id:'w2',email:'meet@example.com',candidateId:'c3',company:'Openco',role:'Analyst',startsAt:null,deadline:null}];
  open();await settle();
  assert.deepEqual(['work@example.com','mail@example.com','meet@example.com'].flatMap(asks),
    [{email:'work@example.com',tab:'jobs'},{email:'mail@example.com'},{id:'c3',email:'meet@example.com',tab:'jobs',job:'w2'}]);
  Object.assign(answer,{issues:[],mailboxes:[],interviews:[]});
  answer.deletions[0].requestedAt='2027-01-31T10:00:00.000Z';
  open();await settle();
  assert.match(request(),/due by 2027-02-28/,'a month after 31 January is the end of February');
  // Deleting and pausing ask first, in words that name the person or the switch. No changes nothing.
  yes=false;
  await press('Delete GradHarbour records').listeners.click();
  assert.equal(asked.at(-1),'Delete all GradHarbour data and CV files of someone@example.com? This cannot be undone.');
  // An address the team merged into this customer goes with the account, so the owner reads it before: a wrong merge can be seen here (24 Dec 2026).
  assert(!request().includes('also'));
  answer.deletions[0].also=[{email:'old@example.com',name:'Some One'},{email:'work@example.com',name:''}];
  open();await settle();
  assert.match(request(),/due by 2027-02-28, also old@example\.com \(Some One\), work@example\.com/);
  await press('Delete GradHarbour records').listeners.click();
  assert.equal(asked.at(-1),'Delete all GradHarbour data and CV files of someone@example.com? What came from old@example.com (Some One), work@example.com goes too: '
    +'merged in Contacts, or their job mailbox. This cannot be undone.');
  const switches=()=>byId('service-integration-controls').children;
  // The stops of that engine are offered only while it is on: they did nothing on a site without it.
  assert.equal(byId('service-switches').hidden,true);
  answer.connected=true;
  open();await settle();
  assert.deepEqual([byId('service-switches').hidden,byId('older-engine-summary').textContent],[false,'On · 3 things need attention']);
  assert.deepEqual(switches().map(words).map(text=>text.replace(/\s+/g,' ')),['Discovery finds new roles On Pause discovery','Replies reads employer replies Paused Resume replies']);
  await press('Pause discovery',switches()).listeners.click();
  assert.match(asked.at(-1),/^Pause discovery\?/);
  assert.equal(sent.length,0);
  yes=true;
  await retry().listeners.click();await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)),[['/api/staff/application-service/deletion',{retryFiles:true}]]);
  assert.match(words(rows()[0]),/^1 CV file of a deleted customer is still in storage\./);
  assert.equal(byId('service-operations-feedback').textContent,'1 file is still waiting. Try again later.');
  assert.equal(byId('service-operations-feedback').hidden,false);
  left=new Error('Storage is not available.');
  const button=retry();
  await button.listeners.click();
  assert.equal(byId('service-operations-feedback').textContent,'Storage is not available.');
  assert.equal(button.disabled,false);
  left=0;
  await button.listeners.click();await settle();
  assert.equal(byId('service-operations-feedback').textContent,'All waiting files are removed.');
  assert.equal(retry(),undefined);
  await press('Resume replies',switches()).listeners.click();
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))),['/api/staff/application-service/integrations',{integration:'replies',enabled:true}]);
  // Afterwards "everything" is only said when nothing stays. What may be somebody else's stays, and the owner reads what that is.
  const remove=async(result,files=0)=>{ stayed=result;left=files; await press('Delete GradHarbour records').listeners.click();await settle(); return byId('service-operations-feedback').textContent; };
  assert.equal(await remove({stays:['chat'],textsLeft:2}),'The records of someone@example.com are deleted. The WhatsApp chat stays, because somebody else gave the same number. '
    +'Their name still stands in 2 texts of the team, maybe about somebody else: search Tasks and Contacts for it.');
  assert.equal(await remove({stays:[],textsLeft:1}),'The records of someone@example.com are deleted. '
    +'Their name still stands in 1 text of the team, maybe about somebody else: search Tasks and Contacts for it.');
  assert.equal(await remove({stays:['chat'],textsLeft:0},1),'Account records deleted. Some file deletions are waiting for retry. The WhatsApp chat stays, because somebody else gave the same number.');
  assert.equal(await remove({stays:['list'],textsLeft:0}),'The records of someone@example.com are deleted. '
    +'Their address stays on the do-not-contact list of Hiring contacts, so that nobody writes to it.');
  assert.equal(await remove({stays:['calendar','lists','name','inbox','shared'],textsLeft:0}),'The records of someone@example.com are deleted. A call with them may still stand in the Google Calendar of the team: delete it there. '
    +'A list saved in Contacts holds their name or address: look at it there. Only one name of theirs is known, so a task, a note or a saved list may still hold it: search for it there. '
    +'Their address is the inbox of a company in Hiring contacts, so it stays there without a name. '
    +'Somebody who stays uses one of their addresses too, so an email, a draft or a form with it may stay with that person.');
  assert.equal(await remove({stays:[],textsLeft:0}),'Everything of someone@example.com is deleted.');
  keyboard.splice(4,5);
  assert.deepEqual(keyboard,[['Retry file removal',true],['Retry file removal',true],['Retry file removal',true],['Resume replies',true],['Delete GradHarbour records',true]]);
  // Only an owner can remove files or use the switches, so nobody else is offered the buttons.
  answer={...model(3,false),connected:true};
  await byId('service-operations-refresh').listeners.click();
  assert.equal(retry(),undefined);
  assert.equal(byId('service-switches').hidden,true);
}
env.GRADHARBOUR_BOOKING_MAIL_KEY='b'.repeat(32);
env.GRADHARBOUR_PUBLIC_EMAIL='gradharbour@example.com';
env.GRADHARBOUR_CONTACT_KEY='c'.repeat(32);
await jsonCall('/api/book',{...post,headers:{'CF-Connecting-IP':'192.0.2.1'},data:{name:'Test Candidate',email:'candidate@example.com',message:'Sandbox booking test only.',requestId:'a'.repeat(32)}},201);
await jsonCall('/api/contact',{...post,headers:{'CF-Connecting-IP':'192.0.2.2'},data:{email:'candidate@example.com',message:'Sandbox enquiry acknowledgement test.',requestId:'b'.repeat(32)}},201);
const booking=await jsonCall('/api/booking-mail/claim',{...post,headers:{},secret:env.GRADHARBOUR_BOOKING_MAIL_KEY,data:{}});
booked.push(...booking.messages.map(row=>[row.kind,row.to]));
assert.deepEqual(booked,[['staff','gradharbour@example.com'],['customer','candidate@example.com']]);
const secondClaim=await jsonCall('/api/booking-mail/claim',{...post,headers:{},secret:env.GRADHARBOUR_BOOKING_MAIL_KEY,data:{version:2}});
assert.equal(secondClaim.messages.length,1);
assert.equal(secondClaim.messages[0].enquiryKind,'contact');
await jsonCall('/api/booking-mail/sent',{...post,headers:{},secret:env.GRADHARBOUR_BOOKING_MAIL_KEY,data:{id:secondClaim.messages[0].id,lease:secondClaim.lease,threadId:'threadabc123'}});
const messages=await jsonCall('/api/staff/contact',{headers:owner});
const enquiry=messages.enquiries.find(row=>row.replyThread==='threadabc123');
assert(enquiry);
await jsonCall('/api/staff/contact/'+enquiry.id,{method:'PATCH',headers:owner,data:{status:'replied',previousStatus:'new'}});
assert.equal((await jsonCall('/api/staff/contact',{headers:owner})).enquiries.find(row=>row.id===enquiry.id).repliedBy,'owner@example.com');

// The controlled pilot must fail closed even with external submission configured and enabled.
env.GRADHARBOUR_MODE='pilot';
env.GRADHARBOUR_PILOT_COMPANY_MAIL='true';
env.GRADHARBOUR_PILOT_DELIVERY_ENABLED='true';
env.GRADHARBOUR_PUBLIC_EMAIL='gradharbour@gmail.com';
const pilotConfig={candidate:'candidate@example.com',mailbox:'jobsearch@example.com',recruiter:'gradharbour@gmail.com',
  board:'ireland-pilot',jobId:123,employer:'Pilot Public Board'};
const runPilot=()=>jsonCall('/api/background/application-service',{...post,headers:{},secret:env.GRADHARBOUR_SERVICE_RUN_KEY});
const initialEmailSends=emailSends;
const initialATS=submitted;
const runAuthorisation={...post,headers:{},secret:env.GRADHARBOUR_SERVICE_RUN_KEY};
env.GRADHARBOUR_CONTROLLED_PILOT=JSON.stringify({...pilotConfig,recruiter:'careers@example.org'});
await jsonCall('/api/background/application-service',runAuthorisation,503);
env.GRADHARBOUR_CONTROLLED_PILOT='{';
await jsonCall('/api/background/application-service',runAuthorisation,503);
assert.equal(emailSends,initialEmailSends);
assert.equal(submitted,initialATS);
env.GRADHARBOUR_CONTROLLED_PILOT=JSON.stringify(pilotConfig);
await jsonCall('/api/account',post);
const freshPilotCv=(await jsonCall('/api/cv',{...post,headers:{...user,'content-type':'application/pdf'},body:tinyPdf},201)).cv;
assert.equal((await saveDetails(profile)).service.mode,'active');
await jsonCall('/api/application-service/mailbox/connect',{...post,headers:owner},403);
async function pilotConnect(expected) {
  const consent=await jsonCall('/api/application-service/mailbox/connect',post);
  const url=new URL(consent.url);
  assert.equal(url.searchParams.get('redirect_uri'),origin+'/api/application-service/mailbox/callback');
  assert.equal(url.searchParams.get('scope'),'https://www.googleapis.com/auth/gmail.readonly');
  const result=await request('/api/application-service/mailbox/callback?code=test-code&state='+url.searchParams.get('state'));
  assert.equal(new URL(result.headers.get('location')).searchParams.get('mailbox'),expected);
  older();
}
testGmailProfile='unexpected@example.com';
await pilotConnect('wrong');
testGmailProfile=pilotConfig.mailbox;
await pilotConnect('connected');
env.GRADHARBOUR_PILOT_DELIVERY_ENABLED='false';
gmailReply=false;
await runPilot();
let pilotJob=engineWork().find(row=>row.pilotBoard);
assert(pilotJob.cvId);
assert.equal(emailSends,initialEmailSends);
const setAlternateRoute=sql.prepare("UPDATE delegated_work SET vacancy_json=json_set(vacancy_json,'$.email',?,'$.delegated',json(?)) WHERE id=?");
env.GRADHARBOUR_PILOT_DELIVERY_ENABLED='true';
for (const [email,delegated] of [['careers@example.org','false'],['','true']]) {
  beforeWorkSelection=()=>setAlternateRoute.run(email,delegated,pilotJob.id);
  await runPilot();
  assert.equal(emailSends,initialEmailSends,'unsafe stored route must not reach Gmail');
  assert.equal(submitted,initialATS,'unsafe stored route must not reach ATS');
}
await runPilot();
assert.equal(emailSends,initialEmailSends+1);
assert.equal(submitted,initialATS);
pilotJob=engineWork().find(row=>row.pilotBoard);
assert.equal(pilotJob.state,'emailed');
const receivedPdf=outboundGmail.split('Content-Type: application/pdf')[1].split('\r\n\r\n')[1].split('\r\n--GradHarbour-')[0].replace(/\r\n/g,'');
const downloadedPilotPdf=Buffer.from(await (await request('/api/cv/'+pilotJob.cvId)).arrayBuffer());
assert.deepEqual(Buffer.from(receivedPdf,'base64'),downloadedPilotPdf);
newThreadWork=pilotJob.id;
foundMessages.clear();
foundMessages.set('pilot-interview',{id:'pilot-interview',threadId:'pilot-interview-thread',internalDate:String(Date.now()),
  labelIds:['INBOX'],payload:{headers:[{name:'From',value:'GradHarbour <gradharbour@gmail.com>'},
    {name:'Subject',value:'Simulated interview invitation | GH-'+pilotJob.id},
    {name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=gmail.com'}]}});
sql.exec("UPDATE delegated_work SET reply_next_at='2000-01-01' WHERE delivery_method='gmail'");
pilotFeedFailed=true;
await runPilot();
await runPilot();
const recorded=engineWork().find(row=>row.id===pilotJob.id);
assert.equal(recorded.interview.source_thread,'pilot-interview-thread');
assert.equal(recorded.applicationStatus,'interview');
for (const email of ['owner@example.com','founder-two@example.com','founder-three@example.com']) {
  const operations=await jsonCall('/api/staff/application-service',{headers:{...owner,'oai-authenticated-user-email':email}});
  assert(operations.interviews.some(event=>event.id===recorded.id));
}
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE kind='pilot-source-failure'").get().n,1);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM job_mail_events WHERE provider_id='pilot-interview'").get().n,1);
const pilotMailEndpoint={...post,headers:{},secret:env.GRADHARBOUR_BOOKING_MAIL_KEY};
const notices=[];
async function drainNoticeTest() {
  for (;;) {
    const delivery=await jsonCall('/api/booking-mail/pilot-claim',{...pilotMailEndpoint,data:{}});
    if (!delivery.messages.length) return;
    for (const message of delivery.messages) {
      notices.push(message);
      await jsonCall('/api/booking-mail/pilot-sent',{...pilotMailEndpoint,data:{id:message.id,lease:delivery.lease}});
    }
  }
}
const allFounders=env.GRADHARBOUR_INTERVIEW_RECIPIENTS;
env.GRADHARBOUR_INTERVIEW_RECIPIENTS='owner@example.com, founder-two@example.com';
await drainNoticeTest();
assert.deepEqual(notices.filter(row=>row.subject.startsWith('[Simulated] GradHarbour interview update')).map(row=>row.to).sort(),
  ['founder-two@example.com','owner@example.com']);
assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM service_mail WHERE kind='interview-staff' AND sent_at IS NULL").get().n,1);
env.GRADHARBOUR_INTERVIEW_RECIPIENTS=allFounders;
await drainNoticeTest();
const founderAlerts=notices.filter(row=>row.subject.startsWith('[Simulated] GradHarbour interview update'));
assert.deepEqual(founderAlerts.map(row=>row.to).sort(),['founder-three@example.com','founder-two@example.com','owner@example.com']);
assert.equal(notices.filter(row=>/^\[Simulated\] (Interview|Job offer|Update on|Next step)/.test(row.subject) && row.to===pilotConfig.candidate).length,1);
assert.deepEqual(notices.filter(row=>row.subject.startsWith('[Simulated] Vacancy feed interruption')).map(row=>row.to).sort(),founderAlerts.map(row=>row.to).sort());
await jsonCall('/api/application-service/mailbox/disconnect',post);
assert((await jsonCall('/api/staff/application-service',{headers:owner})).mailboxes.some(mailbox=>mailbox.email===pilotConfig.candidate));
const limitedOps=await jsonCall('/api/staff/application-service',{headers:{...owner,'oai-authenticated-user-email':'booking-only@example.com'}},403);
assert.match(limitedOps.error,/Staff access/);
pilotFeedFailed=false;
extraPilotJob=true;
env.GRADHARBOUR_CONTROLLED_PILOT=JSON.stringify({...pilotConfig,jobId:125});
await runPilot();
assert(engineWork().some(row=>row.requisition==='greenhouse-125' && row.cvId && row.reason.includes('mailbox')));
assert.equal(emailSends,initialEmailSends+1);
assert.equal(submitted,initialATS);
const mockFetch=globalThis.fetch;
const privateStageToken='simulated-site-service-access';
const schedulerEnv={...env,GRADHARBOUR_SITE:origin,GRADHARBOUR_SITE_ACCESS:privateStageToken};
try {
  // A known disconnected mailbox is expected in this case. Run the scheduled
  // service and health paths through the isolated Worker without sending alerts.
  globalThis.fetch=async (url,options)=>{
    if (String(url)==='https://alerts.example.org/pilot') {
      assert.equal(options.headers['OAI-Sites-Authorization'],undefined);
      return Response.json({accepted:true});
    }
    if (!String(url).startsWith(origin+'/api/background/')) return mockFetch(url,options);
    assert.equal(options.headers['OAI-Sites-Authorization'],'Bearer '+privateStageToken);
    return worker.fetch(new Request(url,options),env);
  };
  schedulerEnv.GRADHARBOUR_ALERT_WEBHOOK='https://alerts.example.org/pilot';
  schedulerEnv.GRADHARBOUR_ALERT_SECRET='a'.repeat(32);
  const firstSlot=Date.now();
  await pilotScheduledRun(schedulerEnv,firstSlot);
  await pilotScheduledRun(schedulerEnv,firstSlot+600000);
} finally {
  globalThis.fetch=mockFetch;
}
const checkpoints=(await jsonCall('/api/background/health',{headers:{},secret:env.GRADHARBOUR_HEALTH_KEY},503)).recentRuns;
assert.equal(checkpoints.length,2);
assert(checkpoints.every(checkpoint=>checkpoint.discovery==='completed' && checkpoint.outcomes==='completed'));
assert(checkpoints.every(checkpoint=>checkpoint.trigger==='scheduled'));
assert.equal(emailSends,initialEmailSends+1);
console.log('Passed controlled route isolation, exact pilot PDF, simulated new-thread interview, one alert per recipient, source outage isolation, and discovery after mailbox disconnect.');
console.log('Passed two simulated scheduler invocations through the protected service and health endpoints.');

env.GRADHARBOUR_ACCOUNT_SIGN_IN='google';
env.GRADHARBOUR_ACCOUNT_ORIGIN=origin;
assert.equal((await request('/auth/sign-in',{headers:{}})).status,503);
assert.equal((await jsonCall('/api/session')).user,null,'platform identity must not grant direct account access');
env.GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID='direct-account-client';
env.GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET='direct-account-secret';
const candidateGoogle='controlled-candidate@gmail.com';
env.GRADHARBOUR_CONTROLLED_PILOT=JSON.stringify({...pilotConfig,candidate:candidateGoogle});
const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])};
const keys=await crypto.subtle.generateKey(algorithm,true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',keys.publicKey),kid:'login-test-key',alg:'RS256',use:'sig'};
const b64=data=>Buffer.from(JSON.stringify(data)).toString('base64url');
let directClaims={};
let directNonce='';
globalThis.fetch=async (url,options)=>{
  if (url==='https://www.googleapis.com/oauth2/v3/certs') return Response.json({keys:[jwk]});
  if (url!=='https://oauth2.googleapis.com/token') return mockFetch(url,options);
  const form=new URLSearchParams(options.body);
  if (form.get('client_id')!=='direct-account-client') return mockFetch(url,options);
  assert.equal(options.headers['content-type'],'application/x-www-form-urlencoded');
  assert.equal(typeof options.body,'string');
  assert.equal(form.get('redirect_uri'),origin+'/auth/google/callback');
  assert.match(form.get('code_verifier'),/^[\w-]{43}$/);
  const issued=Math.floor(Date.now()/1000);
  const header=b64({kid:jwk.kid,alg:'RS256'});
  const claims=b64({aud:'direct-account-client',iss:'https://accounts.google.com',sub:'test-google-id',email:candidateGoogle,
    email_verified:true,iat:issued,exp:issued+600,nonce:directNonce,name:'Controlled Customer',...directClaims});
  const signature=await crypto.subtle.sign(algorithm,keys.privateKey,Buffer.from(header+'.'+claims));
  return Response.json({id_token:header+'.'+claims+'.'+Buffer.from(signature).toString('base64url')});
};
async function directAttempt(area='customer') {
  const start=await request('/auth/sign-in?area='+area,{headers:{}});
  assert.equal(start.status,303);
  const redirect=new URL(start.headers.get('location'));
  assert.equal(redirect.hostname,'accounts.google.com');
  assert.equal(redirect.searchParams.get('scope'),'openid email profile');
  assert.equal(redirect.searchParams.get('code_challenge_method'),'S256');
  directNonce=redirect.searchParams.get('nonce');
  return {callback:'/auth/google/callback?code=login-test-code&state='+redirect.searchParams.get('state'),
    loginCookie:start.headers.getSetCookie()[0].split(';')[0]};
}
try {
  assert.equal((await worker.fetch(new Request('https://other.example/auth/sign-in'),env)).status,503);
  const noCookie=await directAttempt();
  assert.equal((await request(noCookie.callback,{headers:{}})).status,400);
  for (const claims of [{aud:'other-client'},{nonce:'wrong'},{email_verified:false},{email:'unapproved@gmail.com'}]) {
    directClaims=claims;
    const attempt=await directAttempt();
    assert.equal((await request(attempt.callback,{headers:{cookie:attempt.loginCookie}})).status,403);
  }
  directClaims={};
  const attempt=await directAttempt();
  const accepted=await request(attempt.callback,{headers:{cookie:attempt.loginCookie}});
  assert.equal(accepted.status,303);
  assert.equal(accepted.headers.get('location'),origin+'/dashboard');
  const cookie=accepted.headers.getSetCookie().find(value=>value.startsWith('__Host-gh_session='));
  assert.match(cookie,/Secure; HttpOnly; SameSite=Lax/);
  const cookieHeader={cookie:cookie.split(';')[0]};
  assert.equal((await request(attempt.callback,{headers:{cookie:attempt.loginCookie}})).status,400);
  const customer=(await jsonCall('/api/session',{headers:{...owner,...cookieHeader}})).user;
  assert.equal(customer.email,candidateGoogle);
  assert.equal(customer.isStaff,false);
  await jsonCall('/api/account',{...post,headers:cookieHeader});
  const newcomer=await details(cookieHeader);
  assert.deepEqual([newcomer.answers,newcomer.cv,newcomer.service.mode],[{},null,null],'a new account sees nothing of another customer');
  assert.deepEqual((await jsonCall('/api/progress',{headers:cookieHeader})).applications,[]);
  assert.equal((await request('/api/cv/'+pilotJob.cvId,{headers:cookieHeader})).status,404);
  assert.equal((await request('/api/staff/application-service',{headers:cookieHeader})).status,403);
  const dashboardPage=await request('/dashboard',{headers:cookieHeader});
  assert.equal(dashboardPage.status,200);
  assert.match(dashboardPage.headers.get('cache-control'),/no-store/);
  const customerOnStaff=await request('/staff',{headers:cookieHeader});
  assert.equal(customerOnStaff.status,403,'a customer account gets the No access page on /staff');
  const noAccessHtml=await customerOnStaff.text();
  assert.match(noAccessHtml,/No access/);
  assert.match(noAccessHtml,/<head>.*<style>@media \(prefers-reduced-motion: no-preference\) and \(scripting: enabled\) \{ @view-transition \{ navigation: auto; \} \}<\/style>.*<\/head>/s,'the No access page turns the page fade on inline');
  assert.equal((await request('/login',{headers:cookieHeader})).headers.get('location'),'/dashboard');
  assert.equal((await request('/api/auth/sign-out',{headers:cookieHeader})).status,405,'sign-out rejects GET');
  const sessionsBefore=sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n;
  const signOut=await request('/api/auth/sign-out',{...post,headers:cookieHeader});
  assert.equal(signOut.status,303);
  assert.equal(signOut.headers.get('location'),'/?signed_out=1');
  const cleared=signOut.headers.getSetCookie();
  assert.ok(cleared.some(value=>/^__Host-gh_session=;.*Max-Age=0/.test(value)),'session cookie cleared');
  assert.ok(cleared.some(value=>/^__Host-gh_login=;.*Max-Age=0/.test(value)),'login cookie cleared');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n,sessionsBefore-1,'sign-out deletes the session row');
  assert.equal((await jsonCall('/api/session',{headers:cookieHeader})).user,null);
  const afterSignOut=await request('/dashboard',{headers:cookieHeader});
  assert.equal(afterSignOut.status,303);
  assert.equal(afterSignOut.headers.get('location'),'/login');
  assert.equal(await afterSignOut.text(),'','no dashboard markup after sign-out');
} finally {
  globalThis.fetch=mockFetch;
}
console.log('Passed direct Google account sign-in, scope separation, verified browser state, private pilot admission, customer isolation and sign-out.');
env.GRADHARBOUR_STAGE_ACCESS_REQUIRED='true';
assert.equal((await request('/',{headers:{}})).status,503);
env.GRADHARBOUR_STAGE_ACCESS_KEY='3'.repeat(64);
const invite=await request('/',{headers:{}});
assert.equal(invite.status,401);
assert.equal(invite.headers.get('x-robots-tag'),'noindex, nofollow');
assert.equal(invite.headers.get('referrer-policy'),'same-origin');
assert.equal((await request('/auth/sign-in',{headers:{}})).status,401);
assert.equal((await request('/api/staff/application-service',{headers:owner})).status,401);
assert.equal((await request('/api/background/health',{headers:{}})).status,401);
const inviteForm=(code,formOrigin=origin)=>worker.fetch(new Request(origin+'/pilot-access',{
  method:'POST',headers:{origin:formOrigin,'content-type':'application/x-www-form-urlencoded'},body:'code='+code,
}),env);
assert.equal((await inviteForm('wrong-code')).status,403);
assert.equal((await inviteForm(env.GRADHARBOUR_STAGE_ACCESS_KEY,'https://different.example')).status,403);
assert.equal((await inviteForm(env.GRADHARBOUR_STAGE_ACCESS_KEY,'null')).status,403);
const entry=await inviteForm(env.GRADHARBOUR_STAGE_ACCESS_KEY);
assert.equal(entry.status,303);
const stageCookie=entry.headers.getSetCookie()[0].split(';')[0];
assert.match(stageCookie,/^__Host-gh_stage=/);
const invited=await request('/auth/sign-in',{headers:{cookie:stageCookie}});
assert.equal(invited.status,303);
assert.equal(new URL(invited.headers.get('location')).origin,'https://accounts.google.com');
assert.equal((await request('/api/staff/application-service',{headers:{cookie:stageCookie}})).status,401);
assert.equal((await request('/api/me/details',{headers:{cookie:stageCookie}})).status,401);
console.log('Passed invitation access and separate Google sign-in, with a closed portal and authorised background lanes.');

const scriptProperties=new Map([['PILOT_RUN_KEY','x'.repeat(32)],['PILOT_MAIL_KEY','y'.repeat(32)],['PILOT_NOTICE_RECIPIENTS','candidate@example.com']]);
const trigger={getHandlerFunction:()=> 'runIrelandPilot',getUniqueId:()=> 'pilot-trigger'};
const triggers=[];
const scriptMessages=[];
let scriptRuns=0;
let scriptReceipts=0;
const scriptResponse=(status,data={})=>({getResponseCode:()=>status,getContentText:()=>JSON.stringify(data)});
const scriptContext={
  Session:{getEffectiveUser:()=>({getEmail:()=> 'gradharbour@gmail.com'})},
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>scriptProperties.get(key),setProperty:(key,value)=>scriptProperties.set(key,value),
    getProperties:()=>Object.fromEntries(scriptProperties),deleteProperty:key=>scriptProperties.delete(key)})},
  LockService:{getScriptLock:()=>({waitLock:()=>{},tryLock:()=>true,releaseLock:()=>{}})},
  ScriptApp:{getProjectTriggers:()=>triggers,newTrigger:()=>({timeBased:()=>({everyMinutes:n=>({create:()=>{
    assert.equal(n,5);triggers.push(trigger);return trigger;
  }})})})},
  MailApp:{getRemainingDailyQuota:()=>100},
  GmailApp:{search:()=>[],sendEmail:(to,subject)=>scriptMessages.push({to,subject})},
  UrlFetchApp:{fetch:(url,options)=>{
    assert(url.startsWith('https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site/'));
    assert.equal(options.followRedirects,false);
    if(url.endsWith('/application-service')) {
      assert.equal(options.headers['X-GradHarbour-Trigger'],'scheduled');
      scriptRuns++;
      return scriptResponse(scriptRuns===1?503:200);
    }
    if(url.endsWith('/pilot-claim')) return scriptResponse(200,{lease:'test-lease',messages:[
      {id:'test-notice',to:'candidate@example.com',subject:'[Simulated] Interview',body:'Test',reference:'GH-NOTICE-'+'b'.repeat(24)},
      {id:'unapproved',to:'external@example.net',subject:'[Simulated] Interview',body:'Test',reference:'GH-NOTICE-'+'c'.repeat(24)},
    ]});
    assert(url.endsWith('/pilot-sent'));
    assert.equal(JSON.parse(options.payload).id,'test-notice');
    scriptReceipts++;
    return scriptResponse(200);
  }},
  console:{log:()=>{},error:()=>{}},
};
runInNewContext(await readFile(new URL('../operations/ireland-pilot.gs',import.meta.url),'utf8'),scriptContext);
scriptContext.installIrelandPilot();
scriptContext.installIrelandPilot();
assert.equal(triggers.length,1);
assert.throws(()=>scriptContext.runIrelandPilot(),/installed pilot schedule/);
assert.throws(()=>scriptContext.runIrelandPilot({triggerUid:'pilot-trigger'}),/worker did not complete/);
scriptContext.runIrelandPilot({triggerUid:'pilot-trigger'});
assert.equal(scriptRuns,2);
assert.equal(scriptReceipts,2);
assert.deepEqual(scriptMessages,[{to:'candidate@example.com',subject:'[Simulated] Interview'}]);
assert.equal(mailCalls,mail.size,'an email went twice');
console.log('Passed Apps Script schedule simulation, one trigger, allowlisted notices and receipt retry without duplicate mail.');
console.log('Passed provider and Gmail timeouts, cross-source identity, exact-reference new Gmail thread and three founder alerts.');
console.log('Passed stale retry, final vacancy check, discover-only employer feed, private details, monitor, calendar changes, threaded availability reply deduplication and a synthetic database/object restore.');
console.log('Passed: signup, CV upload, details, deduplication, exact CV, cover, customer isolation, welcome and application email, outcomes, pause, timeout reconciliation, export, deletion, booking and contact queues, Google consent, encrypted token, email application, recruiter replies, interview prep, daily cap, an older answer about a vacancy, weekly updates and support.');

