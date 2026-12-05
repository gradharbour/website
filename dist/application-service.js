import { api, byId, node, run, tell, addLink } from './portal-shared.js';

const form = byId('application-permission-form');
const feedback = byId('application-permission-feedback');
let revision = 0;
let cvId = '';
let loadedMode;
let proposedFacts='';
let savedFacts='';
const mailboxState=byId('application-mailbox-state');
const settings = ['name','roles','locations','workRight','facts','skills','experience','exclusions','answers','minimumPay','sponsorship','authorised','mail','industries','commute','availability','workModes','seniority','employmentTypes','programmeTypes','linkedin','dailyLimit'];

async function loadService(fill = false) {
  const [overview,mail] = await Promise.all([api('/api/application-service'),api('/api/application-service/mailbox')]);
  mailboxState.textContent=mail.mailbox?.connected ? 'Connected: '+mail.mailbox.address : mail.available ? 'No mailbox connected. Documents can be prepared while email submission waits.' : 'Google mailbox connectivity is waiting for setup.';
  byId('application-mailbox-connect').hidden=!mail.available || Boolean(mail.mailbox?.connected);
  byId('application-mailbox-disconnect').hidden=!mail.mailbox?.connected;
  const { permission, cv, connected, deletion, work } = overview;
  revision = permission?.revision || 0;
  cvId = cv?.id || '';
  savedFacts=permission?.profile?.facts || '';
  if (fill && permission?.profile) {
    for (const key of settings) if (permission.profile[key] != null) form.elements[key].value = permission.profile[key];
  }
  loadedMode = permission?.mode || 'paused';
  byId('application-permission-state').textContent = deletion ? 'Deletion requested. Applications are paused.' :
    (loadedMode === 'active' ? (permission.cvId === cvId ? 'Permission is active.' : 'Confirm your replacement CV before applications resume.') :
      loadedMode === 'withdrawn' ? 'Permission withdrawn.' : 'Applications are paused.') +
    (connected ? '' : ' Job search and submission are waiting for a provider connection.');
  const list = byId('delegated-work-list');
  list.replaceChildren();
  for (const row of work) {
    const item = node('li');
    const state=row.applicationStatus || row.state;
    const labels={emailed:'Application email sent',submitted:'Confirmed submission',matched:'Matched',checking:'Checking receipt',action:'Action needed',skipped:'Skipped',issue:'Needs review'};
    item.append(node('strong', row.role + ' at ' + row.company), node('p', (labels[state] || state) + ' · ' + row.reason));
    item.append(node('p', [row.source,row.deliveryMethod==='gmail'?'Email':row.deliveryMethod==='provider'?'Employer integration':'',row.updatedAt?.slice(0,10)].filter(Boolean).join(' · ')));
    addLink(item, 'View vacancy', row.url, { external:true });
    if (row.actionUrl) addLink(item, 'Complete employer step', row.actionUrl, { external:true });
    if (row.cvId) addLink(item, ['submitted','emailed'].includes(row.state) ? 'Download the CV sent' : 'Download tailored CV', '/api/cv/' + encodeURIComponent(row.cvId));
    if (row.hasCover) addLink(item, 'Download cover letter', '/api/application-service/' + encodeURIComponent(row.id) + '/cover');
    if (row.confirmation) item.append(node('p', 'Confirmation: ' + row.confirmation));
    if(row.applicationStatus==='interview') addLink(item,'Download interview preparation','/api/application-service/'+encodeURIComponent(row.id)+'/interview-prep');
    if (row.deliveryThread && mail.mailbox?.address) {
      const thread='https://mail.google.com/mail/u/?authuser='+encodeURIComponent(mail.mailbox.address)+'#all/'+encodeURIComponent(row.deliveryThread);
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

function refresh(fill) {
  return loadService(fill).catch(error=>tell(feedback,error.message,true));
}

form.addEventListener('submit', event => {
  event.preventDefault();
  run(form,feedback,async () => {
    const { cv } = await api('/api/cv');
    const data = Object.fromEntries(new FormData(form));
    await api('/api/application-service',{method:'PUT',data:{...data,revision,cvId:cv?.id,mode:'active',
      consent:'gradharbour-delegated-v1',confirmed:form.elements.confirmed.checked,
      tailor:form.elements.tailor.checked,apply:form.elements.apply.checked}});
    form.elements.confirmed.checked = form.elements.tailor.checked = form.elements.apply.checked = false;
    await loadService();
    tell(feedback,'Your confirmed profile and permission have been saved.');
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
    const response = await fetch('/api/cv/'+encodeURIComponent(cv.id),{credentials:'same-origin',cache:'no-store'});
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
    form.elements.facts.value=proposedFacts;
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

byId('application-cv-use').addEventListener('click',()=>{
  form.elements.facts.value=proposedFacts;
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

