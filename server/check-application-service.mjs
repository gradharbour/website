import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import worker from '../dist/server/index.js';

const sql = new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
const migrations = new URL('../drizzle/',import.meta.url);
for (const name of (await readdir(migrations)).filter(name=>name.endsWith('.sql')).sort()) sql.exec(await readFile(new URL(name,migrations),'utf8'));
class Statement {
  constructor(query,args=[]) { this.query=query; this.args=args; }
  bind(...args) {
    const indexed=[];
    const query=this.query.replace(/\?(\d+)/g,(_,index)=>{indexed.push(args[Number(index)-1]);return '?';});
    return new Statement(query,indexed.length ? indexed : args);
  }
  first() { return sql.prepare(this.query).get(...this.args) || null; }
  all() {
    const prepared=sql.prepare(this.query);
    if (prepared.columns().length) return {success:true,results:prepared.all(...this.args)};
    return {success:true,results:[],meta:prepared.run(...this.args)};
  }
  run() { return this.all(); }
}
const DB={ prepare:query=>new Statement(query),batch(queries) {
  sql.exec('BEGIN');
  try { const result=queries.map(query=>query.all());sql.exec('COMMIT');return result; }
  catch (error) { sql.exec('ROLLBACK');throw error; }
}};
const files=new Map();
const BUCKET={ put(key,bytes) {files.set(key,new Uint8Array(bytes));},get(key) {
  const bytes=files.get(key);
  return bytes ? {body:bytes,arrayBuffer:async()=>bytes.slice().buffer} : null;
},delete(key) {files.delete(key);} };
const env={DB,BUCKET,GRADHARBOUR_SERVICE_GATEWAY:'https://mock.invalid',GRADHARBOUR_SERVICE_GATEWAY_KEY:'mock-key',
  GRADHARBOUR_SERVICE_RUN_KEY:'t'.repeat(32),GRADHARBOUR_OWNER_EMAIL:'owner@example.com',
  GRADHARBOUR_GOOGLE_CLIENT_ID:'test-client',GRADHARBOUR_GOOGLE_CLIENT_SECRET:'test-secret',GRADHARBOUR_JOB_MAILBOX_KEY:'v'.repeat(32)};
const job={employerKey:'employer-1',requisition:'job-1',company:'Example Employer',role:'QA Analyst',location:'Dublin',country:'IE',
  url:'https://jobs.example.com/job-1',active:true,delegated:true,sponsors:true,required:['Python'],cover:true};
