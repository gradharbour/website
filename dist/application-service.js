import { api, byId, node, run, tell, addLink, own } from './portal-shared.js';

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
const settings = ['name','roles','locations','workRight','facts','skills','experience','exclusions','answers','minimumPay','sponsorship','authorised','mail','industries','commute','availability','workModes','seniority','employmentTypes','programmeTypes','linkedin','dailyLimit',
  'phone','city','visaType','visaExpiry','noticePeriod','startDate','expectedPay','currentTitle','currentEmployer','educationLevel','educationSubject','educationSchool','educationYear',
  'relocate','drivingLicence','portfolio','diversity'];
const VISA_NO_EXPIRY=['eu-eea-uk','stamp-4'];
const LEVELS=['A1','A2','B1','B2','C1','C2','native'];
const languageRows=byId('application-language-rows');
// The edit link of each checklist group opens the form at the step that holds its fields.
const GROUP_STEP={'Contact':2,'Right to work':2,'Job wanted':1,'Background':2,'Links':0,'Extras':2,'Consents':3};
const STATUS_TEXT={done:'Done',missing:'Missing','out-of-date':'Out of date'};
// The LinkedIn link this form showed last. Every save sends it along (linkedinWas), so the server can tell a link the customer
// changed here from a newer one saved elsewhere while the form was open (customer-setup.mjs).
let shownLinkedin='';
let savedLinkedin=''; // the link in the saved form at the last load
function syncLinkedin(saved,answers,fill) {
  const box=form.elements.linkedin;
  const link=saved?.linkedin||'';
  if (fill) shownLinkedin=link||answers?.linkedin||''; // not the box itself: it may hold a link that was typed and never saved
  else if (link!==savedLinkedin && saved && box.value===shownLinkedin) box.value=shownLinkedin=link; // changed elsewhere and not touched here: it follows
  savedLinkedin=link;
}
// The LinkedIn card on this page shows the link too (customer-linkedin.js). A link saved there comes with its event: a customer without a
// saved form has it nowhere else, and the empty form went on asking for it (QA 23 Dec 2026). A link that is being typed here stays.
function linkedinFromCard(link) {
  const box=form.elements.linkedin;
  if (link!=null && box.value===shownLinkedin) box.value=shownLinkedin=link;
}
// The form was saved. link: the one the site has now, a newer one when somebody saved it elsewhere while this form was open. The card
// loads again when it changed.
function linkedinSaved(sent,link=sent) {
  const box=form.elements.linkedin;
  if (box.value===sent) box.value=link;
  const changed=link!==shownLinkedin;
  shownLinkedin=link;
  if (changed) document.dispatchEvent(new CustomEvent('gh:changed'));
}

function addLanguage(language='',level='B2') {
  if (languageRows.children.length>=10) return;
  const row=node('div',null,'application-language');
  const name=node('input');
  name.type='text';name.maxLength=60;name.setAttribute('aria-label','Language');name.value=language;
  const select=node('select');
  select.setAttribute('aria-label','Level');
  for (const value of LEVELS) { const option=node('option',value==='native'?'Native':value);option.value=value;select.append(option); }
  select.value=level;
  const remove=node('button','Remove','button secondary');
  remove.type='button';
  remove.addEventListener('click',()=>row.remove());
  row.append(name,select,remove);
  languageRows.append(row);
}
function readLanguages() {
  return [...languageRows.children].map(row=>({language:row.querySelector('input').value.trim(),level:row.querySelector('select').value})).filter(entry=>entry.language);
}
function syncVisaExpiry() {
  const type=form.elements.visaType.value;
  const needed=Boolean(type) && !VISA_NO_EXPIRY.includes(type);
  form.elements.visaExpiry.required=needed;
  byId('application-visa-expiry-row').hidden=VISA_NO_EXPIRY.includes(type);
}
form.elements.visaType.addEventListener('change',syncVisaExpiry);
byId('application-language-add').addEventListener('click',()=>addLanguage());

