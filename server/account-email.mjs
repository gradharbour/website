// Email accounts next to Google. A person creates an account with their name, email and a password, confirms the email
// with a 6-digit code, and then signs in with the email and password. "Forgot password?" sets a new password the same
// way. Codes come from GradHarbour <noreply@ the site's domain> through Resend when GRADHARBOUR_RESEND_KEY is set (Deepak,
// 9 Dec 2026: not from the company Gmail, until the company mail service is bought). When Resend refuses a code (100 a
// day on its free plan) or is not set, the company Gmail sends it through an Apps Script web app (docs/login-mail.gs, set
// up in docs/HOSTING.md), so nobody is locked out.
// Signing in opens the same account_sessions row and cookie as Google, and canonicalUser() opens the customer record that
// already has this email, so one email is one account whichever way the person signs in.
// - Passwords: at least 8 characters with a letter and a number (Deepak, 7 Dec 2026: a medium rule, no strength meter).
//   Only a salted PBKDF2-SHA256 hash is kept, sealed with HMAC-SHA256 under GRADHARBOUR_PASSWORD_KEY, a secret that is
//   never in the database, so a copy of the database alone is no use for guessing passwords. The stored text names its
//   round count, so the count can rise later: a sign-in rehashes an older hash. 20,000 rounds keep a sign-in inside the
//   Workers free plan's 10 ms of CPU; the sealing key does the rest.
// - Codes: only an HMAC of the code is stored. A code works once, for 10 minutes and 5 tries, and only in the browser that
//   asked for it (__Host-gh_email cookie). The new password waits on the code row, already hashed, until the code is right.
// - Create account with an email that already has an account says so and sends no code: the person logs in or resets the
//   password instead (Deepak, 9 Dec 2026). Known trade-off: anyone can learn whether one email has an account. The answer
//   is the same for email and Google accounts, and the 5-a-quarter-hour IP limit (IPv6 counted per /64) slows bulk checks.
//   Forgot password still gives the same answer for any email, and its code sets the new password (or makes the account):
//   owning the inbox is the proof.
// - Limits: 5 code emails per IP in 15 minutes, 3 per email per hour, 8 per email per day, and no new code after 15 wrong
//   tries for that email in a day. 20 sign-ins per IP in 15 minutes, and a 15-minute pause after 5 wrong passwords in a
//   row for one email. Wrong passwords are counted for any email typed, whether or not it has an account.
// - Team members (owners and staff roles) log in with Google only.
// - Without GRADHARBOUR_LOGIN_MAIL_URL, GRADHARBOUR_LOGIN_MAIL_KEY and GRADHARBOUR_PASSWORD_KEY (a different secret) the
//   routes answer 404 and /login shows Google only.
const ACCOUNT_EMAIL_CREATE = '/auth/email/create';
const ACCOUNT_EMAIL_RESET = '/auth/email/reset';
const ACCOUNT_EMAIL_FINISH = '/auth/email/finish';
const ACCOUNT_PASSWORD_SIGN_IN = '/auth/email/sign-in';
const ACCOUNT_EMAIL_ROUTES = [ACCOUNT_EMAIL_CREATE, ACCOUNT_EMAIL_RESET, ACCOUNT_EMAIL_FINISH, ACCOUNT_PASSWORD_SIGN_IN];
const ACCOUNT_EMAIL_COOKIE = '__Host-gh_email';
const ACCOUNT_EMAIL_MINUTES = 10;
const ACCOUNT_EMAIL_TRIES = 5;
const ACCOUNT_EMAIL_SENDER = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,200}\/exec$/;
const ACCOUNT_EMAIL_RESEND = 'https://api.resend.com/emails';
const ACCOUNT_EMAIL_RESEND_KEY = /^re_\w{20,200}$/;
const ACCOUNT_EMAIL_TEAM = 'Team members log in with Google.';
const ACCOUNT_EMAIL_EXPIRED = 'This code has expired. Ask for a new one.';
const ACCOUNT_PASSWORD_ROUNDS = 20000;
const ACCOUNT_PASSWORD_RULE = 'Use at least 8 characters, with a letter and a number.';
const ACCOUNT_PASSWORD_WRONG = 'Email or password is not right.';
const ACCOUNT_PASSWORD_PAUSE = 'Too many wrong passwords. Wait 15 minutes, or reset your password.';
const ACCOUNT_PASSWORD_PAUSE_AFTER = 5;
const ACCOUNT_PASSWORD_PAUSE_MINUTES = 15;
const ACCOUNT_PILOT_CLOSED = 'This account cannot use GradHarbour yet. If you think this is a mistake, use the contact form on our website.';
const ACCOUNT_EMAIL_TAKEN = 'This email already has a GradHarbour account. Log in, or reset your password.';

