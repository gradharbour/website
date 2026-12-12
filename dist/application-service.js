import { api, byId, node, run, tell, addLink } from './portal-shared.js';

const form = byId('application-permission-form');
const feedback = byId('application-permission-feedback');
let revision = 0;
let cvId = '';
let loadedMode;
let proposedFacts='';
let savedFacts='';
let draftAt='';
let step=0;
const sections=[...form.querySelectorAll('[data-application-step]')];
const mailboxState=byId('application-mailbox-state');
const settings = ['name','roles','locations','workRight','facts','skills','experience','exclusions','answers','minimumPay','sponsorship','authorised','mail','industries','commute','availability','workModes','seniority','employmentTypes','programmeTypes','linkedin','dailyLimit'];

async function loadService(fill = false) {
  const [overview,mail,draftResponse] = await Promise.all([api('/api/application-service'),api('/api/application-service/mailbox'),api('/api/application-service/draft')]);
  draftAt=draftResponse.draft?.updatedAt||'';
  byId('application-draft-discard').hidden=!draftAt;
  mailboxState.textContent=mail.mailbox?.connected ? 'Connected: '+mail.mailbox.address : mail.available ? 'No mailbox connected. Documents can be prepared while email submission waits.' : 'Google mailbox connectivity is waiting for setup.';
  byId('application-mailbox-connect').hidden=!mail.available || Boolean(mail.mailbox?.connected);
  byId('application-mailbox-disconnect').hidden=!mail.mailbox?.connected;
  const { permission, cv, connected, deletion, work } = overview;
  revision = permission?.revision || 0;
  cvId = cv?.id || '';
  savedFacts=permission?.profile?.facts || '';
  const saved=draftResponse.draft?.profile || permission?.profile;
  if (fill) form.elements.availabilityReplies.checked=saved?.availabilityReplies===true;
  if (fill && saved) for (const key of settings) if (saved[key] != null) form.elements[key].value=saved[key];
  showNextAction(overview,mail);
  if (draftResponse.draft && fill) tell(feedback,'Saved draft restored. Confirm it when you are ready.');
  loadedMode = permission?.mode || 'paused';
  byId('application-permission-state').textContent = deletion ? 'Deletion requested. Applications are paused.' :
    (loadedMode === 'active' ? (permission.cvId === cvId ? 'Permission is active.' : 'Confirm your replacement CV before applications resume.') :
      loadedMode === 'withdrawn' ? 'Permission withdrawn.' : 'Applications are paused.') +
    (connected ? '' : ' Job search and submission are waiting for a provider connection.') +
    // Set by the team on the customer's instruction (customer-setup.mjs): say so, so the customer can undo it here.
    (permission?.setBy && !deletion ? ' Set by the GradHarbour team on your instruction (' + permission.setBy.channelLabel + ', ' +
      new Intl.DateTimeFormat('en-IE', { dateStyle: 'long', timeZone: 'Europe/Dublin' }).format(new Date(permission.setBy.at)) + '). You can change it here.' : '');
  const list = byId('delegated-work-list');
  list.replaceChildren();
  for (const row of work) {
    const item = node('li');
    const state=row.applicationStatus || row.state;
    const labels={emailed:'Application email sent',submitted:'Confirmed submission',matched:'Suitable match',checking:'Checking receipt',action:'Needs your answer',skipped:'Skipped',issue:'Needs review'};
    item.append(node('strong', row.role + ' at ' + row.company), node('p', (labels[state] || state) + ' · ' + row.reason));
    item.append(node('p', [row.source,row.deliveryMethod==='gmail'?'Email':row.deliveryMethod==='provider'?'Employer integration':'',row.sentAt?'Sent '+new Date(row.sentAt).toLocaleString('en-IE'):''].filter(Boolean).join(' · ')));
    addLink(item, 'View vacancy', row.url, { external:true });
    if (row.actionUrl) addLink(item, 'Complete employer step', row.actionUrl, { external:true });
    if (row.cvId) addLink(item, ['submitted','emailed'].includes(row.state) ? 'Download the CV sent' : 'Download tailored CV', '/api/cv/' + encodeURIComponent(row.cvId));
    if (row.hasCover) addLink(item, 'Download cover letter', '/api/application-service/' + encodeURIComponent(row.id) + '/cover');
    if (row.confirmation) item.append(node('p','Confirmation: '+row.confirmation+(row.confirmedAt?' · '+new Date(row.confirmedAt).toLocaleString('en-IE'):'')));
    if(row.interview) {
      item.append(node('p',(row.pilotBoard?'Simulated ':'')+row.interview.category.replaceAll('-',' ')+' · '+new Date(row.interview.received_at).toLocaleString('en-IE')));
      if(row.interview.meeting_json) {
        const meeting=JSON.parse(row.interview.meeting_json);
        item.append(node('p',new Intl.DateTimeFormat('en-IE',{dateStyle:'medium',timeStyle:'short',timeZone:meeting.timeZone}).format(new Date(meeting.start))+' ('+meeting.timeZone+')'));
        addLink(item,'Download calendar entry','/api/application-service/'+encodeURIComponent(row.id)+'/interview.ics');
      }
    }
    if(row.applicationStatus==='interview') addLink(item,'Download interview preparation','/api/application-service/'+encodeURIComponent(row.id)+'/interview-prep');
    const threadId=row.interview?.source_thread || row.deliveryThread;
    if (threadId && mail.mailbox?.address) {
      const thread='https://mail.google.com/mail/u/?authuser='+encodeURIComponent(mail.mailbox.address)+'#all/'+encodeURIComponent(threadId);
      addLink(item,'Open employer conversation',thread,{external:true});
    }
    const actions=node('div',null,'portal-actions');
    for (const [value,name] of [['useful','Useful'],['irrelevant','Irrelevant'],['already_applied','I already applied']]) {
      if (value!=='useful' && ['submitted','emailed','checking'].includes(row.state)) continue;
      const button=node('button',name,'button secondary');
      button.type='button';
      button.disabled=row.feedback===value;
      button.addEventListener('click',async ()=>{
        button.disabled=true;
        try { await api('/api/application-service/feedback/'+encodeURIComponent(row.id),{method:'POST',data:{value}}); await loadService(); }
        catch (error) { tell(feedback,error.message,true);button.disabled=false; }
      });
      actions.append(button);
    }
    item.append(actions);
    list.append(item);
  }
  if (!list.children.length) list.append(node('li','No vacancies processed yet.'));
}

