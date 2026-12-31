const ACCOUNT_SIGN_IN = '/auth/sign-in';
const ACCOUNT_CALLBACK = '/auth/google/callback';
const ACCOUNT_SIGN_OUT = '/api/auth/sign-out';
const ACCOUNT_STATE_COOKIE = '__Host-gh_login';
const ACCOUNT_SESSION_COOKIE = '__Host-gh_session';
const ACCOUNT_GOOGLE_KEYS = 'https://www.googleapis.com/oauth2/v3/certs';
const ACCOUNT_DESTINATIONS = {customer:'/dashboard',staff:'/staff',app:'/staff/app'}; // the Overview: it says what is new and what is needed next. app: the ApplyJet app of the team
const ACCOUNT_LOGIN_MINUTES = 10;
const ACCOUNT_SESSION_MINUTES = 12 * 60;

// Fails closed (audit item 82): the oai-authenticated-* request headers are trusted only when GRADHARBOUR_ACCOUNT_SIGN_IN
// is exactly 'headers' (local development and the checks). Any other value, or none, uses the site's own sign-in, which
// signs nobody in until Google or email accounts are set up. So a missing or mistyped setting never lets a forged header
// act as the owner, staff or a customer.
function usesDirectAccountSignIn(env) {
  return env.GRADHARBOUR_ACCOUNT_SIGN_IN !== 'headers';
}

function accountSignInSettings(env,url) {
  const client=env.GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_ID;
  const secret=env.GRADHARBOUR_ACCOUNT_LOGIN_CLIENT_SECRET;
  return url.protocol==='https:' && url.origin===env.GRADHARBOUR_ACCOUNT_ORIGIN &&
    typeof client==='string' && client.length>0 && typeof secret==='string' && secret.length>0 ? {client,secret} : null;
}

function accountCookie(name,value,age) {
  return name+'='+value+'; Path=/; Max-Age='+age+'; Secure; HttpOnly; SameSite=Lax';
}

function accountCookieToken(request,name) {
  for (const pair of (request.headers.get('Cookie')||'').split(';')) {
    const [key,value]=pair.trim().split('=');
    if (key===name && /^[\w-]{43}$/.test(value||'')) return value;
  }
  return null;
}

function accountRandomToken() {
  return jobBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function accountRedirect(url,cookies=[]) {
  const headers=new Headers({location:url,'cache-control':'no-store','referrer-policy':'no-referrer'});
  for (const cookie of cookies) headers.append('set-cookie',cookie);
  return new Response(null,{status:303,headers});
}

// The message is always our own text, never anything the visitor sent. retry is where "Try again" leads.
function accountSignInIssue(message,status=503,retry=ACCOUNT_SIGN_IN) {
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>GradHarbour log-in</title>'+PAGE_FADE+'<link rel="stylesheet" href="/portal.css"><main><h1>GradHarbour log-in</h1><p>'+message+'</p><p><a href="'+retry+'">Try signing in again</a></p><p><a href="/">Return to GradHarbour</a></p></main></html>',
    {status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}});
}

async function accountUser(request,env,url) {
  if (!usesDirectAccountSignIn(env)) return getUser(request,env);
  if (!accountSignInSettings(env,url)) return null;
  const token=accountCookieToken(request,ACCOUNT_SESSION_COOKIE);
  if (!token) return null;
  // The session, the customer record of its email and the team role in one statement: they were three calls on every request.
  const session=await stmt(env.DB,`SELECT s.account_id,s.email,s.name,${accountStandingSql('s.email','s.account_id')}
    FROM account_sessions s LEFT JOIN booking_access b ON b.email=s.email WHERE s.token_hash=?1 AND s.expires_at>?2`,
    await serviceHex(jobEncoder.encode(token)),now()).first();
  if (!session) return null;
  const identity=accountStanding.keep(accountIdentity(env,session.account_id,session.email,session.name),session);
  return await accountPilotAccess(env,identity) ? identity : null;
}

// What one statement said about this person: the id of the customer record that has their email, their line in the team list, the order
// they gave the menu of Operations, and the animals the team chose as pictures (only the team is told, worker.mjs). It stays beside the person's object, never in it, because that object is sent to the page. It is as old
// as the request: after a second it counts for nothing and is read again, so a role taken away while a request waits for something slow is
// gone for it too.
const accountStandingSql=(email,id)=>`(SELECT c.id FROM candidates c WHERE c.email=${email} COLLATE NOCASE AND c.id<>${id} LIMIT 1) AS canonicalId,
    b.email IS NOT NULL AS granted,b.enabled,b.role,b.access,(SELECT p.menu FROM staff_people p WHERE p.email=${email}) AS menu,
    (SELECT json_group_object(f.email,f.animal) FROM staff_people f LEFT JOIN booking_access x ON x.email=f.email WHERE f.animal IS NOT NULL AND COALESCE(x.enabled,1)=1) AS animals`;
