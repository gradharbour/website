import { api, byId, node, tell, showList } from './portal-shared.js';

const target = byId('service-operations');
const feedback=byId('service-operations-feedback');
// CV files of deleted customers that storage has not removed yet. The site alert "deleted CV files are still in storage" names this button.
function fileRemoval(model) {
  const waiting=model.pendingFiles;
  if (!waiting || !model.canToggle) return [];
  const item=node('li',waiting===1?'1 CV file of a deleted customer is still in storage. ':waiting+' CV files of deleted customers are still in storage. ');
  const retry=node('button','Retry file removal','button secondary');
  retry.type='button';
  retry.addEventListener('click',async ()=>{
    retry.disabled=true;
    try {
      const {pendingFiles}=await api('/api/staff/application-service/deletion',{method:'POST',data:{retryFiles:true}});
      await loadServiceOperations();
      tell(feedback,pendingFiles?(pendingFiles===1?'1 file is':pendingFiles+' files are')+' still waiting. Try again later.':'All waiting files are removed.',Boolean(pendingFiles));
    } catch (error) { tell(feedback,error.message,true);retry.disabled=false; }
  });
  item.append(retry);
  return [item];
}
async function loadServiceOperations() {
  try {
    const model = await api('/api/staff/application-service');
    target.hidden = false;
    byId('service-operations-state').textContent = model.pilot ? 'Controlled Ireland pilot. Interview updates are simulated.' :
      model.connected ? 'Provider configured.' : 'Waiting for a job, submission and email provider.';
    byId('service-capabilities').replaceChildren(...model.sourceCapabilities.map(source=>node('li',source.name+' · '+source.discovery+' · '+source.submission+' · Outcomes: '+source.tracking)));
    showList(byId('service-interviews'),model.interviews.map(event=>{
      const job=JSON.parse(event.vacancy_json);
      const meeting=event.meeting_json ? JSON.parse(event.meeting_json) : null;
      const due=event.deadline ? 'Reply by '+new Intl.DateTimeFormat('en-IE',{dateStyle:'medium',timeStyle:'short',timeZone:meeting?.timeZone||'Europe/Dublin'}).format(new Date(event.deadline))+' ('+(meeting?.timeZone||'Europe/Dublin')+')' : 'Reply deadline unconfirmed';
      return node('li',event.email+' · '+job.role+' at '+job.company+' · '+(job.pilotBoard?'Simulated interview':'Interview')+' · '+due+' · '+event.id);
    }),'No interviews waiting for a reply.');
    const controls=byId('service-integration-controls');
    controls.replaceChildren();
    if (model.canToggle) for (const [integration,enabled] of Object.entries(model.integrations)) {
      const toggle=node('button',(enabled?'Pause ':'Resume ')+integration,'button secondary');
      toggle.type='button';
      toggle.addEventListener('click',async ()=>{
        toggle.disabled=true;
        try {
          await api('/api/staff/application-service/integrations',{method:'POST',data:{integration,enabled:!enabled}});
          await loadServiceOperations();
        } catch (error) { tell(feedback,error.message,true);toggle.disabled=false; }
      });
      controls.append(toggle);
    }
    const metrics = byId('service-operations-metrics');
    const last = model.last ? model.last.at + ' · vacancy fetch ' + model.last.discovery + ' · outcome fetch ' + model.last.outcomes : 'No background run recorded yet';
    // Figures as label and value pairs, so the panel reads as a compact two-column grid.
    const figure=([label,value])=>{ const item=node('li'); item.append(node('span',label),node('b',String(value))); return item; };
    metrics.replaceChildren(...[
      ['Customers',model.customers], ['Unfinished onboarding',model.unfinished], ['Connected job-search mailboxes',model.connectedMailboxes], ['Vacancies evaluated',model.work.reduce((total,row)=>total+row.total,0)],
      ...model.work.map(row=>[row.state,row.total]),
      ['Email accepted by provider',model.email.accepted], ['Email queued',model.email.pending],
      ['Average time from set-up to first application',model.applicationTiming.sampleSize ? model.applicationTiming.hours.toFixed(1)+' hours · '+model.applicationTiming.sampleSize+' accounts' : 'No submissions recorded'],
      ['Email retrying',model.email.retrying || 0], ['Last run',last],
      ...model.sources.map(source=>[source.name,source.found+' matches evaluated · '+source.applications+' applications recorded · '+source.interviews+' interviews']),
    ].map(figure));
    // Deletion work comes first: the list folds after five rows, and a deletion request has a legal deadline of one month.
    showList(byId('service-operations-issues'),[
      ...fileRemoval(model),
      ...model.deletions.map(row=>{
        const item=node('li','Data deletion requested · '+row.email+' · '+row.requestedAt);
        const remove=node('button','Delete GradHarbour records','button secondary');
        remove.type='button';
        remove.addEventListener('click',async ()=>{
          if (!window.confirm('Permanently delete the requested GradHarbour account data and CV files?')) return;
          remove.disabled=true;
          try {
            const result=await api('/api/staff/application-service/deletion',{method:'POST',data:{candidateId:row.id}});
            await loadServiceOperations();
            if (result.pendingFiles) tell(feedback,'Account records deleted. Some file deletions are waiting for retry.',true);
          } catch (error) { tell(feedback,error.message,true);remove.disabled=false; }
        });
        item.append(remove);
        return item;
      }),
      ...model.health.issues.map(issue=>node('li',issue)),
      ...model.issues.map(row=>node('li',row.role+' at '+row.company+' · '+row.email+' · '+row.id+' · '+row.reason+' '+row.recovery)),
      ...model.mailboxes.map(row=>node('li','Disconnected mailbox · '+row.address+' · '+row.email+' · Ask the customer to connect it again under Details on their dashboard.')),
    ],'Nothing needs attention.');
    feedback.hidden = true;
  } catch (error) {
    if (!target.hidden) tell(feedback,error.message,true);
  }
}
byId('service-operations-refresh').addEventListener('click',loadServiceOperations);
loadServiceOperations();

