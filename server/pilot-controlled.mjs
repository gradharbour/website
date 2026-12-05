const CONTROLLED_PILOT_INBOX = 'gradharbour@gmail.com';

function controlledPilotMode(env) {
  return env.GRADHARBOUR_MODE === 'pilot' || env.GRADHARBOUR_CONTROLLED_PILOT != null ||
    env.GRADHARBOUR_PILOT_DELIVERY_ENABLED === 'true' || env.GRADHARBOUR_PILOT_COMPANY_MAIL === 'true';
}

function controlledPilot(env) {
  try {
    const raw=JSON.parse(env.GRADHARBOUR_CONTROLLED_PILOT || 'null');
    if(!raw || !/^[a-z0-9_-]{1,60}$/i.test(raw.board || '') || !Number.isSafeInteger(raw.jobId) || raw.jobId<1) return null;
    const candidate=cleanEmail(raw.candidate);
    const mailbox=cleanEmail(raw.mailbox);
    const recruiter=cleanEmail(raw.recruiter);
    if(!candidate || !mailbox || recruiter!==CONTROLLED_PILOT_INBOX ||
      new Set([candidate,mailbox,recruiter]).size!==3 || [candidate,mailbox].includes(cleanEmail(env.GRADHARBOUR_OWNER_EMAIL))) return null;
    const employer=field(raw.employer,'Public board employer',120,true);
    return {candidate,mailbox,recruiter,board:raw.board.toLowerCase(),jobId:raw.jobId,employer,company:CONTROLLED_PILOT_INBOX,
      companyMail:env.GRADHARBOUR_PILOT_COMPANY_MAIL==='true'};
  } catch { return null; }
}

function controlledPilotBoard(pilot) {
  return {token:pilot.board,employer:pilot.employer,employerKey:'greenhouse-'+pilot.board,source:'Greenhouse · '+pilot.employer};
}

function controlledVacancy(pilot,publicJob) {
  if(!publicJob || publicJob.requisition!=='greenhouse-'+pilot.jobId) return null;
  return {...publicJob,source:'Controlled pilot · '+publicJob.source,publicBoard:'',pilotBoard:pilot.board,
    employerAcceptsEmail:false,pilotInbox:pilot.recruiter,cover:true,required:[],questions:[],
    actionReason:'',delegated:false};
}

async function controlledLookup(env,pilot) {
  const board=controlledPilotBoard(pilot);
  const items=await publicBoardVacancies(board);
  return controlledVacancy(pilot,items.find(item=>item.requisition==='greenhouse-'+pilot.jobId));
}

async function controlledEmployerCheck(env,job) {
  const pilot=controlledPilot(env);
  if(!pilot || pilot.board!==job.pilotBoard || job.email!==pilot.recruiter) return null;
  return controlledLookup(env,pilot);
}

function controlledSendAllowed(env,pilot,customer,job,mailbox) {
  return env.GRADHARBOUR_PILOT_DELIVERY_ENABLED==='true' && Boolean(pilot && customer===pilot.candidate &&
    job.pilotBoard===pilot.board && job.requisition==='greenhouse-'+pilot.jobId && job.email===CONTROLLED_PILOT_INBOX && !job.delegated &&
    mailbox.address===pilot.mailbox);
}