function showNextAction(overview,mail) {
  const {permission,cv,deletion,work}=overview;
  const interview=work.filter(row=>row.applicationStatus==='interview' && row.interview?.category!=='interview-cancelled')
    .map(row=>({row,meeting:row.interview?.meeting_json?JSON.parse(row.interview.meeting_json):null}))
    .sort((a,b)=>(a.meeting?.deadline||'9999').localeCompare(b.meeting?.deadline||'9999'))[0];
  const needsAnswer=work.find(row=>row.state==='action');
  let message='Searching for roles that match your preferences.';
  let link;
  if (deletion) message='Your deletion request is in the Operations queue.';
  else if (interview) {
    const due=interview.meeting?.deadline;
    message=(interview.row.pilotBoard?'Simulated interview':'Interview reply')+(due?' due '+new Intl.DateTimeFormat('en-IE',{dateStyle:'full',timeZone:interview.meeting.timeZone}).format(new Date(due)):' needs your attention')+' for '+interview.row.role+' at '+interview.row.company+'.';
    link=['See the interview','#applications'];
  } else if (!cv?.id) { message='Upload your PDF CV.';link=['Open My CVs','#cv']; }
  else if (!permission || permission.cvId!==cv.id) { message='Review your CV facts and confirm your application permission.';link=['Open Profile','#profile']; }
  else if (needsAnswer) {
    message='Needs your answer for '+needsAnswer.role+' at '+needsAnswer.company+'.';
    link=['See the application','#applications'];
  } else if (permission.mode!=='active') { message='Applications are '+(permission.mode==='withdrawn'?'withdrawn':'paused')+'. Confirm your permission when you are ready to resume.'; }
  else if (!mail.mailbox?.connected && mail.available) { message='Connect your dedicated job-search Gmail. We can still prepare documents while sending waits.';link=['Connect in Profile','#profile']; }
  else if (!mail.mailbox?.connected || !overview.connected || !overview.runnerRecent || !overview.submissionsEnabled) {
    message='Your profile is saved. GradHarbour is setting up application delivery.';
  } else if (overview.pilotMember) message='Your pilot setup is complete. Test applications go to the GradHarbour test inbox.';
  for (const id of ['application-next-action','overview-next-action']) {
    const element=byId(id);
    element.textContent=message;
    if (link) {
      element.append(document.createTextNode(' '));
      addLink(element,...link);
    }
  }
}

