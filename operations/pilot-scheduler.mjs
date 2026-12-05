function schedulerUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTPS service URL without credentials or query parameters.');
  }
  return url;
}

function schedulerSecret(value) {
  if (typeof value !== 'string' || value.length < 32) throw new Error('A scheduler secret is missing.');
  return value;
}

function schedulerRequest(url, method, key, body, siteAccess, scheduled=false) {
  return fetch(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(method === 'POST' && !body ? 90000 : 10000),
    headers: { authorization: 'Bearer '+key, ...(body ? {'content-type':'application/json'} : {}),
      ...(siteAccess ? {'OAI-Sites-Authorization':'Bearer '+siteAccess} : {}),
      ...(scheduled ? {'X-GradHarbour-Trigger':'scheduled'} : {}) },
    ...(body ? {body:JSON.stringify(body)} : {}),
  });
}

export async function pilotScheduledRun(env, scheduledTime=Date.now()) {
  const origin=schedulerUrl(env.GRADHARBOUR_SITE).origin;
  let runnerOk=false;
  let monitorOk=false;
  try {
    runnerOk=(await schedulerRequest(origin+'/api/background/application-service','POST',schedulerSecret(env.GRADHARBOUR_SERVICE_RUN_KEY),null,env.GRADHARBOUR_SITE_ACCESS,true)).ok;
  } catch { /* Continue to the independent health endpoint. */ }
  try {
    monitorOk=(await schedulerRequest(origin+'/api/background/health','GET',schedulerSecret(env.GRADHARBOUR_HEALTH_KEY),null,env.GRADHARBOUR_SITE_ACCESS)).ok;
  } catch { /* A missing health response is itself an alert condition. */ }
  const issue=[];
  if (!runnerOk) issue.push('Application scheduler failed to reach the worker.');
  if (!monitorOk) issue.push('The GradHarbour health check is unhealthy.');
  if (!issue.length) return {healthy:true};
  if (!env.GRADHARBOUR_ALERT_WEBHOOK) throw new Error(issue.join(' '));
  const result=await schedulerRequest(schedulerUrl(env.GRADHARBOUR_ALERT_WEBHOOK),'POST',schedulerSecret(env.GRADHARBOUR_ALERT_SECRET),{
    idempotencyKey:'gradharbour-health-'+new Date(scheduledTime).toISOString().slice(0,13)+'-'+Number(runnerOk)+'-'+Number(monitorOk),
    details:issue,
    operations:origin+'/staff.html#service-operations',
  });
  if (!result.ok) throw new Error('An operations alert could not be delivered.');
  return {healthy:false};
}

export default {
  scheduled(controller,env,ctx) {
    ctx.waitUntil(pilotScheduledRun(env,controller.scheduledTime));
  },
};

