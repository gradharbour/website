const JOB_GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';
const JOB_GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const JOB_OAUTH_ERROR_CODES = new Set(['invalid_request','invalid_client','invalid_grant','unauthorized_client','unsupported_grant_type','invalid_scope','redirect_uri_mismatch']);
const JOB_GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me/';
// We ask Google for reading alone. A mailbox that was connected before 25 December 2026 may still send (job_mailboxes.can_send).
const JOB_MAIL_SCOPE = JOB_GMAIL_READ;
const jobEncoder = new TextEncoder();
const jobDecoder = new TextDecoder();
function jobBase64(bytes) {
  let binary = '';
  for (let offset=0;offset<bytes.length;offset+=8192) binary += String.fromCharCode(...bytes.slice(offset,offset+8192));
  return btoa(binary);
}
function jobBase64Url(bytes) { return jobBase64(bytes).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''); }
function jobUnbase64(value) { return Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),char=>char.charCodeAt(0)); }
// A founder sets the two values of Google. The key that seals what Google gives us comes out of the key of the vault (applydesk-vault.mjs); a key of
// its own (GRADHARBOUR_JOB_MAILBOX_KEY) still goes first where one is set.
const JOB_MAILBOX_NOT_SET = 'Google connection is not set up yet';
const jobMailboxOwnKey = (env) => typeof env.GRADHARBOUR_JOB_MAILBOX_KEY === 'string' && env.GRADHARBOUR_JOB_MAILBOX_KEY.length >= 32;
function jobMailboxEnabled(env) {
  return Boolean(env.GRADHARBOUR_GOOGLE_CLIENT_ID && env.GRADHARBOUR_GOOGLE_CLIENT_SECRET && (jobMailboxOwnKey(env) || vaultKeys(env)));
}
// Whether this customer can connect a mailbox: it is set up here and, in a controlled pilot, only for the pilot's own customer.
const jobMailboxPermitted = (env, user) => !controlledPilotMode(env) || controlledPilot(env)?.candidate === user.email;
const jobMailboxOffered = (env, user) => jobMailboxPermitted(env, user) && jobMailboxEnabled(env);
// The first key seals; each of them may open, so a mailbox stays connected when the key of the vault gets a new version.
async function jobMailboxKeys(env) {
  const vault = vaultKeys(env), keys = [];
  if (jobMailboxOwnKey(env)) keys.push(await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',jobEncoder.encode(env.GRADHARBOUR_JOB_MAILBOX_KEY)),'AES-GCM',false,['encrypt','decrypt']));
  for (const one of [vault?.current,vault?.old].filter(Boolean)) {
    const base = await crypto.subtle.importKey('raw',jobEncoder.encode(one.secret),'HKDF',false,['deriveKey']);
    keys.push(await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(32),info:jobEncoder.encode('job-mailbox')},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']));
  }
  return keys;
}
function jobMailboxAad(id,email) { return jobEncoder.encode(JSON.stringify([id,email])); }
async function jobEncrypt(env,id,email,token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:jobMailboxAad(id,email)},(await jobMailboxKeys(env))[0],jobEncoder.encode(token));
  return jobBase64Url(iv)+'.'+jobBase64Url(new Uint8Array(result));
}
async function jobDecrypt(env,row) {
  const [iv,encrypted] = row.encrypted_token.split('.');
  let failed;
  for (const key of await jobMailboxKeys(env)) {
    try { return jobDecoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:jobUnbase64(iv),additionalData:jobMailboxAad(row.candidate_id,row.address)},key,jobUnbase64(encrypted))); }
    catch (error) { failed = error; }
  }
  throw failed || new Error('No key for this mailbox');
}

