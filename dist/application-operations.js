import { api, byId, node, tell } from './portal-shared.js';

const target = byId('service-operations');
const feedback=byId('service-operations-feedback');
async function loadServiceOperations() {
  try {
    const model = await api('/api/staff/application-service');
    target.hidden = false;
    byId('service-operations-state').textContent = model.connected ? 'Provider configured.' : 'Waiting for a job, submission and email provider.';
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
    metrics.replaceChildren(...[
      ['Customers',model.customers], ['Unfinished onboarding',model.unfinished], ['Connected job-search mailboxes',model.connectedMailboxes], ['Vacancies evaluated',model.work.reduce((total,row)=>total+row.total,0)],
      ...model.work.map(row=>[row.state,row.total]),
      ['Email accepted by provider',model.email.accepted], ['Email queued',model.email.pending],
      ['Email retrying',model.email.retrying || 0], ['Last run',last],
    ].map(([label,value])=>node('li',label+' · '+value)));
    for (const source of model.sources) metrics.append(node('li',source.name+' · '+source.found+' matches evaluated · '+source.applications+' applications recorded · '+source.interviews+' interviews'));
    byId('service-operations-issues').replaceChildren(...[
      ...model.issues.map(row=>node('li',row.role+' at '+row.company+' · '+row.reason)),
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
    ]);
    feedback.hidden = true;
  } catch (error) {
    if (!target.hidden) tell(feedback,error.message,true);
  }
}
byId('service-operations-refresh').addEventListener('click',loadServiceOperations);
loadServiceOperations();

