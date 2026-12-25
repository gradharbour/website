import { api, byId, dateLabel, node, refocus, tell, showList } from './portal-shared.js';
import { chip, firstLoad, openCustomer, whatStays, when, whenStaffReady, whenViewOpens } from './staff-crm-kit.js';

// Operations > Control > Older engine. The last row of Control, folded, and for the bookings role the only one. What needs attention stands first; the switches, the figures and the job sources are rows that
// say what they hold and open one at a time. It is read once, when Control opens, so the folded row can say that something waits.
const service='/api/staff/application-service';
const target = byId('service-operations');
const feedback=byId('service-operations-feedback');
// The switches of the older engine, in words. The Apply queue does not use them.
const switches={discovery:'finds new roles',submission:'sends applications',replies:'reads employer replies',notifications:'emails customers their updates'};
const capital=text=>text.slice(0,1).toUpperCase()+text.slice(1);
const count=(n,one)=>n+' '+one+(n===1?'':'s');
// Owners and admins read the health issues in the Engine health card beside it, so they are not listed here again.
let healthCard=false;

function button(label,action,style='') {
  const press=node('button',label,'button secondary'+style);
  press.type='button';
  press.addEventListener('click',action);
  return press;
}
// One row: what it is, the customer (their email opens the customer window) and the rest; its buttons stand at the end.
// customer: { email }, with their id where the server gives it, and the tab of the window that shows what the row is about.
function row(before,customer=null,after='',...extras) {
  const words=node('span',before);
  if (customer) {
    const person=node('button',customer.email,'crm-link aq-name');
    person.type='button';
    person.title=customer.tab==='jobs'?'Open their jobs applied':'Open this customer';
    person.addEventListener('click',()=>openCustomer(customer));
    words.append(person,node('span',after));
  }
  const item=node('li');
  item.append(words,...extras);
  return item;
}
// The law gives one month: the same day of the next month, or its last day.
function dueBy(asked) {
  const day=new Date(asked), date=day.getUTCDate();
  day.setUTCMonth(day.getUTCMonth()+1);
  if (day.getUTCDate()!==date) day.setUTCDate(0);
  return day.toISOString();
}

// CV files of deleted customers that storage has not removed yet. The site alert "deleted CV files are still in storage" names this button.
function fileRemoval(model) {
  const waiting=model.pendingFiles;
  if (!waiting || !model.canToggle) return [];
  const retry=button('Retry file removal',async ()=>{
    retry.disabled=true;
    try {
      const {pendingFiles}=await api(service+'/deletion',{method:'POST',data:{retryFiles:true}});
      await loadServiceOperations();
      tell(feedback,pendingFiles?(pendingFiles===1?'1 file is':pendingFiles+' files are')+' still waiting. Try again later.':'All waiting files are removed.',Boolean(pendingFiles));
    } catch (error) { tell(feedback,error.message,true);retry.disabled=false; }
    refocus(retry,feedback,true); // the rows are drawn again, so the message has the keyboard
  });
  return [row(waiting===1?'1 CV file of a deleted customer is still in storage.':waiting+' CV files of deleted customers are still in storage.',null,'',retry)];
}
function deletionRow(request) {
  // Addresses the team merged into this customer in Contacts, and the job mailbox they connected, go with the account. The owner reads them
  // first: a wrong merge can be seen here.
  const also=request.also.map(({email,name})=>name?email+' ('+name+')':email).join(', ');
  const remove=button('Delete GradHarbour records',async ()=>{
    if (!window.confirm('Delete all GradHarbour data and CV files of '+request.email+'?'+(also?' What came from '+also+' goes too: merged in Contacts, or their job mailbox.':'')+' This cannot be undone.')) return;
    remove.disabled=true;
    try {
      const result=await api(service+'/deletion',{method:'POST',data:{candidateId:request.id}});
      await loadServiceOperations();
      const stays=whatStays(result);
      tell(feedback,(result.pendingFiles?'Account records deleted. Some file deletions are waiting for retry.':
        stays?'The records of '+request.email+' are deleted.':'Everything of '+request.email+' is deleted.')+stays,Boolean(result.pendingFiles));
    } catch (error) { tell(feedback,error.message,true);remove.disabled=false; }
    refocus(remove,feedback,true);
  },' wf-danger');
  return row('Data deletion requested · ',{id:request.id,email:request.email},' · '+dateLabel(request.requestedAt)+', due by '+dateLabel(dueBy(request.requestedAt))+(also?', also '+also:''),remove);
}
function switchRow([integration,enabled]) {
  const words=node('span');
  words.append(node('b',capital(integration)),node('span',' '+(switches[integration]||'')));
  const label=(enabled?'Pause ':'Resume ')+integration;
  const toggle=button(label,async ()=>{
    if (!window.confirm(label+'? '+(enabled?'The older engine stops this until someone resumes it.':'The older engine does this again from its next run.'))) return;
    toggle.disabled=true;
    try {
      await api(service+'/integrations',{method:'POST',data:{integration,enabled:!enabled}});
      await loadServiceOperations();
      tell(feedback,(enabled?'Paused: ':'On again: ')+integration+'.');
    } catch (error) { tell(feedback,error.message,true);toggle.disabled=false; }
    refocus(toggle,feedback,true);
  });
  const item=node('li');
  item.append(words,chip(enabled?'On':'Paused',enabled?'good':'warn'),toggle);
  return item;
}
function interviewRow(event) {
  const job=JSON.parse(event.vacancy_json);
  const meeting=event.meeting_json ? JSON.parse(event.meeting_json) : null;
  const zone=meeting?.timeZone||'Europe/Dublin';
  const due=event.deadline ? 'Reply by '+new Intl.DateTimeFormat('en-IE',{dateStyle:'medium',timeStyle:'short',timeZone:zone}).format(new Date(event.deadline))+' ('+zone+')' : 'Reply deadline unconfirmed';
  return row((job.pilotBoard?'Simulated interview':'Interview')+' · '+job.role+' at '+job.company+' · ',{email:event.email,tab:'jobs'},' · '+due);
}
// The figures as label and value pairs in a compact grid.
function figures(model) {
  const last=model.last ? when(model.last.at)+' · vacancy fetch '+model.last.discovery+' · outcome fetch '+model.last.outcomes : 'No background run recorded yet';
  return [
    ['Customers',model.customers], ['Unfinished onboarding',model.unfinished], ['Connected job-search mailboxes',model.connectedMailboxes], ['Vacancies evaluated',model.work.reduce((total,work)=>total+work.total,0)],
    ...model.work.map(work=>[capital(work.state),work.total]),
    ['Email accepted by provider',model.email.accepted], ['Email queued',model.email.pending],
    ['Average time from set-up to first application',model.applicationTiming.sampleSize ? model.applicationTiming.hours.toFixed(1)+' hours · '+count(model.applicationTiming.sampleSize,'account') : 'No submissions recorded'],
    ['Email retrying',model.email.retrying || 0], ['Last run',last],
    ...model.sources.map(source=>[source.name,source.found+' matches evaluated · '+source.applications+' applications recorded · '+source.interviews+' interviews']),
  ].map(([label,value])=>{ const item=node('li'); item.append(node('span',label),node('b',String(value))); return item; });
}

