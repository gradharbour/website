const PILOT_ORIGIN = 'https://gradharbour-ireland-pilot.akshaykumardbs1.chatgpt.site';
const PILOT_COMPANY = 'gradharbour@gmail.com';

function installIrelandPilot() {
  requirePilotCompanyAccount();
  const properties = PropertiesService.getScriptProperties();
  pilotSettings(properties);
  const locks = LockService.getScriptLock();
  locks.waitLock(10000);
  try {
    const installed = ScriptApp.getProjectTriggers().find(trigger => trigger.getHandlerFunction() === 'runIrelandPilot');
    const active = installed || ScriptApp.newTrigger('runIrelandPilot').timeBased().everyMinutes(5).create();
    properties.setProperty('PILOT_TRIGGER_ID', String(active.getUniqueId()));
  } finally { locks.releaseLock(); }
}

function requirePilotCompanyAccount() {
  if (Session.getEffectiveUser().getEmail().toLowerCase() !== PILOT_COMPANY) throw new Error('Use the GradHarbour company Google account.');
}

function pilotSettings(properties) {
  const run = properties.getProperty('PILOT_RUN_KEY');
  const mail = properties.getProperty('PILOT_MAIL_KEY');
  const siteAccess = properties.getProperty('PILOT_SITE_ACCESS');
  const recipients = String(properties.getProperty('PILOT_NOTICE_RECIPIENTS') || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  if (!run || run.length < 32 || !mail || mail.length < 32 || !recipients.length ||
    recipients.some(address => !/^[a-z0-9._+%-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address))) throw new Error('Complete the controlled pilot settings first.');
  return {run,mail,siteAccess,recipients};
}

function runIrelandPilot(event) {
  requirePilotCompanyAccount();
  const properties = PropertiesService.getScriptProperties();
  const triggerId = properties.getProperty('PILOT_TRIGGER_ID');
  if (!triggerId || String(event?.triggerUid || '') !== triggerId) throw new Error('Use the installed pilot schedule.');
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const settings=pilotSettings(properties);
    let runStatus='unavailable';
    try { runStatus=pilotPost('/api/background/application-service',settings.run,settings.siteAccess,null,true).getResponseCode(); }
    catch (_) { console.error('The hosted pilot worker could not be reached.'); }
    console.log(JSON.stringify({scheduledAt:new Date().toISOString(),worker:runStatus}));
    if (MailApp.getRemainingDailyQuota() >= 4) drainPilotNotices(settings,properties);
    const cutoff=Date.now()-3*24*60*60*1000;
    for (const [name,value] of Object.entries(properties.getProperties())) if (name.startsWith('DELIVERED_') && Number(value)<cutoff) properties.deleteProperty(name);
    if (runStatus!==200 && runStatus!==202) throw new Error('The pilot worker did not complete. Check the staging worker and the schedule log.');
  } finally { lock.releaseLock(); }
}

function pilotPost(path,key,siteAccess,data,scheduled=false) {
  const headers={Authorization:'Bearer '+key};
  if (siteAccess) headers['OAI-Sites-Authorization']='Bearer '+siteAccess;
  if (scheduled) headers['X-GradHarbour-Trigger']='scheduled';
  return UrlFetchApp.fetch(PILOT_ORIGIN+path,{method:'post',headers,muteHttpExceptions:true,followRedirects:false,
    ...(data ? {contentType:'application/json',payload:JSON.stringify(data)} : {})});
}

function drainPilotNotices(settings,properties) {
  const response=pilotPost('/api/booking-mail/pilot-claim',settings.mail,settings.siteAccess,{});
  if (response.getResponseCode()!==200) throw new Error('The controlled notification queue is unavailable.');
  const {lease,messages}=JSON.parse(response.getContentText());
  for (const message of messages) {
    if (!settings.recipients.includes(message.to) || !/^GH-NOTICE-[0-9a-f]{24}$/.test(message.reference) ||
        typeof message.subject!=='string' || !message.subject.startsWith('[Simulated] ')) {
      console.error('A notification did not match the controlled delivery settings.');
      continue;
    }
    const property='DELIVERED_'+message.reference;
    const sentQuery='in:sent to:'+message.to+' "'+message.reference+'"';
    if (!properties.getProperty(property)) {
      if (!GmailApp.search(sentQuery,0,1).length) {
        GmailApp.sendEmail(message.to,message.subject,message.body+'\n\nDelivery reference: '+message.reference,
          {name:'GradHarbour',replyTo:PILOT_COMPANY});
      }
      properties.setProperty(property,String(Date.now()));
    }
    const receipt=pilotPost('/api/booking-mail/pilot-sent',settings.mail,settings.siteAccess,{id:message.id,lease});
    if (receipt.getResponseCode()!==200) console.error('A pilot notification receipt is waiting for retry.');
  }
}