byId('linkedin-copy-request').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    const copy=await api('/api/application-service/linkedin-copy');
    byId('linkedin-copy-headline').value=copy.headline;
    byId('linkedin-copy-about').value=copy.about;
    byId('linkedin-copy-steps').textContent=copy.steps;
    byId('linkedin-copy-result').hidden=false;
  } catch (error) { tell(feedback,error.message,true); }
  finally { button.disabled=false; }
});

function refresh(fill) {
  return loadService(fill).catch(error=>tell(feedback,error.message,true));
}

function showStep(value) {
  step=value;
  sections.forEach((section,i)=>section.hidden=i!==step);
  byId('application-step-status').textContent='Step '+(step+1)+' of '+sections.length+' · '+sections[step].querySelector('legend').textContent;
  byId('application-step-back').hidden=step===0;
  byId('application-step-next').hidden=step===sections.length-1;
  form.querySelector('button[type=submit]').hidden=step!==sections.length-1;
}
function invalidIn(section) {
  return [...section.querySelectorAll('input,textarea,select')].find(input=>!input.checkValidity());
}
byId('application-step-next').addEventListener('click',()=>{
  const invalid=invalidIn(sections[step]);
  if(invalid) {invalid.reportValidity();return;}
  showStep(step+1);
  sections[step].querySelector('input,textarea,select')?.focus();
});
byId('application-step-back').addEventListener('click',()=>showStep(step-1));
byId('application-draft-save').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    const {updatedAt}=await api('/api/application-service/draft',{method:'PUT',data:{...Object.fromEntries(new FormData(form)),previous:draftAt,availabilityReplies:form.elements.availabilityReplies.checked}});
    draftAt=updatedAt;
    byId('application-draft-discard').hidden=false;
    tell(feedback,'Progress saved. Your application permission has not changed.');
  } catch(error) {tell(feedback,error.message,true);} finally {button.disabled=false;}
});
// Deletes the saved draft from GradHarbour. The answers on screen stay until the page is reloaded; a confirmed
// profile and permission are not changed.
byId('application-draft-discard').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    await api('/api/application-service/draft',{method:'DELETE'});
    draftAt='';
    button.hidden=true;
    tell(feedback,'Saved progress deleted. Your application permission has not changed.');
  } catch(error) {tell(feedback,error.message,true);} finally {button.disabled=false;}
});
showStep(0);
form.addEventListener('submit', event => {
  event.preventDefault();
  for(const [index,section] of sections.entries()) {
    const invalid=invalidIn(section);
    if(invalid) { showStep(index); invalid.reportValidity(); return; }
  }
  run(form,feedback,async () => {
    const { cv } = await api('/api/cv');
    const data = Object.fromEntries(new FormData(form));
    await api('/api/application-service',{method:'PUT',data:{...data,revision,cvId:cv?.id,mode:'active',
      consent:'gradharbour-delegated-v1',confirmed:form.elements.confirmed.checked,
      tailor:form.elements.tailor.checked,apply:form.elements.apply.checked,availabilityReplies:form.elements.availabilityReplies.checked}});
    form.elements.confirmed.checked = form.elements.tailor.checked = form.elements.apply.checked = false;
    await loadService();
    tell(feedback,'Your confirmed profile and permission have been saved. Follow the next step shown above.');
  });
});

for (const mode of ['paused','withdrawn']) byId('application-mode-'+mode).addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api('/api/application-service',{method:'PUT',data:{mode,revision}});
    await loadService();
    tell(feedback,mode === 'paused' ? 'Applications paused.' : 'Application permission withdrawn.');
  } catch (error) { tell(feedback,error.message,true); } finally { button.disabled = false; }
});