async function loadServiceOperations(get=api) {
  try {
    const model = await get(service);
    target.hidden = false;
    byId('service-operations-state').textContent = model.pilot ? 'Controlled Ireland pilot. Interview updates are simulated.' :
      model.connected ? 'Provider configured.' : 'Waiting for a job, submission and email provider.';
    // Deletion work comes first: the list folds after five rows, and a deletion request has a legal deadline of one month.
    const waits=[
      ...fileRemoval(model),
      ...model.deletions.map(deletionRow),
      ...(healthCard?[]:model.health.issues.map(issue=>row(issue))),
      ...model.issues.map(work=>row(work.role+' at '+work.company+' · ',{email:work.email,tab:'jobs'},' · '+work.reason+' '+work.recovery)),
      ...model.mailboxes.map(box=>row('Disconnected mailbox '+box.address+' · ',{email:box.email},' · Ask the customer to connect it again under Details on their dashboard.')),
    ];
    showList(byId('service-operations-issues'),waits,'Nothing needs attention.');
    byId('older-engine-summary').textContent=(model.connected||model.pilot?'On':'Off')+(waits.length?' · '+count(waits.length,'thing')+(waits.length===1?' needs':' need')+' attention':'');
    byId('service-interviews-part').hidden=!model.interviews.length;
    byId('service-interviews').replaceChildren(...model.interviews.map(interviewRow));
    const integrations=Object.entries(model.integrations), paused=integrations.filter(([,enabled])=>!enabled).map(([name])=>name);
    byId('service-switches').hidden=!model.canToggle;
    byId('service-switches-summary').textContent=paused.length ? 'Paused: '+paused.join(', ') : 'All on';
    byId('service-integration-controls').replaceChildren(...(model.canToggle?integrations.map(switchRow):[]));
    byId('service-figures-summary').textContent=count(model.customers,'customer')+', '+count(model.email.pending,'email')+' waiting';
    byId('service-operations-metrics').replaceChildren(...figures(model));
    byId('service-sources-summary').textContent=model.sourceCapabilities.map(source=>source.name).join(', ');
    byId('service-capabilities').replaceChildren(...model.sourceCapabilities.map(source=>row(source.name+' · Finds roles: '+source.discovery+' · Sends: '+source.submission+' · Outcomes: '+source.tracking)));
    feedback.hidden = true;
    return true;
  } catch (error) {
    // A first load that fails is said too: the owner came here for a deletion with a deadline. What was read before stays; without it the
    // headings stood over nothing (QA 23 Dec 2026).
    if (target.hidden) {
      showList(byId('service-operations-issues'),[],'Not loaded.');
      for (const line of ['older-engine-summary','service-figures-summary','service-sources-summary']) byId(line).textContent='Not loaded.';
    }
    target.hidden=false;
    tell(feedback,error.message,true);
    return false;
  }
}
byId('service-operations-refresh').addEventListener('click',async ()=>{ if (await loadServiceOperations()) tell(feedback,'Checked just now.'); });
whenStaffReady(session=>{ healthCard=session.can.has('ops'); byId('older-engine-fold').open=!healthCard; });
whenViewOpens(target,()=>loadServiceOperations(firstLoad));