const accountStanding={
  known:new WeakMap(),
  keep(user,row) { this.known.set(user,{canonicalId:row.canonicalId,grant:row.granted ? {enabled:row.enabled,role:row.role,access:row.access} : null,menu:row.menu,animals:row.animals,at:Date.now()}); return user; },
  move(from,to) { this.known.set(to,this.known.get(from)); return to; },
  async of(env,user) {
    const row=this.known.get(user);
    if (row && Math.abs(Date.now()-row.at)<1000) return row;
    this.keep(user,await stmt(env.DB,`SELECT ${accountStandingSql('?1','?2')} FROM (SELECT 1) LEFT JOIN booking_access b ON b.email=?1`,user.email,user.id).first());
    return this.known.get(user);
  },
};

async function accountPilotAccess(env,identity) {
  if (!controlledPilotMode(env)) return true;
  const pilot=controlledPilot(env);
  return Boolean(pilot && !isRetiredOperator(env,identity.email) &&
    (pilot.candidate===identity.email || identity.isOwner || (await pilotNoticeFounders(env,pilot)).includes(identity.email)));
}

async function accountGoogleIdentity(idToken,client,nonce) {
  if (typeof idToken!=='string' || idToken.length>8192) throw new Error('Google ID token is unavailable');
  const segments=idToken.split('.');
  if (segments.length!==3 || segments.some(segment=>!(/^[\w-]+$/).test(segment))) throw new Error('Invalid Google ID token');
  const [signatureHeader,claimsSegment,signature]=segments;
  const header=JSON.parse(jobDecoder.decode(jobUnbase64(signatureHeader)));
  if (header.alg!=='RS256' || typeof header.kid!=='string' || header.kid.length>120) throw new Error('Invalid Google signing key');
  const keySet=await jobGoogleJson(ACCOUNT_GOOGLE_KEYS);
  const jwk=keySet.keys.find(key=>key.kid===header.kid && key.kty==='RSA' && key.alg==='RS256' && key.use==='sig');
  if (!jwk) throw new Error('Google signing key is not available');
  const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
  const key=await crypto.subtle.importKey('jwk',jwk,algorithm,false,['verify']);
  const valid=await crypto.subtle.verify(algorithm,key,jobUnbase64(signature),jobEncoder.encode(signatureHeader+'.'+claimsSegment));
  if (!valid) throw new Error('Google ID token signature is invalid');
  const claims=JSON.parse(jobDecoder.decode(jobUnbase64(claimsSegment)));
  const second=Math.floor(Date.now()/1000);
  const email=cleanEmail(claims.email);
  const authoritativeEmail=email && (email.endsWith('@gmail.com') || cleanEmail('account@'+claims.hd)?.split('@')[1]===email.split('@')[1]);
  if (!['accounts.google.com','https://accounts.google.com'].includes(claims.iss) ||
    claims.aud!==client || (claims.azp!==undefined && claims.azp!==client) || claims.nonce!==nonce ||
    !Number.isSafeInteger(claims.exp) || claims.exp<=second || !Number.isSafeInteger(claims.iat) ||
    claims.iat>second+60 || claims.iat<second-ACCOUNT_LOGIN_MINUTES*60 || claims.email_verified!==true || !authoritativeEmail ||
    typeof claims.sub!=='string' || !claims.sub || claims.sub.length>255) throw new Error('Google identity could not be verified');
  return {id:'google:'+await serviceHex(jobEncoder.encode(claims.sub)),email,
    name:typeof claims.name==='string' ? claims.name.trim().slice(0,120) || email : email};
}

async function accountStartSignIn(env,url,destination,settings) {
  const state=accountRandomToken();
  const verifier=accountRandomToken();
  const nonce=accountRandomToken();
  await batch(env.DB,[
    stmt(env.DB,'DELETE FROM account_login_attempts WHERE expires_at<=?',now()),
    stmt(env.DB,'INSERT INTO account_login_attempts VALUES (?,?,?,?,?)',await serviceHex(jobEncoder.encode(state)),verifier,nonce,destination,serviceFuture(ACCOUNT_LOGIN_MINUTES)),
  ]);
  const google=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  google.search=new URLSearchParams({client_id:settings.client,redirect_uri:url.origin+ACCOUNT_CALLBACK,
    response_type:'code',scope:'openid email profile',prompt:'select_account',state,nonce,
    code_challenge_method:'S256',code_challenge:jobBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256',jobEncoder.encode(verifier))))});
  return accountRedirect(google.href,[accountCookie(ACCOUNT_STATE_COOKIE,state,ACCOUNT_LOGIN_MINUTES*60)]);
}

async function accountFinishSignIn(request,env,url,settings) {
  const state=url.searchParams.get('state');
  const code=url.searchParams.get('code');
  if (!state || state!==accountCookieToken(request,ACCOUNT_STATE_COOKIE) || !code || code.length>2000)
    return accountSignInIssue('This log-in attempt expired or was cancelled. Start again from GradHarbour.',400);
  const [selection]=await batch(env.DB,[stmt(env.DB,'DELETE FROM account_login_attempts WHERE state_hash=? AND expires_at>? RETURNING verifier,nonce,destination',
    await serviceHex(jobEncoder.encode(state)),now())]);
  const attempt=selection.results[0];
  if (!attempt) return accountSignInIssue('This log-in attempt expired. Start again from GradHarbour.',400);
  let user;
  let phase='token-exchange';
  try {
    const token=await jobGoogleJson(JOB_GOOGLE_TOKEN,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
      grant_type:'authorization_code',code,code_verifier:attempt.verifier,redirect_uri:url.origin+ACCOUNT_CALLBACK,
      client_id:settings.client,client_secret:settings.secret,
    })});
    phase='id-token-verification';
    user=await accountGoogleIdentity(token.id_token,settings.client,attempt.nonce);
  } catch (error) {
    const status=Number.isInteger(error?.status) ? error.status : null;
    const reason=error?.oauthCode || (error?.name==='TimeoutError' ? 'timeout' : null);
    console.warn('Google account sign-in rejected', {phase,status,reason});
    return accountSignInIssue('GradHarbour could not verify this Google log-in. Try again with your Gmail or Google Workspace account.',403);
  }
  if (!await accountPilotAccess(env,accountIdentity(env,user.id,user.email,user.name)))
    return accountSignInIssue('This account cannot use GradHarbour yet. If you think this is a mistake, use the contact form on our website.',403);
  const session=await accountOpenSession(request,env,user,'google');
  return accountRedirect(url.origin+attempt.destination,[accountCookie(ACCOUNT_STATE_COOKIE,'',0),session]);
}

