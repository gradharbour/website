// Email log-in, next to Google. The person types their email and gets a 6-digit code from the company Gmail through an
// Apps Script web app (docs/login-mail.gs, set up in docs/HOSTING.md). The right code signs them in the way Google does:
// the same account_sessions row and cookie, and canonicalUser() opens the customer record that already has this email.
// - Only an HMAC of the code is stored. A code works once, for 10 minutes and 5 tries, and only in the browser that asked
//   for it (__Host-gh_email cookie).
// - Limits: 5 code emails per IP in 15 minutes (the public-form limiter), 3 per email per hour, 8 per email per day, and
//   no new code after 15 wrong tries for that email in a day.
// - Team members (owners and staff roles) log in with Google only.
// - Without GRADHARBOUR_LOGIN_MAIL_URL and GRADHARBOUR_LOGIN_MAIL_KEY the routes answer 404 and /login shows Google only.
const ACCOUNT_EMAIL_START = '/auth/email/start';
const ACCOUNT_EMAIL_FINISH = '/auth/email/finish';
const ACCOUNT_EMAIL_COOKIE = '__Host-gh_email';
const ACCOUNT_EMAIL_MINUTES = 10;
const ACCOUNT_EMAIL_TRIES = 5;
const ACCOUNT_EMAIL_SENDER = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,200}\/exec$/;
const ACCOUNT_EMAIL_TEAM = 'Team members log in with Google.';
const ACCOUNT_EMAIL_EXPIRED = 'This code has expired. Ask for a new one.';

function accountEmailSettings(env,url) {
  const key=env.GRADHARBOUR_LOGIN_MAIL_KEY;
  const sender=env.GRADHARBOUR_LOGIN_MAIL_URL;
  return usesDirectAccountSignIn(env) && accountSignInSettings(env,url) && typeof key==='string' && key.length>=32 &&
    typeof sender==='string' && ACCOUNT_EMAIL_SENDER.test(sender) ? {key,sender} : null;
}

// The log-in page: the email form shows only when email log-in is set up. The team log-in (?area=staff) offers Google only.
function accountLoginPage(html,env,url) {
  const staff=url.searchParams.get('area')==='staff';
  let page=staff || !accountEmailSettings(env,url) ? html.replace(/<!-- email-sign-in -->[\s\S]*?<!-- \/email-sign-in -->/g,'') : html;
  if (staff) {
    page=page.replace(/<!-- customer-only -->[\s\S]*?<!-- \/customer-only -->/g,'')
      .replace('data-login-title>Log in or sign up<','data-login-title>Team log-in<')
      .replace('href="'+ACCOUNT_SIGN_IN+'"','href="'+ACCOUNT_SIGN_IN+'?area=staff"');
  }
  return page;
}

function accountEmailCode() {
  const value=new Uint32Array(1);
  do crypto.getRandomValues(value); while (value[0]>=4294000000);
  return String(value[0]%1000000).padStart(6,'0');
}

