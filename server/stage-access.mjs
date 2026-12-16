const STAGE_COOKIE = '__Host-gh_stage';
const STAGE_SERVICES = new Set([
  '/api/background/application-service', '/api/background/health', '/api/health',
  '/api/booking-mail/pilot-claim', '/api/booking-mail/pilot-sent',
]);

function stagePage(message,status) {
  const form=status===503 ? '' : '<form method="post" action="/pilot-access"><label for="stage-code">Access code</label> <input id="stage-code" name="code" type="password" maxlength="64" required> <button type="submit">Continue</button></form>';
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>GradHarbour Ireland pilot</title><main><h1>GradHarbour Ireland pilot</h1><p>'+message+'</p>'+form+'</main></html>',{
    status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','x-robots-tag':'noindex, nofollow',
      'referrer-policy':'same-origin','content-security-policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"},
  });
}

function equalStageToken(left,right) {
  if (left?.length!==right.length) return false;
  let different=0;
  for (let i=0;i<right.length;i++) different|=left.charCodeAt(i)^right.charCodeAt(i);
  return different===0;
}

async function stageAccess(request,env,url) {
  if (env.GRADHARBOUR_STAGE_ACCESS_REQUIRED!=='true') return null;
  if (STAGE_SERVICES.has(url.pathname) || url.pathname.startsWith('/api/agent/')) return null; // These routes verify their own service credentials.
  const secret=env.GRADHARBOUR_STAGE_ACCESS_KEY;
  if (env.GRADHARBOUR_MODE!=='pilot' || !usesDirectAccountSignIn(env) ||
      url.protocol!=='https:' || url.origin!==env.GRADHARBOUR_ACCOUNT_ORIGIN || !/^[a-f0-9]{64}$/.test(secret||'')) {
    return stagePage('Pilot access is being configured.',503);
  }
  const token=jobBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256',jobEncoder.encode('gh-stage:'+url.origin+':'+secret))));
  if (url.pathname==='/pilot-access' && request.method==='POST') {
    try {
      checkOrigin(request);
      if (contentType(request)!=='application/x-www-form-urlencoded') return stagePage('Use the access form below.',415);
      const body=await readBody(request,256);
      const code=new URLSearchParams(jobDecoder.decode(body)).get('code');
      if (equalStageToken(code,secret)) return accountRedirect(url.origin+'/',[accountCookie(STAGE_COOKIE,token,8*60*60)]);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return stagePage('Open the pilot page and try again.',error.status);
    }
    return stagePage('That access code could not be verified.',403);
  }
  if (equalStageToken(accountCookieToken(request,STAGE_COOKIE),token)) return null;
  return stagePage('Enter the access code provided by the GradHarbour team.',401);
}