function jobMailboxRow(db,id) {
  return stmt(db,'SELECT * FROM job_mailboxes WHERE candidate_id=?',id).first();
}
function jobMailboxCallback(origin) { return origin+'/api/application-service/mailbox/callback'; }
function jobMailboxReturn(origin,status) {
  return new Response(null,{status:303,headers:{location:origin+'/dashboard?mailbox='+status+'#mailbox','cache-control':'no-store','referrer-policy':'no-referrer'}});
}
async function jobGoogleJson(url,options={}) {
  // options.meter ({used}): the caller's call counter (the 5-minute tick's budget); one per request, never sent on.
  if ('meter' in options) { if (options.meter) options.meter.used += 1; const {meter,...rest}=options; options=rest; }
  if (options.body instanceof URLSearchParams) {
    options={...options,headers:{'content-type':'application/x-www-form-urlencoded',...options.headers},body:options.body.toString()};
  }
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),12000);
  let response;
  try {
    response=await fetch(url,{...options,redirect:'manual',signal:controller.signal});
  } catch (error) {
    const failure=new Error('Google connection failed',{cause:error});
    const detail=String(error?.message||'');
    failure.oauthCode=controller.signal.aborted ? 'timeout' :
      /redirect/i.test(detail) ? 'transport-redirect' :
      /\bdns\b|\bresolv|enotfound/i.test(detail) ? 'transport-dns' :
      /\btls\b|\bssl\b|certificat/i.test(detail) ? 'transport-tls' :
      /denied|forbidden|blocked|not allowed|restricted/i.test(detail) ? 'transport-policy' :
      /invalid|unsupported|argument|bodyinit/i.test(detail) ? 'transport-request' : 'transport';
    throw failure;
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    const error = new Error('Google mailbox request failed');
    error.status = response.status;
    if (response.status>=300 && response.status<400) {
      const location=response.headers.get('Location');
      if (!location) error.oauthCode='redirect-without-location';
      else if (/^(?:https:\/\/)?(?:accounts\.google\.com|oauth2\.googleapis\.com|www\.googleapis\.com)(?:\/|$)/i.test(location)) error.oauthCode='redirect-to-google';
      else if (location.startsWith('/') && !location.startsWith('//')) error.oauthCode='redirect-relative';
      else error.oauthCode='redirect-to-unexpected-host';
      throw error;
    }
    if (url === JOB_GOOGLE_TOKEN) {
      try {
        const code = JSON.parse(jobDecoder.decode(await readBody(response,4096))).error;
        if (JOB_OAUTH_ERROR_CODES.has(code)) error.oauthCode = code;
      } catch { /* Keep the HTTP status when Google returns a different error format. */ }
    }
    throw error;
  }
  try {
    return JSON.parse(jobDecoder.decode(await readBody(response,1024*1024)));
  } catch (error) {
    const failure=new Error('Google response could not be decoded',{cause:error});
    failure.status=response.status;
    failure.oauthCode='invalid-response';
    throw failure;
  }
}
function jobOAuthToken(env,values) {
  return jobGoogleJson(JOB_GOOGLE_TOKEN,{method:'POST',body:new URLSearchParams({
    ...values,client_id:env.GRADHARBOUR_GOOGLE_CLIENT_ID,client_secret:env.GRADHARBOUR_GOOGLE_CLIENT_SECRET,
  }),meter:env.mailMeter});
}
async function jobGoogleRevoke(token) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(),12000);
  try {
    const result = await fetch('https://oauth2.googleapis.com/revoke',{method:'POST',redirect:'manual',
      headers:{'content-type':'application/x-www-form-urlencoded'},signal:controller.signal,
      body:new URLSearchParams({token}).toString()});
    return result.ok;
  } finally {
    clearTimeout(timeout);
  }
}
// The one Gmail this customer may connect: the address they apply with, or the one of a controlled pilot.
async function jobMailboxExpected(env,id) {
  const row = await customerAddresses(env.DB,id);
  if (!row) return null;
  return {...row,expected:controlledPilot(env)?.mailbox || row.jobsEmail || row.email};
}
// The page of Google that asks. login_hint puts the address we expect in front of the customer.
async function jobMailboxConsent(env,origin,{state,verifier,address}) {
  const provider = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  provider.search = new URLSearchParams({client_id:env.GRADHARBOUR_GOOGLE_CLIENT_ID,redirect_uri:jobMailboxCallback(origin),
    response_type:'code',scope:JOB_MAIL_SCOPE,access_type:'offline',prompt:'consent',login_hint:address,state,code_challenge_method:'S256',
    code_challenge:jobBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256',jobEncoder.encode(verifier))))});
  return provider.href;
}
// What Google answered becomes a mailbox, or nothing: { is, address }. is: 'ok', 'wrong' (another Gmail than the one they apply with), 'unticked' (reading was not allowed),
// 'taken' (the address of another customer, the team or the company), 'ended' (they asked us to delete the account) or 'failed'. What is not kept is given back to Google at once.
async function jobMailboxFinish(env,id,{code,verifier,origin}) {
  const db = env.DB;
  let grant, address = '', is = 'failed';
  try {
    grant = await jobOAuthToken(env,{grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:jobMailboxCallback(origin)});
    if (!String(grant.scope || '').split(' ').includes(JOB_GMAIL_READ)) is = 'unticked';
    else if (grant.refresh_token && grant.access_token) {
      const profile = await jobGoogleJson(JOB_GMAIL_API+'profile',{headers:{authorization:'Bearer '+grant.access_token}});
      address = cleanEmail(profile.emailAddress);
      const row = await jobMailboxExpected(env,id), before = await jobMailboxRow(db,id);
      if (!row || row.deleting) is = 'ended';
      else if (!address || !sameMailbox(address,row.expected)) is = 'wrong';
      else if (address === cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL) || address === COMPANY_EMAIL_DEFAULT || isOwnerEmail(env,address) || await mailboxTaken(env,id,address)) is = 'taken';
      else {
        const encrypted = await jobEncrypt(env,id,address,grant.refresh_token), at = now();
        // Two answers of Google at the same moment: the second one finds a row that is not the one it read, and gives its permission back.
        const writes = [stmt(db,`INSERT INTO job_mailboxes(candidate_id,address,encrypted_token,connected_at,can_send) SELECT ?1,?2,?3,?4,0 WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests WHERE candidate_id=?1)
          ON CONFLICT(candidate_id) DO UPDATE SET address=excluded.address,encrypted_token=excluded.encrypted_token,connected_at=excluded.connected_at,can_send=0,disconnected_at=NULL
          WHERE job_mailboxes.connected_at=?5 AND job_mailboxes.disconnected_at IS ?6 RETURNING address`,id,address,encrypted,at,before?.connected_at || '',before?.disconnected_at || null)];
        // Another mailbox than before: it is read from its own beginning.
        if (before && !sameMailbox(before.address,address)) writes.push(stmt(db,`DELETE FROM automation_state WHERE key IN ('applydesk-mail-cursor:'||?1,'applydesk-mail-pass:'||?1) AND EXISTS (SELECT 1 FROM job_mailboxes WHERE candidate_id=?1 AND connected_at=?2)`,id,at));
        // Google counts a person once. Whoever comes with the Gmail they had before has been counted.
        if (!before || !sameMailbox(before.address,address)) writes.push(connectCount(db,id,at));
        const [saved] = await batch(db,writes);
        if (saved.results.length) is = 'ok';
        // What asked the team for this is done.
        if (is === 'ok') await run(stmt(db,"UPDATE staff_tasks SET status='done', done_at=?2, updated_at=?2 WHERE candidate_id=?1 AND status<>'done' AND (substr(title,1,?4)=?3 OR substr(title,1,?6)=?5)",id,at,APPLYDESK_RECONNECT_TASK,APPLYDESK_RECONNECT_TASK.length,CONNECT_SELF_TASK,CONNECT_SELF_TASK.length));
        if (is === 'ok' && before?.encrypted_token && !before.disconnected_at && !sameMailbox(before.address,address)) {
          try { await jobGoogleRevoke(await jobDecrypt(env,before)); } catch { /* The new mailbox has taken its place here. */ }
        }
      }
    }
  } catch (error) {
    is = is === 'ok' ? is : 'failed';
    // Only a code: 'invalid_client' is a wrong value of ours, 403 is a Gmail API that is not switched on (docs/JOB-MAILBOX.md).
    console.error('Gmail connection failed:',error?.oauthCode || '',error?.status || error?.name || 'Error');
  }
  // Google takes back everything that one account gave us, so a mailbox that is connected and works keeps its permission.
  if (is !== 'ok' && (grant?.refresh_token || grant?.access_token)) {
    try { if (!address || !await mailboxConnected(db,address)) await jobGoogleRevoke(grant.refresh_token || grant.access_token); } catch { /* It can also be taken back in Google. */ }
  }
  return {is,address};
}
async function jobMailboxRoute(request,env,url,user) {
  const db = env.DB;
  const path = url.pathname;
  if (request.method === 'GET' && path.endsWith('/mailbox')) {
    const row = await jobMailboxRow(db,user.id);
    return json({available:jobMailboxOffered(env,user),mailbox:row ? {address:row.address,connected:!row.disconnected_at} : null});
  }
  if (!jobMailboxEnabled(env)) fail(503,JOB_MAILBOX_NOT_SET+'.');
  if (request.method === 'POST' && path.endsWith('/disconnect')) {
    const row = await jobMailboxRow(db,user.id);
    if (!row || row.disconnected_at) return json({disconnected:true});
    await batch(db,[
      stmt(db,"UPDATE job_mailboxes SET disconnected_at=?,encrypted_token='' WHERE candidate_id=?",now(),user.id),
      stmt(db,'DELETE FROM job_mailbox_states WHERE candidate_id=?',user.id),
      stmt(db,"INSERT INTO automation_state(key,value,updated_at) VALUES ('mailbox-ended:'||?1,?2||' customer',?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",user.id,row.connected_at,now()),
    ]);
    let revoked=false;
    try { revoked=await jobGoogleRevoke(await jobDecrypt(env,row)); } catch { /* The locally disabled grant cannot be used. */ }
    return json({disconnected:true,providerRevoked:revoked});
  }
  if (await stmt(db,'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id=?',user.id).first()) fail(409,'This account has requested deletion.');
  if (!jobMailboxPermitted(env,user)) fail(403,'Mailbox connection is only available to the approved pilot customer.');
  if (request.method === 'POST' && path.endsWith('/connect')) {
    const existing = await jobMailboxRow(db,user.id);
    if (existing && !existing.disconnected_at) fail(409,'Disconnect the existing job-search mailbox first.');
    const state = jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const verifier = jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const key = await serviceHex(jobEncoder.encode(state));
    await batch(db,[
      ensureCandidate(db,user),
      stmt(db,'DELETE FROM job_mailbox_states WHERE candidate_id=? OR created_at<?',user.id,serviceFuture(-15)),
      stmt(db,'INSERT INTO job_mailbox_states VALUES (?,?,?,?)',key,user.id,verifier,now()),
    ]);
    return json({url:await jobMailboxConsent(env,url.origin,{state,verifier,address:(await jobMailboxExpected(env,user.id)).expected})});
  }
  if (request.method === 'GET' && path.endsWith('/callback')) {
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    if (!/^[\w-]{43}$/.test(state) || !code || code.length > 2000) return jobMailboxReturn(url.origin,'unconnected');
    const key = await serviceHex(jobEncoder.encode(state));
    const [claimed] = await batch(db,[stmt(db,'DELETE FROM job_mailbox_states WHERE state_hash=? AND candidate_id=? AND created_at>=? RETURNING verifier',
      key,user.id,serviceFuture(-15))]);
    if (!claimed.results.length) return jobMailboxReturn(url.origin,'expired');
    const result = await jobMailboxFinish(env,user.id,{code,verifier:claimed.results[0].verifier,origin:url.origin});
    return jobMailboxReturn(url.origin,{ok:'connected',failed:'unconnected'}[result.is] || result.is);
  }
  fail(405,'This mailbox action is unavailable.');
}

async function jobMailboxAccess(env,candidateId) {
  if (!jobMailboxEnabled(env)) return null;
  const row = await jobMailboxRow(env.DB,candidateId);
  if (!row || row.disconnected_at) return null;
  try {
    const token = await jobOAuthToken(env,{grant_type:'refresh_token',refresh_token:await jobDecrypt(env,row)});
    if (!token.access_token) throw new Error('No mailbox access');
    return {address:row.address,token:token.access_token,connectedAt:row.connected_at,canSend:Boolean(row.can_send)};
  } catch (error) {
    // Only what Google says about this one permission ends it. When our own two values are wrong, it says so in the same way about every mailbox, and none may be lost by that.
    if (error.oauthCode !== 'invalid_grant') throw error;
    const db = env.DB, at = now(), mail = 'reconnect-'+candidateId+'-'+row.connected_at;
    const [stopped] = await batch(db,[stmt(db,"UPDATE job_mailboxes SET disconnected_at=?, encrypted_token='' WHERE candidate_id=? AND connected_at=? AND disconnected_at IS NULL RETURNING candidate_id",at,candidateId,row.connected_at)]);
    if (!stopped.results.length) return null;
    // One email with a new link, and one task for the lead, however often this is asked.
    await batch(db,[...await connectWrites(env,candidateId,{kind:'reconnect',mail,by:'system',at}),
      stmt(db,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at) VALUES (?,?,'reconnect',?)",mail,candidateId,at)]);
    try {
      const who = await stmt(db,`SELECT ${CUSTOMER_NAME} AS name FROM candidates c ${CUSTOMER_NAME_JOINS} WHERE c.id=?`,candidateId).first();
      await applydeskReconnectTask(env,db,at,{candidateId,disconnectedAt:at,customer:who?.name || 'A customer'});
    } catch (failure) { console.error('Reconnect task failed:',failure?.name || 'Error'); }
    return null;
  }
}

async function jobMailCall(env,candidateId,account,resource,options={},application=null) {
  if (resource==='messages/send' && controlledPilotMode(env)) {
    const pilot=controlledPilot(env);
    if (!application || !controlledSendAllowed(env,pilot,application.customer,application.job,account)) {
      throw new Error('Gmail sending is limited to the approved pilot inbox');
    }
  }
  const current = await jobMailboxRow(env.DB,candidateId);
  if (!current || current.disconnected_at || current.connected_at !== account.connectedAt) throw new Error('Mailbox disconnected');
  if (resource==='messages/send' && !current.can_send) throw new Error('This mailbox is connected for reading only');
  return jobGoogleJson(JOB_GMAIL_API+resource,{...options,headers:{...options.headers,authorization:'Bearer '+account.token},meter:env.mailMeter});
}