async function accountEmailCodeHash(key,token,code) {
  const secret=await crypto.subtle.importKey('raw',jobEncoder.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return jobBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC',secret,jobEncoder.encode('email-login:'+token+':'+code))));
}

function accountEmailSame(left,right) {
  if (typeof left!=='string' || typeof right!=='string' || left.length!==right.length) return false;
  let difference=0;
  for (let index=0;index<left.length;index++) difference|=left.charCodeAt(index)^right.charCodeAt(index);
  return difference===0;
}

async function accountEmailIdentity(env,email) {
  return accountIdentity(env,'email:'+await serviceHex(jobEncoder.encode(email)),email,email);
}

async function accountEmailInput(request) {
  const type=contentType(request);
  if (type==='application/json') return readJson(request,2048);
  if (type==='application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(new TextDecoder().decode(await readBody(request,2048))));
  fail(415,'Send the form from the GradHarbour log-in page.');
}

async function accountEmailSend(settings,email,code) {
  const response=await fetch(settings.sender,{method:'POST',headers:{'content-type':'application/json'},redirect:'follow',
    body:JSON.stringify({key:settings.key,to:email,code,minutes:ACCOUNT_EMAIL_MINUTES}),signal:AbortSignal.timeout(10000)});
  const result=await response.json().catch(()=>null);
  if (!response.ok || result?.ok!==true) throw new Error('sender answered '+response.status+' '+String(result?.error||'').slice(0,40));
}

function accountEmailReply(asJson,body,cookies,location) {
  const response=asJson ? json(body) : accountRedirect(location);
  for (const cookie of cookies) response.headers.append('set-cookie',cookie);
  return response;
}

async function accountEmailStart(request,env,settings,asJson) {
  const data=await accountEmailInput(request);
  await limitPublicForm(request,env.DB,settings.key,'email-login');
  if (data.website) return accountEmailReply(asJson,{sent:true,minutes:ACCOUNT_EMAIL_MINUTES},[],'/login#code');
  const email=cleanEmail(data.email);
  if (!email) fail(422,'Enter a valid email address.');
  const user=await accountEmailIdentity(env,email);
  if (user.isOwner || await operationsRole(env,user)) fail(403,ACCOUNT_EMAIL_TEAM);
  const day=new Date(Date.now()-86400000).toISOString();
  const usage=await stmt(env.DB,'SELECT COUNT(*) AS sent, COALESCE(SUM(created_at>=?),0) AS recent, COALESCE(SUM(tries),0) AS wrong FROM account_email_codes WHERE email=? AND created_at>=?',
    new Date(Date.now()-3600000).toISOString(),email,day).first();
  if (usage.sent>=8 || usage.recent>=3 || usage.wrong>=15) fail(429,'We sent several codes to this email. Check your inbox and spam folder, or try again later.');
  const token=accountRandomToken();
  const code=accountEmailCode();
  const tokenHash=await serviceHex(jobEncoder.encode(token));
  await batch(env.DB,[
    stmt(env.DB,'DELETE FROM account_email_codes WHERE created_at<?',day),
    stmt(env.DB,'INSERT INTO account_email_codes (token_hash,email,code_hash,tries,created_at,expires_at) VALUES (?,?,?,0,?,?)',
      tokenHash,email,await accountEmailCodeHash(settings.key,token,code),now(),serviceFuture(ACCOUNT_EMAIL_MINUTES)),
  ]);
  try {
    await accountEmailSend(settings,email,code);
  } catch (error) {
    await run(stmt(env.DB,'DELETE FROM account_email_codes WHERE token_hash=?',tokenHash));
    console.warn('Log-in code email failed',{reason:error?.name==='TimeoutError' ? 'timeout' : String(error?.message||'error').slice(0,80)});
    fail(503,'We could not send the email just now. Try again, or continue with Google.');
  }
  return accountEmailReply(asJson,{sent:true,email,minutes:ACCOUNT_EMAIL_MINUTES},
    [accountCookie(ACCOUNT_EMAIL_COOKIE,token,ACCOUNT_EMAIL_MINUTES*60)],'/login#code');
}

async function accountEmailFinish(request,env,url,settings,asJson) {
  const data=await accountEmailInput(request);
  const token=accountCookieToken(request,ACCOUNT_EMAIL_COOKIE);
  if (!token) fail(400,ACCOUNT_EMAIL_EXPIRED);
  const tokenHash=await serviceHex(jobEncoder.encode(token));
  const row=await stmt(env.DB,'SELECT email,code_hash,tries FROM account_email_codes WHERE token_hash=? AND expires_at>?',tokenHash,now()).first();
  if (!row || row.tries>=ACCOUNT_EMAIL_TRIES) fail(400,ACCOUNT_EMAIL_EXPIRED);
  const code=String(data.code??'').replace(/\s+/g,'');
  if (!/^\d{6}$/.test(code)) fail(422,'Enter the 6-digit code from the email.');
  if (!accountEmailSame(await accountEmailCodeHash(settings.key,token,code),row.code_hash)) {
    const [counted]=await batch(env.DB,[stmt(env.DB,'UPDATE account_email_codes SET tries=tries+1 WHERE token_hash=? RETURNING tries',tokenHash)]);
    if ((counted.results?.[0]?.tries ?? ACCOUNT_EMAIL_TRIES)>=ACCOUNT_EMAIL_TRIES) fail(429,'Too many wrong codes. Ask for a new one.');
    fail(400,'That code is not right. Check the email and try again.');
  }
  // One use only: of two requests with the right code, only the one that deletes the row signs in.
  const [used]=await batch(env.DB,[stmt(env.DB,'DELETE FROM account_email_codes WHERE token_hash=? AND tries<? AND expires_at>? RETURNING email',
    tokenHash,ACCOUNT_EMAIL_TRIES,now())]);
  if (!used.results?.length) fail(400,ACCOUNT_EMAIL_EXPIRED);
  const user=await accountEmailIdentity(env,row.email);
  if (user.isOwner || await operationsRole(env,user)) fail(403,ACCOUNT_EMAIL_TEAM);
  if (!await accountPilotAccess(env,user)) fail(403,'This account has no access to the private GradHarbour pilot.');
  const session=await accountOpenSession(request,env,user,'email');
  const destination=ACCOUNT_DESTINATIONS.customer;
  return accountEmailReply(asJson,{signedIn:true,redirect:destination},[accountCookie(ACCOUNT_EMAIL_COOKIE,'',0),session],url.origin+destination);
}

// The log-in page sends JSON and asks for JSON. Without JavaScript the forms post normally and get a page back.
async function accountEmailRoute(request,env,url) {
  const asJson=(request.headers.get('Accept')||'').includes('application/json');
  const start=url.pathname===ACCOUNT_EMAIL_START;
  try {
    if (request.method!=='POST') fail(405,'Use the GradHarbour log-in page.');
    checkOrigin(request);
    const settings=accountEmailSettings(env,url);
    if (!settings) fail(404,'Email log-in is not available yet. Continue with Google.');
    return start ? await accountEmailStart(request,env,settings,asJson) : await accountEmailFinish(request,env,url,settings,asJson);
  } catch (error) {
    const known=error instanceof ApiError;
    if (!known) console.error('Email log-in failed:',error?.name || 'Error');
    const status=known ? error.status : 503;
    const message=known ? error.message : 'Email log-in is temporarily unavailable. Try again in a moment, or continue with Google.';
    return asJson ? json({error:message},status) : accountSignInIssue(message,status,start ? '/login' : '/login#code');
  }
}