function accountEmailSettings(env,url) {
  const key=env.GRADHARBOUR_LOGIN_MAIL_KEY;
  const sender=env.GRADHARBOUR_LOGIN_MAIL_URL;
  const passwordKey=env.GRADHARBOUR_PASSWORD_KEY;
  const resendKey=typeof env.GRADHARBOUR_RESEND_KEY==='string' && ACCOUNT_EMAIL_RESEND_KEY.test(env.GRADHARBOUR_RESEND_KEY) ?
    env.GRADHARBOUR_RESEND_KEY : null;
  return usesDirectAccountSignIn(env) && accountSignInSettings(env,url) && typeof key==='string' && key.length>=32 &&
    typeof sender==='string' && ACCOUNT_EMAIL_SENDER.test(sender) &&
    typeof passwordKey==='string' && passwordKey.length>=32 && passwordKey!==key ?
    {key,sender,passwordKey,resendKey,from:'GradHarbour <noreply@'+url.hostname.replace(/^www\./,'')+'>'} : null;
}

// The log-in page. With email accounts set up, customers get the Log in / Create account switch, the email forms and the
// code step, the page opens on "Welcome back", and under the Google button "New here? Google creates your account".
// Until then they get "Log in" and Google with "Your first log-in creates your account". The team log-in
// (?area=staff, or ?area=app for the ApplyJet app) offers Google only.
function accountLoginPage(html,env,url) {
  const staff=accountTeamArea(url);
  const email=!staff && Boolean(accountEmailSettings(env,url));
  let page=email ? html.replace(/<!-- google-only -->[\s\S]*?<!-- \/google-only -->/g,'')
      .replace('data-login-title>Log in<','data-login-title>Welcome back<')
    : html.replace(/<!-- email-sign-in -->[\s\S]*?<!-- \/email-sign-in -->/g,'');
  if (staff) {
    page=page.replace(/<!-- customer-only -->[\s\S]*?<!-- \/customer-only -->/g,'')
      .replace('data-login-title>Log in<','data-login-title>Team log-in<')
      .replace('href="'+ACCOUNT_SIGN_IN+'"','href="'+ACCOUNT_SIGN_IN+'?area='+staff+'"');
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

async function accountEmailIdentity(env,email,name) {
  return accountIdentity(env,'email:'+await serviceHex(jobEncoder.encode(email)),email,name||email);
}

async function accountEmailInput(request) {
  const type=contentType(request);
  if (type==='application/json') return readJson(request,4096);
  if (type==='application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(new TextDecoder().decode(await readBody(request,4096))));
  fail(415,'Send the form from the GradHarbour log-in page.');
}

// The account name: what the person typed, on one line, at most 80 characters.
function accountNameInput(value) {
  const name=typeof value==='string' ? value.replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim() : '';
  if (!name) fail(422,'Enter your name.');
  if (name.length>80) fail(422,'Use a shorter name (80 characters at most).');
  return name;
}

function accountPasswordInput(value) {
  const password=typeof value==='string' ? value : '';
  if (password.length>200) fail(422,'Use a shorter password (200 characters at most).');
  if (password.length<8 || !/\p{L}/u.test(password) || !/\d/.test(password)) fail(422,ACCOUNT_PASSWORD_RULE);
  return password;
}

// PBKDF2-SHA256 over the password (NFKC, so the same password typed on another keyboard still matches), then an HMAC under
// the password key. Returns the sealed hash as base64url.
async function accountPasswordSeal(passwordKey,password,salt,rounds) {
  const material=await crypto.subtle.importKey('raw',jobEncoder.encode(password.normalize('NFKC')),'PBKDF2',false,['deriveBits']);
  const derived=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:rounds},material,256);
  const key=await crypto.subtle.importKey('raw',jobEncoder.encode(passwordKey),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return jobBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC',key,derived)));
}

async function accountPasswordHash(passwordKey,password) {
  const salt=crypto.getRandomValues(new Uint8Array(16));
  return 'pbkdf2-sha256$'+ACCOUNT_PASSWORD_ROUNDS+'$'+jobBase64Url(salt)+'$'+await accountPasswordSeal(passwordKey,password,salt,ACCOUNT_PASSWORD_ROUNDS);
}

// Checks a password against the stored text. Without a usable stored hash it does the same work and answers no, so the
// time taken does not show whether the email has an account. stale: right, but hashed with fewer rounds than today's.
async function accountPasswordCheck(passwordKey,password,stored) {
  const [scheme,count,salt,sealed]=String(stored||'').split('$');
  const rounds=Number(count);
  const known=scheme==='pbkdf2-sha256' && /^[\w-]{22}$/.test(salt||'') && /^[\w-]{43}$/.test(sealed||'') &&
    Number.isSafeInteger(rounds) && rounds>=1000 && rounds<=1000000;
  const check=await accountPasswordSeal(passwordKey,password,known ? jobUnbase64(salt) : new Uint8Array(16),known ? rounds : ACCOUNT_PASSWORD_ROUNDS);
  const matches=known && accountEmailSame(check,sealed);
  return {matches,stale:matches && rounds<ACCOUNT_PASSWORD_ROUNDS};
}

// The code email. The same words as docs/login-mail.gs, so both senders send the same email.
function accountEmailMessage(code,purpose) {
  const ask=purpose==='reset' ? 'Enter this code on the GradHarbour page to set your new password:' :
    'Enter this code on the GradHarbour page to confirm your email:';
  const note='It works for '+ACCOUNT_EMAIL_MINUTES+' minutes. '+(purpose==='reset' ?
    'If you did not ask for a new password, you can ignore this email. Your password stays the same.' :
    'If you did not ask for it, you can ignore this email. Nothing changes until the code is used.');
  return {subject:code+' is your GradHarbour code',text:ask+' '+code+'\n\n'+note+'\n\nThe GradHarbour team',
    html:'<p>'+ask+'</p><h2>'+code+'</h2><p>'+note+
      '</p><p>The GradHarbour team</p>'};
}

// Resend first, from noreply@ the site's domain; the company Gmail when Resend is not set or refuses. The log line names
// the reason only, never the address or the code. Workers fetch takes only redirect 'follow' or 'manual' ('error' throws
// before anything is sent), so a redirect comes back as a 3xx answer here and counts as a refusal.
async function accountEmailSend(settings,email,code,purpose,db=null) {
  if (settings.resendKey) {
    try {
      const response=await fetch(ACCOUNT_EMAIL_RESEND,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(6000),
        headers:{authorization:'Bearer '+settings.resendKey,'content-type':'application/json','user-agent':'gradharbour-site'},
        body:JSON.stringify({from:settings.from,to:[email],...accountEmailMessage(code,purpose)})});
      if (response.ok) return 'resend';
      const result=await response.json().catch(()=>null);
      throw new Error('resend answered '+response.status+' '+String(result?.name||'').slice(0,40));
    } catch (error) {
      console.warn('Resend did not take a code email; the company Gmail sends it',
        {reason:error?.name==='TimeoutError' ? 'timeout' : String(error?.message||'error').slice(0,80)});
      // Counted for Operations (Messages, "not emailed"), so a Resend problem is seen before the Gmail fallback runs out.
      if (db) await crmCountHeld(db,'code_mail_resend_failed');
    }
  }
  const response=await fetch(settings.sender,{method:'POST',headers:{'content-type':'application/json'},redirect:'follow',
    body:JSON.stringify({key:settings.key,to:email,code,minutes:ACCOUNT_EMAIL_MINUTES,purpose}),signal:AbortSignal.timeout(8000)});
  const result=await response.json().catch(()=>null);
  if (!response.ok || result?.ok!==true) throw new Error('sender answered '+response.status+' '+String(result?.error||'').slice(0,40));
  return 'gmail';
}

function accountEmailReply(asJson,body,cookies,location) {
  const response=asJson ? json(body) : accountRedirect(location);
  for (const cookie of cookies) response.headers.append('set-cookie',cookie);
  return response;
}

// Team members (also people who join the team after making an account) use Google; the private pilot lets in only
// invited people.
async function accountTeamOrClosed(env,user) {
  if (user.isOwner || await operationsRole(env,user)) fail(403,ACCOUNT_EMAIL_TEAM);
  if (!await accountPilotAccess(env,user)) fail(403,ACCOUNT_PILOT_CLOSED);
}

// Whether the email already has an account: an email account, or a customer record (made at a Google sign-in or by the
// team). One answer for both, so it does not show how the person signs in.
async function accountEmailTaken(env,email) {
  const row=await stmt(env.DB,'SELECT EXISTS(SELECT 1 FROM account_passwords WHERE email=?) OR EXISTS(SELECT 1 FROM candidates WHERE email=? COLLATE NOCASE) AS taken',
    email,email).first();
  return Boolean(row?.taken);
}

// Create account (purpose 'create') and Forgot password ('reset'): check the details, keep the new password hashed on a
// code row, and email the code.
async function accountEmailStart(request,env,settings,purpose,asJson) {
  const data=await accountEmailInput(request);
  await limitPublicForm(request,env.DB,settings.key,'email-code');
  if (data.website) return accountEmailReply(asJson,{sent:true,minutes:ACCOUNT_EMAIL_MINUTES},[],'/login#code');
  const name=purpose==='create' ? accountNameInput(data.name) : null;
  const email=cleanEmail(data.email);
  if (!email) fail(422,'Enter a valid email address.');
  const password=accountPasswordInput(data.password);
  const user=await accountEmailIdentity(env,email);
  if (user.isOwner || await operationsRole(env,user)) fail(403,ACCOUNT_EMAIL_TEAM);
  if (purpose==='create' && await accountEmailTaken(env,email)) throw Object.assign(new ApiError(409,ACCOUNT_EMAIL_TAKEN),{taken:true});
  const day=new Date(Date.now()-86400000).toISOString();
  const usage=await stmt(env.DB,'SELECT COUNT(*) AS sent, COALESCE(SUM(created_at>=?),0) AS recent, COALESCE(SUM(tries),0) AS wrong FROM account_email_codes WHERE email=? AND created_at>=?',
    new Date(Date.now()-3600000).toISOString(),email,day).first();
  if (usage.sent>=8 || usage.recent>=3 || usage.wrong>=15) fail(429,'We sent several codes to this email. Check your inbox and spam folder, or try again later.');
  const token=accountRandomToken();
  const code=accountEmailCode();
  const tokenHash=await serviceHex(jobEncoder.encode(token));
  const asked=Date.now();
  await batch(env.DB,[
    stmt(env.DB,'DELETE FROM account_email_codes WHERE created_at<?',day),
    stmt(env.DB,'INSERT INTO account_email_codes (token_hash,email,code_hash,tries,created_at,expires_at,purpose,name,password_hash) VALUES (?,?,?,0,?,?,?,?,?)',
      tokenHash,email,await accountEmailCodeHash(settings.key,token,code),new Date(asked).toISOString(),
      new Date(asked+ACCOUNT_EMAIL_MINUTES*60000).toISOString(),purpose,name,await accountPasswordHash(settings.passwordKey,password)),
  ]);
  try {
    await accountEmailSend(settings,email,code,purpose,env.DB);
  } catch (error) {
    await run(stmt(env.DB,'DELETE FROM account_email_codes WHERE token_hash=?',tokenHash));
    console.warn('Account code email failed',{reason:error?.name==='TimeoutError' ? 'timeout' : String(error?.message||'error').slice(0,80)});
    fail(503,'We could not send the email just now. Try again, or continue with Google.');
  }
  // On the person's file: a reset code sent for an existing account. A code for a new account waits until the account
  // exists ("Account created with email and password"), so an email typed by someone who never finishes is not kept.
  if (purpose==='reset' && await accountEmailTaken(env,email)) await trackAccountEvent(env,request,email,'Password reset code emailed');
  return accountEmailReply(asJson,{sent:true,email,minutes:ACCOUNT_EMAIL_MINUTES},
    [accountCookie(ACCOUNT_EMAIL_COOKIE,token,ACCOUNT_EMAIL_MINUTES*60)],'/login#code');
}

// The code step. The right code saves the password (a new account, or a new password for the account with this email),
// ends that account's other email sessions and signs this browser in.
async function accountEmailFinish(request,env,url,settings,asJson) {
  const data=await accountEmailInput(request);
  const token=accountCookieToken(request,ACCOUNT_EMAIL_COOKIE);
  if (!token) fail(400,ACCOUNT_EMAIL_EXPIRED);
  const tokenHash=await serviceHex(jobEncoder.encode(token));
  const row=await stmt(env.DB,'SELECT email,code_hash,tries,purpose FROM account_email_codes WHERE token_hash=? AND expires_at>?',tokenHash,now()).first();
  if (!row || row.tries>=ACCOUNT_EMAIL_TRIES) fail(400,ACCOUNT_EMAIL_EXPIRED);
  const code=String(data.code??'').replace(/\s+/g,'');
  if (!/^\d{6}$/.test(code)) fail(422,'Enter the 6-digit code from the email.');
  if (!accountEmailSame(await accountEmailCodeHash(settings.key,token,code),row.code_hash)) {
    const [counted]=await batch(env.DB,[stmt(env.DB,'UPDATE account_email_codes SET tries=tries+1 WHERE token_hash=? RETURNING tries',tokenHash)]);
    if ((counted.results?.[0]?.tries ?? ACCOUNT_EMAIL_TRIES)>=ACCOUNT_EMAIL_TRIES) {
      if (await accountEmailTaken(env,row.email)) {
        await trackAccountEvent(env,request,row.email,'Emailed code locked after wrong tries',{details:{purpose:row.purpose==='reset' ? 'reset' : 'create',tries:ACCOUNT_EMAIL_TRIES}});
      }
      fail(429,'Too many wrong codes. Ask for a new one.');
    }
    fail(400,'That code is not right. Check the email and try again.');
  }
  // One use only: of two requests with the right code, only the one that deletes the row goes on.
  const [used]=await batch(env.DB,[stmt(env.DB,'DELETE FROM account_email_codes WHERE token_hash=? AND tries<? AND expires_at>? RETURNING email,name,password_hash,purpose',
    tokenHash,ACCOUNT_EMAIL_TRIES,now())]);
  const pending=used.results?.[0];
  if (!pending?.password_hash) fail(400,ACCOUNT_EMAIL_EXPIRED);
  const user=await accountEmailIdentity(env,pending.email);
  await accountTeamOrClosed(env,user);
  const at=now();
  const hadPassword=await stmt(env.DB,'SELECT 1 AS found FROM account_passwords WHERE email=?',pending.email).first();
  const [saved,,ended]=await batch(env.DB,[
    stmt(env.DB,`INSERT INTO account_passwords (email,name,password_hash,created_at,updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(email) DO UPDATE SET name=COALESCE(excluded.name,account_passwords.name),password_hash=excluded.password_hash,updated_at=excluded.updated_at
      RETURNING name`,pending.email,pending.name,pending.password_hash,at,at),
    stmt(env.DB,'DELETE FROM account_password_failures WHERE email=?',pending.email),
    stmt(env.DB,'DELETE FROM account_sessions WHERE account_id=? RETURNING expires_at',user.id),
  ]);
  // On the person's file before the sign-in row: a new account, or a password changed (or added to a Google account)
  // with the emailed code, with how many other email sign-ins that ended.
  await trackAccountEvent(env,request,pending.email,pending.purpose!=='reset' ? 'Account created with email and password'
    : hadPassword ? 'Password changed with emailed code' : 'Password added with emailed code',
  {signedIn:true,details:pending.purpose==='reset' ? {signedOutSessions:ended.results?.length||0} : null});
  const session=await accountOpenSession(request,env,{...user,name:saved.results?.[0]?.name||pending.email},'email');
  const destination=ACCOUNT_DESTINATIONS.customer;
  return accountEmailReply(asJson,{signedIn:true,redirect:destination},[accountCookie(ACCOUNT_EMAIL_COOKIE,'',0),session],url.origin+destination);
}

// Sign in with the email and password.
async function accountPasswordSignIn(request,env,url,settings,asJson) {
  const data=await accountEmailInput(request);
  await limitPublicForm(request,env.DB,settings.key,'password-sign-in',20);
  const email=cleanEmail(data.email);
  if (!email) fail(422,'Enter a valid email address.');
  const password=typeof data.password==='string' ? data.password : '';
  if (!password) fail(422,'Enter your password.');
  const at=now();
  const pause=await stmt(env.DB,'SELECT paused_until FROM account_password_failures WHERE email=?',email).first();
  if (pause?.paused_until && pause.paused_until>at) fail(429,ACCOUNT_PASSWORD_PAUSE);
  const account=await stmt(env.DB,'SELECT name,password_hash FROM account_passwords WHERE email=?',email).first();
  const check=await accountPasswordCheck(settings.passwordKey,password.slice(0,200),password.length<=200 ? account?.password_hash : null);
  if (!check.matches) {
    const [,counted]=await batch(env.DB,[
      stmt(env.DB,'DELETE FROM account_password_failures WHERE updated_at<?',new Date(Date.now()-86400000).toISOString()),
      stmt(env.DB,`INSERT INTO account_password_failures (email,failures,paused_until,updated_at) VALUES (?,1,NULL,?)
        ON CONFLICT(email) DO UPDATE SET
          failures=CASE WHEN account_password_failures.failures+1>=? THEN 0 ELSE account_password_failures.failures+1 END,
          paused_until=CASE WHEN account_password_failures.failures+1>=? THEN ? ELSE account_password_failures.paused_until END,
          updated_at=excluded.updated_at
        RETURNING paused_until`,email,at,ACCOUNT_PASSWORD_PAUSE_AFTER,ACCOUNT_PASSWORD_PAUSE_AFTER,serviceFuture(ACCOUNT_PASSWORD_PAUSE_MINUTES)),
    ]);
    const until=counted.results?.[0]?.paused_until;
    // Only an existing account's file gets the wrong password (whether an email has an account already shows at Create
    // account); an email with no account is not kept.
    if (account) {
      await trackAccountEvent(env,request,email,'Wrong password entered');
      if (until && until>at) await trackAccountEvent(env,request,email,'Sign-in paused after wrong passwords',{details:{minutes:ACCOUNT_PASSWORD_PAUSE_MINUTES}});
    }
    if (until && until>at) fail(429,ACCOUNT_PASSWORD_PAUSE);
    fail(401,ACCOUNT_PASSWORD_WRONG);
  }
  const user=await accountEmailIdentity(env,email,account.name);
  await accountTeamOrClosed(env,user);
  const done=[stmt(env.DB,'DELETE FROM account_password_failures WHERE email=?',email)];
  if (check.stale) {
    done.push(stmt(env.DB,'UPDATE account_passwords SET password_hash=?,updated_at=? WHERE email=? AND password_hash=?',
      await accountPasswordHash(settings.passwordKey,password),at,email,account.password_hash));
  }
  await batch(env.DB,done);
  const session=await accountOpenSession(request,env,user,'password');
  const destination=ACCOUNT_DESTINATIONS.customer;
  return accountEmailReply(asJson,{signedIn:true,redirect:destination},[session],url.origin+destination);
}

// The log-in page sends JSON and asks for JSON. Without JavaScript the forms post normally and get a page back, whose
// "Try again" link opens the same step.
async function accountEmailRoute(request,env,url) {
  const asJson=(request.headers.get('Accept')||'').includes('application/json');
  const retry={[ACCOUNT_EMAIL_CREATE]:'/login#create',[ACCOUNT_EMAIL_RESET]:'/login#forgot',[ACCOUNT_EMAIL_FINISH]:'/login#code'}[url.pathname]||'/login';
  try {
    if (request.method!=='POST') fail(405,'Use the GradHarbour log-in page.');
    checkOrigin(request);
    const settings=accountEmailSettings(env,url);
    if (!settings) fail(404,'Email accounts are not available yet. Continue with Google.');
    if (url.pathname===ACCOUNT_PASSWORD_SIGN_IN) return await accountPasswordSignIn(request,env,url,settings,asJson);
    if (url.pathname===ACCOUNT_EMAIL_FINISH) return await accountEmailFinish(request,env,url,settings,asJson);
    return await accountEmailStart(request,env,settings,url.pathname===ACCOUNT_EMAIL_RESET ? 'reset' : 'create',asJson);
  } catch (error) {
    const known=error instanceof ApiError;
    if (!known) console.error('Email account step failed:',error?.name || 'Error');
    const status=known ? error.status : 503;
    const message=known ? error.message : 'Email log-in is temporarily unavailable. Try again in a moment, or continue with Google.';
    // An email that already has an account: the page offers Log in and Reset password.
    if (known && error.taken) return asJson ? json({error:message,taken:true},status) : accountSignInIssue(message,status,'/login');
    return asJson ? json({error:message},status) : accountSignInIssue(message,status,retry);
  }
}
