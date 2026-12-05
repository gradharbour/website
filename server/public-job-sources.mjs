function publicJobBoards(env) {
  try {
    const source=JSON.parse(env.GRADHARBOUR_GREENHOUSE_BOARDS || '[]');
    if (!Array.isArray(source)) return [];
    const unique=new Map();
    for (const board of source.slice(0,5)) {
      if (typeof board?.token!=='string' || !/^[a-z0-9_-]{1,60}$/i.test(board.token)) continue;
      const token=board.token.toLowerCase();
      const employer=field(board.employer,'Public board employer',120,true);
      const employerKey=field(board.employerKey,'Public board canonical employer identifier',100,true).toLowerCase();
      unique.set(token,{token,employer,employerKey,source:'Greenhouse · '+employer});
    }
    return [...unique.values()];
  } catch { return []; }
}

async function publicBoardVacancies(board) {
  const endpoint='https://boards-api.greenhouse.io/v1/boards/'+board.token+'/jobs';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  let data;
  try {
    let response;
    try {
      response = await fetch(endpoint,{headers:{accept:'application/json'},redirect:'manual',signal:controller.signal});
    } catch (error) {
      const code = controller.signal.aborted ? 'feed-timeout' : 'feed-transport';
      throw Object.assign(new Error('Public board connection failed',{cause:error}),{code});
    }
    if (!response.ok) throw Object.assign(new Error('Public board unavailable'),{code:'feed-http-'+response.status});
    try {
      data = JSON.parse(new TextDecoder().decode(await readBody(response,1024*1024)));
    } catch (error) {
      throw Object.assign(new Error('Public board reply could not be read',{cause:error}),{code:'feed-response'});
    }
  } finally {
    clearTimeout(timeout);
  }
  if (!Array.isArray(data?.jobs)) throw Object.assign(new Error('Public board returned an invalid feed'),{code:'feed-format'});
  return data.jobs.filter(job=>/\b(?:Dublin|Cork|Galway|Limerick|Waterford|Ireland)\b/i.test(job.location?.name || '') &&
    Number.isSafeInteger(job.id) && job.id>0).map(job=>({
      employerKey:board.employerKey,requisition:'greenhouse-'+job.id,company:board.employer,
      role:job.title,location:job.location.name,country:'IE',active:true,source:board.source,
      url:'https://job-boards.greenhouse.io/'+board.token+'/jobs/'+job.id,
      publicBoard:board.token,delegated:false,employerAcceptsEmail:false,postedAt:job.updated_at,
      actionReason:'Review the employer’s current requirements and apply on their site if the role suits you.',
    }));
}

function jobGatewayReady(env) {
  return Boolean(env.GRADHARBOUR_SERVICE_GATEWAY && env.GRADHARBOUR_SERVICE_GATEWAY_KEY);
}

function jobSourceStatus(env) {
  const pilot=controlledPilot(env);
  return [
    ...(pilot?[{name:'Greenhouse · '+pilot.employer,discovery:'Public Ireland vacancy',submission:'Controlled Gmail test only',tracking:'Simulated replies from the company inbox'}]:[]),
    ...publicJobBoards(env).map(board=>({name:board.source,discovery:'Configured public feed',submission:'Applicant opens employer form',tracking:'Unavailable'})),
    {name:'Approved employer gateway',discovery:controlledPilotMode(env)?'Disabled in pilot':jobGatewayReady(env)?'Configured':'Waiting for setup',submission:!controlledPilotMode(env)&&jobGatewayReady(env)?'Per employer capability':'Unavailable',tracking:!controlledPilotMode(env)&&jobGatewayReady(env)?'Provider events if supported':'Unavailable'},
    ...['LinkedIn','Indeed','Jobs.ie'].map(name=>({name,discovery:'No authorised integration',submission:'Unavailable',tracking:'Unavailable'})),
  ];
}

