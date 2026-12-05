const JOB_GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly';
const JOB_GMAIL_SEND = 'https://www.googleapis.com/auth/gmail.send';
const JOB_GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const JOB_GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me/';
const JOB_MAIL_SCOPE = [JOB_GMAIL_READ, JOB_GMAIL_SEND].join(' ');
const jobEncoder = new TextEncoder();
const jobDecoder = new TextDecoder();
function jobBase64(bytes) {
  let binary = '';
  for (let offset=0;offset<bytes.length;offset+=8192) binary += String.fromCharCode(...bytes.slice(offset,offset+8192));
  return btoa(binary);
}
function jobBase64Url(bytes) { return jobBase64(bytes).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''); }
function jobUnbase64(value) { return Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),char=>char.charCodeAt(0)); }
function jobMailboxEnabled(env) {
  return Boolean(env.GRADHARBOUR_GOOGLE_CLIENT_ID && env.GRADHARBOUR_GOOGLE_CLIENT_SECRET &&
    typeof env.GRADHARBOUR_JOB_MAILBOX_KEY === 'string' && env.GRADHARBOUR_JOB_MAILBOX_KEY.length >= 32);
}
async function jobMailboxKey(env) {
  const key = await crypto.subtle.digest('SHA-256',jobEncoder.encode(env.GRADHARBOUR_JOB_MAILBOX_KEY));
  return crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);
}
function jobMailboxAad(id,email) { return jobEncoder.encode(JSON.stringify([id,email])); }
async function jobEncrypt(env,id,email,token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:jobMailboxAad(id,email)},await jobMailboxKey(env),jobEncoder.encode(token));
  return jobBase64Url(iv)+'.'+jobBase64Url(new Uint8Array(result));
}
async function jobDecrypt(env,row) {
  const [iv,encrypted] = row.encrypted_token.split('.');
  const result = await crypto.subtle.decrypt({name:'AES-GCM',iv:jobUnbase64(iv),additionalData:jobMailboxAad(row.candidate_id,row.address)},await jobMailboxKey(env),jobUnbase64(encrypted));
  return jobDecoder.decode(result);
}