let vacancies=[job,{...job,url:'https://jobboard.example.com/copy'},{...job,requisition:'job-2',sponsors:false,role:'Director'}];
let submitted=0;
let failAfterSend=false;
let payload;
const receipts=new Map();
const mail=new Map();
const booked=[];
let outboundGmail;
let gmailReply=false;
globalThis.fetch=async (url,options)=>{
  const parsedUrl=new URL(url);
  if(parsedUrl.hostname==='oauth2.googleapis.com') {
    if(parsedUrl.pathname==='/revoke') return Response.json({});
    assert(options.body.get('code_verifier') || options.body.get('refresh_token'));
    return Response.json({access_token:'access-token',refresh_token:'refresh-token',scope:'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send'});
  }
  if(parsedUrl.hostname==='gmail.googleapis.com') {
    assert.equal(options.headers.authorization,'Bearer access-token');
    if(parsedUrl.pathname.endsWith('/profile')) return Response.json({emailAddress:'jobsearch@example.com'});
    if(parsedUrl.pathname.endsWith('/messages/send')) {
      assert(!outboundGmail);
      outboundGmail=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
      assert.match(outboundGmail,/From: jobsearch@example.com/);
      assert.match(outboundGmail,/To: careers@example.org/);
      assert.match(outboundGmail,/Content-Type: application\/pdf/);
      return Response.json({id:'sent-1',threadId:'thread-123'});
    }
    if(parsedUrl.pathname.endsWith('/threads/thread-123')) return Response.json({messages:gmailReply?[{
      id:'reply-1',internalDate:String(Date.now()),labelIds:['INBOX'],payload:{headers:[{name:'From',value:'Recruiter <careers@example.org>'},{name:'Subject',value:'Interview invitation'},{name:'Authentication-Results',value:'mx.google.com; dmarc=pass header.from=example.org'}]}
    }]:[]});
    throw Error('Unexpected Gmail route');
  }
  assert.equal(parsedUrl.hostname,'mock.invalid');
  const data=JSON.parse(options.body);
  switch(new URL(url).pathname) {
    case '/vacancies': return Response.json({vacancies});
    case '/submit': {
      submitted++;
      payload=data;
      assert.equal(data.applicant.email,'jobsearch@example.com');
      assert(!receipts.has(data.idempotencyKey),'duplicate submission');
      const bytes=Buffer.from(data.cv.base64,'base64');
      assert.equal(createHash('sha256').update(bytes).digest('hex'),data.cv.sha256);
      const receipt={state:'submitted',confirmation:'receipt-'+submitted,cvHash:data.cv.sha256};
      receipts.set(data.idempotencyKey,receipt);
      if(failAfterSend) throw Error('Simulated network timeout after acceptance');
      return Response.json(receipt);
    }
    case '/lookup': return Response.json(receipts.get(data.idempotencyKey) || {state:'absent'});
    case '/outcomes': return Response.json({updates:data.submissions.map(row=>({...row,status:'interview'}))});
    case '/email': mail.set(data.idempotencyKey,data); return Response.json({state:'accepted'});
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
await jsonCall('/api/account',post);
assert.equal((await jsonCall('/api/application-service')).permission,null);
const tinyPdf=Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Size 2 >>\nstartxref\n29\n%%EOF\n');
const {cv}=await jsonCall('/api/cv',{...post,headers:{...user,'content-type':'application/pdf'},body:tinyPdf},201);
const profile={mode:'active',consent:'gradharbour-delegated-v1',cvId:cv.id,revision:0,confirmed:true,tailor:true,apply:true,
  name:'Test Candidate',roles:'QA Analyst',locations:'Dublin',workRight:'Authorized',facts:'Built Python test suites.\nMSc in computing.',
  skills:'Python',experience:'Testing graduate.',sponsorship:'no',authorised:'yes',mail:'each'};
await jsonCall('/api/application-service',{method:'PUT',data:{...profile,apply:false}},422);
await jsonCall('/api/application-service',{method:'PUT',data:profile});
await tick();
assert.equal(submitted,0);
const first=await jsonCall('/api/application-service');
assert(first.work.some(item=>item.cvId && item.reason.includes('mailbox')));
const auth=await jsonCall('/api/application-service/mailbox/connect',post);
const google=new URL(auth.url);
assert.equal(google.origin,'https://accounts.google.com');
assert.equal(google.searchParams.get('code_challenge_method'),'S256');
const callback='/api/application-service/mailbox/callback?code=test-code&state='+google.searchParams.get('state');
assert.equal((await request(callback)).status,303);
assert.match((await request(callback)).headers.get('location'),/mailbox=expired/);
assert.equal((await jsonCall('/api/application-service/mailbox')).mailbox.address,'jobsearch@example.com');
assert(!sql.prepare("SELECT encrypted_token FROM job_mailboxes").get().encrypted_token.includes('refresh-token'));
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE state='matched'");
await tick();
assert.equal(submitted,1);
let result=await jsonCall('/api/application-service');
assert.equal(result.work.length,2);
let successful=result.work.find(row=>row.state==='submitted');
assert.equal(successful.confirmation,'receipt-1');
assert(successful.hasCover);
const downloaded=await request('/api/cv/'+successful.cvId);
assert.equal(downloaded.status,200);
assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),Buffer.from(payload.cv.base64,'base64'));
assert.equal((await request('/api/cv/'+successful.cvId,{headers:owner})).status,404);
assert.equal((await request('/api/application-service/'+successful.id+'/cover')).status,200);
assert.equal((await jsonCall('/api/staff/application-service',{headers:owner})).email.accepted,4);
assert([...mail.values()].some(entry=>entry.subject==='Welcome to GradHarbour'));
assert([...mail.values()].some(entry=>entry.subject.includes('QA Analyst') && entry.body.includes(successful.cvId)));
assert.equal(sql.prepare('SELECT status FROM applications').get().status,'interview');
await tick();
assert.equal(submitted,1);
await jsonCall('/api/application-service',{method:'PUT',data:{mode:'paused',revision:1}});
vacancies=[...vacancies,{...job,requisition:'job-3',url:'https://jobs.example.com/job-3'}];
await tick();
assert.equal(submitted,1);
await jsonCall('/api/application-service',{method:'PUT',data:{...profile,revision:2}});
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
await tick();
assert.equal(submitted,2);
assert(outboundGmail);
let emailed=(await jsonCall('/api/application-service')).work.find(row=>row.deliveryMethod==='gmail');
assert.equal(emailed.state,'emailed');
assert.equal(emailed.confirmation,null);
const deliveredFile=await request('/api/cv/'+emailed.cvId);
const sentPDF=outboundGmail.split('Content-Type: application/pdf')[1].split('\r\n\r\n')[1].split('\r\n--GradHarbour-')[0].replace(/\r\n/g,'');
assert.deepEqual(Buffer.from(await deliveredFile.arrayBuffer()),Buffer.from(sentPDF,'base64'));
gmailReply=true;
sql.exec("UPDATE delegated_work SET next_at='2000-01-01' WHERE delivery_method='gmail'");
await tick();
emailed=(await jsonCall('/api/application-service')).work.find(row=>row.deliveryMethod==='gmail');
assert.equal(emailed.confirmation,'Employer email reply-1');
assert.equal(emailed.applicationStatus,'interview');
assert.match(await (await request('/api/application-service/'+emailed.id+'/interview-prep')).text(),new RegExp(emailed.cvId));
await jsonCall('/api/support',{...post,data:{message:'How many applications have you submitted?'}},201);
assert.match(sql.prepare('SELECT reply FROM support_messages').get().reply,/3 confirmed applications/);
await jsonCall('/api/support',{...post,data:{message:'I need a refund.'}},201);
assert.equal(sql.prepare("SELECT reply FROM support_messages WHERE message='I need a refund.'").get().reply,null);
assert([...mail.values()].some(entry=>entry.to==='candidate@example.com' && entry.subject.startsWith('Recruiter update')));
assert([...mail.values()].some(entry=>entry.to==='gradharbour@gmail.com' && entry.subject.startsWith('GradHarbour interview update')));
await jsonCall('/api/application-service',{method:'PUT',data:{...profile,revision:3,dailyLimit:3}});
vacancies.push({...job,requisition:'daily-cap',url:'https://jobs.example.com/cap'});
await tick();
const capped=(await jsonCall('/api/application-service')).work.find(row=>row.requisition==='daily-cap');
assert.match(capped.reason,/Daily application limit/);
await jsonCall('/api/application-service/feedback/'+capped.id,{...post,data:{value:'already_applied'}});
assert.equal((await jsonCall('/api/application-service')).work.find(row=>row.id===capped.id).feedback,'already_applied');
await jsonCall('/api/staff/application-service/integrations',{...post,headers:owner,data:{integration:'submission',enabled:false}});
assert.equal((await jsonCall('/api/staff/application-service',{headers:owner})).integrations.submission,false);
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
const weekly=[...mail.values()].filter(entry=>entry.subject==='Your GradHarbour weekly update');
assert.equal(weekly.length,1);
assert.match(weekly[0].body,/Confirmed applications: 3/);
await jsonCall('/api/staff/application-service/integrations',{...post,headers:owner,data:{integration:'submission',enabled:true}});
assert.equal((await jsonCall('/api/application-service/mailbox/disconnect',post)).providerRevoked,true);
vacancies.push({...job,requisition:'job-6',url:'https://jobs.example.com/job-6'});
await tick();
assert.equal(submitted,2);
await jsonCall('/api/application-service/deletion',{...post,data:{confirm:true}},202);
assert.equal((await jsonCall('/api/application-service')).permission.mode,'withdrawn');
assert.equal((await request('/api/application-service/export')).status,200);
await jsonCall('/api/staff/application-service/deletion',{...post,data:{candidateId:'candidate'}},403);
assert.deepEqual(await jsonCall('/api/staff/application-service/deletion',{...post,headers:owner,data:{candidateId:'candidate'}}),{removed:true,pendingFiles:0});
assert.equal(files.size,0);
assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM candidates').get().n,0);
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
console.log('Passed: signup, CV upload, consent, deduplication, exact CV, cover, customer isolation, welcome and application email, outcomes, pause, timeout reconciliation, export, deletion, booking and contact queues, Google consent, encrypted token, email application, recruiter replies, interview prep, daily cap, feedback, weekly updates and support.');