let filled=false;
async function loadService(fill = false) {
  const draftBefore=draftAt;
  const [overview,mail,draftResponse,checklist] = await Promise.all([api('/api/application-service'),api('/api/application-service/mailbox'),api('/api/application-service/draft'),
    fill || !filled ? api('/api/me/details-checklist').catch(()=>null) : null]);
  // The first load that works fills the form. After one that failed, "Save progress" saved an empty form over the saved one (QA 23 Dec 2026).
  if (!filled) fill=filled=true;
  if (draftAt===draftBefore) draftAt=draftResponse.draft?.updatedAt||''; // else a save ended in the meantime and has the newer date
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
  // Never ask twice (QA G17): a blank field takes the answer already given in Profile, My services or LinkedIn.
  if (fill && checklist?.answers) for (const key of settings) {
    const value=checklist.answers[key];
    if (value!=null && value!=='' && form.elements[key] && !form.elements[key].value) form.elements[key].value=value;
  }
  syncLinkedin(saved,checklist?.answers,fill);
  if (fill) { languageRows.replaceChildren(); for (const entry of saved?.languages||checklist?.answers?.languages||[]) addLanguage(entry.language,entry.level); syncVisaExpiry(); }
  showNextAction(overview,mail);
  if (draftResponse.draft && fill) tell(feedback,'Saved draft restored. Confirm it when you are ready.');
  loadedMode = permission?.mode || 'paused';
  showModeButtons(permission, deletion);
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
    if (row.cvId) addLink(item, ['submitted','emailed'].includes(row.state) ? 'Download the CV sent' : 'Download tailored CV', own('/api/cv/' + encodeURIComponent(row.cvId)));
    if (row.hasCover) addLink(item, 'Download cover letter', own('/api/application-service/' + encodeURIComponent(row.id) + '/cover'));
    if (row.confirmation) item.append(node('p','Confirmation: '+row.confirmation+(row.confirmedAt?' · '+new Date(row.confirmedAt).toLocaleString('en-IE'):'')));
    if(row.interview) {
      item.append(node('p',(row.pilotBoard?'Simulated ':'')+row.interview.category.replaceAll('-',' ')+' · '+new Date(row.interview.received_at).toLocaleString('en-IE')));
      if(row.interview.meeting_json) {
        const meeting=JSON.parse(row.interview.meeting_json);
        item.append(node('p',new Intl.DateTimeFormat('en-IE',{dateStyle:'medium',timeStyle:'short',timeZone:meeting.timeZone}).format(new Date(meeting.start))+' ('+meeting.timeZone+')'));
        addLink(item,'Download calendar entry',own('/api/application-service/'+encodeURIComponent(row.id)+'/interview.ics'));
      }
    }
    if(row.applicationStatus==='interview') addLink(item,'Download interview preparation',own('/api/application-service/'+encodeURIComponent(row.id)+'/interview-prep'));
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
  } else if (permission.mode!=='active') {
    // Paused: one click on Resume applications. Withdrawn: the form is confirmed again.
    message=permission.mode==='withdrawn'?'Applications are withdrawn. Confirm your profile and permission to start again.':'Applications are paused. Press Resume applications when you are ready.';
    link=['Open Profile','#profile'];
  }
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

// The details checklist: one tick list in seven groups. Edit opens the form at that group's step.
async function loadChecklist() {
  const list=await api('/api/me/details-checklist');
  const open=list.items.filter(entry=>entry.required && entry.status!=='done').length;
  byId('details-checklist-summary').textContent=list.complete?'Everything we need is in. Update anything that changes.':open+' of '+list.required+' required details still to add or update.';
  const groups=byId('details-checklist-groups');
  groups.replaceChildren();
  for (const name of [...new Set(list.items.map(entry=>entry.group))]) {
    const section=node('div',null,'details-group');
    const head=node('h3',name);
    const edit=node('a','Edit','details-edit');
    edit.href='#profile';
    edit.setAttribute('aria-label','Edit '+name.toLowerCase());
    edit.addEventListener('click',event=>{event.preventDefault();showStep(GROUP_STEP[name]??2);form.scrollIntoView({block:'start'});});
    head.append(' ',edit);
    const ul=node('ul',null,'details-list');
    for (const entry of list.items.filter(item=>item.group===name)) {
      const li=node('li',null,'details-item');
      li.dataset.status=entry.status;
      li.append(node('span',STATUS_TEXT[entry.status],'details-status'),node('strong',entry.label));
      if (entry.why) li.append(node('small',entry.why));
      if (['indeed-job-email','linkedin-forwarded'].includes(entry.key)) {
        const box=node('input');
        box.type='checkbox';box.checked=entry.status==='done';
        box.setAttribute('aria-label',entry.label);
        box.addEventListener('change',async()=>{
          box.disabled=true;
          try { await api('/api/me/details-checklist/tick',{method:'POST',data:{item:entry.key,done:box.checked}}); await loadChecklist(); }
          catch (error) { tell(byId('details-checklist-feedback'),error.message,true);box.checked=!box.checked;box.disabled=false; }
        });
        li.append(box);
      }
      ul.append(li);
    }
    section.append(head,ul);
    groups.append(section);
  }
}