function jobMailboxRow(db,id) {
  return stmt(db,'SELECT * FROM job_mailboxes WHERE candidate_id=?',id).first();
}
function jobMailboxCallback(origin) { return origin+'/api/application-service/mailbox/callback'; }
function jobMailboxReturn(origin,status) {
  return new Response(null,{status:303,headers:{location:origin+'/dashboard.html?mailbox='+status+'#profile','cache-control':'no-store','referrer-policy':'no-referrer'}});
}
async function jobGoogleJson(url,options={}) {
  const response = await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!response.ok) {
    const error = new Error('Google mailbox request failed');
    error.status = response.status;
    throw error;
  }
  return JSON.parse(jobDecoder.decode(await readBody(response,1024*1024)));
}
function jobOAuthToken(env,values) {
  return jobGoogleJson(JOB_GOOGLE_TOKEN,{method:'POST',body:new URLSearchParams({
    ...values,client_id:env.GRADHARBOUR_GOOGLE_CLIENT_ID,client_secret:env.GRADHARBOUR_GOOGLE_CLIENT_SECRET,
  })});
}
async function jobGoogleRevoke(token) {
  const result = await fetch('https://oauth2.googleapis.com/revoke',{method:'POST',redirect:'error',
    signal:AbortSignal.timeout(12000),body:new URLSearchParams({token})});
  return result.ok;
}
async function jobMailboxRoute(request,env,url,user) {
  const db = env.DB;
  const path = url.pathname;
  if (request.method === 'GET' && path.endsWith('/mailbox')) {
    const row = await jobMailboxRow(db,user.id);
    return json({available:jobMailboxEnabled(env),mailbox:row ? {address:row.address,connected:!row.disconnected_at} : null});
  }
  if (!jobMailboxEnabled(env)) fail(503,'Google mailbox connection is waiting for setup.');
  if (request.method === 'POST' && path.endsWith('/disconnect')) {
    const row = await jobMailboxRow(db,user.id);
    if (!row || row.disconnected_at) return json({disconnected:true});
    await batch(db,[
      stmt(db,"UPDATE job_mailboxes SET disconnected_at=?,encrypted_token='' WHERE candidate_id=?",now(),user.id),
      stmt(db,'DELETE FROM job_mailbox_states WHERE candidate_id=?',user.id),
    ]);
    let revoked=false;
    try { revoked=await jobGoogleRevoke(await jobDecrypt(env,row)); } catch { /* The locally disabled grant cannot be used. */ }
    return json({disconnected:true,providerRevoked:revoked});
  }
  if (await stmt(db,'SELECT candidate_id FROM service_deletion_requests WHERE candidate_id=?',user.id).first()) fail(409,'This account has requested deletion.');
  if (request.method === 'POST' && path.endsWith('/connect')) {
    const existing = await jobMailboxRow(db,user.id);
    if (existing && !existing.disconnected_at) fail(409,'Disconnect the existing job-search mailbox first.');
    const state = jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const verifier = jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const key = await serviceHex(jobEncoder.encode(state));
    const challenge = jobBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256',jobEncoder.encode(verifier))));
    await batch(db,[
      ensureCandidate(db,user),
      stmt(db,'DELETE FROM job_mailbox_states WHERE candidate_id=? OR created_at<?',user.id,serviceFuture(-15)),
      stmt(db,'INSERT INTO job_mailbox_states VALUES (?,?,?,?)',key,user.id,verifier,now()),
    ]);
    const provider = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    provider.search = new URLSearchParams({client_id:env.GRADHARBOUR_GOOGLE_CLIENT_ID,redirect_uri:jobMailboxCallback(url.origin),
      response_type:'code',scope:JOB_MAIL_SCOPE,access_type:'offline',prompt:'consent select_account',state,
      code_challenge_method:'S256',code_challenge:challenge});
    return json({url:provider.href});
  }
  if (request.method === 'GET' && path.endsWith('/callback')) {
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    if (!/^[\w-]{43}$/.test(state) || !code || code.length > 2000) return jobMailboxReturn(url.origin,'unconnected');
    const key = await serviceHex(jobEncoder.encode(state));
    const [claimed] = await batch(db,[stmt(db,'DELETE FROM job_mailbox_states WHERE state_hash=? AND candidate_id=? AND created_at>=? RETURNING verifier',
      key,user.id,serviceFuture(-15))]);
    if (!claimed.results.length) return jobMailboxReturn(url.origin,'expired');
    let grant;
    try {
      grant = await jobOAuthToken(env,{grant_type:'authorization_code',code,code_verifier:claimed.results[0].verifier,redirect_uri:jobMailboxCallback(url.origin)});
      const scopes = String(grant.scope || '').split(' ');
      if (!grant.refresh_token || !grant.access_token || ![JOB_GMAIL_READ,JOB_GMAIL_SEND].every(scope=>scopes.includes(scope))) throw new Error('Insufficient grant');
      const profile = await jobGoogleJson(JOB_GMAIL_API+'profile',{headers:{authorization:'Bearer '+grant.access_token}});
      const address = cleanEmail(profile.emailAddress);
      if (!address || address === user.email || address === cleanEmail(env.GRADHARBOUR_PUBLIC_EMAIL) ||
        address === 'gradharbour@gmail.com' || address === cleanEmail(env.GRADHARBOUR_OWNER_EMAIL)) throw new Error('Dedicated mailbox required');
      const encrypted = await jobEncrypt(env,user.id,address,grant.refresh_token);
      const at = now();
      const [saved] = await batch(db,[stmt(db,"INSERT INTO job_mailboxes(candidate_id,address,encrypted_token,connected_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM service_deletion_requests WHERE candidate_id=?) ON CONFLICT(candidate_id) DO UPDATE SET address=excluded.address,encrypted_token=excluded.encrypted_token,connected_at=excluded.connected_at,disconnected_at=NULL WHERE job_mailboxes.disconnected_at IS NOT NULL RETURNING address",
        user.id,address,encrypted,at,user.id)]);
      if (!saved.results.length) throw new Error('Mailbox connection changed');
      return jobMailboxReturn(url.origin,'connected');
    } catch {
      if (grant?.refresh_token) { try { await jobGoogleRevoke(grant.refresh_token); } catch { /* Consent can also be revoked in Google. */ } }
      return jobMailboxReturn(url.origin,'unconnected');
    }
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
    return {address:row.address,token:token.access_token,connectedAt:row.connected_at};
  } catch (error) {
    if (error.status !== 400 && error.status !== 401) throw error;
    const at = now();
    await batch(env.DB,[
      stmt(env.DB,"UPDATE job_mailboxes SET disconnected_at=?, encrypted_token='' WHERE candidate_id=? AND connected_at=? AND disconnected_at IS NULL",at,candidateId,row.connected_at),
      stmt(env.DB,"INSERT OR IGNORE INTO service_mail(id,candidate_id,kind,next_at) SELECT ?,?,'reconnect',? WHERE EXISTS (SELECT 1 FROM job_mailboxes WHERE candidate_id=? AND connected_at=? AND disconnected_at=?)",'reconnect-'+candidateId+'-'+row.connected_at,candidateId,at,candidateId,row.connected_at,at),
    ]);
    return null;
  }
}

async function jobMailCall(env,candidateId,account,resource,options={}) {
  const current = await jobMailboxRow(env.DB,candidateId);
  if (!current || current.disconnected_at || current.connected_at !== account.connectedAt) throw new Error('Mailbox disconnected');
  return jobGoogleJson(JOB_GMAIL_API+resource,{...options,headers:{...options.headers,authorization:'Bearer '+account.token}});
}