// Google and email accounts end here: a new 12-hour session replaces the browser's old one. Returns the session cookie.
async function accountOpenSession(request,env,user,method) {
  const session=accountRandomToken();
  const previous=accountCookieToken(request,ACCOUNT_SESSION_COOKIE);
  await batch(env.DB,[
    stmt(env.DB,'DELETE FROM account_sessions WHERE expires_at<=? OR token_hash=?',now(),previous ? await serviceHex(jobEncoder.encode(previous)) : ''),
    stmt(env.DB,'INSERT INTO account_sessions VALUES (?,?,?,?,?)',await serviceHex(jobEncoder.encode(session)),user.id,user.email,user.name,serviceFuture(ACCOUNT_SESSION_MINUTES)),
  ]);
  await trackSignIn(env,await canonicalUser(env,accountIdentity(env,user.id,user.email,user.name)),method,'Signed in',request);
  return accountCookie(ACCOUNT_SESSION_COOKIE,session,ACCOUNT_SESSION_MINUTES*60);
}

// Which of the team's two pages a log-in leads to, or null: it is a customer's.
const accountTeamArea=(url)=>['staff','app'].find((area)=>url.searchParams.get('area')===area) || null;
async function accountAuthRoute(request,env,url) {
  if (ACCOUNT_EMAIL_ROUTES.includes(url.pathname)) return accountEmailRoute(request,env,url);
  const destination=ACCOUNT_DESTINATIONS[accountTeamArea(url) || 'customer'];
  if (url.pathname===ACCOUNT_SIGN_OUT) {
    if (request.method!=='POST') fail(405,'Use POST to log out.');
    checkOrigin(request);
    if (!usesDirectAccountSignIn(env)) {
      await trackSignIn(env,await canonicalUser(env,getUser(request,env)),'platform','Signed out',request);
      return accountRedirect('/signout-with-chatgpt?return_to='+encodeURIComponent('/?signed_out=1'));
    }
    const session=accountCookieToken(request,ACCOUNT_SESSION_COOKIE);
    if (session && accountSignInSettings(env,url)) {
      const [ended]=await batch(env.DB,[stmt(env.DB,'DELETE FROM account_sessions WHERE token_hash=? RETURNING account_id,email,name',await serviceHex(jobEncoder.encode(session)))]);
      const row=ended.results?.[0];
      if (row) await trackSignIn(env,await canonicalUser(env,accountIdentity(env,row.account_id,row.email,row.name)),
        row.account_id.startsWith('email:') ? 'email' : 'google','Signed out',request);
    }
    const signedOut=accountRedirect('/?signed_out=1',[accountCookie(ACCOUNT_SESSION_COOKIE,'',0),accountCookie(ACCOUNT_STATE_COOKIE,'',0)]);
    // The browser also drops every cookie and file it keeps for this site. The theme and fit-check answers stay (storage).
    signedOut.headers.set('clear-site-data','"cache", "cookies"');
    return signedOut;
  }
  if (request.method!=='GET') fail(405,'Use GET to log in.');
  if (!usesDirectAccountSignIn(env)) return url.pathname===ACCOUNT_SIGN_IN ?
    accountRedirect('/signin-with-chatgpt?return_to='+encodeURIComponent(destination)) : accountSignInIssue('GradHarbour log-in is waiting for setup.');
  const settings=accountSignInSettings(env,url);
  if (!settings) return accountSignInIssue('GradHarbour log-in is waiting for setup.');
  if (url.pathname===ACCOUNT_SIGN_IN) return accountStartSignIn(env,url,destination,settings);
  return accountFinishSignIn(request,env,url,settings);
}