// Your job accounts: each site the team runs for you, Connected or Not set up. Read only; it never holds an email or a password.
async function loadJobAccounts() {
  const {accounts}=await api('/api/me/job-accounts');
  const list=byId('job-accounts-list');
  list.replaceChildren(...accounts.map(entry=>{
    const li=node('li',null,'details-item');
    li.dataset.status=entry.status==='connected'?'done':'missing';
    li.append(node('span',entry.status==='connected'?'Connected':'Not set up','details-status'),node('strong',entry.label));
    return li;
  }));
}

function refresh(fill) {
  return Promise.all([loadService(fill),loadChecklist(),loadJobAccounts()]).catch(error=>tell(feedback,error.message,true));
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
    const data=Object.fromEntries(new FormData(form));
    const {updatedAt,linkedin}=await api('/api/application-service/draft',{method:'PUT',data:{...data,linkedinWas:shownLinkedin,languages:readLanguages(),previous:draftAt,availabilityReplies:form.elements.availabilityReplies.checked}});
    draftAt=updatedAt;
    linkedinSaved(data.linkedin,linkedin);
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
    const {linkedin}=await api('/api/application-service',{method:'PUT',data:{...data,linkedinWas:shownLinkedin,languages:readLanguages(),revision,cvId:cv?.id,mode:'active',
      consent:'gradharbour-delegated-v1',confirmed:form.elements.confirmed.checked,
      tailor:form.elements.tailor.checked,apply:form.elements.apply.checked,availabilityReplies:form.elements.availabilityReplies.checked}});
    linkedinSaved(data.linkedin,linkedin);
    form.elements.confirmed.checked = form.elements.tailor.checked = form.elements.apply.checked = false;
    await Promise.all([loadService(),loadChecklist()]);
    tell(feedback,'Your confirmed profile and permission have been saved. Follow the next step shown above.');
  });
});

// Pause, Resume and Withdraw. Resume shows after a pause with the same CV: the confirmed profile and permissions still
// stand, so one press turns applications back on. Withdraw asks first, on the page (QA, 17 Dec 2026).
let canResume=false;
function showModeButtons(permission, deletion) {
  const mode=permission?.mode;
  canResume=!deletion && mode==='paused' && Boolean(cvId) && permission?.cvId===cvId;
  byId('application-mode-active').hidden=!canResume;
  byId('application-mode-paused').hidden=deletion || mode!=='active';
  byId('application-mode-withdrawn').hidden=deletion || !permission || mode==='withdrawn';
  if (byId('application-mode-withdrawn').hidden) askWithdraw(false);
}
const withdrawBox=byId('application-withdraw-confirm');
function askWithdraw(open) {
  withdrawBox.hidden=!open;
  byId('application-mode-withdrawn').setAttribute('aria-expanded',String(open));
  if (open) byId('application-withdraw-no').focus();
}
async function setMode(mode, button) {
  button.disabled = true;
  try {
    await api('/api/application-service',{method:'PUT',data:mode==='active'?{mode,revision,resume:true}:{mode,revision}});
    askWithdraw(false);
    await Promise.all([loadService(),loadChecklist()]);
    tell(feedback,mode === 'paused' ? 'Applications paused. Press Resume applications to turn them back on.' : mode === 'active' ? 'Applications are back on.' : 'Application permission withdrawn.');
  } catch (error) { tell(feedback,error.message,true); } finally { button.disabled = false; }
}
byId('application-mode-active').addEventListener('click',event=>setMode('active',event.currentTarget));
byId('application-mode-paused').addEventListener('click',event=>setMode('paused',event.currentTarget));
byId('application-mode-withdrawn').addEventListener('click',()=>askWithdraw(withdrawBox.hidden));
byId('application-withdraw-no').addEventListener('click',()=>{ askWithdraw(false); byId('application-mode-withdrawn').focus(); });
byId('application-withdraw-yes').addEventListener('click',event=>setMode('withdrawn',event.currentTarget));

byId('application-extract').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { cv } = await api('/api/cv');
    if (!cv) throw new Error('Upload your original PDF in CVs first.');
    const response = await fetch(own('/api/cv/'+encodeURIComponent(cv.id)),{signal:AbortSignal.timeout(30000),credentials:'same-origin',cache:'no-store'});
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
window.addEventListener('hashchange',()=>{ if (['#profile','#applications','#overview'].includes(location.hash)) refresh(false); });
// A CV upload, a profile save or permission dates saved elsewhere change the next step and the checklist: reload them (QA, 17 Dec 2026).
document.addEventListener('gh:changed',()=>refresh(false));
document.addEventListener('gh:changed',event=>linkedinFromCard(event.detail?.linkedin));
// The latest permission end date the server accepts (5 years from today), as the date box's limit.
api('/api/progress').then(({permission})=>{ if (permission?.max) form.elements.visaExpiry.max=permission.max; }).catch(()=>{});