byId('application-extract').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { cv } = await api('/api/cv');
    if (!cv) throw new Error('Upload your original PDF in CVs first.');
    const response = await fetch('/api/cv/'+encodeURIComponent(cv.id),{signal:AbortSignal.timeout(30000),credentials:'same-origin',cache:'no-store'});
    if (!response.ok) throw new Error('The saved CV could not be opened.');
    const parsed = await globalThis.HBScore.readFile(new File([await response.blob()],cv.filename,{type:'application/pdf'}));
    if (!parsed.text.trim()) throw new Error('This PDF has no selectable text.');
    if (parsed.pages > 8 || parsed.text.length > 12000) throw new Error('The CV exceeds the extraction limit. Paste the relevant facts into the editor instead.');
    proposedFacts=parsed.text.trim();
    if (savedFacts && savedFacts!==proposedFacts) {
      byId('application-cv-old').textContent=savedFacts;
      byId('application-cv-new').textContent=proposedFacts;
      byId('application-cv-diff').hidden=false;
      byId('application-cv-diff').open=true;
      return;
    }
    applyExtractedFacts();
    const firstLine=proposedFacts.split('\n')[0].trim();
    if (!form.elements.name.value && /^[\p{L} .'-]{3,70}$/u.test(firstLine)) form.elements.name.value=firstLine;
    form.elements.confirmed.checked = false;
    tell(feedback,'Review these CV details. Remove contact details and anything you do not want sent to employers.');
  } catch (error) { tell(feedback,error.message,true); } finally { button.disabled = false; }
});

byId('application-delete').addEventListener('click', async event => {
  const button=event.currentTarget;
  if (!byId('application-delete-confirm').checked) return tell(feedback,'Tick the confirmation before requesting deletion.',true);
  button.disabled=true;
  try {
    await api('/api/application-service/deletion',{method:'POST',data:{confirm:true}});
    await loadService();
    tell(feedback,'Deletion requested and application permission withdrawn.');
  } catch (error) { tell(feedback,error.message,true); } finally { button.disabled=false; }
});

function applyExtractedFacts() {
  form.elements.facts.value=proposedFacts;
  const lines=proposedFacts.split('\n');
  for(const [field,heading] of [['skills',/^(?:technical )?skills:?$/i],['experience',/^(?:professional )?(?:summary|profile):?$/i]]) {
    if(form.elements[field].value) continue;
    const index=lines.findIndex(line=>heading.test(line.trim()));
    const next=lines[index+1]?.trim();
    if(index>=0 && next && next.length<=(field==='skills'?1500:500) && next.includes(' ')) form.elements[field].value=next;
  }
}
byId('application-cv-use').addEventListener('click',()=>{
  applyExtractedFacts();
  form.elements.confirmed.checked=false;
  byId('application-cv-diff').hidden=true;
  tell(feedback,'The proposed text is in the editor. Review it before saving.');
});
byId('application-mailbox-connect').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    const {url}=await api('/api/application-service/mailbox/connect',{method:'POST'});
    if (new URL(url).origin!=='https://accounts.google.com') throw new Error('Google connection is unavailable.');
    location.assign(url);
  } catch (error) { tell(feedback,error.message,true);button.disabled=false; }
});
byId('application-mailbox-disconnect').addEventListener('click',async event=>{
  const button=event.currentTarget;
  button.disabled=true;
  try {
    const result=await api('/api/application-service/mailbox/disconnect',{method:'POST'});
    await loadService();
    tell(feedback,result.providerRevoked?'Mailbox disconnected and Google access revoked.':'GradHarbour stopped using the mailbox. You can also remove its access in your Google account.');
  } catch (error) { tell(feedback,error.message,true); } finally { button.disabled=false; }
});
refresh(true);
const mailboxResult=new URL(location.href).searchParams.get('mailbox');
if (mailboxResult) tell(feedback,mailboxResult==='connected'?'Your dedicated Gmail mailbox is connected.':'Google mailbox connection did not complete. Please try again with a separate address.',mailboxResult!=='connected');
window.addEventListener('hashchange',()=>{ if (['#profile','#applications'].includes(location.hash)) refresh(false); });

